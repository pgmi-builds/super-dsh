import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OmpProvider } from '../dist/index.js';
import { initBridgeStore, closeBridgeStore } from '../dist/store/index.js';

test('cold resume closes interrupted turn before preparing future input', async()=>{
 const home=mkdtempSync(join(tmpdir(),'omp-cold-'));
 const store=initBridgeStore(join(home,'bridge.sqlite'));
 store.upsert({omp_session_id:'cold-native',dsh_session_id:'session-cold',session_file:join(home,'native.jsonl'),cwd:home,title:null,created_at:1,last_modified_at:1,transcript_size:0,model_provider:null,model_id:null,agent_preset:'omp',permission_preset:null,forked_from:null,archived:0,last_visited_at:null});
 // RC1 sessionData.open owns persisted-log repair; the factory must pass the
 // repaired data itself to prepare and close it if preparation fails.
 const events=[{type:'turn/start',seq:0,time:1,data:{turn:1}},{type:'turn/end',seq:1,time:1,data:{turn:1,reason:{kind:'interrupted'}}}];
 let captured, closed=0, openOptions;
 const data={header:{id:'session-cold',cwd:home},readEvents:async()=>events,close:async()=>{closed++;}};
 const ctx={fiber:{assertActive(){}},effect:()=>()=>{},get:name=>name==='sessionPersistence'?{}:undefined,sessionData:{open:async(_id,opts)=>{openOptions=opts;return data;}},sessions:{prepare:(input,opts)=>{captured={input,opts};throw new Error('captured preparation');}}};
 const provider=Object.create(OmpProvider.prototype);provider.runtime={ctx};
 try {
  await assert.rejects(provider.resume(ctx,{resumeSessionId:'session-cold'}),/captured preparation/);
  assert.equal(openOptions.mode,'write');
  assert.equal(captured.input,data);assert.equal(captured.opts.mode,'restore');
  assert.equal((await captured.input.readEvents()).at(-1).data.reason.kind,'interrupted');
  assert.equal(closed,1);
 } finally {closeBridgeStore();}
});
