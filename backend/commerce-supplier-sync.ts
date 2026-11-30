import {baza} from './db';
import {UUID,json} from './commerce-stripe';
import {aliexpressBff} from './commerce-checkout';
import {recordSupplierEvents} from './parcel-tracking';
import {closedWithoutShipping,supplierBill} from '../shared/import-fees';
// Status i przesyłka zamówień u dostawcy (BFF AliExpress) → store_orders, historia statusów i trackingu jednym wywołaniem SQL.
const UNPAID_AT_SUPPLIER=['WAIT_BUYER_PAY'],GONE_AT_SUPPLIER=['CANCELLED','CANCELED','CLOSED','PLACE_ORDER_FAILED'];
export const cancelledAtSupplier=(status:string|null|undefined)=>GONE_AT_SUPPLIER.includes(String(status??'').trim().toUpperCase());
// Synchronizacja nie rusza naszego cyklu życia, poza zaległościami: dostawca czeka na zapłatę albo zamówienia u niego już nie ma.
export function lifecycleStatus(supplierStatus:string|null|undefined,current:string|null|undefined){
 const cur=current??undefined,normalized=String(supplierStatus??'').toUpperCase();
 if(!normalized)return cur;
 if(cur&&['refunded','partially_refunded','disputed','chargeback','payment_validation_failed'].includes(cur))return cur;
 if(UNPAID_AT_SUPPLIER.some(c=>normalized.includes(c)))return 'fulfillment_unpaid';
 if(GONE_AT_SUPPLIER.some(c=>normalized.includes(c)))return 'fulfillment_cancelled';
 return cur&&['fulfillment_unpaid','fulfillment_cancelled'].includes(cur)?'fulfilled':cur;
}
type StatusResponse={status?:string;statusUpdatedAt?:string;updatedAt?:string;[k:string]:unknown};
type TrackingResponse={trackingNumber?:string;statusDescription?:string;updatedAt?:string;[k:string]:unknown};
export function syncSnapshot(status:StatusResponse|null|undefined,tracking:TrackingResponse|null|undefined,nowIso=new Date().toISOString()){
 return {aliexpressStatus:typeof status?.status==='string'?status.status:undefined,
  aliexpressStatusUpdatedAt:typeof status?.statusUpdatedAt==='string'?status.statusUpdatedAt:typeof status?.updatedAt==='string'?status.updatedAt:status?.status?nowIso:undefined,
  trackingNumber:typeof tracking?.trackingNumber==='string'&&tracking.trackingNumber.trim()?tracking.trackingNumber.trim():undefined,
  trackingStatus:typeof tracking?.statusDescription==='string'&&tracking.statusDescription.trim()?tracking.statusDescription.trim():undefined,
  trackingUpdatedAt:typeof tracking?.updatedAt==='string'?tracking.updatedAt:tracking?.trackingNumber||tracking?.statusDescription?nowIso:undefined};
}
// Czekające na NASZĄ płatność odpytujemy co 3 min (ktoś właśnie płaci), końcowe raz na dobę, resztę co godzinę.
export function nextSyncAt(status:string|null|undefined,nowMs=Date.now()){
 const s=String(status??'').toUpperCase(),terminal=['FINISH','DELIVERED','CANCELLED','CANCELED','CLOSED','REFUND'].some(p=>s.includes(p));
 return new Date(nowMs+(s.includes('WAIT_BUYER_PAY')?3*60_000:terminal?86_400_000:3_600_000)).toISOString();
}
export type SupplierRead=<T>(path:string)=>Promise<T>;
export const bffGet:SupplierRead=async<T>(path:string)=>{const r=await aliexpressBff(path);if(!r.ok)throw Error(`BFF ${r.status}: ${r.text.slice(0,1000)}`);return r.data as T;};
export type OrderForSync={id:string;status?:string|null;aliexpress_order_id:string;aliexpress_status?:string|null};
export async function syncOneOrder(order:OrderForSync,nowIso:string,read:SupplierRead=bffGet){
 const id=encodeURIComponent(order.aliexpress_order_id);let status=await read<StatusResponse>(`/bff/aliexpress/orders/${id}/status`);
 if(!status?.status?.trim())throw Error('Dostawca nie zwrócił statusu zamówienia.');
 // FINISH bez wysyłki (end_reason PAYMENT_TIMEOUT_BUYER — nie zapłaciliśmy w 2 h) to zamknięte, nie dostarczone:
 // AliExpress podaje wtedy ten sam status co przy odebranej paczce, a panel zdejmował alert i pokazywał „Zakończone”.
 if(/FINISH/i.test(String(status.status))&&closedWithoutShipping(supplierBill(status))){const bill=supplierBill(status);status={...status,status:'CLOSED',closedReason:bill?.end_reason??bill?.logistics_status??'NO_SHIPMENT'};}
 const cancelled=cancelledAtSupplier(status.status),awaitingShipment=['WAIT_BUYER_PAY','WAIT_SELLER_SEND_GOODS'].includes(String(status.status??'').trim().toUpperCase());
 let tracking:TrackingResponse|null=null,trackingError:string|null=null;
 if(!cancelled&&!awaitingShipment)try{tracking=await read<TrackingResponse>(`/bff/aliexpress/orders/${id}/tracking`);}catch(e){trackingError=e instanceof Error?e.message:String(e);}
 const snapshot=syncSnapshot(status,tracking,nowIso),nextSync=cancelled?null:nextSyncAt(snapshot.aliexpressStatus,Date.parse(nowIso));
 const saved=(await baza().query('SELECT save_store_supplier_snapshot($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9) AS ok',[order.id,order.aliexpress_order_id,order.status??null,lifecycleStatus(snapshot.aliexpressStatus,order.status)??null,json(status),json(cancelled?null:tracking),nowIso,nextSync,trackingError])).rows[0]?.ok;
 if(saved!==true)throw Error('Zamówienie zmieniło się w trakcie synchronizacji. Ponów odczyt.');
 // Pełna historia przesyłki do nakładki paczki (parcel-tracking.ts): każdy wpis raz, etap z reguł albo z zapamiętanej klasyfikacji AI.
 // Błąd zapisu historii nie cofa zapisanego stanu — następna synchronizacja czyta całą historię jeszcze raz.
 let parcel:{added:number}|{error:string}|null=null;
 if(tracking&&!cancelled)parcel=await recordSupplierEvents(order.id,tracking).catch(e=>({error:e instanceof Error?e.message:String(e)}));
 return {snapshot,trackingError,nextSync,...(parcel?{parcel}:{})};
}
// Przebieg zapisujemy tylko, gdy coś odczytał (dawny cron dokładał pusty wiersz co minutę: 72 tys. wierszy, 682 z treścią).
export async function syncSupplierOrders({orderId,limit=25,force=false,source='manual',read=bffGet}:{orderId?:string;limit?:number;force?:boolean;source?:string;read?:SupplierRead}={}){
 const max=Number.isInteger(limit)?Math.min(Math.max(limit,1),100):25,nowIso=new Date().toISOString();
 const orders:OrderForSync[]=orderId||force
  ?(await baza().query('SELECT id,status,aliexpress_order_id,aliexpress_status,last_aliexpress_sync_at,next_aliexpress_sync_at FROM store_orders WHERE aliexpress_order_id IS NOT NULL AND ($1::uuid IS NULL OR id=$1) ORDER BY next_aliexpress_sync_at ASC NULLS LAST LIMIT $2',[orderId&&UUID.test(orderId)?orderId:orderId?'00000000-0000-0000-0000-000000000000':null,orderId?1:max])).rows
  :(await baza().query('SELECT * FROM store_orders_due_for_supplier_sync($1,$2)',[nowIso,max])).rows;
 if(!orders.length)return {runId:null,processed:0,successCount:0,failedCount:0,results:[]};
 const runId=(await baza().query('INSERT INTO store_order_sync_runs(source,requested_limit,payload) VALUES($1,$2,$3::jsonb) RETURNING id',[source,max,json({order_id:orderId,limit:max,force,source})])).rows[0].id;
 let successCount=0,failedCount=0;const results:Record<string,unknown>[]=[];
 try{
  for(const order of orders){
   try{const r=await syncOneOrder(order,nowIso,read);if(r.trackingError)failedCount++;else successCount++;results.push({orderId:order.id,ok:!r.trackingError,partial:Boolean(r.trackingError),...r});}
   catch(e){
    failedCount++;const message=e instanceof Error?e.message:String(e);
    try{await baza().query('SELECT fail_store_supplier_sync($1,$2,$3,$4,$5)',[order.id,order.aliexpress_order_id,order.status??null,nowIso,message]);}
    catch(saveError){throw Error(`Nie udało się zapisać błędu synchronizacji: ${saveError instanceof Error?saveError.message:String(saveError)}`);}
    results.push({orderId:order.id,ok:false,error:message});
   }
  }
  await baza().query('UPDATE store_order_sync_runs SET status=$2,completed_at=now(),processed_count=$3,success_count=$4,failed_count=$5,payload=$6::jsonb WHERE id=$1',[runId,failedCount?'completed_with_errors':'completed',orders.length,successCount,failedCount,json({request:{order_id:orderId,limit:max,force,source},results})]);
  return {runId,processed:orders.length,successCount,failedCount,results};
 }catch(e){
  const message=e instanceof Error?e.message:String(e);
  await baza().query("UPDATE store_order_sync_runs SET status='failed',completed_at=now(),error_message=$2 WHERE id=$1",[runId,message]);
  throw Object.assign(Error(message),{runId});
 }
}
