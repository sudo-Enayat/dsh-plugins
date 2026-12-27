import { randomUUID } from 'node:crypto';

export const TURN_LIMIT_USD = 5;
const CACHE_WINDOW = 12 * 60 * 60 * 1000;
const API = '/api/local-cost-guard';
const decisions = new Set(['allow', 'allow-turn', 'deny']);
const positiveInt = value => Number.isInteger(value) && value > 0 ? value : undefined;
const nonnegative = value => Number.isFinite(value) && value >= 0 ? value : 0;
// Billing receipts can carry nanodollars. Ignore only floating-point noise far below one nanodollar.
const reachesTurnLimit = usd => Math.round(usd * 1e9) >= TURN_LIMIT_USD * 1e9;

function optionalService(ctx, name) {
  try { return ctx.get?.(name) ?? ctx[name]; } catch { return undefined; }
}

function sessionOf(agents, sessionId) {
  try {
    const initiator = agents?.currentInitiator?.();
    if (initiator?.id === sessionId && initiator.session) return initiator.session;
  } catch { /* Try explicit lookup if there is no usable initiator. */ }
  try { return agents?.get?.(sessionId)?.session; } catch { return undefined; }
}

function boundaryOf(agents, session) {
  if (!session) return {};
  try {
    const boundary = agents?.turnBoundaryOf?.(session);
    const step = boundary?.lastStepStartSeq == null ? undefined : session.eventAt?.(boundary.lastStepStartSeq)?.data;
    if (positiveInt(step?.turn)) return { turn: step.turn, step: positiveInt(step.step) };
    const startTurn = boundary?.openTurnStartSeq == null ? undefined : session.eventAt?.(boundary.openTurnStartSeq)?.data?.turn;
    return { turn: positiveInt(startTurn) ?? positiveInt(boundary?.lastTurn) };
  } catch { return {}; }
}

export function createCostGuard(ctx, projectionHandle) {
  const sessions = new Map();
  const pending = new Map();
  const listeners = new Set();
  let disposed = false;

  function snapshot(sessionId) {
    return { pending: [...pending.values()].map(entry => entry.prompt).filter(prompt => sessionId == null || prompt.sessionId === sessionId) };
  }
  function broadcast(sessionId) {
    for (const listener of listeners) {
      if (listener.sessionId == null || listener.sessionId === sessionId) listener.send(snapshot(listener.sessionId));
    }
  }
  function subscribe(sessionId, send) {
    const listener = { sessionId, send };
    listeners.add(listener);
    try { send(snapshot(sessionId)); } catch (error) { listeners.delete(listener); throw error; }
    return () => listeners.delete(listener);
  }
  function begin(options) {
    const { sessionId, model } = options;
    if (!sessionId || disposed || options.signal?.aborted) return;
    const agents = optionalService(ctx, 'agents');
    const session = sessionOf(agents, sessionId);
    let projected;
    try { if (session) projected = projectionHandle?.stateOf(session); } catch { /* In-memory fallback. */ }
    const boundary = boundaryOf(agents, session);
    let state = sessions.get(sessionId);
    if (!state) {
      state = { turn: 1, step: 0, spend: new Map() };
      sessions.set(sessionId, state);
    }
    const turn = boundary.turn ?? positiveInt(projected?.latestTurn) ?? state.turn;
    if (state.turn !== turn) {
      state.turn = turn;
      state.step = 0;
      state.allowedTurn = undefined;
    }
    const projectedRow = projected?.turns?.find(row => row.turn === turn);
    const step = boundary.step ?? Math.max(state.step, nonnegative(projectedRow?.requests)) + 1;
    state.step = step;
    const turnSpendUsd = Math.max(state.spend.get(turn) ?? 0, nonnegative(projectedRow?.total));
    state.spend.set(turn, turnSpendUsd);

    const call = { sessionId, turn, step, model, provider: options.provider, state };
    if (state.allowedTurn === turn) return call;
    const previous = state.previous;
    const modelChange = previous?.model && previous.model !== model ? { from: previous.model, to: model } : undefined;
    const reasons = [];
    if (reachesTurnLimit(turnSpendUsd)) reasons.push('turn_limit');
    if (previous && !previous.acknowledged) {
      if (previous.cost > 1) reasons.push('request_limit');
      if (previous.costlyPair) reasons.push('costly_pair');
      if (previous.missPair && Date.now() - previous.at <= CACHE_WINDOW &&
          previous.provider === options.provider && previous.model === model) reasons.push('zero_cache');
      if (reasons.length) call.event = previous;
    }
    if (reasons.length) call.prompt = {
      id: randomUUID(), sessionId, turn, step, model, reasons,
      ...(modelChange && { modelChange }),
      turnSpendUsd, turnLimitUsd: TURN_LIMIT_USD,
      lastRequestUsd: previous?.cost ?? null,
    };
    return call;
  }

  function complete(call, usage, receipt) {
    if (!call || disposed) return;
    const { state, turn, model, provider } = call;
    const cost = Number.isFinite(receipt?.totalUsd) && receipt.totalUsd >= 0 ? receipt.totalUsd : null;
    state.spend.set(turn, (state.spend.get(turn) ?? 0) + (cost ?? 0));
    const prior = state.previous;
    const at = Date.now();
    const miss = usage?.cacheReadTokens === 0 &&
      (nonnegative(usage.inputTokens) + nonnegative(usage.cacheWriteTokens) > 0);
    state.previous = {
      model, provider, at, cost, miss,
      costlyPair: cost > .2 && prior?.cost > .2,
      missPair: turn > 1 && miss && prior?.miss && model === prior.model && provider === prior.provider &&
        at >= prior.at && at - prior.at <= CACHE_WINDOW,
      acknowledged: state.allowedTurn === turn,
    };
  }

  function wait(call, signal) {
    if (disposed || signal?.aborted) return 'aborted';
    if (!call?.prompt || call.state.allowedTurn === call.turn) return 'allow';
    const { prompt } = call;
    return new Promise(resolve => {
      const abort = () => settle('aborted');
      function settle(decision, announce = true) {
        if (!pending.delete(prompt.id)) return;
        signal?.removeEventListener('abort', abort);
        if (decision === 'allow' || decision === 'allow-turn') {
          if (call.event) call.event.acknowledged = true;
        }
        resolve(decision);
        if (announce) broadcast(call.sessionId);
      }
      pending.set(prompt.id, { prompt, call, settle });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else broadcast(call.sessionId);
    });
  }

  function decide(id, decision) {
    const entry = pending.get(id);
    if (!entry || !decisions.has(decision)) return false;
    const { call } = entry;
    if (decision === 'allow-turn' && call.state.turn === call.turn) {
      call.state.allowedTurn = call.turn;
      // Requests already parked for this turn also fall under the turn approval.
      for (const item of pending.values()) {
        if (item.call.state === call.state && item.call.turn === call.turn) item.settle(decision, false);
      }
      broadcast(call.sessionId);
    } else entry.settle(decision);
    return true;
  }

  function dispose() {
    disposed = true;
    for (const entry of pending.values()) entry.settle('aborted');
    sessions.clear();
    listeners.clear();
  }

  return { begin, complete, wait, decide, snapshot, subscribe, dispose };
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function sameOrigin(req, server) {
  const { origin, 'sec-fetch-site': site } = req.headers;
  if (site === 'cross-site' || site === 'same-site') return false;
  if (origin === undefined) return true;
  try { return origin === server.getOrigin(); } catch { return false; }
}

const BODY_LIMIT = 8192;
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    function cleanup() {
      req.off('data', data);
      req.off('end', end);
      req.off('close', invalid);
      req.off('error', invalid);
    }
    function invalid() { cleanup(); reject(new Error('Invalid body')); }
    function data(chunk) {
      size += chunk.length;
      if (size > BODY_LIMIT) { invalid(); req.resume(); }
      else chunks.push(chunk);
    }
    function end() { cleanup(); resolve(Buffer.concat(chunks).toString('utf8')); }
    if (Number(req.headers['content-length']) > BODY_LIMIT) { req.resume(); invalid(); return; }
    req.on('data', data);
    req.once('end', end);
    req.once('close', invalid);
    req.once('error', invalid);
  });
}

export function registerGuardRoutes(ctx, guard) {
  ctx.inject(['webServer'], webCtx => {
    webCtx.effect(() => {
      const server = webCtx.webServer;
      const connections = new Set();
      const disposers = [];
      const register = (suffix, method, handler) => disposers.push(server.register({
        kind: 'exact', path: `${API}/${suffix}`,
        handler(req, res) {
          if (req.method !== method) { res.setHeader('Allow', method); json(res, 405, { error: 'Method not allowed' }); return; }
          const sessionId = new URL(req.url, 'http://localhost').searchParams.get('sessionId');
          return handler(req, res, sessionId);
        },
      }));
      function dispose() {
        for (const disconnect of connections) disconnect();
        for (const unregister of disposers.reverse()) unregister();
      }
      try {
        register('pending', 'GET', (_req, res, sessionId) => json(res, 200, guard.snapshot(sessionId)));
        register('events', 'GET', (req, res, sessionId) => {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
          });
          let unsubscribe, heartbeat;
          function disconnect() {
            if (!connections.delete(disconnect)) return;
            req.off('close', disconnect);
            res.off('close', disconnect);
            res.off('error', disconnect);
            clearInterval(heartbeat);
            unsubscribe?.();
            if (!res.destroyed && !res.writableEnded) res.end();
          }
          function send(frame) {
            if (res.destroyed || res.writableEnded) { disconnect(); return; }
            // Unread clients should reconnect for a fresh snapshot rather than buffer indefinitely.
            if (res.writableLength > 64 * 1024) { res.destroy(); disconnect(); return; }
            res.write(frame);
          }
          connections.add(disconnect);
          req.once('close', disconnect);
          res.once('close', disconnect);
          res.once('error', disconnect);
          heartbeat = setInterval(() => send(': heartbeat\n\n'), 25_000);
          unsubscribe = guard.subscribe(sessionId, value => send(`event: pending\ndata: ${JSON.stringify(value)}\n\n`));
          if (!connections.has(disconnect)) unsubscribe();
        });
        register('decide', 'POST', async (req, res) => {
          if (!sameOrigin(req, server)) { req.resume(); json(res, 403, { error: 'Origin not allowed' }); return; }
          let payload;
          try { payload = JSON.parse(await readBody(req)); } catch { /* Invalid or oversized request. */ }
          if (res.destroyed) return;
          if (typeof payload?.id !== 'string' || !payload.id || !decisions.has(payload.decision)) {
            json(res, 400, { error: 'Invalid decision payload' });
          } else if (!guard.decide(payload.id, payload.decision)) {
            json(res, 404, { error: 'Prompt no longer pending' });
          } else {
            json(res, 200, { ok: true, id: payload.id, decision: payload.decision });
          }
        });
      } catch (error) { dispose(); throw error; }
      return dispose;
    });
  });
}
