import {it,expect} from 'vitest';
import {REFERENCE_FIRST_POLICY,OWN_LOOK_POLICY,isOwnLook,ownLookContractExample,assertReferenceFirstRequest,assertReferenceFirstManifest} from './copy-video-direct';
import {copyVideoPrompt} from './copy-video-prompt';
import {reviewIssues,needsVideoCorrection} from './copy-video';
import {PHONE_AUDIO_POLICY} from './copy-audio';
const ctx={production_policy:REFERENCE_FIRST_POLICY,photo_ids:['sku','other-variant'],supplier:{selected_image_asset_id:'sku'},source_asset_id:'source',source_duration_s:22.6};
const video=()=>({product_references:[{asset_id:'sku',media_id:'photo-import'}],shot:{id:'whole',source_start:0,source_end:22.6},motion_reference:{asset_id:'source',media_id:'clip-import',source_start:0,source_end:22.6},params:{duration:23,aspect_ratio:'9:16',prompt:'Recreate the whole reference clip with the product from the SKU photo.',medias:[{role:'image_references',value:'photo-import'},{role:'video_references',value:'clip-import'}]}});
it('accepts a whole multi-scene reference clip and one product photo without paid start frames',()=>{
 expect(()=>assertReferenceFirstRequest('video',video(),ctx,[])).not.toThrow();
 for(const part of ['motion_reference','product_references']){const a:any=video();delete a[part];expect(()=>assertReferenceFirstRequest('video',a,ctx,[])).toThrow();}
 const a=video();a.params.medias.pop();expect(()=>assertReferenceFirstRequest('video',a,ctx,[])).toThrow('video_references');
 a.params.medias=[{role:'video_references',value:'clip-import'}];expect(()=>assertReferenceFirstRequest('video',a,ctx,[])).toThrow('zdjęcie SKU');
 // Zamiar z asset_id panelu zamiast plików Higgsfield i bez promptu nie mógł zostać wysłany.
 const raw:any=video();raw.product_references[0].media_id='sku';raw.params.medias[0].value='sku';expect(()=>assertReferenceFirstRequest('video',raw,ctx,[])).toThrow('media_import_url');
 const silent:any=video();delete silent.params.prompt;expect(()=>assertReferenceFirstRequest('video',silent,ctx,[])).toThrow('promptem');
});
it('rejects a different source, wrong range, variant or extra media before paying',()=>{
 for(const edit of [(a:any)=>a.motion_reference.asset_id='different-ad',(a:any)=>a.motion_reference.source_end=20,(a:any)=>a.product_references[0].asset_id='other-variant',(a:any)=>a.params.medias.push({role:'image_references',value:'extra'})]){const a=video();edit(a);expect(()=>assertReferenceFirstRequest('video',a,ctx,[])).toThrow();}
 for(const d of [3,31,22,23.5]){const a=video();a.params.duration=d;expect(()=>assertReferenceFirstRequest('video',a,ctx,[])).toThrow();}
});
it('checks the provenance of an optional gateway frame imported into Higgsfield',()=>{
 const a:any=video();a.start_frame={operation_id:'op',asset_id:'frame-asset',media_id:'frame-import',product_matches:true,evidence:'Jedna sonda i dokładna wąska baza ze zdjęcia SKU'};a.params.medias.push({role:'start_image',value:'frame-import'});
 expect(()=>assertReferenceFirstRequest('video',a,ctx,[])).toThrow('ukończonej');
 const ops=[{id:'op',status:'complete',arguments:{kind:'image',provider:'cliproxy'},result:{asset_id:'frame-asset'}}];
 expect(()=>assertReferenceFirstRequest('video',a,ctx,ops)).not.toThrow();
 ops[0].status='uncertain';expect(()=>assertReferenceFirstRequest('video',a,ctx,ops)).toThrow();
});
it('allows several final scenes inside the same completed source-referenced render',()=>{
 const calls=[{status:'complete',arguments:{kind:'video',arguments:video()},provider_checkpoint:{provider_id:'render'}}];
 const scene=(start:number,end:number)=>({start,end,shot_id:'whole',video_job:{id:'render'},product_reference_asset_ids:['sku']});
 const m={scenes:[scene(0,8),scene(8,22.6)]};expect(()=>assertReferenceFirstManifest(m,ctx,calls)).not.toThrow();
 m.scenes[1].end=24;expect(()=>assertReferenceFirstManifest(m,ctx,calls)).toThrow('poza zakres');
 // Render 22,04 s przy źródle 22,6 → wskazówka, żeby przyciąć finał, a nie generować od nowa.
 expect(()=>assertReferenceFirstManifest(m,ctx,calls)).toThrow('Scena 8–24 s wychodzi poza zakres ujęcia whole (0–22.6 s źródła, tolerancja 0,15 s). Render bywa dłuższy niż źródło: przytnij finał do source_end');
 m.scenes[1].end=22.6;m.scenes[1].shot_id='other';expect(()=>assertReferenceFirstManifest(m,ctx,calls)).toThrow('takiego ukończonego renderu tego ujęcia nie ma');
});
it('does not embed galleries, research or the legacy production manual in the new worker prompt',()=>{
 const p=copyVideoPrompt({...ctx,job_id:'job',capability:'test-capability',mcp_url:'https://app.test/mcp',research:'DO_NOT_EMBED_RESEARCH',photos:['DO_NOT_EMBED_GALLERY']});
 // 4300: tekst w obrazie tylko za źródłem, UTF-8 do dostawców i odsłuch operatora w galerii.
 // 4450: gdzie są narzędzia dostawców — agent szukał ich w dzienniku i zostawił niewysłaną rezerwację.
 // 5000: płynność mowy — jedno nagranie pocięte po scenach niemego klipu dało sekundy martwej ciszy.
 // 6200: galeria oferty jako dowody budowy i zmiana scen zamiast blokady (np. złącze i sterownik).
 // 6900: dane oferty w product_understanding — kopia nie może stanąć na cesze opisanej w ofercie.
 // 6300: zdjęcia oferty tylko w product_understanding — bez osobnej zasady galerii photos.
 expect(p.length).toBeLessThan(6300);expect(p).not.toContain('DO_NOT_EMBED');expect(p).not.toContain('po 4–8');expect(p).toContain('video_references');expect(p).toContain('generate_reference_image');
 expect(p).toContain('product_understanding');expect(p).not.toContain('galeria photos');expect(p).not.toContain('gallery_evidence');
 // Zostaje zmiana scen przy braku elementu (zamiast blokady).
 expect(p).toContain('BRAK ELEMENTU');expect(p).toContain('scene_adaptations');
 expect(p).toContain('0,056 USD');
 expect(p).toContain('MCP „zespol”');expect(p).toContain('media_import_url');
});
it('actually includes expressive v4 and layered phone sound in the new short worker prompt',()=>{
 const p=copyVideoPrompt({...ctx,audio_render_policy:PHONE_AUDIO_POLICY});
 for(const part of ['PŁYNNOŚĆ MOWY','speech_style_review.pauses','creative_get_model_guide','[curious]','BEZ tagów','performance=','Sound Effects v2','czystą mowę v4','audio_checked i natural_audio_checked=false'])expect(p).toContain(part);
 expect(p).not.toContain('text=params.prompt');
 expect(p.length).toBeLessThan(7700); // jak wyżej
 expect(copyVideoPrompt(ctx)).not.toContain('phone-recording-v1');
});

// Ta sama historia, ale nasza osoba i nasze wnętrze — klip konkurencji nie trafia do generatora.
const look={...ctx,look_policy:OWN_LOOK_POLICY};
const evidence='Nasza osoba w naszej kuchni, poza z 0 s źródła, produkt zgodny ze zdjęciem SKU';
const lookOps=[{id:'portrait-op',status:'complete',arguments:{kind:'image'},result:{asset_id:'portrait'}},{id:'frame-op',status:'complete',arguments:{kind:'image'},result:{asset_id:'frame'}}];
const lookShot=()=>({product_references:[{asset_id:'sku',media_id:'photo-import'}],continuity_references:[{operation_id:'portrait-op',asset_id:'portrait',media_id:'portrait-import',role:'presenter',product_matches:false,evidence}],
 start_frame:{operation_id:'frame-op',asset_id:'frame',media_id:'frame-import',role:'frame',product_matches:true,evidence},shot:{id:'s1',source_start:0,source_end:6.4},
 params:{duration:7,aspect_ratio:'9:16',medias:[{role:'image_references',value:'photo-import'},{role:'image_references',value:'portrait-import'},{role:'start_image',value:'frame-import'}]}});
it('renders an own-look copy from our start frame and person, never from the competitor clip',()=>{
 expect(isOwnLook(look)).toBe(true);expect(isOwnLook(ctx)).toBe(false);
 expect(()=>assertReferenceFirstRequest('video',lookShot(),look,lookOps)).not.toThrow();
 const clip:any=lookShot();clip.motion_reference=video().motion_reference;expect(()=>assertReferenceFirstRequest('video',clip,look,lookOps)).toThrow('video_references');
 const withClip=lookShot();withClip.params.medias.push({role:'video_references',value:'clip-import'});expect(()=>assertReferenceFirstRequest('video',withClip,look,lookOps)).toThrow('video_references');
 // The old whole-clip request is no longer accepted for a new copy.
 expect(()=>assertReferenceFirstRequest('video',video(),look,lookOps)).toThrow();
 const noFrame:any=lookShot();delete noFrame.start_frame;noFrame.params.medias.pop();expect(()=>assertReferenceFirstRequest('video',noFrame,look,lookOps)).toThrow('start_frame');
 const unchecked=lookShot();unchecked.start_frame.product_matches=false;expect(()=>assertReferenceFirstRequest('video',unchecked,look,lookOps)).toThrow('zgodności');
 expect(()=>assertReferenceFirstRequest('video',lookShot(),look,[lookOps[0]])).toThrow('ukończonej');
 for(const d of [3,16,6.5]){const a=lookShot();a.params.duration=d;expect(()=>assertReferenceFirstRequest('video',a,look,lookOps)).toThrow();}
 const extra=lookShot();extra.params.medias.push({role:'image_references',value:'source-frame'});expect(()=>assertReferenceFirstRequest('video',extra,look,lookOps)).toThrow('nic więcej');
});
it('lets an own-look frame use the portrait and the room of this copy',()=>{
 const image=()=>({product_references:[{asset_id:'sku',media_id:'sku'}],continuity_references:[{operation_id:'portrait-op',asset_id:'portrait',media_id:'portrait',role:'presenter',product_matches:false,evidence}],params:{aspect_ratio:'9:16',medias:[{role:'image_references',value:'sku'},{role:'image_references',value:'portrait'}]}});
 expect(()=>assertReferenceFirstRequest('image',image(),look,lookOps)).not.toThrow();
 expect(()=>assertReferenceFirstRequest('image',image(),ctx,lookOps)).toThrow();
 const a:any=image();a.start_frame=lookShot().start_frame;expect(()=>assertReferenceFirstRequest('image',a,look,lookOps)).toThrow();
});
it('rejects final scenes from clips rendered with the competitor clip in an own-look copy',()=>{
 const scene={start:0,end:6.4,shot_id:'s1',video_job:{id:'render'},product_reference_asset_ids:['sku']};
 const ours=[{status:'complete',arguments:{kind:'video',arguments:lookShot()},provider_checkpoint:{provider_id:'render'}}];
 expect(()=>assertReferenceFirstManifest({scenes:[scene]},look,ours)).not.toThrow();
 const old=[{status:'complete',arguments:{kind:'video',arguments:{...video(),shot:{id:'s1',source_start:0,source_end:22.6}}},provider_checkpoint:{provider_id:'render'}}];
 expect(()=>assertReferenceFirstManifest({scenes:[scene]},ctx,old)).not.toThrow();
 expect(()=>assertReferenceFirstManifest({scenes:[scene]},look,old)).toThrow('klipem konkurencji');
});
it('tells the own-look worker to watch the source itself and design a new person and room',()=>{
 const p=copyVideoPrompt({...look,job_id:'job',capability:'test-capability',mcp_url:'https://app.test/mcp',audio_render_policy:PHONE_AUDIO_POLICY});
 for(const part of ['NIE podłączasz go do generatora','OBSADA I MIEJSCE','KLATKA STARTOWA KAŻDEGO UJĘCIA','look_distinct','real-time speed','generate_reference_image','0,056 USD','Sound Effects v2'])expect(p).toContain(part);
 expect(p).not.toContain('dostaje klip jako video_references');
 expect(copyVideoPrompt(ctx)).toContain('dostaje klip jako video_references');expect(copyVideoPrompt(ctx)).not.toContain('look_distinct');
 const c:any=ownLookContractExample({...look,format:'4:5',video_policy:{model:'seedance_2_5'}},22.6);
 expect(c.request_example.params.medias.map((m:any)=>m.role)).toEqual(['image_references','image_references','start_image']);
 expect(c.request_example.params.aspect_ratio).toBe('3:4');expect(c.max_shot_seconds).toBe(15);
 // The example shown in get_context passes the reservation gate as written.
 const ops=[{id:'COMPLETED_PORTRAIT_OPERATION_ID',status:'complete',arguments:{kind:'image'},result:{asset_id:'GENERATED_PORTRAIT_ASSET_ID'}},{id:'COMPLETED_FRAME_OPERATION_ID',status:'complete',arguments:{kind:'image'},result:{asset_id:'GENERATED_FRAME_ASSET_ID'}}];
 expect(()=>assertReferenceFirstRequest('video',c.request_example,look,ops)).not.toThrow();
});
it('an own-look copy without a confirmed different person and room is not ready and triggers the correction',()=>{
 const r={sha256:'a'.repeat(64),full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,natural_audio_checked:true,product_match:true,brand_match:true,scenario_match:true,publication_ready:true,issues:[],evidence:'Cały oryginał i cały final obejrzane klatka po klatce.'};
 const m:any={duration_s:6,qa:{product_matches:true,brand_matches:true,timeline_matches:true},scenes:[{start:0,end:6,speech:'',speaking_face:false}]};
 const issue='Osoba, strój albo wnętrze nie są potwierdzone jako inne niż w reklamie konkurencji.';
 expect(reviewIssues(r,m,{context:look})).toContain(issue);
 expect(reviewIssues({...r,look_distinct:true},m,{context:look})).not.toContain(issue);
 expect(reviewIssues(r,m,{context:ctx})).not.toContain(issue);
 expect(needsVideoCorrection({...r,publication_ready:false,look_distinct:false})).toBe(true);
 expect(needsVideoCorrection({...r,publication_ready:false})).toBe(false);
});
