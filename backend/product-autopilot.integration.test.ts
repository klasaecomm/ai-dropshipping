// Autopilot produktu (▶ „Start”) na prawdziwym PostgreSQL: etapy ruszają przez createStage po kolei (reklamy → sklep → AliExpress →
// research → marka), potem autopilot zatwierdza markę i zleca nasz sklep; kopie czekają na wybór reklam przez człowieka (bramka
// copy_pick), „Własnych” nie zleca; czeka na decyzje człowieka (oferta, cena, wybór kreacji) i kończy przed finałem. Praca etapów jest symulowana zapisem wyniku w sesji, budowa sklepu — wierszem budowy.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { acceptSupplierFlags, autopilotDeps, createStage, recoverStale } from './workflow';
import { COPY_PICK_TEXT, autopilotTick, skipAutopilotCopies, startAutopilot, stepAutopilot, stopAutopilot, type AutopilotDeps } from './product-autopilot';
import { PRICE_WAIT } from './store-runtime';
import { derivedRequestId } from './research-chain';
import { researchProductBasis } from './research-source';

const enabled=!!process.env.TEST_DATABASE_URL;
const searchId='00000000-0000-4000-8000-0000000000a7';
const selected={ready:true,product_id:'1005001',sku_id:'77',details:{title:'Silicone pet hair remover'}};
let n=0;
async function product(evidence:any={}){
 n++;const id=randomUUID();
 await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,'Szczotka','s',$4,$5,'https://shop.example/products/brush','',30,'Src',$6,'P','R','R','N')",[id,searchId,7000+n,`ap${n}`,`shop.example/ap${n}`,evidence]);
 return id;
}
const sessions=async(id:string)=>(await baza().query('SELECT id,stage,status,request_id,input FROM app_sessions WHERE product_id=$1 ORDER BY created_at',[id])).rows;
const state=async(id:string)=>(await baza().query('SELECT * FROM product_autopilot WHERE product_id=$1',[id])).rows[0];
const latest=async(id:string,stage:string)=>(await baza().query('SELECT * FROM app_sessions WHERE product_id=$1 AND stage=$2 ORDER BY created_at DESC LIMIT 1',[id,stage])).rows[0];
// Symulacja pracy etapu: worker by ją wykonał, tu tylko zapisujemy wynik.
const finish=(sessionId:string,status:string,result:any,error:string|null=null)=>baza().query("UPDATE app_sessions SET status=$2,result=$3,error=$4,message=COALESCE($4,'Gotowe'),finished_at=now(),updated_at=now() WHERE id=$1",[sessionId,status,result,error]);
const results:Record<string,(s:any)=>any>={
 ads:()=>({summary:'Pobrano reklamy.',ads:[{id:1,media_asset_ids:[]}]}),
 store:()=>({summary:'Pobrano stronę produktu.',source_mode:'download_v1',assets:[]}),
 supplier:()=>({summary:'Dostawca.',selected_product:selected}),
 research:(s)=>({summary:'Research.',research_version:2,product_basis:researchProductBasis(s.input.previous.supplier.selected_product)}),
 brand:()=>({summary:'Marka.',name:'Vexilo',brand_flow:'research_v2',approval:{status:'pending'}}),
};
const complete=async(id:string,stage:string)=>{const s=await latest(id,stage);await finish(s.id,'completed',results[stage](s));return s;};
// Nasz sklep bez kreatora (ten ma własne testy): zapis szablonu i budowa z kluczami autopilota, jak autopilotStoreBuild.
const builds:{productId:string;ids:{save:string;launch:string}}[]=[];
const fakeBuild=async(productId:string,ids:{save:string;launch:string})=>{
 builds.push({productId,ids});
 await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','koffiracha','1','{}','awaiting_instruction') ON CONFLICT(source,request_id) DO NOTHING",[randomUUID(),productId,ids.save]);
 const draft=(await baza().query("SELECT id FROM store_build_drafts WHERE source='ai' AND request_id=$1",[ids.save])).rows[0].id;
 await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status) VALUES($1,$2,$3,'v','full','building') ON CONFLICT(request_id) DO NOTHING",[randomUUID(),draft,ids.launch]);
 return {id:(await baza().query('SELECT id FROM store_build_runs WHERE request_id=$1',[ids.launch])).rows[0].id as string};
};
const deps:AutopilotDeps={...autopilotDeps,build:fakeBuild};
const storeRun=async(id:string)=>(await baza().query("SELECT r.* FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE d.product_id=$1",[id])).rows;
/** Gotowa własna kreacja do kampanii (zdjęcie 4:5) z pracy „Własnych”. */
async function ownCreative(id:string,sessionId:string,favorite:boolean){
 const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','k.png','image/png',10,$3,'k') RETURNING id",[id,sessionId,randomUUID()])).rows[0].id;
 const concept=(await baza().query("INSERT INTO own_concepts(product_id,session_id,numer,source,slogan,copy_pl) VALUES($1,$2,1,'research','Hak','{\"headline\":\"Hak\",\"primary_text\":\"Tekst\"}') RETURNING id",[id,sessionId])).rows[0].id;
 await baza().query("INSERT INTO own_creatives(product_id,concept_id,session_id,numer,status,asset_id,ulubiona) VALUES($1,$2,$3,1,'done',$4,$5)",[id,concept,sessionId,asset,favorite]);
}

describe.skipIf(!enabled)('autopilot produktu (▶)',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions,product_autopilot,store_build_drafts,store_build_runs,own_concepts,own_creatives CASCADE');
  builds.length=0;
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
 });
 afterAll(async()=>{await closeDb();});

 it('Start: reklamy → sklep → AliExpress → research → marka po kolei, zatwierdzenie marki i nasz sklep; kopie dopiero po wyborze reklam (bramka), „Własnych” nie zleca; bramki ceny i wyboru kreacji; koniec przed finałem',async()=>{
  const id=await product();
  const started=await startAutopilot(id,deps);
  expect(started).toMatchObject({enabled:true,current_stage:'ads',paused_reason:null,gate:null});
  const run=(await state(id)).run_id;
  expect((await sessions(id)).map(s=>[s.stage,s.status])).toEqual([['ads','queued']]);
  expect((await latest(id,'ads')).request_id).toBe(derivedRequestId(run,'autopilot-ads'));
  const order:string[]=[];
  for(const stage of ['ads','store','supplier','research','brand']){
   const s=await latest(id,stage);expect(s?.status).toBe('queued');order.push(stage);
   // Kolejne przebiegi w trakcie etapu niczego nie dokładają.
   await autopilotTick(deps);await autopilotTick(deps);
   expect((await sessions(id)).filter(x=>x.stage===stage)).toHaveLength(1);
   expect((await state(id)).current_stage).toBe(stage);
   await complete(id,stage);
   await autopilotTick(deps);
  }
  expect(order).toEqual(['ads','store','supplier','research','brand']);
  // Research bez then_brand (markę rusza autopilot), marka z tym samym request_id co łańcuch then_brand.
  const research=await latest(id,'research');expect(research.input.options.then_brand).toBe(false);
  const brand=await latest(id,'brand');expect(brand.request_id).toBe(derivedRequestId(research.id,'brand'));
  // Marka zatwierdzona za człowieka (jak „Zatwierdź markę”) — kopie NIE ruszają same (wybiera je sam).
  expect((await latest(id,'brand')).result.approval).toMatchObject({status:'approved',auto_copy:true});
  expect((await sessions(id)).filter(s=>s.stage==='creatives')).toHaveLength(0);
  // Nasz sklep (szablon i budowa z kluczami przebiegu), potem bramka: „Czeka na Ciebie: wybierz reklamy konkurencji do skopiowania”.
  await autopilotTick(deps);
  expect(builds).toEqual([{productId:id,ids:{save:derivedRequestId(run,'autopilot-page-save'),launch:derivedRequestId(run,'autopilot-page-launch')}}]);
  await autopilotTick(deps);
  expect(await state(id)).toMatchObject({enabled:true,current_stage:'creatives',gate:'copy_pick',gate_text:COPY_PICK_TEXT,paused_reason:null});
  expect((await state(id)).gate_detail).toContain('Reklamy konkurencji do wyboru: 1');
  // Kolejne przebiegi czekają: bez kopii i bez „Własnych”.
  await autopilotTick(deps);await autopilotTick(deps);
  expect((await sessions(id)).filter(s=>['creatives','own'].includes(s.stage))).toHaveLength(0);
  expect(builds).toHaveLength(1);
  // Wybór w panelu („Skopiuj wybrane”): sesja kopii z dokładnie wybranymi reklamami — autopilot idzie dalej sam.
  await createStage(id,'creatives',{request_id:randomUUID(),copy_ad_ids:['1']});
  const copies=(await sessions(id)).filter(s=>s.stage==='creatives');
  expect(copies).toHaveLength(1);expect(copies[0].input.options).toMatchObject({copy_ad_ids:['1'],adCount:1});
  await autopilotTick(deps);
  expect(await state(id)).toMatchObject({enabled:true,current_stage:'creatives',gate:null});
  // Sklep czeka na cenę — decyzja człowieka, także gdy reklamy jeszcze powstają: „Czeka na Ciebie: zatwierdź cenę”.
  const [build]=await storeRun(id);
  await baza().query("UPDATE store_build_runs SET status='queued',error=$2 WHERE id=$1",[build.id,PRICE_WAIT]);
  await autopilotTick(deps);
  expect(await state(id)).toMatchObject({enabled:true,current_stage:'page',gate:'price',gate_text:'zatwierdź cenę',paused_reason:null});
  // Po zatwierdzeniu ceny sklep pracuje dalej, a autopilot idzie sam (bez ponownego ▶).
  await baza().query("UPDATE store_build_runs SET status='reviewing',error=NULL WHERE id=$1",[build.id]);
  await autopilotTick(deps);expect(await state(id)).toMatchObject({enabled:true,gate:null,current_stage:'creatives'});
  // Kopie gotowe, ale żadna kreacja nie nadaje się do kampanii — przejrzyj je; „Własnych” autopilot nie zleca (także ze środowiskiem).
  await finish(copies[0].id,'completed',{summary:'Gotowe.'});
  process.env.SRODOWISKO_API_KEY='test';
  try{await autopilotTick(deps);await autopilotTick(deps);}finally{delete process.env.SRODOWISKO_API_KEY;}
  expect((await sessions(id)).filter(s=>s.stage==='own')).toHaveLength(0);
  expect(await state(id)).toMatchObject({enabled:true,gate:'favorites',gate_text:'przejrzyj kreacje'});
  // „Własne” zleca człowiek (zakładka Własne); w trakcie autopilot czeka, a po nich prosi o wybór kreacji (serduszko).
  const own=(await createStage(id,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',aspect:'4:5',medium:'obraz',render:true,count:3,inspire:false,portfolio:{mode:'mix',notes:''}}})).id;
  await autopilotTick(deps);expect(await state(id)).toMatchObject({enabled:true,current_stage:'creatives',gate:null});
  await finish(own,'completed',{summary:'Gotowe.'});await ownCreative(id,own,false);
  await autopilotTick(deps);
  expect(await state(id)).toMatchObject({enabled:true,current_stage:'creatives',gate:'favorites',gate_text:'wybierz kreacje do kampanii'});
  expect((await state(id)).gate_detail).toContain('Polska');
  await baza().query('UPDATE own_creatives SET ulubiona=true WHERE product_id=$1',[id]);
  await autopilotTick(deps);expect(await state(id)).toMatchObject({enabled:true,current_stage:'page',gate:null});
  // Sklep po odbiorze z ceną: zostają tylko „Opublikuj sklep” i „Uruchom kampanię” — autopilot kończy.
  await baza().query("UPDATE store_build_runs SET status='awaiting_publish',report='{\"passed\":true}',offer='{\"manual_price\":{\"amount\":9900}}' WHERE id=$1",[build.id]);
  await autopilotTick(deps);
  const done=await state(id);
  expect(done).toMatchObject({enabled:false,current_stage:null,paused_reason:null,gate:null});expect(done.finished_at).toBeTruthy();
  await autopilotTick(deps);
  expect((await sessions(id)).map(s=>s.stage).sort()).toEqual(['ads','brand','creatives','own','research','store','supplier']);
  expect(builds).toHaveLength(1);
 });

 it('„Bez kopii” przy bramce wyboru reklam: autopilot idzie dalej bez kopii; bez reklam konkurencji bramki nie ma',async()=>{
  const id=await product();
  for(const stage of ['ads','store','supplier'])await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t','{}','completed',$4,now()-interval '1 hour')",[randomUUID(),id,stage,results[stage]({})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now()-interval '1 hour')",[randomUUID(),id,{previous:{supplier:{selected_product:selected}}},results.research({input:{previous:{supplier:{selected_product:selected}}}})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now()-interval '1 hour')",[randomUUID(),id,{...results.brand({}),approval:{status:'approved'}}]);
  await startAutopilot(id,deps);await autopilotTick(deps);
  expect(await state(id)).toMatchObject({enabled:true,gate:'copy_pick',gate_text:COPY_PICK_TEXT});
  await skipAutopilotCopies(id,deps);
  expect((await state(id)).attempts.copy).toBe('skip');
  // Kolejna decyzja: brak gotowych kreacji (kopii nie ma, „Własne” robi człowiek) — „przejrzyj kreacje”.
  expect(await state(id)).toMatchObject({enabled:true,gate:'favorites',gate_text:'przejrzyj kreacje'});
  // „Bez kopii” poza bramką (np. drugi raz) — odmowa z powodem, bez zmian.
  await expect(skipAutopilotCopies(id,deps)).rejects.toThrow('nie czeka teraz na wybór reklam');
  await autopilotTick(deps);
  expect((await sessions(id)).filter(s=>['creatives','own'].includes(s.stage))).toHaveLength(0);
  expect((await state(id)).gate).not.toBe('copy_pick');
  // Produkt bez reklam konkurencji do kopii: bramki nie ma (nie ma czego wybrać) — tak jak dawniej kopie były pomijane.
  // Własny produkt: puste reklamy konkurencji nie zatrzymują autopilota (jak dotąd), więc dochodzi do kopii.
  const bare=await product({manual:true});
  for(const stage of ['ads','store','supplier'])await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t','{}','completed',$4,now()-interval '1 hour')",[randomUUID(),bare,stage,stage==='ads'?{summary:'Brak.',ads:[]}:results[stage]({})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now()-interval '1 hour')",[randomUUID(),bare,{previous:{supplier:{selected_product:selected}}},results.research({input:{previous:{supplier:{selected_product:selected}}}})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now()-interval '1 hour')",[randomUUID(),bare,{...results.brand({}),approval:{status:'approved'}}]);
  await startAutopilot(bare,deps);await autopilotTick(deps);await autopilotTick(deps);
  expect((await state(bare)).gate).not.toBe('copy_pick');
 });

 it('zastrzeżenia oferty AliExpress: autopilot czeka włączony i po „Akceptuj ofertę” sam rusza research',async()=>{
  const id=await product();
  for(const stage of ['ads','store'])await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t','{}','completed',$4,now()-interval '1 hour')",[randomUUID(),id,stage,results[stage]({})]);
  const supplier=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now()-interval '1 hour') RETURNING id",
   [randomUUID(),id,{summary:'Dostawca.',selected_product:{...selected,red_flags:['Inny kolor niż u konkurencji.']}}])).rows[0].id;
  expect(await startAutopilot(id,deps)).toMatchObject({enabled:true,current_stage:'supplier',gate:'offer',gate_text:'zaakceptuj ofertę AliExpress',gate_detail:'Inny kolor niż u konkurencji.'});
  await autopilotTick(deps);expect(await latest(id,'research')).toBeUndefined();
  await acceptSupplierFlags(id,supplier);
  await autopilotTick(deps);
  expect((await latest(id,'research')).status).toBe('queued');
  expect(await state(id)).toMatchObject({enabled:true,current_stage:'research',gate:null});
 });

 it('chwilowy błąd uruchomienia sklepu: 3 próby co 10 min, potem zatrzymanie z powodem; błąd danych zatrzymuje od razu',async()=>{
  const id=await product();
  for(const stage of ['ads','store','supplier'])await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t','{}','completed',$4,now()-interval '1 hour')",[randomUUID(),id,stage,results[stage]({})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now()-interval '1 hour')",[randomUUID(),id,{previous:{supplier:{selected_product:selected}}},results.research({input:{previous:{supplier:{selected_product:selected}}}})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now()-interval '1 hour')",[randomUUID(),id,{...results.brand({}),approval:{status:'approved'}}]);
  let calls=0,error='fetch failed';
  const failing:AutopilotDeps={...deps,build:async()=>{calls++;throw new Error(error);}};
  await startAutopilot(id,failing);
  expect(calls).toBe(1);
  let st=await state(id);expect(st).toMatchObject({enabled:true,current_stage:'page',gate:null});expect(st.retries.page.n).toBe(1);
  // Przed terminem ponowienia nic się nie dzieje.
  await autopilotTick(failing);expect(calls).toBe(1);
  for(const n of [2,3]){
   await baza().query("UPDATE product_autopilot SET retries=jsonb_set(retries,'{page,at}',to_jsonb((now()-interval '1 second')::text)) WHERE product_id=$1",[id]);
   await autopilotTick(failing);expect(calls).toBe(n);
  }
  st=await state(id);
  expect(st).toMatchObject({enabled:false,paused_stage:'page'});
  expect(st.paused_reason).toMatch(/^Brak połączenia z usługą — 3 automatyczne próby bez skutku\./);
  // Nowy ▶ to nowa pula prób; odmowa kreatora z powodem (dane) zatrzymuje od razu, z tym powodem.
  error='Najpierw przygotuj dane w panelu produktu: zatwierdzenie marki';
  expect(await startAutopilot(id,failing)).toMatchObject({enabled:false,paused_stage:'page',paused_reason:'Najpierw przygotuj dane w panelu produktu: zatwierdzenie marki'});
  expect(calls).toBe(4);
 });

 it('czeka na automatyczne ponowienie, zatrzymuje się na porażce dla człowieka i rusza dalej po ▶',async()=>{
  const id=await product();
  await startAutopilot(id,autopilotDeps);
  // Chwilowa porażka: auto-recovery planuje ponowienie, autopilot czeka (nie zatrzymuje się i nie startuje nic nowego).
  const ads=await latest(id,'ads');await finish(ads.id,'failed',null,'fetch failed');
  await autopilotTick(autopilotDeps);expect(await state(id)).toMatchObject({enabled:true,current_stage:'ads'});
  await recoverStale();
  expect((await latest(id,'ads')).next_auto_retry_at).toBeTruthy();
  await autopilotTick(autopilotDeps);expect(await state(id)).toMatchObject({enabled:true,paused_reason:null});
  await baza().query("UPDATE app_sessions SET next_auto_retry_at=now()-interval '1 second' WHERE id=$1",[ads.id]);await recoverStale();
  expect((await latest(id,'ads')).status).toBe('queued');
  await autopilotTick(autopilotDeps);expect((await sessions(id))).toHaveLength(1);
  // Ponowiony etap kończy się brakiem marki konkurencji — to decyzja człowieka: autopilot staje z powodem.
  await finish(ads.id,'failed',null,'Brakuje marki konkurencji: wpisz w zakładce „Reklamy konkurencji” nazwę marki albo link do jej sklepu lub reklamy w GetHookd.');
  await autopilotTick(autopilotDeps);expect((await state(id)).enabled).toBe(true);
  await recoverStale();await autopilotTick(autopilotDeps);
  const paused=await state(id);
  expect(paused).toMatchObject({enabled:false,paused_stage:'ads',current_stage:null});
  expect(paused.paused_reason).toContain('markę konkurencji');
  // Ponowne ▶ bez rozwiązania: ten sam powód, bez nowej sesji.
  await startAutopilot(id,autopilotDeps);
  expect(await state(id)).toMatchObject({enabled:false,paused_stage:'ads'});expect(await sessions(id)).toHaveLength(1);
  // Operatorka wpisuje markę (nowe pobranie reklam), potem ▶: autopilot idzie dalej do sklepu.
  const manual=await createStage(id,'ads',{request_id:randomUUID()});await finish(manual.id,'completed',results.ads({}));
  expect(await startAutopilot(id,autopilotDeps)).toMatchObject({enabled:true,current_stage:'store',paused_reason:null});
  expect((await latest(id,'store')).status).toBe('queued');
 });

 it('stara porażka sprzed ▶ dostaje jedno wznowienie; ■ zatrzymuje kolejne etapy',async()=>{
  const id=await product();
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,updated_at) VALUES($1,$2,'ads','t','t','{}','completed',$3,now()-interval '3 days',now()-interval '3 days')",[randomUUID(),id,results.ads({})]);
  const old=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,message,finished_at,updated_at,deadline_at) VALUES($1,$2,'store','t','t','{}','failed','fetch failed','fetch failed',now()-interval '3 days',now()-interval '3 days',now()-interval '3 days') RETURNING id",[randomUUID(),id])).rows[0].id;
  await startAutopilot(id,autopilotDeps);
  expect((await latest(id,'store'))).toMatchObject({id:old,status:'queued'});
  expect((await state(id)).attempts).toEqual({store:old});
  // Wznowiony etap pada trwale w trakcie przebiegu: drugiego wznowienia nie ma, jest powód.
  await finish(old,'failed',null,'Strona produktu przekierowała poza dozwolony produkt.');
  await recoverStale();await autopilotTick(autopilotDeps);
  expect(await state(id)).toMatchObject({enabled:false,paused_stage:'store'});
  expect((await latest(id,'store')).status).toBe('failed');
  // ■ w trakcie: etap kończy pracę, ale następny już nie rusza.
  await baza().query("UPDATE app_sessions SET status='completed',result=$2,error=NULL WHERE id=$1",[old,results.store({})]);
  await startAutopilot(id,autopilotDeps);expect((await latest(id,'supplier')).status).toBe('queued');
  expect(await stopAutopilot(id)).toMatchObject({enabled:false,paused_reason:null});
  await complete(id,'supplier');await autopilotTick(autopilotDeps);
  expect(await latest(id,'research')).toBeUndefined();
 });

 it('nie dubluje startu: równoległe kroki, ponowne ▶ i marka z then_brand dają jedną sesję',async()=>{
  const id=await product();
  await baza().query("INSERT INTO product_autopilot(product_id,enabled,started_at) VALUES($1,true,now())",[id]);
  await Promise.all([stepAutopilot(id,autopilotDeps),stepAutopilot(id,autopilotDeps),autopilotTick(autopilotDeps)]);
  const run=(await state(id)).run_id;
  await startAutopilot(id,autopilotDeps);expect((await state(id)).run_id).toBe(run);
  expect((await sessions(id)).filter(s=>s.stage==='ads')).toHaveLength(1);
  for(const stage of ['ads','store','supplier']){await complete(id,stage);await autopilotTick(autopilotDeps);}
  // Research gotowy, a łańcuch then_brand (afterResearch) zdążył przed autopilotem: ta sama sesja marki, nie druga.
  const research=await complete(id,'research');
  const chained=await createStage(id,'brand',{request_id:derivedRequestId(research.id,'brand')});
  await autopilotTick(autopilotDeps);await autopilotTick(autopilotDeps);
  expect((await sessions(id)).filter(s=>s.stage==='brand').map(s=>s.id)).toEqual([chained.id]);
  expect(await state(id)).toMatchObject({enabled:true,current_stage:'brand'});
  // I odwrotnie: po starcie autopilota ten sam request_id z łańcucha niczego nie tworzy.
  expect(await createStage(id,'brand',{request_id:derivedRequestId(research.id,'brand')})).toEqual({id:chained.id,created:false});
  // Marka z łańcucha wyczerpała ponowienia w trakcie przebiegu: autopilot nie dokłada czwartej próby, tylko staje z powodem.
  await finish(chained.id,'failed',null,'fetch failed');await baza().query('UPDATE app_sessions SET auto_retries=3 WHERE id=$1',[chained.id]);
  await recoverStale();await autopilotTick(autopilotDeps);
  expect(await state(id)).toMatchObject({enabled:false,paused_stage:'brand'});
  expect((await state(id)).paused_reason).toContain('3 automatyczne próby bez skutku');
  expect((await latest(id,'brand')).status).toBe('failed');
 });

 it('research zrobiony dla innej oferty zatrzymuje autopilota (nowy research to decyzja człowieka)',async()=>{
  const id=await product();
  for(const stage of ['ads','store','supplier'])await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t','{}','completed',$4,now()-interval '1 hour')",[randomUUID(),id,stage,results[stage]({})]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now()-interval '1 hour')",[randomUUID(),id,{previous:{supplier:{selected_product:{...selected,product_id:'999'}}}},{summary:'R'}]);
  expect(await startAutopilot(id,autopilotDeps)).toMatchObject({enabled:false,paused_stage:'research'});
  expect((await state(id)).paused_reason).toContain('innej oferty AliExpress');
  expect((await sessions(id)).filter(s=>s.stage==='research')).toHaveLength(1);
 });
});
