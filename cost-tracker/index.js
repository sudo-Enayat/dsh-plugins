import { z } from 'zod';
import { initialState, foldCost } from './pricing.js';
import { registerBilling } from './billing.js';
import { createCostGuard, registerGuardRoutes } from './guard.js';
import { registerBudget } from './budget.js';
export const inject = ['sessionProjections', 'tools'];
export async function apply(ctx) {
  const money = z.number().finite().nonnegative();
  const totals = z.object({ input: money, output: money, cacheRead: money, cacheWrite: money, total: money, requests: money, unavailable: money, unpricedWriteTokens: money,
    inputTokens: money, outputTokens: money, cacheReadTokens: money, cacheWriteTokens: money, totalTokens: money, reasoningTokens: money, usageReports: money });
  const schema = z.object({ inheritedEventCount: money, model: z.string(), latestTurn: z.number().nullable(), total: totals, turns: z.array(totals.extend({ turn: z.number() })) });
  const projectionHandle = await ctx.sessionProjections.register({
    key: 'localModelCosts', stateVersion: 3, stateSchema: schema,
    init: (_header, inheritedEventCount) => initialState(inheritedEventCount),
    apply: foldCost,
    wire: { viewSchema: schema, view: state => state, summary: false },
  });
  const guard = createCostGuard(ctx, projectionHandle);
  ctx.effect(() => () => guard.dispose());
  registerBilling(ctx, guard);
  registerGuardRoutes(ctx, guard);
  registerBudget(ctx);
}
