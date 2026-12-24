"""Single-line comparisons. Conditional costs never enter the eligible tariff list."""

from __future__ import annotations

from .advisor import cents, money
from .billing_details import verify
from .cmcc import as_gb
from .tariffs import BASE, metered_rate


def _milli(gb):
    return round(gb * 1000)


def _campus(card):
    # Reconcile the original total, owner and month before using bucket labels.
    # In the what-if case, still count all unknown, gift and carry-over traffic.
    try:
        _, rows = verify(card)
    except ValueError:
        return {}
    return {
        r.month: (
            sum(p.used for p in r.flow if p.scope == "campus") / 102400,
            as_gb(sum(p.used for p in r.flow if p.scope != "campus")),
        )
        for r in rows
        if r.flow
    }


def compare_single(card, products, summary, review, cheapest, leads):
    """Run only after eligibility checks, with server-resolved Zhengzhou tariffs."""
    annual = cents(summary["annual"])
    keep = cheapest is None or cheapest >= annual
    decision = {
        "preferKeep": keep,
        "lowestAnnual": None if cheapest is None else cheapest / 100,
        "alternatives": [],
    }
    if not keep:
        return decision
    bills = summary["history"]
    peak = _milli(summary["gb"])
    minutes = summary["minutes"]
    once, _ = review.changes(set())
    if any(
        b.get("gbScope", "card") != "card" or b.get("minutesScope", "card") != "card" for b in card["bills"]
    ):
        return decision
    campus = _campus(card)
    decision["usage"] = [
        {
            "month": b["month"],
            "gb": b["gb"],
            "campusGB": round(campus[b["month"]][0], 3) if b["month"] in campus else None,
        }
        for b in bills
    ]
    meter = next((p for p in products if p["mode"] == "meter"), None)
    if meter:
        decision["metered"] = [metered_rate(meter, _milli(b["gb"]), b["minutes"]) / 100 for b in bills]
    # Only project campus offload if the breakdown is complete for every month.
    # The resulting traffic is never sent back into the actual offer ranking.
    projected = None
    if all(b["month"] in campus for b in bills) and any(campus[b["month"]][0] for b in bills):
        residual = [campus[b["month"]][1] for b in bills]
        projected = {"peakGB": max(residual)}
        if meter:
            costs = [
                metered_rate(meter, _milli(gb), b["minutes"]) for b, gb in zip(bills, residual, strict=True)
            ]
            projected["meterAnnual"] = (sum(costs[i % len(costs)] for i in range(12)) + once) / 100
    # Prefer the smallest necessary change in data usage, then the lower annual
    # price. Respect the user's selected tariffs, discounts and known exit cost.
    choices = []
    for p in products:
        capacity = int(p["gb"] * 1000)
        if p["mode"] != "fixed" or not 0 < capacity < peak or p["minutes"] < minutes:
            continue
        if projected and _milli(projected["peakGB"]) > capacity:
            continue
        rates = review.rate(p, 0)
        cost = sum(rates) + once
        if cost >= annual:
            continue
        choices.append((capacity, cost, p, rates))
    if choices:
        cap, cost, p, rates = min(choices, key=lambda row: (-row[0], row[1]))
        decision["alternatives"].append(
            {
                "kind": "wifi",
                "name": p["name"],
                "code": p["code"],
                "channel": p["channel"],
                "monthly": p["fee"],
                "gb": p["gb"],
                "minutes": p["minutes"],
                "annual": cost / 100,
                "oneTime": once / 100,
                "saving": (annual - cost) / 100,
                "adjusted": any(fee != cents(p["fee"]) for fee in rates),
                "needGB": (peak - cap) / 1000,
                "campusScenario": projected,
            }
        )

    # Compare a separate SIM against the same whole bill. Never spend the old
    # number's data twice or infer the location of campus traffic. The price
    # here excludes retention until a monthly charge is chosen in the UI.
    regional = []
    for lead in leads:
        cost = cents(lead["monthly"]) * 12 + once + cents(lead.get("cardFee") or 0)
        required = peak - _milli(lead["gb"])
        if (
            required <= 0
            or required > _milli(lead["regionalGB"])
            or minutes > lead["minutes"]
            or cost >= annual
        ):
            continue
        regional.append(
            dict(
                **lead,
                kind="regional",
                annual=cost / 100,
                oneTime=once / 100,
                saving=(annual - cost) / 100,
                needGB=required / 1000,
                maxRetention=((annual - cost - 1) // 12) / 100,
            )
        )
    if regional:
        decision["alternatives"].extend(sorted(regional, key=lambda a: (a["annual"], -a["gb"])))
        # Illustrate retaining the number on a second, separately approved
        # tariff. No promise that the old carrier offers the same rate.
        base = next((p for p in products if p["code"] == BASE and not p.get("terms")), None)
        if base and minutes <= base["minutes"]:
            decision["retentionExample"] = dict(name=base["name"], code=BASE, monthly=base["fee"])
    return decision


def keep_message(quote):
    comparison = quote.get("singleReview")
    if not comparison or not comparison["preferKeep"]:
        return ""
    base = cents(quote["summary"]["annual"])
    lowest = comparison["lowestAnnual"]
    line = f"省钱建议是保留原套餐，原服务年费估算 {money(base)} 元。"
    if lowest is None:
        line += "所选公示套餐里，没有覆盖当前用量的方案。"
    elif cents(lowest) == base:
        line += "最便宜的可比方案首年持平。"
    else:
        line += f"按原用量，所选联通方案中最低的首年也要多付 {money(cents(lowest) - base)} 元。"
    regional = [a for a in comparison["alternatives"] if a["kind"] == "regional"]
    if regional:
        line += (f"另有 {len(regional)} 个河南省内流量报价待核。均按新卡另加原号月租试算，"
                 "需确认郑州受理、携入资格和逐月省内用量，未计入排名。")
    return line
