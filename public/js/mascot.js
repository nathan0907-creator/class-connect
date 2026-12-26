// 🔵 Orbi, la mascotte : une boule bleue qui attend sur le bord droit de l'écran.
// Elle est le visage de la modération (elle vient manger les messages bloqués ou supprimés), accueille les nouveaux et
// répond aux questions sur l'appli. Gratuite et sans clé : ses réponses sont écrites ici, et le texte ne quitte jamais
// l'appareil. Pour les autres questions, une vraie IA peut être téléchargée une fois et tourner sur l'appareil (orbi-ai.js) ;
// sinon, celle du navigateur s'il en a déjà une (Chrome sur ordinateur).
import { on, emit } from './state.js';
import { h } from './ui.js';
import { allowedTab } from './shell.js';
import { analyzeAll } from './modbot.js';
import { showHelp } from './guard.js';
import { drawOrb } from './orbi-face.js';
import { BRAIN_MB, brainOn, whyNot, wake, think, stop, sleep, forget } from './orbi-ai.js';

const OFF = 'cc-orbi-off';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('calm');
const store = (v) => { try { if (v) localStorage.setItem(OFF, '1'); else localStorage.removeItem(OFF); } catch { /* ignore */ } };
const isOff = () => { try { return localStorage.getItem(OFF) === '1'; } catch { return false; } };

// Questions about Class Connect itself. Checked first and never left to the AI, which would make the answer up: every fact
// here comes from the code (modbot.js, moderation) and from confidentialite.html, so change them together.
// Read without accents nor capitals (see plain); `ok` = one more condition on the question.
const APP = '(?:class ?con+ect|(?:l\'|cett?e? |ton |votre |une? )?app(?:li(?:cation)?)?\\b|(?:ce|le|du) site|orbi|\\bca\\b)';
const MADE = '(?:cree?r?|fait|code|developpe|invente|fabrique|programme|concu)';
const ABOUT = [
  { q: 'Qui est le créateur ?', k: new RegExp(`(?:createur|creatrice|fondateur|developpeur|editeur)s?(?: (?:de |d'|du )?${APP}.*)?[\\s?!.]*$|\\bqui (?:est-ce qui |c'est qui )?(?:a|ont|t'a|vous a) ${MADE}s? ${APP}|\\bqui t'a ${MADE}|\\bpar qui .*${MADE}|(?:contact|ecri|parl)\\w* (?:au|le|avec le) createur`),
    a: 'Class Connect est un projet gratuit et non commercial. Je ne donne pas le nom de son créateur, mais tu peux lui écrire : dans Membres, touche « Écrire au créateur ». Personne d\'autre ne lira ton message.', go: 'members', goLabel: 'Ouvrir Membres' },
  { q: 'Où vont mes données ?', k: /\bdonn?e+s\b.*\b(?:perso|vont|va|sont|part|stock|gard|vend|utilis)|\b(?:ou|qui|quoi|que|comment)\b.*\b(?:mes|me|nos|les) (?:donn?e+s\b|infos?\b|informations)|\bou (?:vont|va|sont|partent|finissent) (?:mes|me|nos|les) (?:messages?|photos?|vocaux)|rgpd|confidentialite|vie privee/,
    a: 'Tes messages, photos et vocaux sont chiffrés sur ton appareil, puis gardés chez Google Firebase, en Europe. Ni Google ni le créateur ne peuvent les lire. Ton pseudo, ta classe et ton rôle, eux, ne sont pas chiffrés. Rien n\'est vendu et il n\'y a pas de pub. Seule exception : ce que tu donnes aux outils IA de révision part chez Google Gemini.', href: 'confidentialite.html', hrefLabel: 'Tout le détail' },
  { q: 'Que se passe-t-il si je dis une insulte ?', k: /\b(?:si|quand) (?:je|j'|on|tu|quelqu'un|un eleve)\b|\b(?:risque|puni|sanction|banni|exclu)/, ok: (t, q) => /insult|gros mots?|injur|vulgaire|menac/.test(t) || analyzeAll([q]).action === 'block',
    a: 'Ton message ne part pas : je le mange avant l\'envoi 😋 Au bout de 3 en 10 minutes, tu as une pause d\'une minute, puis de plus en plus longue (5 minutes maximum). Un mot juste vulgaire peut partir, mais il est caché aux autres. Je ne préviens personne. Par contre, si quelqu\'un te signale, un délégué peut te mettre en sourdine ou t\'exclure.' },
  { q: '', k: /(?:supprim|effac)\w* (?:un |mon |mes |les |des |ce )?messages?|messages? (?:\w+ )?(?:supprim|effac)/,
    a: 'Un message supprimé disparaît tout de suite pour tout le monde. Il est gardé chiffré 30 jours, pour servir de preuve en cas de harcèlement, puis effacé pour de bon.' },
  { q: '', k: /(?:supprim|effac|telecharg|recuper)\w* (?:mon compte|(?:toutes )?mes donn?e+s)/,
    a: 'Dans Membres, tout en bas : « Télécharger mes données » ou « Supprimer mon compte ».', go: 'members', goLabel: 'Ouvrir Membres' },
  { q: '', k: /(?:profs?|professeurs?|parents?|createur|delegues?|google|college)\b.*\b(?:lire|lit|lisent|voir|voit|voient|espionn\w*)\b/,
    a: 'Les profs ne voient pas le canal « Classe » : ils ont leurs propres canaux. Un message privé entre élèves n\'est lu que par vous deux. Ni le créateur ni Google ne peuvent lire. Seule exception : un message signalé est montré, avec ceux d\'autour, aux délégués ou aux profs qui s\'en occupent.' },
  { q: '', k: new RegExp(`(?:gratuit|payant|combien (?:ca )?coute|\\bpub(?:licite)?s?\\b).*|\\b${APP} coute`), ok: (t) => t.length < 60, a: 'Class Connect est gratuit, sans pub, et rien n\'est vendu.' },
  { q: '', k: /\b(?:qui es[- ]tu|(?:t'es|tu es|c'est) qui(?: toi| orbi)?[\s?!.]*$|qui est orbi|(?:t'es|tu es|es[- ]tu) (?:une? )?(?:ia|robot|humain|vrai))/,
    a: 'Je suis Orbi, la mascotte de Class Connect. Je bloque les insultes et je t\'aide avec l\'appli. Je ne suis pas une vraie personne, et ce que tu m\'écris reste sur ton appareil.' },
  { q: '', k: /c'est quoi (?:class ?con+ect|cett?e? app|l'app)|a quoi (?:ca )?sert (?:class ?con+ect|cett?e? app|l'app)/,
    a: 'Class Connect est la messagerie de ta classe : messages chiffrés, emploi du temps, devoirs, votes, révisions et un compagnon à élever ensemble.' },
  { q: '', k: /(?:combien|nombre)\b.*\bdelegues?|role d\w* delegues?|(?:que|quoi|a quoi) .*\bdelegues?\b.*(?:fait|faire|sert)|devenir delegue/,
    a: 'Une classe a 2 délégués au maximum. Ils valident les nouveaux, changent l\'emploi du temps, lancent les votes et s\'occupent des signalements. Celui qui crée la classe devient délégué, et il peut en nommer un autre.' },
  { q: '', k: /(?:marche|fonctionne|dispo\w*|compatible|existe)\b.*\b(?:telephones?|iphone|ipad|android|ordi\w*|tablette|pc|mac)\b/, ok: (t) => ON_APP.test(t) || /^(?:ca|est-ce que ca|c'est) /.test(t),
    a: 'Class Connect marche sur Android, iPhone, tablette et ordinateur, avec un navigateur à jour. Rien à acheter : on l\'ouvre par son adresse, et on peut l\'installer.' },
];
// Clearly about the app: when nothing above or below answers, Orbi says so (tried: the small AI invents menus and rules).
const ON_APP = /class ?con+ect|\b(?:l'|cett?e? |ton |votre )app(?:li)?\b|\borbi\b/;
const UNKNOWN = { text: 'Ça, je ne sais pas, et je préfère ne rien inventer. Demande à un délégué, ou écris au créateur depuis Membres.', go: 'members', goLabel: 'Ouvrir Membres' };
const plain = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, '\'').trim();
const about = (question) => { const t = plain(question); return ABOUT.find((x) => x.k.test(t) && (!x.ok || x.ok(t, question))); };

// question words → answer (and the page to open; `other` = the answer for those who don't have that page)
const KB = [
  { q: 'Comment inviter quelqu\'un ?', k: /invit|code|rejoin|ajout/, a: 'Partage le code (ou le lien) de la classe : un élève entre tout de suite. Il pourra voter, écrire en privé et lire les anciens messages quand un délégué l\'aura validé. Les profs attendent l\'accord d\'un délégué.', go: 'admin', goLabel: 'Ouvrir Délégué', other: 'Demande le lien, le code ou le QR code de la classe à un délégué, puis partage-le.' },
  { q: 'Comment installer l\'appli ?', k: /install|raccourci|[ée]cran d.accueil/, a: 'Suis-moi, je te montre où appuyer !', run: 'install-guide' },
  { q: 'C\'est quoi qui est bloqué ?', k: /bloqu|mod[ée]r|insult|interdit|gros mot|signal/, a: 'Je bloque les insultes, les menaces et les images choquantes avant l\'envoi. Tout se vérifie sur ton appareil. Tu peux signaler un message : un délégué décide, et j\'apprends les mots déguisés.' },
  { q: 'Qui peut lire mes messages ?', k: /chiffr|lire|priv[ée]|s[ée]cur|secret/, a: 'Les messages sont chiffrés de bout en bout : seuls les membres de la classe les lisent. Je ne les envoie nulle part.' },
  { q: 'Changer le style de l\'appli', k: /style|th[èe]me|sakura|glass|espace|couleur/, a: 'Trois styles : Sakura, Liquid Glass et Espace. Va dans Classe, puis Membres, et touche « Style de l\'appli ».', go: 'members', goLabel: 'Ouvrir Membres' },
  { q: 'Où est mon emploi du temps ?', k: /emploi|\bcours\b|horaire|agenda|devoir/, a: 'Dans Agenda. Sur téléphone tu vois un jour à la fois : touche les jours en haut.', go: 'timetable', goLabel: 'Ouvrir Agenda' },
  { q: 'Comment s\'occuper du compagnon ?', k: /compagnon|\bpet\b|animal|nourr|[œo]euf/, a: 'Caresse-le, nourris-le, joue et lave-le : toute la classe partage le même. Essaie de le toucher plein de fois très vite… 🤫' },
  { q: '', k: /mot de passe|connexion|compte/, a: 'Ton mot de passe chiffre tes clés : personne ne peut le retrouver pour toi. Ajoute un e-mail pour pouvoir le réinitialiser.' },
  { q: '', k: /bonjour|salut|coucou|hello/, a: 'Coucou ! 👋 Pose-moi une question sur l\'appli.' },
];
// Checked before everything else: someone who isn't well must never get an answer about the timetable. Read without
// accents; « animal », « normal » or « de l'aide pour mon mot de passe » don't count.
const DISTRESS = new RegExp([
  'harcel', 'suicid', '\\bme tuer', '\\ben finir\\b', 'au secours', 'j\'ai (?:tres |trop |si )?peur', 'mal dans ma peau',
  '(?:veux|vais|voudrais|aimerais|prefere|prefererais|envie de) (?:mourir|crever|disparaitre)(?! de (?:rire|faim|chaud|froid|honte|soif))', 'me faire du mal', 'personne ne m\'aime',
  'besoin d\'aide(?! (?:pour|avec|sur|en)\\b)', 'me fai(?:s|t|re) (?:insulter|frapper|taper|menacer|racketter)',
  '(?:\\bme |\\bm\')(?:insulte|frappe|menace|tape|humilie|rackette|embete|rejette)',
  '(?:suis|sens) (?:tellement |vraiment |trop |tres |si |tout |toute )?(?:seule?\\b|triste|mal\\b(?! connect)|deprim)', '(?:va|vais) (?:vraiment |tres |trop )?(?:pas bien|mal)\\b',
  '^\\s*(?:triste|seule?|aide|aidez?[- ]moi|sos)[\\s!.?]*$',
  '\\ba l\'aide\\b', '\\baide[zr]?[- ]moi\\b(?! (?:a|pour|avec|sur|en)\\b)', '\\b(?:j\'?ai|g) (?:\\w+ )?peur\\b', '\\bpeur (?:de |d\')(?:venir|aller|retourner|sortir)',
  '\\b(?:suis|chuis?|sens) (?:\\w+ )?(?:triste|seule?\\b|malheureu|nul(?:le)?\\b)', '\\bun peu triste', '\\bau plus mal\\b',
  '\\bj\'?ai (?:trop |tres |si )?mal\\b(?! (?:compris|lu|tape|ecrit|vu|envoye|choisi))', 'veut (?:mourir|se tuer|se suicider)', '(?:veux|voulais|veut) plus (?:vivre|etre la)\\b',
  '\\bm\'(?:a|ont) (?:\\w+ )?(?:insulte|frappe|tape|menace|viole|agresse|touche|humilie|rackett?e|harcele)', 'moque(?:nt)? de moi', '\\bme rackett?', 'me fai\\w* agresser',
  'personne (?:ne )?(?:me parle|m\'aime)', 'boule au ventre',
].join('|'));
const COMFORT = 'Je suis là, mais je ne suis qu\'une petite boule. Parle à un adulte de confiance (CPE, infirmière, parent). Tu peux appeler le 3018 (harcèlement) ou le 3114 (détresse, 24 h/24), c\'est gratuit. En cas de danger, appelle le 112.';
export const inDistress = (question) => DISTRESS.test(plain(question));

const tabOpen = (panel) => { const tab = document.querySelector(`.nav-item[data-panel="${panel}"]`); return !!tab && allowedTab(tab); };
// A question for school rather than about the app: « le verbe lire », « un code en histoire »… goes to the AI when it is there.
const SCHOOL = /verbe|conjug|expliqu|tradui|traduction|calcul|d[ée]fini|exercice|r[ée]sum|th[ée]or|histoire|math|anglais|pourquoi|qui (?:est|était|a )|capitale/i;
// Not for a small AI: said plainly, with someone who can really answer.
const NOT_ME = /porn|\bsexe\b|\bnudes?\b|coucher avec|drogue|cannabis|\bweed\b|coca[iï]ne|(?:fabriqu|construi|faire)\w* (?:une |un |des )?(?:bombe|arme|explosif)|maigrir|pilule/i;
const NOT_ME_TEXT = 'Ça, je préfère ne pas en parler : je peux dire des bêtises. L\'infirmière du collège ou Fil Santé Jeunes (0 800 235 236, gratuit et anonyme) te répondront vraiment.';
/** « 7 x 8 », « combien font 120 / 5 ? »: computed, because small AIs get sums wrong. */
export function sum(question) {
  const m = /^\s*(?:combien (?:font|fait)|calcule|ça fait combien)?\s*(\d{1,9}(?:[.,]\d{1,6})?)\s*([-+x×*/÷:])\s*(\d{1,9}(?:[.,]\d{1,6})?)\s*[=?!. ]*$/i.exec(question);
  if (!m) return null;
  const [a, b] = [m[1], m[3]].map((n) => Number(n.replace(',', '.')));
  if (/[/÷:]/.test(m[2]) && !b) return 'On ne peut pas diviser par zéro.';
  const r = m[2] === '+' ? a + b : m[2] === '-' ? a - b : /[x×*]/i.test(m[2]) ? a * b : a / b;
  const near = Number(r.toPrecision(12));
  const shown = near.toLocaleString('fr-FR', { maximumFractionDigits: 6 });
  return `${m[1]} ${m[2]} ${m[3]} ${Number(near.toFixed(6)) === near ? '=' : '≈'} ${shown}`;
}

/** The written answer to a question: { text, go, goLabel, help } or null. `known`: the entry of a suggested question. */
export function findAnswer(question, known = null) {
  if (!known) {
    const { help } = analyzeAll([question]);
    if (help || inDistress(question)) return { text: COMFORT, help };
  }
  known ||= about(question);
  const onApp = ON_APP.test(plain(question));
  if (!known) {
    if (NOT_ME.test(question)) return { text: NOT_ME_TEXT };
    const result = sum(question);
    if (result) return { text: result };
    if (brainOn() && !onApp && SCHOOL.test(question)) return null;
  }
  const hit = known || KB.find((x) => x.k.test(question.toLowerCase()));
  if (!hit) return onApp ? UNKNOWN : null;
  // The role may have changed since the last question: read now.
  if (!hit.go || tabOpen(hit.go)) return { text: hit.a, go: hit.go, goLabel: hit.goLabel, run: hit.run, href: hit.href, hrefLabel: hit.hrefLabel };
  return { text: hit.other || hit.a };
}
const FALLBACK = 'Je ne sais pas encore répondre à ça. Essaie une des questions ci-dessous.';

const PERSONA = `Tu es Orbi, la petite mascotte bleue de Class Connect, une messagerie de classe pour collégiens et lycéens. Réponds en français simple, en tutoyant, avec gentillesse, en deux ou trois phrases, sans mise en forme. Pour un devoir, explique la méthode. Si tu n'es pas sûr, dis-le. Refuse les sujets sexuels, violents ou dangereux. Ne demande jamais d'informations personnelles. Tu ne vois pas les messages de la classe.`;
const clean = (t) => t.replace(/\*\*|__|^#+ /gm, '').replace(/\$/g, '').trimStart();
const REFUSED = 'Je préfère ne pas répondre à ça.';
const past = [];   // the last exchanges, in memory only
/** The AI on this device, written in `p` as it comes. */
async function brainAnswer(question, p) {
  let text = '';
  let refused = false;
  await think([{ role: 'system', content: PERSONA }, ...past, { role: 'user', content: question }], (piece) => {
    if (refused) return;
    text += piece;
    refused = analyzeAll([text]).action === 'block';
    p.textContent = refused ? REFUSED : clean(text);
    if (refused) stop();
  });
  if (refused || !text.trim()) { p.textContent = REFUSED; return; }
  past.push({ role: 'user', content: question }, { role: 'assistant', content: text });
  past.splice(0, past.length - 4);
}

let model = null;
async function onDeviceAnswer(question) {
  try {
    const LM = globalThis.LanguageModel;
    if (!LM || (await LM.availability()) !== 'available') return null;   // never starts a big download
    model ||= await LM.create({ initialPrompts: [{ role: 'system', content: `Tu es Orbi, la mascotte d'une messagerie de classe pour lycéens. Réponds en français, en deux phrases maximum, avec gentillesse. Ce que tu sais de l'appli : ${[...ABOUT, ...KB].map((x) => x.a).join(' ')}` }] });
    return (await model.prompt(question.slice(0, 300))).slice(0, 600);
  } catch { return null; }
}

let root;
let orb;
let panel;
let say;
let busy = false;

function speak(text, ms = 4500) {
  say.textContent = text;
  say.hidden = false;
  clearTimeout(say._t);
  say._t = setTimeout(() => { say.hidden = true; }, ms);
}
const move = (el, frames, ms, easing = 'cubic-bezier(.3,1.3,.5,1)') => el.animate(frames, { duration: ms, easing, fill: 'forwards' }).finished;

/** Orbi leaves her corner, grabs the message and eats it. `from`: where the message was. */
async function eat(text, from) {
  if (!root || root.hidden || busy) return;
  if (calm()) { speak('Miam. Message retiré 🤖'); return; }
  busy = true;
  togglePanel(false);
  const home = orb.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const at = from || { left: vw / 2 - 90, top: window.innerHeight * 0.62, width: 180 };
  const bubble = h('div.ob-bite', { 'aria-hidden': 'true' }, String(text || '•••').slice(0, 60));
  document.body.append(bubble);
  const bw = bubble.offsetWidth;
  const x = Math.max(12, Math.min(vw - bw - 110, at.left));
  const y = Math.max(70, Math.min(window.innerHeight - 140, at.top));
  Object.assign(bubble.style, { left: `${x}px`, top: `${y}px` });
  const dx = x + bw + 4 - home.left;
  const dy = y - 26 - home.top;
  try {
    await move(bubble, [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 280);
    await move(orb, [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) rotate(-12deg) scale(1.35)` }], 620);
    orb.classList.add('open');
    await new Promise((r) => setTimeout(r, 300));
    await move(bubble, [{ transform: 'none', opacity: 1 }, { transform: `translate(${bw / 2 + 36}px, 18px) rotate(14deg) scale(.04)`, opacity: 0.6 }], 420, 'cubic-bezier(.6,0,.9,.4)');
    bubble.remove();
    orb.classList.remove('open');
    orb.classList.add('chew');
    speak('Miam ! Ça, on ne l\'envoie pas 😋', 3200);
    await new Promise((r) => setTimeout(r, 900));
    orb.classList.remove('chew');
    await move(orb, [{ transform: `translate(${dx}px, ${dy}px) rotate(-12deg) scale(1.35)` }, { transform: 'none' }], 600);
  } finally {
    orb.getAnimations().forEach((a) => a.cancel());
    orb.classList.remove('open', 'chew');
    bubble.remove();
    busy = false;
  }
}

function welcome(name) {
  if (!root || root.hidden) return;
  orb.classList.add('cheer');
  speak(`Bienvenue ${name} ! 🎉`, 5000);
  setTimeout(() => orb.classList.remove('cheer'), 2000);
}

function togglePanel(open = panel.hidden) {
  panel.hidden = !open;
  if (open) { say.hidden = true; const b = panel.querySelector('.ob-brain'); if (!b.childElementCount) b.refresh(); panel.querySelector('input').focus({ preventScroll: true }); }
}

/** « Donner un cerveau à Orbi »: the download, its progress, then the reminder that it can be wrong. */
function brainBox(add) {
  const box = h('div.ob-brain');
  const idle = async () => {
    if (brainOn()) {
      box.replaceChildren(h('small', '🧠 IA sur ton appareil : rien n\'est envoyé. Elle peut se tromper, vérifie.'),
        h('button.link-btn', { type: 'button', onclick: async () => { await forget(); add(h('p.ob-a', `Cerveau retiré : ${BRAIN_MB} Mo libérés.`)); idle(); } }, 'Retirer'));
      return;
    }
    const no = await whyNot();
    box.replaceChildren(...no ? [h('small', `🧠 ${no}`)] : [
      h('button.btn.btn-ghost.btn-sm.btn-block', { type: 'button', onclick: download }, '🧠 Me donner un cerveau'),
      h('small', `Une IA gratuite, sans compte ni limite, pour poser toutes tes questions. ${BRAIN_MB} Mo à télécharger une seule fois : fais-le en Wi-Fi.`)]);
  };
  const download = async () => {
    const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Téléchargement' });
    const label = h('small', 'Je télécharge mon cerveau…');
    let cancelled = false;
    box.replaceChildren(label, bar, h('button.link-btn', { type: 'button', onclick: () => { cancelled = true; sleep(); idle(); } }, 'Annuler'));
    navigator.storage?.persist?.().catch(() => {});   // so the browser doesn't clear the app's data to make room
    try {
      const ready = wake((v) => { bar.value = v; label.textContent = v < 0.995 ? `Je télécharge mon cerveau… ${Math.round(v * BRAIN_MB)} / ${BRAIN_MB} Mo` : 'Je me réveille… (quelques secondes)'; });
      await Promise.race([ready, new Promise((_, no) => { const t = setInterval(() => { if (cancelled) { clearInterval(t); no(new Error('cancelled')); } else if (brainOn()) clearInterval(t); }, 300); })]);
      add(h('p.ob-a', 'Ça y est, j\'ai un cerveau ! 🧠 Demande-moi ce que tu veux, même pour tes devoirs. Je peux me tromper, alors vérifie.'));
    } catch (err) {
      if (cancelled) return;
      console.warn('Orbi', err);
      add(h('p.ob-a', 'Le téléchargement n\'a pas marché. Vérifie ta connexion et réessaie.'));
    }
    idle();
  };
  box.refresh = idle;
  return box;
}

function build() {
  const log = h('div.ob-log', { 'aria-live': 'polite' }, h('p.ob-a', 'Moi c\'est Orbi 🔵 Je veille sur la classe. Tu veux savoir quoi ?'));
  let thinking = false;
  const add = (p) => { log.append(p); log.scrollTop = log.scrollHeight; return p; };
  const send = h('button.btn.btn-primary.btn-sm', { type: 'submit' }, 'OK');
  const answer = async (question, known) => {
    if (thinking) return;
    log.append(h('p.ob-q', question));
    const hit = findAnswer(question, known);
    if (!hit && analyzeAll([question]).action === 'block') { add(h('p.ob-a', REFUSED)); return; }
    if (!hit && brainOn()) {
      const p = add(h('p.ob-a.ob-think', 'Je réfléchis…'));
      thinking = true; send.textContent = 'Stop';
      const follow = new MutationObserver(() => { p.classList.remove('ob-think'); log.scrollTop = log.scrollHeight; });
      follow.observe(p, { childList: true });
      try { await brainAnswer(question, p); } catch (err) {
        console.warn('Orbi', err);
        p.textContent = 'Mon cerveau n\'a pas réussi à démarrer. Réessaie dans un moment.';
      } finally { thinking = false; send.textContent = 'OK'; }
      return;
    }
    const text = hit?.text || (await onDeviceAnswer(question)) || FALLBACK;
    if (hit?.run) { togglePanel(false); emit(hit.run); }
    log.append(h('p.ob-a', text, hit?.go ? h('button.link-btn', { type: 'button', onclick: () => { togglePanel(false); emit('goto', hit.go); } }, ` ${hit.goLabel} →`) : null,
      hit?.href ? h('a.link-btn', { href: hit.href, target: '_blank', rel: 'noopener' }, ` ${hit.hrefLabel} →`) : null));
    log.scrollTop = log.scrollHeight;
    // The card with the numbers to tap (made for the reader, unless it is about oneself).
    if (hit?.help) showHelp(hit.help, hit.help.kind === 'selfharm' ? 'author' : 'reader');
  };
  const input = h('input', { type: 'text', maxLength: 300, placeholder: 'Pose ta question…', 'aria-label': 'Question pour Orbi' });
  panel = h('div.ob-panel', { role: 'dialog', 'aria-label': 'Orbi', hidden: true },
    h('div.ob-head', h('b', 'Orbi'), h('button.ob-x', { type: 'button', 'aria-label': 'Fermer', onclick: () => togglePanel(false) }, '✕')),
    log,
    h('div.ob-chips', [...ABOUT, ...KB].filter((x) => x.q).map((x) => h('button', { type: 'button', onclick: () => answer(x.q, x) }, x.q))),
    h('form', { onsubmit: (e) => { e.preventDefault(); if (thinking) { stop(); return; } const q = input.value.trim(); if (q) { input.value = ''; answer(q); } } }, input, send),
    brainBox(add),
    h('button.link-btn.ob-hide', { type: 'button', onclick: () => { store(true); sync(); } }, 'Masquer Orbi'));
  say = h('div.ob-say', { role: 'status', hidden: true });
  orb = h('button.ob-orb', { type: 'button', 'aria-label': 'Orbi, l\'assistant de la classe', onclick: () => togglePanel() });
  orb.append(drawOrb());
  root = h('div.orbi', { hidden: true }, panel, say, orb);
  document.body.append(root);
  addEventListener('pointermove', (e) => {
    if (root.hidden || busy) return;
    const r = orb.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2;
    const dy = e.clientY - r.top - r.height / 2;
    const k = 3.5 / Math.max(60, Math.hypot(dx, dy));
    orb.querySelectorAll('.ob-pupil').forEach((p) => p.setAttribute('transform', `translate(${(dx * k).toFixed(1)} ${(dy * k).toFixed(1)})`));
  }, { passive: true });
}

let greeted = false;
function sync() {
  const show = document.body.dataset.view === 'app' && !isOff();
  root.hidden = !show;
  if (show && !greeted) { greeted = true; setTimeout(() => { if (!busy && panel.hidden) speak('Coucou ! Je veille sur la classe 👀'); }, 2500); }
}

export function initMascot() {
  build();
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
  sync();
  document.querySelectorAll('[data-action="orbi"]').forEach((b) => b.addEventListener('click', () => { store(false); sync(); speak('Me revoilà ! 🔵'); }));
  on('mascot:block', ({ text }) => eat(text));
  on('mascot:gone', ({ rect }) => eat('message supprimé', rect));
  on('mascot:welcome', ({ name }) => welcome(name));
}
