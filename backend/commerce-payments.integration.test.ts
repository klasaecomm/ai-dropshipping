import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {deliverMetaPurchases} from './commerce-meta';
import {processClaimedStripeEvent,expireConfirmedCheckout,reconcilePendingCheckouts,recoverStripeEvents,webhookRoute,validateCheckoutAgainstOrder} from './commerce-webhook';
import {commerceDb,resetCommerce,rows,one,seedStore,seedOrder,commerceEnv,routeFetch,fakeStripe,stripeSignature,LIVE_KEY,TEST_KEY,LIVE_WEBHOOK,TEST_WEBHOOK,BFF,type Store} from './test-fixtures/commerce';
// Port payments.integration.test.ts, processor.test.ts i checkout-expiry.test.ts ze starej apki + webhook i odzysk zdarzeń.
describe.skipIf(!process.env.TEST_DATABASE_URL)('przyjmowanie płatności Stripe — PostgreSQL',()=>{
 let store:Store,stripe:ReturnType<typeof fakeStripe>,net:ReturnType<typeof routeFetch>;
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);store=await seedStore();stripe=fakeStripe();
  net=routeFetch({'https://api.stripe.com':stripe.handler,[BFF]:()=>Response.json({status:'ok'})});vi.stubGlobal('fetch',net.fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 async function event(type='checkout.session.completed'){
  const token=randomUUID(),id='evt_'+randomUUID();
  await baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload,processing_token,next_retry_at) VALUES($1,$2,'{}',$3,now())",[id,type,token]);
  return {p_event_id:id,p_processing_token:token};
 }
 async function setup(){
  const {orderId,session}=await seedOrder(store);
  return {...await event(),p_order_id:orderId,p_session_id:session,p_payment_intent_id:'pi_'+randomUUID().replaceAll('-',''),p_customer_email:'fixture@example.test',p_customer_name:'Fixture',p_customer_phone:null,
   p_shipping_address:{country:'PL',city:'Test'},p_amount:1000,p_currency:'pln',p_raw_event:{fixture:true},p_paid_at:'2026-08-24T12:00:00Z'};
 }
 type Args=Awaited<ReturnType<typeof setup>>;
 const accept=async(a:Args)=>(await baza().query('SELECT * FROM accept_stripe_store_payment_v2($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12::jsonb,$13)',[a.p_event_id,a.p_processing_token,a.p_order_id,a.p_session_id,a.p_payment_intent_id,a.p_customer_email,a.p_customer_name,a.p_customer_phone,JSON.stringify(a.p_shipping_address),a.p_amount,a.p_currency,JSON.stringify(a.p_raw_event),a.p_paid_at])).rows;
 async function reject(a:Args){
  const o=(await rows('store_orders'))[0];
  try{return {data:(await baza().query('SELECT reject_stripe_store_payment($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb) AS ok',[a.p_event_id,a.p_processing_token,a.p_order_id,a.p_session_id,a.p_payment_intent_id,a.p_amount,a.p_currency,
   JSON.stringify({validation_issues:[{code:'ORDER_ID_MISMATCH'}]}),'validation failed',a.p_paid_at,JSON.stringify(Object.fromEntries(['total_amount','currency','quantity','unit_amount','product_id','store_id','stripe_checkout_session_id'].map(k=>[k,o[k]])))])).rows[0].ok,error:null};}
  catch(e){return {data:null,error:e as Error};}
 }
 const expire=async(session:string)=>(await baza().query('SELECT expire_store_checkout($1) AS id',[session])).rows[0].id;
 const state=async()=>({orders:await rows('store_orders'),payments:await rows('store_payments'),jobs:await rows('store_fulfillment_jobs')});
 it('wygasza powiązany checkout idempotentnie, bez płatności i realizacji',async()=>{
  const a=await setup();
  expect(await expire('cs_foreign')).toBeNull();expect(await expire(a.p_session_id)).toBe(a.p_order_id);expect(await expire(a.p_session_id)).toBeNull();
  expect((await rows('store_orders'))[0].status).toBe('checkout_expired');expect(await rows('store_payments')).toHaveLength(0);expect(await rows('store_fulfillment_jobs')).toHaveLength(0);
 });
 it('opóźnione wygaśnięcie nie nadpisuje przyjętej płatności',async()=>{const a=await setup();await accept(a);const before=await state();expect(await expire(a.p_session_id)).toBeNull();expect(await state()).toEqual(before);});
 it.each(['payment_validation_failed','fulfilled','refunded','disputed'])('wygaśnięcie nie zmienia późniejszego statusu %s',async status=>{
  const a=await setup();await baza().query('UPDATE store_orders SET status=$1',[status]);const before=await state();expect(await expire(a.p_session_id)).toBeNull();expect(await state()).toEqual(before);
 });
 it.each(['paid_at=now()',"stripe_payment_intent_id='pi_existing'"])('nie wygasza zamówienia ze śladem płatności %s',async assignment=>{
  const a=await setup();await baza().query(`UPDATE store_orders SET ${assignment}`);expect(await expire(a.p_session_id)).toBeNull();expect((await rows('store_orders'))[0].status).toBe('checkout_created');
 });
 it('nie wygasza niespójnego checkoutu z zapisem płatności',async()=>{
  const a=await setup();await accept(a);await baza().query("UPDATE store_orders SET status='checkout_created',paid_at=NULL,stripe_payment_intent_id=NULL");
  const before=await state();expect(await expire(a.p_session_id)).toBeNull();expect(await state()).toEqual(before);
 });
 it('przyjmuje pierwszą płatność atomowo i tworzy jedno zadanie',async()=>{
  const a=await setup();expect(await accept(a)).toHaveLength(1);
  expect((await rows('store_orders'))[0]).toMatchObject({status:'payment_succeeded'});
  expect((await rows('store_payments'))[0]).toMatchObject({status:'paid',amount:1000});
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'pending'});
  expect((await rows('store_payment_events'))[0]).toMatchObject({processed:true,processing_token:null,next_retry_at:null});
  // Kolejka finansowa: każda potwierdzona płatność czeka na uzgodnienie ze Stripe.
  expect(await rows('store_financial_state','payment_id')).toHaveLength(1);
 });
 it.each(['fulfilled','fulfillment_cancelled','refunded','partially_refunded','disputed','chargeback'])('powtórzenie zachowuje późniejszy stan %s, adres i datę',async status=>{
  const a=await setup();await accept(a);
  await baza().query("UPDATE store_orders SET status=$1,customer_name='New name',shipping_address='{}'",[status]);await baza().query("UPDATE store_fulfillment_jobs SET status='succeeded'");
  if(['refunded','partially_refunded','disputed','chargeback'].includes(status))await baza().query('UPDATE store_payments SET status=$1',[status]);
  const before=await state();await accept({...a,...await event(),p_paid_at:'2026-09-08T12:00:00Z'});
  expect(await state()).toEqual(before);expect((await rows('store_payment_events')).every(e=>e.processed)).toBe(true);
 });
 it('utracona dzierżawa wycofuje pierwszy zapis wszystkich trzech encji',async()=>{const a=await setup();const before=await state();await expect(accept({...a,p_processing_token:randomUUID()})).rejects.toThrow('claim was lost');expect(await state()).toEqual(before);});
 it('powtórzenie bez zadania nie uruchamia nowego zakupu',async()=>{
  const a=await setup();await accept(a);await baza().query('DELETE FROM store_fulfillment_jobs');const before=await state();
  await expect(accept({...a,...await event()})).rejects.toThrow('no fulfillment job');expect(await state()).toEqual(before);
 });
 it.each(['p_amount','p_currency','p_payment_intent_id'] as const)('odrzuca zmianę wcześniej przyjętej płatności: %s',async key=>{
  const a=await setup();await accept(a);const before=await state();
  await expect(accept({...a,...await event(),[key]:key==='p_amount'?900:key==='p_currency'?'eur':'pi_other'} as Args)).rejects.toThrow();expect(await state()).toEqual(before);
 });
 it('dwa różne zdarzenia tego samego checkoutu nie mnożą płatności ani zadań',async()=>{
  const a=await setup(),second={...a,...await event()};await Promise.all([accept(a),accept(second)]);
  expect(await rows('store_payments')).toHaveLength(1);expect(await rows('store_fulfillment_jobs')).toHaveLength(1);expect((await rows('store_payment_events')).every(e=>e.processed)).toBe(true);
 });
 it('błędna walidacja zapisuje cały wynik i blokadę atomowo',async()=>{
  const a=await setup();expect((await reject(a)).data).toBe(true);
  expect((await rows('store_orders'))[0].status).toBe('payment_validation_failed');expect((await rows('store_payments'))[0].status).toBe('validation_failed');
  expect((await rows('store_fulfillment_jobs'))[0].status).toBe('blocked');expect((await rows('store_payment_events'))[0].processed).toBe(true);
 });
 it('utracona dzierżawa wycofuje także odrzuconą walidację',async()=>{const a=await setup();const before=await state();expect((await reject({...a,p_processing_token:randomUUID()})).error).not.toBeNull();expect(await state()).toEqual(before);});
 it('późniejsza błędna walidacja nie uszkadza potwierdzonej płatności',async()=>{
  const a=await setup();await accept(a);const before=await state();expect((await reject({...a,...await event()})).error?.message).toContain('reconciliation');expect(await state()).toEqual(before);
 });

 // ── Przetwarzanie zdarzenia (processor.test.ts) ──
 const completed=(session:string,extra:Record<string,unknown>={})=>({id:'evt_'+randomUUID(),type:'checkout.session.completed',created:1787572800,livemode:true,data:{object:{id:session}},...extra});
 const claim=async(e:{id:string;type:string})=>{const token=randomUUID();await baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload,processing_token,attempt_count,processing_started_at) VALUES($1,$2,'{}',$3,1,now())",[e.id,e.type,token]);return token;};
 function paidSession(o:{orderId:string;session:string},over:Record<string,unknown>={}){
  return {id:o.session,payment_status:'paid',status:'complete',amount_total:1000,currency:'pln',client_reference_id:o.orderId,payment_intent:'pi_'+o.orderId.replaceAll('-',''),
   metadata:{store_order_id:o.orderId,store_id:store.storeId,product_id:store.productId,quantity:'1',checkout_source:'store-checkout'},
   line_items:{data:[{quantity:1,amount_total:1000,currency:'pln',price:{unit_amount:1000,currency:'pln'}}]},
   customer_details:{email:'buyer@example.test',name:'Jan Test',phone:'+48500100200',address:{line1:'Długa 1',city:'Gdańsk',postal_code:'80-001',country:'PL'}},...over};
 }
 it.each(['credit_pack','plan'])('zamyka obcy %s bez ponowień i zapisów zamówienia',async kind=>{
  stripe.state.sessions.set('cs_foreign',{id:'cs_foreign',payment_status:'paid',metadata:{checkoutKind:kind},client_reference_id:'customer-foreign'});
  const e=completed('cs_foreign'),token=await claim(e);
  expect(await processClaimedStripeEvent(e,token,'live')).toEqual({ok:true,ignored:'checkout_not_owned_by_store'});
  expect(await rows('store_orders')).toHaveLength(0);expect((await one('SELECT processed,processing_result FROM store_payment_events WHERE provider_event_id=$1',[e.id]))).toMatchObject({processed:true,processing_result:{ignored:'checkout_not_owned_by_store'}});
 });
 it('obcy UUID w client_reference_id nie jest dowodem własności zamówienia',async()=>{
  const o=await seedOrder(store);stripe.state.sessions.set('cs_plan',{id:'cs_plan',payment_status:'paid',metadata:{checkoutKind:'plan'},client_reference_id:o.orderId});
  const e=completed('cs_plan'),token=await claim(e);
  expect((await processClaimedStripeEvent(e,token,'live')).ignored).toBe('checkout_not_owned_by_store');
  expect((await rows('store_orders'))[0].status).toBe('checkout_created');expect(await rows('store_payments')).toHaveLength(0);
 });
 it.each([{checkout_source:'store-checkout'},{store_order_id:'X'},{store_id:'X'}])('nie ignoruje brakującego własnego zamówienia %j',async metadata=>{
  const id=randomUUID();stripe.state.sessions.set('cs_lost',{id:'cs_lost',payment_status:'paid',metadata:Object.fromEntries(Object.entries(metadata).map(([k,v])=>[k,v==='X'?id:v])),client_reference_id:id});
  const e=completed('cs_lost'),token=await claim(e);
  await expect(processClaimedStripeEvent(e,token,'live')).rejects.toThrow('store order not found');
  expect((await one('SELECT processed FROM store_payment_events WHERE provider_event_id=$1',[e.id])).processed).toBe(false);
 });
 it('nie wysyła błędnego identyfikatora do kolumny UUID',async()=>{
  stripe.state.sessions.set('cs_broken',{id:'cs_broken',payment_status:'paid',metadata:{store_order_id:'broken'}});
  const e=completed('cs_broken'),token=await claim(e);await expect(processClaimedStripeEvent(e,token,'live')).rejects.toThrow('store order not found');
 });
 it.each(['bound','fallback','bound_without_metadata'])('własny checkout %s zachowuje walidację i obsługę płatności',async mode=>{
  const o=await seedOrder(store,mode==='fallback'?{session:'cs_other_reserved'}:{});
  if(mode==='fallback')await baza().query('UPDATE store_orders SET stripe_checkout_session_id=NULL WHERE id=$1',[o.orderId]);
  const session='cs_'+mode;if(mode!=='fallback')await baza().query('UPDATE store_orders SET stripe_checkout_session_id=$2 WHERE id=$1',[o.orderId,session]);
  stripe.state.sessions.set(session,paidSession({orderId:o.orderId,session},mode==='bound_without_metadata'?{metadata:{}}:{}));
  const e=completed(session),token=await claim(e),result=await processClaimedStripeEvent(e,token,'live');
  if(mode==='bound_without_metadata'){expect(result).toMatchObject({blocked:true,code:'PAYMENT_VALIDATION_FAILED'});expect((await rows('store_orders'))[0].status).toBe('payment_validation_failed');}
  else{
   expect(result).toMatchObject({storeOrderId:o.orderId,outboxStatus:'pending'});
   const order=(await rows('store_orders'))[0];expect(order).toMatchObject({status:'payment_succeeded',stripe_checkout_session_id:session,customer_email:'buyer@example.test'});
   expect(order.paid_at.toISOString()).toBe(new Date(e.created*1000).toISOString());
   expect(order.shipping_address).toMatchObject({fullName:'Jan Test',zipCode:'80-001',countryIsoCode:'PL',email:'buyer@example.test'});
   expect((await rows('store_payments'))[0]).toMatchObject({livemode:true,status:'paid'});
  }
  expect(result.ignored).toBeUndefined();
 });
 it('utracona dzierżawa nie pozwala zgłosić zamknięcia obcego zdarzenia',async()=>{
  stripe.state.sessions.set('cs_x',{id:'cs_x',payment_status:'paid',metadata:{checkoutKind:'plan'}});
  await expect(processClaimedStripeEvent(completed('cs_x'),randomUUID(),'live')).rejects.toThrow('claim was lost');
 });
 it('niezgodna kwota sesji blokuje realizację zamiast kupować u dostawcy',async()=>{
  const o=await seedOrder(store);stripe.state.sessions.set(o.session,paidSession(o,{amount_total:1,line_items:{data:[{quantity:1,amount_total:1,currency:'pln',price:{unit_amount:1,currency:'pln'}}]}}));
  const e=completed(o.session),result=await processClaimedStripeEvent(e,await claim(e),'live');
  expect(result.issueCodes).toEqual(expect.arrayContaining(['AMOUNT_MISMATCH','LINE_ITEM_UNIT_AMOUNT_MISMATCH']));expect((await rows('store_fulfillment_jobs'))[0].status).toBe('blocked');
 });
 it('koszyk kilku kolorów: sesja z linią na kolor przyjmuje płatność, a niezgodna linia blokuje realizację',async()=>{
  // Pozycje 2× + 1× po 1000: trzy sztuki, dwie linie Stripe w kolejności dowolnej, każda w cenie jednostkowej zamówienia.
  const o=await seedOrder(store,{quantity:3,amount:1000});
  await baza().query("UPDATE store_orders SET items=$2::jsonb WHERE id=$1",[o.orderId,JSON.stringify([{variant_sku_id:'201',variant_name:'Różowy',variant_label:'Kolor',quantity:2,source_id:9},{variant_sku_id:'200',variant_name:'Szary',variant_label:'Kolor',quantity:1,source_id:7}])]);
  const lines=[{quantity:1,amount_total:1000,currency:'pln',price:{unit_amount:1000,currency:'pln'}},{quantity:2,amount_total:2000,currency:'pln',price:{unit_amount:1000,currency:'pln'}}];
  stripe.state.sessions.set(o.session,paidSession(o,{amount_total:3000,metadata:{store_order_id:o.orderId,store_id:store.storeId,product_id:store.productId,quantity:'3',checkout_source:'store-checkout'},line_items:{data:lines}}));
  const e=completed(o.session),result=await processClaimedStripeEvent(e,await claim(e),'live');
  expect(result.blocked).toBeUndefined();expect((await rows('store_fulfillment_jobs'))[0].status).toBe('pending');
  const order={id:'o',store_id:'s',product_id:'p',quantity:3,unit_amount:1000,total_amount:3000,minimum_charge_amount:0,currency:'pln',stripe_checkout_session_id:'cs',source_preference:'FORCE_SOURCE',source_id:9,logistics_service_name:null,customer_email:null,metadata:null,items:[{quantity:2},{quantity:1}]};
  const session=(data:unknown[])=>({id:'cs',payment_status:'paid',amount_total:3000,currency:'pln',client_reference_id:'o',metadata:{store_order_id:'o',store_id:'s',product_id:'p',quantity:'3'},line_items:{data}} as any);
  expect(validateCheckoutAgainstOrder(session(lines),order)).toEqual([]);
  expect(validateCheckoutAgainstOrder(session([{quantity:3,amount_total:3000,currency:'pln',price:{unit_amount:1000,currency:'pln'}}]),order).map(i=>i.code)).toEqual(['LINE_ITEMS_COUNT_MISMATCH','LINE_ITEM_QUANTITY_MISMATCH']);
  expect(validateCheckoutAgainstOrder(session([lines[0],{...lines[1],price:{unit_amount:900,currency:'pln'},amount_total:1800}]),order).map(i=>i.code)).toEqual(['LINE_ITEM_UNIT_AMOUNT_MISMATCH','LINE_ITEM_AMOUNT_MISMATCH']);
 });
 it('próg kosztu w sesji: kwota poniżej minimum to osobny błąd walidacji',()=>{
  const order={id:'o',store_id:'s',product_id:'p',quantity:1,unit_amount:500,total_amount:500,minimum_charge_amount:800,currency:'pln',stripe_checkout_session_id:'cs',source_preference:null,source_id:null,logistics_service_name:null,customer_email:null,metadata:null};
  const issues=validateCheckoutAgainstOrder({id:'cs',payment_status:'paid',amount_total:500,currency:'pln',client_reference_id:'o',metadata:{store_order_id:'o',store_id:'s',product_id:'p',quantity:'1'},line_items:{data:[{quantity:1,amount_total:500,currency:'pln',price:{unit_amount:500,currency:'pln'}}]}},order);
  expect(issues.map(i=>i.code)).toEqual(['AMOUNT_BELOW_COST_FLOOR']);
 });

 // ── Wygasłe checkouty (checkout-expiry.test.ts) ──
 it.each([{status:'open',payment_status:'unpaid'},{status:'complete',payment_status:'unpaid'},{status:'complete',payment_status:'paid'},{status:'expired',payment_status:'paid'},{status:'expired'}])('nie wygasza sesji %j',async s=>{
  const o=await seedOrder(store);expect(await expireConfirmedCheckout({id:o.session,...s})).toBeNull();expect((await rows('store_orders'))[0].status).toBe('checkout_created');
 });
 it('webhook odczytuje bieżący Stripe zamiast ufać staremu statusowi zdarzenia',async()=>{
  const o=await seedOrder(store);stripe.state.sessions.set(o.session,{id:o.session,status:'complete',payment_status:'paid'});
  const e={id:'evt_expired',type:'checkout.session.expired',data:{object:{id:o.session,status:'expired',payment_status:'unpaid'}}};
  expect((await processClaimedStripeEvent(e,await claim(e),'live')).ignored).toBe('checkout_not_expirable');expect((await rows('store_orders'))[0].status).toBe('checkout_created');
 });
 it('webhook wygasza potwierdzoną sesję i zapisuje wynik zdarzenia',async()=>{
  const o=await seedOrder(store);stripe.state.sessions.set(o.session,{id:o.session,status:'expired',payment_status:'unpaid'});
  const e={id:'evt_expired2',type:'checkout.session.expired',data:{object:{id:o.session}}};
  expect(await processClaimedStripeEvent(e,await claim(e),'live')).toMatchObject({ok:true,storeOrderId:o.orderId});
  expect((await one('SELECT processed FROM store_payment_events WHERE provider_event_id=$1',[e.id])).processed).toBe(true);expect((await rows('store_orders'))[0].status).toBe('checkout_expired');
 });
 it('uzgadnia stare sesje, a błąd jednej nie zatrzymuje pozostałych',async()=>{
  const bad=await seedOrder(store),good=await seedOrder(store);
  await baza().query("UPDATE store_orders SET checkout_checked_at=now()-interval '1 hour'");
  stripe.state.sessions.set(good.session,{id:good.session,status:'expired',payment_status:'unpaid'});
  const results=await reconcilePendingCheckouts();
  expect(results).toEqual(expect.arrayContaining([{ok:false,orderId:bad.orderId,error:'Stripe Checkout retrieval failed (404)'},{ok:true,orderId:good.orderId,expired:true}]));
  expect((await rows('store_orders')).every(o=>o.checkout_checked_at>new Date(Date.now()-60_000))).toBe(true);
 });
 it('nie zapisuje wygaśnięcia przy niezgodnym identyfikatorze Stripe',async()=>{
  const o=await seedOrder(store);await baza().query("UPDATE store_orders SET checkout_checked_at=now()-interval '1 hour'");
  stripe.state.sessions.set(o.session,{id:'cs_other',status:'expired',payment_status:'unpaid'});
  expect((await reconcilePendingCheckouts())[0].ok).toBe(false);expect((await rows('store_orders'))[0].status).toBe('checkout_created');
 });
 it('tryb z prefiksu sesji: cs_test_ w sklepie live czyta kluczem testowym, a płatność bez livemode w zdarzeniu bierze tryb z sesji',async()=>{
  const o=await seedOrder(store,{session:'cs_test_a1'});await baza().query("UPDATE store_orders SET checkout_checked_at=now()-interval '1 hour'");
  stripe.state.sessions.set('cs_test_a1',{id:'cs_test_a1',status:'open',payment_status:'unpaid'});net.calls.length=0;
  await reconcilePendingCheckouts();expect(net.calls.find(c=>c.url.includes('cs_test_a1'))?.headers.authorization).toBe(`Bearer ${TEST_KEY}`);void o;
  const live=await seedOrder(store,{session:'cs_live_b2'});
  await baza().query("INSERT INTO store_payments(store_order_id,provider_session_id,status,amount,currency,raw_event) VALUES($1,'cs_live_b2','paid',1000,'pln','{\"retrieved_session\":{}}'),($2,'cs_test_a1','paid',1000,'pln',NULL)",[live.orderId,o.orderId]);
  expect((await rows('store_payments','provider_session_id')).map(p=>[p.provider_session_id,p.livemode])).toEqual([['cs_live_b2',true],['cs_test_a1',false]]);
 });
 it('poprawka 2: wygasanie sprawdza sesję kluczem trybu sklepu (test kluczem testowym, live kluczem live)',async()=>{
  const test=await seedStore({payment_mode:'test',fulfillment_mode:'manual',live_url:null});
  const live=await seedOrder(store),sandbox=await seedOrder(test);
  await baza().query("UPDATE store_orders SET checkout_checked_at=now()-interval '1 hour'");
  for(const o of [live,sandbox])stripe.state.sessions.set(o.session,{id:o.session,status:'expired',payment_status:'unpaid'});
  net.calls.length=0;await reconcilePendingCheckouts();
  const keyFor=(s:string)=>net.calls.find(c=>c.url.includes(s))?.headers.authorization;
  expect(keyFor(live.session)).toBe(`Bearer ${LIVE_KEY}`);expect(keyFor(sandbox.session)).toBe(`Bearer ${TEST_KEY}`);
 });

 // ── Webhook: podpis, dowód dostawy, tryby ──
 function post(body:string,{secret=LIVE_WEBHOOK,query='',signature}:{secret?:string;query?:string;signature?:string}={}){
  return webhookRoute(new Request('http://localhost:8080/functions/v1/store-stripe-webhook'+query,{method:'POST',headers:{'content-type':'application/json','stripe-signature':signature??stripeSignature(body,secret),'user-agent':'Stripe/1.0','stripe-version':'2025-01-01'},body}));
 }
 it('odrzuca zły podpis bez zapisu dostawy i bez dotykania płatności',async()=>{
  const r=await post('{"id":"evt_x"}',{signature:'t=1,v1=00'});expect(r.status).toBe(400);expect((await r.json()).code).toBe('INVALID_STRIPE_SIGNATURE');
  expect(await rows('stripe_webhook_deliveries')).toHaveLength(0);
 });
 it('bez sekretu webhooka odpowiada 500 i niczego nie zapisuje',async()=>{vi.stubEnv('STRIPE_WEBHOOK_SECRET','');const r=await post('{}');expect(r.status).toBe(500);expect(await rows('stripe_webhook_deliveries')).toHaveLength(0);});
 it('przyjmuje płatność: dokładne bajty dostawy, jedno zdarzenie, zadanie realizacji i zakup do Meta',async()=>{
  const meta=await seedStore({meta_konto_id:randomUUID()}),o=await seedOrder(meta,{metadata:{klient_ip:'1.2.3.4',utm_campaign:'100001'}});
  stripe.state.sessions.set(o.session,{...paidSession(o),metadata:{store_order_id:o.orderId,store_id:meta.storeId,product_id:meta.productId,quantity:'1',checkout_source:'store-checkout'}});
  const body=JSON.stringify(completed(o.session,{id:'evt_live_1',created:Math.floor(Date.now()/1000)})).replace('{','{"note":"zażółć \\"gęślą\\" \\\\ jaźń",');
  const r=await post(body);expect(r.status).toBe(200);expect(await r.json()).toMatchObject({ok:true,storeOrderId:o.orderId,outboxStatus:'pending'});
  const d=(await rows('stripe_webhook_deliveries'))[0];
  expect(d).toMatchObject({raw_payload:body,delivery_status:'processed',response_status:200,provider_event_id:'evt_live_1',request_metadata:{userAgent:'Stripe/1.0',stripeVersion:'2025-01-01',contentType:'application/json',contentLength:null}});
  expect(d.payload_sha256).toBe((await one("SELECT encode(sha256(convert_to($1,'UTF8')),'hex') AS h",[body])).h);
  expect(JSON.stringify(d.request_metadata)).not.toContain('v1=');
  await vi.waitFor(()=>expect(net.calls.some(c=>c.url.includes('/conversions/events'))).toBe(true));
  const purchase=JSON.parse(net.calls.find(c=>c.url.includes('/conversions/events'))!.body!);
  expect(purchase).toMatchObject({eventName:'Purchase',eventId:`zakup-${o.orderId}`,value:10,currency:'PLN',clientIpAddress:'1.2.3.4',email:'buyer@example.test',customData:{utm_campaign:'100001',content_ids:[meta.productId]}});
  const again=await post(body);expect(await again.json()).toMatchObject({ok:true,duplicate:true});
  expect(await rows('stripe_webhook_deliveries')).toHaveLength(2);expect(await rows('store_payments')).toHaveLength(1);
 });
 it('zakup do Meta po chwilowej awarii BFF wraca z kolejki z czasem płatności, a brakujący wiersz worker odtwarza',async()=>{
  const meta=await seedStore({meta_konto_id:randomUUID()}),o=await seedOrder(meta);
  stripe.state.sessions.set(o.session,{...paidSession(o),metadata:{store_order_id:o.orderId,store_id:meta.storeId,product_id:meta.productId,quantity:'1',checkout_source:'store-checkout'}});
  const capiCreated=Math.floor(Date.now()/1000);
  let available=false;net=routeFetch({'https://api.stripe.com':stripe.handler,[BFF]:()=>Response.json(available?{status:'ACCEPTED'}:{message:'Temporary BFF outage'},{status:available?200:503})});vi.stubGlobal('fetch',net.fetch);
  const attempts=()=>net.calls.filter(c=>c.url.includes('/conversions/events'));
  expect((await post(JSON.stringify(completed(o.session,{id:'evt_capi_retry',created:capiCreated})))).status).toBe(200);
  await vi.waitFor(async()=>expect(await one('SELECT status,attempt_count,last_error FROM store_meta_purchases WHERE store_order_id=$1',[o.orderId])).toMatchObject({status:'pending',attempt_count:1,last_error:expect.stringContaining('Temporary BFF outage')}));
  // Duplikat zdarzenia Stripe nie wysyła drugi raz, a ponowienie czeka na swój termin.
  expect(await (await post(JSON.stringify(completed(o.session,{id:'evt_capi_retry',created:capiCreated})))).json()).toMatchObject({duplicate:true});
  expect(await deliverMetaPurchases()).toMatchObject({sent:0,retry:0});expect(attempts()).toHaveLength(1);
  available=true;await baza().query('UPDATE store_meta_purchases SET next_attempt_at=now()');
  expect(await deliverMetaPurchases()).toMatchObject({sent:1});
  const paidAt=(await one('SELECT paid_at FROM store_orders WHERE id=$1',[o.orderId])).paid_at;
  expect(JSON.parse(attempts()[1].body!)).toMatchObject({eventId:`zakup-${o.orderId}`,eventTime:Math.floor(new Date(paidAt).getTime()/1000),value:10,currency:'PLN'});
  expect(await one('SELECT status,attempt_count FROM store_meta_purchases WHERE store_order_id=$1',[o.orderId])).toMatchObject({status:'sent',attempt_count:2});
  expect(await deliverMetaPurchases()).toMatchObject({sent:0});expect(attempts()).toHaveLength(2);
  // Webhook padł między przyjęciem płatności a kolejką: worker odtwarza wiersz opłaconego zamówienia live i wysyła.
  await baza().query('DELETE FROM store_meta_purchases');
  expect(await deliverMetaPurchases()).toMatchObject({sent:1});expect(attempts()).toHaveLength(3);
  // Po 7 dniach od płatności Meta nie przyjmie zdarzenia — bez wysyłki, z jasnym powodem.
  await baza().query("UPDATE store_meta_purchases SET status='pending',next_attempt_at=now()");
  expect(await deliverMetaPurchases({now:new Date(paidAt).getTime()+8*86_400_000})).toMatchObject({expired:1});expect(attempts()).toHaveLength(3);
 });
 it('podpisana, ale nieczytelna treść jest zapisana jako invalid_payload',async()=>{
  const r=await post('not json');expect(r.status).toBe(400);expect((await rows('stripe_webhook_deliveries'))[0]).toMatchObject({delivery_status:'invalid_payload',raw_payload:'not json',parsed_payload:null});
 });
 it('?mode=test używa wyłącznie sekretu i klucza testowego; zdarzenie live na tej ścieżce jest odrzucone',async()=>{
  const test=await seedStore({payment_mode:'test',fulfillment_mode:'manual',live_url:null}),o=await seedOrder(test);
  stripe.state.sessions.set(o.session,{...paidSession(o),metadata:{store_order_id:o.orderId,store_id:test.storeId,product_id:test.productId,quantity:'1'}});
  const body=JSON.stringify(completed(o.session,{id:'evt_test_1',livemode:false}));
  expect((await post(body,{query:'?mode=test'})).status).toBe(400);// podpis live na ścieżce testowej
  const r=await post(body,{query:'?mode=test',secret:TEST_WEBHOOK});expect(r.status).toBe(200);
  expect(stripe.state.keys.every(k=>k===TEST_KEY)).toBe(true);
  expect((await rows('store_payments'))[0].livemode).toBe(false);
  // Płatność testowa nie trafia do Meta.
  expect(net.calls.some(c=>c.url.includes('/conversions/events'))).toBe(false);
  const mismatch=await post(JSON.stringify(completed(o.session,{id:'evt_live_on_test',livemode:true})),{query:'?mode=test',secret:TEST_WEBHOOK});
  expect(mismatch.status).toBe(400);expect((await one("SELECT delivery_status,error_code FROM stripe_webhook_deliveries WHERE provider_event_id='evt_live_on_test'"))).toMatchObject({delivery_status:'failed',error_code:'STRIPE_MODE_MISMATCH'});
 });
 it('błąd przetwarzania planuje ponowienie, a dostawa jest zapisana jako failed',async()=>{
  const body=JSON.stringify(completed('cs_missing_in_stripe',{id:'evt_fail'}));
  const r=await post(body);expect(r.status).toBe(500);
  expect(await one("SELECT processed,next_retry_at IS NOT NULL AS retry,error_message FROM store_payment_events WHERE provider_event_id='evt_fail'")).toMatchObject({processed:false,retry:true});
  expect((await rows('stripe_webhook_deliveries'))[0]).toMatchObject({delivery_status:'failed',error_code:'STRIPE_EVENT_PROCESSING_FAILED'});
  expect((await (await post(body)).json())).toMatchObject({inProgress:true});
 });

 // ── Odzysk zdarzeń (store-recover-stripe-events) ──
 it('poprawka 2: odzysk przetwarza zdarzenie kluczem jego trybu i odkłada nieudane z rosnącą przerwą',async()=>{
  const test=await seedStore({payment_mode:'test',fulfillment_mode:'manual',live_url:null}),o=await seedOrder(test);
  stripe.state.sessions.set(o.session,{...paidSession(o),metadata:{store_order_id:o.orderId,store_id:test.storeId,product_id:test.productId,quantity:'1'}});
  const ok={...completed(o.session,{id:'evt_recover_test',livemode:false})},broken={...completed('cs_unknown',{id:'evt_recover_live'})};
  for(const e of [ok,broken])await baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload) VALUES($1,$2,$3::jsonb)",[e.id,e.type,JSON.stringify(e)]);
  net.calls.length=0;const r=await recoverStripeEvents();
  expect(r.claimedCount).toBe(2);expect(r.successCount).toBe(1);
  expect(net.calls.find(c=>c.url.includes(o.session))?.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
  expect(net.calls.find(c=>c.url.includes('cs_unknown'))?.headers.authorization).toBe(`Bearer ${LIVE_KEY}`);
  const failed=await one("SELECT attempt_count,extract(epoch FROM next_retry_at-now()) AS wait FROM store_payment_events WHERE provider_event_id='evt_recover_live'");
  expect(failed.attempt_count).toBe(1);expect(Number(failed.wait)).toBeGreaterThan(250);
  expect((await rows('store_orders'))[0].status).toBe('payment_succeeded');
 });
});
