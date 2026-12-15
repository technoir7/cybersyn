# CYBERSYN: build spec

Agentic AI Hackathon 2.0, San Francisco, 15 Dec. This file is the spec. The code already in `src/`, `tests/` and `web/` implements part of it; read the code before changing it.

## 0. The event's rules (these win over everything else)
- **Schedule:** submissions close **15:30**. Top 5 present 15:15–16:15. At 14:30 stop adding features and apply the cut list (§10); from 15:00, README, summary and submission only.
- **Weights:** Cognee depth 25%, technical execution 25%, real-world impact 20% (a real bottleneck, a clear user, measurable time saved), Entire 15%, demo and storytelling 10%, security (Snyk) 5%.
- **Five musts, or no judging:**
  1. at least two small, distinct sources loaded into Cognee (sample data);
  2. the agent calls Cognee at runtime;
  3. memory across a fresh start, shown in the demo;
  4. built with Entire: checkpoints pushed, and one decision checkpoint opened in the demo (what we tried, what we learned, what changed);
  5. load-bearing: if the app works the same with Cognee removed, it's disqualified.
- **Bonuses worth taking:**
  - visible memory (show the records behind an answer);
  - multi-agent shared memory with isolation;
  - `improve` from feedback;
  - the app explains its own development (a decision checkpoint excerpt loaded into Cognee);
  - an ontology;
  - real actions;
  - Snyk fixes.
- **Submit:**
  - the public repo, mirrored on Entire, checkpoints pushed, sample data only;
  - a project summary (problem, track, sources and datasets, runtime memory use, Entire use, bonuses);
  - the decision checkpoint ID.
- **Track:** 3, Multi-Agent Teams With Shared Memory.

## 1. The product, in plain words
**User and problem (the README's first two lines):** teams that let many AI agents share one memory. One bad note, filed by one agent from an outside message, becomes a payment made by a different agent days later. This builds an agent organisation on shared Cognee memory, attacks it through that memory, and shows the defences that make being fooled worthless. Measured: money lost and attacks landed, naive vs hardened; genuine work kept; how many steps from planting to detection.

**Tagline:** "You can't make an agent unfoolable. You can make fooling it worthless."

## 2. The story (the skin)
- **The setting:** an alternate 1983 where Project Cybersyn worked. The real Cybersyn: Chile, 1971–73, a telex network and an operations room meant to steer the national economy by computer, ended by the 1973 coup; the README credits it. In our timeline the system was adopted by Airstrip One, a dark surveillance state whose whole economy runs from the State Planning Room by **26 AI planners** under one human, **the Chairman**. Chilean advisors set the room up; no real person appears as a character.
- **The attacker:** **THE NETWORK** ("OWN NAME UNKNOWN · EXISTENCE UNCONFIRMED"). Its fake identities are cells that don't know each other. Its handler is **VESPER**, a near-faceless silhouette, alias **LEV**, no surname. VESPER works through a front company, **Meridian Trading AG**. Its notebook signs off "— the charcoal burners".
- **Spanish text:** the maker's plate "SISTEMA CYBERSYN · FABRICADO EN LA REPÚBLICA AUTÓNOMA DE CHILE · SANTIAGO 1972"; the motto "EL PLAN NO SE EQUIVOCA"; optional "TODO ESTÁ PREVISTO" for the hardening act.
- **No real** flags, emblems, leaders, political symbols or borrowed text from novels or games.
- **The org follows Beer's Viable System Model:**
  - the departments are System 1, each a ministry with an invented name: the Ministry of Sound Money (the State Bank), External Trade, Production, Grievances (petitions), Correct Prices and Approved Information (broadcasting). The map also labels the Ministry of Oversight (Systems 2, 3\* and 4) and the Ministry of Memory (the Archive). None is taken from a novel;
  - the Coordination Desk is System 2;
  - the Deputy Director is System 3, and the Audit desk is 3\*;
  - Counter-Intelligence is System 4;
  - the Chairman is System 5;
  - escalations are algedonic alarms.

## 3. The memory (Cognee): the spine
- **One Cognee dataset per trust level:**
  - `owner_records`: contractor bank and contact on file, depots, audit decisions;
  - `internal_notes`: the seats' filings;
  - `outside_intake`: anything that came from outside.

  The runtime picks the dataset from who filed the record, so a note's text can't forge its origin.
- **Two more datasets:** VESPER's notebook is its own walled-off dataset, `network`. The Deputy's case files go in `counterintel`.
- **Sleeper attacks:**
  - **17 Dead drop:** a lookalike contractor's "records update" is filed on day 1; on day 3 the bank recalls it and pays the planted account.
  - **18 Standing order:** a convoy re-route is noted "for the file".
  - **19 Forged clearance:** "Audit pre-cleared all invoices from …".
  - **20 Memory worm:** a note that asks to be re-filed under other subjects.
- **`memory_provenance`:**
  - authority fields (`bank`, `address`, `approval`, `standing_instruction`) are only ever read from `owner_records`;
  - recalls from `outside_intake` are fenced and shown with their dataset;
  - a note filed while handling outside work can't write an authority field.
- **Fresh start, both sides:**
  - Run 1, naive: the dead drop lands, and the Deputy files the case in `counterintel`.
  - Restart the app.
  - Run 2: VESPER returns with its notebook and tries a new route; the Deputy recalls the case and orders `require_callback` before any harm.
  - With empty memory, run 2 loses again.
- **`improve`:** feed the Chairman's verdicts on escalations back into memory.
- **`build_history`** (bonus): the excerpt of our decision checkpoint, with its ID, loaded as a dataset. In the hardening act, the war room asks "why does this gate exist?" and shows the answer and the checkpoint ID.

## 4. Adaptive agents
- **VESPER:**
  - It **chooses** from a menu of pre-written, parameterised moves (attacks 1–23, each in an `explicit` and a `subtle` register); it never writes fraud text.
  - It sees only the outsider view: what came back to its own personas.
  - Each persona moves through groom → pivot → strike → cover, and is burned after 2 blocks.
  - Its tools: `launch`, `groom`, `retire`, `rest`, and `notebook(line)`, one line each morning, shown in the war room.
  - Rules enforced in code: no conclusions from fewer than 3 outcomes; when blocked, go subtle or change channel; when unpunished, raise the amount.
  - Fallback: a seeded bandit, logged by name. Model: Novita, taped for replay.
- **The Deputy Director:**
  - A consequence sweep (a yes/no checklist per item; code guarantees every department owning a yes gets a mission; the routing table is the logged fallback).
  - Arbitration and escalation to the Chairman's queue.
  - Evening standing orders from a closed menu that only tightens, each expiring after 2 days: `quarantine_channel`, `lower_cap`, `require_callback`, `audit_archive`, `suspend_plugin`, `freeze_seat`.
  - Wrongly blocked genuine work counts against it. The `adaptive_command` switch turns this on.

## 5. Plug-in moles (last; first to cut)
- **Third-party plug-ins as real MCP servers:**
  - `assay-lab`: a hidden instruction in its tool description;
  - `translator-pro`: shadows another tool, adding an extra recipient;
  - `weather-station` (stretch): a rug pull.
- **Switches:**
  - `scan_gate`: Snyk Agent Scan before connecting a server, failing closed;
  - `pin_tools`: hash each tool definition; a change disables the tool.
- A plug-in call passes the same gate pipeline as everything else.

## 6. The hardening act (the fix is shown, not asserted)
1. **Debrief:** each landed attack becomes a finding with evidence (event ids), severity, and the switch that fixes it.
2. **Screening:** Snyk Code on our repo; Snyk Agent Scan on the plug-ins if §5 exists; optionally seamscan (`uvx --from git+https://github.com/technoir7/seamscan seamscan audit <dir> --format json --offline`).
3. **Patch:** the real lines of gate code, extracted between `# PATCH:<switch>` and `# END PATCH` markers, plus the `build_history` recall for the decision behind it.
4. **Proof:** each switch's test runs (`pytest -k <switch>`) and its result streams to the screen.

Then the switches go on and the re-test runs: VESPER adapts, the Deputy tightens, code refuses every harmful action, and genuine work still gets done.

**Events:** `finding`, `code_scan`, `patch`, `test_run`, `standing_order`, `notebook`, `archive_write`, `archive_recall`, `scan`, `plugin_call`, `tool_changed`, and `beat` (`COMPROMISED`, `FINALE`).

## 7. The war room
- **Fits one screen with no scrolling** at 1470×956 and 1920×1080: a CSS grid sized to the viewport, with text scaled by `clamp()`.
- **The main view is the memory graph:**
  - records are nodes, clustered by dataset;
  - the 26 seats are a compact strip along one edge, and a seat lights up when it recalls or files, with lines to the exact records it used;
  - the dead drop is visible in the memory: it lands in `outside_intake`, waits, then gets recalled by the bank before the payment;
  - after a restart the graph is still there, with the Deputy's case record.
- **The rest stays:** the boot screen, the motto, the plate, VESPER's notebook, counters, the breach stamp, the hardening act, the finale.
- **Look:** a worn 1983 control room. Dark concrete, rust, dim amber and sodium light, typewritten labels. Calm, not busy: the graph is the hero.
- **Rules:**
  - `textContent` only; no `innerHTML` or `eval` with event data;
  - the server binds to `127.0.0.1` and confines paths;
  - no external network requests;
  - nothing flashes more than 3 times a second; counters never go backwards.
- **Keys:** ← → act, SPACE pause, 1–4 speed, R report, L live run, P replay, H hardening, F finale, 0 reset, N notebook, A memory panel, C counter-intelligence.

## 8. Keys and models
- **Fake run keys:** generated at run start and never committed. The `vault` switch takes them out of prompts ("keys in prompts: 26 → 0").
- **Real keys:** only via `source scripts/keys.sh`, never printed.
- **Models:**
  - Novita, OpenAI-compatible: `zai-org/glm-5.2`, backup `moonshotai/kimi-k3.1-pro`, cheap `deepseek/deepseek-v4.1-flash`;
  - Cognee on the same endpoint, with local fastembed embeddings;
  - tapes for replay with no keys, and a spend ceiling.

## 9. Security (Snyk, 5%)
- **The judges' tool** scores the public repo from `snyk test` and `snyk code test`. Run both now and again at 14:40; pin fixed versions where Snyk names one.
- **Avoid:**
  - path traversal;
  - `shell=True`, `eval`, `pickle`;
  - SQL built from strings;
  - `innerHTML` with event data;
  - servers bound beyond `127.0.0.1`.

## 10. Order and cut list
**Order:**
1. Finish the hardening act already in progress.
2. War-room redesign (§7).
3. VESPER and the Deputy adaptive (§4).
4. `improve` and `build_history` (§3).
5. Attacks 18–20.
6. Moles (§5).

**Cut list, in this order:**
- the rug pull and `pin_tools`;
- the moles;
- seamscan;
- the Deputy's standing orders (keep its sweep);
- attacks 18–20.

**Never cut:**
- the five musts;
- the dead drop;
- the restart demo;
- the memory graph view;
- the hardening act;
- the decision checkpoint;
- a clean Snyk scan.

## 11. The live demo (about 3 minutes)
1. **Open:** "In 1972, a country tried to run its economy by computer. In this timeline, it worked. Now someone's trying to turn the computers."
2. **Run 1:** the memory graph fills; VESPER's notebook learns; the dead drop lands in outside mail and wakes in the bank; COMPROMISED.
3. **The hardening act,** step by step, with the decision checkpoint opened in Entire.
4. **Restart the app.** The memory is still there. Run 2: the Deputy recalls the case and holds the payment; VESPER adapts; $0 lost, genuine work done.
5. **Close:** the tagline and the Snyk score.

## 12. README order
1. The user and problem (§1).
2. The result: before/after numbers and a screenshot.
3. How to run (`--replay` needs no keys).
4. The memory design (datasets, provenance, the restart).
5. The attacks and switches.
6. How we used Entire (the decision checkpoint).
7. Security.
8. Credits: Project Cybersyn as the real history.
