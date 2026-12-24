// 🚀 Espace: the living sky of the « space » style, drawn on the 2D canvas of backdrop.js (which runs the loop).
// The still picture (deep sky, nebulae, faint galaxy) and the ringed planet are painted once per size; each frame only
// adds the stars in three depths, a shooting star or a small rocket now and then, and the reactions of the app.
const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[(Math.random() * list.length) | 0];
const STAR_COLORS = ['#ffffff', '#ffffff', '#cfd9ff', '#a0f0ff', '#d9ccff', '#ffe2b8', '#ffc7ee'];
const SPARK_COLORS = ['#7c5cff', '#00d4ff', '#ff4fd8', '#ffcf6b', '#3dffa8', '#ffffff'];

export function createSpaceScene() {
  let W = 0; let H = 0; let ratio = 1; let eco = false; let mode = 'auth';
  let still = null;                 // sky + nebulae
  let planet = null;                // { img, x, y, size }
  let layers = [];                  // stars: far → near
  let shooting = [];
  let sparks = [];
  let rocket = null;
  let nextShot = 2; let nextRocket = 7;
  let flash = 0;                    // stars brighten for a moment (pulse)
  let warp = 0;                     // hyperspace: seconds left
  let px = 0; let py = 0; let tx = 0; let ty = 0;   // parallax following the pointer
  const WARP = 1.15;

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    tx = (e.clientX / innerWidth) - 0.5; ty = (e.clientY / innerHeight) - 0.5;
  }, { passive: true });

  const sheet = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) });

  function cloud(s, x, y, rx, ry, rgb, a, angle = 0) {
    s.save();
    s.translate(x, y); s.rotate(angle); s.scale(rx, ry);
    const grad = s.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, `rgba(${rgb}, ${a})`);
    grad.addColorStop(0.55, `rgba(${rgb}, ${a * 0.4})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    s.fillStyle = grad; s.beginPath(); s.arc(0, 0, 1, 0, TAU); s.fill();
    s.restore();
  }

  function paintSky() {
    still = sheet(W, H);
    const s = still.getContext('2d');
    const base = s.createLinearGradient(0, 0, W * 0.3, H);
    base.addColorStop(0, '#070519'); base.addColorStop(0.55, '#0a0624'); base.addColorStop(1, '#03020c');
    s.fillStyle = base; s.fillRect(0, 0, W, H);
    const m = Math.max(W, H);
    s.globalCompositeOperation = 'lighter';
    cloud(s, W * 0.82, H * 0.86, m * 0.52, m * 0.34, '124, 92, 255', 0.3, -0.35);
    cloud(s, W * 0.08, H * 0.1, m * 0.4, m * 0.26, '255, 79, 216', 0.14, -0.5);
    cloud(s, W * 0.62, H * 0.24, m * 0.34, m * 0.2, '0, 180, 255', 0.11, -0.45);
    cloud(s, W * 0.18, H * 0.92, m * 0.34, m * 0.24, '40, 90, 220', 0.17, 0.2);
    // smaller puffs give the nebulae some texture
    for (let i = 0; i < 26; i++) {
      const k = i / 26;
      cloud(s, W * (0.02 + k) + rand(-60, 60) * ratio, H * (0.9 - k * 0.78) + rand(-70, 70) * ratio,
        rand(40, 150) * ratio, rand(24, 80) * ratio, pick(['124, 92, 255', '0, 212, 255', '255, 79, 216', '150, 120, 255']), rand(0.025, 0.07), -0.6);
    }
    // a faint band of far stars, like the Milky Way
    const dots = Math.round(Math.min(1400, (W * H) / (1100 * ratio)) * (eco ? 0.5 : 1));
    for (let i = 0; i < dots; i++) {
      const k = Math.random();
      const spread = (Math.random() - Math.random()) * H * 0.22;
      s.globalAlpha = rand(0.12, 0.55);
      s.fillStyle = pick(STAR_COLORS);
      const d = rand(0.5, 1.3) * ratio;
      s.fillRect(k * W + spread * 0.4, H * (0.92 - k * 0.8) + spread, d, d);
    }
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-over';
  }

  function paintPlanet() {
    const tall = W / H < 0.8;
    const r = Math.round(Math.min(W, H) * (tall ? 0.15 : 0.17));
    const size = r * 5.2;
    const img = sheet(size, size);
    const s = img.getContext('2d');
    const c = size / 2;
    s.translate(c, c);
    // atmosphere
    const air = s.createRadialGradient(0, 0, r * 0.95, 0, 0, r * 1.45);
    air.addColorStop(0, 'rgba(140, 120, 255, .45)'); air.addColorStop(1, 'rgba(0, 212, 255, 0)');
    s.fillStyle = air; s.beginPath(); s.arc(0, 0, r * 1.45, 0, TAU); s.fill();
    const ring = (from, to) => {
      s.save(); s.rotate(-0.34); s.scale(1, 0.27);
      [[1.42, 0.16, '255, 207, 107', 0.45], [1.66, 0.24, '190, 170, 255', 0.62], [1.98, 0.1, '0, 212, 255', 0.5], [2.2, 0.05, '255, 79, 216', 0.4]]
        .forEach(([at, w, rgb, a]) => { s.strokeStyle = `rgba(${rgb}, ${a})`; s.lineWidth = r * w; s.beginPath(); s.arc(0, 0, r * at, from, to); s.stroke(); });
      s.restore();
    };
    ring(Math.PI, TAU);   // behind the planet
    s.save();
    s.beginPath(); s.arc(0, 0, r, 0, TAU); s.clip();
    const body = s.createLinearGradient(0, -r, 0, r);
    body.addColorStop(0, '#8f7cff'); body.addColorStop(0.45, '#5a3fd0'); body.addColorStop(0.75, '#8c3fb4'); body.addColorStop(1, '#3a1d74');
    s.fillStyle = body; s.fillRect(-r, -r, r * 2, r * 2);
    s.rotate(-0.34);
    [[-0.62, 0.11, '255, 190, 240', 0.28], [-0.36, 0.06, '140, 230, 255', 0.34], [-0.08, 0.17, '255, 160, 225', 0.2], [0.24, 0.07, '255, 214, 150', 0.3], [0.5, 0.14, '40, 20, 110', 0.4], [0.76, 0.06, '150, 220, 255', 0.2]]
      .forEach(([y, h, rgb, a]) => { s.fillStyle = `rgba(${rgb}, ${a})`; s.beginPath(); s.ellipse(0, y * r, r * 1.3, h * r, 0, 0, TAU); s.fill(); });
    s.rotate(0.34);
    // the night side, lit from the upper left
    const shade = s.createRadialGradient(-r * 0.55, -r * 0.55, r * 0.1, -r * 0.2, -r * 0.2, r * 1.7);
    shade.addColorStop(0, 'rgba(255, 245, 255, .28)'); shade.addColorStop(0.35, 'rgba(20, 8, 60, 0)'); shade.addColorStop(0.72, 'rgba(8, 3, 30, .7)'); shade.addColorStop(1, 'rgba(3, 2, 12, .94)');
    s.fillStyle = shade; s.fillRect(-r, -r, r * 2, r * 2);
    s.restore();
    ring(0, Math.PI);     // in front of it
    // a little moon
    const moon = s.createRadialGradient(-r * 1.72, -r * 1.2, 1, -r * 1.66, -r * 1.14, r * 0.2);
    moon.addColorStop(0, '#fff3da'); moon.addColorStop(1, '#4a3a63');
    // (not on an upright phone: it would sit alone between the buttons of the top bar)
    if (!tall) { s.fillStyle = moon; s.beginPath(); s.arc(-r * 1.66, -r * 1.14, r * 0.17, 0, TAU); s.fill(); }
    planet = { img, size, x: W * (tall ? 0.9 : 0.9), y: H * (tall ? 0.1 : 0.82) };
  }

  function makeStars() {
    const area = (W * H) / (ratio * ratio);
    const k = (eco ? 0.5 : 1) * Math.min(1.5, area / 1000000);
    // [count, radius, drift px/s, parallax px]
    layers = [[150, 0.75, 2, 6], [70, 1.15, 5, 16], [22, 1.8, 10, 32]].map(([n, r, v, par], depth) => ({
      v: v * ratio, par: par * ratio,
      stars: Array.from({ length: Math.round(n * k) + 6 }, () => ({
        x: Math.random() * W, y: Math.random() * H, r: r * ratio * rand(0.6, 1.25), c: pick(STAR_COLORS),
        ph: Math.random() * TAU, sp: rand(0.5, 2.4), a: 0.45 + depth * 0.2, halo: depth === 2 && Math.random() < 0.5,
      })),
    }));
  }

  function shootingStar() {
    const speed = rand(700, 1100) * ratio;
    const angle = rand(0.3, 0.62);
    const dir = Math.random() < 0.7 ? -1 : 1;
    shooting.push({ x: dir < 0 ? rand(W * 0.3, W * 1.05) : rand(-W * 0.05, W * 0.7), y: rand(-20, H * 0.45), vx: Math.cos(angle) * speed * dir, vy: Math.sin(angle) * speed, life: 0, max: rand(0.7, 1.1), c: pick(['160, 240, 255', '255, 255, 255', '255, 190, 240']) });
  }

  function launchRocket(up) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    rocket = up
      ? { x: rand(W * 0.2, W * 0.8), y: H + 60 * ratio, vx: rand(-50, 50) * ratio, vy: -H * 0.55, s: 1.5, smoke: [] }
      : { x: dir > 0 ? -60 * ratio : W + 60 * ratio, y: rand(H * 0.3, H * 0.8), vx: rand(70, 105) * ratio * dir, vy: -rand(14, 34) * ratio, s: 1, smoke: [] };
  }

  function drawRocket(g, t, dt) {
    const r = rocket;
    r.x += r.vx * dt; r.y += r.vy * dt + Math.sin(t * 2.2) * 6 * ratio * dt;
    const u = 11 * ratio * r.s;
    const a = Math.atan2(r.vy, r.vx);
    r.smoke.push({ x: r.x - Math.cos(a) * u * 2.1, y: r.y - Math.sin(a) * u * 2.1, life: 1 });
    if (r.smoke.length > 34) r.smoke.shift();
    g.globalCompositeOperation = 'lighter';
    for (const p of r.smoke) {
      p.life -= dt * 1.1;
      if (p.life <= 0) continue;
      g.fillStyle = `rgba(${p.life > 0.75 ? '255, 207, 107' : '124, 92, 255'}, ${p.life * 0.35})`;
      g.beginPath(); g.arc(p.x, p.y, u * (0.18 + (1 - p.life) * 0.55), 0, TAU); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    g.save();
    g.translate(r.x, r.y); g.rotate(a);
    const fl = 1 + Math.sin(t * 34) * 0.22;
    g.fillStyle = '#ffcf6b';
    g.beginPath(); g.moveTo(-u * 1.1, -u * 0.34); g.quadraticCurveTo(-u * (1.9 + fl * 0.5), 0, -u * 1.1, u * 0.34); g.closePath(); g.fill();
    g.fillStyle = '#ff4fd8';
    for (const side of [-1, 1]) { g.beginPath(); g.moveTo(-u * 0.25, side * u * 0.42); g.lineTo(-u * 1.25, side * u * 0.95); g.lineTo(-u * 1.05, side * u * 0.3); g.closePath(); g.fill(); }
    g.fillStyle = '#eceaff';
    g.beginPath(); g.moveTo(u * 1.5, 0); g.quadraticCurveTo(u * 0.55, -u * 0.72, -u * 1.15, -u * 0.46); g.lineTo(-u * 1.15, u * 0.46); g.quadraticCurveTo(u * 0.55, u * 0.72, u * 1.5, 0); g.fill();
    g.fillStyle = '#7c5cff';
    g.beginPath(); g.arc(u * 0.28, 0, u * 0.28, 0, TAU); g.fill();
    g.fillStyle = '#a0f0ff';
    g.beginPath(); g.arc(u * 0.28, 0, u * 0.17, 0, TAU); g.fill();
    g.restore();
    if (r.x < -120 * ratio || r.x > W + 120 * ratio || r.y < -120 * ratio) rocket = null;
  }

  function burst(x, y, n) {
    const c = pick(SPARK_COLORS);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.1, 0.1);
      const v = rand(90, 250) * ratio;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.9, 1.7), c: i % 4 ? c : pick(SPARK_COLORS), wait: 0 });
    }
  }

  function resize(width, height, scale, quality) {
    W = width; H = height; ratio = scale; eco = quality === 'eco';
    shooting = []; sparks = []; rocket = null;
    paintSky(); paintPlanet(); makeStars();
  }

  /** One frame. `moving` is false in calm / reduced-motion mode: a still sky, nothing is launched. */
  function draw(g, t, dt, moving) {
    g.drawImage(still, 0, 0);
    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    const speed = warp > 0 ? Math.sin((warp / WARP) * Math.PI) : 0;   // 0 → 1 → 0
    warp = Math.max(0, warp - dt);
    const cx = W / 2; const cy = H / 2;
    for (const [i, layer] of layers.entries()) {
      const ox = moving ? -px * layer.par : 0; const oy = moving ? -py * layer.par : 0;
      for (const s of layer.stars) {
        if (moving) { s.x -= layer.v * dt; if (s.x < -4) { s.x = W + 4; s.y = Math.random() * H; } }
        const tw = moving ? 0.5 + 0.5 * Math.sin(t * s.sp + s.ph) : 0.7;
        const x = s.x + ox; const y = s.y + oy;
        g.globalAlpha = Math.min(1, s.a * (0.45 + 0.55 * tw) + flash * 0.4);
        if (speed > 0.02) {   // hyperspace: every star stretches away from the centre
          const k = speed * (0.12 + i * 0.16);
          g.strokeStyle = s.c; g.lineWidth = s.r * 1.3;
          g.beginPath(); g.moveTo(x + (x - cx) * k * 0.2, y + (y - cy) * k * 0.2); g.lineTo(x + (x - cx) * (k + 0.02), y + (y - cy) * (k + 0.02)); g.stroke();
          continue;
        }
        g.fillStyle = s.c;
        g.beginPath(); g.arc(x, y, s.r * (1 + flash * 0.5), 0, TAU); g.fill();
        if (s.halo) {   // the closest stars sparkle with a small cross
          const l = s.r * (2.5 + 3 * tw);
          g.globalAlpha *= 0.4;
          g.fillRect(x - l, y - 0.5 * ratio, l * 2, ratio); g.fillRect(x - 0.5 * ratio, y - l, ratio, l * 2);
        }
      }
    }
    g.globalAlpha = 1;
    flash = flash > 0.02 ? flash * Math.pow(0.04, dt) : 0;
    const bob = moving ? Math.sin(t * 0.25) * 6 * ratio : 0;
    g.drawImage(planet.img, planet.x - planet.size / 2 - (moving ? px * 22 * ratio : 0), planet.y - planet.size / 2 + bob - (moving ? py * 22 * ratio : 0));
    if (speed > 0.02) {
      const glow = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.6);
      glow.addColorStop(0, `rgba(190, 220, 255, ${speed * 0.45})`); glow.addColorStop(0.35, `rgba(124, 92, 255, ${speed * 0.2})`); glow.addColorStop(1, 'rgba(124, 92, 255, 0)');
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
    }
    if (moving) {
      nextShot -= dt; nextRocket -= dt;
      if (nextShot <= 0) { nextShot = rand(4, mode === 'app' ? 14 : 8) * (eco ? 2 : 1); shootingStar(); }
      if (nextRocket <= 0 && !rocket) { nextRocket = rand(24, 48) * (eco ? 2 : 1); launchRocket(false); }
    }
    for (let i = shooting.length - 1; i >= 0; i--) {
      const s = shooting[i];
      s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt;
      if (s.life > s.max) { shooting.splice(i, 1); continue; }
      const a = Math.sin((s.life / s.max) * Math.PI);
      const trail = g.createLinearGradient(s.x, s.y, s.x - s.vx * 0.16, s.y - s.vy * 0.16);
      trail.addColorStop(0, `rgba(${s.c}, ${a})`); trail.addColorStop(1, `rgba(${s.c}, 0)`);
      g.strokeStyle = trail; g.lineWidth = 2 * ratio; g.lineCap = 'round';
      g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(s.x - s.vx * 0.16, s.y - s.vy * 0.16); g.stroke();
    }
    if (rocket) drawRocket(g, t, dt);
    if (sparks.length) {
      g.globalCompositeOperation = 'lighter';
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        if (p.wait > 0) { p.wait -= dt; continue; }
        p.life -= dt;
        if (p.life <= 0) { sparks.splice(i, 1); continue; }
        p.vx *= Math.pow(0.25, dt); p.vy = p.vy * Math.pow(0.25, dt) + 70 * ratio * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        g.globalAlpha = Math.min(1, p.life);
        g.strokeStyle = p.c; g.lineWidth = 2.4 * ratio;
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05); g.stroke();
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
  }

  return {
    resize,
    draw,
    setMode(m) { mode = m; },
    /** Something is still moving: keep drawing even in calm mode. */
    busy: () => warp > 0 || flash > 0 || sparks.length > 0 || shooting.length > 0 || !!rocket,
    reacting: () => warp > 0 || sparks.length > 0,
    pulse() { flash = 1; if (shooting.length < 2) shootingStar(); },
    warp() { warp = WARP; },
    celebrate(big) {
      flash = 1;
      const bursts = big ? 6 : 3;
      for (let b = 0; b < bursts; b++) {
        const from = sparks.length;
        burst(rand(W * 0.15, W * 0.85), rand(H * 0.12, H * 0.55), eco ? 18 : 36);
        for (let i = from; i < sparks.length; i++) sparks[i].wait = b * 0.28;
      }
      if (big) launchRocket(true);
      shootingStar();
    },
  };
}
