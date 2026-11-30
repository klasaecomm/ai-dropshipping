import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,initDb,closeDb} from './db';
import {saveAsset} from './assets';
import {generatedFileName} from './store-images';
import * as provider from './image-provider';

// Prawdziwy 64x64 PNG: 1x1 nie przechodzi przez filtr kontroli (overlay/scale).
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAX0lEQVR4nO3PQQkAMAzAwBXmX/NE7HEUcgqSOctdHfCrAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAe0BIWgA/qEN6VwAAAAASUVORK5CYII=','base64');

it('names generated store images safely and by content hash',()=>{
 expect(generatedFileName('Hero: kot na kanapie!','abcdef0123456789ff')).toBe('generated-hero-kot-na-kanapie-abcdef012345');
 expect(generatedFileName('x'.repeat(200),'0'.repeat(64)).length).toBeLessThan(90);
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('store product images through the panel gateway',()=>{
 let root:string;let product:string;let buildId:string;let capability:string;let calls:any[];
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-images-'));});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts,app_sessions,ai_product_search_sessions CASCADE');
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY','k'.repeat(40));vi.stubEnv('ASSET_DIR',root);vi.stubEnv('STORE_IMAGE_PROVIDER_KEY','x');
  product=randomUUID();calls=[];
  const search=randomUUID();await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Rękawica','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  const supplier=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','test','test','{}','completed') RETURNING id",[randomUUID(),product])).rows[0].id;
  const photo=await saveAsset(product,supplier,{bytes:png,name:'sku-1.png',mimeType:'image/png',kind:'source'});
  const selected={ready:true,product_id:'1005',sku_id:'12000',assets:[{id:photo.id}],details:{title:'Rękawica Upgrade style'},details_asset_id:photo.id};
  await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[supplier,{selected_product:selected}]);
  const {storeBuilderHandler}=await import('./store-builder');
  const saved=await (await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:`Bearer ${'k'.repeat(40)}`,'content-type':'application/json'},body:JSON.stringify({action:'save',product_id:product,request_id:randomUUID(),template_id:'bunta',snapshot:{product_id:product,product:{name:'Rękawica'},sessions:[],assets:[]}})})))!.json();
  await baza().query("UPDATE store_build_drafts SET source='ai',spec=jsonb_set(spec,'{source}','\"ai\"') WHERE id=$1",[saved.draft.id]);
  const {launchBuild,buildCapability}=await import('./store-runtime');
  buildId=(await launchBuild('ai',{draft_id:saved.draft.id,product_id:product,request_id:randomUUID(),build_mode:'visual_preview'})).id;capability=buildCapability(buildId);
  vi.spyOn(provider,'generateProviderImage').mockResolvedValue({bytes:png,mimeType:'image/png',model:'gpt-image-2.5-flare',usage:null});
  // Bez osobnego pytania do innego modelu: poza (podmienioną) bramką obrazów narzędzie nie woła sieci.
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>{calls.push(String(url));throw Error('Unexpected URL '+url);}));
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});
 const mcp=async(args:any)=>{const {storeMcp}=await import('./store-mcp');const r=await storeMcp(new Request('http://app/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'generate_product_image',arguments:{build_id:buildId,capability,...args}}})}));return (await r.json()).result;};
 it('generates with SKU photos as references, stores the file and settles one operation without a separate fidelity query',async()=>{
  const r=await mcp({operation_key:'hero-1',name:'Hero kot',prompt:'Dłoń w rękawicy na zielonej kanapie obok śpiącego kota, w stylu zdjęć szablonu.',aspect_ratio:'3:2'});
  if(r.isError)throw Error('MCP error: '+r.content[0].text);const out=r.structuredContent;
  expect(out).not.toHaveProperty('fidelity');expect(out).toMatchObject({model:'gpt-image-2.5-flare',width:64,height:64,reference_asset_ids:[expect.any(String)]});
  expect(out.file).toMatch(/^generated-hero-kot-[a-f0-9]{12}$/);expect(out.url).toContain(`/api/store-builder/input/${buildId}/${out.file}?capability=`);
  expect((await stat(path.join(root,'store-builds',buildId,'generated',out.file+'.png'))).size).toBe(png.length);
  const [call]=(provider.generateProviderImage as any).mock.calls;expect(call[2]).toHaveLength(1);expect(call[0]).toContain('Dłoń w rękawicy');
  // Zdjęcia sklepu rysuje model zdjęć produktu (sunburst), jak reklamy z produktem.
  expect(call[3]).toBe(provider.PRODUCT_IMAGE_MODEL);
  expect(calls).toEqual([]);
  const ops=(await baza().query('SELECT tool,status,cost_usd,provider_id FROM store_build_operations WHERE build_id=$1',[buildId])).rows;
  expect(ops).toEqual([{tool:'panel.generate_product_image',status:'complete',cost_usd:'0.25',provider_id:'cliproxy:'+out.file}]);
  const {storeInput}=await import('./store-mcp');
  expect((await storeInput(new Request('http://app?capability='+capability),buildId,out.file)).status).toBe(200);
  expect((await storeInput(new Request('http://app?capability=wrong'),buildId,out.file)).status).toBe(401);
  // Ten sam klucz operacji oddaje zapisany wynik bez drugiej płatnej generacji.
  const again=await mcp({operation_key:'hero-1',name:'Hero kot',prompt:'Dłoń w rękawicy na zielonej kanapie obok śpiącego kota, w stylu zdjęć szablonu.',aspect_ratio:'3:2'});
  expect(again.structuredContent.file).toBe(out.file);expect((provider.generateProviderImage as any).mock.calls).toHaveLength(1);
 });
 it('rejects foreign references',async()=>{
  const foreign=await mcp({operation_key:'hero-3',name:'Hero',prompt:'Rękawica na dywaniku samochodowym, kadr z góry, naturalne światło.',reference_asset_ids:[randomUUID()]});
  expect(foreign.isError).toBe(true);expect(foreign.content[0].text).toContain('faktycznego SKU');
  expect((await baza().query("SELECT status,cost_usd FROM store_build_operations WHERE build_id=$1 AND operation_key='hero-3'",[buildId])).rows[0]).toMatchObject({status:'failed',cost_usd:'0'});
 });
 // Budżet budowy to realne pieniądze Higgsfielda; zdjęcia z abonamentu są bez limitu.
 it('counts only Higgsfield against budget_usd; product images are never limited',async()=>{
  const {storeMcp}=await import('./store-mcp');
  const reserve=async(args:any)=>(await (await storeMcp(new Request('http://app/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'reserve_operation',arguments:{build_id:buildId,capability,...args}}})}))).json()).result;
  await baza().query("INSERT INTO store_build_operations(id,build_id,operation_key,tool,arguments,reserved_usd,status,cost_usd) SELECT gen_random_uuid(),$1,'img-'||g,'panel.generate_product_image','{}',0.25,'complete',0.25 FROM generate_series(1,200) g",[buildId]);
  expect((await reserve({operation_key:'video-1',tool:'higgsfield.generate_video',arguments:{take:1},reserved_usd:19})).isError).toBeFalsy();
  const over=await reserve({operation_key:'video-2',tool:'higgsfield.generate_video',arguments:{take:2},reserved_usd:2});
  expect(over.isError).toBe(true);expect(over.content[0].text).toContain('budżet Higgsfield');
  expect((await reserve({operation_key:'img-201',tool:'panel.generate_product_image',arguments:{n:201},reserved_usd:0.25})).isError).toBeFalsy();
 });
 it('karta budowy produktu idzie przed sceną agenta, a zdjęcie w użyciu z karty dochodzi do referencji',async()=>{
  vi.stubEnv('PRODUCT_ANATOMY','on');
  const {researchProductKey}=await import('./research-source');
  const {selected_product:selected}=(await baza().query("SELECT result FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[product])).rows[0].result;
  const usage=(await baza().query("SELECT a.id FROM app_assets a WHERE a.product_id=$1",[product])).rows[0].id;
  const {ANATOMY_VERSION}=await import('./product-anatomy');const card={version:ANATOMY_VERSION,product:'Glove',parts:[{name:'rubber nubs',location:'palm side',evidence:[1]}],connections:[],in_use:'Worn on one hand, palm sweeps the sofa.',storage:'',kit:[],never:['a handle'],uncertain:[],sources:[],usage_reference_asset_ids:[usage],model:'m'};
  await baza().query("INSERT INTO product_anatomy(product_id,product_key,state,card,attempts) VALUES($1,$2,'ready',$3::jsonb,1)",[product,researchProductKey(selected),JSON.stringify(card)]);
  const r=await mcp({operation_key:'hero-2',name:'Hero karta',prompt:'Dłoń w rękawicy na zielonej kanapie obok śpiącego kota.',aspect_ratio:'3:2'});
  if(r.isError)throw Error('MCP error: '+r.content[0].text);
  const [call]=(provider.generateProviderImage as any).mock.calls;
  expect(call[0]).toContain('PRODUCT ANATOMY');expect(call[0]).toContain('Never draw: a handle');
  expect(call[0].indexOf('PRODUCT ANATOMY')).toBeLessThan(call[0].indexOf('Dłoń w rękawicy'));
  expect(r.structuredContent).toMatchObject({anatomy:true});
 });
});
