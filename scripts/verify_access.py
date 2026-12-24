"""Browser integration tests. 'live' uses credits and sends synthetic data only."""

import os, sys
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
from pathlib import Path
from playwright.sync_api import expect

modes = ("phone", "capture", "archive", "live")
if len(sys.argv) != 2 or sys.argv[1] not in modes:
    raise SystemExit(
        "Usage: python scripts/verify_access.py phone|capture|archive|live"
    )
mode = sys.argv[1]
root = Path(__file__).resolve().parents[1]
os.chdir(root)
sys.path.insert(0, str(root))
from playwright.sync_api import sync_playwright
import time

pw = sync_playwright().start()
b = pw.chromium.launch(
    channel=os.getenv("CHROME_CHANNEL", "chrome"),
    headless=True,
    args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
)
page = b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
page.on("pageerror", lambda e: print("PAGE ERROR", e))
page.on(
    "console",
    lambda m: print(m.type, m.text[:300]) if m.type in ["warning", "error"] else None,
)
url = "http://127.0.0.1:8766"
if mode == "phone":
    from pathlib import Path
    import base64, cv2, numpy as np

    D = Path(".work/next")
    D.mkdir(parents=True, exist_ok=True)
    page.set_default_timeout(22000)
    page.goto(url + "/?mode=local")
    page.wait_for_timeout(1300)
    page.get_by_text("手机扫码", exact=False).first.click()
    qr = page.locator('img[alt="一次性传图二维码"]')
    qr.wait_for()
    im = cv2.imdecode(
        np.frombuffer(
            base64.b64decode(qr.get_attribute("src").split(",")[1]), np.uint8
        ),
        0,
    )
    target = cv2.QRCodeDetector().detectAndDecode(im)[0]
    assert target and "#" in target
    print("QR decoded", bool(target))
    phone = b.new_page(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
    )
    phone.set_default_timeout(9500)
    phone.on("pageerror", lambda e: print("ERROR", str(e)[:100]))
    try:
        phone.goto(target)
        assert not "#" in phone.url
        phone.locator("#files").set_input_files(
            ["public/samples/01-self.png", "public/samples/02-partner.png"]
        )
        phone.locator("#accept").check()
        phone.wait_for_timeout(300)
        phone.screenshot(path=D / "phone.png")
        phone.locator("#send").click()
        phone.wait_for_timeout(900)
        print("phone status", phone.locator("#status").inner_text())
        assert "已送达" in phone.locator("#status").inner_text()
        page.get_by_text("确认并加入家庭", exact=True).click()
        page.locator(".summary-box").wait_for()
        print("summary", page.locator(".metrics strong").all_inner_texts())
        assert page.locator(".metrics strong").all_inner_texts() == [
            "238",
            "200",
            "930",
        ]
        page.screenshot(path=D / "via-mobile.png")
    except Exception as e:
        print("failed", type(e).__name__, str(e).split("#")[0][:150])
        raise SystemExit(2)
    finally:
        b.close()
        pw.stop()
elif mode == "capture":
    from pathlib import Path

    D = Path(".work/next")
    D.mkdir(exist_ok=True, parents=True)
    page.goto(url + "/?mode=local")
    page.set_default_timeout(12000)
    page.get_by_text("河南移动官网", exact=False).first.click()
    page.wait_for_timeout(700)
    page.screenshot(path=D / "henan.png")
    assert (
        page.get_by_role("link", name="打开移动账单").get_attribute("href")
        == "https://shop.10086.cn/i/?f=billqry"
    )
    # Test fixture supplies a single canvas, not the real system desktop.
    page.evaluate("""async()=>{
     const img=new Image()
     img.src='/samples/01-self.png'
     await img.decode()
     const c=document.createElement('canvas')
     c.width=img.width+80;c.height=img.height+80
     const g=c.getContext('2d')
     window.testScope='monitor'
     navigator.mediaDevices.getDisplayMedia=async()=>{
       const s=c.captureStream(24)
       window.testTrack=s.getVideoTracks()[0]
       window.testTrack.getSettings=()=>({displaySurface:window.testScope})
       let k=0
       const step=()=>{g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.drawImage(img,40,40);if(++k<40)requestAnimationFrame(step)}
       step()
       return s
     }
    }""")

    def click(v):
        page.get_by_text(v, exact=True).last.click()

    click("选择移动账单标签页")
    page.get_by_text("只接受单个账单标签页", exact=False).wait_for()
    assert page.evaluate("window.testTrack.readyState==='ended'")
    page.evaluate("window.testScope='browser'")
    click("选择移动账单标签页")
    frame = page.locator(".cropbox")
    frame.wait_for()
    assert page.evaluate("window.testTrack.readyState==='ended'")
    assert page.locator("dialog .primary").is_disabled()
    rec = frame.bounding_box()
    page.mouse.move(rec["x"] + 10, rec["y"] + 10)
    page.mouse.down()
    page.mouse.move(rec["x"] + rec["width"] - 10, rec["y"] + rec["height"] - 10)
    page.mouse.up()
    page.locator(".official input[type=checkbox]").check()
    page.screenshot(path=D / "crop.png")
    click("本机识别")
    click("确认并加入家庭")
    page.locator(".summary-box").wait_for()
    print(
        "Synthetic single tab test + actual OCR",
        page.locator(".metrics strong").all_inner_texts(),
    )
    assert page.locator(".metrics strong").all_inner_texts() == ["139", "130", "450"]
    page.get_by_title("个人账单与家庭档案").click()
    page.get_by_text("模拟咨询不允许归档。", exact=True).wait_for()
    b.close()
    pw.stop()
elif mode == "archive":
    from datetime import date, timedelta
    import tempfile, threading, socket, uvicorn
    from backend.private_store import entries

    with tempfile.TemporaryDirectory(prefix="unihome-check-") as isolated:
        os.environ["UNIHOME_PRIVATE"] = isolated
        os.environ.pop("DEEPSEEK_API_KEY", None)
        config = uvicorn.Config(
            "backend.app:app",
            host="127.0.0.1",
            port=0,
            access_log=False,
            log_level="warning",
        )
        sock = config.bind_socket()
        server = uvicorn.Server(config)
        t = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        t.start()
        try:
            for _ in range(60):
                if server.started:
                    break
                time.sleep(0.1)
            assert server.started
            page.goto("http://127.0.0.1:" + str(sock.getsockname()[1]) + "/?mode=local")
            page.set_default_timeout(9000)

            def click(label):
                page.get_by_text(label, exact=True).last.click()

            month = date.today().replace(day=1) - timedelta(days=1)
            message = (
                "中国移动 账单月份"
                + month.strftime("%Y年%m月")
                + " 使用人：本人\n手机尾号8829\n本期通信费107.50元 充值200元\n套餐含100GB 已用流量33.5GB 实际通话128分钟"
            )
            page.locator("textarea").fill(message)
            page.locator("textarea").press("Enter")
            click("确认并加入家庭")
            page.locator(".summary-box").wait_for()
            print(page.locator(".metrics strong").all_inner_texts())
            assert not entries()
            page.get_by_title("个人账单与家庭档案").click()
            expect(page.get_by_text("确认写入数据库")).to_be_disabled()
            page.locator("dialog .consent input").check()
            click("确认写入数据库")
            page.get_by_text("已保存并从本机数据库回读确认。").wait_for()
            assert len(entries()) == 1
            item = entries()[0]
            assert (
                item["tail"],
                item["month"],
                item["fee"],
                item["gb"],
                item["minutes"],
            ) == ("8829", month.strftime("%Y-%m"), 107.5, 33.5, 128)
            page.locator('dialog [title="关闭"]').click()
            click("新建咨询")
            click("清空并新建")
            page.get_by_title("个人账单与家庭档案").click()
            click("查看已存账单")
            click("加入家庭清单")
            click("确认并加入家庭")
            click("全家录完了，核对总账")
            click("确认只算这一张，生成方案")
            expect(page.locator(".pricebar strong")).to_have_text("¥139")
            page.get_by_title("个人账单与家庭档案").click()
            click("查看已存账单")
            click("删除")
            click("再次点击确认删除")
            page.get_by_text("已删除。").wait_for()
            assert not entries()
            print(
                "Isolated confirmation, save, restore, Excel match and deletion verified."
            )
        finally:
            b.close()
            pw.stop()
            server.should_exit = True
            t.join(5)
else:
    from pathlib import Path
    from playwright.sync_api import expect

    D = Path(".work/next")
    D.mkdir(parents=True, exist_ok=True)
    page.set_default_timeout(38000)
    expect.set_options(timeout=38000)
    page.goto(url)

    def snap(name):
        page.mouse.move(2, 2)
        page.wait_for_timeout(500)
        page.screenshot(path=D / (name + ".png"))

    def click(text):
        page.get_by_text(text, exact=True).last.click()

    def price(fee):
        expect(page.locator(".pricebar strong")).to_have_text("¥" + str(fee))

    def say(msg):
        page.locator("textarea").fill(msg)
        page.locator("textarea").press("Enter")

    def log():
        print(page.locator(".trace").all_text_contents())

    expect(page.locator(".model-btn")).to_contain_text("DeepSeek")
    page.wait_for_timeout(1500)
    snap("home")
    click("体验五口之家示例")
    click("确认并加入家庭")
    page.locator(".summary-box").wait_for()
    log()
    snap("agent-review")
    click("全家录完了，核对总账")
    click("确认全家需求，生成方案")
    price(298)
    expect(page.locator(".trace").last).to_contain_text("套餐匹配")
    log()
    snap("agent-offer")
    say("父母现在不想动了，两位老人都维持现有资费，请帮忙重做")
    page.locator(".proposal").wait_for()
    print(page.locator(".proposal").inner_text())
    snap("change")
    click("确认调整")
    click("全家录完了，核对总账")
    click("确认全家需求，生成方案")
    price(436)
    log()
    snap("rerate")
    say("把出租房那条宽带去掉，其他不变")
    page.locator(".proposal").wait_for()
    print(page.locator(".proposal").inner_text())
    click("确认调整")
    click("全家录完了，核对总账")
    click("确认全家需求，生成方案")
    price(327)
    log()
    snap("rerate2")
    click("新建咨询")
    click("清空并新建")
    say(
        "本人移动，98元，72GB"
    )
    page.locator(".proposal").wait_for()
    print(page.locator(".proposal").inner_text())
    click("确认调整")
    page.locator(".summary-box").wait_for()
    expect(page.locator(".summary-box")).to_contain_text("分钟")
    print(page.locator(".message").last.inner_text())
    snap("missing")
    say("本人通话420分钟")
    page.locator(".proposal").wait_for()
    print(page.locator(".proposal").inner_text())
    click("确认调整")
    page.locator(".summary-box").wait_for()
    assert page.locator(".metrics strong").all_inner_texts() == ["98", "72", "420"]
    print(page.locator(".metrics strong").all_inner_texts())
    log()
    snap("review-complete")
    b.close()
    pw.stop()
