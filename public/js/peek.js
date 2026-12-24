// 👀 Les gardiens du mot de passe : quatre petites formes au-dessus du formulaire de connexion.
// Elles suivent la souris et ce qu'on tape, se penchent quand le mot de passe est caché, se retournent et se cachent
// les yeux quand on l'affiche, secouent la tête en cas d'erreur et sautent de joie à la réussite.
// Easter egg : toucher 5 fois la même forme lui met des lunettes de soleil.

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};

// name, colour, body shape, eyes centre [x, y], eye gap, feet line
const CAST = [
  { id: 'cube', fill: '#8b6cff', dark: '#6a4be0', x: 52, eyes: [0, -58], gap: 15, shape: () => el('rect', { x: -27, y: -84, width: 54, height: 84, rx: 14 }) },
  { id: 'pic', fill: '#ff7a6b', dark: '#e0584a', x: 112, eyes: [0, -30], gap: 11, shape: () => el('path', { d: 'M-4.5 -60Q0 -68 4.5 -60L32 -9Q36 0 26 0H-26Q-36 0 -32 -9Z' }) },
  { id: 'bulle', fill: '#4fc3ff', dark: '#2a9fdc', x: 176, eyes: [0, -44], gap: 14, shape: () => el('circle', { cx: 0, cy: -30, r: 31 }) },
  { id: 'gelule', fill: '#ffc94a', dark: '#e0a526', x: 232, eyes: [0, -48], gap: 10, shape: () => el('rect', { x: -19, y: -70, width: 38, height: 70, rx: 19 }) },
];

function character(c) {
  const [ex, ey] = c.eyes;
  const eye = (s) => el('g', { class: 'pk-eye', transform: `translate(${ex + (s * c.gap) / 2} ${ey})` },
    el('circle', { class: 'pk-white', r: 5.6, fill: '#fff' }), el('circle', { class: 'pk-pupil', r: 2.7, fill: '#1c1530' }),
    el('path', { class: 'pk-lid', d: 'M-5 0Q0 4.5 5 0', fill: 'none', stroke: '#1c1530', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  // an arm coming from the side, and a hand with three fingers laid over the eye
  const hand = (s) => {
    const x = ex + s * (c.gap / 2);
    return el('g', { class: `pk-hand ${s < 0 ? 'l' : 'r'}` },
      el('path', { d: `M${ex + s * (c.gap / 2 + 15)} ${ey + 30}Q${x + s * 14} ${ey + 8} ${x} ${ey + 3}`, fill: 'none', stroke: c.dark, 'stroke-width': 7, 'stroke-linecap': 'round' }),
      ...[-4.6, 0, 4.6].map((k) => el('rect', { x: x + k - 2.4, y: ey - 9, width: 4.8, height: 11, rx: 2.4, fill: c.dark })),
      el('ellipse', { cx: x, cy: ey + 1.5, rx: 7.6, ry: 5.8, fill: c.dark }));
  };
  const body = c.shape();
  body.setAttribute('fill', c.fill);
  const glasses = el('g', { class: 'pk-glasses' },
    ...[-1, 1].map((s) => el('rect', { x: ex + (s * c.gap) / 2 - 7, y: ey - 5, width: 14, height: 10, rx: 4, fill: '#15102a' })),
    el('path', { d: `M${ex - c.gap / 2 + 6} ${ey - 2}H${ex + c.gap / 2 - 6}`, stroke: '#15102a', 'stroke-width': 2 }));
  const face = el('g', { class: 'pk-face' }, eye(-1), eye(1),
    el('path', { class: 'pk-mouth', d: `M${ex - 6} ${ey + 11}Q${ex} ${ey + 16} ${ex + 6} ${ey + 11}`, fill: 'none', stroke: '#1c1530', 'stroke-width': 2, 'stroke-linecap': 'round' }),
    el('ellipse', { class: 'pk-o', cx: ex, cy: ey + 13, rx: 3.2, ry: 3.8, fill: '#1c1530' }), glasses);
  const inner = el('g', { class: 'pk-lean' }, el('g', { class: 'pk-turn' }, body), face, hand(-1), hand(1));
  return el('g', { class: `pk pk-${c.id}`, transform: `translate(${c.x} 96)` }, el('ellipse', { rx: 30, ry: 4, fill: '#0004' }), el('g', { class: 'pk-hop' }, inner));
}

export function initPeek(card) {
  const svg = el('svg', { viewBox: '0 0 284 102', class: 'peek-svg', 'aria-hidden': 'true' });
  const cast = CAST.map(character);
  svg.append(...cast);
  const box = document.createElement('div');
  box.className = 'peek';
  box.append(svg);
  card.querySelector('.steps').before(box);

  const passwordStep = () => card.querySelector('form.step.active input[data-pw]');
  const pupils = [...svg.querySelectorAll('.pk-pupil')];
  let field = null;      // the focused field
  let timer = 0;
  const look = (dx, dy) => pupils.forEach((p) => p.setAttribute('transform', `translate(${dx.toFixed(1)} ${dy.toFixed(1)})`));
  const mood = (name, ms = 0) => {
    clearTimeout(timer);
    box.dataset.mood = name;
    if (ms) timer = setTimeout(update, ms);
  };
  function update() {
    box.hidden = !passwordStep() && !box.dataset.final;
    const pws = [...card.querySelectorAll('form.step.active input[data-pw]')];
    if (pws.some((i) => i.type === 'text' && (i.value || i === field))) return mood('shy');
    if (field?.dataset.pw !== undefined) {
      mood('watch');
      look(Math.max(-2.4, Math.min(2.4, -2 + field.value.length * 0.22)), 2.2);
      return undefined;
    }
    mood('idle');
    if (field) look(Math.max(-2.4, Math.min(2.4, -2 + field.value.length * 0.25)), 2);
    return undefined;
  }
  card.addEventListener('focusin', (e) => { if (e.target.matches('input:not([type=checkbox])')) { field = e.target; update(); } });
  card.addEventListener('focusout', () => { field = null; setTimeout(update, 120); });
  card.addEventListener('input', () => update());
  card.addEventListener('click', (e) => { if (e.target.closest('.pw-eye')) setTimeout(update, 0); });
  addEventListener('pointermove', (e) => {
    if (box.hidden || field || box.dataset.mood !== 'idle') return;
    const r = svg.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const k = 2.4 / Math.max(90, Math.hypot(dx, dy));
    look(dx * k, dy * k);
  }, { passive: true });

  // wrong password, passwords that differ… → heads shake
  new MutationObserver(() => { if (card.querySelector('.form-error').textContent) mood('no', 1100); })
    .observe(card.querySelector('.form-error'), { childList: true, characterData: true, subtree: true });
  // step changes, and the success tick of the stage
  new MutationObserver(() => {
    const stage = card.querySelector('.stage');
    const busy = card.querySelector('[data-step="busy"]').classList.contains('active');
    if (busy && box.dataset.final) {
      const won = stage.classList.contains('success');
      if (won && box.dataset.mood !== 'happy') confetti(card);
      mood(won ? 'happy' : 'wait');
      box.hidden = false;
      return;
    }
    delete box.dataset.final;
    update();
  }).observe(card, { attributes: true, attributeFilter: ['class'], subtree: true });
  card.addEventListener('submit', (e) => { if (e.target.querySelector('input[data-pw]')) box.dataset.final = '1'; }, true);

  // easter egg
  cast.forEach((g) => {
    let taps = 0;
    g.addEventListener('click', () => {
      g.classList.remove('boing'); void g.getBoundingClientRect(); g.classList.add('boing');
      if (++taps % 5 === 0) g.classList.toggle('cool');
    });
  });
  update();
}

/** A burst of little shapes when the account is created or the connection succeeds. */
function confetti(card) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('eco')) return;
  const layer = document.createElement('div');
  layer.className = 'pk-confetti';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 36; i++) {
    const p = document.createElement('i');
    const a = (i / 36) * Math.PI * 2;
    const d = 70 + Math.random() * 130;
    // property by property: the site's security policy refuses whole style strings
    const vars = { '--x': `${Math.cos(a) * d}px`, '--y': `${Math.sin(a) * d - 60}px`, '--r': `${Math.random() * 720 - 360}deg`, '--d': `${Math.random() * 0.15}s` };
    for (const [k, v] of Object.entries(vars)) p.style.setProperty(k, v);
    p.style.background = CAST[i % CAST.length].fill;
    if (i % 3 === 0) p.style.borderRadius = '50%';
    layer.append(p);
  }
  card.append(layer);
  setTimeout(() => layer.remove(), 1800);
}
