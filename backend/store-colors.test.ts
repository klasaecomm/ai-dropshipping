import {describe,expect,it} from 'vitest';
import {priceForColors,variantsProblem,VARIANTS_FILE,type StoreColorOption} from './store-colors';
import {withVariant} from './commerce-emails';

const option=(sku_id:string,price:number,main=false):StoreColorOption=>({sku_id,label:sku_id,main,price,currency:'USD',image_asset_id:null,image_url:null});
const file=(value:unknown)=>({path:VARIANTS_FILE,bytes:Buffer.from(JSON.stringify(value))});
const options=[option('11',9.63,true),option('12',9.9)];
const page=(html:string)=>({path:'index.html',bytes:Buffer.from(`<!doctype html><body>${html}</body>`)});
const js=(code:string)=>({path:'js/main.js',bytes:Buffer.from(code)});
const cart=[page('<script src="__cart/store-cart.js" defer></script><script src="js/main.js" defer></script>'),js('const api = window.storeCart; api.checkout();')];

describe('kolory w sklepie',()=>{
 it('paczka z kolorami ma product-variants.json z nazwą każdego koloru i bez obcych SKU; bez kolorów pliku nie ma',()=>{
  expect(variantsProblem([],options)).toContain('pokaż wybór koloru');
  expect(variantsProblem([file({label:'Kolor',options:[{sku_id:'11',name:'Czerwony'}]})],options)).toContain('zły kształt');
  expect(variantsProblem([file({label:'Kolor',options:[{sku_id:'11',name:'Czerwony'},{sku_id:'13',name:'Zielony'}]})],options)).toContain('dokładnie kolory');
  expect(variantsProblem([file({label:'Kolor',options:[{sku_id:'11',name:'Czerwony'},{sku_id:'12',name:'czerwony'}]})],options)).toContain('muszą się różnić');
  expect(variantsProblem([file({label:'Kolor',options:[{sku_id:'12',name:'Różowy'},{sku_id:'11',name:'Czerwony'}]}),...cart],options)).toBeNull();
  expect(variantsProblem([],null)).toBeNull();expect(variantsProblem([file({label:'Kolor',options:[]})],null)).toContain('usuń go');
 });
 it('sklep z kolorami ma koszyk wielu kolorów na window.storeCart; produkt bez kolorów — bez wymogu',()=>{
  const names=file({label:'Kolor',options:[{sku_id:'12',name:'Różowy'},{sku_id:'11',name:'Czerwony'}]});
  // Dawny koszyk jednego koloru (bez wspólnej logiki) nie przechodzi — budowa wraca do poprawki z poleceniem dołączenia skryptu.
  const single=variantsProblem([names,page('<script src="js/main.js"></script>'),js('fetch("./checkout",{body:JSON.stringify({quantity,variant})})')],options);
  expect(single).toContain('<script src="__cart/store-cart.js"></script>');expect(single).toContain('window.storeCart');
  // Skrypt dołączony, ale okno koszyka go nie używa — polecenie bez ponownego dołączania skryptu.
  const unused=variantsProblem([names,page('<script src="__cart/store-cart.js" defer></script>'),js('openCart()')],options);
  expect(unused).toContain('window.storeCart');expect(unused).not.toContain('dołącz');
  // Kopia pliku w paczce albo adres spoza sklepu (/__cart, inna domena) nie liczy się jako wspólna logika.
  expect(variantsProblem([names,page('<script src="/__cart/store-cart.js"></script>'),js('window.storeCart.add()')],options)).toContain('dołącz');
  expect(variantsProblem([names,page('<script src="js/__cart/store-cart.js"></script>'),js('window.storeCart.add()')],options)).toContain('dołącz');
  expect(variantsProblem([names,page('<script src="./__cart/store-cart.js?v=1"></script>'),js('const c = window.storeCart; c.checkout()')],options)).toBeNull();
  expect(variantsProblem([page('<script src="js/main.js"></script>')],null)).toBeNull();
 });
 it('cena sklepu pokrywa najdroższy kolor w walucie głównego SKU; mail pokazuje kolor z zamówienia',()=>{
  expect(priceForColors({price:9.63,currency:'USD',color_options:options})).toMatchObject({price:9.9,priced_by_color:true});
  expect(priceForColors({price:9.63,currency:'USD',color_options:[option('11',9.63,true),{...option('12',30),currency:'CNY'}]})).toMatchObject({price:9.63});
  expect(priceForColors({price:9.63,currency:'USD'})).toEqual({price:9.63,currency:'USD'});
  expect(withVariant('Vapo — Fajka',{variant_label:'Kolor',variant_name:'Różowy'})).toBe('Vapo — Fajka — Kolor: Różowy');
  expect(withVariant('Vapo — Fajka',{})).toBe('Vapo — Fajka');
 });
});
