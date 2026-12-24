"""Replay one subscriber's previously transcribed CMCC totals. Supply period rows on stdin.
--editor exercises a single period, local screenshot OCR and importing all three.
--views captures the empty editor only. --legacy-034 uses the archived extension.
No live requests. No subscriber fixture, screenshots, profile or persistent test DB.
"""

import json, os, sys, tempfile, shutil, subprocess, time, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def chrome_exe(pw):
    exe = Path(pw.chromium.executable_path)
    if exe.exists():
        return str(exe)
    return str(
        sorted(
            (Path(os.environ["LOCALAPPDATA"]) / "ms-playwright").glob(
                "chromium-*/chrome-win64/chrome.exe"
            )
        )[-1]
    )


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.private_store import entries
from backend.cmcc import from_monthly_totals
import calendar
from zipfile import ZipFile

source = json.load(sys.stdin)
saved = [
    r
    for r in entries()
    if r["source"] == "移动官网月账单" and r["month"] in {s[0] for s in source}
]
assert len(saved) == len(source) == 3 and len({r["tail"] for r in saved}) == 1
rows = []
for m, a, b, c, items, usage in sorted(source, reverse=True):
    r = next(x for x in saved if x["month"] == m)
    last = calendar.monthrange(*map(int, m.split("-")))[1]
    check = from_monthly_totals(
        r["tail"], m, m + "-01", m + "-" + str(last), a, b, c, items, usage
    )
    assert all(check[k] == r[k] for k in ("fee", "gb", "trafficMB"))
    v = r["voice"]
    seconds = sum(v[k] for k in ("incoming", "outgoing", "forwarded"))
    assert (seconds + 59) // 60 == r["minutes"]
    rows.append(
        dict(
            m=m,
            a=a,
            b=b,
            c=c,
            usage=usage,
            last=last,
            seconds=seconds,
            empty=v["empty_confirmed"],
            stale=v["stale_footer"],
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
 if(p==='bill')s+='<div class="ued-tool3"><a class="ued-toos" onclick="this.nextElementSibling.hidden=false; this.classList.add(&quot;ued-toos2&quot;)">'+m+'</a><div hidden>'+menu+'</div></div><p>计费周期: '+mm+'月01日-'+mm+'月'+r.last+'日</p><p>您本号码共消费 '+r.c+' 元</p><p>合计 '+r.a+' -'+r.b+' '+r.c+'</p>';
 if(p==='flow'){
 s+=menu+'<h3>中国移动客户手机流量账单</h3><p>计费周期 '+m+'-01至'+m+'-'+r.last+'</p><table class="ued-table"><tr><td>套餐内流量</td><td>总流量/时长</td><td>当月使用量</td><td>使用百分比</td></tr>';
 let gifts=false;
 for(const [k,q,u] of r.usage){
 if(k==='gift'&&!gifts){gifts=true;s+='<tr><td>营销活动赠送流量</td><td>总流量/时长</td><td>累计使用量/时长</td><td>使用百分比</td></tr>'}
 s+='<tr><td>'+({campus:'校园流量',general:'国内流量',carry:'结转流量',gift:'赠送国内流量'})[k]+'</td><td>'+q.toFixed(2)+'MB</td><td>'+u.toFixed(2)+'MB</td><td>'+(100*u/q).toFixed(2)+'%</td></tr>';
 }
 s+='</table><p>上网费用</p>';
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
    legacy = "--legacy-034" in sys.argv
    if legacy:
        ext.mkdir()
        with ZipFile(ROOT / "河南移动账单助手-v0.3.4.zip") as old:
            for name in (
                "manifest.json",
                "worker.js",
                "workbench.js",
                "reader.js",
                "icon16.png",
                "icon32.png",
                "icon48.png",
                "icon128.png",
            ):
                (ext / name).write_bytes(old.read(name))
    else:
        shutil.copytree(ROOT / "extension", ext)
    for f in [*ext.glob("*.js"), ext / "manifest.json"]:
        f.write_text(
            f.read_text("utf8")
            .replace("https://shop.10086.cn", mock)
            .replace("127.0.0.1:8766", "127.0.0.1:18769")
            .replace("127.0.0.1:8767", "127.0.0.1:18769"),
            "utf8",
        )
    manifest = json.loads((ext / "manifest.json").read_text("utf8"))
    manifest["host_permissions"].append("http://localhost/*")
    (ext / "manifest.json").write_text(json.dumps(manifest), "utf8")
    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "backend.app:app",
            "--port",
            "18769",
            "--no-access-log",
        ],
        cwd=ROOT,
        env={**os.environ, "UNIHOME_PRIVATE": temp},
    )
    try:
        time.sleep(2)
        assert server.poll() is None
        ctx = pw.chromium.launch_persistent_context(
            str(Path(temp) / "browser"),
            executable_path=chrome_exe(pw),
            headless=True,
            args=[
                f"--disable-extensions-except={ext}",
                f"--load-extension={ext}",
                "--enable-unsafe-swiftshader",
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
        sw = (
            ctx.service_workers[0]
            if ctx.service_workers
            else ctx.wait_for_event("serviceworker")
        )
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
        print("Connected extension", manifest["version"],flush=True)
        editor = "--editor" in sys.argv
        if editor:
            # Capture only the blank form, before supplying any account data.
            work.locator(".pin.watch").click()
            dialog = work.get_by_role("dialog", name="编辑家庭账单")
            expect(dialog.get_by_text("插件查账", exact=True)).to_be_visible()
            expect(dialog.get_by_text("截图识别", exact=True)).to_be_visible()
            if "--views" in sys.argv:
                (ROOT / ".work").mkdir(exist_ok=True)
                for w, h in [(1440, 900), (390, 844)]:
                    work.set_viewport_size({"width": w, "height": h})
                    work.wait_for_timeout(350)
                    assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth")
                    dialog.screenshot(path=ROOT / ".work" / f"bill-form-{w}.png")
                work.set_viewport_size({"width": 1440, "height": 900})
                dialog.get_by_text("插件查账",exact=True).click()
                work.wait_for_timeout(350)
                work.get_by_role("dialog",name="小联助手 · 插件查账").screenshot(path=ROOT / ".work"/"bill-source.png")
                work.get_by_text("返回编辑",exact=True).click()
            dialog.get_by_text("截图识别", exact=True).click()
            if "--views" in sys.argv:
                work.wait_for_timeout(350)
                work.get_by_role("dialog",name="小联助手 · 截图识别").screenshot(path=ROOT / ".work"/"bill-image.png")
            work.keyboard.press("Escape")
            expect(dialog).to_be_visible()
            expect(dialog.get_by_placeholder("如 爸爸")).to_have_value("儿童手表")
            dialog.get_by_text("取消", exact=True).click()
        work.get_by_role("button", name="添加第一位成员").click()
        work.get_by_placeholder("如 父亲").fill("本人")
        work.get_by_placeholder("后四位").fill(tail)
        work.locator(".operators:visible button").filter(has_text="移动").last.click()
        if editor:
            work.get_by_role("dialog").get_by_text("手动录入", exact=True).click()
            work.locator(".bill-toolbar select").select_option(rows[-1]["m"])
            work.get_by_text("插件查账", exact=True).click()
        else:
            work.get_by_text("前往移动官网查账", exact=False).click()
        expect(work.locator(".cmcc")).to_have_attribute("data-tail", tail)
        expect(work.locator(".cmcc")).to_have_attribute(
            "data-cmcc-job", re.compile(".+")
        )
        site = ctx.new_page()
        site.goto(mock + "/i/?f=billqry")

        def import_visible():
            sw.evaluate(
                """async()=>{const [t]=await chrome.tabs.query({url:'http://localhost/*'});await runImport(t)}"""
            )
            expect(work.locator(".cmcc")).to_have_attribute("data-job-run", "")

        if editor:
            chosen = rows[-1]["m"]
            if legacy:
                expect(work.locator(".cmcc")).to_have_attribute(
                    "data-filled", "111111000"
                )
            else:
                expect(work.locator(".cmcc")).to_have_attribute("data-months", chosen)
            import_visible()
            assert work.locator(".cmcc").get_attribute("data-filled") == (
                "111111111" if legacy else "111"
            )
            steps = site.evaluate("steps")
            assert all(k + " " + chosen in steps for k in ["bill", "flow", "voice"])
            assert all(rows[1]["m"] not in s for s in steps)
            print("selected month", steps, flush=True)
            work.get_by_text("核对并填入本月", exact=True).click()
            expect(work.locator(".bill-edit")).to_have_count(1)
            saved_month = next(r for r in saved if r["month"] == chosen)
            for k, v in enumerate(["fee", "gb", "minutes"]):
                assert (
                    float(work.locator(".bill-values input").nth(k).input_value())
                    == saved_month[v]
                )
            work.get_by_text("补一个月", exact=True).click()
            second = work.locator(".bill-edit").nth(1)
            expect(second.locator("select")).to_have_value(rows[0]["m"])
            second.get_by_text("截图识别", exact=True).click()
            # A locally rendered crop from this very subscriber's transcribed
            # totals. No customer screenshots or phone digits are persisted.
            image_page = ctx.new_page()

            def summary_image(r):
                gb = next(x["gb"] for x in saved if x["month"] == r["m"])
                image_page.set_content(f"""<div style="width:720px;background:white;color:#111;padding:40px;font:32px/2 Microsoft YaHei">
                   中国移动　账期 {r["m"]}<br>您本号码共消费 {r["c"]:.2f} 元<br>已用流量 {gb} GB<br>通话时长 {r["seconds"]} 秒</div>""")
                return {
                    "name": "crop.png",
                    "mimeType": "image/png",
                    "buffer": image_page.locator("div").screenshot(),
                }

            def upload(r):
                with work.expect_response("**/api/recognize", timeout=25000) as result:
                    work.locator(".bill-image input[type=file]").set_input_files(
                        summary_image(r)
                    )
                assert result.value.ok, (result.value.status, result.value.text()[:120])
                parsed = result.value.json()
                print(
                    "OCR fields",
                    [parsed[k] for k in ["month", "fee", "gb", "minutes"]],
                    flush=True,
                )
                return parsed

            upload(rows[-1])
            expect(work.locator(".bill-image [role=alert]")).to_contain_text("账期")
            assert not second.locator("input[type=number]").first.input_value()
            receipt = upload(rows[0])
            image_page.close()
            assert all(
                receipt[k] == next(x[k] for x in saved if x["month"] == rows[0]["m"])
                for k in ["fee", "gb", "minutes"]
            )
            expect(work.locator(".bill-image dl")).to_be_visible()
            assert not second.locator("input[type=number]").first.input_value()
            work.get_by_text("确认本卡并填入", exact=True).click()
            assert float(second.locator("input[type=number]").first.input_value())==rows[0]["c"]
            work.locator(".bill-edit").first.get_by_text("插件查账", exact=True).click()
            work.get_by_role("button", name="近三个完整月", exact=True).click()
            expect(work.locator(".cmcc")).to_have_attribute(
                "data-months", ",".join(r["m"] for r in rows)
            )
            site.reload()
        import_visible()
        work.wait_for_timeout(300)
        print(
            site.evaluate("steps"),
            work.locator(".cmcc-note").all_inner_texts(),
            work.locator(".cmcc-table").inner_text(),
            flush=True,
        )
        assert work.locator(".cmcc").get_attribute("data-filled").count("1") == 8
        expect(work.locator(".cmcc-auto")).to_contain_text("页脚")
        work.locator(".cmcc-auto input").check()
        work.get_by_text(
            "核对并填入已读月份" if editor else "核对或补录", exact=True
        ).click()
        if editor:
            expect(work.locator(".bill-edit")).to_have_count(3)
            expect(work.locator(".bill-toolbar select").first).to_have_value(
                rows[-1]["m"]
            )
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
        print("matched", len(bills), "months", summary.get("monthly"))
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
        work.reload()
        work.get_by_role("button", name="账单库", exact=True).click()
        work.get_by_text("恢复全家", exact=True).click()
        with work.expect_response("**/api/plan") as restored:
            work.get_by_text("确认并加入家庭", exact=True).click()
        assert restored.value.json()["summary"] == summary
        work.get_by_text("全家录完了，核对总账", exact=True).click()
        review = work.get_by_role("dialog", name="核对家庭总账")
        expect(review).to_contain_text("目前只有一张卡")
        assert not agent_calls and not priced
        with work.expect_response("**/api/plan") as final:
            review.get_by_text("确认只算这一张，生成方案", exact=True).click()
        assert final.value.json()["summary"] == summary
        assert not agent_calls and priced == [1]
        print("No match before confirmation, one local match after confirmation")
        work.locator(".result").wait_for()
        print("PASS", work.locator(".result").inner_text()[:105])
    finally:
        if "ctx" in locals():
            ctx.close()
        server.terminate()
        server.wait()
