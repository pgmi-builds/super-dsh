import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const adapters = ['agy', 'agy-sdk', 'claude', 'codex', 'codex-sdk', 'hermes', 'omp', 'omp-sdk', 'pi', 'pi-sdk'];
const root = new URL('../../', import.meta.url);

for (const adapter of adapters) {
  test(`${adapter} imports RC1 session-store exports and declares the host peer`, async () => {
    const dir = new URL(`agent-${adapter}/`, root);
    const source = await readFile(new URL('src/index.ts', dir), 'utf8');
    assert.match(source, /import\s*\{\s*SessionPreparation\s*\}\s*from\s*["']@deepseek-ai\/dsh-session-store["']/);
    assert.doesNotMatch(source, /import\s*\{[^}]*\bSessionPreparation\b[^}]*\}\s*from\s*["']@deepseek-ai\/dsh-session["']/s);
    const manifest = JSON.parse(await readFile(new URL('package.json', dir), 'utf8'));
    assert.equal(manifest.peerDependencies['@deepseek-ai/dsh-session-store'], '>=0.2.0-0 <1.0.0-0');
    assert.equal(manifest.peerDependenciesMeta['@deepseek-ai/dsh-session-store']?.optional, true);
    if (adapter === 'codex' || adapter === 'claude') {
      const agent = await readFile(new URL('src/agent.ts', dir), 'utf8');
      assert.match(agent, /import\s*\{\s*canonicalHeader,\s*headerEquals\s*\}\s*from\s*["']@deepseek-ai\/dsh-session-store["']/);
      assert.doesNotMatch(agent, /import\s*\{[^}]*\b(?:canonicalHeader|headerEquals)\b[^}]*\}\s*from\s*["']@deepseek-ai\/dsh-session["']/s);
    }
  });
}

test('RC1 built session-store exposes the required runtime symbols', async () => {
  const store = await import('@deepseek-ai/dsh-session-store');
  for (const name of ['SessionPreparation', 'canonicalHeader', 'headerEquals']) assert.equal(typeof store[name], 'function', name);
});
