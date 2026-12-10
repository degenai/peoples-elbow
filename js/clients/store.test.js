import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStore, memoryStorage, phoneDigits, telHref, mailtoHref, normalizeEnvelope, isClientsEnvelope,
  lastAttempt, attemptsNewestFirst, isFollowUpDue, isBooked, isReached, filterClients, sortClients, OUTCOMES,
} from './store.js';
import { localYmd, addDays } from './dates.js';

// Fixtures use the demo set's fictional characters (or "Test Person") only.

// Storage that records every key it is asked about.
function recordingStorage() {
  const inner = memoryStorage();
  const keys = new Set();
  const note = (k) => { keys.add(k); return k; };
  return {
    keys,
    getItem: (k) => inner.getItem(note(k)),
    setItem: (k, v) => inner.setItem(note(k), v),
    removeItem: (k) => inner.removeItem(note(k)),
  };
}

const freshStore = () => { const storage = recordingStorage(); const store = createStore({ storage }); store.init(); return { store, storage }; };
const realStore = () => { const s = freshStore(); s.store.clearDemo(); return s; };
const envelope = (clients, activityLog = []) => ({ kind: 'clients', schemaVersion: 1, clients, activityLog });
const today = localYmd();
const isoDaysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();

test('every storage key the store touches starts with leadOTronClients_', () => {
  const { store, storage } = freshStore();
  store.createClient({ name: 'Test Person' });
  store.logActivity('Added client: Test Person');
  store.importData(envelope([{ id: 'x', name: 'Shrek' }]));
  createStore({ storage }).init();
  storage.setItem('leadOTronClients_data', '{broken');
  createStore({ storage }).init();
  assert.ok(storage.keys.size >= 3);
  for (const k of storage.keys) assert.match(k, /^leadOTronClients_/, k);
});

test('a first visit shows the demo, and the demo is never written to storage', () => {
  const { store, storage } = freshStore();
  assert.equal(store.isDemo(), true);
  assert.equal(store.getClients().length, 10);
  const id = store.getClients()[0].id;
  store.addAttempt(id, { outcome: 'voicemail' });
  store.markSeen(id);
  store.updateClient(id, { notes: 'changed' });
  store.deleteClient(store.getClients()[1].id);
  store.logActivity('nothing');
  assert.equal(store.isDemo(), true, 'playing with the demo keeps it a demo');
  assert.equal(storage.getItem('leadOTronClients_data'), null);
  assert.equal(storage.getItem('leadOTronClients_hadRealData'), null);
  assert.deepEqual(store.exportData().clients, [], 'the demo is never exported or uploaded');
});

test('the first real add clears the demo and saves only the real client', () => {
  const { store, storage } = freshStore();
  const c = store.createClient({ name: 'Test Person', phone: '(770) 555-0199' });
  assert.equal(store.isDemo(), false);
  assert.deepEqual(store.getClients().map((x) => x.name), ['Test Person']);
  assert.equal(JSON.parse(storage.getItem('leadOTronClients_data')).clients[0].id, c.id);
  assert.equal(storage.getItem('leadOTronClients_hadRealData'), '1');
  const again = createStore({ storage });
  again.init();
  assert.equal(again.isDemo(), false);
  assert.equal(again.getClients().length, 1);
});

test('a returning user with an emptied store boots empty, never demo', () => {
  const storage = memoryStorage();
  storage.setItem('leadOTronClients_hadRealData', '1');
  const store = createStore({ storage });
  store.init();
  assert.equal(store.isDemo(), false);
  assert.equal(store.getClients().length, 0);
});

test('unreadable or wrong-kind saved data is kept for recovery, not merged', () => {
  for (const raw of ['{broken', JSON.stringify({ schemaVersion: 2, leads: [{ id: 'v', name: 'Some Venue' }] })]) {
    const storage = memoryStorage();
    storage.setItem('leadOTronClients_data', raw);
    storage.setItem('leadOTronClients_hadRealData', '1');
    const store = createStore({ storage });
    store.init();
    assert.equal(store.recoveredBlob(), raw);
    assert.equal(store.getClients().length, 0);
  }
});

test('name is the only required field; edits keep the id and stamp updatedAt', () => {
  const { store } = realStore();
  assert.equal(store.createClient({ name: '   ' }), null);
  const c = store.createClient({ name: ' Hank   Hill ', where: 'Card shop', lastSeen: 'not a date', doNotContact: 'yes', address: '1 Main St', score: 9 });
  assert.equal(c.name, 'Hank Hill');
  assert.equal(c.lastSeen, '');
  assert.equal(c.doNotContact, false, 'only a real true marks do-not-contact');
  assert.equal('address' in c || 'score' in c, false, 'fields outside the client shape are never stored');
  const u = store.updateClient(c.id, { name: '', email: 'hank.hill@example.com', id: 'hijack', attempts: [1] });
  assert.equal(u.id, c.id);
  assert.equal(u.name, 'Hank Hill', 'an empty name never replaces a name');
  assert.equal(u.email, 'hank.hill@example.com');
  assert.deepEqual(u.attempts, []);
  assert.ok(u.updatedAt >= c.updatedAt);
  assert.equal(store.markSeen(c.id, '2026-12-01').lastSeen, '2026-12-01');
  assert.equal(store.deleteClient(c.id), true);
  assert.equal(store.deleteClient(c.id), false);
});

test('addAttempt takes only the seven outcomes', () => {
  const { store } = realStore();
  const c = store.createClient({ name: 'Vegeta' });
  assert.deepEqual(Object.keys(OUTCOMES), ['no-answer', 'voicemail', 'emailed', 'booked', 'call-back', 'not-now', 'wrong-number']);
  assert.equal(store.addAttempt(c.id, { outcome: 'text-message' }), null);
  assert.equal(store.addAttempt('missing', { outcome: 'booked' }), null);
  const after = store.addAttempt(c.id, { outcome: 'call-back', note: ' later ', followUp: addDays(today, 7) });
  assert.equal(after.attempts.length, 1);
  assert.deepEqual({ ...after.attempts[0], id: 'x', date: 'x' }, { id: 'x', date: 'x', outcome: 'call-back', note: 'later', followUp: addDays(today, 7) });
});

test('derived facts: last attempt, follow-up due, booked, reached', () => {
  const at = (d, outcome, followUp = '') => ({ id: `a${d}${outcome}`, date: isoDaysAgo(d), outcome, note: '', followUp });
  const c = { lastSeen: addDays(today, -200), attempts: [at(9, 'call-back', addDays(today, -2)), at(20, 'voicemail')] };
  assert.equal(lastAttempt(c).outcome, 'call-back');
  assert.deepEqual(attemptsNewestFirst(c).map((a) => a.outcome), ['call-back', 'voicemail']);
  assert.equal(isFollowUpDue(c, today), true);
  assert.equal(isFollowUpDue({ ...c, attempts: [at(9, 'call-back', addDays(today, 3))] }, today), false, 'not yet');
  assert.equal(isFollowUpDue({ ...c, attempts: [...c.attempts, at(1, 'no-answer')] }, today), false, 'a later attempt answers it');
  assert.equal(isFollowUpDue({ ...c, lastSeen: today }, today), false, 'a visit since answers it');
  assert.equal(isFollowUpDue({ ...c, attempts: [at(9, 'call-back', today)] }, today), true, 'due on the day itself');
  assert.equal(isReached(c), true);
  assert.equal(isReached({ attempts: [at(3, 'voicemail'), at(5, 'no-answer'), at(6, 'emailed'), at(7, 'wrong-number')] }), false);
  const booked = { lastSeen: addDays(today, -150), attempts: [at(2, 'booked')] };
  assert.equal(isBooked(booked), true);
  assert.equal(isBooked({ ...booked, lastSeen: today }), false, 'they came in: no longer just booked');
  assert.equal(isBooked({ ...booked, lastSeen: '' }), true);
  assert.equal(isBooked({ ...booked, attempts: [at(2, 'booked'), at(1, 'not-now')] }), false);
});

test('filters: do-not-contact hidden unless asked for; status, months and search', () => {
  const { store } = freshStore(); // the demo set is a good spread of states
  const all = store.getClients();
  const names = (list) => list.map((c) => c.name).sort();
  assert.ok(!names(filterClients(all, {}, today)).includes('Ron Swanson'));
  assert.deepEqual(names(filterClients(all, { show: 'dnc' }, today)), ['Ron Swanson']);
  assert.deepEqual(names(filterClients(all, { show: 'booked' }, today)), ['Leslie Knope']);
  assert.deepEqual(names(filterClients(all, { show: 'due' }, today)), ['Ellen Ripley']);
  const notReached = names(filterClients(all, { show: 'not-reached' }, today));
  assert.ok(notReached.includes('Samwise Gamgee') && notReached.includes('Bruce Wayne'));
  assert.ok(!notReached.includes('Leslie Knope') && !notReached.includes('Vegeta'));
  const year = names(filterClients(all, { notSeen: 12 }, today));
  assert.ok(year.includes('Hank Hill') && year.includes('Samwise Gamgee'), 'no visit on record counts as not seen');
  assert.ok(!year.includes('Dana Scully') && !year.includes('Ron Swanson'));
  assert.deepEqual(names(filterClients(all, { query: 'propane' }, today)), ['Hank Hill']);
  assert.deepEqual(names(filterClients(all, { query: '5550110' }, today)), ['Dana Scully']);
  assert.deepEqual(names(filterClients(all, { query: 'SHREK@EXAMPLE' }, today)), ['Shrek']);
  assert.deepEqual(names(filterClients(all, { query: 'card shop' }, today)), ['Hank Hill', 'Vegeta']);
});

test('sorting: longest since seen first, no visit on record last', () => {
  const list = [
    { name: 'Shrek', lastSeen: '2026-01-01' },
    { name: 'Samwise Gamgee', lastSeen: '' },
    { name: 'Dana Scully', lastSeen: '2026-10-01' },
    { name: 'Hank Hill', lastSeen: '2025-06-01' },
  ];
  assert.deepEqual(sortClients(list).map((c) => c.name), ['Hank Hill', 'Shrek', 'Dana Scully', 'Samwise Gamgee']);
  assert.deepEqual(sortClients(list, 'recent').map((c) => c.name), ['Dana Scully', 'Shrek', 'Hank Hill', 'Samwise Gamgee']);
  assert.deepEqual(sortClients(list, 'name').map((c) => c.name), ['Dana Scully', 'Hank Hill', 'Samwise Gamgee', 'Shrek']);
});

test('wrong-file guard: import and remote merge refuse anything that is not a clients file, and change nothing', () => {
  const venue = { schemaVersion: 2, leads: [{ id: 'v1', name: 'Some Venue', address: '1 Main St' }], activityLog: [] };
  const shapes = [venue, { ...venue, kind: 'venue' }, { kind: 'clients', leads: [], clients: [] }, { clients: [] }, null, [], 'clients'];
  const { store, storage } = realStore();
  store.createClient({ name: 'Marge Simpson' });
  const before = storage.getItem('leadOTronClients_data');
  let emits = 0;
  store.subscribe(() => { emits++; });
  for (const shape of shapes) {
    assert.equal(isClientsEnvelope(shape), false);
    assert.equal(store.importData(shape).ok, false);
    assert.equal(store.mergeRemote(shape).ok, false);
  }
  assert.equal(emits, 0);
  assert.equal(storage.getItem('leadOTronClients_data'), before);

  const demo = freshStore();
  assert.equal(demo.store.mergeRemote(venue).ok, false);
  assert.equal(demo.store.isDemo(), true, 'a refused file does not even clear the demo');
});

test('JSON import merges and never replaces', () => {
  const { store } = realStore();
  const kept = store.createClient({ name: 'Bruce Wayne' });
  const res = store.importData(envelope([{ id: 'imp1', name: 'Shrek', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }]));
  assert.deepEqual({ ok: res.ok, added: res.added, updated: res.updated }, { ok: true, added: 1, updated: 0 });
  assert.deepEqual(store.getClients().map((c) => c.name).sort(), ['Bruce Wayne', 'Shrek']);
  assert.ok(store.getClient(kept.id));
});

test('Drive merge: last write wins per client, attempts unioned by id, logs unioned and capped at 100', () => {
  const { store } = realStore();
  const old = '2026-01-01T00:00:00.000Z';
  const newer = '2026-02-01T00:00:00.000Z';
  const att = (id, outcome) => ({ id, date: old, outcome, note: '', followUp: '' });
  const log = (n, tag) => Array.from({ length: n }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), message: `${tag} ${i}` }));
  store.importData(envelope([
    { id: 'a', name: 'Leslie Knope', notes: 'local', updatedAt: old, attempts: [att('a1', 'voicemail')] },
    { id: 'b', name: 'Ron Swanson', notes: 'local wins', updatedAt: newer, attempts: [] },
  ], log(70, 'local')));
  const res = store.mergeRemote(envelope([
    { id: 'a', name: 'Leslie Knope', notes: 'remote wins', updatedAt: newer, attempts: [att('a2', 'booked')] },
    { id: 'b', name: 'Ron Swanson', notes: 'remote', updatedAt: old, attempts: [att('b1', 'not-now')] },
    { id: 'c', name: 'Samwise Gamgee', updatedAt: old },
  ], log(70, 'remote')));
  assert.deepEqual(res, { ok: true });
  assert.equal(store.getClient('a').notes, 'remote wins');
  assert.deepEqual(store.getClient('a').attempts.map((x) => x.id).sort(), ['a1', 'a2']);
  assert.equal(store.getClient('b').notes, 'local wins');
  assert.deepEqual(store.getClient('b').attempts.map((x) => x.id), ['b1']);
  assert.ok(store.getClient('c'));
  assert.equal(store.getActivityLog().length, 100);
});

test('normalising drops attempts with a bad outcome or date and fields outside the shape', () => {
  const res = normalizeEnvelope(envelope([{ id: 'z', name: 'Shrek', coords: { lat: 1 }, totalScore: 9,
    attempts: [{ id: 'ok', date: '2026-03-01T10:00:00Z', outcome: 'emailed' }, { id: 'bad', date: 'yesterday', outcome: 'emailed' }, { id: 'txt', date: '2026-03-01T10:00:00Z', outcome: 'text' }] }]));
  assert.equal(res.ok, true);
  const [c] = res.data.clients;
  assert.deepEqual(Object.keys(c).sort(), ['attempts', 'createdAt', 'doNotContact', 'email', 'id', 'lastSeen', 'name', 'notes', 'phone', 'updatedAt', 'where']);
  assert.deepEqual(c.attempts.map((a) => a.id), ['ok']);
});

test('spreadsheet merge: match by phone, then email, then name; fill empties; lastSeen only forward; never delete', () => {
  const { store } = freshStore();
  assert.deepEqual(store.mergeImportedRows([{ name: '', phone: '7705550101' }]), { ok: true, added: 0, updated: 0, skipped: 1 });
  assert.equal(store.isDemo(), true, 'a file with no usable rows changes nothing');

  const res0 = store.mergeImportedRows([{ name: 'Bruce Wayne', phone: '(770) 555-0101', lastSeen: '2026-06-01' }]);
  assert.equal(res0.added, 1);
  assert.equal(store.isDemo(), false, 'a real import clears the demo first');
  assert.equal(store.getClients().length, 1, 'demo people are never matched or kept');
  store.createClient({ name: 'Leslie Knope', email: 'Leslie.Knope@Example.com', lastSeen: '2026-08-01', phone: '' });
  store.createClient({ name: 'Marge Simpson', notes: 'Weekday mornings only.' });

  const res = store.mergeImportedRows([
    { name: 'B. Wayne', phone: '+1 770-555-0101', email: 'bruce.wayne@example.com', lastSeen: '2026-03-01' },
    { name: 'Leslie K', phone: '770 555 0102', email: 'leslie.knope@example.com', lastSeen: '2026-09-01' },
    { name: 'marge  simpson', email: 'marge.simpson@example.com', lastSeen: '' },
    { name: 'Shrek', lastSeen: '2026-07-04' },
    { name: 'Bruce Wayne', phone: '7705550101', lastSeen: '' },
    { name: '', email: 'nobody@example.com' },
  ]);
  assert.deepEqual(res, { ok: true, added: 1, updated: 3, skipped: 2 });
  const by = (n) => store.getClients().find((c) => c.name === n);
  assert.equal(by('Bruce Wayne').lastSeen, '2026-06-01', 'an older file date never moves lastSeen back');
  assert.equal(by('Bruce Wayne').email, 'bruce.wayne@example.com');
  assert.equal(by('Bruce Wayne').phone, '(770) 555-0101');
  assert.equal(by('Leslie Knope').phone, '770 555 0102', 'an empty field is filled');
  assert.equal(by('Leslie Knope').email, 'Leslie.Knope@Example.com', 'a filled field is kept as it was');
  assert.equal(by('Leslie Knope').lastSeen, '2026-09-01');
  assert.equal(by('Marge Simpson').email, 'marge.simpson@example.com');
  assert.equal(by('Marge Simpson').notes, 'Weekday mornings only.');
  assert.equal(by('Shrek').lastSeen, '2026-07-04');
  assert.equal(store.getClients().length, 4);
});

test('phone and link helpers: tel: is digits and + only, mailto: is encoded', () => {
  assert.equal(phoneDigits('+1 (770) 555-0101'), '7705550101');
  assert.equal(phoneDigits('770-555-0101'), '7705550101');
  assert.equal(telHref('(770) 555-0101'), 'tel:7705550101');
  assert.equal(telHref('+44 20 7946 0958'), 'tel:+442079460958');
  assert.equal(telHref('javascript:alert(1)//7705550101'), 'tel:17705550101');
  assert.equal(telHref('555'), '');
  assert.equal(telHref(''), '');
  assert.equal(mailtoHref('dana.scully@example.com'), 'mailto:dana.scully%40example.com');
  assert.equal(mailtoHref('x@example.com?cc=y&body=hi'), 'mailto:x%40example.com%3Fcc%3Dy%26body%3Dhi');
  assert.equal(mailtoHref('x@example.com?cc=a@b.c'), '', 'two @ signs is not one address');
  assert.equal(mailtoHref('not an email'), '');
});

test('the activity log caps at 100, newest first, and is off while the demo shows', () => {
  const { store } = realStore();
  for (let i = 0; i < 120; i++) store.logActivity(`entry ${i}`);
  const log = store.getActivityLog();
  assert.equal(log.length, 100);
  assert.ok(log[0].timestamp >= log[99].timestamp);
  const demo = freshStore();
  demo.store.logActivity('ignored');
  assert.deepEqual(demo.store.getActivityLog(), []);
});

test('getters hand out copies: changing one never changes the store', () => {
  const { store } = realStore();
  const c = store.createClient({ name: 'Test Person' });
  const copy = store.getClient(c.id);
  copy.name = 'Changed';
  store.getClients()[0].attempts.push({});
  assert.equal(store.getClient(c.id).name, 'Test Person');
  assert.deepEqual(store.getClient(c.id).attempts, []);
});
