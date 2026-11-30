// Kreacje dokładane do kampanii kraju, która już powstała: kolejne zdjęcia lub filmy z serduszkiem dochodzą
// do istniejącej kampanii, zamiast komunikatu, że zmiana serduszek jej nie zmienia.
// W panelu kampanii serduszko przy kreacji spoza kampanii (zawsze z potwierdzeniem) to zlecenie: ta kreacja i jej
// odpowiedniki (ta sama reklama w pozostałych krajach, market-favorites.ts) dostają serduszko, a w każdym kraju, który ma już
// kampanię w Meta (start „completed”), idą do zestawu swojego typu — zdjęcia albo wideo. Bez zestawu tego typu powstaje nowy
// z domyślnym budżetem (panel mówi o tym w potwierdzeniu). Kampania uruchomiona → reklama od razu ACTIVE; wstrzymana, przed
// „Uruchom kampanię” → PAUSED (start włącza wszystkie reklamy kampanii, product-finale.ts startCampaign).
// Dokłada tylko to kliknięcie: serduszka z Reklam i ulubione ponad 10 sprzed startu działającej kampanii same jej nie zmieniają
// (nic nie wchodzi do działającej kampanii bez decyzji).
// Zlecenie zapisane w bazie przed wywołaniem Meta (meta_campaign_additions, nazwa reklamy przed wysłaniem); zgubiona odpowiedź
// uzgadniana po nazwie w świeżej strukturze kampanii — nigdy ślepe ponowienie. Przerwa Meta czeka bez liczenia prób; 3 nieudane
// próby albo błąd nieodnawialny → powód przy kafelku i ponowne serduszko w panelu (nowa pula prób).
import {baza} from './db';
import {metaBff} from './commerce-meta';
import {CommerceError} from './commerce-stripe';
import {creativeRenderUrl} from './meta-creative-source';
import {metaAccountInfo} from './meta-link';
import {LEGACY_MARKET_ID,marketProfile} from './markets';
import {parseHierarchy} from './meta-ads';
import {adPage} from './facebook-pages';
import {adName,adSetMedia,adSetName,creativeDna,fallbackDna,uniqueNames,type Media} from './meta-naming';
import {DEFAULT_ADSET_BUDGET,NO_BRAND_PAGE,landingUrl,marketTag,ourBrand,productMarketIds,readyCreatives,retryAfterMs,storeOf,type LaunchCreative} from './meta-launch';
import {classifyFailure,failureLine} from '../shared/failure-reason';

type Row=Record<string,any>;
const LONG=180_000,MAX_ATTEMPTS=3,GAP_MS=2*60_000,LOCK_S=240;
const text=(v:unknown,max:number)=>(v instanceof Error?v.message:String(v??'')).replace(/\s+/g,' ').trim().slice(0,max);
const throttled=(m:string)=>/rate limit|retry after|META_RATE_LIMITED|ogranicza\w* zapyta|too many calls/i.test(m);
/** Błąd bez odpowiedzi serwera (limit czasu, zerwane połączenie): reklama mogła powstać. */
const unknownOutcome=(m:string)=>/abort|timeout|fetch failed|socket|ECONN|network/i.test(m);
const bff=(accountId:string)=>`/bff/meta/accounts/${accountId}`;
const LIVE_SET=(s:{status:string})=>s.status!=='ARCHIVED'&&s.status!=='DELETED';

/** Kampania kraju, do której można dokładać: najnowszy start kraju z kampanią w Meta, zakończony (nie w toku, nie niepełny). */
const CAMPAIGN_SQL=`SELECT DISTINCT ON (COALESCE(market_id,'${LEGACY_MARKET_ID}')) * FROM meta_launches WHERE product_id=$1 AND meta_campaign_id IS NOT NULL
 ORDER BY COALESCE(market_id,'${LEGACY_MARKET_ID}'),created_at DESC`;
async function campaigns(productId:string){
 return new Map((await baza().query(CAMPAIGN_SQL,[productId])).rows.filter((l:Row)=>l.status==='completed').map((l:Row)=>[String(l.market_id??LEGACY_MARKET_ID),l]));
}
/** Uruchomiona kampania (pierwsze „Wznów”/„Uruchom kampanię” albo start z „Uruchom od razu”) — nowe reklamy od razu ACTIVE. */
const running=(l:Row)=>!!l.started_at||l.payload?.publish===true;

/** Stan kreacji w kampaniach krajów produktu dla panelu: co jest w kampanii (start i dołożone), co się dokłada, co nie doszło. */
export async function campaignAdditionsView(productId:string){
 const [byMarket,rows]=await Promise.all([campaigns(productId),
  baza().query('SELECT a.launch_id,a.asset_id,a.state,a.reason FROM meta_campaign_additions a JOIN meta_launches l ON l.id=a.launch_id WHERE l.product_id=$1',[productId]).then(r=>r.rows)]);
 const out=new Map<string,{assets:string[];additions:{asset_id:string;state:'waiting'|'refused';reason:string|null}[]}>();
 for(const [market,l] of byMarket){
  const mine=rows.filter((r:Row)=>r.launch_id===l.id);
  out.set(market,{assets:[...new Set([...(l.asset_ids??[]).map(String),...mine.filter((r:Row)=>r.state==='done').map((r:Row)=>String(r.asset_id))])],
   additions:mine.filter((r:Row)=>r.state!=='done').map((r:Row)=>({asset_id:String(r.asset_id),state:r.state,reason:r.reason??null}))});
 }
 return out;
}

/**
 * Zlecenie z panelu: kreacje (kliknięta i jej odpowiedniki) do kampanii krajów, które już je mają gotowe do reklam i jeszcze nie
 * w kampanii. Odmówione wcześniej wracają do kolejki z nową pulą prób. Zwraca kraje i kreacje, które czekają na Meta.
 */
export async function queueCampaignAdditions(productId:string,assetIds:string[]){
 const wanted=new Set(assetIds.map(String)),queued:{market_id:string;asset_id:string}[]=[];
 const byMarket=await campaigns(productId);
 for(const [market,l] of byMarket){
  const ready=(await readyCreatives(productId,market)).filter(c=>wanted.has(c.assetId));
  const inStart=new Set((l.asset_ids??[]).map(String));
  for(const c of ready){
   if(inStart.has(c.assetId))continue;
   const r=(await baza().query(`INSERT INTO meta_campaign_additions(launch_id,asset_id) VALUES($1,$2)
    ON CONFLICT(launch_id,asset_id) DO UPDATE SET state='waiting',attempts=0,next_at=NULL,reason=NULL,error=NULL,updated_at=now() WHERE meta_campaign_additions.state='refused'
    RETURNING state`,[l.id,c.assetId])).rows[0];
   if(r)queued.push({market_id:market,asset_id:c.assetId});
  }
 }
 if(queued.length)console.log('[campaign-additions]',JSON.stringify({product:productId,queued}));
 return queued;
}

/** Zestaw kampanii dla typu kreacji: zestaw tego typu ze startu (po nazwie), a bez niego dowolny żywy zestaw tego typu. */
function adSetFor(l:Row,h:ReturnType<typeof parseHierarchy>,media:Media){
 const planned=(Array.isArray(l.payload?.adSets)?l.payload.adSets:[]).map((s:Row)=>String(s?.name??'')).filter((n:string)=>adSetMedia(n)===media);
 const live=h.adSets.filter(LIVE_SET);
 return live.find(s=>planned.includes(s.name))??live.find(s=>adSetMedia(s.name)===media)??null;
}
const creativeRequest=(c:LaunchCreative,name:string,link:string,pageId:string)=>({name,headline:c.headline||undefined,primaryText:c.primaryText||undefined,cta:'SHOP_NOW',landingUrl:link,
 format:c.media==='video'?'SINGLE_VIDEO':'SINGLE_IMAGE',libraryCreativeId:c.assetId,renderUrl:creativeRenderUrl(c.assetId),checksum:c.sha256,pageId});
const save=(id:string,fields:Record<string,unknown>)=>{
 const keys=Object.keys(fields);
 return baza().query(`UPDATE meta_campaign_additions SET ${keys.map((k,i)=>`${k}=$${i+2}`).join(',')},locked_until=NULL,updated_at=now() WHERE id=$1 RETURNING *`,[id,...keys.map(k=>fields[k])]).then(r=>r.rows[0]);
};
const refuse=(row:Row,error:string,attempts=row.attempts)=>save(row.id,{state:'refused',attempts,error:text(error,1000),reason:failureLine(classifyFailure(error)).slice(0,500),next_at:null});

/** Jedno podejście do zlecenia: nazwa reklamy zapisana przed wysłaniem, zestaw typu kreacji albo nowy zestaw, uzgodnienie po nazwie. */
async function addOne(row:Row):Promise<'done'|'pause'|'error'|'refused'>{
 const l=(await baza().query('SELECT * FROM meta_launches WHERE id=$1',[row.launch_id])).rows[0];
 if(!l?.meta_campaign_id||l.status!=='completed'){await refuse(row,'Kampania kraju nie jest gotowa do dokładania reklam.');return 'refused';}
 const market=marketProfile(l.market_id??LEGACY_MARKET_ID);if(!market){await refuse(row,'Nieznany rynek kampanii.');return 'refused';}
 const creative=(await readyCreatives(l.product_id,market.id)).find(c=>c.assetId===String(row.asset_id));
 if(!creative){await refuse(row,`Kreacja nie jest już gotowa do reklam na rynek ${market.pl.kraj}.`);return 'refused';}
 const acc=String(l.account_id),cid=String(l.meta_campaign_id);
 try{
  const read=async(fresh:boolean)=>parseHierarchy(fresh?await metaBff(`${bff(acc)}/campaigns/${cid}/refresh`,undefined,'POST',LONG):await metaBff(`${bff(acc)}/campaigns/${cid}/hierarchy`));
  let h=await read(false);
  // Poprzednie podejście wysłało tę reklamę (zgubiona odpowiedź): jest w kampanii pod swoją nazwą → gotowe, bez drugiego wysłania.
  if(row.ad_name){
   const found=h.ads.find(a=>a.name===row.ad_name)??(h=await read(true)).ads.find(a=>a.name===row.ad_name);
   if(found){await save(row.id,{state:'done',meta_ad_id:found.id,meta_adset_id:found.adSetId,error:null,reason:null,next_at:null});return 'done';}
  }
  const store=await storeOf(l.product_id,market.id);if(!store?.live_url)throw new CommerceError(`Sklep produktu na rynek ${market.pl.kraj} nie jest opublikowany.`,409);
  const page=await adPage(l.product_id);if(!page)throw new CommerceError(NO_BRAND_PAGE,409);
  const brand=text(await ourBrand(l.product_id,store.brand),60);if(!brand)throw new CommerceError('Kampania idzie zawsze pod naszą marką — najpierw zatwierdź markę produktu.',409);
  const tag=marketTag(market),dna=(await creativeDna(l.product_id,[creative.assetId])).get(creative.assetId)??fallbackDna(creative.media,(l.asset_ids?.length??0)+1);
  const name=row.ad_name??uniqueNames([adName({brand,tag,dna})],h.ads.map(a=>a.name))[0];
  if(!row.ad_name)row=await save(row.id,{ad_name:name});
  const status=running(l)?'ACTIVE':'PAUSED',link=landingUrl(store.live_url),ad={name,status,productId:l.product_id,creative:creativeRequest(creative,name,link,page.id)};
  const set=adSetFor(l,h,creative.media);
  let adId:string|null=null,adSetId:string|null=set?.id??null;
  if(set){
   const r=await metaBff(`${bff(acc)}/adsets/${set.id}/ads`,ad,'POST',LONG);
   adId=/^\d{5,30}$/.test(String(r?.id??''))?String(r.id):null;
  }else{
   // Kampania bez zestawu tego typu: nowy zestaw jak przy starcie (MARKA_KRAJ_WIDEO / _ZDJECIA), domyślny budżet, ta sama Strona marki.
   const account=await metaAccountInfo(acc);if(!account.pixelId)throw new CommerceError(`Konto Meta „${account.name}” nie ma piksela.`,409);
   const setName=uniqueNames([adSetName({brand,tag,media:creative.media})],h.adSets.map(s=>s.name))[0];
   const r=await metaBff(`${bff(acc)}/campaigns/${cid}/adsets`,{name:setName,countries:market.meta_countries,dailyBudget:DEFAULT_ADSET_BUDGET,status,optimizationGoal:'OFFSITE_CONVERSIONS',
    promotedObjectJson:JSON.stringify({pixel_id:account.pixelId,custom_event_type:'PURCHASE'}),pageId:page.id,ads:[{name,productId:l.product_id,creative:{...ad.creative,pageId:undefined}}]},'POST',LONG);
   adSetId=/^\d{5,30}$/.test(String(r?.adSet?.id??''))?String(r.adSet.id):null;
   const failure=(Array.isArray(r?.failures)?r.failures:[]).find((f:Row)=>f?.name===name);
   if(failure)throw new Error(text(failure.message,1000)||'Meta nie dodała reklamy do nowego zestawu.');
   // Budżet nowego zestawu w zapisie kampanii: „Uruchom kampanię” zmienia go jak pozostałe, panel liczy dzienny budżet.
   await baza().query(`UPDATE meta_launches SET budgets=COALESCE(budgets,'{}'::jsonb)||jsonb_build_object($2::text,$3::int),daily_budget=daily_budget+$3,updated_at=now() WHERE id=$1 AND NOT (COALESCE(budgets,'{}'::jsonb) ? $2)`,
    [l.id,creative.media,DEFAULT_ADSET_BUDGET]);
  }
  if(!adId){const found=(await read(true)).ads.find(a=>a.name===name);adId=found?.id??null;adSetId=found?.adSetId??adSetId;}
  if(!adId)throw new Error('Meta nie potwierdziła reklamy w kampanii.');
  await save(row.id,{state:'done',meta_ad_id:adId,meta_adset_id:adSetId,error:null,reason:null,next_at:null});
  console.log('[campaign-additions]',JSON.stringify({added:row.id,launch:l.id,campaign:cid,market:market.id,asset:creative.assetId,ad:adId,adSet:adSetId,status,newSet:!set}));
  return 'done';
 }catch(e){
  const error=text(e,1000)||'Meta nie dodała reklamy.';
  if(throttled(error)){await save(row.id,{next_at:new Date(Date.now()+Math.max(retryAfterMs(error),60_000)),error});return 'pause';}
  // Bez odpowiedzi: następne podejście najpierw szuka reklamy po nazwie (ad_name już zapisane) — bez liczenia próby.
  if(unknownOutcome(error)){await save(row.id,{next_at:new Date(Date.now()+GAP_MS),error});return 'error';}
  const attempts=(Number(row.attempts)||0)+1,final=e instanceof CommerceError||classifyFailure(error).kind!=='renewable'||attempts>=MAX_ATTEMPTS;
  if(final){await refuse(row,error,attempts);console.error('[campaign-additions]',JSON.stringify({refused:row.id,error}));return 'refused';}
  await save(row.id,{attempts,next_at:new Date(Date.now()+GAP_MS*attempts),error});
  return 'error';
 }
}

/** Zlecenia do wykonania teraz, po kolei (najstarsze kliknięcie pierwsze); przerwa Meta kończy przebieg (dotyczy konta). */
export async function runCampaignAdditions(o:{productId?:string;deadline:number}){
 const out={added:0,paused:0,errors:0,refused:0};
 const due=(await baza().query(`SELECT a.id FROM meta_campaign_additions a JOIN meta_launches l ON l.id=a.launch_id WHERE a.state='waiting'
  AND COALESCE(a.next_at,'-infinity')<=now() AND COALESCE(a.locked_until,'-infinity')<=now() AND ($1::uuid IS NULL OR l.product_id=$1) ORDER BY a.created_at LIMIT 20`,[o.productId??null])).rows;
 for(const {id} of due){
  if(Date.now()>o.deadline)break;
  // Wyłączność: kliknięcie w panelu i takt workera nie wysyłają tej samej reklamy naraz.
  const row=(await baza().query(`UPDATE meta_campaign_additions SET locked_until=now()+make_interval(secs=>$2),updated_at=now() WHERE id=$1 AND state='waiting'
   AND COALESCE(locked_until,'-infinity')<=now() RETURNING *`,[id,LOCK_S])).rows[0];
  if(!row)continue;
  const r=await addOne(row);
  if(r==='done')out.added++;else if(r==='refused')out.refused++;else if(r==='error')out.errors++;else{out.paused++;break;}
 }
 return out;
}
/** Krok workera sprzedaży (co minutę): zlecenia dołożenia kreacji, także po przerwie Meta i po restarcie aplikacji. */
export async function campaignAdditionsTick(){
 const out=await runCampaignAdditions({deadline:Date.now()+40_000});
 if(out.added||out.paused||out.errors||out.refused)console.log('[campaign-additions]',JSON.stringify({tick:out}));
 return out;
}
/** Kraje produktu z kampanią, do której można dokładać — do sprawdzeń panelu. */
export async function marketsWithCampaign(productId:string){
 const ids=await productMarketIds(productId,LEGACY_MARKET_ID),byMarket=await campaigns(productId);
 return ids.filter(id=>byMarket.has(id));
}
