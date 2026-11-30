import { z } from 'zod';
import { KnownToolError } from './types';
import { BladFloty, NIEPRZYJETE, nieprzyjete } from './flota-blad';
import type { OdpowiedzPytania } from './fleet';
import { copyExecutionBody, srodowiskoSesje } from './copy-execution';

// Wspólny mechanizm kontrolerów „research” i „marka”: tury rozmowy z Solem w środowisku wykonawczym,
// z których KAŻDA jest osobną płatną operacją w dzienniku app_calls.
//
// Kolejność jest zawsze ta sama i wynika z AGENTS.md: najpierw trwały wpis z rezerwacją,
// potem zlecenie, natychmiast zapis uchwytu przebiegu (provider_checkpoint.sesja), dopiero
// potem czekanie na wynik. Po restarcie lub zerwanym połączeniu kontroler odczytuje ten sam
// przebieg po zapisanym uchwycie. Zlecenie bez zapisanego uchwytu ma nieznany wynik i NIE
// jest ponawiane automatycznie — wymaga jawnego wznowienia przez operatorkę.

export class ShutdownSignal extends Error {constructor(){super('Zatrzymywanie aplikacji — odbiór zleconego kroku po restarcie.');}}

export type ZlecenieSesji={sesja:string;przebieg:string;maszyna:string|null};
export type StanSesji={sesja:string;status:string;odpowiedz:string|null;kosztUsd:number|null;przebieg:string|null;maszyna:string|null;
  /** Przebieg czeka w kolejce środowiska (żadna maszyna go jeszcze nie wzięła). */
  kolejka?:boolean;
  /** Czekające automatyczne wznowienie: kod błędu poprzedniej próby (model_overloaded, rate_limit, worker_lost…), termin i numer próby. */
  wznowienie?:string|null;ponowienie?:string|null;proba?:number|null;
  /** `work_result_id` zakończonego zlecenia — klucz paragonu przyjęcia (przyjecie-wyniku.ts); brak dla /v1. */
  wynikId?:string|null;
  /** Błąd zakończonego przebiegu ze środowiska (error.code, error.message) — panel pokazuje go zamiast samego stanu. */
  blad?:{kod:string|null;komunikat:string|null}|null};
/**
 * Rozmowa agenta usunięta przez środowisko: katalog sesji na VM — razem z historią CLI
 * (CODEX_HOME/sessions, CLAUDE_CONFIG_DIR/projects) — retencja usuwa retain_days (domyślnie 7) po ostatnim przebiegu, a rekord
 * sesji zostaje. Wiadomość przechodzi, ale `codex exec resume` kończy się w sekundę agent_crashed „no rollout found for thread id”
 * (Claude: „No conversation found with session ID”), zanim agent zacznie pracę. W tej sesji nic się już nie wznowi.
 */
export const ROZMOWA_USUNIETA=/no rollout found for thread id|No conversation found with session ID/i;
export const rozmowaUsunieta=(blad:StanSesji['blad'])=>ROZMOWA_USUNIETA.test(String(blad?.komunikat??''));
/** Kod i treść błędu przebiegu do panelu (jak w search/instagram.ts), bez stanu „error”, który nic nie mówi. */
export const powodSrodowiska=(blad:StanSesji['blad'])=>blad?[blad.kod,String(blad.komunikat??'').replace(/\s+/g,' ').trim().slice(0,300)].filter(Boolean).join(': '):'';
/** Kontynuacja w sesji, której rozmowy środowisko już nie ma: przebieg zakończony bez pracy agenta, wynik znany (status failed). */
export class RozmowaUsunieta extends KnownToolError{
  constructor(message:string,readonly sesja:string,readonly callId:string){super(message);}
}
/**
 * Kolejka maszyn AI („Podobne” dla 3 kreacji stało 40 min bez jednego obrazu, a panel pokazywał „W trakcie”).
 * Panel rozróżnia „czeka w kolejce” od „AI pracuje”; po KOLEJKA_DLUGO_MIN minutach komunikat mówi, że maszyna jest zajęta.
 */
export const KOLEJKA_AI='Czeka w kolejce na maszynę AI';
/**
 * Diagnoza (GET /api/srodowisko/stan): „kolejka” to bywa nie zajęta maszyna, tylko
 * odmowy modelu gpt-6.1-sol u dostawcy („Selected model is at capacity”). Środowisko samo ponawia po 1, 5, 15, a potem co 30 min.
 */
export const godzina=(iso:string|null|undefined)=>{const t=Date.parse(iso??'');return Number.isFinite(t)?new Date(t).toLocaleTimeString('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'}):null;};
export function komunikatWznowienia(kod:string,ponowienie:string|null|undefined,proba:number|null|undefined){
  const kiedy=godzina(ponowienie);const ktora=proba?` (próba ${proba})`:'';
  if(kod==='model_overloaded'||kod==='rate_limit')return `Model AI jest teraz przeciążony u dostawcy — środowisko samo ponowi próbę${kiedy?` o ${kiedy}`:''}${ktora}. Nic nie przepadło.`;
  if(kod==='worker_lost')return `Maszyna AI straciła połączenie — praca wznowi się, gdy maszyna wróci${ktora}.`;
  return `Poprzednia próba AI przerwana (${kod}) — środowisko ponowi ją${kiedy?` o ${kiedy}`:''}${ktora}.`;
}
export const KOLEJKA_DLUGO_MIN=15;
export const komunikatKolejki=(label:string,min:number)=>min>=KOLEJKA_DLUGO_MIN
  ?`${KOLEJKA_AI} już ${min} min — maszyna jest zajęta innymi zadaniami. Możesz poczekać albo zacząć w nowej rozmowie.`
  :`${KOLEJKA_AI}${min?` (${min} min)`:''} — „${label}” ruszy, gdy maszyna się zwolni.`;
/** Zapisana treść zlecenia tury: dokładne ciało nowej sesji (z promptem) i sesja środowiska, do której idzie wiadomość (null = nowa sesja). */
export type Wykonanie={request_body:any;previous_session?:string|null};
type Zadanie={prompt:string;label:string;operationId?:string;timeoutSec?:number};
/** Sesje jednej tury: zlecenie (pod zapisanym kluczem), odczyt po kluczu, stan łańcucha przebiegów, zatrzymanie. */
export type SesjeTury={
  zacznijSesje(task:Zadanie):Promise<ZlecenieSesji>;
  dopiszDoSesji(sesja:string,task:Zadanie):Promise<ZlecenieSesji>;
  znajdzZlecenie(operationId:string):Promise<ZlecenieSesji>;
  stanSesji(sesja:string,przebieg?:string|null):Promise<StanSesji>;
  zatrzymajSesje(sesja:string):Promise<void>;
};

export type ChainDeps = {
  reserve(session:any,tool:string,args:any):Promise<any>;
  complete(call:any,result:any,isModel?:boolean):Promise<void>;
  failCall(call:any,error:any,known:boolean):Promise<void>;
  /** Znany, zakończony przebieg, którego wyniku nie przyjmujemy (koszt zapisany, status failed). */
  settleFailed(call:any,result:any,message:string):Promise<void>;
  /** Odrzuca przyjęte już tury (np. dwa razy zły JSON), żeby jawne wznowienie wykonało je od nowa. */
  discard(callIds:string[],message:string):Promise<void>;
  checkpoint(call:any,data:Record<string,any>):Promise<void>;
  getSession(id:string):Promise<any>;
  finishResult(session:any,result:any):Promise<void>;
  /** Persist finished copies for the live panel without completing the active stage. */
  saveResultCheckpoint?(session:any,result:any):Promise<void>;
  progress(session:any,step:number,message:string):Promise<void>;
  /** Narzędzie z dziennikiem (fetch_page, check_name, generate_image, inspect_media). Zwraca null dla zapisanej porażki. */
  toolCall(session:any,tool:string,args:any):Promise<any>;
  readAssetText(id:string,productId:string):Promise<string>;
  assetInfo(id:string,productId:string):Promise<{id:string;mime_type:string;size_bytes:number;kind:string;name:string;metadata:any}>;
  /** Pomniejszony podgląd obrazu jako data URL (JPEG na jasnym tle) do oceny przez model. */
  imagePreview(id:string,productId:string,side?:number):Promise<string>;
  saveDocument(session:any,name:string,markdown:string,metadata?:Record<string,any>):Promise<{id:string}>;
  shuttingDown():boolean;
  sleep(ms:number):Promise<void>;
  fleet:{
    pytanie(task:{prompt:string;instructions?:string;schema?:Record<string,any>;model?:string;effort?:string;retryModelTimeout?:boolean;czekajSek?:number;label?:string;images?:{url:string}[]}):Promise<OdpowiedzPytania>;
  };
  /** Wykonawca tur. Domyślnie środowisko wykonawcze (srodowiskoSesje); testy podstawiają atrapę. */
  sesje?:(wykonanie:Wykonanie)=>SesjeTury;
};

export type Turn = {odpowiedz:string;sesja:string;przebieg:string|null;kosztUsd:number|null;call_id:string;runtime?:string};
export type HistoryEntry = {prompt:string;odpowiedz:string};
const REJECTED=[400,401,403,404,409,422,429];
const msg=(error:unknown)=>error instanceof Error?error.message:String(error);

/**
 * Gdy rozmowy nie da się kontynuować po uchwycie (rozmowa zaczęta na dawnej bramce środowiska),
 * zaczynamy nową sesję z dotychczasowym przebiegiem rozmowy wklejonym na początek.
 */
export function transcriptPrompt(history:HistoryEntry[],prompt:string){
  return [
    'Kontynuujemy wcześniejszą rozmowę. Poniżej jej dotychczasowy przebieg: moje wiadomości i Twoje odpowiedzi.',
    ...history.flatMap((entry,index)=>[`===== MOJA WIADOMOŚĆ ${index+1} =====`,entry.prompt,`===== TWOJA ODPOWIEDŹ ${index+1} =====`,entry.odpowiedz]),
    '===== NOWA WIADOMOŚĆ =====',prompt,
  ].join('\n\n');
}

/** Ostatni obiekt JSON z odpowiedzi modelu (także w płotkach ```json). */
export function parseJsonReply(text:string):any{
  const trimmed=String(text??'').trim();
  const candidates=[trimmed,...[...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m=>m[1].trim()).reverse()];
  const first=trimmed.indexOf('{');const last=trimmed.lastIndexOf('}');
  if(first>=0&&last>first)candidates.push(trimmed.slice(first,last+1));
  for(const candidate of candidates){try{const value=JSON.parse(candidate);if(value&&typeof value==='object'&&!Array.isArray(value))return value;}catch{}}
  throw new SyntaxError('Odpowiedź nie zawiera poprawnego obiektu JSON.');
}

type TurnOptions = {execution?:Wykonanie;tool:string;key:string;label:string;prompt:string;continueFrom?:string|null;continueRuntime?:string|null;history?:HistoryEntry[];minLength?:number;pollMs?:number;timeoutSec?:number;mcpServers?:{name:string;url:string;headers?:Record<string,string>}[];browser?:boolean};

/** Tura zlecona dawnej bramce, już odpiętej: jej wyniku nie da się już odebrać ani rozliczyć. */
export const DAWNA_BRAMKA='Krok zlecono dawnej bramce floty, która została odpięta; jego wyniku i kosztu nie da się już odebrać.';

/** Jedna tura rozmowy: rezerwacja → zlecenie → zapis uchwytu → odbiór. Powtórne wywołanie odczytuje zapisany wynik. */
export async function fleetTurn(s:any,deps:ChainDeps,o:TurnOptions):Promise<Turn>{
  const call=await deps.reserve(s,o.tool,{step:o.key,session:s.id});
  const remember=(turn:Turn)=>{o.history?.push({prompt:o.prompt,odpowiedz:turn.odpowiedz});return turn;};
  if(call.cached&&call.status==='complete')return remember({...call.result,call_id:call.id});
  if(call.cached&&call.status==='failed')throw new KnownToolError(`Krok „${o.label}” nie powiódł się: ${call.error??'brak szczegółów'}. Wznów etap, aby wykonać go ponownie.`);
  const saved=call.provider_checkpoint;
  // Zlecona kiedyś dawnej bramce i nierozliczona tura: bramki już nie pytamy. Wynik i koszt zostają nieznane (status failed),
  // a wznowienie etapu wykonuje turę od nowa w środowisku — jak każdą znaną porażkę tury.
  if(call.cached&&saved?.runtime!=='srodowisko'&&(saved?.sesja||saved?.submission_key)){
    await deps.settleFailed(call,{runtime:'flota',sesja:saved.sesja??null,przebieg:saved.przebieg??null,kosztUsd:null},DAWNA_BRAMKA);
    throw new KnownToolError(`Krok „${o.label}”: ${DAWNA_BRAMKA} Wznów etap, aby wykonać go od nowa w środowisku wykonawczym.`);
  }
  // Każda nowa tura idzie do środowiska wykonawczego. Rozmowy zaczętej na dawnej bramce nie da się tam kontynuować,
  // więc zaczynamy nową sesję z dotychczasowym przebiegiem rozmowy w poleceniu (jak przy nowej sesji z kontekstem).
  const legacyConversation=!!o.continueFrom&&o.continueRuntime!=='srodowisko';
  const execution:Wykonanie=saved?.execution??o.execution??{
    request_body:copyExecutionBody(legacyConversation&&o.history?.length?transcriptPrompt(o.history,o.prompt):o.prompt,o.timeoutSec,{servers:o.mcpServers,browser:o.browser}),
    previous_session:legacyConversation?null:o.continueFrom??null};
  const sesje=(deps.sesje??srodowiskoSesje)(execution);
  if(!call.cached){
    const data={runtime:'srodowisko',execution,...(legacyConversation?{legacy_conversation:o.continueFrom}:{})};
    await deps.checkpoint(call,data);call.provider_checkpoint={...saved,...data};
  }
  let handle:{sesja:string;przebieg:string|null}|null=call.provider_checkpoint?.sesja?{sesja:call.provider_checkpoint.sesja,przebieg:call.provider_checkpoint.przebieg??null}:null;
  // Po restarcie lub utracie odpowiedzi wykonujemy wyłącznie GET po kluczu zapisanym PRZED POST.
  if(!handle&&call.cached&&call.provider_checkpoint?.submission_key){
    const accepted=await recoverSubmission(deps,sesje,call.provider_checkpoint.submission_key);
    if(accepted){await deps.checkpoint(call,{...accepted,reconciled_at:new Date().toISOString()});handle=accepted;}
  }
  if(!handle&&call.cached)throw new Error(`Nieznany wynik zlecenia kroku „${o.label}”. Nie ponowiono płatnego wywołania.`);
  if(!handle){
    const label=`${o.label} · ${String(s.input?.product?.name??'').slice(0,40)}`.slice(0,80);
    const fresh=!execution.previous_session;const prompt=String(execution.request_body?.prompt??o.prompt);let accepted:ZlecenieSesji|null=null;
    const operationId=`research-${call.id}`;
    await deps.checkpoint(call,{submission_key:operationId,submission_started_at:new Date().toISOString()});
    for(let attempt=0;!accepted;attempt++){
      try{accepted=fresh?await sesje.zacznijSesje({prompt,label,operationId,timeoutSec:o.timeoutSec}):await sesje.dopiszDoSesji(execution.previous_session!,{prompt,label,operationId,timeoutSec:o.timeoutSec});}
      catch(error){
        // 409 bez przyjęcia zlecenia: poprzednia tura tej sesji jeszcze biegnie.
        if(error instanceof BladFloty&&error.kod===409&&attempt<8&&!deps.shuttingDown()){await deps.sleep(20000);continue;}
        // Restart środowiska albo odmowa połączenia: zlecenia nie przyjęto, a ten sam Idempotency-Key i tak nie zdubluje przebiegu.
        if(nieprzyjete(error)&&attempt<15&&!deps.shuttingDown()){await deps.sleep(20000);continue;}
        const refused=nieprzyjete(error);const known=error instanceof BladFloty&&REJECTED.includes(error.kod)||refused;
        if(!known){accepted=await recoverSubmission(deps,sesje,operationId);if(accepted)break;}
        await deps.failCall(call,error,known);
        throw known?new KnownToolError(refused?`${NIEPRZYJETE} (krok „${o.label}”: ${msg(error)}). Nic nie zlecono ani nie naliczono.`:`Środowisko wykonawcze nie przyjęło kroku „${o.label}”: ${msg(error)}`):error;
      }
    }
    const submittedAt=new Date().toISOString();
    await deps.checkpoint(call,{sesja:accepted.sesja,przebieg:accepted.przebieg,maszyna:accepted.maszyna,submitted_at:submittedAt,prompt_chars:prompt.length,new_conversation:fresh});
    call.provider_checkpoint={...call.provider_checkpoint,submitted_at:submittedAt};
    handle={sesja:accepted.sesja,przebieg:accepted.przebieg};
  }
  return remember(await awaitTurn(s,deps,sesje,call,handle,o));
}

async function recoverSubmission(deps:ChainDeps,sesje:SesjeTury,key:string):Promise<ZlecenieSesji|null>{
  for(let attempt=0;attempt<6;attempt++){
    if(deps.shuttingDown())throw new ShutdownSignal();
    try{return await sesje.znajdzZlecenie(key);}catch{}
    if(attempt<5)await deps.sleep(10000);
  }
  return null;
}

async function awaitTurn(s:any,deps:ChainDeps,sesje:SesjeTury,call:any,handle:{sesja:string;przebieg:string|null},o:TurnOptions):Promise<Turn>{
  let misses=0;
  const cp=call.provider_checkpoint??{};const zlecono=Date.parse(cp.submitted_at??'');
  let kolejkaOd=cp.queued_since&&!cp.started_at?Math.min(Date.parse(cp.queued_since),Number.isFinite(zlecono)?zlecono:Infinity):null;let ruszyl=!!cp.started_at;let pokazane=-1;let czekanie:string|null=cp.waiting_reason?`${cp.waiting_reason}|${cp.retry_at??''}`:null;
  for(;;){
    if(deps.shuttingDown())throw new ShutdownSignal();
    const current=await deps.getSession(s.id);
    if(current.status!=='running')return settleStopped(deps,sesje,call,handle,o);
    if(new Date(current.deadline_at).getTime()<Date.now())throw new Error(`Upłynął limit czasu etapu podczas kroku „${o.label}”. Zlecony przebieg zostanie odebrany po wznowieniu.`);
    let state:StanSesji;
    try{state=await sesje.stanSesji(handle.sesja,handle.przebieg);misses=0;}
    catch(error){
      // „Nie ma takiej sesji” kilka razy z rzędu: nie wiemy, co się stało z płatnym przebiegiem.
      if(error instanceof BladFloty&&error.kod===404&&++misses>=5){await deps.failCall(call,error,false);throw new Error(`Środowisko wykonawcze nie odnajduje zleconego kroku „${o.label}”. Wynik i koszt są nieznane.`);}
      await deps.sleep(o.pollMs??10000);continue;
    }
    if(state.status==='running'){
      // Czekające wznowienie po błędzie (przeciążony model, utracona maszyna) — niezależnie od tego, czy tura już pracowała.
      if(state.kolejka&&state.wznowienie){
        const klucz=`${state.wznowienie}|${state.ponowienie??''}`;
        if(klucz!==czekanie){czekanie=klucz;await deps.checkpoint(call,{waiting_reason:state.wznowienie,retry_at:state.ponowienie??null,attempt:state.proba??null});
          await deps.progress(s,0,komunikatWznowienia(state.wznowienie,state.ponowienie,state.proba));}
        await deps.sleep(o.pollMs??10000);continue;
      }
      if(czekanie&&state.kolejka===false){czekanie=null;await deps.checkpoint(call,{waiting_reason:null,retry_at:null});await deps.progress(s,0,`AI pracuje: ${o.label}…`);}
      // Kolejka liczy się tylko do pierwszego startu: późniejsze automatyczne kontynuacje to dalsza praca tej tury.
      if(state.kolejka&&!ruszyl){
        // Przebieg, który jeszcze nie ruszył, czeka od zlecenia (submitted_at) — także gdy pierwszy odczyt kolejki był dopiero po restarcie panelu.
        if(!kolejkaOd){const od=Date.parse(call.provider_checkpoint?.submitted_at??'');kolejkaOd=Number.isFinite(od)?Math.min(od,Date.now()):Date.now();await deps.checkpoint(call,{queued_since:new Date(kolejkaOd).toISOString()});}
        const min=Math.floor((Date.now()-kolejkaOd)/60000);
        if(min!==pokazane){pokazane=min;await deps.progress(s,0,komunikatKolejki(o.label,min));}
      }else if(!ruszyl&&state.kolejka===false){
        ruszyl=true;await deps.checkpoint(call,{started_at:new Date().toISOString()});
        if(kolejkaOd)await deps.progress(s,0,`AI pracuje: ${o.label}…`);
      }
      await deps.sleep(o.pollMs??10000);continue;
    }
    const result={odpowiedz:(state.odpowiedz??'').trim(),sesja:state.sesja||handle.sesja,przebieg:state.przebieg,kosztUsd:state.kosztUsd,status:state.status,wynikId:state.wynikId??null,...(call.provider_checkpoint?.runtime?{runtime:call.provider_checkpoint.runtime}:{})};
    if(state.status!=='ok'){
      const powod=powodSrodowiska(state.blad);
      // Tylko wiadomość w istniejącej sesji może trafić na usuniętą rozmowę; nowa sesja z tym błędem to inna awaria.
      const usunieta=!!call.provider_checkpoint?.execution?.previous_session&&rozmowaUsunieta(state.blad);
      await deps.settleFailed(call,{...result,...(state.blad?{blad:state.blad}:{}),...(usunieta?{rozmowa_usunieta:true}:{})},`Przebieg floty zakończył się stanem „${state.status}”${powod?` (${powod})`:''}.`);
      if(usunieta)throw new RozmowaUsunieta(`Krok „${o.label}”: środowisko wykonawcze nie ma już rozmowy agenta z sesji ${handle.sesja} (usunięta po okresie przechowywania; ${powod}). Agent nie zaczął pracy.`,handle.sesja,call.id);
      throw new KnownToolError(`Krok „${o.label}” zakończył się na flocie stanem „${state.status}”${powod?`: ${powod}`:''}. Wznów etap, aby go powtórzyć.`);
    }
    const min=o.minLength??1;
    if(result.odpowiedz.length<min){await deps.settleFailed(call,result,`Odpowiedź ma ${result.odpowiedz.length} znaków, wymagane co najmniej ${min}.`);throw new KnownToolError(`Krok „${o.label}”: model oddał za krótką odpowiedź. Wznów etap, aby go powtórzyć.`);}
    await deps.complete(call,result,true);
    return {...result,call_id:call.id};
  }
}

/** Etap zatrzymany w trakcie kroku: zatrzymujemy przebieg i próbujemy go rozliczyć, zamiast zostawiać nieznany koszt. */
async function settleStopped(deps:ChainDeps,sesje:SesjeTury,call:any,handle:{sesja:string;przebieg:string|null},o:TurnOptions):Promise<never>{
  try{await sesje.zatrzymajSesje(handle.sesja);}catch{}
  for(let i=0;i<9;i++){
    try{const state=await sesje.stanSesji(handle.sesja,handle.przebieg);if(state.status!=='running'){await deps.settleFailed(call,{odpowiedz:(state.odpowiedz??'').trim(),sesja:state.sesja,przebieg:state.przebieg,kosztUsd:state.kosztUsd,status:state.status},'Etap zatrzymano w trakcie kroku.');break;}}catch{}
    await deps.sleep(10000);
  }
  throw new StoppedSignal(o.label);
}
export class StoppedSignal extends Error {constructor(label:string){super(`Zatrzymano podczas kroku „${label}”.`);}}

/** Tura z odpowiedzią JSON. Przy złym kształcie jedna poprawka w tej samej rozmowie. */
export async function fleetJsonTurn<T>(s:any,deps:ChainDeps,o:TurnOptions&{schema:z.ZodType<T>}):Promise<{value:T;turn:Turn}>{
  const first=await fleetTurn(s,deps,{...o,minLength:2});
  const parse=(text:string)=>o.schema.parse(parseJsonReply(text));
  try{return {value:parse(first.odpowiedz),turn:first};}
  catch(error){
    const problem=error instanceof z.ZodError?error.issues.slice(0,8).map(i=>`${i.path.join('.')||'(całość)'}: ${i.message}`).join('; '):msg(error);
    const fix=await fleetTurn(s,deps,{...o,key:`${o.key}-poprawka`,label:`${o.label} (poprawka formatu)`,continueFrom:first.sesja,continueRuntime:first.runtime,minLength:2,history:[{prompt:o.prompt,odpowiedz:first.odpowiedz}],
      prompt:`Twoja poprzednia odpowiedź nie jest poprawnym obiektem JSON w wymaganym kształcie. Błędy: ${problem}\n\nWypisz ponownie CAŁY obiekt JSON w wymaganym kształcie. Bez płotków \`\`\`, bez komentarza przed ani po.`});
    try{return {value:parse(fix.odpowiedz),turn:fix};}
    catch(second){
     await deps.discard([first.call_id,fix.call_id],'Model dwa razy oddał JSON w złym kształcie.');
     throw new KnownToolError(`${o.label}: model nie oddał poprawnego JSON-a (${error instanceof z.ZodError?problem:msg(second)}). Wznów etap, aby powtórzyć ten krok.`);
    }
  }
}
