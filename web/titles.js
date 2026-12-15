/* Seat titles as the org file names them now. A recording keeps the titles it was made with; the
   views show these instead, so renaming a seat in org/planning-room.toml shows on every run,
   recorded or live, without re-recording. Loaded before each view's own script. */
(() => {
  'use strict';
  let current = {};
  const ready = fetch('/org', { cache: 'no-store' })
    .then((r) => { if (!r.ok) throw new Error(`/org answered ${r.status}`); return r.json(); })
    .then((t) => { current = t; })
    .catch((err) => console.warn(`Titles fallback: showing the titles saved in the recording (${err.message}).`));
  window.cybersynTitles = {
    ready,
    // The org list from a boot event, with each seat's title replaced by its current one.
    apply: (org) => org.map((s) => (current[s.id] ? { ...s, title: current[s.id] } : s)),
  };
})();
