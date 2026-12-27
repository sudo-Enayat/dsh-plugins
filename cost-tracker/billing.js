import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const BILLING_KEY = 'localModelBilling';
export function validReceipt(value, requestId) {
  return value?.version === 1 && value.requestId === requestId && value.currency === 'USD'
    && value.source === 'upstream_reported' && typeof value.totalUsd === 'number'
    && Number.isFinite(value.totalUsd) && value.totalUsd >= 0;
}
export function withReceipt(chunk, receipt) {
  const replay = chunk.replayState;
  const response = replay?.response;
  return { ...chunk, replayState: { ...replay, response: {
    ...(response && typeof response === 'object' && !Array.isArray(response) ? response : { kind: 'local-billing', version: 1 }),
    [BILLING_KEY]: receipt,
  } } };
}
export async function readReceipt(baseURL, requestId, fetchImpl = fetch) {
  try {
    const url = new URL(baseURL);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.pathname = url.pathname.replace(/\/$/, '') + '/_dsh/billing/' + requestId;
    url.search = ''; url.hash = '';
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(1800), redirect: 'error', headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    // Limit untrusted receipt size before JSON parsing.
    const reader = response.body?.getReader();
    if (!reader) return null;
    let size = 0;
    const parts = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4096) { await reader.cancel(); return null; }
        parts.push(value);
      }
    } finally { reader.releaseLock(); }
    const receipt = JSON.parse(Buffer.concat(parts).toString('utf8'));
    return validReceipt(receipt, requestId) ? receipt : null;
  } catch { return null; }
}
export function registerBilling(ctx, guard) {
  const calls = new AsyncLocalStorage();
  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    const prepared = next();
    const call = calls.getStore();
    if (call && request.sessionId === call.sessionId && request.provider === call.provider && request.model === call.model) {
      // This request-owned header is the sole correlation key. No auth/header data is retained.
      prepared.set('X-DSH-Billing-Receipt', call.requestId);
      if (call.sessionId && call.turn != null) prepared.set('X-DSH-Turn-Id', `${call.sessionId}:T${call.turn}`);
      call.baseURL = request.baseURL;
    }
    return prepared;
  });
  ctx.on('llm/stream', async function* (options, next) {
    const guardCall = options.sessionId ? guard?.begin(options) : undefined;
    if (options.sessionId && guard) {
      const decision = await guard.wait(guardCall, options.signal);
      if (decision === 'deny' || decision === 'aborted' || options.signal?.aborted) {
        const failure = decision === 'deny'
          ? { code: 'cost_guard_denied', message: 'Request denied by Cost Guard.' }
          : { code: 'aborted', message: 'Request canceled while checking Cost Guard.' };
        yield { type: 'finish', reason: { kind: 'aborted', failure } };
        return;
      }
    }
    const call = { requestId: randomUUID(), sessionId: options.sessionId, provider: options.provider, model: options.model, turn: guardCall?.turn };
    let usage, finished = false;
    // Async generators execute on .next(), not when created: bind every advancement.
    const iterator = calls.run(call, () => next()[Symbol.asyncIterator]());
    let done = false;
    try {
      while (!done) {
        const step = await calls.run(call, () => iterator.next());
        done = !!step.done;
        if (done) break;
        let chunk = step.value;
        if (chunk.type === 'usage') usage = chunk.usage;
        if (chunk.type === 'finish' && !finished) {
          finished = true;
          const embedded = chunk.replayState?.response?.[BILLING_KEY];
          const receipt = (call.baseURL ? await readReceipt(call.baseURL, call.requestId) : null)
            ?? (validReceipt(embedded, call.requestId) ? embedded : null);
          if (receipt && receipt !== embedded) chunk = withReceipt(chunk, receipt);
          // The legacy notebook normalizes absent cache metadata to zero.
          // Only a raw receipt can confirm a zero on this route.
          const observed = call.baseURL && usage && !(usage.cacheReadTokens > 0)
            ? { ...usage, cacheReadTokens: receipt?.cacheReadTokens === 0 ? 0 : undefined } : usage;
          guard?.complete(guardCall, observed, receipt);
        }
        yield chunk;
      }
    } finally {
      if (!done && iterator.return) await calls.run(call, () => iterator.return());
    }
  });
}
