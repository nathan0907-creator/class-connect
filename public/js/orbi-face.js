// Orbi's drawing, used by the mascot (mascot.js) and by the installation guide (install-guide.js).
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const INK = '#0b1f44';
const eye = (cx) => svg('g', { class: 'ob-eye' },
  svg('ellipse', { cx, cy: 44, rx: 10, ry: 12, fill: '#fff' }),
  svg('circle', { class: 'ob-pupil', cx, cy: 46, r: 5.5, fill: INK }),
  svg('circle', { cx: cx + 2, cy: 43, r: 2, fill: '#fff' }));
let count = 0;
export const drawOrb = (id = `ob-g${++count}`) => svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
  svg('defs', {}, svg('radialGradient', { id, cx: '.35', cy: '.3', r: '.8' },
    ...[['0', '#bdeeff'], ['.45', '#43b6ff'], ['1', '#1557d6']].map(([offset, c]) => svg('stop', { offset, 'stop-color': c })))),
  svg('ellipse', { class: 'ob-ring', cx: 50, cy: 12, rx: 17, ry: 5, fill: 'none', stroke: '#8fe3ff', 'stroke-width': 3 }),
  svg('circle', { cx: 50, cy: 56, r: 38, fill: `url(#${id})` }),
  eye(37), eye(63),
  svg('path', { class: 'ob-smile', d: 'M38 66Q50 76 62 66', fill: 'none', stroke: INK, 'stroke-width': 3.5, 'stroke-linecap': 'round' }),
  svg('g', { class: 'ob-jaw' }, svg('ellipse', { cx: 50, cy: 73, rx: 17, ry: 14, fill: INK }), svg('ellipse', { cx: 50, cy: 81, rx: 10, ry: 5, fill: '#ff7b9c' })),
  svg('ellipse', { cx: 36, cy: 30, rx: 10, ry: 6, fill: '#fff', opacity: '.45', transform: 'rotate(-28 36 30)' }));
