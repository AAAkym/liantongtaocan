"""Contract tests with minimal field fixtures. No subscriber data or network."""

from copy import deepcopy
from datetime import date
import json
import sys

import pytest
from backend import agent, household, planner, private_store
from backend.app import AgentRequest
from backend.billing_details import verify, describe, summarize, merge_archive
from backend.dialog import interpret

MONTH = "2025-01"


def member():
    charges = dict(
        paid=8000,
        gross=10000,
        discount=2000,
        items=[
            dict(name="主套餐费", kind="base", paid=6000, gross=8000, discount=2000),
            dict(name="流量包", kind="addon", paid=1000, gross=1000, discount=0),
            dict(name="云盘会员", kind="valueAdded", paid=1000, gross=1000, discount=0),
        ],
    )
    profile = dict(
        name="在用主套餐",
        price=8800,
        rent=5800,
        role="主卡",
        payer="统付",
        dataShare="共享",
        voiceShare="不共享",
        broadband="已绑定",
        lineBilling="套餐内已含",
        dataRef="A组",
        offers=[dict(name="迎新减免", discount=3000, end="2028-03", restore=7800), dict(discount=100)],
        services=[dict(name="云盘会员", kind="valueAdded", price=1000, billing="单独付费")],
    )
    detail = dict(
        month=MONTH,
        tail="8888",
        charges=charges,
        flow=[
            dict(name="定向赠送", origin="gift", scope="targeted", quota=102400, used=51200),
            dict(name="通用结转", origin="carry", scope="general", used=51200),
        ],
    )
    return dict(
        name="爸爸",
        phone="8888",
        carrier="移动",
        mode="keep",
        serviceInfo=[
            dict(tail="8888", source="busiqrydeal", observed=date.today().isoformat(), profile=profile)
        ],
        bills=[dict(month=MONTH, fee=80, gb=1, minutes=20, breakdown=detail)],
    )


def request(card, text="查看账单明细"):
    return AgentRequest(text=text, month=MONTH, members=[card], broadband=[])


def archive_row(card):
    return dict(
        **card["bills"][0],
        confirmed=True,
        demo=False,
        tail=card["phone"],
        carrier=card["carrier"],
        serviceInfo=card["serviceInfo"],
        source="官网页面分享",
    )


def test_bill_context_and_local_read_do_not_trigger_new_offers_or_remote():
    card = member()
    reply = agent.run_agent(request(card), credential="never-send", send=lambda *args: pytest.fail("network"))
    assert reply["action"] == "help" and reply["engine"] == "local" and reply["members"] == [card]
    for word in (
        "已用流量",
        "标准月租88 元",
        "实际月租58 元",
        "套餐费实收 60 元",
        "80 元",
        "减免 20 元",
        "2028-03",
        "期后78 元",
        "期限未展示",
        "已订业务",
        "语音共享 不共享",
    ):
        assert word in reply["reply"]
    raw = agent._context(request(card))
    masked = json.dumps(raw, ensure_ascii=False)
    for s in ("8888", "在用主套餐", "迎新减免", "云盘会员", "A组", "主套餐费"):
        assert s not in masked
    facts = raw["成员"][0]["bills"][0]["breakdown"]
    assert sum(facts["chargesCents"].values()) == 8000
    assert facts["usedMB"] == {"targeted/gift": 512, "general/carry": 512}
    assert facts["packs"][0]["quotaMB"] == 1024
    assert "periodPlan" not in facts
    assert raw["成员"][0]["currentServices"][0]["rent"] == 5800
    bare = deepcopy(card)
    del bare["serviceInfo"], bare["bills"][0]["breakdown"]
    assert planner.plan([card], [], []) == planner.plan([bare], [], [])


def test_scope_and_unknown():
    card = member()
    assert "在用主套餐" not in describe([card], "查看2025年1月的账单明细")
    assert "已用流量" not in describe([card], "查看当前套餐")
    assert "已用流量" in interpret("爸爸的流量构成", [card], [], MONTH)["reply"]
    assert "在用主套餐" not in interpret("妈妈的账单明细", [card], [], MONTH)["reply"]
    del card["serviceInfo"]
    assert "未知" in describe([card], "查看当前套餐")
    assert "期后" not in describe([card], "查看优惠信息")


@pytest.mark.parametrize(
    "path,value",
    [
        ("tail", "7777"),
        ("month", "2025-02"),
        ("charges.paid", 7000),
        ("charges.gross", 8100),
        ("charges.discount", True),
        ("charges.items.0.paid", 6500),
        ("charges.items.1.name", "用户姓名"),
        ("flow.0.used", 200),
        ("flow.1.quota", 10),
        ("flow.1.scope", "gift"),
        ("flow.1.used", True),
        ("plan", {"name": "账号1234567"}),
        ("plan", {"offers": [{"end": "2026-02-30"}]}),
        ("plan", {"offers": [{"start": "2026-09", "end": "2026-08"}]}),
        ("plan", {"offers": []}),
        ("raw", "unwanted"),
    ],
)
def test_reject_contradictions_in_household_agent_and_archive(path, value):
    card = member()
    obj = card["bills"][0]["breakdown"]
    *keys, k = path.split(".")
    for step in keys:
        obj = obj[int(step) if step.isdigit() else step]
    obj[k] = value
    with pytest.raises(ValueError):
        household.Household(members=[card], broadband=[], confirmed=True)
    with pytest.raises(ValueError):
        private_store.checked(archive_row(card))
    with pytest.raises(agent.AgentError):
        agent._context(request(card))


def test_service_snapshot_cannot_follow_another_account():
    card = member()
    for bad in (
        {"tail": "0000"},
        {"observed": "2099-06-01"},
        {"source": "other"},
        {"profile": {"payerRef": "123456789"}},
    ):
        with pytest.raises(ValueError):
            verify({**card, "serviceInfo": [{**card["serviceInfo"][0], **bad}]})
    with pytest.raises(ValueError):
        verify({**card, "carrier": "联通"})
    with pytest.raises(ValueError):
        verify({**card, "serviceInfo": card["serviceInfo"] * 2})


def test_missing_and_duplicate_subtotals_degrade_to_official_total():
    card = member()
    charges = card["bills"][0]["breakdown"]["charges"]
    charges["items"].pop()
    assert not summarize(verify(card)[1][0].charges)
    assert "仅采用总额" in describe([card], "查看账单明细")
    charges["items"].append(deepcopy(charges["items"][1]))
    assert "chargesCents" not in agent._context(request(card))["成员"][0]["bills"][0]["breakdown"]
    assert "套餐费实收" not in describe([card], "查看费用明细")


def test_idempotent_enrichment_and_failure_does_not_change_previous_values():
    card = member()
    row = private_store.checked(archive_row(card))
    old = {k: v for k, v in row.items() if k not in {"breakdown", "serviceInfo"}}
    assert merge_archive(old, row)
    assert not merge_archive(old, row)
    wrong = deepcopy(row)
    wrong["breakdown"]["flow"][0]["scope"] = "campus"
    with pytest.raises(ValueError):
        merge_archive(old, wrong)
    assert old == row
    wrong = deepcopy(row)
    wrong["serviceInfo"][0]["profile"]["rent"] = 0
    with pytest.raises(ValueError):
        merge_archive(old, wrong)
    assert old == row


@pytest.mark.skipif(sys.platform != "win32", reason="Windows DPAPI")
def test_archive_is_encrypted_and_roundtrips_after_explicit_save(tmp_path, monkeypatch):
    monkeypatch.setenv("UNIHOME_PRIVATE", str(tmp_path))
    card = member()
    row = archive_row(card)
    with pytest.raises(ValueError):
        private_store.checked(dict(row, confirmed=False))
    with pytest.raises(ValueError):
        household.Household(members=[card], broadband=[], confirmed=False)
    first = private_store.archive([{k: v for k, v in row.items() if k not in ("breakdown", "serviceInfo")}])
    assert private_store.archive([row]) == first
    assert private_store.archive([row]) == first
    stored = private_store.entries()
    assert len(stored) == 1 and stored[0]["breakdown"] == row["breakdown"]
    bundle = household.Household(members=[card], broadband=[], confirmed=True)
    assert household.access("save", bundle) == household.access("load") == dict(members=[card], broadband=[])
    assert "在用主套餐".encode() not in (tmp_path / "usage.sqlite3").read_bytes()
    assert household.access("delete") is None


def test_allowances_are_scoped_to_current_balance_and_period_filter_does_not_leak():
    card = member()
    p = {"allowances": [{"name": "在用通用流量", "quota": 204800, "remaining": 153600}]}
    card["serviceInfo"] = [
        dict(tail=card["phone"], observed=date.today().isoformat(), source="packremainqry", profile=p)
    ]
    assert "剩余 1536 MB" in describe([card], "查看套餐余量")
    data = agent._context(request(card))["成员"][0]
    assert data["currentServices"][0]["currentAllowancesMB"] == [{"quota": 2048, "remaining": 1536}]
    assert "在用通用流量" not in json.dumps(data, ensure_ascii=False)
    assert "在用通用流量" not in describe([card], "查看1月的账单明细")
    assert MONTH not in describe([card], "查看2月流量构成")
    card["bills"][0]["breakdown"]["plan"] = p
    with pytest.raises(ValueError):
        verify(card)


def test_legacy_cycles_show_only_proven_totals_and_usage():
    card = member()
    del card["serviceInfo"], card["bills"][0]["breakdown"]["charges"]
    reply = describe([card], "查看账单明细")
    assert "通信费合计 80 元" in reply and "月度收费分项未展示" in reply
    assert "实际月租" not in reply and "规划通话时长 20 分钟" in reply
    card["bills"] *= 2
    with pytest.raises(ValueError):
        verify(card)
