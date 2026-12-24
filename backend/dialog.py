"""Offline Chinese instructions for the household worksheet.

The result of a 'change' is a *proposal*. The caller confirms it before replacing
the worksheet. There is no conversation state or access to other consultations.
"""

import re
import unicodedata
from copy import deepcopy
from datetime import date
from decimal import Decimal

from cn2an import cn2an

from .billing_details import DETAILS_REQUEST, describe
from .tariffs import library
from .advisor import (
    COMMON,
    LABELS,
    LINE_KINDS,
    REGIONS,
    Note,
    Review,
    card_title,
    cents,
    notes,
    put,
    shift,
)


class Ask(ValueError):
    """A missing detail would change the quote. Leave the whole sheet intact."""


ROLES = {
    "本人": ("本人", "我本人", "自己", "我自己", "我"),
    "爱人": ("爱人", "老婆", "老公", "妻子", "太太", "丈夫", "对象", "配偶", "媳妇"),
    "父亲": ("父亲", "爸", "爸爸", "老爸"),
    "母亲": ("母亲", "妈", "妈妈", "老妈"),
    "儿童手表": ("儿童手表", "儿童手表卡", "电话手表", "手表", "手表卡", "孩子的手表", "孩子手表"),
    "孩子": ("孩子", "小孩", "小朋友"),
}
ALIASES = {alias: key for key, names in ROLES.items() for alias in names}
GROUPS = {"父母": ("父亲", "母亲"), "爸妈": ("父亲", "母亲"), "爸爸妈妈": ("父亲", "母亲"),
          "夫妻": ("本人", "爱人"), "夫妻俩": ("本人", "爱人")}
LOCATIONS = {"爸妈家": "父母家", "父母家": "父母家", "父母那边": "父母家", "爸妈那边": "父母家",
             "老家": "老家", "出租房": "出租房", "租房": "出租房", "自家": "自家",
             "自己家": "自家", "我家": "自家", "家里": "自家"}
MODE_LABEL = {"join": "参与新套餐", "flex": "可调整", "keep": "保留原服务"}
CARRIERS = r"移动|联通|电信|广电"
REMOVE = r"移除|删掉|删除|去掉|减掉|取消|撤掉|拆掉|不要了|不需要了"
ADD = r"新装|加装|新增|新加|再装|添加|增加|加一|加1(?!\d)|再加|装一|装1(?!\d)"
HELP = "可以上传账单，或输入「我用移动，139 元，130 GB，450 分钟」。也可以说「爸妈不转了」「父母家宽带升千兆」「帮我推荐」、「帮我做个家庭体检」或「撤回」。"


def _alternatives(items):
    return "|".join(re.escape(s) for s in sorted(set(items), key=lambda s: (-len(s), s)) if s)


def _normalize(text):
    def number(match):
        digits = match[0]
        try:
            return str(cn2an(digits, "smart"))
        except ValueError:
            return digits

    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text.replace("\\n", ",").replace("\n", ",")).lower())
    # Common speech transcripts have no sentence boundaries. Split an
    # address after a carrier, and a member declaration after a line.
    people = _alternatives([*ALIASES, *GROUPS])
    where = _alternatives(LOCATIONS)
    text = re.sub(rf"({CARRIERS}|不转了?|不换运营商|保留原套餐)(?:还有|和|以及|另外)?(?=(?:{where}).{{0,8}}(?:宽带|\d+兆))", r"\1,", text)
    text = re.sub(rf"(宽带|\d+兆)(?:还有|以及)?(?=(?:{people})(?:用|是|不转|可转|{CARRIERS}))", r"\1,", text)
    text = re.sub(rf"({CARRIERS})(?:还有|以及|和)?(?=(?:{people})(?:用|是|不转|可转|{CARRIERS}))", r"\1,", text)
    text = text.replace("个宽带", "条宽带")
    text = re.sub(r"(?<=[零一二两三四五六七八九十百千万\d])个g", "g", text)
    text = re.sub(r"(?<![一二两三四五六七八九十百\d])千兆", "1000兆", text)
    text = re.sub(r"[零〇一二两三四五六七八九十百千万点]{1,16}(?=元|块|分钟|分|g|兆|m|条|处|张|月|个月)", number, text)
    text = re.sub(r"(?<!\d)1\d{10}(?!\d)", lambda m: "尾号" + m[0][-4:], text)
    text = re.sub(r"(?:我|我的)(?=父母|爸|妈|父亲|母亲|爱人|对象|老公|老婆|孩子|太太|妻子|丈夫)", "", text)
    text = re.sub(r"从\d+(?:\.\d+)?(?:元|块|gb?|分钟|兆|m)(?=(?:改|更正|修正|调|升)(?:为|成|到))", "", text)
    text = re.sub(r"(?:不是|误写成|错写成)\d+(?:\.\d+)?(元|块|gb?|分钟)[,;]?(?=(?:应该是|正确是|是|改成|改为)\d+(?:\.\d+)?\1)", "", text)
    text = re.sub(r"(\d+(?:\.\d+)?(元|块|gb?|分钟))[,;]?不是\d+(?:\.\d+)?\2", r"\1", text)
    return re.sub(r"(宽带)[,;](?=\d+(?:m|兆))", r"\1", text)


def _apply_line(text, lines, changes, unchanged, questions):
    """Read a named address, never silently drop or invent a different line."""
    labels = [line["name"] for line in lines]
    places = dict(LOCATIONS)
    places.update({label: label for label in labels})
    hits = re.findall(_alternatives(places), text)
    targets = list(dict.fromkeys(places[h] for h in hits))
    speed = set(re.findall(r"(?<![\d.-])(\d{1,6})(?:m(?:bps)?|兆)", text))
    if len(speed) > 1:
        raise Ask("请分开说每处宽带的速率，例如「自家 1000 兆，父母家 500 兆」。")
    rate = int(speed.pop()) if speed else None
    if rate == 0 or re.search(r"-\d+(?:m|兆)", text):
        raise Ask("请填写大于零的宽带速率，例如 500 兆。")
    count = re.search(r"(\d+)(?:处|条)", text)
    count = int(count[1]) if count and "各" not in text else None
    if targets and re.search("不动|别动|保持不变|不变", text):
        if any(p not in labels for p in targets):
            raise Ask("请确认原线地点，清单里还没有" + "、".join(p for p in targets if p not in labels) + "宽带。")
        unchanged.extend(p + "宽带保持不变" for p in targets)
        return
    if re.search(r"(?:别|不要|不用|不能|不想)(?:再)?(?:动|改|升|降|调|删|去|取消|移除)", text):
        raise Ask("请确认是保持宽带现状，还是移除某一条线路。")
    remove = bool(re.search(REMOVE + r"|不装|不用|不要|不需要|不留|取消|去除", text))
    add = bool(re.search(ADD, text))
    every = bool(re.search(r"全家|全部|所有|都|每处|每条|一律|全改|全升", text))
    if len(labels) > 1 and hits == ["家里"]:
        raise Ask("这里的“家里”是指哪一处？请指定" + "、".join(labels) + "中的一处和目标速率。")
    if hits == ["家里"] and len(labels) == 1:
        targets = labels
    if not targets and count is not None and 0 < count < len(lines) and not (add or remove):
        names = "、".join(labels)
        example = "和".join(labels[:count])
        raise Ask(f"目前有{names}共 {len(lines)} 处。想保留哪 {count} 处？可以说「只保留{example}宽带」。")
    if re.search(r"(?:只|仅)(?:保)?留", text):
        if not targets or not set(targets).issubset(labels):
            raise Ask("请说明要保留哪处已有宽带。")
        for line in lines.copy():
            if line["name"] not in targets:
                changes.append(f"移除{line['name']}宽带")
                lines.remove(line)
        if rate is None:
            return
        count = None
    operator = re.search(CARRIERS, text)
    separate = re.search(r"单交|单独|另交|独立", text)
    included = re.search(r"已含|包含在|算在|含在", text)
    change = re.search(r"替换|换掉|换成|改办|换新", text)
    retain = re.search(r"继续用|留原线|保留原线|原线保留|原样保留|保留原宽带|不换", text)
    detail = operator or separate or included or change or retain
    pending = any(l["name"] in targets and l.get("action") == "pending" for l in lines)
    mentioned = len(targets) == 1 and targets[0] not in labels and not add and not re.search("升级|升至|改到|升到|要装|需要", text)
    if (not remove and targets and count in (None, len(targets)) and (detail or pending or not rate or mentioned)
            and not re.search(r"(?:只|仅)(?:保)?留", text)):
        for target in targets:
            item = next((l for l in lines if l["name"] == target), None)
            created = not item
            if not item:
                item = dict(name=target, speed=rate or 0, action="new" if add else "pending")
                lines.append(item)
                changes.append("登记" + target + (operator[0] if operator else "") + "宽带" + (f" {rate} 兆" if rate else "（速率待补）"))
                if target == "老家" and "父母家" in labels:
                    questions.append("老家和父母家是同一处吗？请核对地点，避免重复")
            elif not detail and not pending:
                if re.search(r"改速|提速|升级|升到|调到|降到", text):
                    raise Ask("请告诉我目标速率，例如「自家宽带升级到 1000 兆」。")
                unchanged.append(target + "宽带保持不变")
                continue
            before = item.copy()
            if operator:
                if item.get("carrier") and item["carrier"] != operator[0]:
                    raise Ask(target + "原运营商与登记不一致，请核对原线及目标运营商。")
                item["carrier"] = operator[0]
            if rate:
                item["speed"] = rate
            if retain or change or add:
                item["action"] = "keep" if retain else "replace" if change else "new"
            if separate and included:
                raise Ask(target + "原宽带是单独付费，还是已经包含在一份账单内？")
            if separate:
                item["billing"] = "independent"
                fee = _fields(text).get("fee")
                if fee is not None:
                    item["oldFee"] = fee
            if included:
                item["billing"] = "included"
            if item != before and (not created or retain or change or add or separate or included):
                status = {"new":"新装", "replace":"替换", "keep":"保留原线"}.get(item.get("action"), "去留待确认")
                info = f" {item['speed']} 兆" if item.get("speed") else ""
                if item.get("billing") == "independent" and item.get("oldFee") is not None:
                    info += f"，原月费单交 {item['oldFee']} 元"
                if item.get("billing") == "included":
                    info += "，费用已含"
                changes.append(target + "宽带" + status + info)
            if item.get("action") == "pending":
                questions.append(target + "宽带是继续用原线、替换还是新装")
            if not item.get("speed"):
                questions.append(target + "需要多少兆")
            if item.get("action") != "new" and item.get("billing") not in ("included","independent"):
                questions.append(target + "原来单独付费吗？还是已经含在某张账单里")
        return
    if not remove and not add and not rate and count in (None, len(lines)):
        if re.search(r"改速|提速|升级|升到|调到|降到", text):
            raise Ask("请告诉我目标速率，例如「自家宽带升级到 1000 兆」。")
        return
    if not hits and (count == 0 or (remove and re.fullmatch(r"(?:把)?(?:不要|不用|不需要|取消|去掉|删除|移除)宽带(?:了)?", text))):
        every, remove = True, True
    if not (remove or add) and count not in (None, len(lines)) and len(targets) != count:
        raise Ask(f"目前有 {len(lines)} 条宽带。要改为 {count} 条，请逐处说明地点和速率，例如「自家新增千兆宽带」。")
    if not targets:
        if not add and (every or len(labels) == 1 or count == len(lines)):
            targets = labels
        if not targets:
            choices = "、".join(labels) or "自家、父母家、出租房"
            raise Ask(f"请说明是哪一处宽带（{choices}），新增时请一起说速率。")
    for target in targets:
        item = next((line for line in lines if line["name"] == target), None)
        if remove:
            if not item:
                raise Ask(f"清单里没有{target}的宽带，请核对地址。")
            lines.remove(item)
            changes.append(f"移除{target}宽带")
        elif rate is None:
            raise Ask(f"{target}需要多快的宽带？例如「{target}加一条 500 兆宽带」。")
        elif item:
            if add and "改" not in text:
                raise Ask(f"{target}已有一条宽带。若想调整速率，请说「{target}宽带改为 {rate} 兆」。")
            if item["speed"] != rate:
                changes.append(f"{target}宽带 {item['speed']} → {rate} 兆")
                item["speed"] = rate
        elif add or re.search("需要|要装|各|装上", text):
            lines.append({"name": target, "speed": rate})
            changes.append(f"新增{target} {rate} 兆宽带")
        else:
            raise Ask(f"当前没有{target}宽带。确认新增时，请说「{target}新增 {rate} 兆宽带」。")


def _mode(text):
    if _RETAIN.search(text) and not re.search(r"不换号|保留号码|不转不行", text):
        return "keep"
    if re.search("别解锁|不要解锁|不同意转|取消.{0,6}转网|(?:不想让|不希望|不打算|不考虑).{0,8}(?:换|动|转|改)|不能调整", text):
        return "keep"
    if re.search("解锁|(?:解除|取消).{0,10}锁定|不锁定|可调整|可以调整|都行|灵活|可转网|可以转|允许调整|放开|可换|可以换|可(?:以)?携号转网", text):
        return "flex"
    if re.search("保留.{0,8}(?:原号|号码|手机号)|保号|号(?:码)?不变|不换号|号不换", text) and not re.search("不转|不(?:愿意?|想|打算)?换运营商|原套餐", text):
        raise Ask("保留号码也能选择携号转网。请说明要保留原套餐，还是可以转网。")
    if re.search(r"(?:别让|别给|不考虑|不要让|不要给).{0,10}(?:动|换|转)|"
                 r"保留(?!原?号)|保持(?:原|不)|维持原|锁定|不参与|不参加|不加入|"
                 r"(?:别|不|不用|不要|不能|不想|不愿|不可以|不允许|不需要)(?:再|动他们的)?(?:换|转|迁|动|变|调整|改|携转|改动)|照旧|用原", text):
        return "keep"
    if re.search(r"参加|参与|加入|一起(?:转|办|换|调)|合办|必须(?:换|转)|改办|重新办|也转|要转|纳入|一起算进|想换|转网|转联通", text):
        return "join"
    return None


def _period(text, rows, default):
    periods = set()
    for hit in re.finditer(r"(?:(20\d\d)[-/年])?(\d{1,2})月|(?:(20\d\d)[-/年])(\d{1,2})(?!\d)", text):
        year, number = hit[1] or hit[3], int(hit[2] or hit[4])
        if not 1 <= number <= 12:
            raise Ask("账期月份应为 1 到 12 月。")
        if not year:
            candidates = [b["month"] for b in rows if (b.get("month") or "").endswith(f"-{number:02d}")]
            if len(candidates) > 1:
                raise Ask("同月有多个年份，请说明完整账期。")
            year = (candidates[0] if candidates else default).split("-")[0]
            if not candidates and number > int(default[-2:]) and number - int(default[-2:]) >= 10:
                year = str(int(year) - 1)
        periods.add(f"{year}-{number:02d}")
    if len(periods) > 1:
        raise Ask("请一次修改一个账期，例如「妈妈 11 月用了 20 GB」。")
    return next(iter(periods), max((r["month"] for r in rows if r.get("month")), default=default))


def _fields(text):
    """Only use explicit spend/consumption, never the allowance or top-up."""
    found = {}
    if re.search(r"(?:不是|不对|没有用到|不到|没到|不足|超过|大于|小于|少于)\d+(?:\.\d+)?(?:元|块|gb?|分钟)", text):
        raise Ask("请说明确认后的实际数值，例如「妈妈实际用了 20 GB」。")
    if re.search("再加|多加|增加了|减少了|再减|加上|减去|少了|多了|涨了", text) and re.search(r"\d+(?:元|g|分钟)", text):
        raise Ask("请说明调整后的总量，例如「妈妈本月一共用了 20 GB」。")
    pattern = r"(?<![\d.])(-?\d+(?:\.\d+)?)(元|块钱?|gb|g(?![a-z])|分钟|分(?!钱))"
    for hit in re.finditer(pattern, text):
        val, unit = hit.groups()
        key = "fee" if unit.startswith(("元", "块")) else "gb" if unit.startswith("g") else "minutes"
        prefix = text[:hit.start()]
        flags = re.findall(r"已用|用了|用掉|消耗|实际|拨打|打了|通话了|本期|应付|改成|改为|修正|"
                           r"套餐(?:每月)?(?:含|有|共|送|带|内)?|月费|月租|已消费|通信费|包含|内含|赠送|可用|总量|余量|流量包还有|通话还有|还有(?=\d+(?:g|分钟))|还剩|剩余|剩下|余额|充值|充了|预存|减免|优惠|上限|额度|定向", prefix)
        if flags and flags[-1] not in {"已用", "用了", "用掉", "消耗", "实际", "拨打", "打了", "通话了",
                                       "本期", "应付", "改成", "改为", "修正", "月费", "月租", "已消费", "通信费"}:
            continue
        suffix = text[hit.end():]
        if re.match(r"的?套餐|是?额度|剩余量|充值|定向", suffix):
            continue
        if key == "gb" and unit == "g" and val in ("4", "5") and re.match(r"网络|信号|手机|套餐|卡", suffix):
            continue
        value = float(val)
        if not 0 <= value <= 1_000_000 or (key == "minutes" and not value.is_integer()):
            raise Ask("费用、已用流量和通话需为非负数，分钟数请用整数。")
        if key in found and found[key] != value:
            raise Ask("同一人有两个不同数值，请标明成员、账期和最终采用的用量或费用。")
        found[key] = int(value) if value.is_integer() else value
    return found


def _subjects(text, cards):
    """Separate repeated member data, keeping grouped instructions together."""
    names = list(ALIASES) + list(GROUPS) + [c["name"] for c in cards] + ["全家", "所有人"]
    pattern = r"尾号\d{4}|(?:%s)" % _alternatives(names)
    refs = []
    for hit in re.finditer(pattern, text):
        if hit[0] == "我" and (text[hit.end():].startswith(("们", "家", "想", "要", "需要")) or
                               (text[:hit.start()].endswith(("帮", "给", "替", "问")) and
                                not text[hit.end():].startswith(("和", "跟", "与", "的", "也")))):
            continue
        if refs and re.fullmatch(r"(?:和|同|跟|与|、|还有|以及|再加上|,|的|卡|号码|手机卡|俩)*",
                                 text[refs[-1][1]:hit.start()]):
            refs[-1][1] = hit.end()
            refs[-1][2].append(hit[0])
        else:
            if refs:
                prev = text[refs[-1][1]:hit.start()]
                start = max(prev.rfind(ch) for ch in ",;。")
                begin = refs[-1][1] + start + 1 if start >= 0 else hit.start()
            else:
                begin = 0
            refs.append([begin, hit.end(), [hit[0]]])
    if not refs:
        yield [], text
    for i, (start, _, labels) in enumerate(refs):
        end = refs[i + 1][0] if i + 1 < len(refs) else len(text)
        yield labels, text[start:end].strip(",;。")


def _find(label, cards):
    if label.startswith("尾号"):
        return [m for m in cards if (m.get("phone") or "").endswith(label[-4:])]
    key = ALIASES.get(label, label)
    matches = [m for m in cards if ALIASES.get(m["name"], m["name"]) == key]
    if not matches and key == "孩子":
        matches = [m for m in cards if "手表" in m["name"] or m["name"] in {"儿子", "女儿"}]
    return matches


KEEP_NUMBER = re.compile(r"保留.{0,8}(?:原号|号码|手机号)|保号|号(?:码)?(?:不变|保留|不换)|不(?:想|要|愿意?|打算|考虑|希望|准备|需要)?(?:再)?换(?:手机)?号")
STAY = re.compile(r"不(?:想|愿意?|需要|要|用|考虑|打算|再|去)?(?:换运营商|转(?:网|了)?|携号转|携转)|保留原运营商")
ADJUST = re.compile(r"(?:可|可以|允许|能)(?:调|改|换套餐)|(?:调|改)整?套餐也?行")
PORT = re.compile(r"(?:可以|可|允许|愿意|同意)(?:转|携转|换运营商|携号转网)|一起办|转联通")


def _apply_members(text, cards, default, changes, unchanged, questions, trial):
    handled = False
    assigned = {}
    for refs, clause in _subjects(text, cards):
        number = bool(KEEP_NUMBER.search(clause))
        stay = bool(STAY.search(clause)) and not trial
        port = bool(PORT.search(clause)) and not re.search("不可以|不同意|不允许", clause)
        adjust = bool(ADJUST.search(clause))
        if stay and port:
            raise Ask("同一号码同时提到转网和不转网，请确认最终意愿。")
        just_number = number and not (port or stay or re.search("原套餐|原服务", clause))
        if just_number and len(list(_subjects(text, cards))) == 1:
            raise Ask("已听到要保留号码。保号也可以携号转网，能换运营商吗？原套餐可以调整吗？请带上成员称呼确认。")
        mode = None if just_number else "flex" if (stay and adjust) or (number and port) else _mode(clause)
        deleting = bool(re.search(r"删除|删掉|移除|去掉", clause))
        if deleting and re.search("不|别", clause):
            raise Ask("请明确需要移除的卡，当前清单会保留。")
        fields = _fields(clause)
        operators = set(re.findall(CARRIERS, clause))
        carrier = next(iter(operators), "")
        carrier_change = bool(carrier and re.search(r"运营商(?:是|改)|改(?:成|为)(?:中国)?(?:移动|联通|电信|广电)", clause))
        declare = bool(refs and carrier and re.fullmatch(
            r"(?!.*(?:想|要|改|换|不|转))[一-鿿]{1,10}(?:移动|联通|电信|广电)(?:的?卡|的?号码)?", clause)
            and not re.search("查|登录|导入|识别|推荐|加包|套餐|宽带", clause))
        adding = declare or bool(re.search(ADD, clause))
        if not (number or fields or mode or deleting or carrier_change or (adding and refs)):
            if refs and re.search(r"\d+(?:元|g|分钟)", clause):
                raise Ask("请提供本期通信费、实际已用流量和通话分钟，套餐额度、充值或剩余量不能直接当成用量。")
            continue
        handled = True
        if len(operators) > 1 and (fields or carrier_change or adding):
            raise Ask("请分开说明各张卡的运营商和用量。")
        if not refs:
            hits = [m for m in cards if carrier and m.get("carrier") == carrier]
            if len(hits) == 1:
                refs = [hits[0]["name"]]
            else:
                raise Ask("请补充要调整的成员或号码尾号，例如「妈妈用了 20 GB」。")
        targets = []
        for alias in refs:
            if alias in ("全家", "所有人"):
                targets.extend(m["name"] for m in cards)
            else:
                targets.extend(GROUPS.get(alias, (ALIASES.get(alias, alias),)))
        targets = list(dict.fromkeys(targets))
        if len(targets) > 1 and (fields or carrier_change):
            raise Ask("多人用量不能均摊。请逐人说，例如「爸爸用了 20 GB，妈妈用了 15 GB」。")
        for target in targets:
            matches = _find(target, cards)
            if len(matches) > 1 and carrier:
                matches = [m for m in matches if m.get("carrier") == carrier]
            if len(matches) > 1:
                raise Ask(f"{target}有多张卡，请用号码尾号区分，例如「尾号 1234 的卡保留」。")
            if not matches:
                if not (fields or adding) or target.startswith("尾号") or deleting:
                    raise Ask(f"还没有找到{target}的卡，请先导入，或说明实际成员称呼。")
                free = next(i for i in range(1, len(cards) + 2) if not any(m["id"] == f"talk-{i}" for m in cards))
                initial = _period(clause, [], default)
                blank = {"month": initial, "fee": None, "gb": None, "minutes": None}
                card = {"id": f"talk-{free}", "name": target, "phone": "", "carrier": carrier,
                        "mode": mode or ("keep" if "手表" in target else "flex"), "bills": [blank]}
                if not mode and not fields:
                    card["intentPending"] = True
                    questions.append(target + "是否可换运营商、调整套餐")
                cards.append(card)
                intent = "意愿待确认" if card.get("intentPending") else MODE_LABEL[card["mode"]]
                changes.append(f"新增{target}{carrier}卡（{intent}）")
            else:
                card = matches[0]
            who = card["name"]
            if deleting:
                if re.search("账单|账期|月|费用|用量|流量|分钟", clause):
                    raise Ask("若只删除某个月的记录，请在成员明细中操作，避免移除整张卡。")
                cards.remove(card)
                changes.append(f"从清单移除{who}的卡及账单")
                continue
            if carrier and (fields or carrier_change or declare) and card.get("carrier") != carrier:
                if card.get("carrier") and not carrier_change:
                    raise Ask(f"{who}原来登记为{card['carrier']}。请区分更正运营商和新增另一张卡。")
                card["carrier"] = carrier
                changes.append(f"{who}运营商改为{carrier}")
            if mode or number:
                old = card.copy()
                if number:
                    card["keepNumber"] = True
                if just_number:
                    card["intentPending"] = True
                    questions.append(who + "能否更换运营商、调整原套餐")
                elif mode:
                    card.pop("intentPending", None)
                    if stay:
                        card["stayCarrier"] = True
                    if port:
                        card.pop("stayCarrier", None)
                    card["mode"] = mode
                info = "保留号码" if number else ""
                if stay:
                    info += "不换运营商" + ("，可调整本网套餐" if adjust else "，先按原服务保留")
                    if not adjust and not re.search("不动|别动|原套餐|原服务", clause):
                        questions.append(who + "是否接受本网调档")
                elif mode:
                    info += "可转网" if port and mode == "flex" else MODE_LABEL[mode]
                (changes if old != card else unchanged).append(who + info)
            elif declare and matches:
                unchanged.append(who + "仍用" + carrier)
            if fields:
                rows = card["bills"]
                period = _period(clause, rows, default)
                row = next((r for r in rows if r.get("month") == period), None)
                if row is None:
                    row = {"month": period, "fee": None, "gb": None, "minutes": None}
                    rows.append(row)
                diff = []
                for key, (label, unit) in {"fee": ("费用", "元"), "gb": ("流量", "GB"), "minutes": ("通话", "分钟")}.items():
                    if key not in fields:
                        continue
                    index = (card["id"], period, key)
                    if index in assigned and assigned[index] != fields[key]:
                        raise Ask(f"{who}同一账期有两个{label}数值，请说明最终采用哪一个。")
                    assigned[index] = fields[key]
                    if row.get(key) == fields[key]:
                        continue
                    old = row.get(key)
                    prefix = "" if old is None else f"{old} → "
                    diff.append(f"{label} {prefix}{fields[key]} {unit}")
                    row[key] = fields[key]
                if diff:
                    changes.append(f"{who} {period} " + "、".join(diff))
    return handled


# Check price and usage questions before reading unit-bearing numbers. A price
# in “为什么不选 169 元” must never become a member's current monthly bill.
_REASON = re.compile(
    r"为什么|为啥|怎么不|怎么会|凭什么|理由|原因|解释|讲一讲|说说优势|值得换|有必要换|要不要换|能省钱吗|值不值得|划不划算|"
    r"宽带.{0,8}(?:多少钱|收费|怎么收|价格)|对比|比较|差额|差异|区别|差了?多少|怎么选|怎么分|怎么算|备选|"
    r"(?:便宜|节省|省|贵|增加|减少|多花|少花|多付|少付|多交|少交|多出|便宜了|划算)(?:了|出来|下来|下)?(?:多少|几|啥|哪)|"
    r"(?:还能|能否|能不能|可不可以|能再|还有|再|更|太|有没有|能不能再).{0,5}(?:便宜|省点|省钱|省一些|省一|省下|降价|贵)|"
    r"(?:这套|这款|这个|这档|新方案|换完|换了|换后|办完|第[一二12]套|主推).{0,10}(?:几|多少|价格|省|贵|便宜|划算|包含|够用|能用)|"
    r"\d{2,4}(?:元|块)?(?:档|版|套餐)?.{0,4}(?:够不够|值不值|够用吗|不行吗|不合适)|"
    r"(?:选|推荐|用).{0,8}(?:而不|而是)|(?:不选|不推荐|没选|没推荐).{0,5}\d+"
)
_USAGE = re.compile(
    r"汇总|总账|总计|合计|总用量|账单|总共|算算|算一下|明细|统计|话费|月费|用量|费用|"
    r"(?:用了?|花了?|打了?|交了?|交费|消耗了?|消费了?|通话|流量).{0,5}(?:多少|多久|几)|"
    r"(?:用了|用的是|打了|花了|消费).{0,4}\d+(?:元|g|分钟)|多少[钱g分元]|开销|支出|清单|一共多少|几张卡"
)
_RETAIN = re.compile(
    r"不(?:想|愿意?|需要|要|用|考虑|打算|再|去)?(?:换(?:运营商|套餐)?|转|迁|动|携号转|携转|参与|参加|加入|改动)|"
    r"别(?:再)?(?:换|转|动|改)|保持原|保留.{0,7}(?:原套餐|原服务|原卡|原运营商|现在的|不动|原来的卡)|照旧"
)
_ASKING = re.compile(r"如果|假设|假如|要是|假定|能否|能不能|是否|是不是|可否|可不可以|行不行|吗[?。]?$|呢[?。]?$|[?]$")


def _route(text, cards):
    if re.search("套餐库|资费表|表格|excel|哪些套餐|哪些产品|在售套餐|可选套餐", text):
        return "catalog", "可以核对本次试算所用的套餐和资费，切换套餐库后请重新计算。"
    if _REASON.search(text):
        if not cards:
            return "import", "先上传账单或输入家庭用量，计算后就能比较每种组合的费用。"
        return "explain", "请先核对家庭用量和宽带，再生成推荐。届时可以按每组的用量、套餐额度及首年已列费用比较。"
    carrier = re.search(CARRIERS, text)
    if (re.search("导入|传图|上传|贴图|传账单|识别|截图|查账|添加.*卡|加1张卡|添加成员|录入", text)
            or (carrier and re.search("查|账单|登录|接入", text))):
        origin = carrier[0] if carrier else ""
        return "import", f"请上传{origin}账单和已用量截图。没有可用的直查接口时，可以直接导入图片。"
    if re.search("推荐|优化|规划|重算|重新(?:计算|算|配)|再算|方案|试算|划算|省钱|最省|最便宜|选套餐|怎么配|怎么搭|合适|换什么|够用|够不够|换个组合|另一个组合|换一套|再来一套", text):
        if not cards:
            return "import", "请先上传账单，或输入每位成员的月费、已用流量和通话分钟。"
        return "plan", "按家庭用量、保留的号码和宽带需求筛选套餐，再比较首年已列费用。"
    if _USAGE.search(text):
        if not cards:
            return "import", "请先导入一张账单，也可以直接输入每位成员的月费、已用流量和通话分钟。"
        missing = [c["name"] or "未命名成员" for c in cards if not c.get("bills") or
                   any(not b.get("month") or any(b.get(key) is None and b.get(key+"Scope") != "covered" for key in ("fee", "gb", "minutes"))
                       for b in c["bills"])]
        if missing:
            return "summary", f"已登记 {len(cards)} 张卡。请补齐{'、'.join(missing)}的账期、费用或用量，空缺项不会按零计算。"
        return "summary", f"已登记 {len(cards)} 张卡。按共同完整月看月均通信费、流量和通话峰值，保留原服务的卡也计入家庭总账。"
    if re.search("帮助|怎么用|能做什么|你好|开始|示例|举例|支持什么|功能", text):
        return "help", HELP
    if cards:
        example = next((c["name"] for c in cards if c.get("name")), "本人")
        return "clarify", f"需要改用量还是看方案？可以说「{example}用了 20 GB」「汇总全家用量」或「帮我推荐」。"
    return "clarify", HELP


# Keep evidence separate from usage. In particular a fee mentioned here must
# never fall through to _fields and become a historical communication charge.
_COST = {
    "exit": r"解约费|违约金|拆机费|退网费|解约金|解约成本",
    "install": r"装机费|安装费|初装费|施工费|装维费",
    "secondary": r"副卡(?:的)?(?:费|月租|月费)|(?:每张|一张|1张)?副卡(?:每张|每个|每月|一个月|按月|收|要|免费|\d+元)",
}
_CHECK = re.compile(
    r"家庭体检|体检一下|家庭诊断|查重|账单体检|诊断一下|浪费|重复(?:收费|扣费|付费|计费|算)|排查问题|"
    r"哪里有问题|有哪些问题|有什么问题|有何问题|哪里能省|怎么降费|降档建议|风险点|能办吗|能不能办|办理条件|核验记录|费用清单|核对记录"
)
_PAYBACK = re.compile(r"回本|逐月(?:对比|比较|费用|明细)|每个月(?:省|差)多少|多久能省|何时能省|首年成本")
_ALLOWANCE = re.compile(
    r"(?:原|旧|当前|现在的|原来(?:的)?)?套餐(?:内|里)?(?:包含|含有|包括|有|含|额度|自带|给了|流量额度|语音额度)|(?:原|旧|当前)套餐(?:每月)?(?:流量|语音|通话)?\d+(?:\.\d+)?(?:gb?|分钟)"
)
_PORT = r"携出|转不了网|携转不了|携转资格|携号转网资格|(?:不能|不允许|无法|不符合|暂不能)(?:携转|携号转网)|(?:确认|核实|反馈|回复).{0,10}(?:可以|允许|能)携(?:转|号转网)"
_LINE_CHECK = r"可装上限|最高(?:能装|可装|支持|只能装)|只能装|最多(?:装|能装|可装)|(?:原|旧|现有)宽带(?:速率|网速|是|有)?\d+兆"
_FACT = re.compile(
    "|".join(
        [
            *_COST.values(),
            _PORT,
            _LINE_CHECK,
            r"合约(?:期|限制|未|还|到|已|没|在|有|解|结|不)|(?:还有|剩)(?:\d+个月|半年|一年)合约|无合约|没合约|没有合约|还在合约|仍在合约|在约|已解约",
            r"(?:无|没|未|有|已|不|没有|暂未|暂无)(?:联通)?(?:宽带)?覆盖|(?:没|无|没有|暂无|有)(?:可用|空闲)?端口|优惠(?:期|到|至|在|截止|将|已|还|结束|后|前|每月|\d+元)|每月(?:减免|立减|优惠|减\d)|前\d+个月.{0,10}减|新套餐优惠|副卡费用",
        ]
    )
)
_CLEAR = re.compile(r"清除|清空|取消登记|删除记录|撤销登记")
_QUESTION = re.compile(
    r"有没有|如何|怎样|怎么|谁|多少钱|多少元|要不要|能不能|可以不可以|是否|几个月|会不会|可不可以|能否|可能|不确定|没确认|未确认|待确认|没核实|待核实|没查|大概|估计|好像|听说|未知|不清楚|假如|假设|如果|要是|是不是|不一定|不详|[吗呢？?]"
)


_SAME_PAYER = re.compile(r"^(?:我已|已|我)?确认(.{1,40}?)(?:每月|各月|每个账期|所录各月)都?是同一份总账[。!]?$")


def _same_payer(pair, cards, lines, current, changes):
    """Only merge explicitly named totals. The UI still confirms the proposal."""
    labels = re.split(r"和|与|、|跟", pair)
    if len(labels) == 1 and labels[0] in GROUPS:
        labels = GROUPS[labels[0]]
    matches = [_find(label, cards) for label in labels]
    if len(matches) != 2 or any(len(x) != 1 for x in matches) or matches[0][0] is matches[1][0]:
        raise Ask("请明确两张已录入的卡。同名称请用四位尾号区分。")
    a, b = [x[0] for x in matches]
    if not a.get("carrier") or a.get("carrier") != b.get("carrier"):
        raise Ask("这两张卡的运营商不同或尚未核实。请先核对是否只是代付。")
    months = {shift(current, -i) for i in range(3)}

    def rows(card):
        bills = [r for r in card.get("bills", []) if r.get("month") in months]
        result = {r["month"]: r for r in bills}
        if not bills or len(result) != len(bills) or any(r.get("billId") for r in bills):
            raise Ask("有账期未补齐、重复或已设置统付代号，请先逐月核对原总账。")
        return result

    x, y = rows(a), rows(b)
    if x.keys() != y.keys() or any(x[m].get("fee") != y[m].get("fee") or not x[m].get("fee") for m in x):
        raise Ask("两张卡的账期、总额未完全对齐。请逐月确认同一份总账的范围和金额，未合并。")
    if all(any(n.kind == "oldRise" for n in notes(card)) for card in (a, b)):
        raise Ask("两张卡均有优惠到期记录，请先核实同一份总账的增量，避免重复加价。")
    used = {r.get("billId") for c in cards for r in c.get("bills", [])} | {l.get("billId") for l in lines}
    code = next("统付" + str(i) for i in range(1, len(used) + 2) if "统付" + str(i) not in used)
    for r in [*x.values(), *y.values()]:
        r["billId"] = code
    changes.append(
        f"{pair}的 {'、'.join(sorted(x))} 账期设为「{code}」，同月总额只计一次。流量和通话口径不变。"
    )
    return "change", changes[0] + "请再次确认两张卡填的是同一份账单总额。"


def business_intent(text):
    return bool(
        _SAME_PAYER.fullmatch(text)
        or _CHECK.search(text)
        or _PAYBACK.search(text)
        or _FACT.search(text)
        or (_ALLOWANCE.search(text) and not re.search(r"本期通信费|已用|用了|打了|用掉|消耗|还剩|剩余", text))
        or (_CLEAR.search(text) and re.search(r"合约|覆盖|携出|优惠|副卡|额度|可装|端口", text))
    )


def _evidence(text):
    for word, source in (
        ("营业厅|营业员", "营业厅反馈"),
        ("客服|10010|10086|10000", "运营商客服"),
        ("合同|账单显示", "合同或账单"),
        ("官网|网厅", "官网反馈"),
    ):
        if re.search(word, text):
            return source
    return "客户口述"


def _until(text):
    match = re.search(r"(20\d\d)(?:年|[-./])(\d{1,2})(?:月|(?=\D|$))", text)
    if not match or not 1 <= int(match[2]) <= 12:
        return ""
    return f"{match[1]}-{int(match[2]):02d}"


def _business_values(part, clear):
    """Return facts with units, before selecting their owner. Fail a mixed turn atomically."""

    def amount(kind, keyword):
        if clear:
            return 0
        fees = re.findall(r"(?<![\d.\-])(\d{1,7}(?:\.\d{1,2})?)(?:元|块)", part)
        free = re.search(
            rf"(?:免收|免|无|没有|不收)(?:{keyword})|(?:{keyword}).{{0,3}}(?:免收|免费|全免|不收)|副卡免费",
            part,
        )
        if free and not fees:
            return 0
        if (
            free
            or len(fees) != 1
            or re.search(
                "大约|上下|左右|起步|起收|起价|至多|至少|不超过|不是|上限|封顶|减免|打折|每年|一年|合计|一共|总共|[~～—-]",
                part,
            )
        ):
            raise Ask(f"请给出确定的{LABELS[kind]}，金额用元。未知先留空，明确免收才能记 0 元。")
        return cents(fees[0])

    charge = [(k, v) for k, v in _COST.items() if re.search(v, part)]
    if re.search(
        r"\d(?:\.\d+)?(?:元|块)?(?:到|至|或|和|及|~|～|—|-)\d+(?:\.\d+)?(?:元|块)|约为?\d+元|超过\d+元|不低于|不高于|上下浮动|打折|左右|不足\d+元",
        part,
    ):
        raise Ask("金额是区间或估计值，请核实具体费用后再登记。")
    if charge and re.search(
        r"合约(?:期|没|未|到|已)|携出|覆盖|端口|优惠|通信费|已用|月消费|通话|不转网|换运营商|保留原", part
    ):
        raise Ask("请用逗号分开费用、办理条件和用量，避免遗漏或混记。")
    if re.search(r"不(?:是|算|一定|确定|能确认|清楚)|还得问|暂定|也许|差不多|还没核实", part):
        raise Ask("请先核实条件，清单保持不变。")
    if charge:
        if len(charge) != 1:
            raise Ask("请用逗号分开不同费用，分别说明对象和金额。")
        k, keyword = charge[0]
        if k == "secondary" and re.search(
            "元档|加价|第[一二三四五六七八九1-9]|前[一二三四五六七八九1-9]|后[一二三四五六七八九1-9]|按年|首年|次年|一次性",
            part,
        ):
            raise Ask("目前只支持本次比较中各档统一的每张副卡月费，不同档位或阶梯收费请另核。")
        if (
            k == "secondary"
            and not clear
            and not re.search("每张|每个|一张|1张|一人|全免|免副卡费|副卡免费|单张", part)
        ):
            raise Ask("副卡费是每张每月多少钱？若各档不同，请分开比较，不要填全家的合计。")
        if k != "secondary" and re.search("每月|月租", part):
            raise Ask("解约费和装机费按一次性计，请核实收费方式。")
        return [(k, amount(k, keyword), {})]
    if "优惠" in part or re.search("每月(?:立减|减)", part):
        target_id = ""
        if "编号" in part or re.search(r"\d{2}[a-z]{2}\d{6}", part):
            codes = re.findall(r"\d{2}[a-z]{2}\d{6}", part)
            if len(codes) != 1:
                raise Ask("请用一个完整公示编号登记优惠。")
            product = next((p for p in library()["products"] if p["code"] == codes[0].upper()), None)
            if not product or product["mode"] == "meter":
                raise Ask("编号未对应可选固定月费产品，请在套餐库核对。")
            part = part.replace(codes[0], "")
            target_id = product["batch"] + "/" + product["code"]
            if not re.search(r"\d+元?档", part):
                part = f"{product['fee']}元档" + part
        tier = re.search(r"(\d+(?:\.\d{1,2})?)元?档", part)
        until = _until(part)
        if tier:
            target = cents(tier[1])
            if target_id and target != cents(product["fee"]):
                raise Ask("编号和月费不一致，请按套餐库中的公示编号核对。")
            if clear:
                return [("promo", 0, dict(tier=target, target=target_id))]
            months = re.search(r"前(\d+)个?月", part)
            cut = re.search(r"每(?:个)?月(?:优惠|减免|减|立减|省|少)(\d+(?:\.\d{1,2})?)(?:元|块)", part)
            if (
                not cut
                or not (months or until)
                or (months and until)
                or len(re.findall("每(?:个)?月", part)) != 1
                or re.search("之后|然后|再减|每张|叠加|分别|或者|二选一", part)
            ):
                raise Ask("请说明新套餐档位、每套每月减免金额和期限，例如「139 元档前 6 个月每月优惠 20 元」。")
            return [
                ("promo", cents(cut[1]), dict(tier=target, target=target_id, months=int(months[1]) if months else 0, until=until))
            ]
        increase = re.search(
            r"每(?:个)?月(?:多付|多收|多|上涨|增加|涨|加收|加)(\d+(?:\.\d{1,2})?)(?:元|块)", part
        )
        if clear and re.search("原|旧", part):
            return [("oldRise", 0, {})]
        if not increase or not until:
            raise Ask("原套餐请说明优惠最后一个年月和之后每月多付多少。新套餐请补充档位、每月优惠和期限。")
        return [("oldRise", cents(increase[1]), dict(until=until))]
    if _ALLOWANCE.search(part) or (clear and "额度" in part):
        if re.search(
            "共享|共用|剩|已用|用过|打了|用了|还剩|账期|想要|要办|推荐|预算|新套餐|希望|改成|升到|降到", part
        ):
            raise Ask("请单独说明这张卡原套餐的额度。共享额度、剩余量和实际用量请分开核对。")
        found = []
        for kind, word, unit in (("dataLimit", "流量", r"gb?"), ("voiceLimit", "通话|语音", "分钟")):
            vals = re.findall(rf"(?<![\d.])(\d+(?:\.\d{{1,3}})?)(?:{unit})", part)
            if len(vals) > 1 or (kind == "voiceLimit" and vals and "." in vals[0]):
                raise Ask("请只给出一张卡的流量和通话额度。")
            if clear and re.search(word, part):
                found.append((kind, 0, {}))
            elif vals:
                found.append((kind, int(Decimal(vals[0]) * 1000) if kind == "dataLimit" else int(vals[0]), {}))
        if not found:
            raise Ask("请说明原套餐每月包含多少 GB 或多少分钟。")
        return found
    if re.search(_LINE_CHECK, part) or (clear and re.search("可装|速率", part)):
        old = re.search("原宽带|旧宽带|现有宽带", part)
        speeds = re.findall(r"(\d+)(?:兆|mbps|m)", part)
        if not clear and len(speeds) != 1:
            raise Ask("请说明这处宽带原来的速率，或营业厅确认的可装上限。")
        return [("oldSpeed" if old else "speedLimit", 0 if clear else int(speeds[0]), {})]
    if "覆盖" in part or "端口" in part:
        if re.search("移动|电信|广电", part) and "联通" not in part:
            raise Ask("请核对该地址的联通宽带资源，原运营商的覆盖不能用于判断联通可装。")
        found = []
        for k, noun in (("coverage", "覆盖"), ("socket", "端口")):
            if noun not in part:
                continue
            bad = re.search(rf"(?:无|没|未|不|没有|暂未|暂无)(?:联通)?(?:宽带)?(?:可用|空闲)?{noun}", part)
            good = re.search(rf"(?<!没)(?:有|已)(?:联通)?(?:宽带)?(?:可用|空闲)?{noun}", part)
            if not clear and bool(bad) == bool(good):
                raise Ask("请确认联通在该地点是否有覆盖及可用端口。")
            found.append((k, int(bool(good)), {}))
        return found
    if ("合约" in part or "在约" in part or "已解约" in part) and not re.search(_PORT, part):
        until = _until(part)
        ended = re.search(
            "无合约|没合约|没有合约|已解约|合约(?:期|限制)?(?:已经|已)(?:解除|到期|结束|取消)|合约无限制", part
        )
        blocked = (
            re.search(
                r"没到期|未到期|没结束|未结束|未解除|没解除|仍在合约|还在合约|有合约限制|在约|合约期内|(?:还有|剩)(?:[1-9]\d*个月|半年|一年)",
                part,
            )
            or until
        )
        if not clear and bool(ended) == bool(blocked):
            raise Ask("请确认合约是否仍限制变更。知道截至月份时可说「爸爸合约到 2027 年 6 月」。")
        return [("contract", int(bool(ended)), dict(until=until))]
    if re.search(_PORT, part):
        denied = re.search(
            r"转不了网|携转不了|(?:不允许|不能|无法|暂不支持|不可|不符合|无|不具备|没有|不满足|不可以)(?:携出|携转|携号转网)",
            part,
        )
        passed = re.search(r"(?<!不)(?<!没)(?:允许|可以|可|能|具备|符合|满足)(?:携出|携转|携号转网)", part)
        if not clear and passed and re.search("还在合约|没到期|未到期|合约期内|不能|不允许|无法|暂不", part):
            raise Ask("请分别说明合约约束和原运营商确认的携出结论。")
        if not clear and bool(denied) == bool(passed):
            raise Ask("请先向原运营商核实携出资格，愿意转网和具备资格需分别确认。")
        return [("port", int(bool(passed)), {})]
    raise Ask("这句话还不能作为办理依据。请分开说明每位成员的限制、原套餐额度或每项费用。")


def _business_owner(part, cards, lines, line, last):
    if line:
        aliases = {**LOCATIONS, **{x["name"]: x["name"] for x in lines if x.get("name")}}
        places = {aliases[key] for key in re.findall(_alternatives(aliases), part)}
        choices = [x for x in lines if x["name"] in places] if places else lines
        if not places and (
            any(refs for refs, _ in _subjects(part, cards))
            or re.search(r"爷爷|奶奶|屋|小区|公寓|学校|公司|宿舍", part)
        ):
            raise Ask("请按清单中的地点代号说明是哪一处联通宽带。")
        if not places and last is not None and any(last is x for x in lines):
            choices = [last]
        if len(choices) != 1 or len(places) > 1:
            raise Ask("请先在清单中指定一处宽带，例如「自家宽带」或「父母家宽带」。")
        return choices[0], choices[0]["name"] + "宽带"
    labels = [s for refs, _ in _subjects(part, cards) for s in refs]
    if any(s in GROUPS or s in ("全家", "所有人") for s in labels):
        raise Ask("办理条件和费用需逐卡核对，请分别说出成员或尾号。")
    candidates = cards
    for s in labels:
        candidates = [c for c in candidates if c in _find(s, cards)]
    if (
        not labels
        and last is None
        and re.search(
            r"^(?:[\u4e00-\u9fff]{1,6})(?:的)?(?:解约费|违约金|合约|不能携出|暂不能携出|原套餐)", part
        )
        and not re.match(
            r"^(?:确认|本人|营业厅|客服|合同|官网|清除|清空|免收|没有|免|不收|无|没有|原套餐)", part
        )
    ):
        raise Ask("请用已登记的称呼或四位尾号指明要核对的卡。")
    if not labels and last is not None and any(last is x for x in cards):
        candidates = [last]
    if len(candidates) != 1 or (
        not labels
        and last is None
        and re.search("爷爷|奶奶|哥哥|妹妹|弟弟|姐姐|岳父|岳母|外婆|外公|儿子|女儿", part)
    ):
        raise Ask("请指定清单中唯一的一张卡。同名称可用四位尾号区分，未添加的成员要先录入。")
    card = candidates[0]
    ops = set(re.findall(CARRIERS, part))
    if (
        len(ops) == 1
        and card.get("carrier")
        and card["carrier"] not in ops
        and not re.search("联通营业厅|转.*联通", part)
    ):
        raise Ask("指定的运营商与该卡不符，请先核对成员和运营商。")
    return card, card_title(cards, cards.index(card))


def _business_turn(text, cards, lines, month, changes, questions):
    today = shift(month, 1)
    if pair := _SAME_PAYER.fullmatch(text):
        return _same_payer(pair[1], cards, lines, month, changes)
    if re.search("核验记录|费用清单|核对记录", text) and not _CLEAR.search(text):
        records = Review(cards, lines, today).records
        return "help", (
            "以下是本次登记，未联网核验。\n" + "\n".join(records)
            if records
            else "还没有核验记录。可按成员登记携出、合约和解约费，按地点登记覆盖与装机费。"
        )
    if _PAYBACK.search(text) and not re.search(r"\d+(?:元|块)", text):
        return (
            "explain",
            "请先核对全家账单并确认比较。首年从下个完整月起算，计入已登记的解约费、装机费、副卡月费及优惠变动。",
        )
    if _CHECK.search(text) and not _FACT.search(text):
        focus = (
            "duplicate"
            if re.search("查重|重复", text)
            else "qualification"
            if re.search("能办|办理条件", text)
            else ""
        )
        return "help", Review(cards, lines, today).report(focus)
    if re.search(r"套餐(?:含|有|包含)多少", text):
        return _route(text, cards)
    if _QUESTION.search(text) or re.search("别记|先不|不要|暂不录|还没确定|并非|不是|不算|不对|别改", text):
        if re.search("携出|携转|合约|携号转网", text) and not re.search("费用|解约费|违约金", text):
            return (
                "help",
                "请先向原运营商核对合约、携出资格和关联业务。可告诉我「营业厅确认爸爸暂不能携出」。暂未改动清单。",
            )
        if re.search("覆盖|端口|可装", text):
            return "help", "请向联通核实该地点的覆盖、端口和可装速率，未取得结果前只能试算。"
        return "help", "费用和额度要按合同或运营商反馈登记。请给出对象、金额和期限，尚未确认的项目先留空。"
    if not cards and not lines:
        raise Ask("请先添加需要核对的家庭成员或宽带，再登记办理条件。")
    # A comma may separate the amount from its effective date or duration.
    text = re.sub(
        r"[,;](?=(?:到期|结束)?(?:之后|以后|届时|后)?每(?:个)?月(?:多|增|加|涨|减|立减|优惠))", "", text
    )
    text = re.sub(r"[,;](?=优惠(?:到|至|截止)20\d\d)", "", text)
    if _ALLOWANCE.search(text):
        text = re.sub(r"[,;](?=(?:含|通话|语音|流量|和)?\d+(?:\.\d+)?(?:分钟|gb?))", "", text)
    parts = [p for p in re.split(r"[,;。!]+", text) if p]
    header = ""
    if (
        len(parts) > 1
        and not _FACT.search(parts[0])
        and _evidence(parts[0]) != "客户口述"
        and not re.search(r"\d+元|尾号", parts[0])
    ):
        header = parts.pop(0)
    last = None
    seen = set()
    for part in parts:
        clear = bool(_CLEAR.search(part))
        facts = _business_values(part, clear)
        for kind, value, opts in facts:
            common = kind in COMMON
            line = kind in LINE_KINDS or (
                kind in ("exit", "contract")
                and (
                    "宽带" in part
                    or any(place in part for place in LOCATIONS)
                    or (any(last is l for l in lines) and not any(refs for refs, _ in _subjects(part, cards)))
                )
            )
            if common:
                if not cards:
                    raise Ask("请先登记至少一张卡，再补充本次试算的副卡和新套餐费用。")
                owners, title = cards, "本次比较"
                last = None
            else:
                last, title = _business_owner(part, cards, lines, line, last)
                owners = [last]
            key = (kind, opts.get("target") or opts.get("tier", 0))
            identity = (id(owners[0]), key)
            if identity in seen:
                raise Ask("同一对象有多条不同说法，请核实后只给一个结论。")
            seen.add(identity)
            if clear:
                removed = False
                for owner in owners:
                    old = notes(owner)
                    remaining = [n.model_dump(mode="json", exclude_defaults=True) for n in old if n.key != key]
                    if len(remaining) < len(old):
                        owner["advisory"] = remaining
                        removed = True
                if not removed:
                    raise Ask(title + "没有这条有效记录，请先查看核验记录。")
                changes.append(title + "清除" + LABELS[kind] + "，恢复为待核实")
                continue
            if kind == "oldRise" and opts["until"] < today:
                raise Ask("原优惠已经到期，请核对当前月费后再计算。")
            if kind == "promo" and opts.get("until") and opts["until"] <= today:
                raise Ask("这项优惠在下一个完整月已过期，请确认新期限。")
            if kind == "port" and last.get("carrier") == "联通":
                raise Ask("这张卡已经是联通，请核对本网能否调档及合约情况。")
            source = _evidence(part + header)
            region = next((name for name in REGIONS if name in part + header), "未注明")
            try:
                note = Note(
                    kind=kind,
                    value=value,
                    source=source,
                    region=region,
                    recorded=date.today(),
                    operator="" if common else last.get("carrier") or "",
                    tail="" if common or line else last.get("phone") or "",
                    place=last["name"] if line else "",
                    **opts,
                )
            except ValueError:
                raise Ask("请核对成员、金额、速率及优惠期限。每月优惠不能超过对应档位月费。") from None
            for owner in owners:
                put(owner, note)
            changes.append(f"{title} · {note.describe()}（{note.evidence()}）")
    check = Review(cards, lines, today)
    if check.flags and check.flags[0]["priority"] <= 2:
        top = check.flags[0]
        if top["code"] in ("line_blocked", "restricted"):
            questions.append(top["text"].rstrip("。？") + "，是否按这个方向处理")
        elif top["code"] not in ("missing", "intent"):
            changes.append("小联提醒 · " + top["text"])
    return "change", "。".join(changes) + "。以上为本次登记，原账单不变。请核对后确认。"


def interpret(text: str, members: list[dict], broadband: list[dict], month: str) -> dict:
    """Return a single reversible proposal or a non-mutating navigation request."""
    cards = [deepcopy(member) for member in members]
    lines = [deepcopy(line) for line in broadband]
    text = _normalize(text)

    changes, unchanged, questions = [], [], []

    def result(action, reply):
        return {"action": action, "reply": reply,
                "recognized": changes if action == "change" else [], "unchanged": unchanged,
                "questions": questions if action == "change" else [reply] if action == "clarify" else [],
                "members": cards if action == "change" else deepcopy(members),
                "broadband": lines if action == "change" else deepcopy(broadband)}

    if re.search("验证码|服务密码|身份证|密码|密钥", text):
        return result("clarify", "这里不接收验证码、服务密码或身份证，请使用脱敏账单。")
    if DETAILS_REQUEST.search(text):
        labels=[ref for refs,_ in _subjects(text,cards) for ref in refs if ref not in {"全家","所有人"}]
        chosen=cards
        if labels:
            selected=[]
            for label in labels:
                for who in GROUPS.get(label,(label,)):
                    found=_find(who,cards)
                    if len(found)!=1:
                        return result("help","没有唯一匹配的已登记号码，未展开其他成员的明细。")
                    if found[0] not in selected:selected.append(found[0])
            chosen=selected
        return result("help",describe(chosen,text))
    if business_intent(text):
        try:
            return result(*_business_turn(text, cards, lines, month, changes, questions))
        except Ask as exc:
            return result("help", str(exc))
        except (ArithmeticError, ValueError, TypeError, KeyError, IndexError, AttributeError):
            return result("help", "请核对清单中的业务条件、月份和数值。本次未改动。")
    if re.search(r"共享|共用|总流量|总通话", text) and re.search(r"\d+(\.\d+)?(gb?|分)",text):
        return result("clarify", "请先核对这是已用总量还是套餐额度，以及覆盖了哪些卡。请在对应月份分别标明流量和通话的共享组，暂未改动。")
    if re.search(r"一起[交缴付]费?|代[交缴付]|一起扣|一人付|统付|合账", text) and "宽带" not in text:
        unknown = [name for refs, _ in _subjects(text, cards) for name in refs if not _find(name, cards)]
        absent = ("还未登记" + "、".join(unknown) + "。") if unknown else ""
        return result("clarify", absent + "是同一份总账，还是同一人代付两份独立账单？只有前者填写相同统付代号和总额。流量和通话另核。")
    if "宽带" in text and re.search(r"能提|能升|能不能|能否|可以升|可以提|可不可以|覆盖|能装", text) and not re.search("能不能不转|能不能不换", text):
        return result("clarify", "宽带能否安装或提速需核实该地址覆盖、端口和设备，清单未改。")
    if (re.search(r"查.{0,8}(?:账|话费|用量)|补.{0,8}账|账单查|插件查", text)
            and not re.search(r"为什么|多少|怎么查|宽带|不转|已用|用了|\d+(?:元|gb?|分钟)",text)):
        if re.search("本月|这个月|当月|这月", text):
            return result("clarify", "本月尚未完整出账，请指定近三个已结束账期中的一个。")
        labels = [name for refs, _ in _subjects(text, cards) for name in refs]
        labels = list(dict.fromkeys(label for label in labels if label != "我" or len(labels)==1))
        if any(s in GROUPS or s in ("全家","所有人") for s in labels):
            return result("clarify", "不同号码要分别核实授权，请先指定一位成员和账期。")
        found = [c for s in labels for c in _find(s, cards)]
        op = re.search(CARRIERS, text)
        if op:
            found = [m for m in found if m.get("carrier")==op[0]]
        if len(found)>1 or len(labels)>1 or (labels and not found and any(s.startswith("尾号") for s in labels)):
            return result("clarify", "请指定一张已登记的卡，可用运营商和四位尾号区分。")
        if not labels and not found:
            return result("import", "请先指定要查账的成员。")
        if found:
            target = found[0]
            try:
                period = _period(text, target.get("bills",[]), month)
            except Ask as exc:
                return result("clarify", str(exc))
            return dict(result("import", "请核对成员、账期和本人授权，再选择查账方式。"),
                        targetId=target["id"], targetMonth=period)
        if labels:
            if _find(labels[0], cards):
                return result("clarify", "运营商和已登记号码不符，请核对是否是另一张卡。")
            return dict(result("import", "请先核对新成员和运营商。"), targetName=ALIASES.get(labels[0], labels[0]))
    # An explicit what-if about keeping existing services is reversible. A
    # question about eligibility or what was billed is not an instruction.
    asking = bool(_ASKING.search(text))
    keep_trial = asking and _RETAIN.search(text) and not re.search(
        r"为什么|为啥|理由|怎么会|是不是|本来|已经|之前|不换号|保留号码|不能不|不能换|不能转", text.replace("能不能", "可以"))
    line_trial = asking and "宽带" in text and re.search(
        r"(?:只|仅)(?:要|留|保留)|(?:改|升|调|降)(?:到|为|成|级到)?\d+(?:兆|m)", text)
    if line_trial and re.search("能装|可以装|覆盖|能不能装|是否|是不是|为什么|可办", text):
        return result("clarify", "宽带资源需按地址核验。若想先估算费用，请说明保留哪几处及每处的目标速率。")
    trial = bool(keep_trial or line_trial)
    if _REASON.search(text) and not trial:
        return result(*_route(text, cards))
    if re.search(r"撤销|撤回|回退|退回|恢复上次|撤消|undo|^(?:回到|返回|恢复)?(?:上一版|上个版本|上一步)[吧。]?$", text):
        return result("undo", "返回上一次确认的家庭清单和宽带要求。")
    if re.search(r"能不能|能否|可不可以|能|可以", text) and re.search(r"转网|携号|携转|能不能转", text) and asking and not keep_trial:
        return result("clarify", "能否携转需要核对号码和合约。若只比较费用，可以说「父母保留原套餐」或「父母一起办」。")
    if re.search(r"够不够|最多能|预算|包含多少|套餐含多少|"
                 r"(?:想办|想找|想要|推荐|想换|希望|最低|至少|每人|要买).{0,10}\d+(?:元|gb?|分钟)", text):
        return result(*_route(text, cards))
    if asking and not trial:
        return result(*_route(text, cards))
    if trial and re.search(r"\d+(?:元|gb?|分钟)", text):
        return result("clarify", "请先说要保留哪些号码或调整哪处宽带。更正账单用量可以单独输入。")
    rest = []
    try:
        line_request = False
        clauses = [part for part in re.split(r"[,;。！？!?]+", text) if part]
        if len(clauses) == 2 and re.search(r"(?:仅|只|保留|改为|改成|缩减).{0,8}条宽带", clauses[0]):
            target = re.search(r"(\d+)条宽带", clauses[0])
            places = dict(LOCATIONS)
            places.update({line["name"]: line["name"] for line in lines})
            hits = {places[h] for h in re.findall(_alternatives(places), clauses[1])}
            remainder = re.sub(_alternatives(places), "", clauses[1])
            if target and int(target[1]) == len(hits) and re.fullmatch(r"(?:只|仅|保|留|要|的|和|与|、|宽带|这|两|处|2)*", remainder):
                clauses = ["只保留" + clauses[1] + "宽带"]
        heading = re.fullmatch(r"(?:新增|新装|要装|添加|增加)(\d+)条宽带", clauses[0]) if clauses else None
        if heading and len(clauses) > 1:
            if int(heading[1]) != len(clauses) - 1 or not all(re.search(r"\d+(?:m|兆)", part) for part in clauses[1:]):
                raise Ask("请逐处给出宽带地点及速率，例如「自家新增 1000 兆宽带，父母家新增 500 兆宽带」。")
            clauses = ["新增" + part + "宽带" for part in clauses[1:]]
        # Bind a short answer only when there is exactly one pending object.
        pending_lines = [l for l in lines if l.get("action") == "pending" or not l.get("speed") or
                         (l.get("action") in ("keep","replace") and
                          (not l.get("billing") or l.get("billing") == "pending" or
                           (l.get("billing") == "independent" and l.get("oldFee") is None)))]
        line_words = r"继续用|留原线|替换|换掉|新装|单交|单独付|另交|已含|含在|保留原线"
        if not any("宽带" in c or any(loc in c for loc in LOCATIONS) for c in clauses) and re.match(line_words + r"|\d+兆", text):
            if len(pending_lines) != 1:
                raise Ask("请说明是哪一处宽带，以及原线去留和速率。")
            clauses = [pending_lines[0]["name"] + "宽带" + text]
        elif len(clauses) > 1:
            grouped = []
            for c in clauses:
                if grouped and "宽带" in grouped[-1] and re.match(line_words + r"|\d+(?:兆|m)", c) and not any(k in c for k in LOCATIONS):
                    grouped[-1] += "," + c
                else:
                    grouped.append(c)
            clauses = grouped
        for clause in clauses:
            if "宽带" in clause or (re.search(r"\d+(?:兆|mbps|m)", clause) and
                                   any(loc in clause for loc in LOCATIONS)):
                _apply_line(clause, lines, changes, unchanged, questions)
                line_request = True
            else:
                rest.append(clause)
        members_text = ",".join(rest)
        waiting = [c for c in cards if c.get("intentPending")]
        if len(waiting) == 1 and re.fullmatch(r"(?:可以转网|可转网|可以换运营商|保留原套餐|原套餐不动|不转网|可以调整)", members_text):
            members_text = waiting[0]["name"] + members_text
        handled = _apply_members(members_text, cards, month, changes, unchanged, questions, trial)
        if len(cards) > 10 or len(lines) > 4:
            raise Ask("当前一次咨询支持 10 张卡和 4 处宽带，请先核对数量。")
    except Ask as e:
        return result("clarify", str(e))
    if changes and (cards != members or lines != broadband):
        note = "这是试算条件，确认后再重新比较费用。" if trial else "请确认以上调整。"
        note += (" 保持不变 · " + "，".join(unchanged) + "。") if unchanged else ""
        note += (" 还要核对 · " + "？".join(questions) + "？") if questions else ""
        return result("change", "。".join(changes) + "。" + note)
    if questions:
        return result("clarify", "？".join(questions) + "？")
    if unchanged:
        return result("summary", "保持不变 · " + "，".join(unchanged) + "。")
    if (handled or (line_request and lines)) and _route(text, cards)[0] not in {"plan", "explain"}:
        return result("summary", "当前清单已经符合这条要求，成员和费用保持不变。")
    return result(*_route(text, cards))
