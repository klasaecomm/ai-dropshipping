import fs from 'node:fs';
import path from 'node:path';
import { Codex } from '@openai/codex-sdk';

const EVENT_TEXT_MAX = 4000;
const clip = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  return text.length > EVENT_TEXT_MAX ? `${text.slice(0, EVENT_TEXT_MAX)}…` : text;
};

function errorCode(message) {
  if (/rate.?limit|429|quota/i.test(message)) return 'rate_limit';
  if (/overload|503|529|capacity/i.test(message)) return 'model_overloaded';
  if (/401|403|unauthori[sz]ed|invalid api key|authentication/i.test(message)) return 'auth';
  return 'agent_error';
}

// MCP headers (usually bearer tokens) reach Codex through environment variables, not its command line.
export function codexConfig(session) {
  const env = {};
  const servers = {};
  session.mcp.servers.forEach((server, index) => {
    const headers = {};
    Object.entries(server.headers).forEach(([name, value], headerIndex) => {
      const variable = `RUNTIME_MCP_${index}_${headerIndex}`;
      env[variable] = value;
      headers[name] = variable;
    });
    servers[server.name] = { url: server.url, tool_timeout_sec: 900, ...(Object.keys(headers).length ? { env_http_headers: headers } : {}) };
  });
  const config = { mcp_servers: servers, ...(session.instructions ? { developer_instructions: session.instructions } : {}) };
  return { config, env };
}

export function createCodexAgent({ env = process.env, codexPathOverride } = {}) {
  return {
    async run({ session, model, prompt, cwd, tmpDir, signal, onEvent, saveState }) {
      const codexHome = path.join(cwd, '.agent', 'codex');
      fs.mkdirSync(codexHome, { recursive: true });
      const { config, env: headerEnv } = codexConfig(session);
      const pick = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'SHELL'];
      const codex = new Codex({
        apiKey: env.OPENAI_API_KEY,
        ...(env.OPENAI_BASE_URL ? { baseUrl: env.OPENAI_BASE_URL } : {}),
        ...(codexPathOverride ? { codexPathOverride } : {}),
        config,
        env: { ...Object.fromEntries(pick.filter((k) => env[k]).map((k) => [k, env[k]])), ...headerEnv, CODEX_HOME: codexHome, TMPDIR: tmpDir },
      });
      const options = {
        model,
        workingDirectory: cwd,
        skipGitRepoCheck: true,
        sandboxMode: 'danger-full-access',
        approvalPolicy: 'never',
        networkAccessEnabled: true,
        modelReasoningEffort: session.effort,
        webSearchMode: session.web_search === false ? 'disabled' : 'live',
      };
      const threadId = session.engine_state.codex_thread;
      const thread = threadId ? codex.resumeThread(threadId, options) : codex.startThread(options);
      const { events } = await thread.runStreamed(prompt, { signal });
      let result = null;
      let usage = null;
      let failure = null;
      for await (const event of events) {
        if (event.type === 'thread.started') {
          saveState({ codex_thread: event.thread_id });
          onEvent({ type: 'session_started', thread_id: event.thread_id });
        } else if (event.type === 'item.completed') {
          const item = event.item;
          if (item.type === 'agent_message') {
            result = item.text;
            onEvent({ type: 'text', text: clip(item.text) });
          } else if (item.type === 'command_execution') {
            onEvent({ type: 'tool_use', name: 'shell', input: clip(item.command), exit_code: item.exit_code ?? null });
          } else if (item.type === 'mcp_tool_call') {
            onEvent({ type: 'tool_use', name: `${item.server}.${item.tool}`, input: clip(item.arguments), is_error: item.status === 'failed' });
          } else if (item.type === 'error') {
            onEvent({ type: 'error', message: clip(item.message) });
          }
        } else if (event.type === 'turn.completed') {
          usage = {
            input_tokens: event.usage.input_tokens,
            output_tokens: event.usage.output_tokens,
            cache_read_tokens: event.usage.cached_input_tokens,
            cache_creation_tokens: event.usage.cache_write_input_tokens ?? null,
            reasoning_tokens: event.usage.reasoning_output_tokens,
            cost_usd: null,
          };
        } else if (event.type === 'turn.failed') {
          failure = event.error.message;
        } else if (event.type === 'error') {
          failure = event.message;
        }
      }
      if (failure) return { result: null, usage, error: { code: errorCode(failure), message: clip(failure) } };
      return { result, usage };
    },
  };
}
