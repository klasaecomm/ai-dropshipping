import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {reconcilePayment,reconcileFinancialEvent,reconcileDuePayments,financeReport,campaignFinance,periodRange} from './commerce-finance';
import {commerceApi} from './commerce-routes';
import {metaInsightsTick} from './meta-insights';
import type {StripeRead} from './commerce-stripe';
import {commerceDb,resetCommerce,one,seedStore,seedOrder,seedPayment,financialReads,commerceEnv,routeFetch,fakeStripe,LIVE_KEY,TEST_KEY,BFF,type Store} from './test-fixtures/commerce';
// Port financial.integration.test.ts, store-finance i store-campaign-finance ze starej apki + poprawka 2 (klucz trybu płatności).
describe.skipIf(!process.env.TEST_DATABASE_URL)('ledger finansowy — PostgreSQL',()=>{
 let store:Store;
 beforeAll(commerceDb);
 beforeEach(async()=>{await resetCommerce();commerceEnv(vi);store=await seedStore();});
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 const payment=(currency='pln',o:{livemode?:boolean|null}={})=>seedPayment(store,{currency,...o});
 type P=Awaited<ReturnType<typeof payment>>;
 const reader=(p:P,o:Parameters<typeof financialReads>[1]={}):StripeRead=>financialReads(p,o);
 const getState=async(p:P)=>one('SELECT * FROM store_financial_state WHERE payment_id=$1',[p.id]);
 const held=async(p:P)=>(await one('SELECT financial_hold FROM store_orders WHERE id=$1',[p.order])).financial_hold;
 async function createEvent(p:P){const id='evt_'+randomUUID(),token=randomUUID();await baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload,processing_token) VALUES($1,'refund.created','{}',$2)",[id,token]);return {id,token,chargeId:p.charge};}
 const claimJobs=async()=>(await baza().query('SELECT * FROM claim_store_fulfillment_jobs_v2(10,600)')).rows;
 it('pierwszy odczyt zapisuje saldo, opłaty i usuwa blokadę nieznanej płatności',async()=>{
  const p=await payment();expect(await held(p)).toBe(true);await reconcilePayment(p.id,reader(p));expect(await held(p)).toBe(false);
  const r=await financeReport(null,null);expect(r.sales[0]).toMatchObject({gross:1000,checked_count:1,refunded:0});expect(r.settlement[0]).toMatchObject({amount:1000,fee:42,net:958});
 });
 it('zwrot BLIK (identyfikator pyr_) zapisuje się jak zwrot kartą',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded',refundPrefix:'pyr_'}));
  expect((await financeReport(null,null)).sales[0].refunded).toBe(300);
  expect((await one('SELECT status FROM store_payments WHERE id=$1',[p.id])).status).toBe('partially_refunded');
 });
 it.each(['pending','requires_action','succeeded','failed','canceled'])('zapisuje stan zwrotu %s i właściwą blokadę',async refundStatus=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{refundStatus}));const r=await financeReport(null,null);
  expect(r.sales[0].refunded).toBe(refundStatus==='succeeded'?300:0);expect(r.sales[0].pending_refund).toBe(['pending','requires_action'].includes(refundStatus)?300:0);
  // Częściowy zwrot (300 z 1000) nie zatrzymuje wysyłki; zwrot w toku tak, do rozstrzygnięcia.
  expect(await held(p)).toBe(['pending','requires_action'].includes(refundStatus));
  expect((await one('SELECT status FROM store_payments WHERE id=$1',[p.id])).status).toBe(refundStatus==='succeeded'?'partially_refunded':'paid');
 });
 it.each(['needs_response','under_review','lost','won','prevented','warning_closed'])('zapisuje stan sporu %s',async disputeStatus=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{disputeStatus}));
  expect((await financeReport(null,null)).sales[0].lost_dispute).toBe(disputeStatus==='lost'?300:0);expect(await held(p)).toBe(['needs_response','under_review','lost'].includes(disputeStatus));
 });
 it('odczyt w trakcie ponownego uzgodnienia nie potwierdza poprzedniego salda ani ROAS',async()=>{
  const account=randomUUID();await baza().query('UPDATE stores SET meta_konto_id=$1 WHERE id=$2',[account,store.storeId]);
  const p=await payment();await baza().query('UPDATE store_orders SET metadata=\'{"utm_campaign":"100001"}\' WHERE id=$1',[p.order]);
  await reconcilePayment(p.id,reader(p));const base=reader(p,{refundStatus:'succeeded'});let during=false;
  await reconcilePayment(p.id,async path=>{
   if(path.startsWith('/v1/payment_intents/')){
    during=true;const report=await financeReport(null,null);
    expect(report.sales[0]).toMatchObject({checked_count:0,refunded:0});expect(report.monthly[0].complete).toBe(false);expect(report.payments[0]).toMatchObject({reconciled:false,sync_pending:true});
    expect(JSON.stringify(report)).not.toContain('lease_token');
    expect((await campaignFinance(account,'2026-09-08','2026-09-09','Europe/Warsaw')).sales[0].checked).toBe(0);
   }
   return base(path);
  });
  expect(during).toBe(true);
  const after=await financeReport(null,null);
  expect(after.sales[0]).toMatchObject({checked_count:1,refunded:300,held_count:0});expect(after.monthly[0].complete).toBe(true);expect(after.payments[0]).toMatchObject({reconciled:true,sync_pending:false,refunded:300});
  expect((await campaignFinance(account,'2026-09-08','2026-09-09','Europe/Warsaw')).sales[0].checked).toBe(1);
 });
 it('webhook bez payment_intent oznacza przeliczanie również po rozpoznaniu płatności przez charge',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p));const event=await createEvent(p),base=reader(p,{refundStatus:'succeeded'});let checkedDuring=false;
  await reconcileFinancialEvent({id:event.id,type:'refund.created',data:{object:{id:'re_'+p.id.replaceAll('-','')}}},event.token,async path=>{
   if(path.startsWith('/v1/payment_intents/')){checkedDuring=true;expect((await getState(p)).last_error).toBeNull();expect((await financeReport(null,null)).sales[0].checked_count).toBe(0);}
   return base(path);
  });
  expect(checkedDuring).toBe(true);expect((await financeReport(null,null)).sales[0]).toMatchObject({checked_count:1,refunded:300});
 });
 it('oczekujący webhook jest widoczny jako oczekujący, a awaria odczytu jako błąd',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p));
  await baza().query('SELECT note_store_financial_event($1,$2::jsonb)',[p.pi,JSON.stringify({kind:'refund',id:'re_waiting'})]);
  const queued=await financeReport(null,null);expect(queued.sales[0].checked_count).toBe(0);expect(queued.payments[0]).toMatchObject({sync_pending:true,last_error:'Oczekuje na uzgodnienie zdarzenia Stripe'});
  await expect(reconcilePayment(p.id,async()=>{throw Error('HTTP503');})).rejects.toThrow('HTTP503');
  const failed=await financeReport(null,null);expect(failed.sales[0].checked_count).toBe(0);expect(failed.payments[0].last_error).toBe('HTTP503');
 });
 it('powtórzenie nie mnoży salda ani historii',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded'}));await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded'}));
  expect((await one('SELECT count(*)::int AS n FROM store_stripe_balance_entries')).n).toBe(2);expect((await one('SELECT count(*)::int AS n FROM store_financial_history')).n).toBe(1);
 });
 it('pending → succeeded aktualizuje jedną pozycję zwrotu',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{refundStatus:'pending'}));await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded'}));
  const r=await financeReport(null,null);expect(r.sales[0]).toMatchObject({refunded:300,pending_refund:0});expect(r.settlement[0].net).toBe(658);
 });
 it('późniejszy niekompletny odczyt nie usuwa wcześniejszego zwrotu',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded'}));await expect(reconcilePayment(p.id,reader(p))).rejects.toThrow('missing');
  const r=await financeReport(null,null);expect(r.sales[0].refunded).toBe(300);expect(r.sales[0].checked_count).toBe(0);expect(await held(p)).toBe(true);
 });
 it('utrata dzierżawy zdarzenia wycofuje saldo, historię i odblokowanie',async()=>{
  const p=await payment();
  await expect(reconcilePayment(p.id,reader(p),{id:'evt_missing',token:randomUUID(),chargeId:p.charge})).rejects.toThrow('claim was lost');
  expect((await getState(p)).state).toBeNull();expect(await held(p)).toBe(true);expect((await one('SELECT count(*)::int AS n FROM store_stripe_balance_entries')).n).toBe(0);
 });
 it('nowszy webhook unieważnia starszy odczyt i jego zapis błędu',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p));const state=(await getState(p)).state;
  const first=(await one('SELECT claim_store_financial_sync($1,false) AS c',[p.id])).c;
  await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded'}),await createEvent(p));
  await expect(baza().query('SELECT save_store_financial_state($1,$2,$3::jsonb)',[p.id,first.token,JSON.stringify(state)])).rejects.toThrow('lease lost');
  expect((await one('SELECT fail_store_financial_sync($1,$2,$3) AS ok',[p.id,first.token,'old'])).ok).toBe(false);
  expect((await getState(p)).last_error).toBeNull();expect((await financeReport(null,null)).sales[0].refunded).toBe(300);
 });
 it('kwoty rozliczenia w innej walucie pozostają oddzielone od waluty sprzedaży',async()=>{
  const p=await payment('eur');await reconcilePayment(p.id,reader(p,{balanceCurrency:'pln'}));const r=await financeReport(null,null);expect(r.sales[0].currency).toBe('eur');expect(r.settlement[0].currency).toBe('pln');
 });
 it('kolejka realizacji pomija nieuzgodnioną i zwróconą w całości płatność, a po częściowym zwrocie wysyła dalej',async()=>{
  const p=await payment();await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending')",[p.order]);
  expect(await claimJobs()).toEqual([]);await reconcilePayment(p.id,reader(p,{refundStatus:'succeeded',refundAmount:1000}));expect(await claimJobs()).toEqual([]);
  const partial=await payment();await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending')",[partial.order]);
  await reconcilePayment(partial.id,reader(partial,{refundStatus:'succeeded'}));expect((await claimJobs()).map(j=>j.store_order_id)).toEqual([partial.order]);
 });
 it('błąd API zachowuje poprzednie saldo i blokuje realizację',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p));await expect(reconcilePayment(p.id,async()=>{throw Error('HTTP503');})).rejects.toThrow('HTTP503');
  expect((await getState(p)).state.capturedAmount).toBe(1000);expect(await held(p)).toBe(true);
 });
 it('własny refund przed zapisem checkoutu jest ponawiany',async()=>{
  const p=await payment();await baza().query('TRUNCATE store_payments CASCADE');const base=reader(p,{refundStatus:'succeeded'});
  const read:StripeRead=async path=>path.startsWith('/v1/charges/')?{...(await base(path) as object),metadata:{store_order_id:p.order}}:base(path);
  await expect(reconcileFinancialEvent({id:'evt_early',type:'refund.created',data:{object:{id:'re_'+p.id.replaceAll('-','')}}},randomUUID(),read)).rejects.toThrow('not recorded yet');
 });
 it('obcy refund (inna aplikacja na tym samym koncie) jest pomijany bez ponowień',async()=>{
  const p=await payment();await baza().query('TRUNCATE store_payments CASCADE');
  expect(await reconcileFinancialEvent({id:'evt_foreign',type:'refund.created',data:{object:{id:'re_'+p.id.replaceAll('-','')}}},randomUUID(),reader(p,{refundStatus:'succeeded'}))).toBeNull();
 });
 it('wygrany spór zwraca środki bez usuwania wcześniejszego obciążenia',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p,{disputeStatus:'needs_response'}));expect((await financeReport(null,null)).settlement[0].net).toBe(658);
  await reconcilePayment(p.id,reader(p,{disputeStatus:'won'}));expect((await financeReport(null,null)).settlement[0].net).toBe(958);expect(await held(p)).toBe(false);
  expect((await one('SELECT count(*)::int AS n FROM store_stripe_balance_entries')).n).toBe(3);
 });
 it('aktywnie uzgadniana płatność nie zajmuje miejsca w kolejce następnych odczytów',async()=>{
  const p=await payment(),next=await payment();await baza().query('SELECT claim_store_financial_sync($1)',[p.id]);
  expect((await one('SELECT store_financial_payments_due(1) AS d')).d).toEqual([{payment_id:next.id}]);
 });
 it('agregaty nie ucinają płatności do limitu widocznej listy',async()=>{
  await baza().query(`WITH orders AS (INSERT INTO store_orders(id,store_id,product_id,paid_at,status,currency,unit_amount,total_amount) SELECT gen_random_uuid(),$1,$2,'2026-09-08','fulfilled','pln',1000,1000 FROM generate_series(1,2101) RETURNING id)
   INSERT INTO store_payments(store_order_id,provider,provider_session_id,status,amount,currency) SELECT id,'stripe','cs_'||id,'paid',1000,'pln' FROM orders`,[store.storeId,store.productId]);
  const r=await financeReport(null,null);expect(r.totalPayments).toBe(2101);expect(r.payments).toHaveLength(50);expect(r.sales[0].gross).toBe(2101000);
  const last=r.payments.at(-1),next=await financeReport(null,null,{date:last.paid_at,id:last.id});
  expect(next.totalPayments).toBe(2101);expect(next.payments).toHaveLength(50);expect(next.payments.some((p:{id:string})=>r.payments.some((o:{id:string})=>o.id===p.id))).toBe(false);
 });
 it('granica okresu uwzględnia północ w Warszawie',async()=>{
  const p=await payment();await baza().query("UPDATE store_orders SET paid_at='2026-09-07T22:00:00Z' WHERE id=$1",[p.order]);
  expect((await financeReport('2026-09-08','2026-09-08')).totalPayments).toBe(1);expect((await financeReport('2026-09-07','2026-09-07')).totalPayments).toBe(0);
 });
 it('podpisane zdarzenie blokuje realizację również przy awarii pierwszego odczytu Stripe',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p));
  await expect(reconcileFinancialEvent({id:'evt_refund',type:'refund.created',data:{object:{id:'re_late',payment_intent:p.pi}}},randomUUID(),async()=>{throw Error('HTTP503');})).rejects.toThrow('HTTP503');
  expect(await held(p)).toBe(true);await expect(reconcilePayment(p.id,reader(p))).rejects.toThrow('Pending financial event');
 });
 it('pełny flow checkout → uzgodnienie → kolejka realizacji (płatność live, sklep live z realizacją automatyczną)',async()=>{
  const {orderId,session}=await seedOrder(store),pi='pi_'+orderId.replaceAll('-',''),p={id:'',order:orderId,pi,charge:'ch_'+orderId.replaceAll('-',''),currency:'pln',session};
  const event=await createEvent(p as P);
  await baza().query('SELECT * FROM accept_stripe_store_payment_v2($1,$2,$3,$4,$5,NULL,NULL,NULL,$6::jsonb,1000,$7,$8::jsonb,$9)',[event.id,event.token,orderId,session,pi,JSON.stringify({countryIsoCode:'PL'}),'pln',JSON.stringify({event:{livemode:true}}),'2026-09-08T10:00:00Z']);
  p.id=(await one('SELECT id FROM store_payments WHERE store_order_id=$1',[orderId])).id;
  expect(await claimJobs()).toEqual([]);await reconcilePayment(p.id,reader(p as P));expect(await claimJobs()).toHaveLength(1);
 });
 it('refund wcześniejszy niż checkout pozostaje wymagany przy pierwszym uzgodnieniu',async()=>{
  const p=await payment();await baza().query('TRUNCATE store_payments CASCADE');
  await baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload) VALUES('evt_early','refund.created',$1::jsonb)",[JSON.stringify({data:{object:{id:'re_early',payment_intent:p.pi}}})]);
  await baza().query("INSERT INTO store_payments(id,store_order_id,provider,provider_session_id,provider_payment_intent_id,status,amount,currency) VALUES($1,$2,'stripe','cs_early',$3,'paid',1000,'pln')",[p.id,p.order,p.pi]);
  await expect(reconcilePayment(p.id,reader(p))).rejects.toThrow('Pending financial event');expect(await held(p)).toBe(true);
 });
 it('awaria po zajęciu starego wpisu pozostawia go w kolejce po wygaśnięciu dzierżawy',async()=>{
  const p=await payment();await reconcilePayment(p.id,reader(p));await baza().query('SELECT claim_store_financial_sync($1)',[p.id]);
  await baza().query("UPDATE store_financial_state SET lease_until=now()-interval '1 second' WHERE payment_id=$1",[p.id]);
  expect((await one('SELECT store_financial_payments_due() AS d')).d).toEqual([{payment_id:p.id}]);
 });
 it('poprawka 2: kolejka uzgodnień czyta płatność testową kluczem testowym, a live kluczem live',async()=>{
  const sandbox=await seedStore({payment_mode:'test',fulfillment_mode:'manual',live_url:null});
  const live=await payment(),test=await seedPayment(sandbox,{livemode:false}),legacy=await seedPayment(sandbox,{livemode:null});
  const stripe=fakeStripe(),reads=new Map([[live.pi,live],[test.pi,test],[legacy.pi,legacy]]);
  stripe.state.reads=path=>{const p=[...reads.values()].find(x=>path.includes(x.pi)||path.includes(x.charge)||path.includes(x.id.replaceAll('-','')));return p?financialReads(p)(path):undefined;};
  const net=routeFetch({'https://api.stripe.com':stripe.handler});
  vi.stubGlobal('fetch',net.fetch);
  const results=await reconcileDuePayments(25);expect(results).toEqual(expect.arrayContaining([expect.objectContaining({ok:true})]));expect(results.filter(r=>!r.ok)).toEqual([]);
  const keys=(p:P)=>new Set(net.calls.filter(c=>c.url.includes(p.pi)).map(c=>c.headers.authorization));
  expect(keys(live)).toEqual(new Set([`Bearer ${LIVE_KEY}`]));expect(keys(test)).toEqual(new Set([`Bearer ${TEST_KEY}`]));expect(keys(legacy)).toEqual(new Set([`Bearer ${TEST_KEY}`]));
  // Płatności testowe nie są przychodem: raport finansów i analiza kampanii liczą tylko live.
  const report=await financeReport(null,null);expect(report.totalPayments).toBe(2);expect(report.sales[0].gross).toBe(2000);
 });

 // ── Analiza kampanii ──
 it('analiza ogranicza płatności do sklepów konta, zachowuje waluty i rzeczywiste zwroty',async()=>{
  const account=randomUUID(),foreign=await seedStore({meta_konto_id:randomUUID()});await baza().query('UPDATE stores SET meta_konto_id=$1 WHERE id=$2',[account,store.storeId]);
  const a=await payment(),b=await payment('eur'),other=await seedPayment(foreign);
  await baza().query(`UPDATE store_orders SET metadata='{"utm_campaign":"100001"}'`);
  await reconcilePayment(a.id,reader(a,{refundStatus:'succeeded',refundAmount:300}));await reconcilePayment(b.id,reader(b));void other;
  const r=await campaignFinance(account,'2026-09-08','2026-09-09','Europe/Warsaw');
  expect(r.storeCount).toBe(1);expect(r.sales).toHaveLength(2);expect(r.sales.find(s=>s.currency==='pln')).toMatchObject({count:1,gross:1000,refunded:300,checked:1,campaignId:'100001'});
 });
 it('nie wlicza niepotwierdzonego zamówienia, ale pokazuje rozbieżność',async()=>{
  const account=randomUUID();await baza().query('UPDATE stores SET meta_konto_id=$1 WHERE id=$2',[account,store.storeId]);
  const p=await payment();await baza().query("UPDATE store_payments SET status='validation_failed' WHERE id=$1",[p.id]);
  const r=await campaignFinance(account,'2026-09-08','2026-09-09','Europe/Warsaw');expect(r.sales).toEqual([]);expect(r.unvalidated).toBe(1);
 });
 it('granice SQL używają strefy konta, także dnia zmiany DST',async()=>{
  const account=randomUUID();await baza().query('UPDATE stores SET meta_konto_id=$1 WHERE id=$2',[account,store.storeId]);
  for(const time of ['2026-03-08T07:59:59Z','2026-03-08T08:00:00Z','2026-03-09T06:59:59Z','2026-03-09T07:00:00Z']){const p=await payment();await baza().query('UPDATE store_orders SET paid_at=$1 WHERE id=$2',[time,p.order]);}
  expect((await campaignFinance(account,'2026-03-08','2026-03-09','America/Los_Angeles')).sales[0]).toMatchObject({count:2,gross:2000,checked:0,campaignId:null});
 });
 it('agregat analizy obejmuje ponad 5000 płatności bez ucinania',async()=>{
  const account=randomUUID();await baza().query('UPDATE stores SET meta_konto_id=$1 WHERE id=$2',[account,store.storeId]);
  await baza().query(`WITH orders AS (INSERT INTO store_orders(store_id,product_id,paid_at,status,currency,unit_amount,total_amount,metadata) SELECT $1,$2,'2026-09-08T12:00:00Z','paid','pln',100,100,'{"utm_campaign":"100001"}'::jsonb FROM generate_series(1,5001) RETURNING id)
   INSERT INTO store_payments(store_order_id,provider,provider_session_id,status,amount,currency) SELECT id,'stripe','cs_'||id,'paid',100,'pln' FROM orders`,[store.storeId,store.productId]);
  expect((await campaignFinance(account,'2026-09-08','2026-09-09','Europe/Warsaw')).sales[0]).toMatchObject({count:5001,gross:500100,checked:0});
 });
 it('puste konto nie przejmuje cudzej sprzedaży',async()=>{await payment();const r=await campaignFinance(randomUUID(),'2026-09-08','2026-09-09','Europe/Warsaw');expect(r.storeCount).toBe(0);expect(r.sales).toEqual([]);});
 it('okresy liczone w strefie konta: „7 dni” i „30 dni” razem z dziś, „wczoraj” sam wczorajszy dzień, jutro jako koniec dla today',()=>{
  const now=new Date('2026-09-10T03:00:00Z');
  expect(periodRange('last_7d','Europe/Warsaw',now)).toEqual({from:'2026-09-04',to:'2026-09-10',exclusiveTo:'2026-09-11'});
  expect(periodRange('last_30d','Europe/Warsaw',now)).toEqual({from:'2026-08-12',to:'2026-09-10',exclusiveTo:'2026-09-11'});
  expect(periodRange('yesterday','Europe/Warsaw',now)).toEqual({from:'2026-09-09',to:'2026-09-09',exclusiveTo:'2026-09-10'});
  expect(periodRange('today','America/Los_Angeles',now)).toEqual({from:'2026-09-09',to:'2026-09-09',exclusiveTo:'2026-09-10'});
 });

 // ── API operatora (/api/commerce/finance i campaign-finance; logowanie sprawdza server.ts) ──
 const api=(path:string,init?:RequestInit)=>commerceApi(new Request('https://ai.fixture.test'+path,init)) as Promise<Response>;
 it.each(['?from=2026-02-30','?from=2026-09-09&to=2026-09-08','?before=2026-09-08','?before=x&beforeId=y'])('raport finansów odrzuca nieprawidłowy zakres %s',async q=>{expect((await api('/api/commerce/finance'+q)).status).toBe(400);});
 it('raport finansów nie trafia do cache, a uzgodnienie wymaga identyfikatora płatności',async()=>{
  const r=await api('/api/commerce/finance?from=2026-09-01&to=2026-09-30');expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toBe('no-store');expect((await r.json()).totalPayments).toBe(0);
  for(const body of ['null','{}','broken','{"paymentId":"------------------------------------"}'])expect((await api('/api/commerce/finance/reconcile',{method:'POST',body})).status).toBe(400);
 });
 it('analiza kampanii: wyniki Meta z bazy (worker), konto z BFF; bez zer przed odczytem, przerwa Meta zostawia ostatnie dane, obce konto odrzucone',async()=>{
  const account=randomUUID();let insights:any[]|Error=[];let accountId=account;
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-09-10T10:00:00Z'));
  // Exchange: wiersze kampanii z dni zapytania (from/to), inne poziomy puste.
  const routed=routeFetch({[BFF]:c=>{
   if(!c.url.includes('campaign-insights'))return Response.json({id:accountId,name:'Konto',currency:'PLN',timezone:'Europe/Warsaw'});
   if(insights instanceof Error)return Response.json({message:'Meta down'},{status:502});
   const q=new URL(c.url).searchParams;
   return Response.json(q.get('level')==='campaign'?insights.filter(r=>r.dateStart>=q.get('from')!&&r.dateStart<=q.get('to')!):[]);
  }});
  vi.stubGlobal('fetch',routed.fetch);
  const report=(preset:string)=>api(`/api/commerce/campaign-finance?accountId=${account}&preset=${preset}`);
  try{
   // Konto, o które nikt jeszcze nie pytał: komunikat zamiast zer, ekran nie pyta Meta, a worker bierze konto do odświeżania.
   const first=await report('last_7d');expect(first.status).toBe(500);expect(JSON.stringify(await first.json())).toContain('wczytują się w tle');
   expect(routed.calls.some(c=>c.url.includes('campaign-insights'))).toBe(false);
   // „7 dni” razem z dziś: dzisiejszy wiersz wchodzi do tabeli.
   insights=[{dateStart:'2026-09-10',dateStop:'2026-09-10',campaignId:'100002',campaignName:'Dziś',spend:'70',impressions:'900',clicks:'30',purchases:'0',purchaseValue:'0'},
    {dateStart:'2026-09-09',dateStop:'2026-09-09',campaignId:'100001',campaignName:'Pianki',spend:'50',impressions:'1000',clicks:'20',purchases:'1',purchaseValue:'87.99'}];
   expect((await metaInsightsTick({budget:99})).errors.filter(e=>e.startsWith(account))).toEqual([]);
   expect(routed.calls.some(c=>c.url.endsWith(`/accounts/${account}/campaign-insights?from=2026-09-09&to=2026-09-10&level=campaign`))).toBe(true);
   const asked=routed.calls.length;
   const week=await report('last_7d');expect(week.status).toBe(200);
   expect(await week.json()).toMatchObject({period:{from:'2026-09-04',to:'2026-09-10',exclusiveTo:'2026-09-11'},rows:[{id:'100002',spend:70},{id:'100001',spend:50}],meta:{asOf:'2026-09-10T10:00:00.000Z',error:null}});
   for(const q of ['','?accountId=other',`?accountId=${account}&preset=all`])expect((await api('/api/commerce/campaign-finance'+q)).status).toBe(400);
   const ok=await report('yesterday');expect(ok.status).toBe(200);
   expect(await ok.json()).toMatchObject({period:{from:'2026-09-09',to:'2026-09-09',exclusiveTo:'2026-09-10'},account:{id:account,currency:'PLN'},rows:[{id:"100001",spend:50,payments:null}],storeCount:0});
   expect(routed.calls.slice(asked).some(c=>c.url.includes('campaign-insights'))).toBe(false);
   // Przerwa Meta: odczyt nie wychodzi, raport dalej z bazy — z powodem, nie 500 ani zera.
   insights=new Error('down');vi.setSystemTime(new Date('2026-09-10T10:06:00Z'));
   expect((await metaInsightsTick({budget:99})).errors.filter(e=>e.startsWith(account))).toEqual([expect.stringContaining('Meta down')]);
   const stale=await report('yesterday');expect(stale.status).toBe(200);
   expect(await stale.json()).toMatchObject({rows:[{id:'100001',spend:50}],meta:{asOf:'2026-09-10T10:00:00.000Z',error:expect.stringContaining('Meta down')}});
   accountId=randomUUID();expect((await report('yesterday')).status).toBe(500);
  }finally{vi.useRealTimers();}
 });
});
