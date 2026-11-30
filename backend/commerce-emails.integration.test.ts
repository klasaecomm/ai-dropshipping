import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHmac,randomUUID} from 'node:crypto';
import {cp,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {baza,closeDb} from './db';
import {deliverOrderEmail,sendViaResend,sendOrderEmails,verifyReceipt,confirmNotSent,resendReceiptReader,replyToFor,type EmailCandidate,type Receipt} from './commerce-emails';
import {commerceApi} from './commerce-routes';
import {verifiedOrder} from './store-inbox';
import {commerceDb,resetCommerce,one,seedStore,seedPayment,commerceEnv,routeFetch,type Store} from './test-fixtures/commerce';
// Port delivery.integration.test.ts i store-order-email-status/commerce.integration.test.ts + poprawka 3 (Reply-To sklepu).
describe.skipIf(!process.env.TEST_DATABASE_URL)('maile zamówień — PostgreSQL i atrapa Resend',()=>{
 let store:Store,now=new Date('2026-09-10T12:00:00Z'),mode:'ok'|'lost'|'malformed'|'rejected'='ok';
 let calls:{key:string;body:string;auth:string}[]=[];const accepted=new Map<string,{id:string;body:string}>();
 let receipt:Receipt,httpStatus=200,methods:string[]=[];
 // Atrapa Resend: idempotencja po kluczu (inna treść z tym samym kluczem = 409), „lost” = przyjęte, ale odpowiedź zgubiona.
 const resend=routeFetch({'https://api.resend.com/emails':c=>{
  if(c.method==='GET'){methods.push('GET');return Response.json(receipt,{status:httpStatus});}
  const key=c.headers['idempotency-key']??'';calls.push({key,body:c.body!,auth:c.headers.authorization});
  if(mode==='rejected')return Response.json({name:'validation_error',message:'Sensitive email data'},{status:422});
  if(mode==='malformed')return Response.json({});
  const previous=accepted.get(key);if(previous&&previous.body!==c.body)return Response.json({name:'invalid_idempotent_request'},{status:409});
  const r=previous??{id:randomUUID(),body:c.body!};accepted.set(key,r);
  if(mode==='lost'){mode='ok';throw Error('socket hang up');}
  return Response.json({id:r.id});
 }});
 const send=(payload:EmailCandidate['payload'],key:string)=>sendViaResend(payload,key,'local-test-key',resend.fetch);
 const clock=()=>now,advance=(minutes=2)=>{now=new Date(now.getTime()+minutes*60_000);};
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();commerceEnv(vi);vi.stubEnv('TRANSACTIONAL_EMAIL_REPLY_TO','kontakt@bubloshop.example');
  store=await seedStore();mode='ok';calls=[];accepted.clear();methods=[];httpStatus=200;now=new Date('2026-09-10T12:00:00Z');
  await baza().query('DROP TRIGGER IF EXISTS reject_order ON store_orders;DROP TRIGGER IF EXISTS reject_receipt ON store_order_email_deliveries;DROP TRIGGER IF EXISTS reject_decision ON store_order_email_decisions');
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await baza().query(`DROP FUNCTION IF EXISTS commerce_test_reject_order() CASCADE;DROP FUNCTION IF EXISTS commerce_test_reject_receipt() CASCADE;DROP FUNCTION IF EXISTS commerce_test_reject_decision() CASCADE`);await closeDb();});
 async function candidate(kind:EmailCandidate['kind']='confirmation',s:Store=store):Promise<EmailCandidate>{
  const p=await seedPayment(s,{paidAt:now.toISOString()});
  await baza().query("UPDATE store_orders SET customer_email='buyer@example.test',tracking_number=$2,tracking_updated_at=$3 WHERE id=$1",[p.order,kind==='tracking'?'TEST-TRACK':null,now]);
  return {orderId:p.order,kind,customerEmail:'buyer@example.test',trackingNumber:kind==='tracking'?'TEST-TRACK':null,payload:{from:'Sklep <orders@example.test>',to:['buyer@example.test'],subject:'Test',html:'<p>Test</p>'}};
 }
 const state=async(id:string)=>({o:await one('SELECT * FROM store_orders WHERE id=$1',[id]),d:await one('SELECT * FROM store_order_email_deliveries WHERE store_order_id=$1',[id]),decisions:(await baza().query('SELECT * FROM store_order_email_decisions WHERE store_order_id=$1',[id])).rows});
 const worker=async(limit=20)=>{vi.stubGlobal('fetch',resend.fetch);return sendOrderEmails({limit});};
 const triggers=async()=>baza().query(`CREATE OR REPLACE FUNCTION commerce_test_reject_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.confirmation_email_sent_at IS NOT NULL THEN RAISE EXCEPTION 'TEST_ORDER_WRITE_FAILED'; END IF; RETURN NEW; END $$;
  CREATE OR REPLACE FUNCTION commerce_test_reject_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.provider_message_id IS NOT NULL THEN RAISE EXCEPTION 'TEST_RECEIPT_WRITE_FAILED'; END IF; RETURN NEW; END $$;
  CREATE OR REPLACE FUNCTION commerce_test_reject_decision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_AUDIT_WRITE_FAILED'; END $$;`);
 it('wysyła prawdziwą wiadomość workera z tożsamością sklepu z kreatora i podpisanym dowodem zamówienia',async()=>{
  const build=randomUUID(),builder=await seedStore({contact_email:'kontakt@bublo.test',mail_domain_verified:true,autonomous_build_id:build,live_url:null,brand:'wandrell'});
  const c=await candidate('confirmation',builder);const r=await worker();expect(r).toMatchObject({sent:1,failed:0});
  const payload=JSON.parse(calls[0].body);
  // Nadawca podpisany marką sklepu, adres z jego domeny.
  expect(payload).toMatchObject({from:'wandrell <kontakt@bublo.test>',reply_to:'kontakt@bublo.test',to:['buyer@example.test'],subject:expect.stringMatching(/^wandrell — Zamówienie WND-[0-9A-F]{8} przyjęte$/)});
  expect(payload.headers['X-Store-Order-ID']).toBe(c.orderId);
  expect(payload.headers['X-Store-Receipt']).toBe(createHmac('sha256',process.env.STORE_BUILDER_SERVICE_KEY!).update(`store-mail:${build}:${c.orderId}:confirmation`).digest('hex'));
  // Skrzynka sklepu weryfikuje dowód tym samym kluczem i ma treść tekstową do odbioru.
  expect(verifiedOrder(payload.headers,build)).toBe(c.orderId);
  expect(payload.text).toContain('Dziękujemy za zamówienie');expect(payload.text).toContain('Razem: 10,00');
  expect(calls[0].auth).toBe('Bearer re_store_fixture');
 });
 it('zakup w odbiorze (sklep testowy bez live_url) linkuje regulamin i zwroty pod docelowym adresem sklepu',async()=>{
  const run=async()=>{
   const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),randomUUID(),randomUUID()])).rows[0].id;
   return (await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status) VALUES($1,$2,$3,'v','full','reviewing') RETURNING id",[randomUUID(),draft,randomUUID()])).rows[0].id as string;
  };
  const pl=await run(),de=await run();
  await baza().query("INSERT INTO store_launches(build_id,state,domain) VALUES($1,'ready','wandrell.test')",[pl]);
  await baza().query("INSERT INTO store_market_routes(build_id,domain,path,owner_build_id) VALUES($1,'wandrell.test','de-de',$2)",[de,pl]);
  await candidate('confirmation',await seedStore({autonomous_build_id:pl,live_url:null,brand:'wandrell'}));
  await candidate('confirmation',await seedStore({autonomous_build_id:de,live_url:null,brand:'wandrell'}));
  expect(await worker()).toMatchObject({sent:2,failed:0});
  const texts=calls.map(c=>JSON.parse(c.body).text as string);
  expect(texts.filter(t=>t.includes('Regulamin: https://wandrell.test/regulamin.html')&&t.includes('Zwroty i reklamacje: https://wandrell.test/returns.html'))).toHaveLength(1);
  expect(texts.filter(t=>t.includes('https://wandrell.test/de-de/regulamin.html')&&t.includes('https://wandrell.test/de-de/returns.html'))).toHaveLength(1);
 });
 it('wygląd maila z wersji sklepu: logo, zdjęcie i kolor z kandydata przed publikacją, z adresu sklepu po publikacji',async()=>{
  // Sklep z AI nie ma logo ani miniatury w katalogu — mail bierze je z plików tej wersji sklepu, którą widział kupujący.
  const dir=await mkdtemp(path.join(tmpdir(),'mail-look-'));vi.stubEnv('ASSET_DIR',dir);
  // Marka produktu z AI: kolor główny z sesji marki ma pierwszeństwo przed theme-color sklepu.
  const product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[product,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'P',$2,$2,$2,'https://e.example','',30,'wandrell','{}','P','R','R','N')",[product,'e.example/'+product,800000+Math.floor(Math.random()*90000)]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','test','test','{}','completed',$3,now())",[randomUUID(),product,{name:'wandrell',palette:{primary:'#F06B22',secondary:'#F5BE99'}}]);
  const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),product,randomUUID()])).rows[0].id;
  const build=(await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,candidate_hash,candidate_url) VALUES($1,$2,$3,'v','full','reviewing','a1','https://shops.test/s/x/a1/') RETURNING id",[randomUUID(),draft,randomUUID()])).rows[0].id as string;
  const files=path.join(dir,'store-builds',build,'a1');await mkdir(path.join(files,'assets'),{recursive:true});
  await writeFile(path.join(files,'index.html'),'<html><head><meta name="theme-color" content="#F5BE99"><meta property="og:image" content="assets/og.jpg"></head><body><img src="assets/logo-word.png" width="777" height="129" alt="wandrell"></body></html>');
  await writeFile(path.join(files,'assets/og.jpg'),'jpg');await writeFile(path.join(files,'assets/logo-word.png'),'png');
  const s=await seedStore({autonomous_build_id:build,live_url:null,brand:'wandrell'});
  await candidate('confirmation',s);expect(await worker()).toMatchObject({sent:1,failed:0});
  const html=JSON.parse(calls[0].body).html as string;
  expect(html).toContain('src="https://shops.test/s/x/a1/assets/logo-word.png" alt="wandrell" width="193" height="32"');
  expect(html).toContain('src="https://shops.test/s/x/a1/assets/og.jpg"');expect(html).toContain('background-color:#f06b22');expect(html).not.toContain('#f5be99');
  expect(html).toContain('@media (prefers-color-scheme:dark)');
  // Po publikacji ta sama budowa: pliki opublikowanej wersji pod adresem sklepu.
  await mkdir(path.join(dir,'store-builds',build,'b2'),{recursive:true});await cp(files,path.join(dir,'store-builds',build,'b2'),{recursive:true});
  await baza().query("UPDATE store_build_runs SET published_hash='b2' WHERE id=$1",[build]);await baza().query("UPDATE stores SET live_url='https://wandrell.test/' WHERE id=$1",[s.storeId]);
  calls=[];await candidate('confirmation',s);await worker();
  expect(JSON.parse(calls[0].body).html).toContain('src="https://wandrell.test/assets/logo-word.png"');
  // Brak plików wersji nie zatrzymuje maila: zostaje nazwa sklepu zamiast logo.
  await rm(dir,{recursive:true,force:true});calls=[];await candidate('confirmation',s);expect(await worker()).toMatchObject({sent:1,failed:0});
  expect(JSON.parse(calls[0].body).html).not.toContain('<img class="logo"');
 });
 it('kolor maila: paleta marki sklepu, potem zatwierdzona marka; nowsza propozycja w edytorze nie zmienia maili sklepu; temat z marką',async()=>{
  const product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[product,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'P',$2,$2,$2,'https://e.example','',30,'konkurent','{}','P','R','R','N')",[product,'e.example/'+product,800000+Math.floor(Math.random()*90000)]);
  const brand=(primary:string,status:string,at:string,approval?:string)=>baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,created_at) VALUES($1,$2,'brand','test','test','{}',$3,$4,now(),$5)",
   [randomUUID(),product,status,{name:'Ruvia',palette:{primary},...(approval?{approval:{status:approval}}:{})},at]);
  await brand('#285943','completed','2026-10-01T10:00:00Z');// marka sprzed zatwierdzania (bez approval) — liczy się jak zatwierdzona
  await brand('#0F6B68','completed','2026-10-07T10:00:00Z','approved');
  await brand('#FF0000','completed','2026-10-30T10:00:00Z','pending');// nowa propozycja w edytorze marki, niezatwierdzona
  await brand('#00FF00','failed','2026-10-30T11:00:00Z');// nieudana sesja nie jest marką
  const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),product,randomUUID()])).rows[0].id;
  const offer={delivery:{country:'PL',service:'CAINIAO_STANDARD',min_days:8,max_days:17,estimated:'8-17day',checked_at:'2026-10-29T22:13:42Z'},delivery_promise:{max_days:17,text:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni',basis:'selected_offer'}};
  const build=(await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,offer) VALUES($1,$2,$3,'v','full','reviewing',$4) RETURNING id",[randomUUID(),draft,randomUUID(),offer])).rows[0].id as string;
  const s=await seedStore({autonomous_build_id:build,live_url:'https://ruviashower.example/',brand:'Ruvia'});
  const sent=async()=>{calls=[];await candidate('confirmation',s);expect(await worker()).toMatchObject({sent:1,failed:0});return JSON.parse(calls[0].body);};
  // Sklep bez palety w commerce_brands: najnowsza ZATWIERDZONA marka produktu, nie nowsza propozycja ani nieudana sesja.
  const first=await sent();
  expect(first.html).toContain('background-color:#0f6b68');expect(first.html).not.toMatch(/#ff0000|#00ff00/);
  expect(first.subject).toMatch(/^Ruvia — Zamówienie RVU-[0-9A-F]{8} przyjęte$/);
  // Paleta marki sklepu (migawka z budowy) ma pierwszeństwo przed marką produktu.
  await baza().query('UPDATE commerce_brands SET palette=$2 WHERE id=$1',[s.brandId,{primary:'#12343B',accent:'#F2B880'}]);
  expect((await sent()).html).toContain('background-color:#12343b');
  // Nieprawidłowy kolor w palecie sklepu nie daje neutralnego grafitu, tylko następne źródło.
  await baza().query('UPDATE commerce_brands SET palette=$2 WHERE id=$1',[s.brandId,{primary:'teal'}]);
  expect((await sent()).html).toContain('background-color:#0f6b68');
  // Dopiero zatwierdzenie nowej wersji zmienia kolor maili sklepu bez własnej palety.
  await baza().query('UPDATE commerce_brands SET palette=$2 WHERE id=$1',[s.brandId,{}]);
  await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{approval}','{\"status\":\"approved\"}') WHERE product_id=$1 AND result->'palette'->>'primary'='#FF0000'",[product]);
  expect((await sent()).html).toContain('background-color:#ff0000');
  // Bieżąca oferta nie jest terminem opłaconego zamówienia (zamówienie bez migawki i szacunku z kasy): mail nie podaje terminu.
  const last=await sent();expect(`${last.text}${last.html}`).not.toMatch(/dostawa do \d+ dni/);expect(last.text).toContain('Numer przesyłki wyślemy osobnym mailem, gdy paczka ruszy.');
 });
 it('termin z chwili zakupu: migawka zamówienia, późniejsza zmiana oferty jej nie zmienia; stare zamówienia z szacunku kasy, bez wymyślonych 14 dni',async()=>{
  const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),randomUUID(),randomUUID()])).rows[0].id;
  const long={max_days:17,text:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni',basis:'selected_offer'};
  const build=(await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,offer) VALUES($1,$2,$3,'v','full','ready',$4) RETURNING id",[randomUUID(),draft,randomUUID(),{delivery:{country:'PL',service:'CAINIAO_STANDARD',min_days:8,max_days:17},delivery_promise:long}])).rows[0].id as string;
  const s=await seedStore({autonomous_build_id:build,live_url:'https://ruviashower.example/',brand:'Ruvia'});
  const mail=async(metadata:Record<string,string>)=>{const c=await candidate('confirmation',s);await baza().query('UPDATE store_orders SET metadata=$2 WHERE id=$1',[c.orderId,metadata]);calls=[];expect(await worker()).toMatchObject({sent:1,failed:0});const m=JSON.parse(calls[0].body);return `${m.text}\n${m.html}`;};
  // Zakup przy terminie 17 dni, potem oferta zmienia termin (np. potwierdzenie operatorki „do 14 dni”): mail podaje kupiony termin.
  const bought={delivery_days:'8-17',delivery_promise:long.text};
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(offer,'{delivery_promise}',$2) WHERE id=$1",[build,{max_days:14,text:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni',basis:'operator'}]);
  const snap=await mail(bought);expect(snap).toContain('Wysyłka w 1 dzień roboczy, dostawa do 17 dni.');expect(snap).not.toContain('dostawa do 14 dni');
  // I odwrotnie: kupione „do 14 dni” zostaje, gdy oferta ma dziś dłuższy termin.
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(offer,'{delivery_promise}',$2) WHERE id=$1",[build,long]);
  expect(await mail({delivery_days:'8-13',delivery_promise:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni'})).toContain('Wysyłka w 1 dzień roboczy, dostawa do 14 dni.');
  // Zamówienie sprzed migawki: znany dłuższy szacunek z kasy daje jego termin, nie „do 14 dni”; szacunek w 14 dniach — stała zasada.
  const old=await mail({delivery_days:'8-17'});expect(old).toContain('Wysyłka w 1 dzień roboczy, dostawa do 17 dni.');expect(old).not.toContain('dostawa do 14 dni');
  expect(await mail({delivery_days:'8-13'})).toContain('Wysyłka w 1 dzień roboczy, dostawa do 14 dni.');
  // Bez migawki i szacunku termin jest nieznany: mail go nie podaje (zamiast stałej zasady albo bieżącej oferty).
  expect(await mail({})).not.toMatch(/dostawa do \d+ dni/);
 });
 it('dyspozycja sprzed zmiany tematu idzie z zamrożoną treścią — bez przepisywania historii',async()=>{
  const c=await candidate(),old={from:'"Bublo Shop" <bubloshop@mail.fixture.test>',to:['buyer@example.test'],subject:'Zamówienie BBL-0LD00000 przyjęte',html:'<p>stara treść</p>'};
  await baza().query("INSERT INTO store_order_email_deliveries(store_order_id,kind,payload,recipient_email,status,attempt_count,first_attempt_at,next_retry_at) VALUES($1,'confirmation',$2::jsonb,'buyer@example.test','retry',1,now(),now()-interval '1 minute')",[c.orderId,JSON.stringify(old)]);
  expect(await worker()).toMatchObject({sent:1,failed:0});
  expect(JSON.parse(calls[0].body)).toMatchObject({subject:'Zamówienie BBL-0LD00000 przyjęte',html:'<p>stara treść</p>'});
  expect((await state(c.orderId)).d.payload.subject).toBe('Zamówienie BBL-0LD00000 przyjęte');
 });
 it('poprawka 3: Reply-To jest sklepu — globalny adres bubloshop tylko dla bubloshop.example',async()=>{
  const other=await seedStore({live_url:'https://www.inny-sklep.example',brand:'Inny Sklep'});
  const bublo=await candidate(),stranger=await candidate('confirmation',other);await worker();
  const sent=Object.fromEntries(calls.map(c=>{const p=JSON.parse(c.body);return [p.subject,p];}));
  const byOrder=(id:string)=>Object.values(sent).find((p:any)=>p.html.includes(id.replace(/-/g,'').slice(0,8).toUpperCase())) as any;
  expect(byOrder(bublo.orderId)).toMatchObject({reply_to:'kontakt@bubloshop.example',from:'"Bublo Shop" <bubloshop@mail.fixture.test>'});
  expect(byOrder(stranger.orderId).reply_to).toBeUndefined();expect(byOrder(stranger.orderId).from).toBe('"Inny Sklep" <inny-sklep@mail.fixture.test>');
  expect(replyToFor({contact_email:'kontakt@inny.example',live_url:'https://inny.example'})).toBe('kontakt@inny.example');
  expect(replyToFor({live_url:'https://www.bubloshop.example/'})).toBe('kontakt@bubloshop.example');
  expect(replyToFor({live_url:null})).toBeUndefined();
 });
 it('współbieżne crony i kolejne uruchomienie wysyłają jeden mail',async()=>{
  const c=await candidate();const results=await Promise.all(Array.from({length:8},()=>deliverOrderEmail(baza(),c,send,clock)));
  expect(results.filter(r=>r.status==='sent')).toHaveLength(1);expect(calls).toHaveLength(1);expect(accepted.size).toBe(1);
  expect((await state(c.orderId)).o.confirmation_email_sent_at).toBeInstanceOf(Date);expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('already_sent');expect(calls).toHaveLength(1);
 });
 it('utracona odpowiedź po przyjęciu maila ponawia ten sam klucz i zamrożoną treść',async()=>{
  const c=await candidate();mode='lost';await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow();
  expect(accepted.size).toBe(1);expect((await state(c.orderId)).o.confirmation_email_sent_at).toBeNull();
  advance();c.payload.subject='Zmieniony szablon';expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('sent');
  expect(calls).toHaveLength(2);expect(calls[0]).toEqual(calls[1]);expect(accepted.size).toBe(1);
 });
 it('błąd zapisu znacznika nie ogłasza sukcesu; następna próba domyka zapis bez HTTP',async()=>{
  const c=await candidate();await triggers();await baza().query('CREATE TRIGGER reject_order BEFORE UPDATE ON store_orders FOR EACH ROW EXECUTE FUNCTION commerce_test_reject_order()');
  await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow('TEST_ORDER_WRITE_FAILED');
  const failed=await state(c.orderId);expect(failed.o.confirmation_email_sent_at).toBeNull();expect(failed.d.status).toBe('retry');expect(failed.d.provider_message_id).toBeTruthy();
  await baza().query('DROP TRIGGER reject_order ON store_orders');advance(24*60);
  expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('sent');expect(calls).toHaveLength(1);expect((await state(c.orderId)).o.last_email_error).toBeNull();
 });
 it('błąd zapisu potwierdzenia dostawcy ponawia idempotentnie, bez drugiej wiadomości',async()=>{
  const c=await candidate();await triggers();await baza().query('CREATE TRIGGER reject_receipt BEFORE UPDATE ON store_order_email_deliveries FOR EACH ROW EXECUTE FUNCTION commerce_test_reject_receipt()');
  await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow('TEST_RECEIPT_WRITE_FAILED');expect((await state(c.orderId)).d.provider_message_id).toBeNull();
  await baza().query('DROP TRIGGER reject_receipt ON store_order_email_deliveries');advance();
  expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('sent');expect(calls[0]).toEqual(calls[1]);expect(accepted.size).toBe(1);
 });
 it('po wygaśnięciu klucza nie ryzykuje duplikatu i zachowuje powód do weryfikacji',async()=>{
  const c=await candidate();mode='lost';await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow();advance(23*60);
  expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('uncertain');expect((await state(c.orderId)).o.last_email_error).toContain('Sprawdź wiadomość w Resend');expect(calls).toHaveLength(1);
 });
 it.each(['recipient','tracking'])('zmiana %s po niepotwierdzonej próbie wymaga weryfikacji',async field=>{
  const c=await candidate('tracking');mode='lost';await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow();advance();
  if(field==='recipient'){c.customerEmail='changed@example.test';await baza().query('UPDATE store_orders SET customer_email=$2 WHERE id=$1',[c.orderId,c.customerEmail]);}
  else{c.trackingNumber='OTHER-TRACK';await baza().query('UPDATE store_orders SET tracking_number=$2 WHERE id=$1',[c.orderId,c.trackingNumber]);}
  expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('uncertain');expect(calls).toHaveLength(1);
 });
 it.each(['malformed','rejected'] as const)('odpowiedź %s nie oznacza wysłania',async response=>{
  const c=await candidate();mode=response;await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow(response==='malformed'?'identyfikatora':'422: validation_error');
  expect((await state(c.orderId)).o.confirmation_email_sent_at).toBeNull();expect((await state(c.orderId)).o.last_email_error).not.toContain('Sensitive');expect(accepted.size).toBe(0);
 });
 it('worker przetwarza potwierdzenie i tracking, a drugi przebieg jest pusty',async()=>{
  const c=await candidate('tracking');expect(await worker()).toMatchObject({sent:2,failed:0});expect(await worker()).toMatchObject({sent:0,failed:0});
  expect(calls).toHaveLength(2);expect((await state(c.orderId)).o.tracking_email_sent_at).toBeInstanceOf(Date);
  expect(JSON.parse(calls[1].body)).toMatchObject({subject:expect.stringContaining('jest w drodze'),text:expect.stringContaining('Numer przesyłki: TEST-TRACK')});
 });
 it('worker raportuje failed, gdy zapis po wysyłce zostaje odrzucony',async()=>{
  await candidate();await triggers();await baza().query('CREATE TRIGGER reject_order BEFORE UPDATE ON store_orders FOR EACH ROW EXECUTE FUNCTION commerce_test_reject_order()');
  const result:any=await worker();expect(result).toMatchObject({sent:0,failed:1});expect(result.results[0].error).toContain('TEST_ORDER_WRITE_FAILED');
 });
 it('nieweryfikowalna stara wiadomość nie blokuje kolejki kolejnych zamówień',async()=>{
  const c=await candidate();mode='lost';await expect(deliverOrderEmail(baza(),c,send,clock)).rejects.toThrow();advance(24*60);await deliverOrderEmail(baza(),c,send,clock);
  await candidate();expect(await worker(1)).toMatchObject({sent:1,failed:0});expect(accepted.size).toBe(2);
 });
 it('nie wysyła trackingu nieopłaconego zamówienia ani istniejącego potwierdzenia',async()=>{
  const c=await candidate('tracking');await baza().query('UPDATE store_orders SET paid_at=NULL WHERE id=$1',[c.orderId]);
  expect((await deliverOrderEmail(baza(),c,send,clock)).status).toBe('ineligible');expect(await worker()).toMatchObject({sent:0});
  await baza().query('UPDATE store_orders SET paid_at=now(),confirmation_email_sent_at=now(),tracking_email_sent_at=now() WHERE id=$1',[c.orderId]);
  expect(await worker()).toMatchObject({sent:0});expect(calls).toHaveLength(0);
 });
 it('respektuje brak klucza, brak domeny i niepoprawny limit bez wysyłki',async()=>{
  await candidate();vi.stubEnv('RESEND_API_KEY','');expect(await worker()).toMatchObject({sent:0,skipped:expect.any(String)});
  vi.stubEnv('RESEND_API_KEY','re_fixture');vi.stubEnv('TRANSACTIONAL_EMAIL_DOMAIN','');await expect(worker()).rejects.toThrow('TRANSACTIONAL_EMAIL_DOMAIN');
  vi.stubEnv('TRANSACTIONAL_EMAIL_DOMAIN','mail.fixture.test');for(const limit of [0,1.5,101])await expect(worker(limit)).rejects.toThrow('Limit');
  expect(calls).toHaveLength(0);
 });

 // ── Potwierdzenie stanu przez operatora (store-order-email-status) ──
 const read=resendReceiptReader('local-key',resend.fetch);
 async function uncertain(){
  const c=await candidate(),attempt=new Date(Date.now()-25*3600_000);
  await baza().query("UPDATE store_orders SET last_email_error='Uncertain' WHERE id=$1",[c.orderId]);
  await baza().query("INSERT INTO store_order_email_deliveries(store_order_id,kind,status,payload,recipient_email,first_attempt_at,last_error) VALUES($1,'confirmation','uncertain',$2::jsonb,$3,$4,'Uncertain')",[c.orderId,JSON.stringify(c.payload),c.customerEmail,attempt]);
  receipt={id:randomUUID(),...c.payload,created_at:attempt.toISOString(),last_event:'delivered'};return c;
 }
 const api=(path:string,body?:unknown)=>commerceApi(new Request('https://ai.fixture.test'+path,body===undefined?{}:{method:'POST',body:JSON.stringify(body)})) as Promise<Response>;
 it('weryfikacja rzeczywistego kontraktu Resend zapisuje dowód bez wysyłki HTTP POST',async()=>{
  const c=await uncertain();expect(await verifyReceipt(baza(),c.orderId,c.kind,receipt.id,'test-correlation',read)).toMatchObject({status:'verified',providerEvent:'delivered'});
  const saved=await state(c.orderId);expect(saved.d.status).toBe('sent');expect(saved.o.confirmation_email_sent_at).toBeInstanceOf(Date);expect(saved.o.last_email_error).toBeNull();
  expect(saved.decisions[0].decision).toBe('verified_receipt');expect(methods).toEqual(['GET']);expect(calls).toHaveLength(0);
 });
 it.each(['recipient','subject','html','from','date','id'])('obce potwierdzenie (%s) nie zmienia wiadomości',async field=>{
  const c=await uncertain(),expectedId=receipt.id;
  if(field==='recipient')receipt.to=['other@example.test'];if(field==='subject')receipt.subject='Other';if(field==='html')receipt.html='Other';
  if(field==='from')receipt.from='Other <other@example.test>';if(field==='date')receipt.created_at='2000-01-01T00:00:00Z';if(field==='id')receipt.id=randomUUID();
  await expect(verifyReceipt(baza(),c.orderId,c.kind,expectedId,'test',read)).rejects.toThrow('nie odpowiada');
  const saved=await state(c.orderId);expect(saved.d.status).toBe('uncertain');expect(saved.o.confirmation_email_sent_at).toBeNull();expect(saved.decisions).toHaveLength(0);
 });
 it('błąd dostawcy i aktywna dzierżawa nie tworzą potwierdzenia',async()=>{
  const c=await uncertain();httpStatus=404;await expect(verifyReceipt(baza(),c.orderId,c.kind,receipt.id,'test',read)).rejects.toThrow('HTTP 404');httpStatus=200;
  await baza().query("UPDATE store_order_email_deliveries SET lease_until=now()+interval '1 minute' WHERE store_order_id=$1",[c.orderId]);
  await expect(verifyReceipt(baza(),c.orderId,c.kind,receipt.id,'test',read)).rejects.toThrow('właśnie przetwarzana');expect((await state(c.orderId)).o.confirmation_email_sent_at).toBeNull();
 });
 it('błąd zapisu audytu wycofuje również znaczniki',async()=>{
  const c=await uncertain();await triggers();await baza().query('CREATE TRIGGER reject_decision BEFORE INSERT ON store_order_email_decisions FOR EACH ROW EXECUTE FUNCTION commerce_test_reject_decision()');
  await expect(verifyReceipt(baza(),c.orderId,c.kind,receipt.id,'test',read)).rejects.toThrow('TEST_AUDIT_WRITE_FAILED');
  const saved=await state(c.orderId);expect(saved.d.status).toBe('uncertain');expect(saved.o.confirmation_email_sent_at).toBeNull();
 });
 it('odbity mail pozostaje widocznym problemem po odczycie potwierdzenia',async()=>{const c=await uncertain();receipt.last_event='bounced';await verifyReceipt(baza(),c.orderId,c.kind,receipt.id,'test',read);expect((await state(c.orderId)).o.last_email_error).toContain('odbita');});
 it('jawna decyzja operatora zachowuje ślad i pozwala workerowi przygotować nową wiadomość',async()=>{
  const c=await uncertain(),previous=(await state(c.orderId)).d.id;
  const r=await api('/api/commerce/email-status/confirm',{orderId:c.orderId,kind:c.kind,confirmNotSent:true,note:'Sprawdzono logi Resend: żądanie odrzucone przed wysyłką.'});
  expect(r.status).toBe(200);expect(methods).toHaveLength(0);expect((await state(c.orderId)).d).toBeUndefined();
  const sender=vi.fn().mockResolvedValue(randomUUID());expect((await deliverOrderEmail(baza(),c,sender)).status).toBe('sent');
  const saved=await state(c.orderId);expect(saved.d.id).not.toBe(previous);expect(saved.decisions[0]).toMatchObject({delivery_id:previous,decision:'confirmed_not_sent'});expect(sender).toHaveBeenCalledOnce();
 });
 it('podwójne kliknięcie decyzji nie zwalnia dwóch dyspozycji',async()=>{
  const c=await uncertain();const results=await Promise.allSettled([confirmNotSent(baza(),c.orderId,c.kind,'Sprawdzono Resend','test'),confirmNotSent(baza(),c.orderId,c.kind,'Sprawdzono Resend','test')]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect((await state(c.orderId)).decisions).toHaveLength(1);
 });
 it('nie zwalnia wiadomości z potwierdzeniem ani bez jawnego oświadczenia',async()=>{
  const c=await uncertain();expect((await api('/api/commerce/email-status/confirm',{orderId:c.orderId,kind:c.kind,note:'Sprawdzono Resend'})).status).toBe(400);
  await verifyReceipt(baza(),c.orderId,c.kind,receipt.id,'test',read);await expect(confirmNotSent(baza(),c.orderId,c.kind,'Sprawdzono Resend','test')).rejects.toThrow('wyłącznie');
 });
 it('endpoint odczytu pokazuje stan bez treści i danych odbiorcy; verify wykonuje wyłącznie GET kluczem konta nadawcy',async()=>{
  const c=await uncertain();const body=await (await api(`/api/commerce/email-status?orderId=${c.orderId}`)).json();
  expect(body.deliveries[0].status).toBe('uncertain');expect(JSON.stringify(body)).not.toContain('buyer@example.test');expect(body.deliveries[0]).not.toHaveProperty('payload');
  vi.stubGlobal('fetch',resend.fetch);
  expect((await api('/api/commerce/email-status/verify',{orderId:c.orderId,kind:c.kind,providerMessageId:receipt.id})).status).toBe(200);expect(methods).toEqual(['GET']);
 });
 it('lista zamówień operatora nie ucina wyników i podaje tryb sklepu',async()=>{
  const manual=await seedStore({fulfillment_mode:'manual'});
  await baza().query(`INSERT INTO store_orders(store_id,product_id,paid_at,status,currency,unit_amount,total_amount,shipping_address) SELECT $1,$2,now(),'payment_succeeded','pln',100,100,'{"country":"DE"}'::jsonb FROM generate_series(1,2001)`,[manual.storeId,manual.productId]);
  await baza().query("INSERT INTO store_payments(store_order_id,provider,provider_session_id,status,amount,currency) SELECT id,'stripe','cs_'||id,'paid',100,'pln' FROM store_orders");
  const data=await (await api('/api/commerce/orders')).json();
  expect(data.orders).toHaveLength(2001);expect(data.payments).toHaveLength(2001);expect(data.stores[0]).toMatchObject({fulfillment_mode:'manual',payment_mode:'live'});expect(data.products[0].name).toBe('Pianka');
 });
});
