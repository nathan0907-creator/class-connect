// One-off message to everyone after they log in (« Nouveautés », « problème résolu »…), set in status.json → "notice":
//   { id, title, message }                       a short text
//   { id, title, message, items: [{ icon, title, text }] }   a patch note: one line per change
// Shown once per device and per notice id; never on top of another window.
import { on, state } from './state.js';
import { h, modal, popupTurn } from './ui.js';
import { welcomeVideoDone } from './welcome-video.js';

const SEEN = 'cc-notice-seen';
let shown = false;
const cut = (v, n) => String(v ?? '').slice(0, n);

/** Only well-formed lines, with sane lengths (nothing from status.json is ever read as HTML). */
export const noticeItems = (n) => (Array.isArray(n?.items) ? n.items : []).slice(0, 12)
  .filter((i) => i && typeof i.title === 'string' && i.title)
  .map((i) => ({ icon: cut(i.icon, 8), title: cut(i.title, 80), text: cut(i.text, 320) }));

/** Account created less than a day ago. */
export const isNewcomer = (me, now = Date.now()) => !!me && now - (me.created_at || 0) < 864e5;

async function check() {
  if (shown) return;
  let st = null;
  try { st = await (await fetch(`status.json?t=${Date.now()}`, { cache: 'no-store' })).json(); } catch { return; }
  const n = st?.notice;
  const items = noticeItems(n);
  if (!n?.id || !(n.message || items.length)) return;
  try { if (localStorage.getItem(SEEN) === String(n.id)) return; } catch { /* private mode: shown each visit */ }
  if (shown) return;
  // A brand new account has never seen the old version: « what changes » means nothing to its owner.
  if (isNewcomer(state.me)) { try { localStorage.setItem(SEEN, String(n.id)); } catch { /* ignore */ } return; }
  shown = true;
  await welcomeVideoDone();
  await popupTurn(1);
  if (!state.me) { shown = false; return; }   // logged out meanwhile: at the next login
  modal({
    title: cut(n.title || 'Information', 80),
    wide: items.length > 0,
    body: h('div.slot-form',
      n.message ? cut(n.message, 600).split('\n').map((p) => h('p', p)) : null,
      items.length ? h('ul.news', items.map((i) => h('li',
        h('span.news-icon', { 'aria-hidden': 'true' }, i.icon), h('div', h('b', i.title), h('p', i.text))))) : null),
    actions: [{ label: 'Compris 👍', variant: 'btn-primary' }],
    onClose: () => { try { localStorage.setItem(SEEN, String(n.id)); } catch { /* ignore */ } },
  });
}

export function initNotice() {
  on('app-ready', () => { setTimeout(check, 1200); });
}
