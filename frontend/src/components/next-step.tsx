import { useState, type ReactNode } from "react";
import { Check, Loader2, Play, RotateCcw, Search, Sparkles } from "lucide-react";
import { api, errorText, fileUrl, isRunning, requestId } from "../lib/api";
import { autoRetrying } from "../lib/auto-retry";
import { NO_COMPETITOR } from "../lib/issues";
import type { Product, StageKey } from "../lib/types";
import { STORE_WAIT, trackOf } from "../lib/pipeline";
import { paletteColors } from "../lib/palette";
import { confirmGeneration } from "../lib/generation";
import { approveBrandSpec, extendBudgetSpec, stageStartSpec, supplierLinkSpec } from "./stage-confirm";
import { currentMarketIds } from "../lib/market";
import { offerState, otherVariantsInStock } from "../../../shared/offer-availability";

// „Następny krok” na karcie produktu: to, co czeka na Ciebie —
// zatwierdzenie marki, wznowienie etapu, szukanie dostawcy, research albo marka — robisz z listy,
// bez wchodzenia w produkt i szukania zakładki.
export type NextStep = {
  kind: "approve_brand" | "resume" | "start" | "competitor" | "open" | "facebook" | "campaign";
  stage: StageKey;
  label: string;
  tone: "bad" | "warn" | "info";
  tab: string;
  sessionId?: string;
  /** Link do AliExpress podany przy dodaniu produktu: dostawca to ta oferta, bez szukania. */
  link?: string;
  /** Wznowienie blokuje limit kosztu — przycisk podnosi go o 10 USD (decyzja operatorki). */
  extendBudget?: boolean;
  /** Napis przycisku kroku w panelu kampanii, gdy nie jest to start kampanii (np. „Otwórz”). */
  action?: string;
};
/** Link do AliExpress wpisany przy „Dodaj własny produkt” (z wariantem, jeśli był w linku). */
export function operatorLink(product: Pick<Product, "ad">): string | null {
  const a = (product.ad as any)?.aliexpress;
  if (!a?.product_id || typeof a.url !== "string") return null;
  return typeof a.link === "string" && a.link ? a.link : a.sku_id ? `${a.url}?skuId=${a.sku_id}` : a.url;
}
const NAMES: Partial<Record<StageKey, string>> = { ads: "Reklamy konkurencji", store: "Sklep konkurencji", supplier: "Dostawca z AliExpress", research: "Research", brand: "Marka", media: "Multimedia", creatives: "Kopie reklam", own: "Własne kreacje" };
const TABS: Partial<Record<StageKey, string>> = { creatives: "creatives", own: "own" };
/** Nazwy zakładek produktu, do których prowadzi krok. */
const TAB_NAMES: Record<string, string> = { page: "Nasz sklep", campaign: "Kampania", campaigns: "Kampanie", supplier: "AliExpress", research: "Research", brand: "Marka", ads: "Reklamy konkurencji", store: "Sklep konkurencji", creatives: "Kopie reklam", own: "Własne kreacje", media: "Multimedia" };
const STUCK = ["failed", "interrupted", "blocked"];

type StepSource = Pick<Product, "stages" | "deleted_at"> & Partial<Pick<Product, "ad" | "store_status" | "store_ready" | "store_sale_stage" | "store_build_mode" | "store_operator_wait" | "store_system_wait" | "facebook_status" | "facebook_error" | "facebook_queue" | "facebook_promotion" | "campaign_status" | "campaign_id" | "campaign_waiting">>;
const steps = new WeakMap<object, NextStep | null>();
/** Następny krok liczony raz na obiekt produktu (jak ścieżka w pipeline.ts). */
export function nextStepOf(product: StepSource): NextStep | null {
  if (!steps.has(product)) steps.set(product, computeNextStep(product));
  return steps.get(product)!;
}
function computeNextStep(product: StepSource): NextStep | null {
  if (product.deleted_at) return null;
  const stage = (key: StageKey) => product.stages?.find(item => item.key === key);
  // Etap, który panel sam ponowi (auto-recovery), traktujemy jak trwający: to nie jest krok dla operatorki.
  const running = (key: StageKey) => isRunning(stage(key)?.status) || autoRetrying(stage(key));
  const brand = stage("brand");
  if (brand?.status === "completed" && brand.result?.approval?.status === "pending" && brand.session_id)
    return { kind: "approve_brand", stage: "brand", label: "Marka czeka na zatwierdzenie", tone: "warn", tab: "brand", sessionId: brand.session_id };
  const research = stage("research");
  const researchDone = research?.status === "completed" || !!research?.completed_result;
  // Własny produkt i produkt z Instagrama: reklamy konkurencji są dodatkiem (do kopii reklam) — nie wyprzedzają AliExpress,
  // researchu ani marki; po nich podpowiadamy markę konkurencji jak dotąd.
  const mainDone = stage("supplier")?.status === "completed" && stage("supplier")?.result?.selected_product?.ready === true && researchDone && !!brand?.result;
  const own = !!(product.ad as any)?.manual && !mainDone;
  const stuck = (["supplier", "research", "brand", "ads", "store", "creatives", "own", "media"] as StageKey[]).map(stage)
    .find(item => item?.session_id && STUCK.includes(item.status) && !autoRetrying(item) && !(item.key === "research" && researchDone) && !(own && item.key === "ads"));
  // Reklamy bez marki konkurencji: wznowienie skończy się tym samym — trzeba ją wpisać w zakładce.
  if (stuck?.key === "ads" && NO_COMPETITOR.test(stuck.message ?? "")) return { kind: "competitor", stage: "ads", label: "Wpisz markę konkurencji", tone: "warn", tab: "ads" };
  if (stuck && /limit rezerw kosztu|limit budżetu/i.test(stuck.message ?? ""))
    return { kind: "resume", stage: stuck.key, label: `${NAMES[stuck.key] ?? stuck.key}: limit kosztu`, tone: "warn", tab: TABS[stuck.key] ?? stuck.key, sessionId: stuck.session_id, extendBudget: true };
  if (stuck) return { kind: "resume", stage: stuck.key, label: `${NAMES[stuck.key] ?? stuck.key}: ${stuck.status === "failed" ? "błąd" : "przerwane"}`, tone: stuck.status === "failed" ? "bad" : "warn", tab: TABS[stuck.key] ?? stuck.key, sessionId: stuck.session_id };
  // Panel znalazł marki reklamujące podobny produkt — operatorka wybiera jedną.
  const ads = stage("ads");
  if (!own && ads && !isRunning(ads.status) && Array.isArray(ads.result?.brand_candidates) && ads.result.brand_candidates.length)
    return { kind: "competitor", stage: "ads", label: "Wybierz markę konkurencji", tone: "warn", tab: "ads" };
  const supplier = stage("supplier");
  const supplierReady = supplier?.status === "completed" && supplier.result?.selected_product?.ready === true;
  if (!supplierReady) {
    if (running("supplier")) return null;
    if (supplier?.status === "partial" && supplier.session_id) return { kind: "resume", stage: "supplier", label: "Dostawca: nie potwierdzono oferty", tone: "warn", tab: "supplier", sessionId: supplier.session_id };
    const link = operatorLink(product);
    if (link) return { kind: "start", stage: "supplier", label: "Następny krok: dostawca z Twojego linku", tone: "info", tab: "supplier", link };
    return { kind: "start", stage: "supplier", label: "Następny krok: AliExpress", tone: "info", tab: "supplier" };
  }
  // Wybrana oferta potwierdzona jako niedostępna: bez innej oferty nic dalej się nie sprzeda (publikacja i kampania stoją).
  if (offerState(supplier!.result!.selected_product)?.blocked) return { kind: "open", stage: "supplier", label: otherVariantsInStock(supplier!.result!.selected_product) > 0 ? "AliExpress: główny wariant niedostępny — wybierz inny" : "AliExpress: oferta niedostępna — wybierz inną", tone: "bad", tab: "supplier" };
  if (!researchDone) {
    if (running("research")) return null;
    if (research?.status === "partial" && research.session_id) return { kind: "resume", stage: "research", label: "Research wymaga uwagi", tone: "warn", tab: "research", sessionId: research.session_id };
    return { kind: "start", stage: "research", label: "Następny krok: research", tone: "info", tab: "research" };
  }
  if (!brand?.result && !running("brand")) return { kind: "start", stage: "brand", label: "Następny krok: marka", tone: "info", tab: "brand" };
  // Dalej ścieżka do kampanii.
  const track = trackOf(product), block = (key: string) => track.find(item => item.key === key);
  if (block("page")?.state === "attention") return { kind: "open", stage: "page", label: product.store_operator_wait && !product.store_ready ? `Sklep ${STORE_WAIT[product.store_operator_wait]}` : "Sklep czeka na publikację", tone: "warn", tab: "page" };
  if (block("facebook")?.state === "error") return { kind: "facebook", stage: "page", label: "Strona FB: nie założona", tone: "bad", tab: "campaign" };
  // Panel kampanii produktu: Strona marki to krok przed kampanią — także jej dostęp do reklam.
  if (product.facebook_status === "ready" && product.facebook_promotion === "ABSENT") return { kind: "campaign", stage: "page", label: "Strona FB: bez dostępu do reklam", tone: "warn", tab: "campaign", action: "Otwórz" };
  if (block("facebook")?.state === "todo" && block("campaign")?.state === "locked" && !product.campaign_status) return { kind: "campaign", stage: "page", label: "Następny krok: Strona marki", tone: "info", tab: "campaign", action: "Otwórz" };
  if (block("campaign")?.state === "error") return { kind: "campaign", stage: "page", label: `Kampania: ${block("campaign")!.note}`, tone: "bad", tab: "campaign" };
  // Utworzona wstrzymana uruchamia się „Wznów” w monitoringu panelu kampanii, nie nowym startem.
  // Jedna nazwa: w panelu start to „Uruchom kampanię” (dawniej „▶ Wznów” w Wynikach — zostaje tylko bez finału, z własną podpowiedzią w panelu).
  if (block("campaign")?.state === "attention" && product.campaign_waiting) return { kind: "campaign", stage: "page", label: "Kampania gotowa do uruchomienia", tone: "info", tab: "campaign", action: "Otwórz" };
  if (block("campaign")?.state === "attention") return { kind: "campaign", stage: "page", label: "Następny krok: uruchom kampanię", tone: "info", tab: "campaign" };
  return null;
}
const TONE_RANK = { bad: 0, warn: 1, info: 2 } as const;
/** Najpierw błędy, potem decyzje (np. marka), potem kolejne kroki — w każdej grupie dotychczasowa kolejność. */
export function sortByNextStep<T extends StepSource>(list: T[]): T[] {
  const rank = (product: T) => { const step = nextStepOf(product); return step ? TONE_RANK[step.tone] : 3; };
  return list.map((product, index) => ({ product, index, rank: rank(product) })).sort((a, b) => a.rank - b.rank || a.index - b.index).map(item => item.product);
}

/**
 * Przycisk następnego kroku, który robi coś od razu: zatwierdza markę, wznawia, startuje etap, ponawia Stronę albo otwiera
 * panel kampanii. Na liście stoi w kolumnie „Akcja”; przejście do zakładki produktu to klik w wiersz (bez
 * osobnych „Otwórz”). Karta w „Szukaj z AI” podaje onOpen i ma też przejścia do zakładek.
 */
export function StepAction({ product, onOpen, onChanged }: { product: Product; onOpen?: (id: string, tab?: string) => void; onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const step = nextStepOf(product);
  if (!step) return null;
  const act = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true); setError("");
    try { await fn(); setDone(message); onChanged?.(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const start = async () => {
    const key = `stage:${product.id}:${step.stage}:${step.link ?? "pending"}`;
    // Ten sam opis skutków co przycisk etapu w produkcie.
    if (!(await confirmGeneration(step.link ? supplierLinkSpec() : stageStartSpec({ stage: step.stage as any, again: false, manual: !!(product as any).ad?.manual || !!(product as any).evidence?.manual })))) return;
    return act(async () => { await api(`/api/products/${product.id}/stages/${step.stage}/start`, { request_id: requestId(key), ...(step.stage === "research" ? { then_brand: true } : {}), ...(step.link ? { supplier_url: step.link } : {}) }); sessionStorage.removeItem(key); },
      step.link ? "Sprawdzam ofertę z Twojego linku." : step.stage === "supplier" ? "Szukanie dostawcy ruszyło." : step.stage === "research" ? "Research ruszył — marka powstanie po nim sama." : "Marka powstaje.");
  };
  // Strona FB i kampania mają ekran „Nowa kampania” produktu, nie zakładkę w produkcie.
  const launch = () => { window.location.hash = step.tab === "campaigns" ? "/campaigns" : `/campaigns/new/${product.id}`; };
  const open = () => onOpen?.(product.id, step.tab);
  if (done) return <span className="next-step-done"><Check size={13} /> {done}</span>;
  const icon = (fallback: ReactNode) => busy ? <Loader2 className="animate-spin" size={13} /> : fallback;
  const approve = async () => {
    const brand = product.stages?.find(item => item.key === "brand")?.result;
    if (!(await confirmGeneration(approveBrandSpec({ name: brand?.name ? String(brand.name) : undefined, markets: currentMarketIds() })))) return;
    return act(() => api(`/api/products/${product.id}/brand/approve`, { session_id: step.sessionId }), "Marka zatwierdzona.");
  };
  const resume = async () => {
    if (step.extendBudget && !(await confirmGeneration(extendBudgetSpec()))) return;
    return act(() => api(`/api/sessions/${step.sessionId}/resume`, step.extendBudget ? { extend_budget: true } : {}), step.extendBudget ? "Limit zwiększony o 10 USD, wznowiono." : "Wznowiono.");
  };
  const button = step.kind === "approve_brand" ? <button type="button" className="inline-action" disabled={busy} onClick={() => void approve()}>{icon(<Check size={13} />)} Zatwierdź markę</button>
    : step.kind === "resume" ? <button type="button" className="inline-action" disabled={busy} title={step.extendBudget ? "Podnosi limit kosztu etapu o 10 USD i wznawia pracę z zapisanych danych" : undefined} onClick={() => void resume()}>{icon(<RotateCcw size={13} />)} {step.extendBudget ? "Zwiększ limit o 10 USD i wznów" : "Wznów"}</button>
    : step.kind === "start" ? <button type="button" className="inline-action" disabled={busy} onClick={() => void start()}>{icon(step.stage === "supplier" ? <Search size={13} /> : step.stage === "research" ? <Sparkles size={13} /> : <Play size={13} />)} {step.link ? "Potwierdź dostawcę" : step.stage === "supplier" ? "Znajdź dostawcę" : step.stage === "research" ? "Zrób research" : "Stwórz markę"}</button>
    : step.kind === "facebook" ? <button type="button" className="inline-action" disabled={busy} onClick={() => void act(() => api("/api/meta/facebook-page", { productId: product.id }), "Strona wróciła do kolejki.")}>{icon(<RotateCcw size={13} />)} Spróbuj ponownie</button>
    : step.kind === "campaign" ? <button type="button" className="inline-action" onClick={launch}><Play size={13} /> {step.tone === "bad" ? "Zobacz kampanię" : step.action ? "Panel kampanii" : "Uruchom kampanię"}</button>
    : onOpen && step.kind === "competitor" ? <button type="button" className="inline-action" onClick={open}><Search size={13} /> {step.label.startsWith("Wybierz") ? "Wybierz markę" : "Wpisz markę"}</button>
    : onOpen && step.kind === "open" ? <button type="button" className="inline-action" onClick={open}><Play size={13} /> Otwórz</button>
    : null;
  if (!button) return null;
  return <span className="next-step-actions">{button}{error && <span className="next-step-error" role="alert">{error}</span>}</span>;
}

export function NextStepBox({ product, onOpen, onChanged, tone }: {
  product: Product; onOpen: (id: string, tab?: string) => void; onChanged?: () => void;
  /** Kolor stanu z listy: błąd albo „czeka na Ciebie”, ten sam co filtr. */
  tone?: NextStep["tone"];
}) {
  const step = nextStepOf(product);
  if (!step) return null;
  const brand = step.kind === "approve_brand" ? product.stages?.find(item => item.key === "brand")?.result : null;
  const logo = brand?.logo_asset_id ? fileUrl(`/api/assets/${brand.logo_asset_id}`) : undefined;
  // Kolory, które odróżniają markę, na początku (wcześniej kropki pokazywały tło i tekst — każda marka wyglądała tak samo).
  const palette = brand?.palette && typeof brand.palette === "object" ? paletteColors(brand.palette as Record<string, string>).map(([, hex]) => hex).slice(0, 5) : [];
  const tabName = TAB_NAMES[step.tab] ?? "etap";
  const open = () => step.tab === "campaign" || step.tab === "campaigns" ? void (window.location.hash = step.tab === "campaigns" ? "/campaigns" : `/campaigns/new/${product.id}`) : onOpen(product.id, step.tab);
  // Jedna linia: stan jako link do zakładki i jedna mała akcja obok, bez dużej skrzynki.
  return <section className="next-step" data-tone={tone ?? step.tone} aria-label={`Następny krok: ${step.label}`}>
    <button type="button" className="next-step-title" title={`Otwórz zakładkę ${tabName} w tym produkcie`} onClick={open}><i aria-hidden />{step.label}</button>
    {brand && <span className="next-step-brand">
      {logo && <img src={logo} alt={`Logo marki ${brand.name ?? ""}`} />}
      <b>{String(brand.name ?? "")}</b>{palette.length > 0 && <span className="next-step-palette">{palette.map((hex, index) => <i key={index} style={{ backgroundColor: hex }} />)}</span>}
    </span>}
    <StepAction product={product} onOpen={onOpen} onChanged={onChanged} />
  </section>;
}
