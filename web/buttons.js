/* On-screen buttons for the war room. Each button presses its keyboard key, so the buttons and
   the keys can never disagree: the page's one key handler does the work for both. */
(() => {
  'use strict';
  for (const b of document.querySelectorAll('#controls [data-key]')) {
    b.addEventListener('click', () => {
      dispatchEvent(new KeyboardEvent('keydown', { key: b.dataset.key }));
      b.blur();   // a focused button would also take the next SPACE press
    });
  }
  // Show which speed is on and whether playback is paused, read from the page's own mode line.
  const mode = document.getElementById('mode');
  const show = () => {
    const text = mode.textContent;
    const speed = (/(\d)×/.exec(text) || [])[1];
    const paused = text.startsWith('❚❚');
    for (const b of document.querySelectorAll('#controls [data-key]')) {
      if (/^[1-4]$/.test(b.dataset.key)) b.classList.toggle('on', b.dataset.key === speed);
    }
    const p = document.querySelector('#controls [data-key=" "]');
    if (p) p.firstChild.textContent = paused ? '▶ PLAY ' : '❚❚ PAUSE ';
  };
  new MutationObserver(show).observe(mode, { childList: true, characterData: true, subtree: true });
  show();
})();
