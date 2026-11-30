import { askConfirm, type ConfirmFact } from "./confirm";
import { currentMarketIds, marketFlag, marketName } from "./market";

// Potwierdzenie każdego zlecenia generowania albo szukania: co powstanie,
// co zostaje, ile to trwa, zakres i znany koszt — przed wysłaniem. Anulowanie = żadnego zlecenia i ten sam formularz.
// Jedno potwierdzenie obejmuje całe zlecenie razem z jego automatycznym ciągiem (np. research → marka).

/**
 * Czasy z historii zleceń (21 dni, mediana–90. percentyl ukończonych zleceń): research 26–97 min, dostawca 7–17,
 * link do oferty 2–5, agent konkurencji 14–15, marka 3–6, nazwa z logo 3–4, propozycje nazw 1–2, nowe zestawy ok. 7, poprawka logo
 * 1–2, kreacje: 1 → 2–5, 3 → 5–10, 5 → 9–16, 10 → 12–21, poprawka 1–4, podobne 3–7, kierunki 2–4, grupowanie angle'i 7–10, film 30–90
 * na film, poprawka sklepu 1,5–4 godz., uwaga do budowy ok. godziny. Kopie konkurencji i budowa sklepu czekają też na decyzje i kolejki,
 * więc czas zależy od zakresu (bez obietnic). To szacunki, nie gwarancje.
 */
export const TIME = {
  research: "zwykle 30–90 min",
  supplierSearch: "zwykle 5–20 min",
  supplierLink: "zwykle 2–5 min",
  competitor: "zwykle 10–20 min",
  storePage: "zwykle 1–2 min",
  brand: "zwykle 3–7 min",
  brandName: "zwykle 3–5 min",
  brandNames: "zwykle 1–2 min",
  brandSets: "zwykle 5–10 min",
  logoFix: "zwykle 1–2 min",
  copies: "zależy od liczby reklam — filmy trwają dłużej, nawet kilka godzin",
  correct: "zwykle 1–5 min",
  variations: "zwykle 3–7 min",
  angles: "zwykle 2–4 min",
  angleGroups: "zwykle 5–10 min",
  rerender: "zwykle 5–15 min",
  rules: "zależy od liczby kreacji łamiących zasady",
  ruleAdvice: "zwykle 1–2 min",
  cutout: "zwykle 1–2 min",
  storeEdit: "zwykle 1,5–4 godz.",
  storeNote: "agent weźmie ją w trakcie tej budowy",
  storeBuild: "kilka godzin — po drodze czeka też na Twoje decyzje (domena, cena)",
  storeReview: "zwykle 20–40 min (odbiór Codexa z zakupem testowym)",
  translation: "zależy od zakresu sklepu — potem zakup testowy i odbiór",
  depends: "zależy od zakresu",
} as const;
/** Kreacje zdjęciowe: im więcej, tym dłużej (z historii produkcji). */
export function imagesTime(count: number) {
  return count <= 1 ? "zwykle 2–5 min" : count <= 3 ? "zwykle 5–10 min" : count <= 5 ? "zwykle 9–16 min" : "zwykle 12–21 min";
}
export const filmsTime = (count: number) => count === 1 ? "zwykle 30–90 min" : `zwykle 30–90 min na film (${count} filmy)`;

const flagged = (id: string) => { const { flag } = marketFlag({ id }); return `${flag} ${marketName(id)}`; };
/** Zaznaczone kraje nowych prac, np. „🇵🇱 Polska, 🇩🇪 Niemcy”. */
export const countriesText = (ids: string[] = currentMarketIds()) => ids.map(flagged).join(", ");
/** Zakres dla pracy osobnej na każdy kraj: kraje i (przy kilku) mnożnik kosztu. */
export function perCountry(ids: string[] = currentMarketIds()): { scope: string; cost?: string } {
  if (ids.length <= 1) return { scope: ids.length ? countriesText(ids) : "rynek główny" };
  return { scope: `${ids.length} kraje: ${countriesText(ids)}`, cost: `osobno dla każdego kraju — koszt × ${ids.length}` };
}

export type GenerationSpec = {
  /** Pytanie z czasownikiem, np. „Wygenerować 3 kreacje?”. */
  title: string;
  /** Co powstanie albo zmieni się. */
  creates: string;
  /** Co zostaje bez zmian (historia, nazwa, gotowe wyniki). */
  keeps?: string;
  time: string;
  scope?: string;
  cost?: string;
  /** Na czym ciąg zleceń zatrzyma się na Twoją decyzję (np. „Start” produktu: domena, cena). */
  waits?: string;
  /** Przycisk z czasownikiem, np. „Generuj kreacje”. */
  ok: string;
};
export function generationFacts(spec: GenerationSpec): ConfirmFact[] {
  return ([["Powstanie", spec.creates], ["Zostaje", spec.keeps], ["Czeka na Ciebie", spec.waits], ["Czas", spec.time], ["Zakres", spec.scope], ["Koszt", spec.cost]] as [string, string | undefined][])
    .filter((row): row is ConfirmFact => !!row[1]);
}
/** Okno potwierdzenia zlecenia; true = wyślij jedno zlecenie. */
export const confirmGeneration = (spec: GenerationSpec) => askConfirm({ title: spec.title, facts: generationFacts(spec), ok: spec.ok });
