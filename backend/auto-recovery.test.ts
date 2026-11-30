// Ocena porażek: które etapy panel ponawia sam, a które czekają na człowieka.
import { describe, expect, it } from 'vitest';
import { BLOKADA_SKU_RE, chwilowaPrzyczyna, ocenPorazke, ORPHANED_CALL, ponawialna } from './auto-recovery';
import { recoverablePaidCall } from './workflow';

const now=Date.parse('2026-10-11T21:00:00Z');
const ago=(min:number)=>new Date(now-min*60_000).toISOString();
const base={status:'failed',stage:'supplier',step:3,max_steps:24,reserved_usd:1,budget_usd:12,auto_retries:0,finished_at:ago(5),result:null,error:null,auto_recovery:null};
const ocen=(s:any,calls:any[]=[])=>ocenPorazke({...base,...s},calls,recoverablePaidCall,now);
const call=(o:any)=>({id:o.id??'c1',paid:true,tool:'agent_step',status:'uncertain',error:null,provider_checkpoint:null,...o});

describe('auto-recovery: klasyfikacja porażek',()=>{
 // Model, który nie odpowiedział w limicie, to przyczyna odnawialna — krok autora ma znany
 // wynik (failed, bez ponowienia w tym samym przebiegu), więc wznowienie pyta od nowa; najwyżej 3 próby, potem konkretny powód.
 it('timeout autora wznawia się sam (znany wynik kroku), po 3 próbach — przekroczony czas',()=>{
  const error='Autor: sytuacje → zamknięte słowa: Autor nie odpowiedział w limicie 290 s. Nie ponowiono tego zapytania w tym przebiegu.';
  const result=ocen({stage:'own',error},[call({tool:'own_step',status:'failed',error})]);
  expect(result).toMatchObject({klasa:'transient',powod:'model nie odpowiedział w limicie czasu',kategoria:'timeout'});expect(ponawialna(result)).toBe(true);
  expect(ocen({stage:'own',error,auto_retries:3},[call({tool:'own_step',status:'failed',error})])).toMatchObject({klasa:'exhausted',
   komunikat:'Przekroczony czas pracy — 3 automatyczne próby bez skutku. Agent nie skończył w limicie czasu; kontynuacja liczy czas od nowa.'});
 });
 it.each([
  ['Sesja nie jest aktywna.','creatives','etap przekroczył limit czasu'],
  ["Nie powstały argumenty reklamowe. Argumenty pomysłów: Odpowiedź agenta nie zawiera poprawnych danych wymaganych do oceny.",'own','AI oddało niepełną odpowiedź'],
  ["Nie powstały propozycje angle'i: Model oddał odpowiedź w złym kształcie. Spróbuj ponownie.",'own','AI oddało niepełną odpowiedź'],
  ['All credentials for model gpt-6.1-sol are cooling down (last error: usage_limit_reached: The usage limit has been reached)','brand','chwilowy limit zapytań u dostawcy'],
  ['Środowisko wykonawcze HTTP 503 unavailable','research','usługa była chwilowo niedostępna'],
  ['AI chwilowo nie przyjmuje zleceń (krok „Marka”: overloaded). Nic nie zlecono ani nie naliczono.','brand','AI chwilowo nie przyjmowało zleceń'],
  ['fetch failed','supplier','odpowiedź AI urwała się w trakcie'],
  // Dawny limit zapytań generatora  to nie odmowa treści — wcześniej trafiał do „zmień opis albo zdjęcie”.
  ['CLIProxy HTTP 429. Generator odrzucił żądanie.','own','chwilowy limit zapytań u dostawcy'],
  ['Sklep przerwał ładowanie strony produktu (net::ERR, chrome-error://chromewebdata/).','store','strona konkurencji nie wczytała się w całości'],
 ])('chwilowa: %s',(error,stage,powod)=>{
  expect(ocen({error,stage})).toMatchObject({klasa:'transient',powod,komunikat:null});
 });

 // Raport z „remaining_budget_usd=40” to pełny budżet — nie „Wyczerpany limit kosztu”.
 it('remaining_budget z zapasem nie jest wyczerpanym limitem; zerowy zapas jest',()=>{
  const gap='Reklama 900000107: Generacja zablokowana przez stan sesji queued. Kolejne get_context potwierdziły session_status=queued, remaining_budget_usd=40 i operations=[]. MP4 nie powstał.';
  const partial=ocen({status:'partial',stage:'creatives',reserved_usd:0,budget_usd:40,result:{missing_requirements:[gap]}});
  expect(partial?.komunikat ?? '').not.toContain('Zwiększ limit');
  expect(ocen({status:'partial',stage:'creatives',reserved_usd:0,budget_usd:40,result:{missing_requirements:['Stop: remaining_budget_usd=0, nie wysłano generacji.']}})).toMatchObject({klasa:'permanent',komunikat:'Wyczerpany limit kosztu etapu — kliknij „Zwiększ limit o 10 USD i wznów”.'});
 });
 it('zerwana odpowiedź z niepewnym krokiem: potwierdzenie istniejącą regułą, bez ponownego płacenia za nieznane',()=>{
  expect(ocen({status:'interrupted',error:'fetch failed'},[call({error:'fetch failed (ECONNRESET)'})])).toMatchObject({klasa:'transient',potwierdz:['c1']});
  expect(ocen({status:'interrupted',stage:'own',error:'x'},[call({tool:'own_step',error:'Our servers are currently overloaded.'})])).toMatchObject({klasa:'transient',potwierdz:['c1']});
  expect(ocen({status:'interrupted',error:null},[call({error:ORPHANED_CALL})])).toMatchObject({klasa:'transient',powod:'aplikacja zrestartowała się w trakcie pracy'});
  // Krok z zapisanym uchwytem środowiska wznowienie tylko odczyta — nic nie potwierdzamy.
  expect(ocen({status:'interrupted',stage:'research',error:'Sesja nie jest aktywna.'},[call({tool:'research_step',status:'reserved',provider_checkpoint:{sesja:'s1'}})])).toMatchObject({klasa:'transient',potwierdz:null});
 });

 it('nieznany wynik płatnej operacji blokuje; świeża rezerwacja po restarcie czeka na opis',()=>{
  expect(ocen({status:'interrupted',error:'fetch failed'},[call({tool:'generate_image',error:'fetch failed'})])).toMatchObject({klasa:'unknown_paid'});
  expect(ocen({status:'interrupted',error:'The operation was aborted due to timeout'},[call({error:'The operation was aborted due to timeout'})])).toMatchObject({klasa:'unknown_paid'});
  expect(ocen({status:'interrupted',stage:'brand',error:'x'},[call({tool:'inspect_media',error:'Our servers are currently overloaded.'})])).toMatchObject({klasa:'unknown_paid'});
  expect(ocen({status:'interrupted',finished_at:ago(1)},[call({status:'reserved'})])).toBeNull();
  expect(ocen({status:'interrupted',finished_at:ago(1),error:'fetch failed'},[call({status:'reserved'})])).toBeNull();
 });

 it.each([
  ['own','Nie powstał brief reklamowy. AI odmówiło: Nie mogę przygotować briefu reklamowego promującego fajkę wodną','AI odmawia'],
  ['ads','Brakuje marki konkurencji: wpisz w zakładce „Reklamy konkurencji” nazwę marki albo link do jej sklepu lub reklamy w GetHookd.','markę konkurencji'],
  ['supplier','Osiągnięto limit rezerw kosztu sesji.','Zwiększ limit o 10 USD'],
  ['supplier','AliExpress HTTP 400: AliExpress refresh token expired; reauthorize the application','AliExpress'],
  ['own','To reklama wideo — tutaj kopiujemy reklamy-obrazy. Film skopiujesz w „Kopiach konkurencji”.','Kopiach konkurencji'],
  ['research','Najpierw ukończ dobór produktu AliExpress.','Najpierw ukończ dobór produktu AliExpress.'],
  ['own','Generator obrazów odrzucił polecenie ze względu na zasady treści (nagie ciało, przemoc, cudze znaki). Zmień scenę, opis albo zdjęcie referencyjne.','zasady treści'],
  ['own','CLIProxy HTTP 400. Generator odrzucił żądanie.','zasady treści'],
 ])('trwała (%s): %s',(stage,error,komunikat)=>{
  const o=ocen({stage,error});expect(o).toMatchObject({klasa:'permanent'});expect(o!.komunikat).toContain(komunikat);expect(ponawialna(o)).toBe(false);
 });

 it('wyniki częściowe: pobieranie raz, agent raz, braki do oceny i pieniądze dla człowieka',()=>{
  const render={status:'partial',stage:'store',result:{source_mode:'download_v1',render_error:'Strona nie udostępniła widocznego produktu i załadowanych zdjęć; nie zapisano pustego podglądu lub ekranu blokady.',missing_requirements:['Nie przygotowano rzeczywistego podglądu sklepu.']}};
  expect(ocen(render)).toMatchObject({klasa:'partial_download',powod:'strona konkurencji nie wczytała się w całości'});
  expect(ocen({...render,auto_recovery:{partial_retries:1}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('Pobieranie ponowiłem automatycznie')});
  expect(ocen({...render,result:{render_error:'Strona przekierowała poza dozwolony produkt.',missing_requirements:['Nie przygotowano rzeczywistego podglądu sklepu.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('sprawdź link do sklepu')});
  expect(ocen({status:'partial',stage:'ads',result:{source_mode:'download_v1',missing_requirements:['Reklama 900000103: nie potwierdzono obsługi rzeczywistych proporcji pliku.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('proporcje')});
  expect(ocen({status:'partial',stage:'ads',result:{source_mode:'download_v1',missing_requirements:['Reklama 5: plik 900×300 ma skrajne proporcje — żaden format kopii (9:16, 4:5, 1:1, 16:9) go nie oddaje.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('skrajne proporcje')});
  expect(ocen({...render,result:{render_error:'Strona przekierowała poza dozwolony produkt: inny sklep other.example.',missing_requirements:['Nie przygotowano rzeczywistego podglądu sklepu.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('inny sklep')});
  expect(ocen({status:'partial',stage:'ads',result:{source_mode:'download_v1',missing_requirements:['Reklama 5: Zasób HTTP 503.']}})).toMatchObject({klasa:'partial_download'});
  // Stary agent sklepu (bez deterministycznego pobierania): braki zostają dla człowieka.
  expect(ocen({status:'partial',stage:'store',result:{missing_requirements:['Brak udokumentowanej licencji do plików.']}})).toMatchObject({klasa:'permanent'});
  expect(ocen({status:'partial',stage:'ads',result:{missing_requirements:['Znaleziono 4 pasujących marek — wybierz właściwą.','Brak ads.']}})).toMatchObject({klasa:'permanent'});
  const supplier={status:'partial',stage:'supplier',result:{missing_requirements:['Nie potwierdzono produktu o tym samym zastosowaniu z ceną i dostawą.']}};
  const agentTurn={id:'t1',paid:true,tool:'stage_agent',status:'complete',provider_checkpoint:{sesja:'env-1'}};
  expect(ocen(supplier,[agentTurn])).toMatchObject({klasa:'partial_agent'});
  expect(ocen({...supplier,auto_recovery:{partial_retries:1}},[agentTurn])).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('Agent raz uzupełniał braki')});
  expect(ocen(supplier)).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('oferty AliExpress')});
  // Link operatorki rozstrzygnięty przez AliExpress: bez ponawiania agenta — czeka na wybór operatorki.
  for(const why of ['aukcja zniknęła z AliExpress (AliExpress nie zwraca żadnego wariantu) — nie da się jej zamówić.','AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — tej aukcji nie zamówimy do Polski.'])
   expect(ocen({status:'partial',stage:'supplier',result:{missing_requirements:[`Oferta wskazana przez operatorkę (1005000000000112) nie przeszła sprawdzenia: Oferta 1005000000000112: ${why} Innej oferty nie wybieramy za Ciebie — weź jedną z listy albo wklej inny link.`,'Nie potwierdzono produktu o tym samym zastosowaniu z ceną i dostawą.']}},[agentTurn]))
    .toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('Twój link nie nadaje się do zamówienia')});
  expect(ocen({status:'partial',stage:'creatives',result:{missing_requirements:['Reklama 1: Analiza wróciła w niepełnym kształcie. Wznów etap, aby ją powtórzyć.','Brak creatives.']}})).toMatchObject({klasa:'transient'});
  expect(ocen({status:'partial',stage:'creatives',result:{missing_requirements:['Reklama 900000109: Seedance 2.5 render blocked: Higgsfield returned Out of credits in the selected workspace.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('Higgsfield')});
  expect(ocen({status:'partial',stage:'creatives',result:{missing_requirements:['Brak kopii 10 reklam po osiągnięciu budżetu.','Brak creatives.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('limit kosztu')});
  expect(ocen({status:'partial',stage:'creatives',result:{missing_requirements:['Reklama 90000114: Wymagany odsłuch całego filmu.']}},[agentTurn])).toMatchObject({klasa:'permanent'});
 });

 it('po 3 próbach koniec ponawiania, z ludzkim komunikatem; limity blokują od razu',()=>{
  expect(ocen({error:'fetch failed',auto_retries:3})).toMatchObject({klasa:'exhausted',kategoria:'network',komunikat:'Brak połączenia z usługą — 3 automatyczne próby bez skutku. Chwilowy błąd sieci — zwykle mija samo.'});
  // Konkretny powód po wyczerpaniu prób: który limit i gdzie zajrzeć, a nie „Wznów ręcznie później”.
  expect(ocen({stage:'brand',error:'CLIProxy HTTP 429. Generator odrzucił żądanie.',auto_retries:3})).toMatchObject({klasa:'exhausted',kategoria:'ai_limit',szczegol:'bramka modeli, HTTP 429',
   komunikat:'Limity AI wyczerpane (bramka modeli, HTTP 429) — 3 automatyczne próby bez skutku. Sprawdź limity kont modelu w bramce modeli albo poczekaj na ich odnowienie.'});
  expect(ocen({stage:'creatives',error:'Produkcja zakończyła się bez gotowego filmu.',auto_retries:3})!.komunikat).toBe('Produkcja filmu nie dobiegła końca (Produkcja zakończyła się bez gotowego filmu) — 3 automatyczne próby bez skutku.');
  expect(ocen({error:'fetch failed',reserved_usd:12})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('limit kosztu')});
  expect(ocen({error:'Coś zupełnie nowego'})).toMatchObject({klasa:'permanent',komunikat:null});
 });
 it('przerwanie wdrożeniem bez błędu wznawia się samo (marka stała „interrupted” bez powodu)',()=>{
  const sesja=call({tool:'stage_agent',status:'reserved',provider_checkpoint:{sesja:'s1',przebieg:'r1',runtime:'srodowisko'}});
  expect(ocen({status:'interrupted',stage:'brand',error:null,message:'Zapisano bieżącą operację; kontynuacja po aktualizacji aplikacji.'},[sesja]))
   .toMatchObject({klasa:'transient',powod:'aplikacja zrestartowała się w trakcie pracy',kategoria:'restart'});
  expect(ocen({status:'interrupted',stage:'own',error:null,message:'Zapisano bieżącą operację; kontynuacja po aktualizacji aplikacji.'})).toMatchObject({klasa:'transient'});
  // Nieudana sesja z samym komunikatem nadal nie jest zgadywana.
  expect(ocen({status:'failed',error:null,message:'Zapisano bieżącą operację; kontynuacja po aktualizacji aplikacji.'})).toMatchObject({klasa:'permanent'});
 });
});

describe('auto-recovery: wynik częściowy po pozycjach',()=>{
 const ENV='Środowisko wykonawcze nie potwierdziło modeli (Środowisko wykonawcze nieosiągalne (/capabilities): The operation was aborted due to timeout). Nie rozpoczęto generowania.';
 const OWN_GAP='Nie wszystkie zamówione obrazy powstały. Zapisano gotowe reklamy; sprawdź błędy przy pozostałych.';
 const own={status:'partial',stage:'own',step:0,max_steps:500,reserved_usd:0,budget_usd:38,result:{incomplete:true,missing_requirements:[OWN_GAP]}};
 const BEZ_FILMU=(id:string)=>`Reklama ${id}: Krok „Kopia filmu ${id}” nie powiódł się: Produkcja zakończyła się bez gotowego filmu. Wznowienie czyta istniejące zlecenia.. Wznów etap, aby wykonać go ponownie.`;
 const NIEAKTYWNA='Reklama internet-4000: Reklama internet-4000: Produkcja zablokowana przed pierwszą płatną generacją. reserve_operation operation_key=ownlook-portrait-v1 zwróciło isError=true: „Sesja nie jest aktywna. Poczekaj na wznowienie; nie wysłano generacji.” Dwa kolejne get_context potwierdziły session_status=queued, operations=[], remaining_budget_usd=40. Dodatkowo źródło pokazuje sterownik, którego nie potwierdza zdjęcie SKU; nie wolno ich wymyślić.. Zapisano zlecenia; nie powtórz generacji.';
 const SKU='Reklama internet-700: Reklama internet-700: Blokada zgodności SKU: źródło 4,000–5,500 s pokazuje przycisk zasilania, a 5,500–7,000 s ładowarkę na kablu. Wybrane zdjęcie niebieskiego SKU nie pokazuje tych elementów. Brak danych do wiernego odtworzenia tych dwóch scen bez wymyślenia elementów produktu; poproszono operatora o potwierdzenie. Budżet 40 USD.. Zapisano zlecenia; nie powtórz generacji.';
 const SKU2='Reklama internet-500: Reklama internet-500: Realizacja zablokowana przed zakupem: sceny wymagają przewodu i sterownika. Nie można zachować demonstracji bez zmyślania interfejsu. Poproszono o potwierdzenie i zdjęcia. remaining_budget_usd=40.. Zapisano zlecenia; nie powtórz generacji.';
 const copy=(gaps:string[],o:any={})=>({status:'partial',stage:'creatives',step:0,max_steps:60,reserved_usd:0,budget_usd:40,...o,result:{creative_flow:'copy_v1',missing_requirements:[...gaps,'Brak creatives.']}});

 it('„Własne” z kreacjami bez środowiska wykonawczego: ocena czyta błędy pozycji, nie ogólny brak',()=>{
  expect(ocen({...own,bledy_pozycji:[ENV,ENV]})).toMatchObject({klasa:'transient',powod:'usługa była chwilowo niedostępna',kategoria:'environment',komunikat:null});
  // Po 3 próbach: konkretny powód (failureLine) — gdzie zajrzeć.
  expect(ocen({...own,bledy_pozycji:[ENV],auto_retries:3})).toMatchObject({klasa:'exhausted',
   komunikat:'Środowisko wykonawcze niedostępne — 3 automatyczne próby bez skutku. Sprawdź, czy środowisko wykonawcze działa.'});
  // Bez błędów pozycji (np. kreacja usunięta): decyzja człowieka z powodem, nie pusty komunikat.
  expect(ocen(own)).toMatchObject({klasa:'permanent',komunikat:'Część kreacji ma błędy — sprawdź je przy kreacjach.'});
  // Kontrola jakości pozycji zostaje decyzją człowieka.
  expect(ocen({...own,bledy_pozycji:['Obraz nie przeszedł kontroli po poprawce.']})).toMatchObject({klasa:'permanent',komunikat:'Czeka na Twoją decyzję: Obraz nie przeszedł kontroli po poprawce.'});
 });
 it('kopia: produkcja bez filmu i chwilowo nieaktywna sesja przy rezerwacji wznawiają się same',()=>{
  expect(ocen(copy([BEZ_FILMU('a'),BEZ_FILMU('b')]))).toMatchObject({klasa:'transient',powod:'produkcja filmu nie dobiegła końca'});
  expect(ocen(copy([NIEAKTYWNA]))).toMatchObject({klasa:'transient',powod:'sesja chwilowo nie była aktywna przy rezerwacji operacji'});
 });
 it('braki mieszane: najpierw ponowienie odnawialnych, decyzja o SKU na końcu, z konkretnym powodem',()=>{
  // cs-CZ: trzy filmy bez wyniku i jedna blokada SKU.
  expect(ocen(copy([BEZ_FILMU('a'),BEZ_FILMU('b'),BEZ_FILMU('c'),SKU]))).toMatchObject({klasa:'transient',komunikat:null});
  // de-DE: film bez wyniku, nieaktywna sesja i dwie blokady SKU.
  expect(ocen(copy([BEZ_FILMU('a'),NIEAKTYWNA,SKU,SKU2]))).toMatchObject({klasa:'transient'});
  const po=ocen(copy([BEZ_FILMU('a'),SKU],{auto_retries:3}))!;
  expect(po.klasa).toBe('exhausted');expect(po.komunikat).toContain('3 automatyczne próby bez skutku');expect(po.komunikat).toContain('Pozostałe: Zdjęcia wybranego wariantu nie pokazują elementów');
  // hu-HU, ro-RO: same blokady SKU — decyzja człowieka bez ponawiania.
  const sku=ocen(copy([SKU,SKU2]))!;
  expect(sku).toMatchObject({klasa:'permanent'});expect(ponawialna(sku)).toBe(false);expect(sku.komunikat).toContain('Zdjęcia wybranego wariantu nie pokazują elementów');
  // Nieznany brak merytoryczny: pierwsze zdanie jako powód, nigdy pusty komunikat.
  expect(ocen(copy(['Reklama 7: Operator musi wybrać inną reklamę źródłową. Szczegóły w dzienniku.']))).toMatchObject({klasa:'permanent',komunikat:'Czeka na Twoją decyzję: Reklama 7: Operator musi wybrać inną reklamę źródłową.'});
  // Brak całego etapu (pieniądze) blokuje od razu także przy odnawialnych.
  expect(ocen(copy([BEZ_FILMU('a'),'Stop: remaining_budget_usd=0, nie wysłano generacji.']))).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('limit kosztu')});
 });
 // Agent przytacza odmowę rezerwacji własnymi słowami. „reserve_operation odmawia” trafiało do „AI odmawia pracy przy tym
 // produkcie”, a sama odmowa nie była rozpoznana jako chwilowa.
 it('kopia: odmowa rezerwacji opisana przez agenta to chwilowo nieaktywna sesja, nie odmowa AI',()=>{
  const OBUDOWA='Reklama internet-d000: Reklama internet-d000: Session_status=queued w kolejnych odczytach przez kilka minut; reserve_operation odmawia: Sesja nie jest aktywna. Trzy joby odebrano jako completed: s1, s2, s3. QA wymaga poprawek: s1 zbędna postać w tle. Brak finalu, mowy i miksu, publication_ready=false. Nie zwiększono budżetu.. Zapisano zlecenia; nie powtórz generacji.';
  const KOLEJKA='Reklama internet-77: Reklama internet-77: Sesja nadal queued: nowe operacje odmawiają komunikatem Sesja nie jest aktywna. Wszystkie trzy istniejące Seedance odebrane po oryginalnych ID i finish_operation complete; brak nierozstrzygniętych zleceń.. Zapisano zlecenia; nie powtórz generacji.';
  const JAWNIE='Reklama internet-88: Reklama internet-88: Produkcja zablokowana: get_context zwraca session_status=queued; reserve_operation jawnie odmawia: „Sesja nie jest aktywna. Poczekaj na wznowienie; nie wysłano generacji.” Nie podjęto nowych zakupów po odmowie.. Zapisano zlecenia; nie powtórz generacji.';
  for(const blokada of [OBUDOWA,KOLEJKA,JAWNIE]){
   expect(chwilowaPrzyczyna(blokada)).toBe(true);
   expect(ocen(copy([blokada]))).toMatchObject({klasa:'transient',powod:'sesja chwilowo nie była aktywna przy rezerwacji operacji',komunikat:null});
  }
  // Film bez wyniku, odmowa rezerwacji i blokady budżetu — najpierw ponowienie odnawialnych.
  expect(ocen(copy([BEZ_FILMU('a'),OBUDOWA,'Reklama 9: Reklama 9: Budget block: remaining_budget_usd=7.97, seven shots exceed it.. Zapisano zlecenia; nie powtórz generacji.']))).toMatchObject({klasa:'transient'});
  // Sama obserwacja session_status=queued przy blokadzie SKU  nie jest odmową rezerwacji — decyzja zostaje człowiekowi.
  expect(chwilowaPrzyczyna('Wysłano pytanie o dokumentację albo zmianę tych akcji; brak odpowiedzi. Dodatkowo session_status=queued. Brak zakupów.')).toBe(false);
  // Prawdziwa odmowa AI dalej czeka na zmianę zlecenia.
  expect(ocen({stage:'own',error:'Nie powstał brief reklamowy. AI odmówiło: Nie mogę przygotować briefu reklamowego promującego fajkę wodną.'})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('AI odmawia')});
  expect(ocen({stage:'own',error:'Model odmawia przygotowania reklamy tego produktu.'})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('AI odmawia')});
 });
 it('blokada filmu: odnawialna tylko z przyczyną infrastruktury (copy-video.ts pomija resztę w automatycznej próbie)',()=>{
  expect(chwilowaPrzyczyna('Produkcja zablokowana przed pierwszą płatną generacją. reserve_operation zwróciło isError=true: „Sesja nie jest aktywna. Poczekaj na wznowienie; nie wysłano generacji.”')).toBe(true);
  expect(chwilowaPrzyczyna('Blokada zgodności SKU: wybrane zdjęcie nie pokazuje sterownika; poproszono operatora o potwierdzenie.')).toBe(false);
 });
 it('sesja zapisana przez nowszy build, którą wziął stary pod (ZodError na job), wznawia się sama',()=>{
  const error=JSON.stringify([{code:'invalid_union_discriminator',options:['concepts','film'],path:['job'],message:"Invalid discriminator value. Expected 'concepts' | 'film'"}],null,2);
  expect(ocen({status:'failed',stage:'own',step:0,max_steps:500,reserved_usd:0,budget_usd:47,error})).toMatchObject({klasa:'transient',powod:'zlecenie wziął starszy pod w trakcie wdrożenia',kategoria:'version'});
  // Inny błąd walidacji nie jest zgadywany.
  expect(ocen({status:'failed',stage:'own',error:JSON.stringify([{code:'too_small',path:['count'],message:'Number must be greater than or equal to 1'}])})).toMatchObject({klasa:'permanent'});
 });
 // „Własne” od zera kraju z uzupełnianiem (sprzed tłumaczeń 1:1) — kraj dostaje tłumaczenia ulubionych.
 it('praca zastąpiona tłumaczeniami: bez ponowienia i bez decyzji człowieka, także przy odnawialnych błędach i nieznanym koszcie',()=>{
  const o=ocen({...own,bledy_pozycji:[ENV],zastapiona:true})!;
  expect(o).toEqual({klasa:'superseded',powod:'kraj dostaje tłumaczenia ulubionych rynku głównego zamiast „Własnych” od zera',komunikat:null});
  expect(ponawialna(o)).toBe(false);
  expect(ocen({status:'interrupted',stage:'own',error:'fetch failed',zastapiona:true},[call({tool:'generate_image',error:'fetch failed'})])).toMatchObject({klasa:'superseded',komunikat:null});
  // Bez znacznika (rynek główny, film, zlecenie tylko w kraju) — jak dotąd.
  expect(ocen({...own,bledy_pozycji:[ENV]})).toMatchObject({klasa:'transient'});
 });
});

describe('auto-recovery: blokada kopii na zdjęciu SKU (jednorazowe ponowienie z galerią)',()=>{
 it('rozpoznaje brzmienia blokad kopii, także po angielsku, a inne powody blokady nie',()=>{
  for(const text of [
   'Blokada zgodności SKU: źródło 4,000–5,500 s pokazuje przycisk zasilania, a 5,500–7,000 s ładowarkę na kablu.',
   'Źródłowe s3–s4 (4,000–6,000 s) pokazują przycisk i ładowarkę, których nie dokumentuje SKU. Nie wymyślamy interfejsu.',
   'Nadal brak potwierdzonej budowy uchwytu. Zdjęcie główne go nie pokazuje; próba otwarcia strony AliExpress zakończyła się non-retryable error.',
   'Nie można wiernie ukończyć s3 (4.000–5.000 s, przycisk) i s4: jedno zdjęcie SKU nie pokazuje tych elementów.',
   'SKU construction unverified: source shows a side handle at 2.000-3.000 s, a charger at 5.500-7.000 s. Main SKU photo does not show these.',
   'Osobne ograniczenie: zdjęcie SKU nie potwierdza składanej podstawy, paska na nadgarstek i zaczepów ze źródła.',
  ])expect(BLOKADA_SKU_RE.test(text)).toBe(true);
  for(const text of [
   'publication_ready=false. Kontrola: 0–3.00 s zniekształcony polski napis. Panel sterowania źródła niepotwierdzony zdjęciem SKU, zastąpiono detalami obudowy.',
   'Blokada produkcji: istnieje wcześniejsza rezerwacja video-main-0-15 bez provider_id. Nie wolno zduplikować rezerwacji ani wykonać płatnego wywołania.',
   'tools/list dla tego joba udostepnia tylko generate_reference_image, get_context, reserve_operation. Brak Higgsfield/Seedance.',
  ])expect(BLOKADA_SKU_RE.test(text)).toBe(false);
  // Komunikat dla operatorki bez zmian.
  expect(ocen({status:'partial',stage:'creatives',result:{missing_requirements:['Reklama 1: SKU construction unverified: connector at 10.8 s.']}})).toMatchObject({klasa:'permanent',komunikat:expect.stringContaining('Zdjęcia wybranego wariantu nie pokazują elementów')});
 });
});
