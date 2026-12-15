// End-to-end encryption primitives (Web Crypto API only).
//
//  • Password → PBKDF2 → two independent keys:
//      - authKey : sent to Supabase as the account password (the real password never leaves the device)
//      - encKey  : encrypts the user's ECDH private key, stored encrypted on the server
//  • Each class has a random AES-256-GCM key per "epoch". It is shared with each member
//    by wrapping it with ECDH(P-256) + HKDF between sender and recipient.
//  • Messages and files are encrypted with the class key; the server only stores ciphertext.

const subtle = crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();
const PBKDF2_ITERATIONS = 310_000;          // auth key (changing it would change every account's Firebase password)
// Private-key encryption: the cost is stored with the key (`kdf_iter`) so it can be raised later; keys stored
// without it were encrypted with 310 000 iterations and are re-encrypted with the current cost at the next login.
export const ENC_ITERATIONS = 600_000;
const LEGACY_ENC_ITERATIONS = 310_000;

export const toB64 = (buf) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

async function pbkdf2(password, salt, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  return subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
}

/** Password-equivalent sent to the auth server (hex, 64 chars), salted with the account e-mail. */
export async function deriveAuthKey(authEmail, password) {
  const bits = await pbkdf2(password, te.encode(`classconnect/auth/v1/${authEmail.toLowerCase()}`));
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveEncKey(password, salt, iterations = ENC_ITERATIONS) {
  const bits = await pbkdf2(password, salt, iterations);
  return subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const storedIter = (d) => (Number.isInteger(d?.kdf_iter) && d.kdf_iter >= LEGACY_ENC_ITERATIONS && d.kdf_iter <= 10_000_000 ? d.kdf_iter : LEGACY_ENC_ITERATIONS);

/** Encrypts raw PKCS#8 private-key bytes with the password: the fields stored in private/{uid}. */
async function sealPrivate(password, pkcs8) {
  const salt = rand(16);
  const iv = rand(12);
  const encKey = await deriveEncKey(password, salt, ENC_ITERATIONS);
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv }, encKey, pkcs8);
  return { enc_salt: toB64(salt), enc_private_key: toB64(encrypted), priv_iv: toB64(iv), kdf_iter: ENC_ITERATIONS };
}
async function openSealed(password, d) {
  const encKey = await deriveEncKey(password, fromB64(d.enc_salt), storedIter(d));
  return subtle.decrypt({ name: 'AES-GCM', iv: fromB64(d.priv_iv) }, encKey, fromB64(d.enc_private_key));
}

/**
 * Opens the private key with this password. `prev` is there when a password change stopped half-way: the same key, still
 * encrypted with the previous password. Whichever password the account ended up with opens it.
 */
async function openPrivate(password, d) {
  try { return await openSealed(password, d); } catch (err) {
    if (!d?.prev) throw err;
    return openSealed(password, d.prev);
  }
}

/** The same identity, encrypted again (new password, or the current KDF cost). Throws if `oldPassword` is wrong. */
export async function rewrapIdentity(oldPassword, newPassword, stored) {
  return sealPrivate(newPassword, await openPrivate(oldPassword, stored));
}
/**
 * Password change, in two documents: `during` opens with BOTH passwords (written before the account's password changes,
 * so stopping at any point never locks anyone out), `after` only with the new one. Throws if `oldPassword` is wrong.
 */
export async function passwordChange(oldPassword, newPassword, stored) {
  const pkcs8 = await openPrivate(oldPassword, stored);
  const [after, prev] = await Promise.all([sealPrivate(newPassword, pkcs8), sealPrivate(oldPassword, pkcs8)]);
  return { during: { ...after, prev }, after };
}
/** True when the stored private key uses an older (cheaper) KDF cost than today's. */
export const identityNeedsUpgrade = (stored) => storedIter(stored) < ENC_ITERATIONS;
/**
 * After a login with the account's password: the cleaned-up document to write (today's KDF cost, leftovers of a password
 * change erased), or null when there is nothing to do. If only `prev` opens, the change never reached the account: kept
 * as it is, it still opens.
 */
export async function tidyIdentity(password, stored) {
  if (!identityNeedsUpgrade(stored) && !stored.prev) return null;
  let pkcs8;
  try { pkcs8 = await openSealed(password, stored); } catch { return null; }
  return sealPrivate(password, pkcs8);
}

/** Generates the user's identity key pair and encrypts the private half with the password. */
export async function createIdentity(password) {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const spki = await subtle.exportKey('spki', pair.publicKey);
  const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey);
  const stored = await sealPrivate(password, pkcs8);
  const privateKey = await subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return {
    publicKey: toB64(spki),
    encSalt: stored.enc_salt,
    encPrivateKey: stored.enc_private_key,
    privIv: stored.priv_iv,
    kdfIter: stored.kdf_iter,
    stored,   // the document to write in private/{uid}
    privateKey,
  };
}

/** Decrypts the stored private key. Throws if the password is wrong. */
export async function unlockIdentity(password, stored) {
  const pkcs8 = await openPrivate(password, stored);
  return subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

const pubCache = new Map();
function importPublic(b64) {
  if (!pubCache.has(b64)) {
    pubCache.set(b64, subtle.importKey('spki', fromB64(b64), { name: 'ECDH', namedCurve: 'P-256' }, false, []));
  }
  return pubCache.get(b64);
}

async function pairKey(myPrivate, theirPublicB64, info) {
  const pub = await importPublic(theirPublicB64);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: pub }, myPrivate, 256);
  const hkdf = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: te.encode('classconnect/share/v1'), info: te.encode(info) },
    hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/**
 * Personal key (only I can derive it: my private key with my own public key). Used for private data such as my
 * grade book; a new identity (password reset) gives a new key, so that data can't be read anymore.
 */
export const personalKey = (myPrivate, myPublicB64, purpose) => pairKey(myPrivate, myPublicB64, `personal|${purpose}`);

/**
 * Key shared by two members only (ECDH of my private key with their public key = theirs with mine): used for the
 * private messages and calls between students. Nobody else can derive it, there is nothing to distribute.
 */
export const peerKey = (myPrivate, theirPublicB64, purpose) => pairKey(myPrivate, theirPublicB64, `peer|${purpose}`);

export const generateClassKey = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

export async function wrapClassKey(classKey, myPrivate, recipientPublicB64, { classId, epoch, userId }) {
  const k = await pairKey(myPrivate, recipientPublicB64, `${classId}|${epoch}|${userId}`);
  const iv = rand(12);
  const raw = await subtle.exportKey('raw', classKey);
  const wrapped = await subtle.encrypt({ name: 'AES-GCM', iv }, k, raw);
  return { iv: toB64(iv), wrapped: toB64(wrapped) };
}

export async function unwrapClassKey(share, myPrivate, { classId, userId }) {
  const k = await pairKey(myPrivate, share.from_public_key, `${classId}|${share.epoch}|${userId}`);
  const raw = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(share.iv) }, k, fromB64(share.wrapped));
  return subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
}

/** HMAC of a label with a class key (base64): proves that its author holds the key, and says nothing about the key. */
export async function keyTag(classKey, label) {
  const raw = await subtle.exportKey('raw', classKey);
  const mac = await subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toB64(await subtle.sign('HMAC', mac, te.encode(`classconnect/tag/v1|${label}`)));
}
/** Fingerprint of the class key of an epoch, kept in the class document (classes/{cid}.key_check). */
export const keyCheck = (classKey, classId, epoch) => keyTag(classKey, `check|${classId}|${epoch}`);

export async function encryptJSON(key, obj, aad) {
  const iv = rand(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, te.encode(JSON.stringify(obj)));
  return { iv: toB64(iv), ciphertext: toB64(ct) };
}

export async function decryptJSON(key, ivB64, ctB64, aad) {
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(ivB64), additionalData: te.encode(aad) }, key, fromB64(ctB64));
  return JSON.parse(td.decode(pt));
}

export async function encryptBytes(key, buffer) {
  const iv = rand(12);
  const data = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode('file') }, key, buffer);
  return { iv: toB64(iv), data };
}

export function decryptBytes(key, ivB64, buffer) {
  return subtle.decrypt({ name: 'AES-GCM', iv: fromB64(ivB64), additionalData: te.encode('file') }, key, buffer);
}

/** Human-comparable safety number for a public key (like Signal). */
export async function fingerprint(publicKeyB64) {
  const hash = new Uint8Array(await subtle.digest('SHA-256', fromB64(publicKeyB64)));
  const groups = [];
  for (let i = 0; i < 30; i += 5) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + hash[i + j];
    groups.push(String(n % 100000).padStart(5, '0'));
  }
  return groups.join(' ');
}

// ---- local key storage (non-extractable CryptoKey kept in IndexedDB)
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('classconnect', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('keys', mode);
    const req = fn(t.objectStore('keys'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}
export const storePrivateKey = (userId, key) => idbDo('readwrite', (s) => s.put(key, `priv:${userId}`));
export const loadPrivateKey = (userId) => idbDo('readonly', (s) => s.get(`priv:${userId}`)).catch(() => null);
/** Public keys already seen for the members of a class (see pins.js): Map uid -> key. Empty without IndexedDB. */
export async function loadPinned(classId) {
  const range = IDBKeyRange.bound(`pin:${classId}:`, `pin:${classId}:\uffff`);
  const names = await idbDo('readonly', (s) => s.getAllKeys(range));
  const values = await idbDo('readonly', (s) => s.getAll(range));
  return new Map(names.map((n, i) => [n.slice(`pin:${classId}:`.length), values[i]]));
}
export const storePin = (classId, userId, publicKey) => idbDo('readwrite', (s) => s.put(publicKey, `pin:${classId}:${userId}`)).catch(() => {});
export const clearKeys = () => idbDo('readwrite', (s) => s.clear()).catch(() => {});

/**
 * Keeps a decrypt-only, non-extractable copy of a class key on this device so the service worker can
 * show the text of a push notification while the app is closed (the server only relays ciphertext).
 */
export async function storeClassKey(classId, epoch, key) {
  const raw = await subtle.exportKey('raw', key);
  const copy = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  return idbDo('readwrite', (s) => s.put(copy, `class:${classId}:${epoch}`));
}
