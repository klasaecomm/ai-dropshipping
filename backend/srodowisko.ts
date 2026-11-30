// Klient środowiska uruchomieniowego agentów (kontrakt HTTP pod ścieżkami /v1).
// Sesja = trwały katalog i sesja CLI na VM; przebieg = jedno wykonanie promptu. Limit modelu, przekroczony czas
// i utratę maszyny wznawia samo środowisko (auto_resume) jako kolejny przebieg z parent_run_id; aplikacja tylko
// zleca, czyta stan ostatniego przebiegu łańcucha i pobiera pliki z wynik/<run_id>/.
// Adres środowiska: SRODOWISKO_URL (albo FLOTA_SRODOWISKO_URL), klucz: SRODOWISKO_API_KEY. Bez adresu albo klucza
// środowisko nie jest podpięte i każde wywołanie kończy się jawnym błędem not_configured.
// Adres kończący się na /service/v1/runtime włącza tryb zleceń (srodowisko-flota): ten sam kontrakt /v1
// idzie przez usługę zleceń, która przekazuje żądania środowisku.
import {klientFloty,zlecenieZ} from './srodowisko-flota';
export {zlecenieZ} from './srodowisko-flota';
export function adresSrodowiska(env:NodeJS.ProcessEnv=process.env){
 const jawny=String(env.FLOTA_SRODOWISKO_URL||env.SRODOWISKO_URL||'').trim();
 return jawny.replace(/\/+$/,'').replace(/\/v1$/,'');
}
export const srodowiskoPodpiete=()=>!!process.env.SRODOWISKO_API_KEY&&adresSrodowiska()!=='';
export class SrodowiskoBlad extends Error{
 constructor(message:string,readonly status:number,readonly code:string|null=null){super(message);}
 // Brak połączenia, 429 i 5xx: zlecenie nie zostało rozstrzygnięte — ten sam odczyt albo ten sam Idempotency-Key później.
 // Brak konfiguracji nie mija sam, więc nie jest chwilowy (bez zapasowej drogi — jawny błąd).
 get chwilowy(){return this.code!=='not_configured'&&(this.status===0||this.status===429||this.status>=500);}
}
// Praca jako zlecenia (flota-work/1, srodowisko-flota): tylko gdy adres kończy się na `…/service/v1/runtime` i nie
// wymuszono SRODOWISKO_KONTRAKT=v1. Każdy inny adres (np. lokalne środowisko, atrapa w testach) zostaje przy /v1.
export const kontraktFloty=()=>process.env.SRODOWISKO_KONTRAKT!=='v1'&&/\/service\/v1\/runtime$/.test(adresSrodowiska());
const adresFloty=()=>adresSrodowiska().replace(/\/service\/v1\/runtime$/,'')+'/service/v1';
async function zapytanie(sciezka:string,init:RequestInit={},timeoutMs=60000,baza?:string){
 if(!srodowiskoPodpiete())throw new SrodowiskoBlad('Brak konfiguracji środowiska wykonawczego (SRODOWISKO_URL, SRODOWISKO_API_KEY)',0,'not_configured');
 let r:Response;
 try{r=await fetch((baza??adresSrodowiska()+'/v1')+sciezka,{...init,headers:{Authorization:`Bearer ${process.env.SRODOWISKO_API_KEY}`,...Object.fromEntries(new Headers(init.headers))},signal:AbortSignal.timeout(timeoutMs)});}
 catch(e){throw new SrodowiskoBlad(`Środowisko wykonawcze nieosiągalne (${sciezka.split('?')[0]}): ${e instanceof Error?e.message:String(e)}`,0);}
 if(!r.ok){
  let error:any=null;try{error=(await r.json())?.error;}catch{}
  throw new SrodowiskoBlad(`Środowisko wykonawcze HTTP ${r.status}${error?.code?' '+error.code:''}${error?.message?': '+String(error.message).slice(0,500):''}`,r.status,error?.code??null);
 }
 return r;
}
const id=(value:string)=>encodeURIComponent(value);
const zlecenia=klientFloty((sciezka,init,timeoutMs)=>zapytanie(sciezka,init,timeoutMs,adresFloty()));
const json=(body:unknown,klucz:string):RequestInit=>({method:'POST',headers:{'content-type':'application/json','Idempotency-Key':klucz},body:JSON.stringify(body)});
export type Przyjete={session_id:string;run_id:string;status:string};
export const sesja=async(sesjaId:string)=>zlecenieZ(sesjaId)?zlecenia.sesja(sesjaId):(await zapytanie(`/sessions/${id(sesjaId)}`)).json();
export const przebieg=async(runId:string)=>zlecenieZ(runId)?zlecenia.przebieg(runId):(await zapytanie(`/runs/${id(runId)}`)).json();
export const zdarzenia=async(runId:string,after=-1)=>zlecenieZ(runId)?zlecenia.zdarzenia(runId,after):(await zapytanie(`/runs/${id(runId)}/events?after=${after}`)).json();
export const anuluj=async(runId:string)=>zlecenieZ(runId)?zlecenia.anuluj(runId):(await zapytanie(`/runs/${id(runId)}/cancel`,{method:'POST'})).json();
// Szybkie zapytanie (POST /v1/queries): jedno wywołanie modelu przez środowisko, bez agenta; odpowiedź w tym samym
// żądaniu, wynik zawsze znany (state succeeded | failed z error.retryable). Ten sam klucz oddaje zapisany wynik.
export type Zapytanie={model:string;effort:string;prompt:string;instructions?:string;images?:{url:string}[];schema?:Record<string,unknown>;web_search?:boolean;timeout_sec?:number;metadata?:Record<string,unknown>};
export type WynikZapytania={query_id:string;state:'running'|'succeeded'|'failed';text:string|null;data:any;error:{code:string;message:string;status?:number;retryable:boolean}|null;usage:any;work_result_id?:string|null};
export const zapytanieModelu=async(klucz:string,body:Zapytanie):Promise<WynikZapytania>=>kontraktFloty()?zlecenia.zapytanie(klucz,body) as Promise<WynikZapytania>:(await zapytanie('/queries',json(body,klucz),((body.timeout_sec??300)+30)*1000)).json();
// Po kluczu: najpierw zlecenie, potem zapytanie /v1 (ten sam klucz, inna przestrzeń).
export const zapytaniePoKluczu=async(klucz:string):Promise<WynikZapytania|null>=>(kontraktFloty()?await zlecenia.zapytaniePoKluczu(klucz) as WynikZapytania|null:null)??((await (await zapytanie('/queries?idempotency_key='+id(klucz))).json()).queries?.[0]??null);
// Obraz (POST /v1/images): gpt-image przez środowisko; z referencjami edycja. Plik od razu jako b64, po powtórce klucza
// (b64: null) — pod file.url. Wynik zawsze znany: state succeeded | failed z error.retryable.
export type ZlecenieObrazu={model:string;prompt:string;images?:{url:string}[];size?:string;quality?:string;timeout_sec?:number;metadata?:Record<string,unknown>};
export type WynikObrazu={image_id:string;state:'running'|'succeeded'|'failed';b64?:string|null;file:{url:string;mime_type:string;bytes:number;sha256:string}|null;error:{code:string;message:string;status?:number;retryable:boolean}|null;usage:any};
export const obrazModelu=async(klucz:string,body:ZlecenieObrazu):Promise<WynikObrazu>=>(await zapytanie('/images',json(body,klucz),((body.timeout_sec??300)+60)*1000)).json();
export const obrazPoKluczu=async(klucz:string):Promise<WynikObrazu|null>=>((await (await zapytanie('/images?idempotency_key='+id(klucz))).json()).images?.[0]??null);
export const plikObrazu=async(imageId:string)=>Buffer.from(await (await zapytanie(`/images/${id(imageId)}/file`,{},120000)).arrayBuffer());
// Maszyny, wolne miejsca i modele środowiska (status kreatora sklepów).
export const mozliwosci=async()=>(await zapytanie('/capabilities',{},5000)).json();
// Plik wyniku jako strumień; nazwa może mieć podkatalogi (segmenty kodowane osobno). Limit rozmiaru egzekwuje wołający.
export const artefakt=(runId:string,nazwa:string)=>zlecenieZ(runId)?zlecenia.artefakt(runId,nazwa):zapytanie(`/runs/${id(runId)}/artifacts/${nazwa.split('/').map(id).join('/')}`,{},300000);
// Plik wejściowy sesji jednym żądaniem (do 16 MiB): file_id trafia do files[] sesji ze ścieżką w jej katalogu (np. wejscie/logo.png).
export async function plikWejsciowy(nazwa:string,bajty:Buffer):Promise<string>{
 if(!bajty.length||bajty.length>16*1024*1024)throw new SrodowiskoBlad(`Plik ${nazwa} jest pusty albo większy niż 16 MiB`,400);
 // Zlecenia przyjmują tylko pliki wgrane przez tę aplikację do usługi zleceń (POST /service/v1/files).
 const r=await (await zapytanie('/files?name='+id(nazwa),{method:'POST',headers:{'content-type':'application/octet-stream'},body:new Uint8Array(bajty)},120000,kontraktFloty()?adresFloty():undefined)).json();
 if(typeof r?.file_id!=='string')throw new SrodowiskoBlad(`Środowisko nie oddało file_id pliku ${nazwa}`,502);
 return r.file_id;
}
// Sesja po własnym Idempotency-Key, z pierwszym przebiegiem (kind=initial).
export async function sesjaPoKluczu(klucz:string):Promise<Przyjete|null>{
 if(kontraktFloty()){const w=await zlecenia.poKluczu(klucz);if(w)return w;}
 const found=(await (await zapytanie('/sessions?idempotency_key='+id(klucz))).json()).sessions?.[0];if(!found)return null;
 const initial=((await sesja(found.session_id)).runs||[]).find((r:any)=>r.kind==='initial');
 return initial?{session_id:found.session_id,run_id:initial.run_id,status:initial.state}:null;
}
// Przebieg po własnym kluczu zlecenia (pierwszej sesji albo wiadomości): sam odczyt, nic nie wykonuje ani nie ponawia.
// Po utracie odpowiedzi na POST: znaleziony przebieg potwierdza przyjęcie, pusta lista — że zlecenia nie było.
export async function przebiegPoKluczu(klucz:string):Promise<Przyjete|null>{
 if(kontraktFloty()){const w=await zlecenia.poKluczu(klucz);if(w)return w;}
 const run=(await (await zapytanie('/runs?idempotency_key='+id(klucz))).json()).runs?.[0];
 return run?{session_id:run.session_id,run_id:run.run_id,status:run.state}:null;
}
export async function nowaSesja(klucz:string,body:Record<string,unknown>):Promise<Przyjete>{
 if(kontraktFloty()){
  // Sesja /v1 pod tym kluczem: wracamy do niej (bez drugiej płatnej pracy). Inna treść pod kluczem
  // zlecenia to 409 idempotency_conflict — jawny błąd, nie podmiana na starą sesję.
  const dawna=await (async()=>{const run=(await (await zapytanie('/runs?idempotency_key='+id(klucz))).json()).runs?.[0];return run?{session_id:run.session_id,run_id:run.run_id,status:run.state}:null;})().catch(()=>null);
  if(dawna)return dawna;
  return zlecenia.nowaSesja(klucz,body);
 }
 try{return await (await zapytanie('/sessions',json(body,klucz))).json();}
 catch(e){
  // 409 = ten klucz ma już sesję z inną treścią (np. odświeżony kontekst). Klucz należy do jednego kroku, więc to jego zlecenie:
  // odczytujemy istniejącą sesję zamiast zlecać drugą płatną.
  if(!(e instanceof SrodowiskoBlad&&e.status===409))throw e;
  const found=await sesjaPoKluczu(klucz);if(!found)throw e;return found;
 }
}
export const wiadomosc=async(sesjaId:string,klucz:string,body:{prompt:string;metadata?:unknown}):Promise<Przyjete>=>zlecenieZ(sesjaId)?zlecenia.wiadomosc(sesjaId,klucz,body):(await zapytanie(`/sessions/${id(sesjaId)}/messages`,json(body,klucz))).json();
// Stan łańcucha zleconego przebiegu (korzeń + automatyczne kontynuacje): stan ostatniego przebiegu, odpowiedź, błąd z kodem. Czekająca kontynuacja to przebieg „queued”, więc krok trwa dalej.
export async function stanLancucha(sesjaId:string,korzen:string){
 if(zlecenieZ(korzen)){
  // Zlecenie: jedno wykonanie, próby prowadzi środowisko — bez składania łańcucha.
  const run:any=await zlecenia.przebieg(korzen);
  return {stan:run.state as string,odpowiedz:run.result??null,blad:run.error?{reason:run.error.code??null,error:run.error.message??null,error_code:run.error.code??null}:null,
   artifacts_state:run.artifacts_state,finished_at:run.finished_at??null,sesja:sesjaId,przebieg:korzen,przebiegi:[korzen],proba:run.attempt_no??0,
   wznowienie:run.retry_reason,not_before:run.not_before??null,usage:run.usage??null,pliki:run.artifacts.map((a:any)=>({nazwa:a.name as string,bajtow:a.bytes})),
   wynikId:run.state==='succeeded'?(run.work_result_id??null) as string|null:null};
 }
 let runs:any[]=(await sesja(sesjaId)).runs||[];
 const przebiegi=[korzen];let run:any;
 for(;;){
  for(let next;(next=runs.find(r=>r.parent_run_id===przebiegi.at(-1)));)przebiegi.push(next.run_id);
  run=await przebieg(przebiegi.at(-1)!);
  if(['queued','running'].includes(run.state))break;
  // The worker can finish between GET session and GET run, adding an automatic child in that gap.
  runs=(await sesja(sesjaId)).runs||[];
  if(!runs.some(r=>r.parent_run_id===przebiegi.at(-1)))break;
 }
 const wznowienie=run.kind==='auto_resume'&&run.state==='queued'?runs.find(r=>r.run_id===run.parent_run_id)?.error?.code??'auto_resume':null;
 return {stan:run.state as string,odpowiedz:run.result??null,blad:run.error?{reason:run.error.code??null,error:run.error.message??null,error_code:run.error.code??null}:null,
  artifacts_state:run.artifacts_state??null,finished_at:run.finished_at??null,sesja:sesjaId,przebieg:run.run_id as string,przebiegi,proba:run.attempt_no??0,
  wznowienie,not_before:run.not_before??null,usage:run.usage??null,pliki:(run.artifacts||[]).map((a:any)=>({nazwa:a.name as string,bajtow:a.bytes})),wynikId:null as string|null};
}
// Pliki wyniku łańcucha: nazwa → przebieg. Najnowszy przebieg wygrywa; wcześniejsze uzupełniają to, czego kontynuacja nie zapisała ponownie.
export async function plikiLancucha(stan:{przebieg:string;przebiegi:string[];pliki:{nazwa:string}[]}){
 const pliki=new Map<string,string>();
 for(const runId of [...stan.przebiegi].reverse()){
  const lista=runId===stan.przebieg?stan.pliki:((await przebieg(runId)).artifacts||[]).map((a:any)=>({nazwa:a.name}));
  for(const p of lista)if(!pliki.has(p.nazwa))pliki.set(p.nazwa,runId);
 }
 return pliki;
}
