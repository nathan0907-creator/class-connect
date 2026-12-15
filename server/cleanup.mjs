// Daily clean-up, done by whichever server passes first (GitHub passage or PC): what the privacy policy promises to
// erase must not depend on somebody opening the app. Nothing is read or printed but identifiers and dates.
//  - messages deleted, or ephemeral and expired, for more than 30 days: the members' devices erase them first, with
//    their media (only they can read which file belongs to which message), hence the extra week left here;
//  - reports at their end date (30 days);
//  - calls (who, when) after 30 days;
//  - what is left of deleted accounts: notification tokens, votes, council results, private conversations with
//    another student (nobody can open them any more: the key needed the erased account).
import { Timestamp } from 'firebase-admin/firestore';

const DAY = 864e5;
export const KEEP_DAYS = 30;
export const GRACE_DAYS = 7;
const CHANNELS = ['messages', 'mixed_messages', 'staff_messages', 'announcements'];
const MAX = 300;   // per query and per day: the rest waits for the next day

/** True for one caller a day. */
async function claim(db, now) {
  const ref = db.doc('server_state/cleanup');
  const today = new Date(now).toISOString().slice(0, 10);
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).get('day') === today) return false;
    tx.set(ref, { day: today });
    return true;
  });
}

/** Returns the number of erased documents of each kind, or null when today's clean-up is already done. */
export async function dailyCleanup(db, now = Date.now()) {
  if (!(await claim(db, now))) return null;
  const before = (days) => Timestamp.fromMillis(now - days * DAY);
  const n = { messages: 0, signalements: 0, appels: 0, restes: 0 };
  const erase = async (docs, kind, deep = false) => {
    for (const d of docs) {
      if (deep) await db.recursiveDelete(d.ref); else await d.ref.delete();
      n[kind]++;
    }
  };
  const classes = (await db.collection('classes').select().get()).docs.map((d) => d.ref);

  for (const cls of classes) {
    for (const channel of CHANNELS) {
      for (const field of ['deleted_at', 'expire_at']) {
        await erase((await cls.collection(channel).where(field, '<', before(KEEP_DAYS + GRACE_DAYS)).limit(MAX).get()).docs, 'messages');
      }
    }
    await erase((await cls.collection('reports').where('expire_at', '<', before(0)).limit(MAX).get()).docs, 'signalements');
    for (const name of ['calls', 'rooms']) {
      await erase((await cls.collection(name).where('created_at', '<', before(KEEP_DAYS)).limit(MAX).get()).docs, 'appels', true);
    }
  }

  // ---- deleted accounts. Every account has a users/{uid} document until the very end of its deletion.
  const known = new Set((await db.collection('users').select().get()).docs.map((d) => d.id));
  if (!known.size) return n;   // nothing loaded: never take everybody for deleted
  const checked = new Map();
  const isGone = async (uid) => {
    if (!uid || known.has(uid)) return false;
    if (!checked.has(uid)) checked.set(uid, !(await db.doc(`users/${uid}`).get()).exists);   // created in the meantime?
    return checked.get(uid);
  };
  const sweep = async (col, owner, deep = false, fields = []) => {
    for (const d of (await col.select(...fields).get()).docs) {
      for (const uid of owner(d)) if (await isGone(uid)) { await erase([d], 'restes', deep); break; }
    }
  };
  const byId = (d) => [d.id];
  await sweep(db.collection('push_tokens'), (d) => [d.get('uid')], false, ['uid']);
  for (const name of ['theme_votes', 'feedback_rate', 'join_codes']) await sweep(db.collection(name), byId);
  for (const cls of classes) {
    for (const name of ['rate', 'quota', 'vouches']) await sweep(cls.collection(name), byId);
    await sweep(cls.collection('council'), (d) => [d.get('student_id')], false, ['student_id']);
    await sweep(cls.collection('pairs'), (d) => d.id.split('_'), true);
  }
  return n;
}

/** The same, never in the way of the notifications: an error is only reported. */
export async function runCleanup(db, log) {
  try {
    const n = await dailyCleanup(db);
    if (n && Object.values(n).some(Boolean)) log(`🧹 ménage du jour : ${Object.values(n).reduce((a, b) => a + b, 0)} élément(s) effacé(s)`);
  } catch (err) { log('⚠ ménage du jour :', err.code || err.name); }
}
