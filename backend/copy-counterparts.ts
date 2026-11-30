// Kopie reklam konkurencji w krajach z uzupełnianiem (kraj dostaje tylko kopie gotowe i polubione w rynku głównym).
// Uzupełnianie krajów nie powiela już całych prac kopii rynku głównego:
// kraj dostaje odpowiednik wyłącznie tych kopii rynku głównego, które są gotowe do reklam (review.publication_ready — ten sam warunek co
// kampania, readyCreatives) i ulubione (copy_favorites); serduszko dane później zleca odpowiednik samo. Odpowiednik to kopia tej samej
// jednej reklamy źródłowej w języku kraju, w pracy z kluczem pracy rynku głównego (market_group) — market-favorites.ts rozpoznaje go po
// tożsamości (klucz pracy | reklama | format) i przenosi serduszko. Obraz też powstaje jako kopia tej reklamy, nie tłumaczenie 1:1:
// kopie żyją w wynikach sesji (result.creatives, copy_favorites, ad_copy_jobs), a tłumaczenie „Własnych” (own/translate.ts) pracuje na
// own_creatives i ich powiązaniu source_creative_id; obraz kopii idzie z abonamentu (0 USD), więc koszt to tylko filmy polubionych.
// Tu: które kopie rynku głównego mają odpowiedniki, do jakich krajów i jaki jest stan każdej pary kopia × kraj — wspólny odczyt dla
// uzupełniania (product-market-fill.ts), finału i autopilota (kraj czeka na odpowiedniki jak na tłumaczenia) oraz auto-recovery.
import {baza} from './db';
import {LEGACY_MARKET_ID,marketProfile} from './markets';
import {copyMembers,type CopyMember} from './market-favorites';
import {pendingTranslationMarkets,productMainMarket,translationTargets} from './own-translations';

/** Znacznik zlecenia odpowiedników (input.options.copy_counterparts): praca kraju, która robi kopie ulubionych reklam rynku głównego.
 *  Prace kopii krajów bez niego, powielone z rynku głównego dawnym uzupełnianiem, są zastąpione (auto-recovery.ts zastapionaKopiami). */
export const COPY_COUNTERPARTS='favorite-copies-v1';
/** Najwięcej reklam w jednej pracy odpowiedników (limit copy_ad_ids zlecenia kopii). */
export const COPY_BATCH=10;
/** Klucz wpisu product_market_fill odpowiednika jednej kopii (tożsamość: klucz pracy | reklama źródłowa | format). */
export const copyKey=(identity:string)=>`copy:${identity}`;

export type CopySource={identity:string;key:string;ad:string;format:string;asset:string;session_id:string;video:boolean;
 /** Koszt dostawców filmu tej kopii w rynku głównym (szacunek „Dodaj kraje”); obraz — 0 (abonament). */ usd:number};
export type CopyState='done'|'working'|'missing'|'waiting'|'refused'|'stopped';
export type CopyItem={key:string;source:CopySource;market_id:string;state:CopyState;reason:string|null;session_id:string|null};
type Work={id:string;market_id:string;status:string;error:string|null;active:boolean;group:string|null;ads:string[];counterparts:boolean};
type Fill={market_id:string;work_key:string;state:string;reason:string|null;next_attempt_at:Date|null};

/** Kopie rynku głównego z odpowiednikami w krajach: gotowe do reklam i ulubione, jedna na tożsamość (najnowszy plik). */
export async function copySources(productId:string,main:string,members?:CopyMember[]):Promise<CopySource[]>{
 const list=members??await copyMembers(productId);
 const favorites=new Set((await baza().query('SELECT asset_id FROM copy_favorites WHERE product_id=$1',[productId])).rows.map((r:any)=>String(r.asset_id)));
 const best=new Map<string,CopyMember>();
 for(const m of list)if(m.market===main&&m.ready&&favorites.has(m.asset)){const prior=best.get(m.identity);if(!prior||m.at>prior.at)best.set(m.identity,m);}
 if(!best.size)return [];
 const jobs=[...best.values()].map(m=>m.job).filter((j):j is string=>!!j);
 const usd=new Map<string,number>();
 if(jobs.length)for(const r of (await baza().query(`SELECT j.id,COALESCE(SUM(c.cost_usd),0) AS usd FROM ad_copy_jobs j JOIN app_calls c ON c.session_id=j.session_id AND c.tool='copy_provider'
  AND c.status='complete' AND c.arguments->>'job_id' IN (j.id::text,j.parent_job_id::text) WHERE j.id=ANY($1::uuid[]) GROUP BY j.id`,[jobs])).rows)usd.set(String(r.id),Number(r.usd)||0);
 return [...best.values()].sort((a,b)=>a.at-b.at).map(m=>({identity:m.identity,key:m.key,ad:m.ad,format:m.format,asset:m.asset,session_id:m.session,video:m.video,usd:m.job?usd.get(m.job)??0:0}));
}

const STATUS:Record<string,string>={failed:'nie udała się',interrupted:'została przerwana',blocked:'jest wstrzymana',cancelled:'została zatrzymana',partial:'skończyła się częściowo',completed:'skończyła się bez tej kopii'};
async function facts(productId:string){
 const [works,fills]=await Promise.all([
  baza().query(`SELECT id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id,status,error,input->'options' AS options,
    (status IN ('queued','running') OR next_auto_retry_at IS NOT NULL OR provider_retry_at IS NOT NULL) AS active
   FROM app_sessions WHERE product_id=$1 AND stage='creatives' ORDER BY created_at,id`,[productId]).then(r=>r.rows.map((x:any):Work=>({id:String(x.id),market_id:String(x.market_id),status:String(x.status),
    error:x.error??null,active:x.active===true,group:typeof x.options?.market_group==='string'?x.options.market_group:null,ads:Array.isArray(x.options?.copy_ad_ids)?x.options.copy_ad_ids.map(String):[],
    counterparts:x.options?.copy_counterparts===COPY_COUNTERPARTS}))),
  baza().query("SELECT market_id,work_key,state,reason,next_attempt_at FROM product_market_fill WHERE product_id=$1 AND work_key LIKE 'copy:%'",[productId])
   .then(r=>r.rows.map((x:any):Fill=>({...x,next_attempt_at:x.next_attempt_at?new Date(x.next_attempt_at):null}))),
 ]);
 return {works,fills};
}
/**
 * Stan odpowiednika jednej kopii w kraju: done — kraj ma kopię tej tożsamości; working — trwa (albo czeka na automatyczne ponowienie)
 * praca kopii kraju z tym kluczem pracy i tą reklamą; stopped — praca odpowiedników skończyła się bez tej kopii (decyzja człowieka:
 * „Wznów” w zakładce Reklamy kraju); waiting/refused — zlecenie nie ruszyło (ponowienie, po 3 próbach odmowa; „Ponów”); missing — do zlecenia.
 */
function stateOf(source:CopySource,marketId:string,members:CopyMember[],f:Awaited<ReturnType<typeof facts>>,now:Date):CopyItem{
 const base={key:copyKey(source.identity),source,market_id:marketId};
 const item=(state:CopyState,reason:string|null=null,session:string|null=null):CopyItem=>({...base,state,reason,session_id:session});
 const done=members.filter(m=>m.market===marketId&&m.identity===source.identity).pop();
 if(done)return item('done',null,done.session);
 const mine=f.works.filter(w=>w.market_id===marketId&&w.group===source.key&&(!w.ads.length||w.ads.includes(source.ad)));
 const going=mine.find(w=>w.active);if(going)return item('working',null,going.id);
 const stopped=mine.filter(w=>w.counterparts).pop();
 if(stopped)return item('stopped',`Kopia reklamy ${source.ad}: praca ${STATUS[stopped.status]??stopped.status}${stopped.error?`: ${stopped.error.slice(0,300)}`:''} — wznów ją w zakładce Reklamy (kraj ${marketProfile(marketId)?.pl.kraj??marketId}).`,stopped.id);
 const fill=f.fills.find(x=>x.market_id===marketId&&x.work_key===base.key);
 if(fill?.state==='refused')return item('refused',fill.reason);
 if(fill?.state==='waiting'&&fill.next_attempt_at&&fill.next_attempt_at>now)return item('waiting',fill.reason);
 return item('missing');
}
/** Każda para ulubiona gotowa kopia rynku głównego × kraj docelowy ze stanem (kolejność: kraj, kopie od najstarszej). */
export async function copyItems(productId:string,o:{main:string;targets:string[];now?:Date;members?:CopyMember[];sources?:CopySource[]}){
 if(!o.targets.length)return {sources:o.sources??[],items:[] as CopyItem[]};
 const members=o.members??await copyMembers(productId);
 const sources=o.sources??await copySources(productId,o.main,members);
 if(!sources.length)return {sources,items:[] as CopyItem[]};
 const f=await facts(productId),now=o.now??new Date();
 return {sources,items:o.targets.flatMap(m=>sources.map(s=>stateOf(s,m,members,f,now)))};
}
/** Kraje, w których system sam dokończy odpowiedniki ulubionych: tłumaczenia „Własnych” i kopie (trwa, w kolejce albo ponowienie
 *  wkrótce) — kampania kraju i bramka wyboru kreacji czekają na komplet, zamiast ruszać z częścią kreacji. */
export async function pendingCounterpartMarkets(productId:string){
 const main=await productMainMarket(productId),targets=await translationTargets(productId,main);
 const [translations,{items}]=await Promise.all([pendingTranslationMarkets(productId),copyItems(productId,{main,targets})]);
 return new Set([...translations,...items.filter(i=>['working','missing','waiting'].includes(i.state)).map(i=>i.market_id)]);
}
