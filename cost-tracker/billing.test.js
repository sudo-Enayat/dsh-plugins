import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { validReceipt, withReceipt, readReceipt, registerBilling } from './billing.js';
const receipt = (requestId, totalUsd = .000756) => ({ version: 1, requestId, currency: 'USD', source: 'upstream_reported', totalUsd });
test('receipt requires exact request identity, currency, source and finite nonnegative charge', () => {
  assert.ok(validReceipt(receipt('a'), 'a'));
  assert.ok(validReceipt(receipt('a', 0), 'a'));
  for (const value of [-1, Infinity, NaN, '1', null]) assert.equal(validReceipt(receipt('a', value), 'a'), false);
  assert.equal(validReceipt(receipt('a'), 'b'), false);
  assert.equal(validReceipt({ ...receipt('a'), source: 'estimate' }, 'a'), false);
  assert.equal(validReceipt({ ...receipt('a'), currency: 'EUR' }, 'a'), false);
});
test('receipt metadata preserves successful pi replay envelope and original chunk', () => {
  const chunk = { type: 'finish', reason: { kind: 'stop' }, replayState: { response: { kind: 'pi-ai', version: 2, model: 'x' }, blocks: [{ type: 'text' }] } };
  const result = withReceipt(chunk, receipt('a'));
  assert.equal(result.replayState.response.kind, 'pi-ai');
  assert.equal(result.replayState.response.model, 'x');
  assert.equal(result.replayState.blocks, chunk.replayState.blocks);
  assert.equal(result.replayState.response.localModelBilling.totalUsd, .000756);
  assert.equal(chunk.replayState.response.localModelBilling, undefined);
});
test('failed attempts can carry opaque finish billing without original replay state', () => {
  const result = withReceipt({ type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'failed' } } }, receipt('a'));
  assert.equal(result.reason.kind, 'error');
  assert.equal(result.replayState.response.localModelBilling.requestId, 'a');
});
test('reader requests bounded same-origin endpoint and rejects malformed/mismatched payloads', async () => {
  let url, options;
  const fake = async (u, o) => { url = u; options = o; return new Response(JSON.stringify(receipt('a'))); };
  const actual = await readReceipt('https://api.example/v1?secret=not-carried#fragment', 'a', fake);
  assert.equal(actual.totalUsd, .000756);
  assert.equal(String(url), 'https://api.example/v1/_dsh/billing/a');
  assert.equal(options.redirect, 'error');
  assert.equal(await readReceipt('https://user:pass@example/v1', 'a', fake), null);
  assert.equal(await readReceipt('https://example/v1', 'a', async () => new Response('{bad')), null);
  assert.equal(await readReceipt('https://example/v1', 'a', async () => new Response(JSON.stringify(receipt('wrong')))), null);
  assert.equal(await readReceipt('https://example/v1', 'a', async () => new Response('x'.repeat(4097))), null);
  assert.equal(await readReceipt('https://example/v1', 'a', async () => new Response('{}', { status: 404 })), null);
});
test('ambiguous proxy zero is unknown; raw evidence restores a miss even if adapter omits zero', async t => {
  const handlers = {}, observed = [];
  registerBilling({ on(name, cb) { handlers[name] = cb; } }, {
    begin: () => ({}), wait: () => 'allow', complete: (_, usage) => observed.push(usage.cacheReadTokens),
  });
  let evidence;
  t.mock.method(globalThis, 'fetch', async url => new Response(JSON.stringify({
    ...receipt(url.pathname.split('/').at(-1)), cacheReadTokens: evidence,
  })));
  const options = {sessionId:'probe', model:'test', provider:'custom'};
  for (const [reported, raw] of [[0,undefined], [0,0], [undefined,0], [14,14], [0,15]]) {
    evidence = raw;
    const next = () => (async function* () {
      handlers['llm-pi-ai/request-headers']({...options,baseURL:'https://example.invalid/v1'},new Headers(),()=>new Headers());
      yield {type:'usage',usage:{inputTokens:100,cacheReadTokens:reported}};
      yield {type:'finish',reason:{kind:'stop'}};
    })();
    for await (const _ of handlers['llm/stream'](options,next)) { /* consume */ }
  }
  assert.deepEqual(observed,[undefined,0,0,14,undefined]);
});
test('middleware correlates concurrent streams through async header preparation without cross-talk', async () => {
  const handlers = {};
  const ctx = { on(name, fn) { handlers[name] = fn; } };
  registerBilling(ctx);
  const amounts = new Map();
  const server = createServer((req, res) => {
    const id = req.url.split('/').at(-1);
    if (!amounts.has(id)) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(receipt(id, amounts.get(id))));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    const run = async (sessionId, total, delay) => {
      const options = { sessionId, provider: 'custom', model: sessionId };
      const next = () => (async function* () {
        await new Promise(resolve => setTimeout(resolve, delay));
        const headers = new Headers();
        handlers['llm-pi-ai/request-headers']({ ...options, baseURL }, headers, () => headers);
        const id = headers.get('X-DSH-Billing-Receipt');
        assert.ok(id);
        amounts.set(id, total);
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } };
        yield { type: 'finish', reason: { kind: 'stop' }, replayState: { response: { kind: 'pi-ai', version: 2 }, blocks: [] } };
      })();
      const chunks = [];
      for await (const chunk of handlers['llm/stream'](options, next)) chunks.push(chunk);
      return chunks;
    };
    const [a, b] = await Promise.all([run('A', 1, 5), run('B', 2, 1)]);
    assert.equal(a[1].replayState.response.localModelBilling.totalUsd, 1);
    assert.equal(b[1].replayState.response.localModelBilling.totalUsd, 2);
    assert.notEqual(a[1].replayState.response.localModelBilling.requestId, b[1].replayState.response.localModelBilling.requestId);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
