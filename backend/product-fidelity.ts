import { baza } from './db';
import { parseJsonReply } from './fleet-chain';
import { KnownToolError, type Asset, type ToolContext } from './types';
import { isInspectionTarget } from './inspection-scope';
import {speechStyleIssues,speechStyleReviewSchema} from './copy-speech';
import {SELF_REVIEW_POLICY} from './copy-video-prompt';

/** Requires an actual positive comparison of this immutable file and its source product. */
export async function assertReviewedProductAsset(asset:Asset,ctx:Pick<ToolContext,'productId'|'getAsset'>){
 const review=asset.metadata?.visual_review;
 const fail=(reason:string)=>new KnownToolError(`Materiał „${asset.name}”: ${reason} Oceń zapisany plik ze źródłowym produktem przez inspect_media. Brak nowej oceny nie wymaga automatycznej regeneracji.`);
 if(review?.product_match===false)throw fail('ocena wizualna odrzuciła zgodność produktu.');
 if(review?.product_match!==true||typeof review.call_id!=='string'||!/^[0-9a-f-]{36}$/i.test(review.call_id))throw fail('brak pozytywnej porównawczej oceny produktu.');
 if(review.publication_ready!==true)throw fail(review.publication_ready===false?`materiał nie jest gotowy do publikacji: ${(review.publication_issues??[]).join('; ').slice(0,500)}`:'brak oceny gotowości do publikacji; wcześniejsza kontrola geometrii nie obejmowała tekstów i obietnic.');
 if(review.coverage==='full_video_and_audio'){
  // Odbiór: dawna tura copy_video_review albo samoocena z końcowej odpowiedzi sesji produkcji TEGO zlecenia (review_policy).
  const {rows}=await baza().query(`SELECT c.result,j.manifest,j.context,j.output_asset_id FROM app_calls c JOIN ad_copy_jobs j ON j.session_id=c.session_id JOIN app_sessions s ON s.id=c.session_id WHERE c.id=$1 AND c.status='complete' AND j.id=$2 AND s.product_id=$3
   AND (c.tool='copy_video_review' OR c.tool='copy_video_step' AND j.context->>'review_policy'=$4 AND c.arguments->>'step' IN (j.id::text,j.id::text||'-samoocena'))`,[review.call_id,asset.metadata?.copy_job_id,ctx.productId,SELF_REVIEW_POLICY]);
  const row=rows[0];let r:any;try{r=parseJsonReply(row?.result?.odpowiedz);}catch{throw fail('brak pełnego odbioru filmu.');}
  const scenes=row?.manifest?.scenes??[];
  const style=speechStyleReviewSchema.safeParse(r.speech_style_review);
  if(speechStyleIssues(row?.context?.speech_policy,scenes,style.success?style.data:undefined).length)throw fail('niezależny odbiór nie potwierdza języka i sposobu mówienia w reelsie.');
  if(row.output_asset_id!==asset.id||r.sha256!==row.manifest?.sha256||r.full_source_watched!==true||r.full_final_watched!==true||r.product_match!==true||r.brand_match!==true||r.scenario_match!==true||r.publication_ready!==true||!Array.isArray(r.issues)||r.issues.length||scenes.some((s:any)=>s.speech.trim())&&r.audio_checked!==true||scenes.some((s:any)=>s.speaking_face&&s.speech.trim())&&r.lipsync_checked!==true)throw fail('pełny odbiór nie potwierdza tego filmu.');
  for(const id of row.context.photo_ids){const source=await ctx.getAsset(id);if(source.kind==='source'&&source.mime_type.startsWith('image/'))return;}
  throw fail('brak rzeczywistych zdjęć produktu w pełnym odbiorze.');
 }
 // The metadata pointer is convenient for UI but is not itself proof: inspect
 // must have returned a completed result for this product, observing both files.
 const {rows}=await baza().query(`SELECT c.result FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
   WHERE c.id=$1 AND s.product_id=$2 AND c.tool='inspect_media' AND c.status='complete'`,[review.call_id,ctx.productId]);
 const result=rows[0]?.result;const observed=new Set((result?.observed??[]).map((item:any)=>item.asset_id));
 if(result?.result?.product_match!==true||!observed.has(asset.id))throw fail('zapisana ocena nie potwierdza obejrzenia i zgodności tego pliku.');
 if(!await isInspectionTarget(result,asset.id,ctx))throw fail('ten plik nie był jednoznacznym celem zapisanej oceny; mógł występować tylko jako referencja.');
 if(result.result.publication_ready!==true||!Array.isArray(result.result.publication_issues)||result.result.publication_issues.length)throw fail('zapisana ocena nie potwierdza gotowości do publikacji bez zastrzeżeń.');
 const references=(a:Asset)=>[...(Array.isArray(a.metadata?.reference_asset_ids)?a.metadata.reference_asset_ids:[]),a.metadata?.image_asset_id,...(Array.isArray(a.metadata?.scenes)?a.metadata.scenes.map((scene:any)=>scene.asset_id):[])].filter((id):id is string=>typeof id==='string');
 const pending=references(asset).map(id=>({id,depth:1}));const visited=new Set([asset.id]);
 while(pending.length){
  const {id,depth}=pending.shift()!;if(visited.has(id))continue;visited.add(id);
  let source:Asset;try{source=await ctx.getAsset(id);}catch{continue;}
  if(source.kind==='source'&&/^(image|video)\//.test(source.mime_type)&&observed.has(id))return;
  if(depth<4)pending.push(...references(source).map(id=>({id,depth:depth+1})));
 }
 throw fail('ocena nie obejmuje źródłowego produktu z referencji tego materiału.');
}
