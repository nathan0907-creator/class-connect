// 📞 Appels audio / vidéo entre élèves, à deux ou en groupe (8 au plus), en WebRTC « maillé » : chaque participant est
// relié directement à chacun des autres. Firestore ne porte que la mise en relation : la « salle » (qui est invité, qui
// sonne, qui est dans l'appel) et, pour chaque paire de participants, l'offre, la réponse et les candidats réseau,
// chiffrés avec la clé de cette paire (celle des messages privés). Le son et l'image vont d'un navigateur à l'autre,
// chiffrés par WebRTC lui-même (DTLS-SRTP). Serveurs STUN gratuits seulement : pas de relais, un réseau très verrouillé
// peut donc bloquer un appel.
// 🤖 Les images reçues sont vérifiées sur l'appareil (même modèle que pour les photos) : contenu explicite masqué.
import { doc, setDoc, updateDoc, onSnapshot, query, where, serverTimestamp, arrayUnion, arrayRemove } from 'firebase/firestore';
import { sub, plain } from './fb.js';
import { state, memberName, onTrial, NOT_YET } from './state.js';
import { encryptJSON, decryptJSON } from './crypto.js';
import { h, icon, avatar, toast, toastError, modal } from './ui.js';
import { notify } from './notify.js';
import { explicitFrame, moderationStatus } from './modbot.js';
import { pairId, pairKeyFor, logCall, blockedWith, classmateList, isOnline, notYet } from './pm.js';

const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const RING_MS = 40000;
export const MAX_IN_CALL = 8;
let s = null;                     // the call I'm in
let unsubIncoming = null;
const handled = new Set();        // invitations already shown (room id + time it rang)
const showing = new Set();        // rooms whose incoming screen is open

export const inCall = () => !!s;
/** « Ne pas déranger »: incoming calls are declined at once (kept on this device). */
export const dnd = () => { try { return localStorage.getItem('cc-dnd') === '1'; } catch { return false; } };
export const setDnd = (on) => { try { localStorage.setItem('cc-dnd', on ? '1' : '0'); } catch { /* ignore */ } };
const supported = () => !!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);
const me = () => state.me.id;
const roomRef = (rid) => sub(state.cls.id, 'rooms', rid);
const linkCol = (rid) => sub(state.cls.id, 'rooms', rid, 'links');
const iceCol = (rid, lid) => sub(state.cls.id, 'rooms', rid, 'links', lid, 'ice');
const aad = (p, kind, from) => `room|${state.cls.id}|${p.rid}|${p.lid}|${kind}|${from}`;
const seal = async (p, obj, kind) => { const e = await encryptJSON(p.key, obj, aad(p, kind, me())); return { iv: e.iv, ciphertext: e.ciphertext }; };
const unseal = (p, blob, kind) => decryptJSON(p.key, blob.iv, blob.ciphertext, aad(p, kind, p.uid));
const fresh = (room) => Date.now() - (room.rang_at || Date.now()) < RING_MS;
const names = (ids) => {
  const list = ids.map(memberName);
  return list.length <= 2 ? list.join(' et ') : `${list.slice(0, 2).join(', ')} et ${list.length - 2} autre${list.length > 3 ? 's' : ''}`;
};

// ------------------------------------------------------------ sounds (synthesised, no audio file)
let actx = null;
function audioCtx() {
  actx ||= new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state !== 'running') actx.resume().catch(() => {});
  return actx;
}
// Browsers only let a page make sound after a tap: the sound is unlocked at each tap, so that the ringtone of a call
// received later (without touching the screen) can be heard.
function unlockAudio() {
  try {
    if (actx?.state === 'running') return;
    const c = audioCtx();
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination);
    src.start(0);
  } catch { /* no audio */ }
}
function tone(freq, start, dur, vol, type = 'sine') {
  const c = audioCtx();
  const t = c.currentTime + start;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
  g.gain.setValueAtTime(vol, t + Math.max(0.04, dur - 0.08));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}
let ringTimer = null;
let ringKind = null;
function ring(kind) {
  if (ringKind === kind) return;
  stopRing();
  ringKind = kind;
  const once = kind === 'in'
    // A little melody, repeated, and the phone vibrates.
    ? () => { [[784, 0], [988, 0.18], [1175, 0.36], [988, 0.7], [1175, 0.88], [1568, 1.06]].forEach(([f, t]) => tone(f, t, 0.24, 0.22, 'triangle')); if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.([300, 200, 300]); }
    // « Tuuut… tuuut… » like a phone line, while the others' phones ring.
    : () => { tone(440, 0, 1.2, 0.16); tone(440 * 1.5, 0, 1.2, 0.03); };
  try { once(); } catch { /* no audio */ }
  ringTimer = setInterval(() => { try { once(); } catch { /* no audio */ } }, kind === 'in' ? 2400 : 3500);
}
function stopRing() { clearInterval(ringTimer); ringTimer = null; ringKind = null; if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(0); }
function chime(kind) {
  try {
    if (kind === 'join') { tone(660, 0, 0.14, 0.12); tone(990, 0.12, 0.2, 0.12); }
    else { tone(880, 0, 0.14, 0.1); tone(550, 0.12, 0.22, 0.1); }
  } catch { /* no audio */ }
}

// ------------------------------------------------------------ devices & quality
// The micro, camera and speaker chosen are remembered on this device.
const PREF = 'cc-call-devices';
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREF, JSON.stringify({ ...prefs(), ...p })); } catch { /* ignore */ } };
const audioConstraints = (id) => ({
  echoCancellation: true, noiseSuppression: prefs().ns !== false, autoGainControl: true, channelCount: 1,
  ...(id ? { deviceId: { exact: id } } : {}),
});
const videoConstraints = ({ id, facing } = {}) => ({
  width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 },
  ...(id ? { deviceId: { exact: id } } : { facingMode: facing || 'user' }),
});
async function media(video) {
  const p = prefs();
  const tries = [[p.mic, video ? p.cam || '' : null]];
  if (p.mic || (video && p.cam)) tries.push([null, video ? '' : null]);   // a device that was unplugged
  if (video) tries.push([null, null]);                                      // no camera: audio only
  let last = null;
  for (const [mic, cam] of tries) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(mic), video: cam === null ? false : videoConstraints({ id: cam }) });
      stream.getAudioTracks().forEach((t) => { t.contentHint = 'speech'; });
      return stream;
    } catch (err) {
      last = err;
      if (err.name === 'NotAllowedError') break;
    }
  }
  throw new Error(last?.name === 'NotAllowedError'
    ? `Autorise l'accès au ${video ? 'micro et à la caméra' : 'micro'} dans ton navigateur pour appeler`
    : 'Micro introuvable sur cet appareil');
}
/** Clearer voice: Opus with error correction (a lost packet is rebuilt) and a good bit rate. */
function tuneSdp(sdp) {
  const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
  if (!pt) return sdp;
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (_, params) => {
    const map = new Map(params.split(';').map((kv) => kv.trim().split('=')).filter(([k]) => k));
    map.set('useinbandfec', '1');
    map.set('maxaveragebitrate', '48000');
    map.set('stereo', '0');
    return `a=fmtp:${pt} ${[...map].map(([k, v]) => `${k}=${v}`).join(';')}`;
  });
}
const senderOf = (pc, kind) => pc?.getTransceivers().find((t) => t.receiver.track?.kind === kind)?.sender;
/** Bit rate of what I send to each one: the more people in the call, the less for each (my upload is shared). */
async function tuneSenders(p) {
  if (!s || !p.pc) return;
  const n = Math.max(1, s.peers.size);
  for (const kind of ['audio', 'video']) {
    const sender = senderOf(p.pc, kind);
    if (!sender?.track) continue;
    try {
      const prm = sender.getParameters();
      if (!prm.encodings?.length) continue;
      if (kind === 'video') {
        prm.encodings[0].maxBitrate = s.screen ? 1_500_000 : Math.max(300_000, Math.round(2_000_000 / n));
        prm.encodings[0].maxFramerate = s.screen ? 15 : 30;
        prm.degradationPreference = s.screen ? 'maintain-resolution' : 'balanced';
      } else {
        prm.encodings[0].maxBitrate = 64_000;
        prm.encodings[0].priority = 'high';
        prm.encodings[0].networkPriority = 'high';
      }
      await sender.setParameters(prm);
    } catch { /* not supported by this browser */ }
  }
}

// ------------------------------------------------------------ incoming calls (listened to as long as you're signed in)
export function startCalls() {
  unsubIncoming?.(); unsubIncoming = null;   // (re)started when rights change: an ongoing call keeps going
  if (!supported() || !state.me || state.me.role === 'teacher' || onTrial()) return;
  for (const ev of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(ev, unlockAudio, { capture: true, passive: true });
  const q = query(sub(state.cls.id, 'rooms'), where('ringing', 'array-contains', me()));
  unsubIncoming = onSnapshot(q, (snap) => {
    for (const ch of snap.docChanges()) if (ch.type !== 'removed') onInvite(plain(ch.doc));
  }, () => {});
  window.addEventListener('pagehide', onLeave);
}
export function stopCalls() {
  unsubIncoming?.(); unsubIncoming = null;
  window.removeEventListener('pagehide', onLeave);
  if (s) hangup();
}
function onLeave() { if (s) hangup(); }

/** My answer to an invitation without joining: « declined » (shown to the others) or just no longer ringing. */
function respond(room, declined) {
  updateDoc(roomRef(room.id), {
    ringing: arrayRemove(me()), ...(declined ? { declined: arrayUnion(me()) } : {}), updated_at: serverTimestamp(),
  }).catch(() => {});
}

function onInvite(room) {
  const key = `${room.id}|${room.rang_at}`;
  if (handled.has(key) || showing.has(room.id) || room.state !== 'open' || !room.ringing?.includes(me()) || s?.rid === room.id) return;
  handled.add(key);
  const others = (room.in || []).filter((u) => u !== me());
  if (!fresh(room) || !others.length) return respond(room, false);                 // too old, or nobody left
  if ((room.invited || []).some((u) => u !== me() && blockedWith(u))) return respond(room, true);
  const who = names(others);
  if (s) {
    respond(room, true);
    return toast(`📞 ${who} t'a appelé pendant ton appel`, 'info', 6000);
  }
  if (dnd()) {
    respond(room, true);
    return toast(`📵 Appel de ${who} refusé (Ne pas déranger)`, 'info', 6000);
  }
  incoming(room, RING_MS - (Date.now() - (room.rang_at || Date.now())));
}

function incoming(room, msLeft) {
  const others = room.in.filter((u) => u !== me());
  const group = room.invited.length > 2;
  const rest = room.invited.filter((u) => u !== me() && !others.includes(u));   // also invited, not there yet
  const first = state.members.get(others[0]);
  const title = group ? 'Appel de groupe' : memberName(others[0]);
  const card = h('div.call-screen.incoming', { role: 'alertdialog', 'aria-label': group ? `Appel de groupe avec ${names(others)}` : `Appel de ${title}` },
    h('div.call-glow'),
    h('div.call-peer',
      group
        ? h('div.call-stack', [...others, ...rest].slice(0, 5).map((u) => avatar(state.members.get(u) || { id: u, display_name: memberName(u) }, 84)))
        : h('div.call-rings', avatar(first || { id: others[0], display_name: title }, 132), h('i'), h('i'), h('i')),
      h('h3', title),
      h('p.call-status', group
        ? `${room.video ? '🎥' : '📞'} ${names(others)} ${others.length > 1 ? 't\'invitent' : 't\'invite'}${rest.length ? ` avec ${names(rest)}` : ''}`
        : room.video ? '🎥 Appel vidéo entrant…' : '📞 Appel audio entrant…')),
    h('div.call-controls',
      h('button.call-btn.decline', { type: 'button', onclick: () => answer(false) }, icon('phone-off'), h('span', 'Refuser')),
      room.video ? h('button.call-btn.accept.alt', { type: 'button', onclick: () => answer(true, false) }, icon('phone'), h('span', 'Sans caméra')) : null,
      h('button.call-btn.accept', { type: 'button', onclick: () => answer(true, room.video) }, icon(room.video ? 'video' : 'phone'), h('span', group ? 'Rejoindre' : 'Accepter'))));
  document.body.append(card);
  showing.add(room.id);
  requestAnimationFrame(() => card.classList.add('in'));
  ring('in');
  notify(group ? `📞 Appel de groupe : ${names(others)}` : `📞 ${title} t'appelle`, 'Ouvre Class Connect pour répondre', `cc-call-${room.id}`);
  const timeout = setTimeout(() => { done(); respond(room, false); toast(`📞 Appel manqué : ${names(others)}`, 'info', 8000); }, Math.max(1000, msLeft));
  let latest = room;
  const unsub = onSnapshot(roomRef(room.id), (d) => {
    const r = d.exists() ? plain(d) : null;
    if (!r || r.state !== 'open' || !r.ringing?.includes(me()) || !r.in?.some((u) => u !== me())) {
      done();
      if (!r?.in?.includes(me())) toast(`📞 Appel manqué : ${names(others)}`, 'info', 8000);
    } else latest = r;
  }, () => done());
  let over = false;
  function done() {
    if (over) return;
    over = true;
    showing.delete(room.id);
    clearTimeout(timeout);
    unsub();
    stopRing();
    card.remove();
  }
  function answer(yes, video) {
    done();
    if (!yes) return respond(latest, true);
    join(latest, video);
  }
  card.querySelector('.call-btn.accept')?.focus();
}

// ------------------------------------------------------------ the call (a room)
function session(video, role) {
  return {
    rid: null, room: null, video, role, local: null, peers: new Map(), tiles: new Map(), ever: new Set(), told: new Set(),
    ui: null, unsubs: [], created: false, connectedAt: 0, over: false, screen: null, facing: 'user', loop: null, watch: null,
  };
}

/** Calls one or several classmates (a group call when there are several). */
export async function startCall(ids, video) {
  ids = [...new Set([].concat(ids))].filter((u) => u && u !== state.me?.id);
  if (s) return toast('Tu es déjà en appel');
  if (!supported()) return toast('Ton navigateur ne permet pas les appels', 'error');
  if (!ids.length) return;
  if (onTrial()) return toast(NOT_YET, 'info', 7000);
  if (ids.length > MAX_IN_CALL - 1) return toast(`${MAX_IN_CALL} personnes au plus dans un appel`, 'error');
  for (const u of ids) {
    if (notYet(u)) return toast(notYet(u), 'info', 7000);
    if (blockedWith(u)) return toast(`La conversation avec ${memberName(u)} est bloquée`, 'error');
    if (!state.members.get(u)?.public_key) return toast(`${memberName(u)} n'a pas encore activé son compte chiffré`, 'error');
  }
  const sess = session(!!video, 'host');
  s = sess;
  sess.rid = doc(sub(state.cls.id, 'rooms')).id;
  screen(sess);
  ids.forEach((u) => addTile(sess, u, 'ringing'));
  layout(sess);
  try {
    sess.local = await media(video);
    if (sess.over) return stopMedia(sess);
    showLocal(sess);
    await setDoc(roomRef(sess.rid), {
      host: me(), invited: [me(), ...ids], ringing: ids, in: [me()], declined: [], video: !!video, state: 'open',
      rang_at: serverTimestamp(), created_at: serverTimestamp(), updated_at: serverTimestamp(),
    });
    sess.created = true;
    enter(sess);
  } catch (err) {
    toastError(err);
    finish('error');
  }
}

async function join(room, video) {
  if (s) return;
  const sess = session(!!room.video, 'guest');
  sess.rid = room.id;
  s = sess;
  screen(sess);
  try {
    sess.local = await media(video);
    if (sess.over) return stopMedia(sess);
    showLocal(sess);
    await updateDoc(roomRef(room.id), { in: arrayUnion(me()), ringing: arrayRemove(me()), declined: arrayRemove(me()), updated_at: serverTimestamp() });
    sess.created = true;
    enter(sess);
  } catch (err) {
    if (err?.code === 'permission-denied') toast('Cet appel est déjà terminé');
    else toastError(err);
    finish('error');
  }
}

function enter(sess) {
  sess.joinedAt = Date.now();
  sess.unsubs.push(onSnapshot(roomRef(sess.rid), (d) => { if (d.exists()) onRoom(sess, plain(d)); }, () => {}));
  // Connections offered to me by the others.
  sess.unsubs.push(onSnapshot(query(linkCol(sess.rid), where('to', '==', me())), (snap) => {
    for (const ch of snap.docChanges()) {
      if (ch.type !== 'added') continue;
      const l = plain(ch.doc);
      if (l.answer || Date.now() - (l.created_at || Date.now()) > 60000 || blockedWith(l.from)) continue;
      answerLink(sess, l);
    }
  }, () => {}));
  sess.loop = setInterval(() => tick(sess), 700);
  watchPicture(sess);
}

/** The room changed: who joined, who left, who is still ringing. */
function onRoom(sess, room) {
  if (sess.over) return;
  const before = sess.room;
  sess.room = room;
  if (room.state === 'ended') return finish('ended');
  const others = room.in.filter((u) => u !== me());
  for (const u of others) {
    const t = sess.tiles.get(u);
    if (!t) addTile(sess, u, 'in');
    else if (t.mode !== 'in') setMode(t, 'in');
    if (!sess.ever.has(u) && before && sess.ever.size) chime('join');
    sess.ever.add(u);
    // Between two participants, the one whose id comes first starts the connection (no clash).
    if (me() < u && !sess.peers.has(u)) connect(sess, u);
  }
  for (const [u, p] of sess.peers) if (!room.in.includes(u)) closePeer(sess, p);
  const ringingNow = fresh(room) ? room.ringing.filter((u) => u !== me()) : [];
  for (const u of ringingNow) if (!sess.tiles.has(u)) addTile(sess, u, 'ringing');
  for (const [u, t] of sess.tiles) {
    if (room.in.includes(u) || ringingNow.includes(u)) continue;
    removeTile(sess, u);
    if (t.mode === 'in') { chime('leave'); if (room.invited.length > 2) toast(`👋 ${memberName(u)} a quitté l'appel`); }
    else if (room.declined.includes(u) && !sess.told.has(u)) { sess.told.add(u); if (room.invited.length > 2) toast(`${memberName(u)} a refusé l'appel`); }
  }
  // While the others' phones ring and nobody is here yet: « tuuut ».
  if (!others.length && ringingNow.length) ring('out'); else if (ringKind === 'out') stopRing();
  clearTimeout(sess.ringCheck);
  if (ringingNow.length) sess.ringCheck = setTimeout(() => sess.room && onRoom(sess, sess.room), RING_MS - (Date.now() - (room.rang_at || Date.now())) + 200);
  // Alone and nobody ringing any more: the call is over.
  if (!others.length && !ringingNow.length && sess.created) {
    const other = room.invited.find((u) => u !== me());
    const msg = sess.ever.size ? null
      : room.invited.length === 2 ? (room.declined.includes(other) ? `${memberName(other)} a refusé l'appel` : `${memberName(other)} n'a pas répondu`)
        : 'Personne n\'a répondu';
    return hangup(msg);
  }
  layout(sess);
}

// ------------------------------------------------------------ connections, one per other participant
function newPeer(sess, uid, lid, role) {
  return { uid, lid, rid: sess.rid, role, pc: null, key: null, ctl: null, stream: new MediaStream(), inIce: [], outIce: [], created: false, answered: false, connected: false, closed: false, unsubs: [], timers: [], loss: 0 };
}
function makePc(sess, p) {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, bundlePolicy: 'max-bundle' });
  p.pc = pc;
  pc.ontrack = (e) => {
    const t = sess.tiles.get(p.uid);
    p.stream.getTracks().filter((x) => x.kind === e.track.kind).forEach((x) => p.stream.removeTrack(x));
    p.stream.addTrack(e.track);
    if (!t) return;
    t.video.srcObject = p.stream;
    t.audio.srcObject = p.stream;
    if (e.track.kind === 'video') {
      // The picture only arrives once the other sends one (camera on, or screen shared).
      const paint = () => t.root.classList.toggle('has-video', !e.track.muted);
      e.track.onunmute = paint;
      e.track.onmute = paint;
      paint();
    } else playAudio(sess, t);
  };
  pc.onicecandidate = async (e) => {
    if (!e.candidate || p.closed) return;
    const blob = await seal(p, e.candidate.toJSON(), 'ice');
    if (!p.created) p.outIce.push(blob);
    else sendIce(p, blob);
  };
  pc.onconnectionstatechange = () => {
    if (p.closed) return;
    const st = pc.connectionState;
    const t = sess.tiles.get(p.uid);
    if (st === 'connected') {
      p.connected = true;
      p.timers.forEach(clearTimeout);
      if (t) { t.connected = true; t.downSince = 0; tileStatus(t, ''); }
      if (!sess.connectedAt) { sess.connectedAt = Date.now(); stopRing(); clock(sess); }
      tuneSenders(p);
      sendCtl(sess, p);
    } else if (st === 'disconnected') {
      if (t) { t.downSince ||= Date.now(); tileStatus(t, 'Reconnexion…'); }
    } else if (st === 'failed') {
      if (t) { t.downSince ||= Date.now(); tileStatus(t, 'Connexion perdue…'); }
      if (p.role === 'offer') retry(sess, p);
    }
  };
  // Little control channel: camera / micro / screen on or off, shown on the other side.
  const wire = (ch) => {
    p.ctl = ch;
    ch.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        const t = sess.tiles.get(p.uid);
        t?.root.classList.toggle('cam-off', m.cam === false);
        t?.root.classList.toggle('screen', m.screen === true);
        t?.root.classList.toggle('muted', m.mic === false);
      } catch { /* ignore */ }
    };
    ch.onopen = () => sendCtl(sess, p);
  };
  if (p.role === 'offer') wire(pc.createDataChannel('ctl'));
  else pc.ondatachannel = (e) => wire(e.channel);
  return pc;
}
/** My micro (and camera) go to that connection; a video line always exists, so a camera turned on later or a shared
 *  screen can be sent without starting over. */
function attachLocal(sess, p) {
  const { pc } = p;
  for (const t of sess.local.getTracks()) pc.addTrack(t, sess.local);
  if (!pc.getTransceivers().some((x) => x.receiver.track?.kind === 'video')) pc.addTransceiver('video', { direction: 'sendrecv' });
  for (const x of pc.getTransceivers()) if (x.receiver.track?.kind === 'video' && x.direction === 'recvonly') x.direction = 'sendrecv';
  if (sess.screen) senderOf(pc, 'video')?.replaceTrack(sess.screen).catch(() => {});
}
const sendIce = (p, blob) => setDoc(doc(iceCol(p.rid, p.lid)), { from: me(), ...blob, created_at: serverTimestamp() }).catch(() => {});
function listenIce(p) {
  p.unsubs.push(onSnapshot(query(iceCol(p.rid, p.lid), where('from', '==', p.uid)), (snap) => {
    snap.docChanges().forEach(async (ch) => {
      if (ch.type !== 'added' || p.closed) return;
      try {
        const cand = await unseal(p, ch.doc.data(), 'ice');
        if (p.pc.remoteDescription) await p.pc.addIceCandidate(cand);
        else p.inIce.push(cand);
      } catch { /* bad candidate */ }
    });
  }, () => {}));
}
const flushIce = async (p) => { for (const c of p.inIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {}); };

async function connect(sess, uid, tries = 0) {
  const p = newPeer(sess, uid, doc(linkCol(sess.rid)).id, 'offer');
  p.tries = tries;
  sess.peers.set(uid, p);
  try {
    if (blockedWith(uid)) throw new Error('bloqué');   // (no conversation is created just for a call)
    p.key = await pairKeyFor(uid);
    if (p.closed) return;
    makePc(sess, p);
    attachLocal(sess, p);
    const offer = await p.pc.createOffer();
    await p.pc.setLocalDescription({ type: 'offer', sdp: tuneSdp(offer.sdp) });
    if (p.closed) return;
    const ref = doc(linkCol(sess.rid), p.lid);
    await setDoc(ref, {
      pair: pairId(uid), from: me(), to: uid, offer: await seal(p, { type: 'offer', sdp: p.pc.localDescription.sdp }, 'offer'),
      answer: null, created_at: serverTimestamp(), updated_at: serverTimestamp(),
    });
    p.created = true;
    p.outIce.splice(0).forEach((b) => sendIce(p, b));
    listenIce(p);
    p.unsubs.push(onSnapshot(ref, async (d) => {
      const l = d.data();
      if (!l?.answer || p.answered || p.closed) return;
      p.answered = true;
      try {
        await p.pc.setRemoteDescription(await unseal(p, l.answer, 'answer'));
        await flushIce(p);
      } catch { retry(sess, p); }
    }, () => {}));
    p.timers.push(setTimeout(() => { if (!p.connected) retry(sess, p); }, 20000));
  } catch (err) {
    console.warn('call: connect', err);
    const t = sess.tiles.get(uid);
    if (t) tileStatus(t, 'Connexion impossible');
  }
}
async function answerLink(sess, l) {
  const old = sess.peers.get(l.from);
  if (old) closePeer(sess, old);
  const p = newPeer(sess, l.from, l.id, 'answer');
  sess.peers.set(l.from, p);
  try {
    p.key = await pairKeyFor(l.from);
    makePc(sess, p);
    listenIce(p);
    await p.pc.setRemoteDescription(await unseal(p, l.offer, 'offer'));
    attachLocal(sess, p);
    const ans = await p.pc.createAnswer();
    await p.pc.setLocalDescription({ type: 'answer', sdp: tuneSdp(ans.sdp) });
    if (p.closed) return;
    p.created = true;
    await updateDoc(doc(linkCol(sess.rid), p.lid), { answer: await seal(p, { type: 'answer', sdp: p.pc.localDescription.sdp }, 'answer'), updated_at: serverTimestamp() });
    p.outIce.splice(0).forEach((b) => sendIce(p, b));
    await flushIce(p);
  } catch (err) {
    console.warn('call: answer', err);
  }
}
/** A connection that failed is started again (by the one who started it), up to 3 times. */
function retry(sess, p) {
  if (p.closed || sess.over) return;
  closePeer(sess, p);
  if (p.tries >= 3 || !sess.room?.in.includes(p.uid)) {
    const t = sess.tiles.get(p.uid);
    if (t) tileStatus(t, 'Connexion impossible');
    return;
  }
  setTimeout(() => { if (!sess.over && !sess.peers.has(p.uid) && sess.room?.in.includes(p.uid)) connect(sess, p.uid, p.tries + 1); }, 1000);
}
function closePeer(sess, p) {
  if (p.closed) return;
  p.closed = true;
  p.timers.forEach(clearTimeout);
  p.unsubs.forEach((u) => u());
  try { p.pc?.close(); } catch { /* ignore */ }
  if (sess.peers.get(p.uid) === p) sess.peers.delete(p.uid);
}
function sendCtl(sess, only) {
  const v = sess.local?.getVideoTracks()[0];
  const a = sess.local?.getAudioTracks()[0];
  const msg = JSON.stringify({ cam: !!sess.screen || (!!v && v.enabled), mic: !!a && a.enabled, screen: !!sess.screen });
  for (const p of only ? [only] : sess.peers.values()) if (p.ctl?.readyState === 'open') p.ctl.send(msg);
}

/** Ends the call from this side (the room ends when the last one leaves). */
export function hangup(message) {
  const sess = s;
  if (!sess || sess.over) return;
  if (sess.created) {
    const ref = roomRef(sess.rid);
    const alone = !sess.room || sess.room.in.every((u) => u === me());
    const base = { in: arrayRemove(me()), ringing: arrayRemove(me()), updated_at: serverTimestamp() };
    updateDoc(ref, alone ? { ...base, ringing: [], state: 'ended' } : base)
      .catch(() => { if (alone) updateDoc(ref, base).catch(() => {}); });
  }
  finish('left', message);
}

function stopMedia(sess) { sess.local?.getTracks().forEach((t) => t.stop()); sess.screen?.stop(); }

function finish(reason, message) {
  const sess = s;
  if (!sess || sess.over) return;
  sess.over = true;
  s = null;
  stopRing();
  clearInterval(sess.clock);
  clearInterval(sess.loop);
  clearInterval(sess.watch);
  clearTimeout(sess.ringCheck);
  sess.unsubs.forEach((u) => u());
  for (const p of [...sess.peers.values()]) closePeer(sess, p);
  stopMedia(sess);
  closeSettings(sess);
  const seconds = sess.connectedAt ? Math.round((Date.now() - sess.connectedAt) / 1000) : 0;
  if (sess.ui) {
    sess.ui.status.textContent = message || (seconds ? `Appel terminé · ${fmt(seconds)}` : 'Appel terminé');
    sess.ui.root.classList.add('ending');
    if (message) toast(message);
    setTimeout(() => sess.ui.root.classList.add('out'), seconds || reason === 'error' ? 600 : 1400);
    setTimeout(() => sess.ui.root.remove(), seconds || reason === 'error' ? 900 : 1800);
  }
  if (seconds) chime('leave');
  // A call between two: the one who called writes it in the conversation (once).
  const room = sess.room;
  if (sess.role === 'host' && sess.created && room?.invited.length === 2) {
    const other = room.invited[1];
    logCall(other, { video: !!sess.video, status: seconds ? 'done' : room.declined.includes(other) ? 'declined' : 'missed', seconds });
  }
}

// ------------------------------------------------------------ call screen
const fmt = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
function clock(sess) {
  clearInterval(sess.clock);
  const tick = () => { if (sess.ui) sess.ui.status.textContent = fmt(Math.round((Date.now() - sess.connectedAt) / 1000)); };
  tick();
  sess.clock = setInterval(tick, 1000);
}

function screen(sess) {
  const status = h('span.call-status', { 'aria-live': 'polite' }, sess.role === 'host' ? 'Appel en cours…' : 'Connexion…');
  const count = h('span.call-count');
  const grid = h('div.call-grid');
  const local = h('video.call-local', { autoplay: true, playsInline: true, muted: true });
  const sound = h('button.call-sound', { type: 'button', onclick: () => sess.tiles.forEach((t) => playAudio(sess, t)) }, '🔊 Touche ici pour entendre l\'appel');
  const btn = (cls, label, ico, onclick, extra = {}) => h(`button.call-btn.round.${cls}`, { type: 'button', 'aria-label': label, title: label, onclick, ...extra }, icon(ico));
  const root = h(`div.call-screen.room${sess.video ? '.video' : ''}`, { role: 'dialog', 'aria-label': 'Appel' },
    h('div.call-glow'),
    h('div.call-top', h('span.call-lock', '🔒 Chiffré de bout en bout'), status, count),
    h('div.call-stage', grid, local, sound),
    h('div.call-controls',
      btn('mic', 'Couper / activer le micro', 'mic', () => toggleMic(sess)),
      btn('cam', 'Activer / couper la caméra', 'video', () => toggleCam(sess)),
      btn('flip', 'Changer de caméra (avant / arrière)', 'flip', () => flipCamera(sess)),
      navigator.mediaDevices?.getDisplayMedia ? btn('share', 'Partager mon écran (pour montrer un exercice…)', 'screen', () => shareScreen(sess)) : null,
      btn('add', 'Ajouter quelqu\'un à l\'appel', 'user-plus', () => addPeople(sess)),
      btn('gear', 'Micro, caméra et haut-parleur', 'settings', () => toggleSettings(sess)),
      btn('min', 'Réduire', 'minimize', () => root.classList.toggle('mini')),
      h('button.call-btn.decline', { type: 'button', 'aria-label': 'Raccrocher', onclick: () => hangup() }, icon('phone-off'), h('span', 'Raccrocher'))));
  root.addEventListener('click', (e) => { if (root.classList.contains('mini') && !e.target.closest('button')) root.classList.remove('mini'); });
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add('in'));
  sess.ui = { root, grid, local, status, count, sound };
  const onResize = () => { if (!sess.over) arrange(sess); };
  window.addEventListener('resize', onResize);
  sess.unsubs.push(() => window.removeEventListener('resize', onResize));
}

function addTile(sess, uid, mode) {
  const m = state.members.get(uid) || { id: uid, display_name: memberName(uid) };
  const video = h('video.tile-video', { autoplay: true, playsInline: true, muted: true });
  const audio = h('audio', { autoplay: true });
  const status = h('small.tile-status');
  const root = h('div.call-tile', { 'data-uid': uid },
    video, audio,
    h('div.tile-peer', h('div.call-rings', avatar(m, 132), h('i'), h('i'), h('i')), h('b.tile-name', memberName(uid)), status),
    h('span.tile-label', h('i.tile-mic', { 'aria-label': 'Micro coupé' }, '🔇'), memberName(uid)),
    h('span.tile-net', '📶 Connexion faible'),
    h('div.tile-shield', h('b', '🤖 Image masquée'), h('small', 'La modération automatique a détecté une image inappropriée.')));
  const t = { uid, root, video, audio, status, mode: null, since: Date.now(), connected: false, downSince: 0 };
  audio.addEventListener('playing', () => sess.ui?.root.classList.remove('need-sound'));
  if (prefs().out && audio.setSinkId) audio.setSinkId(prefs().out).catch(() => {});
  setMode(t, mode);
  sess.tiles.set(uid, t);
  sess.ui.grid.append(root);
  layout(sess);
  return t;
}
function setMode(t, mode) {
  t.mode = mode;
  t.since = Date.now();
  t.root.classList.toggle('ringing', mode === 'ringing');
  tileStatus(t, mode === 'ringing' ? 'Ça sonne…' : t.connected ? '' : 'Connexion…');
}
function removeTile(sess, uid) {
  const t = sess.tiles.get(uid);
  if (!t) return;
  sess.tiles.delete(uid);
  t.root.classList.add('leaving');
  setTimeout(() => t.root.remove(), 250);
  layout(sess);
}
function tileStatus(t, text) { t.status.textContent = text; }
function layout(sess) {
  if (!sess.ui) return;
  const n = sess.tiles.size;
  sess.ui.grid.dataset.n = String(Math.min(n, 9));
  arrange(sess);
  const inCount = sess.room ? sess.room.in.length : 1;
  const group = (sess.room?.invited.length || n + 1) > 2;
  sess.ui.root.classList.toggle('group', group);
  sess.ui.count.textContent = group ? `👥 ${inCount} dans l'appel` : '';
  if (!sess.connectedAt) sess.ui.status.textContent = sess.room && sess.room.in.length > 1 ? 'Connexion…' : sess.role === 'host' ? 'Ça sonne…' : 'Connexion…';
}
/** Number of columns giving everyone the biggest picture for this screen shape (phone upright, computer…). */
function arrange(sess) {
  const { grid } = sess.ui;
  const n = sess.tiles.size;
  const { width: W, height: H } = grid.getBoundingClientRect();
  if (n < 2 || !W || !H) { grid.style.gridTemplateColumns = ''; return; }
  let best = 1;
  let bestArea = 0;
  for (let cols = 1; cols <= n; cols++) {
    const w = W / cols;
    const hh = H / Math.ceil(n / cols);
    const fit = Math.min(w, hh * 4 / 3);   // biggest 4:3 picture in a cell
    if (fit * fit * 0.75 > bestArea + 1) { bestArea = fit * fit * 0.75; best = cols; }
  }
  grid.style.gridTemplateColumns = `repeat(${best}, minmax(0, 1fr))`;
}
function playAudio(sess, t) {
  t.audio.play?.()?.then(() => sess.ui?.root.classList.remove('need-sound')).catch((err) => {
    // only a refusal by the browser needs a tap; a play() interrupted by a new stream starts again by itself
    if (err?.name === 'NotAllowedError') sess.ui?.root.classList.add('need-sound');
  });
}

// ------------------------------------------------------------ micro, camera, screen
function toggleMic(sess) {
  const track = sess.local?.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  sess.ui.root.classList.toggle('me-muted', !track.enabled);
  sendCtl(sess);
}
/** Puts a new track of mine on every connection (same kind), and in my own stream. */
async function swapTrack(sess, track) {
  for (const p of sess.peers.values()) {
    if (track.kind === 'video' && sess.screen) continue;   // the screen stays shared
    await senderOf(p.pc, track.kind)?.replaceTrack(track).catch(() => {});
  }
  const old = track.kind === 'audio' ? sess.local.getAudioTracks()[0] : sess.local.getVideoTracks()[0];
  if (old) { track.enabled = old.enabled; sess.local.removeTrack(old); old.stop(); }
  sess.local.addTrack(track);
  for (const p of sess.peers.values()) tuneSenders(p);
}
async function toggleCam(sess) {
  const track = sess.local?.getVideoTracks()[0];
  if (track) {
    track.enabled = !track.enabled;
    sess.ui.root.classList.toggle('me-cam-off', !track.enabled);
    return sendCtl(sess);
  }
  // Audio call: the camera can be turned on at any time.
  try {
    const cam = (await navigator.mediaDevices.getUserMedia({ video: videoConstraints({ id: prefs().cam }) })).getVideoTracks()[0];
    await swapTrack(sess, cam);
    showLocal(sess);
    sendCtl(sess);
  } catch (err) {
    toast(err?.name === 'NotAllowedError' ? 'Autorise la caméra dans ton navigateur' : 'Pas de caméra sur cet appareil', 'error');
  }
}
async function useCamera(sess, constraints) {
  const cam = (await navigator.mediaDevices.getUserMedia({ video: constraints })).getVideoTracks()[0];
  await swapTrack(sess, cam);
  const facing = cam.getSettings?.().facingMode;
  sess.ui.root.classList.toggle('rear-cam', facing === 'environment');
  if (!sess.screen) sess.ui.local.srcObject = sess.local;
  sendCtl(sess);
}
async function flipCamera(sess) {
  if (!sess.local?.getVideoTracks()[0]) return;
  const next = sess.facing === 'environment' ? 'user' : 'environment';
  try {
    sess.local.getVideoTracks()[0].stop();   // some phones can't open two cameras at once
    await useCamera(sess, { ...videoConstraints({ facing: next }), facingMode: { exact: next } });
    sess.facing = next;
  } catch {
    toast('Pas d\'autre caméra sur cet appareil');
    useCamera(sess, videoConstraints({ facing: sess.facing })).catch(() => {});
  }
}
async function shareScreen(sess) {
  if (sess.screen) return stopShare(sess);
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false });
    const track = stream.getVideoTracks()[0];
    track.contentHint = 'detail';   // sharp text rather than smooth movement
    sess.screen = track;
    for (const p of sess.peers.values()) { await senderOf(p.pc, 'video')?.replaceTrack(track).catch(() => {}); tuneSenders(p); }
    track.onended = () => stopShare(sess);
    sess.ui.local.srcObject = stream;
    sess.ui.root.classList.add('sharing');
    sendCtl(sess);
    toast('🖥️ Tu partages ton écran', 'success');
  } catch (err) {
    if (err?.name !== 'NotAllowedError') toastError(err);
  }
}
async function stopShare(sess) {
  const track = sess.screen;
  if (!track) return;
  sess.screen = null;
  track.stop();
  const cam = sess.local?.getVideoTracks()[0] || null;
  for (const p of sess.peers.values()) { await senderOf(p.pc, 'video')?.replaceTrack(cam).catch(() => {}); tuneSenders(p); }
  if (sess.ui) { sess.ui.local.srcObject = sess.local; sess.ui.root.classList.remove('sharing'); }
  sendCtl(sess);
}
function showLocal(sess) {
  sess.ui.local.srcObject = sess.local;
  const cam = sess.local.getVideoTracks()[0];
  sess.ui.root.classList.toggle('has-local-video', !!cam);
  sess.ui.root.classList.toggle('me-cam-off', !cam || !cam.enabled);
  navigator.mediaDevices.enumerateDevices?.().then((d) => { sess.ui?.root.classList.toggle('multi-cam', d.filter((x) => x.kind === 'videoinput').length > 1); }).catch(() => {});
}

// ------------------------------------------------------------ ⚙️ settings: micro, camera, speaker, noise reduction
function closeSettings(sess) {
  cancelAnimationFrame(sess.meterFrame);
  sess.meterSrc?.disconnect();
  sess.meterSrc = null;
  sess.ui?.settings?.remove();
  if (sess.ui) sess.ui.settings = null;
  sess.ui?.root.classList.remove('settings-open');
}
async function toggleSettings(sess) {
  if (sess.ui.settings) return closeSettings(sess);
  if (sess.settingsBusy) return;
  sess.settingsBusy = true;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const p = prefs();
  const mics = devices.filter((d) => d.kind === 'audioinput');
  const cams = devices.filter((d) => d.kind === 'videoinput');
  const outs = devices.filter((d) => d.kind === 'audiooutput');
  sess.settingsBusy = false;
  if (sess.over) return;
  const current = (kind) => (kind === 'audio' ? sess.local?.getAudioTracks()[0] : sess.local?.getVideoTracks()[0])?.getSettings?.().deviceId;
  const select = (list, value, label, onchange) => h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) },
    list.map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === value }, d.label || `${label} ${i + 1}`)));
  const meter = h('i');
  const panel = h('div.call-settings', { role: 'dialog', 'aria-label': 'Réglages de l\'appel' },
    h('div.call-settings-head', h('b', '⚙️ Réglages de l\'appel'), h('button.icon-btn', { type: 'button', 'aria-label': 'Fermer', onclick: () => closeSettings(sess) }, '✕')),
    mics.length ? h('label', h('span', '🎙️ Micro'), select(mics, current('audio') || p.mic, 'Micro', (id) => switchMic(sess, id)), h('span.call-meter', { title: 'Parle : la barre doit bouger' }, meter)) : null,
    cams.length ? h('label', h('span', '📷 Caméra'), select(cams, current('video') || p.cam, 'Caméra', (id) => switchCam(sess, id))) : null,
    outs.length && 'setSinkId' in HTMLMediaElement.prototype
      ? h('label', h('span', '🔈 Haut-parleur / casque'), select(outs, p.out || 'default', 'Sortie', (id) => switchOut(sess, id))) : null,
    h('label.call-check', h('input', { type: 'checkbox', checked: p.ns !== false, onchange: (e) => { savePrefs({ ns: e.target.checked }); switchMic(sess, current('audio') || p.mic); } }),
      h('span', 'Réduction du bruit (ventilateur, clavier, bruit de fond)')),
    h('p.call-tip', '🎧 Avec des écouteurs, le son est plus clair et il n\'y a pas d\'écho.'));
  sess.ui.root.append(panel);
  sess.ui.settings = panel;
  sess.ui.root.classList.add('settings-open');
  // Live level of my micro, to check it works.
  try {
    const track = sess.local?.getAudioTracks()[0];
    if (track) {
      const c = audioCtx();
      const an = c.createAnalyser();
      an.fftSize = 512;
      sess.meterSrc = c.createMediaStreamSource(new MediaStream([track]));
      sess.meterSrc.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const draw = () => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        meter.style.transform = `scaleX(${Math.min(1, peak / 64).toFixed(3)})`;
        sess.meterFrame = requestAnimationFrame(draw);
      };
      draw();
    }
  } catch { /* no meter */ }
}
async function switchMic(sess, id) {
  savePrefs({ mic: id || null });
  try {
    const t = (await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(id) })).getAudioTracks()[0];
    t.contentHint = 'speech';
    await swapTrack(sess, t);
    if (sess.ui.settings) { closeSettings(sess); toggleSettings(sess); }   // the level meter follows the new micro
    toast('🎙️ Micro changé', 'success', 1500);
  } catch { toast('Impossible d\'utiliser ce micro', 'error'); }
}
async function switchCam(sess, id) {
  savePrefs({ cam: id || null });
  if (!sess.local?.getVideoTracks()[0]) return;
  try {
    sess.local.getVideoTracks()[0].stop();
    await useCamera(sess, videoConstraints({ id }));
    toast('📷 Caméra changée', 'success', 1500);
  } catch {
    toast('Impossible d\'utiliser cette caméra', 'error');
    useCamera(sess, videoConstraints({})).catch(() => {});
  }
}
async function switchOut(sess, id) {
  savePrefs({ out: id });
  for (const t of sess.tiles.values()) await t.audio.setSinkId?.(id).catch(() => {});
  chime('join');   // a little sound to check
}

// ------------------------------------------------------------ add classmates (to a new call, or to the current one)
/** Lets you tick classmates; `onPick(ids, video)`. */
export function pickPeople({ title, exclude = [], room = 0, cta }) {
  const max = MAX_IN_CALL - Math.max(1, room);
  const people = classmateList().filter((m) => !exclude.includes(m.id))
    .sort((a, b) => Number(isOnline(b.id)) - Number(isOnline(a.id)) || a.display_name.localeCompare(b.display_name, 'fr'));
  const picked = new Set();
  const counter = h('small.muted');
  const paint = () => { counter.textContent = picked.size ? `${picked.size} choisi${picked.size > 1 ? 's' : ''} (${max} au plus)` : `Coche jusqu'à ${max} personnes`; };
  const search = h('input', { type: 'search', placeholder: 'Rechercher…', 'aria-label': 'Rechercher un élève' });
  const list = h('div.pick-list', people.map((m) => {
    const blocked = blockedWith(m.id);
    const off = blocked || !m.public_key;
    return h(`label.pick-row${off ? '.off' : ''}`, { 'data-name': m.display_name.toLowerCase() },
      h('input', {
        type: 'checkbox', disabled: off, onchange: (e) => {
          if (e.target.checked && picked.size >= max) { e.target.checked = false; return toast(`${MAX_IN_CALL} personnes au plus dans un appel`); }
          if (e.target.checked) picked.add(m.id); else picked.delete(m.id);
          paint();
        },
      }),
      h('span.pm-av', avatar(m, 36), isOnline(m.id) ? h('i.pm-online', { title: 'En ligne' }) : null),
      h('span.pick-name', h('b', m.display_name), h('small', blocked ? '⛔ Bloqué' : !m.public_key ? 'Compte pas encore activé' : isOnline(m.id) ? '🟢 En ligne' : `@${m.username || ''}`)));
  }));
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    list.querySelectorAll('.pick-row').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
  });
  paint();
  const go = (video) => async () => {
    if (!picked.size) throw new Error('Choisis au moins une personne');
    await cta.onPick([...picked], video);
  };
  modal({
    title,
    body: h('div.form-stack', search, counter, people.length ? list : h('p.muted', 'Personne d\'autre dans la classe pour l\'instant.')),
    actions: cta.video
      ? [{ label: 'Annuler' }, { label: '📞 Appel audio', variant: 'btn-ghost', onClick: go(false) }, { label: '🎥 Appel vidéo', variant: 'btn-primary', onClick: go(true) }]
      : [{ label: 'Annuler' }, { label: cta.label, variant: 'btn-primary', onClick: go(false) }],
  });
}
/** 👥 New group call. */
export function groupCall() {
  if (s) return toast('Tu es déjà en appel');
  pickPeople({ title: '👥 Appel de groupe', cta: { video: true, onPick: (ids, video) => { startCall(ids, video); } } });
}
function addPeople(sess) {
  const room = sess.room;
  if (!room) return toast('Attends que l\'appel commence');
  const busy = [...room.in, ...(fresh(room) ? room.ringing : [])];
  pickPeople({
    title: '➕ Ajouter à l\'appel', exclude: busy, room: new Set([...room.invited]).size,
    cta: {
      label: 'Appeler', onPick: async (ids) => {
        const total = new Set([...room.invited, ...ids]).size;
        if (total > MAX_IN_CALL) throw new Error(`${MAX_IN_CALL} personnes au plus dans un appel`);
        await updateDoc(roomRef(sess.rid), { invited: arrayUnion(...ids), ringing: arrayUnion(...ids), rang_at: serverTimestamp(), updated_at: serverTimestamp() });
        toast(`📞 On appelle ${names(ids)}…`, 'success');
      },
    },
  });
}

// ------------------------------------------------------------ every 0.7 s: who speaks, connection quality, lost peers
async function tick(sess) {
  if (sess.over) return;
  for (const p of sess.peers.values()) {
    const t = sess.tiles.get(p.uid);
    if (!t || !p.connected || p.closed) continue;
    const rep = await p.pc.getStats().catch(() => null);
    if (!rep) continue;
    let level = 0; let lost = 0; let got = 0; let rtt = 0;
    rep.forEach((r) => {
      if (r.type === 'inbound-rtp') {
        if (r.kind === 'audio') level = r.audioLevel || 0;
        lost += r.packetsLost || 0;
        got += r.packetsReceived || 0;
      }
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') rtt = r.currentRoundTripTime || 0;
    });
    const dLost = Math.max(0, lost - (p.lost || 0));
    const dGot = Math.max(0, got - (p.got || 0));
    p.lost = lost; p.got = got;
    p.loss = p.loss * 0.7 + (dLost + dGot ? dLost / (dLost + dGot) : 0) * 0.3;
    t.root.classList.toggle('speaking', level > 0.04 && !t.root.classList.contains('muted'));
    t.root.classList.toggle('net-bad', p.loss > 0.08 || rtt > 0.8);
    t.root.classList.toggle('net-mid', !(p.loss > 0.08 || rtt > 0.8) && (p.loss > 0.03 || rtt > 0.4));
  }
  // Everybody else unreachable for a while (closed the page, lost the network…): the call stops.
  const now = Date.now();
  const tiles = [...sess.tiles.values()];
  const waiting = tiles.some((t) => t.mode === 'ringing');
  const alive = tiles.some((t) => t.mode === 'in' && (t.connected ? !t.downSince || now - t.downSince < 30000 : now - t.since < 45000));
  if (sess.created && tiles.length && !waiting && !alive) {
    const lost = tiles.filter((t) => t.connected).map((t) => t.uid);
    if (lost.length) hangup(`📵 Connexion perdue avec ${names(lost)}`);
    else {
      toast('Connexion impossible : le réseau (wifi de l\'école ?) bloque peut-être les appels. Essaie en 4G ou à la maison.', 'error', 8000);
      hangup();
    }
  }
}

// 🤖 Every few seconds, one picture received (in turn) and the one sent are checked on the device.
function watchPicture(sess) {
  let busy = false;
  let turn = 0;
  sess.watch = setInterval(async () => {
    if (busy || document.hidden || sess.over) return;
    busy = true;
    try {
      const shown = [...sess.tiles.values()].filter((t) => t.root.classList.contains('has-video') && !t.root.classList.contains('shielded'));
      const t = shown[turn++ % Math.max(1, shown.length)];
      if (t && await explicitFrame(t.video)) t.root.classList.add('shielded');
      const cam = sess.local?.getVideoTracks()[0];
      if (cam?.enabled && !sess.screen && await explicitFrame(sess.ui.local)) {
        cam.enabled = false;
        sess.ui.root.classList.add('me-cam-off');
        sendCtl(sess);
        toast('🤖 Caméra coupée par la modération automatique', 'error', 6000);
      }
      // The check runs on this device: if the model couldn't be downloaded (school network…), say so once.
      if (moderationStatus() === 'failed' && !sess.modWarned) {
        sess.modWarned = true;
        toast('🤖 Modération des images indisponible sur ce réseau : en cas de problème pendant l\'appel, raccroche et signale-le.', 'info', 8000);
      }
    } finally { busy = false; }
  }, 3000);
}
