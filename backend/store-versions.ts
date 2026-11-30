import {randomUUID} from 'node:crypto';
import {baza} from './db';
import {env} from './commerce-stripe';
import {derivedRequestId} from './research-chain';
import {LEGACY_MARKET_ID,MARKET_PROFILES,marketProfile,storeSupportProblem,type MarketProfile} from './markets';
import * as shipping from './market-shipping';
import {DELIVERY_ACCEPT_MAX_DAYS,deliveryRuleProblem} from './delivery-rule';
import {requestStoreTranslation,TranslationRefused} from './store-translation';

// Wersje językowe sklepu na kraje produktu. Gdy sklep główny produktu (korzeń kupionej domeny) przejdzie odbiór sprzedaży, krok store_translations
// workera sprzedaży sam zleca wersję językową (store-translation.ts) dla każdego kraju produktu (product_markets) innego niż rynek
// sklepu głównego, który ma obsługę sklepu, maili i ceny. Raz na sklep i rynek: request_id = derivedRequestId(sklep,'translate:'+rynek),
// a wynik zostaje w store_translation_auto (zlecona / odmowa z powodem / czeka na wycenę dostawy). Publikacja: jedno „Opublikuj” —
// zgoda na publikację całego produktu (product-finale.ts, jeden przycisk), po której gotowe wersje
// publikują się same. Odmowę, wstrzymaną albo usuniętą wersję wznawia „Wznów” przy kraju (resumeStoreVersion).
const RETRY_MIN=30,LIMIT=10;
export const autoTranslateEnabled=()=>env('STORE_AUTO_TRANSLATE')!=='off';
/** Stały klucz zlecenia wersji: ponowiony takt, restart i drugi pod oddają tę samą budowę. */
export const translationRequestId=(sourceBuildId:string,marketId:string)=>derivedRequestId(sourceBuildId,`translate:${marketId}`);

// Sklep główny produktu: pełna budowa z kupioną domeną, która nie jest wersją językową ani trasą na cudzej domenie (korzeń domeny);
// opublikowany przed czekającym na „Opublikuj”, potem najświeższy zakup domeny. Ta sama definicja dla workera i panelu.
const MAIN_STORE=`SELECT DISTINCT ON (d.product_id) d.product_id,r.id,r.status,r.sale_stage,r.edit_mode,r.candidate_hash,r.published_hash,r.live_url,r.error,
  COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id,l.domain,${publishable('r')} AS publishable
 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id JOIN store_launches l ON l.build_id=r.id AND l.purchased_at IS NOT NULL AND l.domain IS NOT NULL
 WHERE d.source=$1 AND r.build_mode='full' AND r.translation_of IS NULL AND r.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM store_market_routes m WHERE m.build_id=r.id)`;
const MAIN_ORDER='ORDER BY d.product_id,(r.published_hash IS NOT NULL) DESC,l.purchased_at DESC';
/** Rynek sklepu głównego produktów (ten sam wybór co panel i worker wersji) — rynek główny produktu dla uzupełniania krajów. */
export async function mainStoreMarkets(productIds:string[]):Promise<Map<string,string>>{
 if(!productIds.length)return new Map();
 const {rows}=await baza().query(`${MAIN_STORE} AND d.product_id=ANY($2::uuid[]) ${MAIN_ORDER}`,['ai',productIds]);
 return new Map(rows.map((r:any)=>[String(r.product_id),String(r.market_id)]));
}
/** Gotowa do „Opublikuj”: zaliczony odbiór z zakupem testowym i cena zatwierdzona (PL) albo z przelicznika rynku (store-sale.ts approvePublish). */
function publishable(r:string){return `(${r}.status='awaiting_publish' AND ${r}.report->>'passed'='true' AND (jsonb_typeof(${r}.offer->'manual_price')='object' OR jsonb_typeof(${r}.offer->'offer'->'market')='object'))`;}
/** Ten sam warunek co canTranslateStore: sklep po zaliczonym odbiorze sprzedaży, bez trwającej poprawki. */
const mainReady=(m:any)=>['ready','awaiting_publish'].includes(m.status)&&m.sale_stage==='sale'&&!m.edit_mode&&!!m.candidate_hash;
const supported=()=>MARKET_PROFILES.filter(m=>!storeSupportProblem(m));
/** Zgoda na publikację całego produktu („Opublikuj sklep”, product-finale.ts): kto i kiedy; null — brak albo cofnięta. */
export async function publishConsent(productId:string):Promise<{at:string;by:string}|null>{
 const r=(await baza().query('SELECT approved_at,approved_by FROM product_publish_consent WHERE product_id=$1 AND revoked_at IS NULL',[productId])).rows[0];
 return r?{at:new Date(r.approved_at).toISOString(),by:String(r.approved_by)}:null;
}

/** Dostawa do kraju przed zleceniem (bez kosztu, wycena AliExpress zapamiętana na dobę — budowa wersji użyje tej samej):
 *  brak trasy, brak terminu w dniach albo dostawa ponad 90 dni to odmowa z powodem (termin ponad 14 dni już nie —
 *  wersja kraju podaje wtedy prawdziwy termin), chwilowy brak wyceny — ponowienie za RETRY_MIN. */
async function deliveryCheck(productId:string,market:MarketProfile):Promise<{refused?:string;wait?:string}>{
 const selected=(await baza().query("SELECT result->'selected_product' AS selected FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY (result->'selected_product'->>'ready'='true') DESC NULLS LAST,created_at DESC LIMIT 1",[productId])).rows[0]?.selected;
 if(selected?.ready!==true)return {wait:'Czeka na wybrany produkt AliExpress w zakładce AliExpress.'};
 let quote:shipping.MarketQuote;
 try{quote=await shipping.marketQuote(productId,selected,market.country);}catch(e){return {wait:`Brak wyceny dostawy do kraju ${market.country}: ${e instanceof Error?e.message:String(e)}`};}
 if(quote.status==='failed')return {wait:`Oczekiwanie na wycenę AliExpress dla kraju ${market.country}: ${quote.error}`};
 if(quote.status!=='ok')return {refused:`Sprzedaż na rynek ${market.pl.kraj} jest niemożliwa: ${quote.error}`};
 const rule=deliveryRuleProblem({max_days:quote.shipping?.max_days??null},market.country);
 return rule?{refused:`Sprzedaż na rynek ${market.pl.kraj} jest niemożliwa: ${rule}`}:{};
}
async function remember(c:{source_id:string;market_id:string},o:{requestId:string;state:'requested'|'refused'|'waiting';buildId?:string|null;reason?:string|null}){
 await baza().query(`INSERT INTO store_translation_auto(source_build_id,market_id,request_id,state,build_id,reason,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $4='waiting' THEN now()+make_interval(mins=>$7) END)
  ON CONFLICT(source_build_id,market_id) DO UPDATE SET state=EXCLUDED.state,build_id=EXCLUDED.build_id,reason=EXCLUDED.reason,next_attempt_at=EXCLUDED.next_attempt_at,attempts=store_translation_auto.attempts+1,updated_at=now()`,
  [c.source_id,c.market_id,o.requestId,o.state,o.buildId??null,o.reason?.slice(0,2000)??null,RETRY_MIN]);
}

/** Dawny powód odmowy na zasadzie 14 dni: „Dostawa AliExpress do kraju X trwa do N dni, a zasada sklepu to „…””.
 *  Nowy kod go nie zapisuje (deliveryRuleProblem mówi o 90 dniach), więc rozpoznaje wyłącznie wpisy sprzed decyzji. */
const OLD_RULE_REFUSAL='Dostawa AliExpress do kraju [A-Z]{2} trwa do ([0-9]{1,4}) dni, a zasada sklepu to';
/**
 * Jednorazowe ponowienie po zmianie granicy terminu z 14 na 90 dni: wersje krajów odrzucone
 * wyłącznie przez dawną zasadę 14 dni (store_translation_auto refused z OLD_RULE_REFUSAL i N ≤ 90) wracają do „czeka” z terminem
 * teraz — ten sam takt ocenia je od nowa (wycena kraju, zlecenie z tym samym request_id); budowy zablokowane tym samym powodem wracają
 * do kolejki (przed pierwszym krokiem — queued, po zatwierdzonej publikacji z zaliczonym odbiorem — publishing; najwyżej jedna na szkic
 * i nie obok aktywnej budowy tego szkicu, store_build_active_draft). W kodzie, nie
 * w schema.sql: stary pod w trakcie wdrożenia może zapisać dawny powód jeszcze raz, a kolejny takt nowego go ponowi. Idempotentnie:
 * po ponownej ocenie powodu już nie ma (zlecone, odmowa z nowym powodem albo czeka), więc wpis nie wraca drugi raz.
 */
export async function retryOldDeliveryRule(){
 const translations=await baza().query(`UPDATE store_translation_auto SET state='waiting',reason=NULL,next_attempt_at=now(),updated_at=now()
  WHERE state='refused' AND (substring(reason from '${OLD_RULE_REFUSAL}'))::int<=$1 RETURNING market_id`,[DELIVERY_ACCEPT_MAX_DAYS]);
 const builds=await baza().query(`WITH pick AS (SELECT DISTINCT ON (r.draft_id) r.id FROM store_build_runs r
   WHERE r.status='blocked' AND r.deleted_at IS NULL AND (substring(r.error from '${OLD_RULE_REFUSAL}'))::int<=$1
    AND ((r.publish_approved_at IS NOT NULL AND r.report->>'passed'='true') OR NOT EXISTS(SELECT 1 FROM store_build_steps s WHERE s.build_id=r.id AND s.revision=r.revision))
    AND NOT EXISTS(SELECT 1 FROM store_build_runs a WHERE a.draft_id=r.draft_id AND a.id<>r.id AND a.status NOT IN ('ready','blocked','failed'))
   ORDER BY r.draft_id,r.updated_at DESC)
  UPDATE store_build_runs r SET status=CASE WHEN r.publish_approved_at IS NOT NULL AND r.report->>'passed'='true' THEN 'publishing' ELSE 'queued' END,error=NULL,updated_at=now()
  FROM pick WHERE r.id=pick.id RETURNING r.id`,[DELIVERY_ACCEPT_MAX_DAYS]);
 return {translations:translations.rowCount??0,builds:builds.rowCount??0};
}

/**
 * Krok store_translations workera sprzedaży (commerce-worker.ts, co minutę pod blokadą doradczą): kraje produktów ze sklepem głównym
 * gotowym do sprzedaży, bez wersji na tej domenie i bez zapisu w store_translation_auto (poza „czeka” po terminie). Rynek główny,
 * kraje bez obsługi sklepu i ścieżki z istniejącą wersją (także ręczną, wstrzymaną albo usuniętą) pomija. Odmowa zostaje przy rynku
 * i nie wraca co takt; kolejną wersję tego kraju zleca człowiek przez „Wznów” przy kraju (resumeStoreVersion). STORE_AUTO_TRANSLATE=off wyłącza.
 */
export async function storeTranslationTick(){
 // Błąd ponowienia (np. wyścig z drugim podem) nie zatrzymuje taktu; kolejny takt ponowi.
 const retried=await retryOldDeliveryRule().catch(e=>{console.error('[store-translations] ponowienie po zasadzie 14 dni',e instanceof Error?e.message:e);return {translations:0,builds:0};});
 if(retried.translations||retried.builds)console.log('[store-translations] ponowienie po zasadzie 14 dni',retried);
 if(!autoTranslateEnabled())return {skipped:'off'};
 const markets=supported();
 const {rows}=await baza().query(`WITH main AS (${MAIN_STORE} ${MAIN_ORDER})
  SELECT main.id AS source_id,main.product_id,main.domain,pm.market_id FROM main
   JOIN product_markets pm ON pm.product_id=main.product_id JOIN ai_product_search_results p ON p.id=main.product_id AND p.deleted_at IS NULL
   JOIN unnest($2::text[],$3::text[]) AS mk(id,path) ON mk.id=pm.market_id
  WHERE pm.market_id<>main.market_id AND main.status IN ('ready','awaiting_publish') AND main.sale_stage='sale' AND main.edit_mode IS NULL AND main.candidate_hash IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM store_translation_auto a WHERE a.source_build_id=main.id AND a.market_id=pm.market_id AND (a.state<>'waiting' OR a.next_attempt_at>now()))
   AND NOT EXISTS(SELECT 1 FROM store_market_routes m WHERE m.domain=main.domain AND m.path=mk.path)
  ORDER BY pm.added_at,pm.market_id LIMIT ${LIMIT}`,['ai',markets.map(m=>m.id),markets.map(m=>m.path)]);
 const out={requested:[] as string[],refused:[] as string[],waiting:[] as string[]},errors:string[]=[];
 for(const c of rows){
  const market=marketProfile(c.market_id)!,requestId=translationRequestId(c.source_id,c.market_id),label=`${c.domain}/${market.path}`;
  try{
   const delivery=await deliveryCheck(c.product_id,market);
   if(delivery.wait){await remember(c,{requestId,state:'waiting',reason:delivery.wait});out.waiting.push(label);continue;}
   if(delivery.refused){await remember(c,{requestId,state:'refused',reason:delivery.refused});out.refused.push(label);continue;}
   const r=await requestStoreTranslation('ai',{build_id:c.source_id,product_id:c.product_id,request_id:requestId,market_id:c.market_id});
   await remember(c,{requestId,state:'requested',buildId:r.build.id});out.requested.push(label);
  }catch(e){
   if(e instanceof TranslationRefused){await remember(c,{requestId,state:'refused',reason:e.message});out.refused.push(label);continue;}
   errors.push(`${label}: ${e instanceof Error?e.message:String(e)}`);
  }
 }
 // Błąd jednego kraju nie zatrzymuje pozostałych; krok zgłasza go po przebiegu (commerce_worker_steps → „Wymaga uwagi”).
 if(errors.length)throw new Error(errors.join(' · '));
 return out;
}

export type VersionState='building'|'waiting_source'|'pending'|'waiting'|'translating'|'review'|'awaiting_publish'|'publishing'|'live'|'blocked'|'refused'|'unsupported'|'none';
export type StoreVersion={market_id:string;main:boolean;state:VersionState;reason:string|null;build_id:string|null;url:string|null;live:boolean;auto:boolean};
const buildState=(r:any,translation:boolean):VersionState=>r.status==='ready'?'live':r.status==='awaiting_publish'?'awaiting_publish':r.status==='publishing'?'publishing'
 :r.status==='reviewing'?'review':['blocked','failed'].includes(r.status)?'blocked':translation?'translating':'building';

/**
 * Wersje krajów dla panelu sklepu produktu: sklep główny i każdy kraj produktu ze stanem (czeka na sklep główny, zlecamy, tłumaczy się,
 * odbiór, czeka na publikację, live, wstrzymana, odmowa z powodem, bez obsługi) i adresem https://domena/<ścieżka>/, plus wersje gotowe
 * do „Opublikuj wszystkie gotowe wersje”. Pięć małych zapytań po kluczu produktu i domeny.
 */
export async function storeVersions(source:string,productId:string){
 const [main,countries,consent]=await Promise.all([
  baza().query(`${MAIN_STORE} AND d.product_id=$2 ${MAIN_ORDER}`,[source,productId]).then(r=>r.rows[0]??null),
  baza().query('SELECT market_id FROM product_markets WHERE product_id=$1 ORDER BY added_at,market_id',[productId]).then(r=>r.rows.map((x:any)=>String(x.market_id))).catch(()=>[] as string[]),
  source==='ai'?publishConsent(productId).catch(()=>null):Promise.resolve(null),
 ]);
 const auto=autoTranslateEnabled();
 if(!main)return {source:null,auto,countries,consent,waiting:'Wersje krajów ruszą same, gdy sklep główny przejdzie odbiór sprzedaży z kupioną domeną.',versions:[] as StoreVersion[],publishable:[] as {build_id:string;market_id:string}[]};
 const [routes,rows]=await Promise.all([
  // Najnowsza nieusunięta wersja każdej ścieżki; ścieżka z samymi usuniętymi zostaje zajęta (worker jej ponownie nie zleca).
  baza().query(`SELECT DISTINCT ON (m.path) m.path,r.id,r.status,r.live_url,r.error,r.translation_of,r.deleted_at IS NOT NULL AS removed,COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id,${publishable('r')} AS publishable,
    EXISTS(SELECT 1 FROM store_market_routes o JOIN store_build_runs p ON p.id=o.build_id WHERE o.domain=m.domain AND o.path=m.path AND p.published_hash IS NOT NULL AND p.deleted_at IS NULL) AS live
   FROM store_market_routes m JOIN store_build_runs r ON r.id=m.build_id JOIN store_build_drafts d ON d.id=r.draft_id WHERE m.domain=$1 ORDER BY m.path,(r.deleted_at IS NULL) DESC,r.created_at DESC`,[main.domain]).then(r=>r.rows),
  baza().query('SELECT market_id,state,reason FROM store_translation_auto WHERE source_build_id=$1',[main.id]).then(r=>r.rows),
 ]);
 const byPath=new Map(routes.map((r:any)=>[String(r.path),r])),requested=new Map(rows.map((r:any)=>[String(r.market_id),r]));
 const ready=mainReady(main);
 const waitingSource=ready?null:main.edit_mode?'Czeka na koniec poprawki sklepu głównego.':'Czeka na zaliczony odbiór sprzedaży sklepu głównego.';
 const ids=[...new Set([...countries,...routes.map((r:any)=>String(r.market_id))])].filter(id=>id!==main.market_id);
 const versions:StoreVersion[]=[{market_id:main.market_id,main:true,state:buildState(main,false),reason:['blocked','failed'].includes(main.status)?main.error:null,build_id:main.id,url:`https://${main.domain}/`,live:!!main.published_hash,auto:false}];
 for(const id of ids){
  const profile=marketProfile(id),path=profile?.path??id.toLowerCase(),url=`https://${main.domain}/${path}/`,build=byPath.get(path),row:any=requested.get(id);
  const base={market_id:id,main:false,url,auto:row?.state==='requested'};
  if(build&&!build.removed){versions.push({...base,state:buildState(build,!!build.translation_of),reason:['blocked','failed'].includes(build.status)?build.error:null,build_id:build.id,live:!!build.live});continue;}
  if(build){versions.push({...base,state:'none',reason:'Wersję usunięto.',build_id:null,live:false});continue;}
  const unsupported=profile?storeSupportProblem(profile):`Nieznany rynek ${id}.`;
  const [state,reason]:[VersionState,string|null]=row?.state==='refused'?['refused',row.reason]:row?.state==='waiting'?['waiting',row.reason]
   :unsupported?['unsupported',unsupported]:!ready?['waiting_source',waitingSource]:auto?['pending',null]:['none',null];
  versions.push({...base,state,reason,build_id:null,live:false});
 }
 const publishableRows=[...(main.publishable?[{build_id:main.id,market_id:main.market_id}]:[]),...routes.filter((r:any)=>r.publishable&&!r.removed).map((r:any)=>({build_id:r.id,market_id:r.market_id}))];
 return {source:{build_id:main.id,market_id:main.market_id,domain:main.domain},auto,countries,consent,waiting:waitingSource,versions,publishable:publishableRows};
}

/**
 * „Wznów” wersji kraju w „Kraje produktu” (zamiast ręcznej „Wersji językowej” w panelu sklepu): odmowa automatu bez budowy wraca do oceny w najbliższym takcie (ten sam klucz
 * zlecenia, wycena dostawy od nowa), a wstrzymana, nieudana albo usunięta wersja dostaje od razu nowe zlecenie tłumaczenia sklepu
 * głównego (nowy klucz; requestStoreTranslation — te same warunki i odmowy z powodem). Wersja w toku, gotowa albo live — odmowa.
 */
export async function resumeStoreVersion(productId:string,marketId:string){
 const view=await storeVersions('ai',productId),v=view.versions.find(x=>!x.main&&x.market_id===marketId);
 if(!view.source)throw new TranslationRefused(view.waiting??'Brak sklepu głównego.');
 if(!v)throw new TranslationRefused(`Brak wersji kraju ${marketId} do wznowienia.`);
 if(v.state==='refused'&&!v.build_id){
  await baza().query("UPDATE store_translation_auto SET state='waiting',reason=NULL,next_attempt_at=now(),updated_at=now() WHERE source_build_id=$1 AND market_id=$2 AND state='refused'",[view.source.build_id,marketId]);
  return {market_id:marketId,requested:false,build_id:null as string|null};
 }
 if(!['blocked','none'].includes(v.state))throw new TranslationRefused('Ta wersja nie czeka na wznowienie.');
 const r=await requestStoreTranslation('ai',{build_id:view.source.build_id,product_id:productId,market_id:marketId,request_id:randomUUID()});
 return {market_id:marketId,requested:true,build_id:String(r.build.id) as string|null};
}
