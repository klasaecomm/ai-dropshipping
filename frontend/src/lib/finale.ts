import type { ConfirmOptions } from "./confirm";
import { marketName } from "./market";

// Finał produktu: typy odpowiedzi
// GET /api/products/:id/finale (backend/product-finale.ts), krótkie etykiety stanów i potwierdzenia obu decyzji. Publikacja to jedno
// „Opublikuj” w całej aplikacji — zgoda na cały produkt.
export type FinaleMissing = "store" | "domain" | "price" | "shipping" | "merchant" | "product";
export type CampaignState = "store" | "creatives" | "conflict" | "settling" | "pending" | "gate" | "creating" | "paused" | "starting" | "started" | "failed" | "waiting" | "refused";
export type Media = "video" | "image";
export type FinaleLaunch = { id: string; campaign_id: string | null; budgets: Partial<Record<Media, number>>; daily_budget: number; created_at: string };
export type FinaleCampaignMarket = { market_id: string; state: CampaignState; reason: string | null; at: string | null; favorites: number; creatives: number; launch: FinaleLaunch | null;
  /** Kampania w Meta (backend/campaign-additions.ts): kreacje w niej (ze startu i dołożone serduszkiem) i dokładanie w toku albo odmówione. */
  campaign_assets?: string[]; additions?: { asset_id: string; state: "waiting" | "refused"; reason: string | null }[];
  /** Faktyczny stan uruchomionej kampanii z Meta: automat, pauza, odrzucone reklamy — „Ruszyła” nie znaczy „działa”. */
  delivery?: CampaignDeliveryView | null };
export type CampaignDeliveryView = { state: string; label: string; tone: "good" | "info" | "warn" | "bad" | "neutral"; note: string | null; running: boolean; attention?: boolean };
/** Uruchomiona kampania, która teraz nie działa (zapisany stan z Meta); bez odczytu — jak dotąd „działa”. */
export const stoppedNow = (m: { state: string; delivery?: CampaignDeliveryView | null }) => m.state === "started" && !!m.delivery && !m.delivery.running;
/** Stan kampanii kraju jednym słowem: faktyczny stan uruchomionej, inaczej etap. */
export const campaignLabel = (m: { state: CampaignState | "none"; delivery?: CampaignDeliveryView | null }) =>
  m.state === "started" && m.delivery ? m.delivery.label : CAMPAIGN_LABEL[m.state] ?? m.state;
export type FinaleView = {
  product_id: string;
  publish: {
    consent: { at: string; by: string } | null; missing: FinaleMissing[]; missing_text: string[];
    /** „Opublikuj” aktywne: sklep główny z domeną i ceną (albo live), bez zgody. */ can: boolean;
    now: { build_id: string; market_id: string }[]; live: string[]; later: string[];
    problems: { market_id: string; build_id: string; state: "waiting" | "refused"; reason: string | null; attempts: number }[];
    /** Na co czeka sklep główny, gdy nie da się go teraz opublikować (np. „Czeka na koniec poprawki sklepu głównego.”). */ waiting?: string | null;
  };
  campaign: { auto: boolean; currency: string | null; markets: FinaleCampaignMarket[]; missing: ("page" | "account" | "creatives" | "store")[]; paused: (FinaleLaunch & { market_id: string;
    /** Kiedy w sklepie kraju ruszy przecena (opcja „Uruchom, gdy ruszy przecena”); null — trwa albo jej nie ma. */ promo_at?: string | null })[] };
};
export const finaleOf = (d: unknown): FinaleView | null => { const v = d as FinaleView | null; return v?.publish && Array.isArray(v.campaign?.markets) ? v : null; };

export const MISSING_LABEL: Record<FinaleMissing, string> = { store: "sklep", domain: "domena", price: "cena", shipping: "przesyłka", merchant: "dane sprzedawcy", product: "dane produktu" };
export const CAMPAIGN_MISSING_LABEL = { page: "Strona marki", account: "konto Meta", creatives: "kreacje", store: "sklep live" } as const;
/** Stan kampanii kraju jednym słowem (lista „Kraje produktu”). */
export const CAMPAIGN_LABEL: Record<CampaignState | "none", string> = { none: "Brak", store: "Czeka na sklep", creatives: "Czeka na wybór kreacji", conflict: "Jeden język na kraj",
  settling: "Powstanie sama", pending: "Powstanie sama", gate: "Czeka", creating: "Tworzy się", paused: "Wstrzymana", starting: "Uruchamia się", started: "Ruszyła", failed: "Niepełna", waiting: "Ponowienie wkrótce", refused: "Nie powstała" };
/** Kampania w toku albo tuż przed utworzeniem — panel czyta częściej. */
export const CAMPAIGN_GOING: CampaignState[] = ["settling", "pending", "creating", "waiting", "starting"];

const MEDIA_LABEL: Record<Media, string> = { video: "wideo", image: "zdjęcia" };
export const names = (ids: string[]) => ids.map(marketName).join(", ");
export const money = (minor: number, currency = "PLN") => new Intl.NumberFormat("pl-PL", { style: "currency", currency, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
export const toMinor = (text: string) => Math.round(Number(text.replace(/\s/g, "").replace(",", ".")) * 100);
/** Granice budżetu dziennego zestawu w groszach (jak serwer: 3,70 zł – 20 000 zł). */
export const BUDGET_MIN = 370, BUDGET_MAX = 2_000_000;
export const budgetValid = (minor: number) => Number.isSafeInteger(minor) && minor >= BUDGET_MIN && minor <= BUDGET_MAX;
export const mediaOf = (b: Partial<Record<Media, number>>) => (["video", "image"] as Media[]).filter((m) => b[m] != null);
export const mediaLabel = (m: Media) => MEDIA_LABEL[m];
/** „wideo 50 zł + zdjęcia 50 zł”. */
export const budgetText = (b: Partial<Record<Media, number>>, currency = "PLN") => mediaOf(b).map((m) => `${MEDIA_LABEL[m]} ${money(b[m]!, currency)}`).join(" + ");
export const budgetSum = (b: Partial<Record<Media, number>>) => mediaOf(b).reduce((n, m) => n + b[m]!, 0);
const time = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";

/** Stan kampanii kraju krótko (strona kampanii). */
export function campaignText(m: FinaleCampaignMarket, currency = "PLN") {
  switch (m.state) {
    case "store": return "czeka na sklep kraju live";
    case "creatives": return m.creatives ? "wybierz kreacje (serduszko)" : "brak gotowych kreacji";
    case "conflict": return "jeden język na kraj";
    case "settling": return `powstanie sama ok. ${time(m.at)}, wstrzymana`;
    case "pending": return "powstanie sama, wstrzymana";
    case "gate": return `czeka: ${m.reason ?? "warunki konta"}`;
    case "creating": return "Meta tworzy kampanię";
    case "paused": return m.reason ? `nie wystartowała — ${m.reason}` : `wstrzymana · ${budgetText(m.launch?.budgets ?? {}, currency)} dziennie`;
    case "starting": return m.at ? `uruchamia się · dokończy ok. ${time(m.at)}` : "uruchamia się";
    case "started": return "uruchomiona";
    case "failed": return `niepełna${m.reason ? ` — ${m.reason}` : ""}`;
    case "waiting": return `ponowienie ok. ${time(m.at)}${m.reason ? ` — ${m.reason}` : ""}`;
    case "refused": return `nie powstała po 3 próbach${m.reason ? ` — ${m.reason}` : ""}`;
  }
}

/** Potwierdzenie jedynego „Opublikuj”: co teraz, co potem samo, płatności i cofnięcie. sale — „Włączam sprzedaż…”
 *  zaznaczone już w kroku „Publikacja”, więc okno nie powtarza tego zdania. */
export function publishConfirm(now: string[], later: string[], sale = false): ConfirmOptions {
  return {
    title: "Opublikować sklep?",
    ...(sale ? {} : { body: "Włączasz sprzedaż: prawdziwe płatności Stripe i automatyczną realizację zamówień." }),
    facts: [
      ["Teraz", now.length ? names(now) : "nic — sklep główny kończy odbiór"],
      ["Potem samo", `${later.length ? `${names(later)} i kolejne` : "Kolejne"} wersje krajów oraz poprawki — po zaliczonym odbiorze, także kraje dodane później.`],
      ["Cofnięcie", "„Cofnij zgodę” — opublikowane zostają."],
    ],
    ok: "Opublikuj",
  };
}
/** Skutek „Opublikuj” krótko: co poszło, co ponowi się samo (za 30 min), co odmówiło po 3 próbach. Bez obietnicy
 *  „opublikują się same”, gdy publikacja teraz się nie udała; bad — nic nie poszło, a coś się nie udało (ton błędu). */
export function publishResultText(r: { published?: string[]; waiting?: string[]; refused?: string[] } | null | undefined, problems: { market_id: string; reason: string | null }[] = []) {
  const pub = r?.published ?? [], wait = r?.waiting ?? [], ref = r?.refused ?? [];
  if (!pub.length && !wait.length && !ref.length) return { text: "Zgoda zapisana — wersje opublikują się same po odbiorze.", bad: false };
  const why = (ids: string[]) => { const reason = problems.find((p) => ids.includes(p.market_id) && p.reason)?.reason; return reason ? ` (${reason.length > 120 ? `${reason.slice(0, 119)}…` : reason})` : ""; };
  const parts = [pub.length && `Publikujemy: ${names(pub)}.`, wait.length && `Nie udało się: ${names(wait)}${why(wait)} — ponowienie samo za 30 min.`,
    ref.length && `Odmowa po 3 próbach: ${names(ref)}${why(ref)} — „Wznów” przy kraju.`].filter(Boolean);
  return { text: parts.join(" "), bad: !pub.length };
}
export const revokeConfirm: ConfirmOptions = { title: "Cofnąć zgodę na publikację?", body: "Opublikowane zostają. Kolejne wersje po odbiorze poczekają na Twoje kliknięcie.", ok: "Cofnij zgodę" };
