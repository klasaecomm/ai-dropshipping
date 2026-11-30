import {REFERENCE_FIRST_POLICY,assertReferenceFirstRequest,assertReferenceFirstManifest} from './copy-video-direct';
import {z} from 'zod';
import {SOURCE_PACED_NATIVE_POLICY} from './copy-video-production';
import {isOwnFilm,assertOwnFilmRequest,assertOwnFilmManifest} from './copy-video-film';

export const SELECTED_SKU_POLICY='selected-sku-shots-v2';
export const MAX_COPY_SHOT_SECONDS=8;
const id=z.string().min(1);
const review=z.array(z.object({asset_id:id,role:z.enum(['selected','compatible','other_variant','uncertain']),evidence:z.string().min(10)})).min(1);
const reference=z.object({asset_id:id,media_id:id});
const checkedImage=z.object({operation_id:id,media_id:id,product_matches:z.literal(true),evidence:z.string().min(20)});
const input=z.object({
 reference_review:review,
 product_references:z.array(reference).min(1),
 continuity_references:z.array(checkedImage).default([]),
 start_frame:checkedImage.optional(),
 motion_reference:z.object({asset_id:id,media_id:id,source_start:z.number().nonnegative(),source_end:z.number().positive(),evidence:z.string().min(20)}).optional(),
 shot:z.object({id,source_start:z.number().nonnegative(),source_end:z.number().positive(),action:z.string().min(10),framing:z.string().min(10)}).optional(),
 params:z.object({medias:z.array(z.object({value:id,role:id})),duration:z.number().optional(),aspect_ratio:z.string().optional()}).passthrough(),
});
type Context={photo_ids:string[];supplier?:{selected_image_asset_id?:string;assets?:any[]};source_duration_s:number;source_asset_id?:string;production_policy?:string};
/** Inspection covers the full gallery; generation sees only explicitly compatible SKU views.
 * A board's product_references enumerate every source image it contains. Visual evidence is
 * still the agent's responsibility: a declared mapping cannot prove the board's pixels. */
export function assertSelectedSkuRequest(kind:'image'|'video',raw:unknown,context:Context,images:any[]){
 if(context.production_policy===REFERENCE_FIRST_POLICY)return assertReferenceFirstRequest(kind,raw,context,images);
 if(isOwnFilm(context))return assertOwnFilmRequest(kind,raw,context,images);
 const a=input.parse(raw),ids=context.photo_ids,selected=context.supplier?.selected_image_asset_id;
 if(!selected||!ids.includes(selected))throw Error('Brak definitywnego zdjęcia wybranego SKU. Nie zgaduj wariantu.');
 if(a.reference_review.length!==ids.length||new Set(a.reference_review.map(r=>r.asset_id)).size!==ids.length||ids.some(x=>!a.reference_review.some(r=>r.asset_id===x)))throw Error('Obejrzyj i opisz wszystkie zdjęcia oferty przed wyborem referencji.');
 const anchor=a.reference_review.filter(r=>r.role==='selected');
 if(anchor.length!==1||anchor[0].asset_id!==selected)throw Error('Definitywna referencja musi wskazywać wybrany SKU.');
 const negative=new Set((context.supplier?.assets??[]).filter(x=>x.metadata?.other_variant_only===true).map(x=>x.id??x.asset_id));
 const allowed=new Set(a.reference_review.filter(r=>['selected','compatible'].includes(r.role)).map(r=>r.asset_id));
 if([...allowed].some(x=>negative.has(x)))throw Error('Zdjęcie innego wariantu nie może być referencją generatora.');
 const refs=a.product_references;
 if(new Set(refs.map(r=>r.asset_id)).size!==refs.length||!refs.some(r=>r.asset_id===selected)||refs.some(r=>!allowed.has(r.asset_id)))throw Error('Generator dostaje wyłącznie wybrany SKU i potwierdzone zgodne widoki, bez innych lub niepewnych wariantów.');
 // Boards may share a media_id, but none of their declared source images may be excluded.
 const productMedia=new Set(refs.map(r=>r.media_id));
 if(refs.some(r=>!a.params.medias.some(m=>m.value===r.media_id&&m.role==='image_references')))throw Error('Wybrane zdjęcia SKU nie są podłączone do generatora.');
 const continuity=[...a.continuity_references,...(a.start_frame?[a.start_frame]:[])];
 for(const r of continuity){
  if(productMedia.has(r.media_id))throw Error('Referencja aktora lub klatki nie zastępuje zdjęcia SKU.');
  if(!images.some(c=>c.id===r.operation_id&&c.status==='complete'&&c.arguments?.kind==='image'&&c.arguments?.provider==='higgsfield'&&c.provider_checkpoint?.provider_id===r.media_id))throw Error('Klatka lub aktor wymaga ukończonego obrazu z tej rodziny reklamy.');
 }
 const continuityMedia=new Set(continuity.map(r=>r.media_id));
 const motion=a.motion_reference;
 const native=kind==='video'&&context.production_policy===SOURCE_PACED_NATIVE_POLICY;
 if(motion&&(!native||motion.asset_id!==context.source_asset_id||!a.shot||Math.abs(motion.source_start-a.shot.source_start)>.15||Math.abs(motion.source_end-a.shot.source_end)>.15))throw Error('Referencja ruchu musi pochodzić z właściwego filmu i zakresu sceny.');
 if(native&&(!motion||a.params.medias.filter(m=>m.role==='video_references').length!==1||!a.params.medias.some(m=>m.role==='video_references'&&m.value===motion.media_id)))throw Error('Podłącz odpowiadający scenie klip źródła jako video_references.');
 if(a.params.medias.some(m=>m.role==='video_references'?!(native&&motion&&m.value===motion.media_id):!['image_references','start_image'].includes(m.role)||!(productMedia.has(m.value)||continuityMedia.has(m.value))))throw Error('Request zawiera nieocenioną referencję. Źródło konkurenta służy analizie scenariusza, nie wyglądowi produktu.');
 if(a.continuity_references.some(r=>!a.params.medias.some(m=>m.role==='image_references'&&m.value===r.media_id)))throw Error('Referencja ciągłości nie jest podłączona.');
 if(kind==='video'){
  const shot=a.shot;
  if(!shot||shot.source_end<=shot.source_start||shot.source_end>context.source_duration_s+.15)throw Error('Ujęcie wymaga prawidłowego zakresu scenariusza źródła.');
  if(!a.params.duration||a.params.duration<4||a.params.duration>MAX_COPY_SHOT_SECONDS)throw Error(`Generuj pojedyncze ujęcia po 4–${MAX_COPY_SHOT_SECONDS} s; cały film składa montaż.`);
  if(shot.source_end-shot.source_start>a.params.duration+.15)throw Error('Ujęcie nie pokrywa planowanego czasu; podziel długą scenę bez pętli i zamrażania.');
  if(!['21:9','16:9','4:3','1:1','3:4','9:16'].includes(a.params.aspect_ratio??''))throw Error('Wybierz jawny obsługiwany format ujęcia; 4:5 przygotuj przez kadrowanie w montażu.');
  if(!a.start_frame||a.params.medias.filter(m=>m.role==='start_image').length!==1||!a.params.medias.some(m=>m.role==='start_image'&&m.value===a.start_frame!.media_id))throw Error('Film wymaga sprawdzonej klatki startowej podłączonej jako start_image.');
 }else if(a.start_frame||a.params.medias.some(m=>m.role==='start_image'))throw Error('Generator klatki przyjmuje zdjęcia jako image_references.');
 return a;
}

/** New manifests describe actual references and bind final scene times to a reserved shot. */
export function assertSelectedSkuManifest(manifest:any,context:any,calls:any[]){
 if(context.production_policy===REFERENCE_FIRST_POLICY)return assertReferenceFirstManifest(manifest,context,calls);
 if(isOwnFilm(context))return assertOwnFilmManifest(manifest,context,calls);
 const selected=context.supplier?.selected_image_asset_id;
 for(const scene of manifest.scenes){
  const call=calls.find(c=>c.status==='complete'&&c.arguments?.kind==='video'&&c.provider_checkpoint?.provider_id===scene.video_job.id);
  const args=call?.arguments?.arguments;
  if(!args?.shot||scene.shot_id!==args.shot.id||Math.abs(scene.start-args.shot.source_start)>.15||Math.abs(scene.end-args.shot.source_end)>.15)throw Error('Scena finalu musi odpowiadać zarezerwowanemu ujęciu i jego zakresowi montażu.');
  const refs=args.product_references?.map((r:any)=>r.asset_id)??[],actual=scene.product_reference_asset_ids??[];
  if(!refs.includes(selected)||actual.length!==refs.length||new Set(actual).size!==refs.length||refs.some((x:string)=>!actual.includes(x)))throw Error('Manifest wymaga rzeczywistych referencji użytego ujęcia, z wybranym SKU.');
 }
}
