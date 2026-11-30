import {baza,jednaKopia,type Blokada} from './db';
import {higgsfieldRead,type HiggsfieldReadTool} from './copy-retry';
import {callCopyTool} from './copy-video-api';
import {copyCapability} from './copy-video';

/**
 * Uzgadnianie zleceń kopii u Higgsfield: zamiar bez numeru zadania nie może stać bez końca jako „reserved”, choć
 * agent nigdy go nie wysłał — w historii Higgsfield i w wydatkach kredytów nie było żadnego zlecenia z tego okna.
 *
 * Dla płatnej operacji Higgsfield (film, obraz) po zakończonych turach agenta system sam odczytuje historię zleceń dostawcy
 * (wszystkie stany) i wydatki kredytów z okna tej próby operacji:
 * - dokładnie jedno nieprzypisane zlecenie z tym samym modelem, całym promptem, kompletem mediów (oraz czasem i formatem, gdy
 *   historia je podaje) → to jest jej uchwyt: zapis provider_id, odbiór wyniku (job_status), wznowienie kopii; wznowiony agent
 *   dostaje gotowy wynik zamiast drugiego zlecenia. Rezerwacja bez promptu albo mediów nie jest podstawą do przypisania;
 * - pełna, poprawna historia okna bez nieprzypisanego zlecenia i bez żadnego wydatku na ten model → dostawca nie przyjął
 *   żądania: koszt 0, rezerwa zwolniona, wpis w księdze, kopia wznawia się sama w dotychczasowym budżecie (ten sam model);
 * - brak dostępu albo odpowiedź niepełna (bez items lub next_cursor, z błędem, bez daty, nie od najnowszych) → odczyt
 *   nieudany, ponowny odczyt 1/5/15/30/60 min; inne nieznane zlecenia, kilka pasujących, wydatek na ten model (wydatki nie
 *   mają numeru zlecenia) albo historia nie sięga okna → konkretny fakt w panelu i odczyt co 6 h, bez wznowienia.
 * Nigdy nie wysyła generacji; wszystkie wywołania dostawcy to odczyty.
 */
export type HiggsfieldReader=(tool:HiggsfieldReadTool,args:Record<string,unknown>)=>Promise<any>;
export type ReconcileState={state:'checking'|'provider_unreachable'|'unresolved'|'collecting';checked_at:string;next_at:string;attempts:number;
 reason?:string;fact?:string;error?:string;window?:{from:string;to:string};candidates?:string[];outcome?:string};

const ACCESS_RETRY_MIN=[1,5,15,30,60];
const UNRESOLVED_RECHECK_MIN=360;
// Po tylu minutach od zamiaru (i po zakończonej sesji) historia dostawcy jest miarodajna: zlecenie pojawia się w niej od razu po przyjęciu.
const SETTLE_AFTER_MIN=15;
const HISTORY_PAGES=20;
// Okno próby: od zamiaru (−2 min) do końca ostatniej tury agenta tej sesji (+10 min); tura bez końca — 3 h (limit tury to 2 h).
const BEFORE_MS=2*60_000,AFTER_MS=10*60_000,OPEN_TURN_MS=3*3600_000;
const TERMINAL_FAILED=['failed','canceled','nsfw'];
const FILM_SESSION_SQL=`(s.stage='own' AND COALESCE(s.input->'options'->>'own_film_policy','')<>'')`;
// Ponowna rezerwacja tym samym kluczem (copy-video-api.ts) zapisuje początek nowej próby; wcześniejsze próby są w previous_attempts.
const STARTED_SQL=`COALESCE((c.provider_checkpoint->>'reserved_at')::timestamptz,c.created_at)`;
const ms=(v:unknown)=>{if(v instanceof Date)return v.getTime();if(typeof v==='number')return v>1e12?v:v*1000;const n=Date.parse(String(v??''));return Number.isFinite(n)?n:NaN;};
/** Data z odpowiedzi dostawcy: liczba (s albo ms) lub ISO, po 2020 r. i nie z przyszłości; inaczej NaN. */
const stamp=(v:unknown,now:number)=>{if(typeof v!=='number'&&typeof v!=='string')return NaN;const t=ms(v);return t>=Date.UTC(2020,0,1)&&t<=now+86_400_000?t:NaN;};
const iso=(t:number)=>new Date(t).toISOString();
const later=(minutes:number,now:number)=>iso(now+minutes*60_000);
const text=(s:unknown)=>typeof s==='string'?s.normalize('NFC').replace(/\s+/g,' ').trim():'';
/** „Seedance 2.5” z wydatków i „seedance_2_5” z rezerwacji to ten sam model. */
export const modelFamily=(s:unknown)=>String(s??'').toLowerCase().replace(/[^a-z0-9]/g,'');
/** Wydatek mógł być za ten model: ta sama rodzina, nazwa z dopiskiem albo ogólna lub pusta, której nie da się odróżnić. */
const relatedModel=(display:unknown,family:string)=>{const f=modelFamily(display);return !f||f.includes(family)||family.includes(f);};
const plTime=(t:number)=>new Date(t).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'});

type Generation={id:string;at:number;model?:unknown;status?:unknown;params?:any;results?:any};
type Spend={display_name:string;credits:number;action:string;at:number};
const generation=(x:any,now:number):Generation=>{
 if(!x||typeof x!=='object'||typeof x.id!=='string'||!x.id.trim())throw Error('Historia Higgsfield: zlecenie bez id.');
 const at=stamp(x.createdAt??x.created_at,now);if(Number.isNaN(at))throw Error(`Historia Higgsfield: zlecenie ${x.id.slice(0,8)} bez poprawnej daty.`);
 return {...x,at};
};
const spend=(x:any,now:number):Spend=>{
 if(!x||typeof x!=='object'||typeof x.action!=='string'||typeof x.display_name!=='string'||typeof x.credits!=='number'||!Number.isFinite(x.credits))throw Error('Wydatki Higgsfield: niepełny wpis.');
 const at=stamp(x.created_at,now);if(Number.isNaN(at))throw Error('Wydatki Higgsfield: wpis bez poprawnej daty.');
 return {display_name:x.display_name,credits:x.credits,action:x.action,at};
};
/**
 * Odczyt stronicowany od najnowszych do początku okna. Strona to obiekt z listą items, bez błędu; każdy wpis ma poprawną datę,
 * a kolejność jest malejąca na wszystkich stronach. Koniec tylko jawny (next_cursor=null) albo gdy wpisy zeszły przed okno.
 * Inaczej rzuca: niepełny odczyt nigdy nie jest dowodem, że zlecenia nie było.
 */
async function readSince<T extends {at:number}>(read:HiggsfieldReader,tool:'show_generations'|'transactions',args:Record<string,unknown>,from:number,now:number,item:(x:any,now:number)=>T){
 const label=tool==='transactions'?'Wydatki Higgsfield':'Historia Higgsfield';
 const items:T[]=[];const seen=new Set<string>();let cursor:unknown=null,last=Infinity;
 for(let page=0;page<HISTORY_PAGES;page++){
  const r=await read(tool,{...args,size:50,...(cursor!=null?{cursor}:{})});
  if(!r||typeof r!=='object'||Array.isArray(r)||r.error||r.error_message||r.isError===true)throw Error(`${label}: odpowiedź z błędem albo bez danych.`);
  if(!Array.isArray(r.items))throw Error(`${label}: odpowiedź bez listy items.`);
  for(const raw of r.items){const x=item(raw,now);if(x.at>last)throw Error(`${label}: wpisy nie są od najnowszych.`);last=x.at;items.push(x);}
  const next=r.next_cursor;
  if(next!==undefined&&next!==null&&!(typeof next==='number'&&Number.isFinite(next)||typeof next==='string'&&next.trim()))throw Error(`${label}: niepoprawny next_cursor.`);
  if(last<from||next===null)return {items,complete:true};
  if(next===undefined)throw Error(`${label}: strona bez next_cursor przed początkiem okna.`);
  const key=JSON.stringify(next);if(seen.has(key))throw Error(`${label}: powtórzony next_cursor.`);seen.add(key);cursor=next;
 }
 return {items,complete:false};
}

// Rola w historii Higgsfield to video/image, w żądaniu video_references/image_references; start_image i end_image bez zmian.
const role=(r:unknown)=>String(r??'').replace(/_references$/,'');
const mediaKeys=(list:[unknown,unknown][])=>list.every(([,id])=>typeof id==='string'&&!!id)?list.map(([r,id])=>`${role(r)}:${id}`).sort():null;
const mediaOf=(p:any,history:boolean)=>mediaKeys([...(Array.isArray(p?.medias)?p.medias:[]).map((m:any):[unknown,unknown]=>[m?.role,history?m?.data?.id??m?.value:m?.value]),
 ...(Array.isArray(p?.input_images)?p.input_images:[]).map((m:any):[unknown,unknown]=>['input',m?.id])]);
type Identity={prompt:string;media:string[];duration:unknown;aspect_ratio:unknown};
/** Tożsamość zarezerwowanego żądania: cały prompt i komplet mediów. Bez nich (np. rezerwacja bez promptu) nie przypisujemy żadnego zlecenia. */
export function requestIdentity(args:any):Identity|null{
 const p=args?.params,prompt=text(p?.prompt),media=mediaOf(p,false);
 return prompt&&media?.length?{prompt,media,duration:p.duration,aspect_ratio:p.aspect_ratio}:null;
}
/**
 * To samo żądanie: model, cały prompt (po ujednoliceniu odstępów), ten sam zestaw mediów oraz czas i format, gdy historia je
 * podaje. Początek promptu nie wystarcza: dwa zlecenia mogą mieć te same media, czas i 160 pierwszych znaków.
 */
export function sameRequest(model:string,want:Identity,g:Generation){
 if(g.model!==model||text(g.params?.prompt)!==want.prompt)return false;
 const media=mediaOf(g.params,true);if(!media||media.join(' ')!==want.media.join(' '))return false;
 return (['duration','aspect_ratio'] as const).every(k=>g.params?.[k]==null||want[k]==null||String(g.params[k])===String(want[k]));
}

type Op={id:string;session_id:string;status:string;created_at:string|Date;started_at?:string|Date;reserved_usd:string;arguments:any;provider_checkpoint:any;turn_finished_at:string|Date|null};
type Decision={outcome:'accepted';generation:Generation;evidence:any}|{outcome:'not_accepted';evidence:any}|{outcome:'unresolved';reason:string;fact:string;evidence:any};
const startOf=(op:{created_at:unknown;started_at?:unknown;provider_checkpoint?:any})=>ms(op.started_at??op.provider_checkpoint?.reserved_at??op.created_at);
/** Okno tej próby operacji. Bez zakończonej tury (albo z datą sprzed zamiaru) — szerzej, do 3 h po zamiarze. */
function windowOf(op:Op){
 const start=startOf(op);if(!Number.isFinite(start))throw Error('Rezerwacja bez poprawnej daty zamiaru.');
 const turn=op.turn_finished_at?ms(op.turn_finished_at):NaN;
 return {from:start-BEFORE_MS,to:(turn>=start?turn:start+OPEN_TURN_MS)+AFTER_MS};
}

/** Rozstrzyga operację bez numeru zadania na podstawie historii i wydatków dostawcy. Rzuca, gdy odczyt się nie udał albo był niepełny. */
export async function decideIntent(op:Op,read:HiggsfieldReader,now=Date.now()):Promise<Decision>{
 const model=String(op.arguments?.model??'');const type=op.arguments?.kind==='image'?'image':'video';
 if(!model)throw Error('Rezerwacja bez modelu.');
 const w=windowOf(op);const from=w.from,to=Math.min(now,w.to);
 const window={from:iso(from),to:iso(to)};
 const history=await readSince(read,'show_generations',{type,only_completed:false},from,now,generation);
 const inWindow=history.items.filter(g=>g.at>=from&&g.at<=to);
 const ids=inWindow.map(g=>g.id);
 const attributed=new Set<string>(ids.length?(await baza().query(`SELECT provider_checkpoint->>'provider_id' AS id FROM app_calls WHERE tool='copy_provider' AND provider_checkpoint->>'provider_id'=ANY($1::text[])`,[ids])).rows.map((r:any)=>r.id):[]);
 const free=inWindow.filter(g=>!attributed.has(g.id));
 const want=requestIdentity(op.arguments?.arguments);
 const matching=want?free.filter(g=>sameRequest(model,want,g)):[];
 const span=`${plTime(from)}–${plTime(to)}`;
 const evidence={window,history_items:history.items.length,history_complete:history.complete,in_window:inWindow.length,attributed:inWindow.length-free.length,free:free.map(g=>g.id),matching:matching.map(g=>g.id),request_identity:!!want};
 if(matching.length===1)return {outcome:'accepted',generation:matching[0],evidence};
 if(matching.length>1)return {outcome:'unresolved',reason:'ambiguous',fact:`W historii Higgsfield z ${span} są ${matching.length} zlecenia pasujące do tej operacji (${matching.map(g=>g.id.slice(0,8)).join(', ')}) — nie wiadomo, które jest jej wynikiem.`,evidence};
 if(free.length)return {outcome:'unresolved',reason:'unmatched_jobs',fact:`W historii Higgsfield z ${span} ${free.length===1?'jest 1 nieprzypisane zlecenie':`są ${free.length} nieprzypisane zlecenia`} (${free.map(g=>`${g.id.slice(0,8)} ${typeof g.model==='string'?g.model:''}`.trim()).join(', ')}), ${want?'ale żadne nie ma dokładnie promptu, mediów i parametrów tej operacji':'a rezerwacja nie ma promptu albo mediów, więc nie da się go przypisać ani wykluczyć'}.`,evidence};
 if(!history.complete)return {outcome:'unresolved',reason:'history_out_of_range',fact:`Historia Higgsfield w zasięgu odczytu (${history.items.length} zleceń) nie sięga ${plTime(from)}, więc nie da się sprawdzić tego zlecenia.`,evidence};
 // Historia bywa niepełna (np. zlecenie usunięte w aplikacji Higgsfield), wydatki kredytów nie. Wydatek nie ma numeru zlecenia, więc
 // znane zlecenie tego modelu z tego okna nie „pokrywa” wydatku: każdy wydatek na ten model wyklucza rozstrzygnięcie „nie przyjął”.
 const spends=await readSince(read,'transactions',{},from,now,spend);
 const family=modelFamily(model);
 const charged=spends.items.filter(x=>x.at>=from&&x.at<=to&&(x.credits<0||/spend|deduct/i.test(x.action))&&relatedModel(x.display_name,family));
 const sameModel=inWindow.filter(g=>g.model===model).length;
 const full={...evidence,spends_complete:spends.complete,spends_same_model:charged.length,history_same_model:sameModel};
 if(!spends.complete)return {outcome:'unresolved',reason:'history_out_of_range',fact:`Wydatki kredytów Higgsfield w zasięgu odczytu nie sięgają ${plTime(from)}, więc nie da się sprawdzić tego zlecenia.`,evidence:full};
 if(charged.length)return {outcome:'unresolved',reason:'model_spend',fact:`Higgsfield pobrał kredyty za ${model} w ${span} (${charged.length}×), a w historii ${sameModel===0?'nie ma zlecenia tego modelu':sameModel===1?'jest 1 zlecenie tego modelu':`są ${sameModel} zlecenia tego modelu`}. Wydatek nie ma numeru zlecenia, więc nie da się wykluczyć, że to ta operacja.`,evidence:full};
 return {outcome:'not_accepted',evidence:full};
}

const notAcceptedError=(op:Op)=>`Higgsfield nie przyjął tego zlecenia: brak go w historii zleceń dostawcy i w wydatkach kredytów z ${plTime(startOf(op))} (sprawdzone automatycznie).`;

async function saveState(id:string,state:Partial<ReconcileState>&Record<string,unknown>){
 await baza().query(`UPDATE app_calls SET provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('reconcile',COALESCE(provider_checkpoint->'reconcile','{}'::jsonb)||$2::jsonb) WHERE id=$1 AND status IN ('reserved','uncertain')`,[id,JSON.stringify(state)]);
}

/** Kopia z rozliczonymi operacjami wraca do pracy przez kolejkę wznowień kopii (resumeCopyCredits), w swoim budżecie — tylko gdy ta kolejka ją przyjmie. */
async function scheduleResume(sessionId:string,message:string){
 await baza().query(`UPDATE app_sessions s SET provider_retry_at=now(),message=$2,updated_at=now()
  WHERE s.id=$1 AND s.status IN ('failed','interrupted','partial') AND s.provider_retry_at IS NULL AND s.step<s.max_steps AND s.reserved_usd<s.budget_usd
  AND EXISTS(SELECT 1 FROM ai_product_search_results p WHERE p.id=s.product_id AND p.deleted_at IS NULL)
  AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=s.product_id AND n.stage=s.stage AND COALESCE(n.market_id,'pl-PL')=COALESCE(s.market_id,'pl-PL') AND n.created_at>s.created_at)
  AND NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.tool='copy_provider' AND c.status IN ('reserved','uncertain'))`,[sessionId,message]);
}

async function settleNotAccepted(op:Op,evidence:any){
 const c=await baza().connect();let settled=false;
 try{
  await c.query('BEGIN');
  // Kolejność blokad jak przy rezerwacji; warunki sprawdzamy jeszcze raz — w międzyczasie mógł przyjść uchwyt albo wznowienie.
  const session=(await c.query('SELECT status FROM app_sessions WHERE id=$1 FOR UPDATE',[op.session_id])).rows[0];
  const old=session&&!['running','queued'].includes(session.status)?(await c.query(`SELECT reserved_usd,provider_checkpoint FROM app_calls WHERE id=$1 AND tool='copy_provider' AND status IN ('reserved','uncertain')
   AND NOT (COALESCE(provider_checkpoint,'{}'::jsonb) ? 'provider_id') AND COALESCE(provider_checkpoint->>'reserved_at','')=COALESCE($2,'') FOR UPDATE`,[op.id,op.provider_checkpoint?.reserved_at??null])).rows[0]:null;
  if(old){
   const reconcile={outcome:'not_accepted',checked_at:new Date().toISOString(),...evidence};
   // Każda próba tym samym kluczem ma własny wpis w księdze (pierwsza bez numeru — jak dotąd).
   const attempt=Array.isArray(old.provider_checkpoint?.previous_attempts)?old.provider_checkpoint.previous_attempts.length:0;
   await c.query(`UPDATE app_calls SET status='failed',cost_usd=0,finished_at=now(),error=$2,
    provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('retry_not_started',true,'reserve_released',true,'retry_after',now(),'reconcile',$3::jsonb) WHERE id=$1`,[op.id,notAcceptedError(op),JSON.stringify(reconcile)]);
   await c.query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'controller',$2,'{}','complete',$3,now()) ON CONFLICT DO NOTHING",[op.session_id,`provider-reconciled-${op.id}${attempt?`-${attempt+1}`:''}`,{system:'provider_not_accepted',call_id:op.id,attempt:attempt+1,...reconcile}]);
   await c.query('UPDATE app_sessions SET reserved_usd=GREATEST(0,reserved_usd-$2),updated_at=now() WHERE id=$1',[op.session_id,old.provider_checkpoint?.reserve_released?0:old.reserved_usd]);
   settled=true;
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 if(settled)await scheduleResume(op.session_id,`Higgsfield nie przyjął zlecenia z ${plTime(startOf(op))} (brak w historii i w wydatkach kredytów). Kopia wznawia się sama w tym samym budżecie.`);
}

const finish=(op:Op,status:'pending'|'complete'|'failed',g:Generation,extra:Record<string,unknown>={})=>callCopyTool('finish_operation',{job_id:op.arguments.job_id,capability:copyCapability(op.arguments.job_id),
 operation_key:op.arguments.operation_key,status,provider_id:g.id,result:{generation:g,receipt_recovered:true,...extra}});

/** Zlecenie z uchwytem: odczyt stanu po numerze (z adresem wyniku), zapis terminalnego wyniku tym samym kluczem. */
async function collect(op:Op,read:HiggsfieldReader,now:number,attempts:number){
 const id=String(op.provider_checkpoint?.provider_id);
 const job:Generation|null=(await read('job_status',{jobId:id}))?.generation??null;
 if(!job||job.id!==id)throw Error('Higgsfield nie oddał stanu tego zlecenia');
 if(job.status==='completed'&&Array.isArray(job.results)&&job.results.length){await finish(op,'complete',job);return 'complete';}
 if(TERMINAL_FAILED.includes(String(job.status))){await finish(op,'failed',job);return 'failed';}
 await saveState(op.id,{state:'collecting',checked_at:iso(now),next_at:later(ACCESS_RETRY_MIN[Math.min(attempts,ACCESS_RETRY_MIN.length-1)],now),attempts:attempts+1,fact:`Zlecenie ${id} u Higgsfield: ${job.status}.`});
 return 'waiting';
}

// Jedna kopia na całą bazę (db.ts jednaKopia). Klucz 42 był kiedyś wspólny ze startem sklepów (store-launch), który nieudane
// wzięcie i tak zwalniał. Teraz własny klucz 45; 42 zostaje jako dawny, żeby odbiór nie ruszył równolegle z podem, który ma jeszcze
// starszy kod (nakładanie się przy wdrożeniu).
export const COPY_RECONCILE_LOCK:Blokada={klucz:[982771,45],dawne:[[982771,42]]};
/** Jeden przebieg (z recoverStale): najwyżej kilka należnych operacji, każda z własnym terminem kolejnego odczytu. */
export async function reconcileCopyIntents(read:HiggsfieldReader=higgsfieldRead,now=()=>Date.now()){
 await jednaKopia(COPY_RECONCILE_LOCK,async sygnal=>{
  const db=baza();
  // Koniec okna: ostatnia tura tej sesji, która trwała w chwili zamiaru albo zaczęła się później (także tura innej reklamy,
  // która widziała tę rezerwację); niezakończona tura — brak końca, czyli szersze okno do 3 h.
  const rows:Op[]=(await db.query(`SELECT c.id,c.session_id,c.status,c.created_at,${STARTED_SQL} AS started_at,c.reserved_usd,c.arguments,c.provider_checkpoint,
   (SELECT CASE WHEN bool_or(t.finished_at IS NULL) THEN NULL ELSE max(t.finished_at) END FROM app_calls t WHERE t.session_id=c.session_id AND t.tool IN ('copy_video_step','copy_video_review')
    AND (t.finished_at IS NULL OR t.finished_at>=${STARTED_SQL})) AS turn_finished_at
   FROM app_calls c JOIN app_sessions s ON s.id=c.session_id JOIN ai_product_search_results p ON p.id=s.product_id AND p.deleted_at IS NULL
   WHERE c.tool='copy_provider' AND c.status IN ('reserved','uncertain') AND c.arguments->>'provider'='higgsfield' AND c.arguments->>'kind' IN ('video','image')
   AND (s.stage='creatives' OR ${FILM_SESSION_SQL}) AND s.status NOT IN ('running','queued')
   AND ${STARTED_SQL}<now()-make_interval(mins=>$1::int)
   AND COALESCE((c.provider_checkpoint->'reconcile'->>'next_at')::timestamptz,'-infinity'::timestamptz)<=now()
   ORDER BY c.created_at LIMIT 5`,[SETTLE_AFTER_MIN])).rows;
  for(const op of rows){
   sygnal.throwIfAborted();
   const t=now();const attempts=Number(op.provider_checkpoint?.reconcile?.attempts??0);
   try{
    if(op.provider_checkpoint?.provider_id){
     if(await collect(op,read,t,attempts)!=='waiting')await scheduleResume(op.session_id,'Odebrano wynik zlecenia z Higgsfield. Kopia wznawia się sama.');
     continue;
    }
    // Okno jeszcze trwa (tura dopiero się skończyła albo nie ma końca): czytamy dopiero, gdy cała historia okna mogła dojść.
    const end=windowOf(op).to;
    if(t<end){await saveState(op.id,{state:'checking',checked_at:iso(t),next_at:iso(end),attempts});continue;}
    const d=await decideIntent(op,read,t);
    if(d.outcome==='accepted'){
     await finish(op,'pending',d.generation,{reconciled:d.evidence});
     await saveState(op.id,{outcome:'accepted',checked_at:iso(t),window:d.evidence.window});
     if(await collect({...op,provider_checkpoint:{...op.provider_checkpoint,provider_id:d.generation.id}},read,t,0)!=='waiting')
      await scheduleResume(op.session_id,`Odnaleziono zlecenie ${d.generation.id.slice(0,8)} w historii Higgsfield i odebrano wynik. Kopia wznawia się sama.`);
    }else if(d.outcome==='not_accepted')await settleNotAccepted(op,d.evidence);
    else await saveState(op.id,{state:'unresolved',checked_at:iso(t),next_at:later(UNRESOLVED_RECHECK_MIN,t),attempts:attempts+1,reason:d.reason,fact:d.fact,window:d.evidence.window,candidates:d.evidence.free});
   }catch(e){
    if(sygnal.aborted)throw e;
    const error=(e instanceof Error?e.message:String(e)).slice(0,300);
    await saveState(op.id,{state:'provider_unreachable',checked_at:iso(t),next_at:later(ACCESS_RETRY_MIN[Math.min(attempts,ACCESS_RETRY_MIN.length-1)],t),attempts:attempts+1,error});
    console.error('[copy-reconcile]',op.id,error);
   }
  }
 });
}

export type CopyRecovery={state:'checking'|'collecting'|'provider_unreachable'|'unresolved'|'credits'|'resuming';provider:string;model:string|null;kind:string|null;
 created_at:string|null;next_at:string|null;call_id:string|null;provider_id:string|null;fact:string|null;error:string|null;required_credits:number|null;can_confirm:boolean;
 /** Przyczyna nierozstrzygnięcia: ambiguous | unmatched_jobs | history_out_of_range | model_spend | unreadable | deleted. */
 reason:string|null};
/**
 * Stan kopii zatrzymanej na zleceniu dostawcy — jedna notka w panelu zamiast „czeka na potwierdzenie”: sprawdzam u dostawcy,
 * odbieram wynik, brak dostępu, za mało kredytów, wznawia się sama albo konkretny nierozstrzygnięty fakt. null = brak takiej blokady.
 */
export async function copyRecoveryState(sessionId:string):Promise<CopyRecovery|null>{
 const s=(await baza().query(`SELECT s.status,s.provider_retry_at,(s.stage='creatives' OR ${FILM_SESSION_SQL}) AS copy,p.deleted_at IS NOT NULL AS deleted FROM app_sessions s
  JOIN ai_product_search_results p ON p.id=s.product_id WHERE s.id=$1`,[sessionId])).rows[0];
 if(!s?.copy||['running','queued'].includes(s.status))return null;
 const ops=(await baza().query(`SELECT id,status,created_at,arguments,provider_checkpoint,result FROM app_calls WHERE session_id=$1 AND tool='copy_provider'
  AND (status IN ('reserved','uncertain') OR status IN ('failed','complete') AND provider_checkpoint ? 'reconcile' OR status='failed' AND provider_checkpoint->>'credit_retry'='true') ORDER BY created_at`,[sessionId])).rows;
 const base=(op:any,state:CopyRecovery['state'],extra:Partial<CopyRecovery>={}):CopyRecovery=>({state,provider:String(op?.arguments?.provider??'higgsfield'),model:op?.arguments?.model??null,kind:op?.arguments?.kind??null,
  created_at:op&&Number.isFinite(startOf(op))?iso(startOf(op)):null,next_at:op?.provider_checkpoint?.reconcile?.next_at??null,call_id:op?.id??null,provider_id:op?.provider_checkpoint?.provider_id??null,
  fact:op?.provider_checkpoint?.reconcile?.fact??null,error:op?.provider_checkpoint?.reconcile?.error??null,required_credits:null,can_confirm:false,reason:op?.provider_checkpoint?.reconcile?.reason??null,...extra});
 const open=ops.filter((op:any)=>['reserved','uncertain'].includes(op.status));
 if(s.provider_retry_at){
  const credit=ops.find((op:any)=>op.status==='failed'&&op.provider_checkpoint?.credit_retry===true);
  if(credit)return base(credit,'credits',{next_at:new Date(s.provider_retry_at).toISOString(),required_credits:typeof credit.result?.required_credits==='number'?credit.result.required_credits:null});
  const settled=[...ops].reverse().find((op:any)=>op.provider_checkpoint?.reconcile?.outcome);
  return base(settled,'resuming',{next_at:new Date(s.provider_retry_at).toISOString(),fact:settled?.error??null});
 }
 const unknown=open.find((op:any)=>!op.provider_checkpoint?.provider_id);
 if(unknown){
  const r=unknown.provider_checkpoint?.reconcile;
  // Odczyt historii mamy tylko dla filmów i obrazów Higgsfield; inne zlecenia nadal rozstrzyga operatorka po sprawdzeniu u dostawcy.
  const readable=unknown.arguments?.provider==='higgsfield'&&['video','image'].includes(unknown.arguments?.kind);
  const old=Date.now()-startOf(unknown)>2*3600_000;
  if(!readable)return base(unknown,'unresolved',{fact:`Aplikacja nie ma odczytu historii zleceń ${unknown.arguments?.provider??'dostawcy'} dla tej operacji.`,can_confirm:old,reason:'unreadable'});
  if(s.deleted)return base(unknown,'unresolved',{fact:'Produkt jest usunięty, więc tego zlecenia nie sprawdzam automatycznie.',can_confirm:false,reason:'deleted'});
  if(r?.state==='provider_unreachable')return base(unknown,'provider_unreachable');
  if(r?.state==='unresolved')return base(unknown,'unresolved',{can_confirm:old});
  return base(unknown,'checking');
 }
 const pending=open.find((op:any)=>op.status==='reserved'&&op.provider_checkpoint?.provider_id);
 if(pending)return base(pending,pending.provider_checkpoint?.reconcile?.state==='provider_unreachable'?'provider_unreachable':'collecting');
 return null;
}
