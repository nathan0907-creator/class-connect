// Actions des messages : « Copier » (presse-papiers, texte masqué comme à l'écran), barre d'actions au toucher sur
// tablette, feuille d'options à l'appui long sur téléphone. Le vrai code de ui.js tourne dans une page simulée (linkedom).
// Lancer : node --test tests/actions.test.mjs
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const { window, document } = parseHTML('<!doctype html><html><head></head><body><div class="toasts"></div><div class="modal-root"></div><div class="pm-messages"></div></body></html>');
// Kind of device simulated by matchMedia: 'computer', 'tablet' or 'phone'.
let device = 'computer';
const matchMedia = (q) => ({
  matches: q.includes('min-width: 700px') ? device === 'tablet'
    : q.includes('hover: none') ? device !== 'computer' : false,
});
const historyStub = { state: null, pushes: 0, pushState(s) { this.state = s; this.pushes++; }, back() { this.state = null; } };
Object.assign(globalThis, {
  window, document, Node: window.Node, HTMLElement: window.HTMLElement, matchMedia,
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, location: new URL('http://localhost:5173/'),
  requestAnimationFrame: (f) => setTimeout(f, 0), history: historyStub,
});
window.matchMedia = matchMedia;

const ui = await import('../public/js/ui.js');
const { h, copyText, isTouch, isTablet, openSheet, closeSheet, toggleActions, closeActions, msgActionBar, bindMessagePress } = ui;

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');
const lastToast = () => [...document.querySelectorAll('.toast')].pop();
const setClipboard = (value) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true, writable: true });
const fire = (target, type, props = {}) => {
  const e = new window.Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { pointerType: 'touch', clientX: 10, clientY: 10, ...props });
  target.dispatchEvent(e);
  return e;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('copier un message', () => {
  beforeEach(() => { document.querySelector('.toasts').replaceChildren(); delete document.execCommand; });

  test('utilise le presse-papiers du navigateur et affiche « Copié 📋 »', async () => {
    const seen = [];
    setClipboard({ writeText: async (t) => { seen.push(t); } });
    assert.equal(await copyText('salut la classe'), true);
    assert.deepEqual(seen, ['salut la classe']);
    assert.equal(lastToast().textContent, 'Copié 📋');
    assert.ok(lastToast().classList.contains('toast-success'));
  });

  test('sans navigator.clipboard (page en http sur une tablette) : copie à l\'ancienne, sans laisser de trace', async () => {
    setClipboard(undefined);
    let copied = null;
    document.execCommand = (cmd) => { copied = cmd === 'copy' ? document.querySelector('textarea')?.value : null; return true; };
    assert.equal(await copyText('devoirs pour lundi'), true);
    assert.equal(copied, 'devoirs pour lundi');
    assert.equal(document.querySelectorAll('textarea').length, 0, 'la zone de texte temporaire est retirée');
    assert.equal(lastToast().textContent, 'Copié 📋');
  });

  test('presse-papiers refusé : l\'ancienne méthode prend le relais', async () => {
    setClipboard({ writeText: async () => { throw new Error('NotAllowedError'); } });
    let used = false;
    document.execCommand = () => { used = true; return true; };
    assert.equal(await copyText('x'), true);
    assert.ok(used);
  });

  test('tout échoue : message d\'erreur, pas de « Copié »', async () => {
    setClipboard(undefined);
    document.execCommand = () => false;
    assert.equal(await copyText('x'), false);
    assert.ok(lastToast().classList.contains('toast-error'));
    assert.doesNotMatch(lastToast().textContent, /Copié/);
  });
});

describe('appareils', () => {
  test('ordinateur, tablette, téléphone', () => {
    device = 'computer'; assert.equal(isTouch(), false); assert.equal(isTablet(), false);
    device = 'tablet'; assert.equal(isTouch(), true); assert.equal(isTablet(), true);
    device = 'phone'; assert.equal(isTouch(), true); assert.equal(isTablet(), false);
  });
});

describe('barre d\'actions (tablette)', () => {
  const box = document.querySelector('.pm-messages');
  const msg = (id, actions = [{ icon: 'copy', label: 'Copier', run: () => {} }]) => {
    const el = h('div.msg', { dataset: { id } }, h('div.msg-body', h('div.bubble', h('div.text', `message ${id}`))), msgActionBar(actions));
    el._actions = actions;
    return el;
  };
  beforeEach(() => { closeSheet(true); box.replaceChildren(msg('a'), msg('b')); });

  test('une seule barre ouverte à la fois, un second toucher la ferme', () => {
    const [a, b] = box.querySelectorAll('.msg');
    toggleActions(box, a);
    assert.ok(a.classList.contains('show-actions'));
    toggleActions(box, b);
    assert.ok(!a.classList.contains('show-actions'));
    assert.ok(b.classList.contains('show-actions'));
    toggleActions(box, b);
    assert.ok(!b.classList.contains('show-actions'));
  });

  test('la barre ouverte n\'est pas coupée par le haut de la liste (défilement minimal), rien à la fermeture', () => {
    const [a] = box.querySelectorAll('.msg');
    const calls = [];
    a.querySelector('.msg-actions').scrollIntoView = (opts) => calls.push(opts);
    toggleActions(box, a);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].block, 'nearest');
    toggleActions(box, a);
    assert.equal(calls.length, 1);
  });

  test('toucher ailleurs ferme la barre', () => {
    const [a] = box.querySelectorAll('.msg');
    toggleActions(box, a);
    fire(a.querySelector('.text'), 'pointerdown');
    assert.ok(a.classList.contains('show-actions'), 'toucher le message lui-même ne la ferme pas');
    fire(document.querySelector('.toasts'), 'pointerdown');
    assert.ok(!a.classList.contains('show-actions'));
  });

  test('le bouton « Copier » de la barre a l\'icône copier et lance l\'action', () => {
    let ran = 0;
    const el = msg('c', [{ icon: 'copy', label: 'Copier', title: 'Copier le texte', run: () => { ran++; } }]);
    box.append(el);
    el.classList.add('show-actions');
    const btn = el.querySelector('.msg-actions button');
    assert.ok(btn.querySelector('.ico-copy'));
    assert.equal(btn.getAttribute('aria-label'), 'Copier le texte');
    btn.dispatchEvent(new window.Event('click', { bubbles: true }));
    assert.equal(ran, 1);
    assert.ok(!el.classList.contains('show-actions'), 'la barre se referme après l\'action');
  });

  test('bindMessagePress : un toucher ouvre la barre sur tablette, jamais sur téléphone ni sur ordinateur', () => {
    bindMessagePress(box);
    const [a] = box.querySelectorAll('.msg');
    const tap = (props) => { fire(a.querySelector('.text'), 'pointerdown', props); fire(a.querySelector('.text'), 'pointerup', props); };
    device = 'phone';
    tap();
    assert.ok(!a.classList.contains('show-actions'));
    device = 'computer';
    tap({ pointerType: 'mouse', button: 0 });
    assert.ok(!a.classList.contains('show-actions'), 'ordinateur : la barre vient au survol (CSS), pas au clic');
    device = 'tablet';
    tap();
    assert.ok(a.classList.contains('show-actions'));
    tap();
    assert.ok(!a.classList.contains('show-actions'));
    device = 'computer';
  });

  test('tablette avec souris ou trackpad (iPad + clavier) : le clic gauche ouvre la barre, pas le clic droit', () => {
    bindMessagePress(box);
    device = 'tablet';
    const [a] = box.querySelectorAll('.msg');
    const click = (button) => {
      fire(a.querySelector('.text'), 'pointerdown', { pointerType: 'mouse', button });
      fire(a.querySelector('.text'), 'pointerup', { pointerType: 'mouse', button });
    };
    click(2);
    assert.ok(!a.classList.contains('show-actions'));
    click(0);
    assert.ok(a.classList.contains('show-actions'));
    closeActions();
    device = 'computer';
  });

  test('la liste redessinée pendant le geste (nouveau message, « Vu ») : on agit sur le message tel qu\'il est maintenant', async () => {
    bindMessagePress(box);
    device = 'tablet';
    const old = box.querySelector('.msg');
    fire(old.querySelector('.text'), 'pointerdown');
    box.replaceChildren(msg('a'), msg('b'));
    const fresh = box.querySelector('.msg');
    fire(fresh.querySelector('.text'), 'pointerup');
    assert.ok(fresh.classList.contains('show-actions'), 'la barre s\'ouvre sur le message affiché');
    closeActions();
    fire(fresh.querySelector('.text'), 'pointerdown');
    box.replaceChildren(msg('a'), msg('b'));
    const again = box.querySelector('.msg');
    await wait(500);
    assert.ok(document.querySelector('.sheet-backdrop:not(.closing)'), 'la feuille s\'ouvre quand même');
    assert.ok(again.classList.contains('held'), 'et met en avant le message affiché');
    fire(again.querySelector('.text'), 'pointerup');
    closeSheet(true);
    device = 'computer';
  });

  test('appui long sur un lien : le menu du navigateur (« Copier le lien ») reste disponible', () => {
    bindMessagePress(box);
    device = 'phone';
    const el = msg('f');
    const link = h('a', { href: 'https://example.org' }, 'lien');
    el.querySelector('.text').append(link);
    box.append(el);
    assert.ok(fire(el.querySelector('.text'), 'contextmenu').defaultPrevented, 'sur le texte : notre feuille, pas le menu');
    assert.ok(!fire(link, 'contextmenu').defaultPrevented, 'sur un lien : le menu du navigateur');
    device = 'computer';
  });

  test('bindMessagePress : un appui long ouvre la feuille avec « Copier »', async () => {
    bindMessagePress(box);
    device = 'phone';
    let copied = 0;
    const el = msg('d', [{ icon: 'copy', label: 'Copier', run: () => { copied++; } }]);
    box.append(el);
    fire(el.querySelector('.text'), 'pointerdown');
    await wait(500);
    const sheet = document.querySelector('.sheet-backdrop:not(.closing) .msg-sheet');
    assert.ok(sheet, 'la feuille est ouverte');
    assert.ok(el.classList.contains('held'));
    const copy = [...sheet.querySelectorAll('.sheet-action')].find((b) => b.textContent === 'Copier');
    assert.ok(copy?.querySelector('.ico-copy'), 'l\'action Copier a l\'icône copier');
    // Lifting the finger: no tap, no "click" on what was under it.
    fire(el.querySelector('.text'), 'pointerup');
    assert.ok(!el.classList.contains('show-actions'));
    const click = fire(el.querySelector('.text'), 'click');
    assert.ok(click.defaultPrevented);
    copy.dispatchEvent(new window.Event('click', { bubbles: true }));
    assert.equal(copied, 1);
    assert.ok(!el.classList.contains('held'));
    assert.equal(document.querySelector('.sheet-backdrop:not(.closing)'), null);
    device = 'computer';
  });

  test('un message sans action (illisible) n\'ouvre rien', async () => {
    bindMessagePress(box);
    device = 'tablet';
    const el = msg('e', []);
    box.append(el);
    fire(el.querySelector('.text'), 'pointerdown');
    await wait(500);
    fire(el.querySelector('.text'), 'pointerup');
    assert.equal(document.querySelector('.sheet-backdrop:not(.closing)'), null);
    assert.ok(!el.classList.contains('show-actions'));
    device = 'computer';
  });
});

describe('feuille d\'options', () => {
  test('ouvre, garde une seule entrée d\'historique, se ferme avec Annuler', () => {
    closeSheet(true);
    historyStub.state = null;
    const before = historyStub.pushes;
    const el = h('div.msg');
    document.body.append(el);
    openSheet({ el, actions: [{ icon: 'copy', label: 'Copier', run: () => {} }] });
    openSheet({ el, actions: [{ icon: 'copy', label: 'Copier', run: () => {} }] });
    assert.equal(historyStub.pushes - before, 1, 'remplacer une feuille ouverte ne crée pas une 2e entrée');
    assert.equal(document.querySelectorAll('.sheet-backdrop:not(.closing)').length, 1);
    document.querySelector('.sheet-backdrop:not(.closing) .sheet-cancel').dispatchEvent(new window.Event('click', { bubbles: true }));
    assert.equal(document.querySelector('.sheet-backdrop:not(.closing)'), null);
    assert.ok(!el.classList.contains('held'));
    closeActions();
  });

  test('accessible au clavier : « ⋯ » ouvre la feuille avec le focus dedans, Tab y reste, Échap la ferme et rend le focus', async () => {
    // linkedom has no focus: a small stand-in.
    let focused = document.body;
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => focused });
    const proto = window.HTMLElement.prototype;
    const { focus, blur } = proto;
    proto.focus = function () { focused = this; };
    proto.blur = function () { if (focused === this) focused = document.body; };
    const key = (k, shiftKey = false) => {
      const e = new window.Event('keydown', { bubbles: true, cancelable: true });
      Object.assign(e, { key: k, shiftKey });
      document.dispatchEvent(e);
      return e;
    };
    try {
      closeSheet(true);
      const more = h('button', { type: 'button', 'aria-label': 'Plus d\'options' }, '⋯');
      const el = h('div.msg', h('div.msg-actions', more));
      document.body.append(el);
      more.focus();
      const { sheet } = openSheet({ el, actions: [{ icon: 'copy', label: 'Copier', run: () => {} }, { icon: 'flag', label: 'Signaler', run: () => {} }] });
      assert.equal(sheet.getAttribute('aria-modal'), 'true');
      await wait(5);
      const btns = [...sheet.querySelectorAll('button')];
      assert.equal(focused, btns[0], 'le focus entre dans la feuille');
      btns[btns.length - 1].focus();
      assert.ok(key('Tab').defaultPrevented);
      assert.equal(focused, btns[0], 'Tab après le dernier bouton revient au premier');
      key('Tab', true);
      assert.equal(focused, btns[btns.length - 1], 'Maj+Tab avant le premier va au dernier');
      key('Escape');
      assert.equal(document.querySelector('.sheet-backdrop:not(.closing)'), null, 'Échap ferme la feuille');
      assert.equal(focused, more, 'le focus revient sur « ⋯ »');

      // Opened with a finger (nothing focused in the message): the focus is not moved.
      more.blur();
      openSheet({ el, actions: [{ icon: 'copy', label: 'Copier', run: () => {} }] });
      await wait(5);
      assert.equal(focused, document.body);
      closeSheet(true);
      el.remove();
    } finally {
      proto.focus = focus;
      proto.blur = blur;
      delete document.activeElement;
    }
  });
});

describe('câblage dans l\'appli', () => {
  const chat = read('public/js/chat.js');
  const pm = read('public/js/pm.js');
  const dm = read('public/js/dm.js');
  const style = read('public/css/style.css');
  const shell = read('public/css/shell.css');

  test('chat : « Copier » est dans la barre (pas sheetOnly), avec l\'icône copier, et copie le texte masqué', () => {
    const entry = chat.match(/\{ icon: 'copy'[^}]*\}[^}]*\}/s)?.[0] || '';
    assert.match(entry, /label: 'Copier'/);
    assert.doesNotMatch(entry, /sheetOnly/);
    assert.match(entry, /copyText\(maskBad\(maskBanned\(/);
  });

  test('chat : la barre est reconstruite après le déchiffrement et à chaque modification', () => {
    const fill = chat.slice(chat.indexOf('async function fillBubble'), chat.indexOf('const escapeRe'));
    assert.ok(fill.indexOf('refreshActions(el)') > fill.indexOf('await decryptRow(row)'));
    assert.ok(fill.indexOf('refreshActions(el)') < fill.indexOf('if (!payload)'), 'avant le retour anticipé (message illisible)');
    const mod = chat.slice(chat.indexOf('function onModified'), chat.indexOf('function flags'));
    assert.ok(mod.indexOf('refreshActions(el)') > mod.indexOf('el._row = row'));
  });

  test('messages privés et délégués : Copier (texte masqué), appui long et barre', () => {
    for (const src of [pm, dm]) {
      assert.match(src, /icon: 'copy', label: 'Copier'/);
      assert.match(src, /maskBad\(r\.text\)/);
      assert.match(src, /bindMessagePress\(/);
      assert.match(src, /msgActionBar\(/);
      // Drawn again for a « Vu »: whoever scrolled up to copy an older message is not sent back to the bottom.
      assert.match(src, /box\.scrollTop = stay \? top : box\.scrollHeight/);
    }
  });

  test('délégués : le formulaire d\'envoi est bien celui de la conversation avec les délégués', () => {
    // .pm-composer also has the dm-composer class and comes first in the page.
    assert.match(dm, /\$\('#panel-dm \.dm-view \.dm-composer'\)/);
  });

  test('chat : appui long sur un lien = menu du navigateur ; souris d\'une tablette = comme un doigt', () => {
    assert.match(chat, /addEventListener\('contextmenu'[^\n]*!e\.target\.closest\('a'\)/);
    assert.match(chat, /if \(!isTouch\(\) \|\| \(e\.pointerType === 'mouse' && e\.button !== 0\)\)/);
  });

  test('CSS : icône copier, pas de barre sur téléphone, barre au toucher sur tablette (mêmes seuils que isTablet)', () => {
    assert.match(style, /\.ico-copy \{ --i: url\(/);
    assert.match(style, /\(max-width: 699\.98px\)[^{]*\(max-height: 499\.98px\)\s*\{\s*\.msg-actions \{ display: none !important; \}/);
    assert.match(shell, /@media \(hover: none\) and \(pointer: coarse\) and \(min-width: 700px\) and \(min-height: 500px\)/);
    assert.match(shell, /\.msg:not\(\.show-actions\) \.msg-actions \{ opacity: 0;/);
    assert.match(shell, /\.msg\.show-actions \.msg-actions \{ opacity: 1;/);
    // keyboard on a tablet: the focused button is never invisible
    assert.match(shell, /\.msg:has\(\.msg-actions :focus-visible\) \.msg-actions \{ opacity: 1;/);
    assert.match(read('public/js/ui.js'), /min-width: 700px\) and \(min-height: 500px\)/);
  });
});
