// Koszyk wielu kolorów: pozycje w kasie (łączenie i limity), konfiguracja kolorów koszyka (./cart.json),
// pozycje w mailach zamówienia i w zakupie do Meta.
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';
import {cartConfig} from './store-cart';
import {normalizeCheckoutItems} from './commerce-checkout';
import {variantsProblem} from './store-colors';
import {confirmationEmail,type EmailContext} from './commerce-emails';
import {purchaseEvent} from './commerce-meta';

const dirs:string[]=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});

describe('pozycje koszyka w kasie',()=>{
 it('łączy ten sam kolor i pilnuje limitów (10 kolorów, 20 sztuk, kolor w każdej pozycji)',()=>{
  const pink={sku_id:'1',name:'Różowy',label:'Kolor'},blue={sku_id:'2',name:'Niebieski',label:'Kolor'};
  expect(normalizeCheckoutItems([{variant:pink,quantity:1},{variant:blue,quantity:1},{variant:pink,quantity:2}])).toEqual({ok:true,lines:[{quantity:3,variant:pink},{quantity:1,variant:blue}]});
  expect(normalizeCheckoutItems([{quantity:2}])).toEqual({ok:true,lines:[{quantity:2}]});
  expect(normalizeCheckoutItems([{variant:pink,quantity:12},{variant:blue,quantity:9}])).toMatchObject({ok:false,code:'INVALID_QUANTITY'});
  expect(normalizeCheckoutItems([{variant:pink,quantity:21}])).toMatchObject({ok:false,code:'INVALID_QUANTITY'});
  expect(normalizeCheckoutItems([{variant:pink,quantity:1.5}])).toMatchObject({ok:false,code:'INVALID_QUANTITY'});
  expect(normalizeCheckoutItems(Array.from({length:11},(_,i)=>({variant:{sku_id:String(i+10),name:'K'+i,label:'Kolor'},quantity:1})))).toMatchObject({ok:false,code:'INVALID_CART'});
  expect(normalizeCheckoutItems([{variant:pink,quantity:1},{quantity:1}])).toMatchObject({ok:false,code:'INVALID_VARIANT'});
  expect(normalizeCheckoutItems([{variant:{sku_id:'x',name:'A',label:'B'},quantity:1}])).toMatchObject({ok:false,code:'INVALID_VARIANT'});
  expect(normalizeCheckoutItems([])).toMatchObject({ok:false});expect(normalizeCheckoutItems('x')).toMatchObject({ok:false});
 });
});

describe('konfiguracja koszyka (./cart.json)',()=>{
 it('kolory wersji ze zdjęciem z paczki, język i locale rynku, limity; bez kolorów — options null; bez stanu koszyka',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'cart-config-'));dirs.push(dir);
  await mkdir(path.join(dir,'img'));await writeFile(path.join(dir,'img/k11.webp'),'webp');
  await writeFile(path.join(dir,'product-variants.json'),JSON.stringify({label:'Farbe',options:[{sku_id:'11',name:'Rosa',image:'img/k11.webp'},{sku_id:'12',name:'Gold',image:'img/brak.webp'}]}));
  const c=await cartConfig({buildId:'00000000-0000-4000-8000-000000000000',dir,language:'de',locale:'de-DE',live:false,saleOpen:false});
  expect(c).toEqual({v:1,language:'de',locale:'de-DE',label:'Farbe',limits:{lines:10,quantity:20},options:[{sku_id:'11',name:'Rosa',image:'img/k11.webp',available:true},{sku_id:'12',name:'Gold',image:null,available:true}]});
  expect(JSON.stringify(c)).not.toMatch(/"items"|intent|attribution|orderId/);// konfiguracja nie niesie żadnego stanu koszyka
  const plain=await cartConfig({buildId:'00000000-0000-4000-8000-000000000000',dir:path.join(dir,'img'),language:null,locale:null,live:false,saleOpen:false});
  expect(plain).toEqual({v:1,language:'pl',locale:'pl-PL',label:null,options:null,limits:{lines:10,quantity:20}});
 });
 it('product-variants.json: image koloru musi być zdjęciem z paczki',()=>{
  const opts=[{sku_id:'11',label:'Pink',main:true,price:1,currency:'USD',image_asset_id:'a',image_url:null},{sku_id:'12',label:'Gold',main:false,price:1,currency:'USD',image_asset_id:'b',image_url:null}];
  const file=(o:unknown)=>({path:'product-variants.json',bytes:Buffer.from(JSON.stringify(o))});
  const ok={label:'Kolor',options:[{sku_id:'11',name:'Różowy',image:'img/k11.webp'},{sku_id:'12',name:'Złocisty'}]};
  const cart=[{path:'index.html',bytes:Buffer.from('<script src="__cart/store-cart.js" defer></script>')},{path:'js/main.js',bytes:Buffer.from('window.storeCart.checkout()')}];
  expect(variantsProblem([file(ok),{path:'img/k11.webp',bytes:Buffer.from('x')},...cart],opts)).toBeNull();
  expect(variantsProblem([file(ok)],opts)).toContain('image koloru „Różowy”');
  expect(variantsProblem([file({...ok,options:[{sku_id:'11',name:'Różowy',image:'skrypt.js'},{sku_id:'12',name:'Złocisty'}]}),{path:'skrypt.js',bytes:Buffer.from('x')}],opts)).toContain('JPG, PNG, WebP lub AVIF');
 });
});

describe('pozycje koszyka w mailu i Meta',()=>{
 const mail:EmailContext={orderNumber:'SFW-00000001',storeName:'softwren',storeUrl:'https://softwren.example/',logoUrl:null,productImageUrl:'https://softwren.example/img/og.jpg',customerName:'Anna Nowak',
  productName:'Szlafrok',quantity:3,unitAmount:62999,totalAmount:188997,currency:'pln',shippingAddress:{fullName:'Anna Nowak',addressLine1:'ul. Testowa 1',zipCode:'00-001',city:'Warszawa',countryIsoCode:'PL'},
  items:[{name:'Szlafrok — Kolor: Różowy',quantity:2,amount:125998},{name:'Szlafrok — Kolor: Złocisty',quantity:1,amount:62999}]};
 it('mail potwierdzenia wylicza pozycje z kolorem, ilością i kwotą (PL i rynek obcy)',()=>{
  const pl=confirmationEmail(mail);
  for(const part of ['Szlafrok — Kolor: Różowy','2 × 629,99','1259,98','Szlafrok — Kolor: Złocisty','1 × 629,99','1889,97'])expect(pl.html).toContain(part);
  expect(pl.text).toContain('Szlafrok — Kolor: Różowy — 2 × 629,99');expect(pl.text).toContain('Szlafrok — Kolor: Złocisty — 1 × 629,99');
  const de=confirmationEmail({...mail,locale:'de-DE',currency:'eur',items:[{name:'Bademantel — Farbe: Rosa',quantity:2,amount:125998},{name:'Bademantel — Farbe: Gold',quantity:1,amount:62999}]});
  expect(de.html).toContain('Bademantel — Farbe: Rosa');expect(de.html).toContain('Bademantel — Farbe: Gold');expect(de.text).toMatch(/Bademantel — Farbe: Rosa — 2 × 629,99\s€/);
  // Jedna pozycja: dotychczasowy wiersz (nazwa z kolorem, ilość × cena).
  const one=confirmationEmail({...mail,items:null,productName:'Szlafrok — Kolor: Różowy',quantity:2,totalAmount:125998});
  expect(one.text).toContain('Szlafrok — Kolor: Różowy — 2 × 629,99');expect(one.html).not.toContain('Złocisty');
 });
 it('zakup do Meta: num_items to suma, contents po kolorze',()=>{
  const e=purchaseEvent({kontoMeta:'k',zamowienieId:'o1',kwotaGrosze:188997,waluta:'pln',produktId:'p1',ilosc:3,pozycje:[{variant_sku_id:'11',quantity:2},{variant_sku_id:'12',quantity:1}]}) as any;
  expect(e.customData).toMatchObject({num_items:3,content_ids:['p1'],contents:[{id:'p1-11',quantity:2},{id:'p1-12',quantity:1}]});
  expect((purchaseEvent({kontoMeta:'k',zamowienieId:'o2',kwotaGrosze:100,waluta:'pln',produktId:'p1',ilosc:2}) as any).customData.contents).toEqual([{id:'p1',quantity:2}]);
 });
});
