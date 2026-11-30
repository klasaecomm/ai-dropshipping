// Wygląd maili zamówień: logo, zdjęcie
// i kolor marki z plików sklepu, czytelne kolory w obu motywach i zapas bez wyglądu sklepu.
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';
import {confirmationEmail,trackingEmail,type EmailContext} from './commerce-emails';
import {storeEmailAssets} from './store-email-assets';

const dirs:string[]=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
async function bundle(html:string,files:Record<string,Buffer|string>){
 const dir=await mkdtemp(path.join(tmpdir(),'mail-look-'));dirs.push(dir);
 await writeFile(path.join(dir,'index.html'),html);
 for(const [name,body] of Object.entries(files)){await mkdir(path.dirname(path.join(dir,name)),{recursive:true});await writeFile(path.join(dir,name),body);}
 return dir;
}
const png=(w:number,h:number)=>{const b=Buffer.alloc(33);b.writeUInt32BE(0x89504e47,0);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b;};
const lum=(hex:string)=>{const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(x=>x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4);return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];};
const contrast=(a:string,b:string)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+0.05)/(y+0.05);};
const base:EmailContext={orderNumber:'WND-5A10C003',storeName:'wandrell',storeUrl:'https://getwandrell.example/',logoUrl:'https://getwandrell.example/assets/brand/logo-full.png',logoWidth:777,logoHeight:571,
 productImageUrl:'https://getwandrell.example/assets/og/kompresor.jpg',customerName:'Anna Nowak',productName:'Mini kompresor do kół',quantity:1,unitAmount:60499,totalAmount:60499,currency:'pln',
 shippingAddress:{fullName:'Anna Nowak',addressLine1:'ul. Testowa 1',zipCode:'00-001',city:'Warszawa',countryIsoCode:'PL',phoneNumber:'+48500000000'},trackingNumber:'LP00123456789CN',accent:'#f06b22'};

describe('wygląd sklepu w mailu',()=>{
 it('bierze pierwsze logo PNG/JPG (z nagłówka), og:image i theme-color; pomija WebP, SVG, brakujące pliki i zdjęcia bez „logo”',async()=>{
  const dir=await bundle(`<html><head><meta name="theme-color" content="#F5BE99"><meta property="og:image" content="https://getwandrell.example/assets/og/kompresor 1.jpg"></head><body>
<img class="nav-logo" src="assets/brand/logo-head.webp" width="300" height="80" alt="wandrell">
<img src="assets/brand/logo.svg" width="900" height="100" alt="logo">
<img src="assets/brand/logo-missing.png" width="2000" height="100" alt="logo">
<img class="stage-logo-img" src="assets/brand/logo-full.png" alt="wandrell">
<img src="assets/brand/logo-word.png" width="777" height="129" alt="wandrell">
<img src="assets/img/hero-wide.jpg" width="3000" height="200" alt="Kompresor"></body></html>`,
   {'assets/brand/logo-full.png':png(777,571),'assets/brand/logo-word.png':png(777,129),'assets/brand/logo-head.webp':'x','assets/brand/logo.svg':'<svg/>','assets/img/hero-wide.jpg':'x','assets/og/kompresor 1.jpg':'x'});
  expect(await storeEmailAssets(dir,'https://getwandrell.example')).toEqual({logoUrl:'https://getwandrell.example/assets/brand/logo-full.png',logoWidth:777,logoHeight:571,
   productImageUrl:'https://getwandrell.example/assets/og/kompresor%201.jpg',accent:'#f5be99'});
 });
 it('bez logo, og:image i koloru zwraca puste pola; zły kolor nie przechodzi',async()=>{
  const dir=await bundle('<html><head><meta name="theme-color" content="red"></head><body><img src="x.png" alt="Produkt"></body></html>',{'x.png':png(10,10)});
  expect(await storeEmailAssets(dir,'https://shops.test/s/b/h/')).toEqual({logoUrl:null,logoWidth:null,logoHeight:null,productImageUrl:null,accent:null});
 });
 it('potwierdzenie ma logo w proporcjach, duże zdjęcie, pasek postępu i tryb ciemny; kolory czytelne w obu motywach',()=>{
  const {html}=confirmationEmail(base);
  // Znak z sygnetem nad napisem (777×571) jest wyższy niż sam napis (777×129), żeby napis był czytelny.
  expect(html).toContain('<img class="logo" src="https://getwandrell.example/assets/brand/logo-full.png" alt="wandrell" width="98" height="72"');
  expect(confirmationEmail({...base,logoUrl:'https://getwandrell.example/w.png',logoHeight:129}).html).toContain('width="193" height="32"');
  expect(html).toContain('alt="Mini kompresor do kół" width="260" height="260"');
  expect(html).toContain('<meta name="color-scheme" content="light dark">');expect(html).toContain('@media (prefers-color-scheme:dark)');
  expect(html).toContain('[data-ogsb] .card{background-color:#1b1b1d!important}');
  expect(html).toContain('<h1');expect(html).toContain('<strong>WND-5A10C003</strong>');
  for(const step of ['Opłacone','Wysłane','Dostarczone'])expect(html).toContain(`>${step}</div>`);
  const link=/class="lnk" href="[^"]+" style="color:(#[0-9a-f]{6})"/.exec(html)![1],dark=/\.lnk\{color:(#[0-9a-f]{6})!important\}/.exec(html)![1];
  expect(contrast(link,'#ffffff')).toBeGreaterThanOrEqual(4.5);expect(contrast(dark,'#1b1b1d')).toBeGreaterThanOrEqual(4.5);
 });
 it('numer przesyłki: przycisk w kolorze marki z czytelnym napisem; bez koloru sklepu grafit, w ciemnym motywie jaśniejszy',()=>{
  // Przycisk prowadzi do strony śledzenia na domenie sklepu, nie do global.cainiao.com.
  const parcel={milestone:null,problem:null,carrier:null,pickup:null,history:[],trackUrl:`https://getwandrell.example/track/${'A'.repeat(44)}`};
  const light=trackingEmail({...base,parcel}).html;
  expect(light).toMatch(/<a class="btn" href="https:\/\/getwandrell\.example\/track\/A{44}" style="[^"]*background-color:#f06b22;color:#131313">Śledź przesyłkę<\/a>/);
  expect(light).not.toContain('cainiao');
  const plain=trackingEmail({...base,parcel,accent:null,logoUrl:null}).html;
  expect(plain).toContain('background-color:#131313;color:#ffffff');expect(plain).not.toContain('<img class="logo"');expect(plain).toContain('>wandrell</div>');
  const btnDark=/\.btn\{background-color:(#[0-9a-f]{6})!important/.exec(plain)![1];expect(contrast(btnDark,'#1b1b1d')).toBeGreaterThanOrEqual(3);
 });
});
