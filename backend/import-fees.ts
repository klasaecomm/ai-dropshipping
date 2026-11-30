import {baza} from './db';
import {importFeeMinor,importFeeRule,supplierBill,FACTOR_MAX,FACTOR_MIN,type ImportFeeRule} from '../shared/import-fees';
import {nbpRates,type Rates} from './store-pricing';
import {selectedOffer} from './supplier-availability';
// Cło i opłaty UE po stronie serwera (shared/import-fees.ts — przepis): magazyn produktu, współczynnik z prawdziwych rachunków
// AliExpress i kwota w walucie zamówienia. Bez nowych kolumn: rachunek jest w store_orders.aliexpress_raw_status (rawResponse
// aliexpress.trade.ds.order.get), a wyliczenie przy zamówieniu w cost_breakdown.importFee.

const HOUR=3_600_000;
let factorCache:{at:number;factor:number;samples:number}|null=null;
const median=(xs:number[])=>{const s=[...xs].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;};

/** Współczynnik „rachunek ÷ przepis”: mediana z ostatnich 20 rachunków live (90 dni) za paczki spoza UE. Bez rachunków = 1. */
export async function importFeeFactor(o:{force?:boolean;fx?:Rates}={}){
 if(!o.force&&factorCache&&Date.now()-factorCache.at<HOUR)return factorCache;
 const rows=(await baza().query(`SELECT o.created_at,o.aliexpress_raw_status AS raw,o.shipping_address->>'countryIsoCode' AS country,o.cost_breakdown->'importFee'->>'ship_from' AS ship_from
  FROM store_orders o JOIN stores s ON s.id=o.store_id AND s.payment_mode='live'
  WHERE o.aliexpress_raw_status IS NOT NULL AND o.created_at>now()-interval '90 days' ORDER BY o.created_at DESC LIMIT 40`)).rows;
 const ratios:number[]=[];let fx=o.fx??null;
 for(const r of rows){
  const bill=supplierBill(r.raw);if(!bill||!(bill.extra>0))continue;
  const rule=importFeeRule({country:r.country,ship_from:r.ship_from,at:new Date(r.created_at)});if(!rule.applies||!(rule.rule_eur>0))continue;
  fx??=await nbpRates();const from=fx.rates[bill.currency],eur=fx.rates.EUR;if(!(from>0)||!(eur>0))continue;
  ratios.push(bill.extra*from/eur/rule.rule_eur);if(ratios.length>=20)break;
 }
 const factor=ratios.length?Math.min(FACTOR_MAX,Math.max(FACTOR_MIN,Math.round(median(ratios)*1000)/1000)):1;
 factorCache={at:Date.now(),factor,samples:ratios.length};return factorCache;
}
export const clearImportFeeCache=()=>{factorCache=null;originCache.clear();};

const originCache=new Map<string,{at:number;origin:string}>();
/** Magazyn obecnej oferty produktu panelu (app product id): ten sam, z którego etap AliExpress wycenił dostawę; brak = CN. */
export async function productShipFrom(appProductId:string|null|undefined){
 if(!appProductId)return 'CN';
 const hit=originCache.get(appProductId);if(hit&&Date.now()-hit.at<HOUR)return hit.origin;
 const sp=await selectedOffer(appProductId).catch(()=>null);
 // Jak market-shipping.ts shippingOrigin (bez importu: ten moduł ciągnie narzędzia researchu, a z opłat korzysta kasa sklepu).
 let origin=String(sp?.ship_from_country??'');
 if(!/^[A-Z]{2}$/.test(origin)){const call=sp?.source_evidence?.shipping_call_id;
  origin=call?String((await baza().query("SELECT arguments->>'ship_from_country' AS origin FROM app_calls WHERE id::text=$1",[String(call)]).catch(()=>({rows:[]as any[]}))).rows[0]?.origin??''):'';}
 if(!/^[A-Z]{2}$/.test(origin))origin='CN';
 originCache.set(appProductId,{at:Date.now(),origin});return origin;
}
/** Magazyn sklepu: z oferty (wersje krajów mają delivery.ship_from), inaczej z wybranej oferty produktu. */
export async function storeShipFrom(store:{product_id?:string|null;autonomous_offer?:any}){
 const o=store.autonomous_offer??{},own=o.delivery?.ship_from??o.import_fee?.ship_from;
 if(/^[A-Z]{2}$/.test(String(own??'')))return String(own);
 if(!store.product_id)return 'CN';
 const app=(await baza().query("SELECT source_product_id FROM autonomous_product_map WHERE source='ai' AND product_id=$1 LIMIT 1",[store.product_id])).rows[0]?.source_product_id;
 return productShipFrom(app);
}
/** Cło i opłaty jednej paczki w jednostkach drobnych waluty `currency` (z przepisu i współczynnika z rachunków). */
export async function importFeeFor(o:{country?:string|null;ship_from?:string|null;currency:string;fx?:Rates;at?:Date}):Promise<{amount:number;fee:ImportFeeRule;samples:number}>{
 const fx=o.fx??await nbpRates(),{factor,samples}=await importFeeFactor({fx});
 const fee=importFeeRule({country:o.country,ship_from:o.ship_from,factor,at:o.at});
 return {amount:importFeeMinor(fee,o.currency,fx.rates),fee,samples};
}
/** Wyliczenie zapisane przy zamówieniu, a dla starszych zamówień — przepis dla kraju dostawy i magazynu sklepu. */
export async function orderImportFee(order:{store_id:string;currency:string;cost_breakdown?:any;shipping_address?:any;created_at?:Date|string},fx?:Rates){
 const saved=order.cost_breakdown?.importFee;
 if(saved&&Number.isFinite(Number(saved.amount)))return {amount:Number(saved.amount),fee:saved as Partial<ImportFeeRule>,saved:true};
 const store=(await baza().query('SELECT product_id,autonomous_offer FROM stores WHERE id=$1',[order.store_id])).rows[0];
 const r=await importFeeFor({country:order.shipping_address?.countryIsoCode??'PL',ship_from:store?await storeShipFrom(store):'CN',currency:order.currency,fx,at:order.created_at?new Date(order.created_at):undefined});
 return {amount:r.amount,fee:r.fee as Partial<ImportFeeRule>,saved:false};
}
/** Rachunek AliExpress w walucie zamówienia (kurs NBP; karta płaci po kursie banku, różnica mieści się w zapasie limitu). */
export function billInCurrency(bill:{total:number;goods:number;shipping:number;extra:number;currency:string},currency:string,fx:Rates){
 const from=fx.rates[bill.currency.toUpperCase()],to=currency.toUpperCase()==='PLN'?1:fx.rates[currency.toUpperCase()];
 if(!(from>0)||!(to>0))return null;
 const m=(v:number)=>Math.round(v*from/to*100);
 return {total:m(bill.total),goods:m(bill.goods),shipping:m(bill.shipping),extra:m(bill.extra)};
}
