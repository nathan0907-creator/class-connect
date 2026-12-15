// XP, daily streak, badges and weekly challenges (the class companion lives in pets.js). Counters are kept per member in stats/{uid}
// (written only by that member): it's a game between classmates, not a grade.
//
// Anti-glitch (design/specs/xp-audit-verifie.md):
// - every activity is judged HERE, on the device, before it earns anything: daily cap, minimum gap, "only once" keys
//   (a message, a poll, a game… never pays twice, not even from another tab). Nothing of the content is kept or sent:
//   only counters (a short fingerprint of the last text, to notice the same message twice, stays on this device);
// - what is earned waits in localStorage (offline, reload, closed tab), then a TRANSACTION adds it to the SERVER copy of
//   stats/{uid} (never over a stale cache: two phones no longer erase each other's XP), one tab at a time;
// - firestore.rules bounds what a modified app could still write: +300 XP per write, 1 000 per day, one write every 3 s,
//   the same daily caps per activity, day / week / streak by the server's clock, badges matching the counters.
// Other modules: emit('activity', 'cards') (old form, still works) or emit('activity', { type, key, ...facts }) — see earn().
import { onSnapshot, doc, runTransaction, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db, sub, plain } from './fb.js';
import { state, on, emit } from './state.js';
import { h, toast } from './ui.js';
import {
  dayIndex, weekIndex, utcDay, serverNow, serverOffset, setServerOffset, challengesOfWeek, challengesOfTheWeek, questionOfDay,
} from './daily.js';
import { play } from './sounds.js';

/**
 * Per activity: XP earned, daily cap, minimum gap between two counted ones (ms), and whether its "only once" keys are
 * per day (daily) or for good. Legitimate maximum: 144 XP of activities + 35 (visit) + 150 (3 challenges) = 329 < 1 000.
 * ⚠️ Keep `xp` and `cap` identical in firestore.rules (match /stats/{userId}: the paid() calls in counted()).
 */
export const RULES = {
  // The owner's rule: every way of earning XP counts at most 2 times a day (same caps in firestore.rules).
  messages: { xp: 2, cap: 2, gap: 8000 },
  voice: { xp: 5, cap: 2, gap: 8000 },
  reactions: { xp: 1, cap: 2, gap: 3000 },
  votes: { xp: 3, cap: 2, gap: 3000 },
  qotd: { xp: 10, cap: 1, gap: 0, daily: true },
  compliments: { xp: 10, cap: 2, gap: 60000, daily: true },
  quizzes: { xp: 15, cap: 2, gap: 20000 },
  games: { xp: 10, cap: 2, gap: 10000 },
  cards: { xp: 1, cap: 2, gap: 1000, daily: true },
  pomodoros: { xp: 20, cap: 2, gap: 4 * 60000 },
};
export const XP = Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, r.xp]));
const COUNTERS = Object.keys(RULES);
/** Limits of firestore.rules: XP per write, on the first write (create), per day; ms between two writes (rules: 3 s);
 *  daily visit (+5, plus the streak up to +30); weekly challenge; highest XP; kinds of activities counted and badges
 *  added by one write (so that the rules stay under Firestore's 1 000 expressions per request; the rest goes with the
 *  next write). */
export const LIMITS = { write: 300, create: 100, day: 1000, gap: 3500, visit: 5, streakBonus: 30, challenge: 50, max: 10000000,
  kinds: 2, badges: 1 };

export const BADGES = [
  { id: 'first', emoji: '🚀', name: 'C\'est parti', text: 'Premier message', ok: (t) => t.messages >= 1 },
  { id: 'chatty', emoji: '💬', name: 'Bavard', text: '30 messages', ok: (t) => t.messages >= 30 },
  { id: 'legend', emoji: '🌟', name: 'Légende du chat', text: '200 messages', ok: (t) => t.messages >= 200 },
  { id: 'voice', emoji: '🎤', name: 'Au micro', text: 'Premier vocal', ok: (t) => t.voice >= 1 },
  { id: 'react', emoji: '❤️', name: 'Réactif', text: '20 réactions', ok: (t) => t.reactions >= 20 },
  { id: 'voter', emoji: '🗳️', name: 'Citoyen', text: '10 votes à des sondages', ok: (t) => t.votes >= 10 },
  { id: 'thinker', emoji: '🤔', name: 'Philosophe', text: '10 questions du jour', ok: (t) => t.qotd >= 10 },
  { id: 'kind', emoji: '💐', name: 'Bienveillant', text: '5 compliments', ok: (t) => t.compliments >= 5 },
  { id: 'reviser', emoji: '📚', name: 'Révisionniste', text: '10 quiz de révision', ok: (t) => t.quizzes >= 10 },
  { id: 'gamer', emoji: '🎮', name: 'Joueur', text: '10 parties de mini-jeux', ok: (t) => t.games >= 10 },
  { id: 'memory', emoji: '🐘', name: 'Mémoire d\'éléphant', text: '40 flashcards', ok: (t) => t.cards >= 40 },
  { id: 'focus', emoji: '🍅', name: 'Concentré', text: '5 sessions « on révise ensemble »', ok: (t) => t.pomodoros >= 5 },
  { id: 'streak7', emoji: '🔥', name: 'Semaine de feu', text: '7 jours d\'affilée', ok: (t, s) => s.best_streak >= 7 },
  { id: 'streak30', emoji: '⚡', name: 'Inarrêtable', text: '30 jours d\'affilée', ok: (t, s) => s.best_streak >= 30 },
  { id: 'xp1000', emoji: '💎', name: 'Expert', text: '1 000 XP', ok: (t, s) => s.xp >= 1000 },
  { id: 'xp10000', emoji: '👑', name: 'Champion', text: '10 000 XP', ok: (t, s) => s.xp >= 10000 },
];
const LEVELS = [0, 100, 300, 700, 1500, 3000, 6000, 10000, 16000, 25000];
export const levelOf = (xp) => { let l = 0; while (l + 1 < LEVELS.length && xp >= LEVELS[l + 1]) l++; return l + 1; };

const LABELS = {
  messages: 'les messages', voice: 'les vocaux', reactions: 'les réactions', votes: 'les votes', qotd: 'la question du jour',
  compliments: 'les compliments', quizzes: 'les quiz de révision', games: 'les jeux', cards: 'les flashcards', pomodoros: 'les sessions de révision',
};

// ------------------------------------------------------------ pure logic (tested in tests/xp.test.mjs)
const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
/** Only the known counters, as positive integers. */
const counts = (m) => {
  const out = {};
  for (const k of COUNTERS) if (n(m?.[k])) out[k] = n(m[k]);
  return out;
};
/** Characters really typed (spaces don't count, an emoji counts for one). */
const visible = (text) => [...String(text ?? '').replace(/\s/g, '')].length;
/** Short fingerprint of a text (FNV-1a): enough to notice the same message twice, without keeping the message. */
function fingerprint(text) {
  let x = 0x811c9dc5;
  for (const ch of String(text).trim().toLowerCase()) { x ^= ch.codePointAt(0); x = Math.imul(x, 0x01000193) >>> 0; }
  return x.toString(36);
}

/** What a chat message earns: 'messages', 'voice' or null (forwarded, sticker, GIF, game / quiz invitation, timetable
 *  alert, result of the wheel, fewer than 3 characters, voice message shorter than 2 s). */
export function classifyMessage(payload) {
  if (!payload || typeof payload !== 'object' || payload.fwd) return null;
  if (['sticker', 'gif', 'game', 'quiz', 'alert'].includes(payload.t)) return null;
  if (payload.t === 'audio') return Number(payload.file?.duration) >= 2 ? 'voice' : null;
  if (payload.t === 'text') {
    const text = String(payload.text ?? '');
    return visible(text) >= 3 && !text.startsWith('🎡 La roue a choisi') ? 'messages' : null;
  }
  return 'messages';   // photo, video, drawing, poll…
}

/** A real answer to the question of the day: it quotes one of `questions` and adds at least 10 characters of its own. */
export function qotdAnswer(text, questions) {
  const s = String(text ?? '');
  if (!s.startsWith('💬 Question du jour')) return false;
  return questions.some((q) => {
    const at = q ? s.indexOf(q) : -1;
    return at >= 0 && visible(s.slice(at + q.length).replace(/^[\s»"”—–:-]+/, '')) >= 10;
  });
}

/**
 * What callers send, as one event { type, ...facts }: emit('activity', 'cards') (old form), emit('activity', { type, key,
 * ...facts }) or earn(type, facts). A chat message is passed whole as `payload`: its kind decides what it earns
 * (see classifyMessage); its text is only looked at here, never kept. Null when nothing can be earned.
 */
export function prepare(detail, meta) {
  let ev = typeof detail === 'string' ? { ...meta, type: detail }
    : detail && typeof detail === 'object' ? { ...detail, ...meta } : null;
  if (!ev || typeof ev.type !== 'string') return null;
  if (ev.payload) {
    const { payload, ...rest } = ev;
    const type = classifyMessage(payload);
    if (!type) return null;
    ev = { ...rest, type, text: payload.t === 'text' ? String(payload.text ?? '') : undefined, duration: payload.file?.duration };
  }
  return RULES[ev.type] ? ev : null;
}

/** What this device counted (shared by its tabs through localStorage). pending = earned, not written yet. */
export const newLedger = () => ({ v: 1, day: 0, n: {}, last: {}, keys: {}, pending: {}, sig: '', pruned: 0 });
const KEEP_DAYS = 120;   // "only once" keys are forgotten after that (nobody reopens a game or a poll that old)
const MAX_KEYS = 3000;
const MAX_PENDING = 1000;
function prune(ledger, day) {
  const keys = Object.entries(ledger.keys);
  if (keys.length <= MAX_KEYS && ledger.pruned === day) return;
  ledger.pruned = day;
  // A per-day key ("…@day": flashcards, compliments, question of the day) is useless once its day is over: dropping it
  // keeps the 3 000 places for the keys "for good" (polls, games…), 100 flashcards a day would push them out otherwise.
  const keep = ([key, d]) => (key.endsWith(`@${d}`) ? d >= day : d >= day - KEEP_DAYS);
  ledger.keys = Object.fromEntries(keys.filter(keep).sort((a, b) => b[1] - a[1]).slice(0, MAX_KEYS));
}

/**
 * Does this activity earn XP? Pure: `ledger` (see newLedger) is updated only when it does.
 * `ev` comes from prepare(). Facts the callers may give: key (counted only once: message / poll / game id…), own (my own
 * message or poll), first (false: a changed reaction or vote), again (a flashcard seen again after « Pas su »), played
 * (false: a game or a quiz I did not really play), moves, text, duration (s), to (compliment), score + total + ms (revision
 * quiz), present + focus (ms in a Pomodoro). `now`: this device's clock (only for the gaps), `day`: dayIndex().
 * @returns {string|null} null when counted, otherwise why not: 'type', 'own', 'again', 'short', 'score', 'fast', 'repeat',
 *   'dup' (already counted), 'cap' (daily cap reached), 'cooldown' (too soon after the previous one), 'full' (queue full).
 */
export function judge(ledger, ev, now = Date.now(), day = dayIndex()) {
  const t = ev?.type;
  const rule = RULES[t];
  if (!rule) return 'type';
  if (ledger.day !== day) { ledger.day = day; ledger.n = {}; prune(ledger, day); }   // a new day: the caps start again
  if (ev.own) return 'own';
  if (ev.first === false || ev.again || ev.played === false) return 'again';
  if (t === 'messages' && ev.text != null && visible(ev.text) < 3) return 'short';
  if (t === 'voice' && ev.duration != null && !(Number(ev.duration) >= 2)) return 'short';
  if (t === 'qotd' && ev.text != null && !qotdAnswer(ev.text, [questionOfDay(day), questionOfDay(day - 1)])) return 'short';
  if (t === 'games' && ev.moves != null && !(Number(ev.moves) >= 2)) return 'short';
  if (t === 'pomodoros' && Number(ev.focus) > 0 && ev.present != null && !(Number(ev.present) >= 0.9 * Number(ev.focus))) return 'short';
  if (t === 'quizzes' && Number(ev.total) > 0) {
    if (ev.score != null && !(Number(ev.score) / Number(ev.total) >= 0.5)) return 'score';
    if (ev.ms != null && !(Number(ev.ms) >= 3000 * Number(ev.total))) return 'fast';
  }
  const sig = t === 'messages' && ev.text != null ? fingerprint(ev.text) : '';
  if (sig && sig === ledger.sig) return 'repeat';
  let key = ev.key != null && ev.key !== '' ? `${t}:${ev.key}` : null;
  if (t === 'qotd') key = 'qotd';
  if (t === 'compliments' && ev.to) key = `compliments:${ev.to}`;
  if (key && rule.daily) key += `@${day}`;
  if (key && ledger.keys[key] != null) return 'dup';
  if (n(ledger.n[t]) >= rule.cap) return 'cap';
  const since = now - (ledger.last[t] || 0);
  if (since >= 0 && since < rule.gap) return 'cooldown';   // (a clock put back in time doesn't block for hours)
  if (COUNTERS.reduce((sum, k) => sum + n(ledger.pending[k]), 0) >= MAX_PENDING) return 'full';
  ledger.n[t] = n(ledger.n[t]) + 1;
  ledger.last[t] = now;
  if (key) ledger.keys[key] = day;
  if (sig) ledger.sig = sig;
  ledger.pending[t] = n(ledger.pending[t]) + 1;
  prune(ledger, day);
  return null;
}

/**
 * The next stats document, from the SERVER copy `cur` (null when there is none yet) and the waiting activities `pending`
 * ({ messages: 3, … }), within the limits of firestore.rules. Pure.
 * `at` = { day: dayIndex(), week: weekIndex(), uday: utcDay() }: uday is the server's UTC day, used to bring back a day
 * stored in the future (wrong clock), as the rules allow.
 * Returns { doc, write, gain, used, dropped, rest, visit, challenges, badges, levelUp }: `used` and `dropped` leave the
 * queue (dropped = over the daily cap, e.g. already reached on another device), `rest` waits for the next write.
 */
export function planWrite(cur, pending, { day, week, uday }) {
  const isNew = !cur;
  const s = {
    xp: n(cur?.xp), streak: n(cur?.streak), best: n(cur?.best_streak), last: n(cur?.last_day), week: n(cur?.week),
    w: counts(cur?.w), total: counts(cur?.total), today: counts(cur?.today),
    badges: Array.isArray(cur?.badges) ? cur.badges : [], xpDay: n(cur?.xp_day), dayXp: n(cur?.day_xp),
  };
  const ahead = (x) => x > uday + 1;   // a day stored in the future, beyond what the time zones explain
  // Daily limits are counted on today's number (or on a later one another device already stored, if plausible).
  const xpDay = s.xpDay > day && !ahead(s.xpDay) ? s.xpDay : day;
  const same = !isNew && s.xpDay === xpDay;
  const dayXp = same ? s.dayXp : 0;
  const today = same ? { ...s.today } : {};
  // (and never past the highest XP: the rules want every counted activity paid for, see counted() in firestore.rules)
  const budget = Math.max(0, Math.min(isNew ? LIMITS.create : LIMITS.write, LIMITS.day - dayXp, LIMITS.max - s.xp));
  let gain = 0;

  // Daily visit: +5 XP (+1 per day of streak, up to +30); the streak goes on only from yesterday.
  let { streak, best, last } = s;
  let visit = 0;
  if (last < day || (ahead(last) && !ahead(day))) {
    streak = last === day - 1 ? streak + 1 : 1;
    best = Math.max(best, streak);
    last = day;
    visit = Math.min(LIMITS.visit + Math.min(streak, LIMITS.streakBonus), budget);
    gain += visit;
  }

  // Weekly challenges: a new week starts again from zero (a week stored in the future is brought back too).
  let wk = s.week;
  let w = { ...s.w };
  if (isNew || week > s.week || s.week > Math.floor((uday + 3) / 7)) { wk = week; w = {}; }
  const challenges = challengesOfWeek(wk);
  const total = { ...s.total };
  const used = {};
  const dropped = {};
  const rest = {};
  const done = [];
  for (const t of COUNTERS) {
    let left = n(pending?.[t]);
    while (left > 0) {
      if (n(today[t]) >= RULES[t].cap) { dropped[t] = left; left = 0; break; }
      if (!used[t] && Object.keys(used).length >= LIMITS.kinds) break;   // a kind more: next write
      const w2 = { ...w, [t]: n(w[t]) + 1 };
      const newly = challenges.filter((c) => !c.check(w) && c.check(w2));
      const add = RULES[t].xp + newly.length * LIMITS.challenge;
      if (gain + add > budget) break;   // for the next write (or tomorrow)
      gain += add;
      w = w2;
      done.push(...newly);
      today[t] = n(today[t]) + 1;
      total[t] = n(total[t]) + 1;
      used[t] = n(used[t]) + 1;
      left--;
    }
    if (left > 0) rest[t] = left;
  }

  const xp = Math.min(s.xp + gain, LIMITS.max);
  const next = { xp, streak, best_streak: best, last_day: last, week: wk, w, total, today, badges: [], xp_day: xpDay, day_xp: dayXp + xp - s.xp };
  // Badges recomputed (a forged one goes), but at most LIMITS.badges new ones per write (the next write adds the others).
  const earned = BADGES.filter((b) => b.ok(total, next)).map((b) => b.id);
  const fresh = earned.filter((id) => !s.badges.includes(id)).slice(0, LIMITS.badges);
  next.badges = earned.filter((id) => s.badges.includes(id) || fresh.includes(id));
  const write = isNew || xp !== s.xp || last !== s.last || streak !== s.streak || wk !== s.week || xpDay !== s.xpDay
    || next.badges.join() !== s.badges.join() || Object.keys(used).length > 0;
  return {
    doc: next, write, gain: xp - s.xp, used, dropped, rest, visit, challenges: done,
    badges: next.badges.filter((id) => !s.badges.includes(id)), levelUp: s.xp > 0 && levelOf(xp) > levelOf(s.xp),
  };
}

// ------------------------------------------------------------ on this device
export let allStats = new Map();   // uid -> stats
let unsub = null;
let timer = null;
let ticker = null;
let flushing = null;
let again = false;
let firstWaiting = 0;   // when the oldest activity not written yet was counted: a write at least every 30 s
let lastWrite = 0;      // our last write (the rules want 3 s between two)
let failures = 0;
let retryAt = 0;
let lastClockCheck = 0;
let fullDay = -1;       // the day the 1 000 XP were reached: what is left waits for tomorrow (no transaction every 5 min)
let measuring = null;   // our last write, to measure the server's clock when it comes back { xp, day_xp, xp_day, sent, end }
const told = new Set(); // "daily cap reached" already said today, per activity
const empty = () => ({ xp: 0, streak: 0, best_streak: 0, last_day: 0, week: weekIndex(), w: {}, total: {}, today: {}, badges: [] });
const mine = () => allStats.get(state.me?.id) || empty();
/** The daily visit isn't counted yet, as far as the (maybe offline) copy knows: the transaction checks the server's. */
const visitDue = () => { const l = n(mine().last_day); return l < dayIndex() || l > utcDay() + 1; };
const online = () => globalThis.navigator?.onLine !== false;
const waiting = (p) => COUNTERS.reduce((sum, k) => sum + n(p?.[k]), 0);

const store = (() => { try { return globalThis.localStorage || null; } catch { return null; } })();
const memory = new Map();   // when localStorage is unavailable (private browsing, full…)
let storeOk = true;
const ledgerKey = () => `cc-xp-${state.cls?.id}-${state.me?.id}`;
function loadLedger() {
  const key = ledgerKey();
  if (store && storeOk) {
    try {
      const raw = store.getItem(key);
      const l = raw ? JSON.parse(raw) : null;
      return l?.v === 1 ? { ...newLedger(), ...l } : newLedger();
    } catch { /* fall back to memory */ }
  }
  return memory.get(key) || newLedger();
}
function saveLedger(l) {
  const key = ledgerKey();
  memory.set(key, l);
  if (!store || !storeOk) return;
  try { store.setItem(key, JSON.stringify(l)); } catch { storeOk = false; }
}

// Server's clock: measured on our own writes (updated_at), kept for the next visits.
const CLOCK_KEY = 'cc-clock';
function loadClock() {
  try { const c = JSON.parse(store?.getItem(CLOCK_KEY) || 'null'); if (Number.isFinite(c?.offset)) setServerOffset(c.offset); } catch { /* ignore */ }
}
function setClock(ms) {
  setServerOffset(ms);
  try { store?.setItem(CLOCK_KEY, JSON.stringify({ offset: Math.round(ms), at: Date.now() })); } catch { /* ignore */ }
}
function measure(snap) {
  if (!measuring || snap.metadata.fromCache) return;
  const d = snap.docs.find((x) => x.id === state.me?.id);
  if (!d || d.metadata.hasPendingWrites) return;
  const s = plain(d);
  if (s.xp !== measuring.xp || s.day_xp !== measuring.day_xp || s.xp_day !== measuring.xp_day || !Number.isFinite(s.updated_at)) return;
  // The server wrote updated_at between `sent` and now (or the end of the transaction, if it came first).
  setClock(s.updated_at - (measuring.sent + (measuring.end || Date.now())) / 2);
  measuring = null;
}
/** A write was refused: the phone's clock may be wrong (by days). Our own web server's Date header tells the time. */
async function clockFromWeb() {
  if (Date.now() - lastClockCheck < 10 * 60000 || typeof fetch !== 'function' || !globalThis.location) return;
  lastClockCheck = Date.now();
  try {
    const t0 = Date.now();
    const res = await fetch(`${location.pathname}?clock=${t0.toString(36)}`, { method: 'HEAD', cache: 'no-store' });
    const t1 = Date.now();
    const date = Date.parse(res.headers.get('date') || '');
    if (!Number.isFinite(date)) return;
    const off = date + 500 - (t0 + t1) / 2;   // the header is rounded down to the second
    if (Math.abs(off - serverOffset()) > 2 * 60000) setClock(off);   // only to fix a clock that is clearly wrong
  } catch { /* offline */ }
}

export function startStats() {
  stopStats();
  loadClock();
  let first = true;
  unsub = onSnapshot(sub(state.cls.id, 'stats'), (snap) => {
    allStats = new Map(snap.docs.map((d) => [d.id, plain(d)]));
    measure(snap);
    emit('stats');
    // This first answer may come from the offline copy: the transaction re-reads the server's before counting the visit.
    if (first) { first = false; checkIn(); }
  }, () => {});
  ticker = setInterval(checkIn, 5 * 60000);   // the app left open overnight notices the new day (E19)
}
export function stopStats() {
  unsub?.(); unsub = null;
  clearInterval(ticker); ticker = null;
  clearTimeout(timer); timer = null;
  allStats = new Map();
  firstWaiting = 0;
}

/**
 * Counts an activity if it earns XP (RULES, judge()). Returns null when counted, otherwise the reason (see judge()).
 * Usually reached through emit('activity', …) — state.js's emit() carries ONE value, so give the facts in the object:
 *   emit('activity', { type: 'reactions', key: row.id, own: row.user_id === state.me.id, first: !mine })
 *   emit('activity', { type: 'messages', key: ref.id, payload })   // a chat message: its kind decides
 */
export function earn(detail, meta) {
  if (!state.cls || state.me?.status !== 'active') return 'off';
  const ev = prepare(detail, meta);
  if (!ev) return 'type';
  const day = dayIndex();
  const ledger = loadLedger();
  const why = judge(ledger, ev, Date.now(), day);
  if (why === 'cap' && !told.has(`${day}:${ev.type}`)) {
    told.add(`${day}:${ev.type}`);
    toast(`🎯 Limite d'XP du jour atteinte pour ${LABELS[ev.type]} : continue, l'XP revient demain !`, 'info', 5000);
  }
  if (why) return why;
  saveLedger(ledger);
  schedule();
  return null;
}
on('activity', (detail) => { earn(detail); });
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else checkIn(); });
globalThis.addEventListener?.('online', () => checkIn());

/** First visit of the day (also when the app stays open overnight), or activities left from an earlier visit. */
function checkIn() {
  if (!state.cls || state.me?.status !== 'active') return;
  if (visitDue() || (waiting(loadLedger().pending) && fullDay !== dayIndex())) flush();
}

function later(ms) { clearTimeout(timer); timer = setTimeout(flush, Math.max(0, ms)); }
/** Writes soon: 4 s after the last activity, but at least every 30 s during a long series (flashcards, chat…). */
function schedule() {
  if (!firstWaiting) firstWaiting = Date.now();
  later(Math.max(Math.min(4000, firstWaiting + 30000 - Date.now()), retryAt - Date.now()));
}

/** Writes what is waiting, and the daily visit. One tab at a time (navigator.locks), never two writes within 3.5 s. */
export function flush() {
  clearTimeout(timer); timer = null;
  if (flushing) { again = true; return flushing; }
  if (!state.cls || state.me?.status !== 'active') return Promise.resolve();
  const wait = lastWrite + LIMITS.gap - Date.now();
  if (wait > 0) { later(wait); return Promise.resolve(); }
  const locks = globalThis.navigator?.locks;
  const run = locks?.request
    ? locks.request(`cc-xp-${state.cls.id}`, { ifAvailable: true }, (lock) => (lock ? writeNow() : 'busy'))
    : writeNow();
  flushing = Promise.resolve(run)
    .then((r) => { if (r === 'busy') later(5000); })   // another tab is writing: our turn just after
    .catch(() => {})
    .finally(() => { flushing = null; if (again) { again = false; schedule(); } });
  return flushing;
}

async function writeNow() {
  const cid = state.cls?.id;
  const uid = state.me?.id;
  if (!cid || !uid || state.me.status !== 'active') return;
  if ((!waiting(loadLedger().pending) || fullDay === dayIndex()) && !visitDue()) { firstWaiting = 0; return; }
  if (!online()) return;   // kept in localStorage, written when the network is back ('online')
  const ref = doc(sub(cid, 'stats'), uid);
  let plan = null;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists() ? plain(snap) : null;
      if (cur && Number.isFinite(cur.updated_at)) {
        const age = serverNow() - cur.updated_at;   // another device may have written a moment ago
        if (age > -2000 && age < LIMITS.gap) throw Object.assign(new Error('too soon'), { code: 'cc/too-soon', wait: LIMITS.gap - Math.max(0, age) });
      }
      // Read again at each try: another tab may have added (or written) something meanwhile.
      plan = planWrite(cur, { ...loadLedger().pending }, { day: dayIndex(), week: weekIndex(), uday: utcDay() });
      measuring = null;
      if (plan.write) {
        tx.set(ref, { ...plan.doc, updated_at: serverTimestamp() });
        measuring = { xp: plan.doc.xp, day_xp: plan.doc.day_xp, xp_day: plan.doc.xp_day, sent: Date.now(), end: 0 };
      }
    });
  } catch (err) {
    measuring = null;
    failed(err);
    return;
  }
  if (measuring) measuring.end = Date.now();
  failures = 0;
  retryAt = 0;
  if (plan.write) lastWrite = Date.now();
  // What was written (or is over the daily cap) leaves the queue; what came in meanwhile stays.
  const l = loadLedger();
  for (const t of COUNTERS) {
    const left = n(l.pending[t]) - n(plan.used[t]) - n(plan.dropped[t]);
    if (left > 0) l.pending[t] = left;
    else delete l.pending[t];
  }
  saveLedger(l);
  celebrate(plan);
  firstWaiting = 0;
  // More to write: soon if this write could take some (300 per write), otherwise at the next visit (daily limit reached).
  if (waiting(l.pending) && (plan.gain > 0 || Object.keys(plan.used).length)) schedule();
  else if (waiting(l.pending)) fullDay = dayIndex();
}

function failed(err) {
  if (err?.code === 'cc/too-soon') { later(err.wait + 300); return; }
  failures++;
  if (!online() || ['unavailable', 'failed-precondition', 'deadline-exceeded', 'cancelled'].includes(err?.code)) {
    later(30000);   // offline: also retried by the 'online' event
    return;
  }
  // Refused by the rules (another device wrote just before, a phone's clock far off…) or busy: try again later.
  if (err?.code === 'permission-denied') clockFromWeb();
  const delay = Math.min(10 * 60000, 5000 * 2 ** Math.min(failures, 7));
  retryAt = Date.now() + delay;
  later(delay);
}

function celebrate(plan) {
  for (const c of plan.challenges) toast(`🏅 Défi de la semaine réussi : ${c.text} (+${LIMITS.challenge} XP)`, 'success', 6000);
  for (const id of plan.badges) {
    const b = BADGES.find((x) => x.id === id);
    if (b) toast(`${b.emoji} Nouveau badge : ${b.name} !`, 'success', 6000);
  }
  if (plan.levelUp) { toast(`⬆️ Niveau ${levelOf(plan.doc.xp)} atteint !`, 'success', 5000); play('level'); }
}

/** Delegates, deputies and teachers: erase a member's XP (after cheating, for instance); they start again from zero. */
export const resetStats = (uid) => deleteDoc(doc(sub(state.cls.id, 'stats'), uid));

// ------------------------------------------------------------ widgets
export function statsOf(uid) { return allStats.get(uid) || empty(); }

/** Badges shown: the stored ones that the counters really justify (an old forged document shows nothing more). */
export function badgeList(uid) {
  const s = statsOf(uid);
  const got = Array.isArray(s.badges) ? s.badges : [];
  const facts = { xp: n(s.xp), best_streak: n(s.best_streak) };
  const total = counts(s.total);
  return BADGES.filter((b) => got.includes(b.id) && b.ok(total, facts));
}
/** For the avatar frames unlocked by a badge (looks.js): only a justified badge counts. */
export const hasBadge = (uid, id) => badgeList(uid).some((b) => b.id === id);

/** Class leaderboard (XP) — for fun. */
export function leaderboard() {
  const rows = [...state.members.values()].filter((m) => m.status === 'active')
    .map((m) => ({ m, s: statsOf(m.id) })).sort((a, b) => n(b.s.xp) - n(a.s.xp));
  return h('ol.leaderboard', rows.map(({ m, s }, i) => h(`li${m.id === state.me.id ? '.me' : ''}`,
    h('span.rank', i < 3 ? ['🥇', '🥈', '🥉'][i] : `${i + 1}`),
    h('b', m.display_name),
    h('small', `niv. ${levelOf(n(s.xp))} · ${n(s.xp)} XP${n(s.streak) > 1 ? ` · 🔥 ${s.streak}` : ''}`),
    h('span.lb-badges', badgeList(m.id).map((b) => b.emoji).join('')))));
}

export function myProgress() {
  const s = mine();
  const lvl = levelOf(n(s.xp));
  const from = LEVELS[lvl - 1];
  const to = LEVELS[lvl] ?? from;
  const pct = to > from ? Math.round(((n(s.xp) - from) / (to - from)) * 100) : 100;
  const week = s.week === weekIndex() ? s.w || {} : {};
  const got = new Set(badgeList(state.me?.id).map((b) => b.id));
  return h('div.my-progress',
    h('div.level', h('b', `Niveau ${lvl}`), h('span', `${n(s.xp)} XP`), n(s.streak) ? h('span.streak', `🔥 ${s.streak} jour${s.streak > 1 ? 's' : ''}`) : null),
    h('div.xp-bar', { role: 'progressbar', 'aria-label': `Vers le niveau ${lvl + 1}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) },
      h('i', { style: { width: `${pct}%` } })),
    h('h4', 'Défis de la semaine (+50 XP chacun)'),
    h('ul.challenges', challengesOfTheWeek().map((c) => h(`li${c.check(week) ? '.done' : ''}`, c.check(week) ? '✅ ' : '⬜ ', c.text))),
    h('h4', 'Mes badges'),
    h('div.badges', BADGES.map((b) => h(`span.badge-chip${got.has(b.id) ? '.got' : ''}`,
      { title: b.text, role: 'img', 'aria-label': `${b.name} : ${b.text}${got.has(b.id) ? ' (obtenu)' : ' (pas encore obtenu)'}` }, b.emoji, h('small', b.name)))),
    h('p.hint', 'Chaque activité rapporte de l\'XP jusqu\'à 2 fois par jour (la question du jour : 1 fois) : pas besoin de spammer 😉'));
}
