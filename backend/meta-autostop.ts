import {z} from 'zod';
import {baza} from './db';
import {metaBff} from './commerce-meta';
import {CommerceError} from './commerce-stripe';
import {currentPrice,fetchRatesToPln} from './commerce-checkout';
import {META_ID,parseHierarchy,setStatus,type Node} from './meta-ads';
import {LEGACY_MARKET_ID,marketProfile} from './markets';
import {notStoredYet,storedInsights} from './meta-insights';
import {VAT_RATES} from '../shared/import-fees';
import {importFeeFor,storeShipFrom} from './import-fees';
import {refreshAfterChange} from './campaign-state';
import {STRIPE_FEE,floorPrice,MIN_MARGIN_SHARE,orderProfit} from '../shared/price-floor';
// Automat wyłączania zestawów: co 30 min dla kampanii uruchomionych z panelu, osobno dla
// każdego działającego zestawu: (a) wydał ≥ 1× cenę produktu i nie ma zakupu → pauza; (b) wydał ≥ 3× cenę, a ROAS jest
// poniżej progu opłacalności → pauza. Zakupy i przychód = większa z liczb Meta i naszych opłaconych zamówień z utm_term
// tego zestawu, więc zgubione zdarzenie nie wyłączy dobrego zestawu. Automat TYLKO pauzuje — nigdy nie włącza i nie zmienia
// budżetu. Zestaw wznowiony ręcznie po jego pauzie liczy od chwili wznowienia (bazowe sumy Meta), nie za te same dane.
// exchange daje wyniki z najwyżej 31 dni (time_range), więc zestaw starszy niż 31 dni jest oceniany za ostatnie 31 dni.
// META_AUTOSTOP=off wyłącza automat, =dry tylko zapisuje decyzje (bez pauzy).
// Kampania z panelu = każdy start z kampanią w Meta, także nieudany (start „failed” po limicie
// Meta może zostawić działającą kampanię, której automat biorący tylko „completed” by nie chronił).
type Row=Record<string,any>;
export type Rules={enabled:boolean;noSaleSpendX:number;roasCheckSpendX:number;minRoas:number|null};
export type RulesOverride={[K in keyof Rules]?:Rules[K]|null};
export const AUTOSTOP_DEFAULTS:Rules={enabled:true,noSaleSpendX:1,roasCheckSpendX:3,minRoas:null};
/** Stawki VAT kraju klienta — wspólne z cłem i opłatami UE (shared/import-fees.ts). */
export {VAT_RATES};
/** Prowizja Stripe (shared/price-floor.ts) — ta sama w progu opłacalności reklam i w najniższej cenie z zarobkiem. */
export {STRIPE_FEE};
export const autostopMode=():'on'|'dry'|'off'=>{const v=(process.env.META_AUTOSTOP??'on').trim().toLowerCase();return v==='off'||v==='dry'?v:'on';};
/** Najdłuższy zakres wyników z exchange: 31 dni łącznie z dzisiejszym. */
const RANGE_DAYS=30,DAY=86_400_000,STALE_MS=20*60_000;
export const autostopIntervalMin=()=>{const m=Number(process.env.META_AUTOSTOP_INTERVAL_MIN??30);return Number.isFinite(m)&&m>=5?m:30;};
const intervalMs=()=>autostopIntervalMin()*60_000;
const money=(v:number,currency:string)=>new Intl.NumberFormat('pl-PL',{style:'currency',currency}).format(v);
const times=(v:number)=>`${String(Math.round(v*100)/100).replace('.',',')}×`;

/** Próg opłacalności (przychód brutto ÷ wydatek): cena brutto ÷ (cena netto − koszt AliExpress z dostawą − cło i opłaty UE paczki
 *  − prowizja Stripe). Ceny w jednostkach drobnych jednej waluty (oferty sklepu). Przy narzucie ×4 i VAT 23% wychodzi ok. 1,85;
 *  cło i opłaty (ok. 27 zł na paczkę z Chin) liczymy dla zamówienia jednej sztuki — najgorszy przypadek. */
export function breakevenRoas(o:{price:number;cogs:number|null;currency:string;country:string;importFee?:number}):{roas:number|null;loss:boolean;reason?:string}{
 const vat=VAT_RATES[o.country.toUpperCase()];
 if(vat==null)return {roas:null,loss:false,reason:`brak stawki VAT dla kraju ${o.country}`};
 if(o.cogs==null||!(o.cogs>0))return {roas:null,loss:false,reason:'brak kosztu AliExpress w ofercie sklepu'};
 const fee=o.price*STRIPE_FEE.percent+(STRIPE_FEE.fixed[o.currency.toUpperCase()]??0),margin=o.price/(1+vat)-o.cogs-(o.importFee??0)-fee;
 if(margin<=0)return {roas:null,loss:true,reason:o.importFee?'cena nie pokrywa kosztu towaru, cła i opłat UE, VAT i prowizji':'cena nie pokrywa kosztu towaru, VAT i prowizji'};
 return {roas:Math.ceil(o.price/margin*100)/100,loss:false};
}
/** Najniższa cena brutto (jednostki drobne) bez straty na zamówieniu jednej sztuki: VAT, koszt z dostawą, cło i opłaty, prowizja Stripe. */
export function breakEvenPrice(o:{cogs:number;currency:string;country:string;importFee?:number}){
 const vat=VAT_RATES[o.country.toUpperCase()];if(vat==null)return null;
 const share=1/(1+vat)-STRIPE_FEE.percent;if(!(share>0))return null;
 return Math.ceil((o.cogs+(o.importFee??0)+(STRIPE_FEE.fixed[o.currency.toUpperCase()]??0))/share);
}
/** Nadpisanie zestawu bije nadpisanie kampanii, a to domyślne; null = dziedziczy. */
export function effectiveRules(campaign?:RulesOverride|null,adset?:RulesOverride|null):Rules{
 const out={...AUTOSTOP_DEFAULTS} as Record<string,unknown>;
 for(const o of [campaign,adset])for(const [k,v] of Object.entries(o??{}))if(v!=null&&k in out)out[k]=v;
 return out as Rules;
}
export type Window={spend:number;purchases:number;revenue:number;price:number;currency:string;breakeven:{roas:number|null;loss:boolean}};
export type Decision={pause:false;note?:string}|{pause:true;rule:'no_sale'|'low_roas';reason:string};
/** Decyzja dla jednego zestawu; kwoty w walucie konta (jednostki główne). */
export function decide(rules:Rules,w:Window):Decision{
 if(!rules.enabled)return {pause:false,note:'Automat wyłączony dla tego zestawu.'};
 if(!(w.price>0))return {pause:false,note:'Brak ceny produktu — automat nie ocenia zestawu.'};
 const noSale=w.price*rules.noSaleSpendX;
 if(w.purchases<=0&&w.spend>=noSale)return {pause:true,rule:'no_sale',
  reason:`Wydał ${money(w.spend,w.currency)} bez zakupu (próg ${money(noSale,w.currency)} = ${times(rules.noSaleSpendX)} ceny produktu).`};
 const check=w.price*rules.roasCheckSpendX;
 if(w.spend>=check){
  if(rules.minRoas==null&&w.breakeven.loss)return {pause:true,rule:'low_roas',
   reason:`Wydał ${money(w.spend,w.currency)} (≥ ${times(rules.roasCheckSpendX)} ceny), a cena nie pokrywa kosztów — każda sprzedaż to strata.`};
  const min=rules.minRoas??w.breakeven.roas,roas=w.spend>0?w.revenue/w.spend:0;
  if(min!=null&&roas<min)return {pause:true,rule:'low_roas',
   reason:`ROAS ${roas.toFixed(2).replace('.',',')} poniżej progu ${min.toFixed(2).replace('.',',')} po wydaniu ${money(w.spend,w.currency)} (≥ ${times(rules.roasCheckSpendX)} ceny).`};
 }
 return {pause:false};
}

/** Cena i koszt z opublikowanego sklepu produktu na rynek kampanii (jak wybór sklepu przy starcie kampanii). */
async function campaignBasis(productId:string,marketId:string){
 const store=(await baza().query(`SELECT s.id,s.product_id,s.payment_mode,s.autonomous_offer FROM autonomous_product_map m JOIN stores s ON s.product_id=m.product_id AND s.payment_mode='live'
  WHERE m.source='ai' AND m.source_product_id=$1 AND COALESCE(s.market->>'id','${LEGACY_MARKET_ID}')=$2 ORDER BY (s.live_url IS NOT NULL) DESC,s.created_at DESC LIMIT 1`,[productId,marketId])).rows[0];
 return storeEconomics(store,marketProfile(marketId)?.country??'PL');
}
/** Cena sklepu live, koszt z oferty, cło i opłaty UE paczki i próg opłacalności — dla automatu i alertu „sprzedaje bez zarobku”.
 *  lowest — najniższa cena, do której sklep zejdzie bez nowej decyzji: bieżąca, docelowa po fazie startowej (oferta) i ostatnia
 *  zaplanowana obniżka ceny ręcznej (`planned`); floor — najniższa cena z zarobkiem (shared/price-floor.ts). */
export async function storeEconomics(store:{id:string;product_id?:string|null;payment_mode:any;autonomous_offer:any}|null|undefined,country:string,planned:number[]=[]){
 const price=store?await currentPrice(store as any).catch(()=>null):null;
 if(!store||!price)return {price:null,currency:null,cogs:null,country,importFee:0,minPrice:null,floor:null,lowest:null,profit:null,breakeven:{roas:null,loss:false,reason:'brak opublikowanego sklepu z ceną'}};
 const offer=store.autonomous_offer,currency=String(price.currency).toUpperCase();
 const cogs=offer&&String(offer.currency??'').toUpperCase()===currency&&Number(offer.cogs_amount)>0?Number(offer.cogs_amount):null;
 // Cło i opłaty UE paczki: bez kursu EUR próg liczymy jak dotąd — automat nie staje przez chwilowy brak kursu NBP.
 const importFee=cogs==null?0:await importFeeFor({country,ship_from:await storeShipFrom(store),currency}).then(r=>r.amount).catch(()=>0);
 const target=String(offer?.currency??'').toUpperCase()===currency&&Number(offer?.unit_amount)>0?[Number(offer.unit_amount)]:[];
 const lowest=Math.min(price.unit_amount,...target,...planned.filter(v=>Number.isInteger(v)&&v>0));
 const floor=cogs==null?null:floorPrice({cogs,currency,country,importFee});
 const profit=cogs==null?null:orderProfit({price:lowest,cogs,currency,country,importFee});
 return {price:price.unit_amount as number,currency,cogs,country,importFee,minPrice:cogs==null?null:breakEvenPrice({cogs,currency,country,importFee}),floor,lowest,profit,breakeven:breakevenRoas({price:price.unit_amount,cogs,currency,country,importFee})};
}
/** Sklepy live, w których bieżąca, docelowa albo zaplanowana cena jest poniżej najniższej ceny z zarobkiem MIN_MARGIN_SHARE
 *  (alert w „Wymaga uwagi”). Takt cen podnosi je sam — wiszący alert znaczy, że podniesienie się nie udało albo brak kosztu. */
export async function storesBelowFloor(){
 const rows=(await baza().query(`SELECT s.id,s.product_id,s.payment_mode,s.autonomous_offer,s.live_url,COALESCE(s.market->>'country',s.autonomous_offer->'market'->>'country','PL') AS country,b.name AS brand,m.source_product_id AS app_product_id,
   p.planned
  FROM stores s LEFT JOIN commerce_brands b ON b.id=s.my_brand_id LEFT JOIN autonomous_product_map m ON m.product_id=s.product_id AND m.source='ai'
  LEFT JOIN LATERAL(SELECT r.offer->'manual_price'->'steps' AS planned FROM autonomous_store_builds ab JOIN store_build_runs r ON r.id=ab.build_id AND r.deleted_at IS NULL
   WHERE ab.live_store_id=s.id ORDER BY r.updated_at DESC LIMIT 1) p ON true
  WHERE s.payment_mode='live' AND s.status='complete' AND s.live_url IS NOT NULL AND s.autonomous_offer IS NOT NULL`)).rows;
 const out:any[]=[];
 for(const r of rows){
  const planned=Array.isArray(r.planned)?r.planned.map(Number):[];
  const e=await storeEconomics(r,r.country,planned).catch(()=>null);
  if(e?.floor!=null&&e.lowest!=null&&e.lowest<e.floor)out.push({...e,share:MIN_MARGIN_SHARE,store_id:r.id,live_url:r.live_url,brand:r.brand,app_product_id:r.app_product_id});
 }
 return out;
}
/** Dawna nazwa (alert „sprzedaje ze stratą”): strata to szczególny przypadek ceny poniżej progu zarobku. */
export const storesAtLoss=storesBelowFloor;
const dateIn=(tz:string,d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const num=(v:unknown)=>{const n=Number(v);return Number.isFinite(n)&&n>0?n:0;};
type Totals={spend:number;purchases:number;value:number};
/** Dzienne wiersze level=adset → suma na zestaw od dnia `from` (RRRR-MM-DD, włącznie); wydatek i wartość zakupów w walucie konta. */
export function sumAdSets(rows:Row[],from:(id:string)=>string=()=>''){
 const out=new Map<string,Totals>();
 for(const r of rows){const id=String(r?.adsetId??r?.adSetId??'').trim(),day=String(r?.dateStart??'');if(!META_ID.test(id)||day<from(id))continue;
  const t=out.get(id)??{spend:0,purchases:0,value:0};t.spend+=num(r.spend);t.purchases+=num(r.purchases);t.value+=num(r.purchaseValue);out.set(id,t);}
 return out;
}
async function decision(d:{adset:string;campaign:string;account:string;action:'pause'|'reset'|'skip';rule?:string|null;result:'paused'|'dry_run'|'failed'|'noted';reason:string;numbers?:Row;error?:string|null}){
 await baza().query('INSERT INTO meta_autostop_decisions(adset_id,campaign_id,account_id,action,rule,result,reason,numbers,error) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [d.adset,d.campaign,d.account,d.action,d.rule??null,d.result,d.reason,JSON.stringify(d.numbers??{}),d.error??null]);
}

type Out={mode:string;checked:number;paused:number;dry:number;failed:number;errors:string[]};
/** Krok workera sprzedaży: najwyżej raz na META_AUTOSTOP_INTERVAL_MIN (domyślnie 30 min) na całą bazę. */
export async function autostopTick(now=new Date()){
 const mode=autostopMode();if(mode==='off')return {mode};
 const last=(await baza().query('SELECT last_run_at FROM meta_autostop_state WHERE id=1')).rows[0]?.last_run_at;
 if(last&&now.getTime()-new Date(last).getTime()<intervalMs())return {mode,skipped:'interval'};
 await baza().query('INSERT INTO meta_autostop_state(id,last_run_at) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET last_run_at=$1',[now]);
 const launches=(await baza().query(`SELECT DISTINCT ON(meta_campaign_id) id,product_id,account_id,meta_campaign_id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id,created_at
  FROM meta_launches WHERE meta_campaign_id IS NOT NULL ORDER BY meta_campaign_id,created_at`)).rows;
 const out:Out={mode,checked:0,paused:0,dry:0,failed:0,errors:[]};
 const accounts=new Map<string,Row[]>();for(const l of launches)accounts.set(l.account_id,[...(accounts.get(l.account_id)??[]),l]);
 for(const [account,list] of accounts){
  try{await accountTick(account,list,mode,now,out);}catch(e){out.errors.push(`${account}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(out.paused||out.failed||out.errors.length)console.log('[meta-autostop]',JSON.stringify(out));
 // Błąd przebiegu i nieudane pauzy zostają w bazie do następnego przebiegu — „Wymaga uwagi”, nie tylko log.
 const error=out.errors.length?out.errors.join('; ').slice(0,2000):null;
 await baza().query('UPDATE meta_autostop_state SET last_error=$1,error_since=CASE WHEN $1::text IS NULL AND $2=0 THEN NULL ELSE COALESCE(error_since,$3) END,failed_pauses=$2 WHERE id=1',[error,out.failed,now]);
 return out;
}
async function accountTick(accountId:string,launches:Row[],mode:'on'|'dry',now:Date,out:Out){
 const account=await metaBff(`/bff/meta/accounts/${accountId}`);
 const currency=String(account?.currency??'').toUpperCase(),tz=String(account?.timezone??'');
 if(!/^[A-Z]{3}$/.test(currency)||!tz)throw Error('Konto Meta nie ma waluty lub strefy czasowej.');
 const campaigns:{launch:Row;adSets:Node[]}[]=[];
 for(const l of launches){
  try{campaigns.push({launch:l,adSets:parseHierarchy(await metaBff(`/bff/meta/accounts/${accountId}/campaigns/${l.meta_campaign_id}/hierarchy`)).adSets.filter(s=>!['ARCHIVED','DELETED'].includes(s.status))});}
  catch(e){out.errors.push(`${l.meta_campaign_id}: ${e instanceof Error?e.message:String(e)}`);}
 }
 const ids=campaigns.flatMap(c=>c.adSets.map(s=>s.id));if(!ids.length)return;
 const states=new Map((await baza().query('SELECT * FROM meta_autostop_adsets WHERE adset_id=ANY($1)',[ids])).rows.map((r:Row)=>[r.adset_id,r]));
 // Bez działającego zestawu i bez zestawu do zresetowania nie pytamy Meta o wyniki.
 if(!campaigns.some(c=>c.adSets.some(s=>s.status==='ACTIVE')))return;
 // Okno zestawu: od startu kampanii albo od ręcznego wznowienia (dzień w strefie konta), najwyżej 31 dni wstecz.
 const today=dateIn(tz,now),oldest=dateIn(tz,new Date(now.getTime()-RANGE_DAYS*DAY));
 const windowDay=(id:string,launch:Row)=>{const d=dateIn(tz,new Date(states.get(id)?.window_from??launch.created_at));return d<oldest?oldest:d;};
 const from=campaigns.flatMap(c=>c.adSets.map(s=>windowDay(s.id,c.launch))).reduce((a,b)=>a<b?a:b,today);
 // Wyniki zestawów z bazy (meta-insights.ts, dziś odświeżane co kilka minut). Bez kompletu dni okna — pierwszy odczyt jeszcze trwa —
 // automat czeka do następnego przebiegu; dane starsze niż STALE_MS albo trwały błąd odświeżania to błąd przebiegu („Wymaga uwagi”).
 const stored=await storedInsights(accountId,'adset',from,today);
 if(!stored.complete){if(stored.error)throw Error(notStoredYet(stored));return;}
 const age=stored.asOf?now.getTime()-Date.parse(stored.asOf):Infinity;
 if(age>STALE_MS)throw Error(`Wyniki zestawów z Meta są nieaktualne (ostatni odczyt ${stored.asOf?new Date(stored.asOf).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'}):'—'}${stored.error?`, błąd: ${stored.error}`:''}) — automat czeka na świeże.`);
 const rows=stored.rows;
 const overrides=(await baza().query('SELECT * FROM meta_autostop_rules WHERE campaign_id=ANY($1)',[campaigns.map(c=>c.launch.meta_campaign_id)])).rows;
 const override=(scope:string,id:string):RulesOverride|null=>{const r=overrides.find((o:Row)=>o.scope===scope&&o.meta_id===id);
  return r?{enabled:r.enabled,noSaleSpendX:r.no_sale_spend_x==null?null:Number(r.no_sale_spend_x),roasCheckSpendX:r.roas_check_spend_x==null?null:Number(r.roas_check_spend_x),minRoas:r.min_roas==null?null:Number(r.min_roas)}:null;};
 // Nasze opłacone zamówienia ze sklepów live, przypisane do zestawu przez utm_term z linku reklamy.
 const orders=(await baza().query(`SELECT o.metadata->>'utm_term' AS adset_id,o.paid_at,o.total_amount,o.currency FROM store_orders o JOIN stores s ON s.id=o.store_id AND s.payment_mode='live'
  WHERE o.paid_at IS NOT NULL AND o.metadata->>'utm_term'=ANY($1)`,[ids])).rows;
 const rates=new Map<string,number>();
 const toAccount=async(minor:number,from:string)=>{
  const f=from.toUpperCase();if(f===currency)return minor/100;
  const key=`${f}>${currency}`;
  if(!rates.has(key)){const r=(await fetchRatesToPln([f,currency])).rates;rates.set(key,r[f.toLowerCase()]/r[currency.toLowerCase()]);}
  return minor/100*rates.get(key)!;
 };
 for(const {launch,adSets} of campaigns){
  const basis=await campaignBasis(launch.product_id,launch.market_id);
  const totals=sumAdSets(rows,id=>windowDay(id,launch));
  for(const s of adSets){
   const state:Row=states.get(s.id)??(await baza().query(`INSERT INTO meta_autostop_adsets(adset_id,account_id,campaign_id,launch_id,window_from) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(adset_id) DO UPDATE SET campaign_id=EXCLUDED.campaign_id RETURNING *`,[s.id,accountId,launch.meta_campaign_id,launch.id,launch.created_at])).rows[0];
   const cum=totals.get(s.id)??{spend:0,purchases:0,value:0};
   const base={adset:s.id,campaign:launch.meta_campaign_id,account:accountId};
   if(state.paused_at&&s.status==='ACTIVE'){
    // Bazą są dzisiejsze sumy sprzed wznowienia: okno zaczyna się dziś, a liczy tylko to, co przyszło po wznowieniu.
    const day=sumAdSets(rows.filter((r:Row)=>String(r?.dateStart??'')>=today)).get(s.id)??{spend:0,purchases:0,value:0};
    await baza().query('UPDATE meta_autostop_adsets SET window_from=$2,baseline_spend=$3,baseline_purchases=$4,baseline_value=$5,paused_at=NULL,last_checked_at=$2,last_note=$6 WHERE adset_id=$1',
     [s.id,now,day.spend,day.purchases,day.value,'Wznowiony ręcznie — liczę od nowa.']);
    await decision({...base,action:'reset',result:'noted',reason:'Zestaw wznowiony ręcznie po pauzie automatu — wydatki i zakupy liczę od nowa od tej chwili.',numbers:{spend_today:day.spend,purchases_today:day.purchases}});
    continue;
   }
   if(s.status!=='ACTIVE'){await baza().query('UPDATE meta_autostop_adsets SET last_checked_at=$2 WHERE adset_id=$1',[s.id,now]);continue;}
   out.checked++;
   // Baza wznowienia dotyczy dnia wznowienia; gdy ten dzień wypadł z 31-dniowego zakresu, okno to po prostu ostatnie 31 dni.
   const fresh=dateIn(tz,new Date(state.window_from))>=oldest,since=Math.max(new Date(state.window_from).getTime(),now.getTime()-RANGE_DAYS*DAY);
   const spend=Math.max(0,cum.spend-(fresh?Number(state.baseline_spend):0)),metaPurchases=Math.max(0,cum.purchases-(fresh?Number(state.baseline_purchases):0)),metaValue=Math.max(0,cum.value-(fresh?Number(state.baseline_value):0));
   const mine=orders.filter((o:Row)=>o.adset_id===s.id&&new Date(o.paid_at).getTime()>=since);
   let note:string|null=null,numbers:Row={currency,spend,meta_purchases:metaPurchases,meta_value:metaValue,orders:mine.length};
   try{
    let orderRevenue=0;for(const o of mine)orderRevenue+=await toAccount(Number(o.total_amount),String(o.currency));
    const price=basis.price==null?0:await toAccount(basis.price,basis.currency!);
    const w:Window={spend,purchases:Math.max(metaPurchases,mine.length),revenue:Math.max(metaValue,orderRevenue),price,currency,breakeven:basis.breakeven};
    numbers={...numbers,order_revenue:orderRevenue,purchases:w.purchases,revenue:w.revenue,price,breakeven_roas:basis.breakeven.roas,window_from:fresh?state.window_from:new Date(since).toISOString()};
    const rules=effectiveRules(override('campaign',launch.meta_campaign_id),override('adset',s.id));numbers.rules=rules;
    const d=decide(rules,w);
    if(d.pause){
     if(mode==='dry'){
      if(state.last_note!==`dry:${d.rule}`){await decision({...base,action:'pause',rule:d.rule,result:'dry_run',reason:d.reason,numbers});out.dry++;}
      note=`dry:${d.rule}`;
     }else{
      try{await setStatus(accountId,'adset',s.id,'pause');
       await baza().query('UPDATE meta_autostop_adsets SET paused_at=$2 WHERE adset_id=$1',[s.id,now]);
       await decision({...base,action:'pause',rule:d.rule,result:'paused',reason:d.reason,numbers});out.paused++;note=d.reason;
       // Kampania, w której automat wstrzymał ostatni działający zestaw, od razu przestaje być „Aktywna” (campaign-state.ts).
       await refreshAfterChange(accountId,launch.meta_campaign_id);}
      catch(e){await decision({...base,action:'pause',rule:d.rule,result:'failed',reason:d.reason,numbers,error:e instanceof Error?e.message:String(e)});out.failed++;}
     }
    }else note=d.note??null;
   }catch(e){note=`Brak oceny: ${e instanceof Error?e.message:String(e)}`;}
   // Powód braku oceny trafia do dziennika raz, przy zmianie — nie co 30 minut.
   if(note&&!note.startsWith('dry:')&&note!==state.last_note&&!state.paused_at&&!/^Wydał|^ROAS/.test(note))await decision({...base,action:'skip',result:'noted',reason:note,numbers});
   await baza().query('UPDATE meta_autostop_adsets SET last_checked_at=$2,last_note=$3,last_numbers=$4 WHERE adset_id=$1',[s.id,now,note,JSON.stringify(numbers)]);
  }
 }
}

const x=(min:number,max:number)=>z.number().min(min).max(max).nullable().optional();
const rulesInput=z.object({scope:z.enum(['campaign','adset']),id:z.string().regex(META_ID),campaignId:z.string().regex(META_ID),enabled:z.boolean().nullable().optional(),
 noSaleSpendX:x(.2,20),roasCheckSpendX:x(.5,50),minRoas:x(.1,20),clear:z.boolean().optional()}).strict();
/** Progi automatu na kampanię albo zestaw (null = dziedziczy); clear przywraca domyślne. Tylko kampanie z panelu (także z nieudanego startu). */
export async function saveAutostopRules(raw:unknown){
 const p=rulesInput.parse(raw);
 if(p.scope==='campaign'&&p.id!==p.campaignId)throw new CommerceError('Nieprawidłowa kampania.',400);
 if(!(await baza().query('SELECT 1 FROM meta_launches WHERE meta_campaign_id=$1',[p.campaignId])).rowCount)
  throw new CommerceError('Automat działa tylko na kampaniach uruchomionych z panelu.',409);
 if(p.clear){await baza().query('DELETE FROM meta_autostop_rules WHERE scope=$1 AND meta_id=$2',[p.scope,p.id]);return {ok:true,cleared:true};}
 await baza().query(`INSERT INTO meta_autostop_rules(scope,meta_id,campaign_id,enabled,no_sale_spend_x,roas_check_spend_x,min_roas) VALUES($1,$2,$3,$4,$5,$6,$7)
  ON CONFLICT(scope,meta_id) DO UPDATE SET campaign_id=EXCLUDED.campaign_id,enabled=EXCLUDED.enabled,no_sale_spend_x=EXCLUDED.no_sale_spend_x,roas_check_spend_x=EXCLUDED.roas_check_spend_x,min_roas=EXCLUDED.min_roas,updated_at=now()`,
  [p.scope,p.id,p.campaignId,p.enabled??null,p.noSaleSpendX??null,p.roasCheckSpendX??null,p.minRoas??null]);
 console.log('[meta-autostop]',JSON.stringify({action:'rules',...p}));
 return {ok:true};
}

const overrideOf=(r:Row|undefined):RulesOverride|null=>r?{enabled:r.enabled,noSaleSpendX:r.no_sale_spend_x==null?null:Number(r.no_sale_spend_x),
 roasCheckSpendX:r.roas_check_spend_x==null?null:Number(r.roas_check_spend_x),minRoas:r.min_roas==null?null:Number(r.min_roas)}:null;
/** Dane panelu do kampanii z listy: zlecenie z panelu (produkt, rynek, stan startu), podstawa progów, nadpisania, stan zestawów,
 *  ostatnie decyzje automatu i dodane zestawy. Kampanie spoza panelu nie mają wpisu. Harmonogram automatu (monitoring
 *  w panelu kampanii): co ile minut sprawdza zestawy, kiedy ostatnio i błąd ostatniego przebiegu. */
export async function campaignAppView(campaignIds:string[]){
 const ids=campaignIds.filter(id=>META_ID.test(id)),mode=autostopMode();
 const state=(await baza().query('SELECT last_run_at,last_error FROM meta_autostop_state WHERE id=1')).rows[0];
 const view={autostop:{mode,defaults:AUTOSTOP_DEFAULTS,intervalMin:autostopIntervalMin(),lastRunAt:state?.last_run_at??null,lastError:state?.last_error??null},campaigns:{} as Record<string,Row>};
 if(!ids.length)return view;
 const [launches,rules,states,decisions,appends]=await Promise.all([
  baza().query(`SELECT DISTINCT ON(meta_campaign_id) id,product_id,meta_campaign_id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id,status,payload->>'publish' AS publish,started_at,error,campaign_guard,completion
   FROM meta_launches WHERE meta_campaign_id=ANY($1) ORDER BY meta_campaign_id,created_at`,[ids]),
  baza().query('SELECT * FROM meta_autostop_rules WHERE campaign_id=ANY($1)',[ids]),
  baza().query('SELECT adset_id,campaign_id,window_from,paused_at,last_checked_at,last_note,last_numbers FROM meta_autostop_adsets WHERE campaign_id=ANY($1)',[ids]),
  baza().query('SELECT * FROM (SELECT d.*,row_number() OVER(PARTITION BY campaign_id ORDER BY created_at DESC,id DESC) AS n FROM meta_autostop_decisions d WHERE campaign_id=ANY($1)) x WHERE n<=10 ORDER BY created_at DESC,id DESC',[ids]),
  baza().query('SELECT * FROM (SELECT a.*,row_number() OVER(PARTITION BY meta_campaign_id ORDER BY created_at DESC) AS n FROM meta_adset_appends a WHERE meta_campaign_id=ANY($1)) x WHERE n<=5 ORDER BY created_at DESC',[ids])]);
 for(const l of launches.rows){
  const cid=l.meta_campaign_id,basis=await campaignBasis(l.product_id,l.market_id).catch(()=>null);
  const adSets:Record<string,Row>={};
  for(const s of states.rows.filter((r:Row)=>r.campaign_id===cid))adSets[s.adset_id]={override:null,windowFrom:s.window_from,pausedAt:s.paused_at,checkedAt:s.last_checked_at,note:s.last_note,numbers:s.last_numbers};
  for(const r of rules.rows.filter((r:Row)=>r.campaign_id===cid&&r.scope==='adset'))adSets[r.meta_id]={...(adSets[r.meta_id]??{}),override:overrideOf(r)};
  // Start: utworzona wstrzymana czeka na „Wznów” (startedAt null); start z kampanią w Meta dokańcza worker — panel pokazuje tylko powód po 3 próbach.
  view.campaigns[cid]={launchId:l.id,productId:l.product_id,marketId:l.market_id,
   launch:{status:l.status,activate:l.publish==='true',startedAt:l.started_at??null,error:l.error??null,guard:l.campaign_guard??null,
    // Niepełna kampania z nieudanego startu po 3 próbach dokończenia: jeden konkretny powód; w trakcie — nic.
    issue:l.status==='failed'&&l.completion?.state==='refused'?String(l.completion.reason??l.error??''):null},
   basis:basis?{price:basis.price,currency:basis.currency,breakevenRoas:basis.breakeven.roas,loss:basis.breakeven.loss,reason:basis.breakeven.reason??null}:null,
   override:overrideOf(rules.rows.find((r:Row)=>r.scope==='campaign'&&r.meta_id===cid)),adSets,
   decisions:decisions.rows.filter((d:Row)=>d.campaign_id===cid).map((d:Row)=>({id:Number(d.id),adSetId:d.adset_id,action:d.action,rule:d.rule,result:d.result,reason:d.reason,error:d.error,numbers:d.numbers,at:d.created_at})),
   appends:appends.rows.filter((a:Row)=>a.meta_campaign_id===cid).map((a:Row)=>({id:a.id,name:a.name,status:a.status,adSetId:a.meta_adset_id,dailyBudget:a.daily_budget,error:a.error,failures:a.failures??[],createdAt:a.created_at}))};
 }
 return view;
}
