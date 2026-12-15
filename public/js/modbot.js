// 🤖 Modération automatique. Messages are end-to-end encrypted, so no server can read them: the bot runs ON EACH
// DEVICE and nothing it reads ever leaves the device (no server, no third-party API). It:
//   - reads text the way a teenager would write it to get around a filter (« pu7e », « p.u.t.e », « puuute »,
//     « s4l0pe », « f**k », Cyrillic look-alikes, invisible characters…) and grades it with the lexicon (lexicon.js);
//   - spots threats, incitement to self-harm, requests for intimate photos, and distress (help numbers, never a block);
//   - warns (never blocks) about personal data (phone, e-mail, address, « viens chez moi ») and spam;
//   - checks photos, GIF frames and video frames for nudity with an AI model running in the browser (nsfwjs),
//     downloaded only the first time it is needed;
//   - keeps a tiny local « strike » counter (timestamps only, never the text) to slow down someone who keeps
//     trying variants.
//
// FAIL-SAFE POLICY (images)
//   - Sending (checkImage / checkGifFrames / checkVideo / checkMedia): if the model can't load or the check times
//     out, the file is REFUSED with { unverified: true, retry: true } so the UI can say « vérification impossible,
//     réessaie ». Text is never affected (text moderation needs no download).
//   - Displaying (checkImageElement) and calls (explicitFrame): if the check can't run, nothing is blurred (the app
//     must stay usable on a school network that blocks the CDN), the result says { verdict: 'unknown',
//     unverified: true } and moderationStatus() returns 'failed' so the UI can show « modération indisponible ».

import { LEXICON_VERSION, WORDS, ALLOW, COMMON, CONTEXT, PERSONAL, HELP, HELP_CONTACTS } from './lexicon.js';

export { LEXICON_VERSION };

// ------------------------------------------------------------------------------------------- reading the text
const looseSquash = (s) => s.replace(/([a-z])\1+/g, '$1');                     // « connnnard » → « conard »
const strictSquash = (s) => s.replace(/([aeiouy])\1+/g, '$1').replace(/([b-df-hj-np-tv-xz])\1{2,}/g, '$1$1'); // « =conne »

const LEET = { 0: 'o', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '€': 'e', '+': 't', '¥': 'y', '£': 'l' };
// Cyrillic / Greek / other letters that look like ours (lowercase, after NFKD).
const CONFUSABLE = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'i',
  ї: 'i', ј: 'j', ԁ: 'd', ԛ: 'q', ԝ: 'w', һ: 'h', ӏ: 'l', ь: 'b', п: 'n', г: 'r', и: 'u', з: '3', ч: '4',
  α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', ω: 'w',
  ς: 's', ϲ: 'c', ϳ: 'j',
  ɑ: 'a', ɡ: 'g', ı: 'i', ł: 'l', ŀ: 'l', ø: 'o', đ: 'd', ħ: 'h', ŧ: 't', ʏ: 'y', ɪ: 'i', ʀ: 'r', ꜱ: 's', ᴀ: 'a', ᴇ: 'e',
  ᴏ: 'o', ᴜ: 'u', ᴛ: 't', ᴘ: 'p', ᴄ: 'c', ᴋ: 'k', ᴍ: 'm', ɴ: 'n', ʟ: 'l', ʜ: 'h', ɢ: 'g', ᴅ: 'd', ʙ: 'b', ᴠ: 'v', ᴡ: 'w',
  ᴢ: 'z', œ: 'oe', æ: 'ae', ß: 'ss',
};
// Invisible characters: every format char (zero-width, soft hyphen U+00AD, U+2063…) plus blank « letters ».
const INVISIBLE = /[\p{Cf}ᅟᅠㅤﾠ᠎⠀͏]/gu;
// KaTeX: « $p\!u\!t\!e$ » or « $\text{p}\text{u}…$ » renders as a plain word, so the bot reads it rendered.
const MATH = /\$\$?([^$]*\\[^$]*)\$\$?/g;
const unmath = (_, m) => ` ${m.replace(/\\(?:text\w*|math\w*|operatorname|mbox|hbox|boldsymbol)\s*\{([^{}]*)\}/g, '$1')
  .replace(/\\(?:[!,;:> ]|quad|qquad|hspace\s*\{[^}]*\}|m?kern\s*\S+)/g, '').replace(/[{}]/g, '')} `;

/** Lowercase, no accents, no invisible characters, look-alike letters mapped. Digits and punctuation are kept. */
function prepare(text) {
  const s = String(text ?? '').replace(MATH, unmath).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(INVISIBLE, '');
  let out = '';
  for (const c of s) out += CONFUSABLE[c] ?? c;
  return out;
}

const SEPARATORS = /[.·•_~^\-‐-―]+/;
/** One word as written → letters only. `one` = how « 1 | ! » are read, `star` = how « * » inside a word is read. */
function mapPart(part, v) {
  const pieces = part.split(SEPARATORS).filter(Boolean);
  // « p.u.t.e », « c-o-n » : spelled letter by letter → glued. « salut.connard », « suicide-toi » : two words.
  if (pieces.length > 1) return pieces.every((p) => [...p].length === 1) ? mapPart(pieces.join(''), v) : pieces.map((p) => mapPart(p, v)).join(' ');
  const letters = (part.match(/[a-z]/g) || []).length;
  // Digits only count as letters inside a real word (« c0nn4rd ») : « 76 », « page 276 », « 5h » or « t9 » stay numbers.
  const digits = letters >= 2;
  let out = '';
  for (const c of part) {
    if (c >= 'a' && c <= 'z') out += c;
    else if (c >= '0' && c <= '9') out += digits ? (c === '1' ? v.one : LEET[c] || ' ') : ' ';
    else if (c === '!' || c === '|') out += v.one;
    else if (c === '*') out += v.star;
    else out += LEET[c] || ' ';
  }
  return out;
}
function mapToken(raw, v) {
  // Punctuation at the edge of a word separates (« fdp! », « pd| », « tg€ »); a leading « $ » can be an « s ».
  const t = raw.replace(/^[^\p{L}\p{N}$]+/u, '').replace(/[^\p{L}\p{N}]+$/u, '');
  if (!t) return '';
  return t.split(/['’‘`´]/).map((p) => mapPart(p, v)).join(' ').replace(/[^a-z]+/g, ' ').trim();
}
/** Letters spelled one by one (« p u t e ») are glued back together (3 letters or more). */
function glue(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length;) {
    let j = i;
    while (j < tokens.length && tokens[j].length === 1 && tokens[j] !== '#') j++;
    if (j - i >= 3) { out.push(tokens.slice(i, j).join('')); i = j; } else out.push(tokens[i++]);
  }
  return out;
}

// ------------------------------------------------------------------------------------------- compiled lexicon
function entry(w) {
  const strict = w.startsWith('=');
  const body = strict ? w.slice(1) : w;
  const sq = strict ? strictSquash : looseSquash;
  const frag = body.split(' ').map((p) => sq(p.replace(/\*$/, '')) + (p.endsWith('*') ? '[a-z]*' : '')).join(' ');
  return { strict, frag, word: body.replace(/\*/g, ''), single: !body.includes(' ') };
}
function matcher(entries) {
  if (!entries.length) return null;
  const src = ` (?:${entries.map((e) => `(${e.frag})`).join('|')})(?= )`;
  return { re: new RegExp(src, 'g'), one: new RegExp(src), entries };
}
function run(m, reading, cb) {
  if (!m) return;
  m.re.lastIndex = 0;
  for (let r; (r = m.re.exec(reading));) {
    for (let k = 1; k < r.length; k++) if (r[k] !== undefined) { cb(m.entries[k - 1], r); break; }
  }
}
const byWeight = (a, b) => (b.severity || 0) - (a.severity || 0) || b.frag.length - a.frag.length;
const ENTRIES = WORDS.flatMap((g) => g.words.map((w) => ({ ...entry(w), severity: g.severity, category: g.category }))).sort(byWeight);
const BAD_LOOSE = matcher(ENTRIES.filter((e) => !e.strict));
const BAD_STRICT = matcher(ENTRIES.filter((e) => e.strict));
const JOIN_LOOSE = matcher(ENTRIES.filter((e) => !e.strict && e.single && e.severity >= 2));
const JOIN_STRICT = matcher(ENTRIES.filter((e) => e.strict && e.single && e.severity >= 2));
const ALLOWED = ALLOW.map(entry).sort(byWeight);
const ALLOW_LOOSE = matcher(ALLOWED.filter((e) => !e.strict));
const ALLOW_STRICT = matcher(ALLOWED.filter((e) => e.strict));
const COMMON_WORDS = new Set(COMMON.split(/\s+/).filter(Boolean));
const srcLoose = (s) => s.replace(/([a-z])\1+/g, '$1');
const srcStrict = (s) => s.replace(/([aeiouy])\1+/g, '$1').replace(/([b-df-hj-np-tv-xz])\1{2,}/g, '$1$1');
const RULES = CONTEXT.map((r) => {
  const sq = r.strict ? srcStrict : srcLoose;
  return { ...r, rx: new RegExp(` (?:${sq(r.re)})(?= )`, 'g'), notAfter: r.notAfter ? new RegExp(` (?:${r.notAfter.map(sq).join('|')})$`) : null };
});
/** A context rule matches the reading (and isn't cancelled by the word just before it, see `notAfter` in lexicon.js). */
function ruleHit(r, s) {
  r.rx.lastIndex = 0;
  for (let m; (m = r.rx.exec(s));) {
    if (!r.notAfter || !r.notAfter.test(s.slice(0, m.index))) return true;
    r.rx.lastIndex = m.index + 1;
  }
  return false;
}

function markAllowed(m, toks, cover) {
  if (!m) return;
  const starts = [];
  let p = 1;
  for (const t of toks) { starts.push(p); p += t.length + 1; }
  run(m, ` ${toks.join(' ')} `, (_, r) => {
    const a = r.index + 1, b = r.index + r[0].length;
    starts.forEach((st, i) => { if (st >= a && st < b) cover.add(i); });
  });
}
/** Every way the bot reads a text: « 1 » as i or l, « * » inside a word as each vowel (« f**k », « sh*t »). */
function readings(text) {
  const base = prepare(text).replace(/#/g, ' ').replace(/[.!?;:…]+(?=\s|$)|[\r\n]+/g, ' # ');
  const vars = [{ one: 'i', star: '' }];
  if (/[1|!]/.test(base)) vars.push({ one: 'l', star: '' });
  if (/[a-z0-9]\*+[a-z0-9]/.test(base)) for (const star of 'aeiou') vars.push({ one: 'i', star });
  const seen = new Set();
  const out = [];
  for (const v of vars) {
    const tokens = glue(`# ${base}`.split(/\s+/).flatMap((t) => (t === '#' ? ['#'] : mapToken(t, v).split(' '))).filter(Boolean));
    const key = tokens.join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    const loose = tokens.map(looseSquash), strict = tokens.map(strictSquash);
    const cover = new Set();                                       // words protected by the allow-list (« salopette »)
    markAllowed(ALLOW_LOOSE, loose, cover);
    markAllowed(ALLOW_STRICT, strict, cover);
    const hide = (arr) => ` ${arr.map((t, i) => (cover.has(i) ? '_' : t)).join(' ')} `;
    out.push({ tokens, cover, loose: hide(loose), strict: hide(strict) });
  }
  return out;
}
const allowed = (L, S) => (ALLOW_LOOSE?.one.test(L)) || (ALLOW_STRICT?.one.test(S));

/** Every lexicon / context match in a text, most severe first: [{ word, severity, category, rule?, help?, msg? }]. */
function scan(text) {
  const found = new Map();
  const add = (m) => {
    const k = m.rule || m.word;
    if (!found.has(k) || found.get(k).severity < m.severity) found.set(k, m);
  };
  const addEntry = (e) => add({ word: e.word, severity: e.severity, category: e.category });
  for (const rd of readings(text)) {
    run(BAD_LOOSE, rd.loose, addEntry);
    run(BAD_STRICT, rd.strict, addEntry);
    for (const r of RULES) {
      if (ruleHit(r, r.strict ? rd.strict : rd.loose)) add({ word: r.label, severity: r.severity, category: r.category, rule: r.id, help: r.help, msg: r.msg });
    }
    // A word cut in two or three (« sa lope », « con nard », « en.cu.lé ») : glued back, but only when one of the
    // pieces isn't an everyday word (« j'ai pu te voir » stays clean), and only checked against serious words.
    const t = rd.tokens;
    for (let i = 0; i < t.length; i++) {
      for (const n of [2, 3]) {
        if (i + n > t.length) continue;
        const win = t.slice(i, i + n);
        if (win.some((w, k) => w === '#' || rd.cover.has(i + k) || w.length > (n === 2 ? 5 : 3))) continue;
        if (win.every((w) => COMMON_WORDS.has(w))) continue;
        const joined = win.join('');
        if (joined.length < 4) continue;
        const L = ` ${looseSquash(joined)} `, S = ` ${strictSquash(joined)} `;
        if (allowed(L, S)) continue;
        run(JOIN_LOOSE, L, addEntry);
        run(JOIN_STRICT, S, addEntry);
      }
    }
  }
  return [...found.values()].sort((a, b) => b.severity - a.severity);
}

/** The text as the bot reads it (lowercase, no accents, leet decoded, letters squashed). Handy for other word lists. */
export function normalize(text) {
  // Les mots protégés par la liste blanche (« salopette ») sont gardés : une autre liste de mots doit pouvoir les voir.
  return (readings(text)[0]?.tokens || []).filter((t) => t !== '#').map(looseSquash).join(' ');
}

// ------------------------------------------------------------------------------------------- personal data & spam
function personalData(text) {
  const s = prepare(text);
  return PERSONAL.filter((p) => { p.re.lastIndex = 0; return p.re.test(s); })
    .map((p) => ({ category: 'personal_data', id: p.id, label: p.label }));
}
const SPAM_LABELS = {
  caps: 'Pas besoin de crier : ton message est presque tout en majuscules',
  flood: 'Ton message répète beaucoup la même chose',
  mentions: 'Ça fait beaucoup de mentions d\'un coup',
  links: 'Ça fait beaucoup de liens d\'un coup',
  repeat: 'Tu viens déjà d\'envoyer ce message',
};
function spam(text, recent) {
  const ids = [];
  const letters = text.match(/\p{L}/gu) || [];
  const upper = text.match(/\p{Lu}/gu) || [];
  if (letters.length >= 25 && upper.length / letters.length > 0.8) ids.push('caps');
  const words = normalize(text).split(' ').filter(Boolean);
  const counts = new Map();
  for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
  const most = Math.max(0, ...counts.values());
  // « mdrrrrrr », « ahahahahah » : normal. Seule une longue répétition (40 caractères ou plus) compte.
  const longRun = [...text.matchAll(/(.{1,3}?)\1{9,}/gsu)].some((r) => [...r[0]].length >= 40);
  if (longRun || (words.length >= 8 && most / words.length >= 0.6)) ids.push('flood');
  if ((text.match(/(^|\s)@[\p{L}\p{N}_]/gu) || []).length > 5) ids.push('mentions');
  if ((text.match(/https?:\/\//gi) || []).length > 3) ids.push('links');
  const me = normalize(text);
  if (me.length >= 8 && Array.isArray(recent) && recent.some((r) => typeof r === 'string' && normalize(r) === me)) ids.push('repeat');
  return ids.map((id) => ({ category: 'spam', id, label: SPAM_LABELS[id] }));
}

// ------------------------------------------------------------------------------------------- public text API
const HELP_ORDER = ['selfharm', 'threat', 'sexual', 'harassment'];
/** The help card for a kind ('selfharm' | 'threat' | 'sexual' | 'harassment'), with the phone numbers spelled out. */
export function helpCard(kind) {
  const c = HELP[kind];
  if (!c) return null;
  return { kind, title: c.title, author: c.author, reader: c.reader, contacts: c.contacts.map((k) => HELP_CONTACTS[k]).filter(Boolean) };
}

function messageFor(res) {
  const top = res.matches.find((m) => m.severity > 0);
  if (res.level >= 2) {
    if (top.msg) return top.msg;
    if (top.category === 'threat') {
      return top.help === 'threat'
        ? '🤖 Message bloqué : les menaces ne passent pas ici, même pour rire. Si tu es en conflit avec quelqu\'un, parles-en à un adulte.'
        : '🤖 Message bloqué : on ne pousse jamais quelqu\'un à se faire du mal, même pour rire.';
    }
    if (top.rule && top.category === 'sexual' && top.severity >= 3) return '🤖 Message bloqué : demander, diffuser ou menacer de diffuser des photos intimes est interdit (et puni par la loi).';
    if (top.rule) return `🤖 Message bloqué (${top.word}) : ce genre de phrase peut vraiment blesser. Reformule ton message.`;
    if (top.category === 'slur') return `🤖 Message bloqué : « ${top.word} » attaque quelqu'un pour ce qu'il est (origine, religion, orientation, handicap…). Ça ne passe pas ici.`;
    if (top.category === 'sexual') return `🤖 Message bloqué : « ${top.word} » est trop cru pour la classe. Reformule ton message 🙂`;
    return `🤖 Message bloqué : « ${top.word} » est une insulte. Reformule ton message 🙂`;
  }
  if (res.level === 1) {
    return top.rule
      ? `🤖 Ce message peut blesser (${top.word}) : il sera masqué chez les autres. L'envoyer quand même ?`
      : `🤖 « ${top.word} », c'est un peu vulgaire : ce mot sera masqué chez les autres. L'envoyer quand même ?`;
  }
  const w = res.warnings[0];
  if (w?.category === 'personal_data') return `🔒 Ton message contient ${w.label}. Tout le monde ici pourra le voir : tu es sûr·e de vouloir l'envoyer ?`;
  if (w?.category === 'spam') return `📢 ${w.label}. L'envoyer quand même ?`;
  return '';
}

/**
 * Full analysis of a text, on the device.
 * @param {string} text
 * @param {{ recent?: string[] }} [opts] recent = the sender's own last messages (to spot copy-paste flood).
 * @returns {{ level: 0|1|2|3, action: 'allow'|'confirm'|'block', block: boolean,
 *   matches: { word: string, severity: number, category: string, rule?: string }[], categories: Set<string>,
 *   warnings: { category: 'personal_data'|'spam', id: string, label: string }[],
 *   help: null | { kind, title, author, reader, contacts: { number, tel, name, desc, sms? }[] },
 *   message: string, version: string }}
 * level 0 = nothing (or only a warning / distress), 1 = vulgar (mask on display, nudge before sending),
 * 2 = insult / slur / crude → block, 3 = threat / incitement / intimate-photo request → block + help.
 * Distress (category 'selfharm') is NEVER blocked: help card only. Personal data and spam: a warning only.
 */
export function analyzeText(text, { recent } = {}) {
  const res = { level: 0, action: 'allow', block: false, matches: [], categories: new Set(), warnings: [], help: null, message: '', version: LEXICON_VERSION };
  if (typeof text !== 'string' || !text.trim()) return res;
  const found = scan(text);
  res.matches = found.map(({ word, severity, category, rule }) => (rule ? { word, severity, category, rule } : { word, severity, category }));
  res.level = Math.max(0, ...found.map((m) => m.severity));
  res.warnings = [...personalData(text), ...spam(text, recent)];
  for (const m of [...found, ...res.warnings]) res.categories.add(m.category);
  const kinds = new Set(found.map((m) => m.help).filter(Boolean));
  const kind = HELP_ORDER.find((k) => kinds.has(k));
  if (kind) res.help = helpCard(kind);
  res.block = res.level >= 2;
  res.action = res.block ? 'block' : (res.level === 1 || res.warnings.length ? 'confirm' : 'allow');
  res.message = messageFor(res);
  return res;
}

/** The most serious forbidden word / phrase found (as written in the lexicon), or ''. Distress never counts. */
export function badWord(text) {
  if (!text) return '';
  return scan(String(text)).find((m) => m.severity >= 1)?.word || '';
}

// Masked on display: vulgar words and insulting phrases. Rules that come with a help card (threats, incitement,
// requests for intimate photos, harassment) stay readable, so the reader understands, gets the help card and can report.
const maskKeys = (t) => new Set(scan(t).filter((m) => m.severity >= 1 && !(m.rule && m.help)).map((m) => m.rule || m.word));
const stars = (w) => '★'.repeat(Math.min(6, Math.max(3, [...w].length)));
// Results remembered by text: a conversation is drawn again and again (scroll, reactions, new messages).
const maskCache = new Map();
const remembered = (cache, key, run) => {
  if (cache.has(key)) return cache.get(key);
  const out = run();
  cache.set(key, out);
  if (cache.size > 800) cache.delete(cache.keys().next().value);
  return out;
};
/** The text with every vulgar word replaced by ★★★ (the rest stays readable). */
export function maskBad(text) {
  if (!text || typeof text !== 'string') return text;
  return remembered(maskCache, text, () => maskText(text));
}
function maskText(text) {
  const full = maskKeys(text);
  if (!full.size) return text;
  const parts = text.split(/(\s+)/);
  const idx = parts.map((p, i) => (/\S/.test(p) ? i : -1)).filter((i) => i >= 0);
  const out = [...parts];
  const done = new Set();
  for (const i of idx) {
    const keys = maskKeys(parts[i]);
    if (keys.size) { out[i] = stars(parts[i]); keys.forEach((k) => done.add(k)); }
  }
  // Phrases and cut words (« ta gueule », « con nard », « p u t e ») : the smallest group of neighbouring words.
  let missing = [...full].filter((k) => !done.has(k));
  for (let n = 2; n <= 4 && missing.length; n++) {
    for (let k = 0; k + n <= idx.length; k++) {
      const win = idx.slice(k, k + n);
      const keys = maskKeys(win.map((i) => parts[i]).join(' '));
      if ([...keys].some((x) => missing.includes(x))) { for (const i of win) out[i] = stars(parts[i]); keys.forEach((x) => done.add(x)); }
    }
    missing = missing.filter((x) => !done.has(x));
  }
  const masked = out.join('');
  return missing.length || maskKeys(masked).size ? '🤖 Message masqué par la modération automatique' : masked;
}

// ------------------------------------------------------------------------------------------- whole forms / payloads
// Keys that never hold words typed by the member (pictures, links, crypto fields, ids) or that quote someone else
// (`reply`: masked instead of checked, so a victim can still answer a message that hurt them).
const SKIP_KEYS = new Set(['photo', 'img', 'gif', 'url', 'src', 'preview', 'iv', 'ciphertext', 'epoch', 'id', 'user_id', 'by', 'to',
  'mime', 'file', 'reply', 'fwd', 'kind', 'type', 'color', 'date', 'v', 't', 'gid', 'qid']);
const NOT_WORDS = /^(?:data:|blob:|https?:\/\/\S+$)/i;
/**
 * Every piece of text a member typed in a value (string, array, payload object), in order, ready for analyzeText.
 * Links, pictures, ids and crypto fields are left out (see SKIP_KEYS).
 * @returns {string[]}
 */
export function collectTexts(value, depth = 0) {
  if (typeof value === 'string') return value.trim() && !NOT_WORDS.test(value.trim()) ? [value] : [];
  if (!value || typeof value !== 'object' || depth > 4) return [];
  if (Array.isArray(value)) return value.flatMap((v) => collectTexts(v, depth + 1));
  return Object.entries(value).filter(([k]) => !SKIP_KEYS.has(k)).flatMap(([, v]) => collectTexts(v, depth + 1));
}

/**
 * analyzeText over every text of a form or payload (poll question + options, alert fields, title + items…).
 * Same result shape: the most serious field decides (level, action, matches, message); help cards and warnings of
 * all the fields are merged.
 */
export function analyzeAll(value, { recent } = {}) {
  const all = collectTexts(value).map((t) => analyzeText(t, { recent }));
  if (!all.length) return analyzeText('');
  const rank = (r) => r.level * 2 + (r.action === 'allow' ? 0 : 1);
  const worst = all.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  const kinds = new Set(all.map((r) => r.help?.kind).filter(Boolean));
  const kind = HELP_ORDER.find((k) => kinds.has(k));
  const warnings = [];
  for (const w of all.flatMap((r) => r.warnings)) if (!warnings.some((x) => x.id === w.id)) warnings.push(w);
  return { ...worst, categories: new Set(all.flatMap((r) => [...r.categories])), warnings, help: kind ? helpCard(kind) : null };
}

/** The category to record with recordStrike for a blocked result. */
export const strikeCategory = (res) => res?.matches?.find((m) => m.severity >= 2)?.category || 'insult';

// Names (display name, pseudo, class name…) are shown everywhere: masked once, then remembered.
const nameCache = new Map();
/** A name with its vulgar words starred; a name that can't be masked word by word becomes « ★★★ ». */
export function maskName(name) {
  if (!name || typeof name !== 'string') return name;
  if (nameCache.has(name)) return nameCache.get(name);
  const m = maskBad(name);
  const out = m.startsWith('🤖') ? '★★★' : m;
  nameCache.set(name, out);
  if (nameCache.size > 500) nameCache.delete(nameCache.keys().next().value);
  return out;
}

/** True when a text shown to the reader deserves a « Signaler » chip: words were masked, or it comes with a help card. */
const reportCache = new Map();
export function needsReport(text) {
  if (!text || typeof text !== 'string') return null;
  return remembered(reportCache, text, () => {
    const masked = maskBad(text) !== text;
    const help = analyzeText(text).help;
    return masked || help ? { masked, help } : null;
  });
}

// ------------------------------------------------------------------------------------------- strikes (local only)
// Someone who keeps getting blocked is slowed down. Only timestamps and categories are stored, never the text.
const STRIKE_KEY = 'cc-modbot-strikes';
const STRIKE_WINDOW = 10 * 60 * 1000;
let memStrikes = { hits: [], until: 0 };
function loadStrikes() {
  try {
    const raw = globalThis.localStorage?.getItem(STRIKE_KEY);
    if (raw) { const d = JSON.parse(raw); return { hits: Array.isArray(d.hits) ? d.hits : [], until: +d.until || 0 }; }
    if (globalThis.localStorage) return { hits: [], until: 0 };
  } catch { /* stockage indisponible : mémoire */ }
  return memStrikes;
}
function saveStrikes(d) {
  memStrikes = d;
  try { globalThis.localStorage?.setItem(STRIKE_KEY, JSON.stringify(d)); } catch { /* mémoire seulement */ }
}
/** Seconds left before the person may send again (0 = free to send). */
export function cooldownLeft(now = Date.now()) {
  return Math.max(0, Math.ceil((loadStrikes().until - now) / 1000));
}
/**
 * Call after each blocked send. Returns { count, cooldown (s), until (ms epoch), message }.
 * 3 blocks in 10 min → 60 s pause, then 2 min, 4 min, 5 min max.
 */
export function recordStrike(category = 'insult', now = Date.now()) {
  const d = loadStrikes();
  const hits = d.hits.filter((h) => now - h.t < STRIKE_WINDOW);
  hits.push({ t: now, c: String(category).slice(0, 20) });
  const count = hits.length;
  let cooldown = 0;
  let until = d.until > now ? d.until : 0;
  if (count >= 3) {
    cooldown = Math.min(300, 60 * 2 ** (count - 3));
    until = Math.max(until, now + cooldown * 1000);
  }
  saveStrikes({ hits: hits.slice(-20), until });
  let message = '';
  if (count === 2) message = 'Deuxième message bloqué. Changer l\'orthographe ne trompe pas le bot 😉 Reformule plutôt ton message.';
  else if (count >= 3) message = `Tu as été bloqué·e ${count} fois en 10 minutes. Petite pause de ${cooldown >= 120 ? `${cooldown / 60} min` : `${cooldown} s`} avant ton prochain message : prends le temps de souffler 🙂`;
  return { count, cooldown, until, message };
}
/** The message to show while the pause runs, or '' when there is none. */
export function cooldownMessage(now = Date.now()) {
  const s = cooldownLeft(now);
  if (!s) return '';
  const when = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  return `⏳ Petite pause : tu pourras renvoyer un message dans ${when}.`;
}
export function clearStrikes() { saveStrikes({ hits: [], until: 0 }); }

// ------------------------------------------------------------ nudity in images (nsfwjs, MobileNetV2, runs locally)
// The model (weights) and the library, pinned and integrity-checked: a modified file would simply not run.
const NSFW = 'https://cdn.jsdelivr.net/npm/nsfwjs@4.2.1/dist/';
const NSFW_FILES = [
  ['models/mobilenet_v2/model.min.js', 'sha384-SDNCNeYT2W5Zmp1ErBnoIg1ZPnnU10prWvyrBBQ2UurkZNvKLHLPJfszwz9SHgr2'],
  ['models/mobilenet_v2/group1-shard1of1.min.js', 'sha384-wD1nPXVWFMmz83BpZ7oJs+RbcZu7B7IdM4sltSMKGXZWqopN+y62ohchPC2Logj8'],
  ['browser/nsfwjs.min.js', 'sha384-X0bAq0XJRwVKAYLtjgRmKfk0w1/l9A1KDqj5PkR5UUk60UzcUv05usH2uyL5oaJq'],
];
const MODEL_TIMEOUT = 25000;   // first download on a slow network
const FRAME_TIMEOUT = 8000;    // one decode / one classification
const VIDEO_TIMEOUT = 30000;   // a whole video (6 seeks)
let modelPromise = null;
let scriptsPromise = null;
let injected = null;
let modelState = 'idle';
let failedAt = 0;
const RETRY_AFTER = 60000;     // after a failure, received images / calls don't retry the download before 1 min

const UNVERIFIED = { ok: false, verdict: 'unknown', unverified: true, retry: true, reason: 'vérification impossible pour le moment (connexion ?). Réessaie dans un instant' };

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(message), { timeout: true })), ms); }),
  ]).finally(() => clearTimeout(timer));
}
const script = ([file, integrity]) => new Promise((resolve, reject) => {
  const s = Object.assign(document.createElement('script'), { src: NSFW + file, crossOrigin: 'anonymous', integrity });
  s.onload = resolve;
  s.onerror = () => { s.remove(); reject(new Error('Le contrôle des images n\'a pas pu se charger')); };
  document.head.append(s);
});
/** `retry: true` = the user is sending something (or pressed « Réessayer »): try again even right after a failure. */
function loadModel({ retry = false } = {}) {
  if (injected) return Promise.resolve(injected);
  if (modelPromise) return modelPromise;
  if (!retry && modelState === 'failed' && Date.now() - failedAt < RETRY_AFTER) {
    return Promise.reject(Object.assign(new Error('modération des images indisponible'), { model: true }));
  }
  modelState = 'loading';
  scriptsPromise ||= (async () => { if (!window.nsfwjs) for (const f of NSFW_FILES) await script(f); })()
    .catch((err) => { scriptsPromise = null; throw err; });
  modelPromise = withTimeout(scriptsPromise.then(() => window.nsfwjs.load('MobileNetV2')), MODEL_TIMEOUT, 'chargement trop long')
    .then((m) => { modelState = 'ready'; return m; })
    .catch((err) => {
      modelPromise = null;
      modelState = 'failed';
      failedAt = Date.now();
      if (err?.timeout) scriptsPromise = null;                  // a stuck download must not block the next attempt
      throw Object.assign(err, { model: true });
    });
  return modelPromise;
}
/** 'idle' (not needed yet) | 'loading' | 'ready' | 'failed' (show « modération des images indisponible »). */
export function moderationStatus() { return modelState; }
/** Tests only: use a fake model ({ classify(el) → [{ className, probability }] }), or null to go back to nsfwjs. */
export function setModelForTests(model) {
  injected = model || null; modelState = model ? 'ready' : 'idle'; failedAt = 0; imageCache.clear(); pendingChecks.clear(); stored = new Map();
}
/** Starts downloading the model in the background (e.g. when the photo picker opens). Never throws. */
export function preloadImageModel() { loadModel().catch(() => {}); }

async function classify(model, el) {
  const preds = await withTimeout(Promise.resolve(model.classify(el, 5)), FRAME_TIMEOUT, 'analyse trop longue');
  return Object.fromEntries((preds || []).map((p) => [p.className, p.probability]));
}

/**
 * Grades nsfwjs scores. explicit = Porn + Hentai, risk = explicit + ½·Sexy.
 *   block : explicit ≥ 0.5, Sexy ≥ 0.8 or risk ≥ 0.6  (no more gap like « Porn 0.45 + Sexy 0.75 passes »)
 *   blur  : risk ≥ 0.35 or explicit ≥ 0.3              (sent / shown blurred, with a warning)
 * `tile: true` (a quarter of a big image) is stricter on blocking, to avoid false alarms on skin close-ups.
 * @returns {{ verdict: 'ok'|'blur'|'block', risk: number, reason?: string }}
 */
export function imageVerdict(scores = {}, { tile = false } = {}) {
  const explicit = (scores.Porn || 0) + (scores.Hentai || 0);
  const sexy = scores.Sexy || 0;
  const risk = explicit + 0.5 * sexy;
  const reason = explicit >= sexy ? 'contenu à caractère sexuel' : 'image trop dénudée';
  if (tile ? explicit >= 0.7 : (explicit >= 0.5 || sexy >= 0.8 || risk >= 0.6)) return { verdict: 'block', risk, reason };
  if (tile ? risk >= 0.5 : (risk >= 0.35 || explicit >= 0.3)) return { verdict: 'blur', risk, reason: 'image peut-être sensible' };
  return { verdict: 'ok', risk };
}
const RANK = { ok: 0, blur: 1, block: 2 };
const worse = (a, b) => (!a || RANK[b.verdict] > RANK[a.verdict] || (b.verdict === a.verdict && b.risk > a.risk) ? b : a);
const senderResult = (v) => (v.verdict === 'block' ? { ok: false, verdict: 'block', reason: v.reason }
  : v.verdict === 'blur' ? { ok: true, verdict: 'blur', blur: true, reason: v.reason } : { ok: true, verdict: 'ok' });

function canvasOf(src, w, h, crop) {
  const max = 320;
  const scale = Math.min(1, max / Math.max(crop ? crop[2] : w, crop ? crop[3] : h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((crop ? crop[2] : w) * scale));
  c.height = Math.max(1, Math.round((crop ? crop[3] : h) * scale));
  const ctx = c.getContext('2d');
  if (crop) ctx.drawImage(src, crop[0], crop[1], crop[2], crop[3], 0, 0, c.width, c.height);
  else ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
/** Whole picture + 4 quarters when it is big (a small explicit area in a screenshot or collage). */
async function gradePicture(model, el, w, h) {
  let v = imageVerdict(await classify(model, el));
  if (v.verdict === 'block' || w < 400 || h < 400) return v;
  const hw = Math.floor(w / 2), hh = Math.floor(h / 2);
  for (const [x, y] of [[0, 0], [hw, 0], [0, hh], [hw, hh]]) {
    v = worse(v, imageVerdict(await classify(model, canvasOf(el, w, h, [x, y, hw, hh])), { tile: true }));
    if (v.verdict === 'block') break;
  }
  return v;
}
const failure = (err) => (err?.model || err?.timeout ? { ...UNVERIFIED } : { ok: false, verdict: 'unknown', reason: 'image illisible' });

async function checkStill(file) {
  const url = URL.createObjectURL(file);
  try {
    const model = await loadModel({ retry: true });
    const img = new Image();
    img.src = url;
    await withTimeout(img.decode(), FRAME_TIMEOUT, 'image trop longue à ouvrir');
    return senderResult(await gradePicture(model, img, img.naturalWidth, img.naturalHeight));
  } catch (err) {
    return failure(err);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Checks a photo before it is sent (GIF / WebP / APNG: several frames, see checkGifFrames).
 * @returns {Promise<{ ok: boolean, verdict: 'ok'|'blur'|'block'|'unknown', reason?: string, blur?: boolean,
 *   unverified?: boolean, retry?: boolean }>} ok:false → don't send; blur:true → send blurred; retry → « Réessayer ».
 */
export async function checkImage(file) {
  if (!file?.type?.startsWith('image/')) return { ok: true, verdict: 'ok' };
  if (/^image\/(gif|webp|apng|png)$/.test(file.type)) return checkGifFrames(file);
  return checkStill(file);
}

/**
 * Animated images: up to `frames` frames spread over the animation, decoded with ImageDecoder when the browser has
 * it (Chrome, Edge, recent Firefox/Safari), otherwise the first frame only (same result shape as checkImage).
 */
export async function checkGifFrames(file, { frames = 8 } = {}) {
  const Decoder = globalThis.ImageDecoder;
  let supported = false;
  try { supported = !!Decoder && await Decoder.isTypeSupported(file.type); } catch { supported = false; }
  if (!supported) return checkStill(file);
  let dec = null;
  try {
    const model = await loadModel({ retry: true });
    dec = new Decoder({ data: await file.arrayBuffer(), type: file.type });
    await withTimeout(dec.tracks.ready, FRAME_TIMEOUT, 'image trop longue à ouvrir');
    // frameCount is only final once the whole file is parsed (a GIF could hide its explicit frames at the end).
    await withTimeout(dec.completed, FRAME_TIMEOUT, 'image trop longue à ouvrir');
    const count = dec.tracks.selectedTrack?.frameCount || 1;
    if (count <= 1) { dec.close(); dec = null; return checkStill(file); }
    const n = Math.min(frames, count);
    const picks = [...new Set(Array.from({ length: n }, (_, i) => Math.min(count - 1, Math.floor(((i + 0.5) * count) / n))))];
    let v = null;
    for (const frameIndex of picks) {
      const { image } = await withTimeout(dec.decode({ frameIndex }), FRAME_TIMEOUT, 'image trop longue à ouvrir');
      try {
        v = worse(v, imageVerdict(await classify(model, canvasOf(image, image.displayWidth, image.displayHeight))));
      } finally { image.close(); }
      if (v.verdict === 'block') break;
    }
    return senderResult(v || { verdict: 'ok', risk: 0 });
  } catch (err) {
    return failure(err);
  } finally {
    try { dec?.close(); } catch { /* déjà fermé */ }
  }
}

function once(target, event, ms) {
  return withTimeout(new Promise((resolve, reject) => {
    const ok = () => { target.removeEventListener('error', ko); resolve(); };
    const ko = () => { target.removeEventListener(event, ok); reject(new Error('vidéo illisible')); };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', ko, { once: true });
  }), ms, 'vidéo trop longue à ouvrir');
}

/**
 * Checks a video (File or Blob with a video/* type) before it is sent: `frames` frames spread over its duration,
 * through a hidden <video> + canvas. Any explicit frame → refused. Same result shape as checkImage.
 * A video the browser can't decode is refused (reason « vidéo illisible »): the others couldn't play it either.
 */
export async function checkVideo(file, { frames = 6 } = {}) {
  if (!file?.type?.startsWith('video/')) return { ok: true, verdict: 'ok' };
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  try {
    const model = await loadModel({ retry: true });
    return await withTimeout((async () => {
      const loaded = once(video, 'loadeddata', 10000);
      video.src = url;
      video.load();
      // iOS Safari doesn't decode any frame of a video that never played: a short muted play is allowed everywhere.
      try { video.play()?.then(() => video.pause(), () => {}); } catch { /* lecture refusée : on tente quand même */ }
      await loaded;
      let d = video.duration;
      if (!Number.isFinite(d)) {                                // some WebM files: duration unknown until the end
        video.currentTime = 1e7;
        await once(video, 'seeked', 5000).catch(() => {});
        d = video.duration;
      }
      const times = Number.isFinite(d) && d > 0 ? Array.from({ length: frames }, (_, i) => (d * (i + 0.5)) / frames) : [0];
      let v = null;
      for (const t of times) {
        video.currentTime = t;
        await once(video, 'seeked', 5000);
        if (!video.videoWidth) continue;                       // audio only
        v = worse(v, imageVerdict(await classify(model, canvasOf(video, video.videoWidth, video.videoHeight))));
        if (v.verdict === 'block') break;
      }
      return senderResult(v || { verdict: 'ok', risk: 0 });
    })(), VIDEO_TIMEOUT, 'vérification de la vidéo trop longue');
  } catch (err) {
    if (err?.model || err?.timeout) return { ...UNVERIFIED };
    return { ok: false, verdict: 'unknown', reason: 'vidéo illisible sur cet appareil. Essaie en MP4' };
  } finally {
    video.removeAttribute('src');
    try { video.load(); } catch { /* rien */ }
    URL.revokeObjectURL(url);
  }
}

/** One entry point for any file a user sends: images, animated images, videos. Other files → { ok: true }. */
export function checkMedia(file) {
  if (file?.type?.startsWith('video/')) return checkVideo(file);
  return checkImage(file);
}

// Verdicts for received images, by key (file id / hash), so the same picture isn't analysed twice. Kept on this device
// between visits (only a short hash of the key and the verdict, never the picture): avatars and old photos don't make
// the model download again at every start.
const VERDICT_KEY = 'cc-modbot-images-v1';
const imageCache = new Map();
const hashKey = (k) => { let x = 0x811c9dc5; for (let i = 0; i < k.length; i++) { x ^= k.charCodeAt(i); x = Math.imul(x, 0x01000193); } return (x >>> 0).toString(36) + k.length.toString(36); };
const VERDICTS = ['ok', 'blur', 'block'];
let stored = null;
function storedVerdicts() {
  if (stored) return stored;
  stored = new Map();
  try {
    const d = JSON.parse(globalThis.localStorage?.getItem(VERDICT_KEY) || '[]');
    if (Array.isArray(d)) for (const [k, v] of d.slice(-400)) if (typeof k === 'string' && VERDICTS.includes(v)) stored.set(k, v);
  } catch { /* stockage indisponible */ }
  return stored;
}
function storeVerdict(key, verdict) {
  const s = storedVerdicts();
  s.delete(key);
  s.set(key, verdict);
  if (s.size > 400) s.delete(s.keys().next().value);
  try { globalThis.localStorage?.setItem(VERDICT_KEY, JSON.stringify([...s])); } catch { /* mémoire seulement */ }
}
function cachedVerdict(key) {
  if (imageCache.has(key)) return imageCache.get(key);
  const v = storedVerdicts().get(hashKey(key));
  if (!v) return null;
  const result = v === 'ok' ? { verdict: 'ok' } : { verdict: v, reason: v === 'block' ? 'contenu à caractère sexuel' : 'image peut-être sensible' };
  imageCache.set(key, result);
  return result;
}
const pendingChecks = new Map();
// Received images are analysed one at a time: a conversation full of photos must not freeze a phone.
let receiveQueue = Promise.resolve();
function serial(fn) {
  const p = receiveQueue.then(fn, fn);
  receiveQueue = p.catch(() => {});
  return p;
}
/**
 * Checks a RECEIVED image (or the current frame of a <video>) once it is displayed, so a modified app on the other
 * side can't get around the sender's check. Never throws.
 * @param {HTMLImageElement|HTMLVideoElement|HTMLCanvasElement} el must be same-origin or CORS-enabled (blob: is fine)
 * @param {{ key?: string }} [opts] cache key (file id); 'unknown' results are not cached.
 * @returns {Promise<{ verdict: 'ok'|'blur'|'block'|'unknown', reason?: string, unverified?: boolean }>}
 *   'block' or 'blur' → show it blurred with « 🤖 Image masquée · Voir · Signaler ».
 */
export function checkImageElement(el, { key } = {}) {
  const known = key ? cachedVerdict(key) : null;
  if (known) return Promise.resolve(known);
  if (key && pendingChecks.has(key)) return pendingChecks.get(key);
  const p = serial(() => checkReceived(el, key));
  if (key) {
    pendingChecks.set(key, p);
    p.finally(() => pendingChecks.delete(key)).catch(() => {});
  }
  return p;
}
async function checkReceived(el, key) {
  let result;
  try {
    if (!el) throw new Error('rien à vérifier');
    if (el.tagName === 'IMG' && !el.complete && el.decode) await withTimeout(el.decode(), FRAME_TIMEOUT, 'image trop longue à ouvrir');
    const model = await loadModel();
    const w = el.naturalWidth || el.videoWidth || el.width || 0;
    const h = el.naturalHeight || el.videoHeight || el.height || 0;
    const v = el.tagName === 'IMG' && w && h ? await gradePicture(model, el, w, h) : imageVerdict(await classify(model, el));
    result = v.verdict === 'ok' ? { verdict: 'ok' } : { verdict: v.verdict, reason: v.reason };
  } catch {
    return { verdict: 'unknown', unverified: true, reason: 'vérification impossible' };
  }
  if (key) {
    imageCache.set(key, result);
    if (imageCache.size > 300) imageCache.delete(imageCache.keys().next().value);
    storeVerdict(hashKey(key), result.verdict);
  }
  return result;
}

/**
 * Checks what a <video> shows right now (calls): true when it looks explicit. Never throws: false when it can't tell
 * (then moderationStatus() === 'failed'). Used on the picture RECEIVED in a call and on one's own camera.
 */
export async function explicitFrame(video) {
  try {
    if (!video || video.readyState < 2 || !video.videoWidth) return false;
    const model = await loadModel();
    const s = await classify(model, video);
    return (s.Porn || 0) + (s.Hentai || 0) > 0.55 || (s.Sexy || 0) > 0.85;
  } catch { return false; }
}

// ------------------------------------------------------------------------------------------- learning from reports
// A reported message is compared with the known insults: a word written in a way the filter didn't know (« mrd »,
// « merdre », « m3rdd ») or one it only questioned (mild words: « tu es sûr ? ») is proposed for the class's banned
// list. The delegate who handles the report confirms by doing so: a report alone never bans anything.
const BASES = [...new Set(WORDS.filter((g) => g.severity >= 1).flatMap((g) => g.words)
  .filter((w) => !w.includes(' ')).map((w) => looseSquash(w.replace(/\*$/, ''))).filter((w) => w.length >= 4))];   // squashed like the tokens
const skeleton = (s) => s.replace(/[aeiouy]/g, '');
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Words of a reported text worth adding to the banned list: [{ variant (as written), word (the insult it looks like) }]. */
export function learnFromReport(text) {
  const out = new Map();
  if (typeof text !== 'string') return [];
  const raw = text.toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}@$€]+|[^\p{L}\p{N}@$€]+$/gu, '')).filter((w) => w.length >= 3 && w.length <= 24);
  for (const w of raw) {
    const t = normalize(w).replace(/\s+/g, '');
    if (!t || t.length < 3 || COMMON_WORDS.has(t) || allowed(t, t)) continue;
    const res = analyzeText(w);
    if (res.level >= 2) continue;                                   // already blocked everywhere
    if (res.level === 1) { out.set(w, res.matches[0]?.word || t); continue; }   // only questioned so far
    // a disguised word (digits, symbols, a letter repeated, no vowels) may be further from the insult than a plain one
    const disguised = /[0-9@$€*]/.test(w) || /(.)\1\1/.test(w) || t.replace(/[^aeiouy]/g, '').length <= 1;
    for (const b of BASES) {
      const close = disguised
        ? (t.length >= 4 && distance(t, b, b.length >= 7 ? 2 : 1) <= (b.length >= 7 ? 2 : 1))
          || (skeleton(t) === skeleton(b) && skeleton(t).length >= 3)
        : t.length >= 5 && (b.length >= 6 || t.length === b.length) && t[0] === b[0] && t.at(-2) === b.at(-2) && distance(t, b, 1) <= 1;
      if (close) { out.set(w, b); break; }
    }
  }
  return [...out].map(([variant, word]) => ({ variant, word }));
}
