import {ensureVersionDir} from './store-object-files';
import {createHmac,randomUUID} from 'node:crypto';
import path from 'node:path';
import type {Pool,PoolClient} from 'pg';
import {baza} from './db';
import {CommerceError,env,json,logFlow} from './commerce-stripe';
import {deliveryPromiseFor,emailStrings,type EmailStrings} from './commerce-email-i18n';
import {DELIVERY_RULE,deliveryPromiseText} from './delivery-rule';
import {formatMoney as formatLocaleMoney} from '../shared/markets';
import {orderNumber} from '../shared/order-number';
import {assetRoot} from './assets';
import {storeEmailAssets,type StoreEmailAssets} from './store-email-assets';
import {PARCEL_KINDS,parcelStrings,type Milestone,type ParcelKind,type ParcelStrings} from './parcel-email-i18n';
import {kindRank,orderParcelHistory,rankOf,trackingUrl} from './parcel-tracking';
import {offerProductName} from './store-product-name';
import {cancelUrl} from './order-cancel-link';
import {cancelStrings} from '../shared/order-cancel-i18n';
// Maile do kupującego (potwierdzenie, numer przesyłki i etapy paczki) przez Resend: osobny worker, bo obsługa płatności nie może paść
// przez dostawcę poczty. Trwała dyspozycja z dzierżawą i kluczem idempotencji.
export type EmailKind='confirmation'|'tracking'|ParcelKind;
export const EMAIL_KINDS:readonly EmailKind[]=['confirmation','tracking',...PARCEL_KINDS];
/** Rodzaje z własną kolumną w store_orders (confirmation_email_sent_at, tracking_email_sent_at); etapy paczki żyją tylko w dyspozycjach. */
const sentColumn=(kind:EmailKind)=>kind==='confirmation'?'confirmation_email_sent_at':kind==='tracking'?'tracking_email_sent_at':null;
export type EmailPayload={headers?:Record<string,string>;from:string;to:string[];reply_to?:string;subject:string;html:string;text?:string};
const DIACRITICS:Record<string,string>={Ą:'a',Ć:'c',Ę:'e',Ł:'l',Ń:'n',Ó:'o',Ś:'s',Ź:'z',Ż:'z',ą:'a',ć:'c',ę:'e',ł:'l',ń:'n',ó:'o',ś:'s',ź:'z',ż:'z'};
const asciiSlug=(v:string)=>[...v].map(ch=>DIACRITICS[ch]??ch).join('').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
function hostToName(value:string){try{const bare=new URL(value).host.replace(/^www\./i,''),parts=bare.split('.');return parts.length>1?parts.slice(0,-1).join(' '):bare;}catch{return value;}}
// Nadawca z domeny sklepu podpisany marką („wandrell <kontakt@getwandrell.example>”), nie gołym adresem.
export const namedAddress=(brand:string|null|undefined,address:string)=>{const name=brand?.trim();return name?`${/^[\p{L}\p{N} ]+$/u.test(name)?name:JSON.stringify(name)} <${address}>`:address;};
export function senderAddress(liveUrl:string|null|undefined,brand:string|null|undefined,domain:string){
 const display=(brand?.trim()||hostToName(liveUrl?.trim()||'')||'Sklep').trim();
 const local=asciiSlug((liveUrl?.trim()?hostToName(liveUrl.trim()):brand?.trim())??'').slice(0,40).replace(/-+$/,'')||'sklep';
 return `${JSON.stringify(display)} <${local}@${domain}>`;
}
// Reply-To należy do sklepu. Globalny TRANSACTIONAL_EMAIL_REPLY_TO (kontakt@bubloshop.example) tylko
// dla sklepu z tej samej domeny; inny sklep bez własnej skrzynki nie dostaje cudzego adresu do odpowiedzi.
export function replyToFor(store:{contact_email?:string|null;live_url?:string|null}|null,global=env('TRANSACTIONAL_EMAIL_REPLY_TO')){
 if(store?.contact_email?.trim())return store.contact_email.trim();
 const domain=global?.split('@')[1]?.trim().toLowerCase();if(!domain||!store?.live_url)return undefined;
 try{return new URL(store.live_url).hostname.toLowerCase().replace(/^www\./,'')===domain?global:undefined;}catch{return undefined;}
}
export const formatMoney=(minor:number,currency:string)=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:currency.toUpperCase()}).format(minor/100);
export const escapeHtml=(v:string)=>v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
type Address={fullName?:string|null;addressLine1?:string|null;addressLine2?:string|null;zipCode?:string|null;countryIsoCode?:string|null;phoneNumber?:string|null;contactPerson?:string|null;address?:string|null;address2?:string|null;zip?:string|null;city?:string|null;province?:string|null;country?:string|null;mobileNo?:string|null}|null;
export type EmailContext={orderNumber:string;storeName:string;
 /** Marka sklepu do tematu (commerce_brands sklepu); brak = host adresu sklepu, a bez adresu temat bez marki. */
 brand?:string|null;storeUrl:string|null;logoUrl:string|null;productImageUrl:string|null;customerName:string|null;productName:string;quantity:number;unitAmount:number;totalAmount:number;currency:string;shippingAddress:Address;trackingNumber?:string|null;trackingStatus?:string|null;
 /** Pozycje koszyka kilku kolorów: nazwa z kolorem w języku sklepu, ilość i kwota pozycji; brak = jedna pozycja. */
 items?:{name:string;quantity:number;amount:number}[]|null;
 /** Język zamówienia: locale z metadanych zamówienia; brak = zamówienie sklepu sprzed rynków (polski szablon). */
 locale?:string|null;
 /** Wygląd ze sklepu (store-email-assets.ts): kolor marki i proporcje logo; brak koloru = neutralny grafit. */
 accent?:string|null;logoWidth?:number|null;logoHeight?:number|null;
 /** Termin dostawy zamówienia (orderDeliveryPromise: migawka z kasy albo szacunek z zamówienia; PL i kraje —
  *  w języku zamówienia); null = termin nieznany — mail go nie podaje zamiast wymyślać „do 14 dni”; pole pominięte = stała zasada
  *  sklepu w języku maila. */
 deliveryPromise?:string|null;
 /** Paczka po wysyłce (parcel-tracking.ts): etap, problem, przewoźnik ostatniej mili, dane odbioru, historia etapów i strona śledzenia
  *  na domenie sklepu. Brak = mail bez stanu paczki i bez przycisku śledzenia. */
 parcel?:ParcelContext|null;
 /** Strona „Anuluj zamówienie” na domenie sklepu (order-cancel.ts) — link w potwierdzeniu; brak = mail bez linku. */
 cancelUrl?:string|null};
export type ParcelContext={milestone:Milestone|null;problem:Milestone|null;carrier:string|null;pickup:{point?:string;code?:string;until?:string}|null;
 history:{milestone:Milestone;at:Date|string}[];trackUrl:string|null};
/** Wygląd marki bez zamówienia — dla odpowiedzi z Poczty i strony śledzenia (ten sam nagłówek, kolor i stopka co maile zamówień). */
export type BrandLook=Pick<EmailContext,'storeName'|'storeUrl'|'logoUrl'|'logoWidth'|'logoHeight'|'accent'|'brand'>;
// Oba kształty adresu: ze Stripe (fullName, zipCode) i dostawcy (contactPerson, zip); puste pola wypadają bez dziur.
export function formatShippingAddress(a:Address):string[]{
 if(!a)return [];
 const pick=(...v:(string|null|undefined)[])=>v.map(x=>x?.toString().trim()).find(Boolean)??null;
 const country=pick(a.countryIsoCode,a.country);
 return [pick(a.fullName,a.contactPerson),pick(a.addressLine1,a.address),pick(a.addressLine2,a.address2),[pick(a.zipCode,a.zip),pick(a.city)].filter(Boolean).join(' '),pick(a.province),country?({PL:'Polska'} as Record<string,string>)[country.toUpperCase()]??country:null,pick(a.phoneNumber,a.mobileNo)]
  .map(l=>l?.toString().trim()).filter((l):l is string=>Boolean(l));
}
// ── Wygląd: logo, zdjęcie produktu i kolor marki ze sklepu, tryb jasny i ciemny ──
// Tabele i style w atrybutach, bo Outlook renderuje silnikiem Worda, a Gmail obcina część CSS. Nazwy klas służą tylko trybowi
// ciemnemu: Apple Mail i iOS czytają @media (prefers-color-scheme), Outlook.com — [data-ogsc]/[data-ogsb]; Gmail sam
// przyciemnia jasny motyw. Zdjęcie produktu leży na stałej białej karcie, bo zdjęcia z AliExpress mają białe tło.
type Rgb=number[];
const rgb=(v:string):Rgb=>{const h=v.replace('#',''),f=h.length===3?[...h].map(x=>x+x).join(''):h;return [0,2,4].map(i=>parseInt(f.slice(i,i+2),16));};
const hexOf=(c:Rgb)=>'#'+c.map(v=>Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,'0')).join('');
const lum=(c:Rgb)=>{const [r,g,b]=c.map(v=>{const x=v/255;return x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;};
const ratio=(a:Rgb,b:Rgb)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+0.05)/(y+0.05);};
const mix=(a:Rgb,b:Rgb,t:number)=>a.map((v,i)=>v+(b[i]-v)*t);
const INK:Rgb=[19,19,19],WHITE:Rgb=[255,255,255],CARD_DARK:Rgb=[27,27,29];
// Kolor marki czytelny na tle (WCAG 4.5:1): przyciemniany albo rozjaśniany krokami, odcień zostaje.
const readable=(c:Rgb,bg:Rgb)=>{const to=lum(bg)>0.4?[0,0,0]:WHITE;for(let t=0;t<=1.0001;t+=0.05){const m=mix(c,to,t);if(ratio(m,bg)>=4.5)return hexOf(m);}return hexOf(to);};
const onColor=(c:Rgb)=>ratio(c,WHITE)>=ratio(c,INK)?'#ffffff':'#131313';
type Look={accent:string;onAccent:string;link:string;linkDark:string;accentDark:string;onAccentDark:string};
function look(c:Pick<EmailContext,'accent'>):Look{
 const a=rgb(c.accent&&/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c.accent)?c.accent:'#131313');
 const dark=ratio(a,CARD_DARK)>=3?a:rgb(readable(a,CARD_DARK));
 return {accent:hexOf(a),onAccent:onColor(a),link:readable(a,WHITE),linkDark:readable(a,CARD_DARK),accentDark:hexOf(dark),onAccentDark:onColor(dark)};
}
const FONT=`-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
const TABLE='role="presentation" cellpadding="0" cellspacing="0" border="0"';
function layout(c:BrandLook,l:Look,lang:string,title:string,preheader:string,body:string){
 const dark=`.bg{background-color:#0f0f10!important}.card{background-color:#1b1b1d!important}.tx{color:#f1f1ee!important}.mt{color:#a6a6a1!important}.soft{background-color:#252527!important}.line{border-color:#3a3a3d!important}.off{background-color:#3a3a3d!important}.lnk{color:${l.linkDark}!important}.btn{background-color:${l.accentDark}!important;color:${l.onAccentDark}!important}.on{background-color:${l.accentDark}!important}`;
 const ogsc=dark.replace(/\}(?=.)/g,'}\n').split('\n').map(r=>r.includes('background')?`[data-ogsb] ${r}`:`[data-ogsc] ${r}`).join('');
 // Wysokość logo zależna od proporcji: poziomy napis niski, znak z sygnetem nad napisem wyższy, żeby napis był czytelny.
 const logo=c.logoUrl?(()=>{const r=c.logoWidth&&c.logoHeight?c.logoWidth/c.logoHeight:null,h=!r?30:r>=3?32:r>=1.8?44:72,w=r?Math.min(220,Math.round(h*r)):null;
  return `<img class="logo" src="${escapeHtml(c.logoUrl!)}" alt="${escapeHtml(c.storeName)}"${w?` width="${w}" height="${h}"`:' width="150"'} style="display:block;border:0;${w?`width:${w}px;height:${h}px`:'width:150px;max-width:60%;height:auto'}">`;})()
  :`<div class="tx" style="font-size:20px;font-weight:700;letter-spacing:-.01em;color:#131313">${escapeHtml(c.storeName)}</div>`;
 let host='';try{host=c.storeUrl?new URL(c.storeUrl).host.replace(/^www\./,''):'';}catch{}
 const footer=c.storeUrl?`<a class="lnk" href="${escapeHtml(c.storeUrl)}" style="color:${l.link};text-decoration:none">${escapeHtml(host||c.storeName)}</a>`:escapeHtml(c.storeName);
 return `<!doctype html><html lang="${lang}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
<style>:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){${dark}.logo{filter:invert(1) hue-rotate(180deg)}}
${ogsc}</style>
</head>
<body class="bg" style="margin:0;padding:0;background-color:#f3f2ef;font-family:${FONT};color:#131313;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}</div>
<table ${TABLE} width="100%" class="bg" style="background-color:#f3f2ef"><tr><td align="center" style="padding:28px 12px">
<table ${TABLE} width="560" class="card" style="width:100%;max-width:560px;background-color:#ffffff;border-radius:18px;overflow:hidden">
<tr><td class="on" style="height:6px;line-height:6px;font-size:0;background-color:${l.accent}">&nbsp;</td></tr>
<tr><td style="padding:28px 32px 4px">${logo}</td></tr>
<tr><td class="tx" style="padding:4px 32px 32px;font-size:16px;line-height:1.55;color:#131313">
${body}
</td></tr>
</table>
<p class="mt" style="margin:18px 0 0;font-size:13px;color:#8a8a85">${footer}</p>
</td></tr></table>
</body></html>`;
}
const bold=(html:string,n:string)=>html.replace(escapeHtml(n),`<strong>${escapeHtml(n)}</strong>`);
const heading=(text:string)=>`<h1 class="tx" style="margin:20px 0 10px;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-.01em;color:#131313">${escapeHtml(text)}</h1>`;
// Postęp zamówienia: opłacone → wysłane → w Polsce (na rynkach „blisko Ciebie”) → doręczone, zaznaczone kolorem marki.
function progress(labels:readonly string[],done:number,l:Look){
 const width=`${Math.floor(100/labels.length)}%`;
 return `<table ${TABLE} width="100%" style="margin:22px 0 4px"><tr>${labels.map((label,i)=>{const on=i<done;
  return `<td width="${width}" valign="top" style="padding:0 ${i<labels.length-1?'6px':'0'} 0 0"><div class="${on?'on':'off'}" style="height:5px;line-height:5px;font-size:0;border-radius:3px;background-color:${on?l.accent:'#e2e1dc'}">&nbsp;</div>
<div class="${on?'tx':'mt'}" style="padding-top:8px;font-size:13px;line-height:1.3;font-weight:${on?600:400};color:${on?'#131313':'#8a8a85'}">${escapeHtml(label)}</div></td>`;}).join('')}</tr></table>`;
}
function hero(c:EmailContext){
 if(!c.productImageUrl)return '';
 return `<table ${TABLE} width="100%" style="margin:16px 0 4px;background-color:#ffffff;border-radius:16px"><tr><td align="center" style="padding:12px">
<img src="${escapeHtml(c.productImageUrl)}" alt="${escapeHtml(c.productName)}" width="260" height="260" style="display:block;border:0;width:260px;max-width:100%;height:auto;border-radius:12px">
</td></tr></table>`;
}
function orderCard(c:EmailContext,s:EmailStrings,show:(minor:number)=>string){
 const thumb=c.productImageUrl?`<td width="64" valign="top" style="width:64px;padding:0 14px 0 0"><img src="${escapeHtml(c.productImageUrl)}" alt="" width="64" height="64" style="display:block;border:0;width:64px;height:64px;border-radius:10px;background-color:#ffffff"></td>`:'';
 const unit=c.quantity>1?`<div class="mt" style="color:#6b6b66;font-size:14px">${c.quantity} × ${escapeHtml(show(c.unitAmount))}</div>`:'';
 // Kilka kolorów: każda pozycja w osobnym wierszu (kolor, ilość × cena, kwota pozycji), zdjęcie produktu przy pierwszej.
 const rows=c.items&&c.items.length>1?c.items.map((item,i)=>`<table ${TABLE} width="100%"${i?' style="margin-top:12px"':''}><tr>${i?(thumb?'<td width="64" style="width:64px;padding:0 14px 0 0"></td>':''):thumb}<td valign="top" class="tx" style="color:#131313"><div style="font-weight:600">${escapeHtml(item.name)}</div><div class="mt" style="color:#6b6b66;font-size:14px">${item.quantity} × ${escapeHtml(show(c.unitAmount))}</div></td>
<td align="right" valign="top" class="tx" style="white-space:nowrap;font-weight:600;color:#131313">${escapeHtml(show(item.amount))}</td></tr></table>`).join('\n')
  :`<table ${TABLE} width="100%"><tr>${thumb}<td valign="top" class="tx" style="color:#131313"><div style="font-weight:600">${escapeHtml(c.productName)}</div>${unit}</td>
<td align="right" valign="top" class="tx" style="white-space:nowrap;font-weight:600;color:#131313">${escapeHtml(show(c.totalAmount))}</td></tr></table>`;
 return `<table ${TABLE} width="100%" class="soft" style="margin:20px 0;background-color:#f6f5f2;border-radius:14px"><tr><td style="padding:18px">
${rows}
<table ${TABLE} width="100%" class="line" style="margin-top:16px;border-top:1px solid #e4e3de">
<tr><td class="mt" style="padding:12px 0 0;color:#6b6b66">${escapeHtml(s.delivery)}</td><td align="right" class="tx" style="padding:12px 0 0;color:#131313">${escapeHtml(s.free)}</td></tr>
<tr><td class="tx" style="padding:6px 0 0;font-size:17px;font-weight:700;color:#131313">${escapeHtml(s.total)}</td><td align="right" class="tx" style="padding:6px 0 0;font-size:17px;font-weight:700;color:#131313">${escapeHtml(show(c.totalAmount))}</td></tr>
</table></td></tr></table>`;
}
function addressCard(lines:string[],title:string){
 if(!lines.length)return '';
 return `<table ${TABLE} width="100%" class="line" style="margin:0 0 20px;border:1px solid #e4e3de;border-radius:14px"><tr><td class="tx" style="padding:16px 18px;color:#131313">
<div class="mt" style="margin-bottom:8px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#6b6b66">${escapeHtml(title)}</div>
${lines.map(x=>`<div>${escapeHtml(x)}</div>`).join('\n')}
</td></tr></table>`;
}
const button=(href:string,label:string,l:Look)=>`<table ${TABLE} style="margin:16px 0 0"><tr><td class="btn" bgcolor="${l.accent}" style="border-radius:10px;background-color:${l.accent}">
<a class="btn" href="${href}" style="display:inline-block;padding:12px 22px;border-radius:10px;font-size:15px;font-weight:600;text-decoration:none;background-color:${l.accent};color:${l.onAccent}">${escapeHtml(label)}</a></td></tr></table>`;
const muted=(html:string)=>`<p class="mt" style="margin:20px 0 0;font-size:14px;line-height:1.5;color:#6b6b66">${html}</p>`;
// Potwierdzenie umowy na trwałym nośniku (art. 21 ustawy o prawach konsumenta): prawo odstąpienia w samym mailu i linki do
// regulaminu oraz strony zwrotów z wzorem formularza. Pliki regulamin.html i returns.html ma każda wersja sklepu (store-runtime).
const legalUrl=(c:EmailContext,file:string)=>{try{return c.storeUrl?new URL(file,c.storeUrl.endsWith('/')?c.storeUrl:`${c.storeUrl}/`).href:null;}catch{return null;}};
const legalLinks=(c:EmailContext,s:EmailStrings)=>[[s.terms,legalUrl(c,'regulamin.html')],[s.returns,legalUrl(c,'returns.html')]].filter((x):x is string[]=>Boolean(x[1]));
const legalHtml=(c:EmailContext,s:EmailStrings,l:Look)=>{const links=legalLinks(c,s);
 return muted(`${escapeHtml(s.withdrawal)}${links.length?`<br>${links.map(([label,url])=>`<a class="lnk" href="${escapeHtml(url)}" style="color:${l.link}">${escapeHtml(label)}</a>`).join(' · ')}`:''}`);};
const legalText=(c:EmailContext,s:EmailStrings)=>[s.withdrawal,...legalLinks(c,s).map(([label,url])=>`${label}: ${url}`)];
// Polski szablon w tym samym kształcie co języki rynków (commerce-email-i18n.ts); jako jedyny obiecuje odpowiedź w dzień roboczy.
// promise to stała zasada dostawy sklepu, ta sama co na stronie i w regulaminie — nie szacunek AliExpress.
const PL:EmailStrings={hello:n=>`Cześć ${n},`,helloAnon:'Cześć,',confirmSubject:n=>`Zamówienie ${n} przyjęte`,confirmIntro:n=>`Dziękujemy za zamówienie ${n}. Przyjęliśmy płatność i przekazujemy paczkę do wysyłki.`,
 trackingLater:'Numer przesyłki wyślemy osobnym mailem, gdy paczka ruszy.',promise:DELIVERY_RULE.text,questions:'Gdyby coś było nie tak z zamówieniem albo płatnością, odpisz na tę wiadomość — odezwiemy się w dzień roboczy.',
 delivery:'Dostawa',free:'Gratis',total:'Razem',deliveryAddress:'Adres dostawy',trackingSubject:n=>`Paczka do zamówienia ${n} jest w drodze`,trackingIntro:n=>`Twoja paczka do zamówienia ${n} ruszyła.`,
 trackingNumber:'Numer przesyłki',track:'Śledź przesyłkę →',trackingAddress:'Paczka jedzie na adres',trackingNote:'Pierwsze skany potrafią pojawić się z kilkudniowym opóźnieniem — to normalne przy przesyłkach z zagranicy. Masz pytanie? Odpisz na tę wiadomość.',
 withdrawal:'Masz 14 dni na odstąpienie od umowy bez podania przyczyny, licząc od dnia otrzymania paczki — wystarczy odpisać na tę wiadomość.',terms:'Regulamin',returns:'Zwroty i reklamacje',steps:['Opłacone','Wysłane','Dostarczone']};
// ── Zamówienia sklepów rynków zagranicznych: ten sam układ, teksty w języku zamówienia, kwoty w jego locale ──
const foreign=(c:EmailContext)=>{const lang=c.locale?.split('-')[0];return c.locale&&lang&&lang!=='pl'?{lang,locale:c.locale}:null;};
const money=(c:EmailContext,minor:number)=>c.locale&&!c.locale.startsWith('pl')?formatLocaleMoney(minor,c.currency,c.locale):formatMoney(minor,c.currency);
function localizedAddress(c:EmailContext,locale:string){
 const a=c.shippingAddress??{};
 const code=String(a.countryIsoCode??a.country??'').toUpperCase(),phone=(a.phoneNumber??a.mobileNo??'').toString().trim();
 const lines=formatShippingAddress({...a,countryIsoCode:null,country:null,phoneNumber:null,mobileNo:null});
 let country:string|null=null;try{country=/^[A-Z]{2}$/.test(code)?new Intl.DisplayNames([locale],{type:'region'}).of(code)??code:code||null;}catch{country=code||null;}
 return [...lines,...(country?[country]:[]),...(phone?[phone]:[])];
}
// Temat z marką sklepu i numerem zamówienia (sam „Zamówienie ABC-12345678 przyjęte” bez marki
// oblewało store_mail_identity). Marka przed tematem w każdym języku, bez marki — host sklepu; marka już obecna w temacie nie wraca
// drugi raz. Nagłówek w treści zostaje bez marki (stoi pod jej logo), a wysłane dyspozycje mają zamrożony temat.
const subjectBrand=(c:EmailContext)=>{const brand=c.brand?.trim();if(brand)return brand;try{return c.storeUrl?new URL(c.storeUrl).host.replace(/^www\./i,'')||null:null;}catch{return null;}};
export function brandedSubject(subject:string,c:EmailContext){
 const brand=subjectBrand(c);if(!brand)return subject;
 const named=new RegExp(`(?:^|[^\\p{L}\\p{N}])${brand.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:$|[^\\p{L}\\p{N}])`,'iu');
 return named.test(subject)?subject:`${brand} — ${subject}`;
}
// ── Paczka po wysyłce w mailu i na stronie śledzenia: nasze zdania, nigdy surowy wpis przewoźnika ──
const dayFormat=(at:Date|string,locale:string)=>{try{return new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',timeZone:'Europe/Warsaw'}).format(new Date(at));}catch{return new Date(at).toISOString().slice(0,10);}};
/** Stan paczki dla klienta: problem ma pierwszeństwo przed postępem (klient ma wiedzieć, że trzeba coś zrobić). */
const parcelStatus=(parcel:ParcelContext|null|undefined,p:ParcelStrings)=>parcel?.problem?p.status[parcel.problem]:parcel?.milestone?p.status[parcel.milestone]:null;
/** Zapełnione kroki paska: opłacone (1), wysłane (2), w kraju odbiorcy (3), doręczone (4). */
function stepsDone(kind:EmailKind,parcel:ParcelContext|null|undefined){
 if(kind==='confirmation')return 1;
 const rank=Math.max(rankOf(parcel?.milestone),kindRank(kind));
 return rank>=rankOf('delivered')?4:rank>=rankOf('in_country')?3:2;
}
const label=(text:string)=>`<div class="mt" style="margin-bottom:6px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#6b6b66">${escapeHtml(text)}</div>`;
function trackingCard(tracking:string,status:string|null,s:EmailStrings,l:Look,trackUrl:string|null){
 if(!tracking&&!status)return '';
 return `<table ${TABLE} width="100%" class="soft" style="margin:20px 0 0;background-color:#f6f5f2;border-radius:14px"><tr><td class="tx" style="padding:18px;color:#131313">
${tracking?`${label(s.trackingNumber)}<div style="font-size:20px;font-weight:700;letter-spacing:.02em">${escapeHtml(tracking)}</div>`:''}
${status?`<div class="tx" style="margin-top:${tracking?'6px':'0'};font-size:16px;font-weight:600;color:#131313">${escapeHtml(status)}</div>`:''}
${trackUrl?button(trackUrl,s.track.replace(/\s*→$/,''),l):''}
</td></tr></table>`;
}
function pickupCard(pickup:ParcelContext['pickup'],p:ParcelStrings){
 if(!pickup||!(pickup.point||pickup.code||pickup.until))return '';
 const row=(name:string,value:string,big=false)=>`<div style="margin-top:10px">${label(name)}<div class="tx" style="color:#131313;${big?'font-size:22px;font-weight:700;letter-spacing:.06em':'font-size:16px'}">${escapeHtml(value)}</div></div>`;
 return `<table ${TABLE} width="100%" class="line" style="margin:20px 0 0;border:1px solid #e4e3de;border-radius:14px"><tr><td style="padding:8px 18px 18px">
${pickup.code?row(p.pickupCode,pickup.code,true):''}${pickup.point?row(p.pickupPoint,pickup.point):''}${pickup.until?row(p.pickupUntil,pickup.until):''}
</td></tr></table>`;
}
function historyBlock(parcel:ParcelContext|null|undefined,p:ParcelStrings,locale:string){
 const items=(parcel?.history??[]).slice(0,6);if(items.length<2)return '';
 return `<div style="margin:22px 0 0">${label(p.history)}<table ${TABLE} width="100%">${items.map((h,i)=>`<tr><td class="mt" valign="top" style="width:1%;padding:5px 14px 5px 0;white-space:nowrap;font-size:14px;color:#6b6b66">${escapeHtml(dayFormat(h.at,locale))}</td><td class="tx" valign="top" style="padding:5px 0;font-size:14px;color:#131313;${i===0?'font-weight:600':''}">${escapeHtml(p.status[h.milestone])}</td></tr>`).join('')}</table></div>`;
}
const historyText=(parcel:ParcelContext|null|undefined,p:ParcelStrings,locale:string)=>(parcel?.history??[]).length<2?[]:['',`${p.history}:`,...parcel!.history.slice(0,6).map(h=>`${dayFormat(h.at,locale)} — ${p.status[h.milestone]}`)];
function templates(c:EmailContext){
 const f=foreign(c),s=f?emailStrings(f.lang):PL,p=parcelStrings(f?.lang);
 if(!s||!p)throw Error(`Brak szablonu maila w języku ${f!.lang}; zamówienie wymaga ręcznej wiadomości.`);
 return {f,s,p,lang:f?.lang??'pl',locale:f?.locale??'pl-PL'};
}
function orderEmail(c:EmailContext,kind:EmailKind){
 const {f,s,p,lang,locale}=templates(c),cs=cancelStrings(c.locale);
 const l=look(c),show=(minor:number)=>money(c,minor),n=c.orderNumber,parcelKind=kind.startsWith('parcel_')?kind as ParcelKind:null;
 const first=c.customerName?.trim().split(/\s+/)[0],hello=first?s.hello(escapeHtml(first)):s.helloAnon,helloText=first?s.hello(first):s.helloAnon;
 const address=f?localizedAddress(c,f.locale):formatShippingAddress(c.shippingAddress),place=kind==='confirmation'?s.deliveryAddress:s.trackingAddress;
 const promise=c.deliveryPromise===undefined?s.promise:c.deliveryPromise?.trim(),later=[s.trackingLater,...(promise?[`${promise}.`]:[])].join(' ');
 const steps=[s.steps[0],s.steps[1],p.near,s.steps[2]];
 const title=kind==='confirmation'?s.confirmSubject(n):kind==='tracking'?s.trackingSubject(n):p.subject[parcelKind!](n),subject=brandedSubject(title,c);
 const intro=kind==='confirmation'?s.confirmIntro(n):kind==='tracking'?s.trackingIntro(n):p.intro[parcelKind!](n);
 const parcel=c.parcel??null,tracking=c.trackingNumber?.trim()??'',status=parcelStatus(parcel,p),trackUrl=parcel?.trackUrl??null,trackLabel=s.track.replace(/\s*→$/,'');
 // Przewoźnik ostatniej mili (tylko z białej listy), gdy paczka jest w kraju odbiorcy i dopiero do niego jedzie — klient wie, od kogo
 // przyjdzie SMS. Nie przy paczce w punkcie, doręczonej ani przy problemie („Doręczy ją InPost” pod paczką,
 // która już leży w paczkomacie, i „Doręczy ją Poczta Polska” zaraz po nieudanym doręczeniu brzmią źle).
 const moving=kind==='tracking'?parcel?.milestone:kind==='parcel_in_country'?'in_country':kind==='parcel_out_for_delivery'?'out_for_delivery':null;
 const carrier=parcel?.carrier&&!parcel.problem&&(moving==='in_country'||moving==='out_for_delivery')?p.carrier(parcel.carrier):null;
 const pickup=kind==='parcel_pickup_ready'||(kind==='tracking'&&parcel?.milestone==='pickup_ready')?parcel?.pickup??null:null;
 // Adres dostawy tylko, gdy paczka na niego jedzie: nie po doręczeniu ani przy paczce czekającej w punkcie odbioru.
 const showAddress=address.length>0&&kind!=='parcel_delivered'&&!pickup;
 const note=kind==='tracking'?s.trackingNote:kind==='parcel_out_for_delivery'?p.outNote:kind==='parcel_pickup_ready'?p.pickupNote:kind==='parcel_delivered'?p.deliveredNote:null;
 const body=kind==='confirmation'?`${hero(c)}
${heading(title)}
<p style="margin:0 0 12px">${hello}</p>
<p style="margin:0">${bold(escapeHtml(intro),n)}</p>
${progress(steps,1,l)}
${orderCard(c,s,show)}
${addressCard(address,place)}
<p style="margin:0">${escapeHtml(later)}</p>
${c.cancelUrl?muted(`${escapeHtml(cs.ask)} <a href="${escapeHtml(c.cancelUrl)}" style="color:${l.link};text-decoration:underline">${escapeHtml(cs.button)}</a>`):''}
${muted(escapeHtml(s.questions))}
${legalHtml(c,s,l)}`:`${heading(title)}
<p style="margin:0 0 12px">${hello}</p>
<p style="margin:0">${bold(escapeHtml(intro),n)}${carrier?` ${escapeHtml(carrier)}`:''}</p>
${kind==='parcel_problem'?`<p style="margin:12px 0 0;font-weight:600">${escapeHtml(p.problemNote)}</p>`:''}
${progress(steps,stepsDone(kind,parcel),l)}
${pickupCard(pickup,p)}
${trackingCard(tracking,status,s,l,trackUrl)}
${historyBlock(parcel,p,locale)}
${orderCard(c,s,show)}
${showAddress?addressCard(address,place):''}
${note?muted(escapeHtml(note)):''}
${kind==='parcel_delivered'?legalHtml(c,s,l):''}`;
 const pickupLines=pickup?[...(pickup.code?[`${p.pickupCode}: ${pickup.code}`]:[]),...(pickup.point?[`${p.pickupPoint}: ${pickup.point}`]:[]),...(pickup.until?[`${p.pickupUntil}: ${pickup.until}`]:[])]:[];
 const lines=kind==='confirmation'?[intro,later,...(c.cancelUrl?[`${cs.ask} ${cs.button}: ${c.cancelUrl}`]:[]),s.questions,...legalText(c,s)]
  :[carrier?`${intro} ${carrier}`:intro,...(kind==='parcel_problem'?['',p.problemNote]:[]),...pickupLines,...(tracking?[`${s.trackingNumber}: ${tracking}${status?` (${status})`:''}`]:status?[status]:[]),
   ...(trackUrl?[`${trackLabel}: ${trackUrl}`]:[]),...historyText(parcel,p,locale),...(note?['',note]:[]),...(kind==='parcel_delivered'?legalText(c,s):[])];
 const products=c.items&&c.items.length>1?c.items.map(item=>`${item.name} — ${item.quantity} × ${show(c.unitAmount)}`):[`${c.productName} — ${c.quantity} × ${show(c.unitAmount)}`];
 const text=[helloText,'',...lines,'',...products,`${s.delivery}: ${s.free}`,`${s.total}: ${show(c.totalAmount)}`,...(showAddress?['',`${place}:`,...address]:[]),'',c.storeUrl?`${c.storeName} ${c.storeUrl}`:c.storeName].join('\n');
 return {subject,html:layout(c,l,lang,subject,intro,body),text};
}
export const confirmationEmail=(c:EmailContext)=>orderEmail(c,'confirmation');
export const trackingEmail=(c:EmailContext)=>orderEmail(c,'tracking');
/** Mail o etapie paczki (w kraju, w doręczeniu, w punkcie, doręczona, problem) — ten sam szablon co potwierdzenie. */
export const parcelEmail=(c:EmailContext,kind:ParcelKind)=>orderEmail(c,kind);
export const emailFor=(c:EmailContext,kind:EmailKind)=>orderEmail(c,kind);
/** Strona śledzenia na domenie sklepu (link „Śledź przesyłkę” z maili): logo, kolor i stopka sklepu, stan, pasek i historia
 *  w języku zamówienia. Bez adresu dostawy i kwot — link może trafić do innej osoby niż kupujący. */
export function parcelPageHtml(c:EmailContext){
 const {s,p,lang,locale}=templates(c),l=look(c),parcel=c.parcel??null,status=parcelStatus(parcel,p);
 // Bez pierwszego wpisu przewoźnika nagłówkiem jest numer zamówienia, a pod nim jedno zdanie, że informacji jeszcze nie ma.
 const title=status??`${p.orderLabel} ${c.orderNumber}`;
 const product=`<table ${TABLE} width="100%" class="soft" style="margin:20px 0 0;background-color:#f6f5f2;border-radius:14px"><tr><td style="padding:16px 18px"><table ${TABLE} width="100%"><tr>
${c.productImageUrl?`<td width="56" valign="top" style="width:56px;padding:0 14px 0 0"><img src="${escapeHtml(c.productImageUrl)}" alt="" width="56" height="56" style="display:block;border:0;width:56px;height:56px;border-radius:10px;background-color:#ffffff"></td>`:''}
<td valign="middle" class="tx" style="color:#131313"><div style="font-weight:600">${escapeHtml(c.items&&c.items.length>1?c.items.map(i=>`${i.quantity}× ${i.name}`).join(', '):c.productName)}</div>
<div class="mt" style="font-size:14px;color:#6b6b66">${escapeHtml(p.orderLabel)} ${escapeHtml(c.orderNumber)}</div></td></tr></table></td></tr></table>`;
 const body=`${heading(title)}
${status?'':`<p class="mt" style="margin:0;color:#6b6b66">${escapeHtml(p.none)}</p>`}
${progress([s.steps[0],s.steps[1],p.near,s.steps[2]],stepsDone('tracking',parcel),l)}
${parcel?.milestone==='pickup_ready'?pickupCard(parcel.pickup,p):''}
${trackingCard(c.trackingNumber?.trim()??'',null,s,l,null)}
${historyBlock(parcel,p,locale)}
${product}`;
 return layout(c,l,lang,`${c.storeName} — ${title}`,title,body).replace('<meta charset="utf-8">','<meta charset="utf-8">\n<meta name="robots" content="noindex,nofollow">');
}
/** Strona „Anuluj zamówienie” na domenie sklepu (order-cancel.ts): wygląd maili sklepu, numer i produkt, a pod spodem pytanie
 *  z przyciskiem albo stan po anulowaniu (zwrócone, czeka na dostawcę, paczka już w drodze). Bez adresu dostawy. */
export type CancelView={state:'ask'|'done'|'pending'|'shipped'|'closed';amount:number};
export function cancelPageHtml(c:EmailContext,view:CancelView){
 const {lang}=templates(c),cs=cancelStrings(c.locale),l=look(c),amount=money(c,view.amount),n=c.orderNumber;
 const first=(t:string)=>{const i=t.indexOf('. ');return i>0?t.slice(0,i+1):t;};
 const text=view.state==='ask'?cs.confirm(amount):view.state==='done'?cs.done(n,amount):view.state==='pending'?cs.pending(n):view.state==='shipped'?first(cs.shipped(n)):first(cs.shipped(n));
 const form=view.state==='ask'?`<form method="post" style="margin:20px 0 0"><button type="submit" style="font:600 16px ${FONT};padding:12px 22px;border:0;border-radius:10px;background-color:${l.accent};color:${l.onAccent};cursor:pointer">${escapeHtml(cs.button)}</button></form>`:'';
 const body=`${heading(cs.title(n))}
<p class="tx" style="margin:0;color:#131313">${escapeHtml(text)}</p>
${form}
<p class="mt" style="margin:20px 0 0;font-size:14px;color:#6b6b66">${escapeHtml(c.items&&c.items.length>1?c.items.map(i=>`${i.quantity}× ${i.name}`).join(', '):`${c.quantity}× ${c.productName}`)}</p>`;
 return layout(c,l,lang,`${c.storeName} — ${cs.title(n)}`,cs.title(n),body).replace('<meta charset="utf-8">','<meta charset="utf-8">\n<meta name="robots" content="noindex,nofollow">');
}
// ── Odpowiedź z Poczty w szablonie sklepu, z tym samym logo i układem co pozostałe maile. Tekst operatora akapitami, pod nim cytat wiadomości klienta. Bez zdań szablonu w jakimkolwiek języku:
// operator pisze w języku klienta, a reszta (logo, kolor, stopka z adresem sklepu, cytat z nadawcą i datą) jest neutralna.
export function replyEmail(brand:BrandLook,reply:string,quote:{sender:string;at:Date|string;text:string}|null){
 const l=look(brand),paragraphs=reply.trim().split(/\n{2,}/).map(par=>`<p style="margin:0 0 14px">${escapeHtml(par.trim()).replace(/\n/g,'<br>')}</p>`).join('\n');
 const when=new Date(quote?.at??Date.now()),date=Number.isFinite(when.getTime())?when.toISOString().slice(0,16).replace('T',' '):'';
 const quoted=quote?.text?.trim()?quote.text.trim().slice(0,3000):'';
 const quoteHtml=quoted?`<div class="mt" style="margin:26px 0 6px;font-size:13px;color:#8a8a85">${escapeHtml(quote!.sender)}${date?` · ${escapeHtml(date)}`:''}</div>
<div class="mt line" style="padding:0 0 0 14px;border-left:3px solid #e4e3de;font-size:14px;line-height:1.5;color:#6b6b66">${escapeHtml(quoted).replace(/\n/g,'<br>')}</div>`:'';
 const firstLine=reply.trim().split('\n')[0]?.slice(0,140)??'';
 const html=layout(brand,l,'',brand.storeName,firstLine,`<div style="padding-top:14px">${paragraphs}</div>${quoteHtml}`).replace('<html lang="">','<html>');
 const text=[reply.trim(),'','—',brand.storeUrl?`${brand.storeName} ${brand.storeUrl}`:brand.storeName,...(quoted?['',`${quote!.sender}${date?` · ${date}`:''}:`,...quoted.split('\n').map(x=>`> ${x}`)]:[])].join('\n');
 return {html,text};
}

// ── Trwała dyspozycja wysyłki ──
export function emailErrorMessage(error:unknown){
 if(error&&typeof error==='object'&&'message' in error&&typeof (error as any).message==='string')return (error as any).message||'Nieznany błąd wysyłki wiadomości';
 return typeof error==='string'&&error.trim()?error:'Nieznany błąd wysyłki wiadomości';
}
async function transaction<T>(pool:Pool,work:(c:PoolClient)=>Promise<T>,statementTimeout=true){
 const c=await pool.connect();
 try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");if(statementTimeout)await c.query("SET LOCAL statement_timeout='20s'");const v=await work(c);await c.query('COMMIT');return v;}
 catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** notifiedRank: etap paczki, o którym mówi ten mail (podnosi store_orders.parcel_notified_rank po nadaniu); domyślnie z rodzaju. */
export type EmailCandidate={orderId:string;customerEmail:string;trackingNumber:string|null;kind:EmailKind;payload:EmailPayload;notifiedRank?:number};
export type EmailSender=(payload:EmailPayload,idempotencyKey:string)=>Promise<string>;
export type DeliveryResult={orderId:string;kind:EmailKind;status:'sent'|'already_sent'|'busy'|'deferred'|'uncertain'|'ineligible';providerMessageId?:string};
const LEASE_MS=60_000,SAFE_REPLAY_MS=23*3_600_000;// Resend pamięta klucz 24 h: kończymy wcześniej, zanim ponowienie stworzy duplikat.
const UNCERTAIN='Nie można bezpiecznie ponowić wysyłki: minęło okno potwierdzenia dostawcy. Sprawdź wiadomość w Resend.';
export async function deliverOrderEmail(pool:Pool,candidate:EmailCandidate,send:EmailSender,clock:()=>Date=()=>new Date()):Promise<DeliveryResult>{
 const result=(status:DeliveryResult['status']):DeliveryResult=>({orderId:candidate.orderId,kind:candidate.kind,status});
 const token=randomUUID();
 const claim:any=await transaction(pool,async c=>{
  const now=clock(),order=(await c.query('SELECT customer_email,paid_at,tracking_number,confirmation_email_sent_at,tracking_email_sent_at FROM store_orders WHERE id=$1 FOR UPDATE',[candidate.orderId])).rows[0];
  if(!order||!order.paid_at||!order.customer_email?.trim())return result('ineligible');
  const column=sentColumn(candidate.kind),afterShipping=candidate.kind!=='confirmation';
  if(column&&order[column])return result('already_sent');
  if(afterShipping&&!order.tracking_number?.trim())return result('ineligible');
  if(order.customer_email!==candidate.customerEmail||(afterShipping&&order.tracking_number!==candidate.trackingNumber))throw Error('Dane odbiorcy lub przesyłki zmieniły się podczas przygotowania wiadomości. Ponów odczyt.');
  await c.query('INSERT INTO store_order_email_deliveries(store_order_id,kind,payload,recipient_email,tracking_number,created_at,updated_at) VALUES($1,$2,$3::jsonb,$4,$5,$6,$6) ON CONFLICT(store_order_id,kind) DO NOTHING',[candidate.orderId,candidate.kind,json(candidate.payload),candidate.customerEmail,candidate.trackingNumber,now]);
  const d=(await c.query('SELECT * FROM store_order_email_deliveries WHERE store_order_id=$1 AND kind=$2 FOR UPDATE',[candidate.orderId,candidate.kind])).rows[0];
  if(!d)throw Error('Nie zapisano dyspozycji wiadomości');
  if(d.status==='sent')return result('already_sent');
  if(d.status==='uncertain')return result('uncertain');
  if(d.lease_until&&d.lease_until>now)return result('busy');
  if(d.next_retry_at&&d.next_retry_at>now)return result('deferred');
  const changed=d.recipient_email!==order.customer_email||(afterShipping&&d.tracking_number!==order.tracking_number);
  const expired=d.first_attempt_at&&now.getTime()-d.first_attempt_at.getTime()>=SAFE_REPLAY_MS;
  if(!d.provider_message_id&&(changed||expired)){
   const reason=changed?'Dane wiadomości zmieniły się po rozpoczęciu wysyłki. Sprawdź poprzednią wiadomość w Resend.':UNCERTAIN;
   await c.query("UPDATE store_order_email_deliveries SET status='uncertain',last_error=$2,lease_token=NULL,lease_until=NULL,next_retry_at=NULL,updated_at=$3 WHERE id=$1",[d.id,reason,now]);
   await c.query('UPDATE store_orders SET last_email_error=$2 WHERE id=$1',[candidate.orderId,reason]);
   return result('uncertain');
  }
  await c.query("UPDATE store_order_email_deliveries SET status='sending',lease_token=$2,lease_until=$3,first_attempt_at=coalesce(first_attempt_at,$4),attempt_count=attempt_count+1,next_retry_at=NULL,updated_at=$4 WHERE id=$1",[d.id,token,new Date(now.getTime()+LEASE_MS),now]);
  return d;
 });
 if(!('id' in claim))return claim;
 try{
  let providerId=claim.provider_message_id;
  if(!providerId){
   // Zamrożona treść i klucz dyspozycji: ponowienie wysyła dokładnie tę samą wiadomość.
   providerId=await send(claim.payload,`store-email/${claim.id}`);
   if(typeof providerId!=='string'||!providerId.trim())throw Error('Dostawca nie zwrócił identyfikatora wiadomości. Wynik wymaga potwierdzenia.');
   // Potwierdzenie dostawcy przed zmianą zamówienia: nieudany zapis kończy się z potwierdzenia, bez drugiego HTTP.
   const receipt=await pool.query("UPDATE store_order_email_deliveries SET provider_message_id=$3,updated_at=$4 WHERE id=$1 AND lease_token=$2 AND status='sending' RETURNING id",[claim.id,token,providerId,clock()]);
   if(receipt.rowCount!==1)throw Error('Utracono dzierżawę zapisu potwierdzenia wiadomości');
  }
  await transaction(pool,async c=>{
   await c.query('SELECT id FROM store_orders WHERE id=$1 FOR UPDATE',[candidate.orderId]);
   const saved=await c.query("UPDATE store_order_email_deliveries SET status='sent',sent_at=$3,last_error=NULL,lease_token=NULL,lease_until=NULL,next_retry_at=NULL,updated_at=$3 WHERE id=$1 AND lease_token=$2 AND provider_message_id IS NOT NULL RETURNING id",[claim.id,token,clock()]);
   if(saved.rowCount!==1)throw Error('Utracono dzierżawę zakończenia wiadomości');
   // Etap paczki z tego maila: kolejny mail o etapie idzie dopiero o wyższym (spóźniona synchronizacja nie wysyła zaległych).
   const column=sentColumn(candidate.kind),rank=candidate.notifiedRank??kindRank(candidate.kind);
   const order=column?await c.query(`UPDATE store_orders SET ${column}=$2,parcel_notified_rank=greatest(parcel_notified_rank,$3),last_email_error=NULL WHERE id=$1 RETURNING id`,[candidate.orderId,clock(),rank])
    :await c.query('UPDATE store_orders SET parcel_notified_rank=greatest(parcel_notified_rank,$2),last_email_error=NULL WHERE id=$1 RETURNING id',[candidate.orderId,rank]);
   if(order.rowCount!==1)throw Error('Nie zapisano potwierdzenia wiadomości w zamówieniu');
  });
  return {...result('sent'),providerMessageId:providerId};
 }catch(error){
  const message=emailErrorMessage(error);
  try{await transaction(pool,async c=>{
   await c.query('SELECT id FROM store_orders WHERE id=$1 FOR UPDATE',[candidate.orderId]);
   const saved=await c.query("UPDATE store_order_email_deliveries SET status='retry',last_error=$3,lease_token=NULL,lease_until=NULL,next_retry_at=$4,updated_at=$5 WHERE id=$1 AND lease_token=$2 RETURNING id",[claim.id,token,message.slice(0,1000),new Date(clock().getTime()+60_000),clock()]);
   if(saved.rowCount===1)await c.query('UPDATE store_orders SET last_email_error=$2 WHERE id=$1',[candidate.orderId,message.slice(0,1000)]);
  });}catch{/* pierwotny błąd zostaje; dzierżawa wygaśnie, a kolejny przebieg użyje potwierdzenia albo tego samego klucza */}
  throw Error(message);
 }
}
export async function sendViaResend(payload:EmailPayload,idempotencyKey:string,apiKey:string,request:typeof fetch=fetch){
 if(!apiKey.trim())throw Error('Missing RESEND_API_KEY');
 const r=await request('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
 const body:any=await r.json().catch(()=>null);
 // Treść błędu dostawcy może zawierać adresy: zostawiamy status i kategorię.
 if(!r.ok)throw Error(`Resend ${r.status}: ${typeof body?.name==='string'?body.name.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80):'request_failed'}`);
 if(typeof body?.id!=='string'||!body.id.trim())throw Error('Resend nie zwrócił identyfikatora wiadomości; wysyłka nie jest potwierdzona.');
 return body.id as string;
}
type Row={id:string;product_id:string;store_id:string;quantity:number;unit_amount:number;total_amount:number;currency:string;customer_email:string|null;metadata?:any;items?:any;store_market?:any;customer_name:string|null;shipping_address:any;tracking_number:string|null;tracking_status:string|null;
 parcel_milestone?:Milestone|null;parcel_problem?:Milestone|null;parcel_carrier?:string|null;parcel_pickup?:any;parcel_notified_rank?:number|null;
 product_name:string|null;product_ad_name:string|null;offer_name?:string|null;offer_product_name?:string|null;thumbnail_url:string|null;live_url:string|null;contact_email:string|null;mail_domain_verified:boolean|null;autonomous_build_id:string|null;brand_name:string|null;logo_url:string|null;
 published_hash?:string|null;candidate_hash?:string|null;candidate_url?:string|null;brand_palette?:any;approved_primary?:string|null};
// Kolor z zamówienia w nazwie produktu: etykieta i nazwa w języku sklepu, ta sama linia we wszystkich szablonach.
export const withVariant=(name:string,m:any)=>typeof m?.variant_name==='string'&&m.variant_name.trim()?`${name} — ${String(m.variant_label??'').trim()||'Wariant'}: ${m.variant_name.trim()}`:name;
// Kolor: paleta marki sklepu (commerce_brands — migawka z budowy), w zapasie zatwierdzona marka produktu
// (najnowsza zatwierdzona sesja marki; marki sprzed zatwierdzania liczą się jak zatwierdzone), potem theme-color sklepu.
// Niezatwierdzona propozycja w edytorze marki nie zmienia wyglądu maili działającego sklepu.
const HEX=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
export const paletteColor=(palette:any)=>{const c=palette?.primary??(Array.isArray(palette?.colors)?palette.colors.find((x:any)=>x?.role==='primary')?.hex:null);return typeof c==='string'&&HEX.test(c.trim())?c.trim():null;};
export const emailAccent=(...colors:(string|null|undefined)[])=>colors.map(c=>c?.trim()).find((c):c is string=>!!c&&HEX.test(c))??null;
// Wygląd maila z tej wersji sklepu, którą kupujący widział: opublikowanej pod adresem sklepu, a przed publikacją — kandydata
// z zakupu testowego w odbiorze (publiczny adres podglądu). Brak plików nie wstrzymuje maila: zostaje logo i miniatura z katalogu.
async function storeLook(o:Row):Promise<StoreEmailAssets|null>{
 const version=o.published_hash&&o.live_url?{hash:o.published_hash,base:o.live_url}:o.candidate_hash&&o.candidate_url?{hash:o.candidate_hash,base:o.candidate_url}:null;
 if(!o.autonomous_build_id||!version)return null;
 return ensureVersionDir(o.autonomous_build_id,version.hash).then(dir=>storeEmailAssets(dir,version.base))
  .catch(e=>{console.error('[order-emails] wygląd sklepu',o.autonomous_build_id,e instanceof Error?e.message:e);return null;});
}
function contextFor(o:Row,a:StoreEmailAssets|null=null,parcel:ParcelContext|null=null):EmailContext{
 const quantity=Number(o.quantity??1),total=Number(o.total_amount??0),unit=Number(o.unit_amount??0)||Math.round(total/Math.max(1,quantity));
 // Nazwa produktu dla klienta: ze sklepu jego rynku (oferta sklepu, store-product-name.ts), nie robocza z panelu;
 // nazwa katalogu tylko dla sklepu bez oferty kreatora.
 const base=offerProductName({name:o.offer_name,product_name:o.offer_product_name},o.brand_name)||o.product_ad_name?.trim()||o.product_name?.trim()||'Zamówienie';
 const items=Array.isArray(o.items)&&o.items.length>1?o.items.map((i:any)=>({name:withVariant(base,i),quantity:Number(i.quantity),amount:unit*Number(i.quantity)})):null;
 return {...(items?{items}:{}),orderNumber:orderNumber(o.id,o.brand_name),storeName:o.brand_name?.trim()||'Sklep',storeUrl:o.live_url??null,customerName:o.customer_name,
  ...(a?.logoUrl?{logoUrl:a.logoUrl,logoWidth:a.logoWidth,logoHeight:a.logoHeight}:{logoUrl:o.logo_url??null}),productImageUrl:a?.productImageUrl??o.thumbnail_url??null,accent:emailAccent(paletteColor(o.brand_palette),o.approved_primary,a?.accent),
  brand:o.brand_name?.trim()||null,deliveryPromise:orderDeliveryPromise(o.metadata,orderLocale(o).locale?.split('-')[0]),
  productName:withVariant(base,o.metadata),quantity,unitAmount:unit,totalAmount:total,currency:String(o.currency??'pln'),
  shippingAddress:o.shipping_address??null,trackingNumber:o.tracking_number,trackingStatus:o.tracking_status,...orderLocale(o),...(parcel?{parcel}:{}),
  cancelUrl:cancelUrl(o.live_url,o.id)};
}
/** Termin dostawy w mailu zamówienia (PL i kraje): ten z chwili zakupu, nie z bieżącej oferty — późniejsza
 *  zmiana oferty albo edycja sklepu nie zmienia obietnicy opłaconego zamówienia. Migawka kasy (delivery_promise: termin wersji strony,
 *  na której kupiono, w jej języku); zamówienie sprzed migawki — jego szacunek AliExpress z kasy (delivery_days: do 14 dni stała zasada,
 *  dłuższy znany termin ten termin; kraj — w języku zamówienia); bez żadnego z nich PL null, bo nieznanego terminu sklep nie podaje,
 *  a kraj undefined — stała zasada rynku jak dotąd (sprzedaż za granicę ponad 14 dni była wcześniej zablokowana). */
export function orderDeliveryPromise(m:any,language?:string|null):string|null|undefined{
 const saved=typeof m?.delivery_promise==='string'?m.delivery_promise.trim():'';if(saved)return saved;
 const max=/^\d+-(\d+)$/.exec(String(m?.delivery_days??''))?.[1];
 if(language&&language!=='pl')return max?deliveryPromiseFor(language,Number(max))??undefined:undefined;
 return max?deliveryPromiseText(Number(max)):null;
}
/** Język zamówienia: metadane z checkoutu (snapshot), w zapasie rynek sklepu. PL = brak (polski szablon). */
export function orderLocale(o:{metadata?:any;store_market?:any}){
 const locale=typeof o.metadata?.locale==='string'?o.metadata.locale:typeof o.store_market?.content_locale==='string'?o.store_market.content_locale:null;
 return locale&&!locale.startsWith('pl')?{locale}:{};
}
// Builder: nagłówek-dowód, że mail przyszedł z tego zamówienia; skrzynka sklepu weryfikuje go tym samym kluczem (store-inbox.ts).
export const storeReceipt=(buildId:string,orderId:string,kind:EmailKind)=>createHmac('sha256',process.env.STORE_BUILDER_SERVICE_KEY!).update(`store-mail:${buildId}:${orderId}:${kind}`).digest('hex');
// Klucz Resend należy do konta, z którego poszła wiadomość: zweryfikowana domena sklepu → STORE_RESEND_API_KEY.
export const resendKeyFor=(store:{mail_domain_verified?:boolean|null;contact_email?:string|null}|null)=>store?.mail_domain_verified&&store.contact_email?env('STORE_RESEND_API_KEY'):env('RESEND_API_KEY');
// Kolor zatwierdzonej marki produktu sklepu (zapas za paletą commerce_brands); alias r = store_build_runs sklepu.
const APPROVED_PRIMARY=`(SELECT COALESCE(bs.result->'palette'->>'primary',(SELECT x->>'hex' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(bs.result->'colors')='array' THEN bs.result->'colors' ELSE '[]' END) x WHERE x->>'role'='primary' LIMIT 1))
    FROM store_build_drafts bd JOIN app_sessions bs ON bs.product_id=bd.product_id AND bs.stage='brand' AND bs.result IS NOT NULL AND bs.status IN ('completed','partial')
     AND COALESCE(bs.result->'approval'->>'status','approved')='approved'
    WHERE bd.id=r.draft_id AND bd.source='ai' ORDER BY bs.created_at DESC,bs.id DESC LIMIT 1) AS approved_primary`;
/** Wygląd sklepu budowy skrzynki (odpowiedzi z Poczty): ta sama marka, logo, kolor i adres co maile zamówień tego sklepu. */
export async function buildLook(buildId:string):Promise<BrandLook>{
 const o=(await baza().query(`SELECT r.id AS autonomous_build_id,COALESCE(s.live_url,'https://'||l.domain||'/') AS live_url,b.name AS brand_name,b.logo_url,b.palette AS brand_palette,
   r.published_hash,r.candidate_hash,r.candidate_url,${APPROVED_PRIMARY}
  FROM store_launches l JOIN store_build_runs r ON r.id=l.build_id LEFT JOIN stores s ON s.autonomous_build_id=l.build_id LEFT JOIN commerce_brands b ON b.id=s.my_brand_id
  WHERE l.build_id=$1 ORDER BY s.payment_mode='live' DESC LIMIT 1`,[buildId])).rows[0];
 if(!o)return {storeName:'Sklep',storeUrl:null,logoUrl:null,accent:null};
 const a=await storeLook(o as Row);
 let host='';try{host=o.live_url?new URL(o.live_url).host.replace(/^www\./,''):'';}catch{}
 return {storeName:o.brand_name?.trim()||host||'Sklep',brand:o.brand_name?.trim()||null,storeUrl:o.live_url??null,...(a?.logoUrl?{logoUrl:a.logoUrl,logoWidth:a.logoWidth,logoHeight:a.logoHeight}:{logoUrl:o.logo_url??null}),
  accent:emailAccent(paletteColor(o.brand_palette),o.approved_primary,a?.accent)};
}
// Kiedy dany mail czeka na wysyłkę. Etapy paczki dopiero po mailu z numerem przesyłki i tylko bieżący etap, wyższy niż ten, o którym
// klient już wie (parcel_notified_rank) — po przerwie w synchronizacji klient dostaje jeden mail o tym, gdzie paczka jest teraz.
// Etap sprzed 14 dni nie wysyła już maila (zaległość po awarii albo imporcie to nie wiadomość dla klienta).
const SHIPPED="o.tracking_email_sent_at IS NOT NULL AND nullif(trim(o.tracking_number),'') IS NOT NULL";
function due(kind:EmailKind){
 if(kind==='confirmation')return 'o.confirmation_email_sent_at IS NULL';
 if(kind==='tracking')return "o.tracking_email_sent_at IS NULL AND nullif(trim(o.tracking_number),'') IS NOT NULL";
 if(kind==='parcel_problem')return `${SHIPPED} AND o.parcel_problem IS NOT NULL AND o.parcel_problem_at>now()-interval '14 days'`;
 const milestone=kind.slice('parcel_'.length);if(!/^[a-z_]+$/.test(milestone))throw Error('Nieznany rodzaj maila');
 // Przy otwartym problemie etap przed nim jest nieaktualny („dziś w doręczeniu” obok „nie doręczono”) — idzie sam mail o problemie,
 // a następny etap (np. odbiór w punkcie) znowu normalnie.
 return `${SHIPPED} AND o.parcel_problem IS NULL AND o.parcel_milestone='${milestone}' AND o.parcel_notified_rank<${kindRank(kind)} AND o.parcel_milestone_at>now()-interval '14 days'`;
}
/** Stan paczki do maila: etap, przewoźnik, dane odbioru, historia etapów i link do strony śledzenia na domenie sklepu. */
async function parcelContext(o:Row):Promise<ParcelContext>{
 return {milestone:o.parcel_milestone??null,problem:o.parcel_problem??null,carrier:o.parcel_carrier??null,pickup:o.parcel_pickup??null,
  history:await orderParcelHistory(o.id),trackUrl:trackingUrl(o.live_url,o.id)};
}
// Zamówienie z produktem, sklepem, marką i wersją sklepu — to samo dla maili i strony śledzenia (alias o = store_orders).
const ORDER_COLUMNS=`o.id,o.product_id,o.store_id,o.quantity,o.unit_amount,o.total_amount,o.currency,o.customer_email,o.customer_name,o.shipping_address,o.tracking_number,o.tracking_status,o.metadata,o.items,s.market AS store_market,
   o.parcel_milestone,o.parcel_problem,o.parcel_carrier,o.parcel_pickup,o.parcel_notified_rank,
   p.name AS product_name,p.ad_name AS product_ad_name,s.autonomous_offer->>'name' AS offer_name,s.autonomous_offer->>'product_name' AS offer_product_name,p.thumbnail_url,
   COALESCE(s.live_url,(SELECT 'https://'||m.domain||'/'||m.path||'/' FROM store_market_routes m WHERE m.build_id=s.autonomous_build_id),(SELECT 'https://'||l.domain||'/' FROM store_launches l WHERE l.build_id=s.autonomous_build_id AND l.domain IS NOT NULL)) AS live_url,s.contact_email,s.mail_domain_verified,s.autonomous_build_id,b.name AS brand_name,b.logo_url,b.palette AS brand_palette,r.published_hash,r.candidate_hash,r.candidate_url,
   ${APPROVED_PRIMARY}`;
const ORDER_JOINS=`LEFT JOIN commerce_products p ON p.id=o.product_id LEFT JOIN stores s ON s.id=o.store_id LEFT JOIN commerce_brands b ON b.id=s.my_brand_id LEFT JOIN store_build_runs r ON r.id=s.autonomous_build_id`;
/** Kontekst maila zamówienia ze stanem paczki — strona śledzenia (parcel-page.ts). ownerBuild: budowa domeny, z której przyszło
 *  żądanie; zamówienie innego sklepu = brak (link z cudzej domeny nie otwiera zamówienia). */
export async function orderContext(orderId:string,ownerBuild:string):Promise<EmailContext|null>{
 const o=(await baza().query(`SELECT ${ORDER_COLUMNS} FROM store_orders o ${ORDER_JOINS}
  WHERE o.id=$1 AND o.paid_at IS NOT NULL AND (s.autonomous_build_id=$2 OR EXISTS(SELECT 1 FROM store_market_routes m WHERE m.build_id=s.autonomous_build_id AND m.owner_build_id=$2))`,[orderId,ownerBuild])).rows[0] as Row|undefined;
 if(!o)return null;
 return contextFor(o,await storeLook(o),await parcelContext(o));
}
export async function sendOrderEmails({limit=20,send}:{limit?:number;send?:(payload:EmailPayload,key:string,apiKey:string)=>Promise<string>}={}){
 // Bez klucza to nie awaria: sklep sprzedaje dalej, maile czekają.
 if(!env('RESEND_API_KEY'))return {skipped:'email sending is not configured',sent:0};
 const domain=env('TRANSACTIONAL_EMAIL_DOMAIN');if(!domain)throw new CommerceError('Missing TRANSACTIONAL_EMAIL_DOMAIN',500,'EMAIL_DOMAIN_MISSING');
 if(!Number.isInteger(limit)||limit<1||limit>100)throw new CommerceError('Limit musi być liczbą całkowitą od 1 do 100',400,'INVALID_LIMIT');
 const results:Record<string,unknown>[]=[];let sent=0,failed=0;
 // Sklep testowy budowy (zakup w odbiorze) nie ma live_url: linki maila prowadzą pod adres, pod którym store-runtime opublikuje
 // sklep (domena zakupu, a wersja językowa — ścieżka rynku na wspólnej domenie). Ten sam mail dostanie potem klient.
 const pending=async(kind:EmailKind):Promise<Row[]>=>(await baza().query(`SELECT ${ORDER_COLUMNS}
  FROM store_orders o LEFT JOIN store_order_email_deliveries d ON d.store_order_id=o.id AND d.kind=$1
  ${ORDER_JOINS}
  WHERE ${due(kind)} AND o.paid_at IS NOT NULL AND nullif(trim(o.customer_email),'') IS NOT NULL
   AND (d.id IS NULL OR (d.status NOT IN ('sent','uncertain') AND (d.lease_until IS NULL OR d.lease_until<=now()) AND (d.next_retry_at IS NULL OR d.next_retry_at<=now())))
  ORDER BY o.${kind==='confirmation'?'paid_at':kind==='tracking'?'tracking_updated_at':kind==='parcel_problem'?'parcel_problem_at':'parcel_milestone_at'} ASC NULLS LAST,o.id LIMIT $2`,[kind,limit])).rows;
 for(const kind of EMAIL_KINDS)for(const o of await pending(kind)){
  let context:EmailContext,message:{subject:string;html:string;text:string};
  try{context=contextFor(o,await storeLook(o),kind==='confirmation'?null:await parcelContext(o));message=emailFor(context,kind);}
  catch(e){failed++;const error=emailErrorMessage(e);logFlow('warn','order_emails.failed','commerce-worker',{storeOrderId:o.id,kind,errorCode:'EMAIL_RENDER_FAILED',error});results.push({orderId:o.id,kind,ok:false,error});continue;}
  const storeAddress=o.mail_domain_verified?o.contact_email:null,replyTo=replyToFor(o);
  const payload:EmailPayload={from:storeAddress?namedAddress(o.brand_name,storeAddress):senderAddress(o.live_url,o.brand_name,domain),to:[o.customer_email!],...(replyTo?{reply_to:replyTo}:{}),...message,
   ...(storeAddress&&o.autonomous_build_id&&process.env.STORE_BUILDER_SERVICE_KEY?{headers:{'X-Store-Order-ID':o.id,'X-Store-Receipt':storeReceipt(o.autonomous_build_id,o.id,kind)}}:{})};
  const apiKey=resendKeyFor(o)??'';
  try{
   const r=await deliverOrderEmail(baza(),{orderId:o.id,kind,customerEmail:o.customer_email!,trackingNumber:o.tracking_number,payload,notifiedRank:kind==='tracking'?rankOf(o.parcel_milestone):kindRank(kind)},(p,key)=>(send??sendViaResend)(p,key,apiKey));
   if(r.status==='sent'){sent++;logFlow('info','order_emails.sent','commerce-worker',{storeOrderId:o.id,kind,providerMessageId:r.providerMessageId});
    // Kopia w Poczcie od razu; gdyby zapis się nie udał, dołoży ją krok kontroli doręczeń (monitorEmailDeliveries).
    await recordOutgoingCopies({orderId:o.id}).catch(e=>console.error('[order-emails] kopia w Poczcie',o.id,e instanceof Error?e.message:e));}
   else if(r.status==='uncertain')failed++;
   results.push({...r,ok:r.status!=='uncertain'});
  }catch(e){failed++;const error=emailErrorMessage(e);logFlow('warn','order_emails.failed','commerce-worker',{storeOrderId:o.id,kind,errorCode:'EMAIL_SEND_FAILED',error});results.push({orderId:o.id,kind,ok:false,error});}
 }
 if(results.length)logFlow('info','order_emails.completed','commerce-worker',{sent,failed});
 return {sent,failed,results};
}

// ── Potwierdzenie stanu wiadomości przez operatora (odczyt Resend albo jawna decyzja „nie wysłano”) ──
export class EmailOperationError extends CommerceError{constructor(message:string,status=409){super(message,status);}}
export type Receipt={id:string;to:string[];from:string;subject:string;html:string;created_at:string;last_event:string};
export type ReceiptReader=(id:string)=>Promise<Receipt>;
async function locked(c:PoolClient,orderId:string,kind:EmailKind){
 await c.query('SELECT id FROM store_orders WHERE id=$1 FOR UPDATE',[orderId]);
 const d=(await c.query('SELECT * FROM store_order_email_deliveries WHERE store_order_id=$1 AND kind=$2 FOR UPDATE',[orderId,kind])).rows[0];
 if(!d)throw new EmailOperationError('Nie znaleziono dyspozycji wiadomości',404);
 if(d.lease_until&&d.lease_until>new Date())throw new EmailOperationError('Wiadomość jest właśnie przetwarzana. Odśwież stan za chwilę.');
 return d;
}
const FAILURES:Record<string,string>={bounced:'Wiadomość została odbita',complained:'Odbiorca zgłosił spam',failed:'Dostawca nie wysłał wiadomości',suppressed:'Dostawca wstrzymał wiadomość',canceled:'Wiadomość anulowano',cancelled:'Wiadomość anulowano'};
const failureFor=(event:string)=>FAILURES[event]?`Resend: ${FAILURES[event]}. Sprawdź odbiorcę i historię w Resend.`:null;
// Nadawca porównywany bez cudzysłowów i wielkości liter: dostawca może zwrócić nazwę nadawcy w innym zapisie niż wysłany.
const senderKey=(v:unknown)=>String(v??'').replace(/"/g,'').replace(/\s+/g,' ').trim().toLowerCase();
function assertReceipt(d:any,r:Receipt,requested:string){
 const at=Date.parse(r.created_at),to=Array.isArray(r.to)?r.to.map(v=>String(v).trim().toLowerCase()).sort():[],expected=d.payload.to.map((v:string)=>v.trim().toLowerCase()).sort();
 if(r.id!==requested||JSON.stringify(to)!==JSON.stringify(expected)||senderKey(r.from)!==senderKey(d.payload.from)||r.subject!==d.payload.subject||r.html!==d.payload.html||!Number.isFinite(at)||!d.first_attempt_at||at<d.first_attempt_at.getTime()-60_000||at>Date.now()+60_000)
  throw new EmailOperationError('Wiadomość Resend nie odpowiada tej dyspozycji (odbiorca, treść lub czas). Nie zmieniono stanu.',422);
 if(typeof r.last_event!=='string'||!r.last_event)throw new EmailOperationError('Brak stanu wiadomości w Resend',502);
}
export async function verifyReceipt(pool:Pool,orderId:string,kind:EmailKind,providerId:string,correlation:string,read:ReceiptReader){
 const before=(await pool.query('SELECT * FROM store_order_email_deliveries WHERE store_order_id=$1 AND kind=$2',[orderId,kind])).rows[0];
 if(!before)throw new EmailOperationError('Nie znaleziono dyspozycji wiadomości',404);
 if(before.provider_message_id&&before.provider_message_id!==providerId)throw new EmailOperationError('Ta dyspozycja ma już inne potwierdzenie dostawcy');
 const receipt=await read(providerId);assertReceipt(before,receipt,providerId);
 return transaction(pool,async c=>{
  const d=await locked(c,orderId,kind);
  if(d.provider_message_id&&d.provider_message_id!==providerId)throw new EmailOperationError('Dyspozycja ma już inne potwierdzenie dostawcy');
  if(d.id!==before.id)throw new EmailOperationError('Dyspozycja zmieniła się podczas sprawdzania. Odśwież stan.');
  assertReceipt(d,receipt,providerId);
  const failure=failureFor(receipt.last_event),sentAt=new Date(receipt.created_at);
  await c.query("UPDATE store_order_email_deliveries SET provider_message_id=$2,provider_last_event=$3,verified_at=now(),status='sent',sent_at=$4,last_error=$5,lease_token=NULL,lease_until=NULL,next_retry_at=NULL,updated_at=now() WHERE id=$1",[d.id,providerId,receipt.last_event,sentAt,failure]);
  const column=sentColumn(kind),others='(SELECT last_error FROM store_order_email_deliveries WHERE store_order_id=$1 AND kind<>$3 AND last_error IS NOT NULL LIMIT 1)';
  if(column)await c.query(`UPDATE store_orders SET ${column}=$4,last_email_error=coalesce($2,${others}) WHERE id=$1`,[orderId,failure,kind,sentAt]);
  else await c.query(`UPDATE store_orders SET parcel_notified_rank=greatest(parcel_notified_rank,$4),last_email_error=coalesce($2,${others}) WHERE id=$1`,[orderId,failure,kind,kindRank(kind)]);
  await c.query("INSERT INTO store_order_email_decisions(store_order_id,delivery_id,kind,decision,provider_message_id,previous_status,correlation_id) VALUES($1,$2,$3,'verified_receipt',$4,$5,$6)",[orderId,d.id,kind,providerId,d.status,correlation]);
  return {status:'verified',providerMessageId:providerId,providerEvent:receipt.last_event,warning:failure};
 },false);
}
export async function confirmNotSent(pool:Pool,orderId:string,kind:EmailKind,note:string,correlation:string){
 return transaction(pool,async c=>{
  const d=await locked(c,orderId,kind);
  if(d.status!=='uncertain'||d.provider_message_id)throw new EmailOperationError('Ponowienie po decyzji operatora dotyczy wyłącznie niepotwierdzonej, wstrzymanej wiadomości');
  await c.query("INSERT INTO store_order_email_decisions(store_order_id,delivery_id,kind,decision,previous_status,note,correlation_id) VALUES($1,$2,$3,'confirmed_not_sent',$4,$5,$6)",[orderId,d.id,kind,d.status,note,correlation]);
  // Tylko jawna decyzja zwalnia niepewną próbę; worker przygotuje aktualne dane z nowym kluczem dostawcy.
  await c.query('DELETE FROM store_order_email_deliveries WHERE id=$1',[d.id]);
  await c.query('UPDATE store_orders SET last_email_error=(SELECT last_error FROM store_order_email_deliveries WHERE store_order_id=$1 AND last_error IS NOT NULL LIMIT 1) WHERE id=$1',[orderId]);
  return {status:'queued',message:'Decyzja zapisana. Worker przygotuje wiadomość z aktualnych danych zamówienia.'};
 },false);
}
export function resendReceiptReader(apiKey:string,request:typeof fetch=fetch):ReceiptReader{
 return async id=>{
  const r=await request(`https://api.resend.com/emails/${encodeURIComponent(id)}`,{headers:{Authorization:`Bearer ${apiKey}`},signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new EmailOperationError(`Nie udało się odczytać wiadomości Resend (HTTP ${r.status}). Nie zmieniono stanu.`,502);
  const body=await r.json();if(!body||typeof body!=='object')throw new EmailOperationError('Nieprawidłowa odpowiedź Resend',502);
  return body as Receipt;
 };
}
export async function emailStatus(orderId:string){
 return (await baza().query('SELECT kind,status,provider_message_id,provider_last_event,last_error,first_attempt_at,verified_at,sent_at FROM store_order_email_deliveries WHERE store_order_id=$1 ORDER BY kind',[orderId])).rows;
}
// Klucz do odczytu potwierdzenia z konta, z którego wysłano (sklep z własną domeną → STORE_RESEND_API_KEY).
export async function receiptKey(orderId:string){
 const store=(await baza().query('SELECT s.mail_domain_verified,s.contact_email FROM store_orders o JOIN stores s ON s.id=o.store_id WHERE o.id=$1',[orderId])).rows[0]??null;
 return resendKeyFor(store);
}

// ── Kontrola doręczeń i kopie w Poczcie ──
// Po nadaniu worker czyta stan każdej wiadomości w Resend (GET /emails/:id → last_event) aż do stanu końcowego, z odstępami
// 2 min → 24 h, najwyżej 72 h po nadaniu. Odbicie, spam, wstrzymanie i błąd dostawcy trafiają do last_error dyspozycji i zamówienia,
// a „Wymaga uwagi” (operator-attention.ts) pokazuje je przy zamówieniu. Każda nadana wiadomość ma też kopię w Poczcie sklepu
// (wiadomość wychodząca przy zamówieniu i produkcie) ze stanem doręczenia z Resend.
export const FINAL_EMAIL_EVENTS=new Set(['delivered','opened','clicked','bounced','complained','failed','suppressed','canceled','cancelled']);
export const FAILED_EMAIL_EVENTS=new Set(['bounced','complained','failed','suppressed','canceled','cancelled']);
export const emailFailure=failureFor;
// Stan kopii w Poczcie: zdarzenia Resend przed doręczeniem („queued”, „scheduled”) to dla nas „sent” — stany „queued”/„sending” Poczty
// oznaczają odpowiedź do wysłania (store-inbox.ts sendQueued), więc kopia nigdy ich nie dostaje.
export const copyState=(event:string|null|undefined)=>!event||['queued','scheduled','sending','sent'].includes(event)?'sent':event;
const CHECK_AFTER_S=[120,300,900,1800,3600,3*3600,6*3600,12*3600,24*3600];
const MONITOR_HOURS=72;
export type EmailEventReader=(id:string,apiKey:string)=>Promise<{last_event:string}|null>;
/** Odczyt stanu wiadomości w Resend; 404 = nie ma jej na tym koncie (null). Bez treści maila — tylko stan. */
export const resendEventReader:EmailEventReader=async(id,apiKey)=>{
 const r=await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}`,{headers:{Authorization:`Bearer ${apiKey}`},signal:AbortSignal.timeout(15000)});
 if(r.status===404)return null;
 if(!r.ok)throw Error(`Resend ${r.status}`);
 const body:any=await r.json().catch(()=>null);
 if(typeof body?.last_event!=='string'||!body.last_event)throw Error('Resend nie podał stanu wiadomości');
 return {last_event:body.last_event};
};
/** Kopie nadanych maili do klientów w Poczcie sklepu: raz na dyspozycję (delivery_id), przy budowie właściciela domeny
 *  (wersje rynków na wspólnej domenie piszą z jej adresu) i z powiązaniem z zamówieniem. Poczta ukrywa kopie zamówień testowych. */
export async function recordOutgoingCopies({orderId}:{orderId?:string}={}){
 const r=await baza().query(`INSERT INTO store_inbox_messages(id,build_id,direction,provider_id,sender,recipient,subject,body,html,state,created_at,verified_order_id,order_build_id,delivery_id,headers)
  SELECT gen_random_uuid(),ib.build_id,'out',d.provider_message_id,lower(trim(coalesce(substring(d.payload->>'from' from '<([^<>]+)>'),d.payload->>'from'))),lower(d.recipient_email),
   left(coalesce(d.payload->>'subject','(bez tematu)'),500),left(coalesce(d.payload->>'text',''),200000),left(d.payload->>'html',500000),CASE WHEN coalesce(d.provider_last_event,'') IN ('','queued','scheduled','sending','sent') THEN 'sent' ELSE d.provider_last_event END,
   coalesce(d.sent_at,now()),o.id,s.autonomous_build_id,d.id,
   jsonb_build_object('from',d.payload->>'from','to',d.payload->'to'->>0,'reply_to',d.payload->>'reply_to','order_id',o.id::text,'kind',d.kind)
  FROM store_order_email_deliveries d JOIN store_orders o ON o.id=d.store_order_id JOIN stores s ON s.id=o.store_id
  CROSS JOIN LATERAL (SELECT l.build_id FROM store_launches l WHERE l.build_id=COALESCE((SELECT m.owner_build_id FROM store_market_routes m WHERE m.build_id=s.autonomous_build_id LIMIT 1),s.autonomous_build_id)) ib
  WHERE d.status='sent' AND d.provider_message_id IS NOT NULL AND ($1::uuid IS NULL OR o.id=$1) AND NOT EXISTS(SELECT 1 FROM store_inbox_messages x WHERE x.delivery_id=d.id)
  ON CONFLICT DO NOTHING`,[orderId??null]);
 return r.rowCount??0;
}
/** Stan doręczenia nadanych wiadomości z Resend; klucz konta, z którego poszła (sklep z własną domeną → STORE_RESEND_API_KEY). */
export async function monitorEmailDeliveries({limit=25,read=resendEventReader}:{limit?:number;read?:EmailEventReader}={}){
 const copies=await recordOutgoingCopies();
 const due=(await baza().query(`SELECT d.id,d.store_order_id,d.kind,d.provider_message_id,d.provider_last_event,d.provider_check_count,d.sent_at,s.mail_domain_verified,s.contact_email
  FROM store_order_email_deliveries d JOIN store_orders o ON o.id=d.store_order_id JOIN stores s ON s.id=o.store_id
  WHERE d.status='sent' AND d.provider_message_id IS NOT NULL AND d.sent_at>now()-make_interval(hours=>$2)
   AND (d.provider_last_event IS NULL OR NOT (d.provider_last_event=ANY($3::text[]))) AND (d.provider_next_check_at IS NULL OR d.provider_next_check_at<=now())
  ORDER BY d.provider_next_check_at NULLS FIRST,d.sent_at LIMIT $1`,[limit,MONITOR_HOURS,[...FINAL_EMAIL_EVENTS]])).rows;
 const out={checked:0,delivered:0,failed:0,pending:0,errors:0,copies};
 for(const d of due){
  const primary=resendKeyFor(d)??'',other=(primary===env('STORE_RESEND_API_KEY')?env('RESEND_API_KEY'):env('STORE_RESEND_API_KEY'))??'';
  const wait=CHECK_AFTER_S[Math.min(d.provider_check_count,CHECK_AFTER_S.length-1)];
  try{
   let state=primary?await read(d.provider_message_id,primary):null;
   if(!state&&other&&other!==primary)state=await read(d.provider_message_id,other);
   const event=state?.last_event??null,failure=event?failureFor(event):null;
   await baza().query(`UPDATE store_order_email_deliveries SET provider_last_event=COALESCE($2,provider_last_event),provider_checked_at=now(),provider_check_count=provider_check_count+1,
    provider_next_check_at=now()+make_interval(secs=>$3),last_error=CASE WHEN $4::text IS NOT NULL THEN $4 ELSE last_error END,updated_at=now() WHERE id=$1`,[d.id,event,wait,failure]);
   if(failure)await baza().query('UPDATE store_orders SET last_email_error=$2 WHERE id=$1',[d.store_order_id,failure]);
   if(event)await baza().query('UPDATE store_inbox_messages SET state=$2 WHERE delivery_id=$1',[d.id,copyState(event)]);
   out.checked++;
   if(failure){out.failed++;logFlow('warn','order_emails.delivery_failed','commerce-worker',{storeOrderId:d.store_order_id,kind:d.kind,providerEvent:event});}
   else if(event&&FINAL_EMAIL_EVENTS.has(event))out.delivered++;else out.pending++;
  }catch(e){
   out.errors++;
   await baza().query('UPDATE store_order_email_deliveries SET provider_checked_at=now(),provider_check_count=provider_check_count+1,provider_next_check_at=now()+make_interval(secs=>$2) WHERE id=$1',[d.id,wait]);
   logFlow('warn','order_emails.delivery_check_failed','commerce-worker',{storeOrderId:d.store_order_id,kind:d.kind,error:emailErrorMessage(e)});
  }
 }
 return out;
}
