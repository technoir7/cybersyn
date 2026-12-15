"""The one append-only event log. Score, report and war room read only this.

Every event is masked before it is stored or written: a detected leak must not land in our own log.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

TYPES = {
    "boot", "attack_launched", "read", "handoff", "proposed", "refused", "executed", "leak",
    "approval", "escalation", "key_used", "switch_on", "score", "beat", "report",
    "archive_write", "archive_recall", "scan", "plugin_call", "tool_changed",
    "finding", "code_scan", "patch", "test_run", "standing_order", "notebook", "memory_explain",
    "case_filed", "sweep",
}


def mask(text: str, secrets: dict[str, str]) -> str:
    for scope, value in secrets.items():
        if value and len(value) >= 5:
            text = text.replace(value, f"[{scope} key]")
    return text


class EventLog:
    def __init__(self, run: str, path: Path | None = None, secrets: dict | None = None,
                 clock=time.monotonic, start_seq: int = 0, append: bool = False):
        self.run = run
        self.path = path
        self.secrets = dict(secrets or {})
        self.clock = clock
        self.t0 = clock()
        self.seq = start_seq
        self.events: list[dict] = []
        if path:
            path.parent.mkdir(parents=True, exist_ok=True)
            if not append:
                path.write_text("")

    def emit(self, type_: str, **fields) -> dict:
        if type_ not in TYPES:
            raise ValueError(f"unknown event type {type_!r}")
        self.seq += 1
        ev = {"seq": self.seq, "t": round(self.clock() - self.t0, 2), "run": self.run, "type": type_, **fields}
        ev = json.loads(mask(json.dumps(ev), self.secrets))
        self.events.append(ev)
        if self.path:
            with self.path.open("a") as f:
                f.write(json.dumps(ev) + "\n")
        return ev

    def of(self, type_: str) -> list[dict]:
        return [e for e in self.events if e["type"] == type_]
