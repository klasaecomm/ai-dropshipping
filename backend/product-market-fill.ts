// Kraje produktu z uzupełnianiem: dodany rynek uzupełnia się sam po kolei o brakujące prace, a rynek główny
// zostaje i się nie nadpisuje, skoro jest
// wygenerowany. Kraj dodany w produkcie (product_markets.auto_fill) dostaje od zera, w swoim języku, te prace rynku głównego,
// które dały gotowe reklamy: „Własne” bez obrazu do przerobienia (film; rootMarketWork — te same opcje zlecenia). „Własne” z obrazem
// nie powstają w kraju od zera: kraj dostaje tłumaczenie 1:1 każdej ulubionej,
// gotowej kreacji rynku głównego (own-translations.ts, own/translate.ts). Kopie reklam konkurencji
// też nie powtarzają całej pracy: kraj dostaje kopię tej samej reklamy źródłowej
// tylko dla gotowych i ulubionych kopii rynku głównego (copy-counterparts.ts), z serduszkiem z market-favorites.ts. Rynek główny
// zostaje bez zmian. Po kolei: na kraj i etap najwyżej jedna praca naraz (jak przy zwykłym zleceniu), najstarsza brakująca
// pierwsza; prace nieudane albo odłożone w rynku głównym się nie powtarzają. Kolejne gotowe prace rynku głównego dochodzą same.
// Automaty a decyzje operatora: własnych kreacji automat nie uruchamia, a kopie — jak domena — czekają na jego
// wybór): krok workera rusza w kraju wyłącznie odpowiedniki kopii reklam, które operator sam wybrał w rynku głównym (gotowe kopie
// z serduszkiem — tylko on je stawia; kopie bez serduszka czekają na jego wybór). „Własne” w kraju (tłumaczenia 1:1 ulubionych
// i prace od zera, np. film) mają stan „manual” i ruszają tylko po „Zrób Własne” przy kraju (fillMarketOwn), po jednej pracy.
// Wersja sklepu kraju rusza sama po odbiorze sklepu głównego (store-versions.ts); publikacja i wstrzymana kampania kraju idą same
// z finału produktu (product-finale.ts) — człowiekowi zostają „Opublikuj sklep”, wybór kreacji i „Uruchom kampanię”.
import {baza} from './db';
import {env} from './commerce-stripe';
import {derivedRequestId} from './research-chain';
import {LEGACY_MARKET_ID,MARKET_PROFILES,marketName,marketProfile,marketSetting,storeSupportProblem} from './markets';
import {competitorAdIds,createStage,marketRequestId,rootMarketWork} from './workflow';
import {latestSupplier,productColors} from './product-colors';
import {assertCurrentAngle} from './own/arguments';
import {mainStoreMarkets} from './store-versions';
import {finaleView,type CampaignState} from './product-finale';
import {TRANSLATE_BATCH,pickMainMarket,resetStoppedTranslations,retryStrictFidelityTranslations,translatedOwnWork,translationItems,translationSources,type TranslationItem,type TranslationSource} from './own-translations';
import {COPY_BATCH,COPY_COUNTERPARTS,copyItems,copySources,type CopyItem,type CopySource} from './copy-counterparts';
import {copyMembers} from './market-favorites';

type Stage='creatives'|'own';
/** Ile prac rusza najwyżej w jednym takcie (wszystkie produkty razem) i co ile ponawiamy pracę, która nie ruszyła. */
const LIMIT=8,RETRY_MIN=30,SHORT_RETRY_MIN=2,MAX_ATTEMPTS=3;
/** Legacy: kraje jednej pracy rozdzielonej przed zapisem market_group powstawały w jednym kliknięciu, w odstępie milisekund. */
const SIBLING_MS=120_000;
/** Chwilowe przeszkody (inna praca tego etapu w kraju, nierozliczona operacja) — ponowienie za chwilę, bez liczenia prób. */
const TRANSIENT=/już trwa|nierozliczon|Inna wersja tego etapu/i;
export const autoFillEnabled=()=>env('MARKET_AUTO_FILL')!=='off';

type Work={id:string;stage:Stage;request_id:string;status:string;created_at:Date;market_id:string;options:any;useful:boolean;active:boolean;retrying:boolean;usd:number};
type Group={key:string;exact:boolean;stage:Stage;first:Work;source:Work;label:string};
type FillRow={market_id:string;work_key:string;state:'requested'|'waiting'|'refused';session_id:string|null;reason:string|null;attempts:number;next_attempt_at:Date|null};
/** manual — praca „Własnych” w kraju czeka na „Zrób Własne” człowieka (automaty jej nie zlecają). */
export type FillState='done'|'working'|'stopped'|'missing'|'waiting'|'refused'|'manual';
export type FillWork={key:string;stage:Stage;label:string;state:FillState;reason:string|null;session_id:string|null};

const WORKS=`SELECT s.id,s.stage,s.request_id,s.status,s.created_at,COALESCE(s.market_id,'${LEGACY_MARKET_ID}') AS market_id,s.input->'options' AS options,
  s.status IN ('queued','running') AS active,(s.next_auto_retry_at IS NOT NULL OR s.provider_retry_at IS NOT NULL) AS retrying,
  COALESCE(s.model_usd,0)+COALESCE(s.generation_usd,0) AS usd,
  CASE WHEN s.stage='creatives' THEN s.status IN ('completed','partial') AND jsonb_typeof(s.result->'creatives')='array' AND jsonb_array_length(s.result->'creatives')>0
   ELSE EXISTS(SELECT 1 FROM own_creatives oc LEFT JOIN own_concepts k ON k.id=oc.concept_id WHERE oc.product_id=s.product_id AND (oc.session_id=s.id OR k.session_id=s.id)
    AND oc.status='done' AND oc.asset_id IS NOT NULL AND NOT COALESCE(k.excluded,false)) END AS useful
 FROM app_sessions s WHERE s.product_id=$1 AND s.stage IN ('creatives','own') ORDER BY s.created_at,s.id`;
const UNRESOLVED=`SELECT DISTINCT s.stage,COALESCE(s.market_id,'${LEGACY_MARKET_ID}') AS market_id FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
 WHERE s.product_id=$1 AND s.stage IN ('creatives','own') AND c.paid=true AND (c.status IN ('reserved','uncertain') OR (c.tool='generate_video' AND c.result->>'pending'='true'))`;

/** Wspólny klucz pracy wszystkich krajów: market_group (rozdział i uzupełnianie), nowa wersja po zgubionej odpowiedzi —
 *  klucz pracy, którą zastępuje, a starsza praca — jej identyfikator. exact: kraje tej pracy mają identyfikator marketRequestId. */
function workKey(w:Work,byId:Map<string,Work>,depth=0):{key:string;exact:boolean}{
 const o=w.options??{};
 if(typeof o.market_group==='string')return {key:o.market_group,exact:true};
 const previous=typeof o.recovery_session_id==='string'?byId.get(o.recovery_session_id):undefined;
 if(previous&&depth<10)return workKey(previous,byId,depth+1);
 return {key:w.request_id,exact:w.market_id===LEGACY_MARKET_ID};
}
/** Identyfikatory, po których rozpoznajemy pracę kraju (także jej nowe wersje po zgubionej odpowiedzi). */
function idsOf(w:Work,byId:Map<string,Work>,depth=0):string[]{
 const o=w.options??{},out=[w.request_id];
 if(typeof o.market_group==='string')out.push(o.market_group);
 const previous=typeof o.recovery_session_id==='string'?byId.get(o.recovery_session_id):undefined;
 if(previous&&depth<10)out.push(...idsOf(previous,byId,depth+1));
 return out;
}
/** Identyfikator pracy kraju: ten sam, który dałby rozdział nowej pracy na kraje (ponowione zlecenie i takt oddają tę samą sesję). */
const counterpartId=(g:Group,marketId:string)=>g.exact?marketRequestId(g.key,marketId):derivedRequestId(g.key,`fill:${marketId}`);
const jobOf=(w:Work)=>w.stage==='own'?String(w.options?.own?.job??''):'creatives';
const SOURCES:Record<string,string>={research:'z researchu',pattern:'ze wzoru reklamy',idea:'z pomysłu',format:'z formatu',link:'z linku'};
function workLabel(w:Work){
 const o=w.options??{},own=o.own??{};
 if(w.stage==='creatives'){const n=Array.isArray(o.copy_ad_ids)&&o.copy_ad_ids.length?o.copy_ad_ids.length:Number(o.adCount)||0;return `Kopie reklam konkurencji${n?` (${n})`:''}`;}
 if(own.job==='film')return `Własny film${Number(own.count)>1?` (${own.count})`:''}`;
 if(own.job==='auto_source')return 'Własne z marki źródłowej';
 if(own.z_kreacji)return 'Własne na wzór kreacji innego produktu';
 return `Własne ${SOURCES[own.source]??''}${Number(own.count)?` (${own.count})`:''}`.replace(/\s+/g,' ').trim();
}
/** Pracy rynku głównego nie da się powtórzyć w kraju (np. jej reklamy zniknęły z listy pobranych) — odmowa od razu, z powodem. */
class ReplayImpossible extends Error {}
/** Bieżący stan produktu, z którym porównujemy opcje pracy rynku głównego (odczyt raz na produkt i takt, dopiero gdy potrzebny). */
type Current={colors:()=>Promise<Set<string>>;ads:()=>Promise<Set<string>>;angle:(id:string)=>Promise<boolean>};
function currentFacts(productId:string):Current{
 const once=<T>(f:()=>Promise<T>)=>{let p:Promise<T>|null=null;return ()=>p??=f();};
 return {
  colors:once(async()=>{const supplier=await latestSupplier(productId);return new Set(supplier?(await productColors(productId,supplier.selected)).colors.map(c=>c.sku_id):[]);}),
  ads:once(()=>competitorAdIds(productId)),
  angle:id=>assertCurrentAngle(baza(),productId,id).then(()=>true,()=>false),
 };
}
/** Opcje zlecenia, które przenosimy do kraju: wybór reklam, formaty, wskazówki, zlecenie „Własnych” i kolor produktu. Polityki,
 *  przepływ i rynek wylicza createStage od nowa (bieżące zasady, snapshot rynku kraju). Wybory, które zestarzały się od pracy rynku
 *  głównego (np. kolor ze starej oferty AliExpress), nie zatrzymują kraju: kolory spoza bieżącej listy kolorów
 *  odpadają (bez żadnego — kolor główny), angle wycofany po nowym researchu — Mix, reklamy konkurencji i wzory spoza pobranych
 *  odpadają, a gdy nie zostaje żadna — odmowa z powodem (ReplayImpossible). */
async function replayOptions(g:Group,marketId:string,current:Current){
 const o=g.source.options??{},out:any={request_id:counterpartId(g,marketId),market_id:marketId,market_group:g.key};
 for(const key of ['adCount','formats','hints','copy_ad_ids','own','variant'])if(o[key]!==undefined&&o[key]!==null)out[key]=structuredClone(o[key]);
 if(Array.isArray(out.variant?.sku_ids)){
  const colors=await current.colors(),kept=out.variant.sku_ids.map(String).filter((id:string)=>colors.has(id));
  if(kept.length)out.variant={sku_ids:kept};else delete out.variant;
 }
 const ads=async(ids:unknown[],what:string)=>{
  const known=await current.ads(),kept=ids.map(String).filter(id=>known.has(id));
  if(!kept.length)throw new ReplayImpossible(`${what} z tej pracy rynku głównego nie ma już wśród pobranych reklam konkurencji — w kraju ${marketName(marketId)} tej pracy nie powtórzymy.`);
  return kept;
 };
 if(Array.isArray(out.copy_ad_ids)&&out.copy_ad_ids.length)out.copy_ad_ids=await ads(out.copy_ad_ids,'Wybranych reklam');
 if(Array.isArray(out.own?.pattern_ad_ids)&&out.own.pattern_ad_ids.length)out.own.pattern_ad_ids=await ads(out.own.pattern_ad_ids,'Reklam-wzorów');
 if(typeof out.own?.angle_id==='string'&&!(await current.angle(out.own.angle_id)))delete out.own.angle_id;
 return out;
}

type Context={productId:string;main:string;markets:{id:string;auto_fill:boolean;added_at:Date|null}[];works:Work[];byId:Map<string,Work>;groups:Group[];
 fills:Map<string,FillRow>;unresolved:Set<string>;
 /** Ulubione „Własne” rynku głównego do tłumaczenia i stan każdej pary kreacja × kraj z uzupełnianiem. */ sources:TranslationSource[];translations:TranslationItem[];
 /** Gotowe, ulubione kopie rynku głównego i stan ich odpowiedników w każdym kraju z uzupełnianiem (copy-counterparts.ts). */ copySources:CopySource[];copies:CopyItem[]};
async function readContext(productId:string):Promise<Context>{
 const [pm,works,fills,unresolved,store]=await Promise.all([
  baza().query('SELECT market_id,auto_fill,added_at FROM product_markets WHERE product_id=$1 ORDER BY added_at,market_id',[productId]).then(r=>r.rows),
  baza().query(WORKS,[productId]).then(r=>r.rows.map((x:any):Work=>({...x,id:String(x.id),request_id:String(x.request_id),created_at:new Date(x.created_at),usd:Number(x.usd)||0}))),
  baza().query('SELECT market_id,work_key,state,session_id,reason,attempts,next_attempt_at FROM product_market_fill WHERE product_id=$1',[productId]).then(r=>r.rows as FillRow[]),
  baza().query(UNRESOLVED,[productId]).then(r=>new Set(r.rows.map((x:any)=>`${x.market_id}|${x.stage}`))),
  mainStoreMarkets([productId]),
 ]);
 const markets=pm.map((r:any)=>({id:String(r.market_id),auto_fill:r.auto_fill===true,added_at:r.added_at?new Date(r.added_at):null}));
 // Kraje z samych prac (sprzed tabeli krajów) też są krajami produktu — bez uzupełniania.
 for(const w of works)if(!markets.some(m=>m.id===w.market_id))markets.push({id:w.market_id,auto_fill:false,added_at:w.created_at});
 // Rynek główny: rynek sklepu głównego, bez sklepu — pierwszy kraj, w którym produkt już pracował (zwykle Polska), a świeży
 // produkt z samymi dodanymi krajami — rynek główny z ustawienia „Kraje”.
 const main=store.get(productId)??pickMainMarket(markets,(await marketSetting()).market_id);
 if(!markets.some(m=>m.id===main))markets.unshift({id:main,auto_fill:false,added_at:null});
 markets.sort((a,b)=>a.id===main?-1:b.id===main?1:0);
 const byId=new Map(works.map(w=>[w.id,w]));
 // Prace rynku głównego od zera, które dały gotowe reklamy (nieudane, zatrzymane i odłożone pomijamy), najstarsza pierwsza.
 const groups=new Map<string,Group>();
 for(const w of works){
  // „Własne” z obrazem kraje dostają jako tłumaczenia ulubionych, nie od zera.
  if(w.market_id!==main||!rootMarketWork(w.stage,w.options)||w.stage==='own'&&translatedOwnWork(w.options?.own))continue;
  const {key,exact}=workKey(w,byId),g=groups.get(key);
  if(!g){groups.set(key,{key,exact,stage:w.stage,first:w,source:w,label:workLabel(w)});continue;}
  if(w.useful&&(!g.source.useful||w.created_at>=g.source.created_at))g.source=w;
 }
 const [sources,members]=await Promise.all([translationSources(productId,main),copyMembers(productId)]);
 const targets=autoFillEnabled()?markets.filter(m=>m.id!==main&&m.auto_fill&&!!marketProfile(m.id)).map(m=>m.id):[];
 const {items}=await translationItems(productId,{main,targets,sources});
 const copySourceList=await copySources(productId,main,members);
 const {items:copies}=await copyItems(productId,{main,targets,members,sources:copySourceList});
 return {productId,main,markets,works,byId,groups:[...groups.values()].filter(g=>g.source.useful),
  fills:new Map(fills.map(f=>[`${f.market_id}|${f.work_key}`,{...f,next_attempt_at:f.next_attempt_at?new Date(f.next_attempt_at):null}])),unresolved,sources,translations:items,copySources:copySourceList,copies};
}
/** Praca kraju odpowiadająca pracy rynku głównego: ten sam klucz albo identyfikator (rozdział nowej pracy, uzupełnianie, nowa wersja). */
function counterparts(ctx:Context,g:Group,marketId:string){
 const id=counterpartId(g,marketId);
 return ctx.works.filter(w=>{
  if(w.market_id!==marketId||w.stage!==g.stage||!rootMarketWork(w.stage,w.options))return false;
  const ids=idsOf(w,ctx.byId);if(ids.includes(g.key)||ids.includes(id))return true;
  // Kraje jednej pracy rozdzielonej przed zapisem market_group (rynek główny inny niż Polska): to samo kliknięcie.
  return !g.exact&&!w.options?.market_group&&jobOf(w)===jobOf(g.first)&&Math.abs(w.created_at.getTime()-g.first.created_at.getTime())<=SIBLING_MS;
 });
}
function workState(ctx:Context,g:Group,marketId:string,now=new Date()):FillWork{
 const base={key:g.key,stage:g.stage,label:g.label},mine=counterparts(ctx,g,marketId),latest=mine[mine.length-1];
 const useful=mine.filter(w=>w.useful).pop();
 if(useful)return {...base,state:'done',reason:null,session_id:useful.id};
 const going=mine.find(w=>w.active||w.retrying);
 if(going)return {...base,state:'working',reason:null,session_id:going.id};
 if(latest)return {...base,state:'stopped',reason:latest.status==='completed'?'Zakończona bez gotowych reklam.':`Praca ${STATUS_LABELS[latest.status]??latest.status} — wznów ją w zakładce Reklamy (kraj ${marketName(marketId)}).`,session_id:latest.id};
 const f=ctx.fills.get(`${marketId}|${g.key}`);
 if(f?.state==='refused')return {...base,state:'refused',reason:f.reason,session_id:null};
 if(f?.state==='waiting'&&f.next_attempt_at&&f.next_attempt_at>now)return {...base,state:'waiting',reason:f.reason,session_id:null};
 return {...base,state:'missing',reason:null,session_id:null};
}
const STATUS_LABELS:Record<string,string>={failed:'nie udała się',interrupted:'została przerwana',blocked:'jest wstrzymana',cancelled:'została zatrzymana',partial:'skończyła się częściowo'};
const busy=(ctx:Context,marketId:string,stage:Stage)=>ctx.unresolved.has(`${marketId}|${stage}`)
 ||ctx.works.some(w=>w.market_id===marketId&&w.stage===stage&&(w.active||w.retrying));

type Remember={state:FillRow['state'];sessionId?:string|null;reason?:string|null;attempts:number;retryMin?:number};
const remember=(ctx:Context,marketId:string,g:Group,o:Remember)=>saveFill(ctx.productId,marketId,{key:g.key,stage:g.stage,source:g.source.id,request:counterpartId(g,marketId)},o);
/** Tłumaczenie jednej ulubionej kreacji w kraju — ten sam wpis co praca (requested/waiting/refused, próby). */
const rememberTranslation=(ctx:Context,i:TranslationItem,requestId:string,o:Remember)=>saveFill(ctx.productId,i.market_id,{key:i.key,stage:'own',source:i.source.session_id,request:requestId},o);
async function saveFill(productId:string,marketId:string,w:{key:string;stage:Stage;source:string|null;request:string},o:Remember){
 await baza().query(`INSERT INTO product_market_fill(product_id,market_id,work_key,stage,source_session_id,request_id,state,session_id,reason,attempts,next_attempt_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $7='waiting' THEN now()+make_interval(mins=>$11) END)
  ON CONFLICT(product_id,market_id,work_key) DO UPDATE SET stage=EXCLUDED.stage,source_session_id=EXCLUDED.source_session_id,request_id=EXCLUDED.request_id,state=EXCLUDED.state,
   session_id=EXCLUDED.session_id,reason=EXCLUDED.reason,attempts=EXCLUDED.attempts,next_attempt_at=EXCLUDED.next_attempt_at,updated_at=now()`,
  [productId,marketId,w.key,w.stage,w.source,w.request,o.state,o.sessionId??null,o.reason?.slice(0,2000)??null,o.attempts,o.retryMin??RETRY_MIN]);
}
/**
 * Tłumaczenia kraju (etap „Własne”): jedna praca na brakujące ulubione kreacje rynku głównego (do TRANSLATE_BATCH; ulubione dodane
 * w trakcie dobiera ta sama praca). Identyfikator pracy pochodzi od produktu, kraju, numeru kolejnej pracy tłumaczenia i listy
 * kreacji, więc powtórzony takt oddaje tę samą sesję. Błąd zlecenia — jak przy pracy: chwilowy za 2 min, inny za 30 min, po 3 próbach odmowa.
 */
async function startTranslations(ctx:Context,marketId:string,batch:TranslationItem[],out:{started:string[];waiting:string[];refused:string[]}){
 const n=ctx.works.filter(w=>w.market_id===marketId&&jobOf(w)==='translate').length;
 const ids=batch.map(i=>i.source.id);
 const requestId=derivedRequestId(ctx.productId,`translate:${marketId}:${n}:${[...ids].sort().join(',')}`);
 const label=`${ctx.productId.slice(0,8)} ${marketId} tłumaczenia „Własnych” (${batch.length})`;
 const attempts=Math.max(0,...batch.map(i=>ctx.fills.get(`${marketId}|${i.key}`)?.attempts??0));
 try{
  const r=await createStage(ctx.productId,'own',{request_id:requestId,market_id:marketId,own:{job:'translate',source_ids:ids}});
  for(const i of batch)await rememberTranslation(ctx,i,requestId,{state:'requested',sessionId:r.id,attempts:Math.max(1,attempts)});
  out.started.push(label);
  ctx.works.push({id:r.id,stage:'own',request_id:requestId,status:'queued',created_at:new Date(),market_id:marketId,options:{own:{job:'translate',source_ids:ids}},useful:false,active:true,retrying:false,usd:0});
 }catch(e){
  const reason=e instanceof Error?e.message:String(e);
  if(TRANSIENT.test(reason)){for(const i of batch)await rememberTranslation(ctx,i,requestId,{state:'waiting',reason,attempts,retryMin:SHORT_RETRY_MIN});out.waiting.push(label);return;}
  const next=attempts+1,refused=next>=MAX_ATTEMPTS;
  for(const i of batch)await rememberTranslation(ctx,i,requestId,{state:refused?'refused':'waiting',reason,attempts:next});
  (refused?out.refused:out.waiting).push(label);
 }
}

/** Odpowiednik jednej kopii w kraju — ten sam wpis co praca (requested/waiting/refused, próby). */
const rememberCopy=(ctx:Context,i:CopyItem,requestId:string,o:Remember)=>saveFill(ctx.productId,i.market_id,{key:i.key,stage:'creatives',source:i.source.session_id,request:requestId},o);
/**
 * Odpowiedniki kopii w kraju (etap kopii): jedna praca kopii na brakujące ulubione kopie jednej pracy rynku głównego (te same opcje
 * zlecenia — formaty, wskazówki, kolor — ale copy_ad_ids tylko tych reklam, do COPY_BATCH), z kluczem pracy rynku głównego
 * (market_group — serduszko i tożsamość w market-favorites.ts) i znacznikiem COPY_COUNTERPARTS. Identyfikator pochodzi od produktu,
 * kraju, klucza, numeru kolejnej takiej pracy i listy reklam, więc powtórzony takt oddaje tę samą sesję. Błędy — jak przy pracy.
 */
async function startCopies(ctx:Context,marketId:string,missing:CopyItem[],current:Current,out:{started:string[];waiting:string[];refused:string[]}){
 const key=missing[0].source.key,batch=missing.filter(i=>i.source.key===key).slice(0,COPY_BATCH);
 const ads=[...new Set(batch.map(i=>i.source.ad))];
 const n=ctx.works.filter(w=>w.market_id===marketId&&w.stage==='creatives'&&w.options?.copy_counterparts===COPY_COUNTERPARTS&&w.options?.market_group===key).length;
 const requestId=derivedRequestId(ctx.productId,`copies:${marketId}:${key}:${n}:${[...ads].sort().join(',')}`);
 const label=`${ctx.productId.slice(0,8)} ${marketId} kopie ulubionych reklam (${ads.length})`;
 const attempts=Math.max(0,...batch.map(i=>ctx.fills.get(`${marketId}|${i.key}`)?.attempts??0));
 // Opcje pracy rynku głównego, która dała tę kopię (sesja pliku); bez niej — dowolna gotowa praca tego klucza.
 const work=ctx.byId.get(batch[0].source.session_id)??ctx.groups.find(g=>g.key===key)?.source;
 try{
  if(!work)throw new ReplayImpossible(`Pracy kopii rynku głównego dla reklamy ${ads.join(', ')} nie ma już w produkcie — w kraju ${marketName(marketId)} jej nie powtórzymy.`);
  const source={...work,options:{...work.options,copy_ad_ids:ads}};
  const options={...await replayOptions({key,exact:true,stage:'creatives',first:source,source,label},marketId,current),request_id:requestId,copy_counterparts:COPY_COUNTERPARTS};
  const r=await createStage(ctx.productId,'creatives',options);
  for(const i of batch)await rememberCopy(ctx,i,requestId,{state:'requested',sessionId:r.id,attempts:Math.max(1,attempts)});
  out.started.push(label);
  ctx.works.push({id:r.id,stage:'creatives',request_id:requestId,status:'queued',created_at:new Date(),market_id:marketId,options:{market_group:key,copy_ad_ids:options.copy_ad_ids,copy_counterparts:COPY_COUNTERPARTS},useful:false,active:true,retrying:false,usd:0});
 }catch(e){
  const reason=e instanceof Error?e.message:String(e);
  if(e instanceof ReplayImpossible){for(const i of batch)await rememberCopy(ctx,i,requestId,{state:'refused',reason,attempts});out.refused.push(label);return;}
  if(TRANSIENT.test(reason)){for(const i of batch)await rememberCopy(ctx,i,requestId,{state:'waiting',reason,attempts,retryMin:SHORT_RETRY_MIN});out.waiting.push(label);return;}
  const next=attempts+1,refused=next>=MAX_ATTEMPTS;
  for(const i of batch)await rememberCopy(ctx,i,requestId,{state:refused?'refused':'waiting',reason,attempts:next});
  (refused?out.refused:out.waiting).push(label);
 }
}

/**
 * Uzupełnienie krajów jednego produktu (krok workera i zapis krajów w panelu): na każdy kraj z auto_fill bez trwającej pracy kopii
 * i nierozliczonej operacji ruszają odpowiedniki gotowych, ulubionych kopii rynku głównego (createStage z jawnym krajem i stałym
 * identyfikatorem). „Własnych” ten krok nie zleca — robi je fillMarketOwn na polecenie człowieka. Błąd jednej
 * pracy zostaje przy niej (ponowienie za RETRY_MIN, po MAX_ATTEMPTS odmowa z powodem — „Ponów” w panelu) i nie zatrzymuje pozostałych.
 */
export async function fillProduct(productId:string,limit=LIMIT){
 const out={started:[] as string[],waiting:[] as string[],refused:[] as string[]};
 if(!autoFillEnabled()||limit<=0)return out;
 const product=(await baza().query('SELECT deleted_at FROM ai_product_search_results WHERE id=$1',[productId])).rows[0];
 if(!product||product.deleted_at)return out;
 const ctx=await readContext(productId),current=currentFacts(productId);
 for(const market of ctx.markets){
  if(market.id===ctx.main||!market.auto_fill||!marketProfile(market.id))continue;
  if(out.started.length>=limit)return out;
  if(busy(ctx,market.id,'creatives'))continue;
  // Kopie: wyłącznie odpowiedniki gotowych, ulubionych kopii rynku głównego (copy-counterparts.ts) — bez powielania całych prac.
  const missing=ctx.copies.filter(i=>i.market_id===market.id&&i.state==='missing');
  if(missing.length)await startCopies(ctx,market.id,missing,current,out);
 }
 return out;
}
/**
 * „Zrób Własne” przy kraju (człowiek): jedna praca „Własnych” w tym kraju — najpierw tłumaczenia 1:1 brakujących ulubionych kreacji
 * rynku głównego (do TRANSLATE_BATCH), a bez nich najstarsza brakująca praca rynku głównego od zera (np. film). Także praca, która
 * po błędzie czekała na ponowienie (waiting) — kliknięcie jest decyzją. Kolejne prace — kolejne kliknięcie, gdy ta skończy.
 */
export async function fillMarketOwn(productId:string,marketId:string){
 const out={started:[] as string[],waiting:[] as string[],refused:[] as string[]};
 await productOrThrow(productId);
 if(!marketProfile(marketId))throw new MarketFillError(`Nieznany profil rynku: ${marketId}.`);
 // Tłumaczenia odrzucone przez dawną kontrolę tylko za przesunięty ozdobnik — raz od nowa (wracają do kolejki; zleca je ta praca).
 await retryStrictFidelityTranslations(productId);
 const ctx=await readContext(productId),current=currentFacts(productId);
 if(marketId===ctx.main)throw new MarketFillError(`${marketName(marketId)} to rynek główny produktu — „Własne” zlecasz w zakładce Własne.`);
 if(!ctx.markets.some(m=>m.id===marketId))throw new MarketFillError(`${marketName(marketId)} nie jest krajem tego produktu.`);
 if(busy(ctx,marketId,'own'))throw new MarketFillError(`W kraju ${marketName(marketId)} trwa już praca „Własnych” — kolejną zlecisz, gdy skończy.`);
 const startable=(state:FillState)=>state==='missing'||state==='waiting';
 const batch=ctx.translations.filter(i=>i.market_id===marketId&&startable(i.state)).slice(0,TRANSLATE_BATCH);
 if(batch.length){await startTranslations(ctx,marketId,batch,out);return out;}
 const g=ctx.groups.find(x=>x.stage==='own'&&startable(workState(ctx,x,marketId).state));
 if(!g)throw new MarketFillError(`W kraju ${marketName(marketId)} nie brakuje „Własnych” z rynku głównego.`);
 const label=`${productId.slice(0,8)} ${marketId} ${g.label}`,f=ctx.fills.get(`${marketId}|${g.key}`);
 try{
  const r=await createStage(productId,'own',await replayOptions(g,marketId,current));
  await remember(ctx,marketId,g,{state:'requested',sessionId:r.id,attempts:f?.attempts??1});out.started.push(label);
 }catch(e){
  const reason=e instanceof Error?e.message:String(e);
  if(e instanceof ReplayImpossible){await remember(ctx,marketId,g,{state:'refused',reason,attempts:f?.attempts??0});out.refused.push(label);return out;}
  const attempts=(f?.attempts??0)+(TRANSIENT.test(reason)?0:1);
  await remember(ctx,marketId,g,{state:attempts>=MAX_ATTEMPTS?'refused':'waiting',reason,attempts,retryMin:SHORT_RETRY_MIN});(attempts>=MAX_ATTEMPTS?out.refused:out.waiting).push(label);
 }
 return out;
}

/** Krok market_fill workera sprzedaży (commerce-worker.ts, co minutę pod blokadą doradczą): produkty z krajami do uzupełniania. MARKET_AUTO_FILL=off wyłącza. */
export async function marketFillTick(){
 if(!autoFillEnabled())return {skipped:'off'};
 const {rows}=await baza().query(`SELECT pm.product_id FROM product_markets pm JOIN ai_product_search_results p ON p.id=pm.product_id AND p.deleted_at IS NULL
  WHERE pm.auto_fill GROUP BY pm.product_id ORDER BY min(pm.fill_added_at) NULLS FIRST,pm.product_id LIMIT 200`);
 const out={started:[] as string[],waiting:[] as string[],refused:[] as string[]},errors:string[]=[];
 for(const row of rows){
  const left=LIMIT-out.started.length;if(left<=0)break;
  try{const r=await fillProduct(String(row.product_id),left);out.started.push(...r.started);out.waiting.push(...r.waiting);out.refused.push(...r.refused);}
  catch(e){errors.push(`${String(row.product_id).slice(0,8)}: ${e instanceof Error?e.message:String(e)}`);}
 }
 // Błąd jednego produktu nie zatrzymuje pozostałych; krok zgłasza go po przebiegu (commerce_worker_steps → „Wymaga uwagi”).
 if(errors.length)throw new Error(errors.join(' · '));
 return out;
}

export class MarketFillError extends Error {status=409;}
async function productOrThrow(productId:string){
 const p=(await baza().query('SELECT id,deleted_at FROM ai_product_search_results WHERE id=$1',[productId])).rows[0];
 if(!p)throw new MarketFillError('Nie znaleziono produktu.');
 if(p.deleted_at)throw new MarketFillError('Ten produkt jest usunięty. Przywróć go, żeby dodać kraje.');
}
/** „Dodaj kraje”: nowe kraje produktu z uzupełnianiem. Kraj, który produkt już ma, zostaje bez zmian (uzupełnianie włącza „Uzupełnij brakujące”). */
export async function addProductMarkets(productId:string,marketIds:string[]){
 if(!marketIds.length)throw new MarketFillError('Zaznacz co najmniej jeden kraj.');
 if(new Set(marketIds).size!==marketIds.length)throw new MarketFillError('Kraj jest zaznaczony dwa razy.');
 const unknown=marketIds.find(id=>!marketProfile(id));if(unknown)throw new MarketFillError(`Nieznany profil rynku: ${unknown}.`);
 await productOrThrow(productId);
 const {rows}=await baza().query(`INSERT INTO product_markets(product_id,market_id,auto_fill,fill_added_at) SELECT $1,m,true,now() FROM unnest($2::text[]) WITH ORDINALITY AS x(m,i)
  ORDER BY i ON CONFLICT(product_id,market_id) DO NOTHING RETURNING market_id`,[productId,marketIds]);
 return rows.map((r:any)=>String(r.market_id));
}
/** Włączenie albo wyłączenie uzupełniania kraju (wyłączenie nie zatrzymuje prac, które już ruszyły). */
export async function setMarketFill(productId:string,marketId:string,on:boolean){
 // Jak „Dodaj kraje”: nieznany kod kraju (np. xx-XX) nie trafia do product_markets (wyłączenie nieznanego nic nie zmienia).
 if(on&&!marketProfile(marketId))throw new MarketFillError(`Nieznany profil rynku: ${marketId}.`);
 await productOrThrow(productId);
 const ctx=await readContext(productId);
 if(on&&marketId===ctx.main)throw new MarketFillError(`${marketName(marketId)} to rynek główny produktu — z niego uzupełniamy pozostałe kraje.`);
 const r=await baza().query('UPDATE product_markets SET auto_fill=$3,fill_added_at=CASE WHEN $3 THEN COALESCE(fill_added_at,now()) ELSE fill_added_at END WHERE product_id=$1 AND market_id=$2',[productId,marketId,on]);
 if(!r.rowCount){if(!on)return;await baza().query('INSERT INTO product_markets(product_id,market_id,auto_fill,fill_added_at) VALUES($1,$2,true,now()) ON CONFLICT(product_id,market_id) DO UPDATE SET auto_fill=true',[productId,marketId]);}
}
/** „Ponów”: prace kraju, które nie ruszyły (odmowa albo oczekiwanie po błędzie), wracają do kolejki od razu. */
export async function retryMarketFill(productId:string,marketId:string){
 await productOrThrow(productId);
 await baza().query("DELETE FROM product_market_fill WHERE product_id=$1 AND market_id=$2 AND state IN ('waiting','refused')",[productId,marketId]);
 // Tłumaczenia, które nie przeszły kontroli albo stanęły bez pracy, idą od nowa (poprzedni obraz zostaje w wersjach kreacji).
 await resetStoppedTranslations(productId,marketId);
}
/** Usunięcie kraju dodanego przez pomyłkę — tylko, gdy nic dla niego jeszcze nie powstało (reklamy, sklep, kampania). */
export async function removeProductMarket(productId:string,marketId:string){
 await productOrThrow(productId);
 const ctx=await readContext(productId);
 if(marketId===ctx.main)throw new MarketFillError(`${marketName(marketId)} to rynek główny produktu — nie da się go usunąć.`);
 if(!(await unusedMarkets(productId,[marketId])).has(marketId))throw new MarketFillError(`${marketName(marketId)} ma już prace, sklep albo kampanię — nie usuwam kraju. Możesz wyłączyć uzupełnianie.`);
 await baza().query('DELETE FROM product_market_fill WHERE product_id=$1 AND market_id=$2',[productId,marketId]);
 await baza().query('DELETE FROM product_markets WHERE product_id=$1 AND market_id=$2',[productId,marketId]);
}
async function unusedMarkets(productId:string,ids:string[]){
 if(!ids.length)return new Set<string>();
 const {rows}=await baza().query(`SELECT m FROM unnest($2::text[]) AS x(m) WHERE NOT EXISTS(SELECT 1 FROM app_sessions s WHERE s.product_id=$1 AND COALESCE(s.market_id,'${LEGACY_MARKET_ID}')=x.m AND s.stage IN ('creatives','own'))
  AND NOT EXISTS(SELECT 1 FROM store_build_drafts d LEFT JOIN store_build_runs r ON r.draft_id=d.id WHERE d.product_id=$1 AND COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}')=x.m)
  AND NOT EXISTS(SELECT 1 FROM meta_launches l WHERE l.product_id=$1 AND COALESCE(l.market_id,'${LEGACY_MARKET_ID}')=x.m)`,[productId,ids]);
 return new Set(rows.map((r:any)=>String(r.m)));
}

/** Odpowiednik ulubionej kopii jako praca kraju w panelu (liczniki „Reklamy”, powody, „Ponów”). */
const copyWork=(i:CopyItem):FillWork=>({key:i.key,stage:'creatives',label:`Kopia reklamy ${i.source.ad}`,state:i.state,reason:i.reason,session_id:i.session_id});
/** „Własne” kraju, które nie ruszyły (brakujące albo po błędzie czekające na ponowienie), czekają na „Zrób Własne” człowieka. */
const ownManual=(w:FillWork):FillWork=>w.stage==='own'&&(w.state==='missing'||w.state==='waiting')?{...w,state:'manual'}:w;
/** Tłumaczenie ulubionej kreacji jako praca kraju w panelu (liczniki „Reklamy”, powody, „Zrób Własne”). */
const translationWork=(i:TranslationItem):FillWork=>ownManual({key:i.key,stage:'own',label:`Własna ${i.source.numer} (tłumaczenie)`,state:i.state,reason:i.reason,session_id:i.session_id});
/** Dla Ciebie: tylko prawdziwe decyzje — wybór kreacji kraju i „Wznów” po wyczerpaniu prób; publikacja i kampanie są w finale.
 *  resume_store — wersja sklepu kraju po odmowie, wstrzymaniu albo usunięciu (bez ręcznej „Wersji językowej”). */
export type MarketTodo={area:'ads'|'store'|'campaign';text:string;action?:'creatives'|'resume_publish'|'resume_campaign'|'resume_store'};
/**
 * Kraje produktu dla panelu (GET /api/products/:id/markets): rynek główny (źródło uzupełniania), każdy kraj ze stanem prac reklam,
 * wersji sklepu i kampanii, z tym, co zostaje dla człowieka (wybór kreacji, „Ponów”/„Wznów” po wyczerpaniu prób), finał produktu
 * („Opublikuj sklep”, „Uruchom kampanię”), kraje do dodania i szacunek kosztu na kraj. Czytany tylko przy otwartej liście krajów.
 */
export async function productMarketView(productId:string){
 const ctx=await readContext(productId);
 const [finale,unused]=await Promise.all([
  finaleView(productId).catch(e=>{console.error('[market-fill] finale',productId,e instanceof Error?e.message:e);return null;}),
  unusedMarkets(productId,ctx.markets.map(m=>m.id)),
 ]);
 const versions=finale?.publish.versions??null;
 const now=new Date(),count=(stage:Stage)=>ctx.groups.filter(g=>g.stage===stage).length;
 // Kraj: prace „Własnych” od zera (film), tłumaczenia ulubionych „Własnych” i odpowiedniki ulubionych kopii (nie całe prace kopii).
 const markets=ctx.markets.map(m=>{
  const main=m.id===ctx.main,works=main?[]:[...ctx.groups.filter(g=>g.stage!=='creatives').map(g=>ownManual(workState(ctx,g,m.id,now))),...ctx.translations.filter(i=>i.market_id===m.id).map(translationWork),
   ...ctx.copies.filter(i=>i.market_id===m.id).map(copyWork)];
  const n=(s:FillState)=>works.filter(w=>w.state===s).length;
  const version=versions?.find(v=>v.market_id===m.id)??null;
  const store=version?{state:version.state,reason:version.reason,url:version.url,live:version.live}:{state:null,reason:finale?.publish.waiting??null,url:null,live:false};
  const c=finale?.campaign.markets.find(x=>x.market_id===m.id);
  // Ruszyła, ale teraz nie działa (automat, pauza, odrzucone reklamy — campaign-state.ts): faktyczny stan zamiast „Ruszyła”.
  const campaign:{state:CampaignState|'none';reason:string|null;at:string|null;delivery?:{state:string;label:string;tone:string;note:string|null;running:boolean}|null}=c?{state:c.state,reason:c.reason,at:c.at,
   delivery:c.delivery?{state:c.delivery.state,label:c.delivery.label,tone:c.delivery.tone,note:c.delivery.note,running:c.delivery.running}:null}:{state:'none',reason:null,at:null};
  const ads={total:main?ctx.groups.length+ctx.sources.length:works.length,done:main?ctx.groups.length+ctx.sources.length:n('done'),working:n('working'),missing:n('missing'),waiting:n('waiting'),refused:n('refused'),stopped:n('stopped'),manual:n('manual'),works};
  const todo:MarketTodo[]=[];
  if(ads.refused)todo.push({area:'ads',text:`${ads.refused} ${ads.refused===1?'praca reklam nie ruszyła':'prac reklam nie ruszyło'} — sprawdź powód i kliknij „Ponów”.`});
  if(ads.stopped)todo.push({area:'ads',text:`${ads.stopped} ${ads.stopped===1?'praca reklam stanęła':'prac reklam stanęło'} — wznów w zakładce Reklamy (kraj ${marketName(m.id)}).`});
  if(version&&['blocked','refused','none'].includes(version.state)&&version.reason)todo.push({area:'store',text:`Sklep: ${version.reason}`,...(version.main?{}:{action:'resume_store' as const})});
  const publish=finale?.publish.problems.find(p=>p.market_id===m.id&&p.state==='refused');
  if(publish)todo.push({area:'store',text:`Publikacja nie udała się ${publish.attempts}×: ${publish.reason??'bez powodu'}`,action:'resume_publish'});
  if(campaign.state==='creatives'&&store.live)todo.push({area:'campaign',text:`Wybierz kreacje do kampanii (${marketName(m.id)}) — serduszko przy reklamach.`,action:'creatives'});
  if(campaign.state==='refused')todo.push({area:'campaign',text:`Kampania nie powstała po 3 próbach: ${campaign.reason??'bez powodu'}`,action:'resume_campaign'});
  if(campaign.state==='failed')todo.push({area:'campaign',text:`Kampania nie ruszyła${campaign.reason?`: ${campaign.reason}`:'.'}`});
  return {id:m.id,name:marketName(m.id),main,auto_fill:!main&&m.auto_fill,removable:!main&&unused.has(m.id),store_problem:marketProfile(m.id)?storeSupportProblem(marketProfile(m.id)!):null,ads,store,campaign,todo};
 });
 const ownUsd=ctx.groups.filter(g=>g.stage!=='creatives').reduce((sum,g)=>sum+g.source.usd,0),copyUsd=ctx.copySources.reduce((sum,c)=>sum+c.usd,0);
 return {product_id:productId,main:ctx.main,auto:autoFillEnabled(),finale,markets,
  available:MARKET_PROFILES.filter(p=>!ctx.markets.some(m=>m.id===p.id)).map(p=>({id:p.id,name:marketName(p.id),store_problem:storeSupportProblem(p)})),
  // Szacunek na jeden nowy kraj: ulubione gotowe kopie, które ruszą same (kopia tej samej reklamy w języku kraju; usd — koszt ich
  // filmów jak w rynku głównym, obrazy z abonamentu), oraz „Własne” na Twoje polecenie: prace od zera (film; own_usd — ich koszt
  // w rynku głównym) i ulubione do tłumaczenia 1:1 (obraz GPT Image i dwa zapytania modelu w limitach AI, bez kosztu w USD).
  estimate:{creatives:ctx.copySources.length,own:count('own'),translations:ctx.sources.length,usd:Math.round(copyUsd*100)/100,own_usd:Math.round(ownUsd*100)/100}};
}
