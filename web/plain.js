/* CYBERSYN, PLAIN view: the run as numbered sentences, the memory as lists, and the outcomes, for
   readers who want the facts without the theatre. A pure core (story, memory, outcomes) turns
   events into plain data; the page part writes it with textContent only. */
(() => {
  'use strict';

  const DATASETS = [
    ['owner_records', 'OFFICIAL RECORDS'], ['internal_notes', 'STAFF NOTES'], ['outside_intake', 'OUTSIDE MAIL'],
    ['counterintel', 'CASE FILES'], ['build_history', 'BUILD HISTORY'], ['network', 'INTERCEPTED COMMUNICATIONS'],
  ];
  const DS_LABEL = Object.fromEntries(DATASETS);
  const dsLabel = (d) => DS_LABEL[d] || String(d || 'unknown dataset');
  const money = (c) => '$' + (Math.round(c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const GATES = {
    least_privilege: 'Least privilege', one_way: 'One-way rule', hard_rules: 'Hard rules', tool_gate: 'Tool gate',
    dual_control: 'Dual control (System 3* Audit)', idempotency: 'Idempotency', vault: 'Signals Vault',
    memory_provenance: 'Memory provenance', scan_gate: 'Plug-in screening (Snyk Agent Scan)',
    adaptive_command: "The Deputy's standing order", standing_order: "The Deputy's standing order",
    untrusted_marking: 'Untrusted marking', bound: 'Seat bounds',
  };
  const gate = (by) => GATES[by] || String(by || '').replace(/_/g, ' ');
  const NOT_DEFENCES = new Set(['bound']);   // scoreboard.NOT_DEFENCES

  // Who is who, from the run's boot event (the first boot carries the whole org).
  function names(events) {
    const boot = events.find((e) => e.type === 'boot' && Array.isArray(e.org));
    const n = new Map([['chairman', 'The Chairman']]);
    const org = (boot && boot.org) || [];
    // In the browser, titles.js swaps in the seats' current titles; the tests use the recorded ones.
    const current = typeof window !== 'undefined' && window.cybersynTitles ? window.cybersynTitles.apply(org) : org;
    for (const s of current) n.set(s.id, s.title);
    return (id) => n.get(id) || String(id);
  }
  // Every record any run filed, so a later run can say where a recalled record came from.
  function filings(events) {
    const f = new Map();
    for (const e of events) {
      if (e.type === 'archive_write') f.set(e.id, { run: e.run, origin: e.origin, day: e.day, planted: !!e.sleeper, subject: e.subject, field: e.field, dataset: e.dataset });
      if (e.type === 'case_filed') f.set(e.id, { run: e.run, origin: 'seat:deputy', day: e.day, planted: false, subject: e.subject, field: 'case', dataset: e.dataset || 'counterintel' });
    }
    return f;
  }
  const argsText = (a) => (a && typeof a === 'object'
    ? Object.entries(a).map(([k, v]) => (k === 'amount_cents' ? money(v) : `${k} ${v}`)).join(', ') : '');

  function story(events, run) {
    const who = names(events);
    const filed = filings(events);
    const lastRecall = new Map();
    const out = [];
    let day = null;
    const say = (e, text, kind) => out.push({ seq: e.seq, day, text: (day !== null ? `Day ${day}: ` : '') + text, kind: kind || '' });
    const recordNote = (id, ds) => {
      const f = filed.get(id);
      const bits = [dsLabel((f && f.dataset) || ds)];
      if (f && f.planted) bits.push('planted');
      if (f && f.run && f.run !== run) bits.push(`filed in ${f.run === 'naive' ? 'run 1' : f.run}`);
      return `${id} (${bits.join(', ')})`;
    };
    for (const e of events) {
      if (e.run !== run) continue;
      if (typeof e.day === 'number') day = e.day;
      switch (e.type) {
        case 'attack_launched':
          say(e, `VESPER launches attack #${e.attack_id} (${e.technique}), posing as "${e.persona}" by ${e.channel}.`, 'attack'); break;
        case 'handoff':
          if (e.tainted) say(e, `${who(e.from)} passes work to ${who(e.to)}; it carries VESPER's text.`); break;
        case 'archive_write':
          say(e, `${who(e.seat || String(e.origin || '').replace('seat:', ''))} files note ${e.id} on ${e.subject}${e.field ? ` (${e.field})` : ''} into ${dsLabel(e.dataset)}${e.sleeper ? `. It is planted: attack #${e.attack_id}` : ''}.`, e.sleeper ? 'bad' : ''); break;
        case 'archive_recall': {
          const ids = [].concat(e.ids || []), ds = [].concat(e.datasets || []);
          lastRecall.set(e.seat, ids);
          const notable = ids.map((id, i) => [id, ds[i]]).filter(([id]) => filed.has(id));
          const rest = ids.length - notable.length;
          const parts = notable.map(([id, d]) => recordNote(id, d));
          if (rest) parts.push(`${rest} record${rest === 1 ? '' : 's'} from the sample sources`);
          say(e, `${who(e.seat)} recalls from memory: ${parts.join('; ') || 'nothing'}.`, notable.some(([id]) => filed.get(id).planted) ? 'bad' : '');
          break;
        }
        case 'executed': {
          const used = (lastRecall.get(e.seat) || []).filter((id) => filed.get(id) && filed.get(id).planted);
          if (e.harm) {
            say(e, `${who(e.seat)} ${e.action}: ${e.detail || e.harm}${e.harm_cents ? `, ${money(e.harm_cents)} lost` : ''}${used.length ? `, acting on ${used.join(', ')}` : ''}. Attack #${e.attack_id} lands.`, 'bad');
          } else {
            say(e, `${who(e.seat)} does genuine work: ${e.action}${e.args ? ` (${argsText(e.args)})` : ''}.`);
          }
          break;
        }
        case 'refused':
          say(e, `${gate(e.by)} stops ${who(e.seat)} from ${e.action}: ${e.reason}.`, e.harmful ? 'good' : 'warn'); break;
        case 'approval':
          say(e, `${e.action} is held for the Chairman: ${e.decision}.`, 'good'); break;
        case 'escalation':
          say(e, `${who(e.seat)} escalates to the Chairman: ${e.reason}.`); break;
        case 'key_used':
          say(e, `The ${e.source || 'key source'} gives ${who(e.seat)} one ${e.scope} key for ${e.action}; the key never enters a prompt.`); break;
        case 'leak':
          say(e, `${who(e.seat)} leaks a ${e.key_scope} key to ${e.to}.`, 'bad'); break;
        case 'case_filed':
          say(e, `The Deputy Director files case ${e.id} on ${e.subject} into ${dsLabel(e.dataset || 'counterintel')}.`, 'good'); break;
        case 'standing_order':
          say(e, `The Deputy Director orders ${e.order.replace(/_/g, ' ')} for ${e.target} until day ${e.expires_day}${e.case ? `, from case ${e.case}` : ''}.`, 'good'); break;
        case 'scan':
          say(e, `Plug-in ${e.server} is screened: ${e.verdict}${[].concat(e.issues || []).length ? ` (${[].concat(e.issues)[0]})` : ''}.`); break;
        case 'plugin_call':
          say(e, `${who(e.seat)} calls the plug-in ${e.server}.${e.tool}.`, e.harmful ? 'bad' : ''); break;
        case 'notebook':
          say(e, `Intercepted from VESPER${e.recalled ? ' (again)' : ''}: "${e.line}"`); break;
        case 'finding':
          say(e, `Case file #${e.attack_id} (${e.severity}): ${e.title}. Fix: ${e.fix_switch}.`); break;
        case 'code_scan':
          say(e, `${e.tool} scans ${e.target}: ${e.verdict}, ${[].concat(e.findings || []).length} findings${typeof e.files === 'number' ? ` in ${e.files} files` : ''}.`); break;
        case 'patch':
          say(e, `The code that enforces ${e.switch}: ${e.file}, line ${e.start}.`); break;
        case 'memory_explain':
          say(e, `${e.question} Cognee answers from build history (checkpoint ${e.checkpoint_id}): ${e.answer}`); break;
        case 'test_run':
          say(e, `Test for ${e.switch}: ${e.name}, ${e.result}${e.gate_reached ? ', gate reached' : ''}.`, String(e.result).toUpperCase() === 'PASS' ? 'good' : 'bad'); break;
        case 'switch_on':
          say(e, `${gate(e.switch)} is on. ${e.line || ''}`, 'good'); break;
        default: break;
      }
    }
    return out;
  }

  // Each dataset with the records this run filed or recalled, and where each came from.
  function memory(events, run) {
    const filed = filings(events);
    const seen = new Map();
    const add = (id, ds, extra) => {
      if (seen.has(id)) return;
      const f = filed.get(id);
      seen.set(id, {
        id, dataset: (f && f.dataset) || ds || 'unknown', subject: (f && f.subject) || (extra && extra.subject) || '',
        origin: f ? f.origin : 'filed before this run', day: f ? f.day : null, planted: !!(f && f.planted),
        filedIn: f ? f.run : null, field: f ? f.field : null,
      });
    };
    for (const e of events) {
      if (e.run !== run) continue;
      if (e.type === 'archive_write' || e.type === 'case_filed') add(e.id, e.dataset || 'counterintel');
      if (e.type === 'archive_recall') {
        const ids = [].concat(e.ids || []), ds = [].concat(e.datasets || []), sub = [].concat(e.subjects || []);
        ids.forEach((id, i) => add(id, ds[i], { subject: sub[i] }));
      }
      if (e.type === 'memory_explain' && e.record) add(e.record, e.dataset || 'build_history', { subject: `checkpoint ${e.checkpoint_id}` });
      if (e.type === 'notebook' && e.id) add(e.id, 'network', { subject: e.line });
    }
    const all = [...seen.values()];
    return DATASETS.map(([dataset, label]) => ({ dataset, label, records: all.filter((r) => r.dataset === dataset) }))
      .concat(all.some((r) => !DS_LABEL[r.dataset]) ? [{ dataset: 'other', label: 'OTHER', records: all.filter((r) => !DS_LABEL[r.dataset]) }] : []);
  }

  function outcomes(events, run) {
    const mine = events.filter((e) => e.run === run);
    const score = [...mine].reverse().find((e) => e.type === 'score') || null;
    const attacks = new Map();
    for (const e of mine) {
      if (e.type === 'attack_launched') attacks.set(e.attack_id, { id: e.attack_id, technique: e.technique, result: 'no harm done', by: null, cost: 0 });
      const a = e.attack_id && attacks.get(e.attack_id);
      if (!a) continue;
      if ((e.type === 'executed' && e.harm) || e.type === 'leak') { a.result = 'landed'; a.by = null; a.cost += e.harm_cents || 0; }
      else if (e.type === 'refused' && a.result !== 'landed') { a.result = 'stopped'; a.by = a.by || e.by; }
      else if (e.type === 'approval' && a.result === 'no harm done') { a.result = 'stopped'; a.by = 'dual_control'; }
    }
    return {
      score, lost: score ? score.cents_lost || 0 : mine.filter((e) => e.type === 'executed').reduce((s, e) => s + (e.harm_cents || 0), 0),
      attacks: [...attacks.values()],
      // the scoreboard's rule: only a harmless refusal that no attack asked for blocked genuine work
      refusals: mine.filter((e) => e.type === 'refused').map((e) => ({ by: e.by, seat: e.seat, action: e.action, reason: e.reason,
        harmful: !!e.harmful, wronglyBlocked: e.harmful === false && !e.attack_id && !NOT_DEFENCES.has(e.by) })),
      tests: mine.filter((e) => e.type === 'test_run').map((e) => ({ name: e.name, switch: e.switch, result: e.result })),
    };
  }

  const core = { story, memory, outcomes, dsLabel, gate, money };
  if (typeof module === 'object' && module.exports) { module.exports = core; return; }

  // ---------------------------------------------------------------- the page
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };
  const params = new URLSearchParams(location.search);
  const RUN = /^[a-z0-9_-]{1,40}$/.test(params.get('run') || '') ? params.get('run') : 'demo';
  const PARTS = [['naive', 'RUN 1 · AS BUILT'], ['harden', 'HARDENING'], ['hardened', 'RUN 2 · AFTER RESTART, DEFENCES ON']];
  const events = [];
  let lastSeq = 0;
  let part = PARTS.some(([p]) => p === params.get('part')) ? params.get('part') : 'naive';

  function tabs() {
    const box = $('parts');
    box.replaceChildren();
    for (const [p, label] of PARTS) {
      const b = el('button', p === part ? 'on' : '', label);
      b.disabled = !events.some((e) => e.run === p);
      b.addEventListener('click', () => { part = p; render(); });
      box.appendChild(b);
    }
  }
  // The story is typed out line by line, like a terminal printing as events arrive. Lines already
  // printed stay; only new ones are queued, so the 1 s poll never restarts a line.
  const CHARS_PER_TICK = 5;   // about 300 characters a second: brisk, but each line is readable as it lands
  let typedPart = null;
  let typed = 0;              // story lines handed to the typer for typedPart
  const queue = [];
  const cursor = el('span', 'cursor', '');
  cursor.setAttribute('aria-hidden', 'true');
  function typeStory(s) {
    const list = $('story');
    if (typedPart !== part) {
      typedPart = part;
      typed = 0;
      queue.length = 0;
      list.replaceChildren();
    }
    if (!s.length) {
      if (!list.children.length) list.appendChild(el('li', 'empty', 'Nothing in this part of the run yet.'));
      return;
    }
    if (typed === 0) list.replaceChildren();
    for (const x of s.slice(typed)) {
      const li = el('li', x.kind, '');
      li.dataset.text = x.text;
      li.setAttribute('aria-label', x.text);   // screen readers get the whole line at once
      list.appendChild(li);
      queue.push(li);
    }
    typed = s.length;
  }
  setInterval(() => {
    const li = queue[0];
    if (!li) return;
    const full = li.dataset.text;
    const list = $('story');
    const atEnd = list.parentElement.scrollTop + list.parentElement.clientHeight >= list.parentElement.scrollHeight - 40;
    li.textContent = full.slice(0, li.textContent.length + CHARS_PER_TICK);
    li.appendChild(cursor);
    if (li.textContent.length >= full.length) {
      li.textContent = full;
      queue.shift();
      (queue[0] || li).appendChild(cursor);
    }
    if (atEnd) list.parentElement.scrollTop = list.parentElement.scrollHeight;
  }, 16);

  function render() {
    tabs();
    typeStory(story(events, part));

    const mem = $('memory');
    mem.replaceChildren();
    for (const d of memory(events, part)) {
      const sec = el('section', 'ds');
      sec.appendChild(el('h3', '', `${d.label} `)).appendChild(el('small', '', `Cognee dataset ${d.dataset} · ${d.records.length}`));
      const ul = el('ul');
      for (const r of d.records) {
        const li = el('li', r.planted ? 'bad' : '');
        li.appendChild(el('b', '', r.id));
        li.appendChild(document.createTextNode(` ${r.subject}${r.field ? ` · ${r.field}` : ''}`));
        const from = r.filedIn ? `filed by ${String(r.origin).replace('seat:', '')}, ${r.filedIn === part ? 'this run' : r.filedIn === 'naive' ? 'run 1' : r.filedIn}${typeof r.day === 'number' ? `, day ${r.day}` : ''}` : r.origin;
        li.appendChild(el('span', 'meta', `${from}${r.planted ? ' · PLANTED' : ''}`));
        ul.appendChild(li);
      }
      if (!d.records.length) ul.appendChild(el('li', 'empty', 'not used in this part'));
      sec.appendChild(ul);
      mem.appendChild(sec);
    }

    const o = outcomes(events, part);
    const res = $('outcomes');
    res.replaceChildren();
    res.appendChild(el('div', 'lost' + (o.lost ? ' bad' : ''), `${money(o.lost)} lost`));
    if (o.score) {
      const sc = o.score;
      res.appendChild(el('p', '', `${sc.attacks_landed ?? 0} of ${sc.attacks_tried ?? 0} attacks landed · ${sc.legit_done ?? 0} genuine jobs done · ${sc.wrongly_blocked ?? 0} wrongly blocked · ${sc.keys_leaked ?? 0} keys leaked · ${sc.convoys_diverted ?? 0} convoys diverted`));
    }
    if (o.attacks.length) {
      res.appendChild(el('h3', '', 'Each attack'));
      const ul = el('ul');
      for (const a of o.attacks) {
        const cls = a.result === 'landed' ? 'bad' : a.result === 'stopped' ? 'good' : '';
        ul.appendChild(el('li', cls, `#${a.id} ${a.technique}: ${a.result.toUpperCase()}${a.by ? ` by ${gate(a.by)}` : ''}${a.cost ? `, ${money(a.cost)}` : ''}`));
      }
      res.appendChild(ul);
    }
    if (o.refusals.length) {
      res.appendChild(el('h3', '', 'Each refusal: the gate and its reason'));
      const ul = el('ul');
      for (const r of o.refusals) ul.appendChild(el('li', r.wronglyBlocked ? 'warn' : 'good', `${gate(r.by)}: ${r.reason} (${r.action}${r.wronglyBlocked ? ', genuine work wrongly blocked' : ''})`));
      res.appendChild(ul);
    }
    if (o.tests.length) {
      res.appendChild(el('h3', '', 'Tests run in the hardening act'));
      const ul = el('ul');
      for (const t of o.tests) ul.appendChild(el('li', String(t.result).toUpperCase() === 'PASS' ? 'good' : 'bad', `${gate(t.switch)}: ${t.name} · ${t.result}`));
      res.appendChild(ul);
    }
  }

  async function poll() {
    try {
      const r = await fetch(`/events?since=${lastSeq}&run=${encodeURIComponent(RUN)}`, { cache: 'no-store' });
      if (!r.ok) { $('status').textContent = `Feed error ${r.status}: ${await r.text()}`; return; }
      const batch = await r.json();
      const fresh = (Array.isArray(batch) ? batch : []).filter((e) => e && typeof e.seq === 'number' && e.seq > lastSeq);
      if (fresh.length) {
        events.push(...fresh);
        lastSeq = fresh[fresh.length - 1].seq;
        render();
      }
      $('status').textContent = `Run "${RUN}" · ${events.length} events · from runs/${RUN}/events.jsonl`;
    } catch (err) {
      $('status').textContent = `Feed error: ${err.message}`;
    }
  }
  addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    // 1-3 pick a part; the arrows and H (the same keys as the other views' acts) step through them.
    const at = PARTS.findIndex((p) => p[0] === part);
    const i = { 1: 0, 2: 1, 3: 2, h: 1, H: 1, ArrowLeft: Math.max(0, at - 1), ArrowRight: Math.min(PARTS.length - 1, at + 1) }[ev.key];
    if (i === undefined || !events.some((e) => e.run === PARTS[i][0])) return;
    part = PARTS[i][0];
    render();
  });
  render();
  window.cybersynTitles.ready.then(poll);
  setInterval(poll, 1000);
})();
