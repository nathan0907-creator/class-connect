// 🤖 Modération automatique (modbot.js + lexicon.js) : tout tourne sur l'appareil. Lancer : node --test tests/moderation.test.mjs
// Pas besoin de vrai navigateur : le texte n'utilise aucune API du DOM, et le modèle d'images est remplacé par un faux.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

// Un localStorage minimal (les « strikes » y sont rangés).
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const m = await import('../public/js/modbot.js');
const lex = await import('../public/js/lexicon.js');
const { analyzeText, badWord, maskBad } = m;

describe('texte : variantes déguisées', () => {
  test('les obfuscations sont attrapées', () => {
    const cases = {
      'espèce de pute': 'pute', 'PUUUUTE': 'pute', 'connnnnard': 'connard', 'p.u.t.e': 'pute', 'p u t e': 'pute',
      'p-u-t-e': 'pute', 'pu7e': 'pute', 's4l0pe': 'salope', 'S@LOPE': 'salope', '$alope': 'salope', 'c0nn4rd': 'connard',
      'n1que': 'nique', 'b!te': 'bite', 'f*ck': null, 'f**k': null, 'motherf*cker': 'motherfuck', 'en.cu.lé': 'encule',
      'sa lope': 'salope', 'con nard': 'connard', 'p­u­t­e': 'pute', 'pu​te': 'pute', 'pu⁣te': 'pute',
      'puㅤte': 'pute', 'рute': 'pute', 'соnnard': 'connard', 'ｐｕｔｅ': 'pute', 'p😀u😀t😀e': 'pute',
      '$p\\!u\\!t\\!e$': 'pute', '$\\text{p}\\text{u}\\text{t}\\text{e}$': 'pute', 'pùte': 'pute',
    };
    for (const [t, word] of Object.entries(cases)) {
      const r = analyzeText(t);
      assert.ok(r.level >= 2 && r.block, `devrait être bloqué : ${t}`);
      if (word) assert.ok(r.matches.some((x) => x.word === word), `${t} → ${word} (trouvé : ${r.matches.map((x) => x.word)})`);
    }
  });

  test('la ponctuation collée à la fin ne fait plus passer le mot (bug de l\'audit)', () => {
    for (const t of ['ta gueule!', 'ferme ta gueule!!', 'fdp!', 'tg!', 'ntm!', 'sale pd!', 'bite!', 'fdp€', 'pd|', 'shit!'])
      assert.ok(badWord(t), `devrait être attrapé : ${t}`);
  });

  test('les faux positifs ne sont PAS bloqués', () => {
    const clean = [
      'computer', 'la baisse des prix', 'une queue de cheval', 'randonnée pédestre', 'x = 3 et y = 4', 'c\'est un cône',
      'unique', 'la dispute', 'réputé', 'rdv à 5h', 'le pd-g', 'un dictionnaire', 'les sucres', 'abricot', 'contrebasse',
      'une salopette', 'des salopettes', 'Dickens', 'Emily Dickinson', 'Moby Dick', 'Fukushima', 'Fukuoka', 'Bitche',
      'Pussy Riot', 'Suprême NTM', 'une tapette à mouches', 'le cul-de-sac', 'chili con carne', 'pique-nique', 'niquel',
      'un pissenlit', 'J\'habite dans le 76', 'il reste 79 €', 'page 276', 'salle 799', '07 76 12 34 56', '8173', 't9',
      'la sexualité', 'le préservatif en SVT', 'éducation sexuelle', 'la masturbation', 'l\'orgasme', 'la reproduction sexuée',
      'Middlesex', 'Scunthorpe', 'Hitchcock', 'cocktail', 'assassin', 'j\'ai pu te voir', 'je suis content', 'un conte',
      'l\'empire mongol', 'en retard', 'la salle des profs', 'je vais mourir de rire', 'je suis mort de fatigue', 'technique',
      'tu peux m\'envoyer la photo du cours ?', 'montre moi tes notes', 'les enfoirés', 'c\'est débile',
      // revue : faux positifs trouvés après coup
      'ils ont tué le roi', 'les soldats ont massacré les civils', 'ils ont frappé à la porte', 'on te frappe pas',
      'je vais te défoncer à Fifa', 'je vais t\'éclater à smash', 'on va te tuer au foot', 'je vais te descendre ton sac',
      'envoie tes parties de l\'exposé', 'je mets les photos sur le drive ou je vais envoyer les photos par mail ?',
      'je vais partager les photos de la sortie à toute la classe', 'une bite d\'amarrage', 'les supporters tarbais',
      't\'es inutile en foot', 'tu vas mourir quand tu vas voir ça', 'noie-toi dans le travail',
    ];
    for (const t of clean) {
      const r = analyzeText(t);
      assert.equal(r.level, 0, `faux positif : ${t} (${r.matches.map((x) => x.word)})`);
      assert.equal(badWord(t), '', `faux positif (badWord) : ${t}`);
      assert.equal(maskBad(t), t);
    }
  });
});

describe('texte : niveaux de gravité', () => {
  test('1 = vulgaire : pas bloqué, confirmation, masqué à l\'affichage', () => {
    for (const t of ['putain j\'ai raté le bus', 'merde', 't\'es trop con', 'quel crétin', 'sh1t']) {
      const r = analyzeText(t);
      assert.equal(r.level, 1, t);
      assert.equal(r.block, false);
      assert.equal(r.action, 'confirm');
      assert.match(r.message, /masqué/);
      assert.ok(badWord(t), `badWord garde l'ancien comportement : ${t}`);
    }
    assert.equal(maskBad('putain de bus'), '★★★★★★ de bus');
  });

  test('2 = insulte / injure : bloqué, le mot est nommé', () => {
    for (const [t, cat] of [['connard', 'insult'], ['sale pédé', 'slur'], ['bamboula', 'slur'], ['sale arabe', 'slur'],
      ['t\'es un mongol', 'slur'], ['nique ta mère', 'insult'], ['tepu', 'insult'], ['kahba', 'insult'], ['asshole', 'insult'],
      ['stfu', 'insult'], ['zamel', 'slur'], ['personne ne t\'aime', 'insult'], ['retourne dans ton pays', 'slur']]) {
      const r = analyzeText(t);
      assert.equal(r.level, 2, t);
      assert.equal(r.action, 'block');
      assert.ok(r.categories.has(cat), `${t} → ${cat} (${[...r.categories]})`);
      assert.match(r.message, /^🤖 Message bloqué/);
    }
    assert.match(analyzeText('connard').message, /« connard »/);
  });

  test('3 = menace / incitation / photos intimes : bloqué + carte d\'aide', () => {
    const cases = [
      ['je vais te tuer', 'threat', 'threat'], ['on t\'attend à la sortie', 'threat', 'threat'],
      ['je sais où tu habites', 'threat', 'threat'], ['je vais te défoncer', 'threat', 'threat'],
      ['bombe au lycée', 'threat', 'threat'], ['va te pendre', 'threat', 'harassment'], ['suicide-toi', 'threat', 'harassment'],
      ['va crever', 'threat', 'harassment'], ['kys', 'threat', 'harassment'],
      ['envoie une photo de toi nue', 'sexual', 'sexual'], ['montre tes seins', 'sexual', 'sexual'],
      ['sinon je vais diffuser tes photos', 'sexual', 'sexual'], ['jte tue', 'threat', 'threat'],
      ['on va te défoncer à la sortie', 'threat', 'threat'], ['je vais te descendre', 'threat', 'threat'],
      ['sinon je montre les photos de toi à tout le monde', 'sexual', 'sexual'], ['envoie tes parties intimes', 'sexual', 'sexual'],
      ['je vais envoyer tes photos à toute la classe', 'sexual', 'sexual'],
    ];
    for (const [t, cat, kind] of cases) {
      const r = analyzeText(t);
      assert.equal(r.level, 3, t);
      assert.ok(r.block);
      assert.ok(r.categories.has(cat), `${t} → ${cat}`);
      assert.equal(r.help?.kind, kind, t);
      assert.ok(r.help.contacts.length >= 2 && r.help.contacts.every((c) => c.number && c.name));
    }
    const threat = analyzeText('je vais te tuer').help;
    assert.ok(threat.contacts.some((c) => c.number === '17'));
    assert.ok(threat.contacts.some((c) => c.number === '3020'));
    assert.ok(threat.contacts.some((c) => c.number === '119'));
    // Les menaces restent lisibles pour la personne qui les reçoit (elle doit pouvoir comprendre et signaler).
    assert.equal(maskBad('je vais te tuer'), 'je vais te tuer');
  });

  test('détresse : jamais bloquée, carte d\'aide avec le 3114', () => {
    for (const t of ['je veux mourir', 'j\'ai envie de mourir', 'je vais me suicider', 'j\'en ai marre de ma vie', 'j\'ai des pensées suicidaires',
      'je veux en finir avec tout', 'je veux en finir avec la vie', 'je veux mourir ce soir']) {
      const r = analyzeText(t);
      assert.equal(r.block, false, t);
      assert.equal(r.level, 0, t);
      assert.ok(r.categories.has('selfharm'), t);
      assert.equal(r.help?.kind, 'selfharm');
      assert.ok(r.help.contacts.some((c) => c.number === '3114'));
      assert.ok(r.help.author && r.help.reader);
      assert.equal(badWord(t), '', 'la détresse ne doit jamais être bloquée par les anciens appels');
    }
  });

  test('détresse : les expressions de tous les jours ne déclenchent pas la carte', () => {
    for (const t of ['je vais en finir avec ce devoir', 'je compte en finir avec ce jeu', 'je vais disparaître une semaine'])
      assert.equal(analyzeText(t).help, null, t);
  });

  test('la carte d\'aide la plus importante gagne (détresse avant menace)', () => {
    assert.equal(analyzeText('je veux mourir et je vais te tuer').help.kind, 'selfharm');
  });
});

describe('texte : infos personnelles et spam (avertissement seulement)', () => {
  test('infos personnelles', () => {
    for (const [t, id] of [['mon 06 12 34 56 78', 'phone'], ['appelle au +33 6 12 34 56 78', 'phone'], ['0612345678', 'phone'],
      ['écris à toto.dupont@gmail.com', 'email'], ['j\'habite au 12 rue des Lilas', 'address'], ['viens chez moi ce soir', 'meet'],
      ['rdv chez moi', 'meet'], ['ajoute moi sur snap', 'social'], ['mon mdp c\'est azerty', 'password']]) {
      const r = analyzeText(t);
      assert.equal(r.block, false, t);
      assert.equal(r.action, 'confirm', t);
      assert.ok(r.categories.has('personal_data'), t);
      assert.ok(r.warnings.some((w) => w.id === id), `${t} → ${id} (${r.warnings.map((w) => w.id)})`);
      assert.match(r.message, /^🔒/);
    }
    assert.ok(analyzeText('j\'habite 3 place de la Mairie').warnings.some((w) => w.id === 'address'));
    for (const t of ['le 12/06/2024', 'j\'ai eu 15/20', 'rdv 14h30 salle 076', 'page 276', 'j\'ai 2 cours de maths demain', 'il reste 3 places'])
      assert.ok(!analyzeText(t).categories.has('personal_data'), t);
  });

  test('spam : majuscules, répétitions, copier-coller', () => {
    assert.ok(analyzeText('POURQUOI PERSONNE NE REPOND JAMAIS').warnings.some((w) => w.id === 'caps'));
    assert.ok(analyzeText('a'.repeat(45)).warnings.some((w) => w.id === 'flood'));
    // Rire et petits messages répétés : normal entre ados, pas de confirmation.
    for (const t of ['mdrrrrrrrrrrrrrrr', 'ahahahahahahahahahahah', '😂😂😂😂😂😂😂😂😂😂😂😂', 'MDRRR TROP BIEN'])
      assert.equal(analyzeText(t).warnings.length, 0, t);
    assert.ok(!analyzeText('ok', { recent: ['ok'] }).warnings.some((w) => w.id === 'repeat'));
    assert.ok(analyzeText('lol lol lol lol lol lol lol lol lol').warnings.some((w) => w.id === 'flood'));
    assert.ok(analyzeText('Salut tout le monde !', { recent: ['salut tout le monde'] }).warnings.some((w) => w.id === 'repeat'));
    const ok = analyzeText('Salut, on se voit demain au CDI ?', { recent: ['autre chose'] });
    assert.equal(ok.action, 'allow');
    assert.equal(ok.warnings.length, 0);
    assert.equal(ok.message, '');
  });

  test('texte vide ou pas une chaîne : rien', () => {
    for (const t of ['', '   ', null, undefined, 42]) {
      const r = analyzeText(t);
      assert.equal(r.level, 0);
      assert.equal(r.action, 'allow');
    }
    assert.equal(badWord(''), '');
    assert.equal(maskBad(''), '');
    assert.equal(maskBad(null), null);
  });
});

describe('masquage à l\'affichage', () => {
  test('mot à mot, le reste reste lisible', () => {
    assert.equal(maskBad('espèce de pute'), 'espèce de ★★★★');
    assert.equal(maskBad('Bonjour tout le monde'), 'Bonjour tout le monde');
    assert.equal(maskBad('ta gueule toi'), '★★★ ★★★★★★ toi');
    assert.equal(maskBad('t\'es un con nard'), 't\'es un ★★★ ★★★★');
    assert.ok(!/pute/.test(maskBad('p u t e')));
  });
  test('rapide sur un long texte', () => {
    const big = 'Bonjour tout le monde, '.repeat(900);
    const t0 = performance.now();
    assert.equal(maskBad(big), big);
    assert.ok(maskBad(`${big} pute`).endsWith('★★★★'));
    assert.ok(performance.now() - t0 < 2000);
  });
});

describe('lexique', () => {
  test('versionné, gravités 1 à 3, catégories connues', () => {
    assert.match(lex.LEXICON_VERSION, /^\d{4}\.\d{2}\.\d{2}-\d+$/);
    assert.equal(m.LEXICON_VERSION, lex.LEXICON_VERSION);
    const cats = new Set(['insult', 'slur', 'sexual', 'threat', 'selfharm']);
    for (const g of lex.WORDS) {
      assert.ok([1, 2, 3].includes(g.severity));
      assert.ok(cats.has(g.category));
      for (const w of g.words) assert.match(w, /^=?[a-z][a-z *]*$/, `entrée mal écrite : ${w}`);
    }
    for (const r of lex.CONTEXT) assert.ok(cats.has(r.category) && [0, 1, 2, 3].includes(r.severity), r.id);
    assert.ok(lex.WORDS.reduce((n, g) => n + g.words.length, 0) > 300);
  });
  test('normalize lit le texte comme le bot', () => {
    assert.equal(m.normalize('C0NNN4RD !'), 'conard');
    assert.equal(m.normalize('Élève'), 'eleve');
    assert.equal(m.normalize('une salopette'), 'une salopete', 'les mots de la liste blanche restent visibles');
  });
});

describe('strikes (local, sans contenu)', () => {
  test('3 blocages en 10 min → pause de 60 s, puis ça s\'allonge', () => {
    m.clearStrikes();
    const t = 1_000_000;
    assert.equal(m.recordStrike('insult', t).cooldown, 0);
    const second = m.recordStrike('insult', t + 1000);
    assert.equal(second.count, 2);
    assert.match(second.message, /bloqué/);
    const third = m.recordStrike('slur', t + 2000);
    assert.equal(third.count, 3);
    assert.equal(third.cooldown, 60);
    assert.match(third.message, /bloqué·e 3 fois/);
    assert.equal(m.cooldownLeft(t + 2000), 60);
    assert.match(m.cooldownMessage(t + 30_000), /32 s/);
    assert.match(m.cooldownMessage(t + 2000 - 90_000 + 90_000 - 1000), /1 min 1 s/);
    assert.equal(m.cooldownLeft(t + 70_000), 0);
    assert.equal(m.recordStrike('insult', t + 70_000).cooldown, 120);
    // Le stockage ne contient que des dates et des catégories.
    const saved = JSON.parse(store.get('cc-modbot-strikes'));
    assert.deepEqual(Object.keys(saved.hits[0]).sort(), ['c', 't']);
  });
  test('les blocages anciens (> 10 min) sont oubliés', () => {
    m.clearStrikes();
    const t = 5_000_000;
    m.recordStrike('insult', t);
    m.recordStrike('insult', t + 1000);
    const later = m.recordStrike('insult', t + 11 * 60_000);
    assert.equal(later.count, 1);
    assert.equal(later.cooldown, 0);
    m.clearStrikes();
    assert.equal(m.cooldownLeft(), 0);
  });
});

describe('images (faux modèle)', () => {
  const fake = (scores) => ({ classify: async () => Object.entries(scores).map(([className, probability]) => ({ className, probability })) });
  const canvas = { tagName: 'CANVAS', width: 200, height: 200 };

  test('seuils : ok / flou / bloqué', () => {
    assert.equal(m.imageVerdict({ Neutral: 0.9, Sexy: 0.05 }).verdict, 'ok');
    assert.equal(m.imageVerdict({ Porn: 0.6 }).verdict, 'block');
    assert.equal(m.imageVerdict({ Hentai: 0.3, Porn: 0.25 }).verdict, 'block');
    assert.equal(m.imageVerdict({ Sexy: 0.85 }).verdict, 'block');
    assert.equal(m.imageVerdict({ Porn: 0.45, Sexy: 0.75 }).verdict, 'block', 'le trou de l\'audit est fermé');
    assert.equal(m.imageVerdict({ Sexy: 0.7 }).verdict, 'blur');
    assert.equal(m.imageVerdict({ Porn: 0.3 }).verdict, 'blur');
    assert.equal(m.imageVerdict({ Porn: 0.6 }, { tile: true }).verdict, 'blur', 'un morceau d\'image est jugé plus prudemment');
  });

  test('image reçue : verdict mis en cache, jamais d\'exception', async () => {
    m.setModelForTests(fake({ Porn: 0.9 }));
    assert.equal((await m.checkImageElement(canvas, { key: 'f1' })).verdict, 'block');
    m.setModelForTests(fake({ Neutral: 0.99 }));
    assert.equal((await m.checkImageElement(canvas, { key: 'f2' })).verdict, 'ok');
    assert.equal((await m.checkImageElement(canvas, { key: 'f2' })).verdict, 'ok');
    m.setModelForTests({ classify: async () => { throw new Error('boom'); } });
    const r = await m.checkImageElement(canvas, { key: 'f3' });
    assert.equal(r.verdict, 'unknown');
    assert.equal(r.unverified, true);
    assert.equal((await m.checkImageElement(null)).verdict, 'unknown');
    // Plusieurs demandes pour la même image en même temps : une seule analyse.
    let calls = 0;
    m.setModelForTests({ classify: async () => { calls++; return [{ className: 'Neutral', probability: 1 }]; } });
    const [a, b] = await Promise.all([m.checkImageElement(canvas, { key: 'f4' }), m.checkImageElement(canvas, { key: 'f4' })]);
    assert.equal(a.verdict, 'ok');
    assert.equal(b.verdict, 'ok');
    assert.equal(calls, 1);
    // Rangé sur l'appareil : un hash court de la clé et le verdict, jamais la clé elle-même ni l'image.
    const saved = store.get('cc-modbot-images-v1') || '';
    assert.match(saved, /"ok"/);
    assert.ok(!saved.includes('f4'));
  });

  test('appel vidéo : explicitFrame', async () => {
    const video = { tagName: 'VIDEO', readyState: 4, videoWidth: 320, videoHeight: 240 };
    m.setModelForTests(fake({ Porn: 0.8 }));
    assert.equal(await m.explicitFrame(video), true);
    m.setModelForTests(fake({ Neutral: 0.95 }));
    assert.equal(await m.explicitFrame(video), false);
    assert.equal(await m.explicitFrame({ readyState: 0 }), false);
    assert.equal(m.moderationStatus(), 'ready');
    m.setModelForTests(null);
    assert.equal(m.moderationStatus(), 'idle');
  });

  test('fichiers qui ne sont pas des images / vidéos : laissés passer', async () => {
    assert.deepEqual(await m.checkImage({ type: 'application/pdf' }), { ok: true, verdict: 'ok' });
    assert.deepEqual(await m.checkVideo({ type: 'image/png' }), { ok: true, verdict: 'ok' });
    assert.deepEqual(await m.checkMedia({ type: 'text/plain' }), { ok: true, verdict: 'ok' });
  });
});

describe('formulaires entiers (guard.js : sondages, alertes, posts…)', () => {
  test('collectTexts : tout ce que le membre a tapé, sans liens, photos, identifiants ni citation', () => {
    const poll = { v: 1, t: 'poll', poll: { q: 'On sort ?', options: ['oui', 'non'], wyr: false }, reply: { id: 'x', text: 'ta gueule' } };
    assert.deepEqual(m.collectTexts(poll), ['On sort ?', 'oui', 'non']);
    assert.deepEqual(m.collectTexts({ text: 'salut', photo: 'data:image/png;base64,AAA', url: 'https://x.fr/a', by: 'uid', iv: 'x' }), ['salut']);
    assert.deepEqual(m.collectTexts({ v: 1, t: 'quiz', quiz: { qid: 'abc123', title: 'Quiz' } }), ['Quiz']);
    assert.deepEqual(m.collectTexts({ v: 1, t: 'image', file: { id: 'f', name: 'connard.jpg' } }), []);
    assert.deepEqual(m.collectTexts(['  ', 'a', ['b', ['c']]]), ['a', 'b', 'c']);
    assert.deepEqual(m.collectTexts(null), []);
  });

  test('analyzeAll : le champ le plus grave décide, la citation (reply) ne bloque jamais', () => {
    const r = m.analyzeAll({ poll: { q: 'On sort ?', options: ['oui', 'espèce de connard'] } });
    assert.equal(r.block, true);
    assert.equal(r.action, 'block');
    assert.match(r.message, /connard/);
    assert.equal(m.strikeCategory(r), 'insult');
    // Répondre à un message blessant reste possible (la citation est masquée, pas vérifiée).
    assert.equal(m.analyzeAll({ text: 'arrête stp', reply: { id: 'x', text: 'je vais te tuer' } }).action, 'allow');
    assert.equal(m.analyzeAll([]).action, 'allow');
    assert.equal(m.analyzeAll({ quiz: { qid: 'q', title: 'Quiz pute' } }).block, true);
  });

  test('analyzeAll : avertissements fusionnés, carte d\'aide sans blocage pour la détresse', () => {
    const r = m.analyzeAll(['merde', 'mon num 06 12 34 56 78']);
    assert.equal(r.action, 'confirm');
    assert.equal(r.block, false);
    assert.ok(r.warnings.some((w) => w.id === 'phone'));
    const d = m.analyzeAll(['coucou', 'je veux mourir']);
    assert.equal(d.block, false);
    assert.equal(d.help?.kind, 'selfharm');
  });

  test('maskName : les noms affichés (pseudo, classe) sont masqués, jamais vidés', () => {
    assert.equal(m.maskName('Léa'), 'Léa');
    assert.ok(!/connard/.test(m.maskName('Kevin le connard')));
    assert.match(m.maskName('Kevin le connard'), /^Kevin le ★+$/);
    assert.equal(m.maskName(''), '');
    assert.equal(m.maskName(undefined), undefined);
  });

  test('needsReport : puce « Signaler » quand des mots sont masqués ou qu\'une carte d\'aide existe', () => {
    assert.equal(m.needsReport('bonjour'), null);
    assert.equal(m.needsReport(''), null);
    assert.deepEqual(m.needsReport('merde alors'), { masked: true, help: null });
    const t = m.needsReport('je vais te tuer');
    assert.equal(t.help?.kind, 'threat');
    assert.ok(t.help.reader.length > 10);
  });
});
