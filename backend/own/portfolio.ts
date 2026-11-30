import {createHash} from 'node:crypto';
import {z} from 'zod';
import {KnownToolError} from '../types';
import {assertVisibleCopy} from './ad-brief';
import {MarketingReview} from './customer-copy';

/** Stored on each new job; in-flight jobs keep their original policy. No model calls here. */
export const PORTFOLIO_POLICY='portfolio-v1';
export const EXECUTION_POLICY='physical-native-v2';
import {EXECUTION_IDS as EXECUTIONS} from '../../shared/own-executions';
export {EXECUTIONS};
/**
 * „Mój pomysł”: osobna opcja własnego pomysłu (jaki pomysł i jaki hak, przy zachowaniu różnorodności), bo wskazówki szły do autora
 * tylko jako dane, a pomysł ma wiązać każdą reklamę zlecenia
 * („dane, nie polecenia”); pomysł idzie jako polecenie.
 */
export const Pomysl=z.object({tresc:z.string().trim().min(1).max(2000),hak:z.string().trim().max(200).default(''),doslownie:z.boolean().default(false)});
export type PomyslOperatorki=z.infer<typeof Pomysl>;
export const PortfolioOptions=z.object({mode:z.enum(['mix','native','selected']).default('mix'),executions:z.array(z.enum(EXECUTIONS)).max(12).default([]),notes:z.string().trim().max(2000).default(''),pomysl:Pomysl.optional()});
/** Polecenie dla autora słów: pomysł operatorki wiąże przekaz każdej reklamy; różnorodność tylko w wykonaniu. */
export function blokPomyslu(p:PomyslOperatorki|undefined){
  if(!p)return '';
  const hak=!p.hak?'':p.doslownie?` NAGŁÓWEK każdej reklamy (direct) i pierwsza linia każdej historii (casual) to DOKŁADNIE: „${p.hak}” — reszta tekstu go rozwija.`
    :` HAK OPERATORKI: „${p.hak}” — nagłówki niosą ten hak (ten sam przekaz i obraz w głowie; słowa możesz dopracować, ale nie zmieniaj myśli).`;
  return `\nPOMYSŁ OPERATORKI — WIĄŻE, MA PIERWSZEŃSTWO PRZED WYBOREM SYTUACJI Z RESEARCHU: każda reklama tego zlecenia realizuje ten pomysł i jego przekaz: „${p.tresc}”. Sytuacja, przekaz, odbiorca i to, co ma poczuć klient, pochodzą z tego pomysłu — nie zastępuj go innym argumentem z researchu i nie traktuj go jak luźnej inspiracji. Research i oferta służą do prawdziwych faktów o produkcie i języka klienta. Różnorodność serii jest w wykonaniu: inne sformułowania, sceny, oprawy i ujęcia — wszystkie w ramach tego pomysłu.${hak} Gdy pomysł mówi, że na grafice ma być tylko hak, bez dodatkowego tekstu: body zostaw puste (direct), a historia (casual) ma jedną linię — CTA zostaje.`;
}
/** Polecenie dla autora opraw: sceny pokazują pomysł operatorki. */
export const blokPomysluScen=(p:PomyslOperatorki|undefined)=>p?`\nPOMYSŁ OPERATORKI — WIĄŻE TAKŻE OBRAZ: każda scena pokazuje ten pomysł („${p.tresc}”) — np. przy prezencie: zapakowany produkt, wręczanie, rozpakowywanie, reakcja obdarowanego. Oprawy i ujęcia różne, pomysł ten sam.`:'';
/** „Dokładnie te słowa”: nagłówek (direct) i pierwsza linia historii (casual) to hak operatorki — aplikacja tego pilnuje po napisaniu. */
export function wymusHak<T extends {voice:string;headline:string;caption_lines:string[]}>(drafts:T[],p:PomyslOperatorki|undefined):T[]{
  if(!p?.doslownie||!p.hak)return drafts;
  return drafts.map(d=>d.voice==='casual'?{...d,caption_lines:[p.hak,...d.caption_lines.slice(1)]}:{...d,headline:p.hak});
}
const text=z.string().trim().min(3).max(1600);
export const Argument=z.object({id:z.string().trim().min(1).max(60),audience:text,context:text,annoyance:text,stakes:text,mechanism:text,benefit:text,
  sources:z.array(z.object({source:z.enum(['report','avatar','offer','beliefs','key_facts','sku','screen']),quote:z.string().trim().min(8).max(1000),asset_id:z.string().uuid().optional()})).min(1).max(8)});
export const ExecutionSlot=z.object({key:z.string(),argument_id:z.string(),execution:z.enum(EXECUTIONS),copy_form:z.enum(['direct','story','post']),
  composition:text,text_placement:text,product_scale:text,negative_space:text,camera:text,lighting:text,branding:z.enum(['none','subtle','logo']),cta:z.enum(['none','soft','button']),
  copy_reuse_from:z.string().max(100).nullable().default(null)});
const PhysicalUse=z.object({in_use:z.boolean(),setup:z.string().trim().min(20).max(2000),checks:z.array(z.string().trim().min(12).max(600)).min(1).max(6)});
// Names are examples, not an exhaustive design catalogue. Legacy v3 is parsed separately.
export const DetailedExecutionSlot=ExecutionSlot.extend({execution:z.string().trim().min(3).max(100),physical_use:PhysicalUse.optional()});
export const Portfolio=z.object({arguments:z.array(Argument).min(1).max(10),slots:z.array(DetailedExecutionSlot).min(1).max(30)});
export const LegacyPortfolio=Portfolio.extend({slots:z.array(DetailedExecutionSlot.extend({execution:z.enum(EXECUTIONS)})).min(1).max(30)});
export type PortfolioPlan=z.infer<typeof Portfolio>;
export type ExecutionContract=z.infer<typeof DetailedExecutionSlot>;
export const LockedCopy=z.object({key:z.string(),angle:text,slogan:z.string().trim().min(1).max(600),copy_pl:z.record(z.any()),image_prompt:z.string().trim().min(20).max(12000),
  visible_text:z.array(z.string().trim().min(1).max(1200)).max(12),produkcja:z.string().max(6000).default(''),
  review:z.object({relevant:z.boolean(),natural:z.boolean(),grounded:z.boolean(),reason:text,voice:z.enum(['direct-response','casual-first-person']).optional(),marketing:MarketingReview.optional()})});
export type CopyContract=z.infer<typeof LockedCopy>;
const canonical=(x:any):any=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(canonical(x))??'undefined').digest('hex');
export const nativeExecution=(x:string)=>['phone-photo','reel-story','phone-note','photo-diary'].includes(x);
export const nativeSlot=(slot:ExecutionContract)=>nativeExecution(slot.execution)||!!slot.physical_use&&slot.copy_form!=='direct';
const norm=(x:string)=>x.toLocaleLowerCase('pl-PL').replace(/\s+/g,' ').trim();
export function validatePortfolio(p:PortfolioPlan,keys:string[],options:z.infer<typeof PortfolioOptions>,sources:Record<string,string>,flexible=false){
  if(p.slots.length!==keys.length||new Set(p.slots.map(x=>x.key)).size!==keys.length||keys.some(k=>!p.slots.some(x=>x.key===k)))throw new KnownToolError('Zapisz plan wszystkich pozycji, każdą dokładnie raz.');
  if(new Set(p.arguments.map(x=>x.id)).size!==p.arguments.length)throw new KnownToolError('Identyfikatory argumentów muszą być unikalne.');
  for(const a of p.arguments)for(const s of a.sources){
    const source=s.source==='screen'?sources[`screen:${s.asset_id??''}`]:sources[s.source];
    if(!source||!norm(source).includes(norm(s.quote)))throw new KnownToolError(`Argument ${a.id}: cytat nie występuje w źródle ${s.source}. Podaj dosłowny fragment dostępnego researchu/oferty/screena, nie własne uzasadnienie.`);
  }
  for(const slot of p.slots){
    if(!p.arguments.some(a=>a.id===slot.argument_id))throw new KnownToolError(`${slot.key}: nieznany argument.`);
    if(nativeSlot(slot)&&(slot.branding!=='none'||slot.cta!=='none'))throw new KnownToolError(`${slot.key}: naturalne zdjęcie/relacja nie ma logo, przycisku ani obowiązkowego CTA.`);
    if((slot.execution==='phone-photo'&&slot.copy_form!=='post')||(!flexible&&slot.execution!=='phone-photo'&&slot.copy_form==='post'))throw new KnownToolError(`${slot.key}: phone-photo ma post poza obrazem; pozostałe wykonania mają direct albo story.`);
    if(['reel-story','phone-note','photo-diary'].includes(slot.execution)&&slot.copy_form!=='story')throw new KnownToolError(`${slot.key}: native z napisami wymaga krótkiej historii, nie plakatu.`);
    if(slot.copy_reuse_from&&!slot.copy_reuse_from.startsWith('creative:')&&!keys.includes(slot.copy_reuse_from))throw new KnownToolError(`${slot.key}: nieznane źródło powtórzonego copy.`);
    if(slot.copy_reuse_from===slot.key)throw new KnownToolError('Copy nie może odwoływać się do siebie.');
  }
  if(options.mode==='selected'){
    if(!options.executions.length)throw new KnownToolError('Wybierz przynajmniej jedno wykonanie.');
    if(p.slots.some(x=>!options.executions.some(e=>e===x.execution)))throw new KnownToolError('Plan musi używać wybranych wykonań.');
  }else if(!flexible&&keys.length>=3){
    const minimum=Math.min(keys.length,options.mode==='native'?4:6);
    if(new Set(p.slots.map(x=>x.execution)).size<minimum)throw new KnownToolError(`Seria wymaga co najmniej ${minimum} różnych wykonań graficznych.`);
    const natives=p.slots.filter(x=>nativeExecution(x.execution)).length;
    if(options.mode==='native'&&natives<Math.ceil(keys.length*.7))throw new KnownToolError('Więcej naturalnych: co najmniej 70% pozycji ma naturalną oprawę.');
    if(options.mode==='mix'&&keys.length>=5&&(natives<2||natives>Math.ceil(keys.length*.5)))throw new KnownToolError('Mix obejmuje co najmniej 2 naturalne wykonania oraz różne reklamy projektowane.');
  }
  // A family name alone is not graphical diversity: reject duplicate actual directions.
  const signatures=p.slots.map(x=>[x.composition,x.text_placement,x.product_scale,x.negative_space,x.camera,x.lighting].map(norm).join('|'));
  if(new Set(signatures).size!==signatures.length)throw new KnownToolError('Dwie pozycje mają identyczną kompozycję, tekst, skalę, przestrzeń, kamerę i światło. Zmień wykonanie, nie sam kolor.');
}
export function validateCopy(c:CopyContract,slot:ExecutionContract,strict=false){
  if(!c.review.relevant||!c.review.natural||!c.review.grounded)throw new KnownToolError('Copy nie przeszło redakcji: popraw argument i język przed renderem.');
  assertVisibleCopy({approved:true,reason:c.review.reason,...c},slot.copy_form==='post');
  if(slot.copy_form!=='direct'){
    if(strict&&c.review.voice!=='casual-first-person')throw new KnownToolError('Native: potoczna opowieść w pierwszej osobie, także w tekście posta. Zredaguj ją i zapisz review.voice=casual-first-person.');
    const t=String(c.copy_pl.primary_text??'');const words=t.trim().split(/\s+/).filter(Boolean).length;
    if(words<12||words>100)throw new KnownToolError('Naturalny post/historia: 12–100 słów o konkretnej sytuacji, problemie i powodzie użycia produktu. Bez minimum 500 słów.');
    if(slot.copy_form==='story'&&norm(c.visible_text.join(' '))!==norm(t))throw new KnownToolError('Na relacji ma być cała krótka historia z primary_text, podzielona najwyżej na 12 czytelnych fragmentów.');
    if(c.copy_pl.cta||c.copy_pl.badge||(Array.isArray(c.copy_pl.benefits)&&c.copy_pl.benefits.length))throw new KnownToolError('Naturalna historia/post nie ma listy benefitów, badge ani CTA.');
  }
}
/** Renderer gets exact locked copy and an explicit visual contract, including absence of branding. */
export function executionPrompt(slot:ExecutionContract,currentBranding=false){
  const use=slot.physical_use;
  const detail=use?`\nKONTRAKT FIZYCZNEGO UŻYCIA — ${use.in_use?'produkt działa w tej scenie':'produkt pokazany poza użyciem'}: ${use.setup}\nSprawdź KAŻDE: ${use.checks.join('; ')}\n${slot.copy_form==='story'?'NATURALNA RELACJA: historia ma wyglądać jak wpis znajomej i wygodnie czytać się na telefonie szerokości 390 px. Dobierz rozmieszczenie i łamanie do TEGO zdjęcia i tekstu. Jeden swobodny blok, dyskretna naklejka lub kilka krótkich podpisów to tylko przykłady, nie obowiązkowe układy ani liczba wierszy. Unikaj drobnego tekstu i siatki reklamowych kart, która zamienia relację w plakat.':''}`:'';
  const brandDetail=currentBranding?(slot.branding==='none'?' Bez dodanego logo, nazwy marki ani wymuszonej palety.':` Użyj ORYGINALNEGO logo z referencji 1:1${slot.branding==='subtle'?', małego i dyskretnego':''}; nie zastępuj go nowym napisem nazwy marki. Paleta jako akcent, bez przekolorowania produktu.`):'';
  return `WIĄŻĄCY KONTRAKT WYKONANIA (ma pierwszeństwo nad domyślnym stylem i wzorem): ${slot.execution}.\nKompozycja: ${slot.composition}\nPołożenie tekstu: ${slot.text_placement}\nSkala produktu: ${slot.product_scale}\nWolna przestrzeń: ${slot.negative_space}\nKamera i charakter zdjęcia: ${slot.camera}\nŚwiatło: ${slot.lighting}\n${nativeSlot(slot)?'Zwykłe zdjęcie/klatka jak od znajomej na Instagramie: codzienne otoczenie, wiarygodny kadr, naturalne światło. Bez komercyjnego retuszu, makiety interfejsu IG, logo marki, plakietek i przycisku CTA.':`Branding: ${slot.branding}; CTA: ${slot.cta}.${brandDetail}`}\n${slot.copy_form==='post'?'ZERO dodanych napisów. Tekst posta jest poza obrazem.':''}\nLudzie: jeśli widać tułów osoby, pokaż też jej całą głowę wewnątrz kadru. Alternatywnie pokaż wyłącznie dłonie/przedramiona bez tułowia. Żadnych ciał wyglądających na pozbawione głowy. Anatomia i fizyczne użycie produktu poprawne.\nCałą reklamę z napisami i ewentualnym logo generuj w modelu obrazu. Zachowaj dokładne napisy; dopasuj łamanie wierszy, rozmiar i układ, nie przepisuj copy.${detail}`;
}

export const PHYSICAL_NATIVE_INSTRUCTIONS=`=== FIZYCZNE UŻYCIE I NATURALNE RELACJE ===
Każda pozycja record_portfolio ma physical_use:{in_use,setup,checks:[…]}. Czytaj SKU i jego funkcję. Dla sceny w użyciu opisz konkretnie, co z czym się styka, jak głęboko/jak jest mocowane, skąd działa siła i co pozostaje poza obszarem działania. checks to 1–6 sprawdzalnych szczegółów TEGO produktu, nie „produkt zgodny”. Packshot też ma kontrakt: in_use=false i czego nie sugeruje. Nie przepisuj opisu wyglądu z fantazji; referencja SKU nadal rozstrzyga konstrukcję.
Przykłady kontroli fizycznej, gdy dotyczą produktu: sonda wilgotności gleby wsunięta pionowo w ziemię doniczki aż do strefy korzeni — na zewnątrz okrągła główka z tarczą i tylko krótka stalowa szyjka, nie połowa stalowego pręta; jedna sonda, nie kilka. Miernik wilgotności: stoi na rozkładanej podpórce albo trzyma się magnesem metalowej powierzchni, nigdy nie wisi na szybie; ekran pokazuje proste spójne wartości albo jest odwrócony. Sitko na odpływ: leży płasko na kratce, kopułka nad otworem, woda spływa przez otwory w dół, nie pod górę. Sama zgodność kształtu urządzenia nie potwierdza poprawnego użycia. record_review ma także use_correct i observations sprawdzające KAŻDY punkt physical_use.
Naturalna historia: swobodny wpis na zdjęciu, wygodnie czytelny przy 390 px. Położenie, wielkość i liczbę fragmentów dobierz do konkretnej sceny oraz copy; blok tekstu, naklejka lub krótkie podpisy to niewiążące przykłady. Unikaj drobnej siatki kart przypominającej katalog. Nie powtarzaj tej samej oprawy w każdej relacji. Najpierw popraw łamanie i umiejscowienie, nie copy.
Także tekst pod phone-photo ma brzmieć jak krótki wpis do znajomych w pierwszej osobie. „Sitko Sorte zatrzymuje włosy, zanim trafią do odpływu, żeby woda nie stała w brodziku” brzmi jak opis reklamy, nie wpis koleżanki. Po konkretnej irytacji opisz po ludzku własny powód użycia — np. „więc leży tu teraz to sitko”, bez formalnej prezentacji marki i katalogu funkcji. review.voice=casual-first-person dla naturalnych historii/postów, direct-response dla reklam projektowanych. Nie fabrykuj prawdziwej opinii, wyników ani rekomendacji klienta.`;

export const PORTFOLIO_INSTRUCTIONS=`=== PLAN CAŁEJ SERII I ZAMKNIĘTE COPY (nadrzędne wobec dawnych domyślnych typów) ===
Najpierw przeczytaj istniejący research, ofertę i zdjęcia SKU. record_portfolio zapisuje argumenty z DOSŁOWNYMI cytatami źródeł oraz wszystkie pozycje przed pierwszym renderem. Argument: odbiorca i kontekst, konkretna irytacja, stawka, mechanizm produktu, korzyść. Nie wymyślaj 10 bóli na siłę: dobry argument może dostać kilka zupełnie różnych opraw. Angle, odbiorca, forma tekstu i grafika są osobnymi decyzjami. Wybrany angle wiąże argument; wzory są inspiracją, nie powodem powielania sceny. Nie ma obowiązku co drugiej reklamy o czarnym charakterze.
Mix: naturalne zdjęcie bez napisów, klatka relacji z historią, plakat typograficzny, minimal, kolaż, editorial, porównanie, makro, ilustracja, studio. Więcej naturalnych: ≥70% naturalnych, ale różne kadry i układy. Różnicuj kompozycję, położenie tekstu, skalę produktu, wolną przestrzeń, kamerę i światło; nowe tło/kolor nie wystarcza. Nie zgaduj stylu z wieku/płci; dobieraj kontekst odbiorcy z researchu i testuj różne oprawy.
Potem dla każdej pozycji zredaguj i zapisz lock_copy: końcowe angle, slogan, copy_pl, image_prompt, visible_text, produkcja oraz review {relevant,natural,grounded,reason}. Test sensu: czy tekst dotyka irytującej sytuacji tego odbiorcy, dlaczego produkt pomaga, czy tak mówi człowiek? Puste instrukcje/cechy, wierszyki i slogan bez problemu nie przechodzą. Reklama projektowana: mocny hak i krótkie rozwinięcie. Naturalna historia: 2–4 krótkie potoczne zdania w pierwszej osobie, 12–100 słów, lowercase dozwolone; sytuacja → irytacja → powód użycia. Bez obowiązkowych headline/benefits/CTA. visible_text to kolejne fragmenty całej historii z primary_text, każdy także zapisany osobno w copy_pl.story_lines. phone-photo: visible_text=[]; krótki tekst posta w primary_text poza obrazem. To scenariusz reklamy, nie zmyślona prawdziwa opinia: bez gwiazdek, autora/certyfikatu ani wymyślonych wyników.
Przykłady tonu (odnoszą się do tych konkretnych produktów, nie kopiuj do innego SKU):
Miernik wilgotności: „co rano mokry parapet i ścieram go ręcznikiem. postawiłam tu ten mały miernik. teraz widzę, kiedy otworzyć okno, a nie wietrzę na oko”
Sonda do ziemi: „trzeci storczyk w tym roku i znowu przelany. podlewałam, bo wierzch był suchy. teraz najpierw wsadzam to w ziemię i dopiero potem biorę konewkę”
Sitko na odpływ: „po każdym myciu głowy stoję po kostki w wodzie. wyciąganie tego z odpływu to dramat. więc leży tu teraz to sitko — zbieram wszystko z wierzchu”
Antyprzykłady: „Podlewam, kiedy tarcza tak mówi”, „Myję głowę. Odpływ zostaje czysty” — opisują czynność, gubią irytację i powód zakupu.
Po lock_copy renderer używa TEGO tekstu. Przy problemie z czytelnością najpierw popraw układ/łamanie wierszy, nie treść. Celowa ta sama treść w innej grafice: copy_reuse_from=key albo creative:ID, dokładnie to samo copy; inne wykonanie. Przypadkowy duplikat jest błędem. Zmiana copy wymaga kolejnego lock_copy, nowego obrazu i nowej oceny.
render_creative {key} → pobierz i obejrzyj oryginał obok SKU oraz w rozmiarze telefonu → record_review z wszystkimi punktami także anatomy_correct, mobile_readable, art_direction. Zapisz observations dla produktu/użycia, anatomii, odczytanych napisów, czytelności i wykonania; nie wystarcza „wszystko OK”. Dwie poprawki na pozycję. get_portfolio pokazuje dokładne aktualne obrazy i kontrakty: obejrzyj WSZYSTKIE OBOK SIEBIE (zrób planszę podglądową) → record_portfolio_review {images:[{key,asset_id}], observations:[{key,what}], comparisons:[{a,b,differences:[composition,text_placement,product_scale,negative_space,camera,lighting],reason}], diverse, issues}. Dla każdej pozycji porównaj z najpodobniejszą; para musi różnić się w ≥3 wymiarach. Wybrana pojedyncza oprawa może być wspólna, kadry nadal różne. Niezaliczone podobne obrazy popraw i oceń nową całość. finish dopiero z zaliczonym copy, obrazami i dokładnym zestawem serii; zwróć końcowe asset_id i nie przepisuj pól z lock_copy.
Popraw tekst: użyj zaakceptowanego obrazu jako podstawy, zachowaj scenę/kompozycję. Zmień grafikę: copy zamrożone. Nowy angle: nowy argument, tekst i wykonanie. Każda nowa wersja przechodzi kontrolę.`;

/** v3 keeps the exact original prompt; v4 guides diversity without quotas or fixed layouts. */
export const FLEXIBLE_PORTFOLIO_INSTRUCTIONS=PORTFOLIO_INSTRUCTIONS
  .replace(/Mix: naturalne zdjęcie[^\n]+/, 'Różnorodność jest celem całej serii, nie listą obowiązkowych szablonów. Dobierz oprawy do produktu, sytuacji odbiorcy i argumentu z researchu; treść marketingowa ma pierwszeństwo. Kilka niewiążących przykładów: zwykłe zdjęcie telefonem, klatka relacji z historią, oszczędna typografia, detal albo kolaż. Możesz wymyślić inne i zapisać własną nazwę execution. Nie musisz używać wszystkich przykładów, określonej liczby rodzin ani stałych proporcji. Mix oznacza swobodną różnorodną serię; Więcej naturalnych kieruje ku codziennym zdjęciom i relacjom, bez procentowego limitu. Wybrane wykonania wiążą tylko wtedy, gdy użytkownik sam je wybrał. Jedna rodzina może mieć bardzo różne realizacje. Oceniaj faktyczny wygląd: kompozycję, hierarchię tekstu, skalę, przestrzeń, kamerę i światło; samo nowe tło/kolor nie wystarcza. Nie zgaduj stylu z wieku/płci ani nie odtwarzaj tego samego zestawu dla każdego SKU. copy_form=post/story oznacza naturalny wpis, także przy własnej nazwie execution.')
  .replace('para musi różnić się w ≥3 wymiarach.', 'opisz widoczną, znaczącą różnicę i oceń, czy odbiorca zobaczy inną oprawę. Bez progu liczby wymiarów; mała zmiana koloru lub nazwy wykonania nie wystarcza.')
  +'\nKońcowy wynik: finish {result:{creatives:[{key,asset_id}],summary:"…"}}. Każda pozycja dokładnie raz, z asset_id zaliczonym w record_portfolio_review. Lista referencji wystarcza: aplikacja bierze wszystkie teksty z lock_copy; nie przepisuj ich w finish.';
