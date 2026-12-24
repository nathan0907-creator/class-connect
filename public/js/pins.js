// Safety numbers remembered by this device. The public key of each classmate is pinned the first time it is seen; if it
// changes, nothing (class keys, council results, private conversations) is encrypted for the new key until someone has
// checked it: otherwise whoever took over a mailbox or the database would receive everything automatically.
// A change is accepted when
//   • a delegate or a teacher vouches for it (classes/{cid}/vouches/{uid}): approval after a password reset, or number
//     compared in person. The proof is made with the class key, so the server can't make one up;
//   • or the person using this device confirms it themselves (Classe → Membres → « Empreinte »).
import { getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { sub, plain } from './fb.js';
import { state, emit, isDelegate, isTeacher } from './state.js';
import { loadPinned, storePin, keyTag } from './crypto.js';

let pins = new Map();      // uid -> public key
let classId = null;
let ready = Promise.resolve();

/** Called when a class opens. Every other function waits for it (see keyTrusted). */
export function loadPins(cid) {
  if (classId === cid) return ready;
  classId = cid;
  pins = new Map();
  ready = loadPinned(cid).catch(() => new Map()).then((saved) => {
    if (classId !== cid) return;
    for (const [uid, key] of saved) if (!pins.has(uid)) pins.set(uid, key);
    if (changedKeys().length) emit('pins');
  });
  return ready;
}
export function forgetPins() { classId = null; pins = new Map(); ready = Promise.resolve(); }

/** Members whose new key was just accepted here: every class key they miss is looked for once (keyring.js, shareNeeded). */
export const rekeyed = new Set();
/** This device accepts that member's current key from now on. */
export function trustKey(m) {
  if (!m?.id || !m.public_key || pins.get(m.id) === m.public_key) return;
  if (pins.has(m.id)) rekeyed.add(m.id);
  pins.set(m.id, m.public_key);
  if (classId) storePin(classId, m.id, m.public_key);
}
/** The key of that member isn't the one this device knew (nothing is said for someone never seen before). */
/** This device already knew a key for that member (so they were in the class before). */
export const pinned = (id) => pins.has(id);
export const keyChanged = (m) => !!m?.public_key && m.id !== state.me?.id && pins.has(m.id) && pins.get(m.id) !== m.public_key;
/** Members in the class whose key changed and that nobody vouched for yet. */
export const changedKeys = () => [...state.members.values()].filter((m) => m.status === 'active' && keyChanged(m));

const label = (uid, publicKey, by) => `vouch|${state.cls.id}|${uid}|${publicKey}|${by}`;

/** The document to write in vouches/{uid}, or null when I can't vouch (not a delegate or teacher, no class key yet). */
export async function vouchDoc(m) {
  const epoch = state.classKeys.has(state.cls.key_epoch) ? state.cls.key_epoch : [...state.classKeys.keys()].pop();
  if (!epoch || !(isDelegate() || isTeacher()) || m.id === state.me.id) return null;
  const proof = await keyTag(state.classKeys.get(epoch), label(m.id, m.public_key, state.me.id));
  return { by: state.me.id, public_key: m.public_key, epoch, proof, created_at: serverTimestamp() };
}
export const vouchRef = (uid) => sub(state.cls.id, 'vouches', uid);

/** A vouch is good when someone else made it, for this very key, with a class key that I hold too. */
export async function vouchValid(m, v) {
  if (!v || v.by === m.id || v.public_key !== m.public_key || typeof v.proof !== 'string') return false;
  const key = state.classKeys.get(v.epoch);
  return !!key && v.proof === await keyTag(key, label(m.id, m.public_key, v.by));
}

/**
 * May something be encrypted for this member's current key? First key seen: yes, and it is remembered. Changed key: only
 * with a valid vouch (then remembered too).
 */
export async function keyTrusted(m) {
  if (!m?.public_key) return false;
  if (m.id === state.me?.id) return true;
  await ready;
  if (!keyChanged(m)) { trustKey(m); return true; }
  const snap = await getDoc(vouchRef(m.id)).catch(() => null);
  if (!snap?.exists() || !(await vouchValid(m, plain(snap)))) return false;
  trustKey(m);
  emit('pins');
  return true;
}
/** Only the members whose current key may be used. */
export async function trustedOnly(members) {
  const ok = await Promise.all(members.map((m) => keyTrusted(m)));
  return members.filter((_, i) => ok[i]);
}

/** « J'ai comparé, c'est le bon numéro »: accepted here; a delegate's or a teacher's word is also passed on to the class. */
export async function confirmKey(m) {
  trustKey(m);
  const v = await vouchDoc(m).catch(() => null);
  if (v) await setDoc(vouchRef(m.id), v).catch((err) => console.warn('Empreinte', err));
  emit('pins');
}
