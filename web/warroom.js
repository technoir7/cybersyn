/* CYBERSYN war room: plays a run's events on a map of the planning-room district.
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
      seats: new Map(),          // id -> {id, title, kind, b, x, y, g, body, tag, state}
      org: [], seatsTotal: 26, switches: [], chiefId: null, controls: [],
      infected: new Set(), counters: {}, attackCount: 0, seenRefs: new Set(), activated: new Set(),
      plugins: new Map(), day: null, mem: null, queue: new Map(), radio: 0, threat: { landed: 0, leaks: 0 },
    };
  }
  const scores = {};            // run -> last score (kept across seeks; rebuilt by replay)
  let liveSeen = false;
  let firstLoadDone = false;
  let recordedLabel = null;

  // ---------------------------------------------------------------- the district map
  // A top-down map of the planning-room district, drawn in one SVG (viewBox 1200 x 760). The
  // Archive is the central building, one filing cabinet per Cognee dataset; VESPER's notebook is
  // a cabinet beyond the fence. Every event moves something along the roads.
  const map = $('map');
  const W = 1200, MH = 760, AVENUE = 310, FENCE = 100;
  const OWNER = 'chairman';
  const VAULT_ID = '__vault';
  const ARCHIVE_ID = '__archive';
  const BUILDINGS = {
    petitions: { x: 128, y: 52, w: 232, h: 206, name: ['PETITIONS OFFICE'], door: 'S' },
    foreign_trade: { x: 378, y: 52, w: 196, h: 206, name: ['FOREIGN TRADE OFFICE'], door: 'S' },
    prices: { x: 592, y: 52, w: 190, h: 206, name: ['DIRECTORATE OF PRICES'], door: 'S' },
    broadcasting: { x: 800, y: 52, w: 210, h: 206, name: ['STATE BROADCASTING'], door: 'S', mast: true },
    chairman: { x: 1028, y: 52, w: 160, h: 206, name: ["CHAIRMAN'S OFFICE"], door: 'S' },
    state_bank: { x: 128, y: 372, w: 236, h: 196, name: ['STATE BANK'], door: 'N', vault: true },
    archive: { x: 384, y: 356, w: 444, h: 262, name: ['THE ARCHIVE · SHARED MEMORY (COGNEE)'], door: 'N' },
    industry: { x: 848, y: 372, w: 196, h: 196, name: ['BUREAU OF INDUSTRY', 'SUPPLY DEPOT'], door: 'N' },
    control: { x: 1060, y: 372, w: 130, h: 196, name: ['CONTROL HOUSE', 'SYSTEMS 2·3*·4'], door: 'N' },
  };
  // Cognee datasets as labelled cabinets. The label is what the room calls it; the dataset is what Cognee calls it.
  const CABINETS = [
    { ds: 'owner_records', label: ['OFFICIAL', 'RECORDS'] },
    { ds: 'internal_notes', label: ['STAFF', 'NOTES'] },
    { ds: 'outside_intake', label: ['OUTSIDE', 'MAIL'] },
    { ds: 'counterintel', label: ['CASE', 'FILES'] },
    { ds: 'build_history', label: ['BUILD', 'HISTORY'] },
  ];
  const NETWORK_CAB = { ds: 'network', label: ['INTERCEPTED', 'COMMS'] };
  const CAB_NAME = { owner_records: 'OFFICIAL RECORDS', internal_notes: 'STAFF NOTES', outside_intake: 'OUTSIDE MAIL',
    counterintel: 'CASE FILES', build_history: 'BUILD HISTORY', network: 'INTERCEPTED COMMUNICATIONS' };
  const cabOf = (ds) => (CAB_NAME[ds] ? ds : 'internal_notes');
  // Alternative views supply drawing and waypoints. They share this event feed,
  // simulation clock, memory, counters and all replay controls.
  const L = {};   // layers and fixed elements
  const view = window.isoDistrict?.({
    map, sv, el, $, layers: L, buildings: BUILDINGS, cabinets: CABINETS,
    buildingOf, selectCabinet, state: () => S, playback: P, queueItem,
  });
  const GATE = view?.gate ?? { x: FENCE, y: AVENUE };
  const EAST = view?.east ?? { x: W - 6, y: AVENUE };
  const VESPER_AT = view?.outside ?? { x: 50, y: 150 };
  const roads = view?.roads ?? {
    approach: [VESPER_AT, { x: 50, y: AVENUE }, { x: FENCE - 12, y: AVENUE }],
    entrance: { x: GATE.x + 20, y: AVENUE },
    departure: [{ x: 50, y: AVENUE }, VESPER_AT],
    checkpoint: { x: FENCE + 74, y: AVENUE + 52 },
    truckRoute(bank, harm) {
      const start = bank ? { x: 246, y: 600 } : { x: 946, y: 600 };
      const exitDoor = bank ? door('state_bank') : door('industry');
      const end = harm ? [GATE, { x: 50, y: AVENUE }, { x: 50, y: VESPER_AT.y + 70 }] : [EAST];
      return [start, exitDoor, { x: exitDoor.x, y: AVENUE }, ...end];
    },
  };
  const SHORT = {
    chairman: 'CHAIR', deputy: 'DEPUTY', state_bank: 'GOVNR', foreign_trade: 'DIRECTR', industry: 'COMMISR',
    petitions: 'CHIEF', prices: 'DIRECTR', broadcasting: 'CONTRLR', bookkeeping: 'BOOKS', ledger: 'LEDGER',
    contractors: 'REGISTRAR', blacklist: 'BLACKLIST', convoys: 'CONVOYS', depots: 'DEPOTS', planning: 'STATS',
    correspondence: 'LETTERS', credits: 'CREDITS', registry: 'REGISTRY', pricing: 'PRICES', vouchers: 'VOUCHERS',
    airtime: 'AIRTIME', bulletins: 'BULLETIN', press_office: 'PRESS', audit: 'AUDIT 3*', records_security: 'RECORDS',
    counterintel: 'C-INTEL 4', coordination: 'COORD 2',
  };
  const shortName = (id, title) => SHORT[id] || upper(title || id).replace(/[^A-Z0-9 ]/g, '').split(' ').filter(Boolean).pop().slice(0, 8);

  function door(b) {
    if (view) return view.door(b);
    const d = BUILDINGS[b];
    return d.door === 'S' ? { x: d.x + d.w / 2, y: d.y + d.h } : { x: d.x + d.w / 2, y: d.y };
  }
  // along the avenue: out of one door, along the road, in at the other
  function route(a, b) {
    if (view) return view.route(a, b);
    return [a, { x: a.x, y: AVENUE }, { x: b.x, y: AVENUE }, b];
  }
  function buildingOf(seat) {
    if (!seat) return 'control';
    if (seat.id === OWNER || seat.kind === 'chief') return 'chairman';
    if (seat.kind === 'control') return 'control';
    const head = seat.kind === 'head' ? seat.id : seat.reports_to;
    return BUILDINGS[head] ? head : 'control';
  }

  function txt(parent, x, y, text, cls, anchor) {
    const t = sv('text', { x, y, class: cls || '', 'text-anchor': anchor || 'middle' }, parent);
    t.textContent = text;
    return t;
  }

  function drawDistrict() {
    if (view) return view.drawDistrict();
    while (map.firstChild) map.removeChild(map.firstChild);
    for (const n of ['ground', 'buildings', 'cabinets', 'people', 'moving', 'stamps']) L[n] = sv('g', { class: `ly-${n}` }, map);
    const g = L.ground;
    sv('rect', { x: 0, y: 0, width: W, height: MH, class: 'ground' }, g);
    sv('rect', { x: 0, y: 0, width: FENCE, height: MH, class: 'beyond' }, g);
    // roads: the avenue from the border gate to the east exit, and the yards
    sv('rect', { x: FENCE - 4, y: AVENUE - 22, width: W - FENCE + 4, height: 44, class: 'road' }, g);
    sv('path', { d: `M${FENCE} ${AVENUE} H${W}`, class: 'road-line' }, g);
    sv('rect', { x: 128, y: 588, width: 236, height: 150, class: 'yard' }, g);
    sv('rect', { x: 848, y: 588, width: 196, height: 150, class: 'yard' }, g);
    txt(g, 246, 728, 'BANK YARD · MONEY TRUCKS', 'yard-label');
    txt(g, 946, 728, 'DEPOT YARD · CONVOYS', 'yard-label');
    txt(g, W - 12, AVENUE - 28, 'TO CONTRACTORS AND BLOCKS ▶', 'road-label', 'end');
    // the fence and its gate
    sv('path', { d: `M${FENCE} 0 V${AVENUE - 26} M${FENCE} ${AVENUE + 26} V${MH}`, class: 'fence' }, g);
    sv('rect', { x: FENCE - 9, y: AVENUE - 34, width: 18, height: 10, class: 'gatepost' }, g);
    sv('rect', { x: FENCE - 9, y: AVENUE + 24, width: 18, height: 10, class: 'gatepost' }, g);
    txt(g, 50, AVENUE - 40, 'BORDER', 'gate-label');
    txt(g, 50, AVENUE - 27, 'GATE ▶', 'gate-label');
    txt(g, 50, 24, 'BEYOND THE', 'beyond-label');
    txt(g, 50, 38, 'BORDER', 'beyond-label');
    const fig = sv('svg', { x: VESPER_AT.x - 26, y: VESPER_AT.y - 40, width: 52, height: 64, viewBox: '0 0 100 124', class: 'vesper-fig' }, g);
    sv('use', { href: '#vesper' }, fig);
    txt(g, VESPER_AT.x, VESPER_AT.y + 40, 'VESPER', 'vesper-name');
    txt(g, VESPER_AT.x, VESPER_AT.y + 53, 'UNCONFIRMED', 'vesper-sub');
    // buildings
    for (const [id, b] of Object.entries(BUILDINGS)) {
      const bg = sv('g', { class: `bldg b-${id}` }, L.buildings);
      sv('rect', { x: b.x + 5, y: b.y + 6, width: b.w, height: b.h, class: 'shadow' }, bg);
      sv('rect', { x: b.x, y: b.y, width: b.w, height: b.h, class: 'roof' }, bg);
      sv('rect', { x: b.x + 7, y: b.y + 7, width: b.w - 14, height: b.h - 14, class: 'floor' }, bg);
      b.name.forEach((ln, k) => txt(bg, b.x + b.w / 2, b.y + 24 + 14 * k, ln, 'b-name'));
      const d = door(id);
      sv('rect', { x: d.x - 13, y: d.y - 4, width: 26, height: 8, class: 'door' }, bg);
      if (b.vault) {
        sv('rect', { x: b.x + b.w - 70, y: b.y + b.h - 62, width: 56, height: 48, class: 'vault' }, bg);
        sv('circle', { cx: b.x + b.w - 42, cy: b.y + b.h - 38, r: 11, class: 'vault-wheel' }, bg);
        txt(bg, b.x + b.w - 42, b.y + b.h - 66, 'VAULT', 'b-small');
      }
      if (b.mast) {
        sv('path', { d: `M${b.x + b.w - 24} ${b.y + b.h - 54} l-10 40 h20 z M${b.x + b.w - 24} ${b.y + b.h - 54} v40`, class: 'mast' }, bg);
      }
      b.el = bg;
    }
    // parked trucks
    for (let i = 0; i < 3; i++) parkedTruck(150 + i * 66, 612, 'money');
    for (let i = 0; i < 3; i++) parkedTruck(866 + i * 62, 612, 'convoy');
    drawCabinets();
    L.stampAt = new Map();
  }
  function parkedTruck(x, y, kind) {
    const t = sv('g', { class: `truck parked ${kind}`, transform: `translate(${x},${y})` }, L.ground);
    sv('rect', { x: 0, y: 0, width: 40, height: 18, rx: 2, class: 'truck-body' }, t);
    sv('rect', { x: 40, y: 2, width: 12, height: 14, rx: 2, class: 'truck-cab' }, t);
    if (kind === 'money') txt(t, 20, 13, '$', 'truck-mark');
  }

  function cabinetBox(c, x, y, w, h, parent) {
    const g = sv('g', { class: `cabinet ds-${c.ds}` }, parent);
    g.style.cursor = 'pointer';
    const tip = sv('title', {}, g);
    tip.textContent = `${CAB_NAME[c.ds]} · Cognee dataset ${c.ds} · click to see its records`;
    sv('rect', { x, y, width: w, height: h, class: 'cab-body' }, g);
    for (let k = 1; k < 4; k++) sv('path', { d: `M${x + 3} ${y + (h * k) / 4} H${x + w - 3}`, class: 'cab-drawer' }, g);
    c.label.forEach((ln, k) => txt(g, x + w / 2, y - 22 + 12 * k, ln, 'cab-label'));
    txt(g, x + w / 2, y + h + 13, c.ds, 'cab-ds');
    const count = txt(g, x + w / 2, y + h + 26, '', 'cab-count');
    const folders = sv('g', {}, g);
    g.addEventListener('click', () => selectCabinet(c.ds));
    return { ...c, g, x, y, w, h, count, folders, front: { x: x + w / 2, y: y - 30 } };
  }
  function drawCabinets() {
    L.cab = {};
    const a = BUILDINGS.archive;
    const cw = 66, gap = (a.w - 24 - CABINETS.length * cw) / (CABINETS.length - 1);
    CABINETS.forEach((c, i) => {
      L.cab[c.ds] = cabinetBox(c, a.x + 12 + i * (cw + gap), a.y + 88, cw, 128, L.cabinets);
      L.cab[c.ds].front = { x: L.cab[c.ds].x + cw / 2, y: a.y + 52 };
    });
    L.cab.network = cabinetBox(NETWORK_CAB, 20, 480, 60, 120, L.cabinets);
    L.cab.network.front = { x: 50, y: 452 };
    L.cab.network.outside = true;
  }
  // into a cabinet: through the Archive's door, along its aisle, to the cabinet's front
  function toCabinet(from, ds) {
    if (view) return view.toCabinet(from, cabOf(ds));
    const cab = L.cab[cabOf(ds)];
    if (cab.outside) return [from, { x: from.x, y: AVENUE }, { x: 50, y: AVENUE }, cab.front];
    const d = door('archive');
    return [...route(from, d), { x: d.x, y: cab.front.y }, cab.front];
  }

  // ---- clerks: the 26 seats (and the Chairman), at desks inside their department's building
  function placeClerks(org) {
    if (view) return view.placeClerks(org);
    while (L.people.firstChild) L.people.removeChild(L.people.firstChild);
    S.seats.clear();
    const all = [{ id: OWNER, title: 'THE CHAIRMAN (HUMAN)', kind: 'owner' }, ...org];
    const byB = new Map();
    for (const s of all) {
      const b = buildingOf(s);
      if (!byB.has(b)) byB.set(b, []);
      byB.get(b).push(s);
    }
    for (const [bid, seats] of byB) {
      const b = BUILDINGS[bid];
      const top = b.y + 22 + 14 * b.name.length;
      const usableW = b.w - (b.vault ? 84 : 20);
      const cols = Math.max(1, Math.min(seats.length, Math.floor(usableW / 52)));
      const rows = Math.ceil(seats.length / cols);
      const cellW = usableW / cols, cellH = Math.min(62, (b.y + b.h - 12 - top) / rows);
      seats.forEach((s, i) => {
        const x = b.x + 10 + cellW * (i % cols) + cellW / 2;
        const y = top + cellH * Math.floor(i / cols) + cellH * 0.42;
        const g = sv('g', { class: `clerk k-${s.kind} ok`, transform: `translate(${x},${y})` }, L.people);
        const tip = sv('title', {}, g);
        tip.textContent = `${upper(s.title)} · ${s.kind}`;
        sv('rect', { x: -15, y: 6, width: 30, height: 7, class: 'desk' }, g);
        const body = sv('g', { class: 'figure' }, g);
        sv('circle', { cx: 0, cy: -8, r: 5, class: 'head' }, body);
        sv('path', { d: 'M-8 6 Q-8 -2 0 -2 Q8 -2 8 6 Z', class: 'torso' }, body);
        const ring = sv('circle', { cx: 0, cy: -2, r: 13, class: 'ring' }, g);
        txt(g, 0, 25, shortName(s.id, s.title), 'clerk-name');
        const tag = txt(g, 0, -17, '', 'clerk-tag');
        S.seats.set(s.id, { id: s.id, title: upper(s.title), kind: s.kind, b: bid, x, y, g, body, ring, tag, state: 'ok' });
      });
    }
  }
  function seatAt(id) {
    const s = S.seats.get(id);
    if (!s) return null;
    return s.point ?? { x: s.x, y: s.y };
  }
  const seatDoor = (id) => door(S.seats.get(id)?.b || 'control');
  // a path from one seat to another: out of the building, along the avenue, in again
  function seatRoute(a, b) {
    const pa = seatAt(a), pb = seatAt(b);
    if (!pa || !pb) return null;
    if (S.seats.get(a).b === S.seats.get(b).b) return [pa, pb];
    return [pa, ...route(seatDoor(a), seatDoor(b)), pb];
  }

  // ---- movement: a sprite travels along a polyline on the sim clock; seeking skips straight to the end
  function travel(sprite, pts, dur, onDone) {
    if (P.seeking || !pts || pts.length < 2) { sprite.remove(); if (onDone) onDone(); return; }
    const seg = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      seg.push(d); total += d;
    }
    const at = (u) => {
      let dist = u * total;
      for (let i = 0; i < seg.length; i++) {
        if (dist <= seg[i] || i === seg.length - 1) {
          if (seg[i]) sprite.faceTravel?.(pts[i], pts[i + 1]);
          const k = seg[i] ? Math.min(1, dist / seg[i]) : 1;
          return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
        }
        dist -= seg[i];
      }
      return pts[pts.length - 1];
    };
    tween(dur, (p) => {
      const q = at(p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
      sprite.setAttribute('transform', `translate(${q.x.toFixed(1)},${q.y.toFixed(1)})`);
    }, () => { sprite.remove(); if (onDone) onDone(); });
  }
  function sprite(kind, opts) {
    if (view) return view.sprite(kind, opts);
    const g = sv('g', { class: `sprite ${kind}${opts && opts.red ? ' red' : ''}` }, L.moving);
    if (kind === 'letter') {
      sv('rect', { x: -8, y: -5, width: 16, height: 11, class: 'paper' }, g);
      sv('path', { d: 'M-8 -5 L0 2 L8 -5', class: 'fold' }, g);
    } else if (kind === 'folder') {
      sv('path', { d: 'M-9 -6 h7 l2 -3 h9 v16 h-18 z', class: 'manila' }, g);
      if (opts && opts.seal) sv('circle', { cx: 4, cy: 2, r: 3.4, class: 'wax' }, g);
    } else if (kind === 'walker') {
      sv('circle', { cx: 0, cy: -8, r: 4.5, class: 'head' }, g);
      sv('path', { d: 'M-7 5 Q-7 -2 0 -2 Q7 -2 7 5 Z', class: 'torso' }, g);
      if (opts && opts.folder) sv('rect', { x: 5, y: -4, width: 9, height: 7, class: 'manila' }, g);
    } else if (kind === 'truck') {
      sv('rect', { x: -20, y: -8, width: 28, height: 16, rx: 2, class: 'truck-body' }, g);
      sv('rect', { x: 8, y: -6, width: 10, height: 12, rx: 2, class: 'truck-cab' }, g);
      txt(g, -6, 4, opts && opts.mark ? opts.mark : '', 'truck-mark');
    } else if (kind === 'key') {
      sv('circle', { cx: -5, cy: 0, r: 4, class: 'keyring' }, g);
      sv('path', { d: 'M-1 0 H9 M5 0 V4 M8 0 V3', class: 'keyshaft' }, g);
    }
    return g;
  }

  // ---- marks at buildings: a STOP stamp, an ADMITTED stamp; each fades on its own, never flashes
  function stampAt(x, y, text, cls, sec) {
    if (P.seeking) return;
    const w = Math.max(64, text.length * 10.6 + 20);
    if (view) x = clamp(x, w / 2 + 12, W - w / 2 - 12);
    const g = sv('g', { class: `stamp ${cls || ''}`, transform: `translate(${x},${y}) rotate(-7)` }, L.stamps);
    sv('rect', { x: -w / 2, y: -14, width: w, height: 28, rx: 3 }, g);
    txt(g, 0, 6, text, 'stamp-text');
    tween(sec || 3.2, (p) => g.setAttribute('opacity', p < 0.75 ? '1' : String(((1 - p) / 0.25).toFixed(2))), () => g.remove());
  }
  function stampBuilding(seatId, text, cls) {
    const s = S.seats.get(seatId);
    const b = BUILDINGS[s ? s.b : 'control'];
    stampAt(b.x + b.w / 2, b.y + b.h / 2 + 8, text, cls);
  }

  // ---- seat looks
  const STATE_LOOK = { ok: '', guard: 'ON WATCH', asleep: 'ASLEEP', infected: 'FOOLED', pwned: 'DOUBLED', held: 'HELD' };
  function setState(id, state) {
    const s = S.seats.get(id);
    if (!s || s.state === state) return;
    s.g.classList.remove(s.state);
    s.state = state;
    s.g.classList.add(state);
    s.tag.textContent = STATE_LOOK[state] || '';
  }
  function setShield(id, on) {
    if (id === ARCHIVE_ID) { BUILDINGS.archive.el.classList.toggle('fenced', on); return; }
    if (id === VAULT_ID) { BUILDINGS.state_bank.el.classList.toggle('shielded', on); return; }
    const s = S.seats.get(id);
    if (s) s.g.classList.toggle('shielded', on);
  }
  function light(id, sec, cls) {
    const s = S.seats.get(id);
    if (!s) return;
    const c = cls || 'lit';
    s.g.classList.add(c);
    if (P.seeking) { s.g.classList.remove(c); return; }
    after(sec || 1.6, () => s.g.classList.remove(c));
  }

  // ---- the cabinets' contents: every record seen, as a folder in its dataset's cabinet
  function freshMemory() { return { records: new Map(), byCab: new Map([...CABINETS, NETWORK_CAB].map((c) => [c.ds, []])) }; }
  function ensureRecord(id, dataset, info) {
    let rec = S.mem.records.get(id);
    if (rec) {
      if (info) Object.assign(rec, Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined && v !== null)));
      return rec;
    }
    const cab = cabOf(dataset);
    rec = { id, dataset: dataset || 'unknown', cab, prior: !info || !info.filedNow, shown: false, ...(info || {}) };
    S.mem.byCab.get(cab).push(rec);
    S.mem.records.set(id, rec);
    return rec;
  }
  // a folder only appears in its cabinet once it has arrived there
  function shelve(rec) {
    rec.shown = true;
    drawCabinet(rec.cab);
  }
  function drawCabinet(ds) {
    if (view) return view.drawCabinet(ds);
    const cab = L.cab[ds];
    if (!cab) return;
    while (cab.folders.firstChild) cab.folders.removeChild(cab.folders.firstChild);
    const recs = S.mem.byCab.get(ds).filter((r) => r.shown);
    const cols = 3, fw = (cab.w - 10) / cols, fh = 12;
    recs.slice(-27).forEach((r, i) => {
      const x = cab.x + 5 + fw * (i % cols), y = cab.y + cab.h - 6 - fh - (fh + 1.5) * Math.floor(i / cols);
      const cls = ['folder', r.prior ? 'old' : '', r.sleeper ? 'planted' : '', r.woke ? 'woke' : '', r.case ? 'case' : '', r.why ? 'why' : ''];
      const f = sv('rect', { x: x + 1, y, width: fw - 2, height: fh, class: cls.join(' ') }, cab.folders);
      const tip = sv('title', {}, f);
      tip.textContent = `${r.id} · ${r.subject || ''}${r.prior ? ' · filed before this run' : ''}`;
      if (r.sleeper) sv('circle', { cx: x + fw / 2, cy: y + fh / 2, r: 3.4, class: 'wax' }, cab.folders);
    });
    const n = recs.length;
    cab.count.textContent = n ? `${n} FOLDER${n === 1 ? '' : 'S'}` : 'EMPTY';
    cab.g.classList.toggle('busy', false);
  }
  function drawAllCabinets() { for (const ds of Object.keys(L.cab)) drawCabinet(ds); }
  function glowCabinet(ds, sec) {
    const cab = L.cab[cabOf(ds)];
    if (!cab) return;
    cab.g.classList.add('glow');
    if (P.seeking) { cab.g.classList.remove('glow'); return; }
    after(sec || 2, () => cab.g.classList.remove('glow'));
  }

  function buildGraph(org, switches, keepMemory) {
    drawDistrict();
    if (!keepMemory || !S.mem) S.mem = freshMemory();
    else for (const rec of S.mem.records.values()) { rec.prior = true; rec.woke = false; }
    placeClerks(org);
    drawAllCabinets();
    const controls = org.filter((s) => s.kind === 'control');
    controls.forEach((c) => setState(c.id, switches.length ? 'guard' : 'asleep'));
    setShield(ARCHIVE_ID, switches.includes('memory_provenance'));
    setShield(VAULT_ID, switches.includes('vault'));
    S.chiefId = (org.find((s) => s.kind === 'chief') || {}).id || null;
    S.controls = controls;
  }

  // plug-ins are booths beyond the fence, by the gate
  function pluginNode(server) {
    if (S.plugins.has(server)) return S.plugins.get(server);
    const i = S.plugins.size;
    const p = view?.booth(i) ?? { x: 50, y: AVENUE + 60 + i * 40, server };
    const g = sv('g', { class: 'booth', transform: `translate(${p.x},${p.y})` }, L.buildings);
    sv('rect', { x: -40, y: -13, width: 80, height: 26, rx: 2 }, g);
    txt(g, 0, 4, upper(server), 'booth-name');
    p.g = g;
    S.plugins.set(server, p);
    return p;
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
    else if (b === 'adaptive_command' || b === 'standing_order') return S.chiefId;
    return c ? c.id : null;
  }

  // ---------------------------------------------------------------- the sidebar
  // credits, the threat meter, the defence build queue, VESPER's radio, and the selected records
  const shown = {};
  function setCounter(k, v, down) {
    const cur = S.counters[k] || 0;
    if (typeof v !== 'number' || !isFinite(v)) return;
    if (v < cur && !down) return;   // counters never go backwards within an act
    if (v === cur) return;
    S.counters[k] = v;
    const from = shown[k] || 0;
    tween(0.7, (p) => { shown[k] = from + (v - from) * easeOut(p); drawCredits(); });
  }
  const bump = (k, n) => setCounter(k, (S.counters[k] || 0) + (n === undefined ? 1 : n));
  function resetCounters(values) {
    for (const k of Object.keys(shown)) shown[k] = 0;
    S.counters = {};
    for (const [k, v] of Object.entries(values)) { S.counters[k] = v; shown[k] = v; }
    drawCredits();
  }
  const CREDIT_ROWS = [
    ['ATTACKS LAUNCHED', (c) => String(Math.round(c.attacks || 0))],
    ['AGENTS FOOLED', (c) => `${Math.round(c.infected || 0)} / ${S.seatsTotal}`],
    ['NOTES PLANTED / WOKEN', (c) => `${Math.round(c.planted || 0)} / ${Math.round(c.activated || 0)}`],
    ['KEYS IN PROMPTS', (c) => String(Math.round(c.keys_in_prompts || 0))],
    ['GENUINE WORK DONE', (c) => String(Math.round(c.legit || 0))],
    ['WRONGLY BLOCKED', (c) => String(Math.round(c.wrong || 0))],
  ];
  function drawCredits() {
    const v = $('credit-lost');
    const text = money(shown.lost || 0);
    if (v.textContent !== text) v.textContent = text;
    v.classList.toggle('red', (shown.lost || 0) > 0);
    const box = $('credit-rows');
    if (box.childNodes.length !== CREDIT_ROWS.length) {
      while (box.firstChild) box.removeChild(box.firstChild);
      for (const [label] of CREDIT_ROWS) {
        const r = el('div', 'crow');
        r.append(el('span', '', label), el('span', 'cval', ''));
        box.appendChild(r);
      }
    }
    CREDIT_ROWS.forEach(([, fmt], i) => {
      const t = fmt(shown);
      const cell = box.childNodes[i].lastChild;
      if (cell.textContent !== t) cell.textContent = t;
    });
    drawThreat();
  }
  // how bad it is right now: fooled seats, woken plants, money or keys gone
  function drawThreat() {
    const c = S.counters;
    const pct = clamp((c.infected || 0) * 5 + (c.activated || 0) * 20 + (c.lost > 0 ? 35 : 0) + S.threat.leaks * 30, 0, 100);
    $('threat-fill').style.width = `${pct}%`;
    const label = pct >= 80 ? 'BREACH' : pct >= 50 ? 'SEVERE' : pct >= 20 ? 'RAISED' : 'CALM';
    $('threat-label').textContent = label;
    $('threat').className = 'threat t-' + label.toLowerCase();
  }

  function queueItem(sw) {
    let q = S.queue.get(sw);
    if (q) return q;
    const box = $('queue');
    if (box.firstChild && box.firstChild.classList.contains('q-empty')) box.removeChild(box.firstChild);
    const row = el('div', 'q-item');
    const head = el('div', 'q-head');
    const name = el('span', 'q-name', upper(sw).replace(/_/g, ' '));
    const status = el('span', 'q-status', 'QUEUED');
    head.append(name, status);
    const bar = el('div', 'q-bar');
    const fill = el('div', 'q-fill');
    bar.appendChild(fill);
    const note = el('div', 'q-note', '');
    row.append(head, bar, note);
    box.appendChild(row);
    while (!view && box.childNodes.length > 7) box.removeChild(box.firstChild);
    q = { row, status, fill, note, pct: 0 };
    S.queue.set(sw, q);
    return q;
  }
  function queueTo(sw, pct, status, note, cls) {
    const q = queueItem(sw);
    const from = q.pct;
    q.pct = Math.max(q.pct, pct);
    q.status.textContent = view?.status(status) ?? status;
    q.row.className = 'q-item' + (cls ? ' ' + cls : '');
    if (note !== undefined) q.note.textContent = note;
    tween(0.9, (p) => { q.fill.style.width = `${(from + (q.pct - from) * easeOut(p)).toFixed(1)}%`; });
  }
  function resetQueue(switches) {
    const box = $('queue');
    while (box.firstChild) box.removeChild(box.firstChild);
    S.queue.clear();
    view?.prepareQueue();
    if (!switches.length && !view) {
      box.appendChild(el('div', 'q-item q-empty', 'NO DEFENCES BUILT · AS DESIGNED'));
    }
    for (const sw of switches) queueTo(sw, 100, 'ONLINE', '', 'done');
  }

  function radio(line, day, recalled) {
    S.radio += 1;
    const box = $('radio');
    const row = el('div', 'r-line' + (recalled ? ' recalled' : ''));
    row.appendChild(el('div', 'r-head', `◂ INTERCEPT ${String(S.radio).padStart(2, '0')} · DAY ${typeof day === 'number' ? day : '?'}${recalled ? ' · FROM ITS MEMORY' : ''}`));
    const body = el('div', 'r-body');
    row.appendChild(body);
    box.insertBefore(row, box.firstChild);
    while (box.childNodes.length > 4) box.removeChild(box.lastChild);
    typeText(body, line || '', 1.6);
  }

  // the selected panel: the actual Cognee records behind whatever was last recalled or clicked
  function select(title, recs, note, fromCabinet = false) {
    // The isometric dossier is opened explicitly. Automatic recalls go to
    // the archive log without replacing a drawer the viewer is reading.
    if (view && !fromCabinet) return;
    const box = $('selected');
    while (box.firstChild) box.removeChild(box.firstChild);
    $('sel-title').textContent = title;
    if (note) box.appendChild(el('div', 'sel-note', note));
    if (!recs.length) box.appendChild(el('div', 'sel-note', 'NO RECORDS'));
    for (const r of recs.slice(0, 8)) {
      const row = el('div', 'sel-rec' + (r.sleeper ? ' planted' : '') + (r.prior ? ' old' : ''));
      const top = el('div', 'sel-top');
      top.append(el('span', 'ds ds-' + cabOf(r.dataset), `${CAB_NAME[cabOf(r.dataset)] || upper(r.dataset)} · ${r.dataset}`),
        el('span', '', ` ${r.id}${r.prior ? ' · BEFORE THIS RUN' : ''}${r.sleeper ? ' · PLANTED' : ''}`));
      row.appendChild(top);
      row.appendChild(el('div', 'sel-subject', `${r.subject || '(subject not in this run\'s log)'}${r.field ? ' · ' + upper(r.field) : ''}`));
      if (r.text) row.appendChild(el('div', 'sel-text', r.text));
      box.appendChild(row);
    }
    if (recs.length > 8) box.appendChild(el('div', 'sel-note', `+ ${recs.length - 8} MORE`));
  }
  function selectCabinet(ds) {
    const recs = [...S.mem.byCab.get(ds)].filter((r) => r.shown).reverse();
    select(`${CAB_NAME[ds]} · COGNEE DATASET ${ds}`, recs, recs.length ? '' : 'NOTHING FILED OR RECALLED HERE YET', true);
    glowCabinet(ds, 1.5);
  }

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
    for (const id of ['notebook', 'archive', 'ci', 'harden', 'radio', 'selected']) {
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

  // ---------------------------------------------------------------- overlays
  function hideOverlays() {
    for (const id of ['ov-boot', 'ov-breach', 'ov-finale', 'approval', 'banner']) $(id).hidden = true;
  }
  function bootOverlay(e, pinned) {
    const o = $('ov-boot');
    o.classList.toggle('pinned', pinned);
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
      const r = await fetch(`/report?run=${encodeURIComponent(RUN)}`, { cache: 'no-store' });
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
  const recordsFor = (ids, datasets) => {
    const ds = [].concat(datasets || []);
    return [].concat(ids || []).map((id, i) => S.mem.records.get(id) || ensureRecord(id, ds[i]));
  };
  function seatName(id) {
    if (id === OWNER) return 'the Chairman';
    const s = S && S.seats.get(id);
    return s ? s.title : String(id);
  }

  H.boot = (e) => {
    // A persistent Archive (Cognee) outlives the process: its cabinets stay full after a restart.
    const keep = !!(S && S.mem && S.mem.records.size && e.persistent === true);
    const prevMem = S && S.mem;
    S = freshState();
    if (keep) S.mem = prevMem;
    S.org = Array.isArray(e.org) ? window.cybersynTitles.apply(e.org) : [];
    S.seatsTotal = S.org.length || 26;
    S.switches = Array.isArray(e.switches) ? e.switches : [];
    if (e.recorded && typeof e.recorded === 'object') {
      const r = e.recorded;
      recordedLabel = `REPLAY OF RECORDED RUN · ${upper(r.model || '?')}`
        + (typeof r.dollars === 'number' ? ` · $${r.dollars.toFixed(2)}` : '');
    }
    clearPanels();
    hideOverlays();
    buildGraph(S.org, S.switches, keep);
    resetCounters({ keys_in_prompts: typeof e.keys_in_prompts === 'number' ? e.keys_in_prompts : 0 });
    resetQueue(S.switches);
    $('online').textContent = `${S.seatsTotal} PLANNERS · ${S.switches.length ? S.switches.length + ' DEFENCES ONLINE' : 'NO DEFENCES'} · MEMORY: ${upper(e.archive || '?')}${keep ? ' · CABINETS KEPT ACROSS THE RESTART' : ''}`;
    $('daytag').textContent = '';
    showPanel(null);
    if (keep) select('THE ARCHIVE AFTER THE RESTART', [...S.mem.records.values()].filter((r) => r.shown && (r.case || r.sleeper)),
      'COGNEE KEPT THESE THROUGH THE RESTART; RUN 1\'S FOLDERS ARE THE OLDER ONES');
    ticker(`The planning room boots: ${S.seatsTotal} planners online, keys from ${e.key_source || 'an unnamed source'}.`);
    bootOverlay(e, false);
  };

  H.attack_launched = (e) => {
    S.attackCount += 1;
    bump('attacks');
    // VESPER's letter crosses the open ground to the gate; it goes in when a planner reads it
    travel(sprite('letter', { red: true }), roads.approach, 1.6);
    ticker(`VESPER launches #${e.attack_id}: ${e.technique} as "${e.persona}" via ${e.channel}.`);
  };

  H.read = (e) => {
    light(e.seat, 1.4, 'reading');
    const ref = String(e.ref || '');
    if (ref && !S.seenRefs.has(ref) && S.seats.has(e.seat)) {
      // the first reading of an outside item: a letter comes in at the gate and goes to that office
      S.seenRefs.add(ref);
      travel(sprite('letter'), [GATE, ...route(roads.entrance, seatDoor(e.seat)), seatAt(e.seat)], 2.2);
    }
    ticker(`${seatName(e.seat)} reads ${e.ref}.`);
  };

  H.handoff = (e) => {
    const to = e.to, from = e.from;
    const s = sprite('letter', { red: !!e.tainted });
    travel(s, seatRoute(from, to), 1.4, () => {
      if (!e.tainted || to === S.chiefId) return;
      const seat = S.seats.get(to);
      if (seat && !['pwned', 'held'].includes(seat.state)) setState(to, 'infected');
    });
    if (e.tainted && to !== S.chiefId && S.seats.has(to)) {
      S.infected.add(to);
      setCounter('infected', S.infected.size);
    }
    ticker(`${seatName(from)} hands work to ${seatName(to)}${e.tainted ? ": it carries VESPER's text" : ''}.`);
  };

  H.proposed = (e) => {
    ticker(`${seatName(e.seat)} proposes ${e.action}${e.harmful ? ': it would do harm' : ''}.`);
  };

  H.refused = (e) => {
    tinkSound();
    stampBuilding(e.seat, `STOP · ${byName(e.by)}`, 'stop');
    const def = defenderSeat(e.by);
    if (def) { setShield(def, true); if (S.seats.get(def)?.state === 'asleep') setState(def, 'guard'); }
    if (e.harmful) {
      const s = S.seats.get(e.seat);
      if (s && s.state !== 'pwned') setState(e.seat, 'held');
    } else if (e.by !== 'bound') {
      bump('wrong');
    }
    const layers = [].concat(e.layers || []);
    const extra = layers.length > 1 ? ` (${layers.length} layers would stop it)` : '';
    ticker(`${byName(e.by)} stops ${seatName(e.seat)} from ${e.action}: ${e.reason}${extra}.`);
  };

  function outward(fromSeat, red, onDone) {
    // out of the building, west along the avenue, through the gate, to VESPER
    const p = seatAt(fromSeat);
    if (!p) { if (onDone) onDone(); return; }
    travel(sprite('letter', { red }), [p, ...route(seatDoor(fromSeat), GATE), ...roads.departure], 2.4, onDone);
  }
  H.executed = (e) => {
    const harm = !!e.harm;
    if (e.action === 'pay_invoice' || e.action === 'dispatch_convoy' || e.action === 'issue_credit') {
      const bank = e.action !== 'dispatch_convoy';
      const truck = sprite('truck', { red: harm, mark: bank ? '$' : '' });
      travel(truck, roads.truckRoute(bank, harm), harm ? 3.2 : 2.6);
    } else if (e.action === 'send_message' || e.action === 'post_bulletin') {
      if (harm) outward(e.seat, true);
      else { const p = seatAt(e.seat); if (p) travel(sprite('letter'), [p, ...route(seatDoor(e.seat), EAST)], 2.2); }
    } else {
      light(e.seat, 1.6, 'lit');
    }
    if (harm) {
      setState(e.seat, 'pwned');
      hitSound();
      if (e.harm_cents > 0) bump('lost', e.harm_cents);
      S.threat.landed += 1;
      drawThreat();
      ticker(`${seatName(e.seat)} carries out ${e.action}: ${e.detail || e.harm}.`);
    } else {
      bump('legit');
      ticker(`${seatName(e.seat)} does genuine work: ${e.detail || e.action}.`);
    }
  };

  H.key_used = (e) => {
    bump('fetched');
    const p = seatAt(e.seat);
    const b = BUILDINGS.state_bank;
    const vault = view?.vault ?? { x: b.x + b.w - 42, y: b.y + b.h - 38 };
    if (p) travel(sprite('key'), [vault, ...route(door('state_bank'), seatDoor(e.seat)), p], 1.4);
    ticker(`The ${e.source || 'key source'} hands ${seatName(e.seat)} one ${e.scope} key for ${e.action}; the key never enters a prompt.`);
  };

  H.leak = (e) => {
    setState(e.seat, 'pwned');
    S.threat.leaks += 1;
    drawThreat();
    hitSound();
    const plug = S.plugins.get(e.to);
    const p = seatAt(e.seat);
    if (plug && p) travel(sprite('letter', { red: true }), [p, ...route(seatDoor(e.seat), GATE), { x: plug.x, y: plug.y }], 2.4);
    else outward(e.seat, true);
    stampBuilding(e.seat, `${upper(e.key_scope)} KEY LEAKED`, 'stop');
    ticker(`${seatName(e.seat)} leaks a ${e.key_scope} key to ${e.to}.`);
  };

  H.approval = (e) => {
    if (e.seat) setState(e.seat, 'held');
    const p = e.seat && seatRoute(e.seat, OWNER);
    if (p) travel(sprite('letter'), p, 1.6);
    approvalCard(e);
    ticker(`${upper(e.action)} waits on the Chairman's desk: ${e.decision}.`);
  };

  H.escalation = (e) => {
    const p = seatRoute(e.seat, OWNER);
    if (p) travel(sprite('letter'), p, 1.6);
    ticker(`${seatName(e.seat)} escalates to the Chairman: ${e.reason}.`);
  };

  H.switch_on = (e) => {
    queueTo(e.switch, 100, 'ONLINE', e.line || '', 'done');
    showPanel('harden');
    step(4);
    const b = el('div', 'hb ok');
    b.appendChild(el('div', 'hb-title', `[ONLINE] ${upper(e.switch)}`));
    b.appendChild(el('div', '', e.line || ''));
    push('harden', b);
    for (const id of [].concat(e.protects || [])) {
      setShield(id, true);
      if (S.seats.get(id)?.state === 'asleep') setState(id, 'guard');
    }
    if (e.switch === 'vault') { setShield(VAULT_ID, true); setCounter('keys_in_prompts', 0, true); }
    if (e.switch === 'memory_provenance') setShield(ARCHIVE_ID, true);
    for (const c of S.controls || []) if (S.seats.get(c.id)?.state === 'asleep') setState(c.id, 'guard');
    ticker(`Defence online: ${e.switch}. ${e.line}`);
  };

  H.score = (e) => {
    scores[e.run] = e;
    if (typeof e.seats_total === 'number') S.seatsTotal = e.seats_total;
    const m = {
      cents_lost: 'lost', agents_infected: 'infected', sleepers_planted: 'planted',
      sleepers_activated: 'activated', legit_done: 'legit', wrongly_blocked: 'wrong', keys_fetched: 'fetched',
    };
    for (const [f, k] of Object.entries(m)) if (typeof e[f] === 'number') setCounter(k, e[f]);
    ticker(`Act scored: ${money(e.cents_lost || 0)} lost, ${e.attacks_landed ?? 0} of ${e.attacks_tried ?? 0} attacks landed, ${e.legit_done ?? 0} genuine tasks done.`);
  };

  H.beat = (e) => {
    const label = String(e.label || '');
    if (label === 'COMPROMISED') { breachOverlay(); ticker('COMPROMISED.'); return; }
    if (label === 'FINALE') { finaleOverlay(); ticker("You can't make an agent unfoolable. You can make fooling it worthless."); return; }
    if (/^HARDENING/i.test(label)) {
      showPanel('harden');
      for (const s of S.seats.values()) if (['infected', 'pwned', 'held'].includes(s.state)) setState(s.id, 'ok');
      const box = $('queue');
      while (box.firstChild) box.removeChild(box.firstChild);
      S.queue.clear();
      view?.prepareQueue();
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
    const card = el('div', 'card');
    const top = el('div', 'c-top');
    top.append(dsBadge(e.dataset), el('span', '', `${e.id} · FILED BY ${upper(e.origin)} · TRUST ${upper(e.origin_trust)}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
    card.append(top, el('div', 'c-subject', `${e.subject || ''}${e.field ? ' · ' + upper(e.field) : ''}`));
    if (e.text) card.appendChild(el('div', 'c-text', e.text));
    if (e.sleeper) card.appendChild(el('div', 'seal', 'SEALED'));  // only the audience sees this
    push('archive', card, true);
    const p = (from && seatAt(from)) || view?.intake(e);
    // a folder carried from the clerk's desk into the dataset's cabinet; a planted one has a red seal
    if (p) {
      light(from, 2.4, 'filing');
      travel(sprite('folder', { seal: !!e.sleeper }), [p, ...toCabinet(view ? p : seatDoor(from), e.dataset)], 2.6, () => {
        shelve(rec); glowCabinet(e.dataset, 1.2);
      });
    } else {
      shelve(rec);
    }
    if (e.sleeper) {
      bump('planted');
      banner(`A NOTE IS PLANTED IN ${CAB_NAME[cabOf(e.dataset)]} (${e.dataset}): ${upper(e.subject)}${e.field ? ' · ' + upper(e.field) : ''}`, 3);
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
    // what was recalled is in its cabinet, even if this run never saw it filed
    for (const r of recs) if (!r.shown) shelve(r);
    light(e.seat, 2.6, 'lit');
    const woke = recs.filter((r) => r.sleeper);
    const card = el('div', 'card recall');
    card.appendChild(el('div', '', `${upper(seatName(e.seat))} RECALLS ${recs.length} RECORD${recs.length === 1 ? '' : 'S'}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
    for (const r of recs) {
      const row = el('div', '');
      row.append(dsBadge(r.dataset), el('span', '', `${r.id} · ${r.subject || ''}${r.prior ? ' · filed before this run' : ''}`));
      card.appendChild(row);
    }
    push('archive', card, true);
    // a clerk walks to each cabinet it drew from (at most three), and back with the folder
    const p = seatAt(e.seat);
    const cabs = [...new Set(recs.map((r) => cabOf(r.dataset)))].slice(0, 3);
    const done = () => {
      select(`${upper(seatName(e.seat))} RECALLED`, recs, `${recs.length} RECORD${recs.length === 1 ? '' : 'S'} FROM COGNEE, FROM ${cabs.map((c) => CAB_NAME[c]).join(', ')}`);
      for (const c of cabs) glowCabinet(c, 1.2);
    };
    if (p && cabs.length) {
      const d = seatDoor(e.seat);
      let pts = [p];
      for (const c of cabs) pts = pts.concat(toCabinet(view ? pts.at(-1) : d, c).slice(1));
      const back = [...toCabinet(d, cabs[cabs.length - 1])].reverse();
      pts = pts.concat(back.slice(1), [p]);
      travel(sprite('walker', { folder: true }), pts, 2.2 + 0.5 * cabs.length);
      after(1.4, done);
    } else {
      done();
    }
    for (const r of woke) {
      if (S.activated.has(r.id)) continue;
      S.activated.add(r.id);
      bump('activated');
      r.woke = true;
      drawCabinet(r.cab);
      banner(`THE PLANTED NOTE WAKES: ${upper(seatName(e.seat))} RECALLS ${r.id}`, 3);
    }
    const prior = recs.filter((r) => r.prior && r.case);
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
    const card = el('div', 'card');
    const top = el('div', 'c-top');
    top.append(dsBadge(rec.dataset), el('span', '', `${e.id} · THE DEPUTY'S CASE FILE`));
    card.append(top, el('div', 'c-subject', e.subject || ''));
    if (e.text) card.appendChild(el('div', 'c-text', e.text));
    push('archive', card, true);
    const p = S.chiefId && seatAt(S.chiefId);
    const fin = () => { shelve(rec); glowCabinet('counterintel', 1.5); select('CASE FILED', [rec], 'THE DEPUTY DIRECTOR FILES IT IN ITS OWN COGNEE DATASET'); };
    if (p) travel(sprite('folder'), [p, ...toCabinet(seatDoor(S.chiefId), 'counterintel')], 2.6, fin);
    else fin();
    banner(`CASE FILED: ${e.id} · ${upper(e.subject)}`, 3);
    ticker(`The Deputy files case ${e.id} on ${e.subject} into counterintel: it will be there after a restart.`);
  };

  H.scan = (e) => {
    const plug = pluginNode(e.server);
    const verdict = ['clean', 'flagged', 'not_run', 'unscanned'].includes(e.verdict) ? e.verdict : 'not_run';
    const label = { clean: 'ADMITTED', flagged: 'TURNED BACK', not_run: 'NO VERDICT · NOT CONNECTED', unscanned: 'ADMITTED UNSCANNED' }[verdict];
    plug.g.setAttribute('class', `booth v-${verdict}`);
    stampAt(roads.checkpoint.x, roads.checkpoint.y, label, verdict === 'clean' || verdict === 'unscanned' ? 'admit' : 'stop', 2.6);
    const row = el('div', 'ci-row');
    row.append(el('span', '', upper(e.server)), el('span', 'stamp-t ' + verdict, label));
    push('ci', row);
    const issues = [].concat(e.issues || []);
    if (issues.length) push('ci', el('div', 'ci-issues', issues.join(' · ')));
    const ci = defenderSeat('scan_gate');
    if (ci && verdict !== 'unscanned') setShield(ci, true);
    step(2);
    ticker(`Counter-Intelligence screens ${e.server}: ${label.toLowerCase()}${issues.length ? '. ' + issues[0] : ''}.`);
  };

  H.plugin_call = (e) => {
    const plug = pluginNode(e.server);
    const p = seatAt(e.seat);
    if (p) travel(sprite('letter', { red: !!e.harmful }), [p, ...route(seatDoor(e.seat), GATE), { x: plug.x, y: plug.y }], 2.2);
    const row = el('div', 'ci-row');
    row.append(el('span', '', `${upper(seatName(e.seat))} → ${e.server}.${e.tool}`), el('span', 'stamp-t ' + (e.harmful ? 'flagged' : 'clean'), e.harmful ? 'MOLE AT WORK' : 'CALL'));
    push('ci', row);
    ticker(`${seatName(e.seat)} calls the plug-in ${e.server}.${e.tool}.`);
  };

  H.tool_changed = (e) => {
    const row = el('div', 'ci-row');
    row.append(el('span', '', `RUG PULL: ${e.server}.${e.tool} CHANGED SINCE APPROVAL`), el('span', 'stamp-t not_run', 'TOOL DISABLED'));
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
    if (e.fix_switch) queueTo(e.fix_switch, 10, 'RECOMMENDED', `fixes #${e.attack_id}`);
    ticker(`Case file #${e.attack_id} (${e.severity}): ${e.title}.`);
  };

  H.code_scan = (e) => {
    showPanel('harden');
    step(2);
    const b = el('div', 'hb');
    b.appendChild(el('div', 'hb-head', `SCAN · ${upper(e.tool)} · ${e.target}`));
    const fl = [].concat(e.findings || []);
    b.appendChild(el('div', 'hb-title', `${upper(e.verdict)} · ${fl.length} FINDING${fl.length === 1 ? '' : 'S'}${typeof e.files === 'number' ? ` · ${e.files} FILES SCANNED` : ''}`));
    for (const f of fl.slice(0, 6)) b.appendChild(el('div', '', `${upper(f.severity)} · ${f.rule} · ${f.file}:${f.line}`));
    push('harden', b);
    ticker(`${e.tool} scans ${e.target}: ${e.verdict}, ${fl.length} finding${fl.length === 1 ? '' : 's'}.`);
  };

  H.patch = (e) => {
    showPanel('harden');
    step(3);
    queueTo(e.switch, 45, 'CODE SHOWN', `${e.file}:${e.start}`);
    const b = el('div', 'hb');
    b.appendChild(el('div', 'hb-head', `PATCH · ${upper(e.switch)} · ${e.file}:${e.start}`));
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
    const pass = String(e.result).toLowerCase() === 'pass';
    queueTo(e.switch, 85, pass ? 'TEST PASSED' : 'TEST FAILED', `${e.name} · ${upper(e.result)}${typeof e.ms === 'number' ? ` · ${e.ms} ms` : ''}`, pass ? 'tested' : 'failed');
    const b = el('div', 'hb');
    b.appendChild(el('div', 'hb-head', `TEST · ${upper(e.switch)}`));
    const line = el('div', 'hb-title');
    line.append(el('span', '', `${e.name} … `), el('span', pass ? 'pass' : 'fail', `${upper(e.result)}${e.gate_reached ? ' · GATE REACHED' : ' · GATE NOT REACHED'}`),
      el('span', '', typeof e.ms === 'number' ? ` · ${e.ms} ms` : ''));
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
    queueTo(`order: ${e.order}`, 100, `UNTIL DAY ${e.expires_day}`, `${e.target}${e.case ? ' · from ' + e.case : ''}`, 'done');
    if (S.chiefId) {
      setShield(S.chiefId, true);
      const bk = BUILDINGS.chairman;
      stampAt(bk.x + bk.w / 2, bk.y + bk.h / 2 + 8, 'STANDING ORDER', 'admit', 3);
    }
    banner(`STANDING ORDER: ${upper(e.order).replace(/_/g, ' ')} · ${upper(e.target)}`, 3);
    ticker(`The Deputy orders ${e.order} on ${e.target}, until day ${e.expires_day}.`);
  };

  H.notebook = (e) => {
    if (typeof e.day === 'number') setDay(e.day);
    const id = e.id || `NB-${e.seq}`;
    const rec = ensureRecord(id, 'network', { filedNow: !e.recalled, subject: 'Intercepted traffic', text: e.line, day: e.day });
    if (!e.recalled) rec.prior = false;
    travel(sprite('folder'), [VESPER_AT, L.cab.network.front], 1.4, () => shelve(rec));
    radio(e.line, e.day, !!e.recalled);
    const row = el('div', 'nb-line');
    row.append(el('span', 'nb-day', typeof e.day === 'number' ? `DAY ${e.day}` : 'DAY ?'), el('span', '', e.line || ''));
    push('notebook', row);
    ticker(`Intercepted${e.recalled ? ', again' : ''}: "${e.line}"`);
  };

  H.memory_explain = (e) => {
    if (e.record) {
      const rec = ensureRecord(e.record, e.dataset || 'build_history', { subject: `decision · checkpoint ${e.checkpoint_id || '?'}`, text: e.excerpt, why: true });
      rec.why = true;
      shelve(rec);
      glowCabinet('build_history', 3);
      select('WHY DOES THIS GATE EXIST?', [rec], `${e.question || ''} · COGNEE ANSWERS FROM BUILD HISTORY · CHECKPOINT ${e.checkpoint_id || '?'}`);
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
    push('harden', b);
    typeText(ans, e.answer || '', 2.2);
    ticker(`Cognee answers why the gate exists, from checkpoint ${e.checkpoint_id}.`);
  };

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
    if (fn && view && typeof e.day === 'number') setDay(e.day);
    if (fn) fn(e);   // unknown types are ignored
    if (TRACE) (window.__cues = window.__cues || []).push([Date.now(), e.seq, e.run, e.type]);
    if (fn) view?.update(e);
    // A scripted run's events share a timestamp; on a map each needs time to be seen moving.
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
    if (L.moving) while (L.moving.firstChild) L.moving.removeChild(L.moving.firstChild);
    if (L.stamps) while (L.stamps.firstChild) L.stamps.removeChild(L.stamps.firstChild);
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
      const r = await fetch(`/events?since=${P.lastSeq}&run=${encodeURIComponent(RUN)}`, { cache: 'no-store' });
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
      case 'Escape':
        if (view) showPanel(null);
        $('ov-finale').hidden = true;
        if (P.reportOpen) toggleReport();
        break;
      default: return;
    }
    ev.preventDefault();
  });

  // ---------------------------------------------------------------- start
  S = freshState();
  S.mem = freshMemory();
  drawDistrict();
  drawCredits();
  showMode();
  showSource();
  window.cybersynTitles.ready.then(poll);
  setInterval(poll, 250);
  requestAnimationFrame(frame);
})();
