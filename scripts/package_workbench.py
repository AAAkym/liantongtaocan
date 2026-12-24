"""Package a clean Vite build and local service for Windows. No Python env or user files."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".work/release/unihome-windows.zip"


def notices():
    lock = json.loads((ROOT / "package-lock.json").read_bytes())
    for folder, spec in lock["packages"].items():
        if not folder or spec.get("dev"):
            continue
        path = ROOT / folder / "LICENSE"
        if not path.is_file():
            raise FileNotFoundError(path)
        yield f"{folder}  {spec['version']}\n" + path.read_text("utf-8")


def package():
    files = {
        "启动工作台.cmd", "配置模型密钥.cmd", "scripts/workbench.cmd", "scripts/launch.py",
        "requirements.txt", "data/catalog.xlsx", "data/zhengzhou.json",
        "dist/index.html", "dist/house.png", "dist/mark.svg", "dist/unihome-cmcc.zip",
        "backend/phone/LICENSE", "backend/phone/nacl-fast.min.js",
        "backend/phone/phone.html", "backend/phone/phone.js",
    }
    for pattern in ("backend/*.py", "dist/assets/*.js", "dist/assets/*.css", "dist/samples/*.png"):
        files.update(f.relative_to(ROOT).as_posix() for f in ROOT.glob(pattern))
    if sum(s.startswith("dist/samples/") for s in files) != 5:
        raise ValueError("Expected exactly five synthetic statements. Run npm run build in a clean checkout.")
    with ZipFile(ROOT / "dist/unihome-cmcc.zip") as z:
        for name in z.namelist():
            if Path(name).name != name or not name.endswith((".json", ".js", ".html", ".png")):
                raise ValueError(name)
            if (ROOT / "extension" / name).read_bytes() != z.read(name):
                raise ValueError("Rebuild the extension bundle before running npm run build")
            files.add("extension/" + name)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(OUT, "w", compression=ZIP_DEFLATED) as z:
        for name in sorted(files):
            z.write(ROOT / name, "UniHome/" + name)
        z.writestr("UniHome/THIRD-PARTY-NOTICES.txt", "\n\n".join(notices()))
        z.writestr("UniHome/使用说明.txt", """联通智家 · Windows 预构建版
完整解压到可写目录，准备 uv 或带 py 启动器的 Python 3.12，双击「启动工作台.cmd」。
首次启动需联网安装 Python 依赖。前端已构建，无需 Node.js。
浏览器访问 http://127.0.0.1:8766/?mode=local 使用本地模式，无需密钥和运营商账号。
在「套餐库」选择「原 Excel 六款」并点击「使用所选套餐」，再点「体验五口之家示例」。
核对后加入家庭，确认总账，查看月费 298 元的模拟方案。尝试输入「爸妈不转了」。
确认调整后再次核对总账，观察三处宽带仍需保留时的费用变化。退出时在启动窗口按 Ctrl+C。
样例仅供演示，实际费用和办理资格需另行核实。请勿使用真实客户资料。
源码与演示指南 https://github.com/AAAkym/liantongtaocan
""")
    with ZipFile(OUT) as z:
        if z.testzip():
            raise ValueError("Corrupt output")
        print(OUT.name, len(z.namelist()), "entries", OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    package()
