"""Loopback workbench with an optional, stateless public demo."""

import asyncio
import os
import re
from pathlib import Path
from datetime import date
from io import BytesIO
from zipfile import ZipFile
from fastapi import FastAPI, HTTPException, UploadFile, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from PIL import Image
from . import household, planner, private_store, mobile, agent, tariffs

ROOT = Path(__file__).resolve().parents[1]
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
ocr_lock = asyncio.Lock()

# Only these stateless operations may be reached from the alternate origin.
# New routes (in particular anything that persists or spends) default to private.
DEMO_ROUTES = frozenset({
    ("GET", "/api/config"), ("GET", "/api/catalog"),
    ("POST", "/api/catalog"), ("POST", "/api/bill-text"),
    ("POST", "/api/recognize"), ("POST", "/api/dialog"), ("POST", "/api/plan"),
})


def configured_origin():
    value = os.getenv("UNIHOME_PUBLIC_ORIGIN")
    path = ROOT / "public-origin.local"
    if value is None and path.is_file():
        value = path.read_text("utf-8-sig")
    value = (value or "").strip().rstrip("/").lower()
    if not re.fullmatch(r"https://[a-z0-9-]+(?:\.[a-z0-9-]+)+", value):
        return ""
    return value


PUBLIC_ORIGIN = configured_origin()


def access_mode(request: Request):
    h = request.headers
    if len(h.getlist("host")) != 1 or len(h.getlist("origin")) > 1:
        return None
    if h.get("sec-fetch-site") == "cross-site":
        return None
    host = h["host"].lower()
    origin = h.get("origin")
    if PUBLIC_ORIGIN and "https://" + host.removesuffix(":443") == PUBLIC_ORIGIN:
        if (request.method, request.url.path) not in DEMO_ROUTES:
            return None
        if (origin is not None or request.method == "POST") and origin != PUBLIC_ORIGIN:
            return None
        return "demo"
    # A proxy header can never grant access to the local archive, paid model
    # or LAN receiver, even if a proxy rewrites Host to a loopback address.
    if any(k in ("forwarded", "x-real-ip", "via") or k.startswith(("x-forwarded-", "x-uumit-")) for k in h):
        return None
    if not request.client or request.client.host not in ("127.0.0.1", "::1", "testclient"):
        return None
    if request.url.hostname not in ("localhost", "127.0.0.1", "testserver"):
        return None
    if origin is not None and origin not in (str(request.base_url).rstrip("/"), "http://127.0.0.1:5173"):
        return None
    return "local"


@app.middleware("http")
async def workbench_access(request: Request, call_next):
    if request.url.path.startswith("/api/"):
        mode = access_mode(request)
        if not mode:
            return JSONResponse({"detail": "当前访问地址不支持此操作，请使用本机工作台。"}, status_code=403)
        request.state.demo = mode == "demo"
        if request.method == "POST" and request.headers.get("x-agent") != "home":
            return JSONResponse({"detail": "请刷新本机工作台"}, status_code=403)
        try:
            length = int(request.headers.get("content-length", "0"))
        except ValueError:
            return JSONResponse({"detail": "无法识别请求大小。"}, status_code=400)
        if length > 12 * 1024 * 1024 + 65536:
            return JSONResponse({"detail": "单次文件不能超过 12 MB"}, status_code=413)
    response = await call_next(request)
    response.headers["Cache-Control"] = (
        "no-store" if request.url.path.startswith("/api") else "no-cache"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    return response


class State(BaseModel):
    members: list[dict] = Field(max_length=10)
    broadband: list[dict] = Field(max_length=4)


class BillText(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@app.post("/api/bill-text")
def bill_text(data: BillText):
    from .recognize import parse_text

    return mark_origin(parse_text(data.text))


class Dialog(State):
    text: str = Field(min_length=1, max_length=600)
    month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class Quote(State):
    products: list[dict] = Field(max_length=150)
    sample: bool = False
    page: int = Field(default=1, ge=1, le=1000000)
    route: str = Field(default="", pattern="^(|single|family|split|partial|meter)$")


def excel_catalog(data: bytes):
    """Use the workbook fingerprint and row for the interactive product ID."""
    catalog = planner.read_catalog(data)
    for product in catalog["products"]:
        product["mode"] = "excel"
    return catalog


@app.get("/api/catalog")
def catalog():
    today = date.today()
    original = excel_catalog((ROOT / "data/catalog.xlsx").read_bytes())
    return {
        **tariffs.library(today.isoformat()),
        "batch": original["batch"],
        "legacy": original,
        "today": today.isoformat(),
    }


@app.post("/api/catalog")
def import_catalog(file: UploadFile):
    try:
        data = file.file.read(12 * 1024 * 1024 + 1)
        if len(data) > 12 * 1024 * 1024:
            raise ValueError
        with ZipFile(BytesIO(data)) as zf:
            if sum(f.file_size for f in zf.infolist()) > 32 * 1024 * 1024 or any(
                "vbaProject" in n for n in zf.namelist()
            ):
                raise ValueError
        result = excel_catalog(data)
        if len(result["products"]) > 150:
            raise HTTPException(
                422, "当前工作台一次最多载入 150 款套餐。请按地区拆分文件。"
            )
        return result
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            422, "无法解析工作簿。请选择无宏、未加密的套餐库 .xlsx 文件。"
        )


def mark_origin(parsed):
    import re

    if re.search("模拟|演示|测试样例|SAMPLE", parsed.get("text", ""), re.I):
        parsed["demo"] = True
    return parsed


def recognize_checked(data: bytes):
    try:
        with Image.open(BytesIO(data)) as img:
            if (
                img.format not in ("JPEG", "PNG", "WEBP")
                or img.width * img.height > 20000000
            ):
                raise ValueError
            img.verify()
    except Exception:
        raise HTTPException(
            422, "请使用清晰的 JPG、PNG 或 WebP 账单，每张不超过 2000 万像素。"
        )
    from .recognize import recognize_image, SensitivePage

    try:
        return mark_origin(recognize_image(data))
    except SensitivePage as exc:
        raise HTTPException(422, str(exc))
    except Exception:
        raise HTTPException(
            422,
            "这张图片没有读清。请截取包含账期、费用或用量的区域重试，也可手工补充。",
        )


@app.post("/api/recognize")
async def recognize(file: UploadFile):
    payload = await file.read(12 * 1024 * 1024 + 1)
    if len(payload) > 12 * 1024 * 1024:
        raise HTTPException(413, "请将图片压缩到 12 MB 以内。")
    async with ocr_lock:
        return await run_in_threadpool(recognize_checked, payload)


@app.post("/api/plan")
def price(data: Quote):
    try:
        args = {"as_of": "2026-12"} if data.sample else {}
        return planner.plan(data.members, data.broadband, data.products, page=data.page, route=data.route, **args)
    except (KeyError, TypeError, ValueError, IndexError, ArithmeticError):
        raise HTTPException(422, "请检查账期、金额、用量和产品字段。")


@app.post("/api/dialog")
def dialog(data: Dialog):
    from .dialog import interpret

    try:
        return interpret(data.text, data.members, data.broadband, data.month)
    except (ValueError, TypeError, KeyError, IndexError):
        raise HTTPException(422, "我还没理解，请试试一次调整一个成员或一条宽带。")


class AgentRequest(Dialog):
    event: str = Field(default="chat", pattern="^(review|chat|offer)$")
    products: list[dict] = Field(default_factory=list, max_length=150)
    history: list[dict] = Field(default_factory=list, max_length=6)
    sample: bool = False
    allowMasked: bool = False


class Handoff(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{28,48}$")
    cancel: bool = False


class Storage(BaseModel):
    rows: list[dict] = Field(default_factory=list, max_length=3)
    remove: str | None = Field(None, pattern="^[0-9a-f]{32}$")


@app.get("/api/config")
def status(request: Request):
    if request.state.demo:
        return {"publicDemo": True, "configured": False, "model": "", "mobileTLS": False, "version": "0.2"}
    return {
        "provider": "DeepSeek",
        "model": agent.MODEL,
        "configured": private_store.key_configured(),
        "version": "0.2",
        "mobileTLS": all(
            os.getenv("UNIHOME_TLS_" + k) for k in ("HOST", "CERT", "KEY")
        ),
    }


@app.post("/api/agent")
def chat(data: AgentRequest):
    if not data.allowMasked:
        raise HTTPException(403, "需要在本机同意仅发送脱敏摘要。")
    try:
        return agent.run_agent(data)
    except agent.AgentError as e:
        raise HTTPException(503, str(e))
    except Exception:
        raise HTTPException(502, "模型调用未完成。保留了您的原始数据。")


@app.post("/api/phone/open")
def phone():
    addr = mobile.local_ip()
    if not addr:
        raise HTTPException(409, "未发现局域网，请先连接受信任的独立 Wi-Fi 或热点。")
    try:
        return mobile.Drop(addr).start()
    except Exception:
        raise HTTPException(
            409, "暂时无法启动传图。请检查网络与证书配置或关闭旧的二维码。"
        )


@app.post("/api/phone/poll")
def poll(data: Handoff):
    return mobile.take(data.id, data.cancel)


@app.post("/api/household/{action}")
def family(action: str, data: household.Household | None = None):
    if action not in ("load", "save", "delete") or (action=="save") != (data is not None):
        raise HTTPException(422,"请核对家庭档案操作。")
    try:
        return household.access(action,data)
    except Exception:
        raise HTTPException(422,"家庭档案读写失败，请核对 Windows 账户。")


@app.post("/api/archive")
def archive(data: Storage):
    try:
        if data.remove:
            if data.rows:
                raise ValueError("不能同时保存与删除。")
            if not private_store.remove(data.remove):
                raise ValueError("没有该记录。")
        ids = private_store.archive(data.rows) if data.rows else []
        return {"records": private_store.entries(), "saved": ids}
    except ValueError as exc:
        raise HTTPException(422, str(exc)[:110])
    except Exception:
        raise HTTPException(
            422, "无法读写本机账单库。请检查当前 Windows 账户和账单字段。"
        )


if (ROOT / "dist/index.html").exists():
    app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="workspace")
