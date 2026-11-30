import { beforeEach, expect, it, vi } from "vitest";
import { allowsFraming, clearTemplateEmbedCache, mirrorHtml, templateEmbedUrl, templateMirror, templateMirrorUrl } from "./store-template-embed";

const origin = "https://panel.example.com";
const headers = (value: Record<string, string>) => new Headers(value);
beforeEach(() => clearTemplateEmbedCache());

it("reads X-Frame-Options and frame-ancestors like a browser embedding the panel", () => {
  expect(allowsFraming(headers({}), origin)).toBe(true);
  expect(allowsFraming(headers({ "content-security-policy": "default-src 'self'" }), origin)).toBe(true);
  expect(allowsFraming(headers({ "x-frame-options": "SAMEORIGIN" }), origin)).toBe(false);
  expect(allowsFraming(headers({ "content-security-policy": "frame-ancestors 'none'" }), origin)).toBe(false);
  expect(allowsFraming(headers({ "content-security-policy": "frame-ancestors 'self' https://*.webflow.com" }), origin)).toBe(false);
  expect(allowsFraming(headers({ "content-security-policy": "img-src *; frame-ancestors *" }), origin)).toBe(true);
  expect(allowsFraming(headers({ "content-security-policy": "frame-ancestors https://*.example.com" }), origin)).toBe(true);
  expect(allowsFraming(headers({ "content-security-policy": `frame-ancestors 'self' ${origin}/` }), origin)).toBe(true);
});

it("probes a template once, falls back on errors and retries a refusal later", async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes("down")) throw Error("ECONNRESET");
    return new Response("<html>", { headers: url.includes("deny") ? { "x-frame-options": "DENY" } : {} });
  }) as unknown as typeof fetch;
  expect(await templateEmbedUrl("https://ok.example/", origin, fetcher, 0)).toBe("https://ok.example/");
  expect(await templateEmbedUrl("https://ok.example/", origin, fetcher, 1000)).toBe("https://ok.example/");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await templateEmbedUrl("https://deny.example/", origin, fetcher, 0)).toBeNull();
  expect(await templateEmbedUrl("https://down.example/", origin, fetcher, 0)).toBeNull();
  expect(await templateEmbedUrl("https://down.example/", origin, fetcher, 11 * 60_000)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(await templateEmbedUrl(undefined, origin, fetcher)).toBeNull();
});

const shop = "http://shops.localhost:8080";
const get = (path: string) => new Request(shop + path);
const page = (html: string, init: ResponseInit = {}) => new Response(html, { ...init, headers: { "content-type": "text/html; charset=utf-8", ...(init.headers as Record<string, string>) } });

it("injects the address fix before <base> and the original as base into the template's head", () => {
  const html = mirrorHtml('<!doctype html><html><head data-x="1"><title>K</title></head><body><header>H</header></body></html>', new URL("https://koffiracha.com/pages/shop?a=1&b=2"), templateMirrorUrl("koffiracha"));
  const head = html.slice(html.indexOf('<head data-x="1">') + 17);
  expect(head.startsWith("<script>")).toBe(true);
  expect(head.indexOf("<script>")).toBeLessThan(head.indexOf("<base "));
  expect(head).toContain('<base href="https://koffiracha.com/pages/shop?a=1&amp;b=2">');
  expect(head).toContain('<meta name="robots" content="noindex,nofollow">');
  expect(html).toContain(JSON.stringify(templateMirrorUrl("koffiracha")));
  expect(html.match(/<base /g)).toHaveLength(1);
  // Nazwa pliku z „</script>” w adresie nie zamyka skryptu.
  expect(mirrorHtml("<head></head>", new URL("https://x.example/</script>"), "m")).not.toMatch(/<\/script>.*<\/script>.*<base/s);
  expect(mirrorHtml("<p>bez head</p>", new URL("https://x.example/"), "m")).toMatch(/^<script>/);
});

it("serves a framing-protected template page from the shop host, framable only by the panel", async () => {
  const fetcher = vi.fn(async (_url: URL) => page("<html><head></head><body>Koffiracha</body></html>", {
    headers: { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'", "set-cookie": "a=b" },
  })) as unknown as typeof fetch;
  const r = await templateMirror(get("/szablony/koffiracha/"), "koffiracha", "", fetcher, 0);
  expect(r.status).toBe(200);
  expect(r.headers.get("x-frame-options")).toBeNull();
  expect(r.headers.get("set-cookie")).toBeNull();
  expect(r.headers.get("content-security-policy")).toBe("frame-ancestors http://localhost:8080");
  expect(r.headers.get("x-robots-tag")).toContain("noindex");
  const body = await r.text();
  expect(body).toContain("Koffiracha");
  expect(body).toContain('<base href="https://koffiracha.com/">');
  expect(String((fetcher as any).mock.calls[0][0])).toBe("https://koffiracha.com/");
  // Kopia jest w pamięci: drugi odczyt nie pyta oryginału.
  await templateMirror(get("/szablony/koffiracha/"), "koffiracha", "", fetcher, 1000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  // Podstrona idzie do tego samego serwisu, z zapytaniem.
  await templateMirror(get("/szablony/koffiracha/products/chilli?x=1"), "koffiracha", "products/chilli", fetcher, 0);
  expect(String((fetcher as any).mock.calls[1][0])).toBe("https://koffiracha.com/products/chilli?x=1");
});

it("never leaves the template's own site and reports failures as a short page", async () => {
  const fetcher = vi.fn(async (url: URL) => {
    if (url.pathname === "/stary") return new Response(null, { status: 301, headers: { location: "https://www.koffiracha.com/nowy" } });
    if (url.pathname === "/obcy") return new Response(null, { status: 302, headers: { location: "https://evil.example/" } });
    if (url.pathname === "/plik.pdf") return new Response("%PDF", { headers: { "content-type": "application/pdf" } });
    if (url.pathname === "/padl") throw Error("ECONNRESET");
    return page(`<html><head></head><body>${url.href}</body></html>`);
  }) as unknown as typeof fetch;
  const moved = await templateMirror(get("/szablony/koffiracha/stary"), "koffiracha", "stary", fetcher, 0);
  expect(await moved.text()).toContain('<base href="https://www.koffiracha.com/nowy">');
  expect((await templateMirror(get("/szablony/koffiracha/obcy"), "koffiracha", "obcy", fetcher, 0)).status).toBe(502);
  expect((fetcher as any).mock.calls.some(([u]: [URL]) => u.hostname === "evil.example")).toBe(false);
  const file = await templateMirror(get("/szablony/koffiracha/plik.pdf"), "koffiracha", "plik.pdf", fetcher, 0);
  expect([file.status, file.headers.get("location")]).toEqual([302, "https://koffiracha.com/plik.pdf"]);
  const down = await templateMirror(get("/szablony/koffiracha/padl"), "koffiracha", "padl", fetcher, 0);
  expect(down.status).toBe(502);
  expect(down.headers.get("content-security-policy")).toContain("frame-ancestors");
  expect(await down.text()).toContain("chwilowo nie odpowiada");
  // Ścieżka udająca inny host i nieznany szablon nie wychodzą poza katalog.
  expect((await templateMirror(get("/szablony/koffiracha//evil.example/x"), "koffiracha", "/evil.example/x", fetcher, 0)).status).toBe(404);
  expect((await templateMirror(get("/szablony/nie-ma/"), "nie-ma", "", fetcher, 0)).status).toBe(404);
  expect((await templateMirror(new Request(shop + "/szablony/koffiracha/", { method: "POST" }), "koffiracha", "", fetcher, 0)).status).toBe(405);
});
