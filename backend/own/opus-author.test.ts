import {beforeEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({asked:[] as any[],renders:[] as any[],concepts:[] as any[],creatives:[] as any[],reply:{} as any,finished:null as any,renderErrors:[] as (string|null)[],anatomy:null as any}));
vi.mock('../db',()=>({baza:()=>({query:async()=>({rows:[]})})}));
vi.mock('../product-anatomy',async()=>({...await vi.importActual<any>('../product-anatomy'),ensureProductAnatomy:async()=>state.anatomy}));
vi.mock('./chain',async()=>{
 const original=await vi.importActual<any>('./chain');
 return {...original,assertOwnReady:()=>{},docs:async()=>({report:'Pełny raport §3 walizki',avatar:'Pełny avatar',offer:'Pełna oferta',beliefs:'Przekonania',facts:{}}),
  faktySesji:async()=>({photo_asset_id:'sku',uzycie:null}),
  ask:async(_s:any,_d:any,key:string,o:any)=>{state.asked.push({key,...o});const k=key.replace(/-v[1-6]/,'');const r=state.reply[k]??state.reply[k.replace(/-k\d+$/,'')];return o.parse(r);},
  tool:async(_s:any,_d:any,name:string,args:any)=>{state.renders.push({name,args});const error=state.renderErrors.shift();return error?{error}:{assets:[{id:'image-'+state.renders.length}]};},
  finishOwn:async(_s:any,_d:any,_j:any,_w:any,result:any)=>{state.finished=result;}};
});
import {runFastOwn} from './fast';
import origin from './session-origin.json';
import history from './opus-author-origin.json';
import {OPUS_AUTHOR_POLICY,OPUS_COPY_V2,OPUS_ART_V2,OPUS_REVIEW_V2,OPUS_WORDS_METHOD,OPUS_IDENTITY_METHOD,OPUS_SITUATIONS_METHOD,OPUS_WORDS_V4_METHOD,OPUS_WORDS_V5_METHOD,OPUS_SITUATIONS_V5_METHOD,OPUS_WORDS_V6_METHOD,OPUS_SITUATIONS_V6_METHOD,OPUS_ART_V6,opusUsageCandidates,OPUS_ART_IDS,parseOpusArt,parseOpusCopy,parseOpusReview,opusAdPrompt,opusUsedTexts} from './opus-author';
import {ProductIdentity,OWN_BOLD_COPY_POLICY,BOLD_COPY_METHOD,OWN_STORY_POLICY,STORY_METHOD} from './arguments';
import {OPUS_SCENE_RECOVERY_POLICY,parseOpusSceneRecovery,OPUS_REVIEW_POLICY,OPUS_REVIEW_WHOLE,OPUS_REVIEW_AFTER} from './opus-author';
import {TRESC_ODRZUCONA} from '../image-provider';

const identity={sku_identity:'Match reference 1: one horizontal silver scale with a green LCD, black webbing belt through the carry handle, load hanging below, taut strap; no wordmark on the device.',
 logo_description:'teal open circle with a small gap and a dark slate wordmark',cta:'Sprawdź wagę Marka →'};
const direct={id:'c1',voice:'direct',source:'Raport §3: kilka toreb',motivation:'Dwie walizki na jeden wyjazd: zważyć obie zamiast zgadywać.',rejected:['Dwie walizki, jeden limit? — zagadka'],
 headline:'Jedna walizka za ciężka, druga pusta?',body:'Zważ obie Marką przy pakowaniu.'};
const story={id:'c2',voice:'casual',source:'Raport §4',motivation:'Ważenie w domu zamiast przy odprawie.',rejected:[],caption_lines:'trzy dni do wyjazdu\nwalizka stoi w przedpokoju\npakuję, wyjmuję, znowu pakuję\nwięc ważę ją od razu'};
const scene='Tall narrow photograph in an ordinary hallway; one forearm from the top edge lifts the scale, the strap through the handle, suitcase 2 cm above the floor.';
function fixture(job:any){
 const s:any={id:'session',product_id:'product',status:'running',input:{options:{own:job,own_fast_policy:'copy-then-art-v5',own_visual_policy:OPUS_AUTHOR_POLICY,own_writing_policy:'research-arguments-v1',own_offer_policy:'offer-functions-v1'},
  previous_sessions:{research:'research',brand:'brand'},previous:{brand:{name:'Marka',palette:{primary:'#1F8A84',dark:'#24343A'},logo_asset_id:'logo'},supplier:{selected_product:{sku_id:'chosen-sku',details:{title:'Waga'}}}}}};
 const store:any={researchScreens:async()=>[],rules:async()=>[],concepts:async()=>[{visible_text:['Stary nagłówek aplikacji'],editorial:{fast:{visual_policy:'t3-opus-author-v3'}}},{visible_text:['Odrzucony v7'],editorial:{fast:{visual_policy:'catalog-brand-v7'}}}],
  addConcept:async(_p:any,_s:any,c:any,key:string)=>{const previous=state.concepts.find(c=>c.job_key===key);if(previous)return previous;const row={id:'concept-'+state.concepts.length,job_key:key,...c};state.concepts.push(row);return row;},
  saveSceneRecovery:async(id:string,_p:string,image_prompt:string,recovery:any)=>{const c=state.concepts.find(c=>c.id===id);c.image_prompt=image_prompt;c.editorial.opus={...c.editorial.opus,context:recovery.context,caption_position:recovery.caption_position,scene_recovery:recovery};},
  addCreative:async(_p:any,id:any)=>{const previous=state.creatives.find(c=>c.concept_id===id);if(previous)return previous;const c={id:'creative-'+state.creatives.length,numer:state.creatives.length+1,concept_id:id,versions:[],asset_id:null,status:'queued'};state.creatives.push(c);return c;},
  creative:async(id:any)=>state.creatives.find(c=>c.id===id),updateCreative:async(id:any,patch:any)=>Object.assign(state.creatives.find(c=>c.id===id),patch)};
 return {s,d:{store,getSession:async()=>s,shuttingDown:()=>false,progress:async()=>{}} as any};
}
beforeEach(()=>{state.asked=[];state.renders=[];state.concepts=[];state.creatives=[];state.finished=null;state.renderErrors=[];state.anatomy=null;
 state.reply={'opus-situations':{situations:[{id:'c1',voice:'direct',source:direct.source,motivation:direct.motivation,moment:'Dwie walizki przy drzwiach, jedna się nie domyka.'},{id:'c2',voice:'casual',source:story.source,motivation:story.motivation,moment:'Wieczorem przed wyjazdem ważę walizkę w domu.'}]},'opus-identity':{sku_identity:identity.sku_identity,logo_description:identity.logo_description},'opus-copy':{identity,cta:identity.cta,drafts:[direct,story]},'opus-art':{placements:[{slot:'k1',copy_id:'c1',art:'editorial',context:scene},{slot:'k2',copy_id:'c1',art:'split',context:scene+' Left: guessing; right: weighing.'},{slot:'k3',copy_id:'c2',art:'native',context:scene+' Upper quarter calm.',caption_position:'Center the four lines at x=50%, y=5-20% on the calm wall.'}]},
  'opus-review':{defect:null}};});

it('one Opus author writes closed words, binds literal ART and scene, renders all and reviews each render once',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:3,render:true,aspect:'4:5'});
 await runFastOwn(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['opus-identity-v6','opus-situations-v6','opus-copy-v6','opus-art-v6','opus-review-v6-k1','opus-review-v6-k2','opus-review-v6-k3']);
 expect(state.asked.every(x=>x.model==='claude-opus-5-5'&&x.effort==='xhigh'&&x.retryModelTimeout===false&&x.keepPaid===true&&!x.schema&&x.timeoutSec===290)).toBe(true);
 // Real editorial history and used words are material of the author, not the format catalog.
 const situations=JSON.parse(state.asked[1].prompt.split('\n').slice(1).join('\n'));const material=JSON.parse(state.asked[2].prompt.split('\n').slice(1).join('\n'));
 expect(situations.research.report).toContain('Pełny raport');expect(situations.accepted_copy_sets).toHaveLength(15);expect(situations.editorial_history).toBeUndefined();
 expect(material.situations.map((x:any)=>x.id)).toEqual(['c1','c2']);expect(material.research.report).toContain('Pełny raport');expect(material.sku).toMatchObject({title:'Waga'});
 expect(material.review_log).toBeUndefined();expect(state.asked[2].instructions).toContain(OPUS_WORDS_V6_METHOD);expect(state.asked[1].instructions).toContain(OPUS_SITUATIONS_V6_METHOD);expect(state.asked[0].instructions).toContain(OPUS_IDENTITY_METHOD);
 expect(material.editorial_history.redaction_pairs).toHaveLength(4);expect(material.editorial_history.accepted_copy_sets).toHaveLength(15);
 expect(material.used_texts).toContainEqual({from:'aplikacja',text:['Stary nagłówek aplikacji']});
 expect(state.asked[1].prompt).not.toContain('format_catalog');expect(state.asked[1].images).toEqual(['sku','logo']);expect(state.asked[0].images).toEqual(['sku','logo']);
 expect(state.asked[3].prompt).toContain(origin.graphic_directions.find(g=>g.id==='split')!.instruction);
 // Direct ad: COMMON + identity + brand + LITERAL ART + scene + exact words in the order of the accepted trial.
 const ad=state.renders[0].args.prompt as string;
 const order=['THIS TASK TESTS GRAPHIC DIVERSITY','EXACT SKU IDENTITY:\n'+identity.sku_identity,'ACTUAL BRAND IDENTITY:\nMarka.','MANDATORY GRAPHIC LANGUAGE:\n'+origin.graphic_directions.find(g=>g.id==='editorial')!.instruction,
  'SPECIFIC PHOTO/ART CONTEXT:\n'+scene,'EXACT HEADLINE:\n'+direct.headline,'EXACT BODY:\n'+direct.body,'EXACT CTA:\n'+identity.cta,history.final_checks.trim()];
 const at=order.map(x=>ad.indexOf(x));expect(at.every(i=>i>=0)).toBe(true);expect([...at].sort((a,b)=>a-b)).toEqual(at);
 expect(ad.startsWith(origin.complete_ad_prompt)).toBe(true);expect(ad).toContain('primary #1F8A84');
 expect(state.renders[0].args.reference_asset_ids).toEqual(['sku','logo']);
 // The same good words may receive another, different literal design.
 expect(state.renders[1].args.prompt).toContain(origin.graphic_directions.find(g=>g.id==='split')!.instruction);
 expect(state.concepts[0].visible_text).toEqual([direct.headline,direct.body,identity.cta]);expect(state.concepts[1].visible_text).toEqual(state.concepts[0].visible_text);
 // Native: plain photograph first, then the exact caption edited into the same raster; no logo.
 const photo=state.renders.find(r=>r.args.name.includes('opus-photo'))!;const caption=state.renders.find(r=>r.args.name.includes('opus-story'))!;
 expect(photo.args.prompt.startsWith(history.native_photo_header)).toBe(true);expect(photo.args.reference_asset_ids).toEqual(['sku']);
 expect(caption.args.reference_asset_ids).toEqual([photo.args.name&&'image-'+(state.renders.indexOf(photo)+1),'sku']);
 expect(caption.args.prompt).toContain('EXACT CAPTION, MANDATORY LINE BREAKS:\ntrzy dni do wyjazdu\nwalizka stoi w przedpokoju\npakuję, wyjmuję, znowu pakuję\nwięc ważę ją od razu');
 expect(caption.args.prompt).toContain('use EXACTLY the four lines');expect(state.concepts[2].editorial.fast.branding).toBe('none');
 expect(state.renders).toHaveLength(4);expect(state.creatives.every(c=>c.status==='done')).toBe(true);
 expect(state.concepts.every(c=>c.format_id===null&&c.editorial.fast.visual_policy===OPUS_AUTHOR_POLICY&&c.editorial.opus.author.model==='claude-opus-5-5')).toBe(true);
 expect(state.finished).toMatchObject({completed:3,count:3,author:{model:'claude-opus-5-5',effort:'xhigh'}});
});

it('a concrete defect seen by the author gets exactly one scoped edit with the previous ad, SKU and logo; no second review',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});
 state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'phone',context:scene}]};
 state.reply['opus-review']={defect:'Na LCD widać 88888.',correction:'Edit ONLY the LCD so no digits can be read; keep everything else unchanged.'};
 await runFastOwn(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['opus-identity-v6','opus-situations-v6','opus-copy-v6','opus-art-v6','opus-review-v6-k1']);
 expect(state.asked[4].images).toEqual(['image-1','sku','logo']);expect(state.asked[4].imageSide).toBe(1024);
 expect(state.renders).toHaveLength(2);expect(state.renders[1].args.reference_asset_ids).toEqual(['image-1','sku','logo']);
 expect(state.renders[1].args.prompt).toContain('Edit ONLY the LCD');expect(state.renders[1].args.prompt).toContain('Reference 1 is the existing complete Marka advertisement');
 expect(state.creatives[0].asset_id).toBe('image-2');expect(state.creatives[0].versions.map((v:any)=>v.asset_id)).toEqual(['image-1','image-2']);
 expect(state.finished.author_reviews).toEqual([{slot:'k1',defect:'Na LCD widać 88888.',correction:'Edit ONLY the LCD so no digits can be read; keep everything else unchanged.'}]);
});

it('pinned whole-scene review checks every object, fixes all defects in one edit and looks once at the result',async()=>{
 const run=async(after:any)=>{
  state.asked=[];state.renders=[];state.concepts=[];state.creatives=[];
  const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_review_policy=OPUS_REVIEW_POLICY;
  state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'phone',context:scene}]};
  state.reply['opus-review']={defect:'Dwa paski na wadze; rower dziecięcy w tle ma oponę i łańcuch motocykla.',correction:'Edit ONLY the duplicate strap and the bicycle: one strap; a narrow bicycle tyre and a thin bicycle chain; keep everything else unchanged.'};
  state.reply['opus-review-after']=after;
  await runFastOwn(s,d);
 };
 await run({defect:null});
 expect(state.asked.map(x=>x.key)).toEqual(['opus-identity-v6','opus-situations-v6','opus-copy-v6','opus-art-v6','opus-review-v6-k1','opus-review-after-v1-k1']);
 expect(state.asked[4].instructions).toContain(OPUS_REVIEW_WHOLE);expect(OPUS_REVIEW_WHOLE).toContain('łańcuch rowerowy');
 const after=state.asked[5];expect(after.instructions).toContain(OPUS_REVIEW_AFTER);expect(after.images).toEqual(['image-2','sku','logo']);
 expect(JSON.parse(after.prompt.split('\n').slice(1).join('\n'))).toMatchObject({context:scene,correction:expect.stringContaining('thin bicycle chain')});
 expect(state.creatives[0]).toMatchObject({status:'done',asset_id:'image-2',review:null});
 // A defect that stays after the only correction goes to the operator, not silently to the campaign.
 await run({defect:'Łańcuch nadal jest gruby jak w motocyklu.'});
 expect(state.creatives[0]).toMatchObject({status:'done',asset_id:'image-2',review:{ready:false,issues:['Po poprawce autora: Łańcuch nadal jest gruby jak w motocyklu.']}});
 expect(state.finished.author_reviews[0]).toMatchObject({remaining:'Łańcuch nadal jest gruby jak w motocyklu.'});
});

it('format jobs and corrections keep their earlier policies',async()=>{
 const {s,d}=fixture({job:'concepts',source:'format',format_id:'headline-ads',count:1,render:true});s.input.options.own_visual_policy='catalog-brand-v7';
 state.reply={product:{description:'Waga bagażowa',components:['Waga']},copy:[{id:'c1',angle:'x',voice:'direct',visible_text:['Tekst']}],placements:[{slot:'k1',copy_id:'c1',format_id:'headline-ads',execution:'x',image_prompt:'x'.repeat(30)}]};
 await runFastOwn(s,d).catch(()=>{});
 expect(state.asked.some(x=>x.key.startsWith('opus-'))).toBe(false);
});

it('reads unambiguous variants of the same answer instead of rejecting a paid response',()=>{
 expect(ProductIdentity.parse({description:'Mata silikonowa',components:[{name:'Mata',description:'szara 37x14'},'Kołnierz']}).components).toEqual(['Mata: szara 37x14','Kołnierz']);
 const r=parseOpusCopy({identity,drafts:[direct,story]},4);
 expect(r.drafts[0].rejected).toEqual([{text:'Dwie walizki, jeden limit? — zagadka',why:''}]);expect(r.drafts[1].caption_lines).toHaveLength(4);
 expect(()=>parseOpusCopy({identity,drafts:[{...direct,body:''}]},4)).toThrow();
 expect(()=>parseOpusCopy({identity,drafts:[direct,{...direct,id:'c2'},{...direct,id:'c3'}]},2)).toThrow(/najwyżej 2/);
 expect(parseOpusReview({defect:'',correction:''})).toEqual({defect:null,correction:null});
});

it('art binds only literal ART ids to direct words and native only to a casual story',()=>{
 const drafts=parseOpusCopy({identity,drafts:[direct,story]},4).drafts;
 expect(OPUS_ART_IDS).toEqual(['phone','minimal','poster','scrapbook','editorial','explainer','split','macro','illustrated','dark']);
 expect(()=>parseOpusArt({placements:[{slot:'k1',copy_id:'c1',art:'native',context:scene}]},drafts,['k1'])).toThrow();
 expect(()=>parseOpusArt({placements:[{slot:'k1',copy_id:'c1',art:'headline-ads',context:scene}]},drafts,['k1'])).toThrow();
 expect(()=>parseOpusArt({placements:[{slot:'k1',copy_id:'c2',art:'native',context:scene}]},drafts,['k1'])).toThrow(/położenia/);
 expect(parseOpusArt({placements:[{slot:'k2',copy_id:'c1',art:'Poster',context:scene},{slot:'k1',copy_id:'c1',art:'dark',context:scene}]},drafts,['k1','k2']).map(p=>p.art)).toEqual(['dark','poster']);
});

it('the render prompt adapts only the aspect of COMMON and passes binding operator rules',()=>{
 const p=opusAdPrompt({aspect:'9:16',identity,brand:{name:'Marka',palette:[{hex:'#111111',role:'text'}]},art:'poster',context:scene,draft:parseOpusCopy({identity,drafts:[direct]},1).drafts[0],rules:[{tresc:'Bez psów',kiedy:''}]});
 expect(p).toContain('Polish advertisement, portrait 9:16.');expect(p).toContain('text #111111');expect(p).toContain('OPERATOR RULES (binding):\n[{"text":"Bez psów","when":""}]');
 expect(opusUsedTexts('Aerko',[]).filter(x=>x.from==='wzorzec')).toHaveLength(5);expect(opusUsedTexts('Nowa',[])).toEqual([]);
});

it('v6 edits with full sources; v5, v4, v3, v2 and v1 sessions keep their paid steps',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:10,render:false});
 state.reply['opus-art']={placements:Array.from({length:10},(_,i)=>({slot:'k'+(i+1),copy_id:'c1',art:OPUS_ART_IDS[i],context:scene}))};
 await runFastOwn(s,d);
 expect(OPUS_AUTHOR_POLICY).toBe('t3-opus-author-v6');
 const [id,situations,words,art]=state.asked;
 expect(id.instructions).toContain('ODBIÓR SERII WZORCOWEJ');expect(situations.instructions).toContain('KRÓTKA HISTORIA była w zaakceptowanych seriach rzadka: 3 z 33');
 expect(situations.instructions).toContain('Okazja, prezent albo ogólna korzyść');expect(words.instructions).toContain('możesz zastąpić, połączyć albo odrzucić');
 const idMaterial=JSON.parse(id.prompt.split('\n').slice(1).join('\n'));
 expect(idMaterial.review_log).toHaveLength(30);expect(idMaterial.correction_examples).toHaveLength(3);
 expect(JSON.parse(situations.prompt.split('\n').slice(1).join('\n')).writing_request.max_situations).toBe(4);
 expect(art.instructions).toContain(OPUS_ART_V2.trim());
 expect(state.concepts).toHaveLength(10);expect(state.concepts[0].editorial.fast).toMatchObject({visual_policy:'t3-opus-author-v6',copy_step:'opus-copy-v6'});
 for(const [policy,keys] of [['t3-opus-author-v5',['opus-identity-v5','opus-situations-v5','opus-copy-v5','opus-art-v5','opus-review-v5-k1']],['t3-opus-author-v4',['opus-identity-v4','opus-situations-v4','opus-copy-v4','opus-art-v4','opus-review-v4-k1']],['t3-opus-author-v3',['opus-identity-v3','opus-copy-v3','opus-art-v3','opus-review-v3-k1']],['t3-opus-author-v2',['opus-copy-v2','opus-art-v2','opus-review-v2-k1']],['t3-opus-author-v1',['opus-copy-v1','opus-art-v1','opus-review-k1']]] as const){
  state.asked=[];state.renders=[];state.concepts=[];state.creatives=[];state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'poster',context:scene}]};
  const old=fixture({job:'concepts',source:'research',count:1,render:true});old.s.input.options.own_visual_policy=policy;
  await runFastOwn(old.s,old.d);
  expect(state.asked.map(x=>x.key)).toEqual(keys);expect(state.concepts[0].editorial.fast.visual_policy).toBe(policy);
  if(policy==='t3-opus-author-v5'){expect(state.asked[2].instructions).toContain(OPUS_WORDS_V5_METHOD);expect(state.asked[2].instructions).not.toContain(OPUS_WORDS_V6_METHOD);expect(state.asked[3].instructions).not.toContain(OPUS_ART_V6);}
  else if(policy==='t3-opus-author-v4'){expect(state.asked[2].instructions).toContain(OPUS_WORDS_V4_METHOD);expect(JSON.parse(state.asked[2].prompt.split('\n').slice(1).join('\n')).research).toBeUndefined();}
  else if(policy==='t3-opus-author-v3')expect(state.asked[1].instructions).toContain(OPUS_WORDS_METHOD);
  else{expect(state.asked[0].timeoutSec).toBe(900);expect(state.asked[0].instructions.includes(OPUS_COPY_V2.trim())).toBe(policy==='t3-opus-author-v2');
   expect(state.asked[2].instructions.includes(OPUS_REVIEW_V2.trim())).toBe(policy==='t3-opus-author-v2');}
 }
});
it('the pinned friend-post story rule reaches every v6 writing step; older sessions keep their story rules',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:false});s.input.options.own_story_policy=OWN_STORY_POLICY;oneDirect();
 await runFastOwn(s,d);
 for(const key of ['opus-situations-v6','opus-copy-v6'])expect(state.asked.find(x=>x.key===key).instructions).toContain(STORY_METHOD);
 expect(STORY_METHOD).toContain('pełną interpunkcją');expect(STORY_METHOD).toContain('To nie wyliczanka');
 state.asked=[];const old=fixture({job:'concepts',source:'research',count:1,render:false});oneDirect();await runFastOwn(old.s,old.d);
 expect(state.asked.some(x=>x.instructions?.includes(STORY_METHOD))).toBe(false);
 expect(state.asked.some(x=>x.key.startsWith('opus-review-after'))).toBe(false);
});

it('used texts are the accepted reference-series words and only the latest Opus-authored concepts',()=>{
 const previous=[...Array.from({length:12},(_,i)=>({visible_text:['Opus '+i],editorial:{fast:{visual_policy:'t3-opus-author-v3'}}})),{visible_text:['Odrzucony v7'],editorial:{fast:{visual_policy:'catalog-brand-v7'}}}];
 const used=opusUsedTexts('Sorte',previous);
 expect(used.filter(x=>x.from==='aplikacja')).toHaveLength(9);expect(JSON.stringify(used)).not.toContain('Odrzucony v7');expect(used.filter(x=>x.from==='wzorzec')).toHaveLength(5);
});

it('"Więcej naturalnych" reaches the author as the operator request for stories',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:false,portfolio:{mode:'native',notes:''}});
 state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'poster',context:scene}]};
 await runFastOwn(s,d);
 const situations=state.asked.find(x=>x.key==='opus-situations-v6')!;const words=state.asked.find(x=>x.key==='opus-copy-v6')!;
 expect(situations.instructions).toContain('„Więcej naturalnych”');expect(words.instructions).toContain('kalibracja rzadkości historii tu nie obowiązuje');
});


it('the same author can discard a weak initial situation and write a new sourced argument before art',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:false});
 state.reply['opus-copy']={cta:identity.cta,drafts:[{...direct,id:'revised',source:'Raport §5: przydatne zastosowanie',motivation:'Nowy, mocniejszy powód zakupu.'}]};
 state.reply['opus-art']={placements:[{slot:'k1',copy_id:'revised',art:'poster',context:scene}]};
 await runFastOwn(s,d);
 expect(state.concepts[0].editorial.opus.source).toBe('Raport §5: przydatne zastosowanie');
 const words=state.asked.find(x=>x.key==='opus-copy-v6');
 const material=JSON.parse(words.prompt.split('\n').slice(1).join('\n'));
 expect(material.research.offer).toBe('Pełna oferta');expect(material.research.avatar).toBe('Pełny avatar');
 expect(material.writing_request.max_drafts).toBe(2);
});

const alternativeScene='Dry product on a bathroom counter, a fully clothed adult hand connecting the hose; no bathing person and no reflection of one.';
const replacement={status:'replace_scene',reason:'An installation scene removes the bathing person while preserving the same product argument.',context:alternativeScene,caption_position:''};
const oneDirect=()=>{state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'editorial',context:scene}]};};
it('the application author replaces only a refused scene in the same creative, with closed copy, SKU and brand intact',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:2,render:true,aspect:'9:16'});s.input.options.own_scene_recovery_policy=OPUS_SCENE_RECOVERY_POLICY;
 state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'editorial',context:scene},{slot:'k2',copy_id:'c1',art:'dark',context:scene}]};
 state.renderErrors=[TRESC_ODRZUCONA,null,null];state.reply['opus-scene-recovery']=replacement;
 await runFastOwn(s,d);
 expect(state.creatives).toHaveLength(2);expect(state.concepts).toHaveLength(2);expect(state.finished.completed).toBe(2);
 const recovery=state.asked.filter(x=>x.key.startsWith('opus-scene-recovery-'));expect(recovery).toHaveLength(1);
 expect(recovery[0]).toMatchObject({model:'claude-opus-5-5',effort:'xhigh',keepPaid:true,retryModelTimeout:false});
 const data=JSON.parse(recovery[0].prompt.split('\n').slice(1).join('\n'));expect(data.provider_error).toBe(TRESC_ODRZUCONA);expect(data.research.report).toContain('Pełny raport');expect(data.exact_words).toEqual([direct.headline,direct.body,identity.cta]);
 const alt=state.renders.find(x=>x.args.name.includes('scene-alt'));expect(alt.args.prompt).toContain(alternativeScene);expect(alt.args.reference_asset_ids).toEqual(['sku','logo']);
 for(const words of [direct.headline,direct.body,identity.cta])expect(alt.args.prompt).toContain(words);
 expect(alt.args.prompt).toContain(origin.graphic_directions.find(g=>g.id==='editorial')!.instruction);expect(alt.args.prompt).toContain('primary #1F8A84');
 expect(state.concepts[0].editorial.opus.scene_recovery.original_context).toBe(scene);expect(state.concepts[0].visible_text).toEqual(state.concepts[1].visible_text);
 expect(state.concepts[1].editorial.opus.scene_recovery).toBeUndefined();
 expect(JSON.parse(state.asked.find(x=>x.key==='opus-review-v6-k1').prompt.split('\n').slice(1).join('\n')).context).toBe(alternativeScene);
});

it.each([['historical session',false,TRESC_ODRZUCONA],['technical error',true,'Image provider connection timed out']])('does not adapt %s or reinterpret an unknown failure as a scene refusal',async(_name,enabled,error)=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});oneDirect();
 if(enabled)s.input.options.own_scene_recovery_policy=OPUS_SCENE_RECOVERY_POLICY;
 state.renderErrors=[error as string];await runFastOwn(s,d);
 expect(state.renders).toHaveLength(1);expect(state.asked.some(x=>x.key.startsWith('opus-scene-recovery-'))).toBe(false);expect(state.finished.completed).toBe(0);
});

it.each(['second rejection','author blocked','unchanged scene'])('stops visibly after %s instead of cycling or rewriting the copy',async(failure)=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});oneDirect();s.input.options.own_scene_recovery_policy=OPUS_SCENE_RECOVERY_POLICY;
 state.renderErrors=[TRESC_ODRZUCONA,TRESC_ODRZUCONA];state.reply['opus-scene-recovery']=failure==='author blocked'?{status:'blocked',reason:'The required words themselves cannot be retained in a permitted advertisement.'}:failure==='unchanged scene'?{...replacement,context:scene}:replacement;
 await runFastOwn(s,d);
 expect(state.renders).toHaveLength(failure==='second rejection'?2:1);expect(state.asked.filter(x=>x.key.startsWith('opus-scene-recovery-'))).toHaveLength(1);
 expect(state.creatives[0].status).toBe('error');expect(state.finished).toMatchObject({completed:0,incomplete:true});expect(state.concepts[0].visible_text).toEqual([direct.headline,direct.body,identity.cta]);
});

it('resuming a persisted alternative skips the refused scene and a second author decision',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});oneDirect();s.input.options.own_scene_recovery_policy=OPUS_SCENE_RECOVERY_POLICY;
 state.renderErrors=[TRESC_ODRZUCONA,'Temporary error while rendering the alternative'];state.reply['opus-scene-recovery']=replacement;
 await runFastOwn(s,d);expect(state.creatives[0].status).toBe('error');
 state.renders=[];state.asked=[];await runFastOwn(s,d);
 expect(state.renders).toHaveLength(1);expect(state.renders[0].args.name).toContain('scene-alt');expect(state.renders[0].args.prompt).toContain(alternativeScene);
 expect(state.asked.some(x=>x.key.startsWith('opus-scene-recovery-'))).toBe(false);expect(state.creatives).toHaveLength(1);expect(state.creatives[0].status).toBe('done');
});

it('a native replacement keeps the exact story and uses a new photo before adding its caption',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_scene_recovery_policy=OPUS_SCENE_RECOVERY_POLICY;
 state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c2',art:'native',context:scene,caption_position:'The calm upper wall.'}]};
 state.renderErrors=[TRESC_ODRZUCONA,null,null];state.reply['opus-scene-recovery']={...replacement,caption_position:'On the calm upper wall, readable at phone width.'};
 await runFastOwn(s,d);
 expect(state.renders).toHaveLength(3);expect(state.renders[1].args.name).toContain('opus-photo-scene-alt');expect(state.renders[1].args.reference_asset_ids).toEqual(['sku']);
 expect(state.renders[2].args.name).toContain('opus-story-scene-alt');expect(state.renders[2].args.reference_asset_ids).toEqual(['image-2','sku']);expect(state.renders[2].args.prompt).toContain(story.caption_lines);
 expect(state.concepts[0].editorial.fast.branding).toBe('none');expect(state.finished.completed).toBe(1);
 expect(()=>parseOpusSceneRecovery({...replacement,caption_position:''},scene,true)).toThrow(/podpisu/);
});

const usageMaterials={images:[
 {id:'description-1',status:'viewed',applicability:'selected_sku',asset_id:'use-1',observations:'Buty nasunięte na końcówki suszarki, czubkiem w dół.'},
 {id:'description-2',status:'viewed',applicability:'other_variant',asset_id:'other',observations:'Inny wariant z timerem.'},
 {id:'description-3',status:'unavailable',applicability:'uncertain',asset_id:'broken',observations:'Plik się nie otwiera.'},
 {id:'description-4',status:'viewed',applicability:'selected_sku',asset_id:null,observations:'Brak zapisanej kopii.'},
 {id:'description-5',status:'viewed',applicability:'selected_sku',asset_id:'sku',observations:'To samo zdjęcie wariantu.'},
 {id:'description-6',status:'viewed',applicability:'selected_sku',asset_id:'use-2',observations:'Dwie pary w pionie na czterech końcówkach.'}]};
it('usage candidates are only viewed pictures of the selected SKU with a saved copy, other than reference 1',()=>{
 expect(opusUsageCandidates(usageMaterials,'sku').map(u=>u.asset_id)).toEqual(['use-1','use-2']);
 expect(opusUsageCandidates(undefined,'sku')).toEqual([]);
});
it('v6 shows the author seller pictures of the SKU in use and passes the chosen ones to render, review and correction',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:2,render:true});s.input.previous.research={supplier_materials:usageMaterials};
 state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'phone',context:scene,usage_refs:['description-1','4','missing','description-1']},
  {slot:'k2',copy_id:'c2',art:'native',context:scene,caption_position:'Center the four lines at x=50%, y=5-20% on the calm wall.',usage_refs:'description-6'}]};
 state.reply['opus-review']={defect:'But wisi obok końcówki.',correction:'Edit ONLY the shoe so it sits fully on the dryer prong; keep everything else unchanged.'};
 await runFastOwn(s,d);
 const art=state.asked.find(x=>x.key==='opus-art-v6');expect(art.images).toEqual(['sku','logo','use-1','use-2']);expect(art.instructions).toContain(OPUS_ART_V6.trim());
 expect(JSON.parse(art.prompt.split('\n').slice(1).join('\n')).usage_references).toEqual([{id:'description-1',reference:3,observations:usageMaterials.images[0].observations},{id:'description-6',reference:4,observations:usageMaterials.images[5].observations}]);
 const named=(tag:string)=>state.renders.find(r=>r.args.name.startsWith(`kreacja-${tag}-`))!;
 // '4' is the number of the second picture; unknown ids and repeats are dropped instead of rejecting the paid answer.
 expect(named('k1-opus').args.reference_asset_ids).toEqual(['sku','logo','use-1','use-2']);expect(named('k1-opus').args.prompt).toContain("PHYSICAL USE REFERENCE:\nReferences 3-4 are the seller's picture");
 expect(named('k2-opus-photo').args.reference_asset_ids).toEqual(['sku','use-2']);expect(named('k2-opus-photo').args.prompt).toContain("Reference 2 is the seller's picture");
 expect(named('k2-opus-story').args.reference_asset_ids).toHaveLength(2);
 const review=state.asked.find(x=>x.key==='opus-review-v6-k1');expect(review.images).toEqual([named('k1-opus').args&&'image-'+(state.renders.indexOf(named('k1-opus'))+1),'sku','logo','use-1','use-2']);
 expect(JSON.parse(review.prompt.split('\n').slice(1).join('\n')).usage_references.map((u:any)=>u.reference)).toEqual([4,5]);
 // An image edit takes four references: render, SKU, logo and the first usage picture.
 expect(named('k1-opus-fix').args.reference_asset_ids).toHaveLength(4);expect(named('k1-opus-fix').args.reference_asset_ids.slice(1)).toEqual(['sku','logo','use-1']);
 expect(named('k1-opus-fix').args.prompt).toContain("Reference 4 is the seller's picture of this SKU in use");
 expect(named('k2-opus-fix').args.reference_asset_ids.slice(1)).toEqual(['sku','use-2']);
 expect(state.concepts.find(c=>c.job_key==='opus-k1').editorial.opus.usage_refs).toEqual([{id:'description-1',asset_id:'use-1'},{id:'description-6',asset_id:'use-2'}]);
});
it('v6 without usage pictures and v5 sessions keep SKU and logo as the only references',async()=>{
 for(const policy of [OPUS_AUTHOR_POLICY,'t3-opus-author-v5']){
  state.asked=[];state.renders=[];state.concepts=[];state.creatives=[];oneDirect();
  const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_visual_policy=policy;
  if(policy!==OPUS_AUTHOR_POLICY)s.input.previous.research={supplier_materials:usageMaterials};
  state.reply['opus-art']={placements:[{slot:'k1',copy_id:'c1',art:'editorial',context:scene,usage_refs:['description-1']}]};
  await runFastOwn(s,d);
  expect(state.asked.find(x=>x.key.startsWith('opus-art-')).images).toEqual(['sku','logo']);expect(state.renders[0].args.reference_asset_ids).toEqual(['sku','logo']);
  expect(state.renders[0].args.prompt).not.toContain('PHYSICAL USE REFERENCE');expect(state.concepts[0].editorial.opus.usage_refs).toBeUndefined();
 }
});
it('pinned courage reaches every v6 writing step; the v6 body names the effect instead of a 6–12 word description',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:false});s.input.options.own_bold_copy_policy=OWN_BOLD_COPY_POLICY;oneDirect();
 await runFastOwn(s,d);
 for(const key of ['opus-situations-v6','opus-copy-v6'])expect(state.asked.find(x=>x.key===key).instructions).toContain(BOLD_COPY_METHOD);
 expect(OPUS_WORDS_V6_METHOD).not.toContain('zwykle 6–12 słów');expect(OPUS_WORDS_V5_METHOD).toContain('zwykle 6–12 słów');
 expect(OPUS_WORDS_V6_METHOD).toContain('lekarstwo wprost');expect(OPUS_WORDS_V6_METHOD).not.toContain('skutków zdrowotnych');expect(OPUS_SITUATIONS_V6_METHOD).toContain('Każda sytuacja to inny powód zakupu');
 state.asked=[];const old=fixture({job:'concepts',source:'research',count:1,render:false});oneDirect();await runFastOwn(old.s,old.d);
 expect(state.asked.some(x=>x.instructions.includes(BOLD_COPY_METHOD))).toBe(false);
});

it('author reviews each render also against the product construction from research',async()=>{
 state.anatomy={version:3,product:'Hanging luggage scale',parts:[{name:'LCD',location:'front face',evidence:[1]}],connections:[{item:'Webbing belt',from:'through the carry handle, hangs down',to:'suitcase handle',evidence:[1]}],
  in_use:'Lifted by the handle, belt through the suitcase handle.',storage:'Belt wound around the body.',kit:[],never:['belt attached to the LCD'],uncertain:[],sources:[],usage_reference_asset_ids:[],model:'test'};
 const {s,d}=fixture({job:'concepts',source:'research',count:3,render:true,aspect:'4:5'});
 await runFastOwn(s,d);
 const review=state.asked.find(x=>x.key.startsWith('opus-review'))!;
 expect(review.instructions).toContain('budową produktu z researchu');
 const plan=JSON.parse(review.prompt.replace(/^[^\n]*\n/,''));
 expect(plan.product_anatomy).toContain('Webbing belt: from through the carry handle');expect(plan.product_anatomy).toContain('appears exactly once');
});
