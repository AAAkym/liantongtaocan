"""Local recognition of a single card and billing period. No network or disk cache."""
from __future__ import annotations

import io
import re
import threading
import unicodedata
from decimal import Decimal, ROUND_CEILING
from functools import lru_cache

from PIL import Image, ImageOps, UnidentifiedImageError

from .cmcc import flow_table

# CJK text frequently arrives split by recognition boxes, including 4+4 phone tails.
_MOBILE = re.compile(r"(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?(?:\d{4}|[*Xx•·]{3,5})[ -]?(\d{4})(?!\d)")
_ROLE = r"儿童手表|孩子手表|本人|自己|爱人|配偶|丈夫|妻子|妈妈|爸爸|父亲|母亲|孩子|儿子|女儿|爷爷|奶奶|外公|外婆|手表|主卡|副卡"
_NUM = r"(\d{1,9}(?:\.\d{1,9})?)"
_GAP = r"(?:总计|合计|共计|为|约|共|达|了|是|:|=|\s){0,6}"
_FLOW = r"(?:国内|全国|通用|移动|上网|共享|手机|总)?流量"
_VOICE = r"(?:国内|全国|普通|移动)?(?:语音|通话|通话时长|语音时长|通话时间|语音通话|通话分钟数)"
_USED = r"(?:实际已使用|实际使用|实际用量|实际用|已使用|已消耗|已使用量|已用量|已用|使用了|使用量|使用|消耗|累计使用|共使用|用了)"
_FLOW_UNIT = r"(GB|MB|KB|TB|G(?!网络|手机|套餐|服务|信号|卡|基站)|M|兆|吉)"
_VOICE_UNIT = r"(分钟数|分钟|MIN|分(?!钱)|小时|秒)"
_CURRENCY = r"[:=]?(?:人民币)?[¥￥]?"
_FEE_PRIMARY = (
    r"(?:本期|本月|当月|月度|当期)?(?:实际消费(?:金额)?|累计消费|消费总(?:额|计)|消费合计|消费金额|总消费|总费用|费用合计|账单总额|账单金额|账单合计|费用总计|话费合计)"
    r"|(?:本期|本月|当月|当期)(?:已)?(?:消费|费用|总计|合计|话费|通信费(?:用)?|通讯费(?:用)?)(?:金额)?"
    r"|(?<!语音)(?<!上网)(?<!套餐)(?<!短信)(?<!增值)(?<!外)(?:通信费|通讯费)(?:用)?"
)
_FEE_DUE = r"(?:本期|本月|当月|当期)?(?:应付|应缴|应交|应收|实付)(?:费用|金额|话费|总额|合计)?"
_FEE_SECONDARY = r"话费|月费用|月费|实际费用|账单总计|总计|合计"
_OCR_LOCK = threading.Lock()


def _redact(text: str) -> str:
    """Keep just the information needed to review OCR results locally."""
    safe = _MOBILE.sub(r"*******\1", text)
    safe = re.sub(r"(?:验证码|服务密码|短信密码|证件号码?|身份证号?|客户编号|账号|装机地址|住址|地址|用户姓名|真实姓名|姓名|联系人|机主)[^\n，,;；]*", "[个人信息已隐藏]", safe)
    safe = re.sub(r"((?:使用人|成员|用户名称|户名)\s*[:：]?\s*)(?![\s:：]|"+_ROLE+r")[^\s，,;；]+", r"\1[已隐藏]", safe)
    safe = re.sub(r"(?<![\d*])(?:\d{11,}[Xx]?|(?:\d{4} ){3}\d{4})(?!\d)", "[号码已隐藏]", safe)
    return re.sub(r"[\w.+-]+@[\w.-]+\.\w+", "[邮箱已隐藏]", safe)


def _choose(options, field, warnings):
    distinct = set(options)
    if len(distinct) > 1:
        warnings.append(f"出现多个{field}，请核对后填写。")
    return next(iter(distinct)) if len(distinct) == 1 else None


def _billing_month(text, warnings):
    date = r"(?<!\d)(20\d{2})[年./-](0?[1-9]|1[0-2])(?!\d)月?"
    labelled = re.findall(r"(?:账单月份|账单月|账单周期|账期|帐期|账单日期|账单|月份|结算周期|计费周期|计费月份|账单时间)[:：]?\s*" + date, text)
    labelled += re.findall(date + r"(?:月度?|份)?(?:话费|消费|通信|电子|月度)?账单", text)
    labelled += re.findall(r"(?:账期|月份|计费月|账单月份|账单)[:：]?\s*(20\d{2})(0[1-9]|1[0-2])(?!\d)", text)
    # A payment date or screenshot date is not evidence of the billing month.
    other = re.findall(date + r"(?![./-]\d|月?\d{1,2}日)", text)
    other += re.findall(date + r"\d{1,2}日(?:至|到|-)", text)
    return _choose((f"{year}-{int(month):02d}" for year, month in labelled or other), "账期", warnings)


def _fee(text, warnings):
    def amount(label):
        values = re.findall(r"(?:" + label + r")" + _GAP + r"(?:\(?元\)?)?" + _CURRENCY + r"\s*(\d{1,9}(?:\.\d{1,2})?)(?![\d.]|GB|MB|分钟|%)", text)
        return [float(v) for v in values]

    primary = amount(_FEE_PRIMARY) + amount(r"您本号码共消费|本号码共消费")
    primary += [float(v) for v in re.findall(r"(?:本月|本期|当月|当期)账单" + _GAP + _CURRENCY + _NUM + "元", text)]
    due = amount(_FEE_DUE)
    # Avoid reading a recharge, account balance, base rental or itemized line as total.
    supplemental = []
    for line in re.split(r"[,;。\n]", text):
        if not re.search(r"充值|余额|缴费|预存|月租|套餐月费|优惠|减免|赠送|欠费|剩余|已付|可用|设备分期", line):
            supplemental.extend(float(v) for v in re.findall(r"(?:^|[:：])(?:" + _FEE_SECONDARY + r")" + _GAP + _CURRENCY + _NUM + r"(?:元|$)", line))
    value = _choose(primary or due or supplemental, "本期费用", warnings)
    if due and not primary:
        warnings.append("仅识别到应付或实付金额，请核对是否含欠费、抵扣或其他费用。")
    if value is not None and any(x != value for x in amount(r"月租(?:费)?|套餐月费|套餐费|固定费")):
        warnings.append("本期通信费与套餐月租不同，请核对差额是否每月发生。")
    if re.search(r"分期|一次性|违约金|解约费|设备费|安装费", text):
        warnings.append("账单可能包含非经常性费用，请单独登记。")
    return value


def _usage(text, voice, warnings):
    unit, subject = (_VOICE_UNIT, _VOICE) if voice else (_FLOW_UNIT, _FLOW)
    patterns = [
        rf"{subject}(?:时长|总量)?{_USED}",
        rf"{_USED}(?:的)?(?:{subject})?(?:时长|总量)?",
    ]
    if voice:
        patterns.append(r"(?:实际通话(?:时长)?|已通话|累计通话|通话用量|语音用量|通话总时长|通话时长|语音通话时长|实际语音|拨打时长|主叫时长|通话时间|通话分钟数|通话)")
    else:
        patterns.append(r"(?:实际流量|流量使用情况|流量消耗|流量用量|流量实际使用量|上网流量用量)")
    label = "(?:" + "|".join(patterns) + ")"
    values = []
    factors = ({"小时": 60, "秒": Decimal(1)/60} if voice else
               {"TB": 1024, "KB": Decimal(1)/1048576, "MB": Decimal(1)/1024,
                "M": Decimal(1)/1024, "兆": Decimal(1)/1024})
    # A single "amount" can use multiple units, e.g. 3GB512MB or 1小时20分钟.
    amount = _NUM + r"\s*" + unit + r"(?![A-Z])"
    for clause in re.split(r"[,;。]", text):
        # Do not match the last words in phrases such as “剩余通话时长 80 分钟”.
        clause = re.sub(
            r"(?:剩余|可用|未用|套餐含|套餐内含|套餐内|套餐|包含|总额度|额度|赠送|结转|还可用|未|可|还能)"
            r"(?:的)?(?:国内|本地)?(?:通话总时长|通话时长|语音通话时长|语音时长|通话时间|通话分钟数|流量用量|通话|使用)",
            "余量", clause,
        )
        for triple in re.findall(label + _GAP + amount + r"(?:" + amount + r")?(?:" + amount + r")?", clause):
            values.append(sum(Decimal(n)*factors.get(u, 1) for n, u in zip(triple[::2],triple[1::2]) if n))
        for u, n in re.findall(label + r"[:：]?\s*[\[(]" + unit + r"[\])]" + _GAP + _NUM, clause):
            values.append(Decimal(n)*factors.get(u, 1))
        if voice:
            for h, m, s in re.findall(label + _GAP + r"(\d{1,4}):([0-5]\d):([0-5]\d)(?!\d)", clause):
                values.append(Decimal(h)*60 + Decimal(m) + Decimal(s)/60)
    raw = _choose(values, "已用通话时长" if voice else "已用流量", warnings)
    if raw is None:
        return None
    # The quote engine accepts whole minutes and 0.001 GB; never underestimate.
    rounded = raw.quantize(Decimal("1" if voice else "0.001"), rounding=ROUND_CEILING)
    if rounded != raw:
        warnings.append("通话时长已向上取整到分钟。" if voice else "已用流量按 1024 MB 为 1 GB 换算，向上取至 0.001 GB。")
    return int(rounded) if voice else float(rounded)


def parse_text(text: str) -> dict:
    """Extract only evidenced values. Missing or conflicting data is never zero-filled."""
    warnings = []
    source = unicodedata.normalize("NFKC", text).strip().replace("\r\n", "\n")
    if not source:
        warnings.append("没有识别到文字，请上传清晰的完整账单或手工补充。")
    compact = re.sub(r"[ \t]+", "", source).upper()
    compact = re.sub(r"(?<=\d),(?=\d{3}(?:[^\d]|$))", "", compact)
    carriers = re.findall(r"中国(移动|联通|电信|广电)|(?:CMCC|CHINAMOBILE)|(CHINAUNICOM)|(CHINATELECOM)|(CHINABROADNET)", compact)
    operator = [a or ("联通" if b else "电信" if c else "广电" if d else "移动") for a, b, c, d in carriers]
    if not operator:
        operator = re.findall(r"(?:^|运营商:?|所属运营商:?|(?:本人|爱人|妈妈|爸爸|父亲|母亲)的?)(移动|联通|电信|广电)(?=$|卡|账单|月账单|套餐|号码|[ ,，:])", compact, re.M)
    carrier = _choose(operator, "运营商", warnings)
    roles = re.findall(r"(?:使用人|使用者|成员|称呼|关系|角色|家人|持卡人|归属人|用户)[:：]?\s*(" + _ROLE + ")", compact)
    if not roles:
        roles = re.findall(r"(?:^|[,，])(" + _ROLE + r")(?=的?中国|的?(?:移动|联通|电信|广电)|$|[,，:])", compact, re.M)
    name = _choose(roles, "成员", warnings)
    tails = _MOBILE.findall(source) + _MOBILE.findall(compact)
    tails += re.findall(r"(?:尾号|末四位|后四位|后4位|尾数|号码后四位|[*X•·]{3,})[:：]?\s*(\d{4})(?!\d)", source.upper())
    phone = _choose(tails, "号码尾号", warnings)
    month = _billing_month(compact, warnings)
    incomplete = re.search(r"实时费用仅供参考|截至今[日天]|尚未出账|未出账|实时(?:话费|费用|消费|账单)|当前用量|实时用量|截至目前", compact)
    if incomplete:
        warnings.append("这是未完整出账的数据，请补充已结束账期的账单。")
        month = None
    cmcc_table = all(x in compact for x in ("套餐内流量","总流量","当月使用量"))
    fee = None if cmcc_table else _fee(compact, warnings)
    gb = flow_table(compact, warnings) if cmcc_table else _usage(compact, False, warnings)
    minutes = _usage(compact, True, warnings)
    if "共享" in compact or "副卡" in compact or "统付" in compact:
        warnings.append("请核对共享总量、副卡和主账单的包含关系，避免重复计算。")
    if "宽带" in compact:
        warnings.append("请核对宽带费用是否已包含在账单中。")
    missing = [label for value, label in [(month, "账期"), (fee, "本期通信费"), (gb, "已用流量"), (minutes, "实际通话时长")] if value is None]
    if missing:
        warnings.append("需补充或核对" + "、".join(missing) + "。")
    return dict(carrier=carrier, name=name, phone=phone, month=month, fee=fee, gb=gb, minutes=minutes, text=_redact(source), warnings=warnings)


@lru_cache(maxsize=1)
def _engine():
    # Lazy import lets manual entry and pasted text continue on machines without ONNX.
    from rapidocr_onnxruntime import RapidOCR
    return RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1, use_cls=False)


def _rows(boxes):
    """Join left/right key-value cells before parsing OCR lines."""
    spans = []
    for points, word, confidence in boxes:
        xs, ys = zip(*points)
        spans.append(((min(ys)+max(ys))/2, (min(xs)+max(xs))/2, max(ys)-min(ys), word))
    rows = []
    for center, x, height, word in sorted(spans):
        if not rows or abs(center - rows[-1][0]) > 0.45 * max(rows[-1][1], height):
            rows.append((center, height, []))
        rows[-1][2].append((x, word))
    # Some usage pages put three numbers over labels (“总量 | 已用 | 剩余”).
    # Pair them by horizontal centres only if all columns line up.
    lines = []
    i = 0
    while i < len(rows):
        y, height, cells = rows[i]
        cells = sorted(cells)
        if i + 1 < len(rows) and len(cells) >= 2:
            y2, height2, next_cells = rows[i + 1]
            next_cells = sorted(next_cells)
            pairs = list(zip(cells, next_cells))
            if (len(cells) == len(next_cells) and y2 - y <= 3 * max(height, height2)
                    and all(abs(a[0] - b[0]) <= 2 * max(height, height2) for a,b in pairs)):
                for labels, amounts in ((cells, next_cells), (next_cells, cells)):
                    if (all(not re.search(r"\d", w) for _, w in labels)
                            and all(re.search(r"\d", w) for _, w in amounts)
                            and any("用" in w or "剩余" in w for _, w in labels)):
                        lines.extend(a[1] + " " + b[1] for a, b in zip(labels, amounts))
                        i += 2
                        break
                if i >= len(rows) or rows[i][0] != y:
                    continue
        lines.append(" ".join(w for _, w in cells))
        i += 1
    return "\n".join(lines)


class SensitivePage(ValueError):
    """Do not return authentication screens or itemized call records to the UI."""


def recognize_image(data: bytes) -> dict:
    """Decode in memory only. Invalid formats raise ValueError with a user-safe message."""
    if not data or len(data) > 12 * 1024 * 1024:
        raise ValueError("请上传不超过 12 MB 的有效账单图片。")
    try:
        with Image.open(io.BytesIO(data), formats=("PNG", "JPEG", "WEBP")) as image:
            w, h = image.size
            if w*h > 20_000_000 or min(w, h) < 32 or max(w,h) > min(w,h)*12:
                raise ValueError("图片尺寸不适合识别，请截取单张账单后再上传。")
            image = ImageOps.exif_transpose(image)
            if image.mode in ("RGBA", "LA", "P"):
                rgba = image.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
            else:
                image = image.convert("RGB")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise ValueError("无法打开图片，请上传完整的 PNG、JPG 或 WebP 文件。") from exc
    with _OCR_LOCK:
        boxes, _ = _engine()(image)
    boxes = boxes or []
    text = _rows(boxes)
    if re.search(r"验证码|动态密码|服务密码|短信登录|登录密码|扫码登录|对方号码|对端号码|通话详单|主叫号码|被叫号码", re.sub(r"\s+", "", text)):
        raise SensitivePage("检测到登录或详单内容。请只截取月账单及用量汇总区域。")
    result = parse_text(text)
    if any(score < 0.83 for _, word, score in boxes if any(c.isdigit() for c in word)):
        result["warnings"].insert(0, "部分数字识别可信度较低，请对照原图核对。")
    return result
