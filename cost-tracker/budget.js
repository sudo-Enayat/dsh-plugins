import { randomUUID } from 'node:crypto';
import { createWorker } from './worker.js';
import { registerAccounts } from './accounts.js';

const levels = [1, 2, 4, 5, 7, 8, 9];
const rules = 'This is your compute budget: at most $10 per day, or less if the account limit is lower. You and your subagents share it. Call get_k_budget() before long, expensive work or whenever you need to check your balance. Subagents are much cheaper to run. Delegate large file reads, bulk edits, drafting, and other tasks to them. Subagents are quite capable, but you should give them specific files, scope, deliverables, and checks for best performance; ask for a short summary instead of copying large files back. Keep hard decisions and final verification for yourself. In the last $1, prioritize essential work and save progress early: requests can fail before your balance reaches zero.';

export function daily(state) {
  const account = state?.active;
  const entry = state?.accounts?.[account];
  if (!entry?.configured) return { status: 'not configured' };
  const row = entry.quota?.find(q => q.period === 'Daily');
  if (entry.stale || !row || ![row.used, row.remaining, row.total].every(v => Number.isFinite(v) && v >= 0)) {
    return { status: 'daily quota unavailable', account };
  }
  return {
    status: 'ok', account, currency: 'USD', used: row.used, remaining: row.remaining,
    limit: row.total, refillAt: row.refillAt || null, checkedAt: entry.checkedAt ?? null
  };
}

export function notice(history, snapshot) {
  const messages = [];
  if (!history.has('rules')) {
    messages.push(rules);
    history.set('rules', true);
  }
  if (snapshot.status !== 'ok') return messages.join(' ');
  const { account, refillAt, used, remaining, limit } = snapshot;
  const previous = history.get(account);
  // K recomputes refillAt with millisecond jitter between consecutive reads.
  const shift = Date.parse(refillAt) - Date.parse(previous?.refillAt);
  const reset = !previous || (Number.isFinite(shift) ? shift > 12 * 3600000 : used < previous.used);
  const crossed = levels.filter(n => n <= used && (reset || n > previous.used));
  history.set(account, { refillAt, used: reset ? used : Math.max(used, previous.used) });
  if (crossed.length) {
    const marks = (reset ? crossed.slice(-1) : crossed).map(n => '$' + n).join(', ');
    messages.push(`${account} reached ${marks}: $${used.toFixed(2)} of $${limit.toFixed(2)} used, $${remaining.toFixed(2)} remaining.`);
    if (used >= 9) messages.push('WARNING: The working budget is effectively up. Requests can stop at any time, even before $10. Save progress and report what remains now.');
  }
  return messages.join(' ');
}

export function registerBudget(ctx, worker) {
  ctx.effect(() => () => worker?.close());
  const histories = new WeakMap();
  let pending;
  const shared = {
    request(payload) {
      worker ??= createWorker();
      if (payload.action !== 'status') return worker.request(payload);
      return pending ??= worker.request(payload).finally(() => { pending = undefined; });
    },
  };
  ctx.inject(['connection', 'webServer'], web => registerAccounts(web, shared));
  ctx.tools.register({
    name: 'get_k_budget',
    description: 'Check the monitored account’s shared daily spend as USD used / daily limit.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    isConcurrencySafe: () => true,
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute() {
      try {
        const balance = daily(await shared.request({ action: 'check' }));
        return balance.status === 'ok'
          ? `$${balance.used.toFixed(2)}/$${balance.limit.toFixed(2)}`
          : balance.status === 'not configured' ? 'No account configured.' : 'Daily quota unavailable.';
      }
      catch { return 'Daily quota unavailable.'; }
    },
  });
  // Only mark notices delivered once the loop has committed its input batch.
  const proposed = new WeakMap();
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (frame.type === 'start' && proposed.has(agent)) {
      histories.set(agent, proposed.get(agent));
      proposed.delete(agent);
    }
    if (frame.type === 'end') void shared.request({ action: 'status' }).catch(() => { });
  });
  ctx.on('agent/pre-step', async ({ agent, signal, step }, next) => {
    proposed.delete(agent);
    const decision = await next();
    if (decision.kind !== 'enter' || signal.aborted || (step === 1 && !decision.messages.length)) return decision;
    // Never stall inference for a slow CLI. The in-flight read warms the next step.
    let timer;
    try {
      const result = await Promise.race([shared.request({ action: 'status' }),
      new Promise(resolve => { timer = setTimeout(resolve, 450); })]).catch(() => undefined);
      if (signal.aborted) return decision;
      const history = new Map(histories.get(agent));
      const text = notice(history, daily(result));
      proposed.set(agent, history);
      if (!text) return decision;
      // Append only: preserve prior messages, the runtime context and request-series flags.
      const message = Object.freeze({
        role: 'user', id: randomUUID(), source: Object.freeze({ kind: 'k-budget' }),
        content: Object.freeze([Object.freeze({ type: 'text', text: `[K budget] ${text}` })])
      });
      return { ...decision, messages: [...decision.messages, message] };
    } catch { return decision; }
    finally { clearTimeout(timer); }
  });
}
