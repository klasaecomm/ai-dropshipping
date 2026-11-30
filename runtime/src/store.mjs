import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// State lives in plain JSON files (one per record) so it survives restarts without a database.
// Every record is also kept in memory; writes go to a temp file first and are renamed into place.
function writeAtomic(file, data) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

class Collection {
  constructor(dir) {
    this.dir = dir;
    this.items = new Map();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const item = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      this.items.set(item.id, item);
    }
  }

  get(id) {
    return this.items.get(id) ?? null;
  }

  put(item) {
    this.items.set(item.id, item);
    writeAtomic(path.join(this.dir, `${item.id}.json`), JSON.stringify(item));
    return item;
  }

  update(id, changes) {
    return this.put({ ...this.get(id), ...changes });
  }

  find(predicate) {
    for (const item of this.items.values()) if (predicate(item)) return item;
    return null;
  }

  filter(predicate) {
    return [...this.items.values()].filter(predicate);
  }
}

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    const state = path.join(dataDir, 'state');
    this.sessions = new Collection(path.join(state, 'sessions'));
    this.runs = new Collection(path.join(state, 'runs'));
    this.queries = new Collection(path.join(state, 'queries'));
    this.images = new Collection(path.join(state, 'images'));
    this.files = new Collection(path.join(state, 'files'));
    for (const dir of ['events', 'blobs', 'artifacts', 'workspaces']) {
      fs.mkdirSync(path.join(dataDir, dir), { recursive: true, mode: 0o700 });
    }
    this.eventSeq = new Map();
  }

  workspace(sessionId) {
    return path.join(this.dataDir, 'workspaces', sessionId);
  }

  artifactDir(runId) {
    return path.join(this.dataDir, 'artifacts', runId);
  }

  blob(kind, id) {
    const dir = path.join(this.dataDir, 'blobs', kind);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return path.join(dir, id);
  }

  eventsFile(runId) {
    return path.join(this.dataDir, 'events', `${runId}.jsonl`);
  }

  readEvents(runId, after = -1, limit = 500) {
    let lines;
    try {
      lines = fs.readFileSync(this.eventsFile(runId), 'utf8').split('\n');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const events = [];
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.seq > after) events.push(event);
      if (events.length >= limit) break;
    }
    return events;
  }

  appendEvent(runId, data) {
    let seq = this.eventSeq.get(runId);
    if (seq === undefined) seq = this.readEvents(runId, -1, Infinity).at(-1)?.seq ?? -1;
    seq += 1;
    this.eventSeq.set(runId, seq);
    const event = { seq, data, created_at: new Date().toISOString() };
    fs.appendFileSync(this.eventsFile(runId), `${JSON.stringify(event)}\n`, { mode: 0o600 });
    return event;
  }
}
