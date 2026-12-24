// Class key lifecycle: bootstrap, unwrap, share with members, rotate after removals, reset after password loss.
import { collection, doc, getDoc, getDocs, query, where, limit, setDoc, writeBatch, deleteDoc, runTransaction } from 'firebase/firestore';
import { db, sub, classRef, userRef, plain } from './fb.js';
import { state, emit, isDelegate } from './state.js';
import { generateClassKey, wrapClassKey, unwrapClassKey, createIdentity, storePrivateKey, storeClassKey, keyCheck } from './crypto.js';
import { keyTrusted, trustedOnly, rekeyed } from './pins.js';

/** Epochs whose key doesn't match the fingerprint of the class: never used to write, never passed on. */
const suspect = new Set();
const verified = new Set();
export const currentKey = () => (suspect.has(state.cls?.key_epoch) ? undefined : state.classKeys.get(state.cls?.key_epoch));
const goodKeys = () => [...state.classKeys].filter(([epoch]) => !suspect.has(epoch));
/** Device copy of the class keys, used to decrypt push notifications while the app is closed. */
const persistKeys = () => Promise.allSettled([...state.classKeys].map(([epoch, key]) => storeClassKey(state.cls.id, epoch, key)));
const shareRef = (cid, epoch, uid) => sub(cid, 'shares', `${epoch}_${uid}`);

async function shareDoc(key, epoch, userId, publicKey) {
  const w = await wrapClassKey(key, state.privateKey, publicKey, { classId: state.cls.id, epoch, userId });
  return { epoch, user_id: userId, from_user_id: state.me.id, from_public_key: state.me.public_key, to_public_key: publicKey, iv: w.iv, wrapped: w.wrapped };
}

let loadedFor = null;
const dropped = new Set();   // fake shares already erased by this page (never in a loop)
/** True when the key is the real one of that epoch, or when nothing says otherwise (keys older than the fingerprints). */
async function keyOk(key, epoch) {
  const expected = state.cls.key_check?.[epoch];
  return !expected || expected === await keyCheck(key, state.cls.id, epoch);
}

export async function loadKeys() {
  const cid = state.cls.id;
  if (loadedFor !== cid) { loadedFor = cid; suspect.clear(); verified.clear(); dropped.clear(); }
  const mine = (await getDocs(query(sub(cid, 'shares'), where('user_id', '==', state.me.id)))).docs.map(plain);

  if (!mine.length && isDelegate()) {
    // Brand-new class: the delegate creates the first key.
    const any = await getDocs(query(sub(cid, 'shares'), limit(1)));
    if (any.empty && state.cls.key_check?.[state.cls.key_epoch]) {
      // Alone in the class after a forgotten password: the key of that number is lost for good, and another one under the
      // same number would be taken for a fake (key_check). A new number is started.
      await rotateKey().catch((err) => console.warn('Nouvelle clé', err));
    } else if (any.empty) {
      const key = await generateClassKey();
      try {
        const epoch = state.cls.key_epoch;
        const batch = writeBatch(db);
        batch.set(shareRef(cid, epoch, state.me.id), await shareDoc(key, epoch, state.me.id, state.me.public_key));
        if (epoch === 1 && !state.cls.key_check) batch.update(classRef(cid), { key_check: { 1: await keyCheck(key, cid, 1) } });
        await batch.commit();
        state.classKeys.set(epoch, key);
      } catch (err) { console.warn('Initialisation de la clé', err); }
    }
  }

  for (const s of mine.sort((a, b) => a.epoch - b.epoch)) {
    const held = state.classKeys.get(s.epoch);
    if (held && !suspect.has(s.epoch) && (verified.has(s.epoch) || !state.cls.key_check?.[s.epoch])) continue;
    try {
      // A key handed out by someone whose own key has just changed waits until that person is checked (js/pins.js).
      const from = state.members.get(s.from_user_id);
      if (!held && from && from.public_key === s.from_public_key && !(await keyTrusted(from))) continue;
      const key = held && !suspect.has(s.epoch) ? held : await unwrapClassKey(s, state.privateKey, { classId: cid, userId: state.me.id });
      if (state.cls?.id !== cid) return;
      state.classKeys.set(s.epoch, key);
      if (await keyOk(key, s.epoch)) { suspect.delete(s.epoch); if (state.cls.key_check?.[s.epoch]) verified.add(s.epoch); continue; }
      // Not the key of the class: someone planted it. Kept for reading only, and the share is erased so that an honest
      // member hands out the real one.
      suspect.add(s.epoch);
      console.warn('Clé de classe inattendue', s.epoch);
      const id = `${s.epoch}|${s.wrapped}`;
      if (s.from_user_id !== state.me.id && !dropped.has(id) && dropped.size < 5) {
        dropped.add(id);
        await deleteDoc(shareRef(cid, s.epoch, state.me.id)).catch(() => {});
      }
    } catch (err) {
      console.warn('Impossible de déballer la clé', s.epoch, err);
    }
  }
  persistKeys();
  emit('keys');
}

/** Share documents for every epoch we hold, the latest first, addressed to one member (used when approving). */
export async function sharesFor(userId, publicKey) {
  const out = [];
  for (const [epoch, key] of goodKeys().sort(([a], [b]) => b - a)) out.push(await shareDoc(key, epoch, userId, publicKey));
  return out;
}
/**
 * The security rules may look at 20 other documents at most per batch, and each share makes them look at one more (the
 * member's profile, or my own share of that epoch): beyond this number, a batch of shares is refused as a whole.
 */
export const SHARES_PER_BATCH = 12;
/** Writes the shares that didn't fit in the first batch. One already there (or refused) never stops the others. */
export async function writeShares(shares) {
  for (let i = 0; i < shares.length; i += SHARES_PER_BATCH) {
    const part = shares.slice(i, i + SHARES_PER_BATCH);
    const batch = writeBatch(db);
    part.forEach((s) => batch.set(shareRefFor(s.epoch, s.user_id), s));
    await batch.commit().catch(() => Promise.allSettled(part.map((s) => setDoc(shareRefFor(s.epoch, s.user_id), s))));
  }
}
export const shareRefFor = (epoch, userId) => shareRef(state.cls.id, epoch, userId);

let sharing = null;
let again = false;
const fullKey = () => `cc-shares-checked-${state.cls.id}`;
/** Once a day on a delegate's device, every key of every member is checked (the collection grows with each new key). */
function fullCheckDue() {
  if (!isDelegate()) return false;
  try { return Date.now() - Number(localStorage.getItem(fullKey()) || 0) > 864e5; } catch { return false; }
}
/**
 * Hands keys to any active member missing some, as long as their key is the one this device knows (js/pins.js).
 * Runs on every online client; duplicates are rejected by the rules. Only the current key is looked at (few reads);
 * someone who doesn't have it gets all the ones they miss. A member not validated yet (probation) only gets the current one.
 */
export function shareNeeded() {
  if (sharing) { again = true; return sharing; }
  if (!state.classKeys.size || !state.cls) return sharing;
  sharing = (async () => {
    try {
      await new Promise((r) => setTimeout(r, isDelegate() ? 150 : 500 + Math.random() * 2000));
      const cid = state.cls.id;
      const now = state.cls.key_epoch;
      const full = fullCheckDue();
      const load = async (...filters) => (await getDocs(filters.length ? query(sub(cid, 'shares'), ...filters) : sub(cid, 'shares')))
        .docs.map((d) => [d.id, d.get('to_public_key')]);
      const have = new Map(await load(...(full ? [] : [where('epoch', '==', now)])));
      const jobs = [];
      for (const m of await trustedOnly([...state.members.values()].filter((x) => x.status === 'active'))) {
        const mine = `${now}_${m.id}`;
        const lacks = !have.has(mine) || (have.get(mine) && have.get(mine) !== m.public_key);
        const back = rekeyed.delete(m.id);
        if (!full && !lacks && !back) continue;
        if (!full && !m.probation) for (const [id, k] of await load(where('user_id', '==', m.id))) have.set(id, k);
        for (const [epoch, key] of goodKeys()) {
          if (m.probation && epoch !== now) continue;
          const id = `${epoch}_${m.id}`;
          // A share left from before that member's key changed can't be opened any more: a delegate replaces it.
          const stale = have.has(id) && have.get(id) && have.get(id) !== m.public_key && isDelegate();
          if (have.has(id) && !stale) continue;
          jobs.push((stale ? deleteDoc(shareRef(cid, epoch, m.id)) : Promise.resolve())
            .then(() => shareDoc(key, epoch, m.id, m.public_key)).then((d) => setDoc(shareRef(cid, epoch, m.id), d)));
        }
      }
      const done = await Promise.allSettled(jobs);
      if (full && done.every((r) => r.status === 'fulfilled')) { try { localStorage.setItem(fullKey(), String(Date.now())); } catch { /* ignore */ } }
    } catch (err) {
      console.warn('Partage de clés', err);
    } finally {
      sharing = null;
      if (again) { again = false; shareNeeded(); }
    }
  })();
  return sharing;
}

/**
 * New key epoch: removed members can no longer read future messages. Returns the members left out because their own key
 * changed and nobody checked it yet (they get the class key as soon as someone does).
 */
export async function rotateKey() {
  const cid = state.cls.id;
  const cls = plain(await getDoc(classRef(cid)));
  const members = (await getDocs(query(collection(db, 'users'), where('class_id', '==', cid)))).docs.map(plain)
    .filter((m) => m.status === 'active');
  const epoch = cls.key_epoch + 1;
  const key = await generateClassKey();
  const check = await keyCheck(key, cid, epoch);
  const trusted = await trustedOnly(members);
  const batch = writeBatch(db);
  batch.update(classRef(cid), { key_epoch: epoch, [`key_check.${epoch}`]: check });
  // Mine in the first batch (it allows the following ones), then everybody else's.
  const shares = [];
  for (const m of [...trusted].sort((a, b) => (b.id === state.me.id) - (a.id === state.me.id))) shares.push(await shareDoc(key, epoch, m.id, m.public_key));
  shares.slice(0, SHARES_PER_BATCH).forEach((s) => batch.set(shareRef(cid, epoch, s.user_id), s));
  await batch.commit();
  state.classKeys.set(epoch, key);
  state.cls.key_epoch = epoch;
  state.cls.key_check = { ...cls.key_check, [epoch]: check };
  persistKeys();
  emit('keys');
  await writeShares(shares.slice(SHARES_PER_BATCH));
  return members.filter((m) => !trusted.includes(m));
}

/**
 * Replaces private/{uid} only if it is still the version read before: never over a newer one (password changed in the
 * meantime on another device), which would lock the account out.
 */
export function replacePrivate(uid, seen, next) {
  const ref = doc(db, 'private', uid);
  return runTransaction(db, async (t) => {
    const now = await t.get(ref);
    if (now.get('enc_private_key') !== seen.enc_private_key) throw new Error('Tes clés viennent de changer sur un autre appareil : réessaie.');
    t.set(ref, next);
  });
}

/**
 * After a password reset the old private key can't be decrypted anymore: create a new identity,
 * drop our stale shares, and let classmates re-share every key with the new public key. Returns true when a delegate
 * has to approve the account again, 'check' for the only delegate of a class (a classmate compares the number instead).
 */
export async function resetIdentity(uid, password) {
  const identity = await createIdentity(password);
  const me = plain(await getDoc(userRef(uid)));
  if (me.class_id && me.status === 'active') {
    const old = await getDocs(query(sub(me.class_id, 'shares'), where('user_id', '==', uid)));
    await Promise.allSettled(old.docs.map((d) => deleteDoc(d.ref)));
  }
  // A new key must be approved again by a delegate before classmates re-share the class keys with it: otherwise
  // whoever got into the e-mail box (password reset) would silently receive the whole history. A delegate goes
  // through the same approval when another delegate (or an acting deputy) can approve them; the only delegate of the
  // class stays in it (nobody else could approve them), but the other devices share nothing with the new key until
  // someone has compared its number (js/pins.js).
  let revalidate = !!me.class_id && me.status === 'active';
  if (revalidate && me.role === 'delegate') {
    const others = await getDocs(query(collection(db, 'users'), where('class_id', '==', me.class_id))).catch(() => null);
    revalidate = !!others?.docs.some((d) => d.id !== uid && d.get('status') === 'active' && (d.get('role') === 'delegate'
      || (d.get('role') === 'deputy' && (d.get('acting_until')?.toMillis?.() || 0) > Date.now())));
  }
  // Both halves of the key together: one without the other would make the account unusable.
  const batch = writeBatch(db);
  batch.set(doc(db, 'private', uid), identity.stored);
  batch.update(userRef(uid), revalidate ? { public_key: identity.publicKey, status: 'pending' } : { public_key: identity.publicKey });
  await batch.commit();
  state.privateKey = identity.privateKey;
  state.classKeys.clear();
  await storePrivateKey(uid, identity.privateKey);
  return revalidate || (me.class_id && me.status === 'active' ? 'check' : false);
}
