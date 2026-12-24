"""Isolated boundary cases. No carrier or external model calls, no customer writes."""
from copy import deepcopy
from datetime import date, timedelta
from pathlib import Path
import json
import pytest
from fastapi.testclient import TestClient

from backend import agent, household, planner
from backend.app import AgentRequest, app
from backend.dialog import interpret

MONTH = (date.today().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
PRODUCTS = planner.read_catalog((Path(__file__).parents[1]/"data/catalog.xlsx").read_bytes())["products"]
HEAD = {"x-agent":"home"}


def card(name="甲", carrier="联通", **bill):
    return dict(id=name, name=name, carrier=carrier, mode="join", phone="",
                bills=[{"month":MONTH,"gb":0,"fee":0,"minutes":0,**bill}])


def price(cards, *lines):
    return planner.plan(cards, list(lines), PRODUCTS)


@pytest.mark.parametrize("text", [
    "妈妈用联通，爸爸用移动，还有老家电信宽带",
    "爸爸移动妈妈联通还有老家电信宽带",
    "老家电信宽带，母亲是联通，父亲用移动",
    "母亲用联通\n老爸移动\n老家有电信宽带",
])
def test_constraints_survive_order_and_punctuation(text):
    r=interpret(text, [], [], MONTH)
    assert r['action']=="change"
    assert {c["name"]:c["carrier"] for c in r["members"]}=={"父亲":"移动","母亲":"联通"}
    assert all(c["intentPending"] for c in r["members"])
    assert r["broadband"] == [dict(name="老家",carrier="电信",action="pending",speed=0)]
    assert not price(r["members"],*r["broadband"])["plans"]
    follow=interpret("继续用，单交30元，500兆", r["members"],r["broadband"],MONTH)
    assert follow["broadband"]==[dict(name="老家",carrier="电信",action="keep",speed=500,billing="independent",oldFee=30)]
    assert r["broadband"][0]["speed"]==0
    assert follow["members"]==r["members"]


def test_separate_keep_number_no_port_and_plan():
    original=[card("父亲","移动"),card("母亲")]
    for text in ["我爸妈不想换号码","我爸妈不换手机号","爸爸号码保留"]:
        r=interpret(text, original, [], MONTH)
        assert r["action"]=="clarify" and r["members"]==original and "运营商" in r["reply"]
    data=interpret("父母的号不转网，原套餐可以调整",original,[],MONTH)
    assert all(m["stayCarrier"] and m["mode"]=="flex" for m in data["members"])
    assert price(data["members"])["plans"][0]["keptIds"]==["父亲"]
    r=interpret("父亲不转网，母亲保留号码但可以转网",original,[],MONTH)
    assert r["members"][1]["keepNumber"] and not r["members"][1].get("stayCarrier")
    assert r["members"][0]["stayCarrier"]
    assert interpret("儿童手表跟爸爸一起交费",original,[],MONTH)["action"]=="clarify"


def test_query_or_partial_mention_cannot_remove_another_address():
    lines=[dict(name="自家",speed=500)]
    r=interpret("自家宽带不动，父母家宽带还要",[], lines,MONTH)
    assert r["unchanged"] and len(r["broadband"])==2 and r["questions"]
    for text in ["父母家宽带能提到千兆吗？","父母家宽带不要了"]:
        assert interpret(text,[],lines,MONTH)["broadband"]==lines
    assert interpret("继续用，500兆",[],[dict(l,action="pending") for l in r["broadband"]],MONTH)["action"]=="clarify"


def test_targeted_lookup_does_not_mutate_or_choose_between_matching_cards():
    data=[card("父亲","移动"),card("母亲")]
    r=interpret("给妈妈查10月账单",data,[],MONTH)
    assert r["action"]=="import" and r["targetId"]=="母亲" and r["targetMonth"].endswith("-10")
    assert r["members"]==data
    assert interpret("给妈妈查账",data+[dict(data[1],id="other")],[],MONTH)["action"]=="clarify"
    assert interpret("给妈妈查移动账单",data,[],MONTH)["action"]=="clarify"


def test_fee_and_two_usage_pools_remain_independent():
    a=card(fee=20,gb=100,gbScope="total",gbPool="流量甲",minutes=8)
    b=card("乙",fee=20,gb=60,gbScope="covered",gbPool="流量甲",minutes=12)
    original=deepcopy([a,b])
    q=price([a,b])
    assert (q["summary"]["gb"],q["summary"]["minutes"],q["summary"]["monthly"])==(100,20,40)
    assert [a,b]==original
    for item in [a,b]:
        item["bills"][0].update(billId="总",minutesPool="语音甲")
    a["bills"][0].update(minutesScope="covered",minutes=None)
    b["bills"][0].update(minutesScope="total")
    q=price([a,b])
    assert q["summary"]["monthly"]==20 and q["summary"]["minutes"]==12
    assert all(len(p["groups"])==1 for p in q["plans"])
    b["bills"][0].update(gb=101)
    assert "超过" in str(price([a,b])["errors"])
    b["bills"][0].update(gb=None)
    b["mode"]="keep"
    a["bills"][0].pop("billId")
    assert not price([a,b])["plans"]


@pytest.mark.parametrize("scope", ["covered","total","unknown"])
def test_unconfirmed_or_unlinked_usage_never_assumed_zero(scope):
    q=price([card(gbScope=scope,gbPool="组")])
    assert q["errors"] and not q["plans"]


def test_original_fee_and_retained_slots():
    keep=dict(name="老家",speed=1000,action="keep",billing="independent",oldFee=30)
    q=price([card(fee=25)],keep)
    p=q["plans"][0]
    assert q["summary"]["monthly"]==55 and q["summary"]["annual"]==660
    assert q["summary"]["history"][0]["fee"]==55
    assert p["keptLines"]==["老家"] and p["keptFee"]==30 and p["groups"][0]["lines"]==[]
    assert p["monthly"]==p["groups"][0]["monthly"]+30
    replacement=price([card(fee=25)],dict(keep,action="replace"))["plans"][0]
    assert replacement["keptFee"]==0 and replacement["groups"][0]["lines"]
    assert price([card()],dict(keep,oldFee=None))["errors"]
    assert price([card()],dict(keep,action="pending"))["errors"]


def test_included_line_requires_matching_bill_and_documented_split():
    line=dict(name="原址",speed=500,action="keep",billing="included",billId="支付")
    c=card(fee=100,billId="支付")
    q=price([c],line)
    assert q["summary"]["monthly"]==100 and not q["plans"] and "拆分" in str(q["warnings"])
    assert price([card()],line)["errors"]
    assert price([c],dict(line,splitFee=20))["plans"][0]["keptFee"]==20
    assert price([c],dict(line,splitFee=0))["plans"][0]["keptFee"]==0


def test_rejection_evidence_includes_period_capacity_and_address():
    q=price([card(gb=191,minutes=1902)],dict(name="原址",speed=2000))
    why=q["plans"][0]["groups"][0]["cheaper"][0]
    assert all(w in why for w in [MONTH,"139","差 1 GB","差 2 分钟","原址"])
    assert price([dict(card(),intentPending=True)])["errors"]


def test_cloud_change_constraints_are_identical_and_local():
    def no_remote(*args):
        raise AssertionError("No remote call for restricted household edits")
    data=AgentRequest(text="父亲不转网，母亲保留号码但可以转网",event="chat",
                      members=[card("父亲","移动"),card("母亲")],broadband=[],month=MONTH,
                      products=PRODUCTS,sample=False,allowMasked=True)
    cloud=agent.run_agent(data,send=no_remote,credential="test")
    assert cloud["members"]==interpret(data.text,data.members,[],MONTH)["members"]
    assert cloud["engine"]=="local"


def test_archive_reopen_rollback_and_no_unapproved_overwrite(tmp_path,monkeypatch):
    monkeypatch.setenv("UNIHOME_PRIVATE",str(tmp_path))
    doc=dict(members=[dict(card(gbScope="unknown"),phone="0001",stayCarrier=True)],
             broadband=[dict(name="自家",action="keep",speed=100,billing="independent",oldFee=10)],
             confirmed=True)
    with TestClient(app) as client:
        response=client.post("/api/household/save",headers=HEAD,json=doc)
        assert response.status_code==200
        saved=response.json()
        assert saved["members"][0]["bills"][0]["gbScope"]=="unknown"
        assert saved["broadband"]==doc["broadband"]
        assert b"oldFee" not in (tmp_path/"usage.sqlite3").read_bytes()
    with TestClient(app) as client:
        assert client.post("/api/household/load",headers=HEAD).json()==saved
        for bad in (dict(doc,confirmed=False),dict(doc,members=doc["members"]*2),
                    dict(doc,members=[dict(doc["members"][0],name="成员2")])):
            assert client.post("/api/household/save",headers=HEAD,json=bad).status_code==422
        protect=household.store.protect
        def fail_readback(blob, decrypt=False):
            if decrypt: raise RuntimeError("test readback failure")
            return protect(blob)
        with monkeypatch.context() as mp:
            mp.setattr(household.store,"protect",fail_readback)
            assert client.post("/api/household/save",headers=HEAD,json=dict(doc,broadband=[])).status_code==422
        assert client.post("/api/household/load",headers=HEAD).json()==saved


def test_tail_collisions_need_individual_review_and_never_unlock_archive():
    a,b=dict(card(),phone="5678"),dict(card("乙"),phone="5678")
    assert price([a,b])["errors"]
    signature="联通/5678/"+"/".join(sorted((a["id"],b["id"])))
    a.update(distinctCards=signature)
    assert price([a,b])["errors"]
    b.update(distinctCards=signature)
    assert price([a,b])["plans"]
    with pytest.raises(ValueError):
        household.Household(members=[a,b],broadband=[],confirmed=True)
    assert price([a,dict(b,id="other")])["errors"]


def test_lookup_at_year_boundary_and_unfinished_month():
    a=card("父亲","移动")
    a["bills"]=[]
    assert interpret("给爸爸查十二月账单",[a],[],"2026-01")["targetMonth"]=="2025-12"
    assert interpret("给爸爸查本月账单",[a],[],"2026-01")["action"]=="clarify"
    assert interpret("爸爸共享总流量20GB",[a],[],MONTH)["action"]=="clarify"
