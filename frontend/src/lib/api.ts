import { userErrorText } from "./issues";
import { currentMarketIds, withMarket } from "./market";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
// Odczyty (GET) pamiętają ostatnią odpowiedź: serwer daje ETag, a odczyt bez zmian wraca jako 304 —
// wtedy oddajemy ten sam obiekt (React nic nie przerysowuje, przeglądarka nic nie parsuje), a ekran po powrocie pokazuje od razu
// ostatnie dane (peek) i tylko je odświeża. Zapamiętana odpowiedź zawsze jest sprawdzana z serwerem, nigdy nie zastępuje odczytu.
const remembered = new Map<string, { etag: string; data: unknown }>();
const warming = new Map<string, Promise<unknown>>();
const REMEMBERED_LIMIT = 40;
/** Ostatnia odpowiedź odczytu (np. do pokazania od razu po powrocie na ekran); undefined, gdy jeszcze jej nie było. */
export const peek = <T,>(path: string) => remembered.get(path)?.data as T | undefined;
/** Odczyt zaczęty zawczasu (np. lista produktów równolegle ze sprawdzeniem logowania); pierwszy api() tej ścieżki go przejmuje. */
export function prefetch(path: string) {
  if (!remembered.has(path) && !warming.has(path)) warming.set(path, api(path).catch(() => undefined).finally(() => warming.delete(path)));
}
// Zmiana w panelu odświeża od razu wszystkie odpytywane ekrany (bez tego np. po „Zbuduj sklep” lista po lewej przez pół minuty
// pokazywałaby stary „Następny krok”). Każdy udany zapis (POST/PUT/DELETE) ogłasza DATA_CHANGED, a
// usePolling czyta wtedy od nowa — bez osobnego odświeżania przy każdym przycisku. Odczyty wysyłane POST-em do /api/store-builder
// (lista sklepów, wersje krajów, katalog szablonów, stan uruchomienia, poczta sklepu, dane sprzedawcy) nic nie zmieniają.
export const DATA_CHANGED = "dropshipping:data-changed";
const POST_READS = new Set(["list", "versions", "catalog", "launch_status", "inbox_list", "inbox_attachment", "merchant_get"]);
// Inne karty przeglądarki z panelem też: ten sam sygnał
// przez BroadcastChannel; karta, która zapisała, dostaje go od razu ze swojego zdarzenia.
const otherTabs = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(DATA_CHANGED) : null;
otherTabs?.addEventListener("message", () => window.dispatchEvent(new Event(DATA_CHANGED)));
const announceChange = (body: unknown) => {
  const action = body && typeof body === "object" ? (body as { action?: unknown }).action : undefined;
  if (typeof action === "string" && POST_READS.has(action)) return;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DATA_CHANGED));
  try { otherTabs?.postMessage(1); } catch { /* karta zamykana — inne odświeżą się w swoim rytmie */ }
};
/** Po wylogowaniu zapamiętane odpowiedzi znikają. */
export function forgetResponses() { remembered.clear(); warming.clear(); }
export async function api<T>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  // Rynek: zlecenia nowych prac niosą rewizję globalnego rynku widzianą przez tę kartę.
  body = withMarket(path, body);
  const read = body === undefined && (method ?? "GET") === "GET";
  const warm = read ? warming.get(path) : undefined;
  // Dopóki odczyt zawczasu trwa, każdy, kto pyta o tę ścieżkę, czeka na niego (np. lista montowana dwa razy przy starcie).
  if (warm) { const data = await warm; if (data !== undefined) return data as T; }
  const known = read ? remembered.get(path) : undefined;
  const response = await fetch(path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    headers:
      body === undefined ? (known ? { "If-None-Match": known.etag } : undefined) : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 304 && known) return known.data as T;
  const text = await response.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(
      "Nie udało się odczytać odpowiedzi. Spróbuj odświeżyć widok.",
      response.status,
    );
  }
  if (!response.ok)
    throw new ApiError(
      data.error?.message ??
        data.error ??
        data.message ??
        "Nie udało się wykonać operacji.",
      response.status,
    );
  if (!read) announceChange(body);
  const etag = read ? response.headers?.get?.("etag") : null;
  if (etag) {
    remembered.delete(path);
    remembered.set(path, { etag, data });
    if (remembered.size > REMEMBERED_LIMIT) remembered.delete(remembered.keys().next().value!);
  }
  return data as T;
}
export const errorText = (error: unknown) =>
  userErrorText(error instanceof Error ? error.message : undefined, error instanceof ApiError ? error.status : undefined);
export const number = (value: unknown, digits = 2) =>
  typeof value === "number" ||
  (typeof value === "string" &&
    value.trim() !== "" &&
    Number.isFinite(Number(value)))
    ? Number(value).toLocaleString("pl-PL", { maximumFractionDigits: digits })
    : "—";
export const safeUrl = (value: unknown) =>
  typeof value === "string" && /^https?:\/\//i.test(value) ? value : undefined;
export const fileUrl = (value: unknown) =>
  typeof value === "string" &&
  (/^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value))
    ? value
    : undefined;
/**
 * Zmniejszone zdjęcie pliku produktu: /api/assets/:id?w=… robi serwer (backend/assets.ts) i przeglądarka
 * trzyma je długo. Obrazki w kafelkach i listach biorą miniaturę, link „otwórz” — oryginał. Inne adresy bez zmian.
 */
export const thumbUrl = (value: unknown, width: 96 | 160 | 320 | 640) => {
  const url = fileUrl(value);
  return url && /^\/api\/assets\/[0-9a-f-]{36}$/i.test(url) ? `${url}?w=${width}` : url;
};
export const date = (value?: string) =>
  value
    ? new Date(value).toLocaleString("pl-PL", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
export const isRunning = (status?: string) =>
  status === "running" || status === "queued";
export function requestId(key: string) {
  // Identyfikator zlecenia jest związany z zaznaczonymi krajami: po ich zmianie ta sama czynność dostaje nowy (inna intencja).
  // Sam „pl-PL” daje ten sam zapis co przed wieloma rynkami.
  const market = currentMarketIds().join(",");
  const existing = sessionStorage.getItem(key);
  if (existing) {
    const [id, savedMarket = ""] = existing.split("|");
    // Zapis sprzed rynków (bez sufiksu) to praca polska — ponowienie nadal używa tego samego identyfikatora.
    if (savedMarket === market || (!savedMarket && (!market || market === "pl-PL"))) return id;
  }
  const id = crypto.randomUUID();
  sessionStorage.setItem(key, market ? `${id}|${market}` : id);
  return id;
}
