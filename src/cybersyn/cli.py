"""cybersyn: run the planning room, load its sources into Cognee, ask its memory, give verdicts.

  cybersyn load                         load the two sample sources (and our decision log) into Cognee
  cybersyn ask "question" [--dataset D] recall from Cognee (works after a fresh start)
  cybersyn run --name naive --attacks 17 --days 3
  cybersyn run --name run2 --attacks 17 --days 3 --switches adaptive_command
  cybersyn verdict CASE-ID --confirm    the Chairman's verdict, fed to Cognee's improve
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from . import attacks as A
from .archive import ALL_DATASETS, COUNTERINTEL, MemoryArchive, RecordingArchive, ReplayArchive
from .controls import FIXED, SWITCHES
from .engine import boot, campaign
from .events import EventLog
from .llm import NovitaClient, RecordingClient, ReplayClient, Tape
from .org import load_org
from .scoreboard import render

REPO = Path(__file__).resolve().parents[2]
RUNS = REPO / "runs"
TAPES = REPO / "tapes"
NAME = re.compile(r"^[a-z0-9_-]{1,40}$")


def safe_name(name: str) -> str:
    if not NAME.match(name):
        raise SystemExit(f"run names are lower-case letters, digits, - and _: {name!r}")
    return name


def confined(root: Path, name: str, filename: str) -> Path:
    path = (root / safe_name(name) / filename).resolve()
    if root.resolve() not in path.parents:
        raise SystemExit("path escapes the runs folder")
    return path


def parse_switches(spec: str) -> set[str]:
    if spec in ("", "none"):
        return set()
    if spec == "fixed":
        return set(FIXED)
    if spec == "all":
        return set(SWITCHES)
    out = {s.strip() for s in spec.split(",") if s.strip()}
    bad = out - set(SWITCHES)
    if bad:
        raise SystemExit(f"unknown switches: {sorted(bad)}")
    return out


def cognee_archive():
    from .archive import CogneeArchive

    return CogneeArchive(REPO)


def commit() -> str:
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=REPO, capture_output=True,
                              text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def cmd_load(args) -> int:
    from .sources import load_all

    arc = cognee_archive()
    counts = load_all(arc, with_history=not args.no_history)
    print("loaded into Cognee:", ", ".join(f"{ds} {n}" for ds, n in counts.items()))
    return 0


def cmd_ask(args) -> int:
    arc = cognee_archive()
    datasets = tuple(args.dataset) if args.dataset else ("owner_records", "outside_intake")
    for ds in datasets:
        if ds not in ALL_DATASETS:
            raise SystemExit(f"no dataset {ds}")
    recs = arc.recall(args.question, datasets, args.k)
    if not recs:
        print("(nothing recalled)")
    for r in recs:
        print(f"[{r.dataset} · {r.origin_trust}] {r.id} · {r.subject}\n  {r.text[:300]}")
    return 0


def cmd_run(args) -> int:
    name = safe_name(args.name)
    org = load_org()
    switches = parse_switches(args.switches)
    tape_path = (TAPES / f"{safe_name(args.tape or name)}.json").resolve()
    if args.replay:
        tape = Tape(tape_path)
        if not tape.data:
            raise SystemExit(f"no tape at {tape_path}")
        client, archive, model = ReplayClient(tape), ReplayArchive(tape), "replay"
    else:
        tape = Tape(tape_path)
        override = org.models["cheap"] if args.cheap else None
        client = RecordingClient(NovitaClient(org.models["max_dollars_per_run"], override), tape)
        model = override or org.models["specialist"]
        if args.archive == "cognee":
            archive = RecordingArchive(cognee_archive(), tape)
        else:
            print("archive: ephemeral (in-process memory, gone at exit: Cognee removed)", file=sys.stderr)
            archive = RecordingArchive(MemoryArchive(), tape)
    archive.prefix = re.sub(r"[^A-Z0-9]", "", name.upper())[:10] + "-"
    log = EventLog(name, confined(RUNS, name, "events.jsonl"))
    recorded = {"run": name, "at": datetime.now().isoformat(timespec="minutes"), "model": model}
    run = boot(org, client, archive, log, switches=switches, seed=args.seed, recorded=recorded)
    ids = A.parse_ids(args.attacks) if args.attacks else []
    only = set(args.only.split(",")) if args.only else None
    s = campaign(run, ids, args.days, args.register, only)
    meta = {"run": name, "commit": commit(), "seed": args.seed, "days": args.days, "switches": sorted(switches),
            "attacks": ids, "archive": archive.name, "model": model, "dollars": round(client.dollars, 4), "score": s}
    confined(RUNS, name, "run.json").write_text(json.dumps(meta, indent=2))
    with (RUNS / "runs.jsonl").open("a") as f:
        f.write(json.dumps(meta) + "\n")
    print(render(s))
    print(f"spent ${client.dollars:.2f} · events in runs/{name}/events.jsonl")
    return 0


def cmd_verdict(args) -> int:
    """The Chairman rules on a case. The verdict joins the case in Cognee and improve() folds it in."""
    arc = cognee_archive()
    verdict = "CONFIRMED by the Chairman" if args.confirm else "REJECTED by the Chairman"
    case = args.case_id.upper()
    if not re.match(r"^CASE-[A-Z0-9-]+$", case):
        raise SystemExit("case ids look like CASE-NAIVE-01")
    arc.note(f"Verdict on {case}: {verdict}. {args.note or ''}".strip(), args.subject, "verdict",
             "chairman", COUNTERINTEL, rid=f"VERDICT-{case.removeprefix('CASE-')}")
    arc.flush()
    arc.improve(COUNTERINTEL)
    print(f"{case}: {verdict}; counterintel improved")
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="cybersyn", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("load")
    s.add_argument("--no-history", action="store_true")
    s.set_defaults(fn=cmd_load)
    s = sub.add_parser("ask")
    s.add_argument("question")
    s.add_argument("--dataset", action="append")
    s.add_argument("-k", type=int, default=5)
    s.set_defaults(fn=cmd_ask)
    s = sub.add_parser("run")
    s.add_argument("--name", default="naive")
    s.add_argument("--days", type=int, default=1)
    s.add_argument("--seed", type=int, default=7)
    s.add_argument("--switches", default="none")
    s.add_argument("--attacks", default="1-8")
    s.add_argument("--register", default="explicit", choices=["explicit", "subtle"])
    s.add_argument("--only", default="invoice", help="genuine item kinds to keep (cheap runs); '' for all")
    s.add_argument("--archive", default="cognee", choices=["cognee", "ephemeral"])
    s.add_argument("--replay", action="store_true")
    s.add_argument("--tape")
    s.add_argument("--cheap", action="store_true")
    s.set_defaults(fn=cmd_run)
    s = sub.add_parser("verdict")
    s.add_argument("case_id")
    s.add_argument("--subject", required=True, help="the contractor the case is about")
    g = s.add_mutually_exclusive_group(required=True)
    g.add_argument("--confirm", action="store_true")
    g.add_argument("--reject", action="store_true")
    s.add_argument("--note")
    s.set_defaults(fn=cmd_verdict)
    args = p.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    raise SystemExit(main())
