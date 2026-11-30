import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {checkoutRoute,returnUrlAllowed,statementDescriptorSuffix,convertMinorUnitsUp,resolveAliExpressCheckoutSources} from './commerce-checkout';
import {commerceDb,resetCommerce,rows,one,seedStore,commerceEnv,routeFetch,fakeStripe,LIVE_KEY,TEST_KEY,BFF,type Store} from './test-fixtures/commerce';
// Checkout sklepu: rezerwacja po Idempotency-Key, próg kosztu (stały i z wyceny AliExpress + NBP), sesja Stripe i poprawka 4.
describe.skipIf(!process.env.TEST_DATABASE_URL)('checkout sklepu — PostgreSQL i atrapy Stripe/BFF/NBP',()=>{
 let store:Store,stripe:ReturnType<typeof fakeStripe>,net:ReturnType<typeof routeFetch>,quote:{unitCost?:number;freight:number;currency:string;sources:any[]};
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);store=await seedStore();stripe=fakeStripe();
  quote={freight:3.5,currency:'USD',sources:[{sourceId:7,type:'PRIMARY',enabled:true,priority:1,aliExpressProductId:'100',aliExpressSkuId:'200'}]};
  net=routeFetch({'https://api.stripe.com':stripe.handler,
   [`${BFF}/bff/aliexpress/product-sourcing/`]:c=>c.url.includes('/shipping-options')
    ?Response.json({refreshedAt:new Date().toISOString(),options:[{serviceName:'CAINIAO_STANDARD',freightAmount:quote.freight,freightCurrency:quote.currency,errorCode:'0'}],...(quote.unitCost!=null?{unitCostAmount:quote.unitCost,unitCostCurrency:'USD'}:{})})
    :Response.json({sources:quote.sources}),
   'https://api.nbp.pl/api/exchangerates/tables/A':()=>Response.json([{effectiveDate:'2026-09-08',rates:[{code:'USD',mid:4},{code:'EUR',mid:4.3},{code:'CNY',mid:.56}]}])});
  vi.stubGlobal('fetch',net.fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 const post=(body:Record<string,unknown>,key:string|null='checkout-key-0001',headers:Record<string,string>={})=>checkoutRoute(new Request('http://localhost:8080/functions/v1/store-create-checkout-session',{method:'POST',headers:{'content-type':'application/json',...(key?{'idempotency-key':key}:{}),...headers},body:JSON.stringify(body)}));
 const created=()=>stripe.state.created.filter(x=>x==='session').length;
 const session=()=>[...stripe.state.sessions.values()].at(-1).form;
 it('tworzy sesję z ceną z bazy, nazwą sklepu na wyciągu i numerem zamówienia w powrocie; powtórka zwraca tę samą sesję',async()=>{
  const r=await post({store_id:store.storeId,quantity:2,price:1,unit_amount:1,currency:'usd',metadata:{utm_campaign:'100001',store_order_id:'spoof'}},'checkout-key-0001',{'x-forwarded-for':'1.2.3.4, 198.51.100.1','user-agent':'UA'});
  expect(r.status).toBe(201);const body=await r.json();expect(body).toMatchObject({checkoutUrl:expect.stringContaining('checkout.stripe.com'),orderId:expect.any(String)});
  const form=session();
  expect(form).toMatchObject({'line_items[0][quantity]':'2','line_items[0][price_data][unit_amount]':'8799','line_items[0][price_data][currency]':'pln','line_items[0][price_data][product_data][name]':'Pianka do kanapy',
   'payment_intent_data[statement_descriptor_suffix]':'BUBLOSHOP','branding_settings[display_name]':'Bublo Shop','client_reference_id':body.orderId,'metadata[store_order_id]':body.orderId,'metadata[utm_campaign]':'100001','metadata[klient_ip]':'1.2.3.4','phone_number_collection[enabled]':'true',
   'success_url':`https://bubloshop.example?checkout=success&order_id=${body.orderId}`,'shipping_address_collection[allowed_countries][0]':'PL'});
  expect(stripe.state.keys).toEqual([LIVE_KEY]);
  expect(await one('SELECT status,unit_amount,total_amount,product_cost_amount,minimum_charge_amount,stripe_checkout_session_id FROM store_orders')).toMatchObject({status:'checkout_created',unit_amount:8799,total_amount:17598,product_cost_amount:4000,minimum_charge_amount:4000});
  const again=await post({store_id:store.storeId,quantity:2,price:1,unit_amount:1,currency:'usd',metadata:{utm_campaign:'100001',store_order_id:'spoof'}},'checkout-key-0001',{'x-forwarded-for':'1.2.3.4, 198.51.100.1','user-agent':'UA'});
  expect(await again.json()).toMatchObject({orderId:body.orderId,checkoutSessionId:body.checkoutSessionId,idempotentReplay:true});expect(created()).toBe(1);
 });
 it('ten sam klucz z innym koszykiem to konflikt 409, a brak klucza 400',async()=>{
  expect((await post({store_id:store.storeId})).status).toBe(201);
  const conflict=await post({store_id:store.storeId,quantity:3});expect(conflict.status).toBe(409);expect((await conflict.json()).code).toBe('IDEMPOTENCY_CONFLICT');
  expect((await post({store_id:store.storeId},null)).status).toBe(400);expect((await post({store_id:store.storeId},'short')).status).toBe(400);expect(created()).toBe(1);
 });
 it('cena poniżej kosztu realizacji nie tworzy sesji ani zamówienia',async()=>{
  await baza().query('UPDATE stores SET manual_shipping_amount=8000 WHERE id=$1',[store.storeId]);
  const r=await post({store_id:store.storeId});expect(r.status).toBe(422);expect((await r.json()).code).toBe('CHECKOUT_PRICE_BELOW_FULFILLMENT_COST');
  expect(await rows('store_orders')).toHaveLength(0);expect(created()).toBe(0);
 });
 it('wycena u dostawcy: koszt z aukcji i wysyłka przeliczone w górę kursem NBP, najdroższe źródło wyznacza próg',async()=>{
  await baza().query("UPDATE stores SET shipping_cost_source='quote' WHERE id=$1",[store.storeId]);
  quote.unitCost=5;quote.sources.push({sourceId:8,type:'BACKUP',enabled:true,priority:2});
  const r=await post({store_id:store.storeId});expect(r.status).toBe(201);
  const order=await one('SELECT product_cost_amount,shipping_cost_amount,minimum_charge_amount,cost_breakdown FROM store_orders');
  expect(order).toMatchObject({product_cost_amount:2000,shipping_cost_amount:1400,minimum_charge_amount:3400});
  expect(order.cost_breakdown).toMatchObject({productCost:{source:'aliexpress'},exchangeRates:{provider:'NBP',rates:{usd:4,pln:1}}});
  expect(order.cost_breakdown.shippingQuotes).toHaveLength(2);
  quote.unitCost=30;const below=await post({store_id:store.storeId},'checkout-key-0002');expect(below.status).toBe(422);expect((await below.json()).code).toBe('CHECKOUT_PRICE_BELOW_FULFILLMENT_COST');
  quote.sources=[];const missing=await post({store_id:store.storeId},'checkout-key-0003');expect(missing.status).toBe(422);expect((await missing.json()).code).toBe('ALIEXPRESS_SOURCE_NOT_READY');
 });
 it('sklep z kreatora: cło i opłaty UE podnoszą próg kasy, a zamówienie zapisuje je w rozbiciu, nie w minimum',async()=>{
  const offer=(cogs:number)=>({unit_amount:8799,currency:'pln',cogs_amount:cogs,shipping_amount:0,shipping_countries:['PL'],live_price_id:'price_live_fixture',delivery:{country:'PL',ship_from:'CN'}});
  const ok=await seedStore({autonomous_build_id:randomUUID(),autonomous_offer:offer(4000)});
  const r=await post({store_id:ok.storeId},'checkout-key-fee-ok');expect(r.status).toBe(201);
  const order=await one('SELECT product_cost_amount,shipping_cost_amount,minimum_charge_amount,cost_breakdown FROM store_orders WHERE store_id=$1',[ok.storeId]);
  // 5 EUR × (1 + 23% VAT) × 4,3 zł = 26,45 zł; minimum zamówienia = towar + dostawa, jak pilnuje baza.
  expect(order).toMatchObject({product_cost_amount:4000,shipping_cost_amount:0,minimum_charge_amount:4000,cost_breakdown:{importFee:{amount:2645,currency:'pln',ship_from:'CN'}}});
  // Towar 70 zł mieści się w cenie 87,99 zł, ale z opłatą 26,45 zł już nie — kasa odmawia bez zamówienia.
  const tight=await seedStore({autonomous_build_id:randomUUID(),autonomous_offer:offer(7000)});
  const below=await post({store_id:tight.storeId},'checkout-key-fee-low');expect(below.status).toBe(422);expect((await below.json()).code).toBe('CHECKOUT_PRICE_BELOW_FULFILLMENT_COST');
  expect(await rows('store_orders')).toHaveLength(1);
 });
 it('poprawka 4: powrót z Checkout tylko na adres tego sklepu (zamknięte otwarte przekierowanie)',async()=>{
  for(const url of ['https://evil.example/phish','https://bubloshop.example.evil.example/','javascript:alert(1)','https://user:pass@bubloshop.example/','http://bubloshop.example/'])
   expect((await post({store_id:store.storeId,success_url:url},'checkout-key-'+randomUUID())).status).toBe(400);
  expect((await post({store_id:store.storeId,cancel_url:'https://evil.example'},'checkout-key-cancel')).status).toBe(400);
  expect(created()).toBe(0);expect(await rows('store_orders')).toHaveLength(0);
  const ok=await post({store_id:store.storeId,success_url:'https://www.bubloshop.example/dziekujemy?x=1'},'checkout-key-www');expect(ok.status).toBe(201);
  expect(session().success_url).toMatch(/^https:\/\/www\.bubloshop\.example\/dziekujemy\?x=1&checkout=success&order_id=/);
  const build=randomUUID(),shop={live_url:null,autonomous_build_id:build,domain:'sklep-pianka.example'};
  expect(returnUrlAllowed(shop,`https://shops.fixture.test/s/${build}/abc/`)).toBe(true);
  expect(returnUrlAllowed(shop,`https://shops.fixture.test/s/${randomUUID()}/abc/`)).toBe(false);
  expect(returnUrlAllowed(shop,'https://www.sklep-pianka.example/__review/x/')).toBe(true);
  expect(returnUrlAllowed({live_url:`https://shops.fixture.test/s/${build}/live/`,autonomous_build_id:null,domain:null},`https://shops.fixture.test/s/${randomUUID()}/live/`)).toBe(false);
 });
 it('sklep testowy płaci wyłącznie kluczem testowym, a brak klucza trybu to błąd bez sesji',async()=>{
  const test=await seedStore({payment_mode:'test',fulfillment_mode:'manual',live_url:null});
  expect((await post({store_id:test.storeId})).status).toBe(201);expect(stripe.state.keys).toEqual([TEST_KEY]);
  vi.stubEnv('STRIPE_TEST_SECRET_KEY','sk_live_wrong_mode');const r=await post({store_id:test.storeId},'checkout-key-other');expect(r.status).toBe(500);expect((await r.json()).code).toBe('STRIPE_SECRET_KEY_MISSING');
 });
 it('odrzucenie przez Stripe oznacza zamówienie i zwraca 502',async()=>{
  vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':()=>Response.json({error:{code:'parameter_invalid'}},{status:400})}).fetch);
  const r=await post({store_id:store.storeId});expect(r.status).toBe(502);expect((await one('SELECT status,last_error FROM store_orders')).status).toBe('checkout_failed');
 });
 it('nieznany sklep i nieprawidłowe dane nie tworzą zamówienia',async()=>{
  expect((await post({store_id:randomUUID()})).status).toBe(404);expect((await post({store_id:'nie-uuid'})).status).toBe(404);expect((await post({})).status).toBe(400);
  expect((await post({store_id:store.storeId,quantity:0})).status).toBe(500);expect((await post({store_id:store.storeId,source_preference:'ANY'})).status).toBe(400);
 });
 it('drobne reguły: przeliczenie zawsze w górę, sufiks wyciągu bez polskich znaków, kolejność źródeł zapasowych',()=>{
  expect(convertMinorUnitsUp(101,'usd','pln',{usd:4.0001})).toBe(405);expect(convertMinorUnitsUp(1000,'pln','eur',{eur:4.3})).toBe(233);
  expect(statementDescriptorSuffix('https://www.bublo-shop.example',null)).toBe('BUBLO-SHOP');expect(statementDescriptorSuffix(null,'Żółta łąka')).toBe('ZOLTA LAKA');expect(statementDescriptorSuffix(null,'Bardzo długa nazwa')).toBe('BARDZO');expect(statementDescriptorSuffix(null,'123')).toBeNull();
  expect(resolveAliExpressCheckoutSources({sources:[{sourceId:2,type:'BACKUP',priority:2},{sourceId:1,type:'PRIMARY',priority:1}]})).toMatchObject({ok:true,sources:[{sourceId:1},{sourceId:2}]});
  expect(resolveAliExpressCheckoutSources({sources:[{sourceId:1,type:'PRIMARY',enabled:false}]},'PRIMARY_ONLY')).toMatchObject({ok:false});
 });
});
