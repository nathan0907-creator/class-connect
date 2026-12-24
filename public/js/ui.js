// Small DOM toolkit: element builder, toasts, modals, 3D tilt, formatting.
import { friendly } from './fb.js';
import { state } from './state.js';
import { safeColor } from './safe.js';
import { checkImageElement } from './modbot.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/**
 * h('div.card#id', { onclick, dataset, style, ...attrs }, ...children)
 * Children may be strings (inserted as text, never HTML), nodes, arrays or falsy.
 */
export function h(tag, props, ...children) {
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9-]*)(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') {
      // CSS custom properties ("--c") can only be set through setProperty.
      for (const [p, val] of Object.entries(v)) {
        if (p.startsWith('--')) el.style.setProperty(p, val);
        else el.style[p] = val;
      }
    }
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const icon = (name) => h(`i.ico.ico-${name}`);

const PHOTO_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
/** Animated avatars: GIPHY media links only, with a strict character set (no quote or parenthesis can slip into CSS). */
export const GIF_RE = /^https:\/\/(media\d?|i)\.giphy\.com\/media\/[A-Za-z0-9/_.-]+\.(gif|webp)(\?[A-Za-z0-9=&._-]*)?$/;
export const isSafeAvatar = (src) => !!src && (PHOTO_RE.test(src) || GIF_RE.test(src));
/** Round avatar: the member's (decrypted) GIF or photo, or their initials. `photo` overrides it (profile editor preview). */
export function avatar(profile, size = 36, photo = undefined) {
  const name = profile?.display_name || '?';
  const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const p = state.profiles?.get(profile?.id);
  const src = photo !== undefined ? photo : p?.gif || p?.photo;
  const style = { '--c': safeColor(profile?.color), width: size + 'px', height: size + 'px', fontSize: size * 0.38 + 'px' };
  // Frame and animated mood chosen in the profile (see looks.js).
  const deco = profile?.id ? state.avatarDeco?.(profile.id, size) : null;
  const cls = deco?.className ? '.' + deco.className : '';
  if (isSafeAvatar(src)) {
    const el = h(`div.avatar.has-photo${cls}`, { style: { ...style, ...deco?.style, backgroundImage: `url("${src}")` }, role: 'img', 'aria-label': name }, deco?.child);
    // 🤖 Someone else's photo / GIF is checked on this device once visible (not my own preview in the editor).
    if (photo === undefined) watchAvatar(el, src, `avatar:${profile?.id}:${src.length}:${src.slice(-24)}`, initials);
    return el;
  }
  return h(`div.avatar${cls}`, { style: { ...style, ...deco?.style } }, initials, deco?.child);
}

// Avatars checked by the moderation bot when they show up (one check per picture, cached by modbot.js).
let avatarSeen = null;
function watchAvatar(el, src, key, initials) {
  const run = async () => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';   // GIPHY: readable by the bot only with CORS
    img.src = src;
    const r = await checkImageElement(img, { key });
    if (r.verdict !== 'block' && r.verdict !== 'blur') return;
    el.style.backgroundImage = 'none';
    el.classList.remove('has-photo');
    el.classList.add('avatar-masked');
    el.title = '🤖 Photo masquée par la modération automatique';
    el.prepend(initials);
  };
  if (typeof IntersectionObserver === 'undefined') return;
  avatarSeen ||= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      avatarSeen.unobserve(e.target);
      e.target._avatarCheck?.();
      delete e.target._avatarCheck;
    }
  }, { rootMargin: '100px' });
  el._avatarCheck = run;
  avatarSeen.observe(el);
}

// ---- toasts
export function toast(message, type = 'info', ms = 3800) {
  const el = h(`div.toast.toast-${type}`, h('span', message));
  $('.toasts').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, ms);
}
// err.quiet: the moderation bot already explained why nothing was sent (see guard.js).
export const toastError = (err) => { if (err?.quiet) return; console.warn(err); toast(friendly(err), 'error'); };

// ---- modals
export function modal({ title, body, actions = [], wide = false, onClose, canClose }) {
  const root = $('.modal-root');
  const close = () => {
    if (canClose && !canClose()) return;
    card.classList.add('out');
    backdrop.classList.add('out');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => { backdrop.remove(); onClose?.(); }, 280);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const footer = actions.length
    ? h('div.modal-actions', actions.map((a) => h(`button.btn.${a.variant || 'btn-ghost'}`, {
        type: a.submit ? 'submit' : 'button',
        onclick: a.submit ? null : async (e) => {
          if (!a.onClick) return close();
          const btn = e.currentTarget;
          btn.disabled = true;
          try { if ((await a.onClick()) !== false) close(); } catch (err) { toastError(err); } finally { btn.disabled = false; }
        },
      }, h('span', a.label))))
    : null;
  const card = h(`div.modal.card${wide ? '.wide' : ''}`, { role: 'dialog', 'aria-modal': 'true' },
    h('header.modal-head', h('h3', title), h('button.icon-btn', { onclick: close, title: 'Fermer', type: 'button' }, '✕')),
    h('div.modal-body', body),
    footer);
  const backdrop = h('div.modal-backdrop', { onmousedown: (e) => { if (e.target === backdrop) close(); } }, card);
  root.append(backdrop);
  document.addEventListener('keydown', onKey);
  requestAnimationFrame(() => card.querySelector('input, select, textarea')?.focus());
  return { close, card };
}

// Windows that open by themselves after the login (news, birthday, the class egg): one at a time, in this order, and
// never behind the loading screen or on top of another window.
const waiting = [];
let pollTurn = null;
const screenBusy = () => document.hidden || document.body.dataset.view === 'boot' || !!$('#view-boot.active')
  || !!document.querySelector('.modal-backdrop, .style-pick, .pet-show, .bday-party, .install-banner.first');
/** Resolves when it is this window's turn (lowest `order` first): open it at once. */
export function popupTurn(order = 5) {
  return new Promise((resolve) => {
    waiting.push({ order, resolve });
    if (pollTurn) return;
    let calm = 0;
    pollTurn = setInterval(() => {
      calm = screenBusy() ? 0 : calm + 1;
      if (calm < 4) return;   // the screen has been free for over a second
      calm = 0;
      waiting.sort((a, b) => a.order - b.order);
      waiting.shift().resolve();
      if (!waiting.length) { clearInterval(pollTurn); pollTurn = null; }
    }, 350);
  });
}

export function confirmDialog(title, text, { danger = true, label = 'Confirmer' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    modal({
      title,
      body: h('p', text),
      onClose: () => { if (!answered) resolve(false); },
      actions: [
        { label: 'Annuler' },
        { label, variant: danger ? 'btn-danger' : 'btn-primary', onClick: () => { answered = true; resolve(true); } },
      ],
    });
  });
}

// ---- 3D tilt for cards
export function enableTilt(root = document) {
  if (matchMedia('(pointer: coarse), (prefers-reduced-motion: reduce)').matches) return;
  for (const el of root.querySelectorAll('.tilt:not([data-tilt-on])')) {
    el.dataset.tiltOn = '1';
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.setProperty('--rx', (-y * 8).toFixed(2) + 'deg');
      el.style.setProperty('--ry', (x * 10).toFixed(2) + 'deg');
      el.style.setProperty('--mx', ((x + 0.5) * 100).toFixed(1) + '%');
      el.style.setProperty('--my', ((y + 0.5) * 100).toFixed(1) + '%');
    });
    el.addEventListener('pointerleave', () => {
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--ry', '0deg');
    });
  }
}

// ---- formatting
export const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
export const fmtTime = (d) => timeFmt.format(new Date(d));
export function fmtDay(d) {
  const date = new Date(d);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  if (date.toDateString() === today.toDateString()) return 'Aujourd\'hui';
  if (date.toDateString() === yesterday.toDateString()) return 'Hier';
  return dayFmt.format(date);
}
export function fmtRemaining(ms) {
  if (ms <= 0) return 'terminé';
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  if (hrs < 48) return `${hrs} h ${String(m % 60).padStart(2, '0')}`;
  return `${Math.floor(hrs / 24)} j ${hrs % 24} h`;
}
export const fmtSize = (n) => (n < 1024 * 1024 ? `${Math.round(n / 1024)} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);

/** Renders text with clickable http(s) links, safely. */
export function linkify(text) {
  const frag = document.createDocumentFragment();
  const re = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)]/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    frag.append(text.slice(last, m.index));
    frag.append(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}

export function busy(button, on) {
  button.disabled = on;
  button.classList.toggle('loading', on);
}

// ---- devices: computer (mouse), tablet (tap → action bar), phone (long press → sheet). Same breakpoints as the CSS
// (style.css « phone: long-press sheet », shell.css « message actions on tablets »).
const TOUCH = '(hover: none) and (pointer: coarse)';
export const isTouch = () => matchMedia(TOUCH).matches;
/** A touch screen at least 700 px wide and 500 px high: a phone turned sideways stays a phone. */
export const isTablet = () => matchMedia(`${TOUCH} and (min-width: 700px) and (min-height: 500px)`).matches;

// ---- copy to the clipboard (everything stays on this device)
/** Old way, for browsers without navigator.clipboard (page not served over HTTPS, old Safari…). */
function legacyCopy(text) {
  const prev = document.activeElement;
  // readonly: no keyboard pops up on a phone; 16 px: iOS does not zoom in.
  const ta = h('textarea', { readonly: true, 'aria-hidden': 'true', tabindex: '-1', style: {
    position: 'fixed', top: '0', left: '0', width: '1px', height: '1px', padding: '0', border: '0', opacity: '0', fontSize: '16px', pointerEvents: 'none',
  } });
  ta.value = text;
  document.body.append(ta);
  let ok = false;
  try {
    ta.focus?.({ preventScroll: true });
    ta.select?.();
    ta.setSelectionRange?.(0, text.length);
    ok = !!document.execCommand?.('copy');
  } catch { ok = false; }
  ta.remove();
  document.getSelection?.()?.removeAllRanges?.();
  if (prev && prev !== document.body) prev.focus?.({ preventScroll: true });
  return ok;
}

/** Copies a text (as shown on screen, i.e. already masked) and says so. Returns true when it worked. */
export async function copyText(text, done = 'Copié 📋') {
  const s = String(text ?? '');
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(s); ok = true; }
  } catch { /* refused (permission, page in the background…): the old way below */ }
  if (!ok) ok = legacyCopy(s);
  if (ok) toast(done, 'success', 2200);
  else toast('Copie impossible sur cet appareil 😕', 'error');
  return ok;
}

// ---- bottom sheet of a message (long press on a touch screen, « ⋯ » on a computer)
let sheetHooked = false;
/**
 * openSheet({ el, top, actions }): el = the message (highlighted while the sheet is open), top = optional node above the
 * list (e.g. quick reactions), actions = [{ icon, label, run, danger }].
 */
export function openSheet({ el = null, top = null, actions = [], label = 'Options du message' }) {
  // A sheet already open is replaced in place: it keeps its history entry (no history.back() that would close the new one).
  const replacing = !!document.querySelector('.sheet-backdrop:not(.closing)');
  // Opened from the keyboard (« ⋯ » of the message still focused): the focus goes into the sheet and comes back after.
  // A finger or a mouse click leaves nothing focused in the message: the focus is not moved (no keyboard popping up).
  const active = document.activeElement;
  const opener = active && el?.contains(active) ? active : null;
  closeSheet(true);
  if (!sheetHooked) {
    sheetHooked = true;
    // The phone's back button closes the sheet instead of leaving the app.
    window.addEventListener('popstate', () => closeSheet(true));
  }
  navigator.vibrate?.(12);
  el?.classList.add('held');
  const close = () => closeSheet();
  const sheet = h('div.msg-sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
    h('div.sheet-grip'),
    top,
    h('div.sheet-actions', actions.map((a) => h(`button.sheet-action${a.danger ? '.danger' : ''}`, {
      type: 'button', onclick: () => { close(); a.run(); },
    }, icon(a.icon), h('span', a.label)))),
    h('button.sheet-cancel', { type: 'button', onclick: close }, 'Annuler'));
  const backdrop = h('div.sheet-backdrop', { onclick: (e) => { if (e.target === backdrop) close(); } }, sheet);
  backdrop._back = opener && { el, opener, label: opener.getAttribute('aria-label') };
  backdrop._onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    // Tab goes round the sheet's buttons, not through the page hidden behind it.
    const btns = [...sheet.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (i === -1 || i === (e.shiftKey ? 0 : btns.length - 1)) { e.preventDefault(); btns[e.shiftKey ? btns.length - 1 : 0]?.focus(); }
  };
  document.addEventListener('keydown', backdrop._onKey);
  document.body.append(backdrop);
  requestAnimationFrame(() => {
    backdrop.classList.add('open');
    if (opener && !backdrop.classList.contains('closing')) sheet.querySelector('button')?.focus({ preventScroll: true });
  });
  if (!(replacing && history.state?.ccSheet)) history.pushState({ ccSheet: true }, '');
  return { close, sheet };
}
export function closeSheet(fromHistory = false) {
  document.querySelectorAll('.msg.held').forEach((m) => m.classList.remove('held'));
  const backdrop = document.querySelector('.sheet-backdrop:not(.closing)');
  if (!backdrop) return;
  backdrop.classList.add('closing');
  backdrop.classList.remove('open');
  document.removeEventListener('keydown', backdrop._onKey);
  // Keyboard: back to the button that opened the sheet (or the same button if the bar was rebuilt meanwhile).
  const back = backdrop._back;
  if (back && backdrop.contains(document.activeElement)) {
    const target = back.opener.isConnected ? back.opener
      : [...back.el.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === back.label);
    target?.focus({ preventScroll: true });
  }
  setTimeout(() => backdrop.remove(), 250);
  if (!fromHistory && history.state?.ccSheet) history.back();
}

// ---- action bar of a message on a tablet: shown on the tapped message only
/** Hides the open action bars (all of them, or all but `keep`). */
export function closeActions(keep = null) {
  document.querySelectorAll('.msg.show-actions').forEach((m) => { if (m !== keep) m.classList.remove('show-actions'); });
}
let outsideHooked = false;
/** Tapping anywhere outside the message whose bar is open closes the bar (installed once, on first use). */
function watchOutsideTaps() {
  if (outsideHooked) return;
  outsideHooked = true;
  document.addEventListener('pointerdown', (e) => {
    document.querySelectorAll('.msg.show-actions').forEach((m) => { if (!m.contains(e.target)) m.classList.remove('show-actions'); });
  }, true);
}
/** One bar open at a time: tapping a message opens its bar (or closes it if it was open). */
export function toggleActions(box, m) {
  watchOutsideTaps();
  box.querySelectorAll('.msg.show-actions').forEach((x) => { if (x !== m) x.classList.remove('show-actions'); });
  if (!m.classList.toggle('show-actions')) return;
  // The bar floats just above the message: for the topmost message on screen it would be cut off by the list's edge.
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  m.querySelector('.msg-actions')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
}

/** The bar beside a message: [{ icon, label, title, run }] → round icon buttons. */
export function msgActionBar(actions) {
  return h('div.msg-actions', actions.map((a) => h('button.icon-btn', {
    type: 'button', title: a.title || a.label, 'aria-label': a.title || a.label,
    onclick: (e) => {
      // A mouse click must not leave the bar stuck on screen (:focus-within).
      if (e.detail) e.currentTarget.blur();
      closeActions();
      a.run(e);
    },
  }, icon(a.icon))));
}

/**
 * Touch gestures on a list of messages whose elements carry `_actions` (private messages, delegates):
 *  - long press (≈ 0.45 s without moving) → sheet with the actions (phones and tablets)
 *  - tap (or a mouse click on a tablet) → shows / hides the action bar (tablets only; phones have no bar)
 * Computers use the bar shown on hover (CSS). Bind once on a container that is never replaced.
 */
export function bindMessagePress(box) {
  if (!box || box._pressBound) return;
  box._pressBound = true;
  let timer = null;
  let start = null;
  let el = null;
  let held = false;
  const cancelTimer = () => { clearTimeout(timer); timer = null; };
  // The list may be drawn again during the gesture (new message, « Vu »): act on the message as it is now.
  const live = (m) => (m.isConnected ? m : [...box.querySelectorAll('.msg')].find((x) => x.dataset.id && x.dataset.id === m.dataset.id) || null);
  box.addEventListener('pointerdown', (e) => {
    held = false;
    el = null;
    // Computers: hover bar (CSS). On a touch screen, a mouse or trackpad (iPad with a keyboard) clicks like a finger taps:
    // the bar never shows on hover there.
    if (!isTouch() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const m = e.target.closest('.msg');
    if (!m?._actions?.length || e.target.closest('a, button, video, input, textarea')) return;
    el = m;
    start = { x: e.clientX, y: e.clientY, t: Date.now() };
    timer = setTimeout(() => {
      timer = null;
      const now = live(m);
      if (!now?._actions?.length) return;
      held = true;
      openSheet({ el: now, actions: now._actions });
    }, 450);
  }, true);
  box.addEventListener('pointermove', (e) => {
    if (el && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) { cancelTimer(); el = null; }
  });
  const end = (e) => {
    cancelTimer();
    const m = el;
    el = null;
    // The "click" that may follow a long press comes right away: after that, nothing more to swallow.
    if (held) setTimeout(() => { held = false; }, 400);
    if (!m || !start) return;
    const tap = e.type === 'pointerup' && !held && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10;
    start = null;
    const now = tap && live(m);
    if (now && isTablet() && !e.target.closest('img, .media, label')) toggleActions(box, now);
  };
  ['pointerup', 'pointercancel'].forEach((t) => box.addEventListener(t, end));
  // The finger lifting after a long press must not also "click".
  box.addEventListener('click', (e) => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } }, true);
  // Android fires "contextmenu" on long press: keep our sheet instead of the browser menu (links keep theirs: « Copier le lien »).
  box.addEventListener('contextmenu', (e) => { if (isTouch() && e.target.closest('.msg') && !e.target.closest('a')) e.preventDefault(); });
  watchOutsideTaps();
}
