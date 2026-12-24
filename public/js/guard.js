// 🤖 The moderation bot's screens: one place where every form asks the bot before sending, and where received
// pictures are checked once they show up. Everything runs on this device (see modbot.js): no text and no picture is
// ever sent anywhere to be checked.
//
//   mustPass(value)        before sending any text (string, form fields, chat payload): pause, block, nudge, help card.
//   allowText(value)       same, but returns true / false instead of throwing.
//   mediaOk(file)          before sending a photo / GIF / video: { ok, blur } or null (refused, already explained).
//   shown(v, max)          a decrypted string, cut and with its vulgar words starred, for display.
//   reportChip(text, run)  a « Signaler » chip (and the help card for the reader) under a masked / worrying text.
//   shieldMedia(box, el)   checks a received picture once visible; blurs it with « Voir · Signaler » if needed.
import {
  analyzeAll, maskBad, maskName, cooldownMessage, recordStrike, strikeCategory, checkMedia, checkImageElement, needsReport,
  collectTexts,
} from './modbot.js';
import { h, modal, toast, toastError, confirmDialog } from './ui.js';
import { memberName, memberRawName, emit } from './state.js';

/** An error the callers' toastError ignores: the bot already explained why nothing was sent. */
export const quietError = (message = 'Envoi annulé') => Object.assign(new Error(message), { quiet: true });

// The sender's own last chat messages (in memory only), so a copy-pasted flood is noticed. Filled once a message is
// really sent (rememberSent), so a failed send retried with the same text is not taken for a repeat; forms (profile,
// homework…) don't use it: re-saving an unchanged bio is not a flood.
const recent = [];
/** Call after a chat message was really sent (see allowText `repeat`). */
export function rememberSent(value) {
  const texts = collectTexts(value);
  if (!texts.length) return;
  recent.push(texts.join(' ').slice(0, 2000));
  if (recent.length > 5) recent.shift();
}

/** Private card with the help numbers. `who` = 'author' (the one who wrote) or 'reader'. */
export function showHelp(help, who = 'author') {
  if (!help) return;
  modal({
    title: help.title,
    body: h('div.mod-help',
      h('p', who === 'reader' ? help.reader : help.author),
      h('ul.mod-help-list', help.contacts.map((c) => h('li',
        h('a.btn.btn-ghost.btn-sm', { href: `${c.sms ? 'sms' : 'tel'}:${c.tel}` }, `${c.sms ? '✉️' : '📞'} ${c.number}`),
        h('span', h('b', c.name), h('small', c.desc))))),
      h('p.hint', '🔒 Cette carte s\'affiche seulement chez toi. Personne n\'est prévenu.')),
    actions: [{ label: 'Fermer', variant: 'btn-primary' }],
  });
}

/**
 * Asks the bot before sending. Returns true when the text may go.
 * mode 'send' (default): pause after repeated blocks, block insults / slurs / crude / threats (named in the toast),
 *   nudge before vulgar words and personal data, help card for distress (never blocked).
 * mode 'report': a message to the delegates (a victim may quote what hurt them): never blocked, help card only.
 * label: the field the text comes from (« Bio », « Statut »…), put in front of the bot's message.
 * repeat: true for chat messages only: the same text as one of my last messages asks « L'envoyer quand même ? ».
 */
export async function allowText(value, { mode = 'send', label = '', repeat = false } = {}) {
  const texts = collectTexts(value);
  if (!texts.length) return true;
  if (mode !== 'report') {
    const wait = cooldownMessage();
    if (wait) { toast(wait, 'error', 6000); return false; }
  }
  const r = analyzeAll(texts, repeat ? { recent } : {});
  if (label && r.message) r.message = `${label} · ${r.message}`;
  // Someone writing to the delegates is usually the one who got hurt: the reader's words fit (distress: the author's).
  if (mode === 'report') { if (r.help) showHelp(r.help, r.help.kind === 'selfharm' ? 'author' : 'reader'); return true; }
  if (r.block) {
    toast(r.message, 'error', 8000);
    if (!r.help) emit('mascot:block', { text: texts.map(maskBad).join(' ') });   // no joke when someone may be in distress
    const s = recordStrike(strikeCategory(r));
    if (s.message) setTimeout(() => toast(s.message, 'error', 8000), 600);
    if (r.help) showHelp(r.help, 'author');
    return false;
  }
  if (r.help) showHelp(r.help, 'author');
  if (r.action === 'confirm' && !(await confirmDialog('🤖 Avant d\'envoyer', r.message, { danger: false, label: 'Envoyer quand même' }))) return false;
  return true;
}
/** allowText that throws a quiet error (inside try / modal actions: the form stays open, nothing is sent). */
export async function mustPass(value, opts) {
  if (!(await allowText(value, opts))) throw quietError();
}

/**
 * Checks a photo / GIF / video before it is sent. Returns { ok: true, blur } or null when refused (the reason has been
 * shown; « Réessayer » when the check itself couldn't run).
 */
export async function mediaOk(file) {
  for (;;) {
    const r = await checkMedia(file);
    if (r.ok) return { ok: true, blur: !!r.blur };
    if (!r.retry) { emit('mascot:block', { text: '🖼️ image' }); toast(`🤖 ${file?.type?.startsWith('video/') ? 'Vidéo' : 'Image'} refusée par la modération automatique (${r.reason}).`, 'error', 7000); return null; }
    const again = await confirmDialog('🤖 Vérification impossible',
      `L'image n'a pas pu être vérifiée (${r.reason}). Sans vérification, elle ne part pas. Vérifie ta connexion puis réessaie.`,
      { danger: false, label: 'Réessayer' });
    if (!again) return null;
  }
}
/** mediaOk that throws a quiet error when the file is refused. */
export async function mustPassMedia(file) {
  const r = await mediaOk(file);
  if (!r) throw quietError('Image refusée');
  return r;
}

/** A decrypted string (anything else → ''), cut to `max` characters, vulgar words starred. */
export const shown = (v, max) => (typeof v === 'string' ? maskBad(v.slice(0, max)) : '');
/** A name (member, class, pseudo) with its vulgar words starred. */
export const shownName = (v) => maskName(v);

/**
 * Under a text shown to the reader: a « Signaler » chip when words were masked or the text comes with a help card
 * (threat, request for photos, distress…). `report` = what « Signaler » does. Returns null when nothing is needed.
 */
export function reportChip(text, report) {
  const need = needsReport(text);
  if (!need) return null;
  return h('div.mod-chip',
    h('span', need.help ? `🤖 ${need.help.title}` : '🤖 Mots masqués'),
    need.help ? h('button.link-btn', { type: 'button', onclick: (e) => { e.stopPropagation(); showHelp(need.help, 'reader'); } }, 'Aide') : null,
    report ? h('button.link-btn', { type: 'button', onclick: (e) => { e.stopPropagation(); report(); } }, 'Signaler') : null);
}

/**
 * « Signaler » for items that aren't chat messages (board, org, questions, profiles…): after a confirmation, the
 * text goes to MY encrypted conversation with the delegates. Pictures are never copied, only described.
 */
export async function reportToDelegatesAbout(where, authorId, text) {
  // Evidence keeps the name and the text as typed: the delegates' inbox masks them and « Voir le texte masqué » opens them.
  const who = authorId ? memberRawName(authorId) : 'anonyme';
  if (!(await confirmDialog('Signaler aux délégués ?', `Le contenu (${where}, de ${authorId ? memberName(authorId) : 'anonyme'}) sera envoyé dans ta conversation privée et chiffrée avec les délégués. La personne n'est pas prévenue.`, { danger: false, label: 'Signaler' }))) return;
  try {
    const { reportToDelegates } = await import('./dm.js');
    await reportToDelegates(`🛡️ Signalement · ${where} · de ${who}\n« ${String(text || '').slice(0, 1500)} »`);
    toast('Signalement envoyé aux délégués 🛡️ Si tu es en danger, appelle le 3018 ou parles-en à un adulte.', 'success', 7000);
  } catch (err) { toastError(err); }
}

// ------------------------------------------------------------ received pictures
let observer = null;
function whenVisible(el, run) {
  if (typeof IntersectionObserver === 'undefined') { run(); return; }
  observer ||= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      observer.unobserve(e.target);
      e.target._modCheck?.();
      delete e.target._modCheck;
    }
  }, { rootMargin: '200px' });
  el._modCheck = run;
  observer.observe(el);
}

function cover(box, media, report) {
  if (box.classList.contains('mod-flag') || box.classList.contains('mod-seen')) return;
  if (media.tagName === 'VIDEO') { try { media.pause(); } catch { /* rien */ } }
  box.classList.remove('blurred');   // the bot's veil replaces the sender's « tap to see »
  box.classList.add('mod-flag');
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  // Small pictures (stickers, gallery tiles): the buttons only, so « Voir » and « Signaler » stay reachable.
  const compact = box.clientWidth > 0 && box.clientWidth < 200;
  const veil = h(`div.mod-cover${compact ? '.compact' : ''}`, { onclick: stop },
    h('b', '🤖 Image masquée'),
    h('small', 'La modération automatique pense que cette image peut choquer.'),
    h('div.btn-row',
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: (e) => { stop(e); box.classList.remove('mod-flag'); box.classList.add('mod-seen'); veil.remove(); } }, 'Voir'),
      report ? h('button.btn.btn-danger.btn-sm', { type: 'button', onclick: (e) => { stop(e); report(); } }, 'Signaler') : null));
  box.append(veil);
}

/**
 * Checks a RECEIVED picture (img / video) once it is visible on screen, with the verdict cached by `key` (file id).
 * 'block' or 'blur' → the picture is blurred under « 🤖 Image masquée · Voir · Signaler ». The picture is shown
 * meanwhile: nothing waits for the check, and nothing is hidden if the check can't run (school network…).
 * @param {HTMLElement} box the element that holds the picture (gets the veil)
 * @param {HTMLImageElement|HTMLVideoElement} media
 */
export function shieldMedia(box, media, { key, report } = {}) {
  if (!box || !media) return;
  const run = async () => {
    const r = await checkImageElement(media, { key });
    if (r.verdict === 'block' || r.verdict === 'blur') cover(box, media, report);
  };
  if (media.tagName === 'VIDEO') {
    let done = false;
    const once = () => { if (!done) { done = true; whenVisible(box, run); } };
    media.addEventListener('loadeddata', once, { once: true });
    media.addEventListener('playing', once, { once: true });
    return;
  }
  if (media.complete && media.naturalWidth) whenVisible(box, run);
  else media.addEventListener('load', () => whenVisible(box, run), { once: true });
}
/** An <img> of a decrypted photo (journal, lost & found…) inside a box that the bot can veil. */
export function shieldedImg(props, { key, report } = {}) {
  const img = h('img', props);
  const box = h('div.mod-media', img);
  shieldMedia(box, img, { key, report });
  return box;
}
