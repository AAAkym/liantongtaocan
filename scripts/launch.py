"""Run the loopback-only build or reopen the existing instance."""

import http.client
import json
import os
from pathlib import Path
import sys
import threading
import time
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
PORT = 8766
URL = f"http://{HOST}:{PORT}/"


def online():
    conn = http.client.HTTPConnection(HOST, PORT, timeout=2)
    try:
        conn.request("GET", "/api/config")
        result = json.loads(conn.getresponse().read())
        return isinstance(result, dict) and result.get("version") == "0.2"
    except (OSError, http.client.HTTPException, ValueError):
        return False
    finally:
        conn.close()


def supports_public_catalog():
    """Detect an older, already running workbench without interrupting its work."""
    conn = http.client.HTTPConnection(HOST, PORT, timeout=2)
    try:
        conn.request("GET", "/api/catalog")
        return bool(json.loads(conn.getresponse().read()).get("catalogVersion"))
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        return False
    finally:
        conn.close()


def open_after_start():
    for _ in range(45):
        if online():
            webbrowser.open(URL)
            return
        time.sleep(0.3)
    print("服务启动较慢，请稍后访问", URL)


if __name__ == "__main__":
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    if "--check" in sys.argv:
        print("Ready" if online() else "Stopped", URL)
        raise SystemExit
    if online():
        if not supports_public_catalog():
            raise SystemExit("已有旧版工作台在运行。请先保存本次咨询，关闭旧版服务后重新启动。")
        webbrowser.open(URL)
    else:
        import uvicorn

        print("工作台仅在本机运行。按 Ctrl+C 停止。", URL)
        threading.Thread(target=open_after_start, daemon=True).start()
        uvicorn.run("backend.app:app", host=HOST, port=PORT, access_log=False)
