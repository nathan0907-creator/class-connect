// 🔵 Orbi, la mascotte : une boule bleue qui attend sur le bord droit de l'écran.
// Elle est le visage de la modération (elle vient manger les messages bloqués ou supprimés), accueille les nouveaux et
// répond aux questions sur l'appli. Gratuite et sans clé : ses réponses sont écrites ici, et le texte ne quitte jamais
// l'appareil. Si le navigateur a déjà une IA intégrée (Chrome sur ordinateur), elle s'en sert pour les autres questions.
import { on, emit } from './state.js';
import { h } from './ui.js';
import { allowedTab } from './shell.js';
import { analyzeAll } from './modbot.js';
import { showHelp } from './guard.js';

const OFF = 'cc-orbi-off';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');
const store = (v) => { try { if (v) localStorage.setItem(OFF, '1'); else localStorage.removeItem(OFF); } catch { /* ignore */ } };
const isOff = () => { try { return localStorage.getItem(OFF) === '1'; } catch { return false; } };

// question words → answer (and the page to open; `other` = the answer for those who don't have that page)
const KB = [
  { q: 'Comment inviter quelqu\'un ?', k: /invit|code|rejoin|ajout/, a: 'Partage le code (ou le lien) de la classe : un élève entre tout de suite, et les anciens messages s\'ouvrent quand un délégué le valide. Les profs attendent l\'accord d\'un délégué.', go: 'admin', goLabel: 'Ouvrir Délégué', other: 'Demande le lien, le code ou le QR code de la classe à un délégué, puis partage-le.' },
  { q: 'C\'est quoi qui est bloqué ?', k: /bloqu|mod[ée]r|insult|interdit|gros mot|signal/, a: 'Je bloque les insultes, les menaces et les images choquantes avant l\'envoi. Tout se vérifie sur ton appareil. Tu peux signaler un message : un délégué décide, et j\'apprends les mots déguisés.' },
  { q: 'Qui peut lire mes messages ?', k: /chiffr|lire|priv[ée]|s[ée]cur|secret/, a: 'Les messages sont chiffrés de bout en bout : seuls les membres de la classe les lisent. Je ne les envoie nulle part.' },
  { q: 'Changer le style de l\'appli', k: /style|th[èe]me|sakura|glass|espace|couleur/, a: 'Trois styles : Sakura, Liquid Glass et Espace. Va dans Classe, puis Membres, et touche « Style de l\'appli ».', go: 'members', goLabel: 'Ouvrir Membres' },
  { q: 'Où est mon emploi du temps ?', k: /emploi|\bcours\b|horaire|agenda|devoir/, a: 'Dans Agenda. Sur téléphone tu vois un jour à la fois : touche les jours en haut.', go: 'timetable', goLabel: 'Ouvrir Agenda' },
  { q: 'Comment s\'occuper du compagnon ?', k: /compagnon|\bpet\b|animal|nourr|[œo]euf/, a: 'Caresse-le, nourris-le, joue et lave-le : toute la classe partage le même. Essaie de le toucher plein de fois très vite… 🤫' },
  { q: '', k: /mot de passe|connexion|compte/, a: 'Ton mot de passe chiffre tes clés : personne ne peut le retrouver pour toi. Ajoute un e-mail pour pouvoir le réinitialiser.' },
  { q: '', k: /bonjour|salut|coucou|hello/, a: 'Coucou ! 👋 Pose-moi une question sur l\'appli.' },
];
// Checked before everything else: someone who isn't well must never get an answer about the timetable. Read without
// accents; « animal », « normal » or « de l'aide pour mon mot de passe » don't count.
const DISTRESS = new RegExp([
  'harcel', 'suicid', '\\bme tuer', '\\ben finir\\b', 'au secours', 'j\'ai (?:tres |trop |si )?peur', 'mal dans ma peau',
  '(?:veux|vais|voudrais|aimerais|prefere|prefererais|envie de) (?:mourir|crever|disparaitre)(?! de (?:rire|faim|chaud|froid|honte|soif))', 'me faire du mal', 'personne ne m\'aime',
  'besoin d\'aide(?! (?:pour|avec|sur|en)\\b)', 'me fai(?:s|t|re) (?:insulter|frapper|taper|menacer|racketter)',
  '(?:\\bme |\\bm\')(?:insulte|frappe|menace|tape|humilie|rackette|embete|rejette)',
  '(?:suis|sens) (?:tellement |vraiment |trop |tres |si |tout |toute )?(?:seule?\\b|triste|mal\\b(?! connect)|deprim)', '(?:va|vais) (?:vraiment |tres |trop )?(?:pas bien|mal)\\b',
  '^\\s*(?:triste|seule?|aide|aidez?[- ]moi|sos)[\\s!.?]*$',
  '\\ba l\'aide\\b', '\\baide[zr]?[- ]moi\\b(?! (?:a|pour|avec|sur|en)\\b)', '\\b(?:j\'?ai|g) (?:\\w+ )?peur\\b', '\\bpeur (?:de |d\')(?:venir|aller|retourner|sortir)',
  '\\b(?:suis|chuis?|sens) (?:\\w+ )?(?:triste|seule?\\b|malheureu|nul(?:le)?\\b)', '\\bun peu triste', '\\bau plus mal\\b',
  '\\bj\'?ai (?:trop |tres |si )?mal\\b(?! (?:compris|lu|tape|ecrit|vu|envoye|choisi))', 'veut (?:mourir|se tuer|se suicider)', '(?:veux|voulais|veut) plus (?:vivre|etre la)\\b',
  '\\bm\'(?:a|ont) (?:\\w+ )?(?:insulte|frappe|tape|menace|viole|agresse|touche|humilie|rackett?e|harcele)', 'moque(?:nt)? de moi', '\\bme rackett?', 'me fai\\w* agresser',
  'personne (?:ne )?(?:me parle|m\'aime)', 'boule au ventre',
].join('|'));
const COMFORT = 'Je suis là, mais je ne suis qu\'une petite boule. Parle à un adulte de confiance (CPE, infirmière, parent). Tu peux appeler le 3018 (harcèlement) ou le 3114 (détresse, 24 h/24), c\'est gratuit. En cas de danger, appelle le 112.';
export const inDistress = (question) => DISTRESS.test(String(question).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, '\''));

const tabOpen = (panel) => { const tab = document.querySelector(`.nav-item[data-panel="${panel}"]`); return !!tab && allowedTab(tab); };
/** The written answer to a question: { text, go, goLabel, help } or null. `known`: the entry of a suggested question. */
export function findAnswer(question, known = null) {
  if (!known) {
    const { help } = analyzeAll([question]);
    if (help || inDistress(question)) return { text: COMFORT, help };
  }
  const hit = known || KB.find((x) => x.k.test(question.toLowerCase()));
  if (!hit) return null;
  // The role may have changed since the last question: read now.
  if (!hit.go || tabOpen(hit.go)) return { text: hit.a, go: hit.go, goLabel: hit.goLabel };
  return { text: hit.other || hit.a };
}
const FALLBACK = 'Je ne sais pas encore répondre à ça. Essaie une des questions ci-dessous.';

let model = null;
async function onDeviceAnswer(question) {
  try {
    const LM = globalThis.LanguageModel;
    if (!LM || (await LM.availability()) !== 'available') return null;   // never starts a big download
    model ||= await LM.create({ initialPrompts: [{ role: 'system', content: `Tu es Orbi, la mascotte d'une messagerie de classe pour lycéens. Réponds en français, en deux phrases maximum, avec gentillesse. Ce que tu sais de l'appli : ${KB.map((x) => x.a).join(' ')}` }] });
    return (await model.prompt(question.slice(0, 300))).slice(0, 600);
  } catch { return null; }
}

let root;
let orb;
let panel;
let say;
let busy = false;

const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const INK = '#0b1f44';
const eye = (cx) => svg('g', { class: 'ob-eye' },
  svg('ellipse', { cx, cy: 44, rx: 10, ry: 12, fill: '#fff' }),
  svg('circle', { class: 'ob-pupil', cx, cy: 46, r: 5.5, fill: INK }),
  svg('circle', { cx: cx + 2, cy: 43, r: 2, fill: '#fff' }));
const drawOrb = () => svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
  svg('defs', {}, svg('radialGradient', { id: 'ob-g', cx: '.35', cy: '.3', r: '.8' },
    ...[['0', '#bdeeff'], ['.45', '#43b6ff'], ['1', '#1557d6']].map(([offset, c]) => svg('stop', { offset, 'stop-color': c })))),
  svg('ellipse', { class: 'ob-ring', cx: 50, cy: 12, rx: 17, ry: 5, fill: 'none', stroke: '#8fe3ff', 'stroke-width': 3 }),
  svg('circle', { cx: 50, cy: 56, r: 38, fill: 'url(#ob-g)' }),
  eye(37), eye(63),
  svg('path', { class: 'ob-smile', d: 'M38 66Q50 76 62 66', fill: 'none', stroke: INK, 'stroke-width': 3.5, 'stroke-linecap': 'round' }),
  svg('g', { class: 'ob-jaw' }, svg('ellipse', { cx: 50, cy: 73, rx: 17, ry: 14, fill: INK }), svg('ellipse', { cx: 50, cy: 81, rx: 10, ry: 5, fill: '#ff7b9c' })),
  svg('ellipse', { cx: 36, cy: 30, rx: 10, ry: 6, fill: '#fff', opacity: '.45', transform: 'rotate(-28 36 30)' }));

function speak(text, ms = 4500) {
  say.textContent = text;
  say.hidden = false;
  clearTimeout(say._t);
  say._t = setTimeout(() => { say.hidden = true; }, ms);
}
const move = (el, frames, ms, easing = 'cubic-bezier(.3,1.3,.5,1)') => el.animate(frames, { duration: ms, easing, fill: 'forwards' }).finished;

/** Orbi leaves her corner, grabs the message and eats it. `from`: where the message was. */
async function eat(text, from) {
  if (!root || root.hidden || busy) return;
  if (calm()) { speak('Miam. Message retiré 🤖'); return; }
  busy = true;
  togglePanel(false);
  const home = orb.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const at = from || { left: vw / 2 - 90, top: window.innerHeight * 0.62, width: 180 };
  const bubble = h('div.ob-bite', { 'aria-hidden': 'true' }, String(text || '•••').slice(0, 60));
  document.body.append(bubble);
  const bw = bubble.offsetWidth;
  const x = Math.max(12, Math.min(vw - bw - 110, at.left));
  const y = Math.max(70, Math.min(window.innerHeight - 140, at.top));
  Object.assign(bubble.style, { left: `${x}px`, top: `${y}px` });
  const dx = x + bw + 4 - home.left;
  const dy = y - 26 - home.top;
  try {
    await move(bubble, [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 280);
    await move(orb, [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) rotate(-12deg) scale(1.35)` }], 620);
    orb.classList.add('open');
    await new Promise((r) => setTimeout(r, 300));
    await move(bubble, [{ transform: 'none', opacity: 1 }, { transform: `translate(${bw / 2 + 36}px, 18px) rotate(14deg) scale(.04)`, opacity: 0.6 }], 420, 'cubic-bezier(.6,0,.9,.4)');
    bubble.remove();
    orb.classList.remove('open');
    orb.classList.add('chew');
    speak('Miam ! Ça, on ne l\'envoie pas 😋', 3200);
    await new Promise((r) => setTimeout(r, 900));
    orb.classList.remove('chew');
    await move(orb, [{ transform: `translate(${dx}px, ${dy}px) rotate(-12deg) scale(1.35)` }, { transform: 'none' }], 600);
  } finally {
    orb.getAnimations().forEach((a) => a.cancel());
    orb.classList.remove('open', 'chew');
    bubble.remove();
    busy = false;
  }
}

function welcome(name) {
  if (!root || root.hidden) return;
  orb.classList.add('cheer');
  speak(`Bienvenue ${name} ! 🎉`, 5000);
  setTimeout(() => orb.classList.remove('cheer'), 2000);
}

function togglePanel(open = panel.hidden) {
  panel.hidden = !open;
  if (open) { say.hidden = true; panel.querySelector('input').focus({ preventScroll: true }); }
}

function build() {
  const log = h('div.ob-log', { 'aria-live': 'polite' }, h('p.ob-a', 'Moi c\'est Orbi 🔵 Je veille sur la classe. Tu veux savoir quoi ?'));
  const answer = async (question, known) => {
    log.append(h('p.ob-q', question));
    const hit = findAnswer(question, known);
    const text = hit?.text || (await onDeviceAnswer(question)) || FALLBACK;
    log.append(h('p.ob-a', text, hit?.go ? h('button.link-btn', { type: 'button', onclick: () => { togglePanel(false); emit('goto', hit.go); } }, ` ${hit.goLabel} →`) : null));
    log.scrollTop = log.scrollHeight;
    // The card with the numbers to tap (made for the reader, unless it is about oneself).
    if (hit?.help) showHelp(hit.help, hit.help.kind === 'selfharm' ? 'author' : 'reader');
  };
  const input = h('input', { type: 'text', maxLength: 300, placeholder: 'Pose ta question…', 'aria-label': 'Question pour Orbi' });
  panel = h('div.ob-panel', { role: 'dialog', 'aria-label': 'Orbi', hidden: true },
    h('div.ob-head', h('b', 'Orbi'), h('button.ob-x', { type: 'button', 'aria-label': 'Fermer', onclick: () => togglePanel(false) }, '✕')),
    log,
    h('div.ob-chips', KB.filter((x) => x.q).map((x) => h('button', { type: 'button', onclick: () => answer(x.q, x) }, x.q))),
    h('form', { onsubmit: (e) => { e.preventDefault(); const q = input.value.trim(); if (q) { input.value = ''; answer(q); } } }, input, h('button.btn.btn-primary.btn-sm', { type: 'submit' }, 'OK')),
    h('button.link-btn.ob-hide', { type: 'button', onclick: () => { store(true); sync(); } }, 'Masquer Orbi'));
  say = h('div.ob-say', { role: 'status', hidden: true });
  orb = h('button.ob-orb', { type: 'button', 'aria-label': 'Orbi, l\'assistant de la classe', onclick: () => togglePanel() });
  orb.append(drawOrb());
  root = h('div.orbi', { hidden: true }, panel, say, orb);
  document.body.append(root);
  addEventListener('pointermove', (e) => {
    if (root.hidden || busy) return;
    const r = orb.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2;
    const dy = e.clientY - r.top - r.height / 2;
    const k = 3.5 / Math.max(60, Math.hypot(dx, dy));
    orb.querySelectorAll('.ob-pupil').forEach((p) => p.setAttribute('transform', `translate(${(dx * k).toFixed(1)} ${(dy * k).toFixed(1)})`));
  }, { passive: true });
}

let greeted = false;
function sync() {
  const show = document.body.dataset.view === 'app' && !isOff();
  root.hidden = !show;
  if (show && !greeted) { greeted = true; setTimeout(() => { if (!busy && panel.hidden) speak('Coucou ! Je veille sur la classe 👀'); }, 2500); }
}

export function initMascot() {
  build();
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
  sync();
  document.querySelectorAll('[data-action="orbi"]').forEach((b) => b.addEventListener('click', () => { store(false); sync(); speak('Me revoilà ! 🔵'); }));
  on('mascot:block', ({ text }) => eat(text));
  on('mascot:gone', ({ rect }) => eat('message supprimé', rect));
  on('mascot:welcome', ({ name }) => welcome(name));
}
