// Kopie filmów stały na „Blokadzie
// zgodności SKU” we wszystkich krajach, bo get_context dawał agentowi jedno definitywne zdjęcie SKU, a złącze i sterownik pokazuje
// dopiero galeria oferty. Atrapa środowiska odtwarza agenta; dziennik operacji i walidacja rezerwacji są prawdziwe.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun} from './test-fixtures/srodowisko';
import {getSession,recoverStale,stopWorker,workerTick} from './workflow';
import {saveAsset} from './assets';
import {copyCapability} from './copy-video';
import {callCopyTool} from './copy-video-api';
import {SKU_GALLERY_POLICY} from './copy-video-direct';
import {snapshotMarket} from './markets';

const enabled=!!process.env.TEST_DATABASE_URL;
const A='internet-70000000000000000000',B='internet-40000000000000000000';
const SKU_A='Blokada zgodności SKU: źródło 4,000–5,500 s pokazuje przycisk zasilania, a 5,500–7,000 s ładowarkę na kablu. Wybrane zdjęcie niebieskiego SKU nie pokazuje tych elementów. Brak danych do wiernego odtworzenia tych dwóch scen bez wymyślenia elementów produktu; poproszono operatora o potwierdzenie.';
const TEXT_B='Seedance job 0000aaaa: napis w filmie niezgodny ze scenariuszem. Ponowna rezerwacja tego samego klucza: status complete, submit_allowed=false.';
const QA={source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true};
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const png=(source:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',source,'-frames:v','1','-f','image2pipe','-vcodec','png','-']);
const jobOf=(prompt:string)=>/"job_id":"([0-9a-f-]{36})"/.exec(prompt)![1];

describe.skipIf(!enabled)('kopie filmu z całą galerią oferty AliExpress',()=>{
 let fake:FakeSrodowisko;let dir:string;let source:Buffer;let film:Buffer;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='copy-gallery-test-secret-000000000000';
  dir=await mkdtemp(path.join(os.tmpdir(),'copy-gallery-'));process.env.ASSET_DIR=dir;await initDb();fake=await fakeSrodowisko();
  const clip=async(color:string)=>{const file=path.join(dir,`${randomUUID()}.mp4`);execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=360x640:d=1`,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);const bytes=await readFile(file);await rm(file);return bytes;};
  source=await clip('gray');film=await clip('purple');});
 beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ad_copy_jobs,ai_product_search_results,ai_product_search_sessions CASCADE');
  fake.calls.length=0;fake.sessions.clear();fake.runs.clear();fake.failures.length=0;fake.autopilot(null);
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true}],models:{ids:['gpt-6.1-sol']}});
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(async()=>{stopWorker();await fake.close();await closeDb();await rm(dir,{recursive:true,force:true});});

 const settle=async(id:string)=>{for(let i=0;i<2400;i++){const s=await getSession(id);if(!['queued','running'].includes(s.status))return s;await new Promise(r=>setTimeout(r,50));}throw new Error('Etap nie zakończył się w czasie testu.');};
 const jobsOf=async(id:string)=>Object.fromEntries((await baza().query('SELECT * FROM ad_copy_jobs WHERE session_id=$1',[id])).rows.map((j:any)=>[j.source_ad_id,j]));
 const session=async(id:string)=>(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[id])).rows[0];
 const turnsOf=async(id:string,job:string)=>(await baza().query("SELECT status,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=$2 ORDER BY created_at",[id,job])).rows;

 /** Sesja kopii kraju: 2 reklamy wideo, definitywne zdjęcie żółtego SKU, infografika sterownika i zdjęcie innego koloru w galerii. */
 async function robe(){
  const search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings,message,finished_at) VALUES($1,$2,'complete',5,'test','{}','test',now())",[search,randomUUID()]);
  const productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,-nextval('manual_product_seq'),'Szlafrok','Szlafrok',$2,$2,'https://robe.test/p','',NULL,'Silkenstory','{}','chłód','test','','') RETURNING id`,[search,`manual:${randomUUID()}`])).rows[0].id;
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd,max_steps,deadline_at,market_id) VALUES($1,$2,'creatives','test','test','{}','queued',40,500,now()+interval '3 hours','hu-HU') RETURNING *",[randomUUID(),productId])).rows[0];
  const save=(name:string,bytes:Buffer|string,kind:'source'|'generated'='source',mimeType='image/png',metadata:any={})=>saveAsset(productId,s.id,{bytes,name,mimeType,kind,metadata});
  const sku=(await save('aliexpress-1.png',png('color=c=yellow:s=240x240,noise=alls=60:allf=t'))).id;
  const controller=(await save('aliexpress-12.png',png('testsrc=s=480x480'))).id;
  const pink=(await save('aliexpress-8.png',png('color=c=pink:s=240x240,noise=alls=60:allf=t'))).id;
  const logo=(await save('logo.png',png('color=c=white:s=512x512'),'generated','image/png',{purpose:'logo'})).id;
  const sources:Record<string,string>={};for(const id of [A,B])sources[id]=(await save(`zrodlo-${id}.mp4`,Buffer.concat([source,Buffer.from(id)]),'source','video/mp4')).id;
  const ad=(id:string)=>({id,media_type:'video',media_asset_ids:[sources[id]],format:'9:16'});
  const assets=[sku,controller,pink].map(id=>({id,metadata:{depicted_sku_ids:[],other_variant_only:false}}));
  const input={market:snapshotMarket('hu-HU','global-default'),product:{id:productId,name:'Szlafrok',problem:'chłód'},previous:{brand:{name:'Silkenstory',tone:'ciepły',palette:{primary:'#334455',accent:'#E8B04A'},logo_asset_id:logo},
   research:{key_facts:{audience:'kobiety 30+'}},supplier:{selected_product:{ready:true,selected_image_asset_id:sku,assets,variant:{label:'style-01 / One Size'}}},ads:{ads:[A,B].map(ad)}},
   options:{creative_flow:'copy_v1',agent_flow:'session_v1',copy_ad_ids:[A,B]}};
  await baza().query('UPDATE app_sessions SET input=$2 WHERE id=$1',[s.id,input]);
  return {s,productId,sku,controller,pink};
 }

 /** Kod sprzed galerii: agent widzi jedno zdjęcie; A blokuje na złączu i sterowniku po jednym opłaconym obrazie, B na napisie. */
 async function blockedOn0411(){
  const r=await robe();
  fake.autopilot(run=>{run.state='running';void (async()=>{const job=jobOf(run.prompt);const a={job_id:job,capability:copyCapability(job)};
   const ctx=await callCopyTool('get_context',a);
   if(ctx.manifest_example.source_ad_id===A){
    await callCopyTool('reserve_operation',{...a,operation_key:'portrait',kind:'image',provider:'higgsfield',model:'gpt_image_2_5',tool:'generate_image',arguments:{product_references:[{asset_id:r.sku,media_id:'hf-sku'}],params:{medias:[{role:'image_references',value:'hf-sku'}]}},reserved_usd:0.09});
    await callCopyTool('finish_operation',{...a,operation_key:'portrait',status:'complete',provider_id:'hf-portrait-1',cost_usd:0.09,result:{url:'https://cdn.test/portrait.png'}});
   }
   await callCopyTool('report_blocker',{...a,reason:ctx.manifest_example.source_ad_id===A?SKU_A:TEXT_B});
   fake.finish(run.run_id,{state:'succeeded',result:'publication_ready=false'});})().catch(e=>fake.finish(run.run_id,{state:'failed',error:{code:'test_agent',message:String(e)}}));});
  await workerTick();expect((await settle(r.s.id)).status).toBe('partial');fake.autopilot(null);
  // Stan zapisany przez kod sprzed galerii: zlecenia bez evidence_policy, ocena „Zdjęcia wybranego wariantu…”, koniec 3 dni temu (poza dobą auto-recovery).
  await baza().query("UPDATE ad_copy_jobs SET context=context-'evidence_policy' WHERE session_id=$1",[r.s.id]);
  await baza().query("UPDATE app_sessions SET finished_at=now()-interval '3 days',updated_at=now()-interval '3 days',auto_recovery=jsonb_build_object('for',(now()-interval '3 days')::text,'klasa','permanent','ocena',2,'komunikat','Zdjęcia wybranego wariantu nie pokazują elementów') WHERE id=$1",[r.s.id]);
  const jobs=await jobsOf(r.s.id);expect(jobs[A]).toMatchObject({status:'blocked',blocker:SKU_A});expect(jobs[B]).toMatchObject({status:'blocked',blocker:TEXT_B});
  fake.calls.length=0;
  return {...r,jobs};
 }

 /** Agent po wdrożeniu: ogląda galerię, próbuje podłączyć zdjęcie galerii do generatora (odmowa), opłaconego portretu nie zleca drugi raz,
  *  sterownik pokazuje z galerii, a scenę złącza (brak w galerii) zmienia i zapisuje w scene_adaptations. */
 function galleryAgent(r:Awaited<ReturnType<typeof robe>>){
  const prompts:Record<string,string[]>={};const seen:any[]=[];const errors:unknown[]=[];
  fake.autopilot(run=>{run.state='running';void (async()=>{const job=jobOf(run.prompt);(prompts[job]??=[]).push(run.prompt);const a={job_id:job,capability:copyCapability(job)};
   try{
    const ctx=await callCopyTool('get_context',a);seen.push(ctx);
    const example=ctx.generation_reference_contract.request_example;
    const gallery={...example,product_references:[{asset_id:r.controller,media_id:'hf-controller'}],start_frame:{operation_id:'x',asset_id:'x',media_id:'hf-frame',role:'frame',product_matches:true,evidence:'Klatka startowa naszej osoby w naszym wnętrzu'},shot:{id:'s1',source_start:0,source_end:1},params:{...example.params,duration:4,aspect_ratio:'9:16',medias:[{role:'image_references',value:'hf-controller'},{role:'start_image',value:'hf-frame'}]}};
    await expect(callCopyTool('reserve_operation',{...a,operation_key:'s1',kind:'video',provider:'higgsfield',model:'seedance_2_5',tool:'generate_video',arguments:gallery,reserved_usd:2})).rejects.toThrow('Użyj jednego głównego zdjęcia wybranego SKU.');
    expect(await callCopyTool('reserve_operation',{...a,operation_key:'portrait',kind:'image',provider:'higgsfield',model:'gpt_image_2_5',tool:'generate_image',arguments:{product_references:[{asset_id:r.sku,media_id:'hf-sku'}],params:{medias:[{role:'image_references',value:'hf-sku'}]}},reserved_usd:0.09})).toMatchObject({submit_allowed:false});
    const out=await saveAsset(r.productId,r.s.id,{bytes:film,name:`kopia-${job}.mp4`,mimeType:'video/mp4',kind:'generated',metadata:{}});
    await baza().query("UPDATE ad_copy_jobs SET manifest=$2,output_asset_id=$3,status='produced' WHERE id=$1",[job,{version:1,kind:'wideo',source_ad_id:A,file:'reklama.mp4',sha256:sha(film),title:'Szlafrok',copy_pl:'Ciepło.',analysis_markdown:'Zmienione sceny: złącze → kaptur',aspect_ratio:'9:16',width:360,height:640,source_duration_s:1,duration_s:1,image_job:null,
     scenes:[{start:0,end:1,source_description:'Sterownik',source_speech:'',speech:'',visual:'Biały sterownik z galerii',on_screen_text:'',speaking_face:false}],scene_adaptations:[{start:0,end:0.5,source_element:'Złącze konkurenta',shown_instead:'Kaptur z definitywnego zdjęcia'}],qa:QA},out.id]);
    fake.finish(run.run_id,{state:'succeeded',result:JSON.stringify({job_id:job,finished:true,sha256:sha(film),full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:true,brand_match:true,scenario_match:true,look_distinct:true,publication_ready:true,issues:[],evidence:'Cały oryginał i cały final obejrzane, 0-1 s.'})});
   }catch(e){errors.push(e);fake.finish(run.run_id,{state:'failed',error:{code:'test_agent',message:e instanceof Error?e.message:String(e)}});}
  })();});
  return {prompts,seen,errors};
 }

 it('po wdrożeniu blokada rusza sama raz: agent dostaje całą galerię, generator nadal jedno zdjęcie SKU, opłacone zlecenia są odbierane, nie wysyłane drugi raz',async()=>{
  const r=await blockedOn0411();const {s,jobs}=r;
  const {prompts,seen,errors}=galleryAgent(r);

  await recoverStale();
  const queued=await session(s.id);
  expect(queued).toMatchObject({status:'queued',auto_retries:1,message:'Ponawiam automatycznie (próba 1/3): agent uzupełnia braki wyniku.'});
  const armed=await jobsOf(s.id);
  expect(armed[A].context.gallery_retry).toBe(SKU_GALLERY_POLICY);expect(armed[B].context.gallery_retry).toBeUndefined();
  await workerTick();const done=await settle(s.id);
  expect(errors).toEqual([]);

  // Tylko A dostało nową turę: z całą galerią i własną blokadą; B (napis) czeka na człowieka jak dotąd.
  expect(Object.keys(prompts)).toEqual([jobs[A].id]);expect(prompts[jobs[A].id]).toHaveLength(1);
  const prompt=prompts[jobs[A].id][0];
  expect(prompt).toContain('NOWE DOWODY: get_context.product_understanding zawiera teraz wszystkie zdjęcia oferty AliExpress (3 zdjęć)');expect(prompt).toContain(SKU_A.slice(0,60));
  expect(prompt).toContain('WSZYSTKIE product_understanding.photos');expect(prompt).toContain('BRAK ELEMENTU');expect(prompt).not.toContain('ZDJĘCIA (photos)');
  const ctx=seen[0];
  // Wszystkie zdjęcia oferty w product_understanding (SKU pierwsze), w photos tylko zdjęcie SKU.
  expect(ctx.photos.map((p:any)=>[p.asset_id,p.selected_sku_image])).toEqual([[r.sku,true]]);
  expect(ctx.product_understanding.photos.map((p:any)=>[p.asset_id,p.selected_sku_image])).toEqual([[r.sku,true],[r.controller,false],[r.pink,false]]);
  expect(ctx.product_photo.asset_id).toBe(r.sku);expect(ctx.supplier).toEqual({selected_image_asset_id:r.sku,variant:'style-01 / One Size'});
  expect(ctx.manifest_example.scene_adaptations).toEqual([]);

  const after=await jobsOf(s.id);
  expect(after[A]).toMatchObject({status:'reviewed'});expect(after[A].context.evidence_policy).toBe(SKU_GALLERY_POLICY);
  expect(after[B]).toMatchObject({status:'blocked',blocker:TEXT_B});
  expect(done.status).toBe('partial');
  const creative=(await session(s.id)).result.creatives.find((c:any)=>c.source_ad_id===A);
  expect(creative.scene_adaptations).toEqual([{start:0,end:0.5,source_element:'Złącze konkurenta',shown_instead:'Kaptur z definitywnego zdjęcia'}]);
  // Opłacony portret nie został zlecony drugi raz.
  expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='copy_provider'",[s.id])).rows[0].n).toBe(1);

  // Jednorazowo: kolejne przebiegi (także po dobie i z zablokowanym B) nie wznawiają sesji ponownie.
  await baza().query("UPDATE app_sessions SET finished_at=now()-interval '2 days',updated_at=now()-interval '2 days' WHERE id=$1",[s.id]);
  fake.calls.length=0;await recoverStale();await recoverStale();
  expect((await session(s.id)).status).toBe('partial');expect(fake.calls.filter(c=>c.method==='POST')).toHaveLength(0);
 },60_000);

 it('nie wznawia: zlecenia, które już widziały galerię, sesji starszej niż 7 dni, nowszej wersji etapu ani zlecenia z jednym zdjęciem',async()=>{
  const r=await blockedOn0411();const {s,jobs}=r;
  const check=async()=>{await recoverStale();expect((await session(s.id)).status).toBe('partial');expect((await jobsOf(s.id))[A].context.gallery_retry).toBeUndefined();};
  // Tura z galerią już była (blokada po obejrzeniu galerii: reklama bez tych scen traci sens).
  await baza().query("UPDATE ad_copy_jobs SET context=context||jsonb_build_object('evidence_policy',$2::text) WHERE id=$1",[jobs[A].id,SKU_GALLERY_POLICY]);await check();
  await baza().query("UPDATE ad_copy_jobs SET context=context-'evidence_policy' WHERE id=$1",[jobs[A].id]);
  // Galeria ma jedno zdjęcie — nie ma nowych dowodów.
  await baza().query("UPDATE ad_copy_jobs SET context=jsonb_set(context,'{photo_ids}',jsonb_build_array(context->'photo_ids'->0)) WHERE id=$1",[jobs[A].id]);await check();
  await baza().query("UPDATE ad_copy_jobs SET context=jsonb_set(context,'{photo_ids}',$2::jsonb) WHERE id=$1",[jobs[A].id,JSON.stringify([r.sku,r.controller,r.pink])]);
  // Starsza niż 7 dni.
  await baza().query("UPDATE app_sessions SET finished_at=now()-interval '8 days',updated_at=now()-interval '8 days' WHERE id=$1",[s.id]);await check();
  await baza().query("UPDATE app_sessions SET finished_at=now()-interval '3 days',updated_at=now()-interval '3 days' WHERE id=$1",[s.id]);
  // Nowsza wersja etapu w tym kraju zastępuje porażkę.
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,market_id,finished_at) VALUES($1,$2,'creatives','t','t','{}','completed','hu-HU',now())",[randomUUID(),r.productId]);await check();
 },60_000);
 it('cs-CZ: tura zlecona jeszcze bez galerii, nieodebrana do końca sesji, jest odebrana, a potem idzie jedna tura z galerią w tej samej rozmowie',async()=>{
  const r=await blockedOn0411();const {s,jobs}=r;
  // Tura A została w dzienniku jako reserved z uchwytem przebiegu; agent skończył ją (blokadą) dopiero po końcu sesji.
  const old=(await baza().query("UPDATE app_calls SET status='reserved',error=NULL,finished_at=NULL WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=$2 RETURNING provider_checkpoint",[s.id,jobs[A].id])).rows[0].provider_checkpoint;
  const {prompts,errors}=galleryAgent(r);
  await recoverStale();expect((await session(s.id)).status).toBe('queued');
  await workerTick();await settle(s.id);
  expect(errors).toEqual([]);
  const turns=await turnsOf(s.id,jobs[A].id);
  expect(turns.map((t:any)=>[t.status,t.provider_checkpoint.continuation_action??null])).toEqual([['abandoned','sku_gallery'],['complete',null]]);
  // Nowa tura to wiadomość w tej samej rozmowie agenta, z galerią i jego wcześniejszą blokadą.
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${old.sesja}/messages`)).toHaveLength(1);
  expect(prompts[jobs[A].id]).toHaveLength(1);expect(prompts[jobs[A].id][0]).toContain('NOWE DOWODY');
  expect((await jobsOf(s.id))[A]).toMatchObject({status:'reviewed'});
 },60_000);
});
