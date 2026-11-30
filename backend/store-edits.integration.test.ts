import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {launchBuild,storeBuildTick,storefront,buildContext,SRODOWISKO_BUILD_RETAIN_DAYS,resumeBlockedReview,confirmCurrentDelivery} from './store-runtime';
import {domainAlternates} from './store-market';
import {storeInput} from './store-mcp';
import {requestStoreEdit} from './store-edits';
import {storeBuilderHandler} from './store-builder';
import {validateBundle,visualReviewChecks,reviewChecks} from './store-bundle';
import {STORE_INSTRUCTION_VERSION,STORE_VISUAL_INSTRUCTION_VERSION} from './store-instructions';
import {STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION} from './store-sale-instructions';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';

describe.skipIf(!process.env.TEST_DATABASE_URL)('operator store corrections',()=>{
 let root:string,fake:FakeSrodowisko,build:any,product:string,changed=false;
 const key='store-edit-integration-key-over-32-chars';
 const bundle=()=>({version:1 as const,files:[{path:'index.html',base64:Buffer.from(changed?'<html><body><h1>Corrected</h1></body></html>':'<html><body><h1>Original</h1></body></html>').toString('base64')}]});
 const row=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[build.id])).rows[0];
 const tick=async(n=10)=>{for(let i=0;i<n;i++)await storeBuildTick();};
 const intent=(extra:Record<string,unknown>={})=>({build_id:build.id,product_id:product,request_id:randomUUID(),base_hash:build.candidate_hash,notes:'Connect the product motion continuously',...extra});
 const page=(url:string)=>storefront(new Request(url,{headers:{host:'shops.localhost'}}));
 const succeed=(run:FakeRun,session:FakeSession)=>{
  const visual=session.body.metadata?.instruction_version===STORE_VISUAL_INSTRUCTION_VERSION;
  const report={version:visual?3:1,build_id:build.id,candidate_hash:validateBundle(bundle()).hash,passed:true,checks:(visual?visualReviewChecks:reviewChecks).map(name=>({name,passed:true,evidence:['proof.txt'],details:'Checked '+name})),issues:[]};
  fake.finish(run.run_id,{state:'succeeded',files:session.body.agent==='codex'?{'store-review.json':report,'proof.txt':'evidence'}:{'store-bundle.json':bundle()}});
 };
 // Rekord sesji jest, ale środowisko skasowało jej rozmowę (retain_days): `claude --resume` kończy się agent_crashed, koszt 0.
 const gone=(run:FakeRun)=>fake.finish(run.run_id,{state:'failed',error:{code:'agent_crashed',message:`No conversation found with session ID: ${run.session_id} | kod wyjścia 1`}});
 const listed=async()=>(await (await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'list',product_id:product})})))!.json()).builds[0];
 const builderSessions=()=>fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions'&&c.body.agent==='claude');
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-edits-'));fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');changed=false;product=randomUUID();
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY',key);vi.stubEnv('ASSET_DIR',root);vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);
  fake.autopilot(succeed);
  const response=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'aether-1',snapshot:{product_id:product,product:{name:'Fixture'}}})}));
  const draft=(await response!.json()).draft;
  build=await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'});await tick();build=await row();expect(build.status).toBe('ready');
 });
 afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 // Po zaliczonym odbiorze poprawka wyglądu pełnego sklepu przechodzi do setup (test niżej), a poprawka sprzedaży — do „Opublikuj”.
 it('a full build blocked in the design stage is corrected as design, not as sale',async()=>{
  await baza().query("UPDATE store_build_runs SET build_mode='full',sale_stage='design',status='blocked',error='Sklep wymaga dalszych poprawek po trzech odbiorach' WHERE id=$1",[build.id]);
  const edit=await requestStoreEdit('main',intent());
  expect(edit.edit.mode).toBe('visual');expect(await row()).toMatchObject({edit_mode:'visual',status:'queued',sale_stage:'design',error:null});
 });
 it('edits an accepted design without a domain, binds the target and replays the same request exactly once',async()=>{
  await baza().query("UPDATE store_build_runs SET build_mode='full',sale_stage='setup',design_completed_at=now(),design_hash=candidate_hash,status='queued' WHERE id=$1",[build.id]);
  await baza().query("INSERT INTO store_launches(build_id,state) VALUES($1,'proposed')",[build.id]);
  const target={selector:'#product',tag:'canvas',text:'',viewport:{width:390,height:844},scroll:{x:0,y:3200},rect:{x:0,y:0,width:390,height:844},point:{x:195,y:420}};
  const edit=intent({target}),[a,b]=await Promise.all([requestStoreEdit('main',edit),requestStoreEdit('main',edit)]);
  expect(a.edit.id).toBe(b.edit.id);expect((await row()).revision).toBe(build.revision+1);
  await expect(requestStoreEdit('ai',edit)).rejects.toThrow('Nieznany');
  await expect(requestStoreEdit('main',{...edit,notes:'Different'})).rejects.toThrow('innej zmiany');
  const ctx=await buildContext(build.id);expect(ctx.edit_request.target).toEqual(target);expect(ctx.build_mode).toBe('visual_preview');
  const source=await storeInput(new Request(ctx.edit_request.source_bundle_url),build.id,'edit-source');expect((await source.json()).files).toEqual(bundle().files);
  changed=true;await tick();const done=await row();expect(done).toMatchObject({sale_stage:'setup',status:'queued',edit_mode:null,design_hash:validateBundle(bundle()).hash});
  const msgs=fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${build.build_session}/messages`);
  expect(msgs).toHaveLength(1);expect(msgs[0].body.prompt).toContain('Connect the product motion');expect(msgs[0].body.prompt).toContain('CIĄGŁOŚĆ RUCHU');
  expect(msgs[0].body.prompt).not.toContain('Aktualny kontrakt etapu sprzedaży zastępuje');
  expect((await baza().query('SELECT completed_hash FROM store_build_edits WHERE id=$1',[a.edit.id])).rows[0].completed_hash).toBe(done.candidate_hash);
  expect(await (await page(done.candidate_url))!.text()).toContain('Corrected');
 });
 it('rejects stale targets and concurrent new edits, and permits another correction after a terminal failed review',async()=>{
  await expect(requestStoreEdit('main',intent({base_hash:'0'.repeat(64)}))).rejects.toThrow('Podgląd zmienił');
  await baza().query("UPDATE store_build_runs SET status='blocked' WHERE id=$1",[build.id]);
  await requestStoreEdit('main',intent());
  await expect(requestStoreEdit('main',intent())).rejects.toThrow('Poczekaj');
  expect((await baza().query('SELECT count(*)::int AS n FROM store_build_edits WHERE build_id=$1',[build.id])).rows[0].n).toBe(1);
 });
 it('starts a new session only after a confirmed missing old session, with the original source bundle',async()=>{
  fake.sessions.delete(build.build_session);changed=true;await requestStoreEdit('main',intent());await tick();
  const done=await row();expect(done.status).toBe('ready');expect(done.build_session).not.toBe(build.build_session);
  const replacement=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions'&&c.body.agent==='claude').at(-1)!;
  expect(replacement.body.prompt).toContain('source_bundle_url');expect(replacement.body.prompt).toContain(build.candidate_hash);
  expect(await readFile(path.join(root,'store-builds',done.id,done.candidate_hash,'index.html'),'utf8')).toContain('Corrected');
 });
 it('retries an edit once in a new session with the source bundle when the accepted message finds no conversation',async()=>{
  // Sesja bez rozmowy: POST /messages przyjęty, przebieg agent_crashed „No conversation found” zamiast blokady budowy.
  fake.autopilot((run,session)=>run.kind==='message'&&session.session_id===build.build_session?gone(run):succeed(run,session));
  changed=true;const {edit}=await requestStoreEdit('main',intent({notes:'daj możliwość kupienia 3/4/6 sztuk'}));await tick();
  const done=await row();expect(done).toMatchObject({status:'ready',edit_mode:null,error:null});expect(done.build_session).not.toBe(build.build_session);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${build.build_session}/messages`)).toHaveLength(1);
  const [,replacement,extra]=builderSessions();expect(extra).toBeUndefined();
  expect(replacement.headers['idempotency-key']).toMatch(new RegExp(`^store:${build.id}:repair:${build.revision+1}:nowa-sesja:`));
  expect(replacement.body.prompt).toContain('daj możliwość kupienia 3/4/6 sztuk');expect(replacement.body.prompt).toContain('source_bundle_url');
  expect(replacement.body.prompt).toContain('pracujesz w nowej sesji');expect(replacement.body.retain_days).toBe(SRODOWISKO_BUILD_RETAIN_DAYS);
  expect((await baza().query('SELECT completed_hash FROM store_build_edits WHERE id=$1',[edit.id])).rows[0].completed_hash).toBe(done.candidate_hash);
  expect(await (await page(done.candidate_url))!.text()).toContain('Corrected');
  expect(await listed()).toMatchObject({id:build.id,last_edit:{id:edit.id,status:'done',error:null}});
 });
 it('tries the new session only once, then a re-sent edit from the blocked build skips the dead session',async()=>{
  fake.autopilot((run,session)=>session.body.agent==='claude'?gone(run):succeed(run,session));
  const first=await requestStoreEdit('main',intent());expect(await listed()).toMatchObject({last_edit:{id:first.edit.id,status:'pending'}});
  await tick();const blocked=await row();
  expect(blocked.status).toBe('blocked');expect(blocked.error).toContain('nie ma już rozmowy tej sesji');expect(builderSessions()).toHaveLength(2);
  expect(await listed()).toMatchObject({can_edit:true,last_edit:{id:first.edit.id,status:'failed',error:blocked.error}});
  fake.autopilot(succeed);changed=true;const second=await requestStoreEdit('main',intent({notes:'Show bundles of 3, 4 and 6'}));await tick();
  const done=await row();expect(done.status).toBe('ready');expect(builderSessions()).toHaveLength(3);
  expect(fake.calls.filter(c=>c.method==='POST'&&/\/messages$/.test(c.path))).toHaveLength(1);
  expect(builderSessions()[2].body.prompt).toContain('Show bundles of 3, 4 and 6');expect(builderSessions()[2].body.prompt).not.toContain('zbuduj sklep od nowa');
  expect(await listed()).toMatchObject({last_edit:{id:second.edit.id,status:'done'}});
 });
 it('settles the step of a build the agent blocked mid-step, so the operator correction resumes it',async()=>{
  let held:{run:FakeRun;session:FakeSession}|null=null;
  fake.autopilot((run,session)=>{if(session.body.agent==='claude'&&(!held||held.run.run_id===run.run_id)){held??={run,session};return;}succeed(run,session);});
  await requestStoreEdit('main',intent());await tick(3);
  const step=(await baza().query("SELECT * FROM store_build_steps WHERE build_id=$1 AND kind='repair'",[build.id])).rows[0];expect(['queued','running']).toContain(step.state);
  // report_blocker w trakcie kroku: budowa „blocked”, a agent kończy swój przebieg w środowisku.
  await baza().query("UPDATE store_build_runs SET status='blocked',error='Realizacja AliExpress niedostępna: Missing AliExpress mapping' WHERE id=$1",[build.id]);
  succeed(held!.run,held!.session);
  const edit=(notes:string)=>storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'edit',...intent({notes})})}));
  const refused=(await edit('Mapowanie naprawione'))!;
  expect(refused.status).toBe(409);expect(await refused.json()).toEqual({error:'Poczekaj na zakończenie obecnej budowy i odbioru'});
  await tick(1);expect((await baza().query('SELECT state FROM store_build_steps WHERE id=$1',[step.id])).rows[0].state).toBe(step.state);
  await baza().query("UPDATE store_build_steps SET updated_at=now()-interval '1 minute' WHERE id=$1",[step.id]);await tick(1);
  expect((await baza().query('SELECT state FROM store_build_steps WHERE id=$1',[step.id])).rows[0].state).toBe('succeeded');
  expect(await row()).toMatchObject({status:'blocked',error:'Realizacja AliExpress niedostępna: Missing AliExpress mapping'});
  changed=true;expect((await edit('Mapowanie naprawione — wywołaj configure_fulfillment ponownie'))!.status).toBe(202);await tick();
  expect((await row()).status).toBe('ready');expect(builderSessions().at(-1)?.body.prompt??'').not.toContain('zbuduj sklep od nowa');
 });
 it('„Wznów odbiór”: blokada agenta po niezaliczonym odbiorze — jedna notka odbioru, bez terminu dostawy; wznowienie przetwarza paczkę bez nowej sesji Opusa',async()=>{
  let held:{run:FakeRun;session:FakeSession}|null=null;
  fake.autopilot((run,session)=>{if(session.body.agent==='claude'&&(!held||held.run.run_id===run.run_id)){held??={run,session};return;}succeed(run,session);});
  await requestStoreEdit('main',intent());await tick(3);
  const step=(await baza().query("SELECT * FROM store_build_steps WHERE build_id=$1 AND kind='repair'",[build.id])).rows[0];
  // Raport odbioru tej wersji oblał order_webhook; agent w poprawce zgłasza, że przyczyna jest po stronie backendu.
  const report={version:2,build_id:build.id,candidate_hash:build.candidate_hash,passed:false,checks:reviewChecks.map(name=>({name,passed:name!=='order_webhook',evidence:['proof.txt'],details:'x'})),issues:[]};
  const blocker='order_webhook / source_preference: backend zakłada zamówienia z ALLOW_BACKUP; zamówienia produktu z jednym źródłem PRIMARY mają dostawać source_preference=FORCE_SOURCE.';
  await baza().query("UPDATE store_build_runs SET status='blocked',error=$2,report=$3 WHERE id=$1",[build.id,blocker,report]);
  // Przed końcem kroku nie ma czego wznawiać.
  expect(await listed()).toMatchObject({blocker:{kind:'review',checks:['order_webhook']},can_resume_review:false});
  await expect(resumeBlockedReview('main',{build_id:build.id,product_id:product})).rejects.toThrow('Opus skończył krok');
  succeed(held!.run,held!.session);
  await baza().query("UPDATE store_build_steps SET updated_at=now()-interval '1 minute' WHERE id=$1",[step.id]);await tick(1);
  expect(await listed()).toMatchObject({status:'blocked',execution_state:'succeeded',blocker:{kind:'review',checks:['order_webhook']},can_resume_review:true,can_resume_delivery:false});
  // To nie jest blokada terminu dostawy: potwierdzenie odmawia, zanim zleci płatną poprawkę.
  await expect(confirmCurrentDelivery('main',{build_id:build.id,product_id:product})).rejects.toThrow('nie stoi na terminie');
  // Agent (klucz usługi) nie wznawia odbioru — tylko operatorka w panelu.
  const service=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'resume_review',build_id:build.id,product_id:product})}));
  expect(service!.status).toBe(403);
  const sessions=builderSessions().length;
  expect(await resumeBlockedReview('main',{build_id:build.id,product_id:product})).toMatchObject({id:build.id,status:'repairing',error:null});
  await tick();
  expect(await row()).toMatchObject({status:'ready',error:null});expect(builderSessions()).toHaveLength(sessions);
  // Po przetworzeniu kroku i nowym odbiorze nie ma już czego wznawiać.
  await expect(resumeBlockedReview('main',{build_id:build.id,product_id:product})).rejects.toThrow('Opus skończył krok');
 });
 // „Wznów odbiór”
 // po limicie zleca sam nowy odbiór tej samej wersji — bez poprawki Opusa; poprawkę z panelu nadal daje „Edytuj”.
 it('„Wznów odbiór” po limicie odbiorów: sam nowy odbiór tej samej wersji, bez poprawki Opusa',async()=>{
  const report={version:2,build_id:build.id,candidate_hash:build.candidate_hash,passed:false,checks:reviewChecks.map(name=>({name,passed:name!=='visual_mobile',evidence:['proof.txt'],details:'x'})),issues:[]};
  await baza().query("UPDATE store_build_runs SET status='blocked',error='Sklep wymaga dalszych poprawek po trzech odbiorach',report=$2 WHERE id=$1",[build.id,report]);
  expect(await listed()).toMatchObject({blocker:{kind:'review',checks:['visual_mobile']},can_resume_review:true,can_repeat_review:true,can_edit:true});
  const sessions=builderSessions().length;
  expect(await resumeBlockedReview('main',{build_id:build.id,product_id:product})).toMatchObject({status:'reviewing',revision:build.revision,candidate_hash:build.candidate_hash});
  const step=(await baza().query("SELECT * FROM store_build_steps WHERE build_id=$1 AND kind='review' AND revision=$2",[build.id,build.revision])).rows[0];
  expect(step).toMatchObject({state:'queued',previous_session:null,gateway_session:null,retry_after:null});expect(step.request_key).toContain(':ponowny-odbior:');
  await tick();expect(await row()).toMatchObject({status:'ready',revision:build.revision});expect(builderSessions()).toHaveLength(sessions);
 });
 it('recovers a build blocked earlier by a missing conversation: the next edit starts a new session instead of messaging it',async()=>{
  await requestStoreEdit('main',intent());await tick(2);
  const step=(await baza().query("SELECT * FROM store_build_steps WHERE build_id=$1 AND kind='repair'",[build.id])).rows[0];expect(step.previous_session).toBe(build.build_session);
  // Stan sprzed poprawki: krok wstrzymany na agent_crashed, build_session wciąż wskazuje martwą sesję.
  const run=gone(fake.runs.get(step.srodowisko_run)!);
  await baza().query("UPDATE store_build_steps SET state='failed',result=$2 WHERE id=$1",[step.id,{stan:'failed',blad:{reason:'agent_crashed',error:run.error!.message,error_code:'agent_crashed'},przebieg:run.run_id}]);
  await baza().query("UPDATE store_build_runs SET status='blocked',error='Agent zakończył zadanie: failed (agent_crashed)' WHERE id=$1",[build.id]);
  changed=true;await requestStoreEdit('main',intent({notes:'daj możliwość kupienia 3/4/6 sztuk'}));await tick();
  const done=await row();expect(done.status).toBe('ready');expect(done.build_session).not.toBe(build.build_session);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${build.build_session}/messages`)).toHaveLength(1);
  expect(builderSessions()).toHaveLength(2);expect(builderSessions()[1].body.prompt).toContain('pracujesz w nowej sesji');
 });
 it('reconciles a lost accepted response with the same session and key without starting another build',async()=>{
  changed=true;await requestStoreEdit('main',intent());await tick(1);
  fake.failures.push({method:'POST',path:/\/messages$/,status:503,code:'unavailable',message:'lost response',afterAccept:true});
  await tick(1);const before=(await row()).build_session;await tick();
  expect((await row()).status).toBe('ready');expect((await row()).build_session).toBe(before);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions'&&c.body.agent==='claude')).toHaveLength(1);
  const edits=fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${before}/messages`);
  expect(edits).toHaveLength(2);expect(edits[0].headers['idempotency-key']).toBe(edits[1].headers['idempotency-key']);
 });
 it('keeps the published version serving throughout edits and awaits publication after review',async()=>{
  await baza().query("UPDATE store_build_runs SET build_mode='full',sale_stage='sale',instruction_version=$2,instructions=$3,live_url=$4 WHERE id=$1",[build.id,STORE_INSTRUCTION_VERSION,{build:STORE_SALE_BUILD_INSTRUCTION,review:STORE_SALE_REVIEW_INSTRUCTION},`http://shops.localhost:8080/s/${build.id}/live/`]);
  const url=(await row()).live_url;await requestStoreEdit('main',intent());changed=true;
  expect(await (await page(url))!.text()).toContain('Original');await tick();
  const done=await row();expect(done).toMatchObject({status:'awaiting_publish',published_hash:build.candidate_hash,edit_mode:null,publish_approved_at:null});
  expect(await (await page(url))!.text()).toContain('Original');expect(await (await page(done.candidate_url))!.text()).toContain('Corrected');
  await baza().query("INSERT INTO store_launches(build_id,state,domain) VALUES($1,'ready','fixture.example')",[build.id]);
  await baza().query("INSERT INTO store_market_routes(build_id,domain,path,owner_build_id) VALUES($1,'fixture.example','de-de',$1)",[build.id]);
  expect(await domainAlternates('fixture.example')).toMatchObject({alternates:[{href:'https://fixture.example/'},{href:'https://fixture.example/de-de/'}]});
  const plain=await (await page(done.candidate_url))!.text();expect(plain).not.toContain('data-store-studio');
  const studio=await (await page(done.candidate_url+'?__studio='+randomUUID()))!.text();expect(studio).toContain('data-store-studio');
 });
 // „Zrób z tego sklep do sprzedaży”: gotowy podgląd staje się pełnym sklepem z odebranym wyglądem.
 it('turns a ready visual preview into a sale store at the accepted design, waiting for a domain',async()=>{
  const act=async(body:Record<string,unknown>)=>(await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({product_id:product,build_id:build.id,...body})})))!;
  expect(await listed()).toMatchObject({id:build.id,build_mode:'visual_preview',can_sell:true});
  await baza().query("UPDATE store_build_runs SET lease_until=now()+interval '1 minute' WHERE id=$1",[build.id]);
  expect((await act({action:'to_sale'})).status).toBe(409);
  await baza().query('UPDATE store_build_runs SET lease_until=NULL WHERE id=$1',[build.id]);
  const res=await act({action:'to_sale'});expect(res.status).toBe(202);expect((await res.json()).created).toBe(true);
  const r=await row();
  expect(r).toMatchObject({build_mode:'full',sale_stage:'setup',status:'queued',design_hash:build.candidate_hash,revision:build.revision+1,sale_revision:build.revision+1,live_url:null,build_session:build.build_session,instruction_version:STORE_INSTRUCTION_VERSION});
  expect(r.instructions).toEqual({build:STORE_SALE_BUILD_INSTRUCTION,review:STORE_SALE_REVIEW_INSTRUCTION});expect(r.design_completed_at).toBeTruthy();
  expect((await baza().query('SELECT state FROM store_launches WHERE build_id=$1',[build.id])).rows[0].state).toBe('searching');
  expect(await listed()).toMatchObject({can_sell:false});
  expect(await (await act({action:'to_sale'})).json()).toMatchObject({created:false});
  // Bez zatwierdzonej domeny nic nie rusza: żadnej nowej sesji ani wiadomości do kreatora.
  const before=fake.calls.length;await tick(2);
  expect(fake.calls.slice(before).filter(c=>c.method==='POST')).toEqual([]);expect((await row()).status).toBe('queued');
 });
 // „Przerwij budowę”: pomyłkowo uruchomiony sklep do sprzedaży staje w trakcie pracy agenta.
 it('stops a build in progress, cancels the current run in the environment and lets the store be deleted',async()=>{
  const act=async(body:Record<string,unknown>)=>(await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({product_id:product,build_id:build.id,...body})})))!;
  expect(await listed()).toMatchObject({can_stop:false});
  expect((await act({action:'stop'})).status).toBe(409);
  fake.autopilot(()=>{});
  // Nowa rewizja w kolejce: pierwszy takt zapisuje krok budowy, drugi zakłada sesję, której przebieg zostaje w kolejce środowiska.
  await baza().query("UPDATE store_build_runs SET revision=revision+1,status='queued',lease_until=NULL WHERE id=$1",[build.id]);
  await tick(2);expect((await row()).status).toBe('building');const step=(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1 ORDER BY created_at DESC LIMIT 1',[build.id])).rows[0];
  expect(step.gateway_session).toBeTruthy();expect(fake.runs.get(step.srodowisko_run)!.state).toBe('queued');
  expect(await listed()).toMatchObject({can_stop:true,can_delete:false});
  await baza().query("UPDATE store_build_runs SET lease_until=now()+interval '1 minute' WHERE id=$1",[build.id]);
  const leased=await act({action:'stop'});expect(leased.status).toBe(409);expect((await leased.json()).error).toContain('Spróbuj');
  await baza().query('UPDATE store_build_runs SET lease_until=NULL WHERE id=$1',[build.id]);
  const stopped=await act({action:'stop'});expect(stopped.status).toBe(200);expect(await stopped.json()).toEqual({stopped:true});
  expect(await row()).toMatchObject({status:'blocked',error:'Przerwano na prośbę operatorki'});
  expect(fake.runs.get(step.srodowisko_run)!.state).toBe('cancelled');
  expect((await act({action:'stop'})).status).toBe(200);
  expect(await listed()).toMatchObject({can_stop:false,can_delete:true});
  expect((await act({action:'delete'})).status).toBe(200);
 });
 // „Usuń sklep”: stare sklepy testowe znikają z listy, podglądu i pracy workera; szukanie domeny bez zakupu znika razem z nimi.
 it('soft-deletes an idle store with its domain search, and refuses work in progress, a bought domain or a publication',async()=>{
  const act=async(body:Record<string,unknown>)=>(await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({product_id:product,build_id:build.id,...body})})))!;
  expect(await listed()).toMatchObject({id:build.id,can_delete:true});
  await baza().query("UPDATE store_build_runs SET status='building' WHERE id=$1",[build.id]);
  expect((await listed()).can_delete).toBe(false);
  const busy=await act({action:'delete'});expect(busy.status).toBe(409);expect((await busy.json()).error).toContain('Poczekaj');
  await baza().query("UPDATE store_build_runs SET build_mode='full',sale_stage='setup',design_completed_at=now(),status='queued',lease_until=NULL WHERE id=$1",[build.id]);
  await baza().query("INSERT INTO store_launches(build_id,state,purchase_started_at) VALUES($1,'purchasing',now())",[build.id]);
  expect((await listed()).can_delete).toBe(false);
  const bought=await act({action:'delete'});expect(bought.status).toBe(409);expect((await bought.json()).error).toContain('kupioną domenę');
  await baza().query("UPDATE store_launches SET state='proposed',purchase_started_at=NULL WHERE build_id=$1",[build.id]);
  await baza().query('UPDATE store_build_runs SET published_hash=candidate_hash WHERE id=$1',[build.id]);
  expect((await act({action:'delete'})).status).toBe(409);
  await baza().query('UPDATE store_build_runs SET published_hash=NULL WHERE id=$1',[build.id]);
  // Nierozliczone zlecenie blokuje żywy sklep, ale nie martwą budowę, która już go nie rozliczy.
  await baza().query("INSERT INTO store_build_operations(id,build_id,operation_key,tool,arguments,status,reserved_usd) VALUES($1,$2,'img-1','higgsfield.generate_image_batch','{}','pending',0.3)",[randomUUID(),build.id]);
  const open=await act({action:'delete'});expect(open.status).toBe(409);expect((await open.json()).error).toContain('rozlicz');
  await baza().query("UPDATE store_build_runs SET status='blocked',error='429' WHERE id=$1",[build.id]);
  expect(await listed()).toMatchObject({id:build.id,can_delete:true});
  const done=await act({action:'delete'});expect(done.status).toBe(200);expect(await done.json()).toEqual({deleted:true});
  expect((await act({action:'delete'})).status).toBe(200);
  expect(await listed()).toBeUndefined();
  expect((await act({action:'status'})).status).toBe(404);
  expect((await baza().query('SELECT 1 FROM store_launches WHERE build_id=$1',[build.id])).rowCount).toBe(0);
  expect((await page(build.candidate_url))!.status).toBe(404);
  const before=fake.calls.length;await tick(3);expect(fake.calls.length).toBe(before);expect((await row()).status).toBe('blocked');
  expect((await baza().query('SELECT status FROM store_build_operations WHERE build_id=$1',[build.id])).rows).toEqual([{status:'pending'}]);
  await expect(requestStoreEdit('main',intent())).rejects.toThrow('Nieznany');
 });
});
