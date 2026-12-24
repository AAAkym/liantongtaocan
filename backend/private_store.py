"""Per-Windows-user storage. No passwords, pictures or free-form conversations are stored."""

import ctypes
from ctypes import wintypes
from datetime import date, datetime, timezone
from decimal import Decimal
from getpass import getpass
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import uuid

from .billing_details import verify,merge_archive
from .cmcc import as_gb, voice_minutes, voice_summary


def folder():
    root = Path(
        os.environ.get(
            "UNIHOME_PRIVATE", Path(os.environ["LOCALAPPDATA"]) / "UnihomePlanner"
        )
    )
    root.mkdir(parents=True, exist_ok=True)
    return root


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("ptr", ctypes.POINTER(ctypes.c_ubyte))]


def protect(content: bytes, decrypt=False) -> bytes:
    """DPAPI, current user scope. No recovery keys in project files."""
    if sys.platform != "win32":
        raise RuntimeError("此版加密归档需要 Windows 用户环境。")
    raw = ctypes.create_string_buffer(content)
    inp = Blob(len(content), ctypes.cast(raw, ctypes.POINTER(ctypes.c_ubyte)))
    out = Blob()
    fn = (
        ctypes.windll.crypt32.CryptUnprotectData
        if decrypt
        else ctypes.windll.crypt32.CryptProtectData
    )
    if not fn(ctypes.byref(inp), None, None, None, None, 1, ctypes.byref(out)):
        raise RuntimeError("本机加密服务不可用，请使用保存该记录的 Windows 账户。")
    try:
        return ctypes.string_at(out.ptr, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(out.ptr, ctypes.c_void_p))


def set_key(value):
    key = value.strip()
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{16,160}", key):
        raise ValueError("密钥格式不对")
    target = folder() / "deepseek.dpapi"
    temp = target.with_suffix(".new")
    temp.write_bytes(protect(key.encode()))
    temp.replace(target)


def key_value():
    path = folder() / "deepseek.dpapi"
    if path.is_file():
        return protect(path.read_bytes(), True).decode()
    return os.environ.get("DEEPSEEK_API_KEY", "").strip()


def key_configured():
    return bool(
        (folder() / "deepseek.dpapi").is_file() or os.environ.get("DEEPSEEK_API_KEY")
    )


def number(value, scale):
    if value is None or isinstance(value, bool):
        raise ValueError("请先核对费用、已用流量和通话分钟。")
    num = Decimal(str(value))
    if not num.is_finite() or num < 0 or num > 10**8 or num * scale != int(num * scale):
        raise ValueError("账单数字或精度不正确。")
    return int(num * scale)


def checked(row):
    # Only the selected subscriber. No name, full number, file, cookie, or original OCR text.
    if row.get("confirmed") is not True or row.get("demo") is not False:
        raise ValueError("请核对真实账单后再归档，模拟数据不能入库。")
    if (
        not re.fullmatch(r"\d{4}", str(row.get("tail") or ""))
        or row["carrier"] != "移动"
    ):
        raise ValueError("请核对当前移动卡的四位尾号。")
    src = row.get("source")
    if src not in [
        "移动官网月账单",
        "官网页面分享",
        "手机扫码",
        "用户账单",
        "本人补录",
        "账单文字",
        "用户提供截图",
    ]:
        raise ValueError("账单来源不明。")
    period = date.fromisoformat(str(row.get("month")) + "-01")
    if period >= date.today().replace(day=1) or period.year < 2000:
        raise ValueError("只归档已结束的账期。")
    pending = row.get("pendingVoice") is True
    if pending != (row.get("minutes") is None):
        raise ValueError("请明确标记通话待补，不能把未查到的时长当作零。")
    details = {}
    if "serviceInfo" in row or "breakdown" in row:
        profiles, monthly = verify({"carrier":row["carrier"],"phone":row["tail"],"serviceInfo":row.get("serviceInfo",[]),"bills":[row]})
        if profiles:
            details["serviceInfo"]=[s.model_dump(exclude_unset=True) for s in profiles]
        if monthly:
            details["breakdown"]=monthly[0].model_dump(exclude_unset=True)
    if row.get("voice") is not None:
        try:
            voice = voice_summary(**row["voice"])
        except TypeError:
            raise ValueError("只保存月度语音分类汇总。") from None
        if pending or voice_minutes(voice) != number(row.get("minutes"), 1):
            raise ValueError("规划分钟与语音合计不一致。")
        details["voice"] = voice
    if row.get("trafficMB") is not None:
        raw = row["trafficMB"]
        if not isinstance(raw, dict) or set(raw) != {
            "campus",
            "general",
            "carry",
            "gift",
            "outside",
        }:
            raise ValueError("请核对流量账单分项。")
        scaled = {k: number(v, 100) for k, v in raw.items()}
        if as_gb(sum(scaled.values())) != number(row.get("gb"), 1000) / 1000:
            raise ValueError("流量账单合计与已用量不一致。")
        details["trafficMB"] = {k: v / 100 for k, v in scaled.items()}
    return dict(
        **details,
        tail=str(row["tail"]),
        carrier="移动",
        month=period.strftime("%Y-%m"),
        fee=number(row.get("fee"), 100) / 100,
        gb=number(row.get("gb"), 1000) / 1000,
        minutes=None if pending else number(row.get("minutes"), 1),
        pendingVoice=pending,
        source=src,
        confirmedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"),
    )


def _db():
    db = sqlite3.connect(folder() / "usage.sqlite3", timeout=4)
    db.execute("PRAGMA secure_delete=ON")
    db.execute(
        "CREATE TABLE IF NOT EXISTS monthly (id TEXT PRIMARY KEY, encrypted BLOB NOT NULL)"
    )
    return db


def _read(db):
    return [
        dict(id=rid, **json.loads(protect(blob, True)))
        for rid, blob in db.execute("SELECT id,encrypted FROM monthly")
    ]


def entries():
    db = _db()
    try:
        return sorted(_read(db), key=lambda item: item["month"], reverse=True)
    finally:
        db.close()


def archive(rows):
    if not rows or len(rows) > 3:
        raise ValueError("一次请选择 1 至 3 个月。")
    values = [checked(r) for r in rows]
    db = _db()
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            prior = _read(db)
            result = []
            for obj in values:
                old = next(
                    (
                        r
                        for r in prior
                        if all(r[k] == obj[k] for k in ("carrier", "month", "tail"))
                    ),
                    None,
                )
                if old:
                    if (
                        any(obj[k] != old[k] for k in ("fee", "gb"))
                        or (
                            "voice" in old
                            and "voice" in obj
                            and old["voice"] != obj["voice"]
                        )
                        or (
                            old.get("minutes") is not None
                            and obj["minutes"] != old["minutes"]
                        )
                        or (
                            "trafficMB" in old
                            and "trafficMB" in obj
                            and old["trafficMB"] != obj["trafficMB"]
                        )
                    ):
                        raise ValueError(
                            "同尾号同月已有不同记录，未覆盖。请核实原档案。"
                        )
                    enriched=merge_archive(old,obj)
                    if old.get("pendingVoice") and obj["minutes"] is not None:
                        enriched=True
                        old.update(
                            minutes=obj["minutes"],
                            pendingVoice=False,
                            voiceSource=obj["source"],
                            voiceConfirmedAt=obj["confirmedAt"],
                        )
                        if "voice" in obj:
                            old["voice"] = obj["voice"]
                    if enriched:
                        packed = {k: v for k, v in old.items() if k != "id"}
                        db.execute(
                            "UPDATE monthly SET encrypted=? WHERE id=?",
                            (
                                protect(
                                    json.dumps(packed, ensure_ascii=False).encode()
                                ),
                                old["id"],
                            ),
                        )
                    result.append(old["id"])
                    continue
                rid = uuid.uuid4().hex
                payload = protect(json.dumps(obj, ensure_ascii=False).encode())
                db.execute(
                    "INSERT INTO monthly(id,encrypted) VALUES(?,?)", (rid, payload)
                )
                result.append(rid)
                prior.append(dict(obj, id=rid))
            assert set(result) <= set(item["id"] for item in _read(db))
        return result
    finally:
        db.close()


def remove(rid):
    db = _db()
    try:
        with db:
            return db.execute("DELETE FROM monthly WHERE id=?", (rid,)).rowcount == 1
    finally:
        db.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["set-key"]:
        raw = getpass("DeepSeek API Key (hidden): ")
        set_key(raw)
        print(
            "Local encrypted configuration verified."
            if key_value() == raw.strip()
            else "Verification failed."
        )
