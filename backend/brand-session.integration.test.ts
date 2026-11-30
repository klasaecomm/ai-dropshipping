// Marka jako jedna sesja agenta: nowa marka w jednej sesji środowiska (agent woła narzędzia aplikacji przez MCP, logo
// powstaje w obrazach środowiska), zmiana jako kolejna wiadomość w tej samej rozmowie, wybór zestawu i zapisanego logo bez
// wywołań i nowa sesja z obecną marką w poleceniu, gdy rozmowy nie ma (starszy przepływ albo rozmowa wygasła w środowisku).
// Zestawy: każda z trzech palet ma własne logo narysowane w jej kolorach.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeSrodowisko,type FakeRun} from './test-fixtures/srodowisko';
import {stageMcp,stageCapability} from './stage-mcp';
import {createStage,getSession,workerTick,validateResult} from './workflow';
import {saveAsset} from './assets';
import * as launch from './store-launch';

const enabled=!!process.env.TEST_DATABASE_URL;
// Każdy obraz inny (pliki o tym samym skrócie aplikacja łączy w jeden).
let shade=0;
const png=()=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=0x${((++shade*2654435)%0xFFFFFF).toString(16).padStart(6,'0')}:s=32x32`,'-frames:v','1','-f','image2pipe','-vcodec','png','-']);
const rpc=(sessionId:string,method:string,params:any={})=>stageMcp(new Request(`https://app.test/api/stage/${sessionId}/mcp`,{method:'POST',headers:{authorization:`Bearer ${stageCapability(sessionId)}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),sessionId);
const call=async(sessionId:string,name:string,args:any={})=>{const r=await (await rpc(sessionId,'tools/call',{name,arguments:args})).json();if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};
const opcje=[
 {nazwa:'Ciepła glina',nastroj:'ziemista, przytulna',palette:{primary:'#b4532a',secondary:'#E9C46A',accent:'#2A9D8F',bg:'#FFF8F0',text:'#2B1D14',light:'#FBEBDD',dark:'#3D2416'}},
 {nazwa:'Mięta',nastroj:'chłodna, świeża',palette:{primary:'#3BB273',secondary:'#C7F0D8',accent:'#7B61FF',bg:'#F4FFF8',text:'#14281D',light:'#E3F9EC',dark:'#0F3D26'}},
 {nazwa:'Neon',nastroj:'odważna, kontrastowa',palette:{primary:'#E63977',secondary:'#FFD23F',accent:'#3A86FF',bg:'#FFFFFF',text:'#1A1A2E',light:'#FFF0F5',dark:'#1A1A2E'}},
];
const brief={name:'Lumo',name_options:['Nightly','lumo','Owlet','Sparkle'],chosen_set:1};
const TYPES=['minimalistyczny','geometryczny','organiczny'],IDEAS=['Półksiężyc jako kołyska','Gwiazda nad łóżkiem','Chmurka'];
const setsIn=(palettes=opcje)=>palettes.map((o,i)=>({palette:o.palette,logo_type:TYPES[i],logo_idea:IDEAS[i]}));
/** Zestawy do finish: paleta z nazwą i nastrojem, typ, motyw i asset_id logo narysowanego w tej palecie. */
const setsOut=(drawn:any[],palettes=opcje)=>palettes.map((o,i)=>({...o,logo_type:TYPES[i],logo_idea:IDEAS[i],asset_id:drawn[i].assets[0].id}));
const upper=(palette:Record<string,string>)=>Object.fromEntries(Object.entries(palette).map(([k,v])=>[k,v.toUpperCase()]));

describe.skipIf(!enabled)('marka jako jedna sesja agenta',()=>{
 let fake:FakeSrodowisko;let failure:unknown=null;
 // Rejestrator domen: wolne .com poza zajętymi w danym teście (sprawdzenie nazwy marki).
 let taken=new Set<string>();
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='brand-session-test-secret-000000000';process.env.STAGE_AGENT_POLL_MS='50';
  process.env.ASSET_DIR=await mkdtemp(path.join(os.tmpdir(),'brand-session-'));await initDb();fake=await fakeSrodowisko();});
 beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');fake.calls.length=0;fake.autopilot(null);failure=null;
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true}],models:{ids:['gpt-6.1-sol','gpt-image-2.5-flare']}});fake.images(()=>({b64:png().toString('base64')}));
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);
  taken=new Set();vi.spyOn(launch,'comAvailability').mockImplementation(async names=>names.map(name=>{const d=`${name.toLowerCase()}.com`;return {name,exact:d,exact_available:!taken.has(d),available:taken.has(d)?[]:[d]};}));});
 afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
 afterAll(async()=>{await fake.close();await closeDb();});

 /** Agent z udawanego środowiska: przebieg dostaje się do pracy, a błąd asercji kończy go i wraca do testu. */
 const agent=(work:(run:FakeRun)=>Promise<void>)=>fake.autopilot(run=>{run.state='running';void work(run).then(()=>fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'}),error=>{failure??=error;fake.finish(run.run_id,{state:'failed',error:{code:'test',message:String(error)}});});});
 async function settle(id:string){
  await workerTick();
  await vi.waitFor(async()=>expect(['completed','partial','failed','interrupted']).toContain((await getSession(id)).status),{timeout:20000,interval:50});
  if(failure)throw failure;
  return getSession(id);
 }
 async function product(name='Lampka nocna'){
  await baza().query(`INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings,message,finished_at) VALUES('00000000-0000-4000-8000-0000000000bb','complete',5,'test','{}','test',now()) ON CONFLICT(request_id) DO NOTHING`);
  const searchId=(await baza().query("SELECT id FROM ai_product_search_sessions WHERE request_id='00000000-0000-4000-8000-0000000000bb'")).rows[0].id;
  const key=`manual:${randomUUID()}`;
  const id=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,-nextval('manual_product_seq'),$2,'Lampka',$3,$3,'https://konkurent.test/lampka','',NULL,'Konkurent',$4,'','test','','') RETURNING id`,[searchId,name,key,{manual:true,brand:{id:77,name:'Konkurent'}}])).rows[0].id;
  const stage=async(kind:string,result:any)=>(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'test','test','{}','completed',$4,now()) RETURNING *",[randomUUID(),id,kind,result])).rows[0];
  const supplier=await stage('supplier',{summary:'Dostawca gotowy.'});
  const sku=await saveAsset(id,supplier.id,{bytes:png(),name:'sku.png',mimeType:'image/png',kind:'source',metadata:{}});
  await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[supplier.id,{summary:'Dostawca gotowy.',selected_product:{ready:true,product_id:'100',sku_id:'200',variant:{name:'Biała'},details:{title:'Night lamp moon'},selected_image_asset_id:sku.id,assets:[{id:sku.id,mime_type:'image/png',selected_sku_image:true}]}}]);
  const research=await stage('research',{summary:'Research gotowy.',key_facts:{audience:'Rodzice małych dzieci',pains:['Strach dziecka przed ciemnością'],desires:['Spokojny sen'],objections:[],beliefs:[]},documents:{}});
  return {id,sku,research};
 }
 /** Nowa marka przez agenta; zwraca ukończoną sesję i identyfikator rozmowy środowiska. */
 async function freshBrand(p:{id:string}){
  const created=await createStage(p.id,'brand',{request_id:randomUUID()});
  const prompts:any[]=[];let context:any;
  agent(async run=>{
   expect(run.kind).toBe('initial');
   context=await call(created.id,'get_context');
   const out=await call(created.id,'logo_prompts',{name:'Lumo',sets:setsIn()});prompts.push(...out.prompts);
   // purpose i format podane przez agenta nie mają znaczenia: marka rysuje wyłącznie logo 1:1.
   const drawn=await Promise.all(out.prompts.map((p:any,i:number)=>call(created.id,'generate_image',{prompt:p.prompt,name:`logo-${i+1}`,purpose:'product',aspect_ratio:'9:16'})));
   await call(created.id,'finish',{result:{summary:'Marka gotowa.',warnings:[],...brief,sets:setsOut(drawn)}});
  });
  const done=await settle(created.id);
  const turn=(await baza().query("SELECT status,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='stage_agent'",[created.id])).rows;
  return {done,context,prompts,env:turn[0]?.provider_checkpoint?.sesja as string,turn};
 }
 async function oldBrand(p:{id:string},extra:any={}){
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,'brand','test','test',$3,'completed',now()) RETURNING *",[randomUUID(),p.id,{options:{brand_flow:'research_v2'},previous:{}}])).rows[0];
  const logo=await saveAsset(p.id,s.id,{bytes:png(),name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
  const result={summary:'Logo i paleta „Nimo” czekają na zatwierdzenie.',warnings:[],sources:[],name:'Nimo',name_options:['Miko','Pela'],palette:upper(opcje[2].palette),palette_options:opcje.map(o=>({...o,palette:upper(o.palette)})),
   logo_types:['organiczny'],logo_idea:'Chmurka',colors:[{role:'primary',hex:'#E63977'}],typography:{headings:{family:'Karla',weight:600},body:{family:'Karla',weight:400}},brand_flow:'research_v2',brand_scope:'visual_v1',
   logo_generation_mode:'variants_only',logo_asset_id:logo.id,logo_mark_asset_id:logo.id,logo_style:'organiczny',logo_candidates:[{asset_id:logo.id,style:'organiczny'}],approval:{status:'approved'},...extra};
  await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[s.id,result]);
  return {...s,result};
 }

 it('nowa marka: jedna sesja środowiska — agent dobiera nazwę i 3 zestawy, rysuje logo każdego zestawu w jego palecie; wybrany zestaw w dotychczasowych polach',async()=>{
  const other=await product('Inny produkt');
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'brand','test','test','{}','completed',$3)",[randomUUID(),other.id,{palette:{primary:'#146B73',accent:'#E9AD54'}}]);
  const p=await product();
  const {done,context,prompts,env,turn}=await freshBrand(p);
  expect(done.input.options).toMatchObject({brand_flow:'research_v2',agent_flow:'session_v1'});
  expect(done.status).toBe('completed');
  // Kontekst: research, faktyczny SKU ze zdjęciem do pobrania, kolory innych naszych marek; bez reklam i sklepu konkurencji.
  expect(context.research.key_facts.audience).toBe('Rodzice małych dzieci');
  expect(context.sku).toMatchObject({title:'Night lamp moon',photos:[{id:p.sku.id,url:expect.stringContaining(`/api/stage/${done.id}/asset/${p.sku.id}?t=`)}]});
  expect(context.used_palettes).toEqual(['#146B73/#E9AD54']);expect(context.competitor_brand).toBe('Konkurent');expect(context.previous).toBeNull();expect(context.current_brand).toBeNull();
  // Jedno logo na zestaw: typ i kolory zestawu, nazwa zawsze czarna.
  expect(prompts.map(p=>p.style)).toEqual(TYPES);
  prompts.forEach((p,i)=>{expect(p.set).toBe(i+1);expect(p.prompt).toContain('Place the brand name "Lumo" once');expect(p.prompt).toContain('#111111');expect(p.prompt).toContain(`${upper(opcje[i].palette).primary} as the main color`);});
  const r=done.result;
  expect(r).toMatchObject({name:'Lumo',name_options:['Nightly','Owlet','Sparkle'],chosen_set:1,palette:upper(opcje[1].palette),palette_name:'Mięta',logo_types:TYPES,logo_idea:IDEAS[1],
   typography:{headings:{family:'Karla',weight:600},body:{family:'Karla',weight:400}},brand_flow:'research_v2',brand_scope:'visual_v1',logo_generation_mode:'variants_only',
   research_session_id:p.research.id,approval:{status:'pending'},change:null,based_on_session:null,summary:'Logo i paleta „Lumo” czekają na zatwierdzenie.',warnings:[],sources:[]});
  expect(r.sets.map((x:any)=>[x.palette_name,x.mood,x.palette.primary,x.logo_style])).toEqual(opcje.map((o,i)=>[o.nazwa,o.nastroj,upper(o.palette).primary,TYPES[i]]));
  expect(r.palette_options).toEqual(r.sets.map((x:any)=>({nazwa:x.palette_name,nastroj:x.mood,palette:x.palette})));expect(r.colors).toContainEqual({role:'background',hex:'#F4FFF8'});
  expect(r.logo_candidates.map((c:any)=>[c.asset_id,c.set,c.palette_name])).toEqual(r.sets.map((x:any,i:number)=>[x.logo_asset_id,i,x.palette_name]));
  expect(r.logo_asset_id).toBe(r.sets[1].logo_asset_id);expect(r.logo_mark_asset_id).toBe(r.logo_asset_id);expect(r.logo_style).toBe('geometryczny');
  expect(r.missing_requirements??[]).toEqual([]);expect((await validateResult(done,structuredClone(r))).status).toBe('completed');
  // Jedna tura w jednej sesji środowiska z serwerem MCP tej sesji etapu; trzy obrazy przez środowisko; bez pytania o paletę.
  expect(turn).toHaveLength(1);expect(turn[0].status).toBe('complete');expect(env).toBeTruthy();
  const posts=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');expect(posts).toHaveLength(1);
  expect(posts[0].body.mcp.servers[0]).toMatchObject({name:'aplikacja',url:expect.stringContaining(`/api/stage/${done.id}/mcp`)});
  expect(posts[0].body.prompt).toContain('logo_prompts');expect(posts[0].body.prompt).toContain('Konkurent');expect(posts[0].body.prompt).toContain('"sets"');
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images')).toHaveLength(3);
  const tools=(await baza().query('SELECT tool,status,arguments FROM app_calls WHERE session_id=$1 ORDER BY created_at',[done.id])).rows;
  expect(tools.filter(c=>c.tool==='brand_visual_brief')).toEqual([]);
  const images=tools.filter(c=>c.tool==='generate_image');expect(images).toHaveLength(3);
  for(const c of images){expect(c.status).toBe('complete');expect(c.arguments).toMatchObject({purpose:'logo',aspect_ratio:'1:1'});}
 });

 it('zmiany marki: kolejne wiadomości w tej samej rozmowie (narzędzia woła serwer sesji, która ją zaczęła); wybór zestawu i przywrócenie logo bez wywołań',async()=>{
  const p=await product();
  const first=(await freshBrand(p));const oldLogo=first.done.result.logo_asset_id;
  expect(first.done.status).toBe('completed');
  // „Popraw logo”: jedna grafika z obecnym logo jako referencją; poprzednie zostają do wyboru.
  const second=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:first.done.id,change:{kind:'remark',part:'logo',text:'Pogrub nazwę'}});
  agent(async run=>{
   expect(run.kind).toBe('message');expect(run.session_id).toBe(first.env);
   const context=await call(first.done.id,'get_context');
   expect(context.change).toEqual({kind:'remark',part:'logo',text:'Pogrub nazwę'});expect(context.current_brand).toMatchObject({name:'Lumo',logo:{asset_id:oldLogo}});
   const {prompts}=await call(first.done.id,'logo_prompts',{name:'Lumo',edit:'Pogrub nazwę'});
   expect(prompts[0].prompt).toContain('Requested change (written in Polish by the operator — apply exactly this): Pogrub nazwę');
   const image=await call(first.done.id,'generate_image',{prompt:prompts[0].prompt,name:'logo-poprawka',reference_asset_ids:[oldLogo]});
   await call(first.done.id,'finish',{result:{summary:'Pogrubiona nazwa.',logos:[{asset_id:image.assets[0].id}]}});
  });
  const fixed=await settle(second.id);
  expect(fixed.status).toBe('completed');expect(fixed.input.options.agent_conversation).toBe(first.done.id);
  const newLogo=fixed.result.logo_asset_id;expect(newLogo).not.toBe(oldLogo);
  expect(fixed.result).toMatchObject({name:'Lumo',chosen_set:1,palette:first.done.result.palette,logo_mark_asset_id:newLogo,approval:{status:'pending'},change:{kind:'remark',part:'logo',text:'Pogrub nazwę'},based_on_session:first.done.id,summary:'Poprawione logo „Lumo” czeka na zatwierdzenie.',logo_choice_reason:null});
  // Zmienia się tylko logo wybranego zestawu; pozostałe zestawy bez zmian, poprzednie logo we wcześniejszych wersjach.
  expect(fixed.result.sets.map((x:any)=>x.logo_asset_id)).toEqual([first.done.result.sets[0].logo_asset_id,newLogo,first.done.result.sets[2].logo_asset_id]);
  expect(fixed.result.logo_candidates[0]).toEqual({asset_id:newLogo,style:'geometryczny',set:1,palette_name:'Mięta',palette:upper(opcje[1].palette),edited_from:oldLogo,remark:'Pogrub nazwę'});
  expect(fixed.result.logo_candidates.slice(1)).toEqual(first.done.result.logo_candidates);
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${first.env}/messages`);
  expect(messages).toHaveLength(1);expect(messages[0].body.prompt).toContain('Pogrub nazwę');expect(messages[0].body.prompt).toContain(oldLogo);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  const turn=(await baza().query("SELECT provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool='stage_agent'",[second.id])).rows;
  expect(turn).toHaveLength(1);expect(turn[0].provider_checkpoint).toMatchObject({sesja:first.env,execution:{previous_session:first.env}});
  const edit=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[second.id])).rows;
  expect(edit).toHaveLength(1);expect(edit[0].arguments.reference_asset_ids).toEqual([oldLogo]);

  // „Zaproponuj inne nazwy”: dalej ta sama rozmowa, nic nie rysujemy.
  const third=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:second.id,change:{kind:'names'}});
  agent(async run=>{
   expect(run.session_id).toBe(first.env);
   await expect(call(first.done.id,'generate_image',{prompt:'Brand logo for "Lumo"',name:'x'})).rejects.toThrow('nic nie rysujemy');
   await call(first.done.id,'finish',{result:{summary:'Nowe nazwy.',name_options:['Aurora','Lumo','Starly','Sleepo']}});
  });
  const names=await settle(third.id);
  expect(names.status).toBe('completed');expect(names.input.options.agent_conversation).toBe(first.done.id);
  expect(names.result).toMatchObject({name:'Lumo',name_options:['Aurora','Starly','Sleepo'],logo_asset_id:newLogo,approval:{status:'pending'},change:{kind:'names'},based_on_session:second.id,summary:'Nowe propozycje nazwy dla „Lumo”.'});
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${first.env}/messages`)).toHaveLength(2);
  expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[third.id])).rows[0].n).toBe(0);

  // Przywrócenie wcześniejszego logo i wybór innego zestawu: bez agenta i bez żadnego płatnego wywołania.
  const before=fake.calls.length;
  const restore=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:third.id,change:{kind:'logo',asset_id:oldLogo}});
  const restored=await settle(restore.id);
  expect(restored.status).toBe('completed');expect(restored.result).toMatchObject({chosen_set:1,logo_asset_id:oldLogo,logo_mark_asset_id:oldLogo,palette:upper(opcje[1].palette),name_options:['Aurora','Starly','Sleepo']});
  expect(restored.result.sets[1].logo_asset_id).toBe(oldLogo);
  const chosen=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:restored.id,change:{kind:'palette',index:2}});
  const picked=await settle(chosen.id);
  expect(picked.status).toBe('completed');
  expect(picked.result).toMatchObject({chosen_set:2,palette:upper(opcje[2].palette),palette_name:'Neon',logo_asset_id:first.done.result.sets[2].logo_asset_id,approval:{status:'pending'},change:{kind:'palette',index:2}});
  expect(picked.result.sets).toEqual(restored.result.sets);expect(picked.result.colors).toContainEqual({role:'primary',hex:'#E63977'});
  expect(fake.calls.length).toBe(before);
  for(const id of [restore.id,chosen.id])expect((await baza().query('SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1',[id])).rows[0].n).toBe(0);

  // „Nowe zestawy”: ta sama rozmowa, trzy nowe palety z własnymi logo; nazwa zostaje, wcześniejsze logo do przywrócenia; limit grafik 3 × (1 + ponowienie).
  const nowe=opcje.map((o,i)=>({...o,nazwa:`Nowa ${i+1}`,palette:{...o.palette,primary:['#5B2A86','#C2A878','#FF6F59'][i]}}));
  const fourth=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:chosen.id,change:{kind:'palettes'}});
  agent(async run=>{
   expect(run.session_id).toBe(first.env);expect(run.prompt).toContain('NOWE zestawy');
   const {prompts}=await call(first.done.id,'logo_prompts',{name:'Lumo',sets:setsIn(nowe)});
   const drawn=await Promise.all(prompts.map((x:any,i:number)=>call(first.done.id,'generate_image',{prompt:x.prompt,name:`zestaw-${i+1}`})));
   for(const x of prompts)await call(first.done.id,'generate_image',{prompt:x.prompt,name:'ponowienie'});
   await expect(call(first.done.id,'generate_image',{prompt:prompts[0].prompt,name:'za-duzo'})).rejects.toThrow('Limit grafik w tej sesji marki (6)');
   await call(first.done.id,'finish',{result:{summary:'Nowe zestawy.',chosen_set:0,sets:setsOut(drawn,nowe)}});
  });
  const sets=await settle(fourth.id);
  // Po wyborze zestawu (bez tury agenta) zmiana dalej idzie do tej samej rozmowy.
  expect(sets.status).toBe('completed');expect(sets.input.options.agent_conversation).toBe(first.done.id);
  expect(sets.result).toMatchObject({name:'Lumo',name_options:['Aurora','Starly','Sleepo'],chosen_set:0,palette_name:'Nowa 1',approval:{status:'pending'},change:{kind:'palettes'}});
  expect(sets.result.sets.map((x:any)=>x.palette.primary)).toEqual(['#5B2A86','#C2A878','#FF6F59']);
  const earlier=sets.result.logo_candidates.slice(3).map((c:any)=>c.asset_id);
  for(const set of picked.result.sets)expect(earlier).toContain(set.logo_asset_id);
 });

 // Nowa nazwa i nowe logo z paletami w jednym panelu — jedno zlecenie, nie dwie płatne generacje po kolei.
 it('nowa nazwa z nowymi zestawami: jedno zlecenie w tej samej rozmowie, logo każdego zestawu od razu z nową nazwą (stara nazwa wraca do agenta); obecna nazwa odrzucona bez zlecenia',async()=>{
  const p=await product();
  const first=await freshBrand(p);
  await expect(createStage(p.id,'brand',{request_id:randomUUID(),from_session:first.done.id,change:{kind:'palettes',name:' lumo '}})).rejects.toThrow('To jest obecna nazwa marki');
  const nowe=opcje.map((o,i)=>({...o,nazwa:`Nowa ${i+1}`,palette:{...o.palette,primary:['#5B2A86','#C2A878','#FF6F59'][i]}}));
  const created=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:first.done.id,change:{kind:'palettes',name:'Snugly'}});
  let turn=0;
  agent(async run=>{
   const n=++turn;
   expect(run.session_id).toBe(first.env);
   if(n===1){
    expect(run.prompt).toContain('Nowa nazwa marki: "Snugly"');expect(run.prompt).toContain('NOWE zestawy');
    expect((await call(first.done.id,'get_context')).change).toEqual({kind:'palettes',name:'Snugly'});
    // Logo narysowane starą nazwą wraca do agenta z konkretną uwagą.
    const {prompts}=await call(first.done.id,'logo_prompts',{name:'Lumo',sets:setsIn(nowe)});
    const drawn=await Promise.all(prompts.map((x:any,i:number)=>call(first.done.id,'generate_image',{prompt:x.prompt,name:`stara-${i+1}`})));
    await call(first.done.id,'finish',{result:{summary:'Nowe zestawy.',chosen_set:0,sets:setsOut(drawn,nowe)}});
    return;
   }
   expect(run.prompt).toContain('nie zawiera nazwy „Snugly”');
   const {prompts}=await call(first.done.id,'logo_prompts',{name:'Snugly',sets:setsIn(nowe)});
   const drawn=await Promise.all(prompts.map((x:any,i:number)=>call(first.done.id,'generate_image',{prompt:x.prompt,name:`zestaw-${i+1}`})));
   await call(first.done.id,'finish',{result:{summary:'Nowe zestawy z nazwą.',chosen_set:1,sets:setsOut(drawn,nowe)}});
  });
  const done=await settle(created.id);
  expect(done.status).toBe('completed');expect(turn).toBe(2);
  expect(done.result).toMatchObject({name:'Snugly',name_options:['Lumo','Nightly','Owlet','Sparkle'],chosen_set:1,palette_name:'Nowa 2',approval:{status:'pending'},change:{kind:'palettes',name:'Snugly'},
   based_on_session:first.done.id,summary:'Logo i paleta „Snugly” czekają na zatwierdzenie.'});
  expect(done.result.sets.map((x:any)=>x.palette.primary)).toEqual(['#5B2A86','#C2A878','#FF6F59']);
  expect(done.result.domain_check.results).toEqual([{name:'Snugly',exact:'snugly.com',exact_available:true,available:['snugly.com']}]);
  // Logo starej nazwy nie trafia do wcześniejszych wersji nowej nazwy; poprzednia wersja (z nazwą Lumo) zostaje nietknięta.
  expect(done.result.logo_candidates.map((c:any)=>c.asset_id)).toEqual(done.result.sets.map((x:any)=>x.logo_asset_id));
  expect((await getSession(first.done.id)).result).toMatchObject({name:'Lumo',approval:{status:'pending'}});
  // Jedno zlecenie: jedna sesja etapu, jedna rozmowa, bez osobnej zmiany nazwy; limit grafik zestawów (6) obejmuje ponowienie.
  const images=(await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[created.id])).rows[0].n;expect(images).toBe(6);
  expect((await baza().query("SELECT count(*)::int AS n FROM app_sessions WHERE product_id=$1 AND stage='brand'",[p.id])).rows[0].n).toBe(2);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
 });

 it('wersja marki ze starszego przepływu (bez rozmowy): uwaga o kolorach w nowej sesji z obecną marką w poleceniu daje zestawy; nazwa zostaje',async()=>{
  const p=await product();const old=await oldBrand(p);
  const created=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:old.id,change:{kind:'remark',part:'kolory',text:'Cieplejsze kolory'}});
  agent(async run=>{
   expect(run.kind).toBe('initial');expect(run.prompt).toContain('Nimo');expect(run.prompt).toContain('Cieplejsze kolory');
   const context=await call(created.id,'get_context');expect(context.current_brand).toMatchObject({name:'Nimo',logo_idea:'Chmurka'});expect(context.current_brand.sets).toBeUndefined();
   const {prompts}=await call(created.id,'logo_prompts',{name:'Nimo',sets:setsIn()});
   const drawn=await Promise.all(prompts.map((x:any,i:number)=>call(created.id,'generate_image',{prompt:x.prompt,name:`logo-${i+1}`})));
   // Agent zmienił też nazwę — przy uwadze o kolorach aplikacja bierze tylko zestawy.
   await call(created.id,'finish',{result:{summary:'Cieplej.',name:'Inna',name_options:['A1','B2','C3'],chosen_set:0,sets:setsOut(drawn)}});
  });
  const done=await settle(created.id);
  expect(done.status).toBe('completed');expect(done.input.options.agent_conversation).toBeUndefined();
  expect(done.result).toMatchObject({name:'Nimo',name_options:['Miko','Pela'],chosen_set:0,palette:upper(opcje[0].palette),change:{kind:'remark',part:'kolory'},based_on_session:old.id,approval:{status:'pending'}});
  expect(done.result.sets).toHaveLength(3);
  // Logo starszej wersji (bez migawki palety) nie trafia do zestawów ani wcześniejszych wersji.
  expect(done.result.logo_candidates).toHaveLength(3);expect(done.result.logo_candidates.map((c:any)=>c.asset_id)).not.toContain(old.result.logo_asset_id);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'))).toHaveLength(0);
 });

 it('braki wracają do agenta w tej samej rozmowie: logo z cudzą nazwą albo w palecie innego zestawu trzeba narysować ponownie',async()=>{
  const p=await product();const created=await createStage(p.id,'brand',{request_id:randomUUID()});let turn=0;
  agent(async run=>{
   const n=++turn;const {prompts}=await call(created.id,'logo_prompts',{name:'Lumo',sets:setsIn()});
   if(n===1){
    const first=await call(created.id,'generate_image',{prompt:prompts[0].prompt,name:'logo-1'});
    // Zestaw 2 narysowany paletą zestawu 1, zestaw 3 z cudzą nazwą.
    const wrongPalette=await call(created.id,'generate_image',{prompt:prompts[0].prompt.replace('Proposal 1','Proposal 2'),name:'logo-2'});
    const wrongName=await call(created.id,'generate_image',{prompt:'Brand logo for "Inna"',name:'logo-3'});
    await call(created.id,'finish',{result:{summary:'x',...brief,sets:setsOut([first,wrongPalette,wrongName])}});
   }else{
    expect(run.kind).toBe('message');expect(run.prompt).toContain('nie zawiera nazwy „Lumo”');expect(run.prompt).toContain('nie jest narysowane w palecie zestawu (#3BB273)');
    const fixed=await Promise.all([1,2].map(i=>call(created.id,'generate_image',{prompt:prompts[i].prompt,name:`logo-${i+1}b`})));
    const firstId=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='generate_image' AND arguments->>'name'='logo-1'",[created.id])).rows[0].result;
    await call(created.id,'finish',{result:{summary:'Poprawione.',...brief,sets:setsOut([firstId,...fixed])}});
   }
  });
  const done=await settle(created.id);
  expect(done.status).toBe('completed');expect(turn).toBe(2);expect(done.result.sets).toHaveLength(3);
  expect(done.result.sets.map((x:any)=>x.palette.primary)).toEqual(opcje.map(o=>upper(o.palette).primary));
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
 });

 it('nazwa marki angielska z wolną .com: polska nazwa albo zajęta .com wraca do agenta, check_com pokazuje dostępność',async()=>{
  taken=new Set(['taken.com','glow.com']);
  const p=await product();const created=await createStage(p.id,'brand',{request_id:randomUUID()});let turn=0;
  agent(async run=>{
   const n=++turn;
   if(n===1)expect((await call(created.id,'check_com',{names:['Taken','Lumo']})).results).toEqual([{name:'Taken',exact:'taken.com',exact_available:false,available:[]},{name:'Lumo',exact:'lumo.com',exact_available:true,available:['lumo.com']}]);
   const name=n===1?'Łuna':n===2?'Taken':'Lumo';const {prompts}=await call(created.id,'logo_prompts',{name,sets:setsIn()});
   const drawn=await Promise.all(prompts.map((x:any,i:number)=>call(created.id,'generate_image',{prompt:x.prompt,name:`logo-${n}-${i}`})));
   if(n===2){expect(run.kind).toBe('message');expect(run.prompt).toContain('angielska nazwa, wyłącznie litery a–z');}
   if(n===3){expect(run.prompt).toContain('dla „Taken” nie ma wolnej domeny .com');}
   await call(created.id,'finish',{result:{summary:'x',name,name_options:['Nightly','Glow','Owlet','Sparkle','Świetlik'],chosen_set:1,sets:setsOut(drawn)}});
  });
  const done=await settle(created.id);
  expect(done.status).toBe('completed');expect(turn).toBe(3);
  // Propozycje bez angielskiej pisowni albo z zajętą .com znikają z jawnym ostrzeżeniem; wynik pamięta sprawdzenie domen.
  expect(done.result).toMatchObject({name:'Lumo',name_options:['Nightly','Owlet','Sparkle'],warnings:['Pominięte propozycje nazw bez angielskiej pisowni albo wolnej .com: Glow, Świetlik.']});
  expect(done.result.domain_check.results.find((r:any)=>r.name==='Lumo')).toEqual({name:'Lumo',exact:'lumo.com',exact_available:true,available:['lumo.com']});
 });

 it('rozmowy nie ma już w środowisku (404): ta sama zmiana w nowej sesji, bez zgadywania kosztu',async()=>{
  const p=await product();const old=await oldBrand(p);
  // Wersja z tury agenta, której rozmowy środowisko już nie zna.
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint,finished_at) VALUES($1,'stage_agent',$2,'{}',true,'complete',$3,now())",
   [old.id,randomUUID(),{runtime:'srodowisko',sesja:randomUUID(),przebieg:randomUUID(),execution:{request_body:{},previous_session:null}}]);
  const created=await createStage(p.id,'brand',{request_id:randomUUID(),from_session:old.id,change:{kind:'palettes'}});
  agent(async run=>{
   expect(run.kind).toBe('initial');expect(run.prompt).toContain('NOWE zestawy');
   const {prompts}=await call(created.id,'logo_prompts',{name:'Nimo',sets:setsIn()});
   const drawn=await Promise.all(prompts.map((x:any,i:number)=>call(created.id,'generate_image',{prompt:x.prompt,name:`zestaw-${i+1}`})));
   await call(created.id,'finish',{result:{summary:'Nowe zestawy.',chosen_set:2,sets:setsOut(drawn)}});
  });
  const done=await settle(created.id);
  expect(done.status).toBe('completed');expect(done.input.options.agent_conversation).toBeUndefined();
  // „Nowe zestawy” dla marki sprzed zestawów: trzy zestawy z nowymi logo, nazwa zostaje, marka znowu czeka na zatwierdzenie.
  expect(done.result).toMatchObject({name:'Nimo',name_options:['Miko','Pela'],chosen_set:2,palette:upper(opcje[2].palette),approval:{status:'pending'},summary:'Logo i paleta „Nimo” czekają na zatwierdzenie.'});
  expect(done.result.sets.map((o:any)=>o.palette.primary)).toEqual(['#B4532A','#3BB273','#E63977']);expect(done.result.logo_asset_id).not.toBe(old.result.logo_asset_id);
  const turns=(await baza().query("SELECT arguments->>'step' AS step,status,error FROM app_calls WHERE session_id=$1 AND tool='stage_agent' ORDER BY created_at",[created.id])).rows;
  expect(turns.map((t:any)=>[t.step,t.status])).toEqual([['agent-1','failed'],['nowa-1','complete']]);expect(turns[0].error).toContain('404');
 });
});
