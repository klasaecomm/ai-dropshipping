import {it,expect} from 'vitest';
import {REELS_SPEECH_POLICY,assertSpeechScript,speechStyleIssues,speechStyleNeedsCorrection,type SpeechStyleReview} from './copy-speech';
import {needsVideoCorrection} from './copy-video';

const text='O, zobacz, ile się tu zebrało.';
const script={text,conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,reason:'Krótka reakcja narratora na widoczny efekt jednego przetarcia.'};
const scenes=[{start:0,end:5,speech:text},{start:5,end:10,speech:'Dobra, teraz to zdejmę.'}];
const review=():SpeechStyleReview=>({script_conversational:true,delivery_conversational:true,scene_grounded:true,unforced_cta:true,speaker_consistent:true,evidence:[{start:1,quote:'ile się tu zebrało',observation:'Komentator reaguje krótko na pasmo sierści, bez reklamowego nacisku.'},{start:6,quote:'teraz to zdejmę',observation:'Zakończenie wynika z demonstracji; brak doklejonego CTA.'}]});

it('requires the exact reviewed utterance before paid TTS, not a review of a different draft',()=>{
 expect(()=>assertSpeechScript({params:{prompt:text},script_review:script})).not.toThrow();
 expect(()=>assertSpeechScript({params:{prompt:'Sprawdź ofertę naszej marki.'},script_review:script})).toThrow('dokładnej wypowiedzi');
 expect(()=>assertSpeechScript({params:{prompt:text}})).toThrow();
 expect(()=>assertSpeechScript({params:{prompt:text},script_review:{...script,conversational:false}})).toThrow();
});

it('blocks a missing style assessment only for new spoken jobs and preserves silent/legacy behavior',()=>{
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes)).toHaveLength(1);
 expect(speechStyleIssues(undefined,scenes)).toEqual([]);
 expect(speechStyleIssues(REELS_SPEECH_POLICY,[{start:0,end:10,speech:''}])).toEqual([]);
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,review())).toEqual([]);
});

it.each(['script_conversational','delivery_conversational','scene_grounded','unforced_cta','speaker_consistent'] as const)('cannot pass a film whose %s failed even with v4 and correct ambience',key=>{
 const r=review();r[key]=false;
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,r)).toHaveLength(1);
});

it('requires evidence from a real utterance at its correct scene time',()=>{
 const r=review();r.evidence[0].quote='Poznaj szczegóły';
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,r)).toHaveLength(1);
 r.evidence[0]={...review().evidence[0],start:8};
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,r)).toHaveLength(1);
 r.evidence=[];expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,r)).toHaveLength(1);
});

it('can correct a known script failure while lack of listening alone never requests new voice generation',()=>{
 const r=review();r.delivery_conversational=false;
 expect(speechStyleNeedsCorrection(r,false)).toBe(false);
 expect(speechStyleNeedsCorrection(r,true)).toBe(true);
 r.script_conversational=false;expect(speechStyleNeedsCorrection(r,false)).toBe(true);
 const visual={publication_ready:false,full_source_watched:true,full_final_watched:true,product_match:true,brand_match:true,scenario_match:true,issues:[]};
 expect(needsVideoCorrection({...visual,audio_checked:false,speech_style_review:{...review(),delivery_conversational:false}})).toBe(false);
 expect(needsVideoCorrection({...visual,speech_style_review:r})).toBe(true);
});

it('an own film nobody listened to waits for the operator: no delivery issue and no new voice after automatic audio checks',()=>{
 const r=review();r.delivery_conversational=false;
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,r,{deliveryByOperator:true})).toEqual([]);
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,{...r,unforced_cta:false},{deliveryByOperator:true})).toHaveLength(1);
 const visual={publication_ready:false,full_source_watched:true,full_final_watched:true,product_match:true,brand_match:true,scenario_match:true,issues:[]};
 // audio_checked is the automatic check (words, loudness, lips) — only a real listen counts for the delivery of an own film.
 expect(needsVideoCorrection({...visual,audio_checked:true,natural_audio_checked:false,speech_style_review:r},true)).toBe(false);
 expect(needsVideoCorrection({...visual,audio_checked:true,natural_audio_checked:true,speech_style_review:r},true)).toBe(true);
 expect(needsVideoCorrection({...visual,audio_checked:true,speech_style_review:r})).toBe(true);
});

// Kopia z jednym nagraniem pociętym po scenach miała 1,3 s, 2,0 s i 3,1 s ciszy; płynna kopia — nie.
// Zasada bez sztywnych liczb: kopia konkurencji ma ocenę płynności z pomiaru, martwa cisza (bez powodu w obrazie) daje uwagę i poprawkę
// montażu; cisza z powodem przechodzi; własny film ma osobną politykę pauz i tej oceny nie wymaga.
it('kopia: płynność mowy z pomiaru przerw — martwa cisza blokuje i daje poprawkę, cisza z powodem w obrazie przechodzi',()=>{
 const flow={flow:true};
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,review(),flow)).toEqual(['Brak oceny płynności mowy: zmierzonych przerw między słowami pełnego miksu i tego, co wtedy widać.']);
 const reveal={start:4.2,end:5.4,justified:true,reason:'Kamera pokazuje zebrane pasmo sierści — widz ma je zobaczyć.'};
 const fluent={...review(),flow_natural:true,pauses:[reveal]};
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,fluent,flow)).toEqual([]);
 expect(speechStyleNeedsCorrection(fluent,false)).toBe(false);
 const dead={...review(),flow_natural:false,pauses:[reveal,{start:6.44,end:8.46,justified:false,reason:'Zdania rozłożone po początkach scen, w obrazie nic nowego.'}]};
 const issues=speechStyleIssues(REELS_SPEECH_POLICY,scenes,dead,flow);
 expect(issues).toHaveLength(1);expect(issues[0]).toContain('6,4–8,5 s');expect(issues[0]).not.toContain('4,2');
 // Pomiar, nie odsłuch: poprawka montażu rusza także wtedy, gdy nikt jeszcze nie słuchał.
 expect(speechStyleNeedsCorrection(dead,false)).toBe(true);
 const visual={publication_ready:false,full_source_watched:true,full_final_watched:true,product_match:true,brand_match:true,scenario_match:true,issues:[]};
 expect(needsVideoCorrection({...visual,audio_checked:false,speech_style_review:dead})).toBe(true);
 expect(needsVideoCorrection({...visual,audio_checked:false,speech_style_review:fluent})).toBe(false);
 // Własny film (flow:false) — bez nowego wymogu.
 expect(speechStyleIssues(REELS_SPEECH_POLICY,scenes,review())).toEqual([]);
});

it('odbiór: kopia konkurencji wymaga oceny płynności, własny film nie (osobna polityka pauz)',async()=>{
 const {reviewIssues}=await import('./copy-video');
 const {REFERENCE_FIRST_POLICY}=await import('./copy-video-direct');
 const {OWN_FILM_PRODUCTION_POLICY}=await import('./copy-video-film');
 const m:any={qa:{product_matches:true,brand_matches:true,timeline_matches:true},scenes,duration_s:10};
 const r:any={full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:true,brand_match:true,scenario_match:true,natural_audio_checked:true,issues:[],speech_style_review:review()};
 const copy=reviewIssues(r,m,{context:{production_policy:REFERENCE_FIRST_POLICY,speech_policy:REELS_SPEECH_POLICY}});
 expect(copy.some(x=>x.startsWith('Brak oceny płynności mowy'))).toBe(true);
 expect(reviewIssues({...r,speech_style_review:{...review(),flow_natural:true,pauses:[]}},m,{context:{production_policy:REFERENCE_FIRST_POLICY,speech_policy:REELS_SPEECH_POLICY}})).toEqual([]);
 expect(reviewIssues(r,m,{context:{production_policy:OWN_FILM_PRODUCTION_POLICY,speech_policy:REELS_SPEECH_POLICY}}).some(x=>x.includes('płynności'))).toBe(false);
});
