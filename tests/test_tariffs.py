"""End-to-end local offers. All bills below are synthetic."""
from copy import deepcopy
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app import app
from backend.dialog import interpret
from backend.planner import plan
from backend.tariffs import BASE, METER, PACK, library

BOOK = library("2026-12-24")
PRODUCTS = BOOK["products"]
REGULAR = "26HA300156"
VOICE = "26HA300304"
CLOUD = "26HA300045"


def card(name="A", fee=68, gb=(18, 23, 26), voice=(88, 108, 136), mode="join"):
    return dict(id=name, name=name, carrier="移动", mode=mode, bills=[
        dict(month=f"2026-{i:02d}", fee=fee, gb=g, minutes=m)
        for i, (g, m) in enumerate(zip(gb, voice), 9)
    ])


def select(*codes):
    return [deepcopy(next(p for p in PRODUCTS if p["code"] == code)) for code in codes]


def attach(p, kind="discount", **options):
    return dict(p, terms=dict(target=p["batch"] + "/" + p["id"], kind=kind, **options))


def quote(products=PRODUCTS, members=None, lines=None, **options):
    q = plan(members or [card()], lines or [], products, as_of="2026-12", **options)
    assert not q["errors"], q
    for p in q["plans"]:
        rows = p["costReview"]["months"]
        assert len(rows) == 12 and sum(Decimal(str(r["proposed"])) for r in rows) == Decimal(str(p["annual"]))
        assert rows[-1]["cumulative"] == p["saving"]
    return q


def amounts(q):
    return {p["groups"][0]["product"]["id"]: p["annual"] for p in q["plans"]}


def test_versioned_offers_are_resolved_server_side():
    with TestClient(app) as client:
        cat = client.get("/api/catalog").json()
        assert len(cat["products"]) == 28
        assert len(cat["legacy"]["products"]) == 6
        assert len(set(r["code"] for r in cat["references"])) == 67
        refs = {r["code"]: r for r in cat["references"]}
        assert refs["24HA300055"]["allowanceMB"] == 15 * 1024
        for code, gb in [("25JT305434", 100), ("25JT305435", 200)]:
            assert refs[code]["allowanceMB"] == 0 and refs[code]["directedMB"] == gb * 1024
            assert refs[code]["mode"] == "addon"
        assert not {"24HA300055", "25JT305434", "25JT305435"}.intersection(p["code"] for p in cat["products"])
        assert sum(p["mode"] == "cloud" for p in cat["products"]) == 9
        assert len(library("2030-01-01")["products"]) == 0
        rows = [dict(code=p["code"], id=p["id"], batch=p["batch"], fee=1, gb=99999) for p in cat["products"]]
        def submit(rows):
            response = client.post("/api/plan", headers={"x-agent": "home"},
                json=dict(sample=True, members=[card()], broadband=[], products=rows))
            assert response.status_code == 200
            return response.json()
        q = submit(rows)
        assert q["totalPlans"] == 19
        assert amounts(q)[REGULAR] == amounts(q)[VOICE] == 588
        assert amounts(q)[METER] == 536.8
        assert "26HA300155" not in amounts(q)
        for wrong in (dict(batch="zz-stale"), dict(code=PACK,id=PACK), dict(id=VOICE)):
            invalid = submit([{**rows[0], **wrong}])
            assert invalid["errors"] and not invalid["plans"]
        excel = cat["legacy"]["products"]
        excel[2] = attach(excel[2], cut=1000, months=6)
        result = amounts(submit(excel))
        assert len(result) == 6
        assert result[excel[2]["id"]] == 139 * 12 - 60
        assert result[excel[0]["id"]] == 139 * 12


def test_offer_identity_beats_equal_price_and_start_month_is_explicit():
    a, b = select(REGULAR, VOICE)
    t = attach(b, start=2, months=6, cut=1000)
    q = quote([a, t])
    assert amounts(q) == {REGULAR:588, VOICE:528}
    assert [m["proposed"] for m in q["plans"][0]["costReview"]["months"]] == [49] + [39]*6 + [49]*5
    assert q["plans"][0]["groups"][0]["product"]["code"] == VOICE
    for bad in (dict(a,terms=t["terms"]), attach(a,cut=4901,months=1), attach(a,"waiver"),
                attach(a,"pack",activity=PACK), attach(a,cut=1,months=0)):
        fail = plan([card()], [], [bad], as_of="2026-12")
        assert fail["errors"] and not fail["plans"]


def test_numbered_dialog_and_ambiguous_tier():
    c = [card()]
    q = interpret("49元档前六个月每月优惠10元", c, [], "2026-11")
    unbound = quote(select(REGULAR, VOICE),q["members"])
    assert set(amounts(unbound).values()) == {588}
    assert any("未匹配唯一产品" in w for w in unbound["warnings"])
    a = interpret(f"编号{VOICE}前六个月每月优惠10元",c,[],"2026-11")
    assert a["action"] == "change"
    b = interpret(f"编号{REGULAR}前两个月每月优惠5元",a["members"],[],"2026-11")
    assert amounts(quote(select(REGULAR, VOICE), b["members"])) == {REGULAR:578, VOICE:528}
    clear = interpret(f"清除编号{VOICE}优惠", b["members"], [], "2026-11")
    assert amounts(quote(select(REGULAR, VOICE), clear["members"])) == {REGULAR:578, VOICE:588}
    assert interpret(f"编号{VOICE}39元档前1个月每月优惠1元",c,[],"2026-11")["action"] != "change"
    t = attach(select(VOICE)[0], cut=1000, months=1)
    assert plan(a["members"], [], [t], as_of="2026-12")["errors"]


def test_pack_and_capacity_boundaries():
    base = select(BASE)[0]
    pack = attach(base, "pack", activity=PACK)
    def result(gb,m=30,p=pack):
        return amounts(quote([p], [card(gb=[gb],voice=[m])]))
    assert result(0.195) == {BASE:96, BASE+"+"+PACK:156}
    assert result(0.196) == {BASE+"+"+PACK:156}
    assert result(5,31) == result(10.196) == result(5,30,base) == {}


@pytest.mark.parametrize("gb,monthly", [(20,39), (28,39.6), (50,66), (51,67)])
def test_usage_replay(gb,monthly):
    q=quote(select(METER), [card(gb=[gb],voice=[0])])
    assert q["plans"][0]["monthly"] == monthly
    assert not quote(select(METER),[card(),card("B")],route="split")["plans"][0]["keptIds"]


def test_household_waiver_setup_and_portions():
    members=[card("A",79,[40,48,35],[360,390,330]),card("B",59,[34,24,42],[290,230,310]),
             card("C",29,[16,20,13],[100,110,90])]
    lines=[dict(name="自家",action="replace",speed=1000,billing="independent",oldFee=30)]
    p=select(CLOUD)[0]
    for option, cost in [(p,1768),(attach(p,"waiver",start=1),1648),(attach(p,"waiver",start=2),1658)]:
        q=quote([option],members,lines)
        assert q["summary"]["gb"] == 92 and q["summary"]["annual"] == 2364
        assert q["plans"][0]["annual"] == cost
        assert q["plans"][0]["costReview"]["oneTime"] == 100
    members[2]["mode"]="keep"
    assert quote([p],members,lines)["plans"][0]["annual"] == 1996
    lines[0]["advisory"]=[dict(kind="install",place="自家",source="营业厅反馈",value=5000,recorded="2026-11-01")]
    assert quote([p],members,lines)["plans"][0]["annual"] == 1946


def test_full_product_cross_join_and_untruncated_pages():
    users=[card(),card("B")]
    ids=[REGULAR, VOICE, "26HA300157"]
    q=quote(select(*ids),users)
    assert q["totalPlans"] == 6
    assert [g["product"]["code"] for g in q["plans"][-1]["groups"]] == [ids[-1],ids[-1]]
    first=quote(PRODUCTS,users,route="split")
    assert first["matchedPlans"] > first["pageSize"]
    second=quote(PRODUCTS,users,page=2,route="split")
    assert not {p["planId"] for p in first["plans"]}.intersection(p["planId"] for p in second["plans"])
    assert first["plans"][-1]["annual"] <= second["plans"][0]["annual"]
    assert second["plans"][0]["order"] == first["pageSize"] + 1
    assert all(p["route"]=="split" for p in second["plans"])
    assert quote(select("26HA300043"),users)["plans"][0]["monthly"] == 158
    light = [card(gb=[20]),card("B",gb=[20])]
    assert quote(select("26HA300043"),light)["plans"][0]["monthly"] == 89
