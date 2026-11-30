import {baza} from './db';
import {metaBff} from './commerce-meta';
import {META_ID,parseHierarchy,type AdNode,type Node} from './meta-ads';
import {storeOfferUnavailable} from './supplier-availability';
import {campaignDelivery,delivery,type AutostopMark,type CampaignDelivery,type Delivery} from '../shared/campaign-delivery';
// Faktyczny stan kampanii z panelu w bazie (shared/campaign-delivery.ts).
// Ekran Kampanie i panel produktu liczą stan z odczytu Meta i od razu go zapisują; krok workera campaign_state odświeża kampanie
// z panelu co STATE_EVERY_MS, a pauza/wznowienie (operator, automat, start) — od razu tę jedną. Krok „Kampania” produktu i „Wymaga
// uwagi” czytają tylko bazę.
type Row=Record<string,any>;
export const STATE_EVERY_MS=3*60_000;
/** Jeden odczyt hierarchii najwyżej READ_TIMEOUT_MS, po READ_PARALLEL naraz; krok najwyżej TICK_BUDGET_MS — reszta (najdawniej
 *  sprawdzone pierwsze) w kolejnym przebiegu, a kroki workera po nim nie czekają minutami na niedostępny BFF. */
const READ_TIMEOUT_MS=15_000,READ_PARALLEL=4,TICK_BUDGET_MS=45_000;
const bff=(accountId:string)=>`/bff/meta/accounts/${accountId}`;

/** Zestawy wstrzymane przez automat (paused_at w meta_autostop_adsets) i powód jego ostatniej pauzy — z widoku campaignAppView. */
export function autostopMarks(app:Row|null|undefined):Record<string,AutostopMark>{
 const out:Record<string,AutostopMark>={};
 for(const [id,s] of Object.entries((app?.adSets??{}) as Record<string,Row>)){
  if(!s?.pausedAt)continue;
  const last=(app?.decisions??[]).find((d:Row)=>d.adSetId===id&&d.action==='pause'&&d.result==='paused');
  out[id]={paused:true,reason:last?.reason??null};
 }
 return out;
}
/** Kampania z panelu utworzona wstrzymana, która jeszcze nie dostała pierwszego „Wznów” (jak awaitingStart w panelu). */
export const awaitingStart=(app:Row|null|undefined)=>!!app?.launch&&app.launch.status==='completed'&&!app.launch.activate&&!app.launch.startedAt;
/** Stan konta reklamowego w exchange (ACTIVE albo inny) i jego ostatni błąd; brak odczytu — null (nie zgadujemy). */
export async function accountState(accountId:string):Promise<{status:string|null;error:string|null}>{
 const a=await metaBff(bff(accountId)).catch(()=>null);
 return {status:a?String(a.status??'').toUpperCase()||null:null,error:a?.lastError?String(a.lastError).slice(0,300):null};
}
/** Stan kampanii z jej zestawami i reklamami oraz tym, co wie panel (automat, czekanie na start, konto). */
export function deliveryOf(c:Node,adSets:Node[],ads:AdNode[],app:Row|null|undefined,account:{status:string|null}|null):CampaignDelivery{
 return campaignDelivery(c,adSets,ads,{accountStatus:account?.status??null,awaitingStart:awaitingStart(app),autostop:autostopMarks(app)});
}
/** Wiersze tabeli kampanii z faktycznym stanem kampanii (delivery) i każdego zestawu (adSets[].delivery). Kampania, której hierarchii
 *  nie udało się odczytać, zostaje bez stanu (panel pokazuje sam przełącznik Meta) — puste listy to brak wiedzy, nie „bez reklam”. */
export function withDelivery<C extends Node&{adSets:Node[];ads:AdNode[];hierarchyRead?:boolean}>(campaigns:C[],apps:Record<string,Row>,account:{status:string|null}|null){
 return campaigns.map(c=>{
  if(c.hierarchyRead===false)return {...c,delivery:undefined as (Omit<CampaignDelivery,'adSets'>|undefined)};
  const d=deliveryOf(c,c.adSets,c.ads,apps[c.id],account);
  const {adSets:sets,...rest}=d;
  return {...c,delivery:rest,adSets:c.adSets.map(s=>({...s,delivery:sets[s.id]}))};
 });
}
/** Zapis stanu kampanii: since — od zmiany stanu, attention_since — od początku ciągłego braku emisji wymagającego uwagi (nie zeruje
 *  się przy zmianie przyczyny, np. odrzucone → bez reklam). Bez odczytu konta albo hierarchii nic nie zapisujemy — zostaje ostatni znany stan. */
export async function saveCampaignStates(accountId:string,rows:{id:string;delivery?:Delivery|null}[],account?:{status:string|null}|null){
 if(account!==undefined&&!account?.status)return;
 const list=rows.filter((r):r is {id:string;delivery:Delivery}=>META_ID.test(r.id)&&!!r.delivery).map(r=>({campaign_id:r.id,state:r.delivery.state,label:r.delivery.label,tone:r.delivery.tone,note:r.delivery.note,running:r.delivery.running,attention:r.delivery.attention}));
 if(!list.length)return;
 await baza().query(`INSERT INTO meta_campaign_state(campaign_id,account_id,state,label,tone,note,running,attention,attention_since)
  SELECT x.campaign_id,$1::uuid,x.state,x.label,x.tone,x.note,x.running,x.attention,CASE WHEN x.attention THEN now() END FROM jsonb_to_recordset($2::jsonb) AS x(campaign_id text,state text,label text,tone text,note text,running boolean,attention boolean)
  ON CONFLICT(campaign_id) DO UPDATE SET account_id=EXCLUDED.account_id,since=CASE WHEN meta_campaign_state.state=EXCLUDED.state THEN meta_campaign_state.since ELSE now() END,
   attention_since=CASE WHEN NOT EXCLUDED.attention THEN NULL ELSE COALESCE(meta_campaign_state.attention_since,now()) END,
   state=EXCLUDED.state,label=EXCLUDED.label,tone=EXCLUDED.tone,note=EXCLUDED.note,running=EXCLUDED.running,attention=EXCLUDED.attention,checked_at=now()`,[accountId,JSON.stringify(list)]);
 // Kampania włączona poza panelem (Menedżer reklam) przestaje „czekać na start”: pierwsze włączenie zapisuje started_at, jak „Wznów”.
 const on=list.filter(r=>!['paused','waiting','archived'].includes(r.state)).map(r=>r.campaign_id);
 if(on.length)await baza().query('UPDATE meta_launches SET started_at=now(),updated_at=now() WHERE meta_campaign_id=ANY($1) AND started_at IS NULL',[on]);
}
/** Stan jednej kampanii z panelu prosto z kopii Meta (hierarchia z exchange). Brak kampanii w kopii — usunięta albo zarchiwizowana. */
async function readCampaign(accountId:string,campaignId:string,app:Row|null|undefined,account:{status:string|null}):Promise<Delivery|null>{
 let raw:any;
 try{raw=await metaBff(`${bff(accountId)}/campaigns/${campaignId}/hierarchy`,undefined,undefined,READ_TIMEOUT_MS);}
 catch(e){if(/\b404\b|not found/i.test(e instanceof Error?e.message:String(e)))return delivery('archived',{note:'usunięta albo zarchiwizowana w Meta'});throw e;}
 const h=parseHierarchy(raw);if(!h.campaign)return null;
 const {adSets:_sets,runningBudget:_budget,...d}=deliveryOf(h.campaign,h.adSets,h.ads,app,account);
 return d;
}
/** To, co panel wie o kampaniach (bez widoku campaignAppView — meta-autostop woła ten moduł po pauzie): start z panelu i pauzy automatu
 *  z powodem ostatniej decyzji, w kształcie widoku panelu (launch, adSets.pausedAt, decisions). */
export async function panelFacts(ids:string[]){
 const [launches,sets,decisions]=await Promise.all([
  baza().query(`SELECT DISTINCT ON(meta_campaign_id) meta_campaign_id,status,payload->>'publish' AS publish,started_at FROM meta_launches WHERE meta_campaign_id=ANY($1) ORDER BY meta_campaign_id,created_at`,[ids]),
  baza().query('SELECT adset_id,campaign_id,paused_at FROM meta_autostop_adsets WHERE campaign_id=ANY($1) AND paused_at IS NOT NULL',[ids]),
  baza().query(`SELECT DISTINCT ON(adset_id) adset_id,campaign_id,reason FROM meta_autostop_decisions WHERE campaign_id=ANY($1) AND action='pause' AND result='paused' ORDER BY adset_id,created_at DESC,id DESC`,[ids])]);
 const out:Record<string,Row>={};
 for(const l of launches.rows)out[l.meta_campaign_id]={launch:{status:l.status,activate:l.publish==='true',startedAt:l.started_at??null},adSets:{},decisions:[]};
 for(const s of sets.rows)(out[s.campaign_id]??={launch:null,adSets:{},decisions:[]}).adSets[s.adset_id]={pausedAt:s.paused_at};
 for(const d of decisions.rows)out[d.campaign_id]?.decisions.push({adSetId:d.adset_id,action:'pause',result:'paused',reason:d.reason});
 return out;
}
/** Odświeżenie stanu wybranych kampanii z panelu jednego konta (po pauzie, wznowieniu albo w kroku workera). Bez odczytu konta nic
 *  nie zapisujemy (zostaje ostatni znany stan); deadline — po nim nie zaczynamy kolejnych odczytów (skipped). */
export async function refreshCampaignStates(accountId:string,campaignIds:string[],deadline=Infinity){
 const ids=[...new Set(campaignIds.filter(id=>META_ID.test(id)))];if(!ids.length)return {saved:0,skipped:0,errors:[] as string[]};
 const [account,facts]=await Promise.all([accountState(accountId),panelFacts(ids)]);
 if(!account.status)return {saved:0,skipped:ids.length,errors:[`konto ${accountId}: brak odczytu stanu konta z Meta`]};
 const rows:{id:string;delivery:Delivery}[]=[],errors:string[]=[];let next=0,skipped=0;
 await Promise.all(Array.from({length:Math.min(READ_PARALLEL,ids.length)},async()=>{
  while(next<ids.length){const id=ids[next++];
   if(Date.now()>deadline){skipped++;continue;}
   try{const d=await readCampaign(accountId,id,facts[id],account);if(d)rows.push({id,delivery:d});}
   catch(e){errors.push(`${id}: ${e instanceof Error?e.message:String(e)}`);}
  }
 }));
 await saveCampaignStates(accountId,rows,account);
 return {saved:rows.length,skipped,errors};
}
/** Po zmianie z panelu albo automatu: stan tej kampanii od razu. Żaden błąd (baza, Meta) nie psuje samej zmiany — poprawi go krok workera. */
export async function refreshAfterChange(accountId:string,campaignId:string|null|undefined){
 if(!campaignId||!META_ID.test(campaignId))return;
 try{
  if(!(await baza().query('SELECT 1 FROM meta_launches WHERE meta_campaign_id=$1 LIMIT 1',[campaignId])).rowCount)return;
  await refreshCampaignStates(accountId,[campaignId]);
 }catch(e){console.error('[campaign-state]',campaignId,e instanceof Error?e.message:String(e));}
}
let lastRun=0;
/** Krok workera campaign_state: wszystkie kampanie z panelu, najwyżej raz na STATE_EVERY_MS. */
export async function campaignStateTick(now=Date.now()){
 if(now-lastRun<STATE_EVERY_MS)return {skipped:'interval'};
 lastRun=now;
 // Najdawniej sprawdzone (i jeszcze nigdy) pierwsze — kampanie pominięte po limicie czasu idą na początek kolejnego przebiegu.
 const launches=(await baza().query(`SELECT l.account_id,l.meta_campaign_id FROM (SELECT DISTINCT ON(meta_campaign_id) account_id::text AS account_id,meta_campaign_id FROM meta_launches
  WHERE meta_campaign_id IS NOT NULL ORDER BY meta_campaign_id,created_at DESC) l LEFT JOIN meta_campaign_state c ON c.campaign_id=l.meta_campaign_id ORDER BY c.checked_at NULLS FIRST`)).rows;
 const accounts=new Map<string,string[]>();for(const l of launches)accounts.set(l.account_id,[...(accounts.get(l.account_id)??[]),String(l.meta_campaign_id)]);
 const out={saved:0,skipped:0,errors:[] as string[]},deadline=Date.now()+TICK_BUDGET_MS;
 for(const [account,ids] of accounts){
  try{const r=await refreshCampaignStates(account,ids,deadline);out.saved+=r.saved;out.skipped+=r.skipped;out.errors.push(...r.errors);}
  catch(e){out.errors.push(`${account}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(out.errors.length)console.log('[campaign-state]',JSON.stringify(out));
 if(out.errors.length&&!out.saved)throw Error(out.errors.join('; ').slice(0,1000));
 return out;
}
/** Zapisany stan kampanii (krok „Kampania” produktu, „Wymaga uwagi”). */
export async function storedCampaignStates(campaignIds:string[]){
 const ids=campaignIds.filter(id=>META_ID.test(id));if(!ids.length)return new Map<string,Row>();
 const rows=(await baza().query('SELECT * FROM meta_campaign_state WHERE campaign_id=ANY($1)',[ids])).rows;
 return new Map(rows.map((r:Row)=>[String(r.campaign_id),r]));
}
/**
 * Kampania działa, a sklep jej kraju nie sprzedaje (po nocy z zepsutą kasą): sklep live nieopublikowany albo towar
 * niedostępny u dostawcy (kasa i tak odmówi zapłaty). Reklama wydaje wtedy pieniądze na nic — „Wymaga uwagi” mówi to od razu.
 */
export async function runningWithoutStore(){
 const rows=(await baza().query(`SELECT c.campaign_id,l.product_id,COALESCE(l.market_id,'pl-PL') AS market_id,l.payload->>'name' AS name,s.id AS store_id,s.live_url,s.status AS store_status
  FROM meta_campaign_state c JOIN LATERAL(SELECT product_id,market_id,payload FROM meta_launches WHERE meta_campaign_id=c.campaign_id ORDER BY created_at DESC LIMIT 1) l ON true
  LEFT JOIN LATERAL(SELECT s.id,s.live_url,s.status FROM autonomous_product_map m JOIN stores s ON s.product_id=m.product_id AND s.payment_mode='live'
   WHERE m.source='ai' AND m.source_product_id=l.product_id AND COALESCE(s.market->>'id','pl-PL')=COALESCE(l.market_id,'pl-PL') ORDER BY (s.live_url IS NOT NULL) DESC,s.created_at DESC LIMIT 1) s ON true
  WHERE c.running AND c.checked_at>now()-interval '30 minutes'`)).rows;
 const out:{campaign_id:string;product_id:string;market_id:string;name:string|null;reason:string}[]=[];
 for(const r of rows){
  const base={campaign_id:String(r.campaign_id),product_id:String(r.product_id),market_id:String(r.market_id),name:r.name??null};
  if(!r.store_id||!r.live_url||r.store_status!=='complete'){out.push({...base,reason:'sklep tego kraju nie jest opublikowany'});continue;}
  const why=await storeOfferUnavailable(String(r.store_id)).catch(()=>null);
  if(why)out.push({...base,reason:`kasa nie przyjmie zapłaty — ${why}`});
 }
 return out;
}
