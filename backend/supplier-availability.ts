import {baza} from './db';
import {offerBlock,otherVariantsInStock,skuBlock} from '../shared/offer-availability';
import {marketProfile} from '../shared/markets';
import {mismatchText} from './store-drift';

// Granice sprzedaży przy niedostępnej ofercie AliExpress. Czytamy
// wyłącznie zapisany wynik odświeżania (supplier-refresh: raz na dobę, po nieudanej próbie po 3 h, „Odśwież” w panelu) — bez
// wywołań AliExpress przy kliknięciu. Blokuje tylko potwierdzona niedostępność; chwilowy brak odczytu nie zatrzymuje sprzedaży.
// Nic nie jest usuwane ani przestawiane: sklep, materiały, research i marka zostają.

/** Ostatnia gotowa oferta dostawcy produktu — ta sama, którą odświeża supplier-refresh. */
export async function selectedOffer(productId:string,db:{query:(sql:string,args?:any[])=>Promise<any>}=baza()){
 return (await db.query("SELECT result->'selected_product' AS sp FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.sp??null;
}
/** Odmowa z powodem do pokazania operatorce (409), nie awaria. */
export class OfferUnavailable extends Error{}
const advice=(problem:string)=>`${problem} W zakładce AliExpress kliknij „Szukaj innej oferty” albo wybierz inną ofertę; „Sprawdź ponownie”, gdy AliExpress uzupełni stan.`;
/** Kraj sprzedaży rynku (pl-PL → PL); nieznany rynek = PL jak sklep główny. */
export const marketCountry=(marketId:string|null|undefined)=>marketProfile(marketId??'pl-PL')?.country??'PL';
/** Kraj sklepu budowy (wersja językowa ma swój rynek). */
export async function buildCountry(buildId:string){
 return marketCountry((await baza().query("SELECT COALESCE(r.market_id,d.market_id,'pl-PL') AS market_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1",[buildId])).rows[0]?.market_id);
}
/** „Zbuduj sklep”, „do sprzedaży”, „Opublikuj” i start kampanii w kraju country (null = wiele krajów naraz, tylko stan SKU):
 *  powód odmowy albo null. */
export async function offerUnavailable(productId:string,country:string|null='PL'){
 const sp=await selectedOffer(productId),problem=offerBlock(sp,country);
 if(!problem)return null;
 const others=otherVariantsInStock(sp);
 return others?`Główny wariant AliExpress niedostępny: ${problem} Inne warianty tej oferty mają towar (${others}) — wybierz inny główny wariant w zakładce AliExpress.`:`Oferta AliExpress niedostępna: ${advice(problem)}`;
}
/** Kasa i realizacja sklepu z kreatora: SKU, który ten sklep sprzedaje (kolor albo SKU z wyceny sklepu), w kraju sklepu. Sklep
 *  sprzedający inną ofertę niż obecnie wybrana: kasa (checkout=true) czeka na „Dostosuj sklep” (kasa
 *  kupowałaby u starej, zniknętej aukcji); opłacone już zamówienie (checkout=false) idzie do aukcji, którą klient widział. */
export async function storeOfferUnavailable(storeId:string,skuId?:string|null,checkout=true){
 const row=(await baza().query(`SELECT s.market->>'country' AS country,r.offer->'pricing'->'source' AS source,d.product_id
  FROM stores s JOIN store_build_runs r ON r.id=s.autonomous_build_id JOIN store_build_drafts d ON d.id=r.draft_id AND d.source='ai' WHERE s.id=$1`,[storeId])).rows[0];
 if(!row)return null;
 const sp=await selectedOffer(row.product_id);if(!sp)return null;
 if(row.source?.product_id&&String(row.source.product_id)!==String(sp.product_id))return checkout?mismatchText(row.source,sp):null;
 return skuBlock(sp,skuId??row.source?.sku_id??sp.sku_id,row.country??'PL');
}
/** Koszyk sklepu: powód niedostępności każdego koloru jednym odczytem oferty (null = dostępny albo brak danych). */
export async function storeOfferUnavailableSkus(storeId:string,skus:string[]):Promise<Map<string,string|null>>{
 const out=new Map<string,string|null>(skus.map(s=>[s,null]));
 const row=(await baza().query(`SELECT s.market->>'country' AS country,r.offer->'pricing'->'source' AS source,d.product_id
  FROM stores s JOIN store_build_runs r ON r.id=s.autonomous_build_id JOIN store_build_drafts d ON d.id=r.draft_id AND d.source='ai' WHERE s.id=$1`,[storeId])).rows[0];
 if(!row)return out;
 const sp=await selectedOffer(row.product_id);if(!sp)return out;
 if(row.source?.product_id&&String(row.source.product_id)!==String(sp.product_id)){const why=mismatchText(row.source,sp);for(const sku of skus)out.set(sku,why);return out;}
 for(const sku of skus)out.set(sku,skuBlock(sp,sku,row.country??'PL'));
 return out;
}
/** Zamówienie sklepu przed zakupem u dostawcy: SKU koloru (źródło BFF zamówienia) albo SKU sklepu. */
export async function orderOfferUnavailable(orderId:string,sourceId?:string|number|null){
 const row=(await baza().query(`SELECT o.store_id,(SELECT v.sku_id FROM store_variant_sources v WHERE v.product_id=o.product_id AND v.source_id::text=$2 LIMIT 1) AS sku_id
  FROM store_orders o WHERE o.id=$1`,[orderId,sourceId==null?null:String(sourceId)])).rows[0];
 return row?.store_id?storeOfferUnavailable(row.store_id,row.sku_id,false):null;
}
