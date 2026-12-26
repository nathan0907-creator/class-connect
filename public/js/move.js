// The site has a new address, with its own app to install. Browsers keep each address apart: the session and the
// encryption keys saved here can't be read by the new one. Rather than asking for the password again, this page hands
// them over to the new one, window to window, inside the browser: nothing goes through the address bar or a server, and
// each side checks who it talks to. Nobody is forced: this app keeps working for those who stay, or when it fails.
import { FIREBASE_CONFIG, MOVE_OPEN, NEW_SITE, OLD_SITE } from './config.js';
import { $$, h, confirmDialog, toast } from './ui.js';
import { showInstallGuide } from './install-guide.js';

const AUTH_DB = 'firebaseLocalStorageDb', AUTH_STORE = 'firebaseLocalStorage';
const KEYS_DB = 'classconnect', KEYS_STORE = 'keys';
const STAYED = 'cc-stay', MOVED = 'cc-moved';
const ASK_AGAIN = 7 * 24 * 3600e3;   // someone who stays is asked again a week later
// Tied to this address (quick login, notifications, install state): meaningless on the other one.
const HERE_ONLY = new Set(['cc-passkey', 'cc-push-doc', 'cc-installed', 'cc-install-asked', 'cc-orbi-ia', 'cc-orbi-essai', STAYED, MOVED]);

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private browsing */ } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const problem = (code) => Object.assign(new Error(code), { code });
const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => {}), wait(ms)]);

// Local test: http://localhost:5173/?demenagement is the old address, http://127.0.0.1:5173 the new one.
const TEST = location.hostname === 'localhost' && (new URLSearchParams(location.search).has('demenagement') || (() => { try { return !!sessionStorage.getItem('cc-move-test'); } catch { return false; } })());
if (TEST) sessionStorage.setItem('cc-move-test', '1');
const target = () => (TEST ? location.origin.replace('localhost', '127.0.0.1') + '/' : NEW_SITE);
const leaving = () => TEST || (MOVE_OPEN && location.href.startsWith(OLD_SITE));
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Opens a database only if it exists (opening would create it empty). Resolves to null otherwise. */
function openExisting(name, store) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    let created = false;
    req.onupgradeneeded = () => { created = true; req.transaction.abort(); };
    req.onerror = () => (created ? resolve(null) : reject(req.error));
    req.onsuccess = () => {
      if (req.result.objectStoreNames.contains(store)) resolve(req.result);
      else { req.result.close(); resolve(null); }
    };
  });
}
async function rows(name, store) {
  const db = await openExisting(name, store);
  if (!db) return [];
  try {
    return await new Promise((resolve, reject) => {
      const s = db.transaction(store).objectStore(store);
      const keys = s.getAllKeys(), values = s.getAll();
      values.onsuccess = () => resolve(keys.result.map((k, i) => [k, values.result[i]]));
      values.onerror = () => reject(values.error);
    });
  } finally { db.close(); }
}
async function empty(name, store) {
  const db = await openExisting(name, store);
  if (!db) return;
  try {
    await new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      t.objectStore(store).clear();
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
  } finally { db.close(); }
}
/** The session kept here; rejects when the browser doesn't answer (never leaves a screen waiting for ever). */
const sessions = () => Promise.race([
  rows(AUTH_DB, AUTH_STORE).then((all) => all.filter(([k]) => String(k).startsWith('firebase:authUser:'))),
  wait(3000).then(() => { throw problem('silent'); }),
]);

/**
 * Is anything written offline still waiting to be sent? Read in Firestore's own queue: asking Firestore itself depends
 * on the network, and a slow one would hold back someone who has nothing waiting. Unknown counts as « yes ».
 */
const waiting = () => Promise.race([
  rows(`firestore/[DEFAULT]/${FIREBASE_CONFIG.projectId}/main`, 'mutations').then((all) => all.length > 0),
  wait(3000).then(() => true),
]).catch(() => true);

async function belongings() {
  const settings = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith('cc-') && !HERE_ONLY.has(k)) settings.push([k, localStorage.getItem(k)]);
  }
  const auth = await sessions();
  const keys = await Promise.race([rows(KEYS_DB, KEYS_STORE), wait(4000).then(() => { throw problem('silent'); })]);
  return { cc: 'belongings', auth, keys, settings };
}

/** The new address answers from here (some school networks block sites): otherwise nobody is sent there. */
function reachable() {
  return new Promise((resolve) => {
    const img = new Image();
    const end = (ok) => { clearTimeout(timer); resolve(ok); };
    const timer = setTimeout(() => end(false), 4000);
    img.onload = () => end(true);
    img.onerror = () => end(false);
    img.src = `${target()}favicon.ico?t=${Date.now()}`;
  });
}

/** Opens the new address and gives it what this device kept; resolves to that window, which then waits for a last word. Call it from a click (a window opened otherwise is blocked). */
function handOver(sent, signal) {
  const site = new URL(target());
  const win = window.open(`${site.href}transfert.html`, '_blank');
  if (!win) return Promise.reject(problem('blocked'));
  return new Promise((resolve, reject) => {
    let given = false;
    const started = Date.now();
    const end = (err) => {
      clearInterval(watch);
      window.removeEventListener('message', hear);
      if (!err) return resolve({ win, origin: site.origin });
      try { win.close(); } catch { /* already gone */ }
      reject(err);
    };
    const watch = setInterval(() => {
      if (signal.aborted) end(problem('aborted'));
      else if (win.closed) end(problem('closed'));
      else if (Date.now() - started > 45_000) end(problem('late'));
    }, 400);
    async function hear(e) {
      if (e.origin !== site.origin || e.source !== win) return;
      if (e.data?.cc === 'ready' && !given) {   // repeated by the new page until it is answered
        given = true;
        // Messages written offline leave from here first: the new app would not know them.
        if (!(await sent())) return end(problem('unsent'));
        if (signal.aborted) return end(problem('aborted'));
        try { win.postMessage(await belongings(), site.origin); } catch (err) { end(err); }
      }
      if (e.data?.cc === 'done') end();
      if (e.data?.cc === 'other') end(problem('other'));
      if (e.data?.cc === 'failed') end(problem('refused'));
    }
    window.addEventListener('message', hear);
  });
}

/**
 * What must not stay on a shared computer: keys, drafts, offline copy of the class. The databases are emptied, never
 * deleted: a deletion waits for the other tabs to close, and blocks every later opening meanwhile.
 */
async function forget(clearOfflineData) {
  for (const k of Object.keys(localStorage)) if (k.startsWith('cc-') && !['cc-skin', MOVED, STAYED].includes(k)) localStorage.removeItem(k);
  await within(clearOfflineData(), 3000);
  await within(empty(KEYS_DB, KEYS_STORE), 3000);
  await within(caches.delete('cc-share'), 1500);
}
/** Once everything has arrived: no session, key, message or second notification stays at this address. */
async function clean({ stopPush, clearOfflineData }) {
  await within(stopPush(), 4000);
  await within(empty(AUTH_DB, AUTH_STORE), 3000);
  await forget(clearOfflineData);
  set(MOVED, '1');
}

const WHY = {
  blocked: 'Ton navigateur a bloqué la fenêtre : autorise-la, puis réessaie. Ou reste sur l\'appli actuelle.',
  closed: 'La nouvelle page s\'est fermée trop tôt. Réessaie, ou reste sur l\'appli actuelle.',
  unsent: 'Des messages attendent encore d\'être envoyés. Réessaie dans un moment, ou reste sur l\'appli actuelle : ils partiront tout seuls.',
  other: 'Un autre compte est déjà ouvert dans la nouvelle appli. Déconnecte-le là-bas, ou reste sur l\'appli actuelle.',
};

/** « Passer à la nouvelle appli » in the app, for those who stayed. */
export function initMoveButton() {
  $$('[data-action="new-app"]').forEach((b) => {
    b.hidden = !leaving();
    b.addEventListener('click', async () => {
      b.disabled = true;
      const there = await reachable();
      b.disabled = false;
      if (!there) return toast('La nouvelle appli ne répond pas d\'ici (réseau de l\'école ?). Réessaie plus tard : celle-ci marche toujours.', 'info', 7000);
      try { localStorage.removeItem(STAYED); } catch { /* ignore */ }
      location.reload();
    });
  });
}

/**
 * At the old address: offers the new app. Resolves to false when the app must start here as usual (another address, new
 * one out of reach, choice to stay), true when the visitor is on the way to the new one.
 */
export async function moveOut({ show, box, flush, stopPush, clearOfflineData }) {
  if (!leaving() || Date.now() - Number(get(STAYED) || 0) < ASK_AGAIN) return false;
  if (new URLSearchParams(location.search).has('shared')) return false;   // a file has just been shared with this app
  const known = await sessions().catch((err) => (err.code === 'silent' ? null : []));
  if (!known || !(await reachable())) return false;
  // The page asked for, invitation included (…#rejoindre=CODE).
  const q = new URLSearchParams(location.search); q.delete('demenagement');
  const next = `${target()}${q.size ? `?${q}` : ''}${location.hash}`;
  const moved = !!get(MOVED);
  const app = standalone();
  // Nothing to carry: a new visitor, or someone who has already moved, goes straight there.
  if (!known.length && !app && (moved || !get('cc-device-id'))) { location.replace(next); return true; }

  const unable = app && isIOS();   // an installed iPhone app shares nothing with Safari: the password is needed once
  const all = known.length && !unable;
  // Starts now, so that it is over when the button is pressed.
  const flushed = all ? flush().then(() => true, () => false) : null;
  const sent = async () => !(await waiting()) || (await Promise.race([flushed, wait(12_000).then(() => false)])) || !(await waiting());

  return new Promise((resolve) => {
    let abort = null, finished = false, emptied = false;
    const go = h('button.btn.btn-primary.btn-lg', { type: 'button' }, h('span', moved && !known.length ? 'Ouvrir la nouvelle appli' : 'Passer à la nouvelle appli'));
    const stay = h('button.btn.btn-ghost', { type: 'button' }, h('span', 'Rester sur l\'appli actuelle'));
    const note = h('p.muted.move-note', { role: 'status' }, all
      ? 'Un seul bouton : ton compte, tes messages et tes réglages te suivent, sans retaper ton mot de passe.'
      : unable ? 'Sur iPhone, installe-la depuis Safari et tape ton mot de passe une dernière fois. Celle-ci marche encore en attendant.'
        : moved ? 'Tu es déjà passé à la nouvelle. Une fois qu\'elle est installée, tu peux supprimer l\'icône de celle-ci.'
          : 'Même compte, même mot de passe, mêmes messages.');
    // Back to the loading screen: the usual app takes over, with its « Réessayer » if it can't start.
    const remain = () => {
      go.disabled = stay.disabled = true; set(STAYED, String(Date.now())); show('boot');
      if (emptied) location.reload(); else resolve(false);   // Firestore was closed by the cleaning: it needs a fresh page
    };
    // From an installed app, the rest happens in the browser: the new app can't be installed from inside this one.
    const elsewhere = () => { if (!app || !window.open(next, '_blank')) location.href = next; };

    go.addEventListener('click', async () => {
      if (unable) { window.open(next, '_blank'); remain(); return; }
      if (finished) { elsewhere(); return; }
      if (!all) {
        emptied = true;
        if (app) elsewhere();   // at once: a window opened later would be blocked
        await forget(clearOfflineData);
        if (!app) location.href = next;
        return;
      }
      go.disabled = true;
      note.textContent = 'On déplace tes affaires… ne ferme pas cette page.';
      const mine = abort = new AbortController();
      try {
        const { win, origin } = await handOver(sent, mine.signal);
        stay.disabled = emptied = true;
        await clean({ stopPush, clearOfflineData });
        if (!app) {
          win.postMessage({ cc: 'close' }, origin);
          location.replace(next);
          resolve(true);
          return;
        }
        win.postMessage({ cc: 'open', at: new URL(next).search + new URL(next).hash }, origin);
        note.textContent = 'C\'est fait ! Continue dans la page qui vient de s\'ouvrir et installe la nouvelle appli. Ensuite seulement, supprime cette icône.';
        go.replaceChildren(h('span', 'Ouvrir la nouvelle appli'));
        finished = true;
        go.disabled = stay.disabled = false;
      } catch (err) {
        if (err.code === 'aborted') return;
        // The session has ended, or another tab has finished the move in the meantime.
        if (!(await sessions().catch(() => [1])).length) { await forget(clearOfflineData); location.replace(next); resolve(true); return; }
        console.warn('Changement d\'appli', err);
        go.disabled = false;
        note.textContent = WHY[err.code] || 'Ça n\'a pas marché, mais rien n\'est perdu. Réessaie, ou reste sur l\'appli actuelle.';
      }
    });
    stay.addEventListener('click', async () => {
      const sure = await confirmDialog('Rester sur l\'appli actuelle ?',
        '⚠️ Elle marche encore, mais c\'est l\'ancienne : elle pourra s\'arrêter un jour. Tu pourras changer quand tu veux : Classe → Membres → « Passer à la nouvelle appli ».',
        { danger: false, label: 'Rester ici' });
      if (!sure || stay.disabled) return;
      abort?.abort();
      remain();
    });

    box.replaceChildren(
      h('span.move-icon', { 'aria-hidden': 'true' }, '📦'),
      h('h2', { id: 'moved-title' }, 'Class Connect a une nouvelle appli'),
      h('p', h('b', new URL(target()).host)),
      go, note, stay,
      h('button.link-btn', { type: 'button', onclick: () => showInstallGuide({ before: true }) }, '▶ Voir comment l\'installer (Android, iPhone)'));
    show('moved');
    go.focus({ preventScroll: true });
  });
}
