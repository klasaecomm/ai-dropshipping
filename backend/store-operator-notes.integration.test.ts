import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {launchBuild,storeBuildTick,buildContext,buildCapability} from './store-runtime';
import {storeInput,storeMcp,storeWorkingPreviewUpload} from './store-mcp';
import {requestStoreEdit} from './store-edits';
import {storeBuilderHandler} from './store-builder';
import {validateBundle,visualReviewChecks} from './store-bundle';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
// Uwagi operatora w trakcie budowy: steer przez get_context/preview-state, gwarancja przez kolejkę serwera.
describe.skipIf(!process.env.TEST_DATABASE_URL)('operator notes while the store is still being built',()=>{
 let root:string,fake:FakeSrodowisko,build:any,product:string,reviews=0,failFirstReview=false,applied:string[]=[],last:any;
 const hold=new Set<string>();
 const key='store-notes-integration-key-over-32-chars';
 const NOTE='Większe logo w nagłówku, kolor marki na przycisku';
 const page=(text:string)=>({version:1 as const,files:[{path:'index.html',base64:Buffer.from(`<html><body><h1>${text}</h1></body></html>`).toString('base64')}]});
 const row=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[build.id])).rows[0];
 const note=async(id:string)=>(await baza().query('SELECT * FROM store_build_edits WHERE id=$1',[id])).rows[0];
 const tick=async(n=1)=>{for(let i=0;i<n;i++)await storeBuildTick();};
 const intent=(base_hash:string,extra:Record<string,unknown>={})=>({build_id:build.id,product_id:product,request_id:randomUUID(),base_hash,notes:NOTE,...extra});
 const listed=async()=>(await (await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'list',product_id:product})})))!.json()).builds[0];
 const upload=async(text:string)=>(await storeWorkingPreviewUpload(new Request(`http://app/api/store-builder/working-preview/${build.id}?capability=${buildCapability(build.id)}`,{method:'POST',body:JSON.stringify(page(text))}),build.id)).json();
 const builderSessions=()=>[...fake.sessions.values()].filter(s=>s.body.agent==='claude');
 const reviewerRuns=()=>[...fake.sessions.values()].filter(s=>s.body.agent==='codex').flatMap(s=>s.runs);
 const messages=(session:string)=>fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${session}/messages`);
 // „Worker”: Opus oddaje paczkę (poprawioną, gdy polecenie niosło uwagę), Codex ocenia ostatnią paczkę Opusa.
 const pilot=(run:FakeRun,session:FakeSession)=>{
  const agent=session.body.agent;if(hold.has(agent))return;
  if(agent==='claude'){last=page(run.prompt.includes(NOTE)?'Poprawiony':'Pierwszy');return void fake.finish(run.run_id,{state:'succeeded',files:{'store-bundle.json':{...last,operator_notes_applied:applied}}});}
  const passed=!(failFirstReview&&++reviews===1);
  const report={version:3,build_id:build.id,candidate_hash:validateBundle(last).hash,passed,checks:visualReviewChecks.map(name=>({name,passed:true,evidence:['proof.txt'],details:'Sprawdzono '+name})),issues:passed?[]:[{severity:'major',description:'Inny układ sekcji',steps:'Przewiń',expected:'Jak szablon',actual:'Inaczej'}]};
  fake.finish(run.run_id,{state:'succeeded',files:{'store-review.json':report,'proof.txt':'zrzut'}});
 };
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-notes-'));fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');product=randomUUID();reviews=0;failFirstReview=false;applied=[];last=page('Pierwszy');hold.clear();
  fake.sessions.clear();fake.runs.clear();fake.calls.length=0;fake.failures.length=0;fake.autopilot(pilot);
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY',key);vi.stubEnv('ASSET_DIR',root);vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);
  const response=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'aether-1',snapshot:{product_id:product,product:{name:'Fixture'}}})}));
  const draft=(await response!.json()).draft;
  build=await launchBuild('main',{draft_id:draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'});
 });
 afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(root,{recursive:true,force:true});});
 // Opus pracuje (przebieg trzymany), a synchronizator wysłał już roboczą stronę.
 const building=async()=>{hold.add('claude');await tick(2);const working=await upload('Robocza');expect(await row()).toMatchObject({status:'building',working_hash:working.hash,revision:0});return working.hash as string;};
 it('accepts notes on the shown working preview without a new revision, idempotently, and hands them to the agent in get_context and preview-state',async()=>{
  const working=await building();
  const target={selector:'header .logo',tag:'img',text:'',viewport:{width:1440,height:900},scroll:{x:0,y:0},rect:{x:20,y:10,width:120,height:40},point:{x:60,y:30}};
  const first=intent(working,{target}),[a,b]=await Promise.all([requestStoreEdit('main',first),requestStoreEdit('main',first)]);
  expect(a.edit.id).toBe(b.edit.id);expect(a.edit).toMatchObject({kind:'note',base_hash:working,completed_hash:null});
  expect(await row()).toMatchObject({status:'building',revision:0,sale_revision:0,edit_id:null,edit_mode:null,working_hash:working});
  await expect(requestStoreEdit('main',intent('0'.repeat(64)))).rejects.toThrow('Podgląd zmienił');
  // Poprzednia z trzech zachowanych wersji podglądu też jest bazą (uwaga wskazana tuż przed kolejnym uploadem).
  await upload('Robocza 2');const second=await requestStoreEdit('main',intent(working,{notes:'Usuń stopkę autora szablonu'}));
  expect(await listed()).toMatchObject({can_edit:false,can_note:true,last_edit:null,operator_notes:[{id:a.edit.id,state:'waiting',notes:NOTE},{id:second.edit.id,state:'waiting'}]});
  const ctx=await buildContext(build.id);
  expect(ctx.operator_notes).toEqual([{id:a.edit.id,notes:NOTE,target,created_at:expect.anything(),base_url:`http://shops.localhost:8080/s/${build.id}/working/${working}/`},expect.objectContaining({id:second.edit.id})]);
  const mcp=await (await storeMcp(new Request('http://app/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_context',arguments:{build_id:build.id,capability:buildCapability(build.id)}}})}))).json();
  expect(mcp.result.structuredContent.operator_notes.map((n:any)=>n.id)).toEqual([a.edit.id,second.edit.id]);
  expect((await listed()).operator_notes.map((n:any)=>n.state)).toEqual(['delivered','delivered']);
  const third=await requestStoreEdit('main',intent((await row()).working_hash,{notes:'Przycisk zakupu niżej'}));
  const state=await (await storeInput(new Request(ctx.working_preview.state_url),build.id,'preview-state')).json();
  expect(state).toMatchObject({open:true,operator_notes:[{id:a.edit.id},{id:second.edit.id},{id:third.edit.id,notes:'Przycisk zakupu niżej'}]});
  expect((await note(third.edit.id)).delivered_at).not.toBeNull();
 });
 it('marks the notes the agent lists in store-bundle.json as applied in that candidate and reviews it without an extra message',async()=>{
  const working=await building();const {edit}=await requestStoreEdit('main',intent(working));
  applied=[edit.id];hold.clear();await tick(4);
  const done=await row();expect(done).toMatchObject({status:'ready',revision:0});
  expect(await note(edit.id)).toMatchObject({completed_hash:done.candidate_hash});
  expect(messages(builderSessions()[0].session_id)).toHaveLength(0);expect(reviewerRuns()).toHaveLength(1);
  expect(await listed()).toMatchObject({can_note:false,operator_notes:[{id:edit.id,state:'applied'}]});
 });
 it('sends pending notes as the next message in the same session before the paid review, which then runs once on the fixed version',async()=>{
  const working=await building();const {edit}=await requestStoreEdit('main',intent(working));
  hold.clear();await tick(1);
  const fixing=await row();expect(fixing).toMatchObject({status:'repairing',revision:1,sale_revision:1});expect(fixing.candidate_hash).toBe(validateBundle(page('Pierwszy')).hash);
  expect(reviewerRuns()).toHaveLength(0);expect((await note(edit.id)).completed_hash).toBeNull();
  await tick(1);const session=builderSessions()[0].session_id,[message]=messages(session);
  expect(message.headers['idempotency-key']).toBe(`store:${build.id}:repair:1`);
  expect(message.body.prompt).toContain('"operator_notes":[{"id":"'+edit.id);expect(message.body.prompt).toContain('UWAGI OPERATORA Z PODGLĄDU');
  expect((await listed()).operator_notes).toMatchObject([{id:edit.id,state:'delivered'}]);
  await tick(3);
  const done=await row(),fixed=validateBundle(page('Poprawiony')).hash;
  expect(done).toMatchObject({status:'ready',candidate_hash:fixed,revision:1});expect(done.revision-done.sale_revision).toBe(0);
  expect(await note(edit.id)).toMatchObject({completed_hash:fixed});
  expect(builderSessions()).toHaveLength(1);expect(messages(session)).toHaveLength(1);
  // Odbiór raz, na poprawionej wersji, i bez uwag operatora w poleceniu odbiorcy.
  const runs=reviewerRuns();expect(runs).toHaveLength(1);expect(runs[0].prompt).toContain(fixed);expect(runs[0].prompt).not.toContain(NOTE);
 });
 it('keeps a note added during the review for the repair the review asks for, without spending the repair budget',async()=>{
  failFirstReview=true;await tick(3);expect((await row()).status).toBe('reviewing');
  hold.add('codex');await tick(1);const reviewing=await row();expect(reviewing.status).toBe('reviewing');
  const {edit}=await requestStoreEdit('main',intent(reviewing.candidate_hash));expect(await row()).toMatchObject({status:'reviewing',revision:0});
  hold.clear();await tick(2);
  const [repair]=messages(builderSessions()[0].session_id);
  expect(repair.body.prompt).toContain('Wynik niezależnego odbioru wymagający naprawy');expect(repair.body.prompt).toContain(NOTE);expect(repair.body.prompt).toContain('UWAGI OPERATORA Z PODGLĄDU');
  expect((await row())).toMatchObject({status:'repairing',revision:1});
  await tick(4);
  const done=await row(),fixed=validateBundle(page('Poprawiony')).hash;
  expect(done).toMatchObject({status:'ready',candidate_hash:fixed,revision:1,sale_revision:0});
  expect(await note(edit.id)).toMatchObject({completed_hash:fixed});expect(reviewerRuns()).toHaveLength(2);
  expect(messages(builderSessions()[0].session_id)).toHaveLength(1);
 });
 it('starts a normal edit with a note that arrived during a passing review, and the worker does the same for a note left on a ready store',async()=>{
  await tick(3);hold.add('codex');await tick(1);
  const {edit}=await requestStoreEdit('main',intent((await row()).candidate_hash));
  hold.clear();await tick(1);
  const queued=await row();expect(queued).toMatchObject({status:'queued',edit_mode:'visual',revision:1});
  const auto=(await baza().query('SELECT * FROM store_build_edits WHERE id=$1',[queued.edit_id])).rows[0];
  expect(auto).toMatchObject({kind:'notes_edit',base_hash:validateBundle(page('Pierwszy')).hash,completed_hash:null});expect(auto.notes).toContain(NOTE);
  expect(await listed()).toMatchObject({last_edit:{id:auto.id,status:'pending'},operator_notes:[{id:edit.id,state:'waiting'}]});
  await tick(5);
  const done=await row(),fixed=validateBundle(page('Poprawiony')).hash;
  expect(done).toMatchObject({status:'ready',edit_mode:null,candidate_hash:fixed,live_url:done.candidate_url});
  const [message]=messages(builderSessions()[0].session_id);expect(message.body.prompt).toContain('POPRAWKA Z PANELU');expect(message.body.prompt).toContain('UWAGI OPERATORA Z PODGLĄDU');
  expect(await note(edit.id)).toMatchObject({completed_hash:fixed});expect(await note(auto.id)).toMatchObject({completed_hash:fixed});
  expect(await listed()).toMatchObject({last_edit:{id:auto.id,status:'done'},operator_notes:[{id:edit.id,state:'applied'}]});
  // Uwaga przyjęta tuż przed zmianą stanu na gotowy (wyścig z odbiorem): worker sam podejmuje gotowy sklep i zleca poprawkę.
  const late=randomUUID();await baza().query("INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode,kind) VALUES($1,$2,$3,$4,'Ciemniejsze tło sekcji FAQ','visual','note')",[late,randomUUID(),build.id,fixed]);
  await tick(1);expect(await row()).toMatchObject({status:'queued',edit_mode:'visual',revision:2});
  await tick(5);expect(await row()).toMatchObject({status:'ready',edit_mode:null});expect((await note(late)).completed_hash).not.toBeNull();
 });
});
