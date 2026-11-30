import {beforeEach,it,expect,vi} from 'vitest';
import {REELS_SPEECH_POLICY} from './copy-speech';
import {assertReviewedProductAsset} from './product-fidelity';
const {query}=vi.hoisted(()=>({query:vi.fn()}));
vi.mock('./db',()=>({baza:()=>({query})}));
const asset:any={id:'film',name:'reels.mp4',metadata:{copy_job_id:'job',visual_review:{product_match:true,publication_ready:true,coverage:'full_video_and_audio',call_id:'00000000-0000-4000-8000-000000000001'}}};
const ctx:any={productId:'product',getAsset:async()=>({kind:'source',mime_type:'image/jpeg'})};
let row:any,r:any;
beforeEach(()=>{
 r={sha256:'a'.repeat(64),full_source_watched:true,full_final_watched:true,product_match:true,brand_match:true,scenario_match:true,publication_ready:true,issues:[],audio_checked:true,lipsync_checked:true};
 row={output_asset_id:'film',manifest:{sha256:r.sha256,scenes:[{start:0,end:5,speech:'O, zobacz, ile się tu zebrało.',speaking_face:false}]},context:{speech_policy:REELS_SPEECH_POLICY,photo_ids:['sku-photo']}};
 query.mockImplementation(async()=>({rows:[{...row,result:{odpowiedz:JSON.stringify(r)}}]}));
});
const style=()=>({script_conversational:true,delivery_conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,evidence:[{start:1,quote:'ile się tu zebrało',observation:'Zwykła reakcja na widoczne pasmo sierści, bez reklamowej deklamacji.'}]});
it('does not publish from a ready metadata flag when the authoritative new review omitted speech style',async()=>{
 await expect(assertReviewedProductAsset(asset,ctx)).rejects.toThrow('języka i sposobu mówienia');
});
it('rejects a failed speech-style criterion even when the reviewer otherwise marked publication ready',async()=>{
 r.speech_style_review={...style(),script_conversational:false};
 await expect(assertReviewedProductAsset(asset,ctx)).rejects.toThrow('języka i sposobu mówienia');
});
it('accepts a corroborated conversational review and preserves legacy/silent contracts',async()=>{
 r.speech_style_review=style();await expect(assertReviewedProductAsset(asset,ctx)).resolves.toBeUndefined();
 delete r.speech_style_review;delete row.context.speech_policy;await expect(assertReviewedProductAsset(asset,ctx)).resolves.toBeUndefined();
 row.context.speech_policy=REELS_SPEECH_POLICY;row.manifest.scenes[0].speech='';await expect(assertReviewedProductAsset(asset,ctx)).resolves.toBeUndefined();
});
