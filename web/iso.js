'use strict';
/* Night shift. Only the projection, drawing and instruments live here.
   warroom.js owns the event log and drives the sprites on its simulation clock. */
window.isoDistrict = function ({
  map, sv, el, $, layers: L, buildings, cabinets, buildingOf, selectCabinet,
  state, playback, queueItem,
}) {

  // A block is 230 units on either axis. Streets bisect adjacent blocks.
  const blocks = {
    control: [-230, -230, 'MINISTRY OF OVERSIGHT'],
    state_bank: [-230, 0, 'MINISTRY OF SOUND MONEY'],
    chairman: [0, -230, "CHAIRMAN’S TOWER"],
    broadcasting: [-230, 230, 'MINISTRY OF APPROVED INFORMATION'],
    archive: [0, 0, 'MINISTRY OF MEMORY'],
    foreign_trade: [230, -230, 'MINISTRY OF EXTERNAL TRADE'],
    petitions: [0, 230, 'MINISTRY OF GRIEVANCES'],
    industry: [230, 0, 'MINISTRY OF PRODUCTION'],
    prices: [230, 230, 'MINISTRY OF CORRECT PRICES'],
  };
  const project = (u, v, z = 0) => ({ x: u - v, y: (u + v) / 2 - z });
  const world = (u, v, z = 0) => ({ u, v, x: 600 + u - v, y: 341 + (u + v) / 2 - z });
  const gate = world(-115, 345);
  const east = world(345, -295);
  const outside = world(-115, 454);
  const vault = world(-162, -6, 30);
  const door = id => {
    const [u, v] = blocks[id];
    return world(u, v + (id === 'archive' ? 76 : 62));
  };

  // Walk to the next parallel street, turn onto a cross street and
  // approach the destination from its front. The gate is on a cross street.
  function route(a, b) {
    const lane = p => p === gate || p === east ? p.v : Math.ceil((p.v - 115) / 230) * 230 + 115;
    const av = lane(a), bv = lane(b);
    const turn = a === gate ? gate.u : b === gate ? gate.u : b === east ? east.u
      : a.u + (a.u < b.u ? 115 : -115);
    if (av === bv) return [a, world(a.u, av), world(b.u, bv), b];
    return [a, world(a.u, av), world(turn, av), world(turn, bv), world(b.u, bv), b];
  }
  function toCabinet(from, ds) {
    const target = L.cab[ds].front;
    if (ds === 'network') return [...route(from, gate), target];
    if (from.aisle) return [from, target];
    const entry = door('archive');
    return [...route(from, entry), world(0, 36), target];
  }

  // Seed the lights and surface wear so seeking never rebuilds a different city.
  let seed;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const group = (g, transform = '', cls = '') => sv('g', { transform, class: cls }, g);
  const at = (g, { x, y }, cls) => group(g, 'translate(' + x + ' ' + y + ')', cls);
  const rect = (g, x, y, width, height, fill, attrs) => sv('rect', { x, y, width, height, fill, ...attrs }, g);
  const path = (g, d, fill, stroke = 'none', w = 1) => sv('path', { d, fill, stroke, 'stroke-width': w }, g);
  const line = (g, d, stroke, w) => path(g, d, 'none', stroke, w);
  const oval = (g, cx, cy, rx, ry, fill) => sv('ellipse', { cx, cy, rx, ry, fill }, g);
  const title = (g, text) => { sv('title', {}, g).textContent = text; };
  function text(g, x, y, content, size = 12, fill = '#e9d5ab') {
    const node = sv('text', { x, y, 'font-size': size, 'font-weight': 'bold', 'text-anchor': 'middle', fill }, g);
    node.textContent = content;
    return node;
  }
  // Local drawing planes: pavement, and the two street-facing elevations.
  const ground = g => group(g, 'matrix(1 .5 -1 .5 0 0)');
  const front = (g, v) => group(g, 'matrix(1 .5 0 1 ' + -v + ' ' + v / 2 + ')');
  const side = (g, u) => group(g, 'matrix(1 -.5 0 1 ' + u + ' ' + u / 2 + ')');
  const concrete = ['#606c6b', '#515b58', '#323f40'];
  const steel = ['#5b6c6b', '#394747', '#202d30'];
  const stone = ['#828579', '#636860', '#394341'];
  const tar = ['#303b40', '#222d32', '#161f25'];
  const ochre = ['#736758', '#63574a', '#393734'];
  function block(g, u, v, w, d, h, z = 0, palette = concrete) {
    const { x, y } = project(u, v, z);
    const a = x - (w + d) / 2, b = x + (w + d) / 2;
    const bottom = y + (w + d) / 4;
    const left = a + ',' + (bottom - w / 2);
    const right = b + ',' + (bottom - d / 2);
    const tip = (a + w) + ',' + bottom;
    path(g, 'M' + left + ' L' + tip + 'v-' + h + 'l-' + w + ' -' + w / 2 + 'Z', palette[1]);
    path(g, 'M' + right + ' L' + tip + 'v-' + h + 'l' + d + ' -' + d / 2 + 'Z', palette[2]);
    const roof = 'M' + a + ' ' + (bottom - w / 2 - h) + 'l' + w + ' ' + w / 2 + ' ' + d + ' -' + d / 2;
    path(g, roof + 'l-' + w + ' -' + w / 2 + 'Z', palette[0]);
    line(g, roof, '#ccd5c948', .9);
    line(g, 'M' + left + ' L' + tip + ' ' + right, '#080d1199');
  }
  // Work in the wall plane. Batch the irregular edges into a few paths per
  // elevation so even the distant tenements can have individual panel joints.
  function plaster(g, w, top, bottom, bay = 17, storey = 14) {
    const left = -w / 2, height = bottom - top;
    let seams = '', runoff = '', rust = '', flakes = '';
    for (let x = left + bay; x < w / 2; x += bay) seams += `M${x} ${top}v${height}`;
    for (let y = top + storey; y < bottom; y += storey) seams += `M${left} ${y}h${w}`;
    for (let i = 0; i < w / 4; i++) {
      const x = Math.floor(left + random() * (w - 4));
      const len = Math.floor(height * (.06 + random() * .66));
      runoff += `M${x} ${top}h${1 + i % 4}l-1 ${len} -1 -${len * .6}Z`;
      const y = bottom - Math.floor(random() * height);
      flakes += `M${x} ${y}l2 -1 2 1h-2l-1 ${i % 4}Z`;
      if (i % 4 === 0) rust += `M${x} ${top}h2l-1 ${len}Z`;
    }
    line(g, seams, '#aab1a534', 1.7);
    line(g, seams, '#101b1c9c', .85);
    path(g, runoff, '#0e191a4d');
    path(g, rust, '#76381fa8');
    path(g, flakes, '#c1b8a14a');
    if (height > 32) {
      const peeling = at(g, { x: w / 2 - 21, y: bottom - 12 });
      path(peeling, 'M0 0l5 -6 1 3 2 -2 3 2 4 -2 1 4 -5 2 -5 4 -3 -4Z', '#a69d8657');
      path(peeling, 'M1 0l5 -3 5 2 4 -2 -3 3 -4 1 -2 3Z', '#291e1694');
      line(peeling, 'M5 -4l-3 -4 3 -5 -5 -4m5 4 5 -1', '#131d1f99', .8);
    }
    path(g, 'M0 0l3 -4 4 1 4 -6 3 1 3 -2 -1 5 6 1 2 4Z', '#20252497')
      .setAttribute('transform', `translate(${left + 4} ${bottom})`);
    rect(g, left, top, w, height, 'url(#damp)');
  }
  function windows(g, width, rows, cols, z, pitch = 14, chance = .105) {
    const step = (width - 8) / cols;
    let sills = '', streaks = '', frames = '', boards = '';
    for (let r = 0; r < rows; r++) {
      const y = -z + pitch * r;
      for (let i = 0; i < cols; i++) {
        const x = -width / 2 + 6 + step * i, w = step - 4;
        const pane = random();
        const lit = pane < chance;
        rect(g, x, y, w, 7, lit ? (random() < .5 ? '#b29056' : '#cbbc83') : '#0e181c',
          { stroke: '#212a29', 'stroke-width': 1, opacity: lit ? .91 : .65 + random() * .35 });
        frames += `M${x} ${y + 2}h${w}M${x + w * .6} ${y}v7`;
        sills += `M${x - 1} ${y + 8}h${w + 2}`;
        if (pane > .955) boards += `M${x - 1} ${y + 6}l${w + 2} -5M${x} ${y + 1}l${w} 6`;
        else if (pane > .92) path(g, `M${x} ${y}l3 4 1 -3 2 6h-6Z`, '#050a0b');
        if (pane > .58) streaks += `M${x} ${y + 8}h3l-1 ${3 + i % 8} -1 -4Z`;
      }
    }
    line(g, frames, '#0b101288', .85);
    path(g, streaks, '#69361f9e');
    line(g, sills, '#b3b5a575', 1.25);
    line(g, boards, '#775c41', 1.8);
  }
  function vent(g, u, v, z) {
    block(g, u, v, 20, 16, 9, z, steel);
    const p = project(u, v, z + 9);
    oval(g, p.x, p.y, 8, 4, '#182026');
    oval(g, p.x, p.y, 5, 2.5, '#4c5659');
    for (let i = 0; i < 3; i++) line(g, 'M' + (p.x - 16) + ' ' + (p.y + i * 2 + 2) + 'l15 7.5', '#142024');
  }
  function entry(g, v, z = 0) {
    const f = front(g, v);
    rect(f, -11, -z - 19, 22, 19, '#111719');
    for (const x of [-9, 1]) rect(f, x, -z - 17, 8, 13, '#484a3f');
    line(f, 'M-2 -9h4', '#aaa387', 2);
    block(g, 0, v + 4, 29, 10, 3, z + 19, steel);
    oval(f, 0, -z - 15, 24, 21, 'url(#aura)').setAttribute('opacity', .2);
    rect(f, -5, -z - 21, 10, 2, '#bda065');
  }
  function beacon(g, x, y) {
    oval(g, x, y, 8, 8, 'url(#beacon)');
    oval(g, x, y, 1.65, 1.65, '#b84637');
  }
  function roof(g, w, d, z) {
    block(g, 0, 0, w + 4, d + 4, 5, z, concrete);
    block(g, 0, 0, w - 6, d - 6, 1, z + 5, tar);
    const p = ground(at(g, { x: 0, y: -z - 6 }));
    for (let i = -w / 2 + 15; i < w / 2 - 4; i += 14) rect(p, i, -d / 2 + 4, 1, d - 8, '#151e236e');
    for (let i = 0; i < 10; i++) {
      const x = (random() - .5) * (w - 38), y = (random() - .5) * (d - 38);
      rect(p, x, y, 12, 6 + random() * 12, i % 2 ? '#10191a80' : '#65706c59', { stroke: '#121d1f' });
    }
    path(p, 'M-46 -37h21l-3 3 5 2 -18 2 -2 8 -3 -4ZM56 28l-3 -4 -1 7 -13 2 -1 3h18Z', '#a0aba374');
    block(g, -w / 4, -d / 5, 31, 24, 13, z + 6, steel);
    vent(g, w / 5, -d / 5, z + 6);
    vent(g, w / 5, -d / 5 + 21, z + 6);
  }
  function rooftopPipes(g, z) {
    const pipes = ground(at(g, { x: 0, y: -z }));
    for (const v of [12, 17]) {
      const pipe = 'M-31 -2V' + v + 'H-13V31H41';
      line(pipes, pipe, '#111b20', 4);
      line(pipes, pipe, '#677477', 2);
    }
    for (let i = 0; i < 3; i++) rect(pipes, -3 + i * 16, 28, 3, 6, '#969486');
  }
  function aerial(g, u, v, z) {
    const a = at(g, project(u, v, z));
    line(a, 'M-14 -5L0 -26 16 6M-7 -4L0 -15', '#182324a3', .8);
    line(a, 'M0 0V-34M-13 -35l26 9M-8 -23l16 5M4 -32v8M-6 -36v8', '#141d20', 1.7);
    line(a, 'M1 -2v-28M-13 -36l26 9', '#939991', .65);
  }
  function railing(g, u, v, z, length) {
    const f = front(at(g, project(u, v, z)), 0);
    let bars = `M0 -10h${length}M0 -5h${length}`;
    for (let i = 0; i <= length; i += 10) {
      bars += `M${i} 0v-11`;
      path(f, `M${i - 1} 0h3l-2 ${5 + i % 7}Z`, '#683520a6');
    }
    line(f, bars, '#161f20', 1.4);
    line(f, `M0 -11h${length}`, '#8a9186', .7);
  }
  function pole(g, u, v, z, kind) {
    const post = at(g, project(u, v, z));
    line(post, 'M0 0v-39', '#11191b', 3);
    line(post, 'M1 -1v-37', '#81877e');
    line(post, 'M-4 -31h8M-4 -34h8', '#5b6156', 2);
    if (kind === 'speaker') {
      for (const flip of [1, -1]) {
        const horn = group(post, `scale(${flip} 1)`);
        path(horn, 'M0 -39H6L15 -43V-29L6 -35H0Z', '#878a7c', '#1d2625');
        oval(horn, 15, -36, 3.5, 7, '#1d2625').setAttribute('stroke', '#8f9083');
      }
    } else if (kind === 'camera') {
      path(post, 'M0 -41l17 6 -3 7 -17 -6Z', '#9ba199', '#0d1518');
      path(post, 'M10 -35l6 2 -2 5 -6 -2Z', '#1b2426');
      line(post, 'M-4 -42l23 8', '#424c4b', 2);
      line(post, 'M-2 -35q-7 9 2 12', '#090f0f');
    } else {
      rect(post, -8, -43, 16, 9, '#142124');
      path(post, 'M-6 -37L-62 11Q-43 24 7 16L6 -37Z', 'url(#beam)').setAttribute('opacity', .52);
      oval(post, -26, 14, 60, 22, 'url(#flood)').setAttribute('opacity', .65);
      oval(post, 0, -38, 29, 23, 'url(#flood)');
      rect(post, -6, -40, 12, 4, '#e1f2fa');
    }
  }
  function plume(g, p, dense) {
    const smoke = at(g, p, dense ? 'damage' : 'coal');
    if (dense) {
      oval(smoke, 0, 0, 36, 13, 'url(#soot)');
      path(smoke, 'M-14 1l5 -4 7 2 5 -4 11 6 -9 4Z', '#783324');
      line(smoke, 'M-11 1l4 -1m5 2 4 -1m4 -1 3 1', '#bf6837', 2);
    }
    const clouds = group(smoke, '', 'clouds');
    for (let i = 0; i <= 14; i++) {
      const r = (dense ? 10 : 6) + i * 2.4;
      const x = i * (i * .55 + 1), y = -6 - 19 * Math.log(i + 1) + 4 * Math.sin(i + p.x);
      oval(clouds, x, y, r * 1.35, r, 'url(#soot)').setAttribute('opacity', (dense ? 1 : .55) * (1 - i / 15));
    }
    return smoke;
  }
  function bank(g) {
    block(g, 0, 0, 146, 114, 8, 0, stone);
    block(g, 0, -7, 136, 90, 66, 8, stone);
    plaster(front(g, 38), 136, -74, -8);
    plaster(side(at(g, project(0, -7)), 68), 90, -74, -8);
    windows(front(g, 38), 136, 2, 10, 60, 18);
    const flank = side(g, 68);
    windows(flank, 90, 1, 8, 68);
    // Recessed vault with locking wheel, hinge plates and radial bolts.
    rect(flank, -22, -52, 55, 44, '#20292b');
    for (const [r, c] of [[22, '#8e998e'], [20, '#262f32'], [17, '#6a736d'], [12, '#333b38'], [9, '#1b2629']]) {
      oval(flank, 6, -30, r, r, c);
    }
    for (let angle = 0; angle < 360; angle += 45) {
      const h = group(flank, 'translate(6 -30) rotate(' + angle + ')');
      rect(h, -1, -10, 2, 10, '#b1a684');
      rect(h, -1, -16, 2, 2, '#1b2223');
    }
    for (const y of [-44, -24]) rect(flank, 23, y, 8, 7, '#8b9184');
    entry(g, 38, 8);
    for (let i = 0; i < 4; i++) block(g, 0, 68 - i * 3, 60, 6, 2, 2 * i, stone);
    for (const u of [-60, -42, -23, 23, 42, 60]) {
      block(g, u, 50, 13, 13, 5, 8, stone);
      block(g, u, 50, 9, 9, 43, 13, ['#9a9988', '#7c8075', '#434c49']);
      block(g, u, 50, 14, 14, 5, 56, stone);
    }
    block(g, 0, 49, 143, 21, 14, 61, stone);
    plaster(front(g, 60), 142, -75, -61, 26);
    text(front(g, 60), 0, -64, 'SOUND MONEY', 11, '#d2c6a3');
    roof(g, 144, 115, 75);
    railing(g, -67, 57, 81, 60);
    aerial(g, -51, -32, 81);
    block(g, 0, 3, 61, 45, 10, 81, steel);
    block(g, 0, 3, 52, 36, 5, 91, tar);
    for (let i = -20; i <= 20; i += 8) block(g, i, 3, 4, 32, 1, 96, stone);
  }
  function chairman(g) {
    block(g, 0, 0, 148, 114, 34, 0, concrete);
    plaster(front(g, 57), 148, -34, 0);
    windows(front(g, 57), 148, 1, 12, 30);
    windows(side(g, 74), 114, 1, 10, 30);
    entry(g, 57);
    block(g, 0, 0, 153, 119, 5, 34, steel);
    block(g, 0, 0, 132, 100, 111, 39, ['#606965', '#646b63', '#4d5350']);
    const facade = front(g, 50);
    plaster(facade, 132, -150, -39, 16.5, 15);
    for (const x of [-51, 51]) {
      const recess = at(facade, { x, y: 0 });
      rect(recess, -10, -147, 20, 108, '#253130');
      windows(recess, 24, 7, 1, 144, 15, .14);
    }
    for (const x of [-64, -40, -30, 30, 40, 64]) block(g, x, 51, 4, 5, 111, 39, concrete);
    // Old paint survives in the pores of the concrete, under the rain marks.
    const end = side(g, 66);
    path(end, 'M-45 -131h88v10h-88ZM-45 -65h88v4h-88Z', '#78382ca3');
    const mural = group(end, '', 'mural');
    for (const [i, word] of ['EL PLAN', 'NO SE', 'EQUIVOCA'].entries()) {
      const paint = text(mural, 0, -104 + i * 17, word, 16, '#b8ac8e');
      paint.setAttribute('textLength', [67, 49, 84][i]);
      paint.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
    plaster(end, 100, -150, -39, 20, 15);
    block(g, 0, 0, 136, 104, 5, 150, steel);
    block(g, 0, 0, 128, 96, 1, 155, tar);
    block(g, 0, 0, 51, 27, 9, 156);
    vent(g, 35, 14, 156);
    aerial(g, -29, 29, 156);
    railing(g, 4, 50, 156, 60);
  }
  function office(g, id) {
    const radio = id === 'broadcasting', mail = id === 'petitions', price = id === 'prices';
    const w = radio ? 104 : 128, d = radio ? 82 : 92;
    const z = mail ? 56 : price ? 40 : 52;
    block(g, 0, 0, w + 6, d + 6, 6, 0, tar);
    block(g, 0, 0, w, d, z - 6, 6, mail ? ochre : concrete);
    const f = front(g, d / 2);
    plaster(f, w, -z, -6, (w - 8) / 5, 13);
    plaster(side(g, w / 2), d, -z, -6, d / 7, 13);
    windows(f, w, price ? 1 : 2, 10, z - 5, 13);
    windows(side(g, w / 2), d, price ? 2 : 3, 7, z - 5, 13);
    entry(g, d / 2);
    roof(g, w, d, z);
    rooftopPipes(g, z + 7);
    if (mail || price) aerial(g, -48, 26, z + 6);
    if (radio || id === 'control') pole(g, 42, 6, z + 6, 'speaker');
    if (!radio) railing(g, 8, d / 2, z + 6, 50);
    if (mail) {
      for (const x of [-56, -37, -19, 19, 37, 56]) block(g, x, 48, 5, 6, 51, 5, stone);
      block(g, 0, 51, 54, 12, 14, 23, ochre);
      const sign = front(g, 57);
      rect(sign, -10, -36, 20, 12, '#b69d6a');
      line(sign, 'M-10 -36L0 -29 10 -36', '#6b3928', 2);
      for (const u of [38, 49, 60]) block(g, u, 65, 8, 8, 14, 0, ochre);
    }
    if (price || id === 'foreign_trade') {
      block(g, 0, 0, 73, 52, 22, z + 6, steel);
      windows(front(g, 26), 73, 1, 7, z + 23);
      windows(side(g, 36.5), 52, 1, 5, z + 23);
      block(g, 0, 0, 77, 56, 4, z + 28);
      const pad = ground(at(g, { x: 0, y: -z - 32 }));
      for (let i = -32; i < 36; i += 8) rect(pad, i, -26, 1, 52, '#252e34');
      if (price) {
        vent(g, -12, -9, z + 32);
        vent(g, 12, -9, z + 32);
      } else {
        block(g, -9, 0, 29, 19, 8, z + 32, tar);
        for (const u of [-18, -9, 0]) {
          block(g, u, 0, 6, 6, 26, z + 40, ochre);
          block(g, u, 0, 8, 8, 3, z + 66, tar);
        }
      }
      if (!price) plume(g, project(-9, 0, z + 69), false);
      for (const u of [-58, -27, 27, 58]) block(g, u, 45, 6, 9, z, 0, steel);
    }
    if (radio || id === 'control') {
      const mast = at(g, { x: -4, y: -z - 6 });
      const h = radio ? 134 : 17;
      line(mast, 'M-52 7L0 -' + h + ' 62 3', '#828c8866');
      for (let i = 0; i < h; i += 15) {
        const r = 15 * (1 - i / h), t = Math.max(0, r - 1.7), c = i % 30 ? '#744036' : '#8b938b';
        const m = at(mast, { x: 0, y: -i });
        line(m, 'M-' + r + ' 0L' + t + ' -15H-' + t + 'L' + r + ' 0', c, 1.4);
        line(m, 'M-' + r + ' 0L-' + t + ' -15 M' + r + ' 0L' + t + ' -15', c, 2.6);
      }
      line(mast, 'M0 0V-' + (h + 14), '#727e83', 2);
      beacon(mast, 0, -h - 14);
      if (radio) {
        beacon(mast, -9, -60);
        line(mast, 'M-15 -94h30M-11 -103h22M-9 -112h18', '#cfc2a6', 2);
        path(g, 'M18 -65Q42 -54 48 -86Z', '#a8b1ad');
        line(g, 'M34 -67L26 -85', '#121b21', 2);
      }
    }
  }

  function truck(g, marked, stolen, rear = false) {
    oval(g, 0, 1, 29, 11, '#07090bbb');
    const body = ['#737760', '#515843', '#343d33'];
    const bed = rear ? 7 : -7, driver = rear ? -16 : 16;
    block(g, 0, 0, 17, 43, 6, 3, tar);
    block(g, 0, driver, 17, 11, 13, 9, body);
    const cabWindow = side(g, 8.5);
    rect(cabWindow, -driver - 4, -20, 8, 6, '#111e20');
    line(cabWindow, `M${-driver - 4} -19h7`, '#91a4a0');
    block(g, 0, bed, 18, 29, 4, 9, body);
    // The canvas sags between the five hoops. Keep its silhouette in both views.
    const cover = side(g, 9);
    const x = -bed - 14.5;
    path(cover, `M${x} -11v-11l-15 -15h29l15 15v11Z`, 'url(#canvas)');
    for (let i = 0; i <= 28; i += 7) {
      line(cover, `M${x + i} -11v-10q0 -3 -3 -6l-11 -10`, '#212c23', 1.6);
      line(cover, `M${x + i + 1} -14v-8l-2 -4 -11 -11`, '#9ea187', .8);
      if (i < 28) line(cover, `M${x + i} -20q3 10 7 0`, '#323a2f');
    }
    const flap = front(g, bed + 14.5);
    path(flap, 'M-9 -11V-22Q0 -30 9 -22V-11Z', '#49503d', '#283127');
    if (rear) {
      line(flap, 'M-6 -12v-9q6 -5 12 0v9M0 -23v11', '#222e25');
      for (const k of [-7, 4]) rect(flap, k, -10, 3, 2, '#a63725');
    } else {
      const cab = front(g, 21.5);
      rect(cab, -8, -20, 16, 6, '#152125');
      line(cab, 'M-7 -19H7M0 -20v6', '#819590');
      rect(cab, -4, -12, 8, 5, '#212a2a');
      line(cab, 'M-3 -10h6M-3 -8h6', '#52594e');
      for (const k of [-6, 6]) {
        rect(cab, k - 1.5, -11, 3, 2.5, '#dbc38d');
        oval(cab, k, -10, 7, 7, 'url(#aura)').setAttribute('opacity', .38);
        oval(g, k - 35, 16 + k / 2, 16, 5, 'url(#aura)').setAttribute('opacity', .23);
      }
    }
    const tires = side(g, 9);
    for (const k of rear ? [15, -10, -17] : [-15, 10, 17]) {
      oval(tires, k, -5, 4.5, 5.5, '#090e11');
      oval(tires, k, -5, 2.3, 3, '#51574b');
    }
    if (marked) text(tires, -bed, -12, '$', 13, '#d4cba8');
    if (marked || stolen) rect(tires, x + 2, -21, 6, 6, '#a02c21', { stroke: '#bc6f51' });
  }
  function depot(g) {
    const lot = ground(g);
    rect(lot, -84, -74, 168, 147, '#242f33');
    for (let i = -72; i < 68; i += 30) rect(lot, i, 12, 1, 56, '#b09257');
    block(g, 0, -34, 150, 73, 41, 0, steel);
    const f = front(g, 3);
    plaster(f, 150, -41, 0, 30);
    for (let i = -60; i <= 60; i += 30) {
      rect(f, i - 11, -25, 22, 25, '#161f26');
      for (let j = 0; j < 4; j++) rect(f, i - 10, -24 + 3 * j, 20, 2, '#536065');
      if (i !== 0) continue;
      rect(f, i - 5, -30, 10, 2, '#dcc584');
      oval(f, i, -28, 25, 28, 'url(#aura)').setAttribute('opacity', .42);
    }
    for (let i = -50; i <= 50; i += 50) {
      block(g, i, -34, 49, 77, 4, 41, concrete);
      block(g, i, -34, 38, 70, 6, 45, steel);
      block(g, i, -34, 22, 70, 3, 51, tar);
      for (let j = -57; j < -8; j += 8) block(g, i, j, 16, 6, 1, 54, stone);
    }
    const flank = side(at(g, project(75, -34)), 0);
    for (let i = -34; i <= 34; i += 4) rect(flank, i, -39, 1, 38, '#0e181d');
    text(flank, 0, -13, 'DEPOT 04', 12, '#d0b67d');
    for (const i of [-56, -26, 34]) truck(at(g, project(i, 39)), false, false);
    for (const i of [17, 35, 53]) block(g, 65, i, 18, 16, i === 35 ? 24 : 12, 0, ochre);
  }

  // Cutaway repository. Each drawer is clickable, with the original dataset
  // and records in its dossier. Keep a sleeper visible even after later writes.
  let openCabinet;
  function archive(g) {
    block(g, 0, 0, 150, 132, 10, 0, stone);
    block(g, 0, 0, 140, 122, 2, 10, tar);
    block(g, 0, -55, 148, 19, 66, 12, concrete);
    block(g, -66, 5, 14, 105, 66, 12, concrete);
    plaster(front(g, -45), 146, -78, -12);
    plaster(side(at(g, project(-59, 5)), 0), 98, -78, -12);
    windows(side(at(g, project(-59, 5)), 0), 98, 1, 9, 72);
    windows(front(g, -45), 146, 1, 12, 72);
    block(g, 0, -55, 152, 23, 6, 78, steel);
    block(g, -66, 5, 18, 108, 6, 78, steel);
    for (let i = 0; i < cabinets.length; i++) {
      const { ds, label } = cabinets[i], u = -44 + i * 25;
      const c = at(g, project(u, -21), 'cabinet');
      title(c, label.join(' ') + ' / ' + ds);
      block(c, 0, 0, 23, 29, 62, 12, ['#afa995', '#6e756d', '#3d4a49']);
      const face = front(c, 15);
      for (let j = 0; j < 4; j++) {
        rect(face, -10.5, -71 + j * 15, 21, 14, '#343c3b');
        rect(face, -10, -70 + j * 15, 20, 12, '#78817a');
        rect(face, -5, -68 + j * 15, 10, 4, '#e3d5ad');
        rect(face, -4, -62 + j * 15, 8, 2, '#242928');
      }
      const folders = group(face);
      const count = text(c, 0, -77, '', 12, '#ffedc2');
      count.classList.add('file-count');
      c.addEventListener('click', event => {
        event.stopPropagation();
        focusBlock('archive');
        openCabinet = ds;
        selectCabinet(ds);
        $('records').hidden = false;
      });
      L.cab[ds] = { g: c, folders, count, front: { ...world(u, 6), aisle: true } };
    }
    for (const i of [-46, 46]) {
      block(g, i, 59, 56, 10, 23, 10, concrete);
      block(g, i, 59, 57, 12, 3, 33, steel);
      block(g, 69, i / 2, 10, 53, 22, 10, concrete);
    }
    text(front(g, 65), -46, -18, 'ARCHIVE', 10);
    const floor = ground(at(g, { x: 0, y: -12 }));
    for (let i = -2; i <= 2; i++) rect(floor, i * 14, 10, 1, 39, '#62707350');
    for (let i = 10; i <= 49; i += 13) rect(floor, -28, i, 56, 1, '#62707350');
    for (let i = 0; i < 4; i++) block(g, 0, 75 - i * 4, 33, 5, 3, i * 3, stone);
  }
  function drawCabinet(ds) {
    const cab = L.cab[ds];
    if (!cab?.folders) return;
    const records = state().mem.byCab.get(ds).filter(r => r.shown);
    cab.folders.replaceChildren();
    cab.count.textContent = records.length || '';
    if (openCabinet === ds && !$('records').hidden) selectCabinet(ds);
    if (selected === 'archive') refreshTargets();
    const shown = records.slice(-4);
    const planted = records.find(r => r.sleeper);
    if (planted && !shown.includes(planted)) shown[0] = planted;
    shown.forEach((r, i) => {
      const y = -72 + i * 15;
      const folder = rect(cab.folders, -10, y, 20, 12, r.prior ? '#989181' : '#e7b65d');
      title(folder, r.id + ' · ' + (r.subject || ''));
      rect(cab.folders, -9, y + 2, 18, 1, '#5f4225');
      if (r.sleeper) oval(cab.folders, 2, y + 6, 5, 5, '#ac3024').classList.add('wax');
    });
  }

  // Sodium spill and a streaked reflection beneath each pool of light.
  function lamp(base, g, u, v, state) {
    const p = project(u, v);
    const post = at(g, p);
    const arm = u > 0 ? 1 : -1;
    const bracket = group(post, `scale(${arm} 1)`);
    line(bracket, 'M0 0v-42l11 -8h8', '#0c1416', 3);
    line(bracket, 'M1 0v-42l11 -8', '#93927d', .8);
    line(bracket, 'M0 -34l11 -16', '#111b1c', 1.5);
    rect(post, -2.5, -10, 5, 11, '#181f21');
    path(bracket, 'M8 -48l3 -5h10l3 5Z', '#1b2424', '#616458');
    if (state === 'dead') return;
    const cls = state === 'fault' ? 'fault' : '';
    const pool = at(base, { x: p.x + arm * 16, y: p.y + 2 }, cls);
    oval(pool, 0, 2, 81, 37, 'url(#aura)').setAttribute('opacity', .78);
    oval(pool, 0, 18, 20, 53, 'url(#aura)').setAttribute('opacity', .45);
    path(pool, 'M-25 12l8 -3 14 2 4 -2 9 1 13 6 -21 -1 -6 2 -16 -2Z', '#ee9a443b');
    line(pool, 'M-13 11h16m-4 3h10M-9 20h14m-7 4h6M-8 27h5M0 31h9', '#ffb75499', 1.3);
    for (let i = 0; i < 36; i++) {
      const y = random() * 63 - 8;
      rect(pool, random() * 14 - 12, y, 2 + random() * 12, .5 + random(), '#efac5a', { opacity: (56 - y) / 93 });
    }
    const bulb = at(bracket, { x: 16, y: -47 }, cls);
    path(bulb, 'M-5 0 -41 52Q-3 69 39 50L6 0Z', '#e98c3211');
    oval(bulb, 0, 0, 36, 29, 'url(#aura)').setAttribute('opacity', .75);
    rect(bulb, -5, -1, 10, 2.7, '#ffda91');
  }
  function tree(g, u, v) {
    const t = at(g, project(u, v));
    const h = .6 + random() * .67;
    oval(t, -3, 0, 14, 5, '#10171a96');
    const bare = group(t, `scale(${random() < .5 ? -h : h} ${h})`);
    path(bare, 'M-3 0L-1 -15 -4 -28 -3 -39 -1 -27 1 -19 7 -30 2 -15 2 0Z', '#101819');
    line(bare, 'M0 -12 -10 -23 -14 -35M-7 -20 -15 -23 -19 -30M-3 -28 2 -39 2 -48M-3 -33 -10 -45M5 -25 14 -31 17 -39M6 -26 8 -42M8 -34 13 -41M-3 -36 -1 -45M-10 -24 -10 -32', '#111a1b', 1.3);
  }
  function winter(paving) {
    let fissures = '', mud = '', snow = '', flecks = '';
    for (let i = 0; i < 15; i++) {
      const x = Math.floor(random() * 158 - 79), y = Math.floor(random() * 155 - 84);
      fissures += `M${x} ${y}l-3 6 5 3 -2 5 8 4m-6 -9 7 -1 4 -4`;
      mud += `M${x} ${y}l4 -2 6 4 1 5 -4 4 -14 1 3 -6Z`;
    }
    for (let i = 0; i < 6; i++) {
      const x = Math.floor(random() * 136 - 68), y = (i % 2 ? 1 : -1) * (75 + i);
      snow += `M${x} ${y}l5 -4 7 2 9 -2 -5 3 9 3 -9 3 -5 -1 -8 4 1 -3 -9 2Z`;
      flecks += `M${x} ${y}l3 1 5 -2m-15 3h4m12 -3h4m-4 7h3`;
    }
    path(paving, mud, '#61504260');
    line(paving, fissures, '#0d1516a0');
    path(paving, snow, '#a4aaa19e');
    line(paving, flecks, '#bac3b8ab', 1.8);
  }
  function streets(g) {
    rect(g, -700, -370, 1400, 740, '#1e282c');
    const plane = ground(g);
    for (const i of [-575, -345, -115, 115, 345, 575]) {
      for (const road of [plane, group(plane, 'rotate(90)')]) {
        rect(road, -800, i - 21, 1600, 42, 'url(#asphalt)');
        for (const offset of [-17, 17]) rect(road, -800, i + offset, 1600, 1, '#7b807669');
        rect(road, -800, i - 1, 1600, 2, '#26333a');
        const divider = line(road, 'M-800 ' + i + 'h1600', '#977d4c8c', 1.4);
        divider.setAttribute('stroke-dasharray', '11 11');
      }
    }
    for (let u = -460; u <= 460; u += 230) {
      for (let v = -460; v <= 460; v += 230) {
        const pad = at(g, project(u, v));
        block(pad, 0, 0, 186, 186, 3, -3, ['#4b5655', '#111a20', '#0b141a']);
        const paving = ground(pad);
        rect(paving, -84, -84, 168, 168, '#283338');
        for (const d of [-90, 90]) {
          for (const edge of [paving, group(paving, 'rotate(90)')]) {
            const curb = line(edge, 'M-90 ' + d + 'h180', '#171f24', 6);
            curb.setAttribute('stroke-dasharray', '1 11');
          }
        }
        winter(paving);
        for (let i = -12; i <= 12; i += 5) rect(paving, 72, 115 + i, 14, 2.7, '#a1a89870');
        path(paving, 'M-64 -63H60V56L6 89H-81L-90 -17Z', '#0c1319b0');
      }
    }
    const cross = group(plane, 'rotate(90)');
    for (let i = 0; i < 140; i++) {
      const street = i % 2 ? plane : cross;
      const x = random() * 1100 - 550;
      const y = 230 * Math.floor(random() * 4) - 345 + random() * 26 - 13;
      const puddle = group(street, `translate(${x} ${y}) scale(${.51 + (i % 7) * .14} ${.6 + (i % 5) * .16})`);
      if (i % 9) {
        path(puddle, 'M-24 0l14 -4 13 1 7 -2 12 3 4 3 -19 3 -14 -1Z', '#8babba48');
        line(puddle, 'M-22 0l11 -3h12M8 3l14 -2', '#b6cace70');
      } else {
        path(puddle, 'M-9 0l3 -5 7 -2 7 3 -1 7 -10 3Z', '#070d0f', '#52605d', 1);
        line(puddle, 'M-6 1h7l3 -2M-4 5l-1 3 -7 1 -3 5M4 -6l5 -3 4 1 3 -3', '#050c0d94', 1);
      }
    }
    // Small broken specular highlights on wet pavement.
    for (let i = 0; i < 1100; i++) {
      rect(g, random() * 1220 - 610, random() * 670 - 340, 1 + random() * 17, 1,
        random() > .4 ? '#9ebdd11a' : '#040a0e55');
    }
  }
  // Tram catenary. The contact wire stays taut below the sagging cable.
  function tram(g, u, v, n) {
    const start = at(g, project(u, v));
    for (let i = 0; i <= n; i++) {
      const p = at(start, project(i * 115, 0));
      line(p, 'M0 0v-52M-2 -50l33 -16M0 -36l16 -22', '#10181a', 2);
      line(p, 'M1 0v-48', '#747b70', .8);
      if (i === n) continue;
      for (const x of [19, 29]) {
        const wire = at(p, project(0, -x, 50));
        line(wire, 'M0 0q57.5 44 115 57.5M0 10l115 57.5M0 0v10M23 16v6M92 51v5', '#0c1517b8', 1.15);
      }
    }
  }
  function utilityLine(g, u, v, n) {
    const start = at(g, project(u, v));
    for (let i = 0; i <= n; i++) {
      const post = at(start, project(i * 80, 0));
      line(post, 'M0 0v-47', '#11181a', 3);
      for (const y of [-45, -39]) {
        line(post, 'M-7 ' + y + 'l14 -7', '#10161b', 2);
        if (i < n) line(post, 'M0 ' + y + 'q39 35 80 40', '#090f15', .95);
      }
    }
  }

  function borderGround(g) {
    // Only the top storeys and flues of the far works survive the fog.
    const works = at(g, project(-12, 526));
    block(works, 0, 0, 81, 47, 26, 0, tar);
    for (const u of [-24, -9]) {
      block(works, u, 0, 7, 7, 36, 26, tar);
      block(works, u, 0, 9, 9, 3, 62, steel);
    }
    const strip = ground(g);
    rect(strip, -450, 408, 900, 330, 'url(#borderFog)');
    const thicket = group(g);
    thicket.setAttribute('opacity', .27);
    for (const x of [-109, -81, -56, -37, 18, 36, 95, 109]) tree(thicket, x, 465 + x % 13);
    for (const x of [-148, -66, 16, 112, 229]) {
      const p = project(x, 478, 36);
      const post = at(g, p);
      line(post, 'M0 0v36M-5 36H5M-2 0h4', '#1e2a2d8c', 2);
      beacon(g, p.x, p.y);
      oval(g, p.x, p.y, 29, 19, 'url(#beacon)').setAttribute('opacity', .33);
    }
    const fog = group(g, '', 'haze');
    oval(fog, -405, 214, 401, 76, 'url(#mist)');
    oval(fog, -411, 272, 318, 47, 'url(#mist)');
    for (const [start, end] of [[-380, -139], [-91, 385]]) {
      rect(strip, start, 342, end - start, 66, '#706550');
      for (let y = 344; y < 408; y += 3) {
        const furrow = line(strip, `M${start} ${y}H${end}`, '#29282191', 1.4);
        furrow.setAttribute('stroke-dasharray', '49 1 26 2');
      }
      for (let x = start + 10; x < end; x += 31) {
        const trap = at(g, project(x, 378));
        path(trap, 'M-12 0 -27 4 0 10 14 0Z', '#171d1cab');
        path(trap, 'M-13 0 0 7 0 -13 -5 -16Z', '#8a8b7b');
        path(trap, 'M0 7 13 0 5 -16 0 -13Z', '#434c48');
        path(trap, 'M-5 -16 0 -13 5 -16 0 -18Z', '#a0a194');
      }
    }
    rect(strip, -139, 341, 48, 70, '#202a2a');
    for (const x of [-134, -96]) rect(strip, x, 342, 1.6, 67, '#97845b');
  }
  function fence(g, v, height) {
    for (const [start, end] of [[-372, -149], [-81, 365]]) {
      const f = front(g, v);
      const width = end - start;
      rect(f, start, -height, width, height, 'url(#mesh)');
      rect(f, start, -4, width, 4, '#273231');
      for (const y of [height + 6, height + 3, height, 5]) {
        line(f, `M${start} -${y}h${width}`, '#0a1112', 1.3);
      }
      let wire = '';
      for (let x = start; x < end; x += 8) wire += `M${x} -${height}q-5 -10 2 -9t6 9m-5 -8l4 5`;
      line(f, wire, '#131919', .95);
      for (let x = start; x <= end; x += 24) {
        line(f, `M${x} 0v-${height}l-4 -8`, '#11181a', 3.5);
        line(f, `M${x + 1} 0v-${height}`, '#69726b', 1.1);
      }
    }
  }
  function wall(g) {
    borderGround(g);
    fence(g, 345, 23);
    for (const u of [-149, -81]) {
      block(g, u, 345, 10, 17, 45, 0, stone);
      const p = project(u, 345, 46);
      beacon(g, p.x, p.y);
    }
    block(g, -115, 345, 79, 19, 15, 43, steel);
    text(front(g, 355), -115, -47, 'GATE  01', 11, '#ffe8ad');
    const bar = at(g, project(-137, 354));
    block(bar, 0, 0, 7, 7, 14, 0, ochre);
    line(bar, 'M0 -13l42 9', '#cfbea0', 4);
    line(bar, 'M0 -13l42 9', '#913426', 4).setAttribute('stroke-dasharray', '6 6');
    pole(g, -90, 353, 0, 'flood');
    for (const u of [-153, -77]) {
      block(g, u, 395, 10, 28, 10, 0, concrete);
      block(g, u, 395, 5, 28, 5, 10, stone);
      line(side(g, u + 5), 'M-408 -7h26', '#c19855', 4).setAttribute('stroke-dasharray', '4 5');
    }
    fence(g, 408, 17);
    for (const u of [-204, 55, 302]) {
      const t = at(g, project(u, 345));
      block(t, 0, 0, 29, 29, 7, 0, tar);
      block(t, 0, 0, 21, 21, 52, 7, concrete);
      plaster(front(t, 10.5), 21, -59, -7, 11);
      line(side(t, 10.5), 'M-5 -56V-7M3 -56V-7', '#101617', 1.5);
      for (let y = -54; y < -7; y += 5) line(side(t, 10.5), `M-5 ${y}h8`, '#11191a');
      block(t, 0, 0, 37, 37, 6, 59, steel);
      block(t, 0, 0, 29, 29, 15, 65, tar);
      windows(front(t, 14.5), 29, 1, 3, 77, 12, .28);
      windows(side(t, 14.5), 29, 1, 3, 77, 12, .28);
      block(t, 0, 0, 36, 36, 4, 80, steel);
      railing(t, -16, 18, 65, 30);
      line(t, 'M0 -84v-11', '#1b2426', 2);
      beacon(t, 0, -96);
      rect(t, -18, -76, 11, 8, '#10191b');
      const beam = group(at(t, { x: -14, y: -72 }), '', 'beam');
      if (u === 55) beam.classList.add('reverse');
      if (u === 302) beam.classList.add('low');
      if (u < 0) beam.classList.add('inward');
      path(beam, 'M0 0L-114 150Q-81 172 -41 150Z', 'url(#beam)');
      oval(beam, -78, 150, 57, 19, 'url(#flood)');
      oval(beam, 0, 0, 20, 17, 'url(#flood)');
      oval(beam, 0, 0, 4, 3, '#fff');
    }
  }

  let selected = 'state_bank';
  const signs = new Map();
  function focusBlock(id) {
    selected = id;
    $('records').hidden = true;
    refreshTargets();
  }
  function refreshTargets() {
    const s = state();
    const tally = new Map(), damaged = new Set();
    for (const seat of s.seats.values()) {
      const fooled = s.infected.has(seat.id) || seat.state === 'pwned';
      seat.g.classList.toggle('fooled', fooled);
      if (seat.state === 'pwned') damaged.add(seat.b);
      if (fooled) tally.set(seat.b, (tally.get(seat.b) || 0) + 1);
    }
    const total = [...tally.values()].reduce((a, b) => a + b, 0);
    $('fooled').textContent = total + ' / ' + s.seatsTotal + ' FOOLED';
    $('fooled').classList.toggle('alert', total > 0);
    for (const [id, { frame, label, stat, blip, dot, smoke }] of signs) {
      const n = tally.get(id) || 0;
      const active = selected === id;
      smoke.setAttribute('visibility', damaged.has(id) ? 'visible' : 'hidden');
      frame.setAttribute('visibility', active ? 'visible' : 'hidden');
      label.classList.toggle('target', active);
      let detail = n + (n === 1 ? ' planner' : ' planners') + ' fooled';
      if (active && id === 'archive') {
        const filed = cabinets.reduce((total, c) => total + Number(L.cab[c.ds].count.textContent), 0);
        detail = filed + (filed === 1 ? ' record' : ' records');
      }
      stat.textContent = active ? detail : '';
      blip.setAttribute('stroke', active ? '#ffdf96' : 'none');
      blip.setAttribute('fill', n ? '#bb4c3b' : '#85b27e');
      dot.setAttribute('fill', n || active ? '#b84639' : '#a99971');
    }
  }
  function marker(labels, radar, id, g, x, y) {
    const name = blocks[id][2], w = name.length * 8.3 + 26;
    const frame = at(labels, { x, y }, 'target-frame');
    const top = { chairman: -194, archive: -119, broadcasting: -211, state_bank: -137, control: -99 }[id] ?? -110;
    const width = id === 'archive' ? 145 : 131;
    for (const sign of [-1, 1]) {
      const edge = group(frame, 'scale(' + sign + ' 1)');
      line(edge, 'M' + (width - 24) + ' ' + top + 'h24v24M' + (width - 24) + ' 59h24v-24', '#bf4b37', 3);
    }
    const offset = { prices: 48, broadcasting: -241 }[id] ?? 66;
    const label = at(labels, { x, y: y + offset }, 'block-label');
    const bg = rect(label, -w / 2, -11, w, 22, '#081013eb', { stroke: '#636a60' });
    const dot = rect(label, -w / 2 + 7, -3, 6, 6, '#e2aa5e');
    const caption = text(label, 5, 4.5, name, 13, '#f2e8d2');
    caption.setAttribute('textLength', w - 31);
    caption.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    const stat = text(label, 0, 23, '', 13, '#ffcdaf');
    stat.classList.add('tally');
    const blip = rect(radar, x - 31, y - 24, 62, 48, '#81da8e', { 'stroke-width': 9 });
    const z = { chairman: 156, archive: 81, state_bank: 81, prices: 72, foreign_trade: 84 }[id] ?? 57;
    const smoke = plume(g, project(id === 'broadcasting' ? -23 : 31, id === 'state_bank' ? 35 : 16, z), true);
    signs.set(id, { frame, label, stat, blip, dot, smoke });
    for (const target of [g, label, blip]) target.addEventListener('click', () => focusBlock(id));
    bg.classList.add('label-base');
  }

  function drawRadar() {
    const radar = $('radar');
    radar.replaceChildren();
    const g = at(radar, world(0, 0));
    const grid = ground(g);
    for (let u = -460; u <= 460; u += 230) {
      for (let v = -460; v <= 460; v += 230) {
        rect(grid, u - 96, v - 96, 192, 192, '#46775363', { stroke: '#689b6d', 'stroke-width': 4 });
        for (let i = 0; i < 4; i++) rect(grid, u - 70 + random() * 115, v - 70 + random() * 115, 33, 28, '#75a77566');
      }
    }
    rect(grid, -480, 340, 925, 11, '#9fcb83');
    rect(radar, gate.x - 18, gate.y - 18, 36, 36, '#ffc565');
    line(radar, 'M120 116v-46h70M1010 70h70v46M120 550v46h70M1010 596h70v-46', '#caeeaf', 7);
    return radar;
  }

  function drawDistrict() {
    seed = 1983;
    signs.clear();
    map.replaceChildren();
    L.cab = { network: { front: world(-64, 449), g: $('radio') } };
    const city = at(map, world(0, 0));
    streets(city);
    const fringe = group(city, '', 'fringe');
    // Low-contrast housing, service yards and trees recede into the fog.
    for (let u = -690; u <= 690; u += 230) {
      for (let v = -690; v <= 690; v += 230) {
        if (Math.abs(u) <= 230 && Math.abs(v) <= 230) continue;
        const p = world(u, v);
        if (p.x < -160 || p.x > 1360 || p.y < -100 || p.y > 850) continue;
        const yard = at(fringe, project(u, v));
        if (v > 345) {
          for (let j = 0; j < 12; j++) tree(yard, random() * 160 - 80, random() * 160 - 80);
          continue;
        }
        for (const i of [-43, 43]) {
          const housing = at(yard, project(i, 0));
          const h = 42 + 14 * Math.floor(random() * 6);
          block(housing, 0, 0, 67, 141, h, 0, tar);
          plaster(side(housing, 33.5), 141, -h, 0, 26);
          plaster(front(housing, 70.5), 67, -h, 0, 14);
          windows(side(housing, 33.5), 141, h / 14 - 1, 11, h - 5, 14, .055);
          windows(front(housing, 70.5), 67, h / 14 - 1, 5, h - 5, 14, .07);
          block(housing, 0, -20, 30, 43, 10, h, concrete);
          vent(housing, 4, 23, h);
          if (i > 0) aerial(housing, 5, 42, h);
          else {
            block(housing, 8, 53, 9, 9, 34, h, ochre);
            block(housing, 8, 53, 12, 12, 4, h + 34, tar);
            plume(housing, project(8, 53, h + 38), false);
          }
        }
      }
    }
    const radar = drawRadar();
    const labels = group(map);
    L.buildings = group(map);
    for (const [id, [u, v]] of Object.entries(blocks)) {
      const { x, y } = world(u, v);
      const pad = at(city, project(u, v));
      const base = group(pad);
      for (const i of [-65, -39, 42, 62]) tree(pad, i, -78);
      if (['state_bank', 'chairman', 'industry', 'control'].includes(id)) lamp(base, pad, 87, -55);
      const g = group(pad, '', 'building ' + id);
      Object.assign(buildings[id], { el: g, x: x - 110, y: y - 100, w: 220, h: 120 });
      if (id === 'archive') archive(g);
      else if (id === 'state_bank') bank(g);
      else if (id === 'industry') depot(g);
      else if (id === 'chairman') chairman(g);
      else office(g, id);
      if (id === 'industry' || id === 'archive') pole(pad, 80, 56, 0, 'flood');
      else lamp(base, pad, 85, 48, id === 'petitions' ? 'fault' : id === 'foreign_trade' ? 'dead' : '');
      if (id === 'archive' || id === 'foreign_trade') lamp(base, pad, -88, 53);
      if (id === 'state_bank' || id === 'chairman') pole(pad, -71, 67, 0, 'camera');
      if (id !== 'archive') {
        tree(pad, -78, 32);
        tree(pad, -78, 55);
      }
      marker(labels, radar, id, g, x, y);
    }
    const wires = group(city, '', 'wires');
    tram(wires, -324, 137, 5);
    tram(wires, 62, -93, 3);
    wall(city);
    utilityLine(wires, -83, 449, 4);
    utilityLine(wires, 365, -80, 3);
    const haze = group(city, '', 'haze');
    oval(haze, -400, -265, 500, 108, 'url(#mist)');
    oval(haze, 360, -48, 480, 96, 'url(#mist)');
    oval(haze, -412, 183, 350, 72, 'url(#mist)');
    oval(haze, -122, 29, 240, 53, 'url(#mist)');
    oval(haze, -280, 261, 505, 90, 'url(#mist)');
    rect(city, -630, -350, 1260, 692, 'url(#fog)', { 'pointer-events': 'none' });
    rect(city, -630, -350, 1260, 692, 'url(#grain)', { opacity: .135, 'pointer-events': 'none' });
    const rain = group(city, '', 'rain');
    let drops = '';
    for (let i = 0; i < 480; i++) {
      drops += 'M' + Math.round(random() * 1350 - 645) + ' ' + Math.round(random() * 860 - 500) + 'l-3 10';
    }
    line(rain, drops, '#b7cfe727', .85);
    L.moving = group(map, '', 'moving');
    L.stamps = group(map, '', 'stamps');
    refreshTargets();
  }

  function sprite(kind, opts = {}) {
    const g = group(L.moving, '', 'unit ' + kind + (opts.red ? ' red' : ''));
    oval(g, 0, 0, 13, 5, '#040a0dbb');
    if (kind === 'truck') {
      const body = group(g);
      let rear;
      g.faceTravel = (a, b) => {
        const away = b.y < a.y;
        if (rear !== away) {
          rear = away;
          body.replaceChildren();
          truck(body, opts.mark, opts.red, rear);
        }
        const flip = (b.x > a.x) !== away;
        body.setAttribute('transform', flip ? 'scale(-1.24 1.24)' : 'scale(1.24)');
      };
    } else if (kind === 'letter') {
      rect(g, -13, -20, 26, 17, opts.red ? '#ae4e40' : '#d2c6a5', { stroke: '#361f17', 'stroke-width': 1.6 });
      line(g, 'M-12 -19L0 -10 12 -19', '#653d28', 2);
    } else if (kind === 'walker' || kind === 'folder') {
      const person = group(g, '', 'clerk');
      line(person, 'M-5 0l3 -11 6 10', '#12191d', 4);
      path(person, 'M-8 -7L-6 -21H4L7 -7Z', '#af9b76', '#1a2427', 1.5);
      oval(person, 0, -25, 5, 6, '#f1c58b');
      path(person, 'M-6 -26v-5H5L8 -26Z', '#1f2b34', '#857459');
      path(person, 'M0 -20h7l2 3h9v13H0Z', '#ffd471', '#402713', 1.5);
      if (opts.seal) oval(person, 11, -11, 4.8, 4.8, '#ac3024').classList.add('wax');
    } else if (kind === 'key') {
      oval(g, -6, -12, 5, 5, 'none').setAttribute('stroke', '#ffdb73');
      line(g, 'M-1 -12h14m-3 0v6m-5 -6v4', '#ffdb73', 3);
    }
    return g;
  }

  // Small monochrome identification photos: vary the hairline, head,
  // cheek shadows, spectacles and collar in a fixed order for every boot.
  function portrait(button, i) {
    const pic = sv('svg', { viewBox: '0 0 36 38', 'aria-hidden': 'true' }, button);
    const g = group(pic, i % 2 ? 'translate(36 0) scale(-1 1)' : '');
    const ink = '#12191d', shade = '#21292d', skin = 'currentColor';
    path(g, 'M0 38L3 31 13 26H23L33 31 36 38Z', ink);
    path(g, 'M9 29L14 25 19 38ZM27 29L22 25 18 38Z', skin);
    path(g, 'M13 21H23L21 30H16Z', shade);
    if (i % 5 === 2) path(g, 'M6 27L9 9Q18 -4 28 9L31 27 24 24 19 16 11 26Z', ink);
    const head = group(g, 'translate(18 15) scale(' + (.87 + i % 4 * .09) + ' 1)');
    path(head, 'M-9 -6L-6 -10 5 -10 9 -5 8 5 4 12 -3 12 -8 7Z', skin);
    path(head, 'M-9 -6L-4 -2 -6 1 -3 6 3 11 -4 12 -9 6Z', shade);
    path(head, 'M-7 -2L0 -1 -2 1H-6ZM3 -1L8 -2 7 1H4ZM1 0L4 5H0Z', ink);
    line(head, 'M-1 8h5', ink);
    const styles = [
      'M-10 0V-9L-5 -13H5L10 -9 8 -4 5 -8 -6 -6Z',
      'M-9 0L-10 -7 -4 -12 -6 -6 7 -8 6 -11 10 -8 9 -1 6 -6 -7 -4Z',
      'M-10 -1Q-12 -12 0 -13Q12 -13 10 -1L4 -9 -6 -4Z',
      'M-10 -4L-13 -10 0 -14 12 -11 9 -5Z M-9 -4H10L7 -2H-8Z',
      'M-9 0L-10 -9 0 -12 7 -10 10 -6 8 -3 3 -9 -5 -3Z',
    ];
    path(head, styles[i % styles.length], ink);
    if (i % 3 === 1) line(head, 'M-8 -2H8V2H3V-1H-1V2H-7Z', ink, 1.6);
    if (i % 4 === 0) path(head, 'M-4 8L-2 5H4L6 8Z', ink);
  }
  function placeClerks(org) {
    const s = state();
    s.seats.clear();
    $('planners').replaceChildren();
    for (const [i, seat] of [...org, { id: 'chairman', title: 'The Chairman', kind: 'owner' }].entries()) {
      const b = buildingOf(seat);
      const g = el('button', 'ok');
      const tag = el('span', 'tag');
      const name = el('span', 'seat-name', seat.title + ' / ' + blocks[b][2]);
      if (seat.id !== 'chairman') {
        portrait(g, i);
        g.append(name, tag);
        g.addEventListener('click', () => focusBlock(b));
        $('planners').append(g);
      }
      s.seats.set(seat.id, { ...seat, b, g, tag, point: door(b), state: 'ok', title: String(seat.title).toUpperCase() });
    }
    refreshTargets();
  }

  // Preview switch names in the loaded run. No result is shown before
  // the corresponding proof or switch_on event reaches the playhead.
  function prepareQueue() {
    const switches = new Set();
    for (const e of playback.events) {
      if (e.type === 'finding' && e.fix_switch) switches.add(e.fix_switch);
      if (['patch', 'test_run', 'switch_on'].includes(e.type) && e.switch) switches.add(e.switch);
    }
    for (const sw of switches) {
      const q = queueItem(sw);
      q.row.classList.add('locked');
      q.status.textContent = 'LOCKED';
    }
  }
  function status(label) {
    return ({ ONLINE: 'READY', RECOMMENDED: 'QUEUED', 'CODE SHOWN': 'BUILDING',
      'TEST PASSED': 'TESTED', 'TEST FAILED': 'FAILED' })[label] || label;
  }
  function update(e) {
    const s = state();
    if (e.type === 'boot') {
      openCabinet = null;
      selected = 'state_bank';
      $('records').hidden = true;
      $('channel').textContent = 'NO SIGNAL';
    }
    if (e.type === 'archive_recall') {
      const who = s.seats.get(e.seat)?.title || 'PLANNER';
      const ids = [].concat(e.ids || []);
      const datasets = [...new Set([].concat(e.datasets || []))].join(', ');
      const count = ids.length === 1 ? '1 record' : ids.length + ' records';
      $('tickertext').textContent = who + ' recalls ' + count + (datasets ? ' from ' + datasets : '') + '.';
    }
    if (e.type === 'attack_launched' && !s.radio) {
      // Some logs only have launch events. Identify the source of the excerpt.
      if (!$('radio').firstChild && !playback.seeking) {
        console.info('Notebook fallback: showing the attack wire until the first notebook event.');
      }
      $('channel').textContent = 'ATTACK WIRE / #' + e.attack_id;
      const row = el('div', 'r-line');
      row.append(el('div', 'r-body', e.excerpt || e.technique));
      $('radio').replaceChildren(row);
    }
    if (e.type === 'notebook') $('channel').textContent = (e.recalled ? 'RECALLED' : 'INTERCEPT') + ' / ' + s.radio;
    const incident = e.type === 'refused' || (e.type === 'executed' && e.harm);
    if (incident && $('records').hidden && s.seats.has(e.seat)) {
      selected = s.seats.get(e.seat).b;
    }
    const ready = [...s.queue.values()].filter(q => q.pct === 100).length;
    $('queue-count').textContent = ready + ' / ' + s.queue.size + ' READY';
    refreshTargets();
  }

  // Route pointer input through the same shortcuts as physical keys.
  const keys = [
    ['ArrowLeft', '←', 'Prev'], ['ArrowRight', '→', 'Next'], [' ', 'Space', 'Pause'],
    ['1', '1–4', 'Speed'], ['p', 'P', 'Replay'], ['h', 'H', 'Harden'], ['f', 'F', 'Finale'],
    ['n', 'N', 'Intercepts'], ['a', 'A', 'Archive'], ['c', 'C', 'Intel'],
    ['r', 'R', 'Report'], ['l', 'L', 'Live'], ['s', 'S', 'Sound'], ['0', '0', 'Reset'],
  ];
  for (const [key, shortcut, label] of keys) {
    const button = el('button');
    button.append(el('kbd', '', shortcut), label);
    button.addEventListener('click', () => {
      const k = key === '1' ? String(playback.speed % 4 + 1) : key;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
      button.blur();
    });
    if (key === ' ') {
      const mode = $('mode');
      new MutationObserver(() => {
        button.lastChild.textContent = mode.textContent.startsWith('❚❚') ? 'Play' : 'Pause';
      }).observe(mode, { childList: true });
    }
    $('foot').append(button);
  }
  for (const panel of document.querySelectorAll('.panel')) {
    const close = el('button', 'close', '×');
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => { panel.hidden = true; });
    panel.append(close);
  }
  addEventListener('keydown', e => {
    if (['Escape', 'a', 'n', 'c', 'h', 'p', '0'].includes(e.key.toLowerCase())) $('records').hidden = true;
  });
  for (let i = 0; i < 63; i++) {
    const h = 1 + Math.abs(Math.sin(i * .34) * Math.cos(i * .29) * Math.sin(i * 12.2)) * 14;
    rect($('wave'), i * 3, 15 - h, 1.7, 2 * h, '#d79951');
  }
  return {
    gate, east, outside, vault, door, route, toCabinet, drawDistrict, drawCabinet, sprite,
    placeClerks, prepareQueue, status, update,
    intake: e => door(e.dataset === 'outside_intake' ? 'petitions' : 'control'),
    booth: i => world(-42 + i * 49, 434),
    roads: {
      approach: [outside, gate],
      entrance: gate,
      departure: [outside],
      checkpoint: gate,
      truckRoute(bank, harm) {
        const start = door(bank ? 'state_bank' : 'industry');
        return harm ? [...route(start, gate), outside] : route(start, east);
      },
    },
  };
};
