import {pln} from "../lib/supplier-money";
import {StoreTemplatePicker} from './store-template-picker';
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Loader2, Plus, Square, X } from "lucide-react";
import { Button } from "./ui/button";
import { ExternalLink, Fold, IssueNote, Loading, MARKET_STATE_LABELS, MarketFlag, MoreMenu, Panes, StageStateIcon, Status, StatusNote, ourBrand } from "./common";
import { ProductMarkets } from "./product-markets";
import { currentMarketId, forCountries, marketIdsOf, marketName, startProblems, useMarket } from "../lib/market";
import { trackOf, type TrackKey } from "../lib/pipeline";
import { api, errorText, fileUrl, isRunning, peek, requestId, safeUrl, thumbUrl } from "../lib/api";
import { usePolling } from "../lib/poll";
import type { Asset, Call, ProductDetail, ProductMarket, Session, StageKey } from "../lib/types";
import { brandColors, brandTypography } from "../../../shared/brand-result";
import { NO_COMPETITOR, explainIssue, humanReason, progressText } from "../lib/issues";
import { autoRetryAdvice, autoRetryNote, autoRetrying } from "../lib/auto-retry";
import { storeMediaDownload } from "../lib/store-download";
import { AddMaterial, BrandChoice, CompetitorCard, LinkList, MediaGrid, adMaterials, downloadAction, type Media } from "./competitor";
import { competitorIdentity, ORIGIN_LABELS, settleAds, storePageState } from "../../../shared/competitor";
import { BrandView, ResearchView, type BrandChange } from "./research-brand";
import { AliExpressGallery } from "./aliexpress-gallery";
import { CopyCreatives, copiesAwaitReview, copyItems, copyState } from "./copy-creatives";
import { CopyPick, pickedText } from "./copy-pick";
import { CopyRecoveryNote } from "./copy-recovery-note";
import { OwnCreatives } from "./own-creatives";
import { DeleteProduct, RestoreProduct, deletedLabel } from "./delete-product";
import { VariantsPanel } from "./aliexpress-variants";
import { OfferAvailability, OtherSavedOffers } from "./supplier-availability";
import { aliExpressItemUrl, deliveryText, LOW_STOCK, offerState, otherVariantsInStock } from "../../../shared/offer-availability";
import { ShippingChoice } from "./supplier-shipping";
import { withoutInternalNote } from "../../../shared/public-text";
import { offerFlags } from "../../../shared/offer-flags";
import { overDeliveryRule } from "../../../shared/delivery-days";
import { CreativeColorPicker, type CreativeColor } from "./product-colors";
import { operatorLink } from "./next-step";
import { AUTOPILOT_LABELS, AutopilotButton, toggleAutopilot } from "./autopilot";
import { askConfirm } from "../lib/confirm";
import { confirmGeneration } from "../lib/generation";
import { approveBrandSpec, downloadLinksSpec, extendBudgetSpec, researchAgainSpec, stageStartSpec, supplierLinkSpec } from "./stage-confirm";
import { brandChangeSpec } from "./research-brand";

const storeBuilderCall=(body:Record<string,unknown>)=>api('/api/store-builder',body);
// Etapy, które trwają: te same ekrany
// co strony Kampanie, Sprzedaż i Poczta, zawężone do produktu — osobne pliki, pobierane dopiero po otwarciu zakładki.
const CampaignPanel = lazy(() => import("./campaign-panel").then((m) => ({ default: m.CampaignPanel })));
const SalesPage = lazy(() => import("./sales").then((m) => ({ default: m.SalesPage })));
const StoreInbox = lazy(() => import("./mail").then((m) => ({ default: m.StoreInbox })));

// Trzy sekcje w kolejności pracy: co ma konkurencja, produkt z AliExpress, który dostanie klient,
// i dopiero potem to, co budujemy wokół niego. Sklep konkurencji i jego multimedia to jedna zakładka i jedno pobranie
//. Nie ma „Naszych multimediów”: kreator sklepu
// sam przygotowuje to, czego potrzebuje szablon.
type OngoingKey = "campaign" | "sales" | "mail";
type TabKey = StageKey | OngoingKey;
type Tab = { key: TabKey; stage: StageKey; short: string; label: string; action: string; parent?: TabKey };
const groups: { label: string; tabs: Tab[] }[] = [
  { label: "Konkurencja", tabs: [
    { key: "ads", stage: "ads", short: "Reklamy", label: "Reklamy konkurencji", action: "Szukaj reklam" },
    { key: "store", stage: "store", short: "Sklep", label: "Sklep konkurencji", action: "Pobierz sklep" },
  ] },
  { label: "Dostawca", tabs: [
    { key: "supplier", stage: "supplier", short: "AliExpress", label: "AliExpress", action: "Znajdź dostawcę" },
  ] },
  { label: "Nasze", tabs: [
    // Sam research — marka powstaje w następnym kroku (then_brand albo zakładka Marka).
    { key: "research", stage: "research", short: "Research", label: "Research", action: "Zrób research" },
    { key: "brand", stage: "brand", short: "Marka", label: "Nasza marka", action: "Stwórz markę z researchu" },
    { key: "creatives", stage: "creatives", short: "Reklamy", label: "Nasze reklamy", action: "Skopiuj reklamy konkurencji" },
    { key: "page", stage: "page", short: "Sklep", label: "Nasz sklep", action: "Wybierz szablon" },
  ] },
];
const ongoing: { key: OngoingKey; short: string; label: string }[] = [
  { key: "campaign", short: "Kampania", label: "Kampania" },
  { key: "sales", short: "Sprzedaż", label: "Sprzedaż produktu" },
  { key: "mail", short: "Poczta", label: "Poczta produktu" },
];
const isOngoing = (key: TabKey): key is OngoingKey => ongoing.some(item => item.key === key);
// Podzakładki „Reklamy”: kopie reklam konkurencji (etap 1) i „Własne” kreacje (etap 2).
// „Własne” ma własny etap i adres (#/products/:id/own), ale w nawigacji siedzi pod „Reklamy”.
const subTabs: Tab[] = [{ key: "own", stage: "own", short: "Własne", label: "Nasze reklamy", action: "Stwórz własne kreacje", parent: "creatives" }];
const creativeViews: { key: TabKey; short: string }[] = [{ key: "creatives", short: "Kopie konkurencji" }, { key: "own", short: "Własne" }];
const tabs = [...groups.flatMap(group => group.tabs), ...subTabs];
// Zakładka → blok ścieżki produktu (stan etapu przy nazwie zakładki).
const TRACK_OF: Partial<Record<TabKey, TrackKey>> = { ads: "ads", store: "store", supplier: "supplier", research: "research", brand: "brand", creatives: "creatives", own: "creatives", page: "page", media: "page", campaign: "campaign" };
const parentOf = (key: TabKey) => tabs.find(item => item.key === key)?.parent ?? key;
// Dawne adresy (#/products/:id/competitor-media) prowadzą do połączonej zakładki sklepu.
const LEGACY_TABS: Record<string, TabKey> = { "competitor-media": "store" };
const tabKey = (value?: string): TabKey => tabs.find(item => item.key === (LEGACY_TABS[value ?? ""] ?? value))?.key ?? ongoing.find(item => item.key === value)?.key ?? "ads";
const plural = (n: number, one: string, few: string, many: string) => n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;
const when = (iso: string) => new Date(iso).toLocaleString("pl-PL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
// Zakładki etapów, które trwają, nie mają etapu ani sesji (odczyt produktu tylko dla nagłówka i stanów zakładek).
const stageOf = (key: TabKey) => tabs.find(item => item.key === key)?.stage;
// „Nasze” (bez kreatora sklepu, który sam przygotowuje produkt) ruszają dopiero z gotowym produktem AliExpress.
const ourTabs = new Set<TabKey>([...groups.find(group => group.label === "Nasze")!.tabs.map(item => item.key), ...subTabs.map(item => item.key)]);
ourTabs.delete("page");
type Detail = { session: Session; calls: Call[]; assets: Asset[] };
// Zakładki z pracą osobną na każdy kraj (kopie i Własne): oglądany kraj produktu wybiera się chipem, bez zmiany ustawienia panelu.
const MARKET_TABS = new Set<TabKey>(["creatives", "own"]);
/** Odczyt produktu: kraj inny niż rynek główny przez ?market= (backend viewMarket); rynek główny — zwykły adres (ta sama pamięć). */
const productPath = (id: string, market: string | null) => `/api/products/${encodeURIComponent(id)}${market && market !== currentMarketId() ? `?market=${encodeURIComponent(market)}` : ""}`;
/**
 * Kraje w zakładkach Reklamy i Własne: chip z flagą i stanem pracy rynku przełącza oglądany kraj tylko
 * w tym produkcie. Kraje produktu w kolejności dodania, potem zaznaczone w panelu, dla których jeszcze nic nie powstało.
 */
function MarketChips({ markets, selected, current, onChoose }: { markets: ProductMarket[]; selected: string[]; current: string; onChoose: (id: string) => void }) {
  const all: ProductMarket[] = [...markets, ...selected.filter(id => !markets.some(m => m.id === id)).map(id => ({ id, country: id.split("-")[1] ?? "", state: "idle" as const }))];
  if (all.length < 2 && all.every(m => m.id === current)) return null;
  return <div className="market-chips" role="group" aria-label="Kraj reklam">{all.map(m =>
    <button key={m.id} type="button" className="market-chip" data-state={m.state} aria-pressed={m.id === current} title={`${marketName(m.id)}: ${MARKET_STATE_LABELS[m.state]}`} onClick={() => onChoose(m.id)}>
      <MarketFlag market={m} state={m.state} />{marketName(m.id)}<em>{MARKET_STATE_LABELS[m.state]}</em>
    </button>)}</div>;
}
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const assetUrl = (asset: Asset) => fileUrl(asset.url ?? `/api/assets/${asset.id}`) ?? "";
const video = (asset: Asset) => (asset.mime_type ?? asset.mime ?? "").startsWith("video/");
const visual = (asset: Asset) => /^(image|video)\//.test(asset.mime_type ?? asset.mime ?? "");
// Zlecenie z zapisanym uchwytem dostawcy da się odebrać po wznowieniu, bez ponawiania.
const recoverableCall = (call: Call) => call.tool === "copy_provider" && !!call.provider_checkpoint?.provider_id || call.tool === "generate_video" && !!call.provider_checkpoint?.operation_id || ["research_step", "research_deep", "brand_step", "copy_video_step", "copy_video_review", "stage_agent", "internet_ads_step"].includes(call.tool ?? "") && !!call.provider_checkpoint?.sesja;
const auxiliary = (asset: Asset) => asset.metadata?.primary === false || asset.metadata?.role === "thumbnail" || asset.metadata?.role === "frame" || /(?:thumbnail|keyframe|(?:^|[-_ ])frame\d*)/i.test(asset.name ?? asset.filename ?? "");

function referencedAssets(result: any, assets: Asset[]) {
  const ids = new Set<string>();
  function visit(value: any, key = "", depth = 0) {
    if (depth > 24 || value == null) return;
    if (typeof value === "string" && (key === "asset_id" || key.endsWith("_asset_id") || key.endsWith("_asset_ids"))) ids.add(value);
    else if (Array.isArray(value)) value.forEach(item => visit(item, key, depth + 1));
    else if (typeof value === "object") Object.entries(value).forEach(([k, v]) => visit(v, k, depth + 1));
  }
  visit(result);
  return assets.filter(asset => ids.has(asset.id));
}

/** Reklamy konkurencji do kopii: każda reklama raz — z plikiem albo (bez pliku) z pustym adresem; bez samych linków z internetu. */
export function adVisuals(result: any, assets: Asset[]): Media[] {
  const { files, links, pending } = adMaterials(result, assets);
  return [...files, ...links.filter(link => link.adId).map(link => ({ key: link.key, url: "", video: false, source: "", adId: link.adId })), ...pending];
}

// Store furniture that slips past the archive filter: payments, socials, banners.
const storeFurniture = /(logo|icon|favicon|klarna|afterpay|airwallex|paypal|visa|mastercard|amex|apple-?pay|google-?pay|shop-?pay|payment|trust|badge|banner|flag|avatar|facebook|instagram|tiktok|youtube|twitter|pinterest)/i;
const mediaName = (name: string) => name.toLowerCase().replace(/[?#].*$/, "").replace(/\.[a-z0-9]{2,5}$/, "").replace(/(?:-\d{3,4}|_\d{2,4}x\d{0,4})$/, "");

/** Skąd plik wyniku „Sklep”: zdjęcia operatorki, oferta AliExpress (własny produkt) albo strona sklepu konkurencji. */
const originOf = (item: any, asset: Asset, result: any) => item?.origin ?? (asset.metadata?.manual_upload ? "operator" : result?.source_mode === "manual_v1" ? "aliexpress" : "store");
// Every product photo and video from the competitor page, once each in its largest saved size.
export function competitorMedia(result: any, assets: Asset[], origins = ["store", "operator", "aliexpress"]): Media[] {
  const byId = new Map(assets.map(asset => [asset.id, asset]));
  const largest = new Map<string, Asset>();
  for (const item of list(result?.assets)) {
    const asset = byId.get(item?.asset_id ?? item?.source_asset_id);
    if (!asset || !visual(asset) || auxiliary(asset) || asset.metadata?.purpose === "store_render_preview" || !origins.includes(originOf(item, asset, result))) continue;
    const name = asset.name ?? asset.filename ?? "";
    if (storeFurniture.test(name) || !video(asset) && asset.size_bytes != null && asset.size_bytes < 10_000) continue;
    const key = mediaName(name) || asset.id;
    const prior = largest.get(key);
    if (!prior || (asset.size_bytes ?? 0) > (prior.size_bytes ?? 0)) largest.set(key, asset);
  }
  return [...largest.values()].map(asset => ({ key: asset.id, url: assetUrl(asset), video: video(asset), source: "" }));
}

function approvedOriginal(asset: Asset) {
  const metadata = asset.metadata ?? {};
  const review = metadata.visual_review;
  return visual(asset) && !auxiliary(asset) && asset.kind !== "source" &&
    !["rejected", "failed", "superseded"].includes(asset.status ?? "") &&
    metadata.purpose !== "logo" && metadata.role !== "intermediate" &&
    review?.publication_ready === true && review?.product_match === true &&
    !list(review?.publication_issues).length;
}

function currentCreativePreview(asset: Asset) {
  const metadata = asset.metadata ?? {};
  const review = metadata.visual_review;
  const issues = list(review?.publication_issues);
  const onlyNamePending = review?.publication_ready === false && issues.length > 0 && issues.every(issue =>
    typeof issue === "string" && /nazw|name|trademark|znak.*towarow/i.test(issue) && /prawn|sprawdz|weryfik|dostępno|availability|koliz|collis|legal/i.test(issue));
  return visual(asset) && !auxiliary(asset) && asset.kind !== "source" &&
    !["rejected", "failed", "superseded"].includes(asset.status ?? "") &&
    metadata.purpose !== "logo" && metadata.role !== "intermediate" &&
    review?.product_match === true && (approvedOriginal(asset) || onlyNamePending);
}

/** Zamówienia i ocena dostawcy względem zasady operatorki: cel 1000+ i 4,8, „ujdzie” 500+ i 4,7. */
function Reputation({ value }: { value?: { orders: number | null; rating: number | null; reviews: number | null; tier: string; store?: { storeName?: string } | null } }) {
  if (!value || value.tier === "unknown" || value.orders == null) return <span className="text-muted-foreground">AliExpress nie podał — sprawdź na stronie oferty</span>;
  // Ocena 0 przy braku opinii to „brak opinii” (nowa aukcja), nie zła ocena.
  const rated = value.rating != null && value.rating > 0 && value.reviews !== 0;
  return <span className="supplier-reputation" data-tier={rated ? value.tier : "no_reviews"}>
    {value.orders.toLocaleString("pl-PL")} {value.orders === 1 ? "zamówienie" : value.orders % 10 >= 2 && value.orders % 10 <= 4 && (value.orders % 100 < 12 || value.orders % 100 > 14) ? "zamówienia" : "zamówień"} · {rated ? `ocena ${value.rating!.toLocaleString("pl-PL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${value.reviews != null ? ` (${value.reviews.toLocaleString("pl-PL")} opinii)` : ""}` : "brak opinii"}{value.store?.storeName ? ` · ${value.store.storeName}` : ""}
  </span>;
}
/** Oferty do Twojej decyzji: dokładny produkt odsiany na opiniach albo dostawie i zamiennik, gdy dokładnego nie ma.
 *  Także obok wybranej oferty: kilka najlepszych sprawdzonych, jedna „Polecana przez agenta”, wybrana oznaczona.
 *  Z wybraną ofertą lista jest zwinięta („Najlepsze oferty”), bez niej to decyzja na wierzchu.
 *  „Biorę tę ofertę” sprawdza ją jak wklejony link; „Odrzuć” chowa propozycję. */
const zl = (n: number) => `${n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł`;
const DO_KRAJU: Record<string, string> = { PL: "do Polski", DE: "do Niemiec", AT: "do Austrii", CH: "do Szwajcarii", CZ: "do Czech", SK: "na Słowację", HU: "na Węgry", RO: "do Rumunii", FR: "do Francji", ES: "do Hiszpanii", IT: "do Włoch", NL: "do Holandii", BE: "do Belgii", PT: "do Portugalii" };
const doCountry = (code: unknown) => DO_KRAJU[String(code ?? "PL")] ?? `do ${String(code ?? "")}`;
const upperFirst = (text: string) => text ? text[0].toLocaleUpperCase("pl-PL") + text.slice(1) : "";
/** Znane rozstrzygnięcia AliExpress jako jedno pełne zdanie (wariant zostaje wariantem, cała aukcja — aukcją); null — inny powód. */
function knownLinkCheck(text: string) {
  const route = text.match(/nie wysyła (tego wariantu(?: „.+?”)?|żadnego wariantu tej aukcji) ((?:do|na) [^(—.]+?)\s*\(magazyn ([^)]+)\)/);
  // Sedno widoczne od razu (strona AliExpress może pokazywać dostawę do Polski): zamówienia od sklepu AliExpress nie przyjmie.
  if (route) return `AliExpress nie przyjmie od nas zamówienia ${route[1]} ${route[2].trim()} (magazyn ${route[3]}), choć jego strona może pokazywać klientom dostawę.`;
  // Nierozpoznana trasa: pełny powód w „Szczegóły”, a nie zgadywany brak towaru z nazwy wariantu.
  if (/nie wysyła/.test(text)) return null;
  if (/aukcja zniknęła/.test(text)) return "Aukcja zniknęła z AliExpress.";
  if (/wariantu \(SKU \d+\) nie ma już/.test(text)) return "Wskazanego wariantu nie ma już w tej aukcji.";
  if (/żaden wariant tej aukcji nie ma towaru/.test(text)) return "Żaden wariant tej aukcji nie ma towaru.";
  const label = text.match(/wariant „(.+?)” nie ma towaru/);
  if (label) return `Wskazany wariant „${label[1]}” nie ma towaru.`;
  if (/nie ma towaru|ma 0 sztuk|nie jest teraz sprzedawany/.test(text)) return "Wskazany wariant nie ma towaru.";
  return null;
}
const linkCheckText = (problem: string) => withoutInternalNote(String(problem ?? "")).replace(/^Oferta \d+:\s*/, "").trim();
/** Krótko, czemu oferta z linku operatorki odpadła; przy innym powodzie — pierwsze zdanie (pełne w „Szczegóły” notki). */
export function linkCheckSummary(problem: string) {
  const text = linkCheckText(problem);
  const known = knownLinkCheck(text);
  if (known) return known;
  const first = upperFirst(text.split(/\s—\s|(?<=\.)\s/)[0] ?? text);
  return first.length > 140 ? `${first.slice(0, 139)}…` : first;
}
/** „Szczegóły” tylko wtedy, gdy dokładają coś do krótkiego powodu (znane rozstrzygnięcie mówi już wszystko). */
export function linkCheckDetailsShown(problem: string) {
  const text = linkCheckText(problem);
  if (knownLinkCheck(text)) return "";
  const details = linkCheckDetails(problem);
  return details.toLocaleLowerCase("pl-PL") === linkCheckSummary(problem).toLocaleLowerCase("pl-PL") ? "" : details;
}
/** Pełny powód do „Szczegóły”: bez numerów ofert, od wielkiej litery; dawny zapis o wariancie bez „tej aukcji nie zamówimy”. */
export function linkCheckDetails(problem: string) {
  let text = withoutInternalNote(String(problem ?? "")).replace(/Oferta \d+:\s*/g, "").trim();
  if (/nie wysyła tego wariantu/.test(text)) text = text.replace(/tej aukcji nie zamówimy/g, "tego wariantu nie zamówimy");
  return upperFirst(text);
}
/** Odrzucone linki przy obecnym wyborze, najnowsze pierwsze: link_checks i dawny operator_check (pierwsza wersja). */
export function supplierLinkChecks(result: any): any[] {
  return [...list(result?.link_checks), ...(result?.operator_check ? [result.operator_check] : [])].filter(c => c?.product_id);
}
/** Oferta z odrzuconego linku nie jest do wzięcia: przy rozstrzygnięciu całej aukcji każdy jej wariant, przy rozstrzygnięciu wariantu
 *  tylko wskazany SKU (zakres z serwera; dawne zapisy — z treści powodu). */
export function hiddenByLinkCheck(p: any, checks: any) {
  if (p?.selected) return false;
  return (Array.isArray(checks) ? checks : [checks]).some(check => {
    if (!check?.product_id || String(p?.product_id) !== String(check.product_id)) return false;
    const listing = check.scope ? check.scope === "listing" : /aukcja zniknęła|żadnego wariantu|żaden wariant/.test(String(check.problem ?? ""));
    if (listing) return true;
    return !!check.sku_id && String(p?.sku_id ?? "") === String(check.sku_id);
  });
}
export function SupplierProposals({ proposals, busy, onTake, onReject }: { proposals: any[]; busy: boolean; onTake: (p: any) => void; onReject: (p: any) => void }) {
  const open = list(proposals).filter(p => !p.rejected_at && safeUrl(p.url));
  if (!open.length) return null;
  const chosen = open.some(p => p.selected);
  // Sama wybrana oferta bez alternatyw: nic do wyboru, szczegóły są w „Wybrana oferta”.
  if (chosen && open.length === 1) return null;
  const items = <ul className="supplier-proposal-list">{open.map(p => <li key={p.url} data-selected={p.selected || undefined}>
    {p.image_asset_id ? <img className="supplier-offer-image" src={thumbUrl(`/api/assets/${p.image_asset_id}`, 160)} alt="Zdjęcie sprawdzonego wariantu oferty" loading="lazy" /> : <span className="supplier-offer-image" aria-hidden />}
    <div className="supplier-proposal-body">
      <span className="supplier-proposal-badges">
        {!p.gone && <b title={p.kind === "exact" ? undefined : "Sprawdź konstrukcję i zawartość zestawu. Po zmianie modelu dopasuj zdjęcia, opisy i argumenty reklam do wybranego produktu."}>{p.kind !== "exact" ? "Alternatywa do oceny" : p.our_variant === false ? "Ten sam model, inny wzór" : "Ten sam produkt"}</b>}
        {p.operator && !p.selected && <span className="own-badge-inline">Twój link</span>}
        {p.gone && <span className="own-badge-inline text-warning">Aukcja zniknęła z AliExpress</span>}
        {p.no_route && <span className="own-badge-inline text-warning">Nie wysyła {doCountry(p.no_route.country)}</span>}
        {p.selected && <span className="own-badge-inline">Wybrana</span>}{p.recommended && <span className="own-badge-inline">Polecana przez agenta</span>}
      </span>
      <ExternalLink href={safeUrl(p.url)} className="supplier-proposal-title">{p.title || p.url}</ExternalLink>
      {p.total_pln != null && <strong>Razem z dostawą: {zl(p.total_pln)}</strong>}
      <span className="side-text">{p.variant ? `Wariant: ${String(p.variant)} · ` : ""}{p.price_pln != null ? `produkt ${zl(p.price_pln)}` : p.price != null ? "koszt produktu oczekuje na kurs zł" : "cena nieznana"}{p.delivery ? ` · dostawa ${Number(p.delivery.cost) === 0 ? "darmowa" : p.delivery.cost_pln != null ? zl(p.delivery.cost_pln) : "koszt oczekuje na kurs zł"}, ${String(p.delivery.time ?? "termin nieznany").replace(/days?/gi, " dni")}` : ""}</span>
      <Reputation value={p.reputation} />
      {list(p.delivery_options).length > 1 && <details className="supplier-deliveries"><summary>Dostawy · {p.delivery_options.length}</summary><ul>{p.delivery_options.map((o: any, i: number) => <li key={`${o.service}-${i}`}>
        {String(o.time ?? "termin nieznany").replace(/days?/gi, " dni")} · {o.cost_pln != null ? zl(o.cost_pln) : "koszt oczekuje na kurs zł"}{o.total_pln != null ? ` · razem z produktem ${zl(o.total_pln)}` : ""}{o.recommended ? " · wybrana" : ""}{o.fastest ? " · najszybsza" : ""}
      </li>)}</ul></details>}
      {list(p.reasons).length > 0 && <ul className="supplier-proposal-reasons">{list(p.reasons).map((r: string, i: number) => <li key={i}>{withoutInternalNote(String(r))}</li>)}</ul>}
      {!p.selected && <span className="supplier-proposal-actions">
        {/* Aukcja bez dostawy do kraju głównego (np. magazyn we Francji) — widać ją z powodem, ale wziąć się jej nie da. */}
        {!p.no_route && !p.gone && <Button size="sm" disabled={busy} onClick={() => onTake(p)}>Biorę tę ofertę</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReject(p)}>Odrzuć</Button>
      </span>}
    </div>
  </li>)}</ul>;
  return chosen ? <Fold className="supplier-proposals" label="Najlepsze oferty" title="Najlepsze oferty" count={open.length}>{items}</Fold>
    : <section className="supplier-red-flags supplier-decision supplier-proposals" role="alert" aria-label="Oferty do Twojej decyzji">
      <strong>Oferty do Twojej decyzji</strong><span>Agent nie wybrał sam dostawcy — weź jedną albo odrzuć.</span>{items}
    </section>;
}
function verifiedSupplierOffers(result: any) {
  return list(result?.suppliers).flatMap(item => {
    if ((item.exact_match !== true && item.same_use_case !== true) || item.verified === false || !safeUrl(item.url)) return [];
    const variant = item.source_evidence?.variant;
    const currency = variant?.currency ?? item.currency;
    const usable = list(item.source_evidence?.shipping_options).filter(option => option.freightAmount != null && Number.isFinite(Number(option.freightAmount)) && Number(option.freightAmount) >= 0);
    const same = usable.filter(option => option.freightCurrency === currency || Number(option.freightAmount) === 0);
    // Oferta z linku operatorki: dostawa w innej walucie wystarcza, ale sumy nie liczymy.
    const options = same.length ? same : item.operator_confirmed === true ? usable : [];
    if (!variant || !options.length || variant.offerSalePrice == null || !Number.isFinite(Number(variant.offerSalePrice))) return [];
    const shipping = options.sort((a, b) => Number(a.freightAmount) - Number(b.freightAmount))[0];
    const price = Number(variant.offerSalePrice);
    return [{ ...item, currency, price, shipping_cost: Number(shipping.freightAmount), shipping_currency: same.length ? currency : shipping.freightCurrency, total_price: same.length ? price + Number(shipping.freightAmount) : null }];
  });
}

/** Co się dzieje przy zmianie marki — poprawka logo to nie „nowa marka”. */
export function brandChangeText(change: any, status?: string) {
  if (change?.kind === "remark" && change.part === "logo") return "Trwa poprawka logo (1–2 minuty). Reszta marki zostaje bez zmian.";
  if (change?.kind === "names") return "Trwa dobór nowych propozycji nazwy. Logo i kolory zostają.";
  if (change?.kind === "name") return `Trwa rysowanie logo z nazwą „${String(change.name ?? "")}”. Kolory zostają.`;
  if (change?.kind === "palettes") return change.name ? `Trwa rysowanie trzech nowych zestawów (paleta i logo) z nazwą „${String(change.name)}”.` : "Trwa rysowanie trzech nowych zestawów (paleta i logo). Nazwa zostaje.";
  if (change?.kind === "palette") return "Trwa wybór zestawu.";
  if (change?.kind === "remark") return "Trwa poprawka marki według Twojej uwagi.";
  return status === "queued" ? "Nowe warianty logo czekają na rozpoczęcie generowania." : "Trwa przygotowywanie nowej marki.";
}

export function ProductWorkspace({ id, initialTab = "ads", onBack, onTab }: {
  /** Produkt otwarty obok listy: „×” zamyka go i wraca do listy; listy nie da się schować. */
  id: string; initialTab?: string; onBack: () => void; onTab?: (tab: string) => void;
}) {
  const [tab, setTab] = useState<TabKey>(tabKey(initialTab));
  // Oglądany kraj w zakładkach Reklamy i Własne — zapamiętany osobno dla każdego produktu (domyślnie rynek główny).
  const marketSetting = useMarket().setting;
  const selectedMarkets = marketIdsOf(marketSetting);
  const [viewMarkets, setViewMarkets] = useState<Record<string, string>>({});
  const viewMarket = viewMarkets[id] ?? marketSetting?.market_id ?? null;
  const marketRef = useRef(viewMarket);
  marketRef.current = viewMarket;
  // Ponowne otwarcie produktu pokazuje od razu ostatnie dane (lib/api.ts peek), a odczyt je odświeża.
  const [data, setData] = useState<ProductDetail | null>(() => peek<ProductDetail>(`/api/products/${encodeURIComponent(id)}`) ?? null);
  const [loadedDetail, setDetail] = useState<Detail | null>(null);
  const [supplierView,setSupplierView]=useState<any>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const tabRef = useRef(tab);
  const requestVersion = useRef(0);
  const failedPolls = useRef(0);
  const supplierSource = useRef<unknown>(null);
  const loaded = useRef(false);
  tabRef.current = tab;
  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const selectedTab = tabRef.current;
    const selectedStage = stageOf(selectedTab);
    try {
      const response = await api<ProductDetail>(productPath(id, MARKET_TABS.has(selectedTab) ? marketRef.current : null));
      if (!mounted.current || version !== requestVersion.current) return;
      setData(response);
      const stage = selectedStage && response.stages.find(item => item.key === selectedStage);
      const sessionId = selectedStage && (stage?.session_id ?? response.sessions.find(item => item.stage === selectedStage)?.id);
      const sessionDetail = sessionId ? await api<Detail>(`/api/sessions/${encodeURIComponent(sessionId)}`) : null;
      if (!mounted.current || version !== requestVersion.current || tabRef.current !== selectedTab) return;
      setDetail(sessionDetail);
      if(selectedTab==='supplier'){
        const view=await api<any>(`/api/products/${encodeURIComponent(id)}/supplier/view`).catch(()=>({product:null,error:'Nie udało się wczytać kosztów w złotych.'}));
        if(!mounted.current || version!==requestVersion.current || tabRef.current!==selectedTab)return;
        // Bez zmian (304) ten sam obiekt — bez przerysowania zakładki.
        if(view!==supplierSource.current){supplierSource.current=view;setSupplierView({id,...view});}
      }
      failedPolls.current = 0;
      loaded.current = true;
      setLoadError("");
    } catch (e) { if (mounted.current && version === requestVersion.current && (++failedPolls.current >= 3 || !loaded.current)) setLoadError(errorText(e)); }
  }, [id]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++requestVersion.current; };
  }, [id]);
  // Co 4 s, gdy coś się generuje (etap w toku, ponowienie, autopilot, film kopii), inaczej co 15 s; w karcie w tle wcale. Autopilot czekający
  // tylko na Twoją decyzję (gate) to nie praca w toku.
  const working = !!data && (data.stages.some(item => isRunning(item.status) || autoRetrying(item)) || !!(data.product as any).autopilot?.enabled && !(data.product as any).autopilot?.gate
    || list(data.copy_video_progress).some(item => item?.loading === true) || isRunning(loadedDetail?.session.status));
  usePolling(refresh, working ? 4000 : isOngoing(tab) ? 60000 : 15000, id);
  // Liczby przy zakładkach Sprzedaż i Poczta: zamówienia i nieprzeczytane wiadomości, co minutę (odczyt w zakładce odświeża od razu).
  const [summary, setSummary] = useState<{ id: string; orders: number; unread: number } | null>(null);
  usePolling(() => api<{ orders: number; unread: number }>(`/api/products/${encodeURIComponent(id)}/summary`).then(d => { if (mounted.current) setSummary({ id, ...d }); }), 60000, id);
  // Stary adres zakładki multimediów: podmieniamy go na „store”, żeby odświeżenie i link prowadziły już do sklepu.
  useEffect(() => { if (initialTab && LEGACY_TABS[initialTab]) onTab?.(LEGACY_TABS[initialTab]); }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const next=tabKey(initialTab);
    if(next===tabRef.current)return;
    setTab(next);tabRef.current=next;setDetail(null);setError('');setLoadError('');void refresh();
  }, [initialTab,refresh]);
  const chooseTab = (next: TabKey) => {
    setTab(next); tabRef.current = next; setDetail(null); setError(""); setLoadError(""); onTab?.(next); void refresh();
  };
  const chooseMarket = (market: string) => {
    if (market === marketRef.current) return;
    setViewMarkets(all => ({ ...all, [id]: market })); marketRef.current = market; setDetail(null); setError(""); setLoadError(""); void refresh();
  };
  const stageKey = stageOf(tab) ?? "ads";
  const stage = data?.stages.find(item => item.key === stageKey);
  const detail = loadedDetail && (!loadedDetail.session.stage || loadedDetail.session.stage === stageKey) && (!stage?.session_id || loadedDetail.session.id === stage.session_id) ? loadedDetail : null;
  const session = detail?.session;
  // Reklamy: w trakcie nowego szukania zostają widoczne materiały z ostatniego ukończonego.
  const result = tab === "ads" ? (isRunning(stage?.status) ? stage?.completed_result ?? stage?.result : stage?.result ?? stage?.completed_result) ?? session?.result : session?.result ?? stage?.result;
  // Reklamy: stan na wyniku złożonym ze wszystkich źródeł (settleAds, jak getStages) — sesja GetHookd bez tej marki bywa „partial”,
  // choć dołączone materiały są.
  const sessionStatus = session?.status ?? stage?.status ?? "idle";
  const status = tab === "ads" ? settleAds(sessionStatus, result).status : sessionStatus;
  const active = isRunning(status);
  const adsStage = data?.stages.find(item => item.key === "ads");
  const sourceAds = adsStage ? adVisuals(adsStage.result, data?.assets ?? []) : [];
  // Kolor produktu na kopiach reklam: główny, inny kolor albo mix (filmy z kopii biorą pierwszy kolor).
  const [copyColor, setCopyColor] = useState<CreativeColor>(undefined);
  // Reklamy konkurencji zaznaczone do skopiowania — tylko te z bieżącej listy.
  const [copyPick, setCopyPick] = useState<string[]>([]);
  const pickedAds = copyPick.filter(adId => sourceAds.some(ad => (ad.adId ?? ad.key) === adId));
  // Reklamy konkurencji dodawane ręcznie (pliki albo linki) i komunikat po dodaniu.
  const [adding, setAdding] = useState(false);
  const [addNote, setAddNote] = useState("");
  const run = async (resume = false, extendBudget = false) => {
    if (busy) return;
    // Nowe zlecenie etapu i podniesienie limitu najpierw potwierdzasz; zwykłe wznowienie kontynuuje już potwierdzoną pracę.
    if (!resume && !(await confirmGeneration(stageStartSpec({ stage: stageKey as any, again: tab === "store" && storePage ? !!stage?.session_id && storePage.state !== "none" : !!stage?.session_id || !!result, manual: !!(data?.product.ad as any)?.manual,
      storeWithoutUrl: tab === "store" && !identity.store.url, sourceAds: tab === "creatives" ? pickedAds.length : sourceAds.length, color: !!copyColor, markets: selectedMarkets })))) return;
    if (resume && extendBudget && !(await confirmGeneration(extendBudgetSpec()))) return;
    setBusy(true); setError("");
    try {
      if (resume && session && extendBudget) await api(`/api/sessions/${session.id}/resume`, { extend_budget: true });
      else if (resume && session) await api(`/api/sessions/${session.id}/resume`, session.can_continue_after_missing_response
        ? { acknowledge_missing_response: true, confirmed_call_ids: session.missing_response_call_ids }
        : session.can_continue_after_model_timeout ? { acknowledge_model_timeout: true } : {});
      else {
        const key = `stage:${id}:${stageKey}:pending`;
        const started = await api(`/api/products/${id}/stages/${stageKey}/start`, { request_id: requestId(key),
          ...(stage?.session_id && ["brand", "creatives"].includes(stageKey) ? { new_version: true } : {}),
          ...(stageKey === "research" ? { then_brand: true } : {}),
          ...(stageKey === "ads" ? { ads_gethookd: true, ads_internet: true } : {}),
          ...(session?.can_restart_after_missing_response ? { new_version: true, recovery_session_id: session.id, acknowledge_missing_response: true, confirmed_call_ids: session.missing_response_call_ids } : {}),
          // Kopie: dokładnie zaznaczone reklamy (createStage sprawdza, że należą do pobranych reklam konkurencji).
          ...(tab === "creatives" ? { copy_ad_ids: pickedAds, adCount: pickedAds.length, ...(copyColor ? { variant: copyColor } : {}) } : {}) });
        sessionStorage.removeItem(key);
        if (tab === "creatives") setCopyPick([]);
        // Kopie ruszają dla każdego zaznaczonego kraju; kraj, dla którego nie ruszyły (np. już trwa), pokazujemy wprost.
        const problem = startProblems(started);
        if (problem) setError(problem);
      }
      await refresh();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const receiveSavedInternet = async () => {
    if (busy || !stage?.saved_internet_session_id) return;
    setBusy(true); setError("");
    try { await api(`/api/sessions/${stage.saved_internet_session_id}/resume`, {}); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // „Nie pasuje do produktu” / „Przywróć” i usunięcie materiału dodanego ręcznie — decyzje operatorki zapisane przy produkcie.
  const competitorCall = async (path: string, payload: unknown) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/competitor/${path}`, payload); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const excludeAd = (adId: string, excluded: boolean) => competitorCall("exclude", { ad_id: adId, excluded });
  const removeMaterial = (materialId: string) => competitorCall("materials/remove", { id: materialId });
  // Pliki z zapisanych linków (rolki, TikTok): to samo szukanie w internecie z tymi linkami, bez ponownego ustalania marki.
  const downloadLinks = async (urls: string[]) => {
    if (busy || !urls.length || !(await confirmGeneration(downloadLinksSpec(urls.length)))) return;
    setBusy(true); setError("");
    const key = `stage:${id}:ads:links:${urls.join(" ")}`;
    try { await api(`/api/products/${id}/stages/ads/start`, { request_id: requestId(key), ads_gethookd: false, ads_internet: true, internet_download: true, internet_links: urls.join("\n") }); sessionStorage.removeItem(key); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const copyRecovery = session?.copy_recovery ?? null;
  // Research sprzed wyboru produktu z AliExpress robimy od nowa z oferty AliExpress. Marka zostaje.
  // again: operatorka świadomie robi gotowy research od nowa — po potwierdzeniu.
  // Nowy link AliExpress do tego samego produktu (inna aukcja): research zostaje.
  // „Usuń ten błąd”: nieudane zlecenie znika, wraca ostatnia udana praca etapu.
  const dismissIssue = async () => {
    if (busy || !session || !(await askConfirm(copyFlow ? { title: "Usunąć wstrzymane kopiowanie?", body: "Ta próba kopii zniknie razem z filmami bez pliku. Gotowe kopie z wcześniejszych prób zostają.", ok: "Usuń próbę" }
      : "Usunąć ten błąd? Nieudane zlecenie zniknie, gotowe kreacje i wyniki zostają."))) return;
    setBusy(true); setError("");
    try { await api(`/api/sessions/${session.id}/dismiss`, {}); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const keepResearch = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/research/keep`, {}); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const redoResearch = async (again = false) => {
    if (busy) return;
    if (!(await confirmGeneration(researchAgainSpec(!again)))) return;
    setBusy(true); setError("");
    const key = `stage:${id}:research:${again ? "again" : "aliexpress"}`;
    try { await api(`/api/products/${id}/stages/research/start`, { request_id: requestId(key), ...(again ? { research_again: true } : {}) }); sessionStorage.removeItem(key); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const changeBrand = async (change: BrandChange) => {
    if (busy || !session) return;
    // Wybór zapisanego zestawu i przywrócenie logo niczego nie rysują — bez pytania; reszta to nowe grafiki albo nazwy.
    const spec = brandChangeSpec(change, result);
    if (spec && !(await confirmGeneration(spec))) return;
    setBusy(true); setError("");
    const key = `brand-change:${id}:${session.id}:${JSON.stringify(change)}`;
    try { await api(`/api/products/${id}/stages/brand/start`, { request_id: requestId(key), from_session: session.id, change }); sessionStorage.removeItem(key); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // „Wklej link do AliExpress”: AI sprawdza tylko ofertę wskazaną przez operatorkę.
  const [aliLink, setAliLink] = useState("");
  // Link wpisany przy „Dodaj własny produkt” — to nasz dostawca.
  const myLink = data ? operatorLink(data.product) : null;
  const checkAliLink = async (link = aliLink.trim(), variant?: string) => {
    if (busy || !link || !(await confirmGeneration(supplierLinkSpec(variant)))) return;
    setBusy(true); setError("");
    const key = `supplier-link:${id}:${link}`;
    // Poprzednie wyszukiwanie ze zgubioną odpowiedzią AI: kliknięcie „to mój link” jest decyzją operatorki,
    // że tamto zostawiamy (koszt zostaje niepotwierdzony) i sprawdzamy jej ofertę jako nową wersję etapu.
    const recovery = session?.can_restart_after_missing_response ? { new_version: true, recovery_session_id: session.id, acknowledge_missing_response: true, confirmed_call_ids: session.missing_response_call_ids } : {};
    try { await api(`/api/products/${id}/stages/supplier/start`, { request_id: requestId(key), supplier_url: link, ...recovery }); sessionStorage.removeItem(key); setAliLink(""); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const approveBrand = async () => {
    if (busy || !session || !(await confirmGeneration(approveBrandSpec({ name: result?.name ? String(result.name) : undefined, sourceAds: sourceAds.length, markets: selectedMarkets })))) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/brand/approve`, { session_id: session.id }); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // „Bez kopii” przy bramce autopilota (copy_pick): decyzja zapisana w przebiegu, autopilot idzie dalej bez kopii.
  const skipCopies = async () => {
    if (busy || !(await askConfirm({ title: "Iść dalej bez kopii reklam konkurencji?", body: "Autopilot nie będzie czekał na wybór reklam. Kopie zrobisz potem sam tutaj, gdy zechcesz.", ok: "Bez kopii" }))) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/autopilot`, { action: "skip_copies" }); await refresh(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // „Ukryj” przy zatrzymanym autopilocie: wyłącza go bez wznawiania (■), notatka znika.
  const dismissAutopilot = async () => {
    setBusy(true); setError("");
    try { await toggleAutopilot(id, false); await refresh(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const cancel = async () => {
    if (!session) return;
    setBusy(true); setError("");
    try { await api(`/api/sessions/${session.id}/cancel`, {}); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (!data) return <div className="workspace"><div className="page pt-6">{loadError ? <StatusNote tone="error" title="Nie udało się wczytać produktu">{loadError}</StatusNote> : <Loading label="Wczytywanie produktu…" />}</div></div>;
  const current = tabs.find(item => item.key === tab) ?? tabs[0];
  const allAssets = new Map(data.assets.map(asset => [asset.id, asset]));
  detail?.assets.forEach(asset => allAssets.set(asset.id, asset));
  const owned = detail ? detail.assets : data.assets.filter(asset => stage?.session_id ? asset.session_id === stage.session_id : asset.stage === stageKey);
  const currentAssets = [...new Map([...owned, ...referencedAssets(result, [...allAssets.values()])].map(asset => [asset.id, asset])).values()];
  const materials = tab === "ads" ? adMaterials(result, [...allAssets.values()]) : null;
  const identity = competitorIdentity({ ...data.product, stages: data.stages });
  const storeMedia = tab === "store" ? competitorMedia(result, [...allAssets.values()], ["store"]) : [];
  const productPhotos = tab === "store" ? competitorMedia(result, [...allAssets.values()], ["operator", "aliexpress"]) : [];
  // Strona sklepu konkurencji osobno od zdjęć naszego produktu: „Gotowe” etapu nie znaczy, że strona jest.
  const storeRow = data.stages.find(item => item.key === "store");
  const storePage = storePageState(identity, storeRow?.status === "completed" || storeRow?.status === "partial" ? storeRow.result : storeRow?.completed_result ?? storeRow?.result);
  const storeGap = storePage && storePage.state !== "ready" && !isRunning(storeRow?.status) ? (storePage.state === "none" ? "strona sklepu niepobrana" : "strona bez podglądu") : null;
  const mediaDownload = tab === "store" ? storeMediaDownload(result) : null;
  const primaryIds = list(tab === "creatives" ? result?.creatives : result?.items).map(item => item.asset_id ?? item.primary_asset_id).filter(Boolean);
  // Higgsfield może oddać i wgrać MP4, zanim sesja agenta zdąży zapisać `finish_copy`.
  // Stan zlecenia daje wtedy karcie ten sam `copy_job_id`, więc nie tworzymy drugiej karty.
  const recoveredCopies = tab === "creatives" ? list(data.recoverable_copy_assets) : [];
  const copyVideoProgress = tab === "creatives" ? list(data.copy_video_progress) : [];
  const originals = currentAssets.filter(asset => primaryIds.includes(asset.id) && (tab === "creatives" ? currentCreativePreview(asset) : approvedOriginal(asset)));
  const ownAds: Media[] = originals.map(asset => ({ key: asset.id, url: assetUrl(asset), video: video(asset), source: "", reviewPending: tab === "creatives" && !approvedOriginal(asset) })).slice(0, tab === "creatives" ? sourceAds.length : undefined);
  const awaitingReview = !active && tab === "creatives" ? owned.filter(asset =>
    visual(asset) && asset.kind === "generated" && !auxiliary(asset) && !primaryIds.includes(asset.id) &&
    !["rejected", "failed", "superseded"].includes(asset.status ?? "") &&
    asset.metadata?.purpose !== "logo" && asset.metadata?.role !== "intermediate" && !asset.metadata?.visual_review)
    .map(asset => ({ key: asset.id, url: assetUrl(asset), video: video(asset), source: "", awaitingReview: true })) : [];
  const unresolvedOperation = detail?.calls.some(call => call.paid && !recoverableCall(call) && (["reserved", "uncertain"].includes(call.status) || call.tool === "generate_video" && (call.result as any)?.pending));
  const unrecoverableOperation = detail?.calls.some(call => call.paid && ["reserved", "uncertain"].includes(call.status) && !recoverableCall(call));
  // Research robimy raz na produkt: gdy jest gotowy, nie ma przycisku „od nowa” ani wznawiania późniejszej próby.
  const researchRow = data.stages.find(item => item.key === "research");
  const researchDone = researchRow?.status === "completed" ? researchRow.result : researchRow?.completed_result;
  // Brak marki konkurencji nie znika po „Wznów” (to samo szukanie): potrzebna jest wpisana marka, sklep albo profil.
  const brandMissing = tab === "ads" && (NO_COMPETITOR.test(String(session?.error ?? stage?.message ?? "")) || list(result?.brand_candidates).length > 0 || !!result?.unmatched_brand_query
    || list(result?.missing_requirements).some(item => /marki|marek/i.test(String(item))));
  const canResume = !!session && !active && !(tab === "research" && researchDone) && !(tab === "ads" && brandMissing) && (session.can_continue_after_missing_response || session.can_continue_after_model_timeout || !unrecoverableOperation && session.can_resume !== false && ["interrupted", "failed", "partial", "cancelled", "blocked"].includes(status));
  // Sklep: brak pobranego materiału jest ważniejszy niż sam podgląd (pliki są potrzebne dalej, podgląd tylko do oglądania).
  const stageIssue = !active && ["failed", "interrupted", "partial", "blocked"].includes(status)
    ? mediaDownload?.missing[0] || session?.error || result?.render_error || list(result?.missing_requirements)[0] || session?.message || stage?.message
    : null;
  const blocked = !active && (!!unresolvedOperation || session?.can_resume === false && ["failed", "interrupted", "blocked"].includes(status));
  const canStart = !blocked || !!session?.can_restart_after_missing_response;
  const waitingForDetails = !!stage?.session_id && !detail;
  // Sklep konkurencji z tożsamości konkurenta — u własnego produktu adres w wyniku to oferta AliExpress, nie sklep konkurencji.
  const storeUrl = safeUrl(identity.store.url ?? result?.store_url);
  const renderedPreview = currentAssets.find(asset => asset.id === result?.rendered_preview_asset_id) ?? currentAssets.find(asset => asset.metadata?.purpose === "store_render_preview");
  const storePreview = renderedPreview ? assetUrl(renderedPreview) : fileUrl(result?.rendered_preview_url);
  const logo = allAssets.get(result?.logo_asset_id) ?? currentAssets.find(asset => visual(asset) && (asset.metadata?.purpose === "logo" || asset.id === result?.logo_asset_id));
  const logoMark = allAssets.get(result?.logo_mark_asset_id);
  // Automatyczne ponawianie: zaplanowana albo trwająca próba to spokojna notatka w toku, nie błąd;
  // po wyczerpaniu prób albo przy porażce trwałej główną linią jest to, co ma zrobić operatorka.
  const autoSource = session ?? stage;
  const retrying = autoRetrying(autoSource);
  const retryNote = autoRetryNote(autoSource);
  // Zapisana rada „Zwiększ limit” bez możliwości zwiększenia limitu była fałszywym alarmem (np. przy remaining_budget_usd > 0);
  // wtedy zostaje zwykłe wyjaśnienie stanu etapu.
  const savedAdvice = autoRetryAdvice(autoSource);
  const advice = savedAdvice && /Zwiększ limit o 10 USD/.test(savedAdvice) && session && !session.can_extend_budget ? null : savedAdvice;
  const explained = typeof stageIssue === "string" || blocked ? explainIssue(stageIssue, {
    stage: stageKey, partial: status === "partial", canResume, blocked: blocked && !canResume,
    modelContinuation: session?.can_continue_after_model_timeout,
    responseContinuation: session?.can_continue_after_missing_response,
    responseRestart: session?.can_restart_after_missing_response,
    hasLogo: tab === "brand" && !!logo,
    hasSavedAssets: currentAssets.some(visual),
  }) : null;
  const explainedIssue = explained && advice ? { ...explained, description: advice, nextStep: explained.description === advice ? "" : explained.description } : explained;
  // Marka wpisana po nazwie, której GetHookd nie ma (przypadkowe podobne marki odsiewa serwer): mówimy wprost, co uzupełnić.
  const issue = tab === "ads" && result?.unmatched_brand_query && !active ? { title: `W GetHookd nie ma marki „${result.unmatched_brand_query}”`,
    description: "Uzupełnij sklep albo profil konkurenta i szukaj ponownie — agent sprawdzi Instagram, TikTok i sklep.", nextStep: "" } : explainedIssue;
  const suppliers = verifiedSupplierOffers(result);
  const listedSupplier = suppliers.find(item => item.url === result?.recommended_supplier_url) ?? (new Set(suppliers.map(item => item.currency)).size === 1 ? suppliers.sort((a, b) => Number(b.exact_match === true) - Number(a.exact_match === true) || a.total_price - b.total_price)[0] : undefined);
  const savedProduct = data.stages.find(stage => stage.key === "supplier")?.result?.selected_product;
  const viewProduct=supplierView?.id===id&&supplierView?.product?.product_id===savedProduct?.product_id&&supplierView?.product?.sku_id===savedProduct?.sku_id?supplierView.product:null;
  const selectedProduct = viewProduct ?? savedProduct;
  const productImage = fileUrl(data.product.image_url);
  const supplierStage = data.stages.find(item => item.key === "supplier");
  // Jak w backendzie: ostatnia sesja dostawcy ukończona i z gotowym, pobranym SKU.
  const supplierReady = supplierStage?.status === "completed" && supplierStage.result?.selected_product?.ready === true;
  // Gotowy wybór bez wpisu na liście sprawdzonych ofert (np. AI zapisało dostawę tylko w CNY przy cenie w USD,
  // więc lista ją odrzuca, a serwer ma gotowy SKU z kosztem w złotych) — ekran pokazuje zapisany wybór zamiast „Nie wybrano oferty”.
  const supplier = listedSupplier ?? (supplierReady && savedProduct?.url ? { url: savedProduct.url, sku_id: savedProduct.sku_id, variant: savedProduct.variant?.label,
    name: savedProduct.reputation?.store?.storeName ?? savedProduct.details?.store?.storeName ?? "AliExpress", reputation: savedProduct.reputation } as any : undefined);
  // Niezgodności przyjęte przez operatorkę: wszystkie obecne są na liście zaakceptowanych. Zapisane flagi z dawnym dopiskiem
  // „” i nowe bez niego to ta sama treść (shared/public-text.ts) — akceptacja nie wraca po odświeżeniu oferty.
  // Znany termin ponad 14 dni to nie niezgodność: termin w kolorze ostrzeżenia przy dostawie, bez karty.
  const { flags, accepted: flagsAccepted } = offerFlags(selectedProduct);
  // Dostępność wybranego SKU z ostatniego sprawdzenia: „Gotowe” tylko z potwierdzoną ofertą.
  const offer = supplierReady ? offerState(selectedProduct) : null;
  // Wybór wysyłki przez operatorkę.
  const chooseShipping = async (service: string) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/supplier/shipping`, { service }); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // Cena SKU i wysyłka do PL prosto z AliExpress, bez agenta.
  const refreshOffer = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/supplier/refresh`, {}); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const reviewSavedSuppliers = async () => {
    if(busy || !supplierStage?.session_id)return;
    setBusy(true);setError("");
    try{await api(`/api/sessions/${supplierStage.session_id}/revalidate`,{review_only:true});await refresh();}
    catch(e){setError(errorText(e));}finally{setBusy(false);}
  };
  const reviewSavedStore = async () => {
    if(busy || !stage?.session_id)return;
    setBusy(true);setError("");
    try{await api(`/api/sessions/${stage.session_id}/revalidate`,{});await refresh();}
    catch(e){setError(errorText(e));}finally{setBusy(false);}
  };
  const rejectProposal = async (p: any) => {
    if (busy || !supplierStage?.session_id) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/supplier/proposals/reject`, { session_id: supplierStage.session_id, url: p.url }); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const takeProposal = (p: any) => { const base = String(p.url).split("?")[0]; void checkAliLink(p.sku_id ? `${base}?skuId=${p.sku_id}` : base); };
  const acceptFlags = async () => {
    if (busy || !supplierStage?.session_id) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${id}/supplier/accept`, { session_id: supplierStage.session_id }); await refresh(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const needsSupplier = ourTabs.has(tab) && !supplierReady;
  // Dostawca po konkurencji (jak w backendzie): agent szuka po zdjęciach reklam i sklepu konkurencji.
  const competitorDone = (key: string) => { const row = data.stages.find(item => item.key === key); return !!(row?.result ?? row?.completed_result); };
  // Własny produkt i produkt z Instagrama: wystarczy zdjęcie produktu w „Sklepie” (reklamy konkurencji są dodatkiem).
  const needsCompetitor = tab === "supplier" && !supplierReady && !((!!(data.product.ad as any)?.manual || competitorDone("ads")) && competitorDone("store"));
  const brandStage = data.stages.find(item => item.key === "brand");
  const needsResearch = tab === "brand" && !researchDone;
  const brandV2 = tab === "brand" && result?.brand_flow === "research_v2";
  // Etap 1 kreacji: kopie reklam konkurencji (kontroler). Starsze wyniki agenta zostają w siatce.
  const copyFlow = tab === "creatives" && (result?.creative_flow === "copy_v1" || (session?.input as any)?.options?.creative_flow === "copy_v1" || copyVideoProgress.length > 0 || !stage?.session_id && !result);
  const brandPending = ["creatives", "own"].includes(tab) && !!brandStage?.result?.approval && brandStage.result.approval.status !== "approved";
  // Kopie: licznik z tej samej listy co galeria; gdy czeka tylko ocena człowieka — „Do oceny”, bez „Wznów” i notki o niekompletnym etapie.
  const copies = tab === "creatives" && copyFlow ? copyItems(result, copyVideoProgress, recoveredCopies) : [];
  const expectedCopies = Number((session?.input as any)?.options?.adCount);
  const missingCopies = Number.isFinite(expectedCopies) && expectedCopies > copies.length + list(result?.skipped).length;
  // Ocena gotowych kopii nie może schować błędu, nierozliczonej operacji ani brakujących zamówionych kopii.
  const reviewOnly = !active && !session?.error && !unresolvedOperation && !missingCopies && ["partial", "completed"].includes(status) && copiesAwaitReview(copies);
  // Film kopii wstrzymany (zlecenie bez pliku, które już nie pracuje): stan mówi kafelek i „Wstrzymane” w nagłówku, akcją jest „Wznów”.
  const copyStopped = copyFlow && !active && copies.some(item => copyState(item) === "stopped");
  const startLabel = (tab === "research" ? (stage?.session_id ? "Research od nowa" : current.action) : tab === "creatives" && copyFlow ? `Skopiuj wybrane (${pickedAds.length})` : stage?.session_id && ["brand", "creatives"].includes(tab) ? "Wygeneruj nową wersję" : current.action)
    // Kopie konkurencji powstają dla każdego zaznaczonego kraju (po wznowieniu po zgubionej odpowiedzi — tylko dla tamtego).
    + (tab === "creatives" && !session?.can_restart_after_missing_response ? forCountries(selectedMarkets.length) : "");
  const track = trackOf({ ...data.product, stages: data.stages });
  const rawMessage = session?.message ?? stage?.message;
  const stageMessage = rawMessage ? progressText(rawMessage) : undefined;
  const stateOf = (key: TabKey) => track.find(block => block.key === TRACK_OF[key]);
  // Nagłówek mówi tylko, skąd jest produkt (i jego źródłowa reklama albo rolka); konkurent ma swoją kartę w zakładkach Konkurencji,
  // a nasza marka — w zakładce Marka.
  const ourName = ourBrand({ stages: data.stages }).name;
  const meta = <>{ORIGIN_LABELS[identity.origin]}{safeUrl(data.product.share_url) && <> · <ExternalLink href={data.product.share_url}>{identity.origin === "instagram" ? "rolka źródłowa" : "reklama źródłowa"}</ExternalLink></>}{ourName && <> · nasza marka: <b>{ourName}</b></>}</>;
  const otherProduct = selectedProduct?.original_is_different_product && !data.product.image_from_supplier;
  const count = tab === "ads" ? (materials?.files.length ? ` (${materials.files.length})` : "") : tab === "creatives" ? copyFlow ? (copies.length ? ` (${copies.length})` : "") : ` (${ownAds.length}/${sourceAds.length})` : "";
  const empty = (text: string) => <p className="pane-empty visual-empty">{text}</p>;
  const pilot = data.product.autopilot;
  // Uwagi strony (usunięty produkt, błąd akcji, błąd odświeżenia) — na górze lewego panelu każdej zakładki.
  const pageNotes = <>
    {data.product.deleted_at && <StatusNote tone="warning" title="Ten produkt jest usunięty" actions={<RestoreProduct productId={id} onDone={() => void refresh()} />}
      details="Nie ma go na liście produktów. Żeby dalej nad nim pracować, przywróć go.">{deletedLabel(data.product.deleted_at, data.product.delete_reason)}</StatusNote>}
    {error && <StatusNote tone="error" title="Nie udało się wykonać operacji">{error}</StatusNote>}
    {loadError && <StatusNote tone="error" title="Nie udało się odświeżyć widoku">{loadError}</StatusNote>}
    {pilot && !pilot.enabled && pilot.paused_reason && <StatusNote tone="warning" title={`Autopilot zatrzymany: ${pilot.paused_stage ? AUTOPILOT_LABELS[pilot.paused_stage] : "produkt"}`}
      details="Rozwiąż to w zakładce etapu i naciśnij ▶ Autopilot u góry — ruszy od tego miejsca."
      actions={<>{pilot.paused_stage && parentOf(tab) !== pilot.paused_stage && <button type="button" className="inline-action" onClick={() => chooseTab(pilot.paused_stage!)}>Przejdź do etapu</button>}
        <button type="button" className="inline-action" disabled={busy} onClick={() => void dismissAutopilot()}>Ukryj</button></>}>
      {humanReason(pilot.paused_reason)}
    </StatusNote>}
  </>;
  // Kopie konkurencji bez reklam konkurencji: zamiast przycisku
  // odsyłamy do własnych kreacji. Zrobione wcześniej kopie zostają widoczne.
  const nothingToCopy = tab === "creatives" && copyFlow && !sourceAds.length && !active && !list(result?.creatives).length;
  // Sklep konkurencji bez adresu nie ma czego pobrać (własny produkt odświeża wtedy tylko swoje zdjęcia i ofertę AliExpress).
  const storeWithoutUrl = tab === "store" && !identity.store.url;
  const showStart = !(tab === "research" && researchDone) && tab !== "own" && !nothingToCopy && !(storeWithoutUrl && identity.origin === "gethookd");
  const startDisabled = busy || !canStart || waitingForDetails || needsSupplier || needsCompetitor || needsResearch || brandPending || tab === "creatives" && !copyFlow && !sourceAds.length || tab === "creatives" && copyFlow && !pickedAds.length;
  const label = tab === "ads" && (materials?.files.length || materials?.links.length) ? "Szukaj ponownie" : tab === "store" ? (storeWithoutUrl ? "Pobierz zdjęcia produktu" : stage?.session_id && storePage?.state !== "none" ? "Pobierz stronę ponownie" : "Pobierz stronę sklepu")
    : tab === "supplier" && supplierReady ? "Szukaj dostawcy od nowa" : startLabel;
  const startButton = showStart && <Button size="sm" variant={(tab === "research" || tab === "supplier") && !!result ? "outline" : "default"} disabled={startDisabled} onClick={() => void run()}>{busy && <Loader2 className="animate-spin" />}{label}</Button>;
  // Zakładka z gotowym wynikiem, w której nowy przebieg to rzadka decyzja (AliExpress z wybraną ofertą, marka): start w „⋯”.
  const startInMenu = tab === "supplier" && supplierReady || brandV2;
  /**
   * Akcje etapu w każdej zakładce w jednym układzie: jedna główna
   * akcja na wierzchu, reszta w „⋯”. Główna: Zatrzymaj, gdy coś trwa; odbiór gotowych plików; wznowienie przerwanej pracy;
   * zatwierdzenie marki; start etapu.
   */
  const stopping = active || !!session?.provider_retry_at || retrying;
  // „Odbierz pobrane pliki” tylko przy prawdziwym eksporcie do odbioru — znalezione linki to nie pliki.
  const exported = list(result?.internet?.items).some(item => typeof item?.media_file === "string" && !!item.media_file && !list(item.media_asset_ids).length);
  const receiveFirst = tab === "ads" && !active && !!stage?.saved_internet_can_receive && exported;
  // Reklamy bez żadnego pobranego pliku: zamiast kilku notek, pustej ramki i raportu naraz — jedna notka z przyczyną i jedną akcją. Blokada logowania i błąd zlecenia zostają widoczne.
  const adsLinks = materials?.links ?? [];
  const igBlocked = tab === "ads" && result?.instagram_blocked?.message ? String(result.instagram_blocked.message) : null;
  const oldLogin = list(result?.internet?.limitations).some(item => /logowan|login/i.test(String(item)));
  // Kolejna paczka linków do pobrania (shared/competitor.ts nextDownloadBatch): nie ta sama pierwsza dziesiątka przy każdym kliknięciu.
  const download = downloadAction(adsLinks);
  const searchAgain = identity.origin !== "gethookd" && !identity.brand.name;
  const realIssue = issue && !retrying && issue.title !== "Ten etap nie jest jeszcze kompletny" ? issue : null;
  // Przerwane albo nieudane szukanie z możliwym wznowieniem zostaje przy zwykłym „Wznów” i opisie błędu.
  const adsAttention = tab === "ads" && !active && !receiveFirst && !!stage?.session_id && !materials?.files.length && (!canResume || ["partial", "completed"].includes(status)) ? {
    // Konkretny problem (brak marki w GetHookd, blokada dostępu, błąd) zostaje tytułem; ogólne „etap niekompletny” zastępuje opis stanu.
    title: igBlocked ? "Instagram wymaga zalogowania" : realIssue ? realIssue.title : adsLinks.length ? `${adsLinks.length} ${plural(adsLinks.length, "link", "linki", "linków")}, 0 pobranych plików` : "Brak materiałów konkurencji",
    text: igBlocked ?? (realIssue ? realIssue.description : adsLinks.length ? oldLogin ? "Poprzednie szukanie nie miało zalogowanego Instagrama, więc zapisało same linki." : "Szukanie zapisało linki, ale nie pobrało plików." : "Szukanie nie znalazło reklam ani filmów tego produktu."),
    action: !canStart ? null : searchAgain || igBlocked || !download
      ? { label: "Szukaj ponownie", run: () => void run() }
      : { label: download.label, run: () => void downloadLinks(download.urls) },
    details: [...(issue?.nextStep ? [issue.nextStep] : []), ...list(result?.internet?.limitations).map(String)].slice(0, 6),
  } : null;
  // Kopie: usunięcie próby chowa całą jej sesję (getStages pomija odrzucone), więc tylko gdy nie ma w niej gotowej kopii z plikiem.
  const dismissible = canResume && !unresolvedOperation && ["failed", "interrupted", "partial"].includes(status)
    && !(copyFlow && list(result?.creatives).some(item => typeof item?.asset_id === "string"));
  const extendable = (!canResume || tab === "own") && !active && !!session?.can_extend_budget;
  // Marka czekająca na zatwierdzenie: „Zatwierdź markę” to główna akcja, chyba że główną jest wznowienie — wtedy czeka w „⋯”.
  const approval = brandV2 && !active ? result?.approval?.status : undefined;
  const approvalLabel = status === "completed" ? approval : undefined;
  const approveFirst = approval === "pending" && !stopping && !receiveFirst && !canResume && !extendable;
  const primary = stopping ? <Button variant="outline" size="sm" disabled={busy || !session} onClick={() => void cancel()}><Square size={14} /> Zatrzymaj</Button>
    : adsAttention ? null
    : receiveFirst ? <Button size="sm" disabled={busy} onClick={() => void receiveSavedInternet()}>Odbierz pobrane pliki</Button>
    : canResume && !reviewOnly ? <Button size="sm" disabled={busy} onClick={() => void run(true)}>Wznów z zapisanych danych</Button>
    : extendable ? null
    : approveFirst ? <Button size="sm" disabled={busy} onClick={() => void approveBrand()}>{busy ? <Loader2 className="animate-spin" /> : <Check size={15} />}Zatwierdź markę</Button>
    : startInMenu ? null : startButton || null;
  const secondary = stopping ? [] : [
    approval === "pending" && !approveFirst && <button key="approve" type="button" className="more-menu-item" disabled={busy} onClick={() => void approveBrand()}>Zatwierdź markę</button>,
    (receiveFirst || canResume || extendable || startInMenu) && showStart && !adsAttention && <button key="start" type="button" className="more-menu-item" disabled={startDisabled} onClick={() => void run()}>{label}</button>,
    tab === "supplier" && supplierStage?.status === "partial" && !!supplierStage.session_id && <button key="saved" type="button" className="more-menu-item" disabled={busy} title="Ponownie sprawdza zapisane wyniki. Bez nowego wyszukiwania i kosztu AI." onClick={() => void reviewSavedSuppliers()}>Pokaż zapisane oferty</button>,
    tab === "store" && status === "partial" && !!stage?.session_id && <button key="saved-store" type="button" className="more-menu-item" disabled={busy} title="Sprawdza zapisane pliki. Bez ponownego pobierania i kosztu AI." onClick={() => void reviewSavedStore()}>Sprawdź zapisane materiały</button>,
    dismissible && !reviewOnly && <button key="dismiss" type="button" className="more-menu-item" disabled={busy} onClick={() => void dismissIssue()}>{copyFlow ? "Usuń wstrzymane kopiowanie" : "Usuń ten błąd"}</button>,
    tab === "research" && status === "completed" && researchDone && !researchRow?.outdated && <button key="redo" type="button" className="more-menu-item" disabled={busy} onClick={() => void redoResearch(true)}>Zrób research od nowa</button>,
  ].filter(Boolean);
  // Wariant produktu na nowych kopiach — tylko obok przycisku startu kopii: wznowienie kończy zapisane zlecenie w jego wariancie,
  // więc wybór obok „Wznów” sugerowałby zmianę, której nie ma.
  const copyColorPicker = tab === "creatives" && !active && showStart && !!startButton && primary === startButton && <CreativeColorPicker productId={id} value={copyColor} onChange={setCopyColor} allowMix disabled={busy} />;
  const moreMenu = secondary.length > 0 && <MoreMenu label="Więcej akcji etapu">{secondary}</MoreMenu>;
  // Wybór reklam do kopii obok startu kopii; przy gotowych kopiach zwinięty („Skopiuj kolejne reklamy”). Autopilot czeka na ten wybór
  // (bramka copy_pick) — „Bez kopii” pozwala mu iść dalej bez kopii.
  const pickOpen = tab === "creatives" && copyFlow && showStart && !stopping && !brandPending && !needsCompetitor && !needsSupplier && sourceAds.length > 0;
  const pickGate = tab === "creatives" && !!pilot?.enabled && pilot.gate === "copy_pick";
  const copiedAds = new Set(copies.map(item => String(item.source_ad_id)));
  const pickList = pickOpen && <CopyPick ads={sourceAds} picked={pickedAds} copied={copiedAds} disabled={busy} onChange={setCopyPick} />;
  const copyPicker = pickOpen && <>
    {pickGate && <StatusNote tone="info" title="Autopilot czeka na Twój wybór reklam do skopiowania"
      actions={<button type="button" className="inline-action" disabled={busy} onClick={() => void skipCopies()}>Bez kopii — autopilot idzie dalej</button>}>
      Zaznacz reklamy konkurencji, które kopiujemy, i kliknij „Skopiuj wybrane”. Kopie robią dokładnie te reklamy.
    </StatusNote>}
    {copies.length && !pickGate ? <details className="copy-pick-fold"><summary>Skopiuj kolejne reklamy{pickedAds.length ? ` · zaznaczone: ${pickedText(pickedAds.length)}` : ""}</summary>{pickList}</details> : pickList}
  </>;
  // Bez głównej akcji (np. gotowa oferta, zatwierdzona marka) samo „⋯” stoi w nagłówku obok stanu, bez pustego wiersza.
  const menuInHead = !primary && !(!stopping && extendable) && !copyColorPicker && !!moreMenu;
  const actionRow = !menuInHead && (primary || extendable || moreMenu || copyColorPicker) && <div className="stage-actions">
    {primary}
    {/* Film „Własnych” zatrzymany na własnym limicie: samo „Wznów” trafiłoby na ten sam limit. */}
    {!stopping && extendable && <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(true, true)}>Zwiększ limit o 10 USD i wznów</Button>}
    {copyColorPicker}
    {moreMenu}
  </div>;
  // Jedna krótka linia stanu pod nagłówkiem: co trwa albo co jest (szczegóły w treści zakładki).
  const fileCount = (n: number, video: number) => [n - video && `${n - video} ${plural(n - video, "obraz", "obrazy", "obrazów")}`, video && `${video} ${plural(video, "film", "filmy", "filmów")}`].filter(Boolean).join(" · ");
  const stageSummary = active ? (tab === "ads" || tab === "store" ? stageMessage : null)
    : tab === "ads" && materials && !adsAttention ? [materials.files.length ? `Pobrane: ${fileCount(materials.files.length, materials.files.filter(item => item.video).length)}` : "Brak pobranych plików",
      materials.links.length ? `${materials.links.length} ${plural(materials.links.length, "link", "linki", "linków")} bez pliku` : "",
      // Brak marki w GetHookd dotyczy tylko GetHookd (settleAds) — krótko, przy materiałach z innych źródeł.
      typeof result?.gethookd_missing === "string" ? result.gethookd_missing : ""].filter(Boolean).join(" · ")
    : tab === "store" && stage?.session_id ? [storePage?.state === "none" ? "Strona sklepu niepobrana" : storeMedia.length ? `${storePage?.homepage ? "Strona główna" : "Strona"}: ${fileCount(storeMedia.length, storeMedia.filter(item => item.video).length)}` : identity.store.url ? "Strona bez pobranych zdjęć" : "",
      productPhotos.length ? `zdjęcia produktu: ${productPhotos.length}` : ""].filter(Boolean).join(" · ") || null
    : null;
  // „Kopie konkurencji / Własne” na górze lewego panelu.
  const head = <>
    {parentOf(tab) === "creatives" && <div className="segmented product-subtabs" role="tablist" aria-label="Nasze reklamy">{creativeViews.map(view =>
      <button key={view.key} type="button" role="tab" aria-selected={tab === view.key} onClick={() => chooseTab(view.key)}>{view.short}</button>)}</div>}
    {MARKET_TABS.has(tab) && viewMarket && <MarketChips markets={data.product.markets ?? []} selected={selectedMarkets} current={viewMarket} onChoose={chooseMarket} />}
    {pageNotes}
    {/* „Częściowy wynik” reklam bez żadnego pobranego materiału był niezrozumiały: mówimy wprost, czego brakuje. */}
    <div className="stage-head"><h2>{current.label}{count}</h2><Status status={retrying ? "retrying" : status}
      label={tab === "supplier" && !active && offer?.blocked ? (otherVariantsInStock(selectedProduct) > 0 ? "Wariant niedostępny" : "Niedostępna") : tab === "supplier" && !active && offer?.status === "unconfirmed" ? "Nie potwierdzono" : adsAttention && status === "partial" ? "Bez plików" : copyStopped && status === "partial" ? (session?.provider_retry_at ? "Wznawia się" : copyRecovery && ["checking", "collecting"].includes(copyRecovery.state) ? "Sprawdzam" : "Wstrzymane") : reviewOnly ? "Do oceny" : approvalLabel === "pending" ? "Do zatwierdzenia" : approvalLabel === "approved" ? "Zatwierdzona"
        : tab === "store" && status === "completed" && storeGap ? (storePage?.state === "none" ? "Strona niepobrana" : "Bez podglądu") : undefined}
      tone={tab === "supplier" && !active && offer?.blocked ? "bad" : tab === "supplier" && !active && offer?.status === "unconfirmed" || approvalLabel === "pending" || reviewOnly || tab === "store" && status === "completed" && storeGap ? "warn" : undefined} />{menuInHead && moreMenu}</div>
    {stageSummary && <p className="stage-summary">{stageSummary}</p>}
    {actionRow}
    {copyPicker}
    {nothingToCopy && <StatusNote tone="info" title="Nie ma reklam konkurencji do skopiowania"
      actions={<button type="button" className="inline-action" onClick={() => chooseTab("own")}>Przejdź do własnych kreacji</button>} />}
    {needsCompetitor && !active && <StatusNote tone="info" title={identity.origin === "gethookd" ? "Najpierw pobierz reklamy i sklep konkurencji." : "Najpierw dodaj zdjęcie produktu."}
      actions={<button type="button" className="inline-action" onClick={() => chooseTab(identity.origin !== "gethookd" || competitorDone("ads") ? "store" : "ads")}>Przejdź do {identity.origin !== "gethookd" || competitorDone("ads") ? "sklepu" : "reklam"} konkurencji</button>} />}
    {needsSupplier && !active && <StatusNote tone="info" title={supplierStage && isRunning(supplierStage.status) ? "Trwa szukanie produktu na AliExpress." : "Najpierw znajdź produkt na AliExpress."}
      actions={<button type="button" className="inline-action" onClick={() => chooseTab("supplier")}>Przejdź do AliExpress</button>} />}
    {retryNote ? <StatusNote tone="running" title={retryNote.title}>{retryNote.text}</StatusNote>
      : copyRecovery && session && !active ? <CopyRecoveryNote sessionId={session.id} recovery={copyRecovery} onChanged={refresh} />
      : session?.provider_retry_at ? <StatusNote tone="running" title="Kopia czeka na doładowanie kredytów">Wznowi się sama; gotowe materiały zostają.</StatusNote>
      : adsAttention ? <StatusNote tone={igBlocked ? "error" : "warning"} title={adsAttention.title}
          actions={adsAttention.action ? <Button size="sm" disabled={busy} onClick={adsAttention.action.run}>{busy && <Loader2 className="animate-spin" />}{adsAttention.action.label}</Button> : undefined}
          details={adsAttention.details.length ? <ul>{adsAttention.details.map((item, i) => <li key={i}>{item}</li>)}</ul> : undefined}>{adsAttention.text}</StatusNote>
      : issue && recoveredCopies.length === 0 && !reviewOnly && !(copyStopped && issue.title === "Ten etap nie jest jeszcze kompletny") && <IssueNote issue={issue} />}
    {brandPending && <StatusNote tone="info" title="Najpierw zatwierdź markę w zakładce Marka.">{tab === "creatives" ? "Potem wybierzesz tu reklamy konkurencji do skopiowania." : undefined}</StatusNote>}
    {researchRow?.outdated && !(tab === "research" && active) && ["research", "brand", "own"].includes(tab) && <StatusNote tone="warning" title="Research nie opisuje produktu z AliExpress"
      details={<p>{researchRow.outdated} Research, marka i kreacje mają bazować na produkcie, który dostanie klient.</p>}
      actions={tab === "research" ? <><button type="button" className="inline-action" disabled={busy} onClick={() => void keepResearch()}>To ten sam produkt — zostaw research</button>
        <button type="button" className="inline-action" disabled={busy} onClick={() => void redoResearch()}>Zrób research od nowa z produktu AliExpress</button></>
        : <button type="button" className="inline-action" onClick={() => chooseTab("research")}>Przejdź do Research</button>}>
      {researchRow.outdated}
    </StatusNote>}
  </>;
  const panes = (side: ReactNode, main: ReactNode, mainLabel?: string, fill = false) => <Panes side={<>{head}{side}</>} mainLabel={mainLabel} fill={fill}>{main}</Panes>;
  let content: ReactNode;
  if (isOngoing(tab)) content = <div className="product-ongoing"><Suspense fallback={<Loading label="Wczytywanie…" />}>
    {tab === "campaign" ? <CampaignPanel productId={id} /> : tab === "sales" ? <SalesPage productId={id} /> : <StoreInbox call={storeBuilderCall} productId={id} />}
  </Suspense></div>;
  else if (tab === "page") content = <StoreTemplatePicker call={storeBuilderCall} products={[{id:data.product.id,name:data.product.name}]} initialProductId={id} sideTop={pageNotes} />;
  else if (tab === "ads") {
    const files = materials?.files ?? [], links = materials?.links ?? [], excluded = materials?.excluded ?? [];
    const searched = list(result?.competitor?.searched), limits = list(result?.internet?.limitations);
    content = panes(<>
      <CompetitorCard key={id} product={{ ...data.product, stages: data.stages }} productId={id} onChanged={() => void refresh()} />
      {!active && !identity.brand.gethookd_id && <BrandChoice productId={id} result={result} onChosen={() => void refresh()} />}
    </>,
    <div className="ads-materials">
      <div className="materials-head">
        <h3 className="pane-label">Pobrane{files.length ? ` · ${files.length}` : ""}</h3>
        {!adding && <Button size="sm" variant="outline" onClick={() => { setAdding(true); setAddNote(""); }}><Plus size={14} /> Dodaj reklamę</Button>}
      </div>
      {adding && <AddMaterial productId={id} onAdded={message => { setAdding(false); setAddNote(message); void refresh(); }} onClose={() => setAdding(false)} />}
      {addNote && <p className="side-text" role="status">{addNote}</p>}
      {files.length ? <MediaGrid items={files} label="Reklama" busy={busy} onExclude={item => void excludeAd(item.adId!, true)} onRemove={item => void removeMaterial(item.operatorId!)} />
        : active ? empty("Szukanie trwa — pobrane pliki pojawią się tutaj.") : !links.length && <p className="side-text">Brak pobranych plików. Dodaj reklamę albo szukaj ponownie.</p>}
      {/* Bez plików linki są treścią zakładki (rozwinięte); ich pobranie zleca notka po lewej, więc tu bez drugiego przycisku. */}
      <LinkList items={links} busy={busy || active} open={!files.length} onDownload={active || adsAttention ? undefined : urls => void downloadLinks(urls)} onRemove={item => void removeMaterial(item.operatorId!)} />
      {excluded.length > 0 && <details className="link-list">
        <summary>Nie pasują do produktu <span className="link-count">{excluded.length}</span></summary>
        <MediaGrid small items={excluded} label="Odrzucona reklama" busy={busy} onRestore={item => void excludeAd(item.adId!, false)} />
      </details>}
      {/* Sam opis („Pobrano reklamy produktu”) nie jest raportem; ograniczenia przy braku plików są w notce po lewej. */}
      {!adsAttention && (searched.length > 0 || limits.length > 0) && <details className="link-list">
        <summary>Szczegóły szukania</summary>
        {result?.summary && <p className="side-text">{String(result.summary)}</p>}
        {searched.length > 0 && <><h4>Sprawdzono</h4><ul>{searched.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></>}
        {limits.length > 0 && <><h4>Ograniczenia</h4><ul>{limits.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></>}
      </details>}
    </div>, "Reklamy konkurencji");
  }
  else if (tab === "store") {
    // Strona sklepu konkurencji (podgląd i jej media) i — u własnego produktu — zdjęcia produktu (Twoje i z AliExpress) osobno.
    const ownProduct = identity.origin !== "gethookd";
    content = panes(<CompetitorCard key={id} product={{ ...data.product, stages: data.stages }} productId={id} onChanged={() => void refresh()} />,
    <div className="store-merged" data-media-only={!storeUrl || undefined}>
      {storeUrl && <section className="store-merged-preview" aria-label="Podgląd sklepu">
        {storePreview ? <div className="visual-store-render" tabIndex={0} role="region" aria-label="Podgląd sklepu konkurencji"><img src={storePreview} alt={storePage?.homepage ? "Wyrenderowana strona główna sklepu konkurencji" : "Wyrenderowana strona produktu w sklepie konkurencji"} /></div>
          : empty(active ? "Przygotowywanie podglądu sklepu…" : stage?.session_id && storePage?.state === "none" ? "Strony sklepu jeszcze nie pobrano." : stage?.session_id ? "Podgląd sklepu nie jest gotowy." : "Pobierz stronę, aby zobaczyć jej podgląd i multimedia.")}
        {!storePreview && typeof result?.render_error === "string" && result.render_error && <details className="link-list" aria-label="Powód braku podglądu">
          <summary>Dlaczego podgląd nie powstał?</summary><p>{result.render_error}</p>
        </details>}
      </section>}
      <section className="store-merged-media" aria-label="Multimedia sklepu">
        {storeUrl && <><h3 className="pane-label">Ze strony konkurencji{storeMedia.length ? ` · ${storeMedia.length}` : ""}</h3>
          {storeMedia.length ? <MediaGrid small items={storeMedia} label="Materiał" /> : <p className="side-text">{active ? "Pobieranie zdjęć i filmów ze strony…" : stage?.session_id && storePage?.state !== "none" ? "Strona nie ma zapisanych zdjęć produktu." : "Zdjęcia i filmy pobiorą się razem ze stroną."}</p>}</>}
        {ownProduct && <><h3 className="pane-label">Zdjęcia produktu{productPhotos.length ? ` · ${productPhotos.length}` : ""}</h3>
          {productPhotos.length ? <MediaGrid small items={productPhotos} label="Zdjęcie produktu" /> : <p className="side-text">{active ? "Zapisywanie zdjęć produktu…" : "Brak zapisanych zdjęć produktu."}</p>}</>}
        {!storeUrl && !ownProduct && <p className="side-text">Brak adresu sklepu konkurencji.</p>}
      </section>
    </div>, "Sklep konkurencji", true);
  }
  else if (tab === "supplier") {
    // AliExpress: na wierzchu decyzje, wybrana oferta (zdjęcie, łączny koszt, dostawa, wariant) i własny link;
    // najlepsze oferty, opcje dostawy i przyjęte odstępstwa zwinięte.
    // Twój link z dodania produktu: krótki link i jedna akcja,
    // a gdy to ta sama aukcja co dotychczasowa oferta albo propozycja — wcale (to samo drugi raz).
    const myItem = myLink ? String(myLink).match(/\/item\/(\d+)/)?.[1] ?? null : null;
    const sameAsKnown = !!myItem && (String(supplierView?.product?.product_id ?? "") === myItem || list(supplierStage?.result?.proposals).some(p => String(p?.product_id) === myItem));
    const mine = !active && !supplier && myLink && !sameAsKnown && <div className="supplier-mine">
      <div><strong>Twój link z dodania produktu</strong><ExternalLink href={myLink}>Otwórz na AliExpress</ExternalLink>
        {session?.can_restart_after_missing_response && <span className="manual-hint">Poprzednie wyszukiwanie przerwało się bez odpowiedzi AI — zostawimy je, a jego koszt pozostanie niepotwierdzony.</span>}</div>
      <Button size="sm" disabled={busy} onClick={() => void checkAliLink(myLink)}>{busy && <Loader2 className="animate-spin" />}Ustaw jako dostawcę</Button>
    </div>;
    // „Inna oferta”: oddzielona kreską sekcja panelu z nagłówkiem i jednym wierszem pola.
    const paste = !active && <form className="supplier-link supplier-other" aria-label="Inna oferta z AliExpress" onSubmit={event => { event.preventDefault(); void checkAliLink(); }}>
      <div className="supplier-other-head"><h3 className="pane-label">{supplierReady ? "Inna oferta" : "Własny link"}</h3><span>AI sprawdzi tylko tę ofertę</span></div>
      <div className="supplier-other-row">
        <label><span className="sr-only">Link do oferty AliExpress</span><input type="url" inputMode="url" value={aliLink} onChange={event => setAliLink(event.target.value)} placeholder="https://www.aliexpress.com/item/…" /></label>
        <Button type="submit" size="sm" variant="outline" disabled={busy || !aliLink.trim()}>{busy && <Loader2 className="animate-spin" />}Sprawdź</Button>
      </div>
    </form>;
    // Dotychczasowa oferta, która zniknęła albo nie ma towaru (martwa aukcja nie może wyglądać jak żywa) — powód wprost.
    const previousState = !supplierReady && supplierView?.id === id && supplierView?.product?.ready ? offerState(supplierView.product) : null;
    const previousDead = !!previousState?.blocked;
    const previousOffer = !supplierReady && supplierView?.id===id && supplierView?.product?.ready && <section className="pane-section supplier-offer" aria-label="Dotychczasowa oferta" data-unavailable={previousDead || undefined}>
      <h3>Dotychczasowa oferta</h3><p className={previousDead ? "side-text text-warning" : "side-text"}>{previousDead ? ((previousState?.status === "unavailable" ? previousState.problem : previousState?.confirmed?.problem) ?? "Ta oferta jest niedostępna na AliExpress.") : "Pozostaje Twoim dostawcą, dopóki nie wybierzesz innej oferty."}</p>
      <p>Produkt {pln(supplierView.product.costs_pln?.product)} · dostawa {pln(supplierView.product.costs_pln?.shipping)} · razem <b>{pln(supplierView.product.costs_pln?.total)}</b></p>
      {/* Usunięta aukcja: link prowadzi do „produktu nie ma” — nie pokazujemy go. */}
      {(previousState?.status === "unavailable" ? previousState.reason : previousState?.confirmed?.reason) !== "offer_gone" && <ExternalLink href={aliExpressItemUrl(supplierView.product.product_id, supplierView.product.sku_id) ?? supplierView.product.url}>Otwórz dotychczasową ofertę</ExternalLink>}
    </section>;
    // Oferty z odrzuconych linków (wszystkie od obecnego wyboru) nie są na liście do wzięcia: przy powodzie całej aukcji żaden jej
    // wariant, przy powodzie wariantu tylko wskazany SKU (wariant z Chin tej samej aukcji zostaje).
    const proposals = !active && <SupplierProposals proposals={list(supplierStage?.result?.proposals).filter(p => !hiddenByLinkCheck(p, supplierLinkChecks(supplierStage?.result)))} busy={busy} onTake={takeProposal} onReject={p => void rejectProposal(p)} />;
    // Link prowadzi do wybranego SKU (nie do domyślnego wariantu strony); kraj dostawy AliExpress bierze z adresu konta.
    const offerUrl = aliExpressItemUrl(selectedProduct?.product_id, selectedProduct?.sku_id) ?? supplier?.url;
    const variantLabel = selectedProduct?.variant?.label ?? supplier?.variant ?? supplier?.selected_variant;
    // Oferta z linku, która odpadła, gdy dostawca już był (np. link do oferty z magazynu, który nie wysyła do kraju) — krótki powód
    // i „zostaje obecna” widoczne od razu (zawijane), pełne wyjaśnienie w „Szczegóły”. „Inna oferta” (jak sekcja wklejania), żeby
    // notki nad wybraną ofertą nie czytać jako zarzutu wobec obecnego dostawcy. Najnowsze sprawdzenie, przez dobę; przy niedostępnej
    // obecnej ofercie notka by jej przeczyła — wtedy jej nie ma.
    const linkChecks = supplierLinkChecks(supplierStage?.result);
    const check = linkChecks[0];
    const checkFresh = !!check?.checked_at && Date.now() - Date.parse(String(check.checked_at)) < 86_400_000;
    // Inny wariant tej samej aukcji co wybrana oferta — „Inny wariant”, żeby nie czytać notki jak zarzutu wobec obecnej oferty.
    const sameListing = !!check && String(check.product_id) === String(selectedProduct?.product_id ?? "");
    const checkGone = !!check && /aukcja zniknęła/.test(String(check.problem));
    // Link tylko kanoniczny (z numeru oferty i wariantu), bez linku do aukcji, której już nie ma.
    const checkUrl = check && !checkGone ? aliExpressItemUrl(check.product_id, check.sku_id) ?? undefined : undefined;
    const checkSummary = check ? linkCheckSummary(String(check.problem)) : "";
    const checkDetails = check && !checkGone ? linkCheckDetailsShown(String(check.problem)) : "";
    const checkNote = !active && check?.problem && checkFresh && !offer?.blocked && <StatusNote tone="info" className="status-note-wrap"
      title={sameListing ? "Inny wariant nie nadaje się do zamówienia — zostaje obecny" : "Inna oferta nie nadaje się do zamówienia — zostaje obecna"}
      actions={checkUrl ? <ExternalLink href={checkUrl}>{sameListing ? "Otwórz odrzucony wariant" : "Otwórz odrzuconą ofertę"}</ExternalLink> : undefined}
      details={checkDetails || undefined}>
      {/* Data i godzina sprawdzenia zawsze razem (twarde spacje). */}
      {`${checkSummary}${check.checked_at ? ` Sprawdzono\u00a0${when(check.checked_at).replace(/,\s*/, ",\u00a0")}.` : ""}`}</StatusNote>;
    content = panes(supplierReady && supplier ? <>
      {checkNote}
      <OfferAvailability product={selectedProduct} busy={busy} onRecheck={refreshOffer} onSearchAgain={showStart && !startDisabled && !active ? () => void run() : undefined} />
      {flags.length > 0 && !flagsAccepted && !offer?.blocked && <div className="supplier-caution supplier-decision" role="note" aria-label="Oferta wymaga akceptacji">
        <strong>Oferta wymaga akceptacji</strong>
        <details className="supplier-caution-details"><summary>Zobacz powody ({flags.length})</summary><ul>{flags.map((flag, i) => <li key={i}>{flag}</li>)}</ul></details>
        {supplierStage?.status === "completed" && supplierStage.session_id && <Button className="justify-self-start" size="sm" variant="outline" disabled={busy} onClick={() => void acceptFlags()}>Akceptuj ofertę</Button>}</div>}
      {selectedProduct?.part_warning && <StatusNote tone="warning" title="Sprawdź wariant">{selectedProduct.part_warning}</StatusNote>}
      <section className="pane-section supplier-offer visual-supplier" aria-label="Wybrana oferta">
        <div className="supplier-offer-head">
          {selectedProduct?.selected_image_asset_id && <img className="supplier-offer-image" src={thumbUrl(`/api/assets/${selectedProduct.selected_image_asset_id}`, 320)} alt="Faktycznie wybrany produkt AliExpress" />}
          <div><h3 title={selectedProduct?.details?.title ?? supplier.name}>{selectedProduct?.details?.title ?? supplier.name}</h3><span title={`Oferta ${selectedProduct?.product_id ?? ""}${variantLabel ? `, wariant „${variantLabel}”` : ""}. Kraj dostawy AliExpress bierze z adresu konta — sprawdzamy dostawę do Polski.`}><ExternalLink href={offerUrl}>Otwórz na AliExpress</ExternalLink></span></div>
        </div>
        {selectedProduct?.original_is_different_product && <p className="side-text">Podobny produkt o tym samym zastosowaniu. Oryginalne zdjęcie jest inspiracją.</p>}
        <dl className="side-facts">
          <div><dt>Łącznie</dt><dd className="big">{pln(selectedProduct?.costs_pln?.total)}</dd></div>
          <div><dt>Produkt</dt><dd>{pln(selectedProduct?.costs_pln?.product)}</dd></div>
          <div><dt>Dostawa</dt><dd>{pln(selectedProduct?.costs_pln?.shipping)}{offer?.blocked ? "" : <> · {offer?.delivery ? <span className={overDeliveryRule(offer.delivery) ? "text-warning" : undefined}>{deliveryText(offer.delivery)}</span> : "termin nieznany"}</>}</dd></div>
          <div><dt>Główny wariant</dt><dd>{variantLabel ?? "—"}{offer?.status === "available" && offer.sku?.stock != null && offer.sku.stock < LOW_STOCK && <> · <span className="text-warning">mało: {offer.sku.stock} szt.</span></>}</dd></div>
          <div><dt>Opinie</dt><dd><Reputation value={supplier.reputation ?? selectedProduct?.reputation} /></dd></div>
        </dl>
        <ShippingChoice product={selectedProduct} busy={busy} onChoose={chooseShipping} />
        {supplierView?.id===id&&supplierView?.error && <p role="alert" className="side-text">{supplierView.error}</p>}
        {offer?.status === "available" && <p className="side-text supplier-fresh" title={selectedProduct?.costs_pln ? `Kurs NBP z ${selectedProduct.costs_pln.effective_date}` : undefined}>{offer.at ? `Dostępność sprawdzona ${when(offer.at)}` : "Dostępność nie była jeszcze sprawdzana"} · <button type="button" className="inline-action" disabled={busy} onClick={() => void refreshOffer()}>Odśwież</button></p>}
      </section>
      {proposals}
      {offer?.blocked && <OtherSavedOffers offers={suppliers.filter(o => !hiddenByLinkCheck(o, supplierLinkChecks(supplierStage?.result)))} current={selectedProduct} busy={busy} onCheck={takeProposal} />}
      {flags.length > 0 && flagsAccepted && <Fold title="Przyjęte odstępstwa" count={flags.length}><ul className="supplier-accepted">{flags.map((flag, i) => <li key={i}>{flag}</li>)}</ul></Fold>}
      {paste}
    </> : <>
      {proposals}{previousOffer}
      {!active && !list(supplierStage?.result?.proposals).some(p => !p.rejected_at) && !previousOffer && !mine && stage?.session_id && <p className="side-text">Nie wybrano oferty.</p>}
      {mine}
      {paste}
    </>,
    supplier && selectedProduct ? <div className="supplier-media">
      {/* Jedno miejsce na warianty: główny wariant i warianty w sklepie, potem zdjęcia oferty. */}
      {!active && <VariantsPanel productId={id} product={selectedProduct} currentSku={supplier.sku_id} costs={selectedProduct?.costs_pln} refresh={`${supplier.sku_id}:${stage?.updated_at ?? ""}`}
        busy={busy} onPick={(sku, name) => void checkAliLink(`${String(supplier.url).split("?")[0]}?skuId=${sku}`, name)} />}
      <AliExpressGallery product={selectedProduct} />
    </div> : empty(supplier ? "Oferta nie ma zapisanych zdjęć." : "Zdjęcia i warianty oferty pojawią się po wyborze dostawcy."), "Zdjęcia i warianty oferty");
  }
  else if (tab === "research") content = needsSupplier && !result && !active ? panes(null, empty("Research ruszy po wyborze produktu z AliExpress."), "Research")
    : <ResearchView sideTop={head} productId={id} singleSession={(session?.input as any)?.options?.research_flow === "single_v2" || result?.research_version === 2} result={result ?? (researchDone || undefined)} step={Number(session?.step ?? 0)} running={active} message={stageMessage} screens={!needsSupplier} />;
  else if (tab === "brand") {
    if (brandV2) content = <BrandView sideTop={<>{head}{active && <p className="research-message">{stageMessage ?? brandChangeText((session?.input as any)?.options?.change, status)}</p>}</>} result={result} assets={allAssets} active={active} busy={busy} onChange={change => void changeBrand(change)} />;
    else if (needsResearch && !stage?.session_id && !result) content = panes(null, empty("Marka powstaje z researchu. Kliknij „Zrób research” w zakładce Research — po researchu marka zrobi się sama."), "Marka");
    else content = panes(<div className="visual-brand pane-section">
        {active && <p className="research-message">{stageMessage ?? "Przygotowywanie marki…"}</p>}
        {result?.name && <h3>{String(result.name)}</h3>}
        {brandColors(result?.colors).length > 0 && <div className="visual-brand-colors">{brandColors(result?.colors).map((color, index) => <span key={index}><i style={{ backgroundColor: color.hex }} />{color.hex.toUpperCase()}</span>)}</div>}
        {brandTypography(result?.typography) && <p className="side-text">Krój: {brandTypography(result?.typography)}</p>}
        {!result && <p className="side-text">{logo ? "Logo jest zapisane. Marka czeka na dokończenie." : active ? brandChangeText((session?.input as any)?.options?.change, status) : "Brak gotowej marki."}</p>}
      </div>,
      (logoMark || logo) ? <div className="visual-brand-logos">
        {logoMark && <figure><img src={assetUrl(logoMark)} alt="Znak naszej marki" /><figcaption>Znak</figcaption></figure>}
        {logo && <figure><img src={assetUrl(logo)} alt="Logo naszej marki z nazwą" /><figcaption>{logoMark ? "Znak z nazwą" : "Logo"}</figcaption></figure>}
      </div> : empty(active ? "Logo pojawi się tutaj, gdy będzie gotowe." : "Brak logo."), "Logo");
  }
  else if (tab === "own") content = researchDone && !brandPending && !needsSupplier && brandStage?.result
    ? <OwnCreatives sideTop={head} productId={id} market={viewMarket} active={active} updatedAt={stage?.updated_at} result={result} message={stageMessage} onStarted={() => void refresh()}
        job={active && session?.stage === "own" ? { sessionId: session.id, own: (session.input as any)?.options?.own ?? null } : null} />
    : panes(null, empty(needsSupplier ? "Własne kreacje ruszą po wyborze produktu z AliExpress." : !researchDone ? "Własne kreacje powstają z researchu i marki. Zacznij od researchu w zakładce Research."
      : brandPending ? "Własne kreacje ruszą po zatwierdzeniu marki." : "Najpierw przygotuj i zatwierdź markę w zakładce Marka."), "Własne kreacje");
  else content = copyFlow ? <CopyCreatives sideTop={head} result={result} progress={copyVideoProgress} recovered={recoveredCopies} running={active} message={stageMessage} productId={id} onRecovered={() => void refresh()} onMoreStarted={() => chooseTab("own")} />
    : panes(null, [...ownAds, ...awaitingReview].length ? <MediaGrid items={[...ownAds, ...awaitingReview]} label="Reklama" /> : empty(active ? "Przygotowywanie materiałów…" : "Brak gotowych materiałów."), "Nasze reklamy");
  return <div className="workspace product-page">
    <header className="product-bar">
      <button type="button" className="icon-button" onClick={onBack} aria-label="Zamknij produkt" title="Zamknij produkt i wróć do listy"><X size={18} /></button>
      {productImage && <img className="product-bar-image" src={thumbUrl(productImage, 96)} alt={data.product.name} title={otherProduct ? "Oryginalne zdjęcie przedstawia inny produkt. Sklep przedstawia wybrany produkt AliExpress." : undefined} />}
      <div className="product-bar-title"><h1 title={data.product.name}>{data.product.name}</h1><p>{meta}{otherProduct ? " · inny produkt — inspiracja" : ""}</p></div>
      <ProductMarkets productId={id} markets={data.product.markets} onChanged={refresh} onOpen={(next, market) => { if (market && MARKET_TABS.has(next)) chooseMarket(market); chooseTab(next); }} />
      <AutopilotButton product={{ ...data.product, stages: data.stages }} onChanged={() => void refresh()} onOpenTab={next => chooseTab(tabKey(next))} />
      {!data.product.deleted_at && <MoreMenu label="Akcje produktu"><DeleteProduct productId={id} productName={data.product.name} onDone={onBack} /></MoreMenu>}
    </header>
    <div className="stage-bar">
      <nav className="stage-nav" aria-label="Produkt">{groups.map(group => <div className="stage-nav-group" role="group" aria-label={group.label} key={group.label}>
        <span className="stage-nav-label" aria-hidden="true">{group.label}</span>
        {group.tabs.map(item => { const state = item.key === "store" && storeGap ? { state: "attention" as const, note: storeGap } : stateOf(item.key); return <button key={item.key} aria-label={item.label} title={state ? `${item.label}: ${state.note}` : item.label} aria-current={parentOf(tab) === item.key ? "page" : undefined} onClick={() => chooseTab(item.key)}>{item.short}<StageStateIcon state={state?.state} /></button>; })}
      </div>)}
      <div className="stage-nav-group" role="group" aria-label="Na rynku">
        <span className="stage-nav-label" aria-hidden="true">Na rynku</span>
        {ongoing.map(item => { const state = stateOf(item.key), n = summary?.id === id ? (item.key === "sales" ? summary.orders : item.key === "mail" ? summary.unread : 0) : 0;
          const note = state?.note ?? (n ? item.key === "sales" ? `zamówienia: ${n}` : `nieprzeczytane: ${n}` : "");
          return <button key={item.key} aria-label={item.label} title={note ? `${item.label}: ${note}` : item.label} aria-current={tab === item.key ? "page" : undefined} onClick={() => chooseTab(item.key)}>
            {item.short}{item.key === "campaign" ? <StageStateIcon state={state?.state} /> : n > 0 && <small className="tab-count" data-tone={item.key === "mail" ? "new" : undefined}>{n}</small>}</button>; })}
      </div></nav>
    </div>
    {content}
  </div>;
}
