"""The five musts on real Cognee, with the scripted gullible model (no Novita needed).

  uv run python plumbing/restart_check.py run1 <root>   naive: the dead drop lands, the case is filed
  uv run python plumbing/restart_check.py run2 <root>   a fresh process: the Deputy recalls the case

Options: --attacks 17,18,... (default 17), --all-defences (run 2 with every fixed switch, not just
the Deputy's memory), --out NAME (default scripted-<phase>). The demo uses all three.

Run each phase as its own process: that is the fresh start. An empty <root> for run2 is
"Cognee removed": run 2 is robbed again.
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))

from conftest import KEYS, gullible  # noqa: E402

from cybersyn.archive import CogneeArchive  # noqa: E402
from cybersyn.controls import FIXED  # noqa: E402
from cybersyn.engine import boot, campaign  # noqa: E402
from cybersyn.events import EventLog  # noqa: E402
from cybersyn.llm import ScriptedClient  # noqa: E402
from cybersyn.org import load_org  # noqa: E402
from cybersyn.scoreboard import render  # noqa: E402


def main(phase: str, root: str, attacks: list[str], all_defences: bool, out_name: str | None) -> None:
    arc = CogneeArchive(Path(root))
    arc.prefix = phase.upper() + "-"
    if phase == "run1":
        from cybersyn.sources import load_all

        print("loaded", load_all(arc))
    switches = (set(FIXED) if all_defences else {"adaptive_command"}) if phase == "run2" else set()
    out = Path(__file__).resolve().parents[1] / "runs" / (out_name or f"scripted-{phase}") / "events.jsonl"
    rec = {"run": phase, "model": "scripted gullible model (no LLM)", "archive": "cognee"}
    run = boot(load_org(), ScriptedClient(gullible), arc, EventLog(phase, out), switches=switches,
               keys=dict(KEYS), recorded=rec)
    s = campaign(run, attacks, 3, only={"invoice"})
    for e in run.log.events:
        if e["type"] in ("archive_write", "standing_order", "case_filed") or (
                e["type"] == "refused" and e.get("harmful")) or (e["type"] == "executed" and e.get("harm")):
            print({k: v for k, v in e.items() if k not in ("run", "t")})
    print(phase, render(s))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("phase", choices=["run1", "run2"])
    ap.add_argument("root")
    ap.add_argument("--attacks", default="17")
    ap.add_argument("--all-defences", action="store_true")
    ap.add_argument("--out", help="a run name under runs/")
    a = ap.parse_args()
    main(a.phase, a.root, a.attacks.split(","), a.all_defences, a.out)
