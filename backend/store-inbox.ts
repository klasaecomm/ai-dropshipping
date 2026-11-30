import {randomUUID,createHmac,timingSafeEqual} from 'node:crypto';
import {load} from 'cheerio';
import {z} from 'zod';
import {baza,jednaKopia,type Blokada} from './db';
import {resend} from './store-provider';
import {orderNumber} from '../shared/order-number';
import {buildLook,namedAddress,replyEmail} from './commerce-emails';
import {relayOrder} from './parcel-tracking';
import {markSpam} from './mail-spam';

export function emailAddress(value:string){const address=String(value).match(/<([^<>]+)>/)?.[1]||String(value);return z.string().email().max(254).parse(address.trim().toLowerCase());}
export function safeMessageText(text:unknown,html:unknown){
 if(typeof text==='string'&&text.trim())return text.slice(0,200000);
 const $=load(typeof html==='string'?html:'');$('script,style,iframe,object').remove();$('br').replaceWith('\n');$('p,div,li').append('\n');return $.text().slice(0,200000);
}
// HTML wiadomości do podglądu w Poczcie (iframe bez skryptów, store-launch-panel.tsx); limit jak dla tekstu.
export const messageHtml=(html:unknown)=>typeof html==='string'&&html.trim()?html.slice(0,500000):null;
export function verifiedOrder(headers:any,buildId:string){
 const entries=Array.isArray(headers)?headers.map((h:any)=>[h.name,h.value]):Object.entries(headers||{});
 const normalized=Object.fromEntries(entries.map(([k,v]:any)=>[String(k).toLowerCase(),String(v)]));
 const id=normalized['x-store-order-id'],proof=normalized['x-store-receipt'];
 if(!process.env.STORE_BUILDER_SERVICE_KEY||!z.string().uuid().safeParse(id).success||!(/^[a-f0-9]{64}$/.test(proof||'')))return null;
 const wanted=createHmac('sha256',process.env.STORE_BUILDER_SERVICE_KEY).update(`store-mail:${buildId}:${id}:confirmation`).digest();
 return timingSafeEqual(wanted,Buffer.from(proof,'hex'))?id:null;
}
// Nagłówki tożsamości maila dla odbioru (store_mail_identity) i Poczty: From, Reply-To, To, data i powiązanie z zamówieniem.
// Bez podpisu X-Store-Receipt — dowodem powiązania jest verified_order_id liczony przez serwer.
export function identityHeaders(full:any){
 const entries=Array.isArray(full?.headers)?full.headers.map((h:any)=>[h.name,h.value]):Object.entries(full?.headers||{});
 const h=Object.fromEntries(entries.map(([k,v]:any)=>[String(k).toLowerCase(),String(v)]));
 const text=(v:unknown)=>v==null?null:String(Array.isArray(v)?v.join(', '):v).replace(/[\r\n]/g,' ').slice(0,1000);
 return {from:text(h.from??full?.from),reply_to:text(h['reply-to']??full?.reply_to),to:text(h.to??full?.to),date:text(h.date??full?.created_at),message_id:text(h['message-id']??full?.message_id),order_id:text(h['x-store-order-id'])};
}
// Potwierdzenia zamówień testowych (zakup próbny przy odbiorze sklepu) i usuniętych to nie poczta klientów. Zostają w bazie — odbiór (store-sale.ts, store-mcp.ts) sprawdza po nich paragon,
// a odbiór z Resend dodałby skasowane z powrotem — Poczta pokazuje tylko potwierdzenia zamówień ze sklepów live.
// Poczta produktu: productId zawęża listę do sklepów tego produktu; `products` to produkty ze skrzynką (filtr Poczty)
// z liczbą wiadomości i nieprzeczytanych — liczone z całej skrzynki, nie z 200 ostatnich.
const INBOX_FROM=`FROM store_inbox_messages m JOIN store_launches l ON l.build_id=m.build_id JOIN store_build_runs r ON r.id=l.build_id JOIN store_build_drafts d ON d.id=r.draft_id
 WHERE d.source=$1 AND (m.verified_order_id IS NULL OR EXISTS(SELECT 1 FROM store_orders o JOIN stores s ON s.id=o.store_id WHERE o.id=m.verified_order_id AND s.payment_mode='live'))`;
// Folder „Spam” (mail-spam.ts): wiadomości uznane za spam są tylko tam — lista skrzynki, liczby produktów i nieprzeczytane
// ich nie liczą; `counts` to liczby obu folderów w bieżącym zakresie (cała Poczta albo produkt).
const NOT_SPAM="m.spam_state IS DISTINCT FROM 'spam'";
export async function inboxList(source:string,productId?:string,folder:'inbox'|'spam'='inbox'){
 const scope=productId?' AND d.product_id=$2':'',params=productId?[source,productId]:[source];
 const [messages,products,counts]=await Promise.all([
  baza().query(`SELECT m.id,m.build_id,m.direction,m.sender,m.recipient,m.subject,m.state,m.read_at,m.created_at,m.parcel_order_id,m.spam_state,m.spam_by,m.spam_reason,l.domain,d.product_id
 ${INBOX_FROM}${scope} AND ${folder==='spam'?"m.spam_state='spam'":NOT_SPAM} ORDER BY m.created_at DESC LIMIT 200`,params),
  baza().query(`SELECT d.product_id AS id,max(p.name) AS name,count(*)::int AS total,(count(*) FILTER(WHERE m.direction='in' AND m.read_at IS NULL))::int AS unread
 ${INBOX_FROM.replace('JOIN store_build_drafts d ON d.id=r.draft_id','JOIN store_build_drafts d ON d.id=r.draft_id LEFT JOIN ai_product_search_results p ON p.id=d.product_id')} AND ${NOT_SPAM}
 GROUP BY d.product_id ORDER BY max(m.created_at) DESC`,[source]),
  baza().query(`SELECT (count(*) FILTER(WHERE ${NOT_SPAM}))::int AS inbox,(count(*) FILTER(WHERE m.spam_state='spam'))::int AS spam ${INBOX_FROM}${scope}`,params)]);
 return {messages:messages.rows,products:products.rows,counts:counts.rows[0]??{inbox:0,spam:0}};
}
async function ownedMessage(source:string,id:string){
 const row=(await baza().query(`SELECT m.*,l.contact_email,l.mail_ready FROM store_inbox_messages m JOIN store_launches l ON l.build_id=m.build_id
 JOIN store_build_runs r ON r.id=l.build_id JOIN store_build_drafts d ON d.id=r.draft_id WHERE m.id=$1 AND d.source=$2`,[id,source])).rows[0];
 if(!row)throw Error('Nieznana wiadomość');return row;
}
export async function inboxRead(source:string,id:string){
 const m=await ownedMessage(source,id);await baza().query('UPDATE store_inbox_messages SET read_at=now() WHERE id=$1',[id]);
 // Zamówienie wiadomości (potwierdzenie albo kopia maila do klienta): numer jak w mailu i link do „Sprzedaży”.
 // Mail przewoźnika na adres przekazania ma zamówienie z adresu odbiorcy (parcel_order_id).
 const orderId=m.verified_order_id??m.parcel_order_id;
 if(orderId){const o=(await baza().query('SELECT o.id,b.name AS brand FROM store_orders o JOIN stores s ON s.id=o.store_id LEFT JOIN commerce_brands b ON b.id=s.my_brand_id WHERE o.id=$1',[orderId])).rows[0];
  if(o)m.order={id:o.id,number:orderNumber(o.id,o.brand)};}
 // Wiadomości zapisane przed kolumną html: wersja HTML z Resend przy pierwszym otwarciu; błąd zostawia sam tekst.
 if(m.direction==='in'&&m.html==null&&m.provider_id)try{
  m.html=messageHtml((await resend('/emails/receiving/'+encodeURIComponent(m.provider_id))).html);
  if(m.html)await baza().query('UPDATE store_inbox_messages SET html=$2 WHERE id=$1 AND html IS NULL',[id,m.html]);
 }catch(e){console.error('[inbox] html',id,e instanceof Error?e.message:e);}
 return {message:m};
}
// „To spam” / „To nie spam”: tylko wiadomości tego panelu; potwierdzeń zamówień i maili przewoźników filtr nie dotyka.
export async function inboxSpam(source:string,id:string,spam:boolean){await ownedMessage(source,id);return {message:await markSpam(id,spam)};}
export async function inboxReply(source:string,id:string,text:string,requestId:string){
 const m=await ownedMessage(source,id);if(m.direction!=='in'||!m.mail_ready)throw Error('Nie można odpowiedzieć na tę wiadomość');
 // Na adres przekazania piszą dostawca i przewoźnik, nie klient — odpowiedź poszłaby do nich z adresu sklepu.
 if(m.parcel_order_id)throw Error('To wiadomość od dostawcy albo przewoźnika o paczce — klientowi piszemy z jego wiadomości albo z zamówienia.');
 const subject=(/^Re:/i.test(m.subject)?m.subject:`Re: ${m.subject}`).replace(/[\r\n]/g,' ').slice(0,500);
 const c=await baza().connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[requestId]);
  const old=(await c.query('SELECT * FROM store_inbox_messages WHERE request_id=$1',[requestId])).rows[0];
  if(old){if(old.reply_to_id!==id||old.body!==text)throw Error('Identyfikator odpowiedzi dotyczy innej treści');await c.query('COMMIT');return {message:old};}
  const row=(await c.query("INSERT INTO store_inbox_messages(id,build_id,direction,reply_to_id,sender,recipient,subject,body,state,request_id) VALUES($1,$2,'out',$3,$4,$5,$6,$7,'queued',$8) RETURNING *",[randomUUID(),m.build_id,id,m.contact_email,emailAddress(m.sender),subject,text,requestId])).rows[0];await c.query('COMMIT');return {message:row};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Mail na adres przekazania: przypięty do zamówienia (parcel_order_id), od razu „przeczytany” (to nie klient czeka na odpowiedź),
// a jego treść odczyta krok paczek (parcel-tracking.ts processCarrierMails) i przełoży na etap w szablonie sklepu.
async function receiveRelay(item:any,recipient:string,orderId:string,buildId:string){
 if(!(await baza().query('SELECT 1 FROM store_orders WHERE id=$1',[orderId])).rowCount)return;
 const full=await resend('/emails/receiving/'+encodeURIComponent(item.id));
 let sender:string;try{sender=emailAddress(full.from);}catch{sender='nieznany@nadawca.invalid';}
 const attachments=(full.attachments||[]).map((a:any)=>({id:a.id,filename:String(a.filename||'Załącznik').slice(0,200),content_type:a.content_type}));
 await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,provider_id,message_id,sender,recipient,subject,body,attachments,created_at,headers,html,parcel_order_id,parcel_state,read_at) VALUES($1,$2,'in',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',now()) ON CONFLICT(provider_id) DO NOTHING",
  [randomUUID(),buildId,item.id,String(full.message_id||'').replace(/[\r\n]/g,'').slice(0,1000),sender,recipient,String(full.subject||'(bez tematu)').slice(0,500),safeMessageText(full.text,full.html),JSON.stringify(attachments),full.created_at||new Date(),identityHeaders(full),messageHtml(full.html),orderId]);
}
async function receive(){
 // Wersje rynków na wspólnej domenie (store_market_routes) wysyłają potwierdzenia z kontakt@ właściciela domeny, ale podpisują
 // je własnym id budowy — paragon weryfikujemy po kolei dla właściciela i jego tras i zapisujemy, której budowie potwierdza zamówienie.
 const aliases=(await baza().query("SELECT l.build_id,l.contact_email,COALESCE(array_agg(m.build_id ORDER BY m.created_at) FILTER(WHERE m.build_id IS NOT NULL),'{}') AS routes FROM store_launches l LEFT JOIN store_market_routes m ON m.owner_build_id=l.build_id WHERE l.mail_ready=true GROUP BY l.build_id,l.contact_email")).rows;
 if(!aliases.length)return;const map=new Map(aliases.map(r=>[r.contact_email,r.build_id])),routes=new Map<string,string[]>(aliases.map(r=>[r.build_id,r.routes]));
 // Adres przekazania zamówienia (paczka-<zamówienie>@domena sklepu, parcel-tracking.ts relayAddress): dostawca dostaje go zamiast
 // adresu klienta, więc jego maile i maile przewoźnika trafiają tutaj — do skrzynki właściciela domeny, przy zamówieniu.
 const domains=new Map(aliases.map(r=>[String(r.contact_email).split('@')[1],r.build_id]));
 let after:string|undefined;
 // Pagination reaches older messages after downtime; known messages need no body download.
 for(let page=0;page<20;page++){
  const list=await resend('/emails/receiving?limit=100'+(after?'&after='+encodeURIComponent(after):''));
  for(const item of list.data||[]){
   const recipients=(item.to||[]).flatMap((s:string)=>{try{return [emailAddress(s)];}catch{return [];}});
   const alias=recipients.find((s:string)=>map.has(s));
   const relay=alias?null:recipients.map((s:string)=>({address:s,target:relayOrder(s)})).find((r:any)=>r.target&&domains.has(r.target.domain));
   if(!alias&&!relay)continue;
   if((await baza().query('SELECT 1 FROM store_inbox_messages WHERE provider_id=$1',[item.id])).rowCount)continue;
   if(relay){await receiveRelay(item,relay.address,relay.target!.orderId,domains.get(relay.target!.domain)!);continue;}
   const full=await resend('/emails/receiving/'+encodeURIComponent(item.id));
   let sender:string;try{sender=emailAddress(full.from);}catch{continue;}
   const attachments=(full.attachments||[]).map((a:any)=>({id:a.id,filename:String(a.filename||'Załącznik').slice(0,200),content_type:a.content_type}));
   let order:string|null=null,orderBuild:string|null=null;
   if(sender===alias)for(const build of [map.get(alias)!,...(routes.get(map.get(alias)!)??[])]){order=verifiedOrder(full.headers,build);if(order){orderBuild=build;break;}}
   await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,provider_id,message_id,sender,recipient,subject,body,attachments,created_at,verified_order_id,headers,order_build_id,html) VALUES($1,$2,'in',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(provider_id) DO NOTHING",[randomUUID(),map.get(alias),item.id,String(full.message_id||'').replace(/[\r\n]/g,'').slice(0,1000),sender,alias,String(full.subject||'(bez tematu)').slice(0,500),safeMessageText(full.text,full.html),JSON.stringify(attachments),full.created_at||new Date(),order,identityHeaders(full),orderBuild,messageHtml(full.html)]);
  }
  if(!list.has_more||!list.data?.length)break;after=list.data.at(-1).id;
 }
}
// Tylko odpowiedzi z Poczty: kopie maili do klientów (delivery_id) są już nadane przez worker zamówień i nigdy nie idą drugi raz.
// Odpowiedź w szablonie sklepu: logo, kolor i stopka marki jak w mailach zamówień, pod spodem cytat klienta.
// HTML i nadawca powstają raz, przed pierwszą próbą, i zostają w wiadomości — ponowienie z tym samym kluczem idempotencji wysyła
// bajt w bajt to samo (Resend odrzuca inną treść pod tym samym kluczem), a Poczta pokazuje odpowiedź tak, jak widzi ją klient.
async function prepareReply(m:any){
 if(m.html&&m.headers?.from)return {html:m.html as string,from:m.headers.from as string};
 const brand=await buildLook(m.build_id);
 const {html}=replyEmail(brand,m.body,m.original_body?{sender:m.original_sender,at:m.original_at,text:m.original_body}:null);
 // Nadawca podpisany marką jak maile zamówień („trailo <kontakt@trailo.example>”); sklep bez marki — sam adres.
 const from=namedAddress(brand.brand,m.contact_email);
 const saved=(await baza().query("UPDATE store_inbox_messages SET html=COALESCE(html,$2),headers=CASE WHEN headers ? 'from' THEN headers ELSE headers||jsonb_build_object('from',$3::text) END WHERE id=$1 RETURNING html,headers",[m.id,html,from])).rows[0];
 return {html:saved.html as string,from:saved.headers.from as string};
}
/** Wersja tekstowa odpowiedzi: tylko treść operatora i cytat — bez danych marki, żeby ponowienie było identyczne. */
const replyText=(m:any)=>[String(m.body).trim(),...(m.original_body?.trim()?['',`${m.original_sender}:`,...String(m.original_body).trim().slice(0,3000).split('\n').map((x:string)=>`> ${x}`)]:[])].join('\n');
async function sendQueued(){
 const rows=(await baza().query("SELECT m.*,reply.message_id AS original_message_id,reply.sender AS original_sender,reply.body AS original_body,reply.created_at AS original_at,l.mail_ready,l.contact_email FROM store_inbox_messages m JOIN store_launches l ON l.build_id=m.build_id LEFT JOIN store_inbox_messages reply ON reply.id=m.reply_to_id WHERE m.direction='out' AND m.state IN ('queued','sending') AND m.delivery_id IS NULL ORDER BY m.created_at LIMIT 10")).rows;
 for(const m of rows){
  if(m.state==='sending'&&Date.now()-new Date(m.created_at).getTime()>23*3600000){await baza().query("UPDATE store_inbox_messages SET state='uncertain',error='Wymagane sprawdzenie dostarczenia; odpowiedź nie zostanie wysłana ponownie.' WHERE id=$1",[m.id]);continue;}
  if(!m.mail_ready||m.sender!==m.contact_email)continue;
  let reply:{html:string;from:string};
  try{reply=await prepareReply(m);}catch(e){await baza().query("UPDATE store_inbox_messages SET error=$2 WHERE id=$1",[m.id,`Przygotowanie odpowiedzi: ${e instanceof Error?e.message:String(e)}`.slice(0,500)]);continue;}
  await baza().query("UPDATE store_inbox_messages SET state='sending' WHERE id=$1",[m.id]);
  try{const result=await resend('/emails','POST',{from:reply.from,to:[m.recipient],reply_to:m.contact_email,subject:m.subject,html:reply.html,text:replyText(m),...(m.original_message_id?{headers:{'In-Reply-To':m.original_message_id,References:m.original_message_id}}:{})},`store-inbox:${m.id}`);
   if(!result.id)throw Error('Brak potwierdzenia nadania');await baza().query("UPDATE store_inbox_messages SET state='sent',provider_id=$2,error=NULL WHERE id=$1",[m.id,result.id]);
  }catch{await baza().query("UPDATE store_inbox_messages SET error='Oczekiwanie na potwierdzenie nadania' WHERE id=$1",[m.id]);}
 }
}
export async function inboxAttachment(source:string,id:string,attachmentId:string){
 const m=await ownedMessage(source,id);if(m.direction!=='in'||!m.attachments.some((a:any)=>a.id===attachmentId))throw Error('Nieznany załącznik');
 const data=await resend(`/emails/receiving/${encodeURIComponent(m.provider_id)}/attachments/${encodeURIComponent(attachmentId)}`);
 const url=new URL(data.download_url);if(url.protocol!=='https:')throw Error('Nieprawidłowy adres załącznika');return {url:url.href};
}
/** Jedna kopia poczty na całą bazę (db.ts jednaKopia; klucz 43 tylko dla poczty). */
export const INBOX_LOCK:Blokada={klucz:[982771,43]};
export async function inboxTick(){
 if(!process.env.STORE_RESEND_API_KEY)return;
 await jednaKopia(INBOX_LOCK,async sygnal=>{await sendQueued();sygnal.throwIfAborted();await receive();});
}
