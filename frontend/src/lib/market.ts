// Rynki docelowe w panelu: wybór zapisany na serwerze, pierwszy zaznaczony
// kraj jest rynkiem głównym. Panel zostaje po polsku; nowe reklamy powstają dla każdego zaznaczonego kraju, sklep bierze rynek
// główny, a kampanie startują osobno na każdy kraj produktu (panel kampanii). Ta karta wysyła rewizję, którą
// widzi — gdy inna karta zmieniła kraje, serwer odpowiada 409 zamiast przypiąć pracę do nieoczekiwanych krajów.
import { useSyncExternalStore } from "react";

export type MarketProfile = {
  id: string; version: number; country: string; content_locale: string; language: string; currency: string; path: string;
  pl: { kraj: string; w_kraju: string; jezyk: string; po: string };
  capabilities?: { content: boolean; speech: boolean; store: boolean; mail: boolean; pricing: boolean };
};
/** market_ids: zaznaczone kraje w kolejności (pierwszy = główny); market_id/label/profile to rynek główny. */
export type MarketSetting = { market_id: string; market_ids?: string[]; revision: number; label: string; profile: MarketProfile };
type State = { setting: MarketSetting | null; profiles: MarketProfile[]; error: string | null };
let state: State = { setting: null, profiles: [], error: null };
const listeners = new Set<() => void>();
const emit = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
export const marketState = () => state;
export const useMarket = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
export const currentMarketId = () => state.setting?.market_id ?? null;
/** Zaznaczone kraje (pierwszy = główny); serwer sprzed wielu rynków zwraca sam market_id. */
export const marketIdsOf = (setting: MarketSetting | null | undefined) => setting ? (setting.market_ids?.length ? setting.market_ids : [setting.market_id]) : [];
export const currentMarketIds = () => marketIdsOf(state.setting);
export const currentMarketRevision = () => state.setting?.revision ?? null;
export const marketLabel = (m: Pick<MarketProfile, "pl" | "currency">) => `${m.pl.kraj} · ${m.pl.jezyk} · ${m.currency}`;
export const marketById = (id: string | null | undefined) => state.profiles.find((p) => p.id === id) ?? null;
/** Flaga kraju z kodu ISO 3166-1 (regionalne symbole Unicode, „PL” → 🇵🇱) — jedno miejsce dla całego panelu. */
export const countryFlag = (country: string) => /^[A-Za-z]{2}$/.test(country) ? String.fromCodePoint(...[...country.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "🏳️";
// Kraje z kilkoma profilami językowymi: przy fladze krótki kod języka (🇧🇪 FR / 🇧🇪 NL, 🇨🇭 DE / 🇨🇭 FR).
const MULTI_LANGUAGE = new Set(["BE", "CH"]);
const multiLanguage = (country: string) => MULTI_LANGUAGE.has(country) || state.profiles.filter((p) => p.country === country).length > 1;
/** Flaga rynku i — dla kraju z kilkoma językami — kod języka. */
export function marketFlag(market: { id: string; country?: string }) {
  const country = (market.country ?? market.id.split("-")[1] ?? "").toUpperCase();
  return { flag: countryFlag(country), lang: multiLanguage(country) ? market.id.split("-")[0].toUpperCase() : null };
}
/** Nazwa kraju dla operatorki (z językiem przy Belgii i Szwajcarii), np. „Niemcy”, „Belgia (francuski)”. */
export function marketName(id: string) {
  const p = marketById(id);
  if (!p) return id;
  return multiLanguage(p.country) ? `${p.pl.kraj} (${p.pl.jezyk})` : p.pl.kraj;
}
/** Liczba zaznaczonych krajów (przyciski nowej pracy mówią, dla ilu krajów ruszy). */
export const useMarketCount = () => marketIdsOf(useMarket().setting).length;
/** Dopisek do przycisku nowej pracy rozdzielanej na kraje: „ · 3 kraje” (przy jednym kraju bez dopisku). */
export const forCountries = (n: number) => n > 1 ? ` · ${countries(n)}` : "";
/** Kraje, dla których zlecenie nie ruszyło (odpowiedź startu pracy rozdzielonej na kraje); null — ruszyło wszędzie. */
export function startProblems(r: unknown) {
  const sessions = (r as { sessions?: { market_id: string; id?: string; error?: string }[] } | null)?.sessions ?? [];
  const failed = sessions.filter((s) => s.error);
  if (!failed.length) return null;
  const ok = sessions.filter((s) => s.id).map((s) => marketName(s.market_id));
  return `${ok.length ? `Ruszyło dla: ${ok.join(", ")}. ` : ""}Nie ruszyło dla: ${failed.map((s) => `${marketName(s.market_id)} — ${s.error}`).join(" · ")}`;
}
/** „1 kraj”, „3 kraje”, „5 krajów”. */
export const countries = (n: number) => `${n} ${n === 1 ? "kraj" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "kraje" : "krajów"}`;

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { credentials: "same-origin", ...init });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? "Nie udało się odczytać rynku."), { status: r.status });
  return data as T;
}
export async function loadMarkets() {
  try {
    const d = await json<{ profiles?: MarketProfile[]; setting?: MarketSetting }>("/api/markets");
    emit({ profiles: Array.isArray(d.profiles) ? d.profiles : [], setting: d.setting?.market_id ? d.setting : null, error: null });
  }
  catch (e) { emit({ error: e instanceof Error ? e.message : String(e) }); }
}
/** Odświeżenie ustawienia (inna karta mogła zmienić rynek): zmiana rewizji przeładowuje widoki tej karty. */
export async function refreshMarketSetting() {
  try { const s = await json<MarketSetting>("/api/settings/market"); if (s.revision !== state.setting?.revision || marketIdsOf(s).join() !== currentMarketIds().join()) emit({ setting: s }); }
  catch { /* chwilowy brak odczytu nie zmienia widoku */ }
}
/** Zapis zaznaczonych krajów (pierwszy = główny) z rewizją tej karty. */
export async function chooseMarkets(ids: string[]) {
  const expected = state.setting?.revision ?? 0;
  try {
    const s = await json<MarketSetting>("/api/settings/market", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ market_ids: ids, expected_revision: expected }) });
    emit({ setting: s, error: null });
  } catch (e) { await refreshMarketSetting(); emit({ error: e instanceof Error ? e.message : String(e) }); throw e; }
}
/** Zlecenia nowych prac niosą rewizję rynku tej karty (serwer sprawdza, czy nadal jest aktualna). */
export function withMarket(path: string, body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body) || state.setting == null) return body;
  const b = body as Record<string, unknown>;
  if (/^\/api\/products\/[^/]+\/stages\/[^/]+\/(start|run)$/.test(path) && b.market_revision === undefined) return { ...b, market_revision: state.setting.revision };
  // Wersja językowa (translate) niesie jawny kraj (market_id), nie rynek nagłówka — bez rewizji ustawienia.
  if (path === "/api/store-builder" && b.action === "save" && b.market_revision === undefined) return { ...b, market_revision: state.setting.revision };
  if (path === "/api/meta/launch" && b.marketId === undefined) return { ...b, marketId: state.setting.market_id };
  return body;
}
