"""Normalize only user-authorized monthly aggregate fields from visible CMCC bills."""

import calendar
import re
from datetime import date
from decimal import Decimal, ROUND_CEILING


def units(value, scale=100):
    if value is None or isinstance(value, bool):
        raise ValueError("缺少账单数据。")
    n = Decimal(str(value))
    if not n.is_finite() or not 0 <= n <= 100_000_000 or n * scale != int(n * scale):
        raise ValueError("账单中的数值无效。")
    return int(n * scale)


def as_gb(hundredths):
    return float(
        (Decimal(hundredths) / 102400).quantize(
            Decimal("0.001"), rounding=ROUND_CEILING
        )
    )


def from_monthly_totals(
    tail,
    billing_month,
    start,
    end,
    original,
    discount,
    actual,
    items,
    used,
    *,
    minutes=None,
):
    """The inputs are transcribed monthly totals, never login or call-detail data.
    used is a sequence of (bucket, quota MB, used MB) rows. Only the usage column counts.
    """
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    if (
        a.day != 1
        or a.strftime("%Y-%m") != billing_month
        or b != a.replace(day=calendar.monthrange(a.year, a.month)[1])
        or b >= date.today()
    ):
        raise ValueError("费用账期和完整流量账期不一致，或账期未结束。")
    charge = units(actual)
    if (
        units(original) - units(discount) != charge
        or not items
        or sum(units(x) for x in items) != charge
    ):
        raise ValueError("消费分项、减免与实收金额不一致。")
    buckets = {"campus": 0, "general": 0, "carry": 0, "gift": 0, "outside": 0}
    if not used:
        raise ValueError("需要流量账单的当月使用量。")
    for label, quota, value in used:
        if label not in buckets:
            raise ValueError("无法确认流量分类。")
        n = units(value)
        if label != "outside" and n > units(quota):
            raise ValueError("使用量超过对应包的总量，请核对列次。")
        buckets[label] += n
    hundredths = sum(buckets.values())
    return dict(
        tail=tail,
        carrier="移动",
        month=billing_month,
        fee=charge / 100,
        gb=as_gb(hundredths),
        minutes=minutes,
        pendingVoice=minutes is None,
        confirmed=True,
        demo=False,
        source="移动官网月账单",
        trafficMB={k: v / 100 for k, v in buckets.items()},
    )


def voice_summary(
    *, outgoing, incoming, forwarded, count, empty_confirmed=False, stale_footer=False
):
    """Retain monthly totals only. Unknown usage cannot be converted to a zero."""
    fields = dict(
        outgoing=outgoing, incoming=incoming, forwarded=forwarded, count=count
    )
    if any(type(v) != int or v < 0 for v in fields.values()):
        raise ValueError("请核对各类通话时长与记录数。")
    if type(empty_confirmed) != bool or type(stale_footer) != bool:
        raise ValueError("核验标识无效。")
    total = outgoing + incoming + forwarded
    if not count and (not empty_confirmed or total):
        raise ValueError("只有当官网明确提示所选月份无记录时才可按空月处理。")
    if count and (empty_confirmed or stale_footer):
        raise ValueError("通话记录与月份提示冲突。")
    if total > 31 * 24 * 3600 or count > 1_000_000:
        raise ValueError("通话时长或条数超出单月范围。")
    return dict(**fields, empty_confirmed=empty_confirmed, stale_footer=stale_footer)


def voice_minutes(summary):
    """Round combined duration up only for sizing, never as a claim of billed minutes."""
    return (sum(summary[k] for k in ("outgoing", "incoming", "forwarded")) + 59) // 60


def flow_table(text, warnings):
    """Parse the visible CMCC usage table. Reject partial or ambiguous columns."""
    if "套餐内流量" not in text or "当月使用量" not in text or "总流量" not in text:
        return None

    def uncertain():
        warnings.append(
            "移动流量表不完整或有重复行，请选取从套餐内流量到上网费用的完整表格，核对各项已用量。"
        )
        return None

    table = text.split("套餐内流量", 1)[1]
    if "上网费用" not in table or "套餐内流量" in table:
        return uncertain()
    table = table.split("上网费用", 1)[0]
    # Do not infer zero when a cell or column label was missed by OCR.
    if table.find("总流量") < 0 or table.find("当月使用量") < table.find("总流量"):
        return uncertain()
    rows = []
    seen = set()
    block = "base"
    for line in table.splitlines():
        if "营销活动赠送流量" in line:
            block = "gift"
        elif "套餐外流量" in line:
            block = "outside"
        if not re.search(r"\d", line):
            continue
        if "MB" not in line:
            if "%" in line or "流量" in line or "上网费" in line or "GB" in line:
                return uncertain()
            continue
        if line in seen:
            return uncertain()
        seen.add(line)
        nums = re.findall(r"(\d+(?:\.\d{1,2})?)MB", line)
        if block == "outside":
            if len(nums) != 1 or "套餐外" not in line:
                return uncertain()
            rows.append(units(nums[0]))
        else:
            if len(nums) != 2 or "流量" not in line:
                return uncertain()
            cap, n = map(units, nums)
            if n > cap:
                return uncertain()
            pct = re.search(r"(\d+(?:\.\d+)?)%", line.split("MB")[-1])
            if not pct or (cap and abs(n * 100 / cap - float(pct[1])) > 1.1):
                return uncertain()
            rows.append(n)
    if not rows:
        return uncertain()
    warnings.append(
        f"已按 {len(rows)} 个已用流量分项求和，共 {sum(rows) / 100:.2f} MB。请核对校园、结转和赠送用量是否属于本卡。"
    )
    return as_gb(sum(rows))
