// The three looks of Class Connect: 🌸 Sakura (Japanese dusk, falling petals, paper panels), 💧 Liquid Glass
// (translucent glass, the way an iPhone looks) and 🚀 Espace (stars, nebulae and a ringed planet). The choice is asked once, the first time the class opens, and
// kept on this device; it can be changed at any time from « 🎨 Style de l'appli ».
// A tiny inline script in index.html applies the saved style before the first paint (no flash); `?skin=sakura`,
// `?skin=glass` or `?skin=space` in the address shows a style without saving it (handy to compare).
import { state, emit, on } from './state.js';
import { $, $$, h, modal, toast, popupTurn } from './ui.js';
import { QUALITY, savedQuality, saveQuality, chosenQuality, autoQuality, applyQualityClass } from './quality.js';

const KEY = 'cc-skin';
export const SKINS = {
  sakura: {
    label: 'Sakura', emoji: '🌸', color: '#1d0b2a',
    text: 'Un crépuscule japonais : montagnes, soleil couchant et pétales qui tombent.',
    fonts: 'Playfair+Display:ital,wght@0,600;0,700;1,600&family=Zen+Maru+Gothic:wght@400;500;700',
  },
  glass: {
    label: 'Liquid Glass', emoji: '💧', color: '#0a0e2a',
    text: 'Du verre translucide et des couleurs vives, comme sur un iPhone.',
    fonts: null,
  },
  space: {
    label: 'Espace', emoji: '🚀', color: '#070519',
    text: 'En orbite : étoiles, nébuleuses, une planète à anneaux et des néons.',
    fonts: 'Orbitron:wght@500;600;700;800',
  },
};
// Words that follow the style (elements carrying data-txt="key").
const TXT = {
  tagline: { sakura: 'Le jardin secret de ta classe.', glass: 'La messagerie chiffrée de ta classe.', space: 'Ta classe, en orbite.' },
  welcome: { sakura: 'Bienvenue au jardin', glass: 'Connexion', space: 'Prêt au décollage' },
  cta: { sakura: 'Entrer', glass: 'Continuer', space: 'Décoller' },
};

const root = document.documentElement;
const saved = () => { try { const s = localStorage.getItem(KEY); return SKINS[s] ? s : null; } catch { return null; } };
const forced = () => { const s = new URLSearchParams(location.search).get('skin'); return SKINS[s] ? s : null; };
export const currentSkin = () => (SKINS[root.dataset.skin] ? root.dataset.skin : 'glass');

const loaded = new Set();
function loadFonts(key) {
  const spec = SKINS[key].fonts;
  if (!spec || loaded.has(key)) return;
  loaded.add(key);
  document.head.append(h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${spec}&display=swap` }));
}

/** Applies a style to the page (colours, fonts, backdrop, words). */
export function applySkin(key = currentSkin()) {
  if (!SKINS[key]) key = 'glass';
  root.dataset.skin = key;
  loadFonts(key);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', SKINS[key].color);
  // Tab icon, home-screen icon (iPhone) and install manifest (Android, computers) in the colours of the style.
  // (🚀 Espace shares the icons and the manifest of Liquid Glass.)
  const icons = { favicon: `img/favicon-${key === 'sakura' ? 'sakura' : 'glass'}.png`, apple: key === 'sakura' ? 'img/apple-touch-icon-sakura-v2.png' : 'img/apple-touch-icon-v2.png', manifest: key === 'sakura' ? 'site-sakura.webmanifest' : 'site.webmanifest' };
  $$('link[data-skin-icon]').forEach((l) => { const href = icons[l.dataset.skinIcon]; if (href && l.getAttribute('href') !== href) l.setAttribute('href', href); });
  $$('[data-txt]').forEach((el) => { const t = TXT[el.dataset.txt]?.[key]; if (t) el.textContent = t; });
  state.space?.setSkin?.(key);
  emit('skin', key);
}
function choose(key) {
  try { localStorage.setItem(KEY, key); } catch { /* private mode: kept for this visit */ }
  delete root.dataset.skinPending;
  applySkin(key);
}

// ------------------------------------------------------------ the three cards (a small drawing of the app in each style)
function miniature(key) {
  return h(`div.sp-mini.sp-mini-${key}`, { 'aria-hidden': 'true' },
    h('div.sp-sky', key === 'space' ? [h('i.sp-stars'), h('i.sp-planet'), h('i.sp-ring'), h('i.sp-shoot')] : key === 'sakura' ? [h('i.sp-sun'), h('i.sp-hill'), h('i.sp-hill.b'), h('i.sp-petal'), h('i.sp-petal.b'), h('i.sp-petal.c'), h('i.sp-petal.d')] : [h('i.sp-blob'), h('i.sp-blob.b'), h('i.sp-blob.c')]),
    h('div.sp-window',
      h('div.sp-bar', h('i'), h('b'), h('span')),
      h('div.sp-msgs', h('p', 'Salut la classe !'), h('p.me', 'On révise ensemble ce soir ?'), h('p', 'Oui, 18 h')),
      h('div.sp-dock', h('i.on'), h('i'), h('i'), h('i'))));
}
function card(key, onPick) {
  const s = SKINS[key];
  return h(`button.sp-card.sp-${key}`, { type: 'button', 'data-skin-pick': key, 'aria-label': `Choisir le style ${s.label}`, onclick: () => onPick(key) },
    miniature(key),
    h('span.sp-info', h('b', `${s.emoji} ${s.label}`), h('small', s.text)),
    h('span.sp-cta', 'Choisir ce style'));
}

/** Full-screen choice, the first time the class opens on this device (never before the sign-in: one thing at a time). */
function firstLaunch() {
  Object.keys(SKINS).forEach(loadFonts);
  let done = false;
  const pick = (key) => {
    if (done) return;
    done = true;
    choose(key);
    box.classList.add('out');
    setTimeout(() => box.remove(), 500);
    toast(`${SKINS[key].emoji} Style ${SKINS[key].label} choisi. Tu peux en changer dans Classe → Membres → « 🎨 Style de l'appli ».`, 'success', 7000);
  };
  const cards = Object.keys(SKINS).map((k) => card(k, pick));
  // Hovering or focusing a card shows the whole page in that style, behind the choice.
  cards.forEach((c) => {
    const preview = () => { if (!done) applySkin(c.dataset.skinPick); };
    c.addEventListener('pointerenter', preview);
    c.addEventListener('focus', preview);
  });
  const box = h('div.style-pick', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sp-title' },
    h('div.sp-inner',
      h('h1#sp-title', 'Choisis ton style'),
      h('p.sp-lead', 'Trois styles au choix : prends celui qui te plaît, tu pourras changer d\'avis quand tu veux.'),
      h('div.sp-cards', cards)));
  document.body.append(box);
  requestAnimationFrame(() => box.classList.add('in'));
  cards[0].focus({ preventScroll: true });
}

/** « 🎨 Style de l'appli »: the same three cards, plus the performance level. */
function openStylePicker() {
  Object.keys(SKINS).forEach(loadFonts);
  const now = currentSkin();
  const grid = h('div.sp-cards.in-modal');
  const paint = () => grid.querySelectorAll('.sp-card').forEach((c) => {
    const on = c.dataset.skinPick === currentSkin();
    c.classList.toggle('active', on);
    c.setAttribute('aria-pressed', String(on));
    c.querySelector('.sp-cta').textContent = on ? '✔ Style actuel' : 'Choisir ce style';
  });
  grid.append(...Object.keys(SKINS).map((k) => card(k, (key) => { choose(key); paint(); toast(`${SKINS[key].emoji} Style ${SKINS[key].label}`); })));
  paint();
  const current = savedQuality();
  const options = [['auto', `Auto (${QUALITY[autoQuality()].label.toLowerCase()})`], ...Object.entries(QUALITY).map(([k, q]) => [k, q.label])];
  const perf = h('div.seg.seg-sm.seg-wrap.perf-seg', { role: 'radiogroup', 'aria-label': 'Performances' },
    options.map(([k, label]) => h(`button${k === current ? '.active' : ''}`, {
      type: 'button', role: 'radio', 'aria-checked': String(k === current), title: QUALITY[k]?.hint || 'Choisi selon ton appareil',
      onclick: (e) => {
        saveQuality(k);
        const q = chosenQuality();
        state.space?.setQuality?.(q);
        applyQualityClass(q);
        perf.querySelectorAll('button').forEach((b) => { b.classList.toggle('active', b === e.currentTarget); b.setAttribute('aria-checked', String(b === e.currentTarget)); });
        toast(`Performances : ${QUALITY[q].label} ⚡`);
      },
    }, label)));
  modal({
    title: '🎨 Style de l\'appli',
    wide: true,
    body: h('div',
      h('p.muted', `Style actuel : ${SKINS[now].emoji} ${SKINS[now].label}. Le choix est gardé sur cet appareil.`), grid,
      h('h4.perf-title', '⚡ Performances'),
      h('p.muted.small', 'Si l\'appli rame sur ton téléphone, choisis « Économie » : fond plus simple, moins de transparence, batterie préservée.'),
      perf),
  });
}

export function initSkin() {
  applySkin(forced() || saved() || currentSkin());
  document.addEventListener('cc-quality-auto', () => toast('Animations allégées pour garder l\'appli fluide ⚡ (réglable dans « 🎨 Style de l\'appli »)'));
  $$('[data-action="theme"]').forEach((b) => b.addEventListener('click', openStylePicker));
  if (saved() || forced()) return;
  const off = on('app-ready', () => {
    off();
    popupTurn(0).then(() => { if (!saved()) firstLaunch(); });
  });
}
