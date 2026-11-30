import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID,createHmac} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {storeBuildTick,storefront,buildCapability,buildContext} from './store-runtime';
import {storeBuilderHandler} from './store-builder';
import {storeMcp,storeInput} from './store-mcp';
import {inboxTick} from './store-inbox';
import {validateBundle,launchReviewChecks} from './store-bundle';
import {clearRatesCache} from './store-pricing';
import {marketSetting,saveMarketSetting} from './markets';
import * as shipping from './market-shipping';
import {STORE_TRANSLATION_INSTRUCTION_VERSION} from './store-instructions';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
// Wersja językowa sklepu od kliknięcia w panelu do publikacji pod /de-de/ wspólnej domeny, na udawanym
// środowisku wykonawczym. Commerce, NBP i wycena AliExpress dla rynku to atrapy kontraktu; Resend — atrapa dostawcy.
const providers=vi.hoisted(()=>({cloudflare:vi.fn(),resend:vi.fn()}));
vi.mock('./store-provider',()=>providers);
const key='translation-service-key-at-least-32-characters';
const SHOP='http://shops.localhost:8080',COMMERCE='http://localhost:3000/functions/v1/store-builder-commerce';
const NBP=[{table:'A',no:'204/A/NBP/2026',effectiveDate:'2026-10-20',rates:[{currency:'dolar amerykański',code:'USD',mid:3.64},{currency:'euro',code:'EUR',mid:4.27},{currency:'yuan renminbi (Chiny)',code:'CNY',mid:0.51},{currency:'funt szterling',code:'GBP',mid:4.87}]}];
const merchant={name:'Kołomir sp. z o.o.',address:'ul. Prosta 1, 00-850 Warszawa',country:'PL',tax_id:'1234563218',krs:'0000123456',court:'Sąd Rejonowy dla m.st. Warszawy, XII Wydział Gospodarczy KRS',share_capital:'5 000 zł',returns_address:'ul. Prosta 1, 00-850 Warszawa',phone:'+48 500 000 000'};
const selected={ready:true,product_id:'1005000000500080',sku_id:'12000000000500070',price:20.5,currency:'USD',shipping_cost:0,shipping_currency:'USD',assets:[],details:{title:'Cordless tyre inflator'}};
const file=(p:string,content:string|object)=>({path:p,base64:Buffer.from(typeof content==='string'?content:JSON.stringify(content)).toString('base64')});
const doc=(lang:string,body:string)=>`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Pompix</title><meta property="og:image" content="img/hero.jpg"></head><body>${body}<script src="app.js"></script></body></html>`;
const script=file('app.js',"fetch('./offer').then(r=>r.json()).then(o=>{document.querySelector('.price').textContent=o.text.price??o.text.placeholder});document.querySelector('.buy').onclick=async()=>{const r=await fetch('./checkout',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID(),'content-type':'application/json'},body:JSON.stringify({quantity:1})});location.href=(await r.json()).checkoutUrl;};");
const PL=['Napompujesz oponę roweru w kilka minut bez stacji.','Wyświetlacz pokazuje ciśnienie i sam zatrzymuje pompowanie.','Akumulator wystarcza na kilka pełnych pompowań samochodu.'];
const DE=['Du pumpst den Fahrradreifen in wenigen Minuten ohne Tankstelle auf.','Das Display zeigt den Druck und stoppt das Pumpen automatisch.','Der Akku reicht für mehrere volle Autofüllungen hintereinander.'];
const legal=(lang:string,text:string)=>['regulamin','privacy','returns','contact'].map(name=>file(`${name}.html`,doc(lang,`<h1>${name}</h1><p>${merchant.name}, KRS ${merchant.krs}. ${text}</p><a href="./index.html">Shop</a>`)));
const sourceBundle={version:1 as const,files:[file('index.html',doc('pl',`<main><h1>Pompix</h1>${PL.map(s=>`<p>${s}</p>`).join('')}<p class="price">Cena w przygotowaniu</p><p>Darmowa dostawa</p><button class="buy">Kup teraz</button></main><footer><a href="regulamin.html">Regulamin</a></footer>`)),script,...legal('pl','Darmowa dostawa. Cena podana przy produkcie.'),file('img/hero.jpg','JPEG-HERO')]};
const SOURCE_HASH=validateBundle(sourceBundle).hash;
const report=(extra:any={})=>file('translation-report.json',{source_hash:SOURCE_HASH,target_locale:'de-DE',changed_files:['index.html'],css_changes:[],replaced_media:[],kept_untranslated:[{text:merchant.name,reason:'firma'}],...extra});
// Nazwa produktu dla kasy i maili w języku rynku: tytuł strony to sama marka, więc czysta paczka podaje commerce.product_name.
const german=(paragraphs:string[],hero='JPEG-HERO',commerce?:Record<string,unknown>)=>({version:1 as const,...(commerce?{commerce}:{}),files:[file('index.html',doc('de',`<main><h1>Pompix</h1>${paragraphs.map(s=>`<p>${s}</p>`).join('')}<p class="price">Preis in Vorbereitung</p><p>Kostenloser Versand</p><button class="buy">Jetzt kaufen</button></main><footer><a href="regulamin.html">AGB</a></footer>`)),script,...legal('de','Kostenloser Versand. Preis beim Produkt.'),file('img/hero.jpg',hero),report()]});

describe.skipIf(!process.env.TEST_DATABASE_URL)('wersja językowa gotowego sklepu',()=>{
 let root:string,fake:FakeSrodowisko,product:string,source:string,orderId:string,commerceCalls:any[],paid:boolean,builds:number;
 const realFetch=globalThis.fetch;
 const dirty=german([...PL],'JPEG-HERO-CHANGED'),clean=german(DE,'JPEG-HERO',{product_name:'Akku-Reifenfüller'});
 const panel=async(body:Record<string,unknown>)=>{const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,data:await r!.json()};};
 const run=async(id:string)=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[id])).rows[0];
 const shop=(url:string)=>storefront(new Request(url,{headers:{host:'shops.localhost'}}));
 // Kraj wersji jest jawny: kraj produktu wybrany w panelu, nie rynek z nagłówka.
 const translate=async(extra:Record<string,unknown>={})=>panel({action:'translate',build_id:source,product_id:product,request_id:randomUUID(),market_id:'de-DE',...extra});
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-translation-'));fake=await fakeSrodowisko();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts,app_market_setting CASCADE');await baza().query("INSERT INTO app_market_setting(id,market_id) VALUES('global','pl-PL')");
  for(const [k,v] of Object.entries({STORE_BUILDER_SERVICE_KEY:key,ASSET_DIR:root,SRODOWISKO_URL:fake.url,SRODOWISKO_API_KEY:fake.apiKey,STORE_RESEND_API_KEY:'test-only'}))vi.stubEnv(k,v);
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;clearRatesCache();
  product=randomUUID();source=randomUUID();orderId=randomUUID();commerceCalls=[];paid=false;builds=0;
  // Gotowy sklep PL: opublikowany pod kupioną domeną pompix.example, z odebraną paczką na dysku.
  const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'main',$2,$3,'h','more-nutrition','2026-10-05.2',$4,'awaiting_instruction') RETURNING id",
   [randomUUID(),product,randomUUID(),{version:1,source:'main',product_id:product,template:{id:'more-nutrition',name:'More Nutrition',source_url:'https://example.com/template'},product_snapshot:{product_id:product,product:{name:'Pompka'},brand:{name:'Pompix'},assets:[],catalog_product:selected}}])).rows[0].id;
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,candidate_hash,published_hash,report,design_hash,design_completed_at,live_url) VALUES($1,$2,$3,'store-autonomy-2026-10-19.4','full','ready','sale',$4,$4,'{\"passed\":true}',$4,now(),'https://pompix.example/')",[source,draft,randomUUID(),SOURCE_HASH]);
  await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at,mail_ready,tls_ready,merchant) VALUES($1,'ready','pompix.example','kontakt@pompix.example',now(),true,true,$2)",[source,merchant]);
  for(const f of sourceBundle.files){const target=path.join(root,'store-builds',source,SOURCE_HASH,f.path);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,Buffer.from(f.base64,'base64'));}
  vi.spyOn(shipping,'marketQuote').mockResolvedValue({status:'ok',reason:null,country:'DE',ship_from:'CN',quantity:1,aliexpress_product_id:selected.product_id,sku_id:selected.sku_id,sku:{found:true,saleable:true,stock:50,price:20.5,currency:'USD'},
   shipping:{service:'AliExpress Standard Shipping',amount:4.2,currency:'EUR',estimated:'8-14',min_days:8,max_days:14,compared_fx:null},error:null,checked_at:new Date().toISOString(),source:'test'});
  providers.resend.mockReset();
  providers.resend.mockImplementation(async(p:string)=>{
   if(p.startsWith('/emails/receiving?'))return {data:paid?[{id:'rcv_de',to:['kontakt@pompix.example']}]:[],has_more:false};
   if(p==='/emails/receiving/rcv_de')return {id:'rcv_de',from:'Pompix <kontakt@pompix.example>',to:['kontakt@pompix.example'],subject:'Pompix — Bestellbestätigung',text:'Vielen Dank für Ihre Bestellung.',created_at:new Date().toISOString(),message_id:'<de@pompix.example>',
    headers:{From:'Pompix <kontakt@pompix.example>','Reply-To':'kontakt@pompix.example',To:'kontakt@pompix.example','X-Store-Order-ID':orderId,'X-Store-Receipt':createHmac('sha256',key).update(`store-mail:${(await translation()).id}:${orderId}:confirmation`).digest('hex')}};
   throw Error('Unexpected Resend '+p);
  });
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
   const u=String(url);if(u.startsWith(fake.url))return realFetch(url,init);
   if(u.startsWith('https://api.nbp.pl/'))return Response.json(NBP);
   if(u!==COMMERCE)throw Error('Unexpected URL '+u);
   const body=JSON.parse(init.body);commerceCalls.push(body);
   if(body.action==='readiness')return Response.json({stripe_live:true,stripe_test:true,test_webhook:true,resend:true,test_email:true});
   if(body.action==='prepare')return Response.json({test_store_id:randomUUID(),live_store_id:randomUUID()});
   if(body.action==='identity')return Response.json({domain:body.domain,contact_email:body.contact_email,verified:true});
   if(body.action==='offer')return Response.json({offer:{...body.offer,test_price_id:'price_test_de'}});
   if(body.action==='name')return Response.json({offer:{name:body.name,product_name:body.product_name},changed:true});
   if(body.action==='offer_view'){const o=commerceCalls.filter(c=>c.action==='offer').at(-1).offer;return Response.json({price:o.regular_amount,currency:'EUR',regular_price:null,lowest_30d:null,discount_pct:null,free_shipping:true});}
   if(body.action==='status')return Response.json({orders:paid?[{id:orderId,status:'payment_succeeded',paid_at:new Date().toISOString()}]:[],emails:paid?[{store_order_id:orderId,kind:'confirmation',provider_last_event:'delivered',verified_at:new Date().toISOString()}]:[]});
   if(body.action==='publish')return Response.json({live_url:body.live_url,store_id:randomUUID()});
   throw Error('Unexpected commerce action '+body.action);
  }));
  // Opus oddaje najpierw paczkę z polskimi zdaniami i podmienionym zdjęciem (serwer odsyła do poprawki), potem czyste tłumaczenie;
  // Codex odbiera wersję czternastoma sprawdzeniami.
  fake.autopilot((r:FakeRun,s:FakeSession)=>{
   if(s.body.agent==='claude')fake.finish(r.run_id,{state:'succeeded',files:{'store-bundle.json':++builds===1?dirty:clean}});
   else void translation().then(t=>fake.finish(r.run_id,{state:'succeeded',files:{'store-review.json':{version:2,build_id:t.id,candidate_hash:t.candidate_hash,passed:true,checks:launchReviewChecks.map(name=>({name,passed:true,evidence:['evidence/pair.png'],details:'Sprawdzono '+name})),issues:[]},'evidence/pair.png':'png'}}));
  });
 });
 const translation=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE translation_of=$1 ORDER BY created_at DESC LIMIT 1',[source])).rows[0];
 const tick=async(n:number)=>{for(let i=0;i<n;i++){await storeBuildTick();await new Promise(r=>setTimeout(r,5));}};

 it('z gotowego sklepu PL powstaje wersja DE pod tą samą domeną: tłumaczenie paczki, sprawdzenia, odbiór i publikacja',async()=>{
  // Rynek z nagłówka panelu nie decyduje o kraju wersji — zostaje Polska, wersja idzie na Niemcy z kliknięcia.
  const requestId=randomUUID(),first=await translate({request_id:requestId});
  expect(first.status).toBe(202);expect(first.data.created).toBe(true);
  const id=first.data.build.id;
  expect(await run(id)).toMatchObject({build_mode:'full',sale_stage:'sale',status:'queued',build_effort:'high',translation_of:source,translation_source_hash:SOURCE_HASH,design_hash:SOURCE_HASH,market_id:'de-DE',instruction_version:STORE_TRANSLATION_INSTRUCTION_VERSION});
  expect((await baza().query('SELECT domain,path,owner_build_id FROM store_market_routes WHERE build_id=$1',[id])).rows[0]).toEqual({domain:'pompix.example',path:'de-de',owner_build_id:source});
  // To samo kliknięcie (ten sam request_id) nie tworzy drugiej budowy; nowe zlecenie tej samej wersji w trakcie — odmowa.
  expect((await translate({request_id:requestId})).data).toMatchObject({created:false,build:{id}});
  expect((await translate({request_id:requestId,market_id:'cs-CZ'})).data.error).toContain('innej wersji językowej');
  const busy=await translate();expect(busy.status).toBe(409);expect(busy.data.error).toContain('w przygotowaniu');
  // Bez nowej domeny: launch to domena właściciela ze ścieżką rynku.
  expect((await panel({action:'launch_status',build_id:id,product_id:product})).data).toMatchObject({launch:{domain:'pompix.example',path:'de-de',shared_from:source},quotes:[],translation:{source_build_id:source,source_market:'pl-PL',market:'de-DE'}});
  const ctx=await buildContext(id);
  expect(ctx.translation).toMatchObject({source_build_id:source,source_hash:SOURCE_HASH,source_url:`${SHOP}/s/${source}/${SOURCE_HASH}/`,source_market:{id:'pl-PL'},target_market:{id:'de-DE'},image_replacements_left:12});
  const sourceFiles=await (await storeInput(new Request(ctx.translation!.source_bundle_url),id,'translation-source')).json();
  expect(sourceFiles.files.map((f:any)=>f.path).sort()).toEqual(sourceBundle.files.map(f=>f.path).sort());

  await tick(1);expect(await run(id),JSON.stringify((await run(id)).error)).toMatchObject({status:'building'});
  expect(commerceCalls.map(c=>c.action)).toEqual(['readiness','prepare','identity','offer']);
  expect(commerceCalls[1].market).toMatchObject({id:'de-DE',currency:'EUR'});expect(commerceCalls[2]).toMatchObject({domain:'pompix.example',contact_email:'kontakt@pompix.example'});
  expect(commerceCalls[3].offer).toMatchObject({currency:'eur',shipping_countries:['DE'],merchant:expect.objectContaining({privacy_url:'https://pompix.example/de-de/privacy.html'})});
  // Higgsfield i inne płatne narzędzia są zamknięte dla wersji językowej.
  const mcp=await storeMcp(new Request('http://app/api/store-builder/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'reserve_operation',arguments:{build_id:id,capability:buildCapability(id),operation_key:'video-1',tool:'higgsfield.generate_video',arguments:{},reserved_usd:1}}})}));
  const refused=(await mcp.json()).result;expect(refused.isError).toBe(true);expect(refused.content[0].text).toContain('nie używa Higgsfielda');

  await tick(8);
  const sessions=[...fake.sessions.values()],builder=sessions.find(s=>s.body.agent==='claude')!;
  expect(builder.body).toMatchObject({agent:'claude',effort:'high',metadata:{instruction_version:STORE_TRANSLATION_INSTRUCTION_VERSION}});
  expect(builder.body.instructions).toContain('WERSJI JĘZYKOWEJ');expect(builder.body.instructions).toContain('pl-PL (język polski) → ta budowa de-DE (język niemiecki');
  expect(builder.body.instructions).toContain('RYNEK SKLEPU');expect(builder.body.prompt).toContain('translation-source');expect(builder.body.prompt).not.toContain('CIĄGŁOŚĆ RUCHU');
  // Pierwsza paczka: zdania bez tłumaczenia i niezgłoszona zmiana zdjęcia wracają do tej samej sesji przed płatnym odbiorem.
  const repair=fake.calls.find(c=>c.method==='POST'&&c.path===`/v1/sessions/${builder.session_id}/messages`)!;
  expect(repair.body.prompt).toContain('server_checks_failed');expect(repair.body.prompt).toContain('commerce.product_name');expect(repair.body.prompt).toContain('Zdania pozostawione w języku źródła (3)');expect(repair.body.prompt).toContain('img/hero.jpg (changed)');
  const reviewer=sessions.find(s=>s.body.agent==='codex')!;
  expect(reviewer.body).toMatchObject({browser:true});expect(reviewer.body).not.toHaveProperty('computer_use');expect(reviewer.body.instructions).toContain('WERSJA JĘZYKOWA pełnego sklepu');
  const accepted=await run(id);
  expect(accepted).toMatchObject({status:'awaiting_publish',candidate_hash:validateBundle(clean).hash,candidate_url:`https://pompix.example/de-de/__review/${validateBundle(clean).hash}/`});
  expect(accepted.server_checks).toMatchObject({passed:true,translation:{report:true,media_changes:[],identical_count:0}});
  // Kasa i maile wersji DE pod nazwą z paczki, przed odbiorem — nie pod polską roboczą nazwą z panelu.
  expect(commerceCalls.filter(c=>c.action==='name')).toEqual([{action:'name',build_id:id,name:expect.stringMatching(/ - Akku-Reifenfüller$/),product_name:'Akku-Reifenfüller'}]);
  expect(accepted.offer).toMatchObject({offer:{name:expect.stringMatching(/ - Akku-Reifenfüller$/),product_name:'Akku-Reifenfüller'},product_name:{name:'Akku-Reifenfüller',source:'bundle',hash:validateBundle(clean).hash}});

  // Potwierdzenie przychodzi na wspólne kontakt@pompix.example, podpisane id wersji DE — Poczta przypisuje je tej wersji.
  paid=true;await inboxTick();
  expect((await baza().query("SELECT build_id,order_build_id,verified_order_id FROM store_inbox_messages WHERE provider_id='rcv_de'")).rows[0]).toEqual({build_id:source,order_build_id:id,verified_order_id:orderId});
  expect((await panel({action:'launch_status',build_id:id,product_id:product})).data.receipt).toMatchObject({subject:'Pompix — Bestellbestätigung'});
  expect((await panel({action:'publish_approve',build_id:id,product_id:product})).status).toBe(202);
  await tick(2);
  expect(await run(id)).toMatchObject({status:'ready',live_url:'https://pompix.example/de-de/',published_hash:validateBundle(clean).hash});
  const live=await (await shop(`${SHOP}/d/pompix.example/de-de/`))!.text();
  expect(live).toContain(DE[0]);expect(live).toContain('hreflang="de-DE" href="https://pompix.example/de-de/"');expect(live).toContain('hreflang="x-default" href="https://pompix.example/"');
  expect(await (await shop(`${SHOP}/d/pompix.example/`))!.text()).toContain(PL[0]);
 });

 it('odmawia z powodem: ten sam rynek, brak kraju (stara karta), nieodebrany sklep i brak domeny',async()=>{
  const same=await translate({market_id:'pl-PL'});expect(same.status).toBe(409);expect(same.data.error).toContain('Wybierz inny kraj wersji językowej');
  // Stara karta bez kraju (dawniej rynek z nagłówka) dostaje powód zamiast wersji na rynek główny nagłówka.
  await saveMarketSetting('de-DE',(await marketSetting()).revision,'panel');
  const legacy=await translate({market_id:undefined,market_revision:(await marketSetting()).revision});expect(legacy.status).toBe(409);expect(legacy.data.error).toContain('Wybierz kraj wersji językowej');
  expect((await translate({market_id:'xx-XX'})).data.error).toContain('Nieznany rynek');
  await baza().query("UPDATE store_build_runs SET status='building' WHERE id=$1",[source]);
  expect((await translate()).data.error).toContain('po zaliczonym odbiorze');
  await baza().query("UPDATE store_build_runs SET status='ready' WHERE id=$1",[source]);await baza().query('UPDATE store_launches SET purchased_at=NULL WHERE build_id=$1',[source]);
  expect((await translate()).data.error).toContain('nie ma jeszcze kupionej domeny');
  expect(await translation()).toBeUndefined();
  // Panel widzi, z których sklepów da się zrobić wersję językową.
  expect((await panel({action:'list',product_id:product})).data.builds[0]).toMatchObject({id:source,can_translate:true,translation_of:null});
 });
});
