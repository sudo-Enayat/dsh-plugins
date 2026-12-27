import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once, getEventListeners } from 'node:events';
import { createCostGuard, registerGuardRoutes } from './guard.js';
import { registerBilling } from './billing.js';
import { apply } from './index.js';

const ID = 'session-A';
const MODEL = 'gpt-6.2-sol';
const warm = { inputTokens: 1_000, cacheReadTokens: 8_000, cacheWriteTokens: 1_000 };
const zero = { inputTokens: 4_900, cacheReadTokens: 0, cacheWriteTokens: 100 };
const small = { inputTokens: 1, cacheReadTokens: 0 };
const requestOptions = props => Object.freeze({ sessionId: ID, provider: 'custom', model: MODEL, ...props });

function setup() {
  let turn = 1, step = 1, projected;
  let events = new Map([[0, { data: { turn, step } }]]);
  let boundary = { lastStepStartSeq: 0 };
  let initiator;
  const session = { id: ID, eventAt: seq => events.get(seq) };
  const agents = {
    currentInitiator: () => initiator,
    get: id => id === ID ? { id, session } : undefined,
    turnBoundaryOf(current) { assert.equal(current, session); return boundary; },
  };
  const ctx = { get: name => name === 'agents' ? agents : undefined };
  const projection = { stateOf(current) { assert.equal(current, session); return projected; } };
  const guard = createCostGuard(ctx, projection);
  const begin = props => guard.begin(requestOptions(props));
  const complete = (usage, totalUsd = 0, props) => guard.complete(begin(props), usage, { totalUsd });
  return {
    ctx, guard, begin, complete,
    setBoundary(value, eventList = []) { events = new Map(eventList); boundary = value; },
    setPosition(t, s) { turn = t; step = s; events.set(0, { data: { turn, step } }); },
    setProjection: value => { projected = value; },
    setInitiator: value => { initiator = value; },
  };
}
const reasons = call => call.prompt?.reasons ?? [];
async function decide(guard, call, decision) {
  const waiting = guard.wait(call);
  assert.equal(guard.decide(call.prompt.id, decision), true);
  assert.equal(await waiting, decision);
}

function collect(iterator) {
  return (async () => {
    const chunks = [];
    for await (const chunk of iterator) chunks.push(chunk);
    return chunks;
  })();
}

test('turn limit uses actual receipt spend and triggers at $5.00, even without usage', () => {
  const s = setup();
  for (let i = 0; i < 4; i++) s.complete(warm, 1);
  s.setPosition(1, 2);
  s.complete(warm, .90);
  s.complete(warm, .099999999);
  assert.deepEqual(reasons(s.begin()), [], 'one nanodollar below the limit');
  s.complete(undefined, .000000001);
  const prompt = s.begin().prompt;
  assert.deepEqual(prompt.reasons, ['turn_limit']);
  assert.equal(prompt.turnSpendUsd, 5);
  assert.equal(prompt.turnLimitUsd, 5);
  assert.equal(prompt.lastRequestUsd, .000000001);
  assert.equal('lastCacheHitRate' in prompt, false);
  assert.equal('lastPromptTokens' in prompt, false);
  const fractions = setup();
  for (let i = 0; i < 50; i++) fractions.complete(warm, .1);
  assert.deepEqual(reasons(fractions.begin()), ['turn_limit']);
});

test('request limit is strictly over $1, and costly pairs need two consecutive known costs strictly over $0.20', () => {
  const s = setup();
  s.complete(undefined, 1);
  assert.deepEqual(reasons(s.begin()), [], 'exactly $1 is not over the request limit');
  s.complete(warm, .20);
  assert.deepEqual(reasons(s.begin()), [], 'exactly $0.20 breaks the pair');
  s.complete(warm, .200000001);
  assert.deepEqual(reasons(s.begin()), []);
  s.guard.complete(s.begin(), warm, { totalUsd: undefined });
  s.complete(warm, .21);
  assert.deepEqual(reasons(s.begin()), [], 'unknown cost breaks the pair');
  s.complete(warm, .21);
  assert.deepEqual(reasons(s.begin()), ['costly_pair']);
  s.complete(undefined, 1.000000001);
  assert.deepEqual(reasons(s.begin()), ['request_limit', 'costly_pair']);
  assert.equal(s.begin().prompt.lastRequestUsd, 1.000000001);
});

test('projection sync restores spend after restart, only replaces memory with higher spend, and never enforces a session cap', () => {
  const s = setup();
  s.setBoundary({});
  s.setProjection({ latestTurn: 7, turns: [{ turn: 7, total: 5, requests: 4 }], total: { total: 100 } });
  const call = s.begin();
  assert.equal(call.turn, 7);
  assert.equal(call.step, 5);
  assert.equal(call.prompt.turnSpendUsd, 5);
  assert.equal(call.prompt.lastRequestUsd, null);
  assert.deepEqual(reasons(call), ['turn_limit']);
  s.guard.complete(call, warm, { totalUsd: .125 });
  assert.equal(s.begin().prompt.turnSpendUsd, 5.125);
  s.setProjection({ latestTurn: 7, turns: [{ turn: 7, total: 5.25, requests: 8 }], total: { total: 100 } });
  assert.equal(s.begin().prompt.turnSpendUsd, 5.25);
  s.setProjection({ latestTurn: 7, turns: [{ turn: 7, total: .50 }], total: { total: 100 } });
  assert.equal(s.begin().prompt.turnSpendUsd, 5.25);
  s.setProjection({ latestTurn: 8, turns: [{ turn: 7, total: 5.25 }], total: { total: 100 } });
  assert.deepEqual(reasons(s.begin()), []);
});

test('turn/step uses the event sequence (including 0), then open turn, last turn, and in-memory fallback', () => {
  const s = setup();
  const otherSession = { eventAt: () => { throw new Error('not our session'); } };
  s.setInitiator({ id: 'different-session', session: otherSession });
  s.setBoundary({ lastStepStartSeq: 0, lastTurn: 8 }, [[0, { data: { turn: 3, step: 2 } }]]);
  assert.deepEqual([s.begin().turn, s.begin().step], [3, 2]);
  s.setBoundary({ openTurnStartSeq: 0, lastTurn: 8 }, [[0, { data: { turn: 4 } }]]);
  const open = s.begin();
  assert.deepEqual([open.turn, open.step], [4, 1]);
  s.setBoundary({ lastTurn: 5 });
  const last = s.begin();
  assert.deepEqual([last.turn, last.step], [5, 1]);
  const fallback = createCostGuard({});
  const first = fallback.begin(requestOptions());
  const second = fallback.begin(requestOptions());
  assert.deepEqual([first.turn, first.step, second.turn, second.step], [1, 1, 1, 2]);
  assert.equal(fallback.begin({ model: MODEL }), undefined);
});

test('zero cache needs two misses, the second completed after turn 1; allow acknowledges each event independently', async () => {
  const s = setup();
  s.complete(zero);
  s.setPosition(1, 2);
  s.complete(zero);
  assert.deepEqual(reasons(s.begin()), [], 'two misses in turn 1 do not trigger');
  s.setPosition(2, 1);
  assert.deepEqual(reasons(s.begin()), [], 'moving to turn 2 does not change the turn of the second miss');
  s.complete(small);
  const redFlag = s.begin();
  assert.deepEqual(reasons(redFlag), ['zero_cache'], 'even one prompt token qualifies');
  assert.deepEqual(reasons(s.begin({ sessionId: 'other' })), [], 'the event belongs to this session');
  await decide(s.guard, redFlag, 'deny');
  assert.deepEqual(reasons(s.begin()), ['zero_cache'], 'denying does not acknowledge it');
  await decide(s.guard, s.begin(), 'allow');
  assert.deepEqual(reasons(s.begin()), [], 'allow acknowledges even before another request completes');
  s.complete(zero);
  assert.deepEqual(reasons(s.begin()), ['zero_cache'], 'a new qualifying pair can use the acknowledged event as its first miss');
});

test('zero cache requires consecutive explicit misses with positive prompt tokens and matching model and provider', () => {
  for (const [why, usage, options] of [
    ['usage is missing', undefined],
    ['cache-read tokens are omitted', { inputTokens: 5_000 }],
    ['there is one cache-read token', { ...zero, cacheReadTokens: 1 }],
    ['there are only output tokens', { cacheReadTokens: 0, outputTokens: 100_000, totalTokens: 100_000 }],
    ['model changes', zero, { model: 'anthropic/claude-sonnet-4' }],
    ['provider changes', zero, { provider: 'different' }],
  ]) {
    const s = setup();
    s.setPosition(2, 1);
    s.complete(zero);
    assert.deepEqual(reasons(s.begin()), [], 'a single miss never triggers');
    s.complete(usage, 0, options);
    assert.deepEqual(reasons(s.begin(options)), [], why);
  }
});

test('zero cache accepts misses exactly 12 hours apart but not farther apart', t => {
  const start = Date.UTC(2026, 0, 1);
  const windowMs = 12 * 60 * 60 * 1000;
  let now = start;
  t.mock.method(Date, 'now', () => now);
  for (const [elapsed, expected] of [[windowMs, ['zero_cache']], [windowMs + 1, []]]) {
    const s = setup();
    now = start;
    s.complete(zero);
    now += elapsed;
    s.setPosition(2, 1);
    s.complete(small);
    assert.deepEqual(reasons(s.begin()), expected, `misses ${elapsed}ms apart`);
  }
});

test('a prompt after a model change includes previous and current models', () => {
  const s = setup();
  s.complete(warm, 1.01);
  s.setPosition(2, 1);
  const call = s.begin({ model: 'anthropic/claude-sonnet-4' });
  assert.deepEqual(reasons(call), ['request_limit']);
  assert.deepEqual(call.prompt.modelChange, { from: MODEL, to: 'anthropic/claude-sonnet-4' });
});

test('200k or 500k warm-cache prompt tokens do not trigger when costs stay below the guard limits', async () => {
  const s = setup();
  // The old heuristic counted four characters per token. Supply both a large
  // request body and corresponding upstream usage, not just a large response.
  for (const promptTokens of [200_000, 500_000]) {
    const options = { model: 'claude-opus-4', system: 'x'.repeat(promptTokens * 4) };
    const warmUsage = { inputTokens: promptTokens / 5, cacheReadTokens: promptTokens * 4 / 5 };
    s.complete(warmUsage, .19, options);
    s.setPosition(1, 2);
    const call = s.begin(options);
    assert.deepEqual(reasons(call), [], `${promptTokens} tokens with warm cache and low cost`);
    assert.equal(await s.guard.wait(call), 'allow');
  }
});

test('large input, a single cold-cache request, and model changes alone do not pause requests', () => {
  const s = setup();
  const options = { model: 'claude-opus-4', system: 'x'.repeat(2_000_000) };
  assert.deepEqual(reasons(s.begin(options)), [], 'no previous request');
  s.complete(zero, .99);
  s.setPosition(2, 1);
  assert.deepEqual(reasons(s.begin(options)), [], 'only one miss and no cost limit reached');
});

test('allow acknowledges event reasons but not turn limit; allow-turn clears same-turn prompts and resets in a different turn', async () => {
  const s = setup();
  s.setPosition(2, 1);
  s.complete(zero, 3);
  s.setPosition(2, 2);
  s.complete(zero, 2);
  const first = s.begin();
  assert.deepEqual(reasons(first), ['turn_limit', 'request_limit', 'costly_pair', 'zero_cache']);
  await decide(s.guard, first, 'allow');
  assert.deepEqual(reasons(s.begin()), ['turn_limit']);
  s.complete(zero, 1.01);
  const second = s.begin();
  assert.deepEqual(reasons(second), ['turn_limit', 'request_limit', 'costly_pair', 'zero_cache']);
  const another = s.guard.wait(s.begin());
  await decide(s.guard, second, 'allow-turn');
  assert.equal(await another, 'allow-turn');
  assert.deepEqual(s.guard.snapshot().pending, []);
  assert.deepEqual(reasons(s.begin()), []);
  s.setPosition(3, 1);
  assert.deepEqual(reasons(s.begin()), [], 'no repeat for the acknowledged event');
  s.complete(warm, 1.01);
  assert.ok(reasons(s.begin()).includes('request_limit'), 'turn approval does not carry over');
});

test('AbortSignal rejects pre-aborted and waiting requests without leaking prompts or listeners; dispose also settles waiters', async () => {
  const { guard, begin, complete } = setup();
  complete(warm, 5);
  const captures = [];
  guard.subscribe(ID, value => captures.push(value.pending.length));
  const pre = AbortSignal.abort();
  assert.equal(begin({ signal: pre }), undefined);
  assert.equal(await guard.wait(begin(), pre), 'aborted');
  const controller = new AbortController();
  const call = begin({ signal: controller.signal });
  const waiting = guard.wait(call, controller.signal);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 1);
  controller.abort();
  assert.equal(await waiting, 'aborted');
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  assert.deepEqual(captures, [0, 1, 0]);
  assert.equal(guard.decide(call.prompt.id, 'allow'), false);
  const disposal = guard.wait(begin());
  guard.dispose();
  assert.equal(await disposal, 'aborted');
  assert.deepEqual(guard.snapshot().pending, []);
});

test('billing stops on deny and abort before invoking next; calls without a session bypass the guard', async () => {
  const s = setup();
  s.complete(warm, 5);
  const handlers = {};
  registerBilling({ on: (name, fn) => { handlers[name] = fn; } }, s.guard);
  const stream = handlers['llm/stream'];
  let invoked = 0;
  const next = () => (invoked++, (async function* () { yield { type: 'finish', reason: { kind: 'stop' } }; })());
  const denied = collect(stream(requestOptions(), next));
  const [prompt] = s.guard.snapshot(ID).pending;
  assert.ok(prompt);
  assert.equal(invoked, 0);
  s.guard.decide(prompt.id, 'deny');
  assert.deepEqual(await denied, [{ type: 'finish', reason: { kind: 'aborted', failure: { code: 'cost_guard_denied', message: 'Request denied by Cost Guard.' } } }]);
  const controller = new AbortController();
  const aborted = collect(stream(requestOptions({ signal: controller.signal }), next));
  assert.equal(s.guard.snapshot(ID).pending.length, 1);
  controller.abort();
  assert.equal((await aborted)[0].reason.kind, 'aborted');
  assert.equal((await collect(stream(requestOptions({ signal: AbortSignal.abort() }), next)))[0].reason.kind, 'aborted');
  assert.equal(invoked, 0);
  assert.deepEqual(s.guard.snapshot().pending, []);
  assert.equal((await collect(stream(requestOptions({ sessionId: undefined, system: 'x'.repeat(1_200_000) }), next)))[0].reason.kind, 'stop');
  assert.equal(invoked, 1);
});

test('billing sends turn ID and captures terminal upstream receipt and last usage for the next request', async () => {
  const s = setup();
  s.setPosition(4, 2);
  s.complete(zero);
  s.setPosition(4, 3);
  const handlers = {};
  registerBilling({ on: (name, fn) => { handlers[name] = fn; } }, s.guard);
  const server = createServer((req, res) => {
    const requestId = req.url.split('/').at(-1);
    res.end(JSON.stringify({ version: 1, currency: 'USD', source: 'upstream_reported', requestId, totalUsd: 5, cacheReadTokens: 0 }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const options = requestOptions();
    const chunks = await collect(handlers['llm/stream'](options, () => (async function* () {
      const headers = handlers['llm-pi-ai/request-headers']({ ...options, baseURL: `http://127.0.0.1:${server.address().port}/v1` }, new Headers(), () => new Headers());
      assert.equal(headers.get('X-DSH-Turn-Id'), `${ID}:T4`);
      assert.ok(headers.get('X-DSH-Billing-Receipt'));
      yield { type: 'usage', usage: warm };
      yield { type: 'usage', usage: zero };
      yield { type: 'finish', reason: { kind: 'stop' }, replayState: { response: { kind: 'test' } } };
    })()));
    assert.equal(chunks.at(-1).replayState.response.localModelBilling.totalUsd, 5);
    assert.deepEqual(reasons(s.begin()), ['turn_limit', 'request_limit', 'zero_cache']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('plugin waits for projection registration and uses optional Web injection in CLI-only mode', async () => {
  let projectionReady = false;
  let release;
  const registration = new Promise(resolve => { release = resolve; });
  const ctx = {
    sessionProjections: { register({ key }) { assert.equal(key, 'localModelCosts'); return registration; } },
    effect(callback) { assert.equal(typeof callback(), 'function'); },
    on() { assert.ok(projectionReady); },
    tools: { register(tool) { assert.equal(tool.name, 'get_k_budget'); } },
    inject(deps) { assert.deepEqual(deps, deps.length === 1 ? ['webServer'] : ['connection', 'webServer']); },
  };
  const applying = apply(ctx);
  projectionReady = true;
  release({ stateOf: () => null });
  await applying;
});

test('HTTP pending, filtered live SSE, valid decisions, origin and size validation, and disposal', { timeout: 8000 }, async () => {
  const s = setup();
  const routes = new Map();
  let teardown;
  let originUnavailable = false;
  const server = createServer((req, res) => {
    const handler = routes.get(new URL(req.url, 'http://localhost').pathname);
    if (!handler) { res.writeHead(404); res.end(); return; }
    handler(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = `${origin}/api/local-cost-guard`;
  const webCtx = {
    effect(callback) { teardown = callback(); },
    webServer: {
      getOrigin() { if (originUnavailable) throw Error(); return origin; },
      register({ kind, path, handler }) {
        assert.equal(kind, 'exact');
        assert.equal(routes.has(path), false);
        routes.set(path, handler);
        return () => routes.delete(path);
      },
    },
  };
  const ctx = { inject(deps, callback) { assert.deepEqual(deps, ['webServer']); callback(webCtx); } };
  registerGuardRoutes(ctx, s.guard);
  const connection = new AbortController();
  const signal = AbortSignal.timeout(5000);
  let reader;
  try {
    const query = `?sessionId=${ID}`;
    const eventStream = await fetch(`${base}/events${query}`, { signal: AbortSignal.any([signal, connection.signal]) });
    assert.equal(eventStream.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(eventStream.headers.get('cache-control'), 'no-cache, no-transform');
    assert.equal(eventStream.headers.get('connection'), 'keep-alive');
    assert.equal(eventStream.headers.get('x-accel-buffering'), 'no');
    reader = eventStream.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    async function readSnapshot() {
      while (!buffer.includes('\n\n')) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        buffer += value;
      }
      const end = buffer.indexOf('\n\n');
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      assert.ok(frame.startsWith('event: pending\ndata: '));
      return JSON.parse(frame.split('\n')[1].slice(6));
    }
    assert.deepEqual(await readSnapshot(), { pending: [] });
    s.complete(warm, 5, { sessionId: 'other' });
    const other = s.begin({ sessionId: 'other' });
    const otherWaiting = s.guard.wait(other);
    s.complete(warm, 5);
    const call = s.begin();
    const waiting = s.guard.wait(call);
    const { id } = call.prompt;
    assert.deepEqual(await readSnapshot(), { pending: [call.prompt] });
    const pending = await fetch(`${base}/pending${query}`, { signal });
    assert.equal(pending.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await pending.json(), { pending: [call.prompt] });
    assert.equal((await (await fetch(`${base}/pending`, { signal })).json()).pending.length, 2);
    function post(body, headers = {}) {
      return fetch(`${base}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
    }
    assert.equal((await post({ id, decision: 'allow' }, { Origin: 'https://not-us.example' })).status, 403);
    assert.equal((await post({ id, decision: 'allow' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    originUnavailable = true;
    assert.equal((await post({ id, decision: 'allow' }, { Origin: origin })).status, 403);
    originUnavailable = false;
    assert.equal((await post({ id, decision: 'bogus' })).status, 400);
    assert.equal((await post({ id, decision: 'allow', padding: 'x'.repeat(8192) })).status, 400);
    // Exercise the streaming size cap without a Content-Length header.
    const chunkedStatus = new Promise((resolve, reject) => {
      const req = request(`${base}/decide`, { method: 'POST', signal }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.write('x'.repeat(5000));
      req.end('x'.repeat(4000));
    });
    assert.equal(await chunkedStatus, 400);
    const allowed = await post({ id, decision: 'allow' }, { Origin: origin });
    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), { ok: true, id, decision: 'allow' });
    assert.equal(await waiting, 'allow');
    assert.deepEqual(await readSnapshot(), { pending: [] });
    assert.equal((await post({ id, decision: 'deny' })).status, 404);
    assert.equal((await post({ id: other.prompt.id, decision: 'deny' })).status, 200);
    assert.equal(await otherWaiting, 'deny');
    teardown();
    assert.equal((await reader.read()).done, true, 'route teardown ends SSE');
    assert.equal((await fetch(`${base}/pending`, { signal })).status, 404);
    registerGuardRoutes(ctx, s.guard);
    assert.equal(routes.size, 3, 'clean re-registration after unload');
  } finally {
    teardown?.();
    s.guard.dispose();
    connection.abort();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
});
