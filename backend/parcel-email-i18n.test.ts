import {describe,expect,it} from 'vitest';
import {MARKET_PROFILES} from '../shared/markets';
import {emailLanguages} from './commerce-email-i18n';
import {PARCEL_KINDS,parcelLanguages,parcelStrings} from './parcel-email-i18n';
import {confirmationEmail,emailFor,parcelPageHtml,replyEmail,trackingEmail,type EmailContext,type ParcelContext} from './commerce-emails';
// Maile o paczce w każdym języku rynków: komplet tekstów, nasze zdania zamiast wpisów przewoźnika, żadnego śladu
// AliExpress/Cainiao, przycisk do strony śledzenia na domenie sklepu.
const n='BBL-C0DE0001',track='https://bubloshop.example/track/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const SUPPLIER=/aliexpress|cainiao|alibaba|\bchin|东莞|mayong|linehual|customs clearance|package delivered/i;
const POLISH=/Dziękujemy|Zamówienie|zamówieni|przesyłk|Paczka|paczk|odezwiemy|Doręcz|doręcz|Śledź|W Polsce|Razem|\bzł\b/;
const parcel=(o:Partial<ParcelContext>={}):ParcelContext=>({milestone:'in_country',problem:null,carrier:'Poczta Polska',pickup:null,trackUrl:track,
 history:[{milestone:'in_country',at:'2026-10-01T04:36:14Z'},{milestone:'in_transit',at:'2026-09-29T06:35:00Z'},{milestone:'shipped',at:'2026-09-28T18:11:13Z'}],...o});
const base=(locale:string|null,country='PL'):EmailContext=>({orderNumber:n,storeName:'Bublo',brand:'Bublo',storeUrl:'https://bubloshop.example',logoUrl:'https://bubloshop.example/logo.png',logoWidth:300,logoHeight:100,
 productImageUrl:'https://bubloshop.example/opt/product-card.png',customerName:'Anna Testowa',productName:'Pianka do kanapy',quantity:1,unitAmount:8799,totalAmount:8799,currency:locale?'eur':'pln',
 shippingAddress:{fullName:'Anna Testowa',addressLine1:'Ul. Przykładowa 9a/9',zipCode:'00-950',city:'Testowo',countryIsoCode:country,phoneNumber:'+48500000000'},
 trackingNumber:'AP00000000000001',trackingStatus:'Import customs clearance complete',...(locale?{locale}:{}),parcel:parcel()});

describe('teksty paczki — cały katalog rynków',()=>{
 it('każdy język maili zamówień ma teksty paczki, każdy temat i wstęp zawiera numer zamówienia',()=>{
  expect(parcelLanguages.sort()).toEqual([...emailLanguages].sort());
  for(const lang of ['pl',...emailLanguages]){
   const p=parcelStrings(lang)!;expect(p,lang).toBeTruthy();
   for(const k of PARCEL_KINDS){expect(p.subject[k](n),`${lang}.${k}`).toContain(n);expect(p.intro[k](n),`${lang}.${k}`).toContain(n);}
   for(const v of Object.values(p.status))expect(v.trim(),lang).not.toBe('');
   if(lang!=='en'&&lang!=='pl')for(const k of ['outNote','pickupNote','deliveredNote','problemNote','history','none'] as const)expect(p[k],`${lang}.${k}`).not.toBe(parcelStrings('en')![k]);
  }
 });
});

describe('maile paczki — wygląd i treść',()=>{
 it('PL: zamiast angielskiego wpisu i linku Cainiao — nasz etap, przewoźnik, historia i strona śledzenia sklepu',()=>{
  const m=trackingEmail(base(null));
  expect(m.subject).toBe(`Bublo — Paczka do zamówienia ${n} jest w drodze`);
  for(const out of [m.html,m.text])expect(out).not.toMatch(SUPPLIER);
  expect(m.html).toContain(`href="${track}"`);expect(m.html).toContain('>W Polsce</div>');expect(m.html).toContain('Doręczy ją Poczta Polska.');
  expect(m.html).toContain('Historia przesyłki');expect(m.html).toMatch(/1 października<\/td><td[^>]*>W Polsce/);
  expect(m.text).toContain(`Śledź przesyłkę: ${track}`);expect(m.text).toContain('29 września — W drodze');
  // Pasek: opłacone, wysłane i „W Polsce” zapełnione kolorem marki, „Doręczone” jeszcze nie.
  expect((m.html.match(/class="on"/g)??[]).length).toBe(3+1);
 });
 it('każdy etap w każdym języku: temat z marką, bez polskich zdań na rynkach i bez śladu dostawcy',()=>{
  const markets=[{locale:null,country:'PL',lang:'pl'},...MARKET_PROFILES.filter(m=>m.language!=='pl').map(m=>({locale:m.content_locale,country:m.country,lang:m.language}))];
  for(const m of markets)for(const kind of ['tracking',...PARCEL_KINDS] as const){
   const c=base(m.locale,m.country);
   if(kind==='parcel_pickup_ready')c.parcel=parcel({milestone:'pickup_ready',pickup:{point:'Paczkomat GDA12M',code:'482913',until:'12.11.2026'}});
   if(kind==='parcel_problem')c.parcel=parcel({milestone:'out_for_delivery',problem:'delivery_failed'});
   if(kind==='parcel_delivered')c.parcel=parcel({milestone:'delivered'});
   const e=emailFor(c,kind),p=parcelStrings(m.lang)!;
   expect(e.subject,`${m.lang} ${kind}`).toMatch(/^Bublo — /);expect(e.subject).toContain(n);
   for(const out of [e.html,e.text])expect(out,`${m.lang} ${kind}`).not.toMatch(SUPPLIER);
   if(m.lang!=='pl')for(const out of [e.html,e.text])expect(out,`${m.lang} ${kind}`).not.toMatch(POLISH);
   expect(e.html,`${m.lang} ${kind}`).toContain(`>${p.near}</div>`);
   // Paczka w punkcie: kod i punkt, bez „doręczy ją …” i bez adresu, na który „paczka jedzie”.
   if(kind==='parcel_pickup_ready'){expect(e.html).toContain('482913');expect(e.text).toContain(`${p.pickupCode}: 482913`);
    for(const out of [e.html,e.text]){expect(out,`${m.lang} ${kind}`).not.toContain(p.carrier('Poczta Polska'));expect(out,`${m.lang} ${kind}`).not.toContain('9a/9');}}
   if(kind==='parcel_problem'){expect(e.html).toContain(p.problemNote);expect(e.html).toContain(p.status.delivery_failed);
    for(const out of [e.html,e.text])expect(out,`${m.lang} ${kind}`).not.toContain(p.carrier('Poczta Polska'));}
   if(kind==='parcel_in_country')expect(e.html,`${m.lang} ${kind}`).toContain(p.carrier('Poczta Polska'));
   if(kind==='parcel_delivered'){expect((e.html.match(/class="on"/g)??[]).length).toBe(4+1);expect(e.html).not.toContain(p.carrier('Poczta Polska'));}
  }
 });
 it('potwierdzenie ma ten sam czterokrokowy pasek, z jednym zapełnionym krokiem',()=>{
  const m=confirmationEmail({...base(null),parcel:null});
  for(const step of ['Opłacone','Wysłane','W Polsce','Dostarczone'])expect(m.html).toContain(`>${step}</div>`);
  expect((m.html.match(/class="on"/g)??[]).length).toBe(1+1);
 });
 it('bez strony śledzenia (sklep bez domeny) mail nie ma przycisku ani linku do przewoźnika',()=>{
  const m=trackingEmail({...base(null),parcel:parcel({trackUrl:null,milestone:null,history:[]})});
  expect(m.html).not.toContain('class="btn"');expect(m.text).not.toContain('http://');expect(m.html).not.toMatch(SUPPLIER);
 });
 it('strona śledzenia: stan, historia, bez adresu dostawy, telefonu i kwot',()=>{
  const html=parcelPageHtml({...base(null),parcel:parcel({milestone:'out_for_delivery'})});
  expect(html).toContain('W doręczeniu');expect(html).toContain('Historia przesyłki');expect(html).toContain('noindex');
  for(const secret of ['Przykładowa','500000000','87,99'])expect(html).not.toContain(secret);
  expect(html).not.toMatch(SUPPLIER);
  // Przed pierwszym wpisem przewoźnika: nagłówek z numerem zamówienia i jedno zdanie o braku informacji (nie dwa razy to samo).
  const empty=parcelPageHtml({...base(null),parcel:parcel({milestone:null,history:[]})});
  expect(empty).toContain(`>Zamówienie ${n}</h1>`);expect(empty.split('Przewoźnik nie przekazał jeszcze').length-1).toBe(1);
 });
});

describe('odpowiedź z Poczty w szablonie sklepu',()=>{
 it('logo, kolor marki i stopka sklepu, akapity operatora i cytat klienta — bez znaczników z treści',()=>{
  const {html,text}=replyEmail({storeName:'Bublo',brand:'Bublo',storeUrl:'https://bubloshop.example',logoUrl:'https://bubloshop.example/logo.png',logoWidth:300,logoHeight:100,accent:'#f06b22'},
   'Dzień dobry,\npaczka jest już w Polsce.\n\nPozdrawiamy <b>zespół</b>',{sender:'anna@example.com',at:'2026-10-02T10:00:00Z',text:'Gdzie jest moja paczka?'});
  expect(html).toContain('<img class="logo" src="https://bubloshop.example/logo.png"');expect(html).toContain('background-color:#f06b22');
  expect(html).toContain('<p style="margin:0 0 14px">Dzień dobry,<br>paczka jest już w Polsce.</p>');expect(html).toContain('&lt;b&gt;zespół&lt;/b&gt;');
  expect(html).toContain('anna@example.com · 2026-10-02 10:00');expect(html).toContain('Gdzie jest moja paczka?');expect(html).toContain('href="https://bubloshop.example"');
  expect(text).toBe('Dzień dobry,\npaczka jest już w Polsce.\n\nPozdrawiamy <b>zespół</b>\n\n—\nBublo https://bubloshop.example\n\nanna@example.com · 2026-10-02 10:00:\n> Gdzie jest moja paczka?');
 });
});
