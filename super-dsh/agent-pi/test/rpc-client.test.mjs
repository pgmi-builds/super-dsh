import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// A protocol peer exercises real pipes/process lifecycle without model I/O.
const dir = mkdtempSync(join(tmpdir(), 'pi-rpc-peer-'));
const peer = join(dir, 'peer.cjs');
writeFileSync(peer, `let input='';process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input+=chunk; let n;
 while((n=input.indexOf('\\n'))>=0) { const c=JSON.parse(input.slice(0,n));input=input.slice(n+1);
  const send=(data)=>process.stdout.write(JSON.stringify({id:c.id,type:'response',command:c.type,success:true,data})+'\\n');
  if(c.type==='fail')process.stdout.write(JSON.stringify({id:c.id,type:'response',command:c.type,success:false,error:'model unavailable'})+'\\n');
  else if(c.type==='exit')process.exit(7);
  else if(c.type==='event'){process.stdout.write(JSON.stringify({type:'message_update',text:'a\\u2028b\\u2029c'})+'\\n');send({ok:true});}
  else if(c.type==='slow')setTimeout(()=>send({value:'slow'}),30);
  else send({value:c.type});
 }
});`);
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function client() {
  const { PiRpcClient } = await import('../dist/rpc-client.js');
  return new PiRpcClient({ binary: process.execPath, args: [peer], cwd: dir });
}

test('correlates out-of-order responses and preserves Unicode separators in JSON strings', async () => {
  const rpc = await client();
  try {
    const events=[];rpc.on(event=>events.push(event));
    const slow=rpc.request('slow');
    assert.deepEqual(await rpc.request('fast'), {value:'fast'});
    assert.deepEqual(await slow,{value:'slow'});
    await rpc.request('event');
    assert.equal(events[0].text,'a\u2028b\u2029c');
  } finally { rpc.close(); }
});

test('failed commands and child exits reject requests without leaving pending work', async () => {
  const rpc=await client();
  try {
    await assert.rejects(rpc.request('fail'),/model unavailable/);
    await assert.rejects(rpc.request('exit'),/exit|closed/);
    await assert.rejects(rpc.request('later'),/exit|closed/);
  } finally {rpc.close();}
});

test('closing an unstarted transport never spawns and is idempotent', async () => {
  const rpc=await client();
  assert.equal(rpc.spawned,false);rpc.close();rpc.close();
  await assert.rejects(rpc.request('never'),/closed/);
  assert.equal(rpc.spawned,false);
});
