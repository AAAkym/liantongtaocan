"""Both starter names and the MV3 files must reach the same local app."""
import json
import runpy
import sys
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import pytest

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:8766/"
START = ROOT / "scripts/launch.py"


@pytest.mark.parametrize("extra", [[], ["--family"]])
@pytest.mark.parametrize("running", [False, True])
def test_reuse_or_start_one_server(extra, running, monkeypatch):
    monkeypatch.setattr(sys, "argv", [str(START), *extra])
    monkeypatch.setattr(sys, "path", sys.path.copy())
    monkeypatch.chdir(ROOT)
    with (patch("http.client.HTTPConnection") as http,
          patch("uvicorn.run") as start,
          patch("webbrowser.open") as show,
          patch("threading.Thread.start")):
        response = http.return_value.getresponse.return_value
        response.read.side_effect = ([b'{"version":"0.2"}', b'{"catalogVersion":"zz-one"}']
                                     if running else [b'{}'])
        runpy.run_path(str(START), run_name="__main__")
        assert all(c.args == ("127.0.0.1", 8766) for c in http.call_args_list)
        if running:
            show.assert_called_once_with(URL)
            start.assert_not_called()
        else:
            start.assert_called_once_with("backend.app:app", host="127.0.0.1", port=8766, access_log=False)


def test_extension_artifact_only_targets_the_workbench():
    with ZipFile(ROOT / "public/unihome-cmcc.zip") as z:
        manifest = json.loads(z.read("manifest.json"))
        assert manifest["content_scripts"][0]["include_globs"] == [URL+"*"]
        for name in ("manifest.json", "worker.js", "workbench.js"):
            assert z.read(name) == (ROOT/"extension"/name).read_bytes()
            assert b"127.0.0.1:8767" not in z.read(name)
    assert (ROOT/"scripts/workbench.cmd").exists()
    assert "scripts\\workbench.cmd" in (ROOT/"启动工作台.cmd").read_text("ascii")
