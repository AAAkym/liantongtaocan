"""Exercise the installed workbench with synthetic local bills only."""
from pathlib import Path
import os

from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:8766/"
DEST = Path(__file__).resolve().parents[1] / ".work" / "catalog-upgrade-baseline" / "ui"
DEST.mkdir(parents=True, exist_ok=True)


def verify():
    with sync_playwright() as pw:
        graphics = (["--disable-gpu", "--disable-webgl", "--disable-software-rasterizer"]
                    if os.getenv("LOW_MEMORY") else ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        browser = pw.chromium.launch(channel="chrome", headless=True, args=graphics + [
            "--disable-background-networking", "--renderer-process-limit=1", "--disable-extensions"])
        page = browser.new_page(viewport=dict(width=1440, height=960), locale="zh-CN")
        page.set_default_timeout(5200)
        errors, calls = [], []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("request", lambda r: calls.append(r.url) if r.url.startswith("http") else None)
        page.route("**/api/agent", lambda r: r.abort())
        page.on("dialog", lambda d: d.accept())

        def click(text):
            page.get_by_text(text, exact=True).last.click()

        def snap(label):
            page.mouse.move(1, 1)
            page.wait_for_timeout(300)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
            assert page.evaluate("[...document.querySelectorAll('dialog[open] .scroll,.offer-choices,.conversation')].every(e=>e.scrollWidth<=e.clientWidth+2)")
            page.screenshot(path=str(DEST / f"{label}.png"))
            print(label, flush=True)

        def add(name, tail, bills):
            page.get_by_placeholder("如 父亲").fill(name)
            page.get_by_placeholder("后四位").fill(tail)
            page.get_by_role("dialog").get_by_role("button", name="移动", exact=True).click()
            click("手动录入")
            for i, row in enumerate(bills):
                if i:
                    click("补一个月")
                for field, value in zip(("fee", "gb", "minutes"), row):
                    page.locator(f'dialog [data-field="{field}"]').nth(i).fill(str(value))
            click("确认并加入家庭")
            page.locator("dialog[open]").wait_for(state="hidden")
            page.locator(".summary-box").first.wait_for()

        def single():
            click("核对单卡账单")
            click("确认只算这一张，生成方案")
            page.locator(".offer-choices").wait_for()

        def reload_page():
            page.goto(BASE + "?mode=local")
            page.locator("nav button", has_text="套餐库").filter(has_text="28").wait_for()

        selected = page.locator('.offer-choices button[aria-pressed="true"]')
        try:
            reload_page()
            page.locator("nav button", has_text="套餐库").click()
            expect(page.locator(".tariff-row")).to_have_count(28)
            click("家庭")
            expect(page.locator(".tariff-row")).to_have_count(9)
            snap("01-family-library")
            click("核对清单")
            expect(page.locator(".tariff-ref")).to_have_count(39)
            click("大流量与校园")
            expect(page.locator(".volume-row")).to_have_count(9)
            page.get_by_label("搜索套餐").fill("25JT305435")
            expect(page.locator(".tariff-ref")).to_contain_text("通用额度增加 0 GB")
            click("核对清单")
            page.get_by_label("搜索套餐").fill("26HA300516")
            expect(page.locator(".tariff-ref")).to_have_count(1)
            click("原 Excel 六款")
            expect(page.locator(".tariff-row")).to_have_count(6)
            click("恢复公示库")
            click("个人")
            expect(page.locator(".tariff-row")).to_have_count(19)
            page.get_by_label("搜索套餐").fill("49")
            expect(page.locator(".tariff-row", has_text="悦享")).to_have_count(2)
            click("取消")
            click("只算一张卡")
            click("添加这张卡")
            add("本人","0001",[(68,26,136),(68,23,108),(68,18,88)])
            single()
            expect(selected).to_contain_text("536.8")
            expect(page.locator(".offer-choices button")).to_have_count(19)
            snap("02-individual")
            click("下一项")
            expect(selected.locator(".offer-number")).to_have_text("2")
            page.locator("textarea").fill("看第三项")
            page.locator("textarea").press("Enter")
            expect(selected).to_contain_text("悦享卡语音版")
            click("下一项")
            expect(selected.locator(".offer-number")).to_have_text("4")
            click("上一项")
            expect(selected.locator(".offer-number")).to_have_text("3")
            click("查看方案与明细")
            expect(page.locator(".receipt")).to_contain_text("26HA300304")
            expect(page.locator(".receipt .cash-flow tbody tr")).to_have_count(12)
            with page.expect_download(timeout=11000) as item:
                click("保存长图")
            item.value.save_as(str(DEST / "03-selected.png"))
            page.locator("dialog header button").last.click()
            click("调整套餐")
            page.get_by_label("搜索套餐").fill("26HA300304")
            page.locator(".tariff-row button").click()
            page.get_by_label("优惠类型").select_option("discount")
            page.get_by_label("每月减免（元）").fill("10")
            snap("04-discount")
            click("确认条件并选用")
            click("使用所选套餐")
            single()
            expect(selected).to_contain_text("528")
            expect(page.locator(".offer-choices button",has_text="30 GB").first).to_contain_text("588")
            click("逐月费用与优惠期限")
            expect(page.locator(".cash-flow tbody tr").nth(5).locator("td").nth(2)).to_have_text("39")
            expect(page.locator(".cash-flow tbody tr").nth(6).locator("td").nth(2)).to_have_text("49")
            page.set_viewport_size(dict(width=390,height=844))
            snap("05-mobile")
            click("调整套餐")
            snap("06-mobile-library")
            click("取消")
            page.set_viewport_size(dict(width=1440,height=960))
            reload_page()
            click("添加第一位成员")
            add("本人", "0001", [(79,20,80)])
            click("继续添加成员")
            add("爱人", "0002", [(59,15,50)])
            click("全家录完了，核对总账")
            click("确认全家需求，生成方案")
            page.locator(".offer-choices").wait_for()
            page.locator(".offer-filter button", has_text="分两套办").click()
            expect(page.locator(".offer-filter button[aria-pressed=true]")).to_contain_text("分两套办")
            snap("07-family-options")
            page.set_viewport_size(dict(width=390,height=844))
            snap("08-family-narrow")
            page.set_viewport_size(dict(width=1440,height=960))
            page.get_by_label("下一页").click()
            expect(selected.locator(".offer-number")).to_have_text("37")
            page.locator(".offer-choices button").nth(3).click()
            expect(selected.locator(".offer-number")).to_have_text("40")
            click("查看方案与明细")
            expect(page.locator(".receipt")).to_contain_text("第 40 项")
            page.locator("dialog header button").last.click()
            page.locator(".offer-filter button",has_text="一套合办").click()
            expect(selected).to_contain_text("79 元")
            assert not errors, errors
            assert all(c.startswith(BASE) and "/api/agent" not in c for c in calls), calls
            print("Browser OK: real local API, individual, household, page 2, discount, mobile, PNG export",len(calls))
        except Exception:
            try:
                print(page.locator("body").inner_text()[-750:],errors)
                page.screenshot(path=str(DEST/"failure.png"))
            except Exception:
                pass
            raise
        finally:
            browser.close()


if __name__ == "__main__":
    verify()
