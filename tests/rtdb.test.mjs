// NIVEAU 3 — règles de la base temps réel (présence en ligne, « … est en train d'écrire »), attaquées sur l'émulateur.
// Lancé avec les règles Firestore : npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, get, set, update } from 'firebase/database';

const root = path.resolve(import.meta.dirname, '..');
const CID = 'AbCdEfGhIjKlMnOpQrSt';   // same shape as a Firestore class id (20 letters/digits)
let env;
const as = (uid) => env.authenticatedContext(uid).database();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-classconnect',
    database: { rules: fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8'), host: '127.0.0.1', port: 9000 },
  });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearDatabase();
  // Liste tenue par le serveur de notifications (server/members.mjs).
  await env.withSecurityRulesDisabled((ctx) => set(ref(ctx.database(), `members/${CID}`), { alice: 'student', bob: 'delegate', prof: 'teacher' }));
});

test('un compte d\'une autre classe (ou exclu) ne voit rien et n\'écrit rien', async () => {
  const eve = as('eve');
  for (const p of [`presence/${CID}`, `typing/${CID}/messages`, `typing/${CID}/announcements`, `boards/${CID}`, `boards/${CID}/strokes`]) await assertFails(get(ref(eve, p)));
  await assertFails(set(ref(eve, `presence/${CID}/eve`), true));
  await assertFails(set(ref(eve, `typing/${CID}/messages/eve`), Date.now()));
  await assertFails(set(ref(eve, `boards/${CID}/cleared_at`), Date.now()));
  await assertFails(set(ref(eve, `boards/${CID}/strokes/s1`), { by: 'eve', e: 1, iv: 'I'.repeat(16), ct: 'C'.repeat(100), t: Date.now() }));
  // témoin : un membre y a accès
  for (const p of [`presence/${CID}`, `typing/${CID}/messages`, `boards/${CID}`]) await assertSucceeds(get(ref(as('alice'), p)));
});

test('la liste des membres n\'est ni lisible ni modifiable depuis le site', async () => {
  for (const who of ['alice', 'bob', 'prof', 'eve']) {
    await assertFails(get(ref(as(who), `members/${CID}`)));
    await assertFails(set(ref(as(who), `members/${CID}/${who}`), 'teacher'));
  }
});

test('« … écrit » dans la salle des profs : profs seulement, et l\'inverse pour le canal des élèves', async () => {
  await assertSucceeds(get(ref(as('prof'), `typing/${CID}/staff_messages`)));
  await assertFails(get(ref(as('alice'), `typing/${CID}/staff_messages`)));
  await assertFails(set(ref(as('bob'), `typing/${CID}/staff_messages/bob`), Date.now()));
  await assertFails(get(ref(as('prof'), `typing/${CID}/messages`)));
  await assertSucceeds(get(ref(as('prof'), `typing/${CID}/mixed_messages`)));
});

test('après son départ, un membre peut encore retirer sa propre présence', async () => {
  await assertSucceeds(set(ref(as('alice'), `presence/${CID}/alice`), true));
  await env.withSecurityRulesDisabled((ctx) => set(ref(ctx.database(), `members/${CID}/alice`), null));
  await assertSucceeds(set(ref(as('alice'), `presence/${CID}/alice`), null));
});

test('un visiteur non connecté ne voit ni qui est en ligne ni qui écrit', async () => {
  const db = env.unauthenticatedContext().database();
  await assertFails(get(ref(db, `presence/${CID}`)));
  await assertFails(get(ref(db, `typing/${CID}/messages`)));
  await assertFails(set(ref(db, `presence/${CID}/x`), true));
});

test('personne ne lit la base entière (liste des classes)', async () => {
  await assertFails(get(ref(as('alice'), '/')));
  await assertFails(get(ref(as('alice'), 'presence')));
  await assertFails(get(ref(as('alice'), 'typing')));
});

test('on ne signale que sa propre présence, jamais celle d\'un autre', async () => {
  await assertSucceeds(set(ref(as('alice'), `presence/${CID}/alice`), true));
  await assertFails(set(ref(as('alice'), `presence/${CID}/bob`), true));
});

test('pas de données arbitraires : booléen / horodatage uniquement', async () => {
  await assertFails(set(ref(as('alice'), `presence/${CID}/alice`), 'x'.repeat(10000)));
  await assertFails(set(ref(as('alice'), `typing/${CID}/messages/alice`), { spam: true }));
  // horodatage dans le futur lointain (« écrit » pour toujours)
  await assertFails(set(ref(as('alice'), `typing/${CID}/messages/alice`), Date.now() + 3600e3));
  await assertSucceeds(set(ref(as('alice'), `typing/${CID}/messages/alice`), Date.now()));
});

test('tableau blanc : traits signés de leur auteur, jamais modifiés ni au format libre', async () => {
  const s = { by: 'alice', e: 1, iv: 'I'.repeat(16), ct: 'C'.repeat(100), t: Date.now() };
  await assertSucceeds(set(ref(as('alice'), `boards/${CID}/strokes/s1`), s));
  await assertFails(set(ref(as('bob'), `boards/${CID}/strokes/s2`), s));
  await assertFails(set(ref(as('alice'), `boards/${CID}/strokes/s1`), { ...s, ct: 'X'.repeat(100) }));
  await assertFails(set(ref(as('alice'), `boards/${CID}/strokes/s3`), { ...s, ct: 'C'.repeat(50000) }));
  await assertFails(set(ref(as('alice'), `boards/${CID}/strokes/s4`), { ...s, pub: 'spam' }));
  await assertSucceeds(set(ref(as('bob'), `boards/${CID}/cleared_at`), Date.now()));
  await assertFails(get(ref(env.unauthenticatedContext().database(), `boards/${CID}`)));
});

test('tableau effacé : seuls les traits d\'avant sont supprimés, et l\'effacement ne revient pas en arrière', async () => {
  const s = (t) => ({ by: 'alice', e: 1, iv: 'I'.repeat(16), ct: 'C'.repeat(100), t });
  const t0 = Date.now();
  await assertSucceeds(set(ref(as('alice'), `boards/${CID}/strokes/s1`), s(t0 - 5000)));
  await assertFails(set(ref(as('bob'), `boards/${CID}/strokes/s1`), null));             // tableau pas encore effacé
  await assertSucceeds(set(ref(as('bob'), `boards/${CID}/cleared_at`), t0 - 1000));
  await assertSucceeds(set(ref(as('alice'), `boards/${CID}/strokes/s2`), s(t0)));
  await assertSucceeds(update(ref(as('bob'), `boards/${CID}/strokes`), { s1: null }));
  await assertFails(set(ref(as('bob'), `boards/${CID}/strokes/s2`), null));             // dessiné après
  await assertFails(set(ref(as('bob'), `boards/${CID}/cleared_at`), 0));
  await assertFails(set(ref(as('bob'), `boards/${CID}/cleared_at`), null));
});

test('pas de classes ni de canaux inventés (remplissage de la base)', async () => {
  await assertFails(set(ref(as('alice'), 'presence/pas-une-classe/alice'), true));
  await assertFails(set(ref(as('alice'), `typing/${CID}/canal-invente/alice`), Date.now()));
  await assertFails(get(ref(as('alice'), `typing/${CID}/canal-invente`)));
});
