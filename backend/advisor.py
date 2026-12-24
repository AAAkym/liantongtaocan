"""Local business checks. Facts belong to the current card or line, never a global session."""

from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from itertools import combinations
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

# Rates in cents and allowances in milli-GB or minutes. No raw transcripts,
# full subscriber numbers, street addresses or credentials in the evidence.
KINDS = (
    "port",
    "contract",
    "coverage",
    "socket",
    "speedLimit",
    "exit",
    "install",
    "secondary",
    "oldRise",
    "promo",
    "dataLimit",
    "voiceLimit",
    "oldSpeed",
)
REGIONS = (
    "郑州",
    "洛阳",
    "开封",
    "平顶山",
    "安阳",
    "鹤壁",
    "新乡",
    "焦作",
    "濮阳",
    "许昌",
    "漯河",
    "三门峡",
    "南阳",
    "商丘",
    "信阳",
    "周口",
    "驻马店",
    "济源",
    "河南",
    "未注明",
)
COMMON = {"promo", "secondary"}
LINE_KINDS = {"install", "coverage", "socket", "speedLimit", "oldSpeed"}
CARD_KINDS = {"port", "dataLimit", "voiceLimit"}
LABELS = dict(
    port="携出",
    contract="合约",
    coverage="联通宽带覆盖",
    socket="联通端口",
    speedLimit="联通可装上限",
    exit="解约费",
    install="装机费",
    secondary="每张新副卡月费",
    oldRise="原服务优惠",
    promo="新套餐优惠",
    dataLimit="原套餐流量",
    voiceLimit="原套餐通话",
    oldSpeed="原宽带速率",
)


class Note(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str
    value: int = Field(ge=0, le=100_000_000, strict=True)
    source: Literal["客户口述", "营业厅反馈", "运营商客服", "合同或账单", "官网反馈"]
    region: str = "未注明"
    recorded: date
    until: str = Field(default="", pattern=r"^(?:20\d\d-(?:0[1-9]|1[0-2]))?$")
    months: int = Field(default=0, ge=0, le=120, strict=True)
    tier: int = Field(default=0, ge=0, le=100_000_000, strict=True)
    target: str = Field(default="", pattern=r"^(?:zz-[a-f0-9]{12}/[0-9]{2}[A-Z]{2}[0-9]{6})?$")
    operator: Literal["移动", "联通", "电信", "广电", ""] = ""
    tail: str = Field(default="", pattern=r"^(?:[0-9]{4})?$")
    place: str = Field(default="", pattern=r"^(?:[^0-9\r\n]+[0-9]{0,2})?$", max_length=20)

    @model_validator(mode="after")
    def validate_note(self):
        if self.kind not in KINDS or self.region not in REGIONS or self.recorded > date.today():
            raise ValueError("请核对核验类别、地区和登记时间")
        if self.kind in ("port", "contract", "coverage", "socket") and self.value not in (0, 1):
            raise ValueError("核验结论无效")
        if self.kind != "promo" and (self.tier or self.months or self.target):
            raise ValueError("仅限新套餐优惠使用档位与优惠月数")
        if self.kind not in ("contract", "promo", "oldRise") and self.until:
            raise ValueError("核对费用有效期")
        if self.kind == "promo" and (
            not self.tier or self.value > self.tier or bool(self.months) == bool(self.until)
        ):
            raise ValueError("请明确套餐档位、优惠金额和期限")
        if self.kind == "oldRise" and not self.until:
            raise ValueError("请明确原优惠结束月份")
        if self.kind in ("oldSpeed", "speedLimit") and not self.value:
            raise ValueError("请核对速率")
        return self

    @property
    def key(self):
        return self.kind, self.target or self.tier

    def describe(self):
        k, v = self.kind, self.value
        if k == "port":
            return "携出条件已反馈可行" if v else "暂不能携出"
        if k == "contract":
            return (
                "合约限制已解除"
                if v
                else "合约待处理，变更条件需复核" + (f"（约至 {self.until}）" if self.until else "")
            )
        if k == "socket":
            return "联通有可用端口" if v else "联通暂无可用端口"
        if k == "coverage":
            return "联通宽带有覆盖" if v else "联通宽带暂无覆盖"
        if k == "promo":
            term = f"前 {self.months} 个月" if self.months else f"至 {self.until}（含）"
            label = self.target.split("/")[-1] + " " if self.target else ""
            return f"{label}{money(self.tier)} 元档{term}，每套每月减 {money(v)} 元"
        if k == "oldRise":
            return f"原优惠至 {self.until}（含），之后每月增 {money(v)} 元"
        if k in ("dataLimit", "voiceLimit"):
            return LABELS[k] + (f" {v / 1000:g} GB" if k == "dataLimit" else f" {v} 分钟")
        if k in ("oldSpeed", "speedLimit"):
            return f"{LABELS[k]} {v} 兆"
        return LABELS[k] + f" {money(v)} 元" + ("" if k == "secondary" else "（一次性）")

    def evidence(self):
        return (
            f"{self.source} · {self.region if self.region != '未注明' else '地区未注明'} · {self.recorded} 登记"
        )


def money(cents):
    return f"{cents / 100:.2f}".rstrip("0").rstrip(".")


def cents(value):
    return int((Decimal(str(value)) * 100).to_integral_value(rounding=ROUND_HALF_UP))


def shift(ym, n):
    year, month = map(int, ym.split("-"))
    y, m = divmod(year * 12 + month - 1 + n, 12)
    return f"{y:04d}-{m + 1:02d}"


def notes(item):
    if not isinstance(item.get("advisory", []), list) or len(item.get("advisory", [])) > 24:
        raise ValueError("条目过多，请先核对业务条件。")
    try:
        result = [Note.model_validate(raw) for raw in item.get("advisory", [])]
        if len(set(n.key for n in result)) != len(result):
            raise ValueError
        return result
    except (ValueError, TypeError):
        raise ValueError("业务核验信息格式有误，请更正条件后再试算。") from None


def bound(note, item):
    if note.kind in COMMON:
        return "bills" in item
    if "bills" in item:
        return (
            note.kind not in LINE_KINDS
            and not note.place
            and note.operator == (item.get("carrier") or "")
            and (not note.tail or note.tail == item.get("phone"))
        )
    return (
        note.kind not in CARD_KINDS
        and note.kind != "oldRise"
        and note.place == item.get("name")
        and note.operator == (item.get("carrier") or "")
    )


def card_title(cards, i):
    m = cards[i]
    name = str(m.get("name") or f"第 {i + 1} 张卡")
    if sum(x.get("name") == name for x in cards) > 1:
        return f"{name}（{m.get('carrier') or '待核'} · 第 {i + 1} 张卡）"
    return name


def put(item, note):
    previous = notes(item)
    item["advisory"] = [n.model_dump(mode="json", exclude_defaults=True) for n in previous if n.key != note.key]
    item["advisory"].append(note.model_dump(mode="json", exclude_defaults=True))
    notes(item)


class Review:
    """One calculation's evidence and decisions, shared by intake, offer and chat."""

    def __init__(self, members, lines, today):
        self.members, self.lines = members, lines
        self.today = today
        self.window = [shift(today, i) for i in range(1, 13)]
        self.periods = [shift(today, -i) for i in (1, 2, 3)]
        self.flags, self.records = [], []
        self.blocked_cards, self.blocked_lines = {}, []
        self.global_notes = {}
        self.by_card, self.by_line = [], []
        for items, result, prefix in ((members, self.by_card, "C"), (lines, self.by_line, "L")):
            for i, item in enumerate(items):
                label = card_title(members, i) if prefix == "C" else item["name"] + "宽带"
                subject = f"{prefix}{i + 1}"
                usable = {}
                result.append(usable)
                for note in notes(item):
                    if not bound(note, item):
                        self.flag(
                            0,
                            "stale",
                            subject,
                            label + "的归属已变，旧核验结果已停用。请重新核对运营商、地点和相关费用。",
                        )
                        continue
                    if note.kind in COMMON:
                        old = self.global_notes.get(note.key)
                        if old and old != note:
                            raise ValueError("同一产品优惠或副卡费有不同记录，请重新说明本次费用。")
                        if old:
                            continue
                        self.global_notes[note.key] = note
                    else:
                        usable[note.kind] = note
                    owner = "本次比较" if note.kind in COMMON else label
                    self.records.append(f"{owner} · {note.describe()}（{note.evidence()}）")
        self._eligibility()
        if len(members) == 1:
            self.flag(
                4,
                "single",
                "C1",
                "当前只有一张卡。若要看全家支出，请继续添加家人并核对旧宽带，单卡结果只供本人参考。",
            )
        self._usage()
        self._check_charges()
        self.flags.sort(key=lambda x: x["priority"])

    def flag(self, priority, code, subject, text):
        if not any(f["code"] == code and f["subject"] == subject for f in self.flags) or code in {
            "over_limit",
            "low_use",
        }:
            self.flags.append(dict(priority=priority, code=code, subject=subject, text=text))

    def _eligibility(self):
        for i, (m, facts) in enumerate(zip(self.members, self.by_card)):
            title, subject = card_title(self.members, i), f"C{i + 1}"
            if m.get("mode") == "keep" or (m.get("stayCarrier") and m.get("carrier") != "联通"):
                continue
            conditions = []
            contract, port = facts.get("contract"), facts.get("port")
            if contract and not contract.value:
                conditions.append(contract.describe())
            if m.get("carrier") != "联通" and port and not port.value:
                conditions.append("暂不能携出")
            if conditions:
                self.blocked_cards[i] = "、".join(conditions)
                next_step = (
                    f"若同意，先说「{m.get('name') or title}保留原服务」再比较其他号码"
                    if m.get("mode") == "join"
                    else "比较时先保留该卡原服务"
                )
                self.flag(
                    0,
                    "restricted",
                    subject,
                    f"{title}{self.blocked_cards[i]}。{next_step}，限制解除后再向原运营商复核。",
                )
            elif m.get("carrier") not in ("联通", None, "") and not port:
                self.flag(
                    4, "port_pending", subject, f"{title}若要携号转网，请先向原运营商确认携出资格和关联业务。"
                )
            elif not contract:
                self.flag(
                    5, "contract_pending", subject, f"{title}变更前，请向运营商核对合约、解约成本及原有优惠。"
                )
        for i, (line, facts) in enumerate(zip(self.lines, self.by_line)):
            title, subject = line["name"] + "宽带", f"L{i + 1}"
            action = line.get("action", "new")
            speed = line.get("speed") or 0
            if action == "pending":
                self.flag(
                    1, "line_pending", subject, f"{title}是原线保留、替换还是新装？请先确认，避免重复付费。"
                )
                continue
            limit, coverage, contract = facts.get("speedLimit"), facts.get("coverage"), facts.get("contract")
            if action != "keep":
                reasons = []
                if coverage and not coverage.value:
                    reasons.append("联通暂未覆盖")
                if "socket" in facts and not facts["socket"].value:
                    reasons.append("联通暂无可用端口")
                if limit and str(speed).isdigit() and limit.value < int(speed):
                    reasons.append(f"可装上限 {limit.value} 兆，低于所需 {speed} 兆")
                if action == "replace" and contract and not contract.value:
                    reasons.append(contract.describe())
                if reasons:
                    self.blocked_lines.append(i)
                    remedy = (
                        "先保留原线，或核实解约和装机条件"
                        if action == "replace"
                        else "请查端口和可装速率，客户接受后再改需求"
                    )
                    self.flag(
                        0, "line_blocked", subject, title + "，" + "，".join(reasons) + "。" + remedy + "。"
                    )
                else:
                    missing = [
                        name
                        for key, name in (("coverage", "覆盖"), ("socket", "端口"), ("speedLimit", "可装速率"))
                        if key not in facts
                    ]
                    if missing:
                        self.flag(
                            3,
                            "coverage_pending",
                            subject,
                            title + "请向联通核对" + "、".join(missing) + "，表内速率不代表当地能装。",
                        )
            old = facts.get("oldSpeed")
            if old and action == "replace" and str(speed).isdigit() and 0 < int(speed) <= old.value:
                self.flag(
                    2,
                    "line_overlap",
                    subject,
                    f"{title}原线 {old.value} 兆，已满足 {speed} 兆的标称需求。请比较继续用和换线的费用、稳定性与合约。",
                )

    def _usage(self):
        for i, (m, data) in enumerate(zip(self.members, self.by_card)):
            name, subject = card_title(self.members, i), f"C{i + 1}"
            rows = {b.get("month"): b for b in m.get("bills", []) if b.get("month") in self.periods}
            if not rows:
                self.flag(1, "missing", subject, f"请先给{name}补一份完整账期的账单。")
                continue
            if m.get("intentPending"):
                self.flag(1, "intent", subject, f"{name}的运营商已登记。可以调整原套餐或换运营商吗？")
            newest = rows[max(rows)]
            for key, title in (("fee", "通信费"), ("gb", "流量"), ("minutes", "通话")):
                if newest.get(key) is None and newest.get(key + "Scope") != "covered":
                    self.flag(
                        1, "missing", subject, f"{name} {max(rows)} 账期还缺{title}，请核对该月的实际数值。"
                    )
                    break
            for key, metric, title, unit, scale in (
                ("gb", "dataLimit", "流量", "GB", 1000),
                ("minutes", "voiceLimit", "通话", "分钟", 1),
            ):
                cap = data.get(metric)
                if not cap or not cap.value:
                    continue
                observed = [
                    (float(b[key]), ym)
                    for ym, b in rows.items()
                    if b.get(key) is not None
                    and b.get(key + "Scope", "card") == "card"
                    and not (key == "minutes" and b.get("voiceEstimate"))
                ]
                if not observed:
                    continue
                peak, month = max(observed)
                limit = cap.value / scale
                if peak > limit:
                    self.flag(
                        1,
                        "over_limit",
                        subject,
                        f"{name} {month} 账期{title}超过登记额度 {peak - limit:g} {unit}。先核对共享、赠送和套外明细，再比较加包与调档。",
                    )
                elif len(observed) >= 2 and peak <= limit * 0.30:
                    self.flag(
                        2,
                        "low_use",
                        subject,
                        f"{name}近 {len(observed)} 个已录账期，{title}峰值 {peak:g} {unit}，仅占额度 {limit:g} {unit} 的 {100 * peak / limit:.0f}%。先问下月用量会不会增加，再核对能否降档并保留其他权益。",
                    )
            fees = [
                (ym, cents(b["fee"]))
                for ym, b in sorted(rows.items())
                if b.get("fee") is not None and not b.get("billId")
            ]
            if len(fees) >= 2:
                ym, recent = fees[-1]
                previous = max(n for _, n in fees[:-1])
                if recent - previous >= 1000 and recent >= previous * 1.2:
                    self.flag(
                        2,
                        "fee_rise",
                        subject,
                        f"{name} {ym} 账期比此前所录最高月费多 {money(recent - previous)} 元。先核对一次性费用、加包和优惠到期，再判断是否需要升级。",
                    )

    def _check_charges(self):
        for i, j in combinations(range(len(self.members)), 2):
            a, b = self.members[i], self.members[j]
            if not a.get("carrier") or a.get("carrier") != b.get("carrier"):
                continue

            def amounts(card):
                return {
                    r["month"]: cents(r["fee"])
                    for r in card.get("bills", [])
                    if r.get("month") in self.periods and r.get("fee") and not r.get("billId")
                }

            x, y = amounts(a), amounts(b)
            same = [m for m in self.periods if m in x and x[m] > 0 and x[m] == y.get(m)]
            if len(same) >= 2:
                pair = card_title(self.members, i) + "和" + card_title(self.members, j)
                next_step = (
                    "如已逐月核实，可以说「确认" + pair + "每月都是同一份总账」。"
                    if len(same) == len(x) == len(y)
                    and len(same) == len(a.get("bills", [])) == len(b.get("bills", []))
                    and "第 " not in pair
                    else "请逐月核对，只有同一份总账才填相同代号。"
                )
                self.flag(
                    2,
                    "same_charge",
                    f"C{i + 1},C{j + 1}",
                    f"{pair}在 {'、'.join(same)} 账期录入了相同金额。是同一份总账还是各自付费？先按两份计。"
                    + next_step,
                )
        for i, l in enumerate(self.lines):
            if l.get("action") == "keep" and l.get("billing") == "independent" and l.get("oldFee"):
                self.flag(
                    3,
                    "retained_line",
                    f"L{i + 1}",
                    f"{l['name']}原宽带另付 {l['oldFee']} 元/月。请核对新套餐能否接替这条线，确认覆盖和解约费前仍保留原线。",
                )

    def public(self):
        return dict(findings=self.flags, records=self.records, next=self.flags[0]["text"] if self.flags else "")

    def masked(self):
        return [{k: f[k] for k in ("code", "priority", "subject")} for f in self.flags[:8]]

    def report(self, focus=""):
        if not self.members and not self.lines:
            return (
                "先告诉我每位家人的运营商、要保留的号码和宽带地点。拿到账单后，我会检查统付、额度和原线费用。"
            )
        if focus == "duplicate":
            suspicious = [f["text"] for f in self.flags if f["code"] == "same_charge"]
            if suspicious:
                return "\n".join(suspicious)
            return "目前没有足够证据判断重复收费。请核对付款总账和宽带明细。仅同月、同一份总账填相同统付代号，代付的独立账单请分开。"
        if focus == "qualification":
            checks = [
                f["text"]
                for f in self.flags
                if f["code"]
                in {
                    "restricted",
                    "line_blocked",
                    "line_pending",
                    "stale",
                    "port_pending",
                    "contract_pending",
                    "coverage_pending",
                }
            ]
            return (
                "\n".join(checks[:4])
                if checks
                else "已登记条件中暂无明确限制，仍需营业厅复核当地在售、合约和可办资格。"
            )
        if not self.flags:
            return "已登记的条件里暂未发现明确冲突。请再核实套餐在售、附加费和家庭共享权益。"
        current = self.flags[:4]
        return "\n".join(f["text"] for f in current)

    def attach(self, out):
        out["advisor"] = self.public()
        for index, f in enumerate(self.flags):
            if f["priority"] == 0 or index < 3 and f["code"] != "single":
                out["warnings"].append("小联核对 · " + f["text"])
        for r in self.records:
            out["assumptions"].append("本次登记 · " + r)
        if self.records:
            out["warnings"].append("本次运营商与费用条件按现场登记试算，未联网核验。可问「查看核验记录」。")

    def price_setup(self, out):
        # Time zero is the end of the current month. No mid-cycle proration.
        self.historical = cents(out["summary"]["annual"])
        self.secondary = self.global_notes.get(("secondary", 0))
        self.supplement = self.secondary.value if self.secondary else 0
        self.line_once = 0
        self.rises = []
        used = set()
        for i, (m, data) in enumerate(zip(self.members, self.by_card)):
            if "oldRise" in data:
                refs = {
                    (b["month"], b["billId"])
                    for b in m["bills"]
                    if b.get("billId") and b.get("month") in out["summary"]["months"]
                }
                if used & refs:
                    raise ValueError("同一统付账单重复登记了优惠到期增量，请只在一张卡上登记总额。")
                used.update(refs)
                self.rises.append((i, data["oldRise"]))
        for line, data in zip(self.lines, self.by_line):
            action = line.get("action", "new")
            if action != "keep" and "install" in data:
                self.line_once += data["install"].value
            if action == "replace" and "exit" in data:
                self.line_once += data["exit"].value
        self.old = self._spread(self.historical)
        for _, rise in self.rises:
            if rise.until < self.today:
                raise ValueError("原优惠已在历史账期内到期，请先核实当前月费，清除过期的优惠记录。")
            for n, ym in enumerate(self.window):
                if ym > rise.until:
                    self.old[n] += rise.value
        if self.rises:
            out["summary"]["annual"] = sum(self.old) / 100
        if self.records:
            out["assumptions"].append(
                "按下一个完整月起算十二个月。月费指首个完整月的经常性支出，已知一次性费用在首月另计。首年按月累计，未录入的收费和优惠不计入差额。"
            )

    @staticmethod
    def _spread(annual):
        # Distribute rounding cents so twelve displayed entries exactly reconcile.
        return [(annual * (i + 1) + 6) // 12 - (annual * i + 6) // 12 for i in range(12)]

    def bind_prices(self, catalog, out):
        """Resolve notes once, before enumerating groups. No price joins for public products."""
        self.promos = {}
        self.unpriced_places = {
            line["name"].strip() for line, data in zip(self.lines, self.by_line)
            if line.get("action", "new") != "keep" and "install" not in data
        }
        if any(p.get("code") for p in catalog):
            out["assumptions"].append(
                "郑州公示条件试算。按首个完整月起算一年，未计定向流量抵扣。云智按每处新办宽带调测 100 元估算，"
                "已登记装机费时以登记为准。副卡未确认减免时按每张每月 10 元估算，首张实收及办理资格待核。"
            )
            if self.secondary:
                out["warnings"].append("通用副卡登记费只适用于 Excel。公示档独立计价，请逐项核实。")
        for note in self.global_notes.values():
            if note.kind != "promo":
                continue
            if note.until and note.until <= self.today:
                out["warnings"].append(note.describe() + "已到期，本次不抵扣。")
                continue
            # Unscoped tier notes are only compatible with a single legacy
            # Excel tariff group. They never follow the user into the public catalog.
            choices = [
                p for p in catalog if cents(p["fee"]) == note.tier and p.get("mode") != "meter"
                and ((p.get("batch", "") + "/" + p.get("id", "") == note.target)
                     if note.target else not p.get("mode"))
            ]
            if len(choices) != 1:
                out["warnings"].append(note.describe() + "未匹配唯一产品，本次未减免。请在套餐库按编号登记。")
                continue
            p = choices[0]
            if p.get("terms"):
                raise ValueError(p["name"] + "已有单独登记的优惠，不能叠加。请先清除其中一项。")
            self.promos[p["id"]] = note

    def setup(self, p, lines):
        return cents(p.get("setup", 0)) * sum(l["name"] in self.unpriced_places for l in lines)

    def sub_charge(self, p, count, month):
        if not count:
            return 0
        if p.get("mode") != "cloud":
            return count * self.supplement
        t = p.get("terms", {})
        free = t.get("kind") == "waiver" and t["start"] <= month < t["start"] + p["waiverMonths"]
        first = p["firstSub"] if p["firstSub"] is not None else p["extraSub"]
        additional = (count - 1) * p["extraSub"] if count > 1 else 0
        return cents(additional + (0 if free else first))

    def rate(self, p, secondary_count):
        fee = cents(p["fee"])
        promo = self.promos.get(p.get("id"))
        t = p.get("terms", {})
        rates = []
        for n, ym in enumerate(self.window, 1):
            price = fee + self.sub_charge(p, secondary_count, n)
            if promo and (n <= promo.months if promo.months else ym <= promo.until):
                price -= promo.value
            if t.get("kind") == "discount" and t["start"] <= n < t["start"] + t["months"]:
                price -= t["cut"]
            if t.get("kind") == "pack" and n > 6:
                price += cents(p["packFee"])
            rates.append(price)
        return tuple(rates)

    def changes(self, keep):
        once = self.line_once + sum(
            data["exit"].value for i, data in enumerate(self.by_card) if i not in keep and "exit" in data
        )
        rises = [r for i, r in self.rises if i in keep]
        deltas = tuple(sum(r.value for r in rises if ym > r.until) for ym in self.window)
        return once, deltas

    def complete(self, plan, retained_annual, rates, out):
        keep = {i for i, m in enumerate(self.members) if str(m["id"]) in plan["keptIds"]}
        once, deltas = self.changes(keep)
        once += sum(self.setup(g["product"], g["lines"]) for g in plan["groups"])
        retained = self._spread(retained_annual)
        new = [retained[i] + deltas[i] + sum(row[i] for row in rates) for i in range(12)]
        new[0] += once
        cumulative, rows = 0, []
        for ym, before, after in zip(self.window, self.old, new):
            cumulative += before - after
            rows.append(
                dict(month=ym, original=before / 100, proposed=after / 100, cumulative=cumulative / 100)
            )
        if sum(new) != cents(plan["annual"]) or cumulative != cents(plan["saving"]):
            raise ValueError("逐月费用与首年合计不一致，请暂缓推荐并核对资费。")
        stable = next(
            (r["month"] for i, r in enumerate(rows) if all(s["cumulative"] > 0 for s in rows[i:])), None
        )
        extras = []
        unpriced, subs, unknown_sub = [], 0, False
        for g in plan["groups"]:
            p, count = g["product"], len(g["names"]) - 1
            t = p.get("terms", {})
            if p.get("code"):
                unpriced.append("产品及渠道资格")
            if p.get("mode") == "meter":
                extras.append("魔方按历史完整月循环试算，流量与主叫合计每月至少 39 元，短信另计")
                unpriced.append("实际计费分钟")
            if count:
                if p.get("mode") == "cloud":
                    unpriced.append("首副卡实收与减免")
                elif not self.secondary:
                    unknown_sub = True
                subs += self.sub_charge(p, count, 1)
            if self.setup(p, g["lines"]):
                unpriced.append("调测费笔数")
            promo = self.promos.get(p.get("id"))
            if promo:
                extras.append(promo.describe())
            if t:
                label = p.get("code", p["name"]) + " " + t["activity"]
                if t["kind"] == "discount":
                    extras.append(f"{label} 从第 {t['start']} 个月起每套每月减 {money(t['cut'])} 元，共 {t['months']} 个月")
                elif t["kind"] == "waiver" and count:
                    extras.append(f"{label} 首张副卡从第 {t['start']} 个月起免一年")
                elif t["kind"] == "pack":
                    extras.append(f"{label} 前 6 个月免月包费，第 7 个月起每月另加 {p['packFee']} 元")
                unpriced.append("活动受理条件")
        if subs:
            extras.append(f"首月副卡共 {money(subs)} 元")
        if once:
            extras.append(f"一次性费用 {money(once)} 元")
        if any(r.until < self.window[-1] and r.value for _, r in self.rises):
            extras.append("原服务优惠到期后的月费变化（保留号码同步计入）")
        if unknown_sub:
            unpriced.append("副卡费")
        if any(not g["product"].get("setup") and any(l["name"] in self.unpriced_places for l in g["lines"])
               for g in plan["groups"]):
            unpriced.append("装机费")
        if any(i not in keep and "exit" not in f for i, f in enumerate(self.by_card)) or any(
            l.get("action") == "replace" and "exit" not in f for l, f in zip(self.lines, self.by_line)
        ):
            unpriced.append("解约费")
        if any(
            i not in keep and m.get("carrier") not in ("联通", None, "") and "port" not in self.by_card[i]
            for i, m in enumerate(self.members)
        ):
            unpriced.append("携出资格")
        if any(i not in keep and "contract" not in f for i, f in enumerate(self.by_card)):
            unpriced.append("合约限制")
        if any(
            l.get("action", "new") != "keep" and not all(k in f for k in ("coverage", "socket", "speedLimit"))
            for l, f in zip(self.lines, self.by_line)
        ):
            unpriced.append("宽带资源")
        unpriced = list(dict.fromkeys(unpriced))
        extras = list(dict.fromkeys(extras))
        plan["costReview"] = dict(
            oneTime=once / 100,
            monthlySubCards=None if unknown_sub else subs / 100,
            included=extras,
            breakEven=stable,
            months=rows,
            pending=unpriced,
        )
        if stable:
            number = self.window.index(stable) + 1
            result = f"按已列费用，第 {number} 个月（{stable}）起至首年末累计支出更低。"
        elif cumulative == 0:
            result = "按已列费用，首年支出持平，若无新增需求建议先维持现状。"
        else:
            reversal = "前期累计支出一度更低，" if any(r["cumulative"] > 0 for r in rows) else ""
            result = f"按已列费用，{reversal}首年合计多支出 {money(-cumulative)} 元。若只为省钱，建议保留现状。"
        if extras:
            plan["reason"] += (
                "月费按首个完整月展示。已计入" + "、".join(extras) + "，核对附加费时不要重复相加。"
            )
        plan["reason"] += result
        if unpriced:
            plan["reason"] += "请先核实" + "、".join(unpriced) + "。"
            if any(k.endswith("费") for k in unpriced):
                plan["reason"] += "未报金额的收费暂未计入。"
        if self.flags and self.flags[0]["priority"] <= 2:
            plan["reason"] += self.flags[0]["text"]
        else:
            spare = sum(max(0, int(g["product"]["lines"]) - len(g["lines"])) for g in plan["groups"])
            if spare and plan["keptLines"]:
                plan["reason"] += "还有宽带名额，可先查能否接替保留的原线，未确认前不撤线。"
        # Long result lists keep schedules and assumptions with the selected
        # plan. Preserve the original Excel summary for the leading pair.
        if plan["order"] > 2 or any(g["product"].get("code") for g in plan["groups"]):
            return
        tag = "首选" if not out["plans"] else "备选"
        if unpriced:
            out["warnings"].append(tag + "待核实 · " + "、".join(unpriced) + "。")
        intervals = []
        for row in rows:
            key = (row["original"], row["proposed"])
            if intervals and intervals[-1][2] == key:
                intervals[-1][1] = row["month"]
            else:
                intervals.append([row["month"], row["month"], key])
        schedule = "，".join(
            (start if start == end else start + " 至 " + end)
            + f" 每月 {money(cents(a))} → {money(cents(b))} 元"
            for start, end, (a, b) in intervals
        )
        if len(intervals) > 6:
            schedule = "，".join(
                f"{r['month'][5:]} 月 {money(cents(r['original']))} → {money(cents(r['proposed']))}"
                for r in rows
            )
            schedule = f"{self.window[0]} 至 {self.window[-1]}（元），" + schedule
        out["warnings"].append(f"{tag}首年对比（原服务 → 新方案）· {schedule}。{result}")
        if extras:
            out["warnings"].append(tag + "已计入" + "、".join(extras) + "。")
