"""Reproduce the two-card film from synthetic inputs, without a model or an account."""

from backend.planner import plan
from backend.tariffs import library


def quote(mother_mode):
    def card(name, carrier, mode, fee, usage):
        return {
            "id": name, "name": name, "carrier": carrier, "mode": mode,
            "bills": [
                {"month": f"2026-{i:02}", "fee": fee, "gb": gb, "minutes": minutes}
                for i, (gb, minutes) in enumerate(usage, start=9)
            ],
        }

    members = [
        card("本人", "移动", "join", 79, [(18, 72), (16, 68), (20, 80)]),
        card("妈妈", "电信", mother_mode, 59, [(12, 45), (14, 42), (15, 50)]),
    ]
    products = library("2026-12-24")["products"]
    assert len(products) == 28
    result = plan(members, [], products, as_of="2026-12")
    assert not result["errors"]
    summary = result["summary"]
    assert (summary["monthly"], summary["annual"]) == (138, 1656)
    assert (summary["gb"], summary["minutes"]) == (35, 130)
    return result


def test_two_cards_can_switch():
    result = quote("join")
    assert result["totalPlans"] == 262
    assert result["routeCounts"] == {"family": 9, "split": 253}
    best = result["plans"][0]
    assert best["route"] == "split"
    assert [group["product"]["code"] for group in best["groups"]] == ["26JT300332"] * 2
    assert [m["proposed"] for m in best["costReview"]["months"]] == [78] * 12
    assert (best["annual"], best["saving"]) == (936, 720)


def test_mother_keeps_current_plan():
    result = quote("keep")
    assert result["routeCounts"] == {"partial": 22}
    best = result["plans"][0]
    assert best["keptNames"] == ["妈妈"]
    assert best["keptFee"] == 59
    assert [group["names"] for group in best["groups"]] == [["本人"]]
    assert [m["proposed"] for m in best["costReview"]["months"]] == [98] * 12
    assert (best["annual"], best["saving"]) == (1176, 480)
