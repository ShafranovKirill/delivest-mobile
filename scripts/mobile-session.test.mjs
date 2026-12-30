import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

function fixture(request, stored = new Map()) {
  function load(name, dependencies) {
    const source = readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
    const {outputText} = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const exports = {};
    runInNewContext(outputText, {exports, require: (id) => dependencies[id]}, {filename: name});
    return exports;
  }

  let rotation = 0;
  const device = {
    read: async (key) => stored.get(key) ?? null,
    write: async (key, value) => (value === null ? stored.delete(key) : stored.set(key, value)),
    uuid: async () => `rotation-${++rotation}`,
  };
  const mobileHttp = load('mobileHttp', {});
  const platform = {device};
  const sessionStorage = load('sessionStorage', {'./platform/mobileDevice': platform, './mobileHttp': mobileHttp});
  const diagnosticsApi = load('diagnosticsApi', {
    './mobileLinks': {}, './platform/mobileDevice': platform, './mobileHttp': mobileHttp, './sessionStorage': sessionStorage,
  });
  const {mobileSession} = load('mobileSession', {'./mobileHttp': mobileHttp, './platform/mobileDevice': platform, './sessionStorage': sessionStorage});
  const cleared = [];
  const auth = mobileSession(
    (options) => request(options, diagnosticsApi.ApiError),
    'session',
    async (id) => {
      cleared.push(id);
    },
  );
  return {auth, stored, cleared};
}

const first = {access_token: 'access-1', refresh_token: 'refresh-1', client: {id: 'guest'}};
const second = {access_token: 'access-2', refresh_token: 'refresh-2', client: {id: 'guest'}};

test('parallel 401s share one rotation and only safe requests repeat', async () => {
  let refreshRequests = 0;
  const calls = [];
  const {auth} = fixture(async (options, ApiError) => {
    if (options.path === '/client/mobile/auth/refresh') {
      refreshRequests++;
      assert.equal(options.body.refresh_token, first.refresh_token);
      return {data: second};
    }
    calls.push([options.method ?? 'GET', options.access]);
    if (options.access === first.access_token) throw new ApiError(401);
    return options.access;
  });

  await auth.signIn(first);
  const responses = await Promise.allSettled([
    auth.request({path: '/client/me'}),
    auth.request({path: '/client/orders'}),
    auth.request({path: '/client/orders', method: 'POST'}),
  ]);

  assert.equal(refreshRequests, 1);
  assert.deepEqual(
    responses.map((result) => result.status),
    ['fulfilled', 'fulfilled', 'rejected'],
  );
  assert.deepEqual(calls, [
    ['GET', 'access-1'],
    ['GET', 'access-1'],
    ['POST', 'access-1'],
    ['GET', 'access-2'],
    ['GET', 'access-2'],
  ]);
});

test('retry after a lost refresh response keeps the rotation ID', async () => {
  const rotations = [];
  const {auth, cleared} = fixture(async (options) => {
    rotations.push(options.body.rotation_id);
    if (rotations.length === 1) throw new Error('offline');
    return {data: second};
  });

  await auth.signIn(first);
  await assert.rejects(auth.restore(), /offline/);
  assert.equal((await auth.restore()).access_token, second.access_token);
  assert.deepEqual(rotations, ['rotation-1', 'rotation-1']);
  assert.deepEqual(cleared, []);
});

test('offline logout hides the session and retries the persisted revocation', async () => {
  const logoutTokens = [];
  const {auth, cleared, stored} = fixture(async (options) => {
    assert.equal(options.path, '/client/mobile/auth/logout');
    logoutTokens.push(options.body.refresh_token);
    if (logoutTokens.length === 1) throw new Error('offline');
  });

  await auth.signIn(first);
  await assert.rejects(auth.signOut(), /offline/);
  assert.deepEqual(cleared, ['guest']);
  assert.equal(JSON.parse(stored.get('session')).logout, true);
  await assert.rejects(auth.request({path: '/client/me'}), /401/);
  assert.equal(await auth.restore(), null);
  assert.deepEqual(logoutTokens, ['refresh-1', 'refresh-1']);
  assert.equal(stored.has('session'), false);
});

test('server revocation clears the active guest once across simultaneous 401s', async () => {
  const {auth, cleared, stored} = fixture(async (_options, ApiError) => {
    throw new ApiError(401);
  });

  await auth.signIn(first);
  await Promise.allSettled([auth.request({path: '/client/me'}), auth.request({path: '/client/orders'})]);
  assert.deepEqual(cleared, ['guest']);
  assert.equal(stored.has('session'), false);
});

test('process restart after tapping logout does not restore an in-flight rotation', async () => {
  let releaseRefresh;
  let refreshStarted;
  const started = new Promise((resolve) => {
    refreshStarted = resolve;
  });
  const blocked = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const {auth, stored} = fixture(async (options) => {
    if (options.path === '/client/mobile/auth/refresh') {
      refreshStarted();
      await blocked;
      return {data: second};
    }
    assert.equal(options.path, '/client/mobile/auth/logout');
  });

  await auth.signIn(first);
  const refreshing = auth.restore();
  await started;
  const signingOut = auth.signOut();
  assert.ok(stored.has('session/logout'));

  const restarted = fixture(async (options) => {
    assert.equal(options.path, '/client/mobile/auth/logout');
    assert.equal(options.body.refresh_token, first.refresh_token);
  }, new Map(stored));
  assert.equal(await restarted.auth.restore(), null);
  assert.deepEqual(restarted.cleared, ['guest']);
  assert.equal(restarted.stored.has('session/logout'), false);

  releaseRefresh();
  await refreshing;
  await signingOut;
  assert.equal(stored.has('session'), false);
});

test('cold cache can identify an owner offline without authorizing requests or exposing a logged-out owner', async () => {
  const {auth, stored} = fixture(async () => { throw new Error('offline'); });
  stored.set('session', JSON.stringify({clientId: 'cached-owner', refresh: 'unused-token'}));
  assert.equal(await auth.storedOwner(), 'cached-owner');
  await assert.rejects(auth.request({path: '/client/orders'}), /401/);
  await assert.rejects(auth.restore(), /offline/);
  assert.equal(await auth.storedOwner(), 'cached-owner');
  stored.set('session/logout', '{}');
  assert.equal(await auth.storedOwner(), null);
});
