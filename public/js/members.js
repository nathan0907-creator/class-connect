import { doc, collection, getDoc, getDocs, query, where, updateDoc, writeBatch, deleteDoc, deleteField, Timestamp } from 'firebase/firestore';
import { reauthenticateWithCredential, EmailAuthProvider, deleteUser } from 'firebase/auth';
import { auth, db, sub, classRef, userRef, saltEmail, isSynthetic } from './fb.js';
import { state, on, emit, isDelegate, isTeacher, MAX_DELEGATES, wipeLocalDrafts, onTrial } from './state.js';
import { stopPush } from './notify.js';
import { forgetPasskey } from './passkey.js';
import { stopDevice } from './security.js';
import { fingerprint, deriveAuthKey, clearKeys } from './crypto.js';
import { sharesFor, shareRefFor, writeShares, SHARES_PER_BATCH, rotateKey } from './keyring.js';
import { loadPins, pinned, keyChanged, changedKeys, trustKey, vouchDoc, vouchRef, confirmKey, rekeyed } from './pins.js';
import { reportsCard, openReportsCount } from './moderation.js';
import { showInvite, shareInvite } from './invite.js';
import { adminCards, muteButton, actingButton, log } from './admin.js';
import { realName, sortName, showProfile, openProfileEditor, openRealNameEditor, eraseProfileOps, statusOf, isBirthday } from './profiles.js';
import { $, $$, h, icon, avatar, modal, toast, toastError, confirmDialog, enableTilt, busy, popupTurn } from './ui.js';
import { mustPass } from './guard.js';
import { erasePetOps } from './pets.js';

export function initMembers() {
  $$('[data-action="leave"]').forEach((b) => b.addEventListener('click', leave));
  $$('[data-action="delete-account"]').forEach((b) => b.addEventListener('click', deleteAccount));
  $$('[data-action="export-data"]').forEach((b) => b.addEventListener('click', exportMyData));
  on('members', () => { renderMembers(); renderAdmin(); queueAdmit(); announceArrivals(); askWho(); trialBanner(); });
  on('profiles', () => { renderMembers(); renderAdmin(); });
  $$('[data-action="edit-profile"]').forEach((b) => b.addEventListener('click', openProfileEditor));
  on('presence', renderMembers);
  on('pins', () => { renderMembers(); renderAdmin(); });
  on('check-key', (id) => { const m = state.members.get(id); if (m) showFingerprint(m); });
  on('keys', () => { renderAdmin(); queueAdmit(); });   // (the class key arrives after the members when the app opens)
  on('reports', () => { renderAdmin(); renderMembers(); });
}

const active = () => [...state.members.values()].filter((m) => m.status === 'active');
const pending = () => [...state.members.values()].filter((m) => m.status === 'pending');

/** Leaves the class (or cancels a pending request). */
export async function leave() {
  const delegates = active().filter((m) => m.role === 'delegate');
  if (isDelegate() && delegates.length <= 1 && state.members.size > 1) {
    return toast('Nomme un autre délégué avant de quitter la classe', 'error');
  }
  const txt = state.me.status === 'pending'
    ? 'Ta demande sera annulée.'
    : 'Tu perdras l\'accès aux messages et devras être revalidé pour revenir.';
  if (!(await confirmDialog(state.me.status === 'pending' ? 'Annuler la demande ?' : 'Quitter la classe ?', txt, { label: 'Confirmer' }))) return;
  try {
    await commitLeave();
    emit('reroute');
  } catch (err) { toastError(err); }
}

/** One batch: my shares, profile, real name, XP and my entries in the class companion go, then users/{me} leaves. */
async function leaveBatch(withPet) {
  const batch = writeBatch(db);
  let pet = false;
  if (state.me.status === 'active') {
    const mine = await getDocs(query(sub(state.cls.id, 'shares'), where('user_id', '==', state.me.id)));
    mine.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(sub(state.cls.id, 'quota', state.me.id));
    batch.delete(sub(state.cls.id, 'vouches', state.me.id));
    eraseProfileOps(batch, state.cls.id, state.me.id);
    if (withPet) pet = erasePetOps(batch, state.cls.id, state.me.id);
  }
  batch.update(userRef(state.me.id), { class_id: null, status: 'none', role: 'student', trusted: false, principal: false, muted_until: null, acting_until: null, invite_code: null, probation: deleteField() });
  return { batch, pet };
}
/** Leaving must always work: if the companion's part is refused (a stale copy of the document…), without it. */
async function commitLeave() {
  const { batch, pet } = await leaveBatch(true);
  try { await batch.commit(); } catch (err) {
    if (!pet || err?.code !== 'permission-denied') throw err;
    await (await leaveBatch(false)).batch.commit();
  }
  wipeLocalDrafts();
}

/**
 * RGPD rights of access and portability: everything the app holds about me, decrypted on this device,
 * in a readable JSON file. Messages stay in the class (they belong to the conversation), so they are not included.
 */
function exportMyData() {
  const me = state.me;
  const p = state.profiles.get(me.id) || {};
  const email = auth.currentUser?.email || '';
  const data = {
    info: 'Données personnelles détenues par Class Connect (export RGPD, articles 15 et 20).',
    exporte_le: new Date().toISOString(),
    compte: {
      pseudo: me.username, nom_affiche: me.display_name, couleur: me.color,
      email: isSynthetic(email) ? '(aucun e-mail lié)' : email,
      cree_le: me.created_at ? new Date(me.created_at).toISOString() : null,
      empreinte_de_securite_cle_publique: me.public_key,
    },
    classe: state.cls ? { nom: state.cls.name, role: me.role, statut: me.status, confiance: !!me.trusted, prof_principal: !!me.principal } : null,
    profil: {
      bio: p.bio || '', statut: p.status || '', anniversaire_jour_mois: p.birthday || '',
      avatar: p.gif ? { type: 'GIF', lien: p.gif } : p.photo ? { type: 'image', image: p.photo } : 'initiales',
      vrai_nom: realName(me.id) || '',
    },
    note: 'Tes messages, résultats du conseil de classe et messages privés restent consultables dans l\'appli. Pour tout effacer : Classe → Membres → Supprimer mon compte.',
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = h('a', { href: url, download: `class-connect-mes-donnees-${me.username}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Tes données ont été téléchargées 📦', 'success');
}

/** RGPD right to erasure: removes the profile, keys, pseudo and the Firebase account. */
function deleteAccount() {
  const delegates = active().filter((m) => m.role === 'delegate');
  if (isDelegate() && delegates.length <= 1 && state.members.size > 1) {
    return toast('Nomme un autre délégué avant de supprimer ton compte', 'error');
  }
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'Mot de passe' });
  modal({
    title: 'Supprimer mon compte',
    body: h('div.slot-form',
      h('p', 'Cette action est définitive : ton profil, tes clés et ton pseudo sont effacés tout de suite ; tes résultats du conseil de classe et tes conversations privées avec d\'autres élèves le sont dans les jours qui suivent (pour les deux). Tes anciens messages dans la classe et aux délégués resteront chiffrés et s\'afficheront comme « Ancien membre ».'),
      h('label.field', h('span', 'Confirme avec ton mot de passe'), pw)),
    actions: [
      { label: 'Annuler' },
      { label: 'Supprimer définitivement', variant: 'btn-danger', onClick: async () => {
        if (!pw.value) throw new Error('Entre ton mot de passe');
        const user = auth.currentUser;
        const key = await deriveAuthKey(saltEmail(user.email), pw.value);
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, key)).catch(() => {
          throw new Error('Mot de passe incorrect');
        });
        if (state.me.class_id) await commitLeave();
        stopDevice();   // its entry is erased below: not a remote logout
        // This device's notification token goes first (nobody could delete it once the account is gone).
        await stopPush();
        const batch = writeBatch(db);
        batch.delete(doc(db, 'theme_votes', state.me.id));
        batch.delete(doc(db, 'join_codes', state.me.id));
        batch.delete(doc(db, 'feedback_rate', state.me.id));
        batch.delete(doc(db, 'private', state.me.id));
        batch.delete(doc(db, 'private_data', state.me.id));
        (await getDocs(query(collection(db, 'devices'), where('uid', '==', state.me.id)))).docs.forEach((d) => batch.delete(d.ref));
        batch.delete(doc(db, 'usernames', state.me.username));
        batch.delete(userRef(state.me.id));
        await batch.commit();
        await deleteDoc(doc(db, 'emails', user.email)).catch(() => {});
        await deleteUser(user);
        await clearKeys();
        forgetPasskey();
        wipeLocalDrafts();
        location.reload();
      } },
    ],
  });
}

function roleBadge(m) {
  if (m.role === 'teacher') return h('span.role-badge.teacher', m.principal ? '🎓 Prof principal' : '🎓 Professeur');
  if (m.role === 'delegate') return h('span.role-badge', '★ Délégué');
  if (m.role === 'deputy') return h('span.role-badge.deputy', '☆ Suppléant');
  if (m.probation) return h('span.role-badge.probation', { title: 'Entré avec le code, pas encore validé par un délégué' }, '🕒 À valider');
  if (m.trusted) return h('span.role-badge.trusted', '✓ Confiance');
  return h('span.role-badge.student', 'Élève');
}

async function toggleTrusted(m) {
  const on = !m.trusted;
  const ok = await confirmDialog(on ? `Accorder la confiance à ${m.display_name} ?` : `Retirer la confiance à ${m.display_name} ?`,
    on ? 'Il pourra publier des cours dans la bibliothèque utilisée par l\'assistant de révision IA.'
      : 'Il ne pourra plus publier de cours (ceux déjà publiés restent).', { danger: !on });
  if (!ok) return;
  try { await updateDoc(userRef(m.id), { trusted: on }); toast(on ? `${m.display_name} peut maintenant publier des cours 📚` : 'Confiance retirée', 'success'); }
  catch (err) { toastError(err); }
}

const RANK = { teacher: 0, delegate: 1, deputy: 2, student: 3 };

function renderMembers() {
  const grid = $('#panel-members .member-grid');
  const list = active().sort((a, b) => RANK[a.role] - RANK[b.role] || sortName(a).localeCompare(sortName(b), 'fr'));
  const staffView = isDelegate() || isTeacher();
  // Teachers handle reports from the shared channel and the staff room from here.
  const teacherBox = $('#panel-members .teacher-reports');
  const changed = changedKeys();
  teacherBox.replaceChildren(...(changed.length ? [changedCard(changed)] : []), ...(isTeacher() ? [reportsCard()] : []));
  $('[data-badge="members"]').textContent = (isTeacher() ? openReportsCount() : 0) + changed.length || '';
  grid.replaceChildren(...list.map((m) => {
    const bio = state.profiles.get(m.id)?.bio;
    const rn = (staffView || m.id === state.me.id) ? realName(m.id) : '';
    return h(`div.member.card.tilt${state.online.has(m.id) ? '.online' : ''}`,
      h('button.member-avatar', { type: 'button', title: 'Voir le profil', 'aria-label': `Profil de ${m.display_name}`, onclick: () => showProfile(m) }, avatar(m, 56), h('span.orbit')),
      h('div.member-info',
        h('b', m.display_name, isBirthday(m.id) ? h('span.bday-tag', { title: 'C\'est son anniversaire !' }, ' 🎂') : null,
          m.id === state.me.id ? h('small.you', ' (toi)') : null),
        h('small', '@' + m.username, rn ? h('span.real-name', ' · ', rn) : null),
        roleBadge(m),
        statusOf(m.id) ? h('span.member-status', statusOf(m.id)) : null,
        bio ? h('p.member-bio', bio) : null),
      h('div.member-actions',
        m.id === state.me.id ? h('button.btn.btn-sm.btn-primary', { onclick: openProfileEditor }, icon('edit'), h('span', 'Mon profil')) : null,
        staffView && m.id !== state.me.id ? h('button.btn.btn-sm.btn-ghost', { onclick: () => openRealNameEditor(m), title: 'Vrai nom (conseil de classe)' }, icon('edit'), h('span', rn ? 'Vrai nom' : 'Ajouter le nom')) : null,
        h('button.btn.btn-sm.btn-ghost', { onclick: () => showFingerprint(m) }, icon('lock'), h('span', 'Empreinte'))));
  }));
  enableTilt(grid);

  const onlineMembers = list.filter((m) => state.online.has(m.id));
  $('[data-online-count]').textContent = onlineMembers.length;
  $('[data-online-stack]').replaceChildren(...onlineMembers.slice(0, 6).map((m) => avatar(m, 28)));
}

/** Members whose key is no longer the one this device knew: nothing is encrypted for them until someone checks. */
const warned = new Set();
function changedCard(list) {
  for (const m of list) {
    const id = `${m.id}|${m.public_key}`;
    if (warned.has(id)) continue;
    warned.add(id);
    // A vouch from a delegate usually arrives in the same second: only what is left after that is worth a message.
    setTimeout(() => { const now = state.members.get(m.id); if (now && keyChanged(now)) toast(`🔐 Le numéro de sécurité de ${m.display_name} a changé : vérifie-le dans « Classe → Membres ».`, 'info', 9000); }, 6000);
  }
  return h('div.admin-card.card',
    h('h3', icon('lock'), ' Numéro de sécurité changé'),
    h('p.muted', 'Cela arrive après un mot de passe oublié, mais aussi quand quelqu\'un a pris le contrôle du compte. Compare le numéro en vrai avec la personne : en attendant, les clés de la classe ne lui sont pas données.'),
    h('div.pending-list', list.map((m) => h('div.pending-item', avatar(m, 40),
      h('div.pi-info', h('b', m.display_name), roleBadge(m)),
      h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: () => showFingerprint(m) }, 'Comparer')))));
}

async function showFingerprint(m) {
  const [theirs, mine] = await Promise.all([fingerprint(m.public_key), fingerprint(state.me.public_key)]);
  modal({
    title: `Empreinte de ${m.display_name}`,
    body: h('div.fingerprint',
      h('p.muted', 'Compare ce numéro avec celui affiché sur l\'appareil de ton camarade. S\'il est identique, personne (pas même le serveur) ne peut lire vos échanges.'),
      h('div.fp-code', { style: { '--c': m.color } }, theirs),
      keyChanged(m) ? h('p.report-notice', `⚠️ Ce numéro a changé depuis la dernière fois. Ne confirme que si tu as vu ${m.display_name} en vrai (ou en appel vidéo hors de l'appli) et que vos deux écrans affichent la même chose.`) : null,
      m.id !== state.me.id ? [h('p.muted.small', 'Ton empreinte :'), h('div.fp-code.small', mine)] : null),
    actions: keyChanged(m) && m.status === 'active' ? [{ label: 'Plus tard' }, { label: 'C\'est bien le même numéro', variant: 'btn-primary', onClick: async () => {
      // Read again: the key could have changed once more since the window was opened.
      const now = state.members.get(m.id);
      if (!now || now.public_key !== m.public_key) throw new Error('Le numéro vient encore de changer : recommence.');
      await confirmKey(now);
      toast(`Numéro de ${m.display_name} vérifié ✅`, 'success');
    } }] : [],
  });
}

// ------------------------------------------------------------ delegate console
function inviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const s = [...bytes].map((b) => alphabet[b % 32]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export { inviteCode };

/** One invite code (students or teachers) with copy / (re)generate buttons. */
// The teachers' code stays out of the class document (every member can read it): delegates keep it in secrets/codes.
const secret = { cid: null, code: null };
function teacherCode() {
  if (secret.cid !== state.cls.id) {
    const cid = state.cls.id;
    const legacy = state.cls.teacher_code || null;
    Object.assign(secret, { cid, code: legacy });
    getDoc(sub(cid, 'secrets', 'codes')).then(async (s) => {
      if (s.exists() && secret.cid === cid) { secret.code = s.get('teacher_code'); renderAdmin(); }
      // Older classes still have the teachers' code on the class document, readable by every member: moved out.
      if (legacy && isDelegate()) {
        const batch = writeBatch(db);
        if (!s.exists()) batch.set(sub(cid, 'secrets', 'codes'), { teacher_code: legacy });
        batch.update(classRef(cid), { teacher_code: deleteField() });
        await batch.commit().catch(() => updateDoc(classRef(cid), { teacher_code: deleteField() }).then(() => {
          if (!s.exists() && secret.cid === cid) { secret.code = null; renderAdmin(); }   // its invite was gone: regenerate one
        }));
        delete state.cls.teacher_code;
      }
    }).catch(() => {});
  }
  return secret.code;
}

/** Replaces an invite code: the old one stops working. `extra`: other class fields written at the same time. */
async function newCode(role, extra = {}) {
  const old = role === 'teacher' ? secret.code : state.cls.invite_code;
  const code = inviteCode();
  const batch = writeBatch(db);
  batch.set(doc(db, 'invites', code), { class_id: state.cls.id, role });
  if (role === 'teacher') {
    batch.set(sub(state.cls.id, 'secrets', 'codes'), { teacher_code: code });
    if (state.cls.teacher_code) batch.update(classRef(state.cls.id), { teacher_code: deleteField() });
  } else {
    batch.update(classRef(state.cls.id), { invite_code: code, ...extra });
  }
  await batch.commit();
  if (role === 'teacher') { secret.code = code; delete state.cls.teacher_code; } else state.cls.invite_code = code;
  // Tidying only: the rules accept nothing but the current code.
  if (old) await deleteDoc(doc(db, 'invites', old)).catch(() => {});
  return code;
}

function codeBlock(title, field, role, hint) {
  const current = role === 'teacher' ? teacherCode() : state.cls[field];
  const codeEl = h(`div.invite-code${role === 'teacher' ? '.teacher' : ''}`, current || '— — — —');
  const regenerate = async () => {
    if (current && !(await confirmDialog('Nouveau code ?', 'L\'ancien code, l\'ancien lien et l\'ancien QR code ne fonctionneront plus.', { danger: false }))) return;
    try {
      codeEl.textContent = await newCode(role);
      renderAdmin();
    } catch (err) { toastError(err); }
  };
  return h('div.invite-block',
    h('b', title), h('small.muted', hint), codeEl,
    h('div.btn-row',
      current ? h('button.btn.btn-primary.btn-sm', { onclick: () => showInvite(current, state.cls.name, role) }, icon('send'), h('span', 'Lien & QR code')) : null,
      current ? h('button.btn.btn-ghost.btn-sm', { onclick: () => shareInvite(current, state.cls.name, role) }, navigator.share ? 'Partager' : 'Copier le lien') : null,
      current ? h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
        try { await navigator.clipboard.writeText(current); toast('Code copié 📋', 'success'); }
        catch { toast('Copie impossible, sélectionne le code', 'error'); }
      } }, 'Copier le code') : null,
      h(`button.btn.btn-sm.${current ? 'btn-ghost' : 'btn-primary'}`, { onclick: regenerate }, h('span', current ? 'Régénérer' : 'Créer le code'))));
}

/** « Entrée automatique » on / off (off = every request waits for a delegate). */
function admitSwitch() {
  const paused = admitPaused();
  const until = paused && state.cls.auto_admit_after < Date.now() + 60 * 864e5
    ? ` jusqu'au ${new Date(state.cls.auto_admit_after).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : '';
  return h('div.btn-row',
    h('p.muted.small', paused ? `✋ Entrée automatique en pause${until} : tu acceptes toi-même chaque élève.` : '⚡ Entrée automatique des élèves : activée.'),
    h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: async (e) => {
      const btn = e.currentTarget;
      busy(btn, true);
      try {
        await updateDoc(classRef(state.cls.id), { auto_admit_after: paused ? null : Timestamp.fromMillis(Date.now() + 365 * 864e5) });
        toast(paused ? 'Les élèves entrent de nouveau directement avec le code ⚡' : 'Tu acceptes maintenant chaque élève toi-même ✋', 'success');
      } catch (err) { toastError(err); } finally { busy(btn, false); }
    } }, h('span', paused ? 'Réactiver' : 'Mettre en pause')));
}

function renderAdmin() {
  const root = $('#panel-admin .admin-grid');
  const pend = pending();
  const toHandle = pend.length + openReportsCount();
  $('[data-badge="admin"]').textContent = isDelegate() && toHandle ? toHandle : '';
  if (!isDelegate() || !state.cls) { root.replaceChildren(); return; }

  const invite = h('div.admin-card.card.tilt.span-2',
    h('h3', icon('rocket'), ' Invitations'),
    h('p.muted', 'Dis le code en vrai ou montre le QR code : pas besoin d\'une autre appli. L\'élève entre dès qu\'un délégué a l\'appli ouverte, et tu le valides quand il t\'a dit que c\'est bien lui. Avant, il peut discuter dans la classe, mais pas lire les anciens messages, voter, publier ni écrire en privé. Les professeurs attendent toujours ton accord : vérifie leur identité en vrai.'),
    admitSwitch(),
    h('div.invite-grid',
      codeBlock('Code élèves', 'invite_code', 'student', 'À partager avec tes camarades.'),
      codeBlock('Code professeurs', 'teacher_code', 'teacher', 'À donner uniquement aux professeurs : ils accéderont à la salle des profs et au canal Profs & élèves.')));

  const pendingCard = h('div.admin-card.card.tilt.span-2',
    h('h3', icon('users'), ' Demandes en attente ', pend.length ? h('b.count', pend.length) : null),
    pend.length ? h('div.pending-list', pend.map((m) => h('div.pending-item',
      avatar(m, 40),
      h('div.pi-info', h('b', m.display_name), h('small', '@' + m.username), m.role === 'teacher' ? roleBadge(m) : null),
      h('button.btn.btn-sm.btn-ghost', { onclick: () => showFingerprint(m), title: 'Empreinte de sécurité', 'aria-label': 'Empreinte de sécurité' }, icon('lock')),
      h('button.btn.btn-sm.btn-ghost', { onclick: () => removeMember(m, false) }, 'Refuser'),
      h('button.btn.btn-sm.btn-primary', { onclick: (e) => approve(m, e.currentTarget) }, h('span', 'Accepter')))))
      : h('p.muted', 'Aucune demande. Partage le code d\'invitation !'));
  const prob = active().filter((m) => m.probation);
  const probationCard = prob.length ? h('div.admin-card.card.tilt.span-2',
    h('h3', '🕒 Nouveaux à valider ', h('b.count', prob.length)),
    h('p.muted', 'Ils discutent déjà avec la classe, mais ne peuvent ni lire les anciens messages, ni voter, ni publier, ni écrire en privé. Valide-les quand ils t\'ont dit en vrai que c\'est bien eux.'),
    h('div.pending-list', prob.map((m) => newcomerRow(m)))) : null;

  const others = active().filter((m) => m.id !== state.me.id);
  const all = active();
  const count = (role) => all.filter((m) => m.role === role).length;
  const principals = all.filter((m) => m.role === 'teacher' && m.principal).length;
  const crew = h('div.admin-card.card.span-2',
    h('h3', icon('star'), ' Rôles et membres'),
    h('div.role-summary',
      h('span', h('b', `${count('delegate')}/${MAX_DELEGATES}`), ' délégués'),
      h('span', h('b', count('deputy')), ' suppléant(s)'),
      h('span', h('b', count('teacher')), ' professeur(s)'),
      h('span', h('b', principals), ' prof(s) principal(aux)')),
    principals ? null : h('p.report-notice', '⚠️ Aucun prof principal : désigne-en un pour qu\'il reçoive tous les signalements de harcèlement.'),
    others.length ? h('div.crew-list', others.map((m) => h('div.crew-item',
      avatar(m, 34),
      h('div.pi-info', h('b', m.display_name), roleBadge(m)),
      m.probation ? h('small.muted', 'À valider d\'abord') : m.role === 'teacher'
        ? [
            h(`button.btn.btn-sm.${m.principal ? 'btn-ghost' : 'btn-primary'}`, { onclick: () => togglePrincipal(m) },
              h('span', m.principal ? 'Retirer prof principal' : 'Nommer prof principal')),
            h('button.btn.btn-sm.btn-ghost', { onclick: () => backToStudent(m), title: 'Si ce compte a été nommé professeur par erreur' }, 'Repasser élève'),
          ]
        : [
            roleSelect(m, count('delegate')),
            m.role === 'student'
              ? h('button.btn.btn-sm.btn-ghost', { onclick: () => toggleTrusted(m), title: 'Les membres de confiance peuvent publier des cours pour l\'IA' },
                m.trusted ? 'Retirer confiance' : 'Confiance')
              : null,
          ],
      m.role !== 'teacher' ? muteButton(m) : null,
      actingButton(m),
      h('button.btn.btn-sm.btn-danger', { onclick: () => removeMember(m, true) }, 'Exclure'))))
      : h('p.muted', 'Personne d\'autre pour l\'instant.'));

  const nameInput = h('input', { value: state.cls.name_raw ?? state.cls.name, maxLength: 60, minLength: 2, required: true, 'aria-label': 'Nom de la classe' });
  const settings = h('form.admin-card.card.tilt', { onsubmit: async (e) => {
    e.preventDefault();
    try { await mustPass(nameInput.value.trim()); await updateDoc(classRef(state.cls.id), { name: nameInput.value.trim() }); toast('Nom mis à jour', 'success'); }
    catch (err) { toastError(err); }
  } },
  h('h3', icon('edit'), ' Classe'),
  h('label.field', h('span', 'Nom de la classe'), nameInput),
  h('button.btn.btn-ghost.btn-sm', { type: 'submit' }, 'Enregistrer'));

  const security = h('div.admin-card.card.tilt',
    h('h3', icon('lock'), ' Chiffrement'),
    h('p.muted', `Clé de classe n°${state.cls.key_epoch}. Renouvelle-la si tu penses qu'un appareil a été compromis : les anciens membres ne pourront plus lire les nouveaux messages.`),
    h('button.btn.btn-ghost.btn-sm', { onclick: async (e) => {
      if (!(await confirmDialog('Renouveler la clé ?', 'Une nouvelle clé sera générée et transmise à tous les membres actifs.', { danger: false }))) return;
      busy(e.currentTarget, true);
      try { const left = await rotateKey(); toast(`Nouvelle clé distribuée 🔐${leftOut(left)}`, 'success', left.length ? 9000 : undefined); } catch (err) { toastError(err); }
      finally { busy(e.currentTarget, false); }
    } }, 'Renouveler la clé'));

  root.replaceChildren(invite, ...(probationCard ? [probationCard] : []), pendingCard, reportsCard(), crew, ...adminCards(), settings, security);
  enableTilt(root);
}

/** Members whose own key changed and wasn't checked: they get the class key once it is. */
const leftOut = (list) => (list.length ? ` (sauf ${list.map((m) => m.display_name).join(', ')} : numéro de sécurité à vérifier dans « Classe → Membres »)` : '');

export async function approve(m, btn) {
  // Someone this device already knew comes back with another key: a forgotten password… or a stolen mailbox.
  if (keyChanged(m) || ['delegate', 'deputy'].includes(m.role)) {
    const number = await fingerprint(m.public_key);
    if (!(await confirmDialog(`${m.display_name} a de nouvelles clés`,
      `Son mot de passe a été réinitialisé. Vérifie en vrai que c'est bien ${m.display_name} : son écran « En attente de validation » doit afficher ce numéro : ${number}`, { label: 'C\'est bien lui ou elle' }))) return;
  }
  busy(btn, true);
  try {
    // Keys handed out for an older key of that account would block the new ones.
    const old = await getDocs(query(sub(state.cls.id, 'shares'), where('user_id', '==', m.id)));
    await Promise.all(old.docs.map((d) => deleteDoc(d.ref)));
    const batch = writeBatch(db);
    // The invite code they joined with is dropped at the same time (a teacher's code must not stay readable).
    batch.update(userRef(m.id), { status: 'active', invite_code: deleteField(), probation: deleteField() });
    const shares = await sharesFor(m.id, m.public_key);
    shares.slice(0, SHARES_PER_BATCH).forEach((s) => batch.set(shareRefFor(s.epoch, m.id), s));
    // Tells the other devices that this key was approved (otherwise they would refuse a key that changed).
    const vouch = await vouchDoc(m).catch(() => null);
    if (vouch) batch.set(vouchRef(m.id), vouch);
    await batch.commit();
    trustKey(m);
    await writeShares(shares.slice(SHARES_PER_BATCH));   // older keys, when the class changed keys many times
    toast(`${m.display_name} a rejoint la classe 🎉`, 'success');
  } catch (err) { toastError(err); busy(btn, false); }
}

export async function removeMember(m, wasActive) {
  const ok = wasActive
    ? await confirmDialog(`Exclure ${m.display_name} ?`, 'Il perdra immédiatement l\'accès. La clé de chiffrement sera renouvelée pour qu\'il ne puisse plus lire les nouveaux messages.', { label: 'Exclure' })
    : await confirmDialog('Refuser la demande ?', `${m.display_name} ne rejoindra pas la classe.`);
  if (!ok) return;
  try {
    const batch = writeBatch(db);
    if (wasActive) {
      const theirs = await getDocs(query(sub(state.cls.id, 'shares'), where('user_id', '==', m.id)));
      theirs.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(vouchRef(m.id));
      eraseProfileOps(batch, state.cls.id, m.id);
    }
    batch.update(userRef(m.id), { class_id: null, status: 'none', role: 'student', trusted: false, principal: false, muted_until: null, acting_until: null, probation: deleteField() });
    await batch.commit();
    if (wasActive) {
      log('kick', m.id);
      const closed = await closeDoor(m).then(() => true, (err) => { console.warn('Nouveau code', err); return false; });
      const left = await rotateKey();
      toast(closed ? `${m.display_name} a été exclu·e 🔐 Le code d'invitation a changé et, pendant au moins 7 jours, tu acceptes toi-même chaque arrivée.${leftOut(left)}`
        : `${m.display_name} a été exclu·e, mais le code d'invitation n'a pas pu être changé : touche « Régénérer » dans Invitations.${leftOut(left)}`, closed ? 'success' : 'error', 10000);
    }
  } catch (err) { toastError(err); }
}

/**
 * After an exclusion: new invite code (every member knew the old one) and no automatic admission for a week, so that the
 * same person can't come straight back with another pseudo. The teachers' code changes too if they could know it.
 */
async function closeDoor(m) {
  await newCode('student', { auto_admit_after: Timestamp.fromMillis(Math.max(state.cls.auto_admit_after || 0, Date.now() + PAUSE_DAYS * 864e5)) });
  if (['teacher', 'delegate', 'deputy'].includes(m.role)) {
    const known = (await getDoc(sub(state.cls.id, 'secrets', 'codes'))).data()?.teacher_code;
    if (known) { secret.cid = state.cls.id; secret.code = known; await newCode('teacher'); }
  }
}
const PAUSE_DAYS = 7;
const admitPaused = () => (state.cls?.auto_admit_after || 0) > Date.now();

const ROLE_INFO = {
  student: ['Élève', 'redeviendra simple élève.'],
  deputy: ['Suppléant', 'pourra modérer les canaux élèves (épingler, supprimer) et publier des cours pour l\'IA, pour remplacer un délégué absent.'],
  delegate: ['Délégué', 'aura tous les pouvoirs : membres, rôles, emploi du temps, votes et signalements.'],
  teacher: ['Professeur', 'deviendra professeur : il accédera à la salle des profs, au canal Profs & élèves et à TOUS les résultats du conseil de classe (et au vrai nom de chacun). Il ne verra plus le canal des élèves. À réserver aux vrais professeurs !'],
};

/** Student role picker: élève / suppléant / délégué (2 delegates max, like a French class council). */
function roleSelect(m, delegates) {
  const full = delegates >= MAX_DELEGATES && m.role !== 'delegate';
  const select = h('select.role-select', { 'aria-label': `Rôle de ${m.display_name}` },
    Object.entries(ROLE_INFO).map(([value, [label]]) => h('option', {
      value, selected: m.role === value, disabled: value === 'delegate' && full,
    }, value === 'delegate' && full ? `${label} (2 max)` : label)));
  select.addEventListener('change', async () => {
    const role = select.value;
    const [label, effect] = ROLE_INFO[role];
    const ok = await confirmDialog(`${m.display_name} : ${label} ?`, `${m.display_name} ${effect}`, { danger: role === 'student' || role === 'teacher', label: 'Confirmer' });
    if (!ok) { select.value = m.role; return; }
    try {
      // Becoming a teacher drops the student-only "trusted" flag (required by the security rules).
      await updateDoc(userRef(m.id), role === 'teacher' ? { role, trusted: false, principal: false } : { role });
      log('role', m.id, role);
      toast(`${m.display_name} est maintenant ${label.toLowerCase()}`, 'success');
    } catch (err) { select.value = m.role; toastError(err); }
  });
  return select;
}

/** Undo a mistaken "Professeur": back to a plain student account. */
async function backToStudent(m) {
  const ok = await confirmDialog(`Repasser ${m.display_name} en élève ?`,
    `${m.display_name} perdra l'accès à la salle des profs et aux résultats des autres élèves, et retrouvera le canal de la classe.`, { label: 'Repasser élève' });
  if (!ok) return;
  try { await updateDoc(userRef(m.id), { role: 'student', principal: false, trusted: false }); toast(`${m.display_name} est de nouveau élève`, 'success'); }
  catch (err) { toastError(err); }
}

async function togglePrincipal(m) {
  const on = !m.principal;
  const ok = await confirmDialog(on ? `Nommer ${m.display_name} prof principal ?` : 'Retirer le rôle de prof principal ?',
    on ? `${m.display_name} recevra TOUS les signalements de harcèlement de la classe, y compris ceux du canal des élèves (uniquement les messages signalés et leur contexte).`
      : `${m.display_name} ne recevra plus les signalements du canal des élèves.`, { danger: !on });
  if (!ok) return;
  try { await updateDoc(userRef(m.id), { principal: on }); toast(on ? 'Prof principal nommé 🎓' : 'Rôle retiré', 'success'); }
  catch (err) { toastError(err); }
}

/**
 * A student who joined with the class code is let in right away by the first delegate's app that sees the request:
 * the class key is renewed first, and the newcomer only gets the new one, so the messages sent before stay unreadable
 * for them until a delegate validates them (validate). Teachers, and members coming back with a new key (password
 * reset), still wait for a delegate's decision; so does everybody while automatic admission is paused.
 * One run at a time, and one new key for all the people waiting (a whole class scanning the QR code together).
 */
const admitting = new Set();
const tries = new Map();
let admitQueue = Promise.resolve();
const queueAdmit = () => { admitQueue = admitQueue.then(autoAdmit).catch((err) => console.warn('Admission automatique', err)); };
export async function autoAdmit() {
  const cid = state.cls?.id;
  const ready = () => isDelegate() && state.cls?.id === cid && !admitPaused() && state.classKeys.has(state.cls.key_epoch);
  const waiting = () => pending().filter((m) => m.role === 'student' && !pinned(m.id) && !admitting.has(m.id));
  if (!ready() || !waiting().length) return;
  await loadPins(cid);
  // two delegates online: the one whose turn comes first does it, the other sees the member already active
  await new Promise((r) => setTimeout(r, 500 + Math.random() * 2500));
  if (!ready()) return;
  const batchOf = waiting().slice(0, 40);
  batchOf.forEach((m) => admitting.add(m.id));
  const again = (m) => {
    const n = (tries.get(m.id) || 0) + 1;
    tries.set(m.id, n);
    if (n < 3) setTimeout(() => { admitting.delete(m.id); queueAdmit(); }, 4000);
  };
  const newcomers = [];
  for (const m of batchOf) {
    try {
      const fresh = plainDoc(await getDoc(userRef(m.id)));
      if (fresh?.status !== 'pending' || fresh.class_id !== cid || fresh.role !== 'student') { admitting.delete(m.id); continue; }
      // Counters in this class: not a newcomer, but someone back with a new key (the rules refuse them here too).
      if ((await getDoc(sub(cid, 'stats', m.id))).exists()) continue;
      newcomers.push(fresh);
    } catch (err) { console.warn('Admission automatique', err); again(m); }
  }
  if (!newcomers.length) return;
  try { await rotateKey(); } catch (err) { console.warn('Admission automatique', err); newcomers.forEach(again); return; }
  const epoch = state.cls.key_epoch;
  for (const fresh of newcomers) {
    const m = fresh;
    try {
      const share = (await sharesFor(m.id, fresh.public_key)).find((s) => s.epoch === epoch);
      const batch = writeBatch(db);
      batch.update(userRef(m.id), { status: 'active', invite_code: deleteField(), probation: true });
      if (share) batch.set(shareRefFor(epoch, m.id), share);
      await batch.commit();
      trustKey(fresh);
      log('admit', m.id);
      admitting.delete(m.id);   // someone who leaves and asks again later is handled again
    } catch (err) { console.warn('Admission automatique', err); again(m); }   // 3 tries at most: each one renews the key
  }
}
const plainDoc = (snap) => (snap.exists() ? { id: snap.id, ...snap.data() } : null);

/** Validation of a member admitted with the code: the keys of the older messages, then the "probation" mark goes. */
export async function validate(m, btn) {
  busy(btn, true);
  try {
    // The mark goes first: the rules refuse the older keys as long as it is there. If this is cut half-way, the next
    // check of the missing keys finishes the job (keyring.js, shareNeeded).
    rekeyed.add(m.id);
    try { localStorage.removeItem(`cc-shares-checked-${state.cls.id}`); } catch { /* ignore */ }
    await updateDoc(userRef(m.id), { probation: deleteField() });
    const have = new Set((await getDocs(query(sub(state.cls.id, 'shares'), where('user_id', '==', m.id)))).docs.map((d) => d.data().epoch));
    const shares = (await sharesFor(m.id, m.public_key)).filter((s) => !have.has(s.epoch));
    await writeShares(shares);
    toast(`${m.display_name} est validé·e ✅`, 'success');
    return true;
  } catch (err) { toastError(err); busy(btn, false); return false; }
}

/** Everybody is told when someone arrives (also the ones who were away: shown at their next visit). */
function announceArrivals() {
  if (!state.cls || !state.me || state.me.status !== 'active') return;
  if (!state.members.has(state.me.id)) return;   // the list hasn't arrived yet: an empty one would make everybody « new »
  const key = `cc-arrivals2-${state.cls.id}`;
  let seen;
  try { seen = JSON.parse(localStorage.getItem(key) || 'null'); } catch { seen = null; }
  const now = active().map((m) => m.id);
  if (!seen) { try { localStorage.setItem(key, JSON.stringify(now)); } catch { /* ignore */ } return; }   // first visit: no flood
  const fresh = active().filter((m) => !seen.includes(m.id) && m.id !== state.me.id);
  if (fresh.length) emit('mascot:welcome', { name: fresh[0].display_name });
  for (const m of fresh) {
    toast(m.probation ? `👋 ${m.display_name} vient de rejoindre la classe (pas encore validé·e par un délégué)` : `👋 ${m.display_name} a rejoint la classe`, 'info', 9000);
  }
  if (fresh.length || now.length !== seen.length) { try { localStorage.setItem(key, JSON.stringify(now)); } catch { /* ignore */ } }
}

const newcomerRow = (m, done) => {
  const row = h('div.pending-item', avatar(m, 40),
    h('div.pi-info', h('b', m.display_name), h('small', '@' + m.username)),
    h('button.btn.btn-sm.btn-ghost', { type: 'button', onclick: () => { done?.(); removeMember(m, true); } }, 'Exclure'),
    h('button.btn.btn-sm.btn-primary', { type: 'button', onclick: async (e) => { if (await validate(m, e.currentTarget)) done?.(row); } }, h('span', 'Valider')));
  return row;
};

/** Delegates: « is it really them? », once per newcomer, as soon as the screen is free. The list stays in Classe → Délégué. */
let asking = false;
async function askWho() {
  if (asking || !isDelegate() || !state.cls) return;
  const cid = state.cls.id;
  const key = `cc-who-${cid}`;
  let asked = [];
  try { asked = JSON.parse(localStorage.getItem(key)) || []; } catch { /* ignore */ }
  const fresh = () => active().filter((m) => m.probation && !asked.includes(m.id));
  if (!fresh().length) return;
  asking = true;
  try { await popupTurn(4); } finally { asking = false; }
  const list = state.cls?.id === cid && isDelegate() ? fresh() : [];
  if (!list.length) return;
  try { localStorage.setItem(key, JSON.stringify(active().filter((m) => m.probation).map((m) => m.id))); } catch { /* ignore */ }
  let left = list.length;
  const many = list.length > 1;
  const m = modal({
    title: many ? `👋 ${list.length} nouveaux dans la classe` : `👋 ${list[0].display_name} vient d'entrer`,
    body: h('div.form-stack',
      h('p', many ? 'Est-ce que ce sont bien eux ? Demande-leur en vrai, puis valide.' : 'Est-ce que c\'est bien cette personne ? Demande-lui en vrai, puis valide.'),
      h('div.pending-list', list.map((x) => newcomerRow(x, (row) => { if (!row) return m.close(); row.replaceWith(h('div.pending-item', h('b', `✅ ${x.display_name}`))); if (!--left) m.close(); }))),
      h('p.hint', 'En attendant, pas d\'anciens messages, de votes ni de messages privés. Tu peux le faire plus tard dans Classe → Délégué.')),
    actions: [{ label: 'Plus tard' }],
  });
}

/** Newcomers: what they can do already, and who to talk to, above the chat until they are validated. */
function trialBanner() {
  const tabs = $('#panel-chat .channel-tabs');
  if (!tabs) return;
  const old = $('.trial-banner');
  if (!onTrial()) { old?.remove(); return; }
  const names = active().filter((m) => m.role === 'delegate').map((m) => m.display_name);
  const next = h('div.trial-banner', { role: 'status' }, h('span', '👋'),
    h('span', h('b', `Dis en vrai à ${names.length ? names.join(' ou ') : 'un délégué'} que c'est bien toi.`),
      ' Tu peux déjà discuter ici. Après validation : anciens messages, votes et messages privés.'));
  if (old) old.replaceWith(next); else tabs.after(next);
}
