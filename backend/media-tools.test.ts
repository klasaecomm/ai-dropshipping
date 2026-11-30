import {describe,it,expect,vi,afterEach,beforeEach} from 'vitest';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const {reviewQuery}=vi.hoisted(()=>({reviewQuery:vi.fn()}));
vi.mock('./db',()=>({baza:()=>({query:reviewQuery})}));
const ownId='00000000-0000-4000-8000-000000000001',sourceId='00000000-0000-4000-8000-000000000002',reviewId='00000000-0000-4000-8000-000000000003';
const approved={product_match:true,publication_ready:true,publication_issues:[]};
beforeEach(()=>reviewQuery.mockReset().mockResolvedValue({rows:[{result:{result:approved,observed:[{asset_id:ownId},{asset_id:sourceId}]}}]}));
const subtitlesAvailable=(await exec('ffmpeg',['-hide_banner','-filters'])).stdout.includes(' subtitles ');
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
import {executeMediaTool,preflightMediaProductAssets,modelObrazu,CREATIVE_DIRECTION,VISUAL_REVIEW_VERSION,SOURCE_COMPARISON_VERSION} from './media-tools';
import * as fleetErrors from './flota-blad';
import * as fleet from './fleet';
import {BRAK_SRODOWISKA} from './fleet';
import {queryResponse} from './test-fixtures/srodowisko';
import type {ToolContext} from './types';
import {controlQuestion,autoFixText} from './own/prompts';
import * as provider from './image-provider';
import {TRANSLATION_DIRECTION} from './media-tools';
import {translationImagePrompt} from './own/translate';
import {jezyk} from './market-language';
import {marketProfile,snapshotMarket} from '../shared/markets';
const ctx={getAsset:async()=>({kind:'source',mime_type:'image/png',size_bytes:100}),saveAsset:async()=>{throw Error('should not save')},checkpoint:async()=>{}} as unknown as ToolContext;
describe('prawa i wiarygodność multimediów',()=>{
 it.each([
  [409,'AI chwilowo nie przyjmuje zleceń (Środowisko wykonawcze HTTP 503). Nic nie zlecono ani nie naliczono.','AI chwilowo nie przyjmuje zleceń'],
  [409,'AI chwilowo nie przyjmuje zleceń (overloaded). Nic nie zlecono ani nie naliczono.','AI chwilowo nie przyjmuje zleceń'],
  [424,'Model odrzucił pytanie: bad image','Model odrzucił pytanie'],
  [401,BRAK_SRODOWISKA,'Brak konfiguracji środowiska wykonawczego'],
 ])('ocena: wynik zapytania środowiska jest zawsze znany (HTTP %s)',async(status,blad,text)=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ai-refused-review-'));
  const retry=vi.spyOn(fleetErrors,'poPrzeciazeniu').mockImplementation(send=>send());
  const ask=vi.spyOn(fleet,'pytanieHttp').mockResolvedValue({ok:false,status,blad,data:{blad}});
  try{
   const file=path.join(dir,'frame.png');await exec('ffmpeg',['-y','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',file]);
   vi.stubEnv('FLEET_VISION_ENABLED','true');vi.stubGlobal('fetch',vi.fn());
   const context={sessionId:'s1',productId:'p1',getAsset:async(id:string)=>({id,kind:'generated',mime_type:'image/png',absolutePath:file,metadata:{purpose:'logo'}})} as unknown as ToolContext;
   const error=await executeMediaTool('inspect_media',{asset_ids:[ownId],target_asset_ids:[ownId],question:'Oceń czytelność zapisanego logo.'},context).catch(e=>e);
   expect(error).toBeInstanceOf(Error);expect(error.known).toBe(true);expect(error.message).toContain(text);
   expect(ask).toHaveBeenCalledTimes(1);expect(fetch).not.toHaveBeenCalled();
  }finally{retry.mockRestore();ask.mockRestore();await rm(dir,{recursive:true,force:true});}
 });
 it('porównuje zdjęcia źródła i SKU bez akceptacji publikacji',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ai-source-review-'));
  try{
   const file=path.join(dir,'source.png');await exec('ffmpeg',['-y','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',file]);
   vi.stubEnv('FLEET_VISION_ENABLED','true');vi.stubEnv('SRODOWISKO_URL','http://fleet.test');vi.stubEnv('SRODOWISKO_API_KEY','test');
   vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);expect(body.prompt).toContain('PORÓWNANIE ŹRÓDEŁ PRODUKTU');expect(body.prompt).toContain(sourceId);expect(body.prompt).toContain(reviewId);expect(body.images).toHaveLength(2);return queryResponse({observations:['Ta sama konstrukcja.'],product_match:true,same_use_case:true,publication_ready:true,publication_issues:[],discrepancies:[],presentation:'Zgodny widoczny wariant.',limitations:['Nie widać wnętrza.']});}));
   const context={sessionId:'s1',productId:'p1',getAsset:async(id:string)=>({id,kind:'source',mime_type:'image/png',absolutePath:file})} as unknown as ToolContext;
   const args={source_asset_id:sourceId,candidate_asset_id:reviewId,question:'Porównaj konstrukcję konkretnego SKU z produktem.'};
   await preflightMediaProductAssets('compare_source_media',args,context);
   const result=await executeMediaTool('compare_source_media',args,context);
   expect(result.result.product_match).toBe(true);expect(result.result.publication_ready).toBe(false);expect(result.result.publication_issues).not.toEqual([]);expect(result.assessment_asset_ids).toEqual([]);expect(result.source_comparison_asset_ids).toEqual([sourceId,reviewId]);expect(result.review_version).toBe(SOURCE_COMPARISON_VERSION);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
 it('odrzuca porównanie jednego pliku lub generated przed rezerwacją',async()=>{
  vi.stubGlobal('fetch',vi.fn());
  const context={getAsset:async(id:string)=>({id,kind:id===ownId?'generated':'source',mime_type:'image/png'})} as unknown as ToolContext;
  await expect(preflightMediaProductAssets('compare_source_media',{source_asset_id:sourceId,candidate_asset_id:sourceId,question:'Porównaj oba produkty.'},context)).rejects.toThrow('dwóch różnych');
  await expect(preflightMediaProductAssets('compare_source_media',{source_asset_id:sourceId,candidate_asset_id:ownId,question:'Porównaj oba produkty.'},context)).rejects.toThrow('źródłowe');
  expect(fetch).not.toHaveBeenCalled();
 });
 it('ocenia tekst i obietnice osobno od geometrii, z zapisaną nazwą marki i wymaganym schematem publikacji',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ai-review-test-'));
  try{
   const file=path.join(dir,'frame.png');await exec('ffmpeg',['-y','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',file]);
   vi.stubEnv('FLEET_VISION_ENABLED','true');vi.stubEnv('SRODOWISKO_URL','http://fleet.test');vi.stubEnv('SRODOWISKO_API_KEY','test');
   reviewQuery.mockResolvedValue({rows:[{input:{previous:{brand:{name:'Słoikuś'},supplier:{suppliers:[]}}}}]});
   vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);expect(body.model).toBe('gpt-6.1-sol');expect(body.effort).toBe('medium');expect(body.schema.required).toEqual(expect.arrayContaining(['publication_ready','publication_issues']));expect(body.prompt).toContain('Słoikuś');expect(body.prompt).toContain('sam slogan');expect(body.images).toHaveLength(2);return queryResponse({observations:['Otwieracz ma prawidłową konstrukcję.'],product_match:true,publication_ready:true,publication_issues:['Nagłówek Słoikoś zamiast Słoikuś.','Niepotwierdzone łatwe otwieranie.'],discrepancies:[],presentation:'Wymaga poprawki napisu.',limitations:[]});}));
   const context={sessionId:'s1',productId:'p1',getAsset:async(id:string)=>({id,kind:id===sourceId?'source':'generated',mime_type:'image/png',absolutePath:file})} as unknown as ToolContext;
   const question=controlQuestion(['Światło pada tam, gdzie piszesz.','Składane ramię mieści się w szufladzie.','Zobacz lampkę Lumo'],
    'Placed horizontally on a bed beneath the neck while the user lies down. The neck rests across the raised bolster, with the head extending beyond it onto the adjacent sleeping surface or a separate pillow. It is not held during use. No power supply, cables, hoses, or external connections are required.',
    'One elongated, softly stuffed bolster pillow with a light blue-gray cotton cover and buckwheat-husk filling. The body has broad, thicker ends, rounded triangular end profiles, and a gently narrowed, concave middle. The fabric has closely spaced lengthwise stripes in ivory, pale blue-gray, muted yellow, and reddish brown, including tiny repeating geometric motifs. Stitched seams outline the ends; small fabric corners project slightly. No visible printed words, transparent components, or black parts. Only one pillow is supplied, not a two-pillow set.');
   expect(question.length).toBeGreaterThan(3000);
   const args={asset_ids:[sourceId,ownId],question};await preflightMediaProductAssets('inspect_media',args,context);
   const result=await executeMediaTool('inspect_media',args,context);
   expect(JSON.parse((fetch as any).mock.calls[0][1].body).prompt).toContain(question);
   const getAsset=vi.fn(context.getAsset);
   await expect(preflightMediaProductAssets('inspect_media',{...args,question:'x'.repeat(8001)},{...context,getAsset})).rejects.toThrow('Podaj prawidłowe');expect(getAsset).not.toHaveBeenCalled();
   expect(result.result.product_match).toBe(true);expect(result.result.publication_ready).toBe(false);expect(result.result.publication_issues).toHaveLength(2);expect(result.review_version).toBe(VISUAL_REVIEW_VERSION);expect(result.assessment_asset_ids).toEqual([ownId]);expect(fetch).toHaveBeenCalledTimes(1);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
 it.each([0,0.5,1])('composites alpha=%s before sending the actual JPEG pixels to visual review',async(alpha)=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ai-alpha-review-'));
  try{
   const file=path.join(dir,'logo.png');await exec('ffmpeg',['-y','-f','lavfi','-i',`color=c=0x214E45:s=64x64,format=rgba,colorchannelmixer=aa=${alpha}`,'-frames:v','1',file]);
   vi.stubEnv('FLEET_VISION_ENABLED','true');vi.stubEnv('SRODOWISKO_URL','http://fleet.test');vi.stubEnv('SRODOWISKO_API_KEY','test');
   vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{
    const body=JSON.parse(init.body);expect(body.prompt).toContain('Tło dodane pod przezroczystością');
    const jpeg=path.join(dir,'sent.jpg');await writeFile(jpeg,Buffer.from(body.images[0].url.split(',')[1],'base64'));
    const decoded=await exec('ffmpeg',['-v','error','-i',jpeg,'-frames:v','1','-vf','scale=64:64','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer',maxBuffer:1000000});
    const pixel=decoded.stdout.subarray((32*64+32)*3,(32*64+32)*3+3);
    const expected=[33,78,69].map((channel,index)=>Math.round(channel*alpha+[250,247,240][index]*(1-alpha)));
    expected.forEach((value,index)=>expect(Math.abs(pixel[index]-value)).toBeLessThan(6));
    return queryResponse({observations:['Logo na jasnym tle podglądu.'],product_match:true,publication_ready:true,publication_issues:[],discrepancies:[],presentation:'Gotowe.',limitations:[]});
   }));
   const context={sessionId:'s1',productId:'p1',getAsset:async(id:string)=>({id,kind:'generated',mime_type:'image/png',absolutePath:file,metadata:{purpose:'logo'}})} as unknown as ToolContext;
   const result=await executeMediaTool('inspect_media',{asset_ids:[ownId],target_asset_ids:[ownId],question:'Oceń czytelność zapisanego logo.'},context);
   expect(result.observed[0].alpha_preview_background).toBe('#FAF7F0');expect(result.review_version).toBe(VISUAL_REVIEW_VERSION);expect(fetch).toHaveBeenCalledTimes(1);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
 // Trzy kadry nie mogą pokazać trzech różnych egzemplarzy: produkt rysuje Sunburst, każde wystąpienie to ten sam egzemplarz.
 it('kreacje i zdjęcia produktu rysuje Sunburst, logo i grafiki Flare; każde wystąpienie produktu jest sprawdzane',()=>{
  expect(['creative','product','logo','graphic',undefined].map(modelObrazu)).toEqual(['gpt-image-2.5-sunburst','gpt-image-2.5-sunburst','gpt-image-2.5-flare','gpt-image-2.5-flare','gpt-image-2.5-flare']);
  expect(CREATIVE_DIRECTION).toContain('every appearance is the same physical unit');
  expect(controlQuestion(['Sucho w 2 godziny'])).toMatch(/KAŻDE wystąpienie osobno[\s\S]*product_match=false/);
  expect(autoFixText(['Trzy różne suszarki'],[])).toContain('każde wystąpienie identyczne');
 });
 it('zdjęcie produktu wymaga prawdziwej referencji',async()=>{
  await expect(executeMediaTool('generate_image',{prompt:'Original image of this actual product',name:'produkt',purpose:'product'},ctx)).rejects.toThrow('rzeczywistej referencji');
 });
 it('nie montuje cudzych materiałów w reklamę',async()=>{
  await expect(executeMediaTool('compose_video',{name:'film',scenes:[{asset_id:'00000000-0000-4000-8000-000000000001',duration:3}]},ctx)).rejects.toThrow('naszych wygenerowanych');
 });
 it.each([
  ['compose_video',false],['compose_video',null],
 ])('blokuje %s przy odrzuconym lub nieocenionym wejściu (%s) przed generatorem',async(tool,match)=>{
  const fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock);const saveAsset=vi.fn();
  const context={productId:'p1',getAsset:async()=>({id:ownId,name:'produkt.png',kind:'generated',mime_type:'image/png',metadata:match===null?{}:{visual_review:{product_match:match,call_id:reviewId}}}),saveAsset} as unknown as ToolContext;
  await expect(executeMediaTool(tool as string,{name:'film',prompt:'Animate our actual product carefully',image_asset_id:ownId,scenes:[{asset_id:ownId,duration:3}]},context)).rejects.toThrow(match===false?'odrzuciła zgodność':'brak pozytywnej');
  expect(fetchMock).not.toHaveBeenCalled();expect(saveAsset).not.toHaveBeenCalled();expect(reviewQuery).not.toHaveBeenCalled();
 });
 it.each(['compose_video'])('blokuje %s przy poprawnej geometrii i niepotwierdzonej gotowości publikacji',async(tool)=>{
  vi.stubGlobal('fetch',vi.fn());const saveAsset=vi.fn();
  for(const review of [{product_match:true,publication_ready:false,publication_issues:['Błędna nazwa marki']},{product_match:true}]){
   const context={productId:'p1',getAsset:async()=>({id:ownId,name:'produkt.png',kind:'generated',mime_type:'image/png',metadata:{visual_review:{...review,call_id:reviewId}}}),saveAsset} as unknown as ToolContext;
   await expect(executeMediaTool(tool,{name:'film',prompt:'Animate our actual product carefully',image_asset_id:ownId,scenes:[{asset_id:ownId,duration:3}]},context)).rejects.toThrow('publikacji');
  }
  expect(fetch).not.toHaveBeenCalled();expect(saveAsset).not.toHaveBeenCalled();
 });
 it('nie zamienia brakującego ElevenLabs4 na inny głos',async()=>{
  delete process.env.ELEVENLABS_API_KEY;
  const r=await executeMediaTool('voice_capabilities',{},ctx);expect(r.available).toBe(false);
 });
});

describe('rzeczywiste pliki i niepewne koszty generatorów',()=>{
 it('bez środowiska wykonawczego generowanie obrazu jest jawną blokadą, bez zapasowego CLIProxy i bez płatnej próby',async()=>{
  vi.stubEnv('SRODOWISKO_URL','');vi.stubEnv('CLIPROXY_BASE_URL','http://proxy.test/v1');vi.stubEnv('CLIPROXY_API_KEY','test');vi.stubGlobal('fetch',vi.fn());
  const error=await executeMediaTool('generate_image',{prompt:'Create an original minimal logo',name:'logo',purpose:'logo'},ctx).catch(e=>e);
  expect(error.known).toBe(true);expect(error.message).toContain('środowiska wykonawczego');expect(fetch).not.toHaveBeenCalled();
 });
 it('montuje krótszy klip do zadanej długości i poprawnego formatu',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ai-media-test-'));
  try{
   const source=path.join(dir,'source.mp4');await exec('ffmpeg',['-y','-f','lavfi','-i','color=c=blue:s=160x90:r=25','-t','1','-c:v','libx264','-pix_fmt','yuv420p',source]);
   const saved:any[]=[];const context={productId:'p1',getAsset:async(id:string)=>id===sourceId?{id,kind:'source',mime_type:'image/png',metadata:{}}:{id:ownId,name:'film',kind:'generated',mime_type:'video/mp4',absolutePath:source,metadata:{reference_asset_ids:[sourceId],visual_review:{...approved,call_id:reviewId}}},saveAsset:async(input:any)=>{const asset={...input,id:String(saved.length),metadata:input.metadata};saved.push(asset);return asset;}} as unknown as ToolContext;
   const result=await executeMediaTool('compose_video',{name:'próba',scenes:[{asset_id:'00000000-0000-4000-8000-000000000001',duration:3,caption:subtitlesAvailable?'Łatwe otwieranie słoików':''}],aspect_ratio:'9:16'},context);
   expect(result.assets).toHaveLength(subtitlesAvailable?2:1);expect(saved[0].metadata.width).toBe(720);expect(saved[0].metadata.height).toBe(1280);expect(saved[0].metadata.duration_seconds).toBeCloseTo(3,1);if(subtitlesAvailable){expect(saved[1].bytes).toContain('00:00:03,000');expect(saved[1].bytes.replace(/\n/g,' ')).toContain('Łatwe otwieranie słoików');}
   await writeFile(path.join(dir,'result.mp4'),saved[0].bytes);const probe=await exec('ffprobe',['-v','error','-show_entries','format=duration','-of','json',path.join(dir,'result.mp4')]);expect(Number(JSON.parse(probe.stdout).format.duration)).toBeCloseTo(3,1);
  }finally{await rm(dir,{recursive:true,force:true});}
 },20000);

 // Tłumaczenie 1:1 przez GPT Image, bez programowej podmiany tekstu. Napisy przerabia generator na gotowym obrazie; reszta obrazu ma zostać — bez karty budowy i dokładanych referencji.
 it('tłumaczenie 1:1: Sunburst, gotowa kreacja jako jedyna referencja, polecenie z oboma językami bez lokalizacji i bez karty budowy',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ai-translation-'));
  try{
   const file=path.join(dir,'source.png');await exec('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=pink:s=64x80','-frames:v','1',file]);
   const png=await (await import('node:fs/promises')).readFile(file);
   const spy=vi.spyOn(provider,'generateProviderImage').mockResolvedValue({bytes:png,mimeType:'image/png',model:provider.PRODUCT_IMAGE_MODEL,usage:null});
   const saved:any[]=[];
   const context={productId:'p1',market:snapshotMarket('de-DE','explicit'),getAsset:async(id:string)=>({id,kind:'generated',mime_type:'image/png',size_bytes:png.length,absolutePath:file,metadata:{}}),
    saveAsset:async(a:any)=>{saved.push(a);return {id:ownId,...a};}} as unknown as ToolContext;
   const prompt=translationImagePrompt({aspect:'4:5',pairs:[{source:'Zimno po kąpieli?',target:'Kalt nach dem Baden?'}],src:jezyk(marketProfile('pl-PL')),tgt:jezyk(marketProfile('de-DE'))});
   const r=await executeMediaTool('generate_image',{prompt,name:'kreacja-1-tlumaczenie',reference_asset_ids:[sourceId],aspect_ratio:'4:5',purpose:'translation'},context);
   const [sent,aspect,refs,model]=spy.mock.calls[0];
   expect([aspect,refs.length,model,modelObrazu('translation')]).toEqual(['4:5',1,provider.PRODUCT_IMAGE_MODEL,provider.PRODUCT_IMAGE_MODEL]);
   expect(sent.startsWith(TRANSLATION_DIRECTION)).toBe(true);
   expect(sent).toContain('"Zimno po kąpieli?" → "Kalt nach dem Baden?"');expect(sent).toContain('No Polish words may remain.');
   expect(sent).not.toContain(CREATIVE_DIRECTION.slice(0,60));
   expect(saved[0].metadata).toMatchObject({purpose:'translation',reference_asset_ids:[sourceId],needs_product_review:true});
   expect(saved[0].metadata.product_anatomy).toBeUndefined();
   expect(r.review_required).toBe(true);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
});
