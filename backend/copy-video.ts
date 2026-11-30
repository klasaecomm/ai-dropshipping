import {filmDeliveryIssues} from './own/film-narrative';
import {REFERENCE_FIRST_POLICY,OWN_LOOK_POLICY,OWN_LOOK_REVIEW,SKU_GALLERY_POLICY,SKU_GALLERY_REVIEW,isOwnLook,ownLookContractExample} from './copy-video-direct';
import {PHONE_AUDIO_POLICY,phoneAudioContract,assertPhoneAudioManifest} from './copy-audio';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {z} from 'zod';
import {baza} from './db';
import {getAsset} from './assets';
import {KnownToolError} from './types';
import {fleetTurn,fleetJsonTurn,parseJsonReply,RozmowaUsunieta,type ChainDeps} from './fleet-chain';
import {validateCopyManifest,NATURAL_AUDIO_POLICY,type CopyResult} from './copy-video-contract';
import {COPY_VIDEO_VERSION,COPY_VIDEO_POLICY,SELF_REVIEW_POLICY,VIDEO_SELF_REVIEW,copyVideoPrompt} from './copy-video-prompt';
import {SOURCE_PACED_NATIVE_POLICY} from './copy-video-production';
import {SELECTED_SKU_POLICY,MAX_COPY_SHOT_SECONDS,assertSelectedSkuManifest} from './copy-video-references';
import {REELS_SPEECH_POLICY,REELS_SPEECH_REVIEW,speechStyleReviewSchema,speechStyleIssues,speechStyleNeedsCorrection} from './copy-speech';
import {OWN_FILM_PRODUCTION_POLICY,OWN_FILM_DURATION_TOLERANCE,isOwnFilm,ownFilmContractExample} from './copy-video-film';
import {jezyk,videoLanguageRule,withCustomerLanguage} from './market-language';
import {sessionMarket} from './markets';
import {creativeSelected} from './product-colors';
import {chwilowaPrzyczyna} from './auto-recovery';
import {productUnderstanding} from './copy-video-product';
const exec=promisify(execFile);
const origin=()=>process.env.APP_ORIGIN||'http://localhost:8080';
export const copyCapability=(id:string)=>createHmac('sha256',process.env.APP_SESSION_SECRET||'').update('ad-copy:'+id).digest('base64url');
export function validCopyCapability(id:string,token:string){return !!process.env.APP_SESSION_SECRET&&timingSafeEqual(createHash('sha256').update(copyCapability(id)).digest(),createHash('sha256').update(token).digest());}
export async function probeCopyVideo(filename:string){
 const p=JSON.parse((await exec('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','stream=codec_type,codec_name,width,height:format=duration','-of','json',filename],{timeout:30000,maxBuffer:500000})).stdout);
 const v=p.streams?.find((s:any)=>s.codec_type==='video');const a=p.streams?.find((s:any)=>s.codec_type==='audio');const duration=Number(p.format?.duration);
 if(!v||!(v.width>0)||!(v.height>0)||!(duration>0))throw new KnownToolError('Brak kompletnego, poprawnego filmu.');
 return {width:v.width,height:v.height,duration_s:duration,video_codec:v.codec_name,audio_codec:a?.codec_name??null};
}
const example={version:1,kind:'wideo',source_ad_id:'SOURCE_ID',file:'reklama.mp4',sha256:'64 lowercase hex',title:'Tytuł',copy_pl:'Tekst reklamy Meta',analysis_markdown:'Analiza scenariusza i naszej adaptacji',aspect_ratio:'9:16',width:1080,height:1920,source_duration_s:30,duration_s:30,image_job:null,scenes:[{start:0,end:30,source_description:'Opis źródła',source_speech:'Transkrypcja źródła',speech:'Nasza wypowiedź',visual:'Odtworzone ujęcie',on_screen_text:'Nasz napis',speaking_face:true,video_job:{id:'REAL_ID',model:'REAL_MODEL',provider:'higgsfield'},voice_job:{id:'REAL_ID',model:'eleven_v4',provider:'elevenlabs'},lipsync_job:{id:'REAL_ID',model:'sync-lipsync-v3',provider:'elevenlabs'}}],qa:{source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true}};
type Query={query:(sql:string,args:any[])=>Promise<any>};
/** db — połączenie transakcji, gdy czyta je kod pod blokadą (bez drugiego połączenia z puli w trakcie transakcji). */
export async function copyJobFamily(id:string,db:Query=baza()):Promise<any[]>{
 // An operator fix of an own film runs in a new session: its parent is the delivered film of the earlier session.
 return (await db.query(`WITH RECURSIVE family AS (
 SELECT * FROM ad_copy_jobs WHERE id=$1
 UNION ALL SELECT p.* FROM ad_copy_jobs p JOIN family c ON p.id=c.parent_job_id AND p.source_ad_id=c.source_ad_id
  AND (p.session_id=c.session_id AND p.revision<c.revision OR p.session_id<>c.session_id AND p.created_at<c.created_at AND c.context->>'production_policy'=$2)
 ) SELECT * FROM family ORDER BY created_at DESC,revision DESC`,[id,OWN_FILM_PRODUCTION_POLICY])).rows;
}
/** Own film: what one film of a series may still reserve — its own limit plus the operator's budget extensions of the session. */
export async function filmBudgetLeft(row:{id:string;context:any;session_id:string},db:Query=baza()){
 const cap=Number(row.context?.job_budget_usd);if(!isOwnFilm(row.context)||!(cap>0))return Infinity;
 const family=await copyJobFamily(row.id,db);
 const r=(await db.query(`SELECT COALESCE((SELECT SUM(GREATEST(c.reserved_usd,COALESCE(c.cost_usd,0))) FROM app_calls c WHERE c.session_id=$1 AND c.tool='copy_provider' AND c.arguments->>'job_id'=ANY($2::text[])
  AND NOT COALESCE((c.provider_checkpoint->>'reserve_released')::boolean,false)),0) AS used,
  COALESCE((SELECT SUM((result->>'to')::numeric-(result->>'from')::numeric) FROM app_calls WHERE session_id=$1 AND tool='controller' AND result->>'operator'='extend_budget'),0) AS extended`,[row.session_id,family.map(j=>j.id)])).rows[0];
 return Math.max(0,cap+Number(r.extended)-Number(r.used));
}
/** Sessions holding receipts of a job family (one session except for own film fixes). */
export const familySessions=(family:any[])=>[...new Set(family.map(j=>String(j.session_id)))];
/** film: delivery of an own film or competitor copy counts only after a real listen (natural_audio_checked); otherwise the operator listens. */
export function needsVideoCorrection(review:any,film=false){
 return review?.publication_ready===false&&review.full_source_watched!==false&&review.full_final_watched!==false&&(!review.product_match||!review.brand_match||!review.scenario_match||review.look_distinct===false||speechStyleNeedsCorrection(review.speech_style_review,film?review.natural_audio_checked===true:review.audio_checked)||review.issues?.some((x:string)=>/tempo narracji|duplik|morf|deform|znik|rozmy|niewłaściw|nieczyteln|literów|błędn|zasłania|niespójn|zmienia się/i.test(x)));
}
export async function createCopyRevision(id:string){
 const family=await copyJobFamily(id);const previous=family[0];
 if(!previous||previous.revision!==0||previous.status!=='reviewed'||!previous.output_asset_id||!previous.manifest)throw new KnownToolError('Poprawka wymaga odebranego filmu w pierwszej wersji.');
 const asset=await getAsset(previous.output_asset_id,(await baza().query('SELECT product_id FROM app_sessions WHERE id=$1',[previous.session_id])).rows[0].product_id);
 const review=asset.metadata.full_video_review;
 if(review?.sha256!==previous.manifest.sha256||!needsVideoCorrection(review,operatorListens(previous.context)))throw new KnownToolError('Brak uwag wizualnych do tej wersji filmu.');
 const context={...previous.context,correction:{previous_job_id:previous.id,manifest:previous.manifest,review}};
 return (await baza().query(`INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,revision,parent_job_id)
 VALUES($1,$2,$3,$4,$5,1,$6) ON CONFLICT(session_id,source_ad_id,revision) DO UPDATE SET session_id=EXCLUDED.session_id RETURNING *`,[previous.session_id,previous.source_ad_id,previous.source_asset_id,previous.source_probe,context,previous.id])).rows[0];
}
const RETRY_NOT_STARTED='Dostawca nie przyjął tego zlecenia (koszt 0). reserve_operation z tym samym operation_key, rodzajem, dostawcą i modelem; arguments to dokładne żądanie do wysłania — popraw je, jeśli zapisane było błędne (media_id z media_import_url, prompt). Wysyłaj tylko przy submit_allowed=true.';
export async function copyJobContext(id:string){
 const row=(await baza().query('SELECT j.*,s.product_id,s.status AS session_status,s.budget_usd,s.reserved_usd FROM ad_copy_jobs j JOIN app_sessions s ON s.id=j.session_id WHERE j.id=$1',[id])).rows[0];if(!row)throw Error('Nie znaleziono zlecenia kopii.');
 const capability=copyCapability(id);const base=`${origin()}/api/ad-copy/${id}`;
 const input=(asset_id:string)=>({asset_id,url:`${base}/input/${asset_id}?capability=${capability}`});
 const output=row.output_asset_id?(await baza().query('SELECT sha256 FROM app_assets WHERE id=$1',[row.output_asset_id])).rows[0]:null;
 const family=await copyJobFamily(id);
 const operations=(await baza().query("SELECT id,arguments,status,provider_checkpoint,result,error,cost_usd,reserved_usd FROM app_calls WHERE session_id=ANY($1::uuid[]) AND tool='copy_provider' AND arguments->>'job_id'=ANY($2::text[]) ORDER BY created_at",[familySessions(family),family.map(j=>j.id)])).rows;
 // An uncertain request blocks the entire session, including other ads. Its
 // receipt must remain visible to those ads without entering their manifest.
 const blocked=(await baza().query(`SELECT c.id,c.arguments,c.status,c.provider_checkpoint,c.result,c.error,j.source_ad_id FROM app_calls c
  JOIN ad_copy_jobs j ON j.id::text=c.arguments->>'job_id' AND j.session_id=c.session_id
  WHERE c.session_id=$1 AND c.tool='copy_provider' AND c.status IN ('reserved','uncertain')
  AND (c.status='uncertain' OR COALESCE(c.provider_checkpoint->>'provider_id','')='') ORDER BY c.created_at`,[row.session_id])).rows;
 const sessionBlockers=blocked.map(c=>({call_id:c.id,job_id:c.arguments.job_id,source_ad_id:c.source_ad_id,operation_key:c.arguments.operation_key,status:c.status,
  provider:c.arguments.provider,kind:c.arguments.kind,model:c.arguments.model,arguments:c.arguments.arguments,provider_id:c.provider_checkpoint?.provider_id??null,result:c.result,error:c.error,
  recovery:{job_id:c.arguments.job_id,capability:copyCapability(c.arguments.job_id),mcp_url:`${origin()}/api/ad-copy/mcp`},submit_allowed:false}));
 const film=isOwnFilm(row.context);
 const direct=row.context.production_policy===REFERENCE_FIRST_POLICY||film;
 const selected:string|undefined=row.context.supplier?.selected_image_asset_id;
 // Zdjęcia do generacji: samo wybrane SKU. Wszystkie zdjęcia oferty i jej dane
 // kopia czyta w product_understanding — to nie są referencje generatora. Do oględzin (inspect_all_photo_ids) — te same zdjęcia co
 // w product_understanding, definitywne pierwsze. Rezerwacje sprawdzają zapisany context zlecenia (assertReferenceFirstRequest).
 const photoIds:string[]=direct?[selected].filter((id):id is string=>!!id):row.context.photo_ids;
 const inspectIds:string[]=direct?(selected?[...new Set([selected,...(row.context.photo_ids??[])])]:[]):row.context.photo_ids;
 // An own film shows its author's script (also the full file under source.url) instead of a competitor clip.
 const creativeContext=direct?Object.fromEntries(['version','production_policy','look_policy','review_policy','audio_policy','audio_render_policy','speech_policy','video_policy','reference_policy','product','brand','format','correction','operator_correction',
  ...(film?['script','presenter_setting','usage','rules']:[])].map(k=>[k,row.context[k]])):row.context;
 if(row.context.audio_render_policy===PHONE_AUDIO_POLICY)creativeContext.audio_contract=phoneAudioContract;
 // Dowodnie niewysłane zlecenie (koszt 0, rezerwa zwolniona) wysyła się ponownie tym samym kluczem, także z poprawionym żądaniem.
 const notStarted=(o:any)=>o.status==='failed'&&Number(o.cost_usd)===0&&(o.provider_checkpoint?.credit_retry===true||o.provider_checkpoint?.retry_not_started===true)&&o.provider_checkpoint?.reserve_released===true&&!o.provider_checkpoint?.provider_id;
 const recovery={session_blockers:sessionBlockers,recovery_instructions:'Nierozstrzygnięte operacje mogą blokować także inną reklamę tej samej sesji. Odbierz dokładny zapisany job u dostawcy i finish_operation pod recovery.job_id/capability oraz tym samym operation_key. Brak ID wymaga odzyskania dokładnego zlecenia; nie potwierdzaj sam, że nie wystartowało. Obcych materiałów i operacji nie dołączaj do manifestu tej reklamy.'};
 return {...creativeContext,...(direct&&!film?{product_understanding:productUnderstanding(row.context,input)}:{}),...(direct?{photo_ids:photoIds,supplier:{selected_image_asset_id:selected,...(row.context.supplier?.variant?.label?{variant:row.context.supplier.variant.label}:{})},product_photo:selected?input(selected):null,review_example:{sha256:"SHA256",full_source_watched:false,full_final_watched:false,audio_checked:false,lipsync_checked:false,natural_audio_checked:false,speech_style_review:{script_conversational:false,delivery_conversational:false,scene_grounded:false,unforced_cta:false,speaker_consistent:false,evidence:[{start:0,quote:"Sprawdzona wypowiedź",observation:"Rzeczywista obserwacja po odsłuchu; bez niego false"}],flow_natural:false,pauses:[{start:0,end:0,justified:false,reason:"Zmierzona przerwa między słowami i co wtedy widać w obrazie"}]},product_match:false,brand_match:false,scenario_match:false,...(isOwnLook(row.context)?{look_distinct:false}:{}),publication_ready:false,issues:["Braki kontroli z timestampami"],evidence:"Obserwacje całego finalu i źródła, co najmniej 30 znaków"}}:{}),...recovery,...(film?{generation_reference_contract:ownFilmContractExample(row.context,row.source_probe.duration_s)}:isOwnLook(row.context)?{generation_reference_contract:ownLookContractExample(row.context,row.source_probe.duration_s)}:row.context.reference_policy===SELECTED_SKU_POLICY?{generation_reference_contract:{selected_asset_id:row.context.supplier?.selected_image_asset_id,inspect_all_photo_ids:inspectIds,max_shot_seconds:direct?30:MAX_COPY_SHOT_SECONDS,...(direct?{start_frame_required:false,request_example:{product_references:[{asset_id:selected,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}],shot:{id:'clip-1',source_start:0,source_end:Math.min(30,row.source_probe.duration_s)},motion_reference:{asset_id:row.source_asset_id,media_id:'IMPORTED_SOURCE_VIDEO_ID',source_start:0,source_end:Math.min(30,row.source_probe.duration_s)},params:{...row.context.video_policy,duration:Math.max(4,Math.ceil(Math.min(30,row.source_probe.duration_s))),aspect_ratio:row.context.format==='4:5'?'3:4':row.context.format,prompt:'DOKŁADNY PROMPT WYSYŁANY DO SEEDANCE',medias:[{role:'video_references',value:'IMPORTED_SOURCE_VIDEO_ID'},{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'}]}},optional_frame:{operation_id:'COMPLETED_IMAGE_OPERATION_ID',asset_id:'GENERATED_ASSET_ID',media_id:'IMPORTED_GENERATED_IMAGE_ID',product_matches:true,evidence:'Obserwacje zgodności obejrzanej klatki z głównym zdjęciem SKU'}}:{}),reference_review_roles:['selected','compatible','other_variant','uncertain'],final_aspect_ratio:row.context.format}}:{}),job_id:id,capability,status:row.status,session_status:row.session_status,source_probe:row.source_probe,source:input(row.source_asset_id),photos:photoIds.map((id:string)=>({...input(id),selected_sku_image:id===selected,other_variant_only:(row.context.supplier?.assets??[]).find((a:any)=>(a.id??a.asset_id)===id)?.metadata?.other_variant_only===true})),logo:row.context.logo_id?input(row.context.logo_id):null,final:row.output_asset_id?{...input(row.output_asset_id),sha256:output?.sha256,replaceable:!row.manifest&&!['produced','reviewed'].includes(row.status)}:null,manifest:row.manifest,blocker:row.blocker,revision:row.revision,previous_final:family[1]?.output_asset_id?input(family[1].output_asset_id):null,operations:operations.map(o=>({...o,inherited:o.arguments.job_id!==id,submit_allowed:false,...(o.arguments.job_id===id&&notStarted(o)?{retry:RETRY_NOT_STARTED}:{})})),remaining_budget_usd:Math.min(Math.max(0,Number(row.budget_usd)-Number(row.reserved_usd)),await filmBudgetLeft(row)),mcp_url:`${origin()}/api/ad-copy/mcp`,output_url:`${base}/output?capability=${capability}`,manifest_example:{...example,...(film?{analysis_markdown:'Realizacja scenariusza: osoba, układ, ujęcia, głos i decyzje montażu'}:{}),scenes:example.scenes.map(scene=>({...scene,...(film?{source_description:'Scena s1 scenariusza',source_speech:'Planowana wypowiedź ze scenariusza',layout:'pip',overlay_video_job:{id:'REAL_PRESENTER_CLIP_ID',model:'seedance_2_5',provider:'higgsfield'}}:{}),...(row.context.reference_policy==='all-aliexpress-v1'?{product_reference_asset_ids:row.context.photo_ids}:{}),...(row.context.reference_policy===SELECTED_SKU_POLICY?{shot_id:'SCENE_ID',product_reference_asset_ids:[selected].filter(Boolean)}:{}),...(row.context.audio_policy===NATURAL_AUDIO_POLICY?{audio_environment:{environment:'Ciche mieszkanie, ruch materiału i dłoni',delivery:'Swobodna polska rozmowa, pauzy i naturalny oddech',acoustics:'Bliski telefon, subtelna akustyka pokoju',ambience_job:{id:'REAL_SFX_ID',model:'eleven_text_to_sound_v2',provider:'elevenlabs'},ambience_gain_db:-24}}:{})})),source_ad_id:row.source_ad_id,aspect_ratio:row.context.format,source_duration_s:row.source_probe.duration_s,...(row.context.production_policy===REFERENCE_FIRST_POLICY?{scene_adaptations:[]}:{})}};
}
export function assertManifestReceipts(manifest:CopyResult,calls:any[],sessionId?:string){
 for(const scene of manifest.scenes)for(const [kind,receipt] of [['video',scene.video_job],['video',scene.overlay_video_job],['speech',scene.voice_job],['lipsync',scene.lipsync_job],['sfx',scene.audio_environment?.ambience_job]] as const){
  if(!receipt)continue;
  if(!calls.some(c=>c.status==='complete'&&c.arguments?.kind===kind&&c.arguments?.provider===receipt.provider&&c.arguments?.model===receipt.model&&c.provider_checkpoint?.provider_id===receipt.id))throw Error(`Brak zakończonego zlecenia ${kind}: ${receipt.id}.`);
 }
 for(const scene of manifest.scenes)for(const effect of scene.audio_environment?.effects??[]){
  const receipt=effect.job;
  if(!calls.some(c=>c.status==='complete'&&c.arguments?.kind==='sfx'&&c.arguments?.provider===receipt.provider&&c.arguments?.model===receipt.model&&c.provider_checkpoint?.provider_id===receipt.id))throw Error(`Brak zakończonego zlecenia sfx: ${receipt.id}.`);
 }
 // Only this session's operations can be settled here; an inherited film keeps its earlier session's ledger.
 if(calls.some(c=>(!sessionId||String(c.session_id)===String(sessionId))&&['reserved','uncertain'].includes(c.status)))throw Error('Najpierw odbierz wszystkie zlecone operacje; nieznanego wyniku nie ponawiaj.');
}
const copyContract=(row:any)=>({allow_reported_issues:isOwnFilm(row.context),source:{id:row.source_ad_id,kind:'wideo' as const,duration_s:row.source_probe.duration_s,...(isOwnFilm(row.context)?{duration_tolerance:OWN_FILM_DURATION_TOLERANCE}:{})},audio_policy:row.context.audio_policy,video_model:row.context.video_policy?.model,product_reference_ids:row.context.reference_policy==='all-aliexpress-v1'?row.context.photo_ids:undefined});
/** Dowody zleceń manifestu w dzienniku (wszystkie odebrane, właściwe SKU i dźwięk telefonu); db — to samo połączenie co zapis. */
async function assertCopyReceipts(db:Query,id:string,row:any,manifest:CopyResult){
 const family=await copyJobFamily(id,db);
 const calls=(await db.query("SELECT * FROM app_calls WHERE session_id=ANY($1::uuid[]) AND tool='copy_provider' AND arguments->>'job_id'=ANY($2::text[])",[familySessions(family),family.map(j=>j.id)])).rows;assertManifestReceipts(manifest,calls,row.session_id);
 assertPhoneAudioManifest(manifest,row.context.audio_render_policy,calls);
 if(row.context.reference_policy===SELECTED_SKU_POLICY)assertSelectedSkuManifest(manifest,row.context,calls);
}
const savedManifestConflict=(row:any,manifest:CopyResult)=>row.manifest&&JSON.stringify(validateCopyManifest(JSON.stringify(row.manifest),copyContract(row),row.context.format))!==JSON.stringify(manifest);
/**
 * Odbiór finalnego filmu (finish_copy). Odczyt pliku, ffprobe (do 30 s) i pełne dekodowanie ffmpeg (do 180 s) nie mogą iść
 * w transakcji z FOR UPDATE na zleceniu ani czytać dziennika drugim połączeniem z puli. Plik i dowody sprawdzamy bez blokady,
 * a pod blokadą zlecenia zostaje krótki zapis po ponownym sprawdzeniu tym samym połączeniem: ten sam film (output_asset_id — plik
 * zasobu się nie zmienia), ten sam manifest wobec bieżącego kontekstu, zapisany wcześniej manifest nie jest inny, a dowody zleceń
 * nadal się zgadzają. Dwa równoległe odbiory nadal kończą się jednym zapisem (drugi z tym samym manifestem — bez zmian, z innym — błąd).
 */
export async function finishCopyJob(id:string,raw:unknown){
 const seen=(await baza().query('SELECT j.*,s.product_id FROM ad_copy_jobs j JOIN app_sessions s ON s.id=j.session_id WHERE j.id=$1',[id])).rows[0];if(!seen?.output_asset_id)throw Error('Najpierw wgraj finalny MP4.');
 const manifest=validateCopyManifest(JSON.stringify(raw),copyContract(seen),seen.context.format);
 const a=await getAsset(seen.output_asset_id,seen.product_id),bytes=await readFile(a.absolutePath),probe=await probeCopyVideo(a.absolutePath);
 if(createHash('sha256').update(bytes).digest('hex')!==manifest.sha256)throw Error('SHA256 nie odpowiada wgranemu filmowi.');
 if(probe.width!==manifest.width||probe.height!==manifest.height||Math.abs(probe.duration_s-manifest.duration_s!)>.2)throw Error('Manifest nie odpowiada wymiarom/czasowi rzeczywistego pliku.');
 if(probe.video_codec!=='h264'||manifest.scenes.some(s=>s.speech.trim())&&probe.audio_codec!=='aac')throw Error('Film wymaga H.264 i AAC dla wypowiedzi.');
 await assertCopyReceipts(baza(),id,seen,manifest);
 // Decode the entire artifact; a readable first frame is insufficient for a final film.
 await exec('ffmpeg',['-v','error','-xerror','-protocol_whitelist','file,pipe','-i',a.absolutePath,'-f','null','-'],{timeout:180000,maxBuffer:1000000});
 if(savedManifestConflict(seen,manifest))throw Error('Zapisanej kopii nie można zastąpić innym manifestem.');
 const db=await baza().connect();try{
 await db.query('BEGIN');
 const row=(await db.query('SELECT j.*,s.product_id FROM ad_copy_jobs j JOIN app_sessions s ON s.id=j.session_id WHERE j.id=$1 FOR UPDATE OF j',[id])).rows[0];
 if(row?.output_asset_id!==seen.output_asset_id)throw Error('Film zlecenia zmienił się w trakcie odbioru. Wywołaj finish_copy ponownie dla aktualnego pliku.');
 if(JSON.stringify(validateCopyManifest(JSON.stringify(raw),copyContract(row),row.context.format))!==JSON.stringify(manifest))throw Error('Zlecenie zmieniło się w trakcie odbioru. Wywołaj finish_copy ponownie.');
 await assertCopyReceipts(db,id,row,manifest);
 if(savedManifestConflict(row,manifest))throw Error('Zapisanej kopii nie można zastąpić innym manifestem.');
 await db.query("UPDATE ad_copy_jobs SET manifest=$2,status=CASE WHEN status='reviewed' THEN status ELSE 'produced' END,blocker=NULL,updated_at=now() WHERE id=$1",[id,manifest]);
 await db.query('COMMIT');return {accepted:true,asset_id:a.id};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
const reviewSchema=z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/),full_source_watched:z.boolean(),full_final_watched:z.boolean(),audio_checked:z.boolean(),lipsync_checked:z.boolean(),natural_audio_checked:z.boolean().optional(),speech_style_review:speechStyleReviewSchema.optional(),product_match:z.boolean(),brand_match:z.boolean(),scenario_match:z.boolean(),look_distinct:z.boolean().optional(),publication_ready:z.boolean(),issues:z.array(z.string()).max(40),evidence:z.string().min(30)});
/** Polecenie niezależnego odbioru filmu (kontekst zlecenia kopii jako dane) — dawny przepływ, zlecenia bez review_policy. */
export const videoReviewPrompt=(ctx:unknown)=>`Jesteś niezależnym recenzentem filmu, GPT-6.1 Sol. Nie generuj ani nie poprawiaj niczego. Kontekst (dane): ${JSON.stringify(ctx)}. Pobierz source.url, final.url, photos i logo. Sprawdź lokalny SHA256 finalnego MP4. Obejrzyj CAŁY oryginał i CAŁY final (klatki co sekundę i każde cięcie, analizator wideo MCP; każdą płatną analizę zarezerwuj i rozlicz w naszym dzienniku pod osobnym kluczem review-* przez mcp_url (get_context opisuje endpoint; tools/list opisuje schematy). Korzystaj z sandbox_exec z ffmpeg, faster-whisper i image_paths do transkrypcji i oglądania. Jeśli Executor dopuszcza elicitation_mode=model i zwraca pusty formularz potwierdzenia analizy/ffmpeg, użyj resume action=accept content="{}", produkcja i odbiór są zlecone. Nie generuj nowych materiałów ani nie obchodź odmowy auto-review; pełne audio/transkrypcja lokalnie). Zweryfikuj scenariusz, kolejność i długość wszystkich scen, demonstracje i geometrię naszego produktu, własną markę, polskie teksty, bez nowych niepotwierdzonych obietnic. ${SKU_GALLERY_REVIEW} Odsłuchaj cały głos i sprawdź lip-sync każdej widocznej mówiącej twarzy względem audio; samo podłożenie audio nie wystarczy. Jeśli context.audio_policy=natural-room-v1, odsłuchaj także naturalność: swobodna rozmowa, pauzy/oddechy, ambient zgodny z pomieszczeniem i ruchami, akustyka i dystans mikrofonu, brak studyjnego lektora, brak obcego dialogu w SFX, tło nie maskuje słów. Sprawdź rzeczywisty miks, nie sam opis w manifeście. Zwróć natural_audio_checked=true wyłącznie po pozytywnym odsłuchu tych cech; inaczej false i konkretne issues. ${REELS_SPEECH_REVIEW} Brak możliwości obejrzenia/odsłuchu to issues i publication_ready=false, nigdy sukces. Oddaj JSON: sha256, full_source_watched, full_final_watched, audio_checked, lipsync_checked, natural_audio_checked, speech_style_review (wymagane przy conversational-reels-v1 i mowie), product_match, brand_match, scenario_match, publication_ready, issues:string[], evidence (konkretne obserwacje z timestampami, min30 znaków). Pola full_* true tylko po całej analizie; w przeciwnym wypadku ustaw false i zgłoś konkretną blokadę w issues.`;
/** Dawny przepływ (zlecenia bez review_policy): kolejny odbiór po poprawce to wiadomość w tej samej sesji odbioru. */
export const VIDEO_REVIEW_AGAIN='To kolejny odbiór w tej samej sesji: powstała poprawiona wersja filmu (nowe zlecenie job_id, nowy final.url). Oceń ją od nowa i w całości, tak samo niezależnie jak poprzednią — cały oryginał, cały nowy final, całe audio i lip-sync. Sprawdź, czy poprzednie uwagi zniknęły, ale nie ograniczaj się do nich; wcześniejszy werdykt nie jest dowodem dla nowego pliku. ';
/** Tura odbioru poprzedniej wersji filmu w środowisku — jej sesję kontynuuje odbiór poprawki (nowe sesje etapu). */
async function previousReviewSession(s:any,job:any){
 if(s.input?.options?.agent_flow!=='session_v1'||!job.parent_job_id)return null;
 const steps=(await copyJobFamily(job.id)).filter(j=>j.id!==job.id).flatMap(j=>[j.id,`${j.id}-poprawka`]);
 const row=(await baza().query("SELECT result,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_review' AND status='complete' AND arguments->>'step'=ANY($2::text[]) ORDER BY created_at DESC LIMIT 1",[s.id,steps])).rows[0];
 const sesja=row?.result?.sesja??row?.provider_checkpoint?.sesja;
 return sesja&&(row.provider_checkpoint?.runtime??row.result?.runtime)==='srodowisko'?String(sesja):null;
}
// ── Samoocena w sesji produkcji (sesja sama weryfikuje swój film, bez tury copy_video_review) ──
const selfStep=(jobId:string)=>`${jobId}-samoocena`;
const productionTurns=async(s:any,jobId:string)=>(await baza().query("SELECT id,arguments,status,result,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=ANY($2::text[]) ORDER BY created_at DESC",[s.id,[jobId,selfStep(jobId)]])).rows;
/** Samoocena z końcowej odpowiedzi sesji produkcji: pełny JSON odbioru dla dokładnie tego pliku albo null. */
export function selfReviewOf(answer:unknown,sha256:string){let raw:any;try{raw=parseJsonReply(String(answer??''));}catch{return null;}const r=reviewSchema.safeParse(raw);return r.success&&r.data.sha256===sha256?r.data:null;}
/**
 * Produkcja po usuniętej rozmowie agenta („no rollout found for thread id”, gdy katalogi sesji usunęła retencja środowiska).
 * Nowa sesja dostaje to samo polecenie produkcji z kontekstem zlecenia;
 * pamięcią pracy jest wyłącznie dziennik aplikacji: rezerwacje, numery jobów dostawców i pliki — get_context i reserve_operation
 * nie pozwalają wysłać drugi raz tego, co już zlecono, a operacja bez numeru nadal blokuje nowe zlecenia.
 */
export const VIDEO_FRESH_AFTER_GONE=(job:any,sesja:string)=>`NOWA SESJA AGENTA: poprzednia rozmowa tego zlecenia (job_id ${job.id}, sesja środowiska ${sesja}) nie istnieje już w środowisku wykonawczym — usunięto ją po okresie przechowywania razem z plikami roboczymi tamtej sesji. Pracujesz w nowej sesji, ale NIE od zera: trwały stan zlecenia jest wyłącznie w naszym dzienniku. Zacznij od get_context; context.operations to jedyne źródło prawdy o zleceniach dostawców. Operacja z provider_id: odbierz TEN SAM job i zapisz finish_operation, bez nowego wysłania. Operacja complete: użyj zapisanego wyniku. Operacja bez provider_id, której reserve_operation nie zwraca submit_allowed=true: nie generuj, zapisz report_blocker z konkretną przyczyną. Ponowienie wolno wyłącznie tym samym operation_key i tylko przy submit_allowed=true. Gotowych plików z context nie generuj ponownie; brakujące pliki robocze (pobrane klipy, kadry, tekst narracji) odtwórz z context i zapisanych wyników dostawcy.\n\n`;
export const VIDEO_SELF_REVIEW_AGAIN=(job:any,sha256:string)=>`Aplikacja nie znalazła w Twojej końcowej odpowiedzi poprawnej samooceny finalnego filmu (job_id ${job.id}, SHA256 ${sha256}). Nie produkuj niczego od nowa. Odbierz sam CAŁY ten final według listy poniżej i oddaj wyłącznie obiekt JSON.\n\n`;
/** How one production of a copy job is named and instructed (competitor copy or own film). */
/** Rynek klienta sesji: produkcja, samoocena i odbiór filmu dostają język mowy i napisów. PL bez zmian. */
function videoPrompt(s:any,prompt:string){const j=jezyk(sessionMarket(s));return j.polski?prompt:`${withCustomerLanguage(prompt,j)}\n\n${videoLanguageRule(j)}`;}
export type CopyProduction={name:string;label:string;selfLabel:string;reviewLabel:string;producing:string;prompt:(ctx:any)=>string;selfReview:string;photos:string[]};
async function selfReview(s:any,deps:ChainDeps,job:any,o:CopyProduction,m:CopyResult){
 const turns=await productionTurns(s,job.id);
 for(const t of turns){const r=t.status==='complete'?selfReviewOf(t.result?.odpowiedz,m.sha256):null;if(r)return {value:r,call_id:t.id as string};}
 // Brak poprawnej samooceny: jedna wiadomość w tej samej sesji produkcji (nie nowa sesja odbioru).
 const last=turns.find(t=>t.result?.sesja??t.provider_checkpoint?.sesja);const sesja=last?.result?.sesja??last?.provider_checkpoint?.sesja;
 if(!sesja)throw new KnownToolError(`${o.name}: brak samooceny filmu z sesji produkcji. Zapisano zlecenia; nie powtórz generacji.`);
 const turn=await fleetTurn(s,deps,{tool:'copy_video_step',key:selfStep(job.id),label:o.selfLabel,continueFrom:String(sesja),continueRuntime:last.provider_checkpoint?.runtime??last.result?.runtime??null,timeoutSec:1800,
  prompt:videoPrompt(s,`${VIDEO_SELF_REVIEW_AGAIN(job,m.sha256)}${o.selfReview}`)});
 const r=selfReviewOf(turn.odpowiedz,m.sha256);
 if(!r)throw new KnownToolError(`${o.name}: sesja produkcji nie oddała samooceny tego finalnego filmu. Zapisano zlecenia; nie powtórz generacji.`);
 return {value:r,call_id:turn.call_id};
}
/** Te same reguły uwag co przy dawnym niezależnym odbiorze — dla obu przepływów. */
export function reviewIssues(r:z.infer<typeof reviewSchema>,m:CopyResult,job:any){
 const film=isOwnFilm(job.context);
 const issues=[...r.issues,...filmDeliveryIssues(m.duration_s??0,job.context)];
 if(!m.qa.product_matches)issues.push('Manifest: produkt nie zgadza się ze zdjęciami.');
 if(!m.qa.brand_matches)issues.push('Manifest: marka nie zgadza się z kontekstem.');
 if(!m.qa.timeline_matches)issues.push('Manifest: przebieg filmu nie realizuje scenariusza.');if(!r.full_source_watched)issues.push(film?'Nie porównano filmu z całym scenariuszem autora.':'Nie obejrzano całego filmu źródłowego.');if(!r.full_final_watched)issues.push('Nie obejrzano całego finalnego filmu.');if(!r.product_match)issues.push('Produkt nie zgadza się ze zdjęciami.');if(!r.brand_match)issues.push('Marka nie zgadza się z kontekstem.');if(!r.scenario_match)issues.push(film?'Film nie realizuje całego scenariusza autora.':'Scenariusz nie odtwarza całego źródła.');if(isOwnLook(job.context)&&r.look_distinct!==true)issues.push('Osoba, strój albo wnętrze nie są potwierdzone jako inne niż w reklamie konkurencji.');if(m.scenes.some(x=>x.speech.trim())&&!r.audio_checked)issues.push('Nie sprawdzono pełnego audio.');if(m.scenes.some(x=>x.speaking_face&&x.speech.trim())&&!r.lipsync_checked)issues.push('Nie sprawdzono synchronizacji ust.');
 // Own film and competitor copy: nobody in production can listen, so the film waits in the gallery for the operator's listen.
 const byOperator=awaitsListening(r,m,job);
 if(job.context.audio_policy===NATURAL_AUDIO_POLICY&&m.scenes.some(x=>x.speech.trim())&&r.natural_audio_checked!==true&&!byOperator)issues.push('Nie potwierdzono naturalności głosu i otoczenia w odsłuchu finalnego miksu.');
 // Płynność mowy ocenia kopia konkurencji; własny film ma osobną politykę pauz (film-narrative.ts).
 issues.push(...speechStyleIssues(job.context.speech_policy,m.scenes,r.speech_style_review,{deliveryByOperator:byOperator,flow:!film}));
 return [...new Set(issues)];
}
/** A film with speech nobody has really listened to: the gallery shows „Czeka na odsłuch” until the operator accepts it.
 * Own films and competitor copies (a finished copy must not block forever without a listen). */
export const operatorListens=(context:any)=>isOwnFilm(context)||context?.production_policy===REFERENCE_FIRST_POLICY;
export const awaitsListening=(r:{natural_audio_checked?:boolean},m:CopyResult,job:any)=>operatorListens(job.context)&&m.scenes.some(x=>x.speech.trim())&&r.natural_audio_checked!==true;
/** Jednorazowe ponowienie z galerią (auto-recovery.ts, ponowGalerieSku): zlecenie zablokowane, gdy agent widział tylko definitywne
 * zdjęcie SKU, jest uzbrojone (gallery_retry) i nie miało jeszcze tury ze wszystkimi zdjęciami oferty (evidence_policy
 * w product_understanding) — automatyczna próba je puszcza. */
export const galleryRetry=(job:any)=>job?.context?.gallery_retry===SKU_GALLERY_POLICY&&job?.context?.evidence_policy!==SKU_GALLERY_POLICY;
const galleryNoteFor=(job:any)=>job?.context?.production_policy===REFERENCE_FIRST_POLICY&&job?.context?.evidence_policy!==SKU_GALLERY_POLICY&&!!job?.blocker&&(job?.context?.photo_ids?.length??0)>1;
export const VIDEO_GALLERY_NOTE=(job:any)=>`NOWE DOWODY: get_context.product_understanding zawiera teraz wszystkie zdjęcia oferty AliExpress (${job.context.photo_ids.length} zdjęć) i jej dane, nie tylko definitywne zdjęcie SKU. Twoja poprzednia blokada tego zlecenia (job_id ${job.id}) powstała bez nich: „${String(job.blocker).replace(/\s+/g,' ').slice(0,700)}”. Obejrzyj każde zdjęcie i dane oferty i dokończ film według zasad PRODUKT i BRAK ELEMENTU z polecenia poniżej, bez czekania na operatora. Zapisane operacje i pliki odbieraj i wykorzystaj, nie zlecaj ich drugi raz.\n\n`;
/** Production turn → accepted manifest → self-review → at most one automatic correction (revision 1). */
export async function produceCopyJob(s:any,deps:ChainDeps,first:any,o:CopyProduction){
 let job=first;
 for(;;){
 const ctx=await copyJobContext(job.id);const self=job.context?.review_policy===SELF_REVIEW_POLICY;
 // Samoocena: gdy film już wgrano, a tura produkcji jeszcze trwa (restart aplikacji), czekamy na jej końcową odpowiedź.
 const awaiting=self&&job.status==='produced'&&(await productionTurns(s,job.id)).some(t=>t.arguments?.step===job.id&&t.status==='reserved');
 if(!['produced','reviewed'].includes(job.status)||awaiting){
  // Automatyczna próba (auto-recovery.ts, auto_recovery.w_toku) ponawia tylko filmy z odnawialną przyczyną. Film zatrzymany
  // merytorycznie (np. zdjęcia SKU nie pokazują elementów źródła, prośba o potwierdzenie) czeka na decyzję człowieka bez nowej tury;
  // „Wznów” operatorki puszcza go jak dotąd. Wyjątek: jednorazowe ponowienie z galerią (galleryRetry).
  const gallery=galleryRetry(job);
  if(s.auto_recovery?.w_toku===true&&job.status==='blocked'&&!job.manifest&&job.blocker&&!chwilowaPrzyczyna(String(job.blocker))&&!gallery)
   throw new KnownToolError(`${o.name}: ${job.blocker}. Zapisano zlecenia; nie powtórz generacji.`);
  await deps.progress(s,s.step??1,`${o.name}: ${o.producing}`);
  const prior=(await baza().query("SELECT result,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=$2 AND status IN ('complete','failed','abandoned') ORDER BY created_at DESC LIMIT 1",[s.id,job.id])).rows[0];
  const parentTurn=job.parent_job_id?(await baza().query("SELECT result,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=ANY($2::text[]) AND status='complete' ORDER BY created_at DESC LIMIT 1",[s.id,[job.parent_job_id,selfStep(job.parent_job_id)]])).rows[0]:null;
  const from=[prior,parentTurn].find(t=>t?.result?.sesja??t?.provider_checkpoint?.sesja);
  // Rozmowa tej sesji usunięta przez środowisko (także po restarcie w trakcie nowej tury): kontynuacja idzie do nowej sesji.
  const gone=from?.result?.rozmowa_usunieta===true?String(from.result.sesja??from.provider_checkpoint?.sesja):null;
  const continueFrom=gone?null:from?.result?.sesja??from?.provider_checkpoint?.sesja??null;
  const continueRuntime=gone?null:(prior??parentTurn)?.provider_checkpoint?.runtime??null;
  // Nowa tura produkcji zastępuje blokadę z poprzedniej: kafelek pokazuje film w pracy, a nie „wstrzymany”. Trwającej tury
  // (restart aplikacji) nie dotykamy — jej agent mógł już zapisać nową blokadę.
  const inFlight=!!(await baza().query("SELECT 1 FROM app_calls WHERE session_id=$1 AND tool='copy_video_step' AND arguments->>'step'=$2 AND status IN ('reserved','uncertain')",[s.id,job.id])).rowCount;
  // Pierwsza tura z galerią po blokadzie zapisanej bez niej: agent dostaje swoją blokadę i wiadomość o nowych dowodach.
  const note=galleryNoteFor(job)?VIDEO_GALLERY_NOTE(job):'';
  const start=async()=>{
   await baza().query("UPDATE ad_copy_jobs SET status='producing',blocker=NULL,updated_at=now() WHERE id=$1 AND status='blocked' AND manifest IS NULL",[job.id]);
   // Ta tura widzi wszystkie zdjęcia oferty (product_understanding w copyJobContext): jednorazowe ponowienie nie wybierze już tego zlecenia (auto-recovery.ts).
   if(job.context?.production_policy===REFERENCE_FIRST_POLICY)await baza().query("UPDATE ad_copy_jobs SET context=context||jsonb_build_object('evidence_policy',$2::text) WHERE id=$1 AND context->>'evidence_policy' IS DISTINCT FROM $2",[job.id,SKU_GALLERY_POLICY]);
  };
  if(!inFlight)await start();
  const production=(sesja:string|null,fresh:string|null,runtime=continueRuntime)=>fleetTurn(s,deps,{continueFrom:sesja,continueRuntime:sesja?runtime:null,tool:'copy_video_step',key:job.id,label:o.label,prompt:videoPrompt(s,`${fresh?VIDEO_FRESH_AFTER_GONE(job,fresh):''}${note}${o.prompt(ctx)}`),timeoutSec:7200});
  let turn;
  try{turn=await production(continueFrom,gone);}
  catch(error){
   if(!(error instanceof RozmowaUsunieta))throw error;
   // Znany wynik bez pracy agenta (koszt środowiska zapisany): tura idzie od nowa pod nowym odciskiem (retry_of_call_id),
   // tak samo jak porażka tury środowiska po „Wznów”. Rezerwacje i numery jobów dostawców zostają w dzienniku.
   await baza().query("UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now(),'continuation_action','conversation_gone') WHERE id=$1 AND status='failed'",[error.callId]);
   await deps.progress(s,s.step??1,`${o.name}: poprzednia rozmowa agenta wygasła w środowisku — ${o.producing} w nowej sesji z zapisanego stanu zlecenia`);
   turn=await production(null,error.sesja);
  }
  const withoutFilm=async(t:{call_id:string})=>{const r=(await baza().query('SELECT manifest FROM ad_copy_jobs WHERE id=$1',[job.id])).rows[0];
   if(!r?.manifest)await deps.discard([t.call_id],'Produkcja zakończyła się bez gotowego filmu. Wznowienie czyta istniejące zlecenia.');return !r?.manifest;};
  // Ponowienie z galerią odebrało turę zleconą jeszcze bez niej (odpowiedź przyszła po końcu sesji): znany wynik, więc
  // w tym samym przebiegu idzie jedna nowa tura z galerią w tej samej rozmowie — jak po usuniętej rozmowie. Operacje dostawców zostają.
  if(await withoutFilm(turn)&&gallery&&inFlight){
   await baza().query("UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now(),'continuation_action','sku_gallery') WHERE id=$1 AND status='failed'",[turn.call_id]);
   await start();
   turn=turn.sesja?await production(String(turn.sesja),null,turn.runtime??'srodowisko'):await production(continueFrom,null);
   await withoutFilm(turn);
  }
 }
 const produced=(await baza().query('SELECT * FROM ad_copy_jobs WHERE id=$1',[job.id])).rows[0];
 if(!produced?.manifest||!produced?.output_asset_id)throw new KnownToolError(`${o.name}: ${produced?.blocker||'agent nie dostarczył zweryfikowanego finalnego filmu'}. Zapisano zlecenia; nie powtórz generacji.`);
 const m=produced.manifest as CopyResult;
 let r:z.infer<typeof reviewSchema>;let callId:string;
 if(self){
  // Ta sama sesja obejrzała cały final, źródło i audio; jej samoocena to dowód odbioru (call_id = tura produkcji).
  await deps.progress(s,s.step??1,`${o.name}: samoocena filmu w sesji produkcji`);
  ({value:r,call_id:callId}=await selfReview(s,deps,job,o,m));
 }else{
  await deps.progress(s,s.step??1,`${o.name}: pełna kontrola scenariusza, audio i ust`);
  const reviewCtx=await copyJobContext(job.id);const reviewSession=await previousReviewSession(s,job);
  const review=await fleetJsonTurn(s,deps,{tool:'copy_video_review',key:job.id,label:o.reviewLabel,schema:reviewSchema,timeoutSec:1800,
   ...(reviewSession?{continueFrom:reviewSession,continueRuntime:'srodowisko'}:{}),prompt:videoPrompt(s,`${reviewSession?VIDEO_REVIEW_AGAIN:''}${videoReviewPrompt(reviewCtx)}`)});
  r=review.value;callId=review.turn.call_id;if(r.sha256!==m.sha256)throw new KnownToolError('Odbiór dotyczył innego filmu.');
 }
 r={...r,product_match:r.product_match&&m.qa.product_matches,brand_match:r.brand_match&&m.qa.brand_matches,scenario_match:r.scenario_match&&m.qa.timeline_matches};
 const issues=reviewIssues(r,m,job);const listen=awaitsListening(r,m,job);
 const ready=r.publication_ready&&!issues.length&&!listen;
 await baza().query("UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1",[produced.output_asset_id,JSON.stringify({copy_job_id:job.id,copy_manifest:m,full_video_review:{...r,publication_ready:ready,issues,call_id:callId,...(self?{reviewer:'agent'}:{})},reference_asset_ids:o.photos,visual_review:{product_match:r.product_match,publication_ready:ready,publication_issues:issues,...(listen?{awaiting_listen:true}:{}),call_id:callId,coverage:'full_video_and_audio',review_version:job.context.version??COPY_VIDEO_VERSION,...(self?{reviewer:'agent'}:{})}})]);
 await baza().query("UPDATE ad_copy_jobs SET status='reviewed',updated_at=now() WHERE id=$1",[job.id]);
 if(job.revision===0&&needsVideoCorrection({...r,publication_ready:ready,issues},operatorListens(job.context))&&(await copyJobContext(job.id)).remaining_budget_usd>=8){
  await deps.progress(s,s.step??1,`${o.name}: poprawka ujęć po ${self?'samoocenie':'niezależnym odbiorze'}`);
  job=await createCopyRevision(job.id);continue;
 }
 return {job,produced,manifest:m,review:r,ready,issues,awaiting_listen:listen};
 }
}
export async function runVideoCopy(s:any,deps:ChainDeps,ad:any,sourceId:string,photos:string[],logo:string|null){
 const source=await getAsset(sourceId,s.product_id);const probe=await probeCopyVideo(source.absolutePath);
 // Nowe sesje kopii (agent_flow=session_v1): film odbiera sama sesja produkcji; polityka zapisana w zleceniu.
 const context={...(s.input?.options?.agent_flow==='session_v1'?{review_policy:SELF_REVIEW_POLICY}:{}),version:COPY_VIDEO_VERSION,production_policy:REFERENCE_FIRST_POLICY,look_policy:OWN_LOOK_POLICY,audio_policy:NATURAL_AUDIO_POLICY,audio_render_policy:PHONE_AUDIO_POLICY,speech_policy:REELS_SPEECH_POLICY,video_policy:COPY_VIDEO_POLICY,reference_policy:SELECTED_SKU_POLICY,evidence_policy:SKU_GALLERY_POLICY,product:s.input.product,brand:s.input.previous?.brand,research:s.input.previous?.research,store:s.input.previous?.store,supplier:creativeSelected(s,{video:true}),supplier_warnings:s.input.previous?.supplier?.warnings??[],ad,format:ad.format||'9:16',photo_ids:photos,logo_id:logo};
 const root=(await baza().query('INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context) VALUES($1,$2,$3,$4,$5) ON CONFLICT(session_id,source_ad_id,revision) DO UPDATE SET session_id=EXCLUDED.session_id RETURNING *',[s.id,String(ad.id),sourceId,probe,context])).rows[0];
 const job=(await baza().query('SELECT * FROM ad_copy_jobs WHERE session_id=$1 AND source_ad_id=$2 ORDER BY revision DESC LIMIT 1',[s.id,String(ad.id)])).rows[0]??root;
 const {job:last,produced,manifest:m,review:r,ready,issues,awaiting_listen}=await produceCopyJob(s,deps,job,{name:`Reklama ${ad.id}`,label:`Kopia filmu ${ad.id}`,selfLabel:`Samoocena filmu ${ad.id}`,reviewLabel:`Odbiór filmu ${ad.id}`,producing:'odtwarzanie całego filmu, ElevenLabs v4 i lip-sync',prompt:copyVideoPrompt,selfReview:isOwnLook(job.context)?`${VIDEO_SELF_REVIEW}\n${OWN_LOOK_REVIEW}`:VIDEO_SELF_REVIEW,photos});
 return {source_ad_id:ad.id,title:m.title,angle:m.title,format:m.aspect_ratio,media_type:'video',asset_id:produced.output_asset_id,source_video_asset_id:sourceId,product_reference_ids:photos,copy_job_id:last.id,copy_pl:{primary_text:m.copy_pl},analysis:{co_sie_dzieje:m.analysis_markdown},scenes:m.scenes,...(m.scene_adaptations?.length?{scene_adaptations:m.scene_adaptations}:{}),duration_seconds:m.duration_s,review:{publication_ready:ready,product_match:r.product_match,speech_style_review:r.speech_style_review,issues,coverage:'full_video_and_audio',...(awaiting_listen?{awaiting_listen:true}:{})}};
}
