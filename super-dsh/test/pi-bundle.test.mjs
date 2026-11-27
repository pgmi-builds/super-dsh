import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const sdk='@earendil-works/pi-coding-agent';
test('Pi runtime is fetched by the SDK adapter, never installed with the consumer pack',()=>{
 for(const path of ['../package.json','../agent-pi/package.json','../agent-pi-sdk/package.json']){
  const pkg=read(path);
  for(const map of ['dependencies','optionalDependencies','peerDependencies'])assert.equal(pkg[map]?.[sdk],undefined,`${path} ${map}`);
  assert.ok(!pkg.bundledDependencies?.includes(sdk));
 }
 const pkg=read('../package.json');
 assert.equal(pkg.exports['./agents/pi'],'./agent-pi/dist/world-plugin.js');
 assert.equal(pkg.exports['./agents/pi-sdk'],'./agent-pi-sdk/dist/world-plugin.js');
 assert.ok(!pkg.files.some(path=>path.startsWith('agent-pi-sdk/runtime/')));
});


test('Pi SDK is disabled by default alongside the other optional SDK adapters',()=>{
 const patch=readFileSync(new URL('../cordis.patch.yml',import.meta.url),'utf8');
 for(const key of ['pi-sdk','omp-sdk','codex-sdk']){
  const row=patch.split('    - id: agent-'+key+'\n')[1]?.split('    - id: ')[0];
  assert.ok(row?.includes('disabled: true'),key+' must default to disabled');
 }
});
