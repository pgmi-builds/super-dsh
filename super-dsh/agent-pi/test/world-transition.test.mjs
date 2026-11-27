import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('preserves legacy SDK logs and mappings under pi-sdk and starts a separate CLI home', async () => {
  const { preparePiWorlds } = await import('../dist/world-transition.js');
  const root = mkdtempSync(join(tmpdir(), 'pi-transition-'));
  try {
    const old=join(root,'agents/pi');mkdirSync(join(old,'sessions'),{recursive:true});
    writeFileSync(join(old,'dsh-sessions.json'),'{"session":{"sessionFile":"/native/pi/file.jsonl"}}');
    writeFileSync(join(old,'sessions/log.jsonl'),'unchanged-transcript');
    preparePiWorlds(root);
    assert.equal(readFileSync(join(root,'agents/pi-sdk/sessions/log.jsonl'),'utf8'),'unchanged-transcript');
    assert.equal(existsSync(join(old,'dsh-sessions.json')),false);
    assert.equal(JSON.parse(readFileSync(join(old,'runtime-kind.json'),'utf8')).kind,'cli');
    preparePiWorlds(root);
    assert.equal(readFileSync(join(root,'agents/pi-sdk/sessions/log.jsonl'),'utf8'),'unchanged-transcript');
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('conflicting SDK destination is never overwritten or silently adopted by CLI', async () => {
  const { preparePiWorlds } = await import('../dist/world-transition.js');
  const root=mkdtempSync(join(tmpdir(),'pi-transition-'));
  try{
    for(const key of ['pi','pi-sdk'])mkdirSync(join(root,'agents',key),{recursive:true});
    writeFileSync(join(root,'agents/pi/dsh-sessions.json'),'{}');
    writeFileSync(join(root,'agents/pi-sdk/keep'),'existing-data');
    assert.throws(()=>preparePiWorlds(root),/already exists|conflict/);
    assert.equal(readFileSync(join(root,'agents/pi-sdk/keep'),'utf8'),'existing-data');
    assert.equal(existsSync(join(root,'agents/pi/dsh-sessions.json')),true);
  }finally{rmSync(root,{recursive:true,force:true});}
});
