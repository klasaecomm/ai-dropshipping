import {beforeEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({asked:[] as any[],concepts:[] as any[],creatives:[] as any[],jobs:[] as any[],pinned:new Map<string,any>(),produced:[] as any[],reply:{} as any,finished:null as any,fail:null as any,reviewed:[] as any[],conceptUpdates:[] as any[]}));
vi.mock('../db',()=>({baza:()=>({query:async(sql:string,args:any[])=>{
  if(sql.includes("tool='own_film_context'")&&sql.startsWith('SELECT'))return {rows:state.pinned.has(args[1])?[{result:state.pinned.get(args[1])}]:[]};
  if(sql.includes("'own_film_context'")&&sql.startsWith('INSERT')){if(!state.pinned.has(args[1]))state.pinned.set(args[1],args[2]);return {rows:[]};}
  if(sql.startsWith('INSERT INTO ad_copy_jobs')){const row={id:'job-'+state.jobs.length,session_id:args[0],source_ad_id:args[1],source_asset_id:args[2],source_probe:args[3],context:args[4],parent_job_id:args[5]??null,revision:0,status:'producing'};state.jobs.push(row);return {rows:[row]};}
  if(sql.startsWith('SELECT * FROM ad_copy_jobs WHERE session_id'))return {rows:state.jobs.filter(j=>j.session_id===args[0]&&j.source_ad_id===args[1])};
  if(sql.startsWith('SELECT * FROM ad_copy_jobs WHERE id'))return {rows:[{id:args[0],status:'reviewed',manifest:{},output_asset_id:'film-old',source_ad_id:'film-concept-0',context:{script:state.reply['film-script'],photo_ids:['sku'],supplier:{selected_image_asset_id:'sku'},logo_id:'logo',correction:{x:1}}}]};
  if(sql.includes("metadata->'full_video_review'"))return {rows:[{review:{issues:['0:08 końcówka produktu'],speech_style_review:null}}]};
  if(sql.startsWith('SELECT j.id,j.output_asset_id'))return {rows:state.reviewed};
  if(sql.startsWith('UPDATE own_concepts')){state.conceptUpdates.push(args);return {rows:[]};}
  return {rows:[]};
}})}));
vi.mock('../assets',()=>({saveAsset:async(_p:string,_s:string,a:any)=>({id:'script-'+a.name})}));
vi.mock('../copy-video',()=>({produceCopyJob:async(_s:any,_d:any,job:any,o:any)=>{state.produced.push({job,o});if(state.fail)throw state.fail;return {job:{id:job.id},produced:{output_asset_id:'film-mp4'},ready:true,issues:[]};}}));
vi.mock('./chain',async()=>{
 const original=await vi.importActual<any>('./chain');
 return {...original,assertOwnReady:()=>{},docs:async()=>({report:'Raport: pies z gęstą sierścią',avatar:'Avatar',offer:'Oferta',beliefs:'Przekonania',facts:{}}),
  faktySesji:async()=>({photo_asset_id:'sku',uzycie:'Podłącz do węża, wlej szampon, naciśnij spust.'}),
  ask:async(_s:any,_d:any,key:string,o:any)=>{state.asked.push({key,...o});const k=key.replace(/-v\d+(-f\d+)?$/,'');return o.parse(state.reply[k]);},
  finishOwn:async(_s:any,_d:any,_j:any,warnings:any,result:any)=>{state.finished={...result,warnings};}};
});
import {runOwnFilm,parseFilmScript,parseFilmFix,FILM_SCRIPT_METHOD,FILM_PLAN_METHOD,FILM_PRESENTER_BRIEFS,FILM_FORMAT} from './film';
import {OWN_FILM_POLICY} from '../../shared/own-generation';
import {ownFilmPrompt,OWN_FILM_SELF_REVIEW,OWN_FILM_PRODUCTION_POLICY} from '../copy-video-film';
import {FILM_VOICE_POLICY,parseFilmNarration,closeFilmNarration,filmDeliveryIssues} from './film-narrative';
import {KnownToolError} from '../types';
import {FILM_VOICE_CAST_POLICY} from './film-voices';
import {ShutdownSignal} from '../fleet-chain';

const scene=(id:string,start:number,end:number,speech:string,o:any={})=>({id,start,end,frame:'pip',visual_en:'Static phone propped on the washing machine, she bathes a wet golden retriever in the tub, '+id,
 selfie_en:'Selfie on the sofa, front camera at arm\'s length, rolls her eyes and laughs, '+id,product_action:'',speech,delivery:'luźno',on_screen_text:'',sound:'woda',...o});
const script={title:'Kąpiel bez potopu',duration_s:30,format:'selfie-story-v1',layout:'pip',story:'Kąpiel psa: woda wszędzie, szampon w podszerstku, a potem spust zatrzymuje wodę.',problems:['rozchlapana woda','szampon w podszerstku'],motivation:'Kąpiel psa bez zalanej łazienki.',
 presenter:{setting:'seductive',who_pl:'Młoda kobieta, ok. 25 lat, pewna siebie',look_en:'Attractive confident woman around 25, long dark hair, natural makeup, warm smile',wardrobe_en:'fitted white crop top and denim shorts',place_en:'small white-tiled bathroom, tub on the right, frosted window, phone propped on the washing machine',selfie_spot_en:'living room sofa, same evening, ceiling lamp',voice:{gender:'female',age:'25',character:'ciepły, lekko figlarny'}},
 sku_identity_en:'Handheld shower sprayer about 20 cm long in sky blue and white, white smooth grip, round white 5-position head, clear 80 ml shampoo tank under a blue cap.',
 pronunciation:[{written:'Bublo',spoken:'Bjublo'}],
 scenes:[scene('s1',0,5,'No to zaczynamy, zanim ucieknie z wanny.'),scene('s2',5,10,'[sighs] Zwykła słuchawka tylko ślizga się po sierści.'),scene('s3',10.2,15,'',{product_action:'Finger releases the trigger, water stops instantly.'}),
  scene('s4',15,21,'[chuckles] Puszczam spust i woda staje. Szampon idzie razem z wodą.',{product_action:'Shampoo foam mixes into the stream.'}),scene('s5',21,26,'[exhales] Dobra. Przynajmniej nie polewam całej podłogi.'),scene('s6',26,30,'[laughs] Bublo jest w linku.')],
 meta:{primary_text:'Kąpiel psa bez zalewania łazienki. Spust zatrzymuje wodę.',headline:'Bublo Spray'},rejected:[{text:'Masz psa?',why:'za ogólne'}]};
const plan={films:[{id:'f1',problems:['rozchlapana woda'],story:'Kąpiel psa, woda wszędzie, spust zatrzymuje wodę i łazienka zostaje sucha.',motivation:'Sucha łazienka',source:'Raport §2',presenter:'Młoda kobieta w łazience',layout:'pip',place:'łazienka',
 selfie_spot:'kanapa wieczorem',hook:'Pies ucieka z wanny',hook_mechanism:'luka informacyjna',emotion:'lekkie rozbawienie'}]};
function fixture(job:any){
 const s:any={id:'session',product_id:'product',status:'running',input:{product:{name:'Bublo'},options:{own:job,own_film_policy:OWN_FILM_POLICY},
  previous_sessions:{research:'research',brand:'brand'},previous:{research:{supplier_materials:{images:[]}},brand:{name:'Bublo',palette:{primary:'#6FBF2F'},logo_asset_id:'logo'},supplier:{selected_product:{sku_id:'sku-1',details:{title:'Pistolet',descriptionHtml:'<p>8 trybów</p>'}}}}}};
 const store:any={researchScreens:async()=>[],rules:async()=>[],concepts:async()=>[],angle:async()=>null,
  addConcept:async(_p:any,_s:any,c:any,key:string)=>{const previous=state.concepts.find(c=>c.job_key===key);if(previous)return previous;const row={id:'concept-'+state.concepts.length,job_key:key,...c};state.concepts.push(row);return row;},
  addCreative:async(_p:any,id:any)=>{const previous=state.creatives.find(c=>c.concept_id===id);if(previous)return previous;const c={id:`00000000-0000-4000-8000-00000000000${state.creatives.length}`,numer:state.creatives.length+1,concept_id:id,versions:[],asset_id:null,status:'queued'};state.creatives.push(c);return c;},
  creative:async(id:any)=>state.creatives.find(c=>c.id===id),concept:async(id:any)=>state.concepts.find(c=>c.id===id),updateCreative:async(id:any,patch:any)=>Object.assign(state.creatives.find(c=>c.id===id),patch)};
 return {s,d:{store,getSession:async()=>s,shuttingDown:()=>false,progress:async()=>{}} as any};
}
beforeEach(()=>{state.asked=[];state.concepts=[];state.creatives=[];state.jobs=[];state.pinned=new Map();state.produced=[];state.finished=null;state.fail=null;state.reviewed=[];state.conceptUpdates=[];
 state.reply={'film-plan':plan,'film-script':structuredClone(script),'film-fix':{script:{...structuredClone(script),scenes:script.scenes.map(x=>x.id==='s5'?{...x,speech:'[exhales] Dobra. Przynajmniej podłoga sucha.'}:x)},changes:'Spokojniejsze zakończenie',production_notes:'Nowa mowa tylko w s5'}};});

it('the Opus author picks the story, closes the script with the chosen presenter and one production session films it',async()=>{
 const {s,d}=fixture({job:'film',count:1,length:'standard',presenter:'seductive',notes:'Łazienka, golden retriever'});
 await runOwnFilm(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['film-plan-v1','film-script-v1-f1']);
 expect(state.asked.every(x=>x.model==='claude-opus-5-5'&&x.effort==='xhigh'&&x.timeoutSec===290&&x.keepPaid===true&&x.retryModelTimeout===false&&!x.schema)).toBe(true);
 expect(state.asked[0].instructions).toContain(FILM_PLAN_METHOD);expect(state.asked[1].instructions).toContain(FILM_SCRIPT_METHOD);
 // The plan gets the same hook knowledge as the image ads, so a series varies its mechanisms.
 expect(state.asked[0].instructions).toContain('WIEDZA O HAKACH');expect(FILM_PLAN_METHOD).toContain('hook_mechanism');expect(FILM_PLAN_METHOD).toContain('inna dominująca emocja');
 expect(FILM_SCRIPT_METHOD).toContain('wzorcowa rolka UGC');expect(FILM_SCRIPT_METHOD).toContain('Telefonu, który nagrywa, nigdy nie widać');expect(FILM_SCRIPT_METHOD).toContain('[laughs]');
 expect(FILM_PRESENTER_BRIEFS.gentleman).toContain('bez koszuli');expect(FILM_SCRIPT_METHOD).toContain(FILM_PRESENTER_BRIEFS.seductive);expect(FILM_PRESENTER_BRIEFS.seductive).toContain('bez nagości');
 // The person is sexy and well-groomed in every setting; only the room and the recording stay homely.
 for(const x of Object.values(FILM_PRESENTER_BRIEFS))expect(x).toMatch(/seksown/);
 expect(FILM_SCRIPT_METHOD).not.toContain('Domowy strój bez stylizacji');expect(FILM_SCRIPT_METHOD).not.toContain('nie modelka');expect(FILM_SCRIPT_METHOD).toContain('amatorskie i domowe jest nagranie i wnętrze');
 expect(state.asked[1].instructions).toContain('WSKAZÓWKI OPERATORA');expect(state.asked[1].images).toEqual(['sku','logo']);
 const material=JSON.parse(state.asked[1].prompt.split('\n').slice(1).join('\n'));
 expect(material.chosen.id).toBe('f1');expect(material.request).toMatchObject({count:1,length_s:30,presenter:'seductive'});expect(material.research.report).toContain('pies');expect(material.usage).toContain('spust');
 const concept=state.concepts[0];
 expect(concept).toMatchObject({medium:'wideo',aspect:'9:16',source:'research',slogan:'Kąpiel bez potopu',copy_pl:{headline:'Bublo Spray'}});
 expect(concept.editorial.generation_method).toBe(OWN_FILM_POLICY);expect(concept.editorial.film).toMatchObject({presenter_setting:'seductive',length:'standard'});
 expect(concept.produkcja).toContain('„No to zaczynamy, zanim ucieknie z wanny.”');
 // The small gap 7 → 7.2 is closed; the script is the source of the production job.
 const job=state.jobs[0];expect(job.source_probe).toEqual({kind:'own_script',duration_s:29.8});expect(job.source_ad_id).toBe('film-concept-0');expect(job.source_asset_id).toBe('script-scenariusz-film-1.json');
 expect(job.context).toMatchObject({production_policy:OWN_FILM_PRODUCTION_POLICY,review_policy:'self-review-v1',audio_render_policy:'phone-recording-v1',speech_policy:'conversational-reels-v1',
  video_policy:{model:'seedance_2_5',generate_audio:false},reference_policy:'selected-sku-shots-v2',format:'9:16',photo_ids:['sku'],logo_id:'logo',supplier:{selected_image_asset_id:'sku',sku_id:'sku-1'},presenter_setting:'seductive',job_budget_usd:45});
 expect(job.context.script.scenes[2]).toMatchObject({start:10,end:14.8});expect(job.context.script.format).toBe(FILM_FORMAT);
 expect(concept.editorial.film.plan).toMatchObject({hook_mechanism:'luka informacyjna',emotion:'lekkie rozbawienie',selfie_spot:'kanapa wieczorem'});
 expect(state.produced[0].o).toMatchObject({prompt:ownFilmPrompt,selfReview:OWN_FILM_SELF_REVIEW,photos:['sku']});
 expect(state.creatives[0]).toMatchObject({status:'done',asset_id:'film-mp4',review:{ready:true,copy_job_id:'job-0'}});
 expect(state.creatives[0].versions[0]).toMatchObject({asset_id:'film-mp4',stage:'film',copy_job_id:'job-0'});
 expect(state.finished).toMatchObject({completed:1,count:1,incomplete:false,generation_method:OWN_FILM_POLICY});
});

it('a failed production keeps the script and ends as an incomplete film for resume',async()=>{
 state.fail=new KnownToolError('Higgsfield: Out of credits');
 const {s,d}=fixture({job:'film',count:1,length:'standard',presenter:'auto',notes:''});
 await runOwnFilm(s,d);
 expect(state.creatives[0]).toMatchObject({status:'error',error:'Higgsfield: Out of credits'});
 expect(state.finished).toMatchObject({completed:0,incomplete:true});expect(state.finished.warnings[0]).toContain('Out of credits');
 expect(state.jobs[0].context.script.presenter.setting).toBe('auto');
});

it('an application rollout during production ends the turn for recovery instead of finishing the session',async()=>{
 state.fail=new ShutdownSignal();
 const {s,d}=fixture({job:'film',count:1,length:'short',presenter:'gentleman',notes:''});
 state.reply['film-script']={...structuredClone(script),duration_s:20,scenes:[script.scenes[0],script.scenes[1],{...script.scenes[3],start:10,end:15},{...script.scenes[5],start:15,end:20}],presenter:{...script.presenter,setting:'gentleman'}};
 await expect(runOwnFilm(s,d)).rejects.toBeInstanceOf(ShutdownSignal);
 expect(state.finished).toBeNull();expect(state.creatives[0].status).toBe('rendering');expect(state.jobs[0].context.job_budget_usd).toBe(32);
});

it('a failed automatic correction still delivers the reviewed first film for checking',async()=>{
 state.fail=new KnownToolError('Film 1: agent nie dostarczył zweryfikowanego finalnego filmu');
 state.reviewed=[{id:'job-0',output_asset_id:'film-rev0',issues:['0:04 dłoń zasłania produkt']}];
 const {s,d}=fixture({job:'film',count:1,length:'standard',presenter:'seductive',notes:''});
 await runOwnFilm(s,d);
 expect(state.creatives[0]).toMatchObject({status:'done',asset_id:'film-rev0',review:{ready:false,copy_job_id:'job-0'}});
 expect(state.creatives[0].review.issues).toEqual(['0:04 dłoń zasłania produkt','Automatyczna poprawka nie powstała: Film 1: agent nie dostarczył zweryfikowanego finalnego filmu']);
 expect(state.finished).toMatchObject({completed:0,incomplete:true});
});

it('an operator fix rewrites the script with the author and continues the delivered film in a new job that inherits its receipts',async()=>{
 const {s,d}=fixture({job:'film',count:1,length:'standard',presenter:'seductive',notes:''});
 await runOwnFilm(s,d);
 const fix={...s,id:'fix-session',input:{...s.input,options:{own:{job:'film_fix',creative_id:'00000000-0000-4000-8000-000000000000',text:'Zakończenie spokojniejsze',scope:'speech'},own_film_policy:OWN_FILM_POLICY}}};
 await runOwnFilm(fix,d);
 expect(state.asked.at(-1).key).toBe('film-fix-v1');
 const prompt=JSON.parse(state.asked.at(-1).prompt.split('\n').slice(1).join('\n'));
 expect(prompt).toMatchObject({operator_notes:'Zakończenie spokojniejsze',scope:'speech',previous_review:{issues:['0:08 końcówka produktu']}});
 const job=state.jobs.at(-1);
 expect(job).toMatchObject({session_id:'fix-session',source_ad_id:'film-concept-0',parent_job_id:'job-0'});
 expect(job.context.correction).toBeUndefined();expect(job.context.operator_correction).toMatchObject({notes:'Zakończenie spokojniejsze',scope:'speech',previous_job_id:'job-0'});
 expect(job.context.operator_correction.instruction).toContain('wyłącznie mowę v4');
 expect(job.context.script.scenes.find((x:any)=>x.id==='s5').speech).toBe('[exhales] Dobra. Przynajmniej podłoga sucha.');
 expect(state.creatives[0].versions).toHaveLength(1);expect(state.finished.summary).toBe('Poprawiony film jest gotowy.');
 expect(state.conceptUpdates[0][2]).toContain('„[exhales] Dobra. Przynajmniej podłoga sucha.”');expect(JSON.parse(state.conceptUpdates[0][5]).scenes[4].speech).toBe('[exhales] Dobra. Przynajmniej podłoga sucha.');
});

it('rejects scripts that break the ad setting, recite too many words or miss the requested length',()=>{
 expect(()=>parseFilmScript({...script,presenter:{...script.presenter,setting:'auto'}},{lengthS:30,presenter:'gentleman'})).toThrow('ustawieniu reklamy');
 expect(()=>parseFilmScript({...script,scenes:script.scenes.map(x=>({...x,speech:Array(30).fill('słowo').join(' ')}))},{lengthS:30,presenter:'seductive'})).toThrow('recytować');
 expect(()=>parseFilmScript(script,{lengthS:45,presenter:'seductive'})).toThrow('zamiast ok. 45 s');
 expect(()=>parseFilmScript({...script,scenes:script.scenes.map(x=>({...x,product_action:''}))},{lengthS:30,presenter:'seductive'})).toThrow('produkt w działaniu');
 expect(()=>parseFilmScript({...script,scenes:[...script.scenes.slice(0,3),{...script.scenes[3],start:14}]},{lengthS:30,presenter:'seductive'})).toThrow('bez luk');
});

it('production notes listed by the author become text instead of stopping the paid film',()=>{
 const o={lengthS:30,presenter:'seductive',format:FILM_FORMAT};
 expect(parseFilmScript({...script,production_notes:['Głos: głos żeński, eleven_v4.','',' Nie pokazuj liczby na LCD jako obietnicy. ']},o).production_notes).toBe('Głos: głos żeński, eleven_v4.\nNie pokazuj liczby na LCD jako obietnicy.');
 expect(parseFilmScript({...script,production_notes:{glos:'żeński',ujecia:['s5 po audio']}},o).production_notes).toBe('glos: żeński\nujecia: s5 po audio');
 expect(parseFilmScript({...script,production_notes:'Zwykły tekst'},o).production_notes).toBe('Zwykły tekst');
 expect(parseFilmFix({script,changes:'Spokojniejsze zakończenie',production_notes:['Nowa mowa tylko w s5','Tło zostaje']},o).production_notes).toBe('Nowa mowa tylko w s5\nTło zostaje');
});

it('selfie-story: a silent background in 4–7 s pieces under a selfie window with emotion tags',()=>{
 const o={lengthS:30,presenter:'seductive',format:FILM_FORMAT};
 expect(parseFilmScript(script,o).format).toBe(FILM_FORMAT);
 // The layout is fixed: an author's habit (intercut, an end frame) is normalised instead of losing the paid script.
 const fixed=parseFilmScript({...script,layout:'intercut',scenes:script.scenes.map(x=>x.id==='s6'?{...x,frame:'end'}:x)},o);
 expect([fixed.layout,...fixed.scenes.map(x=>x.frame)].every(x=>x==='pip')).toBe(true);
 expect(()=>parseFilmScript({...script,presenter:{...script.presenter,selfie_spot_en:''}},o)).toThrow('selfie_spot_en');
 expect(()=>parseFilmScript({...script,scenes:script.scenes.map(x=>x.id==='s2'?{...x,selfie_en:''}:x)},o)).toThrow('Scena s2 nie opisuje okienka');
 expect(()=>parseFilmScript({...script,scenes:[{...script.scenes[0],end:16},...script.scenes.slice(3).map(x=>x.id==='s4'?{...x,start:16}:x)]},o)).toThrow('jednym nagraniu tła');
 expect(()=>parseFilmScript({...script,scenes:script.scenes.map(x=>({...x,speech:x.speech.replace(/\[[a-z ]+\] /,'')}))},o)).toThrow('Za mało emocji');
 expect(()=>parseFilmScript({...script,scenes:script.scenes.map(x=>x.id==='s6'?{...x,speech:'[laughs Bublo jest w linku.'}:x)},o)).toThrow('pełnych nawiasów');
 // Tags are directions, not spoken words: 30 words plus a tag per scene still fits 30 s.
 expect(()=>parseFilmScript({...script,scenes:script.scenes.map(x=>({...x,speech:'[laughs] [sighs] '+Array(15).fill('słowo').join(' ')}))},o)).not.toThrow();
 // Older scripts (fixes of earlier films) keep their own layout rules.
 const {format:_f,...older}=script;
 expect(parseFilmScript({...older,layout:'intercut',scenes:script.scenes.map(x=>({...x,frame:'demo',selfie_en:''}))},{lengthS:30,presenter:'seductive'}).format).toBeUndefined();
});

const narrativeText='[confident] Wczoraj zaprosiłam znajomych i zamiast usiąść z nimi przy stole, cały wieczór pilnowałam jedzenia. Ktoś mnie wołał, a ja znowu biegłam sprawdzać, czy już gotowe. Najgorsze, że kiedy w końcu podałam obiad, sama nie miałam już ochoty jeść. Dlatego teraz ustawiam temperaturę w telefonie i wracam do rozmowy. Sonda zostaje w środku, a ja nie muszę co chwilę podnosić pokrywki. Kiedy dostaję sygnał, sprawdzam mięso i podaję wszystkim razem. Dla mnie właśnie o to chodzi: zaprosić ludzi do siebie i faktycznie spędzić z nimi wieczór.';
function modernScript(){const x=structuredClone(script);const words=narrativeText.split(' ');x.scenes.forEach((s,i)=>s.speech=words.slice(Math.floor(i*words.length/x.scenes.length),Math.floor((i+1)*words.length/x.scenes.length)).join(' '));return x;}
it('closes the entire fluent narration before the storyboard and preserves it exactly without a tag quota',async()=>{
 const {s,d}=fixture({job:'film',count:1,length:'standard',presenter:'seductive',notes:'Żwawo jak Bublo'});s.input.options.own_film_voice_policy=FILM_VOICE_POLICY;s.input.options.own_film_voice_cast_policy=FILM_VOICE_CAST_POLICY;
 state.reply['film-narration']={text:narrativeText,delivery:'Żwawa, zaangażowana wypowiedź UGC, naturalne akcenty i płynna opowieść.',target_wpm:175};state.reply['film-script']=modernScript();
 await runOwnFilm(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['film-plan-v2','film-narration-v2-f1','film-script-v2-f1']);
 expect(state.asked[2].effort).toBe('medium');
 expect(JSON.parse(state.asked[2].prompt.split('\n').slice(1).join('\n')).research).toBeUndefined();
 expect(state.asked[1].effort).toBe('xhigh');
 expect(state.jobs[0].context.script.narration).toMatchObject({policy:FILM_VOICE_POLICY,text:narrativeText});
 expect(state.jobs[0].context.script.presenter.voice.character).toBe(state.reply['film-narration'].delivery);
 expect(state.jobs[0].context.voice_cast_policy).toBe(FILM_VOICE_CAST_POLICY);
 expect(ownFilmPrompt(state.jobs[0].context)).toContain('NAJPIERW WYKONANIE GŁOSU');
 expect(ownFilmPrompt(state.jobs[0].context)).toContain('narration-timing.json');
});
it('rejects a sparse narration and a storyboard that silently turns the whole story into labels',()=>{
 const n=parseFilmNarration({text:narrativeText,delivery:'Żwawa i płynna opowieść do obserwujących.'},30);
 expect(()=>parseFilmNarration({text:Array(66).fill('słowo').join(' '),delivery:n.delivery},33)).toThrow('tylko 66');
 expect(()=>closeFilmNarration(script,n)).toThrow('zmieniły zamkniętą narrację');
 const x=modernScript();expect(()=>closeFilmNarration(x,n)).not.toThrow();
 expect(filmDeliveryIssues(33,{script:{narration:{policy:FILM_VOICE_POLICY,text:Array(66).fill('słowo').join(' ')}}})).toHaveLength(1);
 expect(filmDeliveryIssues(30,{script:{narration:{...n,policy:FILM_VOICE_POLICY}}})).toEqual([]);
});

it('retains phrase-specific voice and facial direction and rejects unanchored or ambiguous reactions',()=>{
 const beat={quote:'Ktoś mnie wołał',voice:'Szybka uwaga na boku, z lekką irytacją.',selfie_en:'Glance sideways with a brief incredulous eyebrow lift, then reconnect with the lens.'};
 const n=parseFilmNarration({text:narrativeText,delivery:'Żwawa opowieść z dopowiedzeniem i zmianą intencji.',performance_beats:[beat]},30);
 expect(closeFilmNarration(modernScript(),n).narration.performance_beats).toEqual([beat]);
 expect(()=>parseFilmNarration({...n,performance_beats:[{...beat,quote:'Nie ma takiej frazy'}]},30)).toThrow('dokładny fragment');
 expect(()=>parseFilmNarration({...n,performance_beats:[{...beat,quote:'przy stole'}],text:narrativeText+' przy stole'},30)).toThrow('jeden dokładny');
 expect(parseFilmNarration({text:narrativeText,delivery:n.delivery},30).performance_beats).toEqual([]);
});

it('a spoken-story correction keeps the new narration and facial beats without legacy delivery instructions',async()=>{
 const {s,d}=fixture({job:'film',count:1,length:'standard',presenter:'seductive',notes:''});s.input.options.own_film_voice_policy=FILM_VOICE_POLICY;s.input.options.own_film_voice_cast_policy=FILM_VOICE_CAST_POLICY;
 const n={text:narrativeText,delivery:'Żwawa opowieść, krótkie dopowiedzenia na jednym oddechu.',performance_beats:[{quote:'Ktoś mnie wołał',voice:'Z rozbawionym niedowierzaniem, krótkie dopowiedzenie.',selfie_en:'A quick sideways glance, incredulous eyebrow lift, then an amused half-smile.'}]};
 state.reply['film-narration']=n;state.reply['film-script']=modernScript();
 await runOwnFilm(s,d);
 state.reply['film-fix-narration']=n;state.reply['film-fix']={script:modernScript(),changes:'Intencja i mimika zamiast wyliczania.',production_notes:'Zachowaj tło, dopasuj okienko do fraz.'};
 await runOwnFilm({...s,id:'fix-flow',input:{...s.input,options:{...s.input.options,own:{job:'film_fix',creative_id:state.creatives[0].id,text:'Płynniej, z mimiką pasującą do myśli.',scope:'all'}}}},d);
 expect(state.jobs.at(-1).context.script.narration.performance_beats).toEqual(n.performance_beats);
 expect(state.jobs.at(-1).context.voice_cast_policy).toBe(FILM_VOICE_CAST_POLICY);
 const fix=state.asked.at(-1);
 expect(fix.key).toBe('film-fix-v2');
 expect(fix.instructions).not.toContain('Tempo ok. 2–2,5');
 expect(fix.instructions).not.toContain('Średnio jeden tag');
 expect(JSON.parse(fix.prompt.split('\n').slice(1).join('\n')).closed_narration.performance_beats).toEqual(n.performance_beats);
});

it('reads production-only notes and alternative labels without changing or dropping an actual shot',()=>{
 const x=structuredClone(script) as any;x.scenes.push({id:'analysis_markdown',start:null,end:null,frame:'pip',speech:'',visual_en:'',selfie_en:'',delivery:'Dane głosu uzupełni produkcja po pomiarze.'});x.rejected=[{option:'Nieprzyjęta wersja obrazu',why:'Niewłaściwy kadr'}];
 const read=parseFilmScript(x,{lengthS:30,presenter:'seductive'});
 expect(read.scenes).toHaveLength(6);expect(read.production_notes).toContain('Dane głosu');expect(read.rejected[0].text).toBe('Nieprzyjęta wersja obrazu');
 x.scenes.at(-1).speech='Prawdziwa wypowiedź';expect(()=>parseFilmScript(x,{lengthS:30,presenter:'seductive'})).toThrow();
});
