"""Regression checks using the customer-supplied workbook and independent bills."""
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from random import Random

import pytest
from openpyxl import load_workbook

from backend.planner import plan, read_catalog


BOOK = (Path(__file__).parents[1] / "data" / "catalog.xlsx").read_bytes()
PRODUCTS = read_catalog(BOOK)["products"]
MONTHS = ["2026-09", "2026-10", "2026-11"]
LINES = [
    {"name": "自家", "speed": 1000},
    {"name": "父母家", "speed": 500},
    {"name": "出租房", "speed": 300},
]


def quote(cards, lines=LINES, products=PRODUCTS):
    return plan(cards, lines, products, as_of="2026-12")


def household():
    family = [
        ("本人", "移动", "join", 139, [90, 110, 130], [410, 500, 450]),
        ("爱人", "电信", "join", 99, [80, 65, 70], [370, 400, 480]),
        ("父亲", "联通", "flex", 49, [20, 25, 20], [280, 230, 260]),
        ("母亲", "广电", "flex", 89, [20, 20, 25], [180, 220, 210]),
        ("手表", "移动", "keep", 10, [1, 2, 1], [20, 30, 25]),
    ]
    return [
        dict(name=name, carrier=carrier, mode=mode, id=f"card-{i}", bills=[
            dict(month=m, fee=fee, gb=vol, minutes=voice)
            for m, vol, voice in zip(MONTHS, gb, minutes)
        ]) for i, (name, carrier, mode, fee, gb, minutes) in enumerate(family)
    ]


def edited_book(edit):
    wb = load_workbook(BytesIO(BOOK))
    edit(wb["套餐库"])
    data = BytesIO()
    wb.save(data)
    wb.close()
    return read_catalog(data.getvalue())


def change(**cells):
    def edit(ws):
        for address, value in cells.items():
            ws[address] = value
    return edited_book(edit)


def test_original_nine_columns_and_six_rows():
    output = read_catalog(BOOK)
    assert output["sheet"] == "套餐库"
    assert output["errors"] == [] and output["duplicates"] == 0
    assert len(output["products"]) == output["rows"] == 6
    original = load_workbook(BytesIO(BOOK), read_only=True)
    header, *rows = original["套餐库"].values
    assert [product["raw"] for product in PRODUCTS] == [dict(zip(header, row)) for row in rows]
    assert len({product["id"] for product in PRODUCTS}) == 6
    assert [p["row"] for p in PRODUCTS] == [2, 3, 4, 5, 6, 7]
    assert [p["fee"] for p in PRODUCTS] == [139, 139, 139, 169, 169, 139]
    assert PRODUCTS[3]["speed"] == 2000 and PRODUCTS[3]["secondSpeed"] == 1000
    assert PRODUCTS[3]["secondFee"] == 10
    original.close()


def test_column_order_extra_missing_duplicate():
    def reorder(sheet):
        for row in range(1, 8):
            a, b = sheet[f"D{row}"], sheet[f"E{row}"]
            a.value, b.value = b.value, a.value
        sheet["J1"] = "备注补充"
    valid = edited_book(reorder)
    assert valid["warnings"] and valid["products"][2]["raw"] == PRODUCTS[2]["raw"]
    for source in (change(C1=None), change(E1="语音"), read_catalog(b"invalid")):
        assert not source["products"] and source["errors"]
    assert "重复列名" in str(change(E1="语音")["errors"])
    assert "缺少工作表" in str(edited_book(lambda s: setattr(s, "title", "改名"))["errors"])


def test_bad_rows_dont_corrupt_other_entries_and_formulas_never_executed():
    result = change(B3=1.5, C5=-1)
    assert [p["row"] for p in result["products"]] == [2, 4, 6, 7]
    assert "副卡数" in result["errors"][0] and "月费" in result["errors"][1]
    assert "公式" in str(change(C4="=100+39")["errors"])
    assert "冲突" in str(change(F5=1)["errors"])
    assert change(C5=0)["products"][3]["fee"] == 0
    assert len(change(C5=None)["products"]) == 5


def test_same_fee_distinct_products_and_same_name_conflict():
    result = change(A3=PRODUCTS[0]["name"])
    assert result["duplicates"] == 1 and len(result["products"]) == 5
    result = change(A3=PRODUCTS[0]["name"], C3=129)
    assert "同名" in str(result["errors"]) and len(result["products"]) == 4
    assert all(product["name"] != PRODUCTS[0]["name"] for product in result["products"])


def test_original_prd_three_months_three_addresses():
    cards = household()
    result = quote(cards)
    assert not result["errors"]
    s = result["summary"]
    assert (s["monthly"], s["annual"], s["gb"], s["minutes"]) == (386, 4632, 246, 1425)
    assert [(r["gb"], r["minutes"]) for r in s["history"]] == [(211, 1260), (222, 1380), (246, 1425)]
    assert "5 GB" in str(result["warnings"]) and "1 条宽带" in str(result["warnings"])
    p = result["plans"][0]
    assert (p["monthly"], p["annual"], p["saving"]) == (298, 3576, 1056)
    assert p["keptFee"] == 10 and p["keptNames"] == ["手表"]
    a, b = p["groups"]
    assert (a["names"], a["gb"], a["minutes"], a["monthly"]) == (["本人", "父亲"], 150, 730, 149)
    assert (b["names"], b["gb"], b["minutes"], b["monthly"]) == (["爱人", "母亲"], 100, 690, 139)
    assert [line["name"] for line in a["lines"]] == ["自家", "出租房"]
    assert [line["fee"] for line in a["lines"]] == [0, 10]
    assert len(a["alternatives"]) == 3
    assert "副卡费" in str(result["assumptions"])


def test_parents_lock_two_lines_vs_three_and_reversible_conditions():
    cards = household()
    before = quote(cards)
    for i in (2, 3):
        cards[i]["mode"] = "keep"
    three_lines = quote(cards)
    assert three_lines["plans"][0]["monthly"] == 436
    assert "327 元/月" in str(three_lines["warnings"])
    assert "未覆盖出租房" in str(three_lines["warnings"])
    assert quote(cards, LINES[:2])["plans"][0]["monthly"] == 327
    assert quote(cards, LINES[:1])["plans"][0]["monthly"] == 317
    assert quote(household()) == before


def test_unknown_fee_never_sold_as_free():
    products = change(H5="1000M")
    assert products["warnings"] and not products["errors"]
    p = products["products"][3]
    assert p["secondFee"] is None and p["secondSpeed"] == 1000
    assert not quote(household()[:1], LINES[:2], [p])["plans"]
    assert quote(household()[:1], LINES[:1], [p])["plans"][0]["monthly"] == 169


def test_single_shared_month_and_no_products():
    cards = household()
    cards[2]["bills"] = cards[2]["bills"][-1:]
    result = quote(cards)
    assert result["summary"]["months"] == ["2026-11"]
    assert [g["minutes"] for g in result["plans"][0]["groups"]] == [710, 690]
    without = quote(cards, products=[])
    assert without["summary"] == result["summary"]
    assert without["plans"] == [] and without["warnings"]


def test_known_partial_month_is_a_capacity_floor_not_a_new_payment_period():
    cards = household()[:2]
    cards[1]["bills"] = cards[1]["bills"][-1:]
    cards[0]["bills"][0].update(gb=205, minutes=None, fee=900)
    cards[0]["bills"][1].update(gb=None, minutes=1150)
    cards[0]["bills"][-1].update(gb=10, minutes=5)
    result = quote(cards, [])
    assert result["summary"]["months"] == [MONTHS[-1]]
    assert result["summary"]["monthly"] == 238
    assert result["summary"]["gb"] == 80
    group = result["plans"][0]["groups"][0]
    assert group["gb"] == 205 and group["minutes"] == 1150
    assert group["monthly"] == 169
    assert all(any(m in w and "用量下限" in w for w in result["warnings"]) for m in MONTHS[:2])
    cards[0]["bills"][0]["gb"] = 241
    assert not quote(cards, [])["plans"]
    cards[0]["mode"] = "keep"
    assert quote(cards, [])["plans"][0]["groups"][0]["gb"] == 70


def test_partial_month_counts_only_the_cards_in_each_group():
    cards = household()[:3]
    cards[2]["bills"] = cards[2]["bills"][-1:]
    for card in cards[:2]:
        card["bills"][0]["gb"] = 125
        card["bills"][1]["gb"] = 2
        card["bills"][-1]["gb"] = 20
    result = quote(cards, [])
    assert result["summary"]["gb"] == 60
    assert len(result["plans"][0]["groups"]) == 2
    assert all(g["gb"] == 125 for g in result["plans"][0]["groups"])


def test_month_mismatch_incomplete_and_conflicting_imports():
    cards = household()
    cards[0]["bills"] = cards[0]["bills"][:1]
    cards[1]["bills"] = cards[1]["bills"][-1:]
    assert quote(cards)["errors"]
    cards[0]["bills"][0]["month"] = "2026-12"
    assert not quote(cards)["plans"]
    cards = household()
    bill = cards[0]["bills"][0]
    cards[0]["bills"].append(dict(bill))
    assert quote(cards)["summary"] == quote(household())["summary"]
    bill["gb"] += 1
    assert "冲突" in str(quote(cards)["errors"])
    cards = household()
    cards[0]["bills"][0]["gb"] = None
    assert "已用流量" in str(quote(cards)["errors"]) and quote(cards)["plans"] == []


def test_shared_bill_charge_once_no_assumed_retention_price():
    cards = household()[:2]
    for card in cards:
        for bill in card["bills"]:
            bill.update(billId="同付", fee=159)
    assert quote(cards)["summary"]["monthly"] == 159
    cards[1]["mode"] = "keep"
    result = quote(cards, [])
    assert not result["plans"] and "统付" in str(result["warnings"])
    cards[1]["bills"][0]["fee"] = 10
    assert "不同金额" in str(quote(cards)["errors"])


def test_peak_of_group_rather_than_sum_of_individual_peaks():
    cards = household()[:2]
    for i, card in enumerate(cards):
        card["bills"] = [
            dict(month=month, fee=49, gb=180 if i == j else 10, minutes=100)
            for j, month in enumerate(MONTHS[:2])
        ]
    q = quote(cards, [])
    assert q["summary"]["gb"] == 190
    assert q["plans"][0]["monthly"] == 139 and q["plans"][0]["saving"] == -492
    cards[0]["bills"][0]["gb"] = 180.001
    assert quote(cards, [])["plans"][0]["monthly"] == 169


def test_no_shortfall_and_no_double_count():
    cards = household()[:1]
    assert not quote(cards, [])["errors"]
    for gb in [240.001, 300, 500]:
        cards[0]["bills"][-1]["gb"] = gb
        assert not quote(cards, [])["plans"]
    cards[0]["bills"][-1].update(gb=5, minutes=2401)
    assert not quote(cards, [])["plans"]
    assert not quote(household(), [{"name": "父母家", "speed": 3000}])["plans"]
    assert not quote([dict(c, mode="keep") for c in household()])["plans"]


def test_price_changes_and_fees_rounded_to_cents():
    cards = household()[:1]
    for i, bill in enumerate(cards[0]["bills"]):
        bill["fee"] = 100.05 if i == 1 else 100
    products = deepcopy(PRODUCTS)
    products[3]["fee"] = 125.29
    p = quote(cards, LINES[:2], products)
    assert (p["summary"]["monthly"], p["summary"]["annual"]) == (100.02, 1200.2)
    assert p["plans"][0]["annual"] == 1623.48
    assert p["plans"][0]["saving"] == -423.28


@pytest.mark.parametrize("seed", [1, 5, 7, 23, 97])
def test_variable_households_never_exceed_capacity(seed):
    random = Random(seed)
    for _ in range(6):
        cards = household()[:random.randint(1, 5)]
        for c in cards:
            c["mode"] = random.choice(["join", "flex", "keep"])
            for bill in c["bills"]:
                bill["gb"] = random.randint(1, 120)
                bill["minutes"] = random.randint(1, 1500)
        lines = LINES[:random.randint(0, len(LINES))]
        original = deepcopy(cards)
        result = quote(cards, lines)
        assert original == cards
        assert not result["errors"]
        for p in result["plans"]:
            ids, addresses, total = list(p["keptIds"]), [], p["keptFee"]
            for group in p["groups"]:
                ids.extend(group["memberIds"])
                product = group["product"]
                assert group["gb"] <= product["gb"] and group["minutes"] <= product["minutes"]
                assert len(group["memberIds"]) <= 1 + product["subCards"]
                assert len(group["lines"]) <= product["lines"]
                total += product["fee"]
                for line in group["lines"]:
                    assert line["speed"] <= line["provided"]
                    addresses.append(line["name"])
                    total += line["fee"]
            assert sorted(ids) == sorted(c["id"] for c in cards)
            assert sorted(addresses) == sorted(line["name"] for line in lines)
            assert total == p["monthly"]
            assert p["annual"] == 12 * total
