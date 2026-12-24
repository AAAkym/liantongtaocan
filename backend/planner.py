"""Parse the supplied tariff sheet and price one- and two-pool household plans.

All inputs are local, per consultation. No tariffs or household data are cached
between calls. Prices are integer cents internally, data volumes are milli-GB.
"""
from __future__ import annotations

import hashlib
import re
import zipfile
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from functools import lru_cache
from io import BytesIO
from itertools import combinations, product as cartesian

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

from .advisor import Review
from .alternatives import compare_single
from .tariffs import resolve_selection, metered_rate

PAGE_SIZE = 36

HEADERS = (
    "套餐名称", "副卡数", "月费", "语音", "流量", "宽带条数",
    "宽带速率（首宽）", "宽带速率（二宽）", "备注",
)
ASSUMPTIONS = [
    "按表中语音为分钟、流量为 GB、允许组内共享和分办两套试算。副卡数按上限理解。",
    "首宽按月费已含，二宽按原表另收费。各处宽带需分别核实覆盖。",
    "按表内和本次登记费用试算。未列的副卡费、存费合约、安装及解约等费用尚需核实，不承诺实际节省。",
    "原服务按共同完整月的历史月均费用外推，保留号码按原资费独立够用估计。需核实当地在售及携转资格。",
]


def _num(value, label: str, scale=1) -> int:
    """Accept only a nonnegative finite value of the requested precision."""
    if value is None or str(value).strip() == "":
        raise ValueError(f"{label}缺失")
    try:
        number = Decimal(str(value).strip())
    except (ValueError, InvalidOperation):
        raise ValueError(f"{label}应为数字") from None
    if not number.is_finite() or not 0 <= number <= 100_000_000:
        raise ValueError(f"{label}不能为负数或超出范围")
    result = number * scale
    if result != result.to_integral_value():
        unit = "非负整数" if scale == 1 else f"最多 {len(str(scale)) - 1} 位小数"
        raise ValueError(f"{label}需要{unit}")
    return int(result)


def _yuan(cents: int):
    return cents / 100


def _mean(values: list[int], multiplier=1):
    return int((Decimal(sum(values) * multiplier) / len(values)).to_integral_value(rounding=ROUND_HALF_UP))


def _speed(value, label):
    found = re.fullmatch(r"(\d+)\s*(M(?:BPS)?|兆|G(?:BPS)?|千兆)?", str(value).strip(), re.I)
    if not found:
        raise ValueError(f"{label}请填写 1000M 等明确速率")
    factor = 1000 if (found[2] or "").upper() in ("G", "GBPS", "千兆") else 1
    speed = _num(found[1], label) * factor
    if not speed:
        raise ValueError(f"{label}必须大于 0")
    return speed


def _tariff(raw, row, batch, warnings):
    title, cards, fee, voice, gb, count, primary, secondary, note = raw.values()
    if not isinstance(title, str) or not title.strip():
        raise ValueError("套餐名称缺失，请补充名称")
    title = title.strip()
    monthly = _num(fee, "月费", 100)
    n = _num(count, "宽带条数")
    if n > 2:
        raise ValueError("宽带条数超过两条，请补充其余线路的速率与收费后再导入")
    second_speed = second_fee = None
    second = str(secondary if secondary is not None else "").strip()
    if n < 2 and second not in ("", "-", "无"):
        raise ValueError("宽带条数与宽带速率（二宽）冲突，请核对")
    if n == 2:
        fragments = re.split(r"[,，、;；\s]+", second)
        for part in filter(None, fragments):
            price = re.fullmatch(r"(\d+(?:\.\d+)?)元(?:/月|每月)", part)
            if price or part in ("免费", "已含"):
                if second_fee is not None:
                    raise ValueError("宽带速率（二宽）包含多个费用，需确认月费")
                second_fee = _yuan(_num(price[1], "二宽月费", 100)) if price else 0
            else:
                if second_speed is not None:
                    raise ValueError("宽带速率（二宽）格式不清，请按 10元/月,1000M 填写")
                second_speed = _speed(part, "宽带速率（二宽）")
        if second_fee is None or second_speed is None:
            warnings.append(f"第 {row} 行二宽月费或速率未列明，本次仅试算首宽")
    named_price = re.match(r"(\d+(?:\.\d+)?)元", title)
    if named_price and _num(named_price[1], "名称中的价格", 100) != monthly:
        warnings.append(f"第 {row} 行套餐名与价格不一致，请确认月费列的 {_yuan(monthly):g} 元")
    return {
        "id": f"{batch}-{row}", "row": row, "name": title,
        "fee": _yuan(monthly), "subCards": _num(cards, "副卡数"),
        "minutes": _num(voice, "语音"), "gb": _num(gb, "流量", 1000) / 1000,
        "lines": n, "speed": _speed(primary, "宽带速率（首宽）") if n else 0,
        "secondSpeed": second_speed, "secondFee": second_fee,
        "note": str(note if note is not None else "").strip(), "raw": raw, "batch": batch,
    }


_FIELDS = ("fee", "subCards", "minutes", "gb", "lines", "speed", "secondSpeed", "secondFee", "note")


def _rights(product):
    return tuple(product.get(key) for key in _FIELDS)


def read_catalog(data: bytes) -> dict:
    """Preview an XLSX file. A rejected file never mutates the active catalog."""
    batch = hashlib.sha256(data).hexdigest()[:12]
    out = dict(products=[], errors=[], warnings=[], duplicates=0,
               rows=0, batch=batch, sheet="套餐库")
    errors, warnings = out["errors"], out["warnings"]
    try:
        if len(data) > 12 * 1024 ** 2:
            raise ValueError("请上传不超过 12 MB 的套餐表")
        with zipfile.ZipFile(BytesIO(data)) as book:
            if sum(info.file_size for info in book.infolist()) > 32 * 1024 ** 2:
                raise ValueError("套餐表解压后过大，请只保留套餐库数据")
        wb = load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
        try:
            if "套餐库" not in wb.sheetnames:
                raise ValueError("缺少工作表“套餐库”，请核对工作表名")
            ws = wb["套餐库"]
            if (ws.max_column or 0) > 128 or (ws.max_row or 0) > 5001:
                raise ValueError("请精简套餐表的空白行列，最多 5000 行数据、128 列")
            rows = ws.iter_rows()
            names = [str(c.value or "").strip() for c in next(rows, ())]
            columns = {}
            for i, name in enumerate(names):
                if not name:
                    continue
                if name in columns:
                    errors.append(f"{get_column_letter(i+1)}1 重复列名“{name}”")
                columns[name] = i
                if name not in HEADERS:
                    warnings.append(f"已忽略第 {get_column_letter(i+1)} 列“{name}”")
            for name in HEADERS:
                if name not in columns:
                    errors.append(f"第 1 行缺少列“{name}”")
            if errors:
                return out
            seen, conflicts = {}, set()
            for row, cells in enumerate(rows, 2):
                if row > 5001:
                    raise ValueError("最多读取 5000 行数据")
                raw = {}
                for name in HEADERS:
                    i = columns[name]
                    raw[name] = cells[i].value if i < len(cells) else None
                if not any(v is not None and str(v).strip() for v in raw.values()):
                    continue
                out["rows"] += 1
                try:
                    for name, index in columns.items():
                        if name in HEADERS and index < len(cells) and cells[index].data_type in ("f", "e"):
                            raise ValueError(f"{get_column_letter(index+1)}{row} {name}含公式或错误，请改填静态值")
                    product = _tariff(raw, row, batch, warnings)
                except ValueError as exc:
                    errors.append(f"第 {row} 行{exc}")
                    continue
                name = product["name"]
                if name in seen:
                    old = seen[name]
                    if _rights(old) == _rights(product):
                        out["duplicates"] += 1
                    else:
                        conflicts.add(name)
                        errors.append(f"第 {old['row']} 行与第 {row} 行“{name}”同名但资费或权益冲突，"
                                      f"月费分别为 {old['fee']:g}、{product['fee']:g} 元，请保留正确版本")
                    continue
                seen[name] = product
            out["products"] = [p for name, p in seen.items() if name not in conflicts]
            if not out["rows"]:
                errors.append("套餐库只有表头，请补充产品数据")
        finally:
            wb.close()
    except ValueError as exc:
        errors.append(str(exc))
    except Exception:
        errors.append("无法读取文件，请使用未加密、未损坏的 .xlsx 套餐库")
    return out


def _recent_months(as_of):
    year, month = map(int, as_of.split("-"))
    if not 1 <= month <= 12:
        raise ValueError("账期应为 YYYY-MM")
    months = []
    for back in (3, 2, 1):
        y, m = divmod(year * 12 + month - 1 - back, 12)
        months.append(f"{y:04d}-{m+1:02d}")
    return months


def _shared_usage(records, months, out):
    """Normalize only the temporary calculation rows. Never alter bill evidence."""
    linked = set()
    for month in months:
        for field, label, scale in (("gb", "流量", 1000), ("minutes", "通话", 1)):
            pools = {}
            for i, card in enumerate(records):
                bill = card.get(month, {})
                scope = bill.get(field + "Scope", "card")
                if scope == "card":
                    continue
                pool = str(bill.get(field + "Pool") or "").strip()
                if scope not in ("total", "covered") or not pool:
                    raise ValueError(f"第 {i+1} 张卡 {month} 请确认{label}口径和共享组")
                pools.setdefault(pool, []).append((i, scope, bill))
            for code, items in pools.items():
                title = f"{month} {code}组{label}"
                totals = [b for _, scope, b in items if scope == "total"]
                if len(totals) != 1 or len(items) < 2:
                    raise ValueError(title + "须有一张共享总量卡和至少一张已含卡，请核对覆盖成员")
                total = _num(totals[0].get(field), title + "共享总量", scale)
                parts = 0
                for _, scope, bill in items:
                    if scope == "covered":
                        if bill.get(field) is not None:
                            parts += _num(bill[field], title + "分项", scale)
                        bill[field] = 0  # contribution already counted on the total row
                if parts > total:
                    raise ValueError(title + "已知分项超过共享总量，请核对账单")
                linked.add(frozenset(i for i, _, _ in items))
                out["warnings"].append(title + "按同月共享总量计算一次，整组保留或一同办理。")
    return linked


def _household(members, today, out):
    """Group charges by month and payer, volumes by month and line."""
    recent = _recent_months(today)
    seen, by_card = set(), []
    for card in members:
        tail, operator = card.get("phone"), card.get("carrier")
        if tail and operator:
            matches = sorted(str(m.get("id")) for m in members
                             if m.get("phone") == tail and m.get("carrier") == operator)
            if len(matches) > 1 and card.get("distinctCards") != "/".join([operator, tail, *matches]):
                raise ValueError("同一运营商有多张同尾号卡，请逐张确认归属。")
    errors, warnings = out["errors"], out["warnings"]
    for i, card in enumerate(members):
        key = str(card.get("id") or "").strip()
        if not key or key in seen:
            raise ValueError("每张卡须有独立编号，请检查是否重复导入")
        seen.add(key)
        name = str(card.get("name") or f"第 {i+1} 张卡")
        if card.get("mode", "flex") not in ("join", "flex", "keep"):
            raise ValueError(f"请核对{name}的调整意愿")
        records = {}
        for bill in card.get("bills") or []:
            month = str(bill.get("month") or "").strip()
            if month not in recent:
                warnings.append(f"{name}的{month or '未标月份'}账单不在最近三个完整月内，未计入")
                continue
            existing = records.setdefault(month, {})
            for field in ("fee", "gb", "minutes", "billId", "gbScope", "gbPool", "minutesScope", "minutesPool"):
                value = bill.get(field)
                if value is None or value == "":
                    continue
                if field in existing and existing[field] != value:
                    errors.append(f"{name} {month} 的账单有冲突，请确认唯一的费用与用量")
                existing[field] = value
        if not records:
            errors.append(f"请给{name}补充 {recent[0]} 至 {recent[-1]} 中至少一个完整月的账单")
        by_card.append(records)
    if errors:
        return None

    common = [m for m in recent if all(m in records for records in by_card)]
    if not common:
        errors.append("成员之间没有共同账期，请补齐同一个完整月的账单")
        return None
    if any(len(bills) != len(common) for bills in by_card):
        warnings.append(f"各卡月份不齐，月均费用和全家峰值仅按共同账期 {'、'.join(common)} 计算。")

    linked = _shared_usage(by_card, recent, out)
    volumes = []
    for idx, bills in enumerate(by_card):
        row = []
        for month in common:
            bill = bills[month]
            label = f"{members[idx].get('name') or '成员'} {month} "
            try:
                fee = _num(bill.get("fee"), label + "通信费", 100)
                gb = _num(bill.get("gb"), label + "已用流量", 1000)
                voice = _num(bill.get("minutes"), label + "通话分钟")
            except ValueError as exc:
                errors.append(str(exc))
                continue
            reference = str(bill.get("billId") or "").strip()
            payer = ("bill", reference) if reference else ("card", idx)
            row.append((payer, fee, gb, voice))
        volumes.append(row)
    if errors:
        return None

    charges, fees, history = [], [], []
    for k, month in enumerate(common):
        payers, gb, voice = {}, 0, 0
        for i, values in enumerate(volumes):
            payer, price, flow, minutes = values[k]
            group = payers.setdefault(payer, {"price": price, "cards": set(), "ref": payer[1] if payer[0] == "bill" else ""})
            if group["price"] and price and price != group["price"]:
                errors.append(f"{month} 同一付款账单出现不同金额，请核实统付总额和分项")
            group["price"] = max(group["price"], price)
            group["cards"].add(i)
            gb += flow
            voice += minutes
        charges.append(list(payers.values()))
        if len(payers) < len(members):
            warnings.append(f"{month} 共 {len(members)} 张卡，按 {len(payers)} 份独立付款账单去重。")
        total = sum(p["price"] for p in payers.values())
        fees.append(total)
        history.append(dict(month=month, fee=_yuan(total), gb=gb / 1000, minutes=voice))
    if errors:
        return None
    out["summary"].update(
        months=common, monthly=_yuan(_mean(fees)), annual=_yuan(_mean(fees, 12)),
        gb=max(h["gb"] for h in history), minutes=max(h["minutes"] for h in history),
        history=history,
    )
    # Missing family members prevent pricing that month, but known usage is
    # still a lower bound for the group it belongs to. Never combine months.
    usage = [
        {i: values[k][2:] for i, values in enumerate(volumes)}
        for k in range(len(common))
    ]
    periods = list(common)
    for month in recent:
        if month in common:
            continue
        observed = {}
        for i, records in enumerate(by_card):
            bill = records.get(month, {})
            namestr = members[i].get("name") or "成员"
            known = tuple(
                _num(bill[field], f"{namestr} {month} {label}", scale)
                if field in bill else None
                for field, label, scale in (("gb", "已用流量", 1000), ("minutes", "通话分钟", 1))
            )
            if any(value is not None for value in known):
                observed[i] = known
        if observed:
            usage.append(observed)
            periods.append(month)
            warnings.append(
                f"{month} 仅有部分用量，按各组已知的同月合计核对用量下限。请补齐后复核容量。"
            )
    return usage, charges, periods, linked


def _connections(lines, charges, out):
    """Account for old fees once in the baseline and per retained subset."""
    addresses, retained = [], []
    seen = set()
    independent = 0
    for i, item in enumerate(lines):
        name = str(item.get("name") or f"地址 {i+1}").strip()
        if not name or name in seen:
            raise ValueError("请为每条宽带指定不同的地点代号")
        seen.add(name)
        action = item.get("action", "new")
        billing = item.get("billing")
        if action not in ("new", "replace", "keep"):
            raise ValueError(name + "宽带需确认保留、替换或新装")
        speed = _speed(item.get("speed"), name + "宽带速率")
        if action != "keep":
            addresses.append({"name": name, "speed": speed})
        if action == "new":
            continue
        if billing == "independent":
            price = _num(item.get("oldFee"), name + "原宽带月费", 100)
            independent += price
            if action == "keep":
                retained.append(name)
                for month in charges:
                    month.append({"cards": set(), "price": price, "ref": ""})
            out["warnings"].append(f"{name}原宽带每月独立付费 {_yuan(price):g} 元，计入原支出。")
        elif billing == "included":
            ref = str(item.get("billId") or "").strip()
            if not ref:
                raise ValueError(name + "宽带已含，请填写对应的付款账单代号")
            split = item.get("splitFee")
            if split is not None:
                split = _num(split, name + "拆分后月费", 100)
            for month in charges:
                bill = next((b for b in month if b["ref"] == ref), None)
                if not bill:
                    raise ValueError(name + "宽带未能在每个共同月对应到付款账单，请核对代号")
                bill.setdefault("bundles", []).append((action, split))
            if action == "keep":
                retained.append(name)
            out["warnings"].append(name + "原宽带已含在账单 " + ref + "，原支出不重复相加。")
        else:
            raise ValueError(name + "请确认原宽带是单独付费还是已含在账单中")
    summary = out["summary"]
    if independent:
        for row in [summary, *summary["history"]]:
            key = "monthly" if row is summary else "fee"
            row[key] = _yuan(_num(row[key], "原支出", 100) + independent)
        summary["annual"] = _yuan(_num(summary["annual"], "原年费", 100) + independent * 12)
    return addresses, retained


def _retained(charges, keep):
    prices = []
    for month in charges:
        monthly = 0
        for bill in month:
            for action, split in bill.get("bundles", ()):
                if bill["cards"] <= keep:
                    if action == "replace":  # old mobile tariff after removing the line is unknown
                        return None
                elif action == "keep":
                    if split is None:
                        return None
                    monthly += split
            if bill["cards"] <= keep:
                monthly += bill["price"]
            elif bill["cards"] & keep:
                # No evidence for a split-bill tariff. Do not invent a residual price.
                return None
        prices.append(monthly)
    return _mean(prices), _mean(prices, 12)


def _splits(cards):
    """Generate unordered partitions once, balanced groups first."""
    yield (cards,)
    for size in sorted(range(1, len(cards)), key=lambda n: abs(2*n - len(cards))):
        for rest in combinations(cards[1:], size-1):
            first = (cards[0],) + rest
            yield (first, tuple(i for i in cards if i not in first))


def _layouts(count, pools):
    all_lines = tuple(range(count))
    if pools == 1:
        return [(all_lines,)] if count <= 2 else []
    # Prefer alternating addresses when cost and coverage are identical.
    layouts = [(all_lines[::2], all_lines[1::2])]
    for n in range(max(0, count-2), min(count, 2) + 1):
        for picks in combinations(all_lines, n):
            layout = (picks, tuple(i for i in all_lines if i not in picks))
            if layout != layouts[0]:
                layouts.append(layout)
    return layouts


def _cover(product, addresses):
    """Assign a distinct available line to each address, fastest first."""
    if len(addresses) > product["lines"]:
        return None
    if not addresses:
        return [], 0
    slots = [(1, product["speed"], 0)]
    if len(addresses) == 2:
        if not product.get("secondSpeed") or product.get("secondFee") is None:
            return None
        slots.append((2, product["secondSpeed"], _num(product["secondFee"], "二宽月费", 100)))
    lines = []
    for address, (index, capacity, fee) in zip(
        sorted(addresses, key=lambda a: -a["speed"]), sorted(slots, key=lambda s: -s[1])
    ):
        if capacity < address["speed"]:
            return None
        lines.append(dict(**address, provided=capacity, fee=_yuan(fee), index=index))
    return sorted(lines, key=lambda item: item["index"]), sum(s[2] for s in slots)


def _match(members, broadband, products, usage, charges, periods, linked, kept_lines, out, review, page, route, leads):
    # Keep separate rows in the catalog. For matching only, present identical
    # terms as alternatives rather than making them look like different plans.
    distinct = {}
    for product in products:
        # Only undecorated legacy Excel rows have interchangeable rights.
        key = product["id"] if product.get("mode") or product.get("terms") else _rights(product)
        if key in distinct:
            distinct[key][1].append(product["name"])
        else:
            distinct[key] = (product, [])
    catalog = list(distinct.values())
    review.bind_prices([p for p, _ in catalog], out)
    if len(catalog) > 256:
        raise ValueError("请先按地区和条件筛选套餐，单次最多比较 256 种不同权益")
    names = [str(m.get("name") or f"成员 {i+1}") for i, m in enumerate(members)]
    ids = [str(m["id"]) for m in members]
    locked = {i for i, m in enumerate(members) if m.get("mode") == "keep" or (m.get("stayCarrier") and m.get("carrier") != "联通")}
    locked.update(review.blocked_cards)
    flexible = [i for i, m in enumerate(members) if i not in locked and m.get("mode", "flex") == "flex"]
    candidates = tuple(i for i in range(len(members)) if i not in locked)
    if not candidates:
        out["warnings"].append("所有号码都已保留原服务。选择至少一张可调整的卡后，可继续比价。")
        return

    @lru_cache(maxsize=None)
    def demand(cards):
        return tuple(
            max(sum(month[i][j] for i in cards if i in month and month[i][j] is not None)
                for month in usage)
            for j in (0, 1)
        )

    @lru_cache(maxsize=None)
    def connection(index, addresses):
        return _cover(catalog[index][0], [broadband[a] for a in addresses])

    # Input usage is in thousandths of a GB. Round the allowance down only
    # for capacity comparisons so that 200 MB never covers 0.196 GB.
    resources = [(_num(p["fee"], "套餐月费", 100),
                  int(p["gb"] * 1000) if p.get("code") else _num(p["gb"], "流量", 1000),
                  _num(p["minutes"], "语音"), _num(p["subCards"], "副卡数") + 1)
                 for p, _ in catalog]

    @lru_cache(maxsize=None)
    def rate_table(index, count, line_fee):
        return tuple(v + line_fee for v in review.rate(catalog[index][0], count - 1))

    @lru_cache(maxsize=None)
    def group_rates(index, cards, places):
        p = catalog[index][0]
        if p.get("mode") != "meter":
            return rate_table(index, len(cards), connection(index, places)[1])
        # Each single-card history can have different metered charges, even
        # when the peak consumption and group size are the same.
        values = [month[cards[0]] for _, month in sorted(zip(periods, usage)) if cards[0] in month]
        if not values or any(None in pair for pair in values):
            return ()
        rates = [metered_rate(p, *pair) for pair in values]
        return tuple(rates[i % len(rates)] for i in range(12))

    @lru_cache(maxsize=None)
    def offers(cards, addresses):
        gb, minutes = demand(cards)
        eligible = []
        for i, (_, flow, voice, size) in enumerate(resources):
            p = catalog[i][0]
            metered = p.get("mode") == "meter"
            if len(cards) > size or (not metered and (gb > flow or minutes > voice)):
                continue
            line = connection(i, addresses)
            if line is None:
                continue
            rates = group_rates(i, cards, addresses)
            if rates:
                total = sum(rates) + review.setup(p, line[0])
                eligible.append((rates[0], 0 if metered else flow - gb,
                                 0 if metered else voice - minutes, i, total))
        return sorted(eligible, key=lambda item: (item[4], *item[1:4]))

    # A one-pool explanation helps distinguish a group split from simply
    # recommending a higher priced package.
    gb, minutes = demand(candidates)
    gaps = []
    gap_gb = gb - max(r[1] for r in resources)
    gap_min = minutes - max(r[2] for r in resources)
    line_gap = len(broadband) - max(p["lines"] for p, _ in catalog)
    card_gap = len(candidates) - max(r[3] for r in resources)
    has_meter = len(candidates) == 1 and not broadband and any(p.get("mode") == "meter" for p, _ in catalog)
    if gap_gb > 0 and not has_meter:
        gaps.append(f"流量差 {gap_gb / 1000:g} GB")
    if gap_min > 0 and not has_meter:
        gaps.append(f"语音差 {gap_min} 分钟")
    if line_gap > 0:
        gaps.append(f"还需 {line_gap} 条宽带")
    if card_gap > 0:
        gaps.append(f"还需 {card_gap} 个卡位")
    if gaps:
        out["warnings"].append("可调整号码若共用一套，" + "，".join(gaps) + "。已比较分组和保留原服务。")
        # Explain a cheaper incomplete one-pool quote without ranking it as
        # an eligible recommendation. Only a shortage of lines is tolerated
        # here. Card, data and voice requirements must still all be met.
        remaining = _retained(charges, locked)
        covered = len(broadband) - line_gap
        if (remaining and line_gap > 0 and 0 < covered < len(broadband)
                and (partial := offers(candidates, tuple(range(covered))))):
            incomplete = _yuan(partial[0][0] + remaining[0])
            missing = "、".join(line["name"] for line in broadband[covered:])
            out["warnings"].append(
                f"单套已列费用 {incomplete:g} 元/月，未覆盖{missing}宽带，未计入完整方案。"
            )

    layouts = {n: _layouts(len(broadband), n) for n in (1, 2)}
    results = {}
    shared_split = False
    # A retained subset has a fixed cost. Each remaining number belongs to
    # exactly one new group and each address is matched to exactly one line.
    for n in range(len(flexible) + 1):
        for extra in combinations(flexible, n):
            keep = locked.union(extra)
            active = tuple(i for i in candidates if i not in keep)
            if not active:
                continue
            retained = _retained(charges, keep)
            if retained is None:
                shared_split = True
                continue
            once, deltas = review.changes(keep)
            fixed = retained[1] + once + sum(deltas)
            for split in _splits(active):
                if linked and any(not any(pool.issubset(group) for group in (*split, keep)) for pool in linked):
                    continue
                for layout in layouts[len(split)]:
                    choices = [offers(cards, places) for cards, places in zip(split, layout)]
                    if not all(choices):
                        continue
                    # Visit the full Cartesian product, including changes to
                    # both groups. Keep the cheapest allocation of each mix.
                    for selected in cartesian(*choices):
                        total = fixed + selected[0][4]
                        if len(selected) == 1:
                            mix = (selected[0][3],)
                        else:
                            total += selected[1][4]
                            a, b = selected[0][3], selected[1][3]
                            mix = (a, b) if a <= b else (b, a)
                        key = (extra, mix)
                        previous = results.get(key)
                        if previous and previous[0][0] <= total:
                            continue
                        sort = (total, len(split), n, sum(opt[1] for opt in selected),
                                sum(opt[2] for opt in selected))
                        results[key] = (sort, split, layout, selected, sorted(keep), retained,
                                        sum(opt[0] for opt in selected))

    if shared_split:
        out["warnings"].append("已排除拆开统付账单且保留费用不明的组合。请核实拆分后资费（含原宽带单独保留价或撤线后手机资费）。")
    # Compare against keeping service before route filtering or pagination.
    # A new broadband requirement cannot be met just by keeping a phone line.
    if len(members) == 1 and not review.lines and all(p.get("code") for p in products):
        cheapest = min((item[0][0] for item in results.values()), default=None)
        out["singleReview"] = compare_single(members[0], products, out["summary"], review, cheapest, leads)
    if not results:
        if linked:
            out["warnings"].append("已排除需要拆开共享用量组的组合。若允许拆组，请先核实各卡实际用量。")
        out["warnings"].append("请补充当地可选套餐、加包或宽带资费，或与客户核对允许调整的号码和各处速率。")
        return
    def path(entry):
        _, split, layout, selected, kept, *_ = entry
        if kept:
            return "partial"
        if len(split) > 1:
            return "split"
        if len(split[0]) > 1 or layout[0]:
            return "family"
        return "meter" if catalog[selected[0][3]][0].get("mode") == "meter" else "single"

    counts = {}
    matches = []
    for item in results.values():
        category = path(item)
        counts[category] = counts.get(category, 0) + 1
        if not route or route == category:
            matches.append(item)
    ranked = sorted(matches, key=lambda x: x[0])
    first_index = (page - 1) * PAGE_SIZE
    out.update(totalPlans=len(results), routeCounts=counts, matchedPlans=len(ranked),
               pageSize=PAGE_SIZE, page=page, route=route)
    if first_index >= len(ranked):
        out.pop("singleReview", None)
        out["errors"].append("未找到该页方案，请从第一页重新比较。")
        return
    if len(ranked) > 1:
        first, backup = ranked[0][0], ranked[1][0]
        if first[0] == backup[0] and first[-1] > backup[-1]:
            out["warnings"].append("同价组合各有余量优势，请按客户偏好确认主备。")

    @lru_cache(maxsize=None)
    def cheaper(cards, places, monthly, index_selected):
        needs = demand(cards)
        peaks = [periods[next(k for k, month in enumerate(usage)
                             if sum(month.get(i, (0, 0))[j] or 0 for i in cards) == need)]
                 for j, need in enumerate(needs)]
        reasons = []
        for i, (fee, flow, voice, size) in enumerate(resources):
            if fee >= monthly and fee >= resources[index_selected][0]:
                continue
            product = catalog[i][0]
            why = []
            if product.get("mode") != "meter" and needs[0] > flow:
                why.append(f"{peaks[0]} 流量差 {(needs[0]-flow)/1000:g} GB")
            if product.get("mode") != "meter" and needs[1] > voice:
                why.append(f"{peaks[1]} 通话差 {needs[1]-voice} 分钟")
            if len(cards) > size:
                why.append(f"少 {len(cards)-size} 个卡位")
            line = connection(i, places)
            if line is None:
                speeds = sorted([product["speed"], product.get("secondSpeed") or 0][:product["lines"]], reverse=True)
                for k, a in enumerate(sorted((broadband[a] for a in places), key=lambda v: -v["speed"])):
                    if k >= len(speeds) or not speeds[k]:
                        why.append(a["name"] + "缺宽带名额")
                    elif speeds[k] < a["speed"]:
                        why.append(f"{a['name']}需 {a['speed']} 兆，只提供 {speeds[k]} 兆")
                if not why:
                    why.append("二宽价格或速率待核实")
            elif not why:
                other_rates = group_rates(i, cards, places)
                if not other_rates:
                    why.append("按量计费缺少完整数据")
                else:
                    other = sum(other_rates) + review.setup(product, line[0])
                    chosen = sum(group_rates(index_selected, cards, places)) + review.setup(
                        catalog[index_selected][0], connection(index_selected, places)[0])
                    why.append(f"按已列费用，该组首年比本档多 {_yuan(other-chosen):g} 元" if other > chosen
                               else "该组首年费用相同" if other == chosen else "有更低的首年费用，可查看其他方案")
            reasons.append((fee, f"{product['name']}（{_yuan(fee):g} 元档）" + "，".join(why)))
        return [s for _, s in sorted(reasons, reverse=True)]

    for order, item in enumerate(ranked[first_index:first_index + PAGE_SIZE], first_index + 1):
        rank, split, layout, selected, kept, retained, base = item
        groups = []
        rates = []
        for cards, places, (monthly, _, _, index, _) in zip(split, layout, selected):
            rates.append(group_rates(index, cards, places))
            product, alternatives = catalog[index]
            flow, voice = demand(cards)
            groups.append({
                "product": product, "alternatives": alternatives,
                "cheaper": cheaper(cards, places, monthly, index),
                "names": [names[i] for i in cards], "memberIds": [ids[i] for i in cards],
                "gb": flow / 1000, "minutes": voice,
                "lines": connection(index, places)[0], "monthly": _yuan(monthly),
            })
        explanation = ("分为两组独立办理" if len(groups) == 2 else
                       "用一套共享" if len(split[0]) > 1 else "单卡办理")
        if any(g["product"].get("mode") == "cloud" and len(g["names"]) == 1 and not g["lines"] for g in groups):
            explanation += "（云智单办条件须核实）"
        explanation += f"，覆盖 {sum(map(len, split))} 张卡"
        if broadband:
            explanation += f"和 {len(broadband)} 处宽带"
        if kept_lines:
            explanation += "，另保留" + "、".join(kept_lines) + "原宽带"
        if kept:
            explanation += "，" + "、".join(names[i] for i in kept) + "保留原服务"
        first_retained = retained[0] + review.changes(kept)[1][0]
        identity = [(g["product"].get("id", g["product"]["name"]), g["memberIds"],
                     [l["name"] for l in g["lines"]], g["product"].get("batch")) for g in groups]
        proposal = {
            "planId": hashlib.sha256(repr(identity).encode()).hexdigest()[:20],
            "route": path(item), "order": order,
            "monthly": _yuan(base + first_retained), "annual": _yuan(rank[0]),
            "saving": _yuan(_num(out["summary"]["annual"], "原服务年费", 100) - rank[0]),
            "groups": groups, "keptIds": [ids[i] for i in kept], "keptNames": [names[i] for i in kept],
            "keptLines": kept_lines, "keptFee": _yuan(first_retained), "reason": explanation + "。",
        }
        review.complete(proposal, retained[1], rates, out)
        out["plans"].append(proposal)


def plan(members: list[dict], broadband: list[dict], products: list[dict], *, as_of=None, page=1, route="") -> dict:
    """Summarize bills even when no products are available. Never under-provision."""
    out = {
        "summary": dict(months=[], monthly=0, annual=0, gb=0, minutes=0,
                        members=len(members), history=[]),
        "plans": [], "warnings": [], "errors": [], "assumptions": list(ASSUMPTIONS),
    }
    try:
        if not members:
            raise ValueError("请先添加家庭成员的账单")
        if len(members) > 10:
            raise ValueError("本次最多同时规划 10 张卡")
        current = as_of or date.today().strftime("%Y-%m")
        data = _household(members, current, out)
        if data is None:
            return out
        if any(b.get('voiceEstimate') for m in members for b in m.get('bills',[])):
            out["assumptions"].append("语音按官网通信时长合计向上取整，可能含接听或呼转，仅用于容量规划。无记录月份按零试算。")
        addresses, kept_lines = _connections(broadband, data[1], out)
        review = Review(members, broadband, current)
        review.attach(out)
        review.price_setup(out)
        for member in members:
            if member.get("intentPending"):
                out["errors"].append((member.get("name") or "成员") + "的办理意愿待确认")
            if member.get("stayCarrier") and member.get("carrier") != "联通":
                out["warnings"].append((member.get("name") or "成员") + "不换运营商，仅按原服务保留，本网调档需另核。")
        if out["errors"]:
            return out
        if not products:
            out["warnings"].append("已按本次范围汇总。请确认需求及可选产品后再试算。")
            return out
        if len(addresses) > 4:
            out["warnings"].append("本次两套产品最多分配四条宽带。请补充更多线路的可办产品。")
            return out
        if review.blocked_lines or any(members[i].get("mode") == "join" for i in review.blocked_cards):
            out["warnings"].append("办理条件与必选需求冲突。请先处理标明的限制或确认变更需求，再比价。")
            return out
        day = date.today().isoformat() if not as_of else current + "-01"
        selected_products, leads = resolve_selection(products, day)
        _match(members, addresses, selected_products, *data, kept_lines, out, review, page, route, leads)
    except ValueError as exc:
        out["errors"].append(str(exc))
        out["plans"] = []
    except (KeyError, TypeError, AttributeError, IndexError):
        out["errors"].append("请检查号码、月份、宽带和套餐字段是否完整")
        out["plans"] = []
    if out["errors"]:
        out.pop("singleReview", None)
    return out
