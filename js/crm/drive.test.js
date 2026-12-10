import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrive, Drive } from './drive.js';

// A recording fetch: answers like Drive would and keeps every request it saw.
// No network: the real fetch is swapped out for the length of each test.
function withFakeFetch(fn) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ files: [{ id: 'file-1' }], id: 'file-2' }), { status: 200 });
  };
  return Promise.resolve(fn(calls)).finally(() => { globalThis.fetch = original; });
}

const findName = (call) => decodeURIComponent(new URL(call.url).searchParams.get('q'));

test('the default Drive keeps the venue file name', () => withFakeFetch(async (calls) => {
  const found = await Drive.find('token');
  assert.deepEqual(found, { ok: true, status: 200, fileId: 'file-1' });
  assert.equal(findName(calls[0]), "name='peoples-elbow-crm.json' and trashed=false");
}));

test('createDrive finds and creates only its own file name', () => withFakeFetch(async (calls) => {
  const drive = createDrive('peoples-elbow-clients.json');
  await drive.find('token');
  assert.equal(findName(calls[0]), "name='peoples-elbow-clients.json' and trashed=false");
  const created = await drive.create({ kind: 'clients', clients: [] }, 'token');
  assert.equal(created.fileId, 'file-2');
  const metadata = JSON.parse(await calls[1].init.body.get('metadata').text());
  assert.deepEqual(metadata, { name: 'peoples-elbow-clients.json', mimeType: 'application/json' });
  assert.ok(!calls.some((c) => c.url.includes('peoples-elbow-crm.json')), 'never touches the venue file');
}));

test('two drives built from different names never share a query', () => withFakeFetch(async (calls) => {
  await createDrive('peoples-elbow-clients.json').find('t');
  await Drive.find('t');
  assert.notEqual(findName(calls[0]), findName(calls[1]));
}));

test('createDrive refuses a name that could change the Drive query', () => {
  for (const bad of ["x' or name='peoples-elbow-crm.json", '', 'notes.txt', null]) {
    assert.throws(() => createDrive(bad), /plain \.json file name/);
  }
});
