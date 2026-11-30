// Finał produktu na prawdziwym PostgreSQL (jedno »Opublikuj« na wszystkie kraje, kampanie tworzone jako wstrzymane
// i uruchamiane przez »Uruchom«). Publikacja po zgodzie
// „Opublikuj sklep” (sklep główny, wersje krajów teraz i później, 3 próby, cofnięcie) oraz wstrzymane kampanie krajów tworzone przez
// krok workera i „Uruchom kampanię” z budżetami z potwierdzenia. Meta (BFF) i wycena AliExpress to atrapy.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {handler} from './index';
import {storeTranslationTick} from './store-versions';
import * as shipping from './market-shipping';
import * as sale from './store-sale';
import {CONSENT_ACTOR,approveProductPublish,campaignRequestId,campaignStartTick,createPausedCampaigns,finaleTick,finaleView,launchProductCampaigns,publishFacts} from './product-finale';
import {productMarketView} from './product-market-fill';
import {autostopTick} from './meta-autostop';
import {clearMetaAccountCache} from './meta-link';
import {NO_BRAND_PAGE} from './meta-launch';
import {marketFavoritesTick} from './market-favorites';

const enabled=!!process.env.TEST_DATABASE_URL;
const route=async(product:string,body:Record<string,unknown>)=>{const r=await handler(new Request(`http://app/api/products/${product}/finale`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,data:await r!.json()};};
const minutes=(n:number)=>new Date(Date.now()+n*60_000);

describe.skipIf(!enabled)('finał produktu: „Opublikuj sklep”',()=>{
 const selected={ready:true,product_id:'1005000000000105',sku_id:'12000000000900002',price:20.5,currency:'USD',shipping_cost:0,shipping_currency:'USD',assets:[],details:{title:'Pompka'}};
 const quote=(country:string)=>({status:'ok',reason:null,country,ship_from:'CN',quantity:1,aliexpress_product_id:selected.product_id,sku_id:selected.sku_id,sku:{found:true,saleable:true,stock:50,price:20.5,currency:'USD'},
  shipping:{service:'AliExpress Standard Shipping',amount:4.2,currency:'EUR',estimated:'8-14',min_days:8,max_days:14,compared_fx:null},error:null,checked_at:new Date().toISOString(),source:'test'}) as shipping.MarketQuote;
 let product:string,source:string;
 const status=async(id:string)=>(await baza().query('SELECT status,publish_approved_by FROM store_build_runs WHERE id=$1',[id])).rows[0];
 const versionOf=async(market:string)=>(await baza().query('SELECT id FROM store_build_runs WHERE translation_of=$1 AND market_id=$2',[source,market])).rows[0].id as string;
 const passed=(id:string,market:string)=>baza().query("UPDATE store_build_runs SET status='awaiting_publish',candidate_hash=$2,report='{\"passed\":true}',offer=$3,publish_approved_at=NULL,publish_approved_by=NULL WHERE id=$1",[id,'b'.repeat(64),{offer:{market:{id:market}}}]);
 async function seed(o:{price?:boolean;domain?:boolean}={}){
  const id=randomUUID(),run=randomUUID(),draft=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[id,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'Pompka',$2,$2,$2,'https://e.example','',30,'Konkurent','{}','P','R','R','N')",[id,'e.example/'+id,700000+Math.floor(Math.random()*90000)]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now())",[randomUUID(),id,{selected_product:selected}]);
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','more-nutrition','2026-10-05.2',$4,'awaiting_instruction','pl-PL')",
   [draft,id,randomUUID(),{version:1,source:'ai',product_id:id,template:{id:'more-nutrition',name:'More Nutrition'},product_snapshot:{product_id:id,product:{name:'Pompka'},brand:{name:'Pompix'},assets:[]}}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,candidate_hash,report,design_hash,design_completed_at,market_id,offer) VALUES($1,$2,$3,'store-autonomy-2026-10-19.4','full','awaiting_publish','sale',$4,'{\"passed\":true}',$4,now(),'pl-PL',$5)",
   [run,draft,randomUUID(),'a'.repeat(64),o.price===false?{}:{manual_price:{steps:[19999],step:0}}]);
  if(o.domain!==false)await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at,mail_ready,tls_ready) VALUES($1,'ready',$2,$3,now(),true,true)",[run,`pompix-${id.slice(0,8)}.example`,`kontakt@pompix-${id.slice(0,8)}.example`]);
  for(const [i,m] of ['pl-PL','de-DE','it-IT'].entries())await baza().query("INSERT INTO product_markets(product_id,market_id,added_at) VALUES($1,$2,now()-make_interval(mins=>$3))",[id,m,60-i]);
  return {product:id,source:run};
 }
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 afterAll(async()=>{await baza().query('TRUNCATE store_build_drafts,product_markets,product_publish_consent,product_finale_steps CASCADE');await closeDb();});
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts,product_markets,product_publish_consent,product_finale_steps CASCADE');
  ({product,source}=await seed());
  vi.spyOn(shipping,'marketQuote').mockImplementation(async(_p,_s,country)=>quote(country));
  await storeTranslationTick();
 });

 it('jedna zgoda publikuje sklep główny i gotowe wersje teraz, a wersje po późniejszym odbiorze — w kroku workera; ponowne kliknięcie zostawia pierwszą zgodę',async()=>{
  const de=await versionOf('de-DE'),it_=await versionOf('it-IT');
  await passed(de,'de-DE');
  expect(await publishFacts(product)).toMatchObject({consent:null,can:true,missing:[],now:[{build_id:source,market_id:'pl-PL'},{build_id:de,market_id:'de-DE'}],live:[],later:['it-IT']});
  // Bez zgody krok workera niczego nie publikuje.
  await finaleTick();
  expect((await status(source)).status).toBe('awaiting_publish');
  const r=await route(product,{action:'publish'});
  expect(r.status).toBe(200);
  expect(r.data.result).toEqual({published:['pl-PL','de-DE'],waiting:[],refused:[]});
  expect(await status(source)).toEqual({status:'publishing',publish_approved_by:CONSENT_ACTOR});
  expect(await status(de)).toEqual({status:'publishing',publish_approved_by:CONSENT_ACTOR});
  const consent=(await baza().query('SELECT approved_at,approved_by,revoked_at FROM product_publish_consent WHERE product_id=$1',[product])).rows[0];
  expect(consent).toMatchObject({approved_by:'ai:authenticated-panel',revoked_at:null});
  expect(r.data.publish.consent).toEqual({at:new Date(consent.approved_at).toISOString(),by:'ai:authenticated-panel'});
  await approveProductPublish(product,'ai:inny');
  expect((await baza().query('SELECT approved_at,approved_by FROM product_publish_consent WHERE product_id=$1',[product])).rows[0]).toEqual({approved_at:consent.approved_at,approved_by:'ai:authenticated-panel'});
  // Włochy przechodzą odbiór później — publikują się same, bez kliknięcia.
  await passed(it_,'it-IT');
  expect((await finaleTick()).published).toEqual(['it-IT']);
  expect(await status(it_)).toEqual({status:'publishing',publish_approved_by:CONSENT_ACTOR});
  // Cofnięcie: kolejna wersja po odbiorze czeka na kliknięcie.
  expect((await route(product,{action:'publish_revoke'})).data.publish.consent).toBeNull();
  await passed(it_,'it-IT');
  expect((await finaleTick()).published).toEqual([]);
  expect((await status(it_)).status).toBe('awaiting_publish');
  // Ponowna zgoda po cofnięciu — nowa data.
  await approveProductPublish(product,'ai:authenticated-panel');
  expect((await status(it_)).status).toBe('publishing');
  expect(new Date((await baza().query('SELECT approved_at FROM product_publish_consent WHERE product_id=$1',[product])).rows[0].approved_at).getTime()).toBeGreaterThanOrEqual(new Date(consent.approved_at).getTime());
 });

 it('błąd jednej budowy nie zatrzymuje pozostałych: ponowienie za 30 min, po 3 próbach odmowa z powodem w „Dla Ciebie” i „Wznów”',async()=>{
  const de=await versionOf('de-DE');
  await passed(de,'de-DE');
  const real=sale.approvePublish;
  const spy=vi.spyOn(sale,'approvePublish').mockImplementation(async(...a:Parameters<typeof real>)=>{if(a[1]===source)throw Error('Bramka publikacji chwilowo niedostępna');return real(...a);});
  expect(await approveProductPublish(product,'ai:authenticated-panel')).toEqual({published:['de-DE'],waiting:['pl-PL'],refused:[]});
  expect((await finaleTick(minutes(5))).waiting).toEqual([]);
  expect((await finaleTick(minutes(31))).waiting).toEqual(['pl-PL']);
  expect((await finaleTick(minutes(62))).refused).toEqual(['pl-PL']);
  expect(spy.mock.calls.filter(c=>c[1]===source)).toHaveLength(3);
  expect((await finaleTick(minutes(200))).refused).toEqual([]);
  expect((await publishFacts(product)).problems).toEqual([{market_id:'pl-PL',build_id:source,state:'refused',reason:'Bramka publikacji chwilowo niedostępna',attempts:3}]);
  const pl=(await productMarketView(product)).markets.find(m=>m.id==='pl-PL')!;
  expect(pl.todo).toEqual([{area:'store',text:'Publikacja nie udała się 3×: Bramka publikacji chwilowo niedostępna',action:'resume_publish'}]);
  spy.mockRestore();
  const r=await route(product,{action:'resume',kind:'publish',market_id:'pl-PL'});
  expect(r.data.result.published).toEqual(['pl-PL']);
  expect((await status(source)).status).toBe('publishing');
  expect(r.data.publish.problems).toEqual([]);
 });

 it('braki człowieka przed „Opublikuj sklep”: cena (PL) albo domena — przycisk nieaktywny, a serwer odmawia z powodem',async()=>{
  const noPrice=await seed({price:false});
  expect(await publishFacts(noPrice.product)).toMatchObject({can:false,missing:['price'],missing_text:['zatwierdź cenę']});
  await expect(approveProductPublish(noPrice.product,'ai:authenticated-panel')).rejects.toThrow('najpierw: zatwierdź cenę');
  const noDomain=await seed({domain:false});
  expect(await publishFacts(noDomain.product)).toMatchObject({can:false,missing:['domain'],main:null});
  expect((await route(noDomain.product,{action:'publish'})).status).toBe(409);
  expect((await baza().query('SELECT count(*)::int AS n FROM product_publish_consent WHERE product_id=ANY($1::uuid[])',[[noPrice.product,noDomain.product]])).rows[0].n).toBe(0);
 });
});

describe.skipIf(!enabled)('finał produktu: kampanie wstrzymane i „Uruchom kampanię”',()=>{
 const productId='00000000-0000-4000-8000-0000000001e1',searchId='00000000-0000-4000-8000-0000000001e2',commerceId='00000000-0000-4000-8000-0000000001e3';
 const ACC='00000000-0000-4000-8000-0000000000ac',PAGE='1000000000000102';
 const MARKETS=['pl-PL','de-DE','fr-BE','nl-BE','fr-FR'] as const;
 const asset:Record<string,string>={'pl-PL':'00000000-0000-4000-8000-0000000001f1','de-DE':'00000000-0000-4000-8000-0000000001f2','fr-BE':'00000000-0000-4000-8000-0000000001f3','nl-BE':'00000000-0000-4000-8000-0000000001f4','fr-FR':'00000000-0000-4000-8000-0000000001f5'};
 const shop:Record<string,string|null>={'pl-PL':'https://kardelo.example/','de-DE':'https://kardelo.example/de-de/','fr-BE':'https://kardelo.example/fr-be/','nl-BE':'https://kardelo.example/nl-be/','fr-FR':null};
 type Call={method:string;path:string;body:any};
 let calls:Call[]=[],reply:(c:Call)=>unknown=()=>undefined;
 const sent=()=>calls.filter(c=>c.path.endsWith('/launch/full/async')).map(c=>c.body);
 const validated=()=>calls.filter(c=>c.path.endsWith('/launch/full/validate')).map(c=>c.body);
 const favorite=(...ids:string[])=>Promise.all(ids.map(m=>route(productId,{action:'favorite',asset_id:asset[m],value:true})));
 const stateOf=async()=>Object.fromEntries((await finaleView(productId)).campaign.markets.map(m=>[m.market_id,m.state]));
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 afterAll(async()=>{await closeDb();});
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE meta_page_promotions,meta_autostop_decisions,meta_autostop_adsets,meta_autostop_rules,meta_autostop_state,meta_adset_appends,meta_launches,meta_launch_groups,product_markets,product_finale_steps,product_publish_consent,copy_favorites,facebook_pages,store_orders,stores,autonomous_product_map,commerce_products,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,19,'Kompresor','k','k','example.com/k2','https://example.com/k','https://example.com/s',30,'Konkurent','{}','p','r','r','n')",[productId,searchId]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),productId,{name:'Kardelo',approval:{status:'approved'}}]);
  await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,page_url,content_version) VALUES($1,'Kardelo','ready',$2,'https://www.facebook.com/profile.php?id=61500000000002',1)",[productId,PAGE]);
  await baza().query("INSERT INTO commerce_products(id,name) VALUES($1,'Kompresor')",[commerceId]);
  await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[productId,commerceId]);
  for(const [i,m] of MARKETS.entries()){
   const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now(),$4) RETURNING id",
    [randomUUID(),productId,{creatives:[{asset_id:asset[m],source_ad_id:String(i+1),review:{publication_ready:true},copy_pl:{headline:`Nagłówek ${m}`,primary_text:`Tekst ${m}`}}]},m==='pl-PL'?null:m])).rows[0].id;
   await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,$3,'generated','k','image/png',10,$4,'x')",[asset[m],productId,session,String(i+1).repeat(64)]);
   await baza().query("INSERT INTO product_markets(product_id,market_id,added_at) VALUES($1,$2,now()+make_interval(secs=>$3))",[productId,m,i]);
   await baza().query("INSERT INTO stores(product_id,payment_mode,live_url,status,market,autonomous_offer,created_at) VALUES($1,'live',$2,'complete',$3,$4,now()+make_interval(secs=>$5))",
    [commerceId,shop[m],m==='pl-PL'?null:{id:m},m==='pl-PL'?{unit_amount:13999,currency:'pln',cogs_amount:3500}:{unit_amount:3499,currency:'eur',cogs_amount:800},i]);
  }
  calls=[];reply=()=>undefined;
  vi.stubEnv('META_BFF_URL','http://bff.test');vi.stubEnv('META_ACCOUNT_ID',ACC);clearMetaAccountCache();
  let n=0;
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   const u=new URL(String(url)),c={method:init?.method??'GET',path:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):undefined};calls.push(c);
   if(c.path===`/bff/meta/accounts/${ACC}`)return Response.json({id:ACC,name:'Konto',pixelId:'px1',pageId:'pg1',currency:'PLN',status:'ACTIVE',timezone:'Europe/Warsaw'});
   if(c.path.endsWith('/launch/readiness'))return Response.json({blockers:[],canStartWizard:true});
   if(c.path.includes('/page-promotion'))return Response.json({status:'ELIGIBLE',code:'PAGE_PROMOTION_VERIFIED'});
   const r=await reply(c);if(r!==undefined)return r instanceof Response?r:Response.json(r);
   if(c.path.endsWith('/launch/full/validate'))return Response.json({valid:true});
   if(c.path.endsWith('/launch/full/async'))return Response.json({requestId:`req-${++n}`});
   return Response.json({});
  }));
 });

 it('bez wybranych kreacji kraj czeka na wybór; po wyborze okno 10 min, potem osobna wstrzymana kampania na kraj z domyślnym budżetem — bez dubli, jeden język na kraj',async()=>{
  expect(await stateOf()).toEqual({'pl-PL':'creatives','de-DE':'creatives','fr-BE':'creatives','nl-BE':'creatives','fr-FR':'store'});
  expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.todo).toEqual([]);
  await finaleTick();
  expect(validated()).toEqual([]);
  await favorite('pl-PL','de-DE','fr-BE','nl-BE','fr-FR');
  // Pierwszy takt po wyborze: tylko okno na dokończenie wyboru kreacji.
  await finaleTick();
  expect(validated()).toEqual([]);
  expect(await stateOf()).toMatchObject({'pl-PL':'settling','de-DE':'settling','fr-BE':'settling','nl-BE':'settling','fr-FR':'store'});
  // Po oknie: najwyżej 3 starty na takt, każdy wstrzymany (publish=false), domyślny budżet 50 zł na zestaw, stały klucz kraju.
  expect((await finaleTick(minutes(11))).created).toEqual(['pl-PL','de-DE','fr-BE']);
  const [pl,de,be]=sent();
  expect([pl.publish,de.publish,be.publish]).toEqual([false,false,false]);
  expect(de.adSets.map((s:any)=>[s.name,s.dailyBudget])).toEqual([['KARDELO_DE_ZDJECIA',5000]]);
  expect(de.idempotencyKey).toBe(`ai-launch:${campaignRequestId(productId,'de-DE',0)}`);
  expect(de.creatives.map((c:any)=>c.assetId)).toEqual([asset['de-DE']]);
  // Drugi takt i ponowiony takt: bez drugiej kampanii; niderlandzki w Belgii zablokowany (francuski już jest).
  expect((await finaleTick(minutes(12))).created).toEqual([]);
  expect((await createPausedCampaigns(productId,3,minutes(13))).created).toEqual([]);
  expect(sent()).toHaveLength(3);
  expect(await stateOf()).toEqual({'pl-PL':'creating','de-DE':'creating','fr-BE':'creating','nl-BE':'conflict','fr-FR':'store'});
  // Meta utworzyła kampanie: wstrzymane czekają na „Uruchom kampanię”; automat wyłączania ich nie wznawia.
  await baza().query("UPDATE meta_launches SET status='completed',meta_campaign_id=CASE market_id WHEN 'pl-PL' THEN '120000000101' WHEN 'de-DE' THEN '120000000102' ELSE '120000000103' END");
  const view=await finaleView(productId);
  expect(view.campaign.paused.map(p=>[p.market_id,p.budgets,p.daily_budget])).toEqual([['pl-PL',{image:5000},5000],['de-DE',{image:5000},5000],['fr-BE',{image:5000},5000]]);
  expect(view.campaign.currency).toBe('PLN');
  reply=c=>c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000199',name:'x',status:'PAUSED'},ads:[{id:'120000000198',status:'PAUSED'}]}]}:undefined;
  await autostopTick();
  expect(calls.filter(c=>c.path.endsWith('/activate'))).toEqual([]);
 });

 // Kraj, na który tłumaczą się
 // ulubione „Własne” rynku głównego, nie prosi o wybór kreacji i nie rusza z częścią — kampania powstaje sama z kompletem.
 it('zlecone tłumaczenia ulubionych „Własnych” w toku: kraj czeka („powstanie sama”), bez prośby o wybór; niezlecone nie wstrzymują; po tłumaczeniu z serduszkiem — okno i kampania z nim',async()=>{
  const own=async(market:string,o:{favorite?:boolean;source?:string}={})=>{
   const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at,market_id) VALUES($1,$2,'own','t','t','{}','completed',now(),$3) RETURNING id",[randomUUID(),productId,market])).rows[0].id;
   const a=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','o.png','image/png',10,$3,'x') RETURNING id",[productId,s,randomUUID()])).rows[0].id as string;
   const c=(await baza().query("INSERT INTO own_concepts(product_id,session_id,numer,source,angle,copy_pl,market_id) SELECT $1,$2,COALESCE(max(numer),0)+1,'research','A',$3,$4 FROM own_concepts WHERE product_id=$1 RETURNING id",[productId,s,{headline:`Własna ${market}`},market])).rows[0].id;
   await baza().query("INSERT INTO own_creatives(product_id,concept_id,numer,status,asset_id,ulubiona,source_creative_id,market_id,session_id) SELECT $1,$2,COALESCE(max(numer),0)+1,'done',$3,$4,$5,$6,$7 FROM own_creatives WHERE product_id=$1",[productId,c,a,o.favorite??false,o.source??null,market,s]);
   return {id:(await baza().query('SELECT id FROM own_creatives WHERE asset_id=$1',[a])).rows[0].id as string,asset:a};
  };
  await baza().query("UPDATE product_markets SET auto_fill=true WHERE product_id=$1 AND market_id='de-DE'",[productId]);
  const pl=await own('pl-PL',{favorite:true});
  // Niezlecone tłumaczenie („Własne” w kraju na „Zrób Własne”) nie wstrzymuje kraju — nic samo nie powstanie.
  expect((await stateOf())['de-DE']).not.toBe('pending');
  // „Zrób Własne” przy kraju: tłumaczenie w toku — kraj czeka na nie jak dotąd.
  // (zlecone tłumaczenie = praca own_translate_policy w kraju, queued — jak po fillMarketOwn; ten test nie ma researchu do createStage)
  const order=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,market_id) VALUES($1,$2,'own','t','t',$3,'queued','de-DE') RETURNING id`,
   [randomUUID(),productId,{options:{own:{job:'translate',source_ids:[pl.id]},own_translate_policy:'own-translate-v1'}}])).rows[0].id as string;
  expect(await stateOf()).toMatchObject({'pl-PL':'pending','de-DE':'pending','fr-BE':'creatives'});
  expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.todo.filter(t=>t.area==='campaign')).toEqual([]);
  // Serduszko przy kopii DE nie wystarcza — kampania czeka na komplet tłumaczeń (bez okna na wybór).
  await favorite('de-DE');
  await finaleTick();
  expect(await stateOf()).toMatchObject({'pl-PL':'settling','de-DE':'pending'});
  expect((await baza().query("SELECT target FROM product_finale_steps WHERE product_id=$1 AND kind='campaign'",[productId])).rows.map(r=>r.target)).toEqual(['pl-PL']);
  // Tłumaczenie gotowe, serduszko z kroku market_favorites — okno, potem wstrzymana kampania DE z kopią i tłumaczeniem.
  const de=await own('de-DE',{source:pl.id});
  await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE id=$1",[order]);
  expect(await marketFavoritesTick()).toEqual({inherited:1});
  await finaleTick();
  expect(await stateOf()).toMatchObject({'de-DE':'settling'});
  expect((await finaleTick(minutes(11))).created).toEqual(['pl-PL','de-DE']);
  const body=sent().find(b=>b.idempotencyKey===`ai-launch:${campaignRequestId(productId,'de-DE',0)}`);
  expect(body.creatives.map((c:any)=>c.assetId).sort()).toEqual([asset['de-DE'],de.asset].sort());
 });

 it('odmowa Meta to próba z nowym kluczem, po 3 próbach odmowa z powodem i „Wznów”; brak Strony marki to bramka bez liczenia prób',async()=>{
  reply=c=>c.path.endsWith('/launch/full/validate')&&c.body.name.includes('_DE_')?{valid:false,message:'Meta odrzuciła reklamę: tekst w obrazie'}:undefined;
  await favorite('de-DE');
  await finaleTick();
  expect((await finaleTick(minutes(11))).waiting).toEqual(['de-DE']);
  expect((await finaleTick(minutes(42))).waiting).toEqual(['de-DE']);
  expect((await finaleTick(minutes(73))).refused).toEqual(['de-DE']);
  expect(validated().map(b=>b.idempotencyKey)).toEqual([0,1,2].map(n=>`ai-launch:${campaignRequestId(productId,'de-DE',n)}`));
  expect((await finaleTick(minutes(200))).created).toEqual([]);
  expect(validated()).toHaveLength(3);
  const de=(await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!;
  expect(de.campaign).toMatchObject({state:'refused',reason:'Meta odrzuciła reklamę: tekst w obrazie'});
  expect(de.todo).toEqual([{area:'campaign',text:'Kampania nie powstała po 3 próbach: Meta odrzuciła reklamę: tekst w obrazie',action:'resume_campaign'}]);
  // „Wznów”: od razu kolejna próba (bez okna na wybór kreacji), Meta przyjmuje.
  reply=()=>undefined;
  await route(productId,{action:'resume',kind:'campaign',market_id:'de-DE'});
  expect((await finaleTick(minutes(201))).created).toEqual(['de-DE']);
  // Bez Strony marki: bramka z powodem, bez prób i bez wywołań startu.
  await baza().query('DELETE FROM facebook_pages WHERE product_id=$1',[productId]);
  await favorite('pl-PL');
  await finaleTick(minutes(202));
  await finaleTick(minutes(213));
  expect(validated().filter(b=>b.name.includes('_PL_'))).toEqual([]);
  const pl=(await baza().query("SELECT state,attempts,reason FROM product_finale_steps WHERE product_id=$1 AND target='pl-PL'",[productId])).rows[0];
  expect(pl).toEqual({state:'gate',attempts:0,reason:NO_BRAND_PAGE});
  const view=await finaleView(productId);
  expect(view.campaign.missing).toContain('page');
 });

 it('„Uruchom kampanię”: tylko potwierdzone kraje, budżet z potwierdzenia na zestaw, potem reklamy, zestaw i na końcu kampania, started_at; kraj dochodzący później czeka na kolejne kliknięcie',async()=>{
  const paused=(market:string,campaign:string)=>baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,budgets) VALUES($1,$2,$3,$4,'completed',5000,$5,$6,$7,$8,$9)",
   [randomUUID(),productId,ACC,'k'+randomUUID(),[asset[market]],{publish:false,adSets:[{name:market==='de-DE'?'KARDELO_DE_ZDJECIA':`Kardelo — ${market.slice(3)} — zdjęcia`}]},campaign,market,{image:5000}]);
  await paused('pl-PL','120000000201');await paused('de-DE','120000000202');
  reply=c=>c.path.endsWith('/campaigns/120000000202/hierarchy')?{adSets:[{adSet:{id:'120000000212',name:'KARDELO_DE_ZDJECIA',status:'PAUSED'},ads:[{id:'120000000222',status:'PAUSED'}]}]}
   :c.path.endsWith('/campaigns/120000000201/hierarchy')?{adSets:[{adSet:{id:'120000000211',name:'Kardelo — PL — zdjęcia',status:'PAUSED'},ads:[{id:'120000000221',status:'PAUSED'}]}]}:undefined;
  expect((await finaleView(productId)).campaign.paused.map(p=>p.market_id)).toEqual(['pl-PL','de-DE']);
  const r=await route(productId,{action:'launch',market_ids:['pl-PL','de-DE'],budgets:{'de-DE':{image:7000},'pl-PL':{image:5000}}});
  expect(r.data.result).toEqual([{market_id:'pl-PL',started:true,queued:false,at:null,error:null},{market_id:'de-DE',started:true,queued:false,at:null,error:null}]);
  const posts=calls.filter(c=>c.method==='POST').map(c=>[c.path.replace(`/bff/meta/accounts/${ACC}`,''),c.body??null]);
  expect(posts).toEqual([['/ads/120000000221/activate',null],['/adsets/120000000211/activate',null],['/campaigns/120000000201/activate',null],
   ['/adsets/120000000212/budget',{dailyBudget:7000}],['/ads/120000000222/activate',null],['/adsets/120000000212/activate',null],['/campaigns/120000000202/activate',null]]);
  expect((await baza().query('SELECT market_id,started_at IS NOT NULL AS started,budgets,daily_budget FROM meta_launches ORDER BY market_id DESC')).rows).toEqual([
   {market_id:'pl-PL',started:true,budgets:{image:5000},daily_budget:5000},{market_id:'de-DE',started:true,budgets:{image:7000},daily_budget:7000}]);
  expect(await stateOf()).toMatchObject({'pl-PL':'started','de-DE':'started'});
  // Kraj dochodzący później: powstaje wstrzymany i czeka; kliknięcie z innymi krajami go nie uruchamia.
  await paused('fr-BE','120000000203');
  expect((await finaleView(productId)).campaign.paused.map(p=>p.market_id)).toEqual(['fr-BE']);
  expect(await launchProductCampaigns(productId,{market_ids:['pl-PL']})).toEqual([{market_id:'pl-PL',started:false,queued:false,at:null,error:'Polska: kampania nie czeka na uruchomienie.'}]);
  expect((await baza().query("SELECT started_at FROM meta_launches WHERE market_id='fr-BE'")).rows[0].started_at).toBeNull();
  await expect(launchProductCampaigns(productId,{market_ids:['pl-PL'],budgets:{'pl-PL':{image:100}}})).rejects.toThrow();
 });

 // Start kampanii nie może kończyć się limitem zapytań: start kilku krajów naraz może dostać
 // „local rate limit… Retry after 1 seconds”, a kraj nie może zostać w połowie (kampania i zestaw włączone, część reklam).
 it('„Uruchom kampanię” jako zlecenie: krótki lokalny limit czeka w tym samym kliknięciu, przerwa Meta w połowie — kraj uruchamia się sam później od miejsca, w którym stanął',async()=>{
  const paused=(market:string,campaign:string)=>baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,budgets) VALUES($1,$2,$3,$4,'completed',5000,$5,$6,$7,$8,$9)",
   [randomUUID(),productId,ACC,'k'+randomUUID(),[asset[market]],{publish:false,adSets:[{name:`Kardelo — ${market.slice(3)} — zdjęcia`}]},campaign,market,{image:5000}]);
  await paused('pl-PL','120000000301');await paused('de-DE','120000000302');
  // Meta: stan obiektów zmieniany przez activate; PL zaczyna z kampanią i zestaw już włączone, jedna z trzech reklam.
  const status:Record<string,string>={'120000000301':'ACTIVE','120000000311':'ACTIVE','120000000321':'ACTIVE','120000000322':'PAUSED','120000000323':'PAUSED',
   '120000000302':'PAUSED','120000000312':'PAUSED','120000000324':'PAUSED','120000000325':'PAUSED'};
  const tree:Record<string,{set:string;ads:string[]}>={'120000000301':{set:'120000000311',ads:['120000000321','120000000322','120000000323']},'120000000302':{set:'120000000312',ads:['120000000324','120000000325']}};
  let local=1,meta:string|null='120000000325';
  reply=c=>{
   const h=/\/campaigns\/(\d+)\/hierarchy$/.exec(c.path);
   if(h){const t=tree[h[1]];return {campaign:{id:h[1],status:status[h[1]]},adSets:[{adSet:{id:t.set,name:`Kardelo — ${h[1].endsWith('1')?'PL':'DE'} — zdjęcia`,status:status[t.set]},ads:t.ads.map(id=>({id,status:status[id]}))}]};}
   const a=/\/(?:campaigns|adsets|ads)\/(\d+)\/activate$/.exec(c.path);
   if(a){
    if(local>0){local--;return Response.json({message:'Meta API local rate limit reached for account act_1. Retry after 1 seconds.'},{status:429});}
    if(meta===a[1])return Response.json({message:'Meta API rate limit reached for account act_1. Retry after 360 seconds.'},{status:429});
    status[a[1]]='ACTIVE';return {ok:true};
   }
   return undefined;
  };
  // DE: po pierwszej reklamie Meta blokuje konto na 6 min.
  const r=await launchProductCampaigns(productId,{market_ids:['pl-PL','de-DE']});
  expect(r[0]).toEqual({market_id:'pl-PL',started:true,queued:false,at:null,error:null});
  expect(r[1]).toMatchObject({market_id:'de-DE',started:false,queued:true,error:null});
  expect(Date.parse(r[1].at!)-Date.now()).toBeGreaterThan(5*60_000);
  const activated=()=>calls.filter(c=>c.method==='POST'&&c.path.endsWith('/activate')).map(c=>c.path.replace(`/bff/meta/accounts/${ACC}`,''));
  // PL: lokalny limit raz (czeka i ponawia), potem tylko dwie wstrzymane reklamy — kampania i zestaw już działały, nic nie włącza się drugi raz.
  expect(activated()).toEqual(['/ads/120000000322/activate','/ads/120000000322/activate','/ads/120000000323/activate','/ads/120000000324/activate','/ads/120000000325/activate']);
  expect(await stateOf()).toMatchObject({'pl-PL':'started','de-DE':'starting'});
  expect((await finaleView(productId)).campaign.paused).toEqual([]);
  // Przed końcem przerwy takt nic nie wysyła; po niej kończy DE od miejsca, w którym stanął: druga reklama, zestaw, na końcu kampania.
  calls=[];
  expect(await campaignStartTick()).toEqual({started:0,paused:0,errors:0});
  expect(activated()).toEqual([]);
  meta=null;
  await baza().query("UPDATE meta_launches SET start_request=jsonb_set(start_request,'{nextAt}',to_jsonb((now()-interval '1 second')::text)) WHERE market_id='de-DE'");
  expect(await campaignStartTick()).toEqual({started:1,paused:0,errors:0});
  expect(activated()).toEqual(['/ads/120000000325/activate','/adsets/120000000312/activate','/campaigns/120000000302/activate']);
  expect(await stateOf()).toMatchObject({'pl-PL':'started','de-DE':'started'});
  expect((await baza().query("SELECT market_id,started_at IS NOT NULL AS started,start_request->>'state' AS state FROM meta_launches ORDER BY market_id")).rows)
   .toEqual([{market_id:'de-DE',started:true,state:'done'},{market_id:'pl-PL',started:true,state:'done'}]);
 });

 it('„Uruchom kampanię”: błąd, który nie jest limitem, ponawia się sam, a po 3 próbach kraj wraca do wstrzymanych z powodem i znowu można go uruchomić',async()=>{
  await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,budgets) VALUES($1,$2,$3,$4,'completed',5000,$5,$6,'120000000401','pl-PL',$7)",
   [randomUUID(),productId,ACC,'k'+randomUUID(),[asset['pl-PL']],{publish:false,adSets:[{name:'Kardelo — PL — zdjęcia'}]},{image:5000}]);
  const tree={adSets:[{adSet:{id:'120000000411',name:'Kardelo — PL — zdjęcia',status:'PAUSED'},ads:[{id:'120000000421',status:'PAUSED'}]}]};
  reply=c=>c.path.endsWith('/hierarchy')?tree:c.path.endsWith('/activate')?Response.json({message:'Reklama odrzucona: tekst w obrazie'},{status:400}):undefined;
  const r=await launchProductCampaigns(productId,{market_ids:['pl-PL']});
  expect(r).toEqual([{market_id:'pl-PL',started:false,queued:true,at:expect.any(String),error:null}]);
  expect((await finaleView(productId)).campaign.markets.find(m=>m.market_id==='pl-PL')).toMatchObject({state:'starting',reason:'Serwer Meta: Reklama odrzucona: tekst w obrazie'});
  for(let i=0;i<2;i++){
   await baza().query("UPDATE meta_launches SET start_request=jsonb_set(start_request,'{nextAt}',to_jsonb((now()-interval '1 second')::text))");
   await campaignStartTick();
  }
  const view=await finaleView(productId);
  expect(view.campaign.markets.find(m=>m.market_id==='pl-PL')).toMatchObject({state:'paused',reason:'Serwer Meta: Reklama odrzucona: tekst w obrazie'});
  expect(view.campaign.paused.map(p=>p.market_id)).toEqual(['pl-PL']);
  reply=c=>c.path.endsWith('/hierarchy')?tree:undefined;
  expect(await launchProductCampaigns(productId,{market_ids:['pl-PL']})).toEqual([{market_id:'pl-PL',started:true,queued:false,at:null,error:null}]);
 });

 it('„Uruchom, gdy ruszy przecena”: kraj w fazie startowej czeka na przecenę swojego sklepu, kraj bez niej rusza od razu',async()=>{
  // DE: sklep od 3 dni po cenie regularnej — przecena (STORE_PROMO_AFTER_DAYS=7) za 4 dni; PL: cena bez planowanej przeceny.
  const de=(await baza().query("SELECT id FROM stores WHERE market->>'id'='de-DE' AND payment_mode='live'")).rows[0].id;
  await baza().query("INSERT INTO autonomous_store_builds(build_id,source,source_product_id,product_id,test_store_id,live_store_id,offer) VALUES($1,'ai',$2,$3,$4,$4,$5)",
   [randomUUID(),productId,commerceId,de,{unit_amount:2399,regular_amount:3199,currency:'eur'}]);
  await baza().query("INSERT INTO store_price_history(store_id,mode,unit_amount,regular_amount,currency,source,valid_from) VALUES($1,'live',3199,NULL,'eur','publish',now()-interval '3 days')",[de]);
  for(const [m,c] of [['pl-PL','120000000601'],['de-DE','120000000602']])
   await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,budgets) VALUES($1,$2,$3,$4,'completed',5000,$5,$6,$7,$8,$9)",
    [randomUUID(),productId,ACC,'k'+randomUUID(),[asset[m]],{publish:false,adSets:[{name:'Kardelo — zdjęcia'}]},c,m,{image:5000}]);
  const tree={adSets:[{adSet:{id:'120000000611',name:'Kardelo — zdjęcia',status:'PAUSED'},ads:[{id:'120000000621',status:'PAUSED'}]}]};
  reply=c=>c.path.endsWith('/hierarchy')?tree:undefined;
  const paused=(await finaleView(productId)).campaign.paused;
  const promo=paused.find(p=>p.market_id==='de-DE')!.promo_at!;
  expect(Math.abs(Date.parse(promo)-(Date.now()+4*86_400_000))).toBeLessThan(5*60_000);
  expect(paused.find(p=>p.market_id==='pl-PL')!.promo_at).toBeNull();
  const r=await launchProductCampaigns(productId,{market_ids:['pl-PL','de-DE'],after_promo:true});
  expect(r[0]).toEqual({market_id:'pl-PL',started:true,queued:false,at:null,error:null});
  expect(r[1]).toMatchObject({market_id:'de-DE',started:false,queued:true,error:null});
  expect(Date.parse(r[1].at!)-Date.parse(promo)).toBe(3*60_000);
  expect((await finaleView(productId)).campaign.markets.find(m=>m.market_id==='de-DE')).toMatchObject({state:'starting',reason:'Czeka na przecenę w sklepie',at:r[1].at});
  // Do przeceny takt nic nie wysyła; bez opcji ten sam kraj ruszyłby od razu.
  calls=[];expect(await campaignStartTick()).toMatchObject({started:0});
  expect(calls.filter(c=>c.method==='POST')).toEqual([]);
 });
});
