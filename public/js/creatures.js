// 🐾 Compagnon de la classe : le moteur de dessin des créatures (100 espèces et leurs œufs).
// Module pur : aucune dépendance, aucun accès réseau. creatureSVG() rend une chaîne (tests, <img src="data:…">),
// drawCreature() un élément SVG vivant (animé par pets.css). Tout ce qui est dessiné vient des constantes de ce
// fichier, jamais d'un texte saisi par un membre : pas d'id, pas de dégradé, pas de filtre, pas de texte.
// Les mêmes calculs que firestore.rules (speciesAt, stageOf) : à garder identiques.

export const TIERS = [
  { id: 'commun', label: 'Commun', n: 50, odds: 60, stages: 3 },
  { id: 'rare', label: 'Rare', n: 30, odds: 28, stages: 4 },
  { id: 'epique', label: 'Épique', n: 15, odds: 10, stages: 4 },
  { id: 'legendaire', label: 'Légendaire', n: 5, odds: 2, stages: 4 },
];
export const ELEMENTS = [
  { id: 'feuille', label: 'Feuille', emoji: '🌿', prefix: 'Herbi', h: 118, s: 52, l: 64, accent: '#6fd47e', accent2: '#2f9e57' },
  { id: 'goutte', label: 'Goutte', emoji: '💧', prefix: 'Aqua', h: 205, s: 75, l: 70, accent: '#62c6ff', accent2: '#2b86d9' },
  { id: 'braise', label: 'Braise', emoji: '🔥', prefix: 'Flam', h: 20, s: 90, l: 66, accent: '#ff8a3d', accent2: '#ffd35c' },
  { id: 'flocon', label: 'Flocon', emoji: '❄️', prefix: 'Givri', h: 200, s: 55, l: 88, accent: '#bfeaff', accent2: '#4aa3df' },
  { id: 'petale', label: 'Pétale', emoji: '🌸', prefix: 'Flori', h: 335, s: 80, l: 80, accent: '#ff9cc8', accent2: '#ffd35c' },
];
// 20 familles, rangées par rareté : les ids 0-49 sont communs, 50-79 rares, 80-94 épiques, 95-99 légendaires.
export const FAMILIES = [
  ['chat', 'Chat', 'minou', 28, 75, 70], ['lapin', 'Lapin', 'lapinou', 30, 30, 88], ['hamster', 'Hamster', 'hamstou', 36, 78, 72],
  ['manchot', 'Manchot', 'pingou', 222, 30, 66], ['grenouille', 'Grenouille', 'rainette', 105, 55, 62], ['tortue', 'Tortue', 'tortue', 90, 45, 64],
  ['herisson', 'Hérisson', 'piquou', 28, 45, 68], ['chiot', 'Chiot', 'toutou', 34, 55, 72], ['caneton', 'Caneton', 'canou', 50, 92, 70],
  ['souris', 'Souris', 'souris', 260, 14, 82],
  ['renard', 'Renard', 'goupil', 22, 88, 63], ['loutre', 'Loutre', 'loutrou', 26, 45, 62], ['chouette', 'Chouette', 'hibou', 32, 42, 68],
  ['koala', 'Koala', 'koala', 225, 12, 76], ['faon', 'Faon', 'faon', 28, 62, 66], ['phoque', 'Phoque', 'phoquy', 210, 22, 82],
  ['axolotl', 'Axolotl', 'lotl', 340, 78, 80], ['capybara', 'Capybara', 'capy', 28, 45, 62], ['pandaroux', 'Panda roux', 'pandou', 14, 82, 60],
  ['dragonnet', 'Dragonnet', 'dragonnet', 165, 55, 62],
].map(([id, label, suffix, h, s, l]) => ({ id, label, suffix, h, s, l }));
export const STAGE_NAMES = ['Bébé', 'Junior', 'Adulte', 'Majestueux'];
/** Niveau à partir duquel chaque stade commence : communs (3 stades), puis rares, épiques et légendaires (4). */
export const STAGE_AT = [[1, 6, 15], [1, 5, 12, 20]];

const tierOfFamily = (f) => (f < 10 ? 0 : f < 16 ? 1 : f < 19 ? 2 : 3);
function speciesName(f, e) {
  const p = ELEMENTS[e].prefix;
  const s = FAMILIES[f].suffix;
  return p + (p.at(-1).toLowerCase() === s[0] ? s.slice(1) : s);
}

// ------------------------------------------------------------ couleurs
function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
// The element gives the colour family (every 🌿 is greenish, every 💧 bluish…), the animal nudges the hue by up to
// 38° and brings its own saturation and lightness (a pale rabbit, a vivid duckling, a grey koala).
function palette(f, e) {
  const F = FAMILIES[f];
  const E = ELEMENTS[e];
  // The animal keeps its own colours (a red fox, a grey koala); the element only tints them a little and brings its
  // accessories (leaf, flame, flower…). Muted tones and a softer outline: less sticker, more storybook.
  const h = F.h + Math.max(-14, Math.min(14, ((((E.h - F.h + 540) % 360) - 180) * 0.12)));
  const frost = e === 3;
  const s = frost ? Math.min(22, F.s * 0.3 + 6) : Math.min(70, F.s * 0.72);
  const l = frost ? 84 : Math.min(80, Math.max(52, F.l));
  return {
    body: hsl(h, s, l), deep: hsl(h, s * 0.9, l - 13), belly: hsl(h - 4, s * 0.35, Math.min(93, l + 18)),
    dark: hsl(h, Math.min(45, s * 0.75), Math.max(22, l - 34)), inner: '#e9a9b8', shade: hsl(h + 8, Math.min(50, s * 0.8), Math.max(18, l - 40)),
    accent: E.accent, accent2: E.accent2, blush: ['#ff8fb1', '#ff8fb1', '#ff9a5a', '#8fd0ff', '#ff7fae'][e],
  };
}
const GHOST_PAL = { body: '#ebe7ff', deep: '#d4ccf7', belly: '#ffffff', dark: '#9a90c8', inner: '#f3e8ff', accent: '#d8d0ff', accent2: '#c8bff2', blush: '#ffc6da' };
const EYE = '#1c1418';
// iris: amber for the hunters (cat, fox, owl, dragon), warm brown for the others
const IRIS = (f) => ([0, 10, 12, 19].includes(f) ? '#b9852f' : f === 16 ? '#3a2a33' : '#6a4529');
const GOLD = '#ffd36b';
const GOLD_DARK = '#b8862b';
const ORANGE = '#ffad4d';

export const SPECIES = Array.from({ length: 100 }, (_, id) => {
  const family = Math.floor(id / 5);
  const element = id % 5;
  const tier = tierOfFamily(family);
  return { id, family, element, tier, stages: TIERS[tier].stages, name: speciesName(family, element), palette: palette(family, element) };
});

// ------------------------------------------------------------ règles du jeu partagées avec firestore.rules
/** Espèce tirée de la milliseconde (serveur) où l'œuf a été pondu : 60 % commun, 28 % rare, 10 % épique, 2 % légendaire. */
export function speciesAt(ms) {
  const m = ms % 100;
  const k = Math.floor(ms / 100);
  return m < 60 ? k % 50 : m < 88 ? 50 + (k % 30) : m < 98 ? 80 + (k % 15) : 95 + (k % 5);
}
export const stageOf = (sp, l) => (sp < 50 ? (l < 6 ? 1 : l < 15 ? 2 : 3) : (l < 5 ? 1 : l < 12 ? 2 : l < 20 ? 3 : 4));
export const stageTitle = (sp, stage) => (stage === 4 && sp >= 95 ? 'Ancestral' : STAGE_NAMES[stage - 1] || '');
export const tierOf = (sp) => TIERS[SPECIES[sp]?.tier ?? 0];
/** Niveau de la prochaine évolution, ou null au dernier stade. */
export const nextStageAt = (sp, stage) => STAGE_AT[sp < 50 ? 0 : 1][stage] ?? null;

// ------------------------------------------------------------ petite boîte à outils SVG (arbre { t: tag, a: attributs, k: enfants })
const r1 = (n) => Math.round(n * 10) / 10;
const D = (s, ...v) => s.reduce((o, x, i) => o + x + (i < v.length ? r1(v[i]) : ''), '');
const N = (t, a, ...k) => ({ t, a: a || {}, k: k.flat(9).filter(Boolean) });
const NS = { stroke: 'none' };
const circ = (cx, cy, r, fill, x) => N('circle', { cx: r1(cx), cy: r1(cy), r: r1(r), fill, ...x });
const ell = (cx, cy, rx, ry, fill, x, rot) => N('ellipse', {
  cx: r1(cx), cy: r1(cy), rx: r1(rx), ry: r1(ry), fill, ...x, ...(rot ? { transform: D`rotate(${rot} ${cx} ${cy})` } : {}),
});
const pth = (d, fill, x) => N('path', { d, fill, ...x });
const grp = (a, ...k) => N('g', a, ...k);
const sym = (fn) => [fn(-1), fn(1)];
const line = (d, w, x) => pth(d, 'none', { 'stroke-width': w, ...x });

/** Seeded random numbers: every device draws the same creature. */
function rng(str) {
  let a = 2166136261;
  for (const ch of str) { a ^= ch.codePointAt(0); a = Math.imul(a, 16777619) >>> 0; }
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Teardrop pointing from (x, y) towards `ang` degrees (0 = right, 90 = up): leaves, petals, feathers, flames, tails. */
function petal(x, y, len, w, ang, fill, extra) {
  const a = (ang * Math.PI) / 180;
  const ux = Math.cos(a);
  const uy = -Math.sin(a);
  const px = -uy;
  const py = ux;
  const P = (k, s) => [x + ux * len * k + px * w * s, y + uy * len * k + py * w * s];
  const [a1, a2, b1, b2] = [P(0.12, 1.25), P(0.72, 0.95), P(0.72, -0.95), P(0.12, -1.25)];
  return pth(D`M${x} ${y}C${a1[0]} ${a1[1]} ${a2[0]} ${a2[1]} ${x + ux * len} ${y + uy * len}C${b1[0]} ${b1[1]} ${b2[0]} ${b2[1]} ${x} ${y}Z`, fill, extra);
}
/** Rounded triangle (ears, tufts, horns). */
function tri(a, b, d, fill, extra, bulge = 0.14) {
  const gx = (a[0] + b[0] + d[0]) / 3;
  const gy = (a[1] + b[1] + d[1]) / 3;
  const ctl = (p, q) => {
    const mx = (p[0] + q[0]) / 2;
    const my = (p[1] + q[1]) / 2;
    const l = Math.hypot(mx - gx, my - gy) || 1;
    const e = Math.hypot(q[0] - p[0], q[1] - p[1]) * bulge;
    return [mx + ((mx - gx) / l) * e, my + ((my - gy) / l) * e];
  };
  const c1 = ctl(a, b);
  const c2 = ctl(b, d);
  return pth(D`M${a[0]} ${a[1]}Q${c1[0]} ${c1[1]} ${b[0]} ${b[1]}Q${c2[0]} ${c2[1]} ${d[0]} ${d[1]}Z`, fill, extra);
}
const shrink = (pts, k, dy = 0) => {
  const gx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const gy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return pts.map(([x, y]) => [x + (gx - x) * k, y + (gy - y) * k + dy]);
};
/** A point on the head, in head radii (kx sideways, ky upwards from the centre). */
const at = (c, s, kx, ky) => [50 + s * c.hrx * kx, c.hy - c.hry * ky];
/** A point around the body, in body radii (kx sideways, ky downwards from the centre). */
const bt = (c, kx, ky) => [50 + c.brx * kx, c.by + c.bry * ky];
function ear(c, s, b1, tp, b2, fill, inner, k = 0.42) {
  const pts = [at(c, s, ...b1), at(c, s, ...tp), at(c, s, ...b2)];
  return [tri(...pts, fill), inner ? tri(...shrink(pts, k, c.hr * 0.05), inner, NS) : null];
}
/** An outlined tube (thin tails, antlers, vines): a dark stroke under a coloured one. */
const tube = (d, w, fill, dark) => [line(d, w + 3, { stroke: dark }), line(d, w, { stroke: fill })];
function curve(c, p0, p1, p2, p3) {
  const [a, b, d, e] = [p0, p1, p2, p3].map(([kx, ky]) => bt(c, kx, ky));
  return { d: D`M${a[0]} ${a[1]}C${b[0]} ${b[1]} ${d[0]} ${d[1]} ${e[0]} ${e[1]}`, end: e };
}
const drop = (x, y, r, fill, extra) => pth(D`M${x} ${y - r * 1.7}C${x + r * 0.5} ${y - r} ${x + r} ${y - r * 0.5} ${x + r} ${y}C${x + r} ${y + r * 0.6} ${x + r * 0.55} ${y + r} ${x} ${y + r}C${x - r * 0.55} ${y + r} ${x - r} ${y + r * 0.6} ${x - r} ${y}C${x - r} ${y - r * 0.5} ${x - r * 0.5} ${y - r} ${x} ${y - r * 1.7}Z`, fill, extra);
const heart = (x, y, r, fill, extra) => pth(D`M${x} ${y + r * 0.9}C${x - r * 1.6} ${y - r * 0.1} ${x - r * 0.9} ${y - r * 1.25} ${x} ${y - r * 0.45}C${x + r * 0.9} ${y - r * 1.25} ${x + r * 1.6} ${y - r * 0.1} ${x} ${y + r * 0.9}Z`, fill, extra);
function flower(x, y, r, fill, mid = '#ffd35c') {
  const petals = [0, 1, 2, 3, 4].map((k) => {
    const a = ((k * 72 - 90) * Math.PI) / 180;
    return circ(x + Math.cos(a) * r * 0.58, y + Math.sin(a) * r * 0.58, r * 0.5, fill);
  });
  return grp({ stroke: '#c8507f', 'stroke-width': 0.7 }, petals, circ(x, y, r * 0.32, mid, NS));
}
function flame(x, y, size, P, ang = 90) {
  return grp(NS,
    petal(x, y, size * 1.25, size * 0.42, ang, P.accent, { stroke: '#e0522a', 'stroke-width': 0.8 }),
    petal(x - size * 0.28, y + size * 0.05, size * 0.75, size * 0.26, ang + 28, P.accent, { stroke: '#e0522a', 'stroke-width': 0.7 }),
    petal(x + size * 0.28, y + size * 0.05, size * 0.75, size * 0.26, ang - 28, P.accent, { stroke: '#e0522a', 'stroke-width': 0.7 }),
    petal(x, y, size * 0.7, size * 0.22, ang, P.accent2));
}
function leafPair(x, y, len, P, spread = 42) {
  return [petal(x, y, len, len * 0.42, 90 + spread, P.accent, { 'stroke-width': 0.9, stroke: P.accent2 }),
    petal(x, y, len, len * 0.42, 90 - spread, P.accent, { 'stroke-width': 0.9, stroke: P.accent2 })];
}

// ------------------------------------------------------------ proportions par stade (la tête rapetisse en grandissant)
const GEO = [
  { s: 0.82, hy: 47, hr: 18.5, bx: 14.5, bry: 16 },
  { s: 0.9, hy: 42.5, hr: 17.2, bx: 16, bry: 19 },
  { s: 0.97, hy: 38.5, hr: 16.4, bx: 17.5, bry: 21.5 },
  { s: 1.02, hy: 36, hr: 16.4, bx: 18.8, bry: 23 },
];
const GROUND = 91;

// ------------------------------------------------------------ les 20 familles
// hk / bk: head and body ellipse factors; eye: [height, spacing, size] factors; mouth: 'cat' | 'smile' | 'wide' | 'none'.
const FAM = [
  { mouth: 'cat', draw(c, o) {   // chat
    const { hr, P, i } = c;
    o.ears.push(sym((s) => ear(c, s, [0.22, 0.8], [0.82, 1.4 + i * 0.04], [0.97, 0.3], P.body, P.inner)));
    const t = curve(c, [0.7, 0.6], [1.5, 0.8], [1.65, -0.3], [1.25, -0.8 - i * 0.1]);
    o.tail.push(tube(t.d, hr * 0.2, P.body, P.dark), i ? circ(t.end[0], t.end[1], hr * 0.11, P.deep, NS) : null);
    o.tip = t.end;
    if (i) o.face.push(ell(50, c.top + c.hry * 0.2, hr * 0.06, hr * 0.15, P.deep, NS), sym((s) => ell(50 + s * hr * 0.22, c.top + c.hry * 0.25, hr * 0.045, hr * 0.11, P.deep, NS, s * 18)));
    if (i >= 2) o.marks.push(sym((s) => line(D`M${50 + s * c.brx * 0.95} ${c.by - c.bry * 0.25}q${-s * 3} 2 ${-s * 4} 5`, 1.6, { stroke: P.deep })));
    o.whiskers = true;
    o.nose = pth(D`M${50 - hr * 0.08} ${c.eyeY + hr * 0.18}L${50 + hr * 0.08} ${c.eyeY + hr * 0.18}L50 ${c.eyeY + hr * 0.26}Z`, '#ff7fa0', { 'stroke-width': 0.8 });
    if (c.rnd() < 0.5 && i) o.feetFill = P.belly;
  } },
  { hk: [1.05, 0.95], draw(c, o) {   // lapin
    const { hr, P, i } = c;
    const flop = i >= 1 ? (c.rnd() < 0.5 ? -1 : 1) : 0;
    const len = hr * [0.5, 0.6, 0.66, 0.7][i];
    o.ears.push(sym((s) => {
      if (s === flop) {
        const [x, y] = [50 + s * c.hrx * 0.95, c.hy - c.hry * 0.55];
        return [ell(x, y, hr * 0.2, len * 0.85, P.body, {}, s * 62), ell(x, y, hr * 0.1, len * 0.6, P.inner, NS, s * 62)];
      }
      const [x, y] = [50 + s * c.hrx * 0.36, c.top - len * 0.62];
      return [ell(x, y, hr * 0.21, len, P.body, {}, s * 9), ell(x, y + len * 0.08, hr * 0.1, len * 0.72, P.inner, NS, s * 9)];
    }));
    o.tail.push(circ(...bt(c, 0.98, 0.5), hr * 0.2, P.belly));
    o.nose = ell(50, c.eyeY + hr * 0.2, hr * 0.07, hr * 0.05, '#ff7fa0', { 'stroke-width': 0.7 });
    o.teeth = true;
  } },
  { hk: [1.18, 0.92], bk: [1.1, 1], draw(c, o) {   // hamster
    const { hr, P, i } = c;
    o.ears.push(sym((s) => [circ(...at(c, s, 0.7, 0.78), hr * 0.24, P.body), circ(...at(c, s, 0.7, 0.76), hr * 0.13, P.inner, NS)]));
    o.face.push(ell(50, c.hy + c.hry * 0.45, c.hrx * 0.8, c.hry * 0.42, P.belly, NS));
    o.face.push(sym((s) => ell(50 + s * c.hrx * 0.6, c.eyeY + hr * 0.36, hr * 0.34, hr * 0.27, P.belly, { 'stroke-width': 0.9, stroke: P.deep, opacity: 0.9 })));
    if (i) o.face.push(ell(50, c.top + c.hry * 0.25, hr * 0.09, hr * 0.22, P.deep, NS));
    if (i >= 2) o.held.push(ell(50, c.by - c.bry * 0.15, hr * 0.13, hr * 0.21, '#5a463c'), line(D`M50 ${c.by - c.bry * 0.15 - hr * 0.15}l0 ${hr * 0.3}`, 1.1, { stroke: '#e9dccb' }));
    o.nose = ell(50, c.eyeY + hr * 0.22, hr * 0.06, hr * 0.045, '#ff7fa0', { 'stroke-width': 0.7 });
    o.mouthW = hr * 0.08;
    o.cheekK = 0.62;
  } },
  { hk: [1.05, 0.98], bk: [1, 1.08], mouth: 'none', draw(c, o) {   // manchot
    const { hr, P, i } = c;
    o.face.push(sym((s) => circ(50 + s * hr * 0.32, c.eyeY - hr * 0.02, hr * 0.42, P.belly, NS)), ell(50, c.eyeY + hr * 0.34, hr * 0.62, hr * 0.42, P.belly, NS));
    o.bellyK = [0.74, 0.84, 0.1];
    o.arms = sym((s) => ell(...bt(c, s * 0.95, -0.05), hr * 0.15, c.bry * 0.58, P.body, {}, -s * 24));
    o.feetFill = ORANGE;
    o.beak = [pth(D`M${50 - hr * 0.15} ${c.eyeY + hr * 0.22}Q50 ${c.eyeY + hr * 0.1} ${50 + hr * 0.15} ${c.eyeY + hr * 0.22}Q50 ${c.eyeY + hr * 0.44} ${50 - hr * 0.15} ${c.eyeY + hr * 0.22}Z`, ORANGE, { 'stroke-width': 1 })];
    if (i) o.top.push(line(D`M50 ${c.top + 1}q-1 -5 3 -6M50 ${c.top + 1}q2 -4 5 -3`, 1.6, { stroke: P.deep }));
    if (i >= 2) o.face.push(sym((s) => ell(50 + s * c.hrx * 0.86, c.eyeY + hr * 0.05, hr * 0.12, hr * 0.24, '#ffd35c', NS)));
    o.cheekK = 0.7;
  } },
  { hk: [1.32, 0.8], bk: [1.08, 0.95], eye: [-0.98, 0.45, 1], mouth: 'wide', draw(c, o) {   // grenouille
    const { hr, P, i } = c;
    o.ears.push(sym((s) => circ(...at(c, s, 0.45, 0.98), hr * 0.34, P.body)));
    o.mouthY = c.hy + c.hry * 0.25;
    o.mouthW = hr * 0.5;
    o.cheekY = c.hy + c.hry * 0.12;
    o.cheekK = 0.72;
    if (i) {
      const r = c.rnd;
      o.face.push([0, 1, 2].map(() => circ(50 + (r() - 0.5) * c.hrx * 0.9, c.hy - c.hry * (0.15 + r() * 0.25), hr * (0.06 + r() * 0.05), P.deep, NS)));
      o.marks.push([0, 1].map((k) => circ(50 + (k ? 1 : -1) * c.brx * (0.55 + r() * 0.2), c.by - c.bry * (0.2 + r() * 0.3), hr * 0.08, P.deep, NS)));
    }
    o.feet = sym((s) => {
      const [x, y] = bt(c, s * 0.55, 0.85);
      return [ell(x, y, c.brx * 0.34, c.bry * 0.17, P.body), [-1, 0, 1].map((k) => circ(x + s * c.brx * 0.1 + k * c.brx * 0.17, y + c.bry * 0.1, c.bry * 0.09, P.body, { 'stroke-width': 1 }))];
    });
  } },
  { hk: [1.02, 0.95], draw(c, o) {   // tortue
    const { hr, P, i } = c;
    const shell = hsl(...shellHsl(c));
    o.body = [ell(c.bx, c.by, c.brx * 1.18, c.bry * 1.02, shell)];
    o.bellyK = null;
    const hex = (x, y, r) => pth(D`M${x - r} ${y}L${x - r / 2} ${y - r * 0.85}L${x + r / 2} ${y - r * 0.85}L${x + r} ${y}L${x + r / 2} ${y + r * 0.85}L${x - r / 2} ${y + r * 0.85}Z`, P.body, { 'stroke-width': 1, opacity: 0.85 });
    o.marks.push(hex(50, c.by + c.bry * 0.05, c.brx * 0.34), sym((s) => [hex(...bt(c, s * 0.74, 0.1), c.brx * 0.22), hex(...bt(c, s * 0.42, -0.6), c.brx * 0.2)]));
    o.marks.push(line(D`M${50 - c.brx * 1.1} ${c.by + c.bry * 0.25}Q50 ${c.by + c.bry * 1.35} ${50 + c.brx * 1.1} ${c.by + c.bry * 0.25}`, 2.6, { stroke: P.belly }));
    o.arms = sym((s) => ell(...bt(c, s * 1.12, 0.05), hr * 0.17, hr * 0.13, P.body));
    o.tail.push(petal(...bt(c, 1.0, 0.6), hr * 0.35, hr * 0.12, -10, P.body));
    if (i >= 2) o.marks.push(sym((s) => circ(...bt(c, s * 0.92, -0.55), 1.4, P.belly, NS)));
    o.nose = sym((s) => circ(50 + s * hr * 0.06, c.eyeY + hr * 0.2, 0.6, P.dark, NS));
  } },
  { hk: [1.06, 0.94], draw(c, o) {   // hérisson
    const { hr, P, i } = c;
    const cy = c.hy + hr * 0.45;
    const R = hr * 1.02;
    const T = hr * (1.38 + i * 0.05);
    const n = 11;
    let d = D`M${50} ${cy}`;
    for (let k = 0; k <= n; k++) {
      const a = (-25 + (230 * k) / n) * (Math.PI / 180);
      const a2 = (-25 + (230 * (k + 0.5)) / n) * (Math.PI / 180);
      d += D`L${50 + Math.cos(a) * R} ${cy - Math.sin(a) * R}`;
      if (k < n) d += D`L${50 + Math.cos(a2) * T} ${cy - Math.sin(a2) * T}`;
    }
    o.back.push(pth(d + 'Z', P.deep));
    o.face.push(ell(50, c.eyeY + hr * 0.3, c.hrx * 0.62, c.hry * 0.45, P.belly, NS));
    o.ears.push(sym((s) => circ(...at(c, s, 0.72, 0.65), hr * 0.17, P.body)));
    o.nose = ell(50, c.eyeY + hr * 0.2, hr * 0.09, hr * 0.065, P.dark, NS);
    if (i >= 2) {
      const a = (40 * Math.PI) / 180;
      const [x, y] = [50 + Math.cos(a) * T * 0.92, cy - Math.sin(a) * T * 0.92];
      o.back.push(circ(x, y, hr * 0.2, '#ff6b6b'), petal(x, y - hr * 0.18, hr * 0.22, hr * 0.08, 60, '#6fd47e', { 'stroke-width': 0.8 }));
    }
  } },
  { draw(c, o) {   // chiot
    const { hr, P, i } = c;
    o.earsF.push(sym((s) => ell(...at(c, s, 0.92, 0.25), hr * 0.25, hr * (0.5 + i * 0.04), P.deep, {}, -s * 16)));
    o.face.push(ell(50, c.eyeY + hr * 0.34, hr * 0.38, hr * 0.27, P.belly, NS));
    if (i) o.face.push(ell(50 + c.side * c.eyeDX, c.eyeY, hr * 0.27, hr * 0.31, P.deep, NS));
    o.nose = ell(50, c.eyeY + hr * 0.22, hr * 0.11, hr * 0.075, '#3b2730', NS);
    o.tongue = true;
    const t = curve(c, [0.75, 0.45], [1.3, 0.4], [1.45, -0.1], [1.3, -0.55]);
    o.tail.push(tube(t.d, hr * 0.22, P.body, P.dark));
    o.tip = t.end;
    if (i >= 2) o.marks.push(ell(...bt(c, -0.45, -0.2), c.brx * 0.28, c.bry * 0.22, P.deep, NS));
  } },
  { mouth: 'none', draw(c, o) {   // caneton
    const { hr, P, i } = c;
    const y = c.eyeY + hr * 0.32;
    o.beak = [ell(50, y, hr * 0.3, hr * 0.13, ORANGE, { 'stroke-width': 1.1 }), line(D`M${50 - hr * 0.24} ${y}Q50 ${y + (c.mood === 'happy' || c.mood === 'love' ? 2.5 : 0.8)} ${50 + hr * 0.24} ${y}`, 0.9)];
    o.top.push([-24, 0, 26].slice(0, i + 1 + (i > 1 ? 0 : 1)).map((a, k) => petal(50 + (k - 1) * 1.5, c.top + 1.5, hr * (0.3 + i * 0.04), hr * 0.08, 90 + a, P.body, { 'stroke-width': 1.1 })));
    o.arms = sym((s) => petal(...bt(c, s * 0.78, -0.45), c.bry * (0.75 + i * 0.05), c.brx * 0.17, s > 0 ? -62 : 242, P.body));
    o.feetFill = ORANGE;
    o.cheekK = 0.72;
  } },
  { draw(c, o) {   // souris
    const { hr, P, i } = c;
    o.ears.push(sym((s) => [circ(...at(c, s, 0.8, 0.7), hr * 0.44, P.body), circ(...at(c, s, 0.8, 0.68), hr * 0.28, P.inner, NS)]));
    o.nose = circ(50, c.eyeY + hr * 0.2, hr * 0.07, '#ff7fa0', { 'stroke-width': 0.7 });
    o.whiskers = true;
    const t = curve(c, [0.8, 0.65], [1.8, 1.0], [1.95, -0.3], [1.45, -0.5]);
    o.tail.push(tube(t.d, hr * 0.09, '#ffb3c6', P.dark));
    o.tip = t.end;
    if (i >= 2) {
      const [x, y] = bt(c, 0, -0.1);
      o.held.push(pth(D`M${x - hr * 0.3} ${y + hr * 0.15}L${x + hr * 0.3} ${y + hr * 0.15}L${x + hr * 0.25} ${y - hr * 0.15}Z`, '#ffd35c', { 'stroke-width': 1 }), circ(x + hr * 0.05, y + hr * 0.03, 1, '#e8a93a', NS), circ(x - hr * 0.12, y + hr * 0.08, 0.8, '#e8a93a', NS));
    }
  } },
  { draw(c, o) {   // renard
    const { hr, P, i } = c;
    o.ears.push(sym((s) => {
      const pts = [at(c, s, 0.2, 0.8), at(c, s, 0.88, 1.55 + i * 0.03), at(c, s, 0.98, 0.3)];
      const tip = [pts[1], pts[1].map((v, k) => v + (pts[0][k] - v) * 0.3), pts[1].map((v, k) => v + (pts[2][k] - v) * 0.3)];
      return [tri(...pts, P.body), tri(...shrink(pts, 0.45, hr * 0.05), P.belly, NS), tri(tip[1], tip[0], tip[2], P.dark, NS, 0.05)];
    }));
    o.face.push(sym((s) => ell(50 + s * hr * 0.42, c.eyeY + hr * 0.4, hr * 0.46, hr * 0.32, P.belly, NS)));
    o.nose = ell(50, c.eyeY + hr * 0.22, hr * 0.085, hr * 0.06, P.dark, NS);
    const tails = i === 3 ? [70, 42, 14] : [55];
    o.tail.push(tails.map((a) => {
      const [x, y] = bt(c, 0.55, 0.7);
      const len = c.bry * (1.6 + i * 0.12);
      const ax = (a * Math.PI) / 180;
      return [petal(x, y, len, c.bry * 0.42, a, P.body), petal(x + Math.cos(ax) * len * 0.62, y - Math.sin(ax) * len * 0.62, len * 0.38, c.bry * 0.26, a, P.belly, { 'stroke-width': 1 })];
    }));
    o.tip = bt(c, 1.5, -0.9);
    if (i >= 1) o.feetFill = P.dark;
    o.mouthW = hr * 0.09;
  } },
  { bk: [0.92, 1.08], draw(c, o) {   // loutre
    const { hr, P, i } = c;
    o.ears.push(sym((s) => circ(...at(c, s, 0.82, 0.55), hr * 0.16, P.body)));
    o.face.push(ell(50, c.eyeY + hr * 0.36, hr * 0.5, hr * 0.31, P.belly, NS), sym((s) => [0, 1, 2].map((k) => circ(50 + s * hr * (0.2 + k * 0.1), c.eyeY + hr * (0.36 + (k % 2) * 0.08), 0.45, P.dark, NS))));
    o.nose = ell(50, c.eyeY + hr * 0.22, hr * 0.13, hr * 0.085, P.dark, NS);
    o.tail.push(petal(...bt(c, 0.55, 0.78), c.brx * 1.15, c.bry * 0.24, -12, P.deep));
    o.tip = bt(c, 1.6, 0.9);
    if (i >= 2) o.held.push(ell(50, c.by - c.bry * 0.05, hr * 0.25, hr * 0.17, i === 3 ? '#f6c1d6' : '#b8c0cc'), i === 3 ? line(D`M${50 - hr * 0.15} ${c.by - c.bry * 0.05}l${hr * 0.3} 0`, 0.8) : null);
    if (i >= 2) o.arms = sym((s) => ell(50 + s * hr * 0.3, c.by - c.bry * 0.12, hr * 0.13, hr * 0.17, P.body));
  } },
  { hk: [1.15, 1], mouth: 'none', eye: [0.08, 0.44, 1.1], draw(c, o) {   // chouette
    const { hr, P, i } = c;
    o.ears.push(sym((s) => tri(at(c, s, 0.3, 0.85), at(c, s, 0.95, 1.28 + i * 0.04), at(c, s, 0.88, 0.45), P.deep)));
    o.face.push(sym((s) => circ(50 + s * c.eyeDX, c.eyeY, hr * 0.36, P.belly, { 'stroke-width': 1, stroke: P.deep })));
    o.beak = [pth(D`M${50 - hr * 0.1} ${c.eyeY + hr * 0.12}L${50 + hr * 0.1} ${c.eyeY + hr * 0.12}L50 ${c.eyeY + hr * 0.34}Z`, ORANGE, { 'stroke-width': 0.9 })];
    o.arms = sym((s) => petal(...bt(c, s * 0.78, -0.6), c.bry * 1.05, c.brx * 0.26, s > 0 ? -72 : 252, P.deep));
    if (i) o.marks.push([[-0.25, -0.1], [0.25, -0.1], [0, 0.25]].map(([kx, ky]) => line(D`M${50 + c.brx * kx - 2} ${c.by + c.bry * ky}l2 1.8l2 -1.8`, 1.1, { stroke: P.deep })));
    if (i === 3) o.back.push(sym((s) => [0, 1, 2].map((k) => petal(...bt(c, s * 0.5, -0.4), c.bry * (1.6 - k * 0.2), c.bry * 0.3, s > 0 ? 30 - k * 28 : 150 + k * 28, k ? P.deep : P.body))));
    o.cheekK = 0.74;
  } },
  { eye: [0.1, 0.48, 0.92], draw(c, o) {   // koala
    const { hr, P, i } = c;
    o.ears.push(sym((s) => [circ(...at(c, s, 0.92, 0.5), hr * 0.44, P.body), circ(...at(c, s, 0.92, 0.48), hr * 0.27, P.belly, NS)]));
    o.nose = [ell(50, c.eyeY + hr * 0.2, hr * 0.16, hr * 0.22, '#3d3540', NS), ell(50 - hr * 0.05, c.eyeY + hr * 0.12, hr * 0.05, hr * 0.07, '#fff', { stroke: 'none', opacity: 0.35 })];
    o.mouthY = c.eyeY + hr * 0.5;
    if (i >= 2) o.held.push(line(D`M${50 + c.brx * 0.9} ${c.by + c.bry * 0.4}L${50 + c.brx * 1.2} ${c.by - c.bry * 0.9}`, 1.4, { stroke: '#7a5a3a' }), leafPair(50 + c.brx * 1.15, c.by - c.bry * 0.7, hr * 0.32, { accent: '#8fd19e', accent2: '#3f8f5a' }));
  } },
  { draw(c, o) {   // faon
    const { hr, P, i } = c;
    o.ears.push(sym((s) => [petal(...at(c, s, 0.7, 0.6), hr * 0.75, hr * 0.26, s > 0 ? 18 : 162, P.body), petal(...at(c, s, 0.74, 0.58), hr * 0.5, hr * 0.13, s > 0 ? 18 : 162, P.inner, NS)]));
    o.face.push(ell(50, c.eyeY + hr * 0.36, hr * 0.32, hr * 0.24, P.belly, NS), circ(...at(c, -1, 0.3, 0.6), 1.1, P.belly, NS), circ(...at(c, 1, 0.38, 0.72), 0.9, P.belly, NS));
    o.marks.push([[-0.55, -0.35], [0.6, -0.3], [-0.75, 0.15], [0.78, 0.2], [0.45, -0.65]].map(([kx, ky]) => circ(...bt(c, kx, ky), 1.3, P.belly, NS)));
    o.nose = ell(50, c.eyeY + hr * 0.24, hr * 0.09, hr * 0.065, P.dark, NS);
    o.tail.push(petal(...bt(c, 0.85, 0.35), hr * 0.3, hr * 0.12, 40, P.belly));
    if (i >= 2) {
      const col = '#f0d2a6';
      o.top.push(sym((s) => {
        const [x, y] = at(c, s, 0.32, 0.88);
        const h = hr * (i === 3 ? 0.9 : 0.62);
        const d = D`M${x} ${y}Q${x + s * h * 0.2} ${y - h * 0.5} ${x + s * h * 0.45} ${y - h}M${x + s * h * 0.12} ${y - h * 0.45}L${x - s * h * 0.15} ${y - h * 0.75}M${x + s * h * 0.3} ${y - h * 0.72}L${x + s * h * 0.65} ${y - h * 0.82}`;
        return [tube(d, 2.2, col, P.dark), i === 3 ? flower(x + s * h * 0.45, y - h, 2.6, '#ffc2d8') : null];
      }));
    }
  } },
  { hk: [1.1, 1], bk: [1.05, 1.05], eye: [0.12, 0.44, 1], draw(c, o) {   // phoque
    const { hr, P, i } = c;
    o.body = [pth(D`M50 ${c.by - c.bry * 1.05}C${50 + c.brx * 1.15} ${c.by - c.bry} ${50 + c.brx * 1.2} ${c.by + c.bry} 50 ${c.by + c.bry}C${50 - c.brx * 1.2} ${c.by + c.bry} ${50 - c.brx * 1.15} ${c.by - c.bry} 50 ${c.by - c.bry * 1.05}Z`, P.body)];
    o.face.push(sym((s) => ell(50 + s * hr * 0.17, c.eyeY + hr * 0.4, hr * 0.21, hr * 0.16, P.belly, { 'stroke-width': 0.8 })));
    o.face.push(sym((s) => [0, 1].map((k) => circ(50 + s * hr * (0.14 + k * 0.1), c.eyeY + hr * (0.38 + k * 0.05), 0.45, P.dark, NS))));
    o.nose = pth(D`M${50 - hr * 0.09} ${c.eyeY + hr * 0.22}L${50 + hr * 0.09} ${c.eyeY + hr * 0.22}L50 ${c.eyeY + hr * 0.3}Z`, P.dark, { 'stroke-width': 0.8 });
    o.mouthY = c.eyeY + hr * 0.56;
    o.mouthW = hr * 0.08;
    o.arms = sym((s) => ell(...bt(c, s * 0.95, 0.05), hr * 0.13, hr * 0.3, P.body, {}, -s * 30));
    o.feet = sym((s) => petal(...bt(c, s * 0.3, 0.88), c.brx * 0.5, c.bry * 0.14, s > 0 ? -18 : 198, P.deep));
    if (i >= 2) o.marks.push([[-0.5, -0.4], [0.55, -0.1], [-0.3, 0.35], [0.7, -0.6]].map(([kx, ky]) => circ(...bt(c, kx, ky), 1, P.deep, NS)));
    o.cheekK = 0.72;
  } },
  { hk: [1.25, 0.88], mouth: 'wide', eye: [0.1, 0.5, 0.9], draw(c, o) {   // axolotl
    const { hr, P, i } = c;
    const gill = hsl(345, 80, 70);
    o.ears.push(sym((s) => [38, 8, -22].map((a, k) => {
      const [x, y] = at(c, s, 0.9, 0.25 - k * 0.12);
      const len = hr * (0.55 + i * 0.07 - k * 0.04);
      return petal(x, y, len, hr * 0.13, s > 0 ? a : 180 - a, gill, { 'stroke-width': 1.1, stroke: '#c94b74' });
    })));
    o.mouthW = hr * 0.22;
    o.tail.push(petal(...bt(c, 0.6, 0.6), c.brx * (1.2 + i * 0.1), c.bry * 0.34, 18, P.body), petal(...bt(c, 0.8, 0.45), c.brx * (0.9 + i * 0.1), c.bry * 0.16, 30, P.belly, NS));
    o.tip = bt(c, 1.7, 0.1);
    if (i >= 2) o.back.push(petal(50, c.top + 2, hr * 0.5, hr * 0.16, 90, gill, { stroke: '#c94b74', 'stroke-width': 1 }));
    o.marks.push(i ? [[-0.5, -0.3], [0.5, -0.4], [0.2, 0.5]].map(([kx, ky]) => circ(...bt(c, kx, ky), 0.9, P.deep, NS)) : null);
  } },
  { hk: [1.02, 1.04], bk: [1.12, 1], draw(c, o) {   // capybara
    const { hr, P, i } = c;
    o.ears.push(sym((s) => circ(...at(c, s, 0.7, 0.8), hr * 0.15, P.deep)));
    o.face.push(ell(50, c.eyeY + hr * 0.42, hr * 0.56, hr * 0.38, P.deep, NS), sym((s) => ell(50 + s * hr * 0.16, c.eyeY + hr * 0.3, hr * 0.06, hr * 0.04, P.dark, NS)));
    o.lids = true;
    o.mouthY = c.eyeY + hr * 0.52;
    o.mouthW = hr * 0.1;
    if (i >= 2) {
      const y = c.top - (i === 3 ? hr * 0.22 : 0);
      if (i === 3) o.top.push(pth(D`M${50 - hr * 0.42} ${c.top + 1.5}Q50 ${c.top - hr * 0.42} ${50 + hr * 0.42} ${c.top + 1.5}Z`, '#ffffff', { 'stroke-width': 1.1 }), line(D`M${50 - hr * 0.3} ${c.top - 0.5}L${50 + hr * 0.3} ${c.top - 0.5}`, 0.8, { stroke: '#9fd3ff' }));
      o.top.push(circ(50, y - hr * 0.2, hr * 0.26, '#ffc845'), petal(50 + 1, y - hr * 0.44, hr * 0.25, hr * 0.09, 60, '#6fd47e', { 'stroke-width': 0.8 }));
    }
  } },
  { draw(c, o) {   // panda roux
    const { hr, P, i } = c;
    o.ears.push(sym((s) => {
      const pts = [at(c, s, 0.3, 0.8), at(c, s, 0.9, 1.3), at(c, s, 0.98, 0.35)];
      return [tri(...pts, P.belly, {}, 0.3), tri(...shrink(pts, 0.35, 0.8), P.dark, NS, 0.3)];
    }));
    o.face.push(sym((s) => [ell(50 + s * hr * 0.42, c.eyeY + hr * 0.42, hr * 0.42, hr * 0.28, P.belly, NS), ell(50 + s * c.eyeDX, c.eyeY - hr * 0.33, hr * 0.13, hr * 0.07, P.belly, NS),
      pth(D`M${50 + s * c.eyeDX} ${c.eyeY + hr * 0.15}Q${50 + s * c.eyeDX * 1.1} ${c.eyeY + hr * 0.45} ${50 + s * c.eyeDX * 1.25} ${c.eyeY + hr * 0.55}`, 'none', { stroke: P.deep, 'stroke-width': 2.2 })]));
    o.nose = ell(50, c.eyeY + hr * 0.24, hr * 0.09, hr * 0.065, P.dark, NS);
    const segs = 5;
    for (let k = 0; k < segs; k++) {
      const t = k / (segs - 1);
      const [x, y] = bt(c, 0.85 + t * 0.6, 0.55 - t * (1.1 + i * 0.12));
      o.tail.push(ell(x, y, c.bry * (0.33 - t * 0.08), c.bry * (0.26 - t * 0.05), k % 2 ? P.deep : P.body, {}, -40));
    }
    o.tip = bt(c, 1.45, -0.6 - i * 0.12);
    o.armsFill = P.dark;
    o.feetFill = P.dark;
    o.mouthW = hr * 0.09;
  } },
  { hk: [1.08, 0.94], draw(c, o) {   // dragonnet
    const { hr, P, i } = c;
    const horn = '#fff1d6';
    const hh = hr * [0.28, 0.45, 0.6, 0.75][i];
    o.top.push(sym((s) => tri(at(c, s, 0.3, 0.9), [...at(c, s, 0.62 + i * 0.05, 0.9)].map((v, k) => (k ? v - hh : v)), at(c, s, 0.6, 0.72), horn, { 'stroke-width': 1.2 }, 0.18)));
    if (i === 3) o.top.push(sym((s) => tri(at(c, s, 0.78, 0.6), [...at(c, s, 1.08, 0.75)], at(c, s, 0.92, 0.38), horn, { 'stroke-width': 1 })));
    if (i >= 1) o.top.push([-1, 0, 1].map((k) => tri([50 + k * 3 - 1.6, c.top + 1.2], [50 + k * 3, c.top - 2.2 - (k ? 0 : 1)], [50 + k * 3 + 1.6, c.top + 1.2], P.deep, { 'stroke-width': 0.9 })));
    const W = [8, 13, 19, 25][i];
    const H = [6, 10, 15, 20][i];
    o.back.push(sym((s) => {
      const [x, y] = bt(c, s * 0.45, -0.7);
      const tx = x + s * W;
      const ty = y - H;
      const d = D`M${x} ${y}Q${x + s * W * 0.4} ${ty - 2} ${tx} ${ty}Q${tx - s * 2} ${y - H * 0.35} ${tx - s * W * 0.2} ${y + 2}Q${x + s * W * 0.55} ${y - H * 0.1} ${x + s * W * 0.45} ${y + 4}Q${x + s * W * 0.25} ${y} ${x} ${y + 5}Z`;
      return [pth(d, P.accent, { 'stroke-width': 1.3 }), line(D`M${x} ${y}L${tx} ${ty}`, 1, { stroke: P.deep })];
    }));
    const t = curve(c, [0.7, 0.6], [1.45, 0.9], [1.6, 0.1], [1.4, -0.35 - i * 0.12]);
    o.tail.push(tube(t.d, hr * 0.2, P.body, P.dark), tri([t.end[0] - 3, t.end[1] + 1], [t.end[0] + 0.5, t.end[1] - 5], [t.end[0] + 3.5, t.end[1] + 1.5], P.deep, { 'stroke-width': 1 }, 0.3));
    o.tip = [t.end[0] + 0.5, t.end[1] - 5];
    if (i >= 1) o.marks.push([0, 1, 2].map((k) => line(D`M${50 - c.brx * 0.45} ${c.by - c.bry * 0.1 + k * c.bry * 0.28}Q50 ${c.by + c.bry * 0.05 + k * c.bry * 0.28} ${50 + c.brx * 0.45} ${c.by - c.bry * 0.1 + k * c.bry * 0.28}`, 0.9, { stroke: P.deep, opacity: 0.7 })));
    o.fang = true;
  } },
];
const shellHsl = (c) => [ELEMENTS[c.e].h + 25, c.e === 3 ? 30 : 42, c.e === 3 ? 70 : 52];

// ------------------------------------------------------------ éléments : un ornement qui grandit avec le stade
function ornament(c, o, fx) {
  const { hr, P, stage, final, top } = c;
  const st = Math.min(stage, 3);
  const crowned = c.crown;
  const T = (k) => (crowned ? null : k);
  switch (c.e) {
    case 0: {   // feuille: pousse → collier de feuilles → couronne de feuilles + liane → feuilles volantes
      if (st < 3) o.top.push(T([line(D`M50 ${top + 1.5}Q49 ${top - hr * 0.15} 51 ${top - hr * 0.3}`, 1.3, { stroke: P.accent2 }), leafPair(51, top - hr * 0.3, hr * (0.28 + st * 0.06), P)]));
      else o.top.push(T([-40, 0, 40].map((a) => petal(50 + a / 12, top + 1.5, hr * 0.45, hr * 0.14, 90 + a, P.accent, { stroke: P.accent2, 'stroke-width': 1 }))));
      if (st >= 2) o.neck.push([-0.55, -0.2, 0.2, 0.55].map((k) => petal(50 + c.brx * k, c.neck, hr * 0.3, hr * 0.12, -90 + k * 60, P.accent, { stroke: P.accent2, 'stroke-width': 0.9 })));
      if (st >= 3) o.back.push(tube(D`M${50 - c.brx * 1.3} ${c.by + c.bry * 0.6}Q${50 - c.brx * 1.6} ${c.by - c.bry * 0.8} ${50 - c.brx * 0.6} ${c.neck - 2}`, 1.2, P.accent2, P.dark), petal(50 - c.brx * 1.45, c.by - c.bry * 0.2, hr * 0.25, hr * 0.1, 160, P.accent, { 'stroke-width': 0.8 }));
      if (final) fx.push(PARTS.slice(0, 4).map(([x, y], k) => petal(x, y, 5, 2, 30 + k * 70, P.accent, { stroke: P.accent2, 'stroke-width': 0.8 })));
      break;
    }
    case 1: {   // goutte: goutte au front → nageoire → ruban d'eau → bulles
      if (st >= 2) o.top.push(T(petal(50, top + 2, hr * (st === 3 ? 0.62 : 0.48), hr * 0.2, 90, P.accent, { stroke: P.accent2, 'stroke-width': 1, opacity: 0.92 })));
      o.face.push(drop(50, c.top + c.hry * 0.38, hr * 0.085, P.accent, { stroke: P.accent2, 'stroke-width': 0.7 }));
      if (st >= 3) o.back.push(line(D`M${50 - c.brx * 1.5} ${c.by + c.bry * 0.7}C${50 - c.brx * 1.8} ${c.by - c.bry * 1.2} ${50 + c.brx * 1.9} ${c.by - c.bry * 1.5} ${50 + c.brx * 1.45} ${c.by + c.bry * 0.3}`, 2.6, { stroke: P.accent, opacity: 0.75 }));
      if (final) fx.push(PARTS.slice(0, 5).map(([x, y], k) => circ(x, y, 1.6 + (k % 3), P.accent, { fill: P.accent, 'fill-opacity': 0.25, stroke: P.accent2, 'stroke-width': 0.8 })));
      break;
    }
    case 2: {   // braise: joues chaudes → mèche de flamme → bout de queue en flamme → braises
      if (st >= 2) o.top.push(T(flame(50, top + 2.5, hr * (st === 3 ? 0.42 : 0.32), P)));
      else o.top.push(T(flame(50, top + 2, hr * 0.2, P)));
      if (st >= 3 && c.tip) o.tail.push(flame(c.tip[0], c.tip[1] + 1, hr * 0.3, P));
      if (final) fx.push(PARTS.slice(0, 5).map(([x, y], k) => circ(x, y + 6, 1 + (k % 2) * 0.7, k % 2 ? P.accent : P.accent2, { stroke: 'none', opacity: 0.85 })));
      break;
    }
    case 3: {   // flocon: flocon sur la joue → crête de glace → écharpe tricotée → flocons
      if (st === 1) o.top.push(T(pth(D`M48 ${top + 1.5}L50 ${top - hr * 0.3}L52 ${top + 1.5}Z`, P.accent, { stroke: P.accent2, 'stroke-width': 0.9 })));
      if (st >= 2) o.top.push(T([-1, 0, 1].map((k) => pth(D`M${50 + k * 4.5 - 2.2} ${top + 2}L${50 + k * 4.5} ${top - hr * (k ? 0.32 : 0.5)}L${50 + k * 4.5 + 2.2} ${top + 2}Z`, P.accent, { stroke: P.accent2, 'stroke-width': 0.9, opacity: 0.95 }))));
      if (st >= 3) {
        const y = c.neck;
        const scarf = '#4aa3df';
        o.neck.push(pth(D`M${50 - c.brx * 0.78} ${y - 2.5}Q50 ${y + 1.5} ${50 + c.brx * 0.78} ${y - 2.5}L${50 + c.brx * 0.8} ${y + 2.2}Q50 ${y + 6} ${50 - c.brx * 0.8} ${y + 2.2}Z`, scarf, { 'stroke-width': 1.1 }),
          pth(D`M${50 + c.brx * 0.35} ${y + 2}l2.5 ${c.bry * 0.75}l4 -1l-1.5 ${-c.bry * 0.72}Z`, scarf, { 'stroke-width': 1 }),
          line(D`M${50 + c.brx * 0.42} ${y + 6}l4 -0.6M${50 + c.brx * 0.47} ${y + 9}l4 -0.6`, 1.1, { stroke: '#e8f7ff' }));
      }
      if (final) fx.push(PARTS.map(([x, y], k) => circ(x, y, 1.2 + (k % 3) * 0.6, '#f4fbff', { stroke: P.accent2, 'stroke-width': 0.5, opacity: 0.9 })));
      break;
    }
    default: {   // pétale: fleur à l'oreille → couronne de fleurs → cape de pétales → pétales volants
      if (st === 1) o.top.push(T(flower(50 + c.hrx * 0.55, top + c.hry * 0.25, hr * 0.17, P.accent)));
      else o.top.push(T([-1, 0, 1].map((k) => flower(50 + k * c.hrx * 0.42, top + c.hry * (k ? 0.18 : 0.02), hr * (k ? 0.15 : 0.18), k ? '#ffd1e4' : P.accent))));
      if (st >= 3) o.back.push(pth(D`M${50 - c.brx * 0.7} ${c.neck}Q${50 - c.brx * 1.5} ${c.by + c.bry * 0.4} ${50 - c.brx * 1.2} ${c.by + c.bry * 0.95}Q${50 - c.brx * 0.9} ${c.by + c.bry * 0.75} ${50 - c.brx * 0.6} ${c.by + c.bry * 1.0}L${50 + c.brx * 0.6} ${c.by + c.bry * 1.0}Q${50 + c.brx * 0.9} ${c.by + c.bry * 0.75} ${50 + c.brx * 1.2} ${c.by + c.bry * 0.95}Q${50 + c.brx * 1.5} ${c.by + c.bry * 0.4} ${50 + c.brx * 0.7} ${c.neck}Z`, '#ffb8d6', { 'stroke-width': 1.2, stroke: '#d86a9a' }));
      if (final) fx.push(PARTS.slice(0, 5).map(([x, y], k) => petal(x, y, 4.2, 2, 200 + k * 50, '#ffc2dc', { stroke: '#d86a9a', 'stroke-width': 0.6 })));
    }
  }
}
const PARTS = [[15, 30], [85, 24], [11, 62], [89, 58], [26, 12], [74, 9]];

// ------------------------------------------------------------ visage selon l'humeur
function face(c, o) {
  const { hr, mood } = c;
  const y = o.eyeY;
  const dx = o.eyeDX;
  const rx = o.eyeR;
  const ry = rx * 1.2;
  const out = { eyes: [], mouth: null, extra: [] };
  const closed = (s, up) => line(D`M${50 + s * dx - rx} ${y}Q${50 + s * dx} ${y + (up ? -ry * 1.15 : ry * 0.95)} ${50 + s * dx + rx} ${y}`, rx * 0.5, { stroke: EYE });
  if (mood === 'happy' || mood === 'love') out.eyes = sym((s) => closed(s, true));
  else if (mood === 'sleepy' || mood === 'ghost') out.eyes = sym((s) => closed(s, false));
  else {
    const k = mood === 'weak' ? 0.85 : 1;
    out.eyes = sym((s) => {
      const x = 50 + s * dx;
      return [ell(x, y, rx * k, ry * k, EYE, NS), ell(x, y + ry * 0.08 * k, rx * 0.78 * k, ry * 0.8 * k, IRIS(c.f), NS),
        ell(x, y + ry * 0.12 * k, rx * 0.42 * k, ry * 0.5 * k, EYE, NS),
        circ(x - rx * 0.3, y - ry * 0.34, rx * 0.26 * k, '#fff', { stroke: 'none', opacity: 0.92 }), circ(x + rx * 0.3, y + ry * 0.3, rx * 0.11, '#fff', { stroke: 'none', opacity: 0.6 })];
    });
    if (o.lids) out.eyes.push(sym((s) => pth(D`M${50 + s * dx - rx * 1.2} ${y + ry * 0.05}Q${50 + s * dx} ${y - ry * 1.7} ${50 + s * dx + rx * 1.2} ${y + ry * 0.05}Z`, c.P.body, { 'stroke-width': 1.1 })));
    if (mood === 'sad') {
      out.eyes.push(sym((s) => line(D`M${50 + s * dx - s * rx} ${y - ry * 1.75}L${50 + s * dx + s * rx} ${y - ry * 1.35}`, rx * 0.32, { stroke: EYE })));
      out.extra.push(drop(50 + c.side * dx + rx * 0.4, y + ry * 1.55, rx * 0.4, '#9fd8ff', { 'stroke-width': 0.6, stroke: '#5aa8d8' }));
    }
  }
  const my = o.mouthY;
  const w = o.mouthW;
  const sw = { 'stroke-width': 1.25 };
  if (o.mouth === 'none') out.mouth = null;
  else if (mood === 'happy' || mood === 'love') {
    out.mouth = [pth(D`M${50 - w} ${my}Q50 ${my + w * 1.9} ${50 + w} ${my}Z`, '#7a2c45', { 'stroke-width': 1 }), ell(50, my + w * 0.7, w * 0.48, w * 0.3, '#ff8fa3', NS)];
  } else if (mood === 'sad' || mood === 'weak') out.mouth = line(D`M${50 - w * 0.8} ${my + w * 0.55}Q50 ${my - w * 0.35} ${50 + w * 0.8} ${my + w * 0.55}`, 1.25);
  else if (mood === 'hungry') out.mouth = ell(50, my + w * 0.35, Math.min(w * 0.4, 2), Math.min(w * 0.5, 2.4), '#7a2c45', { 'stroke-width': 0.9 });
  else if (mood === 'sleepy' || mood === 'ghost') out.mouth = ell(50, my + w * 0.25, Math.min(w * 0.3, 1.4), Math.min(w * 0.22, 1), '#7a2c45', NS);
  else if (o.mouth === 'cat') out.mouth = line(D`M${50 - w} ${my}Q${50 - w / 2} ${my + w * 0.95} 50 ${my}Q${50 + w / 2} ${my + w * 0.95} ${50 + w} ${my}`, 1.25);
  else out.mouth = line(D`M${50 - w} ${my}Q50 ${my + w * (o.mouth === 'wide' ? 0.8 : 1.2)} ${50 + w} ${my}`, sw['stroke-width']);
  if (o.mouth !== 'none' && !['sad', 'weak', 'sleepy', 'ghost', 'hungry'].includes(mood)) {
    if (o.teeth) out.extra.push(sym((s) => N('rect', { x: r1(50 + (s < 0 ? -hr * 0.09 : 0.15)), y: r1(my + 0.6), width: r1(hr * 0.08), height: r1(hr * 0.1), rx: 0.6, fill: '#fff', 'stroke-width': 0.6 })));
    if (o.fang) out.extra.push(pth(D`M${50 + w * 0.35} ${my + w * 0.3}l1.4 0l-0.7 2Z`, '#fff', { 'stroke-width': 0.5 }));
    if (o.tongue && mood !== 'happy' && mood !== 'love') out.extra.push(ell(50, my + w * 0.75, w * 0.45, w * 0.5, '#ff8fa3', { 'stroke-width': 0.8 }));
  }
  if (mood === 'weak') out.extra.push(drop(50 + c.hrx * 0.85, c.hy - c.hry * 0.35, hr * 0.08, '#bfe6ff', { stroke: '#5aa8d8', 'stroke-width': 0.6 }));
  if (mood === 'dirty') out.extra.push(ell(50 + c.hrx * 0.45, c.hy - c.hry * 0.45, hr * 0.14, hr * 0.08, '#8a6a4a', { stroke: 'none', opacity: 0.5 }, -20), ell(50 - c.brx * 0.45, c.by + c.bry * 0.25, c.brx * 0.2, c.bry * 0.12, '#8a6a4a', { stroke: 'none', opacity: 0.45 }));
  return out;
}

// Mood extras in absolute coordinates (readable whatever the stage).
function moodFx(mood, P) {
  const ink = { stroke: '#5b4a7a', 'stroke-width': 0.9 };
  if (mood === 'hungry') {
    return grp(ink, circ(70, 33, 1.6, '#fff'), circ(75, 27, 2.6, '#fff'), ell(84, 15, 10, 8.5, '#fff'),
      circ(84, 16, 4, '#ff6b6b', { 'stroke-width': 0.8, stroke: '#b83a4b' }), petal(84.5, 12.3, 3.4, 1.3, 55, '#6fd47e', { 'stroke-width': 0.6, stroke: '#2f9e57' }));
  }
  if (mood === 'sleepy') {
    const z = (x, y, s) => line(D`M${x} ${y}l${s} 0l${-s} ${s}l${s} 0`, 1.6, { stroke: '#c9c2ff' });
    return grp({}, z(72, 22, 5), z(80, 12, 4), z(86, 5, 3));
  }
  if (mood === 'love') return grp({ stroke: '#c8507f', 'stroke-width': 0.8 }, heart(80, 20, 4, '#ff7aa8'), heart(20, 26, 3, '#ff9cc8'), heart(86, 36, 2.4, '#ffc2dc'));
  if (mood === 'ghost') return grp({ stroke: 'none' }, ell(50, 8.5, 9, 2.6, 'none', { stroke: '#ffe9a8', 'stroke-width': 1.6 }));
  return null;
}

// ------------------------------------------------------------ assemblage
function chibi(c, fam) {
  const o = { back: [], tail: [], ears: [], earsF: [], face: [], top: [], held: [], marks: [], neck: [], mouth: fam.mouth || 'smile' };
  const { hr, P } = c;
  o.eyeY = c.hy + c.hry * (fam.eye?.[0] ?? 0.12);
  o.eyeDX = c.hrx * (fam.eye?.[1] ?? 0.4);
  o.eyeR = hr * 0.145 * (fam.eye?.[2] ?? 1);
  c.eyeY = o.eyeY;
  c.eyeDX = o.eyeDX;
  o.mouthY = o.eyeY + hr * 0.3;
  o.mouthW = hr * 0.11;
  fam.draw(c, o);
  c.cheekDX = c.hrx * (o.cheekK ?? 0.64);
  c.cheekY = o.cheekY ?? o.eyeY + hr * 0.27;
  return o;
}

function build(sp, stage, mood, sil) {
  const S = SPECIES[sp];
  const f = S.family;
  const stages = S.stages;
  const pst = stage;
  const i = Math.min(pst, 4) - 1;
  const g = GEO[i];
  const fam = FAM[f];
  const P = mood === 'ghost' ? GHOST_PAL : S.palette;
  const rnd = rng('cc-sp-' + sp);
  const c = {
    sp, f, e: S.element, stage: pst, i, P, rnd, mood,
    final: stage === stages, tier: S.tier,
    hy: g.hy, hr: g.hr, hrx: g.hr * (fam.hk?.[0] ?? 1.08), hry: g.hr * (fam.hk?.[1] ?? 0.94),
    brx: g.bx * (fam.bk?.[0] ?? 1), bry: g.bry * (fam.bk?.[1] ?? 1), side: rnd() < 0.5 ? -1 : 1,
  };
  c.by = GROUND - c.bry;
  c.bx = 50;
  c.top = c.hy - c.hry;
  c.neck = c.hy + c.hry * 0.86;
  c.crown = c.tier === 3 && pst === 4;
  const o = chibi(c, fam);
  const fx = [];
  ornament(c, o, fx);
  if (c.crown) o.top.push(crown(c));
  const fc = face(c, o);
  const s = g.s;
  const { hr } = c;
  // a real animal silhouette: narrow shoulders, wide haunches (not two stacked balls)
  const { brx: bw, bry: bh, by } = c;
  const body = o.body ?? pth(D`M50 ${by - bh}C${50 + bw * 0.62} ${by - bh} ${50 + bw * 0.7} ${by - bh * 0.45} ${50 + bw * 0.86} ${by + bh * 0.05}C${50 + bw * 1.14} ${by + bh * 0.55} ${50 + bw * 0.98} ${by + bh} ${50 + bw * 0.5} ${by + bh}H${50 - bw * 0.5}C${50 - bw * 0.98} ${by + bh} ${50 - bw * 1.14} ${by + bh * 0.55} ${50 - bw * 0.86} ${by + bh * 0.05}C${50 - bw * 0.7} ${by - bh * 0.45} ${50 - bw * 0.62} ${by - bh} 50 ${by - bh}Z`, P.body);
  const bk = o.bellyK === undefined ? [0.6, 0.62, 0.2] : o.bellyK;
  const belly = bk ? ell(50, c.by + c.bry * bk[2], c.brx * bk[0], c.bry * bk[1], P.belly, NS) : null;
  // sitting pose: folded back legs on the sides, two straight front legs ending in paws with toes
  const paw = o.feetFill || P.body;
  const feet = o.feet ?? sym((s2) => [
    ell(50 + s2 * bw * 0.72, by + bh * 0.5, bw * 0.34, bh * 0.36, P.body, {}, s2 * -14),
    ell(50 + s2 * bw * 0.86, GROUND - 2, bw * 0.24, 2.6, paw),
  ]);
  const lx = bw * 0.33;
  const lw = bw * 0.16;
  const arms = o.arms ?? sym((s2) => grp({ class: s2 < 0 ? 'cr-paw-l' : 'cr-paw-r' },
    pth(D`M${50 + s2 * lx - lw * 0.7} ${by + bh * 0.22}C${50 + s2 * lx - lw} ${by + bh * 0.6} ${50 + s2 * lx - lw} ${GROUND - 4} ${50 + s2 * lx - lw * 1.1} ${GROUND - 2}Q${50 + s2 * lx} ${GROUND + 2} ${50 + s2 * lx + lw * 1.1} ${GROUND - 2}C${50 + s2 * lx + lw} ${GROUND - 4} ${50 + s2 * lx + lw} ${by + bh * 0.6} ${50 + s2 * lx + lw * 0.7} ${by + bh * 0.22}`, o.armsFill || P.body),
    [-0.35, 0.35].map((k) => line(D`M${50 + s2 * lx + lw * k} ${GROUND - 2.6}v2.4`, 0.55, { stroke: P.dark }))));
  // chest fur
  const ruff = P.shade && !o.body ? grp({ fill: P.belly, stroke: 'none', opacity: 0.9 },
    pth(D`M${50 - bw * 0.42} ${by - bh * 0.66}Q${50 - bw * 0.2} ${by - bh * 0.3} ${50 - bw * 0.13} ${by - bh * 0.42}Q50 ${by - bh * 0.02} ${50 + bw * 0.13} ${by - bh * 0.42}Q${50 + bw * 0.2} ${by - bh * 0.3} ${50 + bw * 0.42} ${by - bh * 0.66}Z`, P.belly)) : null;
  // head with cheek fluff, muzzle for the furry ones
  const { hrx: rx, hry: ry, hy } = c;
  const headShape = pth(D`M50 ${hy - ry}C${50 + rx * 0.62} ${hy - ry} ${50 + rx * 0.98} ${hy - ry * 0.55} ${50 + rx * 0.97} ${hy + ry * 0.05}L${50 + rx * 1.12} ${hy + ry * 0.42}L${50 + rx * 0.82} ${hy + ry * 0.5}C${50 + rx * 0.62} ${hy + ry * 0.9} ${50 + rx * 0.3} ${hy + ry} 50 ${hy + ry}C${50 - rx * 0.3} ${hy + ry} ${50 - rx * 0.62} ${hy + ry * 0.9} ${50 - rx * 0.82} ${hy + ry * 0.5}L${50 - rx * 1.12} ${hy + ry * 0.42}L${50 - rx * 0.97} ${hy + ry * 0.05}C${50 - rx * 0.98} ${hy - ry * 0.55} ${50 - rx * 0.62} ${hy - ry} 50 ${hy - ry}Z`, P.body);
  const muzzle = P.shade && fam.mouth === 'cat' && !o.head ? ell(50, o.mouthY - hr * 0.03, hr * 0.36, hr * 0.25, P.belly, NS) : null;
  const cheeks = sym((s2) => ell(50 + s2 * c.cheekDX, c.cheekY, hr * 0.16, hr * 0.1, P.blush, { stroke: 'none', opacity: 0.28 }));
  const whiskers = o.whiskers ? sym((s2) => line(D`M${50 + s2 * c.hrx * 0.66} ${o.eyeY + hr * 0.3}L${50 + s2 * c.hrx * 1.12} ${o.eyeY + hr * 0.2}M${50 + s2 * c.hrx * 0.66} ${o.eyeY + hr * 0.4}L${50 + s2 * c.hrx * 1.1} ${o.eyeY + hr * 0.48}`, 0.75, { opacity: 0.6 })) : null;
  const inner = grp({ class: 'cr-body' },
    o.back, o.tail.length ? grp({ class: 'cr-tail' }, o.tail) : null, body, belly, o.marks, feet, arms, o.held, ruff, o.neck,
    // soft volume: shade under the body and the head, light on top (no gradient: plain shapes, see the header)
    P.shade ? ell(50 + c.brx * 0.12, c.by + c.bry * 0.38, c.brx * 0.82, c.bry * 0.5, P.shade, { stroke: 'none', opacity: 0.16 }) : null,
    grp({ class: 'cr-head' }, grp({ class: 'cr-ears' }, o.ears), o.head ?? headShape,
    P.shade ? [ell(50 + c.hrx * 0.08, c.hy + c.hry * 0.42, c.hrx * 0.78, c.hry * 0.46, P.shade, { stroke: 'none', opacity: 0.13 }),
      ell(50 - c.hrx * 0.3, c.hy - c.hry * 0.48, c.hrx * 0.42, c.hry * 0.24, '#fff', { stroke: 'none', opacity: 0.2 }, -18),
      // a few strands of fur on the crown
      grp({ stroke: P.deep, 'stroke-width': 0.6, opacity: 0.55, fill: 'none' }, [-0.25, 0, 0.22].map((k) => pth(D`M${50 + k * c.hrx} ${c.top + 1.2}q${k * 2} -1.6 ${k * 3 + 0.6} -2.4`, 'none')))] : null,
    muzzle, o.face, o.earsF,
    grp({ class: 'cr-eyes' }, fc.eyes), cheeks, whiskers, o.nose, o.beak, fc.mouth, fc.extra, o.top));
  const shadow = ell(50, GROUND + 0.5, c.brx * 1.2, 2.6, '#000', { stroke: 'none', opacity: mood === 'ghost' ? 0.1 : 0.22 });
  const scaled = grp({ transform: `matrix(${s} 0 0 ${s} ${r1(50 - 50 * s)} ${r1(GROUND - GROUND * s + (mood === 'ghost' ? -4 : 0))})`, stroke: P.dark, 'stroke-width': 1.05, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, shadow, inner);
  if (sil) return [scaled];
  const aura = c.final ? grp(NS, circ(50, 56, 44, c.tier === 3 ? GOLD : P.accent, { opacity: 0.1 }), circ(50, 58, 34, P.accent, { opacity: 0.13 })) : null;
  return [aura, mood === 'ghost' ? grp({ opacity: 0.82 }, scaled) : scaled, mood === 'ghost' ? null : grp({ class: 'cr-fx' }, fx), moodFx(mood, P)];
}

function crown(c) {
  const { hr, top } = c;
  const w = hr * 0.5;
  const y = top + 1.5;
  const d = D`M${50 - w} ${y}L${50 - w * 1.08} ${y - hr * 0.42}L${50 - w * 0.5} ${y - hr * 0.2}L50 ${y - hr * 0.55}L${50 + w * 0.5} ${y - hr * 0.2}L${50 + w * 1.08} ${y - hr * 0.42}L${50 + w} ${y}Z`;
  return grp({ class: 'cr-crown' }, pth(d, GOLD, { stroke: GOLD_DARK, 'stroke-width': 1.1 }),
    circ(50, y - hr * 0.55, 1.3, c.P.accent, { stroke: GOLD_DARK, 'stroke-width': 0.6 }),
    sym((s) => circ(50 + s * w * 1.08, y - hr * 0.42, 1.1, c.P.accent2, { stroke: GOLD_DARK, 'stroke-width': 0.6 })),
    line(D`M${50 - w * 0.9} ${y - 1.5}L${50 + w * 0.9} ${y - 1.5}`, 0.8, { stroke: GOLD_DARK }));
}

// ------------------------------------------------------------ les œufs
function eggTree(seed, cracks) {
  const r = rng('cc-egg-' + seed);
  const hue = Math.floor(r() * 360);
  const shell = hsl(hue, 70, 90);
  const spot = hsl(hue + 40, 65, 72);
  const ink = hsl(hue, 35, 38);
  const egg = 'M50 16C67 16 78 44 78 62C78 81 65 92 50 92C35 92 22 81 22 62C22 44 33 16 50 16Z';
  const kids = [ell(50, 92, 22, 3, '#000', { stroke: 'none', opacity: 0.22 }), pth(egg, shell)];
  const style = Math.floor(r() * 3);
  if (style === 1) kids.push(line('M23.5 56L31 50L38 57L45 50L52 57L59 50L66 57L73 50L77 55', 3, { stroke: spot }));
  else if (style === 2) kids.push(pth('M22.6 66C34 60 66 72 77.4 64L77 72C66 80 34 68 23 74Z', spot, NS));
  const spots = [[38, 34, 4], [60, 30, 3], [66, 50, 4.5], [34, 70, 5], [56, 78, 3.5], [44, 50, 2.6], [62, 66, 2.4]];
  for (const [x, y, rr] of spots.slice(0, style === 0 ? 7 : 4)) kids.push(circ(x + (r() - 0.5) * 4, y + (r() - 0.5) * 4, rr * (0.8 + r() * 0.4), spot, NS));
  kids.push(ell(39, 36, 5, 9, '#fff', { stroke: 'none', opacity: 0.55 }, 25));
  const CR = ['M58 22L55 30L60 34L56 41', 'M56 41L61 47L57 53M55 30L49 33', 'M30 48L37 52L35 58L41 62M62 66L68 70L66 76'];
  for (let k = 0; k < Math.min(3, cracks); k++) kids.push(line(CR[k], 1.4, { stroke: ink }));
  if (cracks >= 3) kids.push(ell(56, 41, 3, 1.4, '#fff8c8', { stroke: 'none', opacity: 0.9 }));
  return [grp({ class: 'cr-egg', stroke: ink, 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, kids)];
}

// ------------------------------------------------------------ sortie : chaîne ou élément
const SVGNS = 'http://www.w3.org/2000/svg';
const num = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const esc = (v) => String(num(v)).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
function toStr({ t, a, k }) {
  const attrs = Object.entries(a).map(([n, v]) => ` ${n}="${esc(v)}"`).join('');
  return k.length ? `<${t}${attrs}>${k.map(toStr).join('')}</${t}>` : `<${t}${attrs}/>`;
}
function toEl({ t, a, k }) {
  const el = document.createElementNS(SVGNS, t);
  for (const [n, v] of Object.entries(a)) el.setAttribute(n, String(num(v)));
  for (const kid of k) el.append(toEl(kid));
  return el;
}
function recolor({ t, a, k }, col) {
  const b = { ...a };
  for (const n of ['fill', 'stroke']) if (b[n] && b[n] !== 'none') b[n] = col;
  delete b.opacity;
  delete b['fill-opacity'];
  return { t, a: b, k: k.map((kid) => recolor(kid, col)) };
}

const MOODS = ['idle', 'happy', 'love', 'hungry', 'sad', 'sleepy', 'dirty', 'weak', 'ghost'];
export const CREATURE_MOODS = MOODS;
function norm(sp, stage, a, b) {
  const opts = typeof a === 'string' ? { ...b, mood: a } : { ...a };
  sp = Number.isInteger(sp) && sp >= 0 && sp < SPECIES.length ? sp : 0;
  const max = SPECIES[sp].stages;
  stage = Math.max(1, Math.min(max, Number.isInteger(stage) ? stage : 1));
  const mood = MOODS.includes(opts.mood) ? opts.mood : 'idle';
  return { sp, stage, mood, opts };
}
function tree(sp, stage, a, b) {
  const n = norm(sp, stage, a, b);
  const sil = n.opts.silhouette ? (typeof n.opts.silhouette === 'string' && /^#[0-9a-f]{6}$/i.test(n.opts.silhouette) ? n.opts.silhouette : '#ffffff') : null;
  let kids = build(n.sp, n.stage, sil ? 'idle' : n.mood, !!sil);
  if (sil) kids = [grp({ opacity: 0.3 }, kids.map((k) => recolor(k, sil)))];
  const cls = `creature cr-f${SPECIES[n.sp].family} cr-e${SPECIES[n.sp].element} cr-s${n.stage} cr-${n.mood}${sil ? ' cr-sil' : ''}`;
  return N('svg', { xmlns: SVGNS, viewBox: '0 0 100 100', class: cls, focusable: 'false' }, kids);
}

/** The creature as an SVG string: creatureSVG(species, stage, mood | { mood, silhouette }). */
export const creatureSVG = (sp, stage, a, b) => toStr(tree(sp, stage, a, b));
/** A live SVG element (animated by pets.css). opts.label → role="img" + aria-label, otherwise aria-hidden. */
export function drawCreature(sp, stage, a, b) {
  const t = tree(sp, stage, a, b);
  const label = (typeof a === 'object' ? a : b)?.label;
  Object.assign(t.a, label ? { role: 'img', 'aria-label': String(label).slice(0, 160) } : { 'aria-hidden': 'true' });
  return toEl(t);
}
const urls = new Map();
/** Cached data: URL for an <img> (lists, garden, dex, member chips): cheap and never animated. */
export function creatureURL(sp, stage, mood = 'idle', silhouette = false) {
  const key = `${sp}|${stage}|${mood}|${silhouette}`;
  if (!urls.has(key)) {
    if (urls.size > 600) urls.clear();
    urls.set(key, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(creatureSVG(sp, stage, { mood, silhouette })));
  }
  return urls.get(key);
}
/** An egg; `seed` gives its pattern (no hint of the species inside), `cracks` 0-3 its hatching progress. */
export function eggSVG(seed = 1, cracks = 0) {
  return toStr(N('svg', { xmlns: SVGNS, viewBox: '0 0 100 100', class: 'creature cr-eggs', focusable: 'false' }, eggTree(seed, Math.max(0, Math.min(3, cracks | 0)))));
}
export function drawEgg(seed = 1, cracks = 0, label = '') {
  const t = N('svg', { xmlns: SVGNS, viewBox: '0 0 100 100', class: 'creature cr-eggs', focusable: 'false',
    ...(label ? { role: 'img', 'aria-label': String(label).slice(0, 160) } : { 'aria-hidden': 'true' }) }, eggTree(seed, Math.max(0, Math.min(3, cracks | 0))));
  return toEl(t);
}
export const eggURL = (seed = 1, cracks = 0) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(eggSVG(seed, cracks));
/** A companion that has flown away: the same creature, pale and peaceful, with a soft halo. */
export const drawMemorial = (sp, stage = 1, label = '') => drawCreature(sp, stage, { mood: 'ghost', label });
