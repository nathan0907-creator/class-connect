// NIVEAU 4 — les comptes et leurs clés, joués pour de vrai sur les émulateurs Auth + Firestore avec le code de l'appli :
// un ancien compte garde ses messages, un changement de mot de passe interrompu n'enferme personne dehors, une clé
// changée ne reçoit rien sans vérification, « Fermer toutes mes autres sessions » est appliqué par le serveur.
// Lancer : npm run test:accounts
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, 'à lancer avec npm run test:accounts (émulateurs)');
const PROJECT = 'demo-classconnect';
const root = path.resolve(import.meta.dirname, '..');

// ---- a page per device: every module of public/js is loaded again for each "?device=…", with its own Firebase app.
registerHooks({
  resolve(spec, ctx, next) {
    const r = next(spec, ctx);
    const device = ctx.parentURL && new URL(ctx.parentURL).searchParams.get('device');
    return device && r.url.includes('/public/js/') && !r.url.includes('device=') ? { ...r, url: `${r.url}?device=${device}` } : r;
  },
  load(url, ctx, next) {
    const u = new URL(url);
    const device = u.searchParams.get('device');
    if (!device) return next(url, ctx);
    let source = fs.readFileSync(fileURLToPath(u.origin === 'null' ? `file://${u.pathname}` : url), 'utf8');
    if (u.pathname.endsWith('/config.js')) source = source.replace(/projectId:\s*'[^']*'/, `projectId: '${PROJECT}'`);
    if (u.pathname.endsWith('/fb.js')) source = source.replace('initializeApp(FIREBASE_CONFIG)', `initializeApp(FIREBASE_CONFIG, '${device}')`);
    // Each device has its own storage.
    source = `const indexedDB = globalThis.__devices.get('${device}').idb, localStorage = globalThis.__devices.get('${device}').local;\n${source}`;
    return { format: 'module', source, shortCircuit: true };
  },
});

// ---- minimal browser
const { window, document } = parseHTML('<!doctype html><html><head></head><body><div class="toasts"></div><div class="modal-root"></div></body></html>');
Object.assign(globalThis, {
  window, document, Node: window.Node, HTMLElement: window.HTMLElement, matchMedia: () => ({ matches: true }),
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, location: new URL('http://localhost:5173/?emu'),
  requestAnimationFrame: (f) => setTimeout(f, 0),
  IDBKeyRange: { bound: (lo, hi) => ({ lo, hi }) },
  __devices: new Map(),
});
window.matchMedia = globalThis.matchMedia;
function fakeIdb() {
  const data = new Map();
  const within = (r) => [...data.keys()].filter((k) => k >= r.lo && k <= r.hi).sort();
  const store = {
    put: (v, k) => { data.set(k, v); return { result: k }; }, get: (k) => ({ result: data.get(k) }),
    clear: () => { data.clear(); return {}; }, getAllKeys: (r) => ({ result: within(r) }), getAll: (r) => ({ result: within(r).map((k) => data.get(k)) }),
  };
  const db = { transaction: () => { const t = { objectStore: () => store }; setTimeout(() => t.oncomplete?.(), 0); return t; } };
  return { data, open: () => { const q = { result: db }; setTimeout(() => q.onsuccess?.(), 0); return q; } };
}
function fakeLocal() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

let n = 0;
const opened = [];
/** A new browser: its modules, its storage, nobody logged in. */
async function newDevice() {
  const name = `d${++n}`;
  __devices.set(name, { idb: fakeIdb(), local: fakeLocal() });
  const load = (f) => import(`../public/js/${f}.js?device=${name}`);
  const d = { name, idb: __devices.get(name).idb, local: __devices.get(name).local };
  for (const f of ['state', 'fb', 'crypto', 'pins', 'keyring', 'security', 'members', 'authflow']) d[f] = await load(f);
  opened.push(d);
  return d;
}
const { doc, getDoc, getDocs, setDoc, updateDoc, writeBatch, collection, query, where, serverTimestamp, Timestamp, terminate } = await import('firebase/firestore');
const { signInWithEmailAndPassword, updatePassword } = await import('firebase/auth');

/** What main.js does once logged in: profile, class, members, pinned keys, class keys. */
async function enter(d) {
  const { state } = d.state;
  const uid = d.fb.auth.currentUser.uid;
  state.me = d.fb.plain(await getDoc(d.fb.userRef(uid)));
  if (!state.me.class_id || state.me.status !== 'active') return d;
  state.cls = d.fb.plain(await getDoc(d.fb.classRef(state.me.class_id)));
  await d.pins.loadPins(state.cls.id);
  state.members = new Map((await getDocs(query(collection(d.fb.db, 'users'), where('class_id', '==', state.cls.id)))).docs.map((x) => [x.id, d.fb.plain(x)]));
  await d.keyring.loadKeys();
  return d;
}
const login = async (d, who, pw, opts) => { await d.authflow.signIn(who.includes('@') ? who : d.fb.synthEmail(who), pw, opts); return enter(d); };
const share = async (d) => { await d.keyring.shareNeeded(); };
const key = (d) => d.keyring.currentKey();
/** Both devices hold the same class key. */
async function sameKey(a, b) {
  const enc = await a.crypto.encryptJSON(key(a), { t: 'salut' }, 'x');
  assert.deepEqual(await b.crypto.decryptJSON(key(b), enc.iv, enc.ciphertext, 'x'), { t: 'salut' });
}
const PW = 'nuage-cactus-velo';

const admin = (url, opts) => fetch(url, { ...opts, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' } });
const raw = async (p) => (await (await admin(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`)).json()).fields;
beforeEach(async () => {
  await admin(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await admin(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
});
before(() => { console.warn = () => {}; });
after(async () => {
  await Promise.allSettled(opened.map((d) => terminate(d.fb.db)));
  setTimeout(() => process.exit(process.exitCode || 0), 100);
});

async function newAccount(username, email) {
  const d = await newDevice();
  await d.authflow.createAccount({ username, password: PW, email });
  return enter(d);
}
/** Léa (delegate) creates the class; the others join and are approved by her. */
async function newClass(...names) {
  const dele = await newAccount('lea', 'lea@exemple.fr');
  const { db } = dele.fb;
  const ref = doc(collection(db, 'classes'));
  const b = writeBatch(db);
  b.set(ref, { name: 'Classe', invite_code: 'AAAA-AAAA', key_epoch: 1, created_by: dele.state.state.me.id, created_at: serverTimestamp() });
  b.set(doc(db, 'invites', 'AAAA-AAAA'), { class_id: ref.id });
  b.update(dele.fb.userRef(dele.state.state.me.id), { class_id: ref.id, status: 'active', role: 'delegate' });
  await b.commit();
  await enter(dele);
  const others = [];
  for (const name of names) {
    const d = await newAccount(name, `${name}@exemple.fr`);
    const uid = d.state.state.me.id;
    const j = writeBatch(d.fb.db);
    j.set(doc(d.fb.db, 'join_codes', uid), { code: 'AAAA-AAAA' });
    j.update(d.fb.userRef(uid), { class_id: ref.id, status: 'pending', role: 'student' });
    await j.commit();
    await approve(dele, uid);
    others.push(await enter(d));
  }
  await enter(dele);
  return [dele, ...others];
}
async function approve(dele, uid) {
  await enter(dele);
  const done = dele.members.approve(dele.state.state.members.get(uid), document.createElement('button'));
  await Promise.race([done, (async () => {
    // A member who comes back with a new key: the delegate is asked to compare the number first.
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const yes = [...document.querySelectorAll('.modal-root button')].find((x) => /bien lui ou elle/.test(x.textContent));
      if (yes) { yes.click(); break; }
    }
    await done;
  })()]);
  document.querySelector('.modal-root').replaceChildren();
}
/** Firebase's « Mot de passe oublié ? » page: the account's password becomes the typed one, as is. */
async function resetByEmail(email, password) {
  const base = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts`;
  const { oobCode } = await (await admin(`${base}:sendOobCode?key=demo`, { method: 'POST', body: JSON.stringify({ requestType: 'PASSWORD_RESET', email, returnOobLink: true, targetProjectId: PROJECT }) })).json();
  const r = await admin(`${base}:resetPassword?key=demo`, { method: 'POST', body: JSON.stringify({ oobCode, newPassword: password }) });
  assert.equal(r.status, 200, await r.text());
}

// =====================================================================================================
test('un ancien compte (310 000 itérations, sans kdf_iter) retrouve sa classe, puis sa clé est renforcée', async () => {
  const [lea, tom] = await newClass('tom');
  const uid = tom.state.state.me.id;
  // Tom's keys exactly as the first versions stored them, with an old 8-character password.
  const sc = crypto.subtle;
  const pkcs8 = await (async () => {
    const pair = await sc.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    await fetchPatch(`users/${uid}`, { public_key: tom.crypto.toB64(await sc.exportKey('spki', pair.publicKey)) });
    return sc.exportKey('pkcs8', pair.privateKey);
  })();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bits = await sc.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 }, await sc.importKey('raw', new TextEncoder().encode('vieux123'), 'PBKDF2', false, ['deriveBits']), 256);
  const ct = await sc.encrypt({ name: 'AES-GCM', iv }, await sc.importKey('raw', bits, 'AES-GCM', false, ['encrypt']), pkcs8);
  await setDoc(doc(tom.fb.db, 'private', uid), { enc_salt: tom.crypto.toB64(salt), enc_private_key: tom.crypto.toB64(ct), priv_iv: tom.crypto.toB64(iv) });
  await updatePassword(tom.fb.auth.currentUser, await tom.crypto.deriveAuthKey('tom@exemple.fr', 'vieux123'));
  // …and his share, made by an older app (no to_public_key), in a class without key fingerprints.
  const leaKey = key(lea);
  const pub = (await raw(`users/${uid}`)).public_key.stringValue;
  const w = await lea.crypto.wrapClassKey(leaKey, lea.state.state.privateKey, pub, { classId: lea.state.state.cls.id, epoch: 1, userId: uid });
  await fetchPatch(`classes/${lea.state.state.cls.id}/shares/1_${uid}`, { epoch: 1, user_id: uid, from_user_id: lea.state.state.me.id, from_public_key: lea.state.state.me.public_key, ...w });
  await fetchPatch(`classes/${lea.state.state.cls.id}`, { name: 'Classe', invite_code: 'AAAA-AAAA', key_epoch: 1, created_by: lea.state.state.me.id });

  const pc = await login(await newDevice(), 'tom@exemple.fr', 'vieux123');
  await sameKey(lea, pc);
  for (let i = 0; i < 100 && !(await raw(`private/${uid}`)).kdf_iter; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(Number((await raw(`private/${uid}`)).kdf_iter.integerValue), 600000);
  await sameKey(lea, await login(await newDevice(), 'tom@exemple.fr', 'vieux123'));
});
async function fetchPatch(p, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v }]));
  const full = /^classes\/[^/]+$/.test(p) || p.includes('/shares/');
  const mask = full ? '' : `?${Object.keys(data).map((k) => `updateMask.fieldPaths=${k}`).join('&')}`;
  const r = await admin(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}${mask}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
  assert.equal(r.status, 200, await r.text());
}

test('changer de mot de passe : même identité, même classe, ancien mot de passe refusé (compte pseudo)', async () => {
  const d = await newDevice();
  await d.authflow.createAccount({ username: 'zoe', password: PW });
  const uid = d.fb.auth.currentUser.uid;
  await enter(d);
  const pub = d.state.state.me.public_key;
  await d.security.changePassword(PW, 'tortue-lampe-jardin');
  assert.equal((await raw(`private/${uid}`)).prev, undefined);
  await assert.rejects((await newDevice()).authflow.signIn(d.fb.synthEmail('zoe'), PW));
  const again = await login(await newDevice(), 'zoe', 'tortue-lampe-jardin');
  assert.equal(again.state.state.me.public_key, pub);
  assert.ok(again.state.state.privateKey);
  await assert.rejects(d.security.changePassword('mauvais', 'autre-mot-de-passe'), /actuel incorrect/);
});

test('changement de mot de passe interrompu : le mot de passe resté valable ouvre toujours les clés', async () => {
  const [lea, tom] = await newClass('tom');
  const uid = tom.state.state.me.id;
  const ref = doc(tom.fb.db, 'private', uid);
  const seen = (await getDoc(ref)).data();
  const { during } = await tom.crypto.passwordChange(PW, 'tortue-lampe-jardin', seen);
  // 1. stopped after the keys, before the account's password: the old one still works
  await tom.keyring.replacePrivate(uid, seen, during);
  await sameKey(lea, await login(await newDevice(), 'tom@exemple.fr', PW));
  // 2. stopped after the account's password: the new one works, and the old copy is erased at that login
  await updatePassword(tom.fb.auth.currentUser, await tom.crypto.deriveAuthKey('tom@exemple.fr', 'tortue-lampe-jardin'));
  await sameKey(lea, await login(await newDevice(), 'tom@exemple.fr', 'tortue-lampe-jardin'));
  for (let i = 0; i < 100 && (await raw(`private/${uid}`)).prev; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await raw(`private/${uid}`)).prev, undefined);
  await sameKey(lea, await login(await newDevice(), 'tom@exemple.fr', 'tortue-lampe-jardin'));
  // a device that read the keys before can't put an outdated version back
  await assert.rejects(tom.keyring.replacePrivate(uid, seen, seen), /viennent de changer/);
});

test('mot de passe oublié : validation du délégué, puis tout le monde accepte la nouvelle clé', async () => {
  const [lea, tom, nina] = await newClass('tom', 'nina');
  const uid = tom.state.state.me.id;
  await share(nina);   // nina remembers tom's key
  await resetByEmail('tom@exemple.fr', 'pigeon-valise-orage');
  const back = await login(await newDevice(), 'tom@exemple.fr', 'pigeon-valise-orage');
  assert.equal(back.state.state.me.status, 'pending');
  await approve(lea, uid);
  await enter(back);
  await sameKey(lea, back);
  // Nina's device sees another key, vouched for by the delegate: accepted without a word.
  await enter(nina);
  const t = nina.state.state.members.get(uid);
  assert.equal(nina.pins.keyChanged(t), true);
  assert.equal(await nina.pins.keyTrusted(t), true);
  assert.equal(nina.pins.keyChanged(t), false);
  // next login with the new password (hardened in the meantime)
  await sameKey(lea, await login(await newDevice(), 'tom@exemple.fr', 'pigeon-valise-orage'));
});

test('réinitialisé avec le même mot de passe : les clés s\'ouvrent encore, rien à revalider', async () => {
  const [lea] = await newClass('tom');
  await resetByEmail('tom@exemple.fr', PW);
  const back = await login(await newDevice(), 'tom@exemple.fr', PW);
  assert.equal(back.state.state.me.status, 'active');
  await sameKey(lea, back);
});

test('seul délégué piraté par sa boîte mail : aucune clé ne part vers la nouvelle identité sans vérification', async () => {
  const [lea, tom, nina] = await newClass('tom', 'nina');
  const uid = lea.state.state.me.id;
  await share(tom);
  await share(nina);
  await resetByEmail('lea@exemple.fr', 'pigeon-valise-orage');
  const back = await login(await newDevice(), 'lea@exemple.fr', 'pigeon-valise-orage');
  assert.equal(back.state.state.me.status, 'active');   // personne d'autre ne pourrait la valider
  assert.equal(key(back), undefined);
  await enter(tom); await enter(nina);
  await share(tom); await share(nina);
  await enter(back);
  assert.equal(key(back), undefined, 'clé donnée sans vérification');
  // a new class key made by that account isn't used either
  await back.keyring.rotateKey();
  await enter(nina);
  assert.equal(key(nina), undefined);
  // Tom compares the number with Léa in person: she gets the keys back, nobody is locked out.
  await tom.pins.confirmKey(tom.state.state.members.get(uid));
  await enter(tom);
  await share(tom);
  await enter(back);
  assert.ok(back.state.state.classKeys.has(1));
  await sameKey(tom, back);
  assert.equal(key(nina), undefined);
  await nina.pins.confirmKey(nina.state.state.members.get(uid));
  await enter(nina);
  await sameKey(nina, back);
});

test('fausse clé de classe glissée par un membre : repérée, jamais utilisée, puis remplacée par la vraie', async () => {
  const [lea, tom, nina] = await newClass('tom', 'nina');
  const cid = lea.state.state.cls.id;
  const uid = nina.state.state.me.id;
  await lea.keyring.rotateKey();   // epoch 2, with its fingerprint
  assert.ok((await raw(`classes/${cid}`)).key_check.mapValue.fields['2']);
  await enter(tom); await sameKey(lea, tom);
  // Nina has lost her share of epoch 2; Tom is faster than the others and plants his own key.
  const fake = await tom.crypto.generateClassKey();
  const w = await tom.crypto.wrapClassKey(fake, tom.state.state.privateKey, nina.state.state.me.public_key, { classId: cid, epoch: 2, userId: uid });
  const b = writeBatch(lea.fb.db);
  b.delete(doc(lea.fb.db, 'classes', cid, 'shares', `2_${uid}`));
  await b.commit();
  await setDoc(doc(tom.fb.db, 'classes', cid, 'shares', `2_${uid}`), { epoch: 2, user_id: uid, from_user_id: tom.state.state.me.id, from_public_key: tom.state.state.me.public_key, ...w });
  await enter(nina);
  assert.equal(key(nina), undefined);
  await enter(lea);
  await share(lea);
  await enter(nina);
  await sameKey(lea, nina);
});

test('« Fermer toutes mes autres sessions » : refusées par le serveur, celle-ci continue', async () => {
  const [lea, tom] = await newClass('tom');
  const cid = lea.state.state.cls.id;
  await new Promise((r) => setTimeout(r, 1100));
  const pc = await login(await newDevice(), 'tom@exemple.fr', PW);
  await new Promise((r) => setTimeout(r, 1100));
  await pc.security.askPassword(PW);
  await pc.security.closeOtherSessions();
  // the stolen one, whatever its JavaScript does
  await assert.rejects(getDocs(collection(tom.fb.db, 'classes', cid, 'messages')));
  await assert.rejects(getDocs(query(collection(tom.fb.db, 'users'), where('class_id', '==', cid))));
  const db = tom.fb.db;
  await assert.rejects(updateDoc(tom.fb.userRef(tom.state.state.me.id), { display_name: 'Pirate' }));
  await assert.rejects(setDoc(doc(db, 'push_tokens', 'x'), { uid: tom.state.state.me.id, token: 'T'.repeat(40), updated_at: serverTimestamp() }));
  tom.state.state.me = tom.fb.plain(await getDoc(tom.fb.userRef(tom.state.state.me.id)));
  assert.equal(await tom.security.sessionClosed(), true);
  // mine
  await enter(pc);
  assert.equal(await pc.security.sessionClosed(), false);
  await getDocs(collection(pc.fb.db, 'classes', cid, 'messages'));
  await sameKey(lea, pc);
  // logging in again with the password always works
  await sameKey(lea, await login(await newDevice(), 'tom@exemple.fr', PW));
});

test('appareil déconnecté puis retiré de la liste avant son retour : il ne se réinscrit pas tout seul', async () => {
  const [, tom] = await newClass('tom');
  await tom.security.startDevice();
  const id = tom.local.getItem('cc-device-live');
  assert.ok(id);
  tom.security.stopDevice();
  tom.local.setItem('cc-passkey', '{}');
  const b = writeBatch(tom.fb.db);
  b.delete(doc(tom.fb.db, 'devices', id));
  await b.commit();
  await tom.security.startDevice();
  assert.equal(tom.local.getItem('cc-passkey'), null);   // quick login forgotten
  assert.equal((await getDoc(doc(tom.fb.db, 'devices', id))).exists(), false);
  // the password typed again: new entry, not thrown out
  await tom.security.freshDevice(tom.state.state.me.id);
  assert.equal(tom.local.getItem('cc-device-live'), null);
});

test('mot de passe oublié, seule dans sa classe : une nouvelle clé de classe est faite, elle peut écrire', async () => {
  const [lea] = await newClass();
  assert.ok(lea.state.state.cls.key_check?.[1]);
  await resetByEmail('lea@exemple.fr', 'pigeon-valise-orage');
  const back = await login(await newDevice(), 'lea@exemple.fr', 'pigeon-valise-orage');
  await enter(back);
  assert.ok(key(back));
  await sameKey(back, await login(await newDevice(), 'lea@exemple.fr', 'pigeon-valise-orage'));
});

/** Someone new asks to join with a code (nobody approves them here). */
async function ask(cid, name, code = 'AAAA-AAAA') {
  const d = await newAccount(name, `${name}@exemple.fr`);
  const uid = d.state.state.me.id;
  const j = writeBatch(d.fb.db);
  j.set(doc(d.fb.db, 'join_codes', uid), { code });
  j.update(d.fb.userRef(uid), { class_id: cid, status: 'pending', role: 'student' });
  await j.commit();
  return d;
}
const status = async (d) => (await raw(`users/${d.fb.auth.currentUser.uid}`)).status.stringValue;
const epochs = (d) => [...d.state.state.classKeys.keys()].sort();
/** Clicks that button of the open window as soon as it shows. */
async function press(re) {
  for (let i = 0; i < 200; i++) {
    const b = [...document.querySelectorAll('.modal-root button')].find((x) => re.test(x.textContent));
    if (b) { b.click(); return; }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('fenêtre absente');
}

test('entrée avec le code : plusieurs élèves d\'un coup, une seule nouvelle clé, pas les anciens messages avant validation', async () => {
  const [lea, tom] = await newClass('tom');
  const cid = lea.state.state.cls.id;
  const [a, b] = [await ask(cid, 'ana'), await ask(cid, 'ben')];
  await enter(lea);
  await lea.members.autoAdmit();
  for (const d of [a, b]) assert.equal(await status(d), 'active');
  assert.equal(Number((await raw(`classes/${cid}`)).key_epoch.integerValue), 2);
  await enter(a);
  await sameKey(lea, a);
  // everybody's app hands out missing keys: none of the older ones for someone not validated yet
  await enter(tom); await share(tom);
  await enter(lea); await share(lea);
  await enter(a);
  assert.deepEqual(epochs(a), [2]);
  // validated: the whole history
  await lea.members.validate(lea.state.state.members.get(a.state.state.me.id), document.createElement('button'));
  await enter(a);
  assert.deepEqual(epochs(a), [1, 2]);
  await enter(b);
  assert.deepEqual(epochs(b), [2]);
});

test('exclusion : la personne sort vraiment, son code ne marche plus, et plus personne n\'entre tout seul', async () => {
  const [lea, tom] = await newClass('tom');
  const cid = lea.state.state.cls.id;
  await ask(cid, 'intrus');
  await enter(lea);
  await lea.members.autoAdmit();
  await enter(lea);
  const m = [...lea.state.state.members.values()].find((x) => x.username === 'intrus');
  assert.equal(m.probation, true);
  await updateDoc(lea.fb.classRef(cid), { auto_admit_after: Timestamp.fromMillis(Date.now() + 365 * 864e5) });
  await enter(lea);
  await Promise.all([lea.members.removeMember(m, true), press(/Exclure/)]);   // (refused before: the mark blocked it)
  assert.equal((await raw(`users/${m.id}`)).status.stringValue, 'none');
  await assert.rejects(ask(cid, 'intrus2'), /permission/i);
  const code = (await raw(`classes/${cid}`)).invite_code.stringValue;
  assert.notEqual(code, 'AAAA-AAAA');
  // a longer pause chosen by the delegate is never shortened by an exclusion
  assert.ok(Date.parse((await raw(`classes/${cid}`)).auto_admit_after.timestampValue) > Date.now() + 300 * 864e5);
  const back = await ask(cid, 'intrus3', code);
  await enter(lea);
  await lea.members.autoAdmit();
  assert.equal(await status(back), 'pending');
  await enter(tom); await share(tom);
  await enter(tom);
  await sameKey(lea, tom);
});

test('un membre à qui il manque la clé actuelle reçoit aussi toutes les anciennes', async () => {
  const [lea, tom, nina] = await newClass('tom', 'nina');
  await lea.keyring.rotateKey();
  const uid = tom.state.state.me.id;
  const { deleteDoc } = await import('firebase/firestore');
  for (const s of (await getDocs(query(tom.fb.sub(lea.state.state.cls.id, 'shares'), where('user_id', '==', uid)))).docs) await deleteDoc(s.ref);
  await enter(nina); await share(nina);
  const again = await login(await newDevice(), 'tom@exemple.fr', PW);
  assert.deepEqual(epochs(again), [1, 2]);
});

