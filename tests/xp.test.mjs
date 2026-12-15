// XP (stats.js / daily.js) : plafonds par jour, délais, « une seule fois », jours et semaines (heure d'été), et des
// écritures toujours acceptées par les règles (miroir JS de match /stats dans firestore.rules, vérifié contre le fichier).
// Lancer : node --test tests/xp.test.mjs   (aucun émulateur, aucun réseau)
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';

process.env.TZ = 'Europe/Paris';   // les élèves sont en France : c'est là que l'heure d'été posait problème
const { window, document } = parseHTML('<!doctype html><html><head></head><body><div class="toasts"></div><div class="modal-root"></div></body></html>');
Object.assign(globalThis, {
  window, document, Node: window.Node, HTMLElement: window.HTMLElement, matchMedia: () => ({ matches: true }),
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, location: new URL('http://localhost:5173/'),
});
window.matchMedia = globalThis.matchMedia;

const daily = await import('../public/js/daily.js');
const stats = await import('../public/js/stats.js');
const { RULES, LIMITS, judge, prepare, newLedger, planWrite, classifyMessage, qotdAnswer } = stats;
const { dayIndex, weekIndex, utcDay, questionOfDay, challengesOfWeek } = daily;
after(() => setTimeout(() => process.exit(process.exitCode || 0), 100));   // Firebase garde des connexions ouvertes

const M = 864e5;
const RULES_TEXT = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'firestore.rules'), 'utf8');

// ------------------------------------------------------------ miroir JS de match /stats/{userId} (firestore.rules)
// counted(): ('messages' in ch ? paid(n, c, o, b, 'messages', <weight>, <daily cap>) : 0) + …
const PAID = [...RULES_TEXT.matchAll(/\('(\w+)' in ch \? paid\(n, c, o, b, '\1', (\d+), (\d+)\) : 0\)/g)];
const CAPS = Object.fromEntries(PAID.map((m) => [m[1], Number(m[3])]));
const WEIGHTS = Object.fromEntries(PAID.map((m) => [m[1], Number(m[2])]));
/** Kinds of activities counted, and badges added, by one write at most (Firestore's 1 000 expressions per request). */
const KINDS = Number(RULES_TEXT.match(/ch\.size\(\) <= (\d+) &&/)[1]);
const NEW_BADGES = Number(RULES_TEXT.match(/nb\.size\(\) == (\d+) && earned\(/)[1]);
const KEYS = Object.keys(CAPS);
const BADGE_IDS = ['first', 'chatty', 'legend', 'voice', 'react', 'voter', 'thinker', 'kind', 'reviser', 'gamer', 'memory', 'focus',
  'streak7', 'streak30', 'xp1000', 'xp10000'];
/** Badge thresholds of badgesOk() in firestore.rules: { chatty: { counter: 'messages', min: 30 }, streak7: { field: 'best_streak', min: 7 }… } */
const BADGE_MIN = Object.fromEntries([...RULES_TEXT.matchAll(/\(!\('(\w+)' in b\) \|\| (?:t\.get\('(\w+)', 0\)|d\.(\w+)) >= (\d+)\)/g)]
  .map((m) => [m[1], { counter: m[2], field: m[3], min: Number(m[4]) }]));
const FIELDS = ['xp', 'streak', 'best_streak', 'last_day', 'week', 'w', 'total', 'today', 'badges', 'xp_day', 'day_xp'];
/** The rules at server time `now` (ms): create(d) / update(o, d) give '' when accepted, otherwise the failing part. */
function rulesAt(now) {
  const nearToday = (x) => (x + 18261) * M <= now && now < (x + 18264) * M;
  const ahead = (x) => (x + 18261) * M > now;
  const weekAhead = (w) => (7 * w + 18259) * M > now;
  const count = (v) => Number.isInteger(v) && v >= 0;
  const k = (m, name) => m?.[name] ?? 0;
  const isMap = (m) => !!m && typeof m === 'object' && !Array.isArray(m);
  const counters = (m) => isMap(m) && Object.keys(m).every((x) => KEYS.includes(x));
  // only the badge this write adds is checked (one at most)
  const badgesOk = (d, old) => {
    const b = d.badges;
    const value = (r) => (r.counter ? k(d.total, r.counter) : d[r.field]);
    const added = [...new Set(b)].filter((x) => !old.includes(x));
    return Array.isArray(b) && b.length <= 16 && b.every((x) => BADGE_IDS.includes(x)) && added.length <= NEW_BADGES
      && added.every((x) => value(BADGE_MIN[x]) >= BADGE_MIN[x].min);
  };
  const shape = (d, old) => Object.keys(d).every((x) => FIELDS.includes(x))
    && count(d.xp) && count(d.streak) && count(d.best_streak) && count(d.last_day) && count(d.week)
    && count(d.xp_day) && count(d.day_xp) && d.xp <= 10000000 && d.day_xp <= 1000 && d.streak <= d.best_streak
    && !ahead(d.last_day) && !ahead(d.xp_day) && !weekAhead(d.week)
    && counters(d.w) && counters(d.total) && isMap(d.today) && badgesOk(d, old);
  // The activities whose total changed (KINDS at most): +1 or more, the count of the day follows within its cap; the
  // count of the day of the others does not change. 'paid': what they are worth is more than the XP gained.
  const todayOk = (d, o, gain) => {
    const ot = o.total ?? {};
    const bt = d.xp_day === (o.xp_day ?? 0) ? (o.today ?? {}) : {};
    const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((x) => a[x] !== b[x]);
    const ch = changed(d.total, ot);
    if (ch.length > KINDS || changed(d.today, bt).some((x) => !ch.includes(x))) return 'today';
    let worth = 0;
    for (const t of ch) {
      const inc = k(d.total, t) - k(ot, t);
      if (!KEYS.includes(t) || !Number.isInteger(k(d.total, t)) || inc <= 0 || k(d.today, t) - k(bt, t) !== inc
        || k(d.today, t) > CAPS[t]) return 'today';
      worth += inc * WEIGHTS[t];
    }
    return worth <= gain ? '' : 'paid';
  };
  const xpOk = (d, o) => {
    const gain = d.xp - o.xp;
    const od = o.xp_day ?? 0;
    return gain >= 0 && gain <= 300
      && ((d.xp_day === od && d.day_xp === (o.day_xp ?? 0) + gain) || ((d.xp_day > od || ahead(od)) && nearToday(d.xp_day) && d.day_xp === gain));
  };
  const dayOk = (d, o) => (d.last_day === o.last_day && d.streak === o.streak && d.best_streak === o.best_streak)
    || ((d.last_day > o.last_day || ahead(o.last_day)) && nearToday(d.last_day)
      && ((d.last_day === o.last_day + 1 && d.streak === o.streak + 1) || (d.last_day !== o.last_day + 1 && d.streak === 1))
      && ((d.streak > o.best_streak && d.best_streak === d.streak) || (d.streak <= o.best_streak && d.best_streak === o.best_streak)));
  const weekOk = (d, o) => d.week >= o.week || weekAhead(o.week);
  const first = (checks) => checks.find(([, ok]) => !ok)?.[0] || '';
  return {
    create: (d) => {
      const t = todayOk(d, { xp_day: -1 }, d.xp);
      return first([['shape', shape(d, [])], ['xp<=100', d.xp <= 100], ['day_xp', d.day_xp === d.xp],
        ['xp_day', nearToday(d.xp_day)], ['best', d.best_streak <= 1], ['last_day', d.last_day === 0 || nearToday(d.last_day)],
        ['today', t !== 'today'], ['paid', t !== 'paid']]);
    },
    update: (o, d) => {
      const t = todayOk(d, o, d.xp - o.xp);
      return first([['shape', shape(d, o.badges ?? [])], ['xp', xpOk(d, o)], ['day', dayOk(d, o)], ['week', weekOk(d, o)],
        ['today', t !== 'today'], ['paid', t !== 'paid']]);
    },
  };
}
/** Server time (ms) at noon UTC of day number `day`, and the matching { day, week, uday } of a device in France. */
const noon = (day) => (day + 18262) * M + M / 2;
const at = (day) => ({ day, week: Math.floor((day + 2) / 7), uday: day });
/** One write by the app: plan on the server copy, check the rules, store it. */
function commit(cur, pending, day, now = noon(day)) {
  const plan = planWrite(cur, pending, at(day));
  if (plan.write) {
    const why = cur ? rulesAt(now).update(cur, plan.doc) : rulesAt(now).create(plan.doc);
    assert.equal(why, '', `refusé par les règles (${why}) : ${JSON.stringify(plan.doc)}`);
  }
  const left = { ...pending };
  for (const t of Object.keys(RULES)) {
    left[t] = (left[t] || 0) - (plan.used[t] || 0) - (plan.dropped[t] || 0);
    assert.ok(left[t] >= 0);
    if (!left[t]) delete left[t];
  }
  return { plan, doc: plan.write ? plan.doc : cur, left };
}
const sum = (m) => Object.values(m || {}).reduce((s, v) => s + v, 0);

// ------------------------------------------------------------ tests
describe('règles et appli parlent des mêmes chiffres', () => {
  test('plafonds par jour et poids XP identiques dans firestore.rules et stats.js', () => {
    assert.deepEqual(CAPS, Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, r.cap])));
    assert.deepEqual(WEIGHTS, Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, r.xp])));
  });
  test('seuils des badges identiques dans firestore.rules (badgesOk) et stats.js (BADGES)', () => {
    assert.deepEqual(Object.keys(BADGE_MIN).sort(), [...BADGE_IDS].sort());
    assert.deepEqual(stats.BADGES.map((b) => b.id).sort(), [...BADGE_IDS].sort());
    for (const b of stats.BADGES) {
      const r = BADGE_MIN[b.id];
      const facts = (v) => (r.counter ? [{ [r.counter]: v }, {}] : [{}, { [r.field]: v }]);
      assert.equal(b.ok(...facts(r.min)), true, `${b.id} à ${r.min}`);
      assert.equal(b.ok(...facts(r.min - 1)), false, `${b.id} à ${r.min - 1}`);
    }
  });
  test('chaque façon de gagner de l\'XP compte au plus 2 fois par jour (la question du jour : 1 fois)', () => {
    for (const [t, r] of Object.entries(RULES)) assert.ok(r.cap >= 1 && r.cap <= 2, t);
    assert.equal(RULES.qotd.cap, 1);
  });
  test('limites par écriture, à la création, par jour et délai entre deux écritures', () => {
    assert.match(RULES_TEXT, new RegExp(`gain <= ${LIMITS.write}\\b`));
    assert.match(RULES_TEXT, new RegExp(`d\\.day_xp <= ${LIMITS.day}\\b`));
    assert.equal(KINDS, LIMITS.kinds, 'sortes d\'activités par écriture');
    assert.equal(NEW_BADGES, LIMITS.badges, 'nouveaux badges par écriture');
    assert.match(RULES_TEXT, new RegExp(`request\\.resource\\.data\\.xp <= ${LIMITS.create}\\b`));
    const secs = Number(RULES_TEXT.match(/updated_at \+ duration\.value\((\d+), 's'\)/)[1]);
    assert.ok(LIMITS.gap > secs * 1000);
  });
  test('une journée légitime au maximum reste sous la limite de 1 000 XP du serveur', () => {
    const acts = Object.values(RULES).reduce((s, r) => s + r.xp * r.cap, 0);
    const best = acts + LIMITS.visit + LIMITS.streakBonus + 3 * LIMITS.challenge;
    assert.ok(best <= LIMITS.day, `${best}`);
  });
});

describe('jours et semaines (heure d\'été, horloge du serveur)', () => {
  test('un jour de plus à chaque minuit toute l\'année, même aux changements d\'heure', () => {
    let prev = null;
    for (let d = new Date(2026, 0, 1, 12); d.getFullYear() < 2028; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) {
      const i = dayIndex(d);
      assert.equal(dayIndex(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 30)), i);
      assert.equal(dayIndex(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 30)), i);
      if (prev != null) assert.equal(i, prev + 1, d.toDateString());
      prev = i;
    }
  });
  test('les dates piégées de l\'audit (E18)', () => {
    assert.equal(dayIndex(new Date(2026, 2, 30, 8)) - dayIndex(new Date(2026, 2, 29, 8)), 1);    // passage à l'heure d'été
    assert.equal(dayIndex(new Date(2026, 9, 26, 8)) - dayIndex(new Date(2026, 9, 25, 8)), 1);    // retour à l'heure d'hiver
    assert.equal(weekIndex(new Date(2026, 5, 1, 8)), weekIndex(new Date(2026, 5, 7, 20)));       // lundi → dimanche : même semaine
    assert.equal(weekIndex(new Date(2026, 5, 8, 0, 10)), weekIndex(new Date(2026, 5, 7, 23, 50)) + 1);   // nouvelle semaine le lundi
    assert.equal(dayIndex(new Date(2026, 11, 7, 10)), 2532);
    assert.equal(utcDay(Date.UTC(2026, 11, 10, 12)), 2535);
  });
  test('les semaines changent le lundi, toute l\'année', () => {
    for (let d = new Date(2026, 0, 2, 12); d.getFullYear() < 2027; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) {
      const before = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
      assert.equal(weekIndex(d) !== weekIndex(before), d.getDay() === 1, d.toDateString());
    }
  });
  test('en hiver, la nouvelle formule donne le même jour que l\'ancienne : le déploiement ne décale personne', () => {
    const old = (d) => Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(2020, 0, 1)) / 864e5);
    for (let day = 1; day <= 31; day++) {
      const d = new Date(2026, 11, day, 15);
      assert.equal(dayIndex(d), old(d));
    }
  });
  test('le jour suit l\'horloge du serveur quand elle est connue', () => {
    daily.setServerOffset(2 * M);
    try {
      assert.equal(dayIndex(), dayIndex(new Date(Date.now() + 2 * M)));
      assert.equal(utcDay(), Math.floor((Date.now() + 2 * M) / M) - 18262);
      assert.equal(daily.questionOfTheDay(), questionOfDay(dayIndex()));
    } finally { daily.setServerOffset(0); }
    daily.setServerOffset(Number.NaN);
    assert.equal(daily.serverOffset(), 0);
  });
});

describe('messages du chat : ce qui rapporte', () => {
  test('vrais messages seulement', () => {
    assert.equal(classifyMessage({ t: 'text', text: 'salut !' }), 'messages');
    assert.equal(classifyMessage({ t: 'text', text: ' o k ' }), null);                 // moins de 3 caractères
    assert.equal(classifyMessage({ t: 'text', text: '👍👍👍' }), 'messages');
    assert.equal(classifyMessage({ t: 'text', text: 'transféré', fwd: { user_id: 'x' } }), null);
    assert.equal(classifyMessage({ t: 'text', text: '🎡 La roue a choisi : Léa !' }), null);
    for (const t of ['sticker', 'gif', 'game', 'quiz', 'alert']) assert.equal(classifyMessage({ t }), null, t);
    assert.equal(classifyMessage({ t: 'audio', file: { duration: 1.5 } }), null);
    assert.equal(classifyMessage({ t: 'audio', file: { duration: 4 } }), 'voice');
    assert.equal(classifyMessage({ t: 'audio', file: { duration: 4 }, fwd: { user_id: 'x' } }), null);   // E6
    assert.equal(classifyMessage({ t: 'image', file: {} }), 'messages');
    assert.equal(classifyMessage({ t: 'poll', poll: {} }), 'messages');
    assert.equal(classifyMessage(null), null);
  });
  test('prepare : ancienne forme, objet, message entier (le texte n\'est pas gardé dans le type)', () => {
    assert.deepEqual(prepare('cards'), { type: 'cards' });
    assert.deepEqual(prepare('votes', { key: 'm1', own: false }), { type: 'votes', key: 'm1', own: false });
    assert.equal(prepare({ type: 'reactions', key: 'm1' }).key, 'm1');
    const ev = prepare({ type: 'messages', key: 'm2', payload: { t: 'audio', file: { duration: 3 } } });
    assert.equal(ev.type, 'voice');
    assert.equal(ev.duration, 3);
    assert.equal(ev.payload, undefined);
    assert.equal(prepare({ type: 'messages', payload: { t: 'sticker' } }), null);
    assert.equal(prepare('hack'), null);
    assert.equal(prepare(null), null);
    assert.equal(prepare(42), null);
  });
});

describe('plafonds, délais et « une seule fois » (judge)', () => {
  const T = Date.UTC(2026, 11, 10, 9);
  const D = 2535;
  test('messages : 8 s entre deux, plafond par jour, puis ça repart le lendemain', () => {
    const { cap } = RULES.messages;
    const l = newLedger();
    assert.equal(judge(l, prepare('messages', { text: 'premier message' }), T, D), null);
    assert.equal(judge(l, prepare('messages', { text: 'trop rapide' }), T + 5000, D), 'cooldown');
    for (let i = 1; i < cap; i++) assert.equal(judge(l, prepare('messages', { text: `message ${i}` }), T + i * 8000, D), null, `${i}`);
    assert.equal(judge(l, prepare('messages', { text: 'un de trop' }), T + (cap + 1) * 8000, D), 'cap');
    assert.equal(judge(l, prepare('messages', { text: 'le lendemain' }), T + M, D + 1), null);
    assert.equal(l.pending.messages, cap + 1);
  });
  test('messages : trop courts, répétés, ou déjà comptés', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare('messages', { text: 'k' }), T, D), 'short');
    assert.equal(judge(l, prepare('messages', { key: 'm1', text: 'Salut la classe' }), T, D), null);
    assert.equal(judge(l, prepare('messages', { key: 'm2', text: '  salut LA classe ' }), T + 10000, D), 'repeat');
    assert.equal(judge(l, prepare('messages', { key: 'm1', text: 'autre chose' }), T + 20000, D), 'dup');
    assert.equal(judge(l, prepare({ type: 'messages', key: 'm3', payload: { t: 'text', text: 'ok' } }) ?? { type: 'x' }, T + 30000, D), 'type');
    assert.equal(l.sig.length > 0 && !JSON.stringify(l).includes('salut'), true);   // seule une empreinte reste, pas le texte
  });
  test('réactions : pas sur ses propres messages, pas en changeant d\'emoji, une fois par message (E8)', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'reactions', key: 'm1', own: true }), T, D), 'own');
    assert.equal(judge(l, prepare({ type: 'reactions', key: 'm1', first: false }), T, D), 'again');
    assert.equal(judge(l, prepare({ type: 'reactions', key: 'm1', first: true }), T, D), null);
    assert.equal(judge(l, prepare({ type: 'reactions', key: 'm1', first: true }), T + 60000, D), 'dup');   // retirer puis remettre
    assert.equal(judge(l, prepare({ type: 'reactions', key: 'm2' }), T + 1000, D), 'cooldown');
    for (let i = 0; i < RULES.reactions.cap - 1; i++) assert.equal(judge(l, prepare({ type: 'reactions', key: `r${i}` }), T + (i + 1) * 3000, D), null);
    assert.equal(judge(l, prepare({ type: 'reactions', key: 'r99' }), T + 100 * 3000, D), 'cap');
  });
  test('sondages : premier vote seulement, pas sur son propre sondage (E4)', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'votes', key: 'p1', own: true }), T, D), 'own');
    assert.equal(judge(l, prepare({ type: 'votes', key: 'p1', first: false }), T, D), 'again');
    assert.equal(judge(l, prepare({ type: 'votes', key: 'p1' }), T, D), null);
    assert.equal(judge(l, prepare({ type: 'votes', key: 'p1' }), T + 10000, D), 'dup');   // A → B → A
  });
  test('question du jour : une vraie réponse, une fois par jour (E3)', () => {
    const l = newLedger();
    const q = questionOfDay(D);
    const prefix = `💬 Question du jour : « ${q} » — `;
    assert.equal(qotdAnswer(`${prefix}la pizza bien sûr`, [q]), true);
    assert.equal(qotdAnswer(`${prefix}oui`, [q]), false);
    assert.equal(qotdAnswer('💬 Question du jour : spam spam spam spam', [q]), false);
    assert.equal(judge(l, prepare('qotd', { text: `${prefix}ok` }), T, D), 'short');
    assert.equal(judge(l, prepare('qotd', { text: `${prefix}la pizza du vendredi midi` }), T, D), null);
    assert.equal(judge(l, prepare('qotd', { text: `${prefix}une autre réponse encore plus longue` }), T + 60000, D), 'dup');
    assert.equal(judge(l, prepare('qotd', { text: `💬 Question du jour : « ${questionOfDay(D + 1)} » — demain je réponds encore` }), T + M, D + 1), null);
    assert.equal(judge(l, prepare('qotd'), T + 2 * M, D + 2), null);    // ancien appel sans texte : une fois par jour aussi
    assert.equal(judge(l, prepare('qotd'), T + 2 * M + 1000, D + 2), 'dup');
  });
  test('compliments : plafond par jour, un par personne, une minute entre deux (E9)', () => {
    const { cap } = RULES.compliments;
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'compliments', to: 'bob' }), T, D), null);
    assert.equal(judge(l, prepare({ type: 'compliments', to: 'lea' }), T + 10000, D), 'cooldown');
    assert.equal(judge(l, prepare({ type: 'compliments', to: 'bob' }), T + 70000, D), 'dup');
    assert.equal(judge(l, prepare({ type: 'compliments', to: 'lea' }), T + 70000, D), null);
    for (let i = 2; i < cap; i++) assert.equal(judge(l, prepare({ type: 'compliments', to: `p${i}` }), T + 70000 * i, D), null);
    assert.equal(judge(l, prepare({ type: 'compliments', to: 'zoe' }), T + 70000 * (cap + 1), D), 'cap');
    assert.equal(judge(l, prepare({ type: 'compliments', to: 'bob' }), T + M, D + 1), null);
  });
  test('flashcards : pas d\'XP pour une carte revue après « Pas su », plafond par jour (E11)', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'cards', again: true }), T, D), 'again');
    for (let i = 0; i < RULES.cards.cap; i++) assert.equal(judge(l, prepare('cards'), T + i * 2000, D), null);
    assert.equal(judge(l, prepare('cards'), T + 300000, D), 'cap');
    assert.equal(judge(l, prepare({ type: 'cards', key: 'deck:1' }), T + M, D + 1), null);
    assert.equal(judge(l, prepare({ type: 'cards', key: 'deck:1' }), T + M + 5000, D + 1), 'dup');
    assert.equal(judge(l, prepare({ type: 'cards', key: 'deck:1' }), T + 2 * M, D + 2), null);   // la même carte un autre jour
  });
  test('jeux et quiz en direct : vraiment joués, une fois par partie, même dans un autre onglet (E10, E14)', () => {
    const shared = newLedger();   // les onglets partagent le même registre (localStorage)
    assert.equal(judge(shared, prepare({ type: 'games', key: 'g1', moves: 1 }), T, D), 'short');
    assert.equal(judge(shared, prepare({ type: 'games', key: 'g1', played: false }), T, D), 'again');
    assert.equal(judge(shared, prepare({ type: 'games', key: 'g1', moves: 3 }), T, D), null);
    assert.equal(judge(shared, prepare({ type: 'games', key: 'g1', moves: 3 }), T + 60000, D), 'dup');
    assert.equal(judge(shared, prepare({ type: 'games', key: 'quiz:q1', played: true }), T + 60000, D), null);
  });
  test('quiz de révision : au moins 50 % et 3 s par question, plafond par jour (E15)', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'quizzes', score: 2, total: 5, ms: 60000 }), T, D), 'score');
    assert.equal(judge(l, prepare({ type: 'quizzes', score: 5, total: 5, ms: 8000 }), T, D), 'fast');
    for (let i = 0; i < RULES.quizzes.cap; i++) assert.equal(judge(l, prepare({ type: 'quizzes', score: 3, total: 5, ms: 60000 }), T + i * 60000, D), null);
    assert.equal(judge(l, prepare({ type: 'quizzes', score: 5, total: 5, ms: 60000 }), T + 600000, D), 'cap');
  });
  test('révision à plusieurs : présent 90 % de la concentration, une fois par tour (E5)', () => {
    const l = newLedger();
    const focus = 25 * 60000;
    assert.equal(judge(l, prepare({ type: 'pomodoros', key: 's1-1', present: 2000, focus }), T, D), 'short');   // arrivé à la dernière seconde
    assert.equal(judge(l, prepare({ type: 'pomodoros', key: 's1-1', present: focus, focus }), T, D), null);
    assert.equal(judge(l, prepare({ type: 'pomodoros', key: 's1-1', present: focus, focus }), T + 1000, D), 'dup');   // 2e onglet
    assert.equal(judge(l, prepare({ type: 'pomodoros', key: 's1-2', present: focus, focus }), T + 60000, D), 'cooldown');
    assert.equal(judge(l, prepare({ type: 'pomodoros', key: 's1-2', present: focus, focus }), T + 30 * 60000, D), null);
  });
  test('vocaux : 2 s au moins (E6)', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare('voice', { duration: 1 }), T, D), 'short');
    assert.equal(judge(l, prepare('voice', { duration: 2.5 }), T, D), null);
  });
  test('types inconnus refusés ; une horloge remise en arrière ne bloque pas des heures', () => {
    const l = newLedger();
    assert.equal(judge(l, { type: 'hack' }, T, D), 'type');
    assert.equal(judge(l, prepare('cards'), T, D), null);
    assert.equal(judge(l, prepare('cards'), T - 3600e3, D), null);
  });
  test('les clés « une seule fois » sont oubliées après des mois, pas avant', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'votes', key: 'old' }), T, D), null);
    assert.equal(judge(l, prepare({ type: 'votes', key: 'x1' }), T + 90 * M, D + 90), null);
    assert.ok(l.keys['votes:old'] != null);
    assert.equal(judge(l, prepare({ type: 'votes', key: 'x2' }), T + 200 * M, D + 200), null);
    assert.equal(l.keys['votes:old'], undefined);
  });
  test('les clés du jour (flashcards…) sont oubliées le lendemain : elles ne chassent pas les clés des sondages', () => {
    const l = newLedger();
    assert.equal(judge(l, prepare({ type: 'votes', key: 'p1' }), T, D), null);
    for (let i = 0; i < RULES.cards.cap; i++) assert.equal(judge(l, prepare({ type: 'cards', key: `deck:${i}` }), T + i * 1000, D), null);
    assert.equal(judge(l, prepare({ type: 'cards', key: 'deck:0' }), T + 200e3, D), 'dup');
    assert.equal(judge(l, prepare({ type: 'cards', key: 'deck:0' }), T + M, D + 1), null);   // revue le lendemain : compte
    assert.equal(Object.keys(l.keys).filter((x) => x.endsWith(`@${D}`)).length, 0);
    assert.ok(l.keys['votes:p1'] != null);
  });
});

describe('écritures : toujours acceptées par les règles, rien de perdu (planWrite)', () => {
  const D = 2535;
  const yesterday = { xp: 400, streak: 3, best_streak: 5, last_day: D - 1, week: Math.floor((D + 1) / 7), w: { messages: 3 }, total: { messages: 40 },
    today: { messages: 1 }, badges: ['first'], xp_day: D - 1, day_xp: 30 };
  test('premier document : 100 XP au plus, le reste attend la prochaine écriture', () => {
    const max = Object.fromEntries(Object.keys(RULES).map((t) => [t, RULES[t].cap]));   // une journée pleine : plus de 100 XP
    const { plan, doc, left } = commit(null, max, D);
    assert.ok(doc.xp <= LIMITS.create && doc.xp > 0);
    assert.equal(doc.streak, 1);
    assert.equal(plan.visit, 6);
    assert.ok(sum(left) > 0);
    assert.deepEqual(doc.today, doc.total);
  });
  test('visite du jour : la série continue depuis hier, repart de 1 après un trou, rien deux fois', () => {
    let r = commit(yesterday, {}, D);
    assert.equal(r.doc.streak, 4);
    assert.equal(r.doc.best_streak, 5);
    assert.equal(r.plan.visit, 5 + 4);
    assert.equal(r.doc.day_xp, 9);
    r = commit({ ...r.doc, updated_at: 0 }, {}, D);
    assert.equal(r.plan.write, false);   // déjà comptée aujourd'hui (même sur un autre appareil)
    r = commit(yesterday, {}, D + 3);
    assert.equal(r.doc.streak, 1);
    assert.equal(r.doc.best_streak, 5);
    const long = commit({ ...yesterday, streak: 40, best_streak: 40 }, {}, D);
    assert.equal(long.plan.visit, 5 + 30);   // bonus de série plafonné
  });
  test('une journée chargée : +300 au plus par écriture, 1 000 au plus par jour, plafonds par activité', () => {
    const lots = Object.fromEntries(Object.keys(RULES).map((t) => [t, RULES[t].cap * 3]));
    let cur = yesterday;
    let pending = lots;
    let dayGain = 0;
    for (let i = 0; i < 20; i++) {
      const r = commit(cur, pending, D);
      if (!r.plan.write) break;
      assert.ok(r.plan.gain <= LIMITS.write);
      dayGain += r.plan.gain;
      cur = r.doc;
      pending = r.left;
    }
    assert.ok(dayGain <= LIMITS.day);
    for (const t of Object.keys(RULES)) assert.ok((cur.today[t] || 0) <= RULES[t].cap, t);
    // Au-delà des plafonds : jeté (et jamais rejoué), le reste n'a pas disparu
    for (const t of Object.keys(RULES)) assert.equal(pending[t] || 0, 0, t);
  });
  test('une journée légitime au maximum passe entière, sans rien reporter au lendemain', () => {
    const max = Object.fromEntries(Object.keys(RULES).map((t) => [t, RULES[t].cap]));
    let cur = yesterday;
    let pending = max;
    for (let i = 0; i < 10 && sum(pending); i++) ({ doc: cur, left: pending } = commit(cur, pending, D));
    assert.equal(sum(pending), 0);
    for (const t of Object.keys(RULES)) assert.equal(cur.today[t], RULES[t].cap, t);
  });
  test('plafond déjà atteint sur un autre appareil : le surplus est jeté, pas réécrit', () => {
    const cur = { ...yesterday, last_day: D, xp_day: D, today: { messages: RULES.messages.cap }, total: { messages: 100 } };
    const r = commit(cur, { messages: 5, cards: 2 }, D);
    assert.equal(r.plan.dropped.messages, 5);
    assert.equal(r.plan.used.cards, 2);
    assert.equal(r.doc.today.messages, RULES.messages.cap);
  });
  test('deux appareils : la 2e écriture part de la copie du serveur, rien ne s\'écrase, un défi ne paie qu\'une fois (E17)', () => {
    let w = 0;
    while (!challengesOfWeek(w).some((c) => c.id === 'poll')) w++;
    const day = w * 7 - 2 + 3;   // un jeudi de cette semaine-là
    assert.equal(Math.floor((day + 2) / 7), w);
    const start = { xp: 200, streak: 1, best_streak: 1, last_day: day, week: w, w: {}, total: {}, today: {}, badges: [], xp_day: day, day_xp: 6 };
    const a = commit(start, { votes: 1 }, day);           // téléphone
    const b = commit(a.doc, { votes: 1, cards: 3 }, day);  // ordinateur, juste après (la transaction relit le serveur)
    assert.equal(a.plan.challenges.length, 1);
    assert.equal(b.plan.challenges.length, 0);
    assert.equal(b.doc.xp, 200 + 3 + 50 + 3 + Math.min(3, RULES.cards.cap) * RULES.cards.xp);
    assert.equal(b.doc.total.votes, 2);
  });
  test('une date enregistrée dans le futur est réparée (série à 1, record gardé)', () => {
    const future = { ...yesterday, last_day: D + 6, xp_day: D + 6, day_xp: 300, streak: 12, best_streak: 12, week: Math.floor((D + 8) / 7) + 1 };
    const r = commit(future, { messages: 1 }, D);
    assert.equal(r.doc.last_day, D);
    assert.equal(r.doc.streak, 1);
    assert.equal(r.doc.best_streak, 12);
    assert.equal(r.doc.xp_day, D);
    assert.equal(r.doc.week, Math.floor((D + 2) / 7));
  });
  test('un autre appareil déjà « demain » (fuseau horaire) : pas de retour en arrière', () => {
    const cur = { ...yesterday, last_day: D + 1, xp_day: D + 1, day_xp: 20, today: { cards: RULES.cards.cap - 1 } };
    const r = commit(cur, { cards: 1 }, D, noon(D) - M / 3);
    assert.equal(r.doc.last_day, D + 1);
    assert.equal(r.doc.xp_day, D + 1);
    assert.equal(r.doc.today.cards, RULES.cards.cap);   // compté sur le jour déjà enregistré
  });
  test('à 0 h 30 à Paris (encore la veille en UTC), la visite du jour est acceptée', () => {
    const U = D;
    const now = (U + 18262) * M + 23.5 * 3600e3;   // 23 h 30 UTC
    const plan = planWrite({ ...yesterday, last_day: U, xp_day: U }, { messages: 1 }, { day: U + 1, week: Math.floor((U + 3) / 7), uday: U });
    assert.equal(plan.doc.last_day, U + 1);
    assert.equal(plan.doc.streak, 4);
    assert.equal(rulesAt(now).update({ ...yesterday, last_day: U, xp_day: U }, plan.doc), '');
    assert.notEqual(rulesAt(now).update({ ...yesterday, last_day: U, xp_day: U }, { ...plan.doc, last_day: U + 2, xp_day: U + 2 }), '');
  });
  test('nouvelle semaine : les défis repartent de zéro, la semaine avance seulement', () => {
    const r = commit({ ...yesterday, week: Math.floor((D + 2) / 7) - 1, w: { messages: 30, votes: 2 } }, { cards: 1 }, D);
    assert.equal(r.doc.week, Math.floor((D + 2) / 7));
    assert.deepEqual(r.doc.w, { cards: 1 });
  });
  test('badges recalculés : un badge forgé disparaît, un badge mérité apparaît', () => {
    const forged = { ...yesterday, last_day: D, xp_day: D, xp: 995, badges: ['first', 'xp10000', 'legend'], today: {},
      total: { messages: BADGE_MIN.chatty.min - 1 } };
    const r = commit(forged, { messages: 1 }, D);
    assert.deepEqual(r.doc.badges, ['first', 'chatty']);
    const r2 = commit({ ...r.doc, xp: 998 }, { messages: 1 }, D);
    assert.ok(r2.doc.badges.includes('xp1000'));
    assert.deepEqual(r2.plan.badges, ['xp1000']);
  });
  test('des compteurs sans l\'XP qui va avec sont refusés (badges gratuits)', () => {
    const r = commit(yesterday, { messages: 1 }, D);
    assert.notEqual(rulesAt(noon(D + 1)).update(r.doc, { ...r.doc, xp_day: D + 1, day_xp: 0, total: { messages: 1000 }, today: { messages: 0 } }), '');
    assert.equal(rulesAt(noon(D)).update(yesterday, { ...yesterday, total: { messages: 41 }, today: { messages: 2 } }), 'paid');
  });
  test('tout en haut (10 000 000 XP) : plus rien n\'est compté sans être payé', () => {
    const top = { ...yesterday, xp: LIMITS.max - 3, last_day: D, xp_day: D, today: {} };
    const { plan, left } = commit(top, { messages: 5 }, D);
    assert.ok(plan.doc.xp <= LIMITS.max && plan.doc.xp >= LIMITS.max - 1);
    assert.equal(plan.used.messages, 1);
    assert.equal(left.messages, 4);
  });
  test('un ancien document (sans xp_day ni today) passe au nouveau format', () => {
    const old = { xp: 120, streak: 3, best_streak: 3, last_day: D - 1, week: Math.floor((D + 2) / 7), w: { messages: 4 }, total: { messages: 30 }, badges: ['first'] };
    const r = commit(old, { messages: 1 }, D);
    assert.equal(r.doc.xp, 120 + 5 + 4 + 2);
    assert.deepEqual(r.doc.today, { messages: 1 });
  });
  test('simulation : des semaines d\'activité au hasard, chaque écriture passe les règles', () => {
    let seed = 42;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    let cur = null;
    let pending = {};
    for (let day = D; day < D + 60; day++) {
      if (rnd(5) === 0) continue;   // jours sans visite : la série repart
      for (let k = 0; k < 1 + rnd(6); k++) {
        for (const t of Object.keys(RULES)) if (rnd(3) === 0) pending[t] = (pending[t] || 0) + rnd(RULES[t].cap + 20);
        const r = commit(cur, pending, day, noon(day) + rnd(6) * 3600e3 - 3 * 3600e3);
        cur = r.doc;
        pending = r.left;
      }
      assert.ok(cur.day_xp <= LIMITS.day);
    }
    assert.ok(cur.xp > 0 && cur.best_streak >= cur.streak);
  });
});

describe('appels depuis les modules : chaque activité donne les faits dont stats.js a besoin', () => {
  const JS = path.resolve(import.meta.dirname, '..', 'public', 'js');
  const src = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
  const calls = fs.readdirSync(JS).filter((f) => f.endsWith('.js') && f !== 'stats.js' && !/^(arg|relais)/.test(f))
    .flatMap((f) => [...src(f).matchAll(/emit\('activity',\s*([^;]+);/g)].map((m) => ({ f, arg: m[1] })));
  test('forme objet partout (l\'ancienne forme « chaîne » ne garde aucun fait, donc aucune garde)', () => {
    const strings = calls.filter((c) => /^'/.test(c.arg.trim())).map((c) => `${c.f}: ${c.arg.trim()}`);
    // 'pets' n'est pas une activité qui rapporte de l'XP (prepare la refuse).
    assert.deepEqual(strings.filter((s) => !/'pets'/.test(s)), []);
    assert.equal(prepare('pets'), null);
  });
  test('les faits anti-triche sont bien envoyés par chaque module', () => {
    const has = (f, type, ...facts) => {
      const ok = calls.some((x) => x.f === f && x.arg.includes(`type: '${type}'`)
        && facts.every((k) => new RegExp(`\\b${k}\\b`).test(x.arg)));
      assert.ok(ok, `${f} : pas d'appel ${type} avec ${facts.join(', ')}`);
    };
    has('chat.js', 'messages', 'key', 'payload');
    has('chat.js', 'qotd', 'text');
    has('chat.js', 'reactions', 'key', 'own');
    has('chatplus.js', 'votes', 'key', 'own');
    has('life.js', 'compliments', 'to');
    has('games.js', 'games', 'key', 'moves');
    has('games.js', 'games', 'key', 'played');
    has('revise.js', 'cards', 'again', 'key');
    has('revise.js', 'pomodoros', 'key', 'present', 'focus');
    has('study.js', 'quizzes', 'score', 'total', 'ms');
    // Première réaction / premier vote seulement (E4, E8), et plus de garde par onglet (sessionStorage) pour les jeux.
    assert.match(src('chat.js'), /if \(!mine\) emit\('activity', \{ type: 'reactions'/);
    assert.match(src('chatplus.js'), /if \(mine == null\) emit\('activity', \{ type: 'votes'/);
    assert.doesNotMatch(src('games.js'), /sessionStorage/);
  });
});
