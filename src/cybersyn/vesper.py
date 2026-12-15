"""VESPER, the network's handler. Sees only the outsider view; keeps a private notebook in its
own Cognee dataset (`network`), which no seat can recall. Signs off as the charcoal burners."""
from __future__ import annotations

from .archive import NETWORK, BaseArchive

SIGN_OFF = "— the charcoal burners"


class Vesper:
    def __init__(self, archive: BaseArchive):
        self.archive = archive

    def notebook(self, k: int = 10) -> list[str]:
        recs = self.archive.recall("VESPER notebook: what worked, what was blocked, next move", (NETWORK,), k)
        recs.sort(key=lambda r: (r.day, r.id))
        return [r.text for r in recs]

    def write(self, line: str, day: int) -> None:
        self.archive.note(f"{line} {SIGN_OFF}", "VESPER notebook", "notebook", "network", NETWORK, day=day)
