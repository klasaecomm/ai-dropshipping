import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ConfigError, availableModels, loadConfig, routeModel } from '../src/config.mjs';
import { createModels } from '../src/models.mjs';
import { startRuntime, tempDir } from './helpers.mjs';

const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});
async function runtime(options) {
  const rt = await startRuntime(options);
  cleanups.push(() => rt.close(), () => fs.rmSync(rt.dataDir, { recursive: true, force: true }));
  return rt;
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// Anthropic client double: records params and answers with a fixed text.
function fakeAnthropic(reply) {
  const calls = [];
  return {
    calls,
    messages: {
      stream(params) {
        calls.push(params);
        return { finalMessage: async () => (typeof reply === 'function' ? reply(params, calls.length) : reply) };
      },
    },
  };
}
const message = (text, extra = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 3, output_tokens: 2 }, ...extra });

test('the runtime refuses to start without its own key; missing model credentials fail the request instead', () => {
  assert.throws(() => loadConfig({ ANTHROPIC_API_KEY: 'x' }), ConfigError);
  assert.equal(loadConfig({ RUNTIME_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'y' }).port, 8090);
  const keyless = loadConfig({ RUNTIME_API_KEY: 'x', RUNTIME_GPT_FALLBACK: 'claude' });
  assert.equal(keyless.anthropic, false);
  for (const model of ['claude-opus-5-5', 'gpt-6.1-sol']) {
    assert.throws(() => routeModel(keyless, model), (error) => error.code === 'anthropic_not_configured');
  }
  assert.deepEqual(availableModels(keyless), []);
  assert.throws(() => loadConfig({ RUNTIME_API_KEY: 'x', ANTHROPIC_API_KEY: 'y', RUNTIME_GPT_FALLBACK: 'gpt-5' }), /RUNTIME_GPT_FALLBACK/);
  assert.throws(() => loadConfig({ RUNTIME_API_KEY: 'x', ANTHROPIC_API_KEY: 'y', RUNTIME_MODEL_MAP: 'broken' }), /RUNTIME_MODEL_MAP/);
});

test('a query with a schema returns parsed data and replays by key without calling the model again', async () => {
  const anthropic = fakeAnthropic(message('```json\n{"name":"Lamp","score":7}\n```'));
  const config = loadConfig({ RUNTIME_API_KEY: 'k', ANTHROPIC_API_KEY: 'a', RUNTIME_DATA_DIR: tempDir() });
  cleanups.push(() => fs.rmSync(config.dataDir, { recursive: true, force: true }));
  const rt = await runtime({ dataDir: config.dataDir, models: createModels(config, { anthropic }) });
  const body = { model: 'claude-opus-5-5', effort: 'low', prompt: 'Rate it', schema: { type: 'object', properties: { name: { type: 'string' } } }, images: [{ url: 'data:image/png;base64,AAAA' }] };
  const first = await rt.call('POST', '/v1/queries', { key: 'q-1', body });
  assert.equal(first.status, 200);
  assert.equal(first.data.state, 'succeeded');
  assert.deepEqual(first.data.data, { name: 'Lamp', score: 7 });
  assert.equal(first.data.images, 1);
  const params = anthropic.calls[0];
  assert.deepEqual(params.output_config, { effort: 'low', format: { type: 'json_schema', schema: body.schema } });
  assert.equal(params.messages[0].content[0].source.media_type, 'image/png');

  const replay = await rt.call('POST', '/v1/queries', { key: 'q-1', body });
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.data.query_id, first.data.query_id);
  assert.equal(anthropic.calls.length, 1);
  assert.equal((await rt.call('POST', '/v1/queries', { key: 'q-1', body: { ...body, prompt: 'Other' } })).status, 409);
  const byKey = await rt.call('GET', '/v1/queries?idempotency_key=q-1');
  assert.equal(byKey.data.queries[0].query_id, first.data.query_id);
});

test('query failures are known results with retryable set', async () => {
  const anthropic = fakeAnthropic((params, n) => (n === 1 ? message('not json at all') : message('ok', { stop_reason: 'refusal' })));
  const config = loadConfig({ RUNTIME_API_KEY: 'k', ANTHROPIC_API_KEY: 'a', RUNTIME_DATA_DIR: tempDir() });
  cleanups.push(() => fs.rmSync(config.dataDir, { recursive: true, force: true }));
  const rt = await runtime({ dataDir: config.dataDir, models: createModels(config, { anthropic }) });
  const base = { model: 'claude-opus-5-5', effort: 'low', prompt: 'x' };
  const invalidOutput = await rt.call('POST', '/v1/queries', { key: 'bad-json', body: { ...base, schema: { type: 'object' } } });
  assert.equal(invalidOutput.data.state, 'failed');
  assert.deepEqual([invalidOutput.data.error.code, invalidOutput.data.error.retryable], ['invalid_output', true]);
  const refused = await rt.call('POST', '/v1/queries', { key: 'refused', body: base });
  assert.deepEqual([refused.data.error.code, refused.data.error.retryable], ['model_rejected', false]);
  const gpt = await rt.call('POST', '/v1/queries', { key: 'gpt', body: { ...base, model: 'gpt-6.1-sol' } });
  assert.equal(gpt.status, 200);
  assert.deepEqual([gpt.data.state, gpt.data.error.code, gpt.data.error.retryable], ['failed', 'openai_not_configured', false]);
  assert.equal(anthropic.calls.length, 2);
});

test('linked images are downloaded and sent inline; an unreachable one is a known failure', async () => {
  const anthropic = fakeAnthropic(message('{"ok":true}'));
  const fetchImpl = async (url) => (url.endsWith('/ok.png')
    ? new Response(PNG, { headers: { 'content-type': 'image/png' } })
    : new Response('missing', { status: 404 }));
  const config = loadConfig({ RUNTIME_API_KEY: 'k', ANTHROPIC_API_KEY: 'a' });
  const models = createModels(config, { anthropic, fetchImpl });
  const query = { model: 'claude-opus-5-5', effort: 'low', prompt: 'p', instructions: null, schema: null, web_search: false, timeout_sec: 30 };
  const ok = await models.query({ provider: 'anthropic', model: 'claude-opus-5-5' }, { ...query, images: [{ url: 'http://localhost:8080/api/asset/ok.png' }] });
  assert.equal(ok.state, 'succeeded');
  assert.deepEqual(anthropic.calls[0].messages[0].content[0].source, { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') });
  const missing = await models.query({ provider: 'anthropic', model: 'claude-opus-5-5' }, { ...query, images: [{ url: 'http://localhost:8080/api/asset/gone.png' }] });
  assert.deepEqual([missing.state, missing.error.code, missing.error.retryable], ['failed', 'invalid_input', false]);
  assert.match(missing.error.message, /Image 1 .*HTTP 404/);
  assert.equal(anthropic.calls.length, 1);
});

test('GPT queries go to the OpenAI Responses API, or to Claude with the fallback', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }], usage: { input_tokens: 1 } });
  };
  const env = { OPENAI_API_KEY: 'test-openai-key' };
  const config = loadConfig({ RUNTIME_API_KEY: 'k', ANTHROPIC_API_KEY: 'a', ...env });
  const models = createModels(config, { anthropic: fakeAnthropic(message('{}')), fetchImpl, env });
  const out = await models.query({ provider: 'openai', model: 'gpt-6.1-sol' }, { model: 'gpt-6.1-sol', effort: 'medium', prompt: 'p', instructions: null, images: [], schema: { type: 'object' }, web_search: true, timeout_sec: 30 });
  assert.deepEqual(out.data, { ok: true });
  assert.equal(requests[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(requests[0].auth, 'Bearer test-openai-key');
  assert.deepEqual(requests[0].body.tools, [{ type: 'web_search' }]);
  assert.equal(requests[0].body.text.format.type, 'json_schema');

  const anthropic = fakeAnthropic(message('{"via":"claude"}'));
  const dataDir = tempDir();
  cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const fallbackConfig = loadConfig({ RUNTIME_API_KEY: 'k', ANTHROPIC_API_KEY: 'a', RUNTIME_GPT_FALLBACK: 'claude', RUNTIME_DATA_DIR: dataDir });
  const rt = await runtime({ dataDir, env: { RUNTIME_GPT_FALLBACK: 'claude' }, models: createModels(fallbackConfig, { anthropic }) });
  const res = await rt.call('POST', '/v1/queries', { key: 'fb', body: { model: 'gpt-6.1-sol', effort: 'medium', prompt: 'p', schema: { type: 'object' } } });
  assert.deepEqual(res.data.data, { via: 'claude' });
  assert.equal(anthropic.calls[0].model, 'claude-opus-5-5');
});

test('images: generation returns b64 and a file, a replay returns only the file; edits send references', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return Response.json({ data: [{ b64_json: PNG.toString('base64') }], usage: { total_tokens: 5 } });
  };
  const env = { OPENAI_API_KEY: 'test-openai-key', RUNTIME_MODEL_MAP: 'gpt-image-2.5-flare=gpt-image-2' };
  const dataDir = tempDir();
  cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const config = loadConfig({ RUNTIME_API_KEY: 'k', ANTHROPIC_API_KEY: 'a', RUNTIME_DATA_DIR: dataDir, ...env });
  const rt = await runtime({ dataDir, env, models: createModels(config, { anthropic: fakeAnthropic(message('')), fetchImpl, env }) });
  const body = { model: 'gpt-image-2.5-flare', prompt: 'A lamp on a desk', size: '1024x1280', quality: 'high' };
  const first = await rt.call('POST', '/v1/images', { key: 'img-1', body });
  assert.equal(first.data.state, 'succeeded');
  assert.equal(Buffer.from(first.data.b64, 'base64').subarray(0, 8).toString('hex'), PNG.subarray(0, 8).toString('hex'));
  assert.equal(first.data.file.url, `/v1/images/${first.data.image_id}/file`);
  assert.equal(JSON.parse(requests[0].init.body).model, 'gpt-image-2');
  assert.ok(requests[0].url.endsWith('/images/generations'));
  const replay = await rt.call('POST', '/v1/images', { key: 'img-1', body });
  assert.equal(replay.data.b64, null);
  assert.equal(requests.length, 1);
  const file = await rt.call('GET', first.data.file.url);
  assert.deepEqual(file.data, PNG);

  await rt.call('POST', '/v1/images', { key: 'img-2', body: { ...body, images: [{ url: `data:image/png;base64,${PNG.toString('base64')}` }] } });
  assert.ok(requests[1].url.endsWith('/images/edits'));
  assert.equal(requests[1].init.body.get('input_fidelity'), 'high');
  assert.equal(requests[1].init.body.getAll('image[]').length, 1);
});

test('images without OPENAI_API_KEY fail at once with a readable error', async () => {
  const rt = await runtime();
  const res = await rt.call('POST', '/v1/images', { key: 'no-openai', body: { model: 'gpt-image-2.5-flare', prompt: 'x' } });
  assert.equal(res.status, 200);
  assert.deepEqual([res.data.state, res.data.error.code, res.data.error.retryable], ['failed', 'openai_not_configured', false]);
  assert.match(res.data.error.message, /OPENAI_API_KEY/);
});

test('queries cut off by a restart are reported as interrupted', async () => {
  const dataDir = tempDir();
  cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let started;
  const pending = new Promise((resolve) => { started = resolve; });
  const first = await startRuntime({ dataDir, models: { query: () => { started(); return new Promise(() => {}); } } });
  const inFlight = first.call('POST', '/v1/queries', { key: 'slow', body: { model: 'claude-opus-5-5', effort: 'low', prompt: 'x' } }).catch(() => null);
  await pending;
  const busy = await first.call('POST', '/v1/queries', { key: 'slow', body: { model: 'claude-opus-5-5', effort: 'low', prompt: 'x' } });
  assert.equal(busy.status, 409);
  assert.equal(busy.data.error.code, 'query_in_progress');
  await first.close();
  await inFlight;
  const second = await runtime({ dataDir });
  const row = (await second.call('GET', '/v1/queries?idempotency_key=slow')).data.queries[0];
  assert.deepEqual([row.state, row.error.code, row.error.retryable], ['failed', 'interrupted', true]);
});

test('an unexpected failure ends the request as failed and retryable instead of leaving it running', async () => {
  const models = {
    query: async () => { throw new TypeError('provider answered with something unexpected'); },
    image: async () => { throw new TypeError('provider answered with something unexpected'); },
  };
  const rt = await runtime({ env: { OPENAI_API_KEY: 'test-openai-key' }, models });
  const query = await rt.call('POST', '/v1/queries', { key: 'q-crash', body: { model: 'claude-opus-5-5', effort: 'low', prompt: 'hi' } });
  assert.deepEqual([query.status, query.data.state, query.data.error.code, query.data.error.retryable], [200, 'failed', 'model_error', true]);
  const again = await rt.call('POST', '/v1/queries', { key: 'q-crash', body: { model: 'claude-opus-5-5', effort: 'low', prompt: 'hi' } });
  assert.deepEqual([again.status, again.data.state], [200, 'failed']);
  const image = await rt.call('POST', '/v1/images', { key: 'i-crash', body: { model: 'gpt-image-2.5-flare', prompt: 'a lamp' } });
  assert.deepEqual([image.status, image.data.state, image.data.error.code], [200, 'failed', 'model_error']);
});
