// „Szukaj z AI” ze źródłem Instagram: agent w Chrome maszyny środowiska zapisuje przez MCP aplikacji materiały,
// profile, interakcje i kandydatów na bieżąco; ten sam przedmiot scala się w jednego kandydata, FoldaBake nie wraca, zatrzymanie
// blokuje kliknięcia, wznowienie nie klika ponownie, a GetHookd i Instagram pracują w jednej sesji. Produkt jest zwykłym produktem.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeRun,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {createSession,resumeSearch} from './search/store';
import {runSearchSession,stopSearchAgents,searchMcp,searchCapability} from './search/agent';
import {instagramMcp,instagramCapability,instagramSettings,instagramDeps,instagramDetail,instagramUrl,startInstagramCheck,instagramStatus,calibrationAccounts,instagramPrompt} from './search/instagram';
import {PRODUCT_QUERY} from './workflow';

const enabled=!!process.env.TEST_DATABASE_URL;
const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(4000,1)]);
const rpc=(id:string,method:string,params:any={},token=instagramCapability(id))=>instagramMcp(new Request(`https://app.test/api/search/${id}/instagram/mcp`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),id);
const tool=async(id:string,name:string,args:any={})=>{const r=await (await rpc(id,'tools/call',{name,arguments:args})).json();if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};
const ghTool=async(id:string,name:string,args:any={})=>{const r=await (await searchMcp(new Request(`https://app.test/api/search/${id}/mcp`,{method:'POST',headers:{authorization:`Bearer ${searchCapability(id)}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}),id)).json();if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};
const one=async(sql:string,params:any[]=[])=>(await baza().query(sql,params)).rows[0];
const waitFor=async(check:()=>Promise<boolean>)=>{for(let i=0;i<400;i++){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw new Error('timeout');};
const reel=(id:string)=>`https://www.instagram.com/reel/${id}/`;
const candidate=(extra:Record<string,unknown>={})=>({name_pl:'Stolik do puzzli na kanapę',family:'stolik nakładany na oparcie kanapy',brand:{handle:'@sofaridge.example',name:'Sofaridge'},
 store:{url:'https://sofaridge.example/products/puzzle-table',confirmed:true,evidence:'Link w bio prowadzi do sklepu z tym stolikiem'},
 summary:'Stolik na oparcie kanapy do puzzli i kawy; dobry prezent dla fanów układanek.',niche:'puzzle',problem:'Brak miejsca na puzzle przy kanapie',wow:'Nakłada się na oparcie',
 gift:{potential:true},variants:['dąb'],materials:[{url:'https://www.instagram.com/sofaridge.example/reel/AAA111/?igsh=x',published_at:'2026-10-01',views:135000,likes:null,comments:210,watched:true}],
 response:'Pytania o cenę i dostawę do UK',caveats:[],...extra});

describe.skipIf(!enabled)('Szukaj z AI — Instagram',()=>{
 let fake:FakeSrodowisko;const realFetch=globalThis.fetch;const realFetchPublic=instagramDeps.fetchPublic;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='search-instagram-test-secret-0000000';process.env.GETHOOKD_AI_TOKEN='test';process.env.SEARCH_AGENT_POLL_MS='20';
  process.env.ASSET_DIR=await mkdtemp(path.join(tmpdir(),'search-instagram-'));await initDb();fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions,search_instagram_interactions,search_instagram_checks CASCADE');
  await baza().query("DELETE FROM known_product_exclusions WHERE fingerprint<>'instagram-foldabake'");
  // Wiersz startowy ze schematu; inny plik testów na tej samej bazie mógł go wyczyścić.
  await baza().query(`INSERT INTO known_product_exclusions(name,url,family,fingerprint)
   VALUES('FoldaBake — mata do pieczenia składana w tackę','https://www.instagram.com/foldabake.example/','składana silikonowa mata do pieczenia z rantem','instagram-foldabake')
   ON CONFLICT(fingerprint) DO NOTHING`);
  fake.calls.length=0;fake.failures.length=0;fake.autopilot(null);stopSearchAgents(false);
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);
  // Bez sieci: zdjęcie ze sklepu ribbonstudio jest dostępne, reszta nie.
  instagramDeps.fetchPublic=(async(url:string)=>{if(url==='https://cdn.test/ribbon.jpg')return {url,bytes:Buffer.concat([Buffer.from([0xff,0xd8,0xff]),Buffer.alloc(5000,2)]),mimeType:'image/jpeg',status:200,headers:{}};throw new Error('offline');}) as any;
 });
 afterEach(()=>{fake.autopilot(null);instagramDeps.fetchPublic=realFetchPublic;vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{stopSearchAgents(false);await fake.close();await closeDb();});

 type Turn=(run:FakeRun)=>Promise<void|'hold'|{reply?:string;files?:Record<string,unknown>}>;
 function agent(handlers:{instagram?:Turn[];gethookd?:Turn[]}){
  const errors:unknown[]=[];const n={instagram:0,gethookd:0};
  fake.autopilot((run,session)=>{run.state='running';const kind=session.body.metadata?.kind==='instagram_search'?'instagram':'gethookd';const turn=handlers[kind]?.[n[kind]++];void (async()=>{
   let out:any;try{if(!turn)throw new Error(`Nieoczekiwana tura ${kind}`);out=await turn(run);}catch(error){errors.push(error);}
   if(out!=='hold')fake.finish(run.run_id,{state:'succeeded',result:out?.reply??'Gotowe.',files:out?.files});
  })();});
  return errors;
 }
 const start=(target:number,sources:('gethookd'|'instagram')[]=['instagram'])=>createSession(randomUUID(),5,'prezenty',{sources,instagram:instagramSettings({minutes:30,target,stream:'feed'})});

 it.each([
  [{logged_in:true},'failed',false],
  [{logged_in:true,username:'inne.konto'},'blocked',false],
  [{logged_in:true,username:'ig.operator.01'},'ok',true],
 ])('sprawdzenie logowania weryfikuje konto, nie samo logged_in: %j',async(result,state,logged)=>{
  fake.autopilot(run=>fake.finish(run.run_id,{state:'succeeded',result:JSON.stringify(result)}));
  await startInstagramCheck();
  const status=await instagramStatus();
  expect(status.login).toMatchObject({state,logged_in:logged});
 });

 it('agent zapisuje na bieżąco; rolki jednego przedmiotu to jeden kandydat; FoldaBake i powtórki nie wracają; produkt jest zwykłym produktem',async()=>{
  const {session:s}=await start(2);
  expect(s.settings).toMatchObject({sources:['instagram'],max_minutes:35,instagram:{account:'ig.operator.01',worker_id:'worker-1',model:'gpt-6.1-sol',effort:'low',stream:'feed',minutes:30,target:2}});
  let couch='';
  const errors=agent({instagram:[async run=>{
   await expect(tool(s.id,'report_status',{logged_in:true})).rejects.toThrow('Odczytaj nazwę zalogowanego konta');
   expect(run.prompt).toContain('@ig.operator.01');expect(run.prompt).toContain('Nie interesuje mnie');
   const ctx=await tool(s.id,'get_context');
   expect(ctx).toMatchObject({account:'ig.operator.01',target:2,missing:2,stop:false});
   expect(ctx.examples.rejected[0]).toMatchObject({handle:'foldabake.example'});expect(ctx).not.toHaveProperty('calibration_accounts');
   vi.stubEnv('INSTAGRAM_SEARCH_CALIBRATION','["@lampkowo_demo","pufka.example"]');
   expect((await tool(s.id,'get_context')).calibration_accounts).toEqual(['https://www.instagram.com/lampkowo_demo/','https://www.instagram.com/pufka.example/']);
   vi.stubEnv('INSTAGRAM_SEARCH_CALIBRATION','');
   expect(await tool(s.id,'report_status',{logged_in:true,username:'ig.operator.01'})).toMatchObject({ok:true,stop:false});
   const rec=await tool(s.id,'record_materials',{items:[{url:reel('H1'),note:'humor'},{url:reel('H2')},{url:reel('H3')},{url:'https://example.com/x'},
    {url:'https://www.instagram.com/sofaridge.example/reel/AAA111/',has_product:true,watch_level:'watched',outcome:'checked',metrics:{views:135000,likes:null}}]});
   expect(rec).toMatchObject({saved:4,invalid:['https://example.com/x']});
   await tool(s.id,'record_profile',{handle:'sofaridge.example',kind:'brand',followers:12000,store_url:'https://sofaridge.example'});
   expect(await tool(s.id,'check_interaction',{target_url:reel('AAA111'),action:'like'})).toMatchObject({allowed:true});
   await tool(s.id,'record_interaction',{target_url:reel('AAA111'),action:'like',intent:'pasujący produkt',result:'done',confirmed:true});
   expect(await tool(s.id,'check_interaction',{target_url:reel('AAA111'),action:'like'})).toMatchObject({allowed:false});
   expect(await tool(s.id,'check_interaction',{target_url:reel('AAA111'),action:'follow'})).toMatchObject({allowed:false});
   await tool(s.id,'record_interaction',{target_url:reel('H1'),action:'not_interested',result:'unavailable',confirmed:false,note:'brak opcji w menu'});
   const saved=await tool(s.id,'save_candidate',candidate());
   expect(saved).toMatchObject({saved:true,photo:false});couch=saved.product_id;
   expect(saved.message).toContain(`wynik/instagram/${couch}.png`);
   const merged=await tool(s.id,'save_candidate',candidate({name_pl:'Stolik puzzlowy',variants:['orzech'],materials:[{url:reel('BBB222'),views:48000,watched:true}]}));
   expect(merged).toMatchObject({saved:false,merged:true,product_id:couch});
   const pinch=await tool(s.id,'save_candidate',candidate({name_pl:'Mata do pieczenia składana w tackę',family:'mata do pieczenia z rantem',brand:{handle:'foldabake.example'},store:null,materials:[{url:reel('PP1'),views:642000,watched:true}]}));
   expect(pinch).toMatchObject({saved:false,duplicate:true,rejected_before:true});
   const ribbon=await tool(s.id,'save_candidate',candidate({name_pl:'Drukarka do wstążek',family:'drukarka do nadruków na wstążkach',brand:{handle:'ribbonstudio.example'},store:{url:'https://ribbonstudio.example',confirmed:false},
    price:null,image_url:'https://cdn.test/ribbon.jpg',materials:[{url:reel('SR1'),likes:23373,views:null,watched:true}]}));
   expect(ribbon).toMatchObject({saved:true,photo:true});
   expect(await tool(s.id,'save_candidate',candidate({name_pl:'Sowa z latarnią',family:'lampka sowa z latarnią',brand:{handle:'lanternkit.example'},store:null,materials:[{url:reel('CL1'),watched:true}]}))).toMatchObject({saved:false,stop:true});
   await tool(s.id,'finish',{summary:'Dwa produkty',limitations:['Jeden film się nie odtwarzał']});
   return {reply:'Zapisano dwa produkty.',files:{[`instagram/${couch}.png`]:png}};
  }]});
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  const done=await one('SELECT status,message,error FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  expect(done).toMatchObject({status:'complete',error:null});expect(done.message).toContain('Instagram: zapisano 2 z 2');
  const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/sessions')!;
  expect(post.body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'low',browser:true,web_search:false,worker_id:'worker-1',mcp:{servers:[{name:'aplikacja',url:expect.stringContaining(`/api/search/${s.id}/instagram/mcp`)}]}});
  const products=(await baza().query(`${PRODUCT_QUERY} WHERE p.session_id=$1 ORDER BY p.created_at`,[s.id])).rows;
  expect(products.map(p=>p.name)).toEqual(['Stolik do puzzli na kanapę','Drukarka do wstążek']);
  const [table,ribbon]=products;
  expect(Number(table.ad_id)).toBeLessThan(0);
  expect(table).toMatchObject({landing_page:'https://sofaridge.example/products/puzzle-table',share_url:reel('AAA111'),days_active:null,brand_name:'Sofaridge'});
  expect(table.evidence).toMatchObject({source:'instagram',manual:true,brand:{id:null,name:'Sofaridge'},instagram_source:{handle:'sofaridge.example',profile_url:'https://www.instagram.com/sofaridge.example/'}});
  expect(table.evidence.instagram.materials.map((m:any)=>m.url)).toEqual([reel('AAA111'),reel('BBB222')]);
  expect(table.evidence.instagram.materials[0]).toMatchObject({views:135000,likes:null,comments:210});
  expect(table.evidence.instagram.variants).toEqual(['dąb','orzech']);
  expect(table.evidence.instagram.ads_check.status).toBe('unverified');
  expect(ribbon.landing_page).toBe('');expect(ribbon.evidence.instagram.caveats).toEqual(expect.arrayContaining(['Sklep marki niepotwierdzony.','Brak ceny.']));
  // Zdjęcie: ze sklepu od razu, z kadru agenta po przebiegu — oba jako zakończony etap „Sklep” jak przy własnym produkcie.
  expect(table.image_url).toBeTruthy();expect(ribbon.image_url).toBeTruthy();
  const stores=(await baza().query("SELECT product_id,status,result FROM app_sessions WHERE product_id=ANY($1) AND stage='store'",[[table.id,ribbon.id]])).rows;
  expect(stores).toHaveLength(2);expect(stores.every(r=>r.status==='completed'&&r.result.source_mode==='manual_v1'&&r.result.assets.length===1)).toBe(true);
  const detail=await instagramDetail(await one('SELECT * FROM ai_product_search_sessions WHERE id=$1',[s.id]));
  expect(detail).toMatchObject({phase:'finished',limitations:['Jeden film się nie odtwarzał'],counters:{viewed:7,skipped:3,profiles:1,saved:2,likes:1,follows:0,not_interested:0}});
  expect(detail!.counters.duplicates).toBe(1);
  expect(await one("SELECT logged_in,username FROM search_instagram_checks WHERE search_session_id=$1",[s.id])).toEqual({logged_in:true,username:'ig.operator.01'});
 });

 it('zatrzymanie blokuje kliknięcia; wznowienie kontynuuje tę samą sesję i nie powtarza polubienia',async()=>{
  const {session:s}=await start(3);
  let firstRun:FakeRun|null=null;
  const errors=agent({instagram:[async run=>{
   firstRun=run;await tool(s.id,'report_status',{logged_in:true,username:'ig.operator.01'});
   await tool(s.id,'record_interaction',{target_url:reel('L1'),action:'like',result:'done',confirmed:true});
   await tool(s.id,'save_candidate',candidate());
   return 'hold';
  },async run=>{
   expect(run.kind).toBe('message');expect(run.prompt).toContain('Wznowienie');
   expect(await tool(s.id,'check_interaction',{target_url:reel('L1'),action:'like'})).toMatchObject({allowed:false});
   const ctx=await tool(s.id,'get_context');expect(ctx.saved_products).toHaveLength(1);expect(ctx.interactions_done[0]).toMatchObject({target_url:reel('L1'),action:'like',result:'done'});
   await tool(s.id,'finish',{summary:'Brak kolejnych trafnych'});
  }]});
  const first=runSearchSession(s.id);
  await waitFor(async()=>!!(await one("SELECT 1 AS x FROM ai_product_search_results WHERE session_id=$1",[s.id])));
  await baza().query("UPDATE ai_product_search_sessions SET status='cancelled',finished_at=now() WHERE id=$1",[s.id]);
  expect(await tool(s.id,'check_interaction',{target_url:reel('L2'),action:'like'})).toMatchObject({allowed:false,stop:true});
  expect(await tool(s.id,'save_candidate',candidate({name_pl:'Inny',family:'inna rodzina',materials:[{url:reel('X9'),watched:true}]}))).toMatchObject({saved:false});
  await first;
  await waitFor(async()=>firstRun?.state==='cancelled');
  expect((await one("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='instagram_session'",[s.id])).result.phase).toBe('stopped');
  const resumed=await resumeSearch(s.id);expect(resumed.created).toBe(true);
  expect(new Date(resumed.session.settings.instagram.deadline_at).getTime()).toBeGreaterThan(Date.now()+20*60_000);
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  expect(await one('SELECT status FROM ai_product_search_sessions WHERE id=$1',[s.id])).toEqual({status:'partial'});
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  expect((await baza().query('SELECT count(*)::int AS n FROM search_instagram_interactions')).rows[0].n).toBe(1);
 });

 it('wymagane logowanie: sesja kończy się jasnym komunikatem bez dalszych tur',async()=>{
  const {session:s}=await start(2);
  const errors=agent({instagram:[async()=>{expect(await tool(s.id,'report_status',{logged_in:false,blocker:'login_required'})).toMatchObject({stop:true});await tool(s.id,'finish',{summary:'Strona logowania'});}]});
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  const done=await one('SELECT status,message FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  expect(done.status).toBe('failed');expect(done.message).toContain('wymaga zalogowania');
  expect((await instagramDetail(await one('SELECT * FROM ai_product_search_sessions WHERE id=$1',[s.id])))!.phase).toBe('login_required');
 });

 it('GetHookd i Instagram w jednej sesji: oba tory zapisują do tej samej listy, koniec zapisuje się raz',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   if(!String(url).startsWith('https://app.gethookd.ai/'))return realFetch(url,init);
   const {name}=JSON.parse(init.body).params;
   return Response.json({result:{content:[{type:'text',text:JSON.stringify({used_credits:0,remaining_credits:90,data:name==='list_niches'?[{id:1,name:'Home'}]:[]})}]}});
  }));
  const {session:s}=await start(1,['gethookd','instagram']);
  expect(s.settings.sources).toEqual(['gethookd','instagram']);expect(s.settings.max_minutes).toBe(35);
  expect(new Date(s.settings.gethookd_deadline_at).getTime()).toBeLessThan(new Date(s.deadline_at).getTime());
  const errors=agent({
   gethookd:[async()=>{await ghTool(s.id,'finish',{reason:'Nic trafnego w GetHookd',candidates:[]});}],
   instagram:[async()=>{await tool(s.id,'save_candidate',candidate());await tool(s.id,'finish',{summary:'Jeden'});}],
  });
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  const done=await one('SELECT status,message FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  expect(done.status).toBe('partial');expect(done.message).toContain('GetHookd:');expect(done.message).toContain('Instagram: zapisano 1 z 1');
  expect((await baza().query('SELECT name FROM ai_product_search_results WHERE session_id=$1',[s.id])).rows).toEqual([{name:'Stolik do puzzli na kanapę'}]);
 });

 it('kanoniczne linki Instagrama',()=>{
  expect(instagramUrl('https://www.instagram.com/sofaridge.example/reel/AAA111/?igsh=1')).toBe(reel('AAA111'));
  expect(instagramUrl('https://instagram.com/reels/XYZ/')).toBe(reel('XYZ'));
  expect(instagramUrl('https://www.instagram.com/p/ABC/')).toBe('https://www.instagram.com/p/ABC/');
  expect(instagramUrl('https://www.instagram.com/Sofaridge.example/')).toBe('https://www.instagram.com/sofaridge.example/');
  expect(instagramUrl('https://evil.test/reel/AAA/')).toBeNull();
 });
});

describe('Szukaj z AI — Instagram, konta kalibracyjne',()=>{
 afterEach(()=>{vi.unstubAllEnvs();});
 const s={id:'s-ig',hints:'',settings:{instagram:{account:'ig.operator.01',stream:'feed',minutes:30,target:2}}};
 it('bez INSTAGRAM_SEARCH_CALIBRATION lista jest pusta, a prompt nie wspomina kont kalibracyjnych',()=>{
  vi.stubEnv('INSTAGRAM_SEARCH_CALIBRATION','');
  expect(calibrationAccounts()).toEqual([]);
  const prompt=instagramPrompt(s);
  expect(prompt).not.toContain('calibration_accounts');expect(prompt).toContain('explore/tags/tiktokmademebuyit/, potem wróć do strumienia');
 });
 it('konta z INSTAGRAM_SEARCH_CALIBRATION: bez „@”, bez powtórek i niepoprawnych nazw; prompt kieruje do nich agenta',()=>{
  vi.stubEnv('INSTAGRAM_SEARCH_CALIBRATION',JSON.stringify(['@lampkowo_demo','Lampkowo_demo','pufka.example','zła nazwa!',7]));
  expect(calibrationAccounts()).toEqual(['lampkowo_demo','pufka.example']);
  expect(instagramPrompt(s)).toContain('i konta z calibration_accounts (kalibracja, nie gotowe propozycje)');
 });
 it('niepoprawny JSON albo coś innego niż tablica daje pustą listę',()=>{
  for(const v of ['{','"lampkowo_demo"','{"a":1}']){vi.stubEnv('INSTAGRAM_SEARCH_CALIBRATION',v);expect(calibrationAccounts()).toEqual([]);}
 });
});
