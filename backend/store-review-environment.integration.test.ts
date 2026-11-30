import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,initDb,closeDb} from './db';
import {launchBuild,storeBuildTick,resumeBlockedReview,resetReviewCapabilities} from './store-runtime';
import {storeBuilderHandler} from './store-builder';
import {validateBundle,visualReviewChecks} from './store-bundle';
import {REVIEW_LIMIT_ERROR} from './store-review-repeat';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
import {nowaSesja} from './srodowisko';
// Blokada środowiska odbioru: raport environment_blocked nie zleca poprawki Opusa i nie liczy się do limitu
// odbiorów — ten sam krok odbioru rusza od nowa w nowej sesji po 5, 15, 30, potem 60 minutach, ale tylko przy gotowej maszynie odbioru
// (od razu po zmianie jej wersji); sklep po limicie wznawia sam nowy odbiór.
const key='integration-service-key-at-least-32-characters';
const bundle={version:1,files:[{path:'index.html',base64:Buffer.from('<h1>Product</h1>').toString('base64')}]};
const hash=validateBundle(bundle).hash;
const visualReport=(id:string,passed:boolean,environment=false)=>({version:3,build_id:id,candidate_hash:hash,passed,
 checks:visualReviewChecks.map((name,i)=>environment&&i>0?{name,passed:false,evidence:[],details:'nie sprawdzono — blokada środowiska'}:{name,passed:environment?true:passed,evidence:['proof.png'],details:'Sprawdzono '+name}),
 issues:passed||environment?[]:[{severity:'major',description:'Zły ruch',steps:'Przewiń',expected:'Jak szablon',actual:'Skok'}],
 ...(environment?{environment_blocked:true,environment_problem:'Browser Use nie udostępnia Chrome; po resecie browsers=[]'}:{})});
describe.skipIf(!process.env.TEST_DATABASE_URL)('blokada środowiska odbioru',()=>{
 let root:string;let fake:FakeSrodowisko;let product:string;let buildId:string;let draft:any;let blocked:number;let reviewProofs:string[];
 const realFetch=globalThis.fetch;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-review-env-'));fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY',key);vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);vi.stubEnv('ASSET_DIR',root);
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;blocked=0;reviewProofs=[];
  // Maszyna odbioru gotowa (bramka powtórek: online, przeglądarka, wolne miejsce); odczyt capabilities bez pamięci z poprzedniego testu.
  fake.capabilities({workers:[{id:'worker-1',agent:'claude',online:true},{id:'worker-2',agent:'codex',online:true,version:'v1',browser_ready:true,browser_free:6,claim_block:null}],models:{ids:['claude-opus-5-5','gpt-6.1-sol']}});resetReviewCapabilities();
  // Opus oddaje paczkę; Codex zgłasza blokadę środowiska tyle razy, ile wynosi `blocked`, potem zalicza odbiór.
  fake.autopilot((run:FakeRun,session:FakeSession)=>{
   if(session.body.agent!=='codex')return void fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':bundle}});
   const environment=blocked>0;if(environment)blocked--;
   const proof=`zrzut ${randomUUID()}`;reviewProofs.push(proof);
   fake.finish(run.run_id,{state:'succeeded',files:{'store-review.json':JSON.stringify(visualReport(buildId,!environment,environment)),'proof.png':proof}});
  });
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{if(String(url).startsWith(fake.url))return realFetch(url,init);throw Error('Unexpected URL '+url);}));
  product=randomUUID();
  const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'koffiracha',snapshot:{product_id:product,product:{name:'Fixture'}}})}));
  draft=(await r!.json()).draft;
  buildId=(await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 const run=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[buildId])).rows[0];
 const steps=async()=>(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1 ORDER BY created_at',[buildId])).rows;
 const sessions=(agent:string)=>[...fake.sessions.values()].filter(s=>s.body.agent===agent);
 const claudeMessages=()=>fake.calls.filter(c=>c.method==='POST'&&/\/messages$/.test(c.path)&&fake.sessions.get(c.path.split('/')[3])?.body.agent==='claude');
 const status=async()=>{const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'status',product_id:product,build_id:buildId})}));return (await r!.json()).build;};
 const ticks=async(n:number)=>{for(let i=0;i<n;i++)await storeBuildTick();};
 const due=async()=>baza().query("UPDATE store_build_steps SET retry_after=now()-interval '1 second' WHERE build_id=$1 AND kind='review'",[buildId]);

 it('bez poprawki Opusa i bez limitu: świeży odbiór tej samej wersji po 5, potem 15 minutach, aż do zaliczenia',async()=>{
  blocked=2;
  await ticks(10);
  let r=await run();const revision=r.revision;
  expect(r).toMatchObject({status:'reviewing',candidate_hash:hash,review_session:null});
  expect(r.error).toMatch(/^Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o \d{2}:\d{2} · przyczyna: Browser Use nie udostępnia Chrome$/);
  expect(r.report).toMatchObject({passed:false,environment_blocked:true,environment_problem:expect.stringContaining('Chrome'),environment_retry:{attempt:1,minutes:5,versions:{'worker-2':'v1'}}});
  let [build,review,...rest]=await steps();
  expect(rest).toHaveLength(0);expect(build.kind).toBe('build');
  expect(review).toMatchObject({kind:'review',revision,state:'queued',gateway_session:null,previous_session:null,srodowisko_run:null,resume_epoch:1,request_key:`store:${buildId}:review:${revision}:ponowny-odbior:1`});
  const wait=new Date(review.retry_after).getTime()-Date.now();expect(wait).toBeGreaterThan(4*60e3);expect(wait).toBeLessThanOrEqual(5*60e3);
  expect(review.request_body.prompt).toContain('PONOWNY ODBIÓR TEJ SAMEJ WERSJI');expect(review.request_body.prompt).toContain('Browser Use nie udostępnia Chrome');
  // Panel: stan systemu z godziną, nie decyzja operatora ani blokada.
  expect(await status()).toMatchObject({status:'reviewing',display_status:r.error,system_wait:r.error,operator_wait:null,can_resume_review:false,blocker:null});
  // Do terminu nic nie rusza; poprawki Opusa nie ma.
  await ticks(4);
  expect(sessions('codex')).toHaveLength(1);expect(sessions('claude')).toHaveLength(1);expect(claudeMessages()).toHaveLength(0);

  // Druga blokada: nowa sesja odbiorcy pod nowym kluczem, odstęp 15 minut, dowody w osobnym katalogu.
  await due();await ticks(4);
  expect(sessions('codex')).toHaveLength(2);expect(sessions('codex')[1].key).toBe(`store:${buildId}:review:${revision}:ponowny-odbior:1`);
  r=await run();[,review]=await steps();
  expect(r.report.environment_retry).toMatchObject({attempt:2,minutes:15});expect(r.revision).toBe(revision);expect(r.status).toBe('reviewing');
  expect(review).toMatchObject({state:'queued',resume_epoch:2,request_key:`store:${buildId}:review:${revision}:ponowny-odbior:2`,gateway_session:null});
  expect(new Date(review.retry_after).getTime()-Date.now()).toBeGreaterThan(14*60e3);
  for(const dir of [String(revision),`${revision}-ponowny-1`])expect((await stat(path.join(root,'store-builds',buildId,'reviews',dir,'proof.png'))).isFile()).toBe(true);

  // Środowisko działa: trzeci odbiór zalicza tę samą wersję — bez żadnej poprawki i bez zmiany rewizji.
  await due();await ticks(6);
  r=await run();
  expect(r).toMatchObject({status:'ready',revision,candidate_hash:hash,error:null});expect(r.report).toMatchObject({passed:true,environment_blocked:false});
  expect((await steps()).map(s=>[s.kind,s.state])).toEqual([['build','processed'],['review','processed']]);
  expect(sessions('codex')).toHaveLength(3);expect(sessions('claude')).toHaveLength(1);expect(claudeMessages()).toHaveLength(0);
 });

 it('powtórka czeka na gotową maszynę odbioru z powodem w panelu, a po wdrożonej poprawce środowiska rusza przed terminem',async()=>{
  blocked=1;
  await ticks(10);
  let r=await run();
  expect(r.report.environment_retry).toMatchObject({attempt:1,versions:{'worker-2':'v1'}});
  // Termin minął, ale przeglądarka środowiska niegotowa: bez nowej sesji, powód zamiast godziny.
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true,version:'v1',browser_ready:false,browser_free:6}],models:{ids:['gpt-6.1-sol']}});resetReviewCapabilities();
  await due();await ticks(3);
  expect(sessions('codex')).toHaveLength(1);
  r=await run();
  expect(r.error).toBe('Odbiór czeka na sprawną przeglądarkę środowiska · przeglądarka środowiska niegotowa (worker-2) · przyczyna: Browser Use nie udostępnia Chrome');
  expect(await status()).toMatchObject({system_wait:r.error,operator_wait:null});
  // Termin w przyszłości, ale maszyna wróciła z nową wersją (poprawka środowiska): odbiór rusza od razu i zalicza.
  await baza().query("UPDATE store_build_steps SET retry_after=now()+interval '30 minutes' WHERE build_id=$1 AND kind='review'",[buildId]);
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true,version:'v2',browser_ready:true,browser_free:6}],models:{ids:['gpt-6.1-sol']}});resetReviewCapabilities();
  await ticks(6);
  expect(sessions('codex')).toHaveLength(2);
  expect(await run()).toMatchObject({status:'ready',error:null,report:{passed:true}});
 });

 // Odbiór na Macu (agents [claude, codex]) przy wyłączonej maszynie Windows: zapisana powtórka i kontrakt zamrożony przy budowie
 // idą z opisem Maca, zamiast zgłaszać blokadę środowiska z kontraktem „na Windowsie”.
 it('odbiór na Macu floty: bramka bierze Maca mimo wyłączonej maszyny Windows, a zapisane kontrakty „na Windowsie” dostają opis Maca',async()=>{
  blocked=2;
  await ticks(10);
  const legacy=(t:string)=>t.replace('testerem sklepu na Macu (macOS),','testerem sklepu na Windowsie,')
   .replace(' Pulpit macOS tej maszyny to właściwe środowisko odbioru; nie stawiaj zastępczej przeglądarki.',' Nie buduj środowiska przeglądarki na Linuxie.');
  const queued=(await steps()).filter((s:any)=>s.kind==='review').at(-1);
  expect(queued).toMatchObject({state:'queued',gateway_session:null});
  expect(legacy(queued.request_body.instructions)).toContain('testerem sklepu na Windowsie,');
  // Stan sprzed zmiany: powtórka zapisana z kontraktem „na Windowsie” i taki sam kontrakt zamrożony przy budowie.
  await baza().query("UPDATE store_build_steps SET request_body=jsonb_set(request_body,'{instructions}',to_jsonb($2::text)) WHERE id=$1",[queued.id,legacy(queued.request_body.instructions)]);
  const frozen=(await run()).instructions?.review;expect(typeof frozen).toBe('string');
  await baza().query("UPDATE store_build_runs SET instructions=jsonb_set(instructions,'{review}',to_jsonb($2::text)) WHERE id=$1",[buildId,legacy(frozen)]);
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',agents:['codex'],online:false,version:'v1',browser_ready:true,browser_free:20},
   {id:'worker-3',agent:'claude',agents:['claude','codex'],online:true,version:'v3',browser_ready:true,browser_free:28,claim_block:null}],models:{ids:['claude-opus-5-5','gpt-6.1-sol']}});resetReviewCapabilities();
  // Zapisana powtórka rusza na Macu z bieżącym opisem maszyny (zapisanym w kroku), znowu trafia na blokadę…
  await due();await ticks(6);
  expect(sessions('codex')).toHaveLength(2);
  expect(((await steps()).find((s:any)=>s.id===queued.id)??{request_body:{instructions:''}}).request_body.instructions).not.toContain('Windows');
  // …a następna powtórka, zbudowana z kontraktu zamrożonego przy budowie, też idzie z opisem Maca i zalicza odbiór.
  expect((await run()).report.environment_retry.versions).toMatchObject({'worker-3':'v3'});
  await due();await ticks(6);
  expect(sessions('codex')).toHaveLength(3);
  for(const s of sessions('codex')){
   expect(s.body.instructions).toContain('testerem sklepu na Macu (macOS),');
   expect(s.body.instructions).not.toMatch(/Windows|Linux/);
  }
  expect(await run()).toMatchObject({status:'ready',error:null,report:{passed:true}});
 });
 it('powtórka, którą środowisko już przyjęło (odpowiedź zginęła), zostaje z dawną treścią — bez 409 i bez drugiej sesji',async()=>{
  blocked=1;
  await ticks(10);
  const queued=(await steps()).filter((s:any)=>s.kind==='review').at(-1);
  const old=queued.request_body.instructions.replace('testerem sklepu na Macu (macOS),','testerem sklepu na Windowsie,');
  await baza().query("UPDATE store_build_steps SET request_body=jsonb_set(request_body,'{instructions}',to_jsonb($2::text)) WHERE id=$1",[queued.id,old]);
  // Środowisko przyjęło zlecenie z dawną treścią, ale panel nie zapisał gateway_session.
  await nowaSesja(queued.request_key,{...queued.request_body,instructions:old});
  const before=sessions('codex').length;
  fake.capabilities({workers:[{id:'worker-3',agent:'claude',agents:['claude','codex'],online:true,version:'v3',browser_ready:true,browser_free:28,claim_block:null}],models:{ids:['gpt-6.1-sol']}});resetReviewCapabilities();
  await due();await ticks(6);
  expect(sessions('codex')).toHaveLength(before);
  expect(((await steps()).find((s:any)=>s.id===queued.id)).request_body.instructions).toBe(old);
  expect(await run()).toMatchObject({status:'ready',error:null,report:{passed:true}});
 });
 it('„Wznów odbiór” sklepu stojącego na limicie odbiorów: sam nowy odbiór tej samej wersji, bez sesji Opusa',async()=>{
  await ticks(10);
  expect((await run()).status).toBe('ready');
  // Stan sprzed zmiany: trzeci odbiór (raport bez environment_blocked) zablokował sklep na limicie.
  const failed={...visualReport(buildId,false),checks:visualReport(buildId,false).checks.map((c,i)=>i===0?{...c,passed:false}:c)};
  await baza().query("UPDATE store_build_runs SET status='blocked',error=$2,report=$3,revision=revision+3,sale_revision=revision WHERE id=$1",[buildId,REVIEW_LIMIT_ERROR,failed]);
  await baza().query('UPDATE store_build_steps SET revision=revision+3 WHERE build_id=$1',[buildId]);
  const before=await run();
  expect(await status()).toMatchObject({status:'blocked',can_resume_review:true,can_repeat_review:true,blocker:{kind:'review'}});
  // Panel operatora wznawia; usługa (MCP, agent) nie może.
  const service=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'resume_review',product_id:product,build_id:buildId})}));
  expect(service!.status).toBe(403);
  const resumed=await resumeBlockedReview('main',{build_id:buildId,product_id:product});
  expect(resumed).toMatchObject({id:buildId,status:'reviewing',error:null,revision:before.revision,sale_revision:before.sale_revision+1,candidate_hash:hash});
  const review=(await steps()).find(s=>s.kind==='review')!;
  expect(review).toMatchObject({state:'queued',retry_after:null,gateway_session:null,previous_session:null,request_key:`store:${buildId}:review:${before.revision}:ponowny-odbior:1`});
  // Drugi klik w trakcie odbioru nic nie zleca.
  await expect(resumeBlockedReview('main',{build_id:buildId,product_id:product})).rejects.toThrow();
  await ticks(6);
  expect(await run()).toMatchObject({status:'ready',revision:before.revision,report:{passed:true}});
  expect(sessions('codex')).toHaveLength(2);expect(sessions('claude')).toHaveLength(1);expect(claudeMessages()).toHaveLength(0);
 });

 // Bez limitu odbiorów:
 // sklep zatrzymany dawnym limitem sam dostaje poprawkę Opusa z ostatnim raportem i wraca do pętli, bez kliknięcia w panelu.
 it('sklep na dawnym limicie odbiorów: worker sam zleca poprawkę z ostatnim raportem i sklep kończy odbiór',async()=>{
  await ticks(10);
  expect((await run()).status).toBe('ready');
  const failed={...visualReport(buildId,false),checks:visualReport(buildId,false).checks.map((c,i)=>i===0?{...c,passed:false}:c)};
  await baza().query("UPDATE store_build_runs SET status='blocked',error=$2,report=$3,revision=revision+3,sale_revision=revision WHERE id=$1",[buildId,REVIEW_LIMIT_ERROR,failed]);
  await baza().query('UPDATE store_build_steps SET revision=revision+3 WHERE build_id=$1',[buildId]);
  const before=await run(),claude=sessions('claude').length;
  await ticks(1);
  expect(await run()).toMatchObject({status:'repairing',error:null,revision:before.revision+1});
  expect((await steps()).find(s=>s.kind==='repair'&&s.revision===before.revision+1)).toBeTruthy();
  await ticks(12);
  expect((await run()).status).toBe('ready');
  expect(sessions('claude').length+claudeMessages().length).toBeGreaterThan(claude);
 });

 it('„Przerwij” w trakcie oczekiwania na środowisko: sklep nie utyka — „Wznów odbiór” zleca nowy odbiór od razu',async()=>{
  blocked=1;await ticks(10);
  expect((await run()).status).toBe('reviewing');
  const stop=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({action:'stop',product_id:product,build_id:buildId})}));
  expect(stop!.status).toBe(200);
  expect(await status()).toMatchObject({status:'blocked',execution_state:'queued',can_resume_review:true,can_repeat_review:true,system_wait:null});
  const resumed=await resumeBlockedReview('main',{build_id:buildId,product_id:product});
  expect(resumed).toMatchObject({status:'reviewing',error:null});
  const review=(await steps()).find(s=>s.kind==='review')!;
  expect(review).toMatchObject({state:'queued',retry_after:null,request_key:`store:${buildId}:review:${resumed.revision}:ponowny-odbior:2`});
  await ticks(6);
  expect(await run()).toMatchObject({status:'ready',report:{passed:true}});expect(sessions('codex')).toHaveLength(2);expect(claudeMessages()).toHaveLength(0);
 });
 it('sklep z raportem environment_blocked, który stanął z innego powodu, też wznawia sam odbiór',async()=>{
  blocked=1;await ticks(10);
  const r=await run();expect(r.report.environment_blocked).toBe(true);
  // Np. operator przerwał czekanie albo błąd serwera zatrzymał sklep po zapisaniu raportu.
  await baza().query("UPDATE store_build_runs SET status='blocked',error='Przerwano na prośbę operatorki' WHERE id=$1",[buildId]);
  await baza().query("UPDATE store_build_steps SET state='processed',retry_after=NULL WHERE build_id=$1 AND kind='review'",[buildId]);
  expect(await status()).toMatchObject({can_repeat_review:true,blocker:{kind:'review',environment:true}});
  expect(await resumeBlockedReview('main',{build_id:buildId,product_id:product})).toMatchObject({status:'reviewing',sale_revision:r.sale_revision});
  await ticks(6);
  expect(await run()).toMatchObject({status:'ready',report:{passed:true}});expect(claudeMessages()).toHaveLength(0);
 });
});
