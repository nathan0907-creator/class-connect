// NIVEAU 1 — vérifications simples : secrets, fichiers publiés, HTTPS, dépendances, pratiques dangereuses dans le code.
// Lancer : npm run test:static
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const pub = path.join(root, 'public');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const publicFiles = walk(pub);
const textFiles = publicFiles.filter((f) => /\.(html|js|css|json|webmanifest|txt|xml|md)$/.test(f));
const read = (f) => fs.readFileSync(f, 'utf8');
const rel = (f) => path.relative(root, f);

test('aucune clé privée ni compte de service dans les fichiers publiés', () => {
  for (const f of textFiles) {
    const s = read(f);
    assert.ok(!/BEGIN (RSA |EC )?PRIVATE KEY/.test(s), `clé privée dans ${rel(f)}`);
    assert.ok(!/"type":\s*"service_account"/.test(s), `compte de service dans ${rel(f)}`);
    assert.ok(!/client_secret|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}/.test(s), `secret probable dans ${rel(f)}`);
  }
});

test('la clé du serveur de notifications est ignorée par git et absente du dépôt publié', () => {
  assert.match(read(path.join(root, '.gitignore')), /server\/service-account\.json/);
  assert.ok(!publicFiles.some((f) => /service-account|adminsdk/i.test(f)), 'fichier de clé dans public/');
});

test('la clé API Firebase est bien une clé web publique (protégée par les règles, pas un secret)', () => {
  const cfg = read(path.join(pub, 'js', 'config.js'));
  const key = cfg.match(/apiKey:\s*'([^']+)'/)?.[1];
  assert.ok(key?.startsWith('AIza'), 'clé web Firebase attendue');
});

test('chaque page HTML force HTTPS et interdit le contenu mixte', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.html'))) {
    const s = read(f);
    assert.match(s, /location\.protocol === 'http:'/, `redirection HTTPS manquante dans ${rel(f)}`);
    assert.match(s, /upgrade-insecure-requests/, `CSP upgrade-insecure-requests manquante dans ${rel(f)}`);
  }
});

test('aucun gestionnaire JavaScript inline (onclick=…) ni lien javascript: dans le HTML', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.html'))) {
    const s = read(f);
    assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(s), `gestionnaire inline dans ${rel(f)}`);
    assert.ok(!/href\s*=\s*["']\s*javascript:/i.test(s), `lien javascript: dans ${rel(f)}`);
  }
});

test('les liens qui ouvrent un nouvel onglet ont rel="noopener"', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.html'))) {
    for (const a of read(f).match(/<a [^>]*target="_blank"[^>]*>/g) || []) {
      assert.match(a, /rel="[^"]*noopener/, `${rel(f)} : ${a}`);
    }
  }
});

test('scripts externes : uniquement des CDN connus, avec une version figée', () => {
  const allowed = /^https:\/\/(www\.gstatic\.com\/firebasejs\/\d+\.\d+\.\d+\/|cdn\.jsdelivr\.net\/npm\/[a-z@/.-]+@\d+\.\d+\.\d+)/;
  const index = read(path.join(pub, 'index.html'));
  const map = JSON.parse(index.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
  for (const [name, url] of Object.entries(map)) assert.match(url, allowed, `${name} → ${url}`);
  for (const f of publicFiles.filter((x) => x.endsWith('.js'))) {
    for (const m of read(f).matchAll(/import\(\s*'(https:[^']+)'/g)) assert.match(m[1], allowed, `${rel(f)} → ${m[1]}`);
  }
});

test('bibliothèques de jsDelivr : toujours avec une empreinte d\'intégrité, jamais un fichier fabriqué à la volée', () => {
  const map = JSON.parse(read(path.join(pub, 'index.html')).match(/<script type="importmap">(.*?)<\/script>/s)[1]);
  for (const url of Object.values(map.imports).filter((u) => u.includes('jsdelivr'))) assert.match(map.integrity?.[url] || '', /^sha384-[A-Za-z0-9+/]{64}$/, url);
  for (const f of publicFiles.filter((x) => /\.(js|html)$/.test(x))) assert.ok(!/cdn\.jsdelivr\.net[^'"\s]*\/\+esm/.test(read(f)), rel(f));
  for (const f of publicFiles.filter((x) => x.endsWith('.js'))) {
    assert.ok(!/import\(\s*'https:\/\/cdn\.jsdelivr/.test(read(f)), `${rel(f)} : passer par la carte d'import (avec empreinte)`);
    for (const m of read(f).matchAll(/rel: 'stylesheet',[^}]*jsdelivr[^}]*/g)) assert.match(m[0], /integrity: 'sha384-/, rel(f));
  }
});

test('journaux publics du passage GitHub : ni nom de classe, ni type de message, ni message d\'erreur brut', () => {
  const s = read(path.join(root, 'server', 'cron.mjs'));
  for (const line of s.split('\n').filter((l) => /\blog\(|console\.(log|error)\(/.test(l))) {
    for (const m of line.matchAll(/(?:\blog|console\.(?:log|error))\((.*)$/g)) {
      assert.ok(!/className|display_name|\bcid\b|\buid\b|err\.(message|stack)|ch\.label/.test(m[1]), line.trim());
    }
  }
});

test('pas d\'eval, de new Function ni de document.write', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.js'))) {
    const s = read(f);
    assert.ok(!/\beval\s*\(|new Function\s*\(|document\.write\s*\(/.test(s), rel(f));
  }
});

test('aucun innerHTML / outerHTML / insertAdjacentHTML : tout le DOM est construit nœud par nœud', () => {
  const uses = publicFiles.filter((x) => x.endsWith('.js')).flatMap((f) =>
    [...read(f).matchAll(/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/g)].map(() => rel(f)));
  assert.deepEqual([...new Set(uses)], []);
});

test('les textes affichés passent par textContent (fonction h) : aucune concaténation HTML dans ui.js', () => {
  const ui = read(path.join(pub, 'js', 'ui.js'));
  assert.match(ui, /document\.createTextNode\(String\(c\)\)/);
});

test('le site en ligne répond en HTTPS et ne publie pas les fichiers sensibles', { timeout: 30000 }, async (t) => {
  const base = 'https://nathan0907-creator.github.io/class-connect/';
  let res;
  try { res = await fetch(base, { redirect: 'manual' }); } catch { return t.skip('pas de réseau'); }
  assert.equal(res.status, 200);
  for (const p of ['firestore.rules', 'server/push-server.mjs', 'server/service-account.json', '.gitignore', 'package.json', 'firebase.json']) {
    const r = await fetch(base + p, { redirect: 'manual' });
    assert.notEqual(r.status, 200, `${p} ne devrait pas être servi`);
  }
  const http = await fetch(base.replace('https:', 'http:'), { redirect: 'manual' }).catch(() => null);
  if (http) assert.ok([301, 302, 307, 308].includes(http.status), `HTTP devrait rediriger vers HTTPS (${http.status})`);
});

test('chaque page a une politique de sécurité (CSP) stricte, à jour avec ses scripts intégrés', async () => {
  const { withCsp } = await import('../scripts/csp.mjs');
  for (const f of publicFiles.filter((x) => x.endsWith('.html'))) {
    const s = read(f);
    // First thing in <head> after the charset, so it covers every script of the page.
    assert.match(s, /<head>\s*<meta charset="utf-8">\s*<meta http-equiv="Content-Security-Policy"/, rel(f));
    const csp = s.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src'));
    assert.ok(!/'unsafe-inline'|'unsafe-eval'|\s\*(\s|$)|\shttps:(\s|$)|\sdata:|\sblob:/.test(scriptSrc), `script-src trop large : ${rel(f)}`);
    for (const d of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "default-src 'self'"]) assert.ok(csp.includes(d), `${d} : ${rel(f)}`);
    assert.equal(s, withCsp(s), `empreintes CSP périmées dans ${rel(f)} : lancer « node scripts/csp.mjs »`);
  }
});

test('le site refuse de s\'afficher dans le cadre d\'un autre site (clickjacking)', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.html'))) {
    assert.match(read(f), /if \(self !== top\) \{ document\.documentElement\.style\.display = 'none';/, rel(f));
  }
});

test('après la construction du site (versions ajoutées), la CSP reste valide', async () => {
  const { withCsp } = await import('../scripts/csp.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-build-'));
  try {
    fs.cpSync(pub, path.join(tmp, 'public'), { recursive: true });
    fs.cpSync(path.join(root, 'scripts'), path.join(tmp, 'scripts'), { recursive: true });
    execFileSync(process.execPath, [path.join(tmp, 'scripts', 'cache-bust.mjs'), 'test1'], { stdio: 'pipe' });
    for (const f of fs.readdirSync(path.join(tmp, 'public')).filter((n) => n.endsWith('.html'))) {
      const s = fs.readFileSync(path.join(tmp, 'public', f), 'utf8');
      assert.equal(s, withCsp(s), f);
    }
    assert.match(fs.readFileSync(path.join(tmp, 'public', 'cgu.html'), 'utf8'), /consent\.js\?v=test1/);
    assert.match(fs.readFileSync(path.join(tmp, 'public', 'sw.js'), 'utf8'), /const INTEGRITY = \{"https:\/\/cdn\.jsdelivr[^\n]*sha384-/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('les fichiers reçus ne sont jamais ouverts avec le type choisi par l\'expéditeur', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.js'))) {
    const bad = read(f).match(/new Blob\(\[[^\]]*\],\s*\{\s*type:\s*(f|file|payload\.file)\.mime\s*\}/);
    assert.ok(!bad, `${rel(f)} : ${bad?.[0]} — passer par safeMime() (js/safe.js)`);
  }
});

test('les réactions proposées par l\'appli sont exactement celles autorisées par le serveur', () => {
  const inApp = read(path.join(pub, 'js', 'chat.js')).match(/export const REACTIONS = \[([^\]]+)\]/)[1];
  const inRules = read(path.join(root, 'firestore.rules')).match(/reactions\[uid\(\)\] in \[([^\]]+)\]/)[1];
  const list = (s) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(list(inApp), list(inRules));
  assert.equal(new Set(list(inApp)).size, list(inApp).length);
});

test('aucun sélecteur « $(…) » utilisé comme une liste (bug qui bloquait le démarrage)', () => {
  for (const f of publicFiles.filter((x) => x.endsWith('.js'))) {
    const bad = read(f).match(/[^$]\$\([^)]*\)\.(forEach|map|filter)\(/);
    assert.ok(!bad, `${rel(f)} : ${bad?.[0]} — utiliser $$(…) pour une liste`);
  }
});

test('changement d\'adresse : la nouvelle ne cite plus l\'ancienne, l\'ancienne garde ses pages', async () => {
  const { setAddresses } = await import('../scripts/addresses.mjs');
  const { OLD_SITE, NEW_SITE } = await import('../public/js/config.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-adr-'));
  try {
    const make = async (name, open, cloudflare) => {
      const dir = path.join(tmp, name);
      fs.cpSync(pub, dir, { recursive: true, filter: (f) => !/[\\/](media|img)$/.test(f) });
      const cfg = path.join(dir, 'js', 'config.js');
      fs.writeFileSync(cfg, read(cfg).replace(/MOVE_OPEN = \w+/, `MOVE_OPEN = ${open}`));
      await setAddresses(dir, cloudflare);
      return (f) => read(path.join(dir, f));
    };
    const pages = fs.readdirSync(pub).filter((f) => f.endsWith('.html'));
    const [now, next, old] = await Promise.all([make('now', false, false), make('next', true, true), make('old', true, false)]);
    for (const f of [...pages, 'sitemap.xml', 'robots.txt']) {
      assert.equal(now(f), read(path.join(pub, f)), `${f} : rien ne change avant l'ouverture`);
      assert.ok(!next(f).includes(OLD_SITE), `${f} : ancienne adresse encore citée`);
    }
    assert.match(next('404.html'), /<base href="\/">/);
    // Nobody is sent away from the old address without choosing (move.js): search engines only learn the new one.
    for (const f of pages) assert.ok(!old(f).includes(`location.replace('${NEW_SITE}`), f);
    assert.ok(old('cgu.html').includes(`<link rel="canonical" href="${NEW_SITE}cgu">`));
    assert.match(old('404.html'), /<base href="\/class-connect\/">/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
