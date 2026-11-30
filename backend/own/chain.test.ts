import { researchProductBasis } from '../research-source';
import { adBriefKey } from './ad-brief';
import { describe, expect, it } from 'vitest';
import { KnownToolError } from '../types';
import { BladFloty, NIEPRZYJETE } from '../flota-blad';
import type { ChainDeps } from '../fleet-chain';
import { ask, runOwn, ownBudgetUsd, OwnJob, pool, rodzajLinku, odmowaPomyslu, AngleList, polecenieAngli, odrzuconeAngle, renderArgs, correctionArgs } from './chain';
import { adSystem, zasadyRedakcji, OBIETNICE_TAK, OBIETNICE_NIE, SKLAD_ZESTAWU, ZASADY_RESEARCHU } from './ad-brief';
import { factsPrompt } from './prompts';
import { TYPY_Z_LISTA_KORZYSCI, TYP_PROBLEM, TYP_PROBLEM_BEZ_PRODUKTU } from './concept-modes';
import { promptSprawdzenia } from './creative-rules';
import { BEZ_PRODUKTU, PRZED_I_PO, TYLKO_W_UZYCIU, blokEkranow, blokWygladu, renderPrompt } from './prompts';
import { rdzenNaglowka } from './session';
import type { OwnConcept, OwnCreative, OwnStore } from './store';

// Etap 2 kreacji „Stwórz własne kreacje” na atrapach środowiska, generatora i bazy.
const concept=(n:number)=>({angle:`Kąt ${n} — (Swap this for this, TOFU)`,slogan:`Sierść znika w minutę ${n}`,copy_pl:{hook:'Sweter pełen sierści?',headline:'Minuta i po sierści',benefits:['Bez taśmy'],cta:'Sprawdź'},
  image_prompt:`Kobieta przeciąga rękawicę po swetrze, napis "Sierść znika w minutę ${n}" u góry, jasne wnętrze`});
function memoryStore(o:{wyniki?:any[];hook?:string;niche?:any;library?:any[];screens?:any[]}={}):OwnStore&{all:{concepts:OwnConcept[];creatives:OwnCreative[];series:any[];facts:any;library:any[];niche:any;angles:any[]}}{
  const concepts:any[]=[];const creatives:any[]=[];const series:any[]=[];const angles:any[]=[];let facts:any=null;let id=0;let niche:any=o.niche??null;const library:any[]=[...(o.library??[])];const uuid=()=>`00000000-0000-4000-8000-${String(++id).padStart(12,'0')}`;
  const briefs=new Map<string,any>();const snapshots=new Map<string,any>();
  const screens:any[]=[...(o.screens??[])];
  const store:OwnStore={
    researchScreens:async()=>screens.map(x=>({...x})),saveScreenScan:async(_p,id,scan)=>{const x=screens.find(x=>x.id===id);if(x)x.scan=scan;},
    brief:async(_p,key)=>briefs.get(key)??null,saveBrief:async(_p,key,_s,brief)=>{briefs.set(key,brief);},
    concepts:async()=>[...concepts].reverse(),concept:async(i)=>concepts.find(c=>c.id===i)??null,
    saveSceneRecovery:async(i,_p,image_prompt,recovery)=>{const c=concepts.find(c=>c.id===i);Object.assign(c,{image_prompt,editorial:{...c.editorial,opus:{...c.editorial?.opus,context:recovery.context,caption_position:recovery.caption_position,scene_recovery:recovery}}});},
    addConcept:async(productId,sessionId,c,jobKey)=>{const prior=jobKey&&concepts.find(x=>x.session_id===sessionId&&x.job_key===jobKey);if(prior)return prior;
      const row={id:uuid(),product_id:productId,session_id:sessionId,job_key:jobKey??null,numer:concepts.length+1,typ:null,format_id:null,angle:'',slogan:'',copy_pl:{},image_prompt:'',produkcja:null,pattern_asset_id:null,pattern_ad_id:null,parent_creative_id:null,aspect:'4:5',warning:null,excluded:false,seria_id:null,medium:'obraz',format_uzasadnienie:null,...c};concepts.push(row);return row;},
    creative:async(i)=>creatives.find(c=>c.id===i)??null,creatives:async()=>[...creatives].reverse(),
    addCreative:async(productId,conceptId,wariant=null,job)=>{const prior=job&&creatives.find(x=>x.session_id===job.sessionId&&x.job_key===job.jobKey);if(prior)return prior;
      const row={id:uuid(),product_id:productId,concept_id:conceptId,numer:creatives.length+1,wariant,status:'queued',asset_id:null,versions:[],review:null,uwagi:null,error:null,for_ads:false,rules_result:null,meta_text:null,cancel_requested:false,session_id:job?.sessionId??null,job_key:job?.jobKey??null};creatives.push(row);return row;},
    updateCreative:async(i,patch)=>{Object.assign(creatives.find(c=>c.id===i),JSON.parse(JSON.stringify(patch)));},
    rules:async()=>[],facts:async()=>facts,saveFacts:async(_p,f)=>{facts={...(facts??{}),...Object.fromEntries(Object.entries(f).filter(([,v])=>v!=null))};},
    sessionFacts:async(_p,s)=>snapshots.get(s)??null,saveSessionFacts:async(_p,s,f)=>{if(!snapshots.has(s))snapshots.set(s,JSON.parse(JSON.stringify(f)));},
    addSeries:async(productId,sessionId,x)=>{const prior=series.find(r=>r.session_id===sessionId);if(prior)return prior;const row={id:uuid(),product_id:productId,session_id:sessionId,numer:series.length+1,format_id:null,parent_creative_id:null,dowody:[],created_at:'',...x};series.push(row);return row;},
    evidence:async()=>({kpi:null,wyniki:o.wyniki??[]}),setting:async()=>o.hook??null,
    niche:async()=>niche,saveNiche:async(_p,n)=>{niche=n;},
    inspirations:async key=>library.filter(i=>i.niche_key===key&&!i.excluded),
    saveInspirations:async(key,name,sessionId,items)=>{let added=0;for(const i of items){if(library.some(x=>x.niche_key===key&&x.ad_id===i.ad_id))continue;library.push({...i,id:uuid(),niche_key:key,niche_name:name,excluded:false,created_at:'',session_id:sessionId});added++;}return added;},
    inspirationAsset:async(_p,_s,i)=>i.asset_id?`kopia-${i.asset_id}`:null,
    angles:async()=>[...angles].reverse(),angle:async(i)=>angles.find(a=>a.id===i)??null,
    addAngles:async(productId,sessionId,list)=>{const prior=angles.filter(a=>a.session_id===sessionId);if(prior.length)return prior;
      const rows=list.map((a,k)=>({...a,id:uuid(),product_id:productId,session_id:sessionId,numer:angles.length+k+1,excluded:false,created_at:''}));angles.push(...rows);return rows;},
  };
  return Object.assign(store,{all:{concepts,creatives,series,library,angles,get facts(){return facts;},get niche(){return niche;}}});
}
const PHOTO='00000000-0000-4000-8000-0000000000aa';
function harness(o:{reviews?:boolean[];docs?:boolean;store?:ReturnType<typeof memoryStore>;naglowki?:any[];reklamy?:any[];zasadyLamie?:boolean[];formatOdmowa?:boolean;zastrzezenie?:'zostaje'|'znika';angleOdmowa?:boolean;reply?:(task:any)=>any}={}){
  const zasadyLamie=[...(o.zasadyLamie??[])];
  const calls:any[]=[];const tools:any[]=[];const asked:any[]=[];let finished:any=null;const reviews=[...(o.reviews??[true])];let images=0;const naglowki=[...(o.naglowki??[])];
  const store=o.store??memoryStore();
  const assets:Record<string,any>={s1:{id:'s1',mime_type:'image/png',size_bytes:90000},s2:{id:'s2',mime_type:'image/jpeg',size_bytes:90000},logo:{id:'logo',mime_type:'image/png',size_bytes:40000},adimg:{id:'adimg',mime_type:'image/jpeg',size_bytes:90000},[PHOTO]:{id:PHOTO,mime_type:'image/jpeg',size_bytes:90000}};
  const texts:Record<string,string>=o.docs===false?{r:'Raport'}:{r:'Raport: właściciele kotów walczą z sierścią na kanapie.',a:'Awatar: Ania, 34 lata, dwa koty.',o:'Oferta: rękawica 59 zł.',b:'Przekonania: taśma nie działa.'};
  const session=(id:string,job:any)=>({id,product_id:'p1',status:'running',input:{product:{name:'Rękawica do sierści'},options:{own:OwnJob.parse(job)},previous:{
    brand:{name:'Vexilo',tone:'ciepły',palette:{primary:'#1F3A5F',bg:'#FAF7F0'},logo_asset_id:'logo'},
    research:{key_facts:{audience:'właściciele kotów'},documents:{raport_asset_id:'r',awatar_asset_id:'a',oferta_asset_id:'o',przekonania_asset_id:'b'}},
    supplier:{selected_product:{ready:true,assets:[{id:'s1'},{id:'s2'}]}},store:{assets:[{asset_id:'adimg'}]},ads:{ads:[{id:7,title:'Pet hair gone',media_asset_ids:['adimg']}]}}}});
  const deps:ChainDeps&{store:OwnStore}={store,
    reserve:async(_s,tool,args)=>{const key=tool+JSON.stringify(args);const prior=calls.find(c=>c.key===key);if(prior)return {...prior,cached:true};const call={id:`call${calls.length}`,key,tool,args,status:'reserved'};calls.push(call);return call;},
    complete:async(call,result)=>{Object.assign(calls.find(c=>c.id===call.id),{status:'complete',result});},
    failCall:async(call,error,known)=>{Object.assign(calls.find(c=>c.id===call.id),{status:known?'failed':'uncertain',error:error.message});},
    settleFailed:async()=>{},discard:async()=>{},checkpoint:async()=>{},getSession:async()=>null,
    finishResult:async(_s,r)=>{finished=r;},progress:async()=>{},
    toolCall:async(_s,tool,args)=>{const key=tool+JSON.stringify(args);const prior=tools.find(t=>t.key===key);if(prior)return prior.result;
      const result=tool==='generate_image'?{assets:[{id:`gen${++images}`}]}
        :tool==='gethookd_niches'?{used_credits:0,data:[{id:5,name:'Pets',children:[{id:51,name:'Dogs'}]},{id:9,name:'Home & Cleaning'}]}
        :tool==='inspiration_search'?{used_credits:.3,data:o.reklamy??[]}
        :tool==='archive_media'?{asset:{id:`arch-${args.name}`,mime_type:'image/jpeg'}}
        :(()=>{const ok=reviews.shift()??true;return {result:{publication_ready:ok,product_match:true,publication_issues:ok?[]:['Produkt wygląda na wklejony']}};})();
      tools.push({key,tool,args,result});return result;},
    readAssetText:async(id)=>{if(!texts[id])throw new Error('brak');return texts[id];},
    assetInfo:async(id)=>{if(!assets[id])throw new Error('brak');return {...assets[id],kind:'source',name:id,metadata:{}};},
    imagePreview:async(id)=>`data:image/jpeg;base64,${id}`,saveDocument:async()=>({id:'d'}),shuttingDown:()=>false,sleep:async()=>{},
    sesje:()=>{throw new Error('nie');},
    fleet:{
      pytanie:async(task:any)=>({odpowiedz:'',przebieg:'q',sesja:'q',...answer(task)})},
  };
  function answer(task:any):any{
        asked.push(task);const override=o.reply?.(task);if(override!==undefined)return override;const n=asked.filter(a=>a.label===task.label).length;
        if(task.label==='Brief reklamowy SKU')return {dane:{status:'ready',reason:'',selling:{product_name:'Rękawica do sierści',audience:'Właściciele kotów',problems:['Sierść na ubraniach'],
          benefits:[{feature:'Powierzchnia zbierająca',mechanism:'Przesuwanie po tkaninie',benefit:'Usuwanie sierści z ubrań'}],angles:['Sierść na kanapie','Sierść na swetrze'],language:['Znów cała kanapa w sierści'],usage:'Przesuwanie po tkaninie'},
          internal:{unknowns:['materiały wymagają potwierdzenia'],excluded_claims:['Nie obiecuj leczenia']}},kosztUsd:.01};
        if(task.label==='Redakcja reklamy'){const v=JSON.parse(task.prompt.slice(task.prompt.lastIndexOf('\n')+1));return {dane:{...v,approved:true,reason:'',visible_text:[v.slogan],image_prompt:'Naturalne zdjęcie domowej kanapy z rękawicą w użyciu. Nagłówek nad sceną.'},kosztUsd:.01};}
        if(task.label==='Test nagłówka')return {dane:naglowki.shift()??{co_rozumiem:'Rękawica, która zbiera sierść kota z ubrań.',jasny:true,trafia:true,sila:4,dlaczego:'Jasny problem i efekt.',angielskie:[]},kosztUsd:.01};
        if(task.label==='Odczyt screena do researchu')return {dane:{rodzaj:'opinie klientów',streszczenie:'Klienci narzekają, że sierść wraca na kanapę dzień po sprzątaniu.',cytaty:[{tekst:'Cat hair everywhere, even after vacuuming!',tlumaczenie:'Wszędzie kocia sierść, nawet po odkurzaniu!'}],bole:['sierść wraca na kanapę'],pragnienia:['czysta kanapa przed wizytą gości'],fakty:[],jezyk_klientow:['kłaki']},kosztUsd:.01};
        if(task.label==='Nisza produktu')return {dane:{niche_ids:['5','999'],niche_name:'Zwierzęta',queries:['pet hair remover']},kosztUsd:.01};
        if(task.label==='Zdjęcie i opis produktu')return {dane:{zdjecie:2,wyglad:'Grey rubber glove with nubs',uzycie:'Worn on the hand and swiped over fabric'},kosztUsd:.01};
        if(task.label==='Kontrola polszczyzny'){const v=JSON.parse(task.prompt.slice(task.prompt.lastIndexOf('\n\n')+2));
          if(o.zastrzezenie)return {dane:{...v,slogan:o.zastrzezenie==='znika'&&/TE TEKSTY MAJĄ ZNIKNĄĆ/.test(task.prompt)?'Woda może wpływać na wypadanie włosów':'Filtr to nie leczenie — bez obietnic'},kosztUsd:.01};
          return {dane:{...v,slogan:v.slogan+' — poprawione'},kosztUsd:.01};}
        if(task.label==='Wariacje kreacji')return {dane:{warianty:[{angle:'Kanapa jak nowa',image_prompt:'Ta sama scena, inny napis o kanapie, jasne wnętrze'},{angle:'Koniec z taśmą',image_prompt:'Ta sama scena, napis o taśmie, jasne wnętrze'}]},kosztUsd:.01};
        if(task.label==='Dobór formatu kreacji'&&o.formatOdmowa)return {dane:{id:'',powod:'Brak prawdziwych zdjęć przed i po tego produktu.',warunki:'NIE wybieram tego formatu.',zrodla:[]},kosztUsd:.01};
        if(task.label==='Dobór formatu kreacji'){const id=/medium „?wideo|"medium":"wideo"/.test(task.prompt)?'amateur-investigation-ads':'grid-style-statics';return {dane:{id,powod:'Pasuje do researchu',warunki:'Są opinie klientów',zrodla:[]},kosztUsd:.01};}
        if(task.label==='Angle sprzedażowe'&&o.angleOdmowa)return {dane:{angle:[],informacja:'Nie mogę przygotować kątów sprzedażowych dla akcesoriów do palenia.'},kosztUsd:.01};
        if(task.label==='Angle sprzedażowe')return {dane:{angle:[
          {nazwa:'Włosy w odpływie',bol:'Po każdym myciu garść włosów w odpływie.',obietnica:'Miękka, przefiltrowana woda przy każdym myciu.',hook:'Nieprzefiltrowana woda może wpływać na wypadanie włosów',dla_kogo:'Kobiety 25–45'},
          {nazwa:'Uczciwe podejście',bol:'Klient boi się obietnic.',obietnica:'Bez obietnic leczenia.',hook:'Filtr to nie leczenie',dla_kogo:'Sceptycy'},
          {nazwa:'Ściągnięta skóra',bol:'Po prysznicu skóra ściąga i swędzi.',obietnica:'Przyjemniejszy prysznic bez szorstkiej wody.',hook:'Skóra ściąga po prysznicu?',dla_kogo:'Osoby z suchą skórą'}]},kosztUsd:.01};
        if(task.label==='Argumenty pomysłów')return {dane:{status:'ready',reason:'',argumenty:['Sierść wraca na kanapę dzień po sprzątaniu.','Taśma klejąca kończy się w połowie swetra.','Gość siada na kanapie pełnej kocich włosów.']},kosztUsd:.01};
        if(task.label==='Sprawdzenie zasad kreacji'){const broken=zasadyLamie.shift()??false;return {dane:{zasady:[{numer:1,dotyczy:true,zlamana:broken,co:broken?'Po lewej szara kanapa, po prawej beżowa':''}]},kosztUsd:.01};}
        if(task.label==='Tekst reklamy')return {dane:{propozycje:[{chwyt:'czarny_charakter',hook:'Sierść wraca — rękawica nie.',tekst:'Kot zostawia sierść — Ty masz minutę.',dlaczego:'Sprawcą jest linienie.'}]},kosztUsd:.01};
        return {dane:{...concept(n),status:'ready',reason:''},kosztUsd:.02};
  }
  return {deps,store,calls,tools,asked,session,get finished(){return finished;}};
}

it('parses a schema-free JSON text once and resumes the same saved response without another model call',async()=>{
 const h=harness({reply:()=>({dane:null,odpowiedz:'```json\n{"finished_words":"Znowu mokre buty?"}\n```'})});
 const s=h.session('free-json',{job:'concepts',source:'research',count:1});
 const o={prompt:'Zwróć JSON',label:'Autor',parse:(v:any)=>{if(typeof v.finished_words!=='string')throw Error('Brak copy');return v;}};
 const first=await ask(s,h.deps as any,'studio-author-v2',o);
 expect(first).toEqual({finished_words:'Znowu mokre buty?'});
 expect(await ask(s,h.deps as any,'studio-author-v2',o)).toEqual(first);expect(h.asked).toHaveLength(1);
 expect(h.asked[0].schema).toBeUndefined();
});
it('retains the failed runtime query ID in the author ledger without admitting another query',async()=>{
 const h=harness(),checkpoints:any[]=[];let queries=0;
 h.deps.checkpoint=async(call,patch)=>{checkpoints.push({id:call.id,...patch});};
 h.deps.fleet.pytanie=async()=>{queries++;throw new BladFloty('Autor nie odpowiedział w limicie 300 s.',424,{przebieg:'runtime-query-id'});};
 const s=h.session('timed-author',{job:'concepts',source:'research',count:1});
 const o={prompt:'Projekt',label:'Autor',retryModelTimeout:false,parse:(v:any)=>v};
 expect(await ask(s,h.deps as any,'studio-author-v4',o)).toHaveProperty('error');
 expect(checkpoints).toEqual([{id:'call0',model_query_id:'runtime-query-id',model_query_terminal:true}]);
 expect(h.calls[0].status).toBe('failed');await ask(s,h.deps as any,'studio-author-v4',o);expect(queries).toBe(1);
});

describe('etap 2 kreacji: Stwórz własne kreacje', () => {
  it('pomysły z researchu: każdy innego typu, z researchu i marki, po kontroli polszczyzny', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:2}),h.deps);
    const saved=h.store.all.concepts;
    expect(saved).toHaveLength(2);
    expect(new Set(saved.map(c=>c.typ)).size).toBe(2);
    expect(saved[0]).toMatchObject({source:'research',typ:'przed i po',aspect:'4:5'});
    // Kontrola polszczyzny poprawia, a porządki tekstu zamieniają długi myślnik na zwykły.
    // Pomysły liczą się równolegle, więc kolejność odpowiedzi atrapy bywa różna — ważne, że oba przeszły kontrolę.
    expect(saved.map(c=>c.slogan).sort()).toEqual(['Sierść znika w minutę 1 - poprawione','Sierść znika w minutę 2 - poprawione']);
    const prompt=h.asked.find(a=>a.label.startsWith('Pomysł reklamy')).prompt;
    expect(prompt).toContain('Awatar: Ania');expect(prompt).toContain('MARKA: Vexilo');expect(prompt).toContain('przed i po');
    expect(h.finished).toMatchObject({own_job:'concepts',concepts_created:2});
  });

  it('bez kompletu dokumentów researchu nie wymyśla pomysłów', async () => {
    const h=harness({docs:false});
    await expect(runOwn(h.session('own-1',{job:'concepts',source:'research',count:1}),h.deps)).rejects.toThrow(/karty awatara.*zakładce Research/);
    expect(h.asked).toHaveLength(0);
  });

  it('twój pomysł i wzorzec konkurencji', async () => {
    const h=harness();
    await expect(runOwn(h.session('own-1',{job:'concepts',source:'idea',idea:'kot'}),h.deps)).rejects.toBeInstanceOf(KnownToolError);
    await runOwn(h.session('own-2',{job:'concepts',source:'idea',idea:'Mama zdejmuje sierść ze swetra w minutę przed wyjściem do pracy.'}),h.deps);
    expect(h.store.all.concepts).toHaveLength(1);
    expect(h.asked.at(-2).prompt).toContain('Mama zdejmuje sierść');
    await runOwn(h.session('own-3',{job:'concepts',source:'pattern',count:1,pattern_ad_ids:[7]}),h.deps);
    expect(h.store.all.concepts[1]).toMatchObject({source:'pattern',pattern_ad_id:'7',pattern_asset_id:'adimg'});
    expect(h.asked.find(a=>a.images?.length)?.images).toEqual([{url:'data:image/jpeg;base64,adimg'}]);
  });

  it('produkt na kreacjach to wybrany SKU: opis ze zdjęcia konkurencji powstaje od nowa, definitywne zdjęcie wygrywa', async () => {
    const store=memoryStore();await store.saveFacts('p1',{photo_asset_id:'adimg',wyglad:'Competitor glove',uzycie:'Old',photo_manual:true});
    const h=harness({store});
    const s=h.session('own-1',{job:'concepts',source:'research',count:1,render:true,inspire:false});
    (s.input.previous as any).supplier.selected_product.selected_image_asset_id='s1';
    await runOwn(s,h.deps);
    expect(store.all.facts).toMatchObject({photo_asset_id:'s1',photo_manual:false,wyglad:'Grey rubber glove with nubs'});
    expect(h.tools.find(t=>t.tool==='generate_image').args.reference_asset_ids).toEqual(['s1','logo']);
    const bez=harness();const t=bez.session('own-2',{job:'concepts',source:'research',count:1,render:true});(t.input.previous as any).supplier=null;
    await expect(runOwn(t,bez.deps)).rejects.toThrow('Najpierw znajdź produkt na AliExpress');
  });

  it('render: zdjęcie produktu i logo, kontrola, jedna poprawka; wznowienie niczego nie dubluje', async () => {
    const h=harness({reviews:[false,true]});
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1,inspire:false}),h.deps);
    const [c]=h.store.all.concepts;
    const job={job:'render',concept_ids:[c.id]};
    await runOwn(h.session('own-render',job),h.deps);
    const [render,fix]=h.tools.filter(t=>t.tool==='generate_image');
    // Zdjęcie produktu wybrane ze zdjęć wybranego SKU AliExpress (obraz 2), logo marki na końcu; nazwa z sesją.
    expect(render.args).toMatchObject({purpose:'creative',aspect_ratio:'4:5',reference_asset_ids:['s2','logo'],name:'kreacja-1-r-own-rend'});
    expect(render.args.prompt).toContain('Grey rubber glove');expect(render.args.prompt).toContain('Worn on the hand');
    expect(fix.args.reference_asset_ids).toEqual(['gen1','s2','logo']);expect(fix.args.prompt).toContain('wygląda na wklejony');
    const [k]=h.store.all.creatives;
    expect(k).toMatchObject({status:'done',asset_id:'gen2',review:{ready:true},uwagi:null});
    expect(k.versions).toHaveLength(1);expect(k.versions[0]).toMatchObject({asset_id:'gen2',auto_fixed:true});
    // Wznowienie tej samej sesji: te same zapisane wyniki, bez nowej kreacji i nowej wersji.
    await runOwn(h.session('own-render',job),h.deps);
    expect(h.store.all.creatives).toHaveLength(1);expect(h.store.all.creatives[0].versions).toHaveLength(1);
    expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(2);
    // „Narysuj ponownie” w nowej sesji naprawdę rysuje od nowa i dopisuje wersję.
    await runOwn(h.session('own-again',{job:'rerender',creative_id:k.id}),h.deps);
    expect(h.store.all.creatives[0].versions.map((v:any)=>v.asset_id)).toEqual(['gen2','gen3']);
  });

  it('poprawka tekstem, podobne i tekst do Meta', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1}),h.deps);
    await runOwn(h.session('own-2',{job:'render',concept_ids:[h.store.all.concepts[0].id]}),h.deps);
    const k=h.store.all.creatives[0];
    await runOwn(h.session('own-3',{job:'correct',creative_id:k.id,text:'Logo w prawym dolnym rogu'}),h.deps);
    const correction=h.tools.filter(t=>t.tool==='generate_image').at(-1);
    expect(correction.args.prompt).toContain('Logo w prawym dolnym rogu');expect(correction.args.reference_asset_ids).toEqual(['gen1','s2','logo']);
    expect(h.store.all.creatives[0].versions.map((v:any)=>v.reason)).toEqual(['render','poprawka: Logo w prawym dolnym rogu']);
    await runOwn(h.session('own-4',{job:'variations',creative_id:k.id,mode:'inny_angle',count:2}),h.deps);
    const children=h.store.all.concepts.filter(c=>c.source==='variation');
    expect(children.map(c=>c.angle)).toEqual(['Kanapa jak nowa','Koniec z taśmą']);
    expect(children[0]).toMatchObject({parent_creative_id:k.id,pattern_asset_id:'gen2'});
    expect(h.store.all.creatives.filter(c=>c.wariant).map(c=>[c.wariant,c.status])).toEqual([[1,'done'],[2,'done']]);
    await runOwn(h.session('own-5',{job:'meta_text',creative_id:k.id,count:1}),h.deps);
    expect(h.store.all.creatives[0].meta_text.propozycje[0]).toMatchObject({chwyt:'czarny_charakter',nazwa:'Czarny charakter i wybawca',tekst:'Kot zostawia sierść - Ty masz minutę.'});
  });

  // Połowa kreacji o PRZYCZYNIE problemu (czarny charakter); produkt raz mały na końcu, raz wcale.
  it('czarny charakter: połowa pozycji o problemie, na zmianę z małym produktem i bez produktu; render bez produktu nie dostaje jego zdjęcia', async () => {
    const h=harness();
    await runOwn(h.session('own-cc',{job:'concepts',source:'research',count:4,inspire:false}),h.deps);
    const prompts=h.asked.filter(a=>a.label==='Pomysł reklamy: Rękawica do sierści').map(a=>a.prompt as string);
    expect(prompts.filter(p=>p.includes('KREACJA O PROBLEMIE — CZARNY CHARAKTER'))).toHaveLength(2);
    expect(prompts.filter(p=>p.includes('PRODUKTU NA GRAFICE NIE POKAZUJ'))).toHaveLength(1);
    expect(prompts.filter(p=>p.includes('Produkt mały, na końcu'))).toHaveLength(1);
    expect(h.store.all.concepts.map(c=>c.typ).filter(t=>t===TYP_PROBLEM||t===TYP_PROBLEM_BEZ_PRODUKTU).sort()).toEqual([TYP_PROBLEM,TYP_PROBLEM_BEZ_PRODUKTU]);
    const ctx={facts:{photo_asset_id:'zdjecie-sku',wyglad:'Grey glove',uzycie:'Hand use'},logo:'logo-1',brand:{name:'Vexilo',palette:{primary:'#123456'}},rules:[]} as any;
    const s={id:'00000000-0000-4000-8000-0000000000aa',input:{}};
    const bez=renderArgs(s,ctx,{image_prompt:'Brudna rura z bliska',format_id:null,aspect:'4:5',pattern_asset_id:'wzor-1',typ:TYP_PROBLEM_BEZ_PRODUKTU,inspiration_ref:null,visible_text:['Co płynie z rur?']},1,'r');
    expect(bez.reference_asset_ids).toEqual(['wzor-1','logo-1']);
    expect(bez.prompt).toContain(BEZ_PRODUKTU);expect(bez.prompt).not.toContain('NASZ PRODUKT');expect(bez.prompt).toContain('Reference image 2 — ZNAK MARKI');
    const maly=renderArgs(s,ctx,{image_prompt:'Brudna rura z bliska',format_id:null,aspect:'4:5',pattern_asset_id:'wzor-1',typ:TYP_PROBLEM,inspiration_ref:null,visible_text:['Co płynie z rur?']},2,'r');
    expect(maly.reference_asset_ids).toEqual(['wzor-1','zdjecie-sku','logo-1']);
    expect(correctionArgs(s,ctx,'kreacja-1','Popraw logo','p','4:5',1,true).reference_asset_ids).toEqual(['kreacja-1','logo-1']);
    expect(correctionArgs(s,ctx,'kreacja-1','Popraw logo','p','4:5',1).reference_asset_ids).toEqual(['kreacja-1','zdjecie-sku','logo-1']);
  });

  it('różnorodność: pomysły z jednej paczki dostają różne główne argumenty, a typy bez listy korzyści — zakaz ikon i CTA', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:3,inspire:false}),h.deps);
    expect(h.asked.filter(a=>a.label==='Argumenty pomysłów')).toHaveLength(1);
    const prompts=h.asked.filter(a=>a.label==='Pomysł reklamy: Rękawica do sierści').map(a=>a.prompt as string);
    const args=prompts.map(p=>p.match(/GŁÓWNY ARGUMENT TEGO POMYSŁU: (.+)/)?.[1]);
    expect(new Set(args).size).toBe(3);
    // Różne ujęcia, miejsce użycia tylko gdy wymaga go wzór albo styl; kolory marki jako drobny akcent.
    expect(prompts.every(p=>/Ujęcie produktu dobierz do wzoru albo stylu tej pozycji/.test(p)&&/Miejsce użycia \(np\. łazienka, prysznic\) pokazuj tylko wtedy/.test(p))).toBe(true);
    expect(prompts.every(p=>p.includes('kolory marki tylko jako drobny akcent')&&!p.includes('kolory marki na tło/grafiki/tekst'))).toBe(true);
    const typy=h.store.all.concepts.map(c=>c.typ);
    const bezListy=prompts.filter((_,i)=>!TYPY_Z_LISTA_KORZYSCI.includes(String(typy[typy.length-1-i]??'')));
    expect(prompts.some(p=>/NIE rysuj rzędu ikon z korzyściami/.test(p))).toBe(true);
    expect(bezListy.length).toBeGreaterThan(0);
  });

  it('format wybrany przez operatorkę: AI ma go wykonać uczciwie; odmowa i zero pomysłów to widoczny błąd z powodem', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'format',medium:'obraz',format_id:'grid-style-statics',count:1,render:false}),h.deps);
    const dobor=h.asked.find(a=>a.label==='Dobór formatu kreacji');
    expect(dobor.prompt).toContain('OPERATORKA WYBRAŁA FORMAT');expect(dobor.prompt).not.toContain('W razie braku dopasowania');
    const n=harness({formatOdmowa:true});
    await expect(runOwn(n.session('own-2',{job:'concepts',source:'format',medium:'obraz',format_id:'grid-style-statics',count:2,render:false}),n.deps))
      .rejects.toThrow(/Nie powstał żaden pomysł\. AI nie użyło wybranego formatu: Brak prawdziwych zdjęć przed i po/);
  });

  it('„Z linku”: rozpoznaje link GetHookd, odrzuca Facebook/Instagram z podpowiedzią', () => {
    expect(rodzajLinku('https://app.gethookd.ai/share/ad/10000001?signature=x')).toEqual({gethookd:10000001,blocked:null});
    expect(rodzajLinku('https://app.gethookd.ai/explore?ad_id=555123')).toEqual({gethookd:555123,blocked:null});
    expect(rodzajLinku('https://cdn.example.com/ad.jpg')).toEqual({gethookd:null,blocked:null});
    expect(rodzajLinku('https://www.facebook.com/ads/library/?id=1').blocked).toMatch(/Facebooka i Instagrama/);
    expect(rodzajLinku('https://app.gethookd.ai/explore').blocked).toMatch(/nie ma numeru reklamy/);
  });

  it('„Z linku”: pobiera obraz reklamy i odtwarza ją jako wzór — każdy kolejny wariant z innym nagłówkiem i sceną', async () => {
    const h=harness();
    await runOwn(h.session('own-l',{job:'concepts',source:'link',link:'https://cdn.example.com/reklama.jpg',count:2,render:false}),h.deps);
    expect(h.tools.find(t=>t.tool==='archive_media')?.args.url).toBe('https://cdn.example.com/reklama.jpg');
    const prompts=h.asked.filter(a=>a.label==='Pomysł reklamy: Rękawica do sierści');
    expect(prompts).toHaveLength(2);expect(prompts[0].images).toHaveLength(1);
    expect(prompts[0].prompt).toContain('Odwzoruj JEDNĄ reklamę źródłową');expect(prompts[1].prompt).toContain('To wariant 2 tej samej kopii');
    expect(h.store.all.concepts.filter(c=>c.source==='link').every(c=>c.pattern_asset_id===h.tools.find(t=>t.tool==='archive_media')!.result.asset.id)).toBe(true);
  });

  it('„Zrób taką dla innego produktu”: wygląd z kreacji drugiego produktu, nowe teksty, nasz produkt; render bierze wygląd wzoru', async () => {
    const h=harness();const copied:any[]=[];
    (h.deps as any).copyAssetFrom=async(_s:any,from:string,asset:string)=>{copied.push([from,asset]);return {id:'wzor-kopia',mime_type:'image/png'};};
    const z={product_id:'11111111-1111-4111-8111-111111111111',asset_id:'22222222-2222-4222-8222-222222222222'};
    await runOwn(h.session('own-x',{job:'concepts',source:'link',z_kreacji:z,count:2,render:true,inspire:false}),h.deps);
    expect(copied).toEqual([[z.product_id,z.asset_id]]);expect(h.tools.some(t=>t.tool==='archive_media')).toBe(false);
    const prompts=h.asked.filter(a=>a.label==='Pomysł reklamy: Rękawica do sierści');
    expect(prompts).toHaveLength(2);expect(prompts[0].prompt).toContain('Bierzesz z niego WYŁĄCZNIE WYGLĄD');expect(prompts[0].prompt).toContain('Nie kopiuj nagłówka ani haseł wzoru');
    expect(prompts[1].prompt).toContain('To wersja 2');
    expect(h.store.all.concepts.every(c=>c.pattern_asset_id==='wzor-kopia'&&String(c.inspiration_ref).startsWith('produkt:'))).toBe(true);
    const render=h.tools.find(t=>t.tool==='generate_image')!;
    expect(render.args.prompt).toContain('Odtwórz WYGLĄD obrazu wzorca');expect(render.args.prompt).toContain('kreacja-wzór innego naszego produktu');
    expect(render.args.reference_asset_ids[0]).toBe('wzor-kopia');
    const same=h.session('own-y',{job:'concepts',source:'link',z_kreacji:z,count:1});same.product_id=z.product_id;
    await expect(runOwn(same,h.deps)).rejects.toThrow(/już w tym produkcie/);
  });

  it('„Więcej wersji” kopii: kilka wersji tej samej reklamy-wzoru (do 5), każda kolejna z innym nagłówkiem i sceną', async () => {
    const h=harness();
    await runOwn(h.session('own-w',{job:'concepts',source:'pattern',pattern_ad_ids:[7],count:4,render:false,inspire:false}),h.deps);
    const prompts=h.asked.filter(a=>a.label==='Pomysł reklamy: Rękawica do sierści').map(a=>a.prompt as string);
    expect(prompts).toHaveLength(4);
    expect(prompts[0]).not.toContain('To wersja');expect(prompts[1]).toContain('To wersja 2 tej samej reklamy-wzoru');expect(prompts[3]).toContain('To wersja 4');
  });

  it('AI nie przyjmuje pytań przez 5 minut (przeciążenie): zlecenie kończy się tym błędem do automatycznego wznowienia, zamiast gubić pomysł', async () => {
    const h=harness();const orig=h.deps.fleet.pytanie;
    h.deps.fleet.pytanie=(async(task:any)=>{if(String(task.label).startsWith('Pomysł reklamy'))throw new BladFloty(`${NIEPRZYJETE} (Our servers are currently overloaded. Please try again later.). Nic nie zlecono ani nie naliczono.`,409,{});return orig(task);}) as any;
    const err=await runOwn(h.session('own-1',{job:'concepts',source:'research',count:2}),h.deps).catch(e=>e);
    expect(err).toBeInstanceOf(KnownToolError);expect(err.message).toMatch(/^AI chwilowo nie przyjmuje zleceń/);
    expect(h.calls.filter(c=>c.status==='failed').length).toBeGreaterThan(0);expect(h.calls.some(c=>c.status==='uncertain')).toBe(false);
  });

  it('ocena obrazu nieprzyjęta przez 5 minut (przeciążenie): zlecenie kończy się do automatycznego wznowienia, kreacja nie jest „gotowa” bez kontroli', async () => {
    const h=harness();const orig=h.deps.toolCall;
    h.deps.toolCall=(async(s:any,tool:string,args:any)=>{if(tool==='inspect_media')throw new KnownToolError(`${NIEPRZYJETE} (ocena obrazów: Our servers are currently overloaded. Please try again later.). Nic nie zlecono ani nie naliczono.`);return orig(s,tool,args);}) as any;
    const err=await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1,render:true,inspire:false}),h.deps).catch(e=>e);
    expect(err).toBeInstanceOf(KnownToolError);expect(err.message).toMatch(/^AI chwilowo nie przyjmuje zleceń \(ocena obrazów/);
    expect(h.store.all.creatives.some(c=>c.status==='done')).toBe(false);
  });

  it('odmowa modelu przy pomyśle (puste teksty, powód w angle) — widoczny powód zamiast „złego kształtu”', () => {
    expect(()=>odmowaPomyslu({angle:'Nie mogę opracować reklamy promującej fajkę wodną ani sceny wkładania imitacji tytoniu.',slogan:'',image_prompt:'',copy_pl:{}}))
      .toThrow(/AI odmówiło tego pomysłu: Nie mogę opracować reklamy promującej fajkę wodną/);
    expect(()=>odmowaPomyslu({angle:'Kąt: nie mogę się doczekać prysznica',slogan:'Hasło',image_prompt:'A long enough prompt for the image generator'})).not.toThrow();
  });

  it('zastrzeżenie na reklamie: druga kontrola je usuwa, a gdy zostaje — pomysł odpada przed rysowaniem', async () => {
    const ok=harness({zastrzezenie:'znika'});
    await runOwn(ok.session('own-z1',{job:'concepts',source:'research',count:1,render:false,inspire:false}),ok.deps);
    expect(ok.store.all.concepts[0].slogan).toBe('Woda może wpływać na wypadanie włosów');
    const zle=harness({zastrzezenie:'zostaje'});
    await expect(runOwn(zle.session('own-z2',{job:'concepts',source:'research',count:1,render:false,inspire:false}),zle.deps)).rejects.toThrow(/AI dopisywało zastrzeżenia/);
    expect(zle.store.all.concepts).toHaveLength(0);
  });

  it('angle do wyboru: propozycje z bólem klienta (bez zastrzeżeń), a seria z wybranego angle\'a — ten sam angle, różne wykonania', async () => {
    const h=harness();
    await runOwn(h.session('own-a',{job:'angles',count:3}),h.deps);
    expect(h.store.all.angles.map(a=>a.nazwa)).toEqual(['Włosy w odpływie','Ściągnięta skóra']);
    expect(h.finished.warnings.join(' ')).toContain('Pominięto angle „Uczciwe podejście”');
    const wybrany=h.store.all.angles[0];
    await runOwn(h.session('own-b',{job:'concepts',source:'research',count:3,angle_id:wybrany.id,render:false,inspire:false}),h.deps);
    expect(h.asked.filter(a=>a.label==='Argumenty pomysłów')).toHaveLength(0);
    const prompts=h.asked.filter(a=>a.label==='Pomysł reklamy: Rękawica do sierści').map(a=>a.prompt as string);
    expect(prompts).toHaveLength(3);
    expect(prompts.every(p=>p.includes('ANGLE WYBRANY PRZEZ OPERATORKĘ (trzymaj się go): „Włosy w odpływie” — ból klienta: Po każdym myciu garść włosów w odpływie.'))).toBe(true);
    // Ten sam angle, ale każdy pomysł z innym stylem nagłówka i bez kopiowania przykładowego haka.
    const style=prompts.map(p=>p.match(/STYL NAGŁÓWKA TEGO POMYSŁU: ([^.]+)\./)?.[1]);
    expect(new Set(style).size).toBe(3);
    expect(prompts.every(p=>p.includes('NIE kopiuj go jako nagłówka'))).toBe(true);
    await expect(runOwn(h.session('own-c',{job:'concepts',source:'research',count:1,angle_id:'00000000-0000-4000-8000-0000000009ff',render:false}),h.deps)).rejects.toThrow(/Nie ma już tego angle/);
  });

  it('podpowiedź operatorki: angle mają rozwijać jej kierunek', async () => {
    const h=harness();
    await runOwn(h.session('own-p',{job:'angles',count:3,podpowiedz:'wypadanie włosów po myciu'}),h.deps);
    const ask=h.asked.find(a=>a.label==='Angle sprzedażowe');
    expect(ask.prompt).toContain('PODPOWIEDŹ OPERATORKI — kierunek, nad którym masz się pochylić: „wypadanie włosów po myciu”');
  });

  it('odmowa AI przy angle\'ach — widoczny powód zamiast „złego kształtu”', async () => {
    const h=harness({angleOdmowa:true});
    await expect(runOwn(h.session('own-o',{job:'angles',count:3}),h.deps)).rejects.toThrow(/Nie powstały propozycje angle'i\. AI odmówiło: Nie mogę przygotować kątów sprzedażowych/);
  });

  it('screeny do researchu: AI czyta nowe screeny, a odczyt trafia do angle\'i, pomysłów i redakcji', async () => {
    const store=memoryStore({screens:[{id:'scr1',created_at:'',note:'opinie z Amazona',scan:null},{id:'scr2',created_at:'',note:'',scan:{rodzaj:'fakty o produkcie',streszczenie:'Już przeczytany',cytaty:[],bole:[],pragnienia:[],fakty:[],jezyk_klientow:[]}}]});
    const h=harness({store});
    await runOwn(h.session('own-s',{job:'screens'}),h.deps);
    const read=h.asked.filter(a=>a.label==='Odczyt screena do researchu');
    expect(read).toHaveLength(1);expect(read[0].prompt).toContain('opinie z Amazona');expect(read[0].images).toEqual([{url:'data:image/jpeg;base64,scr1'}]);
    expect((await store.researchScreens('p1'))[0].scan).toMatchObject({rodzaj:'opinie klientów'});expect(h.finished.summary).toMatch(/Przeczytano 1 z 1/);
    // Przeczytane screeny idą do angle'i (co najmniej połowa z nich) i pomysłów.
    await runOwn(h.session('own-a',{job:'angles'}),h.deps);
    const angles=h.asked.find(a=>a.label==='Angle sprzedażowe').prompt;
    expect(angles).toContain('MATERIAŁY OPERATORKI ZE SCREENÓW');expect(angles).toContain('Co najmniej połowa angle');
    expect(h.finished.summary).toMatch(/z 2 screenami do researchu/);
    await runOwn(h.session('own-c',{job:'concepts',source:'research',count:1}),h.deps);
    const concept=h.asked.filter(a=>a.label.startsWith('Pomysł reklamy')).at(-1).prompt;
    expect(concept).toContain('Cat hair everywhere, even after vacuuming!');expect(concept).toContain('sierść wraca na kanapę');
    expect(blokEkranow([])).toBe('');expect(blokEkranow([{note:'x',scan:null}])).toBe('');
  });

  it('„Przeczytaj od nowa”: wszystkie screeny albo wskazany, także już przeczytane', async () => {
    const done={rodzaj:'inne',streszczenie:'stary odczyt',cytaty:[],bole:[],pragnienia:[],fakty:[],jezyk_klientow:[]};
    const store=memoryStore({screens:[{id:'scr1',created_at:'',note:'',scan:done},{id:'scr2',created_at:'',note:'',scan:done},{id:'scr3',created_at:'',note:'',scan:null}]});
    const h=harness({store});
    await runOwn(h.session('own-1',{job:'screens'}),h.deps);
    expect(h.asked.filter(a=>a.label==='Odczyt screena do researchu').map(a=>a.images[0].url)).toEqual(['data:image/jpeg;base64,scr3']);
    await runOwn(h.session('own-2',{job:'screens',again:true}),h.deps);
    expect(h.asked.filter(a=>a.label==='Odczyt screena do researchu')).toHaveLength(4);expect(h.finished.summary).toMatch(/Przeczytano od nowa 3 z 3/);
    expect((await store.researchScreens('p1')).every(x=>x.scan?.streszczenie!=='stary odczyt')).toBe(true);
    await runOwn(h.session('own-3',{job:'screens',ids:['00000000-0000-4000-8000-000000000999']}),h.deps);
    expect(h.finished.summary).toMatch(/Nie ma już tych screenów/);
  });

  it('angle doczytują nieprzeczytane screeny przed pisaniem (gdy czytanie wcześniej zatrzymano)', async () => {
    const store=memoryStore({screens:[1,2,3].map(n=>({id:`scr${n}`,created_at:'',note:'',scan:null}))});
    const h=harness({store});
    await runOwn(h.session('own-a',{job:'angles'}),h.deps);
    expect(h.asked.filter(a=>a.label==='Odczyt screena do researchu')).toHaveLength(3);
    expect((await store.researchScreens('p1')).every(x=>x.scan)).toBe(true);
    const order=h.asked.map(a=>a.label);expect(order.lastIndexOf('Odczyt screena do researchu')).toBeLessThan(order.indexOf('Angle sprzedażowe'));
    expect(h.asked.find(a=>a.label==='Angle sprzedażowe').prompt).toContain('Cat hair everywhere');
    expect(blokEkranow([{scan:{rodzaj:'inne',streszczenie:'x',cytaty:[],bole:[],pragnienia:[],fakty:[],jezyk_klientow:[]}}])).toContain('nie przypisuj naszemu produktowi jego cech');
  });

  it('zasada wpisana raz: sprawdza wszystkie gotowe kreacje i rysuje od nowa tylko te, które ją łamią', async () => {
    const h=harness({zasadyLamie:[true,false]});
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:2,render:true,inspire:false}),h.deps);
    expect(h.store.all.creatives.filter(c=>c.status==='done')).toHaveLength(2);
    h.store.rules=async()=>[{id:'r1',numer:1,tresc:'Przed i po: ta sama kanapa w tym samym kolorze',kiedy:'kreacje przed i po',aktywna:true}];
    const before=h.tools.filter(t=>t.tool==='generate_image').length;
    await runOwn(h.session('own-z',{job:'rules_apply'}),h.deps);
    // Dwie kreacje sprawdzone, a narysowana od nowa — sprawdzona jeszcze raz (poprawka dalej łamała zasadę).
    expect(h.asked.filter(a=>a.label==='Sprawdzenie zasad kreacji')).toHaveLength(3);
    const renders=h.tools.filter(t=>t.tool==='generate_image').slice(before);
    expect(renders).toHaveLength(1);expect(renders[0].args.prompt).toContain('ta sama kanapa');
    // Narysowana od nowa ma nową wersję z powodem „pod zasady” (stara zostaje do „Cofnij”); druga nietknięta.
    const fixed=h.store.all.creatives.filter(c=>c.versions.some((v:any)=>/pod zasady/.test(v.reason??'')));
    expect(fixed).toHaveLength(1);expect(fixed[0].versions.length).toBe(2);
    expect(h.finished.summary).toMatch(/Sprawdzono 2 kreacji: 1 łamało zasady, poprawiono i sprawdzono 1/);
    expect(ownBudgetUsd(OwnJob.parse({job:'rules_apply'}))).toBe(100);
  });
  it('zasada nadal złamana po poprawce: druga próba z nowym opisem, potem uczciwe ostrzeżenie zamiast „poprawiono”', async () => {
    const h=harness({zasadyLamie:[true,true,true]});
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1,render:true,inspire:false}),h.deps);
    h.store.rules=async()=>[{id:'r1',numer:1,tresc:'blat na obu połowach kadru ma identyczny kolor i usłojenie',kiedy:'kreacje przed i po',aktywna:true}];
    const before=h.tools.filter(t=>t.tool==='generate_image').length;
    await runOwn(h.session('own-z',{job:'rules_apply'}),h.deps);
    const renders=h.tools.filter(t=>t.tool==='generate_image').slice(before);
    expect(renders).toHaveLength(2);expect(renders[1].args.name).not.toBe(renders[0].args.name);
    expect(h.finished.summary).toMatch(/1 łamało zasady, poprawiono i sprawdzono 0/);
    expect(h.finished.warnings.join(' ')).toMatch(/nadal łamie zasadę/);
    expect(h.store.all.creatives[0].rules_result).toMatchObject({do_poprawy:true});
  });
  // Kreacje nie mogą wyglądać jednakowo: wzór daje scenę, kolory tła i styl; opis użycia nie wymusza miejsca użycia.
  it('jedno kopyto: wzór przenosi scenę, kolory tła i styl; opis użycia tylko dla ujęć w użyciu; nagłówki bez interpunkcji', () => {
    const z=renderPrompt({imagePrompt:'Mydło na talerzu na ciemnym tle',aspect:'4:5',rules:[],pattern:true,logo:false,brand:null,napisy:[],typ:null,uzycie:'Used in a bathroom shower, connected to a hose.'} as any);
    expect(z).toContain('pomysł na scenę, kolory tła i sceny, światło i styl zdjęcia');expect(z).not.toContain('NIE przenoś napisów, logo ani kolorów jego marki');
    expect(z).toContain('wzór układu, sceny, kolorów tła i stylu zdjęcia');expect(z).toContain(TYLKO_W_UZYCIU);
    expect(blokWygladu({wzor:{marka:'Mydlarnia Testowa',zrodlo:'biblioteka'}})).toContain('nie zamieniaj go na osobę używającą produktu w miejscu użycia');
    expect(blokWygladu({wzor:{marka:'Mydlarnia Testowa',zrodlo:'biblioteka'}})).not.toContain('NIE bierz jej produktu, marki, logo, kolorów');
    expect(rdzenNaglowka('Sitko na kratce, nie w syfonie.')).toBe(rdzenNaglowka('sitko na kratce — NIE w syfonie'));
  });
  it('kontrola zasad jest ścisła, a „przed i po” to jedno zdjęcie z kreską — ta sama tkanina po obu stronach', () => {
    const p=promptSprawdzenia([{id:'r',numer:1,tresc:'blat na obu połowach kadru ma identyczny kolor i usłojenie',kiedy:'kreacje przed i po'}]);
    expect(p).not.toMatch(/When unsure, false/);expect(p).toContain('ANY visible difference in color, shade, brightness, texture, weave');
    const render=(typ:string|null,napisy:string[])=>renderPrompt({imagePrompt:'Kanapa',aspect:'4:5',rules:[],pattern:false,logo:false,brand:null,napisy,typ});
    expect(render('przed i po',[])).toContain(PRZED_I_PO);expect(render(null,['PRZED','PO']).includes(PRZED_I_PO)).toBe(true);
    expect(render('humor',['Pomocna rękawica']).includes(PRZED_I_PO)).toBe(false);
  });

  it('limit rezerw rośnie z wielkością zlecenia, najwyżej 100 USD', () => {
    // Pomysł = pomysł + test nagłówka + ponowny test + kontrola polszczyzny.
    expect(ownBudgetUsd(OwnJob.parse({job:'concepts',source:'research',count:3}))).toBe(17);
    expect(ownBudgetUsd(OwnJob.parse({job:'concepts',source:'research',count:10,render:true}))).toBe(92);
    expect(ownBudgetUsd(OwnJob.parse({job:'inspirations'}))).toBe(3);
    expect(ownBudgetUsd(OwnJob.parse({job:'rerender',creative_id:'00000000-0000-4000-8000-000000000001'}))).toBe(11);
    expect(ownBudgetUsd(OwnJob.parse({job:'correct',creative_id:'00000000-0000-4000-8000-000000000001',text:'Popraw logo'}))).toBe(11);
    expect(ownBudgetUsd(OwnJob.parse({job:'render',concept_ids:['00000000-0000-4000-8000-000000000001']}))).toBe(6);
    expect(ownBudgetUsd(OwnJob.parse({job:'rules_check'}))).toBe(50);
    expect(ownBudgetUsd(OwnJob.parse({job:'meta_text',creative_id:'00000000-0000-4000-8000-000000000001'}))).toBe(2);
  });

  it('scenariusz wideo z formatu biblioteki: bez renderu, z uzasadnieniem formatu', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'format',medium:'wideo',format_id:'amateur-investigation-ads',count:1,render:true}),h.deps);
    const [c]=h.store.all.concepts;
    expect(c).toMatchObject({medium:'wideo',format_id:'amateur-investigation-ads',format_uzasadnienie:{powod:'Pasuje do researchu'}});
    expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(0);
    expect(h.finished.summary).toBe('Powstało 1 scenariusz.');
    await expect(runOwn(h.session('own-2',{job:'concepts',source:'research',medium:'karuzela'}),h.deps)).rejects.toThrow(/Format z biblioteki/);
  });

  it('nowe pomysły od razu rysujemy po 3 naraz; kreację czekającą w kolejce można przerwać', async () => {
    const h=harness();
    const s=h.session('own-1',{job:'concepts',source:'research',count:4,render:true,inspire:false});
    const finish=h.deps.finishResult;let cancelled=false;const messages:string[]=[];
    h.deps.progress=async(_s,_n,m)=>{messages.push(m);if(!cancelled&&m.startsWith('Rysowanie: 1/4')){cancelled=true;h.store.all.creatives[3].cancel_requested=true;}};
    await runOwn(s,h.deps);
    expect(h.store.all.creatives.map(c=>[c.status,c.error])).toEqual([['done',null],['done',null],['done',null],['error','Przerwano.']]);
    expect(h.finished.summary).toBe('Powstało 4 pomysłów. Narysowano 3 z 4 kreacji.');
    expect(messages).toContain('Pomysły: 4/4 gotowe');
    expect(finish).toBeTypeOf('function');
  });

  it('obietnice z opinii klientów domyślnie wolno, operatorka może je wyłączyć; skład zestawu ze zdjęcia wariantu', () => {
    const tak=adSystem({name:'Sennio'},null,null);const nie=adSystem({name:'Sennio'},null,null,false);
    expect(tak).toContain(OBIETNICE_TAK);expect(tak).not.toContain('niepotwierdzonych obietnic');expect(nie).toContain(OBIETNICE_NIE);
    expect(ZASADY_RESEARCHU).not.toContain('Przy braku potwierdzenia korzyści wybierz inną');expect(ZASADY_RESEARCHU).toContain(SKLAD_ZESTAWU);
    expect(zasadyRedakcji({name:'Sennio'},false)).toContain('Łagodne obietnice oparte na opiniach klientów');
    expect(zasadyRedakcji({name:'Sennio'},false,false)).toContain('Nie dodawaj obietnic spoza researchu i oferty SKU');
    expect(polecenieAngli({product:'Poduszka',count:6,ekrany:0,wczesniej:'(brak)'})).toContain('z_opinii (true');
    expect(polecenieAngli({product:'Poduszka',count:6,ekrany:0,wczesniej:'(brak)'})).toContain('RÓŻNYCH bólów i korzyści');
    // Angle usunięte przez operatorkę z powodem idą do kolejnych propozycji.
    expect(polecenieAngli({product:'Poduszka',count:6,ekrany:0,wczesniej:'(brak)'})).not.toContain('ODRZUCONE');
    expect(polecenieAngli({product:'Poduszka',count:6,ekrany:0,wczesniej:'(brak)',odrzucone:odrzuconeAngle([{nazwa:'Kark rano',bol:'Sztywny kark.',excluded_reason:'Zbyt podobny do innych'}])}))
      .toContain('ODRZUCONE PRZEZ OPERATORKĘ — nie proponuj ich ponownie ani podobnych;');
    expect(odrzuconeAngle([{nazwa:'Kark rano',bol:'Sztywny kark.',excluded_reason:'Zbyt podobny do innych'}])).toBe('- Kark rano: Sztywny kark. (powód: Zbyt podobny do innych)');
    expect(AngleList.parse([{nazwa:'Migrena',bol:'Budzę się z bólem głowy.',obietnica:'Gryka może pomóc przy migrenie.',z_opinii:true}])[0].z_opinii).toBe(true);
    expect(AngleList.parse([{nazwa:'Kark',bol:'Sztywny kark rano.',obietnica:'Podparcie karku.'}])[0].z_opinii).toBe(false);
    expect(factsPrompt('Poduszka',3)).toContain('Skład zestawu bierz z obrazu 1');
    expect(OwnJob.parse({job:'angles',obietnice:false})).toMatchObject({obietnice:false});
  });

  it('pool: najwyżej N naraz, wyniki w kolejności, po błędzie nie startuje nowych', async () => {
    let active=0,max=0;const started:number[]=[];
    const out=await pool([1,2,3,4,5],2,async n=>{started.push(n);active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5-n));active--;return n*10;});
    expect(out).toEqual([10,20,30,40,50]);expect(max).toBe(2);
    const seen:number[]=[];
    await expect(pool([1,2,3,4,5],2,async n=>{seen.push(n);await new Promise(r=>setTimeout(r,1));if(n===2)throw new Error('boom');return n;})).rejects.toThrow('boom');
    expect(seen.length).toBeLessThan(5);
  });

  it('„Stwórz 10 kreacji z marki źródłowej”: tylko zdjęciowe, bez powtórek obrazu, seria odwzorowania i render', async () => {
    const h=harness();
    const s=h.session('own-auto',{job:'auto_source'});
    (s.input.previous.ads as any).ads=[{id:1,media_type:'video',media_asset_ids:['adimg']},{id:2,media_asset_ids:['adimg']},{id:3,media_asset_ids:['adimg']},{id:4,media_asset_ids:['brak']}];
    await runOwn(s,h.deps);
    expect(h.store.all.series).toEqual([expect.objectContaining({tryb:'odwzorowanie',numer:1,cel:'Zachowaj angle i układ reklamy źródłowej.'})]);
    expect(h.store.all.concepts.map(c=>[c.source,c.pattern_ad_id,c.seria_id])).toEqual([['pattern','2',h.store.all.series[0].id]]);
    expect(h.store.all.creatives.map(c=>c.status)).toEqual(['done']);
  });

  it('wariacje zwycięzcy: seria z dowodami KPI i obrazem kreacji wyjściowej', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1,render:true}),h.deps);
    const k=h.store.all.creatives[0];
    const store=memoryStore({wyniki:[{creative_id:k.id,numer:1,nazwa:'Reklama A',okno_od:'2026-10-01',okno_do:'2026-10-05',zakupy:9,cpa:21,roas:3.1,waluta:'PLN',spelnia:true},{creative_id:'inna',spelnia:true}]});
    Object.assign(store.all.concepts,h.store.all.concepts);Object.assign(store.all.creatives,h.store.all.creatives);
    h.deps.store=store;
    await runOwn(h.session('own-2',{job:'concepts',source:'format',count:1,seria:{tryb:'wariacje',parent_creative_id:k.id}}),h.deps);
    expect(store.all.series[0]).toMatchObject({tryb:'wariacje',parent_creative_id:k.id,dowody:[{kreacja:1,reklama:'Reklama A',zakupy:9,cpa:21,roas:3.1,waluta:'PLN'}]});
    const ask=h.asked.filter(a=>a.label==='Dobór formatu kreacji').at(-1);
    expect(ask.images).toEqual([{url:`data:image/jpeg;base64,${k.asset_id}`}]);
    const prompt=h.asked.filter(a=>a.label.startsWith('Pomysł reklamy')).at(-1).prompt;
    expect(prompt).toContain('Zachowaj argument kreacji wyjściowej');expect(prompt).toContain('WYNIKI KAMPANII');
    await expect(runOwn(h.session('own-3',{job:'concepts',source:'format',count:1,seria:{tryb:'wariacje'}}),h.deps)).rejects.toThrow(/Wybierz kreację/);
  });

  it('„Wytnij na białe tło” podmienia zdjęcie produktu tylko po pozytywnej ocenie', async () => {
    const ok=harness({reviews:[true]});
    await runOwn(ok.session('own-1',{job:'cutout',asset_id:PHOTO}),ok.deps);
    const [gen]=ok.tools.filter(t=>t.tool==='generate_image');
    expect(gen.args).toMatchObject({purpose:'product',aspect_ratio:'1:1',reference_asset_ids:[PHOTO]});
    expect(ok.store.all.facts).toEqual({photo_asset_id:'gen1',photo_manual:true});
    expect(ok.finished).toMatchObject({cutout_ok:true,cutout_asset_id:'gen1'});
    const bad=harness({reviews:[false]});
    await runOwn(bad.session('own-1',{job:'cutout',asset_id:PHOTO}),bad.deps);
    expect(bad.store.all.facts).toBeNull();
    expect(bad.finished).toMatchObject({cutout_ok:false,issues:['Produkt wygląda na wklejony']});
  });

  it('wygląd kreacji z researchu: układ na zmianę z biblioteki niszy i marki źródłowej, potem różne style', async () => {
    const lib=(n:number,marka:string)=>({id:`insp-${n}`,niche_key:'5',niche_name:'Zwierzęta',ad_id:String(100+n),brand_name:marka,title:`Ad ${n}`,body:null,media_url:`https://cdn.example/${n}.jpg`,share_url:null,performance_score:90-n,score_title:null,days_active:40,asset_id:`l${n}`,excluded:false,created_at:''});
    const store=memoryStore({niche:{key:'5',name:'Zwierzęta',queries:[]},library:[lib(1,'PetCo'),lib(2,'Furry'),lib(3,'Pawz')]});
    const h=harness({store});
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:6}),h.deps);
    const c=[...store.all.concepts];
    // Dwa wzory z biblioteki, jeden z marki źródłowej, kolejny z biblioteki; potem style — każdy inny.
    expect(c.map(x=>x.inspiration_ref)).toEqual(['lib:insp-1','lib:insp-2','ad:7','lib:insp-3',null,null]);
    expect(c.slice(0,4).map(x=>x.pattern_asset_id)).toEqual(['kopia-l1','kopia-l2','adimg','kopia-l3']);
    expect(c[0].pattern_ad_id).toBe('101');
    expect(c[4].visual_style).toBeTruthy();expect(c[5].visual_style).toBeTruthy();expect(c[4].visual_style).not.toBe(c[5].visual_style);
    const prompts=h.asked.filter(a=>a.label.startsWith('Pomysł reklamy'));
    expect(prompts[0].prompt).toContain('innej marki z tej samej niszy (PetCo)');expect(prompts[0].images).toEqual([{url:'data:image/jpeg;base64,kopia-l1'}]);
    expect(prompts[2].prompt).toContain('naszej marki źródłowej');
    expect(prompts[4].prompt).toContain('STYL WIZUALNY TEJ KREACJI');expect(prompts[4].images).toBeUndefined();
    // Kolejne zlecenie zaczyna od wzoru użytego najdawniej, a bez inspiracji — same style, bez powtórek w produkcie.
    await runOwn(h.session('own-2',{job:'concepts',source:'research',count:1}),h.deps);
    expect(store.all.concepts.at(-1)!.inspiration_ref).toBe('lib:insp-1');
    await runOwn(h.session('own-3',{job:'concepts',source:'research',count:3,inspire:false}),h.deps);
    const styles=store.all.concepts.map(x=>x.visual_style).filter(Boolean);
    expect(new Set(styles).size).toBe(styles.length);
    expect(store.all.concepts.slice(-3).every(x=>!x.inspiration_ref&&!x.pattern_asset_id)).toBe(true);
  });

  it('render: tylko polskie napisy z listy, kolory marki jako akcent, kontrola łapie angielskie napisy', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1,render:true,inspire:false}),h.deps);
    const render=h.tools.find(t=>t.tool==='generate_image').args.prompt as string;
    expect(render).toContain('NAPISY NA KREACJI — wyłącznie te, co do litery, po polsku: „Sierść znika w minutę 1”');
    expect(render).toContain('Na kreacji nie może być ani jednego angielskiego słowa');expect(render).not.toMatch(/at the bottom place/i);
    expect(render).toContain('KOLORY MARKI „Vexilo”');expect(render).toContain('Tylko drobny akcent: logo, przycisk, plakietka');expect(render).toContain('nie zalewaj kreacji kolorami marki');expect(render).not.toContain('WYŁĄCZNIE tymi kolorami');
    const review=h.tools.find(t=>t.tool==='inspect_media').args.question as string;
    expect(review).toContain('(4) JĘZYK');expect(review).toContain('At the bottom place');
    // Zasada sprzedaży: kontrola obrazu nie żąda dowodów dla łagodnych haseł.
    expect(review).toContain('(5) TREŚĆ HASEŁ NIE jest przedmiotem tej oceny');expect(review).toContain('nie żądaj dla nich potwierdzeń');
  });

  it('test nagłówka: niejasny nagłówek przepisany i sprawdzony ponownie; słabsza poprawka nie wygrywa', async () => {
    const zly={co_rozumiem:'Coś o tkaninach?',jasny:false,trafia:false,sila:2,dlaczego:'Zagadka bez kontekstu.',angielskie:['At the bottom place'],
      poprawka:{slogan:'Sierść z kanapy w minutę',copy_pl:{headline:'Sierść z kanapy w minutę'},image_prompt:'Kobieta przeciąga rękawicę po kanapie, napis "Sierść z kanapy w minutę" u góry, jasne wnętrze'}};
    const dobry={co_rozumiem:'Rękawica zbiera sierść z kanapy.',jasny:true,trafia:true,sila:4,dlaczego:'Jasny efekt.',angielskie:[]};
    const h=harness({naglowki:[zly,dobry]});
    await runOwn(h.session('own-1',{job:'concepts',source:'research',count:1,inspire:false}),h.deps);
    const [c]=h.store.all.concepts;
    expect(c.slogan).toBe('Sierść z kanapy w minutę - poprawione');expect(c.image_prompt).toContain('"Sierść z kanapy w minutę"');expect(c.copy_pl.headline).toBe('Sierść z kanapy w minutę');
    expect(c.naglowek_test).toMatchObject({jasny:true,przeszedl:true,poprawiony:true,wczesniej:'Coś o tkaninach?'});expect(c.warning).toBeNull();
    const tests=h.asked.filter(a=>a.label==='Test nagłówka');
    expect(tests[0].prompt).toContain('„Sierść znika w minutę 1”');expect(tests[0].prompt).toContain('Ta sama woda. Sitko robi różnicę.');
    expect(tests[1].prompt).toContain('„Sierść z kanapy w minutę”');expect(tests[1].prompt).toContain('to już poprawiona wersja');
    // Poprawka słabsza od oryginału: zostaje oryginał z uwagą dla operatorki.
    const h2=harness({naglowki:[{...zly,sila:3,jasny:true,trafia:true,angielskie:[]},{...zly,poprawka:undefined,sila:2}]});
    await runOwn(h2.session('own-1',{job:'concepts',source:'research',count:1,inspire:false}),h2.deps);
    const [c2]=h2.store.all.concepts;
    expect(c2.slogan).toBe('Sierść znika w minutę 1 - poprawione');expect(c2.warning).toMatch(/^Nagłówek nie przeszedł testu: Zagadka/);
    expect(c2.naglowek_test).toMatchObject({przeszedl:false,poprawiony:false});
  });

  it('pomysł operatorki nie przechodzi przez przepisywanie nagłówka', async () => {
    const h=harness();
    await runOwn(h.session('own-1',{job:'concepts',source:'idea',idea:'Kot śpi na swetrze, a rękawica zbiera sierść jednym ruchem.'}),h.deps);
    expect(h.asked.some(a=>a.label==='Test nagłówka')).toBe(false);
    expect(h.store.all.concepts[0].naglowek_test).toBeNull();
  });

  it('biblioteka inspiracji: AI dobiera niszę, płatne wyszukiwania, zdjęciowe reklamy najwyżej 2 na markę', async () => {
    const reklamy=[...Array.from({length:8},(_,b)=>[0,1,2].map(k=>({id:1000+b*10+k,brand:{name:`Marka ${b}`},title:`Reklama ${b}-${k}`,performance_score:80-b,days_active:30,share_url:'https://app.gethookd.ai/x',primary_media:{type:'image',url:`https://cdn.example/${b}-${k}.jpg`}}))).flat(),
      {id:2000,brand:{name:'Wideo'},primary_media:{type:'video',url:'https://cdn.example/v.mp4'}}];
    const h=harness({reklamy});
    await runOwn(h.session('own-ins',{job:'inspirations'}),h.deps);
    // Nisza tylko z listy GetHookd (999 odrzucone), nazwa dla operatorki po polsku.
    expect(h.store.all.niche).toEqual({key:'5',name:'Zwierzęta',queries:['pet hair remover']});
    expect(h.asked.find(a=>a.label==='Nisza produktu').prompt).toContain('51: Pets › Dogs');
    const searches=h.tools.filter(t=>t.tool==='inspiration_search').map(t=>t.args);
    expect(searches).toEqual([{niche:'5',page:1,limit:15},{niche:'5',query:'pet hair remover',page:1,limit:15},{niche:'5',page:2,limit:15}]);
    const lib=h.store.all.library;
    expect(lib).toHaveLength(16);expect(lib.some(i=>i.brand_name==='Wideo')).toBe(false);
    expect(Math.max(...Object.values(lib.reduce((m:any,i:any)=>({...m,[i.brand_name]:(m[i.brand_name]??0)+1}),{})) as number[])).toBe(2);
    expect(lib[0]).toMatchObject({niche_key:'5',ad_id:'1000',brand_name:'Marka 0',asset_id:'arch-inspiracja-1000',media_url:'https://cdn.example/0-0.jpg'});
    expect(h.finished.summary).toBe('Do biblioteki niszy „Zwierzęta” dodano 16 reklam 8 marek. Razem: 16.');
    // Pełna biblioteka: kolejne kliknięcie nic nie kupuje.
    await runOwn(h.session('own-ins-2',{job:'inspirations'}),h.deps);
    expect(h.tools.filter(t=>t.tool==='inspiration_search')).toHaveLength(3);expect(h.finished.summary).toMatch(/ma już 16 reklam/);
    // Operatorka zmienia niszę: tylko z listy GetHookd.
    await runOwn(h.session('own-ins-3',{job:'inspirations',niche_id:'51'}),h.deps);
    expect(h.store.all.niche).toMatchObject({key:'51',name:'Pets › Dogs'});
    await expect(runOwn(h.session('own-ins-4',{job:'inspirations',niche_id:'77'}),h.deps)).rejects.toThrow('Nie ma takiej niszy');
  });


  it('zdjęć produktu do opisu wyglądu najwyżej 8 (limit środowiska), definitywne pierwsze', async () => {
    const h=harness();
    const s=h.session('own-1',{job:'concepts',source:'research',count:1,render:true,inspire:false});
    const ids=Array.from({length:12},(_,i)=>`sku${i}`);
    (s.input.previous as any).supplier.selected_product={ready:true,selected_image_asset_id:'sku0',assets:ids.map(id=>({id}))};
    for(const id of ids)(h as any).deps.assetInfo=((orig:any)=>async(x:string,p:string)=>ids.includes(x)?{id:x,mime_type:'image/jpeg',size_bytes:90000,kind:'source',name:x,metadata:{}}:orig(x,p))((h as any).deps.assetInfo);
    await runOwn(s,h.deps);
    const facts=h.asked.find(a=>a.label==='Zdjęcie i opis produktu');
    expect(facts.images).toHaveLength(8);expect(facts.images[0]).toEqual({url:'data:image/jpeg;base64,sku0'});
    expect(facts.prompt).toContain('Obrazy 1–8');
  });
});


function currentSession(h:ReturnType<typeof harness>,id:string,job:any){
  const s=h.session(id,job);const selected=s.input.previous.supplier.selected_product as any;
  selected.product_id='1005000000000104';selected.sku_id='sku-1';
  (s.input.options as any).own_flow='brief_v2';
  (s.input.options as any).own_facts_policy='sku_photo_v2';
  (s.input.options as any).own_review_policy='sku_context_v1';
  (s.input.previous.research as any).product_basis=researchProductBasis(selected);
  return s;
}
describe('Własne: brief SKU, jedna redakcja i pełna regeneracja',()=>{
  it('odświeża stary opis tego samego zdjęcia, zachowuje ręczny wybór i użycie, nowe SKU unieważnia cache',async()=>{
    const h=harness();
    await h.store.saveFacts('p1',{photo_asset_id:'s1',photo_manual:true,wyglad:'Closed dark centre from old research',uzycie:'Ręcznie ustalone użycie',uzycie_manual:true});
    const s=currentSession(h,'facts-fresh',{job:'concepts',source:'research',count:1,render:true});
    s.input.product.name='Stary produkt konkurencji';
    (s.input.previous.supplier.selected_product as any).details={title:'Rzeczywisty produkt AliExpress'};
    (s.input.previous.research as any).product_basis=researchProductBasis(s.input.previous.supplier.selected_product);
    await runOwn(s,h.deps);
    const facts=h.asked.find(a=>a.label==='Zdjęcie i opis produktu');
    expect(facts.prompt).toContain('Rzeczywisty produkt AliExpress');expect(facts.prompt).not.toContain('Stary produkt konkurencji');
    expect(facts.images).toEqual([{url:'data:image/jpeg;base64,s1'}]);
    expect(h.store.all.facts).toMatchObject({photo_asset_id:'s1',photo_manual:true,uzycie:'Ręcznie ustalone użycie',uzycie_manual:true,source_basis:{policy:'sku_photo_v2'}});
    const brief=h.asked.find(a=>a.label==='Brief reklamowy SKU');
    expect(brief.prompt).toContain('Grey rubber glove with nubs');expect(brief.prompt).not.toContain('Closed dark centre');
    const changed=currentSession(h,'facts-new-sku',{job:'concepts',source:'research',count:1});
    (changed.input.previous.supplier.selected_product as any).sku_id='sku-2';
    (changed.input.previous.research as any).product_basis=researchProductBasis(changed.input.previous.supplier.selected_product);
    await runOwn(changed,h.deps);
    expect(h.asked.filter(a=>a.label==='Zdjęcie i opis produktu')).toHaveLength(2);
  });
  // Nowy research nie może czyścić listy wykluczeń, bo kolejne kreacje powtarzałyby ten sam nagłówek.
  it('wykluczenia nagłówków obejmują pomysły z wcześniejszego briefu produktu',async()=>{
    const h=harness();
    await h.store.addConcept('p1','stara-sesja',{source:'research',slogan:'Sitko na kratce, nie w syfonie.',angle:'Stary angle',brief_key:'stary-brief'} as any,'stary');
    await runOwn(currentSession(h,'wyklucz',{job:'concepts',source:'research',count:1}),h.deps);
    const pomysly=h.asked.filter(a=>String(a.prompt).includes('NIE POWTARZAJ'));
    expect(pomysly.length).toBeGreaterThan(0);
    expect(pomysly.every(a=>String(a.prompt).includes('"Sitko na kratce, nie w syfonie." (angle: Stary angle)'))).toBe(true);
  });
  it('wznowienie zachowuje opis briefu i renderu mimo zmiany wspólnego cache i nie kupuje ponownie',async()=>{
    const h=harness();const s=currentSession(h,'facts-pinned',{job:'concepts',source:'research',count:1,render:true});
    await runOwn(s,h.deps);const asked=h.asked.length;const tools=h.tools.length;
    await h.store.saveFacts('p1',{photo_asset_id:'s2',wyglad:'Different product geometry',uzycie:'Different use',photo_manual:true});
    await runOwn(s,h.deps);
    expect(h.asked).toHaveLength(asked);expect(h.tools).toHaveLength(tools);
    expect(await h.store.sessionFacts('p1',s.id)).toMatchObject({photo_asset_id:'s1',wyglad:'Grey rubber glove with nubs'});
    const review=h.tools.find(t=>t.tool==='inspect_media').args.question as string;
    expect(review).toContain('Grey rubber glove with nubs');expect(review).not.toContain('Different product geometry');
    expect(review).toContain('kilka widoków tego samego przedmiotu');expect(review).toContain('opis nie usprawiedliwia różnic');
    const f={photo_asset_id:'s1',uzycie:'use',wyglad:'shape A',source_key:'source-A'};
    expect(adBriefKey(s,f)).not.toBe(adBriefKey(s,{...f,wyglad:'shape B'}));
    expect(adBriefKey(s,f)).not.toBe(adBriefKey(s,{...f,source_key:'source-B'}));
  });
  it('rozpoczęta sesja bez nowej polityki kontroli zachowuje stare argumenty płatnych ocen i poprawek',async()=>{
    const h=harness({reviews:[false,true]});const s=currentSession(h,'review-existing',{job:'concepts',source:'research',count:1,render:true});
    delete (s.input.options as any).own_review_policy;
    await runOwn(s,h.deps);
    const reviews=h.tools.filter(t=>t.tool==='inspect_media');
    expect(reviews).toHaveLength(2);expect(reviews.every(t=>!t.args.question.includes('KONSTRUKCJA WYBRANEGO SKU'))).toBe(true);
    const fix=h.tools.filter(t=>t.tool==='generate_image')[1];expect(fix.args.prompt).not.toContain('PRODUCT — exact appearance of the selected SKU');
  });
  it('rozpoczęta starsza sesja zachowuje stary opis i klucz briefu',async()=>{
    const h=harness();await h.store.saveFacts('p1',{photo_asset_id:'s1',wyglad:'Saved legacy appearance',uzycie:'Saved use'});
    const s=currentSession(h,'facts-legacy',{job:'concepts',source:'research',count:1,render:true});
    delete (s.input.options as any).own_facts_policy;
    await runOwn(s,h.deps);
    expect(h.asked.filter(a=>a.label==='Zdjęcie i opis produktu')).toHaveLength(0);
    expect(h.calls.find(c=>c.args.step==='ad-brief')).toBeDefined();
    const count=h.asked.length;await runOwn(s,h.deps);expect(h.asked).toHaveLength(count);
  });
  it('izoluje notatki i niewiadome, używa zdjęcia SKU przy pisaniu i dokładnych końcowych napisów przy renderze',async()=>{
    const h=harness();
    const session=currentSession(h,'v2-1',{job:'concepts',source:'research',count:2,render:true});
    session.input.product.name='Zimowa suszarka konkurencji';
    Object.assign(session.input.previous.brand,{short_desc:'stary opis narciarzy',positioning:'dawna obietnica konkurencji',keywords:['materiały wymagają potwierdzenia']});
    await runOwn(session,h.deps);
    const writer=h.asked.filter(a=>a.label.startsWith('Pomysł reklamy'));
    expect(writer).toHaveLength(2);expect(writer.every(a=>a.images[0].url.endsWith('s1'))).toBe(true);
    for(const task of [...writer,...h.asked.filter(a=>a.label==='Redakcja reklamy'),...h.tools.filter(a=>a.tool==='generate_image').map(t=>t.args)]){
      expect(task.prompt).not.toContain('materiały wymagają potwierdzenia');expect(task.prompt).not.toContain('Raport: właściciele');
      expect(task.prompt).not.toContain('Zimowa suszarka konkurencji');expect(task.prompt).not.toContain('stary opis narciarzy');expect(task.prompt).not.toContain('dawna obietnica konkurencji');
    }
    expect(h.asked.filter(a=>a.label==='Test nagłówka'||a.label==='Kontrola polszczyzny')).toHaveLength(0);
    for(const c of h.store.all.concepts){expect(c.editorial.approved).toBe(true);expect(c.visible_text).toEqual([c.slogan]);}
    expect(h.finished.rendered).toBe(2);
    await runOwn(currentSession(h,'v2-2',{job:'concepts',source:'research',count:1}),h.deps);
    expect(h.asked.filter(a=>a.label==='Brief reklamowy SKU')).toHaveLength(1);
    const next=currentSession(h,'v2-3',{job:'concepts',source:'research',count:1});next.input.previous.research.key_facts.audience='Nowy research';
    await runOwn(next,h.deps);expect(h.asked.filter(a=>a.label==='Brief reklamowy SKU')).toHaveLength(2);
  });
  it.each(['structured','envelope','array'])('odmowa planowania (%s) nie trafia do argumentów ani nie kupuje obrazu',async form=>{
    const refusal='Nie mogę tworzyć argumentów reklamowych promujących akcesoria do palenia.';
    const h=harness({reply:task=>task.label==='Argumenty pomysłów'?(form==='envelope'?{refusal}:form==='structured'?{dane:{status:'refused',reason:refusal,argumenty:[]}}:{dane:{argumenty:[refusal]}}):undefined});
    await expect(runOwn(currentSession(h,'v2-refusal',{job:'concepts',source:'research',count:2,render:true}),h.deps)).rejects.toThrow(/argumenty reklamowe/);
    expect(h.store.all.concepts).toHaveLength(0);expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(0);
  });
  it('zasady w nowym przepływie: kreacja sprzed briefu przechodzi pełną regenerację zamiast błędu „wymaga regeneracji”',async()=>{
    const h=harness({zasadyLamie:[true,false]});
    await runOwn(h.session('legacy',{job:'concepts',source:'research',count:1,render:true,inspire:false}),h.deps);
    h.store.rules=async()=>[{id:'r1',numer:1,tresc:'blat na obu połowach kadru ma identyczny kolor i usłojenie',kiedy:'kreacje przed i po',aktywna:true}];
    await runOwn(currentSession(h,'rules-brief',{job:'rules_apply'}),h.deps);
    expect(h.finished.summary).toMatch(/1 łamało zasady, poprawiono i sprawdzono 1/);
    const c=h.store.all.creatives[0];expect(c.versions.some((v:any)=>/pełna regeneracja/.test(v.reason??''))).toBe(true);
    expect(c.rules_result).toMatchObject({do_poprawy:false});
  });
  it('brak zatwierdzenia redakcji zatrzymuje koszt obrazu',async()=>{
    const h=harness({reply:task=>task.label==='Redakcja reklamy'?{dane:{approved:false,reason:'To notatki badacza zamiast reklamy.',slogan:'Opis',copy_pl:{},image_prompt:'Opis sceny reklamowej do poprawy.',visible_text:[]}}:undefined});
    await expect(runOwn(currentSession(h,'v2-editor',{job:'concepts',source:'research',count:1,render:true}),h.deps)).rejects.toThrow(/notatki badacza/);
    expect(h.tools).toHaveLength(0);
  });
  it('inny napis niż zatwierdzone copy zatrzymuje render',async()=>{
    const h=harness({reply:task=>task.label==='Redakcja reklamy'?{dane:{approved:true,reason:'',slogan:'Sierść na kanapie?',copy_pl:{headline:'Sierść na kanapie?'},image_prompt:'Domowa kanapa i rękawica, nagłówek nad sceną.',visible_text:['Inny tekst']}}:undefined});
    await expect(runOwn(currentSession(h,'v2-mismatch',{job:'concepts',source:'research',count:1,render:true}),h.deps)).rejects.toThrow(/Napisy różnią/);
    expect(h.tools).toHaveLength(0);
  });
  it('obraz po nieudanej kontroli i jednej poprawce pozostaje błędem',async()=>{
    const h=harness({reviews:[false,false]});
    await runOwn(currentSession(h,'v2-review',{job:'concepts',source:'research',count:1,render:true}),h.deps);
    expect(h.store.all.creatives[0]).toMatchObject({status:'error',review:{ready:false}});
    expect(h.finished.rendered).toBe(0);expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(2);
  });
  it('regeneruje cały pomysł i obraz, zachowuje ID, wersje z concept_id, wznowienie nie dubluje płatnych operacji',async()=>{
    const h=harness();await runOwn(h.session('legacy',{job:'concepts',source:'research',count:2,render:true}),h.deps);
    const before=h.store.all.creatives.map(c=>({id:c.id,concept_id:c.concept_id,asset_id:c.asset_id}));
    const s=currentSession(h,'regeneration',{job:'regenerate',creative_ids:before.map(c=>c.id)});
    await runOwn(s,h.deps);
    expect(h.finished.regenerated).toBe(2);expect(h.store.all.creatives).toHaveLength(2);
    expect(h.asked.filter(a=>a.label==='Brief reklamowy SKU')).toHaveLength(1);
    for(const old of before){const c=h.store.all.creatives.find(x=>x.id===old.id)!;
      expect(c.concept_id).not.toBe(old.concept_id);expect(c.asset_id).not.toBe(old.asset_id);
      expect(c.versions[0]).toMatchObject({asset_id:old.asset_id,concept_id:old.concept_id});
      expect(c.versions[1]).toMatchObject({concept_id:c.concept_id,regeneration_session_id:s.id});
    }
    const count=h.asked.length;const images=h.tools.length;await runOwn(s,h.deps);
    expect(h.asked).toHaveLength(count);expect(h.tools).toHaveLength(images);expect(h.store.all.creatives.every(c=>c.versions.length===2)).toBe(true);
  });
  it('nie płaci za reklamę ze starego researchu',async()=>{
    const h=harness();const s=currentSession(h,'stale',{job:'concepts',source:'research',count:1,render:true});delete (s.input.previous.research as any).product_basis;
    await expect(runOwn(s,h.deps)).rejects.toThrow(/odśwież research/);expect(h.asked).toHaveLength(0);
  });
});
