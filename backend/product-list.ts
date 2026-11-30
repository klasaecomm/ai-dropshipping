import {baza} from './db';
import {STAGES} from './types';
import {LEGACY_MARKET_ID,marketProfile,marketSql} from './markets';
import {DISMISSED_MESSAGE} from './workflow';
import {mergeSavedInternet,sameInternetSource} from './saved-internet-ads';
import {researchOutdated} from './research-source';
import {settleAds,withOperatorEdits} from '../shared/competitor';

/**
 * Etapy na liście produktów (pełna lista ważyła 3,3 MB, liczyła się ~1–2 s
 * i szła co 10 s). Wszystkie produkty w trzech zapytaniach zamiast pięciu na produkt, a z wyników etapów tylko pola, z których
 * lista liczy ścieżkę, stan, następny krok i naszą markę (frontend/src/lib/pipeline.ts, components/next-step.tsx, common.tsx).
 * Pełne wyniki etapów daje /api/products/:id (getStages). Nowe pole czytane przez listę trzeba dopisać w LIST_RESULT.
 * Oferta dostawcy niesie stan dostępności (offer_refresh: status, powód, rozstrzygający wynik; bez odświeżenia — stan SKU i data
 * wyboru) do ścieżki i następnego kroku (shared/offer-availability offerState), bez opisów i list wariantów (tylko liczba innych wariantów z towarem).
 */
const array=(col:string)=>`CASE WHEN jsonb_typeof(${col})='array' THEN ${col} ELSE '[]'::jsonb END`;
export const LIST_RESULT=(col:string)=>`CASE WHEN jsonb_typeof(${col})='object' THEN jsonb_strip_nulls(jsonb_build_object(
 'selected_product',CASE WHEN jsonb_typeof(${col}->'selected_product')='object' THEN jsonb_build_object('ready',${col}->'selected_product'->'ready',
  'offer_refresh',CASE WHEN jsonb_typeof(${col}->'selected_product'->'offer_refresh')='object' THEN jsonb_build_object('at',${col}->'selected_product'->'offer_refresh'->'at',
   'status',${col}->'selected_product'->'offer_refresh'->'status','reason',${col}->'selected_product'->'offer_refresh'->'reason','error',CASE WHEN ${col}->'selected_product'->'offer_refresh' ? 'error' THEN to_jsonb(true) END,
   'others_in_stock',(SELECT count(*) FROM jsonb_array_elements(${array(`${col}->'selected_product'->'offer_refresh'->'variants'`)}) v WHERE v->>'sku_id' IS DISTINCT FROM ${col}->'selected_product'->>'sku_id' AND v->>'saleable' IS DISTINCT FROM 'false' AND v->>'stock' IS DISTINCT FROM '0'),
   'confirmed',CASE WHEN jsonb_typeof(${col}->'selected_product'->'offer_refresh'->'confirmed')='object' THEN jsonb_build_object('status',${col}->'selected_product'->'offer_refresh'->'confirmed'->'status','reason',${col}->'selected_product'->'offer_refresh'->'confirmed'->'reason') END) END,
  'variant',CASE WHEN ${col}->'selected_product'->'offer_refresh' IS NULL AND jsonb_typeof(${col}->'selected_product'->'variant')='object' THEN jsonb_build_object('saleable',${col}->'selected_product'->'variant'->'saleable','stock',${col}->'selected_product'->'variant'->'stock') END,
  'checked_at',CASE WHEN ${col}->'selected_product'->'offer_refresh' IS NULL THEN ${col}->'selected_product'->'checked_at' END) END,
 'approval',CASE WHEN jsonb_typeof(${col}->'approval')='object' THEN jsonb_build_object('status',${col}->'approval'->'status') END,
 'name',${col}->'name','logo_asset_id',${col}->'logo_asset_id','palette',${col}->'palette',
 'creative_flow',${col}->'creative_flow','missing_requirements',${col}->'missing_requirements',
 'brand_candidates',(SELECT jsonb_agg(jsonb_build_object('id',c->'id','name',c->'name','domains',c->'domains')) FROM jsonb_array_elements(${array(`${col}->'brand_candidates'`)}) c),
 'brand_query',${col}->'brand_query','auto_search',${col}->'auto_search',
 'ads',(SELECT jsonb_agg(jsonb_build_object('id',a->'id','source',a->'source')) FROM jsonb_array_elements(${array(`${col}->'ads'`)}) a),
 'creatives',(SELECT jsonb_agg('{}'::jsonb) FROM jsonb_array_elements(${array(`${col}->'creatives'`)})),
 'internet',CASE WHEN jsonb_typeof(${col}->'internet')='object' THEN jsonb_build_object('items',(SELECT jsonb_agg('{}'::jsonb) FROM jsonb_array_elements(${array(`${col}->'internet'->'items'`)}))) END
)) ELSE ${col} END`;
const STATE='id,product_id,stage,status,message,updated_at,next_auto_retry_at,auto_retries,auto_recovery';
const grouped=(rows:any[])=>{const map=new Map<string,any[]>();for(const row of rows){const key=String(row.product_id);map.set(key,[...(map.get(key)??[]),row]);}return map;};

/** Stan etapów każdego produktu z listy — te same reguły co getStages (ostatnia sesja rynku, ostatni ukończony wynik,
 *  zapisane wyszukiwanie w internecie, nieaktualny research), bez kosztów i innych pól ekranu produktu. */
export async function listStages(products:any[],marketId:string=LEGACY_MARKET_ID){
 const ids=products.map(product=>String(product.id));
 const out=new Map<string,any[]>();
 if(!ids.length)return out;
 const scope=`(stage NOT IN ('creatives','own') OR ${marketSql()}=$2)`;
 const [latest,done,saved]=await Promise.all([
  // Najpierw wybór sesji, potem wycinanie pól — baza nie rozpakowuje wyników sesji, które i tak odpadają.
  baza().query(`WITH pick AS (SELECT DISTINCT ON(product_id,stage) id FROM app_sessions
   WHERE product_id=ANY($1::uuid[]) AND ${scope} AND NOT (status='cancelled' AND message IS NOT DISTINCT FROM $3) ORDER BY product_id,stage,created_at DESC)
   SELECT ${STATE},${LIST_RESULT('result')} AS result FROM app_sessions JOIN pick USING(id)`,[ids,marketId,DISMISSED_MESSAGE]),
  // Ostatni UKOŃCZONY wynik etapu; research i dostawca niosą też to, czego potrzebuje researchOutdated.
  baza().query(`WITH pick AS (SELECT DISTINCT ON(product_id,stage) id FROM app_sessions
   WHERE product_id=ANY($1::uuid[]) AND status='completed' AND result IS NOT NULL AND ${scope} ORDER BY product_id,stage,created_at DESC)
   SELECT product_id,stage,id,${LIST_RESULT('result')} AS result,
   CASE WHEN stage='research' THEN jsonb_build_object('product_basis',result->'product_basis','same_product_as',result->'same_product_as','supplier_materials',result->'supplier_materials') END AS research_basis,
   CASE WHEN stage='research' THEN input->'previous'->'supplier'->'selected_product' END AS supplier_used,
   CASE WHEN stage='supplier' THEN result->'selected_product' END AS selected_product
   FROM app_sessions JOIN pick USING(id)`,[ids,marketId]),
  // Zapisane wyszukiwanie reklam w internecie (savedInternetSession): najnowsza sesja z materiałami tej samej marki.
  baza().query(`SELECT ${STATE},input->'product' AS source_product,${LIST_RESULT('result')} AS result FROM app_sessions
   WHERE product_id=ANY($1::uuid[]) AND stage='ads' AND result->'internet'->'items' IS NOT NULL ORDER BY created_at DESC`,[ids]),
 ]);
 const latestBy=grouped(latest.rows),doneBy=grouped(done.rows),savedBy=grouped(saved.rows);
 for(const product of products){
  const id=String(product.id),rows=latestBy.get(id)??[],finished=doneBy.get(id)??[];
  const savedWeb=(savedBy.get(id)??[]).find(row=>row.result?.internet?.items?.length&&sameInternetSource(row.source_product,product));
  const research=finished.find(row=>row.stage==='research');
  const outdated=research?researchOutdated(research.supplier_used,finished.find(row=>row.stage==='supplier')?.selected_product,research.research_basis):null;
  out.set(id,STAGES.map(key=>{
   const last=rows.find(row=>row.stage===key);
   const s=key==='ads'&&savedWeb&&['queued','running'].includes(savedWeb.status)?savedWeb:last;
   const c=finished.find(row=>row.stage===key);
   // Materiały operatorki i odrzucone reklamy jak w getStages (shared/competitor.ts withOperatorEdits).
   const edit=(r:any)=>key==='ads'?withOperatorEdits(r,product.evidence):r;
   const completed=c&&c.id!==s?.id?{completed_session_id:c.id,completed_result:edit(c.result)}:{};
   // Reklamy ze wszystkich źródeł oceniane jak w getStages (settleAds).
   const ads=key==='ads'&&s?settleAds(s.status,edit(mergeSavedInternet(s.result,savedWeb?.result))):null;
   return s?{key,status:ads?ads.status:s.status,session_id:s.id,result:ads?ads.result:edit(s.result),message:s.message,updated_at:s.updated_at,
    next_auto_retry_at:s.next_auto_retry_at??null,auto_retries:Number(s.auto_retries??0),auto_recovery:s.auto_recovery??null,...completed,...(key==='research'&&outdated?{outdated}:{})}:key==='ads'&&edit(null)?{key,status:'idle',result:edit(null)}:{key,status:'idle'};
  }));
 }
 return out;
}

/** Stan kraju produktu: working — kopie albo Własne tego rynku trwają (także zaplanowane ponowienie albo czekanie na kredyty),
 *  error — ostatnia sesja etapu rynkowego stanęła (bez odrzuconych przez operatorkę), done — są gotowe kreacje tego rynku.
 *  Tak samo jak ścieżka produktu (pipeline.ts STUCK): częściowy wynik nie jest błędem, a częściowe kopie z kreacjami są gotowe
 *  (inaczej „partial” kopii daje czerwoną flagę przy zielonej ścieżce). */
export type ProductMarketState='working'|'error'|'done'|'idle';
/** Sklep tego kraju (wersje językowe): live — opublikowany, publish — czeka na „Opublikuj”, working — buduje albo tłumaczy
 *  się, blocked — wstrzymany; bez pola — kraj nie ma sklepu. */
export type ProductMarketStore='live'|'publish'|'working'|'blocked';
export type ProductMarket={id:string;country:string;state:ProductMarketState;store?:ProductMarketStore};
/**
 * Kraje produktu z flagami: product_markets plus
 * rynki z pracą kopii i Własnych (prace sprzed tabeli), w kolejności dodania, ze streszczeniem pracy rynku i stanem sklepu tego
 * kraju (pełna budowa rynku, także wersja językowa — opublikowana przed najnowszą). Wszystkie produkty listy jednym zapytaniem —
 * najpierw ostatnia sesja etapu i rynku (DISTINCT ON), bez rozpakowywania wyników sesji.
 */
const STORE_MARKET=`COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}')`;
export async function productMarkets(productIds:string[]){
 const out=new Map<string,ProductMarket[]>();
 if(!productIds.length)return out;
 const {rows}=await baza().query(`WITH last AS (SELECT DISTINCT ON(product_id,stage,${marketSql()}) product_id,${marketSql()} AS market_id,status,next_auto_retry_at,provider_retry_at,created_at,auto_recovery->>'klasa' AS klasa
   FROM app_sessions WHERE product_id=ANY($1::uuid[]) AND stage IN ('creatives','own') AND NOT (status='cancelled' AND message IS NOT DISTINCT FROM $2)
   ORDER BY product_id,stage,${marketSql()},created_at DESC),
  pm AS (SELECT product_id,market_id,min(at) AS at FROM (SELECT product_id,market_id,added_at AS at FROM product_markets WHERE product_id=ANY($1::uuid[])
   UNION ALL SELECT product_id,market_id,created_at FROM last) x GROUP BY product_id,market_id),
  work AS (SELECT product_id,market_id,bool_or(status IN ('queued','running') OR next_auto_retry_at IS NOT NULL OR provider_retry_at IS NOT NULL) AS working,
   bool_or(status IN ('failed','interrupted','blocked') AND next_auto_retry_at IS NULL AND provider_retry_at IS NULL AND klasa IS DISTINCT FROM 'superseded') AS failed FROM last GROUP BY product_id,market_id),
  ready AS (SELECT product_id,${marketSql()} AS market_id FROM own_creatives WHERE product_id=ANY($1::uuid[]) AND status='done' AND asset_id IS NOT NULL
   UNION SELECT product_id,${marketSql()} FROM app_sessions WHERE product_id=ANY($1::uuid[]) AND stage='creatives' AND status IN ('completed','partial')
    AND jsonb_typeof(result->'creatives')='array' AND jsonb_array_length(result->'creatives')>0),
  shop AS (SELECT DISTINCT ON (d.product_id,${STORE_MARKET}) d.product_id,${STORE_MARKET} AS market_id,
    CASE WHEN r.published_hash IS NOT NULL THEN 'live' WHEN r.status IN ('awaiting_publish','publishing') THEN 'publish' WHEN r.status IN ('blocked','failed') THEN 'blocked' ELSE 'working' END AS store
   FROM store_build_drafts d JOIN store_build_runs r ON r.draft_id=d.id WHERE d.source='ai' AND d.product_id=ANY($1::uuid[]) AND r.build_mode='full' AND r.deleted_at IS NULL
   ORDER BY d.product_id,${STORE_MARKET},(r.published_hash IS NOT NULL) DESC,r.created_at DESC)
  SELECT pm.product_id,pm.market_id,COALESCE(w.working,false) AS working,COALESCE(w.failed,false) AS failed,EXISTS(SELECT 1 FROM ready r WHERE r.product_id=pm.product_id AND r.market_id=pm.market_id) AS ready,sh.store
  FROM pm LEFT JOIN work w USING(product_id,market_id) LEFT JOIN shop sh USING(product_id,market_id) ORDER BY pm.product_id,pm.at,pm.market_id`,[productIds,DISMISSED_MESSAGE]);
 for(const row of rows){
  const key=String(row.product_id),state:ProductMarketState=row.working?'working':row.failed?'error':row.ready?'done':'idle';
  out.set(key,[...(out.get(key)??[]),{id:row.market_id,country:marketProfile(row.market_id)?.country??String(row.market_id).slice(-2),state,...(row.store?{store:row.store as ProductMarketStore}:{})}]);
 }
 return out;
}
