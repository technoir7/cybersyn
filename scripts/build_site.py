"""Build the war room as a static site that replays one recorded run, for GitHub Pages.

    python scripts/build_site.py OUT [RUN]      (RUN defaults to demo)

Each file is what web/serve.py would answer for that address, so the site and the local server
cannot drift apart. The three answers the pages fetch (events, org, report) are written as files
with those names: a static host ignores the query string, and the pages already skip events they
have seen, so serving every event on each poll replays the run correctly. LIVE has no server to
start a run on, so on the site it reports that and falls back to the replay.
"""

import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "web"))
import serve  # noqa: E402


def answer(target: str) -> bytes:
    status, _, body = serve.handle(target)
    if status != 200:
        raise SystemExit(f"{target} answered {status}: {body.decode('utf-8', 'replace')}")
    return body


def main(argv: list[str]) -> None:
    if len(argv) not in (2, 3):
        raise SystemExit(__doc__)
    out = Path(argv[1]).resolve()
    run = argv[2] if len(argv) == 3 else "demo"
    files = {path.lstrip("/") or "index.html": path for path in serve.STATIC_FILES}
    files |= {"events": f"/events?since=0&run={run}", "org": "/org", "report": f"/report?run={run}"}
    for name, target in files.items():
        dest = out / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(answer(target))
    (out / ".nojekyll").write_bytes(b"")
    print(f"{len(files)} files in {out} · run {run}")


if __name__ == "__main__":
    main(sys.argv)
