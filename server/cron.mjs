// Class Connect — notifications sans PC allumé : ce script fait UN passage puis s'arrête. GitHub Actions le lance
// toutes les 5 minutes (.github/workflows/notifier.yml), gratuitement. Il fait le travail de push-server.mjs :
// notifications des nouveaux messages, messages programmés, rappels et résumé du matin.
// Comme lui, il ne peut PAS lire les messages (chiffrés de bout en bout) : il les relaie tels quels.
// Accès à Firebase : sans clé, GitHub est reconnu directement par Google (fédération d'identité).
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { clockIn, inQuiet, weekLetter, digestText } from './clock.mjs';
import { DATABASE_URL, syncMembers, tokenAllowed, sendAll, extraTokens, newRequests } from './members.mjs';
import { runCleanup } from './cleanup.mjs';

const SITE = './';   // relative to the address this device installed the site from (see notificationclick in sw.js)
const CHANNELS = {
  messages: { label: 'Classe', canRead: (role) => role !== 'teacher' },
  mixed_messages: { label: 'Profs & élèves', canRead: () => true },
  staff_messages: { label: 'Salle des profs', canRead: (role) => role === 'teacher' },
  announcements: { label: 'Annonces', canRead: () => true },
};
const DEAD_TOKEN = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);
// The logs of this public repository are readable by anyone: no class name, no kind of message, no identifier (an error
// message may contain one: only its code is printed). What was sent is only counted, in one line at the end.
const log = (...a) => console.log('·', ...a);
const why = (err) => String(err?.code || err?.name || 'erreur');
const sent = { ok: 0, total: 0, dead: 0 };
process.on('uncaughtException', (err) => { console.error('⚠ passage interrompu :', why(err)); process.exit(1); });
process.on('unhandledRejection', (err) => { console.error('⚠ passage interrompu :', why(err)); process.exit(1); });

// On GitHub: no key at all, Google recognises the repository itself (workload identity federation, see notifier.yml).
// Elsewhere: a key in FIREBASE_SERVICE_ACCOUNT still works.
if (process.env.FIREBASE_SERVICE_ACCOUNT) initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)), databaseURL: DATABASE_URL });
else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) initializeApp({ credential: applicationDefault(), projectId: 'class-connectv3', databaseURL: DATABASE_URL });
else { console.log('Aucun accès Firebase configuré : rien à faire.'); process.exit(0); }
const db = getFirestore();

const now = Timestamp.now();
const stateRef = db.doc('server_state/cron');
const state = (await stateRef.get()).data() || {};
// The PC server (push-server.mjs) says "I'm alive" every minute: when it is running, it does the job in real time.
const pc = await db.doc('server_state/push').get();
const beat = pc.get('at');
const activeUsers = async () => new Map((await db.collection('users').where('status', '==', 'active').get()).docs.map((d) => [d.id, d.data()]));
// The classes' member lists for the Realtime Database rules (presence, « … écrit », whiteboard).
const updateMembers = (list) => syncMembers(list).catch((err) => log('⚠ listes de membres :', why(err)));
let users;
let tokens;
let classes;
const className = (cid) => classes.get(cid)?.name || 'ta classe';
const loadAll = async () => {
  tokens = new Map((await db.collection('push_tokens').get()).docs.map((d) => [d.id, { uid: d.get('uid'), token: d.get('token'), at: d.get('updated_at')?.seconds || 0, quiet: d.get('quiet') || null, digest: !!d.get('digest'), tz: d.get('tz') || 'Europe/Paris' }]));
  for (const id of extraTokens(tokens)) { tokens.delete(id); await db.doc(`push_tokens/${id}`).delete().catch(() => {}); }
  classes = new Map((await db.collection('classes').get()).docs.map((d) => [d.id, d.data()]));
};

/** Returns the number of devices reached. */
async function sendTokens(targets, data) {
  if (!targets.length) return 0;
  const res = await sendAll(targets.map(([, t]) => ({ token: t.token, data, webpush: { headers: { Urgency: 'high', TTL: String(24 * 3600) } } })), (part) => getMessaging().sendEach(part));
  const dead = res.responses.map((r, i) => (!r.success && DEAD_TOKEN.has(r.error?.code) ? targets[i][0] : null)).filter(Boolean);
  await Promise.all(dead.map((id) => db.doc(`push_tokens/${id}`).delete().catch(() => {})));
  sent.ok += res.successCount; sent.total += targets.length; sent.dead += dead.length;
  return res.successCount;
}
const sendTo = (recipients, data) => sendTokens([...tokens].filter(([, t]) => recipients.has(t.uid) && tokenAllowed(t, users.get(t.uid)) && !inQuiet(t)), data);

/**
 * Someone asks to join: their delegates open the app, which lets them in. Returns the requests announced; the ones that
 * reached nobody (quiet hours, no device) are tried again at the next passage.
 */
async function announceRequests(waiting) {
  const before = state.pending || [];
  const { byClass, told } = newRequests(waiting, users, before);
  const missed = new Set();
  for (const [cid, { count, delegates }] of byClass) {
    const reached = await sendTo(new Set(delegates), {
      title: count > 1 ? `👋 ${count} personnes veulent entrer` : '👋 Quelqu\'un veut entrer',
      body: `Ouvre Class Connect pour les accueillir dans ${className(cid)}`, tag: 'cc-join', url: `${SITE}?panel=admin`,
    }).catch((err) => { log('⚠ demandes :', why(err)); return 0; });
    if (!reached) missed.add(cid);
  }
  return told.filter((uid) => before.includes(uid) || !missed.has(waiting.get(uid).class_id));
}
const waiting = new Map((await db.collection('users').where('status', '==', 'pending').get()).docs.map((d) => [d.id, d.data()]));

if (beat && now.toMillis() - beat.toMillis() < 3 * 60e3) {
  // An older version of the PC server doesn't keep the member lists up to date: done here.
  if (pc.get('members') !== true) await updateMembers(users = await activeUsers());
  // The PC doesn't announce the join requests.
  let pending = [];
  if (waiting.size) { users ||= await activeUsers(); await loadAll(); pending = await announceRequests(waiting); }
  await runCleanup(db, log);
  await stateRef.set({ last: now, pending }, { merge: true });
  console.log('Le serveur du PC est en marche : rien d\'autre à faire ici.');
  process.exit(0);
}
// Since the last passage (at most one hour back, so a long pause doesn't flood everyone).
const since = Timestamp.fromMillis(Math.max(state.last?.toMillis?.() || now.toMillis() - 6 * 60e3, now.toMillis() - 60 * 60e3));

users = await activeUsers();
await updateMembers(users);
await loadAll();
const inWindow = (q, field) => q.where(field, '>', since).where(field, '<=', now);

const pending = await announceRequests(waiting);

// ------------------------------------------------------------ new messages: one notification per channel (the latest message)
for (const [channel, ch] of Object.entries(CHANNELS)) {
  const latest = new Map();   // cid -> { msg, count }
  for (const d of (await inWindow(db.collectionGroup(channel), 'created_at').get()).docs) {
    const cid = d.ref.parent.parent?.id;
    const msg = d.data();
    if (!cid || msg.deleted_at) continue;
    const cur = latest.get(cid);
    if (!cur || msg.created_at.toMillis() > cur.msg.created_at.toMillis()) latest.set(cid, { msg, count: (cur?.count || 0) + 1 });
    else cur.count++;
  }
  for (const [cid, { msg, count }] of latest) {
    const sender = users.get(msg.user_id);
    if (!sender || sender.class_id !== cid) continue;
    const recipients = new Set([...users].filter(([uid, u]) => uid !== msg.user_id && u.class_id === cid && ch.canRead(u.role)).map(([uid]) => uid));
    const data = {
      title: `${sender.display_name || 'Quelqu\'un'} · ${ch.label}${count > 1 ? ` (+${count - 1})` : ''}`,
      body: `Nouveau message chiffré dans ${className(cid)}`, tag: `cc-${channel}`, url: SITE,
    };
    if (typeof msg.ciphertext === 'string' && msg.ciphertext.length <= 3000) {
      Object.assign(data, { cid, channel, epoch: String(msg.epoch), user_id: msg.user_id, iv: msg.iv, ciphertext: msg.ciphertext,
        ...(msg.kind ? { msg_kind: String(msg.kind) } : {}) });
    }
    await sendTo(recipients, data).catch((err) => log('⚠ envoi :', why(err)));
  }
}

// ------------------------------------------------------------ private conversations ("Contacter les délégués")
{
  const latest = new Map();   // thread path -> message
  for (const d of (await inWindow(db.collectionGroup('dm'), 'created_at').get()).docs) latest.set(d.ref.parent.parent.path, { ref: d.ref.parent.parent, msg: d.data() });
  for (const { ref, msg } of latest.values()) {
    const cid = ref.parent.parent?.id;
    const t = (await ref.get()).data();
    const sender = users.get(msg.user_id);
    if (!t || !sender || sender.class_id !== cid) continue;
    const recipients = new Set([t.student_id, ...[...users].filter(([, u]) => u.class_id === cid && (u.role === 'delegate' || (t.include_principal && u.role === 'teacher' && u.principal))).map(([uid]) => uid)]);
    recipients.delete(msg.user_id);
    if (users.get(t.student_id)?.class_id !== cid) recipients.delete(t.student_id);
    await sendTo(recipients, { title: `✉️ ${sender.display_name || 'Quelqu\'un'} · Message privé`, body: 'Nouveau message privé chiffré (Contacter les délégués)', tag: `cc-dm-${t.student_id}`, url: SITE }).catch((err) => log('⚠ envoi :', why(err)));
  }
}

// ------------------------------------------------------------ messages between students (content unreadable here: only "new message")
{
  const latest = new Map();   // pair path -> message
  for (const d of (await inWindow(db.collectionGroup('pm'), 'created_at').get()).docs) latest.set(d.ref.parent.parent.path, { ref: d.ref.parent.parent, msg: d.data() });
  for (const { ref, msg } of latest.values()) {
    const cid = ref.parent.parent?.id;
    const p = (await ref.get()).data();
    const sender = users.get(msg.user_id);
    if (!p || !sender || sender.class_id !== cid || p.blocked?.length) continue;
    const to = (p.members || []).find((x) => x !== msg.user_id);
    if (!to || users.get(to)?.class_id !== cid) continue;
    await sendTo(new Set([to]), { title: `💬 ${sender.display_name || 'Quelqu\'un'}`, body: 'Nouveau message privé chiffré', tag: `cc-pm-${ref.id}`, url: SITE }).catch((err) => log('⚠ envoi :', why(err)));
  }
}

// ------------------------------------------------------------ « Écrire au créateur » : tell the creator a message is waiting
{
  const fresh = await inWindow(db.collection('feedback'), 'created_at').get();
  const owner = (await db.doc('public/owner').get()).get('uid');
  if (fresh.size && owner) {
    await sendTo(new Set([owner]), { title: '📨 Nouveau message pour toi', body: fresh.size > 1 ? `${fresh.size} nouveaux messages dans ta boîte` : 'Quelqu\'un t\'a écrit (chiffré, toi seul peux le lire)', tag: 'cc-feedback', url: SITE })
      .catch((err) => log('⚠ envoi :', why(err)));
  }
}

// ------------------------------------------------------------ scheduled messages whose time has come
for (const d of (await db.collectionGroup('scheduled').where('send_at', '<=', now).get()).docs) {
  const m = d.data();
  const cid = d.ref.parent.parent.id;
  const author = users.get(m.user_id);
  const ch = CHANNELS[m.channel];
  // A muted member's scheduled messages are dropped too (the mute must not be bypassed by scheduling).
  const muted = (author?.muted_until?.toMillis?.() || 0) > now.toMillis();
  const allowed = author && author.class_id === cid && ch && ch.canRead(author.role) && !muted
    && (m.channel !== 'announcements' || ['delegate', 'deputy', 'teacher'].includes(author.role));
  const batch = db.batch();
  if (allowed) batch.set(db.collection(`classes/${cid}/${m.channel}`).doc(), { user_id: m.user_id, epoch: m.epoch, iv: m.iv, ciphertext: m.ciphertext, pinned: false, created_at: FieldValue.serverTimestamp() });
  batch.delete(d.ref);
  await batch.commit();   // the message itself is notified at the next passage
}

// ------------------------------------------------------------ personal reminders
for (const d of (await db.collectionGroup('reminders').where('at', '<=', now).get()).docs) {
  const r = d.data();
  const cid = d.ref.parent.parent.id;
  if (users.get(r.user_id)?.class_id === cid) {
    await sendTo(new Set([r.user_id]), { title: '⏰ Rappel', body: 'Tu avais demandé un rappel', tag: `cc-reminder-${d.id}`, url: SITE,
      kind: 'reminder', cid, epoch: String(r.epoch), user_id: r.user_id, iv: r.iv, ciphertext: r.ciphertext }).catch((err) => log('⚠ rappel :', why(err)));
  }
  await d.ref.delete();
}

// ------------------------------------------------------------ morning summary (7:00–8:00 on each device's clock, once a day)
const digestSent = state.digest || {};
const digestCache = new Map();
for (const t of tokens.values()) {
  const u = users.get(t.uid);
  if (!t.digest || !u?.class_id) continue;
  const clock = clockIn(t.tz, now.toDate());
  if (clock.minutes < 7 * 60 || clock.minutes >= 8 * 60 || digestSent[t.uid] === clock.ymd || inQuiet(t, now.toDate())) continue;
  digestSent[t.uid] = clock.ymd;
  const key = `${u.class_id}|${clock.ymd}`;
  if (!digestCache.has(key)) {
    const col = (name) => db.collection(`classes/${u.class_id}/${name}`);
    const [slots, events, alerts] = await Promise.all([col('slots').get(), col('events').where('date', '==', clock.ymd).get(), col('alerts').where('date', '==', clock.ymd).get()]);
    digestCache.set(key, digestText({ slots: slots.docs.map((d) => ({ id: d.id, ...d.data() })), events: events.docs.map((d) => d.data()),
      alerts: alerts.docs.map((d) => d.data()), day: clock.day, week: weekLetter(classes.get(u.class_id)?.week_a, clock.ymd) }));
  }
  const body = digestCache.get(key);
  if (!body) continue;
  await sendTokens([...tokens].filter(([, x]) => x.uid === t.uid && x.digest && tokenAllowed(x, u) && !inQuiet(x, now.toDate())),
    { title: '☀️ Bonjour ! Ta journée', body, tag: 'cc-digest', url: `${SITE}?panel=timetable`, kind: 'digest' }).catch((err) => log('⚠ résumé :', why(err)));
}
// Keep only today's and yesterday's marks.
const oldest = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
for (const uid of Object.keys(digestSent)) if (digestSent[uid] < oldest) delete digestSent[uid];

await stateRef.set({ last: now, digest: digestSent, pending });
await runCleanup(db, log);   // once a day, after the notifications
console.log(`Passage terminé (notifications : ${sent.ok}/${sent.total}${sent.dead ? `, ${sent.dead} appareil(s) oublié(s)` : ''}).`);
process.exit(0);
