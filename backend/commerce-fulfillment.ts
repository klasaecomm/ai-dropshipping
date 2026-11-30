import {baza} from './db';
import {CommerceError,UUID,env,json,logFlow,safeError} from './commerce-stripe';
import {aliexpressBff,aliexpressBffConfig,normalizeQuantity} from './commerce-checkout';
import {orderOfferUnavailable} from './supplier-availability';
import {relayAddress} from './parcel-tracking';
import {withBuildingInLine1} from './address-lines';
// Kolejka realizacji (outbox) → zamówienie AliExpress przez BFF POST /bff/aliexpress/orders oraz ręczna obsługa zadań.
// Tożsamość u dostawcy: STORE-{id} i stripe:{id}.
export type FailureCategory='RETRY'|'MANUAL_ACTION'|'RECONCILIATION_REQUIRED';
export type ShippingAddress={fullName:string;phoneNumber:string;email?:string;countryIsoCode:string;province?:string;city:string;addressLine1:string;addressLine2?:string;zipCode:string};
/** Pozycja zamówienia z koszyka (store_orders.items): kolor, ilość i źródło BFF tego koloru. */
export type OrderLine={variant_sku_id?:string|null;quantity:number;source_id:string|number};
export type ClaimedJob={job_id:string;processing_token:string;attempt_count:number;max_attempts:number;store_order_id:string;product_id:string;quantity:number;source_preference:string|null;source_id:string|number|null;logistics_service_name:string|null;shipping_address:ShippingAddress;
 /** Pozycje koszyka; null = zamówienie jednej pozycji (dotychczasowa linia z source_preference i source_id zamówienia). */
 items?:OrderLine[]|null};
export type JobResult={jobId:string;storeOrderId:string;ok:boolean;status:string;error?:string;aliExpressOrderId?:string};
export function classifyBffFailure(status:number|null):FailureCategory{
 if(status===null||status===408||status===425||status===429||status>=500)return 'RETRY';
 return status===409?'RECONCILIATION_REQUIRED':'MANUAL_ACTION';
}
// Runda 2+ (supplier-reorder.ts): nowe zamówienie po zamknięciu poprzedniego u dostawcy ma własny identyfikator i klucz — BFF i exchange
// na ten sam odpowiadają zamkniętym zamówieniem jako powtórką.
export const externalOrderId=(orderId:string,round=1)=>round>1?`STORE-${orderId}-R${round}`:`STORE-${orderId}`;
const supplierIdempotencyKey=(orderId:string,round=1)=>round>1?`stripe:${orderId}:r${round}`:`stripe:${orderId}`;
export function extractAliExpressOrderId(response:unknown){
 if(!response||typeof response!=='object'||!('aliExpressOrderId' in response))return null;
 const v=(response as Record<string,unknown>).aliExpressOrderId;if(v===null||v===undefined)return null;
 return String(v).trim()||null;
}
// localProductId to commerce_products.id (dawne products.id): pod nim BFF trzyma mapowanie na SKU AliExpress.
// Koszyk kilku kolorów: jedna linia na kolor, każda FORCE_SOURCE pod źródło swojego koloru — exchange składa
// z nich JEDNO zamówienie AliExpress (ten sam externalOrderId i klucz idempotencji). Zamówienie bez pozycji — jedna linia jak dotąd.
export function fulfillmentPayload(job:Pick<ClaimedJob,'store_order_id'|'product_id'|'quantity'|'source_preference'|'source_id'|'logistics_service_name'|'shipping_address'|'items'>,round=1){
 let lines:Record<string,unknown>[];
 if(Array.isArray(job.items)&&job.items.length){
  if(job.items.reduce((n,i)=>n+Number(i.quantity),0)!==Number(job.quantity))throw Error(`Pozycje zamówienia ${job.store_order_id} nie sumują się do jego ilości`);
  lines=job.items.map(i=>{const sourceId=Number(i.source_id);if(!Number.isInteger(sourceId)||sourceId<=0)throw Error(`Pozycja zamówienia ${job.store_order_id} nie ma źródła AliExpress`);
   return {localProductId:job.product_id,quantity:normalizeQuantity(i.quantity),sourcePreference:'FORCE_SOURCE',sourceId};});
 }else{
  const sourceId=job.source_id==null?undefined:Number(job.source_id);
  const line:Record<string,unknown>={localProductId:job.product_id,quantity:normalizeQuantity(job.quantity),sourcePreference:job.source_preference||'ALLOW_BACKUP'};
  if(sourceId!==undefined&&Number.isInteger(sourceId)&&sourceId>0)line.sourceId=sourceId;
  lines=[line];
 }
 return {externalOrderId:externalOrderId(job.store_order_id,round),idempotencyKey:supplierIdempotencyKey(job.store_order_id,round),shippingAddress:job.shipping_address,lines,...(job.logistics_service_name?{logisticsServiceName:job.logistics_service_name}:{})};
}
/** Pozycje zamówienia do realizacji (claim_store_fulfillment_jobs_v2 zwraca tylko kolumny jednej pozycji). */
async function withItems(job:ClaimedJob):Promise<ClaimedJob>{
 if(job.items!==undefined)return job;
 const items=(await baza().query('SELECT items FROM store_orders WHERE id=$1',[job.store_order_id])).rows[0]?.items;
 return {...job,items:Array.isArray(items)&&items.length?items:null};
}
const clamp=(v:unknown,fallback:number,min:number,max:number)=>{const n=Number(v);return Number.isInteger(n)?Math.min(Math.max(n,min),max):fallback;};
const bffTimeoutMs=()=>clamp(env('ALIEXPRESS_BFF_TIMEOUT_MS'),15000,1000,60000);
export async function failJob(job:ClaimedJob,request:Record<string,unknown>,category:FailureCategory,message:string,response:unknown,retrySeconds:number):Promise<JobResult>{
 const status=(await baza().query('SELECT fail_store_fulfillment_job($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) AS status',[job.job_id,job.processing_token,category,message,json(request),json(response),retrySeconds])).rows[0]?.status;
 if(!status)throw Error(`Fulfillment lease was lost for job ${job.job_id}`);
 return {jobId:job.job_id,storeOrderId:job.store_order_id,ok:false,status:String(status),error:message};
}
// Zakup u dostawcy wyłącznie dla płatności live w sklepie live z realizacją automatyczną.
// Kolejka (claim) już to filtruje; tu sprawdzamy ponownie tuż przed wywołaniem, bo sklep mógł przejść na „manual”.
async function supplierPurchaseAllowed(orderId:string){
 const row=(await baza().query(`SELECT s.payment_mode,s.fulfillment_mode,bool_or(p.livemode IS TRUE AND p.provider='stripe' AND p.status IN ('paid','partially_refunded')) AS live_paid
  FROM store_orders o JOIN stores s ON s.id=o.store_id LEFT JOIN store_payments p ON p.store_order_id=o.id WHERE o.id=$1 GROUP BY s.payment_mode,s.fulfillment_mode`,[orderId])).rows[0];
 return row?.payment_mode==='live'&&row.fulfillment_mode==='auto'&&row.live_paid===true;
}
// Adres e-mail u dostawcy.
// Dostawca i jego przewoźnicy dostają adres przekazania zamówienia na domenie sklepu (paczka-<zamówienie>@domena), nie adres
// klienta: ich maile lądują w Poczcie przy zamówieniu, a klient dostaje od nas maile w szablonie sklepu. Telefon zostaje prawdziwy
// — przewoźnik ostatniej mili potrzebuje go do SMS-a i kontaktu z kurierem. Sklep bez własnej poczty: bez adresu (pole opcjonalne
// w BFF i exchange). Ponowienie zadania, które już raz wysłało adres, wysyła ten sam — dostawca liczy z niego odcisk zamówienia.
async function supplierAddress(job:ClaimedJob):Promise<ShippingAddress>{
 const row=(await baza().query(`SELECT j.request_payload->'shippingAddress'->>'email' AS sent,s.contact_email,s.mail_domain_verified
  FROM store_fulfillment_jobs j JOIN store_orders o ON o.id=j.store_order_id JOIN stores s ON s.id=o.store_id WHERE j.id=$1`,[job.job_id])).rows[0];
 const {email:_customer,...address}=job.shipping_address??({} as ShippingAddress);
 const domain=row?.mail_domain_verified&&row.contact_email?String(row.contact_email).split('@')[1]:null;
 const email=job.attempt_count>1&&row?.sent?row.sent:domain?relayAddress(job.store_order_id,domain):null;
 return email?{...address,email}:address;
}
const supplierRound=async(jobId:string)=>Number((await baza().query('SELECT supplier_round FROM store_fulfillment_jobs WHERE id=$1',[jobId])).rows[0]?.supplier_round)||1;
export async function processFulfillmentJob(claimed:ClaimedJob,retrySeconds:number,correlation:string,fetchImpl:typeof fetch=fetch):Promise<JobResult>{
 const loaded=await withItems(claimed),job={...loaded,shipping_address:await supplierAddress(loaded)},payload=fulfillmentPayload(job,await supplierRound(loaded.job_id));
 const saved=await baza().query("UPDATE store_fulfillment_jobs SET request_payload=$3::jsonb WHERE id=$1 AND processing_token=$2 AND status='processing' RETURNING id",[job.job_id,job.processing_token,json(payload)]);
 if(!saved.rowCount)throw Error(`Fulfillment lease was lost for job ${job.job_id}`);
 // Wcześniejsza próba mogła już dotrzeć do dostawcy (porzucona dzierżawa): wtedy wynik jest nieznany i wymaga uzgodnienia.
 if(!await supplierPurchaseAllowed(job.store_order_id))return failJob(job,payload,job.attempt_count>1?'RECONCILIATION_REQUIRED':'MANUAL_ACTION','Zamówienie testowe albo sklep z realizacją ręczną — bez zakupu u dostawcy.',null,retrySeconds);
 if((await baza().query('SELECT store_order_financially_clear($1) AS ok',[job.store_order_id])).rows[0]?.ok!==true)
  return failJob(job,payload,'RETRY','Realizacja wstrzymana do uzgodnienia płatności, zwrotu lub sporu.',null,retrySeconds);
 // Zakup u dostawcy SKU potwierdzonego jako niedostępny (zapisany odczyt, bez wywołań AliExpress): decyzja człowieka — inna oferta
 // albo zwrot. Wcześniejsza próba mogła dotrzeć do dostawcy, więc wtedy uzgodnienie jak wyżej.
 // Koszyk: sprawdzamy SKU każdego koloru; jeden niedostępny kolor wstrzymuje całe zamówienie (jedno zamówienie u dostawcy).
 let unavailable:string|null=null;
 for(const source of job.items?.length?[...new Set(job.items.map(i=>i.source_id))]:[job.source_id]){unavailable=await orderOfferUnavailable(job.store_order_id,source);if(unavailable)break;}
 if(unavailable)return failJob(job,payload,job.attempt_count>1?'RECONCILIATION_REQUIRED':'MANUAL_ACTION',`Oferta AliExpress niedostępna: ${unavailable} Zamówienie nie poszło do AliExpress — wybierz inną ofertę albo zwróć płatność.`,null,retrySeconds);
 let bff;try{bff=aliexpressBffConfig();}catch(e){return failJob(job,payload,'RETRY',e instanceof Error?e.message:String(e),null,retrySeconds);}
 let response:Response;
 try{response=await fetchImpl(`${bff.base}/bff/aliexpress/orders`,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':payload.idempotencyKey,'X-Correlation-ID':correlation,Authorization:bff.authorization},body:JSON.stringify(payload),signal:AbortSignal.timeout(bffTimeoutMs())});}
 catch(e){return failJob(job,payload,'RETRY',e instanceof Error?e.message:String(e),null,retrySeconds);}
 const text=await response.text();let parsed:unknown=text;try{parsed=text?JSON.parse(text):null;}catch{/* surowa odpowiedź zostaje do uzgodnienia */}
 if(!response.ok)return failJob(job,payload,classifyBffFailure(response.status),`BFF ${response.status}: ${text.slice(0,1000)}`,parsed,retrySeconds);
 const aliExpressOrderId=extractAliExpressOrderId(parsed);
 if(!aliExpressOrderId)return failJob(job,payload,'RECONCILIATION_REQUIRED','BFF accepted fulfillment but did not return aliExpressOrderId',parsed,retrySeconds);
 const done=(await baza().query('SELECT complete_store_fulfillment_job($1,$2,$3,$4::jsonb,$5::jsonb) AS ok',[job.job_id,job.processing_token,aliExpressOrderId,json(payload),json(parsed)])).rows[0]?.ok;
 if(done!==true)throw Error(`Fulfillment lease was lost for job ${job.job_id}`);
 return {jobId:job.job_id,storeOrderId:job.store_order_id,ok:true,status:'succeeded',aliExpressOrderId};
}
const isTestFixture=(m:unknown)=>Boolean(m&&typeof m==='object'&&!Array.isArray(m)&&(m as Record<string,unknown>).testFixture===true);
async function processJob(claimed:ClaimedJob,retrySeconds:number,correlation:string,fetchImpl:typeof fetch):Promise<JobResult>{
 const order=(await baza().query('SELECT metadata,items FROM store_orders WHERE id=$1',[claimed.store_order_id])).rows[0];
 const job:ClaimedJob={...claimed,items:Array.isArray(order?.items)&&order.items.length?order.items:null};
 if(isTestFixture(order?.metadata)){
  // Zamówienie testowe (testFixture) kończy się symulacją, bez BFF i AliExpress.
  const done=(await baza().query('SELECT complete_simulated_store_fulfillment_job($1,$2,$3::jsonb,$4::jsonb) AS ok',[job.job_id,job.processing_token,json(fulfillmentPayload(job)),json({status:'SIMULATED_FULFILLMENT_SUCCESS',simulated:true,message:'Test fixture completed without calling BFF or AliExpress'})])).rows[0]?.ok;
  if(done!==true)throw Error(`Simulation lease was lost for job ${job.job_id}`);
  logFlow('info','fulfillment.job.simulation_completed',correlation,{jobId:job.job_id,storeOrderId:job.store_order_id});
  return {jobId:job.job_id,storeOrderId:job.store_order_id,ok:true,status:'simulated_succeeded'};
 }
 const result=await processFulfillmentJob(job,retrySeconds,correlation,fetchImpl);
 logFlow(result.ok?'info':'warn',result.ok?'fulfillment.job.completed':'fulfillment.job.failed',correlation,{jobId:job.job_id,storeOrderId:job.store_order_id,status:result.status,aliExpressOrderId:result.aliExpressOrderId,attemptCount:job.attempt_count,maxAttempts:job.max_attempts});
 return result;
}
export async function processFulfillmentOutbox({limit=10,leaseSeconds=600,retrySeconds=900,correlation='commerce-worker',fetchImpl=fetch}:{limit?:number;leaseSeconds?:number;retrySeconds?:number;correlation?:string;fetchImpl?:typeof fetch}={}){
 // Bez konfiguracji BFF nic nie pobieramy: każde pobranie zużywałoby próbę i po 12 kończyło opłacone zamówienie w dead_letter.
 try{aliexpressBffConfig();}catch(e){return {claimed:0,successCount:0,failedCount:0,results:[] as JobResult[],error:e instanceof Error?e.message:String(e)};}
 // Dzierżawa zawsze dłuższa o 30 s od limitu czasu BFF: drugi worker nie przejmie zadania w trakcie zakupu.
 const lease=Math.max(clamp(leaseSeconds,600,90,3600),Math.ceil(bffTimeoutMs()/1000)+30);
 const jobs:ClaimedJob[]=(await baza().query('SELECT * FROM claim_store_fulfillment_jobs_v2($1,$2)',[clamp(limit,10,1,25),lease])).rows;
 const results:JobResult[]=[];
 for(const job of jobs){
  try{results.push(await processJob(job,clamp(retrySeconds,900,10,86400),correlation,fetchImpl));}
  catch(e){const s=safeError(e,'FULFILLMENT_JOB_UNHANDLED');logFlow('error','fulfillment.job.unhandled',correlation,{jobId:job.job_id,storeOrderId:job.store_order_id,errorCode:s.code,errorType:s.type,error:s.message});
   results.push({jobId:job.job_id,storeOrderId:job.store_order_id,ok:false,status:'lease_pending_recovery',error:s.message});}
 }
 const successCount=results.filter(r=>r.ok).length;
 if(jobs.length)logFlow('info','fulfillment.worker.completed',correlation,{claimedCount:jobs.length,successCount,failedCount:jobs.length-successCount});
 return {claimed:jobs.length,successCount,failedCount:jobs.length-successCount,results};
}

// ── Ręczna obsługa: lista zadań produktu, poprawa adresu po odrzuceniu przez dostawcę, uzgodnienie niepewnego zakupu ──
export async function listFulfillmentJobs(productId:string){
 if(!UUID.test(productId))throw new CommerceError('productId must be a UUID',400);
 return (await baza().query(`SELECT j.id AS "jobId",j.store_order_id AS "storeOrderId",j.status,j.attempt_count AS "attemptCount",j.max_attempts AS "maxAttempts",j.error_message AS "errorMessage",
  j.response_payload AS "responsePayload",j.correction_count AS "correctionCount",j.last_corrected_at AS "lastCorrectedAt",j.created_at AS "createdAt",j.updated_at AS "updatedAt",
  jsonb_build_object('id',o.id,'product_id',o.product_id,'status',o.status,'paid_at',o.paid_at,'customer_name',o.customer_name,'customer_phone',o.customer_phone,'customer_email',o.customer_email,
   'shipping_address',o.shipping_address,'quantity',o.quantity,'items',o.items,'stripe_checkout_session_id',o.stripe_checkout_session_id,'aliexpress_order_id',o.aliexpress_order_id,'last_error',o.last_error,'updated_at',o.updated_at,
   'payment_mode',s.payment_mode,'fulfillment_mode',s.fulfillment_mode) AS "order"
  FROM store_fulfillment_jobs j JOIN store_orders o ON o.id=j.store_order_id JOIN stores s ON s.id=o.store_id WHERE o.product_id=$1 ORDER BY j.created_at DESC`,[productId])).rows;
}
export function normalizeAddress(value:unknown):Required<Pick<ShippingAddress,'fullName'|'phoneNumber'|'email'|'countryIsoCode'|'city'|'addressLine1'|'zipCode'>>&ShippingAddress{
 const input=value&&typeof value==='object'?value as Record<string,unknown>:{},text=(k:string)=>String(input[k]??'').trim();
 const a={fullName:text('fullName'),phoneNumber:text('phoneNumber'),email:text('email').toLowerCase(),countryIsoCode:text('countryIsoCode').toUpperCase(),province:text('province')||undefined,city:text('city'),...withBuildingInLine1(text('addressLine1'),text('addressLine2')),zipCode:text('zipCode')};
 for(const k of ['fullName','phoneNumber','email','countryIsoCode','city','addressLine1','zipCode'] as const)if(!a[k])throw new CommerceError(`shippingAddress.${k} is required`);
 if(!/^[A-Z]{2}$/.test(a.countryIsoCode))throw new CommerceError('shippingAddress.countryIsoCode must be an ISO-3166 alpha-2 code');
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email))throw new CommerceError('shippingAddress.email must be a valid email address');
 if(a.countryIsoCode==='PL'&&!/^\d{2}-\d{3}$/.test(a.zipCode))throw new CommerceError('shippingAddress.zipCode must use NN-NNN format for Poland');
 return a;
}
export async function correctFulfillmentAddress(jobId:string,address:unknown){
 if(!UUID.test(jobId))throw new CommerceError('jobId must be a UUID');
 const result=(await baza().query('SELECT * FROM correct_store_fulfillment_address($1,$2::jsonb,NULL)',[jobId,json(normalizeAddress(address))])).rows[0];
 logFlow('info','fulfillment.manual_address_corrected','operator',{jobId});return {ok:true,result};
}
export async function reconcileFulfillmentJob(jobId:string,aliExpressOrderId:unknown,note:unknown){
 if(!UUID.test(jobId))throw new CommerceError('jobId must be a UUID');
 const ali=String(aliExpressOrderId??'').trim();if(!/^[A-Za-z0-9._:-]{3,128}$/.test(ali))throw new CommerceError('aliExpressOrderId must contain 3-128 safe identifier characters');
 const operatorNote=String(note??'').trim();if(!operatorNote||operatorNote.length>2000)throw new CommerceError('operatorNote is required and must not exceed 2000 characters');
 const ok=(await baza().query('SELECT reconcile_store_fulfillment_job($1,$2,$3,NULL) AS ok',[jobId,ali,operatorNote])).rows[0]?.ok;
 logFlow('info','fulfillment.manually_reconciled','operator',{jobId,aliExpressOrderId:ali});return {ok:ok===true,jobId,aliExpressOrderId:ali};
}
// Mapowanie produktu na SKU AliExpress w BFF (kreator: akcja fulfillment).
export async function mapAliExpressProduct(localProductId:string,mapping:{aliExpressProductId:string;aliExpressSkuId:string}){
 const r=await aliexpressBff('/bff/aliexpress/product-mappings',{body:{localProductId,...mapping}});
 if(!r.ok)throw new CommerceError(`Serwer AliExpress: ${r.data?.message??`HTTP ${r.status}`}`);
 return r.data;
}
