(() => {
// Deepy artwork: calmly-eating-bugs (@wp3171216237), via Nwflower/dsh-claude-style.
function applyDeepy(ctx, require) {
    const { createElement: h, useEffect, useRef, useState } = require('react');
    const sheets = {};
    if (!sheets || !sheets.idle) return;
    const images = new Map();
    const selectChat = chat => {
      const timeline = chat?.timeline;
      const turn = timeline?.turns.get(timeline.turnOrder.at(-1));
      const assistant = turn?.steps.at(-1)?.data.get('assistant-step');
      let working = assistant?.status === 'running' && assistant.blocks.at(-1) && assistant.blocks.at(-1).kind !== 'reasoning';
      let compacting = false;
      for (const node of chat?.nodes?.values?.() ?? []) {
        if (node.kind === 'compaction' && node.data?.status === 'running') compacting = true;
        if (node.kind !== 'tool-call') continue;
        const root = node.data?.root;
        if (root && root.turn === turn?.turn && !('kind' in root)) working = true;
      }
      return compacting ? 'compacting' : turn?.status === 'open' ? working ? 'typing' : 'thinking' : 'idle';
    };

    function Sprite({ pose, failed }) {
      const canvas = useRef(null), previous = useRef(pose), gesture = useRef(null), clicks = useRef([]);
      const [idle, setIdle] = useState('idle'), [reaction, setReaction] = useState(null);
      const [activity, setActivity] = useState(0);
      useEffect(() => {
        const last = previous.current;
        previous.current = pose;
        if (pose === 'idle' && last !== 'idle' && last !== 'error') setReaction(failed ? 'error' : 'happy');
      }, [pose, failed]);
      useEffect(() => {
        if (!reaction || reaction === 'drag') return;
        const delay = sheets[reaction].frames * 50 * (reaction === 'happy' || reaction === 'error' ? 2 : 1);
        const timer = setTimeout(() => setReaction(null), delay);
        return () => clearTimeout(timer);
      }, [reaction]);
      const asleep = useRef(false);
      useEffect(() => {
        // Idle extras keep coming every 20-40 s (upstream EXTRA_MIN_MS/EXTRA_SPAN_MS); input never resets them.
        setIdle('idle');
        asleep.current = false;
        if (pose !== 'idle') return;
        let extra, back;
        const schedule = () => {
          extra = setTimeout(() => {
            if (!asleep.current && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
              const key = Math.random() < 0.5 ? 'idle-look' : 'idle-spout';
              setIdle(key);
              back = setTimeout(() => { if (!asleep.current) setIdle('idle'); }, sheets[key].frames * 50);
            }
            schedule();
          }, 20000 + Math.random() * 20000);
        };
        schedule();
        return () => { clearTimeout(extra); clearTimeout(back); };
      }, [pose]);
      useEffect(() => {
        // Input only pushes back the 60 s doze (upstream SLEEP_AFTER_MS) and wakes a sleeping Deepy.
        if (pose !== 'idle') return;
        const sleep = setTimeout(() => { asleep.current = true; setIdle('sleeping'); }, 60000);
        const onActivity = () => {
          if (asleep.current) { asleep.current = false; setIdle('idle'); setReaction('waking'); }
          setActivity(value => value + 1);
        };
        window.addEventListener('keydown', onActivity);
        window.addEventListener('pointerdown', onActivity);
        return () => {
          clearTimeout(sleep);
          window.removeEventListener('keydown', onActivity);
          window.removeEventListener('pointerdown', onActivity);
        };
      }, [pose, activity]);
      const key = reaction ?? (pose === 'idle' ? idle : pose);
      useEffect(() => {
        const context = canvas.current?.getContext('2d');
        if (!context) return;
        const sheet = sheets[key], motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        const [x, y, w, height] = sheet.box.map(value => value * 5);
        const pad = sheet.gutter * 5;
        let image, disposed = false, request, start, last = -1;
        function draw(time) {
          if (!image || document.hidden) return;
          start ??= time;
          const frame = motion.matches ? sheet.still : Math.floor((time - start) / 50) % sheet.frames;
          if (last !== frame) {
            last = frame;
            context.clearRect(0, 0, 260, 250);
            context.drawImage(image, frame % 8 * (w + 2 * pad) + pad, Math.floor(frame / 8) * (height + 2 * pad) + pad,
              w, height, x, y, w, height);
          }
          if (!motion.matches) request = requestAnimationFrame(draw);
        }
        function restart() { cancelAnimationFrame(request); start = undefined; last = -1; draw(performance.now()); }
        if (!images.has(key)) {
          const next = new Image();
          next.src = sheet.url;
          images.set(key, next.decode().then(() => next));
        }
        images.get(key).then(next => { if (!disposed) { image = next; restart(); } }).catch(() => {});
        motion.addEventListener('change', restart);
        document.addEventListener('visibilitychange', restart);
        return () => {
          disposed = true; cancelAnimationFrame(request);
          motion.removeEventListener('change', restart);
          document.removeEventListener('visibilitychange', restart);
        };
      }, [key]);

      const clearGesture = () => {
        if (gesture.current?.dragging) setReaction(null);
        gesture.current = null;
      };
      return h('div', { 'aria-hidden': true, style: { height: 68, position: 'relative', pointerEvents: 'none' } },
        h('div', { style: { width: 72, height: 69, position: 'absolute',
          insetInlineEnd: 'calc(max(var(--dsh-composer-side-clearance, 16px), (100% - var(--dsh-composer-card-max-width, 100%)) / 2) + 8px)',
          bottom: 'calc(0px - var(--dsh-composer-stack-gap, 6px))' } },
        h('canvas', { ref: canvas, width: 260, height: 250, style: { width: '100%', height: '100%' } }),
        h('div', { style: { position: 'absolute', left: '23%', top: '60%', width: '63%', height: '36%', pointerEvents: 'auto', touchAction: 'none', cursor: 'grab' },
          onPointerDown(event) {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            gesture.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
          },
          onPointerMove(event) {
            const g = gesture.current;
            if (!g || g.id !== event.pointerId || g.dragging) return;
            if (Math.hypot(event.clientX - g.x, event.clientY - g.y) >= 6) {
              g.dragging = true; setReaction('drag');
            }
          },
          onPointerUp(event) {
            const g = gesture.current;
            if (!g || g.id !== event.pointerId) return;
            clearGesture();
            if (g.dragging) return;
            const rect = event.currentTarget.getBoundingClientRect(), now = Date.now();
            clicks.current = [...clicks.current.filter(time => now - time < 650), now];
            setReaction(clicks.current.length >= 3 ? 'tickle' : event.clientX < rect.left + rect.width / 2 ? 'poke-left' : 'poke-right');
          },
          onLostPointerCapture: clearGesture,
          onPointerCancel: clearGesture,
        })));
    }

    function Deepy({ sessionId, useChat, useSessionStatus }) {
      const status = useSessionStatus(map => {
        const current = map.get(sessionId);
        const busy = [...map.values()].filter(entry => entry.running).length;
        return `${current?.pendingInteraction ? 'notification' : current?.running ? 'thinking' : 'idle'}:${Math.min(busy, 4)}:${Boolean(current?.completionFailed)}`;
      });
      const [level, busy, failure] = status.split(':');
      const chat = useChat(selectChat);
      let pose = level === 'notification' ? level : chat === 'idle' ? level : chat;
      if (pose === 'typing') pose = busy >= 4 ? 'conducting' : busy >= 3 ? 'building' : busy >= 2 ? 'music' : 'typing';
      return h(Sprite, { key: sessionId, pose, failed: failure === 'true' });
    }
    const name = 'conversation.input.dock';
    ctx.slots.inject(name, function* () {
      // Same slot cell as the standalone mascot; prefer this bundle when both are enabled.
      yield ctx.slots.register({ name, id: 'local-deepy-mascot', order: 100, priority: 1 }, Deepy);
    });
}

window.__ModuleLoader__.load({
  id: '@local/model-cost-tracker',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'local-model-costs';
    const en = {
      costs: 'Costs (USD)', recorded: 'Recorded costs (USD)', session: 'Session', turn: 'Latest run',
      total: 'Session total', history: 'Per-turn costs', turnLabel: 'Turn', requests: 'requests', empty: 'No recorded turns yet.',
      kDaily: 'K daily', quota: 'Official K daily quota (USD)', spent: 'Spent', limit: 'Limit', remaining: 'Remaining',
      primary: 'Primary', secondary: 'Secondary', saved: 'Token saved', notSaved: 'No token saved', monitoring: 'Monitoring',
      checked: 'Last checked', refills: 'Refills', unavailable: 'Daily quota unavailable.', stale: 'Daily quota is out of date.',
      quotaLoading: 'Loading quota status…', quotaSetup: 'Save a token for the monitored account to see official quota.',
      localOnly: 'K quota and token settings are only available in the local Harness app or a loopback browser.',
      kSettings: 'K token settings',
      token: 'K token', save: 'Save', forget: 'Forget', switchAccount: 'Monitor this account', refresh: 'Refresh quota', retry: 'Retry status',
      statusError: 'Could not load K quota status.', saveError: 'Could not save the K token.',
      forgetError: 'Could not forget the K token.', selectError: 'Could not switch the monitored account.', refreshError: 'Could not refresh K quota.',
    };
    const zh = {
      costs: '费用（美元）', recorded: '已记录费用（美元）', session: '会话', turn: '最近运行',
      total: '会话总费用', history: '每轮费用', turnLabel: '轮次', requests: '次请求', empty: '暂无已记录轮次。',
      kDaily: 'K 每日额度', quota: 'K 官方每日额度（美元）', spent: '已用', limit: '限额', remaining: '剩余',
      primary: '主账号', secondary: '备用账号', saved: '已保存令牌', notSaved: '未保存令牌', monitoring: '正在监控',
      checked: '上次检查', refills: '重置时间', unavailable: '无法获取每日额度。', stale: '每日额度数据已过期。',
      quotaLoading: '正在加载额度状态…', quotaSetup: '请为受监控的账号保存令牌以查看官方额度。',
      localOnly: 'K 额度和令牌设置仅在本地 Harness 应用或通过回环地址访问的浏览器中可用。',
      kSettings: 'K 令牌设置',
      token: 'K 令牌', save: '保存', forget: '忘记令牌', switchAccount: '监控此账号', refresh: '刷新额度', retry: '重试',
      statusError: '无法加载 K 额度状态。', saveError: '无法保存 K 令牌。',
      forgetError: '无法忘记 K 令牌。', selectError: '无法切换受监控的账号。', refreshError: '无法刷新 K 额度。',
    };
    const money = (value, digits = 6) => '$' + (value ?? 0).toFixed(digits);
    const quotaMoney = value => Number.isFinite(value)
      ? value.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 8 }) : '—';
    const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : null;
    const accounts = ['primary', 'secondary'];
    const { protocol, host, hostname } = window.location;
    const local = (protocol === 'dsh-app:' && host === 'app') ||
      ((protocol === 'http:' || protocol === 'https:') && (['localhost', '[::1]'].includes(hostname) || /^127(?:\.\d{1,3}){3}$/.test(hostname)));
    async function quotaRequest(action, payload, signal) {
      const response = await fetch('/api/model-cost-quota', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', 'X-Model-Cost-Quota-Request': '1' },
        body: JSON.stringify({ action, ...payload }),
      });
      const body = await response.json();
      if (!response.ok || body?.error || !accounts.includes(body?.result?.active) || !body.result.accounts) {
        throw new Error('K quota request failed');
      }
      return body.result;
    }
    function useKQuota() {
      const [state, setState] = React.useState(null);
      const [statusFailed, setStatusFailed] = React.useState(false);
      const [actionError, setActionError] = React.useState(null);
      const [pending, setPending] = React.useState(false);
      const request = React.useRef(null);
      const run = React.useCallback(async (action, payload) => {
        const isStatus = action === 'status';
        if (!local || request.current && (isStatus || request.current.action !== 'status')) return;
        request.current?.controller.abort(); // A user action takes precedence over a background read.
        const controller = new AbortController();
        request.current = { action, controller };
        if (!isStatus) {
          setPending(true);
          setActionError(null);
        }
        try {
          const result = await quotaRequest(action, payload, controller.signal);
          if (controller.signal.aborted) return;
          setState(result);
          setStatusFailed(false);
        } catch {
          if (controller.signal.aborted) return;
          if (isStatus) setStatusFailed(true);
          else setActionError(`${action}Error`); // Never render raw response text from token operations.
        } finally {
          if (request.current?.controller === controller) request.current = null;
          if (!isStatus && !controller.signal.aborted) setPending(false);
        }
      }, []);
      React.useEffect(() => {
        if (!local) return;
        let interval;
        const poll = () => { if (document.visibilityState === 'visible') void run('status'); };
        const onVisibilityChange = () => {
          clearInterval(interval);
          if (document.visibilityState === 'visible') {
            poll();
            interval = setInterval(poll, 20000);
          } else if (request.current?.action === 'status') {
            request.current.controller.abort();
            request.current = null;
          }
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        onVisibilityChange();
        return () => {
          document.removeEventListener('visibilitychange', onVisibilityChange);
          clearInterval(interval);
          request.current?.controller.abort();
          request.current = null;
        };
      }, [run]);
      return { state, statusFailed, actionError, pending, run };
    }
    const css = `
      .local-costs{position:relative;flex:none;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;font-family:inherit;font-weight:400;font-variant-numeric:tabular-nums}
      .local-costs>summary{cursor:pointer;list-style:none;padding:1px 8px;border-radius:6px;white-space:nowrap;color:inherit;font:inherit}
      .local-costs>summary::-webkit-details-marker{display:none}
      .local-costs>summary:hover,.local-costs[open]>summary{background:var(--dsw-alias-bg-layer-2)}
      .local-costs>summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
      .local-costs-panel{position:fixed;z-index:1101;box-sizing:border-box;width:min(340px,calc(100vw - 48px));max-height:55vh;overflow:auto;padding:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-border-l1) 45%,transparent);border-radius:16px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 86%,transparent);backdrop-filter:blur(24px) saturate(140%);-webkit-backdrop-filter:blur(24px) saturate(140%);color:var(--dsw-alias-label-secondary);white-space:normal;font-size:12px;line-height:20px}
      .local-costs-panel h3{font-size:13px;line-height:20px;margin:0 0 10px;font-weight:500;color:var(--dsw-alias-label-primary)}
      .local-costs-row{display:flex;justify-content:space-between;gap:14px;margin:6px 0}
      .local-costs-row strong{font-weight:500;color:var(--dsw-alias-label-primary)}
      .local-costs-panel hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:10px 0}
      .local-costs-turns{max-height:200px;overflow:auto}
      .local-costs-panel p{margin:4px 0}
      .local-costs-settings>summary{cursor:pointer;color:var(--dsw-alias-label-primary)}
      .local-costs-settings fieldset{min-width:0;margin:8px 0 0;padding:7px 8px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px}
      .local-costs-settings legend{padding:0 4px;color:var(--dsw-alias-label-primary)}
      .local-costs-controls{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
      .local-costs-panel button,.local-costs-settings input{font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:2px 7px;background:var(--dsw-alias-bg-layer-1)}
      .local-costs-settings input{flex:1;min-width:0}
      .local-costs-panel button:enabled{cursor:pointer}
      .local-costs-panel button:hover:enabled{background:var(--dsw-alias-bg-layer-2)}
      .local-costs-panel :focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .local-costs-panel button:disabled{opacity:.6}
      @media(max-width:620px){.local-costs>summary{white-space:normal}.local-costs-summary-part{display:inline-block}}
    `;
    function AccountSettings({ id, configured, active, pending, run, t }) {
      const password = React.useRef(null);
      const save = () => {
        const input = password.current;
        if (!input.reportValidity()) return;
        const token = input.value.trim();
        input.value = '';
        if (token) void run('save', { account: id, token });
      };
      return h('fieldset', { disabled: pending },
        h('legend', null, t(id)),
        h('p', null, `${t(configured ? 'saved' : 'notSaved')}${active ? ` · ${t('monitoring')}` : ''}`),
        h('div', { className: 'local-costs-controls' },
          h('input', { ref: password, type: 'password', required: true, autoComplete: 'new-password', spellCheck: false,
            'aria-label': `${t(id)} · ${t('token')}`, placeholder: t('token'),
            onKeyDown: event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              save();
            } }),
          h('button', { type: 'button', onClick: save }, t('save')),
        ),
        configured && h('div', { className: 'local-costs-controls' },
          !active && h('button', { type: 'button', onClick: () => run('select', { account: id }) }, t('switchAccount')),
          h('button', { type: 'button', onClick: () => run('forget', { account: id }) }, t('forget')),
        ),
      );
    }
    function KQuota({ quota, t }) {
      const { state, statusFailed, actionError, pending, run } = quota;
      const [settingsOpen, setSettingsOpen] = React.useState(false);
      const active = state?.active;
      const account = state?.accounts?.[active];
      const daily = dailyQuota(quota);
      const checked = time(account?.checkedAt);
      const refill = time(daily?.refillAt);
      const metrics = [['spent', daily?.used], ['limit', daily?.total], ['remaining', daily?.remaining]];
      const status = !local ? 'localOnly' : statusFailed ? 'statusError' : !state ? 'quotaLoading' :
        !account?.configured ? 'quotaSetup' : account.stale ? 'stale' : !daily ? 'unavailable' : null;
      return h('section', { 'aria-label': t('quota'), 'aria-busy': pending },
        h('h3', null, t('quota')),
        account?.configured && h('p', null, `${t('monitoring')}: ${t(active)}`),
        daily && metrics.map(([key, value]) => h('div', { key, className: 'local-costs-row' },
          h('span', null, t(key)), h('strong', null, quotaMoney(value)),
        )),
        status && h('p', null, t(status)),
        checked && h('p', null, `${t('checked')}: ${checked}`),
        refill && h('p', null, `${t('refills')}: ${refill}`),
        actionError && h('p', { role: 'alert' }, t(actionError)),
        local && (statusFailed || account?.configured) && h('div', { className: 'local-costs-controls' },
          statusFailed && h('button', { type: 'button', disabled: pending, onClick: () => run('status') }, t('retry')),
          account?.configured && h('button', { type: 'button', disabled: pending, onClick: () => run('refresh', { account: active }) }, t('refresh')),
        ),
        local && state && h('details', { className: 'local-costs-settings', onToggle: event => setSettingsOpen(event.currentTarget.open) },
          h('summary', null, t('kSettings')),
          settingsOpen && accounts.map(id => h(AccountSettings, { key: id, id, configured: state.accounts[id]?.configured, active: active === id, pending, run, t })),
        ),
      );
    }
    function dailyQuota({ state, statusFailed }) {
      const account = state?.accounts?.[state.active];
      return !statusFailed && account?.configured && !account.stale ? account.quota?.find(item => item.period === 'Daily') : null;
    }
    function Costs({ useProjection, useDocumentPortal, t }) {
      const state = useProjection('localModelCosts');
      const quota = useKQuota();
      const daily = dailyQuota(quota);
      const [open, setOpen] = React.useState(false);
      const [panelPos, setPanelPos] = React.useState(null);
      const ref = React.useRef(null);
      const panelRef = React.useRef(null);
      const DocumentPortal = useDocumentPortal?.();
      const updatePos = React.useCallback(() => {
        const rect = ref.current?.getBoundingClientRect();
        if (!rect) return;
        setPanelPos({
          right: `${Math.max(12, window.innerWidth - rect.right)}px`,
          bottom: `${Math.max(12, window.innerHeight - rect.top + 8)}px`,
        });
      }, []);
      React.useEffect(() => {
        if (!open) return;
        updatePos();
        window.addEventListener('resize', updatePos);
        return () => window.removeEventListener('resize', updatePos);
      }, [open, updatePos]);
      React.useEffect(() => {
        const dismiss = event => {
          const details = ref.current;
          if (!details?.open) return;
          const inside = details.contains(event.target) || panelRef.current?.contains(event.target);
          if (event.key === 'Escape' || event.type === 'pointerdown' && !inside) {
            details.open = false;
            if (event.key === 'Escape' && (inside || details.contains(document.activeElement))) details.querySelector('summary')?.focus();
          }
        };
        document.addEventListener('keydown', dismiss);
        document.addEventListener('pointerdown', dismiss);
        return () => { document.removeEventListener('keydown', dismiss); document.removeEventListener('pointerdown', dismiss); };
      }, []);
      const total = state?.total;
      const latest = state?.turns.find(row => row.turn === state.latestTurn);
      const row = (label, value) => h('div', { className: 'local-costs-row', key: label }, h('span', null, label), h('strong', null, money(value)));
      const compactMoney = v => '$' + v.toFixed(2);
      const compact = daily ? `${compactMoney(daily.used)} / ${compactMoney(daily.total)}` : '—';
      const tooltip = daily ? `${t('quota')}: ${t('spent')} ${quotaMoney(daily.used)} · ${t('limit')} ${quotaMoney(daily.total)} · ${t('remaining')} ${quotaMoney(daily.remaining)}` : t('costs');
      const panel = open && h('section', { ref: panelRef, className: 'local-costs-panel', style: panelPos ?? undefined, 'aria-label': t('costs') },
        h('h3', null, t('recorded')), row(t('total'), total?.total), row(t('turn'), latest?.total),
        h('hr'), h(KQuota, { quota, t }),
        h('hr'), h('h3', null, t('history')),
        h('div', { className: 'local-costs-turns' }, state?.turns.length ? [...state.turns].reverse().map(turn => row(`${t('turnLabel')} ${turn.turn} · ${turn.requests} ${t('requests')}`, turn.total)) : h('span', null, t('empty'))),
      );
      return h(React.Fragment, null,
        h('style', null, css),
        h('details', { ref, className: 'local-costs', 'data-testid': 'model-cost-tracker', onToggle: event => {
          const next = event.currentTarget.open;
          if (next) updatePos();
          setOpen(next);
        } },
          h('summary', { title: tooltip },
            h('span', { className: 'local-costs-summary-part' }, `${t('turn')} ${money(latest?.total, 2)}`),
            local && ' · ', local && h('span', { className: 'local-costs-summary-part' }, compact),
          ),
          DocumentPortal ? (panel && h(DocumentPortal, null, panel)) : panel,
        ),
      );
    }
    Object.assign(en, {
      guardTitle: 'Cost Guard paused this request', guardStep: 'Step', guardModel: 'Model', guardModelChange: 'Model changed: ',
      guardSpend: 'Turn spend', guardRequest: 'Last request',
      'guard-turn_limit': 'Turn spend reached $5.00',
      'guard-request_limit': 'Last request exceeded $1.00',
      'guard-costly_pair': 'Two consecutive requests exceeded $0.20 each',
      'guard-zero_cache': 'Two confirmed cache misses within 12 hours',
      'guard-allow': 'Allow this step', 'guard-allow-turn': 'Allow rest of turn', 'guard-deny': 'Deny & stop',
      guardError: 'Could not submit your decision. Try again if the request is still pending.',
    });
    Object.assign(zh, {
      guardTitle: '费用保护已暂停此请求', guardStep: '步骤', guardModel: '模型', guardModelChange: '模型已切换：',
      guardSpend: '本轮费用', guardRequest: '上次请求',
      'guard-turn_limit': '本轮费用已达 $5.00',
      'guard-request_limit': '上次请求费用超过 $1.00',
      'guard-costly_pair': '连续两次请求费用均超过 $0.20',
      'guard-zero_cache': '12 小时内连续两次确认未命中缓存',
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
          prompt.lastRequestUsd != null && metric('guardRequest', money(prompt.lastRequestUsd, 4))),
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
        applyDeepy(ctx, require);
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

})();
