/* The view switcher: the same run in three views. Every page carries a <nav data-views> and loads
   this script; W moves to the next view (no other key uses W). The run name is checked by the
   same rule the server uses before it goes into a link. */
(() => {
  'use strict';
  const VIEWS = [
    { id: 'map', path: '/iso.html', label: 'MAP' },
    { id: 'graph', path: '/graph.html', label: 'GRAPH' },
    { id: 'plain', path: '/plain.html', label: 'PLAIN' },
  ];
  const asked = new URLSearchParams(location.search).get('run') || '';
  const run = /^[a-z0-9_-]{1,40}$/.test(asked) ? asked : 'demo';
  const here = VIEWS.findIndex((v) => v.id === document.body.dataset.view);
  const href = (v) => `${v.path}?run=${encodeURIComponent(run)}`;

  for (const nav of document.querySelectorAll('[data-views]')) {
    nav.classList.add('views');
    nav.setAttribute('aria-label', 'views of this run');
    const label = document.createElement('span');
    label.className = 'views-label';
    label.textContent = 'VIEW';
    nav.appendChild(label);
    VIEWS.forEach((v, i) => {
      const a = document.createElement('a');
      a.href = href(v);
      a.textContent = v.label;
      if (i === here) { a.className = 'on'; a.setAttribute('aria-current', 'page'); }
      nav.appendChild(a);
    });
    const k = document.createElement('kbd');
    k.textContent = 'W';
    nav.appendChild(k);
  }
  addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || (ev.key !== 'w' && ev.key !== 'W')) return;
    ev.preventDefault();
    location.href = href(VIEWS[(here + 1) % VIEWS.length]);
  });
})();
