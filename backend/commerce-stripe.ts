import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
// Wspólne klocki sprzedaży: tryb live/test, klucze Stripe, podpis webhooka, odczyty API i obiekty Product/Price kreatora.
export type Mode='live'|'test';
export class CommerceError extends Error{constructor(message:string,readonly status=422,readonly code?:string){super(message);}}
export const env=(name:string)=>process.env[name]?.trim()||undefined;
export const json=(value:unknown)=>value===undefined||value===null?null:JSON.stringify(value);
export const modeOf=(livemode:boolean|null|undefined):Mode=>livemode===false?'test':'live';
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Klucz zawsze z trybu obiektu (zdarzenia, sklepu, płatności). Prefiks pilnuje, żeby test nigdy nie dostał klucza live i odwrotnie.
export function stripeKey(mode:Mode){
 const key=env(mode==='test'?'STRIPE_TEST_SECRET_KEY':'STRIPE_SECRET_KEY');
 if(!key||!(mode==='test'?/^(sk|rk)_test_/.test(key):/^(sk|rk)_live_/.test(key)))throw new CommerceError(`Stripe ${mode} nie jest skonfigurowany`,500,'STRIPE_SECRET_KEY_MISSING');
 return key;
}
export const webhookSecret=(mode:Mode)=>env(mode==='test'?'STRIPE_TEST_WEBHOOK_SECRET':'STRIPE_WEBHOOK_SECRET');
export function boundedMs(value:string|undefined,fallback:number,min=1000,max=30000){const n=Number(value);return Number.isFinite(n)?Math.min(Math.max(n,min),max):fallback;}
async function body(response:Response){const text=await response.text();try{return text?JSON.parse(text):null;}catch{return {raw:text.slice(0,1000)};}}
export class StripeError extends Error{constructor(message:string,readonly status:number,readonly body:any){super(message);}}
export async function stripeApi(mode:Mode,path:string,init:{method?:string;form?:Record<string,string>|URLSearchParams;idempotencyKey?:string;timeoutMs?:number}={}){
 const headers:Record<string,string>={Authorization:`Bearer ${stripeKey(mode)}`};
 if(init.form)headers['Content-Type']='application/x-www-form-urlencoded';
 if(init.idempotencyKey)headers['Idempotency-Key']=init.idempotencyKey;
 const r=await fetch('https://api.stripe.com/v1/'+path.replace(/^\/?(v1\/)?/,''),{method:init.method??(init.form?'POST':'GET'),headers,...(init.form?{body:init.form instanceof URLSearchParams?init.form:new URLSearchParams(init.form)}:{}),signal:AbortSignal.timeout(init.timeoutMs??boundedMs(env('STRIPE_API_TIMEOUT_MS'),10000))});
 const data=await body(r);
 if(!r.ok)throw new StripeError(`Stripe ${mode} (${r.status}): ${typeof data?.error?.message==='string'?data.error.message:data?.error?.code||'unknown Stripe error'}`,r.status,data);
 return data;
}
// Odczyt finansowy: tylko obiekty potrzebne do księgi, nic, co zmienia stan konta.
export type StripeRead=(path:string)=>Promise<unknown>;
export const stripeReader=(mode:Mode):StripeRead=>async path=>{
 if(!/^\/v1\/(charges|payment_intents|refunds|disputes|balance_transactions)(\/|\?)/.test(path))throw Error('Invalid Stripe read path');
 const r=await fetch('https://api.stripe.com'+path,{headers:{Authorization:`Bearer ${stripeKey(mode)}`},signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error(`Stripe read failed (HTTP ${r.status})`);
 return r.json();
};

// ── Podpis webhooka (tolerancja czasu, wiele v1, porównanie w stałym czasie) ──
export function verifyStripeSignature(payload:string,header:string|null,secret:string,options:{nowSeconds?:number;toleranceSeconds?:number}={}){
 if(!header)throw Error('missing stripe-signature header');
 const parts=header.split(',').map(part=>{const i=part.indexOf('=');return i<0?[part.trim(),'']:[part.slice(0,i).trim(),part.slice(i+1).trim()];});
 const timestamp=parts.find(([k])=>k==='t')?.[1],signatures=parts.filter(([k])=>k==='v1').map(([,v])=>v).filter(Boolean);
 if(!timestamp||!signatures.length)throw Error('invalid stripe-signature header');
 const ts=Number(timestamp),configured=options.toleranceSeconds??300,tolerance=Number.isFinite(configured)&&configured>=0?configured:300,now=options.nowSeconds??Date.now()/1000;
 if(!Number.isFinite(ts)||!Number.isFinite(now)||Math.abs(now-ts)>tolerance)throw Error('stripe webhook timestamp outside tolerance');
 const digest=createHmac('sha256',secret).update(`${timestamp}.${payload}`).digest('hex');
 if(!signatures.some(c=>c.length===digest.length&&timingSafeEqual(Buffer.from(c),Buffer.from(digest))))throw Error('invalid stripe webhook signature');
 return ts;
}
export const sha256Hex=(value:string)=>createHash('sha256').update(value).digest('hex');
export function deliveryReceipt(raw:string,parsed:unknown,signatureTimestamp:number,correlationId:string,headers:Headers){
 const event=parsed&&typeof parsed==='object'?parsed as {id?:unknown;type?:unknown}:null;
 return {provider:'stripe',provider_event_id:typeof event?.id==='string'?event.id:null,event_type:typeof event?.type==='string'?event.type:null,
  correlation_id:correlationId,signature_timestamp:signatureTimestamp,payload_sha256:sha256Hex(raw),raw_payload:raw,
  parsed_payload:parsed&&typeof parsed==='object'?parsed:null,
  // Nagłówek podpisu, autoryzacja i sekrety nigdy nie trafiają do dziennika.
  request_metadata:{contentType:headers.get('content-type'),contentLength:headers.get('content-length'),stripeVersion:headers.get('stripe-version'),userAgent:headers.get('user-agent')},
  delivery_status:'received'};
}

// ── Korelacja i odpowiedzi jak w starych funkcjach (X-Correlation-ID w nagłówku i treści) ──
export const CORRELATION_ID_HEADER='X-Correlation-ID';
export function correlationId(req:Request){const v=req.headers.get(CORRELATION_ID_HEADER)?.trim()??'';return /^[A-Za-z0-9._:-]{8,128}$/.test(v)?v:randomUUID();}
export function jsonResponse(body:Record<string,unknown>,status:number,headers:Record<string,string>,correlation:string){
 return new Response(JSON.stringify({...body,correlationId:correlation}),{status,headers:{...headers,'Content-Type':'application/json',[CORRELATION_ID_HEADER]:correlation}});
}
export function logFlow(level:'info'|'warn'|'error',event:string,correlation:string,fields:Record<string,unknown>={}){console[level](JSON.stringify({event,correlationId:correlation,...fields}));}
export function safeError(error:unknown,fallback='INTERNAL_ERROR'){
 if(error instanceof Error){const code=(error as {code?:unknown}).code;return {code:typeof code==='string'&&code.trim()&&!/^[0-9A-Z]{5}$/.test(code)?code.trim():fallback,message:error.message||'Unexpected error',type:error.name||'Error'};}
 return {code:fallback,message:typeof error==='string'&&error.trim()?error:'Unexpected error',type:'UnknownError'};
}

// ── Product/Price kreatora ──
// Klucz idempotencji Stripe żyje 24 h; po nim ten sam klucz tworzy duplikat. Najpierw szukamy więc istniejącego obiektu
// (Product po metadanych przez Search, Price po liście cen produktu), a klucz idempotencji chroni tylko okno opóźnienia wyszukiwarki.
export async function ensureStripeProduct(mode:Mode,buildId:string,name:string,knownId?:string|null){
 if(knownId)return knownId;
 const found=await stripeApi(mode,`products/search?query=${encodeURIComponent(`metadata['store_build_id']:'${buildId}'`)}&limit=10`);
 const own=(found?.data??[]).filter((p:any)=>p?.metadata?.store_build_id===buildId).sort((a:any,b:any)=>Number(b.active)-Number(a.active)||a.created-b.created)[0];
 // Produkt znaleziony po metadanych dostaje bieżącą nazwę oferty (np. nazwę sklepu rynku), zamiast zostać przy dawnej.
 if(own?.id){if(typeof own.name==='string'&&own.name!==name)await stripeApi(mode,`products/${encodeURIComponent(String(own.id))}`,{form:{name}});return String(own.id);}
 const created=await stripeApi(mode,'products',{form:{name,'metadata[store_build_id]':buildId},idempotencyKey:`store:${buildId}:${mode}:product`});
 return String(created.id);
}
/**
 * Plan zmiany ceny (commerce-builder underBuild). Price utworzony w planie należy do planu (metadata plan),
 * dopóki oferta go nie zapisze: inny plan go nie bierze (chyba że jest już w historii cen — wtedy zapisany i bezpieczny), a plan,
 * który przegrał (OFFER_CHANGED) albo go nie użył, wyłącza go w Stripe. Dzięki temu wyłączenie nigdy nie trafia w Price, który ktoś
 * inny właśnie zapisuje (wyszukiwanie przed tworzeniem zostaje — dla Price'ów zapisanych i sprzed tej zmiany).
 */
export type PlanStripe={id:string;utworzone:{mode:Mode;id:string}[];uzyta:(priceId:string)=>Promise<boolean>};
export async function ensureStripePrice(mode:Mode,buildId:string,productId:string,amount:number,currency:string,plan:PlanStripe){
 let cursor='';
 for(let page=0;page<20;page++){
  const list=await stripeApi(mode,`prices?product=${encodeURIComponent(productId)}&active=true&limit=100${cursor?`&starting_after=${encodeURIComponent(cursor)}`:''}`);
  for(const p of (list?.data??[]).filter((p:any)=>p.unit_amount===amount&&p.currency===currency&&p.metadata?.store_build_id===buildId&&p.type!=='recurring')){
   const owner=p.metadata?.plan;
   if(!owner||owner===plan.id||await plan.uzyta(String(p.id)))return String(p.id);
  }
  if(!list?.has_more||!list.data?.length)break;cursor=String(list.data.at(-1).id);
 }
 const price=await stripeApi(mode,'prices',{form:{product:productId,unit_amount:String(amount),currency,'metadata[store_build_id]':buildId,'metadata[plan]':plan.id},idempotencyKey:`store:${buildId}:${mode}:price:${amount}:${currency}:${plan.id}`});
 plan.utworzone.push({mode,id:String(price.id)});
 return String(price.id);
}
