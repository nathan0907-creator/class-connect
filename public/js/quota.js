// Daily allowance of the documents that can be big (files, stickers, flashcards, wall, lists, homework, alerts): the
// security rules refuse them without this counter, written in the same batch (firestore.rules, match /quota/{userId}).
// Nothing is read: the counter goes up by one; when that is refused (no counter yet, or today's allowance used up),
// a new 24 h window is tried, which the rules only accept once the last one is over.
import { writeBatch, increment, serverTimestamp } from 'firebase/firestore';
import { db, sub } from './fb.js';
import { state, mustBeValidated } from './state.js';

const DENIED = ['permission-denied', 'not-found'];

// Not for someone a delegate hasn't validated yet (the rules refuse it too).
const FOR_THE_CLASS = ['homework', 'alerts', 'org', 'stickers'];
/** Creates one document of a counted collection (`ref` = a document reference of the class). Returns `ref`. */
export async function createCounted(ref, data) {
  if (FOR_THE_CLASS.includes(ref.parent.id)) mustBeValidated();
  const file = ref.parent.id === 'chunks';
  const name = file ? ref.id : `${ref.parent.id}/${ref.id}`;
  const quota = sub(state.cls.id, 'quota', state.me.id);
  const commit = (write) => {
    const batch = writeBatch(db);
    batch.set(ref, data);
    write(batch);
    return batch.commit();
  };
  try {
    await commit((b) => b.update(quota, file ? { files: increment(1), file: name } : { posts: increment(1), post: name }));
  } catch (err) {
    if (!DENIED.includes(err?.code)) throw err;
    await commit((b) => b.set(quota, {
      start: serverTimestamp(), files: file ? 1 : 0, posts: file ? 0 : 1, file: file ? name : '', post: file ? '' : name,
    })).catch((e) => {
      if (!DENIED.includes(e?.code)) throw e;
      throw new Error(file ? 'Envoi refusé : tu as peut-être atteint la limite de fichiers du jour. Réessaie demain.'
        : 'Envoi refusé : tu as peut-être atteint la limite du jour. Réessaie demain.');
    });
  }
  return ref;
}
