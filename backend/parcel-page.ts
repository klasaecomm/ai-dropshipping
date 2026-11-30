import {orderContext,parcelPageHtml} from './commerce-emails';
import {trackingOrder} from './parcel-tracking';
// Strona śledzenia paczki na domenie sklepu (https://<sklep>/track/<token>, w wersji rynku /<rynek>/track/<token>) — przycisk
// „Śledź przesyłkę” z maili prowadzi tutaj zamiast do global.cainiao.com (klient nie ma widzieć, że paczka
// idzie z AliExpress). Wygląd jak maile sklepu, stan i historia z nakładki paczki, bez adresu dostawy i kwot. Token podpisany
// (parcel-tracking.ts trackingToken), a zamówienie musi należeć do sklepu tej domeny — inaczej zwykłe 404.
const HEADERS={'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-robots-tag':'noindex, nofollow','referrer-policy':'no-referrer',
 'content-security-policy':"default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
export async function parcelPage(ownerBuild:string,token:string,method='GET'):Promise<Response>{
 const orderId=trackingOrder(token);
 const context=orderId?await orderContext(orderId,ownerBuild).catch(()=>null):null;
 if(!context)return new Response('Nie znaleziono',{status:404,headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-robots-tag':'noindex'}});
 return new Response(method==='HEAD'?null:parcelPageHtml(context),{status:200,headers:HEADERS});
}
