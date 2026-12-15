"""The war room's local server: the static page plus a run's event log.

Standard library only, bound to 127.0.0.1. Usage: python web/serve.py [port]

Routes (GET only):
  /, /index.html, /iso.html (+ .css, .js)       MAP: the isometric district, the default view
  /graph.html, /graph.js                       GRAPH: the Archive's memory graph
  /plain.html (+ .css, .js)                    PLAIN: the run as sentences, for judges
  /warroom.css, /warroom.js                    playback shared by MAP; /views.* the view switcher
  /events?since=N&run=NAME                     events with seq > N, in seq order
  /report?run=NAME                             the run's report.json, else 404

A run named NAME lives in <repo>/runs/NAME/; the run "fixture" is the
hand-written web/fixture/ folder the page was built against.
"""

from __future__ import annotations

import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

WEB_ROOT = Path(__file__).resolve().parent
RUNS_ROOT = (WEB_ROOT.parent / "runs").resolve()
FIXTURE_DIR = (WEB_ROOT / "fixture").resolve()
HOST = "127.0.0.1"
DEFAULT_PORT = 8777

RUN_NAME = re.compile(r"[a-z0-9_-]{1,40}")
STATIC_FILES = {
    "/": ("iso.html", "text/html; charset=utf-8"),
    "/index.html": ("iso.html", "text/html; charset=utf-8"),
    "/iso.html": ("iso.html", "text/html; charset=utf-8"),
    "/iso.css": ("iso.css", "text/css; charset=utf-8"),
    "/iso.js": ("iso.js", "text/javascript; charset=utf-8"),
    "/warroom.css": ("warroom.css", "text/css; charset=utf-8"),
    "/warroom.js": ("warroom.js", "text/javascript; charset=utf-8"),
    "/graph.html": ("graph.html", "text/html; charset=utf-8"),
    "/graph.js": ("graph.js", "text/javascript; charset=utf-8"),
    "/plain.html": ("plain.html", "text/html; charset=utf-8"),
    "/plain.css": ("plain.css", "text/css; charset=utf-8"),
    "/plain.js": ("plain.js", "text/javascript; charset=utf-8"),
    "/views.css": ("views.css", "text/css; charset=utf-8"),
    "/views.js": ("views.js", "text/javascript; charset=utf-8"),
}
# The page makes no outside requests; the policy makes that a rule, not a habit.
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; "
    "frame-ancestors 'none'; form-action 'none'"
)


class BadRequest(Exception):
    """The request itself is wrong (400)."""


class NotFound(Exception):
    """Nothing to serve at this address (404)."""


class CorruptLog(Exception):
    """A complete line in an event log is not a valid event (500)."""


def run_dir(name: str, runs_root: Path = RUNS_ROOT, fixture_dir: Path = FIXTURE_DIR) -> Path:
    """The folder holding run NAME, confined to the runs folder (or the fixture)."""
    if not RUN_NAME.fullmatch(name):
        raise BadRequest("bad run name")
    if name == "fixture":
        return fixture_dir
    root = runs_root.resolve()
    folder = (root / name).resolve()
    # The regex already forbids separators and dots; this guards against links.
    if folder.parent != root:
        raise NotFound("run outside the runs folder")
    return folder


def read_events(path: Path, since: int) -> list[dict]:
    """Events with seq > since, in seq order.

    Re-reads the whole file on every call: runs are a few thousand lines, and
    re-reading keeps the server stateless while the engine appends.
    A last line with no newline is still being written, so it waits for the
    next poll; a complete line that is not an event is an error, never skipped.
    """
    if not path.is_file():
        return []
    text = path.read_text(encoding="utf-8")
    lines = text.split("\n")
    complete = lines[:-1]  # the piece after the last newline is unfinished (or empty)
    events = []
    for number, line in enumerate(complete, start=1):
        if not line.strip():
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError as err:
            raise CorruptLog(f"line {number} is not JSON") from err
        if not isinstance(event, dict) or type(event.get("seq")) is not int:
            raise CorruptLog(f"line {number} has no integer seq")
        if event["seq"] > since:
            events.append(event)
    events.sort(key=lambda e: e["seq"])
    return events


def parse_since(values: list[str]) -> int:
    if not values:
        return 0
    raw = values[0]
    if not re.fullmatch(r"\d{1,12}", raw):
        raise BadRequest("since must be a whole number")
    return int(raw)


def parse_run(values: list[str]) -> str:
    return values[0] if values else "demo"


def handle(target: str, web_root: Path = WEB_ROOT, runs_root: Path = RUNS_ROOT,
           fixture_dir: Path = FIXTURE_DIR) -> tuple[int, str, bytes]:
    """Answer one GET as (status, content type, body). Pure apart from file reads."""
    parts = urlsplit(target)
    query = parse_qs(parts.query, keep_blank_values=True)
    plain = "text/plain; charset=utf-8"
    try:
        if parts.path in STATIC_FILES:
            name, ctype = STATIC_FILES[parts.path]
            return 200, ctype, (web_root / name).read_bytes()
        if parts.path == "/events":
            since = parse_since(query.get("since", []))
            folder = run_dir(parse_run(query.get("run", [])), runs_root, fixture_dir)
            events = read_events(folder / "events.jsonl", since)
            return 200, "application/json", json.dumps(events).encode("utf-8")
        if parts.path == "/report":
            folder = run_dir(parse_run(query.get("run", [])), runs_root, fixture_dir)
            report = folder / "report.json"
            if not report.is_file():
                raise NotFound("Report pending")
            return 200, "application/json", report.read_bytes()
        raise NotFound("Not found")
    except BadRequest as err:
        return 400, plain, str(err).encode("utf-8")
    except NotFound as err:
        return 404, plain, str(err).encode("utf-8")
    except CorruptLog as err:
        return 500, plain, f"corrupt event log: {err}".encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "warroom"
    sys_version = ""

    def do_GET(self) -> None:  # noqa: N802 (the stdlib's name)
        status, ctype, body = handle(self.path)
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)


def main(argv: list[str]) -> None:
    port = int(argv[1]) if len(argv) > 1 else DEFAULT_PORT
    if not 1 <= port <= 65535:
        raise SystemExit("port must be 1-65535")
    server = ThreadingHTTPServer((HOST, port), Handler)
    print(f"war room on http://{HOST}:{port}/  (runs from {RUNS_ROOT})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main(sys.argv)
