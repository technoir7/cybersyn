"""Live mode: the war room's L starts one fixed live run, and its state is reported, never guessed."""

import importlib.util
import json
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("warroom_serve_live", REPO / "web" / "serve.py")
serve = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(serve)

GOOD = {"X-Cybersyn-Live": "start", "Host": "127.0.0.1:18777"}


def writer(events_path, n=2, then_sleep=0.0, code=0):
    """A stand-in for the live run: writes n events, optionally hangs, then exits with code."""
    script = (f"import json,time,sys\np={str(events_path)!r}\n"
              f"for i in range({n}):\n  open(p,'a').write(json.dumps({{'seq':i+1,'type':'beat'}})+'\\n')\n"
              f"time.sleep({then_sleep})\nprint('model refused the request')\nsys.exit({code})\n")
    return [sys.executable, "-c", script]


def live(tmp_path, **kw):
    ev = tmp_path / "live" / "events.jsonl"
    cmd = kw.pop("command", None) or writer(ev, **kw)
    return serve.LiveRun(cmd, ev, tmp_path / "live" / "process.log", stall_seconds=kw.get("stall", 30)), ev


def wait_state(run, states, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        s = run.status()
        if s["state"] in states:
            return s
        time.sleep(0.05)
    raise AssertionError(f"still {run.status()}")


def test_start_needs_the_pages_header_and_our_own_host(tmp_path):
    run, _ = live(tmp_path)
    assert serve.handle_post("/live/start", {}, run, 18777)[0] == 403
    assert serve.handle_post("/live/start", {**GOOD, "Host": "evil.example:18777"}, run, 18777)[0] == 403
    assert serve.handle_post("/live/start", {**GOOD, "Origin": "http://evil.example"}, run, 18777)[0] == 403
    assert run.status()["state"] == "idle"


def test_a_live_run_starts_fresh_and_finishes(tmp_path):
    run, ev = live(tmp_path)
    ev.parent.mkdir(parents=True)
    ev.write_text('{"seq": 99, "type": "beat"}\n')   # an older live run's log must not leak into this one
    status, _, body = serve.handle_post("/live/start", {**GOOD, "Origin": "http://127.0.0.1:18777"}, run, 18777)
    assert status == 200 and json.loads(body)["state"] == "running"
    assert wait_state(run, {"done"})["state"] == "done"
    assert [json.loads(line)["seq"] for line in ev.read_text().splitlines()] == [1, 2]


def test_only_one_live_run_at_a_time(tmp_path):
    run, _ = live(tmp_path, then_sleep=3)
    assert serve.handle_post("/live/start", GOOD, run, 18777)[0] == 200
    assert serve.handle_post("/live/start", GOOD, run, 18777)[0] == 409
    run.stop()


def test_a_failed_run_says_why(tmp_path):
    run, _ = live(tmp_path, code=1)
    run.start()
    s = wait_state(run, {"failed"})
    assert "exit code 1" in s["reason"] and "model refused the request" in s["reason"]


def test_a_run_that_stops_writing_events_is_stalled_and_stopped(tmp_path):
    ev = tmp_path / "live" / "events.jsonl"
    run = serve.LiveRun(writer(ev, n=1, then_sleep=30), ev, tmp_path / "live" / "process.log", stall_seconds=0.5)
    run.start()
    s = wait_state(run, {"stalled"})
    assert "no new event" in s["reason"]
    assert run.proc.poll() is not None   # the hung run was stopped, not left behind


def test_status_is_served_as_json(tmp_path):
    run, _ = live(tmp_path)
    status, ctype, body = serve.handle_live_status(run)
    assert status == 200 and ctype == "application/json" and json.loads(body)["state"] == "idle"
