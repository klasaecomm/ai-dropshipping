import {beforeEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({asked:[] as any[],renders:[] as any[],concepts:[] as any[],creatives:[] as any[],reply:null as any,finished:null as any}));
vi.mock('../db',()=>({baza:()=>({query:async()=>({rows:[]})})}));
vi.mock('./chain',async()=>{
 const original=await vi.importActual<any>('./chain');
 return {...original,assertOwnReady:()=>{},docs:async()=>({report:'Pełny raport',avatar:'Pełny avatar',offer:'Pełna oferta',beliefs:'Przekonania',facts:{}}),
  faktySesji:async()=>({photo_asset_id:'sku',uzycie:null}),
  ask:async(_s:any,_d:any,key:string,o:any)=>{state.asked.push({key,...o});return o.parse(state.reply[key]??state.reply);},
  tool:async(_s:any,_d:any,name:string,args:any)=>{state.renders.push({name,args});return {assets:[{id:'image-'+state.renders.length}]};},
  finishOwn:async(_s:any,_d:any,_j:any,_w:any,result:any)=>{state.finished=result;}};
});
import {runFastOwn} from './fast';
import {STUDIO_POLICY} from './studio';
import {SESSION_STUDIO_POLICY} from './session-studio';
import {OWN_BOLD_COPY_POLICY,BOLD_COPY_METHOD} from './arguments';
const text='Rano znów wkładasz mokre buty?';
const product={description:'Suszarka do butów na ciepłe powietrze.',components:['Suszarka']};
const copy={id:'c1',angle:'Mokre buty rano',voice:'direct',visible_text:[text],primary_text:''};
const art={slot:'k1',copy_id:'c1',format_id:'headline-ads',execution:'Typografia z małym produktem',image_prompt:'Jednolite tło palety marki, duży tekst na większości pola, mała suszarka jako packshot po prawej na dole. Logo w lewym rogu.'};
function fixture(job:any){
 const s:any={id:'session',product_id:'product',status:'running',input:{options:{own:job,own_fast_policy:'copy-then-art-v5',own_visual_policy:STUDIO_POLICY,own_writing_policy:'research-arguments-v1'},
  previous_sessions:{research:'research',brand:'brand'},previous:{brand:{name:'Marka',palette:{primary:'#123456'},logo_asset_id:'logo'},supplier:{selected_product:{sku_id:'chosen-sku',details:{title:'Wybrana suszarka'}}}}}};
 const store:any={researchScreens:async()=>[],rules:async()=>[],concepts:async()=>[],
  addConcept:async(_p:any,_s:any,c:any)=>{const row={id:'concept-'+state.concepts.length,...c};state.concepts.push(row);return row;},
  addCreative:async(_p:any,id:any)=>{const c={id:'creative-'+state.creatives.length,concept_id:id,versions:[],asset_id:null,status:'queued'};state.creatives.push(c);return c;},
  creative:async(id:any)=>state.creatives.find(c=>c.id===id),updateCreative:async(id:any,patch:any)=>Object.assign(state.creatives.find(c=>c.id===id),patch)};
 return {s,d:{store,getSession:async()=>s,shuttingDown:()=>false,progress:async()=>{}} as any};
}
beforeEach(()=>{state.asked=[];state.renders=[];state.concepts=[];state.creatives=[];state.finished=null;state.reply={product,copy:[copy],placements:[art]};});
it('one authored response reaches rendering unchanged without a second art model or verifier',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:2,render:true});
 state.reply.placements.push({...art,slot:'k2',format_id:'ugly-post-it-ads',execution:'Zwykła fotografia z notatką'});
 await runFastOwn(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['studio-author-v4']);expect(state.asked[0].effort).toBe('medium');
 expect(state.asked[0].timeoutSec).toBe(300);expect(state.asked[0].retryModelTimeout).toBe(false);
 expect(state.asked[0].schema).toBeUndefined();expect(state.asked[0].prompt).toContain('KONTRAKT WYNIKU');
 expect(state.renders).toHaveLength(2);expect(state.renders.every(x=>x.name==='generate_image')).toBe(true);
 expect(state.renders[0].args.prompt).toContain(art.image_prompt);expect(state.renders[0].args.prompt).toContain(text);
 expect(state.renders[0].args.reference_asset_ids).toEqual(['sku','logo']);
 expect(state.concepts.map(x=>x.visible_text)).toEqual([[text],[text]]);expect(state.creatives.every(x=>x.status==='done')).toBe(true);
 expect(state.finished.completed).toBe(2);
});
it('natural story uses the requested aspect, only SKU reference and no brand-colored typography',async()=>{
 const {s,d}=fixture({job:'concepts',source:'format',format_id:'hot-girl-ig-stories',count:1,render:true,aspect:'9:16'});
 state.reply.copy=[{...copy,voice:'casual',visible_text:['Rano mokro w butach. Suszę je po powrocie zamiast tylko odstawiać.']}];
 state.reply.placements=[{...art,format_id:'hot-girl-ig-stories'}];
 await runFastOwn(s,d);
 expect(state.renders[0].args.aspect_ratio).toBe('9:16');expect(state.renders[0].args.reference_asset_ids).toEqual(['sku']);
 expect(state.renders[0].args.prompt).not.toContain('Designed backgrounds, typography');
 expect(state.asked).toHaveLength(1);
});
it('a paid v2 session retains its original writing and compact art calls after deployment',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_visual_policy='catalog-brand-v2';
 state.reply={'copywriting-catalog-v1':{product,copy:[copy],placements:[{slot:'k1',copy_id:'c1',format_id:'headline-ads'}]},'art-k1-k1':{ads:[{slot:'k1',image_prompt:art.image_prompt}]}};
 await runFastOwn(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['copywriting-catalog-v1','art-k1-k1']);
 expect(state.asked[0].effort).toBeUndefined();expect(state.asked[1].effort).toBe('low');
 expect(state.renders[0].args.prompt).toContain('Preserve every component; show the complete sold set');
 expect(state.renders[0].args.prompt).not.toContain('The supplied art direction is the complete authored execution');
});
it.each(['catalog-brand-v3','catalog-brand-v4'])('an existing %s author keeps its schema, effort and saved step',async(policy)=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_visual_policy=policy;
 await runFastOwn(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['studio-author-v1']);
 expect(state.asked[0].schema).toBeDefined();expect(state.asked[0].effort).toBe('xhigh');
 expect(state.asked[0].prompt).not.toContain('KONTRAKT WYNIKU');
});

it('the previous schema-free author retains its paid v5 prompt and step',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_visual_policy='catalog-brand-v5';
 await runFastOwn(s,d);expect(state.asked[0].key).toBe('studio-author-v2');expect(state.asked[0].schema).toBeUndefined();
 expect(state.asked[0].instructions).toContain('KALIBRACJA ODBIORU REKLAM');
});

it.each(['catalog-brand-v6',STUDIO_POLICY])('angle proposals retain the matching research-to-argument method %s',async(policy)=>{
 const {s,d}=fixture({job:'angles',count:3});s.input.options.own_visual_policy=policy;s.input.options.own_angle_policy='research-arguments-v1';
 d.store.angles=async()=>[];d.store.addAngles=async(_p:any,_s:any,angles:any)=>angles;
 state.reply={product,angle:[{nazwa:'Mokre buty rano',bol:'Rano wkładam wilgotne buty.',obietnica:'Suszenie od środka przez noc.',hook:'Rano znów wilgotne buty?',dla_kogo:'Osoby, które rano wychodzą w deszcz',z_opinii:false}]};
 await runFastOwn(s,d);expect(state.asked[0].key).toBe('arguments-v1');
 expect(state.asked[0].instructions).toContain('jego nawyk, irytację, nieprzyjemną konsekwencję');
 expect(state.asked[0].instructions).not.toContain('Do gotowych słów wybierz format_id');expect(state.renders).toHaveLength(0);
});

it('the previous detailed author retains its paid v6 instructions, effort and step',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true});s.input.options.own_visual_policy='catalog-brand-v6';
 await runFastOwn(s,d);expect(state.asked[0].key).toBe('studio-author-v3');expect(state.asked[0].effort).toBe('medium');
 expect(state.asked[0].instructions).toContain('Pracujesz jak autor reklam w rozmowie');expect(state.asked[0].instructions).not.toContain('JĘZYK PRACY AUTORA');
 expect(state.asked[0].retryModelTimeout).toBeUndefined();expect(state.asked[0].timeoutSec).toBe(90);
});

it('the session process finishes copy before separately assigning concrete original art directions, without the format catalog',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:2,render:true});s.input.options.own_visual_policy=SESSION_STUDIO_POLICY;
 const placement={slot:'k1',copy_id:'c1',execution:'Minimalistyczny packshot',graphic_language:'Warm white quiet empty space over most of the canvas. Small authentic product upper right, delicate headline lower left.',scene:'The actual dryer rests on a pale shelf with a tiny pair of boots nearby, supported naturally and without duplicate parts.'};
 state.reply={'session-copy-v1':{product,drafts:[{source:'Aktualny report: mokre buty rano',motivation:'Suszenie po powrocie zamiast zakładania mokrej pary rano.',copy}]},'session-art-v1':{placements:[placement,{...placement,slot:'k2',execution:'Typograficzny plakat',graphic_language:'A solid brand color poster. Oversized type dominates the center while one small faithful product sits in the lower corner.'}]}};
 await runFastOwn(s,d);
 expect(state.asked.map(x=>x.key)).toEqual(['session-copy-v1','session-art-v1']);
 expect(state.asked.every(x=>x.effort==='medium'&&x.timeoutSec===300&&x.retryModelTimeout===false&&!x.schema)).toBe(true);
 expect(state.asked[0].prompt).not.toContain('format_catalog');expect(state.asked[1].prompt).not.toContain('format_id');
 expect(state.asked[1].prompt).toContain('60% or more quiet empty space');
 expect(state.asked[1].prompt).toContain(text);expect(state.renders).toHaveLength(2);
 expect(state.renders[0].args.prompt).toContain('THIS TASK TESTS GRAPHIC DIVERSITY');
 expect(state.renders[0].args.prompt).toContain(placement.graphic_language);
 expect(state.concepts.every(c=>c.format_id===null)).toBe(true);
 expect(state.concepts.map(c=>c.visible_text)).toEqual([[text],[text]]);
});
it('pinned courage reaches the session writer of variations and corrections, not historical sessions',async()=>{
 for(const pinned of [true,false]){
  state.asked=[];state.renders=[];state.concepts=[];state.creatives=[];
  const {s,d}=fixture({job:'concepts',source:'research',count:1,render:false});s.input.options.own_visual_policy=SESSION_STUDIO_POLICY;
  if(pinned)s.input.options.own_bold_copy_policy=OWN_BOLD_COPY_POLICY;
  state.reply={'session-copy-v1':{product,drafts:[{source:'Aktualny report: mokre buty rano',motivation:'Suszenie po powrocie zamiast zakładania mokrej pary rano.',copy}]},'session-art-v1':{placements:[{slot:'k1',copy_id:'c1',execution:'Minimalistyczny packshot',graphic_language:'Warm white quiet empty space over most of the canvas. Small authentic product upper right, delicate headline lower left.',scene:'The actual dryer rests on a pale shelf with a tiny pair of boots nearby, supported naturally and without duplicate parts.'}]}};
  await runFastOwn(s,d);
  expect(state.asked[0].key).toBe('session-copy-v1');expect(state.asked[0].instructions.includes(BOLD_COPY_METHOD)).toBe(pinned);
 }
});

it('the session native photograph is created before its exact caption edit, with no judge or catalog',async()=>{
 const {s,d}=fixture({job:'concepts',source:'research',count:1,render:true,aspect:'9:16'});s.input.options.own_visual_policy=SESSION_STUDIO_POLICY;
 const story={...copy,voice:'casual',visible_text:['wracam i odkładam mokre buty\na rano znowu mam ten sam problem\nwięc suszę je po powrocie']};
 state.reply={'session-copy-v1':{product,drafts:[{source:'Report: mokre buty po powrocie',motivation:'Nie zakładać mokrych butów kolejnego dnia.',copy:story}]},'session-art-v1':{placements:[{slot:'k1',copy_id:'c1',execution:'Telefoniczny powrót do domu',graphic_language:'An ordinary full frame phone photograph. One plain white regular subtitle paragraph on the quiet lower floor, no added logo.',scene:'One hand places wet boots onto the real dryer by the front door, a small puddle on the doormat, natural evening light.'}]}};
 await runFastOwn(s,d);
 expect(state.asked).toHaveLength(2);expect(state.renders).toHaveLength(2);
 expect(state.renders.every(x=>x.name==='generate_image'&&x.args.aspect_ratio==='9:16')).toBe(true);
 expect(state.renders[0].args.prompt).toContain('NO overlaid words');expect(state.renders[0].args.reference_asset_ids).toEqual(['sku']);
 expect(state.renders[1].args.reference_asset_ids).toEqual(['image-1','sku']);
 expect(state.renders[1].args.prompt).toContain(story.visible_text[0]);expect(state.renders[1].args.prompt).toContain('EXACTLYthesamefont');
 expect(state.creatives).toHaveLength(1);expect(state.creatives[0].status).toBe('done');
});
