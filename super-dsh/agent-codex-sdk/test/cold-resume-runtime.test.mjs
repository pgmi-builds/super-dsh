import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { CodexSdkClient } from '../dist/codex-sdk-client.js';
import { providerSdkLaunch } from '../dist/codex-sdk-launch.js';

const world = process.env.CODEX_SDK_TEST_WORLD;

test('real SDK cold resume preserves thread and sends prior assistant context', { skip: !world, timeout: 30000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-sdk-cold-'));
  const previous = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME };
  process.env.HOME = home; process.env.CODEX_HOME = home;
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    requests.push(JSON.parse(body));
    const text = requests.length === 1 ? 'COLD_REPLAY_MARKER_030' : 'LOCAL_REPLY';
    const item = { id: `msg_${requests.length}`, type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] };
    const response = { id: `resp_${requests.length}`, object: 'response', status: 'completed', model: 'cold-model', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: text },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const provider = { id: 'sdk-cold-regression', label: 'local', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, protocol: 'responses', auth: { kind: 'apiKey', value: 'fixture-only-token' }, models: [{ id: 'cold-model' }] };
  const turn = (client, text) => new Promise(async (resolve, reject) => {
    const off = client.on(event => { if (event.type === 'agent_end') { off(); resolve(); } });
    client.onFailure(reject);
    try { await client.prompt(text); } catch (error) { reject(error); }
  });
  let first, second;
  try {
    first = await CodexSdkClient.spawn([], home, world);
    first.applyRoute(providerSdkLaunch(world, home, provider), provider.id, 'cold-model');
    await turn(first, 'Say the marker.');
    const id = first.threadId;
    assert.ok(id);
    first.close(); first = undefined;
    second = await CodexSdkClient.spawn(['--resume-thread', id], home, world);
    const before = second.threadId;
    second.applyRoute(providerSdkLaunch(world, home, provider), provider.id, 'cold-model');
    await turn(second, 'What was the marker?');
    assert.equal(second.threadId, id, `reconcile must preserve resume id (before: ${before})`);
    assert.equal(before, id, 'resume id must be available before route reconciliation');
    assert.equal(requests.length, 2);
    assert.match(JSON.stringify(requests[1].input), /COLD_REPLAY_MARKER_030/, 'previous assistant reply must be passed to the provider');
  } finally {
    first?.close(); second?.close();
    await new Promise(resolve => server.close(resolve));
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
