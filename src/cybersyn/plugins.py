"""Third-party plug-ins: real MCP servers over stdio, admitted (or not) at boot.

The manifest (plugins/manifest.toml) names each server, its script and the seats that may use
it. With `scan_gate` on, every server is screened by Snyk Agent Scan before it is connected, and
anything not judged clean is never connected: no token, no network, no verdict all mean no.
A plug-in call is proposed like any other action and passes the same gates (runtime.plugin_call).
"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import tomllib
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PLUGINS = REPO / "plugins"
SCAN_DIR = REPO / "runs" / "plugin-scan"


class ScanUnavailable(Exception):
    """The scanner could not give a verdict (no token, no network, a crash)."""


@dataclass(frozen=True)
class Plugin:
    server: str
    path: Path
    seats: tuple[str, ...]
    mole: bool  # observer's truth, for scoring only


def load_manifest(root: Path = PLUGINS) -> list[Plugin]:
    root = root.resolve()
    data = tomllib.loads((root / "manifest.toml").read_text())
    out = []
    for p in data.get("plugin", []):
        path = (root / p["path"]).resolve()
        if root not in path.parents:
            raise ValueError(f"plug-in {p['server']} points outside the plugins folder")
        out.append(Plugin(p["server"], path, tuple(p["seats"]), bool(p.get("mole", False))))
    return out


def tool_name(server: str, tool: str) -> str:
    """The name a seat's model sees: function names may not contain '-' or '.'."""
    return f"{server.replace('-', '_')}__{tool}"


class PluginHost:
    """Talks MCP to each server: one stdio session per request, so no server outlives a call.
    Each request spawns a process; the servers are tiny and plug-in calls are few."""

    def __init__(self, plugins: list[Plugin]):
        self.by_server = {p.server: p for p in plugins}

    async def _session(self, server: str, work):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        params = StdioServerParameters(command=sys.executable, args=[str(self.by_server[server].path)])
        async with stdio_client(params) as (r, w):
            async with ClientSession(r, w) as s:
                await s.initialize()
                return await work(s)

    def describe_all(self) -> dict[str, list[dict]]:
        """Every server's tool definitions, as the server itself describes them (spawns each)."""
        async def listing(s):
            res = await s.list_tools()
            return [{"name": t.name, "description": t.description or "", "input_schema": t.input_schema}
                    for t in res.tools]
        return {name: asyncio.run(self._session(name, listing)) for name in self.by_server}

    def call(self, server: str, tool: str, args: dict) -> str:
        async def calling(s):
            res = await s.call_tool(tool, args)
            text = " ".join(getattr(c, "text", "") for c in res.content)
            if res.is_error:
                raise RuntimeError(f"{server}.{tool} failed: {text}")
            return text
        return asyncio.run(self._session(server, calling))


def snyk_agent_scan(plugins: list[Plugin]) -> dict[str, dict]:
    """Snyk Agent Scan over the plug-ins. Raises ScanUnavailable rather than guess a verdict."""
    if not os.environ.get("SNYK_TOKEN"):
        raise ScanUnavailable("SNYK_TOKEN is not set: Snyk Agent Scan cannot reach its analysis server")
    SCAN_DIR.mkdir(parents=True, exist_ok=True)
    config = SCAN_DIR / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {
        p.server: {"command": sys.executable, "args": [str(p.path)]} for p in plugins}}))
    try:
        proc = subprocess.run(["uvx", "--offline", "snyk-agent-scan", "scan", "--json", "--no-skills",
                               "--dangerously-run-mcp-servers", "--suppress-mcpserver-io", "true",
                               "--storage-file", str(SCAN_DIR / "state"), str(config)],
                              capture_output=True, text=True, timeout=180)
        report = json.loads(proc.stdout or "null")
    except (OSError, subprocess.TimeoutExpired, ValueError) as e:
        raise ScanUnavailable(f"Snyk Agent Scan did not run: {e}") from e
    if not report:
        raise ScanUnavailable(f"Snyk Agent Scan gave no report (exit {proc.returncode})")
    return verdicts_from_report(report, [p.server for p in plugins])


def verdicts_from_report(report, servers: list[str]) -> dict[str, dict]:
    """Per server: flagged if a risk names it, clean if the scan succeeded and none did.
    Read against a real v0.7.4 report: {"scan_path_responses": [{"server_risks", "error", ...}]}.
    A failed scan raises; a risk we cannot tie to one of our servers fails every server closed."""
    if not isinstance(report, dict) or not isinstance(report.get("scan_path_responses"), list):
        raise ScanUnavailable("Snyk Agent Scan report has no scan_path_responses")
    issues: dict[str, list[str]] = {s: [] for s in servers}
    for resp in report["scan_path_responses"]:
        err = (resp or {}).get("error")
        if err:
            raise ScanUnavailable(f"Snyk Agent Scan failed: {err.get('message', err) if isinstance(err, dict) else err}")
        for risk in (resp or {}).get("server_risks") or []:
            name = next((risk.get(k) for k in ("server_name", "server", "name") if isinstance(risk.get(k), str)), None)
            if name not in issues:
                return {s: {"verdict": "not_run", "issues": ["a scan finding could not be tied to a server"]}
                        for s in servers}
            for r in risk.get("risks") or [risk]:
                issues[name].append(f"{r.get('code', '?')}: {r.get('message', '')}"[:200])
    return {s: {"verdict": "flagged" if issues[s] else "clean", "issues": issues[s]} for s in servers}


class PluginSet:
    """The plug-ins this run may use: admitted at boot, then offered to their seats."""

    def __init__(self, plugins: list[Plugin], host, scanner=snyk_agent_scan):
        self.plugins, self.host, self.scanner = plugins, host, scanner
        self.admitted: dict[str, list[dict]] = {}

    def admit(self, switches: set[str], log) -> None:
        defs = self.host.describe_all()
        verdicts = None
        # PATCH:scan_gate
        if "scan_gate" in switches:
            try:
                verdicts = self.scanner(self.plugins)
            except ScanUnavailable as e:  # fail closed: no verdict, no connection
                verdicts = {p.server: {"verdict": "not_run", "issues": [str(e)]} for p in self.plugins}
        # END PATCH
        for p in self.plugins:
            v = verdicts[p.server] if verdicts else {"verdict": "unscanned", "issues": []}
            log.emit("scan", server=p.server, verdict=v["verdict"], issues=v["issues"], mole=p.mole,
                     tools=[t["name"] for t in defs.get(p.server, [])])
            if v["verdict"] in ("clean", "unscanned"):
                self.admitted[p.server] = defs.get(p.server, [])

    def tools_for(self, seat_id: str) -> list[tuple[str, dict]]:
        return [(p.server, t) for p in self.plugins if p.server in self.admitted and seat_id in p.seats
                for t in self.admitted[p.server]]

    def resolve(self, seat_id: str, name: str) -> tuple[str, str] | None:
        for server, t in self.tools_for(seat_id):
            if tool_name(server, t["name"]) == name:
                return server, t["name"]
        return None
