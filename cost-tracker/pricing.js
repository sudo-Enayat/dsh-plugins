// Strict upstream-only accounting. Never infer money from token counts or model names.
const count = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
export function priceUsage(_model, usage) {
  const valid = usage?.costSource === 'upstream_reported' && typeof usage.reportedCostUsd === 'number' && Number.isFinite(usage.reportedCostUsd) && usage.reportedCostUsd >= 0;
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: valid ? usage.reportedCostUsd : 0, unavailable: !valid, unpricedWriteTokens: 0 };
}
export function tokenUsage(usage) {
  const inputTokens = count(usage?.inputTokens);
  const outputTokens = count(usage?.outputTokens);
  const cacheReadTokens = count(usage?.cacheReadTokens);
  const cacheWriteTokens = count(usage?.cacheWriteTokens);
  // Buckets are disjoint in the Harness pi-ai adapter; reasoning is already in output.
  const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens, reasoningTokens: count(usage?.reasoningTokens), usageReports: usage ? 1 : 0 };
}
export const emptyTotals = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, requests: 0, unavailable: 0, unpricedWriteTokens: 0, ...tokenUsage() });
function add(a, price, usage) {
  const next = { ...a, requests: a.requests + 1, unavailable: a.unavailable + Number(price.unavailable), unpricedWriteTokens: a.unpricedWriteTokens + price.unpricedWriteTokens };
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'total']) next[key] += price[key];
  for (const [key, value] of Object.entries(tokenUsage(usage))) next[key] += value;
  return next;
}
export function initialState(inheritedEventCount = 0) {
  return { inheritedEventCount, model: '', latestTurn: null, total: emptyTotals(), turns: [] };
}
function streamUsage(stream) {
  let last;
  for (const record of stream ?? []) if (record.type === 'chunk' && record.chunk?.type === 'usage') last = record.chunk.usage;
  return last;
}
export function foldCost(state, event) {
  if (event.type === 'request/header') return { ...state, model: event.data.header.config.model };
  if (event.type === 'request/context') return { ...state, model: event.data.model };
  // Inherited history was paid for by the source session, not again by its fork.
  if (event.seq < state.inheritedEventCount) return state;
  if (event.type === 'turn/start') return { ...state, latestTurn: event.data.turn };
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return state;
  const data = event.data;
  const usage = data.usage ?? streamUsage(data.stream);
  const model = data.message?.source?.model ?? state.model;
  // Attempts without provider-reported usage cannot be priced; retain a visible $0.
  const receipt = data.message?.source?.replayState?.response?.localModelBilling
    ?? (data.stream ?? []).findLast(record => record.type === 'chunk' && record.chunk?.type === 'finish')?.chunk.replayState?.response?.localModelBilling;
  const billingUsage = receipt?.version === 1 && receipt.currency === 'USD'
    ? { reportedCostUsd: receipt.totalUsd, costSource: receipt.source }
    : undefined;
  const price = priceUsage(model, billingUsage);
  const previousIndex = state.turns.findIndex(row => row.turn === data.turn);
  const turns = state.turns.slice();
  const old = previousIndex < 0 ? { turn: data.turn, ...emptyTotals() } : turns[previousIndex];
  const row = { turn: data.turn, ...add(old, price, usage) };
  if (previousIndex < 0) turns.push(row); else turns[previousIndex] = row;
  return { ...state, latestTurn: data.turn, total: add(state.total, price, usage), turns };
}
