import {REFERENCE_FIRST_POLICY,OWN_LOOK_POLICY} from './copy-video-direct';
import {OWN_FILM_PRODUCTION_POLICY} from './copy-video-film';
import * as imageProvider from './image-provider';
import {beforeAll,beforeEach,afterAll,afterEach,it,expect,describe,vi} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import pg from 'pg';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {baza,initDb,closeDb} from './db';
import {saveAsset} from './assets';
import {copyCapability,createCopyRevision,copyJobFamily,copyJobContext} from './copy-video';
import {COPY_VIDEO_POLICY} from './copy-video-prompt';
import {SELECTED_SKU_POLICY} from './copy-video-references';
import {REELS_SPEECH_POLICY} from './copy-speech';
import {PHONE_AUDIO_POLICY} from './copy-audio';
import {callCopyTool,copyFile,damagedText,settleProviderNotStarted} from './copy-video-api';
import {recoverablePaidCall,validateResult,resumeCopyCredits,cancelSession,resumeSession} from './workflow';
import {collectCopyAnalyses} from './copy-provider-recovery';
let session:any,job:any,product:string,dir:string;
const args=()=>({job_id:job.id,capability:copyCapability(job.id)});
const op=(key:string)=>({...args(),operation_key:key,kind:'speech',provider:'elevenlabs',model:'eleven_v4',tool:'creative_generate_speech',arguments:{text:'Nasza marka'},reserved_usd:2});
describe.skipIf(!process.env.TEST_DATABASE_URL)('copy provider durable ledger',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='copy-api-test';dir=await mkdtemp(join(tmpdir(),'copy-api-'));process.env.ASSET_DIR=dir;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');const sid=randomUUID();product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,target,prompt,settings,status) VALUES($1,$2,5,'test','{}','complete')",[sid,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1,$2,123,'Produkt','f','f','example.com/p','https://example.com/p','https://example.com/ad',60,'{}','p','r','r','n')",[product,sid]);
  session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd) VALUES($1,$2,'creatives','test','test','{}','running',5) RETURNING *",[randomUUID(),product])).rows[0];
  const a=await saveAsset(product,session.id,{bytes:'source-video-fixture',name:'source.mp4',mimeType:'video/mp4',kind:'source'});
  job=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context) VALUES($1,'123',$2,'{\"duration_s\":12}','{\"photo_ids\":[],\"format\":\"9:16\"}') RETURNING *",[session.id,a.id])).rows[0];
 });
 afterAll(async()=>{await closeDb();await rm(dir,{recursive:true,force:true});});
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 const videoBytes=(color:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=180x320:d=1`,'-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
 const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
 const upload=(b:Buffer,replaces?:string)=>copyFile(new Request('https://app.test/api/ad-copy/'+job.id+'/output?capability='+args().capability,{method:'POST',headers:{'x-content-sha256':hash(b),...(replaces?{'x-replaces-sha256':replaces}:{})},body:new Uint8Array(b).buffer}),job.id,'output');
 // Odmowa pod blokadą (równoległe wgranie innej wersji) i błąd ffprobe zostawiały zapisany film jako
 // nieprzypięty zasób (wiersz app_assets i plik do 120 MB).
 it('refusal under the lock and a failed probe remove the asset and the file this upload created',async()=>{
  const files=async()=>(await readdir(dir)).filter(f=>!f.startsWith('.'));
  const parallel=await saveAsset(product,session.id,{bytes:videoBytes('green'),name:'parallel.mp4',mimeType:'video/mp4',kind:'generated'});
  const before=await files();
  const blue=videoBytes('blue');
  const lock=new pg.Client({connectionString:process.env.TEST_DATABASE_URL});await lock.connect();
  try{
   await lock.query('BEGIN');await lock.query('SELECT 1 FROM ad_copy_jobs WHERE id=$1 FOR UPDATE',[job.id]);
   const pending=upload(blue);
   await vi.waitFor(async()=>expect((await baza().query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rows[0].n).toBe(1),{timeout:8000});
   expect((await baza().query('SELECT count(*)::int AS n FROM app_assets WHERE sha256=$1',[hash(blue)])).rows[0].n).toBe(1);
   await lock.query('UPDATE ad_copy_jobs SET output_asset_id=$2 WHERE id=$1',[job.id,parallel.id]);await lock.query('COMMIT');
   expect((await pending).status).toBe(409);
  }finally{await lock.end();}
  expect((await baza().query('SELECT count(*)::int AS n FROM app_assets WHERE sha256=$1',[hash(blue)])).rows[0].n).toBe(0);
  expect((await files()).sort()).toEqual(before.sort());
  expect((await baza().query('SELECT output_asset_id FROM ad_copy_jobs WHERE id=$1',[job.id])).rows[0].output_asset_id).toBe(parallel.id);
  // Plik, którego ffprobe nie czyta: zasób i plik też znikają.
  const junk=Buffer.alloc(4096,7);
  await Promise.resolve(upload(junk,hash(videoBytes('green')))).catch(()=>null);
  expect((await baza().query('SELECT count(*)::int AS n FROM app_assets WHERE sha256=$1',[hash(junk)])).rows[0].n).toBe(0);
  expect((await files()).sort()).toEqual(before.sort());
 },30000);
 // The copy reads every AliExpress photo and the offer to understand the
 // product, while product_photo (the generator's only product input) stays the selected SKU photo.
 it('exposes every AliExpress photo and the offer only in product_understanding; photos/photo_ids and the generator keep the one SKU photo',async()=>{
  const save=(name:string,mimeType='image/webp')=>saveAsset(product,session.id,{bytes:'aliexpress-'+name,name,mimeType,kind:'source'});
  const [sku,forms,size,clip]=await Promise.all([save('sku.webp'),save('three-forms.webp'),save('size.webp'),save('demo.mp4','video/mp4')]);
  const selected=sku.id,other=forms.id;
  const supplier={selected_image_asset_id:selected,sku_id:'12000000000900006',url:'https://www.aliexpress.com/item/1005000000000111.html',price:48.20,currency:'USD',
   variant:{label:'Plaid',skuId:'12000000000900006'},variants:[{label:'Plaid',skuId:'12000000000900006',stock:2}],reputation:{tier:'no_reviews'},
   details:{title:'Foldable pet tunnel',properties:[{name:'Type',value:'cats'}],imageUrls:['https://ae01.alicdn.com/sku.jpg'],variants:[{label:'Plaid',skuId:'12000000000900006'}],
    descriptionHtml:'<p><strong>Three Forms</strong></p><p>S-shaped, semicircle or round tunnel with zippers.</p><script>alert(1)</script>'},
   assets:[{id:selected,mime_type:'image/webp',source_url:'https://ae01.alicdn.com/sku.jpg',metadata:{rights:'internal_analysis_only',depicted_sku_ids:['12000000000900006']}},
    {id:other,mime_type:'image/webp',source_url:'https://ae01.alicdn.com/forms.jpg',metadata:{depicted_sku_ids:[]}},{id:size.id,mime_type:'image/webp',metadata:{}},{id:clip.id,mime_type:'video/mp4',metadata:{}}],
   costs_pln:{rates:{USD:3.7,EUR:4.3},total:20000},source_evidence:{variant_call_id:randomUUID()},details_asset_id:randomUUID(),archive_version:'aliexpress-product-v1',red_flags_accepted:{flags:[]}};
  const research={key_facts:{hooks:['NOT_FOR_THE_COPY']},supplier_materials:{images:[{id:'description-4',status:'viewed',asset_id:other,source_url:'https://ae01.alicdn.com/forms.jpg',applicability:'selected_sku',observations:'Grafika Three Forms: zamki i trzy formy tunelu'},
   {id:'description-9',status:'unavailable',asset_id:null,source_url:'https://ae01.alicdn.com/lost.jpg',applicability:'uncertain',observations:'Nie pobrano kopii'}]}};
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,{photo_ids:[other,selected,size.id],format:'9:16',reference_policy:SELECTED_SKU_POLICY,production_policy:REFERENCE_FIRST_POLICY,video_policy:COPY_VIDEO_POLICY,supplier,research,supplier_warnings:['Oferta bez opinii']}]);
  const ctx=await copyJobContext(job.id);expect(ctx.photos.map((p:any)=>p.asset_id)).toEqual([selected]);expect(ctx.product_photo.asset_id).toBe(selected);
  // Galeria nie trafia do photos/photo_ids — wszystkie zdjęcia są w product_understanding.
  expect(ctx.photo_ids).toEqual([selected]);expect(ctx.photos[0]).not.toHaveProperty('role');expect(ctx.supplier).toEqual({selected_image_asset_id:selected,variant:'Plaid'});expect(ctx).not.toHaveProperty('research');
  const info=ctx.product_understanding;
  expect(info.photos.map((p:any)=>p.asset_id)).toEqual([selected,other,size.id]);
  expect(info.photos[0]).toMatchObject({selected_sku_image:true,main_image:true,depicted_variants:['Plaid'],mime_type:'image/webp'});
  expect(info.photos[1]).toMatchObject({selected_sku_image:false,main_image:false,other_variant_only:false,research_note:{id:'description-4',observations:'Grafika Three Forms: zamki i trzy formy tunelu'}});
  expect(info.videos.map((v:any)=>v.asset_id)).toEqual([clip.id]);
  expect(info.offer).toMatchObject({sku_id:'12000000000900006',price:48.20,variant:{label:'Plaid'},details:{title:'Foldable pet tunnel',properties:[{name:'Type',value:'cats'}]}});
  expect(info.offer.details.description_text).toContain('S-shaped, semicircle or round tunnel with zippers.');
  for(const key of ['costs_pln','source_evidence','assets','details_asset_id','archive_version','red_flags_accepted'])expect(info.offer).not.toHaveProperty(key);
  for(const key of ['descriptionHtml','imageUrls','variants'])expect(info.offer.details).not.toHaveProperty(key);
  expect(JSON.stringify(info)).not.toContain('alert(1)');expect(JSON.stringify(info)).not.toContain('NOT_FOR_THE_COPY');expect(JSON.stringify(info)).not.toContain('internal_analysis_only');
  expect(info.supplier_warnings).toEqual(['Oferta bez opinii']);expect(info.research_notes).toEqual([expect.objectContaining({id:'description-9',source_url:'https://ae01.alicdn.com/lost.jpg'})]);
  // Every listed photo and video can be read through the job's own capability URL; anything else stays closed.
  for(const item of [...info.photos,...info.videos]){const id=item.asset_id;expect(item.url).toContain(`/api/ad-copy/${job.id}/input/${id}?capability=`);
   const r=await copyFile(new Request(item.url),job.id,id);expect(r.status).toBe(200);}
  const stranger=await save('other-product.webp');expect((await copyFile(new Request('https://app.test?capability='+args().capability),job.id,stranger.id)).status).toBe(403);
  expect(ctx.generation_reference_contract.request_example.product_references).toEqual([{asset_id:selected,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}]);expect(ctx.generation_reference_contract).toMatchObject({max_shot_seconds:30,start_frame_required:false});
 });
 it('lists every saved photo for inspection (definitive first), shows only the SKU photo in photos, and reserves a whole source-referenced clip with it',async()=>{
  const selected=randomUUID(),other=randomUUID();
  // Galeria zapisana z definitywnym zdjęciem dalej w kolejności (stare zlecenia): agent dostaje definitywne pierwsze.
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,{photo_ids:[other,selected],format:'9:16',reference_policy:SELECTED_SKU_POLICY,production_policy:REFERENCE_FIRST_POLICY,video_policy:COPY_VIDEO_POLICY,supplier:{selected_image_asset_id:selected}}]);
  const ctx=await copyJobContext(job.id);
  expect(ctx.photos.map((p:any)=>[p.asset_id,p.selected_sku_image])).toEqual([[selected,true]]);
  expect(ctx.photo_ids).toEqual([selected]);expect(ctx.product_photo.asset_id).toBe(selected);
  expect(ctx.product_understanding.photos.map((p:any)=>p.asset_id)).toEqual([selected,other]);
  expect(ctx.generation_reference_contract).toMatchObject({max_shot_seconds:30,start_frame_required:false,selected_asset_id:selected,inspect_all_photo_ids:[selected,other]});
  expect(ctx.generation_reference_contract.request_example.product_references).toEqual([{asset_id:selected,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}]);
  expect(ctx.manifest_example.scene_adaptations).toEqual([]);
  const a=ctx.generation_reference_contract.request_example;
  // Zdjęcie galerii nie zastępuje definitywnego w generatorze.
  const gallery={...a,product_references:[{asset_id:other,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}]};
  await expect(callCopyTool('reserve_operation',{...args(),operation_key:'gallery',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:gallery,reserved_usd:2})).rejects.toThrow('Użyj jednego głównego zdjęcia wybranego SKU.');
  expect(await callCopyTool('reserve_operation',{...args(),operation_key:'whole',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:a,reserved_usd:2})).toMatchObject({submit_allowed:true});
  expect(await callCopyTool('reserve_operation',{...args(),operation_key:'whole',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:a,reserved_usd:2})).toMatchObject({submit_allowed:false});
  await expect(callCopyTool('reserve_operation',{...op('zero-money'),reserved_usd:0})).rejects.toThrow('Rezerwa 0');
 });
 it('still gives the generator only the selected SKU photo although the copy reads every AliExpress photo',async()=>{
  const selected=randomUUID(),other=randomUUID();
  const context={photo_ids:[selected,other],format:'9:16',reference_policy:SELECTED_SKU_POLICY,production_policy:REFERENCE_FIRST_POLICY,video_policy:COPY_VIDEO_POLICY,
   supplier:{selected_image_asset_id:selected,assets:[{id:selected,mime_type:'image/webp'},{id:other,mime_type:'image/webp'}]}};
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,context]);
  const ctx=await copyJobContext(job.id);expect(ctx.product_understanding.photos.map((p:any)=>p.asset_id)).toEqual([selected,other]);
  const good=ctx.generation_reference_contract.request_example,otherMedia={role:'image_references',value:'IMPORTED_OTHER_PHOTO_ID'};
  const video=(a:any)=>({...args(),operation_key:'other-photo',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:a,reserved_usd:2});
  // Another photo instead of the SKU, the SKU together with another photo, or another photo wired in as an extra image reference.
  await expect(callCopyTool('reserve_operation',video({...good,product_references:[{asset_id:other,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}]}))).rejects.toThrow('jednego głównego zdjęcia wybranego SKU');
  await expect(callCopyTool('reserve_operation',video({...good,product_references:[...good.product_references,{asset_id:other,media_id:'IMPORTED_OTHER_PHOTO_ID'}],params:{...good.params,medias:[...good.params.medias,otherMedia]}}))).rejects.toThrow();
  await expect(callCopyTool('reserve_operation',video({...good,params:{...good.params,medias:[...good.params.medias,otherMedia]}}))).rejects.toThrow('jedno zdjęcie SKU');
  const image={...args(),operation_key:'other-frame',kind:'image',provider:'higgsfield',model:'gpt_image_2_5',tool:'generate_image',reserved_usd:.5,arguments:{product_references:[{asset_id:other,media_id:'IMPORTED_OTHER_PHOTO_ID'}],params:{medias:[otherMedia]}}};
  await expect(callCopyTool('reserve_operation',image)).rejects.toThrow('jednego głównego zdjęcia wybranego SKU');
  const gateway={...args(),prompt:'Use this exact product in the reference ad scene.',aspect_ratio:'9:16',reference_asset_ids:[other]};
  await expect(callCopyTool('generate_reference_image',{...gateway,operation_key:'gateway-other'})).rejects.toThrow('wyłącznie główne zdjęcie SKU');
  // Own look: extra gateway inputs are completed images of this copy (portrait, room), never a supplier photo.
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,{...context,look_policy:OWN_LOOK_POLICY}]);
  expect((await copyJobContext(job.id)).product_understanding.photos).toHaveLength(2);
  await expect(callCopyTool('generate_reference_image',{...gateway,operation_key:'gateway-look-other'})).rejects.toThrow('ukończonym obrazem');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='copy_provider'",[session.id])).rows[0].n).toBe(0);
 });
 it('leaves an own film with its script and the SKU photo, without the copy product material',async()=>{
  const sku=randomUUID();
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,{production_policy:OWN_FILM_PRODUCTION_POLICY,reference_policy:SELECTED_SKU_POLICY,video_policy:COPY_VIDEO_POLICY,format:'9:16',photo_ids:[sku],supplier:{selected_image_asset_id:sku,sku_id:'1',variant:null,title:'Tytuł'},script:{scenes:[]}}]);
  const ctx=await copyJobContext(job.id);
  expect(ctx).not.toHaveProperty('product_understanding');expect(ctx.product_photo.asset_id).toBe(sku);expect(ctx.photos.map((p:any)=>p.asset_id)).toEqual([sku]);
 });
 it('generates an optional gateway frame once, attaches only the selected photo, and does not consume video budget',async()=>{
  const png=(color:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=32x32`,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
  const selected=await saveAsset(product,session.id,{bytes:png('blue'),name:'sku.png',mimeType:'image/png',kind:'source'});
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,{photo_ids:[selected.id,randomUUID()],format:'9:16',reference_policy:SELECTED_SKU_POLICY,production_policy:REFERENCE_FIRST_POLICY,supplier:{selected_image_asset_id:selected.id}}]);
  const mock=vi.spyOn(imageProvider,'generateProviderImage').mockResolvedValue({bytes:png('green'),mimeType:'image/png',model:imageProvider.PRODUCT_IMAGE_MODEL,usage:null});
  try{
   const request={...args(),operation_key:'optional-frame',prompt:'Use this exact product in the reference ad scene.',aspect_ratio:'9:16'};
   const concurrent=await Promise.allSettled([callCopyTool('generate_reference_image',request),callCopyTool('generate_reference_image',request)]);
   expect(concurrent.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(mock).toHaveBeenCalledTimes(1);
   const frame=await callCopyTool('generate_reference_image',request);expect(mock).toHaveBeenCalledTimes(1);expect(frame.sha256).toMatch(/^[a-f0-9]{64}$/);
   expect(mock.mock.calls[0][2]).toHaveLength(1);expect(mock.mock.calls[0][3]).toBe(imageProvider.PRODUCT_IMAGE_MODEL);
   const image=await copyFile(new Request('https://app.test?capability='+args().capability),job.id,frame.asset_id);expect(image.status).toBe(200);
   const ctx=await copyJobContext(job.id);expect(ctx.remaining_budget_usd).toBe(5);expect(ctx.operations).toHaveLength(1);expect(Number(ctx.operations[0].cost_usd)).toBe(0);
  }finally{mock.mockRestore();}
 });
 it('replaces an unaccepted draft with compare-and-swap and preserves its original bytes and history',async()=>{
  const first=videoBytes('blue'),second=videoBytes('red');
  const initial=await (await upload(first)).json();
  expect((await copyJobContext(job.id)).final).toMatchObject({asset_id:initial.asset_id,sha256:hash(first),replaceable:true});
  expect((await upload(second)).status).toBe(409);
  const response=await upload(second,hash(first));expect(response.status).toBe(200);const corrected=await response.json();
  expect(corrected.asset_id).not.toBe(initial.asset_id);
  const ctx=await copyJobContext(job.id);expect(ctx.output_history).toMatchObject([{asset_id:initial.asset_id,sha256:hash(first)}]);
  const prior=await copyFile(new Request('https://app.test?capability='+args().capability),job.id,initial.asset_id);
  expect(Buffer.from(await prior.arrayBuffer())).toEqual(first);
  expect((await upload(second)).status).toBe(200);expect((await copyJobContext(job.id)).output_history).toHaveLength(1);
 });
 it('permits only one concurrent replacement of the same draft and never changes an accepted output',async()=>{
  const first=videoBytes('blue'),second=videoBytes('red'),third=videoBytes('green');await upload(first);
  const results=await Promise.all([upload(second,hash(first)),upload(third,hash(first))]);
  expect(results.map(x=>x.status).sort()).toEqual([200,409]);
  const before=await copyJobContext(job.id);
  await baza().query("UPDATE ad_copy_jobs SET manifest=$2,status='produced' WHERE id=$1",[job.id,{sha256:before.final.sha256}]);
  expect((await upload(first,before.final.sha256)).status).toBe(409);
  expect((await copyJobContext(job.id)).final.asset_id).toBe(before.final.asset_id);
 });
 it('serializes draft replacement against finish_copy so an accepted manifest always matches its actual file',async()=>{
  const first=videoBytes('blue'),second=videoBytes('red');await upload(first);
  await baza().query('UPDATE ad_copy_jobs SET source_probe=$2 WHERE id=$1',[job.id,{duration_s:1}]);
  await callCopyTool('reserve_operation',{...args(),operation_key:'silent-video',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:{test:true},reserved_usd:1});
  await callCopyTool('finish_operation',{...args(),operation_key:'silent-video',status:'complete',provider_id:'completed-silent-clip'});
  const manifest={version:1,kind:'wideo',source_ad_id:'123',file:'reklama.mp4',sha256:hash(first),title:'Film',copy_pl:'Polski opis',analysis_markdown:'Źródło i gotowy film porównano w teście',aspect_ratio:'9:16',width:180,height:320,source_duration_s:1,duration_s:1,image_job:null,scenes:[{start:0,end:1,source_description:'Produkt w ruchu',source_speech:'',speech:'',visual:'Produkt w ruchu',on_screen_text:'',speaking_face:false,video_job:{id:'completed-silent-clip',model:'seedance_2_5',provider:'higgsfield'},voice_job:null,lipsync_job:null}],qa:{source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:false,lipsync_checked:false,artifact_checked:true}};
  await Promise.allSettled([callCopyTool('finish_copy',{...args(),manifest}),upload(second,hash(first))]);
  const saved=(await baza().query('SELECT j.manifest,a.sha256 FROM ad_copy_jobs j JOIN app_assets a ON a.id=j.output_asset_id WHERE j.id=$1',[job.id])).rows[0];
  if(saved.manifest)expect(saved.manifest.sha256).toBe(saved.sha256);
  else expect(saved.sha256).toBe(hash(second));
 });
 it('validates a replacement before switching the current draft',async()=>{
  const first=videoBytes('blue');await upload(first);const before=await copyJobContext(job.id);
  await expect(upload(Buffer.alloc(2048,1),hash(first))).rejects.toThrow();
  expect((await copyJobContext(job.id)).final.asset_id).toBe(before.final.asset_id);
 });
 it('resumes an explicit correction in the same session once without increasing budget or discarding provider receipts',async()=>{
  await baza().query("UPDATE ad_copy_jobs SET context=context||$2::jsonb,status='blocked' WHERE id=$1",[job.id,{reference_policy:SELECTED_SKU_POLICY}]);
  await callCopyTool('reserve_operation',op('kept-voice'));
  await callCopyTool('finish_operation',{...args(),operation_key:'kept-voice',status:'complete',provider_id:'existing-voice'});
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  const request={job_id:job.id,request_id:randomUUID(),notes:'Popraw tempo źródła i usuń doklejone plansze; wykorzystaj istniejące audio.'};
  expect(await resumeSession(session.id,{copy_correction:request})).toMatchObject({id:session.id,status:'queued'});
  expect(await resumeSession(session.id,{copy_correction:request})).toMatchObject({id:session.id,status:'queued'});
  const ctx=await copyJobContext(job.id);expect(ctx.production_policy).toBe(REFERENCE_FIRST_POLICY);expect(ctx.operator_correction.request_id).toBe(request.request_id);
  expect(ctx.audio_render_policy).toBe(PHONE_AUDIO_POLICY);expect(ctx.audio_contract.policy).toBe(PHONE_AUDIO_POLICY);
  expect(ctx.operations).toHaveLength(1);expect(ctx.operations[0].provider_checkpoint.provider_id).toBe('existing-voice');
  const s=(await baza().query('SELECT budget_usd,reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0];expect(Number(s.budget_usd)).toBe(5);expect(Number(s.reserved_usd)).toBe(2);
  expect((await baza().query("SELECT id FROM app_calls WHERE session_id=$1 AND tool='controller'",[session.id])).rowCount).toBe(1);
  await expect(resumeSession(session.id,{copy_correction:{...request,notes:'Other request'}})).rejects.toThrow('innych uwag');
  await expect(resumeSession(session.id,{copy_correction:{...request,request_id:randomUUID()}})).rejects.toThrow('nadal pracuje');
 });
 it('rejects corrections for another session, an accepted output or a session with unresolved generation',async()=>{
  const request={job_id:job.id,request_id:randomUUID(),notes:'Popraw normalne tempo działania'};
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  await expect(resumeSession(session.id,{copy_correction:{...request,job_id:randomUUID()}})).rejects.toThrow('innej sesji');
  await baza().query("UPDATE ad_copy_jobs SET manifest='{}' WHERE id=$1",[job.id]);await expect(resumeSession(session.id,{copy_correction:request})).rejects.toThrow('osobnej rewizji');
  await baza().query('UPDATE ad_copy_jobs SET manifest=NULL,context=context||$2::jsonb WHERE id=$1',[job.id,{reference_policy:SELECTED_SKU_POLICY}]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status) VALUES($1,'copy_provider','unknown','{}',true,'uncertain')",[session.id]);
  await expect(resumeSession(session.id,{copy_correction:request})).rejects.toThrow('nie ponowimy');
  expect((await copyJobContext(job.id)).operator_correction).toBeUndefined();
 });
 it('releases a credit-refused reserve once and retries the same intent only after backoff, including concurrent callers',async()=>{
  await callCopyTool('reserve_operation',op('refused'));
  const refusal={...args(),operation_key:'refused',status:'failed',result:{provider_id_returned:false,provider_error:'Out of credits in the selected workspace.'}};
  const failed=await callCopyTool('finish_operation',refusal);
  expect(failed).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{credit_retry:true,reserve_released:true}});
  await callCopyTool('finish_operation',refusal);
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect(await callCopyTool('reserve_operation',op('refused'))).toMatchObject({submit_allowed:false,retry_after:failed.provider_checkpoint.retry_after});
  await baza().query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||jsonb_build_object('retry_after',now()-interval '1 minute') WHERE id=$1",[failed.id]);
  const retries=await Promise.all([callCopyTool('reserve_operation',op('refused')),callCopyTool('reserve_operation',op('refused'))]);
  expect(retries.filter(r=>r.submit_allowed)).toHaveLength(1);expect(retries.every(r=>r.id===failed.id)).toBe(true);
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
  await callCopyTool('finish_operation',{...args(),operation_key:'refused',status:'pending',provider_id:'real-job'});
  expect((await callCopyTool('reserve_operation',op('refused'))).submit_allowed).toBe(false);
 });
 it('never retries uncertain transport errors or an accepted job even if its later error mentions credits',async()=>{
  await callCopyTool('reserve_operation',op('unknown'));
  await callCopyTool('finish_operation',{...args(),operation_key:'unknown',status:'uncertain',result:{error:'transport timed out'}});
  expect((await callCopyTool('reserve_operation',op('unknown'))).submit_allowed).toBe(false);
  await callCopyTool('finish_operation',{...args(),operation_key:'unknown',status:'pending',provider_id:'accepted'});
  const result=await callCopyTool('finish_operation',{...args(),operation_key:'unknown',status:'uncertain',result:{error:'Out of credits'}});
  expect(result.status).toBe('uncertain');expect(result.provider_checkpoint.credit_retry).toBeUndefined();
 });
 it('records a gateway frame the panel never sent as not started and lets the same key go again at once',async()=>{
  // 503 z restartu środowiska w kontroli modeli — panel zapisał klatkę jako niepewną i sesja kopii stawała na niej job po jobie.
  const png=(color:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=32x32`,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
  const selected=await saveAsset(product,session.id,{bytes:png('blue'),name:'sku.png',mimeType:'image/png',kind:'source'});
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,{photo_ids:[selected.id],format:'9:16',reference_policy:SELECTED_SKU_POLICY,production_policy:REFERENCE_FIRST_POLICY,supplier:{selected_image_asset_id:selected.id}}]);
  const request={...args(),operation_key:'frame-outage',prompt:'Use this exact product in the reference ad scene.',aspect_ratio:'9:16'};
  const row=(key:string)=>baza().query('SELECT * FROM app_calls WHERE fingerprint=$1',[`copy:${job.id}:${key}`]).then(r=>r.rows[0]);
  const mock=vi.spyOn(imageProvider,'generateProviderImage').mockRejectedValueOnce(new Error('Środowisko wykonawcze nie potwierdziło modeli (HTTP 503 runtime_unavailable). Nie rozpoczęto generowania.'));
  try{
   await expect(callCopyTool('generate_reference_image',request)).rejects.toThrow('Nie rozpoczęto');
   const failed=await row('frame-outage');
   expect(failed).toMatchObject({status:'failed',provider_checkpoint:{reserve_released:true,retry_not_started:true}});expect(Number(failed.cost_usd)).toBe(0);
   mock.mockResolvedValueOnce({bytes:png('green'),mimeType:'image/png',model:imageProvider.PRODUCT_IMAGE_MODEL,usage:null});
   const frame=await callCopyTool('generate_reference_image',request);
   expect(frame.operation_id).toBe(failed.id);expect((await row('frame-outage')).status).toBe('complete');
   // Wysłane do generatora, a potem błąd — zostaje niepewne i nie idzie drugi raz.
   mock.mockImplementationOnce(async(...a:any[])=>{a[4]?.sending?.();throw new Error('reply lost');});
   await expect(callCopyTool('generate_reference_image',{...request,operation_key:'frame-sent'})).rejects.toThrow('reply lost');
   expect((await row('frame-sent')).status).toBe('uncertain');
   await expect(callCopyTool('generate_reference_image',{...request,operation_key:'frame-sent'})).rejects.toThrow('już istnieje');
   expect(mock).toHaveBeenCalledTimes(3);
  }finally{mock.mockRestore();}
 });
 it('does not release a paid provider reserve on an agent-sent panel_not_sent flag',async()=>{
  await callCopyTool('reserve_operation',op('spoof'));
  const result=await callCopyTool('finish_operation',{...args(),operation_key:'spoof',status:'uncertain',result:{error:'Nie rozpoczęto generowania.',panel_not_sent:true}});
  expect(result.status).toBe('uncertain');expect(result.provider_checkpoint.retry_not_started).toBeUndefined();
  expect((await callCopyTool('reserve_operation',op('spoof'))).submit_allowed).toBe(false);
 });
 it('blocks damaged Polish text before a reserve and flags a provider that received broken characters',async()=>{
  // Rezerwacja z „r?k?”; poprawna rezerwacja, a Higgsfield dostał „zwykĹ‚y” i wyrenderował bełkot.
  await expect(callCopyTool('reserve_operation',{...op('mojibake'),arguments:{text:'Brakuje powietrza i nagle zwykĹ‚y plan'}})).rejects.toThrow('uszkodzone polskie znaki');
  await expect(callCopyTool('reserve_operation',{...op('question'),arguments:{params:{prompt:'Odczyt pod r?k?.'}}})).rejects.toThrow('uszkodzone polskie znaki');
  expect((await baza().query("SELECT count(*)::int n FROM app_calls WHERE fingerprint=ANY($1)",[[`copy:${job.id}:mojibake`,`copy:${job.id}:question`]])).rows[0].n).toBe(0);
  expect(damagedText({text:'Masz dość? Dopompuj koło.',params:{image_url:'https://cdn.example/a.png?width=790'}})).toBeNull();
  await callCopyTool('reserve_operation',{...op('clean'),arguments:{text:'Brakuje powietrza i nagle zwykły plan. Masz dość?'}});
  const sent=await callCopyTool('finish_operation',{...args(),operation_key:'clean',status:'pending',provider_id:'hf-1',result:{generation:{params:{prompt:'Brakuje powietrza i nagle zwykĹ‚y plan'}}}});
  expect(sent.encoding_error).toMatch(/uszkodzonymi znakami \(„.*zwykĹ‚y/);
  expect((await baza().query("SELECT provider_checkpoint->>'text_encoding_error' e FROM app_calls WHERE fingerprint=$1",[`copy:${job.id}:clean`])).rows[0].e).toMatch(/zwykĹ‚y/);
  const ok=await callCopyTool('finish_operation',{...args(),operation_key:'clean',status:'complete',provider_id:'hf-1',cost_usd:1,result:{generation:{params:{prompt:'Brakuje powietrza i nagle zwykły plan'}}}});
  expect(ok.encoding_error).toBeUndefined();
 });
 it('releases a confirmed unstarted operation once and permits exactly one resubmission of the same intent',async()=>{
  const intent=op('confirmed-unstarted');
  const reserved=await callCopyTool('reserve_operation',intent);
  await callCopyTool('finish_operation',{...args(),operation_key:intent.operation_key,status:'uncertain',result:{error:'transport timed out'}});
  await baza().query("UPDATE app_calls SET created_at=now()-interval '3 hours' WHERE id=$1",[reserved.id]);
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  const confirmations=await Promise.allSettled([settleProviderNotStarted(session.id,reserved.id),settleProviderNotStarted(session.id,reserved.id)]);
  expect(confirmations.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const settled=(await baza().query('SELECT status,cost_usd,provider_checkpoint FROM app_calls WHERE id=$1',[reserved.id])).rows[0];
  expect(settled).toMatchObject({status:'failed',cost_usd:'0',provider_checkpoint:{retry_not_started:true,reserve_released:true}});
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await baza().query("SELECT id FROM app_calls WHERE session_id=$1 AND tool='controller'",[session.id])).rowCount).toBe(1);
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  const retries=await Promise.all([callCopyTool('reserve_operation',intent),callCopyTool('reserve_operation',intent)]);
  expect(retries.filter(r=>r.submit_allowed)).toHaveLength(1);
  expect(retries.every(r=>r.id===reserved.id)).toBe(true);
  expect(retries[0].provider_checkpoint.retry_not_started).toBeUndefined();
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
  await expect(callCopyTool('reserve_operation',{...intent,arguments:{text:'Other intent'}})).rejects.toThrow('innego zamiaru');
  // The confirmation covered the previous attempt only, never a new failure.
  await callCopyTool('finish_operation',{...args(),operation_key:intent.operation_key,status:'failed',cost_usd:0,result:{error:'Unclassified provider failure'}});
  expect((await callCopyTool('reserve_operation',intent)).submit_allowed).toBe(false);
 });
 it('cannot confirm an accepted provider job or an operation while the session is running',async()=>{
  const reserved=await callCopyTool('reserve_operation',op('accepted-before-confirmation'));
  await baza().query("UPDATE app_calls SET created_at=now()-interval '3 hours' WHERE id=$1",[reserved.id]);
  await expect(settleProviderNotStarted(session.id,reserved.id)).rejects.toThrow('nadal pracuje');
  await callCopyTool('finish_operation',{...args(),operation_key:'accepted-before-confirmation',status:'pending',provider_id:'real-accepted-job'});
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  await expect(settleProviderNotStarted(session.id,reserved.id)).rejects.toThrow('nie czeka już');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
 });
 it('checks balance without a model turn, resumes an old refused copy after refill, and leaves cancelled work stopped',async()=>{
  await callCopyTool('reserve_operation',op('waiting'));
  await callCopyTool('finish_operation',{...args(),operation_key:'waiting',status:'uncertain',result:{provider_error:'Out of credits',required_credits:20}});
  // Historical refused requests did not yet release their reserve or confirm zero cost.
  await baza().query("UPDATE app_calls SET cost_usd=NULL,provider_checkpoint='{}' WHERE session_id=$1 AND tool='copy_provider'",[session.id]);
  await baza().query('UPDATE app_sessions SET reserved_usd=2 WHERE id=$1',[session.id]);
  await baza().query("UPDATE app_sessions SET status='partial',provider_retry_at=now()-interval '1 minute',created_at=now()-interval '2 days',finished_at=now()-interval '2 days' WHERE id=$1",[session.id]);
  vi.stubEnv('STORE_MCP_URL','https://mcp.test');vi.stubEnv('STORE_MCP_TOKEN','test');
  let credits=0.39;const calls:any[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const request=JSON.parse(init.body);calls.push(request);return Response.json({jsonrpc:'2.0',id:request.id,result:request.method==='tools/call'?{structuredContent:{status:'completed',result:{credits}}}:{}});}));
  await resumeCopyCredits();expect((await baza().query('SELECT status FROM app_sessions WHERE id=$1',[session.id])).rows[0].status).toBe('partial');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  credits=909;await baza().query("UPDATE app_sessions SET provider_retry_at=now()-interval '1 minute' WHERE id=$1",[session.id]);await resumeCopyCredits();expect((await baza().query('SELECT status,provider_retry_at FROM app_sessions WHERE id=$1',[session.id])).rows[0]).toMatchObject({status:'queued',provider_retry_at:null});
  expect(calls.filter(c=>c.method==='tools/call').every(c=>c.params.arguments.code.includes('balance({})'))).toBe(true);
  await baza().query("UPDATE app_sessions SET status='cancelled',provider_retry_at=now()-interval '1 minute' WHERE id=$1",[session.id]);
  const count=calls.length;await resumeCopyCredits();expect(calls.length).toBe(count);
 });
 it('does not revive a copy cancelled while its balance check is in flight',async()=>{
  await baza().query("UPDATE app_sessions SET status='partial',provider_retry_at=now()-interval '1 minute' WHERE id=$1",[session.id]);
  vi.stubEnv('STORE_MCP_URL','https://mcp.test');vi.stubEnv('STORE_MCP_TOKEN','test');
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{
   const request=JSON.parse(init.body);
   if(request.method==='tools/call')await cancelSession(session.id);
   return Response.json({jsonrpc:'2.0',id:request.id,result:request.method==='tools/call'?{structuredContent:{status:'completed',result:{credits:909}}}:{}});
  }));
  await resumeCopyCredits();expect((await baza().query('SELECT status FROM app_sessions WHERE id=$1',[session.id])).rows[0].status).toBe('cancelled');
 });
 it('preserves the rejected MP4 and reuses only completed receipts from its own revision family',async()=>{
  await expect(createCopyRevision(job.id)).rejects.toThrow('Poprawka wymaga');
  const output=await saveAsset(product,session.id,{bytes:'old-film-fixture',name:'old.mp4',mimeType:'video/mp4',kind:'generated',metadata:{full_video_review:{sha256:'a'.repeat(64),publication_ready:false,product_match:false,brand_match:true,scenario_match:true,issues:['Duplikat rękawicy w 3 s']}}});
  await baza().query("UPDATE ad_copy_jobs SET status='reviewed',output_asset_id=$2,manifest=$3 WHERE id=$1",[job.id,output.id,{sha256:'a'.repeat(64)}]);
  await callCopyTool('reserve_operation',op('old-voice'));
  await callCopyTool('finish_operation',{...args(),operation_key:'old-voice',status:'complete',provider_id:'paid-v4'});
  const [revision,same]=await Promise.all([createCopyRevision(job.id),createCopyRevision(job.id)]);
  expect(same.id).toBe(revision.id);expect(revision).toMatchObject({revision:1,parent_job_id:job.id,output_asset_id:null,manifest:null});
  expect((await copyJobFamily(revision.id)).map(j=>j.id)).toEqual([revision.id,job.id]);
  const context=await copyJobContext(revision.id);
  expect(context.operations).toHaveLength(1);expect(context.operations[0]).toMatchObject({inherited:true,submit_allowed:false,provider_checkpoint:{provider_id:'paid-v4'}});
  expect(context.previous_final.asset_id).toBe(output.id);
  expect(context.correction.review.issues).toContain('Duplikat rękawicy w 3 s');
  const req=new Request('https://app.test?capability='+copyCapability(revision.id));
  expect((await copyFile(req,revision.id,output.id)).status).toBe(200);
  expect((await copyFile(req,revision.id,'00000000-0000-4000-8000-000000000001')).status).toBe(403);
  const original=(await baza().query('SELECT output_asset_id,manifest FROM ad_copy_jobs WHERE id=$1',[job.id])).rows[0];
  expect(original).toEqual({output_asset_id:output.id,manifest:{sha256:'a'.repeat(64)}});
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
  await expect(createCopyRevision(revision.id)).rejects.toThrow('pierwszej wersji');
 });
 it('does not expose a parent job from another source or session through a correction capability',async()=>{
  const other=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context) VALUES($1,'other',$2,'{}','{}') RETURNING *",[session.id,job.source_asset_id])).rows[0];
  const revision=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,revision,parent_job_id) VALUES($1,'123',$2,'{}','{}',1,$3) RETURNING *",[session.id,job.source_asset_id,other.id])).rows[0];
  expect((await copyJobFamily(revision.id)).map(j=>j.id)).toEqual([revision.id]);
 });
 it('serializes concurrent reservations and makes restart read existing intent without submitting twice',async()=>{
  const r=await Promise.all([callCopyTool('reserve_operation',op('voice')),callCopyTool('reserve_operation',op('voice'))]);expect(r.filter(x=>x.submit_allowed)).toHaveLength(1);
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
  await expect(callCopyTool('reserve_operation',{...op('voice'),arguments:{text:'Inny'}})).rejects.toThrow('innego zamiaru');
  await expect(callCopyTool('reserve_operation',op('voice2'))).rejects.toThrow('bez uchwytu');
  const pending=await callCopyTool('finish_operation',{...args(),operation_key:'voice',status:'pending',provider_id:'real-audio-1'});expect(recoverablePaidCall(pending)).toBe(true);
  await expect(callCopyTool('finish_operation',{...args(),operation_key:'voice',status:'complete',provider_id:'different'})).rejects.toThrow('zmienić');
  await callCopyTool('finish_operation',{...args(),operation_key:'voice',status:'complete'});
  await callCopyTool('finish_operation',{...args(),operation_key:'voice',status:'complete',cost_usd:0});
  const s=(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[session.id])).rows[0];expect(s.unknown_cost).toBe(true);expect(Number(s.generation_usd)).toBe(0);
  expect((await baza().query("SELECT cost_usd FROM app_calls WHERE session_id=$1 AND tool='copy_provider'",[session.id])).rows[0].cost_usd).toBeNull();
 });
 it('exposes the exact blocker from another ad without admitting its media into this manifest',async()=>{
  await callCopyTool('reserve_operation',op('unresolved-other-ad'));
  await callCopyTool('finish_operation',{...args(),operation_key:'unresolved-other-ad',status:'uncertain',result:{error:'transport lost'}});
  const other=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context) VALUES($1,'other',$2,'{}','{\"photo_ids\":[]}') RETURNING *",[session.id,job.source_asset_id])).rows[0];
  const ctx=await copyJobContext(other.id);expect(ctx.operations).toEqual([]);expect(ctx.session_blockers).toHaveLength(1);
  const blocker=ctx.session_blockers[0];expect(blocker).toMatchObject({job_id:job.id,operation_key:'unresolved-other-ad',submit_allowed:false,recovery:{job_id:job.id,capability:copyCapability(job.id)}});
  await expect(callCopyTool('reserve_operation',{...op('next'),job_id:other.id,capability:copyCapability(other.id)})).rejects.toThrow(/bez uchwytu/);
  await callCopyTool('finish_operation',{job_id:blocker.recovery.job_id,capability:blocker.recovery.capability,operation_key:blocker.operation_key,status:'complete',provider_id:'recovered-original',cost_usd:1});
  expect((await copyJobContext(other.id)).session_blockers).toEqual([]);expect((await copyJobContext(other.id)).operations).toEqual([]);
 });
 it('collects a completed analysis after its agent stopped, retaining unknown cost and submitting nothing',async()=>{
  const id=randomUUID();await callCopyTool('reserve_operation',{...op('analysis'),kind:'analysis',provider:'higgsfield',model:'video_analysis',tool:'video_analysis_create',arguments:{video_input_id:'source'}});
  await callCopyTool('finish_operation',{...args(),operation_key:'analysis',status:'pending',provider_id:id});
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  vi.stubEnv('STORE_MCP_URL','https://mcp.test');vi.stubEnv('STORE_MCP_TOKEN','test');const calls:any[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const b=JSON.parse(init.body);calls.push(b);return Response.json({jsonrpc:'2.0',id:b.id,result:b.method==='tools/call'?{structuredContent:{status:'completed',result:{result:{id,status:'completed',scenes:[{start:0,end:2}]}}}}:{}});}));
  await collectCopyAnalyses();
  const row=(await baza().query("SELECT status,cost_usd,result FROM app_calls WHERE session_id=$1 AND tool='copy_provider'",[session.id])).rows[0];
  expect(row).toMatchObject({status:'complete',cost_usd:null,result:{id,status:'completed',receipt_recovered:true}});
  const sessionState=(await baza().query('SELECT status,unknown_cost,generation_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0];
  expect(sessionState).toMatchObject({status:'partial',unknown_cost:true});expect(Number(sessionState.generation_usd)).toBe(0);
  expect(calls.filter(c=>c.method==='tools/call').every(c=>c.params.arguments.code.includes('video_analysis_status'))).toBe(true);
  const n=calls.length;await collectCopyAnalyses();expect(calls).toHaveLength(n);
 });
 it('does not guess outcomes without an ID or use a receipt from a different analysis',async()=>{
  const id=randomUUID();await callCopyTool('reserve_operation',{...op('analysis'),kind:'analysis',provider:'higgsfield',model:'video_analysis',tool:'video_analysis_create',arguments:{video_input_id:'source'}});
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[session.id]);
  vi.stubEnv('STORE_MCP_URL','https://mcp.test');vi.stubEnv('STORE_MCP_TOKEN','test');const fetched=vi.fn(async(_url:any,init:any)=>{const b=JSON.parse(init.body);return Response.json({jsonrpc:'2.0',id:b.id,result:b.method==='tools/call'?{structuredContent:{status:'completed',result:{result:{id:randomUUID(),status:'completed',scenes:[{}]}}}}:{}});});vi.stubGlobal('fetch',fetched);
  await collectCopyAnalyses();expect(fetched).not.toHaveBeenCalled();
  await callCopyTool('finish_operation',{...args(),operation_key:'analysis',status:'pending',provider_id:id});await collectCopyAnalyses();
  expect((await baza().query("SELECT status FROM app_calls WHERE session_id=$1 AND tool='copy_provider'",[session.id])).rows[0].status).toBe('reserved');
 });
 it.each(['queued','interrupted','cancelled'])('collects existing provider receipts during %s without permitting another generation',async status=>{
  await callCopyTool('reserve_operation',op('voice'));
  await baza().query('UPDATE app_sessions SET status=$2 WHERE id=$1',[session.id,status]);
  const pending=await callCopyTool('finish_operation',{...args(),operation_key:'voice',status:'pending',provider_id:'accepted-before-restart'});
  expect(pending.provider_checkpoint.provider_id).toBe('accepted-before-restart');
  expect(recoverablePaidCall(pending)).toBe(true);
  await expect(callCopyTool('reserve_operation',op('next'))).rejects.toThrow('Sesja nie jest aktywna');
  const done=await callCopyTool('finish_operation',{...args(),operation_key:'voice',status:'complete',cost_usd:1.2});
  expect(done.status).toBe('complete');
  expect(Number((await baza().query('SELECT generation_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].generation_usd)).toBe(1.2);
 });
 // Sesja przestawiona do kolejki pasa kopii, której agent dalej pracuje w środowisku, nie może dostawać „Sesja nie jest aktywna” przy rezerwacji.
 it('lets the agent of an unfinished environment run keep reserving while the panel does not hold the session',async()=>{
  const step=async(o:{status?:string;stepKey?:string;checkpoint?:any}={})=>(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,reserved_usd,status,provider_checkpoint) VALUES($1,'copy_video_step',$2,$3,true,1.5,$4,$5) RETURNING id",
   [session.id,randomUUID(),{step:o.stepKey??job.id,session:session.id},o.status??'reserved',o.checkpoint??{runtime:'srodowisko',sesja:'work:live',przebieg:'work:run',submission_key:'research-x'}])).rows[0].id;
  const set=(status:string,deadline="now()+interval '1 hour'")=>baza().query(`UPDATE app_sessions SET status=$2,deadline_at=${deadline},worker_id=NULL,lease_until=NULL WHERE id=$1`,[session.id,status]);
  const refused='Sesja nie jest aktywna. Poczekaj na wznowienie; nie wysłano generacji.';
  await baza().query('UPDATE app_sessions SET budget_usd=40 WHERE id=$1',[session.id]);
  // Bez zapisanego przebiegu (albo z przebiegiem innego zlecenia) sesja w kolejce dalej nic nie zleca.
  await set('queued');await expect(callCopyTool('reserve_operation',op('none'))).rejects.toThrow(refused);
  await step({stepKey:randomUUID()});await expect(callCopyTool('reserve_operation',op('other-job'))).rejects.toThrow(refused);
  // Przebieg bez uchwytu sesji środowiska (zlecenie nieprzyjęte albo dawna bramka) nie dowodzi, że agent pracuje.
  const noHandle=await step({checkpoint:{runtime:'srodowisko',submission_key:'research-y'}});
  await expect(callCopyTool('reserve_operation',op('no-handle'))).rejects.toThrow(refused);
  await baza().query("UPDATE app_calls SET status='abandoned' WHERE id=$1",[noHandle]);
  // Trwający przebieg tego zlecenia: rezerwacja i odbiór idą dalej — w kolejce i po przerwaniu, także w turze samooceny.
  const live=await step();
  for(const status of ['queued','interrupted']){
   await set(status);
   const r=await callCopyTool('reserve_operation',op(`live-${status}`));expect(r.submit_allowed).toBe(true);
   expect((await callCopyTool('finish_operation',{...args(),operation_key:`live-${status}`,status:'complete',provider_id:`p-${status}`,cost_usd:0.5})).status).toBe('complete');
  }
  await baza().query("UPDATE app_calls SET arguments=$2 WHERE id=$1",[live,{step:`${job.id}-samoocena`,session:session.id}]);
  expect((await callCopyTool('reserve_operation',op('self-review'))).submit_allowed).toBe(true);
  await callCopyTool('finish_operation',{...args(),operation_key:'self-review',status:'complete',provider_id:'p-self',cost_usd:0});
  // Ale nigdy po terminie ani z sesji zatrzymanej, nawet z nieodebranym przebiegiem.
  await set('queued',"now()-interval '1 minute'");await expect(callCopyTool('reserve_operation',op('late'))).rejects.toThrow('Sesja nie jest aktywna');
  for(const status of ['cancelled','partial','completed','failed']){await set(status);await expect(callCopyTool('reserve_operation',op(`stopped-${status}`))).rejects.toThrow('Sesja nie jest aktywna');}
  // Odebrany albo niepewny przebieg już nie pracuje.
  for(const status of ['complete','failed','abandoned','uncertain']){
   await baza().query('UPDATE app_calls SET status=$2 WHERE id=$1',[live,status]);await set('queued');
   await expect(callCopyTool('reserve_operation',op(`after-${status}`))).rejects.toThrow(refused);
  }
  // Nic z odmówionych prób nie trafiło do dziennika ani do rezerw sesji.
  const ops=(await baza().query("SELECT fingerprint FROM app_calls WHERE session_id=$1 AND tool='copy_provider' ORDER BY created_at",[session.id])).rows.map((r:any)=>r.fingerprint.split(':').pop());
  expect(ops).toEqual(['live-queued','live-interrupted','self-review']);
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(6);
 });
 it('enforces v4 and budget, keeps unknown submissions blocked and scopes input access',async()=>{
  await expect(callCopyTool('reserve_operation',{...op('bad'),model:'eleven_v3'})).rejects.toThrow('v4');
  await callCopyTool('reserve_operation',op('one'));await callCopyTool('finish_operation',{...args(),operation_key:'one',status:'pending',provider_id:'a1'});
  await expect(callCopyTool('reserve_operation',{...op('two'),reserved_usd:4})).rejects.toThrow('limit');
  await callCopyTool('finish_operation',{...args(),operation_key:'one',status:'uncertain'});
  await expect(callCopyTool('reserve_operation',op('next'))).rejects.toThrow('bez uchwytu');
  await expect(callCopyTool('get_context',{...args(),capability:copyCapability(randomUUID())})).rejects.toThrow('dostępu');
  const u=`http://local/api/ad-copy/${job.id}/input/${randomUUID()}?capability=${args().capability}`;expect((await copyFile(new Request(u),job.id,randomUUID())).status).toBe(403);
 });
 it('refuses paid speech until its exact request has passed the conversational-script review',async()=>{
  await baza().query("UPDATE ad_copy_jobs SET context=context||$2::jsonb WHERE id=$1",[job.id,JSON.stringify({speech_policy:REELS_SPEECH_POLICY})]);
  const text='O, zobacz, ile się tu zebrało.';
  const request={...op('reels-voice'),arguments:{params:{model_id:'eleven_v4',prompt:text},script_review:{text,conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,reason:'Krótka reakcja narratora na sierść widoczną po jednym przetarciu.'}}};
  await expect(callCopyTool('reserve_operation',op('missing-review'))).rejects.toThrow();
  await expect(callCopyTool('reserve_operation',{...request,arguments:{...request.arguments,params:{...request.arguments.params,prompt:'Sprawdź ofertę naszej marki.'}}})).rejects.toThrow('dokładnej wypowiedzi');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await callCopyTool('reserve_operation',request)).submit_allowed).toBe(true);
  await callCopyTool('finish_operation',{...args(),operation_key:'reels-voice',status:'complete',provider_id:'reels-v4'});
  expect((await callCopyTool('reserve_operation',request)).submit_allowed).toBe(false);
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
 });
 it('persists expressive v4 directions separately from Polish words and does not charge a rejected or duplicate request',async()=>{
  await baza().query('UPDATE ad_copy_jobs SET context=context||$2::jsonb WHERE id=$1',[job.id,{audio_render_policy:PHONE_AUDIO_POLICY}]);
  const text='To już? Można sprawdzić.';
  const request={...op('expressive-voice'),arguments:{params:{model_id:'eleven_v4',voice_id:'real-voice',prompt:'[curious] '+text},script_review:{text,conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,reason:'Pytanie i reakcja wynikają z sytuacji obejrzanej w całym źródle.'},performance:{source_delivery:'Ciekawość w pytaniu, potem naturalna krótka odpowiedź.',delivery:'Bliski głos do telefonu, bez akcentowania każdego słowa.',tags:[{tag:'[curious]',reason:'Ciekawość w pytaniu, bez reklamowej deklamacji.'}]}}};
  await expect(callCopyTool('reserve_operation',{...request,arguments:{...request.arguments,params:{...request.arguments.params,prompt:'[curious] Inna wypowiedź.'}}})).rejects.toThrow('dokładnej wypowiedzi');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await callCopyTool('reserve_operation',request)).submit_allowed).toBe(true);
  await callCopyTool('finish_operation',{...args(),operation_key:'expressive-voice',status:'complete',provider_id:'expressive-real'});
  expect((await callCopyTool('reserve_operation',request)).submit_allowed).toBe(false);
  const c=await copyJobContext(job.id);
  expect(c.operations[0].arguments.arguments).toEqual(request.arguments);
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(2);
 });
 it('reserves ambient with its exact model and recovers the same paid receipt without charging twice',async()=>{
  const ambient={...op('room-tone'),kind:'sfx',model:'eleven_text_to_sound_v2',tool:'creative_run_flow_nodes',arguments:{prompt:'Quiet room, no voices',duration_seconds:12,prompt_influence:0.3,loop:true},reserved_usd:0.5};
  await expect(callCopyTool('reserve_operation',{...ambient,model:'eleven_v4'})).rejects.toThrow('Sound Effects');
  const r=await callCopyTool('reserve_operation',ambient);expect(r.submit_allowed).toBe(true);
  await callCopyTool('finish_operation',{...args(),operation_key:'room-tone',status:'complete',provider_id:'real-sfx'});
  expect((await callCopyTool('reserve_operation',ambient)).submit_allowed).toBe(false);
  const c=await copyJobContext(job.id);expect(c.operations[0]).toMatchObject({status:'complete',arguments:{kind:'sfx',model:'eleven_text_to_sound_v2'},provider_checkpoint:{provider_id:'real-sfx'}});
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0.5);
 });
 it('rejects another video model, costly settings and dropped or unwired gallery photos before reserving money',async()=>{
  const photos=[randomUUID(),randomUUID(),randomUUID()];
  const context={photo_ids:photos,format:'9:16',video_policy:COPY_VIDEO_POLICY,reference_policy:'all-aliexpress-v1'};
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,context]);
  const references=photos.map((asset_id,i)=>({asset_id,media_id:`import-${i}`}));
  const args={...op('seedance'),kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:{params:{...COPY_VIDEO_POLICY,medias:references.map(r=>({value:r.media_id,role:'image_references'}))},product_references:references}};
  await expect(callCopyTool('reserve_operation',{...args,model:'kling3_0'})).rejects.toThrow('Seedance');
  await expect(callCopyTool('reserve_operation',{...args,arguments:{...args.arguments,params:{...args.arguments.params,resolution:'1080p'}}})).rejects.toThrow('720p');
  await expect(callCopyTool('reserve_operation',{...args,arguments:{...args.arguments,product_references:references.slice(0,2)}})).rejects.toThrow('wszystkie zdjęcia');
  await expect(callCopyTool('reserve_operation',{...args,arguments:{...args.arguments,params:{...args.arguments.params,medias:[]}}})).rejects.toThrow('podłączone');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  expect((await callCopyTool('reserve_operation',args)).submit_allowed).toBe(true);
 });
 it('new SKU policy rejects mixed variants before a reserve and uses the inspected selected subset',async()=>{
  const [selected,back,other]=[randomUUID(),randomUUID(),randomUUID()];
  const ctx={photo_ids:[selected,back,other],format:'4:5',video_policy:COPY_VIDEO_POLICY,reference_policy:SELECTED_SKU_POLICY,supplier:{selected_image_asset_id:selected,assets:[{id:other,metadata:{other_variant_only:true}}]}};
  await baza().query('UPDATE ad_copy_jobs SET context=$2 WHERE id=$1',[job.id,ctx]);
  const review=[{asset_id:selected,role:'selected',evidence:'Definitywne zdjęcie, jedna sonda VX-30'},{asset_id:back,role:'compatible',evidence:'Zgodna tylna strona tej samej bazy'},{asset_id:other,role:'other_variant',evidence:'Drugi wariant BF-40 z dwiema sondami'}];
  const refs=[{asset_id:selected,media_id:'selected-import'}];
  const image={...op('scene-frame'),kind:'image',provider:'higgsfield',model:'gpt_image_2_5',tool:'generate_image',reserved_usd:.5,arguments:{reference_review:review,product_references:refs,params:{medias:[{value:'selected-import',role:'image_references'}]}}};
  const mixed={...image,arguments:{...image.arguments,product_references:[...refs,{asset_id:other,media_id:'bad-import'}],params:{medias:[...image.arguments.params.medias,{value:'bad-import',role:'image_references'}]}}};
  await expect(callCopyTool('reserve_operation',mixed)).rejects.toThrow('wyłącznie wybrany SKU');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(0);
  const frame=await callCopyTool('reserve_operation',image);
  await callCopyTool('finish_operation',{...args(),operation_key:'scene-frame',status:'complete',provider_id:'real-start-frame'});
  const video={...op('single-shot'),kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:{reference_review:review,product_references:refs,shot:{id:'demo',source_start:0,source_end:3.7,action:'Jedna sonda leży obok wąskiej bazy',framing:'3:4 z zapasem do kadrowania finalu 4:5'},start_frame:{operation_id:frame.id,media_id:'real-start-frame',product_matches:true,evidence:'Obejrzano klatkę: jedna sonda, prawidłowa obudowa VX-30'},params:{...COPY_VIDEO_POLICY,duration:4,aspect_ratio:'3:4',medias:[...image.arguments.params.medias,{value:'real-start-frame',role:'start_image'}]}}};
  await expect(callCopyTool('reserve_operation',{...video,arguments:{...video.arguments,params:{...video.arguments.params,duration:30}}})).rejects.toThrow('4–8');
  await expect(callCopyTool('reserve_operation',{...video,arguments:{...video.arguments,start_frame:{...video.arguments.start_frame,operation_id:randomUUID()}}})).rejects.toThrow('ukończonego obrazu');
  expect(Number((await baza().query('SELECT reserved_usd FROM app_sessions WHERE id=$1',[session.id])).rows[0].reserved_usd)).toBe(.5);
  const accepted=await callCopyTool('reserve_operation',video);expect(accepted.submit_allowed).toBe(true);
  expect((await callCopyTool('reserve_operation',video)).submit_allowed).toBe(false);
  const actual=await copyJobContext(job.id);expect(actual.photos).toHaveLength(3);
  expect(actual.generation_reference_contract).toMatchObject({selected_asset_id:selected,max_shot_seconds:8,final_aspect_ratio:'4:5'});
  expect(actual.manifest_example.scenes[0].product_reference_asset_ids).toEqual([selected]);
 });
 it('does not mark budget-exhausted or blocked copies complete',async()=>{
  const result=await validateResult(session,{summary:'Zapisano częściową pracę',creative_flow:'copy_v1',creatives:[],missing_requirements:['Wymagany lip-sync nie zakończony']});expect(result.status).toBe('partial');expect(result.result.missing_requirements).toContain('Wymagany lip-sync nie zakończony');
 });
});
