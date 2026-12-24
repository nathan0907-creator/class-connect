// New address: receives the session and the keys kept by the old one (see move.js), then closes (or becomes the new app). Only the old address,
// in the window that opened this page, is listened to.
import { FIREBASE_CONFIG, OLD_SITE } from './config.js';

const LOCAL = location.hostname === '127.0.0.1';
const from = LOCAL ? location.origin.replace('127.0.0.1', 'localhost') : OLD_SITE ? new URL(OLD_SITE).origin : null;
const say = (text) => { document.querySelector('[data-say]').textContent = text; };
const AUTH_KEY = `firebase:authUser:${FIREBASE_CONFIG.apiKey}:[DEFAULT]`;

function open(name, store, options) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);   // same version and shape as Firebase and crypto.js
    req.onupgradeneeded = () => req.result.createObjectStore(store, options);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const done = (t) => new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = t.onabort = () => reject(t.error); });

/** Puts everything away. Returns false, without touching anything, when somebody else is signed in here. */
async function settle({ auth, keys, settings }) {
  const session = Array.isArray(auth) && auth.find((r) => r?.[0] === AUTH_KEY && r[1]?.fbase_key === AUTH_KEY && r[1].value?.uid)?.[1];
  if (!session) throw new Error('session absente');
  const adb = await open('firebaseLocalStorageDb', 'firebaseLocalStorage', { keyPath: 'fbase_key' });
  const at = adb.transaction('firebaseLocalStorage', 'readwrite');
  const store = at.objectStore('firebaseLocalStorage');
  const already = await new Promise((resolve, reject) => { const r = store.get(AUTH_KEY); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  if (already && already.value?.uid !== session.value.uid) { adb.close(); return false; }
  // Same account already open here: its session may have ended since, so the one in use (the old app's) replaces it, with
  // the device it is registered as. The other settings chosen here are kept.
  // The keys first: a session without its keys would ask for the password.
  const kdb = await open('classconnect', 'keys');
  const kt = kdb.transaction('keys', 'readwrite');
  const ks = kt.objectStore('keys');
  for (const [k, v] of Array.isArray(keys) ? keys : []) {
    if (/^(priv|class|pin):/.test(k) && (v instanceof CryptoKey || typeof v === 'string')) {
      const seen = already && k.startsWith('pin:') ? ks.getKey(k) : null;
      if (seen) seen.onsuccess = () => { if (seen.result === undefined) ks.put(v, k); };
      else ks.put(v, k);
    }
  }
  await done(kt); kdb.close();
  for (const [k, v] of Array.isArray(settings) ? settings : []) {
    if (/^cc-/.test(k) && typeof v === 'string' && !(already && !k.startsWith('cc-device-') && localStorage.getItem(k) !== null)) try { localStorage.setItem(k, v); } catch { /* full: only settings */ }
  }
  const wt = adb.transaction('firebaseLocalStorage', 'readwrite');
  wt.objectStore('firebaseLocalStorage').put({ fbase_key: AUTH_KEY, value: session.value });
  await done(wt); adb.close();
  return true;
}

const old = window.opener;
if (!old || !from) location.replace('./');
else {
  let busy = false, stored = false;
  const call = () => { if (!busy) old.postMessage({ cc: 'ready' }, from); };
  const calling = setInterval(call, 1000);
  const late = setTimeout(() => { if (!busy) say('Rien n\'est arrivé. Reviens sur l\'ancienne page et réessaie.'); }, 40_000);
  window.addEventListener('message', async (e) => {
    if (e.origin !== from || e.source !== old) return;
    // The old page has tidied up: this one closes, or carries on as the new app (the old one was an installed app).
    if (stored && e.data?.cc === 'close') { window.close(); return; }
    if (stored && e.data?.cc === 'open') { location.replace(`./${/^[?#]/.test(e.data.at) ? e.data.at : ''}`); return; }
    if (e.data?.cc !== 'belongings' || busy) return;
    busy = true;
    clearInterval(calling); clearTimeout(late);
    try {
      if (!(await settle(e.data))) {
        say('Un autre compte est déjà ouvert ici : rien n\'a été changé.');
        old.postMessage({ cc: 'other' }, from);
        return;
      }
      try { localStorage.setItem('cc-just-moved', '1'); } catch { /* only the install message */ }
      stored = true;
      say('C\'est fait ! Encore une seconde…');
      old.postMessage({ cc: 'done' }, from);
      setTimeout(() => location.replace('./'), 20_000);   // no answer: the new app is ready anyway
    } catch (err) {
      console.warn('Transfert', err);
      say('Ça n\'a pas marché. Reviens sur l\'ancienne page et réessaie.');
      old.postMessage({ cc: 'failed' }, from);
    }
  });
  call();
}
