import { createHash, timingSafeEqual } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export const invalid = (message) => new HttpError(422, 'validation_error', message);
export const notFound = (message) => new HttpError(404, 'not_found', message);
export const conflict = (code, message) => new HttpError(409, code, message);

export function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

export function sendError(res, error) {
  if (error instanceof HttpError) {
    return sendJson(res, error.status, { error: { code: error.code, message: error.message } }, error.headers);
  }
  console.error('[runtime] unexpected error', error);
  sendJson(res, 500, { error: { code: 'internal_error', message: 'Internal error' } });
}

export async function readBody(req, maxBytes) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, 'too_large', `Request body is larger than ${maxBytes} bytes`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'too_large', `Request body is larger than ${maxBytes} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req, maxBytes) {
  const raw = await readBody(req, maxBytes);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad_request', 'Request body is not valid JSON');
  }
}

export function bearerMatches(header, expected) {
  const token = String(header ?? '').replace(/^Bearer\s+/i, '');
  const a = createHash('sha256').update(token).digest();
  const b = createHash('sha256').update(expected).digest();
  return token.length > 0 && timingSafeEqual(a, b);
}

// Key order and undefined values do not change the hash, so a replayed request with the same content matches.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const requestHash = (value) => createHash('sha256').update(canonical(value)).digest('hex');

export function idempotencyKey(req) {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(key)) {
    throw invalid('Idempotency-Key header is required (1-200 printable ASCII characters, no spaces)');
  }
  return key;
}
