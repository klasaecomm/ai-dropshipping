import { isRunning } from "./api";
import type { AutoRetryState } from "./types";

// Automatyczne ponawianie etapów (backend/auto-recovery.ts): dopóki panel sam ponawia, operator widzi
// spokojną notatkę w toku zamiast błędu, a produkt nie trafia do „Wymaga akcji”. Błąd pokazujemy dopiero po wyczerpaniu
// prób albo przy porażce, którą musi rozwiązać człowiek.
export const AUTO_RETRY_LIMIT = 3;
type Source = AutoRetryState & { status?: string };

/** Ponowienie zaplanowane: etap stoi po chwilowej porażce i panel sam go wznowi. */
export const autoRetrying = (s?: Source | null) => !!s?.next_auto_retry_at && ["failed", "interrupted", "partial"].includes(s.status ?? "");

const clock = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });

/** Notatka „Ponawiam automatycznie · próba 2/3 · ok. 21:40” — zaplanowana albo trwająca próba automatyczna. */
export function autoRetryNote(s?: Source | null): { title: string; text?: string } | null {
  if (!s) return null;
  if (autoRetrying(s)) {
    // Konkret z błędu: „chwilowy limit zapytań u dostawcy (bramka modeli, HTTP 429)”.
    const reason = s.auto_recovery?.powod && (s.auto_recovery.szczegol ? `${s.auto_recovery.powod} (${s.auto_recovery.szczegol})` : s.auto_recovery.powod);
    return { title: `Ponawiam automatycznie · próba ${Math.min(AUTO_RETRY_LIMIT, (s.auto_retries ?? 0) + 1)}/${AUTO_RETRY_LIMIT} · ok. ${clock(s.next_auto_retry_at!)}`, text: reason ? `Powód: ${reason}. Gotowe wyniki zostają.` : "Gotowe wyniki zostają." };
  }
  if (isRunning(s.status) && s.auto_recovery?.proba) return { title: `Ponawiam automatycznie · próba ${s.auto_recovery.proba}/${AUTO_RETRY_LIMIT}` };
  return null;
}

/** Co ma zrobić człowiek, gdy panel już nie ponawia (porażka trwała, nieznany koszt albo wyczerpane próby). */
export function autoRetryAdvice(s?: Source | null): string | null {
  const r = s?.auto_recovery;
  if (!r || autoRetrying(s) || isRunning(s?.status)) return null;
  return ["permanent", "unknown_paid", "exhausted"].includes(r.klasa ?? "") && r.komunikat ? r.komunikat : null;
}
