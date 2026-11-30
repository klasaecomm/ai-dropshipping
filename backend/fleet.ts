import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { baza } from './db';
import { srodowiskoPodpiete, zapytanieModelu, zapytaniePoKluczu, SrodowiskoBlad, type WynikZapytania } from './srodowisko';
import { AGENT_MODEL, AGENT_EFFORT } from './agent-model';
import { BladFloty, NIEPRZYJETE } from './flota-blad';
export { BladFloty } from './flota-blad';
export const searchContext = new AsyncLocalStorage<{sessionId:string;runToken?:string}>();
export type OdpowiedzPytania = {dane:unknown;odpowiedz:string|null;przebieg:string;sesja:string;kosztUsd:number|null;[key:string]:any};
export const BRAK_SRODOWISKA='Brak konfiguracji środowiska wykonawczego (SRODOWISKO_URL, SRODOWISKO_API_KEY). Nic nie zlecono.';
/**
 * Pytanie do modelu jako szybkie zapytanie środowiska wykonawczego (POST /v1/queries). Dawna bramka środowiska jest
 * odpięta — bez podpiętego środowiska pytanie
 * kończy się jawnym błędem, bez zapasowej drogi.
 * - Odrzucenie przed przyjęciem (restart, 429/5xx, odmowa połączenia): nic nie zlecono, więc ponawiamy
 *   do 5 minut; potem błąd 409 z komunikatem NIEPRZYJETE — znany wynik, bez kosztu.
 *   Tak samo natychmiastowe „overloaded” od dostawcy modelu (retryable w wyniku zapytania).
 */
export async function pytanie(task: {prompt:string;instructions?:string;schema?:Record<string,any>;model?:string;effort?:string;czekajSek?:number;retryModelTimeout?:boolean;czekajNaSlot?:boolean;label?:string;images?:{url:string}[]}): Promise<OdpowiedzPytania> {
  // 401 = brak klucza: znany wynik bez kosztu, nie „chwilowe nieprzyjęcie” (to ponawialibyśmy w kółko).
  if (!srodowiskoPodpiete()) throw new BladFloty(BRAK_SRODOWISKA,401);
  const ctx = searchContext.getStore();
  const audit = ctx ? (await baza().query("INSERT INTO app_search_model_calls(session_id,prompt) SELECT id,$2 FROM ai_product_search_sessions WHERE id=$1 AND status='running' AND deadline_at>now() AND ($3::text IS NULL OR settings->>'run_token'=$3) RETURNING id",[ctx.sessionId,task.prompt,ctx.runToken??null])).rows[0] : null;
  if(ctx&&!audit)throw new Error('Wyszukiwanie zatrzymano przed wywołaniem floty.');
  try {
    const body=await pytanieSrodowisko(task);
    if (audit) await baza().query('UPDATE app_search_model_calls SET status=\'complete\',result=$2,cost_usd=$3,finished_at=now() WHERE id=$1',[audit.id,body,body.kosztUsd??null]);
    return body;
  } catch(error) {
    if(audit) await baza().query('UPDATE app_search_model_calls SET status=$2,error=$3,finished_at=now() WHERE id=$1',[audit.id,error instanceof BladFloty && [400,401,403,409,422,424,429].includes(error.kod)?'failed':'uncertain',error instanceof Error?error.message:String(error)]);
    throw error;
  }
}
const odczekaj=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
/** Pytanie w kształcie odpowiedzi HTTP ({ok,status,blad,data}) — dla ocen obrazów z własnym obsługiwaniem błędów. */
export async function pytanieHttp(task:Parameters<typeof pytanie>[0]):Promise<{ok:boolean;status:number;blad:string;data:any}>{
  try{return {ok:true,status:200,blad:'',data:await pytanie(task)};}
  catch(error){if(error instanceof BladFloty)return {ok:false,status:error.kod,blad:error.message,data:{blad:error.message,...error.szczegoly}};throw error;}
}
/**
 * Pytanie jako szybkie zapytanie środowiska wykonawczego (POST /v1/queries; całe AI
 * aplikacji przez środowisko, krótkie pytania wprost do modelu). Wynik zawsze znany — po odpowiedzi ani po
 * przekroczeniu czasu nic nie biegnie dalej, więc nie ma „nieznanego wyniku”.
 * - Brak połączenia, 429 i 5xx środowiska: ten sam Idempotency-Key, więc ponowienie nie zleca drugi raz.
 * - 409 query_in_progress (odpowiedź zginęła, zapytanie trwa): wyłącznie odczyt po kluczu.
 * - Przeciążenie modelu, limit, przekroczony czas (retryable): od nowa pod nowym kluczem, najwyżej 5 minut,
 *   potem 409 NIEPRZYJETE — nic nie wisi i nic nie naliczono.
 */
async function pytanieSrodowisko(task:{prompt:string;instructions?:string;schema?:Record<string,any>;model?:string;effort?:string;images?:{url:string}[];czekajSek?:number;retryModelTimeout?:boolean;label?:string}):Promise<OdpowiedzPytania>{
  // A step may name its own model (Opus author of own creatives); everything else uses AGENT_MODEL.
  const body={model:task.model??AGENT_MODEL,effort:task.effort??AGENT_EFFORT,prompt:task.prompt,...(task.instructions?{instructions:task.instructions}:{}),...(task.schema?{schema:task.schema}:{}),...(task.images?.length?{images:task.images}:{}),
    timeout_sec:Math.min(Math.max(Math.round(task.czekajSek??120),10),900),metadata:{label:String(task.label??'').slice(0,120)}};
  const wspolny=`pytanie-${randomUUID()}`;const przyjecieDo=Date.now()+PRZYJECIE_MS;
  for(let proba=1;;proba++){
    const klucz=`${wspolny}-${proba}`;let wynik:WynikZapytania|null=null;
    while(!wynik){
      try{wynik=await zapytanieModelu(klucz,body);}
      catch(error){
        if(error instanceof SrodowiskoBlad&&error.code==='query_in_progress'){
          await odczekaj(5_000);try{const zapisane=await zapytaniePoKluczu(klucz);if(zapisane&&zapisane.state!=='running')wynik=zapisane;}catch{}
          continue;
        }
        if(error instanceof SrodowiskoBlad&&error.chwilowy){
          if(Date.now()+15_000<przyjecieDo){await odczekaj(15_000);continue;}
          throw new BladFloty(`${NIEPRZYJETE} (${error.message}). Nic nie zlecono ani nie naliczono.`,409,{});
        }
        throw new BladFloty(error instanceof Error?error.message:String(error),error instanceof SrodowiskoBlad?error.status:502,{});
      }
    }
    if(wynik.state==='succeeded')return {dane:wynik.data??null,odpowiedz:wynik.text,przebieg:wynik.query_id,sesja:wynik.query_id,kosztUsd:null,model:body.model,effort:body.effort,prob:proba,usage:wynik.usage??null,wynikId:wynik.work_result_id??null};
    const blad=wynik.error;const szczegoly={przebieg:wynik.query_id,odpowiedz:wynik.text};
    if(blad?.code==='invalid_output')throw new BladFloty('Model nie oddał obiektu JSON.',422,szczegoly);
    if(blad?.code==='timeout'&&task.retryModelTimeout===false)throw new BladFloty(`Autor nie odpowiedział w limicie ${body.timeout_sec} s. Nie ponowiono tego zapytania w tym przebiegu.`,424,szczegoly);
    if(blad?.retryable&&Date.now()+15_000<przyjecieDo){await odczekaj(15_000);continue;}
    if(blad?.retryable)throw new BladFloty(`${NIEPRZYJETE} (${blad.message}). Nic nie zlecono ani nie naliczono.`,409,szczegoly);
    throw new BladFloty(`Model odrzucił pytanie: ${blad?.message??'brak szczegółów'}`,424,szczegoly);
  }
}
/** Jak długo czekamy, aż środowisko znów przyjmie zapytanie (restart usługi trwa zwykle minutę). */
const PRZYJECIE_MS=5*60_000;
