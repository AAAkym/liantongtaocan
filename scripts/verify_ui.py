"""Real Chromium verification against the local build. Writes only synthetic case screenshots."""
from pathlib import Path
import json
import os
from io import BytesIO
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright, expect
from PIL import Image

BASE=Path(__file__).resolve().parents[1]
DEST=BASE/'.work'/'checks'/'excel-regression'
DEST.mkdir(exist_ok=True,parents=True)
URL='http://127.0.0.1:8766/'
SAMPLES=BASE/'public'/'samples'
expect.set_options(timeout=20000)


def verify():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=os.environ.get('CHROME_CHANNEL','chrome'),headless=True,
            args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        page=browser.new_page(viewport={'width':1440,'height':900},device_scale_factor=1)
        js_errors=[]
        page.on('pageerror',lambda e:js_errors.append(str(e)))
        page.on('console',lambda m:js_errors.append(m.text) if m.type=='error' else None)
        page.set_default_timeout(20000)
        req=[]
        page.on('request',lambda r:req.append(r.url) if r.url.startswith('http') else None)
        def click(label):
            page.get_by_text(label,exact=True).last.click()
        def recommend(single=False):
            click('全家录完了，核对总账')
            click('确认只算这一张，生成方案' if single else '确认全家需求，生成方案')
        def snap(name):
            page.mouse.move(4,4)
            page.wait_for_timeout(440)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'),name
            page.screenshot(path=str(DEST/(name+'.png')))
        def say(text):
            page.locator('textarea').fill(text)
            page.locator('textarea').press('Enter')
        def price(value):
            expect(page.locator('.pricebar strong')).to_have_text('¥'+str(value))
        def original_products():
            # The historical five-person regression uses the six-row workbook.
            page.locator('nav button').nth(1).click()
            click('原 Excel 六款')
            click('使用所选套餐')
            expect(page.locator('nav b')).to_have_text('6')
        def clear():
            click('新建咨询')
            click('清空并新建')
            expect(page.locator('.sample')).to_be_visible()
            assert not page.locator('.message').count()
        page.goto(URL+'?mode=local')
        expect(page.locator('nav b')).to_have_text('28')
        original_products()
        page.wait_for_timeout(1250)
        snap('01-home')
        canvas=page.locator('canvas.house')
        expect(canvas).to_be_visible()
        before=canvas.screenshot()
        canvas.press('ArrowRight')
        page.wait_for_timeout(330)
        assert canvas.screenshot()!=before
        page.get_by_title('重置视角').click()
        click('体验五口之家示例')
        expect(page.locator('dialog')).to_be_visible()
        assert sum(u.endswith('/api/recognize') for u in req)==5
        snap('02-recognize')
        click('确认并加入家庭')
        expect(page.locator('.metrics strong')).to_have_text(['386','246','1,425'])
        snap('03-summary')
        recommend()
        price(298)
        snap('04-recommend')
        choices=page.locator('.offer-choices button')
        choices.nth(2).click()
        expect(choices.nth(2)).to_have_attribute('aria-pressed','true')
        choices.first.click()
        price(298)
        click('查看方案与明细')
        expect(page.locator('.receipt')).to_contain_text('3,576')
        with page.expect_download() as dl:
            click('保存长图')
        dl.value.save_as(DEST/'05-saved.png')
        with Image.open(DEST/'05-saved.png') as im:
            assert im.height>im.width
        page.keyboard.press('Escape')
        click('爸妈不转了')
        expect(page.locator('.proposal')).to_contain_text('父亲')
        snap('06-confirm')
        click('确认调整')
        recommend()
        price(436)
        snap('07-lock')
        say('删掉出租房宽带')
        click('确认调整')
        recommend()
        price(327)
        page.locator('nav button').nth(1).click()
        template=BASE/'data'/'catalog.xlsx'
        book=load_workbook(template)
        for i in range(2,8):
            book.active.cell(i,8).value='18元/月,1000M'
        buf=BytesIO()
        book.save(buf)
        book.close()
        page.locator('dialog input[type=file]').set_input_files({
            'name':'试算变体.xlsx','mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'buffer':buf.getvalue()})
        expect(page.locator('.tariff-top')).to_contain_text('试算变体.xlsx')
        page.locator('.tariff-row button').first.click()
        expect(page.locator('.tariff-detail')).to_contain_text('18元/月,1000M')
        click('返回套餐列表')
        snap('08-library')
        click('使用所选套餐')
        recommend()
        price(335)
        click('上一版')
        price(327)
        click('上一版')
        price(436)
        clear()
        # Separate path. Upload a new single image without using the demo action.
        original_products()
        page.locator('input[type=file]').first.set_input_files(SAMPLES/'02-partner.png')
        expect(page.locator('dialog')).to_be_visible()
        click('确认并加入家庭')
        expect(page.locator('.metrics strong')).to_have_text(['99','70','480'])
        recommend(single=True)
        price(139)
        clear()
        # A non-template billing text with an allowance, actual usage and recharge.
        say('中国广电 账单月份2026年11月 使用人：母亲\n本期通信费107.50元 充值200元\n套餐含100GB 已用流量33.5GB 实际通话128分钟')
        expect(page.locator('dialog')).to_be_visible()
        click('确认并加入家庭')
        expect(page.locator('.metrics strong')).to_have_text(['107.5','33.5','128'])
        clear()
        page.set_viewport_size({'width':390,'height':844})
        original_products()
        snap('09-mobile')
        say('本人移动，139元，130GB，450分钟')
        click('确认调整')
        expect(page.locator('.summary-box')).to_contain_text('139 元')
        snap('10-mobile-summary')
        recommend(single=True)
        price(139)
        snap('11-mobile-offer')
        click('家庭全景')
        snap('12-mobile-house')
        assert all(u.startswith(URL) for u in req),set(req)
        assert not js_errors,js_errors
        print(json.dumps({'requests':len(req),'ocrCalls':sum('/api/recognize' in u for u in req),'screenshots':len(list(DEST.glob('*.png'))),'browserErrors':js_errors,'monthly':[298,436,327,335,327,436],'nonDemo':[99,70,480],'pasted':[107.5,33.5,128]}))
        browser.close()

if __name__=='__main__':
    verify()
