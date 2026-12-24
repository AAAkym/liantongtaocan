"""Synthetic requests only. The public origin is explicit and has no archive."""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import app as desk

URL = "https://demo.example.test"
HEADERS = {"origin": URL, "sec-fetch-site": "same-origin", "x-agent": "home"}


@pytest.fixture
def public(monkeypatch):
    monkeypatch.setattr(desk, "PUBLIC_ORIGIN", URL)
    with TestClient(desk.app, base_url=URL, headers=HEADERS) as client:
        yield client


def test_public_trial(public, monkeypatch):
    def should_not_read():
        pytest.fail("A remote request touched the local key store")

    monkeypatch.setattr(desk.private_store, "key_configured", should_not_read)
    config = public.get("/api/config").json()
    assert config["publicDemo"] and not config["configured"] and not config["mobileTLS"]
    catalog = public.get("/api/catalog").json()
    assert catalog["products"] and len(catalog["legacy"]["products"]) == 6
    quote = public.post("/api/plan", json={
        "sample": True, "broadband": [], "products": catalog["legacy"]["products"],
        "members": [{"id": "1", "name": "本人", "mode": "join", "carrier": "移动",
                     "bills": [{"month": "2026-11", "gb": 10, "fee": 99, "minutes": 60}]}],
    })
    assert quote.json()["plans"][0]["monthly"] == 139
    assert quote.headers["cache-control"] == "no-store"
    assert public.post("/api/dialog", json={
        "text": "本人移动，139元，130GB，450分钟", "month": "2026-11",
        "members": [], "broadband": [],
    }).json()["action"] == "change"
    assert public.post("/api/bill-text", json={"text": "账单月份2026年11月 本期通信费58元"}).json()["fee"] == 58
    sheet = Path(desk.ROOT, "data", "catalog.xlsx").read_bytes()
    assert public.post("/api/catalog", files={"file": ("example.xlsx", sheet)}).json()["rows"] == 6


@pytest.mark.parametrize("path", [
    "agent", "archive", "household/load", "household/save", "household/delete",
    "phone/open", "phone/poll", "future",
])
def test_public_denies_private_and_unlisted_routes(public, path):
    assert public.post("/api/" + path, json={}).status_code == 403
    assert public.get("/api/" + path).status_code == 403


def test_only_the_opted_in_origin_can_use_demo(public, monkeypatch):
    for headers in [
        {"host": "demo.example.test.invalid"}, {"origin": "https://other.example.test"},
        {"sec-fetch-site": "cross-site"}, {"x-agent": "bad"},
    ]:
        assert public.post("/api/dialog", headers=headers, json={}).status_code == 403
    with TestClient(desk.app, base_url=URL) as no_origin:
        assert no_origin.get("/api/catalog").status_code == 200
        assert no_origin.post("/api/plan", headers={"x-agent": "home"}, json={}).status_code == 403
    monkeypatch.setattr(desk, "PUBLIC_ORIGIN", "")
    assert public.get("/api/catalog").status_code == 403


def test_proxy_cannot_acquire_loopback_privileges(public):
    with TestClient(desk.app, base_url="http://127.0.0.1:8766") as client:
        for header in ("forwarded", "x-forwarded-host", "x-forwarded-for", "x-real-ip", "via"):
            assert client.post("/api/archive", headers={header: "localhost", "x-agent": "home"},
                               json={}).status_code == 403


@pytest.mark.parametrize("value", ["", "http://demo.example.test", "https://*.example.test",
                                   "https://demo.example.test/part", "https://user@example.test"])
def test_reject_unsafe_configuration(monkeypatch, value):
    monkeypatch.setenv("UNIHOME_PUBLIC_ORIGIN", value)
    assert desk.configured_origin() == ""
