import {beforeAll,beforeEach,afterAll,afterEach,it,expect,describe,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {baza,initDb,closeDb} from './db';
import {saveAsset} from './assets';
import {copyCapability,copyJobContext} from './copy-video';
import {REFERENCE_FIRST_POLICY} from './copy-video-direct';
import {COPY_VIDEO_POLICY} from './copy-video-prompt';
import {SELECTED_SKU_POLICY} from './copy-video-references';
import {callCopyTool,settleProviderNotStarted} from './copy-video-api';
import {reconcileCopyIntents,copyRecoveryState,type HiggsfieldReader} from './copy-reconcile';
import {higgsfieldRead} from './copy-retry';
import {resumeCopyCredits,resumeSession} from './workflow';
import {copyPlan} from './copy-chain';
import {recoverCopyAsset} from './copy-recovery';

/**
 * Zamiar Seedance bez numeru zadania nie może stać bez końca jako „Kopia czeka na potwierdzenie filmu”.
 * Atrapa Higgsfield ma te same odczyty co MCP (show_generations ze wszystkimi stanami, transactions, job_status) i liczy płatne
 * wysłania — każde „zlecenie” agenta to jedno wysłanie, które od razu pojawia się w historii i w wydatkach kredytów.
 */
function fakeHiggsfield(){
 const jobs:any[]=[];const tx:any[]=[];const reads:string[]=[];const state={submits:0,down:false};
 const page=(list:any[],args:any)=>{const start=Number(args.cursor??0),size=Number(args.size??50);return {items:list.slice(start,start+size),next_cursor:start+size<list.length?start+size:null};};
 const submit=(request:any,at:number,status='in_progress')=>{
  state.submits++;
  const g={id:randomUUID(),type:'video',model:'seedance_2_5',status,createdAt:at/1000,results:status==='completed'?[{rawUrl:'https://cdn.test/clip.mp4'}]:[],
   params:{prompt:request.params.prompt,duration:request.params.duration,medias:request.params.medias.map((m:any)=>({role:m.role==='video_references'?'video':'image',data:{id:m.value}}))}};
  jobs.push(g);tx.push({display_name:'Seedance 2.5',credits:-105,action:'spend',created_at:new Date(at).toISOString()});return g;
 };
 const read:HiggsfieldReader=async(tool,args)=>{
  reads.push(tool);if(state.down)throw Error('MCP HTTP 502');
  if(tool==='show_generations')return page(jobs.filter(j=>!args.type||j.type===args.type).sort((a,b)=>b.createdAt-a.createdAt),args);
  if(tool==='transactions')return page([...tx].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)),args);
  if(tool==='job_status'){const g=jobs.find(j=>j.id===args.jobId);return g?{generation:g}:{};}
  throw Error(`Atrapa nie obsługuje ${tool}`);
 };
 return {jobs,tx,reads,state,submit,read};
}

let session:any,job:any,product:string,dir:string,selected:string,source:string;
const args=()=>({job_id:job.id,capability:copyCapability(job.id)});
const minutesAgo=(m:number)=>Date.now()-m*60_000;
async function request(){
 const a=(await copyJobContext(job.id)).generation_reference_contract.request_example;
 return {...a,product_references:[{asset_id:selected,media_id:'hf-photo-1'}],motion_reference:{...a.motion_reference,media_id:'hf-clip-1'},
  params:{...a.params,prompt:'Recreate the reference clip shot for shot with our blue robe from the SKU photo.',medias:[{role:'video_references',value:'hf-clip-1'},{role:'image_references',value:'hf-photo-1'}]}};
}
const intent=async(key:string)=>({...args(),operation_key:key,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:await request(),reserved_usd:5.88});
/** Agent kończy turę bez odpowiedzi dostawcy w dzienniku: zamiar ma 40 minut, tura skończyła się po 5, kopia stoi jako partial. */
async function turnEnded(callId:string){
 await baza().query("UPDATE app_calls SET created_at=now()-interval '40 minutes' WHERE id=$1",[callId]);
 await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error,provider_checkpoint,created_at,finished_at) VALUES($1,'copy_video_step',$2,$3,true,'failed','Produkcja zakończyła się bez gotowego filmu.','{\"runtime\":\"srodowisko\",\"sesja\":\"s-1\"}',now()-interval '45 minutes',now()-interval '35 minutes')",
  [session.id,randomUUID(),{step:job.id,session:session.id}]);
 await baza().query("UPDATE app_sessions SET status='partial',finished_at=now()-interval '35 minutes' WHERE id=$1",[session.id]);
}
const op=async(id:string)=>(await baza().query('SELECT * FROM app_calls WHERE id=$1',[id])).rows[0];
const sessionRow=async()=>(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[session.id])).rows[0];
const due=(id:string)=>baza().query("UPDATE app_calls SET provider_checkpoint=jsonb_set(provider_checkpoint,'{reconcile,next_at}',to_jsonb((now()-interval '1 second')::text)) WHERE id=$1",[id]);
const sec=(t:number)=>t/1000;
/** Zamiar zapisany przed walidacją dokładnego żądania  i tura agenta, w której powstał. */
async function historical(key:string,a:any,ago:string){
 const row=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,reserved_usd,status,created_at) VALUES($1,'copy_provider',$2,$3,true,5.88,'reserved',now()-$4::interval) RETURNING *",
  [session.id,`copy:${job.id}:${key}`,{job_id:job.id,operation_key:key,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:a},ago])).rows[0];
 await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error,created_at,finished_at) VALUES($1,'copy_video_step',$2,$3,true,'failed','Produkcja zakończyła się bez gotowego filmu.',$4::timestamptz-interval '3 minutes',$4::timestamptz+interval '73 seconds')",
  [session.id,randomUUID(),{step:job.id,session:session.id},row.created_at]);
 await baza().query("UPDATE app_sessions SET status='partial',reserved_usd=reserved_usd+5.88 WHERE id=$1",[session.id]);
 return row;
}
/** Argumenty z asset_id panelu jako media_id (klip źródła i zdjęcie SKU) i brak promptu. */
async function robeArguments(){
 const a=await request();const {prompt:_,...params}=a.params;
 return {...a,product_references:[{asset_id:selected,media_id:selected}],motion_reference:{...a.motion_reference,media_id:source},params:{...params,medias:[{role:'video_references',value:source},{role:'image_references',value:selected}]}};
}
/** Atrapa odczytu z dowolną odpowiedzią historii i wydatków (także uszkodzoną). */
const reader=(history:(a:any)=>any,tx:(a:any)=>any=()=>({items:[],next_cursor:null})):HiggsfieldReader=>async(tool,a)=>{
 if(tool==='show_generations')return history(a);if(tool==='transactions')return tx(a);throw Error(`Atrapa nie obsługuje ${tool}`);
};
function stubBalance(credits=900){
 vi.stubEnv('STORE_MCP_URL','https://mcp.test');vi.stubEnv('STORE_MCP_TOKEN','test');
 vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const b=JSON.parse(init.body);return Response.json({jsonrpc:'2.0',id:b.id,result:b.method==='tools/call'?{structuredContent:{status:'completed',result:{credits}}}:{}});}));
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('copy provider reconciliation with provider history',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='copy-reconcile-test';dir=await mkdtemp(join(tmpdir(),'copy-reconcile-'));process.env.ASSET_DIR=dir;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');const sid=randomUUID();product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,target,prompt,settings,status) VALUES($1,$2,5,'test','{}','complete')",[sid,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1,$2,123,'Szlafrok','f','f','example.com/p','https://example.com/p','https://example.com/ad',60,'{}','p','r','r','n')",[product,sid]);
  session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd) VALUES($1,$2,'creatives','test','test','{}','running',40) RETURNING *",[randomUUID(),product])).rows[0];
  source=(await saveAsset(product,session.id,{bytes:'source-video-fixture',name:'source.mp4',mimeType:'video/mp4',kind:'source'})).id;selected=randomUUID();
  job=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context) VALUES($1,'internet-700000',$2,'{\"duration_s\":15}',$3) RETURNING *",
   [session.id,source,{photo_ids:[selected],format:'9:16',reference_policy:SELECTED_SKU_POLICY,production_policy:REFERENCE_FIRST_POLICY,video_policy:COPY_VIDEO_POLICY,supplier:{selected_image_asset_id:selected}}])).rows[0];
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await closeDb();await rm(dir,{recursive:true,force:true});});

 it('recovers an accepted job whose response was lost, survives a restart, collects a delayed result and never submits twice',async()=>{
  const hf=fakeHiggsfield();const intended=await intent('video-main-0-15');
  const reserved=await callCopyTool('reserve_operation',intended);expect(reserved.submit_allowed).toBe(true);
  // Higgsfield przyjął żądanie, ale odpowiedź do agenta przepadła: w dzienniku zostaje sam zamiar.
  hf.submit(intended.arguments,minutesAgo(39));await turnEnded(reserved.id);
  // Obce, już rozliczone zlecenie z tego samego okna nie jest kandydatem.
  const other=hf.submit({params:{prompt:'Other product clip',medias:[{role:'video_references',value:'x'},{role:'image_references',value:'y'}]}},minutesAgo(38),'completed');
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,'copy_provider',$2,'{}',true,'complete',$3)",[session.id,'copy:other',{provider_id:other.id}]);
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'checking',call_id:reserved.id,model:'seedance_2_5'});

  await reconcileCopyIntents(hf.read);
  const pending=await op(reserved.id);
  expect(pending).toMatchObject({status:'reserved',provider_checkpoint:{provider_id:hf.jobs[0].id,reconcile:{state:'collecting'}}});
  expect((await sessionRow()).provider_retry_at).toBeNull();
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'collecting',provider_id:hf.jobs[0].id});

  // Restart przed terminem kolejnego odczytu: stan jest w bazie, nic nie czyta dostawcy ani nie zleca.
  const reads=hf.reads.length;await reconcileCopyIntents(hf.read);expect(hf.reads.length).toBe(reads);
  hf.jobs[0].status='completed';hf.jobs[0].results=[{rawUrl:'https://cdn.test/clip.mp4'}];await due(reserved.id);
  await reconcileCopyIntents(hf.read);
  const done=await op(reserved.id);
  expect(done.status).toBe('complete');expect(done.result.generation.results[0].rawUrl).toBe('https://cdn.test/clip.mp4');expect(done.cost_usd).toBeNull();
  expect((await sessionRow()).provider_retry_at).not.toBeNull();
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'resuming'});

  stubBalance();await resumeCopyCredits();
  expect(await sessionRow()).toMatchObject({status:'queued',provider_retry_at:null,message:'Zlecenie u dostawcy uzgodnione — kopia wznowiona automatycznie.',budget_usd:'40'});
  // Wznowiony agent pyta o ten sam klucz i dostaje odebrany wynik, bez zgody na drugie wysłanie.
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  const again=await callCopyTool('reserve_operation',intended);
  expect(again).toMatchObject({submit_allowed:false,status:'complete'});expect(hf.state.submits).toBe(2);
  expect(hf.jobs.filter(j=>j.params.prompt===intended.arguments.params.prompt)).toHaveLength(1);
 });

 it('settles a request Higgsfield never accepted once and resumes the same copies in the same budget',async()=>{
  const hf=fakeHiggsfield();const intended=await intent('video-main-0-15');
  const reserved=await callCopyTool('reserve_operation',intended);
  // Agent nie wysłał żądania (szukał narzędzi Higgsfield w dzienniku kopii); starsze zlecenia są w historii.
  hf.submit(intended.arguments,minutesAgo(26*60),'completed');await turnEnded(reserved.id);
  expect(Number((await sessionRow()).reserved_usd)).toBe(5.88);

  await Promise.all([reconcileCopyIntents(hf.read),reconcileCopyIntents(hf.read)]);await reconcileCopyIntents(hf.read);
  const settled=await op(reserved.id);
  expect(settled).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{retry_not_started:true,reserve_released:true,reconcile:{outcome:'not_accepted',in_window:0,spends_same_model:0,history_complete:true}}});
  expect(settled.error).toContain('Higgsfield nie przyjął');
  expect((await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='controller'",[session.id])).rows).toMatchObject([{result:{system:'provider_not_accepted',call_id:reserved.id}}]);
  const s=await sessionRow();expect(Number(s.reserved_usd)).toBe(0);expect(s.provider_retry_at).not.toBeNull();expect(s.budget_usd).toBe('40');
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'resuming',call_id:reserved.id});

  stubBalance();await resumeCopyCredits();expect((await sessionRow()).status).toBe('queued');
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  // Ten sam zamiar wolno wysłać dokładnie raz, także przy dwóch równoczesnych wywołaniach.
  const retries=await Promise.all([callCopyTool('reserve_operation',intended),callCopyTool('reserve_operation',intended)]);
  expect(retries.filter(r=>r.submit_allowed)).toHaveLength(1);expect(Number((await sessionRow()).reserved_usd)).toBe(5.88);
  expect(hf.state.submits).toBe(1);
 });

 it('leaves an explicit refusal before acceptance on the credit queue without reading history',async()=>{
  const hf=fakeHiggsfield();const intended=await intent('video-main-0-15');
  await callCopyTool('reserve_operation',intended);
  const refused=await callCopyTool('finish_operation',{...args(),operation_key:'video-main-0-15',status:'uncertain',result:{provider_id_returned:false,provider_error:'Error starting generation: Out of credits',required_credits:105}});
  expect(refused).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{credit_retry:true,reserve_released:true}});
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  await baza().query("UPDATE app_calls SET created_at=now()-interval '40 minutes' WHERE id=$1",[refused.id]);
  await reconcileCopyIntents(hf.read);expect(hf.reads).toEqual([]);
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'credits',required_credits:105});
 });

 it('keeps the copy stopped with a concrete fact when history cannot settle it, and backs off when the provider is unreachable',async()=>{
  const hf=fakeHiggsfield();const intended=await intent('video-main-0-15');
  const reserved=await callCopyTool('reserve_operation',intended);await turnEnded(reserved.id);
  hf.state.down=true;await reconcileCopyIntents(hf.read);
  let r=(await op(reserved.id)).provider_checkpoint.reconcile;
  expect(r).toMatchObject({state:'provider_unreachable',attempts:1,error:'MCP HTTP 502'});expect(Date.parse(r.next_at)-Date.now()).toBeLessThanOrEqual(61_000);
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'provider_unreachable',error:'MCP HTTP 502'});
  await due(reserved.id);await reconcileCopyIntents(hf.read);r=(await op(reserved.id)).provider_checkpoint.reconcile;
  expect(r.attempts).toBe(2);expect(Date.parse(r.next_at)-Date.now()).toBeGreaterThan(4*60_000);

  // Nieprzypisane zlecenie z innym żądaniem w tym samym oknie: nie zgadujemy, nie wznawiamy.
  hf.state.down=false;const stranger=hf.submit({params:{prompt:'Someone else',medias:[{role:'video_references',value:'a'},{role:'image_references',value:'b'}]}},minutesAgo(39));
  await due(reserved.id);await reconcileCopyIntents(hf.read);
  r=(await op(reserved.id)).provider_checkpoint.reconcile;
  expect(r).toMatchObject({state:'unresolved',reason:'unmatched_jobs',candidates:[stranger.id]});expect(r.fact).toContain(stranger.id.slice(0,8));
  expect((await op(reserved.id)).status).toBe('reserved');expect((await sessionRow()).provider_retry_at).toBeNull();
  await expect(resumeSession(session.id)).rejects.toThrow('wynik jest nieznany');

  // Wydatek kredytów bez zlecenia w historii też nie jest dowodem nieprzyjęcia.
  hf.jobs.length=0;hf.tx.length=0;hf.tx.push({display_name:'Seedance 2.5',credits:-105,action:'spend',created_at:new Date(minutesAgo(39)).toISOString()});
  await due(reserved.id);await reconcileCopyIntents(hf.read);
  expect((await op(reserved.id)).provider_checkpoint.reconcile).toMatchObject({state:'unresolved',reason:'model_spend'});
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'unresolved',reason:'model_spend',can_confirm:false});
  // Po 2 h operatorka może zamknąć je świadomie (jedyna akcja), z faktem z historii w potwierdzeniu.
  await baza().query("UPDATE app_calls SET created_at=now()-interval '3 hours' WHERE id=$1",[reserved.id]);
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'unresolved',can_confirm:true});
  await settleProviderNotStarted(session.id,reserved.id);expect((await op(reserved.id)).status).toBe('failed');
  // Jedyne „wysłanie” w atrapie to obce zlecenie; uzgadnianie samo nic nie zleca.
  expect(hf.state.submits).toBe(1);
 });

 it('keeps a recovered MP4 without finish_copy for review and resumes only the copies still missing',async()=>{
  const mp4=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=180x320:d=1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
  const film=await saveAsset(product,session.id,{bytes:mp4,name:'kopia.mp4',mimeType:'video/mp4',kind:'generated',metadata:{provider:'higgsfield',copy_job_id:job.id,purpose:'creative'}});
  await baza().query("UPDATE ad_copy_jobs SET output_asset_id=$2,status='blocked',blocker='Agent przerwał przed finish_copy.' WHERE id=$1",[job.id,film.id]);
  const ads=['internet-700000','internet-400000','internet-500000'].map(id=>({id,media_type:'video',format:'9:16'}));
  await baza().query("UPDATE app_sessions SET status='partial',input=$2 WHERE id=$1",[session.id,{options:{creative_flow:'copy_v1',agent_flow:'session_v1'},previous:{brand:{name:'silkenstory'},ads:{ads},supplier:{selected_product:{ready:true,selected_image_asset_id:selected}}}}]);
  expect((await recoverCopyAsset(product,film.id)).item).toMatchObject({recovery_attached:true,source_ad_id:'internet-700000'});
  const hf=fakeHiggsfield();await reconcileCopyIntents(hf.read);expect(hf.reads).toEqual([]);
  const plan=await copyPlan(await sessionRow(),{assetInfo:async(id:string)=>({id,mime_type:'image/jpeg',size_bytes:20_000,metadata:{}}) as any});
  expect(plan.queue.map(ad=>ad.id)).toEqual(['internet-400000','internet-500000']);
  expect(plan.creatives).toMatchObject([{asset_id:film.id,recovery_attached:true}]);expect(plan.targetCount).toBe(3);
 });

 it('refuses a reservation that could never be sent: panel asset ids instead of imported media, or no prompt',async()=>{
  const a=await request();
  await expect(callCopyTool('reserve_operation',{...(await intent('raw-assets')),arguments:{...a,product_references:[{asset_id:selected,media_id:selected}],params:{...a.params,medias:[{role:'video_references',value:'hf-clip-1'},{role:'image_references',value:selected}]}}})).rejects.toThrow('media_import_url');
  await expect(callCopyTool('reserve_operation',{...(await intent('no-prompt')),arguments:{...a,params:{...a.params,prompt:''}}})).rejects.toThrow('promptem');
  expect((await baza().query("SELECT 1 FROM app_calls WHERE session_id=$1 AND tool='copy_provider'",[session.id])).rowCount).toBe(0);
 });

 it('never settles on an erroneous, malformed or incomplete provider response; a valid explicitly empty history settles it',async()=>{
  const reserved=await callCopyTool('reserve_operation',await intent('video-main-0-15'));await turnEnded(reserved.id);
  const recent=sec(minutesAgo(5)),empty=()=>({items:[],next_cursor:null});
  const cases:[string,HiggsfieldReader][]=[
   ['Historia Higgsfield: odpowiedź z błędem',reader(()=>({error_message:'Too many requests'}))],
   ['Historia Higgsfield: odpowiedź bez listy items',reader(()=>({next_cursor:null}))],
   ['Historia Higgsfield: odpowiedź bez listy items',reader(()=>({items:'brak',next_cursor:null}))],
   ['zlecenie bez id',reader(()=>({items:[{model:'seedance_2_5',createdAt:sec(minutesAgo(39))}],next_cursor:null}))],
   ['bez poprawnej daty',reader(()=>({items:[{id:'g-1',model:'seedance_2_5',createdAt:'wczoraj'}],next_cursor:null}))],
   ['bez poprawnej daty',reader(()=>({items:[{id:'g-1',model:'seedance_2_5'}],next_cursor:null}))],
   ['wpisy nie są od najnowszych',reader(()=>({items:[{id:'g-old',createdAt:sec(minutesAgo(26*60))},{id:'g-new',createdAt:recent}],next_cursor:null}))],
   ['strona bez next_cursor',reader(()=>({items:[{id:'g-1',createdAt:recent}]}))],
   ['niepoprawny next_cursor',reader(()=>({items:[],next_cursor:{page:2}}))],
   ['powtórzony next_cursor',reader(()=>({items:[{id:'g-1',createdAt:recent}],next_cursor:7}))],
   ['Wydatki Higgsfield: odpowiedź z błędem',reader(empty,()=>({error:'upstream timeout'}))],
   ['Wydatki Higgsfield: strona bez next_cursor',reader(empty,()=>({items:[]}))],
   ['Wydatki Higgsfield: wpis bez poprawnej daty',reader(empty,()=>({items:[{display_name:'Seedance 2.5',action:'spend',credits:-105}],next_cursor:null}))],
   ['Wydatki Higgsfield: niepełny wpis',reader(empty,()=>({items:[{display_name:'Seedance 2.5',action:'spend',credits:'-105',created_at:new Date(minutesAgo(39)).toISOString()}],next_cursor:null}))],
  ];
  for(const [error,read] of cases){
   await due(reserved.id);await reconcileCopyIntents(read);
   const now=await op(reserved.id);
   expect(now.status,error).toBe('reserved');expect(now.provider_checkpoint.reconcile.state,error).toBe('provider_unreachable');expect(now.provider_checkpoint.reconcile.error).toContain(error);
  }
  // Strony w zasięgu odczytu nie dochodzą do okna: fakt do rozstrzygnięcia, nie „nie przyjął”.
  let pages=0;await due(reserved.id);
  await reconcileCopyIntents(reader(a=>{pages++;const n=Number(a.cursor??0);return {items:[{id:`g-${n}`,createdAt:recent-n}],next_cursor:n+1};}));
  expect(pages).toBe(20);expect((await op(reserved.id)).provider_checkpoint.reconcile).toMatchObject({state:'unresolved',reason:'history_out_of_range'});
  const s=await sessionRow();expect(Number(s.reserved_usd)).toBe(5.88);expect(s.provider_retry_at).toBeNull();
  expect((await baza().query("SELECT 1 FROM app_calls WHERE session_id=$1 AND tool='controller'",[session.id])).rowCount).toBe(0);
  // Odczyt przez MCP: wynik z polem błędu nie jest pustą historią.
  vi.stubEnv('STORE_MCP_URL','https://mcp.test');vi.stubEnv('STORE_MCP_TOKEN','test');let result:any={error_message:'Rate limited'};
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const b=JSON.parse(init.body);return Response.json({jsonrpc:'2.0',id:b.id,result:b.method==='tools/call'?{structuredContent:{status:'completed',result}}:{}});}));
  await expect(higgsfieldRead('show_generations',{type:'video'})).rejects.toThrow('Nie potwierdzono odczytu');
  result={items:[],next_cursor:null};expect(await higgsfieldRead('show_generations',{type:'video'})).toEqual(result);
  // Dopiero poprawna, jawnie pusta historia i wydatki rozliczają zamiar.
  await due(reserved.id);await reconcileCopyIntents(reader(empty));
  expect(await op(reserved.id)).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{retry_not_started:true,reconcile:{outcome:'not_accepted',history_complete:true,spends_complete:true}}});
 });

 it('a same-model spend in the window blocks "not accepted" even next to a known job of that model',async()=>{
  const hf=fakeHiggsfield();const reserved=await callCopyTool('reserve_operation',await intent('video-main-0-15'));
  // Znane, rozliczone zlecenie Seedance i jeden wydatek Seedance bez numeru zlecenia: mógł być za nieznane zlecenie usunięte z historii.
  const known=hf.submit({params:{prompt:'Known clip of another ad',duration:15,medias:[{role:'video_references',value:'k1'},{role:'image_references',value:'k2'}]}},minutesAgo(38),'completed');
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,'copy_provider',$2,'{}',true,'complete',$3)",[session.id,'copy:known',{provider_id:known.id}]);
  await turnEnded(reserved.id);await reconcileCopyIntents(hf.read);
  const r=(await op(reserved.id)).provider_checkpoint.reconcile;
  expect(r).toMatchObject({state:'unresolved',reason:'model_spend',candidates:[]});expect(r.fact).toContain('jest 1 zlecenie tego modelu');
  expect((await op(reserved.id)).status).toBe('reserved');expect((await sessionRow()).provider_retry_at).toBeNull();
  // Wydatek innego modelu nie dotyczy tej operacji, a przypisane zlecenie nie jest kandydatem.
  hf.tx.length=0;hf.tx.push({display_name:'Kling v3.0',credits:-8.75,action:'spend',created_at:new Date(minutesAgo(38)).toISOString()});
  await due(reserved.id);await reconcileCopyIntents(hf.read);
  expect(await op(reserved.id)).toMatchObject({status:'failed',provider_checkpoint:{reconcile:{outcome:'not_accepted',attributed:1,spends_same_model:0}}});
 });

 it('does not attach a same-model job that only shares the prompt beginning or differs in duration; the exact request is still found',async()=>{
  const hf=fakeHiggsfield();const base=await intent('video-main-0-15');
  // Dwa zlecenia mają te same media, czas i 160 pierwszych znaków promptu, a inne zakończenie.
  const prefix='Recreate the complete 15.5-second reference video with the exact same shot order, camera moves, cuts and real-time pacing; keep the hands, framing and product handling identical. ';
  const intended={...base,arguments:{...base.arguments,params:{...base.arguments.params,prompt:prefix+'Final shot: the blue robe sleeve in close-up.'}}};
  const reserved=await callCopyTool('reserve_operation',intended);
  const lookalike=hf.submit({params:{...intended.arguments.params,prompt:prefix+'Final shot: the red robe hood in close-up.'}},minutesAgo(39));
  const shorter=hf.submit({params:{...intended.arguments.params,duration:10}},minutesAgo(38));
  await turnEnded(reserved.id);await reconcileCopyIntents(hf.read);
  const r=await op(reserved.id);
  expect(r.status).toBe('reserved');expect(r.provider_checkpoint.provider_id).toBeUndefined();
  expect(r.provider_checkpoint.reconcile).toMatchObject({state:'unresolved',reason:'unmatched_jobs'});expect([...r.provider_checkpoint.reconcile.candidates].sort()).toEqual([lookalike.id,shorter.id].sort());
  // To samo żądanie, inne tylko odstępami: dokładnie jedno pasujące → odbiór, bez drugiego zlecenia.
  const exact=hf.submit({params:{...intended.arguments.params,prompt:`  ${intended.arguments.params.prompt.replace(/ /g,'  ')}\n`}},minutesAgo(37));
  await due(reserved.id);await reconcileCopyIntents(hf.read);
  expect(await op(reserved.id)).toMatchObject({status:'reserved',provider_checkpoint:{provider_id:exact.id,reconcile:{state:'collecting'}}});
 });

 it('never attributes a job to a reservation without prompt or without media',async()=>{
  const hf=fakeHiggsfield();const robe=await robeArguments();
  const old=await historical('video-main-0-15',robe,'40 minutes');
  // Zlecenie z tymi samymi identyfikatorami w oknie: pusty prompt pasował dotąd do dowolnego promptu.
  const g=hf.submit({params:{prompt:'Any clip of a robe',duration:15,medias:robe.params.medias}},minutesAgo(39));
  await reconcileCopyIntents(hf.read);
  let r=await op(old.id);
  expect(r.status).toBe('reserved');expect(r.provider_checkpoint.provider_id).toBeUndefined();
  expect(r.provider_checkpoint.reconcile).toMatchObject({state:'unresolved',reason:'unmatched_jobs',candidates:[g.id]});expect(r.provider_checkpoint.reconcile.fact).toContain('nie ma promptu albo mediów');
  // Prompt bez mediów też nie jest tożsamością żądania.
  await baza().query("UPDATE app_calls SET arguments=jsonb_set(arguments,'{arguments,params}',$2::jsonb) WHERE id=$1",[old.id,{...robe.params,prompt:'Any clip of a robe',medias:[]}]);
  await due(old.id);await reconcileCopyIntents(hf.read);
  r=await op(old.id);expect(r.provider_checkpoint.provider_id).toBeUndefined();expect(r.provider_checkpoint.reconcile).toMatchObject({state:'unresolved',reason:'unmatched_jobs'});
  const s=await sessionRow();expect(s.provider_retry_at).toBeNull();expect(Number(s.reserved_usd)).toBe(5.88);
 });

 it('settles a reservation with panel asset ids and no prompt and the resumed copy corrects it under the same key, in the same model and budget',async()=>{
  const hf=fakeHiggsfield();const robe=await robeArguments();
  const old=await historical('video-main-0-15',robe,'8 days');
  // Starsze zlecenie i wydatek Seedance; w oknie zamiaru tylko doładowanie Auto Top-Up. Historia filmów w oknie jest pusta.
  hf.jobs.push({id:randomUUID(),type:'video',model:'seedance_2_5',status:'completed',createdAt:sec(Date.now()-9*86_400_000),results:[{rawUrl:'https://cdn.test/old.mp4'}],params:{prompt:'Older robe clip',duration:16,medias:[]}});
  hf.tx.push({display_name:'Seedance 2.5',credits:-112,action:'spend',created_at:new Date(Date.now()-9*86_400_000).toISOString()},
   {display_name:'Auto Top-Up',credits:900,action:'grant',created_at:new Date(new Date(old.created_at).getTime()+60_000).toISOString()});
  expect(await copyRecoveryState(session.id)).toMatchObject({state:'checking',call_id:old.id});
  await reconcileCopyIntents(hf.read);
  expect(await op(old.id)).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{retry_not_started:true,reserve_released:true,reconcile:{outcome:'not_accepted',in_window:0,request_identity:false,spends_same_model:0}}});
  expect(Number((await sessionRow()).reserved_usd)).toBe(0);
  stubBalance();await resumeCopyCredits();expect(await sessionRow()).toMatchObject({status:'queued',budget_usd:'40'});
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  // Wznowiony agent widzi, że to zlecenie wysyła się ponownie tym samym kluczem, z poprawionym żądaniem.
  expect((await copyJobContext(job.id)).operations).toMatchObject([{id:old.id,retry:expect.stringContaining('tym samym operation_key')}]);
  const same={...args(),operation_key:'video-main-0-15',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',reserved_usd:5.88};
  // Zapisane żądanie nadal nie nadaje się do wysłania; inne narzędzie i przekroczony budżet pod tym kluczem też nie przejdą.
  await expect(callCopyTool('reserve_operation',{...same,arguments:robe})).rejects.toThrow('media_import_url');
  const corrected=await request();
  await expect(callCopyTool('reserve_operation',{...same,tool:'generate_video_v2',arguments:corrected})).rejects.toThrow('innego zamiaru');
  await baza().query('UPDATE app_sessions SET budget_usd=5 WHERE id=$1',[session.id]);
  await expect(callCopyTool('reserve_operation',{...same,arguments:corrected})).rejects.toThrow('limit rezerw');
  await baza().query('UPDATE app_sessions SET budget_usd=40 WHERE id=$1',[session.id]);
  expect(await op(old.id)).toMatchObject({status:'failed',arguments:{arguments:robe}});
  const retries=await Promise.all([callCopyTool('reserve_operation',{...same,arguments:corrected}),callCopyTool('reserve_operation',{...same,arguments:corrected})]);
  expect(retries.filter(r=>r.submit_allowed)).toHaveLength(1);expect(Number((await sessionRow()).reserved_usd)).toBe(5.88);
  const retried=await op(old.id);
  expect(retried).toMatchObject({status:'reserved',reserved_usd:'5.88',arguments:{model:'seedance_2_5',arguments:corrected},provider_checkpoint:{reserve_released:false,
   previous_attempts:[{status:'failed',cost_usd:'0',arguments:{arguments:robe},provider_checkpoint:{retry_not_started:true,reconcile:{outcome:'not_accepted'}}}]}});
  expect(retried.provider_checkpoint).not.toHaveProperty('reconcile');expect(retried.provider_checkpoint).not.toHaveProperty('retry_not_started');
  expect(Date.now()-Date.parse(retried.provider_checkpoint.reserved_at)).toBeLessThan(60_000);
  expect((await baza().query("SELECT fingerprint FROM app_calls WHERE session_id=$1 AND tool='controller'",[session.id])).rows).toEqual([{fingerprint:`provider-reconciled-${old.id}`}]);
  expect(hf.state.submits).toBe(0);
 });

 it('after the corrected same-key retry a lost provider response is found in the new attempt window: one paid submit after the restart',async()=>{
  const hf=fakeHiggsfield();const old=await historical('video-main-0-15',await robeArguments(),'8 days');
  await reconcileCopyIntents(hf.read);expect((await op(old.id)).status).toBe('failed');
  stubBalance();await resumeCopyCredits();await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  const corrected=await intent('video-main-0-15');
  expect(await callCopyTool('reserve_operation',corrected)).toMatchObject({id:old.id,submit_allowed:true});
  // Jedyne płatne wysłanie; odpowiedź do agenta przepada, tura kończy się bez finish_operation, a restart zostawia kopię jako partial.
  hf.submit(corrected.arguments,minutesAgo(39));
  await baza().query("UPDATE app_calls SET provider_checkpoint=jsonb_set(provider_checkpoint,'{reserved_at}',to_jsonb(now()-interval '40 minutes')) WHERE id=$1",[old.id]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error,created_at,finished_at) VALUES($1,'copy_video_step',$2,$3,true,'failed','Produkcja zakończyła się bez gotowego filmu.',now()-interval '45 minutes',now()-interval '35 minutes')",
   [session.id,randomUUID(),{step:job.id,session:session.id}]);
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  // Okno pierwszej próby (8 dni temu) jest puste: sprawdzone nim, dałoby drugie „nie przyjął” i drugi zakup.
  await reconcileCopyIntents(hf.read);
  expect(await op(old.id)).toMatchObject({status:'reserved',provider_checkpoint:{provider_id:hf.jobs[0].id,reconcile:{state:'collecting'}}});
  hf.jobs[0].status='completed';hf.jobs[0].results=[{rawUrl:'https://cdn.test/robe.mp4'}];await due(old.id);await reconcileCopyIntents(hf.read);
  expect((await op(old.id)).status).toBe('complete');
  await resumeCopyCredits();expect((await sessionRow()).status).toBe('queued');
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  expect(await callCopyTool('reserve_operation',corrected)).toMatchObject({submit_allowed:false,status:'complete'});
  expect(hf.state.submits).toBe(1);const s=await sessionRow();expect(Number(s.reserved_usd)).toBe(5.88);expect(s.budget_usd).toBe('40');
 });
 it('judges a repeated attempt of the same key by its own window and keeps a ledger entry for every attempt',async()=>{
  const hf=fakeHiggsfield();const old=await historical('video-main-0-15',await robeArguments(),'8 days');
  await reconcileCopyIntents(hf.read);stubBalance();await resumeCopyCredits();await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  const corrected=await intent('video-main-0-15');expect(await callCopyTool('reserve_operation',corrected)).toMatchObject({submit_allowed:true});
  // Agent nie wysłał i tej próby. Między próbami konto zrobiło obce zlecenie (Kling, 3 dni temu) — to nie jest okno tej próby.
  hf.jobs.push({id:randomUUID(),type:'video',model:'kling3_0',status:'completed',createdAt:sec(Date.now()-3*86_400_000),results:[],params:{prompt:'Store turntable',duration:5,medias:[]}});
  hf.tx.push({display_name:'Kling v3.0',credits:-8.75,action:'spend',created_at:new Date(Date.now()-3*86_400_000).toISOString()});
  await baza().query("UPDATE app_calls SET provider_checkpoint=jsonb_set(provider_checkpoint,'{reserved_at}',to_jsonb(now()-interval '40 minutes')) WHERE id=$1",[old.id]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,created_at,finished_at) VALUES($1,'copy_video_step',$2,$3,true,'failed',now()-interval '45 minutes',now()-interval '35 minutes')",[session.id,randomUUID(),{step:job.id,session:session.id}]);
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  await reconcileCopyIntents(hf.read);
  const second=await op(old.id);
  expect(second).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{retry_not_started:true,reconcile:{outcome:'not_accepted',in_window:0,request_identity:true}}});
  expect(Date.parse(second.provider_checkpoint.reconcile.window.from)).toBeGreaterThan(minutesAgo(43));
  expect((await baza().query("SELECT fingerprint,result->>'attempt' AS attempt FROM app_calls WHERE session_id=$1 AND tool='controller' ORDER BY created_at",[session.id])).rows)
   .toEqual([{fingerprint:`provider-reconciled-${old.id}`,attempt:'1'},{fingerprint:`provider-reconciled-${old.id}-2`,attempt:'2'}]);
  expect((await sessionRow()).provider_retry_at).not.toBeNull();
  // Trzecia próba: ręczne zamknięcie przez operatorkę też ma własny wpis.
  await resumeCopyCredits();await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  expect(await callCopyTool('reserve_operation',corrected)).toMatchObject({submit_allowed:true});
  expect((await op(old.id)).provider_checkpoint.previous_attempts).toHaveLength(2);
  await baza().query("UPDATE app_calls SET provider_checkpoint=jsonb_set(provider_checkpoint,'{reserved_at}',to_jsonb(now()-interval '3 hours')) WHERE id=$1",[old.id]);
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  await settleProviderNotStarted(session.id,old.id);
  expect((await baza().query("SELECT fingerprint FROM app_calls WHERE session_id=$1 AND tool='controller' AND fingerprint LIKE 'provider-not-started-%'",[session.id])).rows).toEqual([{fingerprint:`provider-not-started-${old.id}-3`}]);
  expect(hf.state.submits).toBe(0);
 });
});
