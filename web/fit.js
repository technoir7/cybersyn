/* Fit the war room to any screen shape. The views are laid out for screens between 16:10 and a bit
   16:9; a wider or squarer window gets a frame of the nearest shape that works, centred
   with dark bars, the way a game or a film is letterboxed. The stylesheets size everything in
   --vw/--vh, one hundredth of that frame, so the layout inside is the one that was tested.
   A frame narrower than the 1920 px the demo was recorded at is laid out at 1920 and shrunk
   to fit, like a video: below that the text, which has a minimum size, crowds the panels. */
(() => {
  'use strict';
  const NARROWEST = 1.5;   // width / height; 1470x956 (1.54) is tested
  const WIDEST = 1.8;      // 16:9 (1.78) is tested; wider crops the map's top and bottom labels
  const DESIGN_W = 1920;
  const root = document.documentElement;
  function fit() {
    const w = innerWidth, h = innerHeight;
    const fw = Math.min(w, Math.round(h * WIDEST));
    const fh = Math.min(h, Math.round(w / NARROWEST));
    const k = Math.min(1, fw / DESIGN_W);
    const lw = fw / k, lh = fh / k;
    const s = root.style;
    s.setProperty('--vw', `${lw / 100}px`);
    s.setProperty('--vh', `${lh / 100}px`);
    s.setProperty('--app-w', `${lw}px`);
    s.setProperty('--app-h', `${lh}px`);
    s.setProperty('--app-x', `${Math.floor((w - fw) / 2)}px`);
    s.setProperty('--app-y', `${Math.floor((h - fh) / 2)}px`);
    s.setProperty('--app-k', `${k}`);
    root.classList.add('framed');
  }
  fit();
  addEventListener('resize', fit);
})();
