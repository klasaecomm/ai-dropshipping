import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {builderCommerce,promoTick,promoSwitchAt,promoRegular,promoStartAt} from './commerce-builder';
import {priceDisplay,lowestBefore,checkoutRoute,type PriceRow} from './commerce-checkout';
import {commercePublic} from './commerce-routes';
import {commerceTick} from './commerce-worker';
import {stripeSignature,TEST_WEBHOOK,financialReads} from './test-fixtures/commerce';
import {commerce} from './store-runtime';
import {offerView as storefrontView} from './store-pricing';
import {commerceDb,resetCommerce,rows,one,commerceEnv,routeFetch,fakeStripe,LIVE_KEY,TEST_KEY,BFF} from './test-fixtures/commerce';
import {fulfillmentPayload} from './commerce-fulfillment';
import {financeReport} from './commerce-finance';
const financeView=()=>financeReport(null,null);
// Sprzedaż sklepów z kreatora w procesie: oferta zmienna z historią cen, faza startowa i promocja (Omnibus), poprawka 5.
const DAY=86_400_000;
const row=(unit:number,daysAgo:number,regular:number|null=null,currency='pln'):PriceRow=>({id:0,unit_amount:unit,regular_amount:regular,currency,valid_from:new Date(Date.UTC(2026,9,10)-daysAgo*DAY),source:'t',stripe_price_id:'price_x'});
describe('najniższa cena z 30 dni przed obniżką (czysta funkcja)',()=>{
 it('cena ręczna 839,99 → 629,99 → 419,99: przekreślona to poprzednia cena z historii',()=>{
  const at=new Date(Date.UTC(2026,9,10));
  expect(promoRegular([row(83999,5)],62999,'pln',at)).toBe(83999);
  const second=[row(83999,5),row(62999,2,83999)];
  expect(promoRegular(second,41999,'pln',at)).toBe(62999);
  expect(priceDisplay([...second,row(41999,0,62999)])).toMatchObject({price:41999,regular_price:62999,discount_pct:33});
  expect(promoRegular([row(62999,5)],83999,'pln',at)).toBeNull();// podwyżka to nie obniżka
 });
 it('krótsza sprzedaż niż 30 dni: najniższa od początku oferowania',()=>{
  expect(priceDisplay([row(11099,7),row(8699,0,11099)])).toMatchObject({price:8699,regular_price:11099,lowest_30d:11099,discount_pct:22,free_shipping:true});
 });
 it('cena sprzed ponad 30 dni nie liczy się do najniższej',()=>{
  expect(priceDisplay([row(7000,60),row(11099,35),row(8699,0,1)])?.lowest_30d).toBe(11099);
 });
 it('niższa cena w oknie 30 dni obniża przekreślenie do prawdziwej najniższej',()=>{
  expect(priceDisplay([row(11099,25),row(9500,20),row(11099,10),row(8699,0,1)])).toMatchObject({regular_price:9500,lowest_30d:9500,discount_pct:8});
 });
 it('cena obowiązująca w chwili rozpoczęcia okna liczy się, choć ustalona wcześniej',()=>{
  expect(lowestBefore([row(9000,40),row(11099,5)],new Date(Date.UTC(2026,9,10)),'pln')).toBe(9000);
 });
 it('kolejna obniżka w promocji liczy się od nowa: przekreślona to poprzednia cena promocyjna',()=>{
  expect(priceDisplay([row(11099,20),row(8699,10,11099),row(7999,0,8699)])).toMatchObject({price:7999,regular_price:8699,lowest_30d:8699,discount_pct:8});
 });
 it('podwyżka po obniżce kończy przekreślenie (klient płacił niedawno mniej), także poniżej dawnej ceny regularnej',()=>{
  expect(priceDisplay([row(11099,20),row(8699,10,11099),row(9500,0,11099)])).toMatchObject({price:9500,regular_price:null,lowest_30d:null,discount_pct:null});
  expect(priceDisplay([row(11099,20),row(8699,10,11099),row(12000,0,11099)])).toMatchObject({price:12000,regular_price:null,lowest_30d:null,discount_pct:null});
  // Kolejna obniżka po podwyżce liczy najniższą z 30 dni przed nią — także niedawną cenę promocyjną.
  expect(priceDisplay([row(11099,20),row(8699,10,11099),row(9500,5,11099),row(8499,0,11099)])).toMatchObject({price:8499,regular_price:8699,lowest_30d:8699,discount_pct:2});
 });
 it('bez fazy promocji, bez historii albo w innej walucie nie ma przekreślenia',()=>{
  expect(priceDisplay([row(11099,10),row(8699,0)])).toMatchObject({price:8699,regular_price:null});
  expect(priceDisplay([])).toBeNull();
  expect(priceDisplay([row(5000,10,null,'eur'),row(8699,0,1)])).toMatchObject({regular_price:null});
 });
 it('STORE_PROMO_AFTER_DAYS jest w jednym miejscu (domyślnie 7)',()=>{
  const start=new Date('2026-10-01T00:00:00Z');
  expect(promoSwitchAt(start).toISOString()).toBe('2026-10-08T00:00:00.000Z');
  vi.stubEnv('STORE_PROMO_AFTER_DAYS','14');expect(promoSwitchAt(start).toISOString()).toBe('2026-10-15T00:00:00.000Z');
  vi.stubEnv('STORE_PROMO_AFTER_DAYS','nie');expect(promoSwitchAt(start).toISOString()).toBe('2026-10-08T00:00:00.000Z');vi.unstubAllEnvs();
 });
});
describe.skipIf(!process.env.TEST_DATABASE_URL)('commerce kreatora w procesie — PostgreSQL i atrapy Stripe/BFF',()=>{
 let stripe:ReturnType<typeof fakeStripe>,net:ReturnType<typeof routeFetch>,sourcing:any,build:string,source:string;
 const offer=(o:Record<string,unknown>={})=>({name:'Bublo — Pianka',unit_amount:8699,regular_amount:11099,currency:'pln',cogs_amount:2200,shipping_amount:0,shipping_countries:['PL'],merchant:{name:'Bublo',contact_email:'kontakt@pianka.example'},...o});
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);vi.stubEnv("COMMERCE_PUBLIC","on");stripe=fakeStripe();build=randomUUID();source=randomUUID();
  sourcing={localProductId:'x',sources:[{sourceId:7,type:'PRIMARY',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'200'}]};
  net=routeFetch({'https://api.stripe.com':stripe.handler,[`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json(sourcing),[`${BFF}/bff/aliexpress/product-mappings`]:()=>Response.json({ok:true}),
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'pianka.example',status:'verified'}]})});
  vi.stubGlobal('fetch',net.fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 const call=(body:Record<string,unknown>)=>builderCommerce({build_id:build,...body});
 const prepare=()=>call({action:'prepare',source:'ai',source_product_id:source,snapshot:{product:{name:'Pianka',thumbnail_url:'https://cdn/p.jpg'}}});
 const history=async(mode:'live'|'test')=>(await baza().query('SELECT h.unit_amount,h.regular_amount,h.source,h.stripe_price_id FROM store_price_history h JOIN autonomous_store_builds b ON h.store_id=CASE WHEN $2=\'live\' THEN b.live_store_id ELSE b.test_store_id END WHERE b.build_id=$1 AND h.mode=$2 ORDER BY h.id',[build,mode])).rows;
 const age=async(days:number)=>baza().query("UPDATE store_price_history SET valid_from=valid_from-make_interval(days=>$1)",[days]);
 async function published(){
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});
  await call({action:'fulfillment'});await call({action:'offer',offer:offer()});
  return call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://pianka.example/'});
 }
 it('prepare jest idempotentne: produkt z AI z jawnym mapowaniem i dwa sklepy (test/live) z realizacją ręczną',async()=>{
  const first=await prepare(),again=await prepare();expect(again.test_store_id).toBe(first.test_store_id);
  expect(await rows('autonomous_product_map','source_product_id')).toEqual([{source:'ai',source_product_id:source,product_id:first.product_id}]);
  expect((await rows('stores','payment_mode')).map(s=>[s.payment_mode,s.fulfillment_mode,s.autonomous_build_id])).toEqual([['live','manual',build],['test','manual',build]]);
  await expect(call({action:'prepare',source:'ai',source_product_id:randomUUID(),snapshot:{}})).rejects.toThrow('Konflikt');
  await expect(call({action:'offer',offer:offer(),unknown:1})).rejects.toThrow('Nieprawidłowe dane');
 });
 it('marka sklepu z AI z marki produktu: prepare (nowa i istniejąca budowa) i uzupełnienie przy starcie, bez nadpisania marki agenta',async()=>{
  const brands=async()=>(await baza().query('SELECT s.payment_mode,b.name FROM stores s LEFT JOIN commerce_brands b ON b.id=s.my_brand_id WHERE s.autonomous_build_id=$1 ORDER BY s.payment_mode',[build])).rows.map(r=>r.name);
  const withBrand=()=>call({action:'prepare',source:'ai',source_product_id:source,snapshot:{product:{name:'Pompka'},brand:{name:'wandrell',palette:{primary:'#0f6b80'}}}});
  // Sklep sprzed poprawki (bez marki) dostaje markę z etapu „marka” przy starcie aplikacji.
  const first=await prepare();expect(await brands()).toEqual([null,null]);
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[source,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'P',$2,$2,$2,'https://e.example','',30,'Skoczek.example','{}','P','R','R','N')",[source,'e.example/'+source,800000+Math.floor(Math.random()*90000)]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','test','test','{}','completed',$3,now())",[randomUUID(),source,{name:'wandrell'}]);
  await initDb({force:true});expect(await brands()).toEqual(['wandrell','wandrell']);
  // Marka przypięta wcześniej (agent z logo) zostaje.
  await baza().query("UPDATE commerce_brands SET name='Agent' WHERE id=$1",[first.live_store_id]);
  await withBrand();await initDb({force:true});expect(await brands()).toEqual(['Agent','Agent']);
  // Istniejąca budowa bez marki i nowa budowa: prepare wpisuje markę z snapshotu.
  await baza().query('UPDATE stores SET my_brand_id=NULL WHERE autonomous_build_id=$1',[build]);await baza().query('DELETE FROM commerce_brands WHERE id=$1',[first.live_store_id]);
  await withBrand();expect(await brands()).toEqual(['wandrell','wandrell']);
  build=randomUUID();source=randomUUID();await withBrand();expect(await brands()).toEqual(['wandrell','wandrell']);
 });
 it('oferta: sandbox wyłącznie kluczem testowym, start po cenie regularnej bez przekreślenia',async()=>{
  await prepare();const r=await call({action:'offer',offer:offer()});
  expect(stripe.state.keys.every(k=>k===TEST_KEY)).toBe(true);expect(stripe.state.created).toEqual(['product','price']);
  expect(r.offer).toMatchObject({unit_amount:8699,regular_amount:11099,test_product_id:expect.stringMatching(/^prod_/),test_price_id:expect.stringMatching(/^price_/)});
  expect(r.prices).toEqual({test:{price:11099,currency:'pln',regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true},live:null});
  expect(await history('test')).toEqual([{unit_amount:11099,regular_amount:null,source:'offer',stripe_price_id:r.offer.test_price_id}]);
  expect(stripe.state.prices[0]).toMatchObject({unit_amount:11099,currency:'pln',metadata:{store_build_id:build}});
 });
 it('oferta w sandboxie nie użyje klucza live i niczego nie tworzy w Stripe (port commerce.test.ts)',async()=>{
  await prepare();vi.stubEnv('STRIPE_TEST_SECRET_KEY','sk_live_wrong');
  await expect(call({action:'offer',offer:offer()})).rejects.toThrow('Stripe test nie jest skonfigurowany');
  expect(net.calls.filter(c=>c.url.startsWith('https://api.stripe.com'))).toHaveLength(0);expect(await history('test')).toEqual([]);
  expect((await one('SELECT offer FROM autonomous_store_builds')).offer).toBeNull();
 });
 it('oferta odrzuca cenę poniżej kosztu, przekreślenie niższe od ceny i obcy adres sklepu',async()=>{
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});
  await expect(call({action:'offer',offer:offer({unit_amount:2000})})).rejects.toThrow('poniżej');
  await expect(call({action:'offer',offer:offer({regular_amount:8000})})).rejects.toThrow('Nieprawidłowe dane');
  await expect(call({action:'offer',offer:offer({merchant:{contact_email:'inny@x.pl'}})})).rejects.toThrow('zweryfikowanego');
  expect(stripe.state.created).toEqual([]);
 });
 it('oferta jest zmienna: nowy koszt to nowy Price i wpis historii; ta sama oferta nic nie tworzy',async()=>{
  await prepare();await call({action:'offer',offer:offer()});await call({action:'offer',offer:offer()});
  expect(stripe.state.created).toEqual(['product','price']);
  await call({action:'offer',offer:offer({unit_amount:9999,regular_amount:12499,cogs_amount:2500})});
  expect(stripe.state.created).toEqual(['product','price','price']);
  expect((await history('test')).map(h=>h.unit_amount)).toEqual([11099,12499]);
 });
 it('poprawka 5: po 24 h (wygasłe klucze idempotencji) i utracie ID w bazie nie powstają duplikaty Product/Price',async()=>{
  await prepare();await call({action:'offer',offer:offer()});
  const forget=async()=>{await baza().query("UPDATE autonomous_store_builds SET offer=offer-'test_product_id'-'test_price_id'");await baza().query('DELETE FROM store_price_history');};
  // W oknie 24 h wyszukiwarka Stripe bywa opóźniona — wtedy duplikat blokuje ten sam klucz idempotencji.
  stripe.state.searchLag=true;await forget();await call({action:'offer',offer:offer()});
  expect(stripe.state.products).toHaveLength(1);expect(stripe.state.prices).toHaveLength(1);
  // Po 24 h klucz już nie chroni: istniejący Product znajduje wyszukiwanie po metadanych, a Price lista cen produktu.
  stripe.state.searchLag=false;stripe.expireIdempotency();await forget();await call({action:'offer',offer:offer()});
  expect(stripe.state.products).toHaveLength(1);expect(stripe.state.prices).toHaveLength(1);
  expect((await one('SELECT offer FROM autonomous_store_builds')).offer).toMatchObject({test_product_id:stripe.state.products[0].id,test_price_id:stripe.state.prices[0].id});
 });
 it('nazwa sklepu rynku (cs-CZ): te same produkty Stripe test i live z nową nazwą, bez nowego produktu, ceny ani wpisu historii',async()=>{
  const r=await published();
  const before={products:stripe.state.products.length,prices:stripe.state.prices.length,test:(await history('test')).length,live:(await history('live')).length};
  expect(stripe.state.products.map(p=>p.name)).toEqual(['Bublo — Pianka','Bublo — Pianka']);
  const named=await call({action:'name',name:'Bublo — Pohádková pěna',product_name:'Pohádková pěna'});
  expect(named).toMatchObject({changed:true,offer:{name:'Bublo — Pohádková pěna',product_name:'Pohádková pěna',test_product_id:r.offer.test_product_id,live_product_id:r.offer.live_product_id}});
  expect(stripe.state.products.map(p=>p.name)).toEqual(['Bublo — Pohádková pěna','Bublo — Pohádková pěna']);
  expect({products:stripe.state.products.length,prices:stripe.state.prices.length,test:(await history('test')).length,live:(await history('live')).length}).toEqual(before);
  expect((await baza().query('SELECT autonomous_offer->>\'name\' AS name,autonomous_offer->>\'product_name\' AS product FROM stores ORDER BY payment_mode')).rows).toEqual([{name:'Bublo — Pohádková pěna',product:'Pohádková pěna'},{name:'Bublo — Pohádková pěna',product:'Pohádková pěna'}]);
  // Ta sama nazwa drugi raz: nic w Stripe. Nowa oferta (np. cena) z inną nazwą: te same produkty dostają nazwę.
  const updates=stripe.state.updated.length;
  expect(await call({action:'name',name:'Bublo — Pohádková pěna',product_name:'Pohádková pěna'})).toMatchObject({changed:false});
  expect(stripe.state.updated).toHaveLength(updates);
  await call({action:'offer',offer:offer({name:'Bublo — Nová pěna',product_name:'Nová pěna'})});
  expect(stripe.state.products.map(p=>p.name)).toEqual(['Bublo — Nová pěna','Bublo — Nová pěna']);expect(stripe.state.products).toHaveLength(before.products);
  await expect(call({action:'name',name:'',product_name:'x'})).rejects.toThrow('Nieprawidłowe dane');
  // Produkt znaleziony po metadanych (utracone ID w bazie) dostaje bieżącą nazwę oferty, bez duplikatu.
  await baza().query("UPDATE autonomous_store_builds SET offer=offer-'test_product_id'-'test_price_id'||'{\"name\":\"Bublo — Pěna 2\"}'::jsonb");await baza().query("DELETE FROM store_price_history h USING autonomous_store_builds b WHERE h.store_id=b.test_store_id");
  await call({action:'offer',offer:offer({name:'Bublo — Pěna 2',product_name:'Pěna 2'})});
  expect(stripe.state.products.filter(p=>p.mode==='test')).toEqual([expect.objectContaining({name:'Bublo — Pěna 2'})]);
 });
 it('kasa koloru i mail z nazwą sklepu rynku: kasa „marka - nazwa - Barva: …” zwykłym „-”, mail „nazwa — Barva: …”, bez roboczej nazwy katalogu',async()=>{
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});
  await call({action:'fulfillment',mapping:{aliExpressProductId:'100',aliExpressSkuId:'200'},colours:['200']});
  await call({action:'offer',offer:offer()});await call({action:'name',name:'Bublo — Pohádková pěna',product_name:'Pohádková pěna'});
  const body:any=await call({action:'checkout',mode:'test',checkout_key:'c'.repeat(64),candidate_url:'https://pianka.example/',items:[{variant:{sku_id:'200',name:'Modro-žlutý',label:'Barva'},quantity:2}]});
  expect([...stripe.state.sessions.values()].at(-1).form['line_items[0][price_data][product_data][name]']).toBe('Bublo - Pohádková pěna - Barva: Modro-žlutý');
  const {sendOrderEmails}=await import('./commerce-emails');
  await baza().query("UPDATE store_orders SET status='payment_succeeded',paid_at=now(),customer_email='jan@example.test',customer_name='Jan Novák',shipping_address=$2 WHERE id=$1",[body.orderId,JSON.stringify({fullName:'Jan Novák',addressLine1:'Dlouhá 1',zipCode:'110 00',city:'Praha',countryIsoCode:'CZ'})]);
  const sent:any[]=[];await sendOrderEmails({limit:5,send:async(payload)=>{sent.push(payload);return 'msg_'+sent.length;}});
  expect(sent).toHaveLength(1);expect(sent[0].text).toContain('Pohádková pěna — Barva: Modro-žlutý');expect(sent[0].text).not.toContain('Pianka');
 });
 it('publikacja: live startuje po cenie regularnej kluczem live, checkout pobiera dokładnie bieżącą cenę z bazy',async()=>{
  const r=await published();
  expect(r).toMatchObject({live_url:'https://pianka.example/',offer:{live_product_id:expect.any(String),live_price_id:expect.any(String)}});
  expect(stripe.state.prices.filter(p=>p.mode==='live')).toEqual([expect.objectContaining({unit_amount:11099})]);
  expect(await history('live')).toEqual([{unit_amount:11099,regular_amount:null,source:'publish',stripe_price_id:r.offer.live_price_id}]);
  expect(await one("SELECT status,live_url,fulfillment_mode FROM stores WHERE payment_mode='live'")).toEqual({status:'complete',live_url:'https://pianka.example/',fulfillment_mode:'auto'});
  const view=await call({action:'offer_view',mode:'live'});expect(view).toEqual({price:11099,currency:'pln',regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true});
  expect(storefrontView(view)).toMatchObject({price:11099,regular_price:null,text:{discount:null}});
  const checkout=await call({action:'checkout',mode:'live',checkout_key:'k'.repeat(64),candidate_url:'https://pianka.example/',quantity:1});
  expect(checkout.checkoutUrl).toContain('checkout.stripe.com');
  const form=[...stripe.state.sessions.values()].at(-1).form;expect(form['line_items[0][price]']).toBe(r.offer.live_price_id);expect(form['line_items[0][price_data][unit_amount]']).toBeUndefined();
  expect(await one("SELECT unit_amount,total_amount FROM store_orders")).toEqual({unit_amount:11099,total_amount:11099});
  // Ponowna publikacja nie zeruje fazy i nie tworzy nowych cen.
  await call({action:'publish',accepted_hash:'b'.repeat(64),live_url:'https://pianka.example/'});expect(await history('live')).toHaveLength(1);
  await expect(call({action:'checkout',mode:'live',checkout_key:'k'.repeat(64),candidate_url:'https://evil.example/'})).rejects.toThrow('domeny sklepu');
 });
 it('publikacja wymaga automatycznej realizacji i gotowego źródła AliExpress; bez niej nic nie powstaje w Stripe live',async()=>{
  await prepare();await call({action:'offer',offer:offer()});
  await expect(call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://shops.fixture.test/s/x/live/'})).rejects.toThrow('automatycznej realizacji');
  await call({action:'fulfillment'});sourcing={sources:[]};
  await expect(call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://shops.fixture.test/s/x/live/'})).rejects.toThrow();
  expect(stripe.state.keys.includes(LIVE_KEY)).toBe(false);
 });
 it('pierwsze mapowanie: produkt bez źródła (BFF 404) dostaje mapowanie wybranego SKU zamiast błędu',async()=>{
  let mapped:any=null;
  net=routeFetch({'https://api.stripe.com':stripe.handler,
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>mapped?Response.json({localProductId:'x',sources:[{sourceId:9,type:'PRIMARY',enabled:true,...mapped}]}):Response.json({code:'PRODUCT_MAPPING_NOT_FOUND',message:'Missing AliExpress mapping for local product: x'},{status:404}),
   [`${BFF}/bff/aliexpress/product-mappings`]:(c:any)=>{const {localProductId,...m}=JSON.parse(c.body);mapped=m;return Response.json({sourceId:9,type:'PRIMARY',...m});}});
  vi.stubGlobal('fetch',net.fetch);
  await prepare();
  await expect(call({action:'fulfillment'})).rejects.toThrow('no AliExpress sources');
  const done=await call({action:'fulfillment',mapping:{aliExpressProductId:'100',aliExpressSkuId:'200'}});
  expect(mapped).toEqual({aliExpressProductId:'100',aliExpressSkuId:'200'});
  expect(done).toMatchObject({fulfillment_mode:'auto',sourcing:{sources:[{sourceId:9,aliExpressSkuId:'200'}]}});
 });
 it('kolory: każdy kolor ma źródło w BFF, a checkout kupuje dokładnie kolor klienta (FORCE_SOURCE) z nazwą w Stripe',async()=>{
  const sources:any[]=[{sourceId:7,type:'PRIMARY',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'200'},{sourceId:8,type:'BACKUP',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'203'}];
  net=routeFetch({'https://api.stripe.com':stripe.handler,
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json({localProductId:'x',sources}),
   [`${BFF}/bff/aliexpress/product-mappings/`]:(c:any)=>{const s=sources.find(x=>x.sourceId===Number(c.url.split('/').pop()));s.enabled=JSON.parse(c.body).enabled;return Response.json(s);},
   [`${BFF}/bff/aliexpress/product-mappings`]:(c:any)=>{const {localProductId,...m}=JSON.parse(c.body);const s={sourceId:sources.length+7,type:'BACKUP',enabled:true,...m};sources.push(s);return Response.json(s);},
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'pianka.example',status:'verified'}]})});
  vi.stubGlobal('fetch',net.fetch);
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});
  await call({action:'fulfillment',mapping:{aliExpressProductId:'100',aliExpressSkuId:'200'},colours:['200','201']});
  // Brakujący kolor dopisany jako źródło, kolor zdjęty z listy wyłączony — zapas innego koloru nie zrealizuje zamówienia.
  expect(sources.map(s=>[s.sourceId,s.aliExpressSkuId,s.enabled])).toEqual([[7,'200',true],[8,'203',false],[9,'201',true]]);
  expect((await baza().query('SELECT sku_id,source_id,main FROM store_variant_sources ORDER BY sku_id')).rows).toEqual([{sku_id:'200',source_id:'7',main:true},{sku_id:'201',source_id:'9',main:false}]);
  await call({action:'offer',offer:offer()});
  await call({action:'checkout',mode:'test',checkout_key:'c'.repeat(64),candidate_url:'https://pianka.example/',variant:{sku_id:'201',name:'Różowy',label:'Kolor'}});
  expect(await one("SELECT source_preference,source_id,metadata->>'variant_sku_id' AS sku,metadata->>'variant_name' AS name FROM store_orders")).toEqual({source_preference:'FORCE_SOURCE',source_id:'9',sku:'201',name:'Różowy'});
  const session=[...stripe.state.sessions.values()].at(-1);
  expect(session.form).toMatchObject({'custom_text[submit][message]':'Kolor: Różowy','metadata[variant_sku_id]':'201','metadata[variant_name]':'Różowy'});
  // Stara strona bez wyboru koloru kupuje kolor główny, a nieznany kolor nie przechodzi.
  await call({action:'checkout',mode:'test',checkout_key:'d'.repeat(64),candidate_url:'https://pianka.example/'});
  expect((await baza().query("SELECT source_preference,source_id FROM store_orders WHERE metadata->>'variant_sku_id' IS NULL")).rows).toEqual([{source_preference:'FORCE_SOURCE',source_id:'7'}]);
  await expect(call({action:'checkout',mode:'test',checkout_key:'e'.repeat(64),candidate_url:'https://pianka.example/',variant:{sku_id:'203',name:'Szary',label:'Kolor'}})).rejects.toThrow('nie jest jeszcze gotowy');
  // Produkt bez kolorów: kolory wyłączone, a SKU strony przypięte — zakup idzie pod nie z FORCE_SOURCE.
  await call({action:'fulfillment',mapping:{aliExpressProductId:'100',aliExpressSkuId:'200'},colours:[]});
  expect(sources.map(s=>s.enabled)).toEqual([true,false,false]);
  expect((await baza().query('SELECT sku_id,source_id,main FROM store_variant_sources')).rows).toEqual([{sku_id:'200',source_id:'7',main:true}]);
 });
 it('wspólny koszyk: kilka kolorów w jednym zamówieniu — linia Stripe na kolor, pozycje z FORCE_SOURCE każdego koloru, jedna realizacja',async()=>{
  const sources:any[]=[{sourceId:7,type:'PRIMARY',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'200'}];
  net=routeFetch({'https://api.stripe.com':stripe.handler,
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json({localProductId:'x',sources}),
   [`${BFF}/bff/aliexpress/product-mappings`]:(c:any)=>{const {localProductId,...m}=JSON.parse(c.body);const s={sourceId:sources.length+8,type:'BACKUP',enabled:true,...m};sources.push(s);return Response.json(s);},
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'pianka.example',status:'verified'}]})});
  vi.stubGlobal('fetch',net.fetch);
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});
  await call({action:'fulfillment',mapping:{aliExpressProductId:'100',aliExpressSkuId:'200'},colours:['200','201']});
  expect((await baza().query('SELECT sku_id,source_id FROM store_variant_sources ORDER BY sku_id')).rows).toEqual([{sku_id:'200',source_id:'7'},{sku_id:'201',source_id:'9'}]);
  await call({action:'offer',offer:offer()});
  const pink={sku_id:'201',name:'Różowy',label:'Kolor'},grey={sku_id:'200',name:'Szary',label:'Kolor'};
  const cart=(key:string,items:unknown,extra:Record<string,unknown>={})=>call({action:'checkout',mode:'test',checkout_key:key.repeat(64),candidate_url:'https://pianka.example/',items,image_url:'https://pianka.example/__review/h/img/og.jpg',...extra});
  // Ten sam kolor w dwóch pozycjach łączy się w jedną: 2× Różowy + 1× Szary = 3 sztuki, cena jak w cenniku sklepu za każdą.
  // Zdjęcie koloru: Szary ma własny packshot, Różowy bez zdjęcia — zdjęcie produktu.
  const body:any=await cart('k',[{variant:pink,quantity:1},{variant:grey,quantity:1},{variant:pink,quantity:1}],{metadata:{utm_campaign:'120200'},image_urls:{'200':'https://shops.fixture.test/checkout-image/0b0c3a52-8d5e-4a8c-9a59-3f1a2b3c4d5e.jpg'}});
  expect(body.checkoutUrl).toContain('checkout.stripe.com');
  const order=await one('SELECT quantity,unit_amount,total_amount,product_cost_amount,minimum_charge_amount,source_preference,source_id,items,metadata FROM store_orders');
  expect(order).toMatchObject({quantity:3,total_amount:order.unit_amount*3,product_cost_amount:2200*3,source_preference:'FORCE_SOURCE',source_id:'9'});
  expect(order.items).toEqual([{variant_sku_id:'201',variant_name:'Różowy',variant_label:'Kolor',quantity:2,source_id:9},{variant_sku_id:'200',variant_name:'Szary',variant_label:'Kolor',quantity:1,source_id:7}]);
  expect(order.metadata).toMatchObject({utm_campaign:'120200'});expect(order.metadata.variant_sku_id).toBeUndefined();
  const form=[...stripe.state.sessions.values()].at(-1).form;
  expect(form).toMatchObject({'line_items[0][quantity]':'2','line_items[0][price_data][product_data][name]':'Bublo - Pianka - Kolor: Różowy','line_items[0][price_data][unit_amount]':String(order.unit_amount),
   'line_items[0][price_data][product_data][images][0]':'https://pianka.example/__review/h/img/og.jpg','line_items[1][quantity]':'1','line_items[1][price_data][product_data][name]':'Bublo - Pianka - Kolor: Szary',
   'line_items[1][price_data][product_data][images][0]':'https://shops.fixture.test/checkout-image/0b0c3a52-8d5e-4a8c-9a59-3f1a2b3c4d5e.jpg',
   'metadata[quantity]':'3','metadata[store_order_id]':body.orderId,'cancel_url':`https://pianka.example/?checkout=cancel&checkout=cancelled&order_id=${body.orderId}`,'success_url':`https://pianka.example/?checkout=success&checkout=success&order_id=${body.orderId}`});
  expect(form['line_items[2][quantity]']).toBeUndefined();expect(form['custom_text[submit][message]']).toBeUndefined();expect(form['metadata[variant_sku_id]']).toBeUndefined();
  // Ponowienie tym samym kluczem to ta sama sesja; inny koszyk pod tym kluczem — konflikt idempotencji.
  expect(await cart('k',[{variant:pink,quantity:2},{variant:grey,quantity:1}],{metadata:{utm_campaign:'120200'}})).toMatchObject({orderId:body.orderId,idempotentReplay:true});
  await expect(cart('k',[{variant:pink,quantity:3}],{metadata:{utm_campaign:'120200'}})).rejects.toThrow('different checkout request');
  // Jedno zamówienie u dostawcy: linia na kolor, każda pod źródło swojego koloru.
  const saved=(await baza().query('SELECT id,product_id,quantity,source_preference,source_id,logistics_service_name,items FROM store_orders WHERE id=$1',[body.orderId])).rows[0];
  const payload=fulfillmentPayload({...saved,store_order_id:saved.id,shipping_address:{fullName:'A',phoneNumber:'1',countryIsoCode:'PL',city:'W',addressLine1:'U',zipCode:'00-001'}});
  expect(payload).toMatchObject({externalOrderId:`STORE-${saved.id}`,idempotencyKey:`stripe:${saved.id}`});
  expect(payload.lines).toEqual([{localProductId:saved.product_id,quantity:2,sourcePreference:'FORCE_SOURCE',sourceId:9},{localProductId:saved.product_id,quantity:1,sourcePreference:'FORCE_SOURCE',sourceId:7}]);
  // commerce_status: pozycje z SKU przypiętym do źródła każdej (odbiór sprawdza FORCE_SOURCE każdego koloru).
  const status:any=await call({action:'status'});
  expect(status.orders[0]).toMatchObject({quantity:3,items:[{variant_sku_id:'201',quantity:2,source_preference:'FORCE_SOURCE',source_sku_id:'201'},{variant_sku_id:'200',quantity:1,source_preference:'FORCE_SOURCE',source_sku_id:'200'}]});
  // Jeden kolor z koszyka: dotychczasowe metadane koloru i custom_text, pozycja w zamówieniu.
  await cart('s',[{variant:pink,quantity:2}]);
  const single=(await baza().query("SELECT quantity,items,metadata->>'variant_name' AS name FROM store_orders WHERE checkout_idempotency_key=$1",['s'.repeat(64)])).rows[0];
  expect(single).toEqual({quantity:2,name:'Różowy',items:[{variant_sku_id:'201',variant_name:'Różowy',variant_label:'Kolor',quantity:2,source_id:9}]});
  expect([...stripe.state.sessions.values()].at(-1).form).toMatchObject({'custom_text[submit][message]':'Kolor: Różowy','line_items[0][quantity]':'2'});
  // Walidacja: kolor bez źródła, ponad 20 sztuk, ponad 10 kolorów, kolor obok pozycji bez koloru, pusty koszyk.
  await expect(cart('n',[{variant:{sku_id:'203',name:'Zielony',label:'Kolor'},quantity:1},{variant:pink,quantity:1}])).rejects.toThrow('nie jest jeszcze gotowy');
  await expect(cart('o',[{variant:pink,quantity:15},{variant:grey,quantity:6}])).rejects.toThrow('Najwyżej 20 sztuk');
  await expect(cart('p',Array.from({length:11},(_,i)=>({variant:{sku_id:String(300+i),name:'K'+i,label:'Kolor'},quantity:1})))).rejects.toThrow('Najwyżej 10 różnych kolorów');
  await expect(cart('q',[{variant:pink,quantity:1},{quantity:1}])).rejects.toThrow('Wybierz kolor');
  await expect(cart('r',[])).rejects.toThrow();
  expect((await baza().query('SELECT count(*)::int AS n FROM store_orders')).rows[0].n).toBe(2);
 });
 it('jeden SKU: zakup pod źródło SKU strony, nie pod PRIMARY dawnej oferty',async()=>{
  // Exchange przy ALLOW_BACKUP kupuje u PRIMARY; nowe mapowanie dostaje BACKUP. Po zmianie oferty PRIMARY to stary SKU.
  const sources:any[]=[{sourceId:3,type:'PRIMARY',enabled:true,aliExpressProductId:'900',aliExpressSkuId:'901'}];
  net=routeFetch({'https://api.stripe.com':stripe.handler,
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json({localProductId:'x',sources}),
   [`${BFF}/bff/aliexpress/product-mappings`]:(c:any)=>{const {localProductId,...m}=JSON.parse(c.body);const s={sourceId:4,type:'BACKUP',enabled:true,...m};sources.push(s);return Response.json(s);},
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'pianka.example',status:'verified'}]})});
  vi.stubGlobal('fetch',net.fetch);
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});
  // Sklep sprzed przypięcia (bez wierszy SKU → źródło): zamówienie bez wymuszenia, exchange wybrałby PRIMARY 901.
  await call({action:'offer',offer:offer()});
  await call({action:'checkout',mode:'test',checkout_key:'l'.repeat(64),candidate_url:'https://pianka.example/'});
  expect(await one('SELECT source_preference,source_id FROM store_orders')).toEqual({source_preference:'ALLOW_BACKUP',source_id:null});
  await call({action:'fulfillment',mapping:{aliExpressProductId:'100',aliExpressSkuId:'200'},colours:[]});
  expect((await baza().query('SELECT sku_id,source_id,main FROM store_variant_sources')).rows).toEqual([{sku_id:'200',source_id:'4',main:true}]);
  // Stara oferta zostaje w BFF bez zmian (to nie kolor tej oferty), ale zakup jej nie dotyczy.
  expect(sources.map(s=>[s.sourceId,s.enabled])).toEqual([[3,true],[4,true]]);
  await call({action:'checkout',mode:'test',checkout_key:'m'.repeat(64),candidate_url:'https://pianka.example/'});
  const order=(await baza().query("SELECT * FROM store_orders WHERE checkout_idempotency_key=$1",['m'.repeat(64)])).rows[0];
  expect(order).toMatchObject({source_preference:'FORCE_SOURCE',source_id:'4'});expect(order.metadata.source_preference).toBe('FORCE_SOURCE');
  // To samo przypięcie trafia do zamówienia u dostawcy przez BFF.
  expect(fulfillmentPayload({...order,shipping_address:{fullName:'A',phoneNumber:'1',countryIsoCode:'PL',city:'W',addressLine1:'U',zipCode:'00-001'}}).lines).toEqual([{localProductId:order.product_id,quantity:1,sourcePreference:'FORCE_SOURCE',sourceId:4}]);
  // commerce_status pokazuje SKU źródła zamówienia i przypięcia; zamówienie sprzed przypięcia nie ma SKU źródła.
  const status=await call({action:'status'});
  expect(status.fulfillment_sources).toEqual([{sku_id:'200',source_id:'4',main:true}]);
  expect(status.orders.map((o:any)=>[o.source_preference,o.source_sku_id])).toEqual([['FORCE_SOURCE','200'],['ALLOW_BACKUP',null]]);
 });
 it('promocja: po STORE_PROMO_AFTER_DAYS worker obniża do ceny sprzedaży, przekreślenie to prawdziwa cena z 30 dni',async()=>{
  await published();
  expect(await promoTick()).toEqual([]);// jeszcze faza startowa
  await age(6);expect(await promoTick()).toEqual([]);
  await age(2);const switched=await promoTick();
  expect(switched.map(s=>s.mode).sort()).toEqual(['live','test']);
  expect((await history('live')).map(h=>[h.unit_amount,h.regular_amount,h.source])).toEqual([[11099,null,'publish'],[8699,11099,'promo_start']]);
  const view=await call({action:'offer_view',mode:'live'});
  expect(view).toEqual({price:8699,currency:'pln',regular_price:11099,lowest_30d:11099,discount_pct:22,free_shipping:true});
  expect(storefrontView(view).text).toMatchObject({discount:'−22%',regular_price:expect.stringContaining('110,99')});
  // Stripe live dostał nową cenę; checkout pobiera cenę promocyjną z bazy, niezależnie od tego, co przyśle klient.
  expect(stripe.state.prices.filter(p=>p.mode==='live').map(p=>p.unit_amount)).toEqual([11099,8699]);
  await call({action:'checkout',mode:'live',checkout_key:'p'.repeat(64),candidate_url:'https://pianka.example/'});
  expect(await one("SELECT unit_amount FROM store_orders")).toEqual({unit_amount:8699});
  expect(await promoTick()).toEqual([]);// jednorazowe przełączenie
 });
 it('cena ręczna operatorki: 839,99 → 629,99 → 419,99, obniżki klikane, przekreślona z historii, bez automatu',async()=>{
  await prepare();const manual=(unit:number,promo:boolean)=>call({action:'offer',offer:offer({unit_amount:unit,regular_amount:undefined,cogs_amount:2200,...(promo?{manual_promo:true}:{})})});
  await manual(83999,false);await age(3);
  expect(await promoTick()).toEqual([]);
  await manual(62999,true);
  expect((await history('test')).map(h=>[h.unit_amount,h.regular_amount])).toEqual([[83999,null],[62999,83999]]);
  expect(await call({action:'offer_view',mode:'test'})).toMatchObject({price:62999,regular_price:83999,lowest_30d:83999,discount_pct:25});
  await age(2);await manual(41999,true);
  expect(await call({action:'offer_view',mode:'test'})).toMatchObject({price:41999,regular_price:62999,discount_pct:33});
  await age(10);expect(await promoTick()).toEqual([]);
 });
 // Sklep sprzedaje po 364,99 zł bez przekreślenia, a wcześniej po 486,99 zł: to też cena po przecenie — prawdziwa obniżka sprzed najwyżej 30 dni: przekreślenie od razu, bez podnoszenia ceny.
 it('sklep po prawdziwej obniżce do ceny docelowej: przekreślenie prawdziwej wcześniejszej ceny od razu, bez ceny na start',async()=>{
  await published();// sprzedaż po 110,99 zł
  const live=(await baza().query('SELECT live_store_id FROM autonomous_store_builds WHERE build_id=$1',[build])).rows[0].live_store_id;
  await age(3);await call({action:'offer',offer:offer({regular_amount:undefined})});await age(7);// 86,99 zł bez przekreślenia od tygodnia
  await call({action:'offer',offer:offer({unit_amount:8699,regular_amount:11599})});
  expect((await history('live')).map(h=>[h.unit_amount,h.regular_amount,h.source])).toEqual([[11099,null,'publish'],[8699,null,'offer'],[8699,11099,'offer']]);
  expect(await call({action:'offer_view',mode:'live'})).toMatchObject({price:8699,regular_price:11099,lowest_30d:11099,discount_pct:22});
  expect(await promoStartAt(live)).toBeNull();
  await age(8);expect(await promoTick()).toEqual([]);
 });
 // Sklep od początku po cenie docelowej przechodzi na cenę na start; przekreślenie
 // dopiero, gdy najniższa z 30 dni jest wyższa (30 dni po ostatniej sprzedaży po docelowej) — promoStartAt podaje tę datę.
 it('sklep od początku po cenie docelowej: cena na start teraz, przekreślenie po 30 dniach od ostatniej sprzedaży po docelowej',async()=>{
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});await call({action:'fulfillment'});
  await call({action:'offer',offer:offer({regular_amount:undefined})});await call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://pianka.example/'});
  const live=(await baza().query('SELECT live_store_id FROM autonomous_store_builds WHERE build_id=$1',[build])).rows[0].live_store_id;
  await age(1);
  await call({action:'offer',offer:offer({unit_amount:8699,regular_amount:11599})});
  expect((await history('live')).at(-1)).toMatchObject({unit_amount:11599,regular_amount:null,source:'offer'});
  const at=Date.parse((await promoStartAt(live))!);
  expect(at-Date.now()).toBeGreaterThan(29*86_400_000);expect(at-Date.now()).toBeLessThan(31*86_400_000);
  await age(8);expect(await promoTick()).toEqual([]);// tydzień minął, ale 30 dni temu klient płacił 86,99 zł
  await age(23);const switched=await promoTick();
  expect(switched.find(s=>s.mode==='live')).toMatchObject({unit_amount:8699,regular_amount:11599});
  expect(await call({action:'offer_view',mode:'live'})).toMatchObject({price:8699,regular_price:11599,lowest_30d:11599,discount_pct:25});
  expect(await promoStartAt(live)).toBeNull();
 });
 // Obniżka sprzed ponad 30 dni nie wraca jako „promocja”: cena bez przekreślenia przez miesiąc to cena zwykła.
 it('obniżka do ceny docelowej sprzed ponad 30 dni: bez przekreślenia teraz, faza startowa',async()=>{
  await published();await age(3);await call({action:'offer',offer:offer({regular_amount:undefined})});await age(31);
  await call({action:'offer',offer:offer({unit_amount:8699,regular_amount:11599})});
  expect((await history('live')).at(-1)).toMatchObject({unit_amount:11599,regular_amount:null});
 });
 it('zmiana kosztu w trakcie promocji: obniżka liczona z historii; podwyżka ponad najniższą wraca do fazy startowej',async()=>{
  await published();await age(8);await promoTick();
  await call({action:'offer',offer:offer({unit_amount:7999,regular_amount:9999,cogs_amount:1999})});
  expect(await call({action:'offer_view',mode:'live'})).toMatchObject({price:7999,regular_price:8699,lowest_30d:8699,discount_pct:8});
  await call({action:'offer',offer:offer({unit_amount:12999,regular_amount:16199,cogs_amount:3200})});
  expect(await call({action:'offer_view',mode:'live'})).toMatchObject({price:16199,regular_price:null});
  expect((await history('live')).at(-1)).toMatchObject({unit_amount:16199,regular_amount:null,source:'offer'});
  // Nowa faza startowa liczy się od tej zmiany: przełączenie dopiero po kolejnych STORE_PROMO_AFTER_DAYS.
  expect(await promoTick()).toEqual([]);
 });
 it('dawna oferta bez historii (import ze starej bazy): checkout i widok używają zapisanej ceny oferty',async()=>{
  const first=await prepare();await call({action:'offer',offer:offer()});await baza().query('DELETE FROM store_price_history');
  await baza().query("UPDATE stores SET autonomous_offer=jsonb_build_object('unit_amount',3500,'currency','pln','cogs_amount',1200,'test_price_id','price_legacy','shipping_countries',jsonb_build_array('PL')) WHERE id=$1",[first.test_store_id]);
  expect(await call({action:'offer_view',mode:'test'})).toMatchObject({price:3500,regular_price:null});
  const r=await checkoutRoute(new Request('https://x/functions/v1/store-create-checkout-session',{method:'POST',headers:{'idempotency-key':'legacy-key-1'},body:JSON.stringify({store_id:first.test_store_id})}));
  expect(r.status).toBe(201);expect([...stripe.state.sessions.values()].at(-1).form['line_items[0][price]']).toBe('price_legacy');
 });
 it('checkout kreatora odmawia, dopóki webhooki nie trafiają do tej aplikacji (COMMERCE_PUBLIC≠on)',async()=>{
  await prepare();await call({action:'offer',offer:offer()});vi.stubEnv('COMMERCE_PUBLIC','');
  await expect(call({action:'checkout',mode:'test',checkout_key:'x'.repeat(64),candidate_url:'https://shops.fixture.test/s/'+build+'/abc/'})).rejects.toThrow('COMMERCE_PUBLIC');
  expect(stripe.state.created.filter(x=>x==='session')).toHaveLength(0);expect(await rows('store_orders')).toHaveLength(0);
 });
 it('sklep live bez opublikowanej ceny czeka na odbiór (409) i nie dotyka Stripe live',async()=>{
  const first=await prepare();
  const r=await checkoutRoute(new Request('https://x/functions/v1/store-create-checkout-session',{method:'POST',headers:{'idempotency-key':'live-key-0001'},body:JSON.stringify({store_id:first.live_store_id})}));
  expect(r.status).toBe(409);expect((await r.json()).code).toBe('STORE_NOT_READY');expect(stripe.state.keys).toEqual([]);
 });
 it('publiczny GET /functions/v1/store-offer zwraca ten sam widok oferty (gdy sprzedaż włączona)',async()=>{
  const first=await prepare();await call({action:'offer',offer:offer()});
  const get=(id:string)=>commercePublic(new Request(`http://localhost:8080/functions/v1/store-offer?store_id=${id}`)) as Promise<Response>;
  vi.stubEnv('COMMERCE_PUBLIC','');expect((await get(first.test_store_id)).status).toBe(503);
  vi.stubEnv('COMMERCE_PUBLIC','on');const r=await get(first.test_store_id);
  expect(r.status).toBe(200);expect(r.headers.get('access-control-allow-origin')).toBe('*');expect(await r.json()).toMatchObject({price:11099,free_shipping:true});
  expect((await get(randomUUID())).status).toBe(404);
 });
 it('readiness, status i identity jak w starej apce; identity wymaga zweryfikowanej domeny Resend',async()=>{
  expect(await call({action:'readiness'})).toEqual({stripe_live:true,stripe_test:true,test_webhook:true,resend:true,test_email:true});
  await prepare();await expect(call({action:'identity',domain:'pianka.example',contact_email:'biuro@pianka.example'})).rejects.toThrow('Nieprawidłowy adres');
  await expect(call({action:'identity',domain:'inna.example',contact_email:'kontakt@inna.example'})).rejects.toThrow('nie jest zweryfikowana');
  expect(await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'})).toEqual({domain:'pianka.example',contact_email:'kontakt@pianka.example',verified:true});
  const status=await call({action:'status'});expect(status).toMatchObject({orders:[],emails:[],configuration:{test_email:'kontakt@pianka.example'},sourcing:{sources:[{sourceId:7}]}});
  await expect(builderCommerce({action:'status',build_id:randomUUID()})).rejects.toThrow('Nieznany sklep');
 });
 it('pełny zakup testowy kreatora: checkout → webhook ?mode=test → księga kluczem testowym → mail z dowodem, bez zakupu u dostawcy',async()=>{
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});await call({action:'fulfillment'});await call({action:'offer',offer:offer()});
  const co=await call({action:'checkout',mode:'test',checkout_key:'t'.repeat(64),candidate_url:'https://pianka.example/__review/abc/'});
  const session=[...stripe.state.sessions.values()].at(-1),orderId=co.orderId,pi='pi_'+orderId.replaceAll('-',''),charge='ch_'+orderId.replaceAll('-','');
  expect(session.form).toMatchObject({customer_email:'kontakt@pianka.example','line_items[0][price]':expect.stringMatching(/^price_/)});
  Object.assign(stripe.state.sessions.get(session.id),{payment_status:'paid',status:'complete',amount_total:11099,currency:'pln',client_reference_id:orderId,payment_intent:pi,
   metadata:{store_order_id:orderId,store_id:(await one('SELECT test_store_id FROM autonomous_store_builds')).test_store_id,product_id:(await one('SELECT product_id FROM autonomous_store_builds')).product_id,quantity:'1',checkout_source:'store-checkout'},
   line_items:{data:[{quantity:1,amount_total:11099,currency:'pln',price:{unit_amount:11099,currency:'pln'}}]},
   customer_details:{email:'kontakt@pianka.example',name:'Test Kreatora',phone:'+48500100200',address:{line1:'Długa 1',city:'Gdańsk',postal_code:'80-001',country:'PL'}}});
  vi.stubEnv('COMMERCE_PUBLIC','on');
  // Przed webhookiem odbiór widzi brak zdarzenia, nie sukces (order_webhook).
  expect((await call({action:'status'})).orders).toEqual([expect.objectContaining({id:orderId,webhook:{outcome:'not_received',events:[]}})]);
  const body=JSON.stringify({id:'evt_builder_test',type:'checkout.session.completed',created:1787572800,livemode:false,data:{object:{id:session.id}}});
  const hook=await commercePublic(new Request('http://localhost:8080/functions/v1/store-stripe-webhook?mode=test',{method:'POST',headers:{'stripe-signature':stripeSignature(body,TEST_WEBHOOK)},body}));
  expect(hook?.status).toBe(200);
  const paymentId=(await one('SELECT id FROM store_payments')).id,reads=financialReads({id:paymentId,pi,charge,currency:'pln'});
  stripe.state.reads=path=>path.startsWith('/v1/charges/')?reads(path).then((c:any)=>({...c,amount:11099,amount_captured:11099})):path.startsWith('/v1/balance_transactions/txn_charge')?reads(path).then((t:any)=>({...t,amount:11099,net:11099-42})):reads(path);
  const resent:any[]=[];const all=routeFetch({'https://api.stripe.com':stripe.handler,'https://api.resend.com/emails':c=>{
   if(c.method==='GET'){const m=resent.find(r=>c.url.endsWith(r.id));return Response.json({...m.body,id:m.id,created_at:new Date().toISOString(),last_event:'delivered'});}
   const id=randomUUID();resent.push({id,auth:c.headers.authorization,body:JSON.parse(c.body!)});return Response.json({id});},[BFF]:()=>{throw Error('BFF nie może być wołany dla płatności testowej');}});
  vi.stubGlobal('fetch',all.fetch);
  const tick=await commerceTick();
  expect(tick).toMatchObject({recover:{financialSuccessCount:1},outbox:{claimed:0},emails:{sent:1}});
  expect(all.calls.filter(c=>c.url.startsWith(BFF))).toHaveLength(0);
  expect(all.calls.filter(c=>c.url.startsWith('https://api.stripe.com')).every(c=>c.headers.authorization===`Bearer ${TEST_KEY}`)).toBe(true);
  expect(resent[0]).toMatchObject({auth:'Bearer re_store_fixture',body:{from:'kontakt@pianka.example',to:['kontakt@pianka.example'],reply_to:'kontakt@pianka.example',headers:{'X-Store-Order-ID':orderId}}});
  expect(await one('SELECT o.status,o.financial_hold,j.status AS job FROM store_orders o JOIN store_fulfillment_jobs j ON j.store_order_id=o.id')).toEqual({status:'payment_succeeded',financial_hold:false,job:'pending'});
  // Bramka publikacji kreatora: płatność testowa i potwierdzony odczytem Resend mail tego samego zamówienia.
  const status=await call({action:'status'});
  expect(status.orders).toEqual([expect.objectContaining({id:orderId,status:'payment_succeeded'})]);
  // Wynik webhooka tego zamówienia: zdarzenie testowe przyjęte, przetworzone i dostarczone raz (200).
  expect(status.orders[0].webhook).toMatchObject({outcome:'accepted',event_id:'evt_builder_test',event_type:'checkout.session.completed',livemode:false,processed_at:expect.any(Date),
   events:[{event_id:'evt_builder_test',processed:true,attempts:1,error:null,dead_letter:false,deliveries:1,last_delivery:{status:'processed',response_status:200}}]});
  expect(await one('SELECT store_order_id FROM store_payment_events')).toEqual({store_order_id:orderId});
  expect(status.emails).toEqual([expect.objectContaining({store_order_id:orderId,kind:'confirmation',provider_last_event:'delivered',verified_at:expect.any(Date)})]);
  expect((await financeView()).totalPayments).toBe(0);
 });
 it('webhook nieudany i ponowiony: zdarzenie przypięte do zamówienia od pierwszej próby, odbiór widzi failed, potem accepted',async()=>{
  await prepare();await call({action:'identity',domain:'pianka.example',contact_email:'kontakt@pianka.example'});await call({action:'fulfillment'});await call({action:'offer',offer:offer()});
  const co=await call({action:'checkout',mode:'test',checkout_key:'w'.repeat(64),candidate_url:'https://pianka.example/__review/abc/'});
  const session=[...stripe.state.sessions.values()].at(-1),orderId=co.orderId,ids=await one('SELECT test_store_id,product_id FROM autonomous_store_builds');
  Object.assign(stripe.state.sessions.get(session.id),{payment_status:'paid',status:'complete',amount_total:11099,currency:'pln',client_reference_id:orderId,payment_intent:'pi_w',
   metadata:{store_order_id:orderId,store_id:ids.test_store_id,product_id:ids.product_id,quantity:'1',checkout_source:'store-checkout'},line_items:{data:[{quantity:1,amount_total:11099,currency:'pln',price:{unit_amount:11099,currency:'pln'}}]},
   customer_details:{email:'kontakt@pianka.example',name:'Odbiór Testowy',phone:'+48500000000',address:{line1:'ul. Testowa 1',city:'Warszawa',postal_code:'00-001',country:'PL'}}});
  let failing=true;
  vi.stubGlobal('fetch',routeFetch({[`https://api.stripe.com/v1/checkout/sessions/${session.id}`]:c=>failing&&c.method==='GET'?Response.json({error:{message:'Stripe niedostępny'}},{status:500}):undefined,'https://api.stripe.com':stripe.handler}).fetch);
  const body=JSON.stringify({id:'evt_retry',type:'checkout.session.completed',created:1787572800,livemode:false,data:{object:{id:session.id}}});
  const deliver=()=>commercePublic(new Request('http://localhost:8080/functions/v1/store-stripe-webhook?mode=test',{method:'POST',headers:{'stripe-signature':stripeSignature(body,TEST_WEBHOOK)},body}));
  expect((await deliver())?.status).toBe(500);
  const failed=(await call({action:'status'})).orders[0];
  expect(failed).toMatchObject({id:orderId,paid_at:null,webhook:{outcome:'failed',event_id:'evt_retry',error:expect.stringContaining('retrieval failed (500)'),retry_at:expect.any(Date),
   events:[{processed:false,attempts:1,deliveries:1,last_delivery:{status:'failed',response_status:500}}]}});
  // Stripe ponawia dostawę po terminie ponowienia; zdarzenie przechodzi i to samo zamówienie ma wynik accepted.
  failing=false;await baza().query("UPDATE store_payment_events SET next_retry_at=now()-interval '1 second'");
  expect((await deliver())?.status).toBe(200);
  const accepted=(await call({action:'status'})).orders[0];
  expect(accepted).toMatchObject({id:orderId,status:'payment_succeeded',webhook:{outcome:'accepted',event_id:'evt_retry',livemode:false,events:[{processed:true,attempts:2,error:null,deliveries:2,last_delivery:{status:'processed',response_status:200}}]}});
 });
 // Wywołania Stripe bez blokady budowy. Wcześniej setOffer/promoTick/publikacja trzymały transakcję z blokadą
 // (lockBuild + FOR UPDATE) przez wyszukiwanie i tworzenie Product/Price — do 30 s na wywołanie, z połączeniem z puli.
 const slowStripe=(ms:number,during?:()=>Promise<void>)=>{
  const slow=routeFetch({'https://api.stripe.com':async call=>{await during?.();await new Promise(r=>setTimeout(r,ms));return stripe.handler(call);},
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json(sourcing),[`${BFF}/bff/aliexpress/product-mappings`]:()=>Response.json({ok:true}),
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'pianka.example',status:'verified'}]})});
  vi.stubGlobal('fetch',slow.fetch);return slow;
 };
 const openWork=async()=>Number((await one("SELECT (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state LIKE 'idle in transaction%')+(SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted) AS n")).n);
 it('Product i Price w Stripe powstają bez blokady budowy — w trakcie każdego wywołania Stripe żadna transakcja nie jest otwarta',async()=>{
  await published();
  const seen:number[]=[];slowStripe(20,async()=>{seen.push(await openWork());});
  await call({action:'offer',offer:offer({unit_amount:7999,regular_amount:9999})});
  await call({action:'name',name:'Bublo — Pianka Max',product_name:'Pianka Max'});
  await age(8);expect(await promoTick()).toHaveLength(2);
  expect(seen.length).toBeGreaterThan(4);expect(seen.every(n=>n===0)).toBe(true);
 });
 it('równoległe zmiany ceny tego samego sklepu dają jeden spójny wynik — bez podwójnych Price i wpisów, historia zgodna ze Stripe',async()=>{
  await published();slowStripe(15);
  const offers=[offer({unit_amount:8499,regular_amount:10999}),offer({unit_amount:7999,regular_amount:9999}),offer({unit_amount:8499,regular_amount:10999}),offer({unit_amount:9299,regular_amount:11999,name:'Bublo — Pianka 2'})];
  const results=await Promise.allSettled(offers.map(o=>call({action:'offer',offer:o})));
  expect(results.map(r=>r.status)).toEqual(['fulfilled','fulfilled','fulfilled','fulfilled']);
  const b=await one('SELECT offer FROM autonomous_store_builds WHERE build_id=$1',[build]);
  // Zapisana oferta to w całości jedna z wysłanych (nie mieszanka dwóch); sklepy test i live mają tę samą.
  const sent=offers.find(o=>o.unit_amount===b.offer.unit_amount&&o.regular_amount===b.offer.regular_amount&&o.name===b.offer.name);expect(sent).toBeDefined();
  for(const s of (await baza().query('SELECT autonomous_offer FROM stores WHERE autonomous_build_id=$1',[build])).rows)expect(s.autonomous_offer).toEqual(b.offer);
  for(const mode of ['test','live'] as const){
   const h=await history(mode);
   // Każda zmiana zapisana raz: kolejne wpisy różnią się ceną.
   for(let i=1;i<h.length;i++)expect([h[i].unit_amount,h[i].regular_amount]).not.toEqual([h[i-1].unit_amount,h[i-1].regular_amount]);
   // Omnibus = Stripe: każdy wpis wskazuje Price z dokładnie tą kwotą i walutą na produkcie tej budowy; oferta — ostatni wpis.
   for(const e of h)expect(stripe.state.prices.find(p=>p.id===e.stripe_price_id)).toMatchObject({mode,unit_amount:e.unit_amount,currency:'pln',product:b.offer[`${mode}_product_id`]});
   expect(b.offer[`${mode}_price_id`]).toBe(h.at(-1).stripe_price_id);
  }
  // Jeden produkt na tryb i jeden aktywny Price na kwotę — także gdy dwie zmiany szły równolegle na tę samą cenę (druga
  // runda: Price planu, który przegrał, jest wyłączany, a nie zostaje aktywny i nieużywany).
  const products=stripe.state.products.map((p:any)=>p.mode);expect(products.sort()).toEqual(['live','test']);
  const prices=stripe.state.prices.filter((p:any)=>p.active).map((p:any)=>`${p.mode}:${p.product}:${p.unit_amount}:${p.currency}`);expect(new Set(prices).size).toBe(prices.length);
  const used=new Set([...(await history('test')),...(await history('live'))].map(e=>e.stripe_price_id));
  for(const p of stripe.state.prices)expect(p.active,`${p.id} ${p.unit_amount}`).toBe(used.has(p.id));
  // Nazwa w Stripe = nazwa w zapisanej ofercie.
  for(const p of stripe.state.products)expect(p.name).toBe(b.offer.name);
 });
 // Końcowa odmowa planu (OFFER_CHANGED po 4 próbach). Dotąd zostawała nazwa z przegranego planu na produkcie
 // Stripe i aktywne, nieużywane Price'y z każdej próby.
 it('odmowa po 4 próbach — nazwa w Stripe jak w przyjętej ofercie, Price\'y przegranego planu wyłączone, późniejsza zmiana na tę samą kwotę ma aktywny Price',async()=>{
  await published();
  const accepted=await one('SELECT offer FROM autonomous_store_builds WHERE build_id=$1',[build]);
  // Inny zapis oferty w trakcie każdego planu: każde wyszukiwanie ceny w Stripe zmienia zapisaną ofertę (jak równoległy zapis).
  let interfere=true;
  slowStripe(1,async()=>{if(interfere)await baza().query("UPDATE autonomous_store_builds SET offer=jsonb_set(offer,'{fingerprint}',to_jsonb(gen_random_uuid()::text)) WHERE build_id=$1",[build]);});
  await expect(call({action:'offer',offer:offer({unit_amount:7777,regular_amount:9999,name:'Bublo — Pianka Nowa'})})).rejects.toMatchObject({code:'OFFER_CHANGED'});
  interfere=false;
  const after=await one('SELECT offer FROM autonomous_store_builds WHERE build_id=$1',[build]);
  expect(after.offer.name).toBe(accepted.offer.name);
  for(const p of stripe.state.products)expect(p.name,p.mode).toBe(after.offer.name);
  // Price'y dla 9999 (cena regularna nowej oferty, oba tryby) powstały w planie i żaden nie jest aktywny; aktywne = tylko z historii.
  const used=new Set([...(await history('test')),...(await history('live'))].map(e=>e.stripe_price_id));
  expect(stripe.state.prices.filter(p=>p.unit_amount===9999).length).toBeGreaterThan(0);
  for(const p of stripe.state.prices)expect(p.active,`${p.id} ${p.unit_amount}`).toBe(used.has(p.id));
  // Późniejsza zmiana na tę samą kwotę: nie bierze wyłączonego Price'u — oferta i historia wskazują aktywny Price z tą kwotą.
  await call({action:'offer',offer:offer({unit_amount:7777,regular_amount:9999,name:'Bublo — Pianka Nowa'})});
  const done=await one('SELECT offer FROM autonomous_store_builds WHERE build_id=$1',[build]);
  for(const mode of ['test','live'] as const){
   const price=stripe.state.prices.find(p=>p.id===done.offer[`${mode}_price_id`]);
   expect(price,mode).toMatchObject({active:true,unit_amount:(await history(mode)).at(-1).unit_amount,mode});
  }
  for(const p of stripe.state.products)expect(p.name).toBe('Bublo — Pianka Nowa');
  const used2=new Set([...(await history('test')),...(await history('live'))].map(e=>e.stripe_price_id));
  for(const p of stripe.state.prices)expect(p.active,`${p.id} ${p.unit_amount}`).toBe(used2.has(p.id));
 });
 it('COMMERCE_BACKEND: domyślnie zdalny backend starej apki, przy local — w tym procesie',async()=>{
  let remote=0;vi.stubGlobal('fetch',routeFetch({'http://localhost:3000':()=>{remote++;return Response.json({stripe_live:false});}}).fetch);
  expect(await commerce({action:'readiness',build_id:build})).toEqual({stripe_live:false});expect(remote).toBe(1);
  vi.stubEnv('COMMERCE_BACKEND','local');expect(await commerce({action:'readiness',build_id:build})).toMatchObject({stripe_live:true});expect(remote).toBe(1);
 });
});
