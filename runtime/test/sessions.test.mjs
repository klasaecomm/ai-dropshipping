import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeEngine, sessionBody, startRuntime, tempDir } from './helpers.mjs';

const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});
async function runtime(options) {
  const rt = await startRuntime(options);
  cleanups.push(() => rt.close(), () => fs.rmSync(rt.dataDir, { recursive: true, force: true }));
  return rt;
}

test('healthz is open, /v1 needs the bearer key', async () => {
  const rt = await runtime();
  assert.equal((await rt.call('GET', '/healthz', { auth: null })).status, 200);
  const denied = await rt.call('GET', '/v1/capabilities', { auth: 'wrong' });
  assert.equal(denied.status, 401);
  assert.equal(denied.data.error.code, 'unauthorized');
});

test('same Idempotency-Key returns the same session and runs nothing twice; another body is a conflict', async () => {
  const claude = fakeEngine(({ cwd, run }) => {
    fs.writeFileSync(path.join(cwd, 'wynik', run.id, 'report.json'), '{"ok":true}');
    return { result: 'finished', usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0.01 } };
  });
  const rt = await runtime({ engines: { claude } });
  const first = await rt.call('POST', '/v1/sessions', { key: 'step-1', body: sessionBody() });
  assert.equal(first.status, 202);
  assert.equal(first.data.status, 'queued');
  const again = await rt.call('POST', '/v1/sessions', { key: 'step-1', body: sessionBody({ web_search: true }) });
  assert.equal(again.status, 202);
  assert.equal(again.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual([again.data.session_id, again.data.run_id], [first.data.session_id, first.data.run_id]);
  const other = await rt.call('POST', '/v1/sessions', { key: 'step-1', body: sessionBody({ prompt: 'Something else' }) });
  assert.equal(other.status, 409);

  const run = await rt.waitRun(first.data.run_id);
  assert.equal(run.state, 'succeeded');
  assert.equal(run.result, 'finished');
  assert.equal(run.artifacts_state, 'complete');
  assert.deepEqual(run.artifacts.map((a) => a.name), ['last-message.txt', 'report.json']);
  assert.equal(claude.calls.length, 1);

  const byKey = await rt.call('GET', '/v1/sessions?idempotency_key=step-1');
  assert.equal(byKey.data.sessions[0].session_id, first.data.session_id);
  const runsByKey = await rt.call('GET', '/v1/runs?idempotency_key=step-1');
  assert.equal(runsByKey.data.runs[0].run_id, first.data.run_id);
  assert.deepEqual((await rt.call('GET', '/v1/runs?idempotency_key=missing')).data, { runs: [] });
  const session = await rt.call('GET', `/v1/sessions/${first.data.session_id}`);
  assert.equal(session.data.status, 'succeeded');
  assert.equal(session.data.usage.cost_usd, 0.01);
  assert.equal(session.data.usage.reasoning_tokens, null);
});

test('unknown fields and bad values are rejected with 422', async () => {
  const rt = await runtime();
  const typo = await rt.call('POST', '/v1/sessions', { key: 'typo', body: sessionBody({ efort: 'high' }) });
  assert.equal(typo.status, 422);
  assert.match(typo.data.error.message, /efort/);
  assert.equal((await rt.call('POST', '/v1/sessions', { key: 'e', body: sessionBody({ effort: 'huge' }) })).status, 422);
  assert.equal((await rt.call('POST', '/v1/sessions', { body: sessionBody() })).status, 422);
});

test('a message is a new run in the same session directory and conversation', async () => {
  const claude = fakeEngine(({ cwd, run, saveState, session }, n) => {
    if (n === 1) {
      fs.writeFileSync(path.join(cwd, 'notes.txt'), 'remember me');
      saveState({ marker: 'first' });
      return { result: 'first' };
    }
    return { result: `${fs.readFileSync(path.join(cwd, 'notes.txt'), 'utf8')} / ${session.engine_state.marker}` };
  });
  const rt = await runtime({ engines: { claude } });
  const created = await rt.call('POST', '/v1/sessions', { key: 'conv', body: sessionBody({ metadata: { step: 'a' } }) });
  await rt.waitRun(created.data.run_id);
  const message = await rt.call('POST', `/v1/sessions/${created.data.session_id}/messages`, { key: 'conv-2', body: { prompt: 'And now?' } });
  assert.equal(message.status, 202);
  const replay = await rt.call('POST', `/v1/sessions/${created.data.session_id}/messages`, { key: 'conv-2', body: { prompt: 'And now?' } });
  assert.equal(replay.data.run_id, message.data.run_id);
  const run = await rt.waitRun(message.data.run_id);
  assert.equal(run.kind, 'message');
  assert.equal(run.result, 'remember me / first');
  assert.deepEqual(run.metadata, { step: 'a' });
  assert.equal(claude.calls.length, 2);
  assert.equal(claude.calls[0].cwd, claude.calls[1].cwd);
  assert.match(claude.calls[1].prompt, new RegExp(`wynik/${run.run_id}/`));
  const found = await rt.call('GET', '/v1/runs?idempotency_key=conv-2');
  assert.equal(found.data.runs[0].run_id, message.data.run_id);
});

test('events are read after a cursor', async () => {
  const claude = fakeEngine(({ onEvent }) => {
    onEvent({ type: 'text', text: 'one' });
    onEvent({ type: 'text', text: 'two' });
    return { result: 'ok' };
  });
  const rt = await runtime({ engines: { claude } });
  const created = await rt.call('POST', '/v1/sessions', { key: 'ev', body: sessionBody() });
  await rt.waitRun(created.data.run_id);
  const all = await rt.call('GET', `/v1/runs/${created.data.run_id}/events?after=-1`);
  assert.deepEqual(all.data.events.map((e) => e.data.type), ['run_started', 'text', 'text', 'run_finished']);
  const later = await rt.call('GET', `/v1/runs/${created.data.run_id}/events?after=${all.data.events[1].seq}`);
  assert.deepEqual(later.data.events.map((e) => e.data.text ?? e.data.type), ['two', 'run_finished']);
  assert.equal(later.data.next_after, all.data.events.at(-1).seq);
});

test('cancel stops a running run and its queued messages wait their turn', async () => {
  let release;
  const claude = fakeEngine(({ signal }) => new Promise((resolve, reject) => {
    release = resolve;
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const rt = await runtime({ engines: { claude } });
  const created = await rt.call('POST', '/v1/sessions', { key: 'cancel-me', body: sessionBody() });
  const queued = await rt.call('POST', `/v1/sessions/${created.data.session_id}/messages`, { key: 'next', body: { prompt: 'next' } });
  for (let i = 0; i < 100 && claude.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await rt.call('GET', `/v1/runs/${queued.data.run_id}`)).data.state, 'queued');
  const cancelled = await rt.call('POST', `/v1/runs/${created.data.run_id}/cancel`, { body: {} });
  assert.equal(cancelled.status, 202);
  assert.equal(cancelled.data.cancel_requested, true);
  const run = await rt.waitRun(created.data.run_id);
  assert.equal(run.state, 'cancelled');
  assert.equal(run.error, null);
  for (let i = 0; i < 100 && claude.calls.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(claude.calls.length, 2, 'the next message runs after the cancelled one');
  release({ result: 'second' });
  assert.equal((await rt.waitRun(queued.data.run_id)).state, 'succeeded');
});

test('rate limit schedules an automatic continuation in the same session', async () => {
  const claude = fakeEngine(() => ({ error: { code: 'rate_limit', message: '429' } }));
  const rt = await runtime({ engines: { claude } });
  const created = await rt.call('POST', '/v1/sessions', { key: 'limited', body: sessionBody({ auto_resume: { max: 2 } }) });
  const run = await rt.waitRun(created.data.run_id);
  assert.equal(run.state, 'failed');
  assert.equal(run.error.code, 'rate_limit');
  assert.ok(run.continuation_run_id);
  const next = (await rt.call('GET', `/v1/runs/${run.continuation_run_id}`)).data;
  assert.equal(next.kind, 'auto_resume');
  assert.equal(next.parent_run_id, run.run_id);
  assert.equal(next.attempt_no, 1);
  assert.equal(next.state, 'queued');
  assert.ok(Date.parse(next.not_before) > Date.now() + 30_000);
  const cancelled = await rt.call('POST', `/v1/runs/${run.run_id}/cancel`, { body: {} });
  assert.equal(cancelled.status, 202);
  assert.equal((await rt.call('GET', `/v1/runs/${next.run_id}`)).data.state, 'cancelled');
});

test('input files land in the session directory; output files are downloadable', async () => {
  const claude = fakeEngine(({ cwd, run }) => {
    const input = fs.readFileSync(path.join(cwd, 'wejscie/product.json'), 'utf8');
    fs.mkdirSync(path.join(cwd, 'wynik', run.id, 'store'), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'wynik', run.id, 'store', 'index.html'), `<p>${input}</p>`);
    return { result: 'ok' };
  });
  const rt = await runtime({ engines: { claude } });
  const upload = await rt.call('POST', '/v1/files?name=product.json', { raw: Buffer.from('{"name":"Lamp"}'), headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(upload.status, 201);
  assert.equal(upload.data.status, 'ready');
  const unsafe = await rt.call('POST', '/v1/sessions', { key: 'unsafe', body: sessionBody({ files: [{ file_id: upload.data.file_id, path: '../x' }] }) });
  assert.equal(unsafe.status, 422);
  const missing = await rt.call('POST', '/v1/sessions', { key: 'missing', body: sessionBody({ files: [{ file_id: 'nope', path: 'a.txt' }] }) });
  assert.equal(missing.status, 422);
  const big = await rt.call('POST', '/v1/files?name=big.bin', { raw: Buffer.alloc(16 * 1024 * 1024 + 1), headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(big.status, 413);

  const created = await rt.call('POST', '/v1/sessions', { key: 'files', body: sessionBody({ files: [{ file_id: upload.data.file_id, path: 'wejscie/product.json' }] }) });
  const run = await rt.waitRun(created.data.run_id);
  const artifact = run.artifacts.find((a) => a.name === 'store/index.html');
  assert.equal(artifact.url, `/v1/runs/${run.run_id}/artifacts/store/index.html`);
  const file = await rt.call('GET', artifact.url);
  assert.equal(file.status, 200);
  assert.equal(file.data.toString(), '<p>{"name":"Lamp"}</p>');
  assert.equal(file.headers.get('x-content-sha256'), artifact.sha256);
  assert.equal((await rt.call('GET', `/v1/runs/${run.run_id}/artifacts/none.txt`)).status, 404);
});

test('runs pinned to a machine, computer use and GPT models without OpenAI fail with a clear error', async () => {
  const rt = await runtime();
  const pinned = await rt.call('POST', '/v1/sessions', { key: 'pinned', body: sessionBody({ agent: 'codex', model: 'gpt-6.1-sol', browser: true, worker_id: 'worker-1' }) });
  const pinnedRun = await rt.waitRun(pinned.data.run_id);
  assert.equal(pinnedRun.state, 'failed');
  assert.equal(pinnedRun.error.code, 'machine_unavailable');
  assert.equal(pinnedRun.continuation_run_id, null);
  const desktop = await rt.call('POST', '/v1/sessions', { key: 'desktop', body: sessionBody({ computer_use: true }) });
  assert.equal((await rt.waitRun(desktop.data.run_id)).error.code, 'machine_unavailable');
  const gpt = await rt.call('POST', '/v1/sessions', { key: 'gpt', body: sessionBody({ agent: 'codex', model: 'gpt-6.1-sol' }) });
  const gptRun = await rt.waitRun(gpt.data.run_id);
  assert.equal(gptRun.state, 'failed');
  assert.equal(gptRun.error.code, 'openai_not_configured');
  assert.match(gptRun.error.message, /OPENAI_API_KEY/);
});

test('RUNTIME_GPT_FALLBACK=claude runs a GPT session on Claude', async () => {
  const rt = await runtime({ env: { RUNTIME_GPT_FALLBACK: 'claude' } });
  const created = await rt.call('POST', '/v1/sessions', { key: 'fallback', body: sessionBody({ agent: 'codex', model: 'gpt-6.1-sol' }) });
  const run = await rt.waitRun(created.data.run_id);
  assert.equal(run.state, 'succeeded');
  assert.equal(run.agent, 'claude');
  assert.equal(run.model, 'claude-opus-5-5');
  assert.equal(rt.claude.calls[0].model, 'claude-opus-5-5');
  assert.equal(rt.codex.calls.length, 0);
});

test('state survives a restart; a run cut off by the restart continues automatically', async () => {
  const dataDir = tempDir();
  cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hanging = fakeEngine(({ signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))));
  const first = await startRuntime({ dataDir, engines: { claude: fakeEngine(({ cwd, run }) => {
    fs.writeFileSync(path.join(cwd, 'wynik', run.id, 'a.txt'), 'kept');
    return { result: 'done' };
  }) } });
  const done = await first.call('POST', '/v1/sessions', { key: 'durable', body: sessionBody() });
  await first.waitRun(done.data.run_id);
  await first.close();

  const second = await startRuntime({ dataDir, engines: { claude: hanging } });
  const replay = await second.call('POST', '/v1/sessions', { key: 'durable', body: sessionBody() });
  assert.equal(replay.data.run_id, done.data.run_id);
  const file = await second.call('GET', `/v1/runs/${done.data.run_id}/artifacts/a.txt`);
  assert.equal(file.data.toString(), 'kept');
  const cut = await second.call('POST', '/v1/sessions', { key: 'cut', body: sessionBody() });
  for (let i = 0; i < 100 && hanging.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  await second.close();

  const resumed = fakeEngine(() => ({ result: 'resumed' }));
  const third = await startRuntime({ dataDir, engines: { claude: resumed } });
  cleanups.push(() => third.close());
  const lost = (await third.call('GET', `/v1/runs/${cut.data.run_id}`)).data;
  assert.equal(lost.state, 'interrupted');
  assert.equal(lost.error.code, 'worker_lost');
  const continued = await third.waitRun(lost.continuation_run_id);
  assert.equal(continued.state, 'succeeded');
  assert.equal(continued.kind, 'auto_resume');
  assert.match(resumed.calls[0].prompt, /^Continue the work/);
});

test('capabilities report local workers and the models this configuration serves', async () => {
  const rt = await runtime();
  const caps = (await rt.call('GET', '/v1/capabilities')).data;
  assert.deepEqual(caps.workers.map((w) => [w.agent, w.online, w.browser_ready]), [['claude', true, false], ['codex', false, false]]);
  assert.ok(caps.models.ids.includes('claude-opus-5-5'));
  assert.ok(!caps.models.ids.includes('gpt-6.1-sol'));
  assert.ok(!caps.models.ids.includes('gpt-image-2.5-flare'));
  const withOpenai = await runtime({ env: { OPENAI_API_KEY: 'test-openai-key' } });
  const all = (await withOpenai.call('GET', '/v1/capabilities')).data;
  assert.ok(all.models.ids.includes('gpt-image-2.5-flare'));
  assert.equal(all.workers[1].online, true);
});

test('an unreadable output file is left out and reported; a stored file that has gone is a 404', async () => {
  const claude = fakeEngine(({ cwd, run }) => {
    const out = path.join(cwd, 'wynik', run.id);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'report.json'), '{}');
    fs.writeFileSync(path.join(out, 'locked.bin'), 'x', { mode: 0o000 });
    return { result: 'ok' };
  });
  const rt = await runtime({ engines: { claude } });
  const created = await rt.call('POST', '/v1/sessions', { key: 'locked', body: sessionBody() });
  const run = await rt.waitRun(created.data.run_id);
  assert.equal(run.state, 'succeeded');
  assert.deepEqual(run.artifacts.map((a) => a.name), ['last-message.txt', 'report.json']);
  const events = (await rt.call('GET', `/v1/runs/${run.run_id}/events`)).data.events;
  assert.deepEqual(events.find((e) => e.data.type === 'artifacts_skipped').data.files, [{ name: 'locked.bin', reason: 'EACCES' }]);

  fs.rmSync(path.join(rt.runtime.store.artifactDir(run.run_id), 'report.json'));
  const gone = await rt.call('GET', `/v1/runs/${run.run_id}/artifacts/report.json`);
  assert.equal(gone.status, 404);
  assert.equal((await rt.call('GET', `/v1/runs/${run.run_id}/artifacts/%E0%A4%A`)).status, 422);
  assert.equal((await rt.call('GET', '/healthz', { auth: null })).status, 200);
});
