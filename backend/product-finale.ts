// Finał produktu: jedno »Opublikuj« publikuje produkt we wszystkich krajach,
// a kampanie powstają od razu jako wstrzymane we wszystkich krajach i czekają na »Uruchom«.
// Dwie decyzje człowieka na końcu ścieżki produktu:
// 1. „Opublikuj sklep” — zgoda na publikację całego produktu (product_publish_consent: kto i kiedy). Od razu publikuje sklep główny
//    (z kupioną domeną i zatwierdzoną ceną) i każdą gotową wersję kraju, a krok workera sam publikuje każdą kolejną budowę po
//    zaliczonym odbiorze (wersje krajów dodanych później, poprawki). Ten sam approvePublish co „Opublikuj” — warunki bez zmian.
// 2. „Uruchom kampanię” — wznawia wstrzymane, nigdy nie uruchomione kampanie wskazanych krajów (to samo co „Wznów”, z budżetami
//    z potwierdzenia). Kampanie tworzy sam system, wstrzymane (publish=false): gdy sklep kraju jest live na własnej domenie, kraj ma
//    wybrane kreacje (ulubione) i Strona marki oraz konto Meta są gotowe. Po ostatniej zmianie warunków czekamy SETTLE_MIN, żeby
//    wybór kreacji zdążył się skończyć. Nic nie wydaje pieniędzy bez kliknięcia „Uruchom kampanię” — także kraje dochodzące później.
// Próby systemu (product_finale_steps): błąd publikacji albo startu to ponowienie za RETRY_MIN, po MAX_ATTEMPTS odmowa z powodem
// i „Wznów” w panelu; brak Strony marki albo konta to bramka (gate) bez liczenia prób, sprawdzana co GATE_MIN.
import {z} from 'zod';
import {baza} from './db';
import {CommerceError,env} from './commerce-stripe';
import {metaBff} from './commerce-meta';
import {derivedRequestId} from './research-chain';
import {LEGACY_MARKET_ID,marketName,marketProfile} from './markets';
import {publishConsent,resumeStoreVersion,storeVersions,type StoreVersion} from './store-versions';
import {approvePublish} from './store-sale';
import {storeOperatorWait} from './store-progress';
import {MEDIA_LABEL,languageConflict,launchShared,productMarketIds,readyCreatives,resumeCompletion,retryAfterMs,startPausedLaunch,storeBlocker,storeOf,type Budgets,type Media,type Shared} from './meta-launch';
import {MAX_BUDGET,MIN_BUDGET,parseHierarchy,setBudget} from './meta-ads';
import {storedCampaignStates} from './campaign-state';
import {adSetMedia} from './meta-naming';
import {adPage} from './facebook-pages';
import {promoStartAt} from './commerce-builder';
import {defaultMetaAccount} from './meta-link';
import {setCopyFavorite} from './own/store';
import {propagateFavorite,propagateOwnFavorite} from './market-favorites';
import {pendingCounterpartMarkets} from './copy-counterparts';
import {campaignAdditionsView,queueCampaignAdditions,runCampaignAdditions} from './campaign-additions';

type Row=Record<string,any>;
const MAX_ATTEMPTS=3,RETRY_MIN=30,GATE_MIN=5,SETTLE_MIN=10,CAMPAIGN_LIMIT=3;
/** Publikacja z „Opublikuj sklep” — publish_approved_by budów opublikowanych przez krok workera po zgodzie. */
export const CONSENT_ACTOR='ai:product-consent';
/** AUTO_CAMPAIGNS=off wyłącza tworzenie wstrzymanych kampanii (zgoda na publikację działa dalej). */
export const autoCampaignsEnabled=()=>env('AUTO_CAMPAIGNS')!=='off';
/** Klucz startu kraju: stały dla produktu, rynku i numeru próby (restart i drugi takt oddają to samo zlecenie, próba po odmowie — nowy numer). */
export const campaignRequestId=(productId:string,marketId:string,attempt:number)=>derivedRequestId(productId,`auto-campaign:${marketId}:${attempt}`);
const message=(e:unknown)=>(e instanceof Error?e.message:String(e)).replace(/\s+/g,' ').trim().slice(0,1000)||'Nie udało się.';
const OPEN=['validating','accepted','processing'];

type Step={kind:'publish'|'campaign';target:string;market_id:string;state:'requested'|'waiting'|'gate'|'settling'|'refused';attempts:number;reason:string|null;request_id:string|null;ref_id:string|null;next_attempt_at:Date|null};
async function readSteps(productId:string,kind:Step['kind']):Promise<Map<string,Step>>{
 const {rows}=await baza().query('SELECT kind,target,market_id,state,attempts,reason,request_id,ref_id,next_attempt_at FROM product_finale_steps WHERE product_id=$1 AND kind=$2',[productId,kind]);
 return new Map(rows.map((r:Row)=>[String(r.target),{...r,next_attempt_at:r.next_attempt_at?new Date(r.next_attempt_at):null} as Step]));
}
async function saveStep(productId:string,s:{kind:Step['kind'];target:string;market_id:string;state:Step['state'];attempts:number;reason?:string|null;request_id?:string|null;ref_id?:string|null;minutes?:number}){
 await baza().query(`INSERT INTO product_finale_steps(product_id,kind,target,market_id,state,attempts,reason,request_id,ref_id,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,
   CASE WHEN $5 IN ('waiting','gate','settling') THEN now()+make_interval(mins=>$10) END)
  ON CONFLICT(product_id,kind,target) DO UPDATE SET market_id=EXCLUDED.market_id,state=EXCLUDED.state,attempts=EXCLUDED.attempts,reason=EXCLUDED.reason,
   request_id=EXCLUDED.request_id,ref_id=EXCLUDED.ref_id,next_attempt_at=EXCLUDED.next_attempt_at,updated_at=now()`,
  [productId,s.kind,s.target,s.market_id,s.state,s.attempts,s.reason?.slice(0,2000)??null,s.request_id??null,s.ref_id??null,s.minutes??RETRY_MIN]);
}
const dropStep=(productId:string,kind:Step['kind'],target:string)=>baza().query('DELETE FROM product_finale_steps WHERE product_id=$1 AND kind=$2 AND target=$3',[productId,kind,target]);
/** Kolejna nieudana próba: ponowienie za RETRY_MIN, po MAX_ATTEMPTS odmowa z powodem (człowiek klika „Wznów”). */
async function failed(productId:string,base:{kind:Step['kind'];target:string;market_id:string},row:Step|undefined,reason:string){
 const attempts=(row?.attempts??0)+1,state=attempts>=MAX_ATTEMPTS?'refused':'waiting';
 await saveStep(productId,{...base,state,attempts,reason});
 return state;
}
const due=(row:Step|undefined,now:Date)=>!row?.next_attempt_at||row.next_attempt_at<=now;

async function productOrThrow(productId:string){
 const p=(await baza().query('SELECT deleted_at FROM ai_product_search_results WHERE id=$1',[productId])).rows[0];
 if(!p)throw new CommerceError('Nie znaleziono produktu.',404);
 if(p.deleted_at)throw new CommerceError('Ten produkt jest usunięty.',409);
}

// ——— Publikacja ———
export type PublishMissing='store'|'domain'|'price'|'shipping'|'merchant'|'product';
const MISSING_TEXT:Record<PublishMissing,string>={store:'zbuduj sklep',domain:'kup domenę',price:'zatwierdź cenę',shipping:'wybierz przesyłkę',merchant:'uzupełnij dane sprzedawcy',product:'uzupełnij dane produktu'};
const WAIT_MISSING:Record<string,PublishMissing>={price:'price',shipping:'shipping',domain:'domain',merchant:'merchant',product:'product'};
/** Stan „Opublikuj sklep”: zgoda, braki człowieka (domena, cena, przesyłka), co pójdzie teraz, co już live, co dojdzie samo później. */
export async function publishFacts(productId:string,now=new Date()){
 const view=await storeVersions('ai',productId);
 const missing:PublishMissing[]=[];
 let main:{build_id:string;market_id:string;domain:string;live:boolean;priced:boolean}|null=null;
 if(view.source){
  const r=(await baza().query(`SELECT status,error,published_hash IS NOT NULL AS live,(jsonb_typeof(offer->'manual_price')='object' OR jsonb_typeof(offer->'offer'->'market')='object') AS priced
   FROM store_build_runs WHERE id=$1`,[view.source.build_id])).rows[0];
  main={...view.source,live:r?.live===true,priced:r?.priced===true};
  const wait=r?storeOperatorWait(r):null;if(wait&&WAIT_MISSING[wait])missing.push(WAIT_MISSING[wait]);
  // Cenę zatwierdza operatorka tylko w PL; rynek zagraniczny liczy ją sam (store-pricing.ts).
  if(!main.live&&!main.priced&&main.market_id===LEGACY_MARKET_ID&&!missing.includes('price'))missing.push('price');
 }else{
  // Bez sklepu głównego z kupioną domeną: najświeższa pełna budowa produktu mówi, na co czeka (domena, cena, przesyłka).
  const r=(await baza().query(`SELECT r.status,r.error,COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id,(jsonb_typeof(r.offer->'manual_price')='object' OR jsonb_typeof(r.offer->'offer'->'market')='object') AS priced FROM store_build_runs r
   JOIN store_build_drafts d ON d.id=r.draft_id WHERE d.source='ai' AND d.product_id=$1 AND r.build_mode='full' AND r.translation_of IS NULL AND r.deleted_at IS NULL ORDER BY r.created_at DESC LIMIT 1`,[productId])).rows[0];
  if(!r)missing.push('store');
  else{missing.push('domain');const wait=storeOperatorWait(r);if(wait&&WAIT_MISSING[wait]&&!missing.includes(WAIT_MISSING[wait]))missing.push(WAIT_MISSING[wait]);if(!r.priced&&r.market_id===LEGACY_MARKET_ID&&!missing.includes('price'))missing.push('price');}
 }
 const steps=await readSteps(productId,'publish');
 const publishable=new Set(view.publishable.map(p=>p.build_id));
 const later=view.versions.filter(v=>!v.live&&!(v.build_id&&publishable.has(v.build_id))&&!['refused','unsupported','none','blocked'].includes(v.state)).map(v=>v.market_id);
 return {consent:view.consent,main,missing,missing_text:missing.map(m=>MISSING_TEXT[m]),
  /** Przycisk aktywny: sklep główny z domeną i ceną (albo już live), bez zgody. */ can:!view.consent&&!!main&&!missing.length,
  now:view.publishable,live:view.versions.filter(v=>v.live).map(v=>v.market_id),later,
  problems:[...steps.values()].filter(s=>s.state==='refused'||s.state==='waiting'&&!due(s,now)).map(s=>({market_id:s.market_id,build_id:s.target,state:s.state,reason:s.reason,attempts:s.attempts})),
  versions:view.versions as StoreVersion[],waiting:view.waiting};
}
/**
 * Publikacja produktu po zgodzie: każda budowa po zaliczonym odbiorze z ceną (storeVersions.publishable — sklep główny i wersje
 * krajów) przez ten sam approvePublish co „Opublikuj”. Błąd jednej nie zatrzymuje pozostałych; ponowienie za RETRY_MIN, po
 * MAX_ATTEMPTS odmowa z powodem. Bez aktywnej zgody nic nie robi.
 */
export async function publishProduct(productId:string,now=new Date()){
 const out={published:[] as string[],waiting:[] as string[],refused:[] as string[]};
 if(!(await publishConsent(productId)))return out;
 const [view,steps]=await Promise.all([storeVersions('ai',productId),readSteps(productId,'publish')]);
 for(const p of view.publishable){
  const row=steps.get(p.build_id),base={kind:'publish' as const,target:p.build_id,market_id:p.market_id};
  if(row?.state==='refused'||!due(row,now))continue;
  try{
   await approvePublish('ai',p.build_id,productId,CONSENT_ACTOR);out.published.push(p.market_id);
   if(row)await dropStep(productId,'publish',p.build_id);
  }catch(e){(await failed(productId,base,row,message(e))==='refused'?out.refused:out.waiting).push(p.market_id);}
 }
 if(out.published.length||out.refused.length)console.log('[product-finale]',JSON.stringify({product:productId,publish:out}));
 return out;
}
/** „Opublikuj sklep”: zapis zgody (ponowne kliknięcie zostawia pierwszą datę; po cofnięciu — nowa) i publikacja tego, co gotowe teraz. */
export async function approveProductPublish(productId:string,actor:string){
 await productOrThrow(productId);
 const f=await publishFacts(productId);
 if(!f.consent&&!f.can)throw new CommerceError(`Sklepu nie da się jeszcze opublikować — najpierw: ${f.missing_text.join(', ')||'sklep główny'}.`,409);
 await baza().query(`INSERT INTO product_publish_consent(product_id,approved_by) VALUES($1,$2) ON CONFLICT(product_id) DO UPDATE SET
   approved_at=CASE WHEN product_publish_consent.revoked_at IS NULL THEN product_publish_consent.approved_at ELSE now() END,
   approved_by=CASE WHEN product_publish_consent.revoked_at IS NULL THEN product_publish_consent.approved_by ELSE EXCLUDED.approved_by END,
   revoked_at=NULL,revoked_by=NULL,updated_at=now()`,[productId,actor]);
 // Kliknięcie człowieka to też „Wznów” publikacji, które wcześniej się nie udały.
 await baza().query("DELETE FROM product_finale_steps WHERE product_id=$1 AND kind='publish'",[productId]);
 console.log('[product-finale]',JSON.stringify({product:productId,consent:actor}));
 return publishProduct(productId);
}
/** Cofnięcie zgody: opublikowane zostają, kolejne wersje czekają na kliknięcie. */
export async function revokeProductPublish(productId:string,actor:string){
 await productOrThrow(productId);
 await baza().query('UPDATE product_publish_consent SET revoked_at=now(),revoked_by=$2,updated_at=now() WHERE product_id=$1 AND revoked_at IS NULL',[productId,actor]);
}

// ——— Kampanie ———
export type CampaignState='store'|'creatives'|'conflict'|'settling'|'pending'|'gate'|'creating'|'paused'|'starting'|'started'|'failed'|'waiting'|'refused';
type LaunchView={id:string;campaign_id:string|null;budgets:Budgets;daily_budget:number;created_at:string};
/** Faktyczny stan uruchomionej kampanii z Meta (campaign-state.ts, odświeżany co 3 min i po każdej pauzie): „Ruszyła” nie znaczy, że działa. */
export type CampaignDeliveryView={state:string;label:string;tone:string;note:string|null;running:boolean;attention:boolean;since:string;checked_at:string};
export type CampaignMarket={market_id:string;state:CampaignState;reason:string|null;at:string|null;favorites:number;creatives:number;launch:LaunchView|null;
 delivery?:CampaignDeliveryView|null;
 /** Kampania w Meta, do której serduszko dokłada (campaign-additions.ts): kreacje w niej (start i dołożone) i zlecenia w toku albo odmówione. */
 campaign_assets?:string[];additions?:{asset_id:string;state:'waiting'|'refused';reason:string|null}[]};
const launchView=(l:Row):LaunchView=>({id:l.id,campaign_id:l.meta_campaign_id??null,budgets:(l.budgets??{}) as Budgets,daily_budget:Number(l.daily_budget)||0,created_at:new Date(l.created_at).toISOString()});
const started=(l:Row)=>!!l.meta_campaign_id&&(!!l.started_at||l.status==='completed'&&l.payload?.publish===true);
const pausedNew=(l:Row)=>l.status==='completed'&&!!l.meta_campaign_id&&!l.started_at&&l.payload?.publish!==true;
const madeOrOpen=(l:Row)=>!!l.meta_campaign_id||OPEN.includes(l.status);

type Situation={market_id:string;launches:Row[];row:Step|undefined;storeIssue:string|null;favorites:string[];creatives:number;conflict:string|null;
 /** Zapisany faktyczny stan kampanii kraju (meta_campaign_state) po identyfikatorze kampanii. */ deliveries:Map<string,Row>;
 /** Odpowiedniki ulubionych rynku głównego jeszcze powstają w tym kraju (tłumaczenia „Własnych”, kopie — copy-counterparts.ts) — kampania czeka na komplet. */ translating:boolean};
/** Wszystko o kampanii każdego kraju produktu z bazy (bez wywołań Meta): starty, próby systemu, sklep, ulubione kreacje, drugi język. */
async function situations(productId:string):Promise<Situation[]>{
 const [ids,launches,steps,translating]=await Promise.all([productMarketIds(productId,LEGACY_MARKET_ID),
  baza().query('SELECT * FROM meta_launches WHERE product_id=$1 ORDER BY created_at DESC',[productId]).then(r=>r.rows),readSteps(productId,'campaign'),pendingCounterpartMarkets(productId)]);
 const deliveries=await storedCampaignStates(launches.map((l:Row)=>String(l.meta_campaign_id??''))).catch(()=>new Map<string,Row>());
 return Promise.all(ids.map(async id=>{
  const market=marketProfile(id)!;
  const [store,creatives,conflict]=await Promise.all([storeOf(productId,id),readyCreatives(productId,id),languageConflict(productId,market)]);
  return {market_id:id,launches:launches.filter((l:Row)=>(l.market_id??LEGACY_MARKET_ID)===id),row:steps.get(id),storeIssue:storeBlocker(store,market),
   favorites:creatives.filter(c=>c.favorite).map(c=>c.assetId),creatives:creatives.length,conflict,translating:translating.has(id),deliveries};
 }));
}
function campaignState(s:Situation,now:Date):Omit<CampaignMarket,'market_id'|'favorites'|'creatives'>{
 const l=s.launches,row=s.row,none={reason:null,at:null,launch:null};
 // Ruszyła — a co z nią teraz (automat, pauza w Meta, odrzucone reklamy): zapisany faktyczny stan, bez wywołań Meta.
 const go=l.find(started);if(go){const d=s.deliveries.get(String(go.meta_campaign_id??''));
  return {...none,state:'started',launch:launchView(go),delivery:d?{state:d.state,label:d.label,tone:d.tone,note:d.note??null,running:!!d.running,attention:!!d.attention,since:new Date(d.since).toISOString(),checked_at:new Date(d.checked_at).toISOString()}:null};}
 // Po „Uruchom kampanię” kraj się uruchamia (zlecenie startu, campaignStartTick); nieudany po 3 próbach wraca do wstrzymanych z powodem.
 const paused=l.find(pausedNew);
 if(paused){const r=paused.start_request as StartRequest|null;
  if(r?.state==='waiting'){const at=future(r.nextAt,now);return {...none,state:'starting',at,reason:r.error??(r.afterPromo&&at?'Czeka na przecenę w sklepie':null),launch:launchView(paused)};}
  return {...none,state:'paused',reason:r?.state==='failed'?r.error??null:null,launch:launchView(paused)};}
 const open=l.find(x=>OPEN.includes(x.status));if(open)return {...none,state:'creating',launch:launchView(open)};
 // Nieudany start z kampanią w Meta uzgadnia worker (meta-launch.ts completeFailedLaunch): w trakcie — „tworzy się”, po 3 próbach — powód.
 const broken=l.find(x=>x.status==='failed'&&x.meta_campaign_id);
 // at — kiedy worker podejdzie do niej znowu (np. po przerwie Meta), żeby panel mówił „dokończy ok. 13:06” zamiast samego „tworzy”.
 if(broken){const next=Date.parse(broken.completion?.nextAt??'');
  return broken.completion?.state==='refused'?{...none,state:'failed',reason:broken.completion.reason??broken.error??null,launch:launchView(broken)}
   :{...none,state:'creating',at:Number.isFinite(next)&&next>Date.now()?new Date(next).toISOString():null,launch:launchView(broken)};}
 if(row?.state==='refused')return {...none,state:'refused',reason:row.reason};
 if(s.storeIssue)return {...none,state:'store',reason:s.storeIssue};
 // Tłumaczenia ulubionych jeszcze powstają — kampania powstanie sama z kompletem, bez wyboru kreacji przez człowieka.
 if(s.translating)return {...none,state:'pending'};
 if(!s.favorites.length)return {...none,state:'creatives',reason:s.creatives?null:'Brak gotowych kreacji kraju.'};
 if(s.conflict)return {...none,state:'conflict',reason:s.conflict};
 const at=row?.next_attempt_at&&row.next_attempt_at>now?row.next_attempt_at.toISOString():null;
 if(row?.state==='waiting'&&at)return {...none,state:'waiting',reason:row.reason,at};
 if(row?.state==='gate'&&at)return {...none,state:'gate',reason:row.reason,at};
 if(row?.state==='settling'&&at)return {...none,state:'settling',at};
 return {...none,state:'pending'};
}
/**
 * Wstrzymane kampanie krajów produktu (krok workera i „Wznów”): kraj bez kampanii w Meta i bez startu w toku, ze sklepem live na
 * własnej domenie i ulubionymi kreacjami kraju, po SETTLE_MIN od spełnienia warunków (czas na dokończenie wyboru kreacji) dostaje
 * startPausedLaunch — zawsze publish=false, domyślne budżety, do 10 ulubionych. Strona marki i konto (launchShared) raz na produkt;
 * ich brak to bramka bez liczenia prób. Odmowa Meta albo błąd startu = próba: ponowienie z nowym kluczem, po 3 — odmowa z powodem.
 */
export async function createPausedCampaigns(productId:string,limit=CAMPAIGN_LIMIT,now=new Date()){
 const out={created:[] as string[],waiting:[] as string[],refused:[] as string[],gate:[] as string[]};
 if(!autoCampaignsEnabled()||limit<=0)return out;
 let shared:Shared|string|undefined;
 for(const s of await situations(productId)){
  const id=s.market_id,base={kind:'campaign' as const,target:id,market_id:id};
  let row=s.row;
  // Start systemu skończony bez kampanii (Meta odrzuciła, exchange nie utworzył) — to nieudana próba.
  if(row?.state==='requested'){
   const mine=s.launches.find(l=>l.request_id===row!.request_id);
   if(mine&&!madeOrOpen(mine)&&['rejected','failed'].includes(mine.status)){
    const state=await failed(productId,base,row,mine.error||'Meta nie utworzyła kampanii.');(state==='refused'?out.refused:out.waiting).push(id);continue;
   }
  }
  if(s.launches.some(madeOrOpen)||row?.state==='refused')continue;
  // Warunki kraju: sklep live, wybrane kreacje, jeden język na kraj. Bez nich okno na wybór liczy się od nowa.
  if(s.storeIssue||s.translating||!s.favorites.length||s.conflict){if(row&&row.state==='settling')await dropStep(productId,'campaign',id);continue;}
  if(!row){await saveStep(productId,{...base,state:'settling',attempts:0,minutes:SETTLE_MIN});out.gate.push(id);continue;}
  if(row.state!=='requested'&&!due(row,now))continue;
  if(out.created.length>=limit)break;
  // Kraj wcześniej w tym przebiegu mógł zająć drugi język tego kraju (BE, CH) — świeży odczyt.
  const conflict=await languageConflict(productId,marketProfile(id)!);if(conflict)continue;
  shared??=await launchShared(productId).catch(e=>message(e));
  if(typeof shared==='string'){await saveStep(productId,{...base,state:'gate',attempts:row.attempts,reason:shared,minutes:GATE_MIN});out.gate.push(id);continue;}
  // Klucz próby: pierwszy numer bez startu w bazie — restart przed zapisem startu oddaje ten sam, po odmowie i po „Wznów” — nowy.
  const used=new Set(s.launches.map(l=>String(l.request_id)));let n=0;while(n<100&&used.has(campaignRequestId(productId,id,n)))n++;
  const requestId=campaignRequestId(productId,id,n);
  await saveStep(productId,{...base,state:'requested',attempts:row.attempts,request_id:requestId});
  row={...row,state:'requested',request_id:requestId};
  try{
   const launch=await startPausedLaunch(shared,{productId,requestId,marketId:id,assetIds:s.favorites});
   if(['rejected','failed'].includes(launch.status)&&!launch.metaCampaignId){const state=await failed(productId,base,row,launch.error||'Meta odrzuciła kampanię.');(state==='refused'?out.refused:out.waiting).push(id);continue;}
   await saveStep(productId,{...base,state:'requested',attempts:row.attempts,request_id:requestId,ref_id:launch.id});out.created.push(id);
  }catch(e){const state=await failed(productId,base,row,message(e));(state==='refused'?out.refused:out.waiting).push(id);}
 }
 if(out.created.length||out.refused.length)console.log('[product-finale]',JSON.stringify({product:productId,campaigns:out}));
 return out;
}

/** Waluta konta reklamowego do budżetów w potwierdzeniu (konto zapamiętane na 5 min); niedostępny BFF nie wstrzymuje panelu dłużej niż 1,5 s. */
const accountCurrency=()=>Promise.race([defaultMetaAccount().then(a=>a.currency??null,()=>null),new Promise<null>(r=>setTimeout(()=>r(null),1500).unref?.())]);
/** Stan kampanii krajów dla panelu (bez wywołań Meta; konto tylko, gdy są wstrzymane do uruchomienia): każdy kraj, wstrzymane i braki. */
export async function campaignFacts(productId:string,now=new Date()){
 const [list,page,added]=await Promise.all([situations(productId),adPage(productId).catch(()=>null),campaignAdditionsView(productId)]);
 const markets:CampaignMarket[]=list.map(s=>{const a=added.get(s.market_id);
  return {market_id:s.market_id,favorites:s.favorites.length,creatives:s.creatives,...campaignState(s,now),...(a?{campaign_assets:a.assets,additions:a.additions}:{})};});
 const currency=markets.some(m=>m.state==='paused'||m.state==='starting')?await accountCurrency():null;
 const gate=markets.find(m=>m.state==='gate')?.reason??null;
 const missing=[...(page?[]:['page']),...(gate&&/konto meta/i.test(gate)?['account']:[]),...(markets.some(m=>m.state==='creatives')?['creatives']:[]),
  ...(markets.every(m=>m.state==='store')?['store']:[])];
 return {auto:autoCampaignsEnabled(),currency,markets,missing,
  // Kiedy w sklepie kraju ruszy przecena (opcja „Uruchom, gdy ruszy przecena”); null — już trwa albo jej nie ma.
  paused:await Promise.all(markets.filter(m=>m.state==='paused').map(async m=>({market_id:m.market_id,...m.launch!,promo_at:await promoAtFor(productId,m.market_id,now)})))};
}

const budget=z.number().int().min(MIN_BUDGET).max(MAX_BUDGET);
const Market=z.string().min(5).max(10);
const launchInput=z.object({market_ids:z.array(Market).min(1,'Wybierz kraje kampanii.').max(30),
 budgets:z.record(Market,z.object({video:budget.optional(),image:budget.optional()}).strict()).optional(),
 /** „Uruchom, gdy w sklepie ruszy przecena”: start kraju czeka na promocję jego sklepu. */
 after_promo:z.boolean().optional()}).strict();
/** Zlecenie startu kraju (meta_launches.start_request, schema.sql). */
type StartRequest={requestedAt:string;budgets:Budgets;state:'waiting'|'done'|'failed';nextAt:string|null;attempts:number;error:string|null;lockedUntil?:string|null;
 /** Start czeka na przecenę w sklepie kraju (nextAt = jej start + PROMO_SLACK_MS). */ afterPromo?:boolean};
const START_MAX=3,START_GAP_MS=2*60_000,START_LOCK_MS=3*60_000,SHORT_PAUSE_MS=10_000;
/** Zapas po starcie przeceny: krok promo workera (co minutę) przełącza cenę, zanim kampania ruszy. */
const PROMO_SLACK_MS=3*60_000;
/** Start przeceny w sklepie live kraju produktu (promoStartAt); null — trwa, nie jest planowana albo nie ma sklepu. */
async function promoAtFor(productId:string,marketId:string,now=new Date()){const s=await storeOf(productId,marketId).catch(()=>null);return s?.id?await promoStartAt(String(s.id),now).catch(()=>null):null;}
const future=(v:unknown,now:Date)=>{const t=v?Date.parse(String(v)):NaN;return Number.isFinite(t)&&t>now.getTime()?new Date(t).toISOString():null;};
/** Limit Meta albo lokalny exchange'u — przerwa, nie błąd kraju. */
const throttled=(m:string)=>/rate limit|retry after|META_RATE_LIMITED|ogranicza\w* zapyta|too many calls/i.test(m);
const bff=(accountId:string)=>`/bff/meta/accounts/${accountId}`;

/**
 * „Uruchom kampanię”: wstrzymane,
 * nigdy nie uruchomione kampanie wskazanych krajów (najnowsza na kraj) dostają zlecenie startu z budżetami z potwierdzenia, a serwer
 * od razu próbuje je wykonać (do ok. 25 s), resztę kończy campaignStartTick — po przerwie Meta sam, od miejsca, w którym stanął.
 * Kraj spoza potwierdzenia nie rusza; błąd jednego kraju nie zatrzymuje pozostałych. Wynik: started (działa), queued (uruchamia się).
 */
export async function launchProductCampaigns(productId:string,raw:unknown){
 await productOrThrow(productId);
 const p=launchInput.parse(raw);
 const pick=async()=>(await baza().query(`SELECT DISTINCT ON (COALESCE(market_id,'${LEGACY_MARKET_ID}')) * FROM meta_launches WHERE product_id=$1 AND status='completed' AND meta_campaign_id IS NOT NULL
  AND payload->>'publish' IS DISTINCT FROM 'true' ORDER BY COALESCE(market_id,'${LEGACY_MARKET_ID}'),created_at DESC`,[productId])).rows;
 const startedMarkets=new Set((await baza().query(`SELECT DISTINCT COALESCE(market_id,'${LEGACY_MARKET_ID}') AS m FROM meta_launches WHERE product_id=$1 AND meta_campaign_id IS NOT NULL
  AND (started_at IS NOT NULL OR status='completed' AND payload->>'publish'='true')`,[productId])).rows.map((r:Row)=>String(r.m)));
 const rows=await pick(),ids=[...new Set(p.market_ids)],now=new Date();
 const refused=new Map<string,string>();
 for(const id of ids){
  const l=rows.find((r:Row)=>(r.market_id??LEGACY_MARKET_ID)===id);
  if(!l||l.started_at||startedMarkets.has(id)){refused.set(id,`${marketName(id)}: kampania nie czeka na uruchomienie.`);continue;}
  // Trwające zlecenie zostaje (drugie kliknięcie nic nie dubluje); nowe albo po odmowie — od nowa, z budżetami z tego potwierdzenia.
  if((l.start_request as StartRequest|null)?.state==='waiting')continue;
  // „Uruchom, gdy ruszy przecena”: kraj, którego sklep jest jeszcze w fazie startowej, rusza kilka minut po jej końcu.
  const promo=p.after_promo?await promoAtFor(productId,id,now):null;
  const r:StartRequest={requestedAt:now.toISOString(),budgets:p.budgets?.[id]??{},state:'waiting',nextAt:promo?new Date(Date.parse(promo)+PROMO_SLACK_MS).toISOString():null,attempts:0,error:null,...(promo?{afterPromo:true}:{})};
  await baza().query('UPDATE meta_launches SET start_request=$2,updated_at=now() WHERE id=$1 AND started_at IS NULL',[l.id,r]);
 }
 await runCampaignStarts({productId,deadline:Date.now()+25_000});
 const after=await pick();
 const results=ids.map(id=>{
  if(refused.has(id))return {market_id:id,started:false,queued:false,at:null as string|null,error:refused.get(id)!};
  const l=after.find((r:Row)=>(r.market_id??LEGACY_MARKET_ID)===id),r=l?.start_request as StartRequest|null;
  if(l?.started_at)return {market_id:id,started:true,queued:false,at:null,error:null};
  if(r?.state==='waiting')return {market_id:id,started:false,queued:true,at:future(r.nextAt,new Date()),error:null};
  return {market_id:id,started:false,queued:false,at:null,error:`${marketName(id)}: ${r?.error??'kampania nie wystartowała.'}`};
 });
 console.log('[product-finale]',JSON.stringify({product:productId,launch:results.map(r=>({market:r.market_id,started:r.started,queued:r.queued}))}));
 return results;
}

/**
 * Jeden krok startu kraju, od miejsca, w którym stanął (zmiany w Meta są idempotentne): budżety z potwierdzenia, potem wstrzymane reklamy,
 * zestawy i na końcu kampania — reklamy ruszają dopiero, gdy wszystko jest włączone. Odczyt struktury przy każdym kroku, więc po przerwie
 * Meta krok nie powtarza tego, co już działa (np. kampania i zestaw włączone, część reklam → włącza pozostałe).
 */
async function startCampaign(l:Row):Promise<{kind:'done'|'pause'|'error';waitMs:number}>{
 const r=l.start_request as StartRequest,acc=l.account_id,cid=l.meta_campaign_id,now=new Date();
 const save=(next:StartRequest,started=false)=>baza().query(`UPDATE meta_launches SET start_request=$2,${started?'started_at=COALESCE(started_at,now()),':''}updated_at=now() WHERE id=$1`,[l.id,{...next,lockedUntil:null}]);
 try{
  const read=async()=>{const raw=await metaBff(`${bff(acc)}/campaigns/${cid}/hierarchy`);return {raw,h:parseHierarchy(raw)};};
  let {raw,h}=await read();
  const wanted=r.budgets??{},current=(l.budgets??{}) as Budgets;
  const change=(Object.keys(MEDIA_LABEL) as Media[]).filter(m=>current[m]!=null&&wanted[m]!=null&&wanted[m]!==current[m]);
  if(change.length){
   const names:string[]=(Array.isArray(l.payload?.adSets)?l.payload.adSets:[]).map((s:Row)=>String(s?.name??''));
   for(const m of change){
    // Zestaw ze startu po nazwie, a bez niego zestaw tego typu dołożony później (campaign-additions.ts, kampania bez zestawu wideo).
    const name=names.find(n=>adSetMedia(n)===m),set=h.adSets.find(s=>s.name===name)??h.adSets.find(s=>adSetMedia(s.name)===m&&s.status!=='ARCHIVED'&&s.status!=='DELETED');
    if(!set)throw Error(`Nie znalazłem zestawu ${MEDIA_LABEL[m]} w kampanii — zmień budżet w Kampaniach.`);
    await setBudget(acc,'adset',set.id,wanted[m]!);
    current[m]=wanted[m]!;
    await baza().query('UPDATE meta_launches SET budgets=$2,daily_budget=$3,updated_at=now() WHERE id=$1',[l.id,current,Object.values(current).reduce((n:number,v)=>n+(Number(v)||0),0)]);
   }
  }
  const live=h.adSets.filter(s=>s.status!=='ARCHIVED'&&s.status!=='DELETED');
  for(const a of h.ads)if(a.status==='PAUSED'&&(!a.adSetId||live.some(s=>s.id===a.adSetId)))await metaBff(`${bff(acc)}/ads/${a.id}/activate`,undefined,'POST');
  for(const s of live)if(s.status==='PAUSED')await metaBff(`${bff(acc)}/adsets/${s.id}/activate`,undefined,'POST');
  const campaignStatus=String(raw?.campaign?.status??raw?.status??'').toUpperCase();
  if(campaignStatus!=='ACTIVE')await metaBff(`${bff(acc)}/campaigns/${cid}/activate`,undefined,'POST');
  await save({...r,state:'done',nextAt:null,error:null},true);
  console.log('[campaign-start]',JSON.stringify({launch:l.id,campaign:cid,market:l.market_id,done:true}));
  return {kind:'done',waitMs:0};
 }catch(e){
  const error=message(e);
  if(throttled(error)){
   const wait=Math.max(retryAfterMs(error),15_000);
   await save({...r,nextAt:new Date(now.getTime()+wait).toISOString(),error:null});
   console.log('[campaign-start]',JSON.stringify({launch:l.id,market:l.market_id,pause:Math.round(wait/1000)}));
   return {kind:'pause',waitMs:retryAfterMs(error)};
  }
  const attempts=(r.attempts??0)+1;
  await save(attempts>=START_MAX?{...r,state:'failed',attempts,nextAt:null,error}:{...r,attempts,nextAt:new Date(now.getTime()+START_GAP_MS).toISOString(),error});
  console.error('[campaign-start]',JSON.stringify({launch:l.id,market:l.market_id,attempts,error}));
  return {kind:'error',waitMs:0};
 }
}

/** Zlecenia startu do wykonania teraz — po kolei (najstarsze kliknięcie pierwsze). Krótka lokalna przerwa (kilka sekund) — czeka i ponawia
 *  w tym samym przebiegu, gdy starcza czasu; przerwa Meta kończy przebieg (dotyczy całego konta), resztę zrobi kolejny takt. */
async function runCampaignStarts(o:{productId?:string;deadline:number}){
 const out={started:0,paused:0,errors:0};
 const due=(await baza().query(`SELECT id FROM meta_launches WHERE start_request->>'state'='waiting' AND started_at IS NULL AND meta_campaign_id IS NOT NULL
  AND ($1::uuid IS NULL OR product_id=$1) AND COALESCE((start_request->>'nextAt')::timestamptz,'-infinity')<=now()
  ORDER BY start_request->>'requestedAt',created_at LIMIT 30`,[o.productId??null])).rows;
 for(const {id} of due){
  if(Date.now()>o.deadline)break;
  // Wyłączność kroku: kliknięcie w panelu i takt workera nie włączają tej samej kampanii naraz.
  const claim=async()=>(await baza().query(`UPDATE meta_launches SET start_request=start_request||jsonb_build_object('lockedUntil',now()+make_interval(secs=>$2))
   WHERE id=$1 AND start_request->>'state'='waiting' AND started_at IS NULL AND COALESCE((start_request->>'lockedUntil')::timestamptz,'-infinity')<=now() RETURNING *`,[id,START_LOCK_MS/1000])).rows[0];
  let l=await claim(),r=l?await startCampaign(l):null;
  while(r?.kind==='pause'&&r.waitMs>0&&r.waitMs<=SHORT_PAUSE_MS&&Date.now()+r.waitMs+1000<o.deadline){
   await new Promise(done=>setTimeout(done,r!.waitMs+500));
   l=await claim();r=l?await startCampaign(l):null;
  }
  if(!r)continue;
  if(r.kind==='done')out.started++;else if(r.kind==='error')out.errors++;else{out.paused++;break;}
 }
 return out;
}
/** Krok workera sprzedaży (co minutę): zlecenia startu kampanii, także po przerwie Meta i po restarcie aplikacji. */
export async function campaignStartTick(){
 const out=await runCampaignStarts({deadline:Date.now()+45_000});
 if(out.started||out.paused||out.errors)console.log('[campaign-start]',JSON.stringify({tick:out}));
 return out;
}

/** „Wznów” po wyczerpaniu prób: kraj (publikacja albo kampania) wraca do kolejki od razu (kampania bez okna na wybór kreacji);
 *  store — wersja sklepu kraju po odmowie, wstrzymaniu albo usunięciu (store-versions.ts resumeStoreVersion). */
export async function resumeFinale(productId:string,kind:Step['kind']|'store',marketId:string){
 await productOrThrow(productId);
 if(kind==='store')return resumeStoreVersion(productId,marketId);
 if(kind==='publish'){await baza().query("DELETE FROM product_finale_steps WHERE product_id=$1 AND kind='publish' AND market_id=$2",[productId,marketId]);return publishProduct(productId);}
 await baza().query("UPDATE product_finale_steps SET state='settling',attempts=0,reason=NULL,next_attempt_at=now(),updated_at=now() WHERE product_id=$1 AND kind='campaign' AND target=$2",[productId,marketId]);
 // Niepełna kampania kraju z nieudanego startu: nowa pula prób dokończenia (worker, najbliższy takt).
 for(const l of (await baza().query(`SELECT id FROM meta_launches WHERE product_id=$1 AND COALESCE(market_id,'${LEGACY_MARKET_ID}')=$2 AND status='failed' AND meta_campaign_id IS NOT NULL`,[productId,marketId])).rows)await resumeCompletion(l.id);
 return null;
}
/** Wybór kreacji do kampanii kraju = ulubione (serduszko): własna po pliku albo kopia konkurencji — także na jej odpowiednikach
 *  w pozostałych krajach (market-favorites.ts: ta sama kopia albo oryginał „Własnej” i jej tłumaczenia). */
export async function setCampaignFavorite(productId:string,assetId:string,value:boolean):Promise<string[]>{
 await productOrThrow(productId);
 const own=await baza().query('UPDATE own_creatives SET ulubiona=$3 WHERE product_id=$1 AND asset_id=$2 RETURNING id',[productId,assetId,value]);
 // Zwraca pliki odpowiedników, które dostały tę decyzję (kopie — po pliku, „Własne” — plik kreacji).
 if(!own.rowCount){await setCopyFavorite(productId,assetId,value);return propagateFavorite(productId,assetId,value);}
 const keys:string[]=[];for(const r of own.rows)keys.push(...await propagateOwnFavorite(productId,String(r.id),value));
 if(!keys.length)return [];
 return (await baza().query('SELECT asset_id FROM own_creatives WHERE product_id=$1 AND id=ANY($2::uuid[]) AND asset_id IS NOT NULL',[productId,keys])).rows.map((r:Row)=>String(r.asset_id));
}
/** Serduszko przy kreacji spoza kampanii, która już powstała (campaign-additions.ts): serduszko jak zawsze
 *  (z odpowiednikami w krajach) i zlecenie dołożenia tej reklamy do kampanii krajów, które ją mają gotową; pierwsze podejście
 *  od razu (do ok. 20 s), resztę — także po przerwie Meta — kończy worker. */
export async function addToCampaigns(productId:string,assetId:string){
 const counterparts=await setCampaignFavorite(productId,assetId,true);
 const queued=await queueCampaignAdditions(productId,[assetId,...counterparts]);
 if(queued.length)await runCampaignAdditions({productId,deadline:Date.now()+20_000});
 return {queued};
}

/** Finał produktu dla panelu (GET /api/products/:id/finale, lista „Kraje produktu”, strona kampanii). */
export async function finaleView(productId:string){
 const now=new Date();
 const [publish,campaign]=await Promise.all([publishFacts(productId,now),campaignFacts(productId,now)]);
 return {product_id:productId,publish,campaign};
}
export type FinaleView=Awaited<ReturnType<typeof finaleView>>;

/**
 * Krok product_finale workera sprzedaży (commerce-worker.ts, co minutę pod blokadą doradczą): publikacja produktów ze zgodą, które mają
 * budowę po zaliczonym odbiorze, i wstrzymane kampanie krajów ze sklepem live bez kampanii (najwyżej CAMPAIGN_LIMIT startów na takt).
 */
export async function finaleTick(now=new Date()){
 const out={published:[] as string[],created:[] as string[],waiting:[] as string[],refused:[] as string[]},errors:string[]=[];
 const pub=(await baza().query(`SELECT c.product_id FROM product_publish_consent c JOIN ai_product_search_results p ON p.id=c.product_id AND p.deleted_at IS NULL WHERE c.revoked_at IS NULL
  AND EXISTS(SELECT 1 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE d.source='ai' AND d.product_id=c.product_id AND r.build_mode='full' AND r.deleted_at IS NULL
   AND r.status='awaiting_publish' AND r.report->>'passed'='true') ORDER BY c.approved_at LIMIT 50`)).rows;
 for(const r of pub){
  try{const x=await publishProduct(String(r.product_id),now);out.published.push(...x.published);out.waiting.push(...x.waiting);out.refused.push(...x.refused);}
  catch(e){errors.push(`${String(r.product_id).slice(0,8)} publikacja: ${message(e)}`);}
 }
 if(autoCampaignsEnabled()){
  // Produkty ze sklepem kraju live, w którego kraju nie ma jeszcze kampanii w Meta ani startu w toku.
  const camp=(await baza().query(`SELECT DISTINCT m.source_product_id AS product_id FROM autonomous_product_map m JOIN ai_product_search_results p ON p.id=m.source_product_id AND p.deleted_at IS NULL
   JOIN stores s ON s.product_id=m.product_id AND s.payment_mode='live' AND s.live_url IS NOT NULL
   WHERE m.source='ai' AND NOT EXISTS(SELECT 1 FROM meta_launches l WHERE l.product_id=m.source_product_id AND COALESCE(l.market_id,'${LEGACY_MARKET_ID}')=COALESCE(s.market->>'id','${LEGACY_MARKET_ID}')
    AND (l.meta_campaign_id IS NOT NULL OR l.status IN ('validating','accepted','processing'))) LIMIT 200`)).rows;
  for(const r of camp){
   const left=CAMPAIGN_LIMIT-out.created.length;if(left<=0)break;
   try{const x=await createPausedCampaigns(String(r.product_id),left,now);out.created.push(...x.created);out.waiting.push(...x.waiting);out.refused.push(...x.refused);}
   catch(e){errors.push(`${String(r.product_id).slice(0,8)} kampanie: ${message(e)}`);}
  }
 }
 if(errors.length)throw new Error(errors.join(' · '));
 return out;
}
