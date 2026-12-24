"""Short-lived image-only receiver. Independent of the loopback workbench.
The QR fragment holds a one-use key. This does not authenticate an HTTP origin.
Use an approved certificate for production; plain LAN is for a trusted test hotspot.
"""

import base64
import http.server
import io
import ipaddress
import os
from pathlib import Path
import secrets
import socket
import ssl
import subprocess
import threading
import time
import struct
from collections import deque

import qrcode
from nacl.secret import SecretBox
from PIL import Image

HERE = Path(__file__).resolve().parent
TTL = 180
MAX = 25 * 1024 * 1024
LOCK = threading.RLock()
active = {}
LIMIT = threading.BoundedSemaphore(4)


def _private(addr):
    try:
        ip = ipaddress.IPv4Address(addr)
        return any(
            ip in ipaddress.ip_network(net)
            for net in ("10.0.0.0/8", "192.168.0.0/16", "172.16.0.0/12")
        )
    except ValueError:
        return False


def local_ip():
    preferred = os.environ.get("UNIHOME_LAN_IP")
    if preferred and _private(preferred):
        return preferred
    candidates = socket.gethostbyname_ex(socket.gethostname())[2]
    if os.name == "nt":
        try:
            output = subprocess.check_output(
                ["route", "print", "-4"],
                creationflags=subprocess.CREATE_NO_WINDOW,
                timeout=3,
            )
            for line in output.decode("ascii", "ignore").splitlines():
                parts = line.split()
                if (
                    len(parts) == 5
                    and parts[:2] == ["0.0.0.0", "0.0.0.0"]
                    and _private(parts[3])
                ):
                    return parts[3]
        except (OSError, subprocess.SubprocessError):
            pass
    return next((x for x in candidates if _private(x)), None)


def unpack(raw):
    images = []
    buf = io.BytesIO(raw)
    while buf.tell() < len(raw):
        size = struct.unpack(">I", buf.read(4))[0]
        if len(images) >= 6 or not 0 < size <= 8 * 1024 * 1024:
            raise ValueError
        data = buf.read(size)
        if len(data) != size:
            raise ValueError
        with Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as img:
            if img.width * img.height > 20000000:
                raise ValueError
            img.verify()
        images.append(data)
    if not images:
        raise ValueError
    return images


class Receiver(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def process_request(self, request, client_address):
        if not LIMIT.acquire(False):
            self.shutdown_request(request)
            return
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            LIMIT.release()

    def handle_error(self, request, client_address):
        pass


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 12

    def log_message(self, *args):
        pass

    def send_content(self, code, data=b"", kind="text/plain; charset=UTF-8"):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; img-src blob: data:; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        d = self.server.drop
        if d.expired() or self.headers.get("Host") != d.host:
            return self.send_content(404)
        resources = {
            "/": "phone.html",
            "/phone.js": "phone.js",
            "/nacl.js": "nacl-fast.min.js",
        }
        f = resources.get(self.path)
        if f is None:
            return self.send_content(404)
        return self.send_content(
            200,
            (HERE / "phone" / f).read_bytes(),
            "text/html; charset=utf-8"
            if f == "phone.html"
            else "application/javascript; charset=utf-8",
        )

    def do_POST(self):
        d = self.server.drop
        if (
            self.path != "/receive"
            or self.headers.get("Host") != d.host
            or self.headers.get("Origin") != d.origin
        ):
            return self.send_content(403)
        if d.expired() or d.received:
            return self.send_content(410)
        try:
            length = int(self.headers.get("Content-Length", "-1"))
            if (
                not 40 < length <= MAX
                or self.headers.get("Content-Type") != "application/octet-stream"
            ):
                return self.send_content(413)
            body = self.rfile.read(length)
            # The nonce is the prefix, the authentication tag is verified before image parsing.
            photos = unpack(SecretBox(d.key).decrypt(body))
        except Exception:
            return self.send_content(400)
        with LOCK:
            if d.expired() or d.received:
                return self.send_content(410)
            d.photos = photos
            d.received = True
        self.send_content(201, b"OK")


class Drop:
    def __init__(self, addr, seconds=TTL):
        self.id = secrets.token_urlsafe(24)
        self.key = secrets.token_bytes(32)
        self.received = False
        self.photos = []
        self.end = time.monotonic() + seconds
        self.closed = False
        domain = os.environ.get("UNIHOME_TLS_HOST", "")
        cert = os.environ.get("UNIHOME_TLS_CERT", "")
        private = os.environ.get("UNIHOME_TLS_KEY", "")
        self.secure = bool(domain and cert and private)
        if any((domain, cert, private)) and not self.secure:
            raise ValueError("手机 HTTPS 配置不完整。")
        self.httpd = Receiver((addr, 0), Handler)
        try:
            if self.secure:
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                ctx.load_cert_chain(cert, private)
                self.httpd.socket = ctx.wrap_socket(
                    self.httpd.socket, server_side=True, do_handshake_on_connect=False
                )
            self.host = f"{domain or addr}:{self.httpd.server_port}"
            self.origin = ("https://" if self.secure else "http://") + self.host
            self.url = (
                self.origin
                + "/#"
                + base64.urlsafe_b64encode(self.key).decode().rstrip("=")
            )
            self.httpd.drop = self
        except Exception:
            self.httpd.server_close()
            raise

    def start(self):
        with LOCK:
            if len(active) >= 3:
                self.httpd.server_close()
                raise ValueError("仍有未结束的传图窗口，请关闭原窗口或等待过期。")
            active[self.id] = self
        self.thread = threading.Thread(
            target=self.httpd.serve_forever, args=(0.15,), daemon=True
        )
        self.thread.start()
        self.timer = threading.Timer(max(0.01, self.end - time.monotonic()), self.close)
        self.timer.daemon = True
        self.timer.start()
        pic = io.BytesIO()
        qrcode.make(self.url, box_size=6, border=4).save(pic, format="PNG")
        return {
            "id": self.id,
            "qr": "data:image/png;base64," + base64.b64encode(pic.getvalue()).decode(),
            "host": self.host,
            "secure": self.secure,
            "ttl": max(1, round(self.end - time.monotonic())),
        }

    def expired(self):
        return self.closed or time.monotonic() >= self.end

    def close(self):
        with LOCK:
            if self.closed:
                return
            self.closed = True
            active.pop(self.id, None)
            self.key = b""
            self.photos = []
        if hasattr(self, "timer"):
            self.timer.cancel()
        self.httpd.shutdown()
        self.httpd.server_close()


def take(sid, cancel=False):
    with LOCK:
        d = active.get(sid)
        if not d or d.expired():
            return {"state": "expired"}
        if not cancel and not d.received:
            return {"state": "waiting"}
        if d.closed:
            return {"state": "expired"}
        active.pop(sid, None)
        photos = [] if cancel else d.photos
    d.close()
    return {
        "state": "cancelled" if cancel else "ready",
        "images": [base64.b64encode(f).decode() for f in photos],
    }
