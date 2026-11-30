import {createHmac,timingSafeEqual} from 'node:crypto';
// Link „Anuluj zamówienie” z potwierdzenia (order-cancel.ts): https://<sklep>/cancel/<token>, w wersji rynku
// /<rynek>/cancel/<token>. Token jak link śledzenia (parcel-tracking.ts trackingToken): id zamówienia i podpis HMAC kluczem usługi,
// ale z innym celem — token śledzenia nie anuluje zamówienia, a token anulowania nie otwiera śledzenia.
const key=()=>{const k=process.env.STORE_BUILDER_SERVICE_KEY;if(!k)throw Error('Brak STORE_BUILDER_SERVICE_KEY — link anulowania nie powstanie');return k;};
const b64=(b:Buffer)=>b.toString('base64url');
const sign=(orderId:string)=>createHmac('sha256',key()).update(`order-cancel:${orderId}`).digest().subarray(0,16);
export function cancelToken(orderId:string){return `${b64(Buffer.from(orderId.replace(/-/g,''),'hex'))}${b64(sign(orderId))}`;}
export function cancelTokenOrder(token:string):string|null{
 if(!/^[A-Za-z0-9_-]{44}$/.test(token)||!process.env.STORE_BUILDER_SERVICE_KEY)return null;
 const id=Buffer.from(token.slice(0,22),'base64url').toString('hex');if(id.length!==32)return null;
 const orderId=`${id.slice(0,8)}-${id.slice(8,12)}-${id.slice(12,16)}-${id.slice(16,20)}-${id.slice(20)}`;
 const want=sign(orderId),got=Buffer.from(token.slice(22),'base64url');
 return got.length===want.length&&timingSafeEqual(got,want)?orderId:null;
}
/** Adres strony anulowania pod adresem sklepu zamówienia (z wersją rynku); bez adresu https albo klucza — brak linku. */
export function cancelUrl(storeUrl:string|null|undefined,orderId:string){
 if(!storeUrl||!process.env.STORE_BUILDER_SERVICE_KEY)return null;
 try{const base=new URL(storeUrl.endsWith('/')?storeUrl:`${storeUrl}/`);if(base.protocol!=='https:')return null;return new URL(`cancel/${cancelToken(orderId)}`,base).href;}catch{return null;}
}
