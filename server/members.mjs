// Who belongs to which class, copied into the Realtime Database (/members/{class}/{uid} = role): its security rules
// can't read Firestore, and they use this list to show presence, « … écrit » and the whiteboard to the class only
// (database.rules.json). Written by the server only; nobody can read it from the site.
import { getDatabase } from 'firebase-admin/database';

export const DATABASE_URL = 'https://class-connectv3-default-rtdb.europe-west1.firebasedatabase.app';

/** Writes to apply ("members/class/uid" -> role, null = removed) to go from the stored list to the active members. */
export function membersChanges(stored, users) {
  const changes = {};
  for (const [uid, u] of users) {
    if (u.class_id && (u.status ?? 'active') === 'active' && stored?.[u.class_id]?.[uid] !== (u.role || 'student')) {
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

/** Brings the list up to date. `users` = Map of the active members (uid -> user document). Returns the number of changes. */
export async function syncMembers(users, ms = 20_000) {
  if (!users.size) return 0;   // nothing loaded: never empty the list by mistake
  const work = (async () => {
    const root = getDatabase().ref();
    const changes = membersChanges((await root.child('members').get()).val(), users);
    if (Object.keys(changes).length) await root.update(changes);
    return Object.keys(changes).length;
  })();
  work.catch(() => {});
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('base temps réel injoignable')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
