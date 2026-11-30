import fs from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

const EVENT_TEXT_MAX = 4000;
const clip = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > EVENT_TEXT_MAX ? `${text.slice(0, EVENT_TEXT_MAX)}…` : text;
};

// The agent sees only what it needs: the Anthropic credentials, basic shell variables and its own config dir.
// The runtime API key and the OpenAI key are not passed on.
export function agentEnv(base, extra) {
  const pick = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'SHELL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'];
  return { ...Object.fromEntries(pick.filter((k) => base[k]).map((k) => [k, base[k]])), ...extra };
}

function transcriptExists(configDir, sessionId) {
  const projects = path.join(configDir, 'projects');
  try {
    return fs.readdirSync(projects).some((dir) => fs.existsSync(path.join(projects, dir, `${sessionId}.jsonl`)));
  } catch {
    return false;
  }
}

const ERROR_CODES = {
  rate_limit: 'rate_limit',
  overloaded: 'model_overloaded',
  authentication_failed: 'auth',
  billing_error: 'auth',
  model_not_found: 'model_rejected',
  invalid_request: 'model_rejected',
};

function errorFromResult(message, lastError) {
  if (lastError && ERROR_CODES[lastError]) return ERROR_CODES[lastError];
  const status = message.api_error_status;
  if (status === 429) return 'rate_limit';
  if (status === 529) return 'model_overloaded';
  if (status === 401 || status === 403) return 'auth';
  return 'agent_error';
}

function usageFrom(result) {
  const u = result?.usage ?? {};
  return {
    input_tokens: u.input_tokens ?? null,
    output_tokens: u.output_tokens ?? null,
    cache_read_tokens: u.cache_read_input_tokens ?? null,
    cache_creation_tokens: u.cache_creation_input_tokens ?? null,
    reasoning_tokens: null,
    cost_usd: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null,
  };
}

export function claudeOptions({ session, model, cwd, tmpDir, signal, env = process.env }) {
  const configDir = path.join(cwd, '.agent', 'claude');
  fs.mkdirSync(configDir, { recursive: true });
  const abortController = new AbortController();
  signal.addEventListener('abort', () => abortController.abort(signal.reason), { once: true });
  // One Claude Code conversation per session: the first run creates it under the session id, later runs resume it.
  const conversation = transcriptExists(configDir, session.id) ? { resume: session.id } : { sessionId: session.id };
  return {
    cwd,
    model,
    effort: session.effort,
    abortController,
    ...conversation,
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    settingSources: [],
    strictMcpConfig: true,
    mcpServersDelivery: 'initialize',
    mcpServers: Object.fromEntries(session.mcp.servers.map((s) => [s.name, { type: 'http', url: s.url, headers: s.headers }])),
    systemPrompt: { type: 'preset', preset: 'claude_code', ...(session.instructions ? { append: session.instructions } : {}) },
    ...(session.web_search === false ? { disallowedTools: ['WebSearch', 'WebFetch'] } : {}),
    ...(session.fast ? { settings: { fastMode: true } } : {}),
    env: agentEnv(env, {
      CLAUDE_CONFIG_DIR: configDir,
      TMPDIR: tmpDir,
      CLAUDE_AGENT_SDK_CLIENT_APP: 'agent-runtime/1.0',
      DISABLE_AUTOUPDATER: '1',
    }),
  };
}

export function createClaudeAgent({ queryFn = query, env = process.env } = {}) {
  return {
    async run({ session, model, prompt, cwd, tmpDir, signal, onEvent }) {
      const options = claudeOptions({ session, model, cwd, tmpDir, signal, env });
      let result = null;
      let lastError = null;
      for await (const message of queryFn({ prompt, options })) {
        if (message.type === 'system' && message.subtype === 'init') {
          onEvent({ type: 'session_started', model: message.model, mcp_servers: message.mcp_servers });
        } else if (message.type === 'system' && message.subtype === 'api_retry') {
          onEvent({ type: 'api_retry', attempt: message.attempt, error: message.error, status: message.error_status });
        } else if (message.type === 'assistant') {
          if (message.error) lastError = message.error;
          for (const block of message.message?.content ?? []) {
            if (block.type === 'text' && block.text) onEvent({ type: 'text', text: clip(block.text) });
            if (block.type === 'tool_use') onEvent({ type: 'tool_use', name: block.name, input: clip(block.input) });
          }
        } else if (message.type === 'user' && Array.isArray(message.message?.content)) {
          for (const block of message.message.content) {
            if (block.type === 'tool_result') onEvent({ type: 'tool_result', is_error: Boolean(block.is_error), content: clip(block.content) });
          }
        } else if (message.type === 'result') {
          result = message;
        }
      }
      if (!result) return { error: { code: 'agent_error', message: 'The agent stopped without a result' } };
      const usage = usageFrom(result);
      if (result.subtype === 'success' && !result.is_error) return { result: result.result, usage };
      const detail = result.subtype === 'success' ? result.result : (result.errors ?? []).join('; ') || result.subtype;
      return { result: null, usage, error: { code: errorFromResult(result, lastError), message: clip(detail || 'The agent failed') } };
    },
  };
}
