import {it,expect} from 'vitest';
import {SOURCE_PACED_NATIVE_POLICY} from './copy-video-production';
import {assertSelectedSkuRequest,assertSelectedSkuManifest,SELECTED_SKU_POLICY} from './copy-video-references';
import {copyVideoPrompt,ALL_ALIEXPRESS_REFERENCES} from './copy-video-prompt';

const context=()=>({photo_ids:['one-probe','compatible-back','two-probe','unclear'],supplier:{selected_image_asset_id:'one-probe',assets:[{id:'two-probe',metadata:{other_variant_only:true}}]},source_duration_s:12});
const images=()=>[{id:'frame-op',status:'complete',arguments:{kind:'image',provider:'higgsfield'},provider_checkpoint:{provider_id:'frame-job'}}];
const image=()=>({reference_review:[{asset_id:'one-probe',role:'selected',evidence:'VX-30, jedna sonda i wąska baza'},{asset_id:'compatible-back',role:'compatible',evidence:'Ten sam wariant i zgodna tylna ściana'},{asset_id:'two-probe',role:'other_variant',evidence:'BF-40 ma dwie sondy i podpórkę'},{asset_id:'unclear',role:'uncertain',evidence:'Nie widać liczby części zestawu'}],product_references:[{asset_id:'one-probe',media_id:'selected-import'}],params:{medias:[{value:'selected-import',role:'image_references'}]}});
const video=()=>({...image(),shot:{id:'closeup',source_start:0,source_end:4,action:'Jedna sonda leży obok właściwej bazy',framing:'9:16, cały produkt wewnątrz kadru'},start_frame:{operation_id:'frame-op',media_id:'frame-job',product_matches:true,evidence:'W obejrzanej klatce dokładnie jedna sonda i wąska baza'},params:{medias:[...image().params.medias,{value:'frame-job',role:'start_image'}],aspect_ratio:'9:16',duration:4}});
const check=(args:any,kind:'image'|'video'='video',ctx=context(),ops=images())=>assertSelectedSkuRequest(kind,args,ctx,ops);

it('inspects the entire gallery but generates from the selected SKU and compatible views only',()=>{
 expect(()=>check(image(),'image')).not.toThrow();
 const a=image();a.product_references.push({asset_id:'compatible-back',media_id:'back-import'});a.params.medias.push({value:'back-import',role:'image_references'});
 expect(()=>check(a,'image')).not.toThrow();
 a.product_references.push({asset_id:'two-probe',media_id:'bad-import'});a.params.medias.push({value:'bad-import',role:'image_references'});
 expect(()=>check(a,'image')).toThrow('wyłącznie wybrany SKU');
});
it('does not turn a known other variant into a positive reference by relabeling it',()=>{
 const a=image();a.reference_review[2].role='compatible';expect(()=>check(a,'image')).toThrow('innego wariantu');
 a.reference_review[2].role='other_variant';a.product_references.push({asset_id:'unclear',media_id:'unclear-import'});expect(()=>check(a,'image')).toThrow('niepewnych');
});
it('requires full visual decisions and the definitive selected photo, including for collages',()=>{
 const a=image();a.reference_review.pop();expect(()=>check(a,'image')).toThrow('wszystkie zdjęcia');
 const b=image();b.product_references=[{asset_id:'compatible-back',media_id:'board'}];expect(()=>check(b,'image')).toThrow('wyłącznie wybrany SKU');
 const c=image();c.product_references.push({asset_id:'compatible-back',media_id:'selected-import'});expect(()=>check(c,'image')).not.toThrow();
 c.product_references.push({asset_id:'two-probe',media_id:'selected-import'});expect(()=>check(c,'image')).toThrow('wyłącznie wybrany SKU');
 expect(()=>check(image(),'image',{...context(),supplier:{...context().supplier,selected_image_asset_id:''}})).toThrow('definitywnego zdjęcia');
});
it('rejects extra images and competitor video, even when the description calls them negative or motion only',()=>{
 const a=video();a.params.medias.push({value:'negative-board',role:'image_references'});expect(()=>check(a)).toThrow('nieocenioną');
 const b=video();b.params.medias.push({value:'competitor-video',role:'video_references'});expect(()=>check(b)).toThrow('Źródło konkurenta');
});
it('binds start_image to an actually completed image receipt in this ad family',()=>{
 expect(()=>check(video())).not.toThrow();
 expect(()=>check(video(),'video',context(),[])).toThrow('ukończonego obrazu');
 const a=video();a.start_frame.media_id='other-image';a.params.medias[1].value='other-image';expect(()=>check(a)).toThrow('ukończonego obrazu');
 expect(()=>check(video(),'video',context(),[{...images()[0],status:'reserved'}])).toThrow('ukończonego obrazu');
 const b=video();b.params.medias[1].role='image_references';expect(()=>check(b)).toThrow('start_image');
});
it('rejects whole multi-scene renders, ambiguous format and clips that cannot cover their source range',()=>{
 for(const duration of [3,20,30]){const a=video();a.params.duration=duration;expect(()=>check(a)).toThrow('4–8');}
 const a=video();a.params.aspect_ratio='auto';expect(()=>check(a)).toThrow('jawny');
 a.params.aspect_ratio='4:5';expect(()=>check(a)).toThrow('montażu');
 a.params.aspect_ratio='3:4';expect(()=>check(a)).not.toThrow();
 a.shot.source_end=8;expect(()=>check(a)).toThrow('nie pokrywa');
 a.shot.source_end=13;expect(()=>check(a)).toThrow('zakresu');
});
it('accepts a short source scene rendered to the provider minimum then trimmed in montage',()=>{
 const a=video();a.shot.source_end=1.5;expect(()=>check(a)).not.toThrow();
});
const final=()=>({scenes:[{start:0,end:4,shot_id:'closeup',video_job:{id:'video-job'},product_reference_asset_ids:['one-probe']}]});
const calls=()=>[{status:'complete',arguments:{kind:'video',arguments:video()},provider_checkpoint:{provider_id:'video-job'}}];
it('final scenes name the real input subset and the reserved shot, not the entire supplier gallery',()=>{
 expect(()=>assertSelectedSkuManifest(final(),context(),calls())).not.toThrow();
 const a=final();a.scenes[0].product_reference_asset_ids.push('two-probe');expect(()=>assertSelectedSkuManifest(a,context(),calls())).toThrow('rzeczywistych');
 const b=final();b.scenes[0].shot_id='another-shot';expect(()=>assertSelectedSkuManifest(b,context(),calls())).toThrow('zarezerwowanemu');
 const c=final();c.scenes[0].end=5;expect(()=>assertSelectedSkuManifest(c,context(),calls())).toThrow('zakresowi');
});
it('keeps the old prompt for stored old jobs and gives new jobs the subset and montage workflow',()=>{
 expect(copyVideoPrompt({reference_policy:'all-aliexpress-v1'})).toContain(ALL_ALIEXPRESS_REFERENCES);
 const p=copyVideoPrompt({reference_policy:SELECTED_SKU_POLICY});expect(p).not.toContain(ALL_ALIEXPRESS_REFERENCES);
 expect(p).toContain('reference_review');expect(p).toContain('start_image');expect(p).toContain('w bezpłatnym montażu');
 expect(p).toContain('Niepewność wymaga dodatkowych oględzin');
});

it('requires the matching source motion clip only under the new native production policy',()=>{
 const ctx={...context(),production_policy:SOURCE_PACED_NATIVE_POLICY,source_asset_id:'source-ad'};
 expect(()=>check(video(),'video',ctx)).toThrow('video_references');
 const a={...video(),motion_reference:{asset_id:'source-ad',media_id:'motion-clip',source_start:0,source_end:4,evidence:'Dłoń wkłada sondę w mięso w naturalnym czasie źródła'}};
 a.params.medias.push({value:'motion-clip',role:'video_references'});
 expect(()=>check(a,'video',ctx)).not.toThrow();
 expect(()=>check(a)).toThrow('właściwego filmu');
 a.motion_reference.asset_id='another-source';expect(()=>check(a,'video',ctx)).toThrow('właściwego filmu');
 a.motion_reference.asset_id='source-ad';a.motion_reference.source_end=8;expect(()=>check(a,'video',ctx)).toThrow('zakresu sceny');
 a.motion_reference.source_end=4;a.params.medias.push({value:'another-motion',role:'video_references'});expect(()=>check(a,'video',ctx)).toThrow('video_references');
});
it('does not allow the source motion clip to replace selected SKU photos or enter a still-image request',()=>{
 const ctx={...context(),production_policy:SOURCE_PACED_NATIVE_POLICY,source_asset_id:'source-ad'};
 const a={...video(),motion_reference:{asset_id:'source-ad',media_id:'motion-clip',source_start:0,source_end:4,evidence:'Źródło gestu i kamery dla tej konkretnej sceny'}};
 a.params.medias=[{value:'frame-job',role:'start_image'},{value:'motion-clip',role:'video_references'}];
 expect(()=>check(a,'video',ctx)).toThrow('SKU nie są podłączone');
 expect(()=>check(a,'image',ctx)).toThrow();
});
