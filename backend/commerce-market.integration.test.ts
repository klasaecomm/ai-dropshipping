// Sprzedaż na rynek zagraniczny na prawdziwym PostgreSQL z atrapami Stripe/Resend/BFF: kasa w języku
// i walucie oferty, dostawa tylko do kraju rynku, snapshot rynku w zamówieniu, mail w języku zamówienia (nie panelu),
// wycena dostawy do kraju klienta zapisywana i odczytywana z datą; brak trasy nie daje wyceny do PL.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {checkoutRoute} from './commerce-checkout';
import {sendOrderEmails} from './commerce-emails';
import {marketQuote} from './market-shipping';
import {commerceDb,resetCommerce,one,seedStore,seedOrder,commerceEnv,routeFetch,fakeStripe,BFF,TEST_KEY} from './test-fixtures/commerce';
import {builderCommerce} from './commerce-builder';
import {offerView} from './store-pricing';
import {snapshotMarket} from '../shared/markets';

const MARKET={id:'de-DE',country:'DE',currency:'EUR',content_locale:'de-DE',language:'de',stripe_locale:'de',profile_version:1};
describe.skipIf(!process.env.TEST_DATABASE_URL)('rynek zagraniczny w sprzedaży',()=>{
 let stripe:ReturnType<typeof fakeStripe>;const quoteCalls:string[]=[];let quote:any;let quoteByOrigin:Record<string,any>={};
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);stripe=fakeStripe();quoteCalls.length=0;quoteByOrigin={};
  quote={countryIsoCode:'DE',skuFound:true,saleable:true,stock:5,offerSalePrice:4.2,currency:'USD',shippingOptions:[{serviceName:'CAINIAO_STANDARD',estimatedDeliveryTime:'8-14day',freightAmount:3.1,freightCurrency:'USD',errorCode:'0'}],shippingError:null};
  vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':stripe.handler,
   [`${BFF}/bff/aliexpress/products/`]:c=>{quoteCalls.push(c.url);const q=new URL(c.url).searchParams,origin=q.get('shipFromCountryIsoCode');
    return Response.json({...quote,countryIsoCode:q.get('countryIsoCode'),shipFromCountryIsoCode:origin,...(quoteByOrigin[origin!]??{})});},
   'https://api.nbp.pl/':()=>Response.json([{effectiveDate:'2026-10-17',rates:[{code:'USD',mid:4},{code:'EUR',mid:4.3},{code:'CNY',mid:0.55}]}]),
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json({localProductId:'x',sources:[{sourceId:7,type:'PRIMARY',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'200'}]}),
   [`${BFF}/bff/aliexpress/product-mappings`]:()=>Response.json({ok:true}),
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'vexilo.example',status:'verified'}]})}).fetch);
  vi.stubEnv('COMMERCE_PUBLIC','on');
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 const post=(storeId:string,key:string)=>checkoutRoute(new Request('https://x.test/functions/v1/store-create-checkout-session',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify({store_id:storeId,quantity:1})}));

 it('kasa DE: locale de, EUR, dostawa tylko do DE i rynek zapisany w zamówieniu; sklep PL bez zmian',async()=>{
  const de=await seedStore({currency:'eur',price:23.99,cogs:6,live_url:'https://vexilo.example/de-de/',autonomous_offer:{unit_amount:2399,currency:'eur',cogs_amount:600,shipping_amount:0,shipping_countries:['DE'],market:MARKET,
   delivery:{country:'DE',service:'CAINIAO_STANDARD',min_days:8,max_days:14,estimated:'8-14day',checked_at:'2026-10-19T10:00:00Z'}}});
  const r=await post(de.storeId,'checkout-key-de-0001');expect(r.status).toBe(201);
  const form=[...stripe.state.sessions.values()].at(-1).form;
  expect(form).toMatchObject({locale:'de','line_items[0][price_data][currency]':'eur','line_items[0][price_data][unit_amount]':'2399','shipping_address_collection[allowed_countries][0]':'DE',
   'metadata[market]':'de-DE','metadata[locale]':'de-DE','metadata[delivery_days]':'8-14','success_url':expect.stringContaining('https://vexilo.example/de-de/?checkout=success')});
  expect(form['shipping_address_collection[allowed_countries][1]']).toBeUndefined();
  expect(await one('SELECT currency,unit_amount,metadata FROM store_orders')).toMatchObject({currency:'eur',unit_amount:2399,metadata:{market:'de-DE',locale:'de-DE',delivery_days:'8-14'}});
  const pl=await seedStore();const r2=await post(pl.storeId,'checkout-key-pl-0001');expect(r2.status).toBe(201);
  const plForm=[...stripe.state.sessions.values()].at(-1).form;expect(plForm.locale).toBe('pl');expect(plForm['metadata[market]']).toBeUndefined();expect(plForm['shipping_address_collection[allowed_countries][0]']).toBe('PL');
  expect(plForm['metadata[delivery_days]']).toBeUndefined();
 });

 it('sklep PL: szacunek z oferty zostaje w zamówieniu do audytu, a polski mail podaje stałą zasadę dostawy, bez rynku; kasa Stripe po polsku',async()=>{
  const pl=await seedStore({contact_email:null,autonomous_offer:{unit_amount:48699,regular_amount:60899,currency:'pln',cogs_amount:11500,shipping_amount:0,shipping_countries:['PL'],
   delivery:{country:'PL',service:'GLS_ES, DHL_ES',min_days:2,max_days:10,estimated:'2-10day',checked_at:'2026-10-20T16:15:41Z'}}});
  const r=await post(pl.storeId,'checkout-key-pl-0002');expect(r.status).toBe(201);
  const form=[...stripe.state.sessions.values()].at(-1).form;
  expect(form['metadata[delivery_days]']).toBe('2-10');expect(form['metadata[market]']).toBeUndefined();expect(form['metadata[locale]']).toBeUndefined();expect(form.locale).toBe('pl');
  const order=await one("SELECT id,metadata FROM store_orders ORDER BY created_at DESC LIMIT 1");expect(order.metadata).toMatchObject({delivery_days:'2-10'});expect(order.metadata.locale).toBeUndefined();
  await baza().query("UPDATE store_orders SET status='payment_succeeded',paid_at=now(),customer_email='jan@example.test',customer_name='Jan Kowalski',shipping_address=$2 WHERE id=$1",[order.id,JSON.stringify({fullName:'Jan Kowalski',addressLine1:'Prosta 1',zipCode:'00-001',city:'Warszawa',countryIsoCode:'PL'})]);
  const sent:any[]=[];
  await sendOrderEmails({limit:5,send:async(payload)=>{sent.push(payload);return 'msg_'+sent.length;}});
  expect(sent).toHaveLength(1);expect(sent[0].subject).toMatch(/^.+ — Zamówienie .+ przyjęte$/);
  expect(sent[0].text).toContain('Wysyłka w 1 dzień roboczy, dostawa do 14 dni.');expect(sent[0].text).not.toMatch(/7–14|2–10/);
 });

 it('sklep z kreatora: zamówienie zapisuje termin wersji strony, na której kupiono — live opublikowanej, test kandydata w odbiorze',async()=>{
  const rule={max_days:14,text:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni',basis:'operator'},long={max_days:17,text:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni',basis:'selected_offer'};
  const published='a'.repeat(64),candidate='b'.repeat(64),confirmation={confirmed_by:'selected_offer',product_id:'100',sku_id:'200',country:'PL',max_days:14,estimate_max_days:21};
  const run=async(promises:Record<string,unknown>)=>{
   const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),randomUUID(),randomUUID()])).rows[0].id;
   // Bieżąca oferta ma już inny termin (nieodebrana edycja): kasa i tak bierze termin wersji strony.
   return (await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,published_hash,candidate_hash,delivery_promises,offer) VALUES($1,$2,$3,'v','full','repairing',$4,$5,$6,$7) RETURNING id",
    [randomUUID(),draft,randomUUID(),published,candidate,promises,{delivery_confirmation:confirmation,delivery_promise:{max_days:21,text:'Wysyłka w 1 dzień roboczy, dostawa do 21 dni',basis:'selected_offer'}}])).rows[0].id as string;
  };
  const offer={unit_amount:48699,currency:'pln',cogs_amount:11500,shipping_amount:0,shipping_countries:['PL'],live_price_id:'price_live_fixture',test_price_id:'price_test_fixture',
   delivery:{country:'PL',service:'CAINIAO_STANDARD',min_days:8,max_days:21,estimated:'8-21day',checked_at:'2026-10-30T10:00:00Z'}};
  const bought=async(build:string,mode:'live'|'test')=>{const s=await seedStore({autonomous_build_id:build,autonomous_offer:offer,payment_mode:mode});
   expect((await post(s.storeId,`checkout-key-promise-${mode}-${build.slice(0,8)}`)).status).toBe(201);
   return (await one('SELECT metadata FROM store_orders WHERE store_id=$1',[s.storeId])).metadata;};
  const pinned=await run({[published]:rule,[candidate]:long});
  expect(await bought(pinned,'live')).toMatchObject({delivery_days:'8-21',delivery_promise:rule.text});
  expect(await bought(pinned,'test')).toMatchObject({delivery_days:'8-21',delivery_promise:long.text});
  expect([...stripe.state.sessions.values()].at(-1).form['metadata[delivery_promise]']).toBe(long.text);
  // Wersja sprzed przypinania: termin z oferty sklepu i jej potwierdzenia (znane 21 dni), nie wymyślone „do 14 dni”.
  expect(await bought(await run({}),'live')).toMatchObject({delivery_promise:'Wysyłka w 1 dzień roboczy, dostawa do 21 dni'});
 });

 it('kasa i mail DE z dostawą do kraju 20 dni: termin zamówienia w języku kraju, nie „14 Tagen”',async()=>{
  const de=await seedStore({currency:'eur',price:23.99,cogs:6,contact_email:null,live_url:'https://vexilo.example/de-de/',autonomous_offer:{unit_amount:2399,currency:'eur',cogs_amount:600,shipping_amount:0,shipping_countries:['DE'],market:MARKET,
   delivery:{country:'DE',service:'CAINIAO_STANDARD',min_days:9,max_days:20,estimated:'9-20day',checked_at:'2026-11-05T10:00:00Z'}}});
  const r=await post(de.storeId,'checkout-key-de-0020');expect(r.status).toBe(201);
  const form=[...stripe.state.sessions.values()].at(-1).form;
  expect(form).toMatchObject({'metadata[delivery_days]':'9-20','metadata[delivery_promise]':'Versand innerhalb von 1 Werktag, Lieferung innerhalb von 20 Tagen','metadata[delivery_promise_days]':'20'});
  const order=await one("SELECT id,metadata FROM store_orders ORDER BY created_at DESC LIMIT 1");
  expect(order.metadata).toMatchObject({locale:'de-DE',delivery_promise:'Versand innerhalb von 1 Werktag, Lieferung innerhalb von 20 Tagen',delivery_promise_days:'20'});
  await baza().query("UPDATE stores SET market=$2 WHERE id=$1",[de.storeId,JSON.stringify(MARKET)]);
  await baza().query("UPDATE store_orders SET status='payment_succeeded',paid_at=now(),customer_email='anna@example.test',customer_name='Anna Schmidt',shipping_address=$2 WHERE id=$1",[order.id,JSON.stringify({fullName:'Anna Schmidt',addressLine1:'Hauptstr. 1',zipCode:'10115',city:'Berlin',countryIsoCode:'DE'})]);
  const sent:any[]=[];
  await sendOrderEmails({limit:5,send:async(payload)=>{sent.push(payload);return 'msg_'+sent.length;}});
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 20 Tagen.');expect(sent[0].text).not.toContain('Lieferung innerhalb von 14 Tagen');
 });
 it('mail potwierdzenia w języku zamówienia DE, nawet gdy panel ma inny rynek',async()=>{
  const de=await seedStore({currency:'eur',contact_email:null,autonomous_offer:{unit_amount:2399,currency:'eur',market:MARKET}});
  await baza().query("UPDATE stores SET market=$2 WHERE id=$1",[de.storeId,JSON.stringify(MARKET)]);
  await baza().query("UPDATE app_market_setting SET market_id='cs-CZ'").catch(()=>{});
  const {orderId}=await seedOrder(de,{status:'payment_succeeded',currency:'eur',amount:2399,metadata:{market:'de-DE',locale:'de-DE',delivery_days:'8-14'}});
  await baza().query("UPDATE store_orders SET paid_at=now(),customer_email='anna@example.test',customer_name='Anna Schmidt',shipping_address=$2 WHERE id=$1",[orderId,JSON.stringify({fullName:'Anna Schmidt',addressLine1:'Hauptstr. 1',zipCode:'10115',city:'Berlin',countryIsoCode:'DE'})]);
  const sent:any[]=[];
  await sendOrderEmails({limit:5,send:async(payload)=>{sent.push(payload);return 'msg_'+sent.length;}});
  expect(sent).toHaveLength(1);
  expect(sent[0].subject).toMatch(/^.+ — Bestellung .+ eingegangen$/);expect(sent[0].text).toContain('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen.');expect(sent[0].text).not.toContain('8–14');expect(sent[0].html).toContain('<html lang="de">');
  expect(sent[0].text).not.toMatch(/Dziękujemy|Zamówienie|7–14 dni/);
 });

 it('wycena dostawy do kraju klienta: zapis z datą, odczyt z zapisu, brak trasy jawnie bez PL',async()=>{
  const product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[product,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'P',$2,$2,$2,'https://e.example','',30,'B','{}','P','R','R','N')",[product,'e.example/'+product,900000+Math.floor(Math.random()*90000)]);
  const sku={product_id:'1005009000001',sku_id:'12000000001'};
  const first=await marketQuote(product,sku,'DE');
  expect(first).toMatchObject({status:'ok',country:'DE',sku:{price:4.2,currency:'USD'},shipping:{amount:3.1,min_days:8,max_days:14}});
  expect(quoteCalls[0]).toContain('/products/1005009000001/variants/12000000001/market-quote?countryIsoCode=DE&quantity=1&shipFromCountryIsoCode=CN');
  expect((await marketQuote(product,sku,'DE')).checked_at).toBe(first.checked_at);expect(quoteCalls).toHaveLength(1);
  quote={...quote,shippingOptions:[],shippingError:'AliExpress shipping options response does not contain service_name'};
  const se=await marketQuote(product,sku,'SE');
  expect(se).toMatchObject({status:'unsupported',country:'SE',shipping:null});expect(se.error).toContain('nie dostarcza wybranego SKU do kraju SE');
  expect(quoteCalls.at(-1)).toContain('countryIsoCode=SE');expect(quoteCalls.some(u=>u.includes('countryIsoCode=PL'))).toBe(false);
  expect((await one("SELECT count(*)::int AS n FROM market_shipping_quotes WHERE product_id=$1",[product])).n).toBe(2);
 });
 it('magazyn nadania jest częścią klucza wyceny: ten sam SKU, kraj i ilość z innego magazynu nie dostaje cudzej trasy',async()=>{
  const product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[product,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'P',$2,$2,$2,'https://e.example','',30,'B','{}','P','R','R','N')",[product,'e.example/'+product,900000+Math.floor(Math.random()*90000)]);
  quoteByOrigin={ES:{shippingOptions:[{serviceName:'ES_LOCAL',estimatedDeliveryTime:'3-5day',freightAmount:1.2,freightCurrency:'EUR',errorCode:'0'}]}};
  // Zapis sprzed kolumny magazynu (ship_from NULL) — świeży, ale bez znanej trasy: nie może być zwrócony.
  await baza().query("INSERT INTO market_shipping_quotes(product_id,aliexpress_product_id,sku_id,country,quantity,status,result) VALUES($1,'1005009000001','12000000001','DE',1,'ok',$2)",[product,JSON.stringify({status:'ok',shipping:{service:'OLD',amount:0.01,currency:'USD'}})]);
  const cn=await marketQuote(product,{product_id:'1005009000001',sku_id:'12000000001'},'DE');
  expect(cn).toMatchObject({status:'ok',ship_from:'CN',shipping:{service:'CAINIAO_STANDARD',amount:3.1,currency:'USD'}});expect(quoteCalls).toHaveLength(1);
  const es=await marketQuote(product,{product_id:'1005009000001',sku_id:'12000000001',ship_from_country:'ES'},'DE');
  expect(es).toMatchObject({status:'ok',ship_from:'ES',shipping:{service:'ES_LOCAL',amount:1.2,currency:'EUR',min_days:3,max_days:5}});
  expect(quoteCalls).toHaveLength(2);expect(quoteCalls[1]).toContain('shipFromCountryIsoCode=ES');
  // Każda trasa czyta własny zapis, bez kolejnych wywołań.
  expect((await marketQuote(product,{product_id:'1005009000001',sku_id:'12000000001'},'DE')).shipping?.service).toBe('CAINIAO_STANDARD');
  expect((await marketQuote(product,{product_id:'1005009000001',sku_id:'12000000001',ship_from_country:'ES'},'DE')).shipping?.service).toBe('ES_LOCAL');
  expect(quoteCalls).toHaveLength(2);
  expect((await baza().query('SELECT ship_from FROM market_shipping_quotes WHERE product_id=$1 ORDER BY checked_at',[product])).rows.map((r:any)=>r.ship_from)).toEqual([null,'CN','ES']);
  // Opcje w różnych walutach: porównanie po kursie NBP z zapisem kursów (2 USD = 8 zł > 10 CNY = 5,50 zł).
  quoteByOrigin={DE:{shippingOptions:[{serviceName:'USD_LINE',estimatedDeliveryTime:'8-14day',freightAmount:2,freightCurrency:'USD',errorCode:'0'},{serviceName:'CNY_LINE',estimatedDeliveryTime:'9-14day',freightAmount:10,freightCurrency:'CNY',errorCode:'0'}]}};
  const mixed=await marketQuote(product,{product_id:'1005009000001',sku_id:'12000000001',ship_from_country:'DE'},'DE');
  expect(mixed).toMatchObject({status:'ok',ship_from:'DE',shipping:{service:'CNY_LINE',amount:10,currency:'CNY',compared_fx:{table:'A',effective_date:'2026-10-17',rates:{USD:4,CNY:0.55}}}});
 });
 it('oferta DE: cena w EUR jako osobny Price i osobna historia cen; publikacja pod ścieżką rynku wspólnej domeny',async()=>{
  const build=randomUUID(),call=(body:Record<string,unknown>)=>builderCommerce({build_id:build,...body});
  const prepared=await call({action:'prepare',source:'ai',source_product_id:randomUUID(),snapshot:{product:{name:'Handschuh'}},market:MARKET});
  expect((await one('SELECT market FROM stores WHERE id=$1',[prepared.test_store_id])).market).toEqual(MARKET);
  await call({action:'identity',domain:'vexilo.example',contact_email:'kontakt@vexilo.example'});await call({action:'fulfillment'});
  const r=await call({action:'offer',offer:{name:'Vexilo — Handschuh',unit_amount:2399,regular_amount:2999,currency:'eur',cogs_amount:589,shipping_amount:0,shipping_countries:['DE'],merchant:{name:'Firma',contact_email:'kontakt@vexilo.example'},market:MARKET,
   delivery:{country:'DE',service:'CAINIAO_STANDARD',min_days:8,max_days:14,estimated:'8-14day',checked_at:'2026-10-19T10:00:00Z'}}});
  expect(stripe.state.keys.every(k=>k===TEST_KEY)).toBe(true);expect(stripe.state.prices[0]).toMatchObject({unit_amount:2999,currency:'eur'});
  expect(r.prices.test).toMatchObject({price:2999,currency:'eur',regular_price:null});
  expect(offerView(r.prices.test,snapshotMarket('de-DE','global-default')).text).toMatchObject({price:'29,99\u00a0€',shipping:'Kostenloser Versand'});
  expect((await one('SELECT currency FROM store_price_history WHERE store_id=$1',[prepared.test_store_id])).currency).toBe('eur');
  const published=await call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://vexilo.example/de-de/'});
  expect(published.live_url).toBe('https://vexilo.example/de-de/');
  await expect(call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://evil.test/de-de/'})).rejects.toThrow('zatwierdzonej domeny');
 });
});
