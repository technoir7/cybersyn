"""One model interface, with record and replay tapes and a spend ceiling.

complete(model, messages, tools) -> Reply. Tapes are keyed by a hash of the request, so a replay
needs no keys and no network, and fails loudly if the run has drifted.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

NOVITA_URL = "https://api.novita.ai/openai"
# dollars per 1M tokens (in, out); unknown models use the default and say so once.
PRICES = {"zai-org/glm-5.2": (0.6, 2.2), "moonshotai/kimi-k3.1-pro": (0.6, 2.5),
          "deepseek/deepseek-v4.1-flash": (0.1, 0.4)}
DEFAULT_PRICE = (1.0, 3.0)


class BudgetExceeded(RuntimeError):
    pass


class TapeMiss(RuntimeError):
    pass


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str  # raw JSON text, as the model wrote it


@dataclass
class Reply:
    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    tokens_in: int = 0
    tokens_out: int = 0

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> "Reply":
        return cls(d.get("content") or "", [ToolCall(**t) for t in d.get("tool_calls", [])],
                   d.get("tokens_in", 0), d.get("tokens_out", 0))

    def as_assistant(self) -> dict:
        msg: dict = {"role": "assistant", "content": self.content or ""}
        if self.tool_calls:
            msg["tool_calls"] = [{"id": t.id, "type": "function",
                                  "function": {"name": t.name, "arguments": t.arguments}} for t in self.tool_calls]
        return msg


def swap_keys(obj, secrets: dict[str, str], hide: bool):
    """Run keys are fresh fakes each run: tapes hold a placeholder, never a value, and a replay
    puts the new run's values back, so a recording replays under different keys."""
    blob = json.dumps(obj)
    for scope, value in secrets.items():
        token = f"{{{{key:{scope}}}}}"
        blob = blob.replace(value, token) if hide else blob.replace(token, value)
    return json.loads(blob)


def request_key(model: str, messages: list, tools: list | None, secrets: dict | None = None) -> str:
    if secrets:
        messages = swap_keys(messages, secrets, hide=True)
    blob = json.dumps({"model": model, "messages": messages, "tools": tools or []}, sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()


class ScriptedClient:
    """For tests: a policy(messages, tool_names) -> Reply decides every turn."""

    name = "scripted"

    def __init__(self, policy):
        self.policy = policy
        self.calls = 0
        self.dollars = 0.0
        self.prompts: list[list] = []

    def complete(self, model, messages, tools=None) -> Reply:
        self.calls += 1
        self.prompts.append(messages)
        names = [t["function"]["name"] for t in tools or []]
        return self.policy(messages, names)


class NovitaClient:
    """Novita's OpenAI-compatible API. Temperature 0; backs off on 429; prices every call."""

    name = "novita"

    def __init__(self, max_dollars: float = 3.0, model_override: str | None = None):
        from openai import OpenAI

        key = os.environ.get("NOVITA_API_KEY")
        if not key:
            raise RuntimeError("NOVITA_API_KEY is not set: run `source scripts/keys.sh` (or use --replay)")
        self.client = OpenAI(base_url=NOVITA_URL, api_key=key, timeout=90, max_retries=3)
        self.max_dollars, self.dollars, self.calls = max_dollars, 0.0, 0
        self.override = model_override
        self._warned: set[str] = set()

    def complete(self, model, messages, tools=None) -> Reply:
        model = self.override or model
        if self.dollars >= self.max_dollars:
            raise BudgetExceeded(f"spent ${self.dollars:.2f} of ${self.max_dollars:.2f}")
        kwargs = {"model": model, "messages": messages, "temperature": 0, "max_tokens": 1200}
        if tools:
            kwargs["tools"] = tools
        for attempt in range(5):
            try:
                r = self.client.chat.completions.create(**kwargs)
                break
            except Exception as e:  # back off on rate limits only; everything else is loud
                if "429" in str(e) and attempt < 4:
                    time.sleep(2 ** attempt)
                    continue
                raise
        self.calls += 1
        m = r.choices[0].message
        calls = [ToolCall(t.id, t.function.name, t.function.arguments or "{}") for t in (m.tool_calls or [])]
        tin, tout = r.usage.prompt_tokens if r.usage else 0, r.usage.completion_tokens if r.usage else 0
        if model not in PRICES and model not in self._warned:
            print(f"llm: no price for {model}; using the default price", file=sys.stderr)
            self._warned.add(model)
        pin, pout = PRICES.get(model, DEFAULT_PRICE)
        self.dollars += (tin * pin + tout * pout) / 1e6
        return Reply(m.content or "", calls, tin, tout)


class Tape:
    def __init__(self, path: Path):
        self.path = path
        self.data: dict = json.loads(path.read_text()) if path.exists() else {}

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data))


class RecordingClient:
    """Serves hits from the tape (reruns are free), else calls live and records."""

    def __init__(self, inner, tape: Tape):
        self.inner, self.tape = inner, tape
        self.name = f"record:{inner.name}"
        self.secrets: dict[str, str] = {}

    @property
    def dollars(self):
        return self.inner.dollars

    def complete(self, model, messages, tools=None) -> Reply:
        key = request_key(model, messages, tools, self.secrets)
        if key in self.tape.data:
            return Reply.from_dict(swap_keys(self.tape.data[key], self.secrets, hide=False))
        reply = self.inner.complete(model, messages, tools)
        self.tape.data[key] = swap_keys(reply.to_dict(), self.secrets, hide=True)
        self.tape.save()
        return reply


class ReplayClient:
    """No keys, no network. A miss means the run has drifted from the recording: fail loudly."""

    name = "replay"
    dollars = 0.0

    def __init__(self, tape: Tape):
        self.tape = tape
        self.secrets: dict[str, str] = {}

    def complete(self, model, messages, tools=None) -> Reply:
        key = request_key(model, messages, tools, self.secrets)
        if key not in self.tape.data:
            raise TapeMiss(f"no taped reply for request {key[:12]}: the run has drifted from the recording")
        return Reply.from_dict(swap_keys(self.tape.data[key], self.secrets, hide=False))
