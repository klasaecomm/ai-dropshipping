/**
 * Sklep a obecna oferta AliExpress: gdy dostawca zmieni się po publikacji (np. aukcja zniknęła), sklep nie może dalej sprzedawać
 * i zamawiać starej aukcji — wystarczy dostosować sklep do obecnej oferty, bez budowy od nowa. Sklep zapisuje ofertę, z której powstał (store_build_runs.offer.pricing.source, offer.delivery_promise) i SKU, z których
 * kasa zamawia (store_variant_sources). Porównanie z obecnym wyborem dostawcy daje listę rozjazdów: inna aukcja albo główny wariant
 * (krytyczne — kasa i start kampanii stoją), kolory bez odpowiednika, koszt i termin dostawy (uwaga). Worker automatycznie
 * zleca poprawkę sklepu (kind supplier_edit): agent przepina stronę na aktualny catalog_product, a odbiór i publikacja idą jak zwykle.
 */
import {createHash} from 'node:crypto';
import {baza} from './db';
import {offerFlags} from '../shared/offer-flags';
import {offerBlock,VARIANT_CAP} from '../shared/offer-availability';
import {marketProfile} from '../shared/markets';
import {deliveryDays} from '../shared/delivery-days';
import {nbpRates} from './store-pricing';
import {plnConverter,deliveryPromise} from './delivery-rule';

export type DriftKind='offer'|'sku'|'colors'|'cost'|'delivery';
export type DriftItem={kind:DriftKind;severity:'critical'|'warning';text:string};
/** Oferta, na której stoi wersja sklepu (zapis budowy) i SKU przypięte do zakupu (wspólne dla wersji krajów produktu). */
export type StoreBasis={product_id:string;sku_id:string;price:number|null;currency:string|null;shipping:number|null;shipping_currency:string|null;
  delivery_max_days:number|null;pins:string[]};
type ToPln=(value:unknown,currency:unknown)=>number|null;

/** Ile musi się zmienić koszt produktu z dostawą, żeby sklep (cena, marża) wymagał uwagi: 10 zł i 10%. */
export const COST_DRIFT={pln:10,share:0.1} as const;
/** O ile dni krótszy termin z oferty może być od obietnicy na stronie bez uwagi (dłuższy — zawsze uwaga). */
export const DELIVERY_DRIFT_DAYS=2;

const num=(v:unknown)=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const zl=(n:number)=>`${n.toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})} zł`;
/** Termin wybranej wysyłki obecnej oferty (dni) — ostatni odczyt dostępności albo opcja z wyboru dostawcy. */
export function offerDeliveryDays(sp:any):{min_days:number|null;max_days:number|null}|null{
  const refreshed=sp?.offer_refresh?.status==='available'?sp.offer_refresh.delivery_days:null;
  if(refreshed?.max_days!=null)return {min_days:num(refreshed.min_days),max_days:num(refreshed.max_days)};
  const option=[...(Array.isArray(sp?.shipping_all)?sp.shipping_all:[]),...(Array.isArray(sp?.shipping_options)?sp.shipping_options:[])].find((o:any)=>o?.serviceName===sp?.shipping_service);
  const d=option?deliveryDays(option.estimatedDeliveryTime):null;
  return d?.max_days!=null?d:null;
}
/** SKU obecnej oferty według ostatniego odczytu (null = lista nieznana albo za długa, żeby brak na niej coś znaczył). */
function offerSkus(sp:any):Set<string>|null{
  const list=Array.isArray(sp?.offer_refresh?.variants)&&sp.offer_refresh.variants.length?sp.offer_refresh.variants.map((v:any)=>String(v.sku_id))
    :Array.isArray(sp?.variants)&&sp.variants.length?sp.variants.map((v:any)=>String(v.skuId??v.sku_id)):null;
  return list&&list.length<VARIANT_CAP?new Set(list):null;
}
const cost=(price:unknown,currency:unknown,shipping:unknown,shippingCurrency:unknown,toPln:ToPln)=>{
  const a=toPln(price,currency),b=num(shipping)===0?0:toPln(shipping,shippingCurrency);
  return a!=null&&b!=null?Math.round((a+b)*100)/100:null;
};

/** Rozjazdy sklepu z obecną ofertą. Pusta lista — sklep sprzedaje to, co jest wybrane w zakładce AliExpress. */
export function compareStoreToOffer(basis:StoreBasis,sp:any,toPln:ToPln=()=>null):DriftItem[]{
  if(!sp?.product_id||!basis.product_id)return [];
  const items:DriftItem[]=[];
  const label=sp.variant?.label?` „${String(sp.variant.label).slice(0,80)}”`:'';
  const before=cost(basis.price,basis.currency,basis.shipping,basis.shipping_currency,toPln);
  const now=cost(sp.price,sp.currency,sp.shipping_cost,sp.shipping_currency,toPln);
  const costText=before!=null&&now!=null?` Koszt produktu z dostawą: było ${zl(before)}, teraz ${zl(now)}.`:'';
  if(String(basis.product_id)!==String(sp.product_id))
    items.push({kind:'offer',severity:'critical',text:`Sklep sprzedaje i zamawia aukcję ${basis.product_id}, a dostawcą jest teraz aukcja ${sp.product_id}${label}. Zamówienia ze sklepu poszłyby do starej aukcji.${costText}`});
  else{
    // Inny główny wariant tej samej aukcji: kolory sklepu dalej da się kupić (ich stan pilnuje skuBlock), więc to uwaga, nie blokada.
    if(String(basis.sku_id)!==String(sp.sku_id))items.push({kind:'sku',severity:'warning',text:`Sklep sprzedaje jako główny wariant ${basis.sku_id}, a w zakładce AliExpress głównym wariantem jest teraz ${sp.sku_id}${label}.`});
    const skus=offerSkus(sp),gone=skus?basis.pins.filter(s=>!skus.has(String(s))):[];
    if(gone.length)items.push({kind:'colors',severity:gone.includes(String(basis.sku_id))?'critical':'warning',
      text:`${gone.length===basis.pins.length?'Żadnego':`${gone.length} z ${basis.pins.length}`} wariantów sklepu nie ma już w ofercie AliExpress — klient nie kupi ${gone.length===1?'tego koloru':'tych kolorów'}.`});
    if(before!=null&&now!=null&&Math.abs(now-before)>=Math.max(COST_DRIFT.pln,COST_DRIFT.share*before))
      items.push({kind:'cost',severity:'warning',text:`Koszt produktu z dostawą zmienił się z ${zl(before)} na ${zl(now)} — sprawdź cenę sklepu.`});
  }
  const days=offerDeliveryDays(sp),promise=deliveryPromise(days,null);
  // Dłuższa dostawa niż obietnica na stronie łamie ją już o jeden dzień; krótsza — warto poprawić, gdy różnica jest wyraźna.
  if(basis.delivery_max_days!=null&&days?.max_days!=null&&promise&&(promise.max_days>basis.delivery_max_days||basis.delivery_max_days-promise.max_days>=DELIVERY_DRIFT_DAYS))
    items.push({kind:'delivery',severity:'warning',text:`Strona obiecuje dostawę do ${basis.delivery_max_days} dni, a obecna oferta dowozi w ${days.min_days!=null&&days.min_days!==days.max_days?`${days.min_days}–`:''}${days.max_days} dni.`});
  return items;
}

export type StoreDrift={build_id:string;market_id:string|null;status:string;items:DriftItem[];critical:boolean;
  /** Poprawka „Dostosuj sklep” w toku (supplier_edit). */ adapting:boolean;
  /** Można zlecić dostosowanie teraz (gotowy sklep, bez trwającej budowy). */ can_adapt:boolean;sync_problem:string|null;sync_key:string};

/** Oferta, na której stoi budowa: zapis wyceny (pricing.source) i obietnica dostawy; SKU zakupu produktu commerce. */
export function basisOf(row:any,pins:string[]):StoreBasis|null{
  const s=row?.offer?.pricing?.source;if(!s?.product_id||!s?.sku_id)return null;
  return {product_id:String(s.product_id),sku_id:String(s.sku_id),price:num(s.price),currency:s.currency??null,shipping:num(s.shipping),shipping_currency:s.shipping_currency??null,
    delivery_max_days:num(row?.offer?.delivery_promise?.max_days),pins};
}
const RUNS=`SELECT r.id,r.status,COALESCE(r.market_id,d.market_id,'pl-PL') AS market_id,r.offer,r.edit_mode,r.candidate_hash,r.published_hash,r.lease_until,r.build_mode,r.sale_stage,r.design_completed_at,r.error,
  (SELECT e.supplier_sync_key FROM store_build_edits e WHERE e.build_id=r.id AND e.kind='supplier_edit' ORDER BY e.created_at DESC LIMIT 1) AS last_supplier_key,
  (SELECT e.kind FROM store_build_edits e WHERE e.id=r.edit_id) AS edit_kind,
  EXISTS(SELECT 1 FROM store_build_operations op WHERE op.build_id=r.id AND op.status IN ('reserved','pending','uncertain')) AS pending_operations,
  COALESCE(a.product_id,(SELECT s.product_id FROM stores s WHERE s.autonomous_build_id=r.id ORDER BY (s.payment_mode='live') DESC LIMIT 1)) AS commerce_product_id
 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id AND d.source='ai' LEFT JOIN autonomous_store_builds a ON a.build_id=r.id
 WHERE d.product_id=$1 AND r.deleted_at IS NULL AND r.build_mode='full' AND (r.published_hash IS NOT NULL OR r.status IN ('ready','awaiting_publish') OR (r.status='blocked' AND r.error LIKE 'Realizacja zamówień zablokowana: produkt źródłowy AliExpress zniknął%')) AND r.offer->'pricing'->'source' IS NOT NULL`;
/** Rozjazdy opublikowanych sklepów produktu (sklep główny i wersje krajów). sp i kurs można podać z zewnątrz (testy, jeden odczyt). */
export async function storeDrift(productId:string,o:{sp?:any;toPln?:ToPln;db?:{query:(sql:string,args?:any[])=>Promise<any>}}={}):Promise<StoreDrift[]>{
  const db=o.db??baza();
  const runs=(await db.query(RUNS,[productId])).rows;if(!runs.length)return [];
  const sp=o.sp!==undefined?o.sp:(await db.query("SELECT result->'selected_product' AS sp FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.sp??null;
  if(!sp)return [];
  const toPln=o.toPln??await defaultToPln();
  const pins=new Map<string,string[]>();
  for(const id of new Set<string>(runs.map((r:any)=>r.commerce_product_id).filter(Boolean).map(String)))
    pins.set(id,(await db.query('SELECT sku_id FROM store_variant_sources WHERE product_id=$1 ORDER BY main DESC,sku_id',[id])).rows.map((x:any)=>String(x.sku_id)));
  // Wersje krajów porównują koszt i termin z wyceną ich trasy, nigdy z frachtem do Polski.
  const quotes=new Map<string,any>();
  if(runs.some((r:any)=>r.market_id!=='pl-PL')){
    const origin=sp.ship_from_country??(sp.source_evidence?.shipping_call_id?(await db.query("SELECT arguments->>'ship_from_country' AS origin FROM app_calls WHERE id=$1",[sp.source_evidence.shipping_call_id])).rows[0]?.origin:null)??'CN';
    const rows=(await db.query("SELECT DISTINCT ON (country) country,result FROM market_shipping_quotes WHERE product_id=$1 AND aliexpress_product_id=$2 AND sku_id=$3 AND ship_from=$4 AND quantity=1 AND status='ok' AND checked_at>now()-interval '24 hours' ORDER BY country,checked_at DESC",[productId,String(sp.product_id),String(sp.sku_id),origin])).rows;
    for(const q of rows)quotes.set(q.country,q.result);
  }
  return runs.flatMap((r:any)=>{
    const basis=basisOf(r,pins.get(String(r.commerce_product_id))??[]);if(!basis)return [];
    const foreign=r.market_id!=='pl-PL',quote=quotes.get(marketProfile(r.market_id)?.country??'PL');
    const effective=foreign&&quote?{...sp,price:quote.sku.price,currency:quote.sku.currency,shipping_cost:quote.shipping.amount,shipping_currency:quote.shipping.currency,shipping_service:quote.shipping.service,country:quote.country,ship_from_country:quote.ship_from,offer_refresh:{...sp.offer_refresh,status:'available',delivery_days:{min_days:quote.shipping.min_days,max_days:quote.shipping.max_days}}}:sp;
    const syncKey=supplierSyncKey(effective);
    const items=compareStoreToOffer(basis,effective,toPln).filter(i=>!foreign||quote||!['cost','delivery'].includes(i.kind));if(!items.length)return [];
    const adapting=!!r.edit_mode&&r.edit_kind==='supplier_edit'&&!['blocked','failed'].includes(r.status);
    return [{build_id:String(r.id),market_id:r.market_id??null,status:String(r.status),items,critical:items.some(i=>i.severity==='critical'),adapting,
      can_adapt:!adapting&&!r.edit_mode&&['ready','awaiting_publish'].includes(r.status)&&!!r.candidate_hash,
      sync_key:syncKey,sync_problem:supplierSyncProblem(sp,marketProfile(r.market_id)?.country??'PL')??(!adapting&&r.pending_operations?'Czekam na rozliczenie poprzedniej operacji sklepu.':null)??(r.edit_kind==='supplier_edit'&&['blocked','failed'].includes(r.status)?String(r.error||'Aktualizacja nie przeszła odbioru.'):null)??(r.last_supplier_key===syncKey&&!adapting?'Poprzednia aktualizacja tej oferty nie usunęła rozbieżności. Sprawdź szczegóły budowy.':null)}];
  });
}
/** Krytyczny rozjazd sklepu (inna aukcja niż wybrana): powód odmowy kasy i startu kampanii albo null.
 *  Sam SQL, bez kursu — kasa pyta przy każdym zamówieniu. */
export async function storeOfferMismatch(storeId:string):Promise<string|null>{
  const row=(await baza().query(`SELECT r.offer->'pricing'->'source' AS source,d.product_id FROM stores s JOIN store_build_runs r ON r.id=s.autonomous_build_id
   JOIN store_build_drafts d ON d.id=r.draft_id AND d.source='ai' WHERE s.id=$1`,[storeId])).rows[0];
  if(!row?.source?.product_id)return null;
  const sp=(await baza().query("SELECT result->'selected_product' AS sp FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1",[row.product_id])).rows[0]?.sp;
  return mismatchText(row.source,sp);
}
export function mismatchText(source:any,sp:any):string|null{
  if(!source?.product_id||!sp?.product_id)return null;
  if(String(source.product_id)!==String(sp.product_id))return `Sklep czeka na dostosowanie do nowej oferty AliExpress (sprzedaje aukcję ${source.product_id}, a dostawcą jest ${sp.product_id}). System dostosuje sklep automatycznie po zatwierdzeniu i sprawdzeniu aktualnej oferty.`;
  return null;
}
/** Kurs NBP do porównania kosztu; bez kursu porównanie kosztu pomijamy (pozostałe rozjazdy działają). */
async function defaultToPln():Promise<ToPln>{
  try{return plnConverter(await nbpRates());}catch{return ()=>null;}
}

/** Notatka dla agenta sklepu: co się zmieniło i że zmiana SKU jest świadoma (STORE_EDIT_INSTRUCTION każe zachować SKU). */
export function supplierEditNotes(items:DriftItem[],sp:any){
  return `DOSTOSUJ SKLEP DO OBECNEJ OFERTY ALIEXPRESS (automatyczna synchronizacja z zatwierdzonym dostawcą): dostawca produktu zmienił się po publikacji tej wersji. Zmiany:\n${items.map((i,n)=>`${n+1}. ${i.text}`).join('\n')}\n`
   +`To świadoma zmiana produktu u dostawcy — wyjątek od zasady „zachowaj SKU”: sklep ma sprzedawać aktualny catalog_product (product_id ${sp?.product_id??'?'}, sku_id ${sp?.sku_id??'?'}). `
   +'Nie buduj sklepu od nowa. Zachowaj układ, markę, teksty sprzedażowe i sekcje. Zmień tylko to, co różni się od catalog_product: zdjęcia i filmy produktu oraz wariantów (z catalog_product), listę i nazwy kolorów (product-variants.json = catalog_product.color_options), cechy i parametry w opisie, które się różnią, oraz termin dostawy (context.offer.delivery_promise) wszędzie, gdzie strona go podaje. '
   +'Zapisz aktualny product-source.json i wywołaj configure_fulfillment dla tej oferty. Sprawdź telefon i koszyk z każdym kolorem.';
}

/** Stały cel poprawki: bez dat odświeżania, liczby sztuk i kursów, które nie zmieniają produktu. */
export function supplierSyncKey(sp:any):string{
 const skus=offerSkus(sp);
 return createHash('sha256').update(JSON.stringify({product:String(sp?.product_id??''),sku:String(sp?.sku_id??''),
  country:sp?.country,ship_from:sp?.ship_from_country,price:sp?.price,currency:sp?.currency,shipping:sp?.shipping_cost,shipping_currency:sp?.shipping_currency,service:sp?.shipping_service,
  days:deliveryPromise(offerDeliveryDays(sp),null)?.max_days??null,skus:skus?[...skus].sort():null})).digest('hex');
}
/** Wybrana oferta, nigdy propozycja do oceny. Akceptacja dostawcy nie jest akceptacją zmiany ceny sklepu. */
export function supplierSyncProblem(sp:any,country:string|null='PL'):string|null{
 if(!sp?.ready||!sp.product_id||!sp.sku_id)return 'Czekam na gotową ofertę dostawcy.';
 const flags=offerFlags(sp);if(flags.flags.length&&!flags.accepted)return 'Najpierw zaakceptuj ofertę w zakładce AliExpress.';
 const unavailable=offerBlock(sp,country);if(unavailable)return unavailable;
 if(sp.shipping_choice_needed)return 'Czekam na wybór wysyłki w zakładce AliExpress.';
 if(sp.offer_refresh?.status==='unconfirmed')return 'Czekam na potwierdzenie dostępności oferty AliExpress.';
 return null;
}
/** Wznawiamy tylko znaną blokadę starego, usuniętego źródła, nigdy ręczne zatrzymanie ani błędy odbioru. */
export const supplierSourceGone=(row:any)=>row.status==='blocked'&&/^Realizacja zamówień zablokowana: produkt źródłowy AliExpress zniknął/.test(String(row.error??''));
