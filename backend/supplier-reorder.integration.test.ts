import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {processFulfillmentOutbox} from './commerce-fulfillment';
import {payAttemptsSql,payRunsSql} from './commerce-supplier-pay';
import {unfulfillableScan} from './order-cancel';
import {MAX_SUPPLIER_ROUNDS,closedForOurNonPayment,supplierReorderTick} from './supplier-reorder';
import {commerceDb,commerceEnv,one,resetCommerce,routeFetch,seedPayment,seedStore,BFF,type Store} from './test-fixtures/commerce';

// Odczyt AliExpress zamkniętego zamówienia, którego agent nie zapłacił w dobę.
const closedRaw=(reason='PAYMENT_TIMEOUT_BUYER')=>({status:'CLOSED',rawResponse:JSON.stringify({result:{order_status:'FINISH',pay_timeout_second:'86400',
 child_order_list:[{end_reason:reason,end_reason_desc:'No payment made from the buyer',product_count:1}],logistics_status:'NO_LOGISTICS'}})});

it('rozpoznaje zamknięcie z naszej winy tylko po end_reason każdego zamówienia podrzędnego',()=>{
 expect(closedForOurNonPayment(closedRaw())).toBe(true);
 expect(closedForOurNonPayment({status:'CLOSED',rawResponse:JSON.parse(closedRaw().rawResponse)})).toBe(true);
 expect(closedForOurNonPayment(closedRaw('SELLER_SEND_GOODS_TIMEOUT'))).toBe(false);
 expect(closedForOurNonPayment({status:'CLOSED',rawResponse:'PAYMENT_TIMEOUT_BUYER nie-JSON'})).toBe(false);
 expect(closedForOurNonPayment(null)).toBe(false);
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('ponowne zamówienie po zamknięciu u dostawcy — PostgreSQL',()=>{
 let store:Store,next:string[],net:ReturnType<typeof routeFetch>;
 beforeAll(commerceDb);
 afterAll(closeDb);
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);vi.stubEnv('SRODOWISKO_URL','');store=await seedStore();next=['8100000000000001','8100000000000002'];
  net=routeFetch({
   [`${BFF}/bff/aliexpress/orders`]:()=>Response.json({aliExpressOrderId:next.shift()??`82000000${net.calls.length}`}),
   // Zwrot „nie do zrealizowania” (gdyby ruszył) — test sprawdza, że dla zamknięcia z naszej winy go nie ma.
   'https://api.stripe.com/v1/':c=>c.url.endsWith('/v1/refunds')?Response.json({id:'re_1',object:'refund',status:'succeeded'}):undefined,
  });
  vi.stubGlobal('fetch',net.fetch);
 });
 const orderCalls=()=>net.calls.filter(c=>c.url===`${BFF}/bff/aliexpress/orders`).map(c=>JSON.parse(c.body!));
 // Opłacone zamówienie złożone u dostawcy, które AliExpress zamknął ponad dobę temu.
 async function closedAtSupplier(raw=closedRaw()){
  const p=await seedPayment(store,{paidAt:new Date(Date.now()-30*3600_000).toISOString()});
  await baza().query('UPDATE store_orders SET financial_hold=false WHERE id=$1',[p.order]);
  await baza().query('UPDATE store_financial_state SET checked_at=now(),last_error=NULL WHERE payment_id=$1',[p.id]);
  await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending')",[p.order]);
  expect(await processFulfillmentOutbox()).toMatchObject({successCount:1});
  await baza().query("UPDATE store_orders SET aliexpress_status='CLOSED',aliexpress_raw_status=$2::jsonb,aliexpress_status_updated_at=now()-interval '25 hours',status='fulfillment_cancelled' WHERE id=$1",[p.order,JSON.stringify(raw)]);
  return p;
 }

 it('zamknięte, bo nie zapłaciliśmy: nowa runda z własnym kluczem i externalOrderId, bez zwrotu klientowi',async()=>{
  const p=await closedAtSupplier();
  expect(await unfulfillableScan()).toBe(0);
  expect(await supplierReorderTick()).toEqual({candidates:1,reordered:1});
  expect(await one('SELECT status,supplier_round,attempt_count,next_retry_at<=now() AS due FROM store_fulfillment_jobs WHERE store_order_id=$1',[p.order]))
   .toEqual({status:'pending',supplier_round:2,attempt_count:0,due:true});
  expect(await one('SELECT status,aliexpress_order_id,aliexpress_status,aliexpress_raw_status,fulfilled_at FROM store_orders WHERE id=$1',[p.order]))
   .toEqual({status:'fulfillment_retry',aliexpress_order_id:null,aliexpress_status:null,aliexpress_raw_status:null,fulfilled_at:null});
  expect(await one('SELECT round,previous_aliexpress_order_id,previous_aliexpress_status,reason FROM store_supplier_reorders WHERE store_order_id=$1',[p.order]))
   .toEqual({round:2,previous_aliexpress_order_id:'8100000000000001',previous_aliexpress_status:'CLOSED',reason:'PAYMENT_TIMEOUT_BUYER'});
  // Drugi takt niczego nie powtarza.
  expect(await supplierReorderTick()).toEqual({candidates:0,reordered:0});

  expect(await processFulfillmentOutbox()).toMatchObject({claimed:1,successCount:1});
  const [first,second]=orderCalls();
  expect(first).toMatchObject({externalOrderId:`STORE-${p.order}`,idempotencyKey:`stripe:${p.order}`});
  expect(second).toMatchObject({externalOrderId:`STORE-${p.order}-R2`,idempotencyKey:`stripe:${p.order}:r2`,shippingAddress:{addressLine1:'Długa 1'}});
  expect(net.calls.filter(c=>c.url===`${BFF}/bff/aliexpress/orders`)[1].headers['idempotency-key']).toBe(`stripe:${p.order}:r2`);
  expect(await one('SELECT status,aliexpress_order_id,aliexpress_status FROM store_orders WHERE id=$1',[p.order]))
   .toEqual({status:'fulfilled',aliexpress_order_id:'8100000000000002',aliexpress_status:'PLACE_ORDER_SUCCESS'});
  expect(await one('SELECT count(*)::int AS n FROM store_order_cancellations WHERE order_id=$1',[p.order])).toEqual({n:0});
  expect(net.calls.some(c=>c.url.includes('/v1/refunds'))).toBe(false);
 });

 it('zamknięte z innego powodu, po wyczerpaniu rund albo po anulowaniu przez klienta: bez ponownego zamówienia',async()=>{
  const seller=await closedAtSupplier(closedRaw('SELLER_SEND_GOODS_TIMEOUT'));
  const exhausted=await closedAtSupplier();
  await baza().query('UPDATE store_fulfillment_jobs SET supplier_round=$2 WHERE store_order_id=$1',[exhausted.order,MAX_SUPPLIER_ROUNDS]);
  const cancelled=await closedAtSupplier();
  await baza().query("INSERT INTO store_order_cancellations(order_id,source,state) VALUES($1,'customer_link','refunded')",[cancelled.order]);
  expect(await supplierReorderTick()).toEqual({candidates:0,reordered:0});
  for(const o of [seller,exhausted])expect(await one('SELECT status,aliexpress_order_id FROM store_orders WHERE id=$1',[o.order])).toEqual({status:'fulfillment_cancelled',aliexpress_order_id:expect.any(String)});
  // Zwrot „nie do zrealizowania” zostaje dla zamknięcia z innego powodu i po wyczerpaniu rund.
  expect(await unfulfillableScan()).toBe(2);
 });

 it('funkcja w bazie odmawia, gdy zamówienie AliExpress zmieniło się pod spodem albo paczka ma numer',async()=>{
  const p=await closedAtSupplier();
  expect((await one("SELECT reorder_store_fulfillment_after_supplier_close($1,'inne',$2,3) AS r",[p.order,'PAYMENT_TIMEOUT_BUYER'])).r).toBeNull();
  await baza().query("UPDATE store_orders SET tracking_number='LP123' WHERE id=$1",[p.order]);
  expect((await one("SELECT reorder_store_fulfillment_after_supplier_close($1,'8100000000000001',$2,3) AS r",[p.order,'PAYMENT_TIMEOUT_BUYER'])).r).toBeNull();
  expect(await one('SELECT status,supplier_round FROM store_fulfillment_jobs WHERE store_order_id=$1',[p.order])).toEqual({status:'succeeded',supplier_round:1});
 });

 it('próby agenta płatności: awaria maszyny lub modelu nie zużywa próby, poprzednie zamówienie AliExpress się nie liczy',async()=>{
  const order=randomUUID(),ae='8100000000000002',run=async(o:{ae:string;state:string;outcome:string|null;result:unknown;error:string|null})=>baza().query(
   'INSERT INTO supplier_pay_runs(id,orders,request,state,outcome,result,error,finished_at) VALUES($1,$2::jsonb,$3::jsonb,$4,$5,$6::jsonb,$7,now())',
   [randomUUID(),JSON.stringify([{id:order,card:'4444',aliexpress_order_id:o.ae,limit:10374,cost:8645,currency:'pln'}]),'{}',o.state,o.outcome,o.result===null?null:JSON.stringify(o.result),o.error]);
  const count=async()=>one(`SELECT ${payAttemptsSql('$1::text','$2::text','$3')}::int AS attempts,${payRunsSql('$1::text','$2::text','$3')}::int AS runs`,[order,ae,'4444']);
  for(const error of ['Agent zakończył: failed (agent_crashed)','Agent zakończył: failed (worker_lost)','Agent zakończył: timeout','Przebieg nie skończył się w 4 h — anulowany'])
   await run({ae,state:'failed',outcome:'failed',result:null,error});
  // Przebiegi starego, zamkniętego zamówienia AliExpress (przed ponownym zamówieniem) nie liczą się wcale.
  await run({ae:'8100000000000001',state:'done',outcome:'done',result:{status:'done',orders:[]},error:null});
  expect(await count()).toEqual({attempts:0,runs:4});
  await run({ae,state:'done',outcome:'done',result:{status:'done',orders:[{aliexpress_order_id:ae,paid:false,reason:'karta odrzucona'}]},error:null});
  await run({ae,state:'failed',outcome:'failed',result:null,error:'Agent nie zapisał poprawnego supplier-pay.json'});
  expect(await count()).toEqual({attempts:2,runs:6});
 });
});
