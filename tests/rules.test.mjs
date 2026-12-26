// NIVEAUX 2 et 3 — les règles de sécurité Firestore attaquées sur l'émulateur (aucune donnée réelle n'est touchée).
// Lancer : npm run test:rules   (démarre l'émulateur Firestore automatiquement)
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, collectionGroup, query, where, orderBy,
  writeBatch, serverTimestamp, Timestamp, deleteField, Bytes, arrayUnion, arrayRemove, increment,
} from 'firebase/firestore';
import { speciesAt } from '../public/js/creatures.js';

const root = path.resolve(import.meta.dirname, '..');
let env;
const PK = 'P'.repeat(88);   // fake public key (50–400 chars)
const C1 = 'classe1';
const C2 = 'classe2';

const USERS = {
  alice: { role: 'student', class_id: C1, status: 'active' },
  bob: { role: 'student', class_id: C1, status: 'active' },
  dele: { role: 'delegate', class_id: C1, status: 'active' },
  depu: { role: 'deputy', class_id: C1, status: 'active' },
  prof: { role: 'teacher', class_id: C1, status: 'active' },
  princ: { role: 'teacher', class_id: C1, status: 'active', principal: true },
  pend: { role: 'student', class_id: C1, status: 'pending' },
  eve: { role: 'delegate', class_id: C2, status: 'active' },   // délégué… d'une autre classe
  newbie: { role: 'student', class_id: null, status: 'none' },
};
const SYNTH = '@pseudo.class-connect.invalid';
const as = (uid, email = uid + SYNTH) => env.authenticatedContext(uid, { email }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const c = (db, ...p) => doc(db, 'classes', ...p);
const enc = { iv: 'I'.repeat(16), ciphertext: 'C'.repeat(40) };

/** A message written the way the app does it (message + anti-spam rate document in one batch). */
function postMessage(db, uid, channel = 'messages', extra = {}, rateUid = uid) {
  const b = writeBatch(db);
  b.set(doc(collection(db, 'classes', C1, channel)), { user_id: uid, epoch: 1, ...enc, pinned: false, created_at: serverTimestamp(), ...extra });
  b.set(c(db, C1, 'rate', rateUid), { last: serverTimestamp() });
  return b.commit();
}

/** A new document of a counted collection, written like public/js/quota.js: document + daily counter in one batch. */
async function counted(uid, col, id, data, { name, ...extra } = {}) {
  const file = col === 'chunks';
  const key = name ?? (file ? id : `${col}/${id}`);
  const send = (write) => {
    const db = as(uid);
    const b = writeBatch(db);
    b.set(c(db, C1, col, id), data);
    write(b, c(db, C1, 'quota', uid));
    return b.commit();
  };
  return send((b, q) => b.update(q, { ...(file ? { files: increment(1), file: key } : { posts: increment(1), post: key }), ...extra }))
    .catch(() => send((b, q) => b.set(q, { start: serverTimestamp(), files: file ? 1 : 0, posts: file ? 0 : 1, file: file ? key : '', post: file ? '' : key, ...extra })));
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-classconnect',
    firestore: { rules: fs.readFileSync(process.env.RULES_FILE || path.join(root, 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    for (const [uid, u] of Object.entries(USERS)) {
      await setDoc(doc(db, 'users', uid), {
        username: uid, display_name: uid, color: '#7c5cff', public_key: PK, created_at: now,
        trusted: false, principal: false, invite_code: null,
        // Most accounts have already used « Fermer mes autres sessions » (the longest path through the rules: the limit of
        // 1000 expressions must hold for them too); bob and prof are older accounts without the field.
        ...(['bob', 'prof', 'newbie'].includes(uid) ? {} : { sessions_after: 0 }), ...u,
      });
      await setDoc(doc(db, 'usernames', uid), { uid, email: uid + SYNTH });
      await setDoc(doc(db, 'private', uid), { enc_salt: 'S', enc_private_key: 'K'.repeat(40), priv_iv: 'V' });
    }
    await setDoc(c(db, C1), { name: 'Classe 1', invite_code: 'AAAA-AAAA', teacher_code: 'TTTT-TTTT', key_epoch: 1, created_by: 'dele', created_at: now });
    await setDoc(c(db, C2), { name: 'Classe 2', invite_code: 'BBBB-BBBB', key_epoch: 1, created_by: 'eve', created_at: now });
    await setDoc(doc(db, 'invites', 'AAAA-AAAA'), { class_id: C1 });
    await setDoc(doc(db, 'invites', 'TTTT-TTTT'), { class_id: C1, role: 'teacher' });
    await setDoc(doc(db, 'invites', 'BBBB-BBBB'), { class_id: C2 });
    await setDoc(c(db, C1, 'secrets', 'codes'), { teacher_code: 'TTTT-TTTT' });
    await setDoc(doc(db, 'invites', 'UUUU-UUUU'), { class_id: C1, role: 'teacher' });
    await setDoc(c(db, C1, 'shares', '1_alice'), { epoch: 1, user_id: 'alice', from_user_id: 'dele', from_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40) });
    await setDoc(c(db, C1, 'messages', 'm1'), { user_id: 'alice', epoch: 1, ...enc, pinned: false, created_at: now, reactions: { bob: '👍' } });
    await setDoc(c(db, C1, 'staff_messages', 's1'), { user_id: 'prof', epoch: 1, ...enc, pinned: false, created_at: now });
    await setDoc(c(db, C1, 'mixed_messages', 'x1'), { user_id: 'prof', epoch: 1, ...enc, pinned: false, created_at: now });
    await setDoc(c(db, C1, 'council', 'T1_alice'), { student_id: 'alice', period: 'T1', author_id: 'prof', updated_at: now, ...enc, keys: { alice: {} } });
    await setDoc(c(db, C1, 'names', 'alice'), { epoch: 1, ...enc, updated_by: 'alice', updated_at: now });
    await setDoc(c(db, C1, 'profiles', 'alice'), { epoch: 1, ...enc, updated_by: 'alice', updated_at: now });
    await setDoc(c(db, C1, 'threads', 'alice'), { student_id: 'alice', include_principal: false, keys: { alice: {}, dele: {} }, last_at: now, last_by: 'alice', updated_at: now });
    await setDoc(c(db, C1, 'threads', 'alice', 'dm', 'd1'), { user_id: 'alice', ...enc, created_at: now });
    await setDoc(c(db, C1, 'threads', 'bob'), { student_id: 'bob', include_principal: true, keys: { bob: {}, dele: {}, princ: {} }, last_at: now, last_by: 'bob', updated_at: now });
    await setDoc(c(db, C1, 'reports', 'r1'), { reporter_id: 'bob', reported_id: 'alice', channel: 'messages', status: 'open', handled_by: null, expire_at: Timestamp.fromMillis(Date.now() + 30 * 864e5) });
    await setDoc(c(db, C1, 'proposals', 'p1'), { author_id: 'dele', title: 'Vote', status: 'open', action: 'poll', yes: 0, no: 0, abstain: 0, deadline: Timestamp.fromMillis(Date.now() + 864e5) });
    await setDoc(c(db, C1, 'chunks', 'f1_0'), { uploader: 'alice', n: 0, data: Bytes.fromUint8Array(new Uint8Array([1, 2, 3])) });
    await setDoc(doc(db, 'push_tokens', 'tok1'), { uid: 'alice', token: 'T'.repeat(40), updated_at: now });
  });
});

// =====================================================================================================
describe('NIVEAU 2 — contrôle d\'accès de base', () => {
  test('un visiteur non connecté ne lit rien', async () => {
    const db = anon();
    await assertFails(getDoc(doc(db, 'users', 'alice')));
    await assertFails(getDoc(c(db, C1)));
    await assertFails(getDocs(collection(db, 'classes', C1, 'messages')));
    await assertFails(getDoc(doc(db, 'private', 'alice')));
  });
  test('un pseudo peut être vérifié (connexion) mais la liste des pseudos est impossible', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'usernames', 'alice')));
    await assertFails(getDocs(collection(anon(), 'usernames')));
    await assertFails(getDocs(collection(as('alice'), 'emails')));
  });
  test('un membre lit sa classe, un intrus d\'une autre classe non', async () => {
    await assertSucceeds(getDoc(c(as('alice'), C1)));
    await assertSucceeds(getDocs(collection(as('alice'), 'classes', C1, 'messages')));
    await assertFails(getDoc(c(as('eve'), C1)));
    await assertFails(getDocs(collection(as('eve'), 'classes', C1, 'messages')));
    await assertFails(getDoc(doc(as('eve'), 'users', 'alice')));
  });
  test('un élève en attente de validation ne lit pas les messages', async () => {
    await assertFails(getDocs(collection(as('pend'), 'classes', C1, 'messages')));
  });
  test('la clé privée chiffrée de quelqu\'un n\'est lisible que par lui', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'private', 'alice')));
    await assertFails(getDoc(doc(as('bob'), 'private', 'alice')));
    await assertFails(getDoc(doc(as('dele'), 'private', 'alice')));
  });
  test('salle des profs : interdite aux élèves ET aux délégués ; canal élèves interdit aux profs', async () => {
    await assertFails(getDocs(collection(as('alice'), 'classes', C1, 'staff_messages')));
    await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'staff_messages')));
    await assertSucceeds(getDocs(collection(as('prof'), 'classes', C1, 'staff_messages')));
    await assertFails(getDocs(collection(as('prof'), 'classes', C1, 'messages')));
    await assertSucceeds(getDocs(collection(as('prof'), 'classes', C1, 'mixed_messages')));
  });
  test('les jetons de notification ne sont lisibles par personne depuis le site', async () => {
    await assertFails(getDoc(doc(as('alice'), 'push_tokens', 'tok1')));
    await assertFails(getDocs(collection(as('dele'), 'push_tokens')));
  });
  test('les fichiers chiffrés d\'une classe sont invisibles pour une autre classe', async () => {
    await assertSucceeds(getDoc(c(as('bob'), C1, 'chunks', 'f1_0')));
    await assertFails(getDoc(c(as('eve'), C1, 'chunks', 'f1_0')));
  });
});

// =====================================================================================================
describe('NIVEAU 3 — attaques poussées', () => {
  describe('élévation de privilèges', () => {
    test('un élève ne peut pas se nommer délégué, prof, de confiance ou prof principal', async () => {
      const db = as('alice');
      await assertFails(updateDoc(doc(db, 'users', 'alice'), { role: 'delegate' }));
      await assertFails(updateDoc(doc(db, 'users', 'alice'), { role: 'teacher' }));
      await assertFails(updateDoc(doc(db, 'users', 'alice'), { trusted: true }));
      await assertFails(updateDoc(doc(db, 'users', 'alice'), { principal: true }));
      // témoin : changer son nom affiché est permis
      await assertSucceeds(updateDoc(doc(db, 'users', 'alice'), { display_name: 'Alice 🚀' }));
    });
    test('un élève ne peut pas changer le rôle d\'un autre ni l\'exclure', async () => {
      await assertFails(updateDoc(doc(as('alice'), 'users', 'bob'), { role: 'delegate' }));
      await assertFails(updateDoc(doc(as('alice'), 'users', 'bob'), { class_id: null, status: 'none', role: 'student', trusted: false, principal: false }));
    });
    test('un élève ne peut pas valider lui-même sa demande d\'adhésion', async () => {
      await assertFails(updateDoc(doc(as('pend'), 'users', 'pend'), { status: 'active' }));
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'pend'), { status: 'active' }));
    });
    test('admission automatique « à valider » : seul un délégué l\'accorde et la retire, jamais l\'élève lui-même', async () => {
      await assertFails(updateDoc(doc(as('pend'), 'users', 'pend'), { status: 'active', probation: true }));
      await assertFails(updateDoc(doc(as('alice'), 'users', 'pend'), { status: 'active', probation: true }));
      await assertFails(updateDoc(doc(as('dele'), 'users', 'pend'), { status: 'active', probation: 'oui' }));
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'pend'), { status: 'active', probation: true }));
      await assertFails(updateDoc(doc(as('pend'), 'users', 'pend'), { probation: deleteField() }));
      await assertFails(updateDoc(doc(as('pend'), 'users', 'pend'), { display_name: 'Pend', probation: false }));
      await assertSucceeds(updateDoc(doc(as('pend'), 'users', 'pend'), { display_name: 'Pend' }));
      await assertFails(updateDoc(doc(as('alice'), 'users', 'pend'), { probation: deleteField() }));
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'pend'), { probation: deleteField() }));
    });
    test('un délégué d\'une autre classe n\'a aucun pouvoir ici', async () => {
      await assertFails(updateDoc(doc(as('eve'), 'users', 'pend'), { status: 'active' }));
      await assertFails(updateDoc(doc(as('eve'), 'users', 'alice'), { role: 'delegate' }));
      await assertFails(updateDoc(c(as('eve'), C1), { name: 'Piratée' }));
    });
    test('un délégué peut nommer un élève professeur, sans autre privilège au passage', async () => {
      // pas d'escalade : on ne devient pas "prof principal" (tous les signalements) ni "de confiance" dans la foulée
      await assertFails(updateDoc(doc(as('dele'), 'users', 'alice'), { role: 'teacher', principal: true, trusted: false }));
      await assertFails(updateDoc(doc(as('eve'), 'users', 'alice'), { role: 'teacher', principal: false, trusted: false }));
      await assertFails(updateDoc(doc(as('depu'), 'users', 'alice'), { role: 'teacher', principal: false, trusted: false }));
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'alice'), { role: 'teacher', principal: false, trusted: false }));
      // …et peut annuler une erreur
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'alice'), { role: 'student', principal: false, trusted: false }));
    });
    test('un délégué ne peut pas se nommer lui-même professeur', async () => {
      await assertFails(updateDoc(doc(as('dele'), 'users', 'dele'), { role: 'teacher', principal: false, trusted: false }));
    });
    test('changer son pseudo de connexion ou sa date de création est impossible', async () => {
      await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), { username: 'dele' }));
      await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), { created_at: Timestamp.fromMillis(0) }));
    });
  });

  describe('adhésion à une classe', () => {
    test('rejoindre sans code valide est impossible', async () => {
      await assertFails(updateDoc(doc(as('newbie'), 'users', 'newbie'), { class_id: C1, status: 'pending', role: 'student', invite_code: 'ZZZZ-ZZZZ' }));
    });
    test('un code élève ne permet pas d\'entrer comme prof (et inversement)', async () => {
      await assertFails(updateDoc(doc(as('newbie'), 'users', 'newbie'), { class_id: C1, status: 'pending', role: 'teacher', invite_code: 'AAAA-AAAA' }));
      await assertFails(updateDoc(doc(as('newbie'), 'users', 'newbie'), { class_id: C1, status: 'pending', role: 'student', invite_code: 'TTTT-TTTT' }));
    });
    test('on ne peut pas entrer directement "actif" sans validation', async () => {
      await assertFails(updateDoc(doc(as('newbie'), 'users', 'newbie'), { class_id: C1, status: 'active', role: 'student', invite_code: 'AAAA-AAAA' }));
    });
    test('un code valide envoie bien une demande en attente', async () => {
      await assertSucceeds(updateDoc(doc(as('newbie'), 'users', 'newbie'), { class_id: C1, status: 'pending', role: 'student', invite_code: 'AAAA-AAAA' }));
    });
    test('un code d\'une autre classe ne fait pas entrer dans celle-ci', async () => {
      await assertFails(updateDoc(doc(as('newbie'), 'users', 'newbie'), { class_id: C1, status: 'pending', role: 'student', invite_code: 'BBBB-BBBB' }));
    });
    test('personne ne peut lister les codes d\'invitation ni en créer pour une classe qu\'il ne dirige pas', async () => {
      await assertFails(getDocs(collection(as('alice'), 'invites')));
      await assertFails(setDoc(doc(as('alice'), 'invites', 'HACK-HACK'), { class_id: C1 }));
      await assertFails(setDoc(doc(as('eve'), 'invites', 'HACK-HACK'), { class_id: C1, role: 'teacher' }));
      // témoin : le délégué de la classe peut créer un code
      await assertSucceeds(setDoc(doc(as('dele'), 'invites', 'NEW1-NEW1'), { class_id: C1 }));
    });
  });

  describe('usurpation et falsification de messages', () => {
    test('envoyer un message normal fonctionne', async () => {
      await assertSucceeds(postMessage(as('alice'), 'alice'));
    });
    test('écrire au nom de quelqu\'un d\'autre est impossible', async () => {
      // Alice remplit correctement son propre anti-spam : seul le champ auteur est falsifié.
      await assertFails(postMessage(as('alice'), 'bob', 'messages', {}, 'alice'));
    });
    test('un message ne peut pas arriver déjà épinglé, ni avec une fausse clé, ni antidaté', async () => {
      await assertFails(postMessage(as('alice'), 'alice', 'messages', { pinned: true }));
      await assertFails(postMessage(as('alice'), 'alice', 'messages', { epoch: 99 }));
      await assertFails(postMessage(as('alice'), 'alice', 'messages', { created_at: Timestamp.fromMillis(0) }));
    });
    test('anti-spam : sans le document de limitation, le message est refusé', async () => {
      await assertFails(addDoc(collection(as('alice'), 'classes', C1, 'messages'), { user_id: 'alice', epoch: 1, ...enc, pinned: false, created_at: serverTimestamp() }));
    });
    test('anti-spam : deux messages dans la même seconde sont refusés', async () => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'classes', C1, 'rate', 'alice'), { last: Timestamp.now() }));
      await assertFails(postMessage(as('alice'), 'alice'));
    });
    test('un élève ne peut pas écrire dans la salle des profs', async () => {
      await assertFails(postMessage(as('alice'), 'alice', 'staff_messages'));
    });
    test('modifier le contenu d\'un message existant est impossible, même pour son auteur', async () => {
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { ciphertext: 'X'.repeat(40) }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { user_id: 'bob' }));
    });
    test('un élève ne peut pas supprimer le message d\'un autre ; un délégué oui (suppression douce)', async () => {
      const del = (uid) => ({ deleted_at: serverTimestamp(), deleted_by: uid, pinned: false });
      await assertFails(updateDoc(c(as('bob'), C1, 'messages', 'm1'), del('bob')));
      // sans trace dans le journal de modération : refusé
      await assertFails(updateDoc(c(as('dele'), C1, 'messages', 'm1'), del('dele')));
      const db = as('dele');
      const b = writeBatch(db);
      b.update(c(db, C1, 'messages', 'm1'), del('dele'));
      b.set(c(db, C1, 'modlog', 'm1_del'), { action: 'delete', target: 'alice', channel: 'messages', detail: '', by: 'dele', at: serverTimestamp() });
      await assertSucceeds(b.commit());
    });
    test('effacer définitivement un message avant 30 jours (preuves de harcèlement) est impossible', async () => {
      await assertFails(deleteDoc(c(as('alice'), C1, 'messages', 'm1')));
      await assertFails(deleteDoc(c(as('dele'), C1, 'messages', 'm1')));
    });
    test('réactions : on ne touche qu\'à la sienne, et seulement avec un emoji autorisé', async () => {
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'reactions.alice': '🔥' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'reactions.bob': deleteField() }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'reactions.bob': '😢' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'reactions.alice': '<script>' }));
    });
  });

  describe('données confidentielles', () => {
    test('conseil de classe : un élève ne voit pas les résultats des autres', async () => {
      await assertSucceeds(getDoc(c(as('alice'), C1, 'council', 'T1_alice')));
      await assertFails(getDoc(c(as('bob'), C1, 'council', 'T1_alice')));
      await assertFails(getDocs(collection(as('bob'), 'classes', C1, 'council')));
      await assertSucceeds(getDocs(collection(as('prof'), 'classes', C1, 'council')));
    });
    test('conseil de classe : un élève ne peut pas écrire ses propres notes', async () => {
      await assertFails(setDoc(c(as('alice'), C1, 'council', 'T1_alice'), {
        student_id: 'alice', period: 'T1', author_id: 'alice', updated_at: serverTimestamp(), ...enc, keys: { alice: {} },
      }));
      // témoin : un prof peut saisir
      await assertSucceeds(setDoc(c(as('prof'), C1, 'council', 'T1_bob'), {
        student_id: 'bob', period: 'T1', author_id: 'prof', updated_at: serverTimestamp(), ...enc, keys: { bob: {} },
      }));
    });
    test('vrai nom : invisible pour les autres élèves, visible pour les profs et délégués', async () => {
      await assertFails(getDoc(c(as('bob'), C1, 'names', 'alice')));
      await assertFails(getDocs(collection(as('bob'), 'classes', C1, 'names')));
      await assertSucceeds(getDoc(c(as('prof'), C1, 'names', 'alice')));
      await assertSucceeds(getDoc(c(as('dele'), C1, 'names', 'alice')));
    });
    test('personne ne peut écraser le profil ou le vrai nom d\'un autre élève', async () => {
      const d = (by) => ({ epoch: 1, ...enc, updated_by: by, updated_at: serverTimestamp() });
      await assertFails(setDoc(c(as('bob'), C1, 'profiles', 'alice'), d('bob')));
      await assertFails(setDoc(c(as('bob'), C1, 'names', 'alice'), d('bob')));
      await assertSucceeds(setDoc(c(as('prof'), C1, 'names', 'alice'), d('prof')));
    });
    test('signalements : seul le signaleur et les modérateurs les voient', async () => {
      await assertFails(getDoc(c(as('alice'), C1, 'reports', 'r1')));
      await assertSucceeds(getDoc(c(as('bob'), C1, 'reports', 'r1')));
      await assertSucceeds(getDoc(c(as('dele'), C1, 'reports', 'r1')));
    });
  });

  describe('« Contacter les délégués » (messages privés)', () => {
    test('un élève ne lit pas la conversation d\'un autre élève', async () => {
      await assertFails(getDoc(c(as('bob'), C1, 'threads', 'alice')));
      await assertFails(getDocs(collection(as('bob'), 'classes', C1, 'threads', 'alice', 'dm')));
      await assertFails(getDocs(collection(as('bob'), 'classes', C1, 'threads')));
    });
    test('les délégués lisent toutes les conversations, le prof principal seulement s\'il est invité', async () => {
      await assertSucceeds(getDocs(collection(as('dele'), 'classes', C1, 'threads')));
      await assertFails(getDoc(c(as('princ'), C1, 'threads', 'alice')));
      await assertSucceeds(getDoc(c(as('princ'), C1, 'threads', 'bob')));
      await assertSucceeds(getDocs(query(collection(as('princ'), 'classes', C1, 'threads'), where('include_principal', '==', true))));
    });
    test('un prof non principal et un suppléant n\'y ont pas accès', async () => {
      await assertFails(getDoc(c(as('prof'), C1, 'threads', 'bob')));
      await assertFails(getDoc(c(as('depu'), C1, 'threads', 'alice')));
    });
    test('un délégué ne peut pas inviter le prof principal à la place de l\'élève', async () => {
      await assertFails(updateDoc(c(as('dele'), C1, 'threads', 'alice'), { include_principal: true, updated_at: serverTimestamp() }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'threads', 'alice'), { include_principal: true, updated_at: serverTimestamp() }));
    });
    test('un élève ne peut pas glisser un message dans la conversation d\'un autre', async () => {
      await assertFails(addDoc(collection(as('bob'), 'classes', C1, 'threads', 'alice', 'dm'), { user_id: 'bob', ...enc, created_at: serverTimestamp() }));
      await assertSucceeds(addDoc(collection(as('dele'), 'classes', C1, 'threads', 'alice', 'dm'), { user_id: 'dele', ...enc, created_at: serverTimestamp() }));
    });
    test('un message privé ne peut être ni modifié ni effacé', async () => {
      await assertFails(updateDoc(c(as('alice'), C1, 'threads', 'alice', 'dm', 'd1'), { ciphertext: 'X'.repeat(40) }));
      await assertFails(deleteDoc(c(as('dele'), C1, 'threads', 'alice', 'dm', 'd1')));
    });
    test('un élève ne peut pas ouvrir une conversation au nom d\'un autre', async () => {
      await assertFails(setDoc(c(as('bob'), C1, 'threads', 'pend'), {
        student_id: 'pend', include_principal: false, keys: { bob: {} }, last_at: serverTimestamp(), last_by: 'bob', updated_at: serverTimestamp(),
      }));
      // témoin : on peut ouvrir la sienne
      await assertSucceeds(setDoc(c(as('depu'), C1, 'threads', 'depu'), {
        student_id: 'depu', include_principal: false, keys: { depu: {} }, last_at: serverTimestamp(), last_by: 'depu', updated_at: serverTimestamp(),
      }));
    });
  });

  describe('clés de chiffrement', () => {
    test('un élève ne peut pas fabriquer un partage de clé en se faisant passer pour un autre', async () => {
      await assertFails(setDoc(c(as('bob'), C1, 'shares', '1_bob'), {
        epoch: 1, user_id: 'bob', from_user_id: 'alice', from_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40),
      }));
    });
    test('un élève qui n\'a pas la clé ne peut pas en distribuer une (clé piégée)', async () => {
      await assertFails(setDoc(c(as('bob'), C1, 'shares', '1_bob'), {
        epoch: 1, user_id: 'bob', from_user_id: 'bob', from_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40),
      }));
      // témoin : le délégué transmet la clé à bob
      await assertSucceeds(setDoc(c(as('dele'), C1, 'shares', '1_bob'), {
        epoch: 1, user_id: 'bob', from_user_id: 'dele', from_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40),
      }));
    });
    test('seul un délégué peut renouveler la clé de la classe', async () => {
      await assertFails(updateDoc(c(as('alice'), C1), { key_epoch: 2 }));
      await assertSucceeds(updateDoc(c(as('dele'), C1), { key_epoch: 2 }));
      await assertFails(updateDoc(c(as('dele'), C1), { key_epoch: 10 }));
    });
  });

  describe('votes, comptes à rebours, divers', () => {
    test('bourrer l\'urne : +2 voix ou une voix sans bulletin sont refusés', async () => {
      await assertFails(updateDoc(c(as('alice'), C1, 'proposals', 'p1'), { yes: 2 }));
      await assertFails(updateDoc(c(as('alice'), C1, 'proposals', 'p1'), { yes: 1 }));
      // témoin : un vrai vote (bulletin + compteur dans le même lot) passe
      const db = as('alice');
      const b = writeBatch(db);
      b.set(c(db, C1, 'proposals', 'p1', 'votes', 'alice'), { value: 1 });
      b.update(c(db, C1, 'proposals', 'p1'), { yes: 1 });
      await assertSucceeds(b.commit());
    });
    test('un élève ne peut pas clôturer un vote ni en lancer un', async () => {
      await assertFails(updateDoc(c(as('alice'), C1, 'proposals', 'p1'), { status: 'accepted', closed_at: serverTimestamp() }));
      await assertFails(addDoc(collection(as('alice'), 'classes', C1, 'proposals'), { author_id: 'alice', title: 'Pirate' }));
    });
    test('les bulletins de vote des autres sont secrets', async () => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'classes', C1, 'proposals', 'p1', 'votes', 'bob'), { value: 1 }));
      await assertFails(getDoc(c(as('alice'), C1, 'proposals', 'p1', 'votes', 'bob')));
      await assertFails(getDoc(c(as('dele'), C1, 'proposals', 'p1', 'votes', 'bob')));
    });
    test('comptes à rebours : réservés aux délégués/profs, date au bon format', async () => {
      const ev = (by, date = '2027-06-30') => ({ title: 'Vacances', date, kind: 'vacances', author_id: by, created_at: serverTimestamp() });
      await assertFails(addDoc(collection(as('alice'), 'classes', C1, 'events'), ev('alice')));
      await assertSucceeds(addDoc(collection(as('dele'), 'classes', C1, 'events'), ev('dele')));
      await assertFails(addDoc(collection(as('dele'), 'classes', C1, 'events'), ev('dele', '<img src=x>')));
    });
    test('requête « toutes classes confondues » (collectionGroup) refusée à un élève', async () => {
      await assertFails(getDocs(collectionGroup(as('alice'), 'messages')));
      await assertFails(getDocs(collectionGroup(as('dele'), 'dm')));
    });
    test('un membre ne peut pas supprimer son compte tant qu\'il est dans une classe (preuves)', async () => {
      await assertFails(deleteDoc(doc(as('alice'), 'users', 'alice')));
    });
    test('voler le pseudo d\'un autre à l\'inscription est impossible', async () => {
      await assertFails(setDoc(doc(as('newbie'), 'usernames', 'alice'), { uid: 'newbie', email: 'newbie' + SYNTH }));
      await assertFails(deleteDoc(doc(as('newbie'), 'usernames', 'alice')));
      // témoin : réserver un pseudo libre pour soi fonctionne
      await assertSucceeds(setDoc(doc(as('nouveau'), 'usernames', 'nouveau'), { uid: 'nouveau', email: 'nouveau' + SYNTH }));
    });
  });

  describe('comptes, confidentialité et clés', () => {
    test('le pseudo (lisible par tous) ne peut jamais révéler une vraie adresse e-mail', async () => {
      const reel = as('reel', 'reel@exemple.fr');
      await assertFails(setDoc(doc(reel, 'usernames', 'reel'), { uid: 'reel', email: 'reel@exemple.fr' }));
      // témoin : un compte avec e-mail réserve son pseudo sans l'adresse
      await assertSucceeds(setDoc(doc(reel, 'usernames', 'reel'), { uid: 'reel' }));
    });
    test("adresse de pseudo : ni l'ancien domaine (il appartient à quelqu'un d'autre), ni celle d'un autre pseudo", async () => {
      await assertFails(setDoc(doc(as('vieux', 'vieux@users.classconnect.app'), 'usernames', 'vieux'), { uid: 'vieux', email: 'vieux@users.classconnect.app' }));
      await assertFails(setDoc(doc(as('nouveau'), 'usernames', 'autre'), { uid: 'nouveau', email: 'nouveau' + SYNTH }));
    });
    test('une couleur piégée (injection CSS) est refusée', async () => {
      await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), { color: 'url(https://evil.example/pixel)' }));
      await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), { color: '#12345' }));
      await assertSucceeds(updateDoc(doc(as('alice'), 'users', 'alice'), { color: '#12ab5f' }));
    });
    test("une nouvelle clé (mot de passe réinitialisé) repasse par la validation d'un délégué", async () => {
      const newKey = { public_key: 'Q'.repeat(88) };
      await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), newKey));
      await assertFails(updateDoc(doc(as('prof'), 'users', 'prof'), newKey));
      await assertSucceeds(updateDoc(doc(as('alice'), 'users', 'alice'), { ...newKey, status: 'pending' }));
      // le délégué garde son accès (personne d'autre ne pourrait le valider)
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'dele'), newKey));
    });
    test('en attente de revalidation, plus aucune lecture de la classe', async () => {
      await updateDoc(doc(as('alice'), 'users', 'alice'), { public_key: 'Q'.repeat(88), status: 'pending' });
      await assertFails(getDocs(collection(as('alice'), 'classes', C1, 'messages')));
      await assertFails(getDocs(collection(as('alice'), 'classes', C1, 'shares')));
    });
    test("le code professeurs n'est lisible et modifiable que par les délégués", async () => {
      for (const u of ['alice', 'prof', 'depu', 'pend', 'eve']) await assertFails(getDoc(c(as(u), C1, 'secrets', 'codes')));
      await assertSucceeds(getDoc(c(as('dele'), C1, 'secrets', 'codes')));
      // un code élève ne peut pas être enregistré comme code professeurs
      await assertFails(setDoc(c(as('dele'), C1, 'secrets', 'codes'), { teacher_code: 'AAAA-AAAA' }));
      await assertFails(setDoc(c(as('alice'), C1, 'secrets', 'codes'), { teacher_code: 'UUUU-UUUU' }));
      await assertSucceeds(setDoc(c(as('dele'), C1, 'secrets', 'codes'), { teacher_code: 'UUUU-UUUU' }));
    });
    test('le code professeurs ne peut plus être remis dans le document de classe (lisible par tous)', async () => {
      await assertFails(updateDoc(c(as('dele'), C1), { teacher_code: 'UUUU-UUUU' }));
      await assertSucceeds(updateDoc(c(as('dele'), C1), { teacher_code: deleteField() }));
    });
  });

  describe('emploi du temps et annonces', () => {
    const slot = { day: 1, start_at: '08:00', end_at: '09:00', subject: 'Maths', teacher: '', room: 'B204', color: '#7c5cff' };
    const alert = (by, extra = {}) => ({ kind: 'absent', slot_id: 's1', date: '2030-01-15', epoch: 1, ...enc, by, created_at: serverTimestamp(), ...extra });

    test('annonces : tout le monde lit, seuls délégués / suppléants / profs publient', async () => {
      for (const u of ['alice', 'prof', 'dele']) await assertSucceeds(getDocs(collection(as(u), 'classes', C1, 'announcements')));
      await assertFails(getDocs(collection(as('pend'), 'classes', C1, 'announcements')));
      await assertFails(postMessage(as('alice'), 'alice', 'announcements'));
      await assertSucceeds(postMessage(as('dele'), 'dele', 'announcements'));
      await assertSucceeds(postMessage(as('prof'), 'prof', 'announcements'));
    });
    test('un élève peut seulement y signaler un changement de cours (alerte)', async () => {
      await assertSucceeds(postMessage(as('alice'), 'alice', 'announcements', { kind: 'alert' }));
      await assertFails(postMessage(as('bob'), 'bob', 'announcements', { kind: 'annonce' }));
      // le champ « kind » n'ouvre rien ailleurs
      await assertFails(postMessage(as('alice'), 'alice', 'staff_messages', { kind: 'alert' }));
    });
    test('alertes « prof absent » : chacun prévient, personne ne signe à la place d\'un autre', async () => {
      await assertSucceeds(counted('alice', 'alerts', 'n1', alert('alice')));
      await assertFails(counted('alice', 'alerts', 'n2', alert('bob')));
      await assertFails(counted('alice', 'alerts', 'n2', alert('alice', { kind: 'fete' })));
      await assertFails(counted('alice', 'alerts', 'n2', alert('alice', { date: 'demain' })));
      await assertFails(counted('eve', 'alerts', 'n3', alert('eve')));
      await assertFails(counted('pend', 'alerts', 'n4', alert('pend')));
    });
    test('une alerte ne peut être retirée que par son auteur ou l\'équipe (délégués, profs)', async () => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'alerts', 'a1'), { ...alert('alice'), created_at: Timestamp.now() }));
      await assertFails(deleteDoc(c(as('bob'), C1, 'alerts', 'a1')));
      await assertFails(updateDoc(c(as('alice'), C1, 'alerts', 'a1'), { kind: 'room' }));
      await assertSucceeds(deleteDoc(c(as('dele'), C1, 'alerts', 'a1')));
    });
    test('sondages : un vote par personne, seulement le sien, seulement sur un sondage', async () => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'messages', 'p1'), { user_id: 'dele', epoch: 1, ...enc, pinned: false, created_at: Timestamp.now(), kind: 'poll' }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'messages', 'p1'), { 'votes.alice': 1 }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'messages', 'p1'), { 'votes.alice': 0 }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'p1'), { 'votes.bob': 1 }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'p1'), { 'votes.alice': 42 }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'p1'), { 'votes.alice': 'oui' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'votes.alice': 1 }));   // pas un sondage
      await assertFails(updateDoc(c(as('prof'), C1, 'messages', 'p1'), { 'votes.prof': 1 }));    // canal élèves
    });
    test('modifier son message : seulement l\'auteur, dans les 15 minutes', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(c(ctx.firestore(), C1, 'messages', 'recent'), { user_id: 'alice', epoch: 1, ...enc, pinned: false, created_at: Timestamp.now() });
        await setDoc(c(ctx.firestore(), C1, 'messages', 'vieux'), { user_id: 'alice', epoch: 1, ...enc, pinned: false, created_at: Timestamp.fromMillis(Date.now() - 3600e3) });
      });
      const edit = { iv: 'J'.repeat(16), ciphertext: 'D'.repeat(40), edited_at: serverTimestamp() };
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'messages', 'recent'), edit));
      await assertFails(updateDoc(c(as('bob'), C1, 'messages', 'recent'), edit));
      await assertFails(updateDoc(c(as('dele'), C1, 'messages', 'recent'), edit));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'vieux'), edit));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'recent'), { ...edit, user_id: 'bob' }));
    });
    test('messages éphémères : 7 jours maximum, et conservés 30 jours comme preuve', async () => {
      await assertSucceeds(postMessage(as('alice'), 'alice', 'messages', { expire_at: Timestamp.fromMillis(Date.now() + 864e5) }));
      await assertFails(postMessage(as('bob'), 'bob', 'messages', { expire_at: Timestamp.fromMillis(Date.now() + 30 * 864e5) }));
      await assertFails(postMessage(as('depu'), 'depu', 'messages', { expire_at: Timestamp.fromMillis(Date.now() - 1000) }));
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'messages', 'eph'), { user_id: 'alice', epoch: 1, ...enc, pinned: false, created_at: Timestamp.now(), expire_at: Timestamp.fromMillis(Date.now() - 864e5) }));
      await assertFails(deleteDoc(c(as('dele'), C1, 'messages', 'eph')));
      // Once the 30 days are over, any member's device may erase it (not only a moderator's), but nobody outside the channel.
      await env.withSecurityRulesDisabled((ctx) => updateDoc(c(ctx.firestore(), C1, 'messages', 'eph'), { expire_at: Timestamp.fromMillis(Date.now() - 31 * 864e5) }));
      await assertFails(deleteDoc(c(as('prof'), C1, 'messages', 'eph')));
      await assertSucceeds(getDocs(query(collection(as('bob'), 'classes', C1, 'messages'), where('expire_at', '<', Timestamp.fromMillis(Date.now() - 30 * 864e5)))));
      await assertSucceeds(deleteDoc(c(as('bob'), C1, 'messages', 'eph')));
    });
    test('messages programmés : invisibles pour les autres, jamais au nom d\'un autre', async () => {
      const sched = (uid, extra = {}) => ({ user_id: uid, channel: 'messages', epoch: 1, ...enc, send_at: Timestamp.fromMillis(Date.now() + 3600e3), created_at: serverTimestamp(), ...extra });
      // the app writes the anti-spam document in the same batch (slow mode and mute apply to scheduled messages too)
      const db = as('alice');
      const b = writeBatch(db);
      b.set(c(db, C1, 'scheduled', 's1'), sched('alice'));
      b.set(c(db, C1, 'rate', 'alice'), { last: serverTimestamp() });
      await assertSucceeds(b.commit());
      await assertFails(setDoc(c(as('alice'), C1, 'scheduled', 's2'), sched('bob')));
      await assertFails(setDoc(c(as('alice'), C1, 'scheduled', 's3'), sched('alice', { channel: 'staff_messages' })));
      await assertFails(setDoc(c(as('alice'), C1, 'scheduled', 's4'), sched('alice', { channel: 'announcements' })));
      await assertFails(setDoc(c(as('alice'), C1, 'scheduled', 's5'), sched('alice', { send_at: Timestamp.fromMillis(Date.now() + 60 * 864e5) })));
      await assertFails(getDoc(c(as('bob'), C1, 'scheduled', 's1')));
      await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'scheduled')));
      await assertSucceeds(getDocs(query(collection(as('alice'), 'classes', C1, 'scheduled'), where('user_id', '==', 'alice'))));
      await assertFails(deleteDoc(c(as('bob'), C1, 'scheduled', 's1')));
    });
    test('stickers : ajoutés par les membres, supprimés par leur auteur ou l\'équipe', async () => {
      const st = { by: 'alice', epoch: 1, ...enc, created_at: serverTimestamp() };
      await assertSucceeds(counted('alice', 'stickers', 'st1', st));
      await assertFails(counted('bob', 'stickers', 'st2', st));
      await assertFails(counted('eve', 'stickers', 'st3', { ...st, by: 'eve' }));
      await assertFails(deleteDoc(c(as('bob'), C1, 'stickers', 'st1')));
      await assertSucceeds(deleteDoc(c(as('dele'), C1, 'stickers', 'st1')));
    });
    test('réactions : seulement les emojis de la liste (rien de lisible en clair)', async () => {
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'reactions.alice': '🫡' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), { 'reactions.alice': 'message secret' }));
    });
    describe('XP et badges (anti-triche, design/specs/xp-audit-verifie.md)', () => {
      // Jour du serveur (UTC) compté depuis le 1er janvier 2020, comme dayIndex() de l'appli (la règle accepte ±1 jour).
      const DAY = Math.floor(Date.now() / 864e5) - 18262;
      const WEEK = Math.floor((DAY + 2) / 7);
      const base = (extra = {}) => ({ xp: 0, streak: 0, best_streak: 0, last_day: 0, week: WEEK, w: {}, total: {}, today: {}, badges: [], xp_day: DAY, day_xp: 0, ...extra });
      const ref = (db, uid = 'alice') => c(db, C1, 'stats', uid);
      /** Document déjà en base, écrit il y a 10 s (la règle veut 3 s entre deux écritures). */
      const seed = (extra = {}, uid = 'alice') => env.withSecurityRulesDisabled((ctx) =>
        setDoc(ref(ctx.firestore(), uid), { ...base(extra), updated_at: Timestamp.fromMillis(Date.now() - 10000) }));
      /** Écriture complète, comme la transaction de stats.js. */
      const write = (data, uid = 'alice', who = uid) => setDoc(ref(as(who), uid), { ...data, updated_at: serverTimestamp() });

      test('chacun crée seulement ses propres compteurs, et petits au départ', async () => {
        const st = base({ xp: 6, streak: 1, best_streak: 1, last_day: DAY, day_xp: 6 });
        await assertFails(write(st, 'bob', 'alice'));
        await assertFails(write({ ...st, xp: -5, day_xp: -5 }));
        await assertFails(write({ ...st, admin: true }));
        await assertFails(write({ ...st, xp: 5000, day_xp: 5000 }));                       // création énorme
        await assertFails(write({ ...st, streak: 30, best_streak: 30 }));                   // série inventée
        await assertFails(write({ ...st, total: { messages: 1000 }, today: { messages: 1000 }, badges: ['first', 'chatty', 'legend'] }));
        await assertFails(write({ ...st, badges: ['xp10000'] }));                            // badge non mérité
        await assertFails(write({ ...st, last_day: DAY + 3 }));                              // date dans le futur
        await assertFails(write(st, 'pend'));                                                // pas encore validé
        await assertSucceeds(write(st));
        await assertFails(getDoc(ref(as('eve'))));
        await assertSucceeds(getDoc(ref(as('bob'))));
      });
      test('l\'XP ne fait que monter : +300 au plus par écriture', async () => {
        const cur = base({ xp: 500, streak: 2, best_streak: 2, last_day: DAY, day_xp: 100 });
        await seed(cur);
        await assertFails(write({ ...cur, xp: 801, day_xp: 401 }));                          // +301
        await assertFails(write({ ...cur, xp: 400, day_xp: 0 }));                            // l'XP baisse
        await assertFails(write({ ...cur, xp: 600, day_xp: 100 }));                          // compteur du jour pas mis à jour
        await assertFails(write({ ...cur, xp: 600, xp_day: DAY - 5, day_xp: 100 }));         // revenir à un jour passé pour un nouveau quota
        await assertSucceeds(write({ ...cur, xp: 800, day_xp: 400 }));                       // +300
      });
      test('pas plus de 1 000 XP par jour', async () => {
        const cur = base({ xp: 2000, streak: 2, best_streak: 2, last_day: DAY, day_xp: 900 });
        await seed(cur);
        await assertFails(write({ ...cur, xp: 2101, day_xp: 1001 }));
        await assertFails(write({ ...cur, xp: 2101, xp_day: DAY + 3, day_xp: 101 }));       // un « nouveau jour » dans le futur
        await assertSucceeds(write({ ...cur, xp: 2100, day_xp: 1000 }));
      });
      test('au moins 3 s entre deux écritures', async () => {
        const cur = base({ xp: 100, streak: 1, best_streak: 1, last_day: DAY, day_xp: 10 });
        await seed(cur);
        await assertSucceeds(write({ ...cur, xp: 102, day_xp: 12, total: { messages: 1 }, today: { messages: 1 } }));
        await assertFails(write({ ...cur, xp: 104, day_xp: 14, total: { messages: 2 }, today: { messages: 2 } }));
      });
      test('la série suit la date du serveur : +1 seulement depuis la veille, jamais dans le futur', async () => {
        const cur = base({ xp: 100, streak: 4, best_streak: 6, last_day: DAY - 1, xp_day: DAY - 1, day_xp: 30 });
        await seed(cur);
        const visit = { xp: 110, xp_day: DAY, day_xp: 10 };
        await assertFails(write({ ...cur, ...visit, last_day: DAY + 2, streak: 5 }));       // jour dans le futur
        await assertFails(write({ ...cur, ...visit, last_day: DAY, streak: 6 }));           // série +2
        await assertFails(write({ ...cur, ...visit, last_day: DAY, streak: 5, best_streak: 7 }));   // record inventé
        await assertFails(write({ ...cur, ...visit, last_day: DAY - 2, streak: 1 }));       // retour en arrière
        await assertSucceeds(write({ ...cur, ...visit, last_day: DAY, streak: 5 }));
      });
      test('une date enregistrée dans le futur (horloge fausse) se répare, sans garder la série', async () => {
        const cur = base({ xp: 300, streak: 9, best_streak: 9, last_day: DAY + 5, xp_day: DAY + 5, day_xp: 200, week: WEEK + 2 });
        await seed(cur);
        await assertFails(write({ ...cur, xp: 302, day_xp: 202, total: { messages: 1 }, today: { messages: 1 } }));   // rester dans le futur
        await assertFails(write({ ...cur, xp: 306, last_day: DAY, streak: 10, xp_day: DAY, day_xp: 6, week: WEEK }));  // la série continue
        await assertSucceeds(write({ ...cur, xp: 306, last_day: DAY, streak: 1, xp_day: DAY, day_xp: 6, week: WEEK }));
      });
      test('chaque activité compte au plus 2 fois par jour (question du jour : une fois)', async () => {
        const cur = base({ xp: 100, streak: 1, best_streak: 1, last_day: DAY, day_xp: 20, total: { qotd: 3, messages: 41 }, today: { qotd: 1, messages: 1 } });
        await seed(cur);
        await assertFails(write({ ...cur, xp: 110, day_xp: 30, total: { qotd: 4, messages: 41 }, today: { qotd: 2, messages: 1 } }));   // 2e question du jour
        await assertFails(write({ ...cur, xp: 110, day_xp: 30, total: { qotd: 4, messages: 41 }, today: { qotd: 1, messages: 1 } }));   // compteur du jour faussé
        await assertFails(write({ ...cur, xp: 104, day_xp: 24, total: { qotd: 3, messages: 43 }, today: { qotd: 1, messages: 3 } }));   // 3 messages
        await assertFails(write({ ...cur, xp: 100, total: { qotd: 3, messages: 40 }, today: { qotd: 1, messages: 0 } }));                // un compteur qui baisse
        await assertSucceeds(write({ ...cur, xp: 102, day_xp: 22, total: { qotd: 3, messages: 42 }, today: { qotd: 1, messages: 2 } }));
      });
      test('au plus 2 sortes d\'activités et 1 nouveau badge par écriture (Firestore : 1 000 expressions par requête)', async () => {
        const cur = base({ xp: 100, streak: 1, best_streak: 1, last_day: DAY, day_xp: 10, total: { messages: 9, reactions: 19 }, badges: ['first'] });
        await seed(cur);
        await assertFails(write({ ...cur, xp: 108, day_xp: 18, total: { messages: 10, reactions: 20, voice: 1 }, today: { messages: 1, reactions: 1, voice: 1 } }));   // 3 sortes
        await assertFails(write({ ...cur, xp: 106, day_xp: 16, total: { messages: 9, reactions: 20, voice: 1 }, today: { reactions: 1, voice: 1 },
          badges: ['first', 'react', 'voice'] }));                                                                                                   // 2 badges d'un coup
        await assertSucceeds(write({ ...cur, xp: 106, day_xp: 16, total: { messages: 9, reactions: 20, voice: 1 }, today: { reactions: 1, voice: 1 },
          badges: ['first', 'react'] }));
      });
      test('l\'écriture légitime la plus lourde passe (nouveau jour et semaine, série, 2 activités, 1 badge)', async () => {
        const all = (v) => Object.fromEntries(['messages', 'voice', 'reactions', 'votes', 'qotd', 'compliments', 'quizzes', 'games', 'cards', 'pomodoros'].map((x) => [x, v]));
        const had = ['first', 'chatty', 'voice', 'react', 'voter', 'thinker', 'kind', 'reviser', 'gamer', 'memory', 'focus'];
        const cur = base({ xp: 900, streak: 6, best_streak: 6, last_day: DAY - 1, xp_day: DAY - 1, day_xp: 300, week: WEEK - 1, w: all(4), total: all(50), today: all(1), badges: had });
        await seed(cur);
        await assertSucceeds(write({ ...cur, xp: 982, streak: 7, best_streak: 7, last_day: DAY, xp_day: DAY, day_xp: 82, week: WEEK, w: { quizzes: 2, pomodoros: 2 },
          total: { ...all(50), quizzes: 52, pomodoros: 52 }, today: { quizzes: 2, pomodoros: 2 }, badges: [...had, 'streak7'] }));
      });
      test('un nouveau jour remet les plafonds à zéro', async () => {
        const cur = base({ xp: 100, streak: 1, best_streak: 1, last_day: DAY - 1, xp_day: DAY - 1, day_xp: 500, total: { qotd: 1 }, today: { qotd: 1 } });
        await seed(cur);
        const next = { ...cur, xp: 117, last_day: DAY, streak: 2, best_streak: 2, xp_day: DAY, day_xp: 17, total: { qotd: 2 } };
        await assertFails(write({ ...next, today: { qotd: 2 } }));   // le compteur d'hier continuerait
        await assertSucceeds(write({ ...next, today: { qotd: 1 } }));
      });
      test('un badge non mérité est refusé, un badge mérité accepté', async () => {
        const cur = base({ xp: 990, streak: 1, best_streak: 3, last_day: DAY, total: { messages: 29 }, badges: ['first'] });
        await seed(cur);
        const next = { ...cur, xp: 1000, day_xp: 10, total: { messages: 30 }, today: { messages: 1 } };
        await assertFails(write({ ...next, badges: ['first', 'streak7'] }));    // série de 3 jours seulement
        await assertFails(write({ ...next, badges: ['first', 'legend'] }));     // 200 messages
        await assertFails(write({ ...next, badges: ['first', 'triche'] }));
        await assertSucceeds(write({ ...next, badges: ['first', 'chatty'] }));  // 30 messages
      });
      test('la semaine des défis ne recule pas et ne part pas dans le futur', async () => {
        const cur = base({ xp: 100, streak: 1, best_streak: 1, last_day: DAY, day_xp: 10 });
        await seed(cur);
        const next = { ...cur, xp: 101, day_xp: 11, total: { reactions: 1 }, today: { reactions: 1 }, w: { reactions: 1 } };
        await assertFails(write({ ...next, week: WEEK - 1 }));   // revenir à la semaine d'avant pour regagner ses défis
        await assertFails(write({ ...next, week: WEEK + 2 }));
        await assertSucceeds(write(next));
      });
      test('pas de compteurs (donc de badges) sans l\'XP qu\'ils rapportent', async () => {
        const cur = base({ xp: 100, streak: 1, best_streak: 1, last_day: DAY, day_xp: 10, total: { messages: 5 }, today: { messages: 1 } });
        await seed(cur);
        await assertFails(write({ ...cur, total: { messages: 6 }, today: { messages: 2 } }));                        // +1 message, +0 XP
        await assertFails(write({ ...cur, xp: 101, day_xp: 11, total: { messages: 6 }, today: { messages: 2 } }));   // +1 message, +1 XP
        await assertSucceeds(write({ ...cur, xp: 102, day_xp: 12, total: { messages: 6 }, today: { messages: 2 } }));
      });
      test('un ancien document (sans xp_day ni today) passe au nouveau format à la première écriture', async () => {
        await env.withSecurityRulesDisabled((ctx) => setDoc(ref(ctx.firestore()), {
          xp: 120, streak: 3, best_streak: 3, last_day: DAY - 1, week: WEEK, w: { messages: 4 }, total: { messages: 30 }, badges: ['first'],
          updated_at: Timestamp.fromMillis(Date.now() - 10000),
        }));
        await assertSucceeds(write({ xp: 131, streak: 4, best_streak: 4, last_day: DAY, week: WEEK, w: { messages: 5 }, total: { messages: 31 },
          today: { messages: 1 }, badges: ['first'], xp_day: DAY, day_xp: 11 }));
      });
      test('les compteurs d\'un autre ne se modifient pas, même avec des valeurs correctes', async () => {
        const next = { xp: 132, streak: 4, best_streak: 4, last_day: DAY, week: WEEK, w: { messages: 5 }, total: { messages: 31 }, today: { messages: 1 }, badges: ['first'], xp_day: DAY, day_xp: 12 };
        await seed(base({ xp: 130, streak: 4, best_streak: 4, last_day: DAY, w: { messages: 4 }, total: { messages: 30 }, badges: ['first'], day_xp: 10 }));
        await assertFails(setDoc(ref(as('bob')), { ...base(next), updated_at: serverTimestamp() }));
        await assertSucceeds(setDoc(ref(as('alice')), { ...base(next), updated_at: serverTimestamp() }));   // témoin
      });
      test('effacer ses stats : seulement en quittant la classe ; l\'équipe peut remettre à zéro', async () => {
        await seed(base({ xp: 50, streak: 1, best_streak: 1, last_day: DAY, day_xp: 50 }));
        await seed(base({ xp: 50, streak: 1, best_streak: 1, last_day: DAY, day_xp: 50 }), 'bob');
        await assertFails(deleteDoc(ref(as('alice'))));          // pour recréer un document « neuf » et contourner les limites
        await assertFails(deleteDoc(ref(as('bob'))));            // ni celui d'un autre
        await assertSucceeds(deleteDoc(ref(as('dele'), 'bob'))); // remise à zéro par un délégué (tricheur)
        const alice = as('alice');
        const b = writeBatch(alice);
        b.update(doc(alice, 'users', 'alice'), { class_id: null, status: 'none', role: 'student', trusted: false, principal: false, muted_until: null, acting_until: null });
        b.delete(ref(alice));
        await assertSucceeds(b.commit());                         // en quittant la classe (même lot, comme members.js)
      });
    });
    describe('🐾 compagnon de la classe (public/js/pets.js)', () => {
      const H = 3600e3;
      const D = 24 * H;
      const ref = (db) => c(db, C1, 'pet', 'current');
      const ago = (ms) => Timestamp.fromMillis(Date.now() - ms);
      const seed = (data) => env.withSecurityRulesDisabled((ctx) => setDoc(ref(ctx.firestore()), data));
      /** The class pet as the app leaves it (species 12 = common: Bébé up to level 5, Junior from 6). */
      const living = (o = {}) => ({
        v: 1, phase: 'pet', gen: 1, egg_at: ago(30 * D), egg_by: 'bob', species: 12, born_at: ago(20 * D), care_at: ago(H), board_until: null,
        lvl: 4, aff: 50, best: 4, last: 'pet', by: 'bob', dex: [121], past: [], care: { bob: { n: 3, pet: ago(H) } },
        ev: { k: 'hatch', id: 1, by: 'bob', st: 1 }, seen: { bob: 1 }, updated_at: ago(H), ...o,
      });
      /** One care, written like careFor() in pets.js (my own entry: count n and the time of this action). */
      const careData = (who, kind, n, o = {}) => ({
        last: kind, by: who, [`care.${who}.n`]: n, [`care.${who}.${kind}`]: serverTimestamp(), care_at: serverTimestamp(), board_until: null,
        best: 4, dex: [121], updated_at: serverTimestamp(), ...o,
      });
      const care = (who, kind, n, o) => updateDoc(ref(as(who)), careData(who, kind, n, o));

      test('premier œuf : n\'importe quel membre, un seul compagnon, au bon format', async () => {
        const egg = { v: 1, phase: 'egg', gen: 1, egg_at: serverTimestamp(), egg_by: 'alice', last: 'lay', by: 'alice', dex: [], past: [], updated_at: serverTimestamp() };
        await assertFails(setDoc(c(as('alice'), C1, 'pet', 'autre'), egg));                     // un seul compagnon par classe
        await assertFails(setDoc(ref(as('alice')), { ...egg, by: 'bob', egg_by: 'bob' }));        // au nom d'un autre
        await assertFails(setDoc(ref(as('alice')), { ...egg, phase: 'pet', species: 99, lvl: 30 }));   // pas d'éclosion directe
        await assertFails(setDoc(ref(as('alice')), { ...egg, dex: [991] }));                       // Encyclopédie pré-remplie
        await assertFails(setDoc(ref(as('alice')), { ...egg, egg_at: Timestamp.fromMillis(Date.now() - 5000) }));   // graine choisie
        await assertFails(setDoc(ref(as('pend')), { ...egg, by: 'pend', egg_by: 'pend' }));       // pas encore membre
        await assertFails(setDoc(ref(as('eve')), { ...egg, by: 'eve', egg_by: 'eve' }));          // autre classe
        await assertSucceeds(setDoc(ref(as('alice')), egg));
        await assertFails(deleteDoc(ref(as('dele'))));                                            // jamais effacé (re-tirage)
      });

      test('éclosion : par n\'importe qui, l\'espèce vient de la milliseconde serveur de l\'œuf', async () => {
        const ms = Date.now() - 2 * H;
        await seed({ v: 1, phase: 'egg', gen: 1, egg_at: Timestamp.fromMillis(ms), egg_by: 'alice', last: 'lay', by: 'alice', dex: [], past: [], updated_at: Timestamp.fromMillis(ms) });
        const sp = speciesAt(ms);
        const other = sp === 99 ? 98 : 99;
        const hatch = (who, o = {}) => updateDoc(ref(as(who)), {
          last: 'hatch', by: who, phase: 'pet', species: sp, born_at: serverTimestamp(), care_at: serverTimestamp(), board_until: null,
          lvl: 3, aff: 0, best: 3, dex: [sp * 10 + 1], ev: { k: 'hatch', id: 1, by: who, st: 1 }, [`seen.${who}`]: 1, updated_at: serverTimestamp(), ...o,
        });
        await assertFails(hatch('bob', { species: other, dex: [other * 10 + 1] }));               // une espèce choisie
        await assertFails(hatch('bob', { lvl: 20, best: 20 }));                                    // éclore déjà grand
        await assertFails(hatch('bob', { dex: [sp * 10 + 1, other * 10 + 1] }));                   // un code en trop
        await assertFails(hatch('bob', { ev: { k: 'hatch', id: 1, by: 'alice', st: 1 } }));        // au nom d'un autre
        await assertFails(hatch('bob', { 'seen.alice': 1 }));                                      // le « vu » d'un autre
        await assertFails(hatch('pend'));
        await assertSucceeds(hatch('bob'));
        await assertFails(hatch('alice'));                                                         // déjà ouvert
      });

      test('soins : chacun son temps de recharge, niveau exact (ni plus, ni moins)', async () => {
        await seed(living({ care: { alice: { n: 2, feed: ago(2 * H) }, bob: { n: 3, feed: ago(5 * H) } } }));
        await assertFails(care('alice', 'feed', 3, { lvl: 4, aff: 60 }));                          // alice a nourri il y a 2 h (< 4 h)
        await assertFails(care('bob', 'feed', 4, { lvl: 4, aff: 61 }));                            // +11 au lieu de +10
        await assertFails(care('bob', 'feed', 4, { lvl: 4, aff: 59 }));                            // le faire baisser
        await assertFails(care('bob', 'feed', 4, { lvl: 1, aff: 0 }));
        await assertFails(care('bob', 'feed', 4, { lvl: 30, aff: 0, best: 30 }));                  // niveau 30 d'un coup
        await assertFails(care('bob', 'feed', 9, { lvl: 4, aff: 60 }));                            // compteur gonflé
        await assertFails(care('bob', 'pizza', 4, { lvl: 4, aff: 60 }));                           // action inconnue
        await assertFails(updateDoc(ref(as('bob')), { ...careData('bob', 'feed', 4, { lvl: 4, aff: 60 }), species: 99 }));
        await assertFails(updateDoc(ref(as('bob')), { ...careData('bob', 'feed', 4, { lvl: 4, aff: 60 }), 'care.bob.pet': serverTimestamp() }));   // deux soins en un
        await assertFails(updateDoc(ref(as('bob')), { ...careData('bob', 'feed', 4, { lvl: 4, aff: 60 }), 'care.alice.feed': ago(9 * H) }));   // la recharge d'un autre
        await assertFails(updateDoc(ref(as('bob')), { ...careData('bob', 'feed', 4, { lvl: 4, aff: 60 }), by: 'alice' }));
        await assertFails(care('pend', 'feed', 1, { lvl: 4, aff: 60 }));
        await assertSucceeds(care('bob', 'feed', 4, { lvl: 4, aff: 60 }));
        await assertFails(care('bob', 'feed', 5, { lvl: 4, aff: 70 }));                            // pas deux fois de suite
        await assertSucceeds(care('alice', 'pet', 3, { lvl: 4, aff: 63 }));                        // alice : sa propre recharge
      });

      test('évolution : un seul nouveau code d\'Encyclopédie, annoncée par celui qui l\'a fait évoluer', async () => {
        await seed(living({ lvl: 5, aff: 95, best: 5 }));
        const evo = { ev: { k: 'evo', id: 2, by: 'alice', st: 2 }, 'seen.alice': 2 };
        await assertFails(care('alice', 'feed', 1, { lvl: 6, aff: 5, best: 6, dex: [121, 122, 123], ...evo }));
        await assertFails(care('alice', 'feed', 1, { lvl: 6, aff: 5, best: 6, dex: [122], ...evo }));          // effacer un code
        await assertFails(care('alice', 'feed', 1, { lvl: 6, aff: 5, best: 5, dex: [121, 122], ...evo }));     // best faux
        await assertFails(care('alice', 'feed', 1, { lvl: 6, aff: 5, best: 6, dex: [121, 122], ...evo, ev: { k: 'evo', id: 2, by: 'bob', st: 2 } }));
        await assertFails(care('alice', 'feed', 1, { lvl: 6, aff: 5, best: 6, dex: [121, 122], ...evo, ev: { k: 'evo', id: 2, by: 'alice', st: 3 } }));
        await assertSucceeds(care('alice', 'feed', 1, { lvl: 6, aff: 5, best: 6, dex: [121, 122], ...evo }));
        await seed(living());
        await assertFails(care('alice', 'feed', 1, { lvl: 4, aff: 60, ev: { k: 'evo', id: 2, by: 'alice', st: 1 } }));   // fausse évolution
      });

      test('délaissé 5 jours : les niveaux perdus sont recomptés par le serveur', async () => {
        await seed(living({ lvl: 10, aff: 0, best: 10, care_at: ago(5 * D), dex: [121, 122] }));
        // 5 jours - 15 min = 72 h de grâce + 1 jour et des poussières -> 2 niveaux perdus -> 8 (+3 de caresse = 8 et 3 points)
        await assertFails(care('alice', 'pet', 1, { lvl: 10, aff: 3, best: 10, dex: [121, 122] }));
        await assertFails(care('alice', 'pet', 1, { lvl: 7, aff: 3, best: 10, dex: [121, 122] }));
        await assertSucceeds(care('alice', 'pet', 1, { lvl: 8, aff: 3, best: 10, dex: [121, 122] }));
      });

      test('niveau 0 : plus de soins, seulement un nouvel œuf (n\'importe quel membre, et pas avant)', async () => {
        const egg = (who, o = {}) => updateDoc(ref(as(who)), {
          last: 'lay', by: who, phase: 'egg', gen: 2, egg_at: serverTimestamp(), egg_by: who, past: [{ s: 12, b: 4, g: 1 }], updated_at: serverTimestamp(), ...o,
        });
        await seed(living());                                                                      // vivant : pas de nouvel œuf
        await assertFails(egg('bob'));
        await seed(living({ care_at: ago(12 * D) }));                                              // 4 niveaux - 9 jours : envolé
        await assertFails(care('alice', 'pet', 1, { lvl: 1, aff: 0 }));
        await assertFails(egg('bob', { gen: 5 }));
        await assertFails(egg('bob', { past: [{ s: 99, b: 30, g: 1 }] }));                         // faux souvenir
        await assertFails(egg('bob', { egg_by: 'alice' }));
        await assertSucceeds(egg('bob'));
      });

      test('pension : délégués seulement, 62 jours au plus, rien ne bouge pendant, un soin y met fin', async () => {
        await seed(living());
        const board = (who, days, o = {}) => updateDoc(ref(as(who)), {
          last: 'board', by: who, care_at: serverTimestamp(), board_until: Timestamp.fromMillis(Date.now() + days * D), lvl: 4, aff: 50, updated_at: serverTimestamp(), ...o,
        });
        await assertFails(board('alice', 7));                                                      // un élève
        await assertFails(board('prof', 7));                                                       // un prof non plus
        await assertFails(board('dele', 70));
        await assertFails(board('dele', 7, { lvl: 6 }));                                           // pas de gain en pension
        await assertSucceeds(board('dele', 14));
        await seed(living({ care_at: ago(40 * D), board_until: ago(H) }));                         // revenu de pension il y a 1 h
        await assertSucceeds(care('alice', 'pet', 1, { lvl: 4, aff: 53 }));                        // aucun niveau perdu
      });

      test('« déjà vu » : chacun écrit seulement le sien, jamais au-delà du dernier événement', async () => {
        await seed(living({ ev: { k: 'evo', id: 3, by: 'bob', st: 2 }, seen: { bob: 3 } }));
        await assertFails(updateDoc(ref(as('alice')), { 'seen.bob': 0 }));
        await assertFails(updateDoc(ref(as('alice')), { 'seen.alice': 4 }));
        await assertFails(updateDoc(ref(as('alice')), { 'seen.alice': 'oui' }));
        await assertFails(updateDoc(ref(as('pend')), { 'seen.pend': 3 }));
        await assertSucceeds(updateDoc(ref(as('alice')), { 'seen.alice': 3 }));
      });

      test('souvenirs : les anciens compagnons restent tels quels (12 au plus, le plus ancien s\'en va)', async () => {
        const egg = (gen, past) => updateDoc(ref(as('bob')), {
          last: 'lay', by: 'bob', phase: 'egg', gen, egg_at: serverTimestamp(), egg_by: 'bob', past, updated_at: serverTimestamp(),
        });
        const old = [{ s: 3, b: 7, g: 1 }, { s: 60, b: 12, g: 2 }];
        await seed(living({ gen: 3, past: old, care_at: ago(12 * D) }));
        await assertFails(egg(4, [{ s: 99, b: 30, g: 1 }, old[1], { s: 12, b: 4, g: 3 }]));       // réécrire un souvenir
        await assertFails(egg(4, [old[1], old[0], { s: 12, b: 4, g: 3 }]));                         // les mélanger
        await assertSucceeds(egg(4, [...old, { s: 12, b: 4, g: 3 }]));
        const twelve = Array.from({ length: 12 }, (_, i) => ({ s: i, b: 5, g: i + 1 }));
        await seed(living({ gen: 13, past: twelve, care_at: ago(12 * D) }));
        await assertFails(egg(14, [...twelve.slice(0, 11), { s: 12, b: 4, g: 13 }]));              // effacer le plus récent
        await assertSucceeds(egg(14, [...twelve.slice(1), { s: 12, b: 4, g: 13 }]));
      });

      test('quitter la classe : ses propres entrées s\'effacent (même lot), jamais en restant', async () => {
        await seed(living({ care: { alice: { n: 2, feed: ago(2 * H) }, bob: { n: 3, pet: ago(H) } }, seen: { alice: 1, bob: 1 } }));
        const forget = { 'care.alice': deleteField(), 'seen.alice': deleteField() };
        const leave = (patch) => {
          const alice = as('alice');
          const b = writeBatch(alice);
          b.update(doc(alice, 'users', 'alice'), { class_id: null, status: 'none', role: 'student', trusted: false, principal: false, muted_until: null, acting_until: null });
          b.update(ref(alice), patch);
          return b.commit();
        };
        await assertFails(updateDoc(ref(as('alice')), forget));                                    // en restant : ses recharges remises à zéro
        await assertFails(updateDoc(ref(as('alice')), { 'care.alice': deleteField() }));
        await assertFails(leave({ ...forget, 'care.bob': deleteField() }));                        // celles d'un autre
        await assertFails(leave({ ...forget, lvl: 30 }));
        await assertSucceeds(leave(forget));                                                       // comme leave() dans members.js
      });

      test('lecture : la classe oui, une autre classe non', async () => {
        await seed(living());
        await assertSucceeds(getDoc(ref(as('bob'))));
        await assertFails(getDoc(ref(as('eve'))));
        await assertFails(getDoc(ref(as('pend'))));
      });
    });
    test('compliments & playlist : signés par leur auteur, cœurs seulement pour soi', async () => {
      const post = { kind: 'compliment', by: 'alice', to: 'bob', epoch: 1, ...enc, created_at: serverTimestamp() };
      await assertSucceeds(counted('alice', 'board', 'b1', post));
      await assertFails(counted('alice', 'board', 'b2', { ...post, by: 'bob' }));
      await assertFails(counted('alice', 'board', 'b3', { ...post, kind: 'pub' }));
      await assertSucceeds(updateDoc(c(as('dele'), C1, 'board', 'b1'), { 'likes.dele': true }));
      await assertFails(updateDoc(c(as('dele'), C1, 'board', 'b1'), { 'likes.alice': true }));
      await assertFails(deleteDoc(c(as('pend'), C1, 'board', 'b1')));
      await assertSucceeds(deleteDoc(c(as('bob'), C1, 'board', 'b1')));   // la personne visée peut effacer
    });
    test('capsule temporelle : scellée jusqu\'à sa date, même pour les délégués', async () => {
      const at = Timestamp.fromMillis(Date.now() + 30 * 864e5);
      const alice = as('alice');
      const b = writeBatch(alice);
      b.set(c(alice, C1, 'capsules', 'k1'), { by: 'alice', open_at: at, epoch: 1, ...enc, created_at: serverTimestamp() });
      b.set(c(alice, C1, 'capsule_dates', 'k1'), { by: 'alice', open_at: at });
      await assertSucceeds(b.commit());
      await assertSucceeds(getDoc(c(as('alice'), C1, 'capsules', 'k1')));
      await assertFails(getDoc(c(as('dele'), C1, 'capsules', 'k1')));
      await assertSucceeds(getDoc(c(as('dele'), C1, 'capsule_dates', 'k1')));
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'capsules', 'k2'), { by: 'alice', open_at: Timestamp.fromMillis(Date.now() - 1000), epoch: 1, ...enc }));
      await assertSucceeds(getDoc(c(as('bob'), C1, 'capsules', 'k2')));
    });
    test('carte d\'anniversaire : cachée à la personne fêtée, chacun signe seulement pour soi', async () => {
      const at = new Date(Date.now() + 10 * 864e5);
      const id = `bob_${at.getUTCFullYear()}`;
      await assertSucceeds(setDoc(c(as('alice'), C1, 'cards', id), { target: 'bob', open_at: Timestamp.fromDate(at), epoch: 1, signatures: {} }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'cards', id), { 'signatures.alice': { iv: 'I'.repeat(16), ciphertext: 'C'.repeat(40) } }));
      await assertFails(updateDoc(c(as('alice'), C1, 'cards', id), { 'signatures.dele': { iv: 'I'.repeat(16), ciphertext: 'C'.repeat(40) } }));
      await assertFails(getDoc(c(as('bob'), C1, 'cards', id)));
      await assertFails(setDoc(c(as('bob'), C1, 'cards', `bob_${at.getUTCFullYear() + 1}`), { target: 'bob', open_at: Timestamp.fromDate(at), epoch: 1, signatures: {} }));
    });
    test('album de fin d\'année : un vote pour un autre membre de la classe', async () => {
      await assertSucceeds(setDoc(c(as('dele'), C1, 'awards', 'aw'), { title: 'Le plus drôle', open: true, votes: {}, created_at: serverTimestamp() }));
      await assertFails(setDoc(c(as('alice'), C1, 'awards', 'aw2'), { title: 'Triche', open: true, votes: {}, created_at: serverTimestamp() }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'awards', 'aw'), { 'votes.alice': 'bob' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'awards', 'aw'), { 'votes.alice': 'alice' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'awards', 'aw'), { 'votes.bob': 'alice' }));
      await assertFails(updateDoc(c(as('alice'), C1, 'awards', 'aw'), { 'votes.alice': 'eve' }));
    });
    test('mini-jeux : seuls les deux joueurs jouent, chacun à son tour', async () => {
      const g = { kind: 'ttt', players: ['alice', 'bob'], turn: 'alice', board: '.........', winner: '', commits: {}, reveals: {}, created_at: serverTimestamp(), updated_at: serverTimestamp() };
      await assertSucceeds(setDoc(c(as('alice'), C1, 'games', 'g1'), g));
      await assertFails(setDoc(c(as('alice'), C1, 'games', 'g2'), { ...g, players: ['bob', 'alice'] }));
      await assertFails(updateDoc(c(as('bob'), C1, 'games', 'g1'), { board: 'X........', turn: 'alice', updated_at: serverTimestamp() }));
      await assertFails(updateDoc(c(as('dele'), C1, 'games', 'g1'), { board: 'X........', turn: 'bob', updated_at: serverTimestamp() }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'games', 'g1'), { board: 'X........', turn: 'bob', winner: '', updated_at: serverTimestamp() }));
      await assertFails(updateDoc(c(as('bob'), C1, 'games', 'g1'), { winner: 'bob', updated_at: serverTimestamp() }));   // on n'abandonne qu'au profit de l'autre
    });
    test('quiz en direct : réponse chronométrée, une seule par question, au nom de soi', async () => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'quizzes', 'q1'), { host: 'dele', title: 'Quiz', epoch: 1, ...enc, count: 3, phase: 'question', index: 0, started_at: Timestamp.now(), answer: null }));
      const ans = (uid, extra = {}) => ({ uid, index: 0, choice: 1, at: serverTimestamp(), ...extra });
      await assertSucceeds(setDoc(c(as('alice'), C1, 'quizzes', 'q1', 'answers', 'alice_0'), ans('alice')));
      await assertFails(setDoc(c(as('alice'), C1, 'quizzes', 'q1', 'answers', 'alice_0'), ans('alice', { choice: 2 })));
      await assertFails(setDoc(c(as('alice'), C1, 'quizzes', 'q1', 'answers', 'bob_0'), ans('bob')));
      await assertFails(setDoc(c(as('bob'), C1, 'quizzes', 'q1', 'answers', 'bob_1'), ans('bob', { index: 1 })));
      await assertFails(updateDoc(c(as('alice'), C1, 'quizzes', 'q1'), { phase: 'end' }));
    });
    test('boîte à idées et questions aux profs : anonymes, limitées par l\'anti-spam', async () => {
      const anon = (db, name, id) => { const b = writeBatch(db); b.set(c(db, C1, name, id), { epoch: 1, ...enc, created_at: serverTimestamp() }); b.set(c(db, C1, 'rate', 'alice'), { last: serverTimestamp() }); return b.commit(); };
      await assertSucceeds(anon(as('alice'), 'ideas', 'i1'));
      await assertFails(setDoc(c(as('bob'), C1, 'ideas', 'i2'), { epoch: 1, ...enc, created_at: serverTimestamp() }));   // sans anti-spam
      await assertFails(setDoc(c(as('bob'), C1, 'ideas', 'i3'), { epoch: 1, ...enc, created_at: serverTimestamp(), by: 'bob' }));
      await assertFails(getDoc(c(as('bob'), C1, 'ideas', 'i1')));
      await assertSucceeds(getDoc(c(as('dele'), C1, 'ideas', 'i1')));
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'questions', 'qq'), { epoch: 1, ...enc, created_at: Timestamp.now() }));
      const reply = { answer_epoch: 1, answer_iv: 'I'.repeat(16), answer_ct: 'C'.repeat(40), answered_by: 'prof' };
      await assertFails(updateDoc(c(as('alice'), C1, 'questions', 'qq'), { ...reply, answered_by: 'alice' }));
      await assertSucceeds(updateDoc(c(as('prof'), C1, 'questions', 'qq'), reply));
    });
    test('questionnaires : réponses lues seulement par l\'auteur et les délégués', async () => {
      await assertSucceeds(setDoc(c(as('prof'), C1, 'surveys', 'sv'), { by: 'prof', anonymous: false, open: true, epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(setDoc(c(as('alice'), C1, 'surveys', 'sv2'), { by: 'alice', anonymous: false, open: true, epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertSucceeds(setDoc(c(as('alice'), C1, 'surveys', 'sv', 'answers', 'alice'), { epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(setDoc(c(as('alice'), C1, 'surveys', 'sv', 'answers', 'bob'), { epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(getDoc(c(as('bob'), C1, 'surveys', 'sv', 'answers', 'alice')));
      await assertSucceeds(getDoc(c(as('prof'), C1, 'surveys', 'sv', 'answers', 'alice')));
    });
    test('organisation : chacun coche seulement ce qu\'il apporte, seul l\'organisateur coche qui a payé', async () => {
      await assertSucceeds(counted('alice', 'org', 'l1', { kind: 'list', by: 'alice', claims: {}, epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertSucceeds(updateDoc(c(as('bob'), C1, 'org', 'l1'), { 'claims.bob': [0, 2] }));
      await assertFails(updateDoc(c(as('bob'), C1, 'org', 'l1'), { 'claims.alice': [1] }));
      await assertSucceeds(counted('alice', 'org', 'k1', { kind: 'kitty', by: 'alice', paid: {}, epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(updateDoc(c(as('bob'), C1, 'org', 'k1'), { 'paid.bob': true }));
      await assertSucceeds(updateDoc(c(as('alice'), C1, 'org', 'k1'), { 'paid.bob': true }));
      await assertFails(counted('alice', 'org', 'm1', { kind: 'minutes', by: 'alice', epoch: 1, ...enc, created_at: serverTimestamp() }));
    });
    test('carnet de notes : lisible seulement par son propriétaire', async () => {
      await assertSucceeds(setDoc(doc(as('alice'), 'private_data', 'alice'), { ...enc, updated_at: serverTimestamp() }));
      await assertFails(getDoc(doc(as('dele'), 'private_data', 'alice')));
      await assertFails(setDoc(doc(as('bob'), 'private_data', 'alice'), { ...enc, updated_at: serverTimestamp() }));
    });
    test('flashcards partagées : signées par leur auteur', async () => {
      await assertSucceeds(counted('alice', 'decks', 'd1', { by: 'alice', count: 20, epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(counted('alice', 'decks', 'd2', { by: 'bob', count: 20, epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(deleteDoc(c(as('bob'), C1, 'decks', 'd1')));
    });
    test('« on révise ensemble » : chacun rejoint pour soi, une session en cours ne peut pas être volée', async () => {
      const room = (uid) => ({ by: uid, focus: 25, pause: 5, rounds: 4, start: Date.now(), people: { [uid]: true }, updated_at: serverTimestamp() });
      await assertSucceeds(setDoc(c(as('alice'), C1, 'study_room', 'current'), room('alice')));
      await assertSucceeds(updateDoc(c(as('bob'), C1, 'study_room', 'current'), { 'people.bob': true, updated_at: serverTimestamp() }));
      await assertFails(updateDoc(c(as('bob'), C1, 'study_room', 'current'), { 'people.alice': deleteField(), updated_at: serverTimestamp() }));
      await assertFails(setDoc(c(as('bob'), C1, 'study_room', 'current'), room('bob')));
      await assertFails(setDoc(c(as('bob'), C1, 'study_room', 'autre'), room('bob')));
    });
    test('sourdine : un élève réduit au silence ne peut plus écrire (7 jours max, jamais un prof)', async () => {
      await assertFails(updateDoc(doc(as('alice'), 'users', 'bob'), { muted_until: Timestamp.fromMillis(Date.now() + 3600e3) }));
      await assertFails(updateDoc(doc(as('dele'), 'users', 'bob'), { muted_until: Timestamp.fromMillis(Date.now() + 30 * 864e5) }));
      await assertFails(updateDoc(doc(as('dele'), 'users', 'prof'), { muted_until: Timestamp.fromMillis(Date.now() + 3600e3) }));
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'bob'), { muted_until: Timestamp.fromMillis(Date.now() + 3600e3) }));
      await assertFails(postMessage(as('bob'), 'bob'));
      await assertFails(updateDoc(doc(as('bob'), 'users', 'bob'), { muted_until: null }));
      await assertSucceeds(postMessage(as('alice'), 'alice'));
    });
    test('un élève envoie plusieurs messages de suite (au rythme normal)', async () => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'rate', 'alice'), { last: Timestamp.fromMillis(Date.now() - 5000) }));
      await assertSucceeds(postMessage(as('alice'), 'alice'));
      await assertSucceeds(postMessage(as('prof'), 'prof', 'mixed_messages'));
      await assertFails(postMessage(as('alice'), 'alice'));   // moins d'une seconde après
    });
    test('mode lent : les élèves attendent entre deux messages, pas l\'équipe', async () => {
      await assertFails(updateDoc(c(as('alice'), C1), { slow: 30 }));
      await assertSucceeds(updateDoc(c(as('prof'), C1), { slow: 30 }));
      await env.withSecurityRulesDisabled(async (ctx) => {
        for (const u of ['alice', 'dele']) await setDoc(c(ctx.firestore(), C1, 'rate', u), { last: Timestamp.fromMillis(Date.now() - 5000) });
      });
      await assertFails(postMessage(as('alice'), 'alice'));
      await assertSucceeds(postMessage(as('dele'), 'dele'));
    });
    test('passation : un suppléant a les pouvoirs du délégué seulement pendant la période donnée', async () => {
      await assertFails(updateDoc(doc(as('depu'), 'users', 'pend'), { status: 'active' }));
      await assertFails(updateDoc(doc(as('alice'), 'users', 'depu'), { acting_until: Timestamp.fromMillis(Date.now() + 864e5) }));
      await assertFails(updateDoc(doc(as('dele'), 'users', 'bob'), { acting_until: Timestamp.fromMillis(Date.now() + 864e5) }));
      await assertSucceeds(updateDoc(doc(as('dele'), 'users', 'depu'), { acting_until: Timestamp.fromMillis(Date.now() + 864e5) }));
      await assertSucceeds(updateDoc(doc(as('depu'), 'users', 'pend'), { status: 'active' }));
      await assertFails(updateDoc(doc(as('depu'), 'users', 'depu'), { acting_until: Timestamp.fromMillis(Date.now() + 20 * 864e5) }));
    });
    test('journal de modération : écrit par l\'équipe à son nom, lu par délégués et profs', async () => {
      const log = (by) => ({ action: 'mute', target: 'bob', channel: '', detail: '1 h', by, at: serverTimestamp() });
      await assertSucceeds(setDoc(c(as('dele'), C1, 'modlog', 'l1'), log('dele')));
      await assertFails(setDoc(c(as('dele'), C1, 'modlog', 'l2'), log('prof')));
      await assertFails(setDoc(c(as('alice'), C1, 'modlog', 'l3'), log('alice')));
      await assertFails(getDoc(c(as('alice'), C1, 'modlog', 'l1')));
      await assertFails(updateDoc(c(as('dele'), C1, 'modlog', 'l1'), { detail: 'rien' }));
      await assertSucceeds(getDoc(c(as('prof'), C1, 'modlog', 'l1')));
    });
    test('mots interdits et message d\'accueil : réglés par les délégués / profs', async () => {
      const set = (by) => ({ epoch: 1, ...enc, updated_by: by, updated_at: serverTimestamp() });
      await assertSucceeds(setDoc(c(as('dele'), C1, 'settings', 'filter'), set('dele')));
      await assertFails(setDoc(c(as('alice'), C1, 'settings', 'filter'), set('alice')));
      await assertFails(setDoc(c(as('dele'), C1, 'settings', 'autre'), set('dele')));
      await assertSucceeds(getDoc(c(as('alice'), C1, 'settings', 'filter')));
    });
    test('rappels : privés', async () => {
      await assertSucceeds(setDoc(c(as('alice'), C1, 'reminders', 'r1'), { user_id: 'alice', at: Timestamp.fromMillis(Date.now() + 3600e3), epoch: 1, ...enc, created_at: serverTimestamp() }));
      await assertFails(getDoc(c(as('dele'), C1, 'reminders', 'r1')));
      await assertFails(setDoc(c(as('alice'), C1, 'reminders', 'r2'), { user_id: 'bob', at: Timestamp.fromMillis(Date.now() + 3600e3), epoch: 1, ...enc, created_at: serverTimestamp() }));
    });
    test('semaines A / B : cours marqués A ou B, et seul un délégué fixe la semaine A', async () => {
      await assertSucceeds(setDoc(c(as('dele'), C1, 'slots', 'sa'), { ...slot, week: 'A' }));
      await assertFails(setDoc(c(as('dele'), C1, 'slots', 'sc'), { ...slot, week: 'C' }));
      await assertFails(setDoc(c(as('alice'), C1, 'slots', 'sb'), { ...slot, week: 'B' }));
      await assertSucceeds(updateDoc(c(as('dele'), C1), { week_a: '2030-01-14' }));
      await assertFails(updateDoc(c(as('dele'), C1), { week_a: 'lundi' }));
      await assertFails(updateDoc(c(as('alice'), C1), { week_a: '2030-01-14' }));
    });
  });
});

// =====================================================================================================
describe('Vague 9 — appareils et notifications', () => {
  const dev = (uid, extra = {}) => ({ uid, name: 'Chrome · Windows', created_at: serverTimestamp(), last_seen: serverTimestamp(), revoked: false, ...extra });
  const ID = 'abcdefghijklmnop1234';
  test('appareils : chacun ne voit et ne gère que les siens', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'devices', `alice_${ID}`), dev('alice')));
    await assertFails(setDoc(doc(as('bob'), 'devices', `alice_${ID}X`), dev('bob')));
    await assertFails(setDoc(doc(as('bob'), 'devices', `bob_${ID}`), dev('alice')));
    await assertFails(setDoc(doc(as('bob'), 'devices', `bob_${ID}`), dev('bob', { revoked: true })));
    await assertSucceeds(getDoc(doc(as('alice'), 'devices', `alice_${ID}`)));
    await assertSucceeds(getDoc(doc(as('alice'), 'devices', `alice_${ID}zz`)));
    await assertFails(getDoc(doc(as('bob'), 'devices', `alice_${ID}`)));
    await assertSucceeds(getDocs(query(collection(as('alice'), 'devices'), where('uid', '==', 'alice'))));
    await assertFails(getDocs(collection(as('bob'), 'devices')));
    await assertFails(updateDoc(doc(as('bob'), 'devices', `alice_${ID}`), { revoked: true }));
    await assertFails(deleteDoc(doc(as('bob'), 'devices', `alice_${ID}`)));
  });
  test('déconnexion à distance : définitive, et plus de « je suis encore là » ensuite', async () => {
    const ref = doc(as('alice'), 'devices', `alice_${ID}`);
    await assertSucceeds(setDoc(ref, dev('alice')));
    await assertSucceeds(updateDoc(ref, { last_seen: serverTimestamp() }));
    await assertFails(updateDoc(ref, { uid: 'bob' }));
    await assertSucceeds(updateDoc(ref, { revoked: true }));
    await assertFails(updateDoc(ref, { revoked: false }));
    await assertFails(updateDoc(ref, { last_seen: serverTimestamp() }));
    await assertSucceeds(deleteDoc(ref));
  });
  test('heures calmes et résumé du matin : format vérifié', async () => {
    const tok = (extra) => ({ uid: 'alice', token: 'T'.repeat(40), updated_at: serverTimestamp(), ...extra });
    const ref = doc(as('alice'), 'push_tokens', 'tok2');
    await assertSucceeds(setDoc(ref, tok({ quiet: { from: 1320, to: 420 }, digest: true, tz: 'Europe/Paris' })));
    await assertSucceeds(setDoc(ref, tok({ quiet: null, digest: false, tz: 'Europe/Paris' })));
    await assertFails(setDoc(ref, tok({ quiet: { from: 1320, to: 2000 } })));
    await assertFails(setDoc(ref, tok({ quiet: { from: 60, to: 60 } })));
    await assertFails(setDoc(ref, tok({ quiet: { from: 60, to: 120, extra: 1 } })));
    await assertFails(setDoc(ref, tok({ digest: 'oui' })));
    await assertFails(setDoc(ref, tok({ tz: '' })));
  });
});

describe('Messages privés — parcours complet d\'un élève', () => {
  test('un élève ouvre sa conversation, écrit, puis le délégué répond', async () => {
    const db = as('bob');
    const k = { from_public_key: PK, to_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(60) };
    await deleteDoc(c(env.unauthenticatedContext().firestore(), C1, 'threads', 'bob')).catch(() => {});
    await env.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), 'classes', C1, 'threads', 'bob')); });
    await assertSucceeds(getDoc(c(db, C1, 'threads', 'bob')));
    await assertSucceeds(setDoc(c(db, C1, 'threads', 'bob'), { student_id: 'bob', include_principal: false, keys: { bob: k, dele: k }, last_at: serverTimestamp(), last_by: 'bob', updated_at: serverTimestamp() }));
    await assertSucceeds(getDoc(c(db, C1, 'threads', 'bob')));
    await assertSucceeds(getDocs(query(collection(db, 'classes', C1, 'threads', 'bob', 'dm'), orderBy('created_at'))));
    await assertSucceeds(addDoc(collection(db, 'classes', C1, 'threads', 'bob', 'dm'), { user_id: 'bob', ...enc, created_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(db, C1, 'threads', 'bob'), { last_at: serverTimestamp(), last_by: 'bob', updated_at: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(as('dele'), 'classes', C1, 'threads', 'bob', 'dm'), { user_id: 'dele', ...enc, created_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('dele'), C1, 'threads', 'bob'), { last_at: serverTimestamp(), last_by: 'dele', updated_at: serverTimestamp() }));
  });
});

describe('Écrire au créateur', () => {
  const OWNER = 'yZ7di0tFmwgM8iov6IXwSaIv8Sq1';
  const msg = (from) => ({ from, created_at: serverTimestamp(), ...enc, wrap: { iv: 'I'.repeat(16), wrapped: 'W'.repeat(60), from_public_key: PK, to_public_key: PK } });
  const sendAs = (uid, from = uid) => {
    const db = as(uid);
    const b = writeBatch(db);
    b.set(doc(db, 'feedback_rate', uid), { last: serverTimestamp() });
    b.set(doc(collection(db, 'feedback')), msg(from));
    return b.commit();
  };
  test('n\'importe quel membre écrit, seul le créateur lit', async () => {
    await assertSucceeds(sendAs('bob'));
    await assertFails(sendAs('bob'));                       // une minute d'attente
    await assertFails(sendAs('alice', 'bob'));               // au nom d'un autre
    await assertFails(getDocs(collection(as('dele'), 'feedback')));
    await assertFails(getDocs(collection(as('bob'), 'feedback')));
    await assertSucceeds(getDocs(collection(as(OWNER), 'feedback')));
    await assertFails(addDoc(collection(as('alice'), 'feedback'), msg('alice')));   // sans le compteur anti-spam
  });
  test('seul le créateur publie sa clé publique', async () => {
    await assertFails(setDoc(doc(as('dele'), 'public', 'owner'), { uid: 'dele', public_key: PK, updated_at: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(as(OWNER), 'public', 'owner'), { uid: OWNER, public_key: PK, updated_at: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(as('bob'), 'public', 'owner')));
  });
});

describe('Vote des thèmes', () => {
  test('un vote chacun, modifiable, uniquement parmi les thèmes proposés', async () => {
    await assertSucceeds(setDoc(doc(as('bob'), 'theme_votes', 'bob'), { choice: 'sakura', at: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(as('bob'), 'theme_votes', 'bob'), { choice: 'neon', at: serverTimestamp() }));
    await assertFails(setDoc(doc(as('bob'), 'theme_votes', 'alice'), { choice: 'neon', at: serverTimestamp() }));
    await assertFails(setDoc(doc(as('bob'), 'theme_votes', 'bob'), { choice: 'licorne', at: serverTimestamp() }));
    await assertSucceeds(getDocs(collection(as('alice'), 'theme_votes')));
    await assertFails(getDocs(collection(anon(), 'theme_votes')));
  });
});

describe('Messages entre élèves et appels', () => {
  const P = 'alice_bob';
  const pair = (by = 'alice') => ({ members: ['alice', 'bob'], last_at: serverTimestamp(), last_by: by, updated_at: serverTimestamp(), blocked: [] });
  const pm = (uid) => ({ user_id: uid, ...enc, created_at: serverTimestamp() });
  const ring = (from = 'alice', to = 'bob', extra = {}) => ({
    pair: P, from, to, video: true, state: 'ringing', offer: enc, answer: null, created_at: serverTimestamp(), updated_at: serverTimestamp(), ...extra,
  });

  test('deux élèves de la classe ouvrent une conversation que personne d\'autre ne lit', async () => {
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', P), pair()));
    await assertSucceeds(addDoc(collection(as('bob'), 'classes', C1, 'pairs', P, 'pm'), pm('bob')));
    await assertSucceeds(getDocs(query(collection(as('bob'), 'classes', C1, 'pairs'), where('members', 'array-contains', 'bob'))));
    for (const u of ['dele', 'princ', 'prof', 'depu', 'eve']) {
      await assertFails(getDoc(c(as(u), C1, 'pairs', P)));
      await assertFails(getDocs(collection(as(u), 'classes', C1, 'pairs', P, 'pm')));
    }
    await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'pairs')));
    await assertFails(addDoc(collection(as('alice'), 'classes', C1, 'pairs', P, 'pm'), pm('bob')));       // au nom de l'autre
  });
  test('pas de conversation avec un prof, un élève d\'une autre classe ou en attente, ni à l\'envers', async () => {
    await assertFails(setDoc(c(as('alice'), C1, 'pairs', 'alice_prof'), { ...pair(), members: ['alice', 'prof'] }));
    await assertFails(setDoc(c(as('alice'), C1, 'pairs', 'alice_pend'), { ...pair(), members: ['alice', 'pend'] }));
    await assertFails(setDoc(c(as('dele'), C1, 'pairs', 'dele_eve'), { ...pair('dele'), members: ['dele', 'eve'] }));
    await assertFails(setDoc(c(as('bob'), C1, 'pairs', 'bob_alice'), { ...pair('bob'), members: ['bob', 'alice'] }));
    await assertFails(setDoc(c(as('dele'), C1, 'pairs', P), pair('dele')));                                   // pas dans la paire
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', 'alice_dele'), { ...pair(), members: ['alice', 'dele'] }));
  });
  test('bloquer coupe messages et appels, chacun ne gère que son propre blocage', async () => {
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', P), pair()));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'pairs', P), { blocked: ['bob'], updated_at: serverTimestamp() }));
    await assertFails(addDoc(collection(as('alice'), 'classes', C1, 'pairs', P, 'pm'), pm('alice')));
    await assertFails(setDoc(c(as('alice'), C1, 'calls', 'k1'), ring()));
    await assertFails(updateDoc(c(as('alice'), C1, 'pairs', P), { blocked: [], updated_at: serverTimestamp() }));        // débloquer à sa place
    await assertFails(updateDoc(c(as('alice'), C1, 'pairs', P), { last_at: serverTimestamp(), last_by: 'alice', updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'pairs', P), { blocked: [], updated_at: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(as('alice'), 'classes', C1, 'pairs', P, 'pm'), pm('alice')));
  });
  test('un appel : seul l\'appelé décroche, les autres ne voient rien', async () => {
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', P), pair()));
    await assertFails(setDoc(c(as('alice'), C1, 'calls', 'k0'), ring('alice', 'bob', { from: 'bob', to: 'alice' })));   // au nom de bob
    await assertFails(setDoc(c(as('alice'), C1, 'calls', 'k0'), ring('alice', 'bob', { answer: enc })));
    await assertSucceeds(setDoc(c(as('alice'), C1, 'calls', 'k1'), ring()));
    await assertSucceeds(getDocs(query(collection(as('bob'), 'classes', C1, 'calls'), where('to', '==', 'bob'), where('state', '==', 'ringing'))));
    await assertFails(getDoc(c(as('dele'), C1, 'calls', 'k1')));
    await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'calls')));
    await assertSucceeds(addDoc(collection(as('alice'), 'classes', C1, 'calls', 'k1', 'ice'), { from: 'alice', ...enc, created_at: serverTimestamp() }));
    await assertFails(addDoc(collection(as('dele'), 'classes', C1, 'calls', 'k1', 'ice'), { from: 'dele', ...enc, created_at: serverTimestamp() }));
    await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'calls', 'k1', 'ice')));
    await assertFails(updateDoc(c(as('alice'), C1, 'calls', 'k1'), { state: 'accepted', answer: enc, updated_at: serverTimestamp() }));   // l'appelant
    await assertFails(updateDoc(c(as('bob'), C1, 'calls', 'k1'), { state: 'accepted', answer: enc, offer: enc, to: 'dele', updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'calls', 'k1'), { state: 'accepted', answer: enc, updated_at: serverTimestamp() }));
    await assertFails(updateDoc(c(as('bob'), C1, 'calls', 'k1'), { state: 'ringing', updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('alice'), C1, 'calls', 'k1'), { state: 'ended', updated_at: serverTimestamp() }));
    await assertFails(addDoc(collection(as('alice'), 'classes', C1, 'calls', 'k1', 'ice'), { from: 'alice', ...enc, created_at: serverTimestamp() }));   // appel fini
    await assertFails(deleteDoc(c(as('alice'), C1, 'calls', 'k1')));
  });
  test('refuser revient à l\'appelé, annuler à l\'appelant', async () => {
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', P), pair()));
    await assertSucceeds(setDoc(c(as('alice'), C1, 'calls', 'k2'), ring()));
    await assertFails(updateDoc(c(as('alice'), C1, 'calls', 'k2'), { state: 'declined', updated_at: serverTimestamp() }));
    await assertFails(updateDoc(c(as('bob'), C1, 'calls', 'k2'), { state: 'cancelled', updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'calls', 'k2'), { state: 'declined', updated_at: serverTimestamp() }));
    await assertSucceeds(setDoc(c(as('alice'), C1, 'calls', 'k3'), ring()));
    await assertSucceeds(updateDoc(c(as('alice'), C1, 'calls', 'k3'), { state: 'cancelled', updated_at: serverTimestamp() }));
    await assertFails(setDoc(c(as('alice'), C1, 'calls', 'k4'), ring('alice', 'prof', { pair: 'alice_prof' })));            // pas de prof
  });
});

describe('Cahier de devoirs', () => {
  const hw = (by, extra = {}) => ({ due: '2030-01-15', epoch: 1, ...enc, by, created_at: serverTimestamp(), ...extra });
  test('tout membre ajoute un devoir chiffré, seuls l\'auteur et l\'équipe le suppriment', async () => {
    await assertSucceeds(counted('alice', 'homework', 'h1', hw('alice')));
    await assertSucceeds(getDocs(collection(as('prof'), 'classes', C1, 'homework')));
    await assertFails(getDocs(collection(as('eve'), 'classes', C1, 'homework')));
    await assertFails(getDocs(collection(as('pend'), 'classes', C1, 'homework')));
    await assertFails(counted('alice', 'homework', 'h3', hw('bob')));                    // au nom d'un autre
    await assertFails(counted('alice', 'homework', 'h3', hw('alice', { due: 'demain' })));
    await assertFails(counted('alice', 'homework', 'h3', hw('alice', { epoch: 0 })));    // ancienne clé
    await assertFails(counted('alice', 'homework', 'h3', hw('alice', { subject: 'Maths' })));   // en clair
    await assertFails(updateDoc(c(as('alice'), C1, 'homework', 'h1'), { due: '2030-01-16' }));
    await assertFails(deleteDoc(c(as('bob'), C1, 'homework', 'h1')));
    await assertSucceeds(deleteDoc(c(as('dele'), C1, 'homework', 'h1')));
    await assertSucceeds(counted('bob', 'homework', 'h2', hw('bob')));
    await assertSucceeds(deleteDoc(c(as('bob'), C1, 'homework', 'h2')));
  });
});

describe('Messages entre élèves — « Vu »', () => {
  const P = 'alice_bob';
  test('chacun n\'écrit que son propre « vu », à l\'heure actuelle', async () => {
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', P), { members: ['alice', 'bob'], last_at: serverTimestamp(), last_by: 'alice', updated_at: serverTimestamp(), blocked: [] }));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'pairs', P), { 'seen.bob': serverTimestamp(), updated_at: serverTimestamp() }));
    await assertFails(updateDoc(c(as('bob'), C1, 'pairs', P), { 'seen.alice': serverTimestamp(), updated_at: serverTimestamp() }));
    await assertFails(updateDoc(c(as('bob'), C1, 'pairs', P), { 'seen.bob': Timestamp.fromMillis(Date.now() + 864e5), updated_at: serverTimestamp() }));
    await assertFails(updateDoc(c(as('bob'), C1, 'pairs', P), { 'seen.dele': serverTimestamp(), updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('alice'), C1, 'pairs', P), { 'seen.alice': serverTimestamp(), updated_at: serverTimestamp() }));
  });
});

describe('Appels de groupe (salles)', () => {
  const R = 'room1';
  const room = (extra = {}) => ({
    host: 'alice', invited: ['alice', 'bob', 'dele'], ringing: ['bob', 'dele'], in: ['alice'], declined: [], video: false, state: 'open',
    rang_at: serverTimestamp(), created_at: serverTimestamp(), updated_at: serverTimestamp(), ...extra,
  });
  const r = (u) => c(as(u), C1, 'rooms', R);
  const now = () => ({ updated_at: serverTimestamp() });
  const pairOf = (a, b) => ({ members: [a, b].sort(), last_at: serverTimestamp(), last_by: a, updated_at: serverTimestamp(), blocked: [] });

  test('créer une salle : seulement pour soi, élèves de la classe, 8 au plus', async () => {
    await assertFails(setDoc(r('bob'), room()));                                                      // au nom d'alice
    await assertFails(setDoc(r('prof'), room({ host: 'prof', invited: ['prof', 'bob'], ringing: ['bob'], in: ['prof'] })));
    await assertFails(setDoc(r('eve'), room({ host: 'eve', invited: ['eve', 'bob'], ringing: ['bob'], in: ['eve'] })));
    await assertFails(setDoc(r('alice'), room({ in: ['alice', 'bob'] })));                             // faire entrer quelqu'un
    await assertFails(setDoc(r('alice'), room({ ringing: ['bob'] })));                                 // incohérent
    await assertFails(setDoc(r('alice'), room({ invited: ['alice', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'], ringing: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'] })));
    await assertFails(setDoc(r('alice'), room({ rang_at: Timestamp.fromMillis(Date.now() + 864e5) })));
    await assertSucceeds(setDoc(r('alice'), room()));
  });

  test('chacun ne bouge que lui-même ; les autres ne voient rien', async () => {
    await assertSucceeds(setDoc(r('alice'), room()));
    await assertSucceeds(getDocs(query(collection(as('bob'), 'classes', C1, 'rooms'), where('ringing', 'array-contains', 'bob'))));
    await assertFails(getDoc(r('depu')));                                                              // pas invité
    await assertFails(getDocs(query(collection(as('depu'), 'classes', C1, 'rooms'), where('ringing', 'array-contains', 'bob'))));
    await assertFails(updateDoc(r('bob'), { in: arrayUnion('bob', 'dele'), ringing: [], ...now() }));   // faire entrer un autre
    await assertFails(updateDoc(r('bob'), { declined: arrayUnion('dele'), ringing: arrayRemove('dele'), ...now() }));
    await assertFails(updateDoc(r('depu'), { in: arrayUnion('depu'), ...now() }));                     // pas invité
    await assertFails(updateDoc(r('bob'), { host: 'bob', ...now() }));
    await assertSucceeds(updateDoc(r('bob'), { in: arrayUnion('bob'), ringing: arrayRemove('bob'), ...now() }));           // rejoint
    await assertSucceeds(updateDoc(r('dele'), { ringing: arrayRemove('dele'), declined: arrayUnion('dele'), ...now() }));  // refuse
    await assertFails(updateDoc(r('bob'), { state: 'ended', ...now() }));                              // finir alors qu'alice est là
    await assertFails(updateDoc(r('dele'), { invited: arrayUnion('depu'), ringing: arrayUnion('depu'), rang_at: serverTimestamp(), ...now() }));  // pas dans l'appel
    await assertSucceeds(updateDoc(r('bob'), { invited: arrayUnion('depu'), ringing: arrayUnion('depu'), rang_at: serverTimestamp(), ...now() }));  // invite en plus
    await assertFails(updateDoc(r('bob'), { ringing: arrayUnion('alice'), rang_at: serverTimestamp(), ...now() }));        // déjà dans l'appel
    await assertSucceeds(updateDoc(r('alice'), { in: arrayRemove('alice'), ...now() }));                // alice part
    await assertSucceeds(updateDoc(r('bob'), { in: arrayRemove('bob'), ringing: [], state: 'ended', ...now() }));          // le dernier ferme
    await assertFails(updateDoc(r('bob'), { in: arrayUnion('bob'), ...now() }));                       // terminé
  });

  test('liens entre participants : seulement dans l\'appel, pas entre élèves bloqués', async () => {
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', 'alice_bob'), pairOf('alice', 'bob')));
    await assertSucceeds(setDoc(c(as('alice'), C1, 'pairs', 'alice_dele'), pairOf('alice', 'dele')));
    await assertSucceeds(setDoc(r('alice'), room()));
    const link = (from, to) => ({ pair: [from, to].sort().join('_'), from, to, offer: enc, answer: null, created_at: serverTimestamp(), updated_at: serverTimestamp() });
    const L = (u, id = 'l1') => c(as(u), C1, 'rooms', R, 'links', id);
    await assertFails(setDoc(L('alice'), link('alice', 'bob')));                                       // bob n'est pas encore entré
    await assertSucceeds(updateDoc(r('bob'), { in: arrayUnion('bob'), ringing: arrayRemove('bob'), ...now() }));
    await assertFails(setDoc(L('bob'), link('alice', 'bob')));                                         // au nom d'alice
    await assertSucceeds(setDoc(L('alice'), link('alice', 'bob')));
    await assertSucceeds(getDocs(query(collection(as('bob'), 'classes', C1, 'rooms', R, 'links'), where('to', '==', 'bob'))));
    await assertFails(getDoc(L('dele')));                                                              // pas concernée
    await assertFails(updateDoc(L('alice'), { answer: enc, ...now() }));                              // répondre à sa propre offre
    await assertSucceeds(updateDoc(L('bob'), { answer: enc, ...now() }));
    await assertFails(updateDoc(L('bob'), { answer: { iv: 'J'.repeat(16), ciphertext: 'D'.repeat(40) }, ...now() }));   // une seule réponse
    const ice = { from: 'bob', ...enc, created_at: serverTimestamp() };
    await assertSucceeds(addDoc(collection(as('bob'), 'classes', C1, 'rooms', R, 'links', 'l1', 'ice'), ice));
    await assertFails(addDoc(collection(as('dele'), 'classes', C1, 'rooms', R, 'links', 'l1', 'ice'), { ...ice, from: 'dele' }));
    await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'rooms', R, 'links', 'l1', 'ice')));
    // dele a bloqué alice : pas de lien entre elles, même dans le même appel
    await assertSucceeds(updateDoc(c(as('dele'), C1, 'pairs', 'alice_dele'), { blocked: ['dele'], updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(r('dele'), { in: arrayUnion('dele'), ringing: arrayRemove('dele'), ...now() }));
    await assertFails(setDoc(L('alice', 'l2'), link('alice', 'dele')));
    await assertSucceeds(setDoc(L('bob', 'l3'), link('bob', 'dele')));                                 // sans conversation : permis
    await assertFails(setDoc(L('depu', 'l4'), link('depu', 'bob')));                                   // pas dans l'appel
  });
});

// =====================================================================================================
describe('Correctifs de sécurité (décembre 2026)', () => {
  const userDoc = (db, uid) => doc(db, 'users', uid);

  test('le code d\'invitation utilisé ne reste pas sur la fiche (code prof)', async () => {
    const db = as('newbie');
    await assertSucceeds(updateDoc(userDoc(db, 'newbie'), { class_id: C1, status: 'pending', role: 'teacher', invite_code: 'TTTT-TTTT' }));
    // le membre l'efface tout de suite lui-même
    await assertSucceeds(updateDoc(userDoc(db, 'newbie'), { invite_code: deleteField() }));
    // mais ne peut pas en profiter pour changer autre chose
    await assertFails(updateDoc(userDoc(db, 'newbie'), { invite_code: deleteField(), role: 'student' }));
    await assertFails(updateDoc(userDoc(db, 'newbie'), { invite_code: 'AAAA-AAAA' }));
  });

  test('demande d\'adhésion : le code passe par un document illisible, jamais par la fiche', async () => {
    const join = (code, data) => {
      const db = as('newbie');
      const b = writeBatch(db);
      if (code) b.set(doc(db, 'join_codes', 'newbie'), { code });
      b.update(userDoc(db, 'newbie'), { class_id: C1, status: 'pending', invite_code: deleteField(), ...data });
      return b.commit();
    };
    await assertFails(join(null, { role: 'student' }));                        // sans code
    await assertFails(join('ZZZZ-ZZZZ', { role: 'student' }));                 // code inconnu
    await assertFails(join('BBBB-BBBB', { role: 'student' }));                 // code d'une autre classe
    await assertFails(join('AAAA-AAAA', { role: 'teacher' }));                 // code élève, rôle prof
    await assertFails(join('TTTT-TTTT', { role: 'teacher', status: 'active' }));
    await assertFails(setDoc(doc(as('alice'), 'join_codes', 'newbie'), { code: 'AAAA-AAAA' }));
    await assertSucceeds(join('TTTT-TTTT', { role: 'teacher' }));
    for (const who of ['dele', 'alice', 'newbie']) await assertFails(getDoc(doc(as(who), 'join_codes', 'newbie')));
    await assertSucceeds(deleteDoc(doc(as('newbie'), 'join_codes', 'newbie')));
  });

  test('gros documents : comptés, un par un, avec une limite par jour', async () => {
    const id = (n) => `${'F'.repeat(20)}_${n}`;
    const chunk = (n) => ({ uploader: 'alice', n, data: Bytes.fromUint8Array(new Uint8Array(10)) });
    const hw = () => ({ due: '2030-01-15', epoch: 1, ...enc, by: 'alice', created_at: serverTimestamp() });
    await assertFails(setDoc(c(as('alice'), C1, 'chunks', id(0)), chunk(0)));                    // sans compteur
    await assertFails(counted('alice', 'chunks', 'nimporte_0', chunk(0)));                       // nom libre
    await assertFails(counted('alice', 'chunks', id(1), chunk(0)));                              // mauvais numéro
    await assertSucceeds(counted('alice', 'chunks', id(0), chunk(0)));
    await assertSucceeds(counted('alice', 'chunks', id(1), chunk(1)));
    await assertFails(counted('alice', 'homework', 'q1', hw(), { name: 'homework/autre' }));     // le compteur nomme un autre document
    await assertSucceeds(counted('alice', 'homework', 'q1', hw()));
    const quota = c(as('alice'), C1, 'quota', 'alice');
    await env.withSecurityRulesDisabled(async (ctx) => {
      const d = (await getDoc(c(ctx.firestore(), C1, 'quota', 'alice'))).data();
      if (d.files !== 2 || d.posts !== 1) throw new Error(`compteur inattendu : ${JSON.stringify(d)}`);
    });
    // impossible de le lire, de le remettre à zéro, de l'effacer sans quitter la classe, ou de toucher à celui d'un autre
    await assertFails(getDoc(quota));
    await assertFails(updateDoc(quota, { files: 0 }));
    await assertFails(setDoc(quota, { start: serverTimestamp(), files: 0, posts: 0, file: '', post: '' }));
    await assertFails(deleteDoc(quota));
    await assertFails(setDoc(c(as('bob'), C1, 'quota', 'alice'), { start: serverTimestamp(), files: 0, posts: 0, file: '', post: '' }));
    // deux documents avec un seul pas du compteur : refusé
    const db = as('alice');
    const b = writeBatch(db);
    b.set(c(db, C1, 'homework', 'q2'), hw());
    b.set(c(db, C1, 'homework', 'q3'), hw());
    b.update(c(db, C1, 'quota', 'alice'), { posts: increment(1), post: 'homework/q2' });
    await assertFails(b.commit());
    // limite du jour atteinte, puis nouvelle période 24 h plus tard
    const full = (hours) => env.withSecurityRulesDisabled((ctx) => setDoc(c(ctx.firestore(), C1, 'quota', 'alice'),
      { start: Timestamp.fromMillis(Date.now() - hours * 3600e3), files: 200, posts: 60, file: 'x', post: 'y' }));
    await full(5);
    await assertFails(counted('alice', 'chunks', id(2), chunk(2)));
    await assertFails(counted('alice', 'homework', 'q4', hw()));
    await full(25);
    await assertSucceeds(counted('alice', 'chunks', id(2), chunk(2)));
    await assertSucceeds(counted('alice', 'homework', 'q4', hw()));
    // en quittant la classe, il s'efface avec le reste
    const out = writeBatch(db);
    out.delete(c(db, C1, 'quota', 'alice'));
    out.update(userDoc(db, 'alice'), { class_id: null, status: 'none', role: 'student', trusted: false, principal: false, muted_until: null, acting_until: null, invite_code: null });
    await assertSucceeds(out.commit());
  });

  test('validation par un délégué : le code d\'invitation doit être effacé en même temps', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users', 'pend'), { invite_code: 'TTTT-TTTT' }));
    await assertFails(updateDoc(userDoc(as('dele'), 'pend'), { status: 'active' }));
    await assertSucceeds(updateDoc(userDoc(as('dele'), 'pend'), { status: 'active', invite_code: deleteField() }));
  });

  test('un délégué peut lui aussi repasser en attente avec une nouvelle clé', async () => {
    await assertSucceeds(updateDoc(userDoc(as('dele'), 'dele'), { public_key: 'N'.repeat(88), status: 'pending' }));
  });

  test('en attente de validation : seuls les délégués sont visibles, pas le reste de la classe', async () => {
    const db = as('pend');
    await assertFails(getDoc(userDoc(db, 'alice')));
    await assertFails(getDocs(query(collection(db, 'users'), where('class_id', '==', C1))));
    await assertSucceeds(getDocs(query(collection(db, 'users'), where('class_id', '==', C1), where('role', '==', 'delegate'))));
    await assertSucceeds(getDoc(userDoc(db, 'dele')));
    await assertSucceeds(getDoc(userDoc(db, 'pend')));
    // un membre validé voit toujours toute la classe, y compris les demandes en attente
    await assertSucceeds(getDocs(query(collection(as('alice'), 'users'), where('class_id', '==', C1))));
    await assertSucceeds(getDoc(userDoc(as('dele'), 'pend')));
  });

  test('messages programmés : refusés en sourdine et soumis à l\'anti-spam', async () => {
    const sched = (uid) => ({ user_id: uid, channel: 'messages', epoch: 1, ...enc, send_at: Timestamp.fromMillis(Date.now() + 3600e3), created_at: serverTimestamp() });
    // sans document anti-spam dans le même lot : refusé
    await assertFails(setDoc(c(as('bob'), C1, 'scheduled', 'x1'), sched('bob')));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users', 'alice'), { muted_until: Timestamp.fromMillis(Date.now() + 3600e3) }));
    const db = as('alice');
    const b = writeBatch(db);
    b.set(c(db, C1, 'scheduled', 'x2'), sched('alice'));
    b.set(c(db, C1, 'rate', 'alice'), { last: serverTimestamp() });
    await assertFails(b.commit());
  });

  test('vote : impossible de déplacer les voix des autres entre les compteurs', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'classes', C1, 'proposals', 'p1'), { yes: 0, no: 10, abstain: 0 }));
    const vote = (uid, value, tally, update = false) => {
      const db = as(uid);
      const b = writeBatch(db);
      if (update) b.update(c(db, C1, 'proposals', 'p1', 'votes', uid), { value });
      else b.set(c(db, C1, 'proposals', 'p1', 'votes', uid), { value });
      b.update(c(db, C1, 'proposals', 'p1'), tally);
      return b.commit();
    };
    await assertFails(vote('alice', 1, { yes: 1, no: 0, abstain: 10 }));     // +1 oui, 10 « non » passés en abstention
    await assertFails(vote('alice', 1, { yes: 11, no: 0, abstain: 0 }));
    await assertFails(vote('alice', 1, { yes: 1, no: 20, abstain: -10 }));
    await assertSucceeds(vote('alice', 1, { yes: 1, no: 10, abstain: 0 }));
    // changer d'avis : -1 sur l'ancien choix, +1 sur le nouveau, rien d'autre
    await assertFails(vote('alice', 0, { yes: 0, no: 9, abstain: 2 }, true));
    await assertSucceeds(vote('alice', 0, { yes: 0, no: 10, abstain: 1 }, true));
  });

  test('signalement : lié à un vrai message de la personne signalée', async () => {
    const report = (extra) => ({
      reporter_id: 'bob', reported_id: 'alice', message_id: 'm1', reason: 'insulte', comment: '', evidence: [{ text: 'x' }],
      status: 'open', handled_by: null, created_at: serverTimestamp(), expire_at: Timestamp.fromMillis(Date.now() + 30 * 864e5), channel: 'messages', ...extra,
    });
    const db = as('bob');
    await assertSucceeds(addDoc(collection(db, 'classes', C1, 'reports'), report()));
    await assertFails(addDoc(collection(db, 'classes', C1, 'reports'), report({ message_id: 'inexistant' })));
    await assertFails(addDoc(collection(db, 'classes', C1, 'reports'), report({ reported_id: 'dele' })));          // m1 est d'alice
    await assertFails(addDoc(collection(db, 'classes', C1, 'reports'), report({ message_id: 's1', channel: 'staff_messages' })));
  });

  test('un modérateur signalé ne voit pas le signalement (ni qui l\'a fait)', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'classes', C1, 'reports', 'r2'),
      { reporter_id: 'alice', reported_id: 'dele', channel: 'messages', status: 'open', handled_by: null, expire_at: Timestamp.fromMillis(Date.now() + 30 * 864e5) }));
    await assertFails(getDoc(c(as('dele'), C1, 'reports', 'r2')));
    await assertSucceeds(getDoc(c(as('princ'), C1, 'reports', 'r2')));
    await assertSucceeds(getDoc(c(as('alice'), C1, 'reports', 'r2')));
    // la requête de l'appli (filtrée sur reported_id) passe ; sans le filtre, refusée
    await assertSucceeds(getDocs(query(collection(as('dele'), 'classes', C1, 'reports'), where('channel', 'in', ['messages', 'mixed_messages']), where('reported_id', '!=', 'dele'))));
    await assertFails(getDocs(query(collection(as('dele'), 'classes', C1, 'reports'), where('channel', 'in', ['messages', 'mixed_messages']))));
  });

  test('personne ne peut savoir si une adresse e-mail a un compte', async () => {
    const mail = 'tom@mail.fr';
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'emails', mail), { uid: 'tom' }));
    const tom = as('tom', mail);
    for (const db of [anon(), as('alice'), tom]) await assertFails(getDoc(doc(db, 'emails', mail)));
    await assertFails(setDoc(doc(as('lea', 'lea@mail.fr'), 'emails', 'lea@mail.fr'), {}));
    await assertFails(deleteDoc(doc(as('alice'), 'emails', mail)));
    // l'ancien repère est effacé par son propriétaire à la connexion (et sans erreur s'il n'existe plus)
    await assertSucceeds(deleteDoc(doc(tom, 'emails', mail)));
    await assertSucceeds(deleteDoc(doc(tom, 'emails', mail)));
  });

  test('questionnaire anonyme : une seule réponse par membre, sans lien avec la réponse', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'classes', C1, 'surveys', 'anon'), { by: 'dele', anonymous: true, open: true, epoch: 1, ...enc, created_at: Timestamp.now() }));
    const answer = (uid, id) => {
      const db = as(uid);
      const b = writeBatch(db);
      b.set(c(db, C1, 'surveys', 'anon', 'answers', id), { epoch: 1, ...enc, created_at: serverTimestamp() });
      b.set(c(db, C1, 'surveys', 'anon', 'voted', uid), {});
      return b.commit();
    };
    await assertFails(setDoc(c(as('alice'), C1, 'surveys', 'anon', 'answers', 'a0'), { epoch: 1, ...enc, created_at: serverTimestamp() }));   // sans repère
    await assertSucceeds(answer('alice', 'a1'));
    await assertFails(answer('alice', 'a2'));
    await assertFails(setDoc(c(as('alice'), C1, 'surveys', 'anon', 'answers', 'a3'), { epoch: 1, ...enc, created_at: serverTimestamp() }));
    await assertSucceeds(answer('bob', 'b1'));
    await assertFails(getDoc(c(as('dele'), C1, 'surveys', 'anon', 'voted', 'alice')));
    await assertFails(getDocs(collection(as('dele'), 'classes', C1, 'surveys', 'anon', 'voted')));
    await assertSucceeds(getDoc(c(as('alice'), C1, 'surveys', 'anon', 'voted', 'alice')));
    await assertFails(deleteDoc(c(as('alice'), C1, 'surveys', 'anon', 'voted', 'alice')));
  });

  // ---- lot 2 : clés, sessions
  const at = (uid, auth_time) => env.authenticatedContext(uid, { email: uid + SYNTH, auth_time }).firestore();
  const nowS = () => Math.floor(Date.now() / 1000);
  test('fermer mes autres sessions : les anciennes sont refusées partout, la mienne continue', async () => {
    const t = nowS();
    for (const u of ['alice', 'bob']) {   // bob : ancien compte, sans le champ
      const old = at(u, t - 3600);
      const mine = at(u, t - 5);
      await assertSucceeds(getDocs(collection(old, 'classes', C1, 'messages')));
      await assertFails(updateDoc(userDoc(mine, u), { sessions_after: t + 3600 }));   // jamais plus tard que ma propre connexion
      await assertFails(updateDoc(userDoc(old, u), { sessions_after: t - 3600 }));     // il faut avoir retapé le mot de passe à l'instant
      await assertFails(updateDoc(userDoc(at('dele', t - 5), u), { sessions_after: t - 5 }));
      await assertSucceeds(updateDoc(userDoc(mine, u), { sessions_after: t - 5 }));
      await assertFails(updateDoc(userDoc(mine, u), { sessions_after: 0 }));           // jamais en arrière
      await assertFails(updateDoc(userDoc(mine, u), { sessions_after: deleteField() }));
      await assertSucceeds(getDocs(collection(mine, 'classes', C1, 'messages')));
      await assertSucceeds(getDoc(doc(mine, 'private', u)));
      await assertFails(getDocs(collection(old, 'classes', C1, 'messages')));
      await assertFails(getDocs(collection(old, 'classes', C1, 'shares')));
      await assertFails(getDocs(query(collection(old, 'users'), where('class_id', '==', C1))));
      await assertFails(getDoc(doc(old, 'private', u)));
      await assertFails(getDoc(doc(old, 'private_data', u)));
      await assertFails(updateDoc(userDoc(old, u), { display_name: 'Pirate' }));
      await assertFails(updateDoc(userDoc(old, u), { public_key: 'Q'.repeat(88), status: 'pending' }));
      await assertFails(setDoc(doc(old, 'push_tokens', `x${u}`), { uid: u, token: 'T'.repeat(40), updated_at: serverTimestamp() }));
      const dev = `${u}_${'D'.repeat(20)}`;
      await assertSucceeds(setDoc(doc(mine, 'devices', dev), { uid: u, name: 'PC', created_at: serverTimestamp(), last_seen: serverTimestamp(), revoked: false }));
      await assertFails(updateDoc(doc(old, 'devices', dev), { revoked: true }));       // ni déconnecter les appareils du propriétaire
      await assertFails(deleteDoc(doc(old, 'devices', dev)));
      await assertFails(deleteDoc(doc(old, 'usernames', u)));                          // ni effacer son pseudo
      await assertSucceeds(getDoc(userDoc(old, u)));   // sa propre fiche : l'appareil comprend qu'il est déconnecté
    }
  });

  test('changement de mot de passe : copie temporaire de la clé, au bon format seulement', async () => {
    const k = (extra) => ({ enc_salt: 'S', enc_private_key: 'K'.repeat(40), priv_iv: 'V', kdf_iter: 600000, ...extra });
    const ref = doc(as('alice'), 'private', 'alice');
    await assertSucceeds(setDoc(ref, k({ prev: k() })));
    await assertSucceeds(setDoc(ref, k({ prev: { enc_salt: 'S', enc_private_key: 'K'.repeat(40), priv_iv: 'V' } })));
    await assertFails(setDoc(ref, k({ prev: k({ prev: k() }) })));
    await assertFails(setDoc(ref, k({ prev: k({ kdf_iter: 1000 }) })));
    await assertFails(setDoc(ref, k({ prev: 'x' })));
    await assertSucceeds(setDoc(ref, k()));
  });

  test('clé vérifiée (vouches) : par un délégué ou un prof, pour la clé actuelle, jamais pour soi', async () => {
    const v = (by, extra) => ({ by, public_key: PK, epoch: 1, proof: 'M'.repeat(44), created_at: serverTimestamp(), ...extra });
    const ref = (u, about) => c(as(u), C1, 'vouches', about);
    await assertFails(setDoc(ref('bob', 'alice'), v('bob')));
    await assertFails(setDoc(ref('depu', 'alice'), v('depu')));      // suppléant sans passation
    await assertFails(setDoc(ref('eve', 'alice'), v('eve')));
    await assertFails(setDoc(ref('dele', 'dele'), v('dele')));
    await assertFails(setDoc(ref('dele', 'alice'), v('prof')));
    await assertFails(setDoc(ref('dele', 'alice'), v('dele', { public_key: 'Q'.repeat(88) })));
    await assertSucceeds(setDoc(ref('dele', 'alice'), v('dele')));
    await assertSucceeds(setDoc(ref('prof', 'dele'), v('prof')));
    await assertSucceeds(getDoc(ref('bob', 'alice')));
    await assertFails(getDoc(ref('pend', 'alice')));
    await assertFails(deleteDoc(ref('bob', 'alice')));
    await assertSucceeds(deleteDoc(ref('alice', 'alice')));
  });

  test('partage de clé : « fait pour telle clé » doit être vrai, absent accepté (ancienne appli)', async () => {
    const s = (extra) => ({ epoch: 1, user_id: 'bob', from_user_id: 'dele', from_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40), ...extra });
    const ref = c(as('dele'), C1, 'shares', '1_bob');
    await assertFails(setDoc(ref, s({ to_public_key: 'Q'.repeat(88) })));
    await assertSucceeds(setDoc(ref, s({ to_public_key: PK })));
    await assertSucceeds(deleteDoc(ref));
    await assertSucceeds(setDoc(ref, s()));
  });

  test('grande classe : nouvelle clé pour 36 membres, et validation après 30 changements de clé, par petits lots', async () => {
    const ids = Array.from({ length: 35 }, (_, i) => `m${i}`);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const b = writeBatch(ctx.firestore());
      ids.forEach((u, i) => b.set(doc(ctx.firestore(), 'users', u), { username: u, display_name: u, color: '#7c5cff', public_key: PK, created_at: Timestamp.now(), trusted: false, principal: false, role: 'student', class_id: C1, status: i ? 'active' : 'pending', sessions_after: 0 }));
      for (let e = 3; e <= 32; e++) b.set(c(ctx.firestore(), C1, 'shares', `${e}_dele`), { epoch: e, user_id: 'dele' });
      await b.commit();
    });
    const db = as('dele');
    const share = (epoch, user_id) => ({ epoch, user_id, from_user_id: 'dele', from_public_key: PK, to_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40) });
    const put = (b, list) => { list.forEach((s) => b.set(c(db, C1, 'shares', `${s.epoch}_${s.user_id}`), s)); return b; };
    const perBatch = Number(fs.readFileSync(path.join(root, 'public/js/keyring.js'), 'utf8').match(/SHARES_PER_BATCH = (\d+)/)[1]);
    const groups = (list) => Array.from({ length: Math.ceil(list.length / perBatch) }, (_, i) => list.slice(i * perBatch, (i + 1) * perBatch));
    const [first, ...rest] = groups(['dele', ...ids.slice(1)].map((u) => share(2, u)));
    await assertSucceeds(put(writeBatch(db).update(c(db, C1), { key_epoch: 2, 'key_check.2': 'A'.repeat(44) }), first).commit());
    for (const g of rest) await assertSucceeds(put(writeBatch(db), g).commit());
    const [now, ...older] = groups(Array.from({ length: 31 }, (_, i) => share(32 - i, 'm0')));
    const b = writeBatch(db).update(userDoc(db, 'm0'), { status: 'active', invite_code: deleteField() })
      .set(c(db, C1, 'vouches', 'm0'), { by: 'dele', public_key: PK, epoch: 2, proof: 'M'.repeat(44), created_at: serverTimestamp() });
    await assertSucceeds(put(b, now).commit());
    for (const g of older) await assertSucceeds(put(writeBatch(db), g).commit());
  });

  test('empreinte de la clé de classe : écrite une seule fois, avec la nouvelle clé', async () => {
    const ref = c(as('dele'), C1);
    const tag = (x) => x.repeat(44);
    await assertFails(updateDoc(ref, { 'key_check.1': tag('A') }));                       // classe existante : pas après coup… sauf première clé
    await assertFails(updateDoc(c(as('alice'), C1), { key_epoch: 2, 'key_check.2': tag('A') }));
    await assertFails(updateDoc(ref, { key_epoch: 2, 'key_check.3': tag('A') }));
    await assertSucceeds(updateDoc(ref, { key_epoch: 2, 'key_check.2': tag('A') }));
    await assertFails(updateDoc(ref, { key_epoch: 3, key_check: { 2: tag('B'), 3: tag('C') } }));
    await assertFails(updateDoc(ref, { 'key_check.2': tag('B') }));
    await assertSucceeds(updateDoc(ref, { key_epoch: 3 }));                               // ancienne appli
    await assertSucceeds(updateDoc(ref, { key_epoch: 4, 'key_check.4': tag('D') }));
  });

  test('première clé d\'une nouvelle classe : empreinte et partage dans le même lot', async () => {
    const db = as('eve');
    const b = writeBatch(db);
    b.set(c(db, C2, 'shares', '1_eve'), { epoch: 1, user_id: 'eve', from_user_id: 'eve', from_public_key: PK, to_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40) });
    b.update(c(db, C2), { key_check: { 1: 'A'.repeat(44) } });
    await assertSucceeds(b.commit());
    await assertFails(updateDoc(c(db, C2), { key_check: { 1: 'B'.repeat(44) } }));
    // même en effaçant d'abord son propre partage pour faire comme si la classe était neuve
    await assertSucceeds(deleteDoc(c(db, C2, 'shares', '1_eve')));
    const again = writeBatch(db);
    again.set(c(db, C2, 'shares', '1_eve'), { epoch: 1, user_id: 'eve', from_user_id: 'eve', from_public_key: PK, to_public_key: PK, iv: 'I'.repeat(16), wrapped: 'X'.repeat(40) });
    again.update(c(db, C2), { key_check: { 1: 'B'.repeat(44) } });
    await assertFails(again.commit());
  });

  test('clé privée : le coût de dérivation est enregistré, jamais abaissé', async () => {
    const priv = (extra) => ({ enc_salt: 'S', enc_private_key: 'K'.repeat(40), priv_iv: 'V', ...extra });
    await assertSucceeds(setDoc(doc(as('alice'), 'private', 'alice'), priv({ kdf_iter: 600000 })));
    await assertFails(setDoc(doc(as('alice'), 'private', 'alice'), priv({ kdf_iter: 1000 })));
    await assertFails(setDoc(doc(as('alice'), 'private', 'alice'), priv({ kdf_iter: '600000' })));
  });

  test('suppression du compte : l\'anti-spam « Écrire au créateur » s\'efface', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'feedback_rate', 'alice'), { last: Timestamp.now() }));
    await assertFails(deleteDoc(doc(as('bob'), 'feedback_rate', 'alice')));
    // seulement avec le compte : l'effacer à part remettrait la minute d'attente à zéro
    await assertFails(deleteDoc(doc(as('alice'), 'feedback_rate', 'alice')));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users', 'alice'), { class_id: null, status: 'none' }));
    const db = as('alice');
    const b = writeBatch(db);
    b.delete(doc(db, 'feedback_rate', 'alice'));
    b.delete(doc(db, 'users', 'alice'));
    await assertSucceeds(b.commit());
  });
});

// =====================================================================================================
describe('Deuxième audit (décembre 2026)', () => {
  const user = (db, uid) => doc(db, 'users', uid);
  const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
  const out = { class_id: null, status: 'none', role: 'student', trusted: false, principal: false, muted_until: null, acting_until: null };
  const onProbation = (uid, extra = {}) => raw((db) => updateDoc(user(db, uid), { status: 'active', probation: true, ...extra }));
  const share = (to, epoch) => ({ epoch, user_id: to, from_user_id: 'dele', from_public_key: PK, to_public_key: PK, iv: 'I'.repeat(16), wrapped: 'W'.repeat(40) });

  test('un nouveau pas encore validé ne reçoit que la clé actuelle, jamais celles des anciens messages', async () => {
    await onProbation('pend');
    await raw(async (db) => {
      await updateDoc(c(db, C1), { key_epoch: 2 });
      for (const e of [1, 2]) await setDoc(c(db, C1, 'shares', `${e}_dele`), share('dele', e));
    });
    await assertFails(setDoc(c(as('dele'), C1, 'shares', '1_pend'), share('pend', 1)));
    await assertSucceeds(setDoc(c(as('dele'), C1, 'shares', '2_pend'), share('pend', 2)));
    // validé : l'historique suit
    await assertSucceeds(updateDoc(user(as('dele'), 'pend'), { probation: deleteField() }));
    await assertSucceeds(setDoc(c(as('dele'), C1, 'shares', '1_pend'), share('pend', 1)));
  });

  test('un nouveau pas encore validé peut être exclu, refusé, ou partir de lui-même', async () => {
    await onProbation('pend');
    await assertFails(updateDoc(user(as('dele'), 'pend'), out));   // la marque ne suit pas dans une autre classe
    await assertSucceeds(updateDoc(user(as('dele'), 'pend'), { ...out, probation: deleteField() }));
    await raw((db) => updateDoc(user(db, 'pend'), { class_id: C1, status: 'active', probation: true }));
    await assertSucceeds(updateDoc(user(as('pend'), 'pend'), { ...out, invite_code: null, probation: deleteField() }));
  });

  test('exclusion : nouveau code et pause des entrées automatiques, seul l\'accord d\'un délégué compte alors', async () => {
    const db = as('dele');
    const b = writeBatch(db);
    b.set(doc(db, 'invites', 'NEWC-ODE2'), { class_id: C1, role: 'student' });
    b.update(c(db, C1), { invite_code: 'NEWC-ODE2', auto_admit_after: Timestamp.fromMillis(Date.now() + 7 * 864e5) });
    await assertSucceeds(b.commit());
    // l'ancien code n'ouvre plus rien, même si son document existe encore
    const join = (code, extra = {}) => updateDoc(user(as('newbie'), 'newbie'), { class_id: C1, status: 'pending', role: 'student', invite_code: code, ...extra });
    await assertFails(join('AAAA-AAAA'));
    await assertSucceeds(join('NEWC-ODE2'));
    await assertFails(updateDoc(user(db, 'newbie'), { status: 'active', invite_code: deleteField(), probation: true }));
    await assertSucceeds(updateDoc(user(db, 'newbie'), { status: 'active', invite_code: deleteField() }));
    // reprise
    await assertSucceeds(updateDoc(c(db, C1), { auto_admit_after: null }));
    await assertSucceeds(updateDoc(user(db, 'pend'), { status: 'active', probation: true }));
  });
  test('seul un délégué met les entrées en pause, et jamais sans limite', async () => {
    const at = (days) => ({ auto_admit_after: Timestamp.fromMillis(Date.now() + days * 864e5) });
    for (const u of ['alice', 'depu', 'prof', 'eve']) await assertFails(updateDoc(c(as(u), C1), at(7)));
    await assertFails(updateDoc(c(as('dele'), C1), at(500)));
    await assertFails(updateDoc(c(as('dele'), C1), { auto_admit_after: 'jamais' }));
    await assertFails(updateDoc(c(as('dele'), C1), { ...at(7), invite_code: 'BBBB-BBBB' }));   // code d'une autre classe
  });
  test('quelqu\'un qui revient avec une nouvelle clé n\'est jamais admis automatiquement', async () => {
    await raw((db) => setDoc(c(db, C1, 'stats', 'pend'), { xp: 5 }));
    await assertFails(updateDoc(user(as('dele'), 'pend'), { status: 'active', probation: true }));
    await assertSucceeds(updateDoc(user(as('dele'), 'pend'), { status: 'active' }));
  });
  test('un code gardé de côté par un ancien délégué n\'ouvre rien (élève ou prof)', async () => {
    await raw((db) => setDoc(doc(db, 'invites', 'CACH-CACH'), { class_id: C1, role: 'student' }));
    const join = (role, code) => updateDoc(user(as('newbie'), 'newbie'), { class_id: C1, status: 'pending', role, invite_code: code });
    await assertFails(join('student', 'CACH-CACH'));
    await assertFails(join('teacher', 'UUUU-UUUU'));
    await assertSucceeds(join('teacher', 'TTTT-TTTT'));
  });
  test('rejoindre avec le code rangé dans join_codes (appli actuelle)', async () => {
    const go = (code) => { const db = as('newbie'); const b = writeBatch(db);
      b.set(doc(db, 'join_codes', 'newbie'), { code });
      b.update(user(db, 'newbie'), { class_id: C1, status: 'pending', role: 'student', invite_code: deleteField() }); return b.commit(); };
    await assertFails(go('ZZZZ-ZZZZ'));
    await assertSucceeds(go('AAAA-AAAA'));
  });

  test('pas encore validé : aucun message privé ni appel, dans aucun sens', async () => {
    await onProbation('pend');
    const pair = (a, b, by) => ({ members: [a, b], last_at: serverTimestamp(), last_by: by, updated_at: serverTimestamp(), blocked: [] });
    const room = (host, to) => ({ host, invited: [host, to], ringing: [to], in: [host], declined: [], video: false, state: 'open',
      rang_at: serverTimestamp(), created_at: serverTimestamp(), updated_at: serverTimestamp() });
    await assertFails(setDoc(c(as('pend'), C1, 'pairs', 'alice_pend'), pair('alice', 'pend', 'pend')));
    await assertFails(setDoc(c(as('pend'), C1, 'rooms', 'r1'), room('pend', 'alice')));
    await assertFails(setDoc(c(as('alice'), C1, 'pairs', 'alice_pend'), pair('alice', 'pend', 'alice')));
    // a conversation that exists already: closed too, but blocking stays possible
    await raw((db) => setDoc(c(db, C1, 'pairs', 'alice_pend'), { ...pair('alice', 'pend', 'alice'), last_at: Timestamp.now(), updated_at: Timestamp.now() }));
    const answer = () => addDoc(collection(as('pend'), 'classes', C1, 'pairs', 'alice_pend', 'pm'), { user_id: 'pend', ...enc, created_at: serverTimestamp() });
    await assertFails(answer());
    await assertSucceeds(updateDoc(c(as('pend'), C1, 'pairs', 'alice_pend'), { blocked: ['pend'], updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('pend'), C1, 'pairs', 'alice_pend'), { blocked: [], updated_at: serverTimestamp() }));
    await assertSucceeds(setDoc(c(as('alice'), C1, 'rooms', 'r2'), room('alice', 'pend')));
    const join = () => updateDoc(c(as('pend'), C1, 'rooms', 'r2'), { in: ['alice', 'pend'], ringing: [], updated_at: serverTimestamp() });
    await assertFails(join());
    await assertSucceeds(updateDoc(user(as('dele'), 'pend'), { probation: deleteField() }));
    await assertSucceeds(answer());
    await assertSucceeds(join());
  });

  test('pas encore validé : discute avec la classe et contacte les délégués, mais ne vote pas et ne publie rien pour la classe', async () => {
    await onProbation('pend');
    const counted = (col, id, data) => { const db = as('pend'); const b = writeBatch(db);
      b.set(c(db, C1, col, id), { by: 'pend', epoch: 1, ...enc, created_at: serverTimestamp(), ...data });
      b.set(c(db, C1, 'quota', 'pend'), { start: serverTimestamp(), files: 0, posts: 1, file: '', post: `${col}/${id}` }); return b.commit(); };
    const send = (id, extra = {}, col = 'messages') => { const db = as('pend'); const b = writeBatch(db);
      b.set(c(db, C1, col, id), { user_id: 'pend', epoch: 1, ...enc, pinned: false, created_at: serverTimestamp(), ...extra });
      b.set(c(db, C1, 'rate', 'pend'), { last: serverTimestamp(), id: `${col}/${id}` }); return b.commit(); };
    await raw(async (db) => {
      await setDoc(c(db, C1, 'messages', 'poll1'), { user_id: 'alice', epoch: 1, ...enc, pinned: false, kind: 'poll', created_at: Timestamp.now() });
      await setDoc(c(db, C1, 'awards', 'aw1'), { title: 'Le plus drôle', open: true, votes: {}, created_at: Timestamp.now() });
      await setDoc(c(db, C1, 'org', 'li1'), { kind: 'list', by: 'alice', claims: {}, epoch: 1, ...enc, created_at: Timestamp.now() });
      await setDoc(c(db, C1, 'surveys', 'su1'), { by: 'dele', open: true, anonymous: false, epoch: 1, ...enc, created_at: Timestamp.now() });
      await setDoc(c(db, C1, 'proposals', 'pr1'), { status: 'open', yes: 0, no: 0, abstain: 0, author_id: 'dele', deadline: Timestamp.fromMillis(Date.now() + 864e5), created_at: Timestamp.now() });
    });
    const vote = () => { const db = as('pend'); const b = writeBatch(db); b.set(c(db, C1, 'proposals', 'pr1', 'votes', 'pend'), { value: 1 }); b.update(c(db, C1, 'proposals', 'pr1'), { yes: increment(1) }); return b.commit(); };
    const important = {
      'proposition': vote,
      'sondage du chat': () => updateDoc(c(as('pend'), C1, 'messages', 'poll1'), { 'votes.pend': 1 }),
      'trophée': () => updateDoc(c(as('pend'), C1, 'awards', 'aw1'), { 'votes.pend': 'alice' }),
      'liste': () => updateDoc(c(as('pend'), C1, 'org', 'li1'), { 'claims.pend': [1] }),
      'questionnaire': () => setDoc(c(as('pend'), C1, 'surveys', 'su1', 'answers', 'pend'), { epoch: 1, ...enc, created_at: serverTimestamp() }),
      'devoir': () => counted('homework', 'h1', { due: '2027-01-10' }),
      'alerte': () => counted('alerts', 'a1', { kind: 'absent', slot_id: 's1', date: '2027-01-10' }),
      'cagnotte': () => counted('org', 'k1', { kind: 'kitty' }),
      'autocollant': () => counted('stickers', 's1', {}),
    };
    for (const [name, run] of Object.entries(important)) await assertFails(run()).catch(() => assert.fail(`permis avant validation : ${name}`));
    await assertFails(send('p1', { kind: 'poll' }));
    await assertFails(send('p2', { kind: 'alert' }, 'announcements'));
    await assertSucceeds(send('ok1'));   // discuter : oui
    await assertSucceeds(updateDoc(c(as('pend'), C1, 'messages', 'poll1'), { 'reactions.pend': '👍' }));
    // validé : tout s'ouvre
    await assertSucceeds(updateDoc(user(as('dele'), 'pend'), { probation: deleteField() }));
    for (const [name, run] of Object.entries(important)) {
      await raw((db) => deleteDoc(c(db, C1, 'quota', 'pend')));
      await assertSucceeds(run()).catch((e) => assert.fail(`refusé après validation : ${name} (${e.message.slice(0, 200)})`));
    }
  });

  test('anti-spam : le document de limitation nomme le message qu\'il autorise', async () => {
    const send = (ids, id, col = 'messages') => { const db = as('alice'); const b = writeBatch(db);
      ids.forEach((m) => b.set(c(db, C1, col, m), { user_id: 'alice', epoch: 1, ...enc, pinned: false, created_at: serverTimestamp() }));
      b.set(c(db, C1, 'rate', 'alice'), { last: serverTimestamp(), id }); return b.commit(); };
    await assertFails(send(['a1', 'a2'], 'messages/a1'));
    await assertFails(send(['a1'], 'messages/autre'));
    await assertFails(send(['a1'], 'x'.repeat(200)));
    await assertSucceeds(send(['a1'], 'messages/a1'));
  });

  test('les fichiers de la classe ne se listent pas (salle des profs comprise)', async () => {
    await assertFails(getDocs(collection(as('alice'), 'classes', C1, 'chunks')));
    await assertFails(getDocs(query(collection(as('alice'), 'classes', C1, 'chunks'), where('uploader', '==', 'prof'))));
    await assertSucceeds(getDoc(c(as('alice'), C1, 'chunks', 'f1_0')));
  });

  test('en sourdine, on ne réécrit pas ses messages récents', async () => {
    const edit = { iv: 'J'.repeat(16), ciphertext: 'D'.repeat(40), edited_at: serverTimestamp() };
    await assertSucceeds(updateDoc(c(as('alice'), C1, 'messages', 'm1'), edit));
    await raw((db) => updateDoc(user(db, 'alice'), { muted_until: Timestamp.fromMillis(Date.now() + 36e5) }));
    await assertFails(updateDoc(c(as('alice'), C1, 'messages', 'm1'), edit));
  });

  test('journal de modération : la trace d\'une suppression dit la vérité', async () => {
    const del = (entry, id = 'm1_del') => { const db = as('depu'); const b = writeBatch(db);
      b.update(c(db, C1, 'messages', 'm1'), { deleted_at: serverTimestamp(), deleted_by: 'depu', pinned: false });
      b.set(c(db, C1, 'modlog', id), { action: 'delete', target: 'alice', channel: 'messages', detail: '', by: 'depu', at: serverTimestamp(), ...entry }); return b.commit(); };
    await assertFails(del({ action: 'slow' }));
    await assertFails(del({ target: 'bob' }));
    await assertFails(del({ channel: 'announcements' }));
    await assertSucceeds(del({}));
  });
  test('épingler puis désépingler laisse à chaque fois une trace à jour', async () => {
    const pin = (pinned, withLog = true) => { const db = as('dele'); const b = writeBatch(db);
      b.update(c(db, C1, 'messages', 'm1'), { pinned });
      if (withLog) b.set(c(db, C1, 'modlog', 'm1_pin'), { action: pinned ? 'pin' : 'unpin', target: 'alice', channel: 'messages', detail: '', by: 'dele', at: serverTimestamp() });
      return b.commit(); };
    await assertSucceeds(pin(true));
    await assertFails(pin(false, false));
    await assertSucceeds(pin(false));
  });

  test('une classe ne peut pas avoir un identifiant piégé', async () => {
    const create = (cid, code) => { const db = as('newbie'); const b = writeBatch(db);
      b.set(c(db, cid), { name: 'Terminale', invite_code: code, key_epoch: 1, created_by: 'newbie', created_at: serverTimestamp() });
      b.set(doc(db, 'invites', code), { class_id: cid });
      b.update(user(db, 'newbie'), { class_id: cid, status: 'active', role: 'delegate' }); return b.commit(); };
    await assertFails(create('bad.class', 'CCCC-CCC1'));
    await assertSucceeds(create('N'.repeat(20), 'CCCC-CCC2'));
  });

  test('petites limites : un pseudo par compte, minuteur, listes, « écrire au créateur »', async () => {
    await assertFails(setDoc(doc(as('alice'), 'usernames', 'alice2'), { uid: 'alice' }));
    await raw(async (db) => {
      await setDoc(c(db, C1, 'org', 'l9'), { kind: 'list', by: 'alice', claims: {}, epoch: 1, ...enc, created_at: Timestamp.now() });
      await setDoc(doc(db, 'feedback_rate', 'alice'), { last: Timestamp.now() });
    });
    await assertFails(updateDoc(c(as('bob'), C1, 'org', 'l9'), { 'claims.bob': ['x'.repeat(5000)] }));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'org', 'l9'), { 'claims.bob': [3] }));
    await assertFails(deleteDoc(doc(as('alice'), 'feedback_rate', 'alice')));
    const room = { by: 'alice', focus: 25, pause: 5, rounds: 4, start: Date.now(), updated_at: serverTimestamp() };
    await assertFails(setDoc(c(as('alice'), C1, 'study_room', 'current'), { ...room, people: { alice: 'x'.repeat(1000) } }));
    await assertSucceeds(setDoc(c(as('alice'), C1, 'study_room', 'current'), { ...room, people: { alice: true } }));
    await assertFails(updateDoc(c(as('bob'), C1, 'study_room', 'current'), { 'people.bob': 'x'.repeat(1000), updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(c(as('bob'), C1, 'study_room', 'current'), { 'people.bob': true, updated_at: serverTimestamp() }));
  });
  test('un remplacement de délégué ne peut pas être préparé à l\'avance', async () => {
    const far = Timestamp.fromMillis(Date.now() + 900 * 864e5);
    const start = (id, extra) => { const db = as(id); const b = writeBatch(db);
      b.set(doc(db, 'usernames', id), { uid: id });
      b.set(user(db, id), { username: id, display_name: id, color: '#7c5cff', public_key: 'k'.repeat(120), role: 'student', status: 'none', class_id: null, created_at: serverTimestamp(), ...extra });
      return b.commit(); };
    await assertFails(start('ruse', { acting_until: far }));
    await assertFails(start('ruse', { probation: true }));
    await assertSucceeds(start('ruse', {}));
    await raw((db) => updateDoc(user(db, 'bob'), { acting_until: far }));   // an account made before
    await assertFails(updateDoc(user(as('dele'), 'bob'), { role: 'deputy' }));
    await raw((db) => updateDoc(user(db, 'bob'), { acting_until: Timestamp.fromMillis(Date.now() - 864e5) }));
    await assertSucceeds(updateDoc(user(as('dele'), 'bob'), { role: 'deputy' }));
  });
});
