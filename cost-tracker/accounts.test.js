import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { registerAccounts } from './accounts.js';
import { createWorker } from './worker.js';
function apply(ctx) {
  const worker = createWorker();
  ctx.effect(() => () => worker.close());
  registerAccounts(ctx, worker);
}

function setup(t) {
  const old = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = path.resolve('Mock Local App Data');
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = () => child.emit('exit');
  const workerCalls = [];
  child.stdin.on('data', (line) => {
    const { id, ...payload } = JSON.parse(line);
    workerCalls.push(payload);
    const result = payload.action === 'reveal' ? { key: 'mock-local-key' } : { active: 'primary' };
    child.stdout.write(`${JSON.stringify({ id, result })}\n`);
  });
  t.mock.method(childProcess, 'spawn', () => child);

  const browserPeer = { id: 'browser-peer', principal: { kind: 'owner' }, signal: new AbortController().signal };
  const connection = { browserPeer, admit: t.mock.fn(() => ({ peer: browserPeer })) };
  const disposers = [];
  let route;
  apply({
    connection,
    webServer: {
      getOrigin: () => 'http://127.0.0.1:9000',
      register: (registered) => { route = registered; return () => { route = null; }; },
    },
    effect: (effect) => disposers.push(effect()),
  });
  t.after(() => {
    for (const dispose of disposers.reverse()) dispose();
    child.emit('exit');
    child.stdin.destroy();
    child.stdout.destroy();
    if (old === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = old;
  });
  assert.equal(route.path, '/api/model-cost-quota');
  assert.equal(route.kind, 'exact');
  assert.deepEqual(workerCalls, []);

  async function call({ action = 'status', method = 'POST', headers = {}, socket = {} } = {}) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ action }))]), {
      method,
      headers: { 'content-type': 'application/json', 'x-model-cost-quota-request': '1', host: '127.0.0.1:9000', ...headers },
      socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', ...socket },
    });
    const res = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = JSON.parse(body); },
    };
    await route.handler(req, res);
    return res;
  }
  return { call, connection, browserPeer, workerCalls };
}

const sameOrigin = { origin: 'http://127.0.0.1:9000', 'sec-fetch-site': 'same-origin' };

test('Desktop forwarding without browser metadata and normal same-origin browser POST both reach the worker', async (t) => {
  const { call, workerCalls, connection } = setup(t);
  const desktop = await call();
  const browser = await call({ headers: sameOrigin });
  assert.equal(desktop.status, 200);
  assert.equal(browser.status, 200);
  assert.deepEqual(desktop.body, { result: { active: 'primary' } });
  assert.deepEqual(browser.body, desktop.body);
  assert.deepEqual(workerCalls, [{ action: 'status' }, { action: 'status' }]);
  assert.equal(connection.admit.mock.callCount(), 2);

  for (const action of ['models', 'reveal']) assert.equal((await call({ action })).status, 400);
  assert.equal(desktop.headers['Cache-Control'], 'no-store, no-transform');
});

test('the plugin marker never substitutes for an admitted, live browser owner peer', async (t) => {
  const { call, connection, browserPeer, workerCalls } = setup(t);
  for (const [admission, expectedStatus] of [
    [{ rejection: 401 }, 401],
    [{ rejection: 403 }, 403],
    [{ peer: { ...browserPeer, id: 'separate-owner-api-peer' } }, 200],
    [{ peer: { ...browserPeer, principal: { kind: 'other' } } }, 403],
    [{ peer: { ...browserPeer, signal: AbortSignal.abort() } }, 403],
  ]) {
    connection.admit.mock.mockImplementationOnce(() => admission);
    const result = await call();
    assert.equal(result.status, expectedStatus);
    if (expectedStatus !== 200) assert.equal(result.body.error.code, 'local_owner_required');
  }
  assert.deepEqual(workerCalls, [{ action: 'status' }]);
});

test('cross-origin metadata, missing marker, non-loopback hosts or sockets never reach admission', async (t) => {
  const { call, connection, workerCalls } = setup(t);
  for (const options of [
    { headers: { ...sameOrigin, origin: 'http://localhost:9000' } },
    { headers: { ...sameOrigin, origin: 'null' } },
    { headers: { ...sameOrigin, 'sec-fetch-site': 'same-site' } },
    { headers: { 'sec-fetch-site': 'cross-site' } },
    { headers: { 'sec-fetch-site': 'same-origin' } },
    { headers: { ...sameOrigin, 'x-model-cost-quota-request': undefined } },
    { headers: { 'x-model-cost-quota-request': ['1', '1'] } },
    { headers: { host: 'trusted.example:9000' } },
    { socket: { remoteAddress: '192.0.2.1' } },
    { socket: { localAddress: '0.0.0.0' } },
  ]) assert.equal((await call(options)).status, 403);
  assert.equal(connection.admit.mock.callCount(), 0);
  assert.deepEqual(workerCalls, []);
});

test('preflight and non-JSON requests are not granted CORS or sent to the worker', async (t) => {
  const { call, workerCalls } = setup(t);
  const preflight = await call({ method: 'OPTIONS', headers: {
    origin: 'https://foreign.example', 'access-control-request-method': 'POST',
    'access-control-request-headers': 'content-type,x-model-cost-quota-request', 'x-model-cost-quota-request': undefined,
  } });
  assert.equal(preflight.status, 403);
  assert.ok(Object.keys(preflight.headers).every((header) => !header.toLowerCase().startsWith('access-control-')));
  assert.equal((await call({ headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.deepEqual(workerCalls, []);
});
