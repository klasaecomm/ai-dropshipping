// Porządki tekstów reklam: zwykły „-” zamiast długich myślników i zero obietnic
// czasu wysyłki (dropship — nie kontrolujemy kuriera).
/**
 * Porządki w tekstach reklam, które wychodzą z modelu do Meta.
 *
 * PO CO TO ISTNIEJE: dwie rzeczy wracały w każdym wygenerowanym tekście, a ręczne
 * poprawianie 12 kreacji za każdym razem to nie jest praca dla operatorki:
 *
 * 1. Długie myślniki („—” i „–”). Model stawia je odruchowo, na ekranie telefonu
 *    wyglądają obco i zdradzają, że tekst pisała maszyna. Ma być zwykły „-”.
 *
 * 2. Obietnice czasu wysyłki („wysyłka w 24h”, „paczka jutro”). Sklep działa
 *    w modelu dropship — na czas wysyłki nie mamy wpływu, więc taka obietnica
 *    to reklamacje i skargi do Meta. Zdanie z taką obietnicą wypada w całości.
 *
 * Obie rzeczy są też zakazane w prompcie; ten plik jest siatką bezpieczeństwa
 * na wypadek, gdy model zasady nie posłucha.
 */

/**
 * „—”, „–” i „--” → „-”. Odstępy: w środku zdania „ - ”, na początku wiersza
 * (punkt listy) „- ”. Zwykłe dywizy w słowach (8w1, e-mail, Bublo-Spray) zostają.
 */
export function bezDlugichMyslnikow(tekst: string): string {
  return tekst
    .replace(/(^|\n)[ \t]*(?:—|–|--)[ \t]*/g, "$1- ")
    .replace(/[ \t]*(?:—|–|--)[ \t]*/g, " - ");
}

/*
 * Obietnica wysyłki = słowo o wysyłce/dostawie/paczce + termin w tym samym zdaniu.
 * Sam termin („24h”) nie wystarcza — „działa w 24h” to obietnica o produkcie,
 * nie o kurierze — i sama wysyłka nie wystarcza („darmowa wysyłka” zostaje).
 */
// Rynki zagraniczne: ta sama siatka dla tekstów w językach rynków europejskich (de, fr, nl, cs, sk, sv,
// da, nb, it, es, pt, en). Polskie wzorce bez zmian.
const WYSYLKA =
  /(?<![\p{L}\p{N}])(wysy[łl]k\p{L}*|wysy[łl]a\p{L}*|dostaw\p{L}*|dostarcz\p{L}*|paczk\p{L}*|kurier\p{L}*|przesy[łl]k\p{L}*|nadaje\p{L}*|nadan\p{L}*|versand\p{L}*|versendet|liefer\p{L}*|zustell\p{L}*|paket\p{L}*|livraison\p{L}*|livr[ée]\p{L}*|exp[ée]di\p{L}*|colis|levering|verzend\p{L}*|bezorg\p{L}*|doprav\p{L}*|doru[čc]\p{L}*|z[áa]silk\p{L}*|leverans\p{L}*|leverer\p{L}*|frakt\p{L}*|spedizion\p{L}*|spedit\p{L}*|consegn\p{L}*|env[íi]o\p{L}*|entreg\p{L}*|delivery|delivered|shipping|shipped|dispatch\p{L}*)(?![\p{L}\p{N}])/iu;
const TERMIN =
  /(\b(morgen|demain|zítra|zajtra|imorgon|i morgen|domani|mañana|amanhã|tomorrow|next[- ]day|same[- ]day|sofort|express|innerhalb von \d+|binnen \d+|sous \d+|dans les \d+|within \d+|\d+\s*(stunden|std\.?|heures|uur|hodin|timmar|timer|ore|horas|hours|tage|werktage|jours|dagen|dní|dagar|giorni|días|dias|days))\b|\b\d{1,3}\s*(h|godz\w*)\b|\bw\s+ci[ąa]gu\s+\d+\s*(h|godz\w*|dni|dnia)\b|\bdo\s+\d+\s*dni\b|\b\d+\s*dni\b|\bjutro\b|\bnast[ęe]pnego\s+dnia\b|\btego\s+samego\s+dnia\b|\bod\s+r[ęe]ki\b|\bekspres\w*|\bb[łl]yskawiczn\w*|\bnatychmiast\w*|\bod\s+razu\b)/i;

export function obietnicaWysylki(zdanie: string): boolean {
  return WYSYLKA.test(zdanie) && TERMIN.test(zdanie);
}

/**
 * Usuwa całe zdania z obietnicą wysyłki. Zdanie kończy się na . ! ? albo końcu
 * wiersza — bo teksty do Meta pisze się krótkimi wierszami, często bez kropek.
 */
export function bezObietnicWysylki(tekst: string): { tekst: string; usuniete: string[] } {
  const usuniete: string[] = [];
  const wiersze: string[] = [];
  for (const wiersz of tekst.split("\n")) {
    const zdania = wiersz.match(/[^.!?]+[.!?]*\s*/g) ?? [];
    const zostaja = zdania.filter((z) => {
      if (!obietnicaWysylki(z)) return true;
      usuniete.push(z.trim());
      return false;
    });
    const nowy = zostaja.join("").replace(/[ \t]+$/, "");
    // Wiersz, który w całości był obietnicą, znika - nie zostawia pustej linii.
    if (nowy.trim() || !wiersz.trim()) wiersze.push(nowy);
  }
  return {
    tekst: wiersze
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    usuniete,
  };
}

export function uporzadkujTekstReklamy(tekst: string): string {
  return bezObietnicWysylki(bezDlugichMyslnikow(tekst)).tekst;
}

/** To samo dla zagnieżdżonych tekstów (np. `copy_pl` pomysłu — obiekt z hasłami). */
export function uporzadkujGleboko<T>(wartosc: T): T {
  if (typeof wartosc === "string") return uporzadkujTekstReklamy(wartosc) as T;
  if (Array.isArray(wartosc)) return wartosc.map(uporzadkujGleboko) as T;
  if (wartosc && typeof wartosc === "object") {
    return Object.fromEntries(
      Object.entries(wartosc as Record<string, unknown>).map(([k, v]) => [k, uporzadkujGleboko(v)]),
    ) as T;
  }
  return wartosc;
}

/** Zasady do promptu — jedna wersja dla wszystkich generatorów tekstu. */
export const ZASADY_TEKSTU_DO_META = [
  "- Myślniki: tylko zwykły „-”. Nigdy „—” ani „–”.",
  "- NIC o czasie wysyłki ani dostawy (żadnego „wysyłka w 24h”, „paczka jutro”, „ekspresowa dostawa”). Sklep działa w modelu dropship i nie kontroluje kuriera — taka obietnica to reklamacje.",
];
