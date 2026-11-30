import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {baza} from './db';
import {json} from './commerce-stripe';
import {FBC,FBP,metaBff} from './commerce-meta';
import {boundedJson,eventLimiter} from './commerce-client-events';
// Ścieżka zakupu do Meta Conversions API z serwera: pomiar całej ścieżki bez podwójnego liczenia. Piksel sklepu po zgodzie klienta wysyła każde
// zdarzenie (PageView, ViewContent, AddToCart, InitiateCheckout) z własnym eventID do Meta z przeglądarki i równolegle tutaj
// (POST <sklep>/__meta/event). Serwer dokłada IP i przeglądarkę klienta, zapisuje zdarzenie w trwałej kolejce i wysyła je przez BFF
// (meta-ads-exchange: Conversions API, deduplikacja po eventId); Meta skleja parę przeglądarka+serwer po event_id, więc nic nie liczy się
// podwójnie. Bez zgody przeglądarka nie wysyła niczego (store-pixel.ts). Zakup idzie osobno: commerce-meta.ts po webhooku Stripe.
export const SERVER_EVENTS=['PageView','ViewContent','AddToCart','InitiateCheckout'] as const;
export type ServerEvent=typeof SERVER_EVENTS[number];
const PREFIX:Record<ServerEvent,string>={PageView:'pv',ViewContent:'vc',AddToCart:'atc',InitiateCheckout:'ic'};
const BACKOFF_S=[60,300,1800];
const RETENTION_DAYS=14;
const money=z.number().finite().min(0).max(1_000_000);
export const MetaEventBody=z.object({
 name:z.enum(SERVER_EVENTS),event_id:z.string().regex(/^[a-z]{2,3}-[A-Za-z0-9_.:-]{4,140}$/),url:z.string().url().max(2000),
 data:z.object({value:money.optional(),currency:z.string().regex(/^[A-Za-z]{3}$/).optional(),num_items:z.number().int().min(1).max(100).optional(),
  content_ids:z.array(z.string().max(100)).max(10).optional(),content_type:z.literal('product').optional()}).passthrough().optional(),
 fbp:z.string().max(300).optional(),fbc:z.string().max(600).optional(),
});
const allowIp=eventLimiter(120),allowAll=eventLimiter(3000);
const cut=(v:string|null|undefined,n:number)=>v?v.trim().slice(0,n):'';
/** Dane własne zdarzenia: tylko pola Meta dla handlu, bez dowolnych kluczy z przeglądarki. */
function customData(d:z.infer<typeof MetaEventBody>['data'],productId:string|null){
 const out:Record<string,unknown>={content_type:'product'};
 const ids=d?.content_ids?.filter(id=>id===productId)??[];if(productId)out.content_ids=[productId];else if(ids.length)out.content_ids=ids;
 if(typeof d?.num_items==='number')out.num_items=d.num_items;
 return out;
}
/** POST <sklep>/__meta/event — tylko opublikowany sklep na swojej domenie (live), z pikselem i kontem Meta sklepu live budowy. */
export async function storeMetaEventRoute(req:Request,o:{buildId:string;domain:string}):Promise<Response>{
 const respond=(status:number)=>new Response(null,{status,headers:{'cache-control':'no-store'}});
 if(req.method!=='POST')return respond(405);
 const ip=cut(req.headers.get('cf-connecting-ip'),100)||cut(req.headers.get('x-forwarded-for'),400).split(',')[0].trim();
 if(!allowAll('all')||!allowIp(ip||'?'))return respond(429);
 let body:z.infer<typeof MetaEventBody>;
 try{const parsed=MetaEventBody.safeParse(await boundedJson(req));if(!parsed.success)return respond(400);body=parsed.data;}catch{return respond(400);}
 if(!body.event_id.startsWith(PREFIX[body.name]+'-'))return respond(400);
 let page:URL;try{page=new URL(body.url);}catch{return respond(400);}
 if(page.protocol!=='https:'||(page.hostname!==o.domain&&page.hostname!==`www.${o.domain}`))return respond(403);
 const s=(await baza().query('SELECT s.id,s.meta_konto_id,s.meta_piksel_id,s.product_id FROM autonomous_store_builds b JOIN stores s ON s.id=b.live_store_id WHERE b.build_id=$1',[o.buildId])).rows[0];
 if(!s?.meta_konto_id||!/^\d{5,20}$/.test(String(s.meta_piksel_id??'')))return respond(204);
 const ua=cut(req.headers.get('user-agent'),400),fbp=cut(body.fbp,300),fbc=cut(body.fbc,600);
 const event:Record<string,unknown>={eventName:body.name,eventTime:Math.floor(Date.now()/1000),eventId:body.event_id,actionSource:'website',pixelId:String(s.meta_piksel_id),
  eventSourceUrl:page.href.slice(0,1000),customData:customData(body.data,s.product_id??null)};
 if(typeof body.data?.value==='number'&&body.data.currency){event.value=Math.round(body.data.value*100)/100;event.currency=body.data.currency.toUpperCase();}
 if(ip)event.clientIpAddress=ip;if(ua)event.clientUserAgent=ua;if(FBP.test(fbp))event.fbp=fbp;if(FBC.test(fbc))event.fbc=fbc;
 // Conversions API wymaga danych klienta: bez IP i przeglądarki zdarzenie zostaje tylko w pikselu.
 if(!event.clientIpAddress||!event.clientUserAgent)return respond(204);
 const saved=(await baza().query(`INSERT INTO store_meta_events(store_id,event_name,event_id,payload) VALUES($1,$2,$3,$4::jsonb)
  ON CONFLICT(store_id,event_name,event_id) DO NOTHING RETURNING id`,[s.id,body.name,body.event_id,json(event)])).rows[0];
 if(saved)void deliverMetaEvents({id:saved.id}).catch(e=>console.error('[meta-events]',e instanceof Error?e.message:String(e)));
 return respond(202);
}
/** Wysyłka kolejki przez BFF: dzierżawa 5 min, ponowienia po 1, 5 i 30 min, potem failed (Meta i tak nie przyjmie zdarzeń starszych niż 7 dni). */
export async function deliverMetaEvents({id,limit=50}:{id?:string;limit?:number}={}){
 const token=randomUUID();
 const due=(await baza().query(`UPDATE store_meta_events e SET processing_token=$1,processing_started_at=now(),attempt_count=attempt_count+1,updated_at=now()
  FROM stores s WHERE s.id=e.store_id AND e.id IN (SELECT id FROM store_meta_events WHERE status='pending' AND next_attempt_at<=now()
   AND (processing_token IS NULL OR processing_started_at<now()-interval '5 minutes') AND ($2::uuid IS NULL OR id=$2) ORDER BY next_attempt_at LIMIT $3 FOR UPDATE SKIP LOCKED)
  RETURNING e.id,e.event_name,e.payload,e.attempt_count,s.meta_konto_id`,[token,id??null,limit])).rows;
 const out={sent:0,retry:0,failed:0};
 const finish=(row:any,status:string,extra:{error?:string|null;result?:unknown;retryS?:number}={})=>baza().query(`UPDATE store_meta_events SET status=$3,last_error=$4,result=COALESCE($5::jsonb,result),
  next_attempt_at=now()+make_interval(secs=>$6),sent_at=CASE WHEN $3='sent' THEN now() ELSE sent_at END,processing_token=NULL,processing_started_at=NULL,updated_at=now()
  WHERE id=$1 AND processing_token=$2`,[row.id,token,status,extra.error?.slice(0,1000)??null,extra.result===undefined?null:JSON.stringify(extra.result),extra.retryS??0]);
 await Promise.all(due.map(async(row:any)=>{
  if(!row.meta_konto_id){await finish(row,'failed',{error:'Sklep bez konta Meta'});out.failed++;return;}
  try{
   const result=await metaBff(`/bff/meta/accounts/${encodeURIComponent(row.meta_konto_id)}/conversions/events`,row.payload,undefined,20_000);
   const status=String(result?.status??'').toUpperCase();
   if(['FAILED','ERROR','REJECTED'].includes(status))throw Error(`Serwer Meta odrzucił zdarzenie: ${String(result?.lastError??status).slice(0,300)}`);
   await finish(row,'sent',{result:{status:result?.status??null,id:result?.id??null}});out.sent++;
  }catch(e){
   const error=e instanceof Error?e.message:String(e),wait=BACKOFF_S[row.attempt_count-1];
   if(wait==null){await finish(row,'failed',{error});out.failed++;}else{await finish(row,'pending',{error,retryS:wait});out.retry++;}
  }
 }));
 return out;
}
/** Krok workera: ponowienia i porządek (wiersze starsze niż 14 dni). */
export async function metaEventsTick(){
 const delivered=await deliverMetaEvents({limit:100});
 const removed=(await baza().query(`DELETE FROM store_meta_events WHERE created_at<now()-make_interval(days=>$1)`,[RETENTION_DAYS])).rowCount??0;
 return {...delivered,removed};
}
/** Stan zdarzeń serwera sklepu z ostatniej doby (panel „Sprzedaż” i „Wymaga uwagi”). */
export async function metaEventsHealth(since='24 hours'){
 return (await baza().query(`SELECT e.store_id,b.name AS brand,count(*) FILTER(WHERE e.status='sent')::int AS sent,count(*) FILTER(WHERE e.status='failed')::int AS failed,
  count(*) FILTER(WHERE e.status='pending')::int AS pending,max(e.sent_at) AS last_sent_at,max(e.updated_at) FILTER(WHERE e.status='failed') AS last_failed_at,
  (array_agg(e.last_error ORDER BY e.updated_at DESC) FILTER(WHERE e.status='failed'))[1] AS last_error
  FROM store_meta_events e JOIN stores s ON s.id=e.store_id LEFT JOIN commerce_brands b ON b.id=s.my_brand_id
  WHERE e.created_at>now()-$1::interval GROUP BY e.store_id,b.name`,[since])).rows;
}
