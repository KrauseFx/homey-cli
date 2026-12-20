'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const AthomCloudAPI = require('homey-api/lib/AthomCloudAPI');
const HomeyAPIV2 = require('homey-api/lib/HomeyAPI/HomeyAPIV2');
const { FileStorageAdapter } = require('../src/homey/storage');

// Fake identities and responses only. These tests never read credentials or use the network.
async function mockHomey({ id = 'test-homey-selected', cached = false } = {}) {
  const store = new AthomCloudAPI.StorageAdapterMemory();
  await store.set(cached ? {
    ['homey-' + id]: { token: 'fake-session-token', session: { id: 'fake-session' } },
  } : {});
  const cloud = new AthomCloudAPI({
    clientId: 'test-client', clientSecret: 'test-secret', store, autoRefreshTokens: false,
  });
  const requests = [];
  cloud.onCallRequestExecute = async ({ request }) => {
    requests.push(request);
    return new Response(JSON.stringify('fake-delegation-token'), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  };
  const homey = new HomeyAPIV2({
    api: cloud, properties: { _id: id }, baseUrl: 'http://homey.test', strategy: [],
  });
  homey.call = async ({ path: requestPath, body }) => {
    if (requestPath === '/api/manager/users/login') {
      assert.equal(body.token, 'fake-delegation-token');
      return 'fake-session-token';
    }
    assert.equal(requestPath, '/api/manager/sessions/session/me');
    return { id: 'fake-session' };
  };
  return { homey, store, requests };
}

for (const id of ['test-homey-selected', 'test-homey-other']) {
  test('fresh legacy Homey sign-in serializes the selected homeyId: ' + id, async () => {
    const { homey, store, requests } = await mockHomey({ id });
    await homey.login();
    assert.equal(requests.length, 1);
    const url = new URL(requests[0].url);
    assert.equal(requests[0].method, 'POST');
    assert.equal(url.pathname, '/delegation/token');
    assert.equal(url.searchParams.get('audience'), 'homey');
    assert.equal(url.searchParams.get('homeyId'), id);
    const saved = await store.get();
    assert.equal(saved['homey-' + id].token, 'fake-session-token');
    assert.deepEqual(saved['homey-' + id].session, { id: 'fake-session' });
  });
}

test('missing Homey ID rejects before requesting any delegation token', async () => {
  const { homey, requests } = await mockHomey({ id: null });
  await assert.rejects(homey.login(), /Missing Homey ID/);
  assert.equal(requests.length, 0);
});

test('an existing cached Homey session is preserved and does not prove fresh binding', async () => {
  const { homey, store, requests } = await mockHomey({ cached: true });
  const before = await store.get();
  await homey.login();
  assert.equal(requests.length, 0);
  assert.deepEqual(await store.get(), before);
});

test('FileStorageAdapter still supports SDK OAuth and per-Homey session storage', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homey-cli-storage-test-'));
  const previousConfigHome = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  t.after(() => {
    if (previousConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousConfigHome;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const adapter = new FileStorageAdapter({ filePath: path.join(dir, 'credentials.json') });
  assert.deepEqual(await adapter.get(), {});
  const cloud = new AthomCloudAPI({
    clientId: 'test-client', clientSecret: 'test-secret', store: adapter,
  });
  const oauth = { access_token: 'fake-access', refresh_token: 'fake-refresh' };
  await cloud.__setStore({ token: oauth, user: { homeys: [] } });
  const homey = new HomeyAPIV2({ api: cloud, properties: { _id: 'test-homey' } });
  await homey.__setStore({ token: 'fake-session-token', session: { id: 'fake-session' } });
  const saved = await adapter.get();
  assert.deepEqual(saved.token, oauth);
  assert.deepEqual(saved.user, { homeys: [] });
  assert.deepEqual(saved['homey-test-homey'], {
    token: 'fake-session-token', session: { id: 'fake-session' },
  });
  assert.equal(fs.existsSync(path.join(dir, 'credentials.json.tmp')), false);
});
