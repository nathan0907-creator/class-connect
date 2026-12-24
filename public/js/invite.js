// Invitation links (…/#rejoindre=ABCD-EFGH) and QR codes. The code travels in the URL fragment,
// which browsers never send to the server.
import { friendly } from './fb.js';
import { h, icon, modal, copyText } from './ui.js';

const KEY = 'cc-pending-invite';
const KEEP = 48 * 3600e3;   // an invitation waits two days for its owner to sign in
export const CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const LINK_RE = /rejoindre=/i;

const siteUrl = () => location.origin + location.pathname.replace(/[^/]*$/, '');
export const inviteLink = (code) => `${siteUrl()}#rejoindre=${encodeURIComponent(code)}`;

/** What was typed or pasted (a code, an invitation link, a whole message) → the code, "ABCD-EFGH", or its beginning. */
export function readCode(text) {
  const v = String(text ?? '').toUpperCase();
  const m = v.match(/REJOINDRE=([A-Z0-9]{4}-?[A-Z0-9]{4})(?![A-Z0-9])/)   // a link
    || v.match(/\b([A-Z0-9]{4}[-–—][A-Z0-9]{4})\b/)                       // a code inside a sentence
    || v.match(/\b((?=[A-Z]*\d)[A-Z0-9]{8})\b/);                         // the same without its dash
  const raw = (m ? m[1] : v).replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

export const isInviteHash = () => LINK_RE.test(location.hash);
/**
 * Reads an invitation from the address bar (once) and keeps it for after the sign-in: on the device, not in the tab, so
 * it survives a closed tab or the installation of the app. Returns { found, code }: code is null when the link is cut.
 */
export function captureInvite() {
  if (!isInviteHash()) return { found: false, code: null };
  let hash = location.hash;
  try { hash = decodeURIComponent(hash); } catch { /* cut link: read as it is */ }
  history.replaceState(null, '', location.pathname + location.search);
  const code = hash.match(/rejoindre=([a-z0-9]{4}-?[a-z0-9]{4})(?![a-z0-9])/i) ? readCode(hash) : null;
  if (code) saveInvite(code);
  return { found: true, code };
}
let memory = null;   // private mode without storage: kept for this visit
function saveInvite(code) {
  memory = { code, at: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* memory only */ }
}
/** The invitation waiting to be sent, if it is less than two days old. */
export function pendingInvite() {
  let saved = memory;
  try { saved = JSON.parse(localStorage.getItem(KEY)) || memory; } catch { /* memory only */ }
  const age = Date.now() - saved?.at;
  if (CODE_RE.test(saved?.code) && age >= 0 && age < KEEP) return saved.code;
  if (saved) clearInvite();   // too old: nothing stays on the device
  return null;
}
/** True when the link was opened during this visit: a kept one may be somebody else's (shared computer), it is only filled in. */
export const invitedNow = () => !!memory;
export function clearInvite() {
  memory = null;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** The code doesn't exist (any more): the only case where it is « wrong » (see joinFailure). */
export const unknownCode = () => Object.assign(new Error('Code d\'invitation inconnu ou expiré : demande un nouveau lien à ton délégué.'), { unknownCode: true });
/**
 * Why a join request failed: { wrong, message }. Only an unknown or expired code is « wrong »; with no network, a full
 * quota or a refusal, the code may be right: it is kept and can be sent again.
 */
export function joinFailure(err, code = '') {
  if (err?.unknownCode) {
    return { wrong: true, message: err.message + (/[IO01]/.test(code) ? ' Le code ne contient jamais I, O, 0 ni 1 : vérifie ces caractères.' : '') };
  }
  const why = {
    unavailable: 'Pas de réseau pour l\'instant.',
    'deadline-exceeded': 'Le réseau est trop lent.',
    'resource-exhausted': 'Class Connect est très demandé aujourd\'hui : réessaie un peu plus tard.',
    'permission-denied': 'Ta demande n\'a pas pu partir. Si ça continue, demande un nouveau lien à ton délégué.',
  }[err?.code] || `${friendly(err)}.`;
  return { wrong: false, message: `${why} Ton code est gardé : touche «\u00a0Réessayer\u00a0».` };
}

const copy = (text, what) => copyText(text, `${what} copié 📋`);
/** The phone's share sheet, or a copy when there is none (or when it fails; closing it is not a failure). */
async function shareText({ text, url }, what) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Class Connect', text, url }); return; } catch (err) { if (err?.name === 'AbortError') return; }
  }
  await copy(`${text} ${url}`, what);
}

/** Message a waiting pupil sends to the delegate (admission needs a delegate's app to be open). */
export const nudgeText = (className, pseudo) => `J'ai demandé à rejoindre ${className ? `« ${className} »` : 'la classe'} sur Class Connect (pseudo : ${pseudo}). Ouvre l'appli pour m'accepter 🙂`;
export const nudgeDelegate = (className, pseudo) => shareText({ text: nudgeText(className, pseudo), url: siteUrl() }, 'Message');

export function shareInvite(code, className, role) {
  const url = inviteLink(code);
  const text = role === 'teacher'
    ? `Rejoignez la classe « ${className} » sur Class Connect en tant que professeur (code : ${code}) :`
    : `Rejoins la classe « ${className} » sur Class Connect (code : ${code}) :`;
  return shareText({ text, url }, 'Message');
}

/** Modal with the code in big letters, a QR code to project in class, the link and share/copy buttons. */
export async function showInvite(code, className, role, { created = false } = {}) {
  const url = inviteLink(code);
  const canvas = h('canvas.qr-canvas', { width: 280, height: 280, role: 'img', 'aria-label': `QR code d'invitation pour ${className}` });
  const body = h('div.invite-modal',
    h('p.muted', role === 'teacher'
      ? 'Lien réservé aux professeurs : ne le partage pas avec les élèves.'
      : created ? 'Il ne manque plus que tes camarades ! Donne ce code, montre le QR code ou partage le lien.'
        : 'Donne ce code, montre le QR code ou partage le lien : tes camarades arrivent directement dans la classe.'),
    h(`div.invite-code${role === 'teacher' ? '.teacher' : ''}`, { 'aria-label': `Code d'invitation : ${code}` }, code),
    h('div.qr-wrap', canvas),
    h('div.invite-link', h('code', url)),
    h('div.btn-row',
      h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: () => shareInvite(code, className, role) }, icon('send'), h('span', navigator.share ? 'Partager' : 'Copier le message')),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => copy(code, 'Code') }, 'Copier le code'),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => copy(url, 'Lien') }, 'Copier le lien'),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => {
        const a = h('a', { href: canvas.toDataURL('image/png'), download: `invitation-${className.replace(/\W+/g, '-')}${role === 'teacher' ? '-profs' : ''}.png` });
        document.body.append(a); a.click(); a.remove();
      } }, 'Télécharger le QR')));
  modal({ title: role === 'teacher' ? 'Invitation professeurs' : created ? '🎉 Ta classe est prête' : `Invitation — ${className}`, body });

  try {
    // Address, exact version and integrity hash: import map of index.html.
    const { default: qrcode } = await import('qrcode-generator');
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    const margin = 2;
    const cell = Math.floor(canvas.width / (n + margin * 2));
    const size = cell * (n + margin * 2);
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = role === 'teacher' ? '#4a2c00' : '#1b0f4d';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
    }
  } catch {
    canvas.replaceWith(h('p.muted.small', 'QR code indisponible (hors ligne ?) : utilise le code ou le lien.'));
  }
}
