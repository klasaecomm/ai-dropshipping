// Tłumaczenie 1:1 kreacji własnej (przez GPT Image, bez programowej podmiany tekstu) na prawdziwym PostgreSQL, z atrapą modelu obrazów, oceny i zapytań: tekst tłumaczy
// model językowy z gotowego obrazu, obraz przerabia generator (purpose translation, jedyna referencja — oryginał), kontrola sprawdza
// napisy, resztki polskiego i wierność oryginałowi; jedna poprawka; wynik to kreacja kraju z source_creative_id. Bez płatnych wywołań.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from '../db';
import {createStage,getSession,validateResult} from '../workflow';
import {researchProductBasis} from '../research-source';
import {KnownToolError} from '../types';
import {ocenPorazke} from '../auto-recovery';
import {ownStore} from './store';
import {runOwnTranslate,translationControlQuestion} from './translate';
import {fillMarketOwn,fillProduct} from '../product-market-fill';
import {TRANSLATION_CHECK,retryStrictFidelityTranslations,translationItems} from '../own-translations';
import {jezyk} from '../market-language';
import {marketProfile} from '../markets';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000f1';
const searchId='00000000-0000-4000-8000-0000000000f2';
const selected={ready:true,product_id:'1005009000007',sku_id:'12000000007',assets:[],variant:{label:'Różowy'},details:{title:'Robe',properties:[],descriptionHtml:'<p>Robe</p>'}};
const TEXTS={texts:[{source:'Zimno po kąpieli?',target:'Kalt nach dem Baden?'},{source:'Szlafrok na chłodne wieczory',target:'Der Bademantel für kühle Abende'}],
 headline:'Kalt nach dem Baden?',primary_text:'Warm eingehüllt vom ersten Moment.',hook:'',cta:'',meta:[{hook:'Haken DE',tekst:'Text DE'}]};

describe.skipIf(!enabled)('tłumaczenie 1:1 kreacji własnej',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 const clean=()=>baza().query('TRUNCATE market_favorite_marks,product_market_fill,product_markets,own_product_facts,own_creatives,own_concepts,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
 afterAll(async()=>{await clean();await closeDb();});
 async function session(stage:string,options:any,result:any,market:string|null=null){
  const request_id=randomUUID();
  return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now(),$6) RETURNING id",
   [request_id,productId,stage,{options:{request_id,...options}},result,market])).rows[0].id as string;
 }
 const asset=async(sessionId:string,name='k.png')=>(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated',$3,'image/png',1,$4,'k') RETURNING id",[productId,sessionId,name,randomUUID()])).rows[0].id as string;
 /** Ulubiona „Własna” rynku głównego: obraz z napisami i tekstem do Meta. */
 async function source(o:{favorite?:boolean;market?:string}={}){
  const s=await session('own',{own:{job:'concepts',source:'research',count:1}},{summary:'pl'},o.market??'pl-PL');
  const a=await asset(s);
  const c=await ownStore.addConcept(productId,s,{source:'research',angle:'Zimno po kąpieli',slogan:'Zimno po kąpieli?',visible_text:['Zimno po kąpieli?','Szlafrok na chłodne wieczory'],
   copy_pl:{headline:'Zimno po kąpieli?',primary_text:'Ciepło od pierwszej chwili.',story_lines:['Zimno po kąpieli?','Szlafrok na chłodne wieczory']},image_prompt:'Woman in a pink robe',aspect:'4:5',
   editorial:{generation_method:'copy-then-art-v5',angle_grupa:{nazwa:'Zimno po kąpieli'}}} as any);
  const k=await ownStore.addCreative(productId,c.id);
  await baza().query("UPDATE own_creatives SET status='done',asset_id=$2,ulubiona=$3,meta_text=$4 WHERE id=$1",[k.id,a,o.favorite??true,{propozycje:[{chwyt:'pytanie',hook:'Hak PL',tekst:'Tekst PL',dlaczego:'d'}]}]);
  return {id:k.id as string,asset:a,numer:k.numer as number};
 }
 let photo='';
 beforeEach(async()=>{
  await clean();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Szlafrok','s','s','example.com/t','https://example.com/t','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  await session('ads',{},{ads:[{id:'a1',source:'gethookd',media_asset_ids:[]}]});
  await session('store',{},{summary:'sklep'});
  const supplier=await session('supplier',{},{summary:'s',selected_product:selected});
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now())",
   [randomUUID(),productId,{previous:{supplier:{selected_product:selected}}},{summary:'r',product_basis:researchProductBasis(selected)}]);
  await session('brand',{},{summary:'b',brand_flow:'research_v2',name:'Kapturia',approval:{status:'approved',auto_copy:true}});
  photo=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'source','sku.png','image/png',1,$3,'k') RETURNING id",[productId,supplier,randomUUID()])).rows[0].id;
  await baza().query("INSERT INTO own_product_facts(product_id,photo_asset_id,wyglad,uzycie) VALUES($1,$2,'Różowy szlafrok z kapturem','Zakładany po kąpieli')",[productId,photo]);
 });

 type Review={ready:boolean;issues?:string[]};
 /** Atrapy: zapytanie modelu (teksty), generator obrazów (nowy plik) i ocena obrazu (kolejne werdykty); zapisuje wywołania. */
 function harness(o:{reviews?:Review[];image?:(n:number)=>Error|null;onAsk?:()=>Promise<void>}={}){
  const calls:{tool:string;args:any}[]=[],asks:any[]=[];let result:any=null,images=0,reviews=0;
  const d:any={reserve:async()=>({id:randomUUID(),cached:false}),complete:async()=>{},failCall:async()=>{},settleFailed:async()=>{},discard:async()=>{},checkpoint:async()=>{},
   getSession:async()=>({status:'running'}),finishResult:async(_s:any,r:any)=>{result=r;},progress:async()=>{},shuttingDown:()=>false,sleep:async()=>{},
   imagePreview:async()=>'data:image/jpeg;base64,AA',assetInfo:async(id:string)=>({id,mime_type:'image/png',size_bytes:1,kind:'generated',name:'k',metadata:{}}),
   readAssetText:async()=>'',saveDocument:async()=>({id:randomUUID()}),store:ownStore,
   fleet:{pytanie:async(t:any)=>{asks.push(t);await o.onAsk?.();return {dane:TEXTS,odpowiedz:null,przebieg:'q',sesja:'q',kosztUsd:null};}},
   toolCall:async(s:any,tool:string,args:any)=>{
    calls.push({tool,args});
    if(tool==='generate_image'){const e=o.image?.(images++);if(e)throw e;return {assets:[{id:await asset(s.id,`${args.name}.png`)}]};}
    if(tool==='inspect_media'){const v=o.reviews?.[reviews++]??{ready:true};return {result:{publication_ready:v.ready,product_match:true,publication_issues:v.issues??[]}};}
    throw new Error(`nieoczekiwane narzędzie ${tool}`);
   }};
  return {d,calls,asks,result:()=>result};
 }
 const start=async(ids:string[],market='de-DE')=>getSession((await createStage(productId,'own',{request_id:randomUUID(),market_id:market,own:{job:'translate',source_ids:ids}})).id);
 const translationOf=async(id:string,market='de-DE')=>(await baza().query("SELECT oc.*,c.copy_pl,c.visible_text,c.slogan,c.editorial,c.market_id AS concept_market FROM own_creatives oc JOIN own_concepts c ON c.id=oc.concept_id WHERE oc.source_creative_id=$1 AND oc.market_id=$2",[id,market])).rows[0];

 it('zlecenie: jawny kraj, bez rozdziału i bez wymogu aktualnego researchu; tylko gotowe obrazy jednego innego rynku',async()=>{
  const src=await source();
  const s=await start([src.id]);
  expect(s).toMatchObject({market_id:'de-DE',input:{market:{id:'de-DE',origin:'explicit'},options:{own:{job:'translate',source_ids:[src.id]},own_translate_policy:'own-translate-v1'}}});
  expect(s.input.options.own_flow).toBeUndefined();expect(s.input.options.agent_flow).toBeUndefined();
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[s.id]);
  await expect(createStage(productId,'own',{request_id:randomUUID(),own:{job:'translate',source_ids:[src.id]}})).rejects.toThrow('wymaga kraju');
  await expect(start([src.id],'pl-PL')).rejects.toThrow('już w języku rynku Polska');
  const de=await source({market:'de-DE'});
  await expect(start([src.id,de.id],'cs-CZ')).rejects.toThrow('z jednego rynku');
 });

 it('obraz przerabia GPT Image (tylko oryginał jako referencja), teksty tłumaczy model; kontrola z jedną poprawką; kreacja kraju z powiązaniem',async()=>{
  const src=await source();
  const s=await start([src.id]);
  const h=harness({reviews:[{ready:false,issues:['Został polski napis „Szlafrok na chłodne wieczory”.']},{ready:true}]});
  await runOwnTranslate(s,h.d);
  // Teksty: wierne tłumaczenie z gotowego obrazu, bez zasady transkreacji.
  expect(h.asks).toHaveLength(1);
  expect(h.asks[0].prompt).toContain('TŁUMACZENIE REKLAMY 1:1');expect(h.asks[0].prompt).toContain('po niemiecku (de-DE)');
  expect(h.asks[0].prompt).toContain('"Hak PL"');expect(h.asks[0].prompt).not.toContain('To transkreacja tej samej');
  expect(h.asks[0].images).toHaveLength(1);
  const [image,check,fix,check2]=h.calls;
  expect(h.calls.map(c=>c.tool)).toEqual(['generate_image','inspect_media','generate_image','inspect_media']);
  expect(image.args).toMatchObject({purpose:'translation',reference_asset_ids:[src.asset],aspect_ratio:'4:5'});
  expect(image.args.prompt).toContain('"Zimno po kąpieli?" → "Kalt nach dem Baden?"');
  expect(image.args.prompt).toContain('Keep everything else exactly as in reference image 1');expect(image.args.prompt).toContain('No Polish words may remain.');
  // Kontrola: przetłumaczony obraz, oryginał i zdjęcie produktu; napisy w języku kraju, resztki polskiego, wierność oryginałowi.
  const first=(await baza().query('SELECT id FROM app_assets WHERE name=$1',[`${image.args.name}.png`])).rows[0].id;
  expect(check.args.asset_ids).toEqual([first,src.asset,photo]);expect(check.args.target_asset_ids).toEqual([first]);
  expect(check.args.question).toContain('"Kalt nach dem Baden?"');expect(check.args.question).toContain('(7) RESZTKI JĘZYKA ORYGINAŁU: każdy napis albo słowo po polsku');
  expect(check.args.question).toContain('(6) WIERNOŚĆ ORYGINAŁOWI');expect(check.args.question).not.toContain('polskimi znakami');
  expect(check.args.question).toContain('WYŁĄCZNIE usterki z punktów 1–4 oraz 6–7.');
  expect(fix.args).toMatchObject({purpose:'translation',reference_asset_ids:[first,src.asset]});expect(fix.args.prompt).toContain('Został polski napis');
  const fixed=(await baza().query('SELECT id FROM app_assets WHERE name=$1',[`${fix.args.name}.png`])).rows[0].id;
  expect(check2.args.target_asset_ids).toEqual([fixed]);
  const t=await translationOf(src.id);
  // Serduszko oryginału przechodzi na gotowe tłumaczenie od razu (market-favorites: raz, z wpisem).
  expect((await baza().query('SELECT kind,source,from_asset_id,favorite FROM market_favorite_marks WHERE asset_id=$1',[t.id])).rows).toEqual([{kind:'own',source:'inherited',from_asset_id:src.id,favorite:true}]);
  expect(t).toMatchObject({status:'done',asset_id:fixed,market_id:'de-DE',concept_market:'de-DE',ulubiona:true,error:null,session_id:s.id,
   visible_text:['Kalt nach dem Baden?','Der Bademantel für kühle Abende'],slogan:'Kalt nach dem Baden?',copy_pl:{headline:'Kalt nach dem Baden?',primary_text:'Warm eingehüllt vom ersten Moment.',story_lines:['Kalt nach dem Baden?','Der Bademantel für kühle Abende']}});
  expect(t.meta_text.propozycje).toEqual([{chwyt:'pytanie',hook:'Haken DE',tekst:'Text DE',dlaczego:'d'}]);
  // W zakładce kraju wygląda jak zwykła „Własna”: ta sama metoda i grupa angle'a co oryginał.
  expect(t.editorial).toMatchObject({generation_method:'copy-then-art-v5',angle_grupa:{nazwa:'Zimno po kąpieli'},translation:{source_creative_id:src.id,source_market_id:'pl-PL',market_id:'de-DE'}});
  expect(t.versions.map((v:any)=>[v.asset_id,v.auto_fixed])).toEqual([[fixed,true]]);
  expect(h.result()).toMatchObject({summary:'Przetłumaczono 1/1 kreację na rynek Niemcy.',translated:1,incomplete:false,own_job:'translate'});
  expect(h.result().missing_requirements).toBeUndefined();
  // Wznowienie tej samej pracy: gotowe tłumaczenie nie powstaje drugi raz.
  await runOwnTranslate(s,h.d);
  expect(h.calls).toHaveLength(4);expect(h.asks).toHaveLength(1);
  // Oryginał rynku głównego bez zmian.
  expect((await ownStore.creative(src.id,productId))).toMatchObject({asset_id:src.asset,status:'done',ulubiona:true});
 });

 it('kontrola niezaliczona po poprawce: kreacja kraju z błędem i powodem (decyzja człowieka), praca bez automatycznego ponowienia',async()=>{
  const src=await source();
  const s=await start([src.id]);
  const h=harness({reviews:[{ready:false,issues:['Inny produkt niż na oryginale.']},{ready:false,issues:['Nadal inny produkt.']}]});
  await runOwnTranslate(s,h.d);
  const t=await translationOf(src.id);
  expect(t).toMatchObject({status:'error',error:'Tłumaczenie nie przeszło kontroli po poprawce: Nadal inny produkt.'});
  expect(h.result()).toMatchObject({translated:0,incomplete:true,missing_requirements:[`Kreacja ${src.numer}: tłumaczenie nie przeszło kontroli — powód przy kreacji kraju.`]});
  // Wynik częściowy z konkretnym powodem, bez automatycznego ponowienia (kontrola nie przejdzie sama).
  const checked=await validateResult(s,h.result());
  expect(checked.status).toBe('partial');
  expect(ocenPorazke({...s,status:'partial',result:checked.result,auto_retries:0,reserved_usd:0,step:0,max_steps:500},[],()=>false)).toMatchObject({klasa:'permanent'});
 });

 it('odnawialny błąd generatora: kreacja wraca do kolejki, praca kończy się częściowo z konkretnym powodem — auto-recovery wznawia ją sama',async()=>{
  const src=await source();
  const s=await start([src.id]);
  const h=harness({image:()=>new KnownToolError('Generator gpt-image-2.5-sunburst nie oddał obrazu: Selected model is at capacity')});
  await runOwnTranslate(s,h.d);
  expect(await translationOf(src.id)).toMatchObject({status:'queued',error:'Generator gpt-image-2.5-sunburst nie oddał obrazu: Selected model is at capacity'});
  const result=h.result();
  expect(result.missing_requirements).toEqual([`Kreacja ${src.numer} (tłumaczenie): Generator gpt-image-2.5-sunburst nie oddał obrazu: Selected model is at capacity`]);
  const checked=await validateResult(s,result);
  expect(checked.status).toBe('partial');
  expect(ocenPorazke({...s,status:'partial',result:checked.result,auto_retries:0,reserved_usd:0,budget_usd:s.budget_usd,step:0,max_steps:500},[],()=>false)).toMatchObject({klasa:'transient'});
  // Wznowienie: zapisane teksty zostają (bez drugiego zapytania), obraz powstaje.
  const again=harness();
  await runOwnTranslate(s,again.d);
  expect(again.asks).toHaveLength(0);
  expect(await translationOf(src.id)).toMatchObject({status:'done',error:null});
 });

 it('ulubione dodane w trakcie pracy dobiera ta sama praca; kreacja już nieulubiona jest pomijana',async()=>{
  const a=await source(),b=await source({favorite:false});
  let later:{id:string}|null=null;
  const s=await start([a.id,b.id]);
  const h=harness({onAsk:async()=>{later??=await source();}});
  await runOwnTranslate(s,h.d);
  expect(await translationOf(a.id)).toMatchObject({status:'done'});
  expect(await translationOf(b.id)).toBeUndefined();
  expect(await translationOf(later!.id)).toMatchObject({status:'done',session_id:s.id});
  expect(h.result()).toMatchObject({translated:2,count:3,warnings:[`Kreacja ${b.numer} nie jest już ulubiona — pominięta.`]});
 });

 // Reklamy
 // 1:1 różnią się tylko językiem, a drobny ozdobnik idący za tekstem innej długości to nie usterka. Tekst co do litery i resztki — bez zmian.
 it('kontrola wierności: usterką jest produkt, kadr i układ, brak lub dodatek, kolory i kroje — nie przesunięty ozdobnik',()=>{
  const q=translationControlQuestion({targets:['Lampe an?'],src:jezyk(marketProfile('pl-PL')),tgt:jezyk(marketProfile('de-DE')),photo:true});
  expect(q).toContain('Usterką jest WYŁĄCZNIE: (a) zmieniony produkt');
  for(const x of ['(b) zmieniony kadr albo układ głównych elementów','(c) brakujący albo dodany element','(d) zmienione kolory albo kroje pisma','NIE jest usterką drobne przesunięcie małego ozdobnika (gwiazdka',
   'z innej długości napisu po niemiecku','co do litery','(7) RESZTKI JĘZYKA ORYGINAŁU: każdy napis albo słowo po polsku'])expect(q).toContain(x);
  expect(q).not.toContain('przesunięty, dodany albo usunięty element');
  expect(q).toContain('"Lampe an?"');
 });

 it('tłumaczenie odrzucone przez dawną kontrolę tylko za ozdobnik: raz od nowa przy „Zrób Własne”, z serduszkiem; inne odrzucenia i ocena nową kontrolą — bez zmian',async()=>{
  await baza().query("INSERT INTO product_markets(product_id,market_id,auto_fill,added_at) VALUES($1,'pl-PL',false,now()-interval '20 days'),($1,'de-DE',true,now()-interval '1 day')",[productId]);
  const STAR='Punkt 6 — zmieniono położenie elementu dekoracyjnego: złota gwiazdka przy prawym końcu „Lampe an?” znajduje się bardziej na prawo niż odpowiadająca jej gwiazdka przy „kapturze?” w oryginale.';
  // Pierwsze prace kraju: trzy tłumaczenia niezaliczone po poprawce (po kolei — praca dobiera nieprzetłumaczone ulubione).
  const fail=async(issue:string)=>{
   const src=await source(),s=await start([src.id]);
   await runOwnTranslate(s,harness({reviews:[{ready:false,issues:[issue]},{ready:false,issues:[issue]}]}).d);
   await baza().query("UPDATE app_sessions SET status='partial',finished_at=now() WHERE id=$1",[s.id]);
   return src;
  };
  const star=await fail(STAR),product=await fail('Inny produkt niż na oryginale.'),fresh=await fail(STAR);
  // Werdykty sprzed tej zmiany nie miały wersji kontroli — oprócz „fresh”, ocenionej już nową kontrolą.
  const before=await translationOf(fresh.id);
  await baza().query("UPDATE own_creatives SET review=review-'kontrola' WHERE source_creative_id=ANY($1::uuid[])",[[star.id,product.id]]);
  const t0=await translationOf(star.id);
  expect(t0).toMatchObject({status:'error',ulubiona:false});expect(t0.error).toContain('złota gwiazdka');
  expect(before.review.kontrola).toBe(TRANSLATION_CHECK);
  // Krok workera „Własnych” nie zleca; „Zrób Własne” przy kraju zleca od nowa tylko tłumaczenie z ozdobnikiem.
  expect((await fillProduct(productId)).started).toEqual([]);
  expect(await translationOf(star.id)).toMatchObject({status:'error'});
  const r=await fillMarketOwn(productId,'de-DE');
  expect(r.started).toHaveLength(1);
  const work=(await baza().query("SELECT * FROM app_sessions WHERE product_id=$1 AND stage='own' AND market_id='de-DE' AND status='queued'",[productId])).rows;
  expect(work).toHaveLength(1);expect(work[0].input.options.own.source_ids).toEqual([star.id]);
  expect(await translationOf(star.id)).toMatchObject({status:'queued',error:null,session_id:null});
  expect(await translationOf(product.id)).toMatchObject({status:'error'});expect(await translationOf(fresh.id)).toMatchObject({status:'error'});
  const state=async(id:string)=>(await translationItems(productId,{main:'pl-PL',targets:['de-DE']})).items.find(i=>i.source.id===id)!.state;
  expect(await state(star.id)).toBe('working');
  // Idempotentnie: kolejny takt i kolejne wywołanie niczego nie ruszają.
  expect(await retryStrictFidelityTranslations(productId)).toEqual([]);
  expect((await fillProduct(productId)).started).toEqual([]);
  // Praca przechodzi nową kontrolą: gotowe tłumaczenie z serduszkiem oryginału, poprzedni obraz zostaje w wersjach.
  const again=harness({reviews:[{ready:true}]});
  await runOwnTranslate(await getSession(work[0].id),again.d);
  expect(again.asks).toHaveLength(0);
  const t=await translationOf(star.id);
  expect(t).toMatchObject({status:'done',ulubiona:true,error:null,review:{ready:true,kontrola:TRANSLATION_CHECK}});
  expect(t.versions.map((v:any)=>v.asset_id)).toContain(t0.asset_id);
  expect((await baza().query('SELECT source,favorite FROM market_favorite_marks WHERE asset_id=$1',[t.id])).rows).toEqual([{source:'inherited',favorite:true}]);
  // Gdyby nowa kontrola też odrzuciła — werdykt ma wersję kontroli, więc nie ma pętli.
  await baza().query("UPDATE own_creatives SET status='error',error=$2,review=$3 WHERE id=$1",[t.id,`Tłumaczenie nie przeszło kontroli po poprawce: ${STAR}`,{ready:false,product_match:true,issues:[STAR],kontrola:TRANSLATION_CHECK}]);
  expect(await retryStrictFidelityTranslations(productId)).toEqual([]);
 });
});
