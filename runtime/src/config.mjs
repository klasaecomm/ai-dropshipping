import path from 'node:path';

const DEFAULT_FALLBACK_MODEL = 'claude-opus-5-5';

export class ConfigError extends Error {}

// "gpt-6.1-sol=claude-opus-5-5, gpt-image-2.5-flare=gpt-image-2" -> Map
export function parseModelMap(value) {
  const map = new Map();
  for (const entry of String(value ?? '').split(',')) {
    if (!entry.trim()) continue;
    const [from, to] = entry.split('=').map((part) => part?.trim());
    if (!from || !to) throw new ConfigError(`RUNTIME_MODEL_MAP: expected "from=to", got "${entry.trim()}"`);
    map.set(from, to);
  }
  return map;
}

export function loadConfig(env = process.env) {
  const apiKey = env.RUNTIME_API_KEY?.trim();
  if (!apiKey) throw new ConfigError('RUNTIME_API_KEY is required');
  const fallback = env.RUNTIME_GPT_FALLBACK?.trim() || null;
  if (fallback && fallback !== 'claude' && !fallback.startsWith('claude')) {
    throw new ConfigError('RUNTIME_GPT_FALLBACK must be "claude" or a Claude model id');
  }
  const port = Number(env.PORT || 8090);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new ConfigError(`PORT is not a valid port: ${env.PORT}`);
  const maxRuns = Number(env.RUNTIME_MAX_CONCURRENT_RUNS || 2);
  if (!Number.isInteger(maxRuns) || maxRuns < 1) throw new ConfigError('RUNTIME_MAX_CONCURRENT_RUNS must be a positive integer');
  return {
    apiKey,
    port,
    dataDir: path.resolve(env.RUNTIME_DATA_DIR || './data/runtime'),
    maxConcurrentRuns: maxRuns,
    anthropic: Boolean(env.ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_AUTH_TOKEN?.trim()),
    openai: Boolean(env.OPENAI_API_KEY?.trim()),
    openaiBaseUrl: (env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    modelMap: parseModelMap(env.RUNTIME_MODEL_MAP),
    gptFallback: fallback ? (fallback === 'claude' ? DEFAULT_FALLBACK_MODEL : fallback) : null,
  };
}

export class ModelUnavailable extends Error {
  constructor(message, code = 'model_unavailable') {
    super(message);
    this.code = code;
  }
}

const isClaude = (model) => model.startsWith('claude');

// Decides which provider serves a requested model name. Text models: claude-* go to Anthropic, everything else
// to OpenAI; without OPENAI_API_KEY a non-Claude model runs on Claude only when RUNTIME_GPT_FALLBACK is set.
// A provider without credentials fails the request, not the process, so the runtime starts with no keys at all.
export function routeModel(config, requested, { kind = 'text' } = {}) {
  const model = config.modelMap.get(requested) ?? requested;
  if (kind === 'image') {
    if (isClaude(model)) throw new ModelUnavailable(`Model ${requested} cannot generate images`, 'model_rejected');
    if (!config.openai) {
      throw new ModelUnavailable(`Image model ${requested} needs OpenAI, but OPENAI_API_KEY is not set`, 'openai_not_configured');
    }
    return { provider: 'openai', model, requested };
  }
  const onClaude = (route) => {
    if (config.anthropic) return route;
    throw new ModelUnavailable(`Model ${requested} needs Anthropic, but ANTHROPIC_API_KEY is not set`, 'anthropic_not_configured');
  };
  if (isClaude(model)) return onClaude({ provider: 'anthropic', model, requested });
  if (config.openai) return { provider: 'openai', model, requested };
  if (config.gptFallback) return onClaude({ provider: 'anthropic', model: config.gptFallback, requested, fallback: true });
  throw new ModelUnavailable(
    `Model ${requested} needs OpenAI, but OPENAI_API_KEY is not set (set it, map the model with RUNTIME_MODEL_MAP, or set RUNTIME_GPT_FALLBACK=claude)`,
    'openai_not_configured',
  );
}

// Model names the panel asks for. GET /v1/capabilities lists the ones this configuration can serve.
export const PANEL_MODELS = [
  { id: 'claude-opus-5-5', kind: 'text' },
  { id: 'claude-sonnet-5-5', kind: 'text' },
  { id: 'gpt-6.1-sol', kind: 'text' },
  { id: 'gpt-6.1-terra', kind: 'text' },
  { id: 'gpt-image-2.5-flare', kind: 'image' },
  { id: 'gpt-image-2.5-sunburst', kind: 'image' },
];

export function availableModels(config, models = PANEL_MODELS) {
  return models.filter(({ id, kind }) => {
    try {
      routeModel(config, id, { kind });
      return true;
    } catch {
      return false;
    }
  }).map(({ id }) => id);
}
