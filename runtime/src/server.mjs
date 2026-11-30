import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { ConfigError, loadConfig } from './config.mjs';
import { Store } from './store.mjs';
import { Runner } from './runner.mjs';
import { createApi, recoverRequests } from './api.mjs';
import { createModels } from './models.mjs';
import { createClaudeAgent } from './agents/claude.mjs';
import { createCodexAgent } from './agents/codex.mjs';

export function createRuntime({ config, engines, models, tickMs = 1000 }) {
  const store = new Store(config.dataDir);
  recoverRequests(store);
  const runner = new Runner({ config, store, engines: engines ?? { claude: createClaudeAgent(), codex: createCodexAgent() } });
  const handle = createApi({ config, store, runner, models: models ?? createModels(config) });
  const server = http.createServer(handle);
  return {
    store,
    runner,
    server,
    async listen(port = config.port, host) {
      runner.start(tickMs);
      await new Promise((resolve) => server.listen(port, host, resolve));
      return server.address().port;
    },
    async close() {
      await runner.stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`[runtime] ${error.message}`);
    process.exit(1);
  }
  const runtime = createRuntime({ config });
  const port = await runtime.listen();
  console.log(`[runtime] listening on :${port}, data in ${config.dataDir}, Anthropic ${config.anthropic ? 'on' : 'off'}, OpenAI ${config.openai ? 'on' : 'off'}${config.gptFallback ? `, GPT requests run on ${config.gptFallback}` : ''}`);
  const shutdown = async () => {
    console.log('[runtime] shutting down');
    await runtime.close();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
