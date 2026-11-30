import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createClaudeAgent } from '../src/agents/claude.mjs';
import { createCodexAgent } from '../src/agents/codex.mjs';
import { tempDir } from './helpers.mjs';

const dirs = [];
after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
function workspace() {
  const dir = tempDir();
  dirs.push(dir);
  return dir;
}

const session = (extra = {}) => ({
  id: '3f0c2a52-4b7e-4a39-9a43-2c9d1a0e7b11', effort: 'high', fast: false, instructions: 'Answer in Polish.', web_search: false,
  mcp: { presets: [], servers: [{ name: 'app', url: 'http://localhost:8080/mcp', headers: { Authorization: 'Bearer cap-token' } }] },
  engine_state: {}, ...extra,
});
const ENV = { PATH: process.env.PATH, HOME: '/home/agent', ANTHROPIC_API_KEY: 'test-anthropic-key', RUNTIME_API_KEY: 'secret', OPENAI_API_KEY: 'test-openai-key' };

test('Claude agent: options, conversation resume and result mapping', async () => {
  const cwd = workspace();
  const seen = [];
  const queryFn = ({ prompt, options }) => {
    seen.push({ prompt, options });
    return (async function* stream() {
      yield { type: 'system', subtype: 'init', model: options.model, mcp_servers: [] };
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'Working' }, { type: 'tool_use', name: 'Write', input: { file_path: 'x' } }] } };
      yield { type: 'result', subtype: 'success', is_error: false, result: 'All done', total_cost_usd: 0.02, usage: { input_tokens: 4, output_tokens: 6, cache_read_input_tokens: 1, cache_creation_input_tokens: 0 } };
    })();
  };
  const agent = createClaudeAgent({ queryFn, env: ENV });
  const events = [];
  const out = await agent.run({ session: session(), model: 'claude-opus-5-5', prompt: 'Task', cwd, tmpDir: cwd, signal: new AbortController().signal, onEvent: (e) => events.push(e) });
  assert.equal(out.result, 'All done');
  assert.equal(out.usage.cost_usd, 0.02);
  assert.deepEqual(events.map((e) => e.type), ['session_started', 'text', 'tool_use']);
  const { options } = seen[0];
  assert.equal(options.sessionId, session().id);
  assert.equal(options.resume, undefined);
  assert.equal(options.permissionMode, 'bypassPermissions');
  assert.deepEqual(options.settingSources, []);
  assert.deepEqual(options.disallowedTools, ['WebSearch', 'WebFetch']);
  assert.deepEqual(options.mcpServers.app, { type: 'http', url: 'http://localhost:8080/mcp', headers: { Authorization: 'Bearer cap-token' } });
  assert.equal(options.systemPrompt.append, 'Answer in Polish.');
  assert.equal(options.env.ANTHROPIC_API_KEY, 'test-anthropic-key');
  assert.equal(options.env.RUNTIME_API_KEY, undefined);
  assert.equal(options.env.OPENAI_API_KEY, undefined);
  assert.equal(options.env.CLAUDE_CONFIG_DIR, path.join(cwd, '.agent', 'claude'));

  // Claude Code stores the conversation under the config dir; the next run resumes it.
  const project = path.join(cwd, '.agent', 'claude', 'projects', 'workspace');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, `${session().id}.jsonl`), '{}\n');
  await agent.run({ session: session(), model: 'claude-opus-5-5', prompt: 'Next', cwd, tmpDir: cwd, signal: new AbortController().signal, onEvent: () => {} });
  assert.equal(seen[1].options.resume, session().id);
  assert.equal(seen[1].options.sessionId, undefined);
});

test('Claude agent: API errors map to resumable codes', async () => {
  const queryFn = () => (async function* stream() {
    yield { type: 'assistant', error: 'rate_limit', message: { content: [] } };
    yield { type: 'result', subtype: 'success', is_error: true, api_error_status: 429, result: 'Rate limited', usage: {} };
  })();
  const out = await createClaudeAgent({ queryFn, env: ENV }).run({ session: session(), model: 'claude-opus-5-5', prompt: 'x', cwd: workspace(), tmpDir: '/tmp', signal: new AbortController().signal, onEvent: () => {} });
  assert.deepEqual(out.error, { code: 'rate_limit', message: 'Rate limited' });
});

// A stand-in for the codex binary: records how it was called and prints JSONL events like `codex exec --json`.
function fakeCodex(dir) {
  const script = path.join(dir, 'codex');
  fs.writeFileSync(script, `#!/usr/bin/env node
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(path.join(dir, 'calls.jsonl'))}, JSON.stringify({ args: process.argv.slice(2), input, env: process.env }) + '\\n');
  const out = (e) => process.stdout.write(JSON.stringify(e) + '\\n');
  out({ type: 'thread.started', thread_id: 'thread-123' });
  out({ type: 'turn.started' });
  out({ type: 'item.completed', item: { id: '1', type: 'command_execution', command: 'ls', aggregated_output: '', exit_code: 0, status: 'completed' } });
  out({ type: 'item.completed', item: { id: '2', type: 'agent_message', text: 'Codex done' } });
  out({ type: 'turn.completed', usage: { input_tokens: 9, cached_input_tokens: 2, cache_write_input_tokens: 0, output_tokens: 3, reasoning_output_tokens: 1 } });
});
`, { mode: 0o755 });
  return script;
}

test('Codex agent: thread is saved and resumed, MCP headers travel by environment', async () => {
  const dir = workspace();
  const agent = createCodexAgent({ env: ENV, codexPathOverride: fakeCodex(dir) });
  let state = {};
  const run = (s) => agent.run({ session: s, model: 'gpt-6.1-sol', prompt: 'Review the store', cwd: dir, tmpDir: dir, signal: new AbortController().signal, onEvent: () => {}, saveState: (p) => { state = { ...state, ...p }; } });
  const out = await run(session());
  assert.equal(out.result, 'Codex done');
  assert.equal(out.usage.reasoning_tokens, 1);
  assert.deepEqual(state, { codex_thread: 'thread-123' });
  await run(session({ engine_state: state }));
  const calls = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(calls[0].input, 'Review the store');
  const args = calls[0].args.join(' ');
  assert.match(args, /--model gpt-6\.1-sol/);
  assert.match(args, /mcp_servers\.app\.env_http_headers\.Authorization="RUNTIME_MCP_0_0"/);
  assert.doesNotMatch(args, /cap-token/);
  assert.equal(calls[0].env.RUNTIME_MCP_0_0, 'Bearer cap-token');
  assert.equal(calls[0].env.CODEX_API_KEY, 'test-openai-key');
  assert.equal(calls[0].env.RUNTIME_API_KEY, undefined);
  assert.equal(calls[0].env.CODEX_HOME, path.join(dir, '.agent', 'codex'));
  assert.deepEqual(calls[1].args.slice(-2), ['resume', 'thread-123']);
});
