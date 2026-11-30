import {randomUUID} from 'node:crypto';
import {baza} from './db';
import {env} from './commerce-stripe';
// Zakup ze sklepu → Meta Conversions API przez BFF (token Meta zostaje w BFF; sklep zna tylko meta_konto_id).
// Przeglądarka i serwer wysyłają ten sam zakup; Meta skleja je po eventId „zakup-<zamówienie>”, który dostaje też piksel na powrocie
// z kasy (store-pixel.ts, po zgodzie klienta).
export function metaBffConfig(){
 const base=(env('META_BFF_URL')||env('ALIEXPRESS_BFF_URL')||'').replace(/\/+$/,''),token=env('META_BFF_AUTH_TOKEN')||env('ALIEXPRESS_BFF_AUTH_TOKEN')||'';
 if(!base)throw Error('Panel nie ma ustawionego adresu serwera Meta (META_BFF_URL)');
 return {base,authorization:token?(token.startsWith('Bearer ')?token:`Bearer ${token}`):undefined};
}
// Bez body GET, z body POST; `method` dla akcji bez treści (POST …/pause) i zmian (PATCH kampanii).
export async function metaBff(path:string,body?:unknown,method?:'POST'|'PATCH',timeoutMs=60_000){
 const {base,authorization}=metaBffConfig();
 const r=await fetch(base+path,{method:method??(body===undefined?'GET':'POST'),headers:{'content-type':'application/json',...(authorization?{authorization}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(timeoutMs)});
 const text=await r.text();let data:any=null;try{data=text?JSON.parse(text):null;}catch{data=text;}
 // status: odpowiedź serwera z kodem — 4xx to jednoznaczna odmowa (nic nie przyjęto), w odróżnieniu od braku odpowiedzi.
 if(!r.ok)throw Object.assign(Error(`Serwer Meta: ${data?.message??`HTTP ${r.status}`}`),{status:r.status});
 return data;
}
/** Serwer Meta odpowiedział odmową 4xx: żądania nie przyjął, więc nic nie powstało (limit czasu, zerwane połączenie i 5xx tego nie mówią). */
export const metaRefused=(e:unknown)=>{const s=(e as {status?:unknown}|null)?.status;return typeof s==='number'&&s>=400&&s<500;};
export type Purchase={kontoMeta:string;piksel?:string|null;zamowienieId:string;kwotaGrosze:number;waluta:string;email?:string|null;telefon?:string|null;produktId?:string|null;ilosc?:number|null;metadane?:Record<string,unknown>|null;czas?:Date;zlozone?:Date|null;
 /** Pozycje koszyka: kolor (SKU) i ilość; num_items to suma, contents — po kolorze. */
 pozycje?:{variant_sku_id?:string|null;quantity:number}[]|null};
export const purchaseEventId=(orderId:string)=>`zakup-${orderId}`;
const text=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim():undefined;
// Format Meta: fbp = fb.<indeks domeny>.<ms>.<losowa liczba>, fbc = fb.<indeks domeny>.<ms>.<fbclid> (wielkość liter fbclid bez zmian).
export const FBP=/^fb\.[0-2]\.\d{10,16}\.\d{1,30}$/,FBC=/^fb\.[0-2]\.\d{10,16}\.[\w-]{1,500}$/;
/** fbc z cookie _fbc (po zgodzie, z piksela); bez niego z fbclid adresu wejścia — czas to złożenie zamówienia, stały przy ponowieniach. */
export function clickIds(m:Record<string,unknown>,observed:Date){
 const fbp=text(m.fbp),fbc=text(m.fbc),fbclid=text(m.fbclid),out:{fbp?:string;fbc?:string}={};
 if(fbp&&FBP.test(fbp))out.fbp=fbp;
 if(fbc&&FBC.test(fbc))out.fbc=fbc;else if(fbclid&&/^[\w-]{1,500}$/.test(fbclid))out.fbc=`fb.1.${observed.getTime()}.${fbclid}`;
 return out;
}
export function purchaseEvent(z:Purchase){
 const m=z.metadane??{},customData:Record<string,unknown>={content_type:'product',num_items:z.ilosc??1};
 const lines=Array.isArray(z.pozycje)&&z.pozycje.length?z.pozycje:null;
 if(z.produktId){customData.content_ids=[z.produktId];
  // Kilka kolorów: osobna pozycja contents na kolor (id produktu z SKU koloru); content_ids zostaje produktem, jak w pikselu.
  customData.contents=lines?lines.map(l=>({id:l.variant_sku_id?`${z.produktId}-${l.variant_sku_id}`:z.produktId,quantity:Number(l.quantity)})):[{id:z.produktId,quantity:z.ilosc??1}];}
 for(const k of ['utm_source','utm_campaign','utm_content','utm_term']){const v=text(m[k]);if(v)customData[k]=v;}
 const event:Record<string,unknown>={eventName:'Purchase',eventTime:Math.floor((z.czas??new Date()).getTime()/1000),eventId:purchaseEventId(z.zamowienieId),actionSource:'website',value:Math.round(z.kwotaGrosze)/100,currency:z.waluta.toUpperCase(),orderId:z.zamowienieId,customData};
 const pixel=text(z.piksel),page=text(m.strona)??text(m.event_source_url),email=text(z.email)?.toLowerCase(),phone=text(z.telefon),ip=text(m.klient_ip),ua=text(m.klient_ua);
 if(pixel)event.pixelId=pixel;if(page)event.eventSourceUrl=page;if(email)event.email=email;if(phone)event.phone=phone;if(ip)event.clientIpAddress=ip;if(ua)event.clientUserAgent=ua;
 // fbp/fbc obok IP i przeglądarki — pola user_data w bramce Meta (bez haszowania); w custom_data Meta ich nie dopasowuje.
 Object.assign(event,clickIds(m,z.zlozone??z.czas??new Date()));
 return event;
}
/** Jedna próba wysyłki; rzuca przy błędzie albo odrzuceniu przez BFF — o ponowieniu decyduje kolejka store_meta_purchases. */
export async function sendPurchaseToMeta(z:Purchase){
 const event=purchaseEvent(z);
 const result=await metaBff(`/bff/meta/accounts/${encodeURIComponent(z.kontoMeta)}/conversions/events`,event);
 const status=String(result?.status??'').toUpperCase();
 if(['FAILED','ERROR','REJECTED'].includes(status))throw Error(`Serwer Meta odrzucił zakup: ${result?.lastError??status}`);
 console.info(JSON.stringify({message:'Zakup wysłany do Meta',storeOrderId:z.zamowienieId,eventId:event.eventId,status:result?.status??null,lastError:result?.lastError??null}));
 return result;
}
// Trwała kolejka zakupów do Meta (chwilowa awaria BFF nie może gubić konwersji, gdy zdarzenie Stripe jest już przetworzone).
// Webhook dodaje wiersz i od razu próbuje; worker sprzedaży ponawia z odstępami i odtwarza brakujące wiersze opłaconych zamówień live.
// Czas zdarzenia to czas płatności, więc ponowienie nie przesuwa konwersji; Meta skleja duplikat z przeglądarką po eventId.
const META_PURCHASE_BACKOFF_S=[60,300,900,3600,3*3600,6*3600,12*3600,24*3600];
const META_PURCHASE_WINDOW_MS=7*86_400_000;
export async function queueMetaPurchase(orderId:string){await baza().query('INSERT INTO store_meta_purchases(store_order_id) VALUES($1) ON CONFLICT DO NOTHING',[orderId]);}
export async function deliverMetaPurchases({orderId,limit=20,now=Date.now()}:{orderId?:string;limit?:number;now?:number}={}){
 if(!orderId)await baza().query(`INSERT INTO store_meta_purchases(store_order_id) SELECT o.id FROM store_orders o JOIN stores s ON s.id=o.store_id
  WHERE o.paid_at>now()-interval '7 days' AND s.meta_konto_id IS NOT NULL AND EXISTS(SELECT 1 FROM store_payments p WHERE p.store_order_id=o.id AND p.livemode IS TRUE AND p.status IN ('paid','partially_refunded'))
  ON CONFLICT DO NOTHING`);
 const token=randomUUID();
 // Dzierżawa 5 min: przerwana próba (restart poda) wraca do kolejki, a dwa przebiegi nie wysyłają tego samego naraz.
 const due=(await baza().query(`UPDATE store_meta_purchases SET processing_token=$1,processing_started_at=now(),attempt_count=attempt_count+1,updated_at=now()
  WHERE store_order_id IN (SELECT store_order_id FROM store_meta_purchases WHERE status='pending' AND next_attempt_at<=now()
   AND (processing_token IS NULL OR processing_started_at<now()-interval '5 minutes') AND ($2::uuid IS NULL OR store_order_id=$2)
   ORDER BY next_attempt_at LIMIT $3 FOR UPDATE SKIP LOCKED) RETURNING store_order_id,attempt_count`,[token,orderId??null,limit])).rows;
 const out={sent:0,retry:0,failed:0,expired:0,skipped:0};
 const finish=(id:string,status:string,extra:{error?:string|null;result?:unknown;retryS?:number}={})=>baza().query(`UPDATE store_meta_purchases SET status=$3,last_error=$4,result=COALESCE($5::jsonb,result),
  next_attempt_at=now()+make_interval(secs=>$6),sent_at=CASE WHEN $3='sent' THEN now() ELSE sent_at END,processing_token=NULL,processing_started_at=NULL,updated_at=now()
  WHERE store_order_id=$1 AND processing_token=$2`,[id,token,status,extra.error?.slice(0,2000)??null,extra.result===undefined?null:JSON.stringify(extra.result),extra.retryS??0]);
 for(const row of due){
  const o=(await baza().query(`SELECT o.id,o.product_id,o.quantity,o.items,o.customer_email,o.customer_phone,o.metadata,o.created_at,o.paid_at,s.meta_konto_id,s.meta_piksel_id,p.amount,p.currency
   FROM store_orders o JOIN stores s ON s.id=o.store_id LEFT JOIN LATERAL (SELECT amount,currency FROM store_payments WHERE store_order_id=o.id AND livemode IS TRUE AND status IN ('paid','partially_refunded') ORDER BY created_at DESC LIMIT 1) p ON true
   WHERE o.id=$1`,[row.store_order_id])).rows[0];
  if(!o?.meta_konto_id||o.amount==null||!o.paid_at){await finish(row.store_order_id,'failed',{error:!o?'Brak zamówienia':!o.meta_konto_id?'Sklep bez konta Meta':'Brak opłaconej płatności live'});out.skipped++;continue;}
  if(now-new Date(o.paid_at).getTime()>META_PURCHASE_WINDOW_MS){await finish(row.store_order_id,'expired',{error:'Minęło 7 dni od płatności — Meta nie przyjmie zdarzenia'});out.expired++;continue;}
  try{
   const result=await sendPurchaseToMeta({kontoMeta:o.meta_konto_id,piksel:o.meta_piksel_id,zamowienieId:o.id,kwotaGrosze:Number(o.amount),waluta:String(o.currency),email:o.customer_email,telefon:o.customer_phone,
    produktId:o.product_id,ilosc:o.quantity,pozycje:o.items??null,metadane:o.metadata??null,czas:new Date(o.paid_at),zlozone:o.created_at?new Date(o.created_at):null});
   await finish(row.store_order_id,'sent',{result:result??null});out.sent++;
  }catch(e){
   const error=e instanceof Error?e.message:String(e),wait=META_PURCHASE_BACKOFF_S[row.attempt_count-1];
   console.error(JSON.stringify({message:'Zakup NIE doszedł do Meta',storeOrderId:row.store_order_id,attempt:row.attempt_count,error}));
   if(wait==null){await finish(row.store_order_id,'failed',{error});out.failed++;}else{await finish(row.store_order_id,'pending',{error,retryS:wait});out.retry++;}
  }
 }
 return out;
}
