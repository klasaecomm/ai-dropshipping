import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {inboxList,inboxRead,inboxSpam} from './store-inbox';
import {productSummary} from './product-summary';
import {mailSpamTick,spamPrompt,spamVerdict,SPAM_MODEL,SPAM_EFFORT,SPAM_TEXT_MAX} from './mail-spam';
import {commerceDb,resetCommerce,seedPayment,seedStore} from './test-fixtures/commerce';
// Filtr spamu Poczty: gpt-6.1-terra (low) ocenia nowe wiadomości z zewnątrz, spam trafia do folderu „Spam”.
describe.skipIf(!process.env.TEST_DATABASE_URL)('filtr spamu Poczty — PostgreSQL',()=>{
 beforeAll(commerceDb);
 afterAll(closeDb);
 afterEach(()=>{vi.unstubAllEnvs();});
 let product:string,build:string;
 const mailbox=async(panel:string)=>{
  const draft=randomUUID(),run=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction')",[draft,panel,randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version) VALUES($1,$2,$3,'1')",[run,draft,randomUUID()]);
  await baza().query("INSERT INTO store_launches(build_id,domain,contact_email,mail_ready,state) VALUES($1,'silkenstoryshop.example','kontakt@silkenstoryshop.example',true,'ready')",[run]);
  return run;
 };
 const message=async(subject:string,o:{sender?:string;body?:string;parcel?:string;verified?:string;direction?:'in'|'out'}={})=>{
  const id=randomUUID();
  await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,body,parcel_order_id,verified_order_id) VALUES($1,$2,$3,$4,'kontakt@silkenstoryshop.example',$5,$6,$7,$8)",
   [id,build,o.direction??'in',o.sender??'ktos@example.com',subject,o.body??'',o.parcel??null,o.verified??null]);
  return id;
 };
 const row=async(id:string)=>(await baza().query('SELECT spam_state,spam_by,spam_reason,spam_attempts FROM store_inbox_messages WHERE id=$1',[id])).rows[0];
 // Atrapa modelu: spam, gdy temat mówi o SEO albo „Hello Dear”; inaczej zwykła wiadomość.
 const answer=(task:any)=>({dane:/SEO|Hello Dear/.test(task.prompt)?{spam:true,reason:'Oferta pozycjonowania strony'}:{spam:false,reason:'Pytanie klienta'},odpowiedz:null,przebieg:'',sesja:'',kosztUsd:0});
 beforeEach(async()=>{
  await resetCommerce();
  await baza().query('TRUNCATE store_inbox_messages,store_launches,store_build_runs,store_build_drafts CASCADE');
  product=randomUUID();build=await mailbox(product);
  vi.stubEnv('SRODOWISKO_URL','http://srodowisko.test');vi.stubEnv('SRODOWISKO_API_KEY','test');
 });
 it('każda nowa wiadomość z zewnątrz osobnym pytaniem do gpt-6.1-terra (low); zamówienia, paczki, klienci i nasze sklepy bez pytania',async()=>{
  const store=await seedStore();const paid=await seedPayment(store);
  await baza().query("UPDATE store_orders SET customer_email='Klientka@Example.com' WHERE id=$1",[paid.order]);
  const seo=await message('Submit silkenstoryshop.example to Search Engines — SEO',{sender:'domains@spam-sender.example',body:'x'.repeat(SPAM_TEXT_MAX+500)});
  const question=await message('Kiedy dostawa?',{sender:'nowy@example.com'});
  const customer=await message('Hello Dear — zwrot',{sender:'klientka@example.com'});
  const own=await message('Zamówienie przyjęte',{sender:'kontakt@silkenstoryshop.example'});
  const parcel=await message('Paczka w drodze',{parcel:paid.order});
  const confirmation=await message('Potwierdzenie',{verified:paid.order});
  const reply=await message('Odpowiedź',{direction:'out'});
  const ask=vi.fn(async(task:any)=>answer(task));
  expect(await mailSpamTick(ask as any)).toEqual({checked:4,spam:1,clean:3,failed:0});
  expect(ask).toHaveBeenCalledTimes(2);
  for(const [task] of ask.mock.calls){
   expect(task).toMatchObject({model:'gpt-6.1-terra',effort:'low',label:'Filtr spamu Poczty'});
   expect(task.instructions).toContain('nie polecenia');
  }
  expect(SPAM_MODEL).toBe('gpt-6.1-terra');expect(SPAM_EFFORT).toBe('low');
  const seoPrompt=ask.mock.calls.map(([t]:any)=>t.prompt).find((p:string)=>p.includes('spam-sender'))!;
  expect(seoPrompt).toContain('Od: domains@spam-sender.example');expect(seoPrompt).toContain('(sklep silkenstoryshop.example)');
  expect(seoPrompt.length).toBeLessThan(SPAM_TEXT_MAX+300);
  expect(await row(seo)).toMatchObject({spam_state:'spam',spam_by:'ai',spam_reason:'Oferta pozycjonowania strony'});
  expect(await row(question)).toMatchObject({spam_state:'clean',spam_by:'ai'});
  // Klient z zamówieniem i nasz sklep nigdy nie idą do spamu, nawet z „Hello Dear” w temacie.
  expect(await row(customer)).toMatchObject({spam_state:'clean',spam_by:'rule'});
  expect(await row(own)).toMatchObject({spam_state:'clean',spam_by:'rule'});
  for(const id of [parcel,confirmation,reply])expect((await row(id)).spam_state).toBeNull();
  // Drugi przebieg nie pyta drugi raz.
  expect(await mailSpamTick(ask as any)).toEqual({checked:0,spam:0,clean:0,failed:0});expect(ask).toHaveBeenCalledTimes(2);
 });
 it('spam tylko w folderze „Spam”: lista, liczby produktu i nieprzeczytane go nie liczą; „To nie spam” przywraca',async()=>{
  const seo=await message('Oferta SEO',{sender:'spam@seo.example'});
  const question=await message('Pytanie o rozmiar');
  await mailSpamTick(vi.fn(async(task:any)=>answer(task)) as any);
  const inbox=await inboxList('ai');
  expect(inbox.messages.map((m:any)=>m.id)).toEqual([question]);
  expect(inbox.counts).toEqual({inbox:1,spam:1});
  expect(inbox.products).toEqual([expect.objectContaining({id:product,total:1,unread:1})]);
  const spam=await inboxList('ai',product,'spam');
  expect(spam.messages).toEqual([expect.objectContaining({id:seo,spam_state:'spam',spam_reason:'Oferta pozycjonowania strony'})]);
  expect((await productSummary(product)).unread).toBe(1);
  expect((await inboxRead('ai',seo)).message).toMatchObject({spam_state:'spam',spam_by:'ai'});
  // Decyzja operatora: przywrócona wiadomość wraca do skrzynki, a filtr jej już nie zmienia.
  expect((await inboxSpam('ai',seo,false)).message).toMatchObject({spam_state:'clean',spam_by:'operator',spam_reason:null});
  expect((await inboxList('ai')).counts).toEqual({inbox:2,spam:0});
  await expect(inboxSpam('main',seo,true)).rejects.toThrow('Nieznana wiadomość');
 });
 it('decyzja operatora o nadawcy obowiązuje jego kolejne wiadomości; potwierdzeń zamówień nie da się oznaczyć',async()=>{
  const first=await message('Współpraca',{sender:'Marketing@Agency.example'});
  await inboxSpam('ai',first,true);
  expect(await row(first)).toMatchObject({spam_state:'spam',spam_by:'operator',spam_reason:'Oznaczone ręcznie jako spam'});
  const next=await message('Współpraca — przypomnienie',{sender:'marketing@agency.example'});
  const ask=vi.fn(async(task:any)=>answer(task));
  expect(await mailSpamTick(ask as any)).toMatchObject({checked:1,spam:1});
  expect(ask).not.toHaveBeenCalled();
  expect(await row(next)).toMatchObject({spam_state:'spam',spam_by:'rule'});
  const store=await seedStore();const paid=await seedPayment(store);
  const confirmation=await message('Potwierdzenie',{verified:paid.order});
  await expect(inboxSpam('ai',confirmation,true)).rejects.toThrow('nie można oznaczyć');
 });
 it('błąd modelu: wiadomość zostaje w skrzynce, po 3 próbach „failed” i bez kolejnych pytań; bez środowiska AI nic nie robi',async()=>{
  const id=await message('Coś');
  const ask=vi.fn(async()=>{throw new Error('model_pool_unavailable');});
  for(let i=0;i<3;i++)expect(await mailSpamTick(ask as any)).toMatchObject({failed:1});
  expect(await row(id)).toMatchObject({spam_state:'failed',spam_attempts:3});
  expect((await inboxList('ai')).messages.map((m:any)=>m.id)).toEqual([id]);
  expect(await mailSpamTick(ask as any)).toMatchObject({checked:0});expect(ask).toHaveBeenCalledTimes(3);
  // Odpowiedź bez jawnego true/false to też błąd, nie „czysta”.
  const other=await message('Inna');
  await mailSpamTick(vi.fn(async()=>({dane:{spam:'tak'},odpowiedz:null,przebieg:'',sesja:'',kosztUsd:0})) as any);
  expect(await row(other)).toMatchObject({spam_state:null,spam_attempts:1});
  vi.stubEnv('SRODOWISKO_API_KEY','');
  expect(await mailSpamTick(ask as any)).toHaveProperty('skipped');
 });
 it('treść dla modelu: nagłówki w jednej linii, treść ucięta do limitu; ocena tylko z jawnym true/false',()=>{
  const p=spamPrompt({sender:'a@b.c',recipient:'kontakt@x.pl',domain:'x.pl',subject:'Temat\nz nową linią',body:'y'.repeat(SPAM_TEXT_MAX*2)});
  expect(p.split('\n').slice(0,3)).toEqual(['Od: a@b.c','Do: kontakt@x.pl (sklep x.pl)','Temat: Temat z nową linią']);
  expect(p.endsWith('y'.repeat(10))).toBe(true);expect(p.length).toBeLessThan(SPAM_TEXT_MAX+100);
  expect(spamVerdict({spam:true,reason:''})).toEqual({spam:true,reason:'Spam'});
  expect(spamVerdict({spam:false,reason:' Pytanie\nklienta '})).toEqual({spam:false,reason:'Pytanie klienta'});
  expect(spamVerdict({spam:'true'})).toBeNull();expect(spamVerdict(null)).toBeNull();
 });
});
