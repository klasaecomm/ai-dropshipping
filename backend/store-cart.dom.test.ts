// @vitest-environment happy-dom
// Logika koszyka bez wyglądu (__cart/store-cart.js → window.storeCart): pozycje po kolorach z ilościami, łączenie,
// limity, tylko kolory gotowe do zakupu, cena i suma z ./offer, zdarzenia zmian, płatność POST ./checkout {items} z kluczem
// idempotencji, powrót z kasy; koszyk osobny dla każdej przeglądarki, sklepu i wersji rynku — serwer nie zna zawartości koszyka.
import {readFileSync} from 'node:fs';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';

const CODE=readFileSync('backend/store-cart/store-cart.js','utf8');
let net:ReturnType<typeof vi.fn>,config:any,offer:any,checkout:{status:number;body:any};
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
const sp=(v:string)=>v.replace(/\u00a0/g,' ');
// Strona sklepu z <script src="<base>__cart/store-cart.js">: base to katalog wersji (korzeń domeny, /de-de/, __review/<hash>/).
async function load(page:string,script=new URL('__cart/store-cart.js',page).href){
 (window as any).happyDOM.setURL(page);delete (window as any).storeCart;
 const s=document.createElement('script');s.setAttribute('src',script);
 Object.defineProperty(document,'currentScript',{configurable:true,get:()=>s});
 (0,eval)(CODE);
 const cart=(window as any).storeCart;await cart.ready;return cart;
}
const calls=(path:string)=>net.mock.calls.filter(c=>new URL(String(c[0])).pathname.endsWith(path));
beforeEach(()=>{
 localStorage.clear();sessionStorage.clear();
 config={v:1,language:'pl',locale:'pl-PL',label:'Kolor',limits:{lines:10,quantity:20},options:[{sku_id:'11',name:'Różowy',image:'img/k11.webp',available:true},{sku_id:'12',name:'Złocisty',image:null,available:true},{sku_id:'13',name:'Morski',image:null,available:false}]};
 offer={price:62999,currency:'PLN',regular_price:83999,lowest_30d:83999,discount_pct:25,free_shipping:true,text:{price:'629,99 zł'}};
 checkout={status:200,body:{orderId:'00000000-0000-4000-8000-0000000000aa',checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_1'}};
 net=vi.fn(async(input:any)=>{const p=new URL(String(input)).pathname;return p.endsWith('/cart.json')?json(config):p.endsWith('/offer')?json(offer):json(checkout.body,checkout.status);});
 (window as any).fetch=net;
});
afterEach(()=>{vi.restoreAllMocks();});

it('kilka kolorów, każdy w swojej ilości: łączenie, +/−, usuń, suma z ./offer, zdarzenia; tylko kolory gotowe do zakupu',async()=>{
 const cart=await load('https://softwren.example/');
 expect(cart.key).toBe('store-cart:v1:softwren.example/');expect(cart.label()).toBe('Kolor');
 expect(cart.variants().map((v:any)=>[v.sku,v.available])).toEqual([['11',true],['12',true],['13',false]]);
 const seen:any[]=[],adds:any[]=[];cart.on((d:any)=>seen.push(d.reason));window.addEventListener('storecart:add',(e:any)=>adds.push(e.detail));
 const changes:any[]=[];window.addEventListener('storecart:change',(e:any)=>changes.push(e.detail));
 expect(cart.add('11',2)).toEqual({ok:true,quantity:2});expect(cart.add('12')).toEqual({ok:true,quantity:1});expect(cart.add('11',1)).toEqual({ok:true,quantity:1});
 expect(cart.add('13')).toEqual({ok:false,code:'UNAVAILABLE'});expect(cart.add('99')).toEqual({ok:false,code:'UNKNOWN_VARIANT'});expect(cart.add(null)).toEqual({ok:false,code:'VARIANT_REQUIRED'});
 expect(cart.items()).toEqual([{sku:'11',quantity:3,name:'Różowy',image:'img/k11.webp',available:true,unitAmount:62999,amount:188997,regularAmount:251997},
  {sku:'12',quantity:1,name:'Złocisty',image:null,available:true,unitAmount:62999,amount:62999,regularAmount:83999}]);
 expect([cart.count(),cart.total(),cart.regularTotal()]).toEqual([4,251996,335996]);expect(sp(cart.format(cart.total()))).toBe('2519,96 zł');
 expect(cart.setQuantity('12',3)).toEqual({ok:true,quantity:3});expect(cart.setQuantity('11',0)).toEqual({ok:true,quantity:0});
 expect(cart.items().map((i:any)=>[i.sku,i.quantity])).toEqual([['12',3]]);expect(cart.remove('12')).toEqual({ok:true,quantity:0});expect(cart.count()).toBe(0);
 expect(seen).toEqual(['add','add','add','quantity','remove','remove']);expect(changes.at(-1)).toMatchObject({reason:'remove',count:0,total:0,items:[]});
 expect(adds).toEqual([{sku:'11',quantity:2},{sku:'12',quantity:1},{sku:'11',quantity:1}]);
 // Dodawanie, zmiana i usuwanie pozycji niczego nie wysyła do serwera: tylko ./cart.json i ./offer przy wczytaniu.
 expect(net.mock.calls.map(c=>new URL(String(c[0])).pathname)).toEqual(['/cart.json','/offer']);
});

it('limity zamówienia: 20 sztuk (nadmiar przycięty z kodem) i 10 różnych kolorów',async()=>{
 config.options=Array.from({length:12},(_,i)=>({sku_id:String(100+i),name:'K'+i,image:null,available:true}));
 const cart=await load('https://softwren.example/');
 expect(cart.add('100',18)).toEqual({ok:true,quantity:18});expect(cart.add('101',5)).toEqual({ok:true,quantity:2,code:'LIMIT_QUANTITY',limit:20});
 expect(cart.add('102')).toEqual({ok:false,code:'LIMIT_QUANTITY',limit:20});expect(cart.setQuantity('101',9)).toEqual({ok:true,quantity:2,code:'LIMIT_QUANTITY',limit:20});
 cart.clear();for(let i=0;i<10;i++)expect(cart.add(String(100+i)).ok).toBe(true);
 expect(cart.add('110')).toEqual({ok:false,code:'LIMIT_LINES',limit:10});expect(cart.count()).toBe(10);
});

it('płatność: POST ./checkout {items, attribution} z kluczem na zawartość koszyka → Stripe; błąd serwera — nowy klucz; brak sieci — ten sam',async()=>{
 const assign=vi.fn();Object.defineProperty(window.location,'assign',{configurable:true,value:assign});
 const cart=await load('https://softwren.example/?utm_source=facebook&utm_campaign=120200&fbclid=IwAR_x');
 cart.add('11',2);cart.add('12',1);
 checkout={status:422,body:{error:'Ten kolor nie jest jeszcze gotowy do realizacji',code:'VARIANT_NOT_READY'}};
 await expect(cart.checkout()).rejects.toMatchObject({message:'Ten kolor nie jest jeszcze gotowy do realizacji',code:'VARIANT_NOT_READY',status:422});
 const first=calls('/checkout')[0];
 expect(String(first[0])).toBe('https://softwren.example/checkout');expect(first[1].method).toBe('POST');
 expect(JSON.parse(first[1].body)).toEqual({items:[{variant:'11',quantity:2},{variant:'12',quantity:1}],attribution:{utm_source:'facebook',utm_campaign:'120200',fbclid:'IwAR_x'}});
 const key=first[1].headers['Idempotency-Key'];expect(key).toMatch(/^cart-/);expect(assign).not.toHaveBeenCalled();
 net.mockImplementationOnce(async()=>{throw new TypeError('offline');});
 await expect(cart.checkout()).rejects.toMatchObject({code:'NETWORK'});
 const offline=calls('/checkout')[1][1].headers['Idempotency-Key'];expect(offline).not.toBe(key);
 checkout={status:200,body:{orderId:'00000000-0000-4000-8000-0000000000aa',checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_1'}};
 expect(await cart.checkout()).toEqual({checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_1',orderId:'00000000-0000-4000-8000-0000000000aa'});
 expect(calls('/checkout')[2][1].headers['Idempotency-Key']).toBe(offline);expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
 // Przerwana płatność: pozycje czekają, kolejna próba to nowy zamiar. Opłacone zamówienie tego koszyka czyści koszyk; inne zamówienie — nie.
 let back=await load('https://softwren.example/?checkout=cancel&checkout=cancelled&order_id=00000000-0000-4000-8000-0000000000aa');
 expect(back.count()).toBe(3);
 back=await load('https://softwren.example/?checkout=success&order_id=00000000-0000-4000-8000-0000000000bb');expect(back.count()).toBe(3);
 await back.checkout();
 back=await load('https://softwren.example/?checkout=success&order_id=00000000-0000-4000-8000-0000000000aa');expect(back.count()).toBe(0);
 await expect(back.checkout()).rejects.toMatchObject({code:'EMPTY_CART'});
});

it('koszyk osobny dla sklepu i wersji rynku; kolor niedostępny wypada przy wczytaniu; produkt bez kolorów — pozycja bez sku',async()=>{
 const pl=await load('https://softwren.example/');pl.add('11',2);
 const review=await load('https://softwren.example/__review/abc/');expect(review.key).toBe('store-cart:v1:softwren.example/__review/abc/');expect(review.count()).toBe(0);
 config={...config,language:'de',locale:'de-DE',label:'Farbe'};offer={...offer,currency:'EUR'};
 const de=await load('https://softwren.example/de-de/');expect(de.key).toBe('store-cart:v1:softwren.example/de-de/');expect(de.count()).toBe(0);
 de.add('12',1);expect(sp(de.format(de.total()))).toBe('629,99 €');
 expect(calls('/cart.json').map(c=>String(c[0]))).toContain('https://softwren.example/de-de/cart.json');
 // Inny sklep (inna domena) ma własny klucz i pamięć przeglądarki.
 const other=await load('https://kropkashop.example/');expect(other.key).toBe('store-cart:v1:kropkashop.example/');expect(other.count()).toBe(0);
 // Kolor przestał być dostępny: wypada z koszyka przy wczytaniu, zdarzenie ready podaje, co usunięto.
 config={...config,language:'pl',locale:'pl-PL',label:'Kolor',options:config.options.map((o:any)=>o.sku_id==='11'?{...o,available:false}:o)};
 (window as any).happyDOM.setURL('https://softwren.example/');const removed:any[]=[];
 window.addEventListener('storecart:change',(e:any)=>{if(e.detail.reason==='ready')removed.push(...(e.detail.removed??[]));});
 const again=await load('https://softwren.example/');
 expect(again.count()).toBe(0);expect(removed).toEqual([{sku:'11',name:'Różowy'}]);
 expect(JSON.parse(localStorage.getItem('store-cart:v1:softwren.example/de-de/')!).items).toEqual([{sku:'12',qty:1}]);
 config={...config,label:null,options:null};
 const plain=await load('https://gettrailo.example/');
 expect(plain.add('11')).toEqual({ok:false,code:'NO_VARIANTS'});expect(plain.add(null,2)).toEqual({ok:true,quantity:2});
 checkout={status:200,body:{checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_2'}};
 await plain.checkout({navigate:false});expect(JSON.parse(calls('/checkout').at(-1)![1].body).items).toEqual([{quantity:2}]);
});

it('druga karta tej samej przeglądarki widzi te same pozycje (zdarzenie storage)',async()=>{
 const cart=await load('https://softwren.example/');const seen:any[]=[];cart.on((d:any)=>seen.push([d.reason,d.count]));
 localStorage.setItem(cart.key,JSON.stringify({v:1,items:[{sku:'12',qty:4}],attribution:{},intent:null}));
 window.dispatchEvent(new StorageEvent('storage',{key:cart.key}));
 expect(seen).toEqual([['sync',4]]);expect(cart.items().map((i:any)=>[i.sku,i.quantity])).toEqual([['12',4]]);
});

// Pasek kasy na telefonie: przycisk poza ekranem w przewijanym oknie koszyka → rząd przycisku, błąd i zgoda przyklejone
// do dołu okna (z poprawką na dolny margines wewnętrzny); przycisk widoczny albo okno zamknięte — bez zmian w sklepie.
it('pasek kasy: przycisk pod ekranem w otwartym oknie koszyka przykleja się do dołu z polem regulaminu; widoczny — bez zmian',async()=>{
 document.body.innerHTML=`<div class="cart" role="dialog" aria-modal="true" hidden style="background:#fbf7ff"><div class="box" style="overflow-y:auto;padding-bottom:40px">
  <div class="state"><p>Szlafrok</p><label class="consent"><input type="checkbox" data-consent> Regulamin</label><p class="err" data-checkout-error hidden>Zaznacz</p>
  <div class="actions"><button data-close>Zamknij</button><button data-checkout>Przejdź do kasy</button></div></div></div></div>`;
 const box=document.querySelector('.box') as HTMLElement,row=document.querySelector('.actions') as HTMLElement,btn=document.querySelector('[data-checkout]') as HTMLElement;
 const consent=document.querySelector('.consent') as HTMLElement,err=document.querySelector('.err') as HTMLElement,cartBox=document.querySelector('.cart') as HTMLElement;
 const rect=(el:HTMLElement,r:Partial<DOMRect>)=>{el.getBoundingClientRect=()=>({top:0,bottom:0,left:0,right:0,width:0,height:0,x:0,y:0,toJSON(){},...r}) as DOMRect;};
 Object.defineProperty(box,'scrollHeight',{configurable:true,value:900});Object.defineProperty(box,'clientHeight',{configurable:true,value:560});
 const vh=window.innerHeight;
 rect(box,{bottom:vh});rect(row,{height:56});rect(err,{height:30});rect(btn,{top:vh+40,bottom:vh+96,height:56});
 await load('https://softwren.example/');
 const tick=()=>new Promise(r=>setTimeout(r,60));
 // Okno zamknięte: nic.
 window.dispatchEvent(new Event('resize'));await tick();expect(row.hasAttribute('data-store-checkout-bar')).toBe(false);
 cartBox.hidden=false;await tick();
 expect(row.hasAttribute('data-store-checkout-bar')).toBe(true);
 expect([row.style.position,row.style.bottom,consent.style.position,consent.style.bottom]).toEqual(['sticky','-40px','sticky','16px']);
 expect(row.style.backgroundColor).not.toBe('');expect(err.style.position).toBe('');
 // Komunikat o regulaminie pojawia się nad przyciskiem: zgoda wyżej o jego wysokość.
 err.hidden=false;await tick();
 expect([err.style.position,err.style.bottom,consent.style.bottom]).toEqual(['sticky','16px','46px']);
 // Sklep z przyciskiem widocznym od razu zostaje bez zmian.
 document.body.innerHTML=`<div class="cart" role="dialog" aria-modal="true"><div class="box" style="overflow-y:auto"><div class="actions"><button data-checkout>Kasa</button></div></div></div>`;
 const row2=document.querySelector('.actions') as HTMLElement;rect(document.querySelector('[data-checkout]') as HTMLElement,{top:500,bottom:556,height:56});
 window.dispatchEvent(new Event('resize'));await tick();
 expect(row2.hasAttribute('data-store-checkout-bar')).toBe(false);expect(row2.style.position).toBe('');
});

it('pasek kasy: koszyk wjeżdżający animacją — przycisk widoczny w trakcie, pod ekranem po chwili — przykleja się po ponownym sprawdzeniu',async()=>{
 document.body.innerHTML=`<button class="buy">Kup teraz</button><div class="cart" role="dialog" aria-modal="true" hidden><div class="box" style="overflow-y:auto">
  <div class="state"><p>Szlafrok</p><div class="actions"><button data-checkout>Przejdź do kasy</button></div></div></div></div>`;
 const box=document.querySelector('.box') as HTMLElement,row=document.querySelector('.actions') as HTMLElement,btn=document.querySelector('[data-checkout]') as HTMLElement;
 const vh=window.innerHeight;let bottom=vh-100;
 Object.defineProperty(box,'scrollHeight',{configurable:true,value:900});Object.defineProperty(box,'clientHeight',{configurable:true,value:560});
 box.getBoundingClientRect=()=>({top:0,bottom:vh,left:0,right:0,width:0,height:vh,x:0,y:0,toJSON(){}}) as DOMRect;
 btn.getBoundingClientRect=()=>({top:bottom-56,bottom,left:0,right:0,width:0,height:56,x:0,y:0,toJSON(){}}) as DOMRect;
 await load('https://softwren.example/');
 const buy=document.querySelector('.buy') as HTMLElement;buy.addEventListener('click',()=>{(document.querySelector('.cart') as HTMLElement).hidden=false;});
 buy.click();await new Promise(r=>setTimeout(r,60));
 expect(row.hasAttribute('data-store-checkout-bar')).toBe(false);
 // Koniec animacji: przycisk ląduje pod ekranem, bez kolejnej zmiany atrybutów.
 bottom=vh+60;await new Promise(r=>setTimeout(r,450));
 expect(row.hasAttribute('data-store-checkout-bar')).toBe(true);expect(row.style.position).toBe('sticky');
});

it('pasek kasy: zdjęcie w koszyku doczytane później spycha przycisk pod ekran — pasek po zdarzeniu load',async()=>{
 document.body.innerHTML=`<div class="cart" role="dialog" aria-modal="true"><div class="box" style="overflow-y:auto"><img class="photo" alt="">
  <div class="actions"><button data-checkout>Przejdź do kasy</button></div></div></div>`;
 const box=document.querySelector('.box') as HTMLElement,row=document.querySelector('.actions') as HTMLElement,btn=document.querySelector('[data-checkout]') as HTMLElement;
 const vh=window.innerHeight;let bottom=vh-100;
 Object.defineProperty(box,'scrollHeight',{configurable:true,value:900});Object.defineProperty(box,'clientHeight',{configurable:true,value:560});
 box.getBoundingClientRect=()=>({top:0,bottom:vh,left:0,right:0,width:0,height:vh,x:0,y:0,toJSON(){}}) as DOMRect;
 btn.getBoundingClientRect=()=>({top:bottom-56,bottom,left:0,right:0,width:0,height:56,x:0,y:0,toJSON(){}}) as DOMRect;
 await load('https://softwren.example/');
 await new Promise(r=>setTimeout(r,1000));expect(row.hasAttribute('data-store-checkout-bar')).toBe(false);
 bottom=vh+80;(document.querySelector('.photo') as HTMLElement).dispatchEvent(new Event('load'));await new Promise(r=>setTimeout(r,60));
 expect(row.style.position).toBe('sticky');
});

// Oznaczenia w stylu sklepów sprzed kontraktu data-checkout: [data-cart-checkout] i [data-cart-error] w panelu
// koszyka z aria-modal; zamknięty koszyk ukryty visibility:hidden rodzica — pasek działa tak samo.
it('pasek kasy: przycisk [data-cart-checkout] (trailo) pod ekranem przykleja się razem z komunikatem [data-cart-error]',async()=>{
 document.body.innerHTML=`<div class="cart" data-cart style="visibility:hidden"><aside class="cart-panel" role="dialog" aria-modal="true" style="overflow-y:auto;background:#eef">
  <ul data-cart-list><li>Kompresor</li></ul><div class="cart-summary"><p class="cart-error" data-cart-error role="alert" hidden>Błąd</p>
  <div class="pay"><button data-cart-checkout>Przejdź do płatności</button></div></div></aside></div>`;
 const panel=document.querySelector('.cart-panel') as HTMLElement,row=document.querySelector('.pay') as HTMLElement,btn=document.querySelector('[data-cart-checkout]') as HTMLElement;
 const err=document.querySelector('[data-cart-error]') as HTMLElement,cart=document.querySelector('.cart') as HTMLElement;
 const rect=(el:HTMLElement,r:Partial<DOMRect>)=>{el.getBoundingClientRect=()=>({top:0,bottom:0,left:0,right:0,width:0,height:0,x:0,y:0,toJSON(){},...r}) as DOMRect;};
 Object.defineProperty(panel,'scrollHeight',{configurable:true,value:900});Object.defineProperty(panel,'clientHeight',{configurable:true,value:560});
 const vh=window.innerHeight;rect(panel,{bottom:vh});rect(row,{height:52});rect(err,{height:24});rect(btn,{top:vh+30,bottom:vh+82,height:52});
 await load('https://gettrailo.example/');
 const tick=()=>new Promise(r=>setTimeout(r,60));
 window.dispatchEvent(new Event('resize'));await tick();expect(row.hasAttribute('data-store-checkout-bar')).toBe(false);
 cart.style.visibility='visible';cart.classList.add('is-open');await tick();
 expect(row.hasAttribute('data-store-checkout-bar')).toBe(true);expect([row.style.position,row.style.bottom]).toEqual(['sticky','0px']);
 err.hidden=false;window.dispatchEvent(new Event('resize'));await tick();
 expect([err.style.position,err.style.bottom]).toEqual(['sticky','52px']);
});
