import {createHash} from 'node:crypto';
import {baza} from './db';
import {discountPct} from './store-pricing';
import {CommerceError,CORRELATION_ID_HEADER,env,json,jsonResponse,logFlow,correlationId as requestCorrelation,safeError,stripeApi,stripeKey,StripeError,boundedMs,type Mode} from './commerce-stripe';
import {storeOfferUnavailable} from './supplier-availability';
import {deliveryPromise} from './delivery-rule';
import {marketDeliveryPromise} from './store-market';
import {bezDlugichMyslnikowWSklepie} from './store-dashes';
import {importFeeFor,storeShipFrom} from './import-fees';
// Checkout sklepu: rezerwacja po Idempotency-Key, próg kosztu (AliExpress + NBP), sesja Stripe Checkout.
// Cena wyłącznie z bazy.

export type SourcePreference='PRIMARY_ONLY'|'ALLOW_BACKUP'|'FORCE_SOURCE';
export type AliExpressSource={sourceId?:number|string|null;type?:string|null;priority?:number|string|null;enabled?:boolean|null;aliExpressProductId?:string|null;aliExpressSkuId?:string|null;logisticsServiceName?:string|null};
export type AliExpressSourcing={localProductId?:string;sources?:AliExpressSource[];[k:string]:unknown};
type ShippingOption={serviceName?:string|null;freightAmount?:number|string|null;freightCurrency?:string|null;errorCode?:string|null;errorDescription?:string|null};
type ShippingOptions={sourceId?:number|string|null;countryIsoCode?:string|null;quantity?:number|string|null;refreshedAt?:string|null;options?:ShippingOption[];unitCostAmount?:number|string|null;unitCostCurrency?:string|null};
export class CheckoutPricingError extends Error{constructor(message:string,readonly status:number,readonly code:string){super(message);}}

// ── Drobne reguły kwot i walut (bez zmian względem starej apki) ──
export function normalizeCurrency(currency:string|null|undefined,fallback='pln'){const c=String(currency||fallback).trim().toLowerCase();if(!/^[a-z]{3}$/.test(c))throw Error('currency must be a three-letter ISO code');return c;}
const numeric=(v:number|string|null|undefined)=>typeof v==='string'?Number(v.replace(',','.')):Number(v);
export function toMinorUnits(v:number|string|null|undefined){const n=numeric(v);if(!Number.isFinite(n)||n<=0)throw Error('product price must be greater than zero');return Math.round(n*100);}
export function toNonNegativeMinorUnits(v:number|string|null|undefined){const n=numeric(v);if(!Number.isFinite(n)||n<0)throw Error('amount must be a non-negative number');return Math.round(n*100);}
export function convertMinorUnitsUp(amount:number,from:string,to:string,ratesToPln:Record<string,number>){
 if(!Number.isInteger(amount)||amount<0)throw Error('minor-unit amount must be a non-negative integer');
 const f=normalizeCurrency(from),t=normalizeCurrency(to);if(f===t)return amount;
 const fr=f==='pln'?1:Number(ratesToPln[f]),tr=t==='pln'?1:Number(ratesToPln[t]);
 if(!Number.isFinite(fr)||fr<=0)throw Error(`missing exchange rate for ${f.toUpperCase()}`);
 if(!Number.isFinite(tr)||tr<=0)throw Error(`missing exchange rate for ${t.toUpperCase()}`);
 return Math.ceil(amount*fr/tr);
}
export function calculateCheckoutCostFloor(productCostAmount:number,shippingCostAmounts:number[]){
 if(!Number.isInteger(productCostAmount)||productCostAmount<0)throw Error('product cost must be a non-negative minor-unit amount');
 if(!shippingCostAmounts.length)throw Error('shipping cost is required');
 if(shippingCostAmounts.some(a=>!Number.isInteger(a)||a<0))throw Error('shipping costs must be non-negative minor-unit amounts');
 const shippingCostAmount=Math.max(...shippingCostAmounts);return {productCostAmount,shippingCostAmount,minimumChargeAmount:productCostAmount+shippingCostAmount};
}
// Cena z aukcji dostawcy wygrywa z kartą produktu; przy wielu źródłach najdroższe, bo realizacja może pójść dowolnym.
export function resolveProductCostAmount(supplier:number[],catalog:number):{amount:number;source:'aliexpress'|'product_card'}{const usable=supplier.filter(a=>Number.isInteger(a)&&a>=0);return usable.length?{amount:Math.max(...usable),source:'aliexpress'}:{amount:catalog,source:'product_card'};}
export function normalizeQuantity(v:number|string|null|undefined){const q=Number(v??1);if(!Number.isInteger(q)||q<=0||q>99)throw Error('quantity must be an integer between 1 and 99');return q;}
const RESERVED_METADATA=new Set(['checkout_source','testFixture','store_id','store_order_id','product_id','quantity','source_preference','market','locale','delivery_days','delivery_promise','delivery_promise_days','variant_sku_id','variant_name','variant_label']);
export function sanitizeCustomerCheckoutMetadata(m:unknown){if(!m||typeof m!=='object'||Array.isArray(m))return {};return Object.fromEntries(Object.entries(m as Record<string,unknown>).filter(([k])=>!RESERVED_METADATA.has(k)));}
export function normalizeCheckoutIdempotencyKey(value:string|null|undefined){const v=value?.trim()??'';if(!/^[A-Za-z0-9._:-]{8,200}$/.test(v))throw Error('Idempotency-Key must contain 8-200 letters, digits, dots, underscores, colons or dashes');return v;}
export const stripeSessionIdempotencyKey=(key:string)=>`store-checkout:${normalizeCheckoutIdempotencyKey(key)}`;
function canonicalJson(value:unknown):string{
 if(value===null||typeof value!=='object')return JSON.stringify(value);
 if(Array.isArray(value))return `[${value.map(canonicalJson).join(',')}]`;
 return `{${Object.entries(value as Record<string,unknown>).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}
export const checkoutRequestFingerprint=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');

// ── Źródła AliExpress (BFF) ──
export function resolveAliExpressCheckoutSources(sourcing:AliExpressSourcing|null|undefined,preference:string|null|undefined='ALLOW_BACKUP',sourceId?:number|string|null):{ok:true;sources:AliExpressSource[]}|{ok:false;reason:string}{
 const sources=Array.isArray(sourcing?.sources)?sourcing!.sources:[];
 if(!sources.length)return {ok:false,reason:'Product has no AliExpress sources configured'};
 const enabled=sources.filter(s=>s.enabled!==false);if(!enabled.length)return {ok:false,reason:'All AliExpress sources for this product are disabled'};
 const pref=preference||'ALLOW_BACKUP';
 if(pref==='FORCE_SOURCE'){
  const wanted=Number(sourceId);if(!Number.isInteger(wanted)||wanted<=0)return {ok:false,reason:'Forced AliExpress source requires sourceId'};
  const selected=enabled.find(s=>Number(s.sourceId)===wanted);return selected?{ok:true,sources:[selected]}:{ok:false,reason:'Forced AliExpress source is missing or disabled'};
 }
 const primary=sources.find(s=>String(s.type??'').toUpperCase()==='PRIMARY');
 if(!primary)return {ok:false,reason:'Product has no primary AliExpress source configured'};
 if(pref==='PRIMARY_ONLY')return primary.enabled===false?{ok:false,reason:'Primary AliExpress source is disabled'}:{ok:true,sources:[primary]};
 return {ok:true,sources:[...enabled].sort((a,b)=>Number(a.priority??Number.MAX_SAFE_INTEGER)-Number(b.priority??Number.MAX_SAFE_INTEGER))};
}
export function validateAliExpressCheckoutSource(sourcing:AliExpressSourcing|null|undefined,preference:string|null|undefined='ALLOW_BACKUP',sourceId?:number|string|null){const r=resolveAliExpressCheckoutSources(sourcing,preference,sourceId);return r.ok?{ok:true as const}:{ok:false as const,reason:r.reason};}
export function selectAliExpressShippingOption(response:ShippingOptions|null|undefined,requested?:string|null){
 const ok=(Array.isArray(response?.options)?response!.options:[]).filter(o=>{const code=String(o.errorCode??'0').trim(),amount=numeric(o.freightAmount as any);return Boolean(o.serviceName?.trim())&&(code===''||code==='0')&&Number.isFinite(amount)&&amount>=0&&/^[A-Za-z]{3}$/.test(String(o.freightCurrency??'').trim());});
 const wanted=requested?.trim().toUpperCase();if(!wanted)return ok[0]??null;
 return ok.find(o=>o.serviceName?.trim().toUpperCase()===wanted)??null;
}
// Jeden klient BFF AliExpress dla checkoutu, realizacji, synchronizacji i kreatora. Bez tokenu nic nie wychodzi.
export function aliexpressBffConfig(){
 const base=(env('ALIEXPRESS_BFF_URL')||env('META_BFF_URL')||'').replace(/\/+$/,''),token=env('ALIEXPRESS_BFF_AUTH_TOKEN')||env('META_BFF_AUTH_TOKEN')||env('BFF_AUTH_TOKEN')||'';
 if(!base)throw new CommerceError('Missing ALIEXPRESS_BFF_URL',500,'ALIEXPRESS_BFF_URL_MISSING');
 if(!token)throw new CommerceError('Missing ALIEXPRESS_BFF_AUTH_TOKEN',500,'ALIEXPRESS_BFF_TOKEN_MISSING');
 return {base,authorization:token.startsWith('Bearer ')?token:`Bearer ${token}`};
}
export async function aliexpressBff(path:string,init:{method?:string;body?:unknown;headers?:Record<string,string>;timeoutMs?:number}={}){
 const {base,authorization}=aliexpressBffConfig();
 const r=await fetch(base+path,{method:init.method??(init.body===undefined?'GET':'POST'),headers:{Authorization:authorization,Accept:'application/json',...(init.body===undefined?{}:{'Content-Type':'application/json'}),...init.headers},...(init.body===undefined?{}:{body:JSON.stringify(init.body)}),signal:AbortSignal.timeout(init.timeoutMs??boundedMs(env('ALIEXPRESS_BFF_TIMEOUT_MS'),15000))});
 const text=await r.text();let data:any=text;try{data=text?JSON.parse(text):null;}catch{/* surowa treść zostaje do uzgodnienia */}
 return {status:r.status,ok:r.ok,data,text};
}
// Produkt jeszcze bez źródła: exchange odpowiada 404 PRODUCT_MAPPING_NOT_FOUND. To pusta strategia, nie awaria:
// configure_fulfillment czytało źródła przed zapisaniem mapowania i blokowało budowę „Missing AliExpress mapping”, zanim je utworzyło.
export async function productSourcing(productId:string){const r=await aliexpressBff(`/bff/aliexpress/product-sourcing/${encodeURIComponent(productId)}`);if(r.status===404)return {localProductId:productId,sources:[]} as AliExpressSourcing;if(!r.ok)throw new CommerceError(`Serwer AliExpress: ${r.data?.message??`HTTP ${r.status}`}`);return r.data as AliExpressSourcing;}
const preflightEnabled=()=>String(env('ALIEXPRESS_CHECKOUT_PREFLIGHT_ENABLED')??'true').toLowerCase()!=='false';
async function aliexpressReadiness(productId:string,pref:SourcePreference,sourceId:number|undefined):Promise<{ok:true;sourcing:AliExpressSourcing}|{ok:false;status:number;body:Record<string,unknown>}>{
 if(!preflightEnabled())return {ok:false,status:503,body:{error:'AliExpress checkout pricing requires the readiness integration',code:'ALIEXPRESS_PRICING_DISABLED'}};
 try{aliexpressBffConfig();}catch{return {ok:false,status:500,body:{error:'AliExpress checkout preflight is enabled but ALIEXPRESS_BFF_AUTH_TOKEN is missing'}};}
 try{
  const r=await aliexpressBff(`/bff/aliexpress/product-sourcing/${encodeURIComponent(productId)}`,{timeoutMs:boundedMs(env('ALIEXPRESS_BFF_TIMEOUT_MS'),15000)});
  if(r.status===404)return {ok:false,status:422,body:{error:'Product is not ready for AliExpress fulfillment',code:'ALIEXPRESS_SOURCE_MISSING',localProductId:productId,details:'Product has no AliExpress sources configured'}};
  if(!r.ok)return {ok:false,status:502,body:{error:'AliExpress readiness check failed',code:'ALIEXPRESS_READINESS_UPSTREAM_ERROR',localProductId:productId,upstreamStatus:r.status,upstream:r.data}};
  const check=validateAliExpressCheckoutSource(r.data,pref,sourceId);
  if(!check.ok)return {ok:false,status:422,body:{error:'Product is not ready for AliExpress fulfillment',code:'ALIEXPRESS_SOURCE_NOT_READY',localProductId:productId,details:check.reason}};
  return {ok:true,sourcing:r.data};
 }catch(e){return {ok:false,status:502,body:{error:'AliExpress readiness check failed',code:'ALIEXPRESS_READINESS_UPSTREAM_ERROR',localProductId:productId,details:e instanceof Error?e.message:String(e)}};}
}
async function shippingOptions(productId:string,sourceId:number,country:string,quantity:number,correlation:string){
 const path=`/bff/aliexpress/product-sourcing/${encodeURIComponent(productId)}/sources/${encodeURIComponent(String(sourceId))}/shipping-options`;
 const request=async(refresh:boolean)=>{
  let r;try{r=await aliexpressBff(refresh?path:`${path}?countryIsoCode=${encodeURIComponent(country)}&quantity=${quantity}`,{method:refresh?'POST':'GET',...(refresh?{body:{countryIsoCode:country,quantity}}:{}),timeoutMs:boundedMs(env('ALIEXPRESS_BFF_TIMEOUT_MS'),15000)});}
  catch(e){throw new CheckoutPricingError(`AliExpress shipping quote is unavailable: ${e instanceof Error?e.message:String(e)}`,502,'ALIEXPRESS_SHIPPING_UPSTREAM_ERROR');}
  if(!r.ok)throw new CheckoutPricingError(`AliExpress shipping quote failed with HTTP ${r.status}`,502,'ALIEXPRESS_SHIPPING_UPSTREAM_ERROR');
  return r.data as ShippingOptions;
 };
 const cached=await request(false),refreshedAt=cached.refreshedAt?Date.parse(String(cached.refreshedAt)):NaN;
 const configured=Number(env('ALIEXPRESS_SHIPPING_QUOTE_MAX_AGE_SECONDS')),maxAge=Number.isFinite(configured)?Math.min(Math.max(configured,60),86400):21600;
 if(Number.isFinite(refreshedAt)&&Date.now()-refreshedAt<=maxAge*1000)return cached;
 // Stara wycena jest lepsza niż zamknięta kasa: koszt wysyłki zmienia się w skali miesięcy, a cisza w kasie kosztuje od razu.
 try{return await request(true);}catch(e){
  if(!Array.isArray(cached.options)||!cached.options.length)throw e;
  logFlow('warn','checkout.shipping_quote.stale_fallback',correlation,{errorCode:'ALIEXPRESS_SHIPPING_STALE_FALLBACK',productId,sourceId,countryIsoCode:country,quantity,refreshedAt:cached.refreshedAt??null});
  return cached;
 }
}
export async function fetchRatesToPln(currencies:string[]){
 const required=new Set(currencies.map(c=>normalizeCurrency(c))),rates:Record<string,number>={pln:1},dates=new Set<string>();
 const base=(env('NBP_EXCHANGE_RATE_BASE_URL')||'https://api.nbp.pl/api/exchangerates/tables').replace(/\/+$/,'');
 for(const table of ['A','B']){
  if([...required].every(c=>rates[c]))break;
  let r:Response;try{r=await fetch(`${base}/${table}/?format=json`,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(boundedMs(env('NBP_EXCHANGE_RATE_TIMEOUT_MS'),5000))});}
  catch(e){throw new CheckoutPricingError(`Exchange-rate service is unavailable: ${e instanceof Error?e.message:String(e)}`,502,'EXCHANGE_RATE_UNAVAILABLE');}
  if(!r.ok)continue;
  const payload=await r.json().catch(()=>null);
  for(const t of Array.isArray(payload)?payload:[]){if(t.effectiveDate)dates.add(t.effectiveDate);for(const rate of t.rates??[]){if(!rate.code)continue;const mid=Number(rate.mid);if(Number.isFinite(mid)&&mid>0)rates[normalizeCurrency(rate.code)]=mid;}}
 }
 const missing=[...required].filter(c=>!rates[c]);
 if(missing.length)throw new CheckoutPricingError(`Missing exchange rate for ${missing.map(c=>c.toUpperCase()).join(', ')}`,502,'EXCHANGE_RATE_UNAVAILABLE');
 return {rates:Object.fromEntries([...required].map(c=>[c,rates[c]])),effectiveDates:[...dates].sort()};
}
type Product={id:string;name:string;ad_name:string|null;price:number|string|null;price_currency?:string|null;cogs:number|string|null;cogs_currency?:string|null;thumbnail_url:string|null};
type CostSnapshot={productCostAmount:number;shippingCostAmount:number;minimumChargeAmount:number;breakdown:Record<string,unknown>};
// Sklep ze stałą wysyłką: koszt z karty (lub oferty kreatora) w walucie płatności, bez odpytywania dostawcy.
function manualCostFloor(product:Product,quantity:number,currency:string,shipping:number):CostSnapshot{
 let unit:number;try{unit=toMinorUnits(product.cogs);}catch{throw new CheckoutPricingError('Product cost is missing or invalid',422,'PRODUCT_COST_MISSING');}
 const costCurrency=normalizeCurrency(product.cogs_currency||product.price_currency||currency);
 if(costCurrency!==currency)throw new CheckoutPricingError(`Manual fulfilment needs the product cost in ${currency.toUpperCase()}, got ${costCurrency.toUpperCase()}`,422,'MANUAL_COST_CURRENCY_MISMATCH');
 const productCostAmount=unit*quantity,shippingCostAmount=Math.max(0,Math.round(shipping));
 return {productCostAmount,shippingCostAmount,minimumChargeAmount:productCostAmount+shippingCostAmount,breakdown:{mode:'manual',currency,unitCostAmount:unit,quantity,shippingCostAmount}};
}
const allowedCountries=()=>(env('STRIPE_SHIPPING_ALLOWED_COUNTRIES')||'PL').split(',').map(v=>v.trim().toUpperCase()).filter(v=>/^[A-Z]{2}$/.test(v));
async function supplierCostFloor(product:Product,quantity:number,currency:string,sourcing:AliExpressSourcing,pref:SourcePreference,sourceId:number|undefined,logistics:string|undefined,correlation:string):Promise<CostSnapshot>{
 let productCostMinor:number;try{productCostMinor=toMinorUnits(product.cogs)*quantity;}catch{throw new CheckoutPricingError('Product cost is missing or invalid',422,'PRODUCT_COST_MISSING');}
 const productCostCurrency=normalizeCurrency(product.cogs_currency||product.price_currency||currency);
 const resolution=resolveAliExpressCheckoutSources(sourcing,pref,sourceId);if(!resolution.ok)throw new CheckoutPricingError(resolution.reason,422,'ALIEXPRESS_SOURCE_NOT_READY');
 const countries=allowedCountries();if(!countries.length)throw new CheckoutPricingError('No Stripe shipping countries are configured',500,'SHIPPING_COUNTRY_CONFIGURATION_MISSING');
 const quotes:{sourceId:number;countryIsoCode:string;serviceName:string;freightAmountMinor:number;freightCurrency:string;refreshedAt:string|null}[]=[];
 const supplierUnitCosts:{sourceId:number;unitCostMinor:number;currency:string}[]=[];
 for(const source of resolution.sources){
  const id=Number(source.sourceId);if(!Number.isInteger(id)||id<=0)throw new CheckoutPricingError('AliExpress source does not have a valid sourceId',422,'ALIEXPRESS_SOURCE_NOT_READY');
  for(const country of countries){
   const response=await shippingOptions(product.id,id,country,quantity,correlation);
   const selected=selectAliExpressShippingOption(response,logistics||source.logisticsServiceName||undefined);
   if(!selected?.serviceName||selected.freightAmount==null||!selected.freightCurrency)throw new CheckoutPricingError(`No usable AliExpress shipping option for source ${id} and ${country}`,422,'ALIEXPRESS_SHIPPING_OPTION_MISSING');
   quotes.push({sourceId:id,countryIsoCode:country,serviceName:selected.serviceName,freightAmountMinor:toNonNegativeMinorUnits(selected.freightAmount),freightCurrency:normalizeCurrency(selected.freightCurrency),refreshedAt:response.refreshedAt?String(response.refreshedAt):null});
   // Koszt własny od dostawcy przychodzi tą samą odpowiedzią co wysyłka; bez waluty kwota jest bezużyteczna.
   if(response.unitCostAmount!=null&&response.unitCostCurrency&&!supplierUnitCosts.some(c=>c.sourceId===id))supplierUnitCosts.push({sourceId:id,unitCostMinor:toNonNegativeMinorUnits(response.unitCostAmount),currency:normalizeCurrency(response.unitCostCurrency)});
  }
 }
 const rates=await fetchRatesToPln([currency,productCostCurrency,...quotes.map(q=>q.freightCurrency),...supplierUnitCosts.map(c=>c.currency)]);
 const supplierCostAmounts=supplierUnitCosts.map(c=>convertMinorUnitsUp(c.unitCostMinor*quantity,c.currency,currency,rates.rates));
 const catalog=convertMinorUnitsUp(productCostMinor,productCostCurrency,currency,rates.rates),resolved=resolveProductCostAmount(supplierCostAmounts,catalog);
 const converted=quotes.map(q=>({...q,checkoutAmount:convertMinorUnitsUp(q.freightAmountMinor,q.freightCurrency,currency,rates.rates)}));
 return {...calculateCheckoutCostFloor(resolved.amount,converted.map(q=>q.checkoutAmount)),breakdown:{checkoutCurrency:currency,
  productCost:{source:resolved.source,amountMinor:productCostMinor,currency:productCostCurrency,checkoutAmount:resolved.amount,catalogCheckoutAmount:catalog,supplierUnitCosts},
  shippingQuotes:converted,exchangeRates:{provider:'NBP',baseCurrency:'PLN',effectiveDates:rates.effectiveDates,rates:rates.rates}}};
}
// Nazwa sklepu na wyciągu: konto Stripe jest wspólne, a całość (prefiks + „* ” + sufiks) musi zmieścić się w 22 znakach.
const DIACRITICS:Record<string,string>={Ą:'A',Ć:'C',Ę:'E',Ł:'L',Ń:'N',Ó:'O',Ś:'S',Ź:'Z',Ż:'Z',ą:'A',ć:'C',ę:'E',ł:'L',ń:'N',ó:'O',ś:'S',ź:'Z',ż:'Z'};
const stripEdges=(v:string)=>v.trim().replace(/[-\s]+$/,'').trim();
export function hostToName(value:string){try{const bare=new URL(value).host.replace(/^www\./i,''),parts=bare.split('.');return parts.length>1?parts.slice(0,-1).join(' '):bare;}catch{return value;}}
export function statementDescriptorSuffix(liveUrl:string|null|undefined,fallbackName:string|null|undefined,maxLength=10){
 const raw=(liveUrl?.trim()?hostToName(liveUrl.trim()):fallbackName?.trim())??'';if(!raw)return null;
 const normalised=[...raw].map(ch=>DIACRITICS[ch]??ch).join('').toUpperCase().replace(/[^A-Z0-9 -]/g,' ').replace(/\s+/g,' ').trim();
 const hard=normalised.slice(0,maxLength),space=hard.lastIndexOf(' ');
 const cleaned=normalised.length<=maxLength?stripEdges(normalised):stripEdges(space>=4?hard.slice(0,space):hard);
 return /[A-Z]/.test(cleaned)?cleaned:null;
}
function clientTrace(req:Request|undefined,given:unknown):Record<string,string>{
 if(!req)return {};
 const m=(given&&typeof given==='object'?given:{}) as Record<string,unknown>,cut=(v:string|null|undefined)=>v?v.trim().slice(0,400):'';
 const ip=cut(req.headers.get('x-forwarded-for')).split(',')[0].trim()||cut(req.headers.get('x-real-ip')),ua=cut(req.headers.get('user-agent'));
 const page=(typeof m.strona==='string'&&cut(m.strona))||cut(req.headers.get('referer'));
 return {...(ip?{klient_ip:ip}:{}),...(ua?{klient_ua:ua}:{}),...(page?{strona:page}:{})};
}

// ── Historia cen i widok oferty (Omnibus) ──
export type PriceRow={id:number;unit_amount:number;regular_amount:number|null;currency:string;valid_from:Date;source:string;stripe_price_id:string|null};
/** Historia cen sklepu; db — połączenie transakcji, gdy czyta ją kod pod blokadą (commerce-builder: bez zapytań innym połączeniem
 *  w trakcie transakcji). */
export async function priceRows(storeId:string,mode:Mode,db:{query:(sql:string,args?:any[])=>Promise<any>}=baza()):Promise<PriceRow[]>{
 return (await db.query('SELECT id,unit_amount,regular_amount,currency,valid_from,source,stripe_price_id FROM store_price_history WHERE store_id=$1 AND mode=$2 ORDER BY valid_from,id',[storeId,mode])).rows.map((r:any)=>({...r,id:Number(r.id)}));
}
const DAY=86_400_000;
// Najniższa cena obowiązująca w 30 dniach przed T (krócej, gdy sprzedaż ruszyła później); tylko w walucie bieżącej ceny.
export function lowestBefore(rows:PriceRow[],at:Date,currency:string){
 const from=at.getTime()-30*DAY;let lowest:number|null=null;
 rows.forEach((r,i)=>{const start=new Date(r.valid_from).getTime(),end=i+1<rows.length?new Date(rows[i+1].valid_from).getTime():at.getTime();
  if(r.currency===currency&&start<at.getTime()&&end>from&&end>start)lowest=lowest===null?r.unit_amount:Math.min(lowest,r.unit_amount);});
 return lowest;
}
// Obniżka trwa od ostatniego spadku ceny w bieżącej serii promocyjnej (wiersze z regular_amount). Przekreślona cena to zawsze
// najniższa cena z 30 dni przed tym spadkiem — prawdziwa wcześniejsza cena sprzedaży — i tylko gdy jest wyższa od obecnej.
export function priceDisplay(rows:PriceRow[]){
 const last=rows.at(-1);if(!last)return null;
 const plain={price:last.unit_amount,currency:last.currency,regular_price:null as number|null,lowest_30d:null as number|null,discount_pct:null as number|null,free_shipping:true as const};
 if(last.regular_amount==null)return plain;
 let start=rows.length-1;while(start>0&&rows[start-1].regular_amount!=null)start--;
 // Ta sama cena bez przekreślenia tuż przed serią należy do tej samej obniżki (np. 364,99 zł bez
 // przekreślenia po 486,99 zł to nadal cena po obniżce): spadek liczy się od chwili, gdy ta cena
 // weszła, najwyżej sprzed 30 dni.
 const series=start;while(start>0&&rows[start-1].regular_amount==null&&rows[start-1].unit_amount===last.unit_amount&&rows[start-1].currency===last.currency)start--;
 let k=-1;for(let i=rows.length-1;i>=Math.max(start,1);i--)if(rows[i].unit_amount<rows[i-1].unit_amount){k=i;break;}
 if(k>=0&&k<series&&new Date(last.valid_from).getTime()-new Date(rows[k].valid_from).getTime()>30*DAY)return plain;
 // Podwyżka po ostatniej obniżce kończy przekreślenie: klient płacił niedawno mniej niż obecna cena.
 if(k<0||rows.slice(k).some(r=>r.unit_amount>rows[k].unit_amount))return plain;
 const lowest=lowestBefore(rows.slice(0,k),new Date(rows[k].valid_from),last.currency);
 if(lowest===null||lowest<=last.unit_amount)return plain;
 // Procent jak w cenniku (store-pricing.ts): zaokrąglony do całości względem najniższej ceny z 30 dni.
 const pct=discountPct(last.unit_amount,lowest);
 return {...plain,regular_price:lowest,lowest_30d:lowest,discount_pct:pct>=1?pct:null};
}
type StoreRow={id:string;product_id:string|null;my_brand_id:string|null;live_url:string|null;preview_url:string|null;fulfillment_mode:string|null;shipping_cost_source:string|null;manual_shipping_amount:number|null;payment_mode:Mode;autonomous_build_id:string|null;autonomous_offer:any;domain?:string|null};
// Cena, którą pobiera checkout: ostatni wiersz historii trybu sklepu; dawne oferty bez historii — zapisana cena oferty.
export async function currentPrice(store:Pick<StoreRow,'id'|'payment_mode'|'autonomous_offer'>){
 const last=(await priceRows(store.id,store.payment_mode)).at(-1);
 if(last)return {unit_amount:last.unit_amount,currency:last.currency,stripe_price_id:last.stripe_price_id};
 const o=store.autonomous_offer;if(!o)return null;
 return {unit_amount:Number(o.unit_amount),currency:String(o.currency),stripe_price_id:(store.payment_mode==='test'?o.test_price_id:o.live_price_id)??null};
}
export async function offerView(storeId:string){
 const store=(await baza().query('SELECT s.id,s.payment_mode,s.autonomous_offer,p.price,p.price_currency FROM stores s LEFT JOIN commerce_products p ON p.id=s.product_id WHERE s.id=$1',[storeId])).rows[0];
 if(!store)throw new CommerceError('Nieznany sklep',404,'STORE_NOT_FOUND');
 const shown=priceDisplay(await priceRows(store.id,store.payment_mode));if(shown)return shown;
 const legacy=await currentPrice(store);
 if(legacy)return {price:legacy.unit_amount,currency:legacy.currency,regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true as const};
 // Brak ceny (sklep przed ofertą): price=null, witryna pokazuje „Cena w przygotowaniu” zamiast błędu.
 let price:number|null=null;try{price=toMinorUnits(store.price);}catch{/* produkt bez ceny */}
 return {price,currency:normalizeCurrency(store.price_currency||env('STRIPE_DEFAULT_CURRENCY')||'pln'),regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true as const};
}

// ── Powrót z Checkout (bez otwartego przekierowania) ──
// Dozwolone są wyłącznie: origin live_url sklepu (z www i bez), domena sklepu z kreatora oraz jego ścieżka na hoście sklepów.
export function returnUrlAllowed(store:Pick<StoreRow,'live_url'|'autonomous_build_id'|'domain'>,value:string){
 let url:URL;try{url=new URL(value);}catch{return false;}
 if(url.username||url.password||!['https:','http:'].includes(url.protocol))return false;
 const origins=new Set<string>();
 const add=(origin:string)=>{try{const u=new URL(origin);if(u.protocol!=='https:'&&u.hostname!=='localhost')return;const bare=u.host.replace(/^www\./i,'');origins.add(`${u.protocol}//${bare}`);origins.add(`${u.protocol}//www.${bare}`);}catch{/* pusty adres sklepu */}};
 if(store.live_url&&!store.live_url.startsWith(shopOrigin()))add(store.live_url);
 if(store.domain)add(`https://${store.domain}`);
 if(origins.has(url.origin))return true;
 return !!store.autonomous_build_id&&url.origin===new URL(shopOrigin()).origin&&url.pathname.startsWith(`/s/${store.autonomous_build_id}/`);
}
const shopOrigin=()=>env('STORE_SHOP_ORIGIN')||'http://shops.localhost:8080';

/** Termin dostawy kupiony razem z zamówieniem (PL i kraje): migawka w metadanych zamówienia, z której idą
 *  maile i alert spóźnionej paczki (delivery_promise_days) — późniejsza zmiana oferty nie zmienia obietnicy opłaconego zamówienia. Sklep
 *  z kreatora: termin wersji strony, na której klient kupuje (live — opublikowana, test — kandydat w odbiorze; store_build_runs.
 *  delivery_promises), a dla wersji sprzed przypinania termin z oferty sklepu i jej potwierdzenia (kraj — w języku rynku). Bez znanego
 *  terminu migawki nie ma (mail nie wymyśla „do 14 dni”). */
async function checkoutDeliveryPromise(store:StoreRow,mode:Mode):Promise<{delivery_promise?:string;delivery_promise_days?:string}>{
 const run=store.autonomous_build_id?(await baza().query("SELECT delivery_promises->(CASE WHEN $2 THEN published_hash ELSE candidate_hash END) AS shown,offer->'delivery_confirmation' AS confirmation FROM store_build_runs WHERE id=$1",[store.autonomous_build_id,mode==='live'])).rows[0]:null;
 const language=store.autonomous_offer?.market?.language;
 const shown=run?.shown?.text?run.shown:language?marketDeliveryPromise({language:String(language)},store.autonomous_offer?.delivery):deliveryPromise(store.autonomous_offer?.delivery,run?.confirmation);
 const text=shown?.text,days=Number(shown?.max_days);
 return typeof text==='string'&&text.trim()?{delivery_promise:text.trim(),...(Number.isInteger(days)&&days>0?{delivery_promise_days:String(days)}:{})}:{};
}
/** Kolor wybrany na stronie sklepu: sku_id koloru produktu i jego nazwa w języku sklepu. */
export type CheckoutVariant={sku_id:string;name:string;label:string};
/** Pozycja koszyka: kolor (albo produkt bez kolorów) i jego ilość. */
export type CheckoutItem={variant?:CheckoutVariant;quantity:number};
/** Pozycja zapisana w zamówieniu (store_orders.items): kolor w języku sklepu, ilość i źródło BFF, pod które kupujemy ten kolor. */
export type OrderItem={variant_sku_id:string;variant_name:string;variant_label:string;quantity:number;source_id:number};
// Limity koszyka: do 10 różnych kolorów — sesja Stripe rozwija line_items pierwszą stroną (10 pozycji), a webhook porównuje
// z zamówieniem każdą linię; BFF przyjmuje do 50 linii. Razem do 20 sztuk — tyle co dotąd jedno zamówienie (strona 1–20,
// wycena dostawy i próg kosztu liczone dla tej samej skali), więc koszyk nie otwiera zamówień większych niż dziś.
export const CART_MAX_LINES=10,CART_MAX_QUANTITY=20;
/** Pozycje koszyka po walidacji: ten sam kolor łączony w jedną pozycję, 1–10 pozycji, ilość pozycji 1–20, suma do 20 sztuk;
 *  produkt z kolorami ma kolor w każdej pozycji, produkt bez kolorów — jedną pozycję bez koloru. */
export function normalizeCheckoutItems(items:unknown):{ok:true;lines:CheckoutItem[]}|{ok:false;error:string;code:string}{
 const bad=(error:string,code='INVALID_CART')=>({ok:false as const,error,code});
 if(!Array.isArray(items)||!items.length)return bad('Koszyk jest pusty');
 if(items.length>CART_MAX_QUANTITY)return bad(`Najwyżej ${CART_MAX_QUANTITY} sztuk w jednym zamówieniu`,'INVALID_QUANTITY');
 const lines:CheckoutItem[]=[];
 for(const raw of items){
  const item=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:null;if(!item)return bad('Nieprawidłowa pozycja koszyka');
  const quantity=item.quantity;
  if(typeof quantity!=='number'||!Number.isInteger(quantity)||quantity<1||quantity>CART_MAX_QUANTITY)return bad('Nieprawidłowa ilość','INVALID_QUANTITY');
  const v=item.variant as Record<string,unknown>|undefined;
  if(v!==undefined&&(!v||typeof v!=='object'||typeof v.sku_id!=='string'||!/^\d{1,30}$/.test(v.sku_id)||typeof v.name!=='string'||!v.name.trim()||typeof v.label!=='string'||!v.label.trim()))return bad('Nieprawidłowy kolor','INVALID_VARIANT');
  const variant=v?{sku_id:String(v.sku_id),name:String(v.name).trim().slice(0,40),label:String(v.label).trim().slice(0,30)}:undefined;
  const same=lines.find(l=>(l.variant?.sku_id??null)===(variant?.sku_id??null));
  if(same)same.quantity+=quantity;else lines.push({quantity,...(variant?{variant}:{})});
 }
 if(lines.some(l=>l.variant)&&lines.some(l=>!l.variant))return bad('Wybierz kolor każdej pozycji','INVALID_VARIANT');
 if(lines.length>CART_MAX_LINES)return bad(`Najwyżej ${CART_MAX_LINES} różnych kolorów w jednym zamówieniu`);
 if(lines.reduce((n,l)=>n+l.quantity,0)>CART_MAX_QUANTITY)return bad(`Najwyżej ${CART_MAX_QUANTITY} sztuk w jednym zamówieniu`,'INVALID_QUANTITY');
 return {ok:true,lines};
}
const stripeImage=(v:unknown)=>typeof v==='string'&&v.length<=2000&&/^https:\/\/[^\s]+$/.test(v)?v:null;
export type CheckoutInput={storeId:string;quantity?:unknown;customerEmail?:string;successUrl?:string;cancelUrl?:string;sourcePreference?:string;sourceId?:number;logisticsServiceName?:string;metadata?:unknown;variant?:CheckoutVariant;
 /** Koszyk: pozycje zamiast quantity/variant; zdjęcie produktu do linii kolorów w kasie Stripe. */
 items?:unknown;imageUrl?:string|null;
 /** Zdjęcie każdego koloru (sku_id → https): packshot SKU albo zdjęcie koloru ze sklepu; bez wpisu — imageUrl. */
 imageUrls?:Record<string,string>|null;idempotencyKey:string|null;req?:Request;correlation:string};
export async function createCheckout(input:CheckoutInput):Promise<{status:number;body:Record<string,unknown>}>{
 const respond=(body:Record<string,unknown>,status=200)=>({status,body});
 const {storeId,correlation}=input;
 try{
  if(!storeId)return respond({error:'store_id required',code:'STORE_ID_REQUIRED'},400);
  logFlow('info','checkout.session.requested',correlation,{storeId});
  let key:string;try{key=normalizeCheckoutIdempotencyKey(input.idempotencyKey);}catch(e){return respond({error:e instanceof Error?e.message:String(e),code:'INVALID_IDEMPOTENCY_KEY'},400);}
  // Koszyk: pozycje po kolorach; dawne wywołanie (quantity + variant) to jedna pozycja, liczona dokładnie jak dotąd.
  const cart=input.items!==undefined;let lines:CheckoutItem[];
  if(cart){const n=normalizeCheckoutItems(input.items);if(!n.ok)return respond({error:n.error,code:n.code},400);lines=n.lines;}
  else lines=[{quantity:normalizeQuantity(input.quantity as any),...(input.variant?{variant:input.variant}:{})}];
  const quantity=lines.reduce((n,l)=>n+l.quantity,0);
  if(!UUID_RE.test(storeId))return respond({error:'store not found or missing product_id',code:'STORE_NOT_FOUND'},404);
  const store:StoreRow|undefined=(await baza().query('SELECT s.id,s.product_id,s.my_brand_id,s.live_url,s.preview_url,s.fulfillment_mode,s.shipping_cost_source,s.manual_shipping_amount,s.payment_mode,s.autonomous_offer,s.autonomous_build_id,b.domain FROM stores s LEFT JOIN autonomous_store_builds b ON b.build_id=s.autonomous_build_id WHERE s.id=$1',[storeId])).rows[0];
  if(!store?.product_id)return respond({error:'store not found or missing product_id',code:'STORE_NOT_FOUND'},404);
  const mode=store.payment_mode==='test'?'test':'live',price=store.autonomous_offer?await currentPrice(store):null;
  if(store.autonomous_build_id&&mode==='live'&&!price?.stripe_price_id)return respond({error:'Store is awaiting independent acceptance',code:'STORE_NOT_READY'},409);
  stripeKey(mode);
  for(const [name,url] of [['success_url',input.successUrl],['cancel_url',input.cancelUrl]] as const)
   if(url&&!returnUrlAllowed(store,url))return respond({error:`${name} must point to this store`,code:'INVALID_RETURN_URL'},400);
  const brand=store.my_brand_id?(await baza().query('SELECT name FROM commerce_brands WHERE id=$1',[store.my_brand_id])).rows[0]:null;
  const product:Product|undefined=(await baza().query('SELECT id,name,ad_name,price,price_currency,cogs,cogs_currency,thumbnail_url FROM commerce_products WHERE id=$1',[store.product_id])).rows[0];
  if(!product)return respond({error:'product not found',code:'PRODUCT_NOT_FOUND'},404);
  if(store.autonomous_offer){
   // Oferta kreatora jest cennikiem tego sklepu; produkt źródłowy zostaje bez zmian. Cena = bieżący wiersz historii cen.
   const o=store.autonomous_offer;product.price=price!.unit_amount/100;product.price_currency=price!.currency;product.cogs=Number(o.cogs_amount)/100;product.cogs_currency=price!.currency;
  }
  const unitAmount=price?.unit_amount??toMinorUnits(product.price),totalAmount=unitAmount*quantity;
  const currency=normalizeCurrency(price?.currency||product.price_currency||env('STRIPE_DEFAULT_CURRENCY')||'pln');
  // Produkt z kolorami: każdy kolor ma własne źródło w BFF, więc zakup idzie zawsze dokładnie pod kupiony kolor
  // (bez zapasowego źródła innego koloru); stary sklep bez wyboru koloru kupuje kolor główny. Także produkt z jednym
  // SKU kupuje pod przypięte źródło SKU ze strony (configure_fulfillment); produkt bez przypięcia zostaje przy ALLOW_BACKUP.
  // Koszyk: każdy kolor ma swoje źródło (FORCE_SOURCE pod ten kolor); kolor bez przypięcia zatrzymuje cały koszyk.
  const colours=(await baza().query('SELECT sku_id,source_id,main FROM store_variant_sources WHERE product_id=$1',[product.id])).rows;
  const picked=lines.map(l=>({...l,colour:(l.variant?colours.find((c:any)=>c.sku_id===l.variant!.sku_id):colours.find((c:any)=>c.main))??null}));
  if(picked.some(l=>l.variant&&!l.colour))return respond({error:'Ten kolor nie jest jeszcze gotowy do realizacji',code:'VARIANT_NOT_READY'},409);
  const colour=picked[0].colour;
  const rawPref=colour?'FORCE_SOURCE':String(input.sourcePreference||'ALLOW_BACKUP');
  if(!['PRIMARY_ONLY','ALLOW_BACKUP','FORCE_SOURCE'].includes(rawPref))return respond({error:'invalid source_preference',code:'INVALID_SOURCE_PREFERENCE'},400);
  if(colour)input={...input,sourceId:Number(colour.source_id)};
  // Sprzedaż live nie przyjmuje płatności za SKU, którego AliExpress potwierdził brak (wyprzedany, zniknął z oferty, brak dostawy do
  // kraju sklepu) — klient nie zapłaci za towar, którego nie da się zamówić. Chwilowy brak odczytu nie zamyka kasy; sklep zostaje.
  if(mode==='live'&&store.autonomous_build_id){
   let unavailable:string|null=null;
   for(const sku of [...new Set(picked.map(l=>l.colour?.sku_id??null))]){unavailable=await storeOfferUnavailable(store.id,sku);if(unavailable)break;}
   if(unavailable){logFlow('warn','checkout.session.supplier_unavailable',correlation,{errorCode:'SUPPLIER_OFFER_UNAVAILABLE',storeId,productId:product.id,reason:unavailable});
    return respond({error:'This product is temporarily unavailable',code:'SUPPLIER_OFFER_UNAVAILABLE'},409);}
  }
  // Usługa dostawy wybrana przy doborze dostawcy (oferta sklepu: delivery.service). Bez niej AliExpress brał pierwszą/najtańszą,
  // np. darmową 55–70 dni zamiast 8–18 dni za kilka złotych. Zamówienie zapisuje ją
  // w logistics_service_name, a realizacja przekazuje ją AliExpressowi.
  const offerService=String(store.autonomous_offer?.delivery?.service??'').trim(),chosenService=offerService&&offerService!=='AliExpress'&&!offerService.includes(',')?offerService:undefined;
  const pref=rawPref as SourcePreference,logistics=input.logisticsServiceName?.trim()||((store.shipping_cost_source??'fixed')!=='quote'?chosenService:undefined);
  let cost:CostSnapshot;
  try{
   // Wycena u dostawcy tylko dla sklepu z shipping_cost_source=quote; dostawca potrafi odmówić wyceny, a próg znamy z karty.
   // Koszyk kilku kolorów: towar za sumę sztuk, a dostawa — stała kwota albo wycena — osobno dla każdej linii zamówienia u dostawcy
   // (każdy kolor to osobny SKU i osobna linia), więc próg kosztu nie zaniża realizacji. Jedna pozycja liczy się jak dotąd.
   if((store.shipping_cost_source??'fixed')!=='quote')cost=manualCostFloor(product,quantity,currency,(store.manual_shipping_amount??0)*picked.length);
   else{const ready=await aliexpressReadiness(product.id,pref,input.sourceId);
    // Awaria sprawdzenia (5xx): klient kasy dostaje ogólny tekst i kod — odpowiedź BFF, treść wyjątku i braki konfiguracji
    // tylko w logu. Produkt niegotowy do realizacji (422) — jak dotąd.
    if(!ready.ok&&ready.status>=500){logFlow('error','checkout.session.readiness_failed',correlation,{storeId,productId:product.id,status:ready.status,...ready.body});
     return respond({error:'Checkout session could not be created',code:String(ready.body.code??'CHECKOUT_SESSION_FAILED')},ready.status);}
    if(!ready.ok)return respond(ready.body,ready.status);
    if(picked.length===1)cost=await supplierCostFloor(product,quantity,currency,ready.sourcing,pref,input.sourceId,logistics,correlation);
    else{const parts:{sku_id:string|null;quantity:number;cost:CostSnapshot}[]=[];
     for(const l of picked)parts.push({sku_id:l.colour?.sku_id??null,quantity:l.quantity,cost:await supplierCostFloor(product,l.quantity,currency,ready.sourcing,pref,l.colour?Number(l.colour.source_id):input.sourceId,logistics,correlation)});
     const productCostAmount=parts.reduce((n,p)=>n+p.cost.productCostAmount,0),shippingCostAmount=parts.reduce((n,p)=>n+p.cost.shippingCostAmount,0);
     cost={productCostAmount,shippingCostAmount,minimumChargeAmount:productCostAmount+shippingCostAmount,breakdown:{lines:parts.map(p=>({sku_id:p.sku_id,quantity:p.quantity,productCostAmount:p.cost.productCostAmount,shippingCostAmount:p.cost.shippingCostAmount,...p.cost.breakdown}))}};}}
  }catch(e){
   if(e instanceof CheckoutPricingError){logFlow('warn','checkout.session.pricing_rejected',correlation,{errorCode:e.code,storeId,productId:product.id,quantity});return respond({error:e.message,code:e.code},e.status);}
   throw e;
  }
  // Cło i opłaty UE paczki (AliExpress dolicza je przy płatności, bywa że więcej niż towar z wysyłką): raz na
  // zamówienie, w walucie płatności. Wchodzą do progu kosztu, a zapisane w cost_breakdown.importFee — do limitu agenta płatności.
  // Brak kursu NBP nie zamyka kasy: limit agenta policzy wtedy opłatę z przepisu (import-fees.ts orderImportFee).
  // Opłata podnosi tylko próg kasy poniżej — minimum_charge_amount zamówienia zostaje towar + dostawa, bo tak pilnuje go baza
  // (store_orders_cost_amounts_check i reserve_store_checkout_v2). Dodana do minimum zamykała każdą kasę („Invalid checkout cost snapshot”).
  let importFeeAmount=0;
  if(store.autonomous_build_id){
   try{const r=await importFeeFor({country:store.autonomous_offer?.market?.country??'PL',ship_from:await storeShipFrom(store),currency});
    importFeeAmount=r.amount;cost={...cost,breakdown:{...cost.breakdown,importFee:{...r.fee,amount:r.amount,currency,samples:r.samples}}};
   }catch(e){logFlow('warn','checkout.import_fee.unavailable',correlation,{storeId,productId:product.id,error:e instanceof Error?e.message:String(e)});}
  }
  if(totalAmount<cost.minimumChargeAmount+importFeeAmount){
   logFlow('warn','checkout.session.below_cost_rejected',correlation,{errorCode:'CHECKOUT_PRICE_BELOW_FULFILLMENT_COST',storeId,productId:product.id,quantity,currency,totalAmount,minimumChargeAmount:cost.minimumChargeAmount,importFeeAmount,productCostAmount:cost.productCostAmount,shippingCostAmount:cost.shippingCostAmount});
   return respond({error:'Checkout is unavailable because the configured price is below fulfillment cost',code:'CHECKOUT_PRICE_BELOW_FULFILLMENT_COST'},422);
  }
  // Rynek sklepu: zamówienie zapisuje rynek, język i szacunek dostawy z chwili zakupu — maile, zwroty
  // i statusy czytają ten snapshot, nie bieżący default panelu. Sklepy PL (bez rynku) mają dotychczasowe metadane.
  // Szacunek dostawy AliExpress z oferty (PL i rynki) zapisany w zamówieniu do audytu i termin dla klienta z chwili zakupu
  // (delivery_promise i delivery_promise_days, checkoutDeliveryPromise) — także w sklepie kraju, w jego języku.
  const offerMarket=store.autonomous_offer?.market,delivery=store.autonomous_offer?.delivery;
  const deliveryMeta=delivery?.min_days!=null&&delivery?.max_days!=null?{delivery_days:`${delivery.min_days}-${delivery.max_days}`}:{};
  const marketMeta=offerMarket?.id?{market:String(offerMarket.id),locale:String(offerMarket.content_locale),...deliveryMeta,...await checkoutDeliveryPromise(store,mode)}:{...deliveryMeta,...await checkoutDeliveryPromise(store,mode)};
  // Jeden kolor: dotychczasowe metadane koloru (Stripe, maile, panel); kilka kolorów — pozycje wyłącznie w zamówieniu (store_orders.items),
  // a w Stripe tylko store_order_id i suma sztuk (limity metadanych Stripe: 50 kluczy po 500 znaków).
  const only=picked.length===1?picked[0].variant:undefined;
  const variantMeta=only?{variant_sku_id:only.sku_id,variant_name:only.name,variant_label:only.label}:{};
  // Pozycje zapisuje tylko koszyk ({items}); dawny zakup jednego koloru ({quantity,variant}) zostaje dokładnie jak dotąd.
  const orderItems:OrderItem[]|null=cart&&picked.some(l=>l.variant)?picked.map(l=>({variant_sku_id:l.variant!.sku_id,variant_name:l.variant!.name,variant_label:l.variant!.label,quantity:l.quantity,source_id:Number(l.colour!.source_id)})):null;
  const metadata={...sanitizeCustomerCheckoutMetadata(input.metadata),...clientTrace(input.req,input.metadata),store_id:storeId,product_id:product.id,source_preference:pref,checkout_source:'store-checkout',...marketMeta,...variantMeta};
  const customerEmail=input.customerEmail?.trim()||null;
  const fingerprint=checkoutRequestFingerprint({storeId,productId:product.id,quantity,currency,unitAmount,totalAmount,productCostAmount:cost.productCostAmount,shippingCostAmount:cost.shippingCostAmount,minimumChargeAmount:cost.minimumChargeAmount,costBreakdown:cost.breakdown,customerEmail:customerEmail?.toLowerCase()||null,sourcePreference:pref,sourceId:input.sourceId??null,logisticsServiceName:logistics||null,successUrl:input.successUrl||null,cancelUrl:input.cancelUrl||null,metadata,...(cart?{items:orderItems??lines.map(l=>({quantity:l.quantity}))}:{})});
  let order:{order_id:string;order_status:string;stripe_checkout_session_id:string|null;stripe_checkout_url:string|null};
  try{
   order=(await baza().query('SELECT * FROM reserve_store_checkout_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17::jsonb,$18::jsonb)',[key,fingerprint,storeId,product.id,quantity,currency,unitAmount,totalAmount,cost.productCostAmount,cost.shippingCostAmount,cost.minimumChargeAmount,json(cost.breakdown),customerEmail,pref,input.sourceId??null,logistics??null,json(metadata),json(orderItems)])).rows[0];
  }catch(e:any){if(e?.code==='23505')return respond({error:'Idempotency key was already used with a different checkout request',code:'IDEMPOTENCY_CONFLICT'},409);throw e;}
  if(!order)throw Error('Checkout reservation did not return an order');
  if(order.stripe_checkout_session_id&&order.stripe_checkout_url){
   logFlow('info','checkout.session.replayed',correlation,{storeId,productId:product.id,orderId:order.order_id});
   return respond({orderId:order.order_id,checkoutSessionId:order.stripe_checkout_session_id,checkoutUrl:order.stripe_checkout_url,idempotentReplay:true});
  }
  // Własny adres sklepu bije wszystko: klient, który zapłacił na bubloshop.example, wraca na bubloshop.example, nie do narzędzia.
  const base=store.live_url||env('PUBLIC_STORE_BASE_URL')||store.preview_url||env('SITE_URL')||'https://example.com';
  const withParams=(url:string,outcome:string)=>`${url}${url.includes('?')?'&':'?'}checkout=${outcome}&order_id=${order.order_id}`;
  const form=new URLSearchParams(),add=(k:string,v:unknown)=>{if(v!==null&&v!==undefined&&v!=='')form.append(k,String(v));};
  add('mode','payment');
  const display=brand?.name?.trim();if(display)add('branding_settings[display_name]',display.slice(0,100));
  add('success_url',withParams(input.successUrl||base,'success'));add('cancel_url',withParams(input.cancelUrl||base,'cancelled'));
  // Nazwa w kasie: linia oferty sklepu „marka - nazwa” w języku jego rynku (store-product-name.ts), nie robocza
  // nazwa produktu z panelu; nazwa katalogu tylko w sklepie bez oferty kreatora. Bez długich myślników.
  const title=bezDlugichMyslnikowWSklepie(String(store.autonomous_offer?.name??'').trim()||(product.ad_name&&product.ad_name.trim())||product.name);
  if(orderItems){
   // Kolory: osobna linia na kolor z nazwą „Produkt - Kolor: X” w tej samej cenie jednostkowej co cennik sklepu.
   // Zdjęcie linii: zdjęcie TEGO koloru (packshot SKU albo zdjęcie koloru ze sklepu),
   // a og:image oglądanej wersji sklepu tylko dla koloru bez własnego zdjęcia.
   const image=stripeImage(input.imageUrl)??stripeImage(product.thumbnail_url);
   const lineImage=(sku:string)=>stripeImage(input.imageUrls?.[sku])??image;
   orderItems.forEach((item,i)=>{const p=`line_items[${i}]`,img=lineImage(item.variant_sku_id);add(`${p}[quantity]`,item.quantity);add(`${p}[price_data][currency]`,currency);add(`${p}[price_data][unit_amount]`,unitAmount);
    add(`${p}[price_data][product_data][name]`,bezDlugichMyslnikowWSklepie(`${title} - ${item.variant_label}: ${item.variant_name}`).slice(0,250));if(img)add(`${p}[price_data][product_data][images][0]`,img);});
  }else{
   add('line_items[0][quantity]',quantity);
   if(price?.stripe_price_id)add('line_items[0][price]',price.stripe_price_id);
   else{add('line_items[0][price_data][currency]',currency);add('line_items[0][price_data][unit_amount]',unitAmount);add('line_items[0][price_data][product_data][name]',title);if(product.thumbnail_url)add('line_items[0][price_data][product_data][images][0]',product.thumbnail_url);}
  }
  add('client_reference_id',order.order_id);add('phone_number_collection[enabled]',true);add('customer_email',input.customerEmail);
  // Kolor widoczny przy płatności (cena i produkt Stripe są wspólne dla wszystkich kolorów).
  if(only)add('custom_text[submit][message]',`${only.label}: ${only.name}`);
  // Język kasy Stripe = język sklepu rynku (locale z obsługiwanej listy Stripe); waluta wynika z ceny (Price) tej oferty.
  // Sklep polski (oferta bez rynku) ma kasę po polsku, a nie w języku przeglądarki klienta.
  add('locale',offerMarket?.stripe_locale||'pl');
  (store.autonomous_offer?.shipping_countries??allowedCountries()).forEach((c:string,i:number)=>add(`shipping_address_collection[allowed_countries][${i}]`,c));
  const suffix=statementDescriptorSuffix(store.live_url,brand?.name??product.name);if(suffix)add('payment_intent_data[statement_descriptor_suffix]',suffix);
  for(const [k,v] of Object.entries({...metadata,store_order_id:order.order_id,quantity:String(quantity)})){if(v==null||typeof v==='object')continue;add(`metadata[${k}]`,String(v));add(`payment_intent_data[metadata][${k}]`,String(v));}
  let session:any;
  try{session=await stripeApi(mode,'checkout/sessions',{form,idempotencyKey:stripeSessionIdempotencyKey(key),timeoutMs:30000});}
  catch(e){
   if(!(e instanceof StripeError))throw e;
   await baza().query("UPDATE store_orders SET status='checkout_failed',last_error=$3 WHERE id=$1 AND checkout_idempotency_key=$2",[order.order_id,key,JSON.stringify(e.body).slice(0,1200)]);
   logFlow('warn','checkout.session.stripe_rejected',correlation,{errorCode:'STRIPE_CHECKOUT_REJECTED',storeId,productId:product.id,orderId:order.order_id,stripeStatus:e.status});
   return respond({error:'Stripe rejected checkout session request',code:'STRIPE_CHECKOUT_REJECTED'},502);
  }
  const done=(await baza().query('SELECT * FROM complete_store_checkout_session($1,$2,$3,$4)',[order.order_id,key,session.id,session.url])).rows;
  if(!done.length)throw Error('Stripe Checkout Session was not persisted');
  logFlow('info','checkout.session.created',correlation,{storeId,productId:product.id,orderId:order.order_id,checkoutSessionId:session.id});
  return respond({orderId:order.order_id,checkoutSessionId:session.id,checkoutUrl:session.url},201);
 }catch(e){
  const error=safeError(e,'CHECKOUT_SESSION_FAILED');
  logFlow('error','checkout.session.failed',correlation,{errorCode:error.code,errorType:error.type});
  return respond({error:'Checkout session could not be created',code:error.code},500);
 }
}
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type, idempotency-key, x-correlation-id','Access-Control-Expose-Headers':'X-Correlation-ID','Access-Control-Allow-Methods':'POST, OPTIONS'};
// Publiczny POST /functions/v1/store-create-checkout-session (ta sama umowa co w starej apce).
export async function checkoutRoute(req:Request){
 const correlation=requestCorrelation(req);
 if(req.method==='OPTIONS')return new Response(null,{headers:{...cors,[CORRELATION_ID_HEADER]:correlation}});
 if(req.method!=='POST')return jsonResponse({error:'method not allowed',code:'METHOD_NOT_ALLOWED'},405,cors,correlation);
 let body:any;try{body=await req.json();}catch{return jsonResponse({error:'Checkout session could not be created',code:'CHECKOUT_SESSION_FAILED'},500,cors,correlation);}
 const result=await createCheckout({storeId:String(body?.store_id??'').trim(),quantity:body?.quantity,customerEmail:body?.customer_email,successUrl:body?.success_url,cancelUrl:body?.cancel_url,sourcePreference:body?.source_preference,sourceId:body?.source_id,logisticsServiceName:body?.logistics_service_name,metadata:body?.metadata,idempotencyKey:req.headers.get('idempotency-key'),req,correlation});
 return jsonResponse(result.body,result.status,cors,correlation);
}
