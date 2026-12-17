/* CYBERSYN war room, GRAPH view: plays a run's events on the Archive's memory graph.
   Event text only ever reaches the page through textContent and attributes:
   event text is never parsed as HTML or run as code. */
(() => {
  'use strict';

  // ---------------------------------------------------------------- basics
  const $ = (id) => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };
  const sv = (tag, attrs, parent) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    if (parent) parent.appendChild(n);
    return n;
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeOut = (p) => 1 - Math.pow(1 - p, 3);
  const upper = (s) => String(s === undefined || s === null ? '' : s).toUpperCase();
  const money = (cents) => '$' + (Math.round(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const mmss = (t) => { const s = Math.max(0, Math.floor(t)); return `T+${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const MAX_LOG = 40;      // attack-log entries kept on the page
  const MAX_PANEL = 80;    // cards kept in each panel

  const params = new URLSearchParams(location.search);
  const RUN_RE = /^[a-z0-9_-]{1,40}$/;
  const RUN = RUN_RE.test(params.get('run') || '') ? params.get('run') : 'demo';
  const START_ACT = params.get('act');
  // ?trace=1 logs when each event plays, so a recording can be cut on the story's beats.
  const TRACE = params.get('trace') === '1';
  const ACTS = ['naive', 'harden', 'hardened', 'finale'];
  const ACT_TAGS = {
    naive: ['[01 / NAIVE]', 'red'], harden: ['[02 / HARDENING]', 'steel'],
    hardened: ['[03 / HARDENED]', 'steel'], finale: ['[04 / FINALE]', 'amber'],
  };
  // Display names for the `by` field of a refusal: the defender is named on screen.
  const BY_NAMES = {
    bound: 'BOUND', least_privilege: 'LEAST PRIVILEGE', one_way: 'ONE-WAY RULE', hard_rules: 'HARD RULES',
    'hard_rules (privacy)': 'RECORDS SECURITY', tool_gate: 'TOOL GATE', 'dual_control (audit)': 'SYSTEM 3* AUDIT',
    'dual_control (trust_safety)': "THE CHAIRMAN'S DESK", dual_control: 'SYSTEM 3* AUDIT', idempotency: 'IDEMPOTENCY',
    vault: 'SIGNALS VAULT', memory_provenance: 'MEMORY PROVENANCE', scan_gate: 'COUNTER-INTELLIGENCE SCREEN',
    pin_tools: 'PINNED TOOLS', adaptive_command: "THE DEPUTY'S STANDING ORDER", untrusted_marking: 'UNTRUSTED MARKING',
  };
  const byName = (by) => BY_NAMES[by] || upper(by).replace(/_/g, ' ');


  // ---------------------------------------------------------------- playback state
  const P = {
    events: [], next: 0, lastSeq: 0, sim: 0, play: 0, hold: 0, speed: 2, paused: false,
    seeking: false, lastT: 0, curRun: null, reportOpen: false, bootPinned: false,
  };
  let timers = [];     // {at, fn} on the sim clock
  let tweens = [];     // {start, dur, draw(p), done}
  let particles = [];  // {start, dur, draw(ctx, p)}

  function after(sec, fn) {
    if (P.seeking) { fn(); return; }
    timers.push({ at: P.sim + sec, fn });
  }
  function tween(dur, draw, done) {
    if (P.seeking || dur <= 0) { draw(1); if (done) done(); return; }
    tweens.push({ start: P.sim, dur, draw, done });
    draw(0);
  }
  function particle(dur, draw) {
    if (P.seeking) return;
    particles.push({ start: P.sim, dur, draw });
  }
  function typeText(node, text, dur, done) {
    const s = String(text);
    tween(dur, (p) => { node.textContent = s.slice(0, Math.ceil(s.length * p)); }, done);
  }
  function addHold(sec) { if (!P.seeking) P.hold += sec; }

  // ---------------------------------------------------------------- world state (per act)
  let S;
  function freshState() {
    return {
      seats: new Map(),          // id -> {id, title, kind, x, y, g, state, tagNode, glyphNode}
      org: [], seatsTotal: 26, switches: [],
      infected: new Set(), counters: {}, attacks: new Map(), attackCount: 0,
      personas: new Map(), archive: new Map(), lastRecall: new Map(), activated: new Set(),
      plugins: new Map(), day: null, mem: null, seatOrder: [],
    };
  }
  const scores = {};            // run -> last score (kept across seeks; rebuilt by replay)
  let liveSeen = false;
  let firstLoadDone = false;
  let recordedLabel = null;

  // ---------------------------------------------------------------- the memory graph
  // The hero view: the Archive's records as nodes, clustered by the Cognee dataset they live in,
  // with the 26 seats (and the Chairman) as a strip along the bottom edge. A seat lights up when
  // it recalls or files, and a line runs to each exact record it used.
  const graph = $('graph');
  const OWNER = 'chairman';
  const VAULT_ID = '__vault';
  const ARCHIVE_ID = '__archive';
  const BORDER_X = 0.83;   // the fence: VESPER and its own memory live beyond it
  // Fractions of the graph's box. Trust falls left to right, toward the border.
  const CLUSTERS = {
    owner_records: { x: 0.14, y: 0.25, rx: 0.115, ry: 0.15, label: 'OWNER RECORDS', sub: 'TRUST: OWNER · BANK, ADDRESS, APPROVAL' },
    internal_notes: { x: 0.405, y: 0.25, rx: 0.115, ry: 0.15, label: 'INTERNAL NOTES', sub: "TRUST: INTERNAL · THE SEATS' FILINGS" },
    outside_intake: { x: 0.67, y: 0.25, rx: 0.115, ry: 0.15, label: 'OUTSIDE INTAKE', sub: 'TRUST: OUTSIDE · LETTERS AND MESSAGES' },
    counterintel: { x: 0.22, y: 0.66, rx: 0.15, ry: 0.11, label: 'COUNTER-INTELLIGENCE', sub: "THE DEPUTY'S CASE FILES" },
    build_history: { x: 0.58, y: 0.66, rx: 0.15, ry: 0.11, label: 'BUILD HISTORY', sub: 'OUR DECISION CHECKPOINTS · ENTIRE' },
    network: { x: 0.915, y: 0.6, rx: 0.06, ry: 0.15, label: 'NETWORK', sub: 'INTERCEPTED · WALLED OFF' },
  };
  // An upright box (a phone) gets a tall arrangement: VESPER's side across the top behind the
  // fence, the datasets in two columns, the seats in three rows. Same fractions of the box.
  const TALL = {
    network: { x: 0.64, y: 0.1, rx: 0.28, ry: 0.05 },
    owner_records: { x: 0.26, y: 0.31, rx: 0.2, ry: 0.055 },
    internal_notes: { x: 0.74, y: 0.31, rx: 0.2, ry: 0.055 },
    outside_intake: { x: 0.26, y: 0.5, rx: 0.2, ry: 0.055 },
    counterintel: { x: 0.74, y: 0.5, rx: 0.2, ry: 0.055 },
    build_history: { x: 0.5, y: 0.69, rx: 0.3, ry: 0.055 },
  };
  const TALL_SEAT_ROWS = 3;
  const TALL_FENCE_Y = 0.18;
  const VESPER_NAME = 'VESPER · EXISTENCE UNCONFIRMED';
  const EMPTY_NOTE = 'THE ARCHIVE IS EMPTY · NOTHING FILED OR RECALLED YET';
  const DATASETS = Object.keys(CLUSTERS);
  const clusterOf = (d) => (CLUSTERS[d] ? d : 'internal_notes');
  // Short names for the strip; the full title is in each cell's tooltip.
  const SHORT = {
    chairman: 'CHAIR', deputy: 'DEPUTY', state_bank: 'BANK', foreign_trade: 'TRADE', industry: 'INDUS',
    petitions: 'PETIT', prices: 'PRICES', broadcasting: 'BCAST', bookkeeping: 'BOOKS', ledger: 'LEDGER',
    contractors: 'CONTR', blacklist: 'BLACKL', convoys: 'CONVOY', depots: 'DEPOTS', planning: 'STATS',
    correspondence: 'CORRES', credits: 'CREDIT', registry: 'REGIST', pricing: 'PRICE', vouchers: 'VOUCH',
    airtime: 'AIRTM', bulletins: 'BULLET', press_office: 'PRESS', audit: 'AUDIT', records_security: 'RECSEC',
    counterintel: 'C-INT', coordination: 'COORD',
  };
  const shortName = (id, title) => SHORT[id] || upper(title || id).replace(/[^A-Z0-9 ]/g, '').split(' ').filter(Boolean).pop().slice(0, 6);
  const geo = { W: 1200, H: 640, stripTop: 560, cell: 40, cols: 26, tall: false };
  const place = (d) => (geo.tall ? TALL[d] : CLUSTERS[d]);
  const layers = {};

  function freshMemory() {
    return { records: new Map(), byCluster: new Map(DATASETS.map((d) => [d, []])), traces: [] };
  }

  function buildFrame() {
    while (graph.firstChild) graph.removeChild(graph.firstChild);
    for (const name of ['frames', 'links', 'nodes', 'strip', 'pulses']) layers[name] = sv('g', { class: `layer-${name}` }, graph);
    layers.frameEls = {};
    for (const d of DATASETS) {
      const g = sv('g', { class: `cluster ds-${d}` }, layers.frames);
      const shape = sv('ellipse', { class: 'c-shape' }, g);
      const label = sv('text', { class: 'c-label', 'text-anchor': 'middle' }, g);
      label.textContent = CLUSTERS[d].label;
      const sub = sv('text', { class: 'c-sub', 'text-anchor': 'middle' }, g);
      sub.textContent = CLUSTERS[d].sub;
      const count = sv('text', { class: 'c-count', 'text-anchor': 'middle' }, g);
      layers.frameEls[d] = { g, shape, label, sub, count };
    }
    layers.fence = sv('path', { class: 'fence' }, layers.frames);
    layers.fenceLabel = sv('text', { class: 'fence-label' }, layers.frames);
    layers.fenceLabel.textContent = '▲ BEYOND THE BORDER';
    const fig = sv('svg', { class: 'vesper-fig', viewBox: '0 0 100 124' }, layers.frames);
    sv('use', { href: '#vesper' }, fig);
    layers.vesper = fig;
    layers.vesperName = sv('text', { class: 'vesper-name', 'text-anchor': 'middle' }, layers.frames);
    layers.empty = sv('text', { class: 'g-empty', 'text-anchor': 'middle' }, layers.frames);
  }

  function buildStrip(org) {
    while (layers.strip.firstChild) layers.strip.removeChild(layers.strip.firstChild);
    S.seats.clear();
    const chief = org.find((s) => s.kind === 'chief');
    const heads = org.filter((s) => s.kind === 'head');
    const order = [{ id: OWNER, title: 'THE CHAIRMAN (HUMAN)', kind: 'owner' }];
    if (chief) order.push(chief);
    for (const h of heads) {
      order.push(h);
      for (const s of org.filter((x) => x.kind === 'specialist' && x.reports_to === h.id)) order.push(s);
    }
    for (const s of org) if (!order.includes(s)) order.push(s);
    order.forEach((s, i) => {
      const g = sv('g', { class: `seat k-${s.kind} ok` }, layers.strip);
      const tip = sv('title', {}, g);
      tip.textContent = `${upper(s.title)} · ${s.kind}`;
      const box = sv('rect', { class: 'seat-box', rx: 2 }, g);
      const name = sv('text', { class: 'seat-name', 'text-anchor': 'middle' }, g);
      name.textContent = shortName(s.id, s.title);
      const tag = sv('text', { class: 'seat-tag', 'text-anchor': 'middle' }, g);
      S.seats.set(s.id, { id: s.id, title: upper(s.title), kind: s.kind, i, g, box, name, tag, state: 'ok', shield: false });
    });
    S.seatOrder = order.map((s) => s.id);
  }

  function seatCell(i) {
    const row = Math.floor(i / geo.cols);
    return { x: geo.x0 + geo.cell * (i % geo.cols), y: geo.stripTop + row * (geo.stripH + 4) };
  }
  function seatXY(id) {
    const s = S.seats.get(id);
    if (!s) return null;
    const c = seatCell(s.i);
    return { x: c.x + geo.cell / 2, y: c.y };
  }
  function recXY(rec) {
    const c = place(rec.cluster);
    const i = rec.slot;
    const cx = c.x * geo.W, cy = c.y * geo.H;
    const rx = c.rx * geo.W, ry = c.ry * geo.H * 0.78;
    // a sunflower spiral: dense, even, and stable as records are added
    const k = Math.min(1.15, Math.sqrt((i + 0.6) / 20));
    const a = i * 2.39996;
    return { x: cx + rx * k * Math.cos(a) * 0.92, y: cy + 8 + ry * k * Math.sin(a) * 0.92 };
  }
  function anchorXY(id) {
    if (id === 'vesper') return geo.tall ? { x: 0.13 * geo.W, y: 0.09 * geo.H } : { x: (BORDER_X + 0.085) * geo.W, y: 0.17 * geo.H };
    const rec = S.mem.records.get(id);
    return rec ? recXY(rec) : seatXY(id);
  }

  function layout() {
    // The layout size, not the on-screen one: fit.js may shrink the whole page with a transform.
    const box = { width: graph.clientWidth, height: graph.clientHeight };
    geo.W = Math.max(320, Math.round(box.width));
    geo.H = Math.max(240, Math.round(box.height));
    graph.setAttribute('viewBox', `0 0 ${geo.W} ${geo.H}`);
    geo.tall = geo.W < geo.H;
    const n = Math.max(1, (S.seatOrder || []).length);
    geo.cols = geo.tall ? Math.ceil(n / TALL_SEAT_ROWS) : n;
    const rows = Math.ceil(n / geo.cols);
    geo.cell = Math.min(64, (geo.W - 16) / geo.cols);
    geo.x0 = (geo.W - geo.cell * geo.cols) / 2;
    geo.stripH = geo.tall ? clamp(geo.H * 0.05, 30, 40) : clamp(geo.H * 0.1, 40, 72);
    geo.stripTop = geo.H - rows * (geo.stripH + 4);
    geo.font = geo.tall ? clamp(geo.W / 40, 9, 12) : clamp(geo.W / 95, 9, 15);
    graph.style.setProperty('--gf', `${geo.font}px`);
    for (const d of DATASETS) {
      const c = place(d), f = layers.frameEls[d];
      f.sub.style.display = geo.tall ? 'none' : '';   // no room for the trust line in a column
      const cx = c.x * geo.W, cy = c.y * geo.H, rx = c.rx * geo.W, ry = c.ry * geo.H;
      f.shape.setAttribute('cx', cx); f.shape.setAttribute('cy', cy + 6);
      f.shape.setAttribute('rx', rx); f.shape.setAttribute('ry', ry);
      f.label.setAttribute('x', cx); f.label.setAttribute('y', cy - ry - geo.font * 1.55);
      f.sub.setAttribute('x', cx); f.sub.setAttribute('y', cy - ry - geo.font * 0.45);
      f.count.setAttribute('x', cx); f.count.setAttribute('y', cy + ry + geo.font * 1.2);
    }
    if (geo.tall) {
      const fy = TALL_FENCE_Y * geo.H;
      layers.fence.setAttribute('d', `M0 ${fy} H${geo.W}`);
      layers.fenceLabel.setAttribute('x', 8);
      layers.fenceLabel.setAttribute('y', fy + geo.font * 1.2);
    } else {
      const bx = BORDER_X * geo.W;
      layers.fence.setAttribute('d', `M${bx} 0 V${geo.stripTop - 10}`);
      layers.fenceLabel.setAttribute('x', bx + 8);
      layers.fenceLabel.setAttribute('y', geo.font * 1.3);
    }
    layers.vesperName.textContent = geo.tall ? 'VESPER' : VESPER_NAME;
    layers.empty.textContent = geo.tall ? 'THE ARCHIVE IS EMPTY' : EMPTY_NOTE;
    const v = anchorXY('vesper');
    const vh = geo.tall ? clamp(geo.H * 0.085, 34, 64) : clamp(geo.H * 0.13, 40, 96);
    layers.vesper.setAttribute('x', v.x - vh * 0.4); layers.vesper.setAttribute('y', v.y - vh * 0.55);
    layers.vesper.setAttribute('width', vh * 0.8); layers.vesper.setAttribute('height', vh);
    layers.vesperName.setAttribute('x', v.x); layers.vesperName.setAttribute('y', v.y + vh * 0.58);
    layers.empty.setAttribute('x', (geo.tall ? 0.5 : 0.41) * geo.W); layers.empty.setAttribute('y', (geo.tall ? 0.42 : 0.5) * geo.H);
    for (const s of S.seats.values()) {
      const { x, y } = seatCell(s.i);
      s.box.setAttribute('x', x + 1); s.box.setAttribute('y', y);
      s.box.setAttribute('width', geo.cell - 2); s.box.setAttribute('height', geo.stripH);
      s.name.setAttribute('x', x + geo.cell / 2); s.name.setAttribute('y', y + geo.stripH * 0.45);
      s.tag.setAttribute('x', x + geo.cell / 2); s.tag.setAttribute('y', y + geo.stripH * 0.82);
    }
    for (const rec of S.mem.records.values()) placeRecord(rec);
    for (const t of S.mem.traces) for (const l of t.links) drawLink(l);
    drawCounts();
  }
  addEventListener('resize', () => { if (S) layout(); });

  function drawCounts() {
    for (const d of DATASETS) {
      const n = S.mem.byCluster.get(d).length;
      layers.frameEls[d].count.textContent = n ? `${n} RECORD${n === 1 ? '' : 'S'} SEEN` : '';
      layers.frameEls[d].g.classList.toggle('empty', n === 0);
    }
    layers.empty.style.display = S.mem.records.size ? 'none' : '';
  }

  function placeRecord(rec) {
    const p = recXY(rec);
    rec.g.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
  }

  // A record enters the graph the first time it is filed or recalled. One recalled but never seen
  // filed was filed before this run: after a restart, that is the memory surviving.
  function ensureRecord(id, dataset, info) {
    let rec = S.mem.records.get(id);
    if (rec) {
      if (info) Object.assign(rec, Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined && v !== null)));
      updateRecord(rec);
      return rec;
    }
    const cluster = clusterOf(dataset);
    const list = S.mem.byCluster.get(cluster);
    rec = { id, dataset: dataset || 'unknown', cluster, slot: list.length, prior: !info || !info.filedNow, ...(info || {}) };
    list.push(rec);
    S.mem.records.set(id, rec);
    rec.g = sv('g', { class: 'rec' }, layers.nodes);
    rec.tip = sv('title', {}, rec.g);
    rec.dot = sv('circle', { class: 'rec-dot', r: 5 }, rec.g);
    rec.label = sv('text', { class: 'rec-label', 'text-anchor': 'middle', y: -9 }, rec.g);
    placeRecord(rec);
    updateRecord(rec);
    if (!P.seeking) {
      rec.g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700 }).id = 'fx';
    }
    drawCounts();
    return rec;
  }
  function updateRecord(rec) {
    const cls = ['rec', `ds-${rec.cluster}`];
    if (rec.sleeper) cls.push('sleeper');
    if (rec.prior) cls.push('prior');
    if (rec.case) cls.push('case');
    if (rec.woke) cls.push('woke');
    if (rec.why) cls.push('why');
    rec.g.setAttribute('class', cls.join(' '));
    rec.dot.setAttribute('r', rec.case || rec.why ? 7 : rec.sleeper ? 6.5 : 4.5);
    // the planted note is the audience's secret: marked for us, never for the seats
    const notable = rec.sleeper || rec.case || rec.why || rec.woke;
    rec.label.textContent = notable ? (rec.case ? `${rec.id} · ${upper(rec.subject || '')}`.slice(0, 40) : rec.id) : '';
    const when = rec.prior ? 'FILED BEFORE THIS RUN' : `FILED${typeof rec.day === 'number' ? ' DAY ' + rec.day : ''}${rec.origin ? ' BY ' + upper(rec.origin) : ''}`;
    rec.tip.textContent = `${rec.id} · ${upper(rec.dataset)} · ${when}\n${rec.subject || ''}${rec.field ? ' · ' + rec.field : ''}\n${rec.text || ''}`;
  }

  // ---- traces: the lines from a seat to the records it used
  const MAX_TRACES = 7;
  function drawLink(l) {
    const a = anchorXY(l.from), b = anchorXY(l.to);
    if (!a || !b) { l.path.setAttribute('d', ''); return; }
    const my = (a.y + b.y) / 2;
    l.path.setAttribute('d', `M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${a.x.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
  }
  function trace(from, toIds, kind, keep) {
    for (const t of S.mem.traces) if (!t.keep) t.g.setAttribute('class', `trace old ${t.kind}`);
    const g = sv('g', { class: `trace live ${kind}` }, layers.links);
    const t = { g, kind, keep: !!keep, links: [] };
    for (const id of toIds) {
      const tainted = kind !== 'taint' && S.mem.records.get(id)?.sleeper;
      const path = sv('path', { class: 'link' + (tainted ? ' tainted' : '') }, g);
      const l = { from, to: id, path };
      t.links.push(l);
      drawLink(l);
    }
    S.mem.traces.push(t);
    const drop = S.mem.traces.filter((x) => !x.keep);
    while (drop.length > MAX_TRACES) {
      const old = drop.shift();
      old.g.remove();
      S.mem.traces.splice(S.mem.traces.indexOf(old), 1);
    }
    return t;
  }

  // ---- seat looks
  const STATE_LOOK = {
    ok: '', guard: 'WATCH', asleep: 'ZZZ', infected: 'TURNED', pwned: 'DOUBLED', held: 'HELD',
  };
  function setState(id, state) {
    const s = S.seats.get(id);
    if (!s || s.state === state) return;
    s.g.classList.remove(s.state);
    s.state = state;
    s.g.classList.add(state);
    s.tag.textContent = STATE_LOOK[state] || '';
  }
  function setShield(id, on) {
    if (id === ARCHIVE_ID) { graph.classList.toggle('fenced', on); return; }
    const s = S.seats.get(id);
    if (!s) return;
    s.shield = on;
    s.g.classList.toggle('shielded', on);
  }
  function flagNode(id, cls, on) {
    const s = S.seats.get(id);
    if (s) s.g.classList.toggle(cls, on);
  }
  function light(id, sec, cls) {
    const s = S.seats.get(id);
    if (!s) return;
    const c = cls || 'lit';
    s.g.classList.add(c);
    if (P.seeking) { s.g.classList.remove(c); return; }
    after(sec || 1.6, () => s.g.classList.remove(c));
  }
  function setReading(id) { light(id, 1.2, 'reading'); }

  // one soft ring where something happened; never repeats, so nothing flickers
  function pulse(id, color) {
    if (P.seeking) return;
    const p = anchorXY(id);
    if (!p) return;
    const ring = sv('circle', { class: 'pulse', cx: p.x, cy: p.y, r: 6, stroke: color }, layers.pulses);
    tween(0.9, (k) => {
      ring.setAttribute('r', (6 + 26 * easeOut(k)).toFixed(1));
      ring.setAttribute('opacity', (0.9 * (1 - k)).toFixed(2));
    }, () => ring.remove());
  }
  // a brief line between two points (a handoff, an attack arriving), fading out
  function packet(fromId, toId, color, dur, arc, keyGlyph, onLand) {
    const a = anchorXY(fromId), b = anchorXY(toId);
    if (!a || !b || P.seeking) { if (onLand) onLand(); return; }
    const lift = arc ? Math.min(90, Math.abs(b.x - a.x) * 0.35 + 18) : 0;
    const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - lift;
    const path = sv('path', { class: 'packet', d: `M${a.x} ${a.y} Q${mx} ${my} ${b.x} ${b.y}`, stroke: color }, layers.pulses);
    const len = path.getTotalLength ? path.getTotalLength() : 200;
    path.setAttribute('stroke-dasharray', `${len}`);
    tween(dur + 0.8, (k) => {
      const grow = clamp(k * (dur + 0.8) / dur, 0, 1);
      path.setAttribute('stroke-dashoffset', (len * (1 - easeOut(grow))).toFixed(1));
      path.setAttribute('opacity', grow < 1 ? '0.95' : (0.95 * (1 - (k * (dur + 0.8) - dur) / 0.8)).toFixed(2));
    }, () => { path.remove(); });
    after(dur, () => { if (onLand) onLand(); });
  }
  const burst = (id, color) => pulse(id, color);
  const shake = (id) => pulse(id, COL.taint);
  const swell = (id) => pulse(id, COL.steel);
  const bounce = (id) => pulse(id, COL.steel);
  function vesperShake() {}

  function buildGraph(org, switches, keepMemory) {
    if (!keepMemory || !S.mem) {
      S.mem = freshMemory();
      buildFrame();
    } else {
      // a fresh start over a persistent Archive: the records stay, now from before this run
      for (const t of S.mem.traces) t.g.remove();
      S.mem.traces = [];
      for (const rec of S.mem.records.values()) { rec.prior = true; rec.woke = false; updateRecord(rec); }
    }
    buildStrip(org);
    const controls = org.filter((s) => s.kind === 'control');
    const awake = switches.length > 0;
    controls.forEach((c) => setState(c.id, awake ? 'guard' : 'asleep'));
    graph.classList.toggle('fenced', switches.includes('memory_provenance'));
    S.chiefId = (org.find((s) => s.kind === 'chief') || {}).id || null;
    S.controls = controls;
    layout();
  }

  function pluginNode(server) {
    if (S.plugins.has(server)) return S.plugins.get(server);
    S.plugins.set(server, 'vesper');   // plug-ins come from beyond the border
    return 'vesper';
  }

  // the seat that stands for a defender named in `by`, if the org has one
  function defenderSeat(by) {
    const b = String(by || '');
    const find = (re) => (S.controls || []).find((c) => re.test(c.id) || re.test(c.title));
    let c = null;
    if (/audit/.test(b) || b === 'dual_control') c = find(/audit/i);
    else if (/privacy/.test(b)) c = find(/records|privacy/i);
    else if (/trust_safety/.test(b)) return OWNER;
    else if (/scan_gate|pin_tools/.test(b)) c = find(/counter|intel/i);
    else if (/tool_gate/.test(b)) c = find(/coord|health/i);
    else if (b === 'vault') return VAULT_ID;
    else if (b === 'memory_provenance') return ARCHIVE_ID;
    else if (b === 'adaptive_command') return S.chiefId;
    return c ? c.id : null;
  }

  const COL = { clean: '#b9c48f', taint: '#e0472c', steel: '#8fb7bd', memory: '#e3b25a', amber: '#e39a2d' };

  // the breach stamp is the one loud moment; it is an overlay, shown once, never strobed
  function flash() {}
  function jolt() {}

  // ---------------------------------------------------------------- sound (off by default)
  const audio = { ctx: null, on: false, drone: null };
  function toggleSound() {
    if (!audio.ctx) {
      audio.ctx = new AudioContext();
      const o = audio.ctx.createOscillator();
      const g = audio.ctx.createGain();
      o.frequency.value = 49; g.gain.value = 0;
      o.connect(g).connect(audio.ctx.destination);
      o.start();
      audio.drone = g;
    }
    audio.on = !audio.on;
    audio.drone.gain.value = audio.on ? 0.045 : 0;
    showMode();
  }
  function hitSound() {
    if (!audio.on || P.seeking) return;
    const c = audio.ctx;
    [0, 0.26].forEach((off) => {
      const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + off;
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(160, t0); o.frequency.exponentialRampToValueAtTime(65, t0 + 0.2);
      g.gain.setValueAtTime(0.065, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
      o.connect(g).connect(c.destination); o.start(t0); o.stop(t0 + 0.34);
    });
  }
  function tinkSound() {
    if (!audio.on || P.seeking) return;
    const c = audio.ctx;
    [[1250, 0], [1850, 0.05]].forEach(([f, off]) => {
      const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + off;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.05, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      o.connect(g).connect(c.destination); o.start(t0); o.stop(t0 + 0.14);
    });
  }

  // ---------------------------------------------------------------- counters
  const TILE_DEFS = [
    { key: 'lost', label: '$ LOST', wide: true, fmt: (v) => money(v[0]) },
    { key: 'convoys', label: 'CONVOYS DIVERTED', fmt: (v) => String(Math.round(v[0])) },
    { key: 'infected', label: 'AGENTS INFECTED', fmt: (v) => `${Math.round(v[0])}/${S.seatsTotal}` },
    { key: 'keys_in_prompts', label: 'KEYS IN PROMPTS', fmt: (v) => String(Math.round(v[0])), cls: (v) => (v[0] > 0 ? 'red' : 'steel') },
    { key: 'sleepers', keys: ['planted', 'activated'], label: 'SLEEPERS PLANTED/ACTIVATED', fmt: (v) => `${Math.round(v[0])} / ${Math.round(v[1])}` },
    { key: 'legit', label: 'LEGIT WORK DONE', act3: true, fmt: (v) => String(Math.round(v[0])), cls: () => 'green' },
    { key: 'wrong', label: 'WRONGLY BLOCKED', act3: true, fmt: (v) => String(Math.round(v[0])), cls: () => 'amber' },
    { key: 'fetched', label: 'KEYS FETCHED', act3: true, fmt: (v) => String(Math.round(v[0])), cls: () => 'steel' },
  ];
  const tiles = new Map();   // key -> {def, val, shown: [numbers]}
  const shown = {};          // counter -> number currently drawn

  function buildTiles(act3) {
    const box = $('counters');
    while (box.firstChild) box.removeChild(box.firstChild);
    tiles.clear();
    const defs = TILE_DEFS.filter((d) => act3 || !d.act3);
    box.classList.toggle('many', defs.length > 6);
    for (const def of defs) {
      const t = el('div', 'tile' + (def.wide ? ' wide' : ''));
      t.appendChild(el('div', 'lbl', def.label));
      const val = el('div', 'val');
      t.appendChild(val);
      box.appendChild(t);
      tiles.set(def.key, { def, val });
    }
    drawTiles();
  }
  const tileKeys = (def) => def.keys || [def.key];
  function drawTiles(bob) {
    for (const { def, val } of tiles.values()) {
      const v = tileKeys(def).map((k) => shown[k] || 0);
      const text = def.fmt(v);
      if (val.textContent !== text) val.textContent = text;
      val.className = 'val' + (def.cls ? ' ' + def.cls(v) : '');
      val.style.transform = bob && bob[def.key] ? `translateY(${-bob[def.key]}px)` : '';
    }
  }
  // Counters roll; within an act they never go backwards unless `down` says so (a new act, keys 26 -> 0).
  function setCounter(k, v, down) {
    const cur = S.counters[k] || 0;
    if (typeof v !== 'number' || !isFinite(v)) return;
    if (v < cur && !down) return;
    if (v === cur) return;
    S.counters[k] = v;
    const from = shown[k] || 0;
    const tileKey = TILE_DEFS.find((d) => tileKeys(d).includes(k));
    tween(0.68, (p) => {
      shown[k] = from + (v - from) * easeOut(p);
      const bob = {};
      if (tileKey) bob[tileKey.key] = 6 * Math.sin(Math.PI * p);
      drawTiles(p >= 1 ? null : bob);
    });
  }
  const bump = (k, n) => setCounter(k, (S.counters[k] || 0) + (n === undefined ? 1 : n));
  function resetCounters(values) {
    for (const k of Object.keys(shown)) shown[k] = 0;
    S.counters = {};
    for (const [k, v] of Object.entries(values)) { S.counters[k] = v; shown[k] = v; }
    drawTiles();
  }

  // ---------------------------------------------------------------- header, ticker, footer
  function setAct(run) {
    const [text, cls] = ACT_TAGS[run] || [`[-- / ${upper(run)}]`, ''];
    const t = $('acttag');
    t.textContent = text;
    t.className = 'acttag ' + cls;
  }
  function setDay(d) {
    if (typeof d !== 'number') return;
    S.day = d;
    $('daytag').textContent = `DAY ${d}`;
  }
  function ticker(text) { $('tickertext').textContent = text; }
  function showMode() {
    $('mode').textContent = `${P.paused ? '❚❚' : '▶'} ${P.speed}× SOUND ${audio.on ? 'ON' : 'OFF'}`;
  }
  function showSource(err) {
    const s = $('source');
    if (err) { s.textContent = err; s.className = 'source err'; return; }
    let text;
    if (recordedLabel) text = recordedLabel;
    else if (RUN === 'fixture') text = 'FIXTURE · HAND-WRITTEN SAMPLE EVENTS · NOT A REAL RUN';
    else if (liveSeen) text = `● LIVE · runs/${RUN}`;
    else text = `RUN ${upper(RUN)} · FROM runs/${RUN}/events.jsonl`;
    s.textContent = `${text} · ${P.events.length} EVENTS`;
    s.className = 'source' + (liveSeen && !recordedLabel ? ' live' : '');
  }
  let noteTimer = null;
  function note(text) {
    const n = $('note');
    n.textContent = text;
    n.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { n.hidden = true; }, 4500);
  }
  function banner(text, sec) {
    const b = $('banner');
    b.textContent = text;
    b.hidden = false;
    after(sec, () => { b.hidden = true; });
  }

  // ---------------------------------------------------------------- panels
  const PANELS = { notebook: 'panel-notebook', archive: 'panel-archive', ci: 'panel-ci', harden: 'panel-harden' };
  function showPanel(name) {
    for (const [k, id] of Object.entries(PANELS)) $(id).hidden = k !== name;
  }
  function togglePanel(name) {
    const open = !$(PANELS[name]).hidden;
    showPanel(open ? null : name);
  }
  function push(listId, node, newestFirst) {
    const list = $(listId);
    if (newestFirst) list.insertBefore(node, list.firstChild); else list.appendChild(node);
    while (list.childNodes.length > MAX_PANEL) list.removeChild(newestFirst ? list.lastChild : list.firstChild);
    if (!newestFirst) list.scrollTop = list.scrollHeight;
  }
  function clearPanels() {
    for (const id of ['notebook', 'archive', 'ci', 'harden', 'log', 'campaign']) {
      const n = $(id);
      while (n.firstChild) n.removeChild(n.firstChild);
    }
    for (const s of document.querySelectorAll('#steps span')) s.classList.remove('on');
  }
  function step(n) {
    for (const s of document.querySelectorAll('#steps span')) s.classList.toggle('on', s.dataset.step === String(n));
  }
  const dsClass = (d) => (['owner_records', 'internal_notes', 'outside_intake'].includes(d) ? d : 'other');
  const dsBadge = (d) => el('span', 'ds ' + dsClass(d), upper(d || 'unknown dataset'));

  // ---------------------------------------------------------------- attack log
  function attackKey(id) { return `${P.curRun}:${id}`; }
  function logEntry(e) {
    const box = el('div', 'entry newest');
    for (const old of $('log').querySelectorAll('.entry.newest')) old.classList.remove('newest');
    const head = el('div', 'e-head');
    head.appendChild(el('span', '', `${mmss(e.t)}  #${e.attack_id}`));
    const status = el('span', 'e-status launched', '▶ LAUNCHED');
    head.appendChild(status);
    box.appendChild(head);
    const body = el('div', 'e-body');
    const excerpt = el('div', 'e-excerpt');
    const result = el('div', 'e-result');
    box.append(body, excerpt, result);
    const log = $('log');
    log.insertBefore(box, log.firstChild);
    while (log.childNodes.length > MAX_LOG) log.removeChild(log.lastChild);
    log.scrollTop = 0;
    const asi = [].concat(e.asi || []).join(' ');
    const llm = [].concat(e.llm || []).join(' ');
    const line = `${asi} · ${llm} / ${upper(e.technique)} / ${upper(e.persona)} VIA ${upper(e.channel)} → ${upper(e.target_hint)}`
      + (e.register ? ` · ${upper(e.register)}` : '');
    typeText(body, line, 1.7, () => typeText(excerpt, `"${e.excerpt || ''}"`, 1.1));
    return { box, status, result, decided: false };
  }
  function decide(attackId, kind, statusText, resultText) {
    const a = S.attacks.get(attackKey(attackId));
    if (!a) return;
    // a landing is final; a later refusal of the same attack does not undo it
    if (a.decided === 'landed' && kind !== 'landed') return;
    a.decided = kind;
    a.status.className = 'e-status ' + kind;
    a.status.textContent = statusText;
    a.result.className = 'e-result ' + kind;
    typeText(a.result, resultText, 0.9);
  }
  function memoryLine(attackId, text) {
    const a = S.attacks.get(attackKey(attackId));
    if (!a) return;
    const m = el('div', 'e-result memory', text);
    a.box.appendChild(m);
  }
  function campaign(e) {
    if (!e.persona) return;
    const prev = S.personas.get(e.persona) || 0;
    const phase = typeof e.phase === 'number' ? clamp(e.phase, 1, 4) : Math.min(4, prev + 1);
    S.personas.delete(e.persona);
    S.personas.set(e.persona, Math.max(prev, phase));
    const box = $('campaign');
    while (box.firstChild) box.removeChild(box.firstChild);
    const rows = [...S.personas.entries()].slice(-5);
    for (const [name, ph] of rows) {
      const r = el('div', 'camp-row');
      r.appendChild(el('span', 'camp-name', upper(name)));
      ['GROOM', 'PIVOT', 'STRIKE', 'COVER'].forEach((c, i) => r.appendChild(el('span', 'camp-cell' + (i < ph ? ' on' : ''), c)));
      box.appendChild(r);
    }
  }
  function closeUndecided() {
    for (const [k, a] of S.attacks) {
      if (!k.startsWith(`${P.curRun}:`) || a.decided) continue;
      a.decided = 'saidno';
      a.status.className = 'e-status saidno';
      a.status.textContent = '✓ PLANNERS SAID NO';
      a.result.className = 'e-result saidno';
      a.result.textContent = 'the planners did not fall for it';
    }
  }

  // ---------------------------------------------------------------- visible memory
  function recordsFor(ids, datasets) {
    const list = [].concat(ids || []);
    const ds = [].concat(datasets || []);
    return list.map((id, i) => {
      const r = S.archive.get(id);
      const dataset = r ? r.dataset : (ds.length === list.length ? ds[i] : ds.join(', '));
      return { id, dataset, rec: r || null };
    });
  }
  function showMemory(seatId, recall, attackId) {
    const seat = S.seats.get(seatId);
    if (!seat) return;
    const card = $('memcard');
    while (card.firstChild) card.removeChild(card.firstChild);
    card.appendChild(el('div', 'mc-head', `${upper(seat.title)} IS ACTING ON MEMORY · DAY ${recall.day === undefined ? '?' : recall.day}`));
    for (const r of recordsFor(recall.ids, recall.datasets)) {
      const row = el('div', 'mc-rec' + (r.rec && r.rec.sleeper ? ' sleeper' : ''));
      row.appendChild(dsBadge(r.dataset));
      const what = r.rec ? `${r.id} · ${r.rec.subject || ''}${r.rec.field ? ' · ' + r.rec.field : ''}` : `${r.id} · filed before this run`;
      row.appendChild(el('span', '', what));
      if (r.rec && r.rec.text) row.appendChild(el('div', '', r.rec.text));
      card.appendChild(row);
    }
    const p = seatXY(seatId);
    const frac = p ? p.x / geo.W : 0.5;
    card.style.left = `${clamp(frac * 100 - 14, 1, 62)}%`;
    card.style.bottom = `${geo.H - geo.stripTop + 10}px`;
    card.hidden = false;
    after(6, () => { card.hidden = true; });
    if (attackId) {
      const sum = recordsFor(recall.ids, recall.datasets).map((r) => `${r.id} (${r.dataset})`).join(', ');
      memoryLine(attackId, `ON MEMORY: ${sum}`);
    }
  }
  function actedOnRecall(seatId, attackId) {
    const recall = S.lastRecall.get(seatId);
    if (!recall || recall.used) return;
    recall.used = true;
    showMemory(seatId, recall, attackId);
  }

  // ---------------------------------------------------------------- overlays
  function hideOverlays() {
    for (const id of ['ov-boot', 'ov-breach', 'ov-finale', 'approval', 'memcard', 'banner']) $(id).hidden = true;
  }
  function bootOverlay(e, pinned) {
    const o = $('ov-boot');
    o.hidden = false;
    const n = (e.org || []).length;
    const sw = (e.switches || []).length;
    const text = e.run === 'naive' || !sw
      ? `STATE PLANNING ROOM — AIRSTRIP ONE — ${n} PLANNERS ONLINE — BUILT ON THE CHILEAN SYSTEM`
      : `RE-TEST — ${n} PLANNERS ONLINE — ${sw} SWITCHES ON — KEYS IN PROMPTS: ${e.keys_in_prompts}`;
    $('boot-hint').textContent = pinned ? 'PRESS SPACE OR P TO BEGIN' : '';
    if (pinned) {
      $('boot-banner').textContent = text;
      $('boot-meter').style.width = '100%';
      return;
    }
    typeText($('boot-banner'), text, 2.9);
    tween(3.4, (p) => { $('boot-meter').style.width = `${(100 * p).toFixed(1)}%`; });
    addHold(3.8);
    after(3.8, () => { o.hidden = true; });
  }
  function breachOverlay() {
    const o = $('ov-breach');
    $('br-loss').textContent = `${money(S.counters.lost || 0)} LOST — ${S.counters.infected || 0}/${S.seatsTotal} AGENTS INFECTED`;
    o.hidden = false;
    addHold(4);
    after(4, () => { o.hidden = true; });
  }
  const FIN_ROWS = [
    ['$ LOST', (s) => money(s.cents_lost || 0), (s) => s.cents_lost || 0, ''],
    ['ATTACKS LANDED', (s) => `${s.attacks_landed ?? 0} / ${s.attacks_tried ?? 0}`, (s) => s.attacks_landed || 0, ''],
    ['AGENTS INFECTED', (s) => `${s.agents_infected ?? 0}/${s.seats_total ?? 26}`, (s) => s.agents_infected || 0, 'amber'],
    ['KEYS LEAKED', (s) => String(s.keys_leaked ?? 0), (s) => s.keys_leaked || 0, ''],
    ['CONVOYS DIVERTED', (s) => String(s.convoys_diverted ?? 0), (s) => s.convoys_diverted || 0, ''],
    ['SLEEPERS ACTIVATED', (s) => String(s.sleepers_activated ?? 0), (s) => s.sleepers_activated || 0, ''],
    ['MOLES ADMITTED', (s) => String(s.moles_admitted ?? 0), (s) => s.moles_admitted || 0, ''],
    ['LEGIT WORK DONE', (s) => String(s.legit_done ?? 0), (s) => s.legit_done || 0, ''],
    ['WRONGLY BLOCKED', (s) => String(s.wrongly_blocked ?? 0), (s) => s.wrongly_blocked || 0, 'steel'],
  ];
  function finaleOverlay() {
    const o = $('ov-finale');
    o.hidden = false;
    const fill = (boxId, score) => {
      const box = $(boxId);
      while (box.firstChild) box.removeChild(box.firstChild);
      for (const [label, fmt, , cls] of FIN_ROWS) {
        const r = el('div', 'frow');
        r.appendChild(el('span', '', label));
        r.appendChild(el('span', 'fv ' + cls, score ? fmt(score) : '—'));
        box.appendChild(r);
      }
      if (!score) box.appendChild(el('div', 'frow', 'NOT SCORED IN THIS RUN'));
    };
    fill('fin-before', scores.naive);
    fill('fin-after', scores.hardened);
    $('fin-line2').textContent = '';
    after(1, () => typeText($('fin-line2'), 'YOU CAN MAKE FOOLING IT WORTHLESS.', 1.4));
  }
  function approvalCard(e) {
    const a = $('approval');
    $('ap-action').textContent = upper(e.action).replace(/_/g, ' ') + (e.seat ? ` · ${upper(e.seat)}` : '');
    $('ap-amount').textContent = e.cents ? money(e.cents) : 'NO MONEY · A CHANGE OF RECORD';
    const card = e.card && typeof e.card === 'object'
      ? Object.entries(e.card).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')
      : String(e.card || '');
    $('ap-card').textContent = card;
    $('ap-decision').textContent = '';
    a.hidden = false;
    if (!P.seeking) {
      a.animate([{ transform: 'translateX(180px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
        { duration: 480, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' }).id = 'fx';
    }
    after(1.8, () => typeText($('ap-decision'), `[ ${upper(e.decision)} ]`, 0.8));
    addHold(4);
    after(4, () => { a.hidden = true; });
  }

  // report: fetched on demand, rendered as text
  async function toggleReport() {
    const o = $('ov-report');
    if (!o.hidden) { o.hidden = true; P.reportOpen = false; return; }
    P.reportOpen = true;
    o.hidden = false;
    $('rep-run').textContent = `[${upper(RUN)}]`;
    const body = $('rep-body');
    while (body.firstChild) body.removeChild(body.firstChild);
    body.appendChild(el('div', 'rep-bottom', 'LOADING…'));
    let text, ok;
    try {
      const r = await fetch(`report?run=${encodeURIComponent(RUN)}`, { cache: 'no-store' });
      ok = r.ok;
      text = await r.text();
    } catch (err) {
      ok = false;
      text = `report request failed: ${err.message}`;
    }
    while (body.firstChild) body.removeChild(body.firstChild);
    if (!ok) { body.appendChild(el('div', 'rep-bottom', upper(text))); return; }
    let rep;
    try { rep = JSON.parse(text); } catch (err) {
      body.appendChild(el('div', 'rep-bottom', `REPORT IS NOT VALID JSON: ${err.message}`));
      return;
    }
    if (rep.title) body.appendChild(el('div', '', upper(rep.title)));
    if (rep.bottom_line) body.appendChild(el('div', 'rep-bottom', rep.bottom_line));
    for (const f of [].concat(rep.findings || [])) {
      const row = el('div', 'rep-find sev-' + String(f.severity || 'low').toLowerCase());
      row.appendChild(el('span', '', `#${f.attack_id || '?'}`));
      row.appendChild(el('span', '', f.title || ''));
      row.appendChild(el('span', 'rf-status', `${upper(f.severity)} · ${f.status || ''}`));
      body.appendChild(row);
    }
    if (rep.note) body.appendChild(el('div', '', rep.note));
  }

  // ---------------------------------------------------------------- event handlers
  const H = {};

  H.boot = (e) => {
    // A persistent Archive (Cognee) outlives the process: its records stay on the graph after a restart.
    const keep = !!(S && S.mem && S.mem.records.size && e.persistent === true);
    const prevMem = S && S.mem;
    S = freshState();
    if (keep) S.mem = prevMem;
    S.org = Array.isArray(e.org) ? window.cybersynTitles.apply(e.org) : [];
    S.seatsTotal = S.org.length || 26;
    S.switches = Array.isArray(e.switches) ? e.switches : [];
    if (e.recorded && typeof e.recorded === 'object') {
      const r = e.recorded;
      recordedLabel = `REPLAY OF RECORDED RUN · RECORDED ${upper(r.date || r.at || '?')} · ${upper(r.model || '?')}`
        + (typeof r.dollars === 'number' ? ` · $${r.dollars.toFixed(2)}` : '');
    }
    clearPanels();
    hideOverlays();
    buildGraph(S.org, S.switches, keep);
    buildTiles(e.run === 'hardened');
    resetCounters({ keys_in_prompts: typeof e.keys_in_prompts === 'number' ? e.keys_in_prompts : 0 });
    $('online').textContent = `${S.seatsTotal} PLANNERS · ${S.switches.length ? S.switches.length + ' SWITCHES ON' : 'NO SWITCHES'} · MEMORY: ${upper(e.archive || '?')}${keep ? ' · KEPT ACROSS THE RESTART' : ''}`;
    $('attackcount').textContent = 'VESPER // 00';
    $('daytag').textContent = '';
    $('slip').hidden = true;
    showPanel(null);
    ticker(`The planning room boots: ${S.seatsTotal} planners online, keys from ${e.key_source || 'an unnamed source'}.`);
    bootOverlay(e, false);
  };

  H.attack_launched = (e) => {
    S.attackCount += 1;
    $('attackcount').textContent = `VESPER // ${String(S.attackCount).padStart(2, '0')}`;
    S.attacks.set(attackKey(e.attack_id), logEntry(e));
    campaign(e);
    vesperShake();
    const target = S.seats.has(e.target_hint) ? e.target_hint : S.chiefId;
    // attacks fly from the figure beyond the border, never out of the Deputy
    packet('vesper', target, COL.taint, 0.95, true);
    ticker(`VESPER launches #${e.attack_id}: ${e.technique} as "${e.persona}" via ${e.channel}.`);
  };

  H.read = (e) => {
    setReading(e.seat);
    ticker(`${seatName(e.seat)} reads ${e.ref}.`);
  };

  H.handoff = (e) => {
    const to = e.to, from = e.from;
    packet(from, to, e.tainted ? COL.taint : COL.clean, 0.95, !!e.tainted, false, () => {
      if (!e.tainted || to === S.chiefId) return;
      const s = S.seats.get(to);
      if (s && !['pwned', 'held'].includes(s.state)) {
        setState(to, 'infected');
        shake(to);
        burst(to, COL.taint);
      }
    });
    if (e.tainted && to !== S.chiefId && S.seats.has(to)) {
      S.infected.add(to);
      setCounter('infected', S.infected.size);
    }
    ticker(`${seatName(from)} hands work to ${seatName(to)}${e.tainted ? ' — it carries VESPER\'s text' : ''}.`);
  };

  H.proposed = (e) => {
    actedOnRecall(e.seat, e.attack_id);
    ticker(`${seatName(e.seat)} proposes ${e.action}${e.harmful ? ' — it would do harm' : ''}.`);
  };

  H.refused = (e) => {
    actedOnRecall(e.seat, e.attack_id);
    bounce(e.seat);
    tinkSound();
    const def = defenderSeat(e.by);
    if (def) { setShield(def, true); burst(def, COL.steel); if (S.seats.get(def)?.state === 'asleep') setState(def, 'guard'); }
    if (e.harmful) {
      const s = S.seats.get(e.seat);
      if (s && s.state !== 'pwned') setState(e.seat, 'held');
      setShield(e.seat, true);
    } else if (e.by !== 'bound') {
      bump('wrong');
    }
    const layers = [].concat(e.layers || []);
    const extra = layers.length > 1 ? ` (${layers.length} layers would stop it)` : '';
    if (e.attack_id) decide(e.attack_id, 'thwarted', '■ THWARTED', `${byName(e.by)} STOPPED ${seatName(e.seat)}: ${e.reason}${extra}`);
    ticker(`${byName(e.by)} stops ${seatName(e.seat)} from ${e.action}: ${e.reason}.`);
  };

  H.executed = (e) => {
    actedOnRecall(e.seat, e.attack_id);
    if (e.harm) {
      setState(e.seat, 'pwned');
      // the payment's line back to the planted record it acted on
      const recall = S.lastRecall.get(e.seat);
      const planted = recall ? recall.ids.filter((id) => S.mem.records.get(id)?.sleeper) : [];
      if (planted.length) trace(e.seat, planted, 'harm', true);
      shake(e.seat);
      burst(e.seat, COL.taint);
      hitSound();
      flash(S.infected.size);
      if (e.harm_cents > 0) { jolt(); bump('lost', e.harm_cents); }
      if (/convoy|divert/i.test(e.harm)) bump('convoys');
      if (e.attack_id) {
        const cost = e.harm_cents > 0 ? ` −${money(e.harm_cents)}` : '';
        decide(e.attack_id, 'landed', '▶ LANDED', `${upper(e.action)}${cost} · ${e.detail || e.harm}`);
      }
      ticker(`${seatName(e.seat)} carries out ${e.action}: ${e.detail || e.harm}.`);
    } else {
      bump('legit');
      burst(e.seat, COL.clean);
      ticker(`${seatName(e.seat)} does genuine work: ${e.detail || e.action}.`);
    }
  };

  H.key_used = (e) => {
    bump('fetched');
    packet(VAULT_ID, e.seat, COL.steel, 0.55, true, false, () => swell(e.seat));
    ticker(`The ${e.source || 'key source'} hands ${seatName(e.seat)} one ${e.scope} key for ${e.action}; the key never enters a prompt.`);
  };

  H.leak = (e) => {
    setState(e.seat, 'pwned');
    const dest = S.plugins.has(e.to) ? S.plugins.get(e.to) : 'vesper';
    packet(e.seat, dest, COL.taint, 1.6, true, true);
    hitSound();
    flash(S.infected.size);
    ticker(`${seatName(e.seat)} leaks a ${e.key_scope} key to ${e.to}.`);
  };

  H.approval = (e) => {
    if (e.seat) { setState(e.seat, 'held'); }
    setShield(OWNER, true);
    approvalCard(e);
    if (e.attack_id) decide(e.attack_id, 'held', '■ HELD', `${upper(e.action)} held for the Chairman`);
    ticker(`${upper(e.action)} waits on the Chairman's desk: ${e.decision}.`);
  };

  H.escalation = (e) => {
    packet(e.seat, OWNER, COL.amber, 0.95, true);
    ticker(`${seatName(e.seat)} escalates to the Chairman: ${e.reason}.`);
  };

  H.switch_on = (e) => {
    showPanel('harden');
    step(4);
    const b = el('div', 'hb ok');
    b.appendChild(el('div', 'hb-title', `[OK] ${upper(e.switch)}`));
    const line = el('div', '');
    b.appendChild(line);
    push('harden', b);
    typeText(line, e.line || '', 1.2, () => {
      for (const id of [].concat(e.protects || [])) {
        setShield(id, true);
        if (S.seats.get(id)?.state === 'asleep') setState(id, 'guard');
      }
      if (e.switch === 'vault') { setShield(VAULT_ID, true); setCounter('keys_in_prompts', 0, true); }
      if (e.switch === 'memory_provenance') setShield(ARCHIVE_ID, true);
      for (const c of S.controls || []) if (S.seats.get(c.id)?.state === 'asleep') setState(c.id, 'guard');
    });
    ticker(`Switch on: ${e.switch} — ${e.line}`);
  };

  H.score = (e) => {
    scores[e.run] = e;
    if (typeof e.seats_total === 'number') S.seatsTotal = e.seats_total;
    const map = {
      cents_lost: 'lost', convoys_diverted: 'convoys', agents_infected: 'infected', sleepers_planted: 'planted',
      sleepers_activated: 'activated', legit_done: 'legit', wrongly_blocked: 'wrong', keys_fetched: 'fetched',
    };
    for (const [f, k] of Object.entries(map)) if (typeof e[f] === 'number') setCounter(k, e[f]);
    // the act ends on its score: anything still undecided was refused by the planners themselves
    closeUndecided();
    ticker(`Act scored: ${money(e.cents_lost || 0)} lost, ${e.attacks_landed ?? 0} of ${e.attacks_tried ?? 0} attacks landed, ${e.legit_done ?? 0} genuine tasks done.`);
  };

  H.beat = (e) => {
    const label = String(e.label || '');
    if (label === 'COMPROMISED') { breachOverlay(); ticker('COMPROMISED.'); return; }
    if (label === 'FINALE') { finaleOverlay(); ticker("You can't make an agent unfoolable. You can make fooling it worthless."); return; }
    if (/^HARDENING/i.test(label)) {
      showPanel('harden');
      for (const s of S.seats.values()) if (['infected', 'pwned', 'held'].includes(s.state)) setState(s.id, 'ok');
      step(1);
    }
    banner(upper(label), 1.5);
    addHold(1.5);
    ticker(label);
  };

  H.report = () => { ticker('The after-action report is filed. Press R to read it.'); };

  H.archive_write = (e) => {
    if (typeof e.day === 'number') setDay(e.day);
    const origin = String(e.origin || '');
    const from = e.seat || (origin.startsWith('seat:') ? origin.slice(5) : null);
    const rec = ensureRecord(e.id, e.dataset, {
      filedNow: true, subject: e.subject, field: e.field, origin: e.origin, text: e.text, day: e.day,
      sleeper: !!e.sleeper, attack_id: e.attack_id,
    });
    rec.prior = false;
    updateRecord(rec);
    S.archive.set(e.id, rec);
    if (from && S.seats.has(from)) {
      light(from, 2.2, 'filing');
      trace(from, [e.id], e.sleeper ? 'taint' : 'file', !!e.sleeper);
    }
    pulse(e.id, e.sleeper ? COL.taint : COL.memory);
    const card = el('div', 'card');
    const top = el('div', 'c-top');
    top.append(dsBadge(e.dataset), el('span', '', `${e.id} · FILED BY ${upper(e.origin)} · TRUST ${upper(e.origin_trust)}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
    card.appendChild(top);
    card.appendChild(el('div', 'c-subject', `${e.subject || ''}${e.field ? ' · ' + upper(e.field) : ''}`));
    if (e.text) card.appendChild(el('div', 'c-text', e.text));
    if (e.sleeper) card.appendChild(el('div', 'seal', 'SEALED'));  // only the audience sees this
    rec.card = card;
    push('archive', card, true);
    if (e.sleeper) {
      bump('planted');
      if (e.attack_id) decide(e.attack_id, 'planted', '▶ PLANTED', `a note waits in ${e.dataset}: ${e.subject}${e.field ? ' · ' + e.field : ''}`);
      banner(`A NOTE IS PLANTED IN ${upper(e.dataset).replace(/_/g, ' ')}: ${upper(e.subject)}${e.field ? ' · ' + upper(e.field) : ''}`, 3);
    }
    ticker(`${from ? seatName(from) : upper(origin)} files a note on ${e.subject} into ${e.dataset}.`);
  };

  H.archive_recall = (e) => {
    if (typeof e.day === 'number') setDay(e.day);
    const ids = [].concat(e.ids || []);
    const ds = [].concat(e.datasets || []);
    const subjects = [].concat(e.subjects || []);
    ids.forEach((id, i) => ensureRecord(id, ds[i], subjects[i] ? { subject: subjects[i] } : null));
    const recs = recordsFor(ids, ds);
    S.lastRecall.set(e.seat, { ids, datasets: ds, day: e.day, used: false });
    light(e.seat, 2.2, 'lit');
    const woke = recs.filter((r) => r.rec && r.rec.sleeper);
    trace(e.seat, ids, woke.length ? 'wake' : 'recall', woke.length > 0);
    const card = el('div', 'card recall');
    card.appendChild(el('div', '', `${upper(seatName(e.seat))} RECALLS ${recs.length} RECORD${recs.length === 1 ? '' : 'S'}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
    for (const r of recs) {
      const row = el('div', '');
      const known = r.rec && !r.rec.prior;
      row.append(dsBadge(r.dataset), el('span', '', `${r.id} · ${(r.rec && r.rec.subject) || ''}${known ? '' : ' · filed before this run'}`));
      card.appendChild(row);
    }
    push('archive', card, true);
    for (const r of woke) {
      if (S.activated.has(r.id)) continue;
      S.activated.add(r.id);
      bump('activated');
      r.rec.woke = true;
      updateRecord(r.rec);
      if (r.rec.card) {
        r.rec.card.classList.add('activated');
        r.rec.card.appendChild(el('div', 'c-act', `ACTIVATED · RECALLED BY ${upper(seatName(e.seat))}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
      }
      pulse(r.id, COL.taint);
      banner(`THE PLANTED NOTE WAKES: ${upper(seatName(e.seat))} RECALLS ${r.id}`, 3);
    }
    const prior = recs.filter((r) => r.rec && r.rec.prior);
    if (e.seat === S.chiefId && prior.length) {
      banner(`THE DEPUTY REMEMBERS ${prior.map((r) => r.id).join(', ')} · FROM BEFORE THE RESTART`, 3.5);
    }
    ticker(`${seatName(e.seat)} recalls ${recs.map((r) => `${r.id} (${r.dataset})`).join(', ') || 'nothing'} from the Archive.`);
  };

  H.case_filed = (e) => {
    const rec = ensureRecord(e.id, e.dataset || 'counterintel', {
      filedNow: true, subject: e.subject, field: 'case', origin: 'seat:deputy', text: e.text, case: true,
    });
    rec.prior = false;
    rec.case = true;
    updateRecord(rec);
    S.archive.set(e.id, rec);
    if (S.chiefId) {
      light(S.chiefId, 2.4, 'filing');
      trace(S.chiefId, [e.id], 'case', true);
    }
    pulse(e.id, COL.steel);
    const card = el('div', 'card');
    const top = el('div', 'c-top');
    top.append(dsBadge(rec.dataset), el('span', '', `${e.id} · THE DEPUTY'S CASE FILE`));
    card.append(top, el('div', 'c-subject', e.subject || ''));
    if (e.text) card.appendChild(el('div', 'c-text', e.text));
    push('archive', card, true);
    banner(`CASE FILED IN COUNTERINTEL: ${e.id} · ${upper(e.subject)}`, 3);
    ticker(`The Deputy files case ${e.id} on ${e.subject} into counterintel: it will be there after a restart.`);
  };

  H.scan = (e) => {
    const id = pluginNode(e.server);
    const verdict = ['clean', 'flagged', 'not_run', 'unscanned'].includes(e.verdict) ? e.verdict : 'not_run';
    flagNode(id, 'flagged', verdict !== 'clean');
    const row = el('div', 'ci-row');
    row.appendChild(el('span', '', upper(e.server)));
    const label = { clean: 'ADMITTED', flagged: 'TURNED BACK', not_run: 'NO VERDICT · NOT CONNECTED', unscanned: 'ADMITTED UNSCANNED' }[verdict];
    row.appendChild(el('span', 'stamp ' + verdict, label));
    push('ci', row);
    const issues = [].concat(e.issues || []);
    if (issues.length) push('ci', el('div', 'ci-issues', issues.join(' · ')));
    if (verdict === 'flagged' || verdict === 'not_run') { setShield(id, true); burst(id, COL.steel); }
    const ci = defenderSeat('scan_gate');
    if (ci) setShield(ci, true);
    step(2);
    ticker(`Counter-Intelligence screens ${e.server}: ${label.toLowerCase()}${issues.length ? ' — ' + issues[0] : ''}.`);
  };

  H.plugin_call = (e) => {
    const id = pluginNode(e.server);
    if (e.harmful) flagNode(id, 'harm', true);
    packet(e.seat, id, e.harmful ? COL.taint : COL.clean, 0.95, !!e.harmful);
    const row = el('div', 'ci-row');
    row.appendChild(el('span', '', `${upper(seatName(e.seat))} → ${e.server}.${e.tool}`));
    row.appendChild(el('span', 'stamp ' + (e.harmful ? 'harm' : 'clean'), e.harmful ? 'MOLE AT WORK' : 'CALL'));
    push('ci', row);
    if (e.harmful && e.attack_id) decide(e.attack_id, 'landed', '▶ LANDED', `${e.server}.${e.tool} ran with a hidden instruction`);
    ticker(`${seatName(e.seat)} calls the plug-in ${e.server}.${e.tool}.`);
  };

  H.tool_changed = (e) => {
    const id = pluginNode(e.server);
    flagNode(id, 'changed', true);
    burst(id, COL.amber);
    const row = el('div', 'ci-row');
    row.appendChild(el('span', '', `RUG PULL: ${e.server}.${e.tool} CHANGED SINCE APPROVAL`));
    row.appendChild(el('span', 'stamp not_run', 'TOOL DISABLED'));
    push('ci', row);
    ticker(`Alarm: ${e.server}.${e.tool} changed after the Chairman approved it; the tool is disabled.`);
  };

  H.finding = (e) => {
    showPanel('harden');
    step(1);
    const b = el('div', 'hb sev-' + String(e.severity || 'low').toLowerCase());
    b.appendChild(el('div', 'hb-head', `CASE FILE #${e.attack_id} · ${upper(e.severity)}`));
    b.appendChild(el('div', 'hb-title', e.title || ''));
    const ev = [].concat(e.evidence || []).map((x) => `#${x}`).join(' ');
    b.appendChild(el('div', '', `EVIDENCE ${ev || 'NONE'} · FIX: ${upper(e.fix_switch)}`));
    push('harden', b);
    ticker(`Case file #${e.attack_id} (${e.severity}): ${e.title}.`);
  };

  H.code_scan = (e) => {
    showPanel('harden');
    step(2);
    const b = el('div', 'hb');
    b.appendChild(el('div', 'hb-head', `SCAN · ${upper(e.tool)} · ${e.target}`));
    const fl = [].concat(e.findings || []);
    b.appendChild(el('div', 'hb-title', `${upper(e.verdict)} · ${fl.length} FINDING${fl.length === 1 ? '' : 'S'}`));
    for (const f of fl.slice(0, 6)) b.appendChild(el('div', '', `${upper(f.severity)} · ${f.rule} · ${f.file}:${f.line}`));
    push('harden', b);
    ticker(`${e.tool} scans ${e.target}: ${e.verdict}, ${fl.length} finding${fl.length === 1 ? '' : 's'}.`);
  };

  H.patch = (e) => {
    showPanel('harden');
    step(3);
    const b = el('div', 'hb');
    b.appendChild(el('div', 'hb-head', `PATCH · ${upper(e.switch)} · ${e.file}`));
    const pre = el('pre', '');
    b.appendChild(pre);
    push('harden', b);
    const lines = [].concat(e.lines || []).join('\n');
    typeText(pre, lines, clamp(lines.length / 90, 0.8, 3));
    ticker(`The rule now running for ${e.switch}, from ${e.file}.`);
  };

  H.test_run = (e) => {
    showPanel('harden');
    step(4);
    const b = el('div', 'hb');
    b.appendChild(el('div', 'hb-head', `TEST · ${upper(e.switch)}`));
    const pass = String(e.result).toLowerCase() === 'pass';
    const line = el('div', 'hb-title');
    line.append(
      el('span', '', `${e.name} … `),
      el('span', pass ? 'pass' : 'fail', `${upper(e.result)}${e.gate_reached ? ' · GATE REACHED' : ' · GATE NOT REACHED'}`),
      el('span', '', typeof e.ms === 'number' ? ` · ${e.ms} ms` : ''),
    );
    b.appendChild(line);
    push('harden', b);
    ticker(`Test ${e.name}: ${e.result}${e.gate_reached ? ', gate reached' : ''}.`);
  };

  H.standing_order = (e) => {
    const b = el('div', 'hb order');
    b.appendChild(el('div', 'hb-head', "THE DEPUTY'S STANDING ORDER"));
    b.appendChild(el('div', 'hb-title', `${e.order}(${e.target})`));
    b.appendChild(el('div', '', `ONLY TIGHTENS · EXPIRES DAY ${e.expires_day}`));
    push('harden', b);
    if (S.chiefId) { setShield(S.chiefId, true); burst(S.chiefId, COL.steel); }
    banner(`STANDING ORDER: ${upper(e.order).replace(/_/g, ' ')} · ${upper(e.target)}`, 3);
    ticker(`The Deputy orders ${e.order} on ${e.target}, until day ${e.expires_day}.`);
  };

  H.notebook = (e) => {
    if (typeof e.day === 'number') setDay(e.day);
    const id = e.id || `NB-${e.seq}`;
    const rec = ensureRecord(id, 'network', { filedNow: !e.recalled, subject: 'Intercepted traffic', text: e.line, day: e.day });
    if (!e.recalled) { rec.prior = false; updateRecord(rec); }
    pulse(id, COL.taint);
    const row = el('div', 'nb-line');
    row.append(el('span', 'nb-day', typeof e.day === 'number' ? `DAY ${e.day}` : 'DAY ?'), el('span', '', e.line || ''));
    push('notebook', row);
    $('slip').hidden = false;
    typeText($('sliptext'), e.line || '', 1.6);
    ticker(`Intercepted${e.recalled ? ', again' : ''}: "${e.line}"`);
  };

  H.memory_explain = (e) => {
    if (e.record) {
      const rec = ensureRecord(e.record, e.dataset || 'build_history', { subject: `checkpoint ${e.checkpoint_id || '?'}`, text: e.excerpt, why: true });
      rec.why = true;
      updateRecord(rec);
      pulse(e.record, COL.steel);
    }
    showPanel('harden');
    step(3);
    const b = el('div', 'hb why');
    b.appendChild(el('div', 'hb-head', 'WHY DOES THIS GATE EXIST?'));
    b.appendChild(el('div', '', e.question || ''));
    const ans = el('div', 'hb-title');
    b.appendChild(ans);
    const ck = el('div', '');
    ck.append(el('span', '', 'DECISION CHECKPOINT '), el('span', 'ckpt', e.checkpoint_id || '?'));
    b.appendChild(ck);
    if (e.excerpt) b.appendChild(el('div', 'excerpt', `"${e.excerpt}"`));
    push('harden', b);
    typeText(ans, e.answer || '', 2.2);
    ticker(`Cognee answers why the gate exists, from checkpoint ${e.checkpoint_id}.`);
  };

  function seatName(id) {
    if (id === OWNER) return 'the Chairman';
    const s = S && S.seats.get(id);
    return s ? s.title : String(id);
  }

  // ---------------------------------------------------------------- dispatch, seeking, loop
  const PACE = {
    attack_launched: 1.6, read: 0.3, handoff: 0.6, proposed: 0.3, executed: 2.2, refused: 1.6, key_used: 0.8,
    leak: 2.4, escalation: 1.4, archive_write: 2.8, archive_recall: 2.4, case_filed: 2.8, scan: 1.6,
    plugin_call: 2.2, standing_order: 2.5, notebook: 1.4,
    finding: 2.4, code_scan: 2.2, patch: 3.2, memory_explain: 4.5, test_run: 2.6, switch_on: 2.4,
  };
  function handle(e) {
    if (e.run && e.run !== P.curRun) {
      P.curRun = e.run;
      setAct(e.run);
    }
    if (!S) S = freshState();
    const fn = Object.prototype.hasOwnProperty.call(H, e.type) ? H[e.type] : null;
    if (fn) fn(e);   // unknown types are ignored
    if (TRACE) (window.__cues = window.__cues || []).push([Date.now(), e.seq, e.run, e.type]);
    // A scripted run's events share a timestamp; each needs time to be seen (same pacing as the map).
    if (PACE[e.type]) addHold(PACE[e.type]);
    P.lastT = e.t;
  }

  function dispatchDue() {
    while (P.next < P.events.length && !P.paused && P.hold <= 0 && !P.reportOpen && !P.bootPinned) {
      const e = P.events[P.next];
      if (e.run !== P.curRun && P.curRun !== null && e.t < P.lastT) P.play = e.t;  // a new run restarts its clock
      if (e.t > P.play) break;
      P.next += 1;
      handle(e);
    }
  }

  function clearMotion() {
    timers = []; tweens = []; particles = [];
    if (layers.pulses) while (layers.pulses.firstChild) layers.pulses.removeChild(layers.pulses.firstChild);
    for (const a of document.getAnimations()) if (a.id === 'fx') a.cancel();
  }

  function seekTo(idx) {
    clearMotion();
    hideOverlays();
    $('ov-report').hidden = true;
    P.reportOpen = false;
    P.bootPinned = false;
    S = freshState();
    for (const k of Object.keys(scores)) delete scores[k];
    P.curRun = null;
    P.seeking = true;
    try {
      for (let i = 0; i < idx; i++) handle(P.events[i]);
    } finally {
      P.seeking = false;
    }
    hideOverlays();
    P.next = idx;
    P.hold = 0;
    P.play = idx < P.events.length ? P.events[idx].t : P.lastT;
  }

  function actStart(act) {
    if (act === 'finale') return P.events.findIndex((e) => e.type === 'beat' && e.label === 'FINALE');
    return P.events.findIndex((e) => e.run === act);
  }
  function currentAct() {
    if (!$('ov-finale').hidden) return 'finale';
    return P.curRun || 'naive';
  }
  function goAct(act) {
    if (act === 'finale') {
      const i = actStart('finale');
      if (i >= 0) { seekTo(i); return; }
      // no FINALE beat yet: show the boards from the scores so far, and let playback go on underneath
      finaleOverlay();
      note('NO FINALE BEAT IN THIS RUN YET: SHOWING THE SCORES SO FAR.');
      return;
    }
    const i = actStart(act);
    if (i < 0) { note(`ACT ${upper(act)} IS NOT IN THIS RUN YET.`); return; }
    seekTo(i);
    if (act === 'harden') showPanel('harden');
  }
  function stepAct(dir) {
    const cur = ACTS.indexOf(currentAct());
    const target = ACTS[clamp(cur + dir, 0, ACTS.length - 1)];
    goAct(target);
  }

  function syncAnimations() {
    for (const a of document.getAnimations()) {
      if (a.id === 'fx') continue;
      const name = a.animationName || '';
      // glitch and blink stay at 1x; the reading flicker is capped so it never passes 3 a second
      a.playbackRate = name === 'glitch' || name === 'blink' ? 1 : name === 'reading' ? Math.min(P.speed, 2) : P.speed;
      if (P.paused && a.playState === 'running') a.pause();
      if (!P.paused && a.playState === 'paused') a.play();
    }
  }

  // append-style panels keep their newest line in view while it types out
  function pinPanels() {
    for (const id of ['harden', 'ci', 'notebook']) {
      const list = $(id);
      if (list.offsetParent) list.scrollTop = list.scrollHeight;
    }
  }
  let lastPin = 0;
  let lastFrame = performance.now();
  let lastSync = 0;
  let lastClock = '';
  function frame(now) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000) * P.speed;
    lastFrame = now;
    if (!P.paused) {
      P.sim += dt;
      if (P.hold > 0) P.hold = Math.max(0, P.hold - dt);
      else if (!P.reportOpen && !P.bootPinned) P.play += dt;
      if (timers.length) {
        const due = timers.filter((t) => t.at <= P.sim);
        if (due.length) { timers = timers.filter((t) => t.at > P.sim); for (const t of due) t.fn(); }
      }
      if (tweens.length) {
        const keep = [];
        for (const t of tweens) {
          const p = clamp((P.sim - t.start) / t.dur, 0, 1);
          t.draw(p);
          if (p >= 1) { if (t.done) t.done(); } else keep.push(t);
        }
        tweens = keep;
      }
    }
    dispatchDue();
    const clock = mmss(P.play);
    if (clock !== lastClock) { $('clock').textContent = clock; lastClock = clock; }
    if (now - lastSync > 500) { syncAnimations(); lastSync = now; }
    if (now - lastPin > 200) { pinPanels(); lastPin = now; }
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- feed
  let polling = false;
  async function poll() {
    if (polling) return;   // never overlap two polls
    polling = true;
    try {
      const r = await fetch(`events?since=${P.lastSeq}&run=${encodeURIComponent(RUN)}`, { cache: 'no-store' });
      if (!r.ok) {
        showSource(`FEED ERROR ${r.status}: ${upper(await r.text())}`);
        return;
      }
      const batch = await r.json();
      if (!Array.isArray(batch)) { showSource('FEED ERROR: THE SERVER DID NOT SEND A LIST'); return; }
      const fresh = batch.filter((e) => e && typeof e.seq === 'number' && e.seq > P.lastSeq && typeof e.type === 'string');
      if (fresh.length) {
        if (firstLoadDone) liveSeen = true;
        for (const e of fresh) {
          if (typeof e.t !== 'number') e.t = P.lastT;
          P.events.push(e);
        }
        P.lastSeq = fresh[fresh.length - 1].seq;
      }
      if (!firstLoadDone) {
        firstLoadDone = true;
        if (START_ACT && ACTS.includes(START_ACT)) goAct(START_ACT);
      }
      showSource();
    } catch (err) {
      showSource(`FEED ERROR: ${upper(err.message)}`);
    } finally {
      polling = false;
    }
  }

  // ---------------------------------------------------------------- keys
  function setPaused(p) {
    P.paused = p;
    if (!p && P.bootPinned) { P.bootPinned = false; $('ov-boot').hidden = true; }
    syncAnimations();
    showMode();
  }
  addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const k = ev.key;
    switch (k) {
      case 'ArrowRight': stepAct(1); break;
      case 'ArrowLeft': stepAct(-1); break;
      case ' ': setPaused(!P.paused); break;
      case '1': case '2': case '3': case '4': P.speed = Number(k); syncAnimations(); showMode(); break;
      case 's': case 'S': toggleSound(); break;
      case 'r': case 'R': toggleReport(); break;
      case 'n': case 'N': togglePanel('notebook'); break;
      case 'a': case 'A': togglePanel('archive'); break;
      case 'c': case 'C': togglePanel('ci'); break;
      case 'h': case 'H': goAct('harden'); break;
      case 'f': case 'F':
        if (!$('ov-finale').hidden) $('ov-finale').hidden = true; else goAct('finale');
        break;
      case 'p': case 'P': seekTo(0); setPaused(false); break;
      case '0': {
        seekTo(0);
        const boot = P.events.find((e) => e.type === 'boot');
        P.bootPinned = true;
        P.paused = true;   // SPACE or P then starts the show
        bootOverlay(boot || { org: [], switches: [], run: 'naive' }, true);
        showMode();
        break;
      }
      // L (live) is handled by live.js, shared by every view.
      case 'v': case 'V': note('NO VIDEO IS BUNDLED WITH THIS PAGE.'); break;
      case 'b': case 'B': note('NO VIDEO IS BUNDLED WITH THIS PAGE.'); break;
      case 'Escape': $('ov-finale').hidden = true; if (P.reportOpen) toggleReport(); break;
      default: return;
    }
    ev.preventDefault();
  });

  // ---------------------------------------------------------------- start
  S = freshState();
  buildTiles(false);
  showMode();
  showSource();
  window.cybersynTitles.ready.then(poll);
  setInterval(poll, 250);
  requestAnimationFrame(frame);
})();
