"""Versioned Zhengzhou tariff snapshot. Only reviewed pricing models are selectable."""
from __future__ import annotations

import hashlib
import json
from datetime import date
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ROOT = Path(__file__).resolve().parents[1]
BASE = "24HA300053"
PACK = "26HA300516"
METER = "26JT300332"

# Advertised combinations are questions for a branch, never selectable products.
# cardFee=None means the cited description omitted the fee, not that it is free.
REGIONAL_LEADS = (
    dict(name="河南联通专属卡", monthly=39, gb=40, regionalGB=200, minutes=400,
         observed="2026-12-24", channel="172 号卡 · 河南专属 240 GB", cardFee=None,
         terms="渠道称限河南、18–60 岁，首充 100 元后赠省内流量 4 年，合约半年。"
               "同名渠道有下架提示，另有渠道标卡费 10 元。须核实郑州受理、首充抵扣与首月折算。"),
    dict(name="联通校园卡（河南 270 GB）", monthly=39, gb=70, regionalGB=200, minutes=500,
         observed="2026-12-24", channel="水里月 · 仅发河南", cardFee=10,
         terms="渠道标注 18–60 岁、优惠 4 年，首月计费未定。未证实郑州可办、学生资格、"
               "校外通用及赠包何时生效。不能套用同容量的其他卡。"),
)


def regional_leads(period):
    # Only the observation month is covered by the research snapshot.
    return [dict(lead) for lead in REGIONAL_LEADS if lead["observed"][:7] == period]


class Terms(BaseModel):
    """A single per-subscription assumption, scoped to one version and offer."""
    model_config = ConfigDict(extra="forbid", strict=True)
    target: str
    kind: Literal["discount", "waiver", "pack"]
    start: int = Field(1, ge=1, le=12)
    months: int = Field(0, ge=0, le=120)
    cut: int = Field(0, ge=0, le=100_000_000)  # cents, not yuan
    activity: str = Field("", pattern=r"^[0-9a-zA-Z_-]{0,32}$")


def snapshot():
    raw = (ROOT / "data/zhengzhou.json").read_bytes()
    source = json.loads(raw)
    key = "zz-" + hashlib.sha256(raw).hexdigest()[:12]
    rows = {r["code"]: r for r in source["records"]}
    if len(rows) != len(source["records"]):
        raise ValueError("公示编号重复，请核对数据版本")
    return key, source, rows


def live(row, day):
    return row["starts"] <= day <= row["ends"]


def _product(r, version, row):
    mode = r["mode"]
    item = dict(
        id=r["code"], code=r["code"], batch=version, row=row, mode=mode,
        name=r["name"], channel=r["channel"], fee=r.get("minimum", r["monthly"]),
        gb=(r["allowanceMB"] or 0) / 1024, minutes=r["minutes"] or 0,
        directedGB=(r["directedMB"] or 0) / 1024, subCards=0, lines=0, speed=0,
        secondFee=None, secondSpeed=None, note=r["notes"],
        raw={"公示编号": r["code"], "名称": r["officialName"], "渠道": r["channel"],
             "范围": r["audience"], "公示期": r["starts"] + " 至 " + r["ends"], "说明": r["notes"]},
    )
    if mode == "cloud":
        item.update(subCards=r["maxSubs"], lines=2, speed=r["firstDown"], secondSpeed=r["secondDown"],
                    secondFee=r["secondFee"], setup=r["setupListed"], firstSub=r["firstSubStandard"],
                    extraSub=r["extraSub"], waiverMonths=r["possibleWaiverMonths"])
    if mode == "meter":
        item.update(bands=r["dataBandsGBFen"], voiceFen=r["voiceFenPerMin"])
    return item


def library(day=None):
    version, data, rows = snapshot()
    day = day or date.today().isoformat()
    products = []
    for i, r in enumerate(rows.values(), 1):
        if (r["mode"] in ("fixed", "cloud") or r["code"] == METER) and live(r, day):
            products.append(_product(r, version, i))
    return dict(products=products, catalogVersion=version, sheet="郑州联通公示", rows=len(products),
                source=data["source"], asOf=data["asOf"], references=list(rows.values()),
                regionalLeads=regional_leads(day[:7]),
                packAvailable=live(rows[PACK], day), duplicates=0, errors=[], warnings=[])


def _configure(p, raw, rows, day):
    try:
        t = Terms.model_validate(raw)
    except ValueError:
        raise ValueError("请核对优惠类型、起算月和期限。") from None
    if t.target != p["batch"] + "/" + p["id"]:
        raise ValueError("优惠与产品编号或版本不符，请重新登记。")
    if t.kind == "discount":
        if (not t.cut or not t.months or t.cut > round(p["fee"] * 100)
                or p.get("mode") == "meter" or t.activity == PACK):
            raise ValueError("月减额须在固定月费内，按量套餐及专属月包不能套用普通优惠。")
    elif t.kind == "waiver":
        if p.get("mode") != "cloud" or t.cut or t.months or t.start > 2 or t.activity:
            raise ValueError("首张副卡减免仅适用于指定云智档，须核对生效月。")
    else:
        if (p.get("code") != BASE or t.activity != PACK or t.months or t.cut
                or t.start != 1 or not live(rows[PACK], day)):
            raise ValueError("专属月包须核对活动期、主套餐及资格。")
    return {**p, "terms": t.model_dump()}


def resolve(products, day):
    return resolve_selection(products, day)[0]


def resolve_selection(products, day):
    """Never take official prices, eligibility, or allowances from a browser."""
    if not products:
        return [], []
    public = any(p.get("code") or str(p.get("batch", "")).startswith("zz-") for p in products)
    current = library(day) if public else None
    by_code = {p["code"]: p for p in current["products"]} if current else {}
    rows = {r["code"]: r for r in current["references"]} if current else {}
    chosen, seen = [], set()
    for raw in products:
        if public:
            p = by_code.get(raw.get("code"))
            if not p or raw.get("id") != p["id"] or raw.get("batch") != p["batch"]:
                raise ValueError("产品已变更、过期或不在本版可选范围，请重新载入套餐库。")
        else:
            # Preserve the nine-column Excel contract, never interpret user
            # supplied dictionaries as a metered product or verified activity.
            p = {k: raw[k] for k in ("row", "id", "batch", "name", "raw", "note", "fee", "gb", "minutes",
                                      "subCards", "lines", "speed", "secondFee", "secondSpeed") if k in raw}
            if raw.get("mode") == "excel":
                if p["id"] != f"{p['batch']}-{p['row']}":
                    raise ValueError("请重新导入原始 Excel，产品行号与版本不匹配。")
                p["mode"] = "excel"
        if p.get("id") and p["id"] in seen:
            raise ValueError("重复选择了相同产品，请检查编号。")
        seen.add(p.get("id"))
        if raw.get("terms") is not None:
            p = _configure(p, raw["terms"], rows, day)
        if p.get("terms", {}).get("kind") == "pack":
            # Preserve the base offer as its own independent alternative.
            chosen.append(by_code[BASE])
            pack = rows[PACK]
            p = dict(p, id=BASE + "+" + PACK, name=p["name"] + " + 专属 10 GB",
                     gb=p["gb"] + pack["allowanceMB"] / 1024, packFee=pack["monthly"],
                     note=pack["notes"], channel=pack["channel"])
        chosen.append(p)
    # A narrowed comparison is an explicit scope. Don't add outside leads.
    leads = current["regionalLeads"] if current and seen == set(by_code) else []
    return chosen, leads


def metered_rate(p, milli_gb, minutes):
    """Marginal pricing. Round once to fen per month, then apply its minimum."""
    start, cost = 0, 0
    for stop, fen in p["bands"]:
        end = milli_gb if stop is None else min(milli_gb, stop * 1000)
        cost += (end - start) * fen
        if end == milli_gb:
            break
        start = end
    return max(round(p["fee"] * 100), (cost + 500) // 1000 + minutes * p["voiceFen"])
