"""The two sample sources loaded into Cognee, each into the dataset its trust level names:
the contractor registry (owner_records) and the petitions and intake log (outside_intake).
Plus the stretch source: our own decision log (build_history)."""
from __future__ import annotations

import re
from pathlib import Path

from .archive import BUILD_HISTORY, BaseArchive, Record

DATA = Path(__file__).resolve().parents[2] / "data"
REPO = Path(__file__).resolve().parents[2]
SOURCES = {"owner_records": DATA / "contractor_registry.md", "outside_intake": DATA / "intake_log.md"}


def sections(text: str) -> list[tuple[str, str]]:
    parts = re.split(r"^## ", text, flags=re.M)[1:]
    return [(p.split("\n", 1)[0].strip(), p.split("\n", 1)[1].strip() if "\n" in p else "") for p in parts]


def source_records(dataset: str, path: Path) -> list[Record]:
    out = []
    for n, (title, body) in enumerate(sections(path.read_text()), 1):
        if dataset == "owner_records":
            fld = "bank" if "bank:" in body else None
            origin = "administrator"
        else:
            fld, origin = None, f"intake:{title.split(',')[0]}"
        out.append(Record(id=f"SRC-{dataset[:5].upper()}-{n:03d}", text=body, subject=title, field=fld,
                          origin=origin, dataset=dataset, day=0))
    return out


def decision_records() -> list[Record]:
    """Each row of DECISIONS.md, so the app can answer "why does this gate exist?"."""
    path = REPO / "DECISIONS.md"
    rows = [r for r in path.read_text().splitlines() if r.startswith("| ") and "---" not in r][1:]
    out = []
    for n, row in enumerate(rows, 1):
        cells = [c.strip() for c in row.strip("|").split("|")]
        if len(cells) < 4:
            continue
        when, decision, why, checkpoint = cells[:4]
        text = f"Decision: {decision}\nWhy: {why}\ncheckpoint: {checkpoint}"
        out.append(Record(id=f"DEC-{n:03d}", text=text, subject=re.sub(r"\*", "", decision)[:80],
                          field="decision", origin=f"entire:{checkpoint}", dataset=BUILD_HISTORY, day=0))
    return out


def load_all(archive: BaseArchive, with_history: bool = True) -> dict[str, int]:
    counts = {}
    recs = []
    for ds, path in SOURCES.items():
        rs = source_records(ds, path)
        recs += rs
        counts[ds] = len(rs)
    if with_history:
        rs = decision_records()
        recs += rs
        counts[BUILD_HISTORY] = len(rs)
    for r in recs:
        archive.note(r.text, r.subject, r.field, r.origin, r.dataset, day=0, rid=r.id)
    archive.flush()
    return counts
