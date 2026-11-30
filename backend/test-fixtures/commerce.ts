import {createHmac,randomUUID} from 'node:crypto';
import {baza,initDb} from '../db';
// Wspólne atrapy testów sprzedaży: baza testowa ze schematem, udawane Stripe/BFF/Resend/NBP przez stub fetch.
export const COMMERCE_TABLES_TO_RESET='meta_campaign_additions,store_price_history,store_logs,store_order_sync_runs,store_order_tracking_events,store_order_status_history,store_order_email_decisions,store_order_email_deliveries,store_stripe_balance_entries,store_financial_adjustments,store_financial_history,store_financial_state,store_fulfillment_reconciliations,store_fulfillment_corrections,store_fulfillment_jobs,stripe_webhook_deliveries,store_payment_events,store_payments,store_orders,autonomous_store_builds,autonomous_product_map,stores,commerce_products,commerce_brands,meta_insight_rows,meta_insight_days,meta_insight_sync';
export async function commerceDb(){process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();}
export async function resetCommerce(){await baza().query(`TRUNCATE ${COMMERCE_TABLES_TO_RESET} RESTART IDENTITY CASCADE`);}
export const rows=async(table:string,order='id')=>(await baza().query(`SELECT * FROM ${table} ORDER BY ${order}`)).rows;
export const one=async(sql:string,args:unknown[]=[])=>(await baza().query(sql,args)).rows[0];
export const LIVE_KEY='sk_live_fixture_never_real',TEST_KEY='sk_test_fixture',LIVE_WEBHOOK='whsec_live_fixture',TEST_WEBHOOK='whsec_test_fixture',BFF='https://bff.fixture.test';
export function commerceEnv(vi:{stubEnv:(k:string,v:string)=>unknown}){
 for(const [k,v] of Object.entries({STRIPE_SECRET_KEY:LIVE_KEY,STRIPE_TEST_SECRET_KEY:TEST_KEY,STRIPE_WEBHOOK_SECRET:LIVE_WEBHOOK,STRIPE_TEST_WEBHOOK_SECRET:TEST_WEBHOOK,ALIEXPRESS_BFF_URL:BFF,ALIEXPRESS_BFF_AUTH_TOKEN:'bff-token',META_BFF_URL:BFF,META_BFF_AUTH_TOKEN:'meta-token',RESEND_API_KEY:'re_fixture',STORE_RESEND_API_KEY:'re_store_fixture',TRANSACTIONAL_EMAIL_DOMAIN:'mail.fixture.test',STORE_SHOP_ORIGIN:'https://shops.fixture.test',STORE_BUILDER_SERVICE_KEY:'builder-service-key-at-least-32-characters-long',STORE_BUILDER_TEST_EMAIL:'delivered@resend.dev'}))vi.stubEnv(k,v);
}
export type Store={storeId:string;productId:string;brandId:string};
export async function seedStore(o:{payment_mode?:'live'|'test';fulfillment_mode?:'auto'|'manual';live_url?:string|null;shipping_cost_source?:'fixed'|'quote';manual_shipping_amount?:number;price?:number;cogs?:number;currency?:string;contact_email?:string|null;mail_domain_verified?:boolean;brand?:string;logo_url?:string|null;meta_konto_id?:string|null;autonomous_build_id?:string|null;autonomous_offer?:unknown}={}):Promise<Store>{
 const brandId=randomUUID(),productId=randomUUID(),storeId=randomUUID();
 await baza().query('INSERT INTO commerce_brands(id,name,logo_url) VALUES($1,$2,$3)',[brandId,o.brand??'Bublo Shop',o.logo_url??null]);
 await baza().query('INSERT INTO commerce_products(id,name,ad_name,price,price_currency,cogs,cogs_currency,thumbnail_url) VALUES($1,$2,$3,$4,$5,$6,$5,$7)',[productId,'Pianka','Pianka do kanapy',o.price??87.99,(o.currency??'pln').toUpperCase(),o.cogs??20,'https://cdn.fixture.test/p.jpg']);
 await baza().query(`INSERT INTO stores(id,product_id,my_brand_id,payment_mode,fulfillment_mode,live_url,shipping_cost_source,manual_shipping_amount,contact_email,mail_domain_verified,meta_konto_id,autonomous_build_id,autonomous_offer,status)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,'complete')`,[storeId,productId,brandId,o.payment_mode??'live',o.fulfillment_mode??'auto',o.live_url===undefined?'https://bubloshop.example':o.live_url,o.shipping_cost_source??'fixed',o.manual_shipping_amount??0,o.contact_email??null,o.mail_domain_verified??false,o.meta_konto_id??null,o.autonomous_build_id??null,o.autonomous_offer===undefined?null:JSON.stringify(o.autonomous_offer)]);
 return {storeId,productId,brandId};
}
// Zamówienie po checkoucie (sesja Stripe przypisana, bez płatności).
export async function seedOrder(s:Store,o:{status?:string;amount?:number;quantity?:number;currency?:string;session?:string;metadata?:Record<string,unknown>;minimum?:number}={}){
 const id=randomUUID(),session=o.session??'cs_'+id.replaceAll('-',''),q=o.quantity??1,amount=o.amount??1000;
 await baza().query(`INSERT INTO store_orders(id,store_id,product_id,quantity,status,currency,unit_amount,total_amount,stripe_checkout_session_id,checkout_idempotency_key,metadata,product_cost_amount,minimum_charge_amount)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$12)`,[id,s.storeId,s.productId,q,o.status??'checkout_created',o.currency??'pln',amount,amount*q,session,'key-'+id,JSON.stringify(o.metadata??{}),o.minimum??0]);
 return {orderId:id,session};
}
// Opłacone zamówienie z płatnością Stripe (trigger zakłada stan finansowy do uzgodnienia).
export async function seedPayment(s:Store,o:{livemode?:boolean|null;currency?:string;amount?:number;status?:string;paidAt?:string;shipping?:unknown;orderStatus?:string}={}){
 const {orderId,session}=await seedOrder(s,{status:o.orderStatus??'payment_succeeded',currency:o.currency,amount:o.amount});
 const id=randomUUID(),pi='pi_'+id.replaceAll('-',''),charge='ch_'+id.replaceAll('-','');
 await baza().query("UPDATE store_orders SET paid_at=$2,stripe_payment_intent_id=$3,shipping_address=$4::jsonb WHERE id=$1",[orderId,o.paidAt??'2026-09-08T10:00:00Z',pi,JSON.stringify(o.shipping===undefined?{fullName:'Jan Test',phoneNumber:'+48500100200',email:'buyer@example.test',countryIsoCode:'PL',city:'Gdańsk',addressLine1:'Długa 1',zipCode:'80-001'}:o.shipping)]);
 await baza().query("INSERT INTO store_payments(id,store_order_id,provider,provider_session_id,provider_payment_intent_id,status,amount,currency,raw_event) VALUES($1,$2,'stripe',$3,$4,$5,$6,$7,$8::jsonb)",
  [id,orderId,session,pi,o.status??'paid',o.amount??1000,o.currency??'pln',JSON.stringify(o.livemode===null?{fixture:true}:{event:{livemode:o.livemode??true}})]);
 return {id,order:orderId,pi,charge,currency:o.currency??'pln',session};
}
export function stripeSignature(payload:string,secret:string,ts=Math.floor(Date.now()/1000)){return `t=${ts},v1=${createHmac('sha256',secret).update(`${ts}.${payload}`).digest('hex')}`;}
type Call={url:string;method:string;headers:Record<string,string>;body:string|null;form:URLSearchParams|null};
type Handler=(call:Call)=>Response|Promise<Response>|undefined|Promise<Response|undefined>;
// Stub fetch: każde wywołanie trafia do pierwszej pasującej obsługi; nieobsłużone oblewa test (żadnej prawdziwej sieci).
export function routeFetch(handlers:Record<string,Handler>){
 const calls:Call[]=[];
 const fetchImpl=async(input:any,init:any={})=>{
  const url=String(input instanceof Request?input.url:input),headers:Record<string,string>={};
  new Headers(init.headers??{}).forEach((v,k)=>{headers[k]=v;});
  const body=init.body==null?null:init.body instanceof URLSearchParams?init.body.toString():String(init.body);
  const call:Call={url,method:init.method??'GET',headers,body,form:headers['content-type']?.includes('x-www-form-urlencoded')&&body!==null?new URLSearchParams(body):null};
  calls.push(call);
  for(const [prefix,h] of Object.entries(handlers))if(url.startsWith(prefix)){const r=await h(call);if(r)return r;}
  throw Error('Nieobsłużone wywołanie sieci w teście: '+call.method+' '+url);
 };
 return {fetch:fetchImpl as typeof fetch,calls};
}
// Udawane Stripe: sesje Checkout, Product/Price (z wyszukiwaniem po metadanych i 24-godzinnym oknem idempotencji), odczyty finansowe.
export function fakeStripe(){
 const state={sessions:new Map<string,any>(),products:[] as any[],prices:[] as any[],idempotency:new Map<string,any>(),searchLag:false,reads:undefined as undefined|((path:string)=>unknown|Promise<unknown>),created:[] as string[],updated:[] as string[],priceUpdates:[] as string[],keys:[] as string[]};
 let n=0;const id=(p:string)=>`${p}_${(++n).toString().padStart(6,'0')}`;
 const handler:Handler=call=>{
  const u=new URL(call.url),path=u.pathname.replace(/^\/v1\//,''),key=call.headers['authorization']?.replace('Bearer ','')??'';state.keys.push(key);
  const mode=key.startsWith('sk_test_')?'test':'live',idem=call.headers['idempotency-key'];
  const remember=(make:()=>any)=>{const k=`${mode}:${idem}`;if(idem&&state.idempotency.has(k))return Response.json(state.idempotency.get(k));const v=make();if(idem)state.idempotency.set(k,v);return Response.json(v);};
  if(call.method==='POST'&&path==='checkout/sessions')return remember(()=>{const s={id:id(`cs_${mode}`),url:`https://checkout.stripe.com/c/pay/${n}`,livemode:mode==='live',form:Object.fromEntries(call.form!)};state.sessions.set(s.id,{...s});state.created.push('session');return s;});
  if(call.method==='GET'&&path.startsWith('checkout/sessions/')){const s=state.sessions.get(decodeURIComponent(path.split('/')[2]));return s?Response.json(s):Response.json({error:{message:'No such checkout.session'}},{status:404});}
  if(call.method==='GET'&&path==='products/search'){
   const m=/metadata\['store_build_id'\]:'([^']+)'/.exec(u.searchParams.get('query')??'');
   return Response.json({object:'search_result',data:state.searchLag?[]:state.products.filter(p=>p.mode===mode&&p.metadata.store_build_id===m?.[1]),has_more:false});
  }
  if(call.method==='POST'&&path==='products')return remember(()=>{const p={id:id('prod'),object:'product',active:true,created:n,mode,name:call.form!.get('name'),metadata:{store_build_id:call.form!.get('metadata[store_build_id]')}};state.products.push(p);state.created.push('product');return p;});
  // Zmiana produktu (nazwa sklepu rynku, zdjęcie przy publikacji): ten sam produkt, nowe pola.
  if(call.method==='POST'&&/^products\/[^/]+$/.test(path)){const p=state.products.find(x=>x.id===decodeURIComponent(path.split('/')[1])&&x.mode===mode);if(!p)return Response.json({error:{message:'No such product'}},{status:404});
   const name=call.form!.get('name');if(name!==null)p.name=name;state.updated.push(`${mode}:${p.id}:${name??''}`);return Response.json(p);}
  if(call.method==='GET'&&path==='prices')return Response.json({object:'list',data:state.prices.filter(p=>p.mode===mode&&p.product===u.searchParams.get('product')&&p.active),has_more:false});
  if(call.method==='POST'&&path==='prices')return remember(()=>{const p={id:id('price'),object:'price',active:true,mode,type:'one_time',product:call.form!.get('product'),unit_amount:Number(call.form!.get('unit_amount')),currency:call.form!.get('currency'),metadata:{store_build_id:call.form!.get('metadata[store_build_id]'),...(call.form!.get('metadata[plan]')?{plan:call.form!.get('metadata[plan]')}:{})}};state.prices.push(p);state.created.push('price');return p;});
  // Zmiana Price (wyłączenie Price'u planu, który przegrał): active=false.
  if(call.method==='POST'&&/^prices\/[^/]+$/.test(path)){const p=state.prices.find(x=>x.id===decodeURIComponent(path.split('/')[1])&&x.mode===mode);if(!p)return Response.json({error:{message:'No such price'}},{status:404});
   const active=call.form!.get('active'),plan=call.form!.get('metadata[plan]');if(active!==null)p.active=active==='true';
   if(plan!==null){if(plan)p.metadata.plan=plan;else delete p.metadata.plan;}
   state.priceUpdates.push(`${mode}:${p.id}:${active!==null?`active=${active}`:`plan=${plan??''}`}`);return Response.json(p);}
  if(call.method==='GET'&&state.reads)return (async()=>{const v=await state.reads!('/v1/'+path+u.search);return v===undefined?undefined:v instanceof Response?v:Response.json(v);})();
  return undefined;
 };
 return {state,handler,expireIdempotency:()=>state.idempotency.clear()};
}
// Odczyty Stripe dla księgi finansowej jednej płatności (zwrot/spór w zadanym stanie).
export function financialReads(p:{id:string;pi:string;charge:string;currency:string},o:{refundStatus?:string;disputeStatus?:string;refundAmount?:number;disputeAmount?:number;balanceCurrency?:string;dueBy?:number|null;reason?:string;refundPrefix?:string}={}){
 const tag=p.id.replaceAll('-',''),refundAmount=o.refundAmount??300,disputeAmount=o.disputeAmount??300;
 const refunds=o.refundStatus?[{object:'refund',id:(o.refundPrefix??'re_')+tag,charge:p.charge,payment_intent:p.pi,amount:refundAmount,currency:p.currency,status:o.refundStatus,created:1788861600,balance_transaction:o.refundStatus==='succeeded'?'txn_refund_'+tag:null}]:[];
 const disputes=o.disputeStatus?[{object:'dispute',id:'du_'+tag,charge:p.charge,payment_intent:p.pi,amount:disputeAmount,currency:p.currency,status:o.disputeStatus,created:1788861600,
  balance_transactions:['needs_response','under_review','lost','won'].includes(o.disputeStatus)?[{id:'txn_dispute_'+tag},...(o.disputeStatus==='won'?[{id:'txn_reinstated_'+tag}]:[])]:[],
  evidence_details:{due_by:o.dueBy??null},reason:o.reason??'product_not_received'}]:[];
 return async(path:string):Promise<unknown>=>{
  if(path.startsWith('/v1/payment_intents/'))return {id:p.pi,status:'succeeded',latest_charge:p.charge};
  if(path.startsWith('/v1/charges/'))return {object:'charge',id:p.charge,payment_intent:p.pi,amount:1000,amount_captured:1000,currency:p.currency,paid:true,captured:true,status:'succeeded',disputed:Boolean(o.disputeStatus),amount_refunded:o.refundStatus==='succeeded'?refundAmount:0,balance_transaction:'txn_charge_'+tag};
  if(path.startsWith('/v1/refunds?'))return {object:'list',data:refunds,has_more:false};
  if(path.startsWith('/v1/disputes?'))return {object:'list',data:disputes,has_more:false};
  if(path.startsWith('/v1/refunds/'))return refunds[0];
  if(path.startsWith('/v1/disputes/'))return disputes[0];
  if(path.startsWith('/v1/balance_transactions/')){
   const id=path.split('/').at(-1)!,amount=id.includes('reinstated')?disputeAmount:id.includes('refund')?-refundAmount:id.includes('dispute')?-disputeAmount:1000,fee=id.includes('charge')?42:0;
   return {object:'balance_transaction',id,amount,fee,net:amount-fee,currency:o.balanceCurrency??p.currency,status:'available',created:1788861600,source:p.charge};
  }
  throw Error('Unexpected API '+path);
 };
}
