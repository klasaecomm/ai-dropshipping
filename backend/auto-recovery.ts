// Jedna polityka automatycznego wznawiania etapów. Zastępuje
// rozproszone resumeRefused, resumeDropped i resumeOrphaned. Ostatnią porażkę sesji oceniamy raz (ocenPorazke):
// chwilową wznawiamy tak samo jak „Wznów z zapisanych danych” operatorki — po ok. 1, 5 i 20 minutach, najwyżej 3 razy,
// tylko najnowszą sesję produktu i etapu z ostatniej doby. Termin i ocena siedzą w wierszu sesji (next_auto_retry_at,
// auto_recovery), więc restart aplikacji ich nie gubi. Trwałej porażki nie ponawiamy — dostaje krótki komunikat, co ma
// zrobić operatorka. Płatnej operacji o nieznanym wyniku nigdy nie powtarzamy: wolno ją odczytać po zapisanym uchwycie
// albo potwierdzić istniejącą regułą (zerwana odpowiedź, restart panelu, natychmiastowe przeciążenie we Własnych).
// Wynik częściowy oceniamy po pozycjach (inaczej „Własne” krajów z kreacjami bez środowiska
// wykonawczego, timeout autora i kopie z „Sesja nie jest aktywna” stały jako permanent z pustym powodem): każdy brak i błąd pozycji
// osobno — odnawialne wznawiamy w tej samej sesji (gotowe zostają), merytoryczne zostają decyzją człowieka z konkretnym powodem,
// a przy mieszanych najpierw ponawiamy odnawialne. „Własne” to osobne zlecenia, więc nowsze zlecenie nie odbiera porażce ponowień.
// Ocena odnawialna bez terminu nie stoi (termin mógł skasować stary pod w trakcie wdrożenia, gdy nowa ocena już była):
// dostaje termin od nowa, limit pilnuje
// auto_retries. „Własne” od zera z obrazem w kraju z uzupełnianiem (kopia pracy rynku głównego sprzed tłumaczeń 1:1) nie są ponawiane
// i nie czekają na człowieka — kraj dostaje tłumaczenia ulubionych (klasa superseded).
import { baza } from './db';
import { PRZECIAZENIE_RE } from './flota-blad';
import { missingResponseRecoveryInfo } from './response-recovery';
import { classifyFailure, failureLine } from '../shared/failure-reason';
import { NEWER_BUILD_SQL } from './app-build';
import { LEGACY_MARKET_ID, sessionMarketId } from './markets';
import { productMainMarket, translatedOwnWork, translationTargets } from './own-translations';
import { REFERENCE_FIRST_POLICY, SKU_GALLERY_POLICY } from './copy-video-direct';
import { COPY_COUNTERPARTS } from './copy-counterparts';

export const AUTO_RETRY_LIMIT=3;
export const AUTO_RETRY_DELAYS_MIN=[1,5,20];
/** Restart panelu w trakcie płatnej operacji (orphanedCallsUncertain): wynik nieznany, ale model niczego dalej nie robi. */
export const ORPHANED_CALL='Aplikacja została zrestartowana w trakcie tej operacji; nie wiadomo, czy wynik dotarł.';
/** Odmowa przed przyjęciem zlecenia (nic nie wykonano): dawne „Gateway is restarting” i obecne NIEPRZYJETE. */
export const REFUSED_RE=/gateway is restarting|chwilowo nie przyjmuje zleceń/i;
/** Odpowiedź urwana W TRAKCIE: zerwane połączenie albo strumień dostawcy modelu („stream disconnected before completion”). */
export const DROPPED_RE=/^(fetch failed|terminated)|other side closed|ECONNRESET|UND_ERR_SOCKET|socket hang up|stream (error|disconnected)|stream closed before/i;

/** superseded — praca zbędna (kraj dostaje tłumaczenia ulubionych zamiast „Własnych” od zera): bez ponowień i bez decyzji człowieka. */
export type Klasa='transient'|'partial_agent'|'partial_download'|'permanent'|'unknown_paid'|'exhausted'|'superseded';
/** powod — krótko, co się stało (do notatki „Ponawiam automatycznie”); komunikat — co ma zrobić człowiek. kategoria i szczegol —
 *  wspólna klasyfikacja (shared/failure-reason.ts): który limit, usługa, konto albo maszyna, żeby wiedzieć, gdzie zajrzeć. */
export type Ocena={klasa:Klasa;powod:string;komunikat:string|null;potwierdz?:string[]|null;kategoria?:string;szczegol?:string};
/** Wersja oceny w auto_recovery.ocena. Wpis bez niej, trwały i bez powodu ani komunikatu (dawna ocena, także starego poda w trakcie
 *  wdrożenia), oceniamy jeszcze raz — raz, bo nowa ocena zapisuje wersję. */
export const OCENA=2;
const PONAWIALNE=['transient','partial_agent','partial_download'];
/** Powód uzupełnienia braków przez agenta (notatka „Ponawiam automatycznie”) — także jednorazowe ponowienie kopii z galerią. */
const UZUPELNIA='agent uzupełnia braki wyniku';
export const ponawialna=(o:Ocena|null)=>!!o&&PONAWIALNE.includes(o.klasa);
/** Powód oceny superseded (tylko w auto_recovery.powod — panel go nie pokazuje, bo nic nie ponawia ani nie czeka na człowieka). */
export const ZASTAPIONA='kraj dostaje tłumaczenia ulubionych rynku głównego zamiast „Własnych” od zera';
/** Powód oceny superseded kopii kraju powielonej z rynku głównego dawnym uzupełnianiem (zastapionaKopiami). */
export const ZASTAPIONA_KOPIA='kraj dostaje kopie tylko gotowych, ulubionych reklam rynku głównego zamiast całej pracy kopii';
/** [wzorzec, komunikat, pozycja] — pozycja: dotyczy jednej reklamy albo kreacji, nie całego etapu (nie wstrzymuje ponowienia innych). */
type Wzor=[RegExp,string|null,true?];

// Wymaga człowieka: brak danych od operatorki, pieniędzy, konfiguracji albo odmowa AI. Ponowienie nic nie zmieni.
// null = tekst błędu jest już ludzkim komunikatem („Najpierw …”).
const CZLOWIEK:Wzor[]=[
 [/Sprawdzone oferty czekają na Twój wybór/i,'Sprawdzone oferty czekają na Twój wybór.'],
 // Link operatorki rozstrzygnięty przez AliExpress (aukcja zniknęła, magazyn nie dowozi do kraju, wariant bez towaru):
 // ponowienie agenta dałoby to samo. Oferty z tym produktem czekają na operatorkę.
 [/Oferta wskazana przez operatorkę \(\d+\) nie przeszła sprawdzenia:[^\n]*(aukcja zniknęła z AliExpress|nie wysyła tego wariantu|ma 0 sztuk|nie jest teraz sprzedawany)/i,'Twój link nie nadaje się do zamówienia (powód przy ofercie) — wybierz jedną z ofert z tym produktem albo wklej inny link.'],
 [/Podaj markę, na której reklamach|Brakuje marki konkurencji|Wybierz markę konkurencji|pasujących marek — wybierz|Nie znaleziono reklam marki o tej nazwie|nie ma przypisanej marki w GetHookd/i,'Wpisz albo wybierz markę konkurencji w zakładce „Reklamy konkurencji”.'],
 // Odmowa AI (own/chain.ts, own/session.ts: „AI odmówiło: …”), nie odmowa naszego narzędzia: agent kopii pisze „reserve_operation
 // odmawia” albo „nowe operacje odmawiają” o nieaktywnej sesji — to przyczyna chwilowa.
 [/AI odmówiło|\b(AI|model)\s+(odmawia|odmówił)/i,'AI odmawia pracy przy tym produkcie (np. akcesoria do palenia). Ponawianie nic nie da — zmień zlecenie albo produkt.'],
 // remaining_budget tylko przy zerowym zapasie: raport agenta „remaining_budget_usd=40” to pełny budżet,
 // nie wyczerpany limit — panel radził wtedy „Zwiększ limit”, którego nie było.
 [/limit rezerw kosztu|limit budżetu|Niewystarczaj\w* budzet|Niewystarczając\w* budżet|po osiągnięciu budżetu|remaining_budget(?:_usd)?\s*[=:]\s*0(?:[.,]0+)?(?![.,]?\d)|Osiągnięto budżet/i,'Wyczerpany limit kosztu etapu — kliknij „Zwiększ limit o 10 USD i wznów”.'],
 [/limit kroków|wykorzystała limit/i,'Etap wykorzystał limit kroków — sprawdź wynik albo zacznij nową wersję.'],
 [/out of credits|insufficient credits|niewystarczaj\w* saldo/i,'Doładuj kredyty Higgsfield — kopia ruszy sama po doładowaniu.'],
 [/refresh token expired|reauthorize/i,'Wygasło połączenie z AliExpress — trzeba je odnowić (zgłoś to administratorowi).'],
 [/Brak konfiguracji|not_configured|nie jest skonfigurowan/i,'Brakuje konfiguracji usługi — zgłoś to administratorowi.'],
 [/To reklama wideo/i,'To reklama wideo — skopiuj ją w „Kopiach konkurencji”.',true],
 [/^Najpierw |Research tego produktu z AliExpress jest już gotowy|jest wycofany|Tworzenie stron jest wyłączone/i,null],
 // Render przepuszcza już www, nowy uchwyt, rynek (/en-us/) i ?variant na tym samym sklepie; zostaje inny sklep albo nie-produkt.
 [/przekierowała poza dozwolony produkt/i,'Strona produktu konkurencji przekierowuje na inny sklep albo poza stronę produktu — sprawdź link do sklepu.'],
 [/Render wymaga zapisanego HTML/i,'Zapisana strona nie pasuje do linku produktu — sprawdź link do sklepu i pobierz go od nowa.'],
 // Odmowa treści generatora obrazów (poprawki kreacji z nagim ciałem pod prysznicem). Dawne „CLIProxy HTTP 429.
 // Generator odrzucił żądanie.” to limit zapytań — nie łapiemy go tutaj, trafia do chwilowych (HTTP 429).
 [/odrzucił polecenie ze względu na zasady treści|HTTP 400\. Generator odrzucił żądanie|Generator obrazów odrzucił żądanie/i,'Generator obrazów odrzucił polecenie (zasady treści, np. nagie ciało) — zmień scenę, opis albo zdjęcie i wygeneruj ponownie.',true],
 [/odsłuch|prawnie sprawdzić/i,'Materiał czeka na Twój odsłuch i końcową kontrolę.',true],
];
// Chwilowe: po naszej stronie nic się nie zmieniło, ponowienie ma sens.
const CHWILOWE:Wzor[]=[
 // Sesję zapisaną przez nowszy build wziął w trakcie wdrożenia stary pod, którego walidacja nie zna joba (tłumaczenia
 // „Własnych”). Od app-build.ts stary pod takich sesji nie bierze; ten wzorzec wznawia te, które już padły.
 [/"invalid_union_discriminator"[\s\S]{0,2000}?"path":\s*\[[^\]]*"job"\s*\]/,'zlecenie wziął starszy pod w trakcie wdrożenia'],
 [REFUSED_RE,'AI chwilowo nie przyjmowało zleceń'],
 [DROPPED_RE,'odpowiedź AI urwała się w trakcie'],
 [/overloaded|at capacity|client slots are occupied|try again later|przeciąż/i,'serwery AI były przeciążone'],
 [/usage.?limit|cooling down|rate.?limit|too many requests|HTTP 429|ApiCallLimit|frequency exceeds/i,'chwilowy limit zapytań u dostawcy'],
 [/Środowisko wykonawcze (nieosiągalne|HTTP (429|5\d\d))|HTTP 50[0234]\b|Unexpected error while processing|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|aborted due to timeout/i,'usługa była chwilowo niedostępna'],
 [/wyczerpało automatyczne wznowienia|zakończył się stanem „error”|Agent zakończył zadanie: (failed|interrupted)/i,'przebieg w środowisku wykonawczym przerwał się'],
 [/Aplikacja została zrestartowana|Proces został przerwany|kontynuacja po aktualizacji aplikacji/i,'aplikacja zrestartowała się w trakcie pracy'],
 // Sesja czekała w kolejce dłużej niż jej limit czasu albo go przekroczyła — wznowienie liczy czas od nowa.
 [/^Sesja nie jest aktywna|Upłynął limit czasu etapu/i,'etap przekroczył limit czasu'],
 // Kopia: agent w środowisku chciał zarezerwować operację, gdy sesja czekała w kolejce (np. restart panelu) — nic nie wysłano.
 // Agent przytacza odmowę własnymi słowami („reserve_operation odmawia: Sesja nie jest aktywna.”, „nowe operacje odmawiają
 // komunikatem Sesja nie jest aktywna”) — liczy się odmowa rezerwacji, nie samo session_status=queued w opisie.
 [/isError=true: „Sesja nie jest aktywna|Sesja nie jest aktywna\. Poczekaj na wznowienie|(reserve_operation|rezerwacj\w*|operacj\w*|generate_reference_image)\b[^\n]{0,120}?Sesja nie jest aktywna/i,'sesja chwilowo nie była aktywna przy rezerwacji operacji'],
 // Krok autora (retryModelTimeout=false) nie ponawia pytania w tym przebiegu; wynik jest znany (krok failed), więc wznowienie pyta od nowa.
 [/nie odpowiedział\w* w limicie|nie odpowiedziała w \d+\s*s/i,'model nie odpowiedział w limicie czasu'],
 [/złym kształcie|niepełnym kształcie|nie zawiera poprawnych danych|poprawnego (obiektu )?JSON|kompletnej odpowiedzi agenta|Odpowiedź ma \d+ znaków/i,'AI oddało niepełną odpowiedź'],
 [/Produkcja zakończyła się bez gotowego filmu/i,'produkcja filmu nie dobiegła końca'],
 [/nie udostępniła widocznego produktu|nie załadował strony produktu \((5\d\d|brak odpowiedzi)\)|przerwał ładowanie strony produktu|Nie przygotowano renderu strony|net::ERR|Timeout \d+ms exceeded|browser has been closed/i,'strona konkurencji nie wczytała się w całości'],
];
/** Blokada kopii filmu: zdjęcie wybranego SKU nie pokazuje elementu demonstrowanego w źródle (złącze, sterownik…). Brzmienia także
 *  po angielsku; to samo rozpoznanie wybiera kopie do jednorazowego ponowienia z galerią. */
export const BLOKADA_SKU_RE=/Blokada (zgodności|merytoryczna) SKU|nie wolno (ich |go )?(wymyśl|zmyśl)|(wymyśl|zmyśl)(enia|ania)|Poproszono (operatora )?o potwierdzenie|Wysłano pytanie o dokumentację|Brak danych (do wiernego|wybranego)|Brak dokumentacji|SKU nie (pokazuje|potwierdza|dokumentuje)|nie dokumentuje SKU|Zdjęcie główne (ich |go )?nie pokazuje|SKU construction unverified|SKU photo does not show/i;
// Braki wyniku: zwykłe ponowienie dałoby to samo, ale agent w tej samej sesji może je uzupełnić.
const BRAKI:Wzor[]=[
 // 3:4, 2:3 czy 1,91:1 dostają najbliższy format (ad-format.ts); zostają tylko skrajne banery.
 [/rzeczywistych proporcji pliku|skrajne proporcje/i,'Reklama ma skrajne proporcje pliku (np. baner 3:1) — pomiń ją albo wybierz inną.'],
 [/Nie potwierdzono produktu o tym samym zastosowaniu|dokładnego dopasowania dostawcy|Brak suppliers|nie potwierdzono kosztu i warunków dostawy/i,'Nie potwierdzono oferty AliExpress — wklej link do właściwej oferty albo wznów szukanie.'],
 [/kontrol\w* produktu|zgodność produktu|wskazała inny produkt|nie przeszła kontroli|gotowości do publikacji|wymaga poprawy lub zapisanej pozytywnej oceny|zmienia konstru/i,'Materiał czeka na Twoją ocenę — obejrzyj go i zdecyduj.'],
 [/Nie wszystkie zamówione (kreacje|obrazy|filmy)/i,'Część kreacji ma błędy — sprawdź je przy kreacjach.'],
 // Kopia filmu zatrzymana merytorycznie: zdjęcia wybranego SKU nie pokazują tego, co demonstruje źródło.
 [BLOKADA_SKU_RE,'Zdjęcia wybranego wariantu nie pokazują elementów, które demonstruje reklama źródłowa — dodaj ich zdjęcie albo opis albo zgódź się na zmianę tych scen, potem „Wznów”.',true],
 [/jest niedostępny|nie można zweryfikować zapisanego pliku/i,'Brakuje zapisanego pliku — zacznij etap od nowa.'],
 [/Podgląd nie obejmuje całej strony/i,'Strona konkurencji jest dłuższa niż limit podglądu — pozostałe materiały są gotowe.'],
 [/agent nie oddał kompletnego wyniku/i,'Agent nie domknął etapu — sprawdź wynik i wznów ręcznie albo zacznij od nowa.'],
];
const dopasuj=(tabela:Wzor[],tekst:string)=>tabela.find(([re])=>re.test(tekst));
/** Komunikat dla człowieka; etap — tylko braki całego etapu (pieniądze, konfiguracja, wybór przed dalszą pracą). */
const czlowiek=(tekst:string,etap=false):string|null=>{const w=(etap?CZLOWIEK.filter(x=>!x[2]):CZLOWIEK).find(([re])=>re.test(tekst));return w?(w[1]??tekst.slice(0,300)):null;};
/** Przyczyna odnawialna (system wznawia sam) — także dla pojedynczej pozycji, np. blokady filmu kopii (copy-video.ts). */
export const chwilowaPrzyczyna=(tekst:string)=>!!dopasuj(CHWILOWE,tekst);
/** Pierwsze zdanie braku (najwyżej 200 znaków) — konkretny powód, gdy brak nie pasuje do znanej kategorii. */
const zdanie=(tekst:string)=>{const t=tekst.replace(/\s+/g,' ').trim();const k=t.search(/[.!?](\s|$)/);const z=k>=0?t.slice(0,k+1):t;return z.length>200?`${z.slice(0,199).trimEnd()}…`:z;};
/** Ogólny brak „Własnych” — konkret niosą błędy pozycji (own_creatives.error, s.bledy_pozycji). */
const OGOLNY_BRAK_POZYCJI=/^Nie wszystkie zamówione (obrazy|filmy|kreacje)/i;
const UNKNOWN_PAID='Nie wiadomo, czy płatna operacja się wykonała. Panel nie powtórzy jej sam, żeby nie zapłacić dwa razy — sprawdź ją i rozlicz, potem wznów.';
// Filmy i obrazy Higgsfield bez numeru zadania uzgadnia system z historią dostawcy (copy-reconcile.ts) — to nie zadanie dla człowieka.
const UNKNOWN_COPY='Sprawdzam zlecenie w historii Higgsfield. Kopia ruszy sama, gdy wynik będzie pewny — bez drugiej opłaty.';
const uzgadniane=(c:any)=>c.tool==='copy_provider'&&c.arguments?.provider==='higgsfield'&&['video','image'].includes(c.arguments?.kind)&&c.provider_checkpoint?.reconcile?.state!=='unresolved';
// Etapy pobierania: każde narzędzie jest darmowe, więc jedno ponowienie brakujących plików i podglądu nic nie kosztuje.
const POBIERANIE=['ads','store'];
/** Te nierozliczone wywołania dowodnie nie wykonały pracy do końca — wolno je potwierdzić i wznowić. */
export const potwierdzalne=(c:any,stage:string)=>{const e=String(c.error??'');
 return DROPPED_RE.test(e)||e===ORPHANED_CALL||stage==='own'&&['own_step','inspect_media'].includes(c.tool)&&PRZECIAZENIE_RE.test(e);};

/**
 * Ocena ostatniej porażki sesji (failed/interrupted/partial). null = jeszcze nie oceniać (świeży restart: rezerwacje bez
 * uchwytu staną się „uncertain” z opisem po 2 minutach). recoverable — płatna operacja z uchwytem, którą wznowienie tylko odczyta.
 * s.bledy_pozycji — błędy nieudanych pozycji sesji (kreacje „Własnych”, autoRecoveryTick), zamiast ogólnego „Nie wszystkie zamówione…”.
 * s.zastapiona — praca od zera, którą kraj dostaje jako tłumaczenia ulubionych (zastapionaTlumaczeniami): nie ponawiamy jej i nie
 * prosimy człowieka o decyzję; gotowe kreacje zostają.
 */
export function ocenPorazke(s:any,calls:any[],recoverable:(c:any)=>boolean,now=Date.now()):Ocena|null{
 if(s.zastapiona===true)return {klasa:'superseded',powod:ZASTAPIONA,komunikat:null};
 if(s.zastapiona==='kopie')return {klasa:'superseded',powod:ZASTAPIONA_KOPIA,komunikat:null};
 const trwala=(komunikat:string|null,powod='')=>({klasa:'permanent' as const,powod,komunikat});
 const gaps:string[]=s.status==='partial'?(Array.isArray(s.result?.missing_requirements)?s.result.missing_requirements:[]).map(String).filter(Boolean):[];
 // „Brak creatives.” i podobne podsumowania towarzyszą konkretnym brakom — oceniamy te konkretne, każdy osobno.
 const konkretne=gaps.filter(g=>!/^Brak \w+\.$/.test(g));
 const bledy=(Array.isArray(s.bledy_pozycji)?s.bledy_pozycji:[]).map(String).filter(Boolean);
 const pozycje=(konkretne.length?konkretne:gaps).flatMap(g=>OGOLNY_BRAK_POZYCJI.test(g)&&bledy.length?bledy:[g]);
 const odnawialne=pozycje.filter(chwilowaPrzyczyna),merytoryczne=pozycje.filter(p=>!chwilowaPrzyczyna(p));
 const tekst=[s.status==='partial'?'':String(s.error??''),String(s.result?.render_error??''),...gaps,...bledy].filter(Boolean).join('\n');
 // Mieszane braki: decyzja człowieka przy pojedynczej pozycji czeka, aż system ponowi odnawialne; brak całego etapu — od razu.
 const reczny=czlowiek(tekst,odnawialne.length>0);if(reczny)return trwala(reczny);
 if(Number(s.reserved_usd)>=Number(s.budget_usd))return trwala('Wyczerpany limit kosztu etapu — kliknij „Zwiększ limit o 10 USD i wznów”.');
 if(Number(s.step)>=Number(s.max_steps)&&!(s.stage==='supplier'&&s.status==='partial'))return trwala('Etap wykorzystał limit kroków — sprawdź wynik albo zacznij nową wersję.');
 // Nierozliczone płatne operacje: odczyt po uchwycie albo potwierdzenie istniejącą regułą; inaczej decyduje człowiek.
 let potwierdz:string[]|null=null;
 const unresolved=calls.filter(c=>c.paid&&['reserved','uncertain'].includes(c.status));
 if(unresolved.some(c=>!recoverable(c))){
  if(unresolved.some(c=>c.status==='reserved'&&!recoverable(c))&&now-new Date(s.finished_at??s.updated_at??now).getTime()<3*60_000)return null;
  const info=missingResponseRecoveryInfo(s,unresolved);
  if(!info.can_continue_after_missing_response||!unresolved.every(c=>potwierdzalne(c,s.stage)))return {klasa:'unknown_paid',powod:'nieznany wynik płatnej operacji',komunikat:unresolved.filter(c=>!recoverable(c)).every(uzgadniane)?UNKNOWN_COPY:UNKNOWN_PAID};
  potwierdz=info.missing_response_call_ids;
 }
 // Przerwanie wdrożeniem nie zapisuje błędu, tylko komunikat (marka i „Własne” stały „interrupted” bez powodu, a panel
 // pokazywał ogólne „Nie udało się dokończyć”) — wtedy ocena bierze komunikat sesji.
 const zrodlo=[String(s.error??'')||(s.status==='interrupted'?String(s.message??''):''),...unresolved.map(c=>String(c.error??'')),...odnawialne].filter(Boolean).join('\n');
 // Konkretny powód: kategoria, usługa, konto i co sprawdzić.
 const f=classifyFailure(zrodlo);
 // Po wyczerpaniu prób przy mieszanych brakach komunikat mówi też, na jaką decyzję czekają pozostałe pozycje.
 const decyzja=()=>{if(!merytoryczne.length)return null;const m=merytoryczne.join('\n'),w=dopasuj(CZLOWIEK,m)??dopasuj(BRAKI,m);
  return w?(w[1]??zdanie(m)):`Czeka na Twoją decyzję: ${zdanie(merytoryczne[0])}`;};
 const wyczerpane=(powod:string):Ocena=>{const title=f.category==='unknown'?powod.charAt(0).toUpperCase()+powod.slice(1):f.title;
  const reszta=s.status==='partial'&&odnawialne.length?decyzja():null;
  return {klasa:'exhausted',powod,kategoria:f.category,szczegol:f.detail,komunikat:`${failureLine({title,detail:f.detail})} — ${AUTO_RETRY_LIMIT} automatyczne próby bez skutku.${f.category==='unknown'?'':` ${f.hint}`}${reszta?` Pozostałe: ${reszta}`:''}`};};
 const proba=(klasa:Klasa,powod:string):Ocena=>Number(s.auto_retries)>=AUTO_RETRY_LIMIT?wyczerpane(powod):{klasa,powod,komunikat:null,potwierdz,kategoria:f.category,szczegol:f.detail};
 if(s.status!=='partial'){
  const chwilowa=dopasuj(CHWILOWE,zrodlo)??(potwierdz?[DROPPED_RE,'odpowiedź AI urwała się w trakcie'] as Wzor:undefined);
  if(chwilowa)return proba('transient',chwilowa[1]!);
  const brak=dopasuj(BRAKI,tekst);return trwala(brak?brak[1]:null);
 }
 // Wynik częściowy: agent uzupełnia braki raz w tej samej sesji, pobieranie ponawia brakujące pliki raz.
 const raz=Number(s.auto_recovery?.partial_retries??0)>=1;
 const lista=(konkretne.length?konkretne:gaps).slice(0,3).join('; ').slice(0,300);
 const juz=(co:string)=>trwala(`${co} — dalej brakuje: ${lista.replace(/[.\s]+$/,'')||'części wyniku'}. Sprawdź i zdecyduj.`);
 const agent=calls.some(c=>c.tool==='stage_agent'&&c.status==='complete');
 if(agent)return raz?juz('Agent raz uzupełniał braki automatycznie'):gaps.length?proba('partial_agent',UZUPELNIA):trwala(null);
 const brak=dopasuj(BRAKI,tekst);
 // Tylko deterministyczne pobieranie (download_v1/manual_v1); stary agent sklepu zostawiał braki do oceny człowieka.
 if(POBIERANIE.includes(s.stage)&&['download_v1','manual_v1'].includes(s.result?.source_mode)){
  if(brak)return trwala(brak[1]);
  return raz?juz('Pobieranie ponowiłem automatycznie'):proba('partial_download',dopasuj(CHWILOWE,tekst)?.[1]??'brakujące pliki i podgląd');
 }
 // Pozycje z odnawialną przyczyną (środowisko, limit lub czas modelu, chwilowo nieaktywna sesja, produkcja bez wyniku) wznawiamy
 // w tej samej sesji — gotowe zostają, merytoryczne czekają (copy-video.ts nie puszcza ich w automatycznej próbie).
 if(odnawialne.length)return proba('transient',dopasuj(CHWILOWE,odnawialne[0])![1]!);
 if(brak&&!merytoryczne.length)return trwala(brak[1]);
 // Bez odnawialnych: decyzja człowieka z konkretnym powodem (znana kategoria albo pierwsze zdanie braku), nigdy pusty komunikat.
 return trwala(decyzja()??(brak?brak[1]:null));
}

// Koniec ostatniej próby: sesja przerwana zamknięciem aplikacji nie ma finished_at, ma za to updated_at z tej chwili.
const KONIEC='COALESCE(s.finished_at,s.updated_at)';
// Nowsza sesja zastępuje porażkę, gdy jest nową wersją tej samej pracy. Etapy produktu (research, marka, sklep…): każda nowsza sesja
// etapu w rynku. „Własne” to osobne zlecenia (serie, filmy, tłumaczenia kraju), a praca kraju z rozdziału albo uzupełniania ma
// market_group — je zastępuje tylko nowa wersja (recovery_session_id) albo nowsza sesja tej samej market_group (inaczej
// kolejne prace kraju odbierałyby ponowienia starszym „Własnym”).
const ZASTEPUJE=`(n.input->'options'->>'recovery_session_id'=s.id::text OR (s.stage<>'own' AND s.input->'options'->>'market_group' IS NULL)
 OR n.input->'options'->>'market_group'=s.input->'options'->>'market_group')`;
// Kandydaci: aktualna porażka pracy (bez nowszej wersji), z ostatniej doby, produkt nieusunięty; kopie czekające na kredyty
// (provider_retry_at) mają własną kolejkę w resumeCopyCredits.
const kandydaci=(okno:string)=>`s.status IN ('failed','interrupted','partial') AND s.stage NOT IN ('page','media') AND s.provider_retry_at IS NULL
 AND ${KONIEC}>now()-interval '${okno}'
 AND EXISTS(SELECT 1 FROM ai_product_search_results p WHERE p.id=s.product_id AND p.deleted_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=s.product_id AND n.stage=s.stage AND COALESCE(n.market_id,'pl-PL')=COALESCE(s.market_id,'pl-PL') AND n.id<>s.id AND n.created_at>=s.created_at
  AND ${ZASTEPUJE})`;
const KANDYDACI=kandydaci('24 hours');
// Sesja nowszego, działającego buildu (wdrożenie w toku) należy do niego — ten pod jej nie ocenia ani nie wznawia (app-build.ts).
const MOJA=`NOT ${NEWER_BUILD_SQL('s.app_build')}`;
// Wznowienie czeka, aż etap produktu (w rynku — „Własne” i kopie) będzie wolny: resumeSession odmawia „Inna wersja tego etapu już
// trwa”, a starsze zlecenia „Własnych” jednego kraju wznawiają się po kolei, bez blokowania kraju.
const WOLNY=`NOT EXISTS(SELECT 1 FROM app_sessions o WHERE o.product_id=s.product_id AND o.stage=s.stage AND o.id<>s.id AND o.status IN ('queued','running')
 AND (s.stage NOT IN ('creatives','own') OR COALESCE(o.market_id,'pl-PL')=COALESCE(s.market_id,'pl-PL')))`;
const ZAJETY_RE=/Inna wersja tego etapu już trwa/;
/** Błędy nieudanych pozycji sesji: kreacje „Własnych” (own_creatives ze statusem error), żeby ocena widziała konkret zamiast
 *  ogólnego „Nie wszystkie zamówione obrazy powstały”. Kopie mają konkret w missing_requirements. */
async function zPozycjami(s:any){
 if(s.stage!=='own'||s.status!=='partial')return s;
 const {rows}=await baza().query(`SELECT oc.error FROM own_creatives oc LEFT JOIN own_concepts k ON k.id=oc.concept_id
  WHERE oc.product_id=$1 AND (oc.session_id=$2 OR k.session_id=$2) AND oc.status='error' AND oc.error IS NOT NULL ORDER BY oc.numer`,[s.product_id,s.id]);
 return {...s,bledy_pozycji:rows.map((r:any)=>String(r.error))};
}
/**
 * „Własne” od zera z obrazem (translatedOwnWork) w kraju z uzupełnianiem, który nie jest rynkiem głównym (translationTargets), będące
 * kopią pracy rynku głównego — z uzupełniania (wpis product_market_fill tej sesji) albo z rozdziału (sesja rynku głównego z tą samą
 * market_group). Od tłumaczeń 1:1 obrazy takiego kraju to tłumaczenia ulubionych, a kampania kraju bierze ulubione — ponowienie
 * kosztowałoby generacje, których nikt nie użyje. Zlecenie operatorki tylko w tym kraju (bez kopii w rynku głównym), rynek główny,
 * film i kraj bez uzupełniania — jak dotąd.
 */
export async function zastapionaTlumaczeniami(s:any){
 if(s.stage!=='own'||!translatedOwnWork(s.input?.options?.own))return false;
 const market=sessionMarketId(s),main=await productMainMarket(s.product_id);
 if(market===main||!(await translationTargets(s.product_id,main)).includes(market))return false;
 const {rows}=await baza().query(`SELECT EXISTS(SELECT 1 FROM product_market_fill f WHERE f.product_id=$1 AND f.market_id=$3 AND f.session_id=$2)
  OR EXISTS(SELECT 1 FROM app_sessions m WHERE m.product_id=$1 AND m.stage='own' AND m.id<>$2 AND COALESCE(m.market_id,'${LEGACY_MARKET_ID}')=$4
   AND m.input->'options'->>'market_group'=$5::text) AS kopia`,[s.product_id,s.id,market,main,s.input?.options?.market_group??null]);
 return rows[0]?.kopia===true;
}
/**
 * Kopia reklam konkurencji w kraju z uzupełnianiem, który nie jest rynkiem głównym, powielona z pracy rynku głównego dawnym
 * uzupełnianiem (wpis product_market_fill tej sesji) albo rozdziałem (sesja kopii rynku głównego z tą samą market_group) — bez
 * znacznika odpowiedników (COPY_COUNTERPARTS). Kraj dostaje kopie tylko gotowych, ulubionych reklam rynku głównego (copy-counterparts.ts),
 * więc ponowienie takiej pracy kosztowałoby filmy, których nikt nie wybrał: klasa superseded — bez ponowień (także z kolejki kredytów
 * i jednorazowego ponowienia z galerią) i bez komunikatu; gotowe pliki zostają. Zlecenie operatorki tylko w tym kraju — jak dotąd.
 */
export async function zastapionaKopiami(s:any){
 if(s.stage!=='creatives'||s.input?.options?.copy_counterparts===COPY_COUNTERPARTS)return false;
 const market=sessionMarketId(s),main=await productMainMarket(s.product_id);
 if(market===main||!(await translationTargets(s.product_id,main)).includes(market))return false;
 const {rows}=await baza().query(`SELECT EXISTS(SELECT 1 FROM product_market_fill f WHERE f.product_id=$1 AND f.market_id=$3 AND f.session_id=$2)
  OR EXISTS(SELECT 1 FROM app_sessions m WHERE m.product_id=$1 AND m.stage='creatives' AND m.id<>$2 AND COALESCE(m.market_id,'${LEGACY_MARKET_ID}')=$4
   AND m.input->'options'->>'market_group'=$5::text) AS kopia`,[s.product_id,s.id,market,main,s.input?.options?.market_group??null]);
 return rows[0]?.kopia===true;
}
/**
 * Dawne kopie krajów (zastapionaKopiami) skończone wcześniej niż ostatnia doba: ocena superseded raz, żeby nie wisiały w panelu
 * z komunikatem dla człowieka. Bez ponowień; zapis oceny tej porażki
 * (auto_recovery.for) wyklucza sesję z kolejnych przebiegów. Najnowsze 30 dni, najwyżej 20 na przebieg.
 */
async function oznaczZastapioneKopie(){
 const {rows}=await baza().query(`SELECT s.*,${KONIEC}::text AS finished_key FROM app_sessions s WHERE s.stage='creatives' AND ${kandydaci('30 days')} AND ${MOJA}
  AND NOT (COALESCE(s.auto_recovery->>'klasa','')='superseded' AND s.auto_recovery->>'for' IS NOT DISTINCT FROM ${KONIEC}::text)
  AND COALESCE(s.input->'options'->>'copy_counterparts','')<>$1
  AND EXISTS(SELECT 1 FROM product_markets pm WHERE pm.product_id=s.product_id AND pm.market_id=COALESCE(s.market_id,'${LEGACY_MARKET_ID}') AND pm.auto_fill)
  AND (EXISTS(SELECT 1 FROM product_market_fill f WHERE f.product_id=s.product_id AND f.session_id=s.id)
   OR EXISTS(SELECT 1 FROM app_sessions m WHERE m.product_id=s.product_id AND m.stage='creatives' AND m.id<>s.id AND COALESCE(m.market_id,'${LEGACY_MARKET_ID}')<>COALESCE(s.market_id,'${LEGACY_MARKET_ID}')
    AND m.input->'options'->>'market_group'=s.input->'options'->>'market_group'))
  ORDER BY ${KONIEC} DESC LIMIT 20`,[COPY_COUNTERPARTS]);
 for(const s of rows)if(await zastapionaKopiami(s))await zapisz(s.id,s.finished_key,{klasa:'superseded',powod:ZASTAPIONA_KOPIA,komunikat:null});
}
/** Fakty do oceny porażki: błędy pozycji i to, czy pracę zastąpiły tłumaczenia ulubionych albo odpowiedniki ulubionych kopii. */
async function zFaktami(row:any){
 const s=await zPozycjami(row);
 if(await zastapionaTlumaczeniami(s))return {...s,zastapiona:true};
 return (await zastapionaKopiami(s))?{...s,zastapiona:'kopie'}:s;
}
/**
 * Jednorazowe ponowienie kopii zablokowanych bez galerii (kopie stały na „Blokadzie zgodności SKU”, choć galeria oferty
 * pokazywała brakujące elementy — agent widział tylko definitywne zdjęcie SKU).
 * Bierze aktualne porażki etapu kopii z ostatnich 7 dni (warunki KANDYDACI poza oknem doby, build i wolny etap), w których zlecenie
 * filmu source-video-product-photo-v1 z galerią ponad jedno zdjęcie stoi na tym powodzie (BLOKADA_SKU_RE) i nie miało jeszcze tury
 * z galerią (bez evidence_policy). Uzbraja takie zlecenia (gallery_retry) i wznawia sesję jak „Wznów” operatorki, jako pierwszą
 * automatyczną próbę: copy-video.ts puszcza w niej tylko uzbrojone zlecenia (galleryRetry), inne zatrzymane merytorycznie czekają
 * jak dotąd, a zapisane operacje dostawców agent odbiera z dziennika (get_context, reserve_operation bez submit_allowed).
 * Jednorazowe i idempotentne: uzbrojonego zlecenia przebieg już nie wybiera, tura z galerią zapisuje evidence_policy, a nowe
 * zlecenia mają je od założenia, więc po wdrożeniu nie ma czego ponawiać drugi raz. W kodzie, nie w schema.sql: stary pod w trakcie
 * wdrożenia nie zna galerii, a sesja wznowiona przez nowy build należy do niego (app-build.ts). Kopie krajów zastąpione odpowiednikami
 * ulubionych (zastapionaKopiami) nie ruszają.
 */
async function ponowGalerieSku(deps:AutoDeps){
 const {rows}=await baza().query(`SELECT s.id,s.product_id,s.stage,s.market_id,s.input,${KONIEC}::text AS finished_key,j.id AS job_id,j.blocker FROM app_sessions s JOIN ad_copy_jobs j ON j.session_id=s.id
  WHERE s.stage='creatives' AND ${kandydaci('7 days')} AND ${MOJA} AND ${WOLNY}
   AND j.status='blocked' AND j.manifest IS NULL AND j.blocker IS NOT NULL AND j.context->>'production_policy'=$1
   AND jsonb_array_length(COALESCE(j.context->'photo_ids','[]'::jsonb))>1 AND j.context->>'evidence_policy' IS NULL AND j.context->>'gallery_retry' IS NULL
   AND NOT EXISTS(SELECT 1 FROM ad_copy_jobs n WHERE n.session_id=j.session_id AND n.source_ad_id=j.source_ad_id AND n.revision>j.revision)
  ORDER BY ${KONIEC} DESC,j.created_at`,[REFERENCE_FIRST_POLICY]);
 const sesje=new Map<string,{key:string;jobs:string[];row:any}>();
 for(const r of rows){if(!BLOKADA_SKU_RE.test(String(r.blocker)))continue;const x=sesje.get(r.id)??{key:String(r.finished_key),jobs:[] as string[],row:r};x.jobs.push(r.job_id);sesje.set(r.id,x);}
 for(const [id,{key,jobs,row}] of sesje){
  // Kopia kraju zastąpiona odpowiednikami ulubionych — nie rusza: ponawiamy tylko kopie rynku głównego i krajów bez uzupełniania.
  if(await zastapionaKopiami(row))continue;
  // Uzbrojenie i licznik prób w jednej transakcji, tylko przy tej samej porażce (drugi pod albo „Wznów” w międzyczasie — nic).
  const db=await baza().connect();let armed=0;
  try{
   await db.query('BEGIN');
   const s=await db.query(`UPDATE app_sessions s SET auto_retries=1 WHERE id=$1 AND ${KONIEC}::text=$2 AND status IN ('failed','interrupted','partial') AND next_auto_retry_at IS NULL RETURNING id`,[id,key]);
   if(s.rowCount)armed=(await db.query(`UPDATE ad_copy_jobs SET context=context||jsonb_build_object('gallery_retry',$2::text) WHERE id=ANY($1::uuid[]) AND status='blocked' AND manifest IS NULL
    AND context->>'evidence_policy' IS NULL AND context->>'gallery_retry' IS NULL RETURNING id`,[jobs,SKU_GALLERY_POLICY])).rowCount??0;
   await db.query(armed?'COMMIT':'ROLLBACK');
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
  if(!armed)continue;
  try{
   await deps.resume(id,{auto:{proba:1,powod:UZUPELNIA,czesciowe:false}});
   console.log('[auto-recovery]',id,'creatives',`kopie zablokowane bez galerii zdjęć oferty: jednorazowe ponowienie (${armed})`);
  }catch(e){
   const text=e instanceof Error?e.message:String(e);console.error('[auto-recovery]',id,text);
   // Etap zajęty (wyścig z nowym zleceniem): uzbrojenie wraca i przebieg spróbuje, gdy etap się zwolni. Inna odmowa: jeden wpis w dzienniku.
   if(ZAJETY_RE.test(text))await baza().query("UPDATE ad_copy_jobs SET context=context-'gallery_retry' WHERE id=ANY($1::uuid[]) AND context->>'evidence_policy' IS NULL",[jobs]);
  }
 }
}
export type AutoDeps={
 resume(id:string,options:{acknowledge_missing_response?:boolean;confirmed_call_ids?:string[];auto:{proba:number;powod:string;czesciowe:boolean}}):Promise<{status:string}>;
 recoverable(c:any):boolean;
};
const zapisz=(id:string,klucz:string,o:Ocena,termin?:number)=>baza().query(`UPDATE app_sessions s SET auto_recovery=COALESCE(auto_recovery,'{}')||$3::jsonb||jsonb_build_object('for',${KONIEC}::text),
 next_auto_retry_at=CASE WHEN $4::int IS NULL THEN NULL ELSE GREATEST(now(),${KONIEC}+make_interval(mins=>$4::int)) END WHERE id=$1 AND ${KONIEC}::text=$2 AND status IN ('failed','interrupted','partial')`,
 [id,klucz,JSON.stringify({klasa:o.klasa,powod:o.powod,komunikat:o.komunikat,potwierdz:o.potwierdz??null,kategoria:o.kategoria??null,szczegol:o.szczegol||null,ocena:OCENA}),termin??null]);
let trwa=false;
/** Jeden przebieg polityki (z recoverStale, co ~5 s): ocena nowych porażek, potem wznowienie tych, których termin minął. */
export async function autoRecoveryTick(deps:AutoDeps){
 if(trwa)return;trwa=true;
 try{
  // Natychmiastowa odmowa przed przyjęciem to znana porażka bez kosztu — nie blokuje wznowienia.
  await baza().query(`UPDATE app_calls SET status='failed',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('refused_before_acceptance',true)
   WHERE status='uncertain' AND paid=true AND error ~* $1 AND finished_at IS NOT NULL AND finished_at<created_at+interval '15 seconds'`,[REFUSED_RE.source]);
  // Termin zostaje tylko przy aktualnej porażce: sesja wznowiona inną drogą, zastąpiona nowszą albo usunięta go traci.
  await baza().query(`UPDATE app_sessions s SET next_auto_retry_at=NULL WHERE s.next_auto_retry_at IS NOT NULL AND NOT COALESCE(${KANDYDACI} AND s.auto_recovery->>'for'=${KONIEC}::text,false)`);
  // Ponowna ocena (jednorazowa na wpis): dawna trwała ocena bez powodu i komunikatu — także zapisana przez stary pod w trakcie
  // wdrożenia — nie ma wersji oceny; nowa ją zapisuje, więc wpis wraca tu najwyżej raz. Ocena odnawialna bez terminu (termin skasował
  // stary pod w trakcie wdrożenia — jego kryterium kandydatów było szersze — albo proces padł między zajęciem terminu a wznowieniem)
  // wraca tu, aż dostanie termin: bez tego żaden krok już jej nie podejmował.
  const nowe=(await baza().query(`SELECT s.*,${KONIEC}::text AS finished_key FROM app_sessions s WHERE ${KANDYDACI} AND ${MOJA} AND s.next_auto_retry_at IS NULL
   AND (s.auto_recovery IS NULL OR s.auto_recovery->>'for' IS DISTINCT FROM ${KONIEC}::text OR s.auto_recovery->>'klasa'='unknown_paid'
    OR s.auto_recovery->>'klasa' IN (${PONAWIALNE.map(k=>`'${k}'`).join(',')})
    OR s.auto_recovery->>'ocena' IS NULL AND s.auto_recovery->>'klasa'='permanent' AND COALESCE(s.auto_recovery->>'powod','')='' AND s.auto_recovery->>'komunikat' IS NULL)
   ORDER BY ${KONIEC} DESC LIMIT 20`)).rows;
  for(const row of nowe){
   const s=await zFaktami(row);
   const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[s.id])).rows;
   const o=ocenPorazke(s,calls,deps.recoverable);if(!o)continue;
   // Ta sama ocena bez zmian (np. nieznany koszt sprawdzany w każdym przebiegu) — bez zapisu; odnawialna zawsze dostaje termin.
   if(!ponawialna(o)&&s.auto_recovery?.for===s.finished_key&&s.auto_recovery?.klasa===o.klasa&&Number(s.auto_recovery?.ocena)===OCENA)continue;
   await zapisz(s.id,s.finished_key,o,ponawialna(o)?AUTO_RETRY_DELAYS_MIN[Math.min(Number(s.auto_retries),AUTO_RETRY_DELAYS_MIN.length-1)]:undefined);
  }
  const nalezne=(await baza().query(`SELECT s.*,${KONIEC}::text AS finished_key FROM app_sessions s WHERE s.next_auto_retry_at<=now() AND ${KANDYDACI} AND ${MOJA} AND ${WOLNY}
   ORDER BY s.next_auto_retry_at LIMIT 5`)).rows;
  const wznowione=new Set<string>();
  for(const row of nalezne){
   // Jeden przebieg wznawia najwyżej jedną sesję etapu produktu w rynku — kolejna czeka, aż etap się zwolni.
   const etap=`${row.product_id}|${row.stage}|${['creatives','own'].includes(row.stage)?row.market_id??'pl-PL':''}`;if(wznowione.has(etap))continue;
   // Stan mógł się zmienić od oceny (np. ktoś rozliczył operację) — oceniamy jeszcze raz na świeżych danych.
   const s=await zFaktami(row);
   const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[s.id])).rows;
   const o=ocenPorazke(s,calls,deps.recoverable);if(!o)continue;
   if(!ponawialna(o)){await zapisz(s.id,s.finished_key,o);continue;}
   // Zajęcie terminu: próbę wykonuje jeden proces, nawet gdy działają dwa pody.
   const claimed=await baza().query(`UPDATE app_sessions s SET next_auto_retry_at=NULL,auto_retries=auto_retries+1 WHERE id=$1 AND next_auto_retry_at<=now() AND ${KONIEC}::text=$2 RETURNING auto_retries`,[s.id,s.finished_key]);
   if(!claimed.rowCount)continue;const proba=Number(claimed.rows[0].auto_retries);
   try{
    const r=await deps.resume(s.id,{...(o.potwierdz?.length?{acknowledge_missing_response:true,confirmed_call_ids:o.potwierdz}:{}),auto:{proba,powod:o.powod,czesciowe:o.klasa!=='transient'}});
    wznowione.add(etap);
    if(r.status==='queued')console.log('[auto-recovery]',s.id,s.stage,`próba ${proba}/${AUTO_RETRY_LIMIT}:`,o.powod);
   }catch(e){
    const text=e instanceof Error?e.message:String(e);console.error('[auto-recovery]',s.id,text);
    // Etap zajęty inną pracą (wyścig z nowym zleceniem): próba się nie liczy, termin za minutę.
    if(ZAJETY_RE.test(text)){await baza().query(`UPDATE app_sessions SET auto_retries=GREATEST(auto_retries-1,0),next_auto_retry_at=now()+interval '1 minute' WHERE id=$1`,[s.id]);continue;}
    // Inna odmowa wznowienia: bez nowego terminu — jeden wpis w dzienniku zamiast pętli.
    await baza().query(`UPDATE app_sessions SET auto_recovery=COALESCE(auto_recovery,'{}')||$2::jsonb WHERE id=$1`,[s.id,JSON.stringify({klasa:'permanent',powod:o.powod,komunikat:czlowiek(text)??text.slice(0,300)})]);
   }
  }
  try{await oznaczZastapioneKopie();}catch(e){console.error('[auto-recovery] zastąpione kopie',e instanceof Error?e.message:e);}
  try{await ponowGalerieSku(deps);}catch(e){console.error('[auto-recovery] galeria SKU',e instanceof Error?e.message:e);}
 }finally{trwa=false;}
}
