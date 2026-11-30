export class BladFloty extends Error {
  constructor(
    message: string,
    readonly kod: number,
    readonly szczegoly: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "BladFloty";
  }

  /** Czy warto ponawiać. Wyczerpane okno — dopiero po godzinie, więc nie. */
  get przejsciowy(): boolean {
    return this.kod === 409 || this.kod === 504;
  }
}

/**
 * Środowisko odrzuciło zlecenie, ZANIM je przyjęło: restart usługi, usługa niedostępna (503)
 * albo odmowa połączenia. Nic nie zlecono i nic nie naliczono, więc wolno odczekać
 * i wysłać jeszcze raz — to nie jest „nieznany wynik” płatnej operacji (takie odrzucenie
 * zostawiało wyszukiwanie dostawcy w stanie „Przerwano, koszt niepotwierdzony”).
 */
export function nieprzyjete(error: unknown): boolean {
  if (error instanceof BladFloty)
    return error.kod === 503 || /\brestart|unavailable|niedost[eę]pn/i.test(error.message);
  const code = (error as any)?.cause?.code ?? (error as any)?.code;
  return ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code);
}
/**
 * Dostawca modelu odpowiedział od razu „przeciążony” („Our servers are currently overloaded. Please try again later.”
 * po kilku sekundach; bez ponowienia przepadało całe zlecenie). Model niczego nie
 * wygenerował, więc to odmowa przed pracą, a nie nieznany wynik: pytanie czeka i wysyła się jeszcze raz, jak przy restarcie bramki.
 */
export const PRZECIAZENIE_RE = /overloaded|at capacity/i;
export function przeciazony(error: unknown): boolean {
  return error instanceof BladFloty && error.kod !== 504 && PRZECIAZENIE_RE.test(error.message);
}
/**
 * Wysyła ponownie, dopóki dostawca modelu od razu odpowiada „przeciążony” — co 15 s, najwyżej 5 minut (jak nieprzyjęte
 * zlecenie). Dla wywołań środowiska z własnym fetch (np. ocena obrazów dostaje 502 overloaded).
 */
export async function poPrzeciazeniu<T extends { ok: boolean; status: number; blad: string }>(
  wyslij: () => Promise<T>,
  o: { krokMs?: number; doMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const krok = o.krokMs ?? 15_000;
  let zostalo = o.doMs ?? 5 * 60_000;
  for (;;) {
    const wynik = await wyslij();
    if (wynik.ok || wynik.status === 504 || (wynik.status !== 503 && !PRZECIAZENIE_RE.test(wynik.blad)) || zostalo < krok) return wynik;
    await sleep(krok);
    zostalo -= krok;
  }
}
/** Początek komunikatu po wyczerpaniu czekania na przyjęcie; auto-recovery.ts (REFUSED_RE) rozpoznaje go i wznawia sesję sam.
 * Bez nazwy usługi: AI działa wyłącznie w środowisku wykonawczym. */
export const NIEPRZYJETE = "AI chwilowo nie przyjmuje zleceń";
