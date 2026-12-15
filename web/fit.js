/* Fit the war room to any screen shape. The views are laid out for screens between 16:10 and a bit
   16:9; a wider or squarer window gets a frame of the nearest shape that works, centred
   with dark bars, the way a game or a film is letterboxed. The stylesheets size everything in
   --vw/--vh, one hundredth of that frame, so the layout inside is the one that was tested. */
(() => {
  'use strict';
  const NARROWEST = 1.5;   // width / height; 1470x956 (1.54) is tested
  const WIDEST = 1.8;      // 16:9 (1.78) is tested; wider crops the map's top and bottom labels
  const root = document.documentElement;
  function fit() {
    const w = innerWidth, h = innerHeight;
    const fw = Math.min(w, Math.round(h * WIDEST));
    const fh = Math.min(h, Math.round(w / NARROWEST));
    const s = root.style;
    s.setProperty('--vw', `${fw / 100}px`);
    s.setProperty('--vh', `${fh / 100}px`);
    s.setProperty('--app-w', `${fw}px`);
    s.setProperty('--app-h', `${fh}px`);
    s.setProperty('--app-y', `${Math.floor((h - fh) / 2)}px`);
    root.classList.add('framed');
  }
  fit();
  addEventListener('resize', fit);
})();
