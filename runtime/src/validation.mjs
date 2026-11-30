import { invalid } from './http.mjs';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PROMPT_MAX = 1024 * 1024;
const INSTRUCTIONS_MAX = 256 * 1024;
const METADATA_MAX = 64 * 1024;
const SESSION_FIELDS = ['agent', 'model', 'effort', 'fast', 'prompt', 'instructions', 'files', 'mcp', 'browser', 'worker_id',
  'computer_use', 'web_search', 'timeout_sec', 'auto_resume', 'retain_days', 'metadata'];
const MESSAGE_FIELDS = ['prompt', 'files', 'metadata'];
const QUERY_FIELDS = ['model', 'effort', 'prompt', 'instructions', 'images', 'schema', 'web_search', 'timeout_sec', 'metadata'];
const IMAGE_FIELDS = ['model', 'prompt', 'images', 'size', 'quality', 'timeout_sec', 'metadata'];
export const AUTO_RESUME_DEFAULT = { rate_limit: true, timeout: false, worker_lost: true, max: 6 };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function onlyKnown(body, fields, what) {
  if (!isObject(body)) throw invalid(`${what}: body must be a JSON object`);
  const unknown = Object.keys(body).filter((key) => !fields.includes(key));
  if (unknown.length) throw invalid(`${what}: unknown field(s): ${unknown.join(', ')}`);
}

function text(value, name, max, required = true) {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || (required && !value.trim())) throw invalid(`${name} is required and must be a non-empty string`);
  if (Buffer.byteLength(value) > max) throw invalid(`${name} must be at most ${max} bytes`);
  return value;
}

function bool(value, name, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw invalid(`${name} must be a boolean`);
  return value;
}

function int(value, name, min, max, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw invalid(`${name} must be an integer between ${min} and ${max}`);
  return value;
}

function metadata(value) {
  if (value === undefined) return {};
  if (!isObject(value)) throw invalid('metadata must be an object');
  if (Buffer.byteLength(JSON.stringify(value)) > METADATA_MAX) throw invalid(`metadata must be at most ${METADATA_MAX} bytes`);
  return value;
}

function effort(value) {
  if (!EFFORTS.includes(value)) throw invalid(`effort must be one of ${EFFORTS.join(', ')}`);
  return value;
}

// Relative path inside the session directory, safe on Linux and Windows; .agent/ is reserved for engine state.
export function safeRelativePath(value, name = 'path') {
  if (typeof value !== 'string' || !value || value.length > 512) throw invalid(`${name} must be a non-empty relative path`);
  const segments = value.split('/');
  const bad = value.startsWith('/') || /[\\<>:"|?*\x00-\x1f]/.test(value)
    || segments.some((s) => !s || s === '.' || s === '..' || /[. ]$/.test(s));
  if (bad) throw invalid(`${name} "${value}" is not a safe relative path`);
  if (segments[0].toLowerCase() === '.agent') throw invalid(`${name}: .agent/ is reserved`);
  return value;
}

function files(value, fileExists) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) throw invalid('files must be an array of at most 100 items');
  const seen = new Set();
  return value.map((item, index) => {
    if (!isObject(item) || typeof item.file_id !== 'string') throw invalid(`files[${index}].file_id is required`);
    if (!fileExists(item.file_id)) throw invalid(`files[${index}].file_id ${item.file_id} is not a ready file`);
    const path = safeRelativePath(item.path, `files[${index}].path`);
    if (seen.has(path.toLowerCase())) throw invalid(`files[${index}].path is used twice`);
    seen.add(path.toLowerCase());
    return { file_id: item.file_id, path };
  });
}

function mcp(value) {
  if (value === undefined) return { presets: [], servers: [] };
  if (!isObject(value)) throw invalid('mcp must be an object');
  const extra = Object.keys(value).filter((k) => !['presets', 'servers'].includes(k));
  if (extra.length) throw invalid(`mcp: unknown field(s): ${extra.join(', ')}`);
  const presets = value.presets ?? [];
  if (!Array.isArray(presets) || presets.some((p) => typeof p !== 'string')) throw invalid('mcp.presets must be an array of names');
  const servers = value.servers ?? [];
  if (!Array.isArray(servers)) throw invalid('mcp.servers must be an array');
  const names = new Set();
  const parsed = servers.map((server, index) => {
    if (!isObject(server) || !/^[A-Za-z0-9_-]{1,64}$/.test(server.name ?? '')) throw invalid(`mcp.servers[${index}].name must match [A-Za-z0-9_-]{1,64}`);
    if (names.has(server.name)) throw invalid(`mcp.servers[${index}].name is used twice`);
    names.add(server.name);
    let url;
    try {
      url = new URL(server.url);
    } catch {
      throw invalid(`mcp.servers[${index}].url must be an http(s) URL`);
    }
    if (!['http:', 'https:'].includes(url.protocol)) throw invalid(`mcp.servers[${index}].url must be an http(s) URL`);
    const headers = server.headers ?? {};
    if (!isObject(headers) || Object.values(headers).some((h) => typeof h !== 'string')) throw invalid(`mcp.servers[${index}].headers must map names to strings`);
    return { name: server.name, url: url.toString(), headers };
  });
  return { presets, servers: parsed };
}

function autoResume(value) {
  if (value === undefined) return { ...AUTO_RESUME_DEFAULT };
  if (!isObject(value)) throw invalid('auto_resume must be an object');
  const extra = Object.keys(value).filter((k) => !Object.hasOwn(AUTO_RESUME_DEFAULT, k));
  if (extra.length) throw invalid(`auto_resume: unknown field(s): ${extra.join(', ')}`);
  return {
    rate_limit: bool(value.rate_limit, 'auto_resume.rate_limit', AUTO_RESUME_DEFAULT.rate_limit),
    timeout: bool(value.timeout, 'auto_resume.timeout', AUTO_RESUME_DEFAULT.timeout),
    worker_lost: bool(value.worker_lost, 'auto_resume.worker_lost', AUTO_RESUME_DEFAULT.worker_lost),
    max: int(value.max, 'auto_resume.max', 0, 20, AUTO_RESUME_DEFAULT.max),
  };
}

export function validateSession(body, fileExists) {
  onlyKnown(body, SESSION_FIELDS, 'session');
  if (!['claude', 'codex'].includes(body.agent)) throw invalid('agent must be "claude" or "codex"');
  if (typeof body.model !== 'string' || !body.model) throw invalid('model is required');
  if (body.worker_id !== undefined && (typeof body.worker_id !== 'string' || !body.worker_id)) throw invalid('worker_id must be a non-empty string');
  return {
    agent: body.agent,
    model: body.model,
    effort: effort(body.effort),
    fast: bool(body.fast, 'fast', false),
    prompt: text(body.prompt, 'prompt', PROMPT_MAX),
    instructions: text(body.instructions, 'instructions', INSTRUCTIONS_MAX, false) ?? null,
    files: files(body.files, fileExists),
    mcp: mcp(body.mcp),
    browser: bool(body.browser, 'browser', false),
    worker_id: body.worker_id ?? null,
    computer_use: bool(body.computer_use, 'computer_use', false),
    web_search: bool(body.web_search, 'web_search', true),
    timeout_sec: int(body.timeout_sec, 'timeout_sec', 60, 172800, 7200),
    auto_resume: autoResume(body.auto_resume),
    retain_days: int(body.retain_days, 'retain_days', 1, 90, 7),
    metadata: metadata(body.metadata),
  };
}

export function validateMessage(body, fileExists) {
  onlyKnown(body, MESSAGE_FIELDS, 'message');
  return {
    prompt: text(body.prompt, 'prompt', PROMPT_MAX),
    files: files(body.files, fileExists),
    metadata: body.metadata === undefined ? undefined : metadata(body.metadata),
  };
}

function images(value, max, pattern) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw invalid(`images must be an array of at most ${max} items`);
  return value.map((item, index) => {
    if (!isObject(item) || typeof item.url !== 'string' || !pattern.test(item.url)) {
      throw invalid(`images[${index}].url must be a data:image/(png|jpeg|webp|gif);base64 URL or an http(s) URL`);
    }
    return { url: item.url };
  });
}

export function validateQuery(body) {
  onlyKnown(body, QUERY_FIELDS, 'query');
  if (typeof body.model !== 'string' || !body.model) throw invalid('model is required');
  if (body.schema !== undefined && (!isObject(body.schema) || Buffer.byteLength(JSON.stringify(body.schema)) > 64 * 1024)) {
    throw invalid('schema must be a JSON Schema object of at most 64 KiB');
  }
  return {
    model: body.model,
    effort: effort(body.effort),
    prompt: text(body.prompt, 'prompt', PROMPT_MAX),
    instructions: text(body.instructions, 'instructions', INSTRUCTIONS_MAX, false) ?? null,
    images: images(body.images, 16, /^(data:image\/(png|jpeg|webp|gif);base64,|https?:\/\/)/),
    schema: body.schema ?? null,
    web_search: bool(body.web_search, 'web_search', false),
    timeout_sec: int(body.timeout_sec, 'timeout_sec', 10, 900, 300),
    metadata: metadata(body.metadata),
  };
}

export function validateImage(body) {
  onlyKnown(body, IMAGE_FIELDS, 'image');
  if (typeof body.model !== 'string' || !body.model) throw invalid('model is required');
  const size = body.size ?? 'auto';
  if (size !== 'auto' && !/^\d{2,5}x\d{2,5}$/.test(size)) throw invalid('size must be "auto" or WIDTHxHEIGHT');
  const quality = body.quality ?? 'high';
  if (!['low', 'medium', 'high', 'auto'].includes(quality)) throw invalid('quality must be low, medium, high or auto');
  return {
    model: body.model,
    prompt: text(body.prompt, 'prompt', PROMPT_MAX),
    images: images(body.images, 16, /^data:image\/(png|jpeg|webp);base64,/),
    size,
    quality,
    timeout_sec: int(body.timeout_sec, 'timeout_sec', 10, 900, 300),
    metadata: metadata(body.metadata),
  };
}
