import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daily, notice, registerBudget } from './budget.js';

function state(used) {
  return {active:'primary',accounts:{primary:{configured:true,token:'never',quota:[{period:'Monthly'},
    {period:'Daily', used, total:10, remaining:10-used, refillAt:'2026-12-28T00:00:00Z'}]}}};
}
test('per-agent notices combine jumps, honor refills, and warn only at nine', () => {
  const h = new Map();
  const read = n => notice(h, daily(state(n)));
  assert.match(read(0), /your compute budget: at most \$10 per day.*You and your subagents share it/);
  assert.equal(read(.999), '');
  assert.match(read(1), /reached \$1:/);
  assert.match(read(8.996), /\$2, \$4, \$5, \$7, \$8:/);
  assert.equal(read(8.99), '');
  assert.match(read(9), /WARNING/);
  assert.equal(notice(h,{...daily(state(9.7)),refillAt:'2026-12-28T00:00:00.001Z'}), '');
  assert.equal(read(9.7), '');
  assert.match(notice(h,{...daily(state(9)),account:'secondary'}), /WARNING/);
  assert.equal(read(9.9), '');
  assert.match(notice(h,{...daily(state(2)),refillAt:'2026-12-29T00:00:00Z'}), /reached \$2:/);
});
test('tool is read-only; admitted tail preserves request flags, independent child notices', async () => {
  let tool, listener, stream;
  const ctx = {tools:{register(t){tool=t;}},on(event, cb){if(event==='agent/assistant-stream')stream=cb;else listener=cb;},effect(){},inject(){}};
  registerBudget(ctx,{request:async ({action})=>{assert.ok(['check','status'].includes(action));return state(9.6);}});
  const result = await tool.execute({action:'reveal'});
  assert.equal(result, '$9.60/$10.00');
  const agent = {};
  const decision = {kind:'enter',startsRequestSeries:true,messages:Object.freeze([{id:'original'}])};
  const run = a => listener({agent:a, signal:AbortSignal.timeout(1000)},async()=>decision);
  for (const a of [agent,{}]) {
    const r = await run(a);
    assert.equal(r.startsRequestSeries,true);
    assert.equal(r.messages[0],decision.messages[0]);
    assert.match(r.messages.at(-1).content[0].text,/WARNING/);
    assert.match((await run(a)).messages.at(-1).content[0].text,/WARNING/);
    stream({agent:a, frame:{type:'start'}});
    assert.equal(await run(a),decision);
  }
});
test('new agents learn the tool and delegation even when quota lookup fails', async () => {
  const hooks = {};
  registerBudget({tools:{register(){}},on(name,cb){hooks[name]=cb;},effect(){},inject(){}}, {request:async()=>{throw Error('offline');}});
  const input = {kind:'enter',messages:[{id:'first'}]};
  for (const agent of [{},{}]) {
    const run = () => hooks['agent/pre-step']({agent,step:1,signal:new AbortController().signal},async()=>input);
    const text = (await run()).messages.at(-1).content[0].text;
    assert.match(text,/get_k_budget\(\)/);
    assert.match(text,/Subagents are much cheaper to run.*large file reads/);
    hooks['agent/assistant-stream']({agent,frame:{type:'start'}});
    assert.equal(await run(),input);
  }
});
test('unavailable never implies zero USD',()=>{
  assert.equal(daily(null).remaining,undefined);
  const s=state(0); s.accounts.primary.stale=true;
  assert.equal(daily(s).remaining,undefined);
});
