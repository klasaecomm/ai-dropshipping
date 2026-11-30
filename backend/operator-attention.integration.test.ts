import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {reconcilePayment} from './commerce-finance';
import {commerceApi,supplierUnpaidCount} from './commerce-routes';
import {reconcilePendingCheckouts} from './commerce-webhook';
import {recordSteps} from './commerce-worker';
import {alertEmail,attentionItems,attentionView,dismissAttention,operatorAlertTick} from './operator-attention';
import {commerceDb,resetCommerce,one,seedStore,seedOrder,seedPayment,financialReads,commerceEnv,routeFetch,fakeStripe,type Store} from './test-fixtures/commerce';
// Zwroty i spory ustawiają stan zamówienia, „Wymaga uwagi” z jednego źródła i alerty mailowe z deduplikacją.
describe.skipIf(!process.env.TEST_DATABASE_URL)('zwroty, spory i „Wymaga uwagi” — PostgreSQL',()=>{
 let store:Store;
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();
  // service_logins: próby logowania z innych plików (system:auto sprzed kilku minut) zmieniałyby alert wylogowania AliExpress.
  await baza().query('TRUNCATE operator_alerts,operator_alert_sends,operator_alert_state,commerce_worker_steps,supplier_pay_runs,facebook_session_runs,facebook_page_runs,meta_autostop_state,service_logins CASCADE');
  commerceEnv(vi);store=await seedStore();
 });
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(closeDb);
 // Zamówienia tych scenariuszy mają już wysłane potwierdzenie (alarmy mailowe sprawdzają osobne testy na końcu).
 const paid=async(o:Parameters<typeof seedPayment>[1]={})=>{const p=await seedPayment(store,{paidAt:new Date(Date.now()-30*60_000).toISOString(),...o});
  await baza().query("UPDATE store_orders SET customer_email='buyer@example.test',confirmation_email_sent_at=paid_at WHERE id=$1",[p.order]);return p;};
 type P=Awaited<ReturnType<typeof paid>>;
 const reconcile=(p:P,o:Parameters<typeof financialReads>[1]={})=>reconcilePayment(p.id,financialReads(p,o));
 const order=(id:string)=>one('SELECT status,status_before_financial,financial_hold FROM store_orders WHERE id=$1',[id]);
 const payment=async(id:string)=>(await one('SELECT status FROM store_payments WHERE id=$1',[id])).status;
 const keys=async(now=new Date())=>(await attentionItems(now)).map(i=>i.key);
 const item=async(key:string,now=new Date())=>(await attentionItems(now)).find(i=>i.key===key);
 const du=(p:P)=>'du_'+p.id.replaceAll('-','');
 // Zwrot reszty jako drugi obiekt Stripe obok pierwszego (300 + 700 = całość), jak w rzeczywistości.
 const refundRest=(p:P)=>{
  const base=financialReads(p,{refundStatus:'succeeded'}),tag=p.id.replaceAll('-',''),txn='txn_rest_'+tag;
  const rest={object:'refund',id:'re_rest_'+tag,charge:p.charge,payment_intent:p.pi,amount:700,currency:p.currency,status:'succeeded',created:1788865200,balance_transaction:txn};
  return async(path:string):Promise<unknown>=>{
   if(path.endsWith('/'+txn))return {object:'balance_transaction',id:txn,amount:-700,fee:0,net:-700,currency:p.currency,status:'available',created:1788865200,source:p.charge};
   const v:any=await base(path);
   return path.startsWith('/v1/charges/')?{...v,amount_refunded:1000}:path.startsWith('/v1/refunds?')?{...v,data:[...v.data,rest]}:v;
  };
 };
 const hours=(h:number)=>new Date(Date.now()-h*3600_000).toISOString();
 const mailbox=()=>{const sent:any[]=[];return {sent,send:async(p:any,key:string)=>{sent.push({...p,key});return 'msg_'+sent.length;}};};
 const alertTo=()=>vi.stubEnv('OPERATOR_ALERT_EMAIL','operator@example.com');

 it('zwrot całości zatrzymuje zamówienie: refunded, poza „Do zapłaty”, pilna sprawa „anuluj u dostawcy”',async()=>{
  const p=await paid();
  await baza().query("UPDATE store_orders SET status='fulfillment_unpaid',aliexpress_order_id='8100',aliexpress_status='WAIT_BUYER_PAY',aliexpress_status_updated_at=now()-interval '2 days' WHERE id=$1",[p.order]);
  expect(await supplierUnpaidCount()).toBe(1);expect(await keys()).toContain(`to-pay:${p.order}`);
  await reconcile(p,{refundStatus:'succeeded',refundAmount:1000});
  expect(await order(p.order)).toEqual({status:'refunded',status_before_financial:'fulfillment_unpaid',financial_hold:true});
  expect(await payment(p.id)).toBe('refunded');expect(await supplierUnpaidCount()).toBe(0);
  expect(await item(`refund:${p.order}`)).toMatchObject({severity:'urgent',stage:2,title:'Zwrot całości — anuluj zamówienie u dostawcy',dismissible:true,panel:`#/sales/${p.order}`,
   link:{href:'https://www.aliexpress.com/p/order/detail.html?orderId=8100'}});
  expect(await keys()).not.toContain(`to-pay:${p.order}`);
  // Synchronizacja z dostawcą w tym czasie nie zdejmuje zwrotu, tylko zapisuje etap na później.
  await baza().query("UPDATE store_orders SET status='fulfillment_cancelled' WHERE id=$1",[p.order]);
  expect(await order(p.order)).toMatchObject({status:'refunded',status_before_financial:'fulfillment_cancelled'});
 });
 it('zwrot po zapłacie dostawcy to osobna, najwyższa eskalacja',async()=>{
  const p=await paid();await baza().query("UPDATE store_orders SET status='fulfilled',aliexpress_order_id='8200',aliexpress_status='WAIT_SELLER_SEND_GOODS' WHERE id=$1",[p.order]);
  await reconcile(p,{refundStatus:'succeeded',refundAmount:1000});
  expect(await item(`refund:${p.order}`)).toMatchObject({stage:3,title:'Zwrot po zapłacie dostawcy',text:expect.stringContaining('AliExpress 8200 jest już opłacone')});
 });
 it('częściowy zwrot: płatność partially_refunded, wysyłka idzie dalej, zwrot reszty eskaluje i zatrzymuje',async()=>{
  const p=await paid();await reconcile(p,{refundStatus:'succeeded'});
  expect(await order(p.order)).toEqual({status:'payment_succeeded',status_before_financial:null,financial_hold:false});expect(await payment(p.id)).toBe('partially_refunded');
  expect(await item(`refund:${p.order}`)).toMatchObject({stage:1,title:'Częściowy zwrot — wysyłka idzie dalej',text:expect.stringMatching(/zwrot 3,00\s+zł z 10,00\s+zł/)});
  // „Sprzedaż” dostaje stan płatności i kwotę zwrotu liczbą (nie tekstem z bigint).
  const orders=await (await commerceApi(new Request('https://x/api/commerce/orders')))!.json();
  expect(orders.payments).toEqual([expect.objectContaining({id:p.id,status:'partially_refunded',refunded:300,dispute:null,payment_intent:p.pi})]);
  await reconcilePayment(p.id,refundRest(p));
  expect(await order(p.order)).toMatchObject({status:'refunded',financial_hold:true});expect((await item(`refund:${p.order}`))?.stage).toBe(2);
 });
 it('spór: disputed z terminem, kwotą i linkiem do Stripe; eskalacja przed terminem; wygrany przywraca etap',async()=>{
  const p=await paid(),due=Math.floor(Date.now()/1000)+7*86400;
  await reconcile(p,{disputeStatus:'needs_response',dueBy:due,reason:'fraudulent'});
  expect(await order(p.order)).toEqual({status:'disputed',status_before_financial:'payment_succeeded',financial_hold:true});expect(await payment(p.id)).toBe('disputed');
  const dispute=await item(`dispute:${du(p)}`);
  expect(dispute).toMatchObject({severity:'urgent',stage:1,deadline:new Date(due*1000).toISOString(),dismissible:false,
   link:{href:`https://dashboard.stripe.com/disputes/${du(p)}`,label:'Odpowiedz w Stripe'},text:expect.stringMatching(/3,00\s+zł \(klient nie rozpoznaje płatności\)/)});
  expect((await (await commerceApi(new Request('https://x/api/commerce/orders')))!.json()).payments[0]).toMatchObject({status:'disputed',refunded:0,dispute:{id:du(p),status:'needs_response',amount:300,dueBy:due,reason:'fraudulent'}});
  expect(alertEmail('immediate',[dispute!]).text).toMatch(/termin .+\nOtwórz w panelu: https?:\/\/\S+\/#\/sales\/\S+\nOdpowiedz w Stripe: https:\/\/dashboard\.stripe\.com\/disputes\//);
  expect((await item(`dispute:${du(p)}`,new Date((due-2*86400)*1000)))?.stage).toBe(2);
  // Realizacja w trakcie sporu (claim nie rusza, ale np. ręczne powiązanie) zapisuje etap na później.
  await baza().query("UPDATE store_orders SET status='fulfilled',aliexpress_order_id='8300' WHERE id=$1",[p.order]);
  expect(await order(p.order)).toMatchObject({status:'disputed',status_before_financial:'fulfilled'});
  // Odpowiedź wysłana: spór trwa, ale nie czeka na człowieka.
  await reconcile(p,{disputeStatus:'under_review',dueBy:due});
  expect((await order(p.order)).status).toBe('disputed');expect(await keys()).not.toContain(`dispute:${du(p)}`);
  await reconcile(p,{disputeStatus:'won',dueBy:due});
  expect(await order(p.order)).toEqual({status:'fulfilled',status_before_financial:null,financial_hold:false});expect(await payment(p.id)).toBe('paid');
 });
 it('przegrany spór: chargeback i sprawa do przejrzenia w podsumowaniu',async()=>{
  const p=await paid();await reconcile(p,{disputeStatus:'needs_response'});await reconcile(p,{disputeStatus:'lost'});
  expect(await order(p.order)).toMatchObject({status:'chargeback',financial_hold:true});expect(await payment(p.id)).toBe('chargeback');
  expect(await item(`dispute-lost:${du(p)}`)).toMatchObject({severity:'warning',dismissible:true});
 });
 it('uzupełnienie przy starcie: zapisane wcześniej zwroty dostają stan, częściowy zdejmuje dawną blokadę wysyłki',async()=>{
  const full=await paid(),part=await paid();
  await reconcile(full,{refundStatus:'succeeded',refundAmount:1000});await reconcile(part,{refundStatus:'succeeded'});
  // Stan sprzed zmiany: płatności „paid”, zamówienia bez stanu finansowego, częściowy zwrot z blokadą.
  await baza().query("BEGIN;SELECT set_config('dropshipping.financial_status','on',true);UPDATE store_payments SET status='paid';UPDATE store_orders SET status='payment_succeeded',status_before_financial=NULL,financial_hold=true;COMMIT");
  await initDb({force:true});
  expect(await order(full.order)).toMatchObject({status:'refunded',financial_hold:true});expect(await payment(full.id)).toBe('refunded');
  expect(await order(part.order)).toMatchObject({status:'payment_succeeded',financial_hold:false});expect(await payment(part.id)).toBe('partially_refunded');
 });
 it('zamówienia testowe nigdy nie trafiają do „Wymaga uwagi”',async()=>{
  const old=new Date(Date.now()-20*86400_000).toISOString(),test=await seedStore({payment_mode:'test'});
  const a=await seedPayment(test,{livemode:false,paidAt:old}),b=await seedPayment(store,{livemode:false,paidAt:old});
  for(const p of [a,b]){
   await baza().query("UPDATE store_orders SET status='fulfillment_cancelled',aliexpress_status='IN_FROZEN',financial_hold_since=now()-interval '5 hours' WHERE id=$1",[p.order]);
   await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'dead_letter')",[p.order]);
  }
  await baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload,created_at,dead_lettered_at) VALUES('evt_test','checkout.session.completed','{\"livemode\":false}',now()-interval '3 hours',now())");
  expect(await attentionItems()).toEqual([]);
 });
 it('utknięte opłacone zamówienie: blokada > 2 h, zatrzymana realizacja, „Do zapłaty” > doba, agent, który się poddał',async()=>{
  const hold=await paid({paidAt:hours(5)});
  expect(await keys()).not.toContain(`hold:${hold.order}`);
  await baza().query("UPDATE store_orders SET financial_hold_since=now()-interval '3 hours' WHERE id=$1",[hold.order]);
  expect(await item(`hold:${hold.order}`)).toMatchObject({severity:'urgent',title:'Płatność czeka na uzgodnienie ze Stripe',text:expect.stringContaining('od 3 h')});
  await reconcile(hold);expect(await keys()).not.toContain(`hold:${hold.order}`);
  const blocked=await paid();await reconcile(blocked);
  await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status,error_message) VALUES($1,'manual_action','BFF 400: zipCode must use NN-NNN')",[blocked.order]);
  expect(await item(`fulfillment:${blocked.order}`)).toMatchObject({title:'Realizacja zatrzymana',text:expect.stringContaining('zipCode')});
  const unpaid=await paid();await reconcile(unpaid);
  await baza().query("UPDATE store_orders SET status='fulfillment_unpaid',aliexpress_order_id='8400',aliexpress_status='WAIT_BUYER_PAY',aliexpress_status_updated_at=now()-interval '2 hours' WHERE id=$1",[unpaid.order]);
  expect(await keys()).not.toContain(`to-pay:${unpaid.order}`);
  await baza().query("UPDATE store_orders SET aliexpress_status_updated_at=now()-interval '25 hours' WHERE id=$1",[unpaid.order]);
  expect(await item(`to-pay:${unpaid.order}`)).toMatchObject({stage:1,link:{label:'Zapłać w AliExpress'}});
  vi.stubEnv('SRODOWISKO_URL','https://env.fixture.test');vi.stubEnv('SRODOWISKO_API_KEY','env-key');
  const runs=(card?:string,failure?:string)=>Promise.all([0,1,2,3].map(()=>baza().query("INSERT INTO supplier_pay_runs(id,orders,request,state,outcome,error,finished_at) VALUES($1,$2::jsonb,'{}',$3,$3,$4,now())",
   [randomUUID(),JSON.stringify([{id:unpaid.order,aliexpress_order_id:'8400',...(card?{card}:{})}]),failure?'failed':'done',failure??null])));
  // Próby inną kartą (starsze wpisy bez pola card) nie liczą się dla obecnej karty — zmiana karty daje nowe próby.
  await runs();
  expect(await item(`to-pay:${unpaid.order}`)).toMatchObject({stage:1});
  // Przebiegi przerwane awarią maszyny albo modelu nie są poddaniem się agenta.
  await runs('4242','Agent zakończył: failed (worker_lost)');
  expect(await item(`to-pay:${unpaid.order}`)).toMatchObject({stage:1});
  await runs('4242');
  expect(await item(`to-pay:${unpaid.order}`)).toMatchObject({stage:2,title:'Agent nie opłacił zamówienia — zapłać sam'});
 });
 it('Stripe: zdarzenie live nieprzetworzone > 1 h, porzucone i opłacona sesja, do której nie dotarł webhook',async()=>{
  const ins=(id:string,ageMin:number,dead=false)=>baza().query("INSERT INTO store_payment_events(provider_event_id,event_type,payload,error_message,attempt_count,created_at,dead_lettered_at) VALUES($1,'checkout.session.completed',$2::jsonb,'store order not found',3,now()-make_interval(mins=>$3),$4)",
   [id,JSON.stringify({id,livemode:true,data:{object:{}}}),ageMin,dead?new Date():null]);
  await ins('evt_fresh',10);await ins('evt_old',120);await ins('evt_dead',5,true);
  const k=await keys();expect(k).toEqual(expect.arrayContaining(['stripe-event:evt_old','stripe-event:evt_dead']));expect(k).not.toContain('stripe-event:evt_fresh');
  expect(await item('stripe-event:evt_dead')).toMatchObject({stage:2,dismissible:true,link:{href:'https://dashboard.stripe.com/events/evt_dead'}});
  const {orderId,session}=await seedOrder(store);await baza().query("UPDATE store_orders SET created_at=now()-interval '2 hours' WHERE id=$1",[orderId]);
  const stripe=fakeStripe();stripe.state.sessions.set(session,{id:session,status:'complete',payment_status:'paid'});vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':stripe.handler}).fetch);
  await reconcilePendingCheckouts();
  expect(await item(`stripe-paid:${orderId}`)).toMatchObject({severity:'urgent',title:'Opłacone w Stripe, zamówienie nie ruszyło'});
 });
 it('dostawca: zamrożone do podsumowania, anulowane pilnie; paczka po 14 dniach; zakup, który nie doszedł do Meta',async()=>{
  const frozen=await paid();await reconcile(frozen);await baza().query("UPDATE store_orders SET status='fulfilled',aliexpress_order_id='8500',aliexpress_status='IN_FROZEN' WHERE id=$1",[frozen.order]);
  expect(await item(`ae:${frozen.order}:IN_FROZEN`)).toMatchObject({severity:'warning',title:'Zamówienie u dostawcy: zamrożone'});
  const gone=await paid();await reconcile(gone);await baza().query("UPDATE store_orders SET status='fulfillment_cancelled',aliexpress_order_id='8600',aliexpress_status='CANCELLED' WHERE id=$1",[gone.order]);
  expect(await item(`ae:${gone.order}:cancelled`)).toMatchObject({severity:'urgent',title:'Anulowane u dostawcy'});
  const late=await paid({paidAt:new Date(Date.now()-16*86400_000).toISOString()});await reconcile(late);
  await baza().query("UPDATE store_orders SET status='fulfilled',aliexpress_order_id='8700',aliexpress_status='WAIT_BUYER_ACCEPT_GOODS',tracking_status='In transit' WHERE id=$1",[late.order]);
  expect(await item(`late:${late.order}`)).toMatchObject({severity:'warning',title:'Paczka nie dotarła w 14 dni',text:expect.stringContaining('16 dni od płatności')});
  await baza().query("UPDATE store_orders SET tracking_status='Delivered' WHERE id=$1",[late.order]);expect(await keys()).not.toContain(`late:${late.order}`);
  // Termin obiecany temu zamówieniu (dostawa do kraju do 90 dni): 16 dni po płatności przy obietnicy 20 dni to nie
  // spóźnienie, po 21 dniach tak — z tym terminem w treści.
  const slow=await paid({paidAt:new Date(Date.now()-16*86400_000).toISOString()});await reconcile(slow);
  await baza().query("UPDATE store_orders SET status='fulfilled',aliexpress_order_id='8701',aliexpress_status='WAIT_BUYER_ACCEPT_GOODS',tracking_status='In transit',metadata=metadata||'{\"delivery_promise\":\"Odeslání do 1 pracovního dne, doručení do 20 dnů\",\"delivery_promise_days\":\"20\",\"delivery_days\":\"9-20\"}'::jsonb WHERE id=$1",[slow.order]);
  expect(await keys()).not.toContain(`late:${slow.order}`);
  await baza().query("UPDATE store_orders SET paid_at=now()-interval '21 days' WHERE id=$1",[slow.order]);
  expect(await item(`late:${slow.order}`)).toMatchObject({severity:'warning',title:'Paczka nie dotarła w 20 dni',text:expect.stringContaining('obiecaliśmy dostawę do 20 dni')});
  const meta=await paid();await reconcile(meta);await baza().query("INSERT INTO store_meta_purchases(store_order_id,status,last_error) VALUES($1,'failed','Serwer Meta: HTTP 500')",[meta.order]);
  expect(await item(`meta-purchase:${meta.order}`)).toMatchObject({severity:'warning',text:expect.stringContaining('HTTP 500')});
 });
 it('wysłane u dostawcy bez numeru przesyłki ponad dobę: ostrzeżenie z ostatnim błędem odczytu; numer albo świeża wysyłka go zdejmują',async()=>{
  const p=await paid();await reconcile(p);
  await baza().query("UPDATE store_orders SET status='fulfilled',aliexpress_order_id='8800',aliexpress_status='WAIT_BUYER_ACCEPT_GOODS',aliexpress_sync_error='BFF 502: MissingParameter origin' WHERE id=$1",[p.order]);
  await baza().query("INSERT INTO store_order_status_history(store_order_id,status,status_at) VALUES($1,'WAIT_SELLER_SEND_GOODS',now()-interval '3 days'),($1,'WAIT_BUYER_ACCEPT_GOODS',now()-interval '20 hours')",[p.order]);
  expect(await keys()).not.toContain(`no-tracking:${p.order}`);
  await baza().query("UPDATE store_order_status_history SET status_at=now()-interval '60 hours' WHERE store_order_id=$1 AND status='WAIT_BUYER_ACCEPT_GOODS'",[p.order]);
  expect(await item(`no-tracking:${p.order}`)).toMatchObject({kind:'tracking_missing',severity:'warning',title:'Wysłane u dostawcy, a klient nie ma numeru przesyłki',
   text:expect.stringMatching(/wysyłkę 2 dni temu.*klient nie dostał maila o wysyłce\. Ostatni błąd odczytu: BFF 502: MissingParameter origin/)});
  await baza().query("UPDATE store_orders SET tracking_number='LP00000000000001',aliexpress_sync_error=NULL WHERE id=$1",[p.order]);
  expect(await keys()).not.toContain(`no-tracking:${p.order}`);
 });
 it('wylogowany agent płatności i Facebook, błąd automatu wyłączania, seria błędów kroku workera',async()=>{
  vi.stubEnv('SRODOWISKO_URL','https://env.fixture.test');vi.stubEnv('SRODOWISKO_API_KEY','env-key');
  await baza().query("INSERT INTO supplier_pay_runs(id,orders,request,state,outcome,created_at,finished_at) VALUES($1,'[]','{}','done','done',now()-interval '3 hours',now()-interval '3 hours'),($2,'[]','{}','done','login_required',now()-interval '1 hour',now()-interval '1 hour')",[randomUUID(),randomUUID()]);
  // Wylogowanie: system loguje AliExpress sam (service-login.ts) — alert dopiero, gdy jego próba nie wyszła.
  expect(await keys()).not.toContain('supplier-pay:session');
  await baza().query(`INSERT INTO service_logins(id,service,worker_id,state,opened_by,expires_at,outcome,result,request,created_at,finished_at)
   VALUES($1,'aliexpress','worker-1','failed','system:auto',now(),'blad','{"uwagi":"Google odrzucił logowanie."}','{}',now()-interval '30 minutes',now()-interval '29 minutes')`,[randomUUID()]);
  const logout=await item('supplier-pay:session');
  expect(logout).toMatchObject({severity:'urgent',title:'AliExpress wymaga zalogowania',login:'aliexpress'});
  expect(logout!.text).toContain('Agent nie zalogował konta sam: Google odrzucił logowanie.');
  await baza().query("INSERT INTO supplier_pay_runs(id,orders,request,state,outcome,finished_at) VALUES($1,'[]','{}','done','done',now())",[randomUUID()]);
  expect(await keys()).not.toContain('supplier-pay:session');
  await baza().query("INSERT INTO facebook_session_runs(id,request,state,outcome,finished_at) VALUES($1,'{}','done','login_required',now())",[randomUUID()]);
  expect(await item('facebook:session')).toMatchObject({severity:'urgent',title:'Facebook nie jest zalogowany',panel:'#/campaigns',login:'facebook'});
  await baza().query("INSERT INTO meta_autostop_state(id,last_run_at,last_error,error_since,failed_pauses) VALUES(1,now(),'act: Konto Meta nie ma waluty',now(),0)");
  expect(await item('autostop')).toMatchObject({severity:'warning',stage:1});
  await baza().query('UPDATE meta_autostop_state SET failed_pauses=2');expect(await item('autostop')).toMatchObject({severity:'urgent',stage:2,title:'Automat nie wstrzymał zestawu reklam'});
  for(let i=0;i<4;i++)await recordSteps(['emails'],{supplier:'BFF 502'});
  expect(await keys()).not.toContain('worker:supplier');
  await recordSteps([],{supplier:'BFF 502'});expect(await item('worker:supplier')).toMatchObject({severity:'warning',text:'BFF: usługa chwilowo niedostępna. 5 błędów z rzędu, automat ponawia sam. Ostatni: BFF 502'});
  await recordSteps(['supplier'],{});expect(await keys()).not.toContain('worker:supplier');
 });

 it('bez OPERATOR_ALERT_EMAIL pozycje są zapisane, a maile pominięte; pierwszy adres to cicha linia bazowa',async()=>{
  const p=await paid();await reconcile(p,{refundStatus:'succeeded',refundAmount:1000});const m=mailbox();
  expect(await operatorAlertTick({send:m.send})).toEqual({items:1,skipped:'alerts_not_configured'});
  expect(await one('SELECT alerted_stage,resolved_at FROM operator_alerts WHERE key=$1',[`refund:${p.order}`])).toEqual({alerted_stage:null,resolved_at:null});
  alertTo();
  expect(await operatorAlertTick({send:m.send})).toEqual({items:1,baseline:1});
  expect(await operatorAlertTick({send:m.send})).toEqual({items:1});
  expect(m.sent).toEqual([]);expect((await one('SELECT count(*)::int AS n FROM operator_alert_sends')).n).toBe(0);
 });
 it('pilne od razu i raz na etap: eskalacja i powrót po rozwiązaniu wysyłają znowu, „Załatwione” wycisza',async()=>{
  alertTo();const m=mailbox();await operatorAlertTick({send:m.send});
  const p=await paid();await reconcile(p,{refundStatus:'succeeded'});
  await operatorAlertTick({send:m.send});
  expect(m.sent).toHaveLength(1);
  expect(m.sent[0]).toMatchObject({to:['operator@example.com'],from:'Dropshipping AI <alerty@mail.fixture.test>',subject:'Wymaga uwagi: Częściowy zwrot — wysyłka idzie dalej'});
  expect(m.sent[0].text).toContain(`Otwórz w panelu: http://localhost:8080/#/sales/${p.order}`);
  expect(m.sent[0].html).toContain(`href="http://localhost:8080/#/sales/${p.order}"`);
  await operatorAlertTick({send:m.send});expect(m.sent).toHaveLength(1);
  await reconcilePayment(p.id,refundRest(p));await operatorAlertTick({send:m.send});
  expect(m.sent.map(s=>s.subject)).toEqual(['Wymaga uwagi: Częściowy zwrot — wysyłka idzie dalej','Wymaga uwagi: Zwrot całości']);
  await dismissAttention(`refund:${p.order}`);expect((await attentionView()).items.map(i=>i.key)).not.toContain(`refund:${p.order}`);
  // „Załatwione” przed mailem: nic nie wychodzi.
  const gone=await paid();await reconcile(gone);await baza().query("UPDATE store_orders SET status='fulfillment_cancelled',aliexpress_order_id='8600',aliexpress_status='CANCELLED' WHERE id=$1",[gone.order]);
  await dismissAttention(`ae:${gone.order}:cancelled`);await operatorAlertTick({send:m.send});expect(m.sent).toHaveLength(2);
  // Kilka nowych naraz — jeden mail; po rozwiązaniu i powrocie — znowu.
  const h=await paid({paidAt:hours(5)}),h2=await paid({paidAt:hours(5)});await baza().query("UPDATE store_orders SET financial_hold_since=now()-interval '3 hours' WHERE id IN ($1,$2)",[h.order,h2.order]);
  await operatorAlertTick({send:m.send});expect(m.sent).toHaveLength(3);expect(m.sent[2].subject).toBe('Wymaga uwagi: 2 sprawy');
  await reconcile(h);await operatorAlertTick({send:m.send});
  expect(await one('SELECT resolved_at FROM operator_alerts WHERE key=$1',[`hold:${h.order}`])).toEqual({resolved_at:expect.any(Date)});
  await baza().query('UPDATE store_orders SET financial_hold=true WHERE id=$1',[h.order]);await baza().query("UPDATE store_orders SET financial_hold_since=now()-interval '3 hours' WHERE id=$1",[h.order]);
  await operatorAlertTick({send:m.send});expect(m.sent).toHaveLength(4);expect(m.sent[3].subject).toBe('Wymaga uwagi: Płatność czeka na uzgodnienie ze Stripe');
  expect((await baza().query('SELECT kind,status FROM operator_alert_sends ORDER BY created_at')).rows).toEqual(Array(4).fill({kind:'immediate',status:'sent'}));
 });
 it('reszta w jednym porannym podsumowaniu (Europe/Warsaw), raz dziennie',async()=>{
  alertTo();const m=mailbox();
  await operatorAlertTick({now:new Date('2026-10-28T20:00:00Z'),send:m.send});
  const meta=await paid();await reconcile(meta);await baza().query("INSERT INTO store_meta_purchases(store_order_id,status,last_error) VALUES($1,'failed','HTTP 500')",[meta.order]);
  await operatorAlertTick({now:new Date('2026-10-29T06:30:00Z'),send:m.send});expect(m.sent).toEqual([]);// 7:30 w Warszawie
  await operatorAlertTick({now:new Date('2026-10-29T07:30:00Z'),send:m.send});
  expect(m.sent).toHaveLength(1);expect(m.sent[0].subject).toBe('Wymaga uwagi — podsumowanie dnia: 1 sprawa');expect(m.sent[0].text).toContain('Razem w „Wymaga uwagi”: 1.');
  await operatorAlertTick({now:new Date('2026-10-29T10:30:00Z'),send:m.send});expect(m.sent).toHaveLength(1);
  expect(await one('SELECT kind,keys FROM operator_alert_sends')).toEqual({kind:'digest',keys:[`meta-purchase:${meta.order}`]});
 });
 it('nieudana wysyłka zostaje w tabeli i wraca po 10 min',async()=>{
  alertTo();let fail=true;const sent:any[]=[];const send=async(p:any)=>{if(fail)throw Error('Resend 500: internal_server_error');sent.push(p);return 'msg_1';};
  await operatorAlertTick({send});const p=await paid();await reconcile(p,{refundStatus:'succeeded',refundAmount:1000});
  const t=new Date();await operatorAlertTick({now:t,send});
  expect(await one('SELECT status,error FROM operator_alert_sends')).toEqual({status:'failed',error:'Resend 500: internal_server_error'});
  fail=false;await operatorAlertTick({now:new Date(t.getTime()+5*60_000),send});expect(sent).toHaveLength(0);
  await operatorAlertTick({now:new Date(t.getTime()+11*60_000),send});expect(sent).toHaveLength(1);
 });
 it('trasy: lista z licznikiem, „Załatwione” tylko dla spraw, które same nie znikną, próbny alert przez Resend',async()=>{
  const p=await paid();await reconcile(p,{refundStatus:'succeeded',refundAmount:1000});
  const h=await paid({paidAt:hours(5)});await baza().query("UPDATE store_orders SET financial_hold_since=now()-interval '3 hours' WHERE id=$1",[h.order]);
  const view=async()=>(await commerceApi(new Request('https://x/api/commerce/attention')))!.json();
  expect(await view()).toMatchObject({supplierUnpaid:0,count:2,urgent:2,alerts:{recipient:null,last:null},items:[{key:`refund:${p.order}`},{key:`hold:${h.order}`}]});
  const post=(path:string,body:unknown)=>commerceApi(new Request('https://x'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
  expect((await post('/api/commerce/attention/dismiss',{key:`hold:${h.order}`}))!.status).toBe(409);
  expect((await post('/api/commerce/attention/dismiss',{key:'refund:nieznana'}))!.status).toBe(404);
  expect((await post('/api/commerce/attention/dismiss',{key:`refund:${p.order}`}))!.status).toBe(200);
  expect((await view()).count).toBe(1);
  expect((await post('/api/commerce/attention/test',{}))!.status).toBe(409);
  alertTo();const net=routeFetch({'https://api.resend.com/emails':()=>Response.json({id:'re_msg_1'})});vi.stubGlobal('fetch',net.fetch);
  expect(await (await post('/api/commerce/attention/test',{}))!.json()).toEqual({ok:true,to:'operator@example.com'});
  expect(JSON.parse(net.calls[0].body!)).toMatchObject({to:['operator@example.com'],subject:'Wymaga uwagi: próbny alert'});
  expect(net.calls[0].headers['authorization']).toBe('Bearer re_fixture');
  expect(await one('SELECT kind,status,provider_message_id FROM operator_alert_sends')).toEqual({kind:'test',status:'sent',provider_message_id:'re_msg_1'});
  expect((await view()).alerts).toMatchObject({recipient:'operator@example.com',last:{kind:'test',status:'sent'}});
 });

 it('maile do klienta w „Wymaga uwagi”: brak potwierdzenia po godzinie, odbicie, niepewna wysyłka, brak doręczenia i brak maila z numerem przesyłki',async()=>{
  const fresh=await seedPayment(store,{paidAt:new Date(Date.now()-20*60_000).toISOString()});
  const late=await seedPayment(store,{paidAt:hours(2)});await baza().query("UPDATE store_orders SET customer_email='a@example.test',last_email_error='Resend 422: validation_error' WHERE id=$1",[late.order]);
  expect(await keys()).not.toContain(`email:${fresh.order}:confirmation:missing`);
  expect(await item(`email:${late.order}:confirmation:missing`)).toMatchObject({kind:'email_missing',severity:'urgent',title:'Klient nie dostał potwierdzenia zamówienia',dismissible:false});
  expect((await item(`email:${late.order}:confirmation:missing`))!.text).toContain('Resend 422: validation_error');
  // Nadany, ale odbity: potwierdzenie pilne, numer przesyłki — ostrzeżenie; link do wiadomości w Resend.
  const sentMail=async(order:string,kind:string,event:string|null,status='sent',sentAt=hours(1))=>baza().query(`INSERT INTO store_order_email_deliveries(store_order_id,kind,status,payload,recipient_email,provider_message_id,provider_last_event,sent_at,last_error)
   VALUES($1,$2,$3,'{}'::jsonb,'a@example.test',$4,$5,$6,$7)`,[order,kind,status,status==='sent'?'re_'+order.slice(0,8)+kind:null,event,sentAt,status==='uncertain'?'Nie można bezpiecznie ponowić':null]);
  await sentMail(late.order,'confirmation','bounced');await baza().query("UPDATE store_orders SET confirmation_email_sent_at=now() WHERE id=$1",[late.order]);
  const bounced=await item(`email:${late.order}:confirmation:bounced`);
  expect(bounced).toMatchObject({kind:'email_failed',severity:'urgent',title:'Klient nie dostał maila — potwierdzenie zamówienia',dismissible:true,link:{href:`https://resend.com/emails/re_${late.order.slice(0,8)}confirmation`}});
  expect(bounced!.text).toContain('Wiadomość została odbita');
  expect(await keys()).not.toContain(`email:${late.order}:confirmation:missing`);
  const t=await seedPayment(store,{paidAt:hours(30)});
  await baza().query("UPDATE store_orders SET customer_email='a@example.test',confirmation_email_sent_at=paid_at,tracking_number='LP123',tracking_updated_at=now()-interval '7 hours' WHERE id=$1",[t.order]);
  expect(await item(`email:${t.order}:tracking:missing`)).toMatchObject({kind:'email_missing',severity:'warning',title:'Klient nie dostał numeru przesyłki'});
  await sentMail(t.order,'tracking','suppressed');
  expect(await item(`email:${t.order}:tracking:suppressed`)).toMatchObject({kind:'email_failed',severity:'warning'});
  expect(await keys()).not.toContain(`email:${t.order}:tracking:missing`);
  const u=await seedPayment(store,{paidAt:hours(3)});await baza().query("UPDATE store_orders SET customer_email='a@example.test' WHERE id=$1",[u.order]);
  await sentMail(u.order,'confirmation',null,'uncertain');
  expect(await item(`email:${u.order}:confirmation:uncertain`)).toMatchObject({kind:'email_uncertain',severity:'urgent',dismissible:false});
  expect(await keys()).not.toContain(`email:${u.order}:confirmation:missing`);
  const d=await seedPayment(store,{paidAt:hours(9)});await baza().query("UPDATE store_orders SET customer_email='a@example.test',confirmation_email_sent_at=now() WHERE id=$1",[d.order]);
  await sentMail(d.order,'confirmation','delivery_delayed',undefined,hours(8));
  expect(await item(`email:${d.order}:confirmation:undelivered`)).toMatchObject({kind:'email_undelivered',severity:'warning'});
  await baza().query("UPDATE store_order_email_deliveries SET provider_last_event='delivered' WHERE store_order_id=$1",[d.order]);
  expect((await keys()).filter(k=>k.startsWith(`email:${d.order}`))).toEqual([]);
  // Zamówienia testowe i starsze niż 14 dni bez alarmów mailowych.
  const test=await seedStore({payment_mode:'test'}),tp=await seedPayment(test,{paidAt:hours(5),livemode:false}),old=await seedPayment(store,{paidAt:hours(24*20)});
  expect((await keys()).filter(k=>k.startsWith(`email:${tp.order}`)||k.startsWith(`email:${old.order}`))).toEqual([]);
 });
 it('zdarzenia strony do Meta: seria odrzuceń bez przyjętego zdarzenia → ostrzeżenie; przyjęte później zdejmuje je',async()=>{
  for(let i=0;i<10;i++)await baza().query("INSERT INTO store_meta_events(store_id,event_name,event_id,payload,status,last_error,updated_at) VALUES($1,'PageView',$2,'{}'::jsonb,'failed','Serwer Meta: HTTP 500',now())",[store.storeId,'pv-'+i.toString().padStart(8,'0')]);
  expect(await item(`meta-events:${store.storeId}`)).toMatchObject({kind:'meta_events',severity:'warning',title:'Zdarzenia sklepu nie dochodzą do Meta'});
  await baza().query("INSERT INTO store_meta_events(store_id,event_name,event_id,payload,status,sent_at,updated_at) VALUES($1,'PageView','pv-ok-000000','{}'::jsonb,'sent',now()+interval '1 second',now())",[store.storeId]);
  expect(await keys()).not.toContain(`meta-events:${store.storeId}`);
 });
});
