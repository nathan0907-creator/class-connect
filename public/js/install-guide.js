// « Comment installer l'appli » : a small animated demo, drawn in HTML (sharp, light, works offline), where a finger
// shows what to touch on Android and on iPhone, while Orbi says each step. It plays by itself; touching a step stops there.
import { NEW_SITE } from './config.js';
import { h, icon, modal } from './ui.js';
import { drawOrb } from './orbi-face.js';

const GUIDES = {
  android: {
    label: 'Android',
    steps: [
      ['Touche les 3 points ⋮', 'En haut à droite de Chrome.'],
      ['Touche « Ajouter à l\'écran d\'accueil »', 'Ou « Installer… » : le nom change selon le téléphone.'],
      ['Touche « Installer »', 'Si tu as le choix, prends « Installer » plutôt que « Créer un raccourci ».'],
      ['C\'est prêt !', 'Ouvre Class Connect depuis ton écran d\'accueil.'],
    ],
  },
  iphone: {
    label: 'iPhone',
    steps: [
      ['Dans Safari, touche Partager', 'Le carré avec une flèche ↑. Tu ne le vois pas ? Touche d\'abord les 3 points •••.'],
      ['Choisis « Sur l\'écran d\'accueil »', 'Fais défiler la liste vers le bas pour le trouver.'],
      ['Touche « Ajouter »', 'En haut à droite.'],
      ['C\'est prêt !', 'Ouvre la nouvelle icône et tape ton mot de passe une fois.'],
    ],
  },
  ordi: {
    label: 'Ordinateur',
    steps: [
      ['Utilise Chrome ou Edge', 'Firefox ne sait pas installer d\'applis.'],
      ['Clique sur l\'icône d\'installation', 'À droite de la barre d\'adresse, ou dans le menu ⋮.'],
      ['Clique sur « Installer »', 'Class Connect s\'ouvre dans sa propre fenêtre.'],
    ],
  },
};
const device = () => (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iphone'
  : /android/i.test(navigator.userAgent) ? 'android' : 'ordi');
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');

const appIcon = () => h('img', { src: 'img/icon-192-v2.png', alt: '' });
const line = (text, hot) => h(`span.tuto-line${hot ? '.hot' : ''}`, text);
const shareIcon = () => h('i.tuto-share');

/** The little phone: every screen is there, the step shown is chosen by data-step (see polish.css). */
function phone(kind) {
  const ios = kind === 'iphone';
  return h(`div.tuto-phone.${kind}`, { 'aria-hidden': 'true', dataset: { step: '0' } },
    h('div.tuto-page',
      h('div.tuto-bar', h('span', new URL(NEW_SITE).host), ios ? null : h('b.tuto-dots', '⋮')),
      h('div.tuto-chat', h('i'), h('i'), h('i'), h('i')),
      ios ? h('div.tuto-foot', h('span', '‹'), h('span', '›'), shareIcon(), h('span', '▢')) : null),
    h('div.tuto-menu', ios
      ? [line('Copier'), line('Ajouter aux favoris'), line('Sur l\'écran d\'accueil', true), line('Imprimer')]
      : [line('Nouvel onglet'), line('Favoris'), line('Ajouter à l\'écran d\'accueil', true), line('Paramètres')]),
    h('div.tuto-ask',
      ios ? h('div.tuto-top', h('span', 'Annuler'), h('b.hot', 'Ajouter')) : null,
      h('div.tuto-app', appIcon(), h('b', 'Class Connect')),
      ios ? null : h('div.tuto-top', h('span', 'Annuler'), h('b.hot', 'Installer'))),
    h('div.tuto-home', h('i'), h('i'), h('i'), h('i'), h('i'), h('span', appIcon(), h('small', 'Class Connect'))),
    h('div.tuto-finger'));
}

/** Puts the finger on what this step touches (layout position: the moving screens don't shift it). */
function point(demo, i) {
  const target = demo.querySelector(['.tuto-dots, .tuto-share', '.tuto-line.hot', '.tuto-ask b.hot', '.tuto-home img'][i]);
  if (!demo.isConnected || !target) return;
  let x = target.offsetWidth / 2, y = target.offsetHeight / 2;
  for (let el = target; el && el !== demo; el = el.offsetParent) { x += el.offsetLeft; y += el.offsetTop; }
  demo.querySelector('.tuto-finger').style.translate = `${x}px ${y}px`;
}

/**
 * Opens the guide on the tab of this device.
 * @param {{ moved?: boolean, before?: boolean, install?: Function, onClose?: Function }} options `moved`: everything has just
 *   arrived from the old address; `before`: seen from the old address; `install`: the browser can install by itself.
 */
export function showInstallGuide({ moved = false, before = false, install = null, onClose } = {}) {
  let timer = null;
  const says = h('div.tuto-says');
  const orb = h('span.tuto-orb', drawOrb());
  const speak = (title, text) => { says.replaceChildren(h('b', title), h('small', text)); if (!still()) orb.animate([{ translate: '0 0' }, { translate: '0 -7px', rotate: '-6deg' }, { translate: '0 0' }], { duration: 420, easing: 'ease-out' }); };
  const stage = h('div.tuto-stage');
  const tabs = h('div.tuto-tabs', { role: 'group', 'aria-label': 'Ton appareil' });
  const open = (kind) => {
    clearInterval(timer);
    [...tabs.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
    const { steps } = GUIDES[kind];
    const demo = kind === 'ordi' ? null : phone(kind);
    const list = h('ol.tuto-steps', steps.map(([title, text], i) => h('li', h('button', { type: 'button', onclick: () => { clearInterval(timer); go(i); } },
      h('span.guide-num', String(i + 1)), h('span.tuto-text', h('b', title), h('small', text))))));
    let at = 0;
    const go = (i) => {
      at = i;
      if (!demo) return speak('Je t\'explique !', 'Suis ces étapes sur ton ordinateur.');
      demo.dataset.step = String(i);
      point(demo, i);
      const last = moved && i === steps.length - 1;
      speak(steps[i][0], last ? `${steps[i][1]} Puis supprime l\'ancienne et réactive les notifications.` : steps[i][1]);
      [...list.children].forEach((li, n) => li.classList.toggle('on', n === i));
    };
    stage.classList.toggle('demo', !!demo);
    stage.replaceChildren(...demo ? [demo, list] : [list]);
    go(0);
    if (demo && !still()) timer = setInterval(() => go((at + 1) % steps.length), 3200);
  };
  for (const [kind, g] of Object.entries(GUIDES)) tabs.append(h('button', { type: 'button', dataset: { kind }, onclick: () => open(kind) }, g.label));
  const intro = before ? 'Passe d\'abord à la nouvelle appli, puis fais ceci dans la page qui s\'ouvre.'
    : moved ? '' : 'Class Connect s\'ouvre alors en plein écran depuis ton écran d\'accueil, même hors ligne.';
  const m = modal({
    title: moved ? '🎉 Tout est arrivé ! Installe l\'appli' : '📲 Installer l\'appli',
    body: h('div.tuto', intro ? h('p.muted', intro) : null,
      install ? h('button.btn.btn-primary.btn-block', { type: 'button', onclick: () => { m.close(); install(); } }, icon('plus'), h('span', 'Installer maintenant')) : null,
      tabs, h('div.tuto-orbi', orb, says), stage),
    actions: [{ label: moved ? 'Plus tard' : 'Compris !', variant: install ? 'btn-ghost' : 'btn-primary' }],
    onClose: () => { clearInterval(timer); onClose?.(); },
  });
  open(device());
  return m;
}
