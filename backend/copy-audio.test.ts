import {expect,it} from 'vitest';
import {PHONE_AUDIO_POLICY,assertPhoneAudioManifest,spokenTextFromPrompt} from './copy-audio';
import {assertSpeechScript} from './copy-speech';
import {assertManifestReceipts} from './copy-video';
import {validateCopyManifest,NATURAL_AUDIO_POLICY} from './copy-video-contract';

const text='To już? Można sprawdzić.';
const request=()=>({
 params:{model_id:'eleven_v4',voice_id:'selected-voice',prompt:'[curious] To już? [short pause] Można sprawdzić.',generations_count:1},
 script_review:{text,conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,reason:'Jedna reakcja i odpowiedź wynikające z obejrzanej sytuacji.'},
 performance:{source_delivery:'Pytanie z ciekawością, potem krótka naturalna przerwa.',delivery:'Ten sam rytm pytania i odpowiedzi, zwykły głos blisko telefonu.',tags:[{tag:'[curious]',reason:'Ciekawość w pierwszym pytaniu narratora.'},{tag:'[short pause]',reason:'Krótka pauza przed odpowiedzią, jak w źródle.'}]},
});
const speechCall=()=>({status:'complete',arguments:{kind:'speech',model:'eleven_v4',provider:'elevenlabs',arguments:request()},provider_checkpoint:{provider_id:'voice'}});
const receipt=(id:string,kind:string,model:string,provider='elevenlabs')=>({status:'complete',arguments:{kind,model,provider},provider_checkpoint:{provider_id:id}});
const manifest=()=>({version:1,kind:'wideo',source_ad_id:'ad',file:'reklama.mp4',sha256:'a'.repeat(64),title:'Film',copy_pl:'Opis',analysis_markdown:'Analiza źródła',aspect_ratio:'9:16',width:720,height:1280,source_duration_s:4,duration_s:4,image_job:null,scenes:[{start:0,end:4,source_description:'Działanie produktu',source_speech:'Original speech',speech:text,visual:'Produkt',on_screen_text:text,speaking_face:false,video_job:{id:'video',model:'seedance_2_5',provider:'higgsfield'},voice_job:{id:'voice',model:'eleven_v4',provider:'elevenlabs'},lipsync_job:null,audio_environment:{environment:'Pokój i przesuwany materiał',delivery:'Naturalna rozmowa',acoustics:'Bliski telefon',ambience_job:{id:'room',model:'eleven_text_to_sound_v2',provider:'elevenlabs'},ambience_gain_db:-24,effects:[{start:1,end:1.5,description:'Szelest materiału przy dotknięciu',job:{id:'cloth',model:'eleven_text_to_sound_v2',provider:'elevenlabs'},gain_db:-18,source_offset_s:0}]}}],qa:{source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:false,artifact_checked:true}});
const parse=(m:unknown)=>validateCopyManifest(JSON.stringify(m),{source:{id:'ad',kind:'wideo',duration_s:4},audio_policy:NATURAL_AUDIO_POLICY},'9:16');

it('prices and persists a real tagged v4 request while reviewing only the exact spoken Polish',()=>{
 expect(()=>assertSpeechScript(request(),PHONE_AUDIO_POLICY)).not.toThrow();
 expect(spokenTextFromPrompt('[curious] To już?\n[short pause] Można sprawdzić.')).toBe(text);
 const a=request();a.params.prompt=a.params.prompt.replace('Można','Trzeba');
 expect(()=>assertSpeechScript(a,PHONE_AUDIO_POLICY)).toThrow('dokładnej wypowiedzi');
});
it('keeps historical untagged requests unchanged and requires direction for the new policy',()=>{
 const a=request();a.params.prompt=text;
 expect(()=>assertSpeechScript(a)).not.toThrow();
 expect(()=>assertSpeechScript(a,PHONE_AUDIO_POLICY)).toThrow('tagów');
 expect(()=>assertSpeechScript(request())).toThrow('dokładnej wypowiedzi');
});
it.each(['[curious To już?','[high-pitched] To już?','[curious] [standing To już?'])('refuses malformed provider tags: %s',prompt=>{
 expect(()=>spokenTextFromPrompt(prompt)).toThrow();
});
it('requires the direction to describe the actual prompt tags rather than unrelated settings',()=>{
 const a=request();a.performance.tags[0].tag='[shouting]';
 expect(()=>assertSpeechScript(a,PHONE_AUDIO_POLICY)).toThrow('faktycznych tagów');
 a.performance.tags=request().performance.tags;a.script_review.text=a.params.prompt;
 expect(()=>assertSpeechScript(a,PHONE_AUDIO_POLICY)).toThrow('bez tagów');
});
it('does not accept a tagged subtitle or a different script under a real completed voice ID',()=>{
 const m=manifest();expect(()=>assertPhoneAudioManifest(m,PHONE_AUDIO_POLICY,[speechCall()])).not.toThrow();
 m.scenes[0].on_screen_text='[curious] '+text;
 expect(()=>assertPhoneAudioManifest(m,PHONE_AUDIO_POLICY,[speechCall()])).toThrow('napisów');
 m.scenes[0].on_screen_text=text;m.scenes[0].speech='Zupełnie inna wypowiedź.';
 expect(()=>assertPhoneAudioManifest(m,PHONE_AUDIO_POLICY,[speechCall()])).toThrow('rzeczywistemu tekstowi');
 expect(()=>assertPhoneAudioManifest(m,undefined,[])).not.toThrow();
});
it('allows several scene fragments of one continuous expressive recording',()=>{
 const m=manifest();m.scenes[0].speech='To już?';
 m.scenes.push({...m.scenes[0],start:2,end:4,speech:'Można sprawdzić.'});m.scenes[0].end=2;
 expect(()=>assertPhoneAudioManifest(m,PHONE_AUDIO_POLICY,[speechCall()])).not.toThrow();
});
it('preserves timed foley and requires the completed real sound receipt in addition to room tone',()=>{
 const m=parse(manifest());expect(m.scenes[0].audio_environment?.effects).toHaveLength(1);
 const calls=[receipt('video','video','seedance_2_5','higgsfield'),speechCall(),receipt('room','sfx','eleven_text_to_sound_v2')];
 expect(()=>assertManifestReceipts(m,calls)).toThrow('cloth');
 const effect=receipt('cloth','sfx','eleven_text_to_sound_v2');
 expect(()=>assertManifestReceipts(m,[...calls,effect])).not.toThrow();
 expect(()=>assertManifestReceipts(m,[...calls,{...effect,status:'uncertain'}])).toThrow('cloth');
});
it.each(['outside','reversed','wrong-model','invalid-gain'] as const)('refuses a %s sound layer rather than dropping it silently',mode=>{
 const m=manifest(),e=m.scenes[0].audio_environment.effects[0];
 if(mode==='outside')e.end=5;
 if(mode==='reversed')e.end=.5;
 if(mode==='wrong-model')e.job.model='eleven_v4';
 if(mode==='invalid-gain')e.gain_db=Infinity;
 expect(()=>parse(m)).toThrow();
});
