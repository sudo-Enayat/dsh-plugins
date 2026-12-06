window.__ModuleLoader__.load({
  id: '@local/model-cost-tracker',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'local-model-costs';
    const en = { costs: 'Costs (USD)', session: 'Session', turn: 'Latest turn', total: 'Session total', history: 'Per-turn costs', turnLabel: 'Turn', requests: 'requests', empty: 'No recorded turns yet.' };
    const zh = { costs: '费用（美元）', session: '会话', turn: '最近一轮', total: '会话总费用', history: '每轮费用', turnLabel: '轮次', requests: '次请求', empty: '暂无已记录轮次。' };
    const money = (value, digits = 6) => '$' + (value ?? 0).toFixed(digits);
    const css = `
      .local-costs{position:relative;flex:none;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;font-family:inherit;font-weight:400;font-variant-numeric:tabular-nums}
      .local-costs>summary{cursor:pointer;list-style:none;padding:1px 8px;border-radius:6px;white-space:nowrap;color:inherit;font:inherit}
      .local-costs>summary::-webkit-details-marker{display:none}
      .local-costs>summary:hover,.local-costs[open]>summary{background:var(--dsw-alias-bg-layer-2)}
      .local-costs>summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
      .local-costs-panel{position:absolute;z-index:1101;bottom:calc(100% + 8px);right:0;box-sizing:border-box;width:min(340px,calc(100vw - 48px));max-height:55vh;overflow:auto;padding:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-border-l1) 45%,transparent);border-radius:16px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 86%,transparent);backdrop-filter:blur(24px) saturate(140%);-webkit-backdrop-filter:blur(24px) saturate(140%);color:var(--dsw-alias-label-secondary);white-space:normal;font-size:12px;line-height:20px}
      .local-costs-panel h3{font-size:13px;line-height:20px;margin:0 0 10px;font-weight:500;color:var(--dsw-alias-label-primary)}
      .local-costs-row{display:flex;justify-content:space-between;gap:14px;margin:6px 0}
      .local-costs-row strong{font-weight:500;color:var(--dsw-alias-label-primary)}
      .local-costs-panel hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:10px 0}
      .local-costs-turns{max-height:200px;overflow:auto}
    `;
    function Costs({ useProjection, t }) {
      const state = useProjection('localModelCosts');
      const ref = React.useRef(null);
      React.useEffect(() => {
        const dismiss = event => {
          if (ref.current && (event.key === 'Escape' || event.type === 'pointerdown' && !ref.current.contains(event.target))) ref.current.open = false;
        };
        document.addEventListener('keydown', dismiss);
        document.addEventListener('pointerdown', dismiss);
        return () => { document.removeEventListener('keydown', dismiss); document.removeEventListener('pointerdown', dismiss); };
      }, []);
      const total = state?.total;
      const latest = state?.turns.find(row => row.turn === state.latestTurn);
      const row = (label, value) => h('div', { className: 'local-costs-row', key: label }, h('span', null, label), h('strong', null, money(value)));
      return h(React.Fragment, null,
        h('style', null, css),
        h('details', { ref, className: 'local-costs', 'data-testid': 'model-cost-tracker' },
          h('summary', { 'aria-label': t('costs'), title: t('costs') }, `${t('session')} ${money(total?.total, 2)} · ${t('turn')} ${money(latest?.total, 2)}`),
          h('section', { className: 'local-costs-panel', 'aria-label': t('costs') },
            h('h3', null, t('costs')), row(t('total'), total?.total), row(t('turn'), latest?.total),
            h('hr'), h('h3', null, t('history')),
            h('div', { className: 'local-costs-turns' }, state?.turns.length ? [...state.turns].reverse().map(turn => row(`${t('turnLabel')} ${turn.turn} · ${turn.requests} ${t('requests')}`, turn.total)) : h('span', null, t('empty'))),
          ),
        ),
      );
    }
    Object.assign(en, {
      guardTitle: 'Cost Guard paused this request', guardStep: 'Step', guardModel: 'Model', guardModelChange: 'Model changed: ',
      guardSpend: 'Turn spend', guardTokens: 'tokens', guardCache: 'Last request cache hit / prompt tokens', guardNA: 'N/A',
      'guard-turn_limit': 'Turn spend has reached $1.00',
      'guard-zero_cache': 'Previous request had no cache hits on ≥5,000 prompt tokens',
      'guard-allow': 'Allow this step', 'guard-allow-turn': 'Allow rest of turn', 'guard-deny': 'Deny & stop',
      guardError: 'Could not submit your decision. Try again if the request is still pending.',
    });
    Object.assign(zh, {
      guardTitle: '费用保护已暂停此请求', guardStep: '步骤', guardModel: '模型', guardModelChange: '模型已切换：',
      guardSpend: '本轮费用', guardTokens: '令牌', guardCache: '上次请求的缓存命中率 / 提示令牌数', guardNA: '不适用',
      'guard-turn_limit': '本轮费用已达 $1.00',
      'guard-zero_cache': '上次请求至少有 5,000 个提示令牌，但未命中缓存',
      'guard-allow': '允许此步骤', 'guard-allow-turn': '允许本轮剩余步骤', 'guard-deny': '拒绝并停止',
      guardError: '无法提交决定。如果请求仍在等待，请重试。',
    });
    const guardCss = `
      .local-cost-guard{display:grid;gap:8px;box-sizing:border-box;width:100%;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary)}
      .local-cost-guard-card{display:grid;gap:8px;min-width:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-inline-start:3px solid var(--dsw-alias-state-warn-primary);border-radius:12px;background:var(--dsw-alias-bg-layer-1);overflow-wrap:anywhere}
      .local-cost-guard-card h3{margin:0;font-size:14px}
      .local-cost-guard-meta,.local-cost-guard-metrics dt{color:var(--dsw-alias-label-secondary)}
      .local-cost-guard-reasons,.local-cost-guard-actions{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
      .local-cost-guard-reasons li{padding:2px 7px;border-radius:6px;background:var(--dsw-alias-bg-layer-2)}
      .local-cost-guard-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr));gap:6px 12px;margin:0}
      .local-cost-guard-metrics dd{margin:2px 0 0;font-variant-numeric:tabular-nums;font-weight:600}
      .local-cost-guard-actions button{padding:5px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;cursor:pointer}
      .local-cost-guard-actions button:hover:enabled{background:var(--dsw-alias-bg-layer-2)}
      .local-cost-guard-actions button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
      .local-cost-guard-actions button:disabled{opacity:.6;cursor:default}
      .local-cost-guard-actions button[data-decision="allow"]{border-color:var(--dsw-alias-brand-primary)}
      .local-cost-guard-error,.local-cost-guard-actions button[data-decision="deny"]{color:var(--dsw-alias-state-error-primary)}
    `;
    const guardApi = '/api/local-cost-guard';
    function GuardPrompt({ prompt, label, onDecided, refresh }) {
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState(false);
      const request = React.useRef(null);
      React.useEffect(() => () => request.current?.abort(), []);
      React.useEffect(() => {
        if (!error) return;
        const timer = setTimeout(() => setError(false), 6000);
        return () => clearTimeout(timer);
      }, [error]);
      async function submit(decision) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError(false);
        try {
          const response = await fetch(`${guardApi}/decide`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
            body: JSON.stringify({ id: prompt.id, decision }),
          });
          if (!response.ok) throw new Error('Decision failed');
          if (!controller.signal.aborted) onDecided(prompt.id);
        } catch {
          if (!controller.signal.aborted) { setError(true); refresh(); }
        } finally {
          request.current = null;
          if (!controller.signal.aborted) setBusy(false);
        }
      }
      const metric = (key, value) => h('div', { key }, h('dt', null, label(key)), h('dd', null, value));
      return h('section', { className: 'local-cost-guard-card', 'aria-label': label('guardTitle'), 'aria-busy': busy },
        h('h3', { role: 'status' }, label('guardTitle')),
        h('div', { className: 'local-cost-guard-meta' }, `${label('turnLabel')} #${prompt.turn} · ${label('guardStep')} #${prompt.step} · ${label('guardModel')}: ${prompt.model}`),
        h('ul', { className: 'local-cost-guard-reasons' }, prompt.reasons.map(reason => h('li', { key: reason }, label(`guard-${reason}`)))),
        prompt.modelChange && h('div', null, `${label('guardModelChange')}${prompt.modelChange.from} → ${prompt.modelChange.to}`),
        h('dl', { className: 'local-cost-guard-metrics' },
          metric('guardSpend', `${money(prompt.turnSpendUsd, 4)} / ${money(prompt.turnLimitUsd, 2)}`),
          metric('guardCache', prompt.lastCacheHitRate == null ? label('guardNA') : `${(prompt.lastCacheHitRate * 100).toFixed(1)}%${prompt.lastPromptTokens == null ? '' : ` · ${prompt.lastPromptTokens.toLocaleString()} ${label('guardTokens')}`}`)),
        h('div', { className: 'local-cost-guard-actions' }, ['allow', 'allow-turn', 'deny'].map(decision => h('button', {
          key: decision, type: 'button', disabled: busy, 'data-decision': decision, onClick: () => submit(decision),
        }, label(`guard-${decision}`)))),
        error && h('div', { className: 'local-cost-guard-error', role: 'alert' }, label('guardError')),
      );
    }
    function GuardSession({ sessionId, t }) {
      const [pending, setPending] = React.useState([]);
      const refresh = React.useRef(null);
      const revision = React.useRef(0);
      React.useEffect(() => {
        const query = `?sessionId=${encodeURIComponent(sessionId)}`;
        const controller = new AbortController();
        let eventSource, poll, fetching = false;
        function load() {
          if (fetching || controller.signal.aborted) return;
          fetching = true;
          const before = revision.current;
          fetch(`${guardApi}/pending${query}`, { signal: controller.signal, cache: 'no-store' })
            .then(response => response.ok ? response.json() : null)
            .then(value => {
              if (!controller.signal.aborted && revision.current === before && Array.isArray(value?.pending)) setPending(value.pending);
            })
            .catch(() => {})
            .finally(() => { fetching = false; });
        }
        function fallback() {
          if (controller.signal.aborted) return;
          load();
          poll ??= setInterval(load, 5000);
        }
        refresh.current = load;
        load();
        try {
          eventSource = new EventSource(`${guardApi}/events${query}`);
          eventSource.addEventListener('pending', event => {
            if (controller.signal.aborted) return;
            try {
              const { pending: prompts } = JSON.parse(event.data);
              if (!Array.isArray(prompts)) return;
              revision.current++;
              setPending(prompts);
              clearInterval(poll);
              poll = undefined;
            } catch { fallback(); }
          });
          eventSource.onerror = fallback; // EventSource reconnects automatically; poll in the meantime.
        } catch { fallback(); }
        return () => {
          refresh.current = null;
          controller.abort();
          clearInterval(poll);
          eventSource?.close();
        };
      }, [sessionId]);
      if (!pending.length) return null;
      const label = key => t?.(key) ?? en[key] ?? key;
      return h('div', { className: 'local-cost-guard', 'data-testid': 'local-cost-guard' }, h('style', null, guardCss),
        pending.map(prompt => h(GuardPrompt, {
          key: prompt.id, prompt, label, refresh: () => refresh.current?.(),
          onDecided: id => { revision.current++; setPending(current => current.filter(entry => entry.id !== id)); },
        })),
      );
    }
    function CostGuardBanner({ sessionId, t }) {
      return sessionId ? h(GuardSession, { key: sessionId, sessionId, t }) : null;
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }));
        ctx.slots.inject('conversation.composer.dock', function* () {
          yield ctx.slots.register({ name: 'conversation.composer.dock', id: 'local-model-costs', order: 2, locale: NS }, Costs);
        });
        ctx.slots.inject('conversation.input.dock', function* () {
          yield ctx.slots.register({ name: 'conversation.input.dock', id: 'local-cost-guard', order: -10, locale: NS }, CostGuardBanner);
        });
      },
    };
  },
});
