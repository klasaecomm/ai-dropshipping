import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ModelUnavailable, availableModels, routeModel } from './config.mjs';
import {
  HttpError, bearerMatches, conflict, idempotencyKey, invalid, notFound, readBody, readJson, requestHash, sendError, sendJson,
} from './http.mjs';
import { addMessage, createSession, getRun, getSession, listSessions, runView, runsByKey } from './sessions.mjs';
import { validateImage, validateQuery } from './validation.mjs';

const JSON_MAX = 48 * 1024 * 1024;
const FILE_MAX = 16 * 1024 * 1024;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const now = () => new Date().toISOString();
const replayedHeader = { 'Idempotent-Replayed': 'true' };
const durationMs = (row) => (row.finished_at ? Date.parse(row.finished_at) - Date.parse(row.created_at) : null);

function queryView(row) {
  return {
    query_id: row.id, idempotency_key: row.idempotency_key, model: row.model, effort: row.effort, state: row.state,
    text: row.text, data: row.data, error: row.error, usage: row.usage, images: row.image_count, metadata: row.metadata,
    created_at: row.created_at, finished_at: row.finished_at, duration_ms: durationMs(row),
  };
}

function imageView(row, b64 = null) {
  return {
    image_id: row.id, idempotency_key: row.idempotency_key, model: row.model, state: row.state,
    file: row.file ? { url: `/v1/images/${row.id}/file`, ...row.file } : null, b64,
    error: row.error, usage: row.usage, size: row.size, quality: row.quality, references: row.references, metadata: row.metadata,
    created_at: row.created_at, finished_at: row.finished_at, duration_ms: durationMs(row),
  };
}

// A stored request must always end in a terminal state: one left as "running" would answer every retry of the
// same key with "in progress". An unexpected failure is recorded as retryable.
function failedOutcome(error) {
  if (error instanceof ModelUnavailable) return { state: 'failed', error: { code: error.code, message: error.message, retryable: false } };
  console.error(`[runtime] model request failed: ${error?.stack ?? error}`);
  return { state: 'failed', error: { code: 'model_error', message: String(error?.message ?? error).slice(0, 1000), retryable: true } };
}

function decodeName(name) {
  try {
    return name.split('/').map(decodeURIComponent).join('/');
  } catch {
    throw invalid('Artifact name is not valid percent-encoding');
  }
}

// Queries and images share the idempotency rules: same key and body replays the stored result,
// a different body is a conflict, and one still running is reported as in progress.
function claim(collection, key, hash, inProgressCode) {
  const existing = collection.find((row) => row.idempotency_key === key);
  if (!existing) return null;
  if (existing.request_hash !== hash) throw conflict('conflict', 'Idempotency-Key was already used with a different request body');
  if (existing.state === 'running') throw conflict(inProgressCode, 'This request is still running; read it later by its idempotency key');
  return existing;
}

export function createApi({ config, store, runner, models }) {
  async function postQuery(req) {
    const key = idempotencyKey(req);
    const query = validateQuery(await readJson(req, JSON_MAX));
    const hash = requestHash(query);
    const existing = claim(store.queries, key, hash, 'query_in_progress');
    if (existing) return [200, queryView(existing), replayedHeader];
    const row = store.queries.put({
      id: randomUUID(), idempotency_key: key, request_hash: hash, model: query.model, effort: query.effort, state: 'running',
      text: null, data: null, error: null, usage: null, image_count: query.images.length, metadata: query.metadata,
      timeout_sec: query.timeout_sec, created_at: now(), finished_at: null,
    });
    let outcome;
    try {
      outcome = await models.query(routeModel(config, query.model), query);
    } catch (error) {
      outcome = failedOutcome(error);
    }
    const done = store.queries.update(row.id, {
      state: outcome.state, text: outcome.text ?? null, data: outcome.data ?? null, error: outcome.error ?? null,
      usage: outcome.usage ?? null, finished_at: now(),
    });
    return [200, queryView(done)];
  }

  async function postImage(req) {
    const key = idempotencyKey(req);
    const image = validateImage(await readJson(req, JSON_MAX));
    const hash = requestHash(image);
    const existing = claim(store.images, key, hash, 'image_in_progress');
    if (existing) return [200, imageView(existing), replayedHeader];
    const row = store.images.put({
      id: randomUUID(), idempotency_key: key, request_hash: hash, model: image.model, state: 'running', file: null, error: null,
      usage: null, size: image.size, quality: image.quality, references: image.images.length, metadata: image.metadata,
      timeout_sec: image.timeout_sec, created_at: now(), finished_at: null,
    });
    let outcome;
    let file = null;
    try {
      outcome = await models.image(routeModel(config, image.model, { kind: 'image' }), image);
      if (outcome.state === 'succeeded' && !outcome.bytes.subarray(0, 8).equals(PNG)) {
        outcome = { state: 'failed', error: { code: 'invalid_output', message: 'The model did not return a PNG image', retryable: true } };
      }
      if (outcome.state === 'succeeded') {
        fs.writeFileSync(store.blob('images', `${row.id}.png`), outcome.bytes, { mode: 0o600 });
        file = { mime_type: 'image/png', bytes: outcome.bytes.length, sha256: createHash('sha256').update(outcome.bytes).digest('hex') };
      }
    } catch (error) {
      outcome = failedOutcome(error);
      file = null;
    }
    const done = store.images.update(row.id, { state: outcome.state, file, error: outcome.error ?? null, usage: outcome.usage ?? null, finished_at: now() });
    return [200, imageView(done, file ? outcome.bytes.toString('base64') : null)];
  }

  async function postFile(req, url) {
    const name = url.searchParams.get('name');
    if (!name || name.length > 255 || /[/\\\x00-\x1f]/.test(name)) throw invalid('name query parameter is required (a file name without slashes)');
    const bytes = await readBody(req, FILE_MAX);
    if (!bytes.length) throw invalid('The file is empty');
    const id = randomUUID();
    fs.writeFileSync(store.blob('files', id), bytes, { mode: 0o600 });
    const row = store.files.put({ id, name, status: 'ready', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), created_at: now() });
    return [201, fileView(row)];
  }

  const fileView = (row) => ({ file_id: row.id, name: row.name, status: row.status, bytes: row.bytes, sha256: row.sha256, created_at: row.created_at });

  function capabilities() {
    const gpt = config.openai || Boolean(config.gptFallback);
    const worker = (id, agent, online) => ({ id, agent, online, browser_ready: false, browser_free: 0, claim_block: null });
    return {
      workers: [worker('local-claude', 'claude', true), worker('local-codex', 'codex', gpt)],
      models: { ids: availableModels(config) },
      mcp_presets: [],
      limits: { file_max_bytes: FILE_MAX, prompt_max_bytes: 1024 * 1024, max_concurrent_runs: config.maxConcurrentRuns },
    };
  }

  // The file is opened before the headers go out, so one that has been removed from the data directory is a 404
  // and not a response cut off after a 200.
  function sendFile(res, file, headers, missing) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
    } catch (error) {
      if (error.code === 'ENOENT') throw notFound(missing);
      throw error;
    }
    res.writeHead(200, headers);
    fs.createReadStream(null, { fd }).on('error', () => res.destroy()).pipe(res);
  }

  function sendArtifact(res, run, name) {
    const artifact = run.artifacts.find((a) => a.name === name);
    if (!artifact) throw notFound('Artifact not found');
    sendFile(res, path.join(store.artifactDir(run.id), name), {
      'content-type': 'application/octet-stream', 'content-length': artifact.bytes, 'x-content-sha256': artifact.sha256,
    }, 'Artifact file is no longer stored');
  }

  function sendImageFile(res, id) {
    const row = store.images.get(id);
    if (!row?.file) throw notFound('Image not found');
    sendFile(res, store.blob('images', `${row.id}.png`), { 'content-type': 'image/png', 'content-length': row.file.bytes }, 'Image file is no longer stored');
  }

  const routes = [
    ['POST', /^\/v1\/sessions$/, async (req) => {
      const key = idempotencyKey(req);
      const out = createSession(store, key, await readJson(req, JSON_MAX));
      runner.tick();
      return [out.status, out.data, out.headers];
    }],
    ['GET', /^\/v1\/sessions$/, (req, url) => [200, listSessions(store, url.searchParams.get('idempotency_key'))]],
    ['GET', /^\/v1\/sessions\/([^/]+)$/, (req, url, [id]) => [200, getSession(store, id)]],
    ['POST', /^\/v1\/sessions\/([^/]+)\/messages$/, async (req, url, [id]) => {
      const key = idempotencyKey(req);
      const out = addMessage(store, id, key, await readJson(req, JSON_MAX));
      runner.tick();
      return [out.status, out.data, out.headers];
    }],
    ['GET', /^\/v1\/runs$/, (req, url) => [200, runsByKey(store, url.searchParams.get('idempotency_key'))]],
    ['GET', /^\/v1\/runs\/([^/]+)$/, (req, url, [id]) => [200, runView(getRun(store, id))]],
    ['GET', /^\/v1\/runs\/([^/]+)\/events$/, (req, url, [id]) => {
      const run = getRun(store, id);
      const after = Number(url.searchParams.get('after') ?? -1);
      if (!Number.isSafeInteger(after) || after < -1) throw invalid('after must be an integer >= -1');
      const events = store.readEvents(run.id, after);
      return [200, { run_id: run.id, state: run.state, events, next_after: events.at(-1)?.seq ?? after }];
    }],
    ['POST', /^\/v1\/runs\/([^/]+)\/cancel$/, (req, url, [id]) => [202, runner.cancel(id)]],
    ['GET', /^\/v1\/runs\/([^/]+)\/artifacts\/(.+)$/, (req, url, [id, name], res) => {
      sendArtifact(res, getRun(store, id), decodeName(name));
    }],
    ['POST', /^\/v1\/files$/, postFile],
    ['GET', /^\/v1\/files\/([^/]+)$/, (req, url, [id]) => {
      const row = store.files.get(id);
      if (!row) throw notFound('File not found');
      return [200, fileView(row)];
    }],
    ['POST', /^\/v1\/queries$/, postQuery],
    ['GET', /^\/v1\/queries$/, (req, url) => {
      const key = url.searchParams.get('idempotency_key');
      if (!key) throw invalid('idempotency_key is required');
      return [200, { queries: store.queries.filter((q) => q.idempotency_key === key).map(queryView) }];
    }],
    ['GET', /^\/v1\/queries\/([^/]+)$/, (req, url, [id]) => {
      const row = store.queries.get(id);
      if (!row) throw notFound('Query not found');
      return [200, queryView(row)];
    }],
    ['POST', /^\/v1\/images$/, postImage],
    ['GET', /^\/v1\/images$/, (req, url) => {
      const key = url.searchParams.get('idempotency_key');
      if (!key) throw invalid('idempotency_key is required');
      return [200, { images: store.images.filter((i) => i.idempotency_key === key).map((row) => imageView(row)) }];
    }],
    ['GET', /^\/v1\/images\/([^/]+)$/, (req, url, [id]) => {
      const row = store.images.get(id);
      if (!row) throw notFound('Image not found');
      return [200, imageView(row)];
    }],
    ['GET', /^\/v1\/images\/([^/]+)\/file$/, (req, url, [id], res) => sendImageFile(res, id)],
    ['GET', /^\/v1\/capabilities$/, () => [200, capabilities()]],
  ];

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://runtime');
    try {
      if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true });
      if (!url.pathname.startsWith('/v1/')) throw notFound('Unknown route');
      if (!bearerMatches(req.headers.authorization, config.apiKey)) throw new HttpError(401, 'unauthorized', 'Missing or invalid credentials');
      for (const [method, pattern, handler] of routes) {
        const match = pattern.exec(url.pathname);
        if (!match || method !== req.method) continue;
        const out = await handler(req, url, match.slice(1), res);
        if (out) sendJson(res, out[0], out[1], out[2]);
        return;
      }
      throw notFound('Unknown route');
    } catch (error) {
      if (res.headersSent) return res.destroy(error);
      sendError(res, error);
    }
  };
}

// Queries and images still marked running were cut off by a restart; their answer will never arrive.
export function recoverRequests(store) {
  const error = { code: 'interrupted', message: 'The runtime restarted before the model answered', retryable: true };
  for (const collection of [store.queries, store.images]) {
    for (const row of collection.filter((r) => r.state === 'running')) collection.update(row.id, { state: 'failed', error, finished_at: now() });
  }
}
