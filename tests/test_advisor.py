"""Isolated parsing / arithmetic tests. No customer data or requests to a carrier."""

import json
from copy import deepcopy
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from backend import agent, household
from backend.advisor import shift
from backend.app import AgentRequest
from backend.dialog import interpret
from backend.planner import plan, read_catalog

BOOK = read_catalog((Path(__file__).parents[1] / "data" / "catalog.xlsx").read_bytes())["products"]
MONTH = "2026-11"
LINE = {"name": "自家", "speed": 1000}


def card(name="父亲", fee=100, **extra):
    obj = dict(
        id=name,
        name=name,
        mode="join",
        carrier="移动",
        phone="1234" if name == "父亲" else "2345",
        bills=[dict(month=m, fee=fee, gb=20, minutes=80) for m in ("2026-10", MONTH)],
    )
    return {**obj, **extra}


def say(text, cards=None, lines=None):
    return interpret(text, [card()] if cards is None else cards, lines or [], MONTH)


def update(text, cards=None, lines=None):
    answer = say(text, cards, lines)
    assert answer["action"] == "change", answer["reply"]
    return answer["members"], answer["broadband"]


def quote(cards, lines=None, products=BOOK):
    q = plan(cards, lines or [], products, as_of="2026-12")
    assert q["errors"] == [], q["errors"]
    return q


def flags(q):
    return [f["code"] for f in q["advisor"]["findings"]]


def test_no_historical_charge_or_implicit_offer():
    before = [card(bills=[])]
    edited, lines = update("爸爸解约费200元，自家宽带安装费100元，每张副卡每月10元", before, [LINE])
    assert before == [card(bills=[])] and edited[0]["bills"] == []
    assert [n["value"] for n in edited[0]["advisory"]] == [20000, 1000]
    assert lines[0]["advisory"][0]["value"] == 10000
    assert "完整账期" in say("帮我做个家庭体检", edited, lines)["reply"]
    assert say("几个月回本")["action"] == "explain"


@pytest.mark.parametrize(
    "text",
    [
        "爸爸的解约费是200元吗",
        "爸爸解约费未知",
        "爸爸解约费不是200元",
        "爸爸解约费-20元",
        "妈妈安装费200元",
        "爸爸流量包还有20g，套餐总共100g",
        "爸爸合约没到期解约费200元",
        "爸爸解约费200到300元",
        "爸爸的违约金约200元左右",
        "爸爸解约费20.256元",
        "爸爸合约是否到期",
        "爸爸到底能不能携出",
        "妈妈的解约费200元",
        "爸爸解约费200元，妈妈解约费100元",
        "爸爸解约费100元，爸爸解约费200元",
        "139元档前6个月每月优惠200元",
        "139元档前6个月每月优惠20元，之后每月优惠30元",
        "139元档每月优惠30元",
        "副卡每月总共30元",
        "每张副卡每年120元",
        "139元档每张副卡每月10元",
        "自家宽带安装费大概100元",
        "自家宽带能装1000兆吗",
        "自家移动宽带没有覆盖",
        "爸爸原套餐优惠到2026年1月，之后每月多20元",
    ],
)
def test_no_guessing_or_partial_edits(text):
    before = [card()]
    reply = say(text, before, [LINE])
    assert reply["action"] != "change" and not reply["recognized"]
    assert reply["members"] == before and reply["broadband"] == [LINE]


def test_source_region_reset_and_identity_change():
    edited, _ = update("郑州营业厅确认爸爸暂不能携出")
    n = edited[0]["advisory"][0]
    assert n["source"] == "营业厅反馈" and n["region"] == "郑州" and n["recorded"] == date.today().isoformat()
    assert "郑州" in say("查看核验记录", edited)["reply"]
    assert not quote(edited)["plans"]
    assert "保留原服务" in quote(edited)["advisor"]["next"]
    changed, _ = update("营业厅确认爸爸可以携出", edited)
    assert quote(changed)["plans"] and len(changed[0]["advisory"]) == 1
    assert "stale" in flags(quote([{**edited[0], "phone": "2345"}]))
    cleared, _ = update("清除爸爸携出记录", edited)
    assert "port_pending" in flags(quote(cleared))


def test_restriction_keeps_only_flexible_and_preserves_required():
    cards = [card(mode="flex"), card("母亲", carrier="联通")]
    edited, _ = update("爸爸合约到2027年6月，爸爸解约费200元", cards)
    result = quote(edited)
    assert result["plans"][0]["keptIds"] == ["父亲"]
    assert result["plans"][0]["costReview"]["oneTime"] == 0
    assert result["plans"][0]["annual"] == (100 + 139) * 12
    assert edited[0]["mode"] == "flex"
    edited[0]["mode"] = "join"
    assert not quote(edited)["plans"]
    resolved, _ = update("爸爸合约已解除", edited)
    assert quote(resolved)["plans"][0]["costReview"]["oneTime"] == 200


@pytest.mark.parametrize(
    "bad", ["自家宽带没覆盖", "自家联通宽带有覆盖但没端口", "自家最高可装500兆", "自家宽带暂时没有可用端口"]
)
def test_address_conflict_or_keeping_old_line(bad):
    cards, lines = update(bad, lines=[LINE])
    assert "line_blocked" in flags(quote(cards, lines))
    assert not quote(cards, lines)["plans"]
    old = dict(lines[0], action="keep", billing="independent", oldFee=35)
    p = quote(cards, [old])["plans"][0]
    assert p["keptLines"] == ["自家"] and p["monthly"] == 174


def test_original_line_sufficient_and_connection_cost():
    line = dict(LINE, action="replace", billing="independent", oldFee=25)
    cards, lines = update(
        "自家原宽带1000兆，自家宽带有覆盖，有端口，最高可装1000兆，自家宽带解约费30元，自家装机费100元",
        lines=[line],
    )
    q = quote(cards, lines)
    assert "line_overlap" in flags(q) and "coverage_pending" not in flags(q)
    assert q["plans"][0]["costReview"]["oneTime"] == 130
    assert q["summary"]["monthly"] == 125
    lines[0]["action"] = "keep"
    assert quote(cards, lines)["plans"][0]["costReview"]["oneTime"] == 0


def test_two_lines_add_second_charge_once_and_no_unconfirmed_matching():
    cards, lines = update("自家安装费100元，父母家安装费50元", lines=[LINE, dict(name="父母家", speed=500)])
    before = quote(cards, lines, [])
    confirmed = quote(cards, lines)
    assert not before["plans"] and before["summary"] == confirmed["summary"]
    assert confirmed["plans"][0]["annual"] == (139 + 10) * 12 + 150


def test_payback_with_charges_discount_and_cent_accuracy():
    cards, lines = update(
        "爸爸解约费200元，自家宽带安装费100元，每张副卡每月10元，139元档前6个月每月优惠20元",
        [card(), card("母亲")],
        [LINE],
    )
    q = quote(cards, lines)
    p = q["plans"][0]
    info = p["costReview"]
    assert p["monthly"] == 129 and p["annual"] == 1968 and p["saving"] == 432
    assert info["breakEven"] == "2027-05" and info["monthlySubCards"] == 10
    assert info["months"][0]["proposed"] == 429 and info["months"][6]["proposed"] == 149
    assert info["months"][-1]["cumulative"] == p["saving"]
    assert "副卡费" not in info["pending"] and "装机费" not in info["pending"]
    assert sum(Decimal(str(r["proposed"])) for r in info["months"]) == Decimal("1968")
    assert len([w for w in q["warnings"] if "首年对比" in w]) == 2
    assert "第 5 个月" in p["reason"]


def test_short_discount_can_reverse_and_annual_sorting():
    edited, _ = update("139元档前2个月每月优惠100元")
    p = quote(edited)["plans"][0]
    assert p["costReview"]["months"][0]["cumulative"] > 0
    assert p["costReview"]["breakEven"] is None and p["saving"] < 0
    assert "保留现状" in p["reason"]
    a, _ = update("169元档前6个月每月优惠70元")
    plans = quote(a)["plans"]
    assert [p["groups"][0]["product"]["fee"] for p in plans] == [169, 139]
    assert plans[0]["annual"] == 1608
    b, _ = update("169元档前1个月每月优惠100元", a)
    assert quote(b)["plans"][0]["monthly"] == 139
    c, _ = update("清除169元档优惠", b)
    assert not c[0]["advisory"]


def test_original_discount_rollover_in_both_scenarios():
    data = [card(mode="keep"), card("母亲")]
    edited, _ = update("爸爸原套餐优惠到2027年3月，之后每月多20元", data)
    result = quote(edited)
    assert result["summary"]["annual"] == 2580 and result["summary"]["monthly"] == 200
    info = result["plans"][0]["costReview"]
    assert info["months"][2]["proposed"] == 239 and info["months"][3]["proposed"] == 259
    assert result["plans"][0]["annual"] == 239 * 12 + 180
    edited[0]["mode"] = "join"
    assert quote(edited)["plans"][0]["annual"] == 139 * 12


def test_explicit_zero_distinct_from_missing():
    edited, lines = update(
        "免副卡费，自家免安装费，爸爸解约费0元，妈妈解约费0元", [card(), card("母亲")], [LINE]
    )
    info = quote(edited, lines)["plans"][0]["costReview"]
    assert info["monthlySubCards"] == 0
    assert not set(info["pending"]) & {"装机费", "解约费", "副卡费"}
    single_remaining = quote(edited[1:])["advisor"]["records"]
    assert "每张新副卡月费 0 元" in str(single_remaining)


def test_same_charges_alert_is_not_deduplication():
    cards = [card(), card("母亲")]
    q = quote(cards)
    assert "same_charge" in flags(q) and q["summary"]["monthly"] == 200
    assert "同一份总账" in say("查重", cards)["reply"]
    for c in cards:
        for b in c["bills"]:
            b["billId"] = "同户"
    q = quote(cards)
    assert "same_charge" not in flags(q) and q["summary"]["monthly"] == 100
    dup, _ = update("爸爸原套餐优惠到2027年3月后每月多20元，妈妈原套餐优惠到2027年3月后每月多20元", cards)
    assert "重复登记" in str(plan(dup, [], BOOK, as_of="2026-12")["errors"])


def test_advisor_allowance_not_usage_and_not_shared():
    edited, _ = update("爸爸原套餐含100GB和50分钟")
    q = quote(edited)
    assert q["summary"]["gb"] == 20 and q["summary"]["minutes"] == 80
    assert {"over_limit", "low_use"} <= set(flags(q))
    assert "调档" in say("哪里有浪费", edited)["reply"]
    edited[0]["bills"][1].update(fee=140)
    assert "fee_rise" in flags(quote(edited))
    for b in edited[0]["bills"]:
        b.update(gbScope="total", voiceEstimate=True)
    assert "峰值" not in say("家庭体检", edited)["reply"]
    assert "超过登记额度" not in say("家庭体检", edited)["reply"]


def test_evidence_is_local_even_in_model_history():
    a, _ = update("郑州营业厅确认爸爸暂不能携出", [card(mode="flex")])
    data = AgentRequest(
        month=MONTH, members=a, broadband=[], sample=True, products=BOOK, text="爸爸解约费200元"
    )

    def blocked(*args):
        pytest.fail("Business edits should never request remote inference")

    assert agent.run_agent(data, send=blocked, credential="")["engine"] == "local"
    req = data.model_copy(
        update=dict(
            event="offer",
            text="已确认比较",
            history=[dict(role="user", content="郑州营业厅确认爸爸暂不能携出")],
        )
    )
    before = deepcopy(req.members)
    calls = iter(["assess_household", "find_offers", None])

    def fixture(messages, tools, *_):
        sent = json.dumps(messages, ensure_ascii=False)
        assert not any(label in sent for label in ("郑州", "1234", "advisory", "营业厅反馈"))
        name = next(calls)
        if name == "find_offers":
            assert "restricted" in sent
        if name:
            assert any(t["function"]["name"] == name for t in tools)
            return {"tool_calls": [dict(id=name, function=dict(name=name, arguments="{}"))]}, "fixture"
        return {"content": "肯定能办，免费0元"}, "fixture"

    ans = agent.run_agent(req, send=fixture, credential="test")
    assert "暂不能携出" in ans["reply"] and "0元" not in ans["reply"]
    assert not ans["quote"]["plans"] and req.members == before


def test_notes_persist_through_isolated_household(tmp_path, monkeypatch):
    monkeypatch.setenv("UNIHOME_PRIVATE", str(tmp_path))
    cards, lines = update("爸爸解约费180元，自家宽带安装费120元", lines=[LINE])
    cards[0]["bills"] = [dict(cards[0]["bills"][0], month=shift(date.today().strftime("%Y-%m"), -1))]
    payload = household.Household(members=cards, broadband=lines, confirmed=True)
    saved = household.access("save", payload)
    assert household.access("load") == saved
    assert saved["members"][0]["advisory"] == cards[0]["advisory"]
    assert saved["broadband"][0]["advisory"] == lines[0]["advisory"]
    assert household.access("delete") is None


def test_bad_advisory_rejects_planning_and_unknown_note_types():
    for bad in (["bad"], [{"kind": "exit", "value": -300}], None):
        out = plan([card(advisory=bad)], [], BOOK, as_of="2026-12")
        assert out["errors"] and not out["plans"]


def test_business_speech_and_tier_cutoff():
    a, b = update("郑州营业厅说，自家没有联通宽带覆盖", lines=[LINE])
    assert b[0]["advisory"][0]["region"] == "郑州"
    assert not quote(a, b)["plans"]
    v, _ = update("爸爸还有六个月合约")
    assert not quote(v)["plans"]
    data, _ = update("父亲套餐额度流量100G，通话800分钟")
    assert [n["value"] for n in data[0]["advisory"]] == [100000, 800]
    edited, _ = update("139元档每月优惠20元，优惠到2027年6月")
    annual = quote(edited)["plans"][0]["annual"]
    assert annual == 139 * 12 - 20 * 6
    same, _ = update("139档前六个月每月优惠20元")
    assert quote(same)["plans"][0]["annual"] == annual


def test_one_charge_cannot_move_to_unknown_subject():
    assert say("王叔的解约费300元")["action"] != "change"
    dup = [card(), card(id="second", phone="6789")]
    assert say("爸爸解约费30元", dup)["action"] != "change"
    a, _ = update("尾号6789解约费30元", dup)
    assert a[1]["advisory"][0]["value"] == 3000 and "advisory" not in a[0]


def test_fee_effects_reconciled_with_rounding_and_more_than_one_group():
    members = [card("父亲", fee=100.01), card("母亲", fee=100.01)]
    for row in members:
        row["bills"].append(dict(row["bills"][0], month="2026-09", fee=100.02))
        for b in row["bills"]:
            b["gb"] = 165
    edited, _ = update("爸爸解约费30.55元，139元档前6个月每月优惠10元，每张副卡每月10元", members)
    result = quote(edited)
    p = result["plans"][0]
    assert len(p["groups"]) == 2 and p["costReview"]["monthlySubCards"] == 0
    assert p["annual"] == 2 * (139 * 12 - 10 * 6) + 30.55
    assert p["costReview"]["months"][-1]["cumulative"] == p["saving"]
    assert sum(Decimal(str(r["original"])) for r in p["costReview"]["months"]) == Decimal(
        str(result["summary"]["annual"])
    )


def test_duplicate_requires_explicit_total_and_edit_confirmation():
    cards = [card(), card("母亲")]
    original = deepcopy(cards)
    assert "确认父亲和母亲每月都是同一份总账" in say("帮我查重", cards)["reply"]
    for text in [
        "爸爸和妈妈是同一份总账吗",
        "爸爸妈妈一起交费",
        "确认爸爸和妈妈每月都是同一份总账吗",
        "确认爸爸和爸爸每月都是同一份总账",
    ]:
        assert say(text, cards)["action"] != "change"
    merged, _ = update("确认爸爸和妈妈每月都是同一份总账", cards)
    assert cards == original
    assert quote(merged)["summary"]["monthly"] == 100
    assert quote(merged)["summary"]["gb"] == 40
    assert quote(merged)["summary"]["minutes"] == 160
    assert say("确认爸爸和妈妈每月都是同一份总账", merged)["action"] != "change"
    for other in [
        card("母亲", fee=110),
        card("母亲", carrier="电信"),
        card("母亲", bills=cards[1]["bills"][:1]),
    ]:
        assert say("确认爸爸和妈妈每月都是同一份总账", [cards[0], other])["action"] != "change"
