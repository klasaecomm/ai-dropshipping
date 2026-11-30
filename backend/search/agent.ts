// „Szukaj z AI” jako jedna sesja agenta (jeden etap = jedna sesja). Codex w środowisku
// wykonawczym sam dobiera wyszukiwania przez serwer MCP „aplikacja” (/api/search/<id>/mcp, klucz mcpCapability('search',id)).
// Każde wywołanie GetHookd idzie przez tę samą rezerwację, księgę ai_product_search_calls i limity co dawna pętla (runner.ts).
// finish zapisuje wybór, aplikacja sprawdza go tą samą walidacją i odsyła braki kolejną wiadomością w tej samej sesji.
// Tura = wiersz agent_session w księdze: klucz i treść zlecenia zapisane PRZED POST, uchwyt zaraz po przyjęciu; wznowienie
// odczytuje ten sam przebieg (najpierw GET po kluczu), nigdy nie zleca go drugi raz w ciemno.
// Sesje bez settings.agent_flow (rozpoczęte przed zmianą albo bez środowiska) kończą dawną pętlą.
import {randomUUID} from 'node:crypto';
import {ZodError,z} from 'zod';
import {baza} from '../db';
import {handleMcp,mcpCapability,appOrigin,type McpHost,type StageTool} from '../stage-mcp';
import {copyExecutionBody} from '../copy-execution';
import {nowaSesja,wiadomosc,stanLancucha,przebieg,przebiegPoKluczu,anuluj,sesja as sesjaSrodowiska,SrodowiskoBlad,type Przyjete} from '../srodowisko';
import {parseJsonReply} from '../fleet-chain';
import {SETTINGS,AGENT_FLOW,CandidateSchema,DecisionSchema,DECISION_JSON_SCHEMA,eligible,searchArguments,type Ad} from './policy';
import {assertRunning,heartbeatSession,session,knownProducts,progress,finish} from './store';
import {mcp,runSession,searchAdsStep,validateCandidates,foundAds,type Rejection} from './runner';
import {runInstagramTrack,searchSources,instagramCount,stopInstagramAgents} from './instagram';

const TURNS=3; // tury rozmowy na jedno uruchomienie: pierwsza i najwyżej dwa uzupełnienia
const FINISH_RESERVE_SEC=150; // jak mustFinish dawnej pętli: ostatnie 2,5 min tylko na finish i weryfikację
const pollMs=()=>Number(process.env.SEARCH_AGENT_POLL_MS)||5000;
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
let stopping=false;
/** Zamykanie aplikacji: runner przestaje czekać, nie anuluje agenta i nie kończy sesji (wznowienie odbierze tę samą turę). */
export function stopSearchAgents(stop=true){stopping=stop;stopInstagramAgents(stop);}
/** Runner odpięty (zamykanie aplikacji albo sesję przejęło wznowienie): bez zapisu końca sesji. */
class Detached extends Error{}

export const searchCapability=(id:string)=>mcpCapability('search',id);
export function searchMcpServer(id:string){return {name:'aplikacja',url:`${appOrigin()}/api/search/${id}/mcp`,headers:{Authorization:`Bearer ${searchCapability(id)}`}};}
// Bez presetu „zespol” i wyszukiwarki: GetHookd wyłącznie przez aplikację, więc budżet sesji jest twardy.
function sessionBody(id:string,prompt:string,timeoutSec:number){
 const body=copyExecutionBody(prompt,timeoutSec,{servers:[searchMcpServer(id)]});
 return {...body,mcp:{servers:body.mcp.servers},web_search:false};
}

/** Wejście z index.ts: sesja agenta albo dawna pętla dla sesji rozpoczętych przed zmianą. */
export async function runSearchSession(id:string){
 const s=await session(id);
 if(s.settings?.agent_flow!==AGENT_FLOW)return runSession(id);
 const sources=searchSources(s);
 if(sources.length===1&&sources[0]==='gethookd')return runAgentSession(id);
 return runSources(id,sources);
}
/**
 * Kilka źródeł w jednej sesji: GetHookd i Instagram pracują równolegle, każdy z własnym czasem i celem,
 * zapisują wyniki do tej samej listy. Koniec sesji zapisuje się raz, gdy skończą oba tory.
 */
async function runSources(id:string,sources:('gethookd'|'instagram')[]){
 const s=await session(id);const runToken:string=s.settings?.run_token;
 const runs=await Promise.all(sources.map(source=>source==='gethookd'?runAgentSession(id,true):runInstagramTrack(id)));
 if(runs.some(r=>r===null))return; // odpięte (zamykanie aplikacji albo wznowienie przejęło sesję)
 const done=runs as {message:string;failed:boolean}[];
 const current=await session(id);
 const gethookd=sources.includes('gethookd')?await savedCount(id):0,instagram=sources.includes('instagram')?await instagramCount(id):0;
 const complete=(!sources.includes('gethookd')||gethookd>=current.target)&&(!sources.includes('instagram')||instagram>=Number(current.settings?.instagram?.target??5));
 await finish(id,done.map(r=>r.message).join(' '),done.every(r=>r.failed),runToken,complete);
}

const secondsLeft=(s:any)=>Math.floor((new Date(s.settings?.gethookd_deadline_at??s.deadline_at).getTime()-Date.now())/1000);
// Wyniki GetHookd (ad_id>0); produkty z Instagrama tej samej sesji mają własny cel.
const savedCount=async(id:string):Promise<number>=>(await baza().query('SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1 AND ad_id>0',[id])).rows[0].n;
const callCount=async(id:string):Promise<number>=>(await baza().query('SELECT count(*)::int AS n FROM ai_product_search_calls WHERE session_id=$1',[id])).rows[0].n;
const turns=async(id:string)=>(await baza().query("SELECT * FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_session' ORDER BY (arguments->>'n')::int",[id])).rows;
const budget=(s:any)=>({credits_total:s.budget_units/100,credits_reserved:s.reserved_units/100,credits_used:s.used_units/100,credits_left:Math.max(0,s.budget_units-s.reserved_units)/100,reserve_per_result_row:0.02});
async function limits(s:any){
 const left=Math.max(0,secondsLeft(s));
 return {steps_used:s.step,steps_left:Math.max(0,SETTINGS.maxTurns-s.step),calls_left:Math.max(0,SETTINGS.maxCalls-15-await callCount(s.id)),seconds_left:left,search_closes_in_seconds:Math.max(0,left-FINISH_RESERVE_SEC)};
}
const cut=(value:unknown,n:number)=>value==null?value:(typeof value==='string'?value:JSON.stringify(value)).slice(0,n);
function agentAd(ad:Ad){
 return {id:ad.id,title:cut(ad.title,300),body:cut(ad.body,800),landing_page:ad.landing_page,days_active:ad.days_active,countries:ad.countries,language:ad.language,
  start_date:ad.start_date,performance_score:ad.performance_score,performance_score_title:ad.performance_score_title,used_count:ad.used_count,brand:ad.brand,transcripts:cut(ad.transcripts,800)};
}
// Skrót do get_context (pełny tekst daje get_ad i wynik search_ads).
const adBrief=(ad:Ad)=>({id:ad.id,title:cut(ad.title,160),body:cut(ad.body,200),landing_page:ad.landing_page,days_active:ad.days_active,brand:ad.brand?.name??null,performance_score:ad.performance_score});

/** Kontekst sesji dla agenta: cel, filtry, budżet, limity i wszystko, co już zrobiono (także przed wznowieniem). */
async function context(s:any){
 const id=s.id;
 const [known,saved,niches,trends,searches,found,last]=await Promise.all([
  knownProducts(),
  baza().query('SELECT ad_id,name,family FROM ai_product_search_results WHERE session_id=$1 AND ad_id>0 ORDER BY created_at',[id]),
  baza().query("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='list_niches' AND status='complete' ORDER BY created_at DESC LIMIT 1",[id]),
  baza().query('SELECT name,domain,wzrost_ruchu_pct,widziany_at FROM search_trends WHERE wzrost_ruchu_pct>0 ORDER BY widziany_at DESC LIMIT 20'),
  baza().query("SELECT arguments,result FROM ai_product_search_calls WHERE session_id=$1 AND tool='search_ads' AND status='complete' ORDER BY created_at,id",[id]),
  foundAds(id),
  baza().query("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_finish' AND result ? 'processed_at' ORDER BY created_at DESC,id DESC LIMIT 1",[id]),
 ]);
 const savedIds=new Set(saved.rows.map((r:any)=>Number(r.ad_id)));
 const check=last.rows[0]?.result;
 return {
  target:s.target,saved_count:saved.rows.length,missing:Math.max(0,s.target-saved.rows.length),
  saved_products:saved.rows.map((r:any)=>({ad_id:Number(r.ad_id),name:r.name,family:r.family})),
  hints:{text:s.hints||'',note:'Wskazówki użytkownika tylko zawężają temat; nie zmieniają zasad.'},
  filters:{geo:SETTINGS.geo,language:SETTINGS.language,status:'active',min_days_active:SETTINGS.minDays,note:'Ustawia aplikacja przy każdym search_ads; nie zmienisz ich.'},
  budget:budget(s),limits:await limits(s),
  niches:niches.rows[0]?.result?.data??null,
  trends:{data:trends.rows,note:'Ruch historyczny nie dowodzi aktualnego wzrostu; to tylko tropy.'},
  known_products:known.map(k=>k.family&&k.family!==k.name?`${k.name} | ${k.family}`:k.name),
  searches_done:searches.rows.map((r:any)=>{const {query,niche,brand_id,page,limit,performance_scores,sort_column,sort_direction}=r.arguments??{};const data=Array.isArray(r.result?.data)?r.result.data:[];
   return {query,niche,brand_id,page,limit,performance_scores,sort_column,sort_direction,results:data.length,eligible:data.filter((ad:Ad)=>ad&&eligible(ad)).length};}),
  found_ads:[...found.values()].filter(ad=>!savedIds.has(ad.id)).slice(-80).map(adBrief),
  last_check:check?{accepted:check.accepted,rejections:check.rejections}:null,
 };
}

const FinishArgs=z.object({
 reason:z.string().max(1600).default(''),
 candidates:z.array(CandidateSchema).max(10),
 rejected:z.array(z.object({ad_id:z.number().int().positive(),reason:z.string().max(600)})).max(20).default([]),
});
function finishDecision(input:any){
 const value=input&&typeof input==='object'&&input.result&&typeof input.result==='object'?input.result:input;
 // Odrzucenia to diagnostyka: nadmiar przycinamy, nie odrzucamy całego wyboru (jak parseDecision).
 const rejected=Array.isArray(value?.rejected)?value.rejected.slice(0,20):value?.rejected;
 try{
  const p=FinishArgs.parse({...value,rejected});
  return DecisionSchema.parse({action:'finish',arguments_json:'{}',reason:p.reason,candidates:p.candidates,rejected:p.rejected});
 }catch(error){
  if(error instanceof ZodError)throw new Error(`Niepoprawny wynik finish: ${error.issues.slice(0,8).map(i=>`${i.path.join('.')||'(całość)'}: ${i.message}`).join('; ')}. Popraw i wywołaj finish ponownie.`);
  throw error;
 }
}
async function recordFinish(id:string,decision:ReturnType<typeof finishDecision>,turn?:number){
 const n=turn??(await turns(id)).at(-1)?.arguments?.n;
 if(!n)throw new Error('Ta sesja nie ma zleconej tury agenta.');
 await baza().query(`INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,used_units,status,result,finished_at)
  VALUES($1,'agent_finish',$2,$3::jsonb,0,'complete',$4::jsonb,now())`,[id,`agent-${randomUUID()}`,{turn:n},{decision,model:SETTINGS.model,received_at:new Date().toISOString()}]);
}
/** Krok agenta (search_ads, get_ad) liczy się do limitu kroków sesji jak decyzja dawnej pętli. */
async function takeStep(s:any,runToken:string,message:string){
 const {rows}=await baza().query("UPDATE ai_product_search_sessions SET step=step+1,message=$3,updated_at=now() WHERE id=$1 AND status='running' AND settings->>'run_token'=$2 AND step<$4 RETURNING *",[s.id,runToken,message.slice(0,300),SETTINGS.maxTurns]);
 if(!rows[0])throw new Error(`Wykorzystano limit ${SETTINGS.maxTurns} kroków albo sesja została zatrzymana. Wywołaj finish z najlepszymi kandydatami.`);
 return rows[0];
}

const SEARCH_INPUT={type:'object',additionalProperties:false,properties:{
 query:{type:'string',maxLength:140,description:'Konkretny gadżet lub problem po angielsku, np. "drain hair catcher"; nie sam ogólny temat.'},
 niche:{type:'string',description:'CSV ID nisz z get_context, np. "12,40".'},
 brand_id:{type:'integer'},page:{type:'integer',minimum:1,maximum:2},limit:{type:'integer',minimum:1,maximum:15},
 performance_scores:{type:'string',description:'CSV: testing, scaling, growing, optimized, winning.'},
 sort_column:{type:'string',enum:['performance_score','days_active','start_date']},sort_direction:{type:'string',enum:['asc','desc']},
}};
const TOOLS:StageTool[]=[
 {name:'get_context',description:'Cel, wskazówki, filtry, znane produkty, nisze GetHookd z ID, trendy, wykonane wyszukiwania, znalezione reklamy, ostatnia ocena aplikacji, budżet, kroki i czas tej sesji.',inputSchema:{type:'object',properties:{}}},
 {name:'search_ads',description:'Płatne wyszukiwanie reklam GetHookd (rezerwacja 0,02 kredytu za wiersz limitu). Rynek USA/UK, angielski, aktywność i minimum 30 dni ustawia aplikacja. Zwraca reklamy spełniające próg oraz pozostały budżet, kroki i czas.',inputSchema:SEARCH_INPUT},
 {name:'get_ad',description:'Darmowy odczyt reklamy już znalezionej w tej sesji.',inputSchema:{type:'object',properties:{ad_id:{type:'integer'}},required:['ad_id']}},
 {name:'finish',description:'Twój wybór kandydatów; aplikacja sprawdzi każdego i może odesłać braki w tej sesji. Po finish zakończ odpowiedź jednym zdaniem.',
  inputSchema:{type:'object',properties:{reason:{type:'string'},candidates:DECISION_JSON_SCHEMA.properties.candidates,rejected:DECISION_JSON_SCHEMA.properties.rejected},required:['reason','candidates']}},
];
const host:McpHost<any>={
 load:async id=>(await baza().query('SELECT * FROM ai_product_search_sessions WHERE id=$1',[id])).rows[0]??null,
 tools:()=>TOOLS,
 async call(s,name,args){
  if(s.settings?.agent_flow!==AGENT_FLOW)throw new Error('Ta sesja wyszukiwania nie jest prowadzona przez agenta.');
  if(name==='get_context')return context(s);
  if(name==='finish'){
   // Zapis wyboru jest darmowy i trwały także przy wstrzymanej sesji; ocenia go dopiero aktywny runner.
   await recordFinish(s.id,finishDecision(args));
   return {accepted:true,message:s.status==='running'
    ?'Wynik zapisany. Aplikacja sprawdzi kandydatów i ewentualnie odeśle braki w tej sesji. Zakończ odpowiedź jednym zdaniem.'
    :'Wynik zapisany, ale sesja jest wstrzymana; aplikacja sprawdzi go po wznowieniu. Zakończ odpowiedź jednym zdaniem.'};
  }
  if(name!=='search_ads'&&name!=='get_ad')throw new Error(`Narzędzie ${name} nie jest dostępne.`);
  const runToken:string=s.settings?.run_token;
  let current=await assertRunning(s.id,runToken);
  if(name==='get_ad'){
   const adId=Number(args?.ad_id);
   if(!Number.isSafeInteger(adId)||!(await foundAds(s.id)).has(adId))throw new Error('Tej reklamy nie ma wśród spełniających próg wyników wyszukiwań tej sesji.');
   await takeStep(current,runToken,`Agent sprawdza reklamę ${adId}.`);
   const p=await mcp(s.id,'get_ad',{ad_id:adId},0,'',runToken);
   return {eligible:eligible(p.data),ad:agentAd(p.data)};
  }
  if(secondsLeft(current)<FINISH_RESERVE_SEC)throw new Error('Czas na szukanie minął; ostatnie minuty są na weryfikację. Wywołaj finish teraz z najlepszymi kandydatami.');
  if(await callCount(s.id)>=SETTINGS.maxCalls-15)throw new Error('Osiągnięto limit wywołań na szukanie. Wywołaj finish z najlepszymi kandydatami.');
  searchArguments(args??{}); // zły kształt argumentów nie zużywa kroku
  current=await takeStep(current,runToken,`Agent szuka: ${String(args?.query??args?.niche??'').slice(0,80)}`);
  const r=await searchAdsStep(current,args??{},runToken);
  const after=await session(s.id);
  return {message:r.observation.message,ads:r.valid.map(agentAd),budget:budget(after),limits:await limits(after)};
 },
};
/** Serwer MCP „aplikacja” sesji wyszukiwania (server.ts, przed logowaniem; klucz przypięty do jednej sesji). */
export const searchMcp=(req:Request,id:string)=>handleMcp(req,id,searchCapability(id),host);

async function openTurn(id:string,runToken:string,n:number,previous:string|null,prompt:string,timeoutSec:number){
 const args={n,run_token:runToken,submission_key:`dsai-search-${id}-turn-${n}`,kind:previous?'message':'session',env_session:previous,prompt,timeout_sec:Math.min(7200,Math.max(60,timeoutSec))};
 return (await baza().query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,used_units) VALUES($1,'agent_session',$2,$3::jsonb,'running',0) RETURNING *",[id,`turn-${n}`,args])).rows[0];
}
const patch=(rowId:string,data:Record<string,unknown>,status?:string)=>baza().query(
 `UPDATE ai_product_search_calls SET result=COALESCE(result,'{}'::jsonb)||$2::jsonb${status?",status=$3,finished_at=now()":''} WHERE id=$1${status?" AND status='running'":''}`,status?[rowId,data,status]:[rowId,data]);

/** Zlecenie tury: zapisany klucz i treść; po utraconej odpowiedzi najpierw odczyt po kluczu, POST tylko gdy zlecenia nie ma. */
async function submit(id:string,row:any):Promise<{session_id:string;run_id:string}|null>{
 if(row.result?.run_id)return row.result;
 const a=row.arguments;
 const post=()=>a.kind==='message'?wiadomosc(a.env_session,a.submission_key,{prompt:a.prompt}):nowaSesja(a.submission_key,sessionBody(id,a.prompt,a.timeout_sec));
 for(let attempt=0;;attempt++){
  if(stopping)throw new Detached();
  let accepted:Przyjete|null=null;
  try{
   if(row.result?.attempted_at){
    try{accepted=await przebiegPoKluczu(a.submission_key);}
    // Odczyt po kluczu odrzucony (nie chwilowo): ten sam klucz i treść i tak oddają istniejące zlecenie.
    catch(error){if(!(error instanceof SrodowiskoBlad)||error.chwilowy)throw error;}
   }
   if(!accepted){
    const attempted={attempted_at:new Date().toISOString()};
    await patch(row.id,attempted);row.result={...row.result,...attempted};
    accepted=await post();
   }
  }catch(error){
   // Brak połączenia, 429, 5xx: wynik nierozstrzygnięty — ten sam klucz, najpierw odczyt.
   if(error instanceof SrodowiskoBlad&&error.chwilowy&&attempt<5){await sleep(Math.min(20000,pollMs()*4));continue;}
   if(error instanceof SrodowiskoBlad&&!error.chwilowy){
    // Odmowa przed przyjęciem: znany wynik bez kosztu. Wygasła sesja środowiska — kolejna tura zacznie nową.
    const gone=a.kind==='message'&&error.status===404;
    await patch(row.id,{error:error.message,...(gone?{session_gone:true}:{})},'failed');
    if(gone){await baza().query("UPDATE ai_product_search_calls SET result=result||'{\"session_gone\":true}' WHERE session_id=$1 AND tool='agent_session' AND result->>'session_id'=$2",[id,a.env_session]);return null;}
    throw new Error(`Środowisko wykonawcze nie przyjęło tury agenta: ${error.message}`);
   }
   throw error;
  }
  const handle={session_id:accepted.session_id,run_id:accepted.run_id,submitted_at:new Date().toISOString()};
  await patch(row.id,handle);row.result={...row.result,...handle};
  return handle;
 }
}
/** Zatrzymana sesja albo koniec czasu w trakcie tury: przerywamy agenta, żeby nie pracował bez nadzoru. */
async function stopTurn(row:any,handle:{session_id:string},reason:string){
 try{const current=(await sesjaSrodowiska(handle.session_id)).current_run;if(current?.run_id&&['queued','running'].includes(current.state))await anuluj(current.run_id);}catch{}
 await patch(row.id,{stopped:reason,stopped_at:new Date().toISOString()},'failed');
}
async function awaitTurn(id:string,runToken:string,row:any,handle:{session_id:string;run_id:string}){
 let misses=0;
 for(;;){
  if(stopping)throw new Detached();
  const s=await session(id);
  if(s.settings?.run_token!==runToken)throw new Detached();
  const late=secondsLeft(s)<=0;
  if(s.status!=='running'||late){
   await stopTurn(row,handle,late?'Upłynął limit czasu sesji.':'Sesję zatrzymano w trakcie tury agenta.');
   throw new Error(late?'Osiągnięto limit 15 minut; zapisano dotychczasowe wyniki.':'Sesja została zatrzymana w trakcie pracy agenta.');
  }
  await processFinishes(id,runToken);
  let state:Awaited<ReturnType<typeof stanLancucha>>;
  try{state=await stanLancucha(handle.session_id,handle.run_id);misses=0;}
  catch(error){
   if(error instanceof SrodowiskoBlad&&!error.chwilowy&&++misses>=5)throw new Error(`Środowisko wykonawcze nie odnajduje tury agenta: ${error.message}`);
   await sleep(pollMs());continue;
  }
  if(['queued','running'].includes(state.stan)){await sleep(pollMs());continue;}
  const runs=await Promise.all(state.przebiegi.map(runId=>przebieg(runId).catch(()=>null)));
  const costs=runs.map(r=>r?.usage?.cost_usd);
  const cost=costs.every(v=>typeof v==='number'&&Number.isFinite(v))?costs.reduce((sum,v)=>sum+v,0):null;
  const out={state:state.stan,reply:String(state.odpowiedz??'').slice(0,8000),last_run_id:state.przebieg,error:state.blad,cost_usd:cost,finished_at:new Date().toISOString()};
  await patch(row.id,out,out.state==='succeeded'?'complete':'failed');
  await baza().query("INSERT INTO app_search_model_calls(session_id,prompt,status,result,cost_usd,finished_at) VALUES($1,$2,$3,$4::jsonb,$5,now())",
   [id,row.arguments.prompt,out.state==='succeeded'?'complete':'failed',{runtime:'srodowisko',session_id:handle.session_id,run_id:state.przebieg,state:state.stan,odpowiedz:out.reply},cost]);
  await processFinishes(id,runToken);
  if(out.state!=='succeeded')throw new Error(`Tura agenta zakończyła się w środowisku stanem „${out.state}”${state.blad?.error?`: ${String(state.blad.error).slice(0,300)}`:''}. Zapisane wyniki zostają; wznowienie kontynuuje tę samą sesję.`);
  return out;
 }
}
/** Ocena każdego zapisanego finish tą samą walidacją co dawna pętla (na bieżąco, także w trakcie tury). */
async function processFinishes(id:string,runToken:string){
 const {rows}=await baza().query("SELECT * FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_finish' AND arguments ? 'turn' AND NOT (result ? 'processed_at') ORDER BY created_at,id",[id]);
 for(const row of rows){
  await assertRunning(id,runToken);
  const candidates=row.result.decision.candidates as ReturnType<typeof finishDecision>['candidates'];
  const already=new Set((await baza().query('SELECT ad_id FROM ai_product_search_results WHERE session_id=$1',[id])).rows.map((r:any)=>Number(r.ad_id)));
  const fresh=candidates.filter(c=>!already.has(c.ad_id));
  const checked=await validateCandidates(id,fresh,await foundAds(id),runToken);
  // Ocenę zapisujemy tylko w aktywnej sesji; inaczej przeliczy ją wznowienie (zapis kandydatów jest idempotentny).
  await assertRunning(id,runToken);
  await patch(row.id,{processed_at:new Date().toISOString(),accepted:checked.accepted,rejections:checked.rejections,already_saved:candidates.length-fresh.length,saved_total:await savedCount(id)});
  await progress(id,`Aplikacja sprawdziła wybór agenta: zapisano ${checked.accepted}, odrzucono ${checked.rejections.length}.`,undefined,runToken);
 }
}
/** Po turze: koniec albo braki do odesłania w tej samej sesji. */
async function nextStep(id:string,runToken:string,row:any,reply:string):Promise<{gap:string}|{stop:string}>{
 const lastFinish=async()=>(await baza().query("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_finish' AND (arguments->>'turn')::int=$2 ORDER BY created_at DESC,id DESC LIMIT 1",[id,row.arguments.n])).rows[0]?.result;
 let fin=await lastFinish();
 if(!fin){
  // Wybór wypisany w odpowiedzi zamiast narzędzia finish: ta sama ścieżka oceny.
  let decision:ReturnType<typeof finishDecision>|null=null;
  try{decision=finishDecision(parseJsonReply(reply));}catch{}
  if(decision){await recordFinish(id,decision,row.arguments.n);await processFinishes(id,runToken);fin=await lastFinish();}
 }
 const s=await assertRunning(id,runToken);
 const saved=await savedCount(id);
 if(saved>=s.target)return {stop:''};
 const left=secondsLeft(s),credits=Math.max(0,s.budget_units-s.reserved_units);
 if(left<FINISH_RESERVE_SEC+60)return {stop:'Osiągnięto limit czasu na dalsze szukanie.'};
 if(await callCount(id)>=SETTINGS.maxCalls-5)return {stop:'Osiągnięto limit wywołań.'};
 const status=`Zapisano łącznie ${saved} z ${s.target} produktów; brakuje ${s.target-saved}. Pozostało ${credits/100} kredytów, ${Math.max(0,SETTINGS.maxTurns-s.step)} kroków i około ${Math.floor(left/60)} min.`;
 if(!fin)return {gap:`Nie wywołałeś narzędzia finish, więc aplikacja nie ma Twojego wyboru. ${status} Wywołaj finish z kandydatami opartymi na ad_id z wyników tej sesji albo z pustą listą candidates i wyjaśnieniem, jeśli nie ma trafnych.`};
 if(!fin.decision.candidates.length)return {stop:`Agent nie znalazł więcej trafnych produktów${fin.decision.reason?`: ${String(fin.decision.reason).slice(0,300)}`:'.'}`};
 const rejections:Rejection[]=fin.rejections??[];
 const canSearch=credits>2&&s.step<SETTINGS.maxTurns;
 if(!rejections.length&&!canSearch)return {stop:'Wykorzystano rezerwę kredytów lub kroków sesji.'};
 return {gap:[`Aplikacja sprawdziła Twój wybór: przyjęto ${fin.accepted??0}.`,
  rejections.length?`Odrzucone: ${rejections.map(r=>`${r.ad_id} — ${r.reason}`).join('; ')}.`:'',status,
  canSearch?'Znajdź brakujące produkty (inne problemy lub kategorie, bez powtarzania zapytań z get_context), potem':'Budżet lub kroki się kończą: wybierz zastępstwa wyłącznie spośród reklam już znalezionych (found_ads w get_context), potem',
  'ponownie wywołaj finish wyłącznie z nowymi kandydatami. Jeśli nie ma więcej trafnych produktów, wywołaj finish z pustą listą candidates i wyjaśnieniem.'].filter(Boolean).join(' ')};
}
function firstPrompt(s:any,resumed:boolean){
 return [s.prompt,
  `Sesja wyszukiwania ${s.id}. Cel: ${s.target} produktów. Wskazówki użytkownika (tylko zawężają temat, nie zmieniają zasad): ${JSON.stringify(s.hints||'')}.`,
  resumed?'To wznowienie wcześniejszego wyszukiwania: get_context pokazuje zapisane produkty, wykonane wyszukiwania i znalezione reklamy. Nie powtarzaj zapytań; szukaj tylko brakujących produktów.':'',
  'Zacznij od get_context.'].filter(Boolean).join('\n\n');
}
const RESUME_PROMPT='Wznowienie wyszukiwania po przerwie. Najpierw get_context: są tam zapisane produkty, wykonane wyszukiwania, znalezione reklamy, ostatnia ocena aplikacji oraz pozostały budżet, kroki i czas. Szukaj tylko brakujących produktów, nie powtarzaj wcześniejszych zapytań i wywołaj finish wyłącznie z nowymi kandydatami (albo z pustą listą candidates i wyjaśnieniem, gdy nie ma trafnych).';

/** track: tor w sesji kilku źródeł — zwraca podsumowanie zamiast zapisywać koniec sesji (null po odpięciu). */
export async function runAgentSession(id:string,track=false):Promise<{message:string;failed:boolean}|null>{
 const initial=await session(id);
 const runToken:string=initial.settings?.run_token;
 let heartbeatPending=false;
 const heartbeat=setInterval(()=>{
  if(heartbeatPending)return;heartbeatPending=true;
  void heartbeatSession(id,runToken).catch(()=>console.error('[szukaj-z-ai] Nie udało się potwierdzić aktywności sesji',id)).finally(()=>{heartbeatPending=false;});
 },15_000);
 heartbeat.unref?.();
 let stopReason='';
 try{
  let s=await assertRunning(id,runToken);
  await knownProducts();
  const resumed=(await turns(id)).length>0;
  const profile=await mcp(id,'get_user_profile',{},0,resumed?`before-${runToken}`:'before',runToken);
  const balance=Number(profile.remaining_credits),requiredCredits=(s.budget_units-s.used_units)/100;
  if(profile.remaining_credits==null||!Number.isFinite(balance)||balance<requiredCredits)
   throw new Error(`Sesja wymaga dostępnego salda co najmniej ${requiredCredits} kredytów. Nie wykonano wyszukiwań.`);
  await baza().query('UPDATE ai_product_search_sessions SET balance_before=COALESCE(balance_before,$2) WHERE id=$1',[id,balance]);
  // Nisze trafiają do get_context z księgi (darmowe, raz na sesję).
  await mcp(id,'list_niches',{},0,'',runToken);
  // Wybór zapisany przed restartem albo zatrzymaniem oceniamy przed kolejną turą.
  await processFinishes(id,runToken);
  let opened=0;let gap:string|null=null;
  for(;;){
   s=await assertRunning(id,runToken);
   const all=await turns(id);let row=all.at(-1);
   if(!row||row.status!=='running'){
    if(await savedCount(id)>=s.target)break;
    if(opened>=TURNS){stopReason=`Agent wykorzystał ${TURNS} tury tego uruchomienia.`;break;}
    const left=secondsLeft(s);
    if(left<FINISH_RESERVE_SEC+60){stopReason='Osiągnięto limit czasu na dalsze szukanie.';break;}
    const previous=[...all].reverse().find(t=>t.result?.session_id&&!t.result?.session_gone)?.result?.session_id??null;
    row=await openTurn(id,runToken,(all.at(-1)?.arguments?.n??0)+1,previous,previous?gap??RESUME_PROMPT:firstPrompt(s,all.length>0),left);
    opened++;
   }
   // Tura w toku sprzed restartu: odbieramy ten sam przebieg.
   const handle=await submit(id,row);
   if(!handle){opened--;continue;}
   await progress(id,`Agent szuka produktów (tura ${row.arguments.n}).`,undefined,runToken);
   const out=await awaitTurn(id,runToken,row,handle);
   const next=await nextStep(id,runToken,row,out.reply);
   if('stop' in next){stopReason=next.stop;break;}
   gap=next.gap;
  }
  s=await assertRunning(id,runToken);
  await mcp(id,'get_user_profile',{},0,resumed?`after-${runToken}`:'after',runToken);
  const n=await savedCount(id);
  const message=`${track?'GetHookd: z':'Z'}apisano ${n} nowych produktów. ${n<s.target?`${stopReason||'Nie potwierdzono większej liczby nowych kandydatów z aktywną reklamą ≥30 dni.'} Zachowano wyniki i pobrane reklamy.`:'Każdy ma źródło, potwierdzoną aktywność i minimum 30 dni emisji.'}`;
  if(track)return {message,failed:false};
  await finish(id,message,false,runToken);return {message,failed:false};
 }catch(error){
  if(error instanceof Detached)return null;
  const message=error instanceof Error?error.message:'Sesja przerwana; brak automatycznego ponawiania.';
  if(track)return {message:`GetHookd: ${message}`,failed:true};
  await finish(id,message,true,runToken);return {message,failed:true};
 }finally{clearInterval(heartbeat);}
}
