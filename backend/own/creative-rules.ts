// Mechanika generatora kreacji, etap 2 „Stwórz własne kreacje”.
/**
 * Zasady kreacji produktu — czysta logika, bez sieci i bazy.
 *
 * Cel: operatorka wpisuje po kolei zasady sceny (np. „produkt stoi na blacie”, „kabel jest
 * podłączony do gniazdka”), AI sprawdza WSZYSTKIE kreacje i poprawia je — ale tylko tam, gdzie
 * zasada dotyczy sceny.
 *
 * Dlatego zasada ma dwie części: CO ma być prawdą i KIEDY to w ogóle dotyczy.
 * Model ocenia każdą zasadę osobno na trzy stany: nie dotyczy tej sceny / spełniona /
 * złamana. Poprawka idzie tylko za złamane — „nie dotyczy" niczego nie rusza.
 */
export type Zasada = { id: string; numer: number; tresc: string; kiedy?: string | null };

export type OcenaZasady = {
  numer: number;
  /** Czy zasada w ogóle dotyczy tej sceny (warunek „kiedy"). */
  dotyczy: boolean;
  /** Dotyczy i nie jest spełniona. */
  zlamana: boolean;
  /** Co konkretnie jest nie tak — po polsku; puste, gdy w porządku. */
  co: string;
};

export type WynikZasad = { zasady: OcenaZasady[]; do_poprawy: boolean; sprawdzono_at: string };

export function zasadaJakoZdanie(z: Pick<Zasada, "numer" | "tresc" | "kiedy">): string {
  const kiedy = (z.kiedy ?? "").trim();
  return `${z.numer}. ${z.tresc.trim()}${kiedy ? ` [DOTYCZY TYLKO, GDY: ${kiedy}]` : ""}`;
}

/** Polecenie dla modelu wzrokowego: oceń każdą zasadę osobno. */
export function promptSprawdzenia(zasady: Zasada[]): string {
  return [
    "You are checking an ad creative (the IMAGE) against the advertiser's scene rules for this product.",
    "For EACH rule decide separately:",
    '- "dotyczy": does the rule apply to THIS scene at all? A rule with a condition in [DOTYCZY TYLKO, GDY: …] applies only when that condition is true in the image (e.g. "w łazience" does not apply to a garden scene). A rule about the product in use does not apply when the product is only shown as a packshot.',
    // Łaskawa ocena („gdy niepewny — false”) przepuszcza widoczne różnice między częściami „przed” i „po”;
    // zasada ma być egzekwowana, nie interpretowana łaskawie.
    '- "zlamana": true when the rule applies and the image does NOT satisfy it literally. Judge like a strict art director, not generously.',
    '  If the rule says two parts must be the same (e.g. the surface in the "before" and "after" parts — same color, texture), compare those parts side by side: ANY visible difference in color, shade, brightness, texture, weave, pattern or material, beyond the one effect the ad demonstrates (e.g. hair vs. no hair), means broken.',
    '  false only when the image satisfies the rule or the relevant part is not visible at all.',
    '- "co": one short sentence in Polish saying what exactly is wrong (e.g. „po lewej szarobeżowa tkanina, po prawej brązowa o innym splocie”); empty string when not broken.',
    "",
    "RULES:",
    ...zasady.map(zasadaJakoZdanie),
    "",
    'Reply JSON only: {"zasady":[{"numer":1,"dotyczy":true,"zlamana":false,"co":""}]} — one entry per rule, same numbers.',
  ].join("\n");
}

/** Luźny odczyt — model potrafi dopisać coś wokół JSON-u albo pominąć zasadę. */
export function odczytajOceny(tekst: string, zasady: Zasada[]): OcenaZasady[] | null {
  const s = tekst.indexOf("{");
  const e = tekst.lastIndexOf("}");
  if (s === -1 || e === -1) return null;
  try {
    const j = JSON.parse(tekst.slice(s, e + 1)) as { zasady?: unknown };
    if (!Array.isArray(j.zasady)) return null;
    const poNumerze = new Map<number, Record<string, unknown>>();
    for (const o of j.zasady)
      if (o && typeof o === "object" && typeof (o as { numer?: unknown }).numer === "number")
        poNumerze.set((o as { numer: number }).numer, o as Record<string, unknown>);
    return zasady.map((z) => {
      const o = poNumerze.get(z.numer);
      const dotyczy = o?.dotyczy !== false;
      // Brak wpisu albo „nie wiem" nie ma prawa uruchamiać płatnej poprawki.
      const zlamana = dotyczy && o?.zlamana === true;
      return {
        numer: z.numer,
        dotyczy,
        zlamana,
        co: zlamana && typeof o?.co === "string" ? o.co.trim() : "",
      };
    });
  } catch {
    return null;
  }
}

/**
 * Złamane zasady jako lista do NOWEGO RENDERU kreacji.
 *
 * Zwykła poprawka obrazu tu nie wystarcza: „przenieś produkt na blat" albo „podłącz kabel" to przebudowa
 * sceny, a model poprawek zmienia detale i oddaje prawie ten sam obraz. Scenę buduje render,
 * więc złamana zasada = render od nowa, z listą tego, co poprzednio wyszło źle.
 */
export function naruszeniaDoRenderu(zasady: Zasada[], oceny: OcenaZasady[]): string {
  const zlamane = oceny.filter((o) => o.zlamana);
  if (zlamane.length === 0) return "";
  const poNumerze = new Map(zasady.map((z) => [z.numer, z]));
  return zlamane
    .map((o) => {
      const z = poNumerze.get(o.numer);
      return `- ${z?.tresc.trim() ?? `zasada ${o.numer}`}${o.co ? ` (poprzednio: ${o.co})` : ""}`;
    })
    .join("\n");
}

/** Dopisek do promptu renderu, gdy kreacja jest robiona od nowa z powodu złamanych zasad. */
export function blokNaruszen(naruszenia: string | null | undefined): string {
  const n = (naruszenia ?? "").trim();
  if (!n) return "";
  return [
    "THE PREVIOUS RENDER OF THIS CREATIVE BROKE THE RULES BELOW. Build the scene so that each of them is clearly, visibly satisfied — even where the scene description above suggests otherwise:",
    n,
  ].join("\n");
}

/** Blok do promptu każdego NOWEGO renderu — zasady zapisane na produkcie działają w przód. */
export function blokZasad(zasady: Pick<Zasada, "numer" | "tresc" | "kiedy">[]): string {
  if (zasady.length === 0) return "";
  return [
    "PRODUCT SCENE RULES from the advertiser. They OVERRIDE the scene description above wherever the two conflict. Obey every rule that applies to this scene; a rule with a condition in [DOTYCZY TYLKO, GDY: …] applies only when that condition is true here:",
    ...zasady.map(zasadaJakoZdanie),
  ].join("\n");
}

/**
 * DORADCA ZASAD — czy zasada jest napisana tak, żeby model ją zrozumiał i umiał sprawdzić.
 *
 * Cel: poprawka zasady proponowana przez doradcę ma się stosować automatycznie. Trzy rzeczy psują zasady:
 * ogólnik, którego nie da się sprawdzić na obrazie („wygląda realistycznie"), warunek
 * „kiedy dotyczy", który wyklucza właśnie te kreacje, o które chodzi („scena w wannie"
 * przy zasadzie „pies stoi w wannie"), i powtórka zasady już wpisanej.
 */
export type RadaZasady = {
  /** Zasada jest dobra tak, jak jest — można zapisać bez pytania. */
  ok: boolean;
  /** Dlaczego AI proponuje zmianę — jedno, dwa zdania po polsku; puste, gdy ok. */
  uwagi: string;
  tresc: string;
  kiedy: string;
  /** Numer istniejącej zasady, która mówi to samo; null, gdy nie ma powtórki. */
  powtarza: number | null;
};

export function promptDoradcy(
  nowa: { tresc: string; kiedy?: string | null },
  istniejace: Pick<Zasada, "numer" | "tresc" | "kiedy">[],
  produkt: { nazwa?: string | null; kontekst?: string | null },
): string {
  return [
    "Jesteś redaktorem ZASAD SCENY dla kreacji reklamowych jednego produktu. Zasadę czytają potem dwa modele: model obrazu (ma zbudować scenę zgodną z zasadą) i model wzrokowy (ogląda gotową kreację i ocenia: nie dotyczy / spełniona / złamana). Twoje zadanie: ocenić, czy zasada operatorki zadziała, i w razie potrzeby zaproponować lepsze brzmienie. Pisz po polsku, prosto.",
    "",
    `PRODUKT: ${produkt.nazwa?.trim() || "(bez nazwy)"}`,
    produkt.kontekst?.trim() ? `JAK DZIAŁA: ${produkt.kontekst.trim()}` : "",
    "",
    "ZASADA OPERATORKI:",
    `- co ma być prawdą: ${nowa.tresc.trim()}`,
    `- kiedy dotyczy: ${(nowa.kiedy ?? "").trim() || "(puste = zawsze)"}`,
    "",
    "ZASADY JUŻ WPISANE:",
    istniejace.length ? istniejace.map(zasadaJakoZdanie).join("\n") : "(brak)",
    "",
    "SPRAWDŹ:",
    "1. SPRAWDZALNOŚĆ: czy da się to ocenić, patrząc na jeden obraz? Ogólniki („wygląda realistycznie”, „ładnie”, „profesjonalnie”) zamień na to, co WIDAĆ: światło, cień, co czego dotyka, skąd dokąd biegnie, gdzie kto stoi.",
    "2. TREŚĆ mówi, co MA BYĆ (stan pożądany), nie co jest źle. „Pies nie jest w wannie” → „Pies stoi w wannie albo brodziku”.",
    "3. WARUNEK „kiedy dotyczy” opisuje TYP SCENY albo STYL kreacji (łazienka / na dworze / kreacja wygląda jak zdjęcie), nigdy stan, który zasada ma dopiero wymusić. Zasada „pies stoi w wannie” z warunkiem „scena w wannie” jest bez sensu: kreacja z psem poza wanną by jej nie podlegała. Warunek zbędny usuń (puste = zawsze).",
    "4. JEDNA zasada = JEDNA rzecz. Jeśli operatorka wpisała dwie naraz, zostaw ważniejszą i w uwagach napisz, żeby drugą dodała osobno.",
    "5. POWTÓRKA: jeśli któraś wpisana zasada mówi to samo, podaj jej numer.",
    "6. Nie zmieniaj intencji operatorki i nie dopisuj wymagań, których nie podała. Jeśli zasada jest dobra, zwróć ją bez zmian z ok=true.",
    "",
    'Zwróć WYŁĄCZNIE JSON: {"ok": true|false, "uwagi": "co i dlaczego zmieniasz; puste gdy ok", "tresc": "proponowane brzmienie", "kiedy": "proponowany warunek albo pusty string", "powtarza": numer|null}',
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/** Odczyt rady; gdy model zawiedzie, zasada operatorki przechodzi bez zmian. */
export function odczytajRade(
  tekst: string,
  nowa: { tresc: string; kiedy?: string | null },
): RadaZasady {
  const bezZmian: RadaZasady = {
    ok: true,
    uwagi: "",
    tresc: nowa.tresc.trim(),
    kiedy: (nowa.kiedy ?? "").trim(),
    powtarza: null,
  };
  const s = tekst.indexOf("{");
  const e = tekst.lastIndexOf("}");
  if (s === -1 || e === -1) return bezZmian;
  try {
    const j = JSON.parse(tekst.slice(s, e + 1)) as Record<string, unknown>;
    const tresc = typeof j.tresc === "string" && j.tresc.trim() ? j.tresc.trim() : bezZmian.tresc;
    const kiedy = typeof j.kiedy === "string" ? j.kiedy.trim() : bezZmian.kiedy;
    const powtarza =
      typeof j.powtarza === "number" && Number.isInteger(j.powtarza) ? j.powtarza : null;
    const takaSama = tresc === bezZmian.tresc && kiedy === bezZmian.kiedy;
    return {
      // „ok" z ust modelu nie wystarcza: jeśli zaproponował inne brzmienie, pokazujemy je.
      ok: j.ok === true && takaSama && powtarza == null,
      uwagi: typeof j.uwagi === "string" ? j.uwagi.trim() : "",
      tresc,
      kiedy,
      powtarza,
    };
  } catch {
    return bezZmian;
  }
}
