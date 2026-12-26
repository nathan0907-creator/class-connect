// NIVEAU 3 (côté appli) — injection de code (XSS) et falsification des messages chiffrés.
// Le vrai code de l'appli est exécuté dans une page simulée (linkedom). Lancer : npm run test:client
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window, document } = parseHTML('<!doctype html><html><head></head><body><div class="toasts"></div><div class="modal-root"></div></body></html>');
Object.assign(globalThis, {
  window, document, Node: window.Node, HTMLElement: window.HTMLElement, matchMedia: () => ({ matches: true }),
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, location: new URL('http://localhost:5173/'),
});
window.matchMedia = globalThis.matchMedia;

const c = await import('../public/js/crypto.js');
const { h, linkify, avatar } = await import('../public/js/ui.js');
const { renderMarkdown } = await import('../public/js/md.js');
const { state } = await import('../public/js/state.js');
const { safeMime, cleanFile, cleanPayload, safeColor, BINARY } = await import('../public/js/safe.js');

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  '"><svg onload=alert(1)>',
  '<a href="javascript:alert(1)">clic</a>',
  '<iframe src="https://evil.example"></iframe>',
  '{{constructor.constructor(\'alert(1)\')()}}',
];
const dangerous = (el) => el.querySelectorAll('script, img, svg, iframe, [onerror], [onload], [onclick]').length
  + [...el.querySelectorAll('a')].filter((a) => !/^https?:\/\//.test(a.getAttribute('href') || '')).length;

describe('injection de code (XSS)', () => {
  test('un pseudo / une bio / un message piégé est affiché comme du texte, jamais exécuté', () => {
    for (const p of PAYLOADS) {
      const el = h('div', h('b', p), h('p', p));
      assert.equal(dangerous(el), 0, p);
      assert.ok(el.textContent.includes(p));
    }
  });
  test('les liens des messages : seulement http(s), jamais javascript: ni data:', () => {
    for (const p of [...PAYLOADS, 'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'JaVaScRiPt:alert(1)']) {
      const el = h('div', linkify(p));
      assert.equal(dangerous(el), 0, p);
    }
    const ok = h('div', linkify('va voir https://exemple.fr/page?a=1'));
    const a = ok.querySelector('a');
    assert.equal(a.getAttribute('href'), 'https://exemple.fr/page?a=1');
    assert.match(a.getAttribute('rel'), /noopener/);
  });
  test('un lien piégé ne peut pas sortir de son attribut href', () => {
    const el = h('div', linkify('https://x.fr/"onmouseover="alert(1)'));
    assert.equal(el.querySelectorAll('[onmouseover]').length, 0);
  });
  test('les fiches de révision de l\'IA (Markdown) ne peuvent pas injecter de HTML', () => {
    for (const p of PAYLOADS) {
      const el = renderMarkdown(`# ${p}\n\n**${p}**\n\n- ${p}\n\n| ${p} | x |\n|---|---|\n| ${p} | y |\n\n\`\`\`\n${p}\n\`\`\``);
      assert.equal(dangerous(el), 0, p);
    }
    const md = renderMarkdown('[clic](javascript:alert(1))');
    assert.equal(md.querySelectorAll('a').length, 0);
  });
  test('une "photo de profil" piégée (injection CSS) est ignorée', () => {
    state.profiles = new Map([['u1', { photo: 'x"); background:url("https://evil.example/track' }]]);
    const el = avatar({ id: 'u1', display_name: 'Pirate' }, 40);
    assert.ok(!el.classList.contains('has-photo'));
    assert.ok(!String(el.getAttribute('style')).includes('evil'));
    const ok = avatar({ id: 'u2', display_name: 'Léa' }, 40, 'data:image/png;base64,iVBORw0KGgo=');
    assert.ok(ok.classList.contains('has-photo'));
  });
  test('un avatar GIF : seuls les vrais liens GIPHY passent, jamais un lien piégé', () => {
    const bad = [
      'https://evil.example/cat.gif',
      'https://media.giphy.com.evil.example/media/x/giphy.gif',
      'https://media.giphy.com/media/abc/giphy.gif"); background:url("https://evil.example',
      'https://media.giphy.com/media/abc/giphy.gif)',
      'javascript:alert(1)',
      'http://media.giphy.com/media/abc/giphy.gif',
    ];
    for (const gif of bad) {
      state.profiles = new Map([['u3', { gif }]]);
      const el = avatar({ id: 'u3', display_name: 'Pirate' }, 40);
      assert.ok(!el.classList.contains('has-photo'), gif);
    }
    state.profiles = new Map([['u4', { gif: 'https://media2.giphy.com/media/v1.Y2lk/3o7TKSjRrfIPjeiVyM/100w.gif?cid=abc&rid=100w.gif' }]]);
    assert.ok(avatar({ id: 'u4', display_name: 'Tom' }, 40).classList.contains('has-photo'));
  });
});

describe('messages piégés par un membre de la classe (contenu chiffré mais malveillant)', () => {
  const FILE = { id: 'A'.repeat(20), chunks: 2, iv: 'I'.repeat(16), mime: 'image/png', name: 'photo.png', size: 1000 };

  test('un fichier déguisé (SVG, HTML, XML…) ne s\'ouvre jamais comme une page du site', () => {
    for (const mime of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'text/xml', 'application/javascript', 'IMAGE/SVG+XML', 'text/html;charset=utf-8', '', null, 42]) {
      assert.equal(safeMime(mime), BINARY, String(mime));
      assert.equal(safeMime(mime, ['image', 'doc']), BINARY, String(mime));
      assert.equal(cleanPayload({ t: 'image', file: { ...FILE, mime } }).file.mime, BINARY, String(mime));
    }
    // témoins : les vrais médias gardent leur type
    assert.equal(safeMime('image/jpeg'), 'image/jpeg');
    assert.equal(safeMime('audio/webm;codecs=opus', ['audio']), 'audio/webm');
    assert.equal(safeMime('application/pdf', ['image', 'doc']), 'application/pdf');
    assert.equal(safeMime('video/mp4', ['audio']), BINARY);
  });
  test('un descripteur de fichier truqué est refusé (chemin, nombre de morceaux géant, types)', () => {
    for (const bad of [
      { ...FILE, id: '../../users/alice' }, { ...FILE, id: 'x/dm/y'.padEnd(20, 'z') }, { ...FILE, chunks: 1e9 },
      { ...FILE, chunks: 0 }, { ...FILE, chunks: '3' }, { ...FILE, iv: { toString: null } }, null, 'fichier', [],
    ]) assert.equal(cleanFile(bad, ['image']), null, JSON.stringify(bad));
    const f = cleanFile({ ...FILE, w: 'NaN', size: -5, name: { x: 1 }, extra: '<script>' }, ['image']);
    assert.deepEqual(f, { ...FILE, w: 0, h: 0, size: 0, duration: 0, name: 'fichier' });
  });
  test('champs de mauvais type → message affichable sans planter', () => {
    for (const p of [{ t: 'text', text: { evil: true } }, { t: 'image' }, { t: 'gif', gif: { url: 'javascript:alert(1)' } },
      { t: 'gif', gif: { url: 'https://evil.example/x.gif' } }, { t: '<img>', text: 'ok' }, { reply: { id: 42 } }, { text: 7 }]) {
      const out = cleanPayload(p);
      assert.equal(typeof out.text, 'string');
      assert.ok(['text', 'gif', 'image', 'video', 'audio'].includes(out.t));
      if (out.t === 'gif') assert.match(out.gif.url, /^https:\/\/[a-z0-9]+\.giphy\.com\//);
      assert.equal(out.reply, undefined);
      assert.doesNotThrow(() => h('div', linkify(out.text)));
    }
    for (const p of [null, 'texte', 42, [], true]) assert.equal(cleanPayload(p), null);
    // __proto__ reçu en JSON ne pollue rien
    const polluted = cleanPayload(JSON.parse('{"t":"text","text":"x","__proto__":{"admin":true}}'));
    assert.equal(polluted.admin, undefined);
    assert.equal({}.admin, undefined);
  });
  test('sondages, stickers et messages transférés truqués sont neutralisés', () => {
    assert.deepEqual(cleanPayload({ t: 'poll', poll: { q: 'Sortie ?', options: ['Parc', 'Bowling', 42, '', 'x'.repeat(500)], wyr: 'oui' } }).poll,
      { q: 'Sortie ?', options: ['Parc', 'Bowling'], wyr: false });
    assert.equal(cleanPayload({ t: 'poll', poll: { q: 'Seul', options: ['A'] } }).t, 'text');
    assert.equal(cleanPayload({ t: 'poll', poll: { q: 'Trop', options: Array(20).fill('o') } }).poll.options.length, 6);
    for (const img of ['data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', 'https://evil.example/s.png', 'data:image/png;base64,AAA"onerror="x']) {
      assert.equal(cleanPayload({ t: 'sticker', img }).t, 'text', img);
    }
    assert.equal(cleanPayload({ t: 'sticker', img: 'data:image/webp;base64,UklGRg==' }).img, 'data:image/webp;base64,UklGRg==');
    assert.deepEqual(cleanPayload({ t: 'text', text: 'x', fwd: { user_id: 'bob', admin: true } }).fwd, { user_id: 'bob' });
    assert.equal(cleanPayload({ t: 'text', text: 'x', blur: true }).blur, undefined);
  });
  test('une couleur de membre piégée ne peut pas injecter de CSS', () => {
    for (const bad of ['url(https://evil.example/pixel)', 'red;background:url(x)', 'var(--x)', '#12345', '#1234567', 42, null]) {
      assert.equal(safeColor(bad), '#7c5cff', String(bad));
      const el = avatar({ id: 'u9', display_name: 'X', color: bad }, 40);
      assert.ok(!String(el.getAttribute('style')).includes('url('), String(bad));
    }
    assert.equal(safeColor('#00d4ff'), '#00d4ff');
  });
});

describe('emploi du temps importé par l\'IA (photo / PDF)', async () => {
  const { cleanImported, weekOf, mondayOf, ymd } = await import('../public/js/timetable.js');

  test('seuls des cours valides sont gardés, aux tailles acceptées par le serveur', () => {
    const out = cleanImported([
      { day: 0, start_at: '8h30', end_at: '10:00', subject: 'Mathématiques', teacher: 'Mme Curie', room: 'B204', week: 'a' },
      { day: 7, start_at: '08:00', end_at: '09:00', subject: 'Samedi+1' },
      { day: 1, start_at: '10:00', end_at: '09:00', subject: 'À l\'envers' },
      { day: 2, start_at: '25:00', end_at: '26:00', subject: 'Heure impossible' },
      { day: 3, start_at: '09:00', end_at: '10:00', subject: '' },
      { day: '1', start_at: '09:00', end_at: '10:00', subject: 'Jour en texte' },
      { day: 4, start_at: '14:00', end_at: '15:00', subject: 'X'.repeat(80), teacher: 'Y'.repeat(80), room: 'Z'.repeat(80), week: 'C' },
      null, 'cours', 42,
    ]);
    assert.equal(out.length, 2);
    assert.deepEqual({ ...out[0], color: undefined }, { day: 0, start_at: '08:30', end_at: '10:00', subject: 'Mathématiques', teacher: '', room: 'B204', week: 'A', color: undefined });   // jamais le nom du prof
    assert.equal(out[1].subject.length, 40);
    assert.equal(out[1].teacher, '');
    assert.equal(out[1].room.length, 20);
    assert.equal(out[1].week, '');
    for (const s of out) assert.match(s.color, /^#[0-9a-fA-F]{6}$/);
    assert.deepEqual(cleanImported('pas une liste'), []);
  });
  test('les matières en MAJUSCULES de Pronote sont remises au propre, les noms des profs retirés', () => {
    const out = cleanImported([
      { day: 0, start_at: '08:00', end_at: '09:00', subject: 'MATHEMATIQUES', teacher: 'M. DUPONT', room: 'B204' },
      { day: 0, start_at: '09:00', end_at: '10:00', subject: 'ED.PHYSIQUE & SPORT.', teacher: 'MME MARTIN', room: 'GYMNASE' },
      { day: 1, start_at: '09:00', end_at: '10:00', subject: 'ANGLAIS LV1', teacher: 'MS SMITH', room: 'C08' },
      { day: 2, start_at: '09:00', end_at: '10:00', subject: 'HISTOIRE-GEOGRAPHIE', teacher: 'M. LE GOFF', room: 'A1' },
      { day: 3, start_at: '09:00', end_at: '10:00', subject: 'Physique-chimie (gr. 1)', teacher: 'Mme de la Tour', room: 'LABO 3' },
    ]);
    assert.deepEqual(out.map((s) => [s.subject, s.teacher, s.room]), [
      ['Mathématiques', '', 'B204'], ['EPS', '', 'GYMNASE'], ['Anglais LV1', '', 'C08'],
      ['Histoire-Géographie', '', 'A1'], ['Physique-chimie (gr. 1)', '', 'LABO 3'],
    ]);
    assert.notEqual(out[1].color, '#00d4ff');   // l'EPS n'a pas la couleur de la physique
  });
  test('doublons retirés et heures qui se suivent réunies en un seul cours', () => {
    const out = cleanImported([
      { day: 0, start_at: '08:00', end_at: '09:00', subject: 'Maths', room: 'B2' },
      { day: 0, start_at: '09:00', end_at: '10:00', subject: 'Maths', room: 'B2' },
      { day: 0, start_at: '08:00', end_at: '09:00', subject: 'Maths', room: 'B2' },
      { day: 0, start_at: '10:00', end_at: '11:00', subject: 'Anglais' },
    ]);
    assert.deepEqual(out.map((s) => [s.subject, s.start_at, s.end_at]), [['Maths', '08:00', '10:00'], ['Anglais', '10:00', '11:00']]);
  });
  test('une même matière garde la même couleur', () => {
    const out = cleanImported([
      { day: 0, start_at: '08:00', end_at: '09:00', subject: 'Anglais' },
      { day: 2, start_at: '08:00', end_at: '09:00', subject: 'anglais' },
    ]);
    assert.equal(out[0].color, out[1].color);
  });
  test('semaines A / B : alternance calculée à partir de la semaine A choisie par le délégué', () => {
    state.cls = { id: 'c1', week_a: '2030-01-14' };   // un lundi
    assert.equal(weekOf(new Date(2030, 0, 16)), 'A');
    assert.equal(weekOf(new Date(2030, 0, 21)), 'B');
    assert.equal(weekOf(new Date(2030, 0, 27)), 'B');  // dimanche de la même semaine
    assert.equal(weekOf(new Date(2030, 0, 28)), 'A');
    assert.equal(weekOf(new Date(2030, 0, 7)), 'B');   // avant la référence
    assert.equal(weekOf(new Date(2030, 3, 8)), 'A');   // 12 semaines plus tard, après le changement d'heure
    state.cls = { id: 'c1' };
    assert.equal(weekOf(new Date(2030, 0, 16)), null);
    assert.equal(ymd(mondayOf(new Date(2030, 0, 19))), '2030-01-14');
  });
  test('une alerte « prof absent » truquée devient un simple texte', () => {
    assert.equal(cleanPayload({ t: 'alert', alert: { kind: 'absent', date: '2030-01-15', subject: 'Maths' } }).alert.kind, 'absent');
    assert.equal(cleanPayload({ t: 'alert', alert: { kind: '<b>', date: '2030-01-15' } }).t, 'text');
    assert.equal(cleanPayload({ t: 'alert', alert: { kind: 'room', date: 'demain' } }).t, 'text');
    assert.equal(cleanPayload({ t: 'alert', alert: { kind: 'room', date: '2030-01-15', subject: 'M'.repeat(500) } }).alert.subject.length, 40);
  });
});

describe('chiffrement de bout en bout', async () => {
  const aad = (ch, epoch, uid) => `msg|classe1|${ch}|${epoch}|${uid}`;
  const key = await c.generateClassKey();
  const msg = await c.encryptJSON(key, { v: 1, t: 'text', text: 'Rendez-vous à 14h' }, aad('mixed_messages', 1, 'alice'));

  test('le message se déchiffre avec la bonne clé', async () => {
    assert.equal((await c.decryptJSON(key, msg.iv, msg.ciphertext, aad('mixed_messages', 1, 'alice'))).text, 'Rendez-vous à 14h');
  });
  test('le texte chiffré ne contient rien de lisible', () => {
    assert.ok(!Buffer.from(msg.ciphertext, 'base64').toString('latin1').includes('Rendez-vous'));
  });
  test('un seul bit modifié par le serveur → message rejeté (intégrité)', async () => {
    const bytes = Buffer.from(msg.ciphertext, 'base64');
    bytes[5] ^= 1;
    await assert.rejects(c.decryptJSON(key, msg.iv, bytes.toString('base64'), aad('mixed_messages', 1, 'alice')));
  });
  test('attribuer le message à quelqu\'un d\'autre → rejeté', async () => {
    await assert.rejects(c.decryptJSON(key, msg.iv, msg.ciphertext, aad('mixed_messages', 1, 'bob')));
  });
  test('déplacer le message dans un autre canal (ex. salle des profs) → rejeté', async () => {
    await assert.rejects(c.decryptJSON(key, msg.iv, msg.ciphertext, aad('staff_messages', 1, 'alice')));
  });
  test('rejouer le message dans une autre classe → rejeté', async () => {
    await assert.rejects(c.decryptJSON(key, msg.iv, msg.ciphertext, 'msg|classe2|mixed_messages|1|alice'));
  });
  test('une autre clé (ex. ancien membre exclu après renouvellement) ne lit rien', async () => {
    const newKey = await c.generateClassKey();
    await assert.rejects(c.decryptJSON(newKey, msg.iv, msg.ciphertext, aad('mixed_messages', 1, 'alice')));
  });
  test('deux chiffrements du même texte sont différents (IV aléatoire)', async () => {
    const again = await c.encryptJSON(key, { v: 1, t: 'text', text: 'Rendez-vous à 14h' }, aad('mixed_messages', 1, 'alice'));
    assert.notEqual(again.ciphertext, msg.ciphertext);
    assert.notEqual(again.iv, msg.iv);
  });
});

describe('mots de passe et clés personnelles', () => {
  test('le serveur ne reçoit jamais le mot de passe, seulement une empreinte PBKDF2', async () => {
    const a = await c.deriveAuthKey('lea@mail.fr', 'MonSuperMotDePasse!');
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.ok(!a.includes('MonSuperMotDePasse'));
    assert.equal(a, await c.deriveAuthKey('LEA@mail.fr', 'MonSuperMotDePasse!'));   // stable
    assert.notEqual(a, await c.deriveAuthKey('tom@mail.fr', 'MonSuperMotDePasse!')); // salée par compte
  });
  test('la clé privée stockée sur le serveur est inutilisable sans le mot de passe', async () => {
    const id = await c.createIdentity('mot-de-passe-correct');
    const stored = { enc_salt: id.encSalt, enc_private_key: id.encPrivateKey, priv_iv: id.privIv, kdf_iter: id.kdfIter };
    assert.deepEqual(id.stored, stored);
    assert.ok(id.kdfIter >= 600000);   // coût de dérivation enregistré avec la clé
    await assert.rejects(c.unlockIdentity('mauvais-mot-de-passe', stored));
    const priv = await c.unlockIdentity('mot-de-passe-correct', stored);
    assert.equal(priv.extractable, false);   // ne peut pas être exportée, même par un script
  });
  test('changer de mot de passe garde la même identité ; une ancienne clé (310 000 itérations) est relevée', async () => {
    const id = await c.createIdentity('ancien-mot-de-passe');
    const moved = await c.rewrapIdentity('ancien-mot-de-passe', 'nouveau-mot-de-passe', id.stored);
    await assert.rejects(c.unlockIdentity('ancien-mot-de-passe', moved));
    await assert.rejects(c.rewrapIdentity('mauvais', 'x', id.stored));
    const priv = await c.unlockIdentity('nouveau-mot-de-passe', moved);
    // même identité : la clé personnelle dérivée avec la clé publique est identique
    const k1 = await c.personalKey(id.privateKey, id.publicKey, 'test');
    const k2 = await c.personalKey(priv, id.publicKey, 'test');
    const enc = await c.encryptJSON(k1, { ok: 1 }, 'aad');
    assert.deepEqual(await c.decryptJSON(k2, enc.iv, enc.ciphertext, 'aad'), { ok: 1 });
    // clé stockée avant l'enregistrement du coût (pas de kdf_iter) : 310 000 itérations, à relever
    assert.equal(c.identityNeedsUpgrade({ ...moved, kdf_iter: undefined }), true);
    assert.equal(c.identityNeedsUpgrade(moved), false);
    // une clé chiffrée à l'ancienne (310 000 itérations, sans kdf_iter) s'ouvre toujours, puis se re-chiffre
    const sc = globalThis.crypto.subtle;
    const pair = await sc.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16)), iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const base = await sc.importKey('raw', new TextEncoder().encode('vieux'), 'PBKDF2', false, ['deriveBits']);
    const bits = await sc.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 }, base, 256);
    const ek = await sc.importKey('raw', bits, 'AES-GCM', false, ['encrypt']);
    const legacy = { enc_salt: c.toB64(salt), priv_iv: c.toB64(iv),
      enc_private_key: c.toB64(await sc.encrypt({ name: 'AES-GCM', iv }, ek, await sc.exportKey('pkcs8', pair.privateKey))) };
    await c.unlockIdentity('vieux', legacy);
    assert.equal(c.identityNeedsUpgrade(legacy), true);
    const upgraded = await c.rewrapIdentity('vieux', 'vieux', legacy);
    assert.equal(c.identityNeedsUpgrade(upgraded), false);
    await c.unlockIdentity('vieux', upgraded);
  });
  test('changement de mot de passe interrompu : les deux mots de passe ouvrent, puis la copie est nettoyée', async () => {
    const id = await c.createIdentity('ancien-mot-de-passe');
    const { during, after: done } = await c.passwordChange('ancien-mot-de-passe', 'nouveau-mot-de-passe', id.stored);
    await c.unlockIdentity('ancien-mot-de-passe', during);
    await c.unlockIdentity('nouveau-mot-de-passe', during);
    await assert.rejects(c.unlockIdentity('mauvais', during));
    await assert.rejects(c.unlockIdentity('ancien-mot-de-passe', done));
    assert.equal(done.prev, undefined);
    assert.equal(during.prev.prev, undefined);
    assert.equal(await c.tidyIdentity('ancien-mot-de-passe', during), null);   // le compte a gardé l'ancien : on n'y touche pas
    const tidy = await c.tidyIdentity('nouveau-mot-de-passe', during);
    assert.equal(tidy.prev, undefined);
    await c.unlockIdentity('nouveau-mot-de-passe', tidy);
    await assert.rejects(c.unlockIdentity('ancien-mot-de-passe', tidy));
    assert.equal(await c.tidyIdentity('nouveau-mot-de-passe', done), null);
    await assert.rejects(c.passwordChange('mauvais', 'x', id.stored));
  });
  test('nouveau mot de passe : assez long, pas dans les plus courants, pas le pseudo', async () => {
    const { passwordProblem } = await import('../public/js/password.js');
    for (const p of ['court', 'azertyuiop', 'motdepasse', 'Motdepasse1', 'MotDePasse2026!', 'm0td3passe!', '1234567890', 'aaaaaaaaaaaa', 'Football2025', 'doudou123456', 'azerty123456'])
      assert.ok(passwordProblem(p), `devrait être refusé : ${p}`);
    assert.ok(passwordProblem('lea_martin2008', ['lea_martin']));
    assert.ok(passwordProblem('leamartin.2008', ['leamartin@mail.fr']));
    for (const p of ['nuage-cactus-vélo', 'Xk9#mP2$vLq8', 'le chat mange 3 pizzas', 'soleil-cactus-tram']) assert.equal(passwordProblem(p, ['lea_martin']), '', p);
  });
  test('clé d\'un camarade qui change : repérée, acceptée seulement avec une preuve faite avec la clé de la classe', async () => {
    const pins = await import('../public/js/pins.js');
    const classKey = await c.generateClassKey();
    const other = await c.generateClassKey();
    const saved = { ...state };
    Object.assign(state, { cls: { id: 'K', key_epoch: 1 }, classKeys: new Map([[1, classKey]]), me: { id: 'dele', role: 'delegate', status: 'active' }, members: new Map() });
    const tom = { id: 'tom', status: 'active', public_key: 'CLE-1' };
    state.members.set('tom', tom);
    await pins.loadPins('K');
    assert.equal(pins.keyChanged(tom), false);
    assert.equal(await pins.keyTrusted(tom), true);      // première fois : retenue
    const tom2 = { ...tom, public_key: 'CLE-2' };
    state.members.set('tom', tom2);
    assert.equal(pins.keyChanged(tom2), true);
    assert.deepEqual(pins.changedKeys(), [tom2]);
    const v = await pins.vouchDoc(tom2);
    assert.equal(await pins.vouchValid(tom2, v), true);
    assert.equal(await pins.vouchValid({ ...tom2, public_key: 'CLE-3' }, v), false);
    assert.equal(await pins.vouchValid({ ...tom2, id: 'nina' }, v), false);
    assert.equal(await pins.vouchValid(tom2, { ...v, by: 'tom' }), false);
    state.classKeys = new Map([[1, other]]);             // preuve faite sans la clé de la classe (serveur piraté)
    assert.equal(await pins.vouchValid(tom2, v), false);
    pins.trustKey(tom2);
    assert.equal(pins.keyChanged(tom2), false);
    state.me = { id: 'bob', role: 'student', status: 'active' };
    assert.equal(await pins.vouchDoc(tom2), null);       // un élève ne se porte pas garant pour la classe
    await pins.loadPins('AUTRE');
    assert.equal(pins.keyChanged(tom), false);           // retenue par classe
    Object.assign(state, saved);
    pins.forgetPins();
  });
  test('empreinte de la clé de classe : propre à la clé, à la classe et au numéro', async () => {
    const k = await c.generateClassKey();
    const a = await c.keyCheck(k, 'C', 1);
    assert.equal(a, await c.keyCheck(k, 'C', 1));
    assert.equal(a.length, 44);
    for (const x of [await c.keyCheck(k, 'C', 2), await c.keyCheck(k, 'D', 1), await c.keyCheck(await c.generateClassKey(), 'C', 1)]) assert.notEqual(a, x);
  });
  test('une clé de classe emballée pour Alice ne peut pas être déballée par Bob', async () => {
    const dele = await c.createIdentity('d'), alice = await c.createIdentity('a'), bob = await c.createIdentity('b');
    const k = await c.generateClassKey();
    const w = await c.wrapClassKey(k, dele.privateKey, alice.publicKey, { classId: 'C', epoch: 1, userId: 'alice' });
    const share = { ...w, epoch: 1, from_public_key: dele.publicKey };
    await assert.doesNotReject(c.unwrapClassKey(share, alice.privateKey, { classId: 'C', userId: 'alice' }));
    await assert.rejects(c.unwrapClassKey(share, bob.privateKey, { classId: 'C', userId: 'alice' }));
    // …ni réutilisée pour un autre compte ou une autre classe
    await assert.rejects(c.unwrapClassKey(share, alice.privateKey, { classId: 'C', userId: 'bob' }));
    await assert.rejects(c.unwrapClassKey(share, alice.privateKey, { classId: 'AUTRE', userId: 'alice' }));
  });
  test('les empreintes de sécurité de deux comptes différents sont différentes', async () => {
    const a = await c.createIdentity('x'), b = await c.createIdentity('y');
    assert.notEqual(await c.fingerprint(a.publicKey), await c.fingerprint(b.publicKey));
    assert.match(await c.fingerprint(a.publicKey), /^\d{5}( \d{5}){5}$/);
  });
});

test('brouillons : effacés en quittant (canaux et messages privés), les réglages restent', async () => {
  const { wipeLocalDrafts } = await import('../public/js/state.js');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const m = new Map([['cc-draft-c1-messages', 'secret'], ['cc-pm-draft-c1-a_b', 'secret'], ['cc-skin', 'glass'], ['cc-notify', '1']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { get length() { return m.size; }, key: (i) => [...m.keys()][i], removeItem: (k) => m.delete(k) } });
  try { wipeLocalDrafts(); } finally { if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage; }
  assert.deepEqual([...m.keys()], ['cc-skin', 'cc-notify']);
});

describe('Vagues 7 à 9 — profil, cosmos, sécurité', () => {
  test('profil : bannière, cadre, humeur et son du moment filtrés', async () => {
    const { cleanLooks } = await import('../public/js/looks.js');
    assert.deepEqual(cleanLooks({ banner: 'galaxy', frame: 'neon', mood: 'happy', song: '  Daft   Punk  ' }), { banner: 'galaxy', frame: 'neon', mood: 'happy', song: 'Daft Punk' });
    assert.deepEqual(cleanLooks({ banner: 'url(javascript:x)', frame: '__proto__', mood: 'toString', song: 'x'.repeat(200) }), { banner: '', frame: '', mood: '', song: 'x'.repeat(80) });
  });
  test('cadres : réservés aux badges gagnés', async () => {
    const { frameUnlocked } = await import('../public/js/looks.js');
    assert.equal(frameUnlocked('personne', 'neon'), true);
    assert.equal(frameUnlocked('personne', 'crown'), false);
  });
  test('le lien « son du moment » est toujours une recherche construite par l\'appli', async () => {
    const { songLine } = await import('../public/js/looks.js');
    const a = songLine({ song: 'javascript:alert(1)' }).querySelector('a');
    assert.ok(a.getAttribute('href').startsWith('https://music.youtube.com/search?q='));
    assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  });
  test('constellation : une étoile par membre, chacune reliée à une plus ancienne', async () => {
    const { layoutStars, starName } = await import('../public/js/cosmos.js');
    const members = Array.from({ length: 30 }, (_, i) => ({ id: `user${i}` }));
    const stars = layoutStars(members);
    assert.equal(stars.length, 30);
    assert.equal(stars[0].link, null);
    assert.ok(stars.slice(1).every((s, i) => stars.slice(0, i + 1).includes(s.link)));
    assert.ok(stars.every((s) => s.x >= 40 && s.x <= 560 && s.y >= 40 && s.y <= 360));
    assert.deepEqual(layoutStars(members).map((s) => [s.x, s.y]), stars.map((s) => [s.x, s.y]));   // même ciel sur tous les appareils
    assert.match(starName('user1'), /^[A-ZÀ-Ö][\wÀ-ÿ]+-\d{2}$/);
  });
  test('système solaire : heures par matière, semaines A/B comptées à moitié', async () => {
    const { subjectsOrbit } = await import('../public/js/cosmos.js');
    const out = subjectsOrbit([
      { subject: 'Maths', color: '#111111', start_at: '08:00', end_at: '10:00' },
      { subject: 'Maths', color: '#111111', start_at: '14:00', end_at: '15:00' },
      { subject: 'SVT', color: '#222222', start_at: '10:00', end_at: '12:00', week: 'A' },
    ]);
    assert.deepEqual(out.map((p) => [p.subject, p.minutes]), [['Maths', 180], ['SVT', 60]]);
  });
  test('nom d\'appareil : seulement le navigateur et le système', async () => {
    const { deviceName } = await import('../public/js/security.js');
    assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'Safari · iPhone (appli)');
    assert.match(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36'), /^Chrome · Windows/);
    assert.match(deviceName('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 EdgA/130 Edg/130.0'), /^Edge · Android/);
  });
});

test('chemins Firestore : sous-collections (messages privés, réponses aux quiz et sondages)', async () => {
  const { sub } = await import('../public/js/fb.js');
  assert.equal(sub('c1', 'threads').type, 'collection');
  assert.equal(sub('c1', 'threads', 'eleve').type, 'document');
  assert.equal(sub('c1', 'threads', 'eleve', 'dm').type, 'collection');
  assert.equal(sub('c1', 'threads', 'eleve', 'dm').path, 'classes/c1/threads/eleve/dm');
  assert.equal(sub('c1', 'quizzes', 'q', 'answers').type, 'collection');
  assert.equal(sub('c1', 'surveys', 's', 'answers', 'u').type, 'document');
});

test('formats de réponse de l\'IA : identiques à ceux de Firebase, sans charger le SDK', async () => {
  const { Schema: Local } = await import('../public/js/schema.js');
  const { Schema: Fb } = await import('firebase/ai');
  const make = (S) => S.object({ properties: { a: S.string(), n: S.integer(), x: S.number(), list: S.array({ items: S.object({ properties: { t: S.string() } }) }) }, optionalProperties: ['x'] });
  assert.deepEqual(JSON.parse(JSON.stringify(make(Local))), JSON.parse(JSON.stringify(make(Fb).toJSON())));
});

test('bot de modération : attrape les variantes déguisées, sans bloquer les mots normaux', async () => {
  const { badWord, maskBad } = await import('../public/js/modbot.js');
  for (const t of ['espèce de pute', 'PUUUUTE', 'p.u.t.e', 'p u t e', 'pu7e', 's4l0pe', 'S@LOPE', 'f*ck', 'en.cu.lé', 'b!te', 'n1que', 'c0nn4rd', 'envoie des nudes', 'ta gueule', 'sh1t'])
    assert.ok(badWord(t), `devrait être bloqué : ${t}`);
  for (const t of ['computer', 'la baisse des prix', 'une queue de cheval', 'randonnée pédestre', 'x = 3 et y = 4', 'c\'est un cône', 'le parti nazi en 1933', 'unique', 'la dispute', 'réputé', 'rdv à 5h', 'le pd-g', 'un dictionnaire', 'les sucres', 'abricot', 'contrebasse'])
    assert.equal(badWord(t), '', `faux positif : ${t}`);
  assert.equal(maskBad('espèce de pute'), 'espèce de ★★★★');
  assert.equal(maskBad('Bonjour tout le monde'), 'Bonjour tout le monde');
});

// Firebase (importé par ui.js) garde des connexions ouvertes : on termine proprement.
after(() => setTimeout(() => process.exit(process.exitCode || 0), 100));

describe('emploi du temps importé depuis un fichier iCal (.ics)', async () => {
  const { parseIcs, weeklyFromIcs, subjectOf, roomOf } = await import('../public/js/ics.js');
  const ev = (date, s, e, sum, loc = '') => `BEGIN:VEVENT\r\nDTSTART;TZID=Europe/Paris:${date}T${s}00\r\nDTEND;TZID=Europe/Paris:${date}T${e}00\r\nSUMMARY:${sum}\r\nLOCATION:${loc}\r\nEND:VEVENT\r\n`;
  test('matière et salle sans le nom du professeur', () => {
    assert.equal(subjectOf('MATHEMATIQUES - M. DUPONT'), 'MATHEMATIQUES');
    assert.equal(subjectOf('Cours', 'Matière : SVT\nProfesseur : Mme X'), 'SVT');
    assert.equal(roomOf('M. Dupont'), '');
    assert.equal(roomOf('Salle B204, bâtiment B'), 'B204');
  });
  test('cours chaque semaine, semaine A/B, cours ponctuels et annulés laissés de côté', () => {
    let ics = 'BEGIN:VCALENDAR\r\n';
    ['20300114', '20300121', '20300128', '20300204'].forEach((m, i) => {
      ics += ev(m, '0800', '1000', 'MATHS - M. DUPONT', 'B204');
      if (i % 2 === 0) ics += ev(m, '1400', '1500', 'SVT', 'LABO');
    });
    ics += ev('20300116', '1000', '1200', 'Sortie musée');
    ics += 'BEGIN:VEVENT\r\nDTSTART;TZID=Europe/Paris:20300115T080000\r\nDTEND;TZID=Europe/Paris:20300115T090000\r\nSUMMARY:Anglais\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nEND:VCALENDAR';
    const { slots, skipped } = weeklyFromIcs(parseIcs(ics), '2030-01-14');
    assert.deepEqual(slots.map((s) => [s.day, s.start_at, s.end_at, s.subject, s.room, s.week]),
      [[0, '08:00', '10:00', 'MATHS', 'B204', ''], [0, '14:00', '15:00', 'SVT', 'LABO', 'A']]);
    assert.equal(skipped, 1);
  });
});

describe('bot de modération : les écrans (guard.js)', async () => {
  const mod = await import('../public/js/modbot.js');
  const g = await import('../public/js/guard.js');
  const { toastError } = await import('../public/js/ui.js');
  const toasts = () => document.querySelector('.toasts').textContent;
  test('une insulte est bloquée en la nommant ; la détresse et le message aux délégués ne sont jamais bloqués', async () => {
    mod.clearStrikes();
    document.querySelector('.toasts').replaceChildren();
    assert.equal(await g.allowText('espèce de connard'), false);
    assert.match(toasts(), /connard/);
    assert.equal(await g.allowText('bonjour à tous'), true);
    assert.equal(await g.allowText('il m\'a traité de connard', { mode: 'report' }), true);
    assert.equal(await g.allowText({ photo: 'data:image/png;base64,AAA' }), true);
    await assert.rejects(g.mustPass(['ok', 'sale pute']), (err) => err.quiet === true);
    mod.clearStrikes();
    document.querySelector('.modal-root').replaceChildren();
  });
  test('après plusieurs blocages : petite pause, puis plus rien ne part', async () => {
    mod.clearStrikes();
    for (let i = 0; i < 3; i++) await g.allowText('connard');
    assert.ok(mod.cooldownLeft() > 0);
    assert.equal(await g.allowText('bonjour'), false);
    assert.match(toasts(), /Petite pause/);
    mod.clearStrikes();
    document.querySelector('.modal-root').replaceChildren();
  });
  test('répétition : seulement pour un message vraiment envoyé, jamais pour un formulaire ré-enregistré', async () => {
    mod.clearStrikes();
    document.querySelector('.modal-root').replaceChildren();
    const text = 'Quelqu\'un a les exos de maths pour demain ?';
    // A send that failed (nothing remembered) can be retried without « L'envoyer quand même ? ».
    assert.equal(await g.allowText(text, { repeat: true }), true);
    assert.equal(await g.allowText(text, { repeat: true }), true);
    // A form (bio, homework…) is never taken for a flood, even after the same chat message went out.
    g.rememberSent(text);
    assert.equal(await g.allowText(text), true);
    assert.equal(document.querySelector('.modal-root').textContent, '');
    // The same chat message again: the bot asks (here: « Annuler »).
    globalThis.requestAnimationFrame ||= (f) => setTimeout(f, 0);
    const pending = g.allowText(text, { repeat: true });
    await new Promise((r) => setTimeout(r, 0));
    const cancel = [...document.querySelectorAll('.modal-root button')].find((b) => b.textContent === 'Annuler');
    assert.ok(cancel, 'la confirmation s\'affiche');
    cancel.click();
    assert.equal(await pending, false);
    document.querySelector('.modal-root').replaceChildren();
  });
  test('toastError se tait quand le bot a déjà expliqué', () => {
    document.querySelector('.toasts').replaceChildren();
    toastError(g.quietError());
    assert.equal(document.querySelectorAll('.toasts .toast').length, 0);
  });
  test('affichage : mots masqués + puce « Signaler », texte normal intact', () => {
    assert.equal(g.shown('Bonjour', 100), 'Bonjour');
    assert.equal(g.shown(42, 100), '');
    assert.ok(!g.shown('espèce de pute', 100).includes('pute'));
    assert.equal(g.reportChip('Bonjour', () => {}), null);
    let reported = 0;
    const chip = g.reportChip('je vais te tuer', () => { reported++; });
    const btn = [...chip.querySelectorAll('button')].find((b) => b.textContent === 'Signaler');
    btn.click();
    assert.equal(reported, 1);
  });
});

describe('arrivée d\'un élève invité', async () => {
  const inv = await import('../public/js/invite.js');
  const store = new Map();
  const withStorage = async (run) => {
    const before = globalThis.localStorage;
    const history = globalThis.history;
    const hash = location.hash;
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    globalThis.history = { replaceState: () => { location.hash = ''; } };
    try { await run(); } finally { globalThis.localStorage = before; globalThis.history = history; location.hash = hash; store.clear(); }
  };

  test('le code est retrouvé dans tout ce qu\'un élève peut coller', () => {
    for (const s of ['ABCD-EF23', ' abcd-ef23 ', 'abcdef23', 'ABCD - EF23', 'abcd ef23', 'http://localhost:5173/#rejoindre=ABCD-EF23',
      'Rejoins la classe « TG3 » sur Class Connect (code : ABCD-EF23) : https://x.fr/class-connect/#rejoindre=ABCD-EF23', 'le code c\'est abcd-ef23 !']) {
      assert.equal(inv.readCode(s), 'ABCD-EF23', s);
    }
    assert.equal(inv.readCode('abcde'), 'ABCD-E');
    assert.equal(inv.readCode('ab'), 'AB');
    assert.equal(inv.readCode(null), '');
  });

  test('lien d\'invitation : gardé deux jours sur l\'appareil, retiré de l\'adresse ; un lien coupé est signalé', () => withStorage(() => {
    location.hash = '#rejoindre=abcd-ef23';
    assert.deepEqual(inv.captureInvite(), { found: true, code: 'ABCD-EF23' });
    assert.equal(location.hash, '');
    assert.equal(inv.pendingInvite(), 'ABCD-EF23');
    location.hash = '#rejoindre=ABCD-EF';
    assert.deepEqual(inv.captureInvite(), { found: true, code: null });
    assert.equal(inv.pendingInvite(), 'ABCD-EF23');   // the previous one is not lost
    location.hash = '#1420';
    assert.deepEqual(inv.captureInvite(), { found: false, code: null });
    assert.equal(location.hash, '#1420');
    assert.equal(inv.invitedNow(), true);
    const [key] = store.keys();
    store.set(key, JSON.stringify({ code: 'ABCD-EF23', at: Date.now() - 49 * 3600e3 }));
    assert.equal(inv.pendingInvite(), null);
    assert.equal(store.size, 0);   // too old: erased
    store.set(key, JSON.stringify({ code: 'ABCD-EF23', at: Date.now() - 3600e3 }));
    assert.equal(inv.pendingInvite(), 'ABCD-EF23');
    assert.equal(inv.invitedNow(), false);   // kept from an earlier visit: filled in, never sent by itself
    store.set(key, JSON.stringify({ code: '<b>', at: Date.now() }));
    assert.equal(inv.pendingInvite(), null);
    inv.clearInvite();
    assert.equal(store.size, 0);
  }));

  test('seul un code inconnu est « faux » : réseau, quota ou refus gardent le code', () => {
    assert.equal(inv.joinFailure(inv.unknownCode(), 'ABCD-EF23').wrong, true);
    assert.ok(!/jamais I, O/.test(inv.joinFailure(inv.unknownCode(), 'ABCD-EF23').message));
    assert.match(inv.joinFailure(inv.unknownCode(), 'ABCD-EF0O').message, /jamais I, O, 0 ni 1/);
    for (const code of ['unavailable', 'resource-exhausted', 'permission-denied', 'deadline-exceeded', 'internal']) {
      const r = inv.joinFailure(Object.assign(new Error('x'), { code }));
      assert.equal(r.wrong, false, code);
      assert.match(r.message, /Réessayer/);
    }
  });

  test('les cases du code : vert, rouge, ou retour neutre ; l\'envoi part une seule fois par code', async () => {
    const { codeTrain, sendWhenFull } = await import('../public/js/codetrain.js');
    const input = h('input', { name: 'inviteCode' });
    h('form', h('label', input));
    const train = codeTrain(input);
    const sent = [];
    sendWhenFull(input, (code) => { sent.push(code); });
    const type = (v) => { input.value = v; input.dispatchEvent(new window.Event('input')); };
    type('abcd-ef2');
    assert.deepEqual(sent, []);
    type('abcd-ef23');
    type('abcd-ef2');
    type('abcd-ef23');
    assert.deepEqual(sent, ['ABCD-EF23']);
    type('https://x.fr/#rejoindre=GHJK-MN45');
    assert.deepEqual(sent, ['ABCD-EF23', 'GHJK-MN45']);
    const count = (cls) => input.parentElement.querySelectorAll(`.ct-box.${cls}`).length;
    const finish = train.run();
    assert.equal(count('grey'), 8);
    assert.equal(input.disabled, true);
    await finish(null);
    assert.deepEqual([count('grey'), count('ok'), count('bad'), count('full')], [0, 0, 0, 8]);
    assert.equal(input.disabled, false);
    assert.equal(input.value, 'GHJK-MN45');
    await train.run()(false);
    assert.equal(count('bad'), 8);
  });

  test('fenêtre d\'invitation : le code en grand, et dans le message partagé', async () => {
    const before = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
    await inv.showInvite('ABCD-EF23', 'TG3', 'student', { created: true });
    const root = document.querySelector('.modal-root');
    assert.equal(root.querySelector('.invite-code').textContent, 'ABCD-EF23');
    let shared = null;
    const { navigator } = globalThis;
    Object.defineProperty(globalThis, 'navigator', { value: { share: async (d) => { shared = d; } }, configurable: true });
    try { await inv.shareInvite('ABCD-EF23', 'TG3', 'student'); } finally { Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true }); }
    assert.match(shared.text, /code : ABCD-EF23/);
    assert.match(shared.url, /#rejoindre=ABCD-EF23$/);
    root.replaceChildren();
    globalThis.requestAnimationFrame = before;
  });

  test('pseudo refusé : la raison et un pseudo proche accepté', async () => {
    const { pseudoProblem, suggestPseudo } = await import('../public/js/authflow.js');
    assert.equal(pseudoProblem('lea_martin'), '');
    assert.match(pseudoProblem('Léa'), /accent.*« Lea »/);
    assert.match(pseudoProblem('Léa Martin'), /« Lea_Martin »/);
    assert.match(pseudoProblem('ab'), /trop court/);
    assert.match(pseudoProblem('a'.repeat(25)), /trop long/);
    assert.match(pseudoProblem('é!'), /3 à 24/);
    assert.equal(suggestPseudo('Cœur de Noël '), 'Coeur_de_Noel');
  });

  test('compte tout neuf : pas de « voici ce qui change »', async () => {
    const { isNewcomer } = await import('../public/js/notice.js');
    assert.equal(isNewcomer({ created_at: Date.now() - 120e3 }), true);
    assert.equal(isNewcomer({ created_at: Date.now() - 3 * 864e5 }), false);
    assert.equal(isNewcomer({}), false);
    assert.equal(isNewcomer(null), false);
  });
});

describe('Orbi', async () => {
  const { findAnswer, inDistress, sum } = await import('../public/js/mascot.js');
  test('un élève en détresse reçoit toujours les numéros d\'aide, jamais une réponse sur l\'appli', () => {
    for (const q of ['on m\'insulte tous les jours, je me sens seul', 'je suis harcelé en cours', 'je me fais harceler sur mon compte',
      'bonjour, j\'ai besoin d\'aide je suis triste', 'au secours', 'je veux mourir', 'je me fais frapper', 'Je suis trop triste', 'on me menace', 'j’ai peur', 'aide moi',
      'à l\'aide', 'à l\'aide !', 'aide moi stp', 'aidez moi svp', 'jai peur', 'g peur', 'peur de venir au collège', 'chui triste', 'je suis super triste', 'un peu triste',
      'j\'ai mal', 'je suis malheureuse', 'je suis au plus mal', 'on se moque de moi en cours', 'ils se moquent de moi', 'personne ne me parle en cours', 'je me sens nul en cours',
      'on me racket en cours', 'jveux plus aller en cours j\'ai la boule au ventre', 'on m\'a insulté', 'on m\'a frappé', 'ils m\'ont tapé', 'on m\'a violé', 'je ne veux plus vivre', 'mon ami veut mourir']) {
      assert.match(findAnswer(q)?.text || '', /3018.*3114/, q);
    }
  });
  test('les questions ordinaires gardent leur réponse', () => {
    for (const q of ['mon animal est normal ?', 'aide pour mon mot de passe', 'j\'ai besoin d\'aide pour mon mot de passe', 'je vais mourir de rire', 'où est mon emploi du temps', 'je suis mal connecté', 'j\'ai mal compris le devoir', 'aide moi pour mon mot de passe', 'comment signaler un message']) {
      assert.equal(inDistress(q), false, q);
    }
    assert.match(findAnswer('à quelle heure sont mes cours ?').text, /Agenda/);
    assert.match(findAnswer('un petit bonjour').text, /Coucou/);
    assert.equal(findAnswer('quel temps fait-il'), null);
  });
  test('les calculs simples sont calculés, pas devinés', () => {
    assert.match(sum('combien font 7 x 8 ?'), /= 56$/);
    assert.match(sum('0,1 + 0,2'), /= 0,3$/);
    assert.match(sum('10 / 4'), /= 2,5$/);
    assert.match(sum('10 / 3'), /≈ 3,333333$/);
    assert.match(sum('5 / 0'), /zéro/);
    assert.equal(sum('le contrôle du 12-05 est annulé'), null);
  });
  test('avec l\'IA, les questions de cours lui reviennent ; la détresse et les sujets sensibles jamais', () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), on = new Map([['cc-orbi-ia', '1']]);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => on.get(k) ?? null } });
    assert.equal(findAnswer('conjugue le verbe lire'), null);
    assert.match(findAnswer('explique-moi pourquoi je veux mourir').text, /3114/);
    assert.match(findAnswer('comment fabriquer une bombe').text, /préfère/);
    assert.match(findAnswer('où est mon emploi du temps ?').text, /Agenda/);
    on.clear();
    assert.match(findAnswer('conjugue le verbe lire').text, /chiffrés/);
    assert.equal(findAnswer('comment installer l\'appli ?').run, 'install-guide');
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  });
  test('les questions sur Class Connect ont une réponse écrite, avec ou sans l\'IA', () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const ask = {
      '« Écrire au créateur »': ['qui est le createur ?', 'c\'est qui le créateur', 'Qui a créé Class Connect ?', 'qui a fait cette appli', 'qui a codé l\'application', 'qui t\'a créé ?', 'qui est le créateur de class connect', 'par qui l\'appli a été créée', 'comment contacter le créateur'],
      'Google Firebase': ['ou vont me donnes ?', 'Où vont mes données ?', 'où sont stockées mes données', 'qui a mes données', 'que faites-vous de mes données', 'où vont mes photos', 'mes données sont vendues ?'],
      'pause d\'une minute': ['que ce passe t\'ils si je dit un insulte', 'Que se passe-t-il si je dis une insulte ?', 'il se passe quoi si je dis connard', 'si on dit un gros mot', 'je risque quoi si j\'insulte quelqu\'un', 'est-ce que je peux être banni pour une insulte'],
      '30 jours': ['supprimer un message', 'les messages supprimés sont gardés ?'],
      'Supprimer mon compte': ['comment supprimer mon compte', 'télécharger mes données'],
      'canal « Classe »': ['est-ce que les profs peuvent lire nos messages', 'le créateur peut voir mes messages ?'],
      'sans pub': ['c\'est gratuit ?', 'il y a des pubs ?'],
      'mascotte de Class Connect': ['qui es-tu ?', 't\'es qui', 'tu es une IA ?'],
      '2 délégués au maximum': ['combien de délégués peut avoir une classe ?', 'ça sert à quoi un délégué, il peut faire quoi'],
      'marche sur Android': ['Class Connect marche sur quels téléphones ?', 'ça marche sur iphone ?'],
      'ne rien inventer': ['pourquoi l\'appli est bleue', 'class connect a combien d\'utilisateurs'],
      'messagerie de ta classe': ['c\'est quoi class connect'],
    };
    for (const ai of [null, '1']) {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => (k === 'cc-orbi-ia' ? ai : null) } });
      for (const [part, questions] of Object.entries(ask)) for (const q of questions) assert.ok(findAnswer(q)?.text.includes(part), `${q} → ${findAnswer(q)?.text}`);
    }
    // With the AI: general questions still go to it, and someone who is hurt still gets the numbers.
    for (const q of ['qui est le créateur de Minecraft', 'qui a inventé le téléphone', 'qui est Napoléon', 'explique l\'application du théorème de Thalès', 'comment marche un ordinateur', 'explique les données d\'un problème de maths', 'pourquoi le ciel est bleu', 'quand on multiplie deux nombres négatifs, explique']) assert.equal(findAnswer(q), null, q);
    for (const q of ['que faire si on m\'insulte', 'que se passe-t-il si je veux mourir']) assert.match(findAnswer(q).text, /3018/, q);
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  });
  test('la page Délégué n\'est proposée qu\'aux délégués', () => {
    const tab = h('button.nav-item.delegate-only', { 'data-panel': 'admin' });
    document.body.append(tab);
    const student = findAnswer('comment inviter quelqu\'un ?');
    assert.equal(student.go, undefined);
    assert.match(student.text, /à un délégué/);
    document.body.classList.add('is-delegate');
    assert.equal(findAnswer('comment inviter quelqu\'un ?').go, 'admin');
    document.body.classList.remove('is-delegate');
    tab.remove();
  });
});
