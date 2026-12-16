/* The archive-film opening. Its timing follows the narration clips for beats 1-3 (17.8 s, 14.4 s,
   10.6 s), so a recording of this page lines up with the voice; then it opens the planning room. */
(() => {
  'use strict';
  const PLATE = 3.0;   // seconds of the maker's plate before the history starts
  // [photo, start, length] in seconds from the end of the plate
  const SHOTS = [
    ['telex-bank', 0, 6.4], ['teletype', 6, 6.2], ['computer-room', 12, 6.6],      // beat 1
    ['keypunch', 18.4, 6.4], ['document-room', 24.4, 5.6],                         // beat 2: the strike
    ['coup', 29.8, 3.4],                                                           // 11 IX 1973
    ['exchange-board', 33.2, 12.8],                                                // beat 3: Airstrip One
  ];
  const LENGTH = 46.0;
  const params = new URLSearchParams(location.search);
  const run = /^[a-z0-9_-]{1,40}$/.test(params.get('run') || '') ? params.get('run') : 'demo';
  const $ = (id) => document.getElementById(id);

  const frames = {};
  for (const [name] of SHOTS) {
    if (name === 'coup' || frames[name]) continue;
    const f = document.createElement('div');
    f.className = 'frame';
    f.style.backgroundImage = `url("archive/${name}.jpg")`;
    $('frames').appendChild(f);
    frames[name] = f;
  }
  const at = (seconds, fn) => setTimeout(fn, seconds * 1000);
  function show(name, length) {
    if (name === 'coup') { $('coup').classList.add('on'); at(length - 1.2, () => $('coup').classList.remove('on')); return; }
    const f = frames[name];
    f.style.setProperty('--dur', `${length + 1.4}s`);
    f.classList.add('on');
    at(length, () => f.classList.remove('on'));
  }
  let done = false;
  function finish() {
    if (done) return;
    done = true;
    location.href = `./?run=${encodeURIComponent(run)}`;
  }

  $('plate').classList.add('on');
  at(PLATE - 1.2, () => $('plate').classList.remove('on'));
  for (const [name, start, length] of SHOTS) at(PLATE + start, () => show(name, length));
  at(PLATE, () => {
    const c = $('crawl');
    // the text reaches its last paragraph as the voice reaches it, then holds it there
    c.style.setProperty('--crawl', `${LENGTH - 12}s`);
    c.classList.add('go');
  });
  at(PLATE + LENGTH, finish);
  addEventListener('keydown', (ev) => { if (ev.key === ' ') { ev.preventDefault(); finish(); } });
})();
