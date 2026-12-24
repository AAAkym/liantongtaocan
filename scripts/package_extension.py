"""Bundle only the standalone MV3 files. Never include a profile or any account data."""

from pathlib import Path
import json
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
folder = ROOT / "extension"
manifest = json.loads((folder / "manifest.json").read_text("utf-8"))
files = [
    "manifest.json",
    "worker.js",
    "reader.js",
    "workbench.js",
    "start.html",
    "start.js",
    *manifest["icons"].values(),
]
destination = ROOT / "public/unihome-cmcc.zip"
with ZipFile(destination, "w", compression=ZIP_DEFLATED) as out:
    for name in files:
        out.write(folder / name, name)
with ZipFile(destination) as packed:
    assert packed.testzip() is None
    assert all(packed.read(f) == (folder / f).read_bytes() for f in files)
print("Extension", manifest["version"], "verified", len(files), "files")
