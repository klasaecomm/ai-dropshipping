import {randomUUID} from 'node:crypto';
import {baza} from './db';
import {CORRELATION_ID_HEADER,StripeError,UUID,correlationId as requestCorrelation,deliveryReceipt,env,json,jsonResponse,logFlow,modeOf,safeError,stripeApi,stripeKey,stripeReader,verifyStripeSignature,webhookSecret,type Mode} from './commerce-stripe';
import {financialEventTypes,reconcileDuePayments,reconcileFinancialEvent} from './commerce-finance';
import {queueMetaPurchase,deliverMetaPurchases} from './commerce-meta';
import {withBuildingInLine1} from './address-lines';
// Webhook Stripe: podpis, trwały dowód dostawy, jednokrotne przetworzenie zdarzenia, przyjęcie/odrzucenie płatności
// z kolejką realizacji, wygasanie checkoutów i odzysk porzuconych zdarzeń.
export type StripeEvent={id:string;type:string;created?:number;livemode?:boolean;data:{object:Record<string,unknown>}};
type Address={line1?:string|null;line2?:string|null;city?:string|null;state?:string|null;postal_code?:string|null;country?:string|null};
type Party={name?:string|null;phone?:string|null;email?:string|null;address?:Address|null};
type Session={id?:string;payment_status?:string|null;status?:string;amount_total?:number|null;currency?:string|null;client_reference_id?:string|null;metadata?:Record<string,string>|null;
 line_items?:{data?:{quantity?:number|null;amount_total?:number|null;currency?:string|null;price?:{unit_amount?:number|null;currency?:string|null}|null}[]|null}|null;
 customer_details?:Party;shipping_details?:Party;collected_information?:{shipping_details?:Party};payment_intent?:string};
type Order={id:string;store_id:string;product_id:string;quantity:number;unit_amount:number;total_amount:number;minimum_charge_amount:number;currency:string;stripe_checkout_session_id:string|null;source_preference:string|null;source_id:string|number|null;logistics_service_name:string|null;customer_email:string|null;metadata:Record<string,unknown>|null;
 /** Pozycje koszyka: jedna linia Stripe na kolor; brak = zamówienie jednej pozycji. */
 items?:{quantity:number}[]|null};
export type Issue={code:string;expected:string|number|null;actual:string|number|null};

// Sesja ze Stripe porównana z rezerwacją: identyfikatory, ilość, kwota, waluta, pozycje (jedna albo po kolorze z koszyka) i próg kosztu.
export function validateCheckoutAgainstOrder(session:Session,order:Order):Issue[]{
 const issues:Issue[]=[],m=session.metadata??{},items=session.line_items?.data??[],item=items[0],cur=order.currency.trim().toLowerCase(),sessionCur=session.currency?.trim().toLowerCase()??null;
 const lines=Array.isArray(order.items)&&order.items.length?order.items:null;
 const add=(code:string,expected:string|number|null,actual:string|number|null)=>issues.push({code,expected,actual});
 if(session.payment_status!=='paid')add('PAYMENT_NOT_PAID','paid',session.payment_status??null);
 if(order.stripe_checkout_session_id&&session.id!==order.stripe_checkout_session_id)add('SESSION_ID_MISMATCH',order.stripe_checkout_session_id,session.id??null);
 if(m.store_order_id!==order.id)add('ORDER_ID_MISMATCH',order.id,m.store_order_id??null);
 if(session.client_reference_id!==order.id)add('CLIENT_REFERENCE_ID_MISMATCH',order.id,session.client_reference_id??null);
 if(m.store_id!==order.store_id)add('STORE_ID_MISMATCH',order.store_id,m.store_id??null);
 if(m.product_id!==order.product_id)add('PRODUCT_ID_MISMATCH',order.product_id,m.product_id??null);
 if(Number(m.quantity)!==order.quantity)add('QUANTITY_MISMATCH',order.quantity,m.quantity??null);
 if(session.amount_total!==order.total_amount)add('AMOUNT_MISMATCH',order.total_amount,session.amount_total??null);
 const floor=Number(order.minimum_charge_amount??0);
 if(Number.isInteger(floor)&&floor>0&&Number(session.amount_total??-1)<floor)add('AMOUNT_BELOW_COST_FLOOR',floor,session.amount_total??null);
 if(sessionCur!==cur)add('CURRENCY_MISMATCH',cur,sessionCur);
 if(lines){
  // Koszyk: tyle linii co kolorów, każda w cenie jednostkowej zamówienia i walucie, ilości linii = ilości pozycji, suma = kwota zamówienia.
  if(items.length!==lines.length)add('LINE_ITEMS_COUNT_MISMATCH',lines.length,items.length);
  const want=lines.map(l=>Number(l.quantity)).sort((a,b)=>a-b).join(','),got=items.map(i=>Number(i.quantity)).sort((a,b)=>a-b).join(',');
  if(want!==got)add('LINE_ITEM_QUANTITY_MISMATCH',want,got);
  for(const line of items){
   const lineCur=(line.currency??line.price?.currency)?.trim().toLowerCase()??null;
   if(line.price?.unit_amount!==order.unit_amount){add('LINE_ITEM_UNIT_AMOUNT_MISMATCH',order.unit_amount,line.price?.unit_amount??null);break;}
   if(lineCur!==cur){add('LINE_ITEM_CURRENCY_MISMATCH',cur,lineCur);break;}
  }
  const sum=items.reduce((n,i)=>n+Number(i.amount_total??NaN),0);
  if(sum!==order.total_amount)add('LINE_ITEM_AMOUNT_MISMATCH',order.total_amount,Number.isFinite(sum)?sum:null);
  return issues;
 }
 if(items.length!==1)add('LINE_ITEMS_COUNT_MISMATCH',1,items.length);
 if(item){
  const lineCur=(item.currency??item.price?.currency)?.trim().toLowerCase()??null;
  if(item.quantity!==order.quantity)add('LINE_ITEM_QUANTITY_MISMATCH',order.quantity,item.quantity??null);
  if(item.price?.unit_amount!==order.unit_amount)add('LINE_ITEM_UNIT_AMOUNT_MISMATCH',order.unit_amount,item.price?.unit_amount??null);
  if(item.amount_total!==order.total_amount)add('LINE_ITEM_AMOUNT_MISMATCH',order.total_amount,item.amount_total??null);
  if(lineCur!==cur)add('LINE_ITEM_CURRENCY_MISMATCH',cur,lineCur);
 }
 return issues;
}
export function stripeAddressToAliExpress(shipping:Party|null|undefined,customer:Party|null|undefined){
 const a=shipping?.address??customer?.address??null;if(!a)return null;
 const fullName=(shipping?.name??customer?.name??'').trim(),phoneNumber=(shipping?.phone??customer?.phone??'').trim(),email=(customer?.email??'').trim().toLowerCase();
 const countryIsoCode=(a.country??'').trim().toUpperCase(),city=(a.city??'').trim(),addressLine1=(a.line1??'').trim(),zipCode=(a.postal_code??'').trim();
 if(!fullName||!phoneNumber||!email||!countryIsoCode||!city||!addressLine1||!zipCode)return null;
 return {fullName,phoneNumber,email,countryIsoCode,province:a.state?.trim()||undefined,city,...withBuildingInLine1(addressLine1,a.line2),zipCode};
}
async function retrieveSession(mode:Mode,id:string):Promise<Session>{
 try{return await stripeApi(mode,`checkout/sessions/${encodeURIComponent(id)}?expand[]=line_items`);}
 catch(e){throw e instanceof StripeError?Error(`Stripe Checkout Session retrieval failed (${e.status}): ${e.body?.error?.message??'unknown Stripe error'}`):e;}
}
// Stan sesji czytany ze Stripe, nie z treści zdarzenia: wygasza wyłącznie expired + unpaid.
export async function retrieveCheckoutState(mode:Mode,id:string){
 let s:any;try{s=await stripeApi(mode,`checkout/sessions/${encodeURIComponent(id)}`);}catch(e){throw e instanceof StripeError?Error(`Stripe Checkout retrieval failed (${e.status})`):e;}
 if(s?.id!==id)throw Error('Stripe Checkout session id mismatch');return s as {id:string;status?:string;payment_status?:string};
}
export async function expireConfirmedCheckout(session:{id:string;status?:string;payment_status?:string}){
 if(session.status!=='expired'||session.payment_status!=='unpaid')return null;
 return (await baza().query('SELECT expire_store_checkout($1) AS id',[session.id])).rows[0]?.id??null as string|null;
}
// Mała partia na przebieg; każde zamówienie z kluczem trybu swojego sklepu (nie zawsze live).
export async function reconcilePendingCheckouts(){
 const orders=(await baza().query(`SELECT o.id,o.stripe_checkout_session_id,s.payment_mode FROM store_orders o JOIN stores s ON s.id=o.store_id
  WHERE o.status IN ('checkout_pending','checkout_created') AND o.paid_at IS NULL AND o.stripe_checkout_session_id IS NOT NULL
   AND o.checkout_checked_at<=now()-interval '15 minutes' ORDER BY o.checkout_checked_at,o.id LIMIT 5`)).rows;
 return Promise.all(orders.map(async(o:any)=>{
  try{
   // Rotacja także przy błędzie Stripe: stary błąd nie zagłodzi nowszych zamówień.
   await baza().query('UPDATE store_orders SET checkout_checked_at=now() WHERE id=$1 AND stripe_checkout_session_id=$2',[o.id,o.stripe_checkout_session_id]);
   // Tryb z identyfikatora sesji (cs_live_/cs_test_), a dla innych z trybu sklepu: zmiana trybu sklepu nie myli starych sesji.
   const sid=String(o.stripe_checkout_session_id),mode:Mode=sid.startsWith('cs_test_')?'test':sid.startsWith('cs_live_')?'live':o.payment_mode==='test'?'test':'live';
   const session=await retrieveCheckoutState(mode,sid),expired=await expireConfirmedCheckout(session);
   // Opłacona sesja bez przetworzonego webhooka: zamówienie bez paid_at nie było widać nigdzie — teraz „Wymaga uwagi”.
   if(session.payment_status==='paid')await baza().query('UPDATE store_orders SET stripe_paid_seen_at=COALESCE(stripe_paid_seen_at,now()) WHERE id=$1 AND paid_at IS NULL',[o.id]);
   return {ok:true,orderId:o.id,expired:expired!==null};
  }catch(e){return {ok:false,orderId:o.id,error:e instanceof Error?e.message:String(e)};}
 }));
}
async function markProcessed(eventId:string,token:string,result:Record<string,unknown>|null=null){
 const r=await baza().query(`UPDATE store_payment_events SET processed=true,processing_result=$3::jsonb,processed_at=now(),processing_token=NULL,processing_started_at=NULL,next_retry_at=NULL,error_message=NULL
  WHERE provider='stripe' AND provider_event_id=$1 AND processing_token=$2 RETURNING id`,[eventId,token,json(result)]);
 if(!r.rowCount)throw Error(`Stripe event processing claim was lost for ${eventId}`);
}
function paymentTime(event:StripeEvent){
 if(event.created!==undefined){if(!Number.isSafeInteger(event.created)||event.created<=0)throw Error('Invalid Stripe event creation time');return new Date(event.created*1000).toISOString();}
 return new Date().toISOString();
}
const ORDER_COLUMNS='id,store_id,product_id,quantity,unit_amount,total_amount,minimum_charge_amount,currency,stripe_checkout_session_id,source_preference,source_id,logistics_service_name,customer_email,metadata,items';
// Zdarzenie checkoutu przypięte do zamówienia: po sesji Stripe, zanim cokolwiek się nie uda (odczyt sesji, walidacja,
// przyjęcie), a zamówienie znalezione po metadanych — po jego id. commerce_status czyta z tego wynik webhooka zamówienia.
const linkEvent=(eventId:string,orderId:string|null,sessionId:string|null)=>baza().query(`UPDATE store_payment_events SET store_order_id=COALESCE($2::uuid,(SELECT id FROM store_orders WHERE stripe_checkout_session_id=$3))
 WHERE provider='stripe' AND provider_event_id=$1 AND store_order_id IS NULL`,[eventId,orderId,sessionId]);
export async function processClaimedStripeEvent(event:StripeEvent,token:string,mode:Mode):Promise<Record<string,unknown>>{
 if(event.type.startsWith('checkout.session.')&&event.data.object.id)await linkEvent(event.id,null,String(event.data.object.id));
 if(event.type==='checkout.session.expired'){
  const id=String(event.data.object.id??'');if(!id)throw Error(`Stripe event ${event.id} does not contain a session id`);
  const orderId=await expireConfirmedCheckout(await retrieveCheckoutState(mode,id));
  const result=orderId?{ok:true,storeOrderId:orderId}:{ok:true,ignored:'checkout_not_expirable'};
  await markProcessed(event.id,token,result);return result;
 }
 if(financialEventTypes.has(event.type)){
  const result=await reconcileFinancialEvent(event,token,stripeReader(mode));if(result)return result;
  await markProcessed(event.id,token,{ignored:'financial_event_not_owned_by_store'});return {ok:true,ignored:'financial_event_not_owned_by_store'};
 }
 if(event.type!=='checkout.session.completed'&&event.type!=='checkout.session.async_payment_succeeded'){await markProcessed(event.id,token);return {ok:true,ignored:`event_type=${event.type}`};}
 const sessionId=String((event.data.object as Session).id??'');if(!sessionId)throw Error(`Stripe event ${event.id} does not contain a session id`);
 const session=await retrieveSession(mode,sessionId),paymentStatus=String(session.payment_status??'');
 if(paymentStatus!=='paid'){await markProcessed(event.id,token);return {ok:true,ignored:`payment_status=${paymentStatus}`};}
 const m=(session.metadata??{}) as Record<string,string>,orderId=String(m.store_order_id??session.client_reference_id??'');
 const ours=m.checkout_source==='store-checkout'||Boolean(m.store_order_id)||Boolean(m.store_id);
 let order:Order|undefined=(await baza().query(`SELECT ${ORDER_COLUMNS} FROM store_orders WHERE stripe_checkout_session_id=$1`,[sessionId])).rows[0];
 // client_reference_id należy też do innych aplikacji na tym koncie Stripe: do kolumny UUID trafia tylko nasz, poprawny UUID.
 if(!order&&ours&&UUID.test(orderId))order=(await baza().query(`SELECT ${ORDER_COLUMNS} FROM store_orders WHERE id=$1`,[orderId])).rows[0];
 if(!order){
  if(ours)throw Error(`store order not found for Stripe session ${sessionId}`);
  await markProcessed(event.id,token,{ignored:'checkout_not_owned_by_store',source:'retrieved_checkout_session'});return {ok:true,ignored:'checkout_not_owned_by_store'};
 }
 await linkEvent(event.id,order.id,null);
 const issues=validateCheckoutAgainstOrder(session,order);
 if(issues.length){
  const saved=(await baza().query('SELECT reject_stripe_store_payment($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb) AS ok',[event.id,token,order.id,String(session.id),session.payment_intent?String(session.payment_intent):null,Number(session.amount_total??0),String(session.currency??order.currency),
   json({event,retrieved_session:session,validation_issues:issues}),`Stripe payment validation failed: ${issues.map(i=>i.code).join(', ')}`,paymentTime(event),
   json({total_amount:order.total_amount,currency:order.currency,quantity:order.quantity,unit_amount:order.unit_amount,product_id:order.product_id,store_id:order.store_id,stripe_checkout_session_id:order.stripe_checkout_session_id})])).rows[0]?.ok;
  if(saved!==true)throw Error('Payment validation result was not saved');
  return {ok:true,blocked:true,code:'PAYMENT_VALIDATION_FAILED',issueCodes:issues.map(i=>i.code)};
 }
 const customer=session.customer_details??{},shipping=session.collected_information?.shipping_details??session.shipping_details??{};
 const job=(await baza().query('SELECT * FROM accept_stripe_store_payment_v2($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12::jsonb,$13)',[event.id,token,order.id,String(session.id),session.payment_intent?String(session.payment_intent):null,
  typeof customer.email==='string'?customer.email:order.customer_email,typeof shipping.name==='string'?shipping.name:typeof customer.name==='string'?customer.name:null,
  typeof customer.phone==='string'?customer.phone:null,json(stripeAddressToAliExpress(shipping,customer)),Number(session.amount_total),String(session.currency),json({event,retrieved_session:session}),paymentTime(event)])).rows[0];
 if(!job)throw Error(`Fulfillment outbox job was not returned for store order ${order.id}`);
 console.info(JSON.stringify({message:'Stripe payment accepted into fulfillment outbox',stripeEventId:event.id,storeOrderId:order.id,outboxJobId:job.job_id,outboxStatus:job.job_status}));
 // Zakup do Meta przez trwałą kolejkę: płatność jest już przyjęta, a awaria Meta nie może cofnąć webhooka ani zgubić konwersji
 // (worker ponawia i odtwarza brakujące wiersze). Płatność testowa nie trafia do Meta.
 if(event.livemode!==false){
  const store=(await baza().query('SELECT meta_konto_id FROM stores WHERE id=$1',[order.store_id])).rows[0];
  if(store?.meta_konto_id){
   await queueMetaPurchase(order.id).catch(e=>console.error('[commerce-meta]',e instanceof Error?e.message:String(e)));
   void deliverMetaPurchases({orderId:order.id}).catch(e=>console.error('[commerce-meta]',e instanceof Error?e.message:String(e)));
  }
 }
 return {ok:true,storeOrderId:order.id,outboxJobId:job.job_id,outboxStatus:job.job_status};
}
export async function failClaimedStripeEvent(eventId:string,token:string,message:string,retrySeconds=300){
 const status=(await baza().query('SELECT fail_store_payment_event($1,$2,$3,$4) AS status',[eventId,token,message,retrySeconds])).rows[0]?.status;
 if(!status)throw Error(`Stripe event processing claim was lost for ${eventId}`);
 return String(status);
}
const LEASE_MS=10*60*1000;
async function claimPaymentEvent(event:StripeEvent):Promise<{result:'claimed'|'duplicate'|'in_progress'|'dead_letter';token?:string}>{
 const token=randomUUID();
 const inserted=await baza().query(`INSERT INTO store_payment_events(provider,provider_event_id,event_type,payload,attempt_count,last_attempt_at,processing_token,processing_started_at)
  VALUES('stripe',$1,$2,$3::jsonb,1,now(),$4,now()) ON CONFLICT(provider,provider_event_id) DO NOTHING RETURNING id`,[event.id,event.type,json(event),token]);
 if(inserted.rowCount)return {result:'claimed',token};
 const row=(await baza().query("SELECT attempt_count,max_attempts,processed,processing_started_at,processing_token,next_retry_at,dead_lettered_at FROM store_payment_events WHERE provider='stripe' AND provider_event_id=$1",[event.id])).rows[0];
 if(!row)throw Error('Could not persist Stripe event');
 if(row.processed)return {result:'duplicate'};
 if(row.dead_lettered_at||row.attempt_count>=row.max_attempts)return {result:'dead_letter'};
 const fresh=row.processing_token&&Date.now()-(row.processing_started_at?new Date(row.processing_started_at).getTime():0)<LEASE_MS;
 if(fresh||(row.next_retry_at?new Date(row.next_retry_at).getTime():0)>Date.now())return {result:'in_progress'};
 const claimed=await baza().query(`UPDATE store_payment_events SET attempt_count=$2,processing_token=$3,processing_started_at=now(),last_attempt_at=now(),next_retry_at=NULL,error_message=NULL
  WHERE provider='stripe' AND provider_event_id=$1 AND processed=false AND dead_lettered_at IS NULL AND processing_token IS NOT DISTINCT FROM $4 RETURNING id`,[event.id,Number(row.attempt_count??0)+1,token,row.processing_token]);
 return claimed.rowCount?{result:'claimed',token}:{result:'in_progress'};
}
async function finishDelivery(id:string,status:string,responseStatus:number,result:Record<string,unknown>,errorCode?:string,errorMessage?:string){
 await baza().query(`UPDATE stripe_webhook_deliveries SET delivery_status=$2,response_status=$3,result_payload=$4::jsonb,error_code=$5,error_message=$6,completed_at=now(),updated_at=now() WHERE id=$1`,
  [id,status,responseStatus,json(result),errorCode??null,errorMessage?.slice(0,2000)??null]);
}
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'stripe-signature, content-type, x-correlation-id','Access-Control-Expose-Headers':'X-Correlation-ID','Access-Control-Allow-Methods':'POST, OPTIONS'};
// POST /functions/v1/store-stripe-webhook (live) i ?mode=test (sekret i klucz testowe).
export async function webhookRoute(req:Request){
 const correlation=requestCorrelation(req),respond=(body:Record<string,unknown>,status=200)=>jsonResponse(body,status,cors,correlation);
 if(req.method==='OPTIONS')return new Response(null,{headers:{...cors,[CORRELATION_ID_HEADER]:correlation}});
 if(req.method!=='POST')return respond({error:'method not allowed',code:'METHOD_NOT_ALLOWED'},405);
 const testMode=new URL(req.url).searchParams.get('mode')==='test',mode:Mode=testMode?'test':'live',secret=webhookSecret(mode);
 if(!secret){logFlow('error','stripe.webhook.configuration_failed',correlation,{errorCode:'STRIPE_WEBHOOK_SECRET_MISSING'});return respond({error:'Stripe webhook is not configured',code:'STRIPE_WEBHOOK_NOT_CONFIGURED'},500);}
 const raw=await req.text();let signatureTimestamp:number;
 try{signatureTimestamp=verifyStripeSignature(raw,req.headers.get('stripe-signature'),secret,{toleranceSeconds:Number(env('STRIPE_WEBHOOK_TOLERANCE_SECONDS')||300)});}
 catch(e){const s=safeError(e,'INVALID_STRIPE_SIGNATURE');logFlow('warn','stripe.webhook.signature_rejected',correlation,{errorCode:s.code,errorType:s.type});return respond({error:'Invalid Stripe signature',code:'INVALID_STRIPE_SIGNATURE'},400);}
 let parsed:unknown;try{parsed=JSON.parse(raw);}catch{parsed=null;}
 let deliveryId:string;
 try{
  const r=deliveryReceipt(raw,parsed,signatureTimestamp,correlation,req.headers);
  deliveryId=(await baza().query(`INSERT INTO stripe_webhook_deliveries(provider,provider_event_id,event_type,correlation_id,signature_timestamp,payload_sha256,raw_payload,parsed_payload,request_metadata,delivery_status)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10) RETURNING id`,[r.provider,r.provider_event_id,r.event_type,r.correlation_id,r.signature_timestamp,r.payload_sha256,r.raw_payload,json(r.parsed_payload),json(r.request_metadata),r.delivery_status])).rows[0].id;
 }catch(e){const s=safeError(e,'STRIPE_DELIVERY_AUDIT_FAILED');logFlow('error','stripe.webhook.audit_failed',correlation,{errorCode:s.code,errorType:s.type,error:s.message});return respond({error:'Stripe delivery could not be persisted',code:s.code},500);}
 const event=parsed as StripeEvent;
 if(!event||typeof event!=='object'||!event.id||!event.type||!event.data?.object){
  logFlow('warn','stripe.webhook.payload_rejected',correlation,{errorCode:'INVALID_STRIPE_EVENT',errorType:'Error'});
  await finishDelivery(deliveryId,'invalid_payload',400,{error:'Invalid Stripe event',code:'INVALID_STRIPE_EVENT'},'INVALID_STRIPE_EVENT','invalid Stripe event');
  return respond({error:'Invalid Stripe event',code:'INVALID_STRIPE_EVENT'},400);
 }
 logFlow('info','stripe.webhook.received',correlation,{stripeEventId:event.id,stripeEventType:event.type});
 if(event.livemode===testMode){
  const result={error:'Webhook payment mode mismatch',code:'STRIPE_MODE_MISMATCH'};await finishDelivery(deliveryId,'failed',400,result,'STRIPE_MODE_MISMATCH','Webhook payment mode mismatch');return respond(result,400);
 }
 try{stripeKey(mode);}catch{
  logFlow('error','stripe.webhook.configuration_failed',correlation,{stripeEventId:event.id,errorCode:'STRIPE_SECRET_KEY_MISSING'});
  const result={error:'Stripe webhook processing is not configured',code:'STRIPE_SECRET_KEY_MISSING'};
  await finishDelivery(deliveryId,'failed',500,result,'STRIPE_SECRET_KEY_MISSING',`${testMode?'STRIPE_TEST_SECRET_KEY':'STRIPE_SECRET_KEY'} is missing`);return respond(result,500);
 }
 let claim;try{claim=await claimPaymentEvent(event);}catch(e){
  const s=safeError(e,'STRIPE_EVENT_CLAIM_FAILED');logFlow('error','stripe.webhook.claim_failed',correlation,{stripeEventId:event.id,errorCode:s.code,errorType:s.type,error:s.message});
  // Odpowiedź bez treści błędu (B-15/uwaga 8): szczegół w logu i w zapisie dostawy (panel), Stripe dostaje kod.
  await finishDelivery(deliveryId,'failed',500,{error:s.message,code:s.code},s.code,s.message);return respond({error:'Stripe event could not be processed',code:s.code},500);
 }
 if(claim.result==='duplicate'){const result={ok:true,duplicate:true};await finishDelivery(deliveryId,'duplicate',200,result);return respond(result);}
 if(claim.result==='dead_letter'){const result={ok:true,deadLetter:true};await finishDelivery(deliveryId,'dead_letter',200,result);return respond(result);}
 if(claim.result==='in_progress'){const result={ok:true,inProgress:true};await finishDelivery(deliveryId,'in_progress',202,result);return respond(result,202);}
 let processed:Record<string,unknown>;
 try{processed=await processClaimedStripeEvent(event,claim.token!,mode);}
 catch(e){
  const s=safeError(e,'STRIPE_EVENT_PROCESSING_FAILED');
  try{
   const state=await failClaimedStripeEvent(event.id,claim.token!,s.message);
   logFlow('error','stripe.webhook.processing_failed',correlation,{stripeEventId:event.id,recoveryState:state,errorCode:s.code,errorType:s.type,error:s.message});
   if(state==='dead_letter'){await finishDelivery(deliveryId,'dead_letter',200,{error:s.message,code:'STRIPE_EVENT_DEAD_LETTERED',deadLetter:true},'STRIPE_EVENT_DEAD_LETTERED',s.message);return respond({error:'Stripe event could not be processed',code:'STRIPE_EVENT_DEAD_LETTERED',deadLetter:true},200);}
  }catch(release){const r=safeError(release,'STRIPE_EVENT_CLAIM_RELEASE_FAILED');logFlow('error','stripe.webhook.claim_release_failed',correlation,{stripeEventId:event.id,processingErrorCode:s.code,releaseErrorCode:r.code,releaseErrorType:r.type,releaseError:r.message});}
  await finishDelivery(deliveryId,'failed',500,{error:s.message,code:'STRIPE_EVENT_PROCESSING_FAILED'},'STRIPE_EVENT_PROCESSING_FAILED',s.message);return respond({error:'Stripe event could not be processed',code:'STRIPE_EVENT_PROCESSING_FAILED'},500);
 }
 try{await finishDelivery(deliveryId,'processed',200,processed);}
 catch(e){const s=safeError(e,'STRIPE_DELIVERY_FINALIZATION_FAILED');logFlow('error','stripe.webhook.audit_finalization_failed',correlation,{stripeEventId:event.id,deliveryId,errorCode:s.code,errorType:s.type,error:s.message});return respond({error:'Stripe delivery audit could not be finalized',code:s.code},500);}
 return respond(processed);
}
// Odzysk zdarzeń porzuconych lub nieudanych; każde z kluczem swojego trybu (livemode zdarzenia), potem księga i wygasłe checkouty.
export async function recoverStripeEvents({limit=10,leaseSeconds=600}:{limit?:number;leaseSeconds?:number}={}){
 const bounded=(v:number,f:number,min:number,max:number)=>Number.isInteger(v)?Math.min(Math.max(v,min),max):f;
 const claimed=(await baza().query('SELECT * FROM claim_store_payment_events($1,$2)',[bounded(limit,10,1,25),bounded(leaseSeconds,600,30,3600)])).rows;
 const results:Record<string,unknown>[]=[];
 for(const item of claimed){
  const event=item.payload as StripeEvent;
  try{
   if(!event?.id||event.id!==item.provider_event_id||!event.type||!event.data?.object)throw Error('Persisted Stripe event payload is invalid');
   results.push({...await processClaimedStripeEvent(event,item.processing_token,modeOf(event.livemode)),stripeEventId:event.id});
  }catch(e){
   const message=e instanceof Error?e.message:String(e),retry=Math.min(300*2**Math.max(item.attempt_count-1,0),21600);let recoveryState='claim_lost';
   try{recoveryState=await failClaimedStripeEvent(item.provider_event_id,item.processing_token,message,retry);}
   catch(release){console.error(JSON.stringify({message:'Could not release recovered Stripe event claim',stripeEventId:item.provider_event_id,releaseError:release instanceof Error?release.message:String(release)}));}
   console.error(JSON.stringify({message,stripeEventId:item.provider_event_id,attemptCount:item.attempt_count,recoveryState}));
   results.push({stripeEventId:item.provider_event_id,ok:false,error:message,recoveryState});
  }
 }
 const [financialResults,checkoutResults]=await Promise.all([reconcileDuePayments(),reconcilePendingCheckouts()]);
 return {checkoutResults,financialResults,financialSuccessCount:financialResults.filter(r=>r.ok).length,financialFailedCount:financialResults.filter(r=>!r.ok).length,
  claimedCount:claimed.length,successCount:results.filter(r=>r.ok).length,failedCount:results.filter(r=>!r.ok).length,results};
}
// Wynik webhooka zamówienia dla commerce_status (narzędzie obiecuje „webhook outcomes”, więc samo
// status i paid_at nie wystarcza order_webhook jako dowód). Fakty z trwałych zapisów: zdarzenia checkoutu przypięte
// do zamówienia, zdarzenie, którym płatność została przyjęta (store_payments.raw_event.event.id), i dostawy tych zdarzeń.
// Brak zdarzenia to not_received — ani sukces, ani zmyślony błąd; nieudany odczyt bazy jest błędem narzędzia.
export type WebhookOutcome='accepted'|'rejected'|'failed'|'dead_letter'|'pending'|'ignored'|'not_received';
export type WebhookEvent={event_id:string;type:string;livemode:boolean|null;processed:boolean;processed_at:string|null;attempts:number;error:string|null;
 dead_lettered_at:string|null;next_retry_at:string|null;deliveries:{received_at:string;status:string;response_status:number|null}[]};
export type WebhookPayment={status:string;event_id:string|null;livemode:boolean|null;issue_codes:string[]};
const ACCEPTED_PAYMENTS=new Set(['paid','refunded','partially_refunded','disputed','chargeback']);
export function orderWebhook(events:WebhookEvent[],payment:WebhookPayment|null){
 const own=events.filter(e=>e.type.startsWith('checkout.session.'));
 const view=own.map(e=>({event_id:e.event_id,type:e.type,livemode:e.livemode,processed:e.processed,processed_at:e.processed_at,attempts:e.attempts,error:e.error,
  dead_letter:!!e.dead_lettered_at,retry_at:e.next_retry_at,deliveries:e.deliveries.length,last_delivery:e.deliveries.at(-1)??null}));
 const at=(outcome:WebhookOutcome,extra:Record<string,unknown>={})=>({outcome,...extra,events:view});
 const accepting=payment?.event_id?own.find(e=>e.event_id===payment.event_id&&e.processed):undefined;
 if(payment&&ACCEPTED_PAYMENTS.has(payment.status)&&accepting)return at('accepted',{event_id:accepting.event_id,event_type:accepting.type,livemode:accepting.livemode,processed_at:accepting.processed_at});
 if(payment?.status==='validation_failed'&&accepting)return at('rejected',{event_id:accepting.event_id,issue_codes:payment.issue_codes});
 const dead=own.find(e=>!e.processed&&e.dead_lettered_at);if(dead)return at('dead_letter',{event_id:dead.event_id,error:dead.error});
 const failed=own.find(e=>!e.processed&&e.error);if(failed)return at('failed',{event_id:failed.event_id,error:failed.error,retry_at:failed.next_retry_at});
 if(own.some(e=>!e.processed))return at('pending');
 return own.length?at('ignored'):at('not_received');
}
export async function orderWebhooks(orderIds:string[]){
 if(!orderIds.length)return new Map<string,ReturnType<typeof orderWebhook>>();
 const payments=(await baza().query(`SELECT DISTINCT ON (store_order_id) store_order_id,status,raw_event#>>'{event,id}' AS event_id,livemode,
  COALESCE((SELECT array_agg(i->>'code') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(raw_event->'validation_issues')='array' THEN raw_event->'validation_issues' ELSE '[]'::jsonb END) i),'{}') AS issue_codes
  FROM store_payments WHERE provider='stripe' AND store_order_id=ANY($1::uuid[]) ORDER BY store_order_id,created_at DESC`,[orderIds])).rows;
 const paidBy=new Map<string,string>(payments.filter((p:any)=>p.event_id).map((p:any)=>[p.event_id,p.store_order_id]));
 const events=(await baza().query(`SELECT e.store_order_id,e.provider_event_id AS event_id,e.event_type AS type,CASE WHEN jsonb_typeof(e.payload->'livemode')='boolean' THEN (e.payload->>'livemode')::boolean END AS livemode,
  e.processed,e.processed_at,e.attempt_count AS attempts,e.error_message AS error,e.dead_lettered_at,e.next_retry_at,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('received_at',d.received_at,'status',d.delivery_status,'response_status',d.response_status) ORDER BY d.received_at) FROM stripe_webhook_deliveries d WHERE d.provider_event_id=e.provider_event_id),'[]') AS deliveries
  FROM store_payment_events e WHERE e.provider='stripe' AND (e.store_order_id=ANY($1::uuid[]) OR e.provider_event_id=ANY($2::text[])) ORDER BY e.created_at`,[orderIds,[...paidBy.keys()]])).rows;
 return new Map(orderIds.map(id=>[id,orderWebhook(events.filter((e:any)=>(e.store_order_id??paidBy.get(e.event_id))===id),payments.find((p:any)=>p.store_order_id===id)??null)]));
}
