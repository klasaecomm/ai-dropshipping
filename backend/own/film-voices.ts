import {VOICE_TAG_RE} from '../copy-audio';

/** Only these two catalog voices, with regular ElevenLabs v4. Voice ids can be overridden per deployment. */
export const FILM_VOICE_CAST_POLICY='voice-cast-v1';
export const FILM_VOICES={
  male:{id:process.env.ELEVENLABS_FILM_VOICE_MALE||'o2xdfKUpc1Bwq7RchZuW',name:'głos męski'},
  female:{id:process.env.ELEVENLABS_FILM_VOICE_FEMALE||'3U1eLgixPqHuRDH10Wyb',name:'głos żeński'},
} as const;

export const FILM_APPROVED_VOICES=`GŁOSY ZATWIERDZONE: wyłącznie głos męski (male, voice_id=${FILM_VOICES.male.id}) albo głos żeński (female, voice_id=${FILM_VOICES.female.id}). Dobierz jeden z tych dwóch głosów do płci postaci. Inne głosy z katalogu są wykluczone. Opis katalogowy „calm” nie jest powodem do zamiany zatwierdzonego głosu na inny. Silnik to zwykłe ElevenLabs v4, dokładnie model_id=eleven_v4; bez Turbo, Flash i zamienników. Potwierdź voice_id i model_id w rzeczywistym wyniku. W params.prompt muszą zostać tagi [] opisujące konkretne emocje i reakcje; nie zastępuj ich samym ogólnym [confident]. Brief w osobnym polu delivery lub context nie zastępuje tych tagów w tekście wysłanym do syntezy. Nie wymyślaj nieobsługiwanych ustawień ekspresji ani stabilności.`;

export function assertFilmVoice(params:any,context:any){
  if(context.voice_cast_policy!==FILM_VOICE_CAST_POLICY)return;
  const gender=context.script?.presenter?.voice?.gender;
  const voice=gender==='male'?FILM_VOICES.male:gender==='female'?FILM_VOICES.female:null;
  if(!voice||params?.model_id!=='eleven_v4'||params?.voice_id!==voice.id)throw Error('Własny film wymaga zwykłego ElevenLabs v4 i zatwierdzonego głosu (męskiego albo żeńskiego) zgodnego z osobą.');
  const tags=(String(params.prompt??'').match(VOICE_TAG_RE)??[]).map(t=>t.toLowerCase());
  if(!tags.some(t=>!['[confident]','[pause]','[short pause]','[long pause]'].includes(t)))throw Error('Mowa wymaga tagów emocji lub reakcji [] w rzeczywistym prompt, nie tylko [confident] i pauz.');
}
