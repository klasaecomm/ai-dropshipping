import { useState } from "react";
import { Loader2, Play, Square } from "lucide-react";
import { api, errorText } from "../lib/api";
import { confirmGeneration, countriesText } from "../lib/generation";
import { currentMarketIds } from "../lib/market";
import { trackOf, type TrackKey } from "../lib/pipeline";
import type { AutopilotGate, AutopilotStage, AutopilotState, Product } from "../lib/types";

// Autopilot produktu — „Start”: po jednym przycisku produkt przechodzi etapy sam. ▶ robi po kolei konkurencję, AliExpress, research i markę, zatwierdza markę i zleca nasz sklep. Kopie reklam konkurencji
// czekają na Twój wybór, a „Własne”
// robisz sam. Na decyzji człowieka czeka włączony i po niej idzie dalej sam; kończy przed „Opublikuj” i „Uruchom kampanię”.
// Stan trzyma backend (product-autopilot.ts).
export const AUTOPILOT_LABELS: Record<AutopilotStage, string> = { ads: "Reklamy konkurencji", store: "Sklep konkurencji", supplier: "AliExpress", research: "Research", brand: "Marka", creatives: "Nasze reklamy", page: "Nasz sklep" };
const SEQUENCE = "konkurencja → AliExpress → research → marka → nasze reklamy → nasz sklep";
/** Zakładka produktu, w której podejmujesz decyzję, na którą czeka autopilot. */
export const GATE_TABS: Record<AutopilotGate, string> = { offer: "supplier", price: "page", shipping: "page", domain: "page", merchant: "page", product: "page", store: "page", copy_pick: "creatives", copies: "creatives", own: "own", favorites: "own" };
/**
 * Szacunek kosztu „Start” z historii zleceń (30 dni, ukończone zlecenia, mediana–90. percentyl): research, marka
 * i AliExpress do ok. 20 USD na produkt. Kopie reklam konkurencji zlecasz sam wyborem reklam (koszt w potwierdzeniu „Skopiuj wybrane”),
 * „Własne” — też Ty. Budowa sklepu idzie w abonamencie środowiska; domena kosztuje przy jej zakupie (Twoja decyzja). To szacunek.
 */
const EARLY_USD = 20;
const EARLY_NAMES: Partial<Record<TrackKey, string>> = { ads: "reklamy konkurencji", store: "sklep konkurencji", supplier: "AliExpress", research: "research", brand: "marka" };

/** Wszystko do finału gotowe (marka zatwierdzona, nasze reklamy, sklep czeka na „Opublikuj” albo działa) — ▶ nie ma czego robić. */
export function autopilotDone(product: Pick<Product, "stages"> & Partial<Product>) {
  const track = trackOf(product), done = (key: TrackKey) => track.find(block => block.key === key)?.state === "done";
  const store = done("page") || product.store_status === "awaiting_publish" || product.store_status === "publishing";
  return store && (["ads", "store", "supplier", "research", "brand", "creatives"] as TrackKey[]).every(done);
}
export const autopilotStageText = (state?: AutopilotState | null) => `Autopilot: etap ${state?.current_stage ? AUTOPILOT_LABELS[state.current_stage] : "start"}`;
/** „Czeka na Ciebie: zatwierdź cenę” — włączony autopilot stoi na Twojej decyzji (null, gdy pracuje). */
export const autopilotGateText = (state?: AutopilotState | null) => state?.enabled && state.gate && state.gate_text ? `Czeka na Ciebie: ${state.gate_text}` : null;

export async function toggleAutopilot(productId: string, start: boolean) {
  return api<{ autopilot: AutopilotState | null }>(`/api/products/${encodeURIComponent(productId)}/autopilot`, { action: start ? "start" : "stop" });
}

/** Potwierdzenie „Start”: tylko brakujące części ścieżki, decyzje, które zostają Tobie, czas i szacowany koszt. */
function startSpec(product: Product, resume: boolean) {
  const track = trackOf(product), todo = (key: TrackKey) => track.find(block => block.key === key)?.state !== "done";
  const early = (["ads", "store", "supplier", "research", "brand"] as TrackKey[]).filter(todo);
  const ads = todo("creatives"), shop = todo("page") && !["awaiting_publish", "publishing"].includes(product.store_status ?? "");
  const markets = currentMarketIds();
  const brand = product.stages?.find(stage => stage.key === "brand"), brandMade = !!(brand?.result ?? brand?.completed_result);
  const parts = [early.length && early.map(key => EARLY_NAMES[key]).join(", "), shop && "nasz sklep z domyślnego szablonu", ads && "kopie reklam konkurencji, które wybierzesz"].filter(Boolean);
  const cost = [(todo("supplier") || todo("research") || !brandMade) && `do ok. ${EARLY_USD} USD za research i markę`, ads && "kopie według Twojego wyboru (koszt zobaczysz przy „Skopiuj wybrane”)"].filter(Boolean);
  return {
    title: resume ? "Wznowić autopilota?" : "Uruchomić autopilota?",
    creates: `Po kolei: ${parts.length ? parts.join(" → ") : "brakujące kroki"}. Markę zatwierdzi sam — zmienisz ją w zakładce Marka. „Własne” (zdjęcia i film) robisz sam.`,
    waits: "zastrzeżenia oferty, wybór reklam konkurencji do skopiowania, domena, cena, wysyłka bez domyślnej, wybór kreacji; na końcu „Opublikuj” i „Uruchom kampanię”.",
    time: "kilka godzin (research 30–90 min, sklep kilka godzin)",
    scope: ads ? (markets.length ? countriesText(markets) : "rynek główny") : undefined,
    cost: cost.length ? `${cost.join(" + ")}; domena przy jej zakupie` : "domena przy jej zakupie",
    ok: resume ? "Wznów autopilota" : "Uruchom autopilota",
  };
}

/** ▶/■ autopilota. compact — mała ikona na karcie i w wierszu listy; bez niej — „Start” w nagłówku produktu z etapem albo decyzją. */
export function AutopilotButton({ product, onChanged, onOpenTab, compact = false }: { product: Product; onChanged?: () => void; onOpenTab?: (tab: string) => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pilot = product.autopilot;
  const running = !!pilot?.enabled;
  if (product.deleted_at || (!running && autopilotDone(product))) return null;
  const toggle = async () => {
    if (busy) return;
    // ▶ zleca po kolei wszystkie brakujące etapy do finału — jedno potwierdzenie obejmuje cały ciąg; ■ zatrzymuje bez pytania.
    if (!running && !(await confirmGeneration(startSpec(product, !!pilot?.paused_reason)))) return;
    setBusy(true); setError("");
    try { await toggleAutopilot(product.id, !running); onChanged?.(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const label = running ? "Zatrzymaj autopilota" : pilot?.paused_reason ? "Wznów autopilota" : "Uruchom autopilota";
  const title = running ? "Zatrzymaj autopilota — trwający etap dokończy pracę, kolejne już nie ruszą." : `Start: ${SEQUENCE}. Staje tylko na Twoich decyzjach.`;
  const icon = busy ? <Loader2 className="animate-spin" size={compact ? 13 : 14} aria-hidden /> : running ? <Square size={compact ? 11 : 12} fill="currentColor" aria-hidden /> : <Play size={compact ? 12 : 13} fill="currentColor" aria-hidden />;
  const gate = running && pilot?.gate && pilot.gate_text ? pilot : null;
  return <span className="autopilot-control" data-compact={compact || undefined}>
    {running && !compact && (gate
      ? <span className="autopilot-state" role="status" title={gate.gate_detail ?? undefined}>Czeka na Ciebie:{" "}
        {onOpenTab ? <button type="button" className="inline-action" onClick={() => onOpenTab(GATE_TABS[gate.gate!])}>{gate.gate_text}</button> : gate.gate_text}</span>
      : <span className="autopilot-state" role="status"><Loader2 className="animate-spin" size={13} aria-hidden />{autopilotStageText(pilot)}</span>)}
    <button type="button" className="autopilot-toggle" data-running={running || undefined} aria-label={label} title={error || title} disabled={busy} onClick={() => void toggle()}>
      {icon}{!compact && !running && <span>Start</span>}
    </button>
    {error && !compact && <span className="autopilot-error" role="alert">{error}</span>}
  </span>;
}
