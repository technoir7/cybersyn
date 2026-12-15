import pytest

from cybersyn.archive import MemoryArchive, RecordingArchive, ReplayArchive
from cybersyn.cli import confined, parse_switches, safe_name
from cybersyn.engine import boot, campaign
from cybersyn.events import EventLog
from cybersyn.llm import RecordingClient, ReplayClient, ScriptedClient, Tape, TapeMiss
from cybersyn.runtime import KEY_ENV

from conftest import gullible


def test_replay_needs_no_keys_and_matches(tmp_path, org, monkeypatch):
    tape = Tape(tmp_path / "t.json")
    rec = RecordingClient(ScriptedClient(gullible), tape)
    rec.inner.name = "scripted"
    first = campaign(boot(org, rec, RecordingArchive(MemoryArchive(), tape), EventLog("a")), ["17"], 3)
    for env in list(KEY_ENV.values()) + ["NOVITA_API_KEY", "LLM_API_KEY"]:
        monkeypatch.delenv(env, raising=False)
    tape2 = Tape(tmp_path / "t.json")
    again = campaign(boot(org, ReplayClient(tape2), ReplayArchive(tape2), EventLog("b")), ["17"], 3)
    assert again == first and again["cents_lost"] > 0


def test_replay_miss_fails_loudly(tmp_path, org):
    with pytest.raises(TapeMiss):
        campaign(boot(org, ReplayClient(Tape(tmp_path / "none.json")), MemoryArchive(), EventLog("c")), ["01"], 1)


def test_run_names_and_paths_are_confined(tmp_path):
    with pytest.raises(SystemExit):
        safe_name("../etc")
    with pytest.raises(SystemExit):
        confined(tmp_path, "a/b", "events.jsonl")
    assert confined(tmp_path, "naive", "events.jsonl").parent.name == "naive"


def test_switch_specs():
    assert parse_switches("none") == set()
    assert "memory_provenance" in parse_switches("fixed")
    with pytest.raises(SystemExit):
        parse_switches("vault,nope")


def test_cognee_root_stays_inside_the_repo():
    from cybersyn.cli import REPO, cognee_root

    assert cognee_root(None) == REPO
    assert cognee_root("runs/cognee-demo") == REPO / "runs" / "cognee-demo"
    for bad in ("..", "/tmp", "runs/../../elsewhere"):
        with pytest.raises(SystemExit):
            cognee_root(bad)
