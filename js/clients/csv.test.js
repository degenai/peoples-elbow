import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, detectMapping, normHeader, readRow, readRows, FIELDS } from './csv.js';
import { createStore, memoryStorage } from './store.js';

// Fixtures use the demo set's fictional characters (or "Test Person") only.

test('parseCsv handles quotes, escaped quotes, commas and line breaks inside quotes', () => {
  const text = 'Name,Notes,Phone\n"Wayne, Bruce","Says ""hi""\nthen leaves",770-555-0101\nShrek,,\n';
  assert.deepEqual(parseCsv(text), [
    ['Name', 'Notes', 'Phone'],
    ['Wayne, Bruce', 'Says "hi"\nthen leaves', '770-555-0101'],
    ['Shrek', '', ''],
  ]);
});

test('parseCsv strips a byte-order mark and reads CRLF line ends', () => {
  const text = '﻿First Name,Last Name\r\nLeslie,Knope\r\nRon,Swanson\r\n';
  const rows = parseCsv(text);
  assert.deepEqual(rows[0], ['First Name', 'Last Name']);
  assert.deepEqual(rows.slice(1), [['Leslie', 'Knope'], ['Ron', 'Swanson']]);
});

test('parseCsv drops blank lines, keeps a last line with no newline, and a quote mid-field is literal', () => {
  assert.deepEqual(parseCsv('a,b\r\n\r\n,\r\nTest Person,5\'10"'), [['a', 'b'], ['Test Person', '5\'10"']]);
  assert.deepEqual(parseCsv(''), []);
});

test('detectMapping reads a Square customer export', () => {
  const headers = ['Reference ID', 'First Name', 'Last Name', 'Email Address', 'Phone Number', 'Nickname', 'Company Name', 'Street Address 1', 'Birthday', 'Last Visit', 'Total Spend', 'Transaction Count'];
  assert.deepEqual(detectMapping(headers), { name: -1, first: 1, last: 2, phone: 4, email: 3, lastSeen: 9 });
  assert.deepEqual(detectMapping(['Given Name', 'Surname', 'Email Address', 'Phone Number', 'Last Visit']),
    { name: -1, first: 0, last: 1, phone: 3, email: 2, lastSeen: 4 });
});

test('detectMapping takes one Name column and the synonyms, case-blind, ignoring spaces, underscores and hyphens', () => {
  assert.equal(normHeader(' Last_Visit-Date '), 'lastvisitdate');
  const m = detectMapping(['CLIENT', 'Mobile', 'E-mail', 'last appointment']);
  assert.deepEqual(m, { name: 0, first: -1, last: -1, phone: 1, email: 2, lastSeen: 3 });
  for (const h of ['name', 'Full Name', 'customer_name', 'client']) assert.equal(detectMapping([h]).name, 0, h);
  for (const h of ['first', 'FirstName', 'given name']) assert.equal(detectMapping([h]).first, 0, h);
  for (const h of ['last', 'last-name', 'Surname', 'family name']) assert.equal(detectMapping([h]).last, 0, h);
  for (const h of ['phone', 'Phone Number', 'mobile', 'cell']) assert.equal(detectMapping([h]).phone, 0, h);
  for (const h of ['email', 'Email Address']) assert.equal(detectMapping([h]).email, 0, h);
  for (const h of ['last_seen', 'Last Seen', 'last visit', 'Last Visit Date', 'last appointment']) assert.equal(detectMapping([h]).lastSeen, 0, h);
});

test('detectMapping never mistakes a near-miss header for a field', () => {
  const m = detectMapping(['first_seen', 'last_length', 'days_since', 'visits', 'note', 'notes', 'address', 'birthday', 'phone_2_type']);
  assert.deepEqual(m, { name: -1, first: -1, last: -1, phone: -1, email: -1, lastSeen: -1 });
});

test('readRow builds the name, cleans phone and email, and reads the date', () => {
  const mapping = { name: -1, first: 0, last: 1, phone: 2, email: 3, lastSeen: 4 };
  assert.deepEqual(readRow([' Hank ', 'Hill ', '(770) 555-0106', 'hank.hill@example.com', '3/3/2026'], mapping),
    { name: 'Hank Hill', phone: '(770) 555-0106', email: 'hank.hill@example.com', lastSeen: '2026-03-03', dateText: '3/3/2026' });
  assert.deepEqual(readRow(['Vegeta', '', 'n/a', 'not an email', 'whenever'], mapping),
    { name: 'Vegeta', phone: '', email: '', lastSeen: '', dateText: 'whenever' });
  assert.equal(readRow(['Shrek'], { ...mapping, name: 0, first: -1, last: -1 }).name, 'Shrek');
});

test('only the four mapped fields ever come out of a row', () => {
  const rows = parseCsv('Name,Phone,Email,Last Visit,Total Spend,Street Address,Birthday,Notes\nMarge Simpson,770-555-0107,marge.simpson@example.com,2026-04-01,900,742 Evergreen,1/1/1980,secret\n');
  const [row] = readRows(rows, detectMapping(rows[0]));
  assert.deepEqual(Object.keys(row).sort(), ['dateText', 'email', 'lastSeen', 'name', 'phone']);
  assert.ok(!JSON.stringify(row).includes('Evergreen') && !JSON.stringify(row).includes('secret') && !JSON.stringify(row).includes('900'));
  assert.deepEqual(FIELDS.map((f) => f.key), ['name', 'first', 'last', 'phone', 'email', 'lastSeen']);
});

// The owner's first file: a BOM and these exact lower-case headers (no data was
// shared; the two rows below are fictional demo characters).
const OWNER_HEADERS = 'group,first,last,phone,email,last_seen,days_since,visits,last_length,first_seen,upcoming,source,note';

test('the owner export header row maps first, last, phone, email and last_seen, and nothing else', () => {
  const text = '﻿' + OWNER_HEADERS + '\r\n'
    + 'Regulars,Ellen,Ripley,(770) 555-0104,ellen.ripley@example.com,2026-11-02,38,12,60,2024-01-15,2026-12-20,Square,cargo run\r\n'
    + 'Walk-ins,Dana,Scully,770.555.0110,dana.scully@example.com,9/14/2026,87,3,30,2025-06-01,,Referral,"asks for evidence, politely"\r\n';
  const rows = parseCsv(text);
  assert.equal(rows[0][0], 'group', 'the BOM is gone from the first header');
  const mapping = detectMapping(rows[0]);
  assert.deepEqual(mapping, { name: -1, first: 1, last: 2, phone: 3, email: 4, lastSeen: 5 });
  assert.notEqual(mapping.lastSeen, rows[0].indexOf('first_seen'), 'first_seen is never the last-visit column');

  const read = readRows(rows, mapping);
  assert.deepEqual(read.map(({ dateText, ...r }) => r), [
    { name: 'Ellen Ripley', phone: '(770) 555-0104', email: 'ellen.ripley@example.com', lastSeen: '2026-11-02' },
    { name: 'Dana Scully', phone: '770.555.0110', email: 'dana.scully@example.com', lastSeen: '2026-09-14' },
  ]);

  // Merge into a store that already knows Dana Scully (older visit, no email).
  const storage = memoryStorage();
  const store = createStore({ storage });
  store.init();
  const dana = store.createClient({ name: 'Dana Scully', phone: '(770) 555-0110', lastSeen: '2026-05-01', notes: 'Prefers email.' });
  const res = store.mergeImportedRows(read);
  assert.deepEqual(res, { ok: true, added: 1, updated: 1, skipped: 0 });
  const after = store.getClient(dana.id);
  assert.equal(after.lastSeen, '2026-09-14');
  assert.equal(after.email, 'dana.scully@example.com');
  assert.equal(after.phone, '(770) 555-0110', 'a non-empty field is never overwritten');
  assert.equal(after.notes, 'Prefers email.');
  const ellen = store.getClients().find((c) => c.name === 'Ellen Ripley');
  assert.equal(ellen.lastSeen, '2026-11-02');
  assert.equal(ellen.notes, '', 'the note column is not mapped');
  const saved = storage.getItem('leadOTronClients_data');
  for (const ignored of ['Regulars', 'Walk-ins', 'Square', 'Referral', 'cargo run', 'evidence', '2024-01-15', '2026-12-20']) {
    assert.ok(!saved.includes(ignored), ignored + ' must never be stored');
  }
});
