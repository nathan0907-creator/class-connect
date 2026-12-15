// Le vrai service worker (public/sw.js) exécuté à part : partage depuis une autre appli, et seulement depuis elle.
// Lancer : npm run test:client
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const SCOPE = 'https://exemple.test/class-connect/';
function worker() {
  const stores = new Map();
  const caches = {
    open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n); return { put: async (k, v) => { m.set(k, v); }, match: async (k) => m.get(k) }; },
    delete: async (n) => stores.delete(n), keys: async () => [...stores.keys()], match: async () => undefined,
  };
  const handlers = {};
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, location: new URL(`${SCOPE}sw.js`), registration: { scope: SCOPE }, clients: { claim: async () => {} }, skipWaiting: async () => {} };
  vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8'),
    { self, caches, URL, Response, Request, JSON, Promise, Date, String, console, indexedDB: {}, crypto, TextEncoder, TextDecoder, atob, Uint8Array });
  return { handlers, stores };
}
async function post({ site = null, referrer = '' }) {
  const { handlers, stores } = worker();
  const form = new FormData();
  form.append('text', 'bonjour');
  form.append('files', new File(['x'], 'devoirs.jpg', { type: 'image/jpeg' }));
  let res;
  handlers.fetch({
    request: { method: 'POST', url: `${SCOPE}?share-target`, referrer, headers: new Headers(site ? { 'Sec-Fetch-Site': site } : {}), formData: async () => form },
    respondWith: (p) => { res = p; },
  });
  return { to: (await res).headers.get('location'), kept: stores.has('cc-share') };
}

test('un vrai partage (menu du téléphone) est gardé', async () => {
  for (const p of [{}, { site: 'none' }, { referrer: SCOPE }]) assert.deepEqual(await post(p), { to: `${SCOPE}?shared=1`, kept: true });
});
test('un formulaire envoyé par un autre site est ignoré', async () => {
  for (const p of [{ site: 'cross-site' }, { site: 'same-site' }, { referrer: 'https://pirate.example/' }, { referrer: 'about:client' }]) {
    assert.deepEqual(await post(p), { to: SCOPE, kept: false }, JSON.stringify(p));
  }
});
test('les bibliothèques gardées sans contrôle par l\'ancienne version sont effacées', async () => {
  const { handlers, stores } = worker();
  for (const n of ['cc-cdn-v1', 'cc-cdn-v2', 'cc-shell-old', 'cc-shell-dev', 'cc-share']) stores.set(n, new Map());
  let done;
  handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.deepEqual([...stores.keys()].sort(), ['cc-cdn-v2', 'cc-share', 'cc-shell-dev']);
});
