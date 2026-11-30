// Szukaj z AI jako jedna sesja agenta: serwer MCP wyszukiwania (klucz, budżet, filtry), pełny przebieg z udawanym
// środowiskiem (agent woła narzędzia aplikacji, finish, braki wracają wiadomością w tej samej sesji), odzyskanie zlecenia
// po utraconej odpowiedzi i po restarcie bez drugiego zlecenia oraz dawna pętla dla rozpoczętych sesji.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeRun,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {createSession,resumeSearch} from './search/store';
import {runSearchSession,searchMcp,searchCapability,stopSearchAgents} from './search/agent';
import {stageCapability} from './stage-mcp';
import {searchContext} from './fleet';

const enabled=!!process.env.TEST_DATABASE_URL;
const ad=(id:number,extra:Record<string,unknown>={})=>({id,status:'active',days_active:60,countries:['US'],language:'en',landing_page:`https://shop${id}.test/product`,share_url:`https://app.gethookd.ai/share/${id}`,title:`Gadget ${id}`,body:`Solves problem ${id}`,brand:{id,name:`Brand ${id}`},...extra});
const cand=(adId:number,name:string)=>({ad_id:adId,name,family:`Rodzina ${name}`,problem:'Codzienny problem w domu',reason:'Aktywna reklama od 60 dni w USA',risks:'Sprawdź dostawcę',next_check:'Zamów próbkę',physical_gadget:true,excluded_category:false,already_known:false});
const rpc=(id:string,method:string,params:any={},token=searchCapability(id))=>searchMcp(new Request(`https://app.test/api/search/${id}/mcp`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),id);
const tool=async(id:string,name:string,args:any={})=>{const r=await (await rpc(id,'tools/call',{name,arguments:args})).json();if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};
const one=async(sql:string,params:any[]=[])=>(await baza().query(sql,params)).rows[0];
const waitFor=async(check:()=>Promise<boolean>)=>{for(let i=0;i<400;i++){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw new Error('timeout');};

describe.skipIf(!enabled)('Szukaj z AI jako sesja agenta',()=>{
 let fake:FakeSrodowisko;const realFetch=globalThis.fetch;
 const envSessions=(id:string)=>[...fake.sessions.values()].filter(x=>x.key.includes(id)).length;
 let catalog:Map<number,any>;let searches:any[];let gethookd:string[];
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='search-agent-test-secret-000000000';process.env.GETHOOKD_AI_TOKEN='test';process.env.SEARCH_AGENT_POLL_MS='20';
  await initDb();fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions,known_product_exclusions CASCADE');fake.calls.length=0;fake.failures.length=0;fake.autopilot(null);fake.queries(null);stopSearchAgents(false);
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);
  catalog=new Map([...[201,202,203,204,205,211,212,213,214].map(id=>[id,ad(id)] as [number,any]),[206,ad(206,{days_active:10})]]);
  // Reklama 203 przy końcowym sprawdzeniu nie jest już aktywna.
  const final=new Map([[203,ad(203,{status:'inactive'})]]);
  searches=[];gethookd=[];
  const results:Record<string,number[]>={'drain hair catcher':[201,202,203,204,205,206],'jar opener':[211,212,213,214]};
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   if(!String(url).startsWith('https://app.gethookd.ai/'))return realFetch(url,init);
   const {name,arguments:args}=JSON.parse(init.body).params;gethookd.push(name);
   const reply=(payload:any)=>Response.json({result:{content:[{type:'text',text:JSON.stringify({used_credits:0,remaining_credits:90,...payload})}]}});
   if(name==='get_user_profile')return reply({});
   if(name==='list_niches')return reply({data:[{id:12,name:'Home & Kitchen'}]});
   if(name==='get_ad')return reply({data:final.get(args.ad_id)??catalog.get(args.ad_id)});
   searches.push(args);const ids=(results[args.query]??[]).slice(0,args.limit);
   return reply({data:ids.map(id=>catalog.get(id)),used_credits:ids.length/100});
  }));
 });
 afterEach(()=>{fake.autopilot(null);vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{stopSearchAgents(false);await fake.close();await closeDb();});

 // Agent na VM: każda tura to async funkcja wołająca narzędzia aplikacji; błąd w niej nie zawiesza testu.
 // Tura zwraca 'hold' (przebieg trwa dalej) albo {reply} — ostatnią wiadomość agenta.
 function agent(turns:((run:FakeRun)=>Promise<void|'hold'|{reply:string}>)[]){
  const errors:unknown[]=[];let n=0;
  fake.autopilot(run=>{run.state='running';const turn=turns[n++];void (async()=>{
   let out:void|'hold'|{reply:string}=undefined;
   try{if(!turn)throw new Error('Nieoczekiwana tura agenta');out=await turn(run);}catch(error){errors.push(error);}
   if(out!=='hold')fake.finish(run.run_id,{state:'succeeded',result:out?.reply??'Gotowe.'});
  })();});
  return errors;
 }

 it('nowa sesja: agent szuka przez aplikację, finish przechodzi tę samą walidację, braki wracają w tej samej sesji',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'kuchnia i łazienka');
  expect(s.settings.agent_flow).toBe('session_v1');expect(s.prompt).toContain('serwerze MCP „aplikacja”');expect(s.prompt).toContain('budżet 5 kredytów');
  const errors=agent([
   async()=>{
    const ctx=await tool(s.id,'get_context');
    expect(ctx).toMatchObject({target:5,missing:5,budget:{credits_total:5,credits_left:5},filters:{geo:'US,GB',language:'en',min_days_active:30},niches:[{id:12,name:'Home & Kitchen'}]});
    expect(ctx.hints.text).toBe('kuchnia i łazienka');
    expect((await tool(s.id,'search_ads',{query:'cleaning'})).message).toContain('konkretny gadżet');
    const found=await tool(s.id,'search_ads',{query:'drain hair catcher',limit:6,geo:'PL',run_time:1,status:'inactive'});
    expect(found.ads.map((a:any)=>a.id)).toEqual([201,202,203,204,205]);
    expect(found.budget).toMatchObject({credits_reserved:.12,credits_used:.06,credits_left:4.88});
    await expect(tool(s.id,'get_ad',{ad_id:999})).rejects.toThrow('spełniających próg');
    expect((await tool(s.id,'get_ad',{ad_id:202})).eligible).toBe(true);
    await tool(s.id,'finish',{reason:'Trzy tropy',candidates:[cand(201,'Łapacz włosów'),cand(202,'Sitko do zlewu'),cand(203,'Zatyczka odpływu'),cand(999,'Zmyślony')],rejected:[]});
   },
   async run=>{
    expect(run.kind).toBe('message');
    expect(run.prompt).toContain('999');expect(run.prompt).toContain('203');expect(run.prompt).toContain('brakuje 3');
    const ctx=await tool(s.id,'get_context');
    expect(ctx.saved_products.map((p:any)=>p.ad_id)).toEqual([201,202]);
    expect(ctx.searches_done.map((q:any)=>q.query)).toEqual(['drain hair catcher']);
    expect(ctx.last_check.rejections.map((r:any)=>r.ad_id).sort()).toEqual([203,999]);
    await tool(s.id,'search_ads',{query:'jar opener',limit:4});
    await tool(s.id,'finish',{result:{reason:'Uzupełnienie',candidates:[cand(211,'Otwieracz słoików'),cand(212,'Nakładka na słoik'),cand(213,'Klucz do zakrętek')]}});
   },
  ]);
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  const done=await one('SELECT * FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  expect(done).toMatchObject({status:'complete',error:null,budget_units:500,reserved_units:20,used_units:10,step:4});
  expect((await baza().query('SELECT ad_id FROM ai_product_search_results WHERE session_id=$1 ORDER BY ad_id',[s.id])).rows.map(r=>Number(r.ad_id))).toEqual([201,202,211,212,213]);
  // Filtry twarde ustawia aplikacja; ogólne hasło nie trafiło do GetHookd.
  expect(searches).toHaveLength(2);expect(searches[0]).toMatchObject({query:'drain hair catcher',geo:'US,GB',language:'en',status:'active',run_time:30,limit:6});
  expect(gethookd.filter(t=>t==='get_user_profile')).toHaveLength(2);
  const posts=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
  expect(posts).toHaveLength(1);
  expect(posts[0].body.mcp).toEqual({servers:[{name:'aplikacja',url:expect.stringContaining(`/api/search/${s.id}/mcp`),headers:{Authorization:`Bearer ${searchCapability(s.id)}`}}]});
  expect(posts[0].body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'medium',web_search:false,browser:false,computer_use:false});
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(messages).toHaveLength(1);expect(messages[0].path).toBe(`/v1/sessions/${[...fake.sessions.keys()][0]}/messages`);
  expect((await baza().query("SELECT status FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_session' ORDER BY fingerprint",[s.id])).rows).toEqual([{status:'complete'},{status:'complete'}]);
  const finishes=(await baza().query("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_finish' ORDER BY created_at",[s.id])).rows;
  expect(finishes.map(f=>f.result.accepted)).toEqual([2,3]);
  expect((await baza().query("SELECT status FROM app_search_model_calls WHERE session_id=$1",[s.id])).rows).toEqual([{status:'complete'},{status:'complete'}]);
 });

 it('serwer MCP: tylko klucz tej sesji wyszukiwania; budżet, kroki i czas egzekwuje aplikacja',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'');
  expect((await rpc(s.id,'tools/list',{},'zly-klucz')).status).toBe(401);
  expect((await rpc(s.id,'tools/list',{},stageCapability(s.id))).status).toBe(401);
  expect((await rpc(s.id,'tools/list',{},searchCapability(randomUUID()))).status).toBe(401);
  expect((await (await rpc(s.id,'tools/list')).json()).result.tools.map((t:any)=>t.name)).toEqual(['get_context','search_ads','get_ad','finish']);
  // Rezerwa prawie wyczerpana: większa próbka nie idzie do GetHookd, mniejsza mieści się w 5 kredytach.
  await baza().query('UPDATE ai_product_search_sessions SET reserved_units=490 WHERE id=$1',[s.id]);
  expect((await tool(s.id,'search_ads',{query:'jar opener',limit:15})).message).toContain('Brak rezerwy');
  expect(searches).toHaveLength(0);
  const ok=await tool(s.id,'search_ads',{query:'jar opener',limit:5});
  expect(ok.budget).toMatchObject({credits_reserved:5,credits_left:0});expect(searches).toHaveLength(1);
  expect((await tool(s.id,'search_ads',{query:'drain hair catcher',limit:1})).message).toContain('Brak rezerwy');
  expect(await one('SELECT reserved_units,budget_units FROM ai_product_search_sessions WHERE id=$1',[s.id])).toEqual({reserved_units:500,budget_units:500});
  await expect(tool(s.id,'finish',{reason:'x',candidates:[{ad_id:'211'}]})).rejects.toThrow('Niepoprawny wynik finish');
  await baza().query('UPDATE ai_product_search_sessions SET step=30 WHERE id=$1',[s.id]);
  await expect(tool(s.id,'get_ad',{ad_id:211})).rejects.toThrow('limit 30 kroków');
  await baza().query("UPDATE ai_product_search_sessions SET step=0,reserved_units=0,deadline_at=now()+interval '60 seconds' WHERE id=$1",[s.id]);
  await expect(tool(s.id,'search_ads',{query:'drain hair catcher',limit:1})).rejects.toThrow('Czas na szukanie minął');
  // Dawna sesja (bez agent_flow) nie ma narzędzi agenta.
  await baza().query("UPDATE ai_product_search_sessions SET settings=settings-'agent_flow' WHERE id=$1",[s.id]);
  await expect(tool(s.id,'get_context')).rejects.toThrow('nie jest prowadzona przez agenta');
 });

 it('utracona odpowiedź na zlecenie i padnięcie runnera: wznowienie odczytuje ten sam przebieg po kluczu, bez drugiego zlecenia',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'');
  // Środowisko przyjęło sesję, ale odpowiedź zginęła; odczyty po kluczu też chwilowo nie działają, więc runner się poddaje.
  fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:503,code:'unavailable',message:'restart',afterAccept:true});
  for(let i=0;i<5;i++)fake.failures.push({method:'GET',path:/^\/v1\/runs$/,status:503,code:'unavailable',message:'restart'});
  await runSearchSession(s.id);
  const failed=await one('SELECT status,error FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  expect(failed.status).toBe('failed');expect(failed.error).toContain('503');
  const turn=await one("SELECT status,result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_session'",[s.id]);
  expect(turn.status).toBe('running');expect(turn.result.attempted_at).toBeTruthy();expect(turn.result.run_id).toBeUndefined();
  expect(envSessions(s.id)).toBe(1);
  const errors=agent([async()=>{
   await tool(s.id,'search_ads',{query:'drain hair catcher',limit:5});
   await tool(s.id,'finish',{reason:'Pięć',candidates:[cand(201,'Łapacz włosów'),cand(202,'Sitko do zlewu'),cand(204,'Szczotka do odpływu'),cand(205,'Sitko prysznicowe'),cand(203,'Zatyczka')]});
  },async()=>{
   await tool(s.id,'finish',{reason:'Brak dalszych trafnych produktów w budżecie',candidates:[]});
  }]);
  const resumed=await resumeSearch(s.id);expect(resumed.created).toBe(true);
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  expect(envSessions(s.id)).toBe(1);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  expect(fake.calls.some(c=>c.method==='GET'&&c.path.startsWith('/v1/runs?idempotency_key='))).toBe(true);
  const done=await one('SELECT status,error,message FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  // 203 odpada przy końcowym sprawdzeniu, agent zgłasza brak dalszych: wynik częściowy, nie błąd.
  expect(done.status).toBe('partial');expect(done.error).toBeNull();expect(done.message).toContain('Agent nie znalazł więcej trafnych produktów');
  expect((await one('SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1',[s.id])).n).toBe(4);
 });

 it('restart w trakcie tury: nowy runner odbiera ten sam przebieg, płatne wyszukiwanie nie jest powtarzane',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'');
  let first:FakeRun|null=null;
  const errors=agent([async run=>{
   first=run;
   await tool(s.id,'search_ads',{query:'drain hair catcher',limit:6});
   await tool(s.id,'finish',{reason:'Dwa pewne',candidates:[cand(201,'Łapacz włosów'),cand(202,'Sitko do zlewu')]});
   return 'hold';
  },async run=>{
   expect(run.prompt).toContain('brakuje 3');
   await tool(s.id,'finish',{reason:'Z już znalezionych',candidates:[cand(204,'Szczotka do odpływu'),cand(205,'Sitko prysznicowe'),cand(211,'Spoza wyników')]});
  },async run=>{
   expect(run.prompt).toContain('211');
   await tool(s.id,'search_ads',{query:'jar opener',limit:1});
   await tool(s.id,'finish',{reason:'Ostatni',candidates:[cand(211,'Otwieracz słoików')]});
  }]);
  const runner=searchContext.run({sessionId:s.id,runToken:s.settings.run_token},()=>runSearchSession(s.id));
  await waitFor(async()=>(await one('SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1',[s.id])).n===2);
  // Zamykanie aplikacji: runner odpina się bez anulowania agenta i bez zamykania sesji; po restarcie sesja jest przerwana.
  stopSearchAgents();await runner;stopSearchAgents(false);
  expect((await one('SELECT status FROM ai_product_search_sessions WHERE id=$1',[s.id])).status).toBe('running');
  await baza().query("UPDATE ai_product_search_sessions SET status='interrupted',finished_at=now() WHERE id=$1",[s.id]);
  fake.finish(first!.run_id,{state:'succeeded',result:'Zapisałem wybór.'});
  await resumeSearch(s.id);
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  expect(await one('SELECT status,error,reserved_units,used_units FROM ai_product_search_sessions WHERE id=$1',[s.id])).toEqual({status:'complete',error:null,reserved_units:14,used_units:7});
  expect(searches.map(q=>q.query)).toEqual(['drain hair catcher','jar opener']);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(messages).toHaveLength(2);expect(messages.every(m=>m.path===`/v1/sessions/${first!.session_id}/messages`)).toBe(true);
  expect(first!.state).toBe('succeeded');
 });

 it('bez finish: braki wracają wiadomością, wybór z odpowiedzi przechodzi tę samą ocenę, liczba tur jest ograniczona',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'');
  const errors=agent([
   async()=>{await tool(s.id,'search_ads',{query:'drain hair catcher',limit:5});return {reply:'Szukałem, ale zapomniałem o finish.'};},
   async run=>{expect(run.prompt).toContain('Nie wywołałeś narzędzia finish');return {reply:'```json\n'+JSON.stringify({reason:'Dwa',candidates:[cand(201,'Łapacz włosów'),cand(202,'Sitko do zlewu')]})+'\n```'};},
   async run=>{expect(run.prompt).toContain('przyjęto 2');return {reply:'Nie mam nic więcej.'};},
  ]);
  await runSearchSession(s.id);
  expect(errors).toEqual([]);
  const done=await one('SELECT status,error,message FROM ai_product_search_sessions WHERE id=$1',[s.id]);
  expect(done).toMatchObject({status:'partial',error:null});expect(done.message).toContain('3 tury');
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'))).toHaveLength(2);
  expect((await baza().query('SELECT ad_id FROM ai_product_search_results WHERE session_id=$1 ORDER BY ad_id',[s.id])).rows.map(r=>Number(r.ad_id))).toEqual([201,202]);
 });

 it('zatrzymanie przez operatorkę w trakcie tury przerywa agenta w środowisku',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'');
  let first:FakeRun|null=null;
  const errors=agent([async run=>{first=run;return 'hold';}]);
  const runner=runSearchSession(s.id);
  await waitFor(async()=>first?.state==='running');
  await baza().query("UPDATE ai_product_search_sessions SET status='cancelled',finished_at=now() WHERE id=$1",[s.id]);
  await runner;
  expect(errors).toEqual([]);
  expect(first!.state).toBe('cancelled');
  expect((await one("SELECT status,result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_session'",[s.id]))).toMatchObject({status:'failed',result:{stopped:expect.stringContaining('zatrzymano')}});
  expect((await one('SELECT status FROM ai_product_search_sessions WHERE id=$1',[s.id])).status).toBe('cancelled');
  await expect(tool(s.id,'search_ads',{query:'jar opener',limit:1})).rejects.toThrow('zatrzymana');
 });

 it('rozpoczęta wcześniej sesja (bez agent_flow) kończy dawną pętlą decyzji',async()=>{
  const {session:s}=await createSession(randomUUID(),5,'');
  await baza().query("UPDATE ai_product_search_sessions SET settings=settings-'agent_flow' WHERE id=$1",[s.id]);
  let asked=0;
  const search=(query:string,limit:number)=>({action:'search_ads',arguments_json:JSON.stringify({query,limit}),reason:'Kolejny trop',candidates:[],rejected:[]});
  fake.queries(()=>{asked++;return {data:asked===1?search('drain hair catcher',5):asked===2?search('jar opener',4)
   :{action:'finish',arguments_json:'{}',reason:'Wybór',candidates:[cand(201,'Łapacz włosów'),cand(202,'Sitko do zlewu'),cand(204,'Szczotka do odpływu'),cand(205,'Sitko prysznicowe'),cand(211,'Otwieracz słoików')],rejected:[]}};});
  await searchContext.run({sessionId:s.id,runToken:s.settings.run_token},()=>runSearchSession(s.id));
  expect(asked).toBe(3);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(0);
  expect(await one('SELECT status,step FROM ai_product_search_sessions WHERE id=$1',[s.id])).toEqual({status:'complete',step:3});
  expect((await baza().query("SELECT fingerprint FROM ai_product_search_calls WHERE session_id=$1 AND tool IN ('agent_step','agent_finish') ORDER BY created_at,fingerprint DESC",[s.id])).rows.map(r=>r.fingerprint)).toEqual(['step-1','step-2','step-3','finish-3']);
 });
});
