import {z} from 'zod';

export const PHONE_AUDIO_POLICY='phone-recording-v1';
const normalized=(text:string)=>text.replace(/\s+/g,' ').trim();
const tagPattern=/\[[a-z]+(?: [a-z]+)*\]/gi;
const tag=z.string().regex(/^\[[a-z]+(?: [a-z]+)*\]$/i);
/** v4 performance tags as written in an own-film script ("[laughs] No i…"); global, so use with match/replace only. */
export const VOICE_TAG_RE=tagPattern;
/** The words a script line actually says: v4 tags removed, spacing normalised. */
export const withoutVoiceTags=(text:string)=>normalized(text.replace(tagPattern,' '));

/** TTS directions belong to the provider prompt, never the spoken script or subtitles. */
export function spokenTextFromPrompt(prompt:string){
 const text=prompt.replace(tagPattern,'');
 if(/[\[\]]/.test(text))throw Error('Tagi v4 wymagają pełnych nawiasów [] i zwykłych słów bez łączników.');
 return normalized(text);
}

export function assertPhoneSpeech(arguments_:any){
 const params=z.object({model_id:z.literal('eleven_v4'),voice_id:z.string().min(1),prompt:z.string().min(1),generations_count:z.literal(1).optional()}).passthrough().parse(arguments_.params);
 const performance=z.object({
  source_delivery:z.string().min(20),
  delivery:z.string().min(20),
  tags:z.array(z.object({tag,reason:z.string().min(15)})).min(1),
 }).parse(arguments_.performance);
 const tags:string[]=params.prompt.match(tagPattern)??[];
 if(!tags.length||tags.some(t=>!performance.tags.some(p=>p.tag===t))||performance.tags.some(p=>!tags.includes(p.tag)))throw Error('Opisz zastosowanie faktycznych tagów emocji/wykonania w params.prompt.');
 const text=spokenTextFromPrompt(params.prompt);
 if(!text||normalized(arguments_.script_review?.text??'')!==text||/[\[\]]/.test(arguments_.script_review?.text??''))throw Error('Ocena tekstu i polskie napisy wymagają dokładnej wypowiedzi bez tagów v4.');
 return text;
}

export const PHONE_AUDIO_PRODUCTION=`DŹWIĘK JAK Z TELEFONU (phone-recording-v1): Każda mowa to ElevenLabs v4, Seedance generate_audio=false. Przeczytaj creative_get_model_guide(eleven_v4) ORAZ live creative_get_model_schema(tts,eleven_v4). Dobierz głos i wykonanie do człowieka, emocji, energii i pauz źródła. W params.prompt rzeczywiście użyj tagów [] tuż przed odpowiednią frazą, np. [curious], [warmly], [chuckles], [exhales], [short pause]. To przykłady, nie zestaw obowiązkowy: tag opisuje sposób mówienia, działa do zmiany; bez teatralnych reakcji i śmiechu bez powodu. Dłuższe spójne wypowiedzi zamiast TTS po każdym napisie; bez domyślnego szeptu/slowly, rozciągania mowy i obrazu. Polskie napisy oraz script_review.text zawierają dokładnie wypowiadane słowa BEZ tagów. reserve_operation arguments: params=dokładny request, script_review jak w audio_contract, performance={source_delivery,delivery,tags:[{tag,reason}]}. Nie dodawaj zmyślonych model_parameters.
Zaplanuj osobno ciągłe otoczenie oraz punktowe dźwięki widocznych działań: materiał/dłonie/kroki/naczynia zależnie od sceny; żadnej obowiązkowej listy efektów. Tagi wokalne nie zastępują akustyki ani ścieżek tła. Otoczenie: ElevenLabs Sound Effects v2 (eleven_text_to_sound_v2), live schema sfx, node na tym samym flow, estimate_only i reserve_operation kind=sfx przed run; generations_count=1. Room tone można współdzielić/zapętlić, ruchy synchronizuj z obrazem. Bez obcej mowy, muzyki w SFX i zmyślonych sygnałów produktu. Audio_contract opisuje warstwy i receipts. Cały plan wyceń przed zakupem. Lip-sync dostaje czystą mowę v4; dopiero potem ambient/efekty, subtelna akustyka i miks jak z bliskiego telefonu. Bez sztucznego szumu, ciężkiego pogłosu, agresywnego odszumiania, maskowania słów i przesteru. Polski tekst, emocje, pauzy, oddechy, synchronizację ruchów i naturalność oceń z CAŁEGO miksu w odsłuchu; transkrypcja/tagi nie są dowodem. Bez odsłuchu audio_checked i natural_audio_checked=false.`;

export const phoneAudioContract={
 policy:PHONE_AUDIO_POLICY,
 speech:{
  params:{model_id:'eleven_v4',voice_id:'REAL_VOICE_ID',flow_id:'REAL_FLOW_ID',prompt:'[curious] Przykładowa wypowiedź.',generations_count:1},
  script_review:{text:'Przykładowa wypowiedź.',conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,reason:'Rzeczywista ocena całej wypowiedzi, nie automatyczne zaliczenie.'},
  performance:{source_delivery:'Rzeczywista emocja, rytm i pauzy źródła z timestampami.',delivery:'Uzasadnienie głosu i sposobu mówienia w tej sytuacji.',tags:[{tag:'[curious]',reason:'Rzeczywisty powód tej emocji w podanej frazie.'}]},
 },
 sound_design:'Room tone i dowolna uzasadniona liczba punktowych efektów; bez wymogu efektu w każdej scenie. Wygenerowany materiał bez dialogu i muzyki, odbierany po tym samym ID.',
 scene_audio_environment:{environment:'Miejsce i słyszalne działania',delivery:'Głos osoby w tej scenie',acoustics:'Dystans telefonu i akustyka miejsca',ambience_job:{id:'REAL_ROOM_TONE_JOB_ID',model:'eleven_text_to_sound_v2',provider:'elevenlabs'},ambience_gain_db:-24,effects:[{start:1,end:1.5,description:'Konkretny widoczny ruch',job:{id:'REAL_SFX_JOB_ID',model:'eleven_text_to_sound_v2',provider:'elevenlabs'},source_offset_s:0,gain_db:-18}]},
 timing:'start/end efektów to absolutne sekundy finalu wewnątrz sceny; source_offset_s to pozycja w pliku efektu. Gain to rzeczywisty gain miksu, nie deklaracja poziomu względem mowy.',
};

export function assertPhoneAudioManifest(manifest:any,policy:unknown,calls:any[]){
 if(policy!==PHONE_AUDIO_POLICY)return;
 for(const scene of manifest.scenes){
  if(/[\[\]]/.test(scene.speech)||/[\[\]]/.test(scene.on_screen_text))throw Error('Tagi wykonania v4 nie należą do narracji ani polskich napisów.');
  if(!scene.speech.trim())continue;
  const call=calls.find(c=>c.status==='complete'&&c.arguments?.kind==='speech'&&c.provider_checkpoint?.provider_id===scene.voice_job?.id);
  if(!call)throw Error('Brak zakończonej mowy v4 dla tej sceny.');
  const spoken=assertPhoneSpeech(call.arguments.arguments);
  if(!spoken.includes(normalized(scene.speech)))throw Error('Narracja sceny nie odpowiada rzeczywistemu tekstowi wysłanemu do v4.');
 }
}
