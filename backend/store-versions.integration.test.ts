import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {resumeStoreVersion,storeTranslationTick,storeVersions,translationRequestId} from './store-versions';
import {handler} from './index';
import {productMarketView} from './product-market-fill';
import {requestStoreTranslation} from './store-translation';
import {storeBuilderHandler} from './store-builder';
import * as shipping from './market-shipping';
import {STORE_LABELS} from '../shared/markets';
// Wersje językowe na kraje produktu: krok workera sprzedaży
// zleca wersję sklepu głównego dla każdego kraju produktu raz, z odmową z powodem zapisaną przy rynku, a panel pokazuje stan każdego
// kraju i wersje gotowe do „Opublikuj wszystkie gotowe wersje”. Wycena AliExpress dla kraju to atrapa (bez sieci).
const selected={ready:true,product_id:'1005000000500080',sku_id:'12000000000500070',price:20.5,currency:'USD',shipping_cost:0,shipping_currency:'USD',assets:[],details:{title:'Cordless tyre inflator'}};
const HASH='a'.repeat(64);
const quote=(country:string,o:{status?:'ok'|'unsupported'|'failed';max?:number;error?:string}={})=>({status:o.status??'ok',reason:o.status==='unsupported'?'no_route':o.status==='failed'?'request_failed':null,country,ship_from:'CN',quantity:1,
 aliexpress_product_id:selected.product_id,sku_id:selected.sku_id,sku:{found:true,saleable:true,stock:50,price:20.5,currency:'USD'},
 shipping:o.status&&o.status!=='ok'?null:{service:'AliExpress Standard Shipping',amount:4.2,currency:'EUR',estimated:'8-14',min_days:8,max_days:o.max??14,compared_fx:null},
 error:o.error??(o.status==='unsupported'?`AliExpress nie dostarcza wybranego SKU do kraju ${country} z magazynu CN.`:o.status==='failed'?'fetch failed':null),checked_at:new Date().toISOString(),source:'test'}) as shipping.MarketQuote;

describe.skipIf(!process.env.TEST_DATABASE_URL)('wersje językowe sklepu na kraje produktu',()=>{
 let product:string,source:string,quotes:Record<string,ReturnType<typeof quote>>,asked:string[];
 const panel=async(body:Record<string,unknown>)=>{const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,data:await r!.json()};};
 const auto=async()=>(await baza().query('SELECT market_id,state,reason,build_id,request_id,next_attempt_at,attempts FROM store_translation_auto WHERE source_build_id=$1 ORDER BY market_id',[source])).rows;
 const tick=async()=>(await storeTranslationTick()) as {requested:string[];refused:string[];waiting:string[]};
 const versionsOf=async()=>(await baza().query("SELECT r.id,r.request_id,r.market_id,r.status,m.path FROM store_build_runs r JOIN store_market_routes m ON m.build_id=r.id WHERE r.translation_of=$1 ORDER BY m.path",[source])).rows;
 // Produkt panelu z wybranym SKU AliExpress, krajami i sklepem głównym PL pod kupioną domeną (odbiór zaliczony, czeka na „Opublikuj”).
 async function seed(o:{status?:string;markets?:string[]}={}){
  const id=randomUUID(),run=randomUUID(),draft=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[id,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'Pompka',$2,$2,$2,'https://e.example','',30,'Konkurent','{}','P','R','R','N')",[id,'e.example/'+id,700000+Math.floor(Math.random()*90000)]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now())",[randomUUID(),id,{selected_product:selected}]);
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','more-nutrition','2026-10-05.2',$4,'awaiting_instruction','pl-PL')",
   [draft,id,randomUUID(),{version:1,source:'ai',product_id:id,template:{id:'more-nutrition',name:'More Nutrition'},product_snapshot:{product_id:id,product:{name:'Pompka'},brand:{name:'Pompix'},assets:[]}}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,candidate_hash,report,design_hash,design_completed_at,market_id,offer) VALUES($1,$2,$3,'store-autonomy-2026-10-19.4','full',$4,'sale',$5,'{\"passed\":true}',$5,now(),'pl-PL',$6)",
   [run,draft,randomUUID(),o.status??'awaiting_publish',HASH,{manual_price:{steps:[19999],step:0}}]);
  await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at,mail_ready,tls_ready) VALUES($1,'ready',$2,$3,now(),true,true)",[run,`pompix-${id.slice(0,8)}.example`,`kontakt@pompix-${id.slice(0,8)}.example`]);
  for(const [i,m] of (o.markets??['pl-PL','de-DE','cs-CZ','it-IT','fr-FR']).entries())await baza().query("INSERT INTO product_markets(product_id,market_id,added_at) VALUES($1,$2,now()-make_interval(mins=>$3))",[id,m,60-i]);
  return {product:id,source:run};
 }
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 // Sklepy główne z krajami produktu nie zostają dla innych plików testów na tej samej bazie (krok workera sprzedaży by je zlecał).
 afterAll(async()=>{await baza().query('TRUNCATE store_build_drafts,product_markets CASCADE');await closeDb();});
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
 let french:typeof STORE_LABELS[string];
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts,product_markets CASCADE');
  ({product,source}=await seed());
  asked=[];quotes={DE:quote('DE'),CZ:quote('CZ',{status:'unsupported'}),IT:quote('IT',{status:'failed'})};
  vi.spyOn(shipping,'marketQuote').mockImplementation(async(_p,_s,country)=>{asked.push(country);return quotes[country]??quote(country);});
  // Rynek bez napisów sklepu (np. nowy profil przed szablonami) — kraj bez obsługi sklepu.
  french=STORE_LABELS.fr;delete STORE_LABELS.fr;
 });
 afterEach(()=>{STORE_LABELS.fr=french;});

 it('worker zleca wersję raz na kraj produktu: pomija rynek główny i kraje bez obsługi, odmowę zapisuje bez ponawiania, chwilowy brak wyceny ponawia później',async()=>{
  expect(await storeTranslationTick()).toEqual({requested:[`pompix-${product.slice(0,8)}.example/de-de`],refused:[`pompix-${product.slice(0,8)}.example/cs-cz`],waiting:[`pompix-${product.slice(0,8)}.example/it-it`]});
  // Polska to rynek sklepu głównego, Francja bez napisów sklepu — bez wyceny i bez zlecenia.
  expect(asked).toEqual(['DE','CZ','IT']);
  const [de]=await versionsOf();
  expect(de).toMatchObject({market_id:'de-DE',status:'queued',path:'de-de',request_id:translationRequestId(source,'de-DE')});
  expect(await auto()).toMatchObject([
   {market_id:'cs-CZ',state:'refused',reason:expect.stringContaining('Sprzedaż na rynek Czechy jest niemożliwa: AliExpress nie dostarcza'),build_id:null},
   {market_id:'de-DE',state:'requested',build_id:de.id,reason:null},
   {market_id:'it-IT',state:'waiting',reason:expect.stringContaining('Oczekiwanie na wycenę AliExpress dla kraju IT'),build_id:null}]);
  expect(new Date((await auto())[2].next_attempt_at).getTime()).toBeGreaterThan(Date.now()+20*60_000);
  // Kolejne takty: nic nowego, bez drugiej budowy i bez ponownej wyceny odmówionego kraju.
  for(let i=0;i<3;i++)expect(await storeTranslationTick()).toEqual({requested:[],refused:[],waiting:[]});
  expect(asked).toEqual(['DE','CZ','IT']);expect(await versionsOf()).toHaveLength(1);
  // Restart między zleceniem a zapisem: trasa wersji już jest, więc kraj nie dostaje drugiej budowy; to samo zlecenie oddaje tę samą.
  await baza().query("DELETE FROM store_translation_auto WHERE market_id='de-DE'");
  expect((await tick()).requested).toEqual([]);
  expect(await requestStoreTranslation('ai',{build_id:source,product_id:product,request_id:translationRequestId(source,'de-DE'),market_id:'de-DE'})).toMatchObject({created:false,build:{id:de.id}});
  // Po terminie „czeka” wraca: wycena jest, wersja IT rusza.
  quotes.IT=quote('IT');await baza().query("UPDATE store_translation_auto SET next_attempt_at=now()-interval '1 minute' WHERE market_id='it-IT'");
  expect((await tick()).requested).toEqual([`pompix-${product.slice(0,8)}.example/it-it`]);
  expect((await versionsOf()).map((v:any)=>v.market_id)).toEqual(['de-DE','it-IT']);
  expect((await auto()).find((a:any)=>a.market_id==='it-IT')).toMatchObject({state:'requested',attempts:2,reason:null,next_attempt_at:null});
 });

 it('dostawa ponad 90 dni to odmowa; sklep główny przed odbiorem albo w poprawce nic nie zleca; STORE_AUTO_TRANSLATE=off wyłącza',async()=>{
  vi.stubEnv('STORE_AUTO_TRANSLATE','off');
  expect(await storeTranslationTick()).toEqual({skipped:'off'});expect(asked).toEqual([]);
  vi.unstubAllEnvs();
  await baza().query("UPDATE store_build_runs SET status='reviewing' WHERE id=$1",[source]);
  expect(await storeTranslationTick()).toEqual({requested:[],refused:[],waiting:[]});
  await baza().query("UPDATE store_build_runs SET status='ready',published_hash=candidate_hash,edit_mode='sale' WHERE id=$1",[source]);
  expect(await storeTranslationTick()).toEqual({requested:[],refused:[],waiting:[]});
  expect(await storeVersions('ai',product)).toMatchObject({waiting:'Czeka na koniec poprawki sklepu głównego.',versions:[{market_id:'pl-PL',main:true,state:'live',live:true},{market_id:'de-DE',state:'waiting_source'},{market_id:'cs-CZ',state:'waiting_source'},{market_id:'it-IT',state:'waiting_source'},{market_id:'fr-FR',state:'unsupported',reason:expect.stringContaining('napisów sklepu w języku francuski')}]});
  await baza().query("UPDATE store_build_runs SET edit_mode=NULL WHERE id=$1",[source]);
  quotes.DE=quote('DE',{max:95});
  const out=await tick();
  expect(out.refused).toContain(`pompix-${product.slice(0,8)}.example/de-de`);
  expect((await auto()).find((a:any)=>a.market_id==='de-DE')).toMatchObject({state:'refused',reason:expect.stringContaining('trwa do 95 dni, a sklep przyjmuje dostawę najdłużej do 90 dni')});
  expect(await versionsOf()).toEqual([]);
 });

 it('dostawa do kraju ponad 14 dni (do 90) zleca wersję; odmowy dawnej zasady 14 dni wracają raz same',async()=>{
  const domain=`pompix-${product.slice(0,8)}.example`;
  quotes.DE=quote('DE',{max:25});
  expect((await tick()).requested).toContain(`${domain}/de-de`);
  expect((await auto()).find((a:any)=>a.market_id==='de-DE')).toMatchObject({state:'requested',reason:null});
  // Stan sprzed zmiany granicy: kraje odrzucone dawną zasadą 14 dni. it-IT 20 dni i cs-CZ 31 dni ruszają, fr-FR z dawnym
  // powodem ponad 90 dni i odmowa z innego powodu zostają.
  const old=(country:string,kraj:string,days:number)=>`Sprzedaż na rynek ${kraj} jest niemożliwa: Dostawa AliExpress do kraju ${country} trwa do ${days} dni, a zasada sklepu to „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. Wybierz ofertę z dostawą do 14 dni.`;
  await baza().query('DELETE FROM store_translation_auto WHERE source_build_id=$1 AND market_id<>$2',[source,'de-DE']);
  for(const [market,reason] of [['it-IT',old('IT','Włochy',20)],['cs-CZ',old('CZ','Czechy',31)],['fr-FR',old('FR','Francja',120)],['nl-NL','Sprzedaż na rynek Holandia jest niemożliwa: AliExpress nie dostarcza wybranego SKU do kraju NL z magazynu CN.']])
   await baza().query("INSERT INTO store_translation_auto(source_build_id,market_id,request_id,state,reason) VALUES($1,$2,$3,'refused',$4)",[source,market,translationRequestId(source,market),reason]);
  // Budowa kraju zablokowana dawną zasadą przed pierwszym krokiem wraca do kolejki; z inną blokadą albo obok aktywnej budowy tego
  // samego szkicu (store_build_active_draft) zostaje.
  const blocked=randomUUID(),other=randomUUID(),busy=randomUUID(),main=(await baza().query('SELECT draft_id FROM store_build_runs WHERE id=$1',[source])).rows[0].draft_id;
  const draftFor=async()=>{const id=randomUUID();await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) SELECT $1,source,product_id,$2,request_hash,template_id,template_version,spec,status,'hu-HU' FROM store_build_drafts WHERE id=$3",[id,randomUUID(),main]);return id;};
  for(const [id,error,draft] of [[blocked,old('HU','Węgry',19),await draftFor()],[other,'Sklep wymaga dalszych poprawek po trzech odbiorach',await draftFor()],[busy,old('HU','Węgry',19),main]])
   await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,error) VALUES($1,$2,$3,'x','full','blocked','sale','hu-HU',$4)",[id,draft,randomUUID(),error]);
  quotes.IT=quote('IT',{max:20});quotes.CZ=quote('CZ',{max:31});
  const out=await tick();
  expect(out.requested).toEqual(expect.arrayContaining([`${domain}/it-it`,`${domain}/cs-cz`]));
  const rows=await auto();
  expect(rows.find((a:any)=>a.market_id==='it-IT')).toMatchObject({state:'requested',reason:null});
  expect(rows.find((a:any)=>a.market_id==='cs-CZ')).toMatchObject({state:'requested',reason:null});
  expect(rows.find((a:any)=>a.market_id==='fr-FR')).toMatchObject({state:'refused',reason:expect.stringContaining('trwa do 120 dni')});
  expect(rows.find((a:any)=>a.market_id==='nl-NL')).toMatchObject({state:'refused'});
  const runs=(await baza().query('SELECT id,status,error FROM store_build_runs WHERE id=ANY($1::uuid[])',[[blocked,other,busy]])).rows;
  expect(runs.find((r:any)=>r.id===blocked)).toMatchObject({status:'queued',error:null});
  expect(runs.find((r:any)=>r.id===other)).toMatchObject({status:'blocked'});expect(runs.find((r:any)=>r.id===busy)).toMatchObject({status:'blocked'});
  // Jednorazowo: kolejny takt niczego już nie ponawia ani nie zleca drugi raz.
  const before=await auto();
  expect(await tick()).toEqual({requested:[],refused:[],waiting:[]});
  expect(await auto()).toEqual(before);
 });

 it('panel: wersje krajów ze stanem i adresem, gotowe do „Opublikuj wszystkie gotowe wersje”, ręczna wersja z jawnym krajem dopisuje kraj produktu',async()=>{
  const domain=`pompix-${product.slice(0,8)}.example`;
  // Bez sklepu głównego (inny produkt bez domeny): tylko kraje produktu i powód.
  const bare=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[bare,randomUUID()]);
  expect((await panel({action:'versions',product_id:bare})).data).toMatchObject({source:null,versions:[],publishable:[],waiting:expect.stringContaining('ruszą same')});
  await storeTranslationTick();
  const [de]=await versionsOf();
  // Wersja DE po zaliczonym odbiorze czeka na „Opublikuj” (cena z przelicznika rynku).
  await baza().query("UPDATE store_build_runs SET status='awaiting_publish',candidate_hash=$2,report='{\"passed\":true}',offer='{\"offer\":{\"market\":{\"id\":\"de-DE\"}}}' WHERE id=$1",[de.id,'b'.repeat(64)]);
  const view=(await panel({action:'versions',product_id:product})).data;
  expect(view).toMatchObject({source:{build_id:source,market_id:'pl-PL',domain},auto:true,waiting:null,publishable:[{build_id:source,market_id:'pl-PL'},{build_id:de.id,market_id:'de-DE'}]});
  expect(view.versions).toEqual([
   {market_id:'pl-PL',main:true,state:'awaiting_publish',reason:null,build_id:source,url:`https://${domain}/`,live:false,auto:false},
   {market_id:'de-DE',main:false,state:'awaiting_publish',reason:null,build_id:de.id,url:`https://${domain}/de-de/`,live:false,auto:true},
   {market_id:'cs-CZ',main:false,state:'refused',reason:expect.stringContaining('niemożliwa'),build_id:null,url:`https://${domain}/cs-cz/`,live:false,auto:false},
   {market_id:'it-IT',main:false,state:'waiting',reason:expect.stringContaining('wycenę'),build_id:null,url:`https://${domain}/it-it/`,live:false,auto:false},
   {market_id:'fr-FR',main:false,state:'unsupported',reason:expect.stringContaining('Francja'),build_id:null,url:`https://${domain}/fr-fr/`,live:false,auto:false}]);
  // „Opublikuj wszystkie gotowe wersje” to ten sam publish_approve dla każdej wersji.
  for(const p of view.publishable)expect((await panel({action:'publish_approve',build_id:p.build_id,product_id:product})).status).toBe(202);
  expect((await baza().query('SELECT status FROM store_build_runs WHERE id=ANY($1::uuid[]) ORDER BY status',[[source,de.id]])).rows.map((r:any)=>r.status)).toEqual(['publishing','publishing']);
  // Ręczna „Wersja językowa” z jawnym krajem (po odmowie Czech — tu Holandia spoza krajów produktu) i bez kraju — odmowa z powodem.
  expect((await panel({action:'translate',build_id:source,product_id:product,request_id:randomUUID()})).data.error).toContain('Wybierz kraj wersji językowej');
  await baza().query("UPDATE store_build_runs SET status='ready',published_hash=candidate_hash WHERE id=$1",[source]);
  const nl=await panel({action:'translate',build_id:source,product_id:product,request_id:randomUUID(),market_id:'nl-NL'});
  expect(nl.status).toBe(202);expect(nl.data.build).toMatchObject({market_id:'nl-NL',translation_of:source});
  expect((await baza().query('SELECT market_id FROM product_markets WHERE product_id=$1 ORDER BY added_at,market_id',[product])).rows.map((r:any)=>r.market_id)).toEqual(['pl-PL','de-DE','cs-CZ','it-IT','fr-FR','nl-NL']);
  expect((await tick()).requested).toEqual([]);
  expect((await storeVersions('ai',product)).versions.find(v=>v.market_id==='nl-NL')).toMatchObject({state:'translating',auto:false,build_id:nl.data.build.id,url:`https://${domain}/nl-nl/`});
  // Usunięta wersja nie wisi jako „Zlecamy wersję”: ścieżka zostaje zajęta; ponowne zlecenie — „Wznów” przy kraju (test niżej).
  await baza().query('UPDATE store_build_runs SET deleted_at=now() WHERE id=$1',[nl.data.build.id]);
  expect((await storeVersions('ai',product)).versions.find(v=>v.market_id==='nl-NL')).toMatchObject({state:'none',build_id:null,reason:expect.stringContaining('Wersję usunięto')});
  expect((await tick()).requested).toEqual([]);
 });
 it('„Wznów” wersji kraju (2026-11-05, bez ręcznej „Wersji językowej”): odmowa wraca do oceny automatu, wstrzymana i usunięta dostają nowe zlecenie',async()=>{
  const domain=`pompix-${product.slice(0,8)}.example`;
  const resume=async(market_id:string)=>{const r=await handler(new Request(`http://app/api/products/${product}/finale`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'resume',kind:'store',market_id})}));return {status:r!.status,data:await r!.json()};};
  const version=async(id:string)=>(await storeVersions('ai',product)).versions.find(v=>v.market_id===id)!;
  const todo=async(id:string)=>(await productMarketView(product)).markets.find(m=>m.id===id)!.todo.filter(t=>t.area==='store');
  await storeTranslationTick();
  // Czechy: odmowa po wycenie, w „Dla Ciebie” kraju z „Wznów”. Wznowienie zdejmuje odmowę, a takt ocenia kraj od nowa tym samym kluczem.
  expect(await todo('cs-CZ')).toEqual([{area:'store',text:expect.stringContaining('Sklep: Sprzedaż na rynek'),action:'resume_store'}]);
  quotes.CZ=quote('CZ');
  const cz=await resume('cs-CZ');
  expect(cz.status).toBe(200);expect(cz.data.result).toEqual({market_id:'cs-CZ',requested:false,build_id:null});
  expect((await auto()).find((r:any)=>r.market_id==='cs-CZ')).toMatchObject({state:'waiting',reason:null});
  expect((await tick()).requested).toEqual([`${domain}/cs-cz`]);
  expect((await versionsOf()).find((v:any)=>v.market_id==='cs-CZ')).toMatchObject({request_id:translationRequestId(source,'cs-CZ')});
  // Wersja w toku nie czeka na wznowienie — odmowa z powodem.
  expect((await resume('cs-CZ')).data.error).toBe('Ta wersja nie czeka na wznowienie.');
  // Wstrzymana wersja DE: nowe zlecenie od razu, nowy klucz, ta sama ścieżka.
  const de=(await versionsOf()).find((v:any)=>v.market_id==='de-DE');
  await baza().query("UPDATE store_build_runs SET status='blocked',error='Odbiór nie przeszedł: kasa' WHERE id=$1",[de.id]);
  expect(await todo('de-DE')).toEqual([{area:'store',text:'Sklep: Odbiór nie przeszedł: kasa',action:'resume_store'}]);
  const again=await resumeStoreVersion(product,'de-DE');
  expect(again).toMatchObject({market_id:'de-DE',requested:true});expect(again.build_id).not.toBe(de.id);
  expect(await version('de-DE')).toMatchObject({state:'translating',build_id:again.build_id,url:`https://${domain}/de-de/`});
  // Usunięta wersja (usunąć można sklep bez pracy w toku): krótki powód i „Wznów”; wznowienie zleca ją od nowa.
  await baza().query("UPDATE store_build_runs SET status='failed',deleted_at=now() WHERE id=ANY($1::uuid[])",[[de.id,again.build_id]]);
  expect(await version('de-DE')).toMatchObject({state:'none',reason:'Wersję usunięto.',build_id:null});
  expect(await todo('de-DE')).toEqual([{area:'store',text:'Sklep: Wersję usunięto.',action:'resume_store'}]);
  const fresh=await resumeStoreVersion(product,'de-DE');
  expect(await version('de-DE')).toMatchObject({state:'translating',build_id:fresh.build_id});
  // Rynek główny nie jest wersją kraju.
  await expect(resumeStoreVersion(product,'pl-PL')).rejects.toThrow('Brak wersji kraju pl-PL do wznowienia.');
 });
});
