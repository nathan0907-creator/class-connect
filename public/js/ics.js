// Import of a timetable from an iCal file (.ics), the export offered by Pronote, ENT and most school software.
// Everything happens on this device: no AI, no server, exact hours. Teachers' names and any other personal detail
// are dropped: only the subject, the room, the day, the hours and the A/B week are kept.
// Pure module (no DOM, no Firebase): tested in tests/client.test.mjs.

/** Lines of the file, with folded lines put back together (RFC 5545: a line starting with a space continues the previous one). */
function unfold(text) {
  return String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
const unescape = (v) => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();

/** "DTSTART;TZID=Europe/Paris:20250915T080000" → { params, value }. */
function prop(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const [name, ...params] = line.slice(0, i).split(';');
  return { name: name.toUpperCase(), params: params.join(';'), value: line.slice(i + 1) };
}

/** Wall-clock time in Paris (school time) of an iCal date-time. */
function parseDate(p) {
  const m = p.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, hh = '00', mi = '00', , z] = m;
  if (!z) return { y: +y, mo: +mo, d: +d, hh: +hh, mi: +mi, allDay: !m[4] };
  // UTC → Paris
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mi));
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +parts.year, mo: +parts.month, d: +parts.day, hh: +parts.hour, mi: +parts.minute, allDay: false };
}
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (t) => `${pad(t.hh)}:${pad(t.mi)}`;
/** Monday-based weekday (0 = lundi … 6 = dimanche) and the Monday of its week, as a day number. */
function dayInfo(t) {
  const utc = Date.UTC(t.y, t.mo - 1, t.d);
  const dow = (new Date(utc).getUTCDay() + 6) % 7;
  return { dow, monday: Math.round(utc / 864e5) - dow };
}

// Words that are never a subject: teachers' titles, generic labels.
const TITLE = /^(m(me|lle|r)?\.?|mme|mlle|mr|mrs|ms|monsieur|madame|prof(esseur)?)\s/i;
/** The subject of an event, without the teacher's name. */
export function subjectOf(summary, description = '') {
  const fromDesc = description.match(/(?:^|\n)\s*(?:mati[eè]re|cours|discipline)\s*:\s*([^\n]+)/i);
  let s = (fromDesc ? fromDesc[1] : summary || '').trim();
  // "MATHEMATIQUES - M. DUPONT", "Anglais LV1 / Mme Martin", "SVT (DUPONT J.)"
  s = s.split(/\s+[-–—/|]\s+/).filter((part) => !TITLE.test(part + ' '))[0] || s;
  s = s.replace(/\((?:[^)]*\b(m(me|lle|r)?\.?|mme|monsieur|madame)\b[^)]*|[A-ZÀ-Ý' -]+ [A-Z]\.?)\)\s*$/u, '').trim();
  return s.replace(/\s+/g, ' ').slice(0, 60);
}
/** The room, only if it looks like a room (never a person). */
export function roomOf(location, description = '') {
  const fromDesc = description.match(/(?:^|\n)\s*salles?\s*:\s*([^\n]+)/i);
  const r = (fromDesc ? fromDesc[1] : location || '').split(/[,;]/)[0].trim();
  return TITLE.test(r + ' ') ? '' : r.replace(/^salle\s+/i, '').slice(0, 20);
}

/** All the lessons of the file: [{ dow, monday, start_at, end_at, subject, room }]. */
export function parseIcs(text) {
  const events = [];
  let cur = null;
  for (const line of unfold(text)) {
    if (/^BEGIN:VEVENT/i.test(line)) { cur = {}; continue; }
    if (/^END:VEVENT/i.test(line)) { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = prop(line);
    if (!p) continue;
    if (p.name === 'DTSTART' || p.name === 'DTEND') cur[p.name] = parseDate(p);
    else if (['SUMMARY', 'LOCATION', 'DESCRIPTION', 'STATUS', 'CATEGORIES'].includes(p.name)) cur[p.name] = unescape(p.value);
  }
  const out = [];
  for (const e of events) {
    if (!e.DTSTART || !e.DTEND || e.DTSTART.allDay) continue;
    if (/cancel|annul/i.test(`${e.STATUS || ''} ${e.SUMMARY || ''}`)) continue;   // cancelled lesson
    if (/vacances|f[ée]ri[ée]|cong[ée]/i.test(e.SUMMARY || '')) continue;
    const { dow, monday } = dayInfo(e.DTSTART);
    if (dow > 5) continue;
    const subject = subjectOf(e.SUMMARY, e.DESCRIPTION || '');
    if (!subject) continue;
    out.push({ dow, monday, start_at: hhmm(e.DTSTART), end_at: hhmm(e.DTEND), subject, room: roomOf(e.LOCATION, e.DESCRIPTION || '') });
  }
  return out;
}

/**
 * From dated lessons to a weekly timetable: a lesson is kept if it comes back most weeks (every week), or most
 * weeks of the same parity (week A or B). One-off events (exams, outings) are left out and counted.
 * weekA: the Monday (YYYY-MM-DD) of a week A, if the class has one; otherwise odd ISO weeks are A.
 */
export function weeklyFromIcs(lessons, weekA = null) {
  const weeks = [...new Set(lessons.map((l) => l.monday))].sort((a, b) => a - b);
  if (!weeks.length) return { slots: [], skipped: 0, weeks: 0 };
  const refA = weekA ? Math.round(Date.parse(`${weekA}T00:00:00Z`) / 864e5) : null;
  const isA = (monday) => (refA != null ? (((monday - refA) / 7) % 2 + 2) % 2 === 0 : isoWeek(monday) % 2 === 1);
  const weeksA = weeks.filter(isA).length;
  const weeksB = weeks.length - weeksA;
  const groups = new Map();
  for (const l of lessons) {
    const key = `${l.dow}|${l.start_at}|${l.end_at}|${l.subject.toLowerCase()}`;
    const g = groups.get(key) || { ...l, weeks: new Set(), rooms: new Map() };
    g.weeks.add(l.monday);
    if (l.room) g.rooms.set(l.room, (g.rooms.get(l.room) || 0) + 1);
    groups.set(key, g);
  }
  const slots = [];
  let skipped = 0;
  for (const g of groups.values()) {
    const n = g.weeks.size;
    const inA = [...g.weeks].filter(isA).length;
    const inB = n - inA;
    const room = [...g.rooms].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const base = { day: g.dow, start_at: g.start_at, end_at: g.end_at, subject: g.subject, room };
    if (weeks.length <= 2 || n >= weeks.length * 0.55) slots.push({ ...base, week: '' });
    else if (weeksA && inA >= weeksA * 0.6 && inB <= Math.max(1, weeksB * 0.2)) slots.push({ ...base, week: 'A' });
    else if (weeksB && inB >= weeksB * 0.6 && inA <= Math.max(1, weeksA * 0.2)) slots.push({ ...base, week: 'B' });
    else skipped += n;
  }
  slots.sort((a, b) => a.day - b.day || a.start_at.localeCompare(b.start_at));
  return { slots, skipped, weeks: weeks.length };
}
function isoWeek(dayNumber) {
  const d = new Date(dayNumber * 864e5);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)));
  const jan4 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
}
