// Zakres bajtów (Range) dla plików z pamięci. Safari (także każdy iPhone) odtwarza <video> wyłącznie z odpowiedzi 206 na
// Range — pierwsze zapytanie to bytes=0-1; pełna odpowiedź 200 bez długości zostawia w sklepie puste karty filmów.
export function byteRange(range: string | null, size: number) {
  if (!range) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) throw Error("range");
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end = match[1]
    ? match[2]
      ? Math.min(Number(match[2]), size - 1)
      : size - 1
    : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start
  )
    throw Error("range");
  return { start, end };
}
/** Plik z pamięci: 206 dla Range, 416 dla zakresu poza plikiem, inaczej 200 — zawsze z Content-Length i Accept-Ranges. */
export function bytesResponse(req: Request, bytes: Buffer<ArrayBuffer>, headers: Record<string, string>) {
  const base = { ...headers, "accept-ranges": "bytes" };
  let range: { start: number; end: number } | null;
  try { range = byteRange(req.headers.get("range"), bytes.length); }
  catch { return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${bytes.length}` } }); }
  const body = range ? bytes.subarray(range.start, range.end + 1) : bytes;
  return new Response(req.method === "HEAD" ? null : body, {
    status: range ? 206 : 200,
    headers: { ...base, "content-length": String(body.length), ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${bytes.length}` } : {}) },
  });
}
