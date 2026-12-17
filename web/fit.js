/* Fit the war room to any screen shape. The views are laid out for screens between 16:10 and a bit
   16:9; a wider or squarer window gets a frame of the nearest shape that works, centred
   with dark bars, the way a game or a film is letterboxed. The stylesheets size everything in
   --vw/--vh, one hundredth of that frame, so the layout inside is the one that was tested.
   A frame narrower than the 1920 px the demo was recorded at is laid out at 1920 and shrunk
   to fit, like a video: below that the text, which has a minimum size, crowds the panels.
   A phone, or any upright or short window, gets the phone layout instead (phone.css): one column
   that scrolls, at the window's own size, since a shrunken desk would be too small to read. */
(() => {
  'use strict';
  const NARROWEST = 1.5;   // width / height; 1470x956 (1.54) is tested
  const WIDEST = 1.8;      // 16:9 (1.78) is tested; wider crops the map's top and bottom labels
  const DESIGN_W = 1920;
  const root = document.documentElement;
  const isPhone = (w, h) => w < 760 || h < 500 || w < h;
  function frame(w, h) {
    if (isPhone(w, h)) return { phone: true, lw: w, lh: h, x: 0, y: 0, k: 1 };
    const fw = Math.min(w, Math.round(h * WIDEST));
    const fh = Math.min(h, Math.round(w / NARROWEST));
    const k = Math.min(1, fw / DESIGN_W);
    return { phone: false, lw: fw / k, lh: fh / k, x: Math.floor((w - fw) / 2), y: Math.floor((h - fh) / 2), k };
  }
  function fit() {
    const f = frame(innerWidth, innerHeight);
    const s = root.style;
    s.setProperty('--vw', `${f.lw / 100}px`);
    s.setProperty('--vh', `${f.lh / 100}px`);
    s.setProperty('--app-w', `${f.lw}px`);
    s.setProperty('--app-h', `${f.lh}px`);
    s.setProperty('--app-x', `${f.x}px`);
    s.setProperty('--app-y', `${f.y}px`);
    s.setProperty('--app-k', `${f.k}`);
    root.classList.toggle('framed', !f.phone);
    root.classList.toggle('phone', f.phone);
  }
  fit();
  addEventListener('resize', fit);
  // On a phone the map is wider than the screen and pans sideways: start at its middle.
  addEventListener('DOMContentLoaded', () => {
    const pan = document.getElementById('mappan');
    if (pan && root.classList.contains('phone')) pan.scrollLeft = (pan.scrollWidth - pan.clientWidth) / 2;
  });
})();
