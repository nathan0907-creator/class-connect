// « 🔐 Sécurité » : connected devices (with remote logout), quick login with a passkey, quiet hours and the
// morning summary. Devices are listed in devices/{uid}_{deviceId}, readable only by their owner.
import { doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, collection, query, where, getDocs, serverTimestamp } from 'firebase/firestore';
import { reauthenticateWithCredential, EmailAuthProvider, updatePassword } from 'firebase/auth';
import { db, plain, auth, saltEmail, userRef } from './fb.js';
import { state, emit } from './state.js';
import { $$, h, modal, toast, toastError, fmtDay, fmtTime } from './ui.js';
import { unlockIdentity, passwordChange, deriveAuthKey } from './crypto.js';
import { replacePrivate } from './keyring.js';
import { passwordProblem, MIN_PASSWORD } from './password.js';
import { passkeySupported, savedPasskey, enrollPasskey, forgetPasskey, passkeyError } from './passkey.js';
import { pushPrefs, savePushPrefs } from './push.js';
import { notifyOn, syncPush } from './notify.js';

const DEVICE_KEY = 'cc-device-id';
const LIVE_KEY = 'cc-device-live';   // this id is registered: if its entry disappears, it was removed from another device
let unsub = null;
let leaving = false;
let revokedHere = false;

function localId() {
  let id = '';
  try { id = localStorage.getItem(DEVICE_KEY) || ''; } catch { /* ignore */ }
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) {
    id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    try { localStorage.setItem(DEVICE_KEY, id); } catch { /* ignore */ }
  }
  return id;
}
const myDeviceId = () => `${state.me.id}_${localId()}`;
const setLive = (id) => { try { if (id) localStorage.setItem(LIVE_KEY, id); else localStorage.removeItem(LIVE_KEY); } catch { /* ignore */ } };
const isLive = (id) => { try { return localStorage.getItem(LIVE_KEY) === id; } catch { return false; } };
const deviceRef = (id) => doc(db, 'devices', id);

/** "Chrome · Windows", "Safari · iPhone"… (only the kind of device, nothing that identifies it). */
export function deviceName(ua = navigator.userAgent) {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Appareil';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navigateur';
  const app = matchMedia('(display-mode: standalone)').matches ? ' (appli)' : '';
  return `${browser} · ${os}${app}`;
}

/** Registers this device and logs it out as soon as it is disconnected from another one. */
export async function startDevice() {
  stopDevice();
  const id = myDeviceId();
  try {
    const snap = await getDoc(deviceRef(id));
    if (!snap.exists()) {
      // Disconnected, then taken off the list before this device came back online: still disconnected.
      if (isLive(id) && !snap.metadata.fromCache) return kicked();
      await setDoc(deviceRef(id), { uid: state.me.id, name: deviceName(), created_at: serverTimestamp(), last_seen: serverTimestamp(), revoked: false });
    } else if (snap.get('revoked')) {
      return kicked();
    } else if (Date.now() - (snap.get('last_seen')?.toMillis?.() || 0) > 3600e3 || snap.get('name') !== deviceName()) {
      await updateDoc(deviceRef(id), { last_seen: serverTimestamp(), name: deviceName() });
    }
    setLive(id);
  } catch { return; }   // offline: checked again next time
  let seen = false;
  unsub = onSnapshot(deviceRef(id), (snap) => {
    if (snap.exists()) seen = true;
    if (leaving || snap.metadata.hasPendingWrites) return;
    if ((snap.exists() && snap.get('revoked')) || (seen && !snap.exists() && !snap.metadata.fromCache)) kicked();
  }, () => {});
}
export function stopDevice() { unsub?.(); unsub = null; }

/**
 * Login with the password on a device that had been disconnected (or whose session had expired): it starts again under a
 * new id, instead of being thrown out because of its old entry.
 */
export async function freshDevice(uid) {
  const id = `${uid}_${localId()}`;
  const snap = await getDoc(deviceRef(id));
  if (snap.exists() && !snap.get('revoked')) return;
  setLive(null);
  if (snap.exists()) try { localStorage.removeItem(DEVICE_KEY); } catch { /* ignore */ }
}

/** « Fermer toutes mes autres sessions » was used after this session was opened: the server refuses it everything. */
export async function sessionClosed(me = state.me) {
  if (!me?.sessions_after || !auth.currentUser) return false;
  try { return Number((await auth.currentUser.getIdTokenResult()).claims.auth_time) < me.sessions_after; } catch { return false; }
}
/** Same check a little later: another tab of the browser that closed the sessions first has to receive the new session. */
export function recheckSession() {
  setTimeout(async () => { if (await sessionClosed()) kicked(); }, 6000);
}

export function kicked() {
  if (leaving) return;
  leaving = true;
  // Disconnected remotely: the quick login (password kept encrypted on this device) goes too, and this device will
  // register under a new id once someone logs in again WITH the password. Its revoked entry stays in the list.
  revokedHere = true;
  forgetPasskey();
  try { localStorage.removeItem(DEVICE_KEY); } catch { /* ignore */ }
  setLive(null);
  toast('Cet appareil a été déconnecté à distance 🔒', 'info', 8000);
  setTimeout(() => emit('logout'), 1200);
}

/** Called on logout: this device leaves the list. */
export async function forgetDevice() {
  leaving = true;
  stopDevice();
  setLive(null);
  if (revokedHere) return;   // keep the revoked entry: the owner removes it from another device
  if (state.me?.id && auth.currentUser) await deleteDoc(deviceRef(myDeviceId())).catch(() => {});
}

// ------------------------------------------------------------ the « 🔐 Sécurité » window
export function initSecurity() {
  $$('[data-action="security"]').forEach((b) => b.addEventListener('click', openSecurity));
}

export function openSecurity() {
  const devicesBox = h('div.device-list', h('div.spinner'));
  const passBox = h('div.passkey-box');
  const quietBox = quietSection();

  async function loadDevices() {
    try {
      const rows = (await getDocs(query(collection(db, 'devices'), where('uid', '==', state.me.id)))).docs.map(plain)
        .sort((a, b) => (b.last_seen || 0) - (a.last_seen || 0));
      const mine = myDeviceId();
      const others = rows.filter((r) => r.id !== mine && !r.revoked);
      devicesBox.replaceChildren(
        ...rows.map((r) => h(`div.device-row${r.id === mine ? '.current' : ''}`,
          h('span.device-icon', /iPhone|Android|iPad/.test(r.name) ? '📱' : '💻'),
          h('div', h('b', r.name, r.id === mine ? h('span.dev-tag', 'cet appareil') : null),
            h('small.muted', r.revoked ? '⏳ Déconnexion dès qu\'il se reconnecte' : `Vu ${fmtDay(r.last_seen).toLowerCase()} à ${fmtTime(r.last_seen)} · ajouté le ${new Date(r.created_at).toLocaleDateString('fr-FR')}`)),
          r.id === mine ? null : r.revoked
            ? h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: async () => { await deleteDoc(deviceRef(r.id)).catch(toastError); loadDevices(); } }, 'Retirer')
            : h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => revoke([r]) }, 'Déconnecter'))),
        others.length > 1 ? h('button.btn.btn-danger.btn-sm', { type: 'button', onclick: () => revoke(others) }, `Déconnecter les ${others.length} autres appareils`) : null,
        h('p.hint.small', 'Un appareil déconnecté oublie sa session et sa connexion rapide dès qu\'il revient en ligne. Appareil perdu ou volé ? Coche « Fermer toutes mes autres sessions » : le serveur les refuse aussitôt. Si quelqu\'un connaît ton mot de passe, change-le ci-dessous.'));
    } catch (err) { devicesBox.replaceChildren(h('p.muted.small', 'Liste indisponible')); toastError(err); }
  }
  async function revoke(list) {
    const hard = h('input', { type: 'checkbox', checked: list.length > 1 });
    const pw = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Ton mot de passe', placeholder: 'Ton mot de passe' });
    const pwRow = h('div.row', { hidden: !hard.checked }, pw);
    hard.addEventListener('change', () => { pwRow.hidden = !hard.checked; });
    modal({
      title: list.length > 1 ? `Déconnecter ${list.length} appareils ?` : `Déconnecter « ${list[0].name} » ?`,
      body: h('div.slot-form',
        h('p', 'Dès qu\'il revient en ligne, un appareil déconnecté oublie ta session et sa connexion rapide : il faudra le mot de passe.'),
        h('label.switch-row', hard, h('span', h('b', 'Fermer toutes mes autres sessions'),
          h('small.muted', 'Pour un appareil perdu ou volé : le serveur refuse aussitôt l\'accès à ta classe et à tes messages aux sessions ouvertes ailleurs, même sur un appareil trafiqué. Tu devras te reconnecter sur tes autres appareils.'))),
        pwRow),
      actions: [{ label: 'Annuler' }, { label: 'Déconnecter', variant: 'btn-danger', onClick: async () => {
        if (hard.checked) {
          if (!pw.value) throw new Error('Entre ton mot de passe');
          await askPassword(pw.value);
          await closeOtherSessions();
        } else await Promise.all(list.map((r) => updateDoc(deviceRef(r.id), { revoked: true })));
        toast(hard.checked ? 'Toutes tes autres sessions sont fermées 🔒' : 'Déconnexion envoyée 🔒', 'success');
        loadDevices();
      } }],
    });
  }

  function renderPasskey() {
    const saved = savedPasskey();
    if (!passkeySupported()) { passBox.replaceChildren(h('p.muted.small', 'Ton navigateur ne gère pas les clés d\'accès.')); return; }
    if (saved) {
      passBox.replaceChildren(h('p', `✅ Activée sur cet appareil pour « ${saved.label} ».`),
        h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => { forgetPasskey(); renderPasskey(); toast('Connexion rapide désactivée'); } }, 'Désactiver'));
      return;
    }
    const pw = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Mot de passe', placeholder: 'Ton mot de passe' });
    const btn = h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: async () => {
      if (!pw.value) return toast('Entre ton mot de passe', 'error');
      btn.disabled = true;
      try {
        // Checked locally: it must open this account's keys.
        const priv = await getDoc(doc(db, 'private', state.me.id));
        try { await unlockIdentity(pw.value, priv.data()); } catch { throw new Error('Mot de passe incorrect'); }
        await enrollPasskey({ authEmail: auth.currentUser.email, label: state.me.username || state.me.display_name, password: pw.value });
        pw.value = '';
        toast('Connexion rapide activée 🔑 La prochaine fois, touche « Connexion rapide ».', 'success', 6000);
        renderPasskey();
      } catch (err) { toast(passkeyError(err), 'error', 7000); }
      finally { btn.disabled = false; }
    } }, '🔑 Activer');
    passBox.replaceChildren(
      h('p.muted.small', 'Connecte-toi avec ton empreinte, ton visage ou le code de ton téléphone. Ton mot de passe est gardé chiffré sur cet appareil : seule ta clé d\'accès peut l\'ouvrir. Rien n\'est envoyé en ligne.'),
      h('div.row', pw, btn));
  }

  renderPasskey();
  loadDevices();
  const passwordBox = passwordSection(() => loadDevices());
  modal({
    title: '🔐 Sécurité et appareils',
    wide: true,
    body: h('div.slot-form.security-form',
      h('h4', '📱 Appareils connectés'), devicesBox,
      h('h4', '🔑 Connexion rapide sur cet appareil'), passBox,
      h('h4', '🔒 Changer mon mot de passe'), passwordBox,
      h('h4', '🌙 Notifications'), quietBox),
  });
}

/** Checks the password with the server: this session then counts as opened just now. */
export async function askPassword(password) {
  const user = auth.currentUser;
  const key = await deriveAuthKey(saltEmail(user.email), password);
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, key)).catch((err) => {
    throw ['auth/network-request-failed', 'auth/too-many-requests'].includes(err.code) ? err : new Error('Mot de passe actuel incorrect');
  });
}

/**
 * Every session opened before this one is refused by the security rules (users/{uid}.sessions_after, compared with the
 * moment the session was opened), and the other devices log themselves out. Call it right after askPassword.
 */
export async function closeOtherSessions() {
  for (let i = 0; ; i++) {
    const { claims } = await auth.currentUser.getIdTokenResult(true);
    try { await updateDoc(userRef(state.me.id), { sessions_after: Number(claims.auth_time) }); break; } catch (err) {
      if (i >= 2) throw err;
      await new Promise((r) => setTimeout(r, 1200));   // the database may not have received the new session yet
    }
  }
  const mine = myDeviceId();
  const rows = (await getDocs(query(collection(db, 'devices'), where('uid', '==', state.me.id)))).docs.map(plain);
  await Promise.allSettled(rows.filter((r) => r.id !== mine && !r.revoked).map((r) => updateDoc(deviceRef(r.id), { revoked: true })));
  // The notification server forgets the tokens registered before: this device sends its own again.
  if (notifyOn()) syncPush();
}

/**
 * Changes the password while logged in (pseudo accounts have no e-mail reset). The identity key stays the same,
 * encrypted again with the new password, so nothing has to be approved again. Firebase ends the other sessions.
 * Keys first, opening with both passwords; then the account's password; then the old password's copy is erased:
 * interrupted anywhere (network, closed tab), the password the account ended up with still opens the keys.
 */
export async function changePassword(oldPassword, newPassword) {
  const user = auth.currentUser;
  await askPassword(oldPassword);
  const ref = doc(db, 'private', user.uid);
  const before = (await getDoc(ref)).data();
  let change;
  try { change = await passwordChange(oldPassword, newPassword, before); } catch { throw new Error('Tes clés n\'ont pas pu être ouvertes : rien n\'a été changé, réessaie.'); }
  const authKey = await deriveAuthKey(saltEmail(user.email), newPassword);
  await replacePrivate(user.uid, before, change.during);
  await updatePassword(user, authKey);
  await setDoc(ref, change.after).catch(() => {});   // otherwise done at the next login (tidyIdentity)
  forgetPasskey();   // it held the old password
}

function passwordSection(refresh) {
  const old = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Mot de passe actuel', placeholder: 'Mot de passe actuel' });
  const next = h('input', { type: 'password', autocomplete: 'new-password', minLength: MIN_PASSWORD, 'aria-label': 'Nouveau mot de passe', placeholder: `Nouveau mot de passe (${MIN_PASSWORD} caractères min.)` });
  const again = h('input', { type: 'password', autocomplete: 'new-password', minLength: MIN_PASSWORD, 'aria-label': 'Confirmer', placeholder: 'Confirme le nouveau' });
  const others = h('input', { type: 'checkbox', checked: true });
  const btn = h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: async () => {
    if (!old.value) return toast('Entre ton mot de passe actuel', 'error');
    const weak = passwordProblem(next.value, [state.me.username, auth.currentUser.email]);
    if (weak) return toast(weak, 'error', 7000);
    if (next.value !== again.value) return toast('Les deux nouveaux mots de passe sont différents', 'error');
    if (next.value === old.value) return toast('Choisis un mot de passe différent de l\'actuel', 'error');
    btn.disabled = true;
    try {
      await changePassword(old.value, next.value);
      if (others.checked) await closeOtherSessions().catch(() => toast('Mot de passe changé, mais tes autres sessions n\'ont pas pu être fermées tout de suite : elles s\'arrêteront d\'elles-mêmes dans l\'heure.', 'info', 9000));
      old.value = ''; next.value = ''; again.value = '';
      toast('Mot de passe changé 🔒 (connexion rapide à réactiver si tu l\'utilisais)', 'success', 7000);
      refresh?.();
    } catch (err) { toastError(err); }
    finally { btn.disabled = false; }
  } }, 'Changer');
  return h('div',
    h('p.muted.small', 'Tes clés de chiffrement restent les mêmes : tu gardes l\'accès à ta classe et à tes messages.'),
    h('div.row', old), h('div.row', next, again),
    h('label.switch-row', others, h('span', h('b', 'Fermer toutes mes autres sessions'), h('small.muted', 'Conseillé si quelqu\'un connaissait ton mot de passe'))),
    h('div.row', btn));
}

const toMin = (v) => { const [a, b] = String(v).split(':').map(Number); return a * 60 + b; };
const toHHMM = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

function quietSection() {
  const p = pushPrefs();
  const on = h('input', { type: 'checkbox', checked: !!p.quiet });
  const from = h('input', { type: 'time', value: toHHMM(p.quiet?.from ?? 1320), 'aria-label': 'Début' });
  const to = h('input', { type: 'time', value: toHHMM(p.quiet?.to ?? 420), 'aria-label': 'Fin' });
  const digest = h('input', { type: 'checkbox', checked: p.digest });
  const save = async () => {
    const next = { quiet: on.checked && from.value && to.value && from.value !== to.value ? { from: toMin(from.value), to: toMin(to.value) } : null, digest: digest.checked };
    try {
      const sent = await savePushPrefs(next);
      toast(sent ? 'Réglages enregistrés 🌙' : 'Enregistré : active les notifications sur cet appareil pour que ça compte', sent ? 'success' : 'info', 5000);
    } catch (err) { toastError(err); }
  };
  [on, from, to, digest].forEach((el) => el.addEventListener('change', save));
  return h('div',
    notifyOn() ? null : h('p.hint.small', 'Les notifications sont coupées sur cet appareil : ces réglages serviront quand tu les activeras.'),
    h('label.switch-row', on, h('span', h('b', 'Heures calmes'), h('small.muted', 'Aucune notification pendant cette plage (la nuit, en cours…)'))),
    h('div.row.quiet-range', h('label.field', h('span', 'De'), from), h('label.field', h('span', 'À'), to)),
    h('label.switch-row', digest, h('span', h('b', '☀️ Résumé du matin (7 h)'), h('small.muted', 'Tes cours du jour, les profs absents et les événements, en une notification'))));
}
