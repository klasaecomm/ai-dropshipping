import {it,expect} from 'vitest';
import {validateCopyManifest,NATURAL_AUDIO_POLICY} from './copy-video-contract';
import {needsVideoCorrection,awaitsListening,operatorListens,assertManifestReceipts,validCopyCapability,copyCapability,selfReviewOf,videoReviewPrompt,reviewIssues} from './copy-video';
import {OWN_FILM_PRODUCTION_POLICY} from './copy-video-film';
import {copyVideoPrompt,SELF_REVIEW_POLICY,VIDEO_SELF_REVIEW} from './copy-video-prompt';
import {REFERENCE_FIRST_POLICY} from './copy-video-direct';
const job=(provider:string,model:string,id:string)=>({provider,model,id});
const fixture=()=>({version:1,kind:'wideo',source_ad_id:'123',file:'reklama.mp4',sha256:'a'.repeat(64),title:'Myjka',copy_pl:'Poznaj naszą myjkę',analysis_markdown:'Produkt w rękach, pokaz mycia, CTA',aspect_ratio:'9:16',width:1080,height:1920,source_duration_s:12,duration_s:12,image_job:null,scenes:[{start:0,end:12,source_description:'Osoba mówi i myje okno',source_speech:'Clean your window',speech:'Umyj swoje okno',visual:'Nasza myjka i własny aktor',on_screen_text:'Poznaj myjkę',speaking_face:true,video_job:job('higgsfield','kling','v1'),voice_job:job('elevenlabs','eleven_v4','a1'),lipsync_job:job('elevenlabs','sync-lipsync-v3','l1')}],qa:{source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true}});
const parse=(v:any)=>validateCopyManifest(JSON.stringify(v),{source:{id:'123',kind:'wideo',duration_s:12}},'9:16');
it('requires Seedance and the complete reference set for each scene in new jobs without changing legacy manifests',()=>{
 const context={source:{id:'123',kind:'wideo' as const,duration_s:12},video_model:'seedance_2_5',product_reference_ids:['selected','gallery','other-variant']};
 const x:any=fixture();const validate=()=>validateCopyManifest(JSON.stringify(x),context,'9:16');
 expect(validate).toThrow('Seedance');x.scenes[0].video_job.model='seedance_2_5';expect(validate).toThrow('wszystkich zdjęć');
 x.scenes[0].product_reference_asset_ids=['selected','gallery','other-variant'];expect(validate).not.toThrow();
 x.scenes[0].product_reference_asset_ids=['selected','gallery','gallery'];expect(validate).toThrow('wszystkich zdjęć');
 expect(()=>parse(fixture())).not.toThrow();
});
it('requires real ambience for new spoken copies, preserves legacy manifests and does not add speech to silent ads',()=>{
 const context={source:{id:'123',kind:'wideo' as const,duration_s:12},audio_policy:NATURAL_AUDIO_POLICY};
 const validate=(v:any)=>validateCopyManifest(JSON.stringify(v),context,'9:16');
 const x:any=fixture();expect(()=>validate(x)).toThrow('otoczenia');expect(()=>parse(x)).not.toThrow();
 x.scenes[0].audio_environment={environment:'Cichy salon',delivery:'Swobodna rozmowa, pauzy',acoustics:'Telefon w pokoju',ambience_job:job('elevenlabs','eleven_text_to_sound_v2','sfx1'),ambience_gain_db:-24};
 const m=validate(x);
 // Ciche otoczenie wolno podbić do +24 dB.
 expect(()=>validate({...x,scenes:[{...x.scenes[0],audio_environment:{...x.scenes[0].audio_environment,ambience_gain_db:14}},...x.scenes.slice(1)]})).not.toThrow();
 expect(()=>validate({...x,scenes:[{...x.scenes[0],audio_environment:{...x.scenes[0].audio_environment,ambience_gain_db:30}},...x.scenes.slice(1)]})).toThrow();
 const calls=m.scenes.flatMap(s=>[['video',s.video_job],['speech',s.voice_job],['lipsync',s.lipsync_job],['sfx',s.audio_environment!.ambience_job]].map(([kind,j]:any)=>({status:'complete',arguments:{kind,provider:j.provider,model:j.model},provider_checkpoint:{provider_id:j.id}})));
 expect(()=>assertManifestReceipts(m,calls)).not.toThrow();expect(()=>assertManifestReceipts(m,calls.slice(0,3))).toThrow('sfx');
 calls[3].status='reserved';expect(()=>assertManifestReceipts(m,calls)).toThrow('sfx');
 x.scenes[0].audio_environment.ambience_job.model='eleven_v4';expect(()=>validate(x)).toThrow('Sound Effects');
 const silent:any=fixture();Object.assign(silent.scenes[0],{source_speech:'',speech:'',voice_job:null,lipsync_job:null,speaking_face:false});silent.qa.audio_checked=false;expect(()=>validate(silent)).not.toThrow();
});
it('accepts full scenario and real voice/lipsync receipts, rejects missing or mismatched ledger jobs',()=>{
 const m=parse(fixture());const calls=m.scenes.flatMap(s=>[['video',s.video_job],['speech',s.voice_job],['lipsync',s.lipsync_job]].map(([kind,j]:any)=>({status:'complete',arguments:{kind,provider:j.provider,model:j.model},provider_checkpoint:{provider_id:j.id}})));
 expect(()=>assertManifestReceipts(m,calls)).not.toThrow();expect(()=>assertManifestReceipts(m,calls.slice(0,2))).toThrow('lipsync');calls[1].arguments.model='eleven_v3';expect(()=>assertManifestReceipts(m,calls)).toThrow('speech');
});
it('rejects shortening, gaps, omitted speech, silent talking faces and incorrect provider',()=>{
 for(const mutate of [(x:any)=>x.duration_s=8,(x:any)=>x.scenes[0].start=1,(x:any)=>x.scenes[0].speech='',(x:any)=>x.scenes[0].voice_job.model='eleven_v3',(x:any)=>x.scenes[0].lipsync_job=null,(x:any)=>x.scenes[0].video_job.provider='elevenlabs',(x:any)=>x.qa.audio_checked=false]){const x=fixture();mutate(x);expect(()=>parse(x)).toThrow();}
});
it('capabilities are job scoped and fail closed without the secret',()=>{process.env.APP_SESSION_SECRET='copy-contract-test';expect(validCopyCapability('1',copyCapability('1'))).toBe(true);expect(validCopyCapability('2',copyCapability('1'))).toBe(false);delete process.env.APP_SESSION_SECRET;expect(validCopyCapability('1',copyCapability('1'))).toBe(false);});

it('repairs visual failures once without regenerating valid audio merely because subjective listening is unavailable',()=>{
 const review={publication_ready:false,product_match:true,brand_match:true,scenario_match:true,issues:['Brak możliwości odsłuchu głosu']};
 expect(needsVideoCorrection(review)).toBe(false);
 expect(needsVideoCorrection({...review,issues:[...review.issues,'Wizualizacja nie potwierdza rzeczywistej skuteczności produktu']})).toBe(false);
 expect(needsVideoCorrection({...review,issues:['Duplikat rękawicy w 3 s']})).toBe(true);
 expect(needsVideoCorrection({...review,product_match:false})).toBe(true);
 expect(needsVideoCorrection({...review,publication_ready:true})).toBe(false);
 expect(needsVideoCorrection({...review,product_match:false,full_final_watched:false})).toBe(false);
});
it('self-review: the production answer must carry the full review for exactly this file; only self-review jobs get the checklist',()=>{
 const sha='b'.repeat(64);const review={sha256:sha,full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:true,brand_match:true,scenario_match:true,publication_ready:true,issues:[],evidence:'Cały oryginał i cały final obejrzane klatka po klatce, 0-12 s.'};
 expect(selfReviewOf(`Gotowe.\n\`\`\`json\n${JSON.stringify({job_id:'j',finished:true,...review})}\n\`\`\``,sha)).toMatchObject({sha256:sha,publication_ready:true,issues:[]});
 expect(selfReviewOf(JSON.stringify({job_id:'j',finished:true}),sha)).toBeNull();
 expect(selfReviewOf(JSON.stringify(review),'c'.repeat(64))).toBeNull();
 expect(selfReviewOf('Gotowe.',sha)).toBeNull();
 // Pełna lista dawnego niezależnego odbioru trafia do polecenia produkcji.
 for(const part of ['CAŁY oryginał i CAŁY final','SHA256','lip-sync każdej widocznej mówiącej twarzy','natural-room-v1','brak studyjnego lektora','speech_style_review','polskie teksty'])
  {expect(videoReviewPrompt({})).toContain(part);expect(VIDEO_SELF_REVIEW).toContain(part);}
 // Odsłuch kopii robi operator w galerii; dawny niezależny odbiór zostaje bez zmian.
 expect(videoReviewPrompt({})).toContain('Brak możliwości obejrzenia/odsłuchu');expect(VIDEO_SELF_REVIEW).toContain('brak odsłuchu nie');expect(VIDEO_SELF_REVIEW).toContain('Odsłuchałem — przyjmij');
 const self=copyVideoPrompt({review_policy:SELF_REVIEW_POLICY,audio_policy:NATURAL_AUDIO_POLICY});const legacy=copyVideoPrompt({audio_policy:NATURAL_AUDIO_POLICY});
 expect(self).toContain(VIDEO_SELF_REVIEW);expect(self).toContain('POPRAWKA PO SAMOOCENIE');expect(self).not.toContain('niezależny odbiór');
 expect(legacy).not.toContain('SAMOOCENA');expect(legacy).toContain('POPRAWKA PO NIEZALEŻNYM ODBIORZE');expect(legacy).toContain('{"job_id":context.job_id,"finished":true}');
});

it('an own film or a competitor copy with speech nobody really listened to waits in the gallery for the operator',()=>{
 const m:any={scenes:[{speech:'No i oczywiście'}]},film={context:{production_policy:OWN_FILM_PRODUCTION_POLICY}};
 expect(awaitsListening({natural_audio_checked:false},m,film)).toBe(true);
 expect(awaitsListening({},m,film)).toBe(true);
 expect(awaitsListening({natural_audio_checked:true},m,film)).toBe(false);
 expect(awaitsListening({},{scenes:[{speech:' '}]} as any,film)).toBe(false);
 expect(awaitsListening({},m,{context:{production_policy:'reference-first-v1'}})).toBe(false);
 // Gotowa kopia filmu nie może blokować się na zawsze tylko dlatego, że sesja nie ma czym słuchać.
 expect(awaitsListening({natural_audio_checked:false},m,{context:{production_policy:REFERENCE_FIRST_POLICY}})).toBe(true);
 expect(needsVideoCorrection({publication_ready:false,full_source_watched:true,full_final_watched:true,product_match:true,brand_match:true,scenario_match:true,audio_checked:true,speech_style_review:{script_conversational:true,delivery_conversational:false,scene_grounded:true,unforced_cta:true,speaker_consistent:true},issues:[]},operatorListens({production_policy:REFERENCE_FIRST_POLICY}))).toBe(false);
});

it('accepts honest own-film candidate defects for review while copies still require all quality flags',()=>{
 const x=fixture();x.qa.product_matches=false;
 expect(()=>parse(x)).toThrow('zgodności produktu');
 const m=validateCopyManifest(JSON.stringify(x),{source:{id:'123',kind:'wideo',duration_s:12},allow_reported_issues:true},'9:16');
 const review:any={full_source_watched:true,full_final_watched:true,product_match:true,brand_match:true,scenario_match:true,audio_checked:true,lipsync_checked:true,issues:[]};
 const issues=reviewIssues(review,m,{context:{production_policy:OWN_FILM_PRODUCTION_POLICY,script:{narration:{policy:'spoken-story-v2',text:'Krótka wypowiedź.'}}}});
 expect(issues).toContain('Manifest: produkt nie zgadza się ze zdjęciami.');expect(issues.some(i=>i.startsWith('Tempo narracji'))).toBe(true);
 expect(needsVideoCorrection({...review,publication_ready:false,issues},true)).toBe(true);
 x.scenes[0].lipsync_job=null as any;expect(()=>validateCopyManifest(JSON.stringify(x),{source:{id:'123',kind:'wideo',duration_s:12},allow_reported_issues:true},'9:16')).toThrow();
});
it('kopia filmu: sceny zmienione po obejrzeniu zdjęć i danych oferty (scene_adaptations) zapisuje manifest, w granicach filmu; polecenie i samoocena opisują product_understanding',()=>{
 const x:any=fixture();
 expect(parse(x).scene_adaptations).toBeUndefined();
 x.scene_adaptations=[{start:10.8,end:11.9,source_element:'Złącze przewodu konkurenta',shown_instead:'Kaptur i haft z definitywnego zdjęcia'}];
 expect(parse(x).scene_adaptations).toEqual(x.scene_adaptations);
 expect(()=>parse({...x,scene_adaptations:[{start:11,end:13,source_element:'Sterownik',shown_instead:'Pasek'}]})).toThrow('scene_adaptations');
 expect(()=>parse({...x,scene_adaptations:[{start:3,end:4,source_element:' ',shown_instead:'Pasek'}]})).toThrow();
 const prompt=copyVideoPrompt({production_policy:REFERENCE_FIRST_POLICY,job_id:'j',capability:'c',mcp_url:'u'});
 // Zdjęcia oferty w product_understanding, generator tylko product_photo; zmiana scen przy braku elementu zostaje.
 expect(prompt).toContain('Generator dostaje wyłącznie product_photo');expect(prompt).toContain('Przy różnicach wariantów trzymaj się wybranego SKU');
 expect(prompt).toContain('nie czekaj też na operatora');expect(prompt).toContain('report_blocker tylko wtedy, gdy bez tych scen reklama traci sens');
 expect(VIDEO_SELF_REVIEW).toContain('inny kolor czy wariant na zdjęciu oferty nie jest wadą finalu');expect(VIDEO_SELF_REVIEW).toContain('product_understanding');expect(videoReviewPrompt({})).toContain('manifest.scene_adaptations');
});
