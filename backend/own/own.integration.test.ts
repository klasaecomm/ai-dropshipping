import {OWN_ARGUMENT_POLICY} from './arguments';
import { researchProductBasis } from '../research-source';
// Etap 2 kreacji na prawdziwym PostgreSQL: zlecenia, tor workera, stan w tabelach own_* i trasy bez kosztu.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baza, closeDb, initDb } from '../db';
import { createStage } from '../workflow';
import { handler } from '../index';
import { ownStore, ownView, undoCreative, setPhoto, setUsage } from './store';
import { copyPatternAsset, getAsset, saveAsset } from '../assets';
import { readyCreatives } from '../meta-launch';
import { runAngleGroups } from './angle-groups';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000a1';
const searchId='00000000-0000-4000-8000-0000000000a2';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
const lanes=readFileSync('backend/workflow.ts','utf8');
const LONG=lanes.match(/const LONG_LANE_SQL=`([^`]+)`/)![1];const OWN=lanes.match(/const OWN_LANE_SQL=`([^`]+)`/)![1];
const call=async(method:string,path:string,body?:any)=>{const r=await handler(new Request(`http://panel.test${path}`,{method,...(body instanceof FormData?{body}:body!==undefined?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})}));return {status:r!.status,body:await r!.json()};};
const seed=async(stage:string,result:any)=>{
  const selected=stage==='research'?(await baza().query("SELECT result->'selected_product' AS selected FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.selected:null;
  const input=selected?{previous:{supplier:{selected_product:selected}}}:{};
  if(selected)result={...result,product_basis:researchProductBasis(selected)};
  return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now()) RETURNING id",[randomUUID(),productId,stage,input,result])).rows[0].id;
};
const seedAngleSession=async()=>{
  const selected={ready:true,product_id:'123',sku_id:'sku-1',assets:[]};
  await seed('supplier',{selected_product:selected});
  const research=await seed('research',{summary:'r'}),s=await seed('own',{summary:'x'});
  await baza().query('UPDATE app_sessions SET input=$2 WHERE id=$1',[s,{options:{own_angle_policy:OWN_ARGUMENT_POLICY},previous_sessions:{research},previous:{supplier:{selected_product:selected}}}]);
  return s;
};
const job=(own:any)=>({request_id:randomUUID(),own});
let assetDir='';

describe.skipIf(!enabled)('Stwórz własne kreacje — baza i trasy',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;assetDir=await mkdtemp(join(tmpdir(),'ai-own-test-'));process.env.ASSET_DIR=assetDir;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE own_inspirations,own_results,own_kpi,own_settings,own_creatives,own_concepts,own_series,own_rules,own_product_facts,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Rękawica','r','r','example.com/r','https://example.com/r','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});

  it('migracja dopuszcza etap „own” w istniejącej bazie',async()=>{
    await baza().query("ALTER TABLE app_sessions DROP CONSTRAINT app_sessions_stage_check;ALTER TABLE app_sessions ADD CONSTRAINT app_sessions_stage_check CHECK(stage IN ('ads','store','supplier','research','brand','media','creatives','page'))");
    await initDb({force:true});
    const def=(await baza().query("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname='app_sessions_stage_check'")).rows[0].d;
    expect(def).toContain("'own'");
  });

  it('migracja wycofuje dawną bibliotekę i zachowuje reklamy oraz nowe propozycje; jest idempotentna',async()=>{
    const legacy=await seed('own',{summary:'legacy'});
    const [old]=await ownStore.addAngles(productId,legacy,[{nazwa:'Stary kierunek',bol:'Stary problem klienta.',obietnica:'Stara obietnica.',hook:'Stary hak',dla_kogo:''}]);
    await baza().query('UPDATE own_angles SET excluded=false,excluded_reason=NULL,excluded_at=NULL WHERE id=$1',[old.id]);
    const concept=await ownStore.addConcept(productId,legacy,{source:'research',angle:'Stary kierunek',slogan:'Gotowa historyczna reklama'});
    const creative=await ownStore.addCreative(productId,concept.id);
    const before=await ownStore.creative(creative.id,productId);
    const current=await seedAngleSession();
    const [fresh]=await ownStore.addAngles(productId,current,[{nazwa:'Nowy kierunek',bol:'Aktualny problem klienta.',obietnica:'Konkretna funkcja SKU.',hook:'Nowy hak',dla_kogo:''}]);
    await initDb({force:true});
    const retired=await ownStore.angle(old.id,productId);expect(retired).toMatchObject({excluded:true,excluded_reason:expect.stringContaining('method-retired:')});
    expect((await ownStore.angles(productId)).map(a=>a.id)).toEqual([fresh.id]);
    expect(await ownStore.rejectedAngles!(productId)).toEqual([]);
    expect(await ownStore.creative(creative.id,productId)).toEqual(before);
    await initDb({force:true});expect(await ownStore.angle(old.id,productId)).toEqual(retired);
  });
  it('„Zrób taką dla innego produktu”: obraz kreacji przechodzi do drugiego produktu jako wzór; tylko obraz i tylko z produktu źródłowego',async()=>{
    const other='00000000-0000-4000-8000-0000000000b1';
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,2,'Filtr','f','f','example.com/f','https://example.com/f','',30,'Src','{}','p','r','[]','n')",[other,searchId]);
    const sess=async(product:string)=>(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd) VALUES($1,$2,'own','t','t','{}','running',0,40,20) RETURNING id",[randomUUID(),product])).rows[0].id;
    const from=await sess(other);const to=await sess(productId);
    const source=await saveAsset(other,from,{bytes:png,name:'kreacja.png',mimeType:'image/png',kind:'generated'});
    const copy=await copyPatternAsset({id:to,product_id:productId},other,source.id);
    const saved=await getAsset(copy.id,productId);
    expect(saved).toMatchObject({mime_type:'image/png',kind:'source',metadata:{purpose:'pattern',copied_from:{product_id:other,asset_id:source.id}}});
    await expect(copyPatternAsset({id:to,product_id:productId},productId,source.id)).rejects.toThrow();
    const doc=await saveAsset(other,from,{bytes:'# tekst',name:'notatka.md',mimeType:'text/markdown',kind:'document'});
    await expect(copyPatternAsset({id:to,product_id:productId},other,doc.id)).rejects.toThrow(/tylko obraz/);
  });

  it('zlecenie wymaga produktu AliExpress, researchu i zatwierdzonej marki, ma własny tor i limit dopasowany do wielkości',async()=>{
    await expect(createStage(productId,'own',job({job:'concepts',source:'research',count:3}))).rejects.toThrow(/Najpierw znajdź produkt na AliExpress/);
    await seed('supplier',{summary:'s',selected_product:{ready:true,product_id:'123',sku_id:'sku-1',assets:[]}});
    await expect(createStage(productId,'own',job({job:'concepts',source:'research',count:3}))).rejects.toThrow(/Research, Nasza marka/);
    await seed('research',{summary:'r',documents:{}});
    const brand=await seed('brand',{summary:'b',brand_flow:'research_v2',approval:{status:'pending'}});
    await expect(createStage(productId,'own',job({job:'concepts',source:'research',count:3}))).rejects.toThrow(/zatwierdź markę/);
    await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{approval,status}','\"approved\"') WHERE id=$1",[brand]);
    await expect(createStage(productId,'own',{request_id:randomUUID()})).rejects.toThrow(/Wybierz, co zrobić/);
    await baza().query("UPDATE app_sessions SET result=result-'product_basis' WHERE product_id=$1 AND stage='research'",[productId]);
    await expect(createStage(productId,'own',job({job:'concepts',source:'research',count:3}))).rejects.toThrow(/starej metody/);
    await seed('research',{summary:'r',documents:{}});
    const created=await createStage(productId,'own',job({job:'concepts',source:'research',count:3}));
    expect((await baza().query("SELECT input->'options'->>'own_flow' AS flow FROM app_sessions WHERE id=$1",[created.id])).rows[0].flow).toBe('brief_v2');
    expect((await baza().query("SELECT input->'options'->>'own_facts_policy' AS policy FROM app_sessions WHERE id=$1",[created.id])).rows[0].policy).toBe('sku_photo_v2');
    await expect(createStage(productId,'own',job({job:'rule_advice',tresc:'Pies stoi w wannie'}))).rejects.toThrow(/już trwa/);
    const s=(await baza().query("SELECT budget_usd,max_steps,round(extract(epoch from deadline_at-created_at)/3600) AS h,input->'options'->'own'->>'job' AS job FROM app_sessions WHERE id=$1",[created.id])).rows[0];
    expect([Number(s.budget_usd),s.max_steps,Number(s.h),s.job]).toEqual([17,500,2,'concepts']);
    const queued=async(where:string)=>(await baza().query(`SELECT stage FROM app_sessions WHERE status='queued' AND ${where}`)).rows.map(r=>r.stage);
    expect(await queued(OWN)).toEqual(['own']);
    expect(await queued(LONG)).toEqual([]);
    expect(await queued(`NOT ${LONG} AND NOT ${OWN}`)).toEqual([]);
  });

  it('screeny do researchu: wgranie z dopiskiem, lista, odczyt w metadanych, usunięcie',async()=>{
    const form=new FormData();form.append('file',new Blob([png],{type:'image/png'}),'opinie.png');form.append('note','opinie klientów z Amazona');
    const up=await call('POST',`/api/products/${productId}/own/research-screens`,form);
    expect(up.status).toBe(201);
    const bad=new FormData();bad.append('file',new Blob(['x'],{type:'text/plain'}),'a.txt');
    expect((await call('POST',`/api/products/${productId}/own/research-screens`,bad)).body.error).toMatch(/PNG, JPEG albo WebP/);
    const got=(await call('GET',`/api/products/${productId}/own/research-screens`)).body;expect(got.active).toBeNull();
    const reading=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,message) VALUES($1,$2,'own','t','t','{\"options\":{\"own\":{\"job\":\"screens\"}}}','running','Czytam screen 1/1') RETURNING id",[randomUUID(),productId])).rows[0].id;
    expect((await call('GET',`/api/products/${productId}/own/research-screens`)).body.active).toEqual({job:'screens',message:'Czytam screen 1/1'});
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[reading]);
    let listed=(await call('GET',`/api/products/${productId}/own/research-screens`)).body.screens;
    expect(listed).toEqual([expect.objectContaining({id:up.body.id,note:'opinie klientów z Amazona',scan:null})]);
    const scan={rodzaj:'opinie klientów',streszczenie:'Sierść wraca.',cytaty:[{tekst:'Hair everywhere',tlumaczenie:'Wszędzie sierść'}],bole:['sierść'],pragnienia:[],fakty:[],jezyk_klientow:[]};
    await ownStore.saveScreenScan(productId,up.body.id,scan);
    expect((await ownStore.researchScreens(productId))[0]).toMatchObject({id:up.body.id,scan});
    expect((await call('POST',`/api/products/${productId}/own/research-screens/${up.body.id}/delete`,{})).body).toEqual({ok:true});
    listed=(await call('GET',`/api/products/${productId}/own/research-screens`)).body.screens;expect(listed).toEqual([]);
    expect(await ownStore.researchScreens(productId)).toEqual([]);
  });

  it('angle z obietnicą z opinii klientów zapisuje oznaczenie do decyzji operatorki',async()=>{
    const s=await seedAngleSession();
    const saved=await ownStore.addAngles(productId,s,[{nazwa:'Migrena',bol:'Budzę się z bólem głowy.',obietnica:'Gryka może pomóc przy migrenie.',hook:'Migrena po nocy?',dla_kogo:'Osoby z migreną',z_opinii:true},
      {nazwa:'Kark',bol:'Sztywny kark rano.',obietnica:'Podparcie karku.',hook:'',dla_kogo:''}]);
    expect(saved.map(a=>a.z_opinii)).toEqual([true,false]);
    expect((await ownView(productId)).angles.map((a:any)=>a.z_opinii)).toEqual(expect.arrayContaining([true,false]));
  });

  it('usunięcie angle\'a z powodem: znika z listy, powód zostaje dla kolejnych propozycji',async()=>{
    const s=await seedAngleSession();
    const [a,b]=await ownStore.addAngles(productId,s,[{nazwa:'Kark rano',bol:'Sztywny kark rano.',obietnica:'Podparcie karku.',hook:'',dla_kogo:''},
      {nazwa:'Podróż',bol:'W hotelu budzę się z zesztywniałą szyją.',obietnica:'Wałek na drogę.',hook:'',dla_kogo:''}]);
    expect((await call('POST',`/api/products/${productId}/own/angles/${a.id}/delete`,{reason:'x'})).status).toBe(400);
    expect((await call('POST',`/api/products/${productId}/own/angles/${a.id}/delete`,{reason:'Zbyt podobny do innych — znowu kark'})).body).toEqual({ok:true});
    expect((await ownView(productId)).angles.map((x:any)=>x.id)).toEqual([b.id]);
    expect((await ownStore.rejectedAngles!(productId)).map(x=>[x.nazwa,x.excluded_reason])).toEqual([['Kark rano','Zbyt podobny do innych — znowu kark']]);
    expect((await call('POST',`/api/products/${productId}/own/angles/${a.id}/delete`,{reason:'Nie podoba mi się'})).status).toBe(409);
  });

  it('kolejka maszyny AI: widok pokazuje czekające zlecenie, od kiedy i czy to kontynuacja; po starcie znika',async()=>{
    const own={job:'variations',mode:'blisko',count:3,creative_id:randomUUID()};
    const sid=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'own','t','t',$3,'running') RETURNING id",[randomUUID(),productId,{options:{own}}])).rows[0].id;
    const since=new Date(Date.now()-16*60000).toISOString();
    const call=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,'stage_agent','agent-1','{}',true,'reserved',$2) RETURNING id",[sid,{runtime:'srodowisko',submitted_at:since,queued_since:new Date().toISOString(),execution:{previous_session:'sesja-wczoraj'}}])).rows[0].id;
    expect((await ownView(productId)).kolejka).toEqual({session_id:sid,since,minutes:16,continued:true,own,reason:null,retry_at:null,attempt:null});
    await baza().query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||jsonb_build_object('started_at',now()) WHERE id=$1",[call]);
    expect((await ownView(productId)).kolejka).toBeNull();
    // Czekające wznowienie po przeciążeniu modelu pokazuje się także po starcie tury.
    await baza().query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||jsonb_build_object('waiting_reason','model_overloaded','retry_at','2026-10-13T09:15:54Z','attempt',6) WHERE id=$1",[call]);
    expect((await ownView(productId)).kolejka).toMatchObject({session_id:sid,reason:'model_overloaded',retry_at:'2026-10-13T09:15:54Z',attempt:6});
    await baza().query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||jsonb_build_object('waiting_reason',null) WHERE id=$1",[call]);
    expect((await ownView(productId)).kolejka).toBeNull();
    await baza().query("UPDATE app_sessions SET status='cancelled' WHERE id=$1",[sid]);
  });

  it('kierunek pomysłu: angle wybrany w zleceniu, „Podobne” go dziedziczą, „inny angle” nie',async()=>{
    const [angle]=await ownStore.addAngles(productId,randomUUID(),[{nazwa:'Chłodna poduszka',bol:'Grzeje w nocy.',obietnica:'Chłodniej.',hook:'',dla_kogo:''}]);
    const sesja=async(own:any)=>(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,'own','t','t',$3,'completed',now()) RETURNING id",[randomUUID(),productId,{options:{own}}])).rows[0].id;
    const pomysl=async(sid:string,key:string)=>{const c=await ownStore.addConcept(productId,sid,{source:'research',slogan:key},key);const k=await ownStore.addCreative(productId,c.id,null,{sessionId:sid,jobKey:`render-${c.id}`});return {c,k};};
    const a=await pomysl(await sesja({job:'concepts',angle_id:angle.id}),'z-angle');
    const b=await pomysl(await sesja({job:'variations',mode:'blisko',creative_id:a.k.id}),'podobna');
    const x=await pomysl(await sesja({job:'variations',mode:'inny_angle',creative_id:a.k.id}),'inny-angle');
    const bez=await pomysl(await sesja({job:'concepts'}),'bez-angle');
    const view=await ownView(productId);const kierunek=(id:string)=>view.concepts.find((c:any)=>c.id===id)?.kierunek??null;
    expect(kierunek(a.c.id)).toEqual({id:angle.id,nazwa:'Chłodna poduszka'});expect(kierunek(b.c.id)).toEqual({id:angle.id,nazwa:'Chłodna poduszka'});
    expect(kierunek(x.c.id)).toBeNull();expect(kierunek(bez.c.id)).toBeNull();
    expect(typeof view.copy_favorites).toBe('number');
  });

  // Kreacje o tym samym bólu w jednym angle'u (sypialnia, kuchnia, łazienka = jeden angle).
  it(`„Pogrupuj angle'e”: AI łączy kreacje o tym samym bólu, panel liczy je pod jednym angle'em`,async()=>{
    const s=await seed('own',{summary:'x'});
    const pomysl=async(key:string,slogan:string,angleTxt:string)=>{const c=await ownStore.addConcept(productId,s,{source:'research',slogan,angle:angleTxt},key);
      const a=await saveAsset(productId,s,{name:`${key}.png`,mimeType:'image/png',bytes:Buffer.concat([png,Buffer.from(key)]),kind:'generated',metadata:{}});
      const k=await ownStore.addCreative(productId,c.id,null,{sessionId:s,jobKey:`render-${c.id}`});await ownStore.updateCreative(k.id,{status:'done',asset_id:a.id});return c;};
    const a=await pomysl('g1','Rano znowu woda na parapecie?','Osoba, która co rano ściera mokry parapet');
    const b=await pomysl('g2','Ścierasz parapet, a szyba i tak paruje?','Wycieranie parapetu nie rozwiązało problemu');
    const c=await pomysl('g3','Ciemne kropki w rogu za szafą?','Człowiek boi się zawilgocenia ściany');
    let prompt='';
    const d:any={reserve:async()=>({id:'krok'}),complete:async()=>{},discard:async()=>{},failCall:async()=>{},checkpoint:async()=>{},progress:async()=>{},imagePreview:async()=>'',
      fleet:{pytanie:async(t:any)=>{prompt=t.prompt;return {dane:{grupy:[{id:a.id,nazwa:'Mokry parapet rano',angle_id:'nieznany-angle'},{id:b.id,nazwa:'Mokry parapet rano',angle_id:null},{id:c.id,nazwa:'Wilgoć za szafą',angle_id:null},{id:randomUUID(),nazwa:'obca',angle_id:null}]}};}}};
    const wynik=await runAngleGroups({id:s,product_id:productId,input:{options:{own:{job:'angle_groups'}}}},d);
    expect(prompt).toContain('celuj w 3–6 grup');expect(prompt).toContain('Ścierasz parapet');
    expect(wynik).toMatchObject({grouped:3,summary:"Pogrupowano 3 kreacji w 2 angle'i."});
    const view=await ownView(productId);const k=(id:string)=>view.concepts.find((x:any)=>x.id===id)?.kierunek;
    expect(k(a.id)).toEqual({id:'grupa:mokry parapet rano',nazwa:'Mokry parapet rano'});expect(k(b.id)).toEqual(k(a.id));
    expect(k(c.id)).toEqual({id:'grupa:wilgoć za szafą',nazwa:'Wilgoć za szafą'});
    // Drugie kliknięcie nie pyta modelu, gdy wszystko jest pogrupowane.
    expect(await runAngleGroups({id:s,product_id:productId,input:{options:{own:{job:'angle_groups'}}}},{...d,fleet:{pytanie:async()=>{throw new Error('bez pytania');}}})).toMatchObject({grouped:0});
  });

  it('ulubione kreacje: serduszko przy własnej i przy kopii; kampania dostaje ulubione pierwsze',async()=>{
    const s=await seed('own',{summary:'x'});
    const plik=async(name:string)=>(await saveAsset(productId,s,{name,mimeType:'image/png',bytes:png,kind:'generated',metadata:{}})).id;
    const own=async(slogan:string,key:string)=>{const c=await ownStore.addConcept(productId,s,{source:'research',slogan,copy_pl:{headline:slogan}},key);
      const k=await ownStore.addCreative(productId,c.id,null,{sessionId:s,jobKey:`render-${c.id}`});await ownStore.updateCreative(k.id,{status:'done',asset_id:await plik(`${key}.png`)});return k;};
    const a=await own('Pierwsza','fav-a');const b=await own('Druga','fav-b');
    const kopia=await plik('kopia.png');
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now())",
      [randomUUID(),productId,{creatives:[{source_ad_id:7,asset_id:kopia,review:{publication_ready:true},copy_pl:{headline:'Kopia'}}]}]);
    expect((await call('POST',`/api/products/${productId}/own/creatives/${b.id}/favorite`,{value:true})).body).toEqual({ok:true});
    expect((await call('POST',`/api/products/${productId}/own/copy-favorites`,{asset_id:kopia,value:true})).body).toEqual({ok:true});
    expect((await call('GET',`/api/products/${productId}/own/copy-favorites`)).body).toEqual({asset_ids:[kopia]});
    expect((await ownView(productId)).creatives.find((c:any)=>c.id===b.id)?.ulubiona).toBe(true);
    const lista=await readyCreatives(productId);
    expect(lista.map(c=>[c.headline,c.favorite])).toEqual([['Druga',true],['Kopia',true],['Pierwsza',false]]);
    // Plik spoza naszych kreacji produktu nie zostanie ulubioną kopią.
    expect((await call('POST',`/api/products/${productId}/own/copy-favorites`,{asset_id:randomUUID(),value:true})).status).toBeGreaterThanOrEqual(400);
    await call('POST',`/api/products/${productId}/own/copy-favorites`,{asset_id:kopia,value:false});
    expect((await call('GET',`/api/products/${productId}/own/copy-favorites`)).body).toEqual({asset_ids:[]});
    expect(a.id).not.toBe(b.id);
  });

  // Bez osobnego przyjmowania: zdjęcie z samymi uwagami AI idzie do kampanii z uwagami jako informacją.
  it('zdjęcie z uwagami AI jest gotowe do kampanii bez przyjmowania; wada jakości i film bez odsłuchu nadal czekają',async()=>{
    const s=await seed('own',{summary:'x'});
    const own=async(key:string,mime:string,review:any)=>{const c=await ownStore.addConcept(productId,s,{source:'research',slogan:key,copy_pl:{headline:key}},key);
      const k=await ownStore.addCreative(productId,c.id,null,{sessionId:s,jobKey:`render-${c.id}`});
      const a=await saveAsset(productId,s,{name:`${key}.${mime.split('/')[1]}`,mimeType:mime,bytes:Buffer.concat([png,Buffer.from(key)]),kind:'generated',metadata:{}});
      await ownStore.updateCreative(k.id,{status:'done',asset_id:a.id,review});return a.id;};
    const uwagi=await own('uwagi-ai','image/png',{ready:false,issues:['Po poprawce autora: wałek wygląda jak okrągły'],source:'opus-review-after'});
    const jakosc=await own('wada-jakosci','image/png',{ready:false,issues:['inny produkt'],quality_blocked:true});
    const film=await own('film-bez-odsluchu','video/mp4',{ready:false,issues:['0:03 cień'],awaiting_listen:true});
    const lista=await readyCreatives(productId);
    expect(lista.find(x=>x.assetId===uwagi)?.notes).toEqual(['Po poprawce autora: wałek wygląda jak okrągły']);
    expect(lista.some(x=>x.assetId===jakosc)).toBe(false);expect(lista.some(x=>x.assetId===film)).toBe(false);
  });

  it('kopia filmu konkurencji bez odsłuchu: „Odsłuchałem — przyjmij” wpuszcza ją do kampanii, kopii z wadami nie',async()=>{
    const s=await seed('own',{summary:'x'});
    const plik=async(name:string)=>(await saveAsset(productId,s,{name,mimeType:'video/mp4',bytes:Buffer.concat([png,Buffer.from(name)]),kind:'generated',metadata:{}})).id;
    const czysta=await plik('kopia.mp4'),wadliwa=await plik('kopia-wada.mp4');expect(wadliwa).not.toBe(czysta);
    const sesja=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now()) RETURNING id",
      [randomUUID(),productId,{creatives:[
        {source_ad_id:900000101,media_type:'video',asset_id:czysta,review:{publication_ready:false,awaiting_listen:true,issues:[]},copy_pl:{headline:'Pompka'}},
        {source_ad_id:9,media_type:'video',asset_id:wadliwa,review:{publication_ready:false,awaiting_listen:true,issues:['15 s: logo konkurencji']}}]}])).rows[0].id;
    expect((await readyCreatives(productId)).some(x=>x.assetId===czysta)).toBe(false);
    expect((await call('POST',`/api/products/${productId}/own/copy-listened`,{asset_id:czysta})).body).toEqual({ok:true});
    const creatives=(await baza().query('SELECT result FROM app_sessions WHERE id=$1',[sesja])).rows[0].result.creatives;
    expect(creatives[0].review).toMatchObject({publication_ready:true,awaiting_listen:false,issues:[]});expect(creatives[0].review.listened_at).toBeTruthy();
    expect(creatives[1].review.publication_ready).toBe(false);
    expect((await readyCreatives(productId)).map(x=>x.assetId)).toContain(czysta);
    expect((await call('POST',`/api/products/${productId}/own/copy-listened`,{asset_id:czysta})).status).toBeGreaterThanOrEqual(400);
    expect((await call('POST',`/api/products/${productId}/own/copy-listened`,{asset_id:wadliwa})).status).toBeGreaterThanOrEqual(400);
    // „Obejrzałem i odsłuchałem — przyjmij mimo uwag”: człowiek ma ostatnie słowo, uwagi zostają.
    expect((await call('POST',`/api/products/${productId}/own/copy-listened`,{asset_id:czysta,despite_issues:true})).status).toBeGreaterThanOrEqual(400);
    expect((await call('POST',`/api/products/${productId}/own/copy-listened`,{asset_id:wadliwa,despite_issues:true})).body).toEqual({ok:true});
    const po=(await baza().query('SELECT result FROM app_sessions WHERE id=$1',[sesja])).rows[0].result.creatives[1].review;
    expect(po).toMatchObject({publication_ready:true,awaiting_listen:false,accepted_despite_issues:true,issues:['15 s: logo konkurencji']});
    expect((await readyCreatives(productId)).map(x=>x.assetId)).toEqual(expect.arrayContaining([czysta,wadliwa]));
    expect((await call('POST',`/api/products/${productId}/own/copy-listened`,{asset_id:wadliwa,despite_issues:true})).status).toBeGreaterThanOrEqual(400);
  });

  it('film bez odsłuchu: „Odsłuchałem — przyjmij” przyjmuje go do kampanii, inne kreacje i drugi klik odrzuca',async()=>{
    const s=await seed('own',{summary:'x'});
    const film=await saveAsset(productId,s,{name:'film.mp4',mimeType:'video/mp4',bytes:png,kind:'generated',metadata:{}});
    const c=await ownStore.addConcept(productId,s,{source:'research',slogan:'Kąpiel bez potopu',copy_pl:{headline:'Film'},medium:'wideo',aspect:'9:16'},'listen-film');
    const k=await ownStore.addCreative(productId,c.id,null,{sessionId:s,jobKey:'film-listen'});
    await ownStore.updateCreative(k.id,{status:'done',asset_id:film.id,review:{ready:false,issues:['0:12 cień na dłoni'],awaiting_listen:true,copy_job_id:'job'}});
    expect((await readyCreatives(productId)).some(x=>x.assetId===film.id)).toBe(false);
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/listened`,{})).body).toEqual({ok:true});
    const review=(await ownView(productId)).creatives.find((x:any)=>x.id===k.id)?.review;
    expect(review).toMatchObject({ready:true,awaiting_listen:false,issues:['0:12 cień na dłoni'],copy_job_id:'job'});expect(review.listened_at).toBeTruthy();
    expect((await readyCreatives(productId)).some(x=>x.assetId===film.id)).toBe(true);
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/listened`,{})).status).toBeGreaterThanOrEqual(400);
  });

  it('odsłuch nie przyjmuje filmu ze znanymi nierozwiązanymi wadami jakości',async()=>{
    const s=await seed('own',{summary:'x'});
    const film=await saveAsset(productId,s,{bytes:Buffer.from('test'),name:'blocked.mp4',mimeType:'video/mp4',kind:'generated'});
    const c=await ownStore.addConcept(productId,s,{source:'research',slogan:'Film z wadą',medium:'wideo',aspect:'9:16'},'blocked-film');
    const k=await ownStore.addCreative(productId,c.id,null,{sessionId:s,jobKey:'blocked-listen'});
    await ownStore.updateCreative(k.id,{status:'done',asset_id:film.id,review:{ready:false,awaiting_listen:true,quality_blocked:true,issues:['0:12 inny produkt']}});
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/listened`,{})).status).toBeGreaterThanOrEqual(400);
    expect((await readyCreatives(productId)).some(x=>x.assetId===film.id)).toBe(false);
    // Operator obejrzał i odsłuchał film, uwag AI nie potwierdza: przyjmuje mimo uwag, uwagi zostają.
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/listened`,{despite_issues:true})).body).toEqual({ok:true});
    const review=(await ownView(productId)).creatives.find((x:any)=>x.id===k.id)?.review;
    expect(review).toMatchObject({ready:true,awaiting_listen:false,quality_blocked:false,accepted_despite_issues:true,issues:['0:12 inny produkt']});
    expect((await readyCreatives(productId)).some(x=>x.assetId===film.id)).toBe(true);
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/listened`,{despite_issues:true})).status).toBeGreaterThanOrEqual(400);
  });

  it('zapisuje pochodzenie opisu i niezmienny kontekst sesji; ręczne użycie zostaje, wybór zdjęcia unieważnia opis',async()=>{
    const s=await seed('own',{summary:'x'});
    const photo=await saveAsset(productId,s,{name:'sku.png',mimeType:'image/png',bytes:png,kind:'source',metadata:{own_photo:true}});
    const f={photo_asset_id:photo.id,wyglad:'Open oval head',uzycie:'Held in hand',photo_manual:true,uzycie_manual:false,source_key:'key-1',source_basis:{policy:'sku_photo_v2',photo_asset_ids:[photo.id]}};
    await ownStore.saveFacts(productId,f);await ownStore.saveSessionFacts(productId,s,f);
    await setUsage(productId,'Ręczne użycie');
    expect(await ownStore.facts(productId)).toMatchObject({source_key:'key-1',source_basis:f.source_basis,uzycie:'Ręczne użycie',uzycie_manual:true});
    await ownStore.saveSessionFacts(productId,s,{...f,wyglad:'Must not replace snapshot'});
    expect(await ownStore.sessionFacts(productId,s)).toEqual(f);
    await setPhoto(productId,photo.id);
    expect(await ownStore.facts(productId)).toMatchObject({photo_manual:true,wyglad:null,source_key:null,source_basis:null,uzycie:'Ręczne użycie'});
    expect(await ownStore.sessionFacts(productId,s)).toEqual(f);
    await ownStore.saveFacts(productId,f);
    await ownStore.saveFacts(productId,{wyglad:'Changed outside the versioned flow'});
    expect(await ownStore.facts(productId)).toMatchObject({source_key:null,source_basis:null});
  });

  it('pomysły i kreacje: wznowienie tej samej sesji nie dubluje, „Cofnij” wraca do poprzedniej wersji',async()=>{
    const s=await seed('own',{summary:'x'});
    const a=await ownStore.addConcept(productId,s,{source:'research',slogan:'A'},'concept-0');
    const again=await ownStore.addConcept(productId,s,{source:'research',slogan:'A2'},'concept-0');
    const b=await ownStore.addConcept(productId,s,{source:'research',slogan:'B'},'concept-1');
    expect([again.id,again.slogan,b.numer]).toEqual([a.id,'A',2]);
    const k=await ownStore.addCreative(productId,a.id,null,{sessionId:s,jobKey:`render-${a.id}`});
    expect((await ownStore.addCreative(productId,a.id,null,{sessionId:s,jobKey:`render-${a.id}`})).id).toBe(k.id);
    const [v1,v2]=[randomUUID(),randomUUID()];
    await ownStore.updateCreative(k.id,{concept_id:b.id,status:'done',asset_id:v2,versions:[{asset_id:v1,concept_id:a.id,reason:'render'},{asset_id:v2,concept_id:b.id,reason:'pełna regeneracja'}],review:{ready:true,issues:[]}});
    await undoCreative(productId,k.id);
    expect(await ownStore.creative(k.id,productId)).toMatchObject({concept_id:a.id,asset_id:v1,versions:[{asset_id:v1,concept_id:a.id,reason:'render'}]});
    await expect(undoCreative(productId,k.id)).rejects.toThrow(/wcześniejszej wersji/);
    // Render przerwany razem ze zleceniem nie wisi jako „renderuje się”.
    await ownStore.updateCreative(k.id,{status:'rendering'});
    expect((await ownView(productId)).creatives[0]).toMatchObject({status:'done',error:'Render przerwany. Kliknij „Narysuj ponownie”.'});
  });

  it('trasy bez kosztu: zasady, „Do reklam”, opis działania, katalog i wgranie własnej kreacji',async()=>{
    const catalog=await call('GET','/api/own/catalog');
    expect(catalog.body.formats.length).toBeGreaterThan(20);expect(new Set(catalog.body.formats.map((f:any)=>f.medium))).toEqual(new Set(['obraz','wideo','karuzela']));expect(catalog.body.formats.some((f:any)=>f.instruction||f.tier==='F')).toBe(false);
    expect(catalog.body.devices.map((d:any)=>d.id)).toContain('czarny_charakter');
    const rule=await call('POST',`/api/products/${productId}/own/rules`,{tresc:'Pies stoi w wannie albo brodziku',kiedy:''});
    expect(rule).toMatchObject({status:201,body:{numer:1,aktywna:true}});
    expect((await call('PATCH',`/api/products/${productId}/own/rules/${rule.body.id}`,{aktywna:false})).body.aktywna).toBe(false);
    expect((await call('POST',`/api/products/${productId}/own/rules`,{tresc:'x'})).status).toBe(400);
    expect((await call('PUT',`/api/products/${productId}/own/usage`,{uzycie:'Rękawicę zakłada się na dłoń i przeciąga po tkaninie.'})).status).toBe(200);
    const form=new FormData();form.append('file',new File([png],'moja.png',{type:'image/png'}));form.append('aspect','1:1');form.append('opis','Kot na kanapie');
    const up=await call('POST',`/api/products/${productId}/own/upload`,form);
    expect(up.status).toBe(201);
    const bad=new FormData();bad.append('file',new File([png],'film.mp4',{type:'video/mp4'}));
    const odd=new FormData();odd.append('file',new File([png],'plik.gif',{type:'image/gif'}));
    expect((await call('POST',`/api/products/${productId}/own/upload`,odd)).body.error).toMatch(/PNG, JPEG, WebP albo film MP4/);
    expect((await call('POST',`/api/products/${productId}/own/creatives/${up.body.id}/for-ads`,{value:true})).status).toBe(200);
    const view=(await call('GET',`/api/products/${productId}/own`)).body;
    expect(view.rules).toHaveLength(1);expect(view.facts).toMatchObject({uzycie_manual:true});
    expect(view.concepts[0]).toMatchObject({source:'upload',angle:'Kot na kanapie',aspect:'1:1'});
    expect(view.creatives[0]).toMatchObject({status:'done',asset_id:up.body.asset_id,for_ads:true});
    expect(view.assets.find((a:any)=>a.id===up.body.asset_id)).toMatchObject({kind:'generated',metadata:{own_upload:true}});
    expect((await call('DELETE',`/api/products/${productId}/own/rules/${rule.body.id}`)).status).toBe(200);
    expect((await call('GET',`/api/products/${randomUUID()}/own`)).status).toBe(409);
  });

  it('serie, KPI z wynikami, wideo, zdjęcie produktu, odkładanie pomysłów, przerwanie i ustawienia',async()=>{
    const s1=await seed('own',{summary:'x'});
    const series=await ownStore.addSeries(productId,s1,{tryb:'nowe',medium:'wideo',cel:'Nowe angle'});
    expect((await ownStore.addSeries(productId,s1,{tryb:'nowe',medium:'wideo',cel:'inny'})).id).toBe(series.id);
    const c=await ownStore.addConcept(productId,s1,{source:'format',slogan:'S',medium:'wideo',seria_id:series.id,format_uzasadnienie:{powod:'P'}},'concept-0');
    expect(c).toMatchObject({medium:'wideo',seria_id:series.id,format_uzasadnienie:{powod:'P'}});
    const loose=await ownStore.addConcept(productId,s1,{source:'research',slogan:'Do odłożenia'},'concept-1');
    expect((await call('POST',`/api/products/${productId}/own/concepts/${loose.id}/set-aside`,{value:true})).status).toBe(200);
    expect((await ownStore.concept(loose.id,productId))!.excluded).toBe(true);
    const k=await ownStore.addCreative(productId,c.id,null,{sessionId:s1,jobKey:'render-x'});
    expect((await call('DELETE',`/api/products/${productId}/own/concepts/${c.id}`)).body.error).toMatch(/powstała z niego kreacja/);
    expect((await call('DELETE',`/api/products/${productId}/own/concepts/${loose.id}`)).status).toBe(200);
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/cancel`,{})).status).toBe(200);
    expect((await ownStore.creative(k.id,productId))!.cancel_requested).toBe(true);
    await ownStore.updateCreative(k.id,{status:'done',asset_id:randomUUID()});
    expect((await call('POST',`/api/products/${productId}/own/creatives/${k.id}/cancel`,{})).body.error).toMatch(/już się nie renderuje/);
    // KPI i wynik reklamy wpisany przez operatorkę: ocena jak w głównym panelu.
    expect((await call('PUT',`/api/products/${productId}/own/kpi`,{max_cpa:25,min_roas:null,min_zakupy:5,min_dni:3,waluta:'PLN',zapas:6})).status).toBe(200);
    expect((await call('PUT',`/api/products/${productId}/own/kpi`,{max_cpa:-1,min_roas:null,min_zakupy:5,min_dni:3,waluta:'PLN',zapas:6})).status).toBe(409);
    const day=new Date().toISOString().slice(0,10);
    const added=await call('POST',`/api/products/${productId}/own/results`,{creative_id:k.id,nazwa:'Reklama A',okno_od:day,okno_do:day,waluta:'PLN',wydatek:180,zakupy:9,przychod:560,dni:5});
    expect(added.status).toBe(201);
    expect((await call('POST',`/api/products/${productId}/own/results`,{creative_id:k.id,okno_od:day,okno_do:'2020-01-01',waluta:'PLN',wydatek:1,zakupy:1,przychod:1,dni:1})).status).toBe(400);
    let view=(await call('GET',`/api/products/${productId}/own`)).body;
    expect(view.kpi).toMatchObject({max_cpa:25,zapas:6});
    expect(view.wyniki[0]).toMatchObject({creative_id:k.id,numer:1,cpa:20,spelnia:true});
    expect(view.series[0]).toMatchObject({tryb:'nowe',medium:'wideo'});
    expect((await ownStore.evidence(productId)).wyniki[0].spelnia).toBe(true);
    expect((await call('PATCH',`/api/products/${productId}/own/results/${added.body.id}`,{creative_id:k.id,nazwa:'Reklama A',okno_od:day,okno_do:day,waluta:'PLN',wydatek:300,zakupy:9,przychod:560,dni:5})).status).toBe(200);
    view=(await call('GET',`/api/products/${productId}/own`)).body;
    expect(view.wyniki[0]).toMatchObject({spelnia:false,powod:'Koszt zakupu nie osiąga KPI.'});
    expect((await call('DELETE',`/api/products/${productId}/own/results/${added.body.id}`)).status).toBe(200);
    // Zdjęcie produktu: wgrane staje się zdjęciem na kreacjach, a wybór innego kasuje opis wyglądu.
    const photo=new FormData();photo.append('file',new File([png],'produkt.png',{type:'image/png'}));
    const up=await call('POST',`/api/products/${productId}/own/photo/upload`,photo);
    expect(up.status).toBe(201);
    view=(await call('GET',`/api/products/${productId}/own`)).body;
    expect(view.facts).toMatchObject({photo_asset_id:up.body.asset_id,photo_manual:true,wyglad:null});
    expect(view.photos.map((p:any)=>p.id)).toContain(up.body.asset_id);
    await ownStore.saveFacts(productId,{wyglad:'Grey glove'});
    expect((await call('PUT',`/api/products/${productId}/own/photo`,{asset_id:randomUUID()})).body.error).toMatch(/jedno ze zdjęć/);
    expect((await call('PUT',`/api/products/${productId}/own/photo`,{asset_id:up.body.asset_id})).status).toBe(200);
    expect((await ownStore.facts(productId))!.wyglad).toBeNull();
    // Wideo: kreacja z materiałem „wideo”, format kadru i długość z przeglądarki.
    const film=new FormData();film.append('file',new File([png],'film.mp4',{type:'video/mp4'}));film.append('aspect','9:16');film.append('czas','14.24');
    const v=await call('POST',`/api/products/${productId}/own/upload`,film);
    expect(v.status).toBe(201);
    view=(await call('GET',`/api/products/${productId}/own`)).body;
    expect(view.concepts.find((x:any)=>x.source==='upload')).toMatchObject({medium:'wideo',aspect:'9:16'});
    expect(view.assets.find((a:any)=>a.id===v.body.asset_id)).toMatchObject({mime_type:'video/mp4',metadata:{rodzaj:'wideo',czas_trwania_s:14.2}});
    // Wiedza o hakach: własna wersja albo domyślna z głównego panelu.
    expect((await call('GET','/api/own/settings')).body).toMatchObject({hook_strategy:null});
    await call('PUT','/api/own/settings',{hook_strategy:'Moja wiedza o hakach'});
    expect(await ownStore.setting('hook_strategy')).toBe('Moja wiedza o hakach');
    await call('PUT','/api/own/settings',{hook_strategy:''});
    expect(await ownStore.setting('hook_strategy')).toBeNull();
  });

  it('biblioteka inspiracji: wspólna dla niszy, obraz kopiowany do innego produktu, usuwanie z biblioteki i nisze z ostatniego pobrania',async()=>{
    const other='00000000-0000-4000-8000-0000000000a3';
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,2,'Szczotka','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[other,searchId]);
    const s=await seed('own',{summary:'x'});
    const a=await saveAsset(productId,s,{bytes:png,name:'inspiracja-101',mimeType:'image/png',kind:'source',sourceUrl:'https://cdn.example/101.png',metadata:{rights:'internal_analysis_only'}});
    const item={ad_id:'101',brand_name:'PetCo',title:'Hair gone',body:'b',media_url:'https://cdn.example/101.png',share_url:null,performance_score:88,score_title:'winning',days_active:40,asset_id:a.id};
    expect(await ownStore.saveInspirations('5','Zwierzęta',s,[item,{...item,ad_id:'102',performance_score:91}])).toBe(2);
    expect(await ownStore.saveInspirations('5','Zwierzęta',s,[item])).toBe(0);
    const lib=await ownStore.inspirations('5');
    expect(lib.map(i=>[i.ad_id,i.performance_score])).toEqual([['102',91],['101',88]]);
    // Drugi produkt tej samej niszy dostaje kopię obrazu jako własny plik — raz.
    const s2=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'own','t','t','{}','completed') RETURNING id",[randomUUID(),other])).rows[0].id;
    const copy=await ownStore.inspirationAsset(other,s2,lib[1]);
    expect(copy).not.toBe(a.id);
    expect((await baza().query('SELECT product_id,kind,metadata FROM app_assets WHERE id=$1',[copy])).rows[0]).toMatchObject({product_id:other,kind:'source',metadata:{inspiration_id:lib[1].id,rights:'internal_analysis_only'}});
    expect(await ownStore.inspirationAsset(other,s2,lib[1])).toBe(copy);
    expect(await ownStore.inspirationAsset(productId,s,lib[1])).toBe(a.id);
    // Nisza produktu i widok: biblioteka, a przy pomyśle — skąd jego wygląd.
    await ownStore.saveFacts(productId,{uzycie:'Na dłoń',uzycie_manual:true});
    await ownStore.saveNiche(productId,{key:'5',name:'Zwierzęta',queries:['pet hair remover']});
    expect(await ownStore.niche(productId)).toEqual({key:'5',name:'Zwierzęta',queries:['pet hair remover']});
    expect(await ownStore.facts(productId)).toMatchObject({uzycie:'Na dłoń',uzycie_manual:true});
    await ownStore.addConcept(productId,s,{source:'research',slogan:'A',inspiration_ref:`lib:${lib[1].id}`,pattern_asset_id:a.id,naglowek_test:{jasny:true,przeszedl:true}});
    await ownStore.addConcept(productId,s,{source:'research',slogan:'B',visual_style:'mem'});
    await ownStore.addConcept(productId,s,{source:'pattern',slogan:'C',inspiration_ref:'ad:7'});
    const view:any=(await call('GET',`/api/products/${productId}/own`)).body;
    expect(view.inspiration.niche).toEqual({key:'5',name:'Zwierzęta',queries:['pet hair remover']});
    expect(view.inspiration.items.map((i:any)=>i.brand_name)).toEqual(['PetCo','PetCo']);expect(view.inspiration.items[0].body).toBeUndefined();
    expect(view.concepts.map((c:any)=>c.wyglad)).toEqual(['Układ z reklamy konkurencji (zakładka Reklamy)','Styl: Mem','Układ z reklamy PetCo (biblioteka niszy)']);
    expect(view.concepts[2].naglowek_test).toEqual({jasny:true,przeszedl:true});
    // „Usuń z biblioteki” działa dla całej niszy; „Przywróć” oddaje reklamę.
    expect((await call('POST',`/api/own/inspirations/${lib[0].id}/exclude`,{})).status).toBe(200);
    expect((await ownStore.inspirations('5')).map(i=>i.ad_id)).toEqual(['101']);
    await call('POST',`/api/own/inspirations/${lib[0].id}/restore`,{});
    expect(await ownStore.inspirations('5')).toHaveLength(2);
    expect((await call('POST',`/api/own/inspirations/${randomUUID()}/exclude`,{})).status).toBe(409);
    // Lista nisz do zmiany: z ostatniego pobrania, bez nowego wywołania GetHookd.
    expect((await call('GET','/api/own/niches')).body).toEqual({niches:[]});
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result) VALUES($1,'gethookd_niches','f','{}',false,'complete',$2)",[s,{used_credits:0,data:[{id:5,name:'Pets',children:[{id:51,name:'Dogs'}]}]}]);
    expect((await call('GET','/api/own/niches')).body).toEqual({niches:[{id:'5',name:'Pets'},{id:'51',name:'Pets › Dogs'}]});
  });
});
