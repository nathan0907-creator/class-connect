// The page's side of Orbi's AI (orbi-brain.js): is this device able to run it, downloading it once with the person's
// agreement, asking a question, removing it. Nothing is downloaded without a tap on the button.
const ON = 'cc-orbi-ia';          // downloaded on this device
const TRYING = 'cc-orbi-essai';   // set while the model starts: still there at the next launch = the page crashed
const CACHE = 'cc-orbi-ia';
export const BRAIN_MB = 760;
const IDLE = 3 * 60e3;            // then the memory is given back

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* ignore */ } };
const isApple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const brainOn = () => get(ON) === '1';
/** '' when this device can run it, otherwise why not (said by Orbi). */
export async function whyNot() {
  if (get(TRYING) === '1') return 'Mon cerveau est trop lourd pour cet appareil : la dernière fois, l\'appli a planté.';
  if (isApple()) return 'Mon cerveau ne tient pas encore dans un iPhone ou un iPad.';
  // Chrome says at most 8 (GB). A phone needs more margin than a computer.
  if (navigator.deviceMemory && navigator.deviceMemory < (/android/i.test(navigator.userAgent) ? 8 : 4)) return 'Mon cerveau demande un appareil avec plus de mémoire.';
  try {
    const gpu = await navigator.gpu?.requestAdapter();
    if (!gpu?.features.has('shader-f16')) return 'Mon cerveau demande un navigateur ou un appareil plus récent.';
    const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) || {};
    if (!brainOn() && quota - usage < 2e9) return 'Il n\'y a pas assez de place libre sur cet appareil pour mon cerveau.';
  } catch { return 'Mon cerveau ne marche pas dans ce navigateur.'; }
  return '';
}

let worker = null;
let loading = null;
let job = null;
let idle = 0;
let count = 0;

export function sleep() {
  clearTimeout(idle);
  worker?.terminate();
  worker = null; loading = null;
  set(TRYING, null);
  job?.reject(new Error('stopped')); job = null;
}
globalThis.addEventListener?.('pagehide', () => set(TRYING, null));   // closed normally: not a crash

/** Starts the model (downloads it the first time). onProgress(0…1). */
export function wake(onProgress) {
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    // Same version as this file (« ?v= » added when publishing).
    worker = new Worker(new URL(`js/orbi-brain.js${new URL(import.meta.url).search}`, document.baseURI), { type: 'module' });
    const fail = (message) => { sleep(); reject(new Error(message)); };
    if (brainOn()) set(TRYING, '1');
    worker.onerror = (e) => fail(e.message || 'worker');
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        const done = data.loaded / Math.max(data.total, BRAIN_MB * 1e6);
        if (done > 0.99) set(TRYING, '1');
        onProgress?.(Math.min(1, done));
      } else if (data.type === 'ready') { set(TRYING, null); set(ON, '1'); resolve(); }
      else if (data.type === 'text') { if (job?.id === data.id) job.onText(data.text); }
      else if (data.type === 'done') { if (job?.id === data.id) { job.resolve(); job = null; } }
      else if (data.type === 'error') { if (job && job.id === data.id) { job.reject(new Error(data.message)); job = null; } else fail(data.message); }
    };
    worker.postMessage({ type: 'load' });
  });
  return loading;
}

export const stop = () => worker?.postMessage({ type: 'stop' });

/** Asks the model; onText receives the answer piece by piece. */
export async function think(messages, onText) {
  clearTimeout(idle);
  await wake();
  try {
    await new Promise((resolve, reject) => { job = { id: ++count, onText, resolve, reject }; worker.postMessage({ id: job.id, messages }); });
  } finally { clearTimeout(idle); idle = setTimeout(sleep, IDLE); }
}

/** Removes the model from the device. */
export async function forget() {
  sleep();
  set(ON, null);
  await caches.delete(CACHE);
}
