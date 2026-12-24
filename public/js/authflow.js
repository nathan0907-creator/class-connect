// Single-CTA authentication "mission":
//   1. one field (pseudo or e-mail) + « Décoller » → the rocket lifts off, the pseudo is loaded on board
//   2a. known pilot → password (+ forgot password) → landing on Mars « Connexion en cours »
//   2b. new pseudo  → password + optional e-mail   → landing on Mars « Compte créé ! »
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, updatePassword, sendPasswordResetEmail, deleteUser, signOut,
} from 'firebase/auth';
import { doc, getDoc, deleteDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { auth, db, synthEmail, isSynthetic, saltEmail, otherSynth, friendly } from './fb.js';
import { deriveAuthKey, createIdentity, unlockIdentity, storePrivateKey, tidyIdentity } from './crypto.js';
import { resetIdentity, replacePrivate } from './keyring.js';
import { freshDevice } from './security.js';
import { passwordProblem, MIN_PASSWORD } from './password.js';
import { state } from './state.js';
import { $, $$, h, toast } from './ui.js';
import { initPeek } from './peek.js';
import { savedPasskey, passkeySupported, unlockPasskey, passkeyError } from './passkey.js';
import { birthdayPicker, rememberBirthday } from './profiles.js';
import { badWord } from './modbot.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
/** End of an animation, or its expected duration if the browser froze it (battery saver, hidden tab…): never waits forever. */
const settled = (anim, ms) => Promise.race([anim.finished.catch(() => {}), wait((reduced ? 1 : ms) + 400)]);
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const COLORS = ['#7c5cff', '#00d4ff', '#ff4fd8', '#ffb547', '#3dffa8', '#ff6b6b', '#5b8cff', '#c77dff'];

/** « Léa Martin » → « Lea_Martin »: the closest pseudo the server accepts. */
export const suggestPseudo = (raw) => String(raw).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/gi, 'oe').replace(/æ/gi, 'ae')
  .trim().replace(/\s+/g, '_').replace(/[^\w.-]/g, '').slice(0, 24);
/** Why a pseudo is refused, in words a pupil understands ('' when it is fine). */
export function pseudoProblem(raw) {
  if (USERNAME_RE.test(raw)) return '';
  if (/^[\w.-]*$/.test(raw)) return raw.length < 3 ? 'Pseudo trop court : il faut au moins 3 caractères.' : 'Pseudo trop long : 24 caractères maximum.';
  const s = suggestPseudo(raw);
  return `Pas d'accent, d'espace ni de symbole dans le pseudo${USERNAME_RE.test(s) ? ` : essaie « ${s} »` : ' (3 à 24 caractères)'}`;
}

// ------------------------------------------------------------ stage: the little status line at the top of the card
// (a padlock when idle, a spinner while the server answers, a tick when it worked). Each style draws it its own way.
export class Stage {
  constructor(el) {
    this.el = el;
    this.caption = $('.stage-caption', el);
    this.reset();
  }
  state(name) { this.el.className = `stage ${name}`; }
  say(text) {
    this.caption.classList.remove('show');
    void this.caption.offsetWidth;
    this.caption.textContent = text || '';
    if (text) this.caption.classList.add('show');
  }
  reset() {
    this.state('idle');
    this.say('Chiffré de bout en bout');
  }
  async launch(text) {
    this.state('working');
    this.say('Vérification…');
    state.space?.pulse?.();
    await wait(reduced ? 0 : 420);
    this.state('idle');
    this.say(text);
  }
  async backToPad() {
    await wait(reduced ? 0 : 180);
    this.reset();
  }
  async descend(text) {
    this.state('working');
    this.say(text);
    await wait(reduced ? 0 : 500);
  }
  async touchdown(text) {
    this.state('success');
    this.say(text);
    state.space?.celebrate?.();
    await wait(reduced ? 300 : 1100);
  }
  async abort() {
    await wait(reduced ? 0 : 200);
    this.state('idle');
    this.say('Réessaie');
  }
}

// ------------------------------------------------------------ account operations
async function lookup(identifier) {
  if (identifier.includes('@')) {
    if (!EMAIL_RE.test(identifier) || isSynthetic(identifier.toLowerCase())) throw new Error('Adresse e-mail invalide');
    const email = identifier.toLowerCase();
    // The site never says whether an address has an account (anyone could check a pupil's): the password is asked, with
    // a button to create an account instead.
    return { mode: 'login', authEmail: email, label: identifier, maybeNew: true };
  }
  const problem = pseudoProblem(identifier);
  if (problem) throw new Error(problem);
  const snap = await getDoc(doc(db, 'usernames', identifier.toLowerCase()));
  if (!snap.exists()) return { mode: 'register', username: identifier, label: identifier };
  // Accounts with a real e-mail don't publish it next to their pseudo (anyone could read it): they log in with it.
  const authEmail = snap.get('email');
  if (!authEmail) throw new Error('Ce pseudo est déjà pris. Nouveau ici ? Choisis-en un autre (ex. lea_m2). C\'est ton compte ? Connecte-toi avec ton adresse e-mail.');
  return { mode: 'login', authEmail, label: identifier };
}

export async function createAccount({ username, password, email }) {
  const authEmail = (email || synthEmail(username)).toLowerCase();
  const [authKey, identity] = await Promise.all([deriveAuthKey(saltEmail(authEmail), password), createIdentity(password)]);
  const cred = await createUserWithEmailAndPassword(auth, authEmail, authKey);
  const uid = cred.user.uid;
  try {
    const batch = writeBatch(db);
    // Only the synthetic address of a pseudo account is stored with the pseudo (a real e-mail stays private).
    batch.set(doc(db, 'usernames', username.toLowerCase()), isSynthetic(authEmail) ? { uid, email: authEmail } : { uid });
    batch.set(doc(db, 'users', uid), {
      username: username.toLowerCase(), display_name: username, color: COLORS[Math.floor(Math.random() * COLORS.length)],
      public_key: identity.publicKey, class_id: null, role: 'student', status: 'none', created_at: serverTimestamp(),
    });
    batch.set(doc(db, 'private', uid), identity.stored);
    await batch.commit();
  } catch (err) {
    await deleteUser(cred.user).catch(() => {});
    throw err.code === 'permission-denied' ? new Error('Ce pseudo vient d\'être pris, choisis-en un autre') : err;
  }
  state.privateKey = identity.privateKey;
  await storePrivateKey(uid, identity.privateKey);
}

/**
 * Signs in with the password-derived key. If that fails, the password may have been reset by
 * e-mail (Firebase then stores the raw password): accept it once, re-harden it and regenerate keys.
 */
export async function signIn(authEmail, password, { quick = false } = {}) {
  const derived = await deriveAuthKey(saltEmail(authEmail), password);
  const refused = (err) => ['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials', 'auth/user-not-found'].includes(err.code);
  let cred;
  let wasReset = false;
  let firstErr;
  try {
    cred = await signInWithEmailAndPassword(auth, authEmail, derived);
  } catch (err) {
    if (!refused(err)) throw err;
    firstErr = err;
  }
  // Pseudo account being moved to the new synthetic domain: try its other address (same password key).
  if (!cred && isSynthetic(authEmail)) {
    cred = await signInWithEmailAndPassword(auth, otherSynth(authEmail), derived).catch(() => { throw firstErr; });
  }
  if (!cred) {
    // Real e-mail: the password may have just been reset by e-mail (raw password): accepted once, then re-hardened.
    cred = await signInWithEmailAndPassword(auth, authEmail, password).catch(() => { throw firstErr; });
    wasReset = true;
  }
  const uid = cred.user.uid;
  // Old e-mail index (it told anyone whether an address had an account): my entry is erased.
  if (!isSynthetic(authEmail)) deleteDoc(doc(db, 'emails', authEmail)).catch(() => {});
  // Password typed again: a device disconnected remotely is registered as a new one (a quick login stays blocked).
  if (!quick) await freshDevice(uid).catch(() => {});
  const priv = await getDoc(doc(db, 'private', uid));
  if (!priv.exists() && priv.metadata.fromCache) throw new Error('Serveur injoignable, vérifie ta connexion');
  const stored = priv.data();
  let key = null;
  if (stored) key = await unlockIdentity(password, stored).catch(() => null);
  // Reset by e-mail, and the new password isn't the old one: the old keys are lost, new ones are made. The account's
  // password is hardened only afterwards: stopped half-way, the next login simply starts again.
  if (!key && (wasReset || !stored)) {
    const again = await resetIdentity(uid, password);
    if (wasReset) await updatePassword(cred.user, derived);
    if (again === 'check') {
      toast('Tes clés ont changé. Pour retrouver les messages, demande à quelqu\'un de la classe de comparer ton numéro de sécurité (Classe → Membres → « Empreinte »).', 'info', 14000);
    } else if (again) {
      toast('Mot de passe changé : par sécurité, un délégué doit revalider ton accès à la classe.', 'info', 10000);
    }
    return { reset: true };
  }
  if (!key) throw new Error('Impossible de déchiffrer tes clés avec ce mot de passe');
  if (wasReset) await updatePassword(cred.user, derived);
  state.privateKey = key;
  // Older (cheaper) password derivation, or leftovers of a password change: encrypted again, same identity.
  tidyIdentity(password, stored).then((next) => next && replacePrivate(uid, stored, next)).catch(() => {});
  await storePrivateKey(uid, state.privateKey);
  return { reset: false };
}

const maskEmail = (e) => e.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + '•'.repeat(Math.min(b.length, 6)) + c);

// ------------------------------------------------------------ UI flow
export function initAuthFlow({ onSuccess }) {
  const card = $('.auth-card');
  const stage = new Stage($('.stage', card));
  const forms = Object.fromEntries($$('[data-step]', card).map((f) => [f.dataset.step, f]));
  const errorEl = $('.form-error', card);
  const infoEl = $('.form-info', card);
  let ctx = {};
  let current = 'id';
  let shownAt = Date.now();
  let failures = 0;
  let lockedUntil = 0;
  const PASS_STEPS = ['login-pass', 'reg-pass'];
  let stepHash = '';

  const error = (msg) => {
    infoEl.textContent = '';
    errorEl.textContent = msg || '';
    if (msg) { errorEl.classList.remove('shake'); void errorEl.offsetWidth; errorEl.classList.add('shake'); errorEl.scrollIntoView?.({ block: 'nearest' }); }
  };
  const info = (msg) => { errorEl.textContent = ''; infoEl.textContent = msg || ''; };
  const lock = (on) => card.classList.toggle('locked', on);

  function go(name, { back = false } = {}) {
    for (const [key, f] of Object.entries(forms)) {
      f.classList.toggle('active', key === name);
      f.classList.toggle('from-back', key === name && back);
    }
    current = name;
    shownAt = Date.now();
    // The phone's Back button returns to the first step instead of leaving the site (what was typed is kept).
    if (PASS_STEPS.includes(name)) {
      if (history.state?.step) history.replaceState({ step: name }, ''); else history.pushState({ step: name }, '');
      stepHash = location.hash;
    }
    const focus = forms[name].querySelector('input:not([type=hidden]):not(.sr-only):not([tabindex="-1"])');
    if (focus) setTimeout(() => focus.focus(), 250);
  }

  /** Forgets the history entry added for a password step, once that step is over. */
  const leaveStep = () => { if (history.state?.step) history.back(); };
  window.addEventListener('popstate', (e) => {
    // Another step's entry, or a link inside the page (« Aller au contenu », an invitation): not the Back button.
    if (e.state?.step || location.hash !== stepHash) return;
    if (!PASS_STEPS.includes(current) || card.classList.contains('locked')) return;
    error('');
    info('');
    stage.reset();
    go('id', { back: true });
  });

  const botLike = (form) => form.elements.website?.value || Date.now() - shownAt < 800;

  /** Sign-up step: started with an e-mail → ask for a pseudo; started with a pseudo → offer the optional e-mail. */
  function registerFields() {
    const pass = forms['reg-pass'];
    $$('[data-only="pseudo"]', pass).forEach((el) => { el.hidden = !!ctx.username; });
    $$('[data-only="email"]', pass).forEach((el) => { el.hidden = !!ctx.email; });
    $('[data-back]', pass).textContent = ctx.username ? '← Changer de pseudo' : '← Changer d\'adresse';
  }
  /** Password step: with an e-mail we can't tell whether the account exists, so creating one is offered too. */
  function loginFields() {
    const pass = forms['login-pass'];
    $('[data-hello]', pass).textContent = ctx.maybeNew ? 'Bonjour,' : 'Content de te revoir,';
    $('[data-new-account]', pass).hidden = !ctx.maybeNew;
    // A pseudo that exists may simply be taken: say it to newcomers.
    const pseudo = !ctx.maybeNew && !ctx.label.includes('@');
    $('[data-hint="taken"]', pass).hidden = !pseudo;
    $('[data-hint="other"]', pass).hidden = pseudo;
  }
  $('[data-new-account]', card).addEventListener('click', () => {
    if (card.classList.contains('locked') || !ctx.maybeNew) return;
    ctx = { mode: 'register', email: ctx.authEmail, username: null, label: ctx.label };
    const pass = forms['reg-pass'];
    pass.elements.username.value = ctx.email;
    $('[data-pilot]', pass).textContent = ctx.label;
    registerFields();
    error('');
    info('');
    go('reg-pass');
  });

  // Step 1 — pseudo or e-mail
  forms.id.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = forms.id.elements.identifier;
    const value = input.value.trim();
    if (!value) return error('Entre ton pseudo ou ton adresse e-mail');
    if (botLike(forms.id)) return error('Doucement… réessaie.');
    error('');
    lock(true);
    try {
      ctx = await lookup(value);
    } catch (err) {
      lock(false);
      return error(friendly(err));
    }
    const target = ctx.mode === 'login' ? 'login-pass' : 'reg-pass';
    const pass = forms[target];
    pass.elements.username.value = ctx.mode === 'login' ? ctx.label : (ctx.username || ctx.email).toLowerCase();
    $('[data-pilot]', pass).textContent = ctx.label;
    if (ctx.mode === 'register') registerFields(); else loginFields();
    card.classList.add('launching');
    try {
      await stage.launch(ctx.maybeNew ? 'Adresse notée' : ctx.mode === 'login' ? 'Compte trouvé' : 'Nouveau compte');
    } catch (err) {
      stage.reset();
      lock(false);
      return error(friendly(err));
    } finally {
      card.classList.remove('launching');
    }
    lock(false);
    go(target);
  });

  // Back to step 1: the rocket returns to its pad and the pseudo reappears.
  $$('[data-back]', card).forEach((b) => b.addEventListener('click', async () => {
    if (card.classList.contains('locked')) return;
    error('');
    info('');
    lock(true);
    go('id', { back: true });
    leaveStep();
    forms.id.elements.identifier.classList.add('reappear');
    await stage.backToPad();
    forms.id.elements.identifier.classList.remove('reappear');
    lock(false);
  }));

  // Password strength meter
  const regPass = forms['reg-pass'];
  const loginPass = forms['login-pass'];
  regPass.elements.password.addEventListener('input', () => {
    const p = regPass.elements.password.value;
    let score = [p.length >= MIN_PASSWORD, p.length >= 14, /[A-Z]/.test(p) && /[a-z]/.test(p), /\d/.test(p), /[^A-Za-z0-9]/.test(p)].filter(Boolean).length;
    const bar = $('.strength', regPass);
    if (p && passwordProblem(p, [ctx.username, ctx.email])) score = Math.min(score, 1);
    bar.style.setProperty('--s', score / 5);
    bar.dataset.level = score <= 2 ? 'weak' : score <= 3 ? 'ok' : 'strong';
    $('.strength-label', regPass).textContent = p ? ['Très faible', 'Faible', 'Faible', 'Correct', 'Solide', 'Excellent'][score] : '';
  });

  /** Mars landing while `task` runs; aborts back to `step` on failure. Resolves true on success. */
  async function land(task, { descending, success, busyText, step, onError }) {
    state.authFlowBusy = true;
    go('busy');
    $('.busy-text', card).textContent = busyText;
    lock(true);
    const result = task.then((v) => ({ ok: true, v }), (err) => ({ ok: false, err }));
    await stage.descend(descending);
    const r = await result;
    if (r.ok) {
      await stage.touchdown(success);
      state.authFlowBusy = false;
      lock(false);
      leaveStep();
      await onSuccess(r.v);
      return true;
    }
    if (auth.currentUser) await signOut(auth).catch(() => {});
    state.authFlowBusy = false;
    await stage.abort();
    lock(false);
    if (onError?.(r.err)) return false;
    go(step, { back: true });
    error(friendly(r.err));
    return false;
  }

  /** Switches to the password step for an existing account (e.g. e-mail already registered). */
  function toLogin(authEmail, label, message) {
    ctx = { mode: 'login', authEmail, label };
    loginPass.elements.username.value = label;
    $('[data-pilot]', loginPass).textContent = label;
    loginFields();
    go('login-pass', { back: true });
    info(message);
  }

  // Step 2b — new account
  // Typing a password twice on a phone goes wrong easily (keyboard corrections, a space added, a password manager
  // filling only one field): an eye to see what was typed, and a live « identical / different » under the confirmation.
  for (const input of [regPass.elements.password, regPass.elements.confirm, forms['login-pass'].elements.password]) {
    input.dataset.pw = '';
    const eye = h('button.pw-eye', { type: 'button', 'aria-label': 'Afficher le mot de passe', 'aria-pressed': 'false', onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.setAttribute('aria-pressed', String(show));
      eye.textContent = show ? '🙈' : '👁';
    } }, '👁');
    input.after(eye);
    input.parentElement.classList.add('has-eye');
  }
  initPeek(card);
  const same = h('small.pw-same', { 'aria-live': 'polite' });
  regPass.elements.confirm.parentElement.after(same);
  const checkSame = () => {
    const a = regPass.elements.password.value;
    const b = regPass.elements.confirm.value;
    same.textContent = !b ? '' : a === b ? '✓ Identiques' : a.startsWith(b) ? '…' : '✗ Différents';
    same.className = `pw-same${!b ? '' : a === b ? ' ok' : a.startsWith(b) ? '' : ' ko'}`;
  };
  regPass.elements.password.addEventListener('input', checkSame);
  regPass.elements.confirm.addEventListener('input', checkSame);
  const bday = birthdayPicker();
  $('[data-bday-field]', regPass).append(bday.el);
  regPass.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = regPass.elements;
    if (botLike(regPass)) return error('Doucement… réessaie.');
    let birthday = '';
    try { birthday = bday.value(); } catch (err) { return error(err.message); }
    const username = ctx.username || f.pseudo.value.trim();
    const problem = pseudoProblem(username);
    if (problem) return error(problem);
    // 🤖 The pseudo is permanent and shown to the whole class as @pseudo: no insult, even a mild one.
    if (badWord(username)) return error('🤖 Ce pseudo contient un mot vulgaire ou blessant. Il sera visible par toute la classe et ne pourra plus être changé : choisis-en un autre 🙂');
    if (f.password.value !== f.confirm.value) {
      return error(f.password.value.trim() === f.confirm.value.trim()
        ? 'Les mots de passe diffèrent seulement par un espace au début ou à la fin (souvent ajouté par le clavier du téléphone). Retire-le.'
        : 'Les mots de passe ne correspondent pas. Touche 👁 pour voir ce que tu as tapé.');
    }
    const email = ctx.email || f.email.value.trim();
    const weak = passwordProblem(f.password.value, [username, email]);
    if (weak) return error(weak);
    if (email && (!EMAIL_RE.test(email) || isSynthetic(email.toLowerCase()))) return error('Adresse e-mail invalide');
    if (!f.terms.checked) return error('Accepte les CGU et la politique de confidentialité pour continuer');
    if (!ctx.username) {
      const taken = await getDoc(doc(db, 'usernames', username.toLowerCase())).then((s) => s.exists()).catch(() => false);
      if (taken) return error(`Le pseudo « ${username} » est déjà pris, choisis-en un autre`);
    }
    error('');
    const ok = await land(createAccount({ username, password: f.password.value, email }), {
      descending: 'Création du compte…', success: 'Compte créé !', busyText: 'Création du compte…', step: 'reg-pass',
      onError: (err) => {
        if (err.code !== 'auth/email-already-in-use') return false;
        // Without an e-mail, the address already in use is the pseudo's own: someone took it a moment ago.
        if (!email) {
          go('id', { back: true });
          leaveStep();
          error(`Le pseudo « ${username} » vient d'être pris : choisis-en un autre.`);
          return true;
        }
        toLogin(email.toLowerCase(), email, 'Un compte existe déjà avec cette adresse : entre ton mot de passe pour te connecter.');
        return true;
      },
    });
    if (ok) {
      // Saved (encrypted) in the profile as soon as a class is joined.
      rememberBirthday(birthday);
      regPass.reset();
    }
  });

  // Step 2a — login
  loginPass.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = loginPass.elements.password.value;
    if (!pw) return error('Entre ton mot de passe');
    if (Date.now() < lockedUntil) return error(`Trop d'essais. Réessaie dans ${Math.ceil((lockedUntil - Date.now()) / 1000)} s.`);
    error('');
    const task = signIn(ctx.authEmail, pw).catch((err) => {
      if (++failures >= 5) { lockedUntil = Date.now() + 30_000; failures = 0; }
      throw err;
    });
    const ok = await land(task, {
      descending: 'Connexion en cours…', success: 'Connexion réussie', busyText: 'Connexion en cours…', step: 'login-pass',
      onError: (err) => {
        if (!ctx.maybeNew || !['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials', 'auth/user-not-found'].includes(err.code)) return false;
        go('login-pass', { back: true });
        error('Adresse ou mot de passe incorrect. Pas encore de compte ? Touche « Créer un compte avec cette adresse ».');
        return true;
      },
    });
    if (ok) loginPass.reset();
  });

  // Quick login with this device's passkey (fingerprint / face / PIN), see passkey.js.
  const quick = $('[data-quick-login]', card);
  const showQuick = () => {
    const p = savedPasskey();
    quick.hidden = !p || !passkeySupported();
    if (p) quick.textContent = `🔑 Connexion rapide · ${p.label}`;
  };
  showQuick();
  quick.addEventListener('click', async () => {
    if (card.classList.contains('locked')) return;
    error('');
    let creds;
    try { creds = await unlockPasskey(); } catch (err) { return error(passkeyError(err)); }
    ctx = { mode: 'login', authEmail: creds.authEmail, label: creds.label };
    await land(signIn(creds.authEmail, creds.password, { quick: true }), {
      descending: 'Connexion rapide…', success: 'Connexion réussie', busyText: 'Connexion en cours…', step: 'id',
      onError: (err) => {
        if (!['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'].includes(err.code)) return false;
        go('id', { back: true });
        error('Ton mot de passe a changé : connecte-toi normalement, puis réactive la connexion rapide dans « 🔐 Sécurité ».');
        return true;
      },
    });
  });

  // Forgot password
  const forgotBtn = $('[data-forgot]', card);
  forgotBtn.addEventListener('click', async () => {
    if (!ctx.authEmail || isSynthetic(ctx.authEmail)) {
      return error('Aucune adresse e-mail n\'est liée à ce compte : le mot de passe ne peut pas être réinitialisé.');
    }
    forgotBtn.disabled = true;
    forgotBtn.textContent = 'Envoi en cours…';
    try {
      await sendPasswordResetEmail(auth, ctx.authEmail);
      const msg = `📧 E-mail envoyé à ${maskEmail(ctx.authEmail)} ! Ouvre le lien reçu (regarde aussi dans les spams), choisis un nouveau mot de passe puis reviens te connecter ici.`;
      info(msg);
      toast(msg, 'success', 9000);
    } catch (err) {
      error(friendly(err));
    } finally {
      forgotBtn.disabled = false;
      forgotBtn.textContent = 'Mot de passe oublié ?';
    }
  });

  return {
    /** Back to the first step; `message` says why (the account couldn't be opened…). */
    reset(message = '') { lock(false); stage.reset(); go('id'); info(''); error(message); ctx = {}; showQuick(); },
    get busy() { return current === 'busy'; },
  };
}
