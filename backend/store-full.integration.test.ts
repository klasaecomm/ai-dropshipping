import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID,createHmac} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {storeBuildTick,storefront,buildCapability,buildContext,PRICE_WAIT} from './store-runtime';
import {storeBuilderHandler} from './store-builder';
import {storeMcp} from './store-mcp';
import {launchTick} from './store-launch';
import {inboxTick} from './store-inbox';
import {validateBundle,launchReviewChecks,visualReviewChecks} from './store-bundle';
import {clearRatesCache} from './store-pricing';
import {STORE_INSTRUCTION_VERSION} from './store-instructions';
import {STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION} from './store-sale-instructions';
import * as preparation from './store-product-preparation';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
// Pełny sklep do sprzedaży (build_mode=full) od uruchomienia w panelu do publikacji, na udawanym środowisku wykonawczym.
// Cloudflare i Resend są atrapą dostawców, commerce (Stripe/zamówienia/maile) i NBP — atrapą fetch po kontrakcie akcji.
const providers=vi.hoisted(()=>({cloudflare:vi.fn(),resend:vi.fn()}));
vi.mock('./store-provider',()=>providers);
const key='integration-service-key-at-least-32-characters';
// Host sklepów po HTTPS: Worker domeny sklepu przekazuje ruch wyłącznie do HTTPS origin (edgeWorker).
const SHOP='https://shops.full.test',COMMERCE='http://localhost:3000/functions/v1/store-builder-commerce';
const NBP=[{table:'A',no:'197/A/NBP/2026',effectiveDate:'2026-10-09',rates:[{currency:'dolar amerykański',code:'USD',mid:3.642},{currency:'euro',code:'EUR',mid:4.2735},{currency:'yuan renminbi (Chiny)',code:'CNY',mid:0.5104},{currency:'funt szterling',code:'GBP',mid:4.87}]}];
const merchant={name:'Kołodemo sp. z o.o.',address:'ul. Prosta 1, 00-850 Warszawa',country:'PL',tax_id:'1234563218',regon:'123456785',krs:'0000123456',court:'Sąd Rejonowy dla m.st. Warszawy, XII Wydział Gospodarczy KRS',share_capital:'5 000 zł',returns_address:'ul. Zwrotna 2, 00-001 Warszawa',phone:'+48 500 000 000',email:'biuro@kolodemo.com'};
const page=(body:string)=>`<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Kołodemo</title></head><body>${body}</body></html>`;
const file=(p:string,content:string|object)=>({path:p,base64:Buffer.from(typeof content==='string'?content:JSON.stringify(content)).toString('base64')});
describe.skipIf(!process.env.TEST_DATABASE_URL)('full sale-ready store on the execution environment',()=>{
 let root:string,fake:FakeSrodowisko,product:string,buildId:string,orderId:string;
 let commerceCalls:any[],requestedDomains:string[],registrations:number,paid:boolean,phase:'launch'|'promo',builds:number;
 let clean:any,dirty:any,report:any,designBundle:any;
 const realFetch=globalThis.fetch;
 const panel=async(body:Record<string,unknown>)=>{const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,data:await r!.json()};};
 const mcp=async(name:string,args:Record<string,unknown>={})=>{const r=await storeMcp(new Request('http://app/api/store-builder/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{build_id:buildId,capability:buildCapability(buildId),...args}}})}));return (await r.json()).result;};
 const row=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[buildId])).rows[0];
 const progress=async()=>(await panel({action:'status',build_id:buildId,product_id:product})).data.build.display_status;
 const tickLaunch=async()=>{await baza().query('UPDATE store_launches SET next_attempt_at=now() WHERE build_id=$1',[buildId]);await launchTick();};
 const shop=(url:string,init:RequestInit={})=>storefront(new Request(url,{...init,headers:{host:new URL(SHOP).host,...(init.headers??{})}}));
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-full-'));fake=await fakeSrodowisko();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');await baza().query("DELETE FROM store_merchant_profile");
  // Nowa budowa bierze globalny profil rynku; inne pliki testów zostawiają w bazie inny kraj.
  await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL']) ON CONFLICT(id) DO UPDATE SET market_id=EXCLUDED.market_id,market_ids=EXCLUDED.market_ids");
  for(const [k,v] of Object.entries({STORE_BUILDER_SERVICE_KEY:key,ASSET_DIR:root,SRODOWISKO_URL:fake.url,SRODOWISKO_API_KEY:fake.apiKey,STORE_CF_ACCOUNT_ID:'a'.repeat(32),STORE_RESEND_API_KEY:'test-only',STORE_SHOP_ORIGIN:SHOP}))vi.stubEnv(k,v);
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;clearRatesCache();
  commerceCalls=[];requestedDomains=[];registrations=0;paid=false;phase='launch';builds=0;orderId=randomUUID();product=randomUUID();
  // Produkt AI: zatwierdzona marka Kołodemo (konkurencja to Brandova) i faktyczny SKU — 7,43 USD + dostawa 15,36 CNY (total_unknown).
  vi.spyOn(preparation,'preparedStoreProduct').mockResolvedValue({ready:true,missing:[],product:{product_id:product,sessions:[],fingerprint:'prepared-kolodemo',brand:{name:'Kołodemo',colors:['#1d3b2a','#f4efe6']},research:{},assets:[]}} as any);
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Rękawica do sierści','test',$1::text,$1::text,'https://brandova.example/product','https://brandova.example/ad',90,'Brandova','{}','p','r','r','n')",[product,search,Date.now()]);
  const selected={ready:true,product_id:'1005000000500040',sku_id:'12000000000500040',price:7.43,currency:'USD',shipping_cost:15.36,shipping_currency:'CNY',total_unknown:true,shipping_options:[{freightAmount:'15.36',freightCurrency:'CNY',deliveryDays:'7-12',estimatedDeliveryTime:'7-12day'}],assets:[],details:{title:'Pet grooming glove'},details_asset_id:randomUUID()};
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'supplier','test','test','{}','completed',$3)",[randomUUID(),product,{selected_product:selected}]);
  providers.cloudflare.mockReset();providers.resend.mockReset();
  providers.cloudflare.mockImplementation(async(r:any)=>{
   if(r.path.endsWith('/domain-check')){requestedDomains.push(...r.body.domains);return {result:{domains:r.body.domains.map((name:string)=>({name,registrable:true,tier:'standard',pricing:{currency:'USD',registration_cost:name.endsWith('.com')?'10.46':'25.00',renewal_cost:'10.46'}}))}};}
   if(r.path.endsWith('/registrations')&&r.method==='POST'){registrations++;return {result:{state:'in_progress'}};}
   if(r.path.endsWith('/registration-status'))return {result:{state:'succeeded'}};
   if(r.path==='/zones')return {result:[{id:'zone',account:{id:'a'.repeat(32)}}]};
   if(r.method==='GET')return {result:[]};return {result:{id:'created'}};
  });
  const receipt=()=>({id:'rcv_1',from:'Kołodemo <kontakt@kolodemo.com>',to:['kontakt@kolodemo.com'],subject:'Kołodemo — potwierdzenie zamówienia',text:'Dziękujemy za zamówienie w sklepie Kołodemo. Darmowa dostawa.',created_at:new Date().toISOString(),message_id:'<order@kolodemo.com>',
   headers:{From:'Kołodemo <kontakt@kolodemo.com>','Reply-To':'kontakt@kolodemo.com',To:'kontakt@kolodemo.com','X-Store-Order-ID':orderId,'X-Store-Receipt':createHmac('sha256',key).update(`store-mail:${buildId}:${orderId}:confirmation`).digest('hex')}});
  providers.resend.mockImplementation(async(p:string,method='GET')=>{
   if(p==='/domains')return {data:[{id:'mail-domain',name:'kolodemo.com'}]};
   if(p==='/domains/mail-domain')return {id:'mail-domain',status:'verified',capabilities:{receiving:'enabled'},records:[]};
   if(p.startsWith('/emails/receiving?'))return {data:paid?[{id:'rcv_1',to:['kontakt@kolodemo.com']}]:[],has_more:false};
   if(p==='/emails/receiving/rcv_1')return receipt();
   if(p==='/emails'&&method==='POST')return {id:randomUUID()};throw Error('Unexpected Resend '+p);
  });
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
   const u=String(url);if(u.startsWith(fake.url))return realFetch(url,init);
   if(u.startsWith('https://api.nbp.pl/'))return Response.json(NBP);
   if(u==='https://kolodemo.com/__store_health')return Response.json({build_id:buildId});
   if(u!==COMMERCE)throw Error('Unexpected URL '+u);
   const body=JSON.parse(init.body);commerceCalls.push(body);
   if(body.action==='readiness')return Response.json({stripe_live:true,stripe_test:true,test_webhook:true,resend:true,test_email:true});
   if(body.action==='prepare')return Response.json({test_store_id:randomUUID(),live_store_id:randomUUID()});
   if(body.action==='identity')return Response.json({domain:body.domain,contact_email:body.contact_email,verified:true});
   if(body.action==='offer')return Response.json({offer:{...body.offer,test_price_id:'price_test_1'}});
   // Serwer przypina źródło zakupu (SKU ze strony) przed każdym odbiorem sprzedaży.
   if(body.action==='fulfillment')return Response.json({sourcing:{mapping:body.mapping},fulfillment_mode:'auto'});
   // Nazwa produktu ze strony sklepu trafia do oferty, Stripe i maili przed odbiorem.
   if(body.action==='name')return Response.json({offer:{name:body.name,product_name:body.product_name},changed:true});
   // Faza startu: sprzedaż po cenie regularnej bez promocji; potem obniżka z prawdziwą ceną sprzed obniżki (Omnibus).
   if(body.action==='offer_view'){const o=commerceCalls.filter(c=>c.action==='offer').at(-1).offer;return Response.json(phase==='launch'?{price:o.regular_amount,currency:'PLN',regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true}:{price:o.unit_amount,currency:'PLN',regular_price:o.regular_amount,lowest_30d:o.regular_amount,discount_pct:Math.round((1-o.unit_amount/o.regular_amount)*100),free_shipping:true});}
   if(body.action==='checkout')return Response.json({checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_'+body.checkout_key.slice(0,12)});
   if(body.action==='status')return Response.json({orders:paid?[{id:orderId,status:'payment_succeeded',paid_at:new Date().toISOString()}]:[],emails:paid?[{store_order_id:orderId,kind:'confirmation',provider_last_event:'delivered',verified_at:new Date().toISOString()}]:[]});
   if(body.action==='publish')return Response.json({live_url:body.live_url,store_id:randomUUID()});
   throw Error('Unexpected commerce action '+body.action);
  }));
  // „Worker”: Opus oddaje najpierw paczkę z ceną na sztywno i fontem Google (serwer ją odrzuca), po poprawce — czystą.
  fake.autopilot((run:FakeRun,session:FakeSession)=>{if(session.body.agent==='claude')fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':run.metadata.sale_stage==='design'?designBundle:++builds===1?dirty:clean}});});
  const saved=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:product,product:{name:'Rękawica do sierści',brand_name:'Brandova'}}})}));
  const draft=(await saved!.json()).draft;await baza().query("UPDATE store_build_drafts SET source='ai',spec=jsonb_set(spec,'{source}','\"ai\"') WHERE id=$1",[draft.id]);
  // Dane sprzedawcy edytowalne przed jakąkolwiek budową.
  expect((await panel({action:'merchant_get'})).data).toMatchObject({merchant:null,missing:['dane sprzedawcy']});
  const invalid=await panel({action:'merchant_save',merchant:{...merchant,tax_id:'1234567890',krs:'0000123456',court:''}});
  expect(invalid.status).toBe(400);expect(invalid.data.error).toContain('NIP');expect(invalid.data.fields).toEqual(expect.arrayContaining(['tax_id','court']));
  // Panel: „Zbuduj sklep do sprzedaży” = build_mode full.
  const launched=await panel({action:'launch',product_id:product,draft_id:draft.id,request_id:randomUUID(),build_mode:'full'});
  expect(launched.status).toBe(202);buildId=launched.data.build.id;
  const ctx=await buildContext(buildId);
  const sourceFile=file('product-source.json',{product_id:selected.product_id,sku_id:selected.sku_id,source_fingerprint:ctx.catalog_product.source_fingerprint,media_asset_ids:[]});
  const prepFile=file('product-preparation.json',{fingerprint:'prepared-kolodemo'});
  const legal=['regulamin','privacy','returns','contact'].map(name=>file(`${name}.html`,page(`<h1>${name}</h1><p>Kołodemo sp. z o.o., KRS 0000123456. Darmowa dostawa. Cena podana przy produkcie.</p><a href="./index.html">Sklep</a>`)));
  const script=file('app.js',"fetch('./offer').then(r=>r.json()).then(o=>{document.querySelector('.price').textContent=o.text.price??o.text.placeholder});document.querySelector('.buy').onclick=async()=>{const r=await fetch('./checkout',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID(),'content-type':'application/json'},body:JSON.stringify({quantity:1})});location.href=(await r.json()).checkoutUrl;};");
  clean={version:1,files:[file('index.html',page('<meta property="og:image" content="https://kolodemo.com/img/produkt.jpg"><main><h1>Kołodemo</h1><p class="price">Cena w przygotowaniu</p><s class="regular"></s><span class="badge"></span><small class="lowest"></small><p>Darmowa dostawa</p><button class="buy">Kup teraz</button></main><footer><a href="regulamin.html">Regulamin</a></footer><script src="app.js"></script>')),script,file('img/produkt.jpg','JPEG-PRODUKT'),...legal,sourceFile,prepFile]};
  dirty={version:1,files:[file('index.html',page('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><p class="price">139,99 zł</p><a href="https://ec.europa.eu/consumers">Informacja</a>')),...legal,sourceFile,prepFile]};
  designBundle={version:1,files:[file('index.html',page('<h1>Kołodemo — podgląd wyglądu</h1>')),sourceFile,prepFile]};
  const hash=validateBundle(clean).hash;
  report={version:2,build_id:buildId,candidate_hash:hash,passed:true,checks:launchReviewChecks.map(name=>({name,passed:true,evidence:['evidence/checkout.png'],details:'Sprawdzono '+name})),issues:[]};
 });
 const completeDesign=async()=>{
  await tickLaunch();expect(requestedDomains).toEqual([]);expect(providers.cloudflare).not.toHaveBeenCalled();
  const first=(await panel({action:'launch_status',build_id:buildId,product_id:product})).data;
  expect(first).toMatchObject({sale_stage:'design',launch:null,quotes:[],offer:null,purchase:null,can_publish:false});
  expect((await panel({action:'domain_refresh',build_id:buildId,product_id:product})).status).toBe(409);
  for(const name of ['configure_commerce','configure_fulfillment','configure_offer'])expect((await mcp(name)).isError).toBe(true);
  expect((await buildContext(buildId))).toMatchObject({build_mode:'visual_preview',target_mode:'full',checkout_path:null,commerce:null,launch:null});
  await storeBuildTick();await storeBuildTick();await storeBuildTick();
  const design=await row(),hash=validateBundle(designBundle).hash;
  expect(design).toMatchObject({status:'reviewing',sale_stage:'design',candidate_hash:hash,server_checks:null,commerce:null});
  const base=`${SHOP}/s/${buildId}/${hash}/`;
  expect((await shop(base))!.status).toBe(200);expect(await (await shop(base+'offer'))!.json()).toMatchObject({price:null});
  expect((await shop(base+'checkout',{method:'POST',body:'{}'}))!.status).toBe(409);
  await storeBuildTick();
  const review=fake.calls.filter(c=>c.method==='POST').at(-1)!;
  expect(review.body).toMatchObject({agent:'codex',metadata:{sale_stage:'design'}});expect(review.body).not.toHaveProperty('computer_use');
  const reviewer=[...fake.sessions.values()].find(s=>s.body.agent==='codex')!;
  fake.finish(reviewer.runs[0].run_id,{state:'succeeded',files:{'store-review.json':{version:3,build_id:buildId,candidate_hash:hash,passed:true,checks:visualReviewChecks.map(name=>({name,passed:true,evidence:['design.png'],details:'Sprawdzono wygląd'})),issues:[]},'design.png':'wygląd'}});
  await storeBuildTick();
  expect(await row()).toMatchObject({status:'queued',sale_stage:'setup',design_hash:hash,report:null,review_session:null,revision:1});
  expect((await row()).design_report.passed).toBe(true);expect(commerceCalls).toEqual([]);expect(requestedDomains).toEqual([]);
  expect((await panel({action:'publish_approve',build_id:buildId,product_id:product})).status).toBe(409);
  expect((await shop(base+'checkout',{method:'POST',body:'{}'}))!.status).toBe(409);
 };
 it('launch → our-brand domain → approval → purchase → merchant → server offer → build → server checks → test checkout → Poczta → review → Opublikuj → live',async()=>{
  await completeDesign();
  // Propozycje domen z NASZEJ marki (Kołodemo → kolodemo, z „ł”), nigdy z marki konkurencji.
  await tickLaunch();
  expect(requestedDomains).toContain('kolodemo.com');expect(requestedDomains.some(d=>/brandova|komir\./.test(d))).toBe(false);
  await storeBuildTick();
  expect(await row()).toMatchObject({status:'queued',error:'Oczekiwanie na zatwierdzenie domeny w panelu'});expect(await progress()).toBe('Oczekiwanie na zatwierdzenie domeny w panelu');
  const status=(await panel({action:'launch_status',build_id:buildId,product_id:product})).data;
  expect(status).toMatchObject({status:'queued',offer:null,can_publish:false,merchant_missing:['dane sprzedawcy']});
  const quote=status.quotes.find((q:any)=>q.domain==='kolodemo.com');
  expect((await panel({action:'domain_approve',build_id:buildId,product_id:product,quote_id:quote.id})).status).toBe(202);
  await tickLaunch();expect(registrations).toBe(1);await tickLaunch();await tickLaunch();
  expect((await baza().query('SELECT state,contact_email FROM store_launches WHERE build_id=$1',[buildId])).rows[0]).toEqual({state:'ready',contact_email:'kontakt@kolodemo.com'});
  // Domena gotowa, ale bez danych sprzedawcy: czeka z właściwą etykietą, bez commerce i bez maszyny.
  await storeBuildTick();
  expect(await progress()).toBe('Oczekiwanie na dane sprzedawcy w panelu: dane sprzedawcy');expect(commerceCalls).toHaveLength(0);expect(fake.sessions.size).toBe(2);
  expect((await panel({action:'merchant_save',merchant})).status).toBe(200);
  await storeBuildTick();
  // Po prepare/identity przelicznik daje tylko propozycję ceny: 7,43 USD × 3,642 = 27,06 zł × 3 + dostawa 15,36 CNY × 0,5104 = 7,84 zł
  // + cło i opłaty UE paczki z CN 26,29 zł → 115,99 zł; na start × 4/3 → 154,99 zł. Oferty sprzedaży nie ma, dopóki operatorka
  // nie zatwierdzi ceny w kroku „Cena”; tu wpisuje własną cenę 139,99 zł.
  expect(await row()).toMatchObject({status:'queued',error:PRICE_WAIT});expect(commerceCalls.map(c=>c.action)).toEqual(['readiness','prepare','identity']);
  expect((await row()).offer.pricing).toMatchObject({unit_amount:11599,regular_amount:15499,product_cost_amount:2706,shipping_cost_amount:784,import_fee_amount:2629,cogs_amount:3490});
  expect((await panel({action:'manual_price',build_id:buildId,product_id:product,steps:[13999]})).status).toBe(202);
  await storeBuildTick();
  // Po zatwierdzeniu takt powtarza idempotentne przygotowanie sprzedaży i dopiero wtedy tworzy ofertę z ceną operatorki.
  expect(commerceCalls.map(c=>c.action)).toEqual(['readiness','prepare','identity','readiness','prepare','identity','offer']);
  // Cena operatorki to cena docelowa; na start × 4/3 → 186,99 zł.
  expect(commerceCalls[6].offer).toEqual({name:'Kołodemo - Rękawica do sierści',unit_amount:13999,regular_amount:18699,currency:'pln',cogs_amount:3490,shipping_amount:0,shipping_countries:['PL'],
   merchant:expect.objectContaining({name:'Kołodemo sp. z o.o.',tax_id:'1234563218',krs:'0000123456',contact_email:'kontakt@kolodemo.com',privacy_url:'https://kolodemo.com/privacy.html',returns_policy:'https://kolodemo.com/returns.html'}),
   // Szacunek AliExpress (7–12 dni) potwierdza stałą zasadę dostawy sklepu; klient widzi zasadę, nie szacunek.
   delivery:expect.objectContaining({country:'PL',min_days:7,max_days:12,estimated:'7-12day'})});
  expect((await row()).offer.pricing).toMatchObject({product_cost_amount:2706,shipping_cost_amount:784,discount_pct:25,fx:{effective_date:'2026-10-09',rates:{USD:3.642,CNY:0.5104}}});
  expect((await row()).status).toBe('repairing');
  // Cena w kontekście agenta; configure_offer tylko odczytuje i odrzuca cenę agenta.
  const ctxOffer=(await buildContext(buildId)).offer;expect(ctxOffer).toMatchObject({plan:{current:'139,99 zł',steps:['139,99 zł']},free_shipping:true,live_offer:expect.stringMatching(/offer$/)});
  // Plan nie wygląda jak cena na dziś: brak kwot na najwyższym poziomie.
  expect(ctxOffer).not.toHaveProperty('price');expect(ctxOffer).not.toHaveProperty('text');
  const rejected=await mcp('configure_offer',{offer:{name:'X',unit_amount:100,currency:'pln'}});expect(rejected.isError).toBe(true);expect(rejected.content[0].text).toContain('Cenę ustala serwer');
  expect((await mcp('configure_offer')).structuredContent).toMatchObject({read_only:true,offer:{plan:{current:'139,99 zł'}}});
  // Sesja budowy: kontrakt pełnego sklepu na bazie wizualnego.
  // Restart po zapisie kroku, przed aktualizacją fazy: ten sam krok i ta sama sesja, bez ponownego prepare.
  const prepared=commerceCalls.filter(c=>c.action==='prepare').length;
  await baza().query("UPDATE store_build_runs SET sale_stage='setup',status='queued' WHERE id=$1",[buildId]);
  await storeBuildTick();
  expect(await row()).toMatchObject({sale_stage:'sale',status:'repairing'});expect(commerceCalls.filter(c=>c.action==='prepare')).toHaveLength(prepared);
  const build=fake.calls.filter(c=>c.method==='POST').at(-1)!;
  const builder=[...fake.sessions.values()].find(s=>s.body.agent==='claude')!;
  expect(build.path).toBe(`/v1/sessions/${builder.session_id}/messages`);expect(build.body.prompt).toContain(STORE_SALE_BUILD_INSTRUCTION);expect(build.body.metadata).toMatchObject({step:'repair',sale_stage:'setup'});
  expect(build.body.prompt).toContain('"offer_path":"./offer"');expect(build.body.prompt).toContain('"current":"139,99 zł"');
  // Pierwsza paczka: font Google i cena na sztywno → sprawdzenia serwera odrzucają ją przed płatnym odbiorem.
  await storeBuildTick();
  const first=await row();expect(first).toMatchObject({status:'repairing',revision:2,candidate_hash:validateBundle(designBundle).hash});
  expect(first.server_checks.problems.join('\n')).toMatch(/fonts\.googleapis\.com[\s\S]*Strona nie pobiera ceny z GET \.\/offer[\s\S]*index\.html: 139,99/);
  expect(first.server_checks.problems.join('\n')).not.toContain('ec.europa.eu');
  expect(first.server_checks.problems.join('\n')).toContain('og:image');
  await storeBuildTick();
  const buildSession=[...fake.sessions.values()].find(s=>s.body.agent==='claude')!;
  expect(fake.calls.filter(c=>c.method==='POST').at(-1)).toMatchObject({path:`/v1/sessions/${buildSession.session_id}/messages`});
  expect(fake.calls.filter(c=>c.method==='POST').at(-1)!.body.prompt).toContain('server_checks_failed');
  await storeBuildTick();
  const candidate=await row(),hash=validateBundle(clean).hash;
  expect(candidate).toMatchObject({status:'reviewing',candidate_hash:hash,candidate_url:`https://kolodemo.com/__review/${hash}/`});expect(candidate.server_checks).toMatchObject({passed:true,privacy:{third_party:[],trackers:[]},price:{offer_fetch:true,hardcoded:[]}});
  expect(commerceCalls.filter(c=>c.action==='fulfillment').at(-1)).toMatchObject({build_id:buildId,mapping:{aliExpressProductId:'1005000000500040',aliExpressSkuId:'12000000000500040'}});
  // Odbiór: Codex z przeglądarką (środowisko daje Browser Use i Computer Use na pola karty Stripe), kontrakt sprzedaży.
  fake.autopilot(null);await storeBuildTick();
  const review=fake.calls.filter(c=>c.method==='POST').at(-1)!;
  expect(review.body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'high',browser:true,instructions:STORE_SALE_REVIEW_INSTRUCTION});expect(review.body).not.toHaveProperty('computer_use');
  // Kandydat pod domeną: cena z ./offer (faza startu — bez promocji), ścisły CSP, bez cookies.
  const base=`${SHOP}/d/kolodemo.com/__review/${hash}/`;
  const home=await shop(base);expect(home!.status).toBe(200);expect(home!.headers.get('set-cookie')).toBeNull();
  expect(home!.headers.get('content-security-policy')).toMatch(/^default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;.*connect-src 'self'/);
  const offer=await shop(base+'offer');expect(offer!.headers.get('cache-control')).toBe('no-store');expect(offer!.headers.get('set-cookie')).toBeNull();
  expect(await offer!.json()).toEqual({price:18699,currency:'PLN',regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true,text:{price:'186,99 zł',regular_price:null,lowest_30d:null,discount:null,shipping:'Darmowa dostawa',placeholder:null}});
  expect(commerceCalls.filter(c=>c.action==='offer_view').at(-1)).toEqual({action:'offer_view',build_id:buildId,mode:'test'});
  // Zakup testowy: POST ./checkout z Idempotency-Key → checkoutUrl; ponowienie tym samym kluczem = ten sam zamiar.
  const checkout=()=>shop(base+'checkout',{method:'POST',headers:{'content-type':'application/json','idempotency-key':'buy-1'},body:JSON.stringify({quantity:1})});
  const url=(await (await checkout())!.json()).checkoutUrl;expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\//);expect((await (await checkout())!.json()).checkoutUrl).toBe(url);
  expect(commerceCalls.filter(c=>c.action==='checkout').map(c=>[c.mode,c.candidate_url])).toEqual([['test',base.replace(`${SHOP}/d/kolodemo.com/`,'https://kolodemo.com/')],['test','https://kolodemo.com/__review/'+hash+'/']]);
  // Kolory: oglądana paczka z product-variants.json — zakup wymaga koloru z pliku, commerce dostaje jego nazwę z paczki.
  const buy=(variant?:string)=>shop(base+'checkout',{method:'POST',headers:{'content-type':'application/json','idempotency-key':'buy-colour'},body:JSON.stringify({quantity:1,...(variant?{variant}:{})})});
  expect(await (await buy('12'))!.json()).toEqual({error:'Ten produkt nie ma wyboru koloru',code:'INVALID_VARIANT'});
  const variants=path.join(root,'store-builds',buildId,hash,'product-variants.json');
  await writeFile(variants,JSON.stringify({label:'Kolor',options:[{sku_id:'11',name:'Czerwony'},{sku_id:'12',name:'Różowy'}]}));
  expect(await (await buy())!.json()).toEqual({error:'Wybierz kolor',code:'INVALID_VARIANT'});expect((await buy('99'))!.status).toBe(422);
  expect((await buy('12'))!.status).toBe(200);
  expect(commerceCalls.filter(c=>c.action==='checkout').at(-1)).toMatchObject({variant:{sku_id:'12',name:'Różowy',label:'Kolor'}});
  await rm(variants);commerceCalls.splice(commerceCalls.findIndex(c=>c.action==='checkout'&&c.variant),1);
  // Webhook i mail potwierdzenia — odbiór w Poczcie z podpisem zamówienia; review widzi temat, nagłówki i treść.
  // commerce_status sam dociąga świeżo dostarczony mail, bez czekania na pętlę Poczty.
  paid=true;
  const receipts=(await mcp('commerce_status')).structuredContent.inbox_receipts;
  expect(receipts).toEqual([expect.objectContaining({verified_order_id:orderId,subject:'Kołodemo — potwierdzenie zamówienia',body:expect.stringContaining('Dziękujemy'),headers:expect.objectContaining({from:'Kołodemo <kontakt@kolodemo.com>',reply_to:'kontakt@kolodemo.com',order_id:orderId})})]);
  const reviewSession=[...fake.sessions.values()].filter(s=>s.body.agent==='codex').at(-1)!;
  fake.finish(reviewSession.runs[0].run_id,{state:'succeeded',files:{'store-review.json':report,'evidence/checkout.png':'zrzut kasy'}});
  await storeBuildTick();
  // Zaliczony odbiór czeka na „Opublikuj”: bez kliknięcia nic nie idzie live, a agent nie ma narzędzia publikacji.
  expect((await row()).status).toBe('awaiting_publish');expect(await progress()).toBe('Oczekiwanie na zatwierdzenie publikacji');
  await storeBuildTick();await storeBuildTick();expect((await row()).status).toBe('awaiting_publish');expect(commerceCalls.some(c=>c.action==='publish')).toBe(false);
  const list=await storeMcp(new Request('http://app/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}));
  expect((await list.json()).result.tools.map((t:any)=>t.name).filter((n:string)=>/publish|approve/.test(n))).toEqual([]);
  expect((await mcp('publish')).isError).toBe(true);expect((await mcp('report_blocker',{reason:'Próba obejścia zatwierdzenia publikacji'})).isError).toBe(true);
  const sale=(await panel({action:'launch_status',build_id:buildId,product_id:product})).data;
  expect(sale).toMatchObject({status:'awaiting_publish',can_publish:true,offer:{price:13999,regular_price:18699,discount_pct:25,price_approved:true,proposal:11599,cogs:3490,fx_date:'2026-10-09'},purchase:{paid:true,email_delivered:true,order_id:orderId},receipt:{subject:'Kołodemo — potwierdzenie zamówienia',reply_to:'kontakt@kolodemo.com'},review:{passed:true}});
  expect(sale.review.checks).toHaveLength(14);
  // Koszt AliExpress zmienił się przed publikacją: nowy koszt idzie tą samą akcją offer (7,99 USD → 29,10 zł + 7,84 zł dostawy),
  // a zatwierdzona cena operatorki zostaje.
  await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,price}','7.99') WHERE product_id=$1 AND stage='supplier'",[product]);
  expect((await panel({action:'publish_approve',build_id:buildId,product_id:product})).status).toBe(202);
  expect(await row()).toMatchObject({status:'publishing',publish_approved_by:'ai:authenticated-panel'});
  await storeBuildTick();
  const live=await row();expect(live).toMatchObject({status:'ready',live_url:'https://kolodemo.com/',wait_key:null});
  expect(commerceCalls.filter(c=>c.action==='offer').map(c=>[c.offer.unit_amount,c.offer.regular_amount,c.offer.cogs_amount])).toEqual([[13999,18699,3490],[13999,18699,3694]]);
  expect(commerceCalls.filter(c=>c.action==='publish')).toEqual([{action:'publish',build_id:buildId,accepted_hash:hash,live_url:'https://kolodemo.com/',image_url:'https://kolodemo.com/img/produkt.jpg'}]);
  // Historia: wycena z propozycją zastąpiona ofertą z ceną operatorki, a ta — ofertą z nowym kosztem przy publikacji.
  expect(live.offer.history.map((h:any)=>[h.pricing.unit_amount,h.pricing.cogs_amount])).toEqual([[11599,3490],[11599,3490]]);
  // Sklep live pod korzeniem domeny: promocja do ceny operatorki (−25%) z prawdziwą ceną sprzed obniżki i najniższą ceną z 30 dni.
  phase='promo';
  const promo=await (await shop(`${SHOP}/d/kolodemo.com/offer`))!.json();
  expect(promo).toMatchObject({price:13999,regular_price:18699,lowest_30d:18699,discount_pct:25,text:{price:'139,99 zł',regular_price:'186,99 zł',lowest_30d:'186,99 zł',discount:'−25%',shipping:'Darmowa dostawa'}});
  expect(commerceCalls.filter(c=>c.action==='offer_view').at(-1)).toMatchObject({mode:'live'});
  expect((await shop(`${SHOP}/d/kolodemo.com/`))!.status).toBe(200);
  // Safari/iPhone odtwarza filmy tylko z 206 na Range: pliki sklepu z długością i zakresem bajtów.
  const part=(await shop(`${SHOP}/d/kolodemo.com/img/produkt.jpg`,{headers:{range:'bytes=0-1'}}))!;
  expect([part.status,part.headers.get('content-range'),part.headers.get('content-length'),part.headers.get('accept-ranges'),await part.text()]).toEqual([206,'bytes 0-1/12','2','bytes','JP']);
  const whole=(await shop(`${SHOP}/d/kolodemo.com/img/produkt.jpg`,{method:'HEAD'}))!;expect([whole.status,whole.headers.get('content-length')]).toEqual([200,'12']);
  expect((await shop(`${SHOP}/d/kolodemo.com/img/produkt.jpg`,{headers:{range:'bytes=50-60'}}))!.status).toBe(416);
 });
 it('a rejected design remains repairable without domain search, merchant data, payments or mail',async()=>{
  for(let i=0;i<4;i++)await storeBuildTick();
  const reviewer=[...fake.sessions.values()].find(s=>s.body.agent==='codex')!,hash=validateBundle(designBundle).hash;
  fake.finish(reviewer.runs[0].run_id,{state:'succeeded',files:{'store-review.json':{version:3,build_id:buildId,candidate_hash:hash,passed:false,checks:visualReviewChecks.map(name=>({name,passed:name!=='visual_mobile',evidence:['design.png'],details:'Układ telefonu wymaga poprawy'})),issues:[{severity:'major',description:'Zły układ telefonu',steps:'Otwórz podgląd mobilny',expected:'Układ szablonu',actual:'Sekcje poza ekranem'}]},'design.png':'wygląd'}});
  await storeBuildTick();await tickLaunch();
  expect(await row()).toMatchObject({status:'repairing',sale_stage:'design',design_completed_at:null});
  expect(providers.cloudflare).not.toHaveBeenCalled();expect(commerceCalls).toEqual([]);expect(registrations).toBe(0);
  expect((await panel({action:'launch_status',build_id:buildId,product_id:product})).data).toMatchObject({sale_stage:'design',launch:null,quotes:[],review:null,can_publish:false});
  await storeBuildTick();expect(fake.calls.filter(c=>c.method==='POST').at(-1)!.path).toContain('/messages');
 });
 it('publication gate waits for the receipt in Poczta and only a repeated Opublikuj retries after the timeout',async()=>{
  await completeDesign();
  await tickLaunch();const quote=(await panel({action:'launch_status',build_id:buildId,product_id:product})).data.quotes.find((q:any)=>q.domain==='kolodemo.com');
  await panel({action:'domain_approve',build_id:buildId,product_id:product,quote_id:quote.id});for(let i=0;i<3;i++)await tickLaunch();
  await panel({action:'merchant_save',merchant});
  // Cena zatwierdzona przez operatorkę (bez niej sprzedaż czeka w kroku „Cena”).
  await storeBuildTick();expect(await row()).toMatchObject({status:'queued',error:PRICE_WAIT});
  expect((await panel({action:'manual_price',build_id:buildId,product_id:product,steps:[13999]})).status).toBe(202);
  builds=1;for(let i=0;i<3;i++)await storeBuildTick();
  fake.autopilot(null);await storeBuildTick();const reviewSession=[...fake.sessions.values()].filter(s=>s.body.agent==='codex').at(-1)!;
  fake.finish(reviewSession.runs[0].run_id,{state:'succeeded',files:{'store-review.json':report,'evidence/checkout.png':'zrzut'}});
  await storeBuildTick();expect((await row()).status).toBe('awaiting_publish');
  // Płatność i mail są potwierdzone, ale potwierdzenie nie dotarło do Poczty: oczekiwanie, nie natychmiastowa blokada.
  paid=true;await panel({action:'publish_approve',build_id:buildId,product_id:product});
  await storeBuildTick();expect(await row()).toMatchObject({status:'publishing',wait_key:'publish:receipt'});expect(await progress()).toBe('Oczekiwanie na faktyczny odbiór potwierdzenia zakupu w Poczcie');
  await baza().query("UPDATE store_build_runs SET wait_since=now()-interval '7 hours' WHERE id=$1",[buildId]);
  await storeBuildTick();expect(await row()).toMatchObject({status:'blocked'});expect((await row()).error).toContain('Potwierdzenie zakupu nie dotarło do Poczty');
  expect((await panel({action:'launch_status',build_id:buildId,product_id:product})).data.can_publish).toBe(true);
  await inboxTick();
  expect((await panel({action:'publish_approve',build_id:buildId,product_id:product})).status).toBe(202);
  await storeBuildTick();expect(await row()).toMatchObject({status:'ready',live_url:'https://kolodemo.com/'});
  expect(commerceCalls.filter(c=>c.action==='publish')).toHaveLength(1);
 });
 it('serves ./offer under /s/<build>/<hash>/ and a visual preview answers with a placeholder without commerce',async()=>{
  const hash='b'.repeat(64),base=`${SHOP}/s/${buildId}/${hash}/`;
  await baza().query("UPDATE store_build_runs SET status='reviewing',sale_stage='sale',candidate_hash=$2 WHERE id=$1",[buildId,hash]);
  commerceCalls.push({action:'offer',offer:{unit_amount:13999,regular_amount:17499}});phase='promo';
  const routed=await shop(base+'offer');expect(routed!.status).toBe(200);
  expect(await routed!.json()).toMatchObject({price:13999,regular_price:17499,lowest_30d:17499,discount_pct:20,text:{price:'139,99 zł',regular_price:'174,99 zł',discount:'−20%'}});
  expect(commerceCalls.filter(c=>c.action==='offer_view').at(-1)).toEqual({action:'offer_view',build_id:buildId,mode:'test'});
  expect((await shop(base+'offer',{method:'POST'}))!.status).toBe(405);
  // Podgląd wizualny nie ma sprzedaży: placeholder bez pytania commerce.
  await baza().query("UPDATE store_build_runs SET build_mode='visual_preview' WHERE id=$1",[buildId]);const before=commerceCalls.length;
  expect(await (await shop(base+'offer'))!.json()).toMatchObject({price:null,free_shipping:true,text:{price:null,placeholder:'Cena w przygotowaniu',shipping:'Darmowa dostawa'}});expect(commerceCalls.length).toBe(before);
  // Commerce chwilowo niedostępny: 503 z placeholderem, bez wymyślonej ceny.
  await baza().query("UPDATE store_build_runs SET build_mode='full' WHERE id=$1",[buildId]);commerceCalls.length=0;
  const down=await shop(base+'offer');expect(down!.status).toBe(503);expect(await down!.json()).toMatchObject({price:null,text:{placeholder:'Cena w przygotowaniu'}});
 });
});
