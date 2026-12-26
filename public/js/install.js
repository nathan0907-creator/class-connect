// Installable app: service worker registration + an install invitation shown at every start until the app is installed
// (once in the class only: before that, the pupil has an account to create and a code to send).
import { on } from './state.js';
import { $$, h, icon, toast, popupTurn } from './ui.js';
import { showInstallGuide } from './install-guide.js';

const INSTALLED = 'cc-installed';
const ASKED = 'cc-install-asked';   // Android without the browser's own offer: explained once a day at most
const JUST_MOVED = 'cc-just-moved';   // everything has just come from the old address (transfert.js)
let deferred = null;   // Chrome / Edge / Samsung "beforeinstallprompt" event
let banner = null;

const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);
const remember = (v) => { try { localStorage.setItem(INSTALLED, v); } catch { /* ignore */ } };

export function initInstall() {
  on('install-guide', () => installFromButton());   // asked to Orbi
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(keepUpToDate).catch((err) => console.warn('Service worker', err));
  }
  // "Installer l'application" button (Classe → Membres): hidden once the app runs installed.
  $$('[data-action="install"]').forEach((b) => {
    b.hidden = standalone();
    b.addEventListener('click', installFromButton);
  });
  if (standalone()) { remember('1'); return; }
  // Uninstalled since last time: the browser offers the install again, so do we.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    remember('0');
    offerInstall();
  });
  window.addEventListener('appinstalled', () => {
    remember('1');
    deferred = null;
    hideBanner();
    $$('[data-action="install"]').forEach((b) => { b.hidden = true; });
    toast('Class Connect est installé 🚀 Retrouve-le sur ton écran d\'accueil.', 'success', 6000);
  });
  // Safari (iPhone / iPad) has no install button: explain how to do it by hand.
  // The installed app has its own storage there: installing before joining would lose the invitation.
  // Android: the browser's offer often doesn't come. Given a few seconds, then the way to do it by hand is shown.
  on('app-ready', () => { offerInstall(); if (isAndroid()) setTimeout(offerInstall, 8000); });
}

const justMoved = () => { try { return localStorage.getItem(JUST_MOVED) === '1'; } catch { return false; } };
const inClass = () => document.body.dataset.view === 'app';
const byHand = () => {
  if (isIOS()) return true;
  try { return isAndroid() && localStorage.getItem(INSTALLED) !== '1' && localStorage.getItem(ASKED) !== new Date().toDateString(); } catch { return false; }
};
let waiting = false;
let ready = false;
/** The banner comes last, once the other windows are closed; right after the move, the guide comes first. */
async function offerInstall() {
  const early = isAndroid() && !ready;   // first call: the browser may still make its own offer
  ready = true;
  if (waiting || banner || !inClass() || !(deferred || justMoved() || (!early && byHand()))) return;
  waiting = true;
  await popupTurn(justMoved() ? 0.2 : 9);
  waiting = false;
  if (standalone() || !inClass()) return;
  if (justMoved()) {
    showInstallGuide({ moved: true, install: deferred && install, onClose: () => { try { localStorage.removeItem(JUST_MOVED); } catch { /* ignore */ } } });
  } else showBanner();
}

function showBanner() {
  if (banner || standalone() || !inClass() || !(deferred || byHand())) return;
  if (!deferred) try { localStorage.setItem(ASKED, new Date().toDateString()); } catch { /* ignore */ }
  banner = h('aside.install-banner', { role: 'dialog', 'aria-label': 'Installer l\'application' },
    h('div.install-icon', h('img', { src: 'img/icon-192-v2.png', alt: '', width: 44, height: 44 })),
    h('div.install-text',
      h('b', 'Installe Class Connect'),
      h('span', 'Ouvre la classe en un geste, même hors ligne, et reçois les messages même quand l\'appli est fermée.')),
    h('div.install-actions',
      deferred ? h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: install }, icon('plus'), h('span', 'Installer')) : null,
      h(`button.btn.btn-sm.${deferred ? 'btn-ghost' : 'btn-primary'}`, { type: 'button', onclick: () => { hideBanner(); installGuide(); } }, 'Comment faire ?'),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: hideBanner }, 'Plus tard')));
  document.body.append(banner);
  requestAnimationFrame(() => banner.classList.add('in'));
}

function hideBanner() {
  if (!banner) return;
  const b = banner;
  banner = null;
  b.classList.remove('in');
  setTimeout(() => b.remove(), 400);
}

const installGuide = () => showInstallGuide({ install: deferred && install });
/** « Installer l'application »: the demo, with the browser's own install button when there is one. */
function installFromButton() {
  if (standalone()) return toast('L\'application est déjà installée 🚀');
  installGuide();
}

async function install() {
  if (!deferred) return hideBanner();
  const e = deferred;
  deferred = null;
  hideBanner();
  e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome !== 'accepted') toast('Pas de souci : on te le reproposera au prochain démarrage.');
}

/**
 * New version published → the app reloads itself, so nobody stays on an old version for days (installed apps are
 * rarely closed). It checks when the app comes back to the screen and every 30 min; the reload waits for a quiet
 * moment: never during a call or while something is being typed.
 */
function keepUpToDate(reg) {
  const hadController = !!navigator.serviceWorker.controller;
  const check = () => reg.update().catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 30 * 60 * 1000);
  let pending = false;
  const busy = () => document.querySelector('.call-screen:not([hidden])')
    || [...document.querySelectorAll('textarea, input[type="text"]')].some((el) => el.value.trim() && el.offsetParent);
  const reloadWhenQuiet = () => {
    if (!busy() || document.hidden) { location.reload(); return; }
    setTimeout(reloadWhenQuiet, 20000);
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || pending) return;   // first install: nothing old to replace
    pending = true;
    reloadWhenQuiet();
  });
}
