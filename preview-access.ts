/** Accept only local immutable asset paths for the post-login destination. */
export function previewReturnPath(value: string | null): string | null {
  return value && /^\/api\/assets\/[a-zA-Z0-9-]+$/.test(value) ? value : null;
}

export function previewLoginRedirect(req: Request): Response | null {
  const url = new URL(req.url);
  if (!['GET', 'HEAD'].includes(req.method) || !previewReturnPath(url.pathname)) return null;
  const destination = req.headers.get('sec-fetch-dest');
  const navigation = destination ? destination === 'document' : req.headers.get('accept')?.includes('text/html');
  if (!navigation) return null;
  return new Response(null, {
    status: 303,
    headers: { location: '/?returnTo=' + encodeURIComponent(url.pathname), 'cache-control': 'no-store' },
  });
}
