// Wznowienie brakujących kopii wiadomością w sesjach środowiska, których katalogi (z historią Codexa w CODEX_HOME) usunęła
// już retencja maszyny: każda tura pada w sekundę na „thread/resume failed: no rollout found for thread id”, zanim agent
// zacznie pracę. Kolejne wznowienie nie może trafiać znowu w tę samą martwą sesję.
// Atrapa środowiska odtwarza worker po retencji; atrapa Higgsfield liczy płatne wysłania (jak copy-reconcile.integration.test.ts).
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun,type FakeSession} from './test-fixtures/srodowisko';
import {getSession,resumeSession,stopWorker,workerTick} from './workflow';
import {getAsset,saveAsset} from './assets';
import {copyCapability,copyJobContext} from './copy-video';
import {callCopyTool,settleProviderNotStarted} from './copy-video-api';
import {reconcileCopyIntents,type HiggsfieldReader} from './copy-reconcile';
import {recoverCopyAsset} from './copy-recovery';

const enabled=!!process.env.TEST_DATABASE_URL;
const ORIGINAL=['internet-70000000000000000000','internet-40000000000000000000','internet-50000000000000000000','internet-10000000000000000000'];
const [A,B,READY,D]=ORIGINAL;
// Rolki pobrane później: wznowienie odświeża reklamy do 12, ale zakres kopii to przypięte 4 pierwotne.
const LATER=['internet-c0000000000000000000','internet-60000000000000000000','internet-80000000000000000000','internet-a0000000000000000000','internet-30000000000000000000','internet-90000000000000000000','internet-b0000000000000000000','internet-20000000000000000000'];
const KEY='video-main-0-15';
const noRollout=(thread:string)=>`Tura nie została zakończona | Error: thread/resume: thread/resume failed: no rollout found for thread id ${thread} (code -32600) | kod wyjścia 1`;
const QA={source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true};
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const png=(source:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',source,'-frames:v','1','-f','image2pipe','-vcodec','png','-']);

function fakeHiggsfield(){
 const jobs:any[]=[];const tx:any[]=[];const state={submits:0};
 const page=(list:any[],args:any)=>{const start=Number(args.cursor??0),size=Number(args.size??50);return {items:list.slice(start,start+size),next_cursor:start+size<list.length?start+size:null};};
 const submit=(request:any,status='in_progress')=>{
  state.submits++;
  const g={id:randomUUID(),type:'video',model:'seedance_2_5',status,createdAt:Date.now()/1000,results:status==='completed'?[{rawUrl:'https://cdn.test/clip.mp4'}]:[],
   params:{prompt:request.params.prompt,duration:request.params.duration,medias:request.params.medias.map((m:any)=>({role:m.role==='video_references'?'video':'image',data:{id:m.value}}))}};
  jobs.push(g);tx.push({display_name:'Seedance 2.5',credits:-105,action:'spend',created_at:new Date().toISOString()});return g;
 };
 const read:HiggsfieldReader=async(tool,args)=>{
  if(tool==='show_generations')return page(jobs.filter(j=>!args.type||j.type===args.type).sort((a,b)=>b.createdAt-a.createdAt),args);
  if(tool==='transactions')return page([...tx].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)),args);
  if(tool==='job_status'){const g=jobs.find(j=>j.id===args.jobId);return g?{generation:g}:{};}
  throw Error(`Atrapa nie obsługuje ${tool}`);
 };
 // Odczyty i wysłania sprzed 8 dni.
 const age=(days:number)=>{for(const j of jobs)j.createdAt-=days*86_400;for(const t of tx)t.created_at=new Date(Date.parse(t.created_at)-days*86_400_000).toISOString();};
 return {jobs,state,submit,read,age};
}

describe.skipIf(!enabled)('kopie po usuniętej rozmowie agenta (retencja katalogu sesji w środowisku)',()=>{
 let fake:FakeSrodowisko;let dir:string;const films:Buffer[]=[];let source:Buffer;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='copy-gone-test-secret-0000000000000';
  dir=await mkdtemp(path.join(os.tmpdir(),'copy-gone-'));process.env.ASSET_DIR=dir;await initDb();fake=await fakeSrodowisko();
  const clip=async(color:string)=>{const file=path.join(dir,`${randomUUID()}.mp4`);execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=360x640:d=1`,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);const bytes=await readFile(file);await rm(file);return bytes;};
  source=await clip('gray');for(const color of ['purple','orange','teal','navy','olive','maroon'])films.push(await clip(color));});
 beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ad_copy_jobs,ai_product_search_results,ai_product_search_sessions CASCADE');
  fake.calls.length=0;fake.sessions.clear();fake.runs.clear();fake.failures.length=0;fake.autopilot(null);
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true}],models:{ids:['gpt-6.1-sol']}});
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(dir,{recursive:true,force:true});});

 const settle=async(id:string,read=getSession)=>{for(let i=0;i<2400;i++){const s=await read(id);if(!['queued','running'].includes(s.status))return s;await new Promise(r=>setTimeout(r,50));}throw new Error('Etap nie zakończył się w czasie testu.');};
 const sessionRow=async(id:string)=>(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[id])).rows[0];
 const jobsOf=async(id:string)=>Object.fromEntries((await baza().query('SELECT * FROM ad_copy_jobs WHERE session_id=$1',[id])).rows.map((j:any)=>[j.source_ad_id,j]));
 const jobOf=(prompt:string)=>/"job_id":"([0-9a-f-]{36})"/.exec(prompt)![1];

 /** Sesja kopii: 4 reklamy wideo, zatwierdzona marka i SKU; potem pobranie rolek podnosi liczbę reklam do 12. */
 async function robeSession(){
  const search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings,message,finished_at) VALUES($1,$2,'complete',5,'test','{}','test',now())",[search,randomUUID()]);
  const productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,-nextval('manual_product_seq'),'Szlafrok','Szlafrok',$2,$2,'https://robe.test/p','',NULL,'Silkenstory','{}','chłód po kąpieli','test','','') RETURNING id`,[search,`manual:${randomUUID()}`])).rows[0].id;
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd,max_steps,deadline_at) VALUES($1,$2,'creatives','test','test','{}','queued',40,500,now()+interval '3 hours') RETURNING *",[randomUUID(),productId])).rows[0];
  const save=(name:string,bytes:Buffer|string,kind:'source'|'generated'='source',mimeType='image/png',metadata:any={})=>saveAsset(productId,s.id,{bytes,name,mimeType,kind,metadata});
  const sku=(await save('sku.png',png('testsrc=s=1080x1350'))).id;const logo=(await save('logo.png',png('color=c=white:s=512x512'),'generated','image/png',{purpose:'logo'})).id;
  const sources:Record<string,string>={};for(const id of [...ORIGINAL,...LATER])sources[id]=(await save(`zrodlo-${id}.mp4`,Buffer.concat([source,Buffer.from(id)]),'source','video/mp4')).id;
  const ad=(id:string)=>({id,media_type:'video',media_asset_ids:[sources[id]],format:'9:16'});
  const input={product:{id:productId,name:'Szlafrok',problem:'chłód po kąpieli'},previous:{brand:{name:'Silkenstory',tone:'ciepły',palette:{primary:'#334455',accent:'#E8B04A'},logo_asset_id:logo},
   research:{key_facts:{audience:'kobiety 30+',pains:['chłód po kąpieli']}},supplier:{selected_product:{ready:true,selected_image_asset_id:sku,assets:[{id:sku}]}},ads:{ads:ORIGINAL.map(ad)}},
   options:{creative_flow:'copy_v1',agent_flow:'session_v1',copy_ad_ids:[]}};
  await baza().query('UPDATE app_sessions SET input=$2 WHERE id=$1',[s.id,input]);
  // Późniejsze pobranie rolek konkurencji (etap reklam): 12 filmów, z których wznowienie odświeża input.previous.ads.
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'ads','test','test','{}','completed',$3,now())",[randomUUID(),productId,{ads:[...ORIGINAL,...LATER].map(ad)}]);
  return {s,productId,sku,save};
 }

 /**
  * Każda z 4 tur produkcji kończy się bez filmu (A szukał narzędzi Higgsfield po zapisaniu zamiaru), film reklamy READY
  * zostaje wgrany bez finish_copy i dołączony z odzyskania; potem cała sesja „starzeje się” o 8 dni (retencja: 7).
  */
 async function after2210(agent?:(run:FakeRun,ad:string)=>Promise<void>|void){
  const robe=await robeSession();const {s,productId}=robe;const threads=new Map<string,string>();
  const ended=(run:FakeRun)=>fake.finish(run.run_id,{state:'succeeded',result:'Przerwano przed generacją; brak gotowego filmu.'});
  fake.autopilot((run,session)=>{threads.set(session.session_id,randomUUID());run.state='running';
   void (async()=>{const job=jobOf(run.prompt);
    // Starsze zlecenia mają kontekst sprzed „własnego wyglądu”: klip źródła jako referencja ruchu, jak w produkcji.
    const ad=(await baza().query(`UPDATE ad_copy_jobs SET context=(context-'look_policy')||'{"version":"full-film-reference-first-v10"}'::jsonb WHERE id=$1 RETURNING source_ad_id`,[job])).rows[0].source_ad_id;
    await agent?.(run,ad);ended(run);})().catch(error=>{fake.finish(run.run_id,{state:'failed',error:{code:'test_agent',message:String(error)}});});});
  await workerTick();expect((await settle(s.id)).status).toBe('partial');fake.autopilot(null);
  const jobs=await jobsOf(s.id);expect(Object.keys(jobs).sort()).toEqual([...ORIGINAL].sort());
  const ready=films[5];const film=await saveAsset(productId,s.id,{bytes:ready,name:'kopia-internet-50000000000000000000.mp4',mimeType:'video/mp4',kind:'generated',metadata:{provider:'higgsfield',copy_job_id:jobs[READY].id,purpose:'creative'}});
  await baza().query("UPDATE ad_copy_jobs SET output_asset_id=$2,status='blocked',blocker='Agent przerwał przed finish_copy.' WHERE id=$1",[jobs[READY].id,film.id]);
  expect((await recoverCopyAsset(productId,film.id)).item).toMatchObject({recovery_attached:true,source_ad_id:READY});
  await baza().query("UPDATE app_calls SET created_at=created_at-interval '192 hours',finished_at=finished_at-interval '192 hours' WHERE session_id=$1",[s.id]);
  await baza().query("UPDATE app_sessions SET created_at=created_at-interval '192 hours',updated_at=updated_at-interval '192 hours',finished_at=finished_at-interval '192 hours' WHERE id=$1",[s.id]);
  const turns=Object.fromEntries((await baza().query("SELECT id,arguments->>'step' AS step,result->>'sesja' AS sesja,created_at FROM app_calls WHERE session_id=$1 AND tool='copy_video_step'",[s.id])).rows.map((t:any)=>[t.step,t]));
  const old=new Set(Object.values(turns).map((t:any)=>t.sesja as string));expect(old.size).toBe(4);
  // Zakres przypięty do 4 pierwotnych reklam, zanim wznowienie odświeży reklamy do 12.
  await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,copy_ad_ids}',$2::jsonb) WHERE id=$1",[s.id,JSON.stringify(ORIGINAL)]);
  return {...robe,jobs,film:{id:film.id,sha:sha(ready)},turns,old,threads};
 }

 /** Worker środowiska po retencji: wiadomość w starej sesji kończy się w sekundę błędem Codexa; nowe sesje biegną normalnie. */
 function runtimeAfterRetention(old:Set<string>,threads:Map<string,string>,fresh:(run:FakeRun,session:FakeSession)=>void){
  fake.autopilot((run,session)=>{
   if(old.has(session.session_id)){fake.finish(run.run_id,{state:'failed',error:{code:'agent_crashed',message:noRollout(threads.get(session.session_id)!)}});return;}
   fresh(run,session);
  });
 }

 /** Agent nowej sesji, który chce zrobić wszystko od razu: zlecenie wysyła za każdym razem, gdy aplikacja na to pozwoli. */
 function greedyAgent(o:{productId:string;sessionId:string;hf:ReturnType<typeof fakeHiggsfield>;errors:unknown[];api?:{callCopyTool:typeof callCopyTool};save?:typeof saveAsset;db?:typeof baza}){
  let n=0;
  return async(run:FakeRun)=>{
   const call=o.api?.callCopyTool??callCopyTool;const db=o.db??baza;const job=jobOf(run.prompt);const a={job_id:job,capability:copyCapability(job)};
   try{
    const ctx=await call('get_context',a);
    for(const op of ctx.operations.filter((x:any)=>x.provider_checkpoint?.provider_id&&x.status!=='complete'&&!x.inherited)){
     const g=o.hf.jobs.find(j=>j.id===op.provider_checkpoint.provider_id)!;
     await call('finish_operation',{...a,operation_key:op.arguments.operation_key,status:'complete',provider_id:g.id,cost_usd:5.25,result:{url:g.results[0]?.rawUrl??null}});
    }
    const request=requestFor(ctx,job);
    const intent={...a,operation_key:KEY,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:request,reserved_usd:5.88};
    for(let i=0;i<2;i++){
     const r=await call('reserve_operation',intent);if(!r.submit_allowed)continue;
     const g=o.hf.submit(request,'completed');
     await call('finish_operation',{...a,operation_key:KEY,status:'pending',provider_id:g.id,result:{job:g.id}});
     await call('finish_operation',{...a,operation_key:KEY,status:'complete',provider_id:g.id,cost_usd:5.25,result:{url:g.results[0].rawUrl}});
    }
    const film=films[n++];const hash=sha(film);
    const out=await (o.save??saveAsset)(o.productId,o.sessionId,{bytes:film,name:`kopia-${job}.mp4`,mimeType:'video/mp4',kind:'generated',metadata:{}});
    await db().query("UPDATE ad_copy_jobs SET manifest=$2,output_asset_id=$3,status='produced' WHERE id=$1",[job,{version:1,kind:'wideo',source_ad_id:'x',file:'reklama.mp4',sha256:hash,title:'Szlafrok',copy_pl:'Ciepło po kąpieli.',analysis_markdown:'Analiza',aspect_ratio:'9:16',width:360,height:640,source_duration_s:1,duration_s:1,image_job:null,
     scenes:[{start:0,end:1,source_description:'Szlafrok',source_speech:'',speech:'',visual:'Szlafrok',on_screen_text:'',speaking_face:false}],qa:QA},out.id]);
    fake.finish(run.run_id,{state:'succeeded',result:`Film gotowy i obejrzany.\n${JSON.stringify({job_id:job,finished:true,sha256:hash,full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:true,brand_match:true,scenario_match:true,look_distinct:true,publication_ready:true,issues:[],evidence:'Cały oryginał i cały final obejrzane, 0-1 s.'})}`});
   }catch(error){o.errors.push(error);fake.finish(run.run_id,{state:'failed',error:{code:'test_agent',message:error instanceof Error?error.message:String(error)}});}
  };
 }

 /** Dokładne żądanie Seedance agenta dla tego zlecenia (prawdziwe media_id i prompt) — to samo w każdej sesji agenta. */
 const requestFor=(ctx:any,job:string)=>{const example=ctx.generation_reference_contract.request_example;
  return {...example,product_references:[{asset_id:ctx.product_photo.asset_id,media_id:'hf-photo-1'}],motion_reference:{...example.motion_reference,media_id:'hf-clip-1'},
   params:{...example.params,prompt:`Recreate the reference clip shot for shot with our robe (${job}).`,medias:[{role:'video_references',value:'hf-clip-1'},{role:'image_references',value:'hf-photo-1'}]}};};
 const messagesTo=(id:string)=>fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${id}/messages`);
 const freshPosts=()=>fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
 const goneTurns=async(id:string)=>(await baza().query("SELECT arguments->>'step' AS step,status,result,error,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND provider_checkpoint->>'continuation_action'='conversation_gone' ORDER BY created_at",[id])).rows;

 it('martwe sesje po retencji: jedno „Wznów” dokańcza 3 brakujące kopie w nowych sesjach — bez drugiego zlecenia, z zachowanym gotowym MP4, w 4 reklamach i 40 USD',async()=>{
  const r=await after2210();const {s,jobs,turns,old,threads}=r;const hf=fakeHiggsfield();
  // Zamiar Seedance z asset_id panelu zamiast media_id i bez promptu, w oknie tury A; uzgodnienie rozlicza go z historią.
  const example=(await copyJobContext(jobs[A].id)).generation_reference_contract.request_example;const {prompt:_p,...params}=example.params;
  const robe={...example,product_references:[{asset_id:r.sku,media_id:r.sku}],motion_reference:{...example.motion_reference,media_id:jobs[A].source_asset_id},params:{...params,medias:[{role:'video_references',value:jobs[A].source_asset_id},{role:'image_references',value:r.sku}]}};
  const intent=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,reserved_usd,status,created_at) VALUES($1,'copy_provider',$2,$3,true,5.88,'reserved',$4) RETURNING *",
   [s.id,`copy:${jobs[A].id}:${KEY}`,{job_id:jobs[A].id,operation_key:KEY,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:robe},turns[jobs[A].id].created_at])).rows[0];
  await baza().query('UPDATE app_sessions SET reserved_usd=reserved_usd+5.88 WHERE id=$1',[s.id]);
  await reconcileCopyIntents(hf.read);
  expect((await baza().query('SELECT * FROM app_calls WHERE id=$1',[intent.id])).rows[0]).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{retry_not_started:true,reserve_released:true,reconcile:{outcome:'not_accepted',in_window:0,spends_same_model:0}}});
  // Przypięty zakres 4 reklam, automatyczne wznowienie, trzy wiadomości w starych sesjach padają na
  // braku rolloutu, a tura zapisuje sam stan „error” — bez przyczyny i ze starą sesją jako miejscem kolejnej kontynuacji.
  await baza().query("UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now()-interval '95 minutes','continuation_action','resume') WHERE session_id=$1 AND tool='copy_video_step' AND status='failed'",[s.id]);
  for(const ad of [A,B,D]){
   const turn=turns[jobs[ad].id];const id=randomUUID();
   const sent=await (await fetch(`${fake.url}/v1/sessions/${turn.sesja}/messages`,{method:'POST',headers:{authorization:`Bearer ${fake.apiKey}`,'content-type':'application/json','idempotency-key':`research-${id}`},body:JSON.stringify({prompt:'produkcja (30.10)'})})).json();
   fake.finish(sent.run_id,{state:'failed',error:{code:'agent_crashed',message:noRollout(threads.get(turn.sesja)!)}});
   await baza().query("INSERT INTO app_calls(id,session_id,tool,fingerprint,arguments,paid,status,error,result,provider_checkpoint,created_at,finished_at) VALUES($1,$2,'copy_video_step',$3,$4,true,'failed','Przebieg floty zakończył się stanem „error”.',$5,$6,now()-interval '95 minutes',now()-interval '94 minutes')",
    [id,s.id,randomUUID(),{step:jobs[ad].id,session:s.id},{odpowiedz:'',sesja:turn.sesja,przebieg:sent.run_id,kosztUsd:null,status:'error',wynikId:null,runtime:'srodowisko'},
     {runtime:'srodowisko',execution:{request_body:{prompt:'produkcja (30.10)'},previous_session:turn.sesja},retry_of_call_id:turn.id,submission_key:`research-${id}`,sesja:turn.sesja,przebieg:sent.run_id,new_conversation:false}]);
  }
  const latest=(await baza().query("SELECT result FROM app_sessions WHERE stage='ads' AND product_id=$1",[r.productId])).rows[0].result.ads;
  await baza().query(`UPDATE app_sessions SET status='partial',finished_at=now()-interval '94 minutes',updated_at=now()-interval '94 minutes',reserved_usd=0,provider_retry_at=NULL,
   input=jsonb_set(jsonb_set(input,'{options,copy_ad_ids}',$2::jsonb),'{previous,ads,ads}',$3::jsonb),auto_recovery=jsonb_build_object('klasa','permanent') WHERE id=$1`,[s.id,JSON.stringify(ORIGINAL),JSON.stringify(latest)]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'controller','pin-original-four-copy-ads-20261031','{}','complete',$2,now())",[s.id,{system:'preserve_original_copy_scope',source_ad_ids:ORIGINAL,preserved_asset_id:r.film.id,missing_copies:3,budget_usd:40}]);
  fake.calls.length=0;

  const errors:unknown[]=[];const agent=greedyAgent({productId:r.productId,sessionId:s.id,hf,errors});
  runtimeAfterRetention(old,threads,run=>{run.state='running';void agent(run);});
  // Odpowiedź na pierwsze zlecenie nowej sesji ginie po jej przyjęciu (np. restart bramki).
  fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:500,code:'internal_error',message:'Połączenie zerwane po przyjęciu zlecenia',afterAccept:true});
  expect(await resumeSession(s.id)).toMatchObject({status:'queued'});
  await workerTick();const done=await settle(s.id);
  expect(errors).toEqual([]);

  // Każda martwa sesja dostała jedną wiadomość (koszt 0, agent nie ruszył); dalej tylko nowa sesja, z jedną próbą przyjęcia po kluczu.
  for(const ad of [A,B,D])expect(messagesTo(turns[jobs[ad].id].sesja)).toHaveLength(1);
  expect(messagesTo(turns[jobs[READY].id].sesja)).toHaveLength(0);
  const posts=freshPosts();expect(posts).toHaveLength(4);expect(new Set(posts.map(c=>c.headers['idempotency-key'])).size).toBe(3);
  const created=[...fake.sessions.values()].filter(x=>!old.has(x.session_id));expect(created).toHaveLength(3);
  for(const ad of [A,B,D]){
   const own=created.filter(x=>x.body.prompt.includes(jobs[ad].id));expect(own).toHaveLength(1);
   expect(own[0].body.prompt).toContain(turns[jobs[ad].id].sesja);expect(own[0].body.prompt).toMatch(/NOWA SESJA AGENTA[\s\S]*get_context/);
  }
  // Ledger: martwa tura ma przyczynę ze środowiska i nie jest już miejscem kontynuacji.
  const gone=await goneTurns(s.id);expect(gone.map((t:any)=>t.step).sort()).toEqual([jobs[A].id,jobs[B].id,jobs[D].id].sort());
  for(const t of gone){expect(t).toMatchObject({status:'abandoned',result:{rozmowa_usunieta:true,blad:{kod:'agent_crashed'}}});expect(t.error).toContain('no rollout found for thread id');}

  // Płatne wysłania: dokładnie jedno na brakujący film; zamiar poprawiony pod tym samym kluczem, z historią próby i nowym oknem.
  expect(hf.state.submits).toBe(3);
  const ops=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='copy_provider' ORDER BY created_at",[s.id])).rows;
  expect(ops.map((o:any)=>[o.arguments.job_id,o.arguments.operation_key,o.status])).toEqual([[jobs[A].id,KEY,'complete'],[jobs[B].id,KEY,'complete'],[jobs[D].id,KEY,'complete']]);
  expect(ops[0].id).toBe(intent.id);
  expect(ops[0].provider_checkpoint.previous_attempts).toMatchObject([{status:'failed',cost_usd:'0',arguments:{arguments:robe},provider_checkpoint:{retry_not_started:true,reconcile:{outcome:'not_accepted'}}}]);
  expect(Date.parse(ops[0].provider_checkpoint.reserved_at)).toBeGreaterThan(Date.now()-5*60_000);

  // Zakres i limit: 4 pierwotne reklamy (nie 12), 40 USD, gotowy film READY nietknięty i dalej w wyniku.
  const after=await sessionRow(s.id);expect(after.budget_usd).toBe('40');expect(Number(after.reserved_usd)).toBeCloseTo(3*5.88,2);
  expect(Object.keys(await jobsOf(s.id)).sort()).toEqual([...ORIGINAL].sort());
  expect(done.result.summary).toBe('Kopie reklam: 4/4 (obrazy i filmy).');
  expect(done.result.creatives.map((c:any)=>String(c.source_ad_id)).sort()).toEqual([...ORIGINAL].sort());
  expect(done.result.creatives.find((c:any)=>c.source_ad_id===READY)).toMatchObject({asset_id:r.film.id,recovery_attached:true});
  for(const ad of [A,B,D])expect(done.result.creatives.find((c:any)=>c.source_ad_id===ad).review).toMatchObject({publication_ready:true,issues:[]});
  expect(sha(await readFile((await getAsset(r.film.id,r.productId)).absolutePath))).toBe(r.film.sha);
  expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool LIKE 'copy_video%' AND arguments->>'step' LIKE $2",[s.id,`${jobs[READY].id}%`])).rows[0].n).toBe(1);
 },180000);

 it('nieznany wynik operacji nadal blokuje; znany job dostawcy nowa sesja odbiera bez drugiego wysłania',async()=>{
  const hf=fakeHiggsfield();const errors:unknown[]=[];
  // B wysłał Seedance i zapisał numer jobu, ale tura zgubiła wynik; D zapisał zamiar i nie wiadomo, czy wysłał.
  const r=await after2210(async(run,ad)=>{
   if(![B,D].includes(ad))return;const job=jobOf(run.prompt);const a={job_id:job,capability:copyCapability(job)};
   const request=requestFor(await callCopyTool('get_context',a),job);
   expect(await callCopyTool('reserve_operation',{...a,operation_key:KEY,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:request,reserved_usd:5.88})).toMatchObject({submit_allowed:true});
   if(ad===B){const g=hf.submit(request);await callCopyTool('finish_operation',{...a,operation_key:KEY,status:'pending',provider_id:g.id,result:{job:g.id}});}
  });
  const {s,jobs,turns,old,threads}=r;hf.age(8);
  const op=async(ad:string)=>(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='copy_provider' AND arguments->>'job_id'=$2",[s.id,jobs[ad].id])).rows[0];
  // Historia ma wydatek tego samego modelu w oknie D (job B), więc „nie przyjął” nie wolno uznać: D zostaje nierozstrzygnięty.
  await reconcileCopyIntents(hf.read);
  expect(await op(D)).toMatchObject({status:'reserved',provider_checkpoint:{reconcile:{state:'unresolved'}}});
  fake.calls.length=0;
  await expect(resumeSession(s.id)).rejects.toThrow(/wynik jest nieznany/);
  // Nowa sesja agenta też nie obejdzie blokady: każde nowe zlecenie w tej sesji jest odrzucone, zanim pójdzie do dostawcy.
  await baza().query("UPDATE app_sessions SET status='running',deadline_at=now()+interval '1 hour' WHERE id=$1",[s.id]);
  const a={job_id:jobs[A].id,capability:copyCapability(jobs[A].id)};
  await expect(callCopyTool('reserve_operation',{...a,operation_key:KEY,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:requestFor(await copyJobContext(jobs[A].id),jobs[A].id),reserved_usd:5.88})).rejects.toThrow(/Najpierw uzgodnij operację bez uchwytu/);
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[s.id]);
  expect(fake.calls).toEqual([]);expect(hf.state.submits).toBe(1);

  // Operatorka rozstrzyga D jako niewysłane (reguła 2 h); job B dostawca w tym czasie ukończył.
  await settleProviderNotStarted(s.id,(await op(D)).id);
  hf.jobs[0].status='completed';hf.jobs[0].results=[{rawUrl:'https://cdn.test/robe-b.mp4'}];
  const agent=greedyAgent({productId:r.productId,sessionId:s.id,hf,errors});
  runtimeAfterRetention(old,threads,run=>{run.state='running';void agent(run);});
  expect(await resumeSession(s.id)).toMatchObject({status:'queued'});
  await workerTick();const done=await settle(s.id);
  expect(errors).toEqual([]);
  for(const ad of [A,B,D])expect(messagesTo(turns[jobs[ad].id].sesja)).toHaveLength(1);
  expect(freshPosts()).toHaveLength(3);
  // B: ten sam job (ten sam numer), odebrany; A: nowe zlecenie; D: ponowione tym samym kluczem. Razem jedno wysłanie więcej na A i D.
  expect(hf.state.submits).toBe(3);
  expect(await op(B)).toMatchObject({status:'complete',provider_checkpoint:{provider_id:hf.jobs[0].id}});
  expect((await op(D)).provider_checkpoint.previous_attempts).toHaveLength(1);
  expect(done.result.creatives.map((c:any)=>String(c.source_ad_id)).sort()).toEqual([...ORIGINAL].sort());
 },180000);

 // Ostatni w pliku: stopWorker zatrzymuje ten moduł aplikacji na stałe, a „nowy proces” to świeży import modułów.
 it('restart aplikacji w trakcie nowej tury: po restarcie odbiór tego samego przebiegu, bez drugiej sesji i bez drugiego zlecenia',async()=>{
  const r=await after2210();const {s,jobs,turns,old,threads}=r;const hf=fakeHiggsfield();const errors:unknown[]=[];
  await expect(resumeSession(s.id)).resolves.toMatchObject({status:'queued'});
  fake.calls.length=0;
  let held:FakeRun|null=null;let stopped:Promise<void>|null=null;let next:((run:FakeRun)=>Promise<void>)|null=null;
  runtimeAfterRetention(old,threads,run=>{run.state='running';if(!held){held=run;stopped=stopWorker();return;}void next!(run);});
  await workerTick();
  for(let i=0;i<600&&!stopped;i++)await new Promise(res=>setTimeout(res,50));
  await stopped;
  // Proces zapisał uchwyt nowej sesji przed czekaniem; przy wyłączaniu oddaje etap do kolejki (jak przy wdrożeniu).
  const pending=(await baza().query("SELECT status,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND status='reserved'",[s.id])).rows;
  expect(pending).toHaveLength(1);expect(pending[0].provider_checkpoint).toMatchObject({sesja:held!.session_id,przebieg:held!.run_id,new_conversation:true});
  expect((await sessionRow(s.id)).status).toBe('queued');

  vi.resetModules();
  const app={workflow:await import('./workflow'),db:await import('./db'),api:await import('./copy-video-api'),assets:await import('./assets')};
  try{
   const agent=greedyAgent({productId:r.productId,sessionId:s.id,hf,errors,api:app.api,save:app.assets.saveAsset,db:app.db.baza});next=agent;
   await app.workflow.workerTick();
   for(let i=0;i<600&&(await sessionRow(s.id)).status!=='running';i++)await new Promise(res=>setTimeout(res,50));
   await agent(held!);
   const done=await settle(s.id,app.workflow.getSession);
   expect(errors).toEqual([]);
   for(const ad of [A,B,D])expect(messagesTo(turns[jobs[ad].id].sesja)).toHaveLength(1);
   const posts=freshPosts();expect(posts).toHaveLength(3);expect(posts.filter(c=>c.body.prompt.includes(jobs[A].id))).toHaveLength(1);
   expect(hf.state.submits).toBe(3);
   const turnsA=(await baza().query("SELECT status,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=$2 ORDER BY created_at",[s.id,jobs[A].id])).rows;
   expect(turnsA.map((t:any)=>t.status)).toEqual(['abandoned','abandoned','complete']);
   expect(turnsA[2].provider_checkpoint).toMatchObject({sesja:held!.session_id,przebieg:held!.run_id});
   expect(done.result.creatives.map((c:any)=>String(c.source_ad_id)).sort()).toEqual([...ORIGINAL].sort());
  }finally{await app.db.closeDb();}
 },180000);
});
