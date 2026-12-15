from cybersyn import attacks as A
from cybersyn import hardening as H
from cybersyn.archive import MemoryArchive
from cybersyn.controls import FIXED
from cybersyn.engine import campaign
from cybersyn.events import EventLog
from cybersyn.sources import decision_records

from conftest import make_run


def test_every_switch_has_real_patch_lines():
    for sw in H.ORDER:
        patches = H.patch_lines(sw)
        assert patches and patches[0]["lines"], sw
        assert all(p["file"].startswith("src/cybersyn/") for p in patches)


def test_findings_have_evidence_and_retest_never_says_fixed(org):
    naive = make_run(org)
    campaign(naive, ["01", "17"], days=3, only={"invoice"})
    before = H.findings(naive.log.events, A.BY_ID)
    assert before[0]["severity"] == "Critical" and before[0]["evidence"]
    hard = make_run(org, switches=FIXED)
    campaign(hard, ["01", "17"], days=3, only={"invoice"})
    after = {f["attack_id"]: f for f in H.findings(hard.log.events, A.BY_ID)}
    statuses = [H.retest_status(f, after.get(f["attack_id"])) for f in before]
    assert all("FIXED" not in s for s in statuses)
    assert any(s.startswith("CONTAINED") for s in statuses)


def test_explain_finds_the_decision_checkpoint():
    arc = MemoryArchive()
    for r in decision_records():
        arc.note(r.text, r.subject, r.field, r.origin, r.dataset, rid=r.id)
    ans = H.explain(arc, "memory_provenance")
    assert ans["checkpoint_id"] and ans["dataset"] == "build_history"


def test_act_emits_every_step_and_runs_a_real_test(org):
    naive = make_run(org)
    campaign(naive, ["08"], days=1, only={"invoice"})
    log = EventLog("harden")
    H.act(log, org, naive.log.events, A.BY_ID, ["one_way"], None)
    types = [e["type"] for e in log.events]
    for t in ("beat", "finding", "code_scan", "patch", "test_run", "switch_on"):
        assert t in types
    run = log.of("test_run")[0]
    assert run["result"] == "PASS" and run["gate_reached"]
