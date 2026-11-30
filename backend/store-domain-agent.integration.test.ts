import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,initDb,closeDb} from './db';
import {storeBuilderHandler} from './store-builder';
import {launchBuild} from './store-runtime';
import {ensureLaunch,launchTick,launchState,DOMAIN_AGENT_WAIT} from './store-launch';
import {domainAgentTick,domainAgentMcp,domainCapability} from './store-domain-agent';
// Agent domen: marka z zajętymi wszystkimi wariantami dostaje adresy z produktem od sesji agenta.
const providers=vi.hoisted(()=>({cloudflare:vi.fn(),resend:vi.fn()}));
vi.mock('./store-provider',()=>providers);
const env=vi.hoisted(()=>({stan:'running',odpowiedz:null as string|null,sesje:[] as {klucz:string;body:any}[]}));
vi.mock('./srodowisko',async(importOriginal)=>({...(await importOriginal<typeof import('./srodowisko')>()),srodowiskoPodpiete:()=>true,
 nowaSesja:async(klucz:string,body:any)=>{env.sesje.push({klucz,body});return {session_id:'s1',run_id:'r1',status:'queued'};},
 stanLancucha:async()=>({stan:env.stan,odpowiedz:env.odpowiedz,blad:null,przebieg:'r1'}),anuluj:async()=>({})}));
const serviceKey='test-store-service-key-longer-than-32-characters';
const FREE=new Set(['glimbopillow.com','sleepglimbo.com']);
describe.skipIf(!process.env.TEST_DATABASE_URL)('agent domen sklepu — PostgreSQL i atrapy środowiska i Cloudflare',()=>{
 let build:string,product:string;
 const request=(body:any)=>new Request('http://app/api/store-builder',{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${serviceKey}`},body:JSON.stringify(body)});
 const run=async()=>(await baza().query('SELECT * FROM store_domain_idea_runs WHERE build_id=$1 ORDER BY created_at DESC',[build])).rows;
 const tick=async()=>{await baza().query('UPDATE store_launches SET next_attempt_at=now() WHERE build_id=$1',[build]);await launchTick();};
 const mcp=async(runId:string,name:string,args:any={},token=domainCapability(runId))=>{
  const r=await domainAgentMcp(new Request(`http://app/api/store-domains/${runId}/mcp`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}),runId);
  return r.status===200?(await r.json()).result:{status:r.status};
 };
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');env.stan='running';env.odpowiedz=null;env.sesje=[];
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY',serviceKey);vi.stubEnv('STORE_CF_ACCOUNT_ID','a'.repeat(32));vi.stubEnv('APP_SESSION_SECRET','sekret-testu');
  providers.cloudflare.mockReset();product=randomUUID();
  providers.cloudflare.mockImplementation(async(r:any)=>{
   if(r.path.endsWith('/domain-check'))return {result:{domains:r.body.domains.map((name:string)=>({name,registrable:FREE.has(name),tier:'standard',pricing:{currency:'USD',registration_cost:'10.46',renewal_cost:'10.46'}}))}};
   return {result:[]};
  });
  const saved=await (await storeBuilderHandler(request({action:'save',product_id:product,template_id:'koffiracha',request_id:randomUUID(),snapshot:{product_id:product,product:{name:'Poduszka gryczana'},brand:{name:'Glimbo'}}})))!.json();
  build=(await launchBuild('main',{draft_id:saved.draft.id,product_id:product,request_id:randomUUID()})).id;
  await baza().query("UPDATE store_build_runs SET sale_stage='setup' WHERE id=$1",[build]);await ensureLaunch(build);
 });
 afterEach(()=>{vi.unstubAllEnvs();});afterAll(closeDb);

 it('zajęte warianty marki: agent dostaje markę i produkt, sprawdza adresy i dokłada wolne na górę propozycji',async()=>{
  await tick();
  expect((await launchState(build)).launch).toMatchObject({state:'proposed',error:DOMAIN_AGENT_WAIT,domain_agent:'running'});
  const [row]=await run();expect(row.state).toBe('starting');
  await domainAgentTick();
  expect(env.sesje).toHaveLength(1);
  const {klucz,body}=env.sesje[0];
  expect(klucz).toBe(`store-domains:${row.id}`);expect(body).toMatchObject({agent:'codex',browser:false,web_search:false});
  expect(body.mcp.servers[0].url).toMatch(new RegExp(`/api/store-domains/${row.id}/mcp$`));
  expect(body.prompt).toContain('„Glimbo”');expect(body.prompt).toContain('„glimbo”');
  expect((await run())[0].state).toBe('running');

  expect(await mcp(row.id,'get_context',{},'zly-klucz')).toEqual({status:401});
  const ctx=(await mcp(row.id,'get_context')).structuredContent;
  expect(ctx.brand).toMatchObject({name:'Glimbo',domain_label:'glimbo'});expect(ctx.product.name).toBe('Poduszka gryczana');
  expect(ctx.checked_by_server).toContain('getglimbo.com');expect(ctx.available_now).toEqual([]);

  const checked=(await mcp(row.id,'check_domains',{domains:['GlimboPillow.com','pillowshop.com','glimbo.net','glimbo-pillow-shop.com','glimbo2.com','sleepglimbo.com','glimborest.com']})).structuredContent.results;
  expect(checked.filter((d:any)=>d.available).map((d:any)=>d.domain)).toEqual(['glimbopillow.com','sleepglimbo.com']);
  expect(checked.find((d:any)=>d.domain==='pillowshop.com').reason).toContain('glimbo');
  expect(checked.find((d:any)=>d.domain==='glimbo.net').reason).toContain('.com');
  expect(checked.find((d:any)=>d.domain==='glimbo-pillow-shop.com').reason).toContain('myślnik');
  expect(checked.find((d:any)=>d.domain==='glimborest.com')).toMatchObject({available:false});
  expect((await run())[0].checked).toBe(3);

  const saved=(await mcp(row.id,'save_domains',{domains:['sleepglimbo.com','glimbopillow.com','glimborest.com']})).structuredContent;
  expect(saved.saved).toEqual(['sleepglimbo.com','glimbopillow.com']);
  const state=await launchState(build);
  expect(state.quotes.map(q=>q.domain)).toEqual(['sleepglimbo.com','glimbopillow.com']);expect(state.launch.error).toBeNull();

  env.stan='succeeded';await domainAgentTick();
  expect((await run())[0]).toMatchObject({state:'done',error:null});expect((await launchState(build)).launch.domain_agent).toBe('done');
  // Odświeżenie trzyma adresy agenta na górze i nie zleca drugiej sesji.
  await storeBuilderHandler(request({action:'domain_refresh',build_id:build,product_id:product}));await launchTick();
  expect((await launchState(build)).quotes.map(q=>q.domain)).toEqual(['sleepglimbo.com','glimbopillow.com']);
  expect(await run()).toHaveLength(1);expect(env.sesje).toHaveLength(1);
 });

 it('save_domains dokłada adresy bez podmiany widocznych propozycji (wybór operatora zostaje ważny)',async()=>{
  FREE.add('getglimbo.com');
  try{
   await tick();const shown=(await launchState(build)).quotes;expect(shown.map(q=>q.domain)).toEqual(['getglimbo.com']);
   const [row]=await run();await domainAgentTick();
   await mcp(row.id,'save_domains',{domains:['glimbopillow.com','getglimbo.com']});
   const after=(await launchState(build)).quotes;
   expect(after.map(q=>q.domain)).toEqual(['glimbopillow.com','getglimbo.com']);
   expect(after.find(q=>q.domain==='getglimbo.com')!.id).toBe(shown[0].id);
  }finally{FREE.delete('getglimbo.com');}
 });

 it('agent bez zapisu: przebieg nieudany, panel mówi wprost, nowa próba dopiero po godzinie',async()=>{
  await tick();const [row]=await run();await domainAgentTick();
  env.stan='succeeded';env.odpowiedz='Nie znalazłem adresu.';await domainAgentTick();
  expect((await run())[0]).toMatchObject({state:'failed'});expect((await run())[0].error).toContain('Nie znalazłem adresu.');
  expect((await launchState(build)).launch.error).toContain('Agent domen nie znalazł');
  await storeBuilderHandler(request({action:'domain_refresh',build_id:build,product_id:product}));await launchTick();
  expect(await run()).toHaveLength(1);
  await baza().query("UPDATE store_domain_idea_runs SET created_at=now()-interval '2 hours' WHERE id=$1",[row.id]);
  await storeBuilderHandler(request({action:'domain_refresh',build_id:build,product_id:product}));await launchTick();
  expect(await run()).toHaveLength(2);
 });

 it('limit sprawdzeń na przebieg; zapis wyniku działa także po wyczerpaniu limitu',async()=>{
  await tick();const [row]=await run();await domainAgentTick();
  await baza().query('UPDATE store_domain_idea_runs SET checked=195 WHERE id=$1',[row.id]);
  const over=await mcp(row.id,'check_domains',{domains:Array.from({length:10},(_,i)=>`glimbo${'abcdefghij'[i]}.com`)});
  expect(over.isError).toBe(true);expect(over.content[0].text).toContain('Limit 200');
  expect((await mcp(row.id,'save_domains',{domains:['glimbopillow.com']})).structuredContent.saved).toEqual(['glimbopillow.com']);
 });
});
