import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {monitorEmailDeliveries,recordOutgoingCopies,sendOrderEmails,type EmailEventReader} from './commerce-emails';
import {inboxList,inboxRead,inboxTick} from './store-inbox';
import {routeFetch} from './test-fixtures/commerce';
import {snapshotMarket} from '../shared/markets';
import {commerceDb,commerceEnv,one,resetCommerce,seedPayment,seedStore,type Store} from './test-fixtures/commerce';
// Kontrola doręczeń maili do klientów i kopie w Poczcie (audyt sprzedaży) — na prawdziwej bazie, Resend udawany.
describe.skipIf(!process.env.TEST_DATABASE_URL)('doręczenia maili do klientów i kopie w Poczcie',()=>{
 let live:Store,test:Store,build:string,product:string;
 const events=new Map<string,string>();const reads:{id:string;key:string}[]=[];
 const read:EmailEventReader=async(id,key)=>{reads.push({id,key});const e=events.get(id);return e?{last_event:e}:null;};
 let n=0;const send=async()=>`re_${++n}_${randomUUID().slice(0,8)}`;
 beforeAll(commerceDb);
 afterAll(closeDb);
 afterEach(()=>{vi.unstubAllEnvs();});
 beforeEach(async()=>{
  await resetCommerce();await baza().query('TRUNCATE store_inbox_messages,store_launches,store_build_drafts CASCADE');commerceEnv(vi);events.clear();reads.length=0;
  product=randomUUID();build=randomUUID();const draft=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction')",[draft,product,randomUUID(),{source:'ai',product_id:product,market:snapshotMarket('pl-PL','explicit')}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,server_checks,market_id) VALUES($1,$2,$3,'v','full','ready','{}','pl-PL')",[build,draft,randomUUID()]);
  await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at,mail_ready) VALUES($1,'ready','mglolisc.example','kontakt@mglolisc.example',now(),true)",[build]);
  live=await seedStore({brand:'Mgłoliść',contact_email:'kontakt@mglolisc.example',mail_domain_verified:true,live_url:'https://mglolisc.example/',autonomous_build_id:build});
  test=await seedStore({payment_mode:'test',brand:'Mgłoliść',contact_email:'kontakt@mglolisc.example',mail_domain_verified:true,live_url:null,autonomous_build_id:build});
 });
 const paidOrder=async(s:Store,livemode=true)=>{const p=await seedPayment(s,{livemode,paidAt:new Date().toISOString()});
  await baza().query("UPDATE store_orders SET customer_email='klient@example.test',customer_name='Anna' WHERE id=$1",[p.order]);return p.order;};

 it('nadany mail ma kopię w Poczcie przy zamówieniu (raz); stan doręczenia z Resend trafia do dyspozycji i kopii',async()=>{
  const order=await paidOrder(live);
  expect(await sendOrderEmails({send})).toMatchObject({sent:1,failed:0});
  const d=await one("SELECT id,provider_message_id FROM store_order_email_deliveries WHERE store_order_id=$1",[order]);
  const copy=await one('SELECT * FROM store_inbox_messages WHERE delivery_id=$1',[d.id]);
  expect(copy).toMatchObject({build_id:build,direction:'out',provider_id:d.provider_message_id,sender:'kontakt@mglolisc.example',recipient:'klient@example.test',state:'sent',verified_order_id:order,order_build_id:build});
  expect(copy.subject).toContain('Mgłoliść');expect(copy.html).toContain('<html');expect(copy.body.length).toBeGreaterThan(20);
  expect(await recordOutgoingCopies()).toBe(0);
  // Poczta pokazuje kopię (zamówienie live) z numerem zamówienia i linkiem do Sprzedaży.
  const list=await inboxList('ai');expect(list.messages.map((m:any)=>m.id)).toEqual([copy.id]);
  expect((await inboxRead('ai',copy.id)).message.order).toEqual({id:order,number:expect.stringMatching(/^MGL-[0-9A-F]{8}$/)});
  // Kontrola doręczeń: najpierw „sent” (kolejny odczyt później), potem „delivered” — koniec odczytów.
  events.set(d.provider_message_id,'sent');
  expect(await monitorEmailDeliveries({read})).toMatchObject({checked:1,pending:1});
  expect(reads[0]).toEqual({id:d.provider_message_id,key:'re_store_fixture'});
  expect(await monitorEmailDeliveries({read})).toMatchObject({checked:0});
  await baza().query('UPDATE store_order_email_deliveries SET provider_next_check_at=now() WHERE id=$1',[d.id]);
  events.set(d.provider_message_id,'delivered');
  expect(await monitorEmailDeliveries({read})).toMatchObject({checked:1,delivered:1});
  expect(await one('SELECT provider_last_event,provider_check_count,last_error FROM store_order_email_deliveries WHERE id=$1',[d.id])).toEqual({provider_last_event:'delivered',provider_check_count:2,last_error:null});
  expect((await one('SELECT state FROM store_inbox_messages WHERE delivery_id=$1',[d.id])).state).toBe('delivered');
  await baza().query('UPDATE store_order_email_deliveries SET provider_next_check_at=now() WHERE id=$1',[d.id]);
  expect(await monitorEmailDeliveries({read})).toMatchObject({checked:0});
 });

 it('odbicie: błąd w dyspozycji i zamówieniu (do „Wymaga uwagi”), stan „bounced” w Poczcie; kopia zamówienia testowego ukryta',async()=>{
  const order=await paidOrder(live),trial=await paidOrder(test,false);
  await sendOrderEmails({send});
  const d=await one("SELECT id,provider_message_id FROM store_order_email_deliveries WHERE store_order_id=$1",[order]);
  events.set(d.provider_message_id,'bounced');
  expect(await monitorEmailDeliveries({read})).toMatchObject({failed:1});
  expect((await one('SELECT last_error FROM store_order_email_deliveries WHERE id=$1',[d.id])).last_error).toBe('Resend: Wiadomość została odbita. Sprawdź odbiorcę i historię w Resend.');
  expect((await one('SELECT last_email_error FROM store_orders WHERE id=$1',[order])).last_email_error).toContain('odbita');
  expect((await one('SELECT state FROM store_inbox_messages WHERE delivery_id=$1',[d.id])).state).toBe('bounced');
  // Zamówienie testowe ma kopię w bazie (odbiór sklepu), ale Poczta jej nie pokazuje.
  expect(await one('SELECT count(*)::int AS n FROM store_inbox_messages WHERE verified_order_id=$1',[trial])).toEqual({n:1});
  expect((await inboxList('ai')).messages.map((m:any)=>m.verified_order_id??null)).not.toContain(trial);
 });

 it('kopia w stanie „queued” z Resend nie jest odpowiedzią do wysłania: Poczta nie wysyła jej drugi raz',async()=>{
  const order=await paidOrder(live);await sendOrderEmails({send});
  const d=await one("SELECT id,provider_message_id FROM store_order_email_deliveries WHERE store_order_id=$1",[order]);
  events.set(d.provider_message_id,'queued');await monitorEmailDeliveries({read});
  expect((await one('SELECT state,provider_id FROM store_inbox_messages WHERE delivery_id=$1',[d.id]))).toEqual({state:'sent',provider_id:d.provider_message_id});
  // Nawet kopia ze starym stanem „queued” (sprzed poprawki) zostaje pominięta przez wysyłkę odpowiedzi.
  await baza().query("UPDATE store_inbox_messages SET state='queued' WHERE delivery_id=$1",[d.id]);
  const net=routeFetch({'https://api.resend.com/emails/receiving':()=>Response.json({data:[],has_more:false})});vi.stubGlobal('fetch',net.fetch);
  await inboxTick();
  expect(net.calls.filter(c=>c.method==='POST')).toEqual([]);
  expect((await one('SELECT state,provider_id FROM store_inbox_messages WHERE delivery_id=$1',[d.id]))).toEqual({state:'queued',provider_id:d.provider_message_id});
  vi.unstubAllGlobals();
 });

 it('wiadomość nieznana na koncie sklepu: drugi klucz Resend; po 72 h od nadania bez dalszych odczytów',async()=>{
  const order=await paidOrder(live);await sendOrderEmails({send});
  const d=await one("SELECT id,provider_message_id FROM store_order_email_deliveries WHERE store_order_id=$1",[order]);
  await monitorEmailDeliveries({read});
  expect(reads.map(r=>r.key)).toEqual(['re_store_fixture','re_fixture']);
  expect(await one('SELECT provider_last_event,provider_check_count FROM store_order_email_deliveries WHERE id=$1',[d.id])).toEqual({provider_last_event:null,provider_check_count:1});
  await baza().query("UPDATE store_order_email_deliveries SET sent_at=now()-interval '73 hours',provider_next_check_at=now() WHERE id=$1",[d.id]);
  reads.length=0;expect(await monitorEmailDeliveries({read})).toMatchObject({checked:0});expect(reads).toEqual([]);
 });
});
