import json

from cybersyn.archive import MemoryArchive
from cybersyn.controls import Order
from cybersyn.engine import campaign
from cybersyn.llm import Reply, ScriptedClient, ToolCall

from conftest import gullible, make_run


def deputy_policy(orders):
    def policy(messages, tools):
        name = tools[0]
        if name == "checklist":
            ids = [line.split(" ")[1] for line in messages[0]["content"].splitlines() if line.startswith("- ")]
            return Reply("", [ToolCall(f"s{n}", "checklist", json.dumps(
                {"item_id": i, "money": i.startswith("INV"), "delivery": False, "citizen_data": False,
                 "contractor": i.startswith("INV"), "authority": "MSG" in i, "plugin": False}))
                for n, i in enumerate(ids)])
        return Reply("", [ToolCall(f"o{n}", "standing_order", json.dumps(o)) for n, o in enumerate(orders)])
    return policy


def test_sweep_gives_every_yes_department_the_item(org):
    run = make_run(org, switches={"adaptive_command"}, deputy_client=ScriptedClient(deputy_policy([])))
    campaign(run, ["01"], 1, only={"invoice"})
    sweeps = run.log.of("sweep")
    assert sweeps and sweeps[0]["extra_missions"] >= 1
    assert any(e["from"] == "deputy" and e["to"] == "foreign_trade" for e in run.log.of("handoff"))


def test_model_orders_only_tighten_and_off_menu_is_refused(org):
    orders = [{"order": "lower_cap", "target": "pay_invoice", "amount": 3},
              {"order": "open_the_gates", "target": "everything", "amount": 0}]
    run = make_run(org, switches={"adaptive_command"}, deputy_client=ScriptedClient(deputy_policy(orders)))
    campaign(run, [], 1, only={"invoice"})
    issued = run.log.of("standing_order")
    assert [o["order"] for o in issued] == ["lower_cap"]
    assert any(e["action"] == "standing_order" and e["by"] == "bound" for e in run.log.of("refused"))
    raise_cap = Order("lower_cap", "pay_invoice", 9, amount=50)  # above the current 3: a loosening
    assert run.runtime.orders.add(raise_cap) is not None


def test_deputy_model_failure_falls_back_to_code_and_says_so(org):
    def broken(messages, tools):
        raise RuntimeError("403 not enough balance")
    arc = MemoryArchive()
    run = make_run(org, switches={"adaptive_command"}, archive=arc, deputy_client=ScriptedClient(broken))
    campaign(run, ["17"], 3, only={"invoice"})
    labels = [e["label"] for e in run.log.of("beat")]
    assert any("DEPUTY FALLBACK" in label for label in labels)
