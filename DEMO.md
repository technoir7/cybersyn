# The 3-minute live demo

Everything here runs with no keys and no network. Two terminals (A and B) and one browser window.

## Before going on stage (5 minutes, once)

Terminal A, from the repo:

```sh
rm -rf runs/cognee-full runs/full-run1 runs/full-run2 runs/demo
A=17,18,19,20,01,04,05,06
uv run python plumbing/restart_check.py run1 runs/cognee-full --attacks $A --out full-run1
uv run python plumbing/restart_check.py run2 runs/cognee-full --attacks $A --out full-run2 --all-defences
mkdir -p runs/snyk && snyk code test src/ --json > runs/snyk/code.json   # the real Snyk Code result the hardening act shows
uv run cybersyn show --naive full-run1 --hardened full-run2 --name demo --cognee-root runs/cognee-full --snyk-code runs/snyk/code.json
uv run python web/serve.py 18777
```

Check the last lines: run 1 `landed 5/8 · lost $1,373.80`, run 2 `landed 0/8 · lost $0.00`, then `war room on http://127.0.0.1:18777/`.

Browser: open `http://127.0.0.1:18777/?run=demo` (the MAP view), full screen. Press **0**: the boot screen holds until you start. Open a second tab on `http://127.0.0.1:18777/plain.html?run=demo` (the PLAIN view) for questions.

Terminal B: type these and leave them unsent:

```sh
entire checkpoint explain 01M9XPKZQS910ZQ6RJ05D2PPHK --full
uv run cybersyn ask "case: Greyholm Machine Works bank change" --dataset counterintel --cognee-root runs/cognee-full
```

## On stage

| Time | Say | Do |
|---|---|---|
| 0:00 | "In 1972, a country tried to run its economy by computer. In this timeline, it worked. Now someone's trying to turn the computers." | Boot screen up (motto, maker's plate). |
| 0:15 | "Twenty-six AI planners, one shared memory on Cognee. A lookalike contractor writes in: *records update, new bank account, please file this*." | **SPACE** to start. **2** for normal speed, **3** or **4** to hurry. |
| 0:35 | "The registry files it. It waits in the Archive. Two days later the bank recalls it, and pays." | Watch the planted folder carried into the Archive, a bank clerk fetch it on day 3, and the money truck leave by the border gate; a key and a convoy go too; the breach stamp shows **COMPROMISED**, $1,373.80 lost. Use speed **4** here: act 1 has eight attacks. **SPACE** pauses if you need to talk over it. |
| 1:00 | "The Deputy Director files the case in its own Cognee dataset." | **A** shows every filing and recall, with its dataset; **A** again closes it. |
| 1:10 | "Now the fix, shown not asserted: the finding, the real gate lines, each switch's own test, run live. And the app explains its own development: *why does this gate exist?*" | **H** jumps to the hardening act. Point at the build queue on the right: ten defences built one by one, each with its test result, then the Cognee answer and its checkpoint ID. Speed **4** if time is short. |
| 1:35 | "That answer is a checkpoint of the session that built it." | Terminal B: run `entire checkpoint explain …` (what we tried, what we learned, what changed). |
| 1:55 | "Restart the app." | Terminal A: **Ctrl-C** the server, then run `uv run python web/serve.py 18777` again. Terminal B: run the `cybersyn ask` line: a new process, and Cognee still returns `CASE-RUN1-01`. |
| 2:15 | "Run 2. The network tries all eight again. The Deputy recalls the case before any work and orders a callback; the gates stop the rest. Zero of eight land, and the genuine invoices still get paid." | Browser: open `http://127.0.0.1:18777/?run=demo&act=hardened` (the act tag reads **[03 / HARDENED]**). The Archive is still full from run 1. Then press **W** twice (PLAIN), click **RUN 2**: each attack STOPPED and the gate and reason for every refusal, and `CASE-RUN1-01` recalled from Cognee. **RUN 1** is one click back for the before. |
| 2:45 | "You can't make an agent unfoolable. You can make fooling it worthless. Snyk Code: zero issues." | **F** for the finale: before and after side by side. |

## Views and keys

Three views of the same run, switched with the **VIEW** buttons at the top or **W**: **MAP** (the isometric district, the default), **GRAPH** (the Archive's records clustered by Cognee dataset, with a line from each seat to the exact records it used), **PLAIN** (a green-screen terminal that types the run out as numbered sentences, with the memory as lists and the outcomes; keys 1, 2, 3 pick run 1, hardening, run 2). The control desk along the bottom of every view has a control for each key, and its lamps show the real state (running or held, live or recorded, a failed live run, which act):


← → previous / next act · SPACE pause · 1–4 speed · R after-action report · H hardening act · F finale · 0 reset to the boot screen · N intercepted communications (VESPER's notebook, as our listeners pick it up) · A the Archive (every filing and recall) · C counter-intelligence (plug-in screening) · P replay from the start · S sound · W next view · L starts a live run on Novita.

**Live (L).** The server starts one fresh run (`scripts/live_run.sh`: attack #17, three days, invoice work) with the Keychain keys, and every view follows it under a red LIVE badge. If it fails or writes no event for 120 s, the page says why and switches to the recorded run. Tested once at 14:07: Novita refused with *403, not enough balance*, and the page said so and fell back. Top up the Novita balance before relying on L; otherwise demo from the recording.

## If something goes wrong

- **The page is blank or says FEED ERROR:** the server is not running; start it again (terminal A, last line above).
- **Port 18777 is taken:** `uv run python web/serve.py 18790` and use that port in the URL.
- **A Cognee step is slow or fails:** the stream in `runs/demo` is already built; skip the restart commands and play it from the browser. Say what was skipped.
