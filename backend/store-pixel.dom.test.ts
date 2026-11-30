// @vitest-environment happy-dom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {storePixelTag,type StorePixel} from './store-pixel';
// Zachowanie skryptu piksela w przeglądarce: nic do Meta przed zgodą, kolejka zdarzeń po „Akceptuję”, eventID zakupu jak w CAPI.
const PRODUCT='5f0c3a52-8d5e-4a8c-9a59-3f1a2b3c4d5e',ORDER='0b0c3a52-8d5e-4a8c-9a59-3f1a2b3c4d5e';
const base:StorePixel={pixelId:'1000000000000001',productId:PRODUCT,language:'pl',page:'product',purchase:null};
let net:ReturnType<typeof vi.fn>;
function run(p:StorePixel,url='https://pikselek.example/'){
 (window as any).happyDOM.setURL(url);
 const code=/<script data-store-pixel>([\s\S]*)<\/script>/.exec(storePixelTag(p))![1];
 (0,eval)(code);
}
const fbScripts=()=>[...document.querySelectorAll('script')].filter(s=>s.src.includes('connect.facebook.net'));
const banner=()=>document.querySelector('store-consent')?.shadowRoot??null;
const button=(root:ShadowRoot,v:string)=>root.querySelector(`button[data-v="${v}"]`) as HTMLButtonElement;
const calls=()=>((window as any).fbq?.queue??[]).map((a:IArguments)=>[...a]);
beforeEach(()=>{
 const dom=(window as any).happyDOM;dom.settings.disableJavaScriptFileLoading=true;dom.settings.handleDisabledFileLoadingAsSuccess=true;dom.setURL('https://pikselek.example/');
 localStorage.clear();document.head.innerHTML='';document.body.innerHTML='<main>Sklep</main><footer>stopka</footer>';
 for(const k of ['__storePixel','fbq','_fbq'])delete (window as any)[k];
 const json=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
 net=vi.fn(async(input:any)=>String(input).endsWith('/offer')?json({price:12999,currency:'PLN'}):json({checkoutUrl:'https://checkout.stripe.com/x'}));
 (window as any).fetch=net;
});
afterEach(()=>{vi.useRealTimers();});

it('przed zgodą: baner z równorzędnymi przyciskami, bez skryptu Meta i bez cookies; „Tylko niezbędne” niczego nie ładuje',()=>{
 run(base);
 const root=banner()!;expect(root).not.toBeNull();
 expect(button(root,'granted').textContent).toBe('Akceptuję');expect(button(root,'denied').textContent).toBe('Tylko niezbędne');
 expect(button(root,'granted').className).toBe(button(root,'denied').className);
 expect(root.querySelector('[role=region]')!.getAttribute('aria-label')).toBe('Pliki cookies');
 expect(root.querySelector('a')!.getAttribute('href')).toBe('privacy.html');
 expect(fbScripts()).toHaveLength(0);expect((window as any).fbq).toBeUndefined();expect(document.cookie).not.toContain('_fbp');
 button(root,'denied').click();
 expect(localStorage.getItem('store-consent-v1')).toBe('denied');expect((root.querySelector('.box') as HTMLElement).hidden).toBe(true);
 expect(fbScripts()).toHaveLength(0);expect((window as any).fbq).toBeUndefined();
});

it('po „Akceptuję”: fbevents.js, init z pikselem sklepu i kolejka PageView → ViewContent z ceną z ./offer → AddToCart z koszyka → InitiateCheckout z ilością',async()=>{
 run(base);
 await window.fetch('./offer');await new Promise(r=>setTimeout(r,0));
 // Koszyk wielu kolorów: dodanie (storecart:add z __cart/store-cart.js) → AddToCart; płatność {items} → suma sztuk kolorów.
 window.dispatchEvent(new CustomEvent('storecart:add',{detail:{sku:'12',quantity:1}}));
 await window.fetch('./checkout',{method:'POST',headers:{'Idempotency-Key':'k-123'},body:JSON.stringify({items:[{variant:'12',quantity:1},{variant:'13',quantity:1}]})});
 await window.fetch('./checkout',{method:'POST',headers:{'Idempotency-Key':'k-7'},body:JSON.stringify({quantity:3,variant:'12'})});
 expect((window as any).fbq).toBeUndefined();
 button(banner()!,'granted').click();
 expect(localStorage.getItem('store-consent-v1')).toBe('granted');
 expect(fbScripts().map(s=>s.src)).toEqual(['https://connect.facebook.net/en_US/fbevents.js']);
 expect(calls()).toEqual([
  ['init','1000000000000001'],
  ['track','PageView',{},{eventID:expect.stringMatching(/^pv-[0-9a-f]{24}$/)}],
  ['track','ViewContent',{content_ids:[PRODUCT],content_type:'product',value:129.99,currency:'PLN'},{eventID:expect.stringMatching(/^vc-[0-9a-f]{24}$/)}],
  ['track','AddToCart',{content_ids:[PRODUCT],content_type:'product',num_items:1,value:129.99,currency:'PLN'},{eventID:expect.stringMatching(/^atc-[0-9a-f]{24}$/)}],
  ['track','InitiateCheckout',{content_ids:[PRODUCT],content_type:'product',num_items:2,value:259.98,currency:'PLN'},{eventID:'ic-k-123'}],
  ['track','InitiateCheckout',{content_ids:[PRODUCT],content_type:'product',num_items:3,value:389.97,currency:'PLN'},{eventID:'ic-k-7'}],
 ]);
});

it('zapisana zgoda: piksel od razu, bez banera; POST ./checkout dostaje _fbp/_fbc w nagłówkach',async()=>{
 localStorage.setItem('store-consent-v1','granted');
 document.cookie='_fbp=fb.1.1761645600000.1234567890; path=/';document.cookie='_fbc=fb.1.1761645600000.IwAR2_ab-C; path=/';
 run(base);
 expect(banner()).toBeNull();expect(fbScripts()).toHaveLength(1);expect(calls().slice(0,2)).toEqual([['init','1000000000000001'],['track','PageView',{},{eventID:expect.stringMatching(/^pv-/)}]]);
 await window.fetch('./checkout',{method:'POST',headers:{'Idempotency-Key':'k-9','Content-Type':'application/json'},body:'{"quantity":1}'});
 const init=net.mock.calls.at(-1)![1];const headers=new Headers(init.headers);
 expect(headers.get('x-meta-fbp')).toBe('fb.1.1761645600000.1234567890');expect(headers.get('x-meta-fbc')).toBe('fb.1.1761645600000.IwAR2_ab-C');
 expect(headers.get('idempotency-key')).toBe('k-9');expect(init.body).toBe('{"quantity":1}');
 // Inne adresy i GET bez zmian.
 await window.fetch('https://checkout.stripe.com/checkout',{method:'POST'});expect(net.mock.calls.at(-1)![1]).toEqual({method:'POST'});
 // Wycofanie zgody: consent revoke i usunięcie cookies piksela.
 (window as any).happyDOM.setURL('https://pikselek.example/#cookies');window.dispatchEvent(new Event('hashchange'));
 button(banner()!,'denied').click();
 expect(calls().at(-1)).toEqual(['consent','revoke']);expect(document.cookie).not.toContain('_fbp');expect(document.cookie).not.toContain('_fbc');
});

it('powrót z kasy: Purchase z eventID „zakup-<zamówienie>” wysłany raz, bez ViewContent',()=>{
 vi.useFakeTimers();
 localStorage.setItem('store-consent-v1','granted');
 const p={...base,purchase:{event_id:`zakup-${ORDER}`,value:259.98,currency:'PLN',quantity:2}};
 run(p,`https://pikselek.example/?checkout=success&order_id=${ORDER}`);vi.advanceTimersByTime(5000);
 expect(calls()).toEqual([
  ['init','1000000000000001'],['track','PageView',{},{eventID:expect.stringMatching(/^pv-/)}],
  ['track','Purchase',{content_ids:[PRODUCT],content_type:'product',value:259.98,currency:'PLN',num_items:2,contents:[{id:PRODUCT,quantity:2}]},{eventID:`zakup-${ORDER}`}],
 ]);
 // Odświeżenie strony podziękowania nie wysyła zakupu drugi raz.
 for(const k of ['__storePixel','fbq','_fbq'])delete (window as any)[k];
 run(p,`https://pikselek.example/?checkout=success&order_id=${ORDER}`);vi.advanceTimersByTime(5000);
 expect(calls().filter((c:any[])=>c[1]==='Purchase')).toHaveLength(0);
});

it('polityka prywatności: blok z opisem piksela, stanem zgody i przyciskiem zmiany przed stopką',()=>{
 localStorage.setItem('store-consent-v1','denied');
 run({...base,page:'privacy'},'https://pikselek.example/privacy.html');
 expect(banner()).toBeNull();
 const host=document.querySelector('store-consent-settings')!;expect(host.nextElementSibling?.tagName).toBe('FOOTER');
 const root=host.shadowRoot!;
 expect(root.querySelector('h2')!.textContent).toBe('Pliki cookies Meta (piksel)');
 expect(root.textContent).toContain('Zgoda na pliki cookies Meta: nieudzielona.');
 (root.querySelector('button') as HTMLButtonElement).click();
 button(banner()!,'granted').click();
 expect(root.textContent).toContain('Zgoda na pliki cookies Meta: udzielona.');expect(fbScripts()).toHaveLength(1);
});

it('po zgodzie każde zdarzenie poza zakupem idzie też na serwer sklepu (Conversions API) z tym samym eventID i _fbp/_fbc; bez zgody nic',async()=>{
 vi.useFakeTimers();
 const p={...base,events:'/__meta/event'};
 const server=()=>net.mock.calls.filter((c:any[])=>String(c[0])==='/__meta/event').map((c:any[])=>({init:c[1],body:JSON.parse(c[1].body)}));
 run(p);vi.advanceTimersByTime(5000);
 expect(server()).toHaveLength(0);
 document.cookie='_fbp=fb.1.1761645600000.1234567890; path=/';document.cookie='_fbc=fb.1.1761645600000.IwAR2_ab-C; path=/';
 button(banner()!,'granted').click();vi.advanceTimersByTime(10);
 const fb=calls().filter((c:any[])=>c[0]==='track');
 expect(server().map(x=>x.body)).toEqual(fb.map((c:any[])=>({name:c[1],event_id:c[3].eventID,url:'https://pikselek.example/',data:c[2],fbp:'fb.1.1761645600000.1234567890',fbc:'fb.1.1761645600000.IwAR2_ab-C'})));
 expect(server().map(x=>x.body.name)).toEqual(['PageView','ViewContent']);
 expect(server()[0].init).toMatchObject({method:'POST',keepalive:true,credentials:'omit',headers:{'content-type':'application/json'}});
 // Wycofanie zgody: kolejne zdarzenia już nie idą na serwer.
 (window as any).happyDOM.setURL('https://pikselek.example/#cookies');window.dispatchEvent(new Event('hashchange'));button(banner()!,'denied').click();
 window.dispatchEvent(new CustomEvent('storecart:add',{detail:{sku:'12',quantity:1}}));vi.advanceTimersByTime(5000);
 expect(server().map(x=>x.body.name)).toEqual(['PageView','ViewContent']);
});

it('zakup z powrotu z kasy nie idzie na serwer z przeglądarki (wysyła go serwer po webhooku Stripe)',()=>{
 vi.useFakeTimers();localStorage.setItem('store-consent-v1','granted');document.cookie='_fbp=fb.1.1761645600000.1234567890; path=/';
 run({...base,events:'/__meta/event',purchase:{event_id:`zakup-${ORDER}`,value:10,currency:'PLN',quantity:1}},`https://pikselek.example/?checkout=success&order_id=${ORDER}`);vi.advanceTimersByTime(5000);
 const sent=net.mock.calls.filter((c:any[])=>String(c[0])==='/__meta/event').map((c:any[])=>JSON.parse(c[1].body).name);
 expect(sent).toEqual(['PageView']);
});

it('baner nie zasłania otwartego koszyka (okno aria-modal) i wraca po jego zamknięciu',async()=>{
 document.body.innerHTML='<main>Sklep</main><div class="cart" role="dialog" aria-modal="true" hidden><label><input type="checkbox" data-consent> Regulamin</label><button data-checkout>Przejdź do kasy</button></div><footer>stopka</footer>';
 run(base);
 const box=banner()!.querySelector('.box') as HTMLElement;
 expect(box.hidden).toBe(false);expect(box.style.visibility).toBe('');
 const cart=document.querySelector('.cart') as HTMLElement;
 cart.hidden=false;await new Promise(r=>setTimeout(r,800));
 expect(box.style.visibility).toBe('hidden');expect(box.hidden).toBe(false);
 cart.hidden=true;await new Promise(r=>setTimeout(r,800));
 expect(box.style.visibility).toBe('');
 // Wybór zgody nadal działa jak wcześniej.
 button(banner()!,'denied').click();expect(box.hidden).toBe(true);
});
