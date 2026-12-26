import { onAuthStateChanged, signOut } from 'firebase/auth';
import { waitForPendingWrites, doc, getDoc, getDocs, onSnapshot, query, where, collection, writeBatch, updateDoc, deleteDoc, serverTimestamp, deleteField, disableNetwork, enableNetwork } from 'firebase/firestore';
import { configured, auth, db, userRef, classRef, sub, plain, friendly, startAnalytics, clearOfflineData } from './fb.js';
import { state, emit, on, isDelegate, isDeputy, isTeacher, isPrincipal, canPublish, wipeLocalDrafts } from './state.js';
import { unlockIdentity, storePrivateKey, loadPrivateKey, clearKeys, fingerprint } from './crypto.js';
import { loadKeys, shareNeeded, currentKey } from './keyring.js';
import { loadPins, forgetPins } from './pins.js';
import { initAuthFlow } from './authflow.js';
import { initChat, startChat, stopAllChat, purgeExpired } from './chat.js';
import { startModeration, stopModeration } from './moderation.js';
import { initStudy, startStudy, stopStudy } from './study.js';
import { initCouncil, startCouncil, stopCouncil } from './council.js';
import {
  captureInvite, pendingInvite, invitedNow, clearInvite, readCode, CODE_RE, unknownCode, joinFailure, showInvite,
} from './invite.js';
import { initTimetable, startSlots, stopSlots } from './timetable.js';
import { initVotes, startProposals, stopProposals } from './votes.js';
import { initMembers, inviteCode } from './members.js';
import { startPresence, stopPresence } from './presence.js';
import { initConsent } from './consent.js';
import { codeTrain, sendWhenFull } from './codetrain.js';
import { initNotify, syncPush, stopPush } from './notify.js';
import { initInstall } from './install.js';
import { initGuide } from './guide.js';
import { initProfiles, startProfiles, stopProfiles } from './profiles.js';
import { initEvents, startEvents, stopEvents } from './events.js';
import { initSkin } from './skin.js';
import { initShell, allowedTab } from './shell.js';
import { initMascot } from './mascot.js';
import { applyQualityClass } from './quality.js';
import { initDM, startDM, stopDM, bindDMComposer } from './dm.js';
import { initPM, startPM, stopPM } from './pm.js';
import { initHomework, startHomework, stopHomework } from './homework.js';
import { startCalls, stopCalls } from './call.js';
import { initLife, startLife, stopLife } from './life.js';
import { startSettings, stopSettings } from './admin.js';
import { initDisplay } from './display.js';
import { initCosmos } from './cosmos.js';
import { initSecurity, startDevice, stopDevice, forgetDevice, sessionClosed, recheckSession, kicked } from './security.js';
import { initShortcuts } from './shortcuts.js';
import { initShare } from './share.js';
import { initArg } from './arg.js';
import { initWelcomeVideo } from './welcome-video.js';
import { initSupport } from './support.js';
import { initNotice } from './notice.js';
import { initFeedback } from './feedback.js';
import { $, $$, h, toast, toastError, enableTilt, busy, avatar } from './ui.js';
import { safeColor } from './safe.js';
import { maskName } from './modbot.js';
import { mustPass } from './guard.js';
import { moveOut, initMoveButton } from './move.js';

// 🤖 Names typed by members (class name, pseudos) are shown everywhere: their vulgar words are starred once, here.
// The typed names stay in raw_name / raw_username / name_raw, for report evidence and the rename field only.
// `name_raw` keeps what was typed, for the delegates' rename field only (re-saving must not store the stars).
const classView = (c) => ({ ...c, name: maskName(c.name), name_raw: c.name });

let authFlow = null;
let meUnsub = null;
let classUnsubs = [];
let liveClassId = null;
let routing = null;

// ------------------------------------------------------------ views
function show(view) {
  const changed = document.body.dataset.view !== view;
  $$('.view').forEach((v) => {
    const active = v.id === `view-${view}`;
    v.classList.toggle('active', active);
    v.inert = !active;
  });
  state.space?.setMode(view === 'app' ? 'app' : view === 'auth' || view === 'setup' ? 'auth' : 'gate');
  document.body.dataset.view = view;
  enableTilt();
  paintInvite();
  aimSkipLink();
  // The button that was just used is gone with its screen: a screen reader starts again at the new title.
  const title = changed && view !== 'auth' && view !== 'boot' && $(`#view-${view} h2`);
  if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}

/** « Aller au contenu » leads to the screen that is shown. */
function aimSkipLink() {
  const view = document.body.dataset.view;
  const target = view === 'auth' ? 'main-content' : view === 'app' ? $('.panel.active')?.id : `view-${view}`;
  if (target) $('.skip-link')?.setAttribute('href', `#${target}`);
}

/** « ✉️ Invitation reçue », on the sign-in card for as long as the invitation waits. */
function paintInvite() {
  const code = pendingInvite();
  $('[data-invite-note]').hidden = !code;
  $('[data-invite-code]').textContent = code || '';
  $('[data-invite-how]').textContent = invitedNow() ? 'ta demande partira toute seule.' : 'le code sera déjà rempli.';
}

function showPanel(name) {
  // Orbi, a shortcut or `?panel=` may ask for a page this person doesn't have: nothing changes.
  const tab = $$('.nav-item').find((b) => b.dataset.panel === name);
  if (tab && !allowedTab(tab)) return;
  $$('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.panel === name);
    b.setAttribute('aria-current', b.dataset.panel === name ? 'page' : 'false');
  });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
  aimSkipLink();
  emit('panel', name);
}

function fillIdentity() {
  const me = state.me;
  $$('[data-me-name]').forEach((el) => { el.textContent = me?.display_name || ''; });
  $$('[data-me-role]').forEach((el) => {
    el.textContent = isPrincipal() ? '🎓 Prof principal' : isTeacher() ? '🎓 Professeur'
      : isDelegate() ? '★ Délégué' : isDeputy() ? '☆ Suppléant' : 'Élève';
  });
  $$('[data-me-avatar]').forEach((el) => {
    const next = avatar(me, 38);
    next.dataset.meAvatar = '';
    el.replaceWith(next);
  });
  $$('[data-class-name]').forEach((el) => { el.textContent = state.cls?.name || ''; });
  document.body.classList.toggle('is-delegate', isDelegate());
  document.body.classList.toggle('can-publish', canPublish());
  document.body.classList.toggle('is-teacher', isTeacher());
  emit('me');
}

function updateE2EEStatus() {
  const el = $('[data-e2ee]');
  if (!state.cls) return;
  const ok = !!currentKey();
  el.classList.toggle('waiting', !ok);
  el.querySelector('span').textContent = ok ? `Chiffré · clé n°${state.cls.key_epoch}` : 'En attente de la clé…';
}

function formError(form, msg) {
  const view = form.closest('.view');
  const el = form.querySelector('.form-error') || view.querySelector('.form-error');
  $$('.form-error', view).forEach((other) => { if (other !== el) other.textContent = ''; });
  el.textContent = msg || '';
  if (msg) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
}

// ------------------------------------------------------------ unlock & logout
function bindUnlock() {
  const unlock = $('#form-unlock');
  unlock.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = unlock.querySelector('[type=submit]');
    busy(btn, true);
    try {
      const uid = auth.currentUser.uid;
      const priv = await getDoc(doc(db, 'private', uid));
      if (!priv.exists()) throw new Error('Clés introuvables sur le serveur');
      try { state.privateKey = await unlockIdentity(unlock.elements.password.value, priv.data()); }
      catch { throw new Error('Mot de passe incorrect'); }
      await storePrivateKey(uid, state.privateKey);
      unlock.reset();
      formError(unlock, '');
      await state.space.warpJump();
      await route();
    } catch (err) {
      formError(unlock, friendly(err));
    } finally { busy(btn, false); }
  });
  $$('[data-action="logout"]').forEach((b) => b.addEventListener('click', logout));
}

let loggingOut = false;
async function logout() {
  if (loggingOut) return;
  loggingOut = true;
  await forgetDevice();
  stopClass();
  stopMe();
  await stopPush();
  try { await signOut(auth); } catch { /* offline */ }
  await clearKeys();
  await clearOfflineData();
  wipeLocalDrafts();
  clearInvite();   // shared computer: the next person isn't the one invited
  location.reload();
}

// ------------------------------------------------------------ class selection
/** Rejects after `ms` when the network doesn't answer (an offline write would wait for ever). */
function within(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('Réseau trop lent'), { code: 'deadline-exceeded' })), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
const offline = () => Object.assign(new Error('Pas de réseau'), { code: 'unavailable' });

let joining = false;
let typedCode = null;   // sends the code by itself once complete (see bindClassForms)
/** Sends a join request with an invite code (typed, pasted, or coming from an invitation link). */
async function joinWithCode(raw) {
  if (joining) return;
  const join = $('#form-join');
  const btn = join.querySelector('[type=submit]');
  const input = join.elements.inviteCode;
  const code = readCode(raw);
  input.value = code;
  const train = codeTrain(input);
  train.render();
  submitLabel('Rejoindre');
  if (!CODE_RE.test(code)) return formError(join, 'Il faut les 8 caractères du code, comme ABCD-EFGH.');
  joining = true;
  typedCode?.sent(code);
  formError(join, '');
  busy(btn, true);
  const focused = document.activeElement === input;
  const finish = train.run();
  try {
    if (!navigator.onLine) throw offline();
    const invite = await within(getDoc(doc(db, 'invites', code)), 20000);
    if (!invite.exists()) throw invite.metadata.fromCache ? offline() : unknownCode();
    const role = invite.get('role') === 'teacher' ? 'teacher' : 'student';
    // The code is only there for the security rules to check the request: it goes in a document nobody can read (never
    // on the profile, which the class reads: a teacher's code would leak), then it is erased.
    const proof = doc(db, 'join_codes', state.me.id);
    const batch = writeBatch(db);
    batch.set(proof, { code });
    batch.update(userRef(state.me.id), { class_id: invite.get('class_id'), status: 'pending', role, invite_code: deleteField() });
    const sent = batch.commit().then(() => { deleteDoc(proof).catch(() => {}); clearInvite(); });
    await within(sent, 20000).catch((err) => {
      // Too slow, but still on its way: the next screen opens when it arrives.
      if (err.code === 'deadline-exceeded') sent.then(route, () => {});
      throw err;
    });
    await finish(true);
    state.space?.celebrate?.();
    if (role === 'teacher') toast('Code professeur reconnu 🎓', 'success', 5000);
    join.reset();
    await route();
  } catch (err) {
    const { wrong, message } = joinFailure(err, code);
    if (wrong && pendingInvite() === code) clearInvite();
    formError(join, message);   // said at once, the boxes tell it again
    await finish(wrong ? false : null);
    if (!wrong) submitLabel('Réessayer');
    busy(btn, false);
    if (focused || !wrong) (wrong ? input : btn).focus({ preventScroll: true });
  } finally { busy(btn, false); joining = false; }
}
const submitLabel = (text) => { $('#form-join [type=submit] span').textContent = text; };

/** An invitation for another class than mine: said only then (reopening my own class's link is normal). */
async function explainInvite(code) {
  clearInvite();
  const { id } = state.cls;
  const pending = state.me.status === 'pending';
  const invite = await getDoc(doc(db, 'invites', code)).catch(() => null);
  if (!invite?.exists()) return;
  if (invite.get('class_id') === id) return toast(pending ? 'Ta demande pour cette classe est déjà partie 👍' : 'Tu es déjà dans cette classe 👍', 'success');
  toast(pending ? 'Tu attends déjà la réponse d\'une classe : annule cette demande pour utiliser la nouvelle invitation.'
    : 'Tu fais déjà partie d\'une classe : quitte-la d\'abord pour utiliser une autre invitation.', 'info', 7000);
}

/** Reads the invitation of the address bar, at the start or when a link is opened in a page already open. */
function receiveInvite() {
  const { found, code } = captureInvite();
  if (found && !code) toast('Ce lien d\'invitation est incomplet : demande-le à nouveau.', 'error', 8000);
  paintInvite();
  return code;
}

function bindClassForms() {
  const join = $('#form-join');
  const input = join.elements.inviteCode;
  codeTrain(input);
  $('[data-action="drop-invite"]').addEventListener('click', () => { clearInvite(); paintInvite(); $('form[data-step=id]').elements.identifier.focus(); });
  input.addEventListener('input', () => { submitLabel('Rejoindre'); if (!joining) formError(join, ''); });
  typedCode = sendWhenFull(input, (code) => {
    if (!state.me || joining) return false;
    joinWithCode(code);
  });
  join.addEventListener('submit', (e) => {
    e.preventDefault();
    joinWithCode(input.value);
  });

  // Phones: creating a class is folded, most people come here to join one.
  const toggle = $('[data-create-toggle]');
  toggle.addEventListener('click', () => {
    const open = $('.class-choice').classList.toggle('creating');
    toggle.setAttribute('aria-expanded', String(open));
    if (open) { create.elements.name.focus({ preventScroll: true }); create.scrollIntoView({ block: 'nearest' }); }
  });
  $('[data-action="invite-class"]').addEventListener('click', () => {
    if (isDelegate() && state.cls?.invite_code) showInvite(state.cls.invite_code, state.cls.name, 'student');
  });

  const create = $('#form-create');
  create.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = create.querySelector('[type=submit]');
    const name = create.elements.name.value.trim();
    if (name.length < 2) return formError(create, 'Nom de classe trop court');
    busy(btn, true);
    try {
      await mustPass(name);
      const ref = doc(collection(db, 'classes'));
      const code = inviteCode();
      const batch = writeBatch(db);
      batch.set(ref, { name, invite_code: code, key_epoch: 1, created_by: state.me.id, created_at: serverTimestamp() });
      batch.set(doc(db, 'invites', code), { class_id: ref.id });
      batch.update(userRef(state.me.id), { class_id: ref.id, status: 'active', role: 'delegate' });
      await batch.commit();
      create.reset();
      formError(create, '');
      await state.space.warpJump();
      await route();
      state.space.celebrate?.();
      // The next thing to do: invite the class.
      showInvite(code, state.cls?.name || name, 'student', { created: true });
    } catch (err) { if (!err.quiet) formError(create, friendly(err)); }
    finally { busy(btn, false); }
  });
}

// ------------------------------------------------------------ routing
async function route() {
  if (routing) return routing;
  routing = (async () => {
    const user = auth.currentUser;
    if (!user) {
      stopClass();
      stopMe();
      // The session ended without « Se déconnecter » (password changed elsewhere…): nothing readable stays here either.
      if (state.me && !loggingOut) return logout();
      state.privateKey = null;
      forgetPins();
      wipeLocalDrafts();
      await clearKeys();
      authFlow?.reset();
      return show('auth');
    }

    const meSnap = await getDoc(userRef(user.uid));
    if (!meSnap.exists()) {
      await signOut(auth);
      authFlow?.reset('Ton inscription ne s\'est pas terminée : recommence-la.');
      return show('auth');
    }
    state.me = plain(meSnap);
    if (await sessionClosed(state.me)) { stopClass(); return kicked(); }
    // Older accounts kept the invite code they joined with (a teacher's code was readable by the class): dropped.
    if (state.me.invite_code) updateDoc(userRef(user.uid), { invite_code: deleteField() }).catch(() => {});
    if (!state.privateKey) state.privateKey = await loadPrivateKey(user.uid);
    watchMe();
    if (!state.privateKey) { fillIdentity(); return show('unlock'); }

    state.cls = null;
    if (state.me.class_id) {
      const cs = await getDoc(classRef(state.me.class_id)).catch(() => null);
      if (cs?.exists()) state.cls = classView(plain(cs));
    }
    fillIdentity();

    if (!state.cls || state.me.status === 'none') {
      stopClass();
      show('class');
      // Arrived through an invitation link: send the join request straight away.
      const invited = pendingInvite();
      if (invited && invitedNow()) setTimeout(() => { if (document.body.dataset.view === 'class') joinWithCode(invited); }, 600);
      else if (invited) {
        const input = $('#form-join').elements.inviteCode;
        input.value = invited;
        codeTrain(input).render();
      }
      return;
    }
    const other = pendingInvite();
    if (other) explainInvite(other);
    if (state.me.status === 'pending') {
      stopClass();
      // Compared by the delegate when this account comes back with new keys (forgotten password).
      fingerprint(state.me.public_key).then((n) => { $('[data-my-number]').textContent = n; }).catch(() => {});
      // While waiting, only the delegates' profiles are readable (the rest of the class isn't).
      const members = (await getDocs(query(collection(db, 'users'), where('class_id', '==', state.cls.id), where('role', '==', 'delegate')))
        .catch(() => ({ docs: [] }))).docs.map(plain);
      const delegates = members.filter((m) => m.role === 'delegate' && m.status === 'active');
      $('[data-pending-delegates]').textContent = delegates.length
        ? `Délégué${delegates.length > 1 ? 's' : ''} : ${delegates.map((d) => d.display_name).join(', ')}` : '';
      return show('pending');
    }
    await enterApp();
  })().catch((err) => {
    // Signed in, but the next screen couldn't be opened: never leave « Connexion en cours… » with no button.
    if (document.body.dataset.view === 'auth') authFlow?.reset(`${friendly(err)}. Réessaie.`);
    else toastError(err);
  }).finally(() => { routing = null; });
  return routing;
}

function watchMe() {
  if (meUnsub) return;
  meUnsub = onSnapshot(userRef(state.me.id), (snap) => {
    if (!snap.exists() || snap.metadata.hasPendingWrites) return;
    const before = state.me;
    const after = plain(snap);
    state.me = after;
    if (after.sessions_after && before.sessions_after !== after.sessions_after) recheckSession();
    if (before.class_id && before.class_id !== after.class_id) wipeLocalDrafts();
    if (before.class_id !== after.class_id || before.status !== after.status || before.role !== after.role) {
      if (before.status === 'pending' && after.status === 'active') { toast('Ta demande a été acceptée ! 🚀', 'success'); state.space?.celebrate?.(); }
      if (before.class_id && !after.class_id && before.status !== 'none') {
        toast(before.status === 'pending'
          ? 'Ta demande est terminée (refusée ou annulée). Si c\'est une erreur, vois avec ton délégué puis entre à nouveau le code.'
          : 'Tu ne fais plus partie de la classe', 'info', 8000);
      }
      if (before.role !== after.role && after.status === 'active' && before.status === 'active') {
        toast({ delegate: 'Tu es maintenant délégué ⭐', deputy: 'Tu es maintenant suppléant ☆', student: 'Tu es maintenant élève (sans rôle particulier)' }[after.role] || 'Ton rôle a changé');
      }
      route();
    } else if (before.probation && !after.probation && after.status === 'active') {
      toast('Un délégué t\'a validé ✅ Tu peux voter, écrire en privé et lire les anciens messages.', 'success', 9000);
      state.space?.celebrate?.();
      route();   // private messages and calls start now
    } else if (!!before.trusted !== !!after.trusted) {
      fillIdentity();
      toast(after.trusted ? 'Tu peux maintenant publier des cours pour l\'IA 📚' : 'Tu ne peux plus publier de cours');
    } else if (!!before.principal !== !!after.principal) {
      fillIdentity();
      startModeration();
      toast(after.principal ? 'Tu es prof principal : tu recevras tous les signalements 🎓' : 'Tu n\'es plus prof principal');
    }
  });
}
function stopMe() { meUnsub?.(); meUnsub = null; }

async function enterApp() {
  if (liveClassId !== state.cls.id) {
    stopClass();
    await startClass(state.cls.id);
  }
  fillIdentity();
  await loadKeys();
  updateE2EEStatus();
  shareNeeded();
  // Rights may have changed (e.g. promoted to delegate): refresh the role-dependent listeners.
  startCouncil();
  startProfiles();
  startDM();
  startPM();
  startCalls();
  if (isDelegate() || isTeacher()) {
    startModeration();
  } else {
    stopModeration();
  }
  purgeExpired().catch(() => {});
  show('app');
  syncPush();
  startDevice();
  // Opened from a shortcut of the installed app (site.webmanifest): go to that tab once.
  const panel = new URLSearchParams(location.search).get('panel');
  if (panel && document.querySelector(`.nav-item[data-panel="${CSS.escape(panel)}"]`)) {
    showPanel(panel);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  emit('app-ready');
}

/**
 * The class stopped answering this member: removed from it, most of the time. My own profile normally says so at the same
 * moment; when it doesn't (every listener refused at once can hold it back), a fresh connection reads it again.
 */
let refusedOnce = null;
function classRefused(err) {
  if (err?.code !== 'permission-denied') return toastError(err);
  const cid = liveClassId;
  if (!cid || refusedOnce === cid) return;
  refusedOnce = cid;
  setTimeout(async () => {
    if (liveClassId !== cid || state.me?.class_id !== cid) { refusedOnce = null; return; }
    try { await disableNetwork(db); } finally { await enableNetwork(db); }
    setTimeout(() => { if (refusedOnce === cid) refusedOnce = null; }, 60000);   // never in a loop
  }, 1200);
}

function startClass(cid) {
  liveClassId = cid;
  state.classKeys.clear();
  loadPins(cid);
  let firstMembers;
  const membersReady = new Promise((r) => { firstMembers = r; });

  classUnsubs.push(onSnapshot(classRef(cid), (snap) => {
    if (!snap.exists()) return;
    const prevEpoch = state.cls?.key_epoch;
    state.cls = classView(plain(snap));
    fillIdentity();
    emit('members');
    if (prevEpoch && prevEpoch !== state.cls.key_epoch) loadKeys().then(updateE2EEStatus);
  }, classRefused));

  classUnsubs.push(onSnapshot(query(collection(db, 'users'), where('class_id', '==', cid)), (snap) => {
    // Colours end up in CSS: anything but "#rrggbb" is replaced (see safe.js).
    state.members = new Map(snap.docs.map((d) => { const m = plain(d); return [d.id, { ...m, color: safeColor(m.color), display_name: maskName(m.display_name), username: maskName(m.username), raw_name: m.display_name, raw_username: m.username }]; }));
    emit('members');
    firstMembers();
    const someoneNew = snap.docChanges().some((c) => c.type !== 'removed' && c.doc.get('status') === 'active');
    if (someoneNew) shareNeeded();
  }, (err) => { firstMembers(); classRefused(err); }));

  let firstShares = true;
  classUnsubs.push(onSnapshot(query(sub(cid, 'shares'), where('user_id', '==', state.me.id)), () => {
    if (firstShares) { firstShares = false; return; }
    loadKeys().then(updateE2EEStatus);
  }, classRefused));

  startChat();
  startSlots();
  startHomework();
  startEvents();
  startProposals();
  startStudy();
  startCouncil();
  startPresence(cid);
  startLife();
  startSettings();
  return membersReady;
}

function stopClass() {
  classUnsubs.forEach((u) => u());
  classUnsubs = [];
  stopAllChat();
  stopSlots();
  stopHomework();
  stopEvents();
  stopProposals();
  stopPresence();
  stopModeration();
  stopStudy();
  stopCouncil();
  stopProfiles();
  stopDM();
  stopPM();
  stopCalls();
  stopLife();
  stopSettings();
  stopDevice();
  liveClassId = null;
}

// ------------------------------------------------------------ offline
function watchNetwork() {
  const update = () => {
    document.body.classList.toggle('offline', !navigator.onLine);
    $('[data-offline]').hidden = navigator.onLine;
  };
  window.addEventListener('online', () => { update(); toast('De retour en ligne 📶 Les messages en attente partent.', 'success'); });
  window.addEventListener('offline', () => { update(); toast('Hors ligne : tu peux relire la classe, tes messages partiront au retour du réseau.', 'info', 6000); });
  update();
}

// ------------------------------------------------------------ boot
async function boot() {
  initConsent({ onGranted: startAnalytics });
  applyQualityClass();
  initInstall();
  initMoveButton();
  initGuide();
  initSkin();
  initDisplay();
  initShortcuts();
  initShare();
  initSupport();
  on('app-ready', initWelcomeVideo);   // before the news, which waits for the video
  initNotice();
  initFeedback();
  watchNetwork();
  receiveInvite();
  // A link opened in a page that is already open only changes the end of the address: nothing is reloaded.
  window.addEventListener('hashchange', () => {
    const code = receiveInvite();
    if (!code || !configured || !auth.currentUser || state.authFlowBusy) return;
    if (state.cls && state.me && state.me.status !== 'none') explainInvite(code); else route();
  });
  // The living backdrop (petals or glass wallpaper) starts after the UI so the first paint stays fast; a stub
  // stands in meanwhile.
  state.space = { mode: 'auth', setMode(m) { this.mode = m; }, warpJump: () => Promise.resolve(), pulse() {}, celebrate() {} };
  const startSpace = () => import('./backdrop.js').then(({ createBackdrop }) => {
    const space = createBackdrop($('#space'));
    space.setMode(state.space.mode);
    state.space = space;
    document.body.classList.add('space-ready');
    emit('space-ready');
  }).catch((err) => console.warn('Fond animé indisponible', err));
  if ('requestIdleCallback' in window) requestIdleCallback(startSpace, { timeout: 1200 }); else setTimeout(startSpace, 300);
  if (!configured) return show('setup');
  if (!window.isSecureContext || !crypto.subtle) {
    show('setup');
    $('#view-setup h2').textContent = 'Connexion sécurisée requise';
    $('#view-setup .setup-steps').replaceWith(h('p', 'Le chiffrement de bout en bout nécessite HTTPS. Ouvre le site via son adresse https://.'));
    return;
  }

  authFlow = initAuthFlow({
    onSuccess: async () => {
      await state.space.warpJump();
      await route();
    },
  });
  bindUnlock();
  bindClassForms();
  initChat();
  initTimetable();
  initVotes();
  initMembers();
  initStudy();
  initCouncil();
  initProfiles();
  initEvents();
  initDM();
  initHomework();
  initPM();
  bindDMComposer();
  initLife();
  initNotify();
  initCosmos();
  initSecurity();
  initArg();

  $$('.nav-item').forEach((b) => b.addEventListener('click', () => showPanel(b.dataset.panel)));
  on('goto', showPanel);
  initShell();
  initMascot();
  on('reroute', route);
  on('logout', logout);
  on('keys', updateE2EEStatus);
  // Someone's changed key has just been checked: what was waiting for it goes on (class keys received or handed out).
  on('pins', () => { if (liveClassId) loadKeys().then(() => { updateE2EEStatus(); shareNeeded(); }).catch(() => {}); });
  on('profiles', fillIdentity);

  onAuthStateChanged(auth, () => {
    if (state.authFlowBusy) return;
    route();
  });
}

// At the old address of the site, the new app is offered first; whoever stays gets the usual app.
moveOut({
  show, box: $('#moved-box'), clearOfflineData,
  flush: async () => { await auth.authStateReady(); await waitForPendingWrites(db); },
  stopPush: async () => { await auth.authStateReady(); await stopPush(); },
})
  .catch((err) => { console.warn('Déménagement', err); return false; })
  .then((moving) => { if (!moving) boot(); });
