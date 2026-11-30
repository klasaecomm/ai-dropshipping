import { isRunning } from "./api";
import { autoRetrying } from "./auto-retry";
import { NO_COMPETITOR } from "./issues";
import type { Product, Stage, StageKey } from "./types";
import { offerState, otherVariantsInStock } from "../../../shared/offer-availability";

// Ścieżka produktu: konkurencja → AliExpress → nasze etapy w kolejności zależności.
// Wszystko liczymy z danych, które lista produktów już pobiera (etapy z wynikami, stan sklepu, Strony i kampanii).
// Etapy i statusy osobno (etap w toku ma podetapy, a ostatnie kroki to Strona i kampania): ścieżka kończy się Stroną FB i kampanią, „w toku” ma
// podetap w opisie (np. „1/3 wygląd: odbiór”), a ptaszek „Gotowy do kampanii” jest filtrem, nie etapem.
// Kolejność zależności: sklep (własna domena, kasa live, piksel) → Strona marki (dostaje
// adres sklepu; gotowa = założona, uzupełniona i udostępniona do reklam) → kampania (wymaga obu) → działa (monitoring w panelu).
export type TrackKey = "ads" | "store" | "supplier" | "research" | "brand" | "creatives" | "page" | "facebook" | "campaign";
export type TrackState = "done" | "running" | "error" | "attention" | "todo" | "locked";
export type PathStage = "competition" | "supplier" | "research" | "brand" | "creatives" | "store" | "facebook" | "campaign" | "live";
export type TrackBlock = { key: TrackKey; label: string; stage: PathStage; tab: string; state: TrackState; note: string };

export const PATH: { key: PathStage; label: string }[] = [
  { key: "competition", label: "Konkurencja" },
  { key: "supplier", label: "AliExpress" },
  { key: "research", label: "Research" },
  { key: "brand", label: "Marka" },
  { key: "creatives", label: "Reklamy" },
  { key: "store", label: "Sklep" },
  { key: "facebook", label: "Strona FB" },
  { key: "campaign", label: "Kampania" },
  { key: "live", label: "Działa" },
];
const BLOCKS: { key: TrackKey; label: string; stage: PathStage; tab: string }[] = [
  { key: "ads", label: "Reklamy konkurencji", stage: "competition", tab: "ads" },
  { key: "store", label: "Sklep konkurencji", stage: "competition", tab: "store" },
  { key: "supplier", label: "AliExpress", stage: "supplier", tab: "supplier" },
  { key: "research", label: "Research", stage: "research", tab: "research" },
  { key: "brand", label: "Marka", stage: "brand", tab: "brand" },
  { key: "creatives", label: "Nasze reklamy", stage: "creatives", tab: "creatives" },
  { key: "page", label: "Nasz sklep", stage: "store", tab: "page" },
  // Strona FB i kampania: zakładka Kampania produktu (#/products/<produkt>/campaign; dawne #/campaigns/new/<produkt> tam prowadzi).
  { key: "facebook", label: "Strona FB", stage: "facebook", tab: "campaign" },
  { key: "campaign", label: "Kampania", stage: "campaign", tab: "campaign" },
];
export const STATE_LABELS: Record<TrackState, string> = {
  done: "gotowe", running: "w toku", error: "błąd", attention: "wymaga decyzji", todo: "do zrobienia", locked: "czeka na poprzedni etap",
};
const STUCK = ["failed", "interrupted", "blocked"];
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const hasResult = (stage?: Stage) => !!stage && (stage.status === "completed" || !!stage.completed_result);

type Source = Pick<Product, "stages"> & Partial<Pick<Product, "ad" | "store_status" | "store_ready" | "store_sale_stage" | "store_offer_drift" | "store_operator_wait" | "store_system_wait" | "store_build_mode" | "created_at" | "autopilot" | "campaign_ready_at"
  | "facebook_status" | "facebook_error" | "facebook_queue" | "facebook_promotion" | "campaign_status" | "campaign_id" | "campaign_waiting" | "campaign_starting">>;
/** Etapy autopilota (▶ „Start”) w kolejności — także nasze reklamy i nasz sklep (Strona FB i kampania idą po publikacji). */
export const AUTOPILOT_KEYS: TrackKey[] = ["ads", "store", "supplier", "research", "brand", "creatives", "page"];

const clock = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";
/** Podetap etapu w toku: komunikat sesji („Czeka w kolejce na maszynę AI”, „AI pracuje”…), krótko. */
const progress = (stage?: Stage) => { const text = (stage?.message ?? "").replace(/\s+/g, " ").trim(); return text ? `w toku: ${text.length > 70 ? text.slice(0, 69) + "…" : text}` : "w toku"; };
/** Stan jednego etapu z ostatniej sesji: trwa, stanął, czeka na decyzję albo jest gotowy. */
function simple(stage: Stage | undefined, done: boolean, attention?: string): [TrackState, string] {
  if (isRunning(stage?.status)) return ["running", stage?.status === "queued" ? "w kolejce" : progress(stage)];
  // Panel sam ponowi etap po chwilowej porażce — to praca w toku, nie błąd ani decyzja.
  if (autoRetrying(stage)) return ["running", "ponawiam automatycznie"];
  if (stage && STUCK.includes(stage.status)) return ["error", stage.status === "failed" ? "błąd" : stage.status === "blocked" ? "wymaga danych" : "przerwane"];
  if (attention) return ["attention", attention];
  if (done) return ["done", stage?.status === "partial" ? "częściowy wynik" : "gotowe"];
  return ["todo", "do zrobienia"];
}

// Ścieżka liczy się raz na obiekt produktu: lista, wiersz i stan pytają o nią kilka razy, a obiekty
// produktów się nie zmieniają — nowy odczyt daje nowe obiekty.
const tracks = new WeakMap<object, TrackBlock[]>();
export function trackOf(product: Source): TrackBlock[] {
  let track = tracks.get(product);
  if (!track) { track = computeTrack(product); tracks.set(product, track); }
  return track;
}
function computeTrack(product: Source): TrackBlock[] {
  const stage = (key: StageKey) => product.stages?.find(item => item.key === key);
  const ads = stage("ads"), store = stage("store"), supplier = stage("supplier"), research = stage("research"), brand = stage("brand");
  const copies = stage("creatives"), own = stage("own");
  const supplierReady = supplier?.status === "completed" && supplier.result?.selected_product?.ready === true;
  // Gotowość oferty to ostatnie sprawdzenie SKU i dostawy, nie zapisane zdjęcia i cena. Kolejne etapy
  // zostają odblokowane — research, marka i kreacje nie przepadają, tylko AliExpress pokazuje, że trzeba wybrać inną ofertę.
  const offer = supplierReady ? offerState(supplier!.result!.selected_product) : null;
  const researchDone = hasResult(research) && !research?.outdated;
  const brandResult = brand?.status === "completed" ? brand.result : brand?.completed_result;
  const approval = brandResult?.approval?.status;
  const brandDone = !!brandResult && (!approval || approval === "approved");
  const copyCount = list((copies?.result ?? copies?.completed_result)?.creatives).length;
  // Własny produkt i produkt z Instagrama mają zdjęcie produktu: reklamy konkurencji są dodatkiem (do kopii reklam),
  // a brak marki konkurencji nie blokuje AliExpress, researchu ani marki.
  const ownProduct = !!(product.ad as any)?.manual;
  const adsChoice = ads && !isRunning(ads.status) && (list(ads.result?.brand_candidates).length > 0 || NO_COMPETITOR.test(ads.message ?? ""));
  // Reklamy dodane ręcznie liczą się także bez żadnego szukania (etap „idle” z wynikiem z evidence).
  const adsDone = hasResult(ads) || (ads?.status === "partial" || ads?.status === "idle") && list(ads.result?.ads).length > 0;
  const states: Record<TrackKey, [TrackState, string]> = {
    ads: ownProduct && !adsDone && !isRunning(ads?.status) && !autoRetrying(ads) && (!ads || adsChoice || ads.status === "partial") ? ["todo", adsChoice ? "opcjonalnie: wybierz markę konkurencji" : "opcjonalnie"]
      : simple(ads, adsDone, adsChoice ? "wybierz markę konkurencji" : undefined),
    store: simple(store, hasResult(store) || store?.status === "partial" && !!store.result),
    supplier: offer?.blocked ? ["error", otherVariantsInStock(supplier!.result!.selected_product) > 0 ? "główny wariant niedostępny — wybierz inny" : "oferta niedostępna na AliExpress — wybierz inną"]
      : offer?.status === "unconfirmed" ? ["attention", "nie potwierdzono dostępności oferty"]
      : simple(supplier, supplierReady, supplier?.status === "partial" ? "nie potwierdzono oferty" : undefined),
    research: research?.outdated && !isRunning(research.status) ? ["attention", "nieaktualny — zrób od nowa"] : simple(research, researchDone),
    brand: simple(brand, brandDone, approval === "pending" && brand?.status === "completed" ? "czeka na zatwierdzenie" : brand?.status === "partial" ? "częściowy wynik" : undefined),
    creatives: isRunning(copies?.status) ? ["running", `kopie reklam — ${progress(copies)}`] : isRunning(own?.status) ? ["running", `własne kreacje — ${progress(own)}`]
      : autoRetrying(copies) || autoRetrying(own) ? ["running", "ponawiam automatycznie"]
      : copies && STUCK.includes(copies.status) ? ["error", "kopie reklam: błąd"]
      : own && STUCK.includes(own.status) ? ["error", "własne kreacje: błąd"]
      : copyCount > 0 || hasResult(own) ? ["done", "gotowe"] : ["todo", "do zrobienia"],
    page: storeState(product),
    // Gotowa Strona bez dostępu do reklam (konto nie może z niej reklamować) to jeszcze nie koniec etapu: przypisanie do portfolio firmy.
    facebook: product.facebook_status === "ready" ? (product.facebook_promotion === "ABSENT" ? ["attention", "gotowa, bez dostępu do reklam — przypisz ją do portfolio firmy w Meta"] : ["done", "gotowa"])
      : product.facebook_status === "creating" ? ["running", "agent zakłada i uzupełnia Stronę"]
      : product.facebook_status === "queued" ? (product.facebook_queue?.paused ? ["attention", `w kolejce, wstrzymana: ${product.facebook_queue.paused}`]
        : ["running", product.facebook_queue?.next_attempt_at ? `w kolejce, start ${clock(product.facebook_queue.next_attempt_at)}` : "w kolejce"])
      : product.facebook_status === "manual" ? ["error", `nie założona${product.facebook_error ? `: ${product.facebook_error}` : ""}`]
      : ["todo", "do zrobienia"],
    // Kampania z panelu powstaje wstrzymana: do pierwszego „Wznów” w Kampaniach czeka na człowieka, nie „działa”.
    campaign: product.campaign_status === "completed" && product.campaign_starting ? ["running", "uruchamia się"]
      : product.campaign_status === "completed" ? (product.campaign_waiting ? ["attention", "utworzona, wstrzymana — czeka na uruchomienie"] : ["done", "kampania uruchomiona"])
      : product.campaign_status && ["validating", "accepted", "processing"].includes(product.campaign_status) ? ["running", "Meta tworzy kampanię"]
      : product.campaign_status === "failed" || product.campaign_status === "rejected" ? ["error", product.campaign_status === "rejected" ? "Meta odrzuciła kampanię"
        : product.campaign_id ? "kampania niepełna" : "start nie udał się"]
      : ["todo", "do zrobienia"],
  };
  // Etap bez spełnionych warunków jest zablokowany (tak samo jak przyciski w produkcie), chyba że już coś w nim jest.
  const lock = (key: TrackKey, ok: boolean) => { if (!ok && states[key][0] === "todo") states[key] = ["locked", STATE_LABELS.locked]; };
  lock("supplier", (ownProduct || states.ads[0] === "done") && states.store[0] === "done");
  lock("research", supplierReady);
  lock("brand", researchDone);
  lock("creatives", brandDone && supplierReady);
  lock("page", brandDone && supplierReady && researchDone);
  // Strona marki dostaje adres opublikowanego sklepu (witryna Strony), więc bez sklepu czeka — sklep nie potrzebuje Strony.
  lock("facebook", brandDone && states.page[0] === "done");
  // Kampania rusza ze sklepu, gotowej Strony marki (reklamy idą tylko z niej) i kreacji; gotowa do startu czeka na decyzję.
  const launchable = states.page[0] === "done" && states.creatives[0] === "done" && states.facebook[0] === "done";
  if (states.campaign[0] === "todo") states.campaign = launchable ? ["attention", "uruchom kampanię"] : ["locked", STATE_LABELS.locked];
  // Działający autopilot: jego etap pulsuje na ścieżce także w chwili między etapami (zanim worker go uruchomi).
  const pilot = product.autopilot;
  if (pilot?.enabled) {
    const from = Math.max(0, AUTOPILOT_KEYS.indexOf(pilot.current_stage as TrackKey));
    const next = AUTOPILOT_KEYS.slice(from).find(key => states[key][0] !== "done");
    if (next && ["todo", "locked"].includes(states[next][0])) states[next] = ["running", "autopilot"];
  }
  return BLOCKS.map(block => ({ ...block, state: states[block.key][0], note: states[block.key][1] }));
}

/** Decyzja, na którą czeka sklep w toku (ten sam podpis na liście i w zakładce „Nasz sklep”). */
export const STORE_WAIT: Record<NonNullable<Product["store_operator_wait"]>, string> = { price: "czeka na zatwierdzenie ceny", shipping: "czeka na wybór wysyłki", domain: "czeka na domenę", merchant: "czeka na dane sprzedawcy", product: "czeka na dane produktu" };
/** Nasz sklep: wygląd (budowa → odbiór) → sprzedaż (domena, płatności, poczta) → publikacja. */
function storeState(product: Source): [TrackState, string] {
  const status = product.store_status;
  // Dostawca zmienił się po publikacji: sklep sprzedaje starą aukcję — kasa i kampania czekają.
  if (product.store_offer_drift && !['queued', 'building', 'reviewing', 'repairing', 'publishing'].includes(String(status))) return [status === "blocked" || status === "failed" ? "attention" : "running", status === "blocked" || status === "failed" ? "aktualizacja oferty wymaga uwagi" : "automatyczna aktualizacja oferty AliExpress"];
  if (product.store_ready) return ["done", "gotowy"];
  if (status === "awaiting_publish") return ["attention", "3/3 czeka na publikację"];
  if (status === "failed" || status === "blocked") return ["error", status === "failed" ? "błąd budowy" : "budowa wstrzymana"];
  if (!status || status === "ready") return ["todo", "do zrobienia"];
  const work: Record<string, string> = { queued: "w kolejce", building: "budowa", reviewing: "odbiór", repairing: "poprawki", publishing: "publikacja" };
  if (status === "publishing") return ["running", "3/3 publikacja"];
  const phase = product.store_build_mode === "visual_preview" ? "podgląd wyglądu" : product.store_sale_stage && product.store_sale_stage !== "design" ? "2/3 sprzedaż" : "1/3 wygląd";
  // Sklep stoi na Twojej decyzji — to nie praca w toku ani kolejka.
  if (product.store_operator_wait) return ["attention", `${phase}: ${STORE_WAIT[product.store_operator_wait]}`];
  // Sklep czeka na system: odbiór ruszy sam o podanej godzinie — praca w toku
  // z jasnym powodem i terminem, nie decyzja dla Ciebie.
  if (product.store_system_wait) return ["running", `${phase}: ${product.store_system_wait.charAt(0).toLowerCase()}${product.store_system_wait.slice(1)}`];
  return ["running", `${phase}: ${work[status] ?? status}`];
}

/**
 * Etap, na którym produkt jest: pierwszy w kolejności ścieżki, który nie jest gotowy. Etap trwający, ze stanem błędu
 * albo czekający na decyzję zatrzymuje produkt u siebie. Nietknięty etap sprzed pracy, która już ruszyła dalej
 * (np. sklep konkurencji pominięty, a AliExpress gotowy), nie trzyma produktu z tyłu.
 */
export function positionOf(product: Source, track = trackOf(product)): PathStage {
  const started = (block: TrackBlock) => block.state !== "todo" && block.state !== "locked";
  const furthest = track.reduce((last, block, index) => started(block) ? index : last, -1);
  const at = track.find((block, index) => block.state !== "done" && (index > furthest || ["running", "error", "attention"].includes(block.state)));
  return at?.stage ?? "live";
}
/** Blok etapu, na którym produkt stoi (do linii stanu na karcie: „Sklep · 1/3 wygląd: odbiór”). */
export function currentBlock(product: Source, track = trackOf(product)): TrackBlock | null {
  const at = positionOf(product, track);
  return track.find(block => block.stage === at && block.state !== "done") ?? null;
}

export const needsAction = (track: TrackBlock[]) => track.some(block => block.state === "error" || block.state === "attention");
export const inProgress = (product: Source, track: TrackBlock[]) => track.some(block => block.state === "running") || !!product.stages?.some(stage => isRunning(stage.status)) || !!product.autopilot?.enabled;
/** Autopilot zatrzymany na etapie, który wymaga człowieka — produkt trafia do „Wymaga akcji”. */
export const autopilotPaused = (product: Source) => !product.autopilot?.enabled && !!product.autopilot?.paused_reason;

/** Ostatnia zmiana: najnowsza aktualizacja któregoś etapu albo dodanie produktu. */
export function lastUpdate(product: Source): string | undefined {
  return [product.created_at, ...(product.stages ?? []).map(stage => stage.updated_at)].filter((value): value is string => !!value).sort().at(-1);
}
