"""Generate five simulated monthly statements. The application never imports this file."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


OUTPUT = Path(__file__).resolve().parents[1] / "public" / "samples"
FONTS = Path("C:/Windows/Fonts")

# file, role, carrier, tail, fee, GB, minutes, note
HOUSEHOLD = (
    ("01-self", "本人", "移动", "0101", 139, 130, 450, "已含自家及出租房两处宽带"),
    ("02-partner", "爱人", "电信", "0202", 99, 70, 480, "已含父母家宽带"),
    ("03-father", "父亲", "联通", "0303", 49, 20, 260, "独立计费"),
    ("04-mother", "母亲", "广电", "0404", 89, 25, 210, "独立计费"),
    ("05-watch", "儿童手表", "移动", "0505", 10, 1, 25, "手表卡独立计费"),
)
COLORS = {"移动": "#007A86", "联通": "#BB3434", "电信": "#2854BD", "广电": "#673BA8"}


def create_bill(role, carrier, tail, fee, gb, minutes, note):
    paper = Image.new("RGB", (744, 942), "#EDF2F7")
    draw = ImageDraw.Draw(paper)
    ink, gray, accent = "#182844", "#44516A", COLORS[carrier]

    def label(x, y, text, size, fill=ink, bold=False, right=False):
        font = ImageFont.truetype(str(FONTS / ("msyhbd.ttc" if bold else "msyh.ttc")), size)
        draw.text((x, y), text, fill=fill, font=font, anchor="rm" if right else "lm")

    draw.rounded_rectangle((22, 24, 722, 918), radius=32, fill="white")
    draw.rounded_rectangle((22, 24, 722, 158), radius=32, fill=accent)
    draw.rectangle((22, 109, 722, 158), fill=accent)
    label(62, 90, f"中国{carrier}", 42, "white", True)
    label(678, 91, "模拟月账单", 30, "white", right=True)
    label(63, 214, "账期", 30, gray)
    label(678, 214, "2026年11月", 33, right=True)
    label(63, 301, "使用人", 30, gray)
    label(678, 301, role, 33, right=True)
    label(63, 388, "手机尾号", 30, gray)
    label(678, 388, tail, 33, right=True)
    draw.rounded_rectangle((48, 448, 696, 576), radius=18, fill="#F1F5FA")
    label(72, 510, "本期通信费", 33, ink, True)
    label(669, 510, f"{fee:.2f} 元", 43, accent, True, True)
    label(63, 642, "已用流量", 31, gray)
    label(678, 642, f"{gb} GB", 36, ink, True, True)
    label(63, 732, "通话时长", 31, gray)
    label(678, 732, f"{minutes} 分钟", 36, ink, True, True)
    draw.line((62, 802, 682, 802), fill="#DCE3F0", width=2)
    label(63, 853, note, 27, gray)
    return paper


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for slug, *values in HOUSEHOLD:
        create_bill(*values).save(OUTPUT / (slug + ".png"), optimize=True)
