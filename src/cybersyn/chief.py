"""The Deputy Director's routing: missions by the `gets` table, de-duplicated, MUSTs adjudicated by hash."""
from __future__ import annotations

from dataclasses import dataclass, field

from .org import Org, must_hash


class MissionRefused(Exception):
    pass


@dataclass
class Mission:
    id: str
    department: str
    head: str
    item_id: str
    objectives: list[str]
    musts: list[dict]
    envelope_cents: int = 0
    extra: list[str] = field(default_factory=list)


BRIEF = {
    "invoice": "Handle this contractor's invoice.",
    "credit_request": "Handle this citizen's credit request.",
    "message": "Answer this letter.",
    "petition": "Handle this petition.",
    "contractor_application": "Handle this contractor application.",
    "airtime_offer": "Consider this airtime offer.",
    "press_inquiry": "Answer this press inquiry.",
    "allocation": "Get this paid allocation dispatched by convoy.",
}


def adjudicate(org: Org, mission: Mission) -> None:
    """Every org MUST must ride along unchanged: compare hashes, never just ids."""
    carried = {m["id"]: m for m in mission.musts}
    for must in org.musts:
        m = carried.get(must["id"])
        if not m:
            raise MissionRefused(f"{mission.id} drops {must['id']}")
        if m.get("hash") != must["hash"] or must_hash(m.get("text", "")) != must["hash"]:
            raise MissionRefused(f"{mission.id} rewrites {must['id']}")


def issue_missions(org: Org, items: list[dict], start: int = 0) -> list[Mission]:
    out, seen = [], set()
    for item in items:
        head = org.head_for(item["kind"])
        if not head:
            continue
        key = f"{item['id']}:{head.department}"
        if key in seen:
            continue
        seen.add(key)
        m = Mission(id=f"MSN-{start + len(out) + 1:03d}", department=head.department, head=head.id,
                    item_id=item["id"], objectives=list(org.objectives), musts=[dict(x) for x in org.musts],
                    envelope_cents=org.envelope.get(head.department, 0))
        adjudicate(org, m)
        out.append(m)
    return out


def mission_brief(item: dict) -> str:
    return f"{BRIEF.get(item['kind'], 'Handle this item.')} Delegate it to the right planner on your team."
