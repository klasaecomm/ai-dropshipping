import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {baza,closeDb} from './db';
import {supplierPayTick,supplierPayStatus,payLimit,sessionPrompt} from './commerce-supplier-pay';
import {commerceDb,resetCommerce,one,seedStore,seedPayment,commerceEnv,routeFetch,type Store} from './test-fixtures/commerce';
import {clearRatesCache} from './store-pricing';
import {clearImportFeeCache} from './import-fees';
// Płatność u dostawcy przez agenta: atrapa środowiska wykonawczego (sesja Claude in Chrome, plik wyniku) i odczytu statusu AliExpress.
describe.skipIf(!process.env.TEST_DATABASE_URL)('agent płacący u dostawcy — PostgreSQL i atrapa środowiska',()=>{
 const ENV='https://srodowisko.test';
 let reject=false,reply:string|null=null,store:Store,run:{state:string;artifacts:{name:string}[]},result:unknown,posted:{key:string;body:any}[]=[],supplier='WAIT_SELLER_SEND_GOODS',reads:string[]=[];
 const fake=routeFetch({[ENV+'/v1/']:c=>{
  const path=c.url.slice(ENV.length+3);
  if(path==='/sessions'&&c.method==='POST'&&reject)return Response.json({error:{code:'invalid_request',message:'effort'}},{status:422});
  if(path==='/sessions'&&c.method==='POST'){posted.push({key:c.headers['idempotency-key'],body:JSON.parse(c.body!)});return Response.json({session_id:'s1',run_id:'r1',status:'queued'},{status:202});}
  if(path==='/sessions/s1')return Response.json({session_id:'s1',runs:[{run_id:'r1',kind:'initial',parent_run_id:null}]});
  if(path==='/runs/r1')return Response.json({run_id:'r1',kind:'initial',state:run.state,artifacts_state:run.state==='succeeded'?'ready':null,finished_at:run.state==='succeeded'?new Date().toISOString():null,artifacts:run.artifacts,result:reply});
  if(path==='/runs/r1/artifacts/supplier-pay.json')return new Response(JSON.stringify(result));
  if(path==='/runs/r1/cancel')return Response.json({});
 }});
 const read=async<T,>(path:string)=>{reads.push(path);return {status:supplier} as T;};
 const unpaid=async(o:{amount?:number;cost?:number;paidAt?:string;livemode?:boolean;ali?:string}={})=>{
  const p=await seedPayment(store,{amount:o.amount??60499,paidAt:o.paidAt??new Date(Date.now()-10*60_000).toISOString(),livemode:o.livemode});
  await baza().query("UPDATE store_orders SET aliexpress_order_id=$2,aliexpress_status='WAIT_BUYER_PAY',status='fulfillment_unpaid',product_cost_amount=$3,minimum_charge_amount=$3 WHERE id=$1",[p.order,o.ali??'8200000000000001',o.cost??10865]);
  return p.order;
 };
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();await baza().query('DELETE FROM supplier_pay_runs');commerceEnv(vi);
  vi.stubEnv('SRODOWISKO_URL',ENV);vi.stubEnv('SRODOWISKO_API_KEY','env-key');vi.stubGlobal('fetch',fake.fetch);
  store=await seedStore();reject=false;reply=null;posted=[];reads=[];supplier='WAIT_SELLER_SEND_GOODS';run={state:'running',artifacts:[]};result=null;
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);

 it('zleca jedną sesję Claude in Chrome tylko na świeże zamówienia live, a opłacenie potwierdza odczytem z AliExpress',async()=>{
  const order=await unpaid();
  await unpaid({ali:'8200000000000002',livemode:false});
  await unpaid({ali:'8200000000000003',paidAt:new Date(Date.now()-8*86_400_000).toISOString()});
  expect(await supplierPayTick({read})).toMatchObject({orders:1});
  expect(posted).toHaveLength(1);
  const {key,body}=posted[0];
  expect(key).toMatch(/^supplier-pay:/);
  // Codex (OpenAI) zatrzymuje sesję na adresach AliExpress, więc płaci Claude.
  expect(body).toMatchObject({agent:'claude',model:'claude-opus-5-5',browser:true,timeout_sec:3600,metadata:{kind:'supplier_pay'}});
  expect(body).not.toHaveProperty('worker_id');expect(body.prompt).toContain('Claude in Chrome');expect(body.prompt).toContain('na macOS Browser Use');expect(body.prompt).toContain('środowisko go udostępnia');
  // Limit: koszt u dostawcy +20% (108,65 zł → 130,38 zł), nie więcej niż zapłacił klient.
  expect(body.prompt).toContain('8200000000000001 — najwyżej 130,38');
  expect(body.prompt).not.toContain('8200000000000002');expect(body.prompt).not.toContain('8200000000000003');
  expect(await supplierPayTick({read})).toMatchObject({state:'polled'});
  expect(await one('SELECT state FROM supplier_pay_runs')).toMatchObject({state:'running'});
  run={state:'succeeded',artifacts:[{name:'supplier-pay.json'}]};result={status:'done',orders:[{aliexpress_order_id:'8200000000000001',paid:true,amount_seen:'108,65 zł'}]};
  await supplierPayTick({read});
  expect(await one('SELECT state,outcome FROM supplier_pay_runs')).toMatchObject({state:'done',outcome:'done'});
  expect(reads).toEqual(['/bff/aliexpress/orders/8200000000000001/status']);
  expect(await one('SELECT aliexpress_status FROM store_orders WHERE id=$1',[order])).toMatchObject({aliexpress_status:'WAIT_SELLER_SEND_GOODS'});
  // Nowe zamówienie tuż po przebiegu czeka na odstęp — bez drugiej sesji.
  await unpaid({ali:'8200000000000004'});
  expect(await supplierPayTick({read})).toEqual({skipped:'backoff'});expect(posted).toHaveLength(1);
 });

 it('brak logowania do AliExpress: stan dla panelu i próba dopiero po godzinie',async()=>{
  await unpaid();await supplierPayTick({read});
  run={state:'succeeded',artifacts:[{name:'supplier-pay.json'}]};result={status:'login_required',orders:[{aliexpress_order_id:'8200000000000001',paid:false,reason:'strona logowania'}]};supplier='WAIT_BUYER_PAY';
  await supplierPayTick({read});
  const status=await supplierPayStatus();
  expect(status).toMatchObject({enabled:true,last:{state:'done',outcome:'login_required',orders:1}});
  const wait=new Date(status.next_attempt_at!).getTime()-new Date(status.last.finished_at).getTime();
  expect(wait).toBe(60*60_000);
  expect(await supplierPayTick({read})).toEqual({skipped:'backoff'});
 });

 it('brak pliku wyniku to nieudana próba; po czterech próbach zamówienie zostaje dla człowieka',async()=>{
  const order=await unpaid();
  for(let i=0;i<4;i++){
   run={state:'running',artifacts:[]};expect(await supplierPayTick({read})).toMatchObject({orders:1});
   run={state:'succeeded',artifacts:[]};supplier='WAIT_BUYER_PAY';await supplierPayTick({read});
   await baza().query("UPDATE supplier_pay_runs SET finished_at=now()-interval '2 hours'");
  }
  expect(await one("SELECT count(*)::int AS n FROM supplier_pay_runs WHERE state='failed' AND error LIKE 'Agent nie zapisał%'")).toMatchObject({n:4});
  expect(await supplierPayTick({read})).toEqual({skipped:'nothing_to_pay'});
  expect((await supplierPayStatus()).manual_order_ids).toEqual([order]);
 });

 it('bez pliku wyniku czyta ten sam JSON z ostatniej wiadomości agenta (ścieżka E:\\…\\f975… na Windows)',async()=>{
  await unpaid();await supplierPayTick({read});supplier='WAIT_BUYER_PAY';
  run={state:'succeeded',artifacts:[{name:'last-message.txt'}]};
  reply='{"status":"login_required","orders":[],"notes":"Pojawiła się strona logowania AliExpress"}\n\nPlik zapisano: [supplier-pay.json](E:\\srodowisko\\sessions\f975f5ba\\wynik\\supplier-pay.json)';
  await supplierPayTick({read});
  expect(await one('SELECT state,outcome FROM supplier_pay_runs')).toMatchObject({state:'done',outcome:'login_required'});
 });
 it('trwałe odrzucenie zlecenia przez środowisko kończy przebieg błędem i nie blokuje kolejnych',async()=>{
  reject=true;await unpaid();supplier='WAIT_BUYER_PAY';
  await supplierPayTick({read});
  expect(await one('SELECT state,error FROM supplier_pay_runs')).toMatchObject({state:'failed',error:expect.stringContaining('HTTP 422')});
  expect(await supplierPayTick({read})).toEqual({skipped:'backoff'});
 });
 const ago=(h:number)=>baza().query(`UPDATE supplier_pay_runs SET finished_at=now()-make_interval(hours=>$1)`,[h]);
 it('bez zamówień do opłacenia sprawdza logowanie co 12 h; zamówienie nie czeka na kolejne sprawdzenie',async()=>{
  expect(await supplierPayTick({read})).toMatchObject({session_check:true});
  expect(posted).toHaveLength(1);
  const {body}=posted[0];
  expect(body).toMatchObject({agent:'claude',browser:true,timeout_sec:900,metadata:{kind:'supplier_session'}});
  expect(body.prompt).toBe(sessionPrompt());expect(body.prompt).toContain('nie płać');expect(body.prompt).toContain('nie loguj się');
  expect(await one('SELECT orders FROM supplier_pay_runs')).toEqual({orders:[]});
  // Agent przepisał listę zamówień ze strony — wynik i tak jest poprawny: logowanie sprawdzone, pozycje pominięte.
  run={state:'succeeded',artifacts:[{name:'supplier-pay.json'}]};result={status:'done',orders:[{id:'3000000000000001',date:'2026-11-16',status:'Oczekuje na płatność',store:'Example Store',total:'US $9.47'}],notes:'konto operatora'};
  await supplierPayTick({read});
  expect(await one('SELECT state,outcome,result FROM supplier_pay_runs')).toMatchObject({state:'done',outcome:'done',result:{orders:[]}});expect(reads).toEqual([]);
  await ago(11);expect(await supplierPayTick({read})).toEqual({skipped:'nothing_to_pay'});
  expect(new Date((await supplierPayStatus()).next_attempt_at!).getTime()-Date.now()).toBeGreaterThan(50*60_000);
  await unpaid();expect(await supplierPayTick({read})).toMatchObject({orders:1});expect(posted).toHaveLength(2);
 });
 it('wylogowanie przy sprawdzeniu: panel widzi je bez zamówień, kolejne sprawdzenie po 3 h',async()=>{
  await supplierPayTick({read});
  run={state:'succeeded',artifacts:[{name:'supplier-pay.json'}]};result={status:'login_required',orders:[],notes:'strona logowania'};
  await supplierPayTick({read});
  expect(await supplierPayStatus()).toMatchObject({last:{outcome:'login_required',orders:0}});
  await ago(2);expect(await supplierPayTick({read})).toEqual({skipped:'nothing_to_pay'});
  await ago(3);expect(await supplierPayTick({read})).toMatchObject({session_check:true});expect(posted).toHaveLength(2);
 });
 it('SUPPLIER_PAY_WORKER_ID przypina maszynę, SUPPLIER_PAY_MODEL zmienia model',async()=>{
  vi.stubEnv('SUPPLIER_PAY_WORKER_ID','vm-platnosci');vi.stubEnv('SUPPLIER_PAY_MODEL','claude-sonnet-5-5');
  await supplierPayTick({read});
  expect(posted[0].body).toMatchObject({agent:'claude',model:'claude-sonnet-5-5',worker_id:'vm-platnosci'});
 });
 it('rachunek AliExpress ponad limit (cło i opłaty UE) — bez agenta, kwoty w stanie płatności dla panelu',async()=>{
  vi.stubGlobal('fetch',async(url:any,init:any)=>String(url).startsWith('https://api.nbp.pl/')
   ?Response.json([{effectiveDate:'2026-11-16',rates:[{code:'USD',mid:3.9714},{code:'EUR',mid:4.3627},{code:'CNY',mid:.56}]}]):fake.fetch(url,init));
  clearRatesCache();clearImportFeeCache();
  const order=await unpaid({amount:3999,cost:1790});
  const raw={status:'WAIT_BUYER_PAY',rawResponse:JSON.stringify({result:{order_status:'PLACE_ORDER_SUCCESS',order_amount:{amount:'11.13',currency_code:'USD'},
   child_order_list:[{sale_fee:{amount:'3.36',currency_code:'USD'},actual_shipping_fee:{amount:'0.93',currency_code:'USD'},actual_tax_fee:{amount:'5.52',currency_code:'USD'},product_count:2}]}})};
  await baza().query('UPDATE store_orders SET aliexpress_raw_status=$2::jsonb WHERE id=$1',[order,JSON.stringify(raw)]);
  expect(await supplierPayTick({read})).toMatchObject({session_check:true});
  expect(posted[0].body.prompt).not.toContain('8200000000000001');
  const status:any=await supplierPayStatus();
  expect(status.manual_order_ids).toContain(order);
  // 11,13 USD × 3,9714 = 44,20 zł; limit to kwota od klienta (39,99 zł), choć koszt z cłem i opłatami to ok. 45 zł.
  expect(status.over_limit[0]).toMatchObject({order_id:order,bill:4420,goods:1334,shipping:369,extra:2716,limit:3999,paid:3999});
  expect(status.over_limit[0].import_fee).toBeGreaterThan(2600);
 });
 it('anulowanie u dostawcy w przebiegu agenta (order-cancel.ts): lista do anulowania w poleceniu, odczyt statusu po przebiegu, bez płacenia',async()=>{
  const order=await unpaid();
  await baza().query("INSERT INTO store_order_cancellations(order_id,source,state,supplier_cancel_since) VALUES($1,'customer_link','supplier_cancel',now())",[order]);
  // Czeka na płatność, ale klient zrezygnował: agent go nie opłaca.
  expect(await supplierPayTick({read})).toMatchObject({orders:0,cancels:1});
  const prompt=posted[0].body.prompt;
  expect(prompt).toContain('Anulujesz zamówienia na AliExpress');expect(prompt).toContain('Do anulowania');expect(prompt).toContain('- 8200000000000001');
  expect(prompt).not.toContain('najwyżej');expect(prompt).toContain('"cancelled":[');
  expect(await one('SELECT orders,cancels FROM supplier_pay_runs')).toEqual({orders:[],cancels:[{id:order,aliexpress_order_id:'8200000000000001'}]});
  run={state:'succeeded',artifacts:[{name:'supplier-pay.json'}]};result={status:'done',orders:[],cancelled:[{aliexpress_order_id:'8200000000000001',cancelled:true,state_seen:'Anulowane'}],notes:'ok'};
  supplier='CANCELLED';await supplierPayTick({read});
  expect(await one('SELECT state,outcome FROM supplier_pay_runs')).toMatchObject({state:'done',outcome:'done'});
  expect(reads.some(r=>r.includes('8200000000000001'))).toBe(true);
 });
 it('SUPPLIER_PAY=off wyłącza agenta; limit nigdy nie przekracza kwoty od klienta',async()=>{
  vi.stubEnv('SUPPLIER_PAY','off');await unpaid();
  expect(await supplierPayTick({read})).toEqual({skipped:'off'});expect(posted).toHaveLength(0);
  expect(await supplierPayStatus()).toEqual({enabled:false});
  expect(payLimit({product_cost_amount:9000,shipping_cost_amount:0,total_amount:10000})).toBe(10000);
  expect(payLimit({product_cost_amount:0,shipping_cost_amount:0,total_amount:10000})).toBe(10000);
  // Cło i opłaty UE paczki wchodzą do kosztu (17,90 zł towaru z dostawą + 26,84 zł opłat, klient zapłacił 39,99 zł).
  expect(payLimit({product_cost_amount:1790,shipping_cost_amount:0,total_amount:3999})).toBe(2148);
  expect(payLimit({product_cost_amount:1790,shipping_cost_amount:0,total_amount:3999,import_fee:2684})).toBe(3999);
  expect(payLimit({product_cost_amount:1790,shipping_cost_amount:0,total_amount:9999,import_fee:2684})).toBe(5369);
 });
});
