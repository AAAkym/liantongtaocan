"""Re-run the authorized single-card three-period archive via Chromium and an isolated workbench.
Never contact the carrier. Only values present in the encrypted archive are reconstructed.
Optional --stage tests the local build before deployment, --legacy-plugin tests v0.3.7.
Use --old-workbench only with the pre-update dist. No raw amounts or identifiers are logged.
"""

import calendar
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def chrome_exe(pw):
    exe = Path(pw.chromium.executable_path)
    if exe.exists():
        return str(exe)
    return str(
        sorted((Path(os.environ["LOCALAPPDATA"]) / "ms-playwright").glob("chromium-*/chrome-win64/chrome.exe"))[
            -1
        ]
    )


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.cmcc import as_gb, units, voice_minutes
from backend.private_store import _read

db = (
    Path(os.environ.get("UNIHOME_PRIVATE", Path(os.environ["LOCALAPPDATA"]) / "UnihomePlanner"))
    / "usage.sqlite3"
)
with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
    conn.execute("PRAGMA query_only=ON")
    saved = sorted(
        [r for r in _read(conn) if r["source"] == "移动官网月账单"], key=lambda r: r["month"], reverse=True
    )
assert len(saved) == 3 and len({r["tail"] for r in saved}) == 1 and len({r["month"] for r in saved}) == 3
old_desk = "--old-workbench" in sys.argv
legacy = "--legacy-plugin" in sys.argv
want_parts = not old_desk and not legacy
stage = ROOT / ".work/receipt038/build" if "--stage" in sys.argv else ROOT / "dist"
assert (stage / "index.html").is_file()
categories = {
    "general": "国内流量",
    "campus": "校园流量",
    "carry": "结转流量",
    "gift": "赠送流量",
    "outside": "套餐外流量",
}
rows = []
for r in saved:
    m = r["month"]
    last = calendar.monthrange(*map(int, m.split("-")))[1]
    v = r["voice"]
    seconds = sum(v[k] for k in ("incoming", "outgoing", "forwarded"))
    assert (seconds + 59) // 60 == voice_minutes(v) == r["minutes"]
    totals = r["trafficMB"]
    assert set(totals) == set(categories)
    converted = sum(units(a) for a in totals.values())
    assert as_gb(converted) == r["gb"]
    rows.append(
        dict(
            m=m,
            c=r["fee"],
            last=last,
            seconds=seconds,
            empty=v["empty_confirmed"],
            stale=v["stale_footer"],
            usage=[[name, totals[key]] for key, name in categories.items()],
            used=converted / 100,
            legacy=legacy,
        )
    )
tail = saved[0]["tail"]
html = """<!DOCTYPE html><meta charset=utf-8><section id="root"></section><script>
const data=ROWS,tail=TAIL,steps=[];
function draw(p,i){
 const r=data[i],m=r.m,mm=m.slice(-2),detail=p==='detail'||p==='voice';
 steps.push(p+' '+m);
 let s='<header>中国移动 13******'+tail.slice(-3)+'</header>';
 if(!detail)s+='<p>号码尾号 '+tail+'</p>';
 for(let [key,alis,title] of [['bill','billqry','账单查询'],['flow','flowqry','流量账单查询'],['detail','billdetailqry','详单查询']])
   s+='<a alis="'+alis+'" class="'+((detail?'detail':p)===key?'color-2':'')+'" onclick="draw(&quot;'+key+'&quot;,0)">'+title+'</a> ';
 if(detail)s+='<ul class="ued-meal"><li class="'+(p==='voice'?'active':'')+'" onclick="draw(&quot;voice&quot;,0)"><p>通话详单</p></li></ul>';
 let menu=data.map((x,j)=>'<a class="'+(i===j?'active':'')+'" onclick="draw(&quot;'+p+'&quot;,'+j+')">'+x.m+'</a>').join(' ');
 if(p==='bill')s+='<div class="ued-tool3"><a class="ued-toos" onclick="this.nextElementSibling.hidden=false; this.classList.add(&quot;ued-toos2&quot;)">'+m+'</a><div hidden>'+menu+'</div></div><p>计费周期: '+mm+'月01日-'+mm+'月'+r.last+'日</p><p>您本号码共消费 '+r.c+' 元</p>';
 if(p==='flow'){
 s+=menu+'<h3>中国移动客户手机流量账单</h3><p>计费周期 '+m+'-01至'+m+'-'+r.last+'</p><table class="ued-table"><tr><td>套餐内流量</td><td>总流量/时长</td><td>当月使用量</td><td>使用百分比</td></tr>';
 for(const [k,u] of r.usage){
 s+='<tr><td>'+k+'</td><td>—</td><td>'+u.toFixed(2)+'MB</td><td>—</td></tr>';
 }
 s+='</table><p>上网费用</p>';
 if(r.legacy) s=s.slice(0,s.indexOf('<table'))+'<p>已用总流量 '+r.used.toFixed(2)+'MB</p>';
 }
 if(p==='voice'){
 const f=r.stale?data[0]:r;
 s+=menu+(r.empty?'<p>您选择的时间段内没有详单记录哦</p>':'<p>通话时长合计 '+Math.floor(r.seconds/60)+'分'+r.seconds%60+'秒</p>')+'<p>账期日：'+f.m+'-01至'+f.m+'-'+f.last+'</p>';
 }
 document.querySelector('#root').innerHTML=s;
}
draw('bill',0)
</script>""".replace("ROWS", json.dumps(rows)).replace("TAIL", json.dumps(tail))
url = "http://127.0.0.1:18769"
mock = "http://localhost:19437"
with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
    ext = Path(temp) / "addon"

    package = (
        ROOT / "河南移动账单助手-v0.3.7.zip"
        if legacy
        else (ROOT / "public" if old_desk else stage) / "unihome-cmcc.zip"
    )
    ext.mkdir()
    with ZipFile(package) as zipfile:
        for fn in zipfile.namelist():
            if fn in (
                "reader.js",
                "worker.js",
                "workbench.js",
                "manifest.json",
                "start.js",
                "start.html",
                "icon16.png",
                "icon32.png",
                "icon48.png",
                "icon128.png",
            ):
                (ext / fn).write_bytes(zipfile.read(fn))
    for f in [*ext.glob("*.js"), ext / "manifest.json"]:
        f.write_text(
            f.read_text("utf8").replace("https://shop.10086.cn", mock)
            .replace("127.0.0.1:8766", "127.0.0.1:18769")
            .replace("127.0.0.1:8767", "127.0.0.1:18769"),
            "utf8",
        )
    manifest = json.loads((ext / "manifest.json").read_text("utf8"))
    manifest["host_permissions"].append("http://localhost/*")
    (ext / "manifest.json").write_text(json.dumps(manifest), "utf8")

    import threading

    import uvicorn
    from fastapi.staticfiles import StaticFiles

    from backend.app import app

    os.environ["UNIHOME_PRIVATE"] = temp
    os.environ.pop("DEEPSEEK_API_KEY", None)
    app.router.routes[:] = [r for r in app.router.routes if r.name != "workspace"]
    app.mount("/", StaticFiles(directory=stage, html=True), name="workspace")
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=18769, access_log=False, log_level="warning")
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        for _ in range(80):
            if server.started:
                break
            time.sleep(0.1)
        assert server.started
        ctx = pw.chromium.launch_persistent_context(
            str(Path(temp) / "browser"),
            executable_path=chrome_exe(pw),
            headless=True,
            args=[
                f"--disable-extensions-except={ext}",
                f"--load-extension={ext}",
                "--disable-webgl",
                "--disable-gpu",
                "--renderer-process-limit=2",
                "--disable-background-networking",
                "--js-flags=--max-old-space-size=140 --max-semi-space-size=2",
                "--disable-breakpad",
            ],
            viewport={"width": 1440, "height": 900},
        )
        ctx.route(
            re.compile(r"^(?!" + re.escape(url + "/") + ")"),
            lambda r: (
                r.fulfill(content_type="text/html", body=html)
                if r.request.url.startswith(mock + "/i/")
                else r.abort()
            ),
        )
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
        work = ctx.pages[0]
        work.set_default_timeout(10000)
        priced, agent_calls = [], []

        def record_request(request):
            if request.url.endswith("/api/agent"):
                agent_calls.append(True)
            if request.url.endswith("/api/plan") and request.post_data_json["products"]:
                priced.append(len(request.post_data_json["members"]))

        work.on("request", record_request)
        work.goto(url + "/?mode=local")
        expect(work.locator("html")).to_have_attribute("data-unihome", manifest["version"])
        print("Connected extension", manifest["version"], flush=True)
        work.get_by_role("button", name="添加第一位成员").click()
        work.get_by_placeholder("如 父亲").fill("本人")
        work.get_by_placeholder("后四位").fill(tail)
        work.locator(".operators:visible button").filter(has_text="移动").last.click()
        work.get_by_text("前往移动官网查账", exact=False).click()
        expect(work.locator(".cmcc")).to_have_attribute("data-tail", tail)
        expect(work.locator(".cmcc")).to_have_attribute("data-cmcc-job", re.compile(".+"))
        site = ctx.new_page()
        site.goto(mock + "/i/?f=billqry")

        def import_visible():
            sw.evaluate(
                """async()=>{const [t]=await chrome.tabs.query({url:'http://localhost/*'});await runImport(t)}"""
            )
            expect(work.locator(".cmcc")).to_have_attribute("data-job-run", "")

        import_visible()
        work.wait_for_timeout(400)
        assert work.locator(".cmcc").get_attribute("data-filled").count("1") == 8
        expect(work.locator(".cmcc-auto")).to_contain_text("页脚")
        work.locator(".cmcc-auto input").check()
        work.get_by_text("核对或补录", exact=True).click()
        with work.expect_response("**/api/plan") as resp:
            work.get_by_text("确认并加入家庭", exact=True).click()
        body = resp.value.request.post_data_json
        assert not body["products"] and not resp.value.json()["plans"]
        assert len(body["members"]) == 1 and body["members"][0]["phone"] == tail
        bills = body["members"][0]["bills"]
        for r in saved:
            bill = next(b for b in bills if b["month"] == r["month"])
            assert all(bill[k] == r[k] for k in ("fee", "gb", "minutes"))
        summary = resp.value.json()["summary"]

        card = body["members"][0]
        assert len(bills) == 3 and not card.get("serviceInfo")
        assert all(
            f"{section} {r['month']}" in site.evaluate("steps")
            for section in ("bill", "flow", "voice")
            for r in saved
        )
        for b in bills:
            if want_parts:
                expected = next(r["trafficMB"] for r in saved if r["month"] == b["month"])
                components = b["breakdown"]
                assert (components["tail"], components["month"]) == (tail, b["month"])
                assert not components.get("charges") and not components.get("plan")
                assert len(components["flow"]) == 5
                for pack in components["flow"]:
                    kind = pack["scope"] if pack["origin"] == "base" else pack["origin"]
                    assert pack["name"] == categories[kind] and pack["used"] == units(expected[kind])
                    assert "quota" not in pack
            else:
                assert not b.get("breakdown")
        print(
            "PASS 9/9 totals, 3 months x 3 sections, manual stale-footer gate, classified usage",
            15 if want_parts else "legacy summary",
            flush=True,
        )
        if want_parts:
            apirows = [
                dict(b, tail=tail, source="官网页面分享", carrier="移动", confirmed=True, demo=False)
                for b in bills
            ]
            ids = []
            for i in range(2):
                response = work.request.post(
                    url + "/api/archive", headers={"x-agent": "home"}, data={"rows": apirows}
                )
                assert response.ok
                result = response.json()
                assert len(result["records"]) == 3
                if i:
                    assert result["saved"] == ids
                ids = result["saved"]
                for b in bills:
                    assert (
                        next(it for it in result["records"] if it["month"] == b["month"])["breakdown"]
                        == b["breakdown"]
                    )
            print("PASS encrypted archive saved twice without duplication", flush=True)
        site.close()
        work.get_by_role("button", name="继续添加成员").click()
        member = work.get_by_role("dialog", name="添加家庭成员")
        expect(member.get_by_placeholder("如 父亲")).to_have_value("")
        expect(member.get_by_placeholder("后四位")).to_have_value("")
        expect(member.locator('[aria-pressed="true"]')).to_have_count(0)
        for carrier in ("移动", "联通", "电信", "广电"):
            option = member.get_by_role("button", name=carrier, exact=True)
            option.click()
            expect(option).to_have_attribute("aria-pressed", "true")
            expect(member.locator('[aria-pressed="true"]')).to_have_count(1)
        member.get_by_title("关闭").click()
        expect(work.locator(".result")).to_have_count(0)
        assert not agent_calls and not priced
        work.on("dialog", lambda d: d.accept())
        work.get_by_role("button", name="账单库", exact=True).click()
        work.get_by_text("保存全家", exact=True).click()
        expect(work.get_by_text("已加密保存并回读", exact=False)).to_be_visible()
        print("PASS encrypted household save", flush=True)
        work.reload()
        work.get_by_role("button", name="账单库", exact=True).click()
        work.get_by_text("恢复全家", exact=True).click()
        with work.expect_response("**/api/plan") as restored:
            work.get_by_text("确认并加入家庭", exact=True).click()
        assert restored.value.json()["summary"] == summary
        print("PASS household totals reload", flush=True)

        restored_card = restored.value.request.post_data_json["members"][0]
        for b in bills:
            assert next(it for it in restored_card["bills"] if it["month"] == b["month"]).get(
                "breakdown"
            ) == b.get("breakdown")
        if want_parts:
            box = work.get_by_label("给小联的消息")
            box.fill("查看流量构成")
            with work.expect_response("**/api/dialog") as details:
                box.press("Enter")
            reply = details.value.json()["reply"]
            assert reply.count("已用流量") == 3 and all(name in reply for name in categories.values())
            expect(work.get_by_text("本机采集明细", exact=False).last).to_be_visible()
            print("PASS household restored and local assistant read 3 periods", flush=True)
        work.get_by_text("全家录完了，核对总账", exact=True).click()
        review = work.get_by_role("dialog", name="核对本次范围")
        expect(review).to_contain_text("单卡参考")
        assert not agent_calls and not priced
        with work.expect_response("**/api/plan") as final:
            review.get_by_text("确认只算这一张，生成方案", exact=True).click()
        assert final.value.json()["summary"] == summary
        assert not agent_calls and priced == [1]
        print("No match before confirmation, one local match after confirmation")
        work.locator(".result").wait_for()
        print("PASS isolated single-card confirmation, no remote agent calls")
    except Exception as exc:
        print("Replay failure", type(exc).__name__, "at line", exc.__traceback__.tb_lineno, flush=True)
        raise SystemExit(1) from None
    finally:
        if "ctx" in locals():
            ctx.close()
        server.should_exit = True
        thread.join(3)
