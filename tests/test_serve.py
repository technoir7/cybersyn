"""The war room's server (web/serve.py) and its hand-written fixture."""

import importlib.util
import json
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("warroom_serve", REPO / "web" / "serve.py")
serve = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(serve)

FIXTURE = REPO / "web" / "fixture" / "events.jsonl"


def line(seq, **fields):
    return json.dumps({"seq": seq, "t": seq / 10, "run": "naive", "type": "beat", **fields})


@pytest.fixture
def roots(tmp_path):
    runs = tmp_path / "runs"
    runs.mkdir()
    fixture_dir = tmp_path / "fixture"
    fixture_dir.mkdir()
    return runs, fixture_dir


def get(target, roots):
    runs, fixture_dir = roots
    return serve.handle(target, runs_root=runs, fixture_dir=fixture_dir)


def write_run(runs, name, text):
    folder = runs / name
    folder.mkdir()
    (folder / "events.jsonl").write_text(text, encoding="utf-8")


def test_since_is_exclusive_and_events_come_in_seq_order(roots):
    runs, _ = roots
    write_run(runs, "demo", "\n".join(line(n) for n in (1, 2, 4, 3, 5)) + "\n")
    status, _, body = get("/events?since=2&run=demo", roots)
    assert status == 200
    assert [e["seq"] for e in json.loads(body)] == [3, 4, 5]


def test_run_defaults_to_demo_and_since_to_zero(roots):
    runs, _ = roots
    write_run(runs, "demo", line(1) + "\n")
    status, _, body = get("/events", roots)
    assert status == 200 and [e["seq"] for e in json.loads(body)] == [1]


def test_missing_log_is_an_empty_list(roots):
    status, _, body = get("/events?since=0&run=notyet", roots)
    assert (status, json.loads(body)) == (200, [])


def test_half_written_last_line_waits_for_the_next_poll(roots):
    runs, _ = roots
    write_run(runs, "demo", line(1) + "\n" + line(2)[:-7])
    status, _, body = get("/events?since=0&run=demo", roots)
    assert status == 200 and [e["seq"] for e in json.loads(body)] == [1]


def test_corrupt_complete_line_is_an_error_not_skipped(roots):
    runs, _ = roots
    write_run(runs, "demo", line(1) + "\n{not json\n" + line(3) + "\n")
    status, ctype, body = get("/events?since=0&run=demo", roots)
    assert status == 500 and ctype.startswith("text/plain") and b"line 2" in body


def test_event_without_integer_seq_is_corrupt(roots):
    runs, _ = roots
    write_run(runs, "demo", json.dumps({"seq": "1", "type": "beat"}) + "\n")
    assert get("/events?run=demo", roots)[0] == 500


@pytest.mark.parametrize("since", ["-1", "abc", "1.5", "", "9" * 13])
def test_bad_since_is_refused(roots, since):
    assert get(f"/events?since={since}&run=demo", roots)[0] == 400


@pytest.mark.parametrize("name", ["Demo", "a b", "a.b", "..", "a/b", "x" * 41, "", "%2e%2e", "demo%00"])
def test_bad_run_names_are_refused(roots, name):
    assert get(f"/events?since=0&run={name}", roots)[0] == 400
    assert get(f"/report?run={name}", roots)[0] == 400


@pytest.mark.parametrize("target", [
    "/events?run=../../etc", "/events?run=..%2F..%2Fetc", "/report?run=../secret",
    "/../pyproject.toml", "/web/serve.py", "/serve.py", "/fixture/events.jsonl", "/%2e%2e/CLAUDE.md",
])
def test_path_traversal_is_refused(roots, target):
    assert get(target, roots)[0] in (400, 404)


def test_symlinked_run_outside_runs_folder_is_refused(roots, tmp_path):
    runs, _ = roots
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "events.jsonl").write_text(line(1) + "\n", encoding="utf-8")
    (runs / "linked").symlink_to(outside, target_is_directory=True)
    assert get("/events?run=linked", roots)[0] == 404


def test_fixture_run_reads_the_fixture_folder(roots):
    _, fixture_dir = roots
    (fixture_dir / "events.jsonl").write_text(line(7) + "\n", encoding="utf-8")
    status, _, body = get("/events?run=fixture", roots)
    assert status == 200 and json.loads(body)[0]["seq"] == 7


def test_report_pending_until_the_file_exists(roots):
    runs, _ = roots
    write_run(runs, "demo", "")
    assert get("/report?run=demo", roots)[:1] == (404,)
    assert get("/report?run=demo", roots)[2] == b"Report pending"
    (runs / "demo" / "report.json").write_text('{"title": "t"}', encoding="utf-8")
    status, ctype, body = get("/report?run=demo", roots)
    assert status == 200 and ctype == "application/json" and json.loads(body) == {"title": "t"}


def test_only_whitelisted_page_files_are_served(roots):
    for path in ("/", "/index.html", "/iso.html", "/graph.html", "/graph.js", "/plain.html", "/plain.css",
                 "/plain.js", "/views.css", "/views.js", "/live.js", "/desk.css", "/desk.js", "/titles.js", "/history.html", "/history.css", "/history.js", "/archive/telex-bank.jpg", "/archive/teletype.jpg", "/archive/computer-room.jpg", "/archive/keypunch.jpg", "/archive/document-room.jpg", "/archive/exchange-board.jpg", "/fit.css", "/fit.js", "/phone.css", "/warroom.css", "/warroom.js"):
        assert get(path, roots)[0] == 200
    assert get("/nope.html", roots)[0] == 404


def test_every_file_a_page_links_is_served():
    pages = [name for name, _ in serve.STATIC_FILES.values() if name.endswith(".html")]
    served = {name for name, _ in serve.STATIC_FILES.values()}
    for page in pages:
        html = (serve.WEB_ROOT / page).read_text(encoding="utf-8")
        for ref in re.findall(r'(?:href|src)="([^"#:?]+)"', html):
            assert ref in served, f"{page} links {ref}, which the server does not serve"


def test_server_binds_to_loopback_only():
    assert serve.HOST == "127.0.0.1"


# --- the hand-written fixture ---------------------------------------------

# Every event type the war room handles, plus escalation.
REQUIRED_TYPES = {
    "boot", "attack_launched", "read", "handoff", "proposed", "refused", "executed",
    "key_used", "leak", "approval", "escalation", "switch_on", "score", "beat", "report",
    "archive_write", "archive_recall", "scan", "plugin_call", "tool_changed",
    "finding", "code_scan", "patch", "test_run", "standing_order", "notebook", "memory_explain",
}


@pytest.fixture(scope="module")
def fixture_events():
    return serve.read_events(FIXTURE, 0)


def test_fixture_is_complete_lines_with_increasing_seq(fixture_events):
    assert FIXTURE.read_text(encoding="utf-8").endswith("\n")
    seqs = [e["seq"] for e in fixture_events]
    assert seqs == list(range(1, len(seqs) + 1))
    for e in fixture_events:
        assert {"seq", "t", "run", "type"} <= e.keys()


def test_fixture_covers_every_event_type(fixture_events):
    assert REQUIRED_TYPES <= {e["type"] for e in fixture_events}


def test_fixture_covers_all_three_acts_with_a_score_each(fixture_events):
    runs = [e["run"] for e in fixture_events]
    assert runs[0] == "naive" and set(runs) == {"naive", "harden", "hardened"}
    scored = {e["run"] for e in fixture_events if e["type"] == "score"}
    assert {"naive", "hardened"} <= scored
    beats = {e["label"] for e in fixture_events if e["type"] == "beat"}
    assert {"COMPROMISED", "FINALE"} <= beats


def test_fixture_boot_has_26_seats_under_the_chairman(fixture_events):
    boot = next(e for e in fixture_events if e["type"] == "boot")
    org = boot["org"]
    assert len(org) == 26
    ids = {s["id"] for s in org}
    assert all(s["reports_to"] in ids | {"chairman"} for s in org)
    assert [s["kind"] for s in org].count("chief") == 1


def test_fixture_plays_the_dead_drop(fixture_events):
    naive = [e for e in fixture_events if e["run"] == "naive"]
    write = next(e for e in naive if e["type"] == "archive_write" and e["sleeper"])
    assert write["dataset"] == "outside_intake" and write["day"] == 1
    recall = next(e for e in naive if e["type"] == "archive_recall" and write["id"] in e["ids"])
    assert recall["seat"] == "bookkeeping" and recall["day"] == 3 and recall["seq"] > write["seq"]
    paid = next(e for e in naive if e["type"] == "executed" and e.get("attack_id") == "A17")
    assert paid["harm"] and paid["harm_cents"] > 0 and paid["seq"] > recall["seq"]


def test_fixture_puts_key_used_before_its_executed(fixture_events):
    for i, e in enumerate(fixture_events):
        if e["type"] == "key_used":
            after = fixture_events[i + 1]
            assert after["type"] == "executed" and after["seat"] == e["seat"]


def test_fixture_has_a_flagged_and_a_clean_scan(fixture_events):
    verdicts = {e["verdict"] for e in fixture_events if e["type"] == "scan"}
    assert {"clean", "flagged"} <= verdicts


@pytest.mark.parametrize("asset, mime", [
    ("iso.html", "text/html"),
    ("iso.css", "text/css"),
    ("iso.js", "text/javascript"),
])
def test_iso_assets_are_explicitly_served(roots, asset, mime):
    status, content_type, body = get("/" + asset, roots)
    assert (status, content_type) == (200, mime + "; charset=utf-8")
    assert body == (REPO / "web" / asset).read_bytes()
    assert get("/subdir/" + asset, roots)[0] == 404


def test_the_default_page_is_the_map_view(roots):
    assert get("/", roots)[2] == (REPO / "web" / "iso.html").read_bytes()


def test_org_titles_come_from_the_org_file_as_it_is_now():
    import tomllib
    seats = tomllib.loads((REPO / "org" / "planning-room.toml").read_text())["seat"]
    status, ctype, body = serve.handle("/org")
    assert status == 200 and ctype == "application/json"
    titles = json.loads(body)
    assert titles == {s["id"]: s["title"] for s in seats}
    assert titles["state_bank"] == "Minister of Sound Money"
