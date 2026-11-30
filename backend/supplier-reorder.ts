import {baza} from './db';
import {logFlow} from './commerce-stripe';

// Ponowne zamówienie u dostawcy („Zamów ponownie”). Gdy agent płatności nie opłaci zamówienia w dobę, AliExpress zamyka je z powodem
// PAYMENT_TIMEOUT_BUYER („No payment made from the buyer”), a po 24 h system zwróciłby klientowi pieniądze jak za towar nie do
// zrealizowania. To nie wina dostawcy: towar jest, klient zapłacił. Takie zamówienie wraca do kolejki realizacji jako nowa runda (nowy externalOrderId i klucz idempotencji,
// commerce-fulfillment.ts), a agent płatności opłaca nowe zamówienie AliExpress. Zamknięcie z innego powodu (sprzedawca anulował,
// brak towaru) i wyczerpane rundy zostają przy dotychczasowej ścieżce: „Anulowane u dostawcy” i zwrot po UNFULFILLABLE_H.
export const MAX_SUPPLIER_ROUNDS=3;
// Okno jak w kolejce agenta płatności (commerce-supplier-pay.ts payQueue): starszego nieopłaconego zamówienia agent już nie płaci.
export const REORDER_WINDOW_DAYS=7;
const OUR_NONPAYMENT='PAYMENT_TIMEOUT_BUYER';

/** Czy AliExpress zamknął zamówienie, bo nie zapłaciliśmy: end_reason któregokolwiek zamówienia podrzędnego w zapisanym odczycie. */
export function closedForOurNonPayment(raw:unknown):boolean{
 const record=raw&&typeof raw==='object'?raw as Record<string,unknown>:null;
 let response:unknown=record?.rawResponse??null;
 if(typeof response==='string'){try{response=JSON.parse(response);}catch{return false;}}
 const result=response&&typeof response==='object'?((response as Record<string,unknown>).result??response) as Record<string,unknown>:null;
 const children=Array.isArray(result?.child_order_list)?result!.child_order_list as Record<string,unknown>[]:[];
 return children.length>0&&children.every(c=>String(c?.end_reason??'').toUpperCase()===OUR_NONPAYMENT);
}

/** Warunek SQL (alias o, j, s): zamówienie zamknięte z naszej winy, które system zamówi ponownie — zwrot „nie do zrealizowania” go pomija. */
export const reorderPendingSql=`(o.aliexpress_raw_status::text LIKE '%${OUR_NONPAYMENT}%' AND j.status='succeeded' AND coalesce(j.supplier_round,1)<${MAX_SUPPLIER_ROUNDS}
 AND s.fulfillment_mode='auto' AND o.paid_at>now()-interval '${REORDER_WINDOW_DAYS} days')`;

/** Krok workera sprzedaży: zamówienia zamknięte u dostawcy z naszej winy wracają do realizacji jako nowa runda. */
export async function supplierReorderTick(){
 const rows=(await baza().query(`SELECT o.id,o.aliexpress_order_id,o.aliexpress_raw_status FROM store_orders o
  JOIN stores s ON s.id=o.store_id AND s.payment_mode='live' JOIN store_fulfillment_jobs j ON j.store_order_id=o.id
  WHERE o.paid_at IS NOT NULL AND upper(trim(coalesce(o.aliexpress_status,''))) IN ('CLOSED','CANCELLED','CANCELED') AND nullif(trim(o.tracking_number),'') IS NULL
   AND o.status NOT IN ('refunded','partially_refunded','disputed','chargeback') AND NOT EXISTS(SELECT 1 FROM store_order_cancellations c WHERE c.order_id=o.id)
   AND ${reorderPendingSql}
  ORDER BY o.paid_at LIMIT 10`)).rows;
 let reordered=0;
 for(const r of rows){
  if(!closedForOurNonPayment(r.aliexpress_raw_status))continue;
  const round=(await baza().query('SELECT reorder_store_fulfillment_after_supplier_close($1,$2,$3,$4) AS round',
   [r.id,r.aliexpress_order_id,OUR_NONPAYMENT,MAX_SUPPLIER_ROUNDS])).rows[0]?.round;
  if(round==null)continue;
  reordered++;
  logFlow('info','fulfillment.reordered_after_supplier_close','supplier-reorder',{orderId:r.id,previousAliExpressOrderId:String(r.aliexpress_order_id).trim(),round,reason:OUR_NONPAYMENT});
 }
 return {candidates:rows.length,reordered};
}
