"""Ordinary utterances plus counterexamples that must leave the worksheet intact."""
from copy import deepcopy

import pytest

from backend.dialog import interpret

MONTH = "2026-11"
CARDS = [
    {"id": str(i), "name": name, "phone": f"{i:04}", "carrier": carrier, "mode": mode,
     "bills": [{"month": MONTH, "fee": fee, "gb": gb, "minutes": minutes, "text": "原识别结果"}]}
    for i, (name, carrier, mode, fee, gb, minutes) in enumerate([
        ("本人", "移动", "join", 139, 130, 450),
        ("爱人", "电信", "join", 99, 70, 480),
        ("父亲", "联通", "flex", 49, 20, 260),
        ("母亲", "广电", "flex", 89, 25, 210),
        ("儿童手表", "移动", "keep", 10, 1, 25),
    ], 1)
]
LINES = [{"name": "自家", "speed": 1000}, {"name": "父母家", "speed": 500}, {"name": "出租房", "speed": 300}]


def turn(text, cards=CARDS, lines=LINES):
    original = deepcopy((cards, lines))
    result = interpret(text, cards, lines, MONTH)
    assert (cards, lines) == original
    assert result["reply"]
    if result["action"] != "change":
        assert (result["members"], result["broadband"]) == original
    else:
        assert "确认" in result["reply"]
    return result


def test_oral_entry_of_two_members_and_followup():
    initial = turn("我是移动月费139元 用130G 打了450分钟，爱人电信99元70G480分钟", [], [])
    assert initial["action"] == "change"
    me, partner = initial["members"]
    assert (me["name"], me["carrier"]) == ("本人", "移动")
    assert (partner["name"], partner["carrier"]) == ("爱人", "电信")
    assert me["id"] != partner["id"]
    assert me["bills"] == [{"month": MONTH, "fee": 139, "gb": 130, "minutes": 450}]
    assert partner["bills"] == [{"month": MONTH, "fee": 99, "gb": 70, "minutes": 480}]
    followup = turn("我老婆的月费改成九十七块，打了四百二十分钟", initial["members"], [])
    assert followup["members"][0] == me
    assert followup["members"][1]["bills"] == [{"month": MONTH, "fee": 97, "gb": 70, "minutes": 420}]


def test_missing_not_zero():
    result = turn("我用联通，通信费 79.8 元，用了 0 GB", [], [])
    assert result["members"][0]["bills"] == [{"month": MONTH, "fee": 79.8, "gb": 0, "minutes": None}]


def test_start_by_selecting_operators_before_supplying_values():
    first = turn("我用移动，爱人用电信", [], [])
    assert [(m["name"], m["carrier"]) for m in first["members"]] == [("本人", "移动"), ("爱人", "电信")]
    assert first["members"][0]["bills"] == [{"month": MONTH, "fee": None, "gb": None, "minutes": None}]
    second = turn("我用了二十个G", first["members"], [])
    assert second["members"][0]["bills"][0]["gb"] == 20
    assert second["members"][1] == first["members"][1]


def test_broadband_as_named_list():
    result = turn("新增三条宽带，自家千兆，爸妈家五百兆，出租房300兆", [], [])
    assert result["broadband"] == LINES
    incomplete = turn("新增三条宽带，自家千兆，父母家500兆", [], [])
    assert incomplete["action"] == "clarify"


def test_selected_period_and_evidence_preserved():
    cards = deepcopy(CARDS)
    cards[3]["bills"].append(dict(month="2026-10", fee=89, gb=22, minutes=220, billId="main"))
    result = turn("把我妈十月的流量从22G改为二十G", cards)
    assert result["members"][3]["bills"] == [cards[3]["bills"][0], dict(cards[3]["bills"][1], gb=20)]
    result2 = turn("妈妈流量改成 20 GB", result["members"])
    assert result2["members"][3]["bills"][0] == dict(cards[3]["bills"][0], gb=20)
    assert "25 → 20" in result2["reply"]


def test_new_month_is_its_own_bill():
    result = turn("父亲 2026 年 10 月通话 230 分钟")
    assert result["members"][2]["bills"][-1] == {"month": "2026-10", "fee": None, "gb": None, "minutes": 230}


def test_exclude_recharge_quota_and_balance():
    result = turn("妈妈本期通信费 119 元，充值 200 元，套餐含 100 GB，已用 70 GB，剩余 30 GB。打了 180 分钟")
    assert result["members"][3]["bills"][0] == dict(CARDS[3]["bills"][0], fee=119, gb=70, minutes=180)


@pytest.mark.parametrize("msg", [
    "爸妈不转了", "锁定父亲和母亲", "我爸妈都不想换运营商，也别动他们的套餐。三条宽带还得有。",
    "我妈不转，我爸也别动", "如果爸妈不转网呢？", "父母先保持原套餐", "不要让爸妈换运营商",
])
def test_keep_parents(msg):
    result = turn(msg)
    assert [c["mode"] for c in result["members"]] == ["join", "join", "keep", "keep", "keep"]


def test_mode_changes_undo_by_caller():
    result = turn("手表解锁，父母一起办")
    assert [c["mode"] for c in result["members"]] == ["join", "join", "join", "join", "flex"]
    result2 = turn("父母都可以调整，手表别动", result["members"])
    assert result2["members"] == CARDS


def test_qualified_number():
    cards = [*CARDS, dict(CARDS[3], id="more", phone="9852")]
    assert turn("妈妈改成 30 GB", cards)["action"] == "clarify"
    result = turn("尾号9852用了 30 G", cards)
    assert result["members"][:-1] == CARDS
    assert result["members"][-1]["bills"][0]["gb"] == 30


def test_remove_one_only():
    assert turn("移除我爸的卡")["members"] == CARDS[:2] + CARDS[3:]


@pytest.mark.parametrize("msg", [
    "父母家宽带升到千兆", "把爸妈家宽带改为1000M", "父母家改到一千兆", "父母家宽带升至 1000 Mbps",
])
def test_line(msg):
    result = turn("爸妈不转了，" + msg)
    assert result["members"][2]["mode"] == "keep"
    assert result["broadband"] == [LINES[0], dict(LINES[1], speed=1000), LINES[2]]


def test_multiple_broadband_changes():
    proposal = turn("删除出租房宽带")
    assert proposal["broadband"] == LINES[:2]
    assert turn("给出租房加一条三百兆宽带", lines=proposal["broadband"])["broadband"] == LINES
    assert turn("只留自家和父母家宽带")["broadband"] == LINES[:2]
    assert turn("不要宽带")["broadband"] == []
    assert turn("家里宽带升到千兆", lines=[LINES[1]])["broadband"] == [dict(LINES[1], speed=1000)]


@pytest.mark.parametrize("msg", [
    "爸妈不转了，家里宽带升千兆", "家里宽带升千兆", "宽带改成两条", "去掉一条宽带", "加一条宽带",
    "父母家宽带改成 0 兆", "父母家宽带 500 兆还是 1000 兆", "父母家不要改宽带",
    "父母共用 50 GB", "移动卡 88 元", "流量改为 10 G", "保留爸妈的号码", "妈妈不换号", "移除我妈 10 月的账单",
    "妈妈改为20GB，母亲用了21G", "妈妈用了20G或25G", "母亲流量-5G", "母亲通话2.5分钟",
    "母亲套餐有 100GB 还剩 30GB", "父亲充了200元", "妈妈流量再加 5GB", "母亲移动每月30元",
    "母亲用了 20 GB，尾号8888的卡删除", "父母家升级千兆，妈妈套餐含100GB还剩20GB，尾号8888删除",
    "验证码 123456", "帮我订早餐",
])
def test_ambiguous_or_unsafe_preserves_everything(msg):
    assert turn(msg)["action"] == "clarify"


@pytest.mark.parametrize(("msg", "expected"), [
    ("全家每月一共多少钱", "summary"), ("帮我查账", "import"), ("上传账单", "import"),
    ("把刚才的调整撤回", "undo"), ("查一下在售套餐", "catalog"), ("用Excel导入套餐库", "catalog"),
    ("为什么推荐这套", "explain"), ("比较两套方案", "explain"), ("重新计算", "plan"),
    ("给我推荐最省钱的套餐", "plan"), ("你好，怎么用？", "help"), ("孩子手表不动", "summary"),
])
def test_actions(msg, expected):
    assert turn(msg)["action"] == expected


def test_missing_household_prompts_for_import():
    assert turn("帮我们算算全家话费", [], [])["action"] == "import"


@pytest.mark.parametrize(("message", "action"), [
    ("为什么这样推荐", "explain"), ("为什么不选169", "explain"), ("为什么不选139元", "explain"),
    ("这套贵了多少", "explain"), ("换完一年能少付多少钱", "explain"), ("还能不能再便宜一点", "explain"),
    ("为什么让爸爸转网", "explain"), ("为什么妈妈不转更划算", "explain"),
    ("跟上一版差多少", "explain"), ("换个组合试试", "plan"),
    ("电信卡查账", "import"), ("怎么查中国广电的账单", "import"),
    ("全家一共用了多少", "summary"), ("我爸上个月一共打了多久电话", "summary"),
    ("妈妈用的是20G吗", "summary"), ("爸妈能不能转网", "clarify"),
    ("妈妈不是20G", "clarify"), ("妈妈用了不到二十G", "clarify"),
])
def test_questions_not_mistaken_for_account_changes(message, action):
    assert turn(message)["action"] == action


@pytest.mark.parametrize("message", [
    "爸妈能不转吗", "如果爸妈都不转呢", "要是父母都不愿意转网，还能省多少",
    "爸妈能不能不换运营商", "父母保留原套餐可以吗", "假设父母先不换，帮我算一遍",
])
def test_scenario_is_only_a_pending_proposal(message):
    proposal = turn(message)
    assert proposal["action"] == "change" and "试算" in proposal["reply"]
    assert proposal["members"] == CARDS[:2] + [dict(c, mode="keep") for c in CARDS[2:]]


def test_request_count_clarify_then_keep_named_connections():
    question = turn("我只要两条宽带")
    assert question["action"] == "clarify"
    assert all(item["name"] in question["reply"] for item in LINES)
    assert turn("我只要两条宽带，父母家和出租房")["broadband"] == LINES[1:]
    assert turn("如果家里宽带升到千兆呢")["action"] == "clarify"


def test_fix_one_field_instead_of_replacing_the_whole_bill():
    revised = turn("妈妈的流量写错了，应该是20GB")
    assert revised["members"][3]["bills"][0] == dict(CARDS[3]["bills"][0], gb=20)
    assert turn("我妈不是25G，应该是20G")["members"] == revised["members"]
    assert turn("母亲是20G，不是25G")["members"] == revised["members"]
    father = turn("给我爸改成100分钟", revised["members"])
    assert father["members"][2]["bills"][0] == dict(CARDS[2]["bills"][0], minutes=100)
    assert father["members"][3:] == revised["members"][3:]


def test_recalculate_with_real_catalog_after_two_client_revisions():
    """A missing third broadband must not be silently priced at zero."""
    from pathlib import Path

    from backend.planner import plan, read_catalog

    workbook = Path(__file__).resolve().parents[1] / "data" / "catalog.xlsx"
    products = read_catalog(workbook.read_bytes())["products"]

    def price(proposal):
        q = plan(proposal["members"], proposal["broadband"], products, as_of="2026-12")
        assert q["errors"] == []
        assert q["summary"]["monthly"] == 386
        assert q["summary"]["gb"] == 246
        assert q["summary"]["minutes"] == 1425
        return q["plans"][0]["monthly"]

    intake = turn("我是移动月费139元，用130G，打了450分钟，爱人电信99元70G480分钟。"
                  "爸爸联通49元20G260分钟可调整，妈妈广电89元25G210分钟可调整，手表移动10元1G25分钟", [], [])
    baseline = turn("自家新增1000M宽带，父母家加一条500兆宽带，出租房新装300兆宽带", intake["members"], [])
    assert price(baseline) == 298
    keep = turn("爸妈不转了，三条宽带还要", baseline["members"], baseline["broadband"])
    assert price(keep) == 436
    two_lines = turn("去掉出租房宽带", keep["members"], keep["broadband"])
    assert price(two_lines) == 327
    assert price(baseline) == 298
