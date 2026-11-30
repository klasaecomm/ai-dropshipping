import {expect,it,vi} from 'vitest';
import {assertOwnFilmRequest,assertOwnFilmManifest,assertFilmSpeech,ownFilmPrompt,OWN_FILM_PRODUCTION_POLICY,OWN_FILM_SELF_REVIEW,OWN_FILM_LOOK,OWN_FILM_LISTENING} from './copy-video-film';
import {COPY_VIDEO_POLICY} from './copy-video-prompt';
import {validateCopyManifest} from './copy-video-contract';
import {FILM_VOICE_CAST_POLICY,FILM_VOICES} from './own/film-voices';

const context={production_policy:OWN_FILM_PRODUCTION_POLICY,photo_ids:['sku'],supplier:{selected_image_asset_id:'sku'},source_duration_s:30,
 script:{pronunciation:[{written:'Bublo',spoken:'Bjublo'}],scenes:[{speech:'[sighs] No i oczywiście teraz musi się otrzepać.'},{speech:'Dobra. [laughs] Przynajmniej nie polewam całej podłogi. Bublo jest w linku.'}]}};
const images=[{id:'portrait-op',status:'complete',arguments:{kind:'image'},result:{asset_id:'portrait'}},{id:'frame-op',status:'complete',arguments:{kind:'image'},result:{asset_id:'frame'}}];
const presenter={operation_id:'portrait-op',asset_id:'portrait',media_id:'hf-portrait',role:'presenter',product_matches:false,evidence:'Ta sama osoba co w portrecie referencyjnym'};
const start={operation_id:'frame-op',asset_id:'frame',media_id:'hf-frame',role:'frame',product_matches:true,evidence:'Produkt na klatce zgodny ze zdjęciem SKU: kształt i kolor'};
const video=(o:any={})=>({product_references:[{asset_id:'sku',media_id:'hf-sku'}],continuity_references:[presenter],start_frame:start,shot:{id:'s1',source_start:0,source_end:6},
 params:{...COPY_VIDEO_POLICY,duration:6,aspect_ratio:'9:16',medias:[{role:'image_references',value:'hf-sku'},{role:'image_references',value:'hf-portrait'},{role:'start_image',value:'hf-frame'}]},...o});

it('a film shot gets the selected SKU photo, the inspected presenter and frame of this film — and never a source clip',()=>{
 expect(assertOwnFilmRequest('video',video(),context,images).shot!.id).toBe('s1');
 expect(()=>assertOwnFilmRequest('video',video({params:{...video().params,medias:[...video().params.medias,{role:'video_references',value:'competitor'}]}}),context,images)).toThrow('video_references');
 expect(()=>assertOwnFilmRequest('video',video({params:{...video().params,aspect_ratio:'3:4'}}),context,images)).toThrow('9:16');
 expect(()=>assertOwnFilmRequest('video',video({params:{...video().params,duration:20}}),context,images)).toThrow('4–15 s');
 expect(()=>assertOwnFilmRequest('video',video({shot:{id:'s9',source_start:30,source_end:40}}),context,images)).toThrow('osi czasu');
 expect(()=>assertOwnFilmRequest('video',video({start_frame:{...start,operation_id:'unknown'}}),context,images)).toThrow('ukończonej operacji');
 expect(()=>assertOwnFilmRequest('video',video({start_frame:{...start,product_matches:false}}),context,images)).toThrow('zgodności');
 expect(()=>assertOwnFilmRequest('video',video({product_references:[{asset_id:'other',media_id:'hf-sku'}]}),context,images)).toThrow('wybranego SKU');
 // Frames: the SKU photo plus up to two inspected images of the film, no start image.
 const image={product_references:[{asset_id:'sku',media_id:'sku'}],continuity_references:[{...presenter,media_id:'portrait'}],params:{aspect_ratio:'9:16',medias:[{role:'image_references',value:'sku'},{role:'image_references',value:'portrait'}]}};
 expect(assertOwnFilmRequest('image',image,context,images).continuity_references).toHaveLength(1);
 expect(()=>assertOwnFilmRequest('image',{...image,params:{...image.params,medias:[...image.params.medias,{role:'image_references',value:'stranger'}]}},context,images)).toThrow('wyłącznie');
 expect(()=>assertOwnFilmRequest('image',{...image,audio_reference:{operation_id:'speech-op',media_id:'hf-voice',source_start:0,source_end:6}},context,images)).toThrow('Obraz dostaje');
});

it('the selfie window is driven by its own finished v4 speech of this film (audio_references) and may render native audio',()=>{
 const inputs=[...images,{id:'speech-op',status:'complete',arguments:{kind:'speech'}},{id:'speech-pending',status:'reserved',arguments:{kind:'speech'}}];
 const selfie=(o:any={})=>video({start_frame:undefined,audio_reference:{operation_id:'speech-op',media_id:'hf-voice',source_start:0.5,source_end:6},
  params:{...COPY_VIDEO_POLICY,generate_audio:true,duration:6,aspect_ratio:'9:16',medias:[{role:'image_references',value:'hf-sku'},{role:'image_references',value:'hf-portrait'},{role:'audio_references',value:'hf-voice'}]},...o});
 expect(assertOwnFilmRequest('video',selfie(),context,inputs).audio_reference?.media_id).toBe('hf-voice');
 expect(()=>assertOwnFilmRequest('video',selfie({audio_reference:{operation_id:'speech-pending',media_id:'hf-voice',source_start:0,source_end:6}}),context,inputs)).toThrow('ukończonej mowy v4');
 expect(()=>assertOwnFilmRequest('video',selfie({audio_reference:{operation_id:'frame-op',media_id:'hf-voice',source_start:0,source_end:6}}),context,inputs)).toThrow('ukończonej mowy v4');
 expect(()=>assertOwnFilmRequest('video',selfie({audio_reference:{operation_id:'speech-op',media_id:'hf-voice',source_start:4,source_end:9}}),context,inputs)).toThrow('zakresie tego ujęcia');
 // Audio only through a declared reference; a background clip renders silent.
 expect(()=>assertOwnFilmRequest('video',video({params:{...video().params,medias:[...video().params.medias,{role:'audio_references',value:'hf-voice'}]}}),context,inputs)).toThrow('mowę okienka');
 expect(()=>assertOwnFilmRequest('video',video({params:{...video().params,generate_audio:true}}),context,inputs)).toThrow('generate_audio=false');
});

it('every v4 request says only the author words, with tags and the pronunciation map',()=>{
 // The author's tags are directions: the synthesis may keep, move or add them, the words stay the author's.
 expect(()=>assertFilmSpeech({prompt:'[curious] No i oczywiście teraz musi się otrzepać.'},context)).not.toThrow();
 expect(()=>assertFilmSpeech({prompt:'[sighs] No i oczywiście teraz musi się otrzepać. Dobra. [laughs] Przynajmniej nie polewam całej podłogi.'},context)).not.toThrow();
 expect(()=>assertFilmSpeech({prompt:'[relieved] Dobra, przynajmniej nie polewam całej podłogi. Bjublo jest w linku.'},context)).not.toThrow();
 expect(()=>assertFilmSpeech({prompt:'[excited] Najlepszy pistolet na rynku!'},context)).toThrow('słów scenariusza');
 expect(()=>assertFilmSpeech({prompt:'No i oczywiście teraz musi się otrzepać. Kup teraz.'},context)).toThrow('słów scenariusza');
 expect(()=>assertFilmSpeech({prompt:'[sighs] wiście teraz'},context)).toThrow('słów scenariusza');
});

it('new own-film speech accepts the approved cast and v4 with emotion tags, and blocks other voices and fast engines',()=>{
 const ctx={...context,voice_cast_policy:FILM_VOICE_CAST_POLICY,script:{...context.script,presenter:{voice:{gender:'male'}}}};
 const speech={model_id:'eleven_v4',voice_id:FILM_VOICES.male.id,prompt:'[frustrated] No i oczywiście teraz musi się otrzepać.'};
 expect(()=>assertFilmSpeech(speech,ctx)).not.toThrow();
 for(const model_id of ['eleven_turbo_v2_5','eleven_flash_v2_5','eleven_v3'])expect(()=>assertFilmSpeech({...speech,model_id},ctx)).toThrow('zwykłego ElevenLabs v4');
 for(const voice_id of ['VoiceNotOnTheList001',FILM_VOICES.female.id])expect(()=>assertFilmSpeech({...speech,voice_id},ctx)).toThrow('męskiego albo żeńskiego');
 const female={...ctx,script:{...ctx.script,presenter:{voice:{gender:'female'}}}};
 expect(()=>assertFilmSpeech({...speech,voice_id:FILM_VOICES.female.id},female)).not.toThrow();
 expect(()=>assertFilmSpeech({...speech,prompt:'[confident] No i oczywiście teraz musi się otrzepać.'},ctx)).toThrow('tagów emocji');
 expect(()=>assertFilmSpeech({...speech,prompt:'No i oczywiście teraz musi się otrzepać.'},ctx)).toThrow('tagów emocji');
 // Historical accepted requests retain their recorded cast when no new casting policy was pinned.
 expect(()=>assertFilmSpeech({...speech,voice_id:'old-voice'},context)).not.toThrow();
});

it('the approved cast has default catalog voices and takes voice ids from ELEVENLABS_FILM_VOICE_MALE/FEMALE',async()=>{
 expect(FILM_VOICES).toMatchObject({male:{id:'o2xdfKUpc1Bwq7RchZuW',name:'głos męski'},female:{id:'3U1eLgixPqHuRDH10Wyb',name:'głos żeński'}});
 vi.resetModules();vi.stubEnv('ELEVENLABS_FILM_VOICE_MALE','demo-male-voice');vi.stubEnv('ELEVENLABS_FILM_VOICE_FEMALE','demo-female-voice');
 try{
  const v=await import('./own/film-voices');
  expect(v.FILM_VOICES).toMatchObject({male:{id:'demo-male-voice'},female:{id:'demo-female-voice'}});
  expect(v.FILM_APPROVED_VOICES).toContain('voice_id=demo-male-voice');expect(v.FILM_APPROVED_VOICES).toContain('voice_id=demo-female-voice');
  const ctx={voice_cast_policy:v.FILM_VOICE_CAST_POLICY,script:{presenter:{voice:{gender:'female'}}}};
  expect(()=>v.assertFilmVoice({model_id:'eleven_v4',voice_id:'demo-female-voice',prompt:'[sighs] Dobra.'},ctx)).not.toThrow();
  expect(()=>v.assertFilmVoice({model_id:'eleven_v4',voice_id:'3U1eLgixPqHuRDH10Wyb',prompt:'[sighs] Dobra.'},ctx)).toThrow('męskiego albo żeńskiego');
 }finally{vi.unstubAllEnvs();vi.resetModules();}
});

it('the production prompt films the script with the presenter setting, the window layout and the full self-review',()=>{
 const prompt=ownFilmPrompt({job_id:'job',capability:'cap',mcp_url:'https://app/api/ad-copy/mcp'});
 for(const x of ['0,056 USD','1 USD = 18 kredytów','NIE są blokadą','jedno ujęcie','context.script','wzorcowa rolka UGC','seedance_2_5','eleven_v4','lip-sync','okienku','overlay_video_job','bez nagości','Bez video_references','phone-recording-v1','"job_id":"job"',
  'selfie-story-v1','JEDNA klatka bazowa','telefonu nigdy nie widać','audio_references','Okienko jest przez CAŁY film','Bez planszy końcowej z logo','bez koszuli','2× długość filmu'])expect(prompt).toContain(x);
 expect(prompt).toContain(OWN_FILM_LOOK);expect(OWN_FILM_LOOK).toContain('No cinematic lighting');expect(OWN_FILM_LOOK).toContain('well-groomed');expect(OWN_FILM_LOOK).not.toContain('everyday home clothes');
 // Nobody in production can listen: automatic audio checks, the operator listens in the gallery.
 expect(prompt).toContain(OWN_FILM_LISTENING);expect(OWN_FILM_LISTENING).toContain('NIE blokuje finish_copy');expect(OWN_FILM_SELF_REVIEW).toContain('to nie jest issue');
 expect(prompt).not.toMatch(/klip(u)? konkurencji|Odtwórz reklamę|0,10 USD za kredyt|Nie zaliczaj odsłuchu/);
 expect(prompt).toContain(OWN_FILM_SELF_REVIEW);expect(OWN_FILM_SELF_REVIEW).toContain('full_source_watched = przeczytano cały scenariusz');
});

const job={id:'clip-main',model:'seedance_2_5',provider:'higgsfield' as const};
const manifest=(o:any={})=>({version:1,kind:'wideo',source_ad_id:'film-1',file:'reklama.mp4',sha256:'a'.repeat(64),title:'Film',copy_pl:'Post',analysis_markdown:'Realizacja',aspect_ratio:'9:16',width:720,height:1280,
 source_duration_s:30,duration_s:34,image_job:null,scenes:[{start:0,end:6,source_description:'s1',source_speech:'',speech:'',visual:'Pies w wannie',on_screen_text:'',speaking_face:false,video_job:job,voice_job:null,lipsync_job:null,shot_id:'s1',product_reference_asset_ids:['sku'],layout:'pip',overlay_video_job:{...job,id:'clip-presenter'},...o}],
 qa:{source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true}});
it('a film may run up to 25% off the script estimate and keeps its presenter window clip in the manifest',()=>{
 const raw=(m:any)=>JSON.stringify({...m,scenes:m.scenes.map((x:any,i:number)=>({...x,end:m.duration_s}))});
 const ok=validateCopyManifest(raw(manifest()),{source:{id:'film-1',kind:'wideo',duration_s:30,duration_tolerance:.25}},'9:16');
 expect(ok.scenes[0].overlay_video_job?.id).toBe('clip-presenter');expect(ok.scenes[0].layout).toBe('pip');
 expect(()=>validateCopyManifest(raw({...manifest(),duration_s:40}),{source:{id:'film-1',kind:'wideo',duration_s:30,duration_tolerance:.25}},'9:16')).toThrow('scenariusza');
 expect(()=>validateCopyManifest(raw(manifest()),{source:{id:'film-1',kind:'wideo',duration_s:30}},'9:16')).toThrow('oryginalnej');
 const calls=[{status:'complete',arguments:{kind:'video',arguments:{shot:{id:'s1',source_start:0,source_end:6},product_references:[{asset_id:'sku'}]}},provider_checkpoint:{provider_id:'clip-main'}},
  {status:'complete',arguments:{kind:'video',arguments:{shot:{id:'p1',source_start:0,source_end:10},product_references:[{asset_id:'sku'}]}},provider_checkpoint:{provider_id:'clip-presenter'}}];
 expect(()=>assertOwnFilmManifest({scenes:[manifest().scenes[0]]},context,calls)).not.toThrow();
 expect(()=>assertOwnFilmManifest({scenes:[{...manifest().scenes[0],end:8}]},context,calls)).toThrow('zmieścić');
 // A fix may move an inherited clip later on the timeline when it still fits the real render.
 expect(()=>assertOwnFilmManifest({scenes:[{...manifest().scenes[0],start:9,end:15}]},context,calls)).not.toThrow();
 expect(()=>assertOwnFilmManifest({scenes:[{...manifest().scenes[0],speaking_face:true,speech:'No i oczywiście',overlay_video_job:null}]},context,calls)).toThrow('overlay_video_job');
 const cast={...context,voice_cast_policy:FILM_VOICE_CAST_POLICY,script:{...context.script,presenter:{voice:{gender:'male'}}}};
 const spoken={scenes:[{...manifest().scenes[0],speech:'No i oczywiście',voice_job:{id:'voice-old'}}]};
 const receipt=(voice_id:string)=>({status:'complete',arguments:{kind:'speech',arguments:{params:{model_id:'eleven_v4',voice_id,prompt:'[sighs] No i oczywiście'}}},provider_checkpoint:{provider_id:'voice-old'}});
 expect(()=>assertOwnFilmManifest(spoken,cast,[...calls,receipt('VoiceNotOnTheList001')])).toThrow('męskiego albo żeńskiego');
 expect(()=>assertOwnFilmManifest(spoken,cast,[...calls,receipt(FILM_VOICES.male.id)])).not.toThrow();
});
