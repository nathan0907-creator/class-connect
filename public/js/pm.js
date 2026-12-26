// 💬 Messages privés entre élèves + 📞 appels. One conversation per pair of students, encrypted with a key only the two
// of them can derive (ECDH of their identity keys): delegates, teachers and the server can't read it. Each one can block
// the other, and report a problem to the delegates (quoting messages only if they choose to).
import {
  onSnapshot, query, where, orderBy, limitToLast, setDoc, updateDoc, addDoc, serverTimestamp, arrayUnion, arrayRemove,
} from 'firebase/firestore';
import { sub, plain } from './fb.js';
import { state, on, emit, isTeacher, memberName, onTrial, mustBeValidated } from './state.js';
import { peerKey, encryptJSON, decryptJSON } from './crypto.js';
import { keyTrusted, keyChanged } from './pins.js';
import { notify } from './notify.js';
import {
  $, $$, h, icon, avatar, toast, toastError, fmtTime, fmtDay, linkify, modal, copyText, msgActionBar, bindMessagePress,
} from './ui.js';
import { maskBad } from './modbot.js';
import { allowText, reportChip } from './guard.js';
import { reportToDelegates, updateBadge } from './dm.js';
import { startCall, inCall, dnd, setDnd, groupCall } from './call.js';

let root;
let pairs = new Map();          // pid -> pair doc
let current = null;             // open conversation: the other student's id
let unsubList = null;
let unsubMsgs = null;
let firstList = true;
let lastRows = [];              // decrypted messages of the open conversation (for reports)
let search = '';
const keys = new Map();         // `${pid}|${public key}` -> AES key

export const pairId = (otherId) => [state.me.id, otherId].sort().join('_');
const pairRef = (otherId) => sub(state.cls.id, 'pairs', pairId(otherId));
const pmCol = (otherId) => sub(state.cls.id, 'pairs', pairId(otherId), 'pm');
const otherOf = (p) => p.members.find((x) => x !== state.me.id);
const aad = (pid, uid) => `pm|${state.cls.id}|${pid}|${uid}`;
const seenKey = (pid) => `cc-pm-seen-${state.cls?.id}-${pid}`;
const getSeen = (pid) => { try { return Number(localStorage.getItem(seenKey(pid)) || 0); } catch { return 0; } };
const setSeen = (pid, t) => { try { localStorage.setItem(seenKey(pid), String(t)); } catch { /* ignore */ } };
const online = (id) => !!state.online?.has(id);
export const isOnline = online;
const draftKey = (otherId) => `cc-pm-draft-${state.cls?.id}-${pairId(otherId)}`;
const canPM = () => !!state.me && !isTeacher() && state.me.status === 'active' && !onTrial();
const classmates = () => [...state.members.values()]
  .filter((m) => m.status === 'active' && m.role !== 'teacher' && m.id !== state.me.id && !m.probation)
  .sort((a, b) => a.display_name.localeCompare(b.display_name, 'fr'));

/** The key shared with that classmate (also used to encrypt the set-up of calls). */
export async function pairKeyFor(otherId) {
  const m = state.members.get(otherId);
  if (!m?.public_key) throw new Error(`${memberName(otherId)} n'a pas encore activé son compte chiffré`);
  if (!(await keyTrusted(m))) throw new Error(`Le numéro de sécurité de ${memberName(otherId)} a changé : vérifie-le avant de continuer (Classe → Membres → « Empreinte »).`);
  const id = `${pairId(otherId)}|${m.public_key}`;
  if (!keys.has(id)) keys.set(id, await peerKey(state.privateKey, m.public_key, `pm|${state.cls.id}|${pairId(otherId)}`));
  return keys.get(id);
}
const blockedState = (otherId) => {
  const b = pairs.get(pairId(otherId))?.blocked || [];
  return b.includes(state.me.id) ? 'me' : b.length ? 'them' : null;
};
/** Either one blocked the other (no messages, no calls). */
export const blockedWith = (otherId) => !!blockedState(otherId);
export const classmateList = () => classmates();

/** Said about a classmate a delegate hasn't validated yet: no private message or call with them. */
export const notYet = (id) => (state.members.get(id)?.probation ? `${memberName(id)} doit d'abord être validé·e par un délégué.` : '');
/** Creates the conversation if needed (calls need it too). Throws when it is blocked. */
export async function ensurePair(otherId) {
  mustBeValidated();
  if (notYet(otherId)) throw new Error(notYet(otherId));
  const p = pairs.get(pairId(otherId));
  if (p) {
    if (p.blocked?.length) throw new Error('Cette conversation est bloquée');
    return p;
  }
  await setDoc(pairRef(otherId), {
    members: [state.me.id, otherId].sort(), last_at: serverTimestamp(), last_by: state.me.id, updated_at: serverTimestamp(), blocked: [],
  });
  const row = { id: pairId(otherId), members: [state.me.id, otherId].sort(), last_at: Date.now(), last_by: state.me.id, blocked: [] };
  pairs.set(row.id, row);
  return row;
}

async function post(otherId, payload) {
  const key = await pairKeyFor(otherId);
  await ensurePair(otherId);
  const enc = await encryptJSON(key, { v: 1, ...payload }, aad(pairId(otherId), state.me.id));
  await addDoc(pmCol(otherId), { user_id: state.me.id, iv: enc.iv, ciphertext: enc.ciphertext, created_at: serverTimestamp() });
  await updateDoc(pairRef(otherId), { last_at: serverTimestamp(), last_by: state.me.id, updated_at: serverTimestamp() });
}
/** Written by the caller when a call ends, so it shows in the conversation (« Appel vidéo · 3 min »). */
export const logCall = (otherId, info) => post(otherId, { call: info }).catch(() => {});

// ------------------------------------------------------------ lifecycle
export function initPM() {
  root = $('#panel-dm');
  $$('[data-dm-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.dmTab)));
  root.querySelector('.pm-search').addEventListener('input', (e) => { search = e.target.value.trim().toLowerCase(); renderList(); });
  on('panel', (name) => { if (name === 'dm') { renderList(); markSeen(); } });
  on('members', () => { renderList(); renderHead(); });
  on('profiles', renderList);
  on('pins', () => { renderHead(); if (current && isOpen() && lastRows.length && !lastRows.some((r) => r.text != null)) open(current); });
  on('presence', () => { renderList(); renderHead(); });
  document.addEventListener('visibilitychange', markSeen);
  // 📵 Ne pas déranger (this device): incoming calls are declined at once.
  const hero = root.querySelector('.pm-hero');
  const dndBtn = h('button.pm-dnd', { type: 'button', role: 'switch', onclick: () => { setDnd(!dnd()); paintDnd(); toast(dnd() ? '📵 Ne pas déranger : les appels seront refusés' : '🔔 Tu peux de nouveau recevoir des appels'); } });
  const paintDnd = () => { dndBtn.setAttribute('aria-checked', String(dnd())); dndBtn.replaceChildren(dnd() ? '📵 Ne pas déranger' : '🔔 Appels activés'); hero.classList.toggle('dnd', dnd()); };
  paintDnd();
  const groupBtn = h('button.pm-group', { type: 'button', onclick: () => groupCall() }, icon('users'), h('span', 'Appel de groupe'));
  hero.append(groupBtn, dndBtn);
  bindComposer();
  // Long press (phone, tablet) → « Copier »; tap (tablet) → action bar. The container is never replaced.
  bindMessagePress(root.querySelector('.pm-messages'));
}

function showTab(tab) {
  if (!canPM()) tab = 'staff';
  $$('[data-dm-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.dmTab === tab)));
  $$('[data-dm-pane]').forEach((p) => { p.hidden = p.dataset.dmPane !== tab; });
  try { localStorage.setItem('cc-dm-tab', tab); } catch { /* ignore */ }
}

export function startPM() {
  stopPM();
  document.body.classList.toggle('can-pm', canPM());
  let tab = 'pm';
  try { tab = localStorage.getItem('cc-dm-tab') || 'pm'; } catch { /* ignore */ }
  showTab(tab);
  if (!canPM()) return;
  firstList = true;
  unsubList = onSnapshot(query(sub(state.cls.id, 'pairs'), where('members', 'array-contains', state.me.id)), (snap) => {
    const before = new Map(pairs);
    pairs = new Map(snap.docs.map((d) => {
      const p = plain(d);
      // « seen » is a map of timestamps: plain() only converts top-level ones.
      p.seen = Object.fromEntries(Object.entries(d.get('seen', { serverTimestamps: 'estimate' }) || {}).map(([k, v]) => [k, typeof v === 'number' ? v : v?.toMillis?.() || 0]));
      return [d.id, p];
    }));
    for (const p of pairs.values()) {
      const prev = before.get(p.id);
      const other = otherOf(p);
      if (!firstList && p.last_by !== state.me.id && (!prev || prev.last_at !== p.last_at) && !(isOpen() && current === other)) {
        notify(`💬 ${memberName(other)}`, 'Nouveau message privé chiffré', `cc-pm-${p.id}`);
        toast(`💬 Nouveau message de ${memberName(other)}`);
      }
    }
    if (!snap.metadata.fromCache) firstList = false;
    renderList();
    renderHead();
    if (current && lastRows.length) renderMessages(lastRows);
    markSeen();
    updateBadge();
  }, toastError);
  renderList();
}
export function stopPM() {
  unsubList?.(); unsubList = null;
  unsubMsgs?.(); unsubMsgs = null;
  pairs = new Map(); keys.clear(); current = null; lastRows = [];
  root?.querySelector('.pm-layout')?.classList.remove('open');
}

const isOpen = () => root?.classList.contains('active') && !document.hidden && !root.querySelector('.pm-layout').hidden;
let seenWriting = false;
function markSeen() {
  const p = current && pairs.get(pairId(current));
  if (p && isOpen()) {
    setSeen(p.id, p.last_at || Date.now());
    if (p.last_by !== state.me.id && !p.blocked?.length && (p.seen?.[state.me.id] || 0) < (p.last_at || 0) && !seenWriting) {
      seenWriting = true;
      updateDoc(pairRef(current), { [`seen.${state.me.id}`]: serverTimestamp(), updated_at: serverTimestamp() })
        .catch(() => {}).finally(() => { seenWriting = false; });
    }
  }
  updateBadge();
  renderTabBadges();
}
const unread = (p) => p.last_by !== state.me.id && (p.last_at || 0) > getSeen(p.id);
export const pmUnread = () => (state.cls && canPM() ? [...pairs.values()].filter(unread).length : 0);
function renderTabBadges() {
  $$('[data-badge="pm"]').forEach((b) => { b.textContent = pmUnread() || ''; });
}

// ------------------------------------------------------------ list of classmates
function callButtons(m, big = false) {
  const disabled = !m.public_key;
  const btn = (video) => h(`button.${big ? 'call-cta' : 'pm-call'}${video ? '.video' : ''}`, {
    type: 'button', disabled, title: disabled ? 'Compte pas encore activé' : `${video ? 'Appel vidéo' : 'Appel audio'} avec ${m.display_name}`,
    'aria-label': `${video ? 'Appel vidéo' : 'Appeler'} ${m.display_name}`,
    onclick: (e) => { e.stopPropagation(); call(m.id, video); },
  }, icon(video ? 'video' : 'phone'), big ? h('span', video ? 'Vidéo' : 'Appeler') : null);
  return [btn(false), btn(true)];
}

function call(otherId, video) {
  if (blockedState(otherId)) return toast('Cette conversation est bloquée', 'error');
  if (inCall()) return toast('Tu es déjà en appel');
  startCall([otherId], video);
}

function renderList() {
  if (!root || !state.cls) return;
  renderTabBadges();
  const list = root.querySelector('.pm-list');
  if (!canPM()) { list.replaceChildren(); return; }
  const match = (m) => !search || m.display_name.toLowerCase().includes(search) || (m.username || '').includes(search);
  const conv = [...pairs.values()].filter((p) => state.members.get(otherOf(p))?.status === 'active')
    .sort((a, b) => (b.last_at || 0) - (a.last_at || 0));
  const withConv = new Set(conv.map(otherOf));
  const row = (m, p) => {
    const blocked = p && blockedState(m.id);
    return h(`div.pm-item${m.id === current ? '.active' : ''}${p && unread(p) ? '.unread' : ''}`,
      h('button.pm-open', { type: 'button', onclick: () => open(m.id) },
        h('span.pm-av', avatar(m, 40), online(m.id) ? h('i.pm-online', { title: 'En ligne' }) : null),
        h('span.dm-item-body', h('b', m.display_name),
          h('small', blocked ? '⛔ Bloqué' : p?.last_at ? `${fmtDay(p.last_at)} · ${fmtTime(p.last_at)}` : online(m.id) ? '🟢 En ligne' : `@${m.username}`)),
        p && unread(p) ? h('i.dm-dot', { 'aria-label': 'non lu' }) : null),
      blocked ? null : h('span.pm-calls', callButtons(m)));
  };
  const convRows = conv.map((p) => state.members.get(otherOf(p))).filter((m) => m && match(m)).map((m) => row(m, pairs.get(pairId(m.id))));
  const others = classmates().filter((m) => !withConv.has(m.id) && match(m))
    .sort((a, b) => Number(online(b.id)) - Number(online(a.id))).map((m) => row(m, null));
  list.replaceChildren(...[
    convRows.length ? h('p.pm-section', 'Conversations') : null,
    ...convRows,
    others.length ? h('p.pm-section', 'Toute la classe') : null,
    ...others,
    !convRows.length && !others.length ? h('p.muted.small', search ? 'Personne ne correspond.' : 'Personne d\'autre dans la classe pour l\'instant.') : null,
  ].filter(Boolean));
}

// ------------------------------------------------------------ one conversation
function open(otherId) {
  current = otherId;
  lastRows = [];
  unsubMsgs?.();
  root.querySelector('.pm-layout').classList.add('open');
  root.querySelector('.pm-messages').replaceChildren();
  const input = root.querySelector('.pm-composer textarea');
  try { input.value = localStorage.getItem(draftKey(otherId)) || ''; } catch { input.value = ''; }
  const pid = pairId(otherId);
  unsubMsgs = onSnapshot(query(pmCol(otherId), orderBy('created_at'), limitToLast(200)), async (snap) => {
    let key = null;
    try { key = await pairKeyFor(otherId); } catch { /* no key yet */ }
    const rows = await Promise.all(snap.docs.map(async (d) => {
      const r = plain(d);
      let body = null;
      if (key) {
        try { body = await decryptJSON(key, r.iv, r.ciphertext, aad(pid, r.user_id)); } catch { /* unreadable */ }
      }
      return { ...r, text: typeof body?.text === 'string' ? body.text.slice(0, 20000) : null, call: body?.call || null };
    }));
    if (current !== otherId) return;
    lastRows = rows;
    renderMessages(rows);
    markSeen();
  }, toastError);
  renderList();
  renderHead();
  markSeen();
  root.querySelector('.pm-composer textarea').focus({ preventScroll: true });
}

function renderHead() {
  if (!root) return;
  const head = root.querySelector('.pm-head');
  const composer = root.querySelector('.pm-composer');
  const m = current && state.members.get(current);
  if (!m) {
    head.replaceChildren();
    composer.hidden = true;
    root.querySelector('.pm-messages').replaceChildren(h('div.dm-empty.pm-welcome', h('span', '💬'),
      h('b', 'Discute en privé avec ta classe'),
      h('p', 'Choisis un camarade à gauche pour lui écrire, ou appuie sur 📞 / 🎥 pour l\'appeler directement.'),
      h('p.small', '🔒 Seuls vous deux pouvez lire ou entendre la conversation. En cas de problème : ⋯ → Signaler.')));
    return;
  }
  const blocked = blockedState(m.id);
  composer.hidden = !!blocked;
  head.replaceChildren(
    h('button.icon-btn.pm-back', { type: 'button', 'aria-label': 'Retour à la liste', onclick: close }, '←'),
    h('span.pm-av', avatar(m, 42), online(m.id) ? h('i.pm-online') : null),
    h('div.pm-who', h('b', m.display_name), h('small.muted', blocked ? '⛔ Conversation bloquée' : online(m.id) ? '🟢 En ligne · 🔒 chiffré, vous deux seulement' : '🔒 Chiffré de bout en bout · vous deux seulement')),
    blocked ? null : h('div.pm-head-calls', callButtons(m, true)),
    h('button.icon-btn.pm-more', { type: 'button', 'aria-label': 'Plus d\'options', title: 'Bloquer, signaler…', onclick: () => options(m) }, '⋯'),
  );
  const banner = root.querySelector('.pm-blocked');
  banner?.remove();
  if (blocked) {
    head.after(h('div.pm-blocked', blocked === 'me'
      ? [h('span', `Tu as bloqué ${m.display_name} : ni messages ni appels.`), h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => setBlock(m, false) }, 'Débloquer')]
      : h('span', 'Cette conversation n\'est plus disponible.')));
  } else if (keyChanged(m)) {
    head.after(h('div.pm-blocked', h('span', `🔐 Le numéro de sécurité de ${m.display_name} a changé (nouveau mot de passe, peut-être). Compare-le avant de lui écrire.`),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => emit('check-key', m.id) }, 'Vérifier')));
  }
}

function close() {
  current = null;
  unsubMsgs?.(); unsubMsgs = null;
  root.querySelector('.pm-layout').classList.remove('open');
  root.querySelector('.pm-blocked')?.remove();
  renderList();
  renderHead();
}

const fmtDuration = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}` : `${s} s`);
function callLine(r) {
  const c = r.call;
  const mine = r.user_id === state.me.id;
  const kind = c.video ? 'Appel vidéo' : 'Appel audio';
  const text = c.status === 'done' ? `${kind} · ${fmtDuration(Math.max(0, Math.round(c.seconds || 0)))}`
    : c.status === 'declined' ? `${kind} refusé`
      : mine ? `${kind} sans réponse` : `${kind} manqué`;
  return h(`div.pm-callog${c.status === 'done' ? '' : '.missed'}`,
    h('span', c.status === 'done' ? (c.video ? '🎥' : '📞') : '📵'), h('b', text), h('time', fmtTime(r.created_at)),
    blockedState(current) ? null : h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => call(current, !!c.video) }, 'Rappeler'));
}

function renderMessages(rows) {
  const box = root.querySelector('.pm-messages');
  if (!rows.length) {
    box.replaceChildren(h('div.dm-empty', h('span', '👋'), h('p', `Dis bonjour à ${memberName(current)} ! Ce que vous écrivez ici reste entre vous deux.`)));
    return;
  }
  let lastDay = '';
  // The bar opened by a tap (tablet) stays open when the list is drawn again (new message, « Vu »).
  const openId = box.querySelector('.msg.show-actions')?.dataset.id;
  // Drawn again without a new message (« Vu », list update): whoever scrolled up (e.g. to copy an older message) stays
  // there. A new message still brings the conversation to the bottom.
  const lastId = rows[rows.length - 1].id;
  const stay = box.dataset.last === lastId && box.scrollHeight - box.scrollTop - box.clientHeight > 80;
  const top = box.scrollTop;
  box.replaceChildren(...rows.flatMap((r) => {
    const out = [];
    const day = fmtDay(r.created_at);
    if (day !== lastDay) { out.push(h('div.day-sep', h('span', day))); lastDay = day; }
    if (r.call) { out.push(callLine(r)); return out; }
    const mine = r.user_id === state.me.id;
    const author = state.members.get(r.user_id);
    const shown = r.text == null ? null : maskBad(r.text);
    // Copied as displayed (masked words stay masked).
    const actions = shown == null ? [] : [{ icon: 'copy', label: 'Copier', title: 'Copier le texte', run: () => copyText(shown) }];
    const el = h(`div.msg.dm-msg${mine ? '.mine' : ''}${openId && r.id === openId ? '.show-actions' : ''}`, { dataset: { id: r.id } },
      h('div.msg-avatar', avatar(author, 30)),
      h('div.msg-body',
        h('div.msg-head', h('b', { style: { color: author?.color } }, memberName(r.user_id)), h('time', fmtTime(r.created_at))),
        h('div.bubble', shown == null ? h('span.locked-text', icon('lock'), ' Message illisible') : h('div.text', linkify(shown))),
        // 🤖 A threat, a request for photos, masked insults: help card and « Signaler » (to the delegates) for the reader.
        !mine && r.text ? reportChip(r.text, () => { const m = state.members.get(r.user_id); if (m) report(m); }) : null),
      actions.length ? msgActionBar(actions) : null);
    el._actions = actions;
    out.push(el);
    return out;
  }));
  const last = rows[rows.length - 1];
  const theirSeen = pairs.get(pairId(current))?.seen?.[current] || 0;
  if (last && last.user_id === state.me.id && !last.call) {
    box.append(h('div.pm-seen', theirSeen >= (last.created_at || Infinity) ? `Vu ✓✓ ${fmtTime(theirSeen)}` : 'Envoyé ✓'));
  }
  box.dataset.last = lastId;
  box.scrollTop = stay ? top : box.scrollHeight;
}

function bindComposer() {
  const form = root.querySelector('.pm-composer');
  const input = form.querySelector('textarea');
  const submit = async () => {
    const text = input.value.trim();
    if (!text || !current) return;
    // 🤖 Names the problem, nudges before vulgar words or personal data, help card, pause after repeated blocks.
    if (!(await allowText(text))) return;
    input.value = '';
    const to = current;
    try { localStorage.removeItem(draftKey(to)); } catch { /* ignore */ }
    try { await post(to, { text }); } catch (err) { input.value = text; toastError(err); }
  };
  input.addEventListener('input', () => {
    if (!current) return;
    try { if (input.value.trim()) localStorage.setItem(draftKey(current), input.value.slice(0, 4000)); else localStorage.removeItem(draftKey(current)); } catch { /* ignore */ }
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
}

// ------------------------------------------------------------ block / report
async function setBlock(m, block) {
  try {
    if (block) await ensurePair(m.id).catch(() => {});
    await updateDoc(pairRef(m.id), { blocked: block ? arrayUnion(state.me.id) : arrayRemove(state.me.id), updated_at: serverTimestamp() });
    toast(block ? `${m.display_name} est bloqué·e : plus de messages ni d'appels` : `${m.display_name} est débloqué·e`, 'success');
  } catch (err) { toastError(err); }
}

function options(m) {
  const blocked = blockedState(m.id);
  const dlg = modal({
    title: m.display_name,
    body: h('div.pm-options',
      h('button.dm-item', { type: 'button', onclick: () => { dlg.close(); report(m); } },
        h('span.pm-opt-ico', '🛡️'), h('span.dm-item-body', h('b', 'Signaler aux délégués'), h('small', 'Harcèlement, contenu choquant, menace… Les délégués te répondront en privé.'))),
      blocked === 'them' ? null : h('button.dm-item', { type: 'button', onclick: () => { dlg.close(); setBlock(m, blocked !== 'me'); } },
        h('span.pm-opt-ico', blocked === 'me' ? '✅' : '⛔'),
        h('span.dm-item-body', h('b', blocked === 'me' ? 'Débloquer' : 'Bloquer'),
          h('small', blocked === 'me' ? 'Vous pourrez de nouveau vous écrire et vous appeler.' : 'Plus aucun message ni appel entre vous. Il ou elle n\'est pas prévenu·e.')))),
  });
}

function report(m) {
  const theirs = lastRows.filter((r) => r.user_id === m.id && r.text).slice(-5);
  const text = h('textarea', { rows: 4, maxlength: 2000, placeholder: 'Explique ce qui s\'est passé…' });
  const quote = h('input', { type: 'checkbox', checked: theirs.length > 0, disabled: !theirs.length });
  modal({
    title: `🛡️ Signaler ${m.display_name}`,
    body: h('div.form-stack',
      h('p.muted.small', 'Ton signalement part dans ta conversation privée avec les délégués (chiffrée). Ils pourront agir et te répondre.'),
      text,
      h('label.check', quote, h('span', theirs.length ? `Joindre ses ${theirs.length} derniers messages` : 'Aucun message de sa part à joindre'))),
    actions: [{ label: 'Annuler' }, {
      label: 'Envoyer aux délégués', variant: 'btn-primary', onClick: async () => {
        const lines = [`🛡️ Signalement : ${m.raw_name ?? m.display_name} (@${m.raw_username ?? m.username})`, text.value.trim() || '(sans commentaire)'];
        if (quote.checked) lines.push('— Ses derniers messages :', ...theirs.map((r) => `« ${r.text.slice(0, 300)} » (${fmtDay(r.created_at)} ${fmtTime(r.created_at)})`));
        await reportToDelegates(lines.join('\n'));
        toast('Signalement envoyé aux délégués 🛡️', 'success');
      },
    }],
  });
}
