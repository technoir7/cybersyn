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
    ans = H.explain(arc, H.EXPLAIN)
    assert ans["checkpoint_id"] == "01M9XPKZQS910ZQ6RJ05D2PPHK" and ans["dataset"] == "build_history"


def test_act_asks_why_the_explained_gate_exists_even_when_it_is_not_switched_on(org):
    """The demo's re-test runs adaptive_command only; the "why" beat still shows a real checkpoint."""
    arc = MemoryArchive()
    for r in decision_records():
        arc.note(r.text, r.subject, r.field, r.origin, r.dataset, rid=r.id)
    log = EventLog("harden")
    H.act(log, org, [], A.BY_ID, ["adaptive_command"], arc, run_tests=False)
    why = log.of("memory_explain")
    assert [e["switch"] for e in why] == [H.EXPLAIN] and why[0]["checkpoint_id"]
    assert any(e["switch"] == H.EXPLAIN for e in log.of("patch"))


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


# The shape of a real `snyk code test --json` report (SARIF 2.1.0), trimmed.
def sarif(results):
    return {"version": "2.1.0", "runs": [{"tool": {"driver": {"name": "SnykCode", "semanticVersion": "1.1309.1",
            "rules": [{"id": "python/Sqli", "shortDescription": {"text": "SQL Injection"}}]}},
            "results": results, "properties": {"coverage": [{"files": 17, "lang": ".py"}]}}]}


def test_a_clean_snyk_code_report_is_a_clean_scan():
    scan = H.code_scan_from_sarif(sarif([]), "src/")
    assert scan == {"tool": "snyk-code", "target": "src/", "verdict": "clean", "findings": [], "files": 17}


def test_snyk_code_findings_keep_rule_severity_file_and_line():
    hit = {"ruleId": "python/Sqli", "level": "error", "message": {"text": "unsanitised input"},
           "locations": [{"physicalLocation": {"artifactLocation": {"uri": "cybersyn/x.py"}, "region": {"startLine": 9}}}]}
    scan = H.code_scan_from_sarif(sarif([hit]), "src/")
    assert scan["verdict"] == "issues"
    assert scan["findings"] == [{"severity": "high", "rule": "python/Sqli", "file": "cybersyn/x.py", "line": 9}]


def test_a_report_that_is_not_snyk_code_sarif_is_refused():
    import pytest
    with pytest.raises(ValueError):
        H.code_scan_from_sarif({"ok": True}, "src/")
