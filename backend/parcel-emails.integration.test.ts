import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const providers=vi.hoisted(()=>({resend:vi.fn(),cloudflare:vi.fn()}));
vi.mock('./store-provider',()=>providers);
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {orderContext,sendOrderEmails,type EmailPayload} from './commerce-emails';
import {syncOneOrder} from './commerce-supplier-sync';
import {processFulfillmentOutbox} from './commerce-fulfillment';
import {classifyPhrases,processCarrierMails,recordSupplierEvents,relayAddress,trackingToken} from './parcel-tracking';
import {parcelPage} from './parcel-page';
import {inboxList,inboxRead,inboxReply,inboxTick} from './store-inbox';
import {commerceDb,resetCommerce,one,seedStore,seedPayment,commerceEnv,routeFetch,BFF,type Store} from './test-fixtures/commerce';
// Paczka po wysyłce: od synchronizacji z dostawcą do maili klienta — jeden mail na bieżący etap, nigdy seria
// zaległych, adres przekazania zamiast adresu klienta u dostawcy, strona śledzenia tylko na domenie swojego sklepu.
const at=(d:string)=>({event_date:d});
const ev=(text:string,date:string)=>({event_desc:text,address:'',...at(date)});
const SHIPPED=[ev('Order received successfully','2026-09-28 23:49:40'),ev('Package finished','2026-09-29 02:11:13'),ev('Leave the warehouse','2026-09-29 02:11:15')];
const IN_COUNTRY=[...SHIPPED,ev('Export clearance success','2026-09-29 14:39:00'),ev('Import customs clearance complete','2026-10-01 04:36:14'),ev('Received by local delivery company','2026-10-03 17:00:37')];
const DELIVERED=[...IN_COUNTRY,ev('Out for delivery','2026-10-06 12:25:09'),ev('Package delivered','2026-10-06 18:18:24')];
const tracking=(details:unknown[])=>({trackingNumber:'AP00000000000001',statusDescription:'x',rawResponse:JSON.stringify({official_website:'https://www.poczta-polska.pl/',details})});

describe.skipIf(!process.env.TEST_DATABASE_URL)('paczka po wysyłce — PostgreSQL',()=>{
 let store:Store,sent:EmailPayload[]=[];
 const send=async(payload:EmailPayload)=>{sent.push(payload);return randomUUID();};
 const kinds=async(order:string)=>(await baza().query("SELECT kind FROM store_order_email_deliveries WHERE store_order_id=$1 AND status='sent' ORDER BY kind",[order])).rows.map(r=>r.kind);
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();await baza().query('TRUNCATE parcel_phrases');await baza().query('TRUNCATE store_build_drafts CASCADE');commerceEnv(vi);sent=[];providers.resend.mockReset();
  // Daty z historii Bublo (październik 2026) mają być „świeże” dla okna 14 dni.
  vi.useFakeTimers({toFake:['Date'],now:new Date('2026-10-06T20:00:00Z')});
  store=await seedStore({contact_email:'kontakt@bubloshop.example',mail_domain_verified:true,autonomous_build_id:randomUUID()});
 });
 afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(closeDb);
 // Sklep z własną domeną i pocztą (budowa → start → skrzynka), przypięty do sklepu sprzedaży testu.
 async function storeLaunch(domain='bubloshop.example'){
  const draft=randomUUID(),build=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','koffiracha','1','{}'::jsonb,'awaiting_instruction')",[draft,randomUUID(),randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version) VALUES($1,$2,$3,'test')",[build,draft,randomUUID()]);
  await baza().query("INSERT INTO store_launches(build_id,domain,contact_email,mail_ready,state) VALUES($1,$2,$3,true,'ready')",[build,domain,`kontakt@${domain}`]);
  await baza().query('UPDATE stores SET autonomous_build_id=$2 WHERE id=$1',[store.storeId,build]);
  return build;
 }
 async function shippedOrder(){
  const p=await seedPayment(store,{paidAt:'2026-09-27T13:39:04Z'});
  await baza().query("UPDATE store_orders SET customer_email='anna@example.com',customer_name='Anna Testowa',aliexpress_order_id='3000000000000002',aliexpress_status='WAIT_BUYER_ACCEPT_GOODS',tracking_number='AP00000000000001',tracking_updated_at=now() WHERE id=$1",[p.order]);
  return p.order;
 }
 // Etapy w bazie ustawia się przez zapis historii jak w synchronizacji; czas „teraz” w bazie jest prawdziwy, więc okno 14 dni liczymy
 // od daty etapu przesuniętej na dziś.
 const fresh=async(order:string)=>baza().query("UPDATE store_orders SET parcel_milestone_at=now(),parcel_problem_at=CASE WHEN parcel_problem IS NULL THEN NULL ELSE now() END WHERE id=$1",[order]);

 it('mail z numerem po spóźnionej synchronizacji mówi o bieżącym etapie; potem tylko kolejny etap — „w doręczeniu” przeskoczone',async()=>{
  const order=await shippedOrder();
  await recordSupplierEvents(order,tracking(IN_COUNTRY));await fresh(order);
  expect(await one('SELECT parcel_milestone,parcel_carrier FROM store_orders WHERE id=$1',[order])).toEqual({parcel_milestone:'in_country',parcel_carrier:'Poczta Polska'});
  await sendOrderEmails({send});
  expect(await kinds(order)).toEqual(['confirmation','tracking']);
  const mail=sent.find(p=>p.subject.includes('jest w drodze'))!;
  expect(mail.html).toContain('Doręczy ją Poczta Polska.');expect(mail.html).not.toMatch(/cainiao|aliexpress|customs/i);
  expect(mail.html).toContain(`href="https://bubloshop.example/track/${trackingToken(order)}"`);
  expect(await one('SELECT parcel_notified_rank FROM store_orders WHERE id=$1',[order])).toEqual({parcel_notified_rank:3});
  // Ta sama historia jeszcze raz: nic nowego, nic do wysłania.
  await recordSupplierEvents(order,tracking(IN_COUNTRY));sent=[];await sendOrderEmails({send});expect(sent).toEqual([]);
  await recordSupplierEvents(order,tracking(DELIVERED));await fresh(order);
  await sendOrderEmails({send});
  expect(await kinds(order)).toEqual(['confirmation','parcel_delivered','tracking']);
  expect(sent).toHaveLength(1);
  expect(sent[0].subject).toMatch(/Paczka do zamówienia .* została doręczona$/);expect(sent[0].html).toContain('Masz 14 dni na odstąpienie');
  expect(sent[0]).toMatchObject({from:'Bublo Shop <kontakt@bubloshop.example>',to:['anna@example.com']});
  sent=[];await sendOrderEmails({send});expect(sent).toEqual([]);
 });
 it('kolejne etapy po mailu z numerem: „w Polsce” raz, problem z doręczeniem raz, i nic po 14 dniach',async()=>{
  const order=await shippedOrder();
  await recordSupplierEvents(order,tracking(SHIPPED));await sendOrderEmails({send});expect(await kinds(order)).toEqual(['confirmation','tracking']);
  await recordSupplierEvents(order,tracking(IN_COUNTRY));await fresh(order);sent=[];await sendOrderEmails({send});
  expect(sent.map(p=>p.subject)).toEqual([expect.stringMatching(/jest już w Polsce$/)]);
  await recordSupplierEvents(order,tracking([...IN_COUNTRY,ev('Out for delivery','2026-10-06 08:00:00'),ev('Delivery failed - recipient not at home','2026-10-06 15:00:00')]));await fresh(order);
  sent=[];await sendOrderEmails({send});
  expect(await kinds(order)).toEqual(['confirmation','parcel_in_country','parcel_problem','tracking']);
  expect(sent).toHaveLength(1);
  expect(sent[0].html).toContain('potwierdź adres i numer telefonu');expect(sent[0].html).toContain('Nieudana próba doręczenia');
  sent=[];await sendOrderEmails({send});expect(sent).toEqual([]);
  // Zaległy etap sprzed 14 dni (np. po przywróceniu kopii) nie wysyła maila.
  const old=await shippedOrder();await recordSupplierEvents(old,tracking(SHIPPED));await sendOrderEmails({send});
  await recordSupplierEvents(old,tracking(DELIVERED));await baza().query("UPDATE store_orders SET parcel_milestone_at=now()-interval '20 days' WHERE id=$1",[old]);
  sent=[];await sendOrderEmails({send});expect(sent).toEqual([]);
 });
 it('synchronizacja zapisuje historię paczki; nieznany zwrot raz pyta AI i zapamiętuje etap dla kolejnych paczek',async()=>{
  const order=await shippedOrder();
  const read=async(path:string):Promise<any>=>path.endsWith('/status')?{status:'WAIT_BUYER_ACCEPT_GOODS'}:tracking([...SHIPPED,ev('Przesyłka przekazana do doręczenia przez kuriera','2026-10-06 08:00:00')]);
  const r=await syncOneOrder({id:order,status:'payment_succeeded',aliexpress_order_id:'3000000000000002'},new Date().toISOString(),read as any);
  expect(r).toMatchObject({parcel:{added:4}});
  expect(await one("SELECT count(*)::int AS n FROM store_parcel_events WHERE store_order_id=$1 AND milestone IS NULL",[order])).toEqual({n:1});
  const ask=vi.fn(async(task:any)=>({dane:{items:[{n:1,milestone:'out_for_delivery'}]},odpowiedz:null,przebieg:'',sesja:'',kosztUsd:0}));
  expect(await classifyPhrases(40,ask as any)).toEqual({asked:1,updated:1});
  expect(ask.mock.calls[0][0].prompt).toBe('1. Przesyłka przekazana do doręczenia przez kuriera');
  expect(await one('SELECT parcel_milestone FROM store_orders WHERE id=$1',[order])).toEqual({parcel_milestone:'out_for_delivery'});
  // Druga paczka z tym samym zwrotem (inna data) dostaje etap z pamięci — bez modelu.
  const second=await shippedOrder();
  await recordSupplierEvents(second,tracking([...SHIPPED,ev('Przesyłka przekazana do doręczenia przez kuriera','2026-10-07 09:00:00')]));
  expect(await one('SELECT parcel_milestone FROM store_orders WHERE id=$1',[second])).toEqual({parcel_milestone:'out_for_delivery'});
  expect(await classifyPhrases(40,ask as any)).toEqual({asked:0,updated:0});expect(ask).toHaveBeenCalledTimes(1);
 });
 it('mail przewoźnika na adres przekazania: kod odbioru tylko dosłowny, trafia do maila sklepu',async()=>{
  const order=await shippedOrder();await recordSupplierEvents(order,tracking(IN_COUNTRY));await sendOrderEmails({send});
  const launch=await storeLaunch();
  const msg=randomUUID(),body='Twoja paczka AP00000000000001 czeka w Paczkomacie GDA12M, ul. Długa 1, Gdańsk. Kod odbioru: 482913. Odbierz do 12.11.2026.';
  await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,body,parcel_order_id,parcel_state,read_at) VALUES($1,$2,'in','powiadomienia@inpost.pl',$3,'Paczka czeka na odbiór',$4,$5,'pending',now())",
   [msg,launch,relayAddress(order,'bubloshop.example'),body,order]);
  const ask=vi.fn(async()=>({dane:{about_parcel:true,milestone:'pickup_ready',carrier:'InPost',pickup_point:'Paczkomacie GDA12M, ul. Długa 1, Gdańsk',pickup_code:'482913',pickup_until:'12.11.2026'},odpowiedz:null,przebieg:'',sesja:'',kosztUsd:0}));
  expect(await processCarrierMails(10,ask as any)).toEqual({mails:1,done:1});
  expect(await one('SELECT parcel_milestone,parcel_pickup FROM store_orders WHERE id=$1',[order])).toEqual({parcel_milestone:'pickup_ready',parcel_pickup:{point:'Paczkomat GDA12M, ul. Długa 1, Gdańsk',code:'482913',until:'12.11.2026'}});
  await fresh(order);sent=[];await sendOrderEmails({send});
  expect(sent.map(p=>p.subject)).toEqual([expect.stringMatching(/czeka na odbiór$/)]);
  expect(sent[0].html).toContain('482913');expect(sent[0].text).toContain('Kod odbioru: 482913');expect(sent[0].text).toContain('Punkt odbioru: Paczkomat GDA12M');expect(sent[0].text).not.toContain('Doręczy ją');expect(sent[0].text).not.toContain('Paczka jedzie na adres');
  expect(await one('SELECT parcel_state FROM store_inbox_messages WHERE id=$1',[msg])).toEqual({parcel_state:'done'});
 });
 it('dostawca dostaje adres przekazania na domenie sklepu, nie adres klienta; telefon zostaje',async()=>{
  const net=routeFetch({[`${BFF}/bff/aliexpress/orders`]:()=>Response.json({aliExpressOrderId:'8200000000001'})});vi.stubGlobal('fetch',net.fetch);
  const p=await seedPayment(store);
  await baza().query('UPDATE store_orders SET financial_hold=false WHERE id=$1',[p.order]);await baza().query('UPDATE store_financial_state SET checked_at=now(),last_error=NULL WHERE payment_id=$1',[p.id]);
  await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending')",[p.order]);
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:1,successCount:1});
  const payload=JSON.parse(net.calls.find(c=>c.url===`${BFF}/bff/aliexpress/orders`)!.body!);
  expect(payload.shippingAddress).toMatchObject({email:relayAddress(p.order,'bubloshop.example'),phoneNumber:'+48500100200',fullName:'Jan Test'});
  expect(JSON.stringify(payload)).not.toContain('buyer@example.test');
  // Sklep bez własnej poczty: dostawca nie dostaje żadnego adresu.
  const bare=await seedStore({contact_email:null}),q=await seedPayment(bare);
  await baza().query('UPDATE store_orders SET financial_hold=false WHERE id=$1',[q.order]);await baza().query('UPDATE store_financial_state SET checked_at=now(),last_error=NULL WHERE payment_id=$1',[q.id]);
  await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending')",[q.order]);
  await processFulfillmentOutbox();
  const second=JSON.parse(net.calls.filter(c=>c.url===`${BFF}/bff/aliexpress/orders`)[1].body!);
  expect(second.shippingAddress.email).toBeUndefined();expect(second.shippingAddress.phoneNumber).toBe('+48500100200');
 });
 it('strona śledzenia otwiera zamówienie tylko na domenie jego sklepu',async()=>{
  const order=await shippedOrder();await recordSupplierEvents(order,tracking(DELIVERED));
  const ok=await parcelPage((await one('SELECT autonomous_build_id FROM stores WHERE id=$1',[store.storeId])).autonomous_build_id,trackingToken(order));
  expect(ok.status).toBe(200);const html=await ok.text();
  expect(html).toContain('Doręczona');expect(html).not.toMatch(/cainiao|aliexpress|Długa 1|500100200/i);expect(ok.headers.get('x-robots-tag')).toContain('noindex');
  expect((await parcelPage(randomUUID(),trackingToken(order))).status).toBe(404);
  expect((await parcelPage(store.storeId,'x'.repeat(44))).status).toBe(404);
  expect(await orderContext(order,randomUUID())).toBeNull();
 });
 it('odpowiedź z Poczty idzie w szablonie sklepu, z marką w nadawcy i cytatem klienta; ponowienie wysyła to samo',async()=>{
  const build=await storeLaunch();
  const question=randomUUID();
  await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,body,message_id) VALUES($1,$2,'in','anna@example.com','kontakt@bubloshop.example','Gdzie paczka?','Dzień dobry, gdzie jest moja paczka?','<q1@example.com>')",[question,build]);
  await inboxReply('ai',question,'Dzień dobry,\npaczka jest już w Polsce.',randomUUID());
  providers.resend.mockImplementation(async(path:string)=>{if(path==='/emails')throw Error('timeout');return {data:[]};});
  await inboxTick();await inboxTick();
  const calls=providers.resend.mock.calls.filter(([path])=>path==='/emails');
  expect(calls).toHaveLength(2);expect(calls[0][2]).toEqual(calls[1][2]);expect(calls[0][3]).toBe(calls[1][3]);
  expect(calls[0][2]).toMatchObject({from:'Bublo Shop <kontakt@bubloshop.example>',reply_to:'kontakt@bubloshop.example',to:['anna@example.com'],subject:'Re: Gdzie paczka?',headers:{'In-Reply-To':'<q1@example.com>'}});
  expect(calls[0][2].html).toContain('paczka jest już w Polsce.');expect(calls[0][2].html).toContain('Dzień dobry, gdzie jest moja paczka?');expect(calls[0][2].html).toContain('https://bubloshop.example');
  expect(calls[0][2].text).toBe('Dzień dobry,\npaczka jest już w Polsce.\n\nanna@example.com:\n> Dzień dobry, gdzie jest moja paczka?');
  const reply=(await baza().query("SELECT id,html FROM store_inbox_messages WHERE reply_to_id=$1",[question])).rows[0];
  expect(reply.html).toBe(calls[0][2].html);
  expect((await inboxRead('ai',reply.id)).message.html).toBe(reply.html);
 });
 it('Poczta odbiera mail na adres przekazania przy zamówieniu, bez odpowiedzi do przewoźnika',async()=>{
  const build=await storeLaunch(),order=await shippedOrder(),relay=relayAddress(order,'bubloshop.example');
  providers.resend.mockImplementation(async(path:string)=>{
   if(path.startsWith('/emails/receiving?'))return {data:[{id:'in-1',to:[relay]},{id:'in-2',to:['paczka-00000000000000000000000000000000@obcy-sklep.example']}],has_more:false};
   if(path==='/emails/receiving/in-1')return {from:'Cainiao <noreply@cainiao.com>',to:[relay],subject:'Your parcel is on the way',text:'Tracking AP00000000000001 arrived in Poland',created_at:'2026-10-03T10:00:00Z',headers:[]};
   throw Error('nieoczekiwane '+path);
  });
  await inboxTick();
  const m=(await baza().query('SELECT * FROM store_inbox_messages WHERE provider_id=$1',['in-1'])).rows[0];
  expect(m).toMatchObject({build_id:build,parcel_order_id:order,parcel_state:'pending',sender:'noreply@cainiao.com',recipient:relay});expect(m.read_at).not.toBeNull();
  expect((await inboxList('ai')).messages.find((x:any)=>x.id===m.id)).toMatchObject({parcel_order_id:order});
  expect((await inboxRead('ai',m.id)).message.order).toMatchObject({id:order});
  await expect(inboxReply('ai',m.id,'Dziękujemy',randomUUID())).rejects.toThrow(/dostawcy albo przewoźnika/);
 });
});
