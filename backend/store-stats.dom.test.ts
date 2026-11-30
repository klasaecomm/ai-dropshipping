// @vitest-environment happy-dom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {storeStatsTag} from './store-stats';
// Ścieżka klienta bez cookies w przeglądarce: kroki idą na <sklep>/__stats bez cookies i bez zapisu w przeglądarce,
// także bez zgody; kliknięcie kasy z niezaznaczonym regulaminem i widoczny błąd pod przyciskiem to osobne kroki.
let beacons:any[]=[];
function run(url='https://mossharbor.test/cs-cz/?utm_source=meta&fbclid=abc'){
 (window as any).happyDOM.setURL(url);
 const code=/<script data-store-stats>([\s\S]*)<\/script>/.exec(storeStatsTag('/cs-cz/__stats','product'))![1];
 (0,eval)(code);
}
const steps=()=>beacons.flatMap(b=>b.ev.map((e:any)=>[e[0],e[2]]));
beforeEach(()=>{
 vi.useFakeTimers();
 beacons=[];delete (window as any).__storeStats;localStorage.clear();
 document.body.innerHTML=`<main style="height:3000px">Sklep</main><div role="dialog" aria-modal="true" hidden><label><input type="checkbox" data-consent> Regulamin</label>
  <p data-checkout-error hidden></p><button data-checkout>Přejít k pokladně</button></div>`;
 (navigator as any).sendBeacon=vi.fn((url:string,blob:Blob)=>{blob.text().then(t=>beacons.push({url,...JSON.parse(t)}));return true;});
 delete (window as any).storeCart;
 (window as any).fetch=vi.fn(async(input:unknown)=>String(input).endsWith('/checkout')?checkoutReply():new Response('{}'));
});
let checkoutReply=()=>new Response(JSON.stringify({error:'Platba teď nejde',code:'CHECKOUT_FAILED'}),{status:422,headers:{'content-type':'application/json'}});
afterEach(()=>{vi.useRealTimers();});
const flush=async()=>{await vi.advanceTimersByTimeAsync(2000);await Promise.resolve();};

it('wejście z reklamy, koszyk, kasa bez regulaminu z błędem, zgoda i wyjście — bez cookies i zapisu w przeglądarce',async()=>{
 run();
 await flush();
 expect(beacons[0].url).toBe('/cs-cz/__stats');expect(beacons[0].v).toMatch(/^[a-z0-9]{12,16}$/);
 expect(steps()[0]).toEqual(['view',expect.objectContaining({page:'product',ad:true,back:null,consent:null})]);
 window.dispatchEvent(new CustomEvent('storecart:add',{detail:{sku:'1',quantity:1}}));
 const dialog=document.querySelector('[role=dialog]') as HTMLElement;dialog.hidden=false;
 const error=document.querySelector('[data-checkout-error]') as HTMLElement;
 (document.querySelector('[data-checkout]') as HTMLElement).click();
 error.hidden=false;error.textContent='Pro pokračování potvrď souhlas s obchodními podmínkami.';
 await flush();
 window.dispatchEvent(new CustomEvent('store:consent',{detail:'denied'}));
 // Przejście do Stripe liczy POST ./checkout (fetch strony): odmowa serwera to checkout_fail z kodem i komunikatem.
 await window.fetch('/cs-cz/checkout',{method:'POST',body:'{}'});await Promise.resolve();await Promise.resolve();
 Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));
 await flush();
 const got=steps();
 expect(got).toContainEqual(['add',{qty:1}]);
 expect(got).toContainEqual(['cart_open',null]);
 expect(got).toContainEqual(['checkout_click',{terms:false,n:1}]);
 expect(got).toContainEqual(['checkout_error',{msg:'Pro pokračování potvrď souhlas s obchodními podmínkami.'}]);
 expect(got).toContainEqual(['consent',{choice:'denied'}]);
 expect(got).toContainEqual(['checkout_start',{items:null}]);
 expect(got).toContainEqual(['checkout_fail',{code:'CHECKOUT_FAILED',msg:'Platba teď nejde'}]);
 expect(got.find(s=>s[0]==='leave')?.[1]).toMatchObject({cart:true});
 // Jeden numer wizyty na wczytanie strony; nic w cookies ani w localStorage.
 expect(new Set(beacons.map(b=>b.v)).size).toBe(1);
 expect(document.cookie).toBe('');expect(localStorage.length).toBe(0);
 Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
});

it('powrót z płatności, wcześniejsza zgoda z banera i błąd skryptu strony',async()=>{
 localStorage.setItem('store-consent-v1','granted');
 run('https://mossharbor.test/cs-cz/?checkout=cancel&checkout=cancelled&order_id=x');
 window.dispatchEvent(new ErrorEvent('error',{message:'TypeError: x is undefined',filename:'https://mossharbor.test/cs-cz/js/main.js?v=2',lineno:42}));
 await flush();
 const got=steps();
 expect(got[0]).toEqual(['view',expect.objectContaining({ad:false,back:'cancel',consent:'granted'})]);
 expect(got).toContainEqual(['error',{msg:'TypeError: x is undefined',file:'main.js',line:42}]);
});

// Sklep bez koszyka („Kup teraz” [data-buy] od razu do kasy) i koszyk w stylu [data-cart-checkout].
it('„Kup teraz” bez koszyka i koszyk [data-cart-checkout]: kliknięcie kasy, start i udane przejście do Stripe',async()=>{
 document.body.innerHTML='<main style="height:2000px"></main><div class="buy-float"><button data-buy>Kup teraz</button></div>';
 checkoutReply=()=>new Response(JSON.stringify({checkoutUrl:'https://checkout.stripe.com/c/x'}),{headers:{'content-type':'application/json'}});
 run('https://gettrailo.example/?fbclid=x');
 (document.querySelector('[data-buy]') as HTMLElement).click();
 await window.fetch('./checkout',{method:'POST',body:'{"quantity":1}'});await Promise.resolve();await Promise.resolve();
 await flush();
 let got=steps();
 expect(got).toContainEqual(['checkout_click',{terms:null,n:1}]);
 expect(got.filter(s=>s[0]==='checkout_start')).toHaveLength(1);
 expect(got).toContainEqual(['checkout_ok',null]);
 // Sklep z koszykiem: [data-buy] tylko dodaje do koszyka (jest storeCart) — kasą jest [data-cart-checkout] w panelu z aria-modal.
 const first=beacons[0].v;beacons=[];delete (window as any).__storeStats;(window as any).storeCart={count:()=>2};
 document.body.innerHTML='<button data-buy>Kup teraz</button><div class="cart" style="visibility:hidden"><aside role="dialog" aria-modal="true"><p data-cart-error hidden></p><button data-cart-checkout>Přejít k platbě</button></aside></div>';
 run('https://gettrailo.example/cs-cz/');
 (document.querySelector('[data-buy]') as HTMLElement).click();
 (document.querySelector('.cart') as HTMLElement).style.visibility='visible';
 (document.querySelector('[data-cart-checkout]') as HTMLElement).click();
 await window.fetch('./checkout',{method:'POST',body:'{}'});await Promise.resolve();await Promise.resolve();
 await flush();
 // Skrypty poprzednich „wczytań” w tym samym dokumencie testów dalej słuchają — liczymy tylko nową wizytę (ta z „view”).
 const fresh=beacons.find(b=>b.v!==first&&b.ev.some((e:any)=>e[0]==='view'))!.v;beacons=beacons.filter(b=>b.v===fresh);got=steps();
 expect(got.filter(s=>s[0]==='checkout_click')).toEqual([['checkout_click',{terms:null,n:1}]]);
 expect(got).toContainEqual(['cart_open',null]);
 expect(got).toContainEqual(['checkout_start',{items:2}]);
 delete (window as any).storeCart;
});
