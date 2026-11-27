import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const root=join(import.meta.dirname,'..');
test('SDK adapter declares no runtime dependency or install hooks',()=>{
 const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
 for(const field of ['dependencies','optionalDependencies','peerDependencies']) {
  for(const name of Object.keys(pkg[field]??{})) assert.doesNotMatch(name,/earendil|pi-coding-agent|^zod$/);
 }
 for(const name of ['preinstall','install','postinstall','prepare']) assert.equal(pkg.scripts?.[name],undefined);
 assert.ok(!pkg.files.some(file=>file.startsWith('runtime/')));assert.ok(pkg.files.includes('scripts/fetch-sdk-runtime.mjs'));
});
test('compiled adapter resolves SDK only through installed runtime entry',()=>{
 for(const name of readdirSync(join(root,'dist')).filter(n=>n.endsWith('.js'))) {
  const text=readFileSync(join(root,'dist',name),'utf8');
  assert.doesNotMatch(text,/(?:from\s*|import\s*\(|require\s*\()\s*['"]@earendil-works\//,name);
 }
});
