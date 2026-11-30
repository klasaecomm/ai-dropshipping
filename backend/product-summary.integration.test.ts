import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {commerceApi} from './commerce-routes';
import {inboxList} from './store-inbox';
import {productSummary} from './product-summary';
import {commerceDb,resetCommerce,seedPayment,seedStore,type Store} from './test-fixtures/commerce';
// Etapy produktu, które trwają: zamówienia i poczta zawężone do produktu oraz liczby przy zakładkach Sprzedaż i Poczta.
describe.skipIf(!process.env.TEST_DATABASE_URL)('sprzedaż i poczta produktu — PostgreSQL',()=>{
 beforeAll(commerceDb);
 afterAll(closeDb);
 let a:string,b:string,storeA:Store,storeB:Store;
 const product=async(name:string,ad:number)=>{
  const id=randomUUID(),search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,$4,$4,$4,$5,$5,'',30,'Src','{}','P','R','R','N')",[id,search,ad,name,`https://example.com/${ad}`]);
  return id;
 };
 const mapped=async(panel:string)=>{const s=await seedStore();await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[panel,s.productId]);return s;};
 // Sklep produktu z pocztą: szkic → budowa → wydanie (jak w store-builder), wiadomości przypięte do budowy.
 const mailbox=async(panel:string,source='ai')=>{
  const draft=randomUUID(),build=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,$2,$3,$4,'h','t','1','{}','awaiting_instruction')",[draft,source,panel,randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version) VALUES($1,$2,$3,'1')",[build,draft,randomUUID()]);
  await baza().query("INSERT INTO store_launches(build_id) VALUES($1)",[build]);
  return build;
 };
 const message=(build:string,subject:string,o:{direction?:'in'|'out';read?:boolean}={})=>baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,read_at) VALUES($1,$2,$3,'klient@example.com','kontakt@sklep.example',$4,$5)",
  [randomUUID(),build,o.direction??'in',subject,o.read?new Date():null]);
 beforeEach(async()=>{
  await resetCommerce();
  await baza().query('TRUNCATE store_inbox_messages,store_launches,store_build_runs,store_build_drafts CASCADE');
  await baza().query('DELETE FROM ai_product_search_results WHERE ad_id IN (9101,9102)');
  a=await product('Szlafrok',9101);b=await product('Pianka',9102);
  storeA=await mapped(a);storeB=await mapped(b);
 });
 it('zamówienia: ?product= daje tylko zamówienia produktu z ich płatnościami, sklepami i produktem; zły identyfikator to 400',async()=>{
  const first=await seedPayment(storeA),second=await seedPayment(storeA),other=await seedPayment(storeB);
  const read=async(q='')=>(await commerceApi(new Request('https://x/api/commerce/orders'+q)))!;
  const all=await (await read()).json();
  expect(all.orders.map((o:any)=>o.id).sort()).toEqual([first.order,second.order,other.order].sort());
  const only=await (await read(`?product=${a}`)).json();
  expect(only.orders.map((o:any)=>o.id).sort()).toEqual([first.order,second.order].sort());
  expect(only.payments.map((p:any)=>p.store_order_id).sort()).toEqual([first.order,second.order].sort());
  expect(only.products).toEqual([expect.objectContaining({id:storeA.productId,panel_product_id:a})]);
  expect(only.stores.map((s:any)=>s.id)).toEqual([storeA.storeId]);
  expect((await (await read(`?product=${randomUUID()}`)).json()).orders).toEqual([]);
  expect((await read('?product=abc')).status).toBe(400);
 });
 it('liczby przy zakładkach: opłacone zamówienia live bez zakupów próbnych i nieprzeczytane wiadomości przychodzące',async()=>{
  await seedPayment(storeA);await seedPayment(storeA,{livemode:false});await seedPayment(storeB);
  // Zakup próbny: sklep testowy tego samego produktu.
  const test=await seedStore({payment_mode:'test'});await seedPayment({...test,productId:storeA.productId});
  const box=await mailbox(a);
  await message(box,'Pytanie');await message(box,'Przeczytane',{read:true});await message(box,'Odpowiedź',{direction:'out'});
  await message(await mailbox(b),'Inny produkt');
  expect(await productSummary(a)).toEqual({orders:1,unread:1});
  expect(await productSummary(b)).toEqual({orders:1,unread:1});
  expect(await productSummary(randomUUID())).toEqual({orders:0,unread:0});
 });
 it('poczta: lista zawężona do produktu i produkty ze skrzynką z liczbą wiadomości i nieprzeczytanych',async()=>{
  const box=await mailbox(a),boxB=await mailbox(b);
  await message(box,'Pytanie');await message(box,'Przeczytane',{read:true});await message(boxB,'Inny produkt');
  await message(await mailbox(a,'main'),'Drugi panel');
  const all=await inboxList('ai');
  expect(all.messages.map((m:any)=>m.subject).sort()).toEqual(['Inny produkt','Przeczytane','Pytanie']);
  expect(all.products.sort((x:any,y:any)=>x.name.localeCompare(y.name))).toEqual([{id:b,name:'Pianka',total:1,unread:1},{id:a,name:'Szlafrok',total:2,unread:1}]);
  const only=await inboxList('ai',a);
  expect(only.messages.map((m:any)=>m.subject).sort()).toEqual(['Przeczytane','Pytanie']);
  expect(only.messages.every((m:any)=>m.product_id===a)).toBe(true);
  expect((await inboxList('main',a)).messages.map((m:any)=>m.subject)).toEqual(['Drugi panel']);
 });
});
