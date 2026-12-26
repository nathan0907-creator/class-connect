// Optimises the site just before it is published (GitHub Pages workflow), without touching the sources:
//  - the ~60 JavaScript modules become one minified bundle (js/app.js), plus a separate chunk for the code loaded
//    later on (animated backdrop…), so the first visit downloads one file instead of dozens;
//  - the hidden relay page gets its own tiny bundle;
//  - the stylesheets (base, shell and the two styles) are merged into css/style.css and minified.
// Libraries (Firebase, KaTeX) stay on their CDN through the import map. Run: node scripts/optimize.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { setAddresses } from './addresses.mjs';

const pub = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'));
const js = path.join(pub, 'js');
const out = path.join(pub, 'js-build');
const sizeOf = (dir) => fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
const before = { files: fs.readdirSync(js).length, bytes: sizeOf(js), css: fs.statSync(path.join(pub, 'css', 'style.css')).size };

console.log(`Adresse : ${await setAddresses(pub)}`);
const common = {
  bundle: true, format: 'esm', minify: true, target: 'es2022', legalComments: 'none', charset: 'utf8', logLevel: 'warning',
  external: ['firebase/*', 'katex', 'katex/*', 'qrcode-generator', 'https://*'],
};
fs.rmSync(out, { recursive: true, force: true });
await build({ ...common, entryPoints: { app: path.join(js, 'main.js') }, outdir: out, splitting: true, chunkNames: 'chunk-[hash]' });
await build({ ...common, entryPoints: { relais: path.join(js, 'relais.js') }, outdir: out });
// The legal pages only load the cookie banner (js/consent.js): its own small bundle, same name.
// The page that receives the session from the old address (js/transfert.js).
await build({ ...common, entryPoints: { transfert: path.join(js, 'transfert.js') }, outdir: out });
// Orbi's AI runs in its own worker (js/orbi-brain.js).
await build({ ...common, entryPoints: { 'orbi-brain': path.join(js, 'orbi-brain.js') }, outdir: out });
await build({ ...common, entryPoints: { consent: path.join(js, 'consent.js') }, outdir: out });

// Swap the sources for the bundles in the files about to be published.
fs.rmSync(js, { recursive: true, force: true });
fs.renameSync(out, js);
const index = path.join(pub, 'index.html');
let html = fs.readFileSync(index, 'utf8');
if (!html.includes('src="js/main.js"')) throw new Error('index.html : script js/main.js introuvable');
html = html.replace('src="js/main.js"', 'src="js/app.js"');
// The extra stylesheets of index.html (shell, styles) are appended to style.css: one request instead of four.
const main = path.join(pub, 'css', 'style.css');
for (const [tag, name] of [...html.matchAll(/[ \t]*<link rel="stylesheet" href="css\/([\w-]+\.css)">\r?\n/g)].map((m) => [m[0], m[1]])) {
  if (name === 'style.css') continue;
  const file = path.join(pub, 'css', name);
  fs.appendFileSync(main, `\n${fs.readFileSync(file, 'utf8')}`);
  fs.rmSync(file);
  html = html.replace(tag, '');
}
fs.writeFileSync(index, html);
// The other pages (legal pages, 404) link the same stylesheets: style.css now holds them all.
for (const page of fs.readdirSync(pub).filter((f) => f.endsWith('.html') && f !== 'index.html')) {
  const file = path.join(pub, page);
  const src = fs.readFileSync(file, 'utf8');
  const next = src.replace(/[ \t]*<link rel="stylesheet" href="css\/(?!style\.css)[\w-]+\.css">\r?\n/g, '');
  if (next !== src) fs.writeFileSync(file, next);
}

await build({ entryPoints: [path.join(pub, 'css', 'style.css')], outfile: path.join(pub, 'css', 'style.css'), allowOverwrite: true,
  minify: true, loader: { '.css': 'css' }, logLevel: 'warning', charset: 'utf8' });

const after = { files: fs.readdirSync(js).length, bytes: sizeOf(js), css: fs.statSync(path.join(pub, 'css', 'style.css')).size };
const kb = (n) => `${Math.round(n / 1024)} Ko`;
console.log(`JavaScript : ${before.files} fichiers, ${kb(before.bytes)} → ${after.files} fichier(s), ${kb(after.bytes)}`);
console.log(`CSS : ${kb(before.css)} → ${kb(after.css)}`);
