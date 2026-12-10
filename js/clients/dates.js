// ============================================
// Client Follow-Ups: dates.js
//
// Calendar-date helpers with no DOM and no time zone surprises. A client's
// "last seen" is a plain local date ('YYYY-MM-DD') with no time, so it never
// shifts a day when the phone changes zone. Attempts carry a full ISO time
// (when the call was logged); we turn that into a local date only to compare.
// ============================================

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_WORDS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const pad = (n) => String(n).padStart(2, '0');

// A real calendar date? (Rejects 2026-02-30 and friends.)
function validYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const toYmd = (y, m, d) => (validYmd(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : '');

export function isYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return !!m && validYmd(+m[1], +m[2], +m[3]);
}

// Today (or any Date) as a LOCAL calendar date.
export function localYmd(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(ymd, n) {
  if (!isYmd(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// Whole calendar months from `ymd` to `today` (never negative). May 10 to Dec 10
// is 7; May 11 to Dec 10 is 6.
export function monthsSince(ymd, today) {
  if (!isYmd(ymd) || !isYmd(today)) return null;
  const [y1, m1, d1] = ymd.split('-').map(Number);
  const [y2, m2, d2] = today.split('-').map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  return Math.max(0, months);
}

export function daysBetween(fromYmd, toYmdValue) {
  if (!isYmd(fromYmd) || !isYmd(toYmdValue)) return null;
  const a = fromYmd.split('-').map(Number);
  const b = toYmdValue.split('-').map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
}

// 'May 2026' from '2026-05-10'.
export function monthYear(ymd) {
  if (!isYmd(ymd)) return '';
  const [y, m] = ymd.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

// 'Dec 3, 2026' from '2026-12-03'.
export function shortDate(ymd) {
  if (!isYmd(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

// "Last seen 7 months ago (May 2026)" or "No visit on record".
export function lastSeenText(ymd, today) {
  const months = monthsSince(ymd, today);
  if (months === null) return 'No visit on record';
  const ago = months === 0 ? 'less than a month ago' : `${months} month${months === 1 ? '' : 's'} ago`;
  return `Last seen ${ago} (${monthYear(ymd)})`;
}

// "today", "yesterday", "3 days ago", "2 weeks ago", "4 months ago" between two local dates.
export function agoText(ymd, today) {
  const days = daysBetween(ymd, today);
  if (days === null) return '';
  if (days < 0) return `in ${-days} day${days === -1 ? '' : 's'}`;
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  const months = monthsSince(ymd, today);
  if (months >= 24) return `${Math.floor(months / 12)} years ago`;
  return `${months} month${months === 1 ? '' : 's'} ago`;
}

// Read a date the way a spreadsheet export writes it. Returns 'YYYY-MM-DD' or ''.
// Accepts: 2026-03-03, 3/3/2026, 3/3/26, "Mar 3, 2026", "March 3 2026",
// "3 Mar 2026", and ISO date-times. A date-time with a zone (Z or +hh:mm) is
// moved to this device's local date; one without a zone keeps its written date.
export function parseLooseDate(input) {
  const s = String(input ?? '').trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return toYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (m) {
    if (!m[6]) return toYmd(+m[1], +m[2], +m[3]);
    const t = new Date(s.replace(' ', 'T'));
    return Number.isNaN(t.getTime()) ? '' : localYmd(t);
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]M)?)?$/i.exec(s);
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y += y < 70 ? 2000 : 1900;
    return toYmd(y, +m[1], +m[2]);
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(s);
  if (m) return toYmd(+m[3], monthIndex(m[1]), +m[2]);
  m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(s);
  if (m) return toYmd(+m[3], monthIndex(m[2]), +m[1]);
  return '';
}

function monthIndex(word) {
  const w = word.toLowerCase();
  if (w.length < 3) return 0;
  return MONTH_WORDS.findIndex((full) => full.startsWith(w)) + 1;
}
