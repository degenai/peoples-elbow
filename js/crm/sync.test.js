import test from 'node:test';
import assert from 'node:assert/strict';
import { createSync } from './sync.js';

// sync.js caches its Drive file id in localStorage. Node has no localStorage of
// its own here, so each test installs a small Map-backed one and removes it after.
function withLocalStorage(fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map();
  const fake = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true, writable: true });
  return Promise.resolve(fn(map)).finally(() => {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete globalThis.localStorage;
  });
}

const fakeStore = () => ({ subscribe() {}, exportData: () => ({ ok: 1 }), mergeRemote() {} });
const fakeAuth = () => ({ getToken: () => 'token', isAuthed: () => true, invalidate() {} });
const fakeDrive = (fileId) => ({
  find: async () => ({ ok: true, status: 200, fileId: null }),
  create: async () => ({ ok: true, status: 200, fileId }),
  read: async () => ({ ok: true, status: 200, data: null }),
  update: async () => ({ ok: true, status: 200 }),
});

test('createSync with no fileIdKey keeps the venue key', () => withLocalStorage(async (map) => {
  const sync = createSync({ store: fakeStore(), auth: fakeAuth(), drive: fakeDrive('venue-file') });
  await sync.connect();
  assert.equal(sync.getStatus(), 'synced');
  assert.deepEqual([...map.entries()], [['leadOTron_driveFileId', 'venue-file']]);
}));

test('createSync caches the file id under the key it is given, and only that key', () => withLocalStorage(async (map) => {
  map.set('leadOTron_driveFileId', 'venue-file');
  const sync = createSync({ store: fakeStore(), auth: fakeAuth(), drive: fakeDrive('other-file'), fileIdKey: 'fixture_driveFileId' });
  await sync.connect();
  assert.equal(map.get('fixture_driveFileId'), 'other-file');
  assert.equal(map.get('leadOTron_driveFileId'), 'venue-file', 'the venue file id is untouched');
  sync.reset();
  assert.equal(map.has('fixture_driveFileId'), false);
  assert.equal(map.get('leadOTron_driveFileId'), 'venue-file', 'reset clears only its own key');
}));

test('a sync with its own key never reads the venue file id', () => withLocalStorage(async (map) => {
  map.set('leadOTron_driveFileId', 'venue-file');
  const seen = [];
  const drive = { ...fakeDrive('other-file'), read: async (id) => { seen.push(id); return { ok: true, status: 200, data: null }; } };
  const sync = createSync({ store: fakeStore(), auth: fakeAuth(), drive, fileIdKey: 'fixture_driveFileId' });
  await sync.connect();
  assert.deepEqual(seen, [], 'with no file found, it creates its own instead of reading the venue file');
  assert.equal(map.get('fixture_driveFileId'), 'other-file');
}));

test('a Drive file the store refuses is never written over', () => withLocalStorage(async (map) => {
  map.set('fixture_driveFileId', 'the-file');
  const writes = [];
  let changed = null;
  const store = { subscribe(fn) { changed = fn; }, exportData: () => ({ local: 1 }), mergeRemote: () => ({ ok: false, error: 'wrong file' }) };
  const drive = {
    find: async () => ({ ok: true, status: 200, fileId: 'the-file' }),
    read: async () => ({ ok: true, status: 200, data: { kind: 'something-else' } }),
    create: async () => { writes.push('create'); return { ok: true, status: 200, fileId: 'new' }; },
    update: async () => { writes.push('update'); return { ok: true, status: 200 }; },
  };
  const sync = createSync({ store, auth: fakeAuth(), drive, fileIdKey: 'fixture_driveFileId' });
  await sync.connect();
  assert.equal(sync.getStatus(), 'error');
  changed();              // a local edit queues a push
  await sync.flush();     // and the push is held back
  assert.deepEqual(writes, [], 'nothing was created or updated in Drive');
  assert.equal(sync.getStatus(), 'error');
}));

test('a store that merges without a verdict (the venue store) still pushes after the merge', () => withLocalStorage(async () => {
  const writes = [];
  const drive = { ...fakeDrive('x'), find: async () => ({ ok: true, status: 200, fileId: 'the-file' }), read: async () => ({ ok: true, status: 200, data: { leads: [] } }), update: async () => { writes.push('update'); return { ok: true, status: 200 }; } };
  const sync = createSync({ store: fakeStore(), auth: fakeAuth(), drive, fileIdKey: 'fixture_driveFileId' });
  await sync.connect();
  assert.deepEqual(writes, ['update']);
  assert.equal(sync.getStatus(), 'synced');
}));
