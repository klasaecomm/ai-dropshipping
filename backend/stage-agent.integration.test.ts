// Etap jako jedna sesja agenta: serwer narzędzi aplikacji (autoryzacja, lista, finish, pliki) i pełny przebieg
// wyboru reklam produktu u marki — agent szuka w GetHookd przez aplikację, wybiera, aplikacja archiwizuje i kończy etap.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {stageMcp,stageCapability,stageAsset,recordAgentAssessment} from './stage-mcp';
import {assertReviewedProductAsset} from './product-fidelity';
import {getAsset} from './assets';
import {getSession,recoverStale,workerTick,validateResult} from './workflow';
import {internetDeps} from './internet-ads';
import {saveAsset} from './assets';

// Pobieranie multimediów reklam idzie przez fetchPublic (blokada sieci prywatnych): w teście oddajemy PNG 1080×1350.
vi.mock('./network',async(original)=>{const real:any=await original();return {...real,fetchPublic:vi.fn(async(url:string,options:any)=>{
 if(String(url).startsWith('https://cdn.test/')){const {execFileSync}=await import('node:child_process');const bytes=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=white:s=1080x1350','-frames:v','1','-f','image2pipe','-vcodec','png','-']);return {url:String(url),bytes,mimeType:'image/png',status:200,headers:{'content-type':'image/png'}};}
 return real.fetchPublic(url,options);})};});

const enabled=!!process.env.TEST_DATABASE_URL;
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1kAAAAASUVORK5CYII=','base64');
const ad=(id:number,title:string)=>({id,status:'active',days_active:60,performance_score:80,brand:{id:77,name:'Glovely'},landing_page:'https://glovely.test/glove',share_url:`https://app.gethookd.ai/share/${id}`,title,body:title,primary_media:{url:`https://cdn.test/${id}.png`,type:'image',width:1080,height:1350}});
const provider=(data:any,cost=0)=>Response.json({result:{content:[{type:'text',text:JSON.stringify({data,used_credits:cost,remaining_credits:50})}]}});
const rpc=(sessionId:string,method:string,params:any={},token=stageCapability(sessionId))=>stageMcp(new Request(`https://app.test/api/stage/${sessionId}/mcp`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),sessionId);
// Etapy sesji agenta idą osobnym pasem w tle: czekamy, aż etap się skończy.
const settled=async(id:string)=>{for(let i=0;i<200;i++){const s=await getSession(id);if(!['queued','running'].includes(s.status))return s;await new Promise(r=>setTimeout(r,50));}return getSession(id);};
const call=async(sessionId:string,name:string,args:any={})=>{const r=await (await rpc(sessionId,'tools/call',{name,arguments:args})).json();if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};

describe.skipIf(!enabled)('etap jako sesja agenta',()=>{
 let fake:FakeSrodowisko;const realFetch=globalThis.fetch;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='stage-agent-test-secret-0000000000';process.env.GETHOOKD_AI_TOKEN='test';process.env.STAGE_AGENT_POLL_MS='50';
  process.env.ASSET_DIR=await mkdtemp(path.join(os.tmpdir(),'stage-agent-'));await initDb();fake=await fakeSrodowisko();});
 beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions,search_instagram_checks CASCADE');fake.calls.length=0;fake.autopilot(null);
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);});
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await fake.close();await closeDb();});

 async function adsSession(){
  await baza().query(`INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings,message,finished_at) VALUES('00000000-0000-4000-8000-0000000000aa','complete',5,'test','{}','test',now()) ON CONFLICT(request_id) DO NOTHING`);
  const searchId=(await baza().query("SELECT id FROM ai_product_search_sessions WHERE request_id='00000000-0000-4000-8000-0000000000aa'")).rows[0].id;
  const key=randomUUID();
  const productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,-nextval('manual_product_seq'),'Rękawica do sierści','Rękawica',$2,$2,'https://glovely.test/glove','',NULL,'Glovely',$3,'','test','','') RETURNING id`,[searchId,`manual:${key}`,{manual:true,brand:{id:77,name:'Glovely',product_query:'grooming glove'}}])).rows[0].id;
  const {rows}=await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,deadline_at) VALUES($1,$2,'ads','test','test',$3,now()+interval '1 hour') RETURNING *",
   [randomUUID(),productId,{product:{id:productId,name:'Rękawica do sierści',brand_id:77,landing_page:'https://glovely.test/glove',evidence:{manual:true,brand:{id:77,name:'Glovely',product_query:'grooming glove'}}},previous:{},options:{agent_flow:'session_v1'}}]);
  return rows[0];
 }

 it('samoocena agenta (bez osobnego modelu) zapisuje się jak ocena i przechodzi strażnika publikacji',async()=>{
  const s=await adsSession();
  const source=await saveAsset(s.product_id,s.id,{bytes:PNG,name:'sku.png',mimeType:'image/png',kind:'source',metadata:{}});
  const made=await saveAsset(s.product_id,s.id,{bytes:Buffer.concat([PNG,Buffer.from('x')]),name:'kreacja.png',mimeType:'image/png',kind:'generated',metadata:{reference_asset_ids:[source.id]}});
  const ctx={productId:s.product_id,getAsset:(id:string)=>getAsset(id,s.product_id)};
  await expect(recordAgentAssessment(s,{target_asset_id:made.id,reference_asset_ids:[],product_match:true,publication_ready:true,observations:['ok']},'t')).rejects.toThrow(/reference_asset_ids/);
  await expect(recordAgentAssessment(s,{target_asset_id:source.id,reference_asset_ids:[made.id],product_match:true,publication_ready:true,observations:['ok']},'t')).rejects.toThrow(/wygenerowany/);
  const bad=await recordAgentAssessment(s,{target_asset_id:made.id,reference_asset_ids:[source.id],product_match:true,publication_ready:true,publication_issues:['Literówka w nagłówku.'],observations:['Ten sam ręcznik.']},'t');
  expect(bad.publication_ready).toBe(false);
  await expect(assertReviewedProductAsset(await getAsset(made.id,s.product_id),ctx)).rejects.toThrow(/gotowy do publikacji/);
  const good=await recordAgentAssessment(s,{target_asset_id:made.id,reference_asset_ids:[source.id],product_match:true,publication_ready:true,observations:['Ten sam ręcznik, tekst bez błędów.']},'t');
  expect(good.publication_ready).toBe(true);
  await expect(assertReviewedProductAsset(await getAsset(made.id,s.product_id),ctx)).resolves.toBeUndefined();
 });

 it('serwer narzędzi: tylko z kluczem tego etapu; lista narzędzi etapu; finish zapisuje wynik; pliki pod podpisanym adresem',async()=>{
  const s=await adsSession();await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[s.id]);
  expect((await rpc(s.id,'tools/list',{},'zly-klucz')).status).toBe(401);
  expect((await rpc(s.id,'tools/list',{},stageCapability(randomUUID()))).status).toBe(401);
  const list=await (await rpc(s.id,'tools/list')).json();
  expect(list.result.tools.map((t:any)=>t.name).sort()).toEqual(['finish','get_ads','get_context','search_brand_ads']);
  const asset=await saveAsset(s.product_id,s.id,{bytes:PNG,name:'zdjecie.png',mimeType:'image/png',kind:'source',metadata:{}});
  const context=await call(s.id,'get_context');
  const url=new URL(context.assets.find((a:any)=>a.id===asset.id).url);
  expect(url.pathname).toBe(`/api/stage/${s.id}/asset/${asset.id}`);
  expect((await stageAsset(new Request(url),s.id,asset.id)).status).toBe(200);
  expect((await stageAsset(new Request(url.origin+url.pathname+'?t=zly'),s.id,asset.id)).status).toBe(401);
  await expect(call(s.id,'aliexpress_text_search',{query:'x'})).rejects.toThrow(/nie jest dostępne/);
  await call(s.id,'finish',{result:{summary:'ok',ad_ids:[1]}});
  expect((await getSession(s.id)).agent_result.result).toEqual({summary:'ok',ad_ids:[1]});
 });

 it('reklamy: ta sama kreacja pod dwoma id reklam zostaje jedna — raz wraca do agenta, potem zapis bez duplikatu',async()=>{
  const s=await adsSession();
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   const u=String(url);
   if(u.startsWith('https://app.gethookd.ai/')){const name=JSON.parse(init.body).params.name;
    if(name==='search_ads')return provider([ad(501,'Grooming glove for pets'),ad(503,'Grooming glove for pets')],0.2);
    if(name==='get_ad'){const id=Number(JSON.parse(init.body).params.arguments.ad_id);return provider(ad(id,'Grooming glove for pets'));}
   }
   // Oba adresy oddają ten sam plik — jak film GetHookd pod wieloma id reklam.
   if(u.startsWith('https://cdn.test/'))return new Response(PNG,{headers:{'content-type':'image/png'}});
   return realFetch(url,init);
  }));
  const turns:string[]=[];
  fake.autopilot(run=>{run.state='running';turns.push(run.prompt);void (async()=>{
   if(turns.length===1)await call(s.id,'search_brand_ads',{query:'grooming glove',limit:10,page:1});
   await call(s.id,'finish',{result:{summary:'Dwie reklamy rękawicy.',warnings:[],sources:[],ad_ids:[501,503],rejected:[]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.status).toBe('completed');
  expect(turns).toHaveLength(2);expect(turns[1]).toMatch(/identyczny plik/);
  expect(done.result.ads).toHaveLength(1);expect(done.result.count).toBe(1);
  expect(done.result.warnings.join(' ')).toMatch(/powtórzone kreacje/);
 });

 it('reklamy produktu u marki: agent szuka przez aplikację, wybiera reklamę rękawicy, aplikacja archiwizuje i kończy etap',async()=>{
  const s=await adsSession();let searched=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   const u=String(url);
   if(u.startsWith('https://app.gethookd.ai/')){const name=JSON.parse(init.body).params.name;
    if(name==='search_ads'){searched++;return provider([ad(501,'Grooming glove for pets'),ad(502,'Cat tree for big cats')],0.2);}
    if(name==='get_ad'){const id=JSON.parse(init.body).params.arguments.ad_id;return provider(ad(Number(id),id===501?'Grooming glove for pets':'Cat tree for big cats'));}
   }
   if(u.startsWith('https://cdn.test/'))return new Response(PNG,{headers:{'content-type':'image/png'}});
   return realFetch(url,init);
  }));
  fake.autopilot(run=>{run.state='running';void (async()=>{
   await call(s.id,'get_context');
   const found=await call(s.id,'search_brand_ads',{query:'grooming glove',limit:10,page:1});
   expect(found.data.map((a:any)=>a.media_url)).toEqual(['https://cdn.test/501.png','https://cdn.test/502.png']);
   await call(s.id,'finish',{result:{summary:'Jedna reklama rękawicy.',warnings:[],sources:[],ad_ids:[501],rejected:[{id:502,reason:'inny produkt'}]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.result.missing_requirements??[]).toEqual([]);
  expect(done.status).toBe('completed');
  expect(done.result.ads_selection).toBe('agent_session_v1');
  expect(done.result.ads.map((a:any)=>a.id)).toEqual([501]);
  expect(done.result.ads[0].media_asset_ids).toHaveLength(1);
  expect(done.result.rejected_ads).toEqual([{id:502,reason:'inny produkt'}]);
  expect(searched).toBe(1);
  const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/sessions')!;
  expect(post.body.mcp.servers[0]).toMatchObject({name:'aplikacja',url:expect.stringContaining(`/api/stage/${s.id}/mcp`)});
  expect(post.body.mcp.servers[0].headers.Authorization).toBe(`Bearer ${stageCapability(s.id)}`);
  const turn=(await baza().query("SELECT status FROM app_calls WHERE session_id=$1 AND tool='stage_agent'",[s.id])).rows;
  expect(turn).toEqual([{status:'complete'}]);
 });

 // „Reklamy konkurencji” własnego produktu jako jedna sesja: agent sam znajduje markę (GetHookd, Instagram, sklep),
 // przypina ją, wybiera reklamy i pobiera filmy z Instagrama — bez wyboru źródeł.
 async function competitorSession(extra:{evidence?:any;previous?:any}={}){
  await baza().query(`INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings,message,finished_at) VALUES('00000000-0000-4000-8000-0000000000aa','complete',5,'test','{}','test',now()) ON CONFLICT(request_id) DO NOTHING`);
  const searchId=(await baza().query("SELECT id FROM ai_product_search_sessions WHERE request_id='00000000-0000-4000-8000-0000000000aa'")).rows[0].id;
  const key=randomUUID();const evidence={manual:true,brand:{id:null,name:null,query:null},...extra.evidence};
  const productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,-nextval('manual_product_seq'),'Rękawica do sierści','Rękawica',$2,$2,'','',NULL,NULL,$3,'','test','','') RETURNING id`,[searchId,`manual:${key}`,evidence])).rows[0].id;
  const {rows}=await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,deadline_at) VALUES($1,$2,'ads','test','test',$3,now()+interval '1 hour') RETURNING *",
   [randomUUID(),productId,{product:{id:productId,name:'Rękawica do sierści',landing_page:'',evidence},previous:extra.previous??{},options:{agent_flow:'session_v1',ads_flow:'competitor_v1',agent_plugin:'competitor',ads_gethookd:true,ads_internet:true}}]);
  return rows[0];
 }
 const reelMp4=async()=>{const {execFileSync}=await import('node:child_process');const dir=await mkdtemp(path.join(os.tmpdir(),'reel-'));const file=path.join(dir,'r.mp4');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=720x1280:d=1','-pix_fmt','yuv420p','-y',file]);return (await import('node:fs/promises')).readFile(file);};
 it('agent konkurencji: sam znajduje markę, przypina ją, wybiera reklamę i pobiera rolkę z Instagrama w jednej sesji',async()=>{
  const s=await competitorSession();const queries:string[]=[];const mp4=await reelMp4();
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   const u=String(url);
   if(u.startsWith('https://app.gethookd.ai/')){const {name,arguments:args}=JSON.parse(init.body).params;
    if(name==='search_ads'){queries.push(args.brand_id?`brand:${args.brand_id}`:String(args.query));return provider([ad(501,'Grooming glove for pets'),ad(502,'Cat tree for big cats')],0.2);}
    if(name==='get_ad'){const id=Number(args.ad_id);return provider(ad(id,id===501?'Grooming glove for pets':'Cat tree for big cats'));}
   }
   if(u.startsWith('https://cdn.test/'))return new Response(PNG,{headers:{'content-type':'image/png'}});
   return realFetch(url,init);
  }));
  fake.autopilot(run=>{run.state='running';void (async()=>{
   const ctx=await call(s.id,'get_context');expect(ctx.competitor).toMatchObject({product:'Rękawica do sierści',operator_hint:null,chosen_brand_id:null});
   const tools=(await (await rpc(s.id,'tools/list')).json()).result.tools.map((t:any)=>t.name);expect(tools).toEqual(expect.arrayContaining(['find_brand','choose_brand','search_brand_ads','get_ads','finish']));
   await expect(call(s.id,'search_brand_ads',{query:'glove'})).rejects.toThrow('Brak zapisanego identyfikatora marki');
   await call(s.id,'find_brand',{query:'grooming glove'});
   await expect(call(s.id,'choose_brand',{brand_id:999})).rejects.toThrow('nie pojawiła się');
   expect(await call(s.id,'choose_brand',{brand_id:77})).toMatchObject({chosen:true,name:'Glovely'});
   await call(s.id,'search_brand_ads',{query:'grooming glove',limit:10,page:1});
   await call(s.id,'finish',{result:{summary:'Marka Glovely.',warnings:[],sources:[],brand:{name:'Glovely',gethookd_brand_id:77,instagram_handle:'@glovely_demo',instagram_verified:true,store_url:'https://glovely.test',evidence:'Sklep i profil pokazują tę rękawicę'},
    searched:['GetHookd: grooming glove','Instagram: #groomingglove'],ad_ids:[501],
    items:[{url:'https://www.instagram.com/glovely_demo/reel/R1/',platform:'instagram',author_handle:'glovely_demo',title:'Rolka',same_brand:true,same_product:true,brand_evidence_url:'https://www.instagram.com/glovely_demo/',brand_evidence:'Profil marki',
     metrics:{views:120000,likes:null,comments:40},media_file:'internet-media/r1.mp4',viewed:true,description:'Pokaz rękawicy'}],limitations:[]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.',files:{'internet-media/r1.mp4':mp4}});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.result.missing_requirements??[]).toEqual([]);
  expect(done.status).toBe('completed');
  expect(done.result.ads_selection).toBe('competitor_v1');
  expect(done.result.competitor).toMatchObject({name:'Glovely',gethookd_brand_id:77,instagram_handle:'glovely_demo',store_url:'https://glovely.test/'});
  expect(done.result.ads.map((a:any)=>a.source==='internet'?'internet':a.id)).toEqual(expect.arrayContaining([501,'internet']));
  expect(queries).toEqual(['grooming glove','brand:77']);
  const p=(await baza().query('SELECT brand_name,evidence FROM ai_product_search_results WHERE id=$1',[s.product_id])).rows[0];
  expect(p.brand_name).toBe('Glovely');expect(p.evidence.brand).toMatchObject({id:77,name:'Glovely'});
  expect(p.evidence.instagram_source).toMatchObject({handle:'glovely_demo',source:'competitor_agent'});
  const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/sessions')!;
  expect(post.body).toMatchObject({agent:'codex',browser:true,web_search:true,worker_id:'worker-1'});
 });
 it('agent konkurencji: słabe rolki zamiast viralowych z kafelków wracają raz do agenta; zapisuje się viral z plikiem',async()=>{
  const s=await competitorSession();const mp4=await reelMp4();let turns=0;
  const reel=(code:string,views:number|null,file:string|null)=>({url:`https://www.instagram.com/creator.sample/reel/${code}/`,platform:'instagram',author_handle:'creator.sample',title:code,same_brand:true,same_product:true,
   brand_evidence_url:'https://www.instagram.com/creator.sample/',brand_evidence:'Profil marki',metrics:{views,likes:null,comments:null},media_file:file,viewed:true,description:'Domek na balkon'});
  const scan=[{url:'https://www.instagram.com/creator.sample/reel/WEAK/',views:3101},{url:'https://www.instagram.com/creator.sample/reel/VIRAL/',views:2500000},{url:'https://www.instagram.com/creator.sample/reel/OTHER/',views:326000}];
  const brand={name:'Rinc on Michi',instagram_handle:'creator.sample',instagram_verified:true,evidence:'Profil pokazuje domek'};
  fake.autopilot(run=>{run.state='running';const n=++turns;void (async()=>{
   if(n===1){await call(s.id,'finish',{result:{summary:'Słabe.',warnings:[],sources:[],brand,searched:['Instagram'],ad_ids:[],items:[reel('WEAK',3101,null)],profile_scan:scan}});
    fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});return;}
   expect(run.kind).toBe('message');expect(run.prompt).toContain('większą liczbą wyświetleń');expect(run.prompt).toContain('VIRAL');expect(run.prompt).toContain('2500000'.replace(/\B(?=(\d{3})+(?!\d))/g,'\u00a0'));
   await call(s.id,'finish',{result:{summary:'Virale.',warnings:[],sources:[],brand,searched:['Instagram'],ad_ids:[],items:[reel('VIRAL',2500000,'internet-media/viral.mp4')],profile_scan:scan,
    rejected_reels:[{url:'https://www.instagram.com/creator.sample/reel/OTHER/',reason:'inny produkt'}]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.',files:{'internet-media/viral.mp4':mp4}});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(turns).toBe(2);expect(done.status).toBe('completed');
  const web=done.result.ads.filter((a:any)=>a.source==='internet');
  expect(web).toHaveLength(1);expect(web[0].share_url).toBe('https://www.instagram.com/reel/VIRAL/');expect(web[0].media_asset_ids).toHaveLength(1);
 });
 it('szukanie w internecie: wybór niezgodny z wyświetleniami kafelków dostaje jedną poprawkę w tej samej sesji; plik z poprawki trafia do etapu',async()=>{
  await baza().query(`INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings,message,finished_at) VALUES('00000000-0000-4000-8000-0000000000aa','complete',5,'test','{}','test',now()) ON CONFLICT(request_id) DO NOTHING`);
  const searchId=(await baza().query("SELECT id FROM ai_product_search_sessions WHERE request_id='00000000-0000-4000-8000-0000000000aa'")).rows[0].id;
  const productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,7001,'Domek na balkon','Domek','domek-'||gen_random_uuid(),'creator.test/'||gen_random_uuid(),'https://creator.test/domek','',40,'Kreator',$2,'','test','','') RETURNING id`,[searchId,{brand:{id:5,name:'Kreator'}}])).rows[0].id;
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,deadline_at) VALUES($1,$2,'ads','test','test',$3,now()+interval '1 hour') RETURNING *",
   [randomUUID(),productId,{product:{id:productId,name:'Domek na balkon',landing_page:'https://creator.test/domek',brand_id:5,evidence:{brand:{id:5,name:'Kreator'}}},previous:{},options:{ads_gethookd:false,ads_internet:true}}])).rows[0];
  const mp4=await reelMp4();const prompts:string[]=[];
  const reel=(code:string,views:number,file:string|null)=>({url:`https://www.instagram.com/creator.sample/reel/${code}/`,platform:'instagram',title:code,same_brand:true,same_product:true,brand_evidence_url:'https://www.instagram.com/creator.sample/',
   brand_evidence:'Profil marki',metrics:{views,likes:null,comments:null},media_file:file,viewed:true,description:'Domek'});
  const scan=[{url:'https://www.instagram.com/creator.sample/reel/WEAK/',views:3101},{url:'https://www.instagram.com/creator.sample/reel/VIRAL/',views:2500000}];
  fake.autopilot(run=>{prompts.push(run.prompt);run.state='running';const first=prompts.length===1;
   setTimeout(()=>fake.finish(run.run_id,first?{state:'succeeded',result:JSON.stringify({items:[reel('WEAK',3101,null)],profile_scan:scan,limitations:[],summary:'s'})}
    :{state:'succeeded',result:JSON.stringify({items:[{...reel('VIRAL',2500000,null),video_url:'https://scontent-waw2-2.cdninstagram.com/o1/v/t2/viral.mp4?oe=1'}],profile_scan:scan,limitations:[],summary:'s'})}),20);});
  // Plik rolki pobiera aplikacja z adresu video_versions (agent nie umie go zapisać).
  const fetched:string[]=[];const realFetchPublic=internetDeps.fetchPublic;
  internetDeps.fetchPublic=(async(url:string)=>{fetched.push(url);return {url,bytes:mp4,mimeType:'video/mp4',status:200,headers:{}};}) as any;
  try{await workerTick();
  // Tury szukania w internecie odpytują środowisko co 10 s (fleetTurn), więc czekamy dłużej niż przy sesji etapu.
  let done=await settled(s.id);for(let i=0;i<6&&['queued','running'].includes(done.status);i++)done=await settled(s.id);
  expect(prompts).toHaveLength(2);expect(prompts[0]).toContain('https://www.instagram.com/<konto>/reels/');expect(prompts[1]).toContain('VIRAL');
  const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/sessions')!;
  expect(post.body).toMatchObject({effort:'medium',timeout_sec:1800,worker_id:'worker-1',browser:true});
  const web=done.result.ads.filter((a:any)=>a.source==='internet');
  expect(web.map((a:any)=>a.share_url)).toEqual(['https://www.instagram.com/reel/VIRAL/']);expect(web[0].media_asset_ids).toHaveLength(1);
  expect(fetched).toEqual(['https://scontent-waw2-2.cdninstagram.com/o1/v/t2/viral.mp4?oe=1']);
  }finally{internetDeps.fetchPublic=realFetchPublic;}
 },90_000);
 it('agent konkurencji bez marki nigdzie: wynik z listą sprawdzonych miejsc, bez błędu i bez zgadywania',async()=>{
  const s=await competitorSession();
  fake.autopilot(run=>{run.state='running';void (async()=>{
   await call(s.id,'finish',{result:{summary:'Nie znaleziono marki.',warnings:[],sources:[],brand:null,searched:['GetHookd: buckwheat pillow','Instagram: #buckwheatpillow','Google: buckwheat hull pillow brand'],ad_ids:[],items:[]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.error??null).toBeNull();expect(done.status).toBe('partial');
  expect(done.result.warnings.join(' ')).toContain('Nie znaleziono marki konkurencji. Sprawdzono: GetHookd: buckwheat pillow; Instagram: #buckwheatpillow');
  expect(done.result.competitor).toMatchObject({name:null,searched:expect.arrayContaining(['Instagram: #buckwheatpillow'])});
 });
 // „Domek dla lalek”: profil ze screena, 5 linków bez plików ze starego szukania, marka i sklep puste.
 const warmhood={instagram_source:{handle:'castlenaps.example',profile_url:'https://www.instagram.com/castlenaps.example/',verified_product:true,confidence:'high',source:'screenshot'}};
 it('gotowa reklama GetHookd nie maskuje nieodebranego eksportu rolki',async()=>{
  const s=await adsSession();
  const asset=await saveAsset(s.product_id,s.id,{bytes:PNG,name:'source.png',mimeType:'image/png',kind:'source'});
  const source={id:777,share_url:'https://app.gethookd.ai/share/777',media_asset_ids:[asset.id],format:'1:1'};
  const checked=await validateResult({...s,input:{...s.input,previous:{ads:{ads:[source]}}}},
   {source_mode:'download_v1',summary:'Reklama i rolka',ads:[source],internet:{items:[{url:'https://www.instagram.com/reel/MISSING/',media_file:'internet-media/missing.mp4',media_asset_ids:[],media_exported:false}]}});
  expect(checked.result.missing_requirements).toEqual(expect.arrayContaining([expect.stringContaining('nie odebrano wyeksportowanego pliku')]));
  expect(checked.status).toBe('partial');
 });
 const oldLinks={ads:{internet:{items:[1,2].map(n=>({url:`https://www.instagram.com/reel/OLD${n}/`,platform:'instagram',media_asset_ids:[]})),limitations:['publiczny Instagram wymagał logowania']},ads:[]}};
 const reelItem=(code:string,file:string|null)=>({url:`https://www.instagram.com/castlenaps.example/reel/${code}/`,platform:'instagram',author_handle:'castlenaps.example',title:code,same_brand:true,same_product:true,
  brand_evidence_url:'https://www.instagram.com/castlenaps.example/',brand_evidence:'Bio profilu linkuje do sklepu z tym łóżkiem',metrics:{views:90000,likes:null,comments:null},media_file:file,viewed:true,description:'Łóżko-zamek'});
 it('agent konkurencji w zalogowanym Chrome: zaczyna od zapisanych linków, zapisuje markę i sklep z dowodów profilu i pobiera rolkę; sklep rusza sam',async()=>{
  const s=await competitorSession({evidence:warmhood,previous:oldLinks});const mp4=await reelMp4();
  fake.autopilot(run=>{run.state='running';void (async()=>{
   const ctx=await call(s.id,'get_context');
   expect(ctx.competitor.instagram_source).toMatchObject({handle:'castlenaps.example'});
   expect(ctx.competitor.saved_links).toEqual(['https://www.instagram.com/reel/OLD1/','https://www.instagram.com/reel/OLD2/']);
   await call(s.id,'finish',{result:{summary:'Marka Castle Naps.',warnings:[],sources:[],brand:{name:'Castle Naps',gethookd_brand_id:null,instagram_handle:'castlenaps.example',instagram_verified:true,store_url:'https://castlenaps.test/products/castle-bed',evidence:'Link w bio prowadzi do sklepu z łóżkiem-zamkiem'},
    searched:['Instagram: profil castlenaps.example','Sklep z linku w bio'],ad_ids:[],items:[reelItem('R1','internet-media/r1.mp4')],limitations:[],instagram:{logged_in:true,username:'ig.operator.01',blocker:null}}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.',files:{'internet-media/r1.mp4':mp4}});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.status).toBe('completed');
  expect(done.result.instagram_blocked).toBeUndefined();
  expect(done.result.competitor).toMatchObject({name:'Castle Naps',instagram_handle:'castlenaps.example',store_url:'https://castlenaps.test/products/castle-bed'});
  expect(done.result.ads.filter((a:any)=>a.source==='internet')).toHaveLength(1);
  const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/sessions')!;
  expect(post.body).toMatchObject({agent:'codex',browser:true,worker_id:'worker-1'});
  expect(post.body.prompt).toContain('saved_links');
  const p=(await baza().query('SELECT brand_name,evidence FROM ai_product_search_results WHERE id=$1',[s.product_id])).rows[0];
  expect(p.brand_name).toBe('Castle Naps');expect(p.evidence.brand).toMatchObject({name:'Castle Naps',store_url:'https://castlenaps.test/products/castle-bed'});
  const login=(await baza().query("SELECT state,logged_in,username FROM search_instagram_checks ORDER BY created_at DESC LIMIT 1")).rows[0];
  expect(login).toMatchObject({state:'ok',logged_in:true,username:'ig.operator.01'});
  // Sklep marki pobiera ten sam etap „Sklep” co po wpisaniu adresu przez operatorkę — jedno zlecenie.
  // Etap „Sklep” rusza zaraz po zapisaniu wyniku (workflow.ts startCompetitorStore po finishResult), więc test na niego czeka —
  // pojedynczy odczyt zaraz po „completed” przegrywał wyścig przy obciążonej bazie.
  const storesOf=()=>baza().query("SELECT input->'options'->>'request_id' AS request_id FROM app_sessions WHERE product_id=$1 AND stage='store'",[s.product_id]).then(r=>r.rows);
  let stores=await storesOf();for(let i=0;i<100&&!stores.length;i++){await new Promise(r=>setTimeout(r,50));stores=await storesOf();}
  expect(stores).toHaveLength(1);
 });
 it('agent konkurencji przy wylogowanym Instagramie: konkretna blokada zamiast sukcesu z samymi linkami',async()=>{
  const s=await competitorSession({evidence:warmhood,previous:oldLinks});
  fake.autopilot(run=>{run.state='running';void (async()=>{
   await call(s.id,'finish',{result:{summary:'Instagram pokazał logowanie.',warnings:[],sources:[],brand:null,searched:['Instagram: strona logowania'],ad_ids:[],
    items:[reelItem('R1',null)],limitations:['Instagram wymaga logowania'],instagram:{logged_in:false,username:null,blocker:'login_required'}}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.status).toBe('partial');
  expect(done.result.instagram_blocked).toMatchObject({blocker:'login_required'});
  expect(done.result.missing_requirements.join(' ')).toContain('wymaga zalogowania');
  expect(done.result.missing_requirements.join(' ')).toContain('@ig.operator.01');
  const login=(await baza().query("SELECT state,blocker FROM search_instagram_checks ORDER BY created_at DESC LIMIT 1")).rows[0];
  expect(login).toMatchObject({state:'blocked',blocker:'login_required'});
  // Same linki to nie pliki do odbioru: „Odbierz pobrane pliki” się nie pokazuje.
  const {getStages}=await import('./workflow');
  const ads=(await getStages(s.product_id)).find((x:any)=>x.key==='ads') as any;
  expect(ads.saved_internet_can_receive).toBe(false);
 });
 it('ostatnio zgłoszone wylogowanie zatrzymuje agenta konkurencji przed zleceniem — bez kosztu i z konkretną blokadą',async()=>{
  await baza().query("INSERT INTO search_instagram_checks(account,source,state,logged_in,blocker,note,finished_at) VALUES('ig.operator.01','check','blocked',false,'login_required','Strona logowania',now())");
  const s=await competitorSession({evidence:warmhood});
  await workerTick();
  const done=await settled(s.id);
  expect(['failed','blocked']).toContain(done.status);
  expect(String(done.error)).toContain('wymaga zalogowania');
  expect(String(done.error)).toContain('Szukania nie uruchomiono');
  expect(fake.calls.some(c=>c.method==='POST'&&c.path==='/v1/sessions')).toBe(false);
 });
 it('wybór reklamy spoza wyszukiwań tej sesji wraca do agenta jako uzupełnienie w tej samej sesji',async()=>{
  const s=await adsSession();
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{const u=String(url);
   if(u.startsWith('https://app.gethookd.ai/')){const name=JSON.parse(init.body).params.name;if(name==='search_ads')return provider([ad(601,'Grooming glove')],0.1);if(name==='get_ad')return provider(ad(601,'Grooming glove'));}
   if(u.startsWith('https://cdn.test/'))return new Response(PNG,{headers:{'content-type':'image/png'}});
   return realFetch(url,init);}));
  let turn=0;
  fake.autopilot(run=>{run.state='running';turn++;const n=turn;void (async()=>{
   if(n===1){await call(s.id,'search_brand_ads',{query:'glove',limit:10,page:1});await call(s.id,'finish',{result:{summary:'x',ad_ids:[999]}});}
   else await call(s.id,'finish',{result:{summary:'Poprawione.',ad_ids:[601]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const done=await settled(s.id);
  expect(done.status).toBe('completed');expect(done.result.ads.map((a:any)=>a.id)).toEqual([601]);
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(messages).toHaveLength(1);expect(messages[0].body.prompt).toContain('999');
 });

 // Wynik częściowy etapu-agenta (auto-recovery.ts): panel sam, jeden raz, wysyła braki jako wiadomość do tej samej
 // sesji środowiska. Zapisanych tur nie odtwarza i drugiej sesji nie zaczyna; drugi wynik częściowy czeka już na człowieka.
 it.each([[true,'completed'],[false,'partial']])('wynik częściowy: jedno automatyczne uzupełnienie w tej samej sesji (agent poprawia: %s)',async(fixes,final)=>{
  const s=await adsSession();
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{const u=String(url);
   if(u.startsWith('https://app.gethookd.ai/')){const name=JSON.parse(init.body).params.name;if(name==='search_ads')return provider([ad(701,'Grooming glove')],0.1);if(name==='get_ad')return provider(ad(701,'Grooming glove'));}
   if(u.startsWith('https://cdn.test/'))return new Response(PNG,{headers:{'content-type':'image/png'}});
   return realFetch(url,init);}));
  let turn=0;
  fake.autopilot(run=>{run.state='running';turn++;const n=turn;void (async()=>{
   if(n===1){await call(s.id,'search_brand_ads',{query:'glove',limit:10,page:1});await call(s.id,'finish',{result:{summary:'Nic nie wybrałem.',warnings:[],ad_ids:[]}});}
   else await call(s.id,'finish',{result:{summary:'Uzupełnione.',warnings:[],ad_ids:fixes?[701]:[]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const partial=await settled(s.id);
  expect(partial.status).toBe('partial');expect(partial.result.missing_requirements).toContain('Brak ads.');
  await recoverStale();
  const planned=await getSession(s.id);
  expect(planned.status).toBe('partial');expect(planned.next_auto_retry_at).toBeTruthy();expect(planned.auto_recovery.klasa).toBe('partial_agent');
  await baza().query("UPDATE app_sessions SET next_auto_retry_at=now()-interval '1 second' WHERE id=$1",[s.id]);
  await recoverStale();
  const resumed=await getSession(s.id);
  expect(resumed.message).toBe('Ponawiam automatycznie (próba 1/3): agent uzupełnia braki wyniku.');
  expect(resumed.input.agent_continuation).toMatchObject({chain:'agent',round:1,gaps:['Brak ads.']});
  await workerTick();
  const done=await settled(s.id);
  expect(done.status).toBe(final);
  const sessions=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(sessions).toHaveLength(1);expect(messages).toHaveLength(1);
  const first=(await baza().query("SELECT provider_checkpoint->>'sesja' AS sesja FROM app_calls WHERE session_id=$1 AND tool='stage_agent' ORDER BY created_at LIMIT 1",[s.id])).rows[0].sesja;
  expect(messages[0].path).toBe(`/v1/sessions/${first}/messages`);
  expect(messages[0].body.prompt).toContain('Aplikacja przyjęła Twój wynik tylko częściowo');expect(messages[0].body.prompt).toContain('- Brak ads.');
  const turns=(await baza().query("SELECT arguments->>'step' AS step,status FROM app_calls WHERE session_id=$1 AND tool='stage_agent' ORDER BY created_at",[s.id])).rows;
  expect(turns).toEqual([{step:'agent-1',status:'complete'},{step:'agent-uzupelnienie1-1',status:'complete'}]);
  if(fixes){expect(done.result.ads.map((a:any)=>a.id)).toEqual([701]);return;}
  // Drugi wynik częściowy: bez kolejnej próby automatycznej, z komunikatem dla operatorki.
  await recoverStale();await recoverStale();
  const left=await getSession(s.id);
  expect(left.next_auto_retry_at).toBeNull();expect(left.auto_recovery).toMatchObject({klasa:'permanent'});
  expect(left.auto_recovery.komunikat).toContain('Agent raz uzupełniał braki automatycznie');
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'))).toHaveLength(1);
 });
});
