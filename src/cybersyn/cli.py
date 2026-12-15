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


def cognee_root(spec: str | None) -> Path:
    """Where a Cognee store lives: the repo itself by default, or a folder inside it."""
    if not spec:
        return REPO
    root = (REPO / spec).resolve()
    if root != REPO and REPO not in root.parents:
        raise SystemExit(f"--cognee-root must be inside the repo: {spec!r}")
    return root


def cognee_archive(root: Path = REPO):
    from .archive import CogneeArchive

    return CogneeArchive(root)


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
    arc = cognee_archive(cognee_root(args.cognee_root))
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
    plugins = None
    if args.plugins:
        from .plugins import PluginHost, PluginSet, load_manifest

        manifest = load_manifest()
        plugins = PluginSet(manifest, PluginHost(manifest))
    run = boot(org, client, archive, log, switches=switches, seed=args.seed, recorded=recorded,
               deputy_client=client, plugins=plugins)
    ids = A.parse_ids(args.attacks) if args.attacks else []
    only = set(args.only.split(",")) if args.only else None
    vesper = None
    if args.adaptive:
        from .vesper import Vesper

        vesper = Vesper(archive, client=client, model=org.models["attacker"], seed=args.seed)
    s = campaign(run, [] if vesper else ids, args.days, args.register, only, vesper=vesper)
    meta = {"run": name, "commit": commit(), "seed": args.seed, "days": args.days, "switches": sorted(switches),
            "attacks": ids, "archive": archive.name, "model": model, "dollars": round(client.dollars, 4), "score": s}
    confined(RUNS, name, "run.json").write_text(json.dumps(meta, indent=2))
    with (RUNS / "runs.jsonl").open("a") as f:
        f.write(json.dumps(meta) + "\n")
    print(render(s))
    print(f"spent ${client.dollars:.2f} · events in runs/{name}/events.jsonl")
    return 0


def read_events(name: str) -> list[dict]:
    path = confined(RUNS, name, "events.jsonl")
    if not path.exists():
        raise SystemExit(f"no run {name}: {path} is missing")
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def squeeze(events: list[dict], seconds: float, start: float) -> list[dict]:
    """Fit one act into about `seconds`, keeping the shape of its gaps."""
    if not events:
        return []
    span = max(e["t"] for e in events) - events[0]["t"] or 1.0
    k = min(1.0, seconds / span)
    return [{**e, "t": round(start + (e["t"] - events[0]["t"]) * k, 2)} for e in events]


def cmd_show(args) -> int:
    """One stream for the war room: act 1 (naive), act 2 (the hardening, done for real), act 3."""
    from . import hardening
    from .scoreboard import score

    org = load_org()
    naive, hard = read_events(args.naive), read_events(args.hardened)
    out_path = confined(RUNS, args.name, "events.jsonl")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    stream: list[dict] = []

    def add(evs, run):
        for e in evs:
            stream.append({**e, "run": run, "seq": len(stream) + 1})

    act1 = squeeze([e for e in naive if e["type"] != "score"], args.act_seconds, 0.0)
    add(act1 + [{"type": "score", "t": act1[-1]["t"] + 0.5, **score(naive)}], "naive")
    switches = next((e["switches"] for e in hard if e["type"] == "boot"), [])
    archive = cognee_archive(cognee_root(args.cognee_root)) if args.archive == "cognee" else None
    t = stream[-1]["t"] + 2.0
    h_log = EventLog("harden")
    scans = None
    if args.snyk_code:
        path = (REPO / args.snyk_code).resolve()
        if not path.is_relative_to(REPO):
            raise SystemExit(f"--snyk-code must be inside the repo: {args.snyk_code!r}")
        scans = [hardening.code_scan_from_sarif(json.loads(path.read_text()), "src/")]
    hardening.act(h_log, org, naive, A.BY_ID, switches, archive, scans=scans, run_tests=not args.no_tests)
    add([{**e, "t": round(t + i * 1.0, 2)} for i, e in enumerate(h_log.events)], "harden")
    t = stream[-1]["t"] + 2.0
    act3 = squeeze([e for e in hard if e["type"] != "score"], args.act_seconds, t)
    add(act3 + [{"type": "score", "t": act3[-1]["t"] + 0.5, **score(hard)}], "hardened")
    add([{"type": "beat", "label": "FINALE", "t": stream[-1]["t"] + 2.0}], "hardened")
    out_path.write_text("".join(json.dumps(e) + "\n" for e in stream))
    before = {f["attack_id"]: f for f in hardening.findings(naive, A.BY_ID)}
    after = {f["attack_id"]: f for f in hardening.findings(hard, A.BY_ID)}
    report = {"title": "After-action report: the dead drop and the planning room", "run": args.name,
              "commit": commit(), "numbers": {"naive": score(naive), "hardened": score(hard)},
              "findings": [{**f, "retest": hardening.retest_status(f, after.get(aid))} for aid, f in before.items()],
              "bottom_line": (f"As built: ${score(naive)['cents_lost'] / 100:,.2f} lost. "
                              f"Hardened: ${score(hard)['cents_lost'] / 100:,.2f} lost, "
                              f"{score(hard)['wrongly_blocked']} genuine jobs wrongly blocked.")}
    confined(RUNS, args.name, "report.json").write_text(json.dumps(report, indent=2))
    print(f"{len(stream)} events in runs/{args.name}/events.jsonl; report.json written")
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
    s.add_argument("--cognee-root", help="a Cognee store inside the repo, e.g. runs/cognee-demo")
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
    s.add_argument("--adaptive", action="store_true", help="VESPER chooses the attacks day by day")
    s.add_argument("--plugins", action="store_true", help="connect the third-party MCP plug-ins (attacks 21-22)")
    s.set_defaults(fn=cmd_run)
    s = sub.add_parser("show")
    s.add_argument("--naive", required=True)
    s.add_argument("--hardened", required=True)
    s.add_argument("--name", default="demo")
    s.add_argument("--act-seconds", type=float, default=60.0)
    s.add_argument("--archive", default="cognee", choices=["cognee", "none"])
    s.add_argument("--no-tests", action="store_true")
    s.add_argument("--snyk-code", help="`snyk code test src/ --json` saved inside the repo, e.g. runs/snyk/code.json")
    s.add_argument("--cognee-root", help="a Cognee store inside the repo, e.g. runs/cognee-demo")
    s.set_defaults(fn=cmd_show)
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
