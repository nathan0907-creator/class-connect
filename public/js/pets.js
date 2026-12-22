// 🐾 Le compagnon de la classe : UNE créature pour toute la classe (classes/{cid}/pet/current), soignée par tous.
// Chaque membre a ses propres temps de recharge (personne ne peut tout faire seul) et un compteur de soins (le petit
// classement « Ils s'en occupent le plus »). Tout ce qui compte (niveaux gagnés, temps de recharge, niveaux perdus
// faute de soins, espèce tirée de l'œuf, Encyclopédie qui ne fait que grandir) est revérifié par firestore.rules avec
// l'heure du serveur : ce fichier calcule le même état pour l'afficher et n'envoie que des écritures que les règles
// acceptent. Le document ne contient que des nombres, des dates et des identifiants de membres : aucun texte saisi.
// L'éclosion et les évolutions sont des « événements » (ev) : chacun les voit une fois, même sur plusieurs appareils
// (seen.{uid} dans le document, écrit par ce membre seulement, et localStorage pour aller vite).
import { onSnapshot, updateDoc, runTransaction, serverTimestamp, Timestamp, deleteField } from 'firebase/firestore';
import { db, sub } from './fb.js';
import { state, on, isDelegate, memberName } from './state.js';
import { $, h, modal, popupTurn, toast, fmtRemaining, avatar } from './ui.js';
import { play } from './sounds.js';
import * as daily from './daily.js';
import {
  SPECIES, TIERS, ELEMENTS, FAMILIES, speciesAt, stageOf, stageTitle, nextStageAt, drawCreature, creatureURL, drawEgg,
} from './creatures.js';

// ------------------------------------------------------------ règles du jeu (les mêmes nombres que firestore.rules)
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const PET = {
  HATCH: 3, MAX: 30, PER_LVL: 100, GRACE: 72 * HOUR, STEP: DAY, SLACK: 15 * MIN, BOARD_MAX: 62, PAST_MAX: 12, DEX_MAX: 400, TOP: 5,
  // A whole class looks after it: small gains, and each member has their own cooldown per action.
  ACTS: {
    pet: { cd: 1 * HOUR, gain: 3, label: 'Caresser', emoji: '🤚' },
    feed: { cd: 4 * HOUR, gain: 10, label: 'Nourrir', emoji: '🍎' },
    play: { cd: 3 * HOUR, gain: 8, label: 'Jouer', emoji: '🎾' },
    wash: { cd: 12 * HOUR, gain: 8, label: 'Laver', emoji: '🧼' },
  },
  NEEDS: { ventre: 36 * HOUR, bonheur: 48 * HOUR, proprete: 72 * HOUR },
};
const ACTS = Object.keys(PET.ACTS);
const TOTAL_MAX = PET.MAX * PET.PER_LVL + PET.PER_LVL - 1;
const READY_MARGIN = 5000;   // an action waits 5 s more than its cooldown (device clock vs server clock)

const num = (v) => (Number.isFinite(v) ? v : 0);
const int = (v, d = 0) => (Number.isInteger(v) ? v : d);
/** Start of the neglect clock: the last care by anyone, or the end of the pension. */
export const decayBase = (p) => (Number.isFinite(p.board_until) && p.board_until > num(p.care_at) ? p.board_until : num(p.care_at));
/** Levels lost to neglect at `t`: 72 h of grace, then 1 level per started day (15 min of slack for device clocks). */
export function levelsLost(p, t = Date.now()) {
  const idle = t - PET.SLACK - decayBase(p);
  return idle < PET.GRACE ? 0 : 1 + Math.floor((idle - PET.GRACE) / PET.STEP);
}
/** The needs clock stands still during a pension. */
function needsClock(p, t) {
  const bu = p.board_until;
  const start = num(p.care_at);
  if (!Number.isFinite(bu) || bu <= start) return t;
  return t < bu ? start : t - (bu - start);
}
const careMap = (p) => (p?.care && typeof p.care === 'object' ? p.care : {});
/** The last time anyone did `kind` (the needs bars belong to the whole class). */
export function lastCare(p, kind) {
  let t = 0;
  for (const c of Object.values(careMap(p))) if (Number.isFinite(c?.[kind]) && c[kind] > t) t = c[kind];
  return t;
}
const dexCodes = (p) => (Array.isArray(p?.dex) ? p.dex.filter((c) => Number.isInteger(c) && c >= 0 && c < 1000) : []);
export const addCode = (dex, code) => (dex.includes(code) ? [...dex] : [...dex, code]);
/** Species ids ever met by the class (the dex keeps codes species*10 + stage). */
export const dexSpecies = (dex) => new Set((dex || []).map((c) => Math.floor(c / 10)));
export const evId = (p) => int(p?.ev?.id, 0);

/**
 * The class pet as it is at `t` (decay included), seen by member `uid` (their own cooldowns): { phase: 'none' | 'egg'
 * | 'pet' | 'dead', species, lvl, aff, stage, best, boarding, boardUntil, nextLoss, diesAt, needs: { ventre, bonheur,
 * proprete } (0-100), ready: { pet, feed, play, wash } (time from which the action is possible for `uid`) }.
 */
export function petNow(p, t = Date.now(), uid = '') {
  if (!p || (p.phase !== 'egg' && p.phase !== 'pet')) return { phase: 'none' };
  const gen = int(p.gen, 1);
  if (p.phase === 'egg') return { phase: 'egg', gen, eggAt: num(p.egg_at), by: typeof p.egg_by === 'string' ? p.egg_by : '' };
  const sp = Number.isInteger(p.species) && SPECIES[p.species] ? p.species : 0;
  const lost = levelsLost(p, t);
  const lvl = int(p.lvl, 1) - lost;
  const boarding = Number.isFinite(p.board_until) && p.board_until > t;
  const base = decayBase(p) + PET.SLACK;
  const born = num(p.born_at);
  const clock = needsClock(p, t);
  const fill = (since, span) => Math.max(0, Math.min(100, Math.round(100 - ((clock - since) / span) * 100)));
  const mine = careMap(p)[uid] || {};
  const ready = {};
  for (const a of ACTS) ready[a] = (Number.isFinite(mine[a]) ? mine[a] : born - DAY) + PET.ACTS[a].cd;
  return {
    phase: lvl > 0 ? 'pet' : 'dead', gen, species: sp, lvl: Math.max(0, lvl), aff: lost ? 0 : int(p.aff, 0), lost,
    best: Math.max(int(p.best, 0), lvl), stage: stageOf(sp, Math.max(1, lvl)), born, boarding, boardUntil: boarding ? p.board_until : null,
    nextLoss: boarding ? null : base + PET.GRACE + lost * PET.STEP,
    diesAt: boarding ? null : base + PET.GRACE + (int(p.lvl, 1) - 1) * PET.STEP,
    needs: {
      ventre: fill(Math.max(lastCare(p, 'feed'), born), PET.NEEDS.ventre),
      bonheur: fill(Math.max(lastCare(p, 'pet'), lastCare(p, 'play'), born), PET.NEEDS.bonheur),
      proprete: fill(Math.max(lastCare(p, 'wash'), born), PET.NEEDS.proprete),
    },
    ready,
  };
}

/** Mood shown on the drawing (never a reproach: the texts stay kind). */
export function petMood(n, t = Date.now()) {
  if (n.phase === 'dead') return 'ghost';
  if (n.phase !== 'pet') return 'idle';
  if (n.boarding) return 'sleepy';
  const hour = new Date(t).getHours();
  if (hour >= 22 || hour < 7) return 'sleepy';
  if (n.nextLoss && n.nextLoss - t < DAY) return 'weak';
  const { ventre, bonheur, proprete } = n.needs;
  if (ventre < 30) return 'hungry';
  if (bonheur < 30) return 'sad';
  if (proprete < 30) return 'dirty';
  if (ventre > 70 && bonheur > 70 && proprete > 60) return 'happy';
  return 'idle';
}

/** The state after a care action at `t` (or null if impossible): exactly what the rules compute at request.time. */
export function nextState(p, kind, t = Date.now()) {
  const A = PET.ACTS[kind];
  const n = petNow(p, t);
  if (!A || n.phase !== 'pet') return null;
  const total = Math.min(TOTAL_MAX, n.lvl * PET.PER_LVL + n.aff + A.gain);
  const lvl = Math.floor(total / PET.PER_LVL);
  const stage = stageOf(n.species, lvl);
  return {
    lvl, aff: total % PET.PER_LVL, best: Math.max(int(p.best, 0), lvl), stage, from: n.stage,
    dex: addCode(dexCodes(p), n.species * 10 + stage), levelUp: lvl > n.lvl, evolved: stage > n.stage,
  };
}

/** Ready for this action at `t`? (the server wants request.time > my last one + cooldown) */
export const isReady = (n, kind, t = Date.now()) => n.phase === 'pet' && t > n.ready[kind];

/** "Ils s'en occupent le plus": active members with at least one care, most first. */
export function careBoard(p, ids) {
  return Object.entries(careMap(p)).filter(([uid, c]) => ids.has(uid) && int(c?.n, 0) > 0)
    .map(([uid, c]) => ({ uid, n: c.n })).sort((a, b) => b.n - a.n || a.uid.localeCompare(b.uid));
}

/** The hatching / evolution this member has not seen yet (or null). `local` = what this device already showed. */
export function unseenEvent(p, uid, local = 0) {
  const ev = p?.ev;
  if (!ev || !Number.isInteger(ev.id) || ev.id < 1 || !['hatch', 'evo'].includes(ev.k)) return null;
  return ev.id > Math.max(int(p.seen?.[uid], 0), int(local, 0)) ? ev : null;
}

// ------------------------------------------------------------ données
let pet = null;             // the class pet document (timestamps in ms), null if none yet
let loaded = false;
let unsub = null;
let ticker = null;
let skew = null;            // server clock - device clock, measured on my own writes
let wroteAt = 0;
let busy = false;
let showing = false;        // an animation is on screen
let retry = null;

const me = () => state.me?.id;
const petRef = () => sub(state.cls.id, 'pet', 'current');
const ST = () => serverTimestamp();
/** Timestamps (even nested, like care.{uid}.feed) as milliseconds. */
const toMs = (v) => {
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  if (v && typeof v === 'object' && !Array.isArray(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toMs(x)]));
  return v;
};
const flat = (snap) => toMs(snap.data({ serverTimestamps: 'estimate' }) || {});
/** "Now" by the server's clock as far as this device knows. */
export function now() {
  if (skew != null) return Date.now() + skew;
  return typeof daily.serverNow === 'function' ? daily.serverNow() : Date.now();
}
const ms = (v) => (typeof v?.toMillis === 'function' ? v.toMillis() : Number(v) || 0);
/** Pension: the delegates (and a deputy standing in for them), like isDelegate() in the rules. */
const canBoard = () => isDelegate() || (state.me?.role === 'deputy' && state.me?.status === 'active' && ms(state.me?.acting_until) > now());

export function initPets() {
  on('panel', (name) => { if (name === 'life') { refresh(); startTicker(); } else stopTicker(); maybeShowEvent(); });
  on('members', () => refresh());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (isLifeOpen()) refresh(); maybeShowEvent(); } });
}
const isLifeOpen = () => $('#panel-life')?.classList.contains('active');

export function startPets() {
  stopPets();
  if (!state.cls || !me()) return;
  const cid = state.cls.id;
  unsub = onSnapshot(petRef(), (snap) => {
    if (state.cls?.id !== cid) return;
    pet = snap.exists() ? flat(snap) : null;
    loaded = true;
    if (wroteAt && !snap.metadata.hasPendingWrites && Number.isFinite(pet?.updated_at)) {
      const s = pet.updated_at - (wroteAt + Date.now()) / 2;
      if (Math.abs(s) < 2 * DAY) skew = Math.round(s);
      wroteAt = 0;
    }
    refresh();
    // at the next connection (or right away if online): the hatching / evolution, once
    clearTimeout(retry);
    retry = setTimeout(() => maybeShowEvent(), 1200);
  }, () => { loaded = true; refresh(); });
  if (isLifeOpen()) startTicker();
}
export function stopPets() {
  unsub?.();
  unsub = null;
  stopTicker();
  clearTimeout(retry);
  pet = null;
  loaded = false;
  // the card stays (life.js may show it): it is rebuilt from the next snapshot, or remade for another class / account
  if (card) { card.phase = null; card.boardKey = ''; refresh(); }
}
function startTicker() {
  if (ticker || !unsub) return;
  ticker = setInterval(() => { if (!document.hidden && isLifeOpen()) refresh(); }, MIN);
}
function stopTicker() { clearInterval(ticker); ticker = null; }
function refresh() { if (card) updateCard(); }

// ------------------------------------------------------------ écritures (chacune = une seule action, vérifiée par les règles)
class Soft extends Error {}
const DENIED = Symbol('denied');
/**
 * A transaction on the pet document: the rules see the very state it was computed from. `quiet`: a refusal by the
 * rules returns DENIED instead of a message (the caller tries again).
 */
async function run(fn, quiet = false) {
  if (busy) return null;
  busy = true;
  wroteAt = Date.now();
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(petRef());
      return fn(tx, snap.exists() ? toMs(snap.data()) : null);
    });
  } catch (err) {
    wroteAt = 0;
    if (err instanceof Soft) { toast(err.message, 'info'); return null; }
    if (quiet && err?.code === 'permission-denied') return DENIED;
    console.warn(err);
    toast(err?.code === 'permission-denied'
      ? 'Pas tout de suite : réessaie dans un instant (et vérifie l\'heure de ton appareil).'
      : err?.code === 'unavailable' || navigator.onLine === false ? 'Connexion impossible, réessaie quand tu as du réseau 📶' : 'Oups, ça n\'a pas marché. Réessaie !', 'error');
    return null;
  } finally { busy = false; }
}

/** The very first egg of the class, or a new one once the companion has flown away. Any member can do it. */
export function newEgg() {
  return run((tx, p) => {
    const base = { last: 'lay', by: me(), egg_at: ST(), egg_by: me(), updated_at: ST() };
    if (!p) {
      tx.set(petRef(), { v: 1, phase: 'egg', gen: 1, dex: [], past: [], ...base });
      return true;
    }
    const n = petNow(p, now() - MIN);   // the server must agree it has flown away (device clock ahead)
    if (n.phase === 'egg') throw new Soft('Un œuf attend déjà la classe : touche-le pour l\'ouvrir !');
    if (n.phase !== 'dead') throw new Soft('Encore un petit instant… réessaie dans une minute 🙂');
    const past = [...(Array.isArray(p.past) ? p.past : []), { s: n.species, b: int(p.best, 0), g: n.gen }].slice(-PET.PAST_MAX);
    tx.update(petRef(), { ...base, phase: 'egg', gen: n.gen + 1, past });
    return true;
  });
}

/** Hatch: the species comes from the egg's server millisecond (read in the transaction, so the confirmed value). */
export function hatchEgg() {
  const uid = me();
  return run((tx, p) => {
    if (!p || p.phase !== 'egg') throw new Soft('Quelqu\'un a été plus rapide : l\'œuf est déjà ouvert ! 🐣');
    const sp = speciesAt(p.egg_at);
    const dex = dexCodes(p);
    const id = evId(p) + 1;
    tx.update(petRef(), {
      last: 'hatch', by: uid, phase: 'pet', species: sp, born_at: ST(), care_at: ST(), board_until: null,
      lvl: PET.HATCH, aff: 0, best: PET.HATCH, dex: addCode(dex, sp * 10 + 1), ev: { k: 'hatch', id, by: uid, st: 1 },
      [`seen.${uid}`]: id, updated_at: ST(),
    });
    return { sp, isNew: !dexSpecies(dex).has(sp), id };
  }).then((res) => {
    if (res) { try { localStorage.setItem(seenKey(), String(res.id)); } catch { /* private mode */ } }
    return res;
  });
}

/**
 * One care. The level written must be exactly the one the server computes at request.time: near a decay step the
 * device may be a little early or late, so a refused write is tried again once on each side of it.
 */
export async function careFor(kind) {
  const near = nearStep();
  const shifts = near ? [0, 3 * MIN, -3 * MIN] : [0];
  for (const [k, shift] of shifts.entries()) {
    const res = await run((tx, p) => careTx(tx, p, kind, shift), k < shifts.length - 1);
    if (res !== DENIED) return res;
  }
  return null;
}
function careTx(tx, p, kind, shift) {
  const uid = me();
  const t = now();
  const n = petNow(p, t, uid);
  if (n.phase !== 'pet') throw new Soft('Il se repose au pays des nuages… ☁️');
  if (!isReady(n, kind, t - READY_MARGIN)) throw new Soft('Pas tout de suite : ton temps de recharge n\'est pas fini.');
  const next = nextState(p, kind, t + shift);
  if (!next) return null;
  const old = careMap(p)[uid] || {};
  const patch = {
    last: kind, by: uid, [`care.${uid}.n`]: int(old.n, 0) + 1, [`care.${uid}.${kind}`]: ST(), care_at: ST(), board_until: null,
    lvl: next.lvl, aff: next.aff, best: next.best, dex: next.dex, updated_at: ST(),
  };
  if (next.evolved) {
    next.id = evId(p) + 1;
    Object.assign(patch, { ev: { k: 'evo', id: next.id, by: uid, st: next.stage }, [`seen.${uid}`]: next.id });
  }
  tx.update(petRef(), patch);
  return { ...next, species: n.species, boarding: n.boarding };
}
/** A decay step within 3 minutes (only then is a second try worth it). */
function nearStep() {
  const t = now();
  return !!pet && levelsLost(pet, t + 3 * MIN) !== levelsLost(pet, t - 3 * MIN);
}

/** Pension (holidays), delegates only: no loss, no gain, until the date; any care ends it. */
export function sendToBoarding(days) {
  return run((tx, p) => {
    const t = now();
    const n = petNow(p, t);
    if (n.phase !== 'pet') throw new Soft('Il n\'y a pas de compagnon à mettre en pension.');
    const d = Math.max(1, Math.min(PET.BOARD_MAX, Math.round(days)));
    tx.update(petRef(), {
      last: 'board', by: me(), care_at: ST(), board_until: Timestamp.fromMillis(t + d * DAY - 2 * MIN), lvl: n.lvl, aff: n.aff, updated_at: ST(),
    });
    return true;
  });
}

/**
 * Leaving the class (the batch of leave() in members.js, which also empties users/{uid}.class_id): this member's care
 * count, cooldowns and "seen" leave the pet document (firestore.rules, forget). Nothing to do without an entry: an
 * update on a missing document would make the whole batch fail. Returns true if an operation was added.
 */
export function erasePetOps(batch, cid, uid) {
  if (!pet || !uid || uid !== me() || state.cls?.id !== cid) return false;
  const patch = {};
  if (uid in careMap(pet)) patch[`care.${uid}`] = deleteField();
  if (pet.seen && typeof pet.seen === 'object' && uid in pet.seen) patch[`seen.${uid}`] = deleteField();
  if (!Object.keys(patch).length) return false;
  batch.update(petRef(), patch);
  return true;
}

// ------------------------------------------------------------ « déjà vu » (éclosion, évolution)
const seenKey = () => `cc-pet-seen:${state.cls?.id}:${me()}`;
const localSeen = () => { try { return int(Number(localStorage.getItem(seenKey())), 0); } catch { return 0; } };
function markSeen(id) {
  try { if (id > localSeen()) localStorage.setItem(seenKey(), String(id)); } catch { /* private mode */ }
  if (pet && int(pet.seen?.[me()], 0) < id && state.cls) updateDoc(petRef(), { [`seen.${me()}`]: id }).catch(() => {});
}
/** Shows the latest hatching / evolution to a member who has not seen it yet (once, on any device). */
let queued = false;
function maybeShowEvent(myTurn = false) {
  clearTimeout(retry);
  if (!pet || !me() || showing) return;
  const ev = unseenEvent(pet, me(), localSeen());
  if (!ev) return;
  const t = now();
  const n = petNow(pet, t);
  // Too late to celebrate: it has flown away (or a new egg is there), the hatching is days old, the stage has changed
  // since, or a newcomer who never watched any (an old evolution would mean nothing to them). Just remember it.
  const known = (pet.seen && typeof pet.seen === 'object' && me() in pet.seen) || localSeen() > 0;
  const stale = n.phase !== 'pet'
    || (ev.k === 'hatch' ? t - n.born > 3 * DAY : int(ev.st, 0) !== n.stage || !known);
  if (ev.by === me() || stale) { markSeen(ev.id); return; }
  if (state.me?.status !== 'active' || !state.members?.size) {
    retry = setTimeout(() => maybeShowEvent(), 5000);
    return;
  }
  // Its turn comes once the app is on screen and the other windows (news, birthday…) are closed: nobody misses the egg.
  if (!myTurn) {
    if (!queued) { queued = true; popupTurn(3).then(() => { queued = false; maybeShowEvent(true); }); }
    return;
  }
  markSeen(ev.id);
  const who = memberName(ev.by);
  if (ev.k === 'hatch') showHatch({ sp: n.species, who });
  else showEvolve({ sp: n.species, from: Math.max(1, int(ev.st, 2) - 1), to: Math.max(1, int(ev.st, 2)), who });
}

// ------------------------------------------------------------ la carte du compagnon (en haut de « Vie de classe »)
let card = null;
const calm = () => document.body.classList.contains('calm') || !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const tierOf = (sp) => TIERS[SPECIES[sp].tier];
const speciesLine = (n) => `${SPECIES[n.species].name} ${stageTitle(n.species, n.stage)}`;
const rarityChip = (sp) => h(`span.pet-rarity.r-${tierOf(sp).id}`, tierOf(sp).label);
const activeIds = () => new Set([...(state.members?.values() || [])].filter((m) => m.status === 'active').map((m) => m.id));
const MY_VERB = { pet: 'tu l\'as caressé', feed: 'tu l\'as nourri', play: 'tu as joué avec lui', wash: 'tu l\'as lavé', board: 'tu l\'as mis en pension', hatch: 'tu as ouvert l\'œuf' };
const DONE_VERB = { pet: 'l\'a caressé', feed: 'l\'a nourri', play: 'a joué avec lui', wash: 'l\'a lavé', board: 'l\'a mis en pension', hatch: 'a ouvert l\'œuf' };

/** The persistent card (one element, updated in place: re-inserting it would restart its animations). */
export function petCard() {
  if (!card || card.uid !== me() || card.cid !== state.cls?.id) card = makeCard();
  updateCard();
  return card.el;
}

function makeCard() {
  const title = h('h3.pet-name#pet-title');
  const sub2 = h('div.pet-sub');
  const more = h('button.icon-btn.pet-more', { type: 'button', title: 'Plus d\'options', 'aria-label': 'Plus d\'options pour le compagnon de la classe', onclick: () => openPetMenu() }, '⋯');
  const body = h('div.pet-body');
  const board = h('div.pet-board');
  const dex = h('button.btn.btn-ghost.btn-sm.pet-dex-btn', { type: 'button', onclick: () => openDex() }, '📖 Encyclopédie');
  const live = h('p.sr-only', { 'aria-live': 'polite' });
  const el = h('section.card.pet-card', { 'aria-labelledby': 'pet-title' },
    h('header.pet-head', h('div', h('small.pet-kicker', '🐾 Le compagnon de la classe'), title, sub2), more),
    body, h('footer.pet-foot', board, dex), live);
  return { el, title, sub: sub2, more, body, board, dex, live, uid: me(), cid: state.cls?.id, phase: null, key: '', taps: 0, love: 0 };
}

function updateCard() {
  if (!card) return;
  const t = now();
  const n = loaded ? petNow(pet, t, me()) : { phase: 'loading' };
  if (n.phase !== card.phase) {
    card.phase = n.phase;
    card.key = '';
    card.taps = 0;
    card.el.dataset.phase = n.phase;
    card.body.replaceChildren(...buildBody(n.phase));
  }
  const S = n.species != null ? SPECIES[n.species] : null;
  card.el.dataset.tier = S && (n.phase === 'pet' || n.phase === 'dead') ? TIERS[S.tier].id : '';
  card.title.textContent = n.phase === 'pet' || n.phase === 'dead' ? S.name : n.phase === 'egg' ? 'Un œuf pour toute la classe' : 'Le compagnon de la classe';
  card.more.hidden = n.phase === 'loading';
  card.sub.replaceChildren(...(n.phase === 'pet' ? [
    h('span', `${stageTitle(n.species, n.stage)} · niv. ${n.lvl}`),
    rarityChip(n.species),
    n.boarding ? h('span.pet-tag', '🏖️ En pension') : null,
  ] : []).filter(Boolean));
  if (n.phase === 'pet') fillPet(n, t);
  else if (n.phase === 'egg') fillEgg(n);
  else if (n.phase === 'dead') fillDead(n);
  fillBoard();
  card.dex.hidden = n.phase === 'loading';
}

function buildBody(phase) {
  if (phase === 'loading') return [h('p.muted.small', 'Le compagnon arrive…')];
  if (phase === 'none') {
    return [h('div.pet-stage.pet-empty', h('div.pet-touch.pet-egg-idle', drawEgg(7, 0))),
      h('p.pet-text', 'Votre classe n\'a pas encore de compagnon. Une seule créature pour toute la classe : chacun peut la caresser, la nourrir, jouer avec elle et la laver… et la regarder grandir. 100 espèces à découvrir !'),
      h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: async (e) => {
        e.currentTarget.disabled = true;
        if (await newEgg()) toast('🥚 L\'œuf de la classe est arrivé ! Touche-le 3 fois pour l\'ouvrir.', 'success');
        refresh();
      } }, '🥚 Recevoir l\'œuf de la classe')];
  }
  if (phase === 'egg') {
    const touch = h('button.pet-touch.pet-egg', { type: 'button', onclick: () => tapEgg() });
    card.touch = touch;
    card.text = h('p.pet-text');
    return [h('div.pet-stage', touch, h('div.pet-fx', { 'aria-hidden': 'true' })), card.text];
  }
  if (phase === 'dead') {
    card.touch = h('div.pet-touch.pet-ghost');
    card.text = h('div.pet-text');
    card.memo = h('div.pet-memorial');
    return [h('div.pet-stage.pet-cloud', h('div.pet-cloud-fx', { 'aria-hidden': 'true' }), card.touch), card.text, card.memo,
      h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: async (e) => {
        e.currentTarget.disabled = true;
        if (await newEgg()) toast('🥚 Un nouvel œuf attend la classe !', 'success');
        refresh();
      } }, '🥚 Ouvrir un nouvel œuf')];
  }
  // a living pet
  const touch = h('button.pet-touch', { type: 'button', onclick: () => { if (card.stroked) { card.stroked = false; return; } doAct('pet'); } });
  strokeGesture(touch);
  card.touch = touch;
  card.fx = h('div.pet-fx', { 'aria-hidden': 'true' });
  card.note = h('p.pet-note');
  card.last = h('p.pet-last');
  card.needs = Object.entries({ ventre: ['🍎', 'Ventre'], bonheur: ['💗', 'Bonheur'], proprete: ['🧼', 'Propreté'] }).map(([k, [emo, label]]) => {
    const bar = h('i');
    const val = h('b');
    const el = h('div.pet-need', { role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', dataset: { need: k } },
      h('span', h('span', { 'aria-hidden': 'true' }, emo), ' ', label), h('div.pet-meter', bar), val);
    return { k, label, el, bar, val };
  });
  card.bar = h('i');
  card.lvlBar = h('div.xp-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, card.bar);
  card.lvlText = h('small.muted');
  card.next = h('div.pet-next');
  card.acts = ACTS.map((kind) => {
    const A = PET.ACTS[kind];
    const small = h('small');
    const el = h('button.pet-act', { type: 'button', dataset: { act: kind }, onclick: () => doAct(kind) },
      h('span.pet-act-emoji', { 'aria-hidden': 'true' }, A.emoji), h('b', A.label), small);
    return { kind, el, small };
  });
  card.warn = h('p.pet-warn', { hidden: true });
  return [h('div.pet-main',
    h('div.pet-stage', touch, card.fx, card.note),
    h('div.pet-side',
      h('div.pet-needs', card.needs.map((x) => x.el)),
      h('div.pet-level', card.lvlBar, h('div.pet-level-row', card.lvlText, card.next)),
      h('div.pet-actions', card.acts.map((x) => x.el)),
      card.last, card.warn))];
}

function setCreature(key, make) {
  if (card.key === key) return;
  card.key = key;
  card.touch.replaceChildren(make());
}

function fillPet(n, t) {
  const name = SPECIES[n.species].name;
  const mood = card.love > Date.now() ? 'love' : petMood(n, t);
  setCreature(`p${n.species}|${n.stage}|${mood}`, () => drawCreature(n.species, n.stage, mood));
  card.touch.setAttribute('aria-label', `Caresser ${name} (${speciesLine(n)}, niveau ${n.lvl})`);
  card.el.dataset.mood = mood;
  card.note.textContent = n.boarding ? `En pension jusqu'au ${dateFmt.format(new Date(n.boardUntil))} : ${name} se repose, ses niveaux ne bougent pas. Un soin et c'est reparti !` : '';
  card.note.hidden = !n.boarding;
  for (const x of card.needs) {
    const v = n.needs[x.k];
    x.bar.style.width = v + '%';
    x.val.textContent = v + ' %';
    x.el.setAttribute('aria-valuenow', String(v));
    x.el.setAttribute('aria-label', `${x.label} : ${v} %`);
    x.el.classList.toggle('low', v < 30);
  }
  const max = n.lvl >= PET.MAX;
  card.bar.style.width = (max ? 100 : n.aff) + '%';
  card.lvlBar.setAttribute('aria-valuenow', String(max ? 100 : n.aff));
  card.lvlBar.setAttribute('aria-label', max ? 'Niveau maximum' : `Vers le niveau ${n.lvl + 1}`);
  card.lvlText.textContent = max ? 'Niveau maximum atteint 🎉' : `${n.aff}/100 vers le niveau ${n.lvl + 1}`;
  // the next evolution stays a secret: a "???" silhouette until it is reached
  const at = nextStageAt(n.species, n.stage);
  card.next.replaceChildren(...(at ? [h('img', { src: creatureURL(n.species, n.stage + 1, 'idle', true), alt: '', width: 26, height: 26, decoding: 'async' }),
    h('small', `Prochaine évolution : ??? (niv. ${at})`)] : [h('small', 'Dernière évolution atteinte ✨')]));
  for (const a of card.acts) {
    const ready = isReady(n, a.kind, t - READY_MARGIN);
    a.small.textContent = ready ? 'prêt !' : `dans ${fmtRemaining(Math.max(MIN, n.ready[a.kind] + READY_MARGIN - t))}`;
    a.el.setAttribute('aria-disabled', String(!ready && a.kind !== 'pet'));
    a.el.setAttribute('aria-label', `${PET.ACTS[a.kind].label} : ${a.small.textContent}`);
    a.el.classList.toggle('ready', ready);
  }
  const by = typeof pet?.by === 'string' ? pet.by : '';
  const verb = DONE_VERB[pet?.last];
  card.last.textContent = by && verb && Number.isFinite(pet?.care_at)
    ? `Dernière visite : ${by === me() ? MY_VERB[pet.last] : `${memberName(by)} ${verb}`} il y a ${fmtRemaining(Math.max(MIN, t - pet.care_at))}.` : '';
  const soon = !n.boarding && n.nextLoss - t < DAY;
  card.warn.hidden = !soon;
  if (soon) card.warn.textContent = `⏳ ${name} aimerait un peu d'attention : sans soins d'ici ${fmtRemaining(Math.max(MIN, n.nextLoss - t))}, il perdra un niveau.`;
}

function fillEgg(n) {
  const cracks = Math.min(3, card.taps);
  setCreature(`e${n.gen}|${cracks}`, () => drawEgg(eggSeed(), cracks));
  card.touch.setAttribute('aria-label', `Toucher l'œuf (${cracks} sur 3)`);
  const by = n.by && n.by !== me() ? ` (déposé par ${memberName(n.by)})` : '';
  card.text.textContent = cracks ? 'Il bouge… encore !' : `Un œuf tout chaud attend la classe${by}. Touche-le 3 fois pour l'ouvrir : tout le monde découvrira qui en sort !`;
}
const eggSeed = () => {
  let x = 7;
  for (const ch of `${state.cls?.id}:${pet?.gen || 1}`) x = (Math.imul(x ^ ch.codePointAt(0), 16777619) >>> 0);
  return x;
};

function fillDead(n) {
  const name = SPECIES[n.species].name;
  setCreature(`d${n.species}|${n.stage}`, () => drawCreature(n.species, n.stage, { mood: 'ghost', label: `${name}, parti au pays des nuages` }));
  const days = n.born && n.diesAt ? Math.max(1, Math.round((n.diesAt - n.born) / DAY)) : 0;
  card.text.replaceChildren(
    h('p', h('b', `${name} s'est envolé vers le pays des nuages ☁️`)),
    h('p.muted.small', `Merci à toute la classe pour ${days > 1 ? `ces ${days} jours` : 'ces bons moments'} ensemble ! Plus haut niveau atteint : ${n.best}. Tout ce que vous avez découvert reste dans l'Encyclopédie.`));
  const past = memories().slice(0, 6);
  card.memo.hidden = !past.length;
  card.memo.replaceChildren(...(past.length ? [h('small.muted', 'Ils veillent sur la classe'), h('div.pet-memo-row', past.map((x) => h('img', {
    src: creatureURL(x.s, Math.max(1, stageOf(x.s, Math.max(1, int(x.b, 1)))), 'ghost'), alt: `${SPECIES[x.s].name}, niveau ${int(x.b, 1)}`,
    title: `${SPECIES[x.s].name} · compagnon n°${int(x.g, 1)} · niveau ${int(x.b, 1)}`, width: 40, height: 40, decoding: 'async' })))] : []));
}
const memories = () => (Array.isArray(pet?.past) ? pet.past : []).filter((x) => Number.isInteger(x?.s) && SPECIES[x.s]).slice().reverse();

/** "Ils s'en occupent le plus" (the 5 who cared the most, and my own count). */
function fillBoard() {
  const rows = careBoard(pet, activeIds());
  const key = JSON.stringify(rows.slice(0, PET.TOP)) + rows.length + (card.phase || '');
  if (card.boardKey === key) return;
  card.boardKey = key;
  if (card.phase === 'loading' || card.phase === 'none') { card.board.replaceChildren(); return; }
  const mineRow = rows.findIndex((r) => r.uid === me());
  const top = rows.slice(0, PET.TOP);
  const soins = (k) => `${k} soin${k > 1 ? 's' : ''}`;
  card.board.replaceChildren(
    h('h4', '💞 Ils s\'en occupent le plus'),
    top.length ? h('ol.pet-top', top.map((r, i) => h(`li${r.uid === me() ? '.me' : ''}`,
      h('span.pet-rank', { 'aria-hidden': 'true' }, ['🥇', '🥈', '🥉'][i] || String(i + 1)),
      avatar(state.members.get(r.uid) || { id: r.uid, display_name: memberName(r.uid) }, 26),
      h('b', r.uid === me() ? 'Toi' : memberName(r.uid)), h('small', soins(r.n)))))
      : h('p.muted.small', 'Personne pour l\'instant : sois le premier à t\'en occuper !'),
    ...(mineRow >= PET.TOP ? [h('p.small.muted', `Toi : ${soins(rows[mineRow].n)} (${mineRow + 1}e)`)] : []));
}

// ------------------------------------------------------------ interactions
function strokeGesture(el) {
  let x0 = null;
  let dist = 0;
  let last = 0;
  el.addEventListener('pointerdown', (e) => { x0 = e.clientX; last = e.clientX; dist = 0; if (card) card.stroked = false; });
  el.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    dist += Math.abs(e.clientX - last);
    last = e.clientX;
    if (dist > 60) { x0 = null; card.stroked = true; doAct('pet'); }
  });
  const end = () => { x0 = null; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', end);
  easterEggs(el);
}

/** 🤫 Secrets: 6 quick taps → a somersault; a long press → a purr; after 22 h, a tap wakes a sleepy « zzz ». Purely visual. */
function easterEggs(el) {
  let taps = [];
  let hold = 0;
  const pop = (text, x = 0) => {
    const b = h('span.pet-secret', { 'aria-hidden': 'true', style: { '--x': `${x}px` } }, text);
    el.append(b);
    setTimeout(() => b.remove(), 1800);
  };
  const play = (cls) => {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 1200);
  };
  el.addEventListener('click', () => {
    const t = Date.now();
    taps = [...taps.filter((x) => t - x < 2200), t];
    if (taps.length >= 6) {
      taps = [];
      play('egg-flip');
      ['✨', '🎉', '✨'].forEach((e, k) => setTimeout(() => pop(e, (k - 1) * 46), k * 110));
    } else if (new Date().getHours() >= 22 || new Date().getHours() < 6) pop('💤');
  });
  el.addEventListener('pointerdown', () => { hold = setTimeout(() => { play('egg-purr'); pop('rrrr… 💕'); }, 1400); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, () => clearTimeout(hold));
}

const READY_TEXT = {
  feed: (name, t) => `${name} n'a plus faim pour l'instant 🍎 Tu pourras le nourrir dans ${t}.`,
  play: (name, t) => `${name} reprend son souffle 🎾 Encore ${t} avant ta prochaine partie.`,
  wash: (name, t) => `${name} est déjà tout propre 🧼 Ton prochain bain dans ${t}.`,
};
const DONE_TEXT = { pet: 'adore les câlins', feed: 's\'est régalé', play: 's\'est bien amusé', wash: 'sent bon le savon' };

async function doAct(kind) {
  const t = now();
  const n = petNow(pet, t, me());
  if (n.phase !== 'pet' || !card) return;
  const name = SPECIES[n.species].name;
  animate(kind);
  if (kind === 'pet') {
    card.love = Date.now() + 1800;
    updateCard();
    setTimeout(() => { if (card) updateCard(); }, 1900);
  }
  if (!isReady(n, kind, t - READY_MARGIN)) {
    if (kind !== 'pet') toast(READY_TEXT[kind](name, fmtRemaining(Math.max(MIN, n.ready[kind] + READY_MARGIN - t))), 'info');
    return;
  }
  const next = await careFor(kind);
  if (!next) return;
  if (card) card.live.textContent = `${name} ${DONE_TEXT[kind]} (+${PET.ACTS[kind].gain}).`;
  if (next.boarding) toast(`🏖️ Bon retour de pension, ${name} !`, 'success');
  if (next.evolved) {
    try { localStorage.setItem(seenKey(), String(next.id)); } catch { /* private mode */ }
    showEvolve({ sp: next.species, from: next.from, to: next.stage, who: '' });
  } else if (next.levelUp) {
    toast(`⬆️ ${name} passe au niveau ${next.lvl} ! Merci pour ton soin.`, 'success');
    play('level');
  }
}

function spawn(cls, text, style, life = 1500) {
  if (!card?.fx) return;
  const el = h(`span.${cls}`, { style }, text);
  card.fx.append(el);
  setTimeout(() => el.remove(), life);
}
function bump(cls, ms2 = 900) {
  const el = card?.touch;
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms2);
}
function animate(kind) {
  const few = calm();
  if (!few) navigator.vibrate?.(15);
  play('pop');
  const rnd = (a, b) => Math.round(a + Math.random() * (b - a));
  if (kind === 'pet') {
    bump('pet-squish');
    for (let k = 0; k < (few ? 1 : 4); k++) spawn('pet-heart', k % 2 ? '💕' : '💗', { '--x': rnd(-46, 46) + 'px', animationDelay: k * 110 + 'ms' });
  } else if (kind === 'feed') {
    bump('pet-munch', 1100);
    spawn('pet-food', ['🍎', '🍓', '🥕', '🍙', '🍇', '🍪'][rnd(0, 5)], {});
  } else if (kind === 'play') {
    bump('pet-hop', 1100);
    spawn('pet-ball', '🎾', {}, 1400);
  } else {
    bump('pet-wiggle', 1100);
    for (let k = 0; k < (few ? 2 : 7); k++) spawn('pet-bubble', '🧼', { '--x': rnd(-56, 56) + 'px', animationDelay: k * 90 + 'ms', fontSize: rnd(14, 24) + 'px' }, 1700);
  }
}

async function tapEgg() {
  if (!card || card.phase !== 'egg' || busy || showing) return;
  bump('pet-wobble', 700);
  if (!calm()) navigator.vibrate?.(10);
  card.taps = Math.min(3, card.taps + 1);
  updateCard();
  if (card.taps < 3) return;
  if (navigator.onLine === false) {
    toast('Il faut être connecté pour ouvrir l\'œuf 📶', 'info');
    card.taps = 2;
    updateCard();
    return;
  }
  // the animation starts right away; the creature only shows once the server has agreed
  const res = hatchEgg();
  showHatch({ sp: null, who: '', pending: res });
  if (!(await res) && card) { card.taps = 0; updateCard(); }
}

// ------------------------------------------------------------ les animations partagées (éclosion, évolution)
const TIER_FX = ['commun', 'rare', 'epique', 'legendaire'];
const TIER_TEXT = ['Commun', 'Rare !', 'Épique !!', 'Légendaire !!!'];
function overlay(cls, label) {
  const box = h(`div.pet-show.${cls}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' });
  const back = document.activeElement;   // focus goes back there afterwards
  const close = () => {
    if (!box.isConnected || box.classList.contains('out')) return;
    box.classList.add('out');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => {
      box.remove();
      showing = false;
      if (back?.isConnected && !document.querySelector('.modal-backdrop')) back.focus?.({ preventScroll: true });
      setTimeout(() => maybeShowEvent(), 400);
    }, 260);
  };
  const revealed = () => box.classList.contains('is-revealed');
  const onKey = (e) => {
    if (e.key === 'Escape' && revealed()) close();
    // keep the keyboard inside (aria-modal): the button once it shows, the dialog itself before
    if (e.key === 'Tab') { e.preventDefault(); ((revealed() && box.querySelector('button')) || box).focus({ preventScroll: true }); }
  };
  box.addEventListener('click', (e) => { if (e.target === box && revealed()) close(); });
  document.addEventListener('keydown', onKey);
  setTimeout(() => { if (box.isConnected && !box.contains(document.activeElement)) box.focus({ preventScroll: true }); }, 0);
  showing = true;
  return { box, close };
}
const wait = (t) => new Promise((r) => { setTimeout(r, t); });
function particles(n, colors) {
  return h('div.pet-show-parts', { 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const d = 90 + Math.random() * 90;
    return h('i', { style: { background: colors[i % colors.length], '--x': Math.cos(a) * d + 'px', '--y': Math.sin(a) * d + 'px', animationDelay: Math.random() * 120 + 'ms' } });
  }));
}

/**
 * The hatching, the same for everyone: the egg shakes, cracks, bursts into light, the creature appears with its name
 * and rarity. `pending` (the member who opens it): the write in progress, the creature shows once it succeeded.
 * Reduced motion / calm mode: a short, still version.
 */
async function showHatch({ sp, who, pending = null }) {
  const quiet = calm();
  const { box, close } = overlay('pet-hatch', 'Éclosion de l\'œuf de la classe');
  const kicker = h('p.pet-show-kicker', pending ? 'L\'œuf s\'ouvre…' : `🥚 ${who} a ouvert l'œuf !`);
  const egg = h('div.pet-show-egg', drawEgg(eggSeed(), 0));
  const art = h('div.pet-show-art');
  const name = h('h3.pet-show-name');
  const tier = h('p.pet-show-tier');
  const info = h('p.pet-show-info');
  const ok = h('button.btn.btn-primary', { type: 'button', onclick: () => close() }, 'Trop mignon !');
  const stage = h('div.pet-show-stage', h('div.pet-show-rays', { 'aria-hidden': 'true' }), h('div.pet-show-glow', { 'aria-hidden': 'true' }), egg, art, h('div.pet-show-flash', { 'aria-hidden': 'true' }));
  const cardEl = h('div.pet-show-card', kicker, stage, h('div.pet-show-text', { 'aria-live': 'polite' }, name, tier, info), ok);
  box.append(cardEl);
  document.body.append(box);
  if (!quiet) {
    box.classList.add('is-shaking');
    for (const [at, k] of [[450, 1], [900, 2], [1300, 3]]) setTimeout(() => { if (box.isConnected) egg.replaceChildren(drawEgg(eggSeed(), k)); }, at);
    navigator.vibrate?.([20, 60, 20, 60, 40]);
  }
  const [res] = await Promise.all([pending, wait(quiet ? 0 : 1600)]);
  if (pending && !res) { close(); return; }
  const species = pending ? res.sp : sp;
  const S = SPECIES[species];
  const T = S.tier;
  box.dataset.tier = TIER_FX[T];
  art.append(drawCreature(species, 1, { mood: 'happy', label: `${S.name}, ${TIERS[T].label}` }));
  name.textContent = S.name;
  tier.className = `pet-show-tier pet-rarity r-${TIER_FX[T]}`;
  tier.textContent = TIER_TEXT[T];
  info.replaceChildren(`${ELEMENTS[S.element].emoji} ${ELEMENTS[S.element].label} · ${FAMILIES[S.family].label}`,
    pending && res.isNew ? h('span.pet-new', ' · ✨ Nouvelle espèce dans l\'Encyclopédie !') : '');
  if (pending) kicker.textContent = `🎉 C'est un ${S.name} !`;
  if (!quiet) {
    stage.append(particles(18 + T * 10, T === 3 ? ['#ffd36b', '#fff3b0', '#ffb84d', '#ffffff'] : T === 2 ? ['#c79bff', '#ff8ff0', '#ffffff', '#8fd0ff'] : T === 1 ? ['#8fd0ff', '#62c6ff', '#ffffff', '#b8f0ff'] : ['#ff9cc8', '#ffd35c', '#6fd47e', '#62c6ff']));
    box.classList.add('is-burst');
    play('level');
    await wait(160);
  }
  box.classList.remove('is-shaking');
  box.classList.add('is-revealed');
  ok.focus({ preventScroll: true });
}

/** "X a évolué !": a smaller celebration (glow, flash, the new stage). */
async function showEvolve({ sp, from, to, who }) {
  const quiet = calm();
  const S = SPECIES[sp];
  const { box, close } = overlay('pet-evolve', `${S.name} a évolué`);
  box.dataset.tier = TIER_FX[S.tier];
  const art = h('div.pet-show-art', drawCreature(sp, from, 'idle'));
  const ok = h('button.btn.btn-primary', { type: 'button', onclick: () => close() }, 'Bravo !');
  const stage = h('div.pet-show-stage', h('div.pet-show-glow', { 'aria-hidden': 'true' }), art, h('div.pet-show-flash', { 'aria-hidden': 'true' }));
  box.append(h('div.pet-show-card',
    h('p.pet-show-kicker', who ? `✨ Grâce à ${who}…` : '✨ Grâce à ton soin…'), stage,
    h('div.pet-show-text', h('h3.pet-show-name', `${S.name} a évolué !`), h('p.pet-show-info', `Il est maintenant ${stageTitle(sp, to)}. Continuez à en prendre soin !`)), ok));
  document.body.append(box);
  if (!quiet) {
    box.classList.add('is-charging');
    await wait(1200);
    box.classList.add('is-burst');
    await wait(180);
  }
  art.replaceChildren(drawCreature(sp, to, { mood: 'happy', label: `${S.name} ${stageTitle(sp, to)}` }));
  if (!quiet) stage.append(particles(16, ['#ffd36b', '#ffffff', '#ff9cc8', '#8fd0ff']));
  play('level');
  box.classList.remove('is-charging');
  box.classList.add('is-revealed');
  ok.focus({ preventScroll: true });
}

// ------------------------------------------------------------ menu, pension, souvenirs, aide
export function openPetMenu() {
  const n = petNow(pet, now());
  const item = (emoji, label, fn) => h('button.pet-menu-item', { type: 'button', onclick: () => { m.close(); fn(); } }, h('span', { 'aria-hidden': 'true' }, emoji), label);
  const m = modal({
    title: '🐾 Le compagnon de la classe',
    body: h('div.pet-menu',
      item('📖', 'Encyclopédie', openDex),
      n.phase === 'pet' && canBoard() ? item('🏖️', n.boarding ? 'Prolonger la pension (vacances)' : 'Pension (vacances)', openBoarding) : null,
      memories().length ? item('☁️', 'Souvenirs', openMemories) : null,
      item('❔', 'Comment ça marche ?', openHelp)),
  });
}

function openBoarding() {
  const n = petNow(pet, now());
  if (n.phase !== 'pet' || !canBoard()) return;
  const name = SPECIES[n.species].name;
  const select = h('select', { 'aria-label': 'Durée de la pension' },
    [3, 7, 10, 14, 21, 30, 45, 62].map((d) => h('option', { value: String(d), selected: d === 14 }, `${d} jours`)));
  modal({
    title: '🏖️ Pension (vacances)',
    body: h('div.slot-form',
      h('p', `Les vacances arrivent ? ${name} peut se reposer à la pension : pendant ce temps, il ne perd aucun niveau (et n'en gagne pas non plus).`),
      h('label.field', h('span', 'Combien de temps ?'), select),
      h('p.hint', 'Réservé aux délégués. Le premier soin d\'un membre arrête la pension. Renouvelable.')),
    actions: [{ label: 'Annuler' }, { label: 'Mettre en pension', variant: 'btn-primary', onClick: async () => {
      if (await sendToBoarding(Number(select.value))) toast('🏖️ Bonnes vacances à toute la classe !', 'success');
    } }],
  });
}

function openMemories() {
  modal({
    title: '☁️ Souvenirs',
    body: h('div.pet-memories',
      h('p.muted.small', 'Les compagnons de la classe qui sont partis au pays des nuages. Merci à eux !'),
      h('ul.pet-memory-list', memories().map((x) => h('li',
        h('img', { src: creatureURL(x.s, Math.max(1, stageOf(x.s, Math.max(1, int(x.b, 1)))), 'ghost'), alt: '', width: 56, height: 56, decoding: 'async' }),
        h('span', h('b', SPECIES[x.s].name), h('small.muted', ` · compagnon n°${int(x.g, 1)} · niveau max ${int(x.b, 1)}`)))))),
  });
}

export function openHelp() {
  const A = PET.ACTS;
  modal({
    title: '❔ Comment ça marche ?',
    body: h('div.pet-help',
      h('p', 'Un seul compagnon pour toute la classe : chacun peut s\'en occuper. Tes soins ont leur propre temps de recharge (ceux des autres aussi) : il faut être plusieurs pour bien le faire grandir !'),
      h('p', `${A.pet.emoji} Caresse-le (toutes les heures), ${A.feed.emoji} nourris-le (toutes les 4 h), ${A.play.emoji} joue avec lui (toutes les 3 h) et ${A.wash.emoji} lave-le (toutes les 12 h). Chaque soin donne des points d'affection : 100 points = 1 niveau.`),
      h('p', 'Il évolue en grandissant : Bébé, Junior, Adulte… et même Majestueux pour les espèces rares. La prochaine évolution reste une surprise !'),
      h('p', 'Pas de panique pour le week-end : il peut rester 3 jours sans soins. Après, il perd 1 niveau par jour. Pendant les vacances, les délégués peuvent le mettre en pension : rien ne bouge.'),
      h('p', 'S\'il arrive au niveau 0, il s\'envole au pays des nuages et n\'importe qui peut ouvrir un nouvel œuf. L\'Encyclopédie de la classe, elle, ne s\'efface jamais.'),
      h('p', 'Personne ne choisit l\'espèce : elle dépend de l\'instant exact où l\'œuf est déposé. 60 % commun, 28 % rare, 10 % épique, 2 % légendaire. 100 espèces à découvrir !'),
      h('p.hint', '👁️ La classe voit le compagnon, son niveau et qui s\'en est occupé (et combien de fois). Rien d\'autre.')),
  });
}

// ------------------------------------------------------------ Encyclopédie de la classe (100 espèces, les inconnues en « ? »)
export function dexSummary(p = pet) {
  const codes = dexCodes(p);
  return { species: dexSpecies(codes).size, stages: codes.length, total: SPECIES.length };
}

const lazy = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    lazy.unobserve(e.target);
    e.target.src = e.target.dataset.src;
  }
}, { rootMargin: '200px' }) : null;
function lazyImg(src, size) {
  const img = h('img', { alt: '', width: size, height: size, decoding: 'async' });
  if (lazy) { img.dataset.src = src; lazy.observe(img); } else img.src = src;
  return img;
}

export function openDex() {
  const codes = dexCodes(pet);
  const seen = (sp, st) => codes.includes(sp * 10 + st);
  const grid = h('div.dex-grid');
  const filter = { el: -1, tier: -1 };
  const chips = h('div.dex-filters', { role: 'group', 'aria-label': 'Filtrer' });
  const s = dexSummary();
  const draw = () => {
    grid.replaceChildren(...SPECIES.filter((S) => (filter.el < 0 || S.element === filter.el) && (filter.tier < 0 || S.tier === filter.tier)).map((S) => {
      const stages = Array.from({ length: S.stages }, (_, k) => seen(S.id, k + 1));
      const top = stages.lastIndexOf(true) + 1;
      const known = top > 0;
      return h(`button.dex-cell${known ? '.known' : ''}`, { type: 'button', onclick: () => openSpecies(S.id),
        'aria-label': known ? `${S.name}, ${TIERS[S.tier].label}, ${stages.filter(Boolean).length} stades sur ${S.stages}` : `Espèce inconnue n°${S.id + 1}` },
      known ? lazyImg(creatureURL(S.id, top, 'idle'), 64) : h('span.dex-unknown', { 'aria-hidden': 'true' }, '?'),
      h('b', known ? S.name : `n°${S.id + 1}`),
      known ? h(`small.pet-rarity.r-${TIERS[S.tier].id}`, TIERS[S.tier].label) : h('small.muted', '???'),
      known ? h('span.dex-dots', { 'aria-hidden': 'true' }, stages.map((x) => (x ? '●' : '○')).join('')) : null);
    }));
  };
  const chip = (label, key, val) => {
    const b = h('button.chip-btn', { type: 'button', 'aria-pressed': String(filter[key] === val), onclick: () => {
      filter[key] = filter[key] === val ? -1 : val;
      for (const c of chips.querySelectorAll('button')) c.setAttribute('aria-pressed', String(filter[c.dataset.k] === Number(c.dataset.v)));
      draw();
    } }, label);
    b.dataset.k = key;
    b.dataset.v = String(val);
    return b;
  };
  chips.append(...ELEMENTS.map((E, i) => chip(`${E.emoji} ${E.label}`, 'el', i)), ...TIERS.map((T, i) => chip(T.label, 'tier', i)));
  draw();
  modal({ title: '📖 Encyclopédie de la classe', wide: true, body: h('div.dex',
    h('p.dex-count', h('b', `${s.species}/${s.total}`), ` espèces découvertes par la classe · ${s.stages} stades`),
    h('div.dex-progress', { role: 'progressbar', 'aria-label': 'Espèces découvertes', 'aria-valuemin': '0', 'aria-valuemax': String(s.total), 'aria-valuenow': String(s.species) }, h('i', { style: { width: `${Math.round((s.species / s.total) * 100)}%` } })),
    chips, grid, h('p.hint', 'Chaque compagnon de la classe ajoute son espèce, puis chacune de ses évolutions. Le reste demeure un mystère « ? »… pour l\'instant.')) });
}

function openSpecies(sp) {
  const S = SPECIES[sp];
  const codes = dexCodes(pet);
  const known = codes.some((c) => Math.floor(c / 10) === sp);
  modal({
    title: known ? `${ELEMENTS[S.element].emoji} ${S.name}` : '❔ Espèce mystère',
    body: h('div.dex-species',
      known ? h('p', rarityChip(sp), ` ${FAMILIES[S.family].label} · ${ELEMENTS[S.element].label}`) : h('p', 'Personne dans la classe ne l\'a encore rencontrée… le prochain œuf, peut-être ?'),
      known ? h('div.dex-stages', Array.from({ length: S.stages }, (_, k) => {
        const ok = codes.includes(sp * 10 + k + 1);
        return h('figure', h('img', { src: creatureURL(sp, k + 1, 'idle', !ok), alt: '', width: 96, height: 96, decoding: 'async' }),
          h('figcaption', ok ? stageTitle(sp, k + 1) : '???'));
      })) : h('div.dex-stages', h('figure', h('span.dex-unknown.big', { 'aria-hidden': 'true' }, '?'), h('figcaption', '???')))),
  });
}
