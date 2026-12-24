"""Isolated Chromium test, no account, no operator traffic. --live uses DeepSeek on synthetic totals."""

import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from datetime import date, timedelta
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:8766"
MOCK = "http://localhost:19437"
LIVE = "--live" in sys.argv
out = ROOT / ".work" / "extension"
out.mkdir(parents=True, exist_ok=True)
months = []
d = date.today()
for _ in range(3):
    d = d.replace(day=1) - timedelta(days=1)
    months.append(d.strftime("%Y-%m"))

HTML = """<!DOCTYPE html><meta charset="utf-8"><title>仅限本地 · 合成页面</title>
<header>中国移动 139****8888</header>
<section id="host"></section>
<script>
const months=MONTHS;
let mode=location.search.includes('detail')?'voice':'bill';
let idx=0, pg=1, verify=false, stale=false;
function change(next, i=idx, p=1){mode=next;idx=i;pg=p;draw()}
function draw(){
 let m=months[idx],type=mode, amount=[109,159,149][idx],usage=[1024,2048,3072][idx];
 let menu=months.map((v,i)=>'<button class="'+(i===idx?'active':'')+'" onclick="change(mode,'+i+')">'+v+'</button>').join(' ');
 let result='<h2>账期 '+m+'</h2>';
 if(window.useDropdown){
   const y=m.slice(0,4),mm=m.slice(5),last=new Date(+y,+mm,0).getDate();
   menu='<div class="ued-tool3 abs"><a class="mgr-20 bd-top ued-toos" onclick="this.nextElementSibling.hidden=false;this.classList.add(&quot;ued-toos2&quot;)">'+m+'</a><div hidden>'+months.map((v,i)=>'<a class="'+(i===idx?'selected':'')+'" onclick="change(mode,'+i+')">'+v+'</a>').join(' ')+'</div></div>';
   result='<p>计费周期: '+mm+'月01日-'+mm+'月'+last+'日</p>';
 }
 if(mode==='bill')result+='<div>您本号码共消费 <b>'+amount+'.00</b> 单位(元)</div><p>合计 '+(amount+15)+'.00 -15.00 '+amount+'.00</p>';
 if(mode==='flow')result+='<h2>中国移动客户手机流量账单</h2><table>'+
 '<tr><th>套餐内流量</th><th>总流量/时长</th><th>当月使用量</th><th>使用百分比</th></tr>'+
 '<tr><td>校园流量</td><td>4096.00MB</td><td>'+usage+'.00MB</td><td>'+((idx+1)*25)+'%</td></tr>'+
 '<tr><td>国内流量</td><td>204800.00MB</td><td>102400.00MB</td><td>50%</td></tr>'+
 '<tr><td>套餐外流量</td><td>使用量/时长</td><td>单价</td><td>费用(元)</td></tr>'+
 '<tr><td>套餐外上网费</td><td>512.00MB</td><td>0.01元/M</td><td>5.00</td></tr>'+
 '<tr><td>营销活动赠送流量</td><td>总流量/时长</td><td>累计使用量/时长</td><td>使用百分比</td></tr>'+
 '<tr><td>赠送国内流量</td><td>1024.00MB</td><td>256.00MB</td><td>25%</td></tr></table><p>上网费用</p>';
 if(mode==='voice'){
  if(verify)result='<div>本人验证<input type=password placeholder="服务密码"></div>';
  else if(stale&&idx===1)result='<p>暂无相关记录</p><p>查询时间 '+months[0]+' 共30条</p>';
  else result+='<table><tr><th>通话时间</th><th>对方号码</th><th>通话时长</th></tr><tr><td>'+m+'-03 14:00:00</td><td>13500001111</td><td>'+(pg===1?'00:09:01':'00:01:0'+idx)+'</td></tr></table><div>共2条 第'+pg+'页</div>'+(pg===1?'<button onclick="change(mode,idx,2)">下一页</button>':'');
 }
 host.innerHTML='<button onclick="change(\\'bill\\')">月账单</button><button onclick="change(\\'flow\\')">流量账单</button><button onclick="change(\\'voice\\')">通话详单</button><br>'+menu+result;
}
draw();
</script>""".replace("MONTHS", json.dumps(months))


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


with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
    # Headless has no toolbar. Give only the disposable test copy the fake
    # page grant to emulate a toolbar click; production uses activeTab.
    ext = Path(temp) / "addon"
    shutil.copytree(ROOT / "extension", ext)
    for f in [ext / "reader.js", ext / "worker.js"]:
        script = f.read_text("utf8").replace("https://shop.10086.cn", MOCK)
        f.write_text(script, "utf8")
    manifest = json.loads((ext / "manifest.json").read_text("utf8"))
    assert manifest["permissions"] == ["activeTab", "scripting"] and manifest[
        "host_permissions"
    ] == ["http://127.0.0.1/*"]
    manifest["host_permissions"].append("http://localhost/*")
    (ext / "manifest.json").write_text(json.dumps(manifest), "utf8")
    ctx = pw.chromium.launch_persistent_context(
        str(Path(temp) / "profile"),
        executable_path=chrome_exe(pw),
        headless=True,
        args=[
            "--disable-extensions-except=" + str(ext),
            "--load-extension=" + str(ext),
            "--enable-unsafe-swiftshader",
            "--use-angle=swiftshader",
        ],
        viewport={"width": 1440, "height": 900},
    )
    ctx.route(
        "**/*",
        lambda r: (
            r.fulfill(content_type="text/html", body=HTML)
            if r.request.url.startswith(MOCK + "/i/")
            else r.continue_()
            if r.request.url.startswith(URL + "/")
            else r.abort()
        ),
    )
    sw = (
        ctx.service_workers[0]
        if ctx.service_workers
        else ctx.wait_for_event("serviceworker", timeout=7000)
    )
    work = ctx.pages[0]
    work.set_default_timeout(12000)
    errors = []
    work.on("pageerror", lambda x: errors.append(str(x)))
    work.on(
        "request",
        lambda r: (
            errors.append("detail leak")
            if r.post_data
            and ("13500001111" in r.post_data or "139****8888" in r.post_data)
            else None
        ),
    )
    home = "--home" in sys.argv
    work.goto(
        URL + "/?" + ("" if home else "channel=cmcc&") + ("" if LIVE else "mode=local")
    )
    if home:
        work.locator("[data-accept-cmcc]").wait_for()
    else:
        expect(work.locator("section.cmcc header small")).to_contain_text("已连接")
    work.wait_for_timeout(450)
    if not home and not LIVE:
        work.screenshot(path=out / "ready.png")
    if LIVE:
        expect(work.locator(".model-btn")).to_contain_text("DeepSeek")
    site = ctx.new_page()
    site.on("pageerror", lambda x: errors.append(str(x)))
    site.goto(MOCK + "/i/?f=billqry")
    if "--dropdown" in sys.argv:
        site.evaluate("window.useDropdown=true;draw()")
    if "--portal" in sys.argv:
        # Recreate the portal navigation hierarchy using synthetic totals only.
        # Same-document tabs leave the URL unchanged. The first detail tab is not voice.
        site.evaluate("""() => {
          const base=draw;
          draw=()=>{
            window.useDropdown=mode==='bill';
            base();
            const nav='<ul class="list-c1-son">'+
              [['bill','billqry','账单查询'],['flow','flowqry','流量账单查询'],['detail','billdetailqry','详单查询']].map(([target,alias,title])=>
                '<li><a alis="'+alias+'" class="'+((mode==='voice'?'detail':mode)===target?'color-2':'')+'" onclick="change(&quot;'+target+'&quot;,0)">'+title+' '.repeat(75)+'</a></li>').join('')+'</ul>';
            host.querySelectorAll('button').forEach(e=>{if(/账单|通话详单/.test(e.innerText))e.remove()});
            document.querySelector('header').textContent='中国移动 13******888';
            if(mode==='bill'||mode==='flow')host.insertAdjacentHTML('afterbegin','<p>139****8888</p>');
            if(mode==='flow'){
              const t=host.querySelector('table');
              t.className='ued-table';
              const gift=t.rows[t.rows.length-1];
              gift.cells[2].innerText='128.00MB';gift.cells[3].innerText='12.5%';
              gift.after(gift.cloneNode(true));
            }
            if(mode==='detail'||mode==='voice'){
              host.insertAdjacentHTML('afterbegin','<ul class="ued-meal"><li class="'+(mode==='voice'?'active':'')+'" onclick="change(&quot;voice&quot;,0)"><p>通话详单</p></li></ul>');
              host.insertAdjacentHTML('beforeend','<p>因月初月末办理业务客户较多，系统繁忙，请尽量避免在该时段进行业务查询。</p>');
            }
            host.insertAdjacentHTML('afterbegin',nav);
          };
          draw();
        }""")
    if "--navigate" in sys.argv:
        site.evaluate(
            """const before=draw;draw=()=>{before();[...document.querySelectorAll('button')].find(e=>e.textContent==='通话详单').remove()};draw()"""
        )

    def click(wait_for_completion=True):
        print("starting import", flush=True)
        sw.evaluate("""async wait => {
            const [t] = await chrome.tabs.query({url:'http://localhost/*'});
            const pending = runImport(t);
            if (wait) await pending;
        }""", wait_for_completion)
        if not wait_for_completion:
            return
        work.wait_for_timeout(350)
        print(
            "status",
            work.locator(".cmcc-note").all_text_contents(),
            work.locator(".cmcc-table").all_inner_texts(),
            errors,
            flush=True,
        )

    try:
        if "--pause" in sys.argv:
            site.evaluate("verify=true")
            click(wait_for_completion=False)
            expect(work.locator(".cmcc-verify")).to_contain_text("验证", timeout=30000)
            assert "103.75 GB" in work.locator(".cmcc-table").inner_text()
            work.screenshot(path=out / "paused.png")
            site.evaluate("verify=false;stale=true;draw()")
            # Only the mock challenge changes. Never click the extension twice.
            expect(work.locator(".cmcc-auto input")).to_be_visible(timeout=30000)
            expect(work.locator(".cmcc-auto")).to_contain_text("页脚")
            assert "0 分钟" not in work.locator(".cmcc-table").inner_text()
            work.screenshot(path=out / "empty.png")
            work.locator(".cmcc-auto input").check()
        else:
            click()
        work.get_by_text("核对或补录", exact=True).click()
        work.get_by_text("确认并加入家庭", exact=True).click()
        work.get_by_text("全家录完了，核对总账", exact=True).click()
        expect(work.locator(".result")).to_have_count(0)
        work.get_by_text("确认只算这一张，生成方案", exact=True).click()
        work.locator(".result").wait_for(timeout=51000 if LIVE else 7500)
        if LIVE:
            expect(work.locator(".trace").last).to_contain_text("套餐匹配")
        print(
            work.locator(".result").inner_text()[:260],
            work.locator(".trace").all_text_contents(),
            flush=True,
        )
        assert "139" in work.locator(".result").inner_text()
        work.get_by_text("月度", exact=True).first.click()
        expect(work.locator(".rows")).to_contain_text("103.75 GB")
        expect(work.locator(".rows")).to_contain_text("11 分钟")
        assert not errors, errors
        work.screenshot(path=out / ("deepseek.png" if LIVE else "local.png"))
        print(
            "PASS 3 periods, expected amounts, voice minutes, Excel +",
            "DeepSeek" if LIVE else "local",
        )
    finally:
        ctx.close()
