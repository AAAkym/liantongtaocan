"""Build the standalone walkthrough with the actual local planner and synthetic bills.

Run from the project root. No browser, credentials, network or saved bills needed.
"""
from base64 import b64encode
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.planner import plan, read_catalog
from backend.tariffs import library


def card(name, carrier, mode, fee, data, voice):
    return dict(
        id=name, name=name, carrier=carrier, mode=mode,
        bills=[
            dict(month=f"2026-{i:02d}", fee=fee, gb=g, minutes=m)
            for i, (g, m) in enumerate(zip(data, voice, strict=True), 9)
        ],
    )


def snapshot(members, lines, products):
    result = plan(members, lines, products, as_of="2026-12")
    if result["errors"] or not result["plans"]:
        raise ValueError(result["errors"] or "No matching offer")
    best = result["plans"][0]
    parts = []
    for g in best["groups"]:
        locations = [l["name"] for l in g["lines"]]
        parts.append({
            "who": "、".join(g["names"]), "fee": g["monthly"],
            "terms": g["product"]["name"] + (" · " + "、".join(locations) if locations else ""),
        })
    if best["keptNames"]:
        parts.append({
            "who": "、".join(best["keptNames"]), "fee": best["keptFee"], "terms": "保留原服务",
        })
    months = best["costReview"]["months"]
    if len(months) != 12 or sum(m["proposed"] for m in months) != best["annual"]:
        raise ValueError("Annual total disagrees with the month-by-month ledger")
    if sum(g["fee"] for g in parts) != months[0]["proposed"]:
        raise ValueError("First month breakdown disagrees with the ledger")
    return {
        "summary": result["summary"], "parts": parts, "months": months,
        "annual": best["annual"], "saving": best["saving"],
        "people": [f'{m["name"]} · {m["carrier"]} {m["bills"][0]["fee"]} 元' for m in members],
    }


def cases():
    products = library("2026-12-24")["products"]
    duo = [
        card("本人", "移动", "join", 79, [18, 16, 20], [72, 68, 80]),
        card("妈妈", "电信", "join", 59, [12, 14, 15], [45, 42, 50]),
    ]
    yield snapshot(duo, [], products)
    duo[1]["mode"] = "keep"
    yield snapshot(duo, [], products)

    records = read_catalog((ROOT / "data/catalog.xlsx").read_bytes())
    if records["errors"]:
        raise ValueError(records["errors"])
    products = records["products"]
    home = [
        card("本人", "移动", "join", 139, [90, 110, 130], [410, 500, 450]),
        card("爱人", "电信", "join", 99, [80, 65, 70], [370, 400, 480]),
        card("父亲", "联通", "flex", 49, [20, 25, 20], [280, 230, 260]),
        card("母亲", "广电", "flex", 89, [20, 20, 25], [180, 220, 210]),
        card("手表", "移动", "keep", 10, [1, 2, 1], [20, 30, 25]),
    ]
    lines = [
        dict(name="自家", speed=1000), dict(name="父母家", speed=500),
        dict(name="出租房", speed=300),
    ]
    yield snapshot(home, lines, products)
    home[2]["mode"] = home[3]["mode"] = "keep"
    yield snapshot(home, lines, products)
    yield snapshot(home, lines[:2], products)


def export():
    data = list(cases())
    source = Path(__file__).with_name("preview.template.html").read_text("utf-8")
    body = source.replace("__RESULTS__", json.dumps(data, ensure_ascii=False).replace("<", r"\u003c"))
    for name in ("house.png", "mark.svg"):
        body = body.replace("__" + name + "__", b64encode((ROOT / "public" / name).read_bytes()).decode())
    dest = ROOT / ".work/release/unihome-preview.html"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(body, encoding="utf-8", newline="\n")
    print(dest.name, [(case["annual"], case["saving"]) for case in data])


if __name__ == "__main__":
    export()
