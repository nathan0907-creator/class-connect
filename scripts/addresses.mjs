// The same sources are published at two addresses: the new one (Cloudflare Pages, which sets CF_PAGES during its build,
// site at the root) and the old one (GitHub Pages, under /class-connect/), which keeps working and offers the new one (see
// move.js). Called by optimize.mjs, on the files about to be published only: links to the site itself (canonical address,
// share image, site map) and base of the 404 page.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const onCloudflare = () => !!process.env.CF_PAGES;

export async function setAddresses(pub, cloudflare = onCloudflare()) {
  const { OLD_SITE, NEW_SITE, MOVE_OPEN } = await import(pathToFileURL(path.join(pub, 'js', 'config.js')).href);
  if (!cloudflare && !MOVE_OPEN) return 'adresse actuelle inchangée';
  const edit = (name, fn) => { const f = path.join(pub, name); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); };
  const pages = fs.readdirSync(pub).filter((f) => f.endsWith('.html'));
  for (const f of [...pages, 'sitemap.xml', 'robots.txt']) {
    // Cloudflare serves « cgu.html » as « /cgu ».
    edit(f, (s) => s.replaceAll(OLD_SITE, NEW_SITE).replace(new RegExp(`${NEW_SITE.replaceAll('.', '\\.')}([\\w-]+)\\.html`, 'g'), `${NEW_SITE}$1`));
  }
  if (cloudflare) { edit('404.html', (s) => s.replace('<base href="/class-connect/">', '<base href="/">')); return `nouvelle adresse : ${NEW_SITE}`; }
  return `ancienne adresse, qui propose ${NEW_SITE}`;
}
