import {baza} from './db';
import {ali,aliShipping} from './research-tools';
import {deliveryDays,deliveryFlag,optionAcceptsDelivery,optionMeetsDeliveryRule,plnConverter,reasonableShipping} from './delivery-rule';
import {nbpRates} from './store-pricing';
import {deliveryBlock} from './store-delivery-confirmation';
import {checkOffer,offerRefreshRecord} from '../shared/offer-availability';

// Automatyczne odświeżanie wybranej oferty AliExpress: dane oferty sprzed tygodni (np. darmowa wysyłka 55–70 dni) blokowałyby sklep,
// choć dziś wysyłka jest tania i szybka. Odświeżamy WYŁĄCZNIE cenę wybranego SKU i opcje wysyłki do PL —
// bez agenta i bez kosztu modelu; produkt, SKU, opis i zdjęcia (odcisk źródła sklepu) zostają, więc sklep nie przebudowuje się.
export const REFRESH_AFTER_HOURS=24;
const usable=(options:any[])=>options.filter((v:any)=>v&&v.freightAmount!=null&&Number.isFinite(Number(v.freightAmount))&&Number(v.freightAmount)>=0&&v.freightCurrency&&(v.errorCode==null||String(v.errorCode)==='0'));
type ToPln=(value:unknown,currency:unknown)=>number|null;
/** Rozsądna usługa: koszt w złotych z dopłatą za termin ponad 14 dni, nie dłużej niż 30 dni (reasonableShipping:
 *  nie Premium za 58 USD tylko dlatego, że jako jedyna mieści się w 14 dniach). */
export function chooseShipping(options:any[],toPln:ToPln=plnConverter(null)){
 const ok=usable(options);
 const chosen=reasonableShipping<any>(ok,o=>toPln(o.freightAmount,o.freightCurrency));
 return {chosen,options:ok,meets_rule:!!chosen&&optionMeetsDeliveryRule(chosen)};
}
const DELIVERY_FLAG='Dostawa do Polski według AliExpress';
const maxDays=(o:any)=>deliveryDays(o?.estimatedDeliveryTime).max_days??Infinity;
/** Wybór wysyłki należy do operatorki: jest darmowa opcja i płatna szybsza od niej. */
export function shippingChoiceNeeded(options:any[]){
 const ok=usable(options),free=ok.filter((o:any)=>Number(o.freightAmount)===0);
 if(ok.length<2||!free.length)return false;
 const bestFree=Math.min(...free.map(maxDays));
 return ok.some((o:any)=>Number(o.freightAmount)>0&&maxDays(o)<bestFree);
}
/** Ustawia wysyłkę wybranego produktu: wybór operatorki (gdy usługa nadal jest w ofercie), inaczej rozsądna; znacznik, że wybór czeka. */
export function applyShippingChoice(sp:any,choice:any,toPln:ToPln=plnConverter(null)){
 const all=usable(sp?.shipping_all??sp?.shipping_options??[]);
 const picked=choice?.service?all.find((o:any)=>o.serviceName===choice.service)??null:null;
 const chosen=picked??chooseShipping(all,toPln).chosen;
 if(!chosen)return {...sp,shipping_choice:null,shipping_choice_needed:false};
 const cur=String(chosen.freightCurrency).toUpperCase(),cost=Number(chosen.freightAmount);
 const flags=(Array.isArray(sp.red_flags)?sp.red_flags:[]).filter((f:string)=>!String(f).startsWith(DELIVERY_FLAG));
 // Zastrzeżeniem zostaje tylko brak terminu w dniach i termin ponad 90 dni; znany termin ponad 14 dni do 90 sklep przyjmuje sam, a panel
 // oznacza go przy opcjach dostawy. Dawne flagi terminu znikają przy odświeżeniu.
 if(!optionAcceptsDelivery(chosen)&&(Array.isArray(sp.red_flags)||sp.operator_confirmed||sp.mode==='exact'))flags.push(deliveryFlag([chosen]));
 return {...sp,shipping_all:all,shipping_cost:cost,shipping_currency:cur,shipping_service:String(chosen.serviceName),
  total_unknown:cost!==0&&cur!==String(sp.currency??'').toUpperCase(),red_flags:flags,
  shipping_choice:picked?choice:null,shipping_choice_needed:!picked&&shippingChoiceNeeded(all)};
}
const message=(error:unknown)=>error instanceof Error?error.message:String(error);
/** Odświeża ostatni gotowy wybór dostawcy produktu. Zwraca null, gdy nie ma czego odświeżać. Błąd AliExpress nie przerywa: wynik
 *  (dostępna, niedostępna z powodem albo „nie potwierdzono”) trafia do offer_refresh, a cena, zdjęcia i historia oferty zostają. */
export async function refreshSupplierOffer(productId:string){
 const session=(await baza().query("SELECT id,result FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
 const sp=session?.result?.selected_product;if(!sp?.product_id||!sp?.sku_id)return null;
 const id=String(sp.product_id),sku=String(sp.sku_id);
 if(!/^\d{1,30}$/.test(id)||!/^\d{1,30}$/.test(sku))return null;
 // Magazyn nadania jak przy wyborze dostawcy (argument narzędzia aliexpress_shipping); domyślnie CN.
 const origin=String((await baza().query("SELECT arguments->>'ship_from_country' AS c FROM app_calls WHERE session_id=$1 AND tool='aliexpress_shipping' AND arguments->>'product_id'=$2 AND arguments->>'sku_id'=$3 ORDER BY created_at DESC LIMIT 1",[session.id,id,sku])).rows[0]?.c??'CN');
 // Terminy w dniach z aliexpress.ds.freight.query (Choice zamiast „90”) i kurs NBP do porównania kosztu wysyłek.
 const [ship,variants,fx]=await Promise.all([
  aliShipping(id,sku,/^[A-Z]{2}$/.test(origin)?origin:'CN').then(r=>({ok:true as const,r}),(e:unknown)=>({ok:false as const,error:message(e),delivery_error:(e as any)?.delivery_error??null})),
  ali(`/products/${id}/variants`).then(r=>({ok:true as const,data:r.data}),(e:unknown)=>({ok:false as const,error:message(e)})),
  nbpRates().catch(()=>null)]);
 // Pusta lista wariantów: dane oferty rozstrzygają, czy aukcja zniknęła z AliExpress (offer_gone), czy odpowiedź była niepełna.
 const emptyList=variants.ok&&Array.isArray(variants.data?.variants)&&!variants.data.variants.length;
 const details=emptyList?await ali(`/products/${id}/details`).then(r=>({ok:true as const,data:r.data}),(e:unknown)=>({ok:false as const,error:message(e)})):undefined;
 const toPln=plnConverter(fx);
 const raw=ship.ok?(Array.isArray(ship.r.data)?ship.r.data:ship.r.data?.options??ship.r.data?.shippingOptions??[]):[];
 const {chosen,options}=chooseShipping(raw,toPln);
 const check=checkOffer({product_id:id,sku_id:sku,variants,details,shipping:ship.ok?{ok:true,usable:options.length}:ship});
 const refreshed_at=new Date().toISOString();
 // Ten sam produkt i SKU co przy odczycie: równoległa zmiana dostawcy wygrywa.
 const same="AND result->'selected_product'->>'product_id'=$3 AND result->'selected_product'->>'sku_id'=$4";
 if(check.status!=='available'||!chosen){
  // Niedostępna albo nie potwierdzono: zapisujemy tylko wynik sprawdzenia, bez dotykania ceny, wysyłki i sklepu.
  const record=offerRefreshRecord(check,refreshed_at,sp.offer_refresh);
  await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,offer_refresh}',$2::jsonb) WHERE id=$1 ${same}`,[session.id,JSON.stringify(record),id,sku]);
  return {product_id:productId,refreshed:false,status:check.status,reason:check.reason,problem:check.problem,meets_rule:false};
 }
 const variant=variants.ok?(Array.isArray(variants.data?.variants)?variants.data.variants:[]).find((v:any)=>String(v.skuId)===sku):null;
 const price=Number(variant?.offerSalePrice),currency=String(variant?.currency??sp.currency??'');
 // Wybór wysyłki: zatwierdzona przez operatorkę usługa zostaje, o ile nadal jest w ofercie; inaczej rozsądna i ewentualnie prośba o wybór.
 const base=applyShippingChoice({...sp,...(Number.isFinite(price)&&price>0&&currency?{price,currency}:{}),shipping_all:options,shipping_options:options,red_flags:Array.isArray(sp.red_flags)?sp.red_flags:[]},sp.shipping_choice,toPln);
 const used=options.find((o:any)=>o.serviceName===base.shipping_service)??chosen;
 const meets=optionMeetsDeliveryRule(used);
 const offer_refresh=offerRefreshRecord(check,refreshed_at,sp.offer_refresh,'PL',{service:String(used.serviceName),delivery:used.estimatedDeliveryTime??null,delivery_days:deliveryDays(used.estimatedDeliveryTime),meets_rule:meets});
 const next={...base,costs_pln:null,offer_refresh};
 const r=await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{selected_product}',$2::jsonb),updated_at=now() WHERE id=$1 ${same}`,[session.id,JSON.stringify(next),id,sku]);
 // Sklep zatrzymany tylko na terminie dostawy rusza dalej (wygląd i domena zostają): termin wybranej oferty sklep przyjmuje sam
 //, więc wystarczy aktualna oferta z wysyłką do PL.
 let resumed=0;
 if(r.rowCount&&!next.shipping_choice_needed){
  const {rows}=await baza().query("SELECT r.id,r.error FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE d.product_id=$1 AND r.status='blocked' AND r.deleted_at IS NULL",[productId]);
  for(const b of rows.filter((b:any)=>deliveryBlock(b.error)))resumed+=(await baza().query("UPDATE store_build_runs SET status='queued',error=NULL,updated_at=now() WHERE id=$1 AND status='blocked'",[b.id])).rowCount??0;
 }
 return {product_id:productId,refreshed:!!r.rowCount,status:check.status,reason:null,problem:null,meets_rule:meets,service:String(used.serviceName),delivery:used.estimatedDeliveryTime??null,shipping_choice_needed:next.shipping_choice_needed,resumed};
}
/** Ponowienie po nierozstrzygniętym sprawdzeniu (awaria AliExpress albo BFF): po kilku godzinach, nie co minutę i nie w pętli. */
export const RETRY_UNCONFIRMED_HOURS=3;
/** Worker: raz na dobę każdy produkt (najpierw zatrzymane sklepy), po nierozstrzygniętym sprawdzeniu po RETRY_UNCONFIRMED_HOURS;
 *  kilka na takt — zapytania AliExpress są bez kosztu modelu. Oferta niedostępna jest sprawdzana dalej raz na dobę (stan może wrócić). */
export async function supplierRefreshTick(limit=5){
 const {rows}=await baza().query(`SELECT s.product_id,bool_or(r.status='blocked') AS blocked FROM app_sessions s
  JOIN ai_product_search_results p ON p.id=s.product_id AND p.deleted_at IS NULL
  LEFT JOIN store_build_drafts d ON d.product_id=s.product_id LEFT JOIN store_build_runs r ON r.draft_id=d.id AND r.deleted_at IS NULL
  WHERE s.stage='supplier' AND s.status='completed' AND s.result->'selected_product'->>'ready'='true'
   AND s.id=(SELECT id FROM app_sessions x WHERE x.product_id=s.product_id AND x.stage='supplier' AND x.status='completed' ORDER BY created_at DESC LIMIT 1)
   AND COALESCE((s.result->'selected_product'->'offer_refresh'->>'at')::timestamptz,s.updated_at)<now()-make_interval(hours=>
    CASE WHEN COALESCE(s.result->'selected_product'->'offer_refresh'->>'status',CASE WHEN s.result->'selected_product'->'offer_refresh' ? 'error' THEN 'unconfirmed' END)='unconfirmed' THEN $3::int ELSE $1::int END)
  GROUP BY s.product_id ORDER BY bool_or(r.status='blocked') DESC NULLS LAST LIMIT $2`,[REFRESH_AFTER_HOURS,limit,RETRY_UNCONFIRMED_HOURS]);
 const out:any[]=[];
 for(const {product_id} of rows){try{out.push(await refreshSupplierOffer(product_id));}catch(e){
  const error=message(e);out.push({product_id,error});
  // Nieoczekiwany błąd (np. bazy) też liczy się jako próba — „nie potwierdzono” z poprzednim rozstrzygającym wynikiem, bez pętli.
  await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,offer_refresh}',jsonb_build_object('at',now(),'status','unconfirmed','reason','request_failed','country','PL',
    'problem','Nie udało się sprawdzić oferty na AliExpress.','detail',$2::text)||CASE WHEN result->'selected_product'->'offer_refresh' ? 'confirmed' THEN jsonb_build_object('confirmed',result->'selected_product'->'offer_refresh'->'confirmed') ELSE '{}'::jsonb END)
   WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true'`,[product_id,error.slice(0,300)]).catch(()=>{});
 }}
 return out;
}
