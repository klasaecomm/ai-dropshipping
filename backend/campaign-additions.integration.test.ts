// Kreacje dokładane serduszkiem do kampanii, która już powstała.
// Prawdziwy PostgreSQL, BFF/exchange jako atrapa fetch: zlecenie z panelu (campaign_add),
// reklama w zestawie swojego typu (wstrzymana kampania — PAUSED, działająca — ACTIVE), bez zestawu typu — nowy zestaw z domyślnym
// budżetem; zgubiona odpowiedź uzgadniana po nazwie (bez drugiej reklamy), przerwa Meta czeka bez liczenia prób.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {handler} from './index';
import {finaleView} from './product-finale';
import {campaignAdditionsTick} from './campaign-additions';
import {clearMetaAccountCache} from './meta-link';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000002e1',searchId='00000000-0000-4000-8000-0000000002e2',commerceId='00000000-0000-4000-8000-0000000002e3';
const ACC='00000000-0000-4000-8000-0000000000ac',PAGE='1000000000000102',CAMPAIGN='120000000801',IMAGE_SET='120000000811';
const A={start:'00000000-0000-4000-8000-0000000002f1',photo:'00000000-0000-4000-8000-0000000002f2',film:'00000000-0000-4000-8000-0000000002f3',other:'00000000-0000-4000-8000-0000000002f4'};
const route=async(body:Record<string,unknown>)=>{const r=await handler(new Request(`http://app/api/products/${productId}/finale`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,data:await r!.json()};};
type Call={method:string;path:string;body:any};
type Node={id:string;name:string;status:string};

describe.skipIf(!enabled)('kreacje dokładane do kampanii, która już powstała',()=>{
 let calls:Call[]=[],sets:{set:Node;ads:Node[]}[]=[],fail:(c:Call)=>Response|Error|null=()=>null,n=0,launchId='';
 const base=`/bff/meta/accounts/${ACC}`;
 const writes=()=>calls.filter(c=>c.method==='POST'&&!c.path.endsWith('/refresh')&&!c.path.includes('page-promotion'));
 const plMarket=async()=>(await finaleView(productId)).campaign.markets.find(m=>m.market_id==='pl-PL')!;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 afterAll(async()=>{await closeDb();});
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE meta_campaign_additions,meta_page_promotions,meta_autostop_decisions,meta_autostop_adsets,meta_autostop_rules,meta_autostop_state,meta_adset_appends,meta_launches,meta_launch_groups,product_markets,product_finale_steps,product_publish_consent,copy_favorites,market_favorite_marks,facebook_pages,store_orders,stores,autonomous_product_map,commerce_products,own_creatives,own_concepts,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,29,'Kompresor','k','k','example.com/k3','https://example.com/k','https://example.com/s',30,'Konkurent','{}','p','r','r','n')",[productId,searchId]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),productId,{name:'Kardelo',approval:{status:'approved'}}]);
  await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,page_url,content_version) VALUES($1,'Kardelo','ready',$2,'https://www.facebook.com/profile.php?id=61500000000002',1)",[productId,PAGE]);
  await baza().query("INSERT INTO commerce_products(id,name) VALUES($1,'Kompresor')",[commerceId]);
  await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[productId,commerceId]);
  await baza().query("INSERT INTO product_markets(product_id,market_id) VALUES($1,'pl-PL')",[productId]);
  await baza().query("INSERT INTO stores(product_id,payment_mode,live_url,status,autonomous_offer) VALUES($1,'live','https://kardelo.example/','complete',$2)",[commerceId,{unit_amount:13999,currency:'pln',cogs_amount:3500}]);
  // Gotowe kopie Polski: jedna ze startu kampanii, zdjęcie i film spoza niej.
  const items=[[A.start,'1','image/png'],[A.photo,'2','image/png'],[A.film,'3','video/mp4']] as const;
  const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now()) RETURNING id",
   [randomUUID(),productId,{creatives:items.map(([id,ad])=>({asset_id:id,source_ad_id:ad,review:{publication_ready:true},copy_pl:{headline:`Nagłówek ${ad}`,primary_text:`Tekst ${ad}`}}))}])).rows[0].id;
  for(const [id,ad,mime] of items)await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,$3,'generated','k',$4,10,$5,'x')",[id,productId,session,mime,ad.repeat(64)]);
  await baza().query('INSERT INTO copy_favorites(product_id,asset_id) VALUES($1,$2)',[productId,A.start]);
  // Kampania Polski w Meta (start zakończony, wstrzymana): zestaw zdjęć z jedną reklamą.
  launchId=(await baza().query(`INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,budgets)
   VALUES($1,$2,$3,$4,'completed',5000,$5,$6,$7,'pl-PL',$8) RETURNING id`,[randomUUID(),productId,ACC,'k'+randomUUID(),[A.start],{publish:false,adSets:[{name:'KARDELO_PL_ZDJECIA'}]},CAMPAIGN,{image:5000}])).rows[0].id;
  calls=[];fail=()=>null;n=0;
  sets=[{set:{id:IMAGE_SET,name:'KARDELO_PL_ZDJECIA',status:'PAUSED'},ads:[{id:'120000000821',name:'KARDELO_PL_R1_NOWA_ZDJ_BRAK_BRAK_BRAK_BRAK_0000-00-00',status:'PAUSED'}]}];
  vi.stubEnv('META_BFF_URL','http://bff.test');vi.stubEnv('META_ACCOUNT_ID',ACC);clearMetaAccountCache();
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   const u=new URL(String(url)),c={method:init?.method??'GET',path:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):undefined};calls.push(c);
   if(c.path===base)return Response.json({id:ACC,name:'Konto',pixelId:'px1',pageId:'pg1',currency:'PLN',status:'ACTIVE',timezone:'Europe/Warsaw'});
   if(c.path===`${base}/campaigns/${CAMPAIGN}/hierarchy`||c.method==='POST'&&c.path===`${base}/campaigns/${CAMPAIGN}/refresh`)return Response.json({adSets:sets.map(s=>({adSet:s.set,ads:s.ads}))});
   const f=fail(c);if(f instanceof Error)throw f;if(f)return f;
   if(c.method==='POST'&&c.path===`${base}/campaigns/${CAMPAIGN}/adsets`){
    const set={id:`1200000009${++n}0`,name:c.body.name,status:c.body.status};sets.push({set,ads:c.body.ads.map((a:any,i:number)=>({id:`${set.id}${i}`,name:a.name,status:c.body.status}))});
    return Response.json({adSet:set,failures:[]});
   }
   const ad=c.path.match(/\/adsets\/(\d+)\/ads$/);
   if(c.method==='POST'&&ad){const s=sets.find(x=>x.set.id===ad[1])!;const node={id:`${ad[1]}9${s.ads.length}`,name:c.body.name,status:c.body.status};s.ads.push(node);return Response.json(node);}
   return Response.json({});
  }));
 });

 it('wstrzymana kampania: zdjęcie idzie do zestawu zdjęć jako PAUSED; drugie kliknięcie niczego nie dubluje; panel widzi je w kampanii',async()=>{
  expect(await plMarket()).toMatchObject({state:'paused',campaign_assets:[A.start],additions:[]});
  const r=await route({action:'campaign_add',asset_id:A.photo});
  expect(r.status).toBe(200);
  expect(r.data.result).toEqual({queued:[{market_id:'pl-PL',asset_id:A.photo}]});
  const [ad]=writes();
  expect(ad.path).toBe(`${base}/adsets/${IMAGE_SET}/ads`);
  expect(ad.body).toMatchObject({status:'PAUSED',productId,name:expect.stringMatching(/^KARDELO_PL_/),creative:{format:'SINGLE_IMAGE',libraryCreativeId:A.photo,renderUrl:`/api/assets/${A.photo}`,checksum:'2'.repeat(64),
   pageId:PAGE,cta:'SHOP_NOW',headline:'Nagłówek 2',primaryText:'Tekst 2',landingUrl:expect.stringContaining('https://kardelo.example/?utm_source=meta')}});
  // Serduszko też jest (kampanie nowych krajów i Reklamy widzą ten sam wybór).
  expect((await baza().query('SELECT 1 FROM copy_favorites WHERE product_id=$1 AND asset_id=$2',[productId,A.photo])).rowCount).toBe(1);
  expect(r.data.campaign.markets[0]).toMatchObject({campaign_assets:[A.start,A.photo],additions:[]});
  expect((await baza().query('SELECT state,meta_ad_id,meta_adset_id FROM meta_campaign_additions')).rows).toEqual([{state:'done',meta_ad_id:`${IMAGE_SET}91`,meta_adset_id:IMAGE_SET}]);
  calls=[];
  expect((await route({action:'campaign_add',asset_id:A.photo})).data.result).toEqual({queued:[]});
  expect((await route({action:'campaign_add',asset_id:A.start})).data.result).toEqual({queued:[]});
  expect(writes()).toEqual([]);
 });

 it('działająca kampania bez zestawu wideo: film dostaje nowy zestaw z domyślnym budżetem, od razu ACTIVE, a zapis kampanii — jego budżet',async()=>{
  await baza().query('UPDATE meta_launches SET started_at=now() WHERE id=$1',[launchId]);
  const r=await route({action:'campaign_add',asset_id:A.film});
  expect(r.data.result.queued).toHaveLength(1);
  const [set]=writes();
  expect(set.path).toBe(`${base}/campaigns/${CAMPAIGN}/adsets`);
  expect(set.body).toMatchObject({name:'KARDELO_PL_WIDEO',status:'ACTIVE',dailyBudget:5000,countries:['PL'],pageId:PAGE,optimizationGoal:'OFFSITE_CONVERSIONS',
   promotedObjectJson:JSON.stringify({pixel_id:'px1',custom_event_type:'PURCHASE'}),ads:[{name:expect.stringMatching(/^KARDELO_PL_/),productId,creative:{format:'SINGLE_VIDEO',libraryCreativeId:A.film}}]});
  expect((await baza().query('SELECT budgets,daily_budget FROM meta_launches WHERE id=$1',[launchId])).rows[0]).toEqual({budgets:{image:5000,video:5000},daily_budget:10000});
  // Zdjęcie do działającej kampanii — do istniejącego zestawu, od razu ACTIVE.
  calls=[];await route({action:'campaign_add',asset_id:A.photo});
  expect(writes().map(c=>[c.path,c.body.status])).toEqual([[`${base}/adsets/${IMAGE_SET}/ads`,'ACTIVE']]);
 });

 it('zgubiona odpowiedź: reklama powstała w Meta — następny takt znajduje ją po nazwie, bez drugiej reklamy; przerwa Meta czeka bez liczenia prób',async()=>{
  // Wysłanie zrywa się po stronie sieci, ale exchange zdążył dodać reklamę.
  fail=c=>{if(c.method==='POST'&&c.path.endsWith('/ads')){const s=sets[0];s.ads.push({id:'120000000899',name:c.body.name,status:'PAUSED'});return new TypeError('fetch failed');}return null;};
  const r=await route({action:'campaign_add',asset_id:A.photo});
  expect(r.data.campaign.markets[0].additions).toEqual([{asset_id:A.photo,state:'waiting',reason:null}]);
  const saved=(await baza().query('SELECT ad_name,attempts,next_at FROM meta_campaign_additions')).rows[0];
  expect(saved.ad_name).toMatch(/^KARDELO_PL_/);expect(saved.attempts).toBe(0);
  await baza().query('UPDATE meta_campaign_additions SET next_at=now()-interval \'1 minute\'');
  calls=[];fail=()=>null;
  expect(await campaignAdditionsTick()).toMatchObject({added:1});
  expect(writes()).toEqual([]);
  expect((await baza().query('SELECT state,meta_ad_id FROM meta_campaign_additions')).rows).toEqual([{state:'done',meta_ad_id:'120000000899'}]);
  expect(sets[0].ads.filter(a=>a.name===saved.ad_name)).toHaveLength(1);
  // Limit Meta przy filmie (nowy zestaw): czeka „Retry after”, próba się nie liczy; po przerwie dochodzi sam.
  fail=c=>c.method==='POST'&&c.path.endsWith('/adsets')?Response.json({message:'Meta API rate limit reached for account act_1. Retry after 600 seconds.'},{status:400}):null;
  await route({action:'campaign_add',asset_id:A.film});
  const wait=(await baza().query("SELECT state,attempts,next_at FROM meta_campaign_additions WHERE asset_id=$1",[A.film])).rows[0];
  expect(wait).toMatchObject({state:'waiting',attempts:0});
  expect(new Date(wait.next_at).getTime()-Date.now()).toBeGreaterThan(590_000);
  expect(await campaignAdditionsTick()).toMatchObject({added:0});
  fail=()=>null;await baza().query('UPDATE meta_campaign_additions SET next_at=now()');
  expect(await campaignAdditionsTick()).toMatchObject({added:1});
  expect((await plMarket()).campaign_assets).toEqual([A.start,A.photo,A.film]);
 });

 it('Meta odrzuca reklamę: po błędzie danych od razu powód przy kreacji; ponowne serduszko to nowa pula prób',async()=>{
  fail=c=>c.method==='POST'&&c.path.endsWith('/ads')?Response.json({message:'Invalid parameter: creative image too small'},{status:400}):null;
  await route({action:'campaign_add',asset_id:A.photo});
  let row=(await baza().query('SELECT state,attempts,reason FROM meta_campaign_additions')).rows[0];
  // Nierozpoznany błąd Meta: 1. próba i ponowienie za 2 min albo od razu powód — nigdy wieczne ponawianie.
  for(let i=0;i<3&&row.state==='waiting';i++){await baza().query('UPDATE meta_campaign_additions SET next_at=now()');await campaignAdditionsTick();row=(await baza().query('SELECT state,attempts,reason FROM meta_campaign_additions')).rows[0];}
  expect(row.state).toBe('refused');expect(row.reason).toBeTruthy();
  expect((await plMarket()).additions).toEqual([{asset_id:A.photo,state:'refused',reason:row.reason}]);
  fail=()=>null;
  expect((await route({action:'campaign_add',asset_id:A.photo})).data.result.queued).toHaveLength(1);
  expect((await baza().query('SELECT state FROM meta_campaign_additions')).rows).toEqual([{state:'done'}]);
 });
});
