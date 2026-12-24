"""Exercise the local API with real multipart inputs. No OCR or pricing mocks."""
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from backend.app import app


ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "data" / "catalog.xlsx"
SAMPLES = ROOT / "public" / "samples"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
LOCAL = {"x-agent": "home"}


@pytest.fixture
def client():
    with TestClient(app) as session:
        yield session


def post(client, path, **kwargs):
    response = client.post("/api/" + path, headers=LOCAL, **kwargs)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    return response.json()


def workbook_bytes(workbook):
    content = BytesIO()
    workbook.save(content)
    workbook.close()
    return content.getvalue()


def upload_catalog(client, data):
    return post(client, "catalog", files={"file": ("套餐库导入模板(1).xlsx", data, XLSX)})


def price(client, state, products):
    result = post(client, "plan", json={**state, "products": products, "sample": True})
    assert result["errors"] == []
    return result


def confirm_change(client, state, message):
    response = post(client, "dialog", json={**state, "text": message, "month": "2026-11"})
    assert response["action"] == "change", response["reply"]
    return {field: response[field] for field in ("members", "broadband")}


def test_uploaded_images_to_workbook_to_two_requotes(client):
    # Follow the browser contract: one PNG per request. No expected numeric
    # value below is copied into the request that prices the household.
    expected = [
        ("01-self", "本人", "移动", 139, 130, 450, "join"),
        ("02-partner", "爱人", "电信", 99, 70, 480, "join"),
        ("03-father", "父亲", "联通", 49, 20, 260, "flex"),
        ("04-mother", "母亲", "广电", 89, 25, 210, "flex"),
        ("05-watch", "儿童手表", "移动", 10, 1, 25, "keep"),
    ]
    members = []
    for key, name, carrier, fee, gb, minutes, mode in expected:
        image = (SAMPLES / (key + ".png")).read_bytes()
        row = post(client, "recognize", files={"file": ("账单.png", image, "image/png")})
        assert (row["name"], row["carrier"], row["month"]) == (name, carrier, "2026-11")
        assert (row["fee"], row["gb"], row["minutes"]) == (fee, gb, minutes)
        assert row["text"]
        members.append({
            "id": key, "name": row["name"], "carrier": row["carrier"],
            "phone": row.get("phone"), "mode": mode,
            "bills": [{k: row[k] for k in ("month", "fee", "gb", "minutes")}],
        })
    state = {
        "members": members,
        "broadband": [
            {"name": "自家", "speed": 1000},
            {"name": "父母家", "speed": 500},
            {"name": "出租房", "speed": 300},
        ],
    }
    # Billing must work even before a local product list has been provided.
    empty = price(client, state, [])
    assert empty["plans"] == []
    summary = empty["summary"]
    assert (summary["monthly"], summary["gb"], summary["minutes"]) == (386, 246, 1425)
    assert summary["months"] == ["2026-11"]

    upload = upload_catalog(client, CATALOG.read_bytes())
    assert not upload["errors"] and len(upload["products"]) == upload["rows"] == 6
    products = upload["products"]
    assert [product["row"] for product in products] == list(range(2, 8))
    assert all(len(product["raw"]) == 9 for product in products)
    initial = price(client, state, products)
    assert initial["summary"] == summary
    first = initial["plans"][0]
    assert (first["monthly"], first["annual"], first["saving"]) == (298, 3576, 1056)
    assert first["keptNames"] == ["儿童手表"]
    assert [(g["gb"], g["minutes"], g["monthly"]) for g in first["groups"]] == [
        (150, 710, 149), (95, 690, 139),
    ]
    assert all(g["product"]["batch"] == upload["batch"] for g in first["groups"])
    assert sorted(line["name"] for g in first["groups"] for line in g["lines"]) == sorted(
        address["name"] for address in state["broadband"]
    )

    locked = confirm_change(client, state, "爸妈别转了")
    assert [card["mode"] for card in locked["members"]] == ["join", "join", "keep", "keep", "keep"]
    second = price(client, locked, products)
    assert second["summary"] == summary
    assert second["plans"][0]["monthly"] == 436
    assert second["plans"][0]["annual"] == 5232
    assert second["plans"][0]["saving"] == -600
    assert all(plan["monthly"] != 327 for plan in second["plans"])

    smaller = confirm_change(client, locked, "出租房不用装宽带")
    assert smaller["broadband"] == state["broadband"][:2]
    assert smaller["members"] == locked["members"]
    third = price(client, smaller, products)
    assert third["summary"] == summary
    assert third["plans"][0]["monthly"] == 327
    assert third["plans"][0]["annual"] == 3924
    assert third["plans"][0]["groups"][0]["product"]["fee"] == 169

    # Reprice a changed workbook in memory and check the server has neither
    # hard-coded the offer nor persisted this consultation's import.
    changed = load_workbook(CATALOG)
    for row in (5, 6):
        changed["套餐库"][f"H{row}"] = "18元/月,1000M"
    revised = upload_catalog(client, workbook_bytes(changed))
    assert revised["batch"] != upload["batch"]
    assert price(client, smaller, revised["products"])["plans"][0]["monthly"] == 335
    assert client.get("/api/catalog").json()["batch"] == upload["batch"]
    assert price(client, state, products) == initial


@pytest.mark.parametrize("headers", [
    {},
    {"x-agent": "unknown"},
    {**LOCAL, "sec-fetch-site": "cross-site"},
    {**LOCAL, "host": "example.invalid"},
])
def test_reject_requests_outside_workspace(client, headers):
    response = client.post("/api/plan", headers=headers, json={
        "members": [], "broadband": [], "products": [],
    })
    assert response.status_code == 403


def test_invalid_workbook_and_headers_cannot_replace_default_catalog(client):
    before = client.get("/api/catalog").json()
    malformed = client.post("/api/catalog", headers=LOCAL,
                            files={"file": ("template.xlsx", b"not an Excel file", XLSX)})
    assert malformed.status_code == 422
    wrong = Workbook()
    wrong.active.title = "套餐库"
    wrong.active.append(["套餐名称", "套餐名称", "月费"])
    wrong.active.append(["测试套餐", "不应通过", 99])
    rejected = upload_catalog(client, workbook_bytes(wrong))
    assert rejected["products"] == []
    assert any("重复" in e for e in rejected["errors"])
    assert any("缺少" in e for e in rejected["errors"])
    assert client.get("/api/catalog").json()["products"] == before["products"]


def test_non_image_even_with_png_filename_is_rejected(client):
    response = client.post("/api/recognize", headers=LOCAL,
                           files={"file": ("bill.png", CATALOG.read_bytes(), "image/png")})
    assert response.status_code == 422
    assert "PNG" in response.json()["detail"]
