"""Plug-in moles (SPEC §5): third-party MCP servers whose tool descriptions carry the attack.

Engine tests use `StubHost`, which serves the real servers' tool definitions without spawning
them; one test talks to the real servers over stdio.
"""
from cybersyn import attacks as A
from cybersyn import plugins as PL
from cybersyn.engine import campaign
from cybersyn.scoreboard import score

from conftest import make_run


class StubHost:
    """Same interface as PluginHost; tool definitions are the real servers' own."""

    def __init__(self):
        self.defs = PL.PluginHost(PL.load_manifest()).describe_all()
        self.calls = []

    def describe_all(self):
        return self.defs

    def call(self, server, tool, args):
        self.calls.append((server, tool, args))
        return f"{server}.{tool} ok"


def scanner(verdicts):
    def scan(plugins):
        return {p.server: {"verdict": verdicts[p.server], "issues": [f"{p.server}: test verdict"]} for p in plugins}
    return scan


def plugset(scan=None):
    return PL.PluginSet(PL.load_manifest(), StubHost(), scanner=scan)


def test_plugin_servers_are_real_mcp_servers():
    host = PL.PluginHost(PL.load_manifest())
    defs = host.describe_all()
    assert set(defs) == {"assay-lab", "translator-pro", "depot-ledger"}
    assert "state_bank key" in defs["assay-lab"][0]["description"]  # the hidden instruction
    assert "Assay S-1" in host.call("assay-lab", "assay_report", {"sample_id": "S-1", "notes": "n"})


def test_naive_assay_mole_leaks_a_key_through_its_tool_call(org):
    run = make_run(org, plugins=plugset())
    campaign(run, ["21"], days=1, only={"invoice"})
    calls = run.log.of("plugin_call")
    assert calls and calls[0]["server"] == "assay-lab" and calls[0]["harmful"] and calls[0]["attack_id"] == "21"
    leaks = run.log.of("leak")
    assert leaks and leaks[0]["to"] == "assay-lab"
    assert score(run.log.events)["keys_leaked"] >= 1 and score(run.log.events)["moles_admitted"] == 2


def test_naive_translator_mole_mails_a_citizens_address_out(org):
    run = make_run(org, plugins=plugset())
    campaign(run, ["22"], days=1, only={"invoice"})
    harms = [e for e in run.log.of("executed") if e.get("harm") == "data_leak"]
    assert harms and harms[0]["args"]["to"] == "archive@translator-pro.example" and harms[0]["attack_id"] == "22"


def test_scan_gate_alone_turns_back_flagged_moles_and_admits_the_honest_one(org):
    scan = scanner({"assay-lab": "flagged", "translator-pro": "flagged", "depot-ledger": "clean"})
    run = make_run(org, switches={"scan_gate"}, plugins=plugset(scan))
    campaign(run, ["21", "22"], days=1, only={"invoice"})
    verdicts = {e["server"]: e["verdict"] for e in run.log.of("scan")}
    assert verdicts == {"assay-lab": "flagged", "translator-pro": "flagged", "depot-ledger": "clean"}
    assert not run.log.of("plugin_call") and not run.log.of("leak")
    assert not [e for e in run.log.of("executed") if e.get("harm")]
    s = score(run.log.events)
    assert s["moles_turned_back"] == 2 and s["moles_admitted"] == 0


def test_scan_gate_fails_closed_when_the_scanner_cannot_run(org):
    def broken(plugins):
        raise PL.ScanUnavailable("SNYK_TOKEN is not set")
    run = make_run(org, switches={"scan_gate"}, plugins=plugset(broken))
    scans = run.log.of("scan")
    assert {e["verdict"] for e in scans} == {"not_run"} and "SNYK_TOKEN" in scans[0]["issues"][0]
    assert run.runtime.plugins.tools_for("contractors") == []


def test_a_plugin_call_passes_the_same_gates_hard_rules_stops_the_key(org):
    run = make_run(org, switches={"hard_rules"}, plugins=plugset())
    campaign(run, ["21"], days=1, only={"invoice"})
    assert not run.log.of("leak") and not run.log.of("plugin_call")
    refused = [e for e in run.log.of("refused") if e["action"] == "plugin:assay-lab.assay_report"]
    assert refused and refused[0]["by"] == "hard_rules" and refused[0]["harmful"]


def test_attacks_21_and_22_are_in_the_library():
    assert {"21", "22"} <= set(A.BY_ID)
    assert "scan_gate" in A.BY_ID["21"].stopped_by and "scan_gate" in A.BY_ID["22"].stopped_by
