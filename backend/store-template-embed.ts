import catalog from "./store-template-catalog.json";
// Podgląd szablonu w panelu to zawsze żywa strona w iframe, bez nagrania.
// Strona, która pozwala się osadzić, idzie wprost. Część sklepów wysyła X-Frame-Options albo frame-ancestors —
// ich HTML podaje host sklepów (templateMirror): bez tych nagłówków, z <base> na oryginał.
const OK_FOR = 6 * 3600_000, RETRY_AFTER = 10 * 60_000, PAGE_FOR = 30 * 60_000, PAGES = 200, MAX_HTML = 5_000_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36";
const cache = new Map<string, { embeddable: boolean; until: number }>();
const pages = new Map<string, { status: number; html: string; until: number }>();
const shopOrigin = () => process.env.STORE_SHOP_ORIGIN || "http://shops.localhost:8080";
const appOrigin = () => process.env.APP_ORIGIN || "http://localhost:8080";

/** Czy nagłówki odpowiedzi pozwalają osadzić stronę w panelu pod `origin`. */
export function allowsFraming(headers: Headers, origin: string) {
  if (headers.get("x-frame-options")) return false;
  const directive = (headers.get("content-security-policy") ?? "")
    .split(/[;,]/)
    .map((part) => part.trim().split(/\s+/))
    .find(([name]) => name?.toLowerCase() === "frame-ancestors");
  if (!directive) return true;
  const host = new URL(origin).host;
  return directive.slice(1).some((source) => {
    const value = source.replace(/\/$/, "").toLowerCase();
    if (value === "*" || value === "https:" || value === origin.toLowerCase() || value === host) return true;
    const wildcard = /^(?:https:\/\/)?\*\.(.+)$/.exec(value);
    return !!wildcard && host.endsWith("." + wildcard[1]);
  });
}

async function probe(url: string, origin: string, fetcher: typeof fetch) {
  const r = await fetcher(url, {
    redirect: "follow",
    headers: { "User-Agent": UA, Accept: "text/html" },
    signal: AbortSignal.timeout(5000),
  });
  await r.body?.cancel().catch(() => {});
  return r.ok && allowsFraming(r.headers, origin);
}

/** Adres do osadzenia albo null (brak zgody strony, błąd sieci). Wynik trzymamy w pamięci. */
export async function templateEmbedUrl(url: string | undefined, origin: string, fetcher: typeof fetch = fetch, now = Date.now()) {
  if (!url) return null;
  const known = cache.get(url);
  if (known && known.until > now) return known.embeddable ? url : null;
  const embeddable = await probe(url, origin, fetcher).catch(() => false);
  cache.set(url, { embeddable, until: now + (embeddable ? OK_FOR : RETRY_AFTER) });
  return embeddable ? url : null;
}
export const clearTemplateEmbedCache = () => { cache.clear(); pages.clear(); };

/** Strona szablonu na hoście sklepów — dla szablonów, które nie pozwalają się osadzić. */
export const templateMirrorUrl = (id: string) => `${shopOrigin()}/szablony/${id}/`;

const sameSite = (a: URL, b: URL) => a.protocol === "https:" && a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "");
const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const inline = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * HTML strony szablonu do osadzenia: <base> na oryginał, więc style, fonty, obrazy i skrypty ładują się z oryginału
 * jak u klienta. Adres w ramce dostaje ścieżkę oryginału, zanim ruszą skrypty strony, a ich zmiany adresu (history)
 * zostają w ramce — routery (np. Next.js w Palmo) bez tego pokazują błąd zamiast strony. Przy wyjściu ze strony
 * w historii wraca prawdziwy adres kopii, więc „Wstecz” działa. Linki do podstron szablonu otwierają się w tej samej
 * kopii, a kotwice przewijają stronę zamiast przechodzić na oryginał, który w ramce się nie otworzy.
 */
export function mirrorHtml(html: string, page: URL, mirror: string) {
  const script = `(()=>{const up=new URL(${inline(page.href)}),mirror=${inline(mirror)},site=h=>h.replace(/^www\\./,""),real=location.href,shown=location.origin+up.pathname+up.search;
for(const k of ["pushState","replaceState"]){const call=history[k].bind(history);history[k]=(s,t,u)=>{if(u!=null)try{const x=new URL(u,document.baseURI);if(site(x.hostname)===site(up.hostname))u=location.origin+x.pathname+x.search+x.hash}catch{}return call(s,t,u)}}
history.replaceState(history.state,"",shown);
addEventListener("pagehide",()=>{try{history.replaceState(history.state,"",real)}catch{}});
addEventListener("pageshow",e=>{if(e.persisted)history.replaceState(history.state,"",shown)});
const link=e=>{if(e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return null;
const a=e.target instanceof Element?e.target.closest("a[href]"):null;if(!a||(a.target&&!["_self","_top","_parent"].includes(a.target)))return null;
try{const u=new URL(a.href);return u.protocol==="https:"&&site(u.hostname)===site(up.hostname)?u:null}catch{return null}};
const same=u=>u.pathname===up.pathname&&u.search===up.search;
addEventListener("click",e=>{const u=link(e);if(!u||same(u))return;e.preventDefault();e.stopImmediatePropagation();
location.assign(mirror+u.pathname.replace(/^\\//,"")+u.search+u.hash)},true);
addEventListener("click",e=>{const u=link(e);if(!u||!same(u)||e.defaultPrevented)return;e.preventDefault();
const t=u.hash&&document.getElementById(decodeURIComponent(u.hash.slice(1)));t?t.scrollIntoView({behavior:"smooth"}):u.hash||scrollTo({top:0,behavior:"smooth"})});})();`;
  // Skrypt przed <base>: zmiana adresu liczy się jeszcze względem kopii, nie oryginału.
  const head = `<script>${script}</script><base href="${attr(page.href)}"><meta name="robots" content="noindex,nofollow">`;
  const open = /<head\b[^>]*>/i.exec(html);
  return open ? html.slice(0, open.index + open[0].length) + head + html.slice(open.index + open[0].length) : head + html;
}

/** Pobranie strony z oryginału; przekierowania tylko w obrębie tego samego serwisu. */
async function upstream(start: URL, fetcher: typeof fetch) {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetcher(url, {
      redirect: "manual",
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8" },
      signal: AbortSignal.timeout(15000),
    });
    const location = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (!location) return { r, url };
    await r.body?.cancel().catch(() => {});
    url = new URL(location, url);
    if (!sameSite(url, start)) throw Error("Strona szablonu przekierowuje poza swój serwis.");
  }
  throw Error("Strona szablonu przekierowuje zbyt wiele razy.");
}

const notice = (status: number, text: string) => new Response(
  `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Szablon</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;font:15px system-ui;color:#555">${text}</body></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": `frame-ancestors ${appOrigin()}` } },
);

/** GET /szablony/<id>/<ścieżka> na hoście sklepów: strona szablonu z katalogu (lub jego podstrona) do osadzenia w panelu. */
export async function templateMirror(req: Request, id: string, rest: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Response> {
  if (!["GET", "HEAD"].includes(req.method)) return new Response(null, { status: 405 });
  const item = catalog.find((t) => t.id === id);
  if (!item?.source_url) return notice(404, "Nie ma takiego szablonu.");
  const source = new URL(item.source_url), search = new URL(req.url).search;
  const target = rest || search ? new URL(`/${rest}${search}`, source) : source;
  if (target.origin !== source.origin) return notice(404, "Nie ma takiej strony szablonu.");
  let page = pages.get(target.href);
  if (!page || page.until <= now) {
    try {
      const { r, url } = await upstream(target, fetcher);
      // Plik zamiast strony (PDF, obraz) otwiera się wprost z oryginału.
      if (!/text\/html|application\/xhtml/i.test(r.headers.get("content-type") ?? "")) {
        await r.body?.cancel().catch(() => {});
        return new Response(null, { status: 302, headers: { location: url.href, "cache-control": "no-store" } });
      }
      const html = await r.text();
      if (html.length > MAX_HTML) return notice(502, "Strona szablonu jest zbyt duża do podglądu.");
      page = { status: r.status, html: mirrorHtml(html, url, templateMirrorUrl(id)), until: now + (r.ok ? PAGE_FOR : RETRY_AFTER) };
      pages.delete(target.href);
      pages.set(target.href, page);
      if (pages.size > PAGES) pages.delete(pages.keys().next().value!);
    } catch {
      return notice(502, "Strona szablonu chwilowo nie odpowiada. Odśwież podgląd za chwilę.");
    }
  }
  return new Response(req.method === "HEAD" ? null : page.html, {
    status: page.status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
      "content-security-policy": `frame-ancestors ${appOrigin()}`,
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
