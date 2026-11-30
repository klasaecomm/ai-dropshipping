import { KnownToolError, type Asset, type ToolContext } from "./types";
import { assertReviewedProductAsset } from "./product-fidelity";

const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );
const string = (value: unknown, limit = 12000) =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const hexColor = (value: unknown): string | undefined =>
  typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : undefined;
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(first: string, second: string) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function colorText(hex: string) {
  return contrast(hex, "#ffffff") >= contrast(hex, "#1f2522")
    ? "#ffffff"
    : "#1f2522";
}
export const PAGE_LAUNCH_REQUIREMENTS = [
  "Dane prawne sprzedawcy i kontakt",
  "Aktywne płatności i konfiguracja zamówień",
  "Potwierdzona oferta i warunki dostawy do Polski",
  "Regulamin, informacje o zwrotach i polityka prywatności",
  "Zatwierdzenie parametrów i wyglądu produktu przed publikacją",
];
export const MISSING_PRODUCT_MEDIA = "Brak zweryfikowanego materiału produktu";

/** Builds a portable product preview; checkout stays disabled until real commerce integration exists. */
export async function buildPage(args: any, ctx: ToolContext, session: any) {
  const pageMode =
    session.input?.options?.pageMode === "preview" ? "preview" : "storefront";
  const missingRequirements =
    pageMode === "preview" ? [] : [...PAGE_LAUNCH_REQUIREMENTS];
  const content = args.content;
  if (
    !content ||
    typeof content !== "object" ||
    !string(content.hero_title) ||
    !Array.isArray(content.sections) ||
    content.sections.length < 3 ||
    content.sections.length > 30
  ) {
    throw new KnownToolError(
      "Strona wymaga tytułu i od 3 do 30 kompletnych sekcji.",
    );
  }
  if (
    content.sections.some(
      (section: any) =>
        !section || !string(section.title) || !string(section.body),
    )
  ) {
    throw new KnownToolError(
      "Każda sekcja strony wymaga tytułu i własnej treści.",
    );
  }
  const sections = content.sections;
  const ids = new Set<string>([
    ...list(content.gallery_asset_ids),
    ...sections.map((section: any) => section.asset_id).filter(Boolean),
  ]);
  if (![...ids].every((id) => typeof id === "string") || ids.size > 80)
    throw new KnownToolError("Nieprawidłowa lista materiałów strony.");
  const previous = session.input?.previous ?? {};
  const logoId = string(content.logo_asset_id ?? previous.brand?.logo_asset_id);
  const assets = new Map<string, Asset>();
  for (const id of new Set([...ids, ...(logoId ? [logoId] : [])])) {
    const asset = await ctx.getAsset(id);
    if (asset.kind !== "generated")
      throw new KnownToolError(
        "Na stronie można opublikować wyłącznie własne wygenerowane materiały.",
      );
    if (
      !/^(image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm))(;|$)/i.test(
        asset.mime_type,
      )
    )
      throw new KnownToolError(
        "Materiał strony musi być obsługiwanym obrazem lub filmem.",
      );
    if (!/^\/api\/assets\/[a-zA-Z0-9-]+$/.test(asset.url))
      throw new KnownToolError(
        "Materiał strony nie ma prawidłowego adresu w archiwum produktu.",
      );
    const isLogo = id === logoId && asset.metadata?.purpose === "logo";
    if (asset.metadata?.purpose === "logo" && ids.has(id))
      throw new KnownToolError(
        "Logo może występować w nagłówku marki, ale nie zastępuje zdjęcia produktu.",
      );
    if (!isLogo) await assertReviewedProductAsset(asset, ctx);
    assets.set(id, asset);
  }
  if (!ids.size) {
    if (pageMode !== "preview")
      throw new KnownToolError(
        "Strona wymaga co najmniej jednego oryginalnego materiału produktu.",
      );
    missingRequirements.push(MISSING_PRODUCT_MEDIA);
  }
  const colors = list(content.colors).length
    ? list(content.colors)
    : list(previous.brand?.colors);
  const color =
    colors
      .map((value) => hexColor(typeof value === "string" ? value : value?.hex))
      .find((value) => value && contrast(value, "#fbfaf7") >= 4.5) ?? "#435b4f";
  const brand = string(
    content.brand ??
      previous.brand?.name ??
      content.name ??
      session.input?.product?.name,
    100,
  );
  const productName = string(content.name ?? session.input?.product?.name, 200);
  const price =
    typeof content.price_pln === "number" &&
    Number.isFinite(content.price_pln) &&
    content.price_pln > 0
      ? `${content.price_pln.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł`
      : "Cena do ustalenia";
  const mediaAlt =
    content.media_alt &&
    typeof content.media_alt === "object" &&
    !Array.isArray(content.media_alt)
      ? content.media_alt
      : {};
  const media = (id: string, eager = false) => {
    const asset = assets.get(id);
    if (!asset) return "";
    const alt = escape(
      (Object.hasOwn(mediaAlt, id) && string(mediaAlt[id], 600)) ||
        string(asset.metadata?.alt, 600) ||
        asset.name,
    );
    return asset.mime_type.startsWith("video/")
      ? `<video controls playsinline preload="metadata" aria-label="${alt}" src="${escape(asset.url)}"></video>`
      : `<img src="${escape(asset.url)}" alt="${alt}" loading="${eager ? "eager" : "lazy"}" ${eager ? 'fetchpriority="high"' : 'decoding="async"'} width="1200" height="1200">`;
  };
  const logo =
    logoId && assets.get(logoId)?.mime_type.startsWith("image/")
      ? `<img class="brand-logo" src="${escape(assets.get(logoId)!.url)}" alt="${escape(brand)}" width="148" height="48">`
      : `<span>${escape(brand)}</span>`;
  const heroId =
    [...ids].find((id) => assets.get(id)?.mime_type.startsWith("image/")) ??
    [...ids][0];
  const heroMedia = ids.size
    ? media(heroId, true)
    : `<div class="media-placeholder" role="note" aria-label="Miejsce na zweryfikowane zdjęcie produktu"><div><span class="eyebrow">Podgląd roboczy</span><h2>Zdjęcie produktu w przygotowaniu</h2><p>${MISSING_PRODUCT_MEDIA}. To miejsce zostanie uzupełnione po sprawdzeniu zdjęcia.</p></div></div>`;
  const benefits = list(content.benefits)
    .map((value) => string(value, 300))
    .filter(Boolean)
    .slice(0, 8);
  const faq = list(content.faq)
    .filter(
      (question) =>
        question && string(question.question) && string(question.answer),
    )
    .slice(0, 20);
  const gallery = [...ids].filter((id) => id !== heroId && id !== logoId);
  const specifications = list(content.specifications)
    .filter((item) => item && string(item.label) && string(item.value))
    .slice(0, 30);
  const bodyText = (value: unknown) =>
    escape(string(value))
      .split(/\n\s*\n/)
      .map((paragraph) => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`)
      .join("");
  const html = `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light">
<meta name="description" content="${escape(string(content.hero_text, 300))}">
<title>${escape(brand)} — ${escape(productName)}</title>
<style>
:root{--ink:#202822;--muted:#636c65;--paper:#fbfaf7;--surface:#f0f0e9;--line:#dfE3da;--brand:${color};--on-brand:${colorText(color)}}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:28px}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}a{color:inherit;text-decoration:none}a:hover{text-decoration:underline;text-underline-offset:5px}:focus-visible{outline:3px solid var(--brand);outline-offset:5px}h1,h2,h3,p{overflow-wrap:anywhere}h1,h2,h3{font-weight:600}p{margin:0 0 18px;color:var(--muted)}.skip-link{position:absolute;left:18px;top:-100px;background:var(--paper);padding:12px;z-index:5}.skip-link:focus{top:12px}.preview-bar{padding:9px 20px;text-align:center;background:var(--ink);color:#fff;font-size:11px;letter-spacing:.035em}.header{max-width:1360px;padding:26px 5%;margin:auto;display:flex;justify-content:space-between;align-items:center;gap:24px}.brand{font-size:24px;font-weight:700;letter-spacing:-.7px;line-height:1.2}.brand-logo{max-width:148px;width:auto;height:48px;object-fit:contain;border-radius:0;background:none}.header nav{display:flex;gap:30px;align-items:center;font-size:13px}.header-label{font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:var(--muted)}.container{max-width:1240px;margin:auto;padding:0 5%}.hero{display:grid;grid-template-columns:1.05fr 1fr;gap:7%;align-items:center;margin:24px 0 76px}.hero-visual{background:var(--surface);border-radius:28px;overflow:hidden;aspect-ratio:1/1;position:relative}.hero-visual img,.hero-visual video{height:100%;object-fit:contain}.hero-copy{padding:18px 0}.eyebrow{text-transform:uppercase;letter-spacing:.17em;font-size:10px;line-height:1.5;color:var(--muted);font-weight:600}.hero h1{font-size:clamp(36px,4.2vw,58px);line-height:1.07;letter-spacing:-.045em;margin:22px 0 24px}.hero-intro{font-size:17px;line-height:1.75}.price-area{padding-top:24px;border-top:1px solid var(--line);margin-top:26px}.price{display:block;font-size:30px;line-height:1.3;letter-spacing:-.03em;font-weight:600}.note{font-size:11px;color:var(--muted);margin-top:6px}.checkout-button{width:100%;display:flex;align-items:center;justify-content:center;gap:12px;border:0;border-radius:8px;background:var(--brand);color:var(--on-brand);font:inherit;font-size:14px;font-weight:600;padding:18px 16px;margin:20px 0 12px}.checkout-button:disabled{cursor:not-allowed}.checkout-button svg{flex-shrink:0}.availability{text-align:center;font-size:11px;color:var(--muted);margin:0}.benefits{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:24px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:30px 0;margin:0 0 96px;list-style:none}.benefits li{display:flex;align-items:flex-start;gap:12px;font-size:13px;line-height:1.7}.benefits .check{width:24px;height:24px;flex-shrink:0;border:1px solid var(--line);border-radius:50%;display:grid;place-items:center;color:var(--brand);font-size:12px}.story-section{display:grid;grid-template-columns:1fr 1fr;gap:9%;align-items:center;margin-bottom:100px}.story-section:nth-child(even) .section-visual{order:2}.section-visual{background:var(--surface);border-radius:22px;overflow:hidden}.section-visual img,.section-visual video{aspect-ratio:1/1;object-fit:contain}.section-copy h2,.section-title{font-size:clamp(28px,3.4vw,42px);line-height:1.18;letter-spacing:-.035em;margin:16px 0 24px}.section-copy p{font-size:15px;line-height:1.9}.story-section.text-section{grid-template-columns:1fr;max-width:750px;margin-left:auto;margin-right:auto;text-align:center;padding:28px 0}.section-number{font-size:11px;color:var(--muted);letter-spacing:.14em}img,video{display:block;width:100%;height:auto}.gallery-section{margin:30px 0 90px}.gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.gallery-item{background:var(--surface);border-radius:14px;overflow:hidden;margin:0}.gallery-item img,.gallery-item video{aspect-ratio:1/1;object-fit:contain}.specifications{margin:0 auto 80px;max-width:780px}.specifications dl{margin:0}.specifications dl>div{display:grid;grid-template-columns:1fr 1.5fr;gap:20px;border-bottom:1px solid var(--line);padding:15px 0;font-size:14px}.specifications dt{color:var(--muted)}.specifications dd{margin:0}.faq-section{display:grid;grid-template-columns:.85fr 1.15fr;gap:8%;border-top:1px solid var(--line);padding-top:60px;margin-bottom:90px}.faq-section .section-title{margin-top:12px}.faq-section details{border-bottom:1px solid var(--line);padding:19px 0}.faq-section summary{display:flex;align-items:center;gap:20px;justify-content:space-between;cursor:pointer;list-style:none;font-size:14px;font-weight:600}.faq-section summary::-webkit-details-marker{display:none}.faq-section summary::after{content:'+';font-size:20px;line-height:1;font-weight:400;color:var(--muted)}.faq-section details[open] summary::after{content:'−'}.faq-section details p{font-size:14px;line-height:1.8;margin:15px 0 0}.closing{background:var(--surface);border-radius:22px;padding:40px;text-align:center;margin:0 0 70px}.closing h2{font-size:28px;line-height:1.3;letter-spacing:-.025em;margin:12px 0 15px}.closing p{max-width:580px;margin:0 auto;font-size:14px}.closing a{display:inline-block;font-size:13px;font-weight:600;padding:10px 0;margin-top:12px;color:var(--brand)}.readiness{border:1px solid var(--line);border-radius:12px;padding:22px 26px;margin:0 0 55px;font-size:12px;color:var(--muted)}.readiness summary{font-weight:600;color:var(--ink);cursor:pointer}.readiness ul{padding-left:18px;margin-bottom:0}.readiness li{margin-top:6px}.footer{border-top:1px solid var(--line);padding:36px 5%;max-width:1360px;margin:auto;display:flex;justify-content:space-between;gap:30px}.footer p{font-size:11px;max-width:480px;margin:10px 0 0}.footer-meta{text-align:right}.reveal{animation:reveal .65s ease both}@keyframes reveal{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.media-placeholder{height:100%;display:grid;place-items:center;padding:12%;text-align:center;border:1px dashed var(--line);border-radius:inherit}.media-placeholder h2{font-size:clamp(22px,2.5vw,32px);line-height:1.25;letter-spacing:-.02em;margin:18px 0}.media-placeholder p{font-size:13px;margin:0}
@media(max-width:900px){.hero{gap:5%}.hero h1{font-size:38px}.hero-intro{font-size:15px}.story-section{gap:6%}.benefits{margin-bottom:65px}.header nav{gap:18px}.gallery{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:650px){.preview-bar{font-size:10px;padding:9px 16px}.header{padding:22px 6%;gap:14px}.brand{font-size:22px}.brand-logo{max-width:120px;height:40px}.header nav{display:none}.header-label{font-size:9px;letter-spacing:.12em}.container{padding:0 6%}.hero{grid-template-columns:1fr;gap:26px;margin-top:4px;margin-bottom:38px}.hero-visual{border-radius:18px}.hero-copy{padding:0}.hero h1{font-size:40px;line-height:1.08;margin:17px 0 20px}.hero-intro{font-size:16px}.price-area{padding-top:20px;margin-top:22px}.benefits{grid-template-columns:1fr 1fr;padding:25px 0;gap:20px;margin-bottom:52px}.benefits li{font-size:12px;gap:9px}.benefits .check{width:20px;height:20px}.story-section{grid-template-columns:1fr;gap:25px;margin-bottom:54px}.story-section:nth-child(even) .section-visual{order:0}.section-visual{border-radius:16px}.section-copy h2,.section-title{font-size:31px;margin-top:12px;margin-bottom:19px}.story-section.text-section{text-align:left;padding:0}.gallery-section{margin-bottom:55px}.gallery{gap:10px}.gallery-item{border-radius:10px}.specifications{margin-bottom:55px}.faq-section{grid-template-columns:1fr;gap:10px;padding-top:35px;margin-bottom:50px}.faq-section .section-title{margin-bottom:15px}.closing{padding:30px 23px;border-radius:16px;margin-bottom:38px}.closing h2{font-size:26px}.readiness{padding:19px;margin-bottom:36px}.footer{padding:28px 6%;flex-direction:column;gap:18px}.footer-meta{text-align:left}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{animation:none!important;transition:none!important}}
</style>
</head>
<body>
<a class="skip-link" href="#main">Przejdź do treści</a>
<div class="preview-bar" role="note" id="preview-note">${pageMode === "preview" ? "Podgląd strony — zakup wyłączony" : "Podgląd projektu — sprzedaż nie jest jeszcze uruchomiona"}</div>
<header class="header"><a class="brand" href="#produkt" aria-label="${escape(brand)} — początek strony">${logo}</a><nav aria-label="Nawigacja strony"><a href="#szczegoly">Poznaj produkt</a>${faq.length ? '<a href="#pytania">Pytania i odpowiedzi</a>' : ""}</nav><span class="header-label">${escape(productName)}</span></header>
<main id="main" class="container">
<section class="hero" id="produkt" aria-labelledby="product-title"><div class="hero-visual reveal">${heroMedia}</div><div class="hero-copy"><div class="eyebrow">${escape(string(content.tagline) || brand)}</div><h1 id="product-title">${escape(string(content.hero_title))}</h1><div class="hero-intro">${bodyText(content.hero_text)}</div><div class="price-area"><span class="price">${escape(price)}</span>${pageMode === "preview" ? (price === "Cena do ustalenia" ? "" : '<p class="note">Propozycja ceny</p>') : '<p class="note">Proponowana cena — wymaga zatwierdzenia oferty.</p>'}<button class="checkout-button" type="button" disabled aria-describedby="${pageMode === "preview" ? "preview-note" : "purchase-note"}"><svg width="16" height="18" viewBox="0 0 16 18" fill="none" aria-hidden="true"><rect x="2" y="7" width="12" height="9" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M5 7V5a3 3 0 0 1 6 0v2" stroke="currentColor" stroke-width="1.4"/></svg>${pageMode === "preview" ? "Do koszyka" : "Zakup po uruchomieniu sklepu"}</button>${pageMode === "preview" ? "" : '<p class="availability" id="purchase-note">Dostawa i metody płatności wymagają potwierdzenia.</p>'}</div></div></section>
${benefits.length ? `<ul class="benefits" aria-label="Najważniejsze cechy produktu">${benefits.map((benefit) => `<li><span class="check" aria-hidden="true">✓</span><span>${escape(benefit)}</span></li>`).join("")}</ul>` : ""}
<div id="szczegoly">${sections.map((section: any, index: number) => `<section class="story-section${section.asset_id ? "" : " text-section"}" aria-labelledby="section-${index}">${section.asset_id ? `<div class="section-visual">${media(section.asset_id)}</div>` : ""}<div class="section-copy"><span class="section-number">${String(index + 1).padStart(2, "0")} / ${String(sections.length).padStart(2, "0")}</span><h2 id="section-${index}">${escape(string(section.title))}</h2>${bodyText(section.body)}</div></section>`).join("")}</div>
${gallery.length ? `<section class="gallery-section" aria-labelledby="gallery-title"><div class="eyebrow">${escape(brand)}</div><h2 class="section-title" id="gallery-title">Produkt z bliska.</h2><div class="gallery">${gallery.map((id) => `<figure class="gallery-item">${media(id)}</figure>`).join("")}</div></section>` : ""}
${specifications.length ? `<section class="specifications" aria-labelledby="specifications-title"><h2 class="section-title" id="specifications-title">Szczegóły produktu</h2><dl>${specifications.map((item) => `<div><dt>${escape(item.label)}</dt><dd>${escape(item.value)}</dd></div>`).join("")}</dl></section>` : ""}
${faq.length ? `<section class="faq-section" id="pytania" aria-labelledby="faq-title"><div><div class="eyebrow">Warto wiedzieć</div><h2 class="section-title" id="faq-title">Masz pytania?<br>Tu znajdziesz odpowiedzi.</h2></div><div>${faq.map((question) => `<details><summary>${escape(string(question.question))}</summary>${bodyText(question.answer)}</details>`).join("")}</div></section>` : ""}
<section class="closing"><div class="eyebrow">${escape(brand)}</div><h2>${escape(productName)}</h2><p>${escape(string(content.closing_text) || string(content.tagline))}</p><a href="#produkt">Wróć do produktu ↑</a></section>
${pageMode === "preview" ? "" : `<details class="readiness"><summary>Do przygotowania przed rozpoczęciem sprzedaży</summary><ul>${PAGE_LAUNCH_REQUIREMENTS.map((requirement) => `<li>${escape(requirement)}</li>`).join("")}</ul></details>`}
</main>
<footer class="footer"><div><div class="brand">${escape(brand)}</div>${pageMode === "preview" ? "" : "<p>Podgląd projektu. Dane sprzedawcy, zasady zakupu i dokumenty sklepu wymagają uzupełnienia.</p>"}</div><div class="footer-meta"><p>Polska · PLN</p>${pageMode === "preview" ? "" : "<p>Przed uruchomieniem sprzedaży należy potwierdzić ofertę, dostawę i płatności.</p>"}</div></footer>
</body></html>`;
  const asset = await ctx.saveAsset({
    bytes: html,
    name: "strona-produktu.html",
    mimeType: "text/html; charset=utf-8",
    kind: "document",
    metadata: {
      preview: true,
      page_mode: pageMode,
      product_media_ready: ids.size > 0,
      generated_by: "gpt-6.1-sol",
      content,
      checkout_ready: false,
      source_asset_ids: [...assets.keys()],
      launch_requirements: [...PAGE_LAUNCH_REQUIREMENTS],
      missing_requirements: missingRequirements,
    },
  });
  return {
    html_asset_id: asset.id,
    preview_url: asset.url,
    checkout_ready: false,
    page_mode: pageMode,
    product_media_ready: ids.size > 0,
    launch_requirements: [...PAGE_LAUNCH_REQUIREMENTS],
    missing_requirements: [...missingRequirements],
    assets: [asset],
  };
}
