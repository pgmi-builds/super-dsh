import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ensureSdkRuntime, createSdkRuntimeDeps, sdkRuntimeLayout } from '../dist/sdk-runtime.js';
import { configurePiSdkHome, warmPiCatalog, getPiModelRuntime, readPiModelCatalog } from '../dist/models.js';

test('repair changes the shared ModelRuntime and catalog to the new committed namespace',async()=>{
 const root=mkdtempSync(join(tmpdir(),'superd-pi-model-repair-')),home=join(root,'agents','pi-sdk');
 const layout=sdkRuntimeLayout(home);let model='before';let installs=0;
 const deps={...createSdkRuntimeDeps(),log(){},run:async(_cmd,_args,{cwd})=>{
  installs++;const base=join(cwd,'node_modules/@earendil-works/pi-coding-agent');mkdirSync(join(base,'dist'),{recursive:true});
  writeFileSync(join(base,'package.json'),JSON.stringify({name:'@earendil-works/pi-coding-agent',version:'0.84.2',type:'module'}));
  writeFileSync(join(base,'dist/index.js'),`export const ModelRuntime={async create(){return {async getAvailable(){return [{id:${JSON.stringify(model)},provider:'test'}]},getModel(){}}}};export function createAgentSession(){};export class SessionManager{}`);
 }};
 configurePiSdkHome(root);const record=await ensureSdkRuntime(home,deps);await warmPiCatalog();
 const before=await getPiModelRuntime();assert.deepEqual(readPiModelCatalog().models.map(m=>m.id),['before']);
 writeFileSync(record.entryPath,'export const broken = true;');model='after';await ensureSdkRuntime(home,deps);await warmPiCatalog();
 assert.equal(installs,2);assert.notEqual(await getPiModelRuntime(),before);assert.deepEqual(readPiModelCatalog().models.map(m=>m.id),['after']);
});
