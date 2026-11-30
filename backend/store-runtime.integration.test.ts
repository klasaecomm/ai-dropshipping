import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';
import {baza,initDb,closeDb} from './db';
import {launchBuild as launchWithDomain,selectTrialPair,holdTrialBatch,storeBuildTick,storefront,buildCapability,buildContext,setManualPrice,PRICE_WAIT} from './store-runtime';
import * as preparation from './store-product-preparation';
// These regression fixtures represent pre-domain builds; launch integration tests cover the new gate.
async function launchBuild(...args:Parameters<typeof launchWithDomain>){const row=await launchWithDomain(...args);await baza().query('DELETE FROM store_launches WHERE build_id=$1',[row.id]);await baza().query("UPDATE store_build_runs SET sale_stage='sale' WHERE id=$1",[row.id]);return {...row,sale_stage:'sale'};}
import {storeBuilderHandler} from './store-builder';
import {storeMcp,storeInput} from './store-mcp';
import {validateBundle,acceptReview,reviewChecks,visualReviewChecks,AgentOutputRejected} from './store-bundle';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
import {STORE_VISUAL_INSTRUCTION_VERSION} from './store-instructions';
const key='integration-service-key-at-least-32-characters';
const bundle={version:1,files:[{path:'index.html',base64:Buffer.from('<h1>Product</h1>').toString('base64')}]};
it('rejects path traversal, missing index, duplicate paths and malformed base64',()=>{
 for(const value of [{version:1,files:[{path:'../index.html',base64:'YQ=='}]},{version:1,files:[{path:'asset.js',base64:'YQ=='}]},{version:1,files:[...bundle.files,...bundle.files]},{version:1,files:[{path:'index.html',base64:'garbage'}]}])expect(()=>validateBundle(value)).toThrow();
});
const report=(id:string,hash:string,passed:boolean)=>({version:1,build_id:id,candidate_hash:hash,passed,checks:reviewChecks.map(name=>({name,passed,evidence:['proof.txt'],details:'Verified '+name})),issues:passed?[]:[{severity:'major',description:'Wrong motion',steps:'Scroll',expected:'Reference',actual:'Jump'}]});
it('binds review to exact candidate, all checks and actual evidence',()=>{
 const id=randomUUID(),hash=validateBundle(bundle).hash,r=report(id,hash,true);
 expect(acceptReview(r,id,hash,['proof.txt']).passed).toBe(true);
 expect(()=>acceptReview(r,id,'0'.repeat(64),['proof.txt'])).toThrow();
 expect(()=>acceptReview(r,id,hash,[])).toThrow();
 expect(()=>acceptReview({...r,checks:r.checks.map(()=>r.checks[0])},id,hash,['proof.txt'])).toThrow();
 expect(acceptReview({...r,checks:r.checks.map((x,i)=>({...x,passed:i!==0}))},id,hash,['proof.txt']).passed).toBe(false);
});
it('accepts issue steps written as a list by joining them instead of rejecting the whole review',()=>{
 const id=randomUUID(),hash=validateBundle(bundle).hash,r=report(id,hash,false);
 const listed={...r,issues:[{...r.issues[0],steps:['Otwórz stronę','Przewiń do stopki'],expected:['Regulamin']}]};
 const accepted=acceptReview(listed,id,hash,['proof.txt']);
 expect(accepted.issues[0]).toMatchObject({steps:'Otwórz stronę\nPrzewiń do stopki',expected:'Regulamin',actual:'Jump'});
 expect(()=>acceptReview({...r,issues:[{...r.issues[0],steps:[1,2]}]},id,hash,['proof.txt'])).toThrow();
});
it('drops a mistyped evidence name when the check keeps delivered proof, but not a passed check without any',()=>{
 const id=randomUUID(),hash=validateBundle(bundle).hash,r=report(id,hash,true);
 const accepted=acceptReview({...r,checks:r.checks.map((x,i)=>i===0?{...x,evidence:['proof.txt','scene-2050.png']}:x)},id,hash,['proof.txt']);
 expect(accepted.passed).toBe(true);expect(accepted.checks[0]).toMatchObject({evidence:['proof.txt'],missing_evidence:['scene-2050.png']});
 expect(accepted.checks[1]).not.toHaveProperty('missing_evidence');
 expect(()=>acceptReview({...r,checks:r.checks.map((x,i)=>i===0?{...x,evidence:['scene-2050.png']}:x)},id,hash,['proof.txt'])).toThrow(`Brak artefaktów dowodowych odbioru: ${r.checks[0].name} (nieoddane: scene-2050.png)`);
 expect(()=>acceptReview({...r,version:7},id,hash,['proof.txt'])).toThrow(AgentOutputRejected);
 expect(()=>validateBundle({...bundle,operator_edits_applied:['n1']})).toThrow(/operator_edits_applied/);
});
describe.skipIf(!process.env.TEST_DATABASE_URL)('persistent autonomous store orchestration',()=>{
 // Kroki budowy idą do udawanego środowiska wykonawczego (ten sam kontrakt /v1 co środowisko uruchomieniowe agentów); globalny
 // fetch obsługuje tylko backend commerce, a każde inne wywołanie (np. dawna bramka środowiska) oblewa test.
 let root:string;let fake:FakeSrodowisko;let product:string;let draft:any;let calls:any[];let buildId:string;let reviews=0;let payment=true;let integrationsReady=true;let prepareFailure=0;
 const realFetch=globalThis.fetch;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-runtime-'));fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');
  await baza().query('DELETE FROM store_trial_batches');
  // Nowa budowa bierze globalny profil rynku; inne pliki testów zostawiają w bazie inny kraj.
  await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL']) ON CONFLICT(id) DO UPDATE SET market_id=EXCLUDED.market_id,market_ids=EXCLUDED.market_ids");
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY',key);vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);vi.stubEnv('ASSET_DIR',root);
  bundle.files.splice(1);product=randomUUID();calls=[];reviews=0;payment=true;integrationsReady=true;prepareFailure=0;
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;
  // „Worker”: Opus oddaje paczkę, Codex za pierwszym razem oblewa odbiór, za drugim zalicza (raport z BOM — Codex na Windows).
  fake.autopilot((run:FakeRun,session:FakeSession)=>{
   if(session.body.agent!=='codex')return void fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':bundle}});
   const r=report(buildId,validateBundle(bundle).hash,++reviews>1),visual=session.body.metadata?.instruction_version===STORE_VISUAL_INSTRUCTION_VERSION;
   fake.finish(run.run_id,{state:'succeeded',files:{'store-review.json':Buffer.from('\uFEFF'+JSON.stringify(visual?{...r,version:3,checks:r.checks.filter(c=>visualReviewChecks.includes(c.name))}:r)),'proof.txt':'actual proof'}});
  });
  // Koszt AliExpress w PLN (cena serwera bez kursu NBP): (20 + 4,49) × 4 = 97,96 → 97,99 zł.
  const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:product,product:{name:'Fixture'},catalog_product:{price:20,currency:'PLN',shipping_cost:4.49,shipping_currency:'PLN',shipping_options:[{serviceName:'AE_STD',errorCode:'0',estimatedDeliveryTime:'7-12day',freightAmount:4.49,freightCurrency:'PLN'}]}}})}));draft=(await r!.json()).draft;
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
   const u=String(url);if(u.startsWith(fake.url))return realFetch(url,init);
   // Kurs NBP: cena liczy cło i opłaty UE w euro także przy koszcie w złotych.
   if(u.startsWith('https://api.nbp.pl/'))return Response.json([{table:'A',effectiveDate:'2026-11-16',rates:[{code:'USD',mid:4},{code:'EUR',mid:4.4},{code:'CNY',mid:.56}]}]);
   const body=init.body?JSON.parse(init.body):{};calls.push({url:u,body,headers:init.headers});
   if(!u.includes('store-builder-commerce'))throw Error('Unexpected URL '+u);
   if(body.action==='prepare'&&prepareFailure)return Response.json({error:'Backend unavailable'},{status:prepareFailure});
   if(body.action==='readiness')return Response.json({stripe_live:true,stripe_test:integrationsReady,test_webhook:integrationsReady,resend:true,test_email:true});
   if(body.action==='status')return Response.json({orders:payment?[{id:'order',status:'payment_succeeded',paid_at:'today'}]:[],emails:[{store_order_id:'order',kind:'confirmation',provider_last_event:'delivered',verified_at:'today'}]});
   return Response.json(body.action==='publish'?{live_url:body.live_url}:{test_store_id:randomUUID(),live_store_id:randomUUID()});
  }));
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 const posts=()=>fake.calls.filter(c=>c.method==='POST');
 const agentOf=(c:any)=>c.path==='/v1/sessions'?c.body.agent:fake.sessions.get(c.path.split('/')[3])?.body.agent;
 // Zlecenia Opusa (nowa sesja budowy albo wiadomość w niej) i odbiory Codexa; replay tym samym kluczem to nadal jedno zlecenie.
 const buildPosts=()=>posts().filter(c=>agentOf(c)==='claude');
 const reviewPosts=()=>posts().filter(c=>agentOf(c)==='codex');
 const dispatched=()=>fake.runs.size;
 const sessionFor=(agent:string)=>[...fake.sessions.values()].filter(x=>x.body.agent===agent);
 const row=async()=> (await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[buildId])).rows[0];
 // Sklep PL sprzedaje dopiero po cenie zatwierdzonej przez operatorkę; bez niej czeka w kroku „Cena” (PRICE_WAIT).
 // Operatorka wpisuje cenę 97,99 zł (przelicznik daje tylko propozycję).
 const approvePrice=()=>setManualPrice('main',{build_id:buildId,product_id:product,steps:[9799]});
 const trialRun=async(batch:string)=>{
  const trialProduct=randomUUID();
  const response=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:trialProduct,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:trialProduct,product:{name:'Trial'}}})}));
  const d=(await response!.json()).draft;
  return launchWithDomain('main',{draft_id:d.id,product_id:d.product_id,request_id:randomUUID(),build_mode:'visual_preview',trial_batch:batch});
 };
 it('status and restored list show the pending prerequisite instead of claiming Opus is building',async()=>{
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await baza().query("UPDATE store_build_runs SET status='building',error='Najpierw przygotuj dane w panelu produktu: zatwierdzenie marki' WHERE id=$1",[buildId]);
  for(const action of ['status','list']){
   const response=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action,product_id:product,build_id:buildId})}));
   const data=await response!.json(),current=action==='status'?data.build:data.builds[0];
   expect(current.status).toBe('building');expect(current.display_status).toContain('zatwierdzenie marki');
  }
 });
 it('admits only the selected two builds and keeps the next pair waiting after completion',async()=>{
  const a=await trialRun('pair-test'),b=await trialRun('pair-test'),c=await trialRun('pair-test');
  await selectTrialPair('main','pair-test',[a.id,b.id]);
  for(let i=0;i<6;i++)await storeBuildTick();
  expect(posts().filter(c=>c.path==='/v1/sessions'&&c.body.agent==='claude')).toHaveLength(2);
  expect((await baza().query('SELECT count(*) FROM store_build_steps WHERE build_id=$1',[c.id])).rows[0].count).toBe('0');
  await expect(selectTrialPair('main','pair-test',[a.id,c.id])).rejects.toThrow('aktywnej pary');
  await baza().query("UPDATE store_build_runs SET status='ready' WHERE id=ANY($1::uuid[])",[[a.id,b.id]]);
  for(let i=0;i<6;i++)await storeBuildTick();
  expect((await baza().query('SELECT count(*) FROM store_build_steps WHERE build_id=$1',[c.id])).rows[0].count).toBe('0');
  const gallery=await storefront(new Request('http://shops.localhost:8080/trials/pair-test/?json=1',{headers:{host:'shops.localhost'}}));
  expect((await gallery!.json()).builds.find((r:any)=>r.id===c.id).status).toContain('Twoją ocenę');
 });
 it('defers the chosen pair until reset and validates ownership and distinct builds',async()=>{
  const a=await trialRun('pair-delay'),b=await trialRun('pair-delay');
  await expect(selectTrialPair('ai','pair-delay',[a.id,b.id])).rejects.toThrow('Nieznana');
  await expect(selectTrialPair('main','pair-delay',[a.id,a.id])).rejects.toThrow('różne');
  await selectTrialPair('main','pair-delay',[a.id,b.id],new Date(Date.now()+3600000).toISOString());
  for(let i=0;i<4;i++)await storeBuildTick();expect(dispatched()).toBe(0);expect(calls).toHaveLength(0);expect(fake.calls).toHaveLength(0);
  await selectTrialPair('main','pair-delay',[a.id,b.id]);
  for(let i=0;i<4;i++)await storeBuildTick();expect(sessionFor('claude')).toHaveLength(2);
 });
 it('holds a selected pair durably without dispatch and rejects another panel owner',async()=>{
  const a=await trialRun('pair-hold'),b=await trialRun('pair-hold');await selectTrialPair('main','pair-hold',[a.id,b.id]);
  await expect(holdTrialBatch('ai','pair-hold')).rejects.toThrow('Nieznana');expect((await holdTrialBatch('main','pair-hold')).paused).toBe(true);
  for(let i=0;i<4;i++)await storeBuildTick();expect(calls).toHaveLength(0);expect(fake.calls).toHaveLength(0);
 });
 it('blocks AI VM dispatch and new launch when only AliExpress is ready',async()=>{
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Test','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'supplier','test','test','{}','completed',$3)",[randomUUID(),product,{selected_product:{ready:true,product_id:'ali',sku_id:'sku'}}]);
  await baza().query("UPDATE store_build_drafts SET source='ai',spec=jsonb_set(spec,'{source}','\"ai\"') WHERE id=$1",[draft.id]);
  buildId=(await launchWithDomain('ai',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  await storeBuildTick();expect(calls).toHaveLength(0);expect(fake.calls).toHaveLength(0);expect((await row()).error).toContain('marka i logo');expect((await row()).error).not.toContain('multimedia');
  const denied=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'launch',product_id:product,draft_id:draft.id,request_id:randomUUID()})}));expect(denied!.status).toBe(409);expect((await denied!.json()).missing).toContain('research');
 });
 it('continues sessions whose environment auto-resume ran out by itself, in the same session, without reusing an old key',async()=>{
  const a=await trialRun('pair-recovery'),b=await trialRun('pair-recovery');
  await selectTrialPair('main','pair-recovery',[a.id,b.id]);fake.autopilot(null);
  for(let i=0;i<4;i++)await storeBuildTick();
  const original=(await baza().query('SELECT gateway_session,srodowisko_run,request_key FROM store_build_steps WHERE build_id=$1',[a.id])).rows[0];
  for(const id of [a.id,b.id]){const step=(await baza().query('SELECT srodowisko_run FROM store_build_steps WHERE build_id=$1',[id])).rows[0];fake.finish(step.srodowisko_run,{state:'failed',error:{code:'rate_limit',message:'Run stopped: rate_limit'}});}
  for(let i=0;i<2;i++)await storeBuildTick();
  // Wyczerpane wznowienia środowiska to czekanie systemowe, nie blokada: sklep zostaje w budowie z terminem kontynuacji tej samej sesji.
  const waiting=(await baza().query('SELECT r.status,r.error,s.state,s.retry_after FROM store_build_runs r JOIN store_build_steps s ON s.build_id=r.id WHERE r.id=$1',[a.id])).rows[0];
  expect(waiting).toMatchObject({status:'building',state:'waiting'});
  expect(waiting.error).toMatch(/^Czeka na wznowienie w środowisku wykonawczym po limicie modelu · ponowienie o \d{2}:\d{2}$/);
  expect(new Date(waiting.retry_after).getTime()).toBeGreaterThan(Date.now());
  // Ponowny wybór pary w trakcie czekania niczego nie dubluje.
  await selectTrialPair('main','pair-recovery',[a.id,b.id]);
  for(let i=0;i<2;i++)await storeBuildTick();
  expect(posts().filter(c=>c.path===`/v1/sessions/${original.gateway_session}/messages`)).toHaveLength(0);
  // Po terminie serwer sam kontynuuje tę samą sesję jedną wiadomością pod nowym kluczem.
  await baza().query("UPDATE store_build_steps SET retry_after=now()-interval '1 second' WHERE build_id=$1",[a.id]);
  for(let i=0;i<4;i++)await storeBuildTick();
  const step=(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1',[a.id])).rows[0];
  expect(step.gateway_session).toBe(original.gateway_session);expect(step.request_key).not.toBe(original.request_key);
  expect(posts().filter(c=>c.path===`/v1/sessions/${original.gateway_session}/messages`)).toHaveLength(1);
  expect((await baza().query('SELECT status,error FROM store_build_runs WHERE id=$1',[a.id])).rows[0]).toMatchObject({status:'building',error:null});
 });
 it('builds and reviews a visual trial through the same VM sessions without commerce or domain approval',async()=>{
  buildId=(await launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview',trial_batch:'test-batch'})).id;
  expect((await baza().query('SELECT * FROM store_launches WHERE build_id=$1',[buildId])).rowCount).toBe(0);
  for(let i=0;i<14;i++)await storeBuildTick();
  const finished=await row();expect(finished.status).toBe('ready');expect(finished.live_url).toBe(finished.candidate_url);
  expect(finished.report.version).toBe(3);expect(finished.report.checks).toHaveLength(7);
  expect(calls.filter(c=>c.url.includes('store-builder-commerce'))).toHaveLength(0);
  expect(buildPosts()[0].body).toMatchObject({agent:'claude',model:'claude-opus-5-5',effort:'xhigh'});
  expect(reviewPosts()[0].body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'high',browser:true});
  const checkout=await storefront(new Request(finished.candidate_url+'checkout',{method:'POST',headers:{host:'shops.localhost','content-type':'application/json'},body:'{}'}));expect(checkout!.status).toBe(409);
  // Widok telefonu dla odbiorcy: kandydat w ramce 390×844 z tego samego hosta (cua nie ustawia rozmiaru okna).
  const mobile=await storefront(new Request(finished.candidate_url+'__mobile',{headers:{host:'shops.localhost'}}));expect(mobile!.status).toBe(200);
  const mobileHtml=await mobile!.text();expect(mobileHtml).toContain('<iframe src="./"');expect(mobileHtml).toContain('width:390px;height:844px');
  expect(mobile!.headers.get('content-security-policy')).toContain("frame-src 'self'");
  // Widok desktopu (okno odbiorcy 1280×639): ramka o prawdziwym viewporcie 1440×900, pomniejszona tylko transformacją;
  // jedyny skrypt strony ma hash w CSP (bez 'unsafe-inline'). Opublikowany sklep nie ma tej ścieżki.
  const desktop=await storefront(new Request(finished.candidate_url+'__desktop',{headers:{host:'shops.localhost'}}));expect(desktop!.status).toBe(200);
  const desktopHtml=await desktop!.text(),csp=desktop!.headers.get('content-security-policy')!;
  expect(desktopHtml).toContain('<iframe src="./"');expect(desktopHtml).toContain('width:1440px;height:900px');expect(desktopHtml).toContain("transform='scale('");
  const inline=/<script>([\s\S]*?)<\/script>/.exec(desktopHtml)![1];
  expect(csp).toContain(`script-src 'sha256-${createHash('sha256').update(inline).digest('base64')}'`);expect(csp).toContain("frame-src 'self'");expect(csp).not.toContain('unsafe-inline\'; frame');
  expect((await storefront(new Request(finished.candidate_url+'__desktop?skala=1',{method:'HEAD',headers:{host:'shops.localhost'}})))!.status).toBe(200);
  expect((await storefront(new Request(`http://shops.localhost:8080/s/${buildId}/live/__desktop`,{headers:{host:'shops.localhost'}})))!.status).toBe(404);
  const control=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'launch_status',build_id:buildId,product_id:product})}));expect(control!.status).toBe(409);
  const mcp=await storeMcp(new Request('http://app/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'configure_commerce',arguments:{build_id:buildId,capability:buildCapability(buildId)}}})}));expect((await mcp.json()).result.isError).toBe(true);
  const gallery=await storefront(new Request('http://shops.localhost:8080/trials/test-batch/?json=1',{headers:{host:'shops.localhost'}}));const listed=(await gallery!.json()).builds;expect(listed).toHaveLength(1);expect(listed[0].candidate_url).toBe(finished.candidate_url);expect(listed[0]).not.toHaveProperty('capability');
  // Poprawka to wiadomość w tej samej sesji budowy: sesja trzyma przypięty kontrakt, model i effort.
  const [buildSession]=sessionFor('claude');expect(sessionFor('claude')).toHaveLength(1);expect(buildPosts()[1].path).toBe(`/v1/sessions/${buildSession.session_id}/messages`);
 });
 const visualReport=(passed=true)=>{const r=report(buildId,validateBundle(bundle).hash,passed);return {...r,version:3,checks:r.checks.filter(c=>visualReviewChecks.includes(c.name))};};
 it('sends a rejected review report back to the reviewer once and keeps the evidence of the rejected run',async()=>{
  buildId=(await launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  // 1. przebieg odbiorcy: zaliczone sprawdzenie wskazuje tylko nieoddany plik; 2.: poprawiony raport wskazuje dowód z 1. przebiegu.
  fake.autopilot((run:FakeRun,session:FakeSession)=>{
   if(session.body.agent!=='codex')return void fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':bundle}});
   const r=visualReport();
   fake.finish(run.run_id,{state:'succeeded',files:++reviews===1?{'store-review.json':{...r,checks:r.checks.map((c,i)=>i===0?{...c,evidence:['scene-2050.png']}:c)},'proof.txt':'actual proof'}:{'store-review.json':r}});
  });
  for(let i=0;i<14;i++)await storeBuildTick();
  const done=await row();expect(done.status).toBe('ready');expect(done.report.passed).toBe(true);
  const [reviewer]=sessionFor('codex');expect(sessionFor('codex')).toHaveLength(1);expect(reviewPosts()).toHaveLength(2);
  const fix=reviewPosts()[1];expect(fix.path).toBe(`/v1/sessions/${reviewer.session_id}/messages`);
  expect(fix.body.prompt).toContain('POPRAWKA RAPORTU ODBIORU');expect(fix.body.prompt).toContain('scene-2050.png');expect(fix.body.prompt).toContain('proof.txt');
  expect(buildPosts()).toHaveLength(1);
 });
 it('blocks with the server reason when the corrected review report is rejected again',async()=>{
  buildId=(await launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  fake.autopilot((run:FakeRun,session:FakeSession)=>{
   if(session.body.agent!=='codex')return void fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':bundle}});
   fake.finish(run.run_id,{state:'succeeded',files:{'store-review.json':{...visualReport(),checks:[]}}});
  });
  for(let i=0;i<14;i++)await storeBuildTick();
  const blocked=await row();expect(blocked.status).toBe('blocked');expect(blocked.error).toMatch(/^Raport odbioru odrzucony także po poprawce: checks/);
  expect(reviewPosts()).toHaveLength(2);
 });
 it('returns a bundle that breaks the contract to Opus as a server check instead of blocking the build',async()=>{
  buildId=(await launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  let builds=0;
  fake.autopilot((run:FakeRun,session:FakeSession)=>{
   if(session.body.agent==='claude')return void fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':++builds===1?{...bundle,operator_edits_applied:['n1']}:bundle}});
   fake.finish(run.run_id,{state:'succeeded',files:{'store-review.json':visualReport(),'proof.txt':'actual proof'}});
  });
  for(let i=0;i<14;i++)await storeBuildTick();
  expect((await row()).status).toBe('ready');
  const repair=buildPosts()[1].body.prompt;expect(repair).toContain('server_checks_failed');expect(repair).toContain('operator_edits_applied');
 });
 it('accepts a review with a mistyped evidence name instead of blocking the build',async()=>{
  buildId=(await launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  fake.autopilot((run:FakeRun,session:FakeSession)=>{if(session.body.agent!=='codex')fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':bundle}});});
  for(let i=0;i<8&&!reviewPosts().length;i++)await storeBuildTick();
  const [reviewer]=sessionFor('codex'),r=visualReport();expect(reviewer).toBeTruthy();
  fake.finish(reviewer.runs[0].run_id,{state:'succeeded',files:{'store-review.json':{...r,checks:r.checks.map((c,i)=>i===0?{...c,evidence:['proof.txt','scene-2050.png']}:c)},'proof.txt':'actual proof'}});
  for(let i=0;i<3;i++)await storeBuildTick();
  const done=await row();expect(done.status).toBe('ready');expect(done.report.checks[0]).toMatchObject({evidence:['proof.txt'],missing_evidence:['scene-2050.png']});
  expect(reviewPosts()).toHaveLength(1);
 });
 it('builds and repairs with high effort only when the launch explicitly asks for it',async()=>{
  const request=randomUUID();
  buildId=(await launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:request,build_mode:'visual_preview',build_effort:'high'})).id;
  expect((await row()).build_effort).toBe('high');
  await expect(launchWithDomain('main',{draft_id:draft.id,product_id:product,request_id:request,build_mode:'visual_preview',build_effort:'xhigh'})).rejects.toThrow('wysiłku');
  for(let i=0;i<14;i++)await storeBuildTick();
  // Budowa i poprawki to jedna sesja Opusa z effortem z uruchomienia (poprawki są wiadomościami w tej sesji).
  expect(sessionFor('claude').map(x=>x.body.effort)).toEqual(['high']);expect(buildPosts().length).toBeGreaterThan(1);
  expect(reviewPosts()[0].body.effort).toBe('high');
 });
 it('automatically starts one shared supplier session and resumes missing source downloads before VM dispatch',async()=>{
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Test','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  await baza().query("UPDATE store_build_drafts SET source='ai',spec=jsonb_set(spec,'{source}','\"ai\"') WHERE id=$1",[draft.id]);
  buildId=(await launchWithDomain('ai',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  await storeBuildTick();await storeBuildTick();
  const supplier=(await baza().query("SELECT * FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[product])).rows;
  expect(supplier).toHaveLength(1);expect(supplier[0].status).toBe('queued');expect(calls).toHaveLength(0);expect(fake.calls).toHaveLength(0);
  expect((await row()).error).toContain('Automatyczne uzupełnianie');
  await baza().query("UPDATE app_sessions SET status='partial',step=2,result=$2 WHERE id=$1",[supplier[0].id,{missing_requirements:['Brak pobranego filmu.']}]);
  await storeBuildTick();expect((await baza().query('SELECT status FROM app_sessions WHERE id=$1',[supplier[0].id])).rows[0].status).toBe('queued');
  expect((await baza().query("SELECT count(*)::int AS count FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[product])).rows[0].count).toBe(1);expect(calls).toHaveLength(0);expect(fake.calls).toHaveLength(0);
 });
 it('keeps the selected AliExpress replacement authoritative and repairs stale product exports in the same session',async()=>{
  vi.spyOn(preparation,'preparedStoreProduct').mockResolvedValue({ready:true,missing:[],product:{product_id:product,sessions:[],fingerprint:'prepared-product-hash',brand:{},research:{},assets:[]}});
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Test','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  const selected={ready:true,product_id:'10050000000001',sku_id:'12000000000001',mode:'same_use_replacement',original_is_different_product:true,assets:[],details:{title:'Actual replacement'},details_asset_id:randomUUID()};
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'supplier','test','test','{}','completed',$3)",[randomUUID(),product,{selected_product:selected}]);
  await baza().query("UPDATE store_build_drafts SET source='ai',spec=jsonb_set(spec,'{source}','\"ai\"') WHERE id=$1",[draft.id]);
  buildId=(await launchWithDomain('ai',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  const ctx=await buildContext(buildId);expect(ctx.catalog_product).toMatchObject({product_id:selected.product_id,sku_id:selected.sku_id,original_is_different_product:true});expect(ctx.spec.product_snapshot.source_product_role).toBe('different_product_inspiration');
  const originalSystem='Pinned original visual trial contract';await baza().query('UPDATE store_build_runs SET instructions=$2 WHERE id=$1',[buildId,{build:originalSystem}]);
  await storeBuildTick();await storeBuildTick();const original=(await row()).build_session;
  expect(buildPosts()[0].body.instructions).toBe(originalSystem);
  await storeBuildTick();expect((await row()).status).toBe('repairing');expect((await row()).candidate_hash).toBeNull();
  bundle.files.push({path:'product-source.json',base64:Buffer.from(JSON.stringify({product_id:selected.product_id,sku_id:selected.sku_id,source_fingerprint:ctx.catalog_product.source_fingerprint,media_asset_ids:[]})).toString('base64')});
  bundle.files.push({path:'product-preparation.json',base64:Buffer.from(JSON.stringify({fingerprint:ctx.product_preparation.product.fingerprint})).toString('base64')});
  for(let i=0;i<14;i++)await storeBuildTick();
  expect((await row()).status).toBe('ready');expect(posts().some(c=>c.path===`/v1/sessions/${original}/messages`)).toBe(true);
  expect(sessionFor('claude').map(x=>x.body.instructions)).toEqual([originalSystem]);
 });
 it('kolory produktu trafiają do catalog_product i odcisku źródła; lista z jednym kolorem je usuwa',async()=>{
  vi.spyOn(preparation,'preparedStoreProduct').mockResolvedValue({ready:true,missing:[],product:{product_id:product,sessions:[],fingerprint:'prepared-product-hash',brand:{},research:{},assets:[]}});
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Test','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  const colour=(skuId:string,skuAttr:string,label:string)=>({skuId,skuAttr,label,offerSalePrice:9.63,currency:'USD',stock:40,saleable:true,imageUrl:`https://ae.example/${skuId}.jpg`});
  const selected={ready:true,product_id:'10050000000001',sku_id:'1',price:9.63,currency:'USD',mode:'exact',assets:[],selected_image_asset_id:randomUUID(),details:{title:'Fajka',variants:[colour('1','14:10','Red'),colour('2','14:175','Pink')]},details_asset_id:randomUUID()};
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'supplier','test','test','{}','completed',$3)",[randomUUID(),product,{selected_product:selected}]);
  await baza().query("UPDATE store_build_drafts SET source='ai',spec=jsonb_set(spec,'{source}','\"ai\"') WHERE id=$1",[draft.id]);
  buildId=(await launchWithDomain('ai',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
  // Kolor bez pobranego zdjęcia nie trafia do sklepu; po pobraniu (archiwum dostawcy) jest w catalog_product.
  expect((await buildContext(buildId)).catalog_product.color_options).toBeUndefined();
  const supplierId=(await baza().query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[product])).rows[0].id;
  await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,source_url) VALUES($1,$2,'source','pink.jpg','image/jpeg',20000,'pink','pink','https://ae.example/2.jpg')",[product,supplierId]);
  const ctx=await buildContext(buildId);
  expect(ctx.catalog_product.color_options.map((c:any)=>[c.sku_id,c.label,c.main])).toEqual([['1','Red',true],['2','Pink',false]]);
  await baza().query("INSERT INTO product_color_choices(product_id,offer_product_id,main_sku_id,sku_ids) VALUES($1,$2,'1','[\"1\"]')",[product,selected.product_id]);
  const single=await buildContext(buildId);
  expect(single.catalog_product.color_options).toBeUndefined();expect(single.catalog_product.source_fingerprint).not.toBe(ctx.catalog_product.source_fingerprint);
 });
 it('deduplicates launches, reconciles dispatch and repairs original Claude session before independent publication',async()=>{
  const request_id=randomUUID(),input={draft_id:draft.id,product_id:product,request_id};
  const launches=await Promise.all(Array.from({length:4},()=>launchBuild('main',input)));buildId=launches[0].id;expect(new Set(launches.map(x=>x.id)).size).toBe(1);
  await baza().query('UPDATE store_build_runs SET instructions=$2 WHERE id=$1',[buildId,{build:'Pinned original builder contract',review:'Pinned original reviewer contract'}]);
  await expect(launchBuild('ai',input)).rejects.toThrow();
  await approvePrice();
  await storeBuildTick();fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:503,code:'unavailable',message:'API restarting'});await storeBuildTick();expect((await row()).status).toBe('building');
  const firstCall=buildPosts().at(-1)!;expect(firstCall.body.instructions).toBe('Pinned original builder contract');expect(firstCall.body.prompt).toContain('PODGLĄD PODCZAS BUDOWY');await storeBuildTick();expect(buildPosts().at(-1)!.headers['idempotency-key']).toBe(firstCall.headers['idempotency-key']);expect(buildPosts().at(-1)!.body).toEqual(firstCall.body);
  const original=(await row()).build_session;expect(sessionFor('claude')).toHaveLength(1);
  // Oferta PL zapisana bez szacunku dostawy: gdy catalog_product ma szacunki dostaw, oferta odświeża się
  // przed kolejnym krokiem sprzedaży, nie dopiero przy publikacji.
  expect((await row()).offer.delivery).toMatchObject({country:'PL',min_days:7,max_days:12});
  await baza().query("UPDATE store_build_runs SET offer=offer-'delivery' WHERE id=$1",[buildId]);
  await baza().query(`UPDATE store_build_drafts SET spec=jsonb_set(spec,'{product_snapshot,catalog_product,shipping_options}',$2::jsonb) WHERE id=$1`,[draft.id,JSON.stringify([{serviceName:'GLS_ES',errorCode:'0',estimatedDeliveryTime:'2-9day',freightAmount:0,freightCurrency:'CNY'},{serviceName:'DHL_ES',errorCode:'0',estimatedDeliveryTime:'2-10day',freightAmount:0,freightCurrency:'CNY'}])]);
  await storeBuildTick();expect((await row()).status).toBe('reviewing');
  expect((await row()).offer.delivery).toMatchObject({country:'PL',min_days:2,max_days:10});
  expect(calls.filter(c=>c.body.action==='offer').at(-1)!.body.offer).toMatchObject({unit_amount:9799,delivery:{country:'PL',min_days:2,max_days:10}});
  await storeBuildTick();
  // Odbiór pełnego sklepu prosi tylko o przeglądarkę: Computer Use (zapas na pola karty Stripe) środowisko daje zawsze.
  const reviewCall=reviewPosts().at(-1)!;expect(reviewCall.body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'high',browser:true,instructions:'Pinned original reviewer contract'});expect(reviewCall.body).not.toHaveProperty('computer_use');
  await storeBuildTick();expect((await row()).status).toBe('repairing');await storeBuildTick();expect(posts().at(-1)!.path).toBe(`/v1/sessions/${original}/messages`);
  // Kontrakt odbioru zmienił się od założenia sesji odbiorcy (wdrożenie w trakcie budowy): kolejny odbiór idzie w nowej
  // sesji z aktualnym kontraktem, bo wiadomość w starej sesji nie zmienia jej instrukcji.
  const firstReview=(await row()).review_session;expect(sessionFor('codex')).toHaveLength(1);
  await baza().query("UPDATE store_build_steps SET request_body=jsonb_set(request_body,'{instructions}','\"Dawny kontrakt odbioru\"') WHERE build_id=$1 AND kind='review' AND gateway_session=$2",[buildId,firstReview]);
  // Zaliczony odbiór czeka na „Opublikuj” w panelu; bez kliknięcia nic nie idzie live.
  await storeBuildTick();await storeBuildTick();await storeBuildTick();expect((await row()).status).toBe('awaiting_publish');
  expect(sessionFor('codex')).toHaveLength(2);expect(sessionFor('codex').at(-1)!.body.instructions).toBe('Pinned original reviewer contract');
  expect(reviewPosts().some(c=>c.path===`/v1/sessions/${firstReview}/messages`)).toBe(false);
  await storeBuildTick();expect((await row()).status).toBe('awaiting_publish');expect(calls.filter(c=>c.body.action==='publish')).toHaveLength(0);
  const approve=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'publish_approve',build_id:buildId,product_id:product})}));
  expect(approve!.status).toBe(202);expect((await row())).toMatchObject({status:'publishing',publish_approved_by:'main:authenticated-panel'});
  await storeBuildTick();expect((await row()).status).toBe('ready');
  expect(calls.filter(c=>c.body.action==='publish')).toHaveLength(1);
  // Oferta serwera powstała przed budową z zatwierdzoną ceną 97,99 zł i ceną na start 130,99 zł (× 4/3); koszt z dostawą 24,49 zł.
  // Druga oferta to odświeżenie z terminem dostawy (wyżej); cena bez zmian, publikacja nie liczy jej ponownie.
  expect(calls.filter(c=>c.body.action==='offer').map(c=>c.body.offer)).toEqual([expect.objectContaining({unit_amount:9799,regular_amount:13099,currency:'pln',cogs_amount:2449,shipping_amount:0}),expect.objectContaining({unit_amount:9799,regular_amount:13099,delivery:expect.objectContaining({min_days:2,max_days:10})})]);
  const archived=(await baza().query('SELECT kind,storage_key,sha256 FROM store_file_manifest WHERE build_id=$1',[buildId])).rows;
  expect(archived.filter(f=>f.kind==='candidate')).toHaveLength(1);
  expect(archived.filter(f=>f.kind==='evidence')).toHaveLength(2);
  const shop=await storefront(new Request((await row()).live_url,{headers:{host:'shops.localhost'}}));expect(await shop!.text()).toContain('Product');
  // Opublikowany sklep nie ma ramki telefonu — tylko wersje do odbioru.
  const liveMobile=await storefront(new Request((await row()).live_url+'__mobile',{headers:{host:'shops.localhost'}}));expect(liveMobile!.status).toBe(404);
  // Panel osadza gotowy sklep w iframe; inne strony nie mogą.
  expect(shop!.headers.get('content-security-policy')).toContain("frame-ancestors 'self' http://localhost:8080;");
  const privateApi=await storefront(new Request('http://shops.localhost:8080/api/products',{headers:{host:'shops.localhost'}}));expect(privateApi!.status).toBe(404);
 });
 it('waits without spending and resumes the same build when sandbox is connected',async()=>{
  integrationsReady=false;
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('queued');expect((await row()).error).toContain('stripe_test');
  expect(dispatched()).toBe(0);expect(calls.some(c=>c.body.action==='prepare')).toBe(false);
  expect((await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id).toBe(buildId);
  // Gotowe integracje: sprzedaż czeka jeszcze na zatwierdzoną cenę, nadal bez zlecenia dla maszyny.
  integrationsReady=true;await storeBuildTick();
  expect(await row()).toMatchObject({status:'queued',error:PRICE_WAIT});expect(dispatched()).toBe(0);
  await approvePrice();await storeBuildTick();
  expect((await row()).status).toBe('building');expect((await row()).error).toBeNull();
  await storeBuildTick();expect(dispatched()).toBe(1);
 });
 it('serves the mobile reference only through the matching build capability',async()=>{
  // Nagrania szablonów nie są częścią repozytorium: bez nich test podstawia własny plik pod nazwą z katalogu.
  const file=draft.spec.template.mobile_video_file,stand=Buffer.from('mobile-reference');
  const own=!existsSync(path.join('reference-media',file));
  if(own){const dir=path.join(root,'reference');await mkdir(dir,{recursive:true});await writeFile(path.join(dir,file),stand);vi.stubEnv('STORE_REFERENCE_DIR',dir);}
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  const denied=await storeInput(new Request('http://app?capability=wrong'),buildId,'reference-mobile-video');expect(denied.status).toBe(401);
  const allowed=await storeInput(new Request('http://app?capability='+buildCapability(buildId)),buildId,'reference-mobile-video');expect(allowed.status).toBe(200);expect(allowed.headers.get('content-type')).toBe('video/mp4');
  const expected=own?createHash('sha256').update(stand).digest('hex'):draft.spec.template.mobile_sha256;
  expect(createHash('sha256').update(Buffer.from(await allowed.arrayBuffer())).digest('hex')).toBe(expected);
 });
 it('retries a temporary commerce outage using the same build and exactly one VM dispatch',async()=>{
  prepareFailure=503;buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;await approvePrice();
  await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('queued');expect((await row()).error).toContain('commerce');expect(dispatched()).toBe(0);
  expect((await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id).toBe(buildId);
  prepareFailure=0;await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('building');expect((await row()).error).toBeNull();expect(dispatched()).toBe(1);
 });
 it('keeps business errors blocked instead of retrying commerce indefinitely',async()=>{
  prepareFailure=422;buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('blocked');expect(dispatched()).toBe(0);
  expect(calls.filter(c=>c.body.action==='prepare')).toHaveLength(1);
 });
 it('termin wybranej oferty ponad 14 dni do 90 sklep przyjmuje sam, z ostrzeżeniem (wcześniej blokada)',async()=>{
  const catalog=(path:string,v:unknown)=>baza().query(`UPDATE store_build_drafts SET spec=jsonb_set(spec,'{product_snapshot,catalog_product,${path}}',$2::jsonb) WHERE id=$1`,[draft.id,JSON.stringify(v)]);
  // Ponad 90 dni: konkretna blokada terminu, także bez wybranej oferty i SKU.
  await catalog('shipping_options',[{serviceName:'AE_STD',errorCode:'0',estimatedDeliveryTime:'60-95day',freightAmount:4.49,freightCurrency:'PLN'}]);
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('blocked');expect((await row()).error).toContain('trwa do 95 dni, a sklep przyjmuje dostawę najdłużej do 90 dni');expect(calls.some(c=>c.body.action==='offer')).toBe(false);
  await baza().query('DELETE FROM store_build_runs WHERE id=$1',[buildId]);
  // Termin do 90 dni przechodzi sam także bez wybranego SKU (bez przypięcia) — do zatwierdzenia ceny.
  await catalog('shipping_options',[{serviceName:'AE_STD',errorCode:'0',estimatedDeliveryTime:'12-20day',freightAmount:4.49,freightCurrency:'PLN'}]);
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('queued');expect((await row()).error).toMatch(/^Cena czeka na Twoje zatwierdzenie/);
  expect((await row()).offer.delivery_promise).toMatchObject({max_days:20,text:'Wysyłka w 1 dzień roboczy, dostawa do 20 dni',basis:'selected_offer'});
  await baza().query('DELETE FROM store_build_runs WHERE id=$1',[buildId]);
  await catalog('product_id','1005000000500070');await catalog('sku_id','12000000000500120');
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  // Sklep idzie dalej — do zatwierdzenia ceny przez operatorkę, jak każda oferta PL.
  expect((await row()).status).toBe('queued');expect((await row()).error).toMatch(/^Cena czeka na Twoje zatwierdzenie/);
  const offer=(await row()).offer;
  expect(offer.delivery).toMatchObject({country:'PL',max_days:20});expect(offer.delivery_warning).toContain('trwa do 20 dni');
  expect(offer.delivery_confirmation).toMatchObject({confirmed_by:'selected_offer',product_id:'1005000000500070',sku_id:'12000000000500120',country:'PL',max_days:14,estimate_max_days:20});
  expect(offer.pricing).toBeTruthy();
 });
 it('dłuższy termin wybranej oferty idzie do klienta: oferta, polecenie Opusa i odbiorcy; zmiana terminu odświeża ofertę, nieznany termin blokuje',async()=>{
  const catalog=(path:string,v:unknown)=>baza().query(`UPDATE store_build_drafts SET spec=jsonb_set(spec,'{product_snapshot,catalog_product,${path}}',$2::jsonb) WHERE id=$1`,[draft.id,JSON.stringify(v)]);
  const shipping=(time:string)=>catalog('shipping_options',[{serviceName:'AE_STD',errorCode:'0',estimatedDeliveryTime:time,freightAmount:4.49,freightCurrency:'PLN'}]);
  await catalog('product_id','1005000000500070');await catalog('sku_id','12000000000500120');
  // Bez terminu w dniach („90” to nie dni) sklep nie wymyśla obietnicy: konkretna blokada, którą rozpoznaje panel i odświeżenie oferty.
  await shipping('90');
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  expect((await row()).status).toBe('blocked');expect((await row()).error).toMatch(/^AliExpress nie podał terminu dostawy do kraju PL w dniach dla wybranej oferty 1005000000500070/);
  expect(calls.some(c=>c.body.action==='offer')).toBe(false);
  await baza().query('DELETE FROM store_build_runs WHERE id=$1',[buildId]);
  await shipping('12-20day');
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();
  const promise={max_days:20,text:'Wysyłka w 1 dzień roboczy, dostawa do 20 dni',basis:'selected_offer'};
  expect((await row()).offer.delivery_promise).toEqual(promise);expect((await row()).offer.delivery_warning).toContain('klienci widzą „Wysyłka w 1 dzień roboczy, dostawa do 20 dni”');
  await setManualPrice('main',{build_id:buildId,product_id:product,steps:[9999]});
  for(let i=0;i<4&&!buildPosts().length;i++)await storeBuildTick();
  const ctx=await buildContext(buildId);
  expect(ctx.offer).toMatchObject({delivery_promise:{...promise,note:expect.stringContaining('zastępuje stałą zasadę „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”')}});
  // Sesja z dawnym kontraktem („zawsze do 14 dni”) dostaje termin w poleceniu kroku; nowy kontrakt wskazuje pole oferty.
  const build=buildPosts()[0].body;expect(build.prompt).toContain('TERMIN DOSTAWY TEGO SKLEPU');expect(build.prompt).toContain('„Wysyłka w 1 dzień roboczy, dostawa do 20 dni”');
  expect(build.instructions).toContain('context.offer.delivery_promise.text');
  for(let i=0;i<6&&!reviewPosts().length;i++)await storeBuildTick();
  expect(reviewPosts()[0].body.prompt).toContain('TERMIN DOSTAWY TEGO SKLEPU');
  // Odświeżona oferta zmienia termin dla klientów (20 → 25 dni): nowa wycena przed kolejnym krokiem, ta sama cena ręczna.
  const offers=()=>calls.filter(c=>c.body.action==='offer');const before=offers().length;
  await shipping('12-25day');await storeBuildTick();
  expect((await row()).offer.delivery_promise).toMatchObject({max_days:25,text:'Wysyłka w 1 dzień roboczy, dostawa do 25 dni'});
  expect(offers().length).toBe(before+1);expect(offers().at(-1).body.offer).toMatchObject({unit_amount:9999,delivery:{max_days:25}});
  // Inny szacunek w tym samym terminie (12–25 → 15–25) nie wycenia oferty od nowa.
  await shipping('15-25day');await storeBuildTick();expect(offers().length).toBe(before+1);
 });
 it('termin przypięty do odebranej wersji: publikacja nie podmienia go terminem z katalogu, brak terminu nie jest dawnym, edycja opublikowanego sklepu nie zmienia oferty live',async()=>{
  const catalog=(path:string,v:unknown)=>baza().query(`UPDATE store_build_drafts SET spec=jsonb_set(spec,'{product_snapshot,catalog_product,${path}}',$2::jsonb) WHERE id=$1`,[draft.id,JSON.stringify(v)]);
  const shipping=(time:string)=>catalog('shipping_options',[{serviceName:'AE_STD',errorCode:'0',estimatedDeliveryTime:time,freightAmount:4.49,freightCurrency:'PLN'}]);
  await catalog('product_id','1005000000500070');await catalog('sku_id','12000000000500120');await shipping('12-20day');
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();await setManualPrice('main',{build_id:buildId,product_id:product,steps:[9999]});
  for(let i=0;i<30&&(await row()).status!=='awaiting_publish';i++)await storeBuildTick();
  const accepted=await row(),promise20={max_days:20,text:'Wysyłka w 1 dzień roboczy, dostawa do 20 dni',basis:'selected_offer'};
  expect(accepted.status).toBe('awaiting_publish');expect(accepted.delivery_promises).toEqual({[accepted.candidate_hash]:promise20});
  const offers=()=>calls.filter(c=>c.body.action==='offer'),before=offers().length;
  const publish=async()=>{await baza().query("UPDATE store_build_runs SET status='publishing',publish_approved_at=now(),error=NULL WHERE id=$1",[buildId]);await storeBuildTick();return row();};
  // Brak terminu w dniach („90”) nie potwierdza dawnego terminu: publikacja staje, zanim cokolwiek zmieni ofertę (termin, cena, SKU).
  await shipping('90');
  const unknown=await publish();expect(unknown).toMatchObject({status:'blocked',published_hash:null});expect(unknown.error).toMatch(/^Publikacja wstrzymana, oferta i sklep bez zmian: AliExpress nie podał terminu dostawy do kraju PL w dniach/);
  expect(unknown.offer).toMatchObject({delivery_promise:promise20,delivery:{max_days:20},manual_price:{steps:[9999]},delivery_confirmation:{product_id:'1005000000500070',sku_id:'12000000000500120'}});
  expect(offers().length).toBe(before);expect(calls.some(c=>c.body.action==='publish')).toBe(false);
  // Termin jak w odebranej wersji: publikacja bez nowej wyceny.
  await shipping('12-20day');
  expect(await publish()).toMatchObject({status:'ready',published_hash:accepted.candidate_hash});expect(offers().length).toBe(before);
  // Opublikowany sklep w nieodebranej edycji: nowy termin dostaje tylko kandydat edycji, oferta sklepu live (commerce) zostaje,
  // a termin wersji live jest dalej przypięty do jej hasha.
  await shipping('12-25day');await baza().query("UPDATE store_build_runs SET status='repairing',edit_mode='sale' WHERE id=$1",[buildId]);await storeBuildTick();
  const editing=await row();expect(offers().length).toBe(before);
  expect(editing.offer).toMatchObject({delivery_promise:{max_days:25,text:'Wysyłka w 1 dzień roboczy, dostawa do 25 dni'},delivery:{max_days:20}});
  expect(editing.delivery_promises[accepted.candidate_hash]).toEqual(promise20);
 });
 it('inny termin oferty przy publikacji: serwer sam poprawia termin na stronie i publikuje po odbiorze, bez „Edytuj” i drugiego „Opublikuj”',async()=>{
  const catalog=(path:string,v:unknown)=>baza().query(`UPDATE store_build_drafts SET spec=jsonb_set(spec,'{product_snapshot,catalog_product,${path}}',$2::jsonb) WHERE id=$1`,[draft.id,JSON.stringify(v)]);
  const shipping=(time:string)=>catalog('shipping_options',[{serviceName:'AE_STD',errorCode:'0',estimatedDeliveryTime:time,freightAmount:4.49,freightCurrency:'PLN'}]);
  await catalog('product_id','1005000000500070');await catalog('sku_id','12000000000500120');await shipping('12-20day');
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await storeBuildTick();await storeBuildTick();await setManualPrice('main',{build_id:buildId,product_id:product,steps:[9999]});
  for(let i=0;i<30&&(await row()).status!=='awaiting_publish';i++)await storeBuildTick();
  const accepted=await row(),promise25={max_days:25,text:'Wysyłka w 1 dzień roboczy, dostawa do 25 dni',basis:'selected_offer'};
  expect(accepted.status).toBe('awaiting_publish');expect(accepted.delivery_promises[accepted.candidate_hash].text).toBe('Wysyłka w 1 dzień roboczy, dostawa do 20 dni');
  const edits=async()=>(await baza().query("SELECT kind,notes,base_hash,completed_hash FROM store_build_edits WHERE build_id=$1 AND kind='delivery_edit' ORDER BY created_at",[buildId])).rows;
  const published=()=>calls.filter(c=>c.body.action==='publish');
  // „Opublikuj”, a katalog ma dziś 25 dni: zamiast blokady serwer zleca poprawkę terminu z tym samym zatwierdzeniem.
  await shipping('12-25day');
  await baza().query("UPDATE store_build_runs SET status='publishing',publish_approved_at=now(),publish_approved_by='operator@test',error=NULL WHERE id=$1",[buildId]);
  await storeBuildTick();
  const editing=await row();
  expect(editing).toMatchObject({status:'queued',edit_mode:'sale',published_hash:null,error:null,revision:accepted.revision+1});
  expect(editing.publish_approved_at).not.toBeNull();expect(editing.offer.delivery_promise).toEqual(promise25);
  expect(published()).toHaveLength(0);
  const [edit]=await edits();
  expect(edit).toMatchObject({kind:'delivery_edit',base_hash:accepted.candidate_hash,completed_hash:null});
  expect(edit.notes).toContain('„Wysyłka w 1 dzień roboczy, dostawa do 20 dni”');expect(edit.notes).toContain('„Wysyłka w 1 dzień roboczy, dostawa do 25 dni”');
  // Poprawka i odbiór idą same, a po zaliczonym odbiorze publikacja rusza dalej — bez kolejnego kliknięcia.
  for(let i=0;i<30&&(await row()).status!=='ready';i++)await storeBuildTick();
  const live=await row();
  expect(live).toMatchObject({status:'ready',edit_mode:null,error:null});expect(live.published_hash).toBe(live.candidate_hash);
  expect(live.delivery_promises[live.published_hash]).toEqual(promise25);expect(published()).toHaveLength(1);
  expect((await edits())[0].completed_hash).toBe(live.candidate_hash);
  expect(buildPosts().some(c=>JSON.stringify(c.body).includes('AUTOMATYCZNA POPRAWKA TERMINU DOSTAWY'))).toBe(true);
  // Termin, który zmienia się dalej po limicie poprawek tego samego zatwierdzenia, zatrzymuje publikację jak dotąd.
  await baza().query("INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode,kind,completed_hash,completed_at) VALUES($1,$2,$3,$4,'wcześniejsza poprawka terminu','sale','delivery_edit',$4,now())",[randomUUID(),randomUUID(),buildId,live.candidate_hash]);
  await shipping('12-30day');await baza().query("UPDATE store_build_runs SET status='publishing',error=NULL WHERE id=$1",[buildId]);await storeBuildTick();
  const stopped=await row();
  expect(stopped.status).toBe('blocked');expect(stopped.error).toContain('po 2 automatycznych poprawkach strony');
  expect(stopped.error).toContain('ta wersja strony podaje „Wysyłka w 1 dzień roboczy, dostawa do 25 dni”, a oferta ma teraz „Wysyłka w 1 dzień roboczy, dostawa do 30 dni”');
  expect(await edits()).toHaveLength(2);expect(published()).toHaveLength(1);
 });
 it('po report_blocker rozlicza się tylko zapisane zlecenie dostawcy: ten sam job ID z faktycznym kosztem albo porażka',async()=>{
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  await baza().query("UPDATE store_build_runs SET status='building' WHERE id=$1",[buildId]);
  const mcp=async(name:string,args:any)=>{const r=await storeMcp(new Request('http://app/api/store-builder/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}));return (await r.json()).result;};
  const base={build_id:buildId,capability:buildCapability(buildId)},reserve=(key:string)=>mcp('reserve_operation',{...base,operation_key:key,tool:'higgsfield.generate_video',arguments:{model:'kling3_0',credits:8.75},reserved_usd:0.65});
  for(const [key,job] of [['hf-1','job-1'],['hf-2','job-2']]){await reserve(key);expect((await mcp('finish_operation',{...base,operation_key:key,status:'pending',provider_id:job})).isError).toBe(false);}
  await mcp('report_blocker',{...base,reason:'Temat maila bez marki'});expect((await row()).status).toBe('blocked');
  // Bez nowych zleceń i zmian budowy; bez zmiany job ID, ponownego „pending” i kompletu bez kosztu.
  expect((await reserve('hf-3')).isError).toBe(true);expect((await mcp('configure_commerce',base)).isError).toBe(true);
  for(const args of [{status:'complete',provider_id:'job-X',cost_usd:0.49},{status:'pending',provider_id:'job-1'},{status:'complete',provider_id:'job-1'},{status:'uncertain',provider_id:'job-1'},{status:'complete',cost_usd:0.49}])
   expect((await mcp('finish_operation',{...base,operation_key:'hf-1',...args})).isError).toBe(true);
  expect((await mcp('finish_operation',{...base,operation_key:'hf-1',status:'complete',provider_id:'job-1',cost_usd:0.49,result:{receipt_recovered:true}})).isError).toBe(false);
  expect((await mcp('finish_operation',{...base,operation_key:'hf-2',status:'failed',provider_id:'job-2'})).isError).toBe(false);
  expect((await baza().query('SELECT operation_key,status,cost_usd::float AS cost,provider_id FROM store_build_operations WHERE build_id=$1 ORDER BY operation_key',[buildId])).rows)
   .toEqual([{operation_key:'hf-1',status:'complete',cost:0.49,provider_id:'job-1'},{operation_key:'hf-2',status:'failed',cost:null,provider_id:'job-2'}]);
  expect((await row()).status).toBe('blocked');
 });
 it('keeps a dispatched build pending through a database socket outage',async()=>{
  fake.autopilot(null);buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;await approvePrice();
  await storeBuildTick();await storeBuildTick();const original=(await row()).build_session;
  const query=baza().query.bind(baza());let interrupted=false;
  const spy=vi.spyOn(baza(),'query').mockImplementation(((...args:any[])=>{
   if(!interrupted&&String(args[0]).startsWith('SELECT * FROM store_build_steps')){interrupted=true;return Promise.reject(Object.assign(Error('connect ECONNREFUSED 127.0.0.1:5432'),{code:'ECONNREFUSED'}));}
   return (query as any)(...args);
  })as any);
  try{await storeBuildTick();}finally{spy.mockRestore();}
  expect(interrupted).toBe(true);expect((await row()).status).toBe('building');expect((await row()).build_session).toBe(original);expect(dispatched()).toBe(1);
 });
 it('recovers an earlier transient block only for the same launch intent and persisted session',async()=>{
  fake.autopilot(null);const intent={draft_id:draft.id,product_id:product,request_id:randomUUID()};buildId=(await launchBuild('main',intent)).id;await approvePrice();
  await storeBuildTick();await storeBuildTick();const original=(await row()).build_session;
  await baza().query("UPDATE store_build_runs SET status='blocked',error='connect ECONNREFUSED 127.0.0.1:5432' WHERE id=$1",[buildId]);
  const recovered=await launchBuild('main',intent);expect(recovered.id).toBe(buildId);expect(recovered.status).toBe('building');expect(recovered.build_session).toBe(original);expect(dispatched()).toBe(1);
 });
 it('recovers a rejected oversized dispatch with bounded context and the original durable intent',async()=>{
  const intent={draft_id:draft.id,product_id:product,request_id:randomUUID()};buildId=(await launchBuild('main',intent)).id;await approvePrice();
  await storeBuildTick();
  const step=(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1',[buildId])).rows[0];
  const oversized={...step.request_body,prompt:'x'.repeat(1_100_000)};
  await baza().query('UPDATE store_build_steps SET request_body=$2 WHERE id=$1',[step.id,oversized]);
  // Środowisko odrzuca polecenie ponad 1 MiB (422 validation_error) zanim cokolwiek przyjmie.
  await storeBuildTick();expect((await row()).status).toBe('blocked');expect((await row()).error).toMatch(/^Środowisko wykonawcze HTTP 422 validation_error: prompt must be at most/);expect(dispatched()).toBe(0);
  expect((await launchBuild('main',intent)).id).toBe(buildId);await storeBuildTick();
  expect((await row()).status).toBe('building');expect(dispatched()).toBe(1);
  const dispatch=buildPosts().at(-1)!;expect(Buffer.byteLength(JSON.stringify(dispatch.body))).toBeLessThan(100000);
  expect(dispatch.headers['idempotency-key']).toBe(step.request_key);expect(dispatch.body.model).toBe('claude-opus-5-5');
 });
 it('model report cannot publish without payment facts',async()=>{
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  payment=false;await baza().query("UPDATE store_build_runs SET status='publishing',candidate_hash=$2 WHERE id=$1",[buildId,validateBundle(bundle).hash]);
  // Bez kliknięcia „Opublikuj” publikacja wraca do oczekiwania na zatwierdzenie.
  await storeBuildTick();expect((await row()).status).toBe('awaiting_publish');
  await baza().query("UPDATE store_build_runs SET status='publishing',publish_approved_at=now() WHERE id=$1",[buildId]);
  // Brak faktów płatności to najpierw oczekiwanie (webhook i mail mogą się spóźnić), a po limicie — blokada.
  await storeBuildTick();expect(await row()).toMatchObject({status:'publishing',wait_key:'publish:payment',error:'Oczekiwanie na potwierdzoną płatność testową i dostarczenie maila dla tego samego zamówienia'});
  await baza().query("UPDATE store_build_runs SET wait_since=now()-interval '7 hours' WHERE id=$1",[buildId]);
  await storeBuildTick();expect((await row()).status).toBe('blocked');expect((await row()).error).toContain('Brak potwierdzonej płatności');expect(calls.some(c=>c.body.action==='publish')).toBe(false);
 });
 it('MCP scopes capabilities and serializes budget reservations across retries',async()=>{
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID()})).id;
  const mcp=async(name:string,args:any)=>{const r=await storeMcp(new Request('http://app/api/store-builder/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}));return (await r.json()).result;};
  const base={build_id:buildId,capability:buildCapability(buildId)},op={...base,operation_key:'video-1',tool:'higgsfield',arguments:{z:1,a:2},reserved_usd:25};
  const reservations=await Promise.all(Array.from({length:5},()=>mcp('reserve_operation',op)));expect(reservations.filter(x=>x.structuredContent?.submit_allowed)).toHaveLength(1);
  expect((await mcp('reserve_operation',{...op,arguments:{a:2,z:1}})).isError).toBe(false);
  expect((await mcp('reserve_operation',{...op,operation_key:'video-2',reserved_usd:15})).isError).toBe(true);
  expect((await mcp('get_context',{...base,build_id:randomUUID()})).isError).toBe(true);
  await mcp('finish_operation',{...base,operation_key:'video-1',status:'uncertain'});
  expect((await mcp('reserve_operation',{...op,operation_key:'video-3',reserved_usd:1})).isError).toBe(true);
 });
});
