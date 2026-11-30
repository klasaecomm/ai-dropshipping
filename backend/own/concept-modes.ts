// Mechanika generatora kreacji, etap 2 „Stwórz własne kreacje”.
/**
 * Dwa tryby pomysłu reklamowego i bramka przed nimi.
 *
 *  1. OD ZERA — pomysł wynika z researchu emocji i problemów klienta.
 *     Konkurent nie jest tu w ogóle potrzebny; typ konceptu bierze się
 *     z listy TYPY_KONCEPTOW.
 *
 *  2. SWIPE — reklama konkurenta daje STRUKTURĘ i kąt psychologiczny;
 *     słowa i produkt są nasze.
 *
 * Bez pierwszego trybu każdy pomysł musiałby mieć przypięty obraz konkurenta,
 * a research byłby tylko dodatkiem do wzorca.
 *
 * BRAMKA: przed jakąkolwiek kreacją potrzebny jest kontekst marki. Bez
 * dokumentów podstawowych generator się zatrzymuje i mówi, czego brakuje.
 */

/** Typy konceptów, w stałej kolejności. */
export const TYPY_KONCEPTOW = [
  "przed i po",
  "scenariusz koszmaru",
  "porównanie",
  "wielka obietnica",
  "oferta na pierwszym planie",
  "jak z prasy",
  "powody, dla których",
  "cechy i korzyści",
  "my kontra oni",
  "opinia klienta",
  "humor",
] as const;

export type TypKonceptu = (typeof TYPY_KONCEPTOW)[number];

/**
 * Czarny charakter: część kreacji pokazuje, skąd bierze się problem, a nie tylko rozwiązanie (np. zanieczyszczenia
 * w rurach i twarda woda jako przyczyna problemów
 * ze skórą i włosami). Połowa kreacji zlecenia z researchu jest o PRZYCZYNIE problemu; produkt na zmianę
 * mały na końcu albo wcale (tylko logo). Dotyczy wszystkich produktów — czarny charakter każdego bierzemy z jego researchu.
 */
export const TYP_PROBLEM = "czarny charakter";
export const TYP_PROBLEM_BEZ_PRODUKTU = "czarny charakter · bez produktu";
export const jestProblem = (typ: string | null | undefined) => typ === TYP_PROBLEM || typ === TYP_PROBLEM_BEZ_PRODUKTU;
/** Pozycja i (0…) zlecenia jest o problemie: na zmianę z kreacjami „problem + rozwiązanie”, licząc wszystkie pomysły produktu. */
export const pozycjaProblemu = (dotad: number, i: number) => (dotad + i) % 2 === 1;
export function blokProblemu(bezProduktu: boolean): string {
  return [
    "KREACJA O PROBLEMIE — CZARNY CHARAKTER (decyzja operatorki, ma pierwszeństwo nad typem konceptu i ujęciem produktu): bohaterem tej kreacji jest PRZYCZYNA problemu klienta z researchu — to, co mu szkodzi, a czego często nie zauważa albo nie łączy ze swoim kłopotem (np. przy filtrze prysznicowym: osad i zanieczyszczenia w rurach, twarda, chlorowana woda w mieście → podrażniona, przesuszona skóra, matowe, łamliwe włosy). Nie rozwiązanie i nie produkt.",
    "Nagłówek nazywa czarny charakter i jego skutek, tak żeby klient pomyślał „o tym nie wiedziałem / to dlatego” (np. „Co płynie z Twoich rur prosto na skórę?”). Obraz pokazuje problem: przyczynę z bliska (osad, kamień, zanieczyszczenie, zużyta rzecz) albo jej skutek u człowieka.",
    "Fakty o przyczynie bierz z researchu i screenów; łagodnie („może”, „bywa”), bez wymyślonych liczb, badań i straszenia chorobami.",
    bezProduktu
      ? "PRODUKTU NA GRAFICE NIE POKAZUJ — tylko problem i logo marki; produkt pojawi się w tekście reklamy pod grafiką. Wyjątek od reguły „pokaż produkt”."
      : "Produkt mały, na końcu (róg albo dół grafiki, przy logo) jako wyjście z sytuacji — problem zajmuje prawie całą grafikę.",
  ].join("\n");
}

export type Dokumenty = {
  result_markdown?: string | null;
  avatar_markdown?: string | null;
  offer_brief_markdown?: string | null;
  beliefs_markdown?: string | null;
} | null;

/**
 * Czego brakuje, żeby wolno było generować. `null` = wszystko jest.
 * Sprawdzamy komplet: raport i trzy dokumenty. Sam raport to nie „foundational
 * docs" — avatar, brief oferty i przekonania są tym, co metodyka każe wstawić.
 */
export function brakDoGenerowania(pr: Dokumenty): string | null {
  const jest = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  if (!pr || !jest(pr.result_markdown)) {
    return "Brak deep researchu — najpierw zrób research produktu na jego karcie.";
  }
  const brakujace = [
    !jest(pr.avatar_markdown) ? "karty awatara" : null,
    !jest(pr.offer_brief_markdown) ? "briefu oferty" : null,
    !jest(pr.beliefs_markdown) ? "przekonań klienta" : null,
  ].filter(Boolean);
  if (brakujace.length) {
    return `Brak dokumentów podstawowych (${brakujace.join(", ")}) — wygeneruj je w zakładce Research produktu.`;
  }
  return null;
}

/**
 * Kolejny typ konceptu, którego jeszcze nie użyto; gdy wszystkie były — od
 * najrzadziej użytego. Dzięki temu dziesięć pomysłów „od zera" to dziesięć
 * różnych rodzajów reklam, nie dziesięć „wielkich obietnic".
 */
export function kolejnyTyp(uzyte: ReadonlyArray<string | null | undefined>): TypKonceptu {
  const ile = new Map<string, number>();
  for (const u of uzyte) {
    const k = (u ?? "").trim().toLowerCase();
    if (k) ile.set(k, (ile.get(k) ?? 0) + 1);
  }
  let najlepszy: TypKonceptu = TYPY_KONCEPTOW[0];
  let min = Number.POSITIVE_INFINITY;
  for (const t of TYPY_KONCEPTOW) {
    const n = ile.get(t) ?? 0;
    if (n < min) {
      min = n;
      najlepszy = t;
    }
  }
  return najlepszy;
}

export type Wzorzec = {
  url: string;
  /** Tekst reklamy konkurenta z biblioteki — do rozłożenia na hook, obietnicę i CTA. */
  tekst?: string | null;
  /** Wzorzec reklamy i ból marki, które kwalifikacja już opisała. */
  wzorzecMarki?: string | null;
  bolMarki?: string | null;
};

type WspolneWejscie = {
  produkt: string;
  aspect: string;
  wykluczenia: string;
};

/** Polecenie w trybie „swipe": konkurent daje strukturę, research daje treść. */
/**
 * W PROMPCIE OBRAZU NIE OPISUJEMY WYGLĄDU PRODUKTU.
 *
 * Model pomysłów nie widzi zdjęcia produktu, więc
 * zgaduje kolory i materiały, a model obrazu wierzy tekstowi i przemalowuje produkt. Wygląd produktu ma
 * jedno źródło: zdjęcie referencyjne, które render dokłada do promptu jako OBRAZ B.
 */
export const REGULA_WYGLADU_PRODUKTU =
  'W image_prompt NIE opisuj wyglądu produktu — ani kolorów, ani materiałów, ani kształtu (nie zgadujesz, nie widzisz jego zdjęcia). O produkcie pisz wyłącznie: "our product exactly as in the attached reference photo (IMAGE B), reproduced 1:1, colors untouched". Opisuj resztę: scenę, osobę, światło, układ, teksty, kolory tła i sceny (ze wzoru albo stylu tej pozycji); kolory marki tylko jako drobny akcent (logo, przycisk, plakietka).';

export function polecenieZeWzorca(w: WspolneWejscie & { wzorzec: Wzorzec }): string {
  const { wzorzec } = w;
  const kontekst = [
    wzorzec.tekst ? `Tekst tej reklamy (z biblioteki): „${wzorzec.tekst.slice(0, 600)}"` : null,
    wzorzec.wzorzecMarki
      ? `Wzorzec reklam tej marki wg kwalifikacji: ${wzorzec.wzorzecMarki}`
      : null,
    wzorzec.bolMarki ? `Ból, na który ta marka gra: ${wzorzec.bolMarki}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  // Panel ai: obraz wzorca idzie do modelu jako załącznik pytania (Sol widzi obrazy), nie jako adres do otwarcia.
  return `Reklama konkurencji ZAŁĄCZONA do tego pytania jako obraz to wzorzec STRUKTURY i kąta psychologicznego — OBEJRZYJ JĄ DOKŁADNIE, zanim odpowiesz.
${kontekst ? `${kontekst}\n` : ""}
Najpierw rozłóż ten wzorzec (dla siebie, nie w odpowiedzi): hierarchia wizualna, hook, obietnica, CTA, kąt psychologiczny. Zachowaj to, co w nim działa strukturalnie. Słowa, produkt i marka są NASZE — bierz je z kluczowych faktów i dokumentów powyżej, nie z reklamy konkurenta.

Odwzoruj JEDNĄ reklamę źródłową dla naszego produktu "${w.produkt}".

Dotychczasowe kreacje (informacyjnie; nie zmieniaj angle’u wzorca, żeby sztucznie uniknąć powtórek):
${w.wykluczenia}

Wymogi:
- Slogan i całe copy PO POLSKU, naturalnie (transkreacja, nie tłumaczenie), z polskimi znakami.
- Zachowaj TEN SAM kąt psychologiczny i układ co wybrany wzorzec. Zmieniaj tylko markę, produkt, język i fakty oferty. Nie przenoś cudzych opinii, wyników, gwarancji ani liczb na naszą markę.
- image_prompt: gotowy, copy-paste prompt text-to-image (premium model) z DOKŁADNYMI polskimi tekstami w cudzysłowie i "render text exactly, correct Polish diacritics"; kolory tła i sceny jak na wzorcu, kolory marki tylko jako drobny akcent (logo, przycisk, plakietka); --ar ${w.aspect}.
- ${REGULA_WYGLADU_PRODUKTU}
- angle: jedno zdanie po polsku, czym ta reklama bierze (kąt przekazu).

Zwróć WYŁĄCZNIE JSON:
{"angle":"...","slogan":"...","copy_pl":{"hook":"...","headline":"...","benefits":["..."],"cta":"...","badge":"..."},"image_prompt":"..."}`;
}

/**
 * „Zrób taką dla innego produktu”: udany wygląd kreacji jednego produktu przenosimy na inny.
 * Z kreacji INNEGO naszego produktu bierzemy wyłącznie wygląd; teksty i kąt piszemy od nowa z researchu tego produktu.
 */
export function polecenieZWygladuKreacji(w: WspolneWejscie & { wersja: number }): string {
  return `Obraz ZAŁĄCZONY jako wzór to kreacja INNEGO naszego produktu — OBEJRZYJ GO DOKŁADNIE. Bierzesz z niego WYŁĄCZNIE WYGLĄD: układ i kompozycję, kolory tła i sceny, światło, nastrój, typografię i rozmieszczenie elementów graficznych (napisy, plakietki, przyciski). Produkt na wzorze to INNY produkt — nie opisuj go i nie przenoś.

Napisz NOWĄ reklamę dla naszego produktu "${w.produkt}" z kluczowych faktów i dokumentów powyżej: nowy nagłówek, nowe teksty i własny kąt przekazu. Nie kopiuj nagłówka ani haseł wzoru.${w.wersja > 1 ? `\nTo wersja ${w.wersja}: ten sam wygląd wzoru, ale inny nagłówek i inny argument niż poprzednie wersje.` : ""}

Dotychczasowe kreacje (nie powtarzaj ich nagłówków):
${w.wykluczenia}

Wymogi:
- Slogan i całe copy PO POLSKU, naturalnie, z polskimi znakami.
- image_prompt: gotowy prompt text-to-image (premium model), który opisuje WYGLĄD WZORU — kolory, tło, światło, układ, styl napisów — z naszym produktem i z DOKŁADNYMI polskimi tekstami w cudzysłowie; "render text exactly, correct Polish diacritics"; --ar ${w.aspect}.
- ${REGULA_WYGLADU_PRODUKTU}
- angle: jedno zdanie po polsku, czym ta reklama bierze (kąt przekazu).

Zwróć WYŁĄCZNIE JSON:
{"angle":"...","slogan":"...","copy_pl":{"hook":"...","headline":"...","benefits":["..."],"cta":"...","badge":"..."},"image_prompt":"..."}`;
}

/** Polecenie w trybie „od zera": research jest jedynym źródłem, typ konceptu z TYPY_KONCEPTOW. */
/**
 * Różnorodność: bez tej reguły każda kreacja miała nagłówek,
 * rząd ikon z tymi samymi korzyściami, przycisk i plakietkę. Ikony, CTA i plakietka tylko tam, gdzie wymaga ich typ.
 */
export const TYPY_Z_LISTA_KORZYSCI = ["cechy i korzyści", "oferta na pierwszym planie", "my kontra oni", "powody, dla których"];
export function regulaNapisow(typ: string): string {
  return TYPY_Z_LISTA_KORZYSCI.includes(typ)
    ? "Napisy na grafice: ten typ może mieć krótką listę korzyści, CTA i plakietkę — ale korzyści mają wynikać z GŁÓWNEGO ARGUMENTU, nie być ogólną listą cech produktu."
    : "Napisy na grafice: nagłówek i najwyżej jedno zdanie wsparcia, scena robi resztę. NIE rysuj rzędu ikon z korzyściami, przycisku CTA ani plakietki (w JSON: benefits = [], cta i badge puste) — nie wyliczaj ogólnych korzyści produktu.";
}
/**
 * Seria z jednego angle'a: ten sam angle, ale nie ciągle ten sam nagłówek (bez tej reguły wszystkie
 * pomysły serii dostają niemal identyczny nagłówek). Każdy pomysł serii dostaje inny styl nagłówka.
 */
export const STYLE_NAGLOWKOW = [
  "pytanie o ten ból — innymi słowami niż przykładowy hak",
  "cytat klienta w pierwszej osobie, tak jak by to powiedział znajomemu",
  "mocne, krótkie stwierdzenie, które nazywa problem wprost",
  "konkretna sytuacja z życia, w której ten ból wraca (kiedy, gdzie)",
  "kontrast: jak jest teraz → jak może być",
  "efekt, który klient poczuje — w czasie teraźniejszym, bez liczb",
];
export function polecenieZResearchu(w: WspolneWejscie & { typ: TypKonceptu; argument?: string | null; wybranyAngle?: boolean; stylNaglowka?: string | null }): string {
  return `Użyj researchu emocjonalnego z kluczowych faktów i dokumentów powyżej, żeby stworzyć JEDEN mocny, emocjonalnie rezonujący pomysł statycznej reklamy obrazkowej dla naszego produktu "${w.produkt}".

TYP KONCEPTU NA TEN POMYSŁ: ${w.typ}.
(Lista typów wg metodyki: ${TYPY_KONCEPTOW.join(", ")}. Trzymaj się wskazanego.)
${w.argument && w.wybranyAngle ? `
ANGLE WYBRANY PRZEZ OPERATORKĘ (trzymaj się go): ${w.argument}
Wszystkie pomysły tej serii mają TEN SAM angle — ten pomysł różni się od pozostałych typem reklamy, sceną, bohaterem, wykonaniem i NAGŁÓWKIEM, nie argumentem. Nagłówek ma od razu nazywać ten ból albo pragnienie klienta, ale NIE kopiuj przykładowego haka — napisz własny.${w.stylNaglowka ? `\nSTYL NAGŁÓWKA TEGO POMYSŁU: ${w.stylNaglowka}. Pozostałe pomysły serii mają inne style, więc nagłówek ma brzmieć zupełnie inaczej niż w nich.` : ""}
` : w.argument ? `
GŁÓWNY ARGUMENT TEGO POMYSŁU: ${w.argument}
Pozostałe pomysły z tej serii dostały INNE argumenty — trzymaj się tego jednego i nie dokładaj argumentów z innych pomysłów.
` : ""}
Punkt wyjścia to ból, pragnienie albo obiekcja klienta z researchu — nie cecha produktu. Big idea i unikalny mechanizm z kluczowych faktów mają być widoczne w przekazie. Cytaty klientów wolno przekształcić w hook.

${w.wybranyAngle ? "NIE POWTARZAJ tych sloganów ani ich rdzenia (te same kluczowe słowa w innym szyku to też powtórka) — inne sformułowanie i inna scena (angle zostaje ten sam):" : "NIE POWTARZAJ tych już użytych sloganów/kątów ani ich rdzenia (te same kluczowe słowa w innym szyku to też powtórka) — muszą się różnić tematem, obietnicą i sformułowaniem:"}
${w.wykluczenia}

Wymogi:
- Slogan i całe copy PO POLSKU, naturalnie, z polskimi znakami.
- image_prompt: gotowy, copy-paste prompt text-to-image (premium model): temat i akcja, styl, światło, kadr, układ, kolory tła i sceny (ze wzoru albo stylu), kolory marki tylko jako drobny akcent (logo, przycisk, plakietka), DOKŁADNE polskie teksty w cudzysłowie z "render text exactly, correct Polish diacritics"; --ar ${w.aspect}.
- ${REGULA_WYGLADU_PRODUKTU}
- ${regulaNapisow(w.typ)}
- Ujęcie produktu dobierz do wzoru albo stylu tej pozycji: sam produkt na kolorowym tle, zbliżenie detalu, flat lay, grafika z dużym napisem, scena problemu, w dłoni albo w użyciu — nie ten sam packshot ani ta sama scena użycia co na innych kreacjach. Miejsce użycia (np. łazienka, prysznic) pokazuj tylko wtedy, gdy wymaga tego wzór albo styl tej pozycji.
- angle: jedno zdanie po polsku, czym ta reklama bierze (kąt przekazu).

Zwróć WYŁĄCZNIE JSON:
{"angle":"...","slogan":"...","copy_pl":{"hook":"...","headline":"...","benefits":["..."],"cta":"...","badge":"..."},"image_prompt":"..."}`;
}

/**
 * Polecenie w trybie „mój pomysł": kierunek daje operatorka, rzemiosło model.
 *
 * PO CO: dwa istniejące tryby zakładają, że pomysł ma skądś przyjść — z reklamy
 * konkurencji albo z researchu. Operatorka bywa trzecim źródłem: widzi coś w praniu,
 * słyszy zdanie od klienta, ma przeczucie. Dotąd nie miała jak tego wpisać — mogła
 * najwyżej generować w kółko i czekać, aż wyjdzie coś zbliżonego.
 *
 * JEJ ZDANIE JEST POLECENIEM, NIE INSPIRACJĄ. Model ma je rozwinąć do formy, którą
 * przyjmuje generator obrazu — a nie „poprawić" na coś, co uważa za lepsze. Research
 * i marka zostają w tle jako materiał, żeby copy trzymało się faktów i tonu.
 */
export function polecenieZWlasnegoPomyslu(w: WspolneWejscie & { pomysl: string }): string {
  return `Operatorka podała WŁASNY POMYSŁ na statyczną reklamę obrazkową naszego produktu "${w.produkt}". Rozwiń go do gotowego konceptu.

POMYSŁ OPERATORKI (to jest polecenie, nie inspiracja):
„${w.pomysl}"

ZASADA NADRZĘDNA: ten pomysł ma zostać rozpoznawalny w wyniku. Nie zamieniaj go na inny,
nawet jeśli masz lepszy. Twoja robota to rzemiosło: dobrać scenę, układ, hierarchię
i sformułowania tak, żeby TEN pomysł zadziałał jako reklama.

Czego brakuje — dopowiedz z researchu i kluczowych faktów powyżej: ból, którego pomysł
dotyka, obietnicę, dowód, CTA. Gdy pomysł mówi tylko o obrazku, tekst dobierz do niego;
gdy mówi tylko o haśle, dobierz do niego scenę.

NIE POWTARZAJ tych już użytych sloganów/kątów ani ich rdzenia (te same kluczowe słowa w innym szyku to też powtórka):
${w.wykluczenia}

Wymogi:
- Slogan i całe copy PO POLSKU, naturalnie, z polskimi znakami.
- image_prompt: gotowy, copy-paste prompt text-to-image (premium model): temat i akcja, styl, światło, kadr, układ, kolory tła i sceny (ze wzoru albo stylu), kolory marki tylko jako drobny akcent (logo, przycisk, plakietka), DOKŁADNE polskie teksty w cudzysłowie z "render text exactly, correct Polish diacritics"; --ar ${w.aspect}.
- ${REGULA_WYGLADU_PRODUKTU}
- angle: jedno zdanie po polsku, czym ta reklama bierze — ma odpowiadać pomysłowi operatorki.

Zwróć WYŁĄCZNIE JSON:
{"angle":"...","slogan":"...","copy_pl":{"hook":"...","headline":"...","benefits":["..."],"cta":"...","badge":"..."},"image_prompt":"..."}`;
}
