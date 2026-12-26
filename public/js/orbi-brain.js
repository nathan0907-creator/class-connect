// Orbi's AI, in its own worker: LFM2.5 1.2B (Liquid AI, speaks French) run by the device's graphics chip.
// No account, no key, no limit: the model is downloaded once, then the questions never leave the device.
// Loaded from inside the worker (a top-level import would follow the page's rules, which only allow the site's own workers).
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

const MODEL = 'LiquidAI/LFM2.5-1.2B-Instruct-ONNX';
const REVISION = '10f72e70abf67ac0fd7ebf15bc5854726891d864';   // always this exact version
let lib = null;
let stopper = null;
let brain = null;

async function load() {
  lib = await import(LIB);
  lib.env.cacheKey = 'cc-orbi-ia';
  lib.env.allowLocalModels = false;
  stopper = new lib.InterruptableStoppingCriteria();
  const files = new Map();
  brain = await lib.pipeline('text-generation', MODEL, {
    revision: REVISION, dtype: 'q4f16', device: 'webgpu',
    progress_callback: (p) => {
      if (!p.file || !p.total) return;
      files.set(p.file, [p.loaded ?? p.total, p.total]);
      const sum = [...files.values()].reduce((a, [l, t]) => [a[0] + l, a[1] + t], [0, 0]);
      postMessage({ type: 'progress', loaded: sum[0], total: sum[1] });
    },
  });
  postMessage({ type: 'ready' });
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') return void await load();
    if (data.type === 'stop') return void stopper?.interrupt();
    stopper.reset();
    const streamer = new lib.TextStreamer(brain.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: (text) => postMessage({ type: 'text', id: data.id, text }) });
    await brain(data.messages, { max_new_tokens: 260, do_sample: false, repetition_penalty: 1.05, streamer, stopping_criteria: stopper });
    postMessage({ type: 'done', id: data.id });
  } catch (err) { postMessage({ type: 'error', id: data.id, message: String(err?.message || err) }); }
};
