// Who belongs to which class, copied into the Realtime Database (/members/{class}/{uid} = role): its security rules
// can't read Firestore, and they use this list to show presence, « … écrit » and the whiteboard to the class only
// (database.rules.json). Written by the server only; nobody can read it from the site.
import { getDatabase } from 'firebase-admin/database';

export const DATABASE_URL = 'https://class-connectv3-default-rtdb.europe-west1.firebasedatabase.app';

/** The only class id format the database rules accept. Another one would make Firebase refuse the whole update, for every class. */
const CLASS_ID = /^[A-Za-z0-9]{20}$/;

/** Writes to apply ("members/class/uid" -> role, null = removed) to go from the stored list to the active members. */
export function membersChanges(stored, users, presence = null) {
  const changes = {};
  // Someone shown online in a class they are no longer in.
  for (const [cid, list] of Object.entries(presence || {})) {
    for (const uid of Object.keys(list || {})) if (users.get(uid)?.class_id !== cid) changes[`presence/${cid}/${uid}`] = null;
  }
  for (const [uid, u] of users) {
    if (CLASS_ID.test(u.class_id || '') && (u.status ?? 'active') === 'active' && stored?.[u.class_id]?.[uid] !== (u.role || 'student')) {
      changes[`members/${u.class_id}/${uid}`] = u.role || 'student';
    }
  }
  for (const [cid, list] of Object.entries(stored || {})) {
    for (const uid of Object.keys(list || {})) {
      const u = users.get(uid);
      if (u?.class_id === cid && (u.status ?? 'active') === 'active') continue;
      changes[`members/${cid}/${uid}`] = null;
      changes[`presence/${cid}/${uid}`] = null;   // no longer shown online either
    }
  }
  return changes;
}

/**
 * False for a device registered before its owner closed their other sessions (users/{uid}.sessions_after, in seconds):
 * it gets no notification any more. The device that closed them registers again right away.
 */
export const tokenAllowed = (token, user) => !user?.sessions_after || (token.at || 0) >= user.sessions_after;

/** Firebase refuses more than 500 notifications at once: sent in groups, a refused group never stops the others. */
export async function sendAll(messages, send, size = 500) {
  const responses = [];
  for (let i = 0; i < messages.length; i += size) {
    const part = messages.slice(i, i + size);
    try { responses.push(...(await send(part)).responses); }
    // Only a message, no code: a refused group says nothing about each device (a code could get them all forgotten).
    catch (err) { responses.push(...part.map(() => ({ success: false, error: new Error(String(err?.code || err?.message || 'erreur')) }))); }
  }
  return { responses, successCount: responses.filter((r) => r.success).length };
}

/** Devices beyond the `max` most recent ones of a same person: [id, …] to forget (nobody has that many). */
export function extraTokens(tokens, max = 10) {
  const by = new Map();
  for (const [id, t] of tokens) by.set(t.uid, [...(by.get(t.uid) || []), [id, t.at || 0]]);
  return [...by.values()].flatMap((list) => list.sort((a, b) => b[1] - a[1]).slice(max).map(([id]) => id));
}

/**
 * Join requests nobody was told about yet. `told` = ids already announced; returns the delegates to notify, by class
 * (cid -> { delegates, count }), and the ids to remember (only those still waiting, so that the list stays short).
 */
export function newRequests(pending, users, told = []) {
  const known = new Set(told);
  const byClass = new Map();
  for (const [uid, u] of pending) {
    if (known.has(uid) || !CLASS_ID.test(u.class_id || '')) continue;
    const row = byClass.get(u.class_id) || { count: 0, delegates: [...users].filter(([, x]) => x.class_id === u.class_id && x.role === 'delegate').map(([id]) => id) };
    row.count++;
    byClass.set(u.class_id, row);
  }
  return { byClass, told: [...pending.keys()] };
}

/** Brings the list up to date. `users` = Map of the active members (uid -> user document). Returns the number of changes. */
export async function syncMembers(users, ms = 20_000) {
  if (!users.size) return 0;   // nothing loaded: never empty the list by mistake
  const work = (async () => {
    const root = getDatabase().ref();
    const [stored, presence] = await Promise.all(['members', 'presence'].map((k) => root.child(k).get()));
    const changes = membersChanges(stored.val(), users, presence.val());
    if (Object.keys(changes).length) await root.update(changes);
    return Object.keys(changes).length;
  })();
  work.catch(() => {});
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('base temps réel injoignable')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
