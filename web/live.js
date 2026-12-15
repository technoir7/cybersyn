/* Live mode, on every view. L (or the LIVE control) asks the server to start one fresh live run on
   Novita; the page then follows runs/live as its events are written, under a LIVE badge. If the run
   fails or stalls, the page says so and switches to the recorded run, never silently. */
(() => {
  'use strict';
  const RECORDED = 'demo';
  const params = new URLSearchParams(location.search);
  const isLive = params.get('run') === 'live';
  const fellBack = ['failed', 'stalled'].includes(params.get('fallback')) ? params.get('fallback') : null;
  const go = (run, fallback) => {
    const q = new URLSearchParams({ run });
    if (fallback) q.set('fallback', fallback);
    location.href = `${location.pathname}?${q}`;
  };

  const badge = document.createElement('div');
  badge.id = 'live-badge';
  badge.hidden = true;
  document.body.appendChild(badge);
  function show(text, cls) {
    badge.textContent = text;
    badge.className = cls;
    badge.hidden = false;
  }
  // The control desk's lamps read this: idle, starting, live, done, fallback.
  function mark(state) { document.body.dataset.live = state; }
  mark(isLive ? 'live' : fellBack ? 'fallback' : 'idle');

  async function start() {
    mark('starting');
    show('STARTING A LIVE RUN ON NOVITA…', 'pending');
    let r;
    try {
      r = await fetch('/live/start', { method: 'POST', headers: { 'X-Cybersyn-Live': 'start' } });
    } catch (err) {
      mark('idle');
      show(`LIVE RUN NOT STARTED: ${err.message}`, 'bad');
      return;
    }
    if (r.ok || r.status === 409) { go('live'); return; }   // 409: one is already running; follow it
    mark('idle');
    show(`LIVE RUN NOT STARTED: ${await r.text()}`, 'bad');
  }
  window.cybersynLive = { start };
  addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || (ev.key !== 'l' && ev.key !== 'L')) return;
    ev.preventDefault();
    start();
  });

  async function status() {
    const r = await fetch('/live/status', { cache: 'no-store' });
    if (!r.ok) throw new Error(`status ${r.status}`);
    return r.json();
  }
  function fallBack(state, reason) {
    mark('fallback');
    show(`LIVE RUN ${state.toUpperCase()}: ${reason} · SWITCHING TO THE RECORDED RUN`, 'bad');
    console.warn(`Live fallback: the live run ${state} (${reason}); switching to the recorded run "${RECORDED}".`);
    setTimeout(() => go(RECORDED, state === 'stalled' ? 'stalled' : 'failed'), 4000);
  }
  if (isLive) {
    show('● LIVE · NOVITA · FOLLOWING runs/live AS IT IS WRITTEN', 'live');
    const timer = setInterval(async () => {
      let s;
      try { s = await status(); } catch (err) { clearInterval(timer); fallBack('failed', `the server did not answer (${err.message})`); return; }
      if (s.state === 'running') {
        show(`● LIVE · NOVITA · LAST EVENT ${Math.round(s.event_age || 0)} S AGO`, 'live');
      } else if (s.state === 'done') {
        clearInterval(timer);
        mark('done');
        show('● LIVE RUN FINISHED · NOVITA · ALL ITS EVENTS ARE ON SCREEN', 'live done');
      } else {
        clearInterval(timer);
        fallBack(s.state === 'idle' ? 'failed' : s.state, s.reason || 'no live run on this server (was it restarted?)');
      }
    }, 2000);
  } else if (fellBack) {
    show(`THE LIVE RUN ${fellBack.toUpperCase()} · THIS IS THE RECORDED RUN`, 'bad');
    status().then((s) => { if (s.reason) show(`THE LIVE RUN ${fellBack.toUpperCase()}: ${s.reason} · THIS IS THE RECORDED RUN`, 'bad'); })
      .catch((err) => console.warn(`Live fallback: the reason is unavailable (${err.message}); the notice says what happened.`));
  }
})();
