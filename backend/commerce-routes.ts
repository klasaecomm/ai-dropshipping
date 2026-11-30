import {baza,bladBazy} from './db';
import {CommerceError,UUID,correlationId,env} from './commerce-stripe';
import {supplierPayStatus} from './commerce-supplier-pay';
import {checkoutRoute,offerView} from './commerce-checkout';
import {webhookRoute} from './commerce-webhook';
import {clientEventsRoute} from './commerce-client-events';
import {correctFulfillmentAddress,listFulfillmentJobs,reconcileFulfillmentJob} from './commerce-fulfillment';
import {EMAIL_KINDS,EmailOperationError,confirmNotSent,emailStatus,receiptKey,resendReceiptReader,verifyReceipt,type EmailKind} from './commerce-emails';
import {PERIODS,campaignReport,financeReport,paymentMode,reconcilePayment,reportDate,type Period} from './commerce-finance';
import {stripeReader} from './commerce-stripe';
import {attentionView,dismissAttention,sendTestAlert} from './operator-attention';
// Trasy sprzedaży. Publiczne (dawne ścieżki /functions/v1/*) obsługuje server.ts przed sprawdzeniem źródła i logowaniem,
// na każdym hoście; operatorskie /api/commerce/* są za logowaniem panelu.
const offerCors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'content-type','cache-control':'no-store'};
// Widok oferty dla witryn: cena, przekreślenie i najniższa cena z 30 dni wyłącznie z historii cen.
async function offerRoute(req:Request){
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:offerCors});
 if(req.method!=='GET')return new Response(null,{status:405,headers:offerCors});
 const id=new URL(req.url).searchParams.get('store_id')??'';
 if(!UUID.test(id))return Response.json({error:'store_id required'},{status:400,headers:offerCors});
 try{return Response.json(await offerView(id),{headers:offerCors});}
 catch(e){
  // Klient dostaje ogólny tekst (przy pełnej puli szło „timeout exceeded when trying to connect”); szczegół w logu.
  // Własne komunikaty sprzedaży (CommerceError 4xx, np. „Nieznany sklep”) zostają.
  if(e instanceof CommerceError&&e.status<500)return Response.json({error:e.message},{status:e.status,headers:offerCors});
  console.error(JSON.stringify({event:'store.offer.failed',storeId:id,...bladBazy(e)}));
  return Response.json({error:'Oferta chwilowo niedostępna',code:'OFFER_UNAVAILABLE'},{status:e instanceof CommerceError?e.status:500,headers:offerCors});
 }
}
const PUBLIC:Record<string,(req:Request)=>Promise<Response>>={
 '/functions/v1/store-stripe-webhook':webhookRoute,
 '/functions/v1/store-create-checkout-session':checkoutRoute,
 '/functions/v1/store-client-events':clientEventsRoute,
 '/functions/v1/store-offer':offerRoute,
};
// COMMERCE_PUBLIC=on włącza przyjmowanie płatności w tej aplikacji; domyślnie 503, więc samo wdrożenie niczego nie uruchamia
// (Stripe ponawia webhook, a ruch wraca do starej apki do czasu przełączenia).
/** Publiczna trasa sprzedaży (po samej ścieżce, bez bazy): server.ts obsługuje ją na puli sklepów (db.ts sklepy()). */
export const commercePublicPath=(pathname:string)=>Object.hasOwn(PUBLIC,pathname);
export async function commercePublic(req:Request):Promise<Response|null>{
 const pathname=new URL(req.url).pathname;if(!commercePublicPath(pathname))return null;const route=PUBLIC[pathname];
 if(env('COMMERCE_PUBLIC')!=='on')return Response.json({error:'Sprzedaż nie jest jeszcze włączona w tej aplikacji.',code:'COMMERCE_PUBLIC_OFF'},{status:503,headers:{'cache-control':'no-store','retry-after':'60'}});
 return route(req);
}
const ok=(value:unknown,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store'}});
async function body(req:Request){try{const v=await req.json();if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v as Record<string,any>;}catch{throw new CommerceError('Nieprawidłowe żądanie',400);}}
// Ekran „Sprzedaż”: przy zamówieniu też zadanie realizacji (korekta adresu, numer AliExpress),
// płatność do uzgodnienia, marka sklepu i produkt w panelu (miniatura, link) — jeden odczyt zamiast zapytań na wiersz.
// ?product=<produkt panelu> (zakładka Sprzedaż produktu): tylko zamówienia tego produktu.
async function orders(product?:string){
 const scope=product?" WHERE product_id IN (SELECT product_id FROM autonomous_product_map WHERE source='ai' AND source_product_id=$1)":'',args=product?[product]:[];
 const [orders,payments,products,stores,jobs]=await Promise.all([
  baza().query('SELECT id,created_at,status,currency,total_amount,quantity,product_id,store_id,customer_name,customer_email,customer_phone,shipping_address,paid_at,fulfilled_at,tracking_number,tracking_status,parcel_milestone,parcel_problem,parcel_carrier,aliexpress_order_id,aliexpress_status,last_error,aliexpress_sync_error,confirmation_email_sent_at,tracking_email_sent_at,last_email_error,financial_hold,product_cost_amount,shipping_cost_amount,aliexpress_status_updated_at,metadata->>\'variant_label\' AS variant_label,metadata->>\'variant_name\' AS variant_name,items FROM store_orders'+scope+' ORDER BY created_at DESC',args),
  // Stan płatności ze zwrotów i sporów: zwrot częściowy, całości, spór z terminem odpowiedzi.
  baza().query(`SELECT p.id,p.store_order_id,p.livemode,p.status,p.provider_payment_intent_id AS payment_intent,
   (SELECT coalesce(sum(a.amount),0)::int FROM store_financial_adjustments a WHERE a.payment_id=p.id AND a.kind='refund' AND a.status='succeeded') AS refunded,
   (SELECT jsonb_build_object('id',a.id,'status',a.status,'amount',a.amount,'currency',a.currency,'dueBy',a.payload->'dueBy','reason',a.payload->>'reason') FROM store_financial_adjustments a
     WHERE a.payment_id=p.id AND a.kind='dispute' ORDER BY a.created_at DESC LIMIT 1) AS dispute
   FROM store_payments p WHERE p.provider='stripe' AND p.status IN ('paid','partially_refunded','refunded','disputed','chargeback')`+(product?` AND p.store_order_id IN (SELECT id FROM store_orders${scope})`:''),args),
  baza().query("SELECT p.id,p.name,p.thumbnail_url,(SELECT m.source_product_id FROM autonomous_product_map m WHERE m.product_id=p.id AND m.source='ai' LIMIT 1) AS panel_product_id FROM commerce_products p WHERE p.id IN (SELECT product_id FROM store_orders"+scope+")",args),
  baza().query('SELECT s.id,s.fulfillment_mode,s.payment_mode,s.live_url,b.name AS brand_name FROM stores s LEFT JOIN commerce_brands b ON b.id=s.my_brand_id WHERE s.id IN (SELECT store_id FROM store_orders'+scope+')',args),
  baza().query('SELECT id,store_order_id,status,error_message,attempt_count,max_attempts,updated_at FROM store_fulfillment_jobs'+(product?' WHERE store_order_id IN (SELECT id FROM store_orders'+scope+')':''),args)]);
 return {orders:orders.rows,payments:payments.rows,products:products.rows,stores:stores.rows,jobs:jobs.rows,supplier_pay:await supplierPayStatus()};
}
/** Opłacone zamówienia live, które czekają na naszą płatność u dostawcy (WAIT_BUYER_PAY) — licznik przy „Sprzedaży”. */
export async function supplierUnpaidCount(){
 return (await baza().query(`SELECT count(*)::int AS n FROM store_orders o JOIN stores s ON s.id=o.store_id AND s.payment_mode='live'
  WHERE o.paid_at IS NOT NULL AND (o.status='fulfillment_unpaid' OR upper(COALESCE(o.aliexpress_status,''))='WAIT_BUYER_PAY')
   AND o.status NOT IN ('refunded','partially_refunded','disputed','chargeback')
   AND NOT EXISTS(SELECT 1 FROM store_payments p WHERE p.store_order_id=o.id AND p.livemode=false)`)).rows[0].n as number;
}
export async function commerceApi(req:Request):Promise<Response|null>{
 const u=new URL(req.url),path=u.pathname,get=req.method==='GET',post=req.method==='POST';
 if(!path.startsWith('/api/commerce/'))return null;
 try{
  if(path==='/api/commerce/orders'&&get){const product=u.searchParams.get('product');if(product!=null&&!UUID.test(product))throw new CommerceError('Nieprawidłowy produkt',400);return ok(await orders(product??undefined));}
  // „Wymaga uwagi”: lista w panelu i licznik w nawigacji z tego samego źródła co alerty mailowe.
  if(path==='/api/commerce/attention'&&get)return ok({supplierUnpaid:await supplierUnpaidCount(),...await attentionView()});
  if(path==='/api/commerce/attention/dismiss'&&post){const b=await body(req);if(typeof b.key!=='string'||!b.key||b.key.length>200)throw new CommerceError('Nieprawidłowa sprawa',400);return ok(await dismissAttention(b.key));}
  if(path==='/api/commerce/attention/test'&&post)return ok(await sendTestAlert());
  if(path==='/api/commerce/fulfillment'&&get)return ok({productId:u.searchParams.get('productId'),jobs:await listFulfillmentJobs(u.searchParams.get('productId')??'')});
  if(path==='/api/commerce/fulfillment/correct'&&post){const b=await body(req);return ok(await correctFulfillmentAddress(String(b.jobId??''),b.shippingAddress));}
  if(path==='/api/commerce/fulfillment/reconcile'&&post){const b=await body(req);return ok(await reconcileFulfillmentJob(String(b.jobId??''),b.aliExpressOrderId,b.operatorNote));}
  if(path==='/api/commerce/email-status'&&get){
   const orderId=u.searchParams.get('orderId')??'';if(!UUID.test(orderId))throw new EmailOperationError('Nieprawidłowe zamówienie',400);
   return ok({deliveries:await emailStatus(orderId)});
  }
  if((path==='/api/commerce/email-status/verify'||path==='/api/commerce/email-status/confirm')&&post){
   const b=await body(req);
   if(typeof b.orderId!=='string'||!UUID.test(b.orderId)||!(EMAIL_KINDS as readonly unknown[]).includes(b.kind))throw new EmailOperationError('Nieprawidłowe zamówienie lub rodzaj wiadomości',400);
   const correlation=correlationId(req);
   if(path.endsWith('/verify')){
    if(typeof b.providerMessageId!=='string'||!UUID.test(b.providerMessageId))throw new EmailOperationError('Podaj identyfikator wiadomości Resend',400);
    const key=await receiptKey(b.orderId);if(!key)throw new EmailOperationError('Brak konfiguracji Resend',503);
    return ok(await verifyReceipt(baza(),b.orderId,b.kind as EmailKind,b.providerMessageId,correlation,resendReceiptReader(key)));
   }
   if(b.confirmNotSent!==true||typeof b.note!=='string'||b.note.trim().length<10||b.note.length>1000)throw new EmailOperationError('Potwierdź sprawdzenie historii Resend i zapisz uzasadnienie (10–1000 znaków)',400);
   return ok(await confirmNotSent(baza(),b.orderId,b.kind as EmailKind,b.note.trim(),correlation));
  }
  if(path==='/api/commerce/finance'&&get){
   const q=u.searchParams,from=reportDate(q.get('from')),to=reportDate(q.get('to'));
   if(from&&to&&from>to)throw new CommerceError('Data początkowa jest późniejsza od końcowej.',400);
   const cursorDate=q.get('before'),cursorId=q.get('beforeId');
   if((cursorDate||cursorId)&&(!cursorDate||!cursorId||!Number.isFinite(Date.parse(cursorDate))||!UUID.test(cursorId)))throw new CommerceError('Nieprawidłowa strona płatności',400);
   return ok(await financeReport(from,to,cursorDate&&cursorId?{date:cursorDate,id:cursorId}:null));
  }
  if(path==='/api/commerce/finance/reconcile'&&post){
   // Tylko odczyt Stripe i zapis lokalnej księgi, kluczem trybu tej płatności; nigdy zwrot ani zakup.
   const b=await body(req);if(typeof b.paymentId!=='string'||!UUID.test(b.paymentId))throw new CommerceError('Nieprawidłowa płatność',400);
   return ok(await reconcilePayment(b.paymentId,stripeReader(await paymentMode(b.paymentId))));
  }
  if(path==='/api/commerce/campaign-finance'&&get){
   const accountId=u.searchParams.get('accountId')??'',preset=u.searchParams.get('preset')??'last_7d';
   if(!UUID.test(accountId)||!PERIODS.includes(preset as Period))throw new CommerceError('Nieprawidłowe konto lub okres.',400);
   return ok(await campaignReport(accountId,preset as Period));
  }
  if(path==='/api/commerce/offer'&&get){const id=u.searchParams.get('storeId')??'';if(!UUID.test(id))throw new CommerceError('Nieprawidłowy sklep',400);return ok(await offerView(id));}
  return ok({error:'Nie znaleziono.'},404);
 }catch(e){
  const status=e instanceof CommerceError?e.status:500;
  if(status>=500)console.error('[commerce-api]',path,e instanceof Error?e.message:String(e));
  return ok({error:e instanceof Error?e.message:'Nie udało się obsłużyć sprzedaży.'},status);
 }
}
