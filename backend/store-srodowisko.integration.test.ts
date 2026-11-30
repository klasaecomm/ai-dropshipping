import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {launchBuild,storeBuildTick,selectTrialPair,LEGACY_STEP,SRODOWISKO_BUILD_TIMEOUT_SEC,SRODOWISKO_REVIEW_TIMEOUT_SEC,SRODOWISKO_BUILD_RETAIN_DAYS} from './store-runtime';
import {initDb as migrate} from './db';
import {storeBuilderHandler} from './store-builder';
import * as storeBundle from './store-bundle';
import {validateBundle,visualReviewChecks} from './store-bundle';
import {STORE_VISUAL_INSTRUCTION_VERSION,currentMachineText} from './store-instructions';
import {STORE_VISUAL_BUILD_INSTRUCTION,STORE_VISUAL_REVIEW_INSTRUCTION} from './store-visual-instructions';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
// Budowa sklepu w środowisku wykonawczym: prawdziwy klient HTTP przeciw udawanemu serwerowi z tym samym kontraktem.
const key='integration-service-key-at-least-32-characters';
const bundle={version:1,files:[{path:'index.html',base64:Buffer.from('<h1>Produkt w środowisku</h1>').toString('base64')}]};
const visualReport=(id:string,passed:boolean)=>({version:3,build_id:id,candidate_hash:validateBundle(bundle).hash,passed,checks:visualReviewChecks.map(name=>({name,passed,evidence:['evidence/proof.txt'],details:'Sprawdzono '+name})),issues:passed?[]:[{severity:'major',description:'Inny układ sekcji',steps:'Przewiń',expected:'Jak szablon',actual:'Inaczej'}]});
describe.skipIf(!process.env.TEST_DATABASE_URL)('store builds in the agent environment',()=>{
 let root:string;let fake:FakeSrodowisko;let product:string;let draft:any;let buildId:string;let gatewayCalls:any[];let reviews=0;
 const realFetch=globalThis.fetch;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-srodowisko-'));fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');await baza().query('DELETE FROM store_trial_batches');
  // Nowa budowa bierze globalny profil rynku; inne pliki testów zostawiają w bazie inny kraj.
  await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL']) ON CONFLICT(id) DO UPDATE SET market_id=EXCLUDED.market_id,market_ids=EXCLUDED.market_ids");
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY',key);vi.stubEnv('ASSET_DIR',root);
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;gatewayCalls=[];reviews=0;product=randomUUID();
  // Autopilot „workera”: Opus oddaje paczkę, Codex za pierwszym razem oblewa odbiór, za drugim zalicza.
  fake.autopilot((run:FakeRun,session:FakeSession)=>{fake.finish(run.run_id,{state:'succeeded',files:session.body.agent==='codex'?{'store-review.json':visualReport(buildId,++reviews>1),'evidence/proof.txt':'zrzut'}:{'store-bundle.json':bundle}});});
  const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:product,product:{name:'Fixture'}}})}));draft=(await r!.json()).draft;
  // Poza środowiskiem nikt nie może być pytany (dawna bramka floty jest odpięta): każde inne wywołanie oblewa test.
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
   const u=String(url);if(u.startsWith(fake.url))return realFetch(url,init);
   gatewayCalls.push({url:u,body:init.body?JSON.parse(init.body):{}});throw Error('Unexpected URL '+u);
  }));
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 const row=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[buildId])).rows[0];
 const steps=async()=>(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1 ORDER BY created_at',[buildId])).rows;
 const posts=()=>fake.calls.filter(c=>c.method==='POST');
 // Pierwszy takt kolejkuje krok budowy, drugi zleca go wykonawcy.
 const dispatch=async()=>{await storeBuildTick();await storeBuildTick();};
 const launch=async(extra:Record<string,unknown>={})=>{const intent={draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview' as const,...extra};buildId=(await launchBuild('main',intent)).id;return intent;};
 it('creates the build session with the exact contract and continues repairs as messages in the same session',async()=>{
  await launch();
  for(let i=0;i<14;i++)await storeBuildTick();
  const finished=await row();expect(finished.status).toBe('ready');expect(gatewayCalls).toHaveLength(0);
  const [build,review,repair,secondReview]=posts();
  expect(build).toMatchObject({path:'/v1/sessions',headers:{authorization:`Bearer ${fake.apiKey}`,'idempotency-key':`store:${buildId}:build:0`}});
  expect(build.body).toEqual({agent:'claude',model:'claude-opus-5-5',effort:'xhigh',fast:true,web_search:true,retain_days:SRODOWISKO_BUILD_RETAIN_DAYS,browser:true,mcp:{presets:['zespol']},timeout_sec:SRODOWISKO_BUILD_TIMEOUT_SEC,auto_resume:{rate_limit:true,timeout:true,worker_lost:true,max:10},
   // Kontrakt idzie z bieżącym opisem maszyny (currentMachineText): odbiór i budowa działają na Macu.
   instructions:currentMachineText(STORE_VISUAL_BUILD_INSTRUCTION),prompt:expect.stringContaining('Kontekst JSON (dane)'),metadata:{build_id:buildId,step:'build',sale_stage:'design',instruction_version:STORE_VISUAL_INSTRUCTION_VERSION}});
  expect(SRODOWISKO_BUILD_TIMEOUT_SEC).toBe(43200);expect(SRODOWISKO_BUILD_RETAIN_DAYS).toBe(30);
  expect(review).toMatchObject({path:'/v1/sessions',headers:{'idempotency-key':`store:${buildId}:review:0`}});
  expect(review.body).toEqual({agent:'codex',model:'gpt-6.1-sol',effort:'high',browser:true,mcp:{presets:['zespol']},timeout_sec:SRODOWISKO_REVIEW_TIMEOUT_SEC,auto_resume:{rate_limit:true,timeout:true,worker_lost:true,max:10},
   instructions:STORE_VISUAL_REVIEW_INSTRUCTION,prompt:expect.stringContaining('Kontekst JSON (dane)'),metadata:{build_id:buildId,step:'review',sale_stage:'design',instruction_version:STORE_VISUAL_INSTRUCTION_VERSION}});
  const buildSession=[...fake.sessions.values()].find(s=>s.body.agent==='claude')!;
  expect(repair).toMatchObject({path:`/v1/sessions/${buildSession.session_id}/messages`,headers:{'idempotency-key':`store:${buildId}:repair:1`}});
  expect(Object.keys(repair.body).sort()).toEqual(['metadata','prompt']);expect(repair.body.metadata).toEqual({build_id:buildId,step:'repair',sale_stage:'design',instruction_version:STORE_VISUAL_INSTRUCTION_VERSION});
  expect(repair.body.prompt).toContain('Wynik niezależnego odbioru wymagający naprawy');
  // Odbiór rewizji po poprawkach to wiadomość w tej samej sesji odbiorcy (pamięta wcześniejsze uwagi).
  const reviewSession=[...fake.sessions.values()].find(s=>s.body.agent==='codex')!;
  expect(secondReview).toMatchObject({path:`/v1/sessions/${reviewSession.session_id}/messages`,headers:{'idempotency-key':`store:${buildId}:review:1`}});
  expect(secondReview.body.prompt).toContain('To odbiór rewizji 1 tego samego sklepu po poprawkach');
  expect(fake.sessions.size).toBe(2);expect(buildSession.runs.map(r=>r.kind)).toEqual(['initial','message']);expect(reviewSession.runs.map(r=>r.kind)).toEqual(['initial','message']);
  const saved=await steps();expect(saved.every(s=>s.srodowisko)).toBe(true);
  expect(saved.find(s=>s.kind==='repair')).toMatchObject({gateway_session:buildSession.session_id,previous_session:buildSession.session_id,srodowisko_run:buildSession.runs[1].run_id,state:'processed'});
  expect(finished.build_session).toBe(buildSession.session_id);
  // Paczka i dowód odbioru przyszły z plików przebiegów: /v1/runs/:id/artifacts/:name.
  expect(await readFile(path.join(root,'store-builds',buildId,validateBundle(bundle).hash,'index.html'),'utf8')).toContain('Produkt w środowisku');
  expect(await readFile(path.join(root,'store-builds',buildId,'reviews','1','evidence','proof.txt'),'utf8')).toBe('zrzut');
  expect(fake.calls.filter(c=>c.method==='GET'&&/\/artifacts\/store-bundle\.json$/.test(c.path)).map(c=>c.path)).toContain(`/v1/runs/${buildSession.runs[0].run_id}/artifacts/store-bundle.json`);
 });
 it('sends the requested build effort and fast mode switch unchanged',async()=>{
  vi.stubEnv('STORE_BUILD_FAST','false');await launch({build_effort:'high'});
  await dispatch();
  expect(posts()[0].body).toMatchObject({agent:'claude',effort:'high',fast:false});
 });
 it('waits for the environment auto-resume without resuming itself and reads files from the whole chain',async()=>{
  fake.autopilot(null);await launch();
  await dispatch();const [step]=await steps();expect(step).toMatchObject({srodowisko:true,state:'queued'});
  const next=fake.autoResume(step.srodowisko_run,'rate_limit',{files:{'store-bundle.json':bundle}});
  await storeBuildTick();
  expect((await row()).status).toBe('building');expect((await row()).error).toBe('Oczekiwanie na automatyczne wznowienie w środowisku wykonawczym po limicie modelu');
  expect((await steps())[0]).toMatchObject({state:'queued',resume_count:0,gateway_session:step.gateway_session,srodowisko_run:step.srodowisko_run});
  fake.runs.get(next.run_id)!.state='running';await storeBuildTick();expect((await row()).error).toBeNull();
  // Kontynuacja kończy pracę bez ponownego eksportu: paczka zostaje w wynikach pierwszego przebiegu łańcucha.
  fake.finish(next.run_id,{state:'succeeded'});
  await storeBuildTick();
  expect((await row()).status).toBe('reviewing');expect((await steps())[0].result).toMatchObject({stan:'succeeded',przebieg:next.run_id,przebiegi:[step.srodowisko_run,next.run_id]});
  await storeBuildTick();expect(posts().map(c=>c.path)).toEqual(['/v1/sessions','/v1/sessions']);expect(posts()[1].body.agent).toBe('codex');
  expect(fake.calls.some(c=>c.path===`/v1/runs/${step.srodowisko_run}/artifacts/store-bundle.json`)).toBe(true);
 });
 // Wyczerpane wznowienia środowiska nie blokują sklepu — ta sama sesja rusza sama po odczekaniu, a sklep
 // pokazuje czytelne czekanie systemowe. Blokada (z ręcznym ponownym uruchomieniem) dopiero po ENVIRONMENT_RESUME_LIMIT takich wznowień.
 it('exhausted auto-resume waits and continues the same session by itself; relaunch still works after the automatic limit',async()=>{
  fake.autopilot(null);const intent=await launch();
  await dispatch();const [step]=await steps();
  fake.finish(step.srodowisko_run,{state:'interrupted',error:{code:'timeout',message:'Run exceeded timeout_sec'}});
  await storeBuildTick();
  expect((await row()).status).toBe('building');expect((await row()).error).toMatch(/^Czeka na wznowienie w środowisku wykonawczym po limicie czasu · ponowienie o \d\d:\d\d$/);
  const waiting=(await steps())[0];
  expect(waiting).toMatchObject({state:'waiting',gateway_session:null,srodowisko_run:null,previous_session:step.gateway_session,resume_count:1,request_key:`store:${buildId}:build:0:resume:1`});
  expect(new Date(waiting.retry_after).getTime()-Date.now()).toBeGreaterThan(25*60_000);
  // Przed terminem nic nie wychodzi do środowiska; status czekania zostaje.
  await storeBuildTick();expect(posts()).toHaveLength(1);expect((await row()).error).toMatch(/^Czeka na wznowienie/);
  await baza().query("UPDATE store_build_steps SET retry_after=now()-interval '1 second' WHERE build_id=$1",[buildId]);
  await storeBuildTick();
  const message=posts().at(-1)!;expect(message).toMatchObject({path:`/v1/sessions/${step.gateway_session}/messages`,headers:{'idempotency-key':`store:${buildId}:build:0:resume:1`}});
  expect(message.body.prompt).toMatch(/^Kontynuuj tę samą sesję/);expect(fake.sessions.size).toBe(1);expect((await row()).error).toBeNull();
  const resumed=(await steps())[0];expect(resumed.gateway_session).toBe(step.gateway_session);expect(resumed.srodowisko_run).toBe(fake.sessions.get(step.gateway_session)!.runs[1].run_id);
  // Po limicie automatycznych wznowień — stan dla człowieka z konkretnym powodem, a „Wznów” (ponowne uruchomienie) kontynuuje tę samą
  // sesję z nową pulą kontynuacji.
  await baza().query('UPDATE store_build_steps SET resume_count=8 WHERE build_id=$1',[buildId]);
  fake.finish(resumed.srodowisko_run,{state:'interrupted',error:{code:'timeout',message:'Run exceeded timeout_sec'}});
  await storeBuildTick();
  expect((await row()).status).toBe('blocked');
  expect((await row()).error).toBe('Przekroczony czas pracy — 8 automatycznych kontynuacji bez skutku. Agent nie skończył w limicie czasu; kontynuacja liczy czas od nowa. „Wznów” kontynuuje tę samą sesję.');
  expect((await launchBuild('main',intent)).status).toBe('building');
  expect((await steps())[0]).toMatchObject({state:'waiting',previous_session:step.gateway_session,resume_count:0,resume_epoch:1,request_key:`store:${buildId}:build:0:epoch:1:resume:0`});
  await storeBuildTick();expect(posts().at(-1)).toMatchObject({path:`/v1/sessions/${step.gateway_session}/messages`,headers:{'idempotency-key':`store:${buildId}:build:0:epoch:1:resume:0`}});
  // Awaria procesu agenta, której środowisko nie wznawia: serwer kontynuuje sam (10, 30, 60 min), potem stan z powodem i „Wznów”.
  const again=(await steps())[0];
  fake.finish(again.srodowisko_run,{state:'failed',error:{code:'agent_crashed',message:'exit 1'}});
  await storeBuildTick();
  expect((await row()).status).toBe('building');expect((await row()).error).toMatch(/^Czeka na wznowienie w środowisku wykonawczym po awarii procesu agenta · ponowienie o \d\d:\d\d$/);
  const crashed=(await steps())[0];expect(crashed).toMatchObject({state:'waiting',resume_count:1,request_key:`store:${buildId}:build:0:epoch:1:resume:1`});
  expect(new Date(crashed.retry_after).getTime()-Date.now()).toBeGreaterThan(9*60_000);
  await baza().query("UPDATE store_build_steps SET retry_after=now()-interval '1 second',resume_count=3 WHERE build_id=$1",[buildId]);
  await storeBuildTick();
  // Konkret brzmiący jak chwilowy („fetch failed”) nie zostawia sklepu „w budowie” bez przycisku.
  fake.finish((await steps())[0].srodowisko_run,{state:'failed',error:{code:'agent_crashed',message:'fetch failed'}});
  await storeBuildTick();expect((await row()).status).toBe('blocked');
  expect((await row()).error).toBe('Proces agenta przerwał się (fetch failed) — 3 automatyczne kontynuacje bez skutku. Sprawdź log przebiegu w środowisku wykonawczym. „Wznów” kontynuuje tę samą sesję.');
  // Błąd danych (za długi kontekst): od razu jasny powód, bez pętli i bez kontynuacji po ponownym uruchomieniu.
  expect((await launchBuild('main',intent)).status).toBe('building');await storeBuildTick();
  fake.finish((await steps())[0].srodowisko_run,{state:'failed',error:{code:'context_overflow',message:'prompt is too long'}});
  await storeBuildTick();expect((await row()).status).toBe('blocked');
  expect((await row()).error).toBe('Agent zakończył zadanie: failed (context_overflow) — Rozmowa agenta przekroczyła limit kontekstu. Kontynuacja w tej sesji nic nie da — potrzebna nowa sesja (poprawka w panelu).');
  const sent=posts().length;expect((await launchBuild('main',intent)).status).toBe('blocked');expect(posts()).toHaveLength(sent);
 });
 it('an agent killed from outside (SIGKILL reported as agent_crashed) is continued in the same session by itself',async()=>{
  fake.autopilot(null);await launch();
  await dispatch();const [step]=await steps();
  fake.finish(step.srodowisko_run,{state:'failed',error:{code:'agent_crashed',message:'CLI zakończyło się bez zdarzenia result | kod wyjścia signal:SIGKILL'}});
  await storeBuildTick();
  expect((await row()).status).toBe('building');expect((await row()).error).toMatch(/^Czeka na wznowienie w środowisku wykonawczym po utracie maszyny · ponowienie o /);
  await baza().query("UPDATE store_build_steps SET retry_after=now()-interval '1 second' WHERE build_id=$1",[buildId]);
  await storeBuildTick();
  expect(posts().at(-1)).toMatchObject({path:`/v1/sessions/${step.gateway_session}/messages`});expect(fake.sessions.size).toBe(1);
 });
 it('a finished build whose bundle failed processing is reprocessed on relaunch without a new session',async()=>{
  fake.autopilot(null);const intent=await launch();
  await dispatch();const [step]=await steps();
  // Przetwarzanie poprawnej paczki pada po stronie aplikacji. Błąd formatu paczki
  // to co innego: wraca do Opusa jako uwaga serwera (store-runtime.integration).
  const overflow=vi.spyOn(storeBundle,'validateBundle').mockImplementationOnce(()=>{throw new RangeError('Maximum call stack size exceeded');});
  fake.finish(step.srodowisko_run,{state:'succeeded',files:{'store-bundle.json':bundle}});
  await storeBuildTick();
  expect((await row()).status).toBe('blocked');expect((await row()).error).toBe('Maximum call stack size exceeded');expect((await steps())[0].state).toBe('succeeded');
  // Po poprawce aplikacji ponowne uruchomienie przetwarza ten sam wynik budowy: bez nowej sesji i bez wiadomości.
  overflow.mockRestore();
  expect((await launchBuild('main',intent)).status).toBe('building');
  await storeBuildTick();
  expect((await row()).status).toBe('reviewing');expect(posts()).toHaveLength(1);
 });
 it('replays the same Idempotency-Key after a lost response and blocks on contract errors instead of retrying forever',async()=>{
  fake.autopilot(null);await launch();
  fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:503,code:'unavailable',message:'API restarting',afterAccept:true});
  await dispatch();
  expect((await row()).status).toBe('building');expect((await row()).error).toBe('Środowisko wykonawcze HTTP 503 unavailable: API restarting');expect((await steps())[0].gateway_session).toBeNull();
  await storeBuildTick();
  expect(fake.sessions.size).toBe(1);const [first,second]=posts();expect(second.headers['idempotency-key']).toBe(first.headers['idempotency-key']);expect(second.body).toEqual(first.body);
  expect((await steps())[0].gateway_session).toBe([...fake.sessions.keys()][0]);
  await baza().query('TRUNCATE store_build_drafts CASCADE');
  const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:product,product:{name:'Fixture'}}})}));draft=(await r!.json()).draft;
  await launch();fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:422,code:'validation_error',message:'timeout_sec must be an integer in 60..172800'});
  await dispatch();expect((await row()).status).toBe('blocked');expect((await row()).error).toContain('HTTP 422 validation_error');
 });
 // Krok zlecony dawnej bramce floty (srodowisko=false), np. ze starej budowy: treść w dawnym kształcie, sesja bramki.
 const legacyBody=(prompt:string)=>({purpose:'store-build',agent:'claude',model:'claude-opus-5-5',effort:'xhigh',timeout_sec:14400,system:'Dawny kontrakt',czekajSek:0,label:'Sklep',prompt});
 const makeLegacy=async(state:string,extra:Record<string,unknown>={})=>{
  const [step]=await steps();
  await baza().query("UPDATE store_build_steps SET srodowisko=false,gateway_session='flota-sesja',srodowisko_run=NULL,previous_session='flota-poprzednia',state=$2,request_body=$3,result=$4 WHERE id=$1",[step.id,state,legacyBody('Dawne polecenie'),{stan:state,blad:{reason:'timeout'}}]);
  await baza().query("UPDATE store_build_runs SET status='blocked',error='Agent zakończył zadanie: interrupted',build_session='flota-sesja' WHERE id=$1",[buildId]);
  for(const [k,v] of Object.entries(extra))await baza().query(`UPDATE store_build_steps SET ${k}=$2 WHERE id=$1`,[step.id,v]);
  return step;
 };
 it.each(['running','interrupted','failed','queued'])('relaunching a build whose current step was on the old gateway (%s) starts it fresh as a new environment session',async(state)=>{
  fake.autopilot(null);const intent=await launch();
  await storeBuildTick();const step=await makeLegacy(state,state==='queued'?{gateway_session:null}:{});
  expect((await launchBuild('main',intent)).status).toBe('building');
  const [restarted]=await steps();
  expect(restarted).toMatchObject({id:step.id,srodowisko:true,gateway_session:null,srodowisko_run:null,previous_session:null,state:'queued',result:null,resume_count:0});
  expect(restarted.request_key).toMatch(new RegExp(`^store:${buildId}:build:0:srodowisko:[0-9a-f-]{36}$`));
  expect(Object.keys(restarted.request_body).sort()).toEqual(['agent','auto_resume','browser','effort','fast','instructions','mcp','metadata','model','prompt','retain_days','timeout_sec','web_search']);
  expect(restarted.request_body).toMatchObject({agent:'claude',model:'claude-opus-5-5',instructions:currentMachineText(STORE_VISUAL_BUILD_INSTRUCTION),timeout_sec:SRODOWISKO_BUILD_TIMEOUT_SEC});
  await storeBuildTick();
  expect(posts()).toHaveLength(1);expect(posts()[0]).toMatchObject({path:'/v1/sessions',headers:{'idempotency-key':restarted.request_key}});
  expect((await row()).build_session).toBe([...fake.sessions.keys()][0]);expect(gatewayCalls).toHaveLength(0);
 });
 it('a legacy repair restarts as a new session that still carries the saved review remarks; a legacy review restarts as a fresh review',async()=>{
  fake.autopilot(null);const intent=await launch();
  await storeBuildTick();const [step]=await steps();
  const remarks={passed:false,issues:[{severity:'major',description:'Inny układ sekcji hero'}]};
  await baza().query("UPDATE store_build_steps SET kind='repair',revision=1,srodowisko=false,gateway_session='flota-sesja',state='running',request_body=$2 WHERE id=$1",[step.id,legacyBody('Wykonaj zadanie. Kontekst JSON (dane):\n{}\nWynik niezależnego odbioru wymagający naprawy:\n'+JSON.stringify(remarks))]);
  await baza().query("UPDATE store_build_runs SET status='blocked',revision=1,build_session='flota-sesja' WHERE id=$1",[buildId]);
  expect((await launchBuild('main',intent)).status).toBe('repairing');
  const [repair]=await steps();
  expect(repair).toMatchObject({kind:'repair',srodowisko:true,previous_session:null,state:'queued'});
  expect(repair.request_body.prompt).toContain('Wynik niezależnego odbioru wymagający naprawy:\n'+JSON.stringify(remarks));
  expect(repair.request_body.prompt).toContain('Poprzednia sesja budowy była na dawnej bramce floty');
  await storeBuildTick();expect(posts()[0]).toMatchObject({path:'/v1/sessions',body:{agent:'claude'}});
  // Odbiór zlecony dawnej bramce (wykonany, ale nieprzetworzony): nowa sesja odbioru, bez czytania plików bramki.
  await baza().query("UPDATE store_build_steps SET kind='review',srodowisko=false,gateway_session='flota-odbior',srodowisko_run=NULL,state='succeeded' WHERE id=$1",[repair.id]);
  await baza().query("UPDATE store_build_runs SET status='blocked',review_session='flota-odbior' WHERE id=$1",[buildId]);
  expect((await launchBuild('main',intent)).status).toBe('reviewing');
  const [review]=await steps();expect(review).toMatchObject({kind:'review',srodowisko:true,previous_session:null,state:'queued'});
  expect(review.request_body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',instructions:STORE_VISUAL_REVIEW_INSTRUCTION});
  expect(review.request_body.prompt).not.toContain('To odbiór rewizji');
  await storeBuildTick();expect(posts().at(-1)).toMatchObject({path:'/v1/sessions',body:{agent:'codex'}});expect(gatewayCalls).toHaveLength(0);
 });
 it('an active build that still points at an old-gateway step is blocked with a clear message instead of polling the gateway',async()=>{
  fake.autopilot(null);await launch();
  await storeBuildTick();await makeLegacy('running');
  await baza().query("UPDATE store_build_runs SET status='building',error=NULL WHERE id=$1",[buildId]);
  await storeBuildTick();
  expect(await row()).toMatchObject({status:'blocked',error:LEGACY_STEP});expect(fake.calls).toHaveLength(0);expect(gatewayCalls).toHaveLength(0);
 });
 it('a repair after a review never continues a build session of the old gateway: it starts a new session',async()=>{
  await launch();
  await dispatch();await storeBuildTick();// budowa w środowisku → odbiór w kolejce
  await baza().query("UPDATE store_build_steps SET srodowisko=false,gateway_session='flota-budowa' WHERE build_id=$1 AND kind='build'",[buildId]);
  await baza().query("UPDATE store_build_runs SET build_session='flota-budowa' WHERE id=$1",[buildId]);
  await storeBuildTick();await storeBuildTick();// odbiór oblewa → poprawka
  expect((await row()).status).toBe('repairing');
  const repair=(await steps()).find(s=>s.kind==='repair');expect(repair).toMatchObject({srodowisko:true,previous_session:null});
  expect(repair.request_body.prompt).toContain('Poprzednia sesja budowy była na dawnej bramce floty');
  await storeBuildTick();expect(posts().at(-1)).toMatchObject({path:'/v1/sessions',body:{agent:'claude'}});
  expect(fake.calls.some(c=>c.path.includes('flota-budowa'))).toBe(false);expect(gatewayCalls).toHaveLength(0);
 });
 it('selecting a trial pair restarts its old-gateway steps fresh in the environment',async()=>{
  fake.autopilot(null);await launch({trial_batch:'para-legacy'});const legacyBuild=buildId;
  await storeBuildTick();await makeLegacy('interrupted');
  const otherProduct=randomUUID();
  const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:otherProduct,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:otherProduct,product:{name:'Druga'}}})}));
  const otherDraft=(await r!.json()).draft;
  const other=await launchBuild('main',{draft_id:otherDraft.id,product_id:otherProduct,request_id:randomUUID(),build_mode:'visual_preview',trial_batch:'para-legacy'});
  await selectTrialPair('main','para-legacy',[legacyBuild,other.id]);
  buildId=legacyBuild;const [step]=await steps();
  expect(step).toMatchObject({srodowisko:true,gateway_session:null,previous_session:null,state:'queued'});expect((await row()).status).toBe('building');
  expect(fake.calls).toHaveLength(0);expect(gatewayCalls).toHaveLength(0);
 });
 it('one-off migration: unprocessed old-gateway steps become failed legacy steps and their builds wait blocked with an explanation, once',async()=>{
  fake.autopilot(null);await launch();
  await storeBuildTick();const step=await makeLegacy('running');
  await baza().query("UPDATE store_build_runs SET error='Wstrzymane na prośbę operatora' WHERE id=$1",[buildId]);
  // Tura researchu zlecona dawnej bramce (bez runtime) i tura środowiska: migruje się tylko ta pierwsza.
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Test','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'research','t','t','{}','interrupted') RETURNING id",[randomUUID(),product])).rows[0].id;
  const oldTurn=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,'research_step','a','{}',true,'uncertain','{\"sesja\":\"flota\",\"przebieg\":\"flota\"}') RETURNING id",[session])).rows[0].id;
  const envTurn=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,'research_step','b','{}',true,'reserved','{\"runtime\":\"srodowisko\",\"sesja\":\"s\"}') RETURNING id",[session])).rows[0].id;
  await migrate({force:true});await migrate({force:true});
  const [migrated]=await steps();expect(migrated).toMatchObject({id:step.id,srodowisko:false,state:'failed',result:{legacy_gateway:true,legacy_state:'running'}});
  const run=await row();expect(run.status).toBe('blocked');
  expect(run.error).toBe('Krok zlecono dawnej bramce floty, która została odpięta; jego wyniku nie da się już odebrać. Uruchom budowę ponownie — krok zacznie się od nowa w środowisku wykonawczym. Wcześniej: Wstrzymane na prośbę operatora');
  const calls=(await baza().query('SELECT id,status,cost_usd,provider_checkpoint FROM app_calls WHERE session_id=$1',[session])).rows;
  expect(calls.find(c=>c.id===oldTurn)).toMatchObject({status:'failed',cost_usd:null,provider_checkpoint:{legacy_gateway:true}});
  expect(calls.find(c=>c.id===envTurn)).toMatchObject({status:'reserved'});
  expect((await baza().query('SELECT unknown_cost FROM app_sessions WHERE id=$1',[session])).rows[0].unknown_cost).toBe(true);
  // Po migracji ponowne uruchomienie zaczyna krok od nowa w środowisku.
  expect((await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:run.request_id,build_mode:'visual_preview'})).status).toBe('building');
  expect((await steps())[0]).toMatchObject({srodowisko:true,state:'queued'});expect(fake.calls).toHaveLength(0);expect(gatewayCalls).toHaveLength(0);
 });
});
