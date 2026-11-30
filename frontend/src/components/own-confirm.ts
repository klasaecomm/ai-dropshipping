import { ASPECTS } from "./own-types";
import { FILM_LENGTHS, FILM_PRESENTERS } from "../../../shared/own-generation";
import { TIME, filmsTime, imagesTime, perCountry, type GenerationSpec } from "../lib/generation";

// Potwierdzenia zleceń „Własnych” w jednym miejscu: każde zlecenie przez start() dostaje opis skutków,
// także rzadkie (kierunki, zasady, grupowanie). Wybór już zapisanego (zdjęcie, ulubiona, cofnięcie) nie przechodzi przez start().
const kreacje = (n: number) => n === 1 ? "kreację" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "kreacje" : "kreacji";
const nowe = (n: number) => n === 1 ? "nowa kreacja" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? `${n} nowe kreacje` : `${n} nowych kreacji`;
const aspectName = (aspect: unknown) => ASPECTS.find(([key]) => key === aspect)?.[1] ?? String(aspect ?? "4:5");
const SIMILAR: Record<string, string> = { blisko: "bardzo podobne", inna_grafika: "ten sam tekst, inna grafika", inny_angle: "nowy angle i grafika" };
const FIX_SCOPE: Record<string, string> = { all: "tekst i grafika", copy: "tylko tekst", graphic: "tylko grafika" };
const FILM_SCOPE: Record<string, string> = { all: "co trzeba", speech: "tekst i głos", shots: "konkretne ujęcia" };
const quote = (text: unknown) => { const t = String(text ?? "").trim(); return t.length > 90 ? `„${t.slice(0, 88)}…”` : `„${t}”`; };

/** Opis skutków zlecenia „Własnych”; markets — kraje nowych prac (seria i film powstają dla każdego). */
export function ownJobSpec(job: Record<string, any>, extra: Record<string, any> | undefined, markets: string[]): GenerationSpec {
  const variant = extra?.variant ? (extra.variant.sku_ids?.length > 1 ? " · mix wariantów produktu" : " · inny wariant produktu") : "";
  const countries = perCountry(markets);
  switch (job.job) {
    case "concepts": {
      const count = Number(job.count ?? 3);
      if (job.source === "pattern") return { title: `Zrobić ${count} ${count === 1 ? "wersję" : count < 5 ? "wersje" : "wersji"} tej reklamy?`,
        creates: `${nowe(count)} w zakładce Własne: ten sam układ i kąt co reklama konkurencji, inny nagłówek i scena${variant}.`, keeps: "Kopia i jej wzór zostają bez zmian.",
        time: imagesTime(count), ...countries, ok: count === 1 ? "Zrób wersję" : `Zrób ${count} wersje` };
      const idea = job.portfolio?.pomysl?.tresc;
      return { title: `Wygenerować ${count} ${kreacje(count)}?`,
        creates: `${nowe(count)} (${aspectName(job.aspect)})${idea ? ` według Twojego pomysłu ${quote(idea)} (tylko ta seria)` : job.angle_id ? " w wybranym kierunku" : " z researchu i zatwierdzonej marki"}${job.portfolio?.mode === "native" ? ", naturalne zdjęcia" : ""}${variant}.`,
        keeps: "Dotychczasowe kreacje zostają w galerii.", time: imagesTime(count), ...countries, ok: count === 1 ? "Generuj kreację" : `Generuj ${count} ${kreacje(count)}` };
    }
    case "film": {
      const count = Number(job.count ?? 1);
      const length = FILM_LENGTHS.find(([key]) => key === job.length)?.[1];
      const presenter = FILM_PRESENTERS.find(([key]) => key === job.presenter)?.[1];
      return { title: count === 1 ? "Wygenerować film?" : `Wygenerować ${count} filmy?`,
        creates: `${count === 1 ? "Rolka" : `${count} rolki`} 9:16 z głosem i napisami${length ? ` (${length.toLowerCase()})` : ""}${presenter && job.presenter !== "auto" ? `, osoba: ${presenter.toLowerCase()}` : ""}${variant}.`,
        keeps: "Dotychczasowe kreacje zostają w galerii.", time: filmsTime(count), ...countries, ok: count === 1 ? "Generuj film" : `Generuj ${count} filmy` };
    }
    case "angles": return { title: "Zaproponować nowe kierunki reklamy?", creates: `Kilka kierunków (problem, odpowiedź produktu, nagłówek) do wyboru w „Kierunek reklamy”${job.podpowiedz ? ` — z podpowiedzi ${quote(job.podpowiedz)}` : ""}.`,
      keeps: "Kreacje się nie zmieniają.", time: TIME.angles, scope: "raz dla produktu", ok: "Zaproponuj kierunki" };
    case "cutout": return { title: "Wyciąć zdjęcie produktu na białe tło?", creates: "Nowa wersja zdjęcia produktu na białym tle do kolejnych kreacji.", keeps: "Oryginalne zdjęcie zostaje.", time: TIME.cutout, ok: "Wytnij zdjęcie" };
    case "render": { const n = Array.isArray(job.concept_ids) ? job.concept_ids.length : 0;
      return { title: `Narysować ${n} ${n === 1 ? "pomysł" : "pomysły"}?`, creates: `Grafiki do ${n} zapisanych pomysłów bez grafiki.`, keeps: "Gotowe kreacje bez zmian.", time: imagesTime(n), ok: "Narysuj" }; }
    case "rerender": return { title: "Narysować kreację ponownie?", creates: "Nowa grafika tej kreacji z tego samego pomysłu.", keeps: "Tekst i pomysł zostają.", time: TIME.rerender, ok: "Narysuj ponownie" };
    case "correct": return { title: "Poprawić kreację?", creates: `Nowa wersja według uwagi ${quote(job.text)} — ${FIX_SCOPE[job.scope] ?? "tekst i grafika"}.`, keeps: "Poprzednia wersja do przywrócenia („Cofnij”).", time: TIME.correct, ok: "Popraw kreację" };
    case "film_fix": return { title: "Poprawić film?", creates: `Autor poprawia scenariusz według uwagi ${quote(job.text)} (${FILM_SCOPE[job.scope] ?? "co trzeba"}); produkcja wymienia tylko to, czego dotyczy uwaga.`,
      keeps: "Gotowe ujęcia i głos zostają; poprzednia wersja do przywrócenia.", time: TIME.depends, ok: "Popraw film" };
    case "variations": { const count = Number(job.count ?? 3);
      return { title: `Zrobić ${count} ${count === 1 ? "podobną" : "podobne"}?`, creates: `${nowe(count)} — ${SIMILAR[job.mode] ?? "podobne"}.`, keeps: "Ta kreacja zostaje bez zmian.", time: TIME.variations, scope: "rynek tej kreacji", ok: "Zrób podobne" }; }
    case "rules_apply": return { title: "Poprawić kreacje pod zasady?", creates: "AI sprawdzi gotowe kreacje i narysuje od nowa tylko te, które łamią zasady.", keeps: "Kreacje zgodne z zasadami bez zmian; poprawione mają „Cofnij”.", time: TIME.rules, scope: "kreacje oglądanego kraju", ok: "Popraw kreacje" };
    case "rules_check": return { title: "Sprawdzić kreacje pod zasady?", creates: "Ocena, które kreacje łamią zasady (oznaczenie na kafelku).", keeps: "Kreacje bez zmian.", time: TIME.rules, ok: "Sprawdź kreacje" };
    case "rule_advice": return { title: "Poprawić brzmienie zasady z AI?", creates: "Propozycja jaśniejszej zasady — zdecydujesz, czy jej użyć.", keeps: "Zasady i kreacje bez zmian.", time: TIME.ruleAdvice, ok: "Popraw z AI" };
    case "angle_groups": return { title: "Pogrupować angle'e?", creates: "AI połączy kreacje bez wybranego angle'a, które uderzają w ten sam ból, w angle'e do porównań.", keeps: "Kreacje bez zmian.", time: TIME.angleGroups, ok: "Pogrupuj" };
    default: return { title: "Uruchomić zlecenie?", creates: "Nowa praca AI dla tego produktu.", time: TIME.depends, ok: "Uruchom" };
  }
}
