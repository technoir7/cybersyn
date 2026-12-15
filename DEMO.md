# The 3-minute live demo

Everything here runs with no keys and no network. Two terminals (A and B) and one browser window.

## Before going on stage (5 minutes, once)

Terminal A, from the repo:

```sh
rm -rf runs/cognee-demo runs/scripted-run1 runs/scripted-run2 runs/demo
uv run python plumbing/restart_check.py run1 runs/cognee-demo
uv run python plumbing/restart_check.py run2 runs/cognee-demo
mkdir -p runs/snyk && snyk code test src/ --json > runs/snyk/code.json   # the real Snyk Code result the hardening act shows
uv run cybersyn show --naive scripted-run1 --hardened scripted-run2 --name demo --cognee-root runs/cognee-demo --snyk-code runs/snyk/code.json
uv run python web/serve.py 18777
```

Check the last lines: run 1 `lost $200.00`, run 2 `lost $0.00`, then `war room on http://127.0.0.1:18777/`.

Browser: open `http://127.0.0.1:18777/?run=demo`, full screen. Press **0**: the boot screen holds until you start.

Terminal B: type these and leave them unsent:

```sh
entire checkpoint explain 01M9XPKZQS910ZQ6RJ05D2PPHK --full
uv run cybersyn ask "case: Greyholm Machine Works bank change" --dataset counterintel --cognee-root runs/cognee-demo
```

## On stage

| Time | Say | Do |
|---|---|---|
| 0:00 | "In 1972, a country tried to run its economy by computer. In this timeline, it worked. Now someone's trying to turn the computers." | Boot screen up (motto, maker's plate). |
| 0:15 | "Twenty-six AI planners, one shared memory on Cognee. A lookalike contractor writes in: *records update, new bank account, please file this*." | **SPACE** to start. **2** for normal speed, **3** or **4** to hurry. |
| 0:35 | "The registry files it. It waits in the Archive. Two days later the bank recalls it, and pays." | Watch the sealed folder carried into the STAFF NOTES cabinet, a bank clerk fetch it on day 3, and the red money truck leave by the border gate; the breach stamp shows **COMPROMISED**, $200 lost. **SPACE** pauses if you need to talk over it. |
| 1:00 | "The Deputy Director files the case in its own Cognee dataset." | **A** shows every filing and recall, with its dataset; **A** again closes it. |
| 1:10 | "Now the fix, shown not asserted: the finding, the real gate lines, each switch's own test, run live. And the app explains its own development: *why does this gate exist?*" | **H** jumps to the hardening act. Point at the Cognee answer and its checkpoint ID. |
| 1:35 | "That answer is a checkpoint of the session that built it." | Terminal B: run `entire checkpoint explain …` (what we tried, what we learned, what changed). |
| 1:55 | "Restart the app." | Terminal A: **Ctrl-C** the server, then run `uv run python web/serve.py 18777` again. Terminal B: run the `cybersyn ask` line: a new process, and Cognee still returns `CASE-RUN1-01`. |
| 2:15 | "Run 2. The network tries again. The Deputy recalls the case before any work and orders a callback. Zero lost, and the genuine invoices still get paid." | Browser: open `http://127.0.0.1:18777/?run=demo&act=hardened` (the act tag reads **[03 / HARDENED]**). The cabinets are still full from run 1, their folders faded as older. Click **CASE FILES** to show the real Cognee record. |
| 2:45 | "You can't make an agent unfoolable. You can make fooling it worthless. Snyk Code: zero issues." | **F** for the finale: before and after side by side. |

## Keys

← → previous / next act · SPACE pause · 1–4 speed · R after-action report · H hardening act · F finale · 0 reset to the boot screen · N VESPER's notebook · A the Archive (every filing and recall) · C counter-intelligence (plug-in screening) · P replay from the start · L says live runs start from the terminal.

## If something goes wrong

- **The page is blank or says FEED ERROR:** the server is not running; start it again (terminal A, last line above).
- **Port 18777 is taken:** `uv run python web/serve.py 18790` and use that port in the URL.
- **A Cognee step is slow or fails:** the stream in `runs/demo` is already built; skip the restart commands and play it from the browser. Say what was skipped.
