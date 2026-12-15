// New organisation of the app: 4 spaces in the dock (Discussions, Agenda, Classe, Réviser), each showing its own
// sub-tabs at the top (the former 9 tabs). The dock is the main navigation; the sub-tabs are the pages of a space.
// The sub-tab buttons are the same `.nav-item[data-panel]` as before (badges, shortcuts and `?panel=` keep working):
// this module only groups them, remembers the last page opened in each space and adds up their badges.
import { on, emit } from './state.js';
import { $$ } from './ui.js';

const last = {};   // space → last page opened there
let items = [];
let hubs = [];

/** Tabs this person may open (delegate-only, student-only…), whatever space is shown. */
export const allowedTab = (b) => !(b.classList.contains('delegate-only') && !document.body.classList.contains('is-delegate'))
  && !(b.classList.contains('student-only') && document.body.classList.contains('is-teacher'));
export const allowedTabs = () => items.filter(allowedTab);

function paint() {
  const hub = document.body.dataset.hub || 'talk';
  let shown = 0;
  for (const b of items) {
    const mine = b.dataset.hub === hub;
    b.hidden = !mine;
    if (mine && allowedTab(b)) shown++;
  }
  document.body.dataset.hubTabs = String(shown);
  for (const hb of hubs) {
    const active = hb.dataset.hub === hub;
    hb.classList.toggle('active', active);
    hb.setAttribute('aria-current', active ? 'page' : 'false');
  }
  moveLine();
  moveSpot();
}

// ------------------------------------------------------------ sub-tabs: a spotlight above the active page
// A short glowing bar sits on the top edge above the active tab and a soft cone of light falls from it onto the tab;
// it slides to the tab you open (CSS transitions on transform / width).
let spot = null;
function moveSpot() {
  const nav = document.querySelector('.subnav');
  if (!nav) return;
  if (!spot) {
    spot = document.createElement('span');
    spot.className = 'subnav-spot';
    spot.setAttribute('aria-hidden', 'true');
    nav.prepend(spot);
    new ResizeObserver(() => moveSpot()).observe(nav);
  }
  const active = items.find((b) => b.classList.contains('active') && !b.hidden);
  if (!active || !active.offsetWidth) { spot.style.opacity = '0'; return; }
  spot.style.opacity = '';
  spot.style.width = `${active.offsetWidth}px`;
  spot.style.transform = `translateX(${active.offsetLeft}px)`;
}

// ------------------------------------------------------------ the dock's glowing outline
// A thin light runs around the dock and swells into a bump above the active space; the bump slides to the space you
// touch and its icon rises into it. Drawn as one SVG path recomputed while the bump moves (no layout work).
let line = null;
let glow = null;
let stops = null;
let bumpX = null;   // current centre of the bump, in px from the dock's left edge
let anim = 0;
const SVG = 'http://www.w3.org/2000/svg';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');
/**
 * The dock's outline with a bump above the active space. The bump stays centred on its icon and never wider than
 * the room left before the dock's edge (first and last spaces), and the corners follow the dock's own shape (rounded
 * at the top only on phones).
 */
function outline(w, h, cx, hubW, radii) {
  const top = 18;                  // room above the dock for the bump
  const bh = 17;                   // bump height
  const L = 0.75;                  // half the stroke: stays inside the svg
  const R = w - L;
  const y = top + L;
  const b = top + h - L;
  const bw = Math.max(40, Math.min(110, hubW + 18, 2 * (cx - 4), 2 * (w - cx - 4)));
  const x0 = cx - bw / 2;
  const x1 = cx + bw / 2;
  const rt = Math.min(radii.top, h / 2);
  const rl = Math.max(0, Math.min(rt, x0 - L));          // the top corners give way to a bump near the edge
  const rr = Math.max(0, Math.min(rt, R - x1));
  const rb = Math.min(radii.bottom, h / 2);
  return `M ${L + rl} ${y} L ${x0} ${y} C ${x0 + bw * 0.22} ${y}, ${cx - bw * 0.26} ${y - bh}, ${cx} ${y - bh}`
    + ` C ${cx + bw * 0.26} ${y - bh}, ${x1 - bw * 0.22} ${y}, ${x1} ${y} L ${R - rr} ${y}`
    + ` A ${rr} ${rr} 0 0 1 ${R} ${y + rr} L ${R} ${b - rb} A ${rb} ${rb} 0 0 1 ${R - rb} ${b}`
    + ` L ${L + rb} ${b} A ${rb} ${rb} 0 0 1 ${L} ${b - rb} L ${L} ${y + rl} A ${rl} ${rl} 0 0 1 ${L + rl} ${y} Z`;
}
function buildLine(dock) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'dock-line');
  svg.setAttribute('aria-hidden', 'true');
  const defs = document.createElementNS(SVG, 'defs');
  const grad = document.createElementNS(SVG, 'linearGradient');
  grad.id = 'dock-line-grad';
  grad.setAttribute('gradientUnits', 'userSpaceOnUse');
  stops = [0, 1, 2, 3, 4].map(() => grad.appendChild(document.createElementNS(SVG, 'stop')));
  defs.append(grad);
  glow = document.createElementNS(SVG, 'path');
  glow.setAttribute('class', 'dock-line-glow');
  line = document.createElementNS(SVG, 'path');
  line.setAttribute('class', 'dock-line-path');
  line.setAttribute('stroke', 'url(#dock-line-grad)');
  glow.setAttribute('stroke', 'url(#dock-line-grad)');
  svg.append(defs, glow, line);
  dock.prepend(svg);
  new ResizeObserver(() => moveLine(true)).observe(dock);
}
let hubWidth = 90;
let radii = { top: 26, bottom: 26 };   // the dock's corners, read once per move (not at every frame)
function draw(dock, cx) {
  const w = dock.clientWidth;
  const h = dock.clientHeight;
  const svg = line.ownerSVGElement;
  svg.setAttribute('viewBox', `0 0 ${w} ${h + 18}`);
  svg.setAttribute('width', w);
  svg.setAttribute('height', h + 18);
  const d = outline(w, h, cx, hubWidth, radii);
  line.setAttribute('d', d);
  glow.setAttribute('d', d);
  // brightest around the bump, fading along the edges
  const grad = stops[0].parentNode;
  grad.setAttribute('x1', 0); grad.setAttribute('x2', w); grad.setAttribute('y1', 0); grad.setAttribute('y2', 0);
  const c = Math.max(0, Math.min(1, cx / w));
  [[0, 0.3], [Math.max(0, c - 0.2), 0.5], [c, 1], [Math.min(1, c + 0.2), 0.5], [1, 0.3]].forEach(([o, a], i) => {
    stops[i].setAttribute('offset', o);
    stops[i].setAttribute('stop-color', 'var(--dock-line, #5ff0e0)');
    stops[i].setAttribute('stop-opacity', a);
  });
}
function moveLine(instant = false) {
  const dock = document.querySelector('.dock');
  const active = hubs.find((h) => h.classList.contains('active'));
  if (!dock || !active || !dock.clientWidth) return;
  if (!line) buildLine(dock);
  const target = active.offsetLeft + active.offsetWidth / 2;
  hubWidth = active.offsetWidth;
  const cs = getComputedStyle(dock);
  radii = { top: parseFloat(cs.borderTopLeftRadius) || 0, bottom: parseFloat(cs.borderBottomLeftRadius) || 0 };
  cancelAnimationFrame(anim);
  if (bumpX == null || instant || reduceMotion()) { bumpX = target; draw(dock, bumpX); return; }
  const from = bumpX;
  const t0 = performance.now();
  const D = 520;
  // ease-out with a slight overshoot, like a liquid settling
  const ease = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
  const step = (now) => {
    const t = Math.min(1, (now - t0) / D);
    bumpX = from + (target - from) * ease(t);
    draw(dock, bumpX);
    if (t < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}

function badges() {
  for (const hb of hubs) {
    const n = items.filter((b) => b.dataset.hub === hb.dataset.hub && allowedTab(b))
      .reduce((sum, b) => sum + (parseInt(b.querySelector('.badge')?.textContent, 10) || 0), 0);
    const el = hb.querySelector('[data-hub-badge]');
    const text = n ? String(n > 99 ? '99+' : n) : '';
    if (el && el.textContent !== text) el.textContent = text;
  }
}

export function initShell() {
  items = $$('.nav-item[data-panel]');
  hubs = $$('.hub[data-hub]');
  for (const hb of hubs) {
    hb.addEventListener('click', () => {
      const mine = items.filter((b) => b.dataset.hub === hb.dataset.hub && allowedTab(b));
      const target = mine.find((b) => b.dataset.panel === last[hb.dataset.hub]) || mine[0];
      if (target) emit('goto', target.dataset.panel);
    });
  }
  on('panel', (name) => {
    const hub = items.find((b) => b.dataset.panel === name)?.dataset.hub;
    if (!hub) return;
    last[hub] = name;
    document.body.dataset.hub = hub;
    paint();
  });
  on('me', () => { paint(); badges(); });   // roles change which tabs exist
  const seen = new MutationObserver(badges);
  for (const b of items) { const badge = b.querySelector('.badge'); if (badge) seen.observe(badge, { childList: true, characterData: true, subtree: true }); }
  document.body.dataset.hub = 'talk';
  paint();
  badges();
  on('skin', () => requestAnimationFrame(() => { moveLine(true); moveSpot(); }));
}
