import { randomUUID } from 'node:crypto';
import { HttpError, conflict, notFound, requestHash } from './http.mjs';
import { validateMessage, validateSession } from './validation.mjs';

export const ACTIVE_STATES = ['queued', 'running'];
const now = () => new Date().toISOString();

export function runSummary(run) {
  return {
    run_id: run.id,
    kind: run.kind,
    state: run.state,
    attempt_no: run.attempt_no,
    parent_run_id: run.parent_run_id,
    continuation_run_id: run.continuation_run_id,
    not_before: run.state === 'queued' ? run.not_before : null,
    worker_id: run.state === 'queued' ? null : 'local',
    agent: run.agent,
    model: run.model,
    error: run.error,
    cancel_requested: run.cancel_requested,
    created_at: run.created_at,
    started_at: run.started_at,
    finished_at: run.finished_at,
  };
}

export function runView(run) {
  return {
    ...runSummary(run),
    session_id: run.session_id,
    prompt: run.prompt,
    files: run.files,
    metadata: run.metadata,
    result: run.result,
    usage: run.usage,
    artifacts_state: run.artifacts_state,
    artifacts_failed: null,
    artifacts: run.artifacts.map((artifact) => ({
      ...artifact,
      url: `/v1/runs/${run.id}/artifacts/${artifact.name.split('/').map(encodeURIComponent).join('/')}`,
    })),
  };
}

// Sums one usage field over runs; a field nobody reported stays null instead of 0.
function sumUsage(runs) {
  const fields = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens', 'reasoning_tokens', 'cost_usd'];
  return Object.fromEntries(fields.map((field) => {
    const values = runs.map((run) => run.usage?.[field]).filter((v) => typeof v === 'number');
    return [field, values.length ? values.reduce((a, b) => a + b, 0) : null];
  }));
}

export function sessionRuns(store, sessionId) {
  return store.runs.filter((run) => run.session_id === sessionId).sort((a, b) => a.seq - b.seq);
}

export function sessionView(store, session) {
  const runs = sessionRuns(store, session.id);
  const latest = runs.at(-1) ?? null;
  return {
    session_id: session.id,
    idempotency_key: session.idempotency_key,
    agent: session.agent,
    model: session.model,
    effort: session.effort,
    fast: session.fast,
    instructions: session.instructions,
    mcp: { presets: session.mcp.presets, servers: session.mcp.servers.map(({ name, url }) => ({ name, url })) },
    browser: session.browser,
    computer_use: session.computer_use,
    web_search: session.web_search,
    timeout_sec: session.timeout_sec,
    auto_resume: session.auto_resume,
    retain_days: session.retain_days,
    metadata: session.metadata,
    worker_id: session.worker_id,
    created_at: session.created_at,
    closed_at: null,
    status: latest?.state ?? null,
    current_run: latest ? runSummary(latest) : null,
    runs: runs.slice(-50).reverse().map(runSummary),
    usage: sumUsage(runs),
  };
}

export function newRun(store, session, fields) {
  const seq = store.runs.filter(() => true).reduce((max, run) => Math.max(max, run.seq), 0) + 1;
  return store.runs.put({
    id: randomUUID(),
    seq,
    session_id: session.id,
    kind: 'initial',
    parent_run_id: null,
    continuation_run_id: null,
    attempt_no: 0,
    state: 'queued',
    not_before: null,
    idempotency_key: null,
    request_hash: null,
    prompt: '',
    files: [],
    metadata: session.metadata,
    result: null,
    error: null,
    usage: null,
    cancel_requested: false,
    artifacts_state: null,
    artifacts: [],
    agent: session.agent,
    model: session.model,
    created_at: now(),
    started_at: null,
    finished_at: null,
    ...fields,
  });
}

const accepted = (run) => ({ session_id: run.session_id, run_id: run.id, status: run.state });
const replayed = { 'Idempotent-Replayed': 'true' };

export function createSession(store, key, body) {
  const request = validateSession(body, (id) => store.files.get(id)?.status === 'ready');
  const hash = requestHash(request);
  const existing = store.sessions.find((s) => s.idempotency_key === key);
  if (existing) {
    if (existing.request_hash !== hash) throw conflict('conflict', 'Idempotency-Key was already used with a different request body');
    const initial = sessionRuns(store, existing.id).find((run) => run.kind === 'initial');
    return { status: 202, data: accepted(initial), headers: replayed };
  }
  const { prompt, files, ...settings } = request;
  const session = store.sessions.put({ id: randomUUID(), idempotency_key: key, request_hash: hash, created_at: now(), engine_state: {}, ...settings });
  const run = newRun(store, session, { prompt, files });
  return { status: 202, data: accepted(run) };
}

export function addMessage(store, sessionId, key, body) {
  const session = store.sessions.get(sessionId);
  if (!session) throw notFound('Session not found');
  const request = validateMessage(body, (id) => store.files.get(id)?.status === 'ready');
  const hash = requestHash(request);
  const existing = sessionRuns(store, sessionId).find((run) => run.idempotency_key === key);
  if (existing) {
    if (existing.request_hash !== hash) throw conflict('conflict', 'Idempotency-Key was already used with a different request body');
    return { status: 202, data: accepted(existing), headers: replayed };
  }
  const run = newRun(store, session, {
    kind: 'message', idempotency_key: key, request_hash: hash, prompt: request.prompt, files: request.files,
    metadata: request.metadata ?? session.metadata,
  });
  return { status: 202, data: accepted(run) };
}

export function getSession(store, id) {
  const session = store.sessions.get(id);
  if (!session) throw notFound('Session not found');
  return sessionView(store, session);
}

export function listSessions(store, key) {
  const sessions = store.sessions.filter((s) => key === null || s.idempotency_key === key)
    .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
  return {
    sessions: sessions.map((s) => {
      const { runs: _runs, usage: _usage, ...rest } = sessionView(store, s);
      return rest;
    }),
  };
}

export function getRun(store, id) {
  const run = store.runs.get(id);
  if (!run) throw notFound('Run not found');
  return run;
}

// Lookup after a lost POST response: the initial run of a session created with the key, or a message run with it.
export function runsByKey(store, key) {
  if (!key) throw new HttpError(422, 'validation_error', 'idempotency_key is required');
  const sessionIds = new Set(store.sessions.filter((s) => s.idempotency_key === key).map((s) => s.id));
  const runs = store.runs.filter((run) => run.idempotency_key === key || (run.kind === 'initial' && sessionIds.has(run.session_id)))
    .sort((a, b) => a.seq - b.seq).slice(0, 2);
  return { runs: runs.map(runView) };
}

export function runChain(store, run) {
  const chain = [run];
  for (let next = run.continuation_run_id; next; next = store.runs.get(next)?.continuation_run_id) chain.push(store.runs.get(next));
  return chain;
}
