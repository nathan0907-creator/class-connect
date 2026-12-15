// 🐾 Le compagnon de la classe — tests purs (sans émulateur) : catalogue des 100 espèces, rareté, stades, perte de
// niveaux, temps de recharge par membre, classement des soins, événements « déjà vu », dessins SVG valides pour chaque
// espèce × stade × humeur, et parité des nombres avec firestore.rules (bloc match /pet/{petId}).
// Lancer : node --test tests/pets.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';

const { window, document } = parseHTML('<!doctype html><html><head></head><body><div class="toasts"></div><div class="modal-root"></div></body></html>');
Object.assign(globalThis, {
  window, document, Node: window.Node, HTMLElement: window.HTMLElement, matchMedia: () => ({ matches: true }),
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, location: new URL('http://localhost:5173/'),
});
window.matchMedia = globalThis.matchMedia;

const root = path.resolve(import.meta.dirname, '..');
const C = await import('../public/js/creatures.js');
const P = await import('../public/js/pets.js');
const { SPECIES, TIERS, ELEMENTS, FAMILIES, CREATURE_MOODS } = C;

const H = 3600e3;
const D = 24 * H;
const T0 = Date.UTC(2026, 8, 1, 8);   // un mardi matin

describe('catalogue des espèces', () => {
  test('100 espèces : ids 0-99, noms uniques et en français', () => {
    assert.equal(SPECIES.length, 100);
    SPECIES.forEach((S, i) => assert.equal(S.id, i));
    assert.equal(new Set(SPECIES.map((S) => S.name)).size, 100);
    for (const S of SPECIES) assert.match(S.name, /^[A-Za-zÀ-ÿ]{4,24}$/, S.name);
    assert.equal(FAMILIES.length, 20);
    assert.equal(ELEMENTS.length, 5);
    assert.equal(new Set(SPECIES.map((S) => `${S.family}/${S.element}`)).size, 100);
  });
  test('rien sur le thème des étoiles ou des constellations', () => {
    for (const S of SPECIES) assert.doesNotMatch(S.name, /stell|astr|étoil|etoil|cosm|constell|galax/i);
    for (const F of FAMILIES) assert.doesNotMatch(F.label, /étoile|astre/i);
  });
  test('rareté : 50 communs, 30 rares, 15 épiques, 5 légendaires (3 stades / 4 stades)', () => {
    const count = [0, 0, 0, 0];
    for (const S of SPECIES) count[S.tier]++;
    assert.deepEqual(count, [50, 30, 15, 5]);
    assert.deepEqual(TIERS.map((T) => T.n), [50, 30, 15, 5]);
    for (const S of SPECIES) {
      assert.equal(S.tier, S.id < 50 ? 0 : S.id < 80 ? 1 : S.id < 95 ? 2 : 3, `tier ${S.id}`);
      assert.equal(S.stages, S.tier === 0 ? 3 : 4);
    }
    assert.equal(TIERS.reduce((a, T) => a + T.odds, 0), 100);
  });
  test('palettes : couleurs hexadécimales, corps assez clair pour se voir sur un fond sombre', () => {
    const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (const S of SPECIES) {
      for (const v of Object.values(S.palette)) assert.match(v, /^#[0-9a-f]{6}$/i);
      assert.ok(lum(S.palette.body) > 0.3, `${S.name} trop sombre`);
    }
  });
});

describe('tirage de l\'espèce (milliseconde serveur de l\'œuf)', () => {
  test('toujours une espèce valide, proportions 60 / 28 / 10 / 2 %', () => {
    const tiers = [0, 0, 0, 0];
    const seen = new Set();
    const N = 200000;
    for (let i = 0; i < N; i++) {
      const ms = 1.7e12 + i * 7919;
      const sp = C.speciesAt(ms);
      assert.ok(Number.isInteger(sp) && sp >= 0 && sp < 100);
      tiers[SPECIES[sp].tier]++;
      seen.add(sp);
    }
    assert.equal(seen.size, 100, 'chaque espèce peut sortir');
    [60, 28, 10, 2].forEach((pct, k) => assert.ok(Math.abs((tiers[k] / N) * 100 - pct) < 1, `tier ${k}: ${(tiers[k] / N) * 100}`));
  });
  test('déterministe', () => { assert.equal(C.speciesAt(1765432109876), C.speciesAt(1765432109876)); });
});

describe('stades d\'évolution', () => {
  test('communs : Bébé 1-5, Junior 6-14, Adulte 15+', () => {
    const exp = { 1: 1, 5: 1, 6: 2, 14: 2, 15: 3, 30: 3 };
    for (const [l, s] of Object.entries(exp)) assert.equal(C.stageOf(10, Number(l)), s, `niv. ${l}`);
  });
  test('rares et plus : Bébé 1-4, Junior 5-11, Adulte 12-19, Majestueux 20+', () => {
    const exp = { 1: 1, 4: 1, 5: 2, 11: 2, 12: 3, 19: 3, 20: 4, 30: 4 };
    for (const sp of [50, 80, 99]) for (const [l, s] of Object.entries(exp)) assert.equal(C.stageOf(sp, Number(l)), s, `${sp} niv. ${l}`);
  });
  test('nextStageAt et titres', () => {
    assert.equal(C.nextStageAt(0, 1), 6);
    assert.equal(C.nextStageAt(0, 3), null);
    assert.equal(C.nextStageAt(60, 3), 20);
    assert.equal(C.nextStageAt(60, 4), null);
    assert.equal(C.stageTitle(60, 4), 'Majestueux');
    assert.equal(C.stageTitle(97, 4), 'Ancestral');
    for (const S of SPECIES) for (let st = 1; st < S.stages; st++) assert.equal(C.stageOf(S.id, C.nextStageAt(S.id, st)), st + 1);
  });
});

describe('perte de niveaux et mort (mêmes calculs que les règles)', () => {
  const pet = (o = {}) => ({ phase: 'pet', gen: 1, species: 12, lvl: 10, aff: 40, best: 10, born_at: T0 - 20 * D, care_at: T0, dex: [121], care: {}, ...o });
  const S = 15 * 60e3;   // tolérance accordée aux horloges
  test('72 h de grâce après le dernier soin (de n\'importe qui), puis 1 niveau par jour commencé', () => {
    const p = pet();
    assert.equal(P.levelsLost(p, T0 + 71 * H + S), 0);
    assert.equal(P.levelsLost(p, T0 + 72 * H + S - 1), 0);
    assert.equal(P.levelsLost(p, T0 + 72 * H + S), 1);
    assert.equal(P.levelsLost(p, T0 + 95 * H + S), 1);
    assert.equal(P.levelsLost(p, T0 + 96 * H + S), 2);
  });
  test('la progression (aff) retombe à 0 dès qu\'un niveau est perdu', () => {
    const p = pet();
    assert.equal(P.petNow(p, T0 + 10 * H).aff, 40);
    const n = P.petNow(p, T0 + 80 * H);
    assert.equal(n.lvl, 9);
    assert.equal(n.aff, 0);
  });
  test('un nouveau-né laissé seul s\'envole après 120 h, pas avant', () => {
    const p = pet({ lvl: 3, aff: 0, best: 3, born_at: T0 });
    assert.equal(P.petNow(p, T0 + 119 * H).phase, 'pet');
    assert.equal(P.petNow(p, T0 + 120 * H + S).phase, 'dead');
    assert.equal(P.petNow(p, T0 + 120 * H + S).lvl, 0);
    assert.equal(P.petNow(p, T0).diesAt, T0 + S + 120 * H);
  });
  test('la pension (vacances) gèle tout, puis le compte repart de sa fin', () => {
    const p = pet({ board_until: T0 + 30 * D });
    const n = P.petNow(p, T0 + 29 * D);
    assert.equal(n.lvl, 10);
    assert.equal(n.boarding, true);
    assert.equal(P.levelsLost(p, T0 + 30 * D + 71 * H), 0);
    assert.equal(P.levelsLost(p, T0 + 30 * D + 73 * H), 1);
    assert.ok(P.PET.BOARD_MAX >= 56, 'les grandes vacances (8 semaines) tiennent en une pension');
  });
  test('le stade suit le niveau actuel (un compagnon délaissé redevient plus petit)', () => {
    const p = pet({ lvl: 6, aff: 0 });
    assert.equal(P.petNow(p, T0).stage, 2);
    assert.equal(P.petNow(p, T0 + 73 * H).stage, 1);
  });
  test('soins : gain, passage de niveau, évolution, nouveau code d\'Encyclopédie, plafond 30', () => {
    const p = pet({ lvl: 5, aff: 95 });
    const n = P.nextState(p, 'feed', T0 + H);
    assert.deepEqual([n.lvl, n.aff, n.levelUp, n.evolved, n.stage, n.from], [6, 5, true, true, 2, 1]);
    assert.deepEqual(n.dex, [121, 122]);
    const top = P.nextState(pet({ lvl: 30, aff: 95 }), 'feed', T0 + H);
    assert.deepEqual([top.lvl, top.aff], [30, 99]);
    assert.equal(P.nextState(pet({ lvl: 1, care_at: T0 - 10 * D }), 'pet', T0), null, 'envolé : plus de soins');
    const lazy = P.nextState(pet({ lvl: 10, aff: 0, care_at: T0 - 5 * D }), 'pet', T0);
    assert.deepEqual([lazy.lvl, lazy.aff], [8, 3], 'le même calcul que la règle (test « délaissé 5 jours »)');
  });
  test('temps de recharge : à chacun les siens', () => {
    const p = pet({ born_at: T0, care_at: T0, care: { alice: { n: 1, feed: T0 }, bob: { n: 4, feed: T0 - 5 * H } } });
    assert.equal(P.isReady(P.petNow(p, T0 + H, 'alice'), 'feed', T0 + H), false, 'alice vient de le nourrir');
    assert.equal(P.isReady(P.petNow(p, T0 + H, 'bob'), 'feed', T0 + H), true, 'bob peut le nourrir');
    assert.equal(P.isReady(P.petNow(p, T0 + H, 'carla'), 'wash', T0 + H), true, 'jamais soigné : prêt');
    assert.equal(P.isReady(P.petNow(p, T0 + 4 * H + 1, 'alice'), 'feed', T0 + 4 * H + 1), true);
  });
  test('besoins : ceux de toute la classe (le dernier soin de n\'importe qui)', () => {
    const day = new Date(2026, 8, 1, 14).getTime();
    const p = pet({ born_at: day - 3 * D, care_at: day, care: { a: { feed: day - 40 * H, pet: day, play: day, wash: day }, b: { feed: day - 30 * H } } });
    assert.equal(P.lastCare(p, 'feed'), day - 30 * H);
    assert.equal(P.petNow(p, day).needs.ventre, Math.round(100 - (30 / 36) * 100));
  });
  test('humeurs : jamais de reproche, des états simples', () => {
    const day = new Date(2026, 8, 1, 14).getTime();
    const p = pet({ born_at: day - 3 * D, care_at: day, care: { a: { feed: day - 40 * H, pet: day, play: day, wash: day } } });
    assert.equal(P.petMood(P.petNow(p, day), day), 'hungry');
    assert.equal(P.petMood(P.petNow(pet({ care_at: day - 20 * D }), day), day), 'ghost');
    const night = new Date(2026, 8, 1, 23).getTime();
    assert.equal(P.petMood(P.petNow(pet({ care_at: night }), night), night), 'sleepy');
  });
  test('Encyclopédie de la classe : un code ne s\'ajoute qu\'une fois ; espèces rencontrées', () => {
    assert.deepEqual(P.addCode([11, 12], 12), [11, 12]);
    assert.deepEqual(P.addCode([11], 12), [11, 12]);
    assert.deepEqual([...P.dexSpecies([11, 12, 503])], [1, 50]);
    assert.deepEqual(P.dexSummary({ dex: [11, 12, 503] }), { species: 2, stages: 3, total: 100 });
  });
});

describe('la classe ensemble : classement et animations partagées', () => {
  test('« Ils s\'en occupent le plus » : membres actifs seulement, le plus de soins d\'abord', () => {
    const p = { care: { zoe: { n: 4 }, alice: { n: 9 }, bob: { n: 4 }, parti: { n: 50 }, rien: { n: 0 } } };
    const rows = P.careBoard(p, new Set(['zoe', 'alice', 'bob', 'rien']));
    assert.deepEqual(rows.map((r) => r.uid), ['alice', 'bob', 'zoe']);
    assert.deepEqual(P.careBoard({}, new Set(['a'])), []);
  });
  test('éclosion / évolution : montrée une fois par membre (document ou cet appareil)', () => {
    const ev = { k: 'hatch', id: 3, by: 'bob', st: 1 };
    assert.equal(P.unseenEvent({ ev, seen: { bob: 3 } }, 'alice'), ev);
    assert.equal(P.unseenEvent({ ev, seen: { alice: 3 } }, 'alice'), null, 'déjà vu sur un autre appareil');
    assert.equal(P.unseenEvent({ ev, seen: {} }, 'alice', 3), null, 'déjà vu sur cet appareil');
    assert.equal(P.unseenEvent({ ev: { ...ev, k: 'autre' } }, 'alice'), null);
    assert.equal(P.unseenEvent({}, 'alice'), null);
    assert.equal(P.evId({ ev }), 3);
    assert.equal(P.evId({}), 0);
  });
});

describe('dessins SVG', () => {
  const BAD = /<script|\son[a-z]+=|href|url\(|<foreignObject|<image|<text|\sid=|NaN|undefined|Infinity/i;
  test('chaque espèce × stade × humeur : un SVG bien formé, sûr, déterministe', () => {
    let n = 0;
    for (const S of SPECIES) {
      for (let st = 1; st <= S.stages; st++) {
        for (const mood of CREATURE_MOODS) {
          const s = C.creatureSVG(S.id, st, mood);
          assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100" [^>]*>.*<\/svg>$/s, `${S.id}/${st}/${mood}`);
          assert.doesNotMatch(s, BAD, `${S.id}/${st}/${mood}`);
          n++;
        }
        assert.equal(C.creatureSVG(S.id, st, 'idle'), C.creatureSVG(S.id, st, 'idle'));
        const sil = C.creatureSVG(S.id, st, { silhouette: true });
        assert.match(sil, /cr-sil/);
        assert.doesNotMatch(sil, new RegExp(S.palette.body, 'i'), 'une silhouette ne trahit pas les couleurs');
      }
    }
    assert.equal(n, (50 * 3 + 50 * 4) * CREATURE_MOODS.length);
  });
  test('les stades grandissent visiblement (dessin plus riche au dernier stade)', () => {
    for (const S of SPECIES) assert.ok(C.creatureSVG(S.id, S.stages).length > C.creatureSVG(S.id, 1).length, S.name);
  });
  test('œufs avec 0 à 3 fêlures', () => {
    assert.equal(C.PLUME, undefined, 'l\'ancienne mascotte Plume a laissé la place au compagnon de la classe');
    const eggs = [0, 1, 2, 3].map((k) => C.eggSVG(42, k));
    for (const e of eggs) assert.doesNotMatch(e, BAD);
    for (let k = 1; k < 4; k++) assert.ok(eggs[k].length > eggs[k - 1].length, 'une fêlure de plus');
  });
  test('valeurs farfelues : on retombe sur un dessin valide', () => {
    for (const [sp, st, m] of [[-1, 1, 'idle'], [999, 9, 'x'], ['3', null, '<b>'], [1.5, 2, { mood: 'onload' }]]) {
      assert.doesNotMatch(C.creatureSVG(sp, st, m), BAD);
    }
  });
  test('drawCreature : un vrai élément SVG, étiqueté ou caché aux lecteurs d\'écran', () => {
    const el = C.drawCreature(52, 3, { mood: 'happy', label: 'Mochi <img onerror=x>' });
    assert.equal(el.tagName.toLowerCase(), 'svg');
    assert.equal(el.getAttribute('role'), 'img');
    assert.equal(el.getAttribute('aria-label'), 'Mochi <img onerror=x>');
    assert.equal(el.querySelectorAll('img, script').length, 0);
    assert.equal(C.drawCreature(52, 3, 'idle').getAttribute('aria-hidden'), 'true');
    assert.match(C.creatureURL(3, 1), /^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  });
  test('creatures.js reste léger (< 60 Ko) et sans import', () => {
    const src = fs.readFileSync(path.join(root, 'public/js/creatures.js'), 'utf8');
    assert.ok(Buffer.byteLength(src) < 60 * 1024, `${Buffer.byteLength(src)} octets`);
    assert.doesNotMatch(src, /^\s*import\s/m);
    assert.doesNotMatch(src, /innerHTML|outerHTML\s*=|insertAdjacentHTML/);
  });
});

describe('parité avec firestore.rules (match /pet/{petId})', () => {
  const all = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const rules = all.slice(all.indexOf('match /pet/{petId}'), all.indexOf('// Compliments, playlist'));
  const map = (re) => Object.fromEntries([...rules.match(re)[1].matchAll(/'(\w+)':\s*(\d+)/g)].map(([, k, v]) => [k, Number(v)]));
  test('le bloc existe, réservé aux membres actifs, jamais effacé', () => {
    assert.ok(rules.length > 1000);
    assert.match(rules, /allow read: if isActiveMember\(cid\);/);
    assert.match(rules, /allow delete: if false;/);
    assert.match(rules, /isDelegate\(cid\) && alive\(r\)/, 'pension : délégués seulement');
  });
  test('temps de recharge et gains identiques', () => {
    const cd = map(/duration\.value\(\{([^}]*)\}\.get\(a, 0\), 'h'\)/);
    const gain = map(/before\(r\) \+ \{([^}]*)\}\.get\(a, 0\)/);
    for (const [k, A] of Object.entries(P.PET.ACTS)) {
      assert.equal(cd[k] * H, A.cd, `cooldown ${k}`);
      assert.equal(gain[k], A.gain, `gain ${k}`);
    }
    assert.equal(Object.keys(cd).length, 4);
  });
  test('grâce, pas, tolérance, pension, niveaux, stades et tirage identiques', () => {
    assert.match(rules, new RegExp(`- ${P.PET.SLACK} - `));
    assert.ok(rules.includes(String(P.PET.GRACE)) && rules.includes(String(P.PET.STEP)));
    assert.match(rules, new RegExp(`duration\\.value\\(${P.PET.BOARD_MAX}, 'd'\\)`));
    assert.match(rules, new RegExp(`d\\.lvl <= ${P.PET.MAX}`));
    assert.match(rules, new RegExp(`d\\.lvl == ${P.PET.HATCH}`));
    const top = P.PET.MAX * P.PET.PER_LVL + P.PET.PER_LVL - 1;
    assert.ok(rules.includes(`total > ${top} ? ${top} : total`));
    assert.ok(rules.includes(`r.past.size() < ${P.PET.PAST_MAX} ? r.past : r.past[r.past.size() - ${P.PET.PAST_MAX - 1}:r.past.size()]`));
    assert.match(rules, new RegExp(`d\\.dex\\.size\\(\\) <= ${P.PET.DEX_MAX}`));
    assert.match(rules, /l < 6 \? 1 : \(l < 15 \? 2 : 3\)/);
    assert.match(rules, /l < 5 \? 1 : \(l < 12 \? 2 : \(l < 20 \? 3 : 4\)\)/);
    assert.match(rules, /m < 60 \? k % 50 : \(m < 88 \? 50 \+ k % 30 : \(m < 98 \? 80 \+ k % 15 : 95 \+ k % 5\)\)/);
  });
  test('souvenirs intacts ; en quittant la classe, ses propres entrées s\'effacent (même lot que users/{uid})', () => {
    // the old memories kept as they were, then this one (no slice of an empty list: an error in the rules)
    assert.ok(rules.includes(".concat([{'s': r.species, 'b': r.best, 'g': r.gen}])"), 'anciens souvenirs gardés');
    assert.match(rules, /\|\| forget\(resource\.data, request\.resource\.data\)/);
    assert.match(rules, /function forget\(r, d\) \{[^}]*touched\(\)\.hasOnly\(\['care', 'seen'\]\)[^]*?getAfter\(userPath\(uid\(\)\)\)\.data\.class_id != cid\);/);
    const members = fs.readFileSync(path.join(root, 'public/js/members.js'), 'utf8');
    assert.match(members, /erasePetOps\(batch, state\.cls\.id, state\.me\.id\)/);
    assert.match(members, /async function commitLeave\(\)/);
    // nothing loaded: no operation (an update on a missing document would make the whole batch fail)
    const ops = [];
    assert.equal(P.erasePetOps({ update: (...a) => ops.push(a) }, 'c1', 'u1'), false);
    assert.equal(ops.length, 0);
  });
});
