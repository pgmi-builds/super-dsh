import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
const dir=mkdtempSync(join(tmpdir(),'pi-session-peer-')),peer=join(dir,'pi');
writeFileSync(peer,`#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(join(dir,'argv.json'))},JSON.stringify(process.argv.slice(2)));
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{input+=chunk;let n;while((n=input.indexOf('\\n'))>=0){let c=JSON.parse(input.slice(0,n));input=input.slice(n+1);const data=c.type==='get_state'?{sessionId:'native',sessionFile:'/native/resume.jsonl',isStreaming:false}:c.type==='prompt'?{disposition:'handled'}:{};process.stdout.write(JSON.stringify({id:c.id,type:'response',command:c.type,success:true,data})+'\\n');}});`,{mode:0o755});
test.after(()=>rmSync(dir,{recursive:true,force:true}));
const {PiRpcSession}=await import('../dist/rpc-session.js');
const old=process.env.PI_BINARY;process.env.PI_BINARY=peer;
test.after(()=>{if(old===undefined)delete process.env.PI_BINARY;else process.env.PI_BINARY=old;});
test('resume applies the persisted read-only toolset to the actual CLI argv',async()=>{
 const session=await PiRpcSession.create({cwd:dir,mode:{kind:'resume',sessionFile:'/native/resume.jsonl',tools:['read','grep','find','ls']}});
 try{const args=JSON.parse(readFileSync(join(dir,'argv.json'),'utf8'));assert.ok(args.includes('--session'));assert.equal(args[args.indexOf('--tools')+1],'read,grep,find,ls');}finally{session.dispose();}
});
test('a prompt consumed by an extension completes without waiting for agent_settled',async()=>{
 const session=await PiRpcSession.create({cwd:dir,mode:{kind:'create'}});const events=[];session.subscribe(event=>events.push(event));
 try{await session.prompt('/extension-command');assert.deepEqual(events,[{type:'agent_end'}]);assert.equal(session.isStreaming,false);}finally{session.dispose();}
});
test('the toolset thunk is resolved at spawn after a draft changes permission',async()=>{
 let tools=['read'];const config={cwd:dir,mode:{kind:'create',tools:undefined},resolveTools:()=>tools};tools=['read','grep'];
 const session=await PiRpcSession.create(config);try{const args=JSON.parse(readFileSync(join(dir,'argv.json'),'utf8'));assert.equal(args[args.indexOf('--tools')+1],'read,grep');}finally{session.dispose();}
});
