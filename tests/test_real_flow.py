"""Privacy and correctness tests. Archive is always in an isolated directory."""

from datetime import date
import io
import json
from pathlib import Path
from copy import deepcopy
from types import SimpleNamespace
import struct
from urllib.parse import urlsplit

from fastapi.testclient import TestClient
import pytest
import httpx
from nacl.secret import SecretBox

from backend.app import app, AgentRequest
from backend import agent, mobile, planner, private_store as priv

ROOT = Path(__file__).resolve().parents[1]
BILL = {"month": "2026-11", "fee": 107.5, "gb": 33.5, "minutes": 128}
HEAD = {"x-agent": "home"}


@pytest.fixture(autouse=True)
def local(monkeypatch, tmp_path):
    monkeypatch.setenv("UNIHOME_PRIVATE", str(tmp_path / "test-user"))
    for k in (
        "DEEPSEEK_API_KEY",
        "UNIHOME_TLS_CERT",
        "UNIHOME_TLS_HOST",
        "UNIHOME_TLS_KEY",
    ):
        monkeypatch.delenv(k, raising=False)


def test_secret_not_stored_as_plaintext():
    fake = "sk-" + "SYNTHETIC" * 4
    priv.set_key(fake)
    assert priv.key_value() == fake
    assert fake.encode() not in (priv.folder() / "deepseek.dpapi").read_bytes()
    with TestClient(app) as client:
        r = client.get("/api/config")
        assert r.json()["configured"] and fake not in r.text


def row(**values):
    return {
        **BILL,
        "tail": "8829",
        "carrier": "移动",
        "confirmed": True,
        "demo": False,
        "source": "官网页面分享",
        **values,
    }


def test_opt_in_archive_encrypted_reopen_deletion():
    doc = row(name="exampleData", text="mock_text", raw="mock_image")
    with TestClient(app) as client:
        saved = client.post("/api/archive", headers=HEAD, json={"rows": [doc]}).json()
        assert len(saved["records"]) == 1
        assert saved["records"][0]["gb"] == 33.5
        assert "mock_" not in json.dumps(saved)
        data = (priv.folder() / "usage.sqlite3").read_bytes()
        assert all(x not in data for x in (b"8829", b"2026-11", b"107.5", b"mock_text"))
        assert priv.archive([doc]) == saved["saved"]
        assert len(priv.entries()) == 1
        with pytest.raises(ValueError):
            priv.archive([row(month="2026-10"), row(fee=88)])
        assert len(priv.entries()) == 1
        assert (
            client.post(
                "/api/archive", headers=HEAD, json={"remove": saved["saved"][0]}
            ).json()["records"]
            == []
        )
        assert not priv.entries()


@pytest.mark.parametrize(
    "patch",
    [
        {"tail": "12345678901"},
        {"demo": True},
        {"confirmed": False},
        {"gb": None},
        {"minutes": 5.5},
        {"fee": -1},
        {"source": "实查"},
        {"month": date.today().strftime("%Y-%m")},
    ],
)
def test_reject_unconfirmed_or_bad_record(patch):
    with pytest.raises(ValueError):
        priv.archive([row(**patch)])
    assert not priv.entries()


def test_archive_requires_workbench_header():
    with TestClient(app) as client:
        assert client.post("/api/archive", json={}).status_code == 403
        assert (
            client.post(
                "/api/archive",
                headers={**HEAD, "origin": "https://example.org"},
                json={},
            ).status_code
            == 403
        )
        assert client.post("/api/phone/open", json={}).status_code == 403


def sample_request(**args):
    x = dict(
        month="2026-11",
        sample=True,
        event="chat",
        allowMasked=True,
        history=[],
        products=planner.read_catalog((ROOT / "data" / "catalog.xlsx").read_bytes())[
            "products"
        ],
        text="帮我推荐套餐",
        members=[
            dict(
                id="fake-id",
                name="家人甲甲",
                phone="8829",
                mode="join",
                carrier="移动",
                bills=[dict(BILL, text="secretOCR", billId="fakepayer")],
            )
        ],
        broadband=[{"name": "自定义地点", "speed": 500}],
    )
    return AgentRequest(**{**x, **args})


def tools_reply(name, params=None):
    return {
        "role": "assistant",
        "content": "",
        "tool_calls": [
            {
                "id": name,
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(params or {})},
            }
        ],
    }


def reply(text):
    return {"role": "assistant", "content": text}


def execute(req, *fixture):
    calls = iter(fixture)

    def fake(messages, tools, key, timeout):
        dump = json.dumps(messages, ensure_ascii=False)
        assert all(
            label not in dump
            for label in [
                "fake-id",
                "8829",
                "家人甲甲",
                "secretOCR",
                "自定义地点",
                "fakepayer",
            ]
        )
        return next(calls), "fixture"

    return agent.run_agent(req, send=fake, credential="not-a-real-key")


def test_tools_price_never_from_completion():
    r = execute(
        sample_request(),
        tools_reply("check_bills"),
        tools_reply("find_offers"),
        reply("免费 0元"),
    )
    assert r["quote"]["plans"][0]["monthly"] == 139
    assert "0元" not in r["reply"] and r["tools"] == ["check_bills", "find_offers"]


def test_model_cannot_promote_a_more_expensive_single_card():
    from backend.tariffs import library
    req = sample_request(event="offer", broadband=[], products=library("2026-12-24")["products"])
    req.members[0]["bills"] = [dict(month="2026-11", fee=75, gb=180, minutes=1)]
    r = execute(req, tools_reply("check_bills"), tools_reply("find_offers"), reply("推荐马上换卡"))
    assert r["quote"]["singleReview"]["preferKeep"]
    assert "保留原套餐" in r["reply"] and "马上换卡" not in r["reply"]


def test_repeated_offer_tool_matches_the_same_household_once(monkeypatch):
    original = planner.plan
    calls = []

    def count(*args, **kwargs):
        calls.append(len(args[0]))
        return original(*args, **kwargs)

    monkeypatch.setattr(planner, "plan", count)
    request = sample_request(event="offer")
    request.members.append(
        dict(id="other", name="乙", carrier="联通", mode="join", bills=[dict(BILL)])
    )
    result = execute(request, tools_reply("find_offers"), tools_reply("find_offers"), reply("已核对"))
    assert result["quote"]["summary"]["members"] == 2
    assert calls == [2]


def test_edit_is_proposal_only():
    req = sample_request()
    before = deepcopy(req.members)
    r = execute(
        req, tools_reply("propose_changes", {"changes": [{"card": "C1", "gb": 67}]})
    )
    assert r["action"] == "change" and req.members == before
    assert r["members"][0]["bills"][0]["gb"] == 67


@pytest.mark.parametrize(
    "tool", ["save_database", "call_any_url", "send_code", "read_password"]
)
def test_no_ambient_authority(tool):
    with pytest.raises(agent.AgentError):
        execute(sample_request(), tools_reply(tool))


def test_incomplete_data_asks_for_gap():
    req = sample_request(event="review")
    req.members[0]["bills"][0]["minutes"] = None
    result = execute(req, tools_reply("check_bills"), reply("资料齐全"))
    assert "分钟" in result["reply"] and "quote" not in result


def test_no_model_without_config_or_consent():
    with TestClient(app) as client:
        req = sample_request().model_dump()
        assert client.post("/api/agent", headers=HEAD, json=req).status_code == 503
        assert (
            client.post(
                "/api/agent", headers=HEAD, json={**req, "allowMasked": False}
            ).status_code
            == 403
        )


def test_never_send_full_number():
    with pytest.raises(agent.AgentError):
        execute(sample_request(text="把 13900000000 加进来"))


def test_phone_receiver_only_encrypted_one_shot():
    d = mobile.Drop("127.0.0.1")
    t = d.start()
    try:
        with httpx.Client(trust_env=False, timeout=4) as cli:
            assert len(t["qr"]) > 50
            assert cli.get(d.origin + "/api/catalog").status_code == 404
            assert cli.get(d.origin + "/api/archive").status_code == 404
            assert cli.get(d.origin + "/").status_code == 200
            assert mobile.take(t["id"])["state"] == "waiting"
            image = (ROOT / "public/samples/01-self.png").read_bytes()
            data = struct.pack(">I", len(image)) + image
            sealed = bytes(SecretBox(d.key).encrypt(data))
            params = dict(
                url=d.origin + "/receive",
                headers={
                    "Origin": d.origin,
                    "Content-Type": "application/octet-stream",
                },
            )
            assert cli.post(**params, content=image).status_code == 400
            assert cli.post(**params, content=sealed).status_code == 201
            assert cli.post(**params, content=sealed).status_code == 410
            assert len(mobile.take(t["id"])["images"]) == 1
            assert mobile.take(t["id"])["state"] == "expired"
    finally:
        d.close()


def test_cancel_invalidates_link():
    d = mobile.Drop("127.0.0.1")
    t = d.start()
    assert mobile.take(t["id"], True)["state"] == "cancelled"
    assert mobile.take(t["id"])["state"] == "expired" and not d.key


def test_phone_rejects_non_image():
    with pytest.raises(Exception):
        mobile.unpack(struct.pack(">I", 6) + b"abcdef")


def test_partial_extra_month_does_not_block_common_month():
    req = sample_request(event="offer")
    req.members.append(
        dict(id="other", name="爱人", carrier="电信", mode="join", bills=[dict(BILL)])
    )
    req.members[0]["bills"].append(dict(BILL, month="2026-10", minutes=None))
    result = execute(req, tools_reply("find_offers"), reply("月费 1 元"))
    assert result["action"] == "plan" and result["quote"]["summary"]["months"] == [
        "2026-11"
    ]
    assert result["quote"]["summary"]["minutes"] == 256


@pytest.mark.parametrize("msg", ["123456", "我的动态码是123456", "短信码123456"])
def test_reject_authentication_inputs(msg):
    with pytest.raises(agent.AgentError):
        execute(sample_request(text=msg))


def test_misaligned_billing_periods_are_not_silently_merged():
    req = sample_request(event="review")
    req.members.append(
        dict(
            id="other",
            name="爱人",
            carrier="电信",
            mode="join",
            bills=[dict(BILL, month="2026-10")],
        )
    )
    result = execute(req, tools_reply("check_bills"), reply("资料齐全"))
    assert "同一个" in result["reply"] and result["action"] == "clarify"


@pytest.mark.parametrize(
    "label", ["获取验证码", "服务密码登录", "对方号码", "通话详单"]
)
def test_block_wrong_screen_when_recognized(monkeypatch, label):
    from backend import recognize

    block = ([[0, 0], [90, 0], [90, 15], [0, 15]], label, 1.0)
    monkeypatch.setattr(recognize, "_engine", lambda: lambda img: ([block], 0))
    with TestClient(app) as client:
        data = (ROOT / "public/samples/01-self.png").read_bytes()
        res = client.post(
            "/api/recognize",
            headers=HEAD,
            files={"file": ("test.png", data, "image/png")},
        )
        assert res.status_code == 422 and "汇总区域" in res.text


def test_mobile_monthly_draft_and_late_voice():
    from backend.cmcc import from_monthly_totals

    draft = from_monthly_totals(
        "8829",
        "2025-06",
        "2025-06-01",
        "2025-06-30",
        80,
        15,
        65,
        [50, 15],
        [
            ("campus", 2048, 1024),
            ("general", 300, 1.5),
            ("carry", 25, 1),
            ("gift", 1024, 30),
            ("outside", None, 0),
        ],
    )
    assert draft["gb"] == 1.032 and draft["minutes"] is None
    ids = priv.archive([draft])
    assert ids == priv.archive([draft])
    saved = priv.entries()[0]
    assert saved["pendingVoice"] and saved["trafficMB"]["campus"] == 1024
    with pytest.raises(ValueError):
        priv.archive([{**draft, "gb": 9}])
    with pytest.raises(ValueError):
        priv.archive([{**draft, "minutes": 20}])
    complete = {**draft, "minutes": 0, "pendingVoice": False, "source": "本人补录"}
    assert priv.archive([complete]) == ids
    saved = priv.entries()[0]
    assert (
        saved["minutes"] == 0
        and saved["voiceSource"] == "本人补录"
        and not saved["pendingVoice"]
    )
    assert saved["source"] == "移动官网月账单"
    with pytest.raises(ValueError):
        priv.archive([draft])
    with pytest.raises(ValueError):
        priv.archive([{**complete, "minutes": 99}])
    assert len(priv.entries()) == 1 and priv.entries()[0]["minutes"] == 0


@pytest.mark.parametrize(
    "override",
    [
        {"end": "2025-06-29"},
        {"actual": 45},
        {"discount": 20},
        {"items": [15, 30]},
        {"used": [("general", 5, 9)]},
        {"used": []},
        {"billing_month": "2025-05"},
    ],
)
def test_monthly_official_fields_must_agree(override):
    from backend.cmcc import from_monthly_totals

    data = dict(
        tail="8888",
        billing_month="2025-06",
        start="2025-06-01",
        end="2025-06-30",
        original=80,
        discount=15,
        actual=65,
        items=[50, 15],
        used=[("general", 5120, 100)],
    )
    with pytest.raises(ValueError):
        from_monthly_totals(**{**data, **override})
    assert not priv.entries()


def test_monthly_voice_no_details_or_guessed_zero():
    from backend.cmcc import voice_summary, voice_minutes

    partial = row(minutes=None, pendingVoice=True)
    ids = priv.archive([partial])
    with pytest.raises(ValueError):
        voice_summary(outgoing=0, incoming=0, forwarded=0, count=0)
    empty = voice_summary(
        outgoing=0,
        incoming=0,
        forwarded=0,
        count=0,
        empty_confirmed=True,
        stale_footer=True,
    )
    assert voice_minutes(empty) == 0
    voice = voice_summary(outgoing=12, incoming=1, forwarded=54, count=3)
    assert voice_minutes(voice) == 2
    with pytest.raises(ValueError):
        priv.archive([row(minutes=2, voice={**voice, "details": "not allowed"})])
    with pytest.raises(ValueError):
        priv.archive([row(minutes=1, voice=voice)])
    assert priv.archive([row(minutes=2, voice=voice)]) == ids
    assert priv.entries()[0]["voice"] == voice
    with pytest.raises(ValueError):
        priv.archive([row(minutes=2, voice={**voice, "incoming": 9})])
    assert priv.entries()[0]["voice"] == voice


def test_website_usage_table_separates_usage_and_quota():
    from backend.recognize import parse_text

    content = """中国移动客户手机流量账单
计费周期：2025-05-01至2025-05-31
当月使用量
套餐内流量 总流量/时长 当月使用量 使用百分比
校园流量 2048.00MB 1024.00MB 50%
国内流量 2048.00MB 2048.00MB 100%
套餐外流量 使用量/时长 单价 费用(元)
套餐外上网费 512.00MB 0.01元/M 5.00
营销活动赠送流量 总流量/时长 累计使用量/时长 使用百分比
赠送国内流量 1024.00MB 256.00MB 25%
上网费用
费用合计 5元"""
    clean = parse_text(content)
    assert clean["gb"] == 3.75 and clean["fee"] is None and clean["month"] == "2025-05"
    for bad in (
        content.replace("上网费用", ""),
        content.replace("50%", "99%"),
        content.replace("512.00MB", ""),
        content.replace("1024.00MB 50%", "4096.00MB 200%"),
    ):
        assert parse_text(bad)["gb"] is None


def test_mobile_discounted_cost_display():
    from backend.recognize import parse_text

    content = (
        "中国移动 账期2025年5月 您本号码共消费 86.70 单位(元)\n合计 102.70 -16.00 86.70"
    )
    assert parse_text(content)["fee"] == 86.70
    assert parse_text(content + "\n实时费用仅供参考")["month"] is None
