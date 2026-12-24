// Notification server helpers: device clock, quiet hours, A/B weeks and the morning summary.
// Run: node --test tests/server.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockIn, inQuiet, weekLetter, digestText } from '../server/clock.mjs';
import { membersChanges, tokenAllowed, sendAll, extraTokens, newRequests } from '../server/members.mjs';

const C1 = 'a'.repeat(20);
const C2 = 'b'.repeat(20);

test('liste des membres (règles de la base temps réel) : ajouts, rôles, départs', () => {
  const users = new Map([
    ['a', { class_id: C1, status: 'active', role: 'student' }], ['b', { class_id: C1, status: 'active', role: 'teacher' }],
    ['d', { class_id: C2, status: 'active', role: 'delegate' }], ['e', { class_id: null, status: 'active', role: 'student' }],
  ]);
  assert.deepEqual(membersChanges(null, users), { [`members/${C1}/a`]: 'student', [`members/${C1}/b`]: 'teacher', [`members/${C2}/d`]: 'delegate' });
  assert.deepEqual(membersChanges({ [C1]: { a: 'student', b: 'student', d: 'student', x: 'student' }, [C2]: { d: 'delegate' } }, users), {
    [`members/${C1}/b`]: 'teacher', [`members/${C1}/d`]: null, [`presence/${C1}/d`]: null, [`members/${C1}/x`]: null, [`presence/${C1}/x`]: null,
  });
  assert.deepEqual(membersChanges({ [C1]: { a: 'student', b: 'teacher' }, [C2]: { d: 'delegate' } }, users), {});
  // Encore affiché en ligne dans une classe quittée : effacé, sans toucher aux vrais membres.
  assert.deepEqual(membersChanges({ [C1]: { a: 'student', b: 'teacher' }, [C2]: { d: 'delegate' } }, users, { [C1]: { a: true, d: true, z: true } }), {
    [`presence/${C1}/d`]: null, [`presence/${C1}/z`]: null,
  });
});

test('notifications : plus rien vers les appareils d\'une session fermée', () => {
  assert.equal(tokenAllowed({ at: 100 }, {}), true);              // jamais utilisé : comme avant
  assert.equal(tokenAllowed({}, undefined), true);
  assert.equal(tokenAllowed({ at: 100 }, { sessions_after: 200 }), false);
  assert.equal(tokenAllowed({ at: 250 }, { sessions_after: 200 }), true);
});

test('horloge de l\'appareil selon son fuseau', () => {
  const d = new Date('2026-09-25T05:30:00Z');   // vendredi, 7 h 30 à Paris (heure d'été)
  assert.deepEqual(clockIn('Europe/Paris', d), { ymd: '2026-09-25', minutes: 450, day: 4 });
  assert.equal(clockIn('America/Martinique', d).ymd, '2026-09-25');
  assert.equal(clockIn('America/Martinique', d).minutes, 90);
  assert.equal(clockIn('Pas/UnFuseau', d).minutes, 450);   // fuseau inconnu → Paris
});

test('heures calmes, y compris à cheval sur minuit', () => {
  const at = (h, m = 0) => new Date(Date.UTC(2026, 0, 15, h - 1, m));   // heure de Paris en hiver (UTC+1)
  const night = { quiet: { from: 22 * 60, to: 7 * 60 }, tz: 'Europe/Paris' };
  assert.equal(inQuiet(night, at(23)), true);
  assert.equal(inQuiet(night, at(3)), true);
  assert.equal(inQuiet(night, at(7)), false);
  assert.equal(inQuiet(night, at(12)), false);
  const lesson = { quiet: { from: 8 * 60, to: 12 * 60 }, tz: 'Europe/Paris' };
  assert.equal(inQuiet(lesson, at(9, 30)), true);
  assert.equal(inQuiet(lesson, at(12)), false);
  assert.equal(inQuiet({ quiet: null, tz: 'Europe/Paris' }, at(3)), false);
});

test('semaines A et B', () => {
  assert.equal(weekLetter('2026-09-07', '2026-09-07'), 'A');
  assert.equal(weekLetter('2026-09-07', '2026-09-11'), 'A');   // même semaine
  assert.equal(weekLetter('2026-09-07', '2026-09-14'), 'B');
  assert.equal(weekLetter('2026-09-09', '2026-09-21'), 'A');   // référence en milieu de semaine
  assert.equal(weekLetter('2026-09-07', '2026-08-31'), 'B');   // avant la référence
  assert.equal(weekLetter(null, '2026-09-07'), null);
});

test('résumé du matin', () => {
  const slots = [
    { id: 's1', day: 4, start_at: '10:00', subject: 'SVT' },
    { id: 's2', day: 4, start_at: '08:00', subject: 'Maths' },
    { id: 's3', day: 4, start_at: '14:00', subject: 'Anglais', week: 'B' },
    { id: 's4', day: 0, start_at: '08:00', subject: 'Histoire' },
  ];
  const text = digestText({ slots, events: [{ title: 'Contrôle de SVT' }], alerts: [{ kind: 'absent', slot_id: 's1' }], day: 4, week: 'A' });
  assert.equal(text, '📚 2 cours · début à 08h00 (Maths)\n🚫 Prof absent : SVT\n📅 Contrôle de SVT');
  assert.match(digestText({ slots, events: [], alerts: [], day: 4, week: 'B' }), /^📚 3 cours/);
  assert.equal(digestText({ slots, events: [], alerts: [], day: 5, week: 'A' }), null);   // samedi : rien
});

test('une classe à l\'identifiant piégé ne bloque pas les listes des autres', () => {
  const users = new Map([['a', { class_id: C1, status: 'active', role: 'student' }], ['z', { class_id: 'bad.class', status: 'active', role: 'delegate' }]]);
  assert.deepEqual(membersChanges(null, users), { [`members/${C1}/a`]: 'student' });
});

test('notifications : par groupes de 500, un groupe refusé n\'arrête pas les autres et ne fait oublier aucun appareil', async () => {
  const sizes = [];
  const res = await sendAll(Array.from({ length: 1100 }, (_, i) => i), async (part) => {
    sizes.push(part.length);
    if (sizes.length === 2) throw Object.assign(new Error('x'), { code: 'messaging/invalid-argument' });
    return { responses: part.map(() => ({ success: true })) };
  });
  assert.deepEqual(sizes, [500, 500, 100]);
  assert.equal(res.successCount, 600);
  assert.equal(res.responses.length, 1100);
  assert.equal(res.responses[600].error.code, undefined);
});

test('notifications : 10 appareils au plus par personne, les plus récents', () => {
  const tokens = new Map(Array.from({ length: 12 }, (_, i) => [`t${i}`, { uid: 'a', at: i }]));
  tokens.set('b1', { uid: 'b', at: 0 });
  assert.deepEqual(extraTokens(tokens).sort(), ['t0', 't1']);
});

test('demandes d\'entrée : chaque demande est annoncée une seule fois aux délégués de sa classe', () => {
  const users = new Map([['d', { class_id: C1, role: 'delegate' }], ['e', { class_id: C2, role: 'delegate' }], ['s', { class_id: C1, role: 'student' }]]);
  const pending = new Map([['p1', { class_id: C1 }], ['p2', { class_id: C1 }]]);
  const first = newRequests(pending, users);
  assert.deepEqual([...first.byClass], [[C1, { count: 2, delegates: ['d'] }]]);
  assert.equal(newRequests(pending, users, first.told).byClass.size, 0);
  assert.deepEqual(newRequests(new Map(), users, first.told).told, []);
});
