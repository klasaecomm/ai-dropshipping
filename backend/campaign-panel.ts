import {baza} from './db';
import {metaBff} from './commerce-meta';
import {CommerceError,UUID} from './commerce-stripe';
import {campaignOverview} from './meta-ads';
import {campaignAppView} from './meta-autostop';
import {accountState,saveCampaignStates,withDelivery} from './campaign-state';
import type {Period} from './commerce-finance';
import {defaultMetaAccount} from './meta-link';
import {LEGACY_MARKET_ID} from './markets';
// Panel kampanii produktu:
// 0 warunki (sklep na własnej domenie z kasą live, piksel, konto, kreacje — per kraj produktu) → 1 Strona marki (założona, uzupełniona i udostępniona
// do reklam) → 2 kampania → 3 monitoring. Tu dane kroków 1 i 3, których nie ma w launchOptions: dostęp do reklam ze Strony marki
// (odczyt exchange'u przez BFF, bez zapisu w Meta) i kampanie produktu z wynikami, zestawami, reklamami i automatem.
type Row=Record<string,any>;
const text=(v:unknown,max=300)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
export const PAGE_ID=/^[0-9]{5,30}$/;
export type PromotionStatus='ELIGIBLE'|'ABSENT'|'UNVERIFIED';
/** retryAt: koniec przerwy Meta (blokada zapytań konta reklamowego), gdy trwa — wtedy Strony się nie sprawdza. */
export type PagePromotion={status:PromotionStatus;code:string|null;error:string|null;checkedAt:string;retryAt:string|null};
/** Kod bramki Meta: Meta chwilowo ogranicza zapytania konta, Strona nie była sprawdzana — to nie brak dostępu. */
export const RATE_LIMITED='META_RATE_LIMITED';
/** Świeży odczyt najwyżej co 2 min na konto i Stronę (każde otwarcie panelu nie woła Meta); „Sprawdź ponownie” = fresh. */
const FRESH_MS=2*60_000;
const future=(v:unknown,now=Date.now())=>{const t=v?new Date(v as string).getTime():NaN;return Number.isFinite(t)&&t>now?new Date(t).toISOString():null;};
const view=(r:Row,now=Date.now()):PagePromotion=>({status:r.status,code:r.code??null,error:r.error??null,checkedAt:new Date(r.checked_at).toISOString(),retryAt:future(r.retry_at,now)});
const STATUSES:PromotionStatus[]=['ELIGIBLE','ABSENT','UNVERIFIED'];
/** Odpowiedź BFF → status, kod, powód (odczyt: tylko przy UNVERIFIED; przygotowanie: przy każdym braku) i koniec przerwy (tylko przy META_RATE_LIMITED). */
function parse(r:any,reasonWhenAbsent:boolean):{status:PromotionStatus;code:string|null;error:string|null;retryAt:string|null}{
 const status:PromotionStatus=STATUSES.includes(r?.status)?r.status:'UNVERIFIED',code=text(r?.code,60)||null;
 const error=status==='UNVERIFIED'||status==='ABSENT'&&reasonWhenAbsent?text(r?.message)||'Meta nie potwierdziła dostępu do Strony.':null;
 return {status,code,error,retryAt:code===RATE_LIMITED?future(r?.retryAt)??new Date(Date.now()+60_000).toISOString():null};
}
/**
 * Zapis wyniku. Przerwa Meta nie zmienia tego, co już wiadomo: przy znanym ELIGIBLE/ABSENT zapisuje się tylko koniec przerwy
 * (blokada po starcie jednego kraju nie nadpisuje gotowej Strony „brakiem dostępu do reklam”); bez znanego stanu — UNVERIFIED z kodem przerwy.
 */
async function save(accountId:string,pageId:string,r:{status:PromotionStatus;code:string|null;error:string|null;retryAt:string|null},now:Date){
 if(r.code===RATE_LIMITED){
  const kept=(await baza().query(`UPDATE meta_page_promotions SET retry_at=$3 WHERE account_id=$1 AND page_id=$2 AND status IN ('ELIGIBLE','ABSENT') RETURNING *`,[accountId,pageId,r.retryAt])).rows[0];
  if(kept)return view(kept,now.getTime());
 }
 const row=(await baza().query(`INSERT INTO meta_page_promotions(account_id,page_id,status,code,error,checked_at,retry_at) VALUES($1,$2,$3,$4,$5,$6,$7)
  ON CONFLICT(account_id,page_id) DO UPDATE SET status=EXCLUDED.status,code=EXCLUDED.code,error=EXCLUDED.error,checked_at=EXCLUDED.checked_at,retry_at=EXCLUDED.retry_at RETURNING *`,
  [accountId,pageId,r.status,r.code,r.error,now,r.retryAt])).rows[0];
 return view(row,now.getTime());
}
/**
 * Czy token konta reklamowego może reklamować ze Strony (reklamy tylko ze Strony marki; Strona nieprzypisana
 * użytkownikowi systemowemu konta daje odmowę PAGE_NOT_PROMOTABLE). Exchange czyta świeżo
 * promote_pages konta, potem /me/accounts z ADVERTISE. Awaria odczytu = UNVERIFIED z powodem;
 * w czasie przerwy Meta (retryAt) nie pyta wcale, także po „Sprawdź ponownie” — exchange i tak by nie zapytał.
 */
export async function pagePromotion(accountId:string,pageId:string,fresh=false,now=Date.now()):Promise<PagePromotion>{
 if(!UUID.test(accountId)||!PAGE_ID.test(pageId))throw new CommerceError('Nieprawidłowe konto Meta albo Strona.',400);
 const cached=(await baza().query('SELECT * FROM meta_page_promotions WHERE account_id=$1 AND page_id=$2',[accountId,pageId])).rows[0];
 if(cached&&future(cached.retry_at,now))return view(cached,now);
 if(cached&&!fresh&&now-new Date(cached.checked_at).getTime()<FRESH_MS)return view(cached,now);
 let r:ReturnType<typeof parse>;
 try{r=parse(await metaBff(`/bff/meta/accounts/${accountId}/page-promotion?pageId=${pageId}`,undefined,undefined,30_000),false);}
 catch(e){r={status:'UNVERIFIED',code:null,error:text(e instanceof Error?e.message:String(e))||'Nie udało się połączyć z Meta.',retryAt:null};}
 if(r.status!=='ELIGIBLE')console.log('[page-promotion]',JSON.stringify({accountId,pageId,status:r.status,code:r.code,retryAt:r.retryAt}));
 return save(accountId,pageId,r,new Date(now));
}
/** Explicit, idempotent setup by the unified Meta administrator; GETs remain read-only. */
export async function ensurePageAccess(accountId:string,pageId:string):Promise<PagePromotion>{
 if(!UUID.test(accountId)||!PAGE_ID.test(pageId))throw new CommerceError('Nieprawidłowe konto Meta albo Strona.',400);
 const r=parse(await metaBff(`/bff/meta/accounts/${accountId}/page-access?pageId=${pageId}`,{},'POST',65_000),true);
 return save(accountId,pageId,r,new Date());
}
/** Newly created Pages and failed/incomplete assignments are handled by the durable commerce worker. */
export async function pageAccessTick(){
 const pages=(await baza().query(`SELECT DISTINCT f.page_id FROM facebook_pages f
  WHERE f.page_id IS NOT NULL AND f.page_id ~ '^[0-9]{5,30}$' AND f.status='ready'
  AND NOT EXISTS(SELECT 1 FROM ai_product_search_results p WHERE p.id=f.product_id AND p.deleted_at IS NOT NULL)
  ORDER BY f.page_id`)).rows;
 if(!pages.length)return {checked:0};
 const account=await defaultMetaAccount();
 const due=(await baza().query(`SELECT f.page_id FROM (SELECT DISTINCT page_id FROM facebook_pages WHERE page_id=ANY($2::text[])) f
  LEFT JOIN meta_page_promotions p ON p.account_id=$1 AND p.page_id=f.page_id
  WHERE (p.retry_at IS NULL OR p.retry_at<=now()) AND (p.checked_at IS NULL OR p.checked_at<now()-CASE WHEN p.status='ELIGIBLE' THEN interval '6 hours' ELSE interval '5 minutes' END)
  ORDER BY p.checked_at NULLS FIRST LIMIT 1`,[account.id,pages.map(p=>p.page_id)])).rows;
 const results=[];
 for(const row of due)results.push({pageId:row.page_id,...await ensurePageAccess(account.id,row.page_id)});
 return {checked:results.length,results};
}
/** Before a launch, repair missing access once and still require a provider readback. */
export async function promotionBeforeLaunch(accountId:string,pageId:string){
 const first=await pagePromotion(accountId,pageId).catch(()=>null);
 if(first?.status==='ELIGIBLE')return first;
 const prepared=await ensurePageAccess(accountId,pageId).catch(()=>null);
 return prepared?.status==='ELIGIBLE'?prepared:first?.status==='ABSENT'?first:prepared??first;
}

/**
 * Witryna, którą agent dostał przy ostatnim udanym przebiegu Strony (wiersz „- Witrynę: …” polecenia, facebook-pages.ts pagePrompt).
 * Strona założona przed publikacją sklepu nie ma jego adresu  — krok Strony proponuje wtedy „Dopisz adres sklepu”.
 */
export async function pageWebsite(productId:string):Promise<string|null>{
 const r=(await baza().query(`SELECT substring(request->>'prompt' from '- Witrynę: ([^\\n]+)') AS website FROM facebook_page_runs
  WHERE product_id=$1 AND outcome IN ('created','existing') ORDER BY created_at DESC LIMIT 1`,[productId])).rows[0];
 return text(r?.website,500)||null;
}

/**
 * Monitoring kampanii produktu: kampanie z jego startów w panelu (także nieudanych, po których kampania została w Meta) z kontem,
 * wynikami okresu, zestawami, reklamami, automatem wyłączania i jego harmonogramem. Kampanie, których Meta już nie pokazuje
 * (usunięte, zarchiwizowane bez wydatków), idą w `missing`.
 */
export async function productCampaigns(productId:string,preset:Period){
 if(!UUID.test(productId))throw new CommerceError('Wybierz produkt.',400);
 const launches=(await baza().query(`SELECT account_id,meta_campaign_id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id FROM meta_launches WHERE product_id=$1 AND meta_campaign_id IS NOT NULL ORDER BY created_at DESC`,[productId])).rows;
 if(!launches.length)return {account:null,campaigns:[],results:null,resultsError:null,app:null,missing:[] as string[],markets:{} as Record<string,string>};
 // Kampanie produktu idą z jednego konta (domyślne konto panelu); starsze z innego konta zostają w historii startów.
 const accountId=String(launches[0].account_id),ids=[...new Set(launches.filter((l:Row)=>String(l.account_id)===accountId).map((l:Row)=>String(l.meta_campaign_id)))];
 const [overview,account]=await Promise.all([campaignOverview(accountId,preset,new Set(ids)),metaBff(`/bff/meta/accounts/${accountId}`).catch(()=>null)]);
 const app=await campaignAppView(ids).catch(e=>({autostop:null,campaigns:{},error:e instanceof Error?e.message:String(e)}));
 // Faktyczny stan kampanii i zestawów (shared/campaign-delivery.ts), zapisany od razu dla kroku „Kampania” i „Wymaga uwagi”.
 const state=await accountState(accountId),campaigns=withDelivery(overview.campaigns,app.campaigns as Record<string,any>,state);
 await saveCampaignStates(accountId,campaigns.map(c=>({id:c.id,delivery:c.delivery})),state).catch(e=>console.error('[campaign-state]',e instanceof Error?e.message:String(e)));
 const shown=new Set(overview.campaigns.map(c=>c.id));
 const act=String(account?.metaAccountId??'').trim();
 return {account:{id:accountId,name:text(account?.name,200)||accountId,metaAccountId:/^act_[0-9]+$/.test(act)?act:null,currency:text(account?.currency,3).toUpperCase()||null},
  campaigns,results:overview.results,resultsError:overview.resultsError,app,missing:ids.filter(id=>!shown.has(id)),
  // Kraj każdej kampanii (osobna kampania na kraj) — monitoring grupuje po krajach także bez danych automatu.
  markets:Object.fromEntries(launches.filter((l:Row)=>String(l.account_id)===accountId).map((l:Row)=>[String(l.meta_campaign_id),String(l.market_id)]))};
}
