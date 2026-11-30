// Powtórka odbioru tej samej wersji sklepu. Raport „Blokada środowiska… nie jest to potwierdzona usterka kodu sklepu” (np. gdy
// przeglądarka środowiska odbioru nie działa) nie może iść jak zwykły nieudany odbiór: płatna poprawka Opusa bez zmian i odbiór
// liczony do limitu. Raport z environment_blocked (store-bundle.ts) nie zleca poprawki
// i nie liczy się do limitu: serwer sam zleca świeży odbiór tej samej wersji (ta sama rewizja i candidate_hash, nowa sesja odbiorcy)
// po 5, 15, 30, a potem co 60 minut. Panel pokazuje to jako stan systemu („Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie
// o 16:40”), nie jako decyzję operatora. Sklep zatrzymany przez takie odbiory wznawia „Wznów odbiór” samym nowym odbiorem, bez Opusa.
//
// Ponowienie według stanu środowiska. Dawniej 20/40/60 min na ślepo: przy sprawnym
// środowisku odbiór stał bez potrzeby, a przy niesprawnym startował i powtarzał tę samą porażkę. Teraz (environmentGate): powtórka
// rusza dopiero przy gotowej maszynie odbioru (agent codex: online, browser_ready, wolna przeglądarka, bez claim_block) — inaczej
// czeka z konkretnym powodem; a gdy maszyna od blokady zmieniła wersję (wdrożona poprawka środowiska), rusza od razu, bez czekania
// na termin. Błąd odczytu /v1/capabilities nie zatrzymuje ponowień: wtedy decyduje sam termin.

/** Znacznik klucza kroku odbioru powtarzanego na tej samej wersji. Klucz jest unikalny w store_build_steps i jest kluczem idempotencji
 *  nowej sesji w środowisku, więc niesie nowy resume_epoch kroku (rośnie przy każdej zmianie klucza). */
export const REPEAT_REVIEW_KEY=/:ponowny-odbior:(\d+)/;
/** Odstępy kolejnych prób po blokadzie środowiska (minuty): 5, 15, 30, potem co 60 — start i tak tylko przy gotowej maszynie odbioru. */
export const ENVIRONMENT_RETRY_MINUTES=[5,15,30,60] as const;
export const environmentRetryMinutes=(attempt:number)=>ENVIRONMENT_RETRY_MINUTES[Math.min(Math.max(Math.floor(attempt)||1,1),ENVIRONMENT_RETRY_MINUTES.length)-1];
/** Dawny limit odbiorów jednej wersji sprzedaży (revision − sale_revision). Nie zatrzymuje sklepu — zostaje
 *  tylko do rozliczenia sale_revision przy „Wznów odbiór” i wznowieniu po nazwie produktu. */
export const REVIEW_LIMIT=3;
export const REVIEW_LIMIT_ERROR='Sklep wymaga dalszych poprawek po trzech odbiorach';
export const ENVIRONMENT_WAIT='Odbiór czeka na sprawną przeglądarkę środowiska';
const clock=(at:Date)=>new Intl.DateTimeFormat('pl-PL',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Warsaw'}).format(at);
/** Stan sklepu w error (store_build_runs) na czas oczekiwania; storeProgress pokazuje go dosłownie. */
/** Krótka przyczyna z raportu odbiorcy (environment_problem bywa długi): pierwsze zdanie, najwyżej 90 znaków. */
export const shortProblem=(problem:unknown)=>{const t=(String(problem??'').replace(/\s+/g,' ').trim().split(/(?<=[.;])\s/)[0]??'').replace(/[.;,:\s]+$/,'');return t.length>90?`${t.slice(0,89)}…`:t;};
const withCause=(text:string,problem?:unknown)=>{const cause=shortProblem(problem);return cause?`${text} · przyczyna: ${cause}`:text;};
export const environmentWaitText=(at:Date,problem?:unknown)=>withCause(`${ENVIRONMENT_WAIT} · ponowienie o ${clock(at)}`,problem);
/** Termin minął albo jest poprawka, ale maszyna odbioru nie jest gotowa: czekamy na nią, nie na godzinę. */
export const environmentHoldText=(reason:string,problem?:unknown)=>withCause(`${ENVIRONMENT_WAIT} · ${reason}`,problem);
export const isEnvironmentWait=(error:unknown)=>String(error??'').startsWith(ENVIRONMENT_WAIT);

// Wyczerpane wznowienia środowiska (wystarczy ponowić tę samą sesję, zamiast zostawiać sklep w „blocked”). Limit modelu, przekroczony czas i utrata maszyny
// to też czekanie na system: serwer sam kontynuuje tę samą sesję (jak ręczne ponowne uruchomienie) po 30, 60, 120, 180, a potem co
// 240 minut, najwyżej ENVIRONMENT_RESUME_LIMIT razy; panel pokazuje, na co i do kiedy sklep czeka.
export const ENVIRONMENT_RESUME_LIMIT=8;
export const ENVIRONMENT_RESUME_MINUTES=[30,60,120,180,240] as const;
export const environmentResumeMinutes=(attempt:number)=>ENVIRONMENT_RESUME_MINUTES[Math.min(Math.max(Math.floor(attempt)||1,1),ENVIRONMENT_RESUME_MINUTES.length)-1];
export const RESUME_WAIT='Czeka na wznowienie w środowisku wykonawczym';
export const environmentResumeWaitText=(reason:string,at:Date)=>`${RESUME_WAIT} po ${reason} · ponowienie o ${clock(at)}`;
// Kody, których środowisko samo nie wznawia, a które są awarią maszyny albo bramki, nie sklepu: logowanie w bramce modeli, awaria
// procesu agenta, nieprzygotowany przebieg, niedostępna maszyna, koniec bez wyniku. Serwer kontynuuje tę samą sesję po 10, 30 i 60 min,
// najwyżej STORE_CONTINUE_LIMIT razy; potem stan dla człowieka z konkretnym powodem (shared/failure-reason.ts) i „Wznów”.
export const ENVIRONMENT_RESUME_REASON:Record<string,string>={rate_limit:'limicie modelu',model_overloaded:'przeciążeniu modelu',model_pool_unavailable:'odmowie puli kont bramki',timeout:'limicie czasu',worker_lost:'utracie maszyny'};
export const STORE_CONTINUE_REASON:Record<string,string>={auth:'odmowie logowania w bramce modeli',agent_crashed:'awarii procesu agenta',setup_failed:'błędzie przygotowania przebiegu',machine_unavailable:'niedostępności maszyny',no_result:'zakończeniu bez wyniku'};
export const STORE_CONTINUE_LIMIT=3;
export const STORE_CONTINUE_MINUTES=[10,30,60] as const;
// Proces agenta zabity z zewnątrz (SIGKILL/SIGTERM: brak pamięci, restart usługi) to utrata maszyny, nie błąd agenta.
const killedOutside=(state:any)=>state?.blad?.error_code==='agent_crashed'&&/signal:SIG(KILL|TERM)\b/.test(String(state?.blad?.error??''));
export const stepFailureCode=(state:any)=>killedOutside(state)?'worker_lost':String(state?.blad?.error_code??'');
/** Ile kontynuacji tej samej sesji wolno dołożyć po zakończonym przebiegu: 8 po wyczerpanym auto_resume środowiska, 3 po awarii maszyny
 *  albo bramki, 0 — przebieg nie nadaje się do kontynuacji (sukces, błąd danych, wygasła rozmowa). */
export function continuationLimit(state:any){
 if(!['failed','interrupted'].includes(state?.stan))return 0;
 const code=stepFailureCode(state);
 return Object.hasOwn(ENVIRONMENT_RESUME_REASON,code)?ENVIRONMENT_RESUME_LIMIT:Object.hasOwn(STORE_CONTINUE_REASON,code)?STORE_CONTINUE_LIMIT:0;
}
/** Rozmowa sesji nie istnieje już w środowisku (retain_days albo brak zapisu na maszynie): kontynuacja jest niemożliwa. */
export const sessionGone=(state:any)=>state?.stan==='failed'&&(/No conversation found with session ID/i.test(String(state?.blad?.error??''))||state?.blad?.error_code==='context_unavailable');
/** Przebieg, który da się kontynuować w tej samej sesji: wyczerpane auto_resume środowiska albo awaria maszyny lub bramki. */
export const stepContinuable=(state:any)=>!sessionGone(state)&&continuationLimit(state)>0;
export const continuationReason=(state:any)=>{const code=stepFailureCode(state);return ENVIRONMENT_RESUME_REASON[code]??STORE_CONTINUE_REASON[code]??'przerwaniu';};
/** Odstęp n-tej kontynuacji: rytm środowiska (30…240 min) albo 10, 30, 60 min po awarii maszyny lub bramki. */
export const continuationMinutes=(state:any,attempt:number)=>Object.hasOwn(ENVIRONMENT_RESUME_REASON,stepFailureCode(state))?environmentResumeMinutes(attempt)
 :STORE_CONTINUE_MINUTES[Math.min(Math.max(Math.floor(attempt)||1,1),STORE_CONTINUE_MINUTES.length)-1];
/** Sklep czeka na system (sprawną przeglądarkę odbioru albo wznowienie w środowisku), nie na człowieka. */
export const isSystemWait=(error:unknown)=>isEnvironmentWait(error)||String(error??'').startsWith(RESUME_WAIT);

type FailedReport={environment_blocked?:boolean};
/** Droga po niezaliczonym odbiorze: blokada środowiska → ponowny odbiór; inaczej poprawka Opusa — bez limitu odbiorów. */
export function failedReviewNext(_row:{revision:number;sale_revision?:number|null},report:FailedReport):'environment'|'repair'{
 return report.environment_blocked===true?'environment':'repair';
}
/** Kolejna próba po blokadzie środowiska: poprzedni raport tej samej wersji z blokadą → jego próba + 1, inaczej pierwsza. run to przebieg
 *  odbioru, z którego jest raport: ponowne przetworzenie tego samego przebiegu (np. po chwilowym błędzie bazy) nie liczy próby drugi raz. */
export function environmentRetry(previous:any,candidateHash:string,run:string|null,now=new Date(),versions:Record<string,string|null>|null=null){
 const same=previous?.candidate_hash===candidateHash&&previous?.environment_blocked===true,prior=Number(previous?.environment_retry?.attempt)||0;
 const attempt=same?(run&&previous.environment_retry?.run===run?Math.max(prior,1):prior+1):1;
 const minutes=environmentRetryMinutes(attempt);
 return {attempt,minutes,run,retry_after:new Date(now.getTime()+minutes*60_000).toISOString(),versions};
}

/** Maszyna z /v1/capabilities środowiska (src/capabilities.mjs). Odbiór idzie przez agenta codex. Mac floty ma kilku agentów
 *  (agents: claude i codex, agent = pierwszy z nich), więc liczy się lista — sam `agent` kazałby odbiorowi czekać na wyłączoną
 *  maszynę Windows, choć Mac odbiera. */
type Machine={id:string;agent?:string;agents?:string[];online?:boolean;version?:string|null;browser_ready?:boolean;browser_free?:number;claim_block?:string|null};
export const reviewMachines=(caps:any):Machine[]=>(Array.isArray(caps?.workers)?caps.workers:[]).filter((w:any)=>w&&(Array.isArray(w.agents)?w.agents.includes('codex'):w.agent==='codex'));
export const machineReady=(w:Machine)=>w.online===true&&w.browser_ready===true&&Number(w.browser_free)>0&&!w.claim_block;
/** Wersje maszyn odbioru w chwili blokady — późniejsza zmiana wersji to wdrożona poprawka środowiska. */
export const machineVersions=(caps:any):Record<string,string|null>|null=>{const list=reviewMachines(caps);return list.length?Object.fromEntries(list.map(w=>[w.id,w.version??null])):null;};
/** Czy powtórka odbioru może ruszyć teraz. caps=null (błąd odczytu capabilities) albo brak maszyn codex w odpowiedzi → decyduje sam
 *  termin (niepełny odczyt nie wstrzymuje odbioru na zawsze). Bez gotowej maszyny odbioru
 *  czeka z powodem (także po terminie); z gotową — rusza po terminie albo od razu, gdy któraś gotowa maszyna zmieniła wersję od blokady. */
export function environmentGate(retry:{retry_after?:string|null;versions?:Record<string,string|null>|null}|null|undefined,caps:any,now=Date.now()):{start:boolean;reason:string|null;updated:boolean}{
 const due=!retry?.retry_after||new Date(retry.retry_after).getTime()<=now;
 if(!caps)return {start:due,reason:null,updated:false};
 const machines=reviewMachines(caps),ready=machines.filter(machineReady);
 if(!machines.length)return {start:due,reason:null,updated:false};
 if(!ready.length){
  // Powód z maszyny, która jest w sieci (zajęta, niegotowa), zanim padnie na wyłączoną.
  const m=machines.find(w=>w.online===true)??machines[0];
  const reason=!m.online?`maszyna ${m.id} offline`:!m.browser_ready?`przeglądarka środowiska niegotowa (${m.id})`
   :m.claim_block?`maszyna ${m.id} wstrzymana (${m.claim_block})`:`brak wolnej przeglądarki (${m.id})`;
  return {start:false,reason,updated:false};
 }
 const seen=retry?.versions??null;
 const updated=!!seen&&ready.some(w=>w.id in seen&&seen[w.id]!==(w.version??null));
 return {start:due||updated,reason:null,updated};
}
/** Katalog dowodów odbioru: powtórka tej samej rewizji ma własny (te same nazwy plików z innego przebiegu to nie konflikt). */
export const reviewEvidenceDir=(revision:number,requestKey:string)=>{const m=REPEAT_REVIEW_KEY.exec(requestKey);return m?`${revision}-ponowny-${m[1]}`:String(revision);};
/** Dopisek polecenia świeżej sesji odbiorcy. */
export const repeatReviewNote=(hash:string,reason:string)=>`\nPONOWNY ODBIÓR TEJ SAMEJ WERSJI (candidate_hash ${hash}): ${reason} To nowa sesja odbiorcy — odbierz tę wersję od nowa według kontraktu, ze wszystkimi sprawdzeniami i zakupem testowym. Wcześniejsze raporty tej wersji nie są wzorcem: oceniasz stan strony teraz. Jeśli narzędzia znów nie pozwolą wykonać sprawdzeń, zgłoś to polami environment_blocked i environment_problem, bez zgadywania usterek sklepu.`;

/** Sklep zatrzymany po odbiorze bez winy strony: ostatni raport tej wersji ma blokadę środowiska albo (raporty sprzed environment_blocked)
 *  sklep stanął na limicie odbiorów — „Wznów odbiór” zleca sam nowy odbiór tej samej wersji. Krok odbioru jest przetworzony albo, po raporcie
 *  z blokadą, jego powtórka nie żyje w środowisku: przerwana w oczekiwaniu przed wysłaniem (step_sent=false) albo zakończona porażką
 *  agenta (np. padła przeglądarka). Wysłanego i trwającego przebiegu nie zastępujemy. */
export const canRepeatReview=(row:any)=>row.status==='blocked'&&!row.deleted_at&&!!row.candidate_hash&&row.step_kind==='review'
 &&(row.execution_state==='processed'?row.review_environment===true||row.error===REVIEW_LIMIT_ERROR
  :row.review_environment===true&&(['failed','interrupted','cancelled'].includes(row.execution_state)||(row.execution_state==='queued'&&row.step_sent===false)));

type Db={query:(sql:string,args?:unknown[])=>Promise<{rowCount:number|null;rows:any[]}>};
/** Krok odbioru tej rewizji zaczyna się od nowa w nowej sesji odbiorcy. To ten sam wiersz (UNIQUE(build_id,kind,revision)): nowy klucz
 *  (nowy resume_epoch), bez poprzedniej sesji, wyniku i licznika wznowień; retry_after wstrzymuje start do terminu. */
export async function repeatReviewStep(db:Db,stepId:string,row:{id:string;revision:number},body:Record<string,unknown>,retryAfter:string|null){
 const r=await db.query(`UPDATE store_build_steps SET request_key=$2||(resume_epoch+1)::text,resume_epoch=resume_epoch+1,request_body=$3,previous_session=NULL,gateway_session=NULL,
  srodowisko_run=NULL,srodowisko=true,state='queued',result=NULL,resume_count=0,resource_resume_count=0,retry_after=$4,updated_at=now() WHERE id=$1 AND kind='review' RETURNING request_key`,
  [stepId,`store:${row.id}:review:${row.revision}:ponowny-odbior:`,body,retryAfter]);
 if(!r.rowCount)throw Error('Brak kroku odbioru do powtórzenia');
 return String(r.rows[0].request_key);
}
