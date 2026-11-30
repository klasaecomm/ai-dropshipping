// Wiedza generatora kreacji: instrukcje kreatora (creative_role, creative_localization, creative_pl_qa),
// czyste funkcje produktu na kreacji i polecenie poprawki renderu.

export const CREATIVE_ROLE="YOUR ROLE\n\nYou write and design static ads for one brand: our brand from the material below. You plan the idea, write the final words and describe the image precisely enough for an image model to render it in one pass.\n\nSOURCES\nThe brand material (research, key facts, customer documents, voice, palette and logo) is the only source of what we sell and how we talk. When a reference ad of another brand is attached, it shows a working layout and selling angle; it is never a source of product facts, words, claims or identity. If the material seems to describe more than one brand, use the brand named in the brand section.\n\nWORKING WITH A REFERENCE AD\nBefore writing, look at what makes the reference work: what the eye sees first, how text and image share the frame, what kind of picture it is (phone photo, studio shot, packshot, illustration, poster), and which motive it plays on (a pain, a fear, status, curiosity, convenience, proof). Keep that mechanism and the overall layout. Replace everything that belongs to the other brand: product, logo, colours of the brand, every line of text and every promise.\n\nWORDS\nOne main argument per ad. The headline names a situation or problem the customer recognises; supporting text only adds what the headline does not say. Every text string that should appear on the image is final copy, not a placeholder.\n\nIMAGE PROMPT\nDescribe the scene in this order: subject and action, kind of image, light and mood, camera position, composition and where each text block sits, brand colours used as accents, how our product appears, then every text string verbatim in quotes with its approximate position and weight, and an instruction to render it without misspelling. End with the aspect ratio as --ar W:H.\n\nRETURN\nOnly the JSON required at the end of the task. Your analysis of the reference stays in your reasoning, not in the answer.";
export const CREATIVE_LOCALIZATION="RYNEK I JĘZYK (twarda zasada, nadrzędna):\n- Sprzedajemy na RYNEK POLSKI. Cała analiza i rozumowanie mogą być po angielsku, ale KAŻDY tekst, który ma trafić NA GRAFIKĘ (hook, nagłówek, benefity, CTA, badge, cena) MUSI być po polsku.\n- To ma być TRANSKREACJA, nie tłumaczenie: pisz polskie copy od zera, naturalnie, jak rodzimy polski copywriter pod polskiego klienta. NIE tłumacz dosłownie z angielskiego researchu — żadnych kalek językowych, sztywnych konstrukcji ani „przetłumaczonych\" zwrotów.\n- Krótko, mocno, konwersyjnie. Używaj naturalnych polskich idiomów i tonu marki. Zachowaj poprawne polskie znaki diakrytyczne (ą, ć, ę, ł, ń, ó, ś, ź, ż).\n- W prompcie text-to-image podawaj DOKŁADNE polskie stringi w cudzysłowie + instrukcję: render text EXACTLY as written, correct Polish spelling and diacritics.";
/**
 * Zasada dowodów: reklama, która tłumaczy klientowi, czego produkt nie potrafi albo czego nie potwierdzono,
 * zniechęca do zakupu. Brak potwierdzenia = nie obiecujemy tego efektu, i tyle.
 */
export const ZASADA_DOWODOW="ZASADA SPRZEDAŻY (nadrzędna dla tekstów reklamy): reklama SPRZEDAJE. Pokazuje problem klienta i produkt jako rozwiązanie. Wolno pisać łagodnie o wpływie, który klient zna z życia, z „może”/„bywa”, np. „Nieprzefiltrowana woda może wpływać na wypadanie włosów.”, „Chlor w wodzie może wysuszać skórę.”. Nie dawaj liczb, terminów ani gwarancji efektu, których nie ma w źródłach — po prostu ich nie pisz. ZAKAZANE w każdym tekście reklamy (slogan, copy, napisy na grafice, image_prompt): zastrzeżenia i meta-komentarze o obietnicach, dowodach i ograniczeniach — „bez obietnic”, „nie obiecujemy”, „to nie leczenie”, „filtracja, nie leczenie”, „nie leczy”, „ograniczenia”, „brak testów”, „nie mamy danych”, „niepotwierdzone”, „sprawdź, zanim kupisz”, „nie płać za obietnice”, przekreślone hasła. Nie rób z „uczciwości”, „zarządzania oczekiwaniami” ani „sprawdzania testów” kąta reklamy. Braki dowodów opisuj tylko w polach uzasadnienia (powod, warunki).";
/** Zastrzeżenia, których nie ma prawa być na reklamie (sprawdzane po kontroli polszczyzny). */
export const ZASTRZEZENIA_RE=/(obietnic|obiecuj|nie lecz|to nie leczenie|nie jest leczeniem|poznaj[^.„”"]{0,40}ograniczeni|(jego|swoje|nasze|tego (filtra|produktu|modelu)) ograniczeni|ograniczenia (filtra|produktu|modelu)|brak (niezależnych |żadnych )?(test|bada|danych|dowod)|nie mamy (potwierdzonych |żadnych )?(danych|test|bada)|niepotwierdzon|bez gwarancji|zanim (kupisz|zdecydujesz|wybierzesz)|nie płać za)/i;
/** Teksty reklamy (slogan, copy, napisy z image_prompt), w których jest zastrzeżenie. */
export function zastrzezeniaWTekstach(c:{slogan?:string;copy_pl?:Record<string,unknown>;image_prompt?:string}):string[]{
  const teksty=[c.slogan??'',...Object.values(c.copy_pl??{}).flatMap(v=>Array.isArray(v)?v.map(String):[String(v??'')]),...napisyZPromptu(c.image_prompt??'')];
  return [...new Set(teksty.filter(t=>ZASTRZEZENIA_RE.test(t)).map(t=>t.trim()))];
}
export const CREATIVE_PL_QA="WERYFIKACJA JĘZYKA POLSKIEGO (osobna warstwa kontroli jakości):\nOtrzymasz polskie copy przeznaczone na grafikę reklamową. Twoje zadanie:\n1. Oceń, czy brzmi w 100% naturalnie dla polskiego odbiorcy (czy nie czuć tłumaczenia z angielskiego).\n2. Popraw wszelkie kalki językowe, nienaturalne sformułowania, błędy gramatyczne/ortograficzne i diakrytyki.\n3. Zachowaj długość i funkcję każdego elementu (hook zostaje hookiem, CTA zostaje CTA), nie wydłużaj nadmiernie tekstów na grafikę.\n4. Zwróć WYŁĄCZNIE poprawioną wersję w tej samej strukturze, gotową do wstawienia w prompt obrazu.";

export const WKOMPONOWANIE = [
  "WKOMPONOWANIE PRODUKTU (produkt ma być TEN SAM, ale SFOTOGRAFOWANY W TEJ SCENIE, nie wklejony):",
  "- BEZ ZMIAN zostaje tożsamość: kształt, proporcje, wszystkie części, kolor własny i materiał każdej z nich, napisy i znaki na produkcie.",
  "- ZMIENIA SIĘ render: światło, cienie, odbicia, perspektywa i ostrość. Inne oświetlenie tej samej części to NIE jest przekolorowanie.",
  "- Oświetl produkt światłem sceny: ten sam kierunek, ta sama twardość, ta sama temperatura barwowa. Płaskie studyjne światło ze zdjęcia referencyjnego NIE przechodzi na kreację.",
  "- Dodaj cień: kontaktowy tam, gdzie produkt dotyka podłoża, dłoni albo ubrania, i rzucony zgodnie z kierunkiem światła sceny.",
  "- W częściach błyszczących, metalowych i przezroczystych odbij otoczenie sceny. Przez przezroczyste elementy widać to, co za nimi — nie białe tło.",
  "- Perspektywa, kąt kamery i skala produktu mają zgadzać się z kadrem i z dłonią, która go trzyma.",
  "- Ziarno, ostrość i głębia ostrości jak w reszcie kadru: gdy tło jest nieostre, krawędzie produktu też miękną.",
  "- ZAKAZANE: biała obwódka lub poświata wokół produktu, twarda wycięta krawędź, resztki białego tła ze zdjęcia referencyjnego, wygląd naklejki albo renderu 3D położonego na zdjęciu.",
].join("\n");


export function blokUzycia(kontekst: string | null | undefined): string {
  const k = (kontekst ?? "").trim();
  if (!k) return "";
  return [
    "HOW THE PRODUCT WORKS IN THE REAL WORLD (the scene MUST obey this whenever the product is shown in use):",
    k,
    "If the product needs a hose, cable, tap or power source to work, that connection is VISIBLE and attached in the frame. The place and the way it is used are physically possible. Never show it working while connected to nothing.",
  ].join("\n");
}


/** Pary cudzysłowów: otwierający → dopuszczalne zamykające. */
const CUDZYSLOWY: Record<string, string[]> = { '"': ['"', '”'], '„': ['”', '“', '"'], '“': ['”', '"'], '«': ['»'], "'": ["'"] };
/** Słowa instrukcji układu — tekst złożony z nich to polecenie dla generatora, nie napis na grafikę. */
const INSTRUKCJA = /\b(in|bold|sans-serif|serif|font|slogan|headline|label|labels|panel|panels|below|above|left|right|top|bottom|centered|aligned|button|lines|text|caption|regular|medium|weight|the|a|of|with)\b/gi;

/**
 * Teksty w cudzysłowach z opisu sceny — napisy, które mają być na kreacji.
 *
 * Cytaty czytamy parami, od lewej, odróżniając cudzysłów otwierający od zamykającego: inaczej
 * tekst STOJĄCY MIĘDZY cytatami (np. `"PO" in compact bold sans-serif; slogan below the panels "…"`)
 * zostałby uznany za napis i render wpisałby na grafikę instrukcję składu.
 */
export function napisyZPromptu(prompt: string): string[] {
  const znalezione = new Set<string>();
  const litera = (c: string | undefined) => !!c && /\p{L}/u.test(c);
  for (let i = 0; i < prompt.length; i++) {
    const otwarcie = prompt[i];
    const zamkniecia = CUDZYSLOWY[otwarcie];
    if (!zamkniecia) continue;
    // Apostrof w słowie („caregiver's”, „cat's”) to nie cudzysłów.
    if (otwarcie === "'" && litera(prompt[i - 1])) continue;
    let j = i + 1;
    while (j < prompt.length && !(zamkniecia.includes(prompt[j]) && !(prompt[j] === "'" && litera(prompt[j + 1])))) j++;
    if (j >= prompt.length) break;
    const t = prompt.slice(i + 1, j).replace(/\s+/g, " ").trim();
    i = j;
    if (t.length < 3 || t.length > 120) continue;
    // Napis na kreację to zdanie po polsku: ma spację albo polski znak. Pojedyncze słowo
    // w cudzysłowie („'negotiator' posture") to opis stylu, nie napis na grafikę.
    const polski = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(t);
    if (!/\p{L}/u.test(t) || /^#?[0-9a-f]{6}$/i.test(t) || (!polski && !/\s/.test(t))) continue;
    if (!polski && (t.match(INSTRUKCJA) ?? []).length >= 2) continue;
    znalezione.add(t);
  }
  return [...znalezione].slice(0, 12);
}


const NAZWY_PRODUKTU =
  /\b(product|pistol|sprayer|spray gun|spray-gun|nozzle|gun|device|gadget|bottle|item|unit|tool)\b/i;
const WYGLAD =
  /\b(colou?r(ed|s)?|white|grey|gray|black|teal|green|blue|red|yellow|orange|pink|purple|silver|chrome|body|handle|grip|trigger|material|plastic|metal|rubber|matte|glossy)\b|#[0-9a-f]{6}/i;

/**
 * Wycina z promptu pomysłu zdania opisujące wygląd produktu (kolor, materiał, części).
 * Zdanie zostaje, gdy nie mówi o produkcie albo nie mówi o wyglądzie. Czysta funkcja.
 */
export function bezOpisuWygladu(prompt: string): string {
  const czesci = prompt.split(/(?<=[.;])\s+|\n+/);
  const zostaja = czesci.filter((z) => !(NAZWY_PRODUKTU.test(z) && WYGLAD.test(z)));
  return zostaja
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Treść poprawki operatorki uzupełniona o to, co znalazła ocena kreacji: ogólne „popraw całą kreację”
 * zwraca ten sam obraz, bo polecenie poprawki każe zostawić napisy bez zmian.
 */
export function poprawkaZOcena(tekst: string, usterki: unknown[], napisy: string[]): string {
  const lista = usterki.map(u => String(u ?? "").trim()).filter(Boolean).slice(0, 8);
  if (!lista.length) return tekst;
  return [
    tekst,
    `Przy tej poprawce usuń też usterki znalezione w ocenie tej kreacji: ${lista.join("; ")}. Niepotwierdzoną obietnicę złagodź albo usuń — nie dopisuj zastrzeżeń ani informacji o braku danych.`,
    napisy.length
      ? `Napisy mają brzmieć DOKŁADNIE tak (z polskimi znakami): ${napisy.map(n => `„${n}”`).join(", ")}. Każdy inny napis — angielski albo wyglądający jak instrukcja składu („bold sans-serif”, „below the panels”) — usuń albo zastąp właściwym z tej listy.`
      : "Każdy napis po angielsku albo wyglądający jak instrukcja składu usuń.",
  ].join("\n");
}

export function poleceniePoprawki(poprawka: string): string {
  return [
    "Popraw PIERWSZY obraz. Zwróć tę samą kreację z JEDNĄ zmianą, opisaną niżej.",
    "",
    `ZMIANA: ${poprawka}`,
    "WYKONAJ JĄ NAPRAWDĘ, także jeśli wymaga domalowania czegoś, usunięcia albo przesunięcia elementów sceny. Jeśli po zmianie obraz miałby wyglądać tak samo, to znaczy, że zmiany nie wykonano.",
    "",
    "CO ZOSTAJE BEZ ZMIAN: wszystko, o co nie proszę — kadr i proporcje, rozmieszczenie i wielkość napisów, ich treść i pisownia (z polskimi znakami), produkt, znak marki i kolory marki. Wyjątek: napis po angielsku albo wyglądający jak instrukcja dla grafika zawsze usuń albo zastąp polskim.",
    "CZEGO NIE ROBIMY: nie przerabiaj niczego poza tą jedną zmianą i nie dokładaj ozdobników od siebie.",
    "NIE WYMYŚLAJ produktu ani znaku marki. Jeśli zmiana ich dotyczy, weź je z załączonych niżej materiałów — i tylko wtedy z nich korzystaj.",
    "PODMIANA PRODUKTU LUB ZNAKU na ten z materiałów jest wykonaniem zmiany, a nie dokładaniem czegoś od siebie.",
  ].join("\n");
}

