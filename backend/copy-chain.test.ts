import { describe, expect, it, vi } from 'vitest';
import { KnownToolError } from './types';
import type { ChainDeps } from './fleet-chain';
import {notFit, runCopy, promptAnalizy, renderPrompt, reviewQuestion, formatOf, CopyAnalysis, COPY_LIMIT, productPhotos } from './copy-chain';
import { uporzadkujTekstReklamy } from './ad-text';
import { runVideoCopy } from './copy-video';

vi.mock('./copy-video',()=>({runVideoCopy:vi.fn(async(_s,_d,ad,source,photos,logo)=>({source_ad_id:ad.id,asset_id:'video-copy',source_video_asset_id:source,media_type:'video',format:ad.format,product_reference_ids:photos,logo_asset_id:logo,review:{publication_ready:true}}))}));
const analysis=(over:any={})=>({pasuje:true,powod:'',
  analiza:{co_sie_dzieje:'Kobieta myje psa w wannie',uklad:'Zdjęcie na całość, napis u góry, plakietka w rogu',teksty_oryginalu:['Your dog will thank you'],hook:'Pies pachnie po kąpieli',obietnica:'Czysty pies w 5 minut',cta:'Shop now',kat:'Ulga właściciela',dlaczego_dziala:'Pokazuje efekt',nie_przenosimy:['Opinia 4.9/5']},
  nasza_wersja:{angle:'Kąpiel bez walki — w 5 minut',slogan:'Czysty pies — bez stresu',teksty_na_grafice:[{tekst:'Twój pies Ci podziękuje',rola:'nagłówek',miejsce:'góra'}],copy_pl:{hook:'Kąpiel bez walki',headline:'Spokojna kąpiel',primary_text:'Psy kochają nasz prysznic — naprawdę. Wysyłka w 24h!',cta:'Sprawdź'},image_prompt:'A woman washes a happy dog in a bathtub, headline at the top, small logo bottom right, warm light, our product exactly as in the product reference photos.'},
  zdjecia_produktu:[2],...over});
function harness(o:{analyses?:Record<string,any>;reviews?:boolean[];budgetAfter?:number}={}){
  const calls:any[]=[];const tools:any[]=[];const progress:string[]=[];let finished:any=null;let reviews=[...(o.reviews??[false,true])];let images=0;
  const assets:Record<string,any>={
    thumb:{id:'thumb',mime_type:'image/jpeg',size_bytes:80000},s1:{id:'s1',mime_type:'image/png',size_bytes:90000},s2:{id:'s2',mime_type:'image/webp',size_bytes:70000},
    gif:{id:'gif',mime_type:'image/gif',size_bytes:90000},tiny:{id:'tiny',mime_type:'image/png',size_bytes:900},
    ad1img:{id:'ad1img',mime_type:'image/jpeg',size_bytes:120000},ad2img:{id:'ad2img',mime_type:'image/jpeg',size_bytes:120000},vid:{id:'vid',mime_type:'video/mp4',size_bytes:900000},
    logo:{id:'logo',mime_type:'image/png',size_bytes:40000},
  };
  const session={id:'s-1',product_id:'p1',status:'running',deadline_at:new Date(Date.now()+3600e3).toISOString(),input:{
    product:{name:'Prysznic dla psa',problem:'brudny pies',image_url:'/api/assets/00000000-0000-4000-8000-000000000000'},
    previous:{brand:{name:'Lumo',slogan:'Spokojne kąpiele',tone:'ciepły',palette:{primary:'#1F3A5F',bg:'#FAF7F0'},logo_asset_id:'logo'},research:{key_facts:{audience:'właściciele psów',pains:['pies ucieka z wanny']}},
      // Produkt, który dostanie klient: wybrany SKU AliExpress (definitywne zdjęcie s2), bez zdjęć sklepu konkurencji.
      supplier:{selected_product:{ready:true,selected_image_asset_id:'s2',assets:[{id:'s1'},{id:'s2'}]}},
      store:{assets:[{asset_id:'thumb'}]},
      ads:{ads:[{id:1,media_type:'video',media_asset_ids:['vid'],format:'9:16'},{id:2,title:'Your dog',text:'Best shower',media_type:'image',media_asset_ids:['ad1img'],format:'4:5',share_url:'https://ads.example/2'},{id:3,media_type:'image',media_asset_ids:['ad2img'],format:'1:1'}]}},
    options:{creative_flow:'copy_v1'}}};
  let reserved=0;
  const deps:ChainDeps={
    reserve:async(_s,tool,args)=>{const key=tool+JSON.stringify(args);const prior=calls.find(c=>c.key===key);if(prior)return {...prior,cached:true};if(o.budgetAfter!=null&&++reserved>o.budgetAfter)throw new KnownToolError('Osiągnięto limit rezerw kosztu sesji.');const call={id:`c${calls.length+1}`,key,tool,status:'reserved'};calls.push(call);return {...call};},
    complete:async(call,result)=>{Object.assign(calls.find(c=>c.id===call.id),{status:'complete',result});},
    failCall:async(call,error,known)=>{Object.assign(calls.find(c=>c.id===call.id),{status:known?'failed':'uncertain',error:error.message});},
    settleFailed:async()=>{},discard:async(ids)=>{for(const id of ids)calls.find(c=>c.id===id).status='failed';},checkpoint:async()=>{},
    getSession:async()=>session,finishResult:async(_s,r)=>{finished=r;},progress:async(_s,_n,m)=>{progress.push(m);},
    toolCall:async(_s,tool,args)=>{tools.push({tool,args});
      if(tool==='generate_image'){if(o.budgetAfter!=null&&++reserved>o.budgetAfter)throw new KnownToolError('Osiągnięto limit rezerw kosztu sesji.');return {assets:[{id:`gen${++images}`}]};}
      if(tool==='inspect_media'){const ok=reviews.shift()??true;return {result:{publication_ready:ok,product_match:true,publication_issues:ok?[]:['Napis ma literówkę „podziekuje”']}};}
      throw new Error(tool);},
    readAssetText:async()=>'',assetInfo:async(id)=>{if(!assets[id])throw new Error('brak');return {...assets[id],kind:'source',name:id,metadata:{}};},
    imagePreview:async(id)=>`data:image/jpeg;base64,${id}`,saveDocument:async()=>({id:'d'}),shuttingDown:()=>false,sleep:async()=>{},
    sesje:()=>{throw new Error('nie');},
    fleet:{
      pytanie:async(task:any)=>{const id=task.label.match(/\d+/)?.[0];return {dane:o.analyses?.[id]??analysis(),odpowiedz:null,przebieg:'q',sesja:'q',kosztUsd:0.04,images:task.images};}},
  };
  return {deps,calls,tools,progress,session,get finished(){return finished;}};
}

describe('etap 1 kreacji: kopiowanie reklam konkurencji', () => {
  it('kopiuje pełny film i zdjęcie, pomija inny produkt, raz poprawia obraz', async () => {
    const h=harness({analyses:{'3':analysis({pasuje:false,powod:'To szampon, nie prysznic'})}});
    await runCopy(h.session,h.deps);
    const r=h.finished;
    expect(r.creative_flow).toBe('copy_v1');
    expect(r.skipped).toEqual([expect.objectContaining({source_ad_id:3,reason:'Reklama pokazuje inny produkt: To szampon, nie prysznic'})]);
    expect(r.creatives).toHaveLength(2);
    expect(r.creatives[0]).toMatchObject({media_type:'video',source_video_asset_id:'vid',product_reference_ids:['s2','s1'],logo_asset_id:'logo'});
    const copy=r.creatives[1];
    expect(copy).toMatchObject({source_ad_id:2,format:'4:5',asset_id:'gen2',first_asset_id:'gen1',corrected:true,source_image_asset_id:'ad1img',review:{publication_ready:true}});
    // Zdjęcie produktu wybrane przez analizę (obraz 2 = definitywne zdjęcie SKU), logo marki na końcu; zdjęcia sklepu konkurencji nie trafiają do renderu.
    const [render,fix]=h.tools.filter(t=>t.tool==='generate_image');
    expect(render.args).toMatchObject({purpose:'creative',aspect_ratio:'4:5',reference_asset_ids:['ad1img','s2','logo']});
    expect(render.args.prompt).toContain('"Twój pies Ci podziękuje"');
    expect(fix.args.reference_asset_ids).toEqual(['gen1','s2','logo']);
    expect(fix.args.prompt).toContain('Napis ma literówkę');
    // Teksty po porządkach głównego panelu: zwykły myślnik, bez obietnicy wysyłki.
    expect(copy.slogan).toBe('Czysty pies - bez stresu');
    expect(copy.copy_pl.primary_text).toBe('Psy kochają nasz prysznic - naprawdę.');
    expect(h.calls.filter(c=>c.tool==='copy_analysis')).toHaveLength(2);
    expect(h.progress[0]).toBe('Kopiowanie 2/3: analiza reklamy');
    expect(r.sources).toEqual([{title:'Reklama 2',url:'https://ads.example/2'}]);
  });
  it('do analizy idą reklama i zdjęcia produktu we właściwym formacie (bez GIF-ów i miniatur)', async () => {
    const h=harness();const seen:any[]=[];const pytanie=h.deps.fleet.pytanie;h.deps.fleet.pytanie=async(t:any)=>{seen.push(t);return pytanie(t);};
    await runCopy(h.session,h.deps);
    expect(seen[0].images.map((i:any)=>i.url)).toEqual(['data:image/jpeg;base64,ad1img','data:image/jpeg;base64,s2','data:image/jpeg;base64,s1']);
    expect(seen[0].prompt).toContain('Obrazy 2–3 to zdjęcia NASZEGO faktycznego produktu');
    expect(seen[0].schema.required).toContain('nasza_wersja');
  });
  it('powtórka po restarcie czyta zapisane analizy, a nieznany wynik analizy nie jest ponawiany', async () => {
    const h=harness({reviews:[true,true,true]});
    await runCopy(h.session,h.deps);
    const asked=h.calls.length;await runCopy(h.session,h.deps);
    expect(h.calls).toHaveLength(asked);
    const u=harness();u.calls.push({id:'x',key:'copy_analysis'+JSON.stringify({session:'s-1',ad_id:'2'}),tool:'copy_analysis',status:'uncertain'});
    await expect(runCopy(u.session,u.deps)).rejects.toThrow('Nieznany wynik analizy');
  });
  it('koniec budżetu kończy etap z gotowymi kopiami zamiast błędu', async () => {
    const h=harness({budgetAfter:1,reviews:[true]});
    await runCopy(h.session,h.deps);
    expect(h.finished.warnings.join(' ')).toContain('Osiągnięto budżet etapu');
  });
  it('bez marki, reklam albo wybranego produktu AliExpress etap mówi, czego brakuje', async () => {
    const a=harness();a.session.input.previous.brand=null as any;await expect(runCopy(a.session,a.deps)).rejects.toThrow('zatwierdź markę');
    const b=harness();b.session.input.previous.ads={ads:[]} as any;await expect(runCopy(b.session,b.deps)).rejects.toThrow('pobierz reklamy');
    const c=harness();(c.session.input.previous as any).supplier=null;await expect(runCopy(c.session,c.deps)).rejects.toThrow('Najpierw znajdź produkt na AliExpress');
    const d=harness();(d.session.input.previous as any).supplier.selected_product.assets=[{id:'tiny'}];d.session.input.previous.supplier.selected_product.selected_image_asset_id='gif';await expect(runCopy(d.session,d.deps)).rejects.toThrow('Brak zdjęć wybranego produktu AliExpress');
  });
  it('polecenia: analiza z marką i faktami, grafika z rolami obrazów, ocena z dokładnymi tekstami', () => {
    const a=CopyAnalysis.parse(analysis());
    const p=promptAnalizy({product:{name:'Prysznic',problem:'brud'},brand:{name:'Lumo',palette:{primary:'#111111'}},facts:{pains:['ucieka']},ad:{id:2,title:'Your dog',text:'Best'},photos:2});
    expect(p).toContain('PRAWIE 1:1');expect(p).toContain('Nazwa: Lumo');expect(p).toContain('primary #111111');expect(p).toContain('"ucieka"');expect(p).toContain('Your dog — Best');expect(p).toContain('NIC o czasie wysyłki');
    const r=renderPrompt(a,{photos:2,logo:true});
    expect(r).toContain('Reference images 2–3: OUR product');expect(r).toContain('Reference image 4: OUR brand logo');expect(r).toContain('"Twój pies Ci podziękuje" (góra)');
    expect(renderPrompt(a,{photos:1,logo:false})).toContain('do not invent a logo');
    expect(reviewQuestion(a,{name:'Lumo'})).toContain('„Twój pies Ci podziękuje”');
    expect(formatOf({id:1,format:'9:16'})).toBe('9:16');expect(formatOf({id:1,format:'3:7'})).toBe('4:5');
    expect(COPY_LIMIT).toBe(10);
    expect(uporzadkujTekstReklamy('Darmowa wysyłka. Paczka jutro u Ciebie! Kup — teraz')).toBe('Darmowa wysyłka. Kup - teraz');
  });
});

it('accepts descriptive text roles longer than the old 80-character limit without dropping a complete analysis',()=>{const value=analysis();value.nasza_wersja.teksty_na_grafice[0].rola='Rzeczowy opis kategorii produktu zamiast ogólnego hasła o wyprzedaży, którego nie da się potwierdzić.';expect(CopyAnalysis.safeParse(value).success).toBe(true);});

it('uses only the selected supplier SKU when it differs from the competitor, with no fallback to competitor parts',async()=>{const h=harness();(h.session.input.previous as any).supplier={selected_product:{ready:true,original_is_different_product:true,selected_image_asset_id:'s2',assets:[{id:'s1',metadata:{other_variant_only:true}}]}};expect(await productPhotos(h.session,h.deps)).toEqual(['s2']);(h.session.input.previous as any).supplier.selected_product.selected_image_asset_id='missing';expect(await productPhotos(h.session,h.deps)).toEqual([]);});


it('keeps the definitive SKU in render, correction and both reviews even when analysis selects only a gallery photo',async()=>{
  const h=harness({analyses:{'2':analysis({zdjecia_produktu:[3]})}});
  (h.session.input.previous as any).supplier={selected_product:{ready:true,selected_image_asset_id:'s2',assets:[{id:'s1'}]}};
  h.session.input.previous.ads.ads=h.session.input.previous.ads.ads.filter(ad=>ad.id===2);
  await runCopy(h.session,h.deps);
  const [render,fix]=h.tools.filter(t=>t.tool==='generate_image');
  expect(render.args.reference_asset_ids).toEqual(['ad1img','s2','s1','logo']);
  expect(render.args.prompt).toContain('definitive selected SKU');
  expect(render.args.prompt).toContain('Preserve genuine factory printing');
  expect(fix.args.reference_asset_ids).toEqual(['gen1','s2','logo']);
  expect(fix.args.prompt).toContain('including supplier marks');
  const reviews=h.tools.filter(t=>t.tool==='inspect_media');
  expect(reviews.map(r=>r.args.asset_ids)).toEqual([['gen1','s2','s1','ad1img'],['gen2','s2','s1','ad1img']]);
  expect(reviews[0].args.question).toContain('definitywne zdjęcie wybranego SKU');
  expect(h.finished.creatives[0].product_reference_ids).toEqual(['s2','s1']);
});

it('does not render a selected SKU from auxiliary gallery photos when its definitive photo is missing',async()=>{
 const h=harness();
 (h.session.input.previous as any).supplier={selected_product:{ready:true,selected_image_asset_id:'missing',assets:[{id:'s1'}]}};
 h.session.input.previous.ads.ads=h.session.input.previous.ads.ads.filter(ad=>ad.id===2);
 await runCopy(h.session,h.deps);
 expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(0);
 expect(h.finished.missing_requirements.join(' ')).toContain('Brak definitywnego zdjęcia');
});


it('exposes completed copies while the next ad is still producing without completing the stage early',async()=>{
 const h=harness({reviews:[true,true]});const snapshots:any[]=[];
 h.deps.saveResultCheckpoint=async(_s,r)=>{snapshots.push(structuredClone(r));};
 const original=h.deps.toolCall;let observed=false;
 h.deps.toolCall=async(s,tool,args)=>{
  if(tool==='generate_image'&&!observed){
   observed=true;
   expect(h.finished).toBeNull();
   expect(h.session.status).toBe('running');
   expect(snapshots[0]).toMatchObject({creative_flow:'copy_v1',creatives:[{source_ad_id:1,asset_id:'video-copy'}]});
  }
  return original(s,tool,args);
 };
 await runCopy(h.session,h.deps);
 expect(observed).toBe(true);
 expect(snapshots.at(-1).creatives).toHaveLength(3);
 expect(h.finished.creatives).toHaveLength(3);
});

it('sends the entire AliExpress gallery to video, including labelled other variants, and replaces only the requested ad',async()=>{
 const h=harness();const ids=Array.from({length:17},(_,i)=>`ali-${i}`);
 (h.session.input.previous as any).supplier={selected_product:{ready:true,selected_image_asset_id:ids[0],assets:ids.map((id,i)=>({id,metadata:{other_variant_only:i===16}}))}};
 h.deps.assetInfo=async(id)=>ids.includes(id)?{id,mime_type:'image/webp',size_bytes:50000,metadata:{other_variant_only:id===ids[16]}} as any:{id,mime_type:id==='vid'?'video/mp4':'image/png',size_bytes:50000,metadata:{}} as any;
 (h.session.input.options as any).copy_ad_ids=['1'];
 (h.session.input.previous as any).creatives={creatives:[{source_ad_id:2,asset_id:'keep-image'},{source_ad_id:1,asset_id:'old-video'}]};
 const snapshots:any[]=[];h.deps.saveResultCheckpoint=async(_s,r)=>{snapshots.push(structuredClone(r));};
 expect(await productPhotos(h.session,h.deps,true)).toEqual(ids);
 expect(await productPhotos(h.session,h.deps)).toHaveLength(16);
 await runCopy(h.session,h.deps);
 expect(vi.mocked(runVideoCopy).mock.calls.at(-1)?.[4]).toEqual(ids);
 expect(snapshots[0].creatives).toEqual([{source_ad_id:2,asset_id:'keep-image'}]);
 expect(h.finished.creatives.map((x:any)=>x.asset_id)).toEqual(['keep-image','video-copy']);
 expect(h.tools.filter(x=>x.tool==='generate_image')).toHaveLength(0);
});

describe('notFit: „reklama pokazuje inny produkt” to pominięcie, nie błąd (ręcznik)', () => {
  const analiza = { co_sie_dzieje: 'Zawieszki dla psa', uklad: 'kolaż' };
  it('niepełne dane z pasuje=false → pominięcie z powodem', () => {
    const v = notFit({ dane: { pasuje: false, powod: 'Reklama pokazuje zawieszki, a nasz produkt to ręcznik.', analiza, nasza_wersja: { image_prompt: '' } } });
    expect(v).toMatchObject({ pasuje: false, powod: 'Reklama pokazuje zawieszki, a nasz produkt to ręcznik.', analiza });
  });
  it('odpowiedź odrzucona przez środowisko (brak zdjecia_produktu) z pasuje=false → też pominięcie', () => {
    expect(notFit({ blad: 'Odpowiedź agenta nie zawiera poprawnych danych', odpowiedz: JSON.stringify({ pasuje: false, powod: 'Inny produkt', analiza }) })).toMatchObject({ pasuje: false, powod: 'Inny produkt' });
  });
  it('pasuje=true albo brak werdyktu → zostaje błędem', () => {
    expect(notFit({ dane: { pasuje: true, analiza } })).toBeNull();
    expect(notFit({ odpowiedz: 'nie-json' })).toBeNull();
    expect(notFit(undefined)).toBeNull();
  });
});
