import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ModelUnavailable, routeModel } from './config.mjs';
import { getRun, newRun, runChain, runView } from './sessions.mjs';

const now = () => new Date().toISOString();
const LAST_MESSAGE = 'last-message.txt';
const CONTINUE_PROMPT = 'Continue the work from where you stopped. Do not start over.';

// Which auto_resume flag allows continuing after an error, and how long to wait before each attempt (seconds).
const RESUME_RULES = {
  rate_limit: { flag: 'rate_limit', delays: [60, 300, 900, 1800] },
  model_overloaded: { flag: 'rate_limit', delays: [30, 60, 120, 300, 600, 900] },
  timeout: { flag: 'timeout', delays: [0] },
  worker_lost: { flag: 'worker_lost', delays: [0] },
};

export function environmentNote(session, run) {
  const lines = [
    'Runtime notes:',
    '- Your working directory is the session directory. It is kept between runs of this session; input files of the task are saved in it under the paths named in the task.',
    '- The client receives your final message as the result of this run. Put the complete answer the task asks for in that message, in the required format, even when you also save it to a file.',
    `- Files saved in wynik/${run.id}/ (relative to the working directory) are delivered to the client as attachments of this run. Files saved anywhere else are not delivered.`,
    '- Keep scratch work in $TMPDIR; it is deleted when the run ends.',
  ];
  if (session.browser) {
    lines.push('- This runtime has no shared, logged-in browser and no desktop. If the task needs one (logging in to a service, clicking through a site as a person), say so in your final message instead of guessing.');
  }
  return lines.join('\n');
}

function listFiles(dir, prefix = '') {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full, `${prefix}${entry.name}/`);
    return entry.isFile() ? [{ name: `${prefix}${entry.name}`, full }] : [];
  });
}

// Size and SHA-256 of a file, read in chunks so a large output does not have to fit in one buffer.
function fileDigest(file) {
  const hash = createHash('sha256');
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = fs.openSync(file, 'r');
  let bytes = 0;
  try {
    for (let read; (read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0; bytes += read) hash.update(chunk.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return { bytes, sha256: hash.digest('hex') };
}

export class Runner {
  constructor({ config, store, engines }) {
    this.config = config;
    this.store = store;
    this.engines = engines;
    this.active = new Map();
    this.inflight = new Map();
  }

  start(intervalMs = 1000) {
    this.recover();
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.tick();
  }

  // Stops scheduling and aborts running agents without finishing their runs; the next start marks them worker_lost.
  async stop() {
    clearInterval(this.timer);
    for (const controller of this.active.values()) controller.abort('shutdown');
    await Promise.allSettled(this.inflight.values());
  }

  recover() {
    fs.rmSync(path.join(this.store.dataDir, 'tmp'), { recursive: true, force: true });
    for (const run of this.store.runs.filter((r) => r.state === 'running')) {
      try {
        this.finish(run.id, { error: { code: 'worker_lost', message: 'The runtime stopped while this run was in progress' } }, 'worker_lost');
      } catch (error) {
        console.error(`[runtime] run ${run.id} could not be recovered: ${error?.stack ?? error}`);
      }
    }
  }

  runnable() {
    const time = Date.now();
    const queued = this.store.runs.filter((run) => run.state === 'queued').sort((a, b) => a.seq - b.seq);
    const busy = new Set(this.store.runs.filter((run) => run.state === 'running').map((run) => run.session_id));
    const picked = [];
    for (const run of queued) {
      if (busy.has(run.session_id)) continue;
      busy.add(run.session_id);
      if (!run.not_before || Date.parse(run.not_before) <= time) picked.push(run);
    }
    return picked;
  }

  tick() {
    for (const run of this.runnable()) {
      if (this.active.size >= this.config.maxConcurrentRuns) return;
      const done = this.execute(run)
        .catch((error) => console.error(`[runtime] run ${run.id} could not be finished: ${error?.stack ?? error}`))
        .finally(() => this.inflight.delete(run.id));
      this.inflight.set(run.id, done);
    }
  }

  // Resolves when the run (and nothing else) has reached a terminal state. Used by tests.
  async settle(runId) {
    await this.inflight.get(runId);
  }

  async execute(queuedRun) {
    const controller = new AbortController();
    this.active.set(queuedRun.id, controller);
    const run = this.store.runs.update(queuedRun.id, { state: 'running', started_at: now() });
    const session = this.store.sessions.get(run.session_id);
    this.store.appendEvent(run.id, { type: 'run_started' });
    let outcome;
    let timer;
    try {
      timer = setTimeout(() => controller.abort('timeout'), session.timeout_sec * 1000);
      outcome = await this.perform(session, run, controller.signal);
    } catch (error) {
      outcome = { error: { code: 'agent_error', message: String(error?.message ?? error).slice(0, 1000) } };
    } finally {
      clearTimeout(timer);
      this.active.delete(run.id);
    }
    if (controller.signal.reason === 'shutdown') return;
    this.finish(run.id, outcome, controller.signal.aborted ? controller.signal.reason : null);
  }

  async perform(session, run, signal) {
    if (session.worker_id) {
      return { error: { code: 'machine_unavailable', message: `This runtime has no worker "${session.worker_id}"; runs pinned to a machine with a logged-in browser or desktop are not available locally` } };
    }
    if (session.computer_use) {
      return { error: { code: 'machine_unavailable', message: 'Computer use (a desktop) is not available in this runtime' } };
    }
    if (session.mcp.presets.length) {
      this.store.appendEvent(run.id, { type: 'notice', message: `MCP presets are not available in this runtime and were ignored: ${session.mcp.presets.join(', ')}` });
    }
    let route;
    try {
      route = routeModel(this.config, session.model);
    } catch (error) {
      if (error instanceof ModelUnavailable) return { error: { code: error.code, message: error.message } };
      throw error;
    }
    const engine = this.engines[route.provider === 'anthropic' ? 'claude' : 'codex'];
    const cwd = this.store.workspace(session.id);
    for (const file of run.files) {
      const target = path.join(cwd, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(this.store.blob('files', file.file_id), target);
    }
    fs.mkdirSync(path.join(cwd, 'wynik', run.id), { recursive: true });
    const tmpDir = path.join(this.store.dataDir, 'tmp', run.id);
    fs.mkdirSync(tmpDir, { recursive: true });
    this.store.runs.update(run.id, { agent: route.provider === 'anthropic' ? 'claude' : 'codex', model: route.model });
    try {
      return await engine.run({
        session,
        run,
        model: route.model,
        prompt: `${run.prompt}\n\n---\n${environmentNote(session, run)}\n`,
        cwd,
        tmpDir,
        signal,
        onEvent: (data) => this.store.appendEvent(run.id, data),
        saveState: (patch) => {
          const current = this.store.sessions.get(session.id);
          this.store.sessions.update(session.id, { engine_state: { ...current.engine_state, ...patch } });
        },
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // The output directory is written by the agent, so a file in it may be unreadable or huge. Such a file is left
  // out and reported; it must never stop the run from reaching a terminal state.
  collectArtifacts(run, result) {
    const target = this.store.artifactDir(run.id);
    const files = listFiles(path.join(this.store.workspace(run.session_id), 'wynik', run.id));
    const artifacts = [];
    const skipped = [];
    for (const file of files) {
      const dest = path.join(target, file.name);
      try {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(file.full, dest);
        artifacts.push({ name: file.name, ...fileDigest(dest) });
      } catch (error) {
        fs.rmSync(dest, { force: true });
        skipped.push({ name: file.name, reason: error.code ?? String(error.message).slice(0, 200) });
      }
    }
    if (result && !files.some((file) => file.name === LAST_MESSAGE)) {
      const dest = path.join(target, LAST_MESSAGE);
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(dest, result);
      artifacts.push({ name: LAST_MESSAGE, ...fileDigest(dest) });
    }
    artifacts.sort((a, b) => a.name.localeCompare(b.name));
    return { artifacts, skipped };
  }

  finish(runId, outcome, abortReason) {
    const run = this.store.runs.get(runId);
    const result = outcome.result || null;
    let state = 'succeeded';
    let error = outcome.error ?? null;
    if (abortReason === 'cancelled') {
      state = 'cancelled';
      error = null;
    } else if (abortReason === 'timeout') {
      state = 'interrupted';
      const { timeout_sec } = this.store.sessions.get(run.session_id);
      error = { code: 'timeout', message: `The run did not finish within ${timeout_sec} s` };
    } else if (abortReason === 'worker_lost') {
      state = 'interrupted';
    } else if (error) {
      state = 'failed';
    }
    let collected;
    try {
      collected = this.collectArtifacts(run, result);
    } catch (failure) {
      collected = { artifacts: [], skipped: [{ name: '*', reason: failure.code ?? String(failure.message).slice(0, 200) }] };
    }
    const { artifacts, skipped } = collected;
    if (skipped.length) this.store.appendEvent(runId, { type: 'artifacts_skipped', files: skipped });
    const continuation = state === 'cancelled' || run.cancel_requested ? null : this.continuation(run, error);
    this.store.runs.update(runId, {
      state, error, result, usage: outcome.usage ?? null, artifacts, artifacts_state: 'complete', finished_at: now(),
      continuation_run_id: continuation?.id ?? null,
    });
    this.store.appendEvent(runId, { type: 'run_finished', state, error });
  }

  continuation(run, error) {
    const rule = error && RESUME_RULES[error.code];
    const session = this.store.sessions.get(run.session_id);
    if (!rule || !session.auto_resume[rule.flag] || run.attempt_no >= session.auto_resume.max) return null;
    const delay = rule.delays[Math.min(run.attempt_no, rule.delays.length - 1)];
    return newRun(this.store, session, {
      kind: 'auto_resume',
      parent_run_id: run.id,
      attempt_no: run.attempt_no + 1,
      prompt: CONTINUE_PROMPT,
      metadata: run.metadata,
      not_before: new Date(Date.now() + delay * 1000).toISOString(),
    });
  }

  // Cancels the run and its whole chain of automatic continuations.
  cancel(runId) {
    for (const member of runChain(this.store, getRun(this.store, runId))) {
      if (member.state === 'queued') {
        this.store.runs.update(member.id, { state: 'cancelled', cancel_requested: true, artifacts_state: 'complete', finished_at: now() });
      } else if (member.state === 'running') {
        this.store.runs.update(member.id, { cancel_requested: true });
        this.active.get(member.id)?.abort('cancelled');
      }
    }
    return runView(this.store.runs.get(runId));
  }
}
