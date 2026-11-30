// Dostawa i cena wybranego SKU do kraju klienta. Produkt i źródła zostają te same; sprawdzamy tylko,
// czy AliExpress realnie dostarcza ten SKU do kraju rynku i za ile (GET /bff/aliexpress/products/{id}/variants/{sku}/market-quote:
// cena i dostępność SKU dla ship_to_country oraz fracht dla tego kraju). Brak trasy to jawny wynik „unsupported” — nigdy
// podmiana kraju na PL. Wynik ma datę; sprzedaż używa świeżej udanej wyceny dokładnie tego SKU, kraju i magazynu nadania.
import {baza} from './db';
import {ali} from './research-tools';
import {nbpRates,type Rates} from './store-pricing';
import {SHIPPING_POLICY,deliveryDays,optionAcceptsDelivery,optionMeetsDeliveryRule} from './delivery-rule';

/** Powód wyniku innego niż ok (kontrakt dla budowy i panelu); error niesie czytelny opis po polsku dla operatora. */
export type QuoteReason='no_route'|'sku_missing'|'sku_unavailable'|'no_price'|'unknown_cost'|'currency_incomparable'|'request_failed';
export type QuoteFx={table:'A';effective_date:string;rates:Record<string,number>};
export type MarketQuote={status:'ok'|'unsupported'|'failed';reason:QuoteReason|null;country:string;
  /** Magazyn nadania (ISO 3166-1), dla którego AliExpress wycenił trasę; część klucza zapisu wyceny. */ ship_from:string;
  quantity:number;aliexpress_product_id:string;sku_id:string;
  sku:{found:boolean;saleable:boolean|null;stock:number|null;price:number|null;currency:string|null};
  shipping:{service:string;amount:number;currency:string;estimated:string|null;min_days:number|null;max_days:number|null;
    /** Opcje w różnych walutach porównane po średnich kursach NBP (tabela A) — kursy zapisane do audytu; null = jedna waluta. */ compared_fx:QuoteFx|null}|null;
  error:string|null;checked_at:string;source:string};
const QUOTE_MAX_AGE_HOURS=24;
export {deliveryDays};
/** Termin wycenionej dostawy, nie wolniejszej niewybranej usługi. Dawne zapisy bez wskazania usługi porównujemy
 *  z zapisaną kwotą i walutą frachtu; gdy kilka usług ma tę samą cenę, zachowujemy ich najdłuższy szacunek. */
export function catalogDelivery(product:any){
  const all=(Array.isArray(product?.shipping_options)?product.shipping_options:[]).filter((o:any)=>o&&(o.errorCode==null||String(o.errorCode)==='0'));
  const amount=freightAmount(product?.shipping_cost),currency=currencyCode(product?.shipping_currency??product?.currency);
  const matched=amount==null||!currency?[]:all.filter((o:any)=>freightAmount(o.freightAmount)===amount&&(amount===0||currencyCode(o.freightCurrency)===currency));
  const options=product?.shipping_service?matched.filter((o:any)=>o.serviceName===product.shipping_service):matched.length?matched:all;
  const days=options.map((o:any)=>deliveryDays(o.estimatedDeliveryTime)).filter((d:any)=>d.min_days!=null&&d.max_days!=null);
  if(!days.length)return null;
  const min_days=Math.min(...days.map((d:any)=>d.min_days)),max_days=Math.max(...days.map((d:any)=>d.max_days));
  return {country:'PL',service:[...new Set(options.map((o:any)=>String(o.serviceName??'')).filter(Boolean))].join(', ').slice(0,200)||'AliExpress',
    min_days,max_days,estimated:`${min_days}-${max_days}day`,checked_at:String(product?.checked_at??new Date().toISOString()).slice(0,40)};
}
/** Kwota frachtu z odpowiedzi dostawcy: liczba ≥ 0 albo jej zapis tekstowy (BigDecimal). null, undefined, pusty i nienumeryczny
 *  zapis to BRAK kwoty — nie 0, które udawałoby darmową dostawę. Rzeczywiste 0 zostaje zerem. */
export function freightAmount(value:unknown):number|null{
  const n=typeof value==='number'?value:typeof value==='string'&&/^\s*\d+(?:\.\d+)?\s*$/.test(value)?Number(value):NaN;
  return Number.isFinite(n)&&n>=0?n:null;
}
const currencyCode=(value:unknown)=>{const c=String(value??'').trim().toUpperCase();return /^[A-Z]{3}$/.test(c)?c:null;};
/** Opcje z usługą i bez kodu błędu dostawcy (z kwotą i walutą albo bez — brak kwoty to nieznany koszt, nie darmowa dostawa). */
const offered=(options:unknown)=>(Array.isArray(options)?options:[]).filter((o:any)=>o?.serviceName&&(!o.errorCode||String(o.errorCode)==='0'));
const priced=(options:unknown)=>offered(options).map((o:any)=>({o,amount:freightAmount(o.freightAmount),currency:currencyCode(o.freightCurrency)})).filter(x=>x.amount!=null&&x.currency) as {o:any;amount:number;currency:string}[];
/** Waluty wycenionych opcji (więcej niż jedna = porównanie wymaga kursu). */
export const shippingCurrencies=(options:unknown)=>[...new Set(priced(options).map(x=>x.currency))];
export type ShippingChoice={ok:true;option:any;amount:number;currency:string;compared_fx:QuoteFx|null}|{ok:false;reason:'no_route'|'unknown_cost'|'currency_incomparable';problem:string|null};
/** Najtańsza użyteczna opcja. Kontrakt market-quote nie gwarantuje jednej waluty frachtu (każda opcja ma własne freightCurrency):
 *  przy jednej walucie wygrywa najniższa kwota; przy kilku — porównanie po podanych kursach NBP z zapisem kursów, a bez kursu
 *  którejś waluty jawny brak wyboru (nigdy sortowanie gołych kwot, w którym 1 CNY „wygrywa” z 2 USD). */
export function cheapestOption(options:unknown,fx?:Rates|null):ShippingChoice{
  const all=offered(options),usable=priced(options);
  if(!usable.length)return all.length?{ok:false,reason:'unknown_cost',problem:`AliExpress podał opcje dostawy bez kwoty albo waluty (${all.map((o:any)=>o.serviceName).slice(0,5).join(', ')}) — koszt nieznany, nie traktujemy go jako darmowej dostawy`}:{ok:false,reason:'no_route',problem:null};
  const currencies=[...new Set(usable.map(x=>x.currency))];
  const pick=(value:(x:typeof usable[number])=>number)=>usable.reduce((best,x)=>value(x)<value(best)?x:best);
  if(currencies.length===1){const best=pick(x=>x.amount);return {ok:true,option:best.o,amount:best.amount,currency:best.currency,compared_fx:null};}
  const missing=currencies.filter(c=>!(Number(fx?.rates?.[c])>0));
  if(!fx||missing.length)return {ok:false,reason:'currency_incomparable',problem:`Opcje dostawy AliExpress są w różnych walutach (${currencies.join(', ')})${fx?` i brak kursu NBP dla ${missing.join(', ')}`:' bez kursu do porównania'} — nie da się wskazać najtańszej`};
  const best=pick(x=>x.amount*fx.rates[x.currency]);
  return {ok:true,option:best.o,amount:best.amount,currency:best.currency,compared_fx:{table:'A',effective_date:fx.effective_date,rates:Object.fromEntries(currencies.map(c=>[c,fx.rates[c]]))}};
}
export function quoteFromResponse(data:any,country:string,quantity:number,productId:string,skuId:string,checkedAt=new Date().toISOString(),o:{origin?:string;fx?:Rates|null}={}):MarketQuote{
  if(String(data?.countryIsoCode??'')!==country)throw new Error(`AliExpress nie potwierdził wyceny dla kraju ${country} (odpowiedź dla: ${data?.countryIsoCode??'brak'}).`);
  const origin=o.origin??'CN';
  // Odpowiedź dla innego magazynu niż zapytany to cudza trasa (inna cena i termin), nie wycena tego zapytania.
  if(data?.shipFromCountryIsoCode!=null&&String(data.shipFromCountryIsoCode)!==origin)throw new Error(`AliExpress wycenił trasę z ${data.shipFromCountryIsoCode} zamiast z magazynu ${origin}.`);
  const price=data?.offerSalePrice==null?null:Number(data.offerSalePrice);
  const sku={found:data?.skuFound===true,saleable:typeof data?.saleable==='boolean'?data.saleable:null,stock:data?.stock==null?null:Number(data.stock),price:Number.isFinite(price)?price:null,currency:data?.currency?String(data.currency).toUpperCase():null};
  // Najtańsza opcja w zasadzie sklepu (dostawa do 14 dni), bez niej najtańsza do 30 dni (SHIPPING_POLICY), potem do 90 dni — termin
  // do 90 dni sklep kraju przyjmuje sam. Bez znanego terminu do 90 dni — najtańsza w ogóle, a sprzedaż zablokuje
  // jej termin (deliveryRuleProblem).
  const all=offered(data?.shippingOptions),within=(days:number)=>(x:any)=>{const d=deliveryDays(x?.estimatedDeliveryTime).max_days;return d!=null&&d<=days;};
  const pool=[all.filter(optionMeetsDeliveryRule),all.filter(within(SHIPPING_POLICY.max_days)),all.filter(optionAcceptsDelivery)].find(p=>priced(p).length);
  const choice=cheapestOption(pool??data?.shippingOptions,o.fx);
  const shipping=choice.ok?{service:String(choice.option.serviceName),amount:choice.amount,currency:choice.currency,estimated:choice.option.estimatedDeliveryTime??null,...deliveryDays(choice.option.estimatedDeliveryTime),compared_fx:choice.compared_fx}:null;
  const [reason,problem]:[QuoteReason|null,string|null]=!sku.found?['sku_missing',`AliExpress nie oferuje wybranego SKU do kraju ${country}.`]
    :sku.saleable===false||sku.stock===0?['sku_unavailable',`Wybrany SKU jest niedostępny do kraju ${country}.`]
    :!sku.price||!sku.currency?['no_price',`AliExpress nie podał ceny wybranego SKU dla kraju ${country}.`]
    :!choice.ok&&choice.reason!=='no_route'?[choice.reason,`${choice.problem} (kraj ${country}, magazyn ${origin}).`]
    :!shipping?['no_route',`AliExpress nie dostarcza wybranego SKU do kraju ${country} z magazynu ${origin}${data?.shippingError?` (${String(data.shippingError).slice(0,200)})`:''}.`]:[null,null];
  return {status:problem?'unsupported':'ok',reason,country,ship_from:origin,quantity,aliexpress_product_id:productId,sku_id:skuId,sku,shipping,error:problem,checked_at:checkedAt,source:'AliExpress market-quote'};
}
/** Magazyn wybranego SKU: ten sam, z którego etap AliExpress wycenił dostawę (argument jego wywołania), domyślnie CN. */
export async function shippingOrigin(selected:any){
  const own=String(selected?.ship_from_country??'');if(/^[A-Z]{2}$/.test(own))return own;
  const call=selected?.source_evidence?.shipping_call_id;
  const saved=call?(await baza().query("SELECT arguments->>'ship_from_country' AS origin FROM app_calls WHERE id=$1",[call])).rows[0]?.origin:null;
  return /^[A-Z]{2}$/.test(String(saved??''))?String(saved):'CN';
}
/** Wycena dla produktu (ai_product_search_results.id) i wybranego SKU; świeży zapis tej samej trasy zwraca bez wywołania.
 *  Klucz trasy: produkt, oferta i SKU AliExpress, kraj klienta, magazyn nadania i ilość. Magazyn ustalamy PRZED odczytem zapisu,
 *  więc zmiana magazynu nie dostaje ceny ani terminu innej trasy; zapisy sprzed tej kolumny (ship_from NULL) nie udają znanej trasy. */
export async function marketQuote(productId:string,selected:{product_id:any;sku_id:any;ship_from_country?:string|null;source_evidence?:any},country:string,o:{quantity?:number;refresh?:boolean;maxAgeHours?:number}={}):Promise<MarketQuote>{
  const quantity=o.quantity??1,aliProduct=String(selected?.product_id??''),sku=String(selected?.sku_id??'');
  if(!/^\d{6,20}$/.test(aliProduct)||!/^\d{1,20}$/.test(sku))throw new Error('Brak wybranego produktu i SKU AliExpress do wyceny dostawy.');
  if(!/^[A-Z]{2}$/.test(country))throw new Error('Nieprawidłowy kraj dostawy.');
  const origin=await shippingOrigin(selected);
  if(!o.refresh){
    const cached=(await baza().query(`SELECT result FROM market_shipping_quotes WHERE product_id=$1 AND aliexpress_product_id=$2 AND sku_id=$3 AND country=$4 AND ship_from=$5 AND quantity=$6 AND status IN ('ok','unsupported')
      AND checked_at>now()-make_interval(hours=>$7) ORDER BY checked_at DESC LIMIT 1`,[productId,aliProduct,sku,country,origin,quantity,o.maxAgeHours??QUOTE_MAX_AGE_HOURS])).rows[0];
    if(cached?.result?.ship_from===origin)return cached.result as MarketQuote;
  }
  let quote:MarketQuote;
  try{
    const r=await ali(`/products/${aliProduct}/variants/${sku}/market-quote?countryIsoCode=${country}&quantity=${quantity}&shipFromCountryIsoCode=${origin}`,undefined,country);
    // Kurs tylko wtedy, gdy opcje mają różne waluty (brak tabeli NBP = chwilowy błąd wyceny, nie wybór na ślepo).
    const fx=shippingCurrencies(r.data?.shippingOptions).length>1?await nbpRates():null;
    quote=quoteFromResponse(r.data,country,quantity,aliProduct,sku,r.checked_at,{origin,fx});
  }catch(e){
    const error=e instanceof Error?e.message:String(e);
    quote={status:'failed',reason:'request_failed',country,ship_from:origin,quantity,aliexpress_product_id:aliProduct,sku_id:sku,sku:{found:false,saleable:null,stock:null,price:null,currency:null},shipping:null,error,checked_at:new Date().toISOString(),source:'AliExpress market-quote'};
  }
  await baza().query('INSERT INTO market_shipping_quotes(product_id,aliexpress_product_id,sku_id,country,ship_from,quantity,status,result,error) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [productId,aliProduct,sku,country,origin,quantity,quote.status,JSON.stringify(quote),quote.error?.slice(0,1000)??null]);
  return quote;
}
