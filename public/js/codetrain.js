// The invitation code as 8 boxes. On validation they turn grey, roll like a train into a ring and spin while the code is
// checked, then turn green one after the other; if the code is wrong, the last one turns red, then all of them, and they go back in line.
// When nobody could tell (no network…), they just go back in line, without a colour.
// The real <input> stays on top (invisible): keyboard, paste and screen readers work as with a normal field.
import { h } from './ui.js';
import { readCode, CODE_RE } from './invite.js';

const N = 8;
const made = new WeakMap();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || ['calm', 'eco'].some((c) => document.body.classList.contains(c));
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

export function codeTrain(input) {
  if (made.has(input)) return made.get(input);
  const boxes = Array.from({ length: N }, () => h('span.ct-box'));
  const line = h('span.ct-line', { 'aria-hidden': 'true' }, boxes.slice(0, 4), h('span.ct-dash'), boxes.slice(4));
  const root = h('span.ct');
  input.before(root);
  root.append(line, input);
  let running = false;

  const render = () => {
    const chars = input.value.replace('-', '');
    boxes.forEach((b, i) => {
      b.textContent = chars[i] || '';
      b.classList.toggle('full', !!chars[i]);
      b.classList.toggle('next', i === Math.min(chars.length, N - 1) && document.activeElement === input);
    });
  };
  input.addEventListener('input', () => {
    input.value = readCode(input.value);   // a pasted link or message is reduced to its code
    boxes.forEach((b) => b.classList.remove('ok', 'bad'));
    render();
  });
  // A whole code pasted over another one replaces it (the field may still hold the wrong one).
  input.addEventListener('paste', (e) => {
    const code = readCode(e.clipboardData?.getData('text') || '');
    if (!CODE_RE.test(code)) return;
    e.preventDefault();
    input.value = code;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  input.addEventListener('focus', render);
  input.addEventListener('blur', render);
  input.form?.addEventListener('reset', () => setTimeout(render));
  render();

  /**
   * Starts the ring. Returns finish(result): true = right code (green), false = wrong code (red), null = unknown (no
   * network…: the boxes go back in line as they were). Resolves when the show is over.
   */
  function run() {
    render();
    if (running) return async () => {};
    running = true;
    input.disabled = true;
    boxes.forEach((b) => { b.classList.remove('ok', 'bad', 'next'); b.classList.add('grey'); });
    const still = calm();
    const home = boxes.map((b) => ({ x: b.offsetLeft + b.offsetWidth / 2, y: b.offsetTop + b.offsetHeight / 2 }));
    const radius = Math.max(56, boxes[0].offsetWidth * 1.75);
    const height = line.offsetHeight;
    const tall = radius * 2 + boxes[0].offsetHeight;
    const cx = line.offsetWidth / 2;
    const t0 = performance.now();
    let back = 0;   // when the boxes started to go home
    let frame = 0;
    const tick = (t) => {
      const home01 = back ? ease(Math.min(1, (t - back) / 600)) : 0;
      let grown = 0;
      boxes.forEach((b, i) => {
        const p = ease(Math.min(1, Math.max(0, (t - t0 - i * 70) / 700))) * (1 - home01);   // one after the other: a train
        grown = Math.max(grown, p);
        const a = -Math.PI / 2 + (i / N) * Math.PI * 2 + (t - t0) / 420;
        const x = cx + Math.cos(a) * radius;
        const y = tall / 2 + Math.sin(a) * radius;
        b.style.translate = `${(x - home[i].x) * p}px ${(y - home[i].y) * p}px`;
        b.style.rotate = `${Math.sin(a) * 8 * p}deg`;
      });
      line.style.height = `${height + (tall - height) * grown}px`;
      frame = requestAnimationFrame(tick);
    };
    if (!still) { root.classList.add('spin'); frame = requestAnimationFrame(tick); }

    const goHome = async () => {
      if (still) return;
      back = performance.now();
      await wait(650);
      cancelAnimationFrame(frame);
      root.classList.remove('spin');
      line.style.height = '';
      boxes.forEach((b) => { b.style.translate = ''; b.style.rotate = ''; });
    };

    return async (ok) => {
      if (!still) await wait(Math.max(0, (ok == null ? 900 : 1500) - (performance.now() - t0)));
      if (ok == null) {
        boxes.forEach((b) => b.classList.remove('grey'));
        await goHome();
        input.disabled = false;
        running = false;
        return;
      }
      for (let i = 0; i < N - 1; i++) {
        boxes[i].classList.replace('grey', 'ok');
        await wait(still ? 30 : 130);
      }
      if (ok) boxes[N - 1].classList.replace('grey', 'ok');
      else {
        // the last one turns red, then the red goes back up the train: the whole ring says « wrong code »,
        // so nobody thinks only the last character is
        await wait(still ? 0 : 260);
        boxes[N - 1].classList.replace('grey', 'bad');
        await wait(still ? 30 : 320);
        for (let i = N - 2; i >= 0; i--) {
          boxes[i].classList.replace('ok', 'bad');
          await wait(still ? 20 : 90);
        }
      }
      await wait(still ? 200 : 750);
      if (!ok) await goHome();
      else {
        // the ring keeps turning until the next screen takes over
        setTimeout(() => {
          cancelAnimationFrame(frame);
          root.classList.remove('spin');
          line.style.height = '';
          boxes.forEach((b) => { b.style.translate = ''; b.style.rotate = ''; b.classList.remove('ok'); });
          render();
        }, 900);
      }
      input.disabled = false;
      running = false;
    };
  }

  const api = { run, render };
  made.set(input, api);
  return api;
}

/** Calls `send` as soon as the field holds a whole code (8th character typed, code or link pasted): once per different code. */
export function sendWhenFull(input, send) {
  let last = '';
  input.addEventListener('input', () => {
    if (!CODE_RE.test(input.value) || input.value === last) return;
    if (send(input.value) !== false) last = input.value;
  });
  input.form?.addEventListener('reset', () => { last = ''; });   // refused or cancelled: the same code may be sent again
  return { sent: (code) => { last = code; } };
}
