// Mechanika generatora kreacji, etap 2 „Stwórz własne kreacje”.
/**
 * Kluczowe fakty produktu jako blok tekstu dla promptów.
 *
 * PO CO TO ISTNIEJE: krok kluczowych faktów researchu destyluje cztery dokumenty badawcze
 * (raport, avatar, brief oferty, przekonania) do czternastu pól — w tym kątów
 * sprzedażowych, hooków, big idea i obu unikalnych mechanizmów. Bez tego bloku
 * generator pomysłów, teksty sklepu i marka sięgają po surowe markdowny, każdy
 * obcięty do innej długości, i liczą kąty od nowa z fragmentu raportu.
 *
 * Metodyka każe wstawiać WSZYSTKIE dokumenty podstawowe do każdego
 * kroku kreatywnego. Cały raport (do 300 tys. znaków) w każdym promptcie to
 * nie przejdzie, więc destylat idzie PIERWSZY — a obcięte dokumenty po nim,
 * jako tło. Jeden kształt bloku dla wszystkich odbiorców, żeby pomysły, sklep
 * i marka mówiły tym samym głosem.
 */

export type KluczoweFakty = Record<string, unknown>;

const POLA: Array<{ klucz: string; etykieta: string }> = [
  { klucz: "audience", etykieta: "Odbiorca" },
  { klucz: "demographics", etykieta: "Demografia" },
  { klucz: "big_idea", etykieta: "Big idea" },
  { klucz: "ump", etykieta: "Unikalny mechanizm problemu" },
  { klucz: "ums", etykieta: "Unikalny mechanizm rozwiązania" },
  { klucz: "offer_summary", etykieta: "Oferta w skrócie" },
  { klucz: "pains", etykieta: "Bóle" },
  { klucz: "desires", etykieta: "Pragnienia" },
  { klucz: "emotional_triggers", etykieta: "Wyzwalacze emocjonalne" },
  { klucz: "objections", etykieta: "Obiekcje" },
  { klucz: "beliefs", etykieta: "Przekonania, które klient musi mieć" },
  { klucz: "ad_angles", etykieta: "Kąty sprzedażowe" },
  { klucz: "hooks", etykieta: "Hooki" },
  { klucz: "key_quotes", etykieta: "Cytaty klientów" },
];

function wiersze(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
  if (typeof v === "string" && v.trim()) return [v.trim()];
  return [];
}

/** Czy są jakiekolwiek fakty do pokazania — pusty obiekt albo null to „nie". */
export function saFakty(kf: KluczoweFakty | null | undefined): boolean {
  if (!kf || typeof kf !== "object") return false;
  return POLA.some((p) => wiersze(kf[p.klucz]).length > 0);
}

/**
 * Blok do wklejenia w prompt. Pola puste znikają; listy idą punktami; pojedyncze
 * wartości jednym wierszem. `null` gdy nie ma nic — wtedy odbiorca ma wiedzieć,
 * że faktów nie ma, zamiast dostać nagłówek nad pustką.
 */
export function blokKluczowychFaktow(kf: KluczoweFakty | null | undefined): string | null {
  if (!saFakty(kf)) return null;
  const czesci: string[] = [];
  for (const p of POLA) {
    const w = wiersze(kf![p.klucz]);
    if (w.length === 0) continue;
    if (w.length === 1 && !Array.isArray(kf![p.klucz])) {
      czesci.push(`${p.etykieta}: ${w[0]}`);
    } else {
      czesci.push(`${p.etykieta}:\n${w.map((x) => `- ${x}`).join("\n")}`);
    }
  }
  return `=== KLUCZOWE FAKTY (destylat researchu — to jest źródło prawdy o kliencie i ofercie) ===\n${czesci.join("\n\n")}`;
}
