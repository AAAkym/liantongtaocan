"""Optional monthly CMCC evidence. Never priced a second time or used as consent."""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator, StrictBool, ValidationError

from .cmcc import as_gb

Price = Annotated[int, Field(ge=0, le=100_000_000, strict=True)]
Signed = Annotated[int, Field(ge=-100_000_000, le=100_000_000, strict=True)]
Quantity = Annotated[int, Field(ge=0, le=100_000_000_000, strict=True)]
Label = Annotated[str, Field(min_length=1, max_length=48, pattern=r"^[\u3400-\u9fffA-Za-z0-9·()（） +./_-]+$")]
Kind = Literal[
    "base",
    "addon",
    "valueAdded",
    "outsideData",
    "outsideVoice",
    "outsideOther",
    "secondary",
    "broadband",
    "once",
    "adjust",
    "other",
]
Share = Literal["已共享", "共享", "不共享", "未共享", "是", "否"]
TYPES = {
    "base": "套餐费",
    "addon": "流量加包",
    "valueAdded": "增值业务",
    "outsideData": "套外流量",
    "outsideVoice": "套外语音",
    "outsideOther": "其他套外",
    "secondary": "副卡费",
    "broadband": "宽带费",
    "once": "一次性费用",
    "adjust": "退补",
    "other": "其他费用",
}
FORBIDDEN = re.compile(r"用户姓名|地址|身份证|证件|联系人|密码|验证码|账号|订单号|号码|退订|点击|https?", re.I)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    @field_validator("name", "target", check_fields=False)
    @classmethod
    def safe(cls, v):
        if v is not None and (FORBIDDEN.search(v) or sum(ch.isdigit() for ch in v) > 6 or not v.strip()):
            raise ValueError("标签含疑似客户资料")
        return v

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_fields_set or any(getattr(self, k) is None for k in self.model_fields_set):
            raise ValueError("空项应省略")
        return self


class Amount(Strict):
    paid: Signed
    gross: Signed | None = None
    discount: Price | None = None

    @model_validator(mode="after")
    def verify(self):
        if (
            (self.gross is None) != (self.discount is None)
            or self.gross is not None
            and self.gross - self.discount != self.paid
        ):
            raise ValueError("优惠与实收不一致")
        return self


class Charge(Amount):
    name: Label
    kind: Kind


class Charges(Amount):
    items: list[Charge] = Field(max_length=80)
    conflict: StrictBool = False

    @property
    def balanced(self):
        keys = [(v.name, v.kind, v.paid) for v in self.items]
        if (
            self.conflict
            or not keys
            or len(set(keys)) != len(keys)
            or sum(x.paid for x in self.items) != self.paid
        ):
            return False
        if self.gross is not None and all(x.gross is not None for x in self.items):
            return sum(x.gross for x in self.items) == self.gross
        return True


class Pack(Strict):
    # Hundredths of MB. Scope and origin are two attributes of one quantity.
    name: Label
    scope: Literal["general", "campus", "targeted", "unknown"]
    origin: Literal["base", "gift", "carry", "addon", "outside", "unknown"]
    used: Quantity
    quota: Quantity | None = None

    @model_validator(mode="after")
    def limit(self):
        if self.quota is not None and self.used > self.quota:
            raise ValueError("流量超出对应包")
        return self


class Term(Strict):
    start: str | None = None
    end: str | None = None

    @field_validator("start", "end")
    @classmethod
    def dates(cls, v):
        if not re.fullmatch(r"20\d\d-\d\d(?:-\d\d)?", v or ""):
            raise ValueError("日期格式有误")
        date.fromisoformat(v + ("-01" if len(v) == 7 else ""))
        return v

    @model_validator(mode="after")
    def order(self):
        if self.start and self.end and self.start > (self.end + "-31" if len(self.end) == 7 else self.end):
            raise ValueError("时间范围有误")
        return self


class Offer(Term):
    name: Label | None = None
    target: Label | None = None
    discount: Price | None = None
    restore: Price | None = None
    stack: StrictBool | None = None


class Service(Term):
    billing: Literal["免费", "赠送期", "套餐内已含", "套餐内包含", "单独付费", "另付", "独立收费"] | None = None
    name: Label
    kind: Kind
    price: Price | None = None


RelationCode = Annotated[str, Field(pattern=r"^(?:组|共享组|账单|统付)?[a-zA-Z0-9_-]{1,6}(?:组)?$")]


class Allowance(Strict):
    name: Label
    used: Quantity | None = None
    remaining: Quantity | None = None
    quota: Quantity | None = None

    @model_validator(mode="after")
    def bound(self):
        if (
            len(self.model_fields_set) < 2
            or self.quota is not None
            and max(self.used or 0, self.remaining or 0) > self.quota
        ):
            raise ValueError("余量信息异常")
        return self


class Profile(Strict):
    allowances: list[Allowance] | None = Field(default=None, min_length=1, max_length=48)
    payerRef: RelationCode | None = None
    dataRef: RelationCode | None = None
    voiceRef: RelationCode | None = None
    lineRef: RelationCode | None = None
    name: Label | None = None
    price: Price | None = None
    rent: Price | None = None
    offers: list[Offer] | None = Field(default=None, min_length=1, max_length=24)
    services: list[Service] | None = Field(default=None, min_length=1, max_length=48)
    role: Literal["主卡", "副卡"] | None = None
    payer: Literal["统付", "主卡统付", "独立付费", "代付", "单独付费"] | None = None
    dataShare: Share | None = None
    voiceShare: Share | None = None
    broadband: Literal["已绑定", "未绑定", "是", "否"] | None = None
    lineBilling: Literal["已含", "已含在套餐内", "套餐内已含", "独立付费", "单独付费", "另付"] | None = None
    speed: Annotated[int, Field(ge=1, le=100000, strict=True)] | None = None
    lineFee: Price | None = None


class Snapshot(Strict):
    tail: str = Field(pattern=r"^[0-9]{4}$")
    observed: str
    source: Literal["busiqrydeal", "packremainqry"]
    profile: Profile

    @model_validator(mode="after")
    def limit(self):
        if self.profile.allowances and self.source != "packremainqry":
            raise ValueError("仅接收套餐余量页的本期流量包")
        return self

    @field_validator("observed")
    @classmethod
    def past(cls, v):
        if not re.fullmatch(r"20\d\d-\d\d-\d\d", v) or date.fromisoformat(v) > date.today():
            raise ValueError("采集日期有误")
        return v


class Breakdown(Strict):
    month: str = Field(pattern=r"^20\d\d-(?:0[1-9]|1[0-2])$")
    tail: str = Field(pattern=r"^[0-9]{4}$")
    charges: Charges | None = None
    flow: list[Pack] | None = Field(default=None, min_length=1, max_length=96)
    plan: Profile | None = None
    legacy: StrictBool = False

    def check(self, month, tail, fee, gb):
        if (self.month, self.tail) != (month, tail) or not (self.charges or self.flow or self.plan):
            raise ValueError("账期或归属不一致")
        if self.charges and (fee is None or Decimal(str(fee)) * 100 != self.charges.paid):
            raise ValueError("实收不一致")
        if self.flow and (
            gb is None or Decimal(str(as_gb(sum(x.used for x in self.flow)))) != Decimal(str(gb))
        ):
            raise ValueError("分项流量与已用量不一致")
        if self.plan and (fee is None or self.plan.allowances):
            raise ValueError("账期套餐缺少月账单")
        if self.legacy and not self.flow:
            raise ValueError("历史分类缺失")
        return self


def verify(card):
    """Validate archive, household and agent inputs through the same allowlists."""
    try:
        info = card.get("serviceInfo", [])
        if not isinstance(info, list) or len(info) > 2:
            raise ValueError
        snapshots = [Snapshot.model_validate(s) for s in info]
        if len({s.source for s in snapshots}) != len(info) or any(
            s.tail != card.get("phone") for s in snapshots
        ):
            raise ValueError
        rows = []
        for b in card.get("bills", []):
            if b.get("breakdown") is not None:
                rows.append(
                    Breakdown.model_validate(b["breakdown"]).check(
                        b.get("month"), card.get("phone"), b.get("fee"), b.get("gb")
                    )
                )
        if (snapshots or rows) and card.get("carrier") != "移动":
            raise ValueError
        if rows and len({b.get("month") for b in card["bills"]}) != len(card["bills"]):
            raise ValueError("同一卡出现重复账期")
        return snapshots, rows
    except (ValueError, ValidationError, TypeError, ArithmeticError, AttributeError) as exc:
        raise ValueError("账单分项与号码、月份或汇总不符，请核对原账单。") from exc


def merge_archive(old, new):
    updates = {}
    if new.get("serviceInfo"):
        by_source = {s["source"]: s for s in old.get("serviceInfo", [])}
        for item in new["serviceInfo"]:
            prior = by_source.get(item["source"])
            if prior and prior["observed"] == item["observed"] and prior != item:
                raise ValueError("同日套餐信息冲突，未覆盖原档案。")
            if not prior or prior["observed"] < item["observed"]:
                by_source[item["source"]] = item
        updates["serviceInfo"] = list(by_source.values())
    if new.get("breakdown"):
        result = dict(old.get("breakdown", {}))
        incoming = new["breakdown"]
        for key, value in incoming.items():
            if key == "legacy":
                continue
            if key in result and result[key] != value:
                if key == "flow" and incoming.get("legacy") and not result.get("legacy"):
                    continue
                if not (key == "flow" and result.get("legacy") and not incoming.get("legacy")):
                    raise ValueError("同月分项与已存账单有冲突，未覆盖原值。")
            result[key] = value
        if "flow" in incoming:
            if not incoming.get("legacy"):
                result.pop("legacy", None)
            elif not old.get("breakdown", {}).get("flow"):
                result["legacy"] = True
        updates["breakdown"] = result
    for k in ("voice", "trafficMB"):
        if k in new and k not in old:
            updates[k] = new[k]
    changed = any(v != old.get(k) for k, v in updates.items())
    old.update(updates)
    return changed


DETAILS_REQUEST = re.compile(
    r"(?:查看|看看|展示|核对|打开|列出|查一下|显示|有哪些|看一下|查|的|^)(?:(?:20\d\d[年/-])?\d{1,2}月(?:的)?)?(?:我的|全家|家里|本月|已采集的)?(?:套餐详情|当前套餐|在用套餐|套餐余量|账单明细|费用明细|分项明细|费用构成|流量构成|流量明细|流量分项|已订业务|优惠信息|优惠明细|绑定关系|家庭绑定|账单分项|付费业务|套餐原价|月租明细|优惠到期|套餐费|增值业务|流量加包费|套餐外费用|实际月租|优惠有效期|到期恢复价格)(?:是什么|有哪些|是多少|情况|时间|多少钱|什么时候到期)?[？?。]?$"
)


def money(n):
    return f"{n / 100:.2f}".rstrip("0").rstrip(".") + " 元"


def billing_lines(p: Profile):
    parts = []
    if p.name:
        parts.append(p.name)
    for k, label in (("price", "标准月租"), ("rent", "实际月租"), ("lineFee", "宽带费")):
        v = getattr(p, k)
        if v is not None:
            parts.append(label + money(v))
    for k, title in (
        ("role", ""),
        ("payer", "付款"),
        ("dataShare", "流量共享"),
        ("voiceShare", "语音共享"),
        ("broadband", "宽带"),
        ("lineBilling", "宽带收费"),
        ("payerRef", "付款代号"),
        ("dataRef", "流量组"),
        ("voiceRef", "通话组"),
        ("lineRef", "宽带账单"),
    ):
        if v := getattr(p, k):
            parts.append((title + " " + v).strip())
    if p.speed:
        parts.append(f"宽带 {p.speed} 兆")
    lines = ["，".join(parts)] if parts else []
    for pack in p.allowances or []:
        labels = [
            label + f" {getattr(pack, k) / 100:g} MB"
            for k, label in (("quota", "额度"), ("used", "已用"), ("remaining", "剩余"))
            if getattr(pack, k) is not None
        ]
        lines.append("采集时流量包 · " + pack.name + "，" + "，".join(labels))
    for o in p.offers or []:
        what = [o.name or "优惠"]
        if o.target:
            what.append("适用" + o.target)
        if o.discount is not None:
            what.append("减免" + money(o.discount))
        if o.start:
            what.append(o.start + "起")
        what.append("至 " + o.end if o.end else "期限未展示")
        if o.restore is not None:
            what.append("期后" + money(o.restore))
        if o.stack is not None:
            what.append("可叠加" if o.stack else "不可叠加")
        lines.append("，".join(what))
    if p.services:
        lines.append(
            "已订业务（标价不作当月扣款）"
            + "、".join(
                v.name
                + ("（" + v.billing + "）" if v.billing else "")
                + (" " + money(v.price) if v.price is not None else "")
                + (" 至 " + v.end if v.end else "")
                for v in p.services
            )
        )
    return lines


def summarize(charges):
    # Only leaf rows fully reconciling to the bill can describe expenditure.
    if not charges.balanced:
        return {}
    amounts = {}
    for x in charges.items:
        amounts[x.kind] = amounts.get(x.kind, 0) + x.paid
    return amounts


def describe(cards, query):
    out = []
    limit = re.search(r"(20\d\d)[年/-](\d{1,2})月?", query)
    month = f"{limit[1]}-{int(limit[2]):02d}" if limit else ""
    if not month and (short := re.search(r"(?<!\d)(\d{1,2})月", query)):
        suffix = f"-{int(short[1]):02d}"
        matches = {
            b["month"] for card in cards for b in card.get("bills", []) if str(b.get("month")).endswith(suffix)
        }
        if len(matches) != 1:
            return "没有唯一匹配的完整账期。该月分项暂按未知处理。"
        month = matches.pop()
    for i, card in enumerate(cards):
        try:
            profiles, rows = verify(card)
        except ValueError:
            out.append("存在与当前卡片或账期不一致的明细，已跳过。")
            continue
        lines = []
        flow_only = bool(re.search("流量(?:构成|明细|分项)", query))
        current_only = bool(re.search("当前套餐|在用套餐|套餐余量|已订业务", query))
        if not month and not flow_only:
            for s in sorted(profiles, key=lambda s: s.observed, reverse=True):
                source = "业务查询" if s.source == "busiqrydeal" else "套餐余量"
                lines.append(f"{source} · {s.observed} 采集")
                lines.extend(billing_lines(s.profile))
        for row in sorted(rows, key=lambda x: x.month, reverse=True):
            if current_only or month and month != row.month or flow_only and not row.flow:
                continue
            if not (row.plan or row.charges) and not (flow_only or re.search("账单|分项明细", query)):
                continue
            lines.append(row.month + " · " + ("归档分项" if row.legacy else "移动账单"))
            original = next(b for b in card["bills"] if b["month"] == row.month)
            if not flow_only and not row.charges and type(original.get("fee")) in (float, int):
                lines.append(f"通信费合计 {original['fee']:g} 元，月度收费分项未展示。")
            if not flow_only and row.plan:
                lines.extend(billing_lines(row.plan))
            if not flow_only and (c := row.charges):
                price = "通信费实收 " + money(c.paid)
                if c.gross is not None:
                    price += f"（原额 {money(c.gross)}，减免 {money(c.discount)}）"
                lines.append(price)
                if c.balanced:
                    lines.append("、".join(f"{v.name} {money(v.paid)}" for v in c.items))
                    bases = [v for v in c.items if v.kind == "base"]
                    if len(bases) == 1 and not (row.plan and row.plan.rent is not None):
                        lines.append("当期套餐费实收 " + money(bases[0].paid))
                elif c.items or c.conflict:
                    lines.append("分项与实收未对齐，仅采用总额。")
            if not flow_only and re.search("账单|分项明细", query) and type(original.get("minutes")) is int:
                lines.append(f"规划通话时长 {original['minutes']} 分钟")
            if row.flow and (flow_only or re.search("账单|分项明细", query)):
                lines.append(
                    (
                        "已用流量 / 额度（MB）"
                        if any(x.quota is not None for x in row.flow)
                        else "已用流量（MB）"
                    )
                    + "、".join(
                        f"{x.name} {x.used // 100}.{x.used % 100:02d}"
                        + (f" / {x.quota / 100:.2f}" if x.quota is not None else "")
                        for x in row.flow
                    )
                )
        if lines:
            out.append("【" + str(card.get("name") or f"第{i + 1}张卡") + "】\n" + "\n".join(lines))
    if not out:
        return "本次清单还没有对应的已核实分项。原账单汇总保留，未展示的项目按未知处理。"
    return "本机采集明细，未展示的项目按未知处理。\n" + "\n".join(out)


def masked_profile(p):
    # No raw service labels, free text, member identifiers or account references.
    d = {
        k: v
        for k, v in p.model_dump(exclude_none=True).items()
        if k not in {"name", "services", "offers", "allowances", "payerRef", "dataRef", "voiceRef", "lineRef"}
    }
    if any(k in d for k in ("price", "rent", "lineFee")) or p.offers:
        d["moneyUnit"] = "分"
    if p.offers:
        d["offers"] = [
            o.model_dump(exclude={"name", "target"}, exclude_none=True)
            for o in p.offers
            if o.discount is not None or o.end or o.restore is not None
        ]
    if p.allowances:
        d["currentAllowancesMB"] = [
            {k: v / 100 for k, v in a.model_dump(exclude={"name"}, exclude_none=True).items()}
            for a in p.allowances
        ]
    if p.services:
        d["subscribedKinds"] = sorted({s.kind for s in p.services})
    return d


def masked(card, masked_card):
    profiles, rows = verify(card)
    if profiles:
        masked_card["currentServices"] = [
            dict(observed=s.observed, **masked_profile(s.profile)) for s in profiles
        ]
    by_month = {r.month: r for r in rows}
    for bill in masked_card["bills"]:
        if not (row := by_month.get(bill["month"])):
            continue
        facts = {}
        if row.charges:
            c = row.charges
            if c.discount is not None:
                facts["discountCents"] = c.discount
            if c.balanced:
                facts["chargesCents"] = summarize(c)
        if row.flow:
            used = {}
            for b in row.flow:
                k = b.scope + "/" + b.origin
                used[k] = used.get(k, 0) + b.used
            facts["usedMB"] = {k: v / 100 for k, v in used.items()}
            if any(b.quota is not None for b in row.flow):
                facts["packs"] = [
                    dict(
                        scope=b.scope,
                        origin=b.origin,
                        usedMB=b.used / 100,
                        **({"quotaMB": b.quota / 100} if b.quota is not None else {}),
                    )
                    for b in row.flow
                ]
        if row.plan:
            facts["periodPlan"] = masked_profile(row.plan)
        if facts:
            bill["breakdown"] = facts
