"""Run with .venv\\Scripts\\python.exe -m unittest discover -s tests -p test_recognize.py."""
import io
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from backend.recognize import _rows, parse_text, recognize_image


ROOT = Path(__file__).resolve().parents[1]
FONT = Path("C:/Windows/Fonts/msyh.ttc")


class RecognitionTests(unittest.TestCase):
    def check(self, result, **expected):
        self.assertEqual({k: result[k] for k in expected}, expected, result)

    def test_actual_only_and_no_recharge(self):
        result = parse_text("中国联通 2026年11月 包含100 GB,已用70GB,剩余30 GB\n"
                            "月租99元，本期通信费119.50元，充值200元。实际通话480分钟")
        self.check(result, carrier="联通", gb=70, fee=119.5, minutes=480, month="2026-11")
        self.assertTrue(any("月租" in w for w in result["warnings"]))

    def test_missing_is_not_zero(self):
        for text in ("套餐月费89元，含100GB，剩余20GB，剩余通话时长140分钟",
                     "余额100元\n充值话费30元\n未使用21GB\n还可使用21GB\n可通话300分钟",
                     "套餐含通话时长300分钟，可用100GB", "已付79元，欠费10元，余额20元",
                     "已使用5G网络服务，套餐内通话1000分钟"):
            self.check(parse_text(text), fee=None, gb=None, minutes=None)
        self.check(parse_text("通信费0.00元\n已用流量0GB\n已用语音0分钟"), fee=0, gb=0, minutes=0)

    def test_non_total_price_and_invoice_total(self):
        self.check(parse_text("本月账单 119元 其中语音通信费19元 月租100元"), fee=119)
        self.check(parse_text("本期通信费 128元，已付 100元，应付金额28元，余额18元"), fee=128)
        self.check(parse_text("语音通信费 19 元 套餐外通信费 5 元"), fee=None)
        self.check(parse_text("中国电信 2026-09 应付金额:128.10元"), fee=128.1)

    def test_units_and_position(self):
        self.check(parse_text("爱人的电信号码 158****8399，账单月份 2026-07\n"
                              "通话时长 01:20:00\n使用量 1,024 MB\n本月费用 69 元"),
                   name="爱人", carrier="电信", phone="8399", gb=1, minutes=80, month="2026-07", fee=69)
        self.check(parse_text("国内流量已用 2GB 512MB\n实际通话 2小时 15分钟 10秒"), gb=2.5, minutes=136)
        self.check(parse_text("已用流量（GB） 3.15\n语音已用（分钟） 310"), gb=3.15, minutes=310)
        self.check(parse_text("已用流量: 31 MB"), gb=0.031)

    def test_incomplete_or_conflicting(self):
        conflict = parse_text("共享流量全家已用 120 GB，副卡已用 30 GB")
        self.check(conflict, gb=None)
        self.assertTrue(any("共享" in w for w in conflict["warnings"]))
        self.check(parse_text("中国广电 2026年11月，截至今日 已用60GB"), month=None)
        self.check(parse_text("中国移动 2026-11 账单\n中国电信 2026-10 账单"), month=None, carrier=None)
        self.check(parse_text("充值日期 2026-11-13"), month=None)
        self.check(parse_text("本期通信费79元\n本期通信费89元"), fee=None)

    def test_redaction(self):
        result = parse_text("中国电信 133 1234 8080\n机主：王晓春\n验证码：123456\n"
                            "使用人 李小明\n证件号码 991200010001234567\n地址：测试路甲号")
        for sensitive in ("133", "王晓春", "123456", "李小明", "9912", "测试路"):
            self.assertNotIn(sensitive, result["text"])
        self.check(result, phone="8080", name=None)

    def test_rejected_file(self):
        with self.assertRaises(ValueError):
            recognize_image(b'not_an_image')

    def test_aligned_ocr_columns(self):
        def cell(left, top, text):
            points = [(left, top), (left+80, top), (left+80, top+32), (left, top+32)]
            return (points, text, 0.99)
        for top, bottom in ((0, 60), (60, 0)):
            grid = [cell(40, top, "套餐总量"), cell(160, top, "已用"), cell(280, top, "剩余"),
                    cell(40, bottom, "128GB"), cell(160, bottom, "83GB"), cell(280, bottom, "45GB")]
            self.check(parse_text(_rows(grid[::-1])), gb=83)

    def test_actual_five_pngs(self):
        files = [
            ("01-self", "移动", "本人", "0101", 139, 130, 450),
            ("02-partner", "电信", "爱人", "0202", 99, 70, 480),
            ("03-father", "联通", "父亲", "0303", 49, 20, 260),
            ("04-mother", "广电", "母亲", "0404", 89, 25, 210),
            ("05-watch", "移动", "儿童手表", "0505", 10, 1, 25),
        ]
        totals = [0, 0, 0]
        for slug, carrier, name, phone, fee, gb, minutes in files:
            result = recognize_image((ROOT / "public" / "samples" / f"{slug}.png").read_bytes())
            self.check(result, name=name, carrier=carrier, phone=phone, month="2026-11", fee=fee, gb=gb, minutes=minutes)
            for i, key in enumerate(("fee", "gb", "minutes")):
                totals[i] += result[key]
        self.assertEqual(totals, [386, 246, 1425])

    @unittest.skipUnless(FONT.exists(), "The Windows test font is unavailable")
    def test_f08_changed_bill(self):
        from scripts.create_samples import create_bill
        changed = create_bill("母亲", "广电", "0404", 89, 20, 210, "独立计费")
        stream = io.BytesIO()
        changed.save(stream, "PNG")
        self.check(recognize_image(stream.getvalue()), name="母亲", carrier="广电", phone="0404",
                   month="2026-11", fee=89, gb=20, minutes=210)

    @unittest.skipUnless(FONT.exists(), "The Windows test font is unavailable")
    def test_new_jpeg_and_webp_ocr(self):
        # Different layouts and values from the public example cards; no file names sent.
        def photo(lines, fmt):
            im = Image.new("RGB", (670, len(lines) * 80 + 60), "#FFFFFF")
            draw = ImageDraw.Draw(im)
            for i, line in enumerate(lines):
                draw.text((45, 30 + i*80), line, font=ImageFont.truetype(str(FONT), 36), fill="#15294A")
            stream = io.BytesIO()
            im.save(stream, fmt, quality=94)
            return recognize_image(stream.getvalue())

        fee = photo(["中国电信", "账期 2026年08月", "号码尾号 8829", "本月消费 107.50 元", "充值金额 200 元"], "JPEG")
        self.check(fee, carrier="电信", month="2026-08", phone="8829", fee=107.5, gb=None, minutes=None)
        usage = photo(["中国电信", "号码尾号 8829", "2026年08月", "套餐总量 200 GB",
                       "流量已使用 33.5 GB", "语音已用 128 分钟", "剩余通话时长 372 分钟"], "WEBP")
        self.check(usage, carrier="电信", month="2026-08", phone="8829", fee=None, gb=33.5, minutes=128)


if __name__ == "__main__":
    unittest.main()
