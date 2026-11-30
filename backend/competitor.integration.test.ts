import { researchProductBasis } from './research-source';
// „Na czyich reklamach się wzorujemy?” przy własnym produkcie (reklamy konkurencji
// wywracały się „Podaj markę…”, a „Wznów” robiło to samo) i odblokowanie operacji przerwanej restartem.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { refusedBeforeStart, settleProviderNotStarted, stuckProviderOps } from './copy-video-api';
import { addExtraBrand, chooseSourceBrand, competitorInput, createManualProduct, removeExtraBrand, setCompetitor } from './manual-create';
import { EXTRA_BRAND_UNITS, interleaveByBrand, noCompetitorFound, ORPHANED_CALL, resumeSession, sessionRow, prepareCopySources, createStage, getSession, getProduct, getStages, recoverStale, researchOutdated, validateResult, workerTick } from './workflow';
import { missingResponseRecoveryInfo } from './response-recovery';
import { queryResponse } from './test-fixtures/srodowisko';

describe('competitorInput: nazwa, sklep albo reklama GetHookd',()=>{
  it('nazwa marki zostaje nazwą',()=>expect(competitorInput('  Pelto ')).toEqual({query:'Pelto',ad_id:null}));
  it('adres sklepu — szukamy po domenie, także bez https i z www',()=>{
    expect(competitorInput('https://www.pelto.example/products/pet-hair-remover?v=1')).toEqual({query:'pelto.example',ad_id:null});
    expect(competitorInput('pelto.example')).toEqual({query:'pelto.example',ad_id:null});
  });
  it('link do reklamy w GetHookd — numer reklamy',()=>{
    expect(competitorInput('https://app.gethookd.ai/share/ad/10000001?signature=abc')).toEqual({query:'reklama GetHookd 10000001',ad_id:10000001});
    expect(()=>competitorInput('https://app.gethookd.ai/explore')).toThrow(/nie ma numeru reklamy/);
  });
  it('Facebook i AliExpress dostają wyjaśnienie zamiast ślepego szukania',()=>{
    expect(()=>competitorInput('https://www.facebook.com/ads/library/?id=123')).toThrow(/Facebooka/);
    expect(()=>competitorInput('https://pl.aliexpress.com/item/1005006123456789.html')).toThrow(/dostawca/);
    expect(()=>competitorInput('a')).toThrow(/od 2 do 300/);
  });
});

const enabled=!!process.env.TEST_DATABASE_URL;
describe.skipIf(!enabled)('marka konkurencji i przerwane operacje',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.GETHOOKD_AI_TOKEN='test';await initDb();});
  beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  afterAll(async()=>{await closeDb();});
  const evidence=async(id:string)=>(await baza().query('SELECT evidence,brand_name FROM ai_product_search_results WHERE id=$1',[id])).rows[0];
  let n=0;const manual=(name:string)=>createManualProduct({name,aliexpress_url:`https://www.aliexpress.com/item/100500${String(++n).padStart(10,'0')}.html`},[]);
  const ads=async(id:string)=>(await baza().query("SELECT status,input->'product'->'evidence'->'brand' AS brand FROM app_sessions WHERE product_id=$1 AND stage='ads' ORDER BY created_at",[id])).rows;

  it('wpisana konkurencja zapisuje się przy produkcie i od razu rusza pobieranie reklam',async()=>{
    const p=await manual('Lampka do czytania');
    await setCompetitor(p.id,'https://app.gethookd.ai/share/ad/10000001?signature=abc');
    const row=await evidence(p.id);
    expect(row.evidence.brand).toEqual({id:null,name:null,query:'reklama GetHookd 10000001',ad_id:10000001});
    expect(row.evidence.manual).toBe(true);
    const [s]=await ads(p.id);
    expect(s.status).toBe('queued');
    expect(s.brand.ad_id).toBe(10000001);
  });

  it('produkt z wyszukiwania: można wskazać inną markę i wrócić do marki reklamy źródłowej',async()=>{
    const {id}=await manual('Rękawica');
    await baza().query(`UPDATE ai_product_search_results SET brand_name='Pelto',evidence=(evidence-'manual')||'{"brand":{"id":900001,"name":"Pelto"}}' WHERE id=$1`,[id]);
    await setCompetitor(id,'Sierstop');
    let row=await evidence(id);
    expect(row.brand_name).toBe('Pelto');
    expect(row.evidence.brand).toEqual({id:900001,name:'Pelto'});
    expect(row.evidence.competitor).toEqual({id:null,name:null,query:'Sierstop',ad_id:null});
    let sessions=await ads(id);
    expect(sessions.map(s=>s.status)).toEqual(['queued']);
    // Kilka marek o tej nazwie: wybór zapisuje się jako konkurencja, marka źródłowa zostaje.
    await baza().query("UPDATE app_sessions SET status='completed',result=$2,finished_at=now() WHERE product_id=$1 AND stage='ads'",[id,{summary:'Wybierz markę do wzorowania.',ads:[],brand_candidates:[{id:77,name:'Sierstop'},{id:78,name:'Sierstop Pets'}]}]);
    await chooseSourceBrand(id,{brand_id:78,brand_name:'Sierstop Pets'});
    row=await evidence(id);
    expect(row.brand_name).toBe('Pelto');
    expect(row.evidence.competitor).toMatchObject({id:78,name:'Sierstop Pets',query:'Sierstop'});
    await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE product_id=$1 AND stage='ads' AND status='queued'",[id]);
    await setCompetitor(id,'',true);
    row=await evidence(id);
    expect(row.evidence.competitor).toBeUndefined();
    expect(row.evidence.brand).toEqual({id:900001,name:'Pelto'});
    sessions=await ads(id);
    expect(sessions.at(-1)?.status).toBe('queued');
    expect(sessions.at(-1)?.brand).toEqual({id:900001,name:'Pelto'});
    await expect(setCompetitor(id,'',true)).rejects.toThrow(/już wzoruje się/);
  });

  it('autopilot po zatwierdzeniu marki nie uruchamia reklam bez wskazanej konkurencji',async()=>{
    const p=await manual('Poduszka gryczana');
    await baza().query("DELETE FROM app_sessions WHERE product_id=$1",[p.id]);
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",
      [randomUUID(),p.id,{name:'Marka',approval:{status:'approved',auto_copy:true}}]);
    const r=await prepareCopySources(p.id);
    expect(r?.started).toEqual(['store']);
    expect(await ads(p.id)).toEqual([]);
    // Po wpisaniu konkurencji reklamy ruszają.
    await setCompetitor(p.id,'Sleepwell');
    expect((await ads(p.id)).map(s=>s.status)).toEqual(['queued']);
  });

  it('operacja przerwana restartem przestaje blokować etap: operatorka może ją potwierdzić „Wznów”',async()=>{
    const p=await manual('Rękawica');
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,message,step,max_steps,budget_usd,reserved_usd,finished_at,updated_at)
      VALUES($1,$2,'own','t','t','{}','interrupted','Proces został przerwany.',6,40,20,2,now()-interval '10 minutes',now()-interval '10 minutes') RETURNING *`,[randomUUID(),p.id])).rows[0];
    const orphan=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd) VALUES($1,'inspect_media','qa-6','{}',true,'reserved',0.05) RETURNING id",[s.id])).rows[0].id;
    // Zlecenie z uchwytem u dostawcy odbiera osobna ścieżka — tego nie ruszamy.
    const handled=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,provider_checkpoint) VALUES($1,'generate_video','v-1','{}',true,'reserved',1,'{\"operation_id\":\"op-1\"}') RETURNING id",[s.id])).rows[0].id;
    const before=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[s.id])).rows;
    expect(missingResponseRecoveryInfo(s,before.filter(c=>c.id===orphan)).can_continue_after_missing_response).toBe(false);
    await recoverStale();
    const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[s.id])).rows;
    const byId=Object.fromEntries(calls.map(c=>[c.id,c]));
    expect(byId[orphan]).toMatchObject({status:'uncertain',error:ORPHANED_CALL});
    expect(byId[handled].status).toBe('reserved');
    const info=missingResponseRecoveryInfo(s,[byId[orphan]]);
    expect(info).toMatchObject({can_continue_after_missing_response:true,missing_response_call_ids:[orphan]});
  });

  it('świeżo przerwana sesja: chwilę czekamy, zanim uznamy operację za porzuconą',async()=>{
    const p=await manual('Filtr');
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,'own','t','t','{}','interrupted',now()) RETURNING id`,[randomUUID(),p.id])).rows[0];
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd) VALUES($1,'generate_image','r-1','{}',true,'reserved',0.2)",[s.id]);
    await recoverStale();
    expect((await baza().query('SELECT status FROM app_calls WHERE session_id=$1',[s.id])).rows[0].status).toBe('reserved');
  });

  // Własny produkt bez konkurencji: panel sam szuka marek.
  const withSupplier=async(name:string,title:string)=>{
    const p=await manual(name);await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now())",[randomUUID(),p.id,{summary:'s',selected_product:{ready:true,details:{title}}}]);
    return p;
  };
  const fleetAndGethookd=(ads:(q:string)=>any[])=>{const seen:{queries:string[];prompts:string[]}={queries:[],prompts:[]};
    vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{const body=JSON.parse(init.body);
      if(String(url).endsWith('/v1/queries')){seen.prompts.push(body.prompt);return queryResponse({queries:['Faucet Extender','kitchen faucet sprayer','faucet']});}
      const q=String(body.params?.arguments?.query??body.params?.query??'');seen.queries.push(q);
      return Response.json({result:{content:[{type:'text',text:JSON.stringify({data:ads(q),used_credits:.3,remaining_credits:5})}]}});}));
    return seen;};
  // Pytania do modelu idą przez środowisko wykonawcze; podpinamy je po createStage, żeby etap reklam szedł dotychczasową pętlą.
  const viaEnvironment=()=>{vi.stubEnv('SRODOWISKO_URL','http://fleet.test');vi.stubEnv('SRODOWISKO_API_KEY','test');};
  const ad=(id:number,brand:number,name:string)=>({id,brand:{id:brand,name},landing_page:`https://${name.toLowerCase()}.com/p`,performance_score:80,days_active:40});

  it('bez wpisanej konkurencji panel sam znajduje marki reklamujące podobny produkt i daje je do wyboru',async()=>{
    const p=await withSupplier('Przedłużka kranu','Rotating Tap Extender Splash Guard Twin Mode Kitchen Aerator');
    const seen=fleetAndGethookd(q=>q.includes('faucet extender')?[ad(1,5,'Splashy'),ad(2,5,'Splashy'),ad(3,6,'FlowPro')]:[]);
    const created=await createStage(p.id,'ads',{request_id:randomUUID()});viaEnvironment();await workerTick();
    const s=await getSession(created.id);
    expect(s.status).toBe('partial');
    expect(s.result).toMatchObject({auto_search:true,brand_query:'faucet extender'});
    expect(s.result.brand_candidates.map((c:any)=>c.name)).toEqual(['Splashy','FlowPro']);
    expect(seen.prompts[0]).toContain('Rotating Tap Extender Splash Guard');
    expect(seen.queries).toEqual(['faucet extender']);
  });

  it('gdy GetHookd nic nie ma po trzech frazach — jasna prośba o wpisanie marki',async()=>{
    const p=await withSupplier('Poduszka gryczana','Buckwheat Husk Pillow Insert Classic');
    const seen=fleetAndGethookd(()=>[]);
    const created=await createStage(p.id,'ads',{request_id:randomUUID()});viaEnvironment();await workerTick();
    const s=await getSession(created.id);
    expect(s.status).toBe('failed');expect(s.error).toBe(noCompetitorFound(['faucet extender','kitchen faucet sprayer','faucet']));
    expect(s.error).toContain('(szukano: „faucet extender”, „kitchen faucet sprayer”, „faucet”)');
    expect(seen.queries).toEqual(['faucet extender','kitchen faucet sprayer','faucet']);
  });

  // Konto marki z Instagrama: to jest marka konkurencji — bez „Brakuje marki konkurencji” i bez listy do wyboru.
  const withInstagram=async(name:string,extra:Record<string,unknown>={})=>{
    const p=await manual(name);await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    await baza().query(`UPDATE ai_product_search_results SET landing_page='https://sofaridge.example/products/puzzle-table',evidence=evidence||$2::jsonb WHERE id=$1`,[p.id,{source:'instagram',brand:{id:null,name:'Sofaridge',query:'Sofaridge'},
      instagram_source:{handle:'sofaridge.example',profile_url:'https://www.instagram.com/sofaridge.example/',verified_product:true,confidence:'high',source:'search_scroll'},instagram:{store:{url:'https://sofaridge.example/products/puzzle-table',confirmed:true}},...extra}]);
    return p;
  };
  it('produkt z kontem Instagram bez marki w GetHookd: marką jest konto, wynik bez prośby o markę konkurencji',async()=>{
    const p=await withInstagram('Stolik do puzzli');
    const seen=fleetAndGethookd(()=>[ad(9,77,'Other')]);
    const created=await createStage(p.id,'ads',{request_id:randomUUID()});viaEnvironment();await workerTick();
    const s=await getSession(created.id);
    expect(s.error??null).toBeNull();expect(s.result.brand_candidates).toBeUndefined();
    expect(s.result.summary).toContain('@sofaridge.example');expect(s.result.warnings.join(' ')).toContain('W GetHookd nie ma jednoznacznej marki @sofaridge.example');
    // Najpierw domena potwierdzonego sklepu, potem nazwa i konto.
    expect(seen.queries).toEqual(['sofaridge.example','Sofaridge']);
    expect((await evidence(p.id)).evidence.brand.id).toBeNull();
  });
  it('produkt z kontem Instagram i jednoznaczną marką w GetHookd (domena sklepu): pobieramy też jej płatne reklamy',async()=>{
    const p=await withInstagram('Stolik do puzzli 2');
    const seen=fleetAndGethookd(q=>q==='sofaridge.example'?[{...ad(11,88,'Sofaridge'),landing_page:'https://sofaridge.example/products/puzzle-table'}]:[]);
    await createStage(p.id,'ads',{request_id:randomUUID()});viaEnvironment();await workerTick();
    expect(seen.queries[0]).toBe('sofaridge.example');
    expect((await evidence(p.id)).evidence.brand).toMatchObject({id:88,name:'Sofaridge',query:'sofaridge.example'});
  });
  it('autopilot po zatwierdzeniu marki: produkt z kontem Instagram ma konkurencję i szuka też w internecie',async()=>{
    const p=await withInstagram('Stolik do puzzli 3',{brand:{id:null,name:null,query:null}});
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),p.id,{name:'M',approval:{status:'approved',auto_copy:true}}]);
    expect((await prepareCopySources(p.id))?.started).toEqual(['ads','store']);
    expect((await baza().query("SELECT input->'options'->>'ads_internet' AS web FROM app_sessions WHERE product_id=$1 AND stage='ads'",[p.id])).rows[0].web).toBe('true');
  });
  it('autopilot uruchamia reklamy, gdy jest z czego szukać (tytuł oferty AliExpress)',async()=>{
    const p=await withSupplier('Ręcznik','Dog Bath Towel Microfiber');
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),p.id,{name:'M',approval:{status:'approved',auto_copy:true}}]);
    expect((await prepareCopySources(p.id))?.started).toEqual(['ads','store']);
  });

  it('pytanie przerwane restartem panelu wznawia się samo (najwyżej 3 próby, auto-recovery.ts)',async()=>{
    const p=await manual('Rękawica 2');
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,reserved_usd,finished_at,updated_at,auto_retries,deadline_at)
      VALUES($1,$2,'own','t','t','{"options":{"own":{"job":"concepts"}}}','interrupted',6,40,20,2,now()-interval '5 minutes',now()-interval '5 minutes',0,now()+interval '1 hour') RETURNING id`,[randomUUID(),p.id])).rows[0];
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,'inspect_media','qa-6','{}',true,'uncertain',0.05,$2,now()-interval '5 minutes')",[s.id,ORPHANED_CALL]);
    const tired=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,reserved_usd,finished_at,auto_retries)
      VALUES($1,$2,'research','t','t','{}','interrupted',6,40,20,2,now()-interval '5 minutes',3) RETURNING id`,[randomUUID(),p.id])).rows[0];
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,'agent_step','s-6','{}',true,'uncertain',0.25,$2,now())",[tired.id,ORPHANED_CALL]);
    await recoverStale();
    const row=(await baza().query("SELECT s.status,s.auto_retries,s.message,s.unknown_cost,(SELECT status FROM app_calls WHERE session_id=s.id) AS call FROM app_sessions s WHERE id=$1",[s.id])).rows[0];
    expect(row).toMatchObject({status:'queued',auto_retries:1,call:'abandoned',unknown_cost:true,message:'Ponawiam automatycznie (próba 1/3): aplikacja zrestartowała się w trakcie pracy.'});
    expect((await baza().query('SELECT status FROM app_sessions WHERE id=$1',[tired.id])).rows[0].status).toBe('interrupted');
  });

  it('zlecenie kreacji z urwaną odpowiedzią i natychmiastowym „overloaded” wznawia się samo',async()=>{
    const p=await manual('Filtr 9');
    const stream='stream error: stream disconnected before completion: stream closed before response.completed';
    const busy='Our servers are currently overloaded. Please try again later.';
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,reserved_usd,error,finished_at,updated_at,auto_retries,deadline_at)
      VALUES($1,$2,'own','t','t','{"options":{"own":{"job":"concepts","count":5}}}','interrupted',6,200,20,8,$3,now()-interval '5 minutes',now()-interval '5 minutes',0,now()+interval '1 hour') RETURNING id`,[randomUUID(),p.id,stream])).rows[0];
    for(const [tool,f,error] of [['own_step','k1',stream],['own_step','k2',busy],['own_step','k3',busy],['inspect_media','q1',`Ocena wizualna floty HTTP 502: ${busy} Wynik płatnej operacji niepewny.`]])
      await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,$2,$3,'{}',true,'uncertain',1,$4,now()-interval '5 minutes')",[s.id,tool,f,error]);
    // Ta sama mieszanka poza własnymi kreacjami (np. ocena logo) nadal czeka na „Wznów” operatorki.
    const logo=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,reserved_usd,error,finished_at,auto_retries)
      VALUES($1,$2,'brand','t','t','{}','interrupted',6,40,20,2,$3,now()-interval '5 minutes',0) RETURNING id`,[randomUUID(),p.id,stream])).rows[0];
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,'inspect_media','l1','{}',true,'uncertain',0.05,$2,now()-interval '5 minutes')",[logo.id,busy]);
    await recoverStale();
    const row=(await baza().query("SELECT status,auto_retries,message FROM app_sessions WHERE id=$1",[s.id])).rows[0];
    expect(row).toMatchObject({status:'queued',auto_retries:1,message:'Ponawiam automatycznie (próba 1/3): odpowiedź AI urwała się w trakcie.'});
    expect((await baza().query("SELECT array_agg(DISTINCT status) AS st FROM app_calls WHERE session_id=$1",[s.id])).rows[0].st).toEqual(['abandoned']);
    expect((await baza().query('SELECT status FROM app_sessions WHERE id=$1',[logo.id])).rows[0].status).toBe('interrupted');
  });

  it('zdjęcie produktu w nagłówku i na liście to wybrany produkt AliExpress, gdy jest',async()=>{
    const p=await manual('Suszarka 2');await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    const sess=async(stage:string,result:any)=>(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,result)
      VALUES($1,$2,$3,'t','t','{}','completed',1,40,20,$4) RETURNING id`,[randomUUID(),p.id,stage,result])).rows[0].id;
    const asset=async(session:string,kind:string,name:string,purpose?:string)=>(await baza().query(`INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,metadata)
      VALUES($1,$2,$3,$4,'image/jpeg',1,$5,$6,$7) RETURNING id`,[p.id,session,kind,name,randomUUID().replace(/-/g,''),randomUUID(),purpose?{purpose}:{}])).rows[0].id;
    const media=await sess('media',{});const original=await asset(media,'source','oryginal.jpg');
    expect(await getProduct(p.id)).toMatchObject({image_url:`/api/assets/${original}`,image_from_supplier:false});
    const sup=await sess('supplier',{selected_product:{ready:true,original_is_different_product:true}});
    const ali=await asset(sup,'source','ali.jpg');
    await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,selected_image_asset_id}',to_jsonb($2::text)) WHERE id=$1",[sup,ali]);
    expect(await getProduct(p.id)).toMatchObject({image_url:`/api/assets/${ali}`,image_from_supplier:true});
    // Nowsza próba dostawcy bez wybranego zdjęcia nie zabiera zdjęcia wybranego produktu.
    await baza().query("UPDATE app_sessions SET created_at=now()-interval '1 hour' WHERE id=$1",[sup]);
    await sess('supplier',{selected_product:{selected_image_asset_id:'nie-ma-takiego'}});
    expect((await getProduct(p.id)).image_url).toBe(`/api/assets/${ali}`);
  });

  it('research sprzed wyboru produktu z AliExpress jest nieaktualny i można go zrobić od nowa; aktualny — nie (suszarka)',async()=>{
    const ali={ready:true,product_id:'1005000000000106',sku_id:'1',original_is_different_product:true};
    expect(researchOutdated(undefined,ali)).toMatch(/zanim wybrano produkt z AliExpress/);
    expect(researchOutdated({...ali,product_id:'999'},ali)).toMatch(/innej oferty AliExpress/);
    expect(researchOutdated({...ali,sku_id:'2'},ali)).toBeNull();
    expect(researchOutdated(undefined,{ready:false})).toBeNull();
    const p=await manual('Suszarka 3');await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    const sess=async(stage:string,input:any,result:any,ago:string)=>(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,result,created_at,finished_at)
      VALUES($1,$2,$3,'t','t',$4,'completed',1,40,20,$5,now()-$6::interval,now()-$6::interval) RETURNING id`,[randomUUID(),p.id,stage,input,result,ago])).rows[0].id;
    await sess('research',{},{documents:{},key_facts:{audience:'narciarze'}},'3 days');
    await sess('supplier',{},{selected_product:ali},'2 days');
    expect((await getStages(p.id)).find(x=>x.key==='research')).toMatchObject({outdated:expect.stringMatching(/zanim wybrano produkt z AliExpress/)});
    const redo=await createStage(p.id,'research',{request_id:randomUUID()});
    expect(redo).toMatchObject({created:true});
    // Research zrobiony z tej oferty AliExpress: nieaktualnego już nie ma i drugi raz go nie robimy.
    await baza().query("UPDATE app_sessions SET status='completed',result=$2,finished_at=now() WHERE id=$1",[redo.id,{documents:{},product_basis:researchProductBasis(ali)}]);
    expect((await getStages(p.id)).find(x=>x.key==='research') as any).not.toHaveProperty('outdated');
    await expect(createStage(p.id,'research',{request_id:randomUUID()})).rejects.toThrow(/już gotowy/);
  });

  it('zlecenie Higgsfield bez numeru zadania, którego maszyna nie rozliczyła: operatorka zamyka je jako nieprzyjęte (filtr)',async()=>{
    const p=await manual('Filtr 10');await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,message,finished_at)
      VALUES($1,$2,'creatives','t','t','{}','interrupted',3,40,20,'Zapisano bieżącą operację; kontynuacja po aktualizacji aplikacji.',now()-interval '2 days') RETURNING id`,[randomUUID(),p.id])).rows[0];
    const op=async(fp:string,status:string,ago:string,extra:{result?:any;checkpoint?:any}={})=>(await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,result,provider_checkpoint,created_at)
      VALUES($1,'copy_provider',$2,$3,true,$4,2,$5,$6,now()-$7::interval) RETURNING id`,[s.id,fp,{kind:'video',provider:'higgsfield',model:'seedance_2_5'},status,extra.result??null,extra.checkpoint??null,ago])).rows[0].id;
    await op('copy:a:video-main-v1','failed','2 days 30 minutes',{result:{ok:false,error:{message:'Error starting generation: Out of credits in the selected workspace.'}}});
    const stuck=await op('copy:b:video-seg-1','reserved','2 days');
    await op('copy:c:video-seg-2','reserved','2 days',{checkpoint:{provider_id:'job-1'}});
    const ops=await stuckProviderOps(s.id);
    expect(ops.map(o=>o.id)).toEqual([stuck]);
    expect(ops[0]).toMatchObject({model:'seedance_2_5',provider:'higgsfield',kind:'video'});
    expect(ops[0].refusals).toEqual([]);
    await settleProviderNotStarted(s.id,stuck);
    expect((await baza().query('SELECT status,cost_usd FROM app_calls WHERE id=$1',[stuck])).rows[0]).toMatchObject({status:'failed',cost_usd:'0'});
    expect((await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='controller'",[s.id])).rows[0].result).toMatchObject({operator:'provider_not_started',call_id:stuck});
    expect(await stuckProviderOps(s.id)).toEqual([]);
    await expect(settleProviderNotStarted(s.id,stuck)).rejects.toThrow(/nie czeka już/);
    // Świeża rezerwacja albo praca, która trwa, nie dostaje przycisku.
    const fresh=await op('copy:d:video-seg-3','reserved','10 minutes');expect(await stuckProviderOps(s.id)).toEqual([]);
    await baza().query("UPDATE app_calls SET created_at=now()-interval '1 day' WHERE id=$1",[fresh]);await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[s.id]);
    expect(await stuckProviderOps(s.id)).toEqual([]);
  });

  it('nowa marka widzi kolory innych naszych marek, a wybrać można tylko istniejącą paletę',async()=>{
    const p=await manual('Szczotka 2');const other=await manual('Kran 2');
    for(const id of [p.id,other.id])await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[id]);
    const sess=async(product:string,stage:string,result:any)=>(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,result,finished_at)
      VALUES($1,$2,$3,'t','t','{}','completed',1,40,20,$4,now()) RETURNING id`,[randomUUID(),product,stage,result])).rows[0].id;
    await sess(other.id,'brand',{name:'Tervo',palette:{primary:'#146B73',accent:'#E9AD54'}});
    await sess(p.id,'supplier',{selected_product:{ready:true,product_id:'1'}});
    await sess(p.id,'research',{key_facts:{audience:'a'}});
    const created=await createStage(p.id,'brand',{request_id:randomUUID()});
    expect((await getSession(created.id)).input.options.used_palettes).toEqual(['#146B73/#E9AD54']);
    const brand=await sess(p.id,'brand',{name:'Zelvo',brand_flow:'research_v2',brand_scope:'visual_v1',palette:{primary:'#176B63'},palette_options:[{nazwa:'Mięta',palette:{primary:'#3BB273'}}]});
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[created.id]);
    await expect(createStage(p.id,'brand',{request_id:randomUUID(),from_session:brand,change:{kind:'palette',index:2}})).rejects.toThrow(/Tej palety nie ma/);
    expect(await createStage(p.id,'brand',{request_id:randomUUID(),from_session:brand,change:{kind:'palette',index:0}})).toMatchObject({created:true});
    // Zestawy: obecnego zestawu nie wybiera się drugi raz.
    await baza().query("UPDATE app_sessions SET status='completed' WHERE product_id=$1 AND stage='brand'",[p.id]);
    const sets=[0,1,2].map(i=>({palette_name:`Z${i}`,palette:{primary:'#176B63'},logo_asset_id:randomUUID()}));
    const setBrand=await sess(p.id,'brand',{name:'Zelvo',brand_flow:'research_v2',brand_scope:'visual_v1',sets,chosen_set:1,palette_options:sets.map(x=>({nazwa:x.palette_name,palette:x.palette}))});
    await expect(createStage(p.id,'brand',{request_id:randomUUID(),from_session:setBrand,change:{kind:'palette',index:1}})).rejects.toThrow(/obecny zestaw/);
    expect(await createStage(p.id,'brand',{request_id:randomUUID(),from_session:setBrand,change:{kind:'palette',index:2}})).toMatchObject({created:true});
  });

  it('nowe propozycje nazw i wybór zestawu to poprawna nowa wersja marki bez nowego pliku; „Nowe zestawy” i inne zmiany wymagają nowej grafiki',async()=>{
    const p=await manual('Szczotka 3');
    const s=(change:any,from=randomUUID())=>({id:randomUUID(),product_id:p.id,stage:'brand',input:{options:{brand_flow:'research_v2',new_version:true,from_session:from,change}}});
    const result={summary:'Nowe propozycje nazw dla „Zelvo”.',warnings:[],sources:[]};
    const message=async(session:any,r:any=result)=>String((await validateResult(session,r).then(()=>null,e=>e))?.message??'');
    expect(await message(s({kind:'names'}))).not.toMatch(/zlecił nową wersję/);
    for(const change of [{kind:'palettes'},{kind:'remark',part:'logo',text:'zmień kolor'}])expect(await message(s(change))).toMatch(/zlecił nową wersję/);
    // Wybór zestawu wskazuje logo zapisanego zestawu; logo spoza zestawów nie przechodzi.
    const logo=randomUUID();
    const prior=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now()) RETURNING id`,
      [randomUUID(),p.id,{sets:[{palette_name:'A',logo_asset_id:randomUUID()},{palette_name:'B',logo_asset_id:logo}],chosen_set:0}])).rows[0].id;
    expect(await message(s({kind:'palette',index:1},prior),{...result,logo_asset_id:logo})).not.toMatch(/zlecił nową wersję|nie należy/);
    expect(await message(s({kind:'palette',index:1},prior),{...result,logo_asset_id:randomUUID()})).toMatch(/nie należy do zapisanych zestawów/);
  });

  it('wznowienie „Własnych kreacji” po potwierdzonej ocenie nie idzie ścieżką agenta (bez „narzędzie niedozwolone”)',async()=>{
    const p=await manual('Rękawica 3');await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,deadline_at)
      VALUES($1,$2,'own','t','t',$3,'queued',6,200,20,now()+interval '1 hour') RETURNING id`,[randomUUID(),p.id,{options:{own:{job:'cutout',asset_id:randomUUID()}},product:{id:p.id,name:'Rękawica 3'}}])).rows[0];
    await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,provider_checkpoint,finished_at) VALUES($1,'inspect_media','qa-6','{"asset_ids":["x"],"question":"q"}',true,'abandoned',0.05,'{"continuation_action":"resume","response_missing_acknowledged_at":"2026-10-07T18:00:00Z"}',now())`,[s.id]);
    vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('bez sieci w teście');}));
    await workerTick();
    const after=await getSession(s.id);
    expect(String(after.error??'')).not.toMatch(/niedozwolone/);
    expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='inspect_media'",[s.id])).rows[0].n).toBe(1);
  });

  it('operacji dostawcy kopii (copy_provider) zgłaszanej przez zewnętrzną maszynę restart panelu nie oznacza jako przerwanej',async()=>{
    const p=await manual('Filtr 4');
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at,updated_at) VALUES($1,$2,'creatives','t','t','{}','interrupted',now()-interval '10 minutes',now()-interval '10 minutes') RETURNING id`,[randomUUID(),p.id])).rows[0];
    const fresh=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd) VALUES($1,'copy_provider','voice','{}',true,'reserved',0.5) RETURNING id",[s.id])).rows[0].id;
    const marked=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,'copy_provider','lipsync','{}',true,'uncertain',0.5,$2,now()) RETURNING id",[s.id,ORPHANED_CALL])).rows[0].id;
    await recoverStale();
    const rows=Object.fromEntries((await baza().query('SELECT id,status,error FROM app_calls WHERE session_id=$1',[s.id])).rows.map(r=>[r.id,r]));
    expect(rows[fresh]).toMatchObject({status:'reserved',error:null});
    expect(rows[marked]).toMatchObject({status:'reserved',error:null});
  });

  it('limit kosztu blokuje wznowienie: operatorka podnosi go o 10 USD (najwyżej do 50) i praca rusza',async()=>{
    const p=await manual('Otwieracz');await baza().query('DELETE FROM app_sessions WHERE product_id=$1',[p.id]);
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,message,step,max_steps,budget_usd,reserved_usd,finished_at,deadline_at)
      VALUES($1,$2,'supplier','t','t','{}','failed','Osiągnięto limit rezerw kosztu sesji.','Osiągnięto limit rezerw kosztu sesji.',8,24,25,25.5,now(),now()+interval '1 hour') RETURNING *`,[randomUUID(),p.id])).rows[0];
    expect(sessionRow(s)).toMatchObject({can_resume:false,can_extend_budget:true});
    await expect(resumeSession(s.id)).rejects.toThrow(/limit budżetu/);
    expect(await resumeSession(s.id,{extend_budget:true})).toMatchObject({status:'queued'});
    const after=(await baza().query('SELECT status,budget_usd FROM app_sessions WHERE id=$1',[s.id])).rows[0];
    expect({status:after.status,budget:Number(after.budget_usd)}).toEqual({status:'queued',budget:35});
    expect((await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='controller'",[s.id])).rows[0].result).toEqual({operator:'extend_budget',from:25,to:35});
    await baza().query("UPDATE app_sessions SET status='failed',budget_usd=50,reserved_usd=50 WHERE id=$1",[s.id]);
    const capped=(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[s.id])).rows[0];
    expect(sessionRow(capped).can_extend_budget).toBe(false);
    await expect(resumeSession(s.id,{extend_budget:true})).rejects.toThrow(/najwyżej 50 USD/);
  });

  it('odmowa Higgsfielda przed startem („Out of credits”, bez job ID) to znany wynik bez kosztu — nie blokuje „Skopiuj od nowa”',async()=>{
    const refusal={ok:false,error:{code:'mcp_tool_error',message:'Error starting generation: Out of credits in the selected workspace.'},resubmitted:false,provider_id_returned:false};
    expect(refusedBeforeStart(refusal)).toBe(true);
    // Inne kształty zapisu tej samej odmowy.
    expect(refusedBeforeStart({ok:false,error:{code:'mcp_tool_error',details:{content:[{text:'Error starting generation: Out of credits in the selected workspace.'}]},message:'Error starting generation: Out of credits in the selected workspace.'}})).toBe(true);
    expect(refusedBeforeStart({no_resubmit:true,provider_error:{code:'mcp_tool_error',message:'Error starting generation: Out of credits in the selected workspace.'},provider_id_returned:false})).toBe(true);
    expect(refusedBeforeStart({...refusal,provider_id_returned:true})).toBe(false);
    expect(refusedBeforeStart({ok:false,error:{message:'timeout'},provider_id_returned:false})).toBe(false);
    const p=await manual('Wiertło');
    const s=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,'creatives','t','t','{}','partial',now()) RETURNING id`,[randomUUID(),p.id])).rows[0];
    const refused=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,result,provider_checkpoint,finished_at) VALUES($1,'copy_provider','start-frame-v1','{}',true,'uncertain',0.3,$2,'{\"receipt_updated_at\":\"x\"}',now()) RETURNING id",[s.id,refusal])).rows[0].id;
    const unknown=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,result,finished_at) VALUES($1,'copy_provider','video-1','{}',true,'uncertain',4,$2,now()) RETURNING id",[s.id,{ok:false,error:{message:'socket hang up'},provider_id_returned:false}])).rows[0].id;
    const otherShape=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,result,finished_at) VALUES($1,'copy_provider','frame-2','{}',true,'uncertain',0.3,$2,now()) RETURNING id",[s.id,{no_resubmit:true,provider_error:{message:'Error starting generation: Out of credits in the selected workspace.'},provider_id_returned:false}])).rows[0].id;
    await recoverStale();
    const rows=Object.fromEntries((await baza().query('SELECT id,status,cost_usd FROM app_calls WHERE session_id=$1',[s.id])).rows.map(r=>[r.id,r]));
    expect(rows[refused]).toMatchObject({status:'failed'});expect(Number(rows[refused].cost_usd)).toBe(0);
    expect(rows[unknown].status).toBe('uncertain');
    expect(rows[otherShape].status).toBe('failed');
  });

  it('kilka marek do wzorowania: dodanie (bez powtórek i głównej, najwyżej 3), usunięcie; każda zmiana pobiera reklamy od nowa',async()=>{
    const p=await withSupplier('Filtr 11','Shower Filter Head');
    await baza().query("UPDATE ai_product_search_results SET evidence=jsonb_set(evidence,'{brand}',jsonb_build_object('id',7,'name','Filtrova')),brand_name='Filtrova' WHERE id=$1",[p.id]);
    const queued=async()=>(await baza().query("SELECT count(*)::int AS n FROM app_sessions WHERE product_id=$1 AND stage='ads'",[p.id])).rows[0].n;
    const before=await queued();
    await addExtraBrand(p.id,'Hello Drop Demo');
    expect((await evidence(p.id)).evidence.extra_brands).toEqual([{id:null,name:null,query:'Hello Drop Demo',ad_id:null}]);
    expect(await queued()).toBe(before+1);
    await baza().query("UPDATE app_sessions SET status='cancelled' WHERE product_id=$1 AND stage='ads' AND status IN ('queued','running')",[p.id]);
    await expect(addExtraBrand(p.id,'hello drop demo')).rejects.toThrow(/już na liście/);
    await expect(addExtraBrand(p.id,'Filtrova')).rejects.toThrow(/główna marka/);
    for(const b of ['Strumio','Vodalis']){await addExtraBrand(p.id,b);await baza().query("UPDATE app_sessions SET status='cancelled' WHERE product_id=$1 AND stage='ads' AND status IN ('queued','running')",[p.id]);}
    await expect(addExtraBrand(p.id,'Kranix')).rejects.toThrow(/Najwyżej 3/);
    await removeExtraBrand(p.id,1);
    expect((await evidence(p.id)).evidence.extra_brands.map((b:any)=>b.query)).toEqual(['Hello Drop Demo','Vodalis']);
    await expect(removeExtraBrand(p.id,5)).rejects.toThrow(/Nie ma takiej marki/);
  });

  it('reklamy kilku marek: dodatkowa marka rozpoznana po nazwie, wyszukiwanie jej reklam po brand_id, wynik na przemian',async()=>{
    const p=await withSupplier('Filtr 12','Shower Filter Head');
    await baza().query("UPDATE ai_product_search_results SET evidence=jsonb_set(evidence,'{brand}',jsonb_build_object('id',7,'name','Filtrova')),brand_name='Filtrova' WHERE id=$1",[p.id]);
    await addExtraBrand(p.id,'Hello Drop Demo');
    const brandSearches:any[]=[];
    vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init?.body??'{}');const args=body.params?.arguments??{};
      if(body.params?.name==='search_ads'&&args.brand_id)brandSearches.push(Number(args.brand_id));
      const ads=(brand:number,name:string)=>[1,2].map(i=>({id:brand*100+i,brand:{id:brand,name},performance_score:50-i,days_active:30,primary_media:{type:'image',url:`https://cdn.test/${brand}-${i}.jpg`}}));
      const data=body.params?.name==='search_ads'?(args.brand_id?ads(Number(args.brand_id),Number(args.brand_id)===9?'Hello Drop Demo':'Filtrova'):ads(9,'Hello Drop Demo'))
        :body.params?.name==='get_ad'?{id:Number(args.ad_id),brand:{id:Math.floor(Number(args.ad_id)/100),name:'x'},primary_media:{type:'image',url:`https://cdn.test/${args.ad_id}.jpg`}}:[];
      return Response.json({result:{content:[{type:'text',text:JSON.stringify({data,used_credits:body.params?.name==='search_ads'?.3:0,remaining_credits:5,meta:{has_more:false}})}]}});}));
    const s=(await baza().query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='ads' AND status='queued'",[p.id])).rows[0];
    await workerTick();
    expect((await evidence(p.id)).evidence.extra_brands[0]).toMatchObject({id:9,name:'Hello Drop Demo',query:'Hello Drop Demo'});
    const done=await getSession(s.id);
    expect(done.input.product.extra_brand_ids).toEqual([9]);
    // Zapas GetHookd na dodaną markę; jej wyszukiwanie ma własny odcisk (nie oddaje zapisanych reklam marki głównej).
    expect(done.budget_gethookd_units).toBe(500+EXTRA_BRAND_UNITS);
    expect(brandSearches).toContain(9);expect(brandSearches).toContain(7);
    expect(done.result.brand_ids).toEqual([7,9]);
    expect(done.result.ads.map((a:any)=>a.id)).toEqual([701,901,702,902]);
    const order=interleaveByBrand([{id:1,brand_id:7},{id:2,brand_id:7},{id:3,brand_id:7},{id:4,brand_id:9},{id:5,brand_id:9}],[7,9]).map(a=>a.id);
    expect(order).toEqual([1,4,2,5,3]);
  });

  it('marka wybrana z listy znalezionej po nazwie produktu: pobieramy jej reklamy TEGO produktu, resztę tylko gdy za mało',async()=>{
    const p=await withSupplier('Ręcznik dla psa','Dog Bath Towel Microfiber Quick Dry');
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'ads','t','t','{}','partial',$3,now())",
      [randomUUID(),p.id,{summary:'Wybierz',ads:[],brand_query:'quick dry dog towel',auto_search:true,brand_candidates:[{id:7,name:'Tailbrook Demo'}]}]);
    await chooseSourceBrand(p.id,{brand_id:7,brand_name:'Tailbrook Demo'});
    expect((await evidence(p.id)).evidence.brand).toMatchObject({id:7,name:'Tailbrook Demo',product_query:'quick dry dog towel'});
    const searched:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);const args=body.params?.arguments??body.params??{};
      if(body.params?.name==='search_ads')searched.push(String(args.query??''));
      const towels=[1,2,3].map(i=>({id:100+i,brand:{id:7,name:'Tailbrook Demo'},performance_score:50,days_active:30,primary_media:{type:'image',url:`https://cdn.test/t${i}.jpg`}}));
      return Response.json({result:{content:[{type:'text',text:JSON.stringify({data:args.query?towels:[],used_credits:.3,remaining_credits:5,meta:{has_more:false}})}]}});}));
    const s=(await baza().query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='ads' AND status='queued'",[p.id])).rows[0];
    await workerTick();
    expect(searched[0]).toBe('quick dry dog towel');
    expect(searched).not.toContain('');
    expect((await getSession(s.id)).input.product.brand_id).toBe(7);
  });
});
