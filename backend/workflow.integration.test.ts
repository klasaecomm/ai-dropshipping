// Real PostgreSQL lifecycle tests with mocked provider transports; no paid calls.
import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {archiveAliExpressProduct,executeResearchTool} from './research-tools';
import {SOURCE_COMPARISON_VERSION} from './media-tools';
import {repairWorkspace} from './repair-workspace';
import {baza,initDb,closeDb} from './db';
import {createStage as createStageWithFlow,workerTick,getSession,cancelSession,resumeSession,recoverStale,validateResult,revalidateSupplierSession,modelTimeoutContinuationInfo,stopWorker} from './workflow';
import {saveAsset,getAsset,toolContext} from './assets';
import {assertReviewedProductAsset} from './product-fidelity';
import {buildPage,PAGE_LAUNCH_REQUIREMENTS,MISSING_PRODUCT_MEDIA} from './page';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {handler} from './index';
import * as network from './network';
import {backfillStorePreview} from './backfill-store-preview';
import {revalidateBrandResults} from './revalidate-brand-result';
import * as storeRender from './store-render';
import * as mediaTools from './media-tools';
import {createSession,resumeSearch,reserveCall,completeCall} from './search/store';
import {runSession as runSearch} from './search/runner';
import {searchContext,pytanie} from './fleet';
import {researchReply} from './test-fixtures/research-single';
import * as researchController from './research-single';
import {KnownToolError} from './types';
import {queryResponse} from './test-fixtures/srodowisko';
const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-000000000001';
const searchId='00000000-0000-4000-8000-000000000002';
const ad={id:123456,status:'active',days_active:90,brand:{id:77,name:'Source brand'},landing_page:'https://example.com/product',share_url:'https://app.gethookd.ai/share/123456',title:'Physical gadget',body:'A useful gadget',countries:['US'],language:'en'};
const decision=(action:string,args:any={},result:any={})=>({action,arguments_json:JSON.stringify(args),reason:'Sprawdzam zapisane źródła produktu.',result_json:JSON.stringify(result)});
const finalResult={summary:'Wybrano jedną potwierdzoną reklamę produktu.',warnings:['Dostępna jedna odpowiednia reklama.'],sources:[{title:'Reklama',url:ad.share_url}],ads:[{id:ad.id,title:ad.title,media_asset_ids:[],selection_reason:'Ten sam produkt',visual_analysis:'not_viewed'}]};
// Model odpowiada przez szybkie zapytania środowiska wykonawczego (http://fleet.test/v1/queries).
const modelResponse=(d:any)=>queryResponse(d,{query_id:'mock-run'});
// Koszt pytań do modelu w środowisku jest nieznany (null), więc unknown_cost sesji pochodzi z kroków modelu; płatne
// operacje dostawców sprawdzamy osobno: żadna poza krokami modelu i oceną obrazów nie może mieć nieznanego kosztu.
const unknownProviderCost=async(id:string)=>(await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND paid AND cost_usd IS NULL AND status='complete' AND tool NOT IN ('agent_step','inspect_media','compare_source_media')",[id])).rows[0].n;
// Te testy sprawdzają pętle kroków, którymi kończą się sesje bez agent_flow (zaczęte przed etapami jako sesje agenta);
// przy podpiętym środowisku createStage ustawiłby agent_flow=session_v1, więc go tu zdejmujemy.
async function createStage(...args:Parameters<typeof createStageWithFlow>){
 const created=await createStageWithFlow(...args);
 await baza().query("UPDATE app_sessions SET input=input #- '{options,agent_flow}' WHERE id=$1",[created.id]);
 return created;
}
const providerResponse=(data:any,cost=0)=>Response.json({result:{content:[{type:'text',text:JSON.stringify({data,used_credits:cost,remaining_credits:5})}]}});
const common={summary:'Wynik przeanalizowany na podstawie dostępnych źródeł.',warnings:[],sources:[]};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
let assetDir='';
async function seedSession(stage:string,input:any={}){const {rows}=await baza().query('INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input) VALUES($1,$2,$3,\'test\',\'test\',$4) RETURNING *',[randomUUID(),productId,stage,{product:{...ad,ad_id:ad.id,brand_id:77},options:{adCount:2,formats:['9:16']},previous:{},...input}]);return rows[0];}
/** Gotowy produkt AliExpress — bez niego etapy „Nasze” nie ruszają. */
async function seedSupplier(ready=true,status='completed'){const s=await seedSession('supplier');await baza().query('UPDATE app_sessions SET status=$2,result=$3 WHERE id=$1',[s.id,status,{selected_product:ready?{ready:true,assets:[]}:null}]);return s;}
async function seedCall(session:any,tool:string,args:any,result:any){const {rows}=await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,$2,$3,$4,'complete',$5,now()) RETURNING *",[session.id,tool,randomUUID(),args,result]);return rows[0];}
async function seedReviewedPage(pageMode?:string){
 const media=await seedSession('media');const source=await saveAsset(productId,media.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source'});const image=await saveAsset(productId,media.id,{bytes:png,name:'own.png',mimeType:'image/png',kind:'generated',metadata:{reference_asset_ids:[source.id]}});const approved={product_match:true,publication_ready:true,publication_issues:[]};const review=await seedCall(media,'inspect_media',{asset_ids:[source.id,image.id]},{observed:[{asset_id:source.id},{asset_id:image.id}],result:approved});
 await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[image.id,JSON.stringify({visual_review:{...approved,call_id:review.id}})]);
 const session=await seedSession('page',{options:{pageMode},previous:{brand:{name:'Nasza marka'}}});const args={content:{hero_title:'Poznaj produkt',gallery_asset_ids:[image.id],sections:[{title:'Budowa',body:'Widoczna konstrukcja.'},{title:'Szczegóły',body:'Przedstawienie produktu.'},{title:'Oferta',body:'Warunki sprzedaży do ustalenia.'}]}};const result=await buildPage(args,toolContext(session,{id:randomUUID()}),session);await seedCall(session,'build_page',args,result);return {session,result,image};
}
describe.skipIf(!enabled)('persistent product workflow',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.SRODOWISKO_URL='http://fleet.test';process.env.SRODOWISKO_API_KEY='test';process.env.GETHOOKD_AI_TOKEN='test';assetDir=await mkdtemp(join(tmpdir(),'ai-workflow-test-assets-'));process.env.ASSET_DIR=assetDir;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE app_assets,app_calls,app_sessions,app_search_model_calls,ai_product_search_calls,ai_product_search_results,ai_product_search_sessions CASCADE');
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'original prompt','{}')",[searchId,randomUUID()]);
  await baza().query('INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,\'Gadżet\',\'gadzet\',\'gadzet\',\'example.com/product\',$4,$5,90,\'Source brand\',$6,\'Problem\',\'Reason\',\'Risks\',\'Next\')',[productId,searchId,ad.id,ad.landing_page,ad.share_url,ad]);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
 afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});
 it.each([true,false,null])('uses source-only SKU comparison evidence with product_match=%s',async(match)=>{
  const s=await seedSession('supplier');
  const source=await saveAsset(productId,s.id,{bytes:png,name:'known.png',mimeType:'image/png',kind:'source',sourceUrl:'https://example.com/known.png'});
  const candidateUrl='https://ae01.alicdn.com/candidate.png';
  const candidate=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('sku')]),name:'sku.png',mimeType:'image/png',kind:'source',sourceUrl:candidateUrl});
  await seedCall(s,'aliexpress_variants',{product_id:'123'},{data:{variants:[{skuId:'456',offerSalePrice:10,currency:'USD',imageUrl:candidateUrl}]}});
  await seedCall(s,'aliexpress_shipping',{product_id:'123',sku_id:'456'},{data:[{freightAmount:2,freightCurrency:'USD',estimatedDeliveryTime:'7-12day'}]});
  await seedCall(s,'compare_source_media',{source_asset_id:source.id,candidate_asset_id:candidate.id},{assessment_asset_ids:[],source_comparison_asset_ids:[source.id,candidate.id],observed:[{asset_id:source.id},{asset_id:candidate.id}],result:{product_match:match,publication_ready:false,publication_issues:['Źródła wewnętrzne.']}});
  const checked=await validateResult(s,{...common,suppliers:[{url:'https://www.aliexpress.com/item/123.html',product_id:'123',sku_id:'456',exact_match:true}]});
  expect((checked.result.suppliers as any[])[0].exact_match).toBe(match===true);expect(checked.result.recommended_supplier_url).toBe(match===true?'https://www.aliexpress.com/item/123.html':null);
  expect((await getAsset(source.id,productId)).metadata.visual_review).toBeUndefined();expect((await getAsset(candidate.id,productId)).metadata.visual_review).toBeUndefined();
 });
 it('gotowe warianty logo kończą markę bez ocen; wybór istniejącego pliku nie wymaga nowej generacji',async()=>{
  const original=await seedSession('brand',{options:{brand_flow:'research_v2',new_version:true}});
  const logo=await saveAsset(productId,original.id,{bytes:png,name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
  await seedCall(original,'generate_image',{purpose:'logo'},{assets:[logo]});
  const result={...common,brand_flow:'research_v2',logo_generation_mode:'variants_only',name:'Łuna',logo_mark_asset_id:logo.id,logo_asset_id:logo.id,logo_candidates:[{asset_id:logo.id,style:'geometryczny'}],colors:[{role:'primary',hex:'#214E45'}],typography:{headings:{family:'Manrope',weight:600},body:{family:'Manrope',weight:400}},name_checks:[{source:'DNS',status:'unconfirmed'}],approval:{status:'pending'}};
  expect((await validateResult(original,result)).status).toBe('completed');
  await baza().query('UPDATE app_sessions SET result=$2,status=\'completed\' WHERE id=$1',[original.id,result]);
  const select=await seedSession('brand',{options:{brand_flow:'research_v2',new_version:true,from_session:original.id,change:{kind:'logo',asset_id:logo.id}}});
  expect((await validateResult(select,result)).status).toBe('completed');
  expect((await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[select.id])).rows).toHaveLength(0);
  const other=await saveAsset(productId,select.id,{bytes:Buffer.concat([png,Buffer.from('other')]),name:'other.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
  await expect(validateResult(select,{...result,logo_asset_id:other.id,logo_mark_asset_id:other.id})).rejects.toThrow('nie należy');
  const missing=await validateResult({...original,input:{...original.input,options:{brand_flow:'research_v2'}}},{...result,logo_asset_id:randomUUID()});expect(missing.status).toBe('partial');
 });
 it('logo i paleta wystarczają bez typografii, person i sprawdzania nazw; wybór nowego wariantu działa bez directions',async()=>{
  const original=await seedSession('brand',{options:{brand_flow:'research_v2'}});
  const logos=await Promise.all([1,2].map(i=>saveAsset(productId,original.id,{bytes:Buffer.concat([png,Buffer.from(String(i))]),name:`logo-${i}.png`,mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}})));
  const palette={primary:'#224455',secondary:'#556677',accent:'#EEAA33',bg:'#FFFFFF',text:'#112233',light:'#EEEEEE',dark:'#111111'};
  const result={...common,name:'Łuna',palette,colors:Object.entries(palette).map(([role,hex])=>({role,hex})),brand_flow:'research_v2',brand_scope:'visual_v1',logo_generation_mode:'variants_only',logo_asset_id:logos[0].id,logo_mark_asset_id:logos[0].id,logo_candidates:logos.map(logo=>({asset_id:logo.id,style:'minimalistyczny'})),approval:{status:'pending'}};
  expect((await validateResult(original,result)).status).toBe('completed');
  expect((await validateResult(original,{...result,palette:{}})).status).toBe('partial');
  await baza().query('UPDATE app_sessions SET result=$2,status=\'completed\' WHERE id=$1',[original.id,result]);
  const research=await seedSession('research');await baza().query('UPDATE app_sessions SET result=$2,status=\'completed\' WHERE id=$1',[research.id,{key_facts:{audience:'Rodzice'}}]);
  const selected=await createStage(productId,'brand',{request_id:randomUUID(),from_session:original.id,change:{kind:'logo',asset_id:logos[1].id}});
  const session=await getSession(selected.id);await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[session.id]);
  const checked=await validateResult(session,{...result,logo_asset_id:logos[1].id,logo_mark_asset_id:logos[1].id});expect(checked.status).toBe('completed');
  expect((await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[session.id])).rows).toHaveLength(0);
 });
 it('starts brands independently of full research slots and respects the brand concurrency limit',async()=>{
  const previousResearch=process.env.RESEARCH_CONCURRENCY,previousBrand=process.env.BRAND_CONCURRENCY;
  process.env.RESEARCH_CONCURRENCY='2';process.env.BRAND_CONCURRENCY='2';
  let releaseResearch!:()=>void;const researchGate=new Promise<void>(resolve=>{releaseResearch=resolve;});
  const research=vi.spyOn(researchController,'runResearch').mockImplementation(async()=>{await researchGate;throw new KnownToolError('End mocked research');});
  const pending:Array<(response:Response)=>void>=[];
  const brief={name:'Łuna',palette:{primary:'#224455',secondary:'#556677',accent:'#EEAA33',bg:'#FFFFFF',text:'#112233',light:'#EEEEEE',dark:'#111111'},logo_types:['minimalistyczny'],logo_idea:'Księżyc'};
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>{expect(String(url)).toContain('/v1/queries');return new Promise<Response>(resolve=>{pending.push(resolve);});}));
  vi.spyOn(mediaTools,'preflightMediaProductAssets').mockResolvedValue(undefined);
  vi.spyOn(mediaTools,'executeMediaTool').mockImplementation(async(tool,_args,ctx)=>{
   expect(tool).toBe('generate_image');
   const asset=await ctx.saveAsset({bytes:Buffer.concat([png,Buffer.from(ctx.callId)]),name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
   return {assets:[asset]};
  });
  let productNumber=0;
  async function laneSession(stage:string,input:any={}){
   const pid=randomUUID(),suffix=`lane-${++productNumber}`;
   await baza().query("INSERT INTO ai_product_search_results SELECT (jsonb_populate_record(NULL::ai_product_search_results,to_jsonb(p)||jsonb_build_object('id',$2::text,'ad_id',$3::bigint,'family_key',$4::text,'canonical_url',$4::text))).* FROM ai_product_search_results p WHERE id=$1",[productId,pid,200000+productNumber,suffix]);
   return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input) VALUES($1,$2,$3,'test','test',$4) RETURNING *",[randomUUID(),pid,stage,{product:{name:'Gadżet'},options:{},previous:{},...input}])).rows[0];
  }
  const researches=await Promise.all([1,2].map(()=>laneSession('research')));
  const brands:any[]=[];for(let i=0;i<3;i++)brands.push(await laneSession('brand',{options:{brand_flow:'research_v2',new_version:true},previous:{research:{key_facts:{audience:'Rodzice'}}}}));
  try{
   await workerTick();
   await vi.waitFor(()=>{expect(research).toHaveBeenCalledTimes(2);expect(pending).toHaveLength(2);},{timeout:3000,interval:10});
   expect((await getSession(brands[2].id)).status).toBe('queued');
   for(const session of researches)expect((await getSession(session.id)).status).toBe('running');
   pending[0](modelResponse(brief));
   await vi.waitFor(async()=>{expect((await getSession(brands[0].id)).status).toBe('completed');expect(pending).toHaveLength(3);},{timeout:3000,interval:10});
   for(const resolve of pending)resolve(modelResponse(brief));
   await vi.waitFor(async()=>{for(const session of brands)expect((await getSession(session.id)).status).toBe('completed');},{timeout:3000,interval:10});
   for(const session of brands){
    const calls=(await baza().query('SELECT tool,status FROM app_calls WHERE session_id=$1',[session.id])).rows;
    expect(calls.filter(c=>c.tool==='brand_visual_brief')).toHaveLength(1);
    expect(calls.filter(c=>c.tool==='generate_image')).toHaveLength(3);
    expect(calls.every(c=>c.status==='complete')).toBe(true);
   }
  }finally{
   releaseResearch();for(const resolve of pending)resolve(modelResponse(brief));
   await vi.waitFor(async()=>{for(const session of [...researches,...brands])expect(['failed','completed']).toContain((await getSession(session.id)).status);},{timeout:5000,interval:10});
   if(previousResearch===undefined)delete process.env.RESEARCH_CONCURRENCY;else process.env.RESEARCH_CONCURRENCY=previousResearch;
   if(previousBrand===undefined)delete process.env.BRAND_CONCURRENCY;else process.env.BRAND_CONCURRENCY=previousBrand;
  }
 });
 it('our stages wait for a ready AliExpress product; a saved logo variant can still be chosen',async()=>{
  const SUPPLIER=/Najpierw znajdź produkt na AliExpress/;
  for(const stage of ['research','brand','creatives','own'] as const)await expect(createStage(productId,stage,{request_id:randomUUID(),own:{job:'concepts',source:'research'}})).rejects.toThrow(SUPPLIER);
  await expect(createStage(productId,'media',{request_id:randomUUID()})).rejects.toThrow('wycofany');
  await seedSupplier(false);await expect(createStage(productId,'research',{request_id:randomUUID()})).rejects.toThrow(SUPPLIER);
  const running=await seedSupplier(true,'running');await expect(createStage(productId,'research',{request_id:randomUUID()})).rejects.toThrow(SUPPLIER);
  await baza().query("UPDATE app_sessions SET status='cancelled' WHERE id=$1",[running.id]);
  await expect(createStage(productId,'brand',{request_id:randomUUID(),from_session:randomUUID(),change:{kind:'logo',asset_id:randomUUID()}})).rejects.not.toThrow(SUPPLIER);
  await seedSupplier();expect((await createStage(productId,'research',{request_id:randomUUID()})).created).toBe(true);
  expect((await createStage(productId,'ads',{request_id:randomUUID()})).created).toBe(true);
 });
 it('single-session research persists one paid call and six documents with no follow-up',async()=>{
  await seedSupplier();
  const store=await seedSession('store');
  const snapshot=await saveAsset(productId,store.id,{bytes:'<main>'+ 'Produkt pomaga sięgnąć do wysokich szyb. '.repeat(10)+'</main>',name:'snapshot.html',mimeType:'text/html',kind:'source'});
  await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[store.id,{snapshot_asset_id:snapshot.id,url:'https://example.com/product'}]);
  const created=await createStage(productId,'research',{request_id:randomUUID()});
  expect((await getSession(created.id)).input.options.research_flow).toBe('single_v2');
  const session_id=randomUUID(),run=randomUUID();const requests:any[]=[];
  // Środowisko wykonawcze: jedna sesja z jednym przebiegiem, który kończy się raportem; koszt z usage przebiegu.
  const runView={run_id:run,session_id,kind:'initial',parent_run_id:null,state:'succeeded',attempt_no:0,result:researchReply,error:null,usage:{cost_usd:.2},artifacts:[],artifacts_state:'complete'};
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   requests.push({url:String(url),method:init.method??'GET',body:init.body?JSON.parse(init.body):null});
   if(init.method==='POST'){
    expect(String(url)).toBe('http://fleet.test/v1/sessions');
    const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[created.id])).rows;
    expect(calls).toHaveLength(1);expect(calls[0]).toMatchObject({tool:'research_deep',status:'reserved'});expect(calls[0].provider_checkpoint.submission_key).toBe(init.headers['idempotency-key']);
    return Response.json({session_id,run_id:run,status:'queued'},{status:202});
   }
   const call=(await baza().query('SELECT provider_checkpoint FROM app_calls WHERE session_id=$1',[created.id])).rows[0];expect(call.provider_checkpoint.sesja).toBe(session_id);
   if(String(url)===`http://fleet.test/v1/sessions/${session_id}`)return Response.json({session_id,runs:[runView]});
   expect(String(url)).toBe(`http://fleet.test/v1/runs/${run}`);return Response.json(runView);
  }));
  await workerTick();
  await vi.waitFor(async()=>expect((await getSession(created.id)).status).toBe('completed'),{timeout:3000,interval:10});
  const session=await getSession(created.id);expect(session.result.research_version).toBe(2);
  expect(Object.values(session.result.documents)).toHaveLength(6);
  for(const id of Object.values(session.result.documents))expect((await getAsset(id as string,productId)).kind).toBe('document');
  expect(requests.filter(r=>r.method==='POST')).toHaveLength(1);expect(requests[0].body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'medium',mcp:{presets:['zespol']}});expect(requests.every(r=>r.url.startsWith('http://fleet.test/v1/')&&!/\/v1\/(sesje|pytanie|operacje)/.test(r.url))).toBe(true);
  const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[created.id])).rows;expect(calls).toHaveLength(1);expect(calls[0]).toMatchObject({status:'complete',tool:'research_deep'});expect(Number(session.model_usd)).toBe(.2);
 });
 it('downloads exact-product ads without model calls, discarding other products and frames',async()=>{
  let models=0,paid=0;const source={...ad,primary_media:{type:'image',url:'https://cdn.example.com/ad.png',thumbnail_url:'https://cdn.example.com/thumb.png',keyframes:[{image_url:'https://cdn.example.com/frame.png'}]}};
  vi.spyOn(network,'fetchPublic').mockResolvedValue({url:source.primary_media.url,bytes:png,mimeType:'image/png',status:200,headers:{}});
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{if(String(url).includes('fleet.test')){models++;throw Error('No models for source downloads');}const body=JSON.parse(init.body);if(body.params.name==='search_ads'){paid++;return providerResponse([source,{...source,id:999,landing_page:'https://example.com/other'}],.03);}return providerResponse(source);}));
  const created=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();const session=await getSession(created.id);
  expect(session.status).toBe('completed');expect(models).toBe(0);expect(paid).toBe(4);expect(session.result.ads.map((a:any)=>a.id)).toEqual([ad.id]);expect(session.result.count).toBe(1);expect(session.result.ads[0].media_asset_ids).toHaveLength(1);
  expect(network.fetchPublic).toHaveBeenCalledTimes(1);expect((await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool IN ('agent_step','inspect_media')",[created.id])).rows).toHaveLength(0);
 });
 it('idempotent start returns same session and never starts a second job',async()=>{const request_id=randomUUID();const a=await createStage(productId,'ads',{request_id});const b=await createStage(productId,'ads',{request_id});expect(b).toEqual({id:a.id,created:false});expect((await baza().query('SELECT count(*)::int AS n FROM app_sessions')).rows[0].n).toBe(1);});
 it('late source-search accounting cannot revive a cancelled session',async()=>{
  let resolveProvider:(r:Response)=>void=()=>{};let started:()=>void=()=>{};const providerStarted=new Promise<void>(r=>{started=r;});
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{if(JSON.parse(init.body).params.name==='get_ad')return providerResponse(ad);started();return new Promise<Response>(resolve=>{resolveProvider=resolve;});}));
  const created=await createStage(productId,'ads',{request_id:randomUUID()});const running=workerTick();await providerStarted;await cancelSession(created.id);resolveProvider(providerResponse([ad],.03));await running;
  const session=await getSession(created.id);expect(session.status).toBe('cancelled');expect(session.used_gethookd_units).toBe(3);expect(session.reserved_gethookd_units).toBe(3);const ledger=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='search_brand_ads'",[created.id])).rows[0];expect(ledger.reserved_units).toBe(60);
 });
 it('lost source-search response stays uncertain and manual resume does not repeat it',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{if(JSON.parse(init.body).params.name==='get_ad')return providerResponse(ad);throw new Error('Connection lost after provider received the request');}));
  const created=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();const session=await getSession(created.id);expect(session.status).toBe('interrupted');expect(session.reserved_gethookd_units).toBe(60);expect(session.used_gethookd_units).toBe(0);await expect(resumeSession(created.id)).rejects.toThrow('nie ponowimy');
 });
 it('manual resume retries a failed free source record without creating a second ledger entry',async()=>{
  let records=0,searches=0;
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{if(JSON.parse(init.body).params.name==='get_ad'){records++;return records===1?new Response('Gateway timeout',{status:504}):providerResponse(ad);}searches++;return providerResponse([]);}));
  const created=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();
  expect((await getSession(created.id)).status).toBe('failed');expect(records).toBe(1);expect(searches).toBe(0);
  const before=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='get_ad'",[created.id])).rows[0];expect(before.status).toBe('failed');expect(before.paid).toBe(false);
  await resumeSession(created.id);await workerTick();
  const after=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='get_ad'",[created.id])).rows;expect(after).toHaveLength(1);expect(after[0].id).toBe(before.id);expect(after[0].status).toBe('complete');expect(after[0].provider_checkpoint.free_retry_at).toBeTruthy();expect(searches).toBe(1);
 });
 it('automatically queues a stale free store operation while preserving its ledger entry',async()=>{
  const created=await createStage(productId,'store',{request_id:randomUUID()});await baza().query("UPDATE app_sessions SET status='running',lease_until=now()-interval '1 minute' WHERE id=$1",[created.id]);await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status) VALUES($1,'archive_store','read','{}',false,'reserved')",[created.id]);await recoverStale();expect((await getSession(created.id)).status).toBe('queued');expect((await baza().query('SELECT status FROM app_calls WHERE session_id=$1',[created.id])).rows[0].status).toBe('retryable');
 });
 it('never automatically queues a legacy store session with a paid operation',async()=>{
  const created=await createStage(productId,'store',{request_id:randomUUID()});await baza().query("UPDATE app_sessions SET status='running',lease_until=now()-interval '1 minute' WHERE id=$1",[created.id]);await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status) VALUES($1,'agent_step','paid','{}',true,'uncertain')",[created.id]);await recoverStale();expect((await getSession(created.id)).status).toBe('interrupted');expect((await baza().query('SELECT status FROM app_calls WHERE session_id=$1',[created.id])).rows[0].status).toBe('uncertain');
 });
 it('rejects new page creation while retaining historical results',async()=>{await expect(createStage(productId,'page',{request_id:randomUUID()})).rejects.toThrow('wyłączone');expect((await baza().query('SELECT count(*)::int AS n FROM app_sessions')).rows[0].n).toBe(0);});
 it.each(['preview','storefront',undefined])('validates page mode %s independently of checkout readiness',async(mode)=>{
  const {session,result}=await seedReviewedPage(mode);const checked=await validateResult(session,{...common,...result,checkout_ready:true,missing_requirements:[...PAGE_LAUNCH_REQUIREMENTS]});expect(checked.status).toBe(mode==='preview'?'completed':'partial');expect(checked.result.page_mode).toBe(mode??'storefront');expect(checked.result.checkout_ready).toBe(false);expect(checked.result.launch_requirements).toEqual(PAGE_LAUNCH_REQUIREMENTS);expect(checked.result.missing_requirements).toEqual(mode==='preview'?[]:PAGE_LAUNCH_REQUIREMENTS);
 });
 it.each([false,true])('never completes a photo-less preview even if the agent omits missing requirements (logo=%s)',async(withLogo)=>{
  const session=await seedSession('page',{options:{pageMode:'preview'}});const logo=withLogo?await saveAsset(productId,session.id,{bytes:png,name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}}):null;
  const args={content:{hero_title:'Roboczy podgląd produktu',gallery_asset_ids:[],...(logo?{logo_asset_id:logo.id}:{}),sections:[{title:'Budowa',body:'Opis źródłowego produktu.'},{title:'Szczegóły',body:'Szczegóły do uzupełnienia.'},{title:'Oferta',body:'Warunki sprzedaży do ustalenia.'}]}};
  const result=await buildPage(args,toolContext(session,{id:randomUUID()}),session);await seedCall(session,'build_page',args,result);const checked=await validateResult(session,{...common,...result,product_media_ready:true,missing_requirements:[]});
  expect(checked.status).toBe('partial');expect(checked.result.product_media_ready).toBe(false);expect(checked.result.checkout_ready).toBe(false);expect(checked.result.missing_requirements).toEqual([MISSING_PRODUCT_MEDIA]);const html=await getAsset(result.html_asset_id,productId);expect(await readFile(html.absolutePath,'utf8')).toContain('media-placeholder');expect(html.metadata.product_media_ready).toBe(false);
 });
 it('downloads a safe source-store preview without interpretation',async()=>{
  vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  vi.spyOn(network,'fetchPublic').mockResolvedValue({url:ad.landing_page,bytes:Buffer.from('<html><head><title>Product</title></head><body><script>bad()</script><form>buy</form><h1 onclick="bad()">Product</h1><a href="/help">Help</a></body></html>'),mimeType:'text/html',status:200,headers:{}});
  const fetch=vi.fn(()=>{throw Error('No fleet request');});vi.stubGlobal('fetch',fetch);const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();const session=await getSession(created.id);expect(session.status).toBe('completed');expect(fetch).not.toHaveBeenCalled();expect(session.result.store_url).toBe(ad.landing_page);const preview=await getAsset(session.result.preview_asset_id,productId);const html=await readFile(preview.absolutePath,'utf8');expect(html).not.toContain('<script');expect(html).not.toContain('<form');expect(html).not.toContain('onclick');expect(html).toContain('https://example.com/help');
 });
 // Sklep konkurencji z adresu wpisanego przez operatorkę: to samo pobranie strony; u własnego produktu obok jego zdjęć.
 it('downloads the store address typed by the operator instead of the source ad landing page',async()=>{
  vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  const typed='https://typed.example/products/robe';
  const fetchPublic=vi.spyOn(network,'fetchPublic').mockImplementation(async(url:any)=>String(url).endsWith('.png')?{url:String(url),bytes:png,mimeType:'image/png',status:200,headers:{}}:{url:typed,bytes:Buffer.from('<html><body><main><h1>Robe</h1><img src="/robe.png"></main></body></html>'),mimeType:'text/html',status:200,headers:{}});
  vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No fleet request');}));
  await baza().query("UPDATE ai_product_search_results SET evidence=evidence||jsonb_build_object('competitor_identity',jsonb_build_object('store_url',$2::text)) WHERE id=$1",[productId,typed]);
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();
  const session=await getSession(created.id);
  expect(session.result.missing_requirements).toEqual([]);expect(session.status).toBe('completed');expect(session.result.store_url).toBe(typed);
  expect(fetchPublic.mock.calls[0][0]).toBe(typed);
  expect(session.result.assets.length).toBeGreaterThan(0);expect(session.result.assets.every((a:any)=>a.origin==='store')).toBe(true);
 });
 it('own product with a known competitor store keeps its photos and adds the competitor page beside them',async()=>{
  vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  const store='https://warmhood.example/products/robe';
  vi.spyOn(network,'fetchPublic').mockImplementation(async(url:any)=>String(url).endsWith('.png')?{url:String(url),bytes:Buffer.concat([png,Buffer.from([2])]),mimeType:'image/png',status:200,headers:{}}:{url:store,bytes:Buffer.from('<html><body><main><h1>Robe</h1><img src="/robe.png"></main></body></html>'),mimeType:'text/html',status:200,headers:{}});
  vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No fleet request');}));
  await baza().query("UPDATE ai_product_search_results SET landing_page='',evidence=jsonb_build_object('manual',true,'brand',jsonb_build_object('id',NULL,'name',NULL,'query','warmhood.example','store_url',$2::text)) WHERE id=$1",[productId,store]);
  const holder=await seedSession('store');await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE id=$1",[holder.id]);
  const upload=await saveAsset(productId,holder.id,{bytes:Buffer.concat([png,Buffer.from([1])]),name:'moje.png',mimeType:'image/png',kind:'source',metadata:{manual_upload:true}});
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();
  const session=await getSession(created.id);
  expect(session.status).toBe('completed');
  expect(session.result.source_mode).toBe('manual_v1');
  expect(session.result.store_url).toBe(store);
  expect(session.result.rendered_preview_asset_id).toBeTruthy();
  expect(session.result.assets.find((a:any)=>a.asset_id===upload.id)?.origin).toBe('operator');
  expect(session.result.assets.some((a:any)=>a.origin==='store')).toBe(true);
 });
 it.each(['missing_file','broken_html','rejected_media','unknown_review','missing_build_call'])('keeps incomplete preview partial: %s',async(problem)=>{
  const {session,result,image}=await seedReviewedPage('preview');const page=await getAsset(result.html_asset_id,productId);
  if(problem==='missing_file')await rm(page.absolutePath);
  if(problem==='broken_html')await writeFile(page.absolutePath,'<!doctype html><html lang="pl"><body><h1>Tylko tytuł</h1></body></html>');
  if(problem==='rejected_media')await baza().query("UPDATE app_assets SET metadata=jsonb_set(metadata,'{visual_review,publication_ready}','false'::jsonb) WHERE id=$1",[image.id]);
  if(problem==='unknown_review')await baza().query("UPDATE app_assets SET metadata=metadata-'visual_review' WHERE id=$1",[image.id]);
  if(problem==='missing_build_call')await baza().query("DELETE FROM app_calls WHERE session_id=$1 AND tool='build_page'",[session.id]);
  const checked=await validateResult(session,{...common,...result});expect(checked.status).toBe('partial');expect(checked.result.checkout_ready).toBe(false);expect((checked.result.missing_requirements as string[]).length).toBeGreaterThan(0);expect((checked.result.missing_requirements as string[]).some(item=>PAGE_LAUNCH_REQUIREMENTS.includes(item))).toBe(false);
 });
 it('retries only a failed free renderer on resume and reuses the completed source archive',async()=>{
  let renders=0;const patience:boolean[]=[];vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx,_snapshot,opts)=>{renders++;patience.push(!!opts?.patient);if(renders===1)throw Error('Render unavailable');const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  const source=vi.spyOn(network,'fetchPublic').mockResolvedValue({url:ad.landing_page,bytes:Buffer.from('<html><body><h1>Product</h1></body></html>'),mimeType:'text/html',status:200,headers:{}});vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No paid requests');}));
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();const partial=await getSession(created.id);expect(partial.status).toBe('partial');expect(partial.result.render_error).toBe('Render unavailable');expect(partial.result.missing_requirements).toContain('Nie przygotowano rzeczywistego podglądu sklepu.');await resumeSession(created.id);await workerTick();const done=await getSession(created.id);expect(done.status).toBe('completed');expect(done.result.rendered_preview_asset_id).toBeTruthy();expect(source).toHaveBeenCalledTimes(1);expect(renders).toBe(2);expect(patience).toEqual([false,true]);expect(fetch).not.toHaveBeenCalled();const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[created.id])).rows;expect(calls.filter(c=>c.tool==='archive_store')).toHaveLength(1);expect(calls.filter(c=>c.tool==='render_store')).toHaveLength(1);expect(calls.every(c=>c.status==='complete')).toBe(true);
 });
 // Sklep konkurencji z leniwymi zdjęciami: render „partial” panel ponawia sam raz, cierpliwiej —
 // operatorka nie klika „Wznów”. Drugi nieudany render zostaje wynikiem częściowym z komunikatem, bez kolejnych prób.
 it.each([[true,'completed'],[false,'partial']])('store render: one automatic, patient retry (second render works: %s)',async(works,final)=>{
  const lazy='Strona nie udostępniła widocznego produktu i załadowanych zdjęć; nie zapisano pustego podglądu lub ekranu blokady.';
  const patience:boolean[]=[];vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx,_snapshot,opts)=>{patience.push(!!opts?.patient);if(patience.length===1||!works)throw Error(lazy);const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  vi.spyOn(network,'fetchPublic').mockResolvedValue({url:ad.landing_page,bytes:Buffer.from('<html><body><h1>Product</h1></body></html>'),mimeType:'text/html',status:200,headers:{}});vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No paid requests');}));
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();
  expect((await getSession(created.id)).status).toBe('partial');
  await recoverStale();const planned=await getSession(created.id);
  expect(planned.auto_recovery).toMatchObject({klasa:'partial_download',powod:'strona konkurencji nie wczytała się w całości'});expect(planned.next_auto_retry_at).toBeTruthy();
  await baza().query("UPDATE app_sessions SET next_auto_retry_at=now()-interval '1 second' WHERE id=$1",[created.id]);
  await recoverStale();expect((await getSession(created.id)).status).toBe('queued');
  await workerTick();const done=await getSession(created.id);
  expect(done.status).toBe(final);expect(patience).toEqual([false,true]);expect(done.auto_retries).toBe(1);
  await recoverStale();await recoverStale();const after=await getSession(created.id);
  expect(after.next_auto_retry_at).toBeNull();expect(patience).toHaveLength(2);
  if(!works)expect(after.auto_recovery.komunikat).toContain('Pobieranie ponowiłem automatycznie');
 });
 // „Sesja nie jest aktywna.”: kopie czekały w kolejce dłużej niż ich limit czasu i padały przy pierwszej
 // rezerwacji. Czekanie w kolejce nie zjada już limitu etapu.
 it('a stage that waited in the queue past its deadline still runs instead of failing as inactive',async()=>{
  vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  vi.spyOn(network,'fetchPublic').mockResolvedValue({url:ad.landing_page,bytes:Buffer.from('<html><body><h1>Product</h1></body></html>'),mimeType:'text/html',status:200,headers:{}});vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No paid requests');}));
  const created=await createStage(productId,'store',{request_id:randomUUID()});
  await baza().query("UPDATE app_sessions SET updated_at=now()-interval '4 hours',deadline_at=now()-interval '3 hours' WHERE id=$1",[created.id]);
  await workerTick();const done=await getSession(created.id);
  expect(done.error).toBeNull();expect(done.status).toBe('completed');
  expect(new Date(done.deadline_at).getTime()).toBeGreaterThan(Date.now());
 });
 it.each(['https://www.example.com/product','https://new-shop.example/products/new-slug','http://example.com/product','https://example.com/product?locale=en'])('renders the verified final URL %s on fresh downloads and resumes historical archives',async(finalUrl)=>{
  let attempts=0;
  const renderer=vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{
   expect(url).toBe(finalUrl);attempts++;if(attempts===1)throw Error('Render unavailable');
   const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});
   return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};
  });
  const source=vi.spyOn(network,'fetchPublic').mockResolvedValue({url:finalUrl,bytes:Buffer.from('<html><body><h1>Product</h1></body></html>'),mimeType:'text/html',status:200,headers:{}});
  vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No paid requests');}));
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();
  const partial=await getSession(created.id);expect(partial.status).toBe('partial');expect(partial.result.media_download).toMatchObject({status:'completed',missing:[]});
  // Old archives did not record requested_url; the immutable completed call still proves the redirect.
  await baza().query("UPDATE app_calls SET result=result-'requested_url' WHERE session_id=$1 AND tool='archive_store'",[created.id]);
  await resumeSession(created.id);await workerTick();
  const done=await getSession(created.id);expect(done.status).toBe('completed');expect(done.result.render_error).toBeUndefined();expect(done.result.missing_requirements).toEqual([]);expect(source).toHaveBeenCalledTimes(1);
  const fresh=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();expect((await getSession(fresh.id)).status).toBe('completed');expect(source).toHaveBeenCalledTimes(2);expect(renderer).toHaveBeenCalledTimes(3);
  expect((await baza().query("SELECT tool,count(*)::int AS count FROM app_calls WHERE session_id=$1 GROUP BY tool",[created.id])).rows).toEqual(expect.arrayContaining([{tool:'archive_store',count:1},{tool:'render_store',count:1}]));
 });
 it('rejects unrelated source snapshots and accepts only the redirect recorded for the assigned product URL',async()=>{
  const session=await seedSession('store');const finalUrl='https://new-shop.example/products/new-slug';
  const snapshot=await saveAsset(productId,session.id,{bytes:'<html>redirected</html>',name:'source.html',mimeType:'text/html',kind:'source',sourceUrl:'https://other.example/old'});
  await baza().query("UPDATE app_assets SET metadata=jsonb_build_object('source_urls',jsonb_build_array($2::text)) WHERE id=$1",[snapshot.id,finalUrl]);
  const render=vi.spyOn(storeRender,'createStoreRender').mockResolvedValue({rendered_preview_asset_id:'render',rendered_preview_url:'/render',render_metadata:{} as any,cached:false});
  const ctx=toolContext(session,{id:null});
  await seedCall(session,'fetch_page',{url:'https://wrong.example/product'},{url:finalUrl,snapshot_asset_id:snapshot.id});
  await expect(executeResearchTool('render_store',{snapshot_asset_id:snapshot.id},ctx,session)).rejects.toThrow('HTML właściwej strony');expect(render).not.toHaveBeenCalled();
  await seedCall(session,'archive_store',{url:ad.landing_page},{url:'https://unverified.example/product',snapshot_asset_id:snapshot.id});
  await expect(executeResearchTool('render_store',{snapshot_asset_id:snapshot.id},ctx,session)).rejects.toThrow('HTML właściwej strony');
  await seedCall(session,'archive_store',{url:ad.landing_page},{url:finalUrl,snapshot_asset_id:snapshot.id});
  await executeResearchTool('render_store',{snapshot_asset_id:snapshot.id},ctx,session);expect(render).toHaveBeenCalledWith(finalUrl,ctx,snapshot.id,{patient:false});
 });
 // parsleypets.example → nestora.example (sklep zmienił domenę) i przekierowania w obrębie sklepu: www, ?variant/utm,
 // nowy uchwyt produktu, prefiks rynku. Obcy sklep i strona, która nie jest produktem, nadal bez renderu.
 it.each([
  ['https://parsleypets.example/products/pet-grooming-brush','https://nestora.example/products/pet-grooming-brush','archive','https://nestora.example/products/pet-grooming-brush'],
  ['https://parsleypets.example/products/pet-grooming-brush?utm_source=fb','https://nestora.example/products/pet-grooming-brush','archive-www','https://nestora.example/products/pet-grooming-brush'],
  ['https://shop.example/products/drill','https://www.shop.example/products/drill/','snapshot','https://www.shop.example/products/drill/'],
  ['https://shop.example/products/drill?variant=1','https://shop.example/products/drill-v2','snapshot','https://shop.example/products/drill-v2'],
  ['https://shop.example/products/drill','https://shop.example/pl-pl/products/wiertla','snapshot','https://shop.example/pl-pl/products/wiertla'],
  ['https://shop.example/products/drill','https://other.example/products/drill','snapshot',null],
  ['https://shop.example/products/drill','https://shop.example/collections/all','snapshot',null],
 ])('render_store: %s archived as %s (%s)',async(landing,archived,proof,expected)=>{
  const session=await seedSession('store',{product:{...ad,ad_id:ad.id,brand_id:77,landing_page:landing}});
  const snapshot=await saveAsset(productId,session.id,{bytes:`<html>${randomUUID()}</html>`,name:'source.html',mimeType:'text/html',kind:'source',sourceUrl:archived});
  const render=vi.spyOn(storeRender,'createStoreRender').mockResolvedValue({rendered_preview_asset_id:'render',rendered_preview_url:'/render',render_metadata:{} as any,cached:false});
  if(proof==='archive')await seedCall(session,'archive_store',{url:landing},{url:archived,snapshot_asset_id:snapshot.id});
  if(proof==='archive-www')await seedCall(session,'archive_store',{url:landing.replace('https://','https://www.')},{url:archived,snapshot_asset_id:snapshot.id});
  const run=executeResearchTool('render_store',{snapshot_asset_id:snapshot.id},toolContext(session,{id:null}),session);
  if(!expected){await expect(run).rejects.toThrow('HTML właściwej strony');expect(render).not.toHaveBeenCalled();return;}
  await run;expect(render).toHaveBeenCalledWith(expected,expect.anything(),snapshot.id,{patient:false});
 });
 it('persists downloaded media before the renderer begins preparing the preview',async()=>{
  vi.spyOn(network,'fetchPublic').mockImplementation(async url=>({url,bytes:url===ad.landing_page?Buffer.from('<html><main><h1>Product</h1><img src="https://cdn.example/product.png"></main></html>'):png,mimeType:url===ad.landing_page?'text/html':'image/png',status:200,headers:{}}));
  const renderer=vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{
   const saved=await getSession(ctx.sessionId);expect(saved.status).toBe('running');expect(saved.result.assets).toHaveLength(1);expect(saved.result.media_download).toMatchObject({status:'completed',missing:[],asset_count:1});expect(saved.result.rendered_preview_asset_id).toBeUndefined();
   const asset=await ctx.saveAsset({bytes:Buffer.concat([png,Buffer.from('render')]),name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};
  });
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();expect(renderer).toHaveBeenCalledOnce();expect((await getSession(created.id)).status).toBe('completed');
 });
 it('marks missing rendered-only media partial and resumes only the missing file',async()=>{
  const good='https://cdn.example/dynamic-1.png',absent='https://cdn.example/dynamic-2.png';let unavailable=true;
  const source=vi.spyOn(network,'fetchPublic').mockImplementation(async url=>({url,bytes:url===ad.landing_page?Buffer.from('<html><h1>Product</h1></html>'):Buffer.concat([png,Buffer.from(url)]),mimeType:url===ad.landing_page?'text/html':'image/png',status:url===absent&&unavailable?404:200,headers:{}}));
  const renderer=vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview',media_urls:[{url:good},{url:absent}]}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();const partial=await getSession(created.id);
  expect(partial.status).toBe('partial');expect(partial.result.assets).toHaveLength(1);expect(partial.result.media_download.status).toBe('partial');expect(partial.result.missing_requirements.join(' ')).toContain(absent);
  unavailable=false;await resumeSession(created.id);await workerTick();const done=await getSession(created.id);
  expect(done.status).toBe('completed');expect(done.result.assets).toHaveLength(2);expect(done.result.media_download).toMatchObject({status:'completed',missing:[]});expect(done.result.rendered_media_missing).toEqual([]);expect(done.result.missing_requirements).toEqual([]);
  expect(source.mock.calls.map(([url])=>url)).toEqual([ad.landing_page,good,absent,absent]);expect(renderer).toHaveBeenCalledOnce();expect((await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='archive_rendered_media'",[created.id])).rows).toHaveLength(1);
 });
 it('rendered address that is not a media file (tracking pixel) is a warning, not a gap blocking the store',async()=>{
  const good='https://cdn.example/dynamic-1.png',pixel='https://bat.bing.net/action/0?ti=100000001&evt=pageLoad';
  vi.spyOn(network,'fetchPublic').mockImplementation(async url=>({url,bytes:url===ad.landing_page?Buffer.from('<html><h1>Product</h1></html>'):url===pixel?Buffer.from('x'):Buffer.concat([png,Buffer.from(url)]),mimeType:url===ad.landing_page?'text/html':url===pixel?'application/octet-stream':'image/png',status:200,headers:{}}));
  vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview',media_urls:[{url:good},{url:pixel}]}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();const done=await getSession(created.id);
  expect(done.status).toBe('completed');expect(done.result.missing_requirements).toEqual([]);expect(done.result.assets).toHaveLength(1);
  expect(done.result.media_download).toMatchObject({status:'completed',missing:[],skipped:[expect.stringContaining('bat.bing.net')]});
  expect(done.result.warnings.filter((w:string)=>w.includes('bat.bing.net'))).toHaveLength(1);
 });
 it('uses the existing renderer PNG cache without launching Chromium again',async()=>{
  const session=await seedSession('store');const cachedPng=Buffer.from(png);cachedPng.writeUInt32BE(1440,16);cachedPng.writeUInt32BE(3000,20);const asset=await saveAsset(productId,session.id,{bytes:cachedPng,name:'render-cache.png',mimeType:'image/png',kind:'source',sourceUrl:ad.landing_page,metadata:{purpose:'store_render_preview',render_version:storeRender.STORE_RENDER_VERSION,source_url:ad.landing_page,screenshot_height:3000,snapshot_asset_id:'existing-snapshot'}});
  const renderer=await storeRender.createStoreRender(ad.landing_page,toolContext(session,{id:null}),'existing-snapshot');expect(renderer.cached).toBe(true);expect(renderer.rendered_preview_asset_id).toBe(asset.id);
 });
 it('resumes a legacy capped archive using its HTML and saved media, and clears obsolete gaps',async()=>{
  vi.spyOn(storeRender,'createStoreRender').mockImplementation(async(url,ctx)=>{const asset=await ctx.saveAsset({bytes:png,name:'render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{purpose:'store_render_preview'}});return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};});
  const html='<html><body><h1>Product</h1>'+Array.from({length:3},(_,i)=>`<img src="https://example.com/image-${i}.png">`).join('')+'</body></html>';
  const source=vi.spyOn(network,'fetchPublic').mockImplementation(async url=>({url,bytes:url===ad.landing_page?Buffer.from(html):Buffer.concat([png,Buffer.from(url)]),mimeType:url===ad.landing_page?'text/html':'image/png',status:200,headers:{}}));
  const created=await createStage(productId,'store',{request_id:randomUUID()});await workerTick();const before=await getSession(created.id);
  const call=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='archive_store'",[created.id])).rows[0];
  const legacy={...call.result,archive_version:undefined,media_candidates:Array.from({length:9},(_,i)=>({url:`https://example.com/image-${i}.png`,alt:'',element:'img'})),missing_assets:['6 zasobów poza limitem pojedynczego pobrania; można pobrać archive_media.']};
  await baza().query('UPDATE app_calls SET result=$2 WHERE id=$1',[call.id,legacy]);await baza().query("UPDATE app_sessions SET status='partial',result=$2 WHERE id=$1",[created.id,{...before.result,missing_assets:legacy.missing_assets}]);
  // An earlier partial session must not poison the repaired result.
  const historical=await seedSession('store');await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[historical.id]);await seedCall(historical,'archive_store',{url:ad.landing_page},{snapshot_asset_id:call.result.snapshot_asset_id,missing_assets:['Old unrelated gap']});
  await resumeSession(created.id);await workerTick();const done=await getSession(created.id);
  expect(done.status).toBe('completed');expect(done.result.assets).toHaveLength(9);expect(done.result.missing_assets).toEqual([]);expect(done.result.missing_requirements).toEqual([]);expect(done.result.snapshot_asset_id).toBe(before.result.snapshot_asset_id);
  expect(source.mock.calls.filter(([url])=>url===ad.landing_page)).toHaveLength(1);expect(source).toHaveBeenCalledTimes(10);expect((await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='archive_store'",[created.id])).rows).toHaveLength(1);
 });
 it('backfills styled archived store preview idempotently and preserves source history',async()=>{
  const session=await seedSession('store');const image=await saveAsset(productId,session.id,{bytes:png,name:'product.png',mimeType:'image/png',kind:'source',sourceUrl:'https://example.com/product.png'});
  const snapshot=await saveAsset(productId,session.id,{bytes:'<html><head><link rel="stylesheet" href="/theme.css"><style>.card{color:blue}</style></head><body><form class="card"><h1>Product</h1></form><script>bad()</script></body></html>',name:'source.html',mimeType:'text/html',kind:'source',sourceUrl:ad.landing_page});
  const original={summary:'Historical result',offer:{price:12},snapshot_asset_id:snapshot.id,assets:[{asset_id:image.id}],missing_assets:['Historical gap']};await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[session.id,original]);await seedCall(session,'archive_store',{url:ad.landing_page},{snapshot_asset_id:snapshot.id,assets:[image]});
  const prior=await getSession(session.id);const css=vi.spyOn(network,'fetchPublic').mockResolvedValue({url:'https://example.com/theme.css',bytes:Buffer.from('@import "https://tracker.test/style.css";.card{display:grid;background:url(/product.png)}.pixel{background:url(https://tracker.test/pixel)}'),mimeType:'text/css',status:200,headers:{}});vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No model or paid provider');}));
  const first=await backfillStorePreview(productId);expect(first.sessions[0].changed).toBe(true);const done=await getSession(session.id);const {preview_asset_id,preview_url,...preserved}=done.result;expect(preserved).toEqual(original);expect(done.updated_at).toEqual(prior.updated_at);const preview=await getAsset(preview_asset_id,productId);const html=await readFile(preview.absolutePath,'utf8');expect(html).toContain('display:grid');expect(html).toContain(`/api/assets/${image.id}`);expect(html).toContain('class="card"');expect(html).not.toContain('tracker.test');expect(html).not.toContain('<script');expect(html.indexOf('display:grid')).toBeLessThan(html.indexOf('color:blue'));
  const second=await backfillStorePreview(productId);expect(second.sessions[0].changed).toBe(false);expect(second.sessions[0].preview_asset_id).toBe(preview_asset_id);expect(css).toHaveBeenCalledTimes(1);expect(fetch).not.toHaveBeenCalled();expect((await getSession(session.id)).result.assets).toEqual(original.assets);expect((await baza().query("SELECT * FROM app_calls WHERE session_id=$1",[session.id])).rows).toHaveLength(1);
 });
 it('new explicit source collection reuses paid results and links the original cost ledger',async()=>{
  let paid=0;vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);if(body.params.name==='search_ads'){paid++;return providerResponse([ad],.03);}return providerResponse(ad);}));
  const first=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();const second=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();expect(paid).toBe(4);expect((await getSession(first.id)).used_gethookd_units).toBe(12);expect((await getSession(second.id)).used_gethookd_units).toBe(0);const calls=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='search_brand_ads'",[second.id])).rows;expect(calls).toHaveLength(4);expect(calls.every(c=>c.cache_hit&&c.source_call_id&&Number(c.cost_usd)===0)).toBe(true);
 });
 it.each([0,.30])('keeps immutable source-search reserves and bills confirmed cost %s',async(cost)=>{
  let paid=0;const created=await createStage(productId,'ads',{request_id:randomUUID()});await baza().query('UPDATE app_sessions SET budget_gethookd_units=90 WHERE id=$1',[created.id]);vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{if(JSON.parse(init.body).params.name==='get_ad')return providerResponse(ad);paid++;return providerResponse([ad],cost);}));await workerTick();const session=await getSession(created.id);expect(paid).toBe(cost===0?4:2);expect(session.used_gethookd_units).toBe(cost===0?0:60);expect(session.reserved_gethookd_units).toBe(session.used_gethookd_units);const calls=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='search_brand_ads'",[created.id])).rows;expect(calls.every(c=>c.reserved_units===60&&c.used_units===Math.round(cost*100))).toBe(true);
 });
 it('stops before source-search reservation would exceed the 200-unit ceiling',async()=>{
  const pages:number[]=[];vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);if(body.params.name==='get_ad')return providerResponse(ad);pages.push(body.params.arguments.page);return providerResponse([{...ad,id:ad.id+pages.length,landing_page:'https://example.com/other'}],.60);}));const created=await createStage(productId,'ads',{request_id:randomUUID()});await baza().query('UPDATE app_sessions SET budget_gethookd_units=200 WHERE id=$1',[created.id]);await workerTick();const session=await getSession(created.id);expect(pages).toEqual([1,2,3]);expect(session.used_gethookd_units).toBe(180);expect(session.reserved_gethookd_units).toBe(180);expect(session.budget_gethookd_units).toBe(200);
 });
 it('uses fixed page size and known brand for all source-search requests',async()=>{
  const args:any[]=[];vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);if(body.params.name==='get_ad')return providerResponse(ad);args.push(body.params.arguments);return providerResponse([ad],.01);}));const created=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();expect(args.map(a=>[a.page,a.limit,a.brand_id,a.ads_per_brand_limit,a.collapse_variants])).toEqual([1,2,3,4].map(page=>[page,30,77,0,false]));
 });
 it('keeps the full source-search reserve when billing evidence is absent',async()=>{
  let paid=0;vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{if(JSON.parse(init.body).params.name==='get_ad')return providerResponse(ad);paid++;return Response.json({result:{content:[{type:'text',text:JSON.stringify({data:[ad]})}]}});}));const created=await createStage(productId,'ads',{request_id:randomUUID()});await workerTick();const session=await getSession(created.id);expect(session.status).toBe('interrupted');expect(session.reserved_gethookd_units).toBe(60);expect(session.used_gethookd_units).toBe(0);await expect(resumeSession(created.id)).rejects.toThrow('nie ponowimy');expect(paid).toBe(1);
 });
 it.each([true,false])('repairs saved keyed brand fields without generation and respects actual logo approval=%s',async(approved)=>{
  const s=await seedSession('brand');const logo=await saveAsset(productId,s.id,{bytes:png,name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
  const verdict={publication_ready:approved,publication_issues:approved?[]:['Nieczytelne logo.'],product_match:null};
  const review=await seedCall(s,'inspect_media',{asset_ids:[logo.id],target_asset_ids:[logo.id]},{observed:[{asset_id:logo.id,kind:'generated'}],assessment_asset_ids:[logo.id],result:verdict});
  await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[logo.id,JSON.stringify({visual_review:{call_id:review.id,...verdict}})]);
  const result={...common,name:'Lekko',logo_mark_asset_id:logo.id,logo_asset_id:logo.id,logo_review:{publication_ready:true},colors:{primary:'#164E52',accent:'#A8C3B0'},typography:{headings:{family:'Nunito Sans',weight:700},body:{family:'Nunito Sans',weight:400}},name_checks:{domain:{name:'lekko.example',availability:'unconfirmed'},registers:[{name:'UPRP',status:'manual_check_required'}]},missing_requirements:['Niekompletna tożsamość marki.','Brak name_checks.']};
  await baza().query("UPDATE app_sessions SET status='partial',result=$2 WHERE id=$1",[s.id,result]);vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Must not call a provider');}));
  const dry=await revalidateBrandResults(productId);expect(dry.sessions[0].status).toBe(approved?'completed':'partial');expect((await getSession(s.id)).result).toEqual(result);
  await revalidateBrandResults(productId,true);const updated=await getSession(s.id);expect(updated.result.colors).toHaveLength(2);expect(updated.result.name_checks).toHaveLength(2);expect(updated.result.logo_review.publication_ready).toBe(approved);expect(updated.status).toBe(approved?'completed':'partial');expect(updated.result.missing_requirements).not.toContain('Niekompletna tożsamość marki.');
  expect((await revalidateBrandResults(productId,true)).sessions[0].changed).toBe(false);const audit=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='brand_result_revalidation'",[s.id])).rows;expect(audit).toHaveLength(1);expect(audit[0].result.previous_result).toEqual(result);expect(globalThis.fetch).not.toHaveBeenCalled();expect((await baza().query('SELECT count(*)::int AS n FROM app_assets')).rows[0].n).toBe(1);
 });
 it('resume migrates only the current prompt and preserves old prompt and paid ledger',async()=>{
  const s=await seedSession('brand');await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[s.id]);await resumeSession(s.id);const resumed=await getSession(s.id);expect(resumed.prompt).toContain('gpt-6.1-sol');expect(resumed.input.prompt_history[0].prompt).toBe('test');expect(resumed.prompt).not.toBe(s.prompt);
 });
 it('old page sessions cannot resume after page creation was disabled',async()=>{
  const s=await seedSession('page');await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[s.id]);await expect(resumeSession(s.id)).rejects.toThrow('Tworzenie stron jest wyłączone');expect((await getSession(s.id)).status).toBe('interrupted');
 });
 it('supplier cannot complete from invented AliExpress link and exact_match assertion',async()=>{
  const s=await seedSession('supplier');const checked=await validateResult(s,{...common,suppliers:[{name:'Dostawca',url:'https://www.aliexpress.com/item/1005001234567890.html',product_id:'1005001234567890',sku_id:'12345678901234',exact_match:true,price:9,currency:'PLN'}]});expect(checked.status).toBe('partial');expect((checked.result.suppliers as any[])[0].exact_match).toBe(false);expect(checked.result.missing_requirements).toContain('Nie potwierdzono produktu o tym samym zastosowaniu z ceną i dostawą.');
 });
 it('supplier completes only with matching actual SKU, freight and observed source comparison',async()=>{
  const s=await seedSession('supplier');const source=await saveAsset(productId,s.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source',sourceUrl:'https://cdn.shopify.com/s/files/product.jpg'});const store=await seedSession('store');await seedCall(store,'archive_store',{url:ad.landing_page},{assets:[{id:source.id}]});const imageUrl='https://ae.example.com/sku.jpg';const offer=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('offer')]),name:'offer.png',mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
  await seedCall(s,'aliexpress_variants',{product_id:'1005001234567890'},{data:{variants:[{skuId:'12345678901234',offerSalePrice:'3.99',currency:'USD',imageUrl}]}});
  await seedCall(s,'aliexpress_shipping',{product_id:'1005001234567890',sku_id:'12345678901234'},{data:[{freightAmount:'1.50',freightCurrency:'USD',serviceName:'AliExpress Standard',estimatedDeliveryTime:'7-12'}]});
  await seedCall(s,'inspect_media',{asset_ids:[source.id,offer.id]},{observed:[{asset_id:source.id},{asset_id:offer.id}],result:{product_match:true}});
  const details=await saveAsset(productId,s.id,{bytes:'{}',name:'details.json',mimeType:'application/json',kind:'document'});
  await seedCall(s,'archive_aliexpress_product',{product_id:'1005001234567890',sku_id:'12345678901234'},{ready:true,product_id:'1005001234567890',sku_id:'12345678901234',details_asset_id:details.id,selected_image_asset_id:offer.id,assets:[offer],details:{title:'Actual supplier product'}});
  const checked=await validateResult(s,{...common,suppliers:[{url:'https://www.aliexpress.com/item/1005001234567890.html',product_id:'1005001234567890',sku_id:'12345678901234',exact_match:true}]});expect(checked.status).toBe('completed');expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005001234567890.html');const supplier=(checked.result.suppliers as any[])[0];expect(supplier.price+supplier.shipping_cost).toBeCloseTo(5.49);
  // Łączna cena jest w złotych, gdy kurs jest dostępny; bez kursu zostaje w walucie oferty.
  expect(supplier.total_price).toBeCloseTo(supplier.total_pln??5.49);
 });
 it.each([true,false,null])('supplier adopts a different actual product only with same-use evidence=%s',async(sameUse)=>{
  const s=await seedSession('supplier');const source=await saveAsset(productId,s.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source',sourceUrl:'https://example.com/product.png'});
  const imageUrl='https://ae.example.com/replacement.png';const offer=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('replacement')]),name:'replacement.png',mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
  const details=await saveAsset(productId,s.id,{bytes:'{}',name:'details.json',mimeType:'application/json',kind:'document'});
  const ids={product_id:'1005001234567890',sku_id:'12345678901234'};
  await seedCall(s,'aliexpress_variants',ids,{data:{variants:[{skuId:ids.sku_id,offerSalePrice:'3.99',currency:'USD',imageUrl}]}});
  await seedCall(s,'aliexpress_shipping',ids,{data:[{freightAmount:'1.50',freightCurrency:'USD',estimatedDeliveryTime:'7-12day'}]});
  await seedCall(s,'compare_source_media',{source_asset_id:source.id,candidate_asset_id:offer.id},{review_version:SOURCE_COMPARISON_VERSION,observed:[{asset_id:source.id},{asset_id:offer.id}],result:{product_match:false,same_use_case:sameUse}});
  await seedCall(s,'archive_aliexpress_product',ids,{...ids,ready:true,details_asset_id:details.id,selected_image_asset_id:offer.id,assets:[offer],details:{title:'Actual replacement'}});
  const checked=await validateResult(s,{...common,warnings:[],suppliers:[{...ids,url:`https://www.aliexpress.com/item/${ids.product_id}.html`,exact_match:false,same_use_case:true}]});
  expect(checked.status).toBe(sameUse===true?'completed':'partial');expect((checked.result.suppliers as any[])[0].exact_match).toBe(false);
  if(sameUse===true)expect(checked.result.selected_product).toMatchObject({...ids,mode:'same_use_replacement',original_is_different_product:true,selected_image_asset_id:offer.id});else expect(checked.result.selected_product).toBeNull();
 });
 it('supplier archives the actual SKU whole gallery description images and videos and reuses files',async()=>{
  const s=await seedSession('supplier'),ctx=toolContext(s,{id:randomUUID()});const ids={product_id:'1005001234567890',sku_id:'12345678901234'};
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({productId:ids.product_id,title:'Actual SKU',descriptionHtml:'<img src="https://cdn.test/detail.png">',properties:[{name:'Material',value:'Silicone'}],variants:[{skuId:ids.sku_id,imageUrl:'https://cdn.test/sku.png'}],imageUrls:['https://cdn.test/sku.png','https://cdn.test/gallery.png'],videoUrls:['https://cdn.test/clip.mp4']})));
  vi.spyOn(network,'fetchPublic').mockImplementation(async(url)=>({url:String(url),bytes:Buffer.concat([png,Buffer.from(String(url))]),mimeType:String(url).endsWith('mp4')?'video/mp4':'image/png',status:200,headers:{}}));
  const first=await archiveAliExpressProduct(ids,ctx);expect(first.ready).toBe(true);expect(first.assets).toHaveLength(4);expect(first.image_count).toBe(3);expect(first.video_count).toBe(1);expect(first.details.properties).toEqual([{name:'Material',value:'Silicone'}]);
  await archiveAliExpressProduct(ids,ctx);expect(network.fetchPublic).toHaveBeenCalledTimes(4);vi.unstubAllEnvs();
 });
 it('supplier requires newly discovered videos and includes separate downloads in the authoritative manifest without paid calls',async()=>{
  const s=await seedSession('supplier');const source=await saveAsset(productId,s.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source',sourceUrl:'https://example.com/product.png'});
  const imageUrl='https://cdn.test/sku.png',videoUrl='https://video.test/product.mp4';const offer=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('sku')]),name:'sku.png',mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
  const details=await saveAsset(productId,s.id,{bytes:'{}',name:'details.json',mimeType:'application/json',kind:'document'}),ids={product_id:'1005001234567890',sku_id:'12345678901234'};
  const variant={skuId:ids.sku_id,offerSalePrice:'3.99',currency:'USD',imageUrl};
  await seedCall(s,'aliexpress_variants',ids,{data:{variants:[variant]}});await seedCall(s,'aliexpress_shipping',ids,{data:[{freightAmount:'0',freightCurrency:'CNY',estimatedDeliveryTime:'7-12day'}]});
  await seedCall(s,'compare_source_media',{}, {observed:[{asset_id:source.id},{asset_id:offer.id}],result:{product_match:true}});
  await seedCall(s,'archive_aliexpress_product',ids,{...ids,ready:true,variant,details_asset_id:details.id,selected_image_asset_id:offer.id,assets:[offer],details:{productId:ids.product_id,title:'Actual SKU',imageUrls:[imageUrl],videoUrls:[]}});
  await seedCall(s,'aliexpress_product_details',ids,{data:{productId:ids.product_id,imageUrls:[imageUrl],videoUrls:[videoUrl]}});
  const original={...common,warnings:[],missing_requirements:['Magazyn niepotwierdzony.'],suppliers:[{...ids,url:`https://www.aliexpress.com/item/${ids.product_id}.html`,exact_match:true}]};
  const first=await validateResult(s,original);expect(first.status).toBe('partial');expect(first.result.selected_product).toBeNull();expect(String(first.result.missing_requirements)).toContain(videoUrl);
  const film=await saveAsset(productId,s.id,{bytes:'supplier movie',name:'actual.mp4',mimeType:'video/mp4',kind:'source',sourceUrl:videoUrl});
  await baza().query("UPDATE app_sessions SET status='partial',result=$2 WHERE id=$1",[s.id,original]);
  vi.stubGlobal('fetch',vi.fn(()=>{throw Error('No provider calls during revalidation');}));
  const checked=await revalidateSupplierSession(s.id);expect(checked.product_ready).toBe(true);expect(checked.status).toBe('completed');
  const result=(await getSession(s.id)).result;expect(result.selected_product.video_count).toBe(1);expect(result.selected_product.assets.map((a:any)=>a.id)).toContain(film.id);expect(result.missing_requirements).toEqual([]);expect(result.warnings.join(' ')).toContain('Magazyn niepotwierdzony');expect(fetch).not.toHaveBeenCalled();
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[s.id]);await expect(revalidateSupplierSession(s.id)).rejects.toThrow('trwającej sesji');
 });
 it('creatives cannot complete by repeating an audio or logo ID and omitting formats',async()=>{
  const s=await seedSession('creatives',{options:{adCount:2,formats:['9:16','1:1']}});const a=await saveAsset(productId,s.id,{bytes:'not-an-image',name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
  const checked=await validateResult(s,{...common,creatives:[{title:'A',asset_id:a.id,format:'9:16'},{title:'B',asset_id:a.id,format:'9:16'}]});expect(checked.status).toBe('partial');const reasons=(checked.result.missing_requirements as string[]).join(' ');expect(reasons).toContain('Ten sam plik');expect(reasons).toContain('1:1');expect(reasons).toContain('Logo');expect(reasons).toContain('poprawnego obrazu');
 });
 it('store propagates failed downloads even when the model omits its missing list',async()=>{
  const s=await seedSession('store');const html=await saveAsset(productId,s.id,{bytes:'<html>source</html>',name:'store.html',mimeType:'text/html',kind:'source'});const image=await saveAsset(productId,s.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source'});await seedCall(s,'archive_store',{}, {snapshot_asset_id:html.id,missing_assets:['https://example.com/missing.mp4: HTTP403']});const checked=await validateResult(s,{...common,sections:[{title:'Hero'}],offer:{},assets:[{asset_id:image.id}]});expect(checked.status).toBe('partial');expect((checked.result.missing_requirements as string[]).join(' ')).toContain('missing.mp4');
 });
 it('media cannot complete with missing plan coverage or an unpaired product_match=true',async()=>{
  const s=await seedSession('media',{previous:{store:{assets:[{asset_id:'00000000-0000-4000-8000-000000000099'}]}}});const src=await saveAsset(productId,s.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source'});const gen=await saveAsset(productId,s.id,{bytes:png,name:'own.png',mimeType:'image/png',kind:'generated',metadata:{reference_asset_ids:[src.id]}});
  await seedCall(s,'inspect_media',{asset_ids:[src.id,gen.id]},{observed:[{asset_id:gen.id}],result:{product_match:true}});const checked=await validateResult(s,{...common,items:[{asset_id:gen.id,source_asset_id:src.id}]});expect(checked.status).toBe('partial');const missing=(checked.result.missing_requirements as string[]).join(' ');expect(missing).toContain('Brakuje własnych odpowiedników 1 z 1');expect(missing).toContain('nie potwierdzono wierności');
 });
 it('publication guard reuses a real positive comparison from an earlier session and rejects metadata without paired evidence',async()=>{
  const media=await seedSession('media');const source=await saveAsset(productId,media.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source'});const generated=await saveAsset(productId,media.id,{bytes:png,name:'own.png',mimeType:'image/png',kind:'generated',metadata:{reference_asset_ids:[source.id]}});
  const approved={product_match:true,publication_ready:true,publication_issues:[]};const review=await seedCall(media,'inspect_media',{asset_ids:[source.id,generated.id]},{observed:[{asset_id:source.id},{asset_id:generated.id}],result:approved});
  await baza().query("UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1",[generated.id,JSON.stringify({visual_review:{...approved,call_id:review.id,session_id:media.id}})]);
  const page=await seedSession('page');const ctx=toolContext(page,{id:randomUUID()});const actual=await getAsset(generated.id,productId);await expect(assertReviewedProductAsset(actual,ctx)).resolves.toBeUndefined();
  await baza().query('UPDATE app_calls SET result=$2 WHERE id=$1',[review.id,{observed:[{asset_id:generated.id}],result:approved}]);await expect(assertReviewedProductAsset(actual,ctx)).rejects.toThrow('nie obejmuje źródłowego produktu');
  await baza().query("UPDATE app_calls SET status='uncertain' WHERE id=$1",[review.id]);await expect(assertReviewedProductAsset(actual,ctx)).rejects.toThrow('nie potwierdza obejrzenia');
 });
 it('upgrades an old geometry-only review with one actual inspection, preserving the generated file and new publication metadata',async()=>{
  const old=await seedSession('media');await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[old.id]);const file=join(assetDir,'review-fixture.png');await promisify(execFile)('ffmpeg',['-y','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',file]);const bytes=await readFile(file);
  const source=await saveAsset(productId,old.id,{bytes,name:'source.png',mimeType:'image/png',kind:'source'});const generated=await saveAsset(productId,old.id,{bytes,name:'existing.png',mimeType:'image/png',kind:'generated',metadata:{reference_asset_ids:[source.id]}});
  const args={asset_ids:[source.id,generated.id],question:'Porównaj rzeczywisty produkt oraz gotowość kreacji do publikacji.'};const fingerprint=createHash('sha256').update(JSON.stringify({args,phase:''})).digest('hex');
  const oldResult={observed:[{asset_id:source.id},{asset_id:generated.id}],result:{product_match:true},cost_usd:.01};await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,finished_at) VALUES($1,'inspect_media',$2,$3,true,'complete',$4,now())",[old.id,fingerprint,args,oldResult]);
  const current=await seedSession('media',{previous:{brand:{name:'Słoikuś'},store:{assets:[{asset_id:source.id}]}}});let decisions=0,inspections=0;vi.stubEnv('FLEET_VISION_ENABLED','true');
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{expect(String(url)).toContain('fleet.test');const body=JSON.parse(init.body);if(body.images){inspections++;return queryResponse({observations:['Ten sam produkt i poprawne napisy.'],product_match:true,publication_ready:true,publication_issues:[],discrepancies:[],presentation:'Gotowy w ocenionym zakresie.',limitations:[]});}decisions++;return modelResponse(decisions===1?decision('inspect_media',args):decision('finish',{}, {...common,items:[{asset_id:generated.id,source_asset_id:source.id}]}));}));
  try{await workerTick();expect((await getSession(current.id)).status).toBe('completed');expect(inspections).toBe(1);expect(decisions).toBe(2);const saved=await getAsset(generated.id,productId);expect(saved.metadata.visual_review).toMatchObject({product_match:true,publication_ready:true,publication_issues:[],review_version:mediaTools.VISUAL_REVIEW_VERSION,session_id:current.id});expect((await baza().query("SELECT count(*)::int AS n FROM app_assets WHERE kind='generated'")).rows[0].n).toBe(1);const call=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='inspect_media'",[current.id])).rows[0];expect(call.cache_hit).toBe(false);expect(call.arguments.review_version).toBe(mediaTools.VISUAL_REVIEW_VERSION);await expect(assertReviewedProductAsset(saved,toolContext(current,{id:randomUUID()}))).resolves.toBeUndefined();}finally{vi.unstubAllEnvs();}
 });
 it('rejects video composition from bad geometry before creating a paid reservation or calling its provider',async()=>{
  const session=await seedSession('media');const bad=await saveAsset(productId,session.id,{bytes:png,name:'wrong-product.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'product',visual_review:{product_match:false}}});
  let models=0;vi.stubGlobal('fetch',vi.fn(async(url:any)=>{expect(String(url)).toContain('fleet.test');models++;return modelResponse(models===1?decision('compose_video',{name:'film',aspect_ratio:'9:16',scenes:[{asset_id:bad.id,duration:3}]}):decision('finish',{}, {...common,items:[{asset_id:bad.id}]}));}));
  await workerTick();const done=await getSession(session.id);expect(done.status).toBe('partial');expect(Number(done.reserved_usd)).toBe(0);expect(Number(done.generation_usd)).toBe(0);expect(await unknownProviderCost(session.id)).toBe(0);expect(models).toBe(2);
  expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='compose_video'",[session.id])).rows[0].n).toBe(0);const controller=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='controller'",[session.id])).rows[0];expect(controller.result.error).toContain('odrzuciła zgodność');
 });
 it('edits a rejected generated image through the agent tool with zero editor cost and a new SHA, without inheriting approval',async()=>{
  const session=await seedSession('media');const file=join(assetDir,'crop-fixture.png');await promisify(execFile)('ffmpeg',['-y','-v','error','-f','lavfi','-i','testsrc=size=400x480:rate=1','-frames:v','1',file]);const bytes=await readFile(file);const source=await saveAsset(productId,session.id,{bytes,name:'source.png',mimeType:'image/png',kind:'source'});const parent=await saveAsset(productId,session.id,{bytes,name:'own.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'product',reference_asset_ids:[source.id],visual_review:{product_match:true,publication_ready:false,publication_issues:['Błędny nagłówek']}}});let models=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>{expect(String(url)).toContain('fleet.test');models++;if(models===1)return modelResponse(decision('edit_image',{image_asset_id:parent.id,name:'Poprawiony kadr',x:0,y:100,width:320,height:320}));const call=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='edit_image'",[session.id])).rows[0];return modelResponse(decision('finish',{}, {...common,items:[{asset_id:call.result.assets[0].id,source_asset_id:source.id}]}));}));
  await workerTick();const done=await getSession(session.id);expect(done.status).toBe('partial');expect(Number(done.reserved_usd)).toBe(0);expect(Number(done.generation_usd)).toBe(0);expect(await unknownProviderCost(session.id)).toBe(0);expect(models).toBe(2);
  const call=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='edit_image'",[session.id])).rows[0];expect(call.status).toBe('complete');expect(call.paid).toBe(false);expect(Number(call.reserved_usd)).toBe(0);expect(Number(call.cost_usd)).toBe(0);const edited=(await baza().query('SELECT * FROM app_assets WHERE id=$1',[call.result.assets[0].id])).rows[0];const original=(await baza().query('SELECT sha256 FROM app_assets WHERE id=$1',[parent.id])).rows[0];expect(edited.sha256).toMatch(/^[a-f0-9]{64}$/);expect(edited.sha256).not.toBe(original.sha256);expect(edited.metadata).toMatchObject({image_asset_id:parent.id,width:320,height:320,needs_product_review:true,rights:'original_derived'});expect(edited.metadata.visual_review).toBeUndefined();
 });
 it('rejecting an inspected child preserves its approved generated reference and keeps the verdict visible despite huge usage metadata',async()=>{
  const s=await seedSession('media');const file=join(assetDir,'scope-fixture.png');await promisify(execFile)('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',file]);const bytes=await readFile(file);const source=await saveAsset(productId,s.id,{bytes,name:'source.png',mimeType:'image/png',kind:'source'});const parent=await saveAsset(productId,s.id,{bytes,name:'parent.png',mimeType:'image/png',kind:'generated',metadata:{reference_asset_ids:[source.id]}});const previousReview=await seedCall(s,'inspect_media',{asset_ids:[source.id,parent.id]},{assessment_asset_ids:[parent.id],observed:[{asset_id:source.id},{asset_id:parent.id}],result:{product_match:true,publication_ready:true,publication_issues:[]}});const approved={product_match:true,publication_ready:true,publication_issues:[],call_id:previousReview.id};await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[parent.id,JSON.stringify({visual_review:approved})]);const child=await saveAsset(productId,s.id,{bytes:Buffer.concat([bytes,Buffer.from('child')]),name:'child.png',mimeType:'image/png',kind:'generated',metadata:{image_asset_id:parent.id}});vi.stubEnv('FLEET_VISION_ENABLED','true');let models=0;
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{const body=JSON.parse(init.body);if(body.images){expect(body.prompt).toContain(`CELE OCENY: ["${child.id}"]`);return queryResponse({observations:['Oceniono potomka.'],product_match:true,publication_ready:false,publication_issues:['Dziecko zasłania opis wariantów.'],discrepancies:[],presentation:'Poprawny parent jest tylko referencją.',limitations:[]},{usage:{attribution:'huge-usage-marker'.repeat(10000)}});}models++;if(models===1)return modelResponse(decision('inspect_media',{asset_ids:[source.id,parent.id,child.id],question:'Oceń nowy kadr, rodzic tylko jako referencja.'}));expect(body.prompt).toContain('Dziecko zasłania opis wariantów.');expect(body.prompt).not.toContain('huge-usage-marker');return modelResponse(decision('finish',{}, {...common,items:[{asset_id:child.id,source_asset_id:source.id}]}));}));
  try{await workerTick();expect((await getSession(s.id)).status).toBe('partial');expect((await getAsset(parent.id,productId)).metadata.visual_review).toEqual(approved);expect((await getAsset(child.id,productId)).metadata.visual_review.publication_ready).toBe(false);expect((await getAsset(source.id,productId)).metadata.visual_review).toBeUndefined();await expect(assertReviewedProductAsset(await getAsset(parent.id,productId),toolContext(s,{id:randomUUID()}))).resolves.toBeUndefined();const call=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='inspect_media' ORDER BY created_at DESC LIMIT 1",[s.id])).rows[0];expect(call.result.assessment_asset_ids).toEqual([child.id]);expect(call.result.usage.attribution).toContain('huge-usage-marker');}finally{vi.unstubAllEnvs();}
 });
 it('ad visual status is based on actually observed frames, not requested IDs',async()=>{
  const s=await seedSession('ads');const a=await saveAsset(productId,s.id,{bytes:png,name:'ad.png',mimeType:'image/png',kind:'source'});await seedCall(s,'get_ad',{ad_id:ad.id},{data:ad});await seedCall(s,'inspect_media',{asset_ids:[a.id]},{observed:[{asset_id:randomUUID()}],result:{product_match:null}});const checked=await validateResult(s,{...common,ads:[{id:ad.id,media_asset_ids:[a.id],visual_analysis:'viewed'}]});expect((checked.result.ads as any[])[0].visual_analysis).toBe('not_viewed');
 });
 it('resumes the same discovery session from paid evidence without another search or budget reset',async()=>{
  const created=await createSession(randomUUID(),8,'');const id=created.session.id;
  await baza().query("UPDATE ai_product_search_sessions SET budget_units=200,settings=jsonb_set(settings,'{budgetCredits}','2'),prompt='Historical search with a two-credit budget' WHERE id=$1",[id]);
  const firstDecision={action:'search_ads',arguments_json:JSON.stringify({query:'jar opener',limit:3}),reason:'Sprawdź produkt',candidates:[],rejected:[]};
  const {searchArguments,reserveUnits}=await import('./search/policy');const args=searchArguments(JSON.parse(firstDecision.arguments_json));
  const call=await reserveCall(id,'search_ads',args,reserveUnits(args),'',created.session.settings.run_token);await completeCall(id,call.id,{data:[ad],used_credits:.03,remaining_credits:5});
  await baza().query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'agent_step','step-1','{}','complete',$2,now())",[id,{decision:firstDecision,mustFinish:false,run:'original-run'}]);
  await baza().query("UPDATE ai_product_search_sessions SET status='interrupted',step=1,finished_at=now() WHERE id=$1",[id]);
  let paid=0,models=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{const body=JSON.parse(init.body);if(String(url).includes('fleet.test')){models++;return modelResponse({action:'finish',arguments_json:'{}',reason:'Koniec próby',candidates:[],rejected:[]});}if(body.params.name==='search_ads'){paid++;throw Error('paid replay');}if(body.params.name==='get_user_profile')return Response.json({result:{content:[{type:'text',text:JSON.stringify({used_credits:0,remaining_credits:2.5})}]}});return providerResponse(body.params.name==='list_niches'?[]:ad);}));
  const resumed=await resumeSearch(id);expect(resumed.session.settings.run_token).not.toBe(created.session.settings.run_token);expect(resumed.session.reserved_units).toBe(reserveUnits(args));
  await searchContext.run({sessionId:id,runToken:resumed.session.settings.run_token},()=>runSearch(id));
  const actual=(await baza().query('SELECT * FROM ai_product_search_sessions WHERE id=$1',[id])).rows[0];expect(actual.status).toBe('partial');expect(actual.budget_units).toBe(200);expect(actual.used_units).toBe(3);expect(paid).toBe(0);expect(models).toBeGreaterThan(0);expect(actual.reserved_units).toBe(reserveUnits(args));
 });
 it('blocks discovery resume for an uncertain paid request and blocks stale model workers',async()=>{
  const created=await createSession(randomUUID(),8,'');const id=created.session.id;await reserveCall(id,'search_ads',{query:'jar opener'},3,'',created.session.settings.run_token);await baza().query("UPDATE ai_product_search_sessions SET status='interrupted',finished_at=now() WHERE id=$1",[id]);
  await expect(resumeSearch(id)).rejects.toThrow('nieznany');
  vi.stubGlobal('fetch',vi.fn());await expect(searchContext.run({sessionId:id,runToken:'old-token'},()=>pytanie({prompt:'test'}))).rejects.toThrow('zatrzymano');expect(fetch).not.toHaveBeenCalled();
 });

 it('new stage version cannot bypass an uncertain paid operation from its previous session',async()=>{
  const s=await seedSession('ads');await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[s.id]);await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status) VALUES($1,'search_brand_ads','uncertain-paid','{}',true,'uncertain')",[s.id]);
  await expect(createStage(productId,'ads',{request_id:randomUUID()})).rejects.toThrow('nierozliczoną');expect((await baza().query('SELECT count(*)::int AS n FROM app_sessions')).rows[0].n).toBe(1);
 });
 it('model timeout requires explicit acknowledgement and preserves old cost, step and cached evidence',async()=>{
  const s=await seedSession('brand');await baza().query("UPDATE app_sessions SET status='interrupted',step=3,reserved_usd=2,used_gethookd_units=3,reserved_gethookd_units=6 WHERE id=$1",[s.id]);
  await seedCall(s,'get_ad',{ad_id:ad.id},{data:ad,used_credits:0});
  const oldCall=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error,reserved_usd) VALUES($1,'agent_step','timed-out','{}',true,'uncertain','The operation was aborted due to timeout',0.25) RETURNING *",[s.id])).rows[0];
  await expect(resumeSession(s.id)).rejects.toThrow('nie ponowimy');
  const detail=await handler(new Request(`http://test/api/sessions/${s.id}`));const visible=await detail!.json();expect(visible.session.can_resume).toBe(false);expect(visible.session.can_continue_after_model_timeout).toBe(true);
  await resumeSession(s.id,{acknowledge_model_timeout:true});const queued=await getSession(s.id);expect(queued.status).toBe('queued');expect(queued.step).toBe(3);expect(Number(queued.reserved_usd)).toBe(2);expect(queued.used_gethookd_units).toBe(3);expect(queued.reserved_gethookd_units).toBe(6);expect(queued.unknown_cost).toBe(true);
  const abandoned=(await baza().query('SELECT * FROM app_calls WHERE id=$1',[oldCall.id])).rows[0];expect(abandoned.status).toBe('abandoned');expect(abandoned.cost_usd).toBeNull();expect(Number(abandoned.reserved_usd)).toBe(.25);expect(abandoned.provider_checkpoint.reason).toBe('explicit continuation after model timeout');expect(abandoned.provider_checkpoint.model_response_missing_acknowledged_at).toBeTruthy();
  let calls=0;vi.stubGlobal('fetch',vi.fn(async(url:any)=>{calls++;expect(String(url)).toContain('fleet.test');return modelResponse(decision('finish',{},finalResult));}));await workerTick();const done=await getSession(s.id);expect(done.status).toBe('partial');expect(done.step).toBe(4);expect(done.used_gethookd_units).toBe(3);expect(Number(done.reserved_usd)).toBe(2);expect(done.unknown_cost).toBe(true);expect(calls).toBe(1);
 });
 it.each(['search_brand_ads','generate_image','generate_video'])('model-only acknowledgement cannot bypass uncertain %s',async(tool)=>{
  const s=await seedSession('ads');await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[s.id]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error) VALUES($1,'agent_step','model-timeout','{}',true,'uncertain','timeout')",[s.id]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error,provider_checkpoint) VALUES($1,$2,'other-timeout','{}',true,'uncertain','timeout',$3)",[s.id,tool,tool==='generate_video'?{operation_id:'models/veo/operations/known-id'}:{}]);
  await expect(resumeSession(s.id,{acknowledge_model_timeout:true})).rejects.toThrow('Inne nierozliczone operacje');const ledger=await baza().query('SELECT status FROM app_calls WHERE session_id=$1',[s.id]);expect(ledger.rows.every(c=>c.status==='uncertain')).toBe(true);expect((await getSession(s.id)).status).toBe('interrupted');
 });
 it.each([
  {status:'uncertain',error:'Connection lost'},
  {status:'reserved',error:'timeout'},
 ])('does not allow generic model uncertainty or a still reserved model call: $status/$error',async(call)=>{
  const s=await seedSession('ads');await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[s.id]);await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error) VALUES($1,'agent_step','model','{}',true,$2,$3)",[s.id,call.status,call.error]);await expect(resumeSession(s.id,{acknowledge_model_timeout:true})).rejects.toThrow('wyłącznie utraconej odpowiedzi modelu');
 });
 it('model-timeout capability respects terminal state and remaining budget',()=>{
  const call={tool:'agent_step',paid:true,status:'uncertain',error:'The operation was aborted due to timeout'};
  const s={status:'interrupted',reserved_usd:2,budget_usd:12,step:3,max_steps:16};expect(modelTimeoutContinuationInfo(s,[call]).can_continue_after_model_timeout).toBe(true);
  expect(modelTimeoutContinuationInfo({...s,status:'cancelled'},[call]).can_continue_after_model_timeout).toBe(false);expect(modelTimeoutContinuationInfo({...s,reserved_usd:12},[call]).can_continue_after_model_timeout).toBe(false);expect(modelTimeoutContinuationInfo({...s,step:16},[call]).can_continue_after_model_timeout).toBe(false);
 });

 it.each([1,2])('resumes the identical missing logo assessment after %s failures and completes the brand without another image generation',async(failures)=>{
  const s=await seedSession('brand');
  const logo=await saveAsset(productId,s.id,{bytes:png,name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
  const source=await saveAsset(productId,s.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source'});
  const args={asset_ids:[logo.id,source.id],target_asset_ids:[logo.id],question:'Sprawdź pisownię logo Kotlino i gotowość do publikacji.'};
  const result={...common,name:'Kotlino',logo_mark_asset_id:logo.id,logo_asset_id:logo.id,colors:[{role:'primary',hex:'#214E45'}],typography:{headings:{family:'Manrope',weight:600},body:{family:'Manrope',weight:400}},name_checks:[{source:'Publiczne źródła',url:'https://example.com',status:'unconfirmed',details:'Dostępność prawna niepotwierdzona.'}]};
  let assessments=0,models=0;
  vi.spyOn(mediaTools,'executeMediaTool').mockImplementation(async(name)=>{
   expect(name).toBe('inspect_media');assessments++;
   if(assessments<=failures)throw Error('Ocena wizualna floty HTTP 502: overloaded. Wynik płatnej operacji niepewny.');
   return {observed:[{asset_id:logo.id},{asset_id:source.id}],assessment_asset_ids:[logo.id],review_version:mediaTools.VISUAL_REVIEW_VERSION,visual_analysis:'images_and_sampled_frames',result:{product_match:true,publication_ready:true,publication_issues:[]},cost_usd:.02};
  });
  vi.stubGlobal('fetch',vi.fn(async()=>{models++;return modelResponse(models===1?decision('inspect_media',args):decision('finish',{},result));}));
  await workerTick();const interrupted=await getSession(s.id);expect(interrupted.status).toBe('interrupted');
  const old=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='inspect_media'",[s.id])).rows[0];
  expect(old.status).toBe('uncertain');await expect(resumeSession(s.id)).rejects.toThrow('nie ponowimy');
  await expect(resumeSession(s.id,{acknowledge_missing_response:true,confirmed_call_ids:[randomUUID()]})).rejects.toThrow('Stan poprzedniej próby');
  expect((await getSession(s.id)).status).toBe('interrupted');
  const apiDetail=await (await handler(new Request(`http://test/api/sessions/${s.id}`)))!.json();
  expect(apiDetail.session.can_continue_after_missing_response).toBe(true);expect(apiDetail.session.missing_response_call_ids).toEqual([old.id]);
  await resumeSession(s.id,{acknowledge_missing_response:true,confirmed_call_ids:[old.id]});
  await resumeSession(s.id,{acknowledge_missing_response:true,confirmed_call_ids:[old.id]});
  await workerTick();
  if(failures===2){
   expect((await getSession(s.id)).status).toBe('interrupted');
   const again=(await baza().query("SELECT id FROM app_calls WHERE session_id=$1 AND status='uncertain'",[s.id])).rows;
   expect(again).toHaveLength(1);expect(again[0].id).not.toBe(old.id);
   await resumeSession(s.id,{acknowledge_missing_response:true,confirmed_call_ids:[again[0].id]});await workerTick();
  }
  const done=await getSession(s.id);expect(done.status).toBe('completed');expect(done.result.logo_asset_id).toBe(logo.id);expect(done.unknown_cost).toBe(true);
  const reviews=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='inspect_media' ORDER BY created_at",[s.id])).rows;
  expect(reviews).toHaveLength(failures+1);expect(reviews[0].id).toBe(old.id);expect(reviews[0].status).toBe('abandoned');expect(reviews[0].error).toBe(old.error);expect(reviews[0].cost_usd).toBeNull();expect(Number(reviews[0].reserved_usd)).toBe(0);
  expect(reviews.at(-1).status).toBe('complete');expect(reviews[1].fingerprint).not.toBe(old.fingerprint);expect(reviews[1].provider_checkpoint.retry_of_call_id).toBe(old.id);expect(assessments).toBe(failures+1);
  expect((await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[s.id])).rows).toHaveLength(0);
  expect((await getAsset(logo.id,productId)).metadata.visual_review.publication_ready).toBe(true);expect(Number(done.reserved_usd)).toBe(0);expect(models).toBe(2);
 });
 it('starts an explicit new generation with the identical image prompt instead of copying the completed paid image',async()=>{
  await seedSupplier();const research=await seedSession('research');await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[research.id,{...common,key_facts:{audience:'Właściciele kotów'}}]);
  const store=await seedSession('store');await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[store.id,{...common,assets:[]}]);
  vi.spyOn(mediaTools,'preflightMediaProductAssets').mockResolvedValue(undefined);
  let generated=0,logo:any,models=0;
  const imageArgs={prompt:'Minimalistyczne oryginalne logo marki Kotlino.',name:'kotlino-logo',purpose:'logo',aspect_ratio:'1:1'};
  vi.spyOn(mediaTools,'executeMediaTool').mockImplementation(async(name,_args,ctx)=>{
   if(name==='generate_image'){generated++;logo=await ctx.saveAsset({bytes:Buffer.concat([png,Buffer.from(String(generated))]),name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});return {assets:[logo],cost_usd:null};}
   expect(name).toBe('inspect_media');return {observed:[{asset_id:logo.id}],assessment_asset_ids:[logo.id],result:{publication_ready:true,publication_issues:[]},cost_usd:.02};
  });
  vi.stubGlobal('fetch',vi.fn(async()=>modelResponse({name:'Kotlino',palette:{primary:'#214E45',secondary:'#445566',accent:'#EEAA33',bg:'#FFFFFF',text:'#112233',light:'#EEEEEE',dark:'#111111'},logo_types:['minimalistyczny'],logo_idea:'Kot'})));
  const first=await createStage(productId,'brand',{request_id:randomUUID()});await workerTick();await vi.waitFor(async()=>expect((await getSession(first.id)).status).toBe('completed'));const original=await getSession(first.id);expect(original.status).toBe('completed');const oldLogo=original.result.logo_asset_id;
  const request={request_id:randomUUID(),new_version:true};const second=await createStage(productId,'brand',request);expect(await createStage(productId,'brand',request)).toEqual({id:second.id,created:false});await workerTick();await vi.waitFor(async()=>expect((await getSession(second.id)).status).toBe('completed'));
  const fresh=await getSession(second.id);expect(fresh.status).toBe('completed');expect(fresh.result.logo_asset_id).not.toBe(oldLogo);expect(generated).toBe(6);expect((await getAsset(oldLogo,productId)).id).toBe(oldLogo);
  const calls=(await baza().query("SELECT * FROM app_calls WHERE tool='generate_image' ORDER BY created_at")).rows;expect(calls).toHaveLength(6);expect(calls.every(c=>!c.cache_hit&&c.paid)).toBe(true);const before=calls.find(c=>c.session_id===first.id)!;const after=calls.find(c=>c.session_id===second.id&&c.arguments.name===before.arguments.name)!;expect(after.fingerprint).not.toBe(before.fingerprint);expect(after.arguments).toEqual(before.arguments);
 });
 it('atomically abandons only the acknowledged missing assessment before queuing a new version',async()=>{
  await seedSupplier();const research=await seedSession('research');await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[research.id,common]);
  const store=await seedSession('store');await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[store.id,common]);
  const old=await seedSession('brand');await baza().query("UPDATE app_sessions SET status='interrupted',reserved_usd=2 WHERE id=$1",[old.id]);
  const call=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,error,reserved_usd) VALUES($1,'inspect_media','lost','{}',true,'uncertain','HTTP 502 overload',1) RETURNING *",[old.id])).rows[0];
  await expect(createStage(productId,'brand',{request_id:randomUUID(),new_version:true})).rejects.toThrow('nierozliczoną');
  const request={request_id:randomUUID(),new_version:true,recovery_session_id:old.id,acknowledge_missing_response:true,confirmed_call_ids:[call.id]};
  const created=await createStage(productId,'brand',request);expect(created.created).toBe(true);expect(await createStage(productId,'brand',request)).toEqual({id:created.id,created:false});
  const saved=(await baza().query('SELECT * FROM app_calls WHERE id=$1',[call.id])).rows[0];expect(saved.status).toBe('abandoned');expect(saved.cost_usd).toBeNull();expect(saved.error).toBe(call.error);expect(Number(saved.reserved_usd)).toBe(1);expect(saved.provider_checkpoint.continuation_action).toBe('new_version');
  expect((await getSession(old.id)).unknown_cost).toBe(true);expect(Number((await getSession(old.id)).reserved_usd)).toBe(2);expect((await getSession(created.id)).input.options.new_version).toBe(true);
 });

 it.each(['invalid-output','nested-json'])('repairs %s without mistaking a planner error for a failed tool',async(mode)=>{
  const session=await seedSession('supplier');let models=0,lookups=0;
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://ali.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   if(String(url).includes('fleet.test')){
    models++;const prompt=JSON.parse(init.body).prompt;
    if(models===1)return mode==='invalid-output'?Response.json({query_id:'q-invalid',state:'failed',text:'{"action":',data:null,error:{code:'invalid_output',message:'Model output is not valid JSON',retryable:true},usage:{output_tokens:7}}):modelResponse({...decision('aliexpress_variants'),arguments_json:'{"product_id":'});
    if(models===2){expect(prompt).toContain('to NIE oznacza błędu wykonania narzędzia');expect(prompt).not.toContain('Nie ponawiaj narzędzi.');return modelResponse(decision('aliexpress_variants',{product_id:'1005001234567890'}));}
    return modelResponse(decision('finish',{}, {...common,suppliers:[]}));
   }
   lookups++;return Response.json({variants:[]});
  }));
  try{
   // Zakończenie bez dostawcy kontroler dwa razy odsyła z listą braków (supplierPushback), potem przyjmuje wynik częściowy.
   await workerTick();expect(models).toBe(5);expect(lookups).toBe(1);expect((await getSession(session.id)).status).toBe('partial');
   const calls=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1 ORDER BY created_at',[session.id])).rows;
   expect(calls.find(c=>c.tool==='aliexpress_variants').status).toBe('complete');
   expect(calls.filter(c=>c.tool==='validation'&&String(c.fingerprint).startsWith('supplier-pushback-'))).toHaveLength(2);
   if(mode==='invalid-output'){expect(calls[0].result).toMatchObject({przebieg:'q-invalid',odpowiedz:'{"action":'});expect(calls[0].cost_usd).toBeNull();expect((await getSession(session.id)).unknown_cost).toBe(true);}else expect(await unknownProviderCost(session.id)).toBe(0);
  }finally{vi.unstubAllEnvs();}
 });
 it('resume refreshes saved prerequisites, groups product images and preserves every old file and paid call',async()=>{
  const store=await seedSession('store');const base='https://example.com/cdn/shop/files/product.jpg?v=1';
  const small=await saveAsset(productId,store.id,{bytes:Buffer.from('small'),name:'small.jpg',mimeType:'image/jpeg',kind:'source',sourceUrl:base+'&width=200'});
  const large=await saveAsset(productId,store.id,{bytes:Buffer.from('large'),name:'large.jpg',mimeType:'image/jpeg',kind:'source',sourceUrl:base+'&width=1900'});
  const icon=await saveAsset(productId,store.id,{bytes:Buffer.from('icon'),name:'instagram-icon.png',mimeType:'image/png',kind:'source',sourceUrl:'https://example.com/cdn/shop/files/instagram-icon.png'});
  const snapshot=await saveAsset(productId,store.id,{bytes:`<main><img src="${base}&width=200" srcset="${base}&width=1900 1900w"><img src="${icon.source_url}"></main>`,name:'store.html',mimeType:'text/html',kind:'source',sourceUrl:ad.landing_page});
  await baza().query('UPDATE app_sessions SET status=\'completed\',result=$2 WHERE id=$1',[store.id,{...common,url:ad.landing_page,snapshot_asset_id:snapshot.id,assets:[small,small,large,icon].map(a=>({asset_id:a.id}))}]);
  const brand=await seedSession('brand');await baza().query('UPDATE app_sessions SET status=\'completed\',result=$2 WHERE id=$1',[brand.id,{...common,name:'Aktualna marka'}]);
  const creatives=await seedSession('creatives',{previous:{brand:{name:'Stary wynik'},store:{assets:[{asset_id:icon.id}]}},options:{new_version:false}});
  const paid=await seedCall(creatives,'generate_image',{}, {assets:[]});await baza().query('UPDATE app_sessions SET status=\'partial\',step=3,reserved_usd=2 WHERE id=$1',[creatives.id]);
  await resumeSession(creatives.id);const resumed=await getSession(creatives.id);
  expect(resumed.input.previous.brand.name).toBe('Aktualna marka');expect(resumed.input.previous.store.assets.map((a:any)=>a.asset_id)).toEqual([large.id]);expect(resumed.input.previous.store.assets[0].source_asset_ids).toEqual([small.id,large.id]);
  expect(resumed.step).toBe(3);expect(Number(resumed.reserved_usd)).toBe(2);expect(resumed.input.options.new_version).toBe(false);
  expect((await baza().query('SELECT * FROM app_calls WHERE id=$1',[paid.id])).rows[0].status).toBe('complete');expect((await baza().query('SELECT count(*)::int AS n FROM app_assets')).rows[0].n).toBe(4);
 });
 it('refuses to resume a historical media session after the stage was retired',async()=>{
  const media=await seedSession('media');await baza().query('UPDATE app_sessions SET status=\'partial\' WHERE id=$1',[media.id]);
  await expect(resumeSession(media.id)).rejects.toThrow('wycofany');expect((await getSession(media.id)).status).toBe('partial');
 });
 it('does not offer a resume that must immediately fail because the step or cost limit is exhausted',async()=>{
  // Dostawca dostaje przy „Wznów” dodatkowe kroki, ale najwyżej do 60 — potem limit jest twardy.
  const session=await seedSession('supplier');await baza().query('UPDATE app_sessions SET status=\'partial\',step=60,max_steps=60 WHERE id=$1',[session.id]);
  const response=await handler(new Request(`http://test/api/sessions/${session.id}`));expect((await response!.json()).session.can_resume).toBe(false);
  await expect(resumeSession(session.id)).rejects.toThrow('limit');
 });

 it('derives a square competitor ad format from its archived pixels instead of the vertical default',async()=>{
  const session=await seedSession('ads');const file=join(assetDir,'square-ad.png');await promisify(execFile)('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',file]);
  const source=await saveAsset(productId,session.id,{bytes:await readFile(file),name:'square-ad.png',mimeType:'image/png',kind:'source'});await seedCall(session,'get_ad',{ad_id:ad.id},{data:ad});
  const checked=await validateResult(session,{...common,source_mode:'download_v1',ads:[{id:ad.id,format:'9:16',media_asset_ids:[source.id,source.id]}]});
  expect(checked.status).toBe('completed');expect((checked.result.ads as any[])[0]).toMatchObject({format:'1:1',media_width:64,media_height:64,media_asset_ids:[source.id]});
 });
 // Pliki 1125×1332 i 1004×1352 kończyły etap „nie potwierdzono proporcji”.
 it.each([[1125,1332,'4:5',true],[1004,1352,'4:5',true],[1122,1402,'4:5',false],[1200,628,'16:9',true]])('maps a %ix%i competitor ad to the nearest supported format %s',async(w,h,format,fitted)=>{
  const session=await seedSession('ads');const file=join(assetDir,`ad-${w}x${h}.png`);
  // Nieparzysty wymiar wycinamy z parzystego płótna w RGB: część wersji ffmpeg zaokrągla rozmiar źródła `color` do parzystego.
  await promisify(execFile)('ffmpeg',['-y','-v','error','-f','lavfi','-i',`color=c=white:s=${w+w%2}x${h+h%2}`,'-vf',`format=rgb24,crop=${w}:${h}:0:0`,'-frames:v','1',file]);
  const source=await saveAsset(productId,session.id,{bytes:await readFile(file),name:'ad.png',mimeType:'image/png',kind:'source'});await seedCall(session,'get_ad',{ad_id:ad.id},{data:ad});
  const checked=await validateResult(session,{...common,source_mode:'download_v1',ads:[{id:ad.id,format:'9:16',media_asset_ids:[source.id]}]});
  expect(checked.status).toBe('completed');expect((checked.result.ads as any[])[0]).toMatchObject({format,format_fitted:fitted,media_width:w,media_height:h});
 });
 it('keeps only an extreme banner partial, with its real size in the message',async()=>{
  const session=await seedSession('ads');const file=join(assetDir,'banner.png');await promisify(execFile)('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=white:s=900x300','-frames:v','1',file]);
  const source=await saveAsset(productId,session.id,{bytes:await readFile(file),name:'banner.png',mimeType:'image/png',kind:'source'});await seedCall(session,'get_ad',{ad_id:ad.id},{data:ad});
  const checked=await validateResult(session,{...common,source_mode:'download_v1',ads:[{id:ad.id,format:'9:16',media_asset_ids:[source.id]}]});
  expect(checked.status).toBe('partial');expect(checked.result.missing_requirements).toContain(`Reklama ${ad.id}: plik 900×300 ma skrajne proporcje — żaden format kopii (9:16, 4:5, 1:1, 16:9) go nie oddaje.`);
 });

 it('repairs historical media coverage without paid calls, losing files or resetting costs, and is idempotent',async()=>{
  const store=await seedSession('store');const source=await saveAsset(productId,store.id,{bytes:png,name:'source.png',mimeType:'image/png',kind:'source'});
  await baza().query('UPDATE app_sessions SET status=\'completed\',result=$2 WHERE id=$1',[store.id,{...common,assets:[{asset_id:source.id},{asset_id:source.id}]}]);
  const media=await seedSession('media');const original={...common,items:[],missing_requirements:['Stary błędny wymóg'],missing_assets:['Stary duplikat']};
  await baza().query('UPDATE app_sessions SET status=\'partial\',result=$2,reserved_usd=4.75,unknown_cost=true,step=5 WHERE id=$1',[media.id,original]);
  vi.stubGlobal('fetch',vi.fn());const dry=await repairWorkspace(productId);expect(dry.applied).toBe(false);expect((await getSession(media.id)).result).toEqual(original);
  const changed=await repairWorkspace(productId,true);expect(changed.planned_media).toBe(1);const repaired=await getSession(media.id);
  expect(repaired.result.completion).toEqual({ready:0,total:1});expect(repaired.result.missing_requirements).not.toContain('Stary błędny wymóg');expect(repaired.result.missing_assets).not.toContain('Stary duplikat');
  expect(Number(repaired.reserved_usd)).toBe(4.75);expect(repaired.step).toBe(5);expect(repaired.unknown_cost).toBe(true);expect(fetch).not.toHaveBeenCalled();
  const audit=(await baza().query("SELECT * FROM app_calls WHERE session_id=$1 AND tool='workspace_repair'",[media.id])).rows;expect(audit).toHaveLength(1);expect(audit[0].result.before.result).toEqual(original);expect(audit[0].paid).toBe(false);expect((await getAsset(source.id,productId)).id).toBe(source.id);
  expect((await repairWorkspace(productId,true)).changes).toHaveLength(0);
 });

 it('deployment waits for an in-flight paid response and queues continuation with the same ledger',async()=>{
  const session=await seedSession('supplier');let release:(value:Response)=>void=()=>{},started:()=>void=()=>{};const sent=new Promise<void>(resolve=>{started=resolve;});
  let requests=0;vi.stubGlobal('fetch',vi.fn(async()=>{requests++;started();return new Promise<Response>(resolve=>{release=resolve;});}));
  const worker=workerTick();await sent;const before=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[session.id])).rows[0];expect(before.status).toBe('reserved');
  let closed=false;const drain=stopWorker().then(()=>{closed=true;});await new Promise(resolve=>setTimeout(resolve,10));expect(closed).toBe(false);
  release(modelResponse(decision('aliexpress_variants',{product_id:'1005001234567890'})));await worker;await drain;
  const after=(await baza().query('SELECT * FROM app_calls WHERE id=$1',[before.id])).rows[0];expect(after.status).toBe('complete');expect(after.cost_usd).toBeNull();expect(requests).toBe(1);
  const queued=await getSession(session.id);expect(queued.status).toBe('queued');expect(queued.worker_id).toBeNull();expect(await unknownProviderCost(session.id)).toBe(0);expect(queued.step).toBe(1);
 });

});
