import { createHash } from 'node:crypto';
import { z } from 'zod';
import { supplierBlock } from '../research-single';
import { researchProductKey } from '../research-source';
import { factsFlow } from './product-facts';
import { brandContext, type ResearchDocs, researchBlock } from './prompts';
import { creativeSelected } from '../product-colors';

export const BRIEF_FLOW='brief_v2';
export const briefFlow=(s:any)=>s.input.options?.own_flow===BRIEF_FLOW;
/** Zlecenie „Własnych” jako jedna sesja agenta (own/session.ts). Bez briefu i bez pytania o opis zdjęcia:
 * agent sam czyta research, ofertę SKU i zdjęcia (research i oferta są źródłem danych). */
export const OWN_SESSION_FLOW='session_v1';
export const sessionFlow=(s:any)=>s.input.options?.agent_flow===OWN_SESSION_FLOW;
export function adBriefKey(s:any,facts:any){
  return createHash('sha256').update(JSON.stringify({policy:BRIEF_FLOW,product:researchProductKey(creativeSelected(s)),
    research:s.input.previous_sessions?.research??null,documents:s.input.previous?.research?.documents,facts:s.input.previous?.research?.key_facts,
    photo:facts.photo_asset_id,usage:facts.uzycie,...(factsFlow(s)?{appearance:facts.wyglad,source:facts.source_key}:{})})).digest('hex');
}
const str={type:'string'};
const strings={type:'array',items:str};
const Selling=z.object({product_name:z.string().trim().min(3),audience:z.string().trim().min(5),problems:z.array(z.string()).min(1),
  benefits:z.array(z.object({feature:z.string(),mechanism:z.string(),benefit:z.string()})).min(1),angles:z.array(z.string()).min(1),language:z.array(z.string()),usage:z.string()});
export type AdBrief={selling:z.infer<typeof Selling>;internal:{unknowns:string[];excluded_claims:string[]}};
export const BriefShape=z.object({status:z.enum(['ready','refused']),reason:z.string(),selling:Selling.nullable(),internal:z.object({unknowns:z.array(z.string()),excluded_claims:z.array(z.string())}).nullable()});
export const BRIEF_SCHEMA={type:'object',required:['status','reason','selling','internal'],properties:{status:{type:'string',enum:['ready','refused']},reason:str,
  selling:{type:['object','null'],required:['product_name','audience','problems','benefits','angles','language','usage'],properties:{product_name:str,audience:str,problems:strings,
    benefits:{type:'array',items:{type:'object',required:['feature','mechanism','benefit'],properties:{feature:str,mechanism:str,benefit:str}}},angles:strings,language:strings,usage:str}},
  internal:{type:['object','null'],required:['unknowns','excluded_claims'],properties:{unknowns:strings,excluded_claims:strings}}}};
export function briefPrompt(selected:any,facts:any,docs:ResearchDocs){
  return `Przygotuj BRIEF REKLAMOWY faktycznego produktu z AliExpress. Research jest materiałem badacza, nie gotowym copy. Reklama ma pokazywać konkretny problem klienta i pożytek z tego produktu, naturalnym polskim językiem.
${supplierBlock(selected)}
Zdjęcie w załączniku przedstawia wybrany SKU. Opis spisany ze zdjęcia: ${facts.wyglad??''}. Fizyczne użycie: ${facts.uzycie??''}.
W selling umieść tylko materiał, z którego da się pisać reklamy: potoczną nazwę produktu, faktycznych odbiorców, codzienne problemy, korzyści wynikające z cech SKU (cecha → mechanizm → korzyść), różne kąty, język klientów i sposób użycia. Parametry, konstrukcja i zwykłe funkcje opisane w ofercie faktycznego SKU są podstawą reklamy, o ile nie przeczy im wybrany wariant. Zdjęcie rozstrzyga wygląd; opis oferty może potwierdzać funkcję niewidoczną na zdjęciu. Nie wymagaj badań ani certyfikatu dla zwykłej funkcji: np. filtracja w słuchawce oferowanej z filtrem lub suszenie butów przez suszarkę. Nie dopisuj, jakie zanieczyszczenia usuwa filtr, mierzalnej skuteczności, oszczędności ani przewagi, jeśli oferta tego nie uzasadnia. Odróżniaj funkcję i przeznaczenie od gwarancji efektu. Nie wymyślaj ceny, gwarancji, opinii, badań, procentów ani efektów medycznych.
Problemy, korzyści i angles mają mówić, po co klient chce ten produkt, a nie opisywać obsługę i wygląd. Użyj potrzeb klientów z researchu i wybierz te, które faktyczny SKU może zaspokoić. „Trzymaj za rączkę” jest instrukcją, nie argumentem sprzedażowym; samo „srebrne wykończenie” jest cechą. Przekładaj cechy i funkcje na konkretną codzienną wygodę albo rozwiązany problem. Nie redukuj produktu do koloru i kształtu tylko dlatego, że brak badań skuteczności.
W internal zapisz niewiadome i odrzucone twierdzenia. Te informacje zostają dla operatora i NIGDY nie są materiałem na nagłówki, korzyści, podpisy albo CTA. Nie używaj w selling zdań badacza o tym, co trzeba potwierdzić, przetestować lub czego nie wolno obiecać. Przy braku potwierdzenia korzyści wybierz inną, potwierdzoną cechę; nie zastępuj reklamy ostrzeżeniem.
Jeśli produkt jest akcesorium do palenia, opisz go zgodnie z prawdą jako akcesorium dla dorosłych. Skup się na konstrukcji, pielęgnacji i wygodzie wynikającej z rzeczywistych cech; bez zachęcania do rozpoczęcia palenia, korzyści zdrowotnych, nieletnich i narkotyków. Nie ukrywaj kategorii. Jeśli nie możesz wykonać zadania, zwróć status=refused, reason i selling=null, internal=null. Odmowa nigdy nie jest korzyścią ani argumentem.
Status ready oznacza pełny brief, reason="". Zwróć JSON.
MATERIAŁ BADAWCZY — wyłącznie do analizy, oddziel uwagi badacza od języka klientów:
${researchBlock(docs)}`;
}
/**
 * Obietnice z opinii klientów (jeśli klienci piszą, że produkt pomógł, reklama może napisać, że może pomóc;
 * decyzja należy do człowieka).
 * Domyślnie wolno; operatorka wyłącza je przy zleceniu (own.obietnice=false).
 */
export const obietniceZOpinii=(s:any)=>s?.input?.options?.own?.obietnice!==false;
export const OBIETNICE_TAK='OBIETNICE (decyzja operatorki): wolno obiecywać efekty, które klienci opisują w opiniach, recenzjach, na forach i na screenach operatorki — także bez badań — w łagodnej formie: „może pomóc przy migrenie”, „wielu klientów lepiej śpi”, „pomaga rozluźnić kark”. Bez gwarancji („na pewno”, „raz na zawsze”), bez liczb i wyników, których nie ma w źródłach, bez leczenia chorób. Ostrożne uwagi badacza („nie obiecywać …”) nie blokują takich haków — o ich użyciu decyduje operatorka.';
export const OBIETNICE_NIE='OBIETNICE (decyzja operatorki dla tego zlecenia): bez obietnic efektów spoza oferty SKU — pokazuj cechy i wygodę wynikające z produktu.';
/** Skład produktu (poduszka: zestaw poduszka + wałek opisany jako sam wałek przez notkę sprzedawcy przy innym wariancie). */
export const SKLAD_ZESTAWU='Skład produktu (co dokładnie dostaje klient, np. zestaw poduszki z wałkiem) rozstrzyga zdjęcie WYBRANEGO wariantu i jego cena na tle innych wariantów; notatki sprzedawcy na pozostałych zdjęciach oferty („only one item will be shipped”) zwykle dotyczą innych, tańszych wariantów — nie przenoś ich na wybrany.';
/** Jak agent sesji czyta surowy research i ofertę SKU — zasady dawnego autora briefu, teraz u piszącego. */
export const ZASADY_RESEARCHU=`Źródłem cech i korzyści są research produktu (kluczowe fakty i dokumenty) i oferta FAKTYCZNEGO SKU z get_context — czytasz je sam. Research jest materiałem badacza, nie gotowym copy. Parametry, konstrukcja i zwykłe funkcje z oferty faktycznego SKU są podstawą reklamy, o ile nie przeczy im wybrany wariant; zdjęcie SKU rozstrzyga wygląd, opis oferty może potwierdzać funkcję niewidoczną na zdjęciu. Nie wymagaj badań ani certyfikatu dla zwykłej funkcji (np. filtracja w słuchawce oferowanej z filtrem). Nie dopisuj mierzalnej skuteczności, oszczędności ani przewagi, jeśli oferta tego nie uzasadnia; nie wymyślaj ceny, gwarancji, opinii, badań, procentów ani efektów medycznych.
Argumenty mówią, po co klient chce ten produkt: potrzeby klientów z researchu, które faktyczny SKU może zaspokoić, przełożone na codzienną wygodę albo rozwiązany problem — nie obsługa ani sam wygląd („trzymaj za rączkę” to instrukcja, „srebrne wykończenie” to cecha). Uwagi badacza o tym, co trzeba potwierdzić, przetestować albo czego nie wolno obiecać, i niewiadome zostają wewnętrzne: NIGDY nie trafiają do nagłówków, korzyści, podpisów ani CTA. Nie zastępuj reklamy ostrzeżeniem. ${SKLAD_ZESTAWU}
Strona i reklamy konkurencji mogą pokazywać INNY produkt o tym samym zastosowaniu: to materiał o rynku, obietnicach i języku klientów. Mechanizm, wygląd, parametry, zestaw i obietnice opisuj wyłącznie dla SKU z AliExpress.`;
export function adSystem(brand:any,brief:AdBrief|null,hook?:string|null,obietnice=true){
  return `Jesteś polskim copywriterem reklam direct response. Napisz reklamę, którą klient rozumie od pierwszego spojrzenia: konkretna sytuacja/problem → praktyczny pożytek z produktu. Pisz naturalnie, bez zagadek, języka raportu, tabeli parametrów i pustych sloganów. Nagłówek zatrzymuje uwagę, korzyści go rozwijają, CTA jest zwykłym zaproszeniem. Każda kreacja ma jeden główny argument.
${brief?'Źródłem cech i korzyści jest poniższy brief FAKTYCZNEGO SKU.':ZASADY_RESEARCHU} Nie przypisuj naszemu produktowi cech konkurenta i nie wymyślaj danych handlowych (cena, gwarancja). ${obietnice?OBIETNICE_TAK:OBIETNICE_NIE} Nie zamieniaj braku danych w napis dla klienta. Scena pokazuje prawdziwe zastosowanie tego SKU. Wszystkie teksty po polsku.
Wybierz argument, który ma znaczenie przy zakupie w tej kategorii. Sama oczywista cecha lub instrukcja obsługi nie jest powodem zakupu: np. zwykłej poduszki nie sprzedajemy brakiem kabli, a słuchawki tym, że można ją trzymać w dłoni. Pokaż konkretną potrzebę i pożytek z użycia. Porównanie ma dotyczyć rzeczywistej alternatywy rozważanej przez tych klientów; nie wymyślaj niepasującego urządzenia jako przeciwnika. Jeśli angle ${brief?'z briefu':'z researchu'} jest słaby, wybierz inną prawdziwą korzyść ${brief?'z briefu':'z researchu i oferty'}.
Reklamujesz NASZĄ markę z kontekstu poniżej. Nazwy producentów, sprzedawców, modelu i wariantów AliExpress w ${brief?'briefie':'ofercie'} służą identyfikacji technicznej; nie przenoś ich automatycznie do nagłówka, opisów ani CTA. Produkt nazywaj potocznie, a nazwę marki bierz wyłącznie z naszego kontekstu. Oryginalne nadruki widoczne na produkcie pozostają częścią referencji zdjęcia.
Zwracaj status=ready i reason="" wyłącznie gdy tworzysz reklamę. Gdy odmawiasz, status=refused, reason=powód; nie wpisuj odmowy do tekstów reklamy, angle ani image_prompt. Nie twórz neutralnej karty informacyjnej zamiast zamówionej reklamy.
Akcesoria do palenia opisuj uczciwie jako kategorię dla dorosłych: rzeczywista konstrukcja, pielęgnacja i wygoda, bez zachęcania do rozpoczęcia palenia ani twierdzeń zdrowotnych. Nie zmieniaj kategorii.
${brandContext({name:brand?.name,palette:brand?.palette,colors:brand?.colors})}
${brief?`BRIEF REKLAMOWY:\n${JSON.stringify(brief.selling)}`:''}
${hook?.trim()?`Inspiracja mechanizmami haków (dobierz tylko pasujący): ${hook.trim()}`:''}
image_prompt opisuje SCENĘ i UKŁAD, bez dosłownych napisów; copy_pl zawiera wszystkie planowane napisy. Nie wymyślaj wyglądu produktu — otrzymujesz jego zdjęcie. Obraz konkurencji, jeśli jest załączony, służy tylko układowi.`;
}
export const EditorialShape=z.object({approved:z.boolean(),reason:z.string(),slogan:z.string().min(1),copy_pl:z.record(z.any()),image_prompt:z.string().min(20),visible_text:z.array(z.string().trim().min(1)).max(12)});
export const EDITORIAL_SCHEMA={type:'object',required:['approved','reason','slogan','copy_pl','image_prompt','visible_text'],properties:{approved:{type:'boolean'},reason:str,slogan:str,
  copy_pl:{type:'object',properties:{primary_text:str,hook:str,headline:str,benefits:strings,cta:str,badge:str}},image_prompt:str,visible_text:strings}};
/** Zasady jednej redakcji: jasność, naturalny polski, sprzedaż, zgodność z SKU i dokładne napisy (łańcuch i sesja agenta). */
export function zasadyRedakcji(brand?:any,brief=true,obietnice=true){
  const t=redakcja(brand,obietnice);
  // Sesja agenta pisze z researchu i oferty SKU (bez briefu).
  return brief?t:t.replace('zgodność z briefem SKU','zgodność z researchem i ofertą SKU').replace('obietnic spoza briefu','obietnic spoza researchu i oferty SKU').replace('korzyść z briefu','korzyść z researchu');
}
function redakcja(brand?:any,obietnice=true){
  return `Sprawdź jasność, naturalny polski, sens sprzedażowy i zgodność z briefem SKU. Sam popraw słaby nagłówek, niezręczny język, przypadkowe uwagi badacza i niepasujące korzyści. Zachowaj jeden argument i zamierzony format. Nie stosuj ocen liczbowych ani list zakazanych słów.
Klient ma rozumieć sytuację i pożytek z produktu bez zgadywania. Zdania o potrzebie testowania, potwierdzania parametrów albo braku dowodów są notatkami wewnętrznymi: zastąp je rzeczywistą korzyścią, nigdy dodatkowym ostrzeżeniem. ${obietnice?'Łagodne obietnice oparte na opiniach klientów („może pomóc…”) zostaw — to decyzja operatorki; usuń tylko gwarancje, wymyślone liczby i leczenie chorób.':'Nie dodawaj obietnic spoza briefu.'} Jeżeli wejście jest odmową, niekompletne albo nie da się uczciwie napisać reklamy, approved=false i reason=konkretny powód. Odmowa dostawcy nie jest tekstem reklamy. Nie zmieniaj jej na neutralną kartę.
Sprawdź też sens argumentu: czy klient kupujący TEN produkt naprawdę ma ten problem i rozważa pokazaną alternatywę? Popraw oczywistości, instrukcje podane zamiast korzyści i niepasujące porównania, np. reklamę zwykłej poduszki opartą na „bez kabli”. Sam wybierz bardziej istotną, prawdziwą korzyść z briefu i dostosuj do niej nagłówek oraz scenę. Nie zatwierdzaj argumentu tylko dlatego, że jest dosłownie prawdziwy.
Nasza marka: ${brand?.name||'nie podano — używaj potocznej nazwy produktu'}. Używaj jej jako nazwy reklamowanej marki. Nazwy dostawcy, producenta, modelu i wariantu z oferty AliExpress są danymi wewnętrznymi, nie gotowym copy ani CTA; zastąp je naszą marką lub potoczną nazwą produktu. Nie zmieniaj fabrycznych nadruków na referencyjnym produkcie.
Zwróć komplet ostatecznych slogan, copy_pl, image_prompt i visible_text. visible_text to zamknięta lista DOSŁOWNYCH polskich napisów na obrazie w kolejności hierarchii. Wszystkie te napisy muszą pochodzić z końcowego slogan lub pól copy_pl; nie dodawaj osobnych podpisów. image_prompt opisuje wyłącznie scenę i rozmieszczenie elementów (np. nagłówek na górze, dwie korzyści pod spodem), bez cytowania napisów. Po tym kroku nikt już tekstów nie przepisuje.
Każdy napis umieszczony w osobnym miejscu jest osobną pozycją visible_text i osobną wartością copy_pl (np. elementem benefits). Etykiety różnych paneli, takie jak „Przed czesaniem” i „Po czesaniu”, zapisz osobno; nie łącz ich ukośnikiem w jeden napis. Uwagi metodyczne o wygenerowaniu sceny lub brakujących materiałach pozostają wewnętrzne, bez automatycznego dopisywania ich na grafice. Pokaż rzeczywiste zastosowanie zamiast sugerować wykonany test albo zmyśloną opinię klienta.`;
}
export function editorialPrompt(brief:AdBrief,copy:any,rawImage=false,brand?:any,material='',obietnice=true){
  return `Zredaguj tę reklamę w JEDNYM kroku, następnie zatwierdź dokładnie swoją końcową wersję. ${zasadyRedakcji(brand,true,obietnice)}
${rawImage?'To raw-image-ad: visible_text=[] i na obrazie nie ma dodanych napisów. Zachowaj pełną historię w primary_text.':'visible_text musi zawierać co najmniej nagłówek.'}
${material?`${material}\n`:''}BRIEF SKU:
${JSON.stringify(brief.selling)}
REKLAMA DO REDAKCJI:
${JSON.stringify(copy)}`;
}
/** Exact strings validated against the final customer-facing copy, without a phrase blacklist. */
export function assertVisibleCopy(copy:z.infer<typeof EditorialShape>,rawImage=false){
  const values:string[]=[];
  const collect=(v:any)=>{if(typeof v==='string')values.push(v.trim());else if(Array.isArray(v))v.forEach(collect);else if(v&&typeof v==='object')Object.values(v).forEach(collect);};
  collect(copy.slogan);collect(copy.copy_pl);
  if(rawImage?copy.visible_text.length>0:!copy.visible_text.length)throw new Error('Nieprawidłowa lista napisów dla formatu.');
  if(copy.visible_text.some(t=>!values.includes(t)))throw new Error('Napisy różnią się od zatwierdzonego tekstu reklamy.');
}
