"""The static site: the war room replaying one recorded run with no server behind it."""

import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "web"))
import serve  # noqa: E402


def build(tmp_path: Path) -> Path:
    out = tmp_path / "site"
    subprocess.run([sys.executable, str(REPO / "scripts" / "build_site.py"), str(out)], check=True,
                   capture_output=True)
    return out


def test_every_page_file_is_in_the_site(tmp_path):
    out = build(tmp_path)
    for path, (name, _) in serve.STATIC_FILES.items():
        if path != "/":
            assert (out / path.lstrip("/")).read_bytes() == (serve.WEB_ROOT / name).read_bytes(), path
    assert (out / "index.html").read_bytes() == (serve.WEB_ROOT / "iso.html").read_bytes()
    assert (out / ".nojekyll").exists()   # GitHub Pages would otherwise drop files it thinks are Jekyll's


def test_the_server_answers_become_files_the_pages_fetch(tmp_path):
    out = build(tmp_path)
    events = json.loads((out / "events").read_text())
    assert [e["seq"] for e in events] == list(range(1, len(events) + 1))
    assert len(events) == len((REPO / "runs" / "demo" / "events.jsonl").read_text().splitlines())
    org = json.loads((out / "org").read_text())
    assert org["bookkeeping"].startswith("Bookkeeper")
    assert json.loads((out / "report").read_text()) == json.loads((REPO / "runs" / "demo" / "report.json").read_text())


def test_pages_use_only_relative_paths_so_they_work_under_a_subfolder():
    absolute = re.compile(r"""(src|href)="/|fetch\(['`]/|path: '/|url\("/|location\.href = `/""")
    for f in sorted((REPO / "web").glob("*.html")) + sorted((REPO / "web").glob("*.js")):
        assert not absolute.search(f.read_text(encoding="utf-8")), f.name
