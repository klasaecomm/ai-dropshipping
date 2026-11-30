import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {dziennikWywolan} from './workflow';
import {supplierPayTick} from './commerce-supplier-pay';
import {BladPrzyjecia} from './przyjecie-wyniku';
import {commerceDb,resetCommerce,one,seedStore,seedPayment,commerceEnv,routeFetch} from './test-fixtures/commerce';
// F02: wynik zlecenia wchodzi do bazy aplikacji raz, w jednej transakcji z paragonem (flota_przyjecia).
// Świadek: prawdziwy PostgreSQL (TEST_DATABASE_URL) i liczniki zapisów/odczytów skutków.
describe.skipIf(!process.env.TEST_DATABASE_URL)('przyjęcie wyniku środowiska raz — PostgreSQL',()=>{
 const searchId='00000000-0000-4000-8000-0000000000f2';
 beforeAll(commerceDb);
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);

 describe('dziennik płatnych operacji (app_calls)',()=>{
  let session:any;
  beforeEach(async()=>{
   await baza().query('TRUNCATE flota_przyjecia,app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
   await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
   const product=randomUUID();
   await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,77,'Lampa','l','f2','example.com/f2','https://example.com/l','',30,'Src','{}','P','R','R','N')",[product,searchId]);
   session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'research','t','t','{}','running') RETURNING *",[randomUUID(),product])).rows[0];
  });
  const wynik=(id:string|null='wr-q1',odpowiedz='{"ok":true}')=>({dane:{ok:true},odpowiedz,przebieg:'work:q1',sesja:'work:q1',kosztUsd:0.01,wynikId:id});
  const call=(fp='krok-1')=>dziennikWywolan.reserve(session,'agent_step',{prompt:fp},fp);
  const stanSesji=async()=>(await baza().query('SELECT model_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0];

  it('ten sam wynik z kilku odczytów naraz i po restarcie = jeden zapis i jeden koszt',async()=>{
   const c=await call();
   await Promise.all(Array.from({length:8},()=>dziennikWywolan.complete(c,wynik(),true)));
   await dziennikWywolan.complete(c,wynik(),true);
   expect(await one('SELECT status,result->>\'wynikId\' AS w FROM app_calls WHERE id=$1',[c.id])).toEqual({status:'complete',w:'wr-q1'});
   expect(Number((await stanSesji()).model_usd)).toBeCloseTo(0.01);
   expect((await baza().query('SELECT cel,wynik FROM flota_przyjecia')).rows).toEqual([{cel:`app_calls:${c.id}`,wynik:'przyjete'}]);
  });

  it('wynik A nie zostanie przyjęty dla innego wywołania B',async()=>{
   const a=await call('a'),b=await call('b');
   await dziennikWywolan.complete(a,wynik(),true);
   await expect(dziennikWywolan.complete(b,wynik(),true)).rejects.toBeInstanceOf(BladPrzyjecia);
   expect(await one('SELECT status,result FROM app_calls WHERE id=$1',[b.id])).toEqual({status:'reserved',result:null});
   expect(Number((await stanSesji()).model_usd)).toBeCloseTo(0.01);
  });

  it('wywołanie zamknięte inaczej (porzucone) nie przyjmuje spóźnionego wyniku, także drugi raz',async()=>{
   const c=await call();
   await baza().query("UPDATE app_calls SET status='abandoned' WHERE id=$1",[c.id]);
   await dziennikWywolan.complete(c,wynik(),true);await dziennikWywolan.complete(c,wynik(),true);
   expect(await one('SELECT status,result FROM app_calls WHERE id=$1',[c.id])).toEqual({status:'abandoned',result:null});
   expect((await baza().query('SELECT wynik FROM flota_przyjecia')).rows).toEqual([{wynik:'nieaktualne'}]);
   expect(Number((await stanSesji()).model_usd)).toBe(0);
  });

  it('zapytanie /v1 bez work_result_id: zapis jak dotąd, bez wymyślonego paragonu',async()=>{
   const c=await call();
   await dziennikWywolan.complete(c,wynik(null),true);
   expect((await one('SELECT status FROM app_calls WHERE id=$1',[c.id])).status).toBe('complete');
   expect((await one('SELECT count(*)::int AS n FROM flota_przyjecia')).n).toBe(0);
  });
 });

 describe('płatność u dostawcy przez zlecenie',()=>{
  const FLOTA='https://zlecenia.test';
  let reads:string[]=[],posted=0,order='',state='in_progress',zamknijPrzyOdczycie=false;
  const resultFile={status:'done',orders:[{aliexpress_order_id:'8200000000000001',paid:true,amount_seen:'108,65 zł'}]};
  const snapshot=()=>({work_id:'w-pay',conversation_id:'c-pay',order_state:state,status:state==='accepted'?'succeeded':'running',phase:null,
   execution:{attempt_count:1,current_attempt:{}},
   result:state==='accepted'?{text:JSON.stringify(resultFile),work_result_id:'wr-pay-1',artifacts:[{name:'supplier-pay.json',bytes:10,sha256:'0'.repeat(64),url:''}]}:null,
   finished_at:state==='accepted'?new Date().toISOString():null});
  const fake=routeFetch({[FLOTA+'/service/v1/']:c=>{
   const path=c.url.slice((FLOTA+'/service/v1').length).split('?')[0];
   if(path==='/work'&&c.method==='POST'){posted++;return Response.json(snapshot(),{status:202});}
   if(path==='/work/w-pay')return (async()=>{
    // Równoległy tik zamyka przebieg (np. limit czasu) między odczytem stanu zlecenia a zapisem wyniku.
    if(zamknijPrzyOdczycie)await baza().query("UPDATE supplier_pay_runs SET state='failed',outcome='failed',error='limit czasu',finished_at=now()");
    return Response.json(snapshot());
   })();
   if(path==='/work/w-pay/result/artifacts/supplier-pay.json')return new Response(JSON.stringify(resultFile));
  }});
  const read=async<T,>(path:string)=>{reads.push(path);return {status:'WAIT_SELLER_SEND_GOODS'} as T;};
  beforeEach(async()=>{
   await resetCommerce();await baza().query('TRUNCATE flota_przyjecia, supplier_pay_runs');commerceEnv(vi);
   vi.stubEnv('SRODOWISKO_URL',FLOTA+'/service/v1/runtime');vi.stubEnv('SRODOWISKO_API_KEY','klucz-testowy');vi.stubGlobal('fetch',fake.fetch);
   reads=[];posted=0;state='in_progress';zamknijPrzyOdczycie=false;
   const store=await seedStore();const p=await seedPayment(store,{amount:60499,paidAt:new Date(Date.now()-10*60_000).toISOString()});order=p.order;
   await baza().query("UPDATE store_orders SET aliexpress_order_id='8200000000000001',aliexpress_status='WAIT_BUYER_PAY',status='fulfillment_unpaid',product_cost_amount=10865,minimum_charge_amount=10865 WHERE id=$1",[order]);
  });

  it('dwa tiki naraz po sukcesie zlecenia zapisują wynik raz i raz synchronizują zamówienie',async()=>{
   await supplierPayTick({read});expect(posted).toBe(1);
   state='accepted';
   await Promise.all([supplierPayTick({read}),supplierPayTick({read}),supplierPayTick({read})]);
   expect(await one('SELECT state,outcome FROM supplier_pay_runs')).toEqual({state:'done',outcome:'done'});
   expect(reads).toEqual(['/bff/aliexpress/orders/8200000000000001/status']);
   expect((await baza().query('SELECT wynik,praca FROM flota_przyjecia')).rows).toEqual([{wynik:'przyjete',praca:'work:w-pay'}]);
  });

  it('spóźniony sukces nie nadpisuje przebiegu już zakończonego inaczej',async()=>{
   await supplierPayTick({read});
   state='accepted';zamknijPrzyOdczycie=true;
   await supplierPayTick({read});
   expect(await one('SELECT state,outcome,error FROM supplier_pay_runs')).toEqual({state:'failed',outcome:'failed',error:'limit czasu'});
   expect(reads).toEqual([]);
  });
 });
});
