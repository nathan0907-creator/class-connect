// The living backdrop behind the interface, one per style:
//  🌸 Sakura — a Japanese dusk drawn on a 2D canvas (sky, setting sun, Mount Fuji, layered mountains, a torii, a
//     blossoming branch) with petals that keep falling. The scenery is painted once; only the petals move.
//  🚀 Espace — stars, nebulae, a ringed planet, shooting stars and a small rocket (space-scene.js).
//  💧 Liquid Glass — soft blobs of colour drifting behind the glass. They are plain CSS (see skin-glass.css): nothing
//     to draw here, only the little reactions (pulse, jump, celebration).
// Same small interface as the former 3D scene, so the rest of the app doesn't care: setMode, pulse, warpJump, celebrate.
import { chosenQuality } from './quality.js';
import { createSpaceScene } from './space-scene.js';

const TAU = Math.PI * 2;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createBackdrop(canvas) {
  const g = canvas.getContext('2d');
  const wallpaper = document.querySelector('.wallpaper');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const calm = () => reduced.matches || document.body.classList.contains('calm');
  let skin = document.documentElement.dataset.skin || 'glass';
  let mode = 'auth';
  let quality = chosenQuality();
  let W = 0; let H = 0; let ratio = 1;
  let scenery = null;        // the still picture (sky, mountains…)
  let sky = null;            // sun position and sky height on screen (animated light on top of the painting)
  let clouds = [];
  let stars = [];
  let petals = [];
  let extra = [];            // petals of a celebration: they fall once, then disappear
  let frame = 0; let last = 0; let gust = 0; let glow = 0;

  const eco = () => quality === 'eco';
  let space = null;             // 🚀 built the first time the style is used
  const onCanvas = () => skin === 'sakura' || skin === 'space';
  const wanted = () => Math.round((mode === 'app' ? 16 : mode === 'gate' ? 30 : 46) * (eco() ? 0.5 : 1) * Math.min(1.4, Math.max(0.6, W / 1200)));
  const fps = () => {
    if (skin === 'space') return space.reacting() ? 30 : mode === 'app' ? (eco() ? 8 : 18) : (eco() ? 18 : 30);
    return mode === 'app' ? (eco() ? 8 : 14) : (eco() ? 20 : 30);
  };

  function petal(anywhere) {
    const depth = 0.45 + Math.random() * 0.75;   // far petals are smaller and slower
    return {
      x: Math.random() * (W + 200) - 100, y: anywhere ? Math.random() * H : -30 - Math.random() * 120,
      s: (7 + Math.random() * 7) * depth * ratio, vy: (22 + Math.random() * 26) * depth * ratio, vx: (-14 - Math.random() * 16) * depth * ratio,
      ph: Math.random() * TAU, sp: (Math.random() - 0.5) * 2.2, sway: 18 + Math.random() * 26, gold: false, a: 0.55 + depth * 0.4,
    };
  }

  // ---------------------------------------------------------- 🌸 the dusk, painted once per size
  // The scenery is a painting (made with Mammouth AI): a wide one, and a tall one for phones held upright. Until it
  // is loaded (or if it can't be), the same landscape is drawn below with shapes.
  const paintings = {};
  function painting() {
    const key = W / H < 0.8 ? 'tall' : 'wide';
    if (!paintings[key]) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => { if (skin === 'sakura') { paintScenery(); last = 0; draw(performance.now()); kick(); } };
      img.src = `img/bg-sakura-${key}.webp`;
      paintings[key] = img;
    }
    const img = paintings[key];
    return img.complete && img.naturalWidth ? img : null;
  }
  function paintScenery() {
    const c = scenery || (scenery = document.createElement('canvas'));
    c.width = canvas.width; c.height = canvas.height;
    const s = c.getContext('2d');
    const img = painting();
    if (img) {   // cover: fill the screen, keep the proportions, centred
      const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
      const w = img.naturalWidth * k; const hh = img.naturalHeight * k;
      s.imageSmoothingQuality = 'high';
      s.drawImage(img, (W - w) / 2, (H - hh) / 2, w, hh);
      // where the sun of the painting ends up on screen (for its glow), and the sky's height (for clouds and stars)
      const tall = img.naturalHeight > img.naturalWidth;
      const [sxr, syr] = tall ? [0.26, 0.78] : [0.37, 0.66];
      sky = { sx: (W - w) / 2 + w * sxr, sy: (H - hh) / 2 + hh * syr, r: Math.min(w, hh) * (tall ? 0.2 : 0.14), top: (H - hh) / 2 + hh * (tall ? 0.6 : 0.5) };
      return;
    }
    const skyGrad = s.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#190a30'); skyGrad.addColorStop(0.4, '#5f2664'); skyGrad.addColorStop(0.7, '#e2748f'); skyGrad.addColorStop(1, '#ffbd88');
    s.fillStyle = skyGrad; s.fillRect(0, 0, W, H);
    // a few stars still visible at the top
    s.fillStyle = 'rgba(255, 240, 250, .7)';
    for (let i = 0; i < 40; i++) { const x = (i * 7919) % W; const y = ((i * 4337) % (H * 0.32)); s.globalAlpha = 0.25 + ((i * 37) % 60) / 100; s.fillRect(x, y, 1.6 * ratio, 1.6 * ratio); }
    s.globalAlpha = 1;
    // setting sun
    const sx = W * 0.3; const sy = H * 0.7; const sr = Math.min(W, H) * 0.115;
    const halo = s.createRadialGradient(sx, sy, 0, sx, sy, sr * 4.4);
    halo.addColorStop(0, 'rgba(255, 232, 176, .85)'); halo.addColorStop(0.25, 'rgba(255, 190, 140, .42)'); halo.addColorStop(1, 'rgba(255, 170, 150, 0)');
    s.fillStyle = halo; s.fillRect(0, 0, W, H);
    s.fillStyle = '#ffe7b8'; s.beginPath(); s.arc(sx, sy, sr, 0, TAU); s.fill();
    // thin bands of cloud
    s.fillStyle = 'rgba(255, 214, 226, .16)';
    for (let i = 0; i < 5; i++) { const y = H * (0.2 + i * 0.085); s.fillRect(W * (0.05 + ((i * 0.23) % 0.5)), y, W * 0.42, 5 * ratio); s.fillRect(W * (0.55 - ((i * 0.17) % 0.4)), y + 14 * ratio, W * 0.3, 3 * ratio); }
    // Mount Fuji, far away, with its snow
    const fx = W * 0.7; const fb = H * 0.66; const fh = Math.min(H * 0.3, W * 0.2); const fw = fh * 1.45;
    s.fillStyle = '#a84a7b';
    s.beginPath(); s.moveTo(fx - fw, fb); s.quadraticCurveTo(fx - fw * 0.35, fb - fh * 0.5, fx - fw * 0.1, fb - fh);
    s.lineTo(fx + fw * 0.1, fb - fh); s.quadraticCurveTo(fx + fw * 0.35, fb - fh * 0.5, fx + fw, fb); s.closePath(); s.fill();
    s.fillStyle = '#ffe6f0';
    s.beginPath(); s.moveTo(fx - fw * 0.1, fb - fh); s.lineTo(fx + fw * 0.1, fb - fh);
    s.lineTo(fx + fw * 0.2, fb - fh * 0.76); s.lineTo(fx + fw * 0.11, fb - fh * 0.82); s.lineTo(fx + fw * 0.03, fb - fh * 0.72);
    s.lineTo(fx - fw * 0.05, fb - fh * 0.83); s.lineTo(fx - fw * 0.12, fb - fh * 0.74); s.lineTo(fx - fw * 0.2, fb - fh * 0.78); s.closePath(); s.fill();
    // three ranges of mountains, darker as they come closer
    [['#853869', 0.66, 0.0042, 0.13, 0], ['#57204f', 0.77, 0.006, 0.1, 3], ['#2a0e2e', 0.885, 0.009, 0.075, 7]].forEach(([col, base, f, amp, ph]) => {
      s.fillStyle = col; s.beginPath(); s.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) { const k = (x / ratio) * f + ph; s.lineTo(x, H * base - Math.abs(Math.sin(k)) * H * amp - Math.sin(k * 2.7) * H * amp * 0.25); }
      s.lineTo(W, H); s.closePath(); s.fill();
    });
    // a torii on the nearest hill
    const tx = W * 0.86; const ty = H * 0.86; const u = Math.min(W, H) * 0.012;
    s.fillStyle = '#16071a';
    s.fillRect(tx - 5 * u, ty - 9 * u, 1.3 * u, 10 * u); s.fillRect(tx + 3.7 * u, ty - 9 * u, 1.3 * u, 10 * u);
    s.fillRect(tx - 6.4 * u, ty - 7 * u, 12.8 * u, 0.9 * u);
    s.beginPath(); s.moveTo(tx - 7.8 * u, ty - 10.6 * u); s.quadraticCurveTo(tx, ty - 9.2 * u, tx + 7.8 * u, ty - 10.6 * u);
    s.lineTo(tx + 7.4 * u, ty - 9 * u); s.quadraticCurveTo(tx, ty - 7.9 * u, tx - 7.4 * u, ty - 9 * u); s.closePath(); s.fill();
    // a branch in blossom, coming in from the top left corner
    s.strokeStyle = '#210c22'; s.lineCap = 'round';
    const branch = (pts, w) => { s.lineWidth = w * ratio; s.beginPath(); s.moveTo(pts[0], pts[1]); s.quadraticCurveTo(pts[2], pts[3], pts[4], pts[5]); s.stroke(); };
    const b = Math.min(W, H) / 700;
    branch([-10, 60 * b, 150 * b, 70 * b, 300 * b, 150 * b], 9); branch([130 * b, 78 * b, 200 * b, 40 * b, 290 * b, 44 * b], 5);
    branch([220 * b, 108 * b, 260 * b, 170 * b, 250 * b, 230 * b], 4); branch([-10, 20 * b, 60 * b, 20 * b, 120 * b, 6 * b], 5);
    const bloom = (x, y, r) => {
      for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU - Math.PI / 2; s.fillStyle = i % 2 ? '#ffb7d0' : '#ffc9dc'; s.beginPath(); s.ellipse(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, r * 0.56, r * 0.4, a, 0, TAU); s.fill(); }
      s.fillStyle = '#ffc878'; s.beginPath(); s.arc(x, y, r * 0.2, 0, TAU); s.fill();
    };
    [[60, 62, 13], [118, 72, 11], [170, 92, 14], [232, 112, 12], [296, 150, 13], [196, 52, 10], [262, 44, 12], [292, 46, 9], [248, 176, 11], [252, 228, 12], [58, 20, 11], [112, 10, 10], [20, 44, 12], [150, 60, 8], [276, 130, 9]]
      .forEach(([x, y, r]) => bloom(x * b, y * b, r * b));
  }

  // ---------------------------------------------------------- the dusk is alive: the sun breathes, clouds drift, stars twinkle
  function lightOfDusk(t, dt) {
    if (!clouds.length) {
      clouds = Array.from({ length: eco() ? 3 : 6 }, (_, i) => ({
        x: Math.random() * W, y: sky.top * (0.15 + 0.8 * Math.random()), w: W * (0.18 + Math.random() * 0.22),
        h: (10 + Math.random() * 18) * ratio, v: (4 + Math.random() * 7) * ratio * (i % 2 ? 1 : 0.7), a: 0.08 + Math.random() * 0.1,
      }));
      stars = Array.from({ length: eco() ? 14 : 30 }, () => ({ x: Math.random() * W, y: Math.random() * sky.top * 0.55, r: (0.6 + Math.random() * 1.2) * ratio, ph: Math.random() * TAU, sp: 0.6 + Math.random() * 1.6 }));
    }
    // stars, only in the upper sky
    for (const st of stars) {
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * st.sp + st.ph));
      g.fillStyle = `rgba(255, 240, 250, ${a})`;
      g.beginPath(); g.arc(st.x, st.y, st.r, 0, TAU); g.fill();
    }
    // the sun's halo breathes, and a few soft rays turn very slowly
    const pulse = 0.5 + 0.5 * Math.sin(t * 0.6);
    const halo = g.createRadialGradient(sky.sx, sky.sy, sky.r * 0.6, sky.sx, sky.sy, sky.r * (3.2 + pulse * 0.6));
    halo.addColorStop(0, `rgba(255, 226, 170, ${0.22 + pulse * 0.12})`);
    halo.addColorStop(1, 'rgba(255, 180, 160, 0)');
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    if (!eco()) {
      g.save(); g.translate(sky.sx, sky.sy); g.rotate(t * 0.02); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 9; i++) {
        g.rotate(TAU / 9);
        const ray = g.createLinearGradient(0, 0, sky.r * 6, 0);
        ray.addColorStop(0, `rgba(255, 210, 170, ${0.03 + 0.02 * Math.sin(t * 0.8 + i)})`); ray.addColorStop(1, 'rgba(255, 210, 170, 0)');
        g.fillStyle = ray; g.beginPath(); g.moveTo(0, 0); g.lineTo(sky.r * 6, -sky.r * 0.35); g.lineTo(sky.r * 6, sky.r * 0.35); g.closePath(); g.fill();
      }
      g.restore();
    }
    // thin pink clouds drifting across
    for (const c of clouds) {
      c.x += c.v * dt;
      if (c.x - c.w > W) c.x = -c.w;
      const cg = g.createLinearGradient(c.x - c.w / 2, 0, c.x + c.w / 2, 0);
      cg.addColorStop(0, 'rgba(255, 200, 220, 0)'); cg.addColorStop(0.5, `rgba(255, 205, 225, ${c.a})`); cg.addColorStop(1, 'rgba(255, 200, 220, 0)');
      g.fillStyle = cg; g.beginPath(); g.ellipse(c.x, c.y, c.w / 2, c.h / 2, 0, 0, TAU); g.fill();
    }
  }

  function drawPetal(p, t) {
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.ph + t * p.sp);
    g.scale(1, 0.5 + 0.5 * Math.abs(Math.sin(t * 1.8 + p.ph)));
    g.globalAlpha = p.a;
    g.fillStyle = p.gold ? '#ffd9a0' : '#ffc1d8';
    const s = p.s;
    g.beginPath(); g.moveTo(0, -s); g.bezierCurveTo(s, -s * 0.7, s, s * 0.7, 0, s); g.bezierCurveTo(-s, s * 0.7, -s, -s * 0.7, 0, -s); g.fill();
    g.fillStyle = p.gold ? 'rgba(255, 170, 90, .55)' : 'rgba(255, 120, 170, .55)';
    g.beginPath(); g.ellipse(0, s * 0.3, s * 0.2, s * 0.5, 0, 0, TAU); g.fill();
    g.restore();
  }

  function draw(now) {
    const t = now / 1000;
    const dt = Math.min(0.08, last ? (now - last) / 1000 : 0.016);
    last = now;
    if (skin === 'space') { space.draw(g, t, dt, !calm()); return; }
    g.drawImage(scenery, 0, 0);
    if (sky) lightOfDusk(t, dt);
    if (glow > 0.01) {   // the sun flares for a moment
      g.fillStyle = `rgba(255, 220, 190, ${glow * 0.22})`; g.fillRect(0, 0, W, H);
      glow *= 0.9;
    }
    const push = 1 + gust * 14;
    gust *= 0.94;
    for (const list of [petals, extra]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.y += p.vy * dt * (1 + gust * 2);
        p.x += (p.vx * push + Math.sin(t * 0.9 + p.ph) * p.sway * ratio) * dt;
        if (p.y > H + 40 || p.x < -140) {
          if (list === extra) { list.splice(i, 1); continue; }
          Object.assign(p, petal(false));
          if (p.x < 0) p.x += W;
        }
        drawPetal(p, t);
      }
    }
    g.globalAlpha = 1;
  }

  function loop(now) {
    frame = 0;
    if (!onCanvas() || document.hidden) return;
    if (!last || now - last >= 1000 / fps() - 2) draw(now);
    const busy = skin === 'space' ? space.busy() : extra.length || gust > 0.02 || glow > 0.02;
    if (!calm() || busy) frame = requestAnimationFrame(loop);
  }
  const kick = () => { if (onCanvas() && !frame && !document.hidden) frame = requestAnimationFrame(loop); };

  function resize() {
    if (!onCanvas()) return;
    if (skin === 'space') {
      ratio = eco() ? 1 : Math.min(1.25, devicePixelRatio || 1);
      W = Math.max(1, Math.round(innerWidth * ratio)); H = Math.max(1, Math.round(innerHeight * ratio));
      canvas.width = W; canvas.height = H;
      space = space || createSpaceScene();
      space.setMode(mode);
      space.resize(W, H, ratio, quality);
      last = 0;
      draw(performance.now());
      kick();
      return;
    }
    ratio = 1;   // the painting is soft: full resolution only made each frame 2 to 4 times heavier
    W = Math.max(1, Math.round(innerWidth * ratio)); H = Math.max(1, Math.round(innerHeight * ratio));
    canvas.width = W; canvas.height = H;
    clouds = []; stars = [];
    paintScenery();
    petals = Array.from({ length: wanted() }, () => petal(true));
    last = 0;
    draw(performance.now());
    kick();
  }
  function setSkin(key) {
    skin = key;
    cancelAnimationFrame(frame); frame = 0;
    if (onCanvas()) resize();
    else { cancelAnimationFrame(frame); frame = 0; }
  }

  // ---------------------------------------------------------- 💧 glass: reactions of the wallpaper
  function wallpaperClass(name, ms) {
    if (!wallpaper) return;
    wallpaper.classList.remove(name);
    void wallpaper.offsetWidth;
    wallpaper.classList.add(name);
    setTimeout(() => wallpaper.classList.remove(name), ms);
  }
  function confetti(n) {
    if (calm()) return;
    const colors = ['#0a84ff', '#64d2ff', '#bf5af2', '#ff375f', '#ff9f0a', '#30d158', '#ffffff'];
    const box = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'wp-confetti' }));
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < n; i++) {
      const el = box.appendChild(document.createElement('i'));
      el.style.background = colors[i % colors.length];
      el.style.left = `${Math.random() * 100}%`;
      const drift = (Math.random() - 0.5) * 240;
      el.animate([
        { transform: 'translate(0, -20px) rotate(0deg)', opacity: 1 },
        { transform: `translate(${drift}px, ${innerHeight + 40}px) rotate(${(Math.random() - 0.5) * 900}deg)`, opacity: 0.9 },
      ], { duration: 1800 + Math.random() * 1600, delay: Math.random() * 500, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' });
    }
    setTimeout(() => box.remove(), 4200);
  }

  window.addEventListener('resize', () => { clearTimeout(resize.t); resize.t = setTimeout(resize, 150); });
  document.addEventListener('visibilitychange', () => { last = 0; kick(); });
  reduced.addEventListener?.('change', kick);
  setSkin(skin);

  return {
    get mode() { return mode; },
    setMode(m) {
      if (m === mode) return;
      mode = m;
      if (skin === 'space') { space.setMode(m); kick(); }
      if (skin === 'sakura') { const n = wanted(); while (petals.length > n) petals.pop(); while (petals.length < n) petals.push(petal(true)); kick(); }
    },
    setSkin,
    setTheme() {},
    setQuality(q) { quality = q; resize(); },
    /** A little sign of life (message sent, button pressed). */
    pulse() {
      if (skin === 'space') { if (!calm()) { space.pulse(); kick(); } return; }
      if (skin === 'sakura') { glow = 1; gust = Math.max(gust, 0.25); kick(); } else wallpaperClass('pulse', 800);
    },
    /** Transition between two screens (login → app). */
    async warpJump() {
      if (calm()) return;
      if (skin === 'space') { space.warp(); kick(); } else if (skin === 'sakura') { gust = 1; glow = 0.8; for (let i = 0; i < (eco() ? 20 : 50); i++) extra.push(Object.assign(petal(true), { x: W + Math.random() * W * 0.6 })); kick(); } else wallpaperClass('warp', 900);
      await wait(650);
    },
    /** Something to celebrate (account created, birthday…). */
    celebrate(big) {
      if (calm()) return;
      if (skin === 'space') { space.celebrate(big); kick(); } else if (skin === 'sakura') {
        const n = (big ? 120 : 50) * (eco() ? 0.5 : 1);
        for (let i = 0; i < n; i++) extra.push(Object.assign(petal(false), { gold: i % 3 === 0, y: -20 - Math.random() * H * 0.5, vy: (60 + Math.random() * 80) * ratio }));
        glow = 1;
        kick();
      } else { wallpaperClass('pulse', 800); confetti(big ? 70 : 32); }
    },
  };
}
