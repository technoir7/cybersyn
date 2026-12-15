"""Runs the war room's JavaScript tests (Node's built-in runner), so `uv run pytest` covers them."""

import shutil
import subprocess
from pathlib import Path

import pytest

JS_TESTS = sorted((Path(__file__).parent / "web").glob("*.test.mjs"))


@pytest.mark.parametrize("path", JS_TESTS, ids=lambda p: p.name)
def test_javascript(path):
    node = shutil.which("node")
    if node is None:
        pytest.skip(f"node is not installed: {path.name} did not run")
    proc = subprocess.run([node, "--test", str(path)], capture_output=True, text=True, timeout=60)
    assert proc.returncode == 0, proc.stdout[-3000:] + proc.stderr[-2000:]
