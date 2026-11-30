import Anthropic from '@anthropic-ai/sdk';

const MAX_OUTPUT_TOKENS = 32_000;
const MESSAGE_MAX = 1000;
const PAUSED_TURNS_MAX = 5;

const failed = (code, message, extra = {}) => ({
  state: 'failed',
  error: { code, message: String(message).slice(0, MESSAGE_MAX), retryable: ['model_error', 'timeout', 'model_unreachable', 'invalid_output'].includes(code), ...extra },
});

// The JSON object in a reply: the whole text, a ```json block, or the span from the first "{" to the last "}".
export function parseJsonObject(text) {
  const trimmed = String(text ?? '').trim();
  const candidates = [trimmed, ...[...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1].trim())];
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // next candidate
    }
  }
  return null;
}

function withData(query, text, usage) {
  if (!query.schema) return { state: 'succeeded', text, data: null, usage };
  const data = parseJsonObject(text);
  if (!data) return { ...failed('invalid_output', 'The model did not return a JSON object'), text, usage };
  return { state: 'succeeded', text, data, usage };
}

const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

class InputError extends Error {}

// The panel passes its own files as signed links (often http://localhost). Model providers cannot reach those,
// so the runtime downloads every linked image and sends it inline.
async function inlineImages(images, fetchImpl) {
  return Promise.all(images.map(async ({ url }, index) => {
    if (url.startsWith('data:')) return url;
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      throw new InputError(`Image ${index + 1} could not be downloaded: ${error?.message ?? error}`);
    }
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!response.ok) throw new InputError(`Image ${index + 1} could not be downloaded: HTTP ${response.status}`);
    if (!IMAGE_TYPES.includes(type)) throw new InputError(`Image ${index + 1} is ${type || 'of unknown type'}, not PNG, JPEG, WebP or GIF`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > IMAGE_MAX_BYTES) throw new InputError(`Image ${index + 1} is larger than ${IMAGE_MAX_BYTES} bytes`);
    return `data:${type};base64,${bytes.toString('base64')}`;
  }));
}

function claudeImage(url) {
  const [, mediaType, data] = /^data:(image\/[a-z]+);base64,(.+)$/.exec(url);
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
}

function anthropicFailure(error, timeoutSec) {
  if (error instanceof Anthropic.APIConnectionTimeoutError || error?.name === 'AbortError' || error instanceof Anthropic.APIUserAbortError) {
    return failed('timeout', `The model did not answer within ${timeoutSec} s`);
  }
  if (error instanceof Anthropic.APIConnectionError) return failed('model_unreachable', error.message);
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 0;
    const retryable = status === 429 || status >= 500;
    return failed(retryable ? 'model_error' : 'model_rejected', error.message, { status });
  }
  throw error;
}

export function createModels(config, { anthropic: injected, fetchImpl = fetch, env = process.env } = {}) {
  // Created on first use: the runtime may be running without Anthropic credentials.
  let client = injected;
  const anthropic = { messages: { stream: (...args) => (client ??= new Anthropic({ maxRetries: 1 })).messages.stream(...args) } };
  async function claudeQuery(model, query, images) {
    const signal = AbortSignal.timeout(query.timeout_sec * 1000);
    const messages = [{ role: 'user', content: [...images.map(claudeImage), { type: 'text', text: query.prompt }] }];
    const params = {
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      ...(query.instructions ? { system: query.instructions } : {}),
      output_config: { effort: query.effort, ...(query.schema ? { format: { type: 'json_schema', schema: query.schema } } : {}) },
      ...(query.web_search ? { tools: [{ type: 'web_search_20260209', name: 'web_search' }] } : {}),
    };
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0 };
    try {
      for (let turn = 0; ; turn++) {
        const message = await anthropic.messages.stream({ ...params, messages }, { signal }).finalMessage();
        usage.input_tokens += message.usage.input_tokens ?? 0;
        usage.output_tokens += message.usage.output_tokens ?? 0;
        usage.cache_read_tokens += message.usage.cache_read_input_tokens ?? 0;
        usage.cache_creation_tokens += message.usage.cache_creation_input_tokens ?? 0;
        // A long server-tool turn (web search) can pause; sending it back lets the server continue.
        if (message.stop_reason === 'pause_turn' && turn < PAUSED_TURNS_MAX) {
          messages.push({ role: 'assistant', content: message.content });
          continue;
        }
        if (message.stop_reason === 'refusal') return { ...failed('model_rejected', 'The model declined the request'), usage };
        const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
        return withData(query, text, usage);
      }
    } catch (error) {
      return { ...anthropicFailure(error, query.timeout_sec), usage };
    }
  }

  async function openai(pathname, init, timeoutSec) {
    let response;
    try {
      response = await fetchImpl(`${config.openaiBaseUrl}${pathname}`, {
        ...init,
        headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, ...init.headers },
        signal: AbortSignal.timeout(timeoutSec * 1000),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return { failure: failed('timeout', `The model did not answer within ${timeoutSec} s`) };
      return { failure: failed('model_unreachable', error?.message ?? error) };
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      const message = data?.error?.message ?? `OpenAI HTTP ${response.status}`;
      return { failure: { ...failed(retryable ? 'model_error' : 'model_rejected', message, { status: response.status }), usage: data?.usage ?? null } };
    }
    return { data };
  }

  async function openaiQuery(model, query, images) {
    const content = [{ type: 'input_text', text: query.prompt }, ...images.map((url) => ({ type: 'input_image', image_url: url }))];
    const body = {
      model,
      reasoning: { effort: query.effort },
      input: [...(query.instructions ? [{ role: 'system', content: query.instructions }] : []), { role: 'user', content }],
      ...(query.web_search ? { tools: [{ type: 'web_search' }] } : {}),
      ...(query.schema ? { text: { format: { type: 'json_schema', name: 'result', schema: query.schema, strict: false } } } : {}),
    };
    const { data, failure } = await openai('/responses', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, query.timeout_sec);
    if (failure) return failure;
    const text = typeof data.output_text === 'string' ? data.output_text
      : (data.output ?? []).flatMap((item) => (item.type === 'message' ? item.content ?? [] : []))
        .filter((part) => part.type === 'output_text').map((part) => part.text ?? '').join('');
    return withData(query, text, data.usage ?? null);
  }

  return {
    async query(route, query) {
      let images;
      try {
        images = await inlineImages(query.images, fetchImpl);
      } catch (error) {
        if (error instanceof InputError) return failed('invalid_input', error.message);
        throw error;
      }
      return route.provider === 'anthropic' ? claudeQuery(route.model, query, images) : openaiQuery(route.model, query, images);
    },

    // Generation without references, edit (input_fidelity high keeps the product's shape) with them.
    async image(route, image) {
      const options = { model: route.model, prompt: image.prompt, quality: image.quality, size: image.size, output_format: 'png', n: 1 };
      let init;
      let pathname = '/images/generations';
      if (!image.images.length) {
        init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(options) };
      } else {
        pathname = '/images/edits';
        const form = new FormData();
        for (const [key, value] of Object.entries(options)) form.set(key, String(value));
        form.set('input_fidelity', 'high');
        image.images.forEach((item, index) => {
          const [, mime, b64] = /^data:(image\/[a-z]+);base64,(.+)$/.exec(item.url);
          form.append('image[]', new Blob([Buffer.from(b64, 'base64')], { type: mime }), `reference-${index}.${mime.split('/')[1]}`);
        });
        init = { method: 'POST', body: form, headers: {} };
      }
      const { data, failure } = await openai(pathname, init, image.timeout_sec);
      if (failure) return failure;
      const b64 = data?.data?.[0]?.b64_json;
      if (!b64) return failed('invalid_output', 'The model did not return an image');
      return { state: 'succeeded', bytes: Buffer.from(b64, 'base64'), usage: data.usage ?? null };
    },
  };
}
