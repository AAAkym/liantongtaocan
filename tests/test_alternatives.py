"""Synthetic single-card costs and guards for the conditional comparison panel."""

from copy import deepcopy

import pytest

from backend.alternatives import keep_message
from backend.dialog import interpret
from backend.planner import plan
from backend.tariffs import METER, library

BOOK = library("2026-12-24")
PRODUCTS = BOOK["products"]
VOICE = "26HA300304"


def line(peak=180, minutes=1, fee=75):
    return {
        "id": "a",
        "name": "本人",
        "mode": "join",
        "phone": "0001",
        "carrier": "移动",
        "bills": [
            {"month": f"2026-{month:02d}", "fee": fee, "minutes": minutes, "gb": gb}
            for month, gb in enumerate((20, 70, peak), 9)
        ],
    }


def run(card, products=PRODUCTS, **kwargs):
    q = plan([card], [], products, as_of="2026-12", **kwargs)
    assert not q["errors"], q["errors"]
    return q


def test_first_month_is_not_the_savings_decision():
    card = line()
    bill = card["bills"][-1]
    bill["breakdown"] = {
        "month": bill["month"],
        "tail": "0001",
        "legacy": True,
        "flow": [
            {"name": "校园", "used": 140 * 102400, "scope": "campus", "origin": "base"},
            {"name": "赠送", "used": 40 * 102400, "scope": "unknown", "origin": "gift"},
        ],
    }
    original = deepcopy(card)
    q = run(card)
    assert original == card
    best, check = q["plans"][0], q["singleReview"]
    assert best["monthly"] == 39 and best["saving"] < 0
    assert check["preferKeep"] and check["lowestAnnual"] == best["annual"] == 1284.8
    assert check["metered"] == [39, 86.1, 196.1]
    assert "保留原套餐" in keep_message(q) and "384.8 元" in keep_message(q)
    assert "优惠期内" not in best["reason"]
    assert check["usage"][-1]["campusGB"] == 140
    wifi, regional, campus = check["alternatives"]
    assert (wifi["code"], wifi["annual"], wifi["saving"], wifi["needGB"]) == (VOICE, 588, 312, 130)
    assert (regional["gb"], regional["regionalGB"], regional["needGB"]) == (40, 200, 140)
    assert regional["annual"] == 468 and regional["saving"] == 432
    assert regional["maxRetention"] == 35.99 and regional["cardFee"] is None
    assert (campus["gb"], campus["regionalGB"], campus["needGB"]) == (70, 200, 110)
    assert campus["annual"] == 478 and campus["cardFee"] == 10 and campus["maxRetention"] == 35.16
    assert check["retentionExample"]["monthly"] == 8
    assert "2 个河南省内流量报价待核" in keep_message(q) and "Wi-Fi" not in keep_message(q)
    assert q["totalPlans"] == 6 and all(p["annual"] >= best["annual"] for p in q["plans"])
    assert run(card, route="single")["singleReview"] == check
    bill["breakdown"]["tail"] = "0002"
    assert run(card)["singleReview"]["usage"][-1]["campusGB"] is None


def test_campus_scenario_reconciles_all_months_and_keeps_other_traffic():
    card = line()
    for bill, campus in zip(card["bills"], (12, 50, 140), strict=True):
        bill["breakdown"] = {
            "month": bill["month"],
            "tail": "0001",
            "legacy": True,
            "flow": [
                {"name": "校园", "used": campus * 102400, "scope": "campus", "origin": "base"},
                {
                    "name": "结转",
                    "used": (bill["gb"] - campus) * 102400,
                    "scope": "unknown",
                    "origin": "carry",
                },
            ],
        }
    q = run(card)
    wifi = q["singleReview"]["alternatives"][0]
    assert wifi["campusScenario"] == {"peakGB": 40, "meterAnnual": 528.4}
    assert q["summary"]["gb"] == 180 and q["plans"][0]["annual"] == 1284.8
    flow = card["bills"][-1]["breakdown"]["flow"]
    flow[0]["used"] -= 11 * 102400
    flow[1]["used"] += 11 * 102400
    assert [a["kind"] for a in run(card)["singleReview"]["alternatives"]] == ["regional", "regional"]
    del card["bills"][0]["breakdown"]
    assert run(card)["singleReview"]["alternatives"][0]["campusScenario"] is None


@pytest.mark.parametrize(
    "gb,minutes,capacities",
    [
        (240, 400, [40, 70]),
        (240.001, 400, [70]),
        (220, 401, [70]),
        (270, 500, [70]),
        (270.001, 500, []),
        (220, 501, []),
    ],
)
def test_regional_price_is_conditional_and_capacity_limited(gb, minutes, capacities):
    check = run(line(gb, minutes))["singleReview"]
    assert [a["gb"] for a in check["alternatives"] if a["kind"] == "regional"] == capacities
    assert all(a["minutes"] >= minutes for a in check["alternatives"])
    assert "retentionExample" not in check


def test_channel_fees_can_rule_out_an_otherwise_cheap_card():
    q = run(line(fee=39.50))
    quotes = [a for a in q["singleReview"]["alternatives"] if a["kind"] == "regional"]
    assert [(a["gb"], a["maxRetention"]) for a in quotes] == [(40, 0.49)]
    assert all(p["annual"] >= 474 for p in q["plans"])
    assert not any(a["kind"] == "regional" for a in run(line(fee=39))["singleReview"]["alternatives"])


def test_scope_and_full_year_costs():
    assert not run(line(fee=160))["singleReview"]["preferKeep"]
    assert not run(line(fee=160), route="single")["singleReview"]["preferKeep"]
    assert run(line(fee=8))["singleReview"]["alternatives"] == []
    voice = next(p for p in PRODUCTS if p["code"] == VOICE)
    check = run(line(), [voice])["singleReview"]
    assert check["lowestAnnual"] is None and len(check["alternatives"]) == 1
    assert check["alternatives"][0]["kind"] == "wifi"
    assert not run(line(), [])["plans"] and "singleReview" not in run(line(), [])
    assert "singleReview" not in run(dict(line(), mode="keep"))
    assert "singleReview" not in run(dict(line(), stayCarrier=True))
    assert "singleReview" not in plan([line()], [{"name": "家", "speed": 500}], PRODUCTS, as_of="2026-12")
    assert "singleReview" not in plan(
        [line(), dict(line(), id="b", phone="0002")], [], PRODUCTS, as_of="2026-12"
    )
    assert "singleReview" not in plan(
        [line()], [], [BOOK["regionalLeads"][0] | {"code": "unknown"}], as_of="2026-12"
    )
    assert not library("2027-02-01")["regionalLeads"]


def test_discount_and_exit_cost_can_flip_the_recommendation():
    card = interpret("本人解约费100元", [line()], [], "2026-11")["members"][0]
    priced = run(card)["singleReview"]
    assert [a["annual"] for a in priced["alternatives"]] == [688, 568, 578]
    assert [a["oneTime"] for a in priced["alternatives"]] == [100, 100, 100]
    voice = next(p for p in PRODUCTS if p["code"] == VOICE)
    promo = dict(
        voice, terms={"target": voice["batch"] + "/" + VOICE, "kind": "discount", "cut": 1000, "months": 6}
    )
    check = run(card, [promo])["singleReview"]
    assert check["alternatives"][0]["annual"] == 628
    assert check["alternatives"][0]["adjusted"]
    tied = line(fee=49)
    for b in tied["bills"]:
        b["gb"] = 44
    assert run(tied, [voice])["singleReview"]["preferKeep"]
    assert not run(tied, [promo])["singleReview"]["preferKeep"]
    assert METER not in [a["code"] for a in check["alternatives"]]
