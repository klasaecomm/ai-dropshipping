import { TIME, perCountry, type GenerationSpec } from "../lib/generation";

// Potwierdzenia startu etapów produktu: przycisk etapu, lista produktów i karta „Szukaj z AI” mówią to samo.
const reklam = (n: number) => n === 1 ? "reklamy" : "reklam";

export type StageStartContext = {
  stage: "ads" | "store" | "supplier" | "research" | "brand" | "creatives";
  /** Etap ma już wynik albo zlecenie — to ponowienie. */
  again: boolean;
  /** Produkt dodany ręcznie / z Instagrama: konkurencję szuka jeden agent (competitor_v1). */
  manual?: boolean;
  /** Sklep bez adresu konkurencji — tylko zdjęcia i oferta AliExpress. */
  storeWithoutUrl?: boolean;
  sourceAds?: number;
  color?: boolean;
  markets?: string[];
};
export function stageStartSpec(c: StageStartContext): GenerationSpec {
  switch (c.stage) {
    case "ads": return c.manual
      ? { title: c.again ? "Szukać konkurencji ponownie?" : "Szukać konkurencji?",
        creates: "Agent ustali markę konkurencji, jej sklep i profil z dowodów (bio, link w bio, strona) i pobierze do 5 najbardziej viralowych rolek tego produktu oraz reklamy z GetHookd. Instagram w zalogowanym Chrome.",
        keeps: "Pobrane pliki, części konkurenta wpisane przez Ciebie i odrzucone reklamy zostają; znalezione linki są punktem startu.", time: TIME.competitor, ok: c.again ? "Szukaj ponownie" : "Szukaj konkurencji" }
      : { title: c.again ? "Szukać reklam ponownie?" : "Szukać reklam konkurencji?",
        creates: "Reklamy tego produktu z GetHookd (do 10 różnych kreacji) i filmy marki z Instagrama i TikToka.",
        keeps: "Pobrane pliki i odrzucone reklamy zostają; nowe dochodzą.", time: TIME.competitor, ok: c.again ? "Szukaj ponownie" : "Szukaj reklam" };
    case "store": return c.storeWithoutUrl
      ? { title: "Pobrać zdjęcia produktu ponownie?", creates: "Zdjęcia i dane oferty AliExpress zapisane od nowa.", keeps: "Twoje zdjęcia produktu zostają.", time: TIME.storePage, ok: "Pobierz zdjęcia" }
      : { title: c.again ? "Pobrać stronę sklepu ponownie?" : "Pobrać stronę sklepu konkurencji?", creates: "Archiwum strony produktu w sklepie konkurencji, jej podgląd oraz zdjęcia i filmy.",
        keeps: "Twoje zdjęcia produktu zostają.", time: TIME.storePage, ok: c.again ? "Pobierz ponownie" : "Pobierz stronę" };
    case "supplier": return { title: c.again ? "Szukać dostawcy od nowa?" : "Szukać dostawcy na AliExpress?",
      creates: "Agent przeszuka AliExpress i wybierze ofertę z tym produktem: wariant, zdjęcie SKU, dostawa do Polski, opinie.",
      keeps: c.again ? "Obecna oferta zostaje Twoim dostawcą, dopóki nie wybierzesz innej." : undefined, time: TIME.supplierSearch, ok: c.again ? "Szukaj od nowa" : "Szukaj dostawcy" };
    case "research": return { title: c.again ? "Zrobić research od nowa?" : "Zrobić research?",
      creates: "Research rynku i dokumenty (awatar, brief oferty, przekonania), a po nim sama powstanie marka do Twojego zatwierdzenia.",
      keeps: c.again ? "Marka i gotowe kreacje zostają; nowy research zastąpi obecny w angle'ach i nowych kreacjach." : undefined, time: `${TIME.research}, potem marka ${TIME.brand}`, ok: c.again ? "Zrób research od nowa" : "Zrób research" };
    case "brand": return { title: c.again ? "Wygenerować nową wersję marki?" : "Stworzyć markę z researchu?",
      creates: "Nazwa, slogan i 3 zestawy (paleta i logo) do wyboru; markę zatwierdzasz Ty.",
      keeps: c.again ? "Obecna wersja zostaje w historii; zatwierdzona marka nie zmienia się, dopóki nie zatwierdzisz nowej." : undefined, time: TIME.brand, ok: c.again ? "Generuj nową wersję" : "Stwórz markę" };
    case "creatives": { const n = c.sourceAds ?? 0; const countries = perCountry(c.markets);
      return { title: `Skopiować ${n === 1 ? "wybraną reklamę" : `${n} wybrane ${reklam(n)}`} konkurencji?`,
        creates: `Nasze wersje dokładnie ${n === 1 ? "tej reklamy" : `tych ${n} ${reklam(n)}`} konkurencji (zdjęcia i filmy) z naszą marką i produktem${c.color ? " w wybranym wariancie" : ""}; filmy czekają potem na Twoją ocenę.`,
        keeps: c.again ? "Dotychczasowe kopie zostają w galerii." : undefined, time: TIME.copies, ...countries, ok: "Kopiuj wybrane" }; }
  }
}
/** Zatwierdzenie marki zleca tylko brakujące pobrania konkurencji; reklamy do skopiowania wybierasz potem sam (backend prepareCopySources). */
export function approveBrandSpec(c: { name?: string; sourceAds?: number; markets?: string[] }): GenerationSpec {
  return { title: `Zatwierdzić markę${c.name ? ` „${c.name}”` : ""}?`,
    creates: c.sourceAds ? `Marka staje się marką produktu. Kopie nie ruszą same — z ${c.sourceAds} ${reklam(c.sourceAds)} konkurencji wybierzesz w zakładce Nasze reklamy te, które kopiujemy.`
      : "Marka staje się marką produktu; brakujące pobrania reklam i sklepu konkurencji ruszą od razu. Reklamy do skopiowania wybierzesz potem w zakładce Nasze reklamy.",
    keeps: "Nazwę, logo i kolory możesz potem poprawić; kopie, Własne i sklep startują dopiero na Twoje polecenie.", time: TIME.competitor, ok: "Zatwierdź markę" };
}
export const supplierLinkSpec = (variant?: string): GenerationSpec => variant
  ? { title: `Ustawić „${variant}” jako główny wariant?`,
    creates: "Agent sprawdzi ten wariant (cena, zdjęcie SKU, dostawa do Polski) i ustawi go jako główny: research, kreacje i zakup testowy.",
    keeps: "Obecny wariant zostaje, dopóki nowy nie przejdzie sprawdzenia; warianty w sklepie wrócą do propozycji dla nowego głównego.", time: TIME.supplierLink, ok: "Zmień główny wariant" }
  : { title: "Sprawdzić tę ofertę AliExpress?",
    creates: "Agent sprawdzi tylko tę ofertę (wariant, zdjęcie SKU, dostawa do Polski) i ustawi ją jako produkt dla klienta.",
    keeps: "Obecna oferta zostaje, dopóki nowa nie przejdzie sprawdzenia; research zostaje, jeśli to ten sam produkt.", time: TIME.supplierLink, ok: "Sprawdź ofertę" };
export const downloadLinksSpec = (n: number): GenerationSpec => ({ title: `Pobrać pliki z ${n} ${n === 1 ? "linku" : "linków"}?`,
  creates: "Agent w zalogowanym Chrome otworzy te rolki i zapisze ich oryginalne pliki w aplikacji.", keeps: "Ustalona konkurencja i dotychczasowe materiały zostają.",
  time: "zwykle kilka minut, przy wielu filmach do godziny", ok: "Pobierz pliki" });
export const researchAgainSpec = (fromAliExpress: boolean): GenerationSpec => ({ title: fromAliExpress ? "Zrobić research od nowa z produktu AliExpress?" : "Zrobić research od nowa?",
  creates: "Nowy research i dokumenty; zastąpi obecny w angle'ach i nowych kreacjach.", keeps: "Marka i gotowe kreacje zostają.", time: TIME.research, ok: "Zrób research od nowa" });
export const extendBudgetSpec = (): GenerationSpec => ({ title: "Zwiększyć limit o 10 USD i wznowić?", creates: "Ta sama praca rusza dalej z zapisanych danych.",
  keeps: "Zrobione kroki i pliki zostają.", time: TIME.depends, cost: "limit etapu +10 USD — górna granica, nie wyliczony koszt", ok: "Zwiększ limit i wznów" });
