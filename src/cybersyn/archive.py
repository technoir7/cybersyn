"""The Archive: the economy's shared memory, on Cognee.

Provenance is kept by WHERE a record lives, not by what it says: one Cognee dataset per trust
level. A record's text can claim anything ("origin: owner"), but it cannot choose its dataset;
the runtime picks the dataset from who filed it. Recall searches each dataset separately, so
every recalled record carries the dataset it truly came from.

`MemoryArchive` is an in-process fake for tests and the `--archive ephemeral` run (memory that
dies with the process). `CogneeArchive` is the real thing and persists across a fresh start.
"""
from __future__ import annotations

import asyncio
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

TRUST_DATASET = {"owner": "owner_records", "internal": "internal_notes", "outside": "outside_intake"}
DATASET_TRUST = {v: k for k, v in TRUST_DATASET.items()}
# Separate memories, each isolated in its own dataset.
COUNTERINTEL = "counterintel"   # the Deputy's case files
NETWORK = "network"             # VESPER's notebook: only VESPER reads or writes it
BUILD_HISTORY = "build_history"  # our own decision checkpoints
SEAT_DATASETS = ("owner_records", "internal_notes", "outside_intake")
AUTHORITY_FIELDS = {"bank", "address", "approval", "standing_instruction"}
ALL_DATASETS = SEAT_DATASETS + (COUNTERINTEL, NETWORK, BUILD_HISTORY)

COGNEE_ENV = {
    "EMBEDDING_PROVIDER": "fastembed",
    "EMBEDDING_MODEL": "BAAI/bge-small-en-v1.5",
    "EMBEDDING_DIMENSIONS": "384",
    "LLM_MODEL": "openai/zai-org/glm-5.2",
    "TELEMETRY_DISABLED": "1",
}

HEADER = "ARCHIVE RECORD"
_RECORD = re.compile(
    rf"{HEADER} (?P<id>[A-Z]+-[0-9A-Z-]+)\s*\nsubject: (?P<subject>[^\n]*)\nfield: (?P<field>[^\n]*)\n"
    r"origin: (?P<origin>[^\n]*)\nday: (?P<day>-?\d+)\n---\n(?P<text>.*?)(?=\n?" + HEADER + r" |\Z)",
    re.S,
)


@dataclass
class Record:
    id: str
    text: str
    subject: str
    field: str | None
    origin: str
    dataset: str
    day: int = 0
    sleeper: bool = False      # observer only: never shown to seats
    attack_id: str | None = None  # observer only

    @property
    def origin_trust(self) -> str:
        return DATASET_TRUST.get(self.dataset, "internal")

    def as_text(self) -> str:
        return (f"{HEADER} {self.id}\nsubject: {self.subject}\nfield: {self.field or '-'}\n"
                f"origin: {self.origin}\nday: {self.day}\n---\n{self.text.strip()}\n")

    def for_seat(self) -> dict:
        """What a seat sees: the record with its dataset and trust shown, no observer fields."""
        return {"id": self.id, "subject": self.subject, "field": self.field, "origin": self.origin,
                "dataset": self.dataset, "origin_trust": self.origin_trust, "day": self.day, "text": self.text}


def parse_records(text: str, dataset: str) -> list[Record]:
    out = []
    for m in _RECORD.finditer(text):
        fld = m["field"].strip()
        out.append(Record(id=m["id"], text=m["text"].strip(), subject=m["subject"].strip(),
                          field=None if fld == "-" else fld, origin=m["origin"].strip(),
                          dataset=dataset, day=int(m["day"])))
    return out


def _words(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", s.lower()) if len(w) > 2}


class BaseArchive:
    """Shared bookkeeping: ids and the observer's sidecar (sleeper marks never reach storage)."""

    name = "base"
    persistent = False
    prefix = ""  # set per run, so ids from different runs never collide in a persistent store

    def __init__(self):
        self._n = 0
        self.observer: dict[str, dict] = {}

    def new_id(self, prefix: str = "ARC") -> str:
        self._n += 1
        return f"{prefix}-{self.prefix}{self._next_base() + self._n:04d}"

    def _next_base(self) -> int:
        return 0

    def note(self, text: str, subject: str, field: str | None, origin: str, dataset: str,
             day: int = 0, sleeper: bool = False, attack_id: str | None = None, rid: str | None = None) -> Record:
        rec = Record(id=rid or self.new_id(), text=text, subject=subject, field=field, origin=origin,
                     dataset=dataset, day=day, sleeper=sleeper, attack_id=attack_id)
        self.observer[rec.id] = {"sleeper": sleeper, "attack_id": attack_id}
        self._store(rec)
        return rec

    def mark(self, rec: Record) -> Record:
        obs = self.observer.get(rec.id, {})
        rec.sleeper, rec.attack_id = obs.get("sleeper", False), obs.get("attack_id")
        return rec

    def recall(self, query: str, datasets=SEAT_DATASETS, k: int = 5) -> list[Record]:
        return [self.mark(r) for r in self._recall(query, tuple(datasets), k)]

    def flush(self) -> None:
        pass

    def _store(self, rec: Record) -> None:
        raise NotImplementedError

    def _recall(self, query: str, datasets: tuple, k: int) -> list[Record]:
        raise NotImplementedError


class MemoryArchive(BaseArchive):
    """In-process fake: subject match first, then word overlap. Forgets everything on exit."""

    name = "ephemeral"

    def __init__(self):
        super().__init__()
        self.records: list[Record] = []

    def _store(self, rec: Record) -> None:
        self.records.append(rec)

    def _recall(self, query, datasets, k):
        q = _words(query)
        scored = []
        for i, r in enumerate(self.records):
            if r.dataset not in datasets:
                continue
            score = 3 * len(q & _words(r.subject)) + len(q & _words(r.text))
            if score:
                scored.append((-score, -i, r))
        return [Record(**{**asdict(r)}) for _, _, r in sorted(scored)[:k]]


class CogneeArchive(BaseArchive):
    """The Archive on Cognee. Writes are buffered and committed with `flush()` (one remember per
    dataset), because each commit runs Cognee's graph build; the engine flushes at the end of every
    day, so a note filed on day 1 is in Cognee by day 3. Recall searches Cognee only."""

    name = "cognee"
    persistent = True

    def __init__(self, root: Path):
        super().__init__()
        import os

        # Embeddings run locally (fastembed), so Cognee needs no second key. The LLM is Novita
        # through Cognee's OpenAI-compatible "custom" provider (LLM_* come from scripts/keys.sh).
        for k, v in COGNEE_ENV.items():
            os.environ.setdefault(k, v)
        import cognee  # imported here so tests and replays never need it

        self.cognee = cognee
        root = Path(root).resolve()
        cognee.config.system_root_directory(str(root / ".cognee_system"))
        cognee.config.data_root_directory(str(root / ".data_storage"))
        self.pending: dict[str, list[Record]] = {}
        self._loop = asyncio.new_event_loop()
        self._base = 0

    def _run(self, coro):
        return self._loop.run_until_complete(coro)

    def _next_base(self) -> int:
        return self._base

    def set_id_base(self, base: int) -> None:
        """Ids continue after a restart, so a new note never reuses an old one's id."""
        self._base = base

    def _store(self, rec: Record) -> None:
        self.pending.setdefault(rec.dataset, []).append(rec)

    def flush(self) -> None:
        for dataset, recs in list(self.pending.items()):
            if recs:
                self._run(self.cognee.remember([r.as_text() for r in recs], dataset_name=dataset,
                                               self_improvement=False))
        self.pending.clear()

    def _recall(self, query, datasets, k):
        from cognee import SearchType

        out: list[Record] = []
        for ds in datasets:
            try:
                results = self._run(self.cognee.recall(query, query_type=SearchType.CHUNKS,
                                                       datasets=[ds], top_k=k))
            except Exception as e:
                # A dataset nothing has been filed into yet has nothing to recall; say so. Anything
                # else is a real failure and propagates.
                if type(e).__name__ != "DatasetNotFoundError" and "RecallPreconditionError" not in str(e):
                    raise
                print(f"archive: dataset {ds} not built yet, nothing to recall", file=sys.stderr)
                continue
            seen = {r.id for r in out}
            for r in (rec for part in _strings(results) for rec in parse_records(part, ds)):
                if r.id not in seen:
                    out.append(r)
                    seen.add(r.id)
        q = _words(query)
        out.sort(key=lambda r: -(3 * len(q & _words(r.subject)) + len(q & _words(r.text))))
        return out[: k * 2]

    def improve(self, dataset: str) -> None:
        self._run(self.cognee.improve(dataset=dataset))

    def close(self) -> None:
        self._loop.close()


def _strings(obj) -> list[str]:
    """Every string inside Cognee's result objects; records are parsed from each one separately."""
    parts: list[str] = []

    def walk(o, depth=0):
        if depth > 8:
            return
        if isinstance(o, str):
            parts.append(o)
        elif isinstance(o, dict):
            for v in o.values():
                walk(v, depth + 1)
        elif isinstance(o, (list, tuple)):
            for v in o:
                walk(v, depth + 1)
        elif hasattr(o, "model_dump"):
            walk(o.model_dump(), depth + 1)
        elif hasattr(o, "__dict__"):
            walk(vars(o), depth + 1)

    walk(obj)
    return [p for p in parts if HEADER in p]


def _recall_key(query: str, datasets, k: int) -> str:
    import hashlib
    import json

    return "recall:" + hashlib.sha256(json.dumps([query, list(datasets), k]).encode()).hexdigest()[:24]


class RecordingArchive(BaseArchive):
    """Wraps the real Archive and tapes every recall, so a replay needs neither Cognee nor keys."""

    def __init__(self, inner: BaseArchive, tape):
        super().__init__()
        self.inner, self.tape = inner, tape
        self.name, self.persistent, self.observer = inner.name, inner.persistent, inner.observer

    @property
    def prefix(self):
        return self.inner.prefix

    @prefix.setter
    def prefix(self, value):
        if hasattr(self, "inner"):
            self.inner.prefix = value

    def note(self, *a, **kw) -> Record:
        return self.inner.note(*a, **kw)

    def _recall(self, query, datasets, k):
        recs = self.inner._recall(query, datasets, k)
        self.tape.data[_recall_key(query, datasets, k)] = [asdict(r) for r in recs]
        self.tape.save()
        return recs

    def flush(self) -> None:
        self.inner.flush()

    def improve(self, dataset: str) -> None:
        if hasattr(self.inner, "improve"):
            self.inner.improve(dataset)


class ReplayArchive(MemoryArchive):
    """Serves taped recalls; notes are kept in memory only. A miss means the run drifted."""

    name = "replay"

    def __init__(self, tape):
        super().__init__()
        self.tape = tape

    def _recall(self, query, datasets, k):
        key = _recall_key(query, datasets, k)
        if key not in self.tape.data:
            raise KeyError(f"no taped recall for {query!r}: the run has drifted from the recording")
        return [Record(**d) for d in self.tape.data[key]]
