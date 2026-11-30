// Własny film UGC na prawdziwym PostgreSQL: zlecenie z limitem i własnym torem, kontekst sesji produkcji ze scenariuszem,
// rezerwacje bez filmu źródłowego, słowa autora w v4 i poprawka w nowej sesji dziedzicząca opłacone ujęcia.
import * as imageProvider from './image-provider';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {baza,initDb,closeDb} from './db';
import {saveAsset} from './assets';
import {copyCapability,copyJobContext,copyJobFamily} from './copy-video';
import {callCopyTool,copyFile} from './copy-video-api';
import {COPY_VIDEO_POLICY} from './copy-video-prompt';
import {SELECTED_SKU_POLICY} from './copy-video-references';
import {REELS_SPEECH_POLICY} from './copy-speech';
import {PHONE_AUDIO_POLICY} from './copy-audio';
import {OWN_FILM_PRODUCTION_POLICY,OWN_FILM_SOURCE} from './copy-video-film';
import {createStage,releaseUnstartedReserves,sessionRow} from './workflow';
import {researchProductBasis} from './research-source';

const lanes=readFileSync('backend/workflow.ts','utf8');
const FILM=lanes.match(/const FILM_LANE_SQL=`([^`]+)`/)![1];const OWN=lanes.match(/const OWN_LANE_SQL=`([^`]+)`/)![1];
const png=(color:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=32x32`,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
const mp4=()=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=green:s=180x320:d=1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const script={duration_s:12,pronunciation:[{written:'Bublo',spoken:'Bjublo'}],presenter:{setting:'seductive'},scenes:[{id:'s1',start:0,end:6,speech:'No i oczywiście teraz musi się otrzepać.'},{id:'s2',start:6,end:12,speech:'Dobra. Bublo jest w linku.'}]};
let product:string,session:any,job:any,sku:string,dir:string;
const auth=(id=job.id)=>({job_id:id,capability:copyCapability(id)});
const filmContext=()=>({production_policy:OWN_FILM_PRODUCTION_POLICY,review_policy:'self-review-v1',audio_render_policy:PHONE_AUDIO_POLICY,speech_policy:REELS_SPEECH_POLICY,video_policy:COPY_VIDEO_POLICY,
 reference_policy:SELECTED_SKU_POLICY,format:'9:16',photo_ids:[sku],logo_id:null,supplier:{selected_image_asset_id:sku},script,presenter_setting:'seductive',usage:'Podłącz do węża, naciśnij spust.',rules:[]});
const speech=(id:string,prompt:string,text:string)=>({...auth(id),operation_key:'voice-'+text.length,kind:'speech',provider:'elevenlabs',model:'eleven_v4',tool:'creative_generate_speech',reserved_usd:1,
 arguments:{params:{model_id:'eleven_v4',voice_id:'voice',prompt},script_review:{text,conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,reason:'Zamknięte słowa autora pasują do sceny z psem w wannie.'},
  performance:{source_delivery:'Scenariusz s1: lekka ironia, potem ulga przy spuście.',delivery:'Bliski głos do telefonu, swobodnie, bez deklamacji.',tags:[{tag:'[sighs]',reason:'Ironia wobec otrzepującego się psa w s1.'}]}}});

describe.skipIf(!process.env.TEST_DATABASE_URL)('własny film UGC — produkcja ze scenariusza',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='own-film-test';dir=await mkdtemp(join(tmpdir(),'own-film-'));process.env.ASSET_DIR=dir;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');const sid=randomUUID();product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,target,prompt,settings,status) VALUES($1,$2,5,'test','{}','complete')",[sid,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1,$2,7,'Pistolet','f','f','example.com/f','https://example.com/f','https://example.com/ad',60,'{}','p','r','r','n')",[product,sid]);
  session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd) VALUES($1,$2,'own','t','t',$3,'running',34) RETURNING *",[randomUUID(),product,{options:{own_film_policy:'own-ugc-film-v1'}}])).rows[0];
  sku=(await saveAsset(product,session.id,{bytes:png('blue'),name:'sku.png',mimeType:'image/png',kind:'source'})).id;
  const doc=await saveAsset(product,session.id,{bytes:Buffer.from(JSON.stringify(script)),name:'scenariusz.json',mimeType:'application/json',kind:'document'});
  job=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context) VALUES($1,'film-1',$2,$3,$4) RETURNING *",[session.id,doc.id,{kind:OWN_FILM_SOURCE,duration_s:12},filmContext()])).rows[0];
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
 afterAll(async()=>{await closeDb();await rm(dir,{recursive:true,force:true});});

 it('the production session reads the script, one SKU photo and a film request contract that the ledger accepts',async()=>{
  const ctx=await copyJobContext(job.id);
  expect(ctx.script.scenes[0].speech).toBe('No i oczywiście teraz musi się otrzepać.');expect(ctx.presenter_setting).toBe('seductive');expect(ctx.usage).toContain('spust');
  expect(ctx.photos.map((p:any)=>p.asset_id)).toEqual([sku]);expect(ctx.product_photo.asset_id).toBe(sku);expect(ctx.research).toBeUndefined();
  expect(ctx.source_probe).toEqual({kind:'own_script',duration_s:12});expect(ctx.manifest_example).toMatchObject({source_ad_id:'film-1',source_duration_s:12});
  expect(ctx.manifest_example.scenes[0]).toMatchObject({layout:'pip',overlay_video_job:{model:'seedance_2_5'}});expect(ctx.review_example).toMatchObject({full_source_watched:false});
  const script=await copyFile(new Request('https://app.test?capability='+auth().capability),job.id,job.source_asset_id);
  expect(script.status).toBe(200);expect((await script.json()).scenes).toHaveLength(2);
  // The example of the contract needs real inspected images of this film before it can be reserved.
  const example=ctx.generation_reference_contract.request_example;expect(example.params.medias.some((m:any)=>m.role==='video_references')).toBe(false);
  await expect(callCopyTool('reserve_operation',{...auth(),operation_key:'shot-s1',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:example,reserved_usd:4})).rejects.toThrow('ukończonej operacji');
  const plain={...example,continuity_references:[],start_frame:undefined,params:{...example.params,medias:[{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'}]}};
  expect(await callCopyTool('reserve_operation',{...auth(),operation_key:'shot-s1',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:plain,reserved_usd:4})).toMatchObject({submit_allowed:true});
  await expect(callCopyTool('reserve_operation',{...auth(),operation_key:'shot-competitor',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',
   arguments:{...plain,params:{...plain.params,medias:[...plain.params.medias,{role:'video_references',value:'competitor-clip'}]}},reserved_usd:4})).rejects.toThrow('video_references');
 });

 it('synthesis is reserved only for the author words; a changed sentence costs nothing',async()=>{
  await expect(callCopyTool('reserve_operation',speech(job.id,'[sighs] Najlepszy pistolet na rynku.','Najlepszy pistolet na rynku.'))).rejects.toThrow('słów scenariusza');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect(await callCopyTool('reserve_operation',speech(job.id,'[sighs] No i oczywiście teraz musi się otrzepać. Dobra. Bjublo jest w linku.','No i oczywiście teraz musi się otrzepać. Dobra. Bjublo jest w linku.'))).toMatchObject({submit_allowed:true});
 });

 it('a presenter portrait from this film feeds the next gateway frame for continuity, and nothing foreign does',async()=>{
  const mock=vi.spyOn(imageProvider,'generateProviderImage').mockResolvedValue({bytes:png('green'),mimeType:'image/png',model:imageProvider.PRODUCT_IMAGE_MODEL,usage:null});
  const portrait=await callCopyTool('generate_reference_image',{...auth(),operation_key:'portrait',prompt:'Portrait of the presenter in a bright bathroom, holding the product.',aspect_ratio:'9:16'});
  mock.mockResolvedValue({bytes:png('red'),mimeType:'image/png',model:imageProvider.PRODUCT_IMAGE_MODEL,usage:null});
  const frame=await callCopyTool('generate_reference_image',{...auth(),operation_key:'frame-s1',prompt:'Same woman as reference 2, dog in the tub, product in hand.',aspect_ratio:'9:16',reference_asset_ids:[portrait.asset_id]});
  expect(mock.mock.calls[1][2]).toHaveLength(2);expect(frame.asset_id).not.toBe(portrait.asset_id);
  const stranger=(await saveAsset(product,session.id,{bytes:png('yellow'),name:'x.png',mimeType:'image/png',kind:'source'})).id;
  await expect(callCopyTool('generate_reference_image',{...auth(),operation_key:'frame-x',prompt:'Same woman as reference 2, dog in the tub.',aspect_ratio:'9:16',reference_asset_ids:[stranger]})).rejects.toThrow('ukończonym obrazem');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
 });

 it('an operator fix in a new session inherits the delivered clip and finishes a film that runs longer than the estimate',async()=>{
  // Delivered film of the first session: one paid Seedance shot.
  await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint,reserved_usd,cost_usd) VALUES($1,'copy_provider',$2,$3,true,'complete',$4,4,3)`,
   [session.id,`copy:${job.id}:shot-all`,{job_id:job.id,operation_key:'shot-all',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:{shot:{id:'s1',source_start:0,source_end:12},product_references:[{asset_id:sku,media_id:'hf-sku'}],params:{}}},{provider_id:'paid-clip'}]);
  // An analysis of the first session that nobody collected stays its own business; it does not block the fix.
  await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd) VALUES($1,'copy_provider',$2,$3,true,'uncertain',1)`,
   [session.id,`copy:${job.id}:review-analysis`,{job_id:job.id,operation_key:'review-analysis',kind:'analysis',provider:'higgsfield',model:'video-analysis',tool:'video_analysis_create',arguments:{}}]);
  await baza().query("UPDATE ad_copy_jobs SET status='reviewed',manifest='{}' WHERE id=$1",[job.id]);await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[session.id]);
  const fixSession=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd) VALUES($1,$2,'own','t','t',$3,'running',24) RETURNING *",[randomUUID(),product,{options:{own_film_policy:'own-ugc-film-v1'}}])).rows[0];
  const fix=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,parent_job_id) VALUES($1,'film-1',$2,$3,$4,$5) RETURNING *",
   [fixSession.id,job.source_asset_id,{kind:OWN_FILM_SOURCE,duration_s:1},{...filmContext(),script:{...script,duration_s:1},operator_correction:{notes:'Spokojniej',scope:'speech'}},job.id])).rows[0];
  expect((await copyJobFamily(fix.id)).map(j=>j.id)).toEqual([fix.id,job.id]);
  const ctx=await copyJobContext(fix.id);
  expect(ctx.operations).toHaveLength(2);expect(ctx.operations[0]).toMatchObject({inherited:true,submit_allowed:false,provider_checkpoint:{provider_id:'paid-clip'}});expect(ctx.operator_correction.notes).toBe('Spokojniej');
  // A copy of another source never joins the family across sessions.
  const foreign=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,parent_job_id) VALUES($1,'film-2',$2,'{}',$3,$4) RETURNING *",[fixSession.id,job.source_asset_id,filmContext(),job.id]));
  expect((await copyJobFamily(foreign.rows[0].id)).map(j=>j.id)).toEqual([foreign.rows[0].id]);
  const bytes=mp4();
  const up=await copyFile(new Request('https://app.test/api/ad-copy/'+fix.id+'/output?capability='+auth(fix.id).capability,{method:'POST',headers:{'x-content-sha256':hash(bytes)},body:new Uint8Array(bytes).buffer}),fix.id,'output');
  expect(up.status).toBe(200);const uploaded=await up.json();
  const name=(await baza().query('SELECT name FROM app_assets WHERE id=$1',[uploaded.asset_id])).rows[0].name;expect(name).toBe('film-1-r0.mp4');
  const manifest={version:1,kind:'wideo',source_ad_id:'film-1',file:'reklama.mp4',sha256:hash(bytes),title:'Film',copy_pl:'Post',analysis_markdown:'Poprawka mowy, ujęcie odziedziczone',aspect_ratio:'9:16',width:180,height:320,
   source_duration_s:1,duration_s:uploaded.duration_s,image_job:null,scenes:[{start:0,end:uploaded.duration_s,source_description:'s1',source_speech:'',speech:'',visual:'Pies w wannie',on_screen_text:'',speaking_face:false,
    video_job:{id:'paid-clip',model:'seedance_2_5',provider:'higgsfield'},voice_job:null,lipsync_job:null,shot_id:'s1',product_reference_asset_ids:[sku],layout:'fullscreen'}],
   qa:{source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true}};
  expect(await callCopyTool('finish_copy',{...auth(fix.id),manifest})).toMatchObject({accepted:true});
  const parent=(await baza().query('SELECT manifest,status FROM ad_copy_jobs WHERE id=$1',[job.id])).rows[0];expect(parent).toEqual({manifest:{},status:'reviewed'});
 });

 it('one film of a series cannot reserve beyond its own limit; the operator extension raises it',async()=>{
  await baza().query("UPDATE ad_copy_jobs SET context=context||'{\"job_budget_usd\":5}'::jsonb WHERE id=$1",[job.id]);
  const example=(await copyJobContext(job.id)).generation_reference_contract.request_example;
  const shot=(key:string,start:number)=>({...auth(),operation_key:key,kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',reserved_usd:key==='a'?4:2,
   arguments:{...example,continuity_references:[],start_frame:undefined,shot:{id:key,source_start:start,source_end:start+4},params:{...example.params,duration:4,medias:[{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'}]}}});
  expect((await copyJobContext(job.id)).remaining_budget_usd).toBe(5);
  expect(await callCopyTool('reserve_operation',shot('a',0))).toMatchObject({submit_allowed:true});
  await callCopyTool('finish_operation',{...auth(),operation_key:'a',status:'pending',provider_id:'clip-a'});
  expect((await copyJobContext(job.id)).remaining_budget_usd).toBe(1);
  await expect(callCopyTool('reserve_operation',shot('b',4))).rejects.toThrow('limit kosztu tego filmu');
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'controller','budget-extend-44','{}','complete',$2,now())",[session.id,{operator:'extend_budget',from:34,to:44}]);
  expect((await copyJobContext(job.id)).remaining_budget_usd).toBe(11);
  expect(await callCopyTool('reserve_operation',shot('b',4))).toMatchObject({submit_allowed:true});
 });

 it('a preset recommendation without a submitted job releases its reserve; the literal retry is a new intent',async()=>{
  const example=(await copyJobContext(job.id)).generation_reference_contract.request_example;
  const shot={...auth(),operation_key:'preset',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',reserved_usd:4.9,
   arguments:{...example,continuity_references:[],start_frame:undefined,params:{...example.params,duration:7,medias:[{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'}]},shot:{id:'s1',source_start:0,source_end:6.5}}};
  expect(await callCopyTool('reserve_operation',shot)).toMatchObject({submit_allowed:true});
  await callCopyTool('finish_operation',{...auth(),operation_key:'preset',status:'failed',cost_usd:0,result:{notice:{type:'preset_recommendation',message:'This prompt looks like the Higgsfield preset IN THE DARK. No job submitted; requires declined_preset_id for literal generation.'},provider_job_created:false}});
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await copyJobContext(job.id)).remaining_budget_usd).toBe(34);
  expect(await callCopyTool('reserve_operation',{...shot,operation_key:'preset-literal',arguments:{...shot.arguments,params:{...shot.arguments.params,declined_preset_id:'preset-1'}}})).toMatchObject({submit_allowed:true});
 });

 it('an old unstarted preset reserve is released once; a film stopped by its own limit offers the operator extension',async()=>{
  await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,cost_usd,result,provider_checkpoint) VALUES($1,'copy_provider',$2,$3,true,'failed',4.9,0,$4,'{}')`,
   [session.id,`copy:${job.id}:old-preset`,{job_id:job.id,operation_key:'old-preset',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:{}},{notice:{message:'No job submitted; requires declined_preset_id.'},provider_job_created:false}]);
  await baza().query('UPDATE app_sessions SET reserved_usd=4.9 WHERE id=$1',[session.id]);
  await releaseUnstartedReserves();await releaseUnstartedReserves();
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await copyJobContext(job.id)).remaining_budget_usd).toBe(34);
  await baza().query("UPDATE app_sessions SET status='partial',result=$2 WHERE id=$1",[session.id,{warnings:['Film 1: Panel odrzucił reserve_operation: „Osiągnięto limit kosztu tego filmu.”']}]);
  const row=(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[session.id])).rows[0];
  expect(sessionRow(row).can_extend_budget).toBe(true);
  await baza().query("UPDATE app_sessions SET result=$2 WHERE id=$1",[session.id,{warnings:['Film 1: Production blocked by remaining budget after required raw-video rejection.']}]);
  expect(sessionRow((await baza().query('SELECT * FROM app_sessions WHERE id=$1',[session.id])).rows[0]).can_extend_budget).toBe(true);
  await baza().query("UPDATE app_sessions SET result=$2 WHERE id=$1",[session.id,{warnings:['Film 1: produkt na klatce ma złą końcówkę.']}]);
  expect(sessionRow((await baza().query('SELECT * FROM app_sessions WHERE id=$1',[session.id])).rows[0]).can_extend_budget).toBe(false);
 });

 it('a film order gets the film policy, a real-money limit per film, a long deadline and its own worker lane',async()=>{
  vi.stubEnv('SRODOWISKO_URL','https://srodowisko.test');vi.stubEnv('SRODOWISKO_API_KEY','key');
  await baza().query("UPDATE app_sessions SET status='completed',input='{}' WHERE id=$1",[session.id]);
  const selected={ready:true,product_id:'123',sku_id:'sku-1',assets:[]};
  const seed=async(stage:string,result:any,input:any={})=>baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now())",[randomUUID(),product,stage,input,result]);
  await seed('supplier',{selected_product:selected});
  await seed('research',{summary:'r',documents:{},product_basis:researchProductBasis(selected)},{previous:{supplier:{selected_product:selected}}});
  await seed('brand',{summary:'b',brand_flow:'research_v2',approval:{status:'approved'}});
  const created=await createStage(product,'own',{request_id:randomUUID(),own:{job:'film',count:2,length:'standard',presenter:'gentleman'}});
  const s=(await baza().query("SELECT budget_usd,round(extract(epoch from deadline_at-created_at)/60) AS minutes,input->'options' AS options FROM app_sessions WHERE id=$1",[created.id])).rows[0];
  expect(Number(s.budget_usd)).toBe(93);expect(Number(s.minutes)).toBe(300);
  expect(s.options).toMatchObject({own_film_policy:'own-ugc-film-v1',own_film_voice_policy:'spoken-story-v2',own_film_voice_cast_policy:'voice-cast-v1',own:{job:'film',count:2,presenter:'gentleman'}});expect(s.options.own_fast_policy).toBeUndefined();expect(s.options.agent_flow).toBeUndefined();
  const queued=async(where:string)=>(await baza().query(`SELECT id FROM app_sessions WHERE status='queued' AND ${where}`)).rows.map(r=>r.id);
  expect(await queued(FILM)).toEqual([created.id]);expect(await queued(`${OWN} AND NOT ${FILM}`)).toEqual([]);
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[created.id]);
  vi.unstubAllEnvs();
  await expect(createStage(product,'own',{request_id:randomUUID(),own:{job:'film'}})).rejects.toThrow('środowiska wykonawczego');
 });
});
