import {REFERENCE_FIRST_POLICY} from './copy-video-direct';
import {PHONE_AUDIO_POLICY} from './copy-audio';
import {copyReferenceImage} from './copy-reference-image';
import {PRODUCT_IMAGE_MODEL} from './image-provider';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import {baza} from './db';
import {REELS_SPEECH_POLICY,assertSpeechScript} from './copy-speech';
import {SELECTED_SKU_POLICY,assertSelectedSkuRequest} from './copy-video-references';
import { creditRefusal, providerRetryAt, COPY_RETRY_MESSAGE, CREDIT_REFUSAL_RE } from './copy-retry';
import {assetRoot,getAsset,saveAsset} from './assets';
import {copyJobContext,copyJobFamily,familySessions,filmBudgetLeft,validCopyCapability,finishCopyJob,probeCopyVideo} from './copy-video';
import {isOwnFilm,assertFilmSpeech} from './copy-video-film';
import {supplierMediaIds} from './copy-video-product';
const auth=z.object({job_id:z.string().uuid(),capability:z.string().min(32).max(100)});
const reserve=auth.extend({operation_key:z.string().min(1).max(120),kind:z.enum(['image','video','speech','lipsync','analysis','music','sfx']),provider:z.enum(['higgsfield','elevenlabs','cliproxy']),model:z.string().min(1).max(200),tool:z.string().min(1).max(200),arguments:z.record(z.unknown()),reserved_usd:z.number().nonnegative().max(35)});
const finish=auth.extend({operation_key:z.string().min(1).max(120),status:z.enum(['pending','complete','uncertain','failed']),provider_id:z.string().min(1).max(300).optional(),cost_usd:z.number().nonnegative().optional(),result:z.record(z.unknown()).optional()});
const catalog=[
 {name:'generate_reference_image',description:'Opcjonalna klatka GPT Image 2.5 Sunburst przez bramkę panelu; automatycznie jedno główne zdjęcie SKU, trwały operation_key, bez osobnej rezerwy. Film własny i kopia z własnym wyglądem (look_policy=own-look-v1): reference_asset_ids = do 2 obejrzanych obrazów tego filmu (np. portret osoby, baza miejsca) dla ciągłości. Zwraca asset_id, operation_id i URL do importu w Higgsfield. Sam obejrzyj wynik przed użyciem.',schema:auth.extend({operation_key:z.string().min(1).max(120),prompt:z.string().min(20).max(6000),aspect_ratio:z.enum(['1:1','4:5','9:16','16:9','3:2']),reference_asset_ids:z.array(z.string().uuid()).max(2).optional()})},
 {name:'get_context',description:'Read product/brand, full source video (own film: the author script), photos, final, remaining budget and existing provider receipts. Never re-submit existing operations.',schema:auth},
 {name:'reserve_operation',description:'Persist intent BEFORE paid provider call. Submit only when submit_allowed=true. Model speech must be eleven_v4; image gpt_image_2_5; video Higgsfield. Existing reservations never permit another submit.',schema:reserve},
 {name:'finish_operation',description:'Immediately save real job receipt as pending, then collect same job and mark complete (cost optional/unknown). An unknown result is uncertain, never re-submit.',schema:finish},
 {name:'finish_copy',description:'Accept full-video manifest only after uploaded MP4, full duration/scenes, v4 voice and real lip-sync job receipts.',schema:auth.extend({manifest:z.record(z.unknown())})},
 {name:'report_blocker',description:'Persist concrete unavailable model, missing permission/input or production failure. Keep receipts for recovery.',schema:auth.extend({reason:z.string().min(5).max(4000)})},
];
const fields:any={job_id:{type:'string',format:'uuid'},capability:{type:'string'},prompt:{type:'string',minLength:20,maxLength:6000},aspect_ratio:{type:'string',enum:['1:1','4:5','9:16','16:9','3:2']},operation_key:{type:'string'},kind:{type:'string',enum:['image','video','speech','lipsync','analysis','music','sfx']},provider:{type:'string',enum:['higgsfield','elevenlabs','cliproxy']},model:{type:'string'},tool:{type:'string'},arguments:{type:'object',additionalProperties:true},reserved_usd:{type:'number',minimum:0,maximum:35},status:{type:'string',enum:['pending','complete','uncertain','failed']},provider_id:{type:'string'},cost_usd:{type:'number',minimum:0},result:{type:'object',additionalProperties:true},manifest:{type:'object',additionalProperties:true},reason:{type:'string'},reference_asset_ids:{type:'array',items:{type:'string',format:'uuid'},maxItems:2}};
const optional=['provider_id','cost_usd','result','reference_asset_ids'];
const stable=(v:any):string=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
// Uszkodzony polski tekst w zleceniu (agent na Windows czyta plik domyślnym kodowaniem PowerShella): „r?k?” w rezerwacji
// albo „zwykĹ‚y” w żądaniu do Higgsfield daje płatny render z bełkotem.
const DAMAGED_TEXT=/\uFFFD|\p{Ll}\?\p{Ll}|Ä[…‡™„†˜]|Ĺ[‚„›şĽš»ą]|Ă[ł“]|Å[‚„›º¼»¹š]|Ã[³“]/u;
const TEXT_KEY=/prompt|text|script|caption|napis/i;
/** Pierwszy fragment tekstu (prompt, text, script…) z uszkodzonymi polskimi znakami albo null. */
export function damagedText(value:unknown,key=''):string|null{
 if(typeof value==='string'){if(!TEXT_KEY.test(key)||/^https?:\/\//.test(value))return null;const m=DAMAGED_TEXT.exec(value);return m?value.slice(Math.max(0,m.index-20),m.index+20):null;}
 if(Array.isArray(value)){for(const v of value){const d=damagedText(v,key);if(d)return d;}return null;}
 if(value&&typeof value==='object')for(const [k,v] of Object.entries(value)){const d=damagedText(v,TEXT_KEY.test(k)?k:key);if(d)return d;}
 return null;
}
/** Trwający przebieg agenta tego zlecenia w środowisku wykonawczym: tura produkcji, samooceny albo odbioru z zapisanym uchwytem
 *  sesji środowiska, której panel jeszcze nie odebrał (status reserved). Odebrana tura (complete, failed, abandoned) albo tura
 *  o nieznanym losie (uncertain) już nie pracuje. */
export const LIVE_COPY_RUN_SQL=`SELECT 1 FROM app_calls WHERE session_id=$1 AND tool IN ('copy_video_step','copy_video_review') AND status='reserved'
 AND provider_checkpoint->>'runtime'='srodowisko' AND COALESCE(provider_checkpoint->>'sesja','')<>'' AND arguments->>'step' IN ($2::text,$2::text||'-samoocena') LIMIT 1`;
/**
 * Czy agent zlecenia może zarezerwować nową operację dostawcy. Wdrożenie aplikacji nie zatrzymuje agenta w środowisku, a sesja
 * czeka wtedy w kolejce pasa kopii (limit 1) albo na odbiór po restarcie — agent dostawałby wtedy „Sesja nie jest aktywna”, zgłaszał blokadę i film stawał.
 * Dlatego poza sesją trzymaną przez panel (running) wolno też w sesji chwilowo nietrzymanej (queued, interrupted), dopóki trwa
 * zapisany przebieg agenta TEGO zlecenia. Nigdy po terminie, w sesji anulowanej albo zakończonej, ani po odebranym przebiegu.
 */
async function mayReserve(db:{query:(sql:string,args:any[])=>Promise<any>},session:any,jobId:string){
 if(!session||new Date(session.deadline_at).getTime()<Date.now())return false;
 if(session.status==='running')return true;
 if(!['queued','interrupted'].includes(session.status))return false;
 return !!(await db.query(LIVE_COPY_RUN_SQL,[session.id,jobId])).rowCount;
}
export async function callCopyTool(name:string,args:unknown){
 const t=catalog.find(t=>t.name===name);if(!t)throw Error('Nieznane narzędzie kopii.');const p=t.schema.strict().parse(args) as any;
 if(!validCopyCapability(p.job_id,p.capability))throw Error('Brak dostępu do zlecenia.');
 const row=(await baza().query('SELECT j.*,s.product_id,s.status AS session_status,s.deadline_at FROM ad_copy_jobs j JOIN app_sessions s ON s.id=j.session_id WHERE j.id=$1',[p.job_id])).rows[0];if(!row)throw Error('Nie znaleziono zlecenia.');
 if(name==='get_context')return copyJobContext(p.job_id);
 // Receipt collection must survive the queued/interrupted gap during a rollout.
 // Even cancelled/expired work must retain the result and cost of an existing reservation.
 // A new reservation in that gap needs the agent's own run still in progress (mayReserve).
 if(name!=='finish_operation'&&(!['running','queued','interrupted'].includes(row.session_status)||new Date(row.deadline_at).getTime()<Date.now()))throw Error('Sesja nie jest aktywna. Zachowaj istniejące uchwyty.');
 if(name==='generate_reference_image'){const ctx=await copyJobContext(p.job_id);if(!ctx.product_photo)throw Error('Brak głównego zdjęcia SKU.');return copyReferenceImage(row,{...p,input_url:(id:string)=>ctx.product_photo.url.replace(ctx.product_photo.asset_id,id)},callCopyTool,()=>familyImages(p.job_id));}
 if(name==='finish_copy')return finishCopyJob(p.job_id,p.manifest);
 if(name==='report_blocker'){
  await baza().query("UPDATE ad_copy_jobs SET status='blocked',blocker=$2,updated_at=now() WHERE id=$1 AND status NOT IN ('produced','reviewed')",[p.job_id,p.reason]);
  if(CREDIT_REFUSAL_RE.test(p.reason))await baza().query('UPDATE app_sessions SET provider_retry_at=COALESCE(provider_retry_at,$2),message=$3,updated_at=now() WHERE id=$1',[row.session_id,providerRetryAt(1),COPY_RETRY_MESSAGE]);
  return {recorded:true};
 }
 const c=await baza().connect();try{
  await c.query('BEGIN');const session=(await c.query('SELECT * FROM app_sessions WHERE id=$1 FOR UPDATE',[row.session_id])).rows[0];
  if(name==='reserve_operation'&&!await mayReserve(c,session,p.job_id))throw Error('Sesja nie jest aktywna. Poczekaj na wznowienie; nie wysłano generacji.');
  const fp=`copy:${p.job_id}:${p.operation_key}`;const old=(await c.query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='copy_provider' AND fingerprint=$2",[row.session_id,fp])).rows[0];
  if(name==='reserve_operation'){
   const intent={job_id:p.job_id,operation_key:p.operation_key,kind:p.kind,provider:p.provider,model:p.model,tool:p.tool,arguments:p.arguments};
   if(p.kind==='speech'&&(p.provider!=='elevenlabs'||p.model!=='eleven_v4'))throw Error('Każda mowa wymaga ElevenLabs v4.');
   if(p.kind==='speech'&&(row.context.speech_policy===REELS_SPEECH_POLICY||row.context.audio_render_policy===PHONE_AUDIO_POLICY))assertSpeechScript(p.arguments,row.context.audio_render_policy);
   // Own film: the author closed the words; a synthesis may only say them.
   if(p.kind==='speech'&&isOwnFilm(row.context))assertFilmSpeech(p.arguments?.params,row.context);
   if(p.kind==='sfx'&&(p.provider!=='elevenlabs'||p.model!=='eleven_text_to_sound_v2'))throw Error('Otoczenie wymaga ElevenLabs Sound Effects v2.');
   const proxyImage=(row.context.production_policy===REFERENCE_FIRST_POLICY||isOwnFilm(row.context))&&p.kind==='image'&&p.provider==='cliproxy'&&p.model===PRODUCT_IMAGE_MODEL&&p.tool==='generate_reference_image';
   if(p.reserved_usd===0&&!proxyImage)throw Error('Rezerwa 0 USD dotyczy wyłącznie obrazu z bramki subskrypcyjnej.');
   if(p.provider==='cliproxy'&&!proxyImage)throw Error('Bramka służy wyłącznie opcjonalnym obrazom GPT Image 2.5.');
   if(p.kind==='image'&&!proxyImage&&(p.provider!=='higgsfield'||p.model!=='gpt_image_2_5'))throw Error('Obrazy wymagają GPT Image 2.5.');
   if(p.kind==='video'&&p.provider!=='higgsfield')throw Error('Wideo wymaga Higgsfield MCP.');
   if(p.kind==='video'&&row.context.video_policy){
    if(p.model!==row.context.video_policy.model)throw Error('Wideo wymaga Seedance 2.5, bez zamiennika.');
    // The selfie window of an own film is driven by its v4 speech (audio_references); its native audio is muted in the mix.
    const voiced=isOwnFilm(row.context)&&!!p.arguments?.audio_reference;
    for(const [key,value] of Object.entries(row.context.video_policy))if(!(voiced&&key==='generate_audio')&&p.arguments?.params?.[key]!==value)throw Error(`Seedance 2.5 wymaga ${key}=${value}.`);
   }
   if(['image','video'].includes(p.kind)&&row.context.reference_policy==='all-aliexpress-v1'){
    const refs=z.array(z.object({asset_id:z.string().uuid(),media_id:z.string().min(1)})).parse(p.arguments.product_references);
    const ids:string[]=row.context.photo_ids;
    if(refs.length!==ids.length||new Set(refs.map(r=>r.asset_id)).size!==ids.length||ids.some(id=>!refs.some(r=>r.asset_id===id)))throw Error('Generator musi otrzymać wszystkie zdjęcia AliExpress.');
    if(refs.some(r=>!p.arguments.params?.medias?.some((m:any)=>m.value===r.media_id&&(p.kind!=='video'||m.role==='image_references'))))throw Error('Zdjęcia AliExpress nie są podłączone do requestu generatora.');
   }
   if(['image','video'].includes(p.kind)&&row.context.reference_policy===SELECTED_SKU_POLICY){
    const images=await familyImages(p.job_id,c,isOwnFilm(row.context)?['image','speech']:['image']);
    assertSelectedSkuRequest(p.kind,p.arguments,{...row.context,source_asset_id:row.source_asset_id,source_duration_s:row.source_probe.duration_s},images);
   }
   if(p.kind==='lipsync'&&!/lip.?sync/i.test(p.model))throw Error('Podaj rzeczywisty model lip-sync.');
   if(old){
    const retry=old.status==='failed'&&Number(old.cost_usd)===0&&(old.provider_checkpoint?.credit_retry===true||old.provider_checkpoint?.retry_not_started===true)&&old.provider_checkpoint?.reserve_released===true&&!old.provider_checkpoint?.provider_id;
    // Dowodnie niewysłane zlecenie (odmowa przed startem, historia dostawcy, operatorka): koszt 0, rezerwa zwolniona, bez numeru.
    // Ten sam klucz może wtedy nieść poprawione dokładne żądanie — zamiar bywa ma asset_id panelu zamiast media_id i nie
    // miał promptu, więc nie dało się go wysłać — przy tym samym rodzaju, dostawcy, modelu i narzędziu. Próba idzie do previous_attempts.
    const same=stable(old.arguments)===stable(intent);
    if(!same&&!(retry&&(['kind','provider','model','tool'] as const).every(k=>old.arguments?.[k]===intent[k])))throw Error('Klucz operacji dotyczy innego zamiaru.');
    if(retry&&new Date(old.provider_checkpoint.retry_after).getTime()<=Date.now()){
     const reserved=same?Number(old.reserved_usd):p.reserved_usd;
     const damaged=same?null:damagedText(p.arguments);
     if(damaged)throw Error(`Tekst zlecenia ma uszkodzone polskie znaki („${damaged}”). Nic nie zlecono: wczytaj tekst jako UTF-8 i zarezerwuj ponownie.`);
     if((await c.query("SELECT 1 FROM app_calls WHERE session_id=$1 AND id<>$2 AND tool='copy_provider' AND (status='uncertain' OR (status='reserved' AND NOT COALESCE(provider_checkpoint ? 'provider_id',false))) LIMIT 1",[row.session_id,old.id])).rowCount)throw Error('Najpierw uzgodnij operację bez uchwytu; nie generuj ponownie.');
     if(Number(session.reserved_usd)+reserved>Number(session.budget_usd))throw Error('Osiągnięto limit rezerw kosztu sesji.');
     if(reserved>await filmBudgetLeft(row,c))throw Error('Osiągnięto limit kosztu tego filmu. Zaplanuj realizację w remaining_budget_usd; nic nie zlecono.');
     // reserved_at otwiera nowe okno uzgadniania (copy-reconcile.ts): utracona odpowiedź tej próby nie jest sprawdzana oknem poprzedniej.
     const previous={status:old.status,error:old.error,result:old.result,cost_usd:old.cost_usd,reserved_usd:old.reserved_usd,reserved_at:old.provider_checkpoint?.reserved_at??old.created_at,finished_at:old.finished_at,
      provider_checkpoint:Object.fromEntries(Object.entries(old.provider_checkpoint).filter(([k])=>k!=='previous_attempts')),...(same?{}:{arguments:old.arguments})};
     const next=(await c.query(`UPDATE app_calls SET status='reserved',result=NULL,error=NULL,cost_usd=NULL,finished_at=NULL,arguments=$2,reserved_usd=$3,
      provider_checkpoint=(provider_checkpoint-'retry_not_started'-'credit_retry'-'retry_after'-'reconcile'-'operator_not_started_at')||jsonb_build_object('reserve_released',false,'reserved_at',now(),
      'previous_attempts',COALESCE(provider_checkpoint->'previous_attempts','[]'::jsonb)||jsonb_build_array($4::jsonb)) WHERE id=$1 RETURNING *`,[old.id,intent,reserved,JSON.stringify(previous)])).rows[0];
     await c.query('UPDATE app_sessions SET reserved_usd=reserved_usd+$2,provider_retry_at=NULL,updated_at=now() WHERE id=$1',[row.session_id,reserved]);
     await c.query('COMMIT');return {...next,submit_allowed:true};
    }
    await c.query('COMMIT');return {...old,submit_allowed:false,...(retry?{retry_after:old.provider_checkpoint.retry_after}: {})};
   }
   const damaged=damagedText(p.arguments);
   if(damaged)throw Error(`Tekst zlecenia ma uszkodzone polskie znaki („${damaged}”). Nic nie zlecono: wczytaj tekst jako UTF-8 i zarezerwuj ponownie.`);
   if((await c.query("SELECT 1 FROM app_calls WHERE session_id=$1 AND tool='copy_provider' AND (status='uncertain' OR (status='reserved' AND NOT COALESCE(provider_checkpoint ? 'provider_id',false))) LIMIT 1",[row.session_id])).rowCount)throw Error('Najpierw uzgodnij operację bez uchwytu; nie generuj ponownie.');
   if(Number(session.reserved_usd)+p.reserved_usd>Number(session.budget_usd))throw Error('Osiągnięto limit rezerw kosztu sesji.');
   if(p.reserved_usd>await filmBudgetLeft(row,c))throw Error('Osiągnięto limit kosztu tego filmu. Zaplanuj realizację w remaining_budget_usd; nic nie zlecono.');
   const op=(await c.query("INSERT INTO app_calls(id,session_id,tool,fingerprint,arguments,paid,reserved_usd,status) VALUES($1,$2,'copy_provider',$3,$4,true,$5,'reserved') RETURNING *",[randomUUID(),row.session_id,fp,intent,p.reserved_usd])).rows[0];
   await c.query('UPDATE app_sessions SET reserved_usd=reserved_usd+$2,updated_at=now() WHERE id=$1',[row.session_id,p.reserved_usd]);await c.query('COMMIT');return {...op,submit_allowed:true};
  }
  if(!old)throw Error('Brak trwałej rezerwacji.');
  if(old.status==='complete'){await c.query('COMMIT');return old;}
  const receipt=old.provider_checkpoint?.provider_id;
  if(receipt&&p.provider_id&&receipt!==p.provider_id)throw Error('Nie można zmienić jobu dostawcy.');
  if(['pending','complete'].includes(p.status)&&!receipt&&!p.provider_id)throw Error('Zapisz prawdziwy job ID dostawcy.');
  // Dostawca odmówił, zanim cokolwiek uruchomił („Error starting generation: Out of credits”, bez job ID) — to znany
  // wynik bez kosztu, nie nieznany (wiertło — taka odmowa zablokowała „Skopiuj od nowa”).
  const unsent=['uncertain','failed'].includes(p.status)&&!receipt&&!p.provider_id;
  const notSent=unsent&&panelNotSent(old.arguments,p.result);
  const refused=unsent&&(refusedBeforeStart(p.result)||notSent);
  if(refused&&old.status==='failed'&&old.provider_checkpoint?.reserve_released){await c.query('COMMIT');return old;}
  const status=p.status==='pending'?'reserved':refused?'failed':p.status;if(refused)p.cost_usd=0;
  const creditRetry=refused&&creditRefusal(p.result);
  const attempt=Number(old.provider_checkpoint?.credit_refusals??0)+1;
  const retryAfter=creditRetry?providerRetryAt(attempt):null;
  // Niewysłane przez sam panel: ten sam klucz od razu do ponowienia (jak po potwierdzeniu operatorki), bez czekania na kredyty.
  const retryHere=notSent&&!creditRetry;
  const op=(await c.query("UPDATE app_calls SET status=$2,provider_checkpoint=COALESCE(provider_checkpoint,'{}')||$3::jsonb,result=COALESCE($4,result),cost_usd=COALESCE($5,cost_usd),finished_at=CASE WHEN $2='reserved' THEN NULL ELSE now() END WHERE id=$1 RETURNING *",[old.id,status,JSON.stringify({...(p.provider_id?{provider_id:p.provider_id}:{}),receipt_updated_at:new Date().toISOString(),...(refused?{reserve_released:true}:{}),...(creditRetry?{credit_retry:true,credit_refusals:attempt,retry_after:retryAfter}: {}),...(retryHere?{retry_not_started:true,retry_after:new Date().toISOString()}:{})}),p.result??null,p.cost_usd??null])).rows[0];
  if(refused)await c.query('UPDATE app_sessions SET reserved_usd=GREATEST(0,reserved_usd-$2),updated_at=now() WHERE id=$1',[row.session_id,old.reserved_usd]);
  if(creditRetry)await c.query('UPDATE app_sessions SET provider_retry_at=$2,message=$3,updated_at=now() WHERE id=$1',[row.session_id,retryAfter,COPY_RETRY_MESSAGE]);
  if(status==='complete'&&op.cost_usd!=null&&Number(op.cost_usd)>Number(old.reserved_usd))await c.query('UPDATE app_sessions SET reserved_usd=reserved_usd+$2 WHERE id=$1',[row.session_id,Number(op.cost_usd)-Number(old.reserved_usd)]);
  if(status==='complete')await c.query('UPDATE app_sessions SET generation_usd=generation_usd+$2,unknown_cost=unknown_cost OR $3,updated_at=now() WHERE id=$1',[row.session_id,op.cost_usd??0,op.cost_usd==null]);
  if(status==='uncertain'||status==='failed'&&p.cost_usd==null)await c.query('UPDATE app_sessions SET unknown_cost=true WHERE id=$1',[row.session_id]);
  // Dostawca dostał inny (zepsuty) tekst niż rezerwacja — zlecenie jest opłacone, ale wynik nie nadaje się do użycia.
  const received=['pending','complete'].includes(p.status)&&!damagedText(old.arguments)?damagedText(p.result):null;
  if(received)await c.query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||jsonb_build_object('text_encoding_error',$2::text) WHERE id=$1",[old.id,received]);
  await c.query('COMMIT');return received?{...op,encoding_error:`Dostawca dostał polski tekst z uszkodzonymi znakami („${received}”), choć rezerwacja była poprawna. Ten wynik nie nadaje się do użycia; przed kolejnym zleceniem wysyłaj JSON jako UTF-8.`}:op;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** Completed and pending image operations of the whole job family (a film fix inherits the earlier session's images). */
/** Generated inputs of a job family: images, and for an own film also its speech (the selfie window's audio_references). */
async function familyImages(jobId:string,db:{query:(sql:string,args:any[])=>Promise<any>}=baza(),kinds:string[]=['image']){
 const family=await copyJobFamily(jobId,db);
 return (await db.query("SELECT id,arguments,status,provider_checkpoint,result FROM app_calls WHERE session_id=ANY($1::uuid[]) AND tool='copy_provider' AND arguments->>'job_id'=ANY($2::text[]) AND arguments->>'kind'=ANY($3::text[])",[familySessions(family),family.map(j=>j.id),kinds])).rows;
}
// Higgsfield also answers a prompt with a preset recommendation and „No job submitted”: nothing ran, the reserve is free.
export const REFUSED_BEFORE_START_RE='error starting generation|out of credits|insufficient credits|no job submitted';
// Obraz bramki panelu (cliproxy, rezerwa 0 USD), którego panel nie wysłał do generatora (copy-reference-image.ts: błąd przed
// wysłaniem, panel_not_sent). Tylko ta ścieżka: zgłoszenie płatnego dostawcy nie zwalnia rezerwy na samo słowo agenta.
export const panelNotSent=(intent:any,r:any)=>intent?.provider==='cliproxy'&&intent?.tool==='generate_reference_image'&&r?.panel_not_sent===true&&!r?.provider_id;
// Maszyna zapisuje odmowę różnie ({ok:false,error:{…}} albo {provider_error:{…},provider_id_returned:false}) — liczy się treść
// odmowy dostawcy i brak numeru zlecenia (inaczej zostają „uncertain” mimo braku kredytów).
export const refusedBeforeStart=(r:any)=>!!r&&r.provider_id_returned!==true&&!r.provider_id&&new RegExp(REFUSED_BEFORE_START_RE,'i').test(JSON.stringify(r));
/** Unresolved intents need evidence for their exact operation; nearby refusals prove nothing about them. */
export async function stuckProviderOps(sessionId:string){
 const {rows}=await baza().query(`SELECT c.id,c.created_at,c.arguments->>'model' AS model,c.arguments->>'provider' AS provider,c.arguments->>'kind' AS kind FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
  WHERE c.session_id=$1 AND c.tool='copy_provider' AND c.status IN ('reserved','uncertain') AND NOT (COALESCE(c.provider_checkpoint,'{}'::jsonb) ? 'provider_id')
  AND COALESCE((c.provider_checkpoint->>'reserved_at')::timestamptz,c.created_at)<now()-interval '2 hours' AND s.status NOT IN ('running','queued') ORDER BY c.created_at`,[sessionId]);
 return rows.map(op=>({...op,refusals:[]}));
}
/** Operatorka potwierdza, że dostawca nie zrobił zlecenia bez numeru zadania: koszt 0, wpis w księdze, kopię można wznowić. */
export async function settleProviderNotStarted(sessionId:string,callId:string){
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  // Use the reservation lock order, and recheck eligibility while holding it: a
  // receipt or a resumed session may have arrived since the panel was loaded.
  const session=(await c.query('SELECT status FROM app_sessions WHERE id=$1 FOR UPDATE',[sessionId])).rows[0];
  if(!session||['running','queued'].includes(session.status))throw new Error('To zlecenie nie czeka już na potwierdzenie albo kopia nadal pracuje. Odśwież widok.');
  const old=(await c.query(`SELECT reserved_usd,provider_checkpoint FROM app_calls WHERE id=$1 AND session_id=$2
   AND tool='copy_provider' AND status IN ('reserved','uncertain') AND COALESCE((provider_checkpoint->>'reserved_at')::timestamptz,created_at)<now()-interval '2 hours'
   AND NOT (COALESCE(provider_checkpoint,'{}'::jsonb) ? 'provider_id') FOR UPDATE`,[callId,sessionId])).rows[0];
  if(!old)throw new Error('To zlecenie nie czeka już na potwierdzenie. Odśwież widok.');
  const r=await c.query(`UPDATE app_calls SET status='failed',cost_usd=0,finished_at=now(),error='Operatorka potwierdziła: dostawca nie przyjął tego zlecenia (brak numeru zadania).',
   provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('operator_not_started_at',now(),'retry_not_started',true,'reserve_released',true,'retry_after',now()) WHERE id=$1 AND session_id=$2 AND tool='copy_provider' AND status IN ('reserved','uncertain')
   AND NOT (COALESCE(provider_checkpoint,'{}'::jsonb) ? 'provider_id') RETURNING id`,[callId,sessionId]);
  if(!r.rowCount)throw new Error('To zlecenie nie czeka już na potwierdzenie. Odśwież widok.');
  // Ponowna próba tym samym kluczem ma własny wpis w księdze (pierwsza bez numeru — jak dotąd).
  const attempt=Array.isArray(old.provider_checkpoint?.previous_attempts)?old.provider_checkpoint.previous_attempts.length:0;
  await c.query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'controller',$2,'{}','complete',$3,now())",[sessionId,`provider-not-started-${callId}${attempt?`-${attempt+1}`:''}`,{operator:'provider_not_started',call_id:callId,attempt:attempt+1}]);
  await c.query("UPDATE app_sessions SET reserved_usd=GREATEST(0,reserved_usd-$2),message='Operatorka potwierdziła, że dostawca nie zrobił zlecenia. Kopię można wznowić.',updated_at=now() WHERE id=$1",[sessionId,old.provider_checkpoint?.reserve_released?0:old.reserved_usd]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 return {ok:true};
}
export async function copyMcp(req:Request){
 if(req.method!=='POST')return new Response(null,{status:405});const b=await req.json();const reply=(result:any)=>Response.json({jsonrpc:'2.0',id:b.id??null,result});
 if(b.method?.startsWith('notifications/'))return new Response(null,{status:202});
 if(b.method==='initialize')return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'ad-copy',version:'1.0.0'}});
 if(b.method==='ping')return reply({});
 if(b.method==='tools/list')return reply({tools:catalog.map(t=>{const names=Object.keys(t.schema.shape);return {name:t.name,description:t.description,inputSchema:{type:'object',properties:Object.fromEntries(names.map(k=>[k,fields[k]])),required:names.filter(k=>!optional.includes(k)),additionalProperties:false}};})});
 if(b.method==='tools/call')try{const result=await callCopyTool(b.params?.name,b.params?.arguments);return reply({content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,isError:false});}catch(e){return reply({content:[{type:'text',text:e instanceof Error?e.message:'Błąd kopii'}],isError:true});}
 return Response.json({jsonrpc:'2.0',id:b.id??null,error:{code:-32601,message:'Method not found'}});
}
export async function copyFile(req:Request,id:string,file:string){
 if(!validCopyCapability(id,new URL(req.url).searchParams.get('capability')||''))return Response.json({error:'Brak dostępu'},{status:401});
 const row=(await baza().query('SELECT j.*,s.product_id,s.status AS session_status,s.deadline_at FROM ad_copy_jobs j JOIN app_sessions s ON s.id=j.session_id WHERE j.id=$1',[id])).rows[0];if(!row)return new Response(null,{status:404});
 if(file!=='output'){
  if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405});
  const family=await copyJobFamily(id);
  const generated=(await baza().query("SELECT 1 FROM app_calls WHERE session_id=ANY($1::uuid[]) AND tool='copy_provider' AND status='complete' AND arguments->>'kind'='image' AND arguments->>'job_id'=ANY($2::text[]) AND result->>'asset_id'=$3",[familySessions(family),family.map(j=>j.id),file])).rowCount;
  // Reading covers every AliExpress photo and video of the offer (product_understanding); generation stays on the selected SKU.
  if(![row.source_asset_id,...row.context.photo_ids,...supplierMediaIds(row.context),row.context.logo_id,...(row.context.output_history??[]).map((x:any)=>x.asset_id),...family.map(j=>j.output_asset_id)].includes(file)&&!generated)return new Response(null,{status:403});
  const a=await getAsset(file,row.product_id);return new Response(req.method==='HEAD'?null:await readFile(a.absolutePath),{headers:{'content-type':a.mime_type,'cache-control':'private,no-store'}});
 }
 if(req.method!=='POST')return new Response(null,{status:405});if(!['running','queued','interrupted'].includes(row.session_status)||new Date(row.deadline_at).getTime()<Date.now())return new Response(null,{status:409});
 const bytes=Buffer.from(await req.arrayBuffer()),sha=createHash('sha256').update(bytes).digest('hex');if(bytes.length>120*1024*1024||bytes.length<1024||sha!==req.headers.get('x-content-sha256'))return Response.json({error:'Niepoprawny plik lub SHA256'},{status:422});
 // Wgranie filmu: zapis pliku (do 120 MB) i ffprobe (do 30 s) szły w transakcji z blokadą sesji i zlecenia, a saveAsset
 // brał drugie połączenie z puli. Teraz te same warunki sprawdzamy dwa razy: bez blokady (szybka odpowiedź, zanim zapiszemy plik)
 // i pod blokadą tuż przed krótkim zapisem; plik i ffprobe są pomiędzy, poza transakcją. Odmowa pod blokadą (np. równoległe
 // wgranie innej wersji) i błąd ffprobe usuwają zasób utworzony tym wgraniem razem z plikiem (druga runda: dotąd
 // zostawał nieprzypięty zasób do 120 MB); zasób, który już był (to samo SHA), albo przypięty do zlecenia — zostaje.
 const gate=async(q:{query:(sql:string,args:any[])=>Promise<any>},lock:boolean):Promise<{response:Response}|{current:any;oldSha:string|null}>=>{
  // saveAsset inserts an FK to this session. NO KEY UPDATE serializes state changes while allowing that insert's KEY SHARE lock.
  const session=(await q.query(`SELECT status,deadline_at FROM app_sessions WHERE id=$1${lock?' FOR NO KEY UPDATE':''}`,[row.session_id])).rows[0];
  if(!['running','queued','interrupted'].includes(session.status)||new Date(session.deadline_at).getTime()<Date.now())return {response:new Response(null,{status:409})};
  const current=(await q.query(`SELECT * FROM ad_copy_jobs WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0];
  let oldSha:string|null=null;
  if(current.output_asset_id){
   oldSha=(await q.query('SELECT sha256 FROM app_assets WHERE id=$1',[current.output_asset_id])).rows[0].sha256;
   if(oldSha===sha)return {response:Response.json({asset_id:current.output_asset_id})};
   if(current.manifest||['produced','reviewed'].includes(current.status))return {response:Response.json({error:'Nie można nadpisać zatwierdzonego filmu'},{status:409})};
   if(req.headers.get('x-replaces-sha256')!==oldSha)return {response:Response.json({error:'Podmiana wersji roboczej wymaga aktualnego x-replaces-sha256 z get_context.'},{status:409})};
  }else if(req.headers.has('x-replaces-sha256'))return {response:Response.json({error:'Wersja robocza zmieniła się. Odśwież get_context.'},{status:409})};
  return {current,oldSha};
 };
 const before=await gate(baza(),false);if('response' in before)return before.response;
 const known=Boolean((await baza().query("SELECT 1 FROM app_assets WHERE product_id=$1 AND kind='generated' AND sha256=$2",[row.product_id,sha])).rowCount);
 const a=await saveAsset(row.product_id,row.session_id,{bytes,name:isOwnFilm(row.context)?`${row.source_ad_id}-r${row.revision}.mp4`:`kopia-${row.source_ad_id}.mp4`,mimeType:'video/mp4',kind:'generated',metadata:{provider:'higgsfield',copy_job_id:id,purpose:'creative',reference_asset_ids:row.context.photo_ids,rights:'original_generated',needs_product_review:true,...(before.current.output_asset_id?{replaces_asset_id:before.current.output_asset_id}:{})}});
 // Zasób utworzony tym wgraniem, którego żadne zlecenie nie wskazuje: wiersz usunięty (db — także w transakcji pod blokadą), plik po nim.
 const dropNew=async(db:{query:(sql:string,args:any[])=>Promise<any>})=>known?null:((await db.query('DELETE FROM app_assets a WHERE a.id=$1 AND NOT EXISTS(SELECT 1 FROM ad_copy_jobs j WHERE j.output_asset_id=a.id) RETURNING storage_key',[a.id])).rows[0]?.storage_key as string|undefined)??null;
 const dropFile=async(key:string|null)=>{if(key)await rm(join(assetRoot(),key),{force:true});};
 const cleanupFailed=(e:unknown)=>console.error(JSON.stringify({event:'copy.upload.cleanup_failed',jobId:id,assetId:a.id,error:e instanceof Error?e.message:String(e)}));
 let probe:Awaited<ReturnType<typeof probeCopyVideo>>;
 try{probe=await probeCopyVideo((await getAsset(a.id,row.product_id)).absolutePath);}
 catch(e){await dropNew(baza()).then(dropFile).catch(cleanupFailed);throw e;}
 const c=await baza().connect();try{
  await c.query('BEGIN');
  const locked=await gate(c,true);
  if('response' in locked){
   let key:string|null=null;try{key=await dropNew(c);await c.query('COMMIT');}catch(e){key=null;cleanupFailed(e);await c.query('ROLLBACK').catch(()=>{});}
   await dropFile(key).catch(cleanupFailed);
   return locked.response;
  }
  const {current,oldSha}=locked;
  await c.query("UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1",[a.id,JSON.stringify({width:probe.width,height:probe.height,duration_seconds:probe.duration_s})]);
  const history=oldSha?[...(current.context.output_history??[]),{asset_id:current.output_asset_id,sha256:oldSha,replaced_at:new Date().toISOString()}]:current.context.output_history??[];
  await c.query("UPDATE ad_copy_jobs SET output_asset_id=$2,context=jsonb_set(context,'{output_history}',$3::jsonb),updated_at=now() WHERE id=$1",[id,a.id,JSON.stringify(history)]);
  await c.query('COMMIT');return Response.json({asset_id:a.id,sha256:sha,...probe});
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

export async function copyUploadAuthorized(req:Request){const u=new URL(req.url),id=u.pathname.match(/^\/api\/ad-copy\/([a-f0-9-]{36})\/output$/)?.[1];if(!id||!validCopyCapability(id,u.searchParams.get('capability')||''))return false;return !!(await baza().query("SELECT 1 FROM ad_copy_jobs j JOIN app_sessions s ON s.id=j.session_id WHERE j.id=$1 AND s.status IN ('running','queued','interrupted') AND s.deadline_at>now()",[id])).rowCount;}
