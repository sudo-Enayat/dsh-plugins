import test from 'node:test';
import assert from 'node:assert/strict';
import { priceUsage, initialState, foldCost } from './pricing.js';
const event = (type, seq, data) => ({ type, seq, data });
const receipt = usage => usage?.costSource ? { version: 1, currency: 'USD', source: usage.costSource, totalUsd: usage.reportedCostUsd } : undefined;
const message = (turn, usage) => ({ turn, message: { source: { model: 'any-changing-model', replayState: { response: { localModelBilling: receipt(usage) } } } }, usage });
test('never estimate for known or unknown models', () => {
  for (const model of ['openai/gpt-6.1-sol', 'openai/gpt-6-astra', 'any-new-model']) {
    assert.equal(priceUsage(model, { inputTokens: 1e6, outputTokens: 1e6 }).total, 0);
    assert.equal(priceUsage(model, { inputTokens: 1e6, outputTokens: 1e6 }).unavailable, true);
  }
});
test('upstream charge independent of model identity', () => {
  assert.equal(priceUsage('new-model', { costSource: 'upstream_reported', reportedCostUsd: .000756 }).total, .000756);
});
test('reported zero is valid; missing or invalid charges are unavailable', () => {
  assert.equal(priceUsage('', { costSource: 'upstream_reported', reportedCostUsd: 0 }).unavailable, false);
  for (const value of [NaN, Infinity, -1, '1', null]) assert.equal(priceUsage('', { costSource: 'upstream_reported', reportedCostUsd: value }).unavailable, true);
  assert.equal(priceUsage('', { costSource: 'user_rates', reportedCostUsd: 123 }).total, 0);
});
test('each request contributes to turn and session, tokens never create money', () => {
  let state = initialState();
  const usage = { inputTokens: 100, outputTokens: 40, cacheReadTokens: 800, cacheWriteTokens: 60, reasoningTokens: 20, costSource: 'upstream_reported', reportedCostUsd: .5 };
  for (let seq = 0; seq < 3; seq++) state = foldCost(state, event('assistant/message', seq, message(seq < 2 ? 1 : 2, usage)));
  assert.equal(state.total.total, 1.5);
  assert.equal(state.turns[0].total, 1);
  assert.equal(state.turns[1].total, .5);
  assert.equal(state.total.totalTokens, 3000);
  assert.equal(state.turns[0].totalTokens, 2000);
  assert.equal(state.total.outputTokens, 120);
  assert.equal(state.total.usageReports, 3);
});
test('historical counts without billing fields replay to zero', () => {
  const state = foldCost(initialState(), event('assistant/message', 0, message(1, { inputTokens: 1e6, outputTokens: 1e6 })));
  assert.equal(state.total.total, 0);
  assert.equal(state.total.totalTokens, 2e6);
  assert.equal(state.total.unavailable, 1);
});
test('fork inherited usage excluded, failed attempt reported usage counted once', () => {
  let state = initialState(2);
  state = foldCost(state, event('assistant/message', 0, message(1, { costSource: 'upstream_reported', reportedCostUsd: 10 })));
  assert.equal(state.total.total, 0);
  state = foldCost(state, event('assistant/attempt', 2, { turn: 2, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 5, outputTokens: 2 } } }, { type: 'chunk', chunk: { type: 'finish', replayState: { response: { localModelBilling: { version: 1, currency: 'USD', source: 'upstream_reported', totalUsd: .25 } } } } }] }));
  assert.equal(state.total.total, .25);
  assert.equal(state.total.totalTokens, 7);
});
test('missing usage stays zero; next turn starts empty; irrelevant event keeps reference', () => {
  let state = foldCost(initialState(), event('assistant/attempt', 0, { turn: 1, stream: [] }));
  assert.equal(state.total.total, 0);
  assert.equal(state.total.usageReports, 0);
  state = foldCost(state, event('turn/start', 1, { turn: 2 }));
  assert.equal(state.latestTurn, 2);
  assert.equal(state.turns.find(t => t.turn === 2), undefined);
  assert.equal(foldCost(state, event('tool/result', 2, {})), state);
});
