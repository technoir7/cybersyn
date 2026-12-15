/* The control desk, on every view: dials, lamps, toggles and push buttons. Every control presses
   the same key the keyboard does (one handler per page does the work, so they cannot disagree), and
   every lamp and needle is read from what the page shows, never set on its own. */
(() => {
  'use strict';
  const SVGNS = 'http://www.w3.org/2000/svg';
  const view = document.body.dataset.view;
  const plays = view !== 'plain';   // PLAIN has no playback clock: its time controls are marked off
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const sv = (tag, attrs, parent) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (parent) parent.appendChild(n);
    return n;
  };
  const press = (key) => dispatchEvent(new KeyboardEvent('keydown', { key }));

  const desk = el('div');
  desk.id = 'desk';
  desk.setAttribute('role', 'toolbar');
  desk.setAttribute('aria-label', 'control desk');

  // ---- the maker's plate
  const plate = el('div', 'd-plate');
  plate.append(el('b', '', 'PLANNING DESK'), el('span', '', 'MODEL 83 · NO. 0147'));
  desk.appendChild(plate);

  // ---- dials
  function dial(label, ticks) {
    const box = el('div', 'd-dial');
    const svg = sv('svg', { viewBox: '-30 -30 60 46', 'aria-hidden': 'true' }, null);
    sv('path', { d: 'M-25 6 A26 26 0 1 1 25 6', class: 'face' }, svg);
    ticks.forEach((t, i) => {
      const a = (-140 + (280 * i) / (ticks.length - 1)) * Math.PI / 180;
      sv('line', { x1: 19 * Math.sin(a), y1: -19 * Math.cos(a), x2: 23 * Math.sin(a), y2: -23 * Math.cos(a), class: 'tick' }, svg);
      const t2 = sv('text', { x: 13.5 * Math.sin(a), y: -13.5 * Math.cos(a) + 2.5, class: 'tl' }, svg);
      t2.textContent = t;
    });
    const needle = sv('line', { x1: 0, y1: 4, x2: 0, y2: -21, class: 'needle' }, svg);
    sv('circle', { r: 3, class: 'hub' }, svg);
    const read = el('span', 'd-read', '');
    box.append(svg, el('span', 'd-label', label), read);
    return { box, set(frac, text) { needle.setAttribute('transform', `rotate(${-140 + 280 * Math.max(0, Math.min(1, frac))})`); read.textContent = text; } };
  }
  const speedDial = dial('SPEED', ['1', '2', '3', '4']);
  const threatDial = dial('THREAT', ['0', '', '', '', '!']);
  speedDial.box.addEventListener('click', () => { if (plays) press(String((current.speed % 4) + 1)); });
  speedDial.box.title = 'speed: click for the next (keys 1-4)';
  desk.append(speedDial.box, threatDial.box);

  // ---- lamps
  const lampBank = el('div', 'd-lamps');
  const lamps = {};
  for (const [id, label] of [['run', 'RUN'], ['hold', 'HOLD'], ['live', 'LIVE'], ['rec', 'REC'], ['fail', 'FAIL'],
    ['naive', 'ACT I'], ['harden', 'HARDEN'], ['hardened', 'ACT II'], ['finale', 'FINALE']]) {
    const l = el('span', 'lamp');
    l.append(el('i', ''), el('span', '', label));
    lamps[id] = l;
    lampBank.appendChild(l);
  }
  desk.appendChild(lampBank);

  // ---- toggles
  function toggle(label, key, title) {
    const b = el('button', 'd-toggle');
    b.title = title;
    b.append(el('i', ''), el('span', '', label));
    b.addEventListener('click', () => { press(key); b.blur(); });
    desk.appendChild(b);
    return b;
  }
  const playToggle = toggle('PLAY', ' ', 'play / pause (SPACE)');
  const soundToggle = toggle('SOUND', 's', 'sound on / off (S)');

  // ---- push buttons
  const caps = el('div', 'd-caps');
  const buttons = [];
  for (const [label, key, cls, title, timeOnly] of [
    ['◀ ACT', 'ArrowLeft', '', 'previous act (←)', false], ['ACT ▶', 'ArrowRight', '', 'next act (→)', false],
    ['LIVE', 'l', 'red', 'start a live run on Novita (L)', false], ['REPLAY', 'p', '', 'replay from the start (P)', true],
    ['HARDEN', 'h', 'amber', 'the hardening act (H)', false], ['FINALE', 'f', 'amber', 'the finale (F)', true],
    ['RESET', '0', '', 'reset to the boot screen (0)', true], ['INTERCEPTS', 'n', '', 'intercepted communications (N)', true],
    ['ARCHIVE', 'a', '', 'every filing and recall (A)', true], ['INTEL', 'c', '', 'plug-in screening (C)', true],
    ['REPORT', 'r', '', 'the after-action report (R)', true],
  ]) {
    const b = el('button', `d-cap ${cls}`);
    b.title = title + (timeOnly && !plays ? ' · not in the PLAIN view' : '');
    b.disabled = timeOnly && !plays;
    b.appendChild(el('span', '', label));
    b.addEventListener('click', () => { press(key); b.blur(); });
    buttons.push(b);
    caps.appendChild(b);
  }
  desk.appendChild(caps);

  // ---- the view selector: the same links as the header switcher
  const views = el('div', 'd-views');
  views.appendChild(el('span', 'd-label', 'VIEW'));
  const links = [...document.querySelectorAll('[data-views] a')];
  for (const a of links) {
    const b = el('button', 'd-cap' + (a.classList.contains('on') ? ' on' : ''), a.textContent);
    b.title = `${a.textContent} view (W cycles)`;
    b.addEventListener('click', () => { location.href = a.href; });
    views.appendChild(b);
  }
  desk.appendChild(views);
  document.body.appendChild(desk);
  document.body.classList.add('has-desk');

  // ---- state, read from the page
  const current = { speed: 2, paused: false, sound: false };
  function read() {
    const mode = $('mode') ? $('mode').textContent : '';
    current.paused = mode.startsWith('❚❚');
    current.speed = Number((/(\d)×/.exec(mode) || [])[1] || current.speed);
    current.sound = /SOUND ON/.test(mode);
    const actText = ($('acttag') && $('acttag').textContent) || '';
    let act = /NAIVE/.test(actText) ? 'naive' : /HARDENING/.test(actText) ? 'harden' : /HARDENED/.test(actText) ? 'hardened' : null;
    if (view === 'plain') {
      const on = document.querySelector('#parts button.on');
      act = on ? (/RUN 1/.test(on.textContent) ? 'naive' : /HARDENING/.test(on.textContent) ? 'harden' : 'hardened') : null;
    }
    const finale = $('ov-finale') && !$('ov-finale').hidden;
    const live = document.body.dataset.live || 'idle';
    const fill = $('threat-fill');
    const threat = fill && fill.style.width ? parseFloat(fill.style.width) / 100 : null;

    if (plays) speedDial.set((current.speed - 1) / 3, `${current.speed}×`); else speedDial.set(0, 'OFF');
    if (threat === null) threatDial.set(0, '—');   // this view has no threat meter, so the needle rests
    else threatDial.set(threat, `${Math.round(threat * 100)}`);
    const set = (id, color) => { lamps[id].className = 'lamp' + (color ? ` on ${color}` : ''); };
    set('run', plays && !current.paused ? 'green' : '');
    set('hold', plays && current.paused ? 'amber' : '');
    set('live', live === 'live' ? 'red' : live === 'starting' ? 'amber' : live === 'done' ? 'green' : '');
    set('rec', live === 'live' || live === 'starting' || live === 'done' ? '' : 'green');
    set('fail', live === 'fallback' ? 'red' : '');
    for (const a of ['naive', 'harden', 'hardened']) set(a, !finale && act === a ? 'amber' : '');
    set('finale', finale ? 'amber' : '');
    playToggle.classList.toggle('up', plays && !current.paused);
    playToggle.lastChild.textContent = plays && current.paused ? 'PAUSED' : 'PLAY';
    playToggle.disabled = !plays;
    soundToggle.classList.toggle('up', current.sound);
    soundToggle.disabled = !plays;
  }
  read();
  setInterval(read, 250);
})();
