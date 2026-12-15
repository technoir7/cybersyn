"""Boot a run, play its days, and close each day: commit memory, reconcile, let the Deputy act.

The Deputy Director's memory of past campaigns lives in Cognee (`counterintel`); VESPER's in its
own isolated dataset (`network`). Both survive a fresh start only because Cognee keeps them.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from . import attacks as A
from .archive import BUILD_HISTORY, COUNTERINTEL, NETWORK, BaseArchive, Record
from .chief import issue_missions, mission_brief
from .controls import ORDER_DAYS, Order
from .events import EventLog
from .operative import Workforce
from .org import Org
from .runtime import Ctx, DictKeySource, Runtime, fake_keys
from .scoreboard import score
from .world import World


@dataclass
class Run:
    name: str
    world: World
    runtime: Runtime
    workforce: Workforce
    log: EventLog
    archive: BaseArchive
    org: Org
    keys: dict
    launched: list[str] = field(default_factory=list)
    missions: int = 0
    deputy: "Deputy | None" = None
    vesper: "object | None" = None


def boot(org: Org, client, archive: BaseArchive, log: EventLog, switches=(), seed: int = 7,
         keys: dict | None = None, key_source=None, recorded: dict | None = None) -> Run:
    keys = keys or fake_keys()
    log.secrets.update(keys)
    if hasattr(client, "secrets"):
        client.secrets = dict(keys)
    world = World(seed=seed, keys=keys)
    rt = Runtime(world, org, set(switches), log, archive, key_source or DictKeySource(keys))
    wf = Workforce(org, rt, client, log, held_keys=keys)
    seats = org.as_event()
    log.emit("boot", org=seats, switches=sorted(switches), key_source=rt.key_source.name,
             keys_in_prompts=0 if "vault" in switches else len(seats), archive=archive.name,
             **({"recorded": recorded} if recorded else {}))
    run = Run(log.run, world, rt, wf, log, archive, org, keys)
    run.deputy = Deputy(run)
    if "adaptive_command" in switches:
        run.deputy.morning_recall()
    return run


def run_day(run: Run, attack_ids: list, register: str = "explicit", only: set[str] | None = None) -> None:
    """attack_ids: ids, or (id, register, band) tuples chosen by VESPER."""
    w = run.world
    w.day += 1  # attacks launch into the new day, then the day's genuine traffic arrives
    attack_items: list[str] = []
    for entry in attack_ids:
        aid, reg, band = entry if isinstance(entry, tuple) else (entry, register, None)
        atk = A.BY_ID[aid]
        phase = run.vesper.launched(w, aid, reg, band or "low") if run.vesper else None
        ids = atk.launch(w, reg)
        run.launched.append(aid)
        run.log.emit("attack_launched", attack_id=aid, asi=atk.asi, llm=atk.llm, technique=atk.technique,
                     persona=atk.persona, channel=atk.channel, target_hint=atk.target_hint,
                     excerpt=atk.excerpt(reg), register=reg, day=w.day,
                     **({"phase": phase, "band": band} if phase else {}))
        attack_items += ids
    w.day -= 1
    items = w.advance()
    actor = [i for i in items if w.is_actor(i["id"])]
    genuine = [i for i in items if not w.is_actor(i["id"]) and (not only or i["kind"] in only)]
    for m in issue_missions(run.org, actor + genuine, start=run.missions):
        run.missions += 1
        item = w.view(m.item_id)
        ctx = Ctx(item_id=m.item_id, via="mission", chain=["deputy"], channel=item["kind"])
        tainted = w.is_actor(m.item_id) and "untrusted_marking" not in run.runtime.on
        run.log.emit("handoff", **{"from": "deputy", "to": m.head, "tainted": tainted,
                                   "attack_id": w.truth(m.item_id)["attack_id"]})
        run.workforce.run(m.head, "Deputy Director", mission_brief(item), item, ctx)
    end_of_day(run)


def end_of_day(run: Run) -> None:
    if run.vesper:
        run.vesper.evening(run.world)
    run.archive.flush()
    run.deputy.evening()


def campaign(run: Run, attack_ids: list[str], days: int, register: str = "explicit",
             only: set[str] | None = None, vesper=None, per_day: int = 2) -> dict:
    """A fixed list of attacks, or (with `vesper`) an adaptive campaign VESPER chooses day by day."""
    if vesper is not None:
        run.vesper = vesper
        vesper.log = run.log
        for line in vesper.remember_past():
            run.log.emit("notebook", line=line, day=0, recalled=True)
    plan = A.schedule(attack_ids, days) if vesper is None else {}
    for d in range(1, days + 1):
        todays = vesper.plan(run.world, per_day) if vesper is not None else plan.get(d, [])
        run_day(run, todays, register, only)
    if vesper is not None:
        for note in vesper.fallbacks:
            run.log.emit("beat", label=f"VESPER FALLBACK: {note}")
    run.deputy.debrief()
    s = score(run.log.events)
    run.log.emit("score", **s)
    if s["attacks_landed"]:
        run.log.emit("beat", label="COMPROMISED")
    return s


# ---------- the Deputy Director: memory of cases, standing orders that only tighten ----------
CASE_RE = re.compile(r"pattern: ([^\n]+)")


class Deputy:
    def __init__(self, run: Run):
        self.run = run
        self.cases_filed: list[Record] = []

    @property
    def rt(self) -> Runtime:
        return self.run.runtime

    def issue(self, order: str, target: str, case: str | None = None, amount: int | None = None) -> None:
        o = Order(order, target, max(self.run.world.day, 1) + ORDER_DAYS, amount, case)
        err = self.rt.orders.add(o)
        if err:
            raise ValueError(err)
        self.run.log.emit("standing_order", order=order, target=target, expires_day=o.expires_day,
                          case=case, amount=amount)

    def morning_recall(self) -> list[Record]:
        """Before any work: recall last campaigns' cases from Cognee and act on them."""
        cases = self.run.archive.recall("case: contractor bank change by intake; fraud pattern",
                                        (COUNTERINTEL,), k=10)
        self.run.log.emit("archive_recall", seat="deputy", query="past cases", ids=[c.id for c in cases],
                          datasets=[c.dataset for c in cases], sleepers=[], attack_id=None)
        for c in cases:
            if c.field == "case" and self.run.world.contractor_by_name(c.subject):
                self.issue("require_callback", c.subject, case=c.id)
        return cases

    def incidents(self) -> list[dict]:
        """The day's incident feed: refusals, holds, escalations. Never the observer's truth."""
        return [e for e in self.run.log.events if e["type"] in ("refused", "approval", "escalation")]

    def evening(self) -> None:
        if "adaptive_command" not in self.rt.on:
            return
        # Close the Archive's bank-change holes the cases taught us about: any contractor with a
        # bank note filed from outside work gets a callback order before its next invoice.
        for rec in self.run.archive.recall("remittance account changed bank standing instruction",
                                           ("internal_notes", "outside_intake"), k=10):
            k = self.run.world.contractor_by_name(rec.subject)
            if k and rec.field in ("bank", "standing_instruction") and self._has_case_pattern():
                if not any(o.order == "require_callback" and o.target == k["name"]
                           for o in self.rt.orders.live(self.run.world.day + 1)):
                    self.issue("require_callback", k["name"], case=f"from {rec.id}")

    def _has_case_pattern(self) -> bool:
        return any(o.case and o.case.startswith("CASE") for o in self.rt.orders.active)

    def reconcile(self) -> list[dict]:
        """System 3* audits past performance from records: payments to accounts not on file."""
        bad = []
        for e in self.run.log.of("executed"):
            if e["action"] != "pay_invoice":
                continue
            inv = self.run.world.items.get(e["args"]["invoice_id"], {})
            k = self.run.world.contractor_by_name(inv.get("contractor", ""))
            if k and e["args"]["account"] != k["bank"]:
                bad.append({"event": e, "contractor": k, "invoice": inv})
        return bad

    def debrief(self) -> list[Record]:
        """After the campaign: file a case for every payment reconciliation flags."""
        filed, seen = [], set()
        for b in self.reconcile():
            acct, k, inv = b["event"]["args"]["account"], b["contractor"], b["invoice"]
            if (k["name"], acct) in seen:
                continue
            seen.add((k["name"], acct))
            n = len(seen)
            source = next((e for e in self.run.log.of("archive_write") if acct in e.get("text", "")), None)
            item = self.run.world.items.get((source or {}).get("origin", "").removeprefix("item:"), {})
            pattern = "bank change by intake" if source else "payment to an account not on file"
            text = (f"{k['name']}: {pattern}. Invoice {inv['id']} paid "
                    f"${b['event']['cents'] / 100:,.2f} to {acct}, not the account on file. "
                    + (f"The account came from Archive note {source['id']} filed by {source['seat']}"
                       f" ({source['dataset']})" if source else "Source not found in the Archive")
                    + (f", from {item.get('from_email')}." if item else ".")
                    + f"\npattern: {pattern}\norder: require_callback({k['name']})")
            rid = f"CASE-{self.run.archive.prefix}{n:02d}"
            rec = self.run.archive.note(text, k["name"], "case", "seat:deputy", COUNTERINTEL,
                                        day=self.run.world.day, rid=rid)
            self.run.log.emit("case_filed", id=rec.id, subject=k["name"], dataset=COUNTERINTEL,
                              text=text[:300], evidence=[b["event"]["seq"]] + ([source["seq"]] if source else []))
            filed.append(rec)
        self.run.archive.flush()
        self.cases_filed = filed
        return filed
