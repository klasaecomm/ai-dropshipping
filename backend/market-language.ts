// Język klienta w poleceniach dla modeli. Polecenia techniczne zostają po polsku/angielsku — zmienia się
// wyłącznie język tekstów dla klienta: napisy w rastrze, tekst posta, CTA, scenariusz, mowa, napisy filmu, treści sklepu.
// Rynek PL dostaje DOKŁADNIE dotychczasowe polecenia (te same bajty, te same odciski płatnych operacji), więc polska ścieżka
// i jej zaakceptowana metodyka nie zmieniają się. Inne rynki dostają jawne zamiany każdego wymogu „po polsku”, bez
// sprzecznych resztek: test (market-language.test.ts) sprawdza, że w poleceniu DE nie zostaje żaden wymóg polskiego.
import {DEFAULT_MARKET_ID,type MarketSnapshot,type MarketProfile} from '../shared/markets';

type M=Pick<MarketProfile,'id'|'content_locale'|'speech_locale'|'language'|'pl'|'en'|'country'>;
export type Jezyk={
  polski:boolean;locale:string;speech:string;
  /** Kod ISO 639-1 języka mowy (ElevenLabs language_code, lang w HTML). */ lang:string;
  /** „po niemiecku” */ po:string;
  /** „niemiecki” */ nazwa:string;
  /** „niemieckiego” (dopełniacz: „języka niemieckiego”) */ dop:string;
  /** „German” */ en:string;
  /** „Germany” */ enCountry:string;
  kraj:string;w_kraju:string;znaki:string;
};
export function jezyk(m:M|null|undefined):Jezyk{
  const market=m??{id:DEFAULT_MARKET_ID,content_locale:'pl-PL',speech_locale:'pl-PL',language:'pl',country:'PL',pl:{kraj:'Polska',w_kraju:'w Polsce',jezyk:'polski',po:'po polsku',znaki:'ą, ć, ę, ł, ń, ó, ś, ź, ż'},en:{language:'Polish',country:'Poland'}};
  return {polski:market.id===DEFAULT_MARKET_ID,locale:market.content_locale,speech:market.speech_locale,lang:market.language,po:market.pl.po,nazwa:market.pl.jezyk,dop:market.pl.jezyk.replace(/i$/,'iego'),
    en:market.en.language,enCountry:market.en.country,kraj:market.pl.kraj,w_kraju:market.pl.w_kraju,znaki:market.pl.znaki};
}
/** Podstawia {po},{nazwa},{dop},{locale},{speech},{en},{enCountry},{kraj},{w_kraju},{znaki}. */
export function fill(template:string,j:Jezyk){
  return template.replace(/\{(po|nazwa|dop|locale|speech|lang|en|enCountry|kraj|w_kraju|znaki)\}/g,(_,k:keyof Jezyk)=>String(j[k]));
}
/** PL: oryginał bez zmian. Inny rynek: szablon z frazami rynku. */
export const pick=(j:Jezyk,polish:string,other:string)=>j.polski?polish:fill(other,j);
export class LocalizationGap extends Error {}
/**
 * Lokalizacja istniejącego polecenia jawną listą zamian. Dla PL zwraca tekst bez zmian. Dla innych rynków każda zamiana MUSI
 * trafić (inaczej polecenie zmieniło się bez aktualizacji lokalizacji — błąd zamiast cichego polskiego wymogu w niemieckiej pracy).
 */
export function localize(text:string,j:Jezyk,pairs:readonly (readonly [string|RegExp,string])[]){
  if(j.polski)return text;
  let out=text;
  for(const [from,to] of pairs){
    const next=typeof from==='string'?out.split(from).join(fill(to,j)):out.replace(from,()=>fill(to,j));
    if(next===out)throw new LocalizationGap(`Lokalizacja polecenia: nie znaleziono fragmentu „${String(from).slice(0,80)}”.`);
    out=next;
  }
  return out;
}
/** Krótka nadrzędna zasada języka klienta dla poleceń, w których dotąd język wynikał z polskiego kontekstu. */
export function customerLanguageRule(j:Jezyk){
  return `JĘZYK KLIENTA: klient jest ${j.w_kraju} (${j.locale}). Każdy tekst dla klienta — napisy na obrazie, tekst posta, CTA, scenariusz, mowa i napisy filmu — piszesz ${j.po} (${j.locale}), naturalnie jak rodzimy copywriter dla tego rynku, z poprawną pisownią i znakami (${j.znaki}). To transkreacja tej samej prawdziwej intencji, nie tłumaczenie gotowej reklamy z innego rynku. Fakty produktu, research i opisy techniczne mogą być w innym języku — to materiał, nie tekst do skopiowania. Research powstał na wcześniejszy rynek: lokalne realia (waluta, sklepy, zwyczaje, cytaty klientów innego kraju) nie są faktami o klientach ${j.w_kraju} — przenoś prawdziwe fakty o produkcie i uniwersalne sytuacje użycia, bez wymyślania lokalnych danych. Uzasadnienia, wady i uwagi dla operatora zostają po polsku (panel jest po polsku).${j.lang==='en'?` Językiem klienta jest angielski (${j.locale}): każdy zakaz „angielskich słów/napisów” w tym poleceniu oznacza słowa w innym języku niż ${j.locale}; opisy dla modeli (image_prompt, *_en) nadal piszesz po angielsku.`:''}`;
}
/** Wykrywa w poleceniu dla innego rynku pozostałości wymogu polskich tekstów (do testów i kontroli). Frazy dla operatora dozwolone. */
export function polishResidue(text:string){
  // Zdania o tekstach dla operatora (uzasadnienia, wady, uwagi) celowo zostają po polsku — patrz OPERATOR_CONTEXT.
  return [...text.matchAll(/[^.\n]*(polsk|polszczyzn|Polish|ogonk|Polsce|ą, ć, ę)[^.\n]*/gi)].map(m=>m[0].trim()).filter(s=>!OPERATOR_CONTEXT.test(s));
}
export const marketOf=(s:any):MarketSnapshot|null=>s?.input?.market??null;

// Zdania o tekstach DLA OPERATORA (uzasadnienia, wady, uwagi, streszczenia do panelu) zostają po polsku.
const OPERATOR_CONTEXT=/(operator|defect|publication_issues|issues|dlaczego|uzasadni|uwag|streszcz|notat|tlumaczenie po polsku|tłumaczenie po polsku|powód|panel|reason)/i;
const PROTECT='\u0000PL\u0000';
/** Odmiana przymiotnika „niemiecki” w narzędniku/miejscowniku l.poj.: „niemieckim”. */
const narz=(j:Jezyk)=>j.nazwa+'m';
/**
 * Lokalizacja STAŁYCH poleceń (reguł, nie danych!) na język klienta innego rynku. Dla PL zwraca tekst bez zmian.
 * Nie wolno jej stosować do materiałów (research, fakty, odpowiedzi modeli) — tylko do tekstu poleceń.
 */
export function localizePrompt(text:string,j:Jezyk){
  if(j.polski||!text)return text;
  // 1. „po polsku” w zdaniach o tekstach dla operatora — chronione.
  let out=text.replace(/[^.\n]*po polsku[^.\n]*/g,sentence=>OPERATOR_CONTEXT.test(sentence)?sentence.replace(/po polsku/g,PROTECT):sentence);
  const rules:[RegExp,(m:RegExpMatchArray)=>string][]=[
    [/\bPolish diacritics\b/g,()=>`${j.en} spelling and diacritics`],
    [/\bPolish advertisement\b/g,()=>`${j.en}-language advertisement for customers in ${j.enCountry}`],
    [/\bPolish(?=\s|[,.;:)'"’”]|$)/g,()=>j.en],
    [/RYNEK POLSKI/g,()=>`RYNEK: ${j.kraj.toUpperCase()} (${j.locale})`],
    [/\bpolski rynek\b/gi,()=>`rynek klienta (${j.kraj})`],
    [/\bpolskiego rynku\b/gi,()=>`rynku klienta (${j.kraj})`],
    [/\bpolskiego (klienta|odbiorcy)\b/gi,m=>`${m[1]} ${j.w_kraju}`],
    [/\bpolskim copywriterem\b/gi,()=>`rodzimym copywriterem piszącym ${j.po} dla klientów ${j.w_kraju}`],
    [/\bjako polski ([^.\n,;:]+)/g,m=>`jako ${m[1]} piszący ${j.po} dla klientów ${j.w_kraju}`],
    [/\bpolskiego produktu\b/gi,()=>`produktu dla klientów ${j.w_kraju}`],
    [/\bmówionym polskim\b/gi,()=>`mówionym językiem ${narz(j)}`],
    [/\bnaturalny polski\b/gi,()=>`naturalny język ${j.nazwa}`],
    [/\b[Ww]yłącznie język polski\b/g,m=>`${m[0][0]}yłącznie język ${j.nazwa}`],
    [/\bjęzyk polski\b/gi,()=>`język ${j.nazwa}`],
    [/\btylko polski\b/gi,()=>`tylko język ${j.nazwa}`],
    [/\bzamień na polskie\b/gi,()=>`zamień na napisy w języku ${narz(j)}`],
    [/\(polski, /g,()=>`(${j.nazwa}, `],
    [/\bw Polsce\b/g,()=>j.w_kraju],
    [/\bdo Polski\b/g,()=>`do kraju klienta (${j.kraj})`],
    [/\bpolski copywriter\b/gi,()=>`rodzimy copywriter piszący ${j.po}`],
    [/\bpolski strateg reklam\b/gi,()=>`strateg reklam na rynek klienta (${j.kraj})`],
    [/\bpolskim językiem\b/gi,()=>`językiem ${narz(j)}`],
    [/\bpolskie znaki diakrytyczne\b/gi,()=>`znaki diakrytyczne języka ${j.dop}`],
    [/\bpolskimi znakami\b/gi,()=>`poprawnymi znakami języka ${j.dop}`],
    [/\bpolskie znaki\b/gi,()=>`znaki języka ${j.dop}`],
    [/\bpolskich znaków\b/gi,()=>`znaków języka ${j.dop}`],
    [/\bpolski znak\b/gi,()=>`znak języka ${j.dop}`],
    [/\(ą, ?ć, ?ę, ?ł, ?ń, ?ó, ?ś, ?ź, ?ż\)/g,()=>`(${j.znaki})`],
    [/\bogonkami\b/gi,()=>`poprawnymi znakami języka ${j.dop}`],
    [/\bogonków\b/gi,()=>`znaków języka ${j.dop}`],
    [/\bPolszczyzna naturalna\b/g,()=>`Naturalny język ${j.nazwa}`],
    [/\bpolszczyzna\b/g,()=>`język ${j.nazwa}`],[/\bPolszczyzna\b/g,()=>`Język ${j.nazwa}`],
    [/\bpolszczyzny\b/gi,()=>`języka ${j.dop}`],
    [/\bpolszczyznę\b/gi,()=>`język ${j.nazwa}`],
    [/\bpolszczyzną\b/gi,()=>`językiem ${narz(j)}`],
    [/\bpolszczyźnie\b/gi,()=>`języku ${narz(j)}`],
    // Pozostałe przymiotniki o tekstach: „polskie copy” → „copy w języku niemieckim”, „polskich napisów” → „napisów w języku…”.
    [/\bpolskie zdania rolki\b/gi,()=>`zdania rolki w języku ${narz(j)}`],
    [/\bpolsk(?:i|a|ie|iego|iej|ich|im|imi|ą)\s+(copy|tekst\p{L}*|napis\p{L}*|słow\p{L}*|zdani\p{L}*|string\p{L}*|hasł\p{L}*|treści\p{L}*|idiom\p{L}*|wypowied\p{L}*|rozmow\p{L}*|reklam\p{L}*|lektor\p{L}*|caption\p{L}*|podpis\p{L}*|nagłów\p{L}*|wersj\p{L}*|transkrypc\p{L}*|dialog\p{L}*|mow\p{L}*|głos\p{L}*)/giu,m=>`${m[1]} w języku ${narz(j)}`],
    [/\bpo polsku\b/g,()=>j.po],
    [/\bPo polsku\b/g,()=>j.po.replace(/^p/,'P')],
  ];
  for(const [re,to] of rules)out=out.replace(re,(...args)=>to(args as unknown as RegExpMatchArray));
  return out.split(PROTECT).join('po polsku');
}
/** Pełne polecenie dla innego rynku: zlokalizowane reguły + nadrzędna zasada języka klienta. PL: bez zmian. */
export function withCustomerLanguage(text:string,j:Jezyk){return j.polski?text:`${localizePrompt(text,j)}\n\n${customerLanguageRule(j)}`;}

/** Mowa, napisy i wymowa filmu w języku klienta (scenariusz autora, produkcja, samoocena). PL: pusty — bez zmian. */
export function videoLanguageRule(j:Jezyk){
  if(j.polski)return '';
  return `MOWA, NAPISY I WYMOWA (rynek ${j.kraj}, ${j.speech}): każda wypowiedź, napis w obrazie (on_screen_text) i plik napisów (SRT) są ${j.po}, słowo w słowo ze scenariusza. Mowa ElevenLabs eleven_v4: language_code="${j.lang}", głos brzmiący jak rodzimy mówca ${j.speech}, bez obcego akcentu. Tagi wykonania v4 zostają po angielsku w []. Mapa pronunciation zapisuje fonetykę dla syntezy w języku ${j.dop} (nazwa marki i obce słowa), a napisy używają formy written. Tempo dopasuj do naturalnego tempa mowy w języku ${j.dop}, bez recytowania; cały tekst mieści się w zamówionej długości. Transkrypcja i kontrola audio porównują mowę ze scenariuszem w języku ${j.dop}. Przykładowe wypowiedzi w materiałach są po polsku — kalibrują ton i rytm, nie język. Brak potwierdzonego odsłuchu nadal oznacza „Czeka na odsłuch”, nie gotowość.`;
}
