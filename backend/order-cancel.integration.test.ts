import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {snapshotMarket} from '../shared/markets';
import {commerceDb,commerceEnv,one,resetCommerce,routeFetch,seedPayment,seedStore,type Store} from './test-fixtures/commerce';
import {cancelMailTick,cancelPage,cancellationTick,requestCancellation,supplierStage} from './order-cancel';
import {cancelToken,cancelTokenOrder,cancelUrl} from './order-cancel-link';
import {attentionItems} from './operator-attention';
import {confirmationEmail,type EmailContext} from './commerce-emails';
import {cancelStrings,CANCEL_LANGUAGES} from '../shared/order-cancel-i18n';
import {emailStrings} from './commerce-email-i18n';
// Anulowanie zamówienia i automatyczny zwrot: link z potwierdzenia, prośba w mailu, zamówienie nie do zrealizowania.
// Prawdziwa baza, Stripe udawany (tylko POST /v1/refunds), model oceniający maile udawany.
describe.skipIf(!process.env.TEST_DATABASE_URL)('anulowanie zamówienia i automatyczny zwrot — PostgreSQL',()=>{
 let store:Store,build:string;const refunds:{key:string;form:Record<string,string>}[]=[];
 const stripe=routeFetch({'https://api.stripe.com/v1/':c=>{
  if(c.method==='POST'&&c.url.endsWith('/v1/refunds')){refunds.push({key:c.headers['idempotency-key'],form:Object.fromEntries(c.form!)});return Response.json({id:`re_${refunds.length}`,object:'refund',status:'succeeded'});}
  return undefined;
 }});
 beforeAll(commerceDb);
 afterAll(closeDb);
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 beforeEach(async()=>{
  await resetCommerce();await baza().query('TRUNCATE store_order_cancellations,store_inbox_messages,store_launches,store_build_drafts CASCADE');commerceEnv(vi);
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY','service-key-fixture');vi.stubEnv('SRODOWISKO_URL','');vi.stubGlobal('fetch',stripe.fetch);refunds.length=0;
  const product=randomUUID(),draft=randomUUID();build=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction')",[draft,product,randomUUID(),{source:'ai',product_id:product,market:snapshotMarket('pl-PL','explicit')}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,server_checks,market_id) VALUES($1,$2,$3,'v','full','ready','{}','pl-PL')",[build,draft,randomUUID()]);
  await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at,mail_ready) VALUES($1,'ready','tupik.test','kontakt@tupik.test',now(),true)",[build]);
  store=await seedStore({brand:'Tupik',contact_email:'kontakt@tupik.test',mail_domain_verified:true,live_url:'https://tupik.test/',autonomous_build_id:build});
 });
 const paid=async(o:{ae?:string|null;aeStatus?:string|null;tracking?:string|null;job?:string|null}={})=>{
  const p=await seedPayment(store,{paidAt:new Date().toISOString(),amount:4598});
  await baza().query("UPDATE store_orders SET customer_email='anna@example.test',customer_name='Anna Lipska',aliexpress_order_id=$2,aliexpress_status=$3,tracking_number=$4 WHERE id=$1",[p.order,o.ae??null,o.aeStatus??null,o.tracking??null]);
  if(o.job!==null)await baza().query('INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,$2)',[p.order,o.job??'pending']);
  return p;
 };
 const mails=async(order:string)=>(await baza().query("SELECT headers->>'kind' AS kind,subject,body,recipient,sender,state FROM store_inbox_messages WHERE verified_order_id=$1 AND direction='out' ORDER BY created_at",[order])).rows;
 const cancellation=(order:string)=>one('SELECT state,source,refund_id FROM store_order_cancellations WHERE order_id=$1',[order]);

 it('link z potwierdzenia przed zakupem u dostawcy: zwrot od razu, realizacja zatrzymana, jeden mail, strona pokazuje stan',async()=>{
  const p=await paid();
  const token=cancelToken(p.order);
  expect(cancelTokenOrder(token)).toBe(p.order);expect(cancelTokenOrder(token.slice(0,-3)+(token.at(-3)==='A'?'B':'A')+token.slice(-2))).toBeNull();
  expect(cancelUrl('https://tupik.test/',p.order)).toBe(`https://tupik.test/cancel/${token}`);
  const ask=await (await cancelPage(build,token,'GET')).text();
  expect(ask).toContain('Anulowanie zamówienia TPK-');expect(ask).toContain('method="post"');expect(ask).toContain('45,98');expect(refunds).toHaveLength(0);
  expect((await cancelPage(build,'A'.repeat(44),'GET')).status).toBe(404);
  expect((await cancelPage(randomUUID(),token,'GET')).status).toBe(404);
  const done=await cancelPage(build,token,'POST');
  expect(done.headers.get('content-security-policy')).toContain("form-action 'self'");
  expect(await done.text()).toContain('jest anulowane');
  expect(refunds).toEqual([{key:`order-cancel:${p.order}`,form:{payment_intent:p.pi,'metadata[store_order_id]':p.order,'metadata[powod]':'customer_link'}}]);
  expect(await one('SELECT status FROM store_fulfillment_jobs WHERE store_order_id=$1',[p.order])).toEqual({status:'cancelled'});
  expect(await cancellation(p.order)).toEqual({state:'refunded',source:'customer_link',refund_id:'re_1'});
  // Drugi klik i kolejny takt: bez drugiego zwrotu i maila.
  await cancelPage(build,token,'POST');await cancellationTick();
  expect(refunds).toHaveLength(1);
  const m=await mails(p.order);
  expect(m).toHaveLength(1);
  expect(m[0]).toMatchObject({kind:'order_cancel:cancelled',recipient:'anna@example.test',sender:'kontakt@tupik.test',state:'queued'});
  expect(m[0].body).toMatch(/^Cześć Anna,\n\nZamówienie TPK-\S+ jest anulowane\. Zwrot 45,98/);
  expect(m[0].subject).toMatch(/^Tupik — Zamówienie TPK-\S+ anulowane$/);
 });

 it('opłacone u dostawcy: czeka na anulowanie w AliExpress, zwrot po potwierdzeniu; wysłane — bez zwrotu, z informacją o odstąpieniu',async()=>{
  const p=await paid({ae:'8200000000000001',aeStatus:'WAIT_SELLER_SEND_GOODS',job:'succeeded'});
  expect((await requestCancellation(p.order,'customer_mail','Mail klienta: rezygnuję'))?.state).toBe('supplier_cancel');
  expect(refunds).toHaveLength(0);
  expect((await mails(p.order)).map(m=>m.kind)).toEqual(['order_cancel:pending']);
  expect(await (await cancelPage(build,cancelToken(p.order),'GET')).text()).toContain('Wstrzymujemy je u dostawcy');
  // AliExpress anulował (odczyt statusu): zwrot w następnym takcie.
  await baza().query("UPDATE store_orders SET aliexpress_status='CANCELLED' WHERE id=$1",[p.order]);
  expect(await cancellationTick()).toMatchObject({open:1});
  expect(await cancellation(p.order)).toMatchObject({state:'refunded',source:'customer_mail'});
  expect(refunds).toHaveLength(1);
  expect((await mails(p.order)).map(m=>m.kind)).toEqual(['order_cancel:pending','order_cancel:cancelled']);
  const shipped=await paid({ae:'8200000000000002',aeStatus:'WAIT_BUYER_ACCEPT_GOODS',tracking:'LP00123',job:'succeeded'});
  expect((await requestCancellation(shipped.order,'customer_link'))?.state).toBe('shipped');
  expect((await mails(shipped.order)).map(m=>m.kind)).toEqual(['order_cancel:shipped']);
  expect(refunds).toHaveLength(1);
  expect(supplierStage({ae_id:'1',ae:'WAIT_BUYER_PAY'})).toBe('none');expect(supplierStage({ae_id:'1',ae:'CLOSED'})).toBe('none');
  expect(supplierStage({ae_id:'1',ae:'WAIT_SELLER_SEND_GOODS'})).toBe('paid');expect(supplierStage({ae_id:'1',ae:'FINISH'})).toBe('shipped');
 });

 it('zamówienie nie do zrealizowania: zwrot z przeprosinami po 24 h, wpis informacyjny bez pilnego „Zwrot całości”; spór zostaje dla człowieka',async()=>{
  const p=await paid({job:'manual_action'});
  await baza().query("UPDATE store_fulfillment_jobs SET error_message='Oferta AliExpress niedostępna: Wybrany wariant ma 0 sztuk.',last_attempt_at=now()-interval '23 hours' WHERE store_order_id=$1",[p.order]);
  expect(await cancellationTick()).toMatchObject({created:0});
  await baza().query("UPDATE store_fulfillment_jobs SET last_attempt_at=now()-interval '25 hours' WHERE store_order_id=$1",[p.order]);
  expect(await cancellationTick()).toMatchObject({created:1});
  expect(await cancellation(p.order)).toMatchObject({state:'refunded',source:'unfulfillable'});
  const m=await mails(p.order);
  expect(m.map(x=>x.kind)).toEqual(['order_cancel:unfulfillable']);expect(m[0].body).toContain('zabrakło tego towaru');expect(m[0].subject).toContain('zwrot pieniędzy');
  // Zamknięte u dostawcy bez wysyłki (np. nieopłacone w 2 h) — też po 24 h.
  const closed=await paid({ae:'8200000000000003',aeStatus:'CLOSED',job:'succeeded'});
  await baza().query("UPDATE store_orders SET aliexpress_status_updated_at=now()-interval '25 hours' WHERE id=$1",[closed.order]);
  expect(await cancellationTick()).toMatchObject({created:1});
  expect(await cancellation(closed.order)).toMatchObject({state:'refunded',source:'unfulfillable'});
  const items=await attentionItems();
  // Zwrot poszedł sam, a klient dostał maila — nic nie czeka na człowieka.
  expect(items.find(i=>i.key===`cancel:${p.order}`)).toBeUndefined();
  expect(items.find(i=>i.key===`ae:${closed.order}:cancelled`)).toBeUndefined();
  const d=await paid();await baza().query("UPDATE store_orders SET status='disputed' WHERE id=$1",[d.order]);
  expect((await requestCancellation(d.order,'customer_link'))?.state).toBe('failed');expect(refunds).toHaveLength(2);
  expect((await attentionItems()).find(i=>i.key===`cancel:${d.order}`)).toMatchObject({severity:'urgent',title:'Anulowanie wymaga człowieka'});
 });

 it('prośba o anulowanie w mailu klienta: model ocenia tylko wiadomości od klientów z zamówieniem; pytanie bez decyzji nic nie anuluje',async()=>{
  vi.stubEnv('SRODOWISKO_URL','https://env.fixture.test');vi.stubEnv('SRODOWISKO_API_KEY','env-key');
  const p=await paid(),other=await paid();
  await baza().query("UPDATE store_orders SET customer_email='jan@example.test' WHERE id=$1",[other.order]);
  const insert=(sender:string,body:string)=>baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,body,state,created_at) VALUES($1,$2,'in',$3,'kontakt@tupik.test','Zamówienie',$4,'received',now()+interval '1 second')",[randomUUID(),build,sender,body]);
  await insert('anna@example.test','Dzień dobry, proszę anulować moje zamówienie, pomyliłam się.');
  await insert('jan@example.test','Czy mogę jeszcze anulować zamówienie?');
  await insert('obcy@example.test','Oferujemy pozycjonowanie');
  const asked:any[]=[];
  const ask=(async(t:any)=>{asked.push(t);return {dane:/proszę anulować/.test(t.prompt)?{anuluj:true,numer:null,powod:'Klientka prosi o anulowanie'}:{anuluj:false,numer:null,powod:'Pytanie bez decyzji'}};}) as any;
  expect(await cancelMailTick(ask)).toMatchObject({checked:2,cancelled:1});
  expect(asked).toHaveLength(2);expect(asked[0].prompt).toMatch(/- TPK-\S+: /);
  expect(await cancellation(p.order)).toMatchObject({state:'refunded',source:'customer_mail'});
  expect(await cancellation(other.order)).toBeUndefined();
  expect(await cancelMailTick(ask)).toMatchObject({checked:0});
 });

 it('potwierdzenie ma link „Anuluj zamówienie”, a teksty anulowania są w każdym języku maili zamówień',()=>{
  const c:EmailContext={orderNumber:'TPK-1',storeName:'Tupik',storeUrl:'https://tupik.test/',logoUrl:null,productImageUrl:null,customerName:'Anna',productName:'Gąbki',quantity:2,unitAmount:2299,totalAmount:4598,currency:'pln',
   shippingAddress:null,cancelUrl:'https://tupik.test/cancel/tok'};
  const mail=confirmationEmail(c);
  expect(mail.html).toContain('href="https://tupik.test/cancel/tok"');expect(mail.text).toContain('Anuluj zamówienie: https://tupik.test/cancel/tok');
  expect(confirmationEmail({...c,cancelUrl:null}).html).not.toContain('/cancel/');
  for(const lang of ['de','cs','hu','ro','sk','en','fr','es','it','pt','nl','da','sv','nb','fi','et','lv','lt','hr','sl'])expect(emailStrings(lang)&&CANCEL_LANGUAGES.includes(lang)).toBe(true);
  expect(cancelStrings('de-DE').button).toBe('Bestellung stornieren');expect(cancelStrings(null).button).toBe('Anuluj zamówienie');
 });
});
