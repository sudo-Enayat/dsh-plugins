// Deepy artwork: calmly-eating-bugs (@wp3171216237), via Nwflower/dsh-claude-style.
function applyDeepy(ctx, require) {
    const { createElement: h, useEffect, useRef, useState } = require('react');
    const sheets = __SHEETS__;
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
