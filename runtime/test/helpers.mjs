import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { createRuntime } from '../src/server.mjs';

export const API_KEY = 'test-runtime-key';

export function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-runtime-test-'));
}

// Agent engine double: `handler` gets the same arguments as a real engine and returns its outcome.
export function fakeEngine(handler = () => ({ result: 'done' })) {
  const calls = [];
  return {
    calls,
    async run(args) {
      calls.push(args);
      return handler(args, calls.length);
    },
  };
}

export async function startRuntime({ dataDir = tempDir(), env = {}, engines = {}, models } = {}) {
  const config = loadConfig({ RUNTIME_API_KEY: API_KEY, ANTHROPIC_API_KEY: 'test-anthropic-key', RUNTIME_DATA_DIR: dataDir, ...env });
  const claude = engines.claude ?? fakeEngine();
  const codex = engines.codex ?? fakeEngine();
  const runtime = createRuntime({
    config,
    engines: { claude, codex },
    models: models ?? { query: async () => ({ state: 'succeeded', text: 'ok', data: null, usage: null }), image: async () => ({ state: 'failed', error: { code: 'model_error', message: 'no', retryable: true } }) },
    tickMs: 20,
  });
  const port = await runtime.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  async function call(method, pathname, { body, key, headers = {}, auth = API_KEY, raw } = {}) {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
        ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const type = response.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data, headers: response.headers };
  }
  // Polls a run until it leaves queued/running.
  async function waitRun(runId, timeoutMs = 5000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const { data } = await call('GET', `/v1/runs/${runId}`);
      if (!['queued', 'running'].includes(data.state)) return data;
      if (Date.now() > until) throw new Error(`run ${runId} still ${data.state}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  return { runtime, claude, codex, call, waitRun, dataDir, close: () => runtime.close() };
}

export const sessionBody = (extra = {}) => ({ agent: 'claude', model: 'claude-opus-5-5', effort: 'medium', prompt: 'Write a file', ...extra });
