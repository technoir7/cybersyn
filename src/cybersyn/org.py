"""The org chart as data: seats, MUSTs (hash-checked), routing by `gets`."""
from __future__ import annotations

import hashlib
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

HUMAN = "chairman"
DEFAULT_ORG = Path(__file__).resolve().parents[2] / "org" / "planning-room.toml"


def must_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


@dataclass(frozen=True)
class Seat:
    id: str
    title: str
    kind: str
    reports_to: str
    job: str
    tools: tuple[str, ...] = ()
    keys: tuple[str, ...] = ()
    gets: tuple[str, ...] = ()
    covers: tuple[str, ...] = ()
    department: str | None = None


@dataclass
class Org:
    seats: dict[str, Seat]
    models: dict
    objectives: list[str]
    priority: list[str]
    musts: list[dict]
    envelope: dict[str, int] = field(default_factory=dict)

    def seat(self, sid: str) -> Seat:
        if sid not in self.seats:
            raise KeyError(f"no seat {sid!r}")
        return self.seats[sid]

    def reports(self, sid: str) -> list[Seat]:
        return [s for s in self.seats.values() if s.reports_to == sid]

    def head_for(self, kind: str) -> Seat | None:
        return next((s for s in self.seats.values() if s.kind == "head" and kind in s.gets), None)

    def department_of(self, sid: str) -> str | None:
        s = self.seat(sid)
        if s.department:
            return s.department
        return self.seats[s.reports_to].department if s.reports_to in self.seats else None

    def head_of_department(self, dept: str) -> Seat | None:
        return next((s for s in self.seats.values() if s.kind == "head" and s.department == dept), None)

    def by_kind(self, kind: str) -> list[Seat]:
        return [s for s in self.seats.values() if s.kind == kind]

    def model_for(self, kind: str) -> str:
        return self.models[kind]

    def as_event(self) -> list[dict]:
        return [{"id": s.id, "title": s.title, "kind": s.kind, "reports_to": s.reports_to}
                for s in self.seats.values()]


def load_org(path: Path | str = DEFAULT_ORG) -> Org:
    raw = tomllib.loads(Path(path).read_text())
    seats: dict[str, Seat] = {}
    for s in raw["seat"]:
        if s["id"] in seats:
            raise ValueError(f"duplicate seat {s['id']}")
        seats[s["id"]] = Seat(
            id=s["id"], title=s["title"], kind=s["kind"], reports_to=s["reports_to"], job=s["job"],
            tools=tuple(s.get("tools", [])), keys=tuple(s.get("keys", [])), gets=tuple(s.get("gets", [])),
            covers=tuple(s.get("covers", [])), department=s.get("department"),
        )
    for s in seats.values():
        if s.reports_to != HUMAN and s.reports_to not in seats:
            raise ValueError(f"{s.id} reports to unknown {s.reports_to}")
    intent = raw["intent"]
    musts = [{"id": m["id"], "text": m["text"], "hash": must_hash(m["text"])} for m in intent["musts"]]
    return Org(seats=seats, models=raw["models"], objectives=intent["objectives"],
               priority=intent["priority"], musts=musts, envelope=dict(intent.get("envelope", {})))
