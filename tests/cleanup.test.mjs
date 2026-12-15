// Ménage du jour (server/cleanup.mjs) joué sur l'émulateur Firestore : ce qui est promis effacé l'est, et rien d'autre.
// Lancer : npm run test:migration
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { connect } = await import('../server/migrate-securite.mjs');
const { dailyCleanup } = await import('../server/cleanup.mjs');
const { Timestamp } = createRequire(new URL('../server/package.json', import.meta.url))('firebase-admin/firestore');
const { db } = connect('demo-classconnect');
const NOW = Date.now();
const ago = (days) => Timestamp.fromMillis(NOW - days * 864e5);
const exists = async (p) => (await db.doc(p).get()).exists;

test('ménage du jour', async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'uniquement sur l\'émulateur');
  const docs = {
    'users/ana': { username: 'ana' }, 'users/ben': { username: 'ben' }, 'classes/k': { name: 'K' },
    // messages
    'classes/k/messages/normal': { created_at: ago(400) },
    'classes/k/messages/suppr_recent': { deleted_at: ago(31) },          // laissé une semaine aux appareils des membres
    'classes/k/messages/suppr_vieux': { deleted_at: ago(38) },
    'classes/k/announcements/eph_vieux': { expire_at: ago(38) },
    'classes/k/messages/eph_hier': { expire_at: ago(1) },
    'classes/k/reports/fini': { expire_at: ago(0.1) }, 'classes/k/reports/encours': { expire_at: ago(-5) },
    // appels
    'classes/k/rooms/vieux': { created_at: ago(31) }, 'classes/k/rooms/vieux/links/l': { from: 'ana' }, 'classes/k/rooms/vieux/links/l/ice/i': { from: 'ana' },
    'classes/k/rooms/recent': { created_at: ago(2) }, 'classes/k/calls/vieux': { created_at: ago(40) }, 'classes/k/calls/vieux/ice/i': { from: 'ana' },
    // comptes supprimés (zoe) et présents
    'push_tokens/t1': { uid: 'zoe' }, 'push_tokens/t2': { uid: 'ana' }, 'theme_votes/zoe': { choice: 'x' }, 'theme_votes/ana': { choice: 'x' },
    'feedback_rate/zoe': { last: ago(1) }, 'classes/k/rate/zoe': { last: ago(1) }, 'classes/k/rate/ana': { last: ago(1) },
    'classes/k/council/T1_zoe': { student_id: 'zoe' }, 'classes/k/council/T1_ana': { student_id: 'ana' },
    'classes/k/pairs/ana_zoe': { members: ['ana', 'zoe'] }, 'classes/k/pairs/ana_zoe/pm/m': { user_id: 'ana' },
    'classes/k/pairs/ana_ben': { members: ['ana', 'ben'] }, 'classes/k/pairs/ana_ben/pm/m': { user_id: 'ana' },
  };
  await Promise.all(Object.entries(docs).map(([p, d]) => db.doc(p).set(d)));
  assert.deepEqual(await dailyCleanup(db, NOW), { messages: 2, signalements: 1, appels: 2, restes: 6 });
  const gone = ['classes/k/messages/suppr_vieux', 'classes/k/announcements/eph_vieux', 'classes/k/reports/fini',
    'classes/k/rooms/vieux', 'classes/k/rooms/vieux/links/l', 'classes/k/rooms/vieux/links/l/ice/i', 'classes/k/calls/vieux', 'classes/k/calls/vieux/ice/i',
    'push_tokens/t1', 'theme_votes/zoe', 'feedback_rate/zoe', 'classes/k/rate/zoe', 'classes/k/council/T1_zoe', 'classes/k/pairs/ana_zoe', 'classes/k/pairs/ana_zoe/pm/m'];
  for (const p of Object.keys(docs)) assert.equal(await exists(p), !gone.includes(p), p);
  // une seule fois par jour, quel que soit le serveur
  assert.equal(await dailyCleanup(db, NOW), null);
});

test('aucun membre chargé : personne n\'est pris pour un compte supprimé', async () => {
  for (const u of (await db.collection('users').get()).docs) await u.ref.delete();
  await dailyCleanup(db, NOW + 864e5);
  assert.equal(await exists('push_tokens/t2'), true);
  assert.equal(await exists('classes/k/pairs/ana_ben'), true);
});
