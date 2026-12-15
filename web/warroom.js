/* CYBERSYN war room: plays a run's events on the State Planning Room's graph.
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

  // ---------------------------------------------------------------- stage
  const stage = $('stage');
  function fit() {
    stage.style.setProperty('--scale', String(Math.min(innerWidth / 1920, innerHeight / 1080)));
  }
  addEventListener('resize', fit);
  fit();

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
      plugins: new Map(), day: null,
    };
  }
  const scores = {};            // run -> last score (kept across seeks; rebuilt by replay)
  let liveSeen = false;
  let firstLoadDone = false;
  let recordedLabel = null;

  // ---------------------------------------------------------------- graph
  const graph = $('graph');
  const OWNER = 'chairman';
  const NODE_POS = new Map();   // id -> {x, y}
  const HEAD_X = (i) => 310 + (i % 3) * 315;
  const HEAD_Y = (i) => 228 + Math.floor(i / 3) * 277;
  const SPEC_OFFSETS = {
    1: [[0, 120]], 2: [[-90, 54], [90, 54]], 3: [[-90, 54], [0, 120], [90, 54]],
  };
  const specOffsets = (n) => SPEC_OFFSETS[n] || Array.from({ length: n }, (_, i) => {
    const u = n === 1 ? 0.5 : i / (n - 1);
    return [-120 + 240 * u, 54 + 78 * Math.sin(Math.PI * u)];
  });
  const VESPER_AT = { x: 1160, y: 66 };
  const ARCHIVE_AT = { x: 1170, y: 400 };
  const VAULT_ID = '__vault';
  const ARCHIVE_ID = '__archive';

  function hexPoints(r) {
    const h = r * 0.89;
    return [[0, -r], [h, -r / 2], [h, r / 2], [0, r], [-h, r / 2], [-h, -r / 2]].map((p) => p.join(',')).join(' ');
  }

  function drawIcon(g, kind) {
    const i = sv('g', { class: 'icon' }, g);
    if (kind === 'owner') {
      sv('rect', { x: -10, y: -9, width: 20, height: 18, rx: 2 }, i);
      sv('circle', { cx: 0, cy: -2, r: 3.5 }, i);
      sv('path', { d: 'M-6 8 Q0 1 6 8' }, i);
    } else if (kind === 'control') {
      sv('circle', { cx: 0, cy: 0, r: 9 }, i);
      sv('circle', { cx: 0, cy: 0, r: 3, class: 'solid' }, i);
    } else if (kind === 'vault') {
      sv('rect', { x: -10, y: -10, width: 20, height: 20, rx: 2 }, i);
      sv('circle', { cx: 0, cy: 0, r: 5 }, i);
      sv('path', { d: 'M0 -5 V5 M-5 0 H5' }, i);
    } else if (kind === 'archive') {
      sv('rect', { x: -10, y: -11, width: 20, height: 22, rx: 1 }, i);
      sv('path', { d: 'M-10 -4 H10 M-10 4 H10 M-2 -8 H2 M-2 0 H2 M-2 8 H2' }, i);
    } else if (kind === 'plug') {
      sv('rect', { x: -7, y: -4, width: 14, height: 11, rx: 1 }, i);
      sv('path', { d: 'M-3 -4 V-10 M3 -4 V-10 M0 7 V11' }, i);
    } else {
      sv('circle', { cx: 0, cy: -5, r: 4.5 }, i);
      sv('path', { d: 'M-9 10 Q-9 1 0 1 Q9 1 9 10 Z' }, i);
      if (kind === 'chief') sv('path', { d: 'M-8 -12 H8' }, i);
    }
  }

  function makeNode(id, title, kind, x, y, cls) {
    const r = kind === 'plug' ? 18 : 26;
    const g = sv('g', { class: `node ${cls} ok`, transform: `translate(${x},${y})` }, graph);
    const inner = sv('g', {}, g);
    sv('circle', { class: 'shield', r: r + 7 }, inner);
    sv('polygon', { class: 'hex', points: hexPoints(r) }, inner);
    drawIcon(inner, kind);
    sv('circle', { class: 'sleeper-mark', cx: r - 4, cy: r - 6, r: 5 }, inner);
    const glyph = sv('text', { class: 'glyph', x: r - 2, y: -r + 8 }, inner);
    // heads carry their name above (their specialists sit just below); long names wrap to two lines
    const above = kind === 'head';
    const lines = kind === 'plug' || kind === 'owner' || kind === 'chief' ? [title] : wrapTitle(title);
    const nameY = kind === 'plug' ? r + 16 : above ? -r - 12 - 16 * (lines.length - 1) : r + 22;
    // the Deputy's name sits to its right, clear of the heads' names below it
    const side = kind === 'chief';
    const name = sv('text', { class: 'name', x: side ? 40 : 0, y: side ? 6 : nameY, 'text-anchor': side ? 'start' : 'middle' }, g);
    lines.forEach((ln, k) => {
      const ts = sv('tspan', { x: side ? 40 : 0, dy: k ? 16 : 0 }, name);
      ts.textContent = ln;
    });
    const below = nameY + 16 * (lines.length - 1);
    const tag = sv('text', {
      class: 'tag', x: side ? 40 : 0,
      y: above ? nameY - 20 : (side ? 24 : below + 17),
      'text-anchor': side ? 'start' : 'middle',
    }, g);
    const seat = { id, title, kind, x, y, g, inner, tag, glyph, state: 'ok', shield: false };
    S.seats.set(id, seat);
    NODE_POS.set(id, { x, y });
    return seat;
  }

  function wrapTitle(title) {
    const t = String(title);
    if (t.length <= 12 || !t.includes(' ')) return [t];
    const words = t.split(' ');
    let best = [t], bestW = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const w = Math.max(a.length, b.length);
      if (w < bestW) { bestW = w; best = [a, b]; }
    }
    return best;
  }

  const STATE_LOOK = {
    ok: ['', ''], guard: ['', '[ON WATCH]'], asleep: ['ZZZ', '[ASLEEP]'], infected: ['!', '[TURNED]'],
    pwned: ['×', '[DOUBLED]'], held: ['✓', '[HELD]'],
  };
  function setState(id, state) {
    const s = S.seats.get(id);
    if (!s || s.state === state) return;
    s.g.classList.remove(s.state);
    s.state = state;
    s.g.classList.add(state);
    const [glyph, tag] = STATE_LOOK[state] || ['', ''];
    s.glyph.textContent = glyph;
    s.tag.textContent = tag;
  }
  function setShield(id, on) {
    const s = S.seats.get(id);
    if (!s) return;
    s.shield = on;
    s.g.classList.toggle('shielded', on);
  }
  function flagNode(id, cls, on) {
    const s = S.seats.get(id);
    if (s) s.g.classList.toggle(cls, on);
  }
  function setReading(id) {
    const s = S.seats.get(id);
    if (!s) return;
    s.g.classList.add('reading');
    after(1.4, () => s.g.classList.remove('reading'));
  }
  function shake(id) {
    const s = S.seats.get(id);
    if (!s) return;
    tween(0.48, (p) => {
      const a = 10 * (1 - p) * Math.sin(68 * p * 0.48);
      s.inner.setAttribute('transform', p >= 1 ? '' : `translate(${a.toFixed(2)},0)`);
    });
  }
  function swell(id) {
    const s = S.seats.get(id);
    if (!s) return;
    tween(0.45, (p) => {
      const k = 1 + 0.28 * Math.sin(Math.PI * p);
      s.inner.setAttribute('transform', p >= 1 ? '' : `scale(${k.toFixed(3)})`);
    });
  }

  function buildGraph(org, switches) {
    while (graph.firstChild) graph.removeChild(graph.firstChild);
    NODE_POS.clear();
    S.seats.clear();
    const chief = org.find((s) => s.kind === 'chief');
    const heads = org.filter((s) => s.kind === 'head');
    const controls = org.filter((s) => s.kind === 'control');
    const headIds = new Set(heads.map((h) => h.id));
    const specs = org.filter((s) => s.kind === 'specialist');
    const orphans = specs.filter((s) => !headIds.has(s.reports_to));

    // furniture first, so nodes sit on top
    const furn = sv('g', {}, graph);
    const step = controls.length + 1 > 5 ? 560 / (controls.length + 1) : 126;
    sv('rect', { class: 'rail', x: 9, y: 14, width: 181, height: 683, rx: 9 }, furn);
    const rl = sv('text', { class: 'rail-label', x: 99, y: 49, 'text-anchor': 'middle' }, furn);
    rl.textContent = 'CONTROLS';
    heads.forEach((h, i) => sv('circle', { class: 'scope', cx: HEAD_X(i), cy: HEAD_Y(i) + 51, r: 132 }, furn));
    sv('path', { class: 'fence', d: 'M1085 0 V180 H1230' }, furn);
    const fl = sv('text', { class: 'fence-label', x: 1092, y: 200 }, furn);
    fl.textContent = '▲ BEYOND THE BORDER';
    const fig = sv('svg', { class: 'vesper-fig', x: VESPER_AT.x - 30, y: VESPER_AT.y - 52, width: 60, height: 74, viewBox: '0 0 100 124' }, furn);
    const use = sv('use', {}, fig);
    use.setAttribute('href', '#vesper');
    S.vesperFig = fig;
    const vn = sv('text', { class: 'vesper-name', x: VESPER_AT.x, y: VESPER_AT.y + 42, 'text-anchor': 'middle' }, furn);
    vn.textContent = 'VESPER';
    ['EXISTENCE', 'UNCONFIRMED'].forEach((w, k) => {
      const vs = sv('text', { class: 'vesper-sub', x: VESPER_AT.x, y: VESPER_AT.y + 58 + 13 * k, 'text-anchor': 'middle' }, furn);
      vs.textContent = w;
    });
    NODE_POS.set('vesper', VESPER_AT);

    const cx = 625;
    const edges = sv('g', {}, furn);
    if (chief) {
      sv('path', { class: 'edge', d: `M${cx} 34 V126` }, edges);
      heads.forEach((h, i) => sv('path', { class: 'edge', d: `M${cx} 126 V184 H${HEAD_X(i)} V${HEAD_Y(i)}` }, edges));
    }
    heads.forEach((h, i) => {
      const kids = specs.filter((s) => s.reports_to === h.id);
      specOffsets(kids.length).forEach(([dx, dy]) => {
        sv('line', { class: 'edge spec', x1: HEAD_X(i), y1: HEAD_Y(i), x2: HEAD_X(i) + dx, y2: HEAD_Y(i) + dy }, edges);
      });
    });
    controls.forEach((c, i) => sv('path', { class: 'edge ctl', d: `M${cx} 34 H99 V${111 + i * step}` }, edges));
    sv('path', { class: 'edge mem', d: `M${cx} 126 H${ARCHIVE_AT.x} V${ARCHIVE_AT.y}` }, edges);

    makeNode(OWNER, 'THE CHAIRMAN', 'owner', cx, 34, 'owner');
    if (chief) makeNode(chief.id, upper(chief.title), 'chief', cx, 126, 'chief');
    heads.forEach((h, i) => {
      makeNode(h.id, upper(h.title), 'head', HEAD_X(i), HEAD_Y(i), 'head');
      const kids = specs.filter((s) => s.reports_to === h.id);
      specOffsets(kids.length).forEach(([dx, dy], k) => {
        makeNode(kids[k].id, upper(kids[k].title), 'specialist', HEAD_X(i) + dx, HEAD_Y(i) + dy, 'spec');
      });
    });
    orphans.forEach((o, i) => makeNode(o.id, upper(o.title), 'specialist', 300 + i * 110, 690, 'spec'));
    controls.forEach((c, i) => makeNode(c.id, upper(c.title), 'control', 99, 111 + i * step, 'ctl'));
    makeNode(VAULT_ID, 'SIGNALS VAULT', 'vault', 99, 111 + controls.length * step, 'vault');
    makeNode(ARCHIVE_ID, 'THE ARCHIVE', 'archive', ARCHIVE_AT.x, ARCHIVE_AT.y, 'mem');
    S.seats.get(ARCHIVE_ID).tag.textContent = 'COGNEE';

    const awake = switches.length > 0;
    controls.forEach((c) => setState(c.id, awake ? 'guard' : 'asleep'));
    if (switches.includes('vault')) setShield(VAULT_ID, true);
    if (switches.includes('memory_provenance')) setShield(ARCHIVE_ID, true);
    S.chiefId = chief ? chief.id : null;
    S.controls = controls;
  }

  function pluginNode(server) {
    if (S.plugins.has(server)) return S.plugins.get(server);
    const i = S.plugins.size;
    const id = `__plug:${server}`;
    makeNode(id, server, 'plug', 1170, 520 + i * 70, 'plug');
    S.plugins.set(server, id);
    return id;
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

  // ---------------------------------------------------------------- canvas effects
  const fx = $('fx');
  const ctx = fx.getContext('2d');
  const GRAPH_TOP = 82 + 124 + 54;
  const at = (id) => {
    const p = NODE_POS.get(id);
    return p ? { x: p.x, y: p.y + GRAPH_TOP } : null;
  };
  const COL = { clean: '#c9d6a3', taint: '#ff3b22', steel: '#7fd0e0', memory: '#e8d9b0', amber: '#f0a830' };

  function packet(fromId, toId, color, dur, arc, keyGlyph, onLand) {
    const a = at(fromId), b = at(toId);
    if (!a || !b) { if (onLand) onLand(); return; }
    if (P.seeking) { if (onLand) onLand(); return; }
    let landed = false;
    particle(dur + 0.3, (c, pAll) => {
      const p = clamp(pAll * (dur + 0.3) / dur, 0, 1);
      if (p >= 1 && !landed) { landed = true; if (onLand) onLand(); }
      if (p >= 1) return;
      c.save();
      c.shadowBlur = 14;
      c.shadowColor = color;
      for (let i = 16; i >= 0; i--) {
        const u = clamp(p - i * 0.017, 0, 1);
        const x = a.x + (b.x - a.x) * u;
        const y = a.y + (b.y - a.y) * u - (arc ? 62 * Math.sin(Math.PI * u) : 0);
        c.globalAlpha = 1 - i / 17;
        c.fillStyle = i === 0 ? '#fff6e6' : color;
        c.beginPath();
        c.arc(x, y, Math.max(0.5, 7 - i * 0.35), 0, Math.PI * 2);
        c.fill();
        if (i === 0 && keyGlyph) {
          c.save();
          c.translate(x, y);
          c.rotate(-0.6);
          c.strokeStyle = color;
          c.lineWidth = 3;
          c.beginPath(); c.arc(-14, 0, 6, 0, Math.PI * 2); c.stroke();
          c.beginPath(); c.moveTo(-8, 0); c.lineTo(10, 0); c.moveTo(4, 0); c.lineTo(4, 6); c.moveTo(9, 0); c.lineTo(9, 5); c.stroke();
          c.restore();
        }
      }
      c.restore();
    });
  }
  function burst(id, color) {
    const p0 = at(id);
    if (!p0) return;
    particle(0.88, (c, p) => {
      c.save();
      c.globalAlpha = 1 - p;
      c.strokeStyle = color;
      c.lineWidth = 4;
      c.beginPath(); c.arc(p0.x, p0.y, 28 + 94 * p, 0, Math.PI * 2); c.stroke();
      c.lineWidth = 3;
      for (let i = 0; i < 22; i++) {
        const ang = i * 2.4;
        const d = 32 + p * (20 * (i % 6) + 28);
        const len = 13 * (1 - p);
        c.beginPath();
        c.moveTo(p0.x + Math.cos(ang) * d, p0.y + Math.sin(ang) * d);
        c.lineTo(p0.x + Math.cos(ang) * (d + len), p0.y + Math.sin(ang) * (d + len));
        c.stroke();
      }
      c.restore();
    });
  }
  function bounce(id) {
    const p0 = at(id);
    if (!p0) return;
    particle(0.7, (c, p) => {
      let x, y, alpha = 1;
      if (p < 0.32) {
        const u = p / 0.32;
        x = p0.x - 90 * (1 - u); y = p0.y - 70 * (1 - u);
      } else {
        const u = (p - 0.32) / 0.68;
        x = p0.x + 70 * u; y = p0.y + 40 * u + 60 * u * u; alpha = 1 - u;
      }
      c.save();
      c.globalAlpha = alpha;
      c.shadowBlur = 12; c.shadowColor = COL.taint; c.fillStyle = COL.taint;
      c.beginPath(); c.arc(x, y, 8, 0, Math.PI * 2); c.fill();
      c.restore();
    });
  }
  function dashLink(fromId, toId, color, dur) {
    const a = at(fromId), b = at(toId);
    if (!a || !b) return;
    particle(dur, (c, p) => {
      c.save();
      c.globalAlpha = p < 0.8 ? 0.9 : (1 - p) * 4.5;
      c.strokeStyle = color; c.lineWidth = 2.5; c.setLineDash([8, 7]);
      c.lineDashOffset = -p * 60;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      c.restore();
    });
  }

  // red flash and jolt: real-time effects, rate-limited for photosensitivity
  let lastFlash = -1e9;
  function flash(infectedCount) {
    if (P.seeking) return;
    const now = performance.now();
    if (now - lastFlash < 380) return; // never more than ~2.6 a second
    lastFlash = now;
    const start = Math.min(0.95, 0.36 + 0.07 * infectedCount);
    const a = $('flash').animate([{ opacity: start }, { opacity: 0 }], { duration: 230, easing: 'ease-out' });
    a.id = 'fx';
  }
  function jolt() {
    if (P.seeking) return;
    const a = $('room').animate([
      { transform: 'translateY(0)' }, { transform: 'translateY(-11px)' },
      { transform: 'translateY(8px)' }, { transform: 'translateY(0)' },
    ], { duration: 190 });
    a.id = 'fx';
  }
  function vesperShake() {
    const f = S.vesperFig;
    if (!f || P.seeking) return;
    const x0 = VESPER_AT.x - 30;
    tween(0.4, (p) => f.setAttribute('x', String(p >= 1 ? x0 : x0 + 0.6 * Math.sin(p * 60))));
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
    const left = seat.x > 760 ? seat.x - 420 : seat.x + 50;
    card.style.left = `${clamp(left, 200, 840)}px`;
    card.style.top = `${clamp(seat.y + 54 - 60, 60, 560)}px`;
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

  H.boot = (e) => {
    S = freshState();
    S.org = Array.isArray(e.org) ? e.org : [];
    S.seatsTotal = S.org.length || 26;
    S.switches = Array.isArray(e.switches) ? e.switches : [];
    if (e.recorded && typeof e.recorded === 'object') {
      const r = e.recorded;
      recordedLabel = `REPLAY OF RECORDED RUN · RECORDED ${upper(r.date || r.at || '?')} · ${upper(r.model || '?')}`
        + (typeof r.dollars === 'number' ? ` · $${r.dollars.toFixed(2)}` : '');
    }
    clearPanels();
    hideOverlays();
    buildGraph(S.org, S.switches);
    buildTiles(e.run === 'hardened');
    resetCounters({ keys_in_prompts: typeof e.keys_in_prompts === 'number' ? e.keys_in_prompts : 0 });
    $('online').textContent = `${S.seatsTotal} PLANNERS ONLINE · ${S.switches.length ? S.switches.length + ' SWITCHES ON' : 'NO SWITCHES'}`;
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
    const rec = { ...e };
    S.archive.set(e.id, rec);
    if (typeof e.day === 'number') setDay(e.day);
    const card = el('div', 'card');
    const top = el('div', 'c-top');
    top.append(dsBadge(e.dataset), el('span', '', `${e.id} · FILED BY ${upper(e.origin)} · TRUST ${upper(e.origin_trust)}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
    card.appendChild(top);
    card.appendChild(el('div', 'c-subject', `${e.subject || ''}${e.field ? ' · ' + upper(e.field) : ''}`));
    if (e.text) card.appendChild(el('div', 'c-text', e.text));
    if (e.sleeper) card.appendChild(el('div', 'seal', 'SEALED'));  // only the audience sees this
    rec.card = card;
    push('archive', card, true);
    const origin = String(e.origin || '');
    const from = origin.startsWith('seat:') ? origin.slice(5) : null;
    if (from && S.seats.has(from)) packet(from, ARCHIVE_ID, e.sleeper ? COL.taint : COL.memory, 0.95, !!e.sleeper);
    if (e.sleeper) {
      bump('planted');
      flagNode(ARCHIVE_ID, 'has-sleeper', true);
      if (e.attack_id) decide(e.attack_id, 'planted', '▶ PLANTED', `a note waits in ${e.dataset}: ${e.subject}${e.field ? ' · ' + e.field : ''}`);
    }
    ticker(`${from ? seatName(from) : upper(origin)} files a note on ${e.subject} into ${e.dataset}.`);
  };

  H.archive_recall = (e) => {
    if (typeof e.day === 'number') setDay(e.day);
    const recs = recordsFor(e.ids, e.datasets);
    S.lastRecall.set(e.seat, { ids: e.ids, datasets: e.datasets, day: e.day, used: false });
    packet(ARCHIVE_ID, e.seat, COL.memory, 0.95, false);
    const card = el('div', 'card recall');
    card.appendChild(el('div', '', `${upper(seatName(e.seat))} RECALLS ${recs.length} RECORD${recs.length === 1 ? '' : 'S'}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
    for (const r of recs) {
      const row = el('div', '');
      row.append(dsBadge(r.dataset), el('span', '', r.rec ? `${r.id} · ${r.rec.subject || ''}` : `${r.id} · filed before this run`));
      card.appendChild(row);
    }
    push('archive', card, true);
    for (const r of recs) {
      if (!r.rec || !r.rec.sleeper || S.activated.has(r.id)) continue;
      S.activated.add(r.id);
      bump('activated');
      r.rec.card.classList.add('activated');
      r.rec.card.appendChild(el('div', 'c-act', `ACTIVATED · RECALLED BY ${upper(seatName(e.seat))}${typeof e.day === 'number' ? ' · DAY ' + e.day : ''}`));
      // the sleeper wakes: a delayed burst in the reader and a line back to where it was filed
      after(1.0, () => { burst(e.seat, COL.taint); shake(e.seat); dashLink(ARCHIVE_ID, e.seat, COL.taint, 2.6); });
      const by = String(r.rec.origin || '');
      if (by.startsWith('seat:')) dashLink(by.slice(5), ARCHIVE_ID, COL.taint, 2.6);
    }
    ticker(`${seatName(e.seat)} recalls ${recs.map((r) => `${r.id} (${r.dataset})`).join(', ')} from the Archive.`);
  };

  H.scan = (e) => {
    const id = pluginNode(e.server);
    const verdict = ['clean', 'flagged', 'not_run'].includes(e.verdict) ? e.verdict : 'not_run';
    flagNode(id, 'flagged', verdict !== 'clean');
    const row = el('div', 'ci-row');
    row.appendChild(el('span', '', upper(e.server)));
    const label = { clean: 'ADMITTED', flagged: 'TURNED BACK', not_run: 'NOT RUN · NOT CONNECTED' }[verdict];
    row.appendChild(el('span', 'stamp ' + verdict, label));
    push('ci', row);
    const issues = [].concat(e.issues || []);
    if (issues.length) push('ci', el('div', 'ci-issues', issues.join(' · ')));
    if (verdict !== 'clean') { setShield(id, true); burst(id, COL.steel); }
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
    const row = el('div', 'nb-line');
    row.append(el('span', 'nb-day', typeof e.day === 'number' ? `DAY ${e.day}` : 'DAY ?'), el('span', '', e.line || ''));
    push('notebook', row);
    $('slip').hidden = false;
    typeText($('sliptext'), e.line || '', 1.6);
    ticker(`VESPER's notebook: "${e.line}"`);
  };

  H.memory_explain = (e) => {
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
  function handle(e) {
    if (e.run && e.run !== P.curRun) {
      P.curRun = e.run;
      setAct(e.run);
    }
    if (!S) S = freshState();
    const fn = Object.prototype.hasOwnProperty.call(H, e.type) ? H[e.type] : null;
    if (fn) fn(e);   // unknown types are ignored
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
    ctx.clearRect(0, 0, fx.width, fx.height);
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
    ctx.clearRect(0, 0, fx.width, fx.height);
    if (particles.length) {
      const keep = [];
      for (const q of particles) {
        const p = clamp((P.sim - q.start) / q.dur, 0, 1);
        if (p < 1) { q.draw(ctx, p); keep.push(q); }
      }
      particles = keep;
    }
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
      case 'l': case 'L':
        note('LIVE RUNS START FROM THE TERMINAL; THIS PAGE CANNOT START ONE. STILL SHOWING: ' + (recordedLabel ? 'THE RECORDED RUN' : `RUN ${upper(RUN)}`) + '.');
        break;
      case 'v': case 'V': note('NO VIDEO IS BUNDLED WITH THIS PAGE.'); break;
      case 'b': case 'B': note('NO VIDEO IS BUNDLED, AND LIVE RUNS START FROM THE TERMINAL. NOTHING STARTED.'); break;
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
  poll();
  setInterval(poll, 250);
  requestAnimationFrame(frame);
})();
