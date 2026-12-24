import {
  query, orderBy, limit, startAfter, where, onSnapshot, getDocs, updateDoc, deleteDoc, doc,
  serverTimestamp, writeBatch, Timestamp, deleteField,
} from 'firebase/firestore';
import { openReport } from './moderation.js';
import { notify } from './notify.js';
import { recordVoice, voicePlayer, voiceSupported } from './voice.js';
import { statusEmoji, isBirthday, birthdaysToday } from './profiles.js';
import { db, sub, plain } from './fb.js';
import { state, on, emit, isDelegate, isDeputy, isTeacher, memberName, CHANNELS, channelsFor, canAnnounce } from './state.js';
import { encryptJSON, decryptJSON } from './crypto.js';
import { cleanPayload, safeColor, safeMime } from './safe.js';
import { MAX_FILE, uploadEncrypted, downloadDecrypted, deleteFileChunks, compressImage } from './media.js';
import { currentKey } from './keyring.js';
import { sendTyping, watchTyping } from './presence.js';
import { GIPHY_API_KEY } from './config.js';
import { renderMath } from './md.js';
import { bannedIn, maskBanned, isMuted, slowSeconds } from './admin.js';
import { play } from './sounds.js';
import { textEgg } from './cosmos.js';
import {
  openTools, renderPoll, openSearch, openGallery, openPinnedAll, openThread, forward,
} from './chatplus.js';
import { gameCard, quizCard, GAMES } from './games.js';
import {
  $, h, icon, avatar, toast, toastError, fmtTime, fmtDay, fmtSize, linkify, confirmDialog,
  copyText, isTouch, isTablet, openSheet, closeSheet, toggleActions, closeActions,
} from './ui.js';
import { maskBad } from './modbot.js';
import { allowText, mustPass, mediaOk, reportChip, shieldMedia, rememberSent } from './guard.js';

const PAGE = 50;
const GROUP_MS = 5 * 60 * 1000;
const EDIT_MS = 15 * 60 * 1000;   // same limit as the security rules
const EMOJIS = ['😀','😂','🥺','😍','😎','🤔','😴','😭','😡','🤯','🥳','🤝','👍','👎','👏','🙏','💪','🔥','✨','🚀','🌌','🪐','⭐','🌙','☄️','👽','🛸','🌍','❤️','💜','💙','💯','✅','❌','⚠️','📚','📝','📅','⏰','🎉','🎮','⚽','🍕','☕','🎧','📸','🤫','👀'];
/** Reactions (same list as the security rules): the first 8 are offered first, the others behind "＋". */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '🚀',
  '👏', '🙏', '💯', '😍', '🤔', '😡', '😭', '🥳', '😎', '🤯', '👀', '✅', '❌', '💀', '🫡', '🤝',
  '💪', '⭐', '💜', '💙', '🍕', '☕', '😴', '🤡', '🙈', '🥲', '😅', '🤣', '👌', '✨', '🪐', '🌙'];
const QUICK = REACTIONS.slice(0, 8);

let root, list, scroller, textarea, fileInput, pinnedBar;
let oldestSnap = null;
let unread = 0;
let unsubs = [];
const decrypted = new Map(); // message id -> payload | null
const mediaCache = new Map(); // file id -> object URL
const typingTimers = new Map();

let channel = 'messages';
let watchers = [];
const unreadChannels = new Set();
export const currentChannel = () => channel;
/** Switches the chat to another channel (e.g. to send something shared from another app). */
export function openChatChannel(ch) { if (channelsFor().includes(ch) && ch !== channel) openChannel(ch); }

// The students' channel keeps the original format; other channels bind the channel name into the ciphertext.
export const messageAad = (ch, epoch, uid) => (ch === 'messages'
  ? `msg|${state.cls.id}|${epoch}|${uid}`
  : `msg|${state.cls.id}|${ch}|${epoch}|${uid}`);
const aadFor = (row) => messageAad(row.channel || channel, row.epoch, row.user_id);
/** Ephemeral messages disappear from the screen once their time is up. */
export const isExpired = (row) => !!row.expire_at && row.expire_at <= Date.now();
const messagesCol = () => sub(state.cls.id, channel);
/** Who may pin / delete others' messages in a channel. */
const moderates = (ch = channel) => (ch === 'messages' ? isDelegate() || isDeputy()
  : ch === 'staff_messages' ? isTeacher() : isDelegate() || isDeputy() || isTeacher());

export const ALERTS = { absent: '🚫 Prof absent', room: '🔁 Changement de salle', cancel: '❌ Cours annulé' };
const dayFmtLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
export const fmtDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return dayFmtLong.format(new Date(y, m - 1, d)); };
/** One line describing a message (notifications, replies, pinned bar). */
export function payloadPreview(p) {
  return maskBad(rawPreview(p));
}
function rawPreview(p) {
  if (!p) return '🔒 message chiffré';
  if (p.t === 'alert') return `${ALERTS[p.alert.kind]} · ${p.alert.subject} · ${fmtDate(p.alert.date)}`;
  if (p.t === 'poll') return `${p.poll.wyr ? '🤔' : '📊'} ${p.poll.q}`;
  if (p.t === 'sticker') return '🏷️ Sticker';
  if (p.t === 'game') return `🎮 Défi : ${GAMES[p.game.kind]}`;
  if (p.t === 'quiz') return `⚡ Quiz en direct : ${p.quiz.title}`;
  return p.text || (p.t === 'audio' ? '🎤 Message vocal' : p.t === 'video' ? '🎬 Vidéo' : p.t === 'gif' ? 'GIF' : '🖼️ Image');
}

// ------------------------------------------------------------ composer modes (edit, ephemeral, blurred photo)
const compose = { edit: null, ephemeral: false, blur: false };
let modeBar;
export const composeMode = () => ({ ...compose });
export function setComposeMode(key, value) {
  compose[key] = value;
  if (key === 'ephemeral' && value) toast('⏳ Tes prochains messages seront cachés au bout de 24 h, puis effacés après 30 jours (gardés chiffrés en cas de harcèlement). Attention : on peut toujours faire une capture d\'écran.', 'info', 8000);
  if (key === 'blur' && value) toast('🙈 Tes prochaines photos et vidéos seront floutées jusqu\'à ce qu\'on touche', 'info');
  renderModes();
}
function renderModes() {
  if (!modeBar) return;
  const pill = (text, off) => h('span.mode-pill', text, h('button', { type: 'button', 'aria-label': 'Désactiver', onclick: off }, '✕'));
  modeBar.replaceChildren(...[
    compose.edit ? pill('✏️ Modification du message', cancelEdit) : null,
    compose.ephemeral ? pill('⏳ Éphémère (24 h)', () => setComposeMode('ephemeral', false)) : null,
    compose.blur ? pill('🙈 Photos floutées', () => setComposeMode('blur', false)) : null,
  ].filter(Boolean));
}
function startEdit(row) {
  const p = decrypted.get(row.id);
  if (!p || p.t !== 'text') return;
  cancelReply();
  compose.edit = row;
  textarea.value = p.text;
  textarea.focus();
  textarea.dispatchEvent(new Event('input'));
  renderModes();
}
function cancelEdit() {
  if (!compose.edit) return;
  compose.edit = null;
  textarea.value = '';
  restoreDraft();
  renderModes();
}
export const composerText = () => textarea.value;
export function clearComposer() { textarea.value = ''; textarea.style.height = 'auto'; saveDraft(); }
export function insertInComposer(s) {
  const { selectionStart: a, selectionEnd: b, value } = textarea;
  textarea.value = value.slice(0, a) + s + value.slice(b);
  textarea.focus();
  textarea.dispatchEvent(new Event('input'));
}
/** Messages currently displayed (oldest first). */
export const loadedRows = () => [...list.querySelectorAll('.msg')].map((el) => el._row).filter(Boolean);
export const cachedPayload = (id) => decrypted.get(id) || null;

export function initChat() {
  root = $('#panel-chat');
  list = $('.messages', root);
  scroller = $('.chat-scroll', root);
  textarea = $('.composer textarea', root);
  fileInput = $('.composer input[type=file]', root);
  pinnedBar = $('.pinned-bar', root);

  $('.composer', root).addEventListener('submit', (e) => { e.preventDefault(); sendText(); });
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); }
  });
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 160) + 'px';
    sendTyping();
  });
  textarea.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); files.forEach(sendFile); }
  });

  root.addEventListener('click', (e) => {
    const tool = e.target.closest('[data-tool]')?.dataset.tool;
    if (tool === 'file') fileInput.click();
    if (tool === 'gif') togglePopover('.gif-pop');
    if (tool === 'emoji') togglePopover('.emoji-pop');
    if (tool === 'voice') recordVoice($('.composer', root), sendVoice);
    if (tool === 'gif-upload') { closePopovers(); fileInput.accept = 'image/gif'; fileInput.click(); fileInput.accept = 'image/*,video/*'; }
    if (tool === 'more') openTools();
    const head = e.target.closest('[data-chat-tool]')?.dataset.chatTool;
    if (head === 'search') openSearch();
    if (head === 'gallery') openGallery();
    if (head === 'pinned') openPinnedAll();
  });
  modeBar = h('div.composer-mode', { 'aria-live': 'polite' });
  $('.composer', root).before(modeBar);
  // Ephemeral messages vanish when their time is up.
  setInterval(() => { for (const el of list.querySelectorAll('.msg')) if (el._row && isExpired(el._row)) onRemoved(el._row.id); }, 60_000);
  // A mute ends by itself: unlock the composer once its time is over.
  setInterval(() => { if (root.classList.contains('composer-locked') && !isMuted()) updateComposerLock(); }, 15_000);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.popover, [data-tool]')) closePopovers();
  });
  fileInput.addEventListener('change', () => { [...fileInput.files].forEach(sendFile); fileInput.value = ''; });

  let dragDepth = 0;
  root.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; root.classList.add('dragging'); } });
  root.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; root.classList.remove('dragging'); } });
  root.addEventListener('dragover', (e) => e.preventDefault());
  root.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    root.classList.remove('dragging');
    [...(e.dataTransfer?.files || [])].forEach(sendFile);
  });

  $('.load-more button', root).addEventListener('click', loadOlder);
  $('[data-tool="voice"]', root).hidden = !voiceSupported();
  bindLongPress();
  replyBar = h('div.reply-bar', { hidden: true });
  $('.composer', root).before(replyBar);
  textarea.addEventListener('input', saveDraft);
  textarea.addEventListener('keydown', (e) => { if (e.key === 'Escape' && replyTo) cancelReply(); });
  jumpBtn = h('button.jump-bottom', { type: 'button', hidden: true, 'aria-label': 'Revenir aux derniers messages', onclick: () => scrollToBottom(true) }, '↓', h('b'));
  $('.chat-scroll', root).after(jumpBtn);
  scroller.addEventListener('scroll', updateJump, { passive: true });
  // Double click (computer) = ❤️, like the double tap on a phone.
  list.addEventListener('dblclick', (e) => { const el = e.target.closest('.msg'); if (el?._row && !e.target.closest('a, button, video, img')) { window.getSelection()?.removeAllRanges(); doubleTapLove(el); } });
  buildEmojiPicker();
  buildGifPicker();

  on('typing', ({ id, channel: ch }) => { if (ch === channel) showTyping(id); });
  on('keys', redecryptFailed);
  on('me', updateComposerLock);
  // New banned-word list: re-mask the plain text messages already shown (media are left alone, no re-download).
  on('settings', () => list.querySelectorAll('.msg').forEach((el) => {
    const p = el._row && decrypted.get(el._row.id);
    if (p?.t === 'text') fillBubble(el, el._row);
  }));
  on('members', refreshAuthors);
  on('profiles', () => { refreshAuthors(); renderBirthdays(); });
  on('panel', (name) => { if (name === 'chat') { setUnread(0); scrollToBottom(); } });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && root.classList.contains('active')) setUnread(0);
  });
}

// ------------------------------------------------------------ live data
/** Starts the class chat: the chosen channel is displayed, the others are watched for unread messages. */
export function startChat(requested) {
  const allowed = channelsFor();
  const next = allowed.includes(requested) ? requested : allowed.includes(channel) ? channel : allowed[0];
  stopWatchers();
  openChannel(next);
  for (const ch of allowed) {
    if (ch === next) continue;
    let first = true;
    watchers.push(onSnapshot(query(sub(state.cls.id, ch), orderBy('created_at', 'desc'), limit(1)), (snap) => {
      if (first) { first = false; return; }
      const added = snap.docChanges().some((c) => c.type === 'added' && c.doc.get('user_id') !== state.me.id && !c.doc.get('deleted_at') && isFresh(plain(c.doc)));
      if (added && ch !== channel) {
        unreadChannels.add(ch); renderChannelTabs(); setUnread(unread + 1);
        const from = snap.docs[0]?.get('user_id');
        notify(`Class Connect · ${CHANNELS[ch].label}`, `Nouveau message de ${memberName(from)}`, `cc-${ch}`);
      }
    }, () => {}));
  }
}

function stopWatchers() { watchers.forEach((u) => u()); watchers = []; }

/** Announcements: only delegates and teachers write (anyone can still report an absent teacher from the timetable).
 *  A muted member can read but not write until the end of their mute. */
function updateComposerLock() {
  if (!channel) return;
  const muted = isMuted();
  const locked = muted || (channel === 'announcements' && !canAnnounce());
  root.classList.toggle('composer-locked', locked);
  textarea.disabled = locked;
  textarea.placeholder = muted ? `🔇 Tu es en sourdine jusqu'à ${fmtTime(state.me.muted_until)}`
    : locked ? "Seuls les délégués et les profs publient ici · signale un prof absent depuis l'emploi du temps"
    : `Message chiffré — ${CHANNELS[channel].label}…`;
}
let lastSent = 0;
on('rate-used', () => { lastSent = Date.now(); });   // (orga.js: the slow mode's countdown stays true)

function openChannel(ch) {
  stopChat();
  channel = ch;
  unreadChannels.delete(ch);
  renderChannelTabs();
  $('[data-channel-title]').textContent = CHANNELS[ch].title;
  $('[data-channel-hint]').textContent = CHANNELS[ch].hint;
  updateComposerLock();
  typingTimers.forEach((t) => clearTimeout(t));
  typingTimers.clear();
  renderTyping();
  watchTyping(ch);
  list.replaceChildren();
  decrypted.clear();
  cancelReply();
  restoreDraft();
  newBelow = 0;
  oldestSnap = null;
  let first = true;

  unsubs.push(onSnapshot(query(messagesCol(), orderBy('created_at', 'desc'), limit(PAGE)), (snap) => {
    if (first) {
      first = false;
      const docs = [...snap.docs].reverse();
      docs.forEach((d) => appendMessage(plain(d)));
      oldestSnap = snap.docs[snap.docs.length - 1] || null;
      $('.load-more', root).hidden = snap.size < PAGE;
      scrollToBottom();
      return;
    }
    const minTs = Math.min(...snap.docs.map((d) => plain(d).created_at));
    for (const ch of snap.docChanges()) {
      const row = plain(ch.doc);
      if (ch.type === 'added') onIncoming(row);
      else if (ch.type === 'modified') onModified(row);
      // A doc leaving a full window because newer ones arrived is not a deletion.
      else if (ch.type === 'removed' && (snap.size < PAGE || row.created_at >= minTs)) onRemoved(row.id);
    }
  }, (err) => toastError(err)));

  unsubs.push(onSnapshot(query(messagesCol(), where('pinned', '==', true), limit(20)), (snap) => renderPinned(snap.docs.map(plain))));
}

export function stopChat() {
  unsubs.forEach((u) => u());
  unsubs = [];
}
export function stopAllChat() { stopChat(); stopWatchers(); }

function renderChannelTabs() {
  const tabs = $('.channel-tabs', root);
  tabs.replaceChildren(...channelsFor().map((ch) => h(`button.channel-tab${ch === channel ? '.active' : ''}${unreadChannels.has(ch) ? '.unread' : ''}`, {
    type: 'button', role: 'tab', 'aria-selected': String(ch === channel),
    onclick: () => { if (ch !== channel) startChat(ch); },
  }, CHANNELS[ch].label)));
}

function onIncoming(row) {
  const atBottom = nearBottom();
  appendMessage(row);
  // An old message that was only missing from the offline copy: put in place, without alerting anyone.
  if (!isFresh(row)) return;
  if (row.user_id !== state.me.id) {
    state.space.pulse();
    if (!document.hidden) play('receive');
    if (document.hidden || !root.classList.contains('active')) setUnread(unread + 1);
    if (document.hidden) {
      // Decrypted locally: the notification never goes through a server.
      decryptRow(row).then((p) => notify(`${memberName(row.user_id)} · ${CHANNELS[channel].label}`,
        p ? payloadPreview(p).slice(0, 120) : 'Nouveau message chiffré', `cc-${channel}`));
    }
  }
  if (atBottom || row.user_id === state.me.id) scrollToBottom(true);
  else if (row.user_id !== state.me.id) { newBelow++; updateJump(); }
  decryptRow(row).then((p) => { if (isParty(p)) { const el = list.querySelector(`[data-id="${row.id}"] .bubble`); if (el) setTimeout(() => confetti(el), 250); } });
}

// ------------------------------------------------------------ "back to the latest messages" button
let jumpBtn;
let newBelow = 0;
function updateJump() {
  if (!jumpBtn) return;
  const away = !nearBottom();
  if (!away) newBelow = 0;
  jumpBtn.hidden = !away;
  jumpBtn.querySelector('b').textContent = newBelow ? (newBelow > 99 ? '99+' : newBelow) : '';
}

function onModified(row) {
  if (row.deleted_at) return onRemoved(row.id);
  const el = list.querySelector(`[data-id="${row.id}"]`);
  if (!el) return;
  const before = el._row;
  row.channel = before.channel;
  el._row = row;
  // The buttons keep a reference to the row: rebuilt so that pin / reactions are not stale.
  refreshActions(el);
  el.classList.toggle('pinned', !!row.pinned);
  renderReactions(el);
  if (row.created_at && Number(el.dataset.ts) !== row.created_at) {
    el.dataset.ts = row.created_at;
    el.querySelector('.msg-head time').textContent = fmtTime(row.created_at);
    placeByTime(el);
  }
  // Edited text (new ciphertext) or new poll votes: the bubble is drawn again.
  if (row.ciphertext !== before.ciphertext) decrypted.delete(row.id);
  if (row.ciphertext !== before.ciphertext || JSON.stringify(row.votes || {}) !== JSON.stringify(before.votes || {})) fillBubble(el, row);
  el.querySelector('.msg-flags')?.replaceWith(flags(row));
}
/** "(modifié)" and the time left of an ephemeral message, next to the time. */
function flags(row) {
  const left = row.expire_at ? row.expire_at - Date.now() : 0;
  return h('span.msg-flags',
    row.edited_at ? ' (modifié)' : '',
    left > 0 ? h('span.eph-tag', { title: 'Message éphémère' }, ` ⏳ ${left > 3600e3 ? `${Math.ceil(left / 3600e3)} h` : `${Math.ceil(left / 60000)} min`}`) : '');
}

function onRemoved(id) {
  const el = list.querySelector(`[data-id="${id}"]`);
  if (el) { emit('mascot:gone', { rect: el.querySelector('.bubble')?.getBoundingClientRect() }); el.classList.add('removing'); setTimeout(() => { el.remove(); regroup(); }, 350); }
}

async function loadOlder() {
  if (!oldestSnap) return;
  const snap = await getDocs(query(messagesCol(), orderBy('created_at', 'desc'), startAfter(oldestSnap), limit(PAGE)));
  const prevHeight = scroller.scrollHeight;
  const frag = document.createDocumentFragment();
  [...snap.docs].reverse().map(plain).filter((r) => !r.deleted_at && !isExpired(r)).forEach((r) => frag.append(messageEl(r)));
  list.prepend(frag);
  regroup();
  scroller.scrollTop += scroller.scrollHeight - prevHeight;
  oldestSnap = snap.docs[snap.docs.length - 1] || oldestSnap;
  $('.load-more', root).hidden = snap.size < PAGE;
}

// ------------------------------------------------------------ rendering
function appendMessage(row) {
  if (row.deleted_at || isExpired(row) || list.querySelector(`[data-id="${row.id}"]`)) return;
  const el = messageEl(row);
  list.append(el);
  placeByTime(el);
}

/**
 * Keeps the messages in chronological order. The offline copy is shown first, then messages missing from it
 * arrive from the server: an older one must slide in at its place, not at the bottom.
 */
function placeByTime(el) {
  const ts = Number(el.dataset.ts);
  let prev = el.previousElementSibling;
  while (prev && (!prev.classList.contains('msg') || Number(prev.dataset.ts) > ts)) prev = prev.previousElementSibling;
  if (prev ? prev.nextElementSibling !== el : list.firstElementChild !== el) {
    // Day separators are rebuilt by regroup().
    if (prev) prev.after(el); else list.prepend(el);
    list.querySelectorAll('.day-sep').forEach((s) => s.remove());
    regroup();
  } else {
    regroup(el);
    const next = el.nextElementSibling;
    if (next) regroup(next);
  }
}
/** Only a message written just now counts as "new" (notification, unread counter, sound). */
const isFresh = (row) => Date.now() - (row.created_at || Date.now()) < 3 * 60_000;

const roleTag = (author) => (author?.role === 'teacher' ? h('span.role-badge.teacher', author.principal ? '🎓 prof principal' : '🎓 prof')
  : author?.role === 'delegate' ? h('span.role-badge', '★ délégué')
  : author?.role === 'deputy' ? h('span.role-badge.deputy', '☆ suppléant') : null);

function messageEl(row) {
  row.channel ||= channel;
  const author = state.members.get(row.user_id);
  const mine = row.user_id === state.me.id;
  const el = h(`div.msg${mine ? '.mine' : ''}${row.pinned ? '.pinned' : ''}`, {
    dataset: { id: row.id, user: row.user_id, ts: row.created_at },
  },
  h('div.msg-avatar', avatar(author, 36)),
  h('div.msg-body',
    h('div.msg-head',
      h('b', { style: { color: author && safeColor(author.color) } }, memberName(row.user_id)),
      h('span.head-extra', headExtra(row.user_id)),
      roleTag(author),
      h('time', fmtTime(row.created_at)),
      flags(row)),
    h('div.bubble', h('span.decrypting', icon('lock'), ' déchiffrement…')),
    h('div.reactions')),
  h('div.msg-actions', actionButtons(row)));
  el._row = row;
  fillBubble(el, row);
  renderReactions(el);
  return el;
}

// ------------------------------------------------------------ reactions
function renderReactions(el) {
  const all = el._row.reactions || {};
  const counts = new Map();
  for (const [uid, e] of Object.entries(all)) {
    if (!REACTIONS.includes(e)) continue;
    if (!counts.has(e)) counts.set(e, []);
    counts.get(e).push(uid);
  }
  const mine = all[state.me.id];
  el.querySelector('.reactions').replaceChildren(...REACTIONS.filter((e) => counts.has(e)).map((e) => {
    const who = counts.get(e);
    return h(`button.reaction${e === mine ? '.mine' : ''}`, {
      type: 'button', title: who.map(memberName).join(', '),
      'aria-label': `${e} ${who.length} — ${e === mine ? 'retirer ma réaction' : 'réagir'}`,
      onclick: () => react(el._row, e),
    }, e, h('b', who.length));
  }));
}

/** Toggles my reaction (one per message; choosing another one replaces it). */
function react(row, emoji) {
  // The picker may still hold an old copy of the row: take the one on screen (anti-glitch E8).
  row = list.querySelector(`[data-id="${row.id}"]`)?._row || row;
  const mine = row.reactions?.[state.me.id];
  updateDoc(doc(messagesCol(), row.id), { [`reactions.${state.me.id}`]: mine === emoji ? deleteField() : emoji })
    // XP for a first reaction to someone else's message only; the key makes it count once, even after removing it.
    .then(() => { if (!mine) emit('activity', { type: 'reactions', key: row.id, own: row.user_id === state.me.id }); })
    .catch(toastError);
}

function openReactionPicker(btn, row) {
  document.querySelector('.reaction-pop')?.remove();
  const pick = (e) => h('button', { type: 'button', role: 'menuitem', 'aria-label': `Réagir ${e}`, onclick: () => { pop.remove(); react(row, e); } }, e);
  const pop = h('div.reaction-pop', { role: 'menu' }, QUICK.map(pick),
    h('button.more', { type: 'button', 'aria-label': 'Plus de réactions', onclick: (ev) => {
      ev.stopPropagation();
      pop.classList.add('all');
      pop.replaceChildren(...REACTIONS.map(pick));
    } }, '＋'));
  btn.closest('.msg').append(pop);
  const off = (e) => { if (!pop.contains(e.target) && e.target !== btn) { pop.remove(); document.removeEventListener('pointerdown', off); } };
  setTimeout(() => document.addEventListener('pointerdown', off));
}

/** Status emoji + 🎂 on birthdays, next to the author's name. */
const headExtra = (uid) => [statusEmoji(uid), isBirthday(uid) ? '🎂' : ''].filter(Boolean).join(' ');

// ------------------------------------------------------------ birthdays: banner + confetti (once a day per device)
function renderBirthdays() {
  const people = birthdaysToday();
  let banner = root.querySelector('.bday-banner');
  if (!people.length) { banner?.remove(); return; }
  const names = people.map((m) => (m.id === state.me.id ? 'toi' : m.display_name));
  const text = people.length === 1 && people[0].id === state.me.id
    ? 'Joyeux anniversaire ! Toute la classe te souhaite une super journée 🥳'
    : `C'est l'anniversaire de ${names.join(', ').replace(/, ([^,]*)$/, ' et $1')} aujourd'hui ! Souhaite-${people.length > 1 ? 'leur' : 'lui'} 🎉`;
  if (!banner) {
    banner = h('div.bday-banner', { role: 'status' });
    root.querySelector('.channel-tabs').after(banner);
  }
  banner.replaceChildren(h('span.bday-cake', '🎂'), h('span', text),
    h('button.icon-btn', { type: 'button', 'aria-label': 'Fermer', onclick: () => banner.remove() }, '✕'));
  const key = `cc-bday-${new Date().toDateString()}-${people.map((m) => m.id).join(',')}`;
  let seen = false;
  try { seen = localStorage.getItem(key) === '1'; localStorage.setItem(key, '1'); } catch { /* ignore */ }
  if (!seen && root.classList.contains('active')) {
    setTimeout(() => { confetti(banner); setTimeout(() => confetti(banner), 350); }, 400);
  }
}

function refreshAuthors() {
  for (const el of list.querySelectorAll('.msg')) {
    const author = state.members.get(el.dataset.user);
    if (!author) continue;
    const b = el.querySelector('.msg-head b');
    b.textContent = author.display_name;
    b.style.color = safeColor(author.color);
    const extra = el.querySelector('.head-extra');
    if (extra) extra.textContent = headExtra(el.dataset.user);
    el.querySelector('.msg-avatar')?.replaceChildren(avatar(author, 36));
  }
}

/** What can be done with a message (shared by the action bar and the long-press / « ⋯ » sheet). `bar`: only the bar's. */
function messageActions(row, bar = false) {
  const out = [{ icon: 'reply', label: 'Répondre', run: () => startReply(row) }];
  const p = decrypted.get(row.id);
  const text = p?.text;
  const el = () => list.querySelector(`[data-id="${row.id}"]`);
  if (text) {
    // The text as shown in the bubble (masked words stay masked), read when clicked (it may have been edited since).
    out.push({ icon: 'copy', label: 'Copier', title: 'Copier le texte',
      run: () => copyText(maskBad(maskBanned(decrypted.get(row.id)?.text || text))) });
  }
  if (p?.t === 'text' && row.user_id === state.me.id && Date.now() - row.created_at < EDIT_MS) {
    out.push({ icon: 'edit', label: 'Modifier', run: () => startEdit(row), sheetOnly: true });
  }
  // (sheet only: not worth scanning every loaded message each time a bar is rebuilt)
  const hasReplies = !bar && loadedRows().some((r) => decrypted.get(r.id)?.reply?.id === row.id);
  if (p?.reply?.id || hasReplies) out.push({ icon: 'chat', label: 'Voir le fil', run: () => openThread(row), sheetOnly: true });
  if (p) out.push({ icon: 'send', label: 'Transférer', run: () => forward(row), sheetOnly: true });
  if (moderates(row.channel)) {
    out.push({ icon: 'pin', label: row.pinned ? 'Désépingler' : 'Épingler', title: 'Épingler / désépingler',
      run: () => moderate(row, 'pin', { pinned: !row.pinned }).catch(toastError) });
  }
  if (row.user_id !== state.me.id) {
    out.push({ icon: 'flag', label: 'Signaler', title: 'Signaler ce message', run: () => openReport(row) });
  }
  if (row.user_id === state.me.id || moderates(row.channel)) {
    out.push({ icon: 'trash', label: 'Supprimer', danger: true, run: async () => {
      if (!(await confirmDialog('Supprimer le message ?', 'Il disparaîtra pour tout le canal. Par sécurité (harcèlement), il reste conservé chiffré 30 jours et peut être joint à un signalement.'))) return;
      try {
        const change = { deleted_at: serverTimestamp(), deleted_by: state.me.id, pinned: false };
        if (row.user_id === state.me.id) await updateDoc(doc(messagesCol(), row.id), change);
        else await moderate(row, 'delete', change);
        onRemoved(row.id);
      } catch (err) { toastError(err); }
    } });
  }
  return out;
}

/** A moderator's change to someone's message, written in the moderation log in the same batch (required by the rules). */
function moderate(row, action, change) {
  const batch = writeBatch(db);
  batch.update(doc(sub(state.cls.id, row.channel), row.id), change);
  const kind = action === 'delete' ? 'delete' : change.pinned ? 'pin' : 'unpin';
  batch.set(doc(sub(state.cls.id, 'modlog'), `${row.id}_${action === 'delete' ? 'del' : 'pin'}`), {
    action: kind, target: row.user_id, channel: row.channel, detail: '', by: state.me.id, at: serverTimestamp(),
  });
  return batch.commit();
}

/**
 * The bar beside a message: Réagir, then the actions that are not sheet-only (Répondre, Copier, Épingler, Signaler,
 * Supprimer), then « ⋯ ». Computers see it on hover; tablets when the message is tapped; phones never (long press).
 */
function actionButtons(row) {
  // A mouse click must not leave the bar stuck on screen (:focus-within); on a tablet the bar closes after use.
  const done = (e) => { if (e.detail) e.currentTarget.blur(); closeActions(); };
  return [
    h('button.icon-btn', { type: 'button', title: 'Réagir', 'aria-label': 'Réagir', onclick: (e) => { const btn = e.currentTarget; done(e); openReactionPicker(btn, row); } }, icon('smile')),
    ...messageActions(row, true).filter((a) => !a.sheetOnly).map((a) => h('button.icon-btn', {
      type: 'button', title: a.title || a.label, 'aria-label': a.title || a.label, onclick: (e) => { done(e); a.run(); },
    }, icon(a.icon))),
    // Everything else (edit, forward, thread…) in the same sheet as the long press on a phone.
    h('button.icon-btn', { type: 'button', title: 'Plus d\'options', 'aria-label': 'Plus d\'options', onclick: (e) => { const m = e.currentTarget.closest('.msg'); done(e); openMessageSheet(m); } }, '⋯'),
  ];
}
/**
 * Rebuilds the bar of a message from its current row and decrypted payload. The bar is first built before the message
 * is decrypted (no « Copier » yet), so this runs again once it is (fillBubble) and when the message changes (onModified).
 */
function refreshActions(el) {
  const bar = el.querySelector('.msg-actions');
  if (!bar || !el._row) return;
  const focused = bar.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  bar.replaceChildren(...actionButtons(el._row));
  if (focused) [...bar.children].find((b) => b.getAttribute('aria-label') === focused)?.focus({ preventScroll: true });
}

// ------------------------------------------------------------ long press (touch) or « ⋯ » → options sheet
function openMessageSheet(el) {
  const row = el._row;
  const mine = row.reactions?.[state.me.id];
  const pick = (e) => h(`button${e === mine ? '.mine' : ''}`, {
    type: 'button', 'aria-label': `Réagir ${e}`, onclick: () => { closeSheet(); react(row, e); },
  }, e);
  const reactions = h('div.sheet-reactions', QUICK.map(pick), h('button', { type: 'button', 'aria-label': 'Plus de réactions', onclick: (ev) => {
    ev.currentTarget.parentElement.replaceChildren(...REACTIONS.map(pick));
  } }, '＋'));
  closeActions();
  openSheet({ el, top: reactions, actions: messageActions(row) });
}

/** Taps that only open what was tapped (photo viewer, voice seek…), never the action bar. */
const TAP_SKIP = 'img, .media, .voice-track, input, label, select, textarea, .reaction-pop';

/**
 * Touch gestures on messages, like in messaging apps:
 *  - long press (≈ 0.45 s without moving) → options sheet (phones and tablets)
 *  - swipe right → reply
 *  - double tap → ❤️
 *  - tap (or a mouse click on a tablet) → shows / hides the action bar (tablets only: phones have no bar)
 */
function bindLongPress() {
  let timer = null;
  let start = null;
  let el = null;
  let swiping = false;
  let held = false;
  let lastTap = { id: null, t: 0 };
  const SWIPE = 64;
  const bodyOf = (m) => m?.querySelector('.msg-body');
  const resetSwipe = (m) => {
    const b = bodyOf(m);
    if (b) { b.style.transition = 'transform .25s var(--spring)'; b.style.transform = ''; setTimeout(() => { b.style.transition = ''; }, 260); }
    m?.classList.remove('swipe-ready');
    swiping = false;
  };
  const cancelTimer = () => { clearTimeout(timer); timer = null; };

  list.addEventListener('pointerdown', (e) => {
    held = false;
    // Computers: hover bar (CSS). On a touch screen, a mouse or trackpad (iPad with a keyboard) clicks like a finger taps
    // (the bar never shows on hover there); swipe and double tap stay for fingers (a mouse has its double click).
    if (!isTouch() || (e.pointerType === 'mouse' && e.button !== 0)) { el = null; return; }
    const m = e.target.closest('.msg');
    if (!m?._row || m.classList.contains('pending') || e.target.closest('a, button, video')) { el = null; return; }
    el = m;
    start = { x: e.clientX, y: e.clientY, t: Date.now(), mouse: e.pointerType === 'mouse' };
    swiping = false;
    timer = setTimeout(() => { timer = null; held = true; openMessageSheet(m); }, 450);
  }, true);

  list.addEventListener('pointermove', (e) => {
    if (!el || !start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.hypot(dx, dy) > 10) cancelTimer();
    if (!swiping && !start.mouse && dx > 14 && Math.abs(dy) < dx * 0.6) swiping = true;
    if (swiping) {
      bodyOf(el).style.transform = `translateX(${Math.max(0, Math.min(dx, SWIPE + 24))}px)`;
      const ready = dx >= SWIPE;
      if (ready && !el.classList.contains('swipe-ready')) navigator.vibrate?.(8);
      el.classList.toggle('swipe-ready', ready);
    }
  });

  const end = (e) => {
    cancelTimer();
    // The "click" that may follow a long press comes right away: after that, nothing more to swallow (keyboard clicks…).
    if (held) setTimeout(() => { held = false; }, 400);
    if (!el || !start) return;
    const m = el;
    if (swiping) {
      if (e.type === 'pointerup' && e.clientX - start.x >= SWIPE) startReply(m._row);
      resetSwipe(m);
    } else if (e.type === 'pointerup' && !held && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10) {
      // Two quick taps on the same message = ❤️ (the bar opened by the first tap closes again).
      const now = Date.now();
      const quick = !start.mouse && now - start.t < 250;
      if (quick && lastTap.id === m._row.id && now - lastTap.t < 320) {
        lastTap = { id: null, t: 0 };
        m.classList.remove('show-actions');
        doubleTapLove(m);
      } else {
        lastTap = quick ? { id: m._row.id, t: now } : { id: null, t: 0 };
        if (isTablet() && !e.target.closest(TAP_SKIP)) toggleActions(list, m);
      }
    }
    el = null;
    start = null;
  };
  ['pointerup', 'pointercancel'].forEach((t) => list.addEventListener(t, end));

  // The finger lifting after a long press must not also "click" (e.g. open the photo viewer).
  list.addEventListener('click', (e) => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } }, true);
  // Android fires "contextmenu" on long press: keep our sheet instead of the browser menu (links keep theirs: « Copier le lien »,
  // since a long press on a link does not open the sheet).
  list.addEventListener('contextmenu', (e) => { if (isTouch() && e.target.closest('.msg') && !e.target.closest('a')) e.preventDefault(); });
}

/**
 * Permanently erases the messages (and their media) deleted, or ephemeral and expired, for more than 30 days: each
 * device does it, once a day, so it doesn't depend on a moderator. Only the sender and the delegates may erase a
 * file: their messages are left to them, and a week later the server erases what remains (server/cleanup.mjs).
 */
export async function purgeExpired() {
  const day = `${state.cls.id}|${new Date().toISOString().slice(0, 10)}`;
  try { if (localStorage.getItem('cc-purge') === day) return; localStorage.setItem('cc-purge', day); } catch { /* ignore */ }
  const cutoff = Timestamp.fromMillis(Date.now() - 30 * 864e5);
  for (const ch of channelsFor()) {
    const [deleted, expired] = await Promise.all(['deleted_at', 'expire_at'].map((field) =>
      getDocs(query(sub(state.cls.id, ch), where(field, '<', cutoff), limit(100))).catch(() => null)));
    for (const d of [...(deleted?.docs || []), ...(expired?.docs || [])]) {
      const row = { ...plain(d), channel: ch };
      const payload = await decryptRow(row);
      if (!payload) continue;   // unreadable here: it may have a file nobody could find any more
      // A forwarded message points at the file of the original.
      if (payload.file?.id && !payload.fwd) {
        if (row.user_id !== state.me.id && !isDelegate()) continue;
        await deleteFileChunks(payload.file);
      }
      await deleteDoc(d.ref).catch(() => {});
    }
  }
}

export const decryptMessage = (row) => decryptRow(row);

async function decryptRow(row) {
  if (decrypted.get(row.id)) return decrypted.get(row.id);
  const key = state.classKeys.get(row.epoch);
  if (!key) { decrypted.set(row.id, null); return null; }
  try {
    // Written by another member: only known fields with the right types are kept.
    let payload = cleanPayload(await decryptJSON(key, row.iv, row.ciphertext, aadFor(row)));
    // In the announcements channel, members who aren't staff may only post a timetable alert (kind: 'alert'): the
    // rules can't see inside the ciphertext, so anything else hidden behind that flag is dropped here.
    if ((row.channel || channel) === 'announcements' && row.kind === 'alert') {
      payload = payload?.t === 'alert' ? { v: 1, t: 'alert', text: '', alert: payload.alert } : null;
    }
    decrypted.set(row.id, payload);
    return payload;
  } catch {
    decrypted.set(row.id, null);
    return null;
  }
}

async function fillBubble(el, row) {
  const payload = await decryptRow(row);
  // Now that the text is known: « Copier » joins the bar (and leaves it if the message can't be read).
  refreshActions(el);
  const bubble = el.querySelector('.bubble');
  if (!payload) {
    el.classList.add('locked');
    bubble.replaceChildren(h('span.locked-text', icon('lock'),
      state.classKeys.has(row.epoch) ? ' Message illisible (intégrité non vérifiée)' : ' Chiffré avec une clé que tu ne possèdes pas (encore)'));
    return;
  }
  el.classList.remove('locked');
  const parts = [];
  if (payload.t === 'alert') {
    const a = payload.alert;
    parts.push(h(`div.alert-card.alert-${a.kind}`,
      h('b', ALERTS[a.kind]), h('span', `${maskBad(a.subject)} · ${fmtDate(a.date)}`),
      a.kind === 'room' && a.room ? h('span', `Nouvelle salle : ${maskBad(a.room)}`) : null,
      a.note ? h('small', maskBad(a.note)) : null));
  } else if (payload.t === 'game') {
    parts.push(gameCard(payload.game));
  } else if (payload.t === 'quiz') {
    parts.push(quizCard(payload.quiz));
  } else if (payload.t === 'poll') {
    parts.push(renderPoll(row, payload));
  } else if (payload.t === 'sticker') {
    // 🤖 Pictures are checked again on arrival (a modified app could skip the sender's check).
    const img = h('img.sticker-img', { src: payload.img, alt: 'Sticker' });
    const box = h('div.mod-media', img);
    if (row.user_id !== state.me.id) shieldMedia(box, img, { key: `sticker:${row.id}`, report: () => openReport(row) });
    parts.push(box);
  } else if (payload.t === 'gif' && payload.gif) {
    // crossOrigin before src: GIPHY allows it, and the bot can only read a CORS-enabled picture.
    const img = h('img', { crossOrigin: 'anonymous', src: payload.gif.url, alt: maskBad(payload.gif.title || 'GIF'), loading: 'lazy' });
    const box = h('div.media.gif', { style: ratio(payload.gif) }, img, h('span.media-tag', 'GIF'));
    if (row.user_id !== state.me.id) shieldMedia(box, img, { key: `gif:${payload.gif.url}`, report: () => openReport(row) });
    parts.push(box);
  } else if (payload.t === 'audio' && payload.file) {
    parts.push(voicePlayer(payload.file, row.epoch));
  } else if ((payload.t === 'image' || payload.t === 'video') && payload.file) {
    parts.push(mediaEl(payload, row.epoch, row));
  }
  if (payload.text) {
    const text = h('div.text', linkify(maskBad(maskBanned(payload.text))));
    parts.push(text);
    // Formulas written as $…$ are drawn by KaTeX (text only, never HTML).
    if (payload.text.includes('$')) renderMath(text);
    // 🤖 Masked words, a threat, a request for photos, someone in distress: help card and « Signaler » for the reader.
    if (row.user_id !== state.me.id) { const chip = reportChip(payload.text, () => openReport(row)); if (chip) parts.push(chip); }
  }
  if (payload.fwd) parts.unshift(h('span.fwd-tag', `↪️ Transféré · message de ${memberName(payload.fwd.user_id)}`));
  bubble.classList.toggle('sticker-bubble', payload.t === 'sticker');
  if (isOnlyEmoji(payload.text) && parts.length === 1) bubble.classList.add('jumbo');
  // Quoted message (reply): tap to jump to the original.
  if (payload.reply?.id) {
    parts.unshift(h('button.reply-quote', { type: 'button', onclick: () => jumpTo(payload.reply.id) },
      h('b', memberName(payload.reply.user_id)), h('span', maskBad(String(payload.reply.text || '…').slice(0, 140)))));
  }
  bubble.classList.toggle('has-media', payload.t !== 'text');
  bubble.replaceChildren(...parts);
  // @pseudo mentions of me are highlighted.
  const me = state.me;
  el.classList.toggle('mentions-me', row.user_id !== me.id && !!payload.text
    && new RegExp(`@(${escapeRe(me.username)}|${escapeRe(me.display_name)})\\b`, 'i').test(payload.text));
}
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------ replies
let replyTo = null;
let replyBar;
function startReply(row) {
  const p = decrypted.get(row.id);
  const preview = payloadPreview(p);
  replyTo = { id: row.id, user_id: row.user_id, text: preview.slice(0, 120) };
  replyBar.replaceChildren(icon('reply'),
    h('div', h('b', `Réponse à ${memberName(row.user_id)}`), h('span', replyTo.text)),
    h('button.icon-btn', { type: 'button', title: 'Annuler la réponse', 'aria-label': 'Annuler la réponse', onclick: cancelReply }, '✕'));
  replyBar.hidden = false;
  root.classList.add('replying');
  textarea.focus();
}
function cancelReply() { replyTo = null; if (replyBar) replyBar.hidden = true; root?.classList.remove('replying'); }

// ------------------------------------------------------------ drafts (kept per channel on this device)
const draftKey = () => `cc-draft-${state.cls?.id}-${channel}`;
const saveDraft = () => { try { if (textarea.value.trim()) localStorage.setItem(draftKey(), textarea.value); else localStorage.removeItem(draftKey()); } catch { /* ignore */ } };
function restoreDraft() {
  let v = '';
  try { v = localStorage.getItem(draftKey()) || ''; } catch { /* ignore */ }
  textarea.value = v;
  textarea.style.height = 'auto';
  if (v) textarea.style.height = Math.min(textarea.scrollHeight, 160) + 'px';
}

// ------------------------------------------------------------ fun details
/** Confetti burst from an element (🎉 messages). */
function confetti(from) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = from.getBoundingClientRect();
  const colors = ['#7c5cff', '#00d4ff', '#ff4fd8', '#ffcf6b', '#3dffa8'];
  const box = h('div.confetti', { style: { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' } });
  for (let i = 0; i < 28; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = 60 + Math.random() * 110;
    box.append(h('i', { style: {
      background: colors[i % colors.length], '--x': Math.cos(a) * d + 'px', '--y': Math.sin(a) * d - 40 + 'px',
      '--r': Math.random() * 720 - 360 + 'deg', animationDelay: Math.random() * 80 + 'ms',
    } }));
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 1400);
}
const isParty = (p) => !!p?.text && /🎉|🥳/.test(p.text) && p.text.length <= 40;

/** Heart burst on double tap. */
function heartBurst(el) {
  const b = el.querySelector('.bubble');
  if (!b) return;
  const heart = h('span.heart-burst', '❤️');
  b.append(heart);
  setTimeout(() => heart.remove(), 900);
}
function doubleTapLove(el) {
  const row = el._row;
  heartBurst(el);
  navigator.vibrate?.(8);
  // Like Instagram: a double tap only ever adds the heart (use the reaction chip to remove it).
  if (row.reactions?.[state.me.id] !== '❤️') react(row, '❤️');
}

function redecryptFailed() {
  for (const el of list.querySelectorAll('.msg.locked')) {
    decrypted.delete(el._row.id);
    fillBubble(el, el._row);
  }
}

const ratio = ({ w, h: hh }) => (w && hh ? { aspectRatio: `${w} / ${hh}`, width: Math.min(320, w) + 'px' } : {});

const mediaObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    mediaObserver.unobserve(e.target);
    e.target._load?.();
  }
}, { rootMargin: '300px' });

export const mediaBox = (payload, epoch, row) => mediaEl(payload, epoch, row);
function mediaEl({ t, file, blur }, epoch, row = null) {
  const box = h(`div.media.loading${t === 'video' ? '.video' : ''}`, { style: ratio(file) },
    h('div.media-lock', icon('lock'), h('small', `${t === 'video' ? 'Vidéo' : 'Image'} chiffrée · ${fmtSize(file.size || 0)}`)));
  // Blurred by the sender (or by my display settings) until tapped.
  if (blur || document.body.classList.contains('blur-media')) {
    box.classList.add('blurred');
    box.addEventListener('click', (e) => {
      if (!box.classList.contains('blurred')) return;
      e.stopPropagation();
      e.preventDefault();
      box.classList.remove('blurred');
    }, true);
  }
  box._load = async () => {
    try {
      let url = mediaCache.get(file.id);
      if (!url) {
        const plainBytes = await downloadDecrypted(file, state.classKeys.get(epoch));
        url = URL.createObjectURL(new Blob([plainBytes], { type: safeMime(file.mime, [t]) }));
        mediaCache.set(file.id, url);
      }
      const media = t === 'video'
        ? h('video', { src: url, controls: true, playsInline: true, preload: 'metadata' })
        : h('img', { src: url, alt: file.name || 'image', onclick: () => openLightbox(url) });
      box.classList.remove('loading');
      box.replaceChildren(media);
      if (file.mime === 'image/gif') box.append(h('span.media-tag', 'GIF'));
      // 🤖 Checked again on this device once decrypted and visible (verdict cached by file id). My own pictures were
      // checked before they left: no second pass.
      if (row?.user_id !== state.me.id) shieldMedia(box, media, { key: `file:${file.id}`, report: row ? () => openReport(row) : null });
    } catch (err) {
      console.warn(err);
      box.classList.remove('loading');
      box.classList.add('error');
      box.replaceChildren(h('div.media-lock', icon('lock'), h('small', 'Média indisponible')));
    }
  };
  mediaObserver.observe(box);
  return box;
}

function openLightbox(url) {
  const lb = $('.lightbox');
  lb.querySelector('img').src = url;
  lb.hidden = false;
  requestAnimationFrame(() => lb.classList.add('open'));
  const close = () => { lb.classList.remove('open'); setTimeout(() => { lb.hidden = true; }, 250); };
  lb.onclick = close;
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
}

/** Adds date separators and collapses consecutive messages from the same author. */
function regroup(only) {
  const items = only ? [only] : [...list.children];
  for (const el of items) {
    if (!el.classList.contains('msg')) continue;
    let prev = el.previousElementSibling;
    while (prev && !prev.classList.contains('msg')) prev = prev.previousElementSibling;
    const ts = Number(el.dataset.ts);
    const sameDay = prev && new Date(Number(prev.dataset.ts)).toDateString() === new Date(ts).toDateString();
    const cont = prev && sameDay && prev.dataset.user === el.dataset.user && ts - Number(prev.dataset.ts) < GROUP_MS;
    el.classList.toggle('cont', !!cont);
    const sep = el.previousElementSibling?.classList.contains('day-sep') ? el.previousElementSibling : null;
    if (!sameDay && !sep) el.before(h('div.day-sep', h('span', fmtDay(ts))));
    if (sameDay && sep) sep.remove();
  }
}

// ------------------------------------------------------------ pinned
async function renderPinned(rows) {
  rows = rows.filter((r) => !r.deleted_at);
  if (!rows.length) { pinnedBar.hidden = true; return; }
  rows.sort((a, b) => b.created_at - a.created_at);
  const items = await Promise.all(rows.map(async (r) => {
    const p = await decryptRow(r);
    const preview = payloadPreview(p);
    return h('button.pinned-item', { onclick: () => jumpTo(r.id) },
      icon('pin'), h('b', memberName(r.user_id)), h('span', preview.slice(0, 140)));
  }));
  pinnedBar.replaceChildren(h('div.pinned-label', 'Épinglé'), ...items);
  pinnedBar.hidden = false;
}

/** Scrolls to a message, loading older history if needed (search results, pinned list). */
export async function reveal(id) {
  for (let i = 0; i < 12 && !list.querySelector(`[data-id="${id}"]`) && oldestSnap && !$('.load-more', root).hidden; i++) await loadOlder();
  jumpTo(id);
}

function jumpTo(id) {
  const el = list.querySelector(`[data-id="${id}"]`);
  if (!el) return toast('Message trop ancien : charge plus d\'historique');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

// ------------------------------------------------------------ sending
/**
 * Posts an encrypted message in a channel. `extra` = plain fields allowed by the rules (e.g. kind: 'alert').
 * 🤖 Every text of the payload goes through the moderation bot first (thread replies, polls, forwards, wheel,
 * alerts, quiz…), unless the caller already asked it (`checked`). A quoted reply is masked, never blocked.
 */
export async function postTo(ch, payload, extra = {}, { checked = false } = {}) {
  if (!checked) await mustPass(payload);
  if (typeof payload.reply?.text === 'string') payload = { ...payload, reply: { ...payload.reply, text: maskBad(payload.reply.text) } };
  const key = currentKey();
  if (!key) throw new Error('Clé de la classe pas encore reçue. Attends qu\'un membre en ligne te la transmette.');
  const epoch = state.cls.key_epoch;
  const ref = doc(sub(state.cls.id, ch));
  const enc = await encryptJSON(key, payload, aadFor({ epoch, user_id: state.me.id, channel: ch }));
  decrypted.set(ref.id, payload);
  // The rate document lets the security rules enforce one message per second (anti-spam).
  const batch = writeBatch(db);
  batch.set(ref, { user_id: state.me.id, epoch, iv: enc.iv, ciphertext: enc.ciphertext, pinned: false, created_at: serverTimestamp(), ...extra });
  batch.set(sub(state.cls.id, 'rate', state.me.id), { last: serverTimestamp(), id: `${ch}/${ref.id}` });
  try {
    await batch.commit();
  } catch (err) {
    if (err.code === 'permission-denied') throw new Error('Doucement ! Un message par seconde maximum.');
    throw err;
  }
  // stats.js decides from the payload: a message, a voice message (≥ 2 s) or nothing (forwarded, sticker, GIF, alert, wheel…).
  emit('activity', { type: 'messages', key: ref.id, payload });
  return ref.id;
}
/** Posts in the open channel (ephemeral if that mode is on). */
const postPayload = (payload, extra = {}, opts = {}) => postTo(channel, payload,
  compose.ephemeral ? { ...extra, expire_at: Timestamp.fromMillis(Date.now() + 24 * 3600e3) } : extra, opts);
export const sendPayload = postPayload;
export const sendFile = (file) => sendFileImpl(file);

async function sendText() {
  const text = textarea.value.trim();
  if (!text) return;
  if (isMuted()) return toast(`🔇 Tu es en sourdine jusqu'à ${fmtTime(state.me.muted_until)}`, 'error');
  const bad = bannedIn(text);
  if (bad) return toast(`Ce message contient un mot interdit par les délégués : « ${bad} »`, 'error');
  const wait = compose.edit ? 0 : slowSeconds() * 1000 - (Date.now() - lastSent);
  if (wait > 0) return toast(`Mode lent : attends encore ${Math.ceil(wait / 1000)} s`, 'error');
  // 🤖 Names the problem, nudges before vulgar words or personal data, help card when needed, pause after repeats.
  if (!(await allowText(text, { repeat: !compose.edit }))) return;
  if (compose.edit) return saveEdit(text);
  const prevSent = lastSent;
  lastSent = Date.now();
  const reply = replyTo;
  textarea.value = '';
  textarea.style.height = 'auto';
  cancelReply();
  saveDraft();
  try {
    await postPayload({ v: 1, t: 'text', text, ...(reply ? { reply } : {}) }, {}, { checked: true });
    rememberSent(text);
    launchRocket();
    play('send');
    textEgg(text);
    if (text.startsWith('💬 Question du jour')) emit('activity', { type: 'qotd', text });
  } catch (err) {
    lastSent = prevSent;
    textarea.value = text;
    if (reply) { replyTo = reply; replyBar.hidden = false; root.classList.add('replying'); }
    saveDraft();
    toastError(err);
  }
}

/** Saves the edited text of my message: same key epoch and author, so the others can still decrypt it. */
async function saveEdit(text) {
  const row = compose.edit;
  const old = decrypted.get(row.id);
  const key = state.classKeys.get(row.epoch);
  if (!old || !key) return toast('Ce message ne peut plus être modifié', 'error');
  if (Date.now() - row.created_at >= EDIT_MS) { cancelEdit(); return toast('Trop tard : un message se modifie pendant 15 minutes', 'error'); }
  const payload = { ...old, text };
  try {
    const enc = await encryptJSON(key, payload, aadFor(row));
    await updateDoc(doc(sub(state.cls.id, row.channel), row.id), { iv: enc.iv, ciphertext: enc.ciphertext, edited_at: serverTimestamp() });
    decrypted.set(row.id, payload);
    compose.edit = null;
    textarea.value = '';
    textarea.style.height = 'auto';
    renderModes();
    restoreDraft();
  } catch (err) { toastError(err); }
}

/** Little rocket taking off from the send button. */
function launchRocket() {
  const btn = $('.send-btn', root);
  const r = btn?.getBoundingClientRect();
  if (!r || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rocket = h('span.rocket-fly', { style: { left: `${r.left + r.width / 2 - 11}px`, top: `${r.top - 6}px` } }, '🚀');
  document.body.append(rocket);
  setTimeout(() => rocket.remove(), 950);
}

/** Voice message: encrypted and uploaded like a photo, then posted (as a reply if one is being written). */
async function sendVoice(blob, seconds) {
  const key = currentKey();
  if (!key) return toast('Clé de la classe pas encore reçue', 'error');
  if (!navigator.onLine) return toast('Hors ligne : réessaie une fois le réseau revenu', 'error');
  const reply = replyTo;
  cancelReply();
  const pending = h('div.msg.mine.pending', h('div.msg-avatar'), h('div.msg-body',
    h('div.bubble', h('div.upload', h('div.spinner'), h('div.upload-info', h('span', 'Envoi du message vocal chiffré…'))))));
  list.append(pending);
  scrollToBottom(true);
  try {
    const desc = await uploadEncrypted(new File([blob], 'message-vocal', { type: blob.type }), key);
    await postPayload({ v: 1, t: 'audio', file: { ...desc, duration: seconds }, ...(reply ? { reply } : {}) });
  } catch (err) {
    toastError(err);
  } finally {
    pending.remove();
  }
}

async function sendFileImpl(original) {
  const kind = original.type.startsWith('video/') ? 'video' : original.type.startsWith('image/') ? 'image' : null;
  if (!kind) return toast('Seules les images, GIFs et vidéos sont acceptés', 'error');
  // SVG images can contain code: refused (a photo or a screenshot works).
  if (/svg|xml/i.test(original.type)) return toast('Les images SVG ne sont pas acceptées : envoie une photo (JPG, PNG…)', 'error');
  if (!navigator.onLine) return toast('Hors ligne : les images et vidéos s\'envoient une fois le réseau revenu', 'error');
  const key = currentKey();
  if (!key) return toast('Clé de la classe pas encore reçue', 'error');

  const label = h('span', `Préparation de ${original.name}…`);
  const bar = h('i');
  const pending = h('div.msg.mine.pending', h('div.msg-avatar'), h('div.msg-body',
    h('div.bubble', h('div.upload', h('div.spinner'), h('div.upload-info', label, h('div.upload-bar', bar))))));
  list.append(pending);
  scrollToBottom(true);
  try {
    const file = kind === 'image' ? await compressImage(original) : original;
    if (file.size > MAX_FILE) throw new Error(`Fichier trop lourd (${fmtSize(file.size)}, 15 Mo max)`);
    // 🤖 Photos, every frame of a GIF and frames of a video are checked for nudity on this device before anything is
    // sent. « Borderline » pictures go out blurred until tapped.
    label.textContent = kind === 'video' ? '🤖 Vérification de la vidéo…' : '🤖 Vérification de la photo…';
    // The bytes that will really be sent are the ones checked (and the compressed copy is quicker to read).
    const verdict = await mediaOk(file);
    if (!verdict) return;
    const dims = await mediaSize(file, kind);
    label.textContent = 'Chiffrement…';
    const desc = await uploadEncrypted(file, key, (p) => {
      label.textContent = `Envoi chiffré… ${Math.round(p * 100)} %`;
      bar.style.width = p * 100 + '%';
    });
    mediaCache.set(desc.id, URL.createObjectURL(file));
    // A file name is shown as alt text and in reports: its vulgar words are starred.
    await postPayload({ v: 1, t: kind, file: { ...desc, name: maskBad(original.name.slice(0, 120)), ...dims }, ...(compose.blur || verdict.blur ? { blur: true } : {}) });
  } catch (err) {
    toastError(err);
  } finally {
    pending.remove();
  }
}

async function mediaSize(file, kind) {
  try {
    if (kind === 'image') {
      const bmp = await createImageBitmap(file);
      const out = { w: bmp.width, h: bmp.height };
      bmp.close();
      return out;
    }
    return await new Promise((resolve) => {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.onloadedmetadata = () => { resolve({ w: v.videoWidth, h: v.videoHeight }); URL.revokeObjectURL(v.src); };
      v.onerror = () => resolve({});
      v.src = URL.createObjectURL(file);
    });
  } catch { return {}; }
}

// ------------------------------------------------------------ pickers
function togglePopover(sel) {
  const pop = $(sel, root);
  const show = pop.hidden;
  closePopovers();
  pop.hidden = !show;
  if (show && sel === '.gif-pop') { $('.gif-search', pop).focus(); if (!pop.dataset.loaded) searchGifs(''); }
}
function closePopovers() { root.querySelectorAll('.popover').forEach((p) => { p.hidden = true; }); }

function buildEmojiPicker() {
  const pop = $('.emoji-pop', root);
  pop.append(...EMOJIS.map((e) => h('button', { type: 'button', onclick: () => {
    const { selectionStart: s, selectionEnd: en, value } = textarea;
    textarea.value = value.slice(0, s) + e + value.slice(en);
    textarea.selectionStart = textarea.selectionEnd = s + e.length;
    textarea.focus();
  } }, e)));
}

function buildGifPicker() {
  const input = $('.gif-search', root);
  let timer;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => searchGifs(input.value), 350); });
}

async function searchGifs(term) {
  const pop = $('.gif-pop', root);
  const grid = $('.gif-grid', pop);
  pop.dataset.loaded = '1';
  if (!GIPHY_API_KEY) {
    $('.gif-search', pop).hidden = true;
    grid.replaceChildren(h('p.muted.small', 'Recherche désactivée : ajoute une clé GIPHY dans js/config.js. Tu peux quand même importer un GIF.'));
    return;
  }
  grid.replaceChildren(h('div.spinner'));
  try {
    const endpoint = term.trim() ? 'search' : 'trending';
    const params = new URLSearchParams({ api_key: GIPHY_API_KEY, q: term.trim(), limit: '24', rating: 'pg-13', lang: 'fr' });
    const res = await fetch(`https://api.giphy.com/v1/gifs/${endpoint}?${params}`);
    const json = await res.json();
    const items = (json.data || []).map((g) => ({
      preview: g.images?.fixed_width_small?.url, url: g.images?.downsized_medium?.url || g.images?.original?.url,
      w: Number(g.images?.original?.width) || 0, h: Number(g.images?.original?.height) || 0, title: g.title,
    })).filter((g) => g.url && g.preview);
    grid.replaceChildren(...items.map((g) => h('button.gif-item', { type: 'button', onclick: async () => {
      closePopovers();
      try { await postPayload({ v: 1, t: 'gif', gif: { url: g.url, w: g.w, h: g.h, title: g.title } }); } catch (err) { toastError(err); }
    } }, h('img', { src: g.preview, alt: g.title, loading: 'lazy' }))));
    if (!items.length) grid.replaceChildren(h('p.muted.small', 'Aucun résultat'));
  } catch {
    grid.replaceChildren(h('p.muted.small', 'Recherche GIF indisponible'));
  }
}

// ------------------------------------------------------------ typing & misc
function showTyping(id) {
  if (id === state.me.id || !state.members.has(id)) return;
  clearTimeout(typingTimers.get(id));
  typingTimers.set(id, setTimeout(() => { typingTimers.delete(id); renderTyping(); }, 3500));
  renderTyping();
}
function renderTyping() {
  const ids = [...typingTimers.keys()];
  const names = ids.map(memberName);
  const el = $('.typing', root);
  const who = names.length === 1 ? `${names[0]} écrit…`
    : names.length === 2 ? `${names[0]} et ${names[1]} écrivent…`
      : `${names[0]}, ${names[1]} et ${names.length - 2} autre${names.length > 3 ? 's' : ''} écrivent…`;
  el.replaceChildren(names.length ? h('span.typing-pill',
    h('span.typing-avatars', ids.slice(0, 3).map((id) => avatar(state.members.get(id), 20))),
    h('i.dots', h('b'), h('b'), h('b')), h('span', who)) : '');
}

function setUnread(n) {
  unread = n;
  const badge = document.querySelector('[data-badge="chat"]');
  badge.textContent = n ? (n > 99 ? '99+' : n) : '';
  document.title = n ? `(${n}) Class Connect` : 'Class Connect';
  // Number on the installed app's icon (home screen / taskbar).
  try { if (n) navigator.setAppBadge?.(n)?.catch?.(() => {}); else navigator.clearAppBadge?.()?.catch?.(() => {}); } catch { /* unsupported */ }
}

const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
function scrollToBottom(smooth) {
  requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
}
const isOnlyEmoji = (s) => !!s && s.length <= 12 && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u.test(s) && !/\d/.test(s);
