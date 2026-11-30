import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {listFulfillmentJobs,processFulfillmentOutbox} from './commerce-fulfillment';
import {syncOneOrder,syncSupplierOrders,lifecycleStatus,type SupplierRead} from './commerce-supplier-sync';
import {commerceApi} from './commerce-routes';
import {commerceDb,resetCommerce,rows,one,seedStore,seedPayment,commerceEnv,routeFetch,BFF,type Store} from './test-fixtures/commerce';
// Outbox realizacji (zakup AliExpress przez BFF), ręczna obsługa zadań i synchronizacja z dostawcą (port supplier.integration.test.ts).
describe.skipIf(!process.env.TEST_DATABASE_URL)('realizacja i dostawca — PostgreSQL',()=>{
 let store:Store,bff:{status:number;body:unknown;fail?:boolean},net:ReturnType<typeof routeFetch>;
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);store=await seedStore();bff={status:200,body:{aliExpressOrderId:'8200000000001'}};
  net=routeFetch({[`${BFF}/bff/aliexpress/orders`]:()=>{if(bff.fail)throw Error('ECONNRESET');return Response.json(bff.body,{status:bff.status});}});vi.stubGlobal('fetch',net.fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 // Opłacone, uzgodnione finansowo zamówienie z zadaniem realizacji w kolejce.
 async function ready(s:Store=store,o:Parameters<typeof seedPayment>[1]={}){
  const p=await seedPayment(s,o);
  await baza().query('UPDATE store_orders SET financial_hold=false WHERE id=$1',[p.order]);
  await baza().query('UPDATE store_financial_state SET checked_at=now(),last_error=NULL WHERE payment_id=$1',[p.id]);
  const job=(await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending') RETURNING id",[p.order])).rows[0].id;
  return {...p,job};
 }
 const orderCalls=()=>net.calls.filter(c=>c.url===`${BFF}/bff/aliexpress/orders`);
 it('kupuje u dostawcy z tożsamością STORE-{id}, kluczem stripe:{id} i localProductId produktu',async()=>{
  const p=await ready();const r=await processFulfillmentOutbox();
  expect(r).toMatchObject({claimed:1,successCount:1});expect(orderCalls()).toHaveLength(1);
  const call=orderCalls()[0],payload=JSON.parse(call.body!);
  expect(payload).toMatchObject({externalOrderId:`STORE-${p.order}`,idempotencyKey:`stripe:${p.order}`,lines:[{localProductId:store.productId,quantity:1,sourcePreference:'ALLOW_BACKUP'}],shippingAddress:{countryIsoCode:'PL',zipCode:'80-001'}});
  expect(call.headers['idempotency-key']).toBe(`stripe:${p.order}`);expect(call.headers.authorization).toBe('Bearer bff-token');
  expect(await one('SELECT status,aliexpress_order_id,aliexpress_status,next_aliexpress_sync_at>now() AS scheduled FROM store_orders WHERE id=$1',[p.order])).toEqual({status:'fulfilled',aliexpress_order_id:'8200000000001',aliexpress_status:'PLACE_ORDER_SUCCESS',scheduled:true});
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'succeeded',processing_token:null});
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:0});expect(orderCalls()).toHaveLength(1);
 });
 it('koszyk kilku kolorów: jedno zamówienie u dostawcy z linią na kolor, każda FORCE_SOURCE pod źródło koloru',async()=>{
  const p=await ready();
  await baza().query("UPDATE store_orders SET quantity=3,source_preference='FORCE_SOURCE',source_id=9,items=$2::jsonb WHERE id=$1",[p.order,JSON.stringify([{variant_sku_id:'201',variant_name:'Różowy',variant_label:'Kolor',quantity:2,source_id:9},{variant_sku_id:'200',variant_name:'Szary',variant_label:'Kolor',quantity:1,source_id:7}])]);
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:1,successCount:1});
  expect(orderCalls()).toHaveLength(1);
  const payload=JSON.parse(orderCalls()[0].body!);
  expect(payload).toMatchObject({externalOrderId:`STORE-${p.order}`,idempotencyKey:`stripe:${p.order}`});
  expect(payload.lines).toEqual([{localProductId:store.productId,quantity:2,sourcePreference:'FORCE_SOURCE',sourceId:9},{localProductId:store.productId,quantity:1,sourcePreference:'FORCE_SOURCE',sourceId:7}]);
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'succeeded',request_payload:{lines:payload.lines}});
  // Ręczna obsługa widzi pozycje zamówienia.
  expect((await listFulfillmentJobs(store.productId))[0].order).toMatchObject({quantity:3,items:[{variant_name:'Różowy',quantity:2},{variant_name:'Szary',quantity:1}]});
 });
 it('poprawka 1: płatność testowa nigdy nie kupuje u dostawcy, nawet po uzgodnieniu finansowym',async()=>{
  const sandbox=await seedStore({payment_mode:'test',fulfillment_mode:'manual',live_url:null}),auto=await seedStore({payment_mode:'test',fulfillment_mode:'auto',live_url:null});
  await ready(sandbox,{livemode:false});await ready(auto,{livemode:false});
  // Nawet płatność testowa omyłkowo przypięta do sklepu live nie przechodzi: liczy się livemode zdarzenia Stripe.
  await ready(store,{livemode:false});
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:0});expect(orderCalls()).toHaveLength(0);
  expect((await rows('store_fulfillment_jobs')).every(j=>j.status==='pending')).toBe(true);
 });
 it('poprawka 1: sklep z realizacją ręczną i płatność bez dowodu trybu nie kupują u dostawcy',async()=>{
  const manual=await seedStore({fulfillment_mode:'manual'});await ready(manual);await ready(store,{livemode:null});
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:0});expect(orderCalls()).toHaveLength(0);
 });
 it('poprawka 1: przełączenie sklepu na ręczną realizację w trakcie dzierżawy zatrzymuje zakup przed BFF',async()=>{
  const p=await ready();
  const claimed=(await baza().query('SELECT * FROM claim_store_fulfillment_jobs_v2(10,600)')).rows;expect(claimed).toHaveLength(1);
  await baza().query("UPDATE stores SET fulfillment_mode='manual' WHERE id=$1",[store.storeId]);
  const {processFulfillmentJob}=await import('./commerce-fulfillment');
  expect(await processFulfillmentJob(claimed[0],900,'test')).toMatchObject({ok:false,status:'manual_action'});
  expect(orderCalls()).toHaveLength(0);expect((await one('SELECT status FROM store_orders WHERE id=$1',[p.order])).status).toBe('fulfillment_blocked');
 });
 it('porzucona dzierżawa w sklepie, który przestał kupować automatycznie, trafia do uzgodnienia bez BFF',async()=>{
  const p=await ready();await baza().query("UPDATE store_fulfillment_jobs SET status='processing',attempt_count=1,processing_token=gen_random_uuid(),processing_started_at=now()-interval '1 hour'");
  await baza().query("UPDATE stores SET fulfillment_mode='manual' WHERE id=$1",[store.storeId]);
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:1,failedCount:1});expect(orderCalls()).toHaveLength(0);
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'reconciliation_required',attempt_count:2});
  expect((await one('SELECT status FROM store_orders WHERE id=$1',[p.order])).status).toBe('fulfillment_reconciliation_required');
 });
 it('bez konfiguracji BFF zadania nie są pobierane (nie zużywają prób)',async()=>{
  await ready();vi.stubEnv('ALIEXPRESS_BFF_URL','');vi.stubEnv('META_BFF_URL','');
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:0,error:'Missing ALIEXPRESS_BFF_URL'});
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'pending',attempt_count:0});
 });
 it('blokada finansowa i nieuzgodniona płatność wstrzymują zakup',async()=>{
  const held=await ready();await baza().query('UPDATE store_orders SET financial_hold=true WHERE id=$1',[held.order]);
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:0});
  await baza().query('UPDATE store_orders SET financial_hold=false WHERE id=$1',[held.order]);await baza().query("UPDATE store_financial_state SET last_error='HTTP503'");
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:1,failedCount:1});expect(orderCalls()).toHaveLength(0);
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'retry',error_message:'Realizacja wstrzymana do uzgodnienia płatności, zwrotu lub sporu.'});
 });
 it.each([[500,'retry','fulfillment_retry'],[429,'retry','fulfillment_retry'],[409,'reconciliation_required','fulfillment_reconciliation_required'],[400,'manual_action','fulfillment_blocked']] as const)('odpowiedź BFF %s → zadanie %s',async(status,job,order)=>{
  const p=await ready();bff={status,body:{message:'x'}};await processFulfillmentOutbox();
  expect((await rows('store_fulfillment_jobs'))[0].status).toBe(job);expect((await one('SELECT status FROM store_orders WHERE id=$1',[p.order])).status).toBe(order);
 });
 it('przyjęcie bez numeru zamówienia AliExpress wymaga uzgodnienia, a błąd sieci ponowienia',async()=>{
  await ready();bff={status:200,body:{accepted:true}};await processFulfillmentOutbox();expect((await rows('store_fulfillment_jobs'))[0].status).toBe('reconciliation_required');
  await resetCommerce();store=await seedStore();await ready();bff.fail=true;await processFulfillmentOutbox();expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'retry',error_message:'ECONNRESET'});
 });
 it('po wyczerpaniu prób zadanie trafia do dead_letter',async()=>{
  await ready();await baza().query('UPDATE store_fulfillment_jobs SET attempt_count=11');bff={status:503,body:{}};await processFulfillmentOutbox();
  expect((await rows('store_fulfillment_jobs'))[0]).toMatchObject({status:'dead_letter',attempt_count:12});
 });
 it('zamówienie testFixture kończy się symulacją bez BFF',async()=>{
  const p=await ready();await baza().query(`UPDATE store_orders SET metadata='{"testFixture":true}' WHERE id=$1`,[p.order]);
  expect(await processFulfillmentOutbox()).toMatchObject({results:[{status:'simulated_succeeded'}]});expect(orderCalls()).toHaveLength(0);
  expect((await one('SELECT status FROM store_orders WHERE id=$1',[p.order])).status).toBe('simulation_completed');
 });
 const api=(path:string,body?:unknown)=>commerceApi(new Request('https://ai.fixture.test'+path,body===undefined?{}:{method:'POST',body:JSON.stringify(body)})) as Promise<Response>;
 it('operator poprawia adres po odrzuceniu przez dostawcę; kolejna próba używa tej samej tożsamości',async()=>{
  const p=await ready();bff={status:400,body:{message:'invalid address'}};await processFulfillmentOutbox();
  const list=await (await api(`/api/commerce/fulfillment?productId=${store.productId}`)).json();
  expect(list.jobs[0]).toMatchObject({status:'manual_action',storeOrderId:p.order,order:{payment_mode:'live',fulfillment_mode:'auto'}});
  const bad=await api('/api/commerce/fulfillment/correct',{jobId:p.job,shippingAddress:{fullName:'Jan',phoneNumber:'1',email:'a@b.pl',countryIsoCode:'PL',city:'Gdańsk',addressLine1:'Długa 2',zipCode:'80001'}});
  expect(bad.status).toBe(422);expect((await bad.json()).error).toContain('NN-NNN');
  const ok=await api('/api/commerce/fulfillment/correct',{jobId:p.job,shippingAddress:{fullName:'Jan Test',phoneNumber:'+48500100200',email:'Buyer@Example.test',countryIsoCode:'pl',city:'Gdańsk',addressLine1:'Długa 2',zipCode:'80-001'}});
  expect(ok.status).toBe(200);expect((await rows('store_fulfillment_corrections'))).toHaveLength(1);
  bff={status:200,body:{aliExpressOrderId:'8200000000002'}};await processFulfillmentOutbox();
  const payloads=orderCalls().map(c=>JSON.parse(c.body!));expect(payloads[1]).toMatchObject({idempotencyKey:`stripe:${p.order}`,shippingAddress:{addressLine1:'Długa 2'}});
  // Adres klienta nie idzie do dostawcy także po poprawce; sklep bez własnej poczty — bez adresu w ogóle.
  expect(payloads.map(x=>x.shippingAddress.email)).toEqual([undefined,undefined]);
 });
 it('niepewny zakup operator uzgadnia numerem AliExpress bez ponownego wywołania dostawcy',async()=>{
  const p=await ready();bff={status:409,body:{}};await processFulfillmentOutbox();
  expect((await api('/api/commerce/fulfillment/reconcile',{jobId:p.job,aliExpressOrderId:'82',operatorNote:'x'})).status).toBe(422);
  const r=await api('/api/commerce/fulfillment/reconcile',{jobId:p.job,aliExpressOrderId:'8200000000003',operatorNote:'Zamówienie widoczne w panelu AliExpress'});
  expect(await r.json()).toMatchObject({ok:true});expect(orderCalls()).toHaveLength(1);
  expect(await one('SELECT status,aliexpress_order_id,aliexpress_status FROM store_orders WHERE id=$1',[p.order])).toEqual({status:'fulfilled',aliexpress_order_id:'8200000000003',aliexpress_status:'MANUALLY_RECONCILED'});
 });

 // ── Synchronizacja z dostawcą (supplier.integration.test.ts i processor.test.ts) ──
 const now='2026-09-08T12:00:00Z';
 async function order(status='fulfilled'){
  const p=await seedPayment(store,{orderStatus:status});
  await baza().query("UPDATE store_orders SET aliexpress_order_id='AE123',tracking_number='OLDTRACK',tracking_status='W drodze' WHERE id=$1",[p.order]);
  return {id:p.order,status,aliexpress_order_id:'AE123'};
 }
 const read=(status='WAIT_BUYER_ACCEPT_GOODS',tracking:unknown={trackingNumber:'NEWTRACK',statusDescription:'Dostarczono'}):SupplierRead=>(async(path:string)=>{if(path.endsWith('/status'))return {status};if(tracking instanceof Error)throw tracking;return tracking;}) as SupplierRead;
 const row=(id:string)=>one('SELECT * FROM store_orders WHERE id=$1',[id]);
 const counts=()=>one('SELECT (SELECT count(*)::int FROM store_order_status_history) AS statuses,(SELECT count(*)::int FROM store_order_tracking_events) AS tracking');
 const due=async(limit=25)=>(await baza().query('SELECT id FROM store_orders_due_for_supplier_sync($1,$2)',[now,limit])).rows.map(r=>r.id);
 it('zapisuje zmiany i nie mnoży historii przy ponowieniu',async()=>{const o=await order();await syncOneOrder(o,now,read());await syncOneOrder(o,now,read());expect((await row(o.id)).tracking_number).toBe('NEWTRACK');expect(await counts()).toEqual({statuses:1,tracking:1});});
 it('usuwa stary alarm o trackingu, gdy sprzedawca jeszcze nie wysłał paczki',async()=>{
  const o=await order();await baza().query("UPDATE store_orders SET aliexpress_sync_error='BFF 502' WHERE id=$1",[o.id]);
  await syncOneOrder(o,now,read('WAIT_SELLER_SEND_GOODS',new Error('BFF 502')));expect((await row(o.id)).aliexpress_sync_error).toBeNull();
 });
 it.each([null,{},new Error('Tracking unavailable')])('zachowuje przesyłkę przy braku aktualizacji %s',async tracking=>{
  const o=await order();await syncOneOrder(o,now,read(undefined,tracking));expect(await row(o.id)).toMatchObject({tracking_number:'OLDTRACK',tracking_status:'W drodze'});expect((await counts()).tracking).toBe(0);
 });
 it('anulowanie usuwa błąd trackingu i zatrzymuje automatyczne odpytywanie',async()=>{
  const o=await order();await baza().query("UPDATE store_orders SET aliexpress_sync_error='to_area missing' WHERE id=$1",[o.id]);
  await syncOneOrder(o,now,read('CANCELLED'));
  expect(await row(o.id)).toMatchObject({status:'fulfillment_cancelled',aliexpress_sync_error:null,next_aliexpress_sync_at:null,tracking_number:'OLDTRACK'});expect(await due()).toEqual([]);
 });
 it('błąd historii wycofuje również stan zamówienia',async()=>{
  const o=await order();
  await baza().query(`CREATE OR REPLACE FUNCTION commerce_test_reject_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='TEST_LOG_FAILURE' THEN RAISE EXCEPTION 'TEST_LOG_FAILURE'; END IF; RETURN NEW; END $$;
   CREATE OR REPLACE TRIGGER commerce_test_reject_history BEFORE INSERT ON store_order_status_history FOR EACH ROW EXECUTE FUNCTION commerce_test_reject_history()`);
  try{await expect(syncOneOrder(o,now,read('TEST_LOG_FAILURE'))).rejects.toThrow();}
  finally{await baza().query('DROP TRIGGER commerce_test_reject_history ON store_order_status_history;DROP FUNCTION commerce_test_reject_history()');}
  expect(await row(o.id)).toMatchObject({aliexpress_status:null,tracking_number:'OLDTRACK',last_aliexpress_sync_at:null});expect(await counts()).toEqual({statuses:0,tracking:0});
 });
 it.each(['refunded','other_supplier','newer_sync'])('spóźniony zapis nie nadpisuje zmiany %s',async change=>{
  const o=await order();
  if(change==='refunded')await baza().query("UPDATE store_orders SET status='refunded' WHERE id=$1",[o.id]);
  if(change==='other_supplier')await baza().query("UPDATE store_orders SET aliexpress_order_id='AE999' WHERE id=$1",[o.id]);
  if(change==='newer_sync')await baza().query("UPDATE store_orders SET last_aliexpress_sync_at='2026-09-08T13:00:00Z' WHERE id=$1",[o.id]);
  await expect(syncOneOrder(o,now,read())).rejects.toThrow('zmieniło się');
  expect((await one('SELECT fail_store_supplier_sync($1,$2,$3,$4,$5) AS ok',[o.id,o.aliexpress_order_id,o.status,now,'old request'])).ok).toBe(false);
  expect((await row(o.id)).aliexpress_sync_error).toBeNull();expect(await counts()).toEqual({statuses:0,tracking:0});
 });
 it('brak odpowiedzi dostawcy planuje ponowienie, zachowując ostatnią udaną synchronizację',async()=>{
  const o=await order();expect((await one('SELECT fail_store_supplier_sync($1,$2,$3,$4,$5) AS ok',[o.id,o.aliexpress_order_id,o.status,now,'HTTP503'])).ok).toBe(true);
  const r=await row(o.id);expect(r.last_aliexpress_sync_at).toBeNull();expect(r.next_aliexpress_sync_at.toISOString()).toBe('2026-09-08T12:15:00.000Z');
 });
 it('limit nie wypiera zaległych odczytów przez przyszłe lub anulowane zamówienia',async()=>{
  const future=await order();await baza().query("UPDATE store_orders SET next_aliexpress_sync_at='2026-09-09' WHERE id=$1",[future.id]);
  const cancelled=await order();await syncOneOrder(cancelled,now,read('CANCELLED'));const d=await order();expect(await due(1)).toEqual([d.id]);
 });
 it('anulowane zamówienie z dawnym błędem dostaje odczyt naprawczy',async()=>{
  const o=await order();await baza().query("UPDATE store_orders SET aliexpress_status='CANCELLED',last_aliexpress_sync_at='2026-09-07',aliexpress_sync_error='tracking failed' WHERE id=$1",[o.id]);expect(await due()).toEqual([o.id]);
 });
 it.each(['WAIT_BUYER_PAY','WAIT_SELLER_SEND_GOODS'])('%s nie pyta o tracking',async status=>{
  const o=await order(),calls:string[]=[];await syncOneOrder(o,now,(async(p:string)=>{calls.push(p);return {status};}) as SupplierRead);
  expect(calls).toEqual(['/bff/aliexpress/orders/AE123/status']);
  if(status==='WAIT_BUYER_PAY')expect(await row(o.id)).toMatchObject({status:'fulfillment_unpaid'});
 });
 it('cykl życia: status dostawcy nie rusza zwrotów ani sporów, a odzyskany wraca do „fulfilled”',()=>{
  expect(lifecycleStatus('CANCELLED','refunded')).toBe('refunded');expect(lifecycleStatus('PLACE_ORDER_FAILED','fulfilled')).toBe('fulfillment_cancelled');
  expect(lifecycleStatus('WAIT_SELLER_SEND_GOODS','fulfillment_unpaid')).toBe('fulfilled');expect(lifecycleStatus('CANCEL_PENDING','fulfilled')).toBe('fulfilled');expect(lifecycleStatus('',undefined)).toBeUndefined();
 });
 it('FINISH bez wysyłki (nieopłacone 2 h) to zamknięte u dostawcy, nie dostarczone — z rachunkiem w surowym statusie',async()=>{
  const o=await order('fulfillment_unpaid'),raw=JSON.stringify({result:{order_status:'FINISH',logistics_status:'NO_LOGISTICS',order_amount:{amount:'11.13',currency_code:'USD'},
   child_order_list:[{sale_fee:{amount:'3.36',currency_code:'USD'},actual_shipping_fee:{amount:'0.93',currency_code:'USD'},actual_tax_fee:{amount:'5.52',currency_code:'USD'},end_reason:'PAYMENT_TIMEOUT_BUYER',product_count:2}]}});
  await syncOneOrder(o,now,(async(path:string)=>{if(path.endsWith('/status'))return {status:'FINISH',rawResponse:raw};throw Error('bez śledzenia');}) as SupplierRead);
  const r=await row(o.id);expect(r).toMatchObject({status:'fulfillment_cancelled',aliexpress_status:'CLOSED'});expect(r.aliexpress_raw_status).toMatchObject({closedReason:'PAYMENT_TIMEOUT_BUYER'});
 });
 it('brak statusu dostawcy nie zapisuje żadnych danych',async()=>{const o=await order();await expect(syncOneOrder(o,now,(async()=>({})) as SupplierRead)).rejects.toThrow('nie zwrócił statusu');expect(await counts()).toEqual({statuses:0,tracking:0});});
 it('przebieg synchronizacji zapisuje się tylko, gdy coś odczytał (koniec pustych wierszy co minutę)',async()=>{
  vi.stubGlobal('fetch',routeFetch({[BFF]:c=>c.url.endsWith('/status')?Response.json({status:'WAIT_BUYER_ACCEPT_GOODS'}):Response.json({trackingNumber:'LP1',statusDescription:'W drodze'})}).fetch);
  expect(await syncSupplierOrders({source:'worker'})).toMatchObject({runId:null,processed:0});expect(await rows('store_order_sync_runs')).toHaveLength(0);
  const o=await order();const r=await syncSupplierOrders({source:'worker'});
  expect(r).toMatchObject({processed:1,successCount:1});expect((await rows('store_order_sync_runs'))[0]).toMatchObject({status:'completed',processed_count:1,source:'worker'});
  expect((await row(o.id)).tracking_number).toBe('LP1');
  expect(await syncSupplierOrders({source:'worker'})).toMatchObject({runId:null});expect(await rows('store_order_sync_runs')).toHaveLength(1);
  void randomUUID;
 });
});
