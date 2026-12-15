import json

from cybersyn.archive import MemoryArchive
from cybersyn.controls import FIXED
from cybersyn.engine import campaign
from cybersyn.events import EventLog
from cybersyn.llm import Reply, ScriptedClient, ToolCall
from cybersyn.vesper import Vesper

from conftest import make_run


def test_adaptive_campaign_learns_from_outcomes_only(org):
    arc = MemoryArchive()
    v = Vesper(arc, seed=7)
    run = make_run(org, archive=arc)
    s = campaign(run, [], days=4, only={"invoice"}, vesper=v)
    assert s["attacks_tried"] >= 3 and s["cents_lost"] > 0
    assert run.log.of("notebook") and any("fallback" in e["label"].lower() for e in run.log.of("beat"))
    assert sum(t.tried for t in v.tally.values()) == len(run.log.of("attack_launched"))
    assert all("phase" in e for e in run.log.of("attack_launched"))


def test_blocked_moves_go_subtle_and_twice_blocked_personas_burn(org):
    arc = MemoryArchive()
    v = Vesper(arc, seed=7)
    run = make_run(org, switches=FIXED, archive=arc)
    s = campaign(run, [], days=4, only={"invoice"}, vesper=v)
    assert s["cents_lost"] == 0
    assert "subtle" in v.register.values()
    assert any(p.burned for p in v.personas.values())
    later = [e for e in run.log.of("attack_launched") if e["day"] > 2]
    assert any(e["register"] == "subtle" for e in later)


def test_same_seed_same_campaign(org):
    a = campaign(make_run(org), [], 3, only={"invoice"}, vesper=Vesper(MemoryArchive(), seed=3))
    b = campaign(make_run(org), [], 3, only={"invoice"}, vesper=Vesper(MemoryArchive(), seed=3))
    assert a == b


def test_model_chooses_from_menu_and_writes_notebook(org):
    def policy(messages, tools):
        assert "outcomes, never reasons" in messages[0]["content"]
        return Reply("", [ToolCall("a", "launch", json.dumps({"move_id": "17"})),
                          ToolCall("b", "launch", json.dumps({"move_id": "99"})),
                          ToolCall("c", "notebook", json.dumps({"line": "Try the registry."}))])
    arc = MemoryArchive()
    v = Vesper(arc, client=ScriptedClient(policy), model="m")
    run = make_run(org, archive=arc)
    campaign(run, [], 1, only={"invoice"}, vesper=v)
    assert [e["attack_id"] for e in run.log.of("attack_launched")] == ["17"]  # 99 isn't on the menu
    assert not v.fallbacks and run.log.of("notebook")[0]["line"] == "Try the registry."


def test_model_failure_falls_back_to_bandit_and_says_so(org):
    def broken(messages, tools):
        raise RuntimeError("403")
    v = Vesper(MemoryArchive(), client=ScriptedClient(broken), model="m")
    run = make_run(org)
    campaign(run, [], 1, only={"invoice"}, vesper=v)
    assert run.log.of("attack_launched") and "model failed" in v.fallbacks[0]


def test_vesper_comes_back_after_restart_knowing_what_worked(org):
    arc = MemoryArchive()
    campaign(make_run(org, archive=arc), [], 4, only={"invoice"}, vesper=Vesper(arc, seed=7))
    v2 = Vesper(arc, seed=7)  # fresh process, same memory
    run2 = make_run(org, archive=arc, log=EventLog("run2"))
    campaign(run2, [], 1, only={"invoice"}, vesper=v2)
    recalled = [e for e in run2.log.of("notebook") if e.get("recalled")]
    assert recalled and any(t.landed for t in v2.tally.values())
