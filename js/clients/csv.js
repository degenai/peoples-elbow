// ============================================
// Client Follow-Ups: csv.js
//
// Reads a spreadsheet export (CSV) in the browser. No DOM, no network: the page
// hands this module the file's text (from FileReader) and gets back plain rows.
//
// Only four things are ever read out of a row: a name (one column, or first +
// last), a phone, an email and a last-visit date. Every other column (spend,
// visit counts, addresses, birthdays, notes, anything) is dropped right here and
// never reaches the store, so it can never be saved or uploaded.
// ============================================

import { parseLooseDate } from './dates.js';

// RFC 4180-ish parser: quoted fields, "" escapes, commas and line breaks inside
// quotes, CRLF or LF line ends, a leading byte-order mark. Blank lines dropped.
export function parseCsv(text) {
  let s = String(text ?? '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (s[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

// Header matching is case-blind and ignores spaces, underscores and hyphens, so
// "Last Visit", "last_visit" and "LAST-VISIT" are one header. Exact matches only:
// "first_seen" is not "first", and "last_length" is not "last".
const ALIASES = {
  name: ['name', 'fullname', 'customername', 'client'],
  first: ['first', 'firstname', 'givenname'],
  last: ['last', 'lastname', 'surname', 'familyname'],
  phone: ['phone', 'phonenumber', 'mobile', 'cell'],
  email: ['email', 'emailaddress'],
  lastSeen: ['lastseen', 'lastvisit', 'lastvisitdate', 'lastappointment'],
};

// The mapping fields, in the order the import sheet shows them.
export const FIELDS = [
  { key: 'name', label: 'Name (one column)' },
  { key: 'first', label: 'First name' },
  { key: 'last', label: 'Last name' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'lastSeen', label: 'Last visit' },
];

export const normHeader = (h) => String(h ?? '').toLowerCase().replace(/[\s_-]+/g, '');

// headers -> { name, first, last, phone, email, lastSeen }, each a column index or -1.
// The first matching column wins for each field.
export function detectMapping(headers = []) {
  const norm = headers.map(normHeader);
  return Object.fromEntries(FIELDS.map(({ key }) => [key, norm.findIndex((h) => ALIASES[key].includes(h))]));
}

const cell = (row, i) => (Number.isInteger(i) && i >= 0 ? String(row[i] ?? '').trim() : '');
const tidy = (s) => s.replace(/\s+/g, ' ').trim();

// One data row -> { name, phone, email, lastSeen, dateText }. A phone needs 7+
// digits and an email needs an @, or they read as empty. dateText is the raw
// cell so the preview can say "could not read" next to it.
export function readRow(row, mapping) {
  const single = tidy(cell(row, mapping.name));
  const name = single || tidy(`${cell(row, mapping.first)} ${cell(row, mapping.last)}`);
  const phone = cell(row, mapping.phone);
  const email = cell(row, mapping.email);
  const dateText = cell(row, mapping.lastSeen);
  return {
    name,
    phone: phone.replace(/\D/g, '').length >= 7 ? phone : '',
    email: /^[^\s@]+@[^\s@]+$/.test(email) ? email : '',
    lastSeen: parseLooseDate(dateText),
    dateText,
  };
}

// rows[0] is the header row; everything after it is data.
export function readRows(rows, mapping) {
  return rows.slice(1).map((row) => readRow(row, mapping));
}
