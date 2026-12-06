import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { registerBilling } from './billing.js';
import { initialState, foldCost } from './pricing.js';

test('Python upstream nanodollars reach JS durable finish and session/turn projection', { timeout: 15000 }, async () => {
  const python = spawn('python', ['-B', '-u', '-c', `
from http.server import ThreadingHTTPServer
from test_receipts import Handler
server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
print(server.server_port, flush=True)
server.serve_forever()
`], { cwd: new URL('../proxy-cost-patch/', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  python.stderr.on('data', data => { stderr += data; });
  const lines = createInterface({ input: python.stdout });
  try {
    const port = await Promise.race([
      once(lines, 'line').then(([line]) => Number(line)),
      once(python, 'exit').then(([code]) => { throw new Error(`Python startup exited ${code}: ${stderr}`); }),
    ]);
    assert.ok(port > 0);
    const baseURL = `http://127.0.0.1:${port}/v1`;
    const handlers = {};
    registerBilling({ on(name, listener) { handlers[name] = listener; } });
    const options = { sessionId: 'integration-session', provider: 'custom', model: 'any-of-fifteen-models' };
    let state = initialState();
    for (const [turn, raw, expected] of [
      [1, { input_tokens:353, output_tokens:5, cost:{input_tokens_cost_nanodollars:706000, output_tokens_cost_nanodollars:50000} }, .000756],
      [2, { input_tokens:1000000, output_tokens:100000 }, 0],
      [3, { cost:0 }, 0],
    ]) {
      const next = () => (async function* () {
        const headers = new Headers({ 'Content-Type': 'application/json' });
        handlers['llm-pi-ai/request-headers']({ ...options, baseURL }, headers, () => headers);
        const response = await fetch(baseURL + '/chat/completions', { method:'POST', headers, body:JSON.stringify(raw) });
        assert.ok(response.ok);
        const usage = await response.json();
        yield { type:'usage', usage:{inputTokens:usage.prompt_tokens, outputTokens:usage.completion_tokens} };
        yield { type:'finish', reason:{kind:'stop'}, replayState:{response:{kind:'pi-ai',version:2},blocks:[]} };
      })();
      const stream = [];
      for await (const chunk of handlers['llm/stream'](options, next)) stream.push({type:'chunk',chunk});
      // Exercise the actual persistence boundary: JSON round-trip the durable attempt.
      const event = JSON.parse(JSON.stringify({type:'assistant/attempt',seq:turn,data:{turn,stream}}));
      state = foldCost(state, event);
      assert.equal(state.turns.at(-1).total, expected);
    }
    assert.equal(state.total.total, .000756);
    assert.equal(state.total.unavailable, 1);
  } finally {
    lines.close();
    if (python.exitCode === null) {
      const exited = once(python, 'exit');
      python.kill();
      await exited;
    }
  }
});
