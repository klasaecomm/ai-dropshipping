// Kampanie z panelu na prawdziwym PostgreSQL: zestaw wideo i zestaw zdjęć z osobnymi budżetami, nowy zestaw
// w istniejącej kampanii z uzgodnieniem zgubionej odpowiedzi oraz automat wyłączania zestawów. Meta (BFF) jest atrapą fetch.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {NO_BRAND_PAGE,appendAdSet,appendStatus,launchOptions,launchStatus,launchTick,startLaunch} from './meta-launch';
import {setStatus} from './meta-ads';
import {getProduct} from './workflow';
import {autostopTick,campaignAppView,saveAutostopRules} from './meta-autostop';
import {clearMetaAccountCache} from './meta-link';
import {supplierUnpaidCount} from './commerce-routes';
import {metaApi} from './meta-routes';
import {INSIGHT_WINDOWS,metaInsightsTick} from './meta-insights';
import {campaignStateTick,storedCampaignStates} from './campaign-state';
import {attentionItems} from './operator-attention';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000c1',searchId='00000000-0000-4000-8000-0000000000c2';
const commerceId='00000000-0000-4000-8000-0000000000c3',storeId='00000000-0000-4000-8000-0000000000c4';
const ACC='00000000-0000-4000-8000-0000000000ac',CAMPAIGN='120000000001';
const img='00000000-0000-4000-8000-0000000000a1',vid='00000000-0000-4000-8000-0000000000a2';
const PAGE='1000000000000102';
type Call={method:string;path:string;body:any};
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
// Atrapa wyników Meta (exchange: from/to/level): wiersze poziomu zapytania z dni okna; poziom wiersza — adId → reklama, adsetId → zestaw.
const levelOf=(r:any)=>r.adId?'ad':r.adsetId?'adset':'campaign';
const insightsFor=(rows:any[],c:Call)=>{const q=new URL('http://x'+c.path).searchParams;
  return rows.filter(r=>levelOf(r)===q.get('level')&&r.dateStart>=q.get('from')!&&r.dateStart<=q.get('to')!).map(r=>({dateStop:r.dateStart,campaignId:CAMPAIGN,...r}));};
// Wyniki do bazy jak krok workera (meta-insights.ts) — wszystkie zaległe okna naraz.
const syncInsights=(now=new Date())=>metaInsightsTick({now,budget:99});

describe.skipIf(!enabled)('kampanie z panelu',()=>{
  let calls:Call[]=[],route:(c:Call)=>unknown=()=>({});
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  afterAll(async()=>{await closeDb();});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE meta_campaign_state,meta_insight_rows,meta_insight_days,meta_insight_sync,meta_autostop_decisions,meta_autostop_adsets,meta_autostop_rules,meta_autostop_state,meta_adset_appends,meta_launches,store_orders,stores,autonomous_product_map,commerce_products,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,7,'Kompresor','k','k','example.com/k','https://example.com/k','https://example.com/s',30,'Konkurent','{}','p','r','r','n')",[productId,searchId]);
    const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now()) RETURNING id",
      [randomUUID(),productId,{creatives:[{asset_id:img,source_ad_id:'1',review:{publication_ready:true},copy_pl:{headline:'Opona w 3 minuty',primary_text:'Bez stacji'}},{asset_id:vid,source_ad_id:'2',review:{publication_ready:true},copy_pl:{headline:'Pompuje sama'}}]}])).rows[0].id;
    for(const [id,mime] of [[img,'image/png'],[vid,'video/mp4']])await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,$3,'generated','k',$4,10,$5,'x')",[id,productId,session,mime,(id===img?'a':'b').repeat(64)]);
    // Nasza zatwierdzona marka: kampania idzie pod nią, nigdy pod marką konkurencji z brand_name.
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),productId,{name:'Kardelo',approval:{status:'approved'}}]);
    // Gotowa Strona marki produktu: bez niej kampania ani zestaw nie ruszą.
    await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,page_url,content_version) VALUES($1,'Konkurent','ready',$2,'https://www.facebook.com/profile.php?id=61500000000002',1)",[productId,PAGE]);
    await baza().query("INSERT INTO commerce_products(id,name) VALUES($1,'Kompresor')",[commerceId]);
    await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[productId,commerceId]);
    await baza().query("INSERT INTO stores(id,product_id,payment_mode,live_url,status,autonomous_offer) VALUES($1,$2,'live','https://kardelo.example/','complete',$3)",[storeId,commerceId,{unit_amount:13999,currency:'pln',cogs_amount:3500}]);
    calls=[];route=()=>({});
    vi.stubEnv('META_BFF_URL','http://bff.test');vi.stubEnv('META_ACCOUNT_ID',ACC);clearMetaAccountCache();
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
      const u=new URL(String(url)),c={method:init?.method??'GET',path:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):undefined};calls.push(c);
      if(c.path===`/bff/meta/accounts/${ACC}`)return Response.json({id:ACC,name:'Konto',pixelId:'px1',pageId:'pg1',currency:'PLN',status:'ACTIVE',timezone:'Europe/Warsaw'});
      const r=await route(c);return r instanceof Response?r:Response.json(r??{});
    }));
  });
  const launchRow=(created=new Date(Date.now()-2*86400_000))=>baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,created_at) VALUES($1,$2,$3,$4,'completed',10000,$5,'{}',$6,$7) RETURNING id",
    [randomUUID(),productId,ACC,'k'+randomUUID(),[img,vid],CAMPAIGN,created]).then(r=>r.rows[0].id as string);

  it('wyniki reklam: „7 dni” razem z dziś z bazy — ekran nie pyta Meta, odczyt robi worker oknami',async()=>{
    const week=new Date(today+'T12:00:00Z');week.setUTCDate(week.getUTCDate()-6);const from=week.toISOString().slice(0,10);
    const rows=[{dateStart:today,adId:'120000000051',spend:'40.5',impressions:'800',clicks:'20',purchases:'0',purchaseValue:'0'},
      {dateStart:from,adId:'120000000051',spend:'9.5',impressions:'200',clicks:'5',purchases:'0',purchaseValue:'0'},
      {dateStart:today,adId:'120000000052',campaignId:'120000000999',spend:'7',impressions:'70',clicks:'1'}];
    route=c=>c.path.includes('/campaign-insights')?insightsFor(rows,c):{};
    const ask=async()=>(await metaApi(new Request(`http://panel.test/api/meta/ad-results?accountId=${ACC}&campaignId=${CAMPAIGN}&preset=last_7d`)))!;
    // Przed pierwszym odczytem workera — komunikat, nie zera i nie zapytanie do Meta.
    const before=await ask();expect(before.status).toBe(200);expect(await before.json()).toEqual({ads:null,asOf:null,pending:expect.stringContaining('wczytują się w tle')});
    expect(calls.some(c=>c.path.includes('/campaign-insights'))).toBe(false);
    const t=new Date();
    expect(await syncInsights(t)).toMatchObject({accounts:1,fetched:9,errors:[]});
    // Okna: dziś i wczoraj, tydzień, 31 dni — każde najwyżej 31 dni (limit exchange'u), na każdym poziomie.
    const asked=calls.filter(c=>c.path.includes('/campaign-insights')).map(c=>Object.fromEntries(new URL('http://x'+c.path).searchParams));
    expect(asked).toHaveLength(9);
    expect(new Set(asked.map(q=>`${q.level}:${q.from}:${q.to}`)).size).toBe(9);
    expect(asked.find(q=>q.level==='ad'&&q.to===today)).toMatchObject({from:new Date(Date.parse(today)-INSIGHT_WINDOWS[0].back*86400_000).toISOString().slice(0,10)});
    calls=[];
    const data=await (await ask()).json();
    expect(data.ads).toEqual({'120000000051':expect.objectContaining({spend:50,impressions:1000,clicks:25})});
    expect(data.asOf).toBe(t.toISOString());
    expect(calls.some(c=>c.path.includes('/campaign-insights'))).toBe(false);
    // Następny przebieg w ciągu 5 min nie pyta Meta; po 5 min — tylko dziś i wczoraj.
    expect(await syncInsights(new Date(t.getTime()+60_000))).toMatchObject({fetched:0});
    calls=[];expect(await syncInsights(new Date(t.getTime()+5*60_000))).toMatchObject({fetched:3,errors:[]});
    expect(calls.filter(c=>c.path.includes('/campaign-insights')).every(c=>c.path.includes(`&to=${today}&`))).toBe(true);
  });
  it('wyniki w bazie: przerwa Meta zostawia ostatnie dane z błędem i odsuwa odczyty, nowy dzień zastępuje stare wiersze okna',async()=>{
    let rows:any[]=[{dateStart:today,spend:'10',impressions:'100',clicks:'2',purchases:'0',purchaseValue:'0'},{dateStart:today,adId:'120000000051',spend:'10'},{dateStart:today,adsetId:'120000000101',spend:'10'}];
    let down=false;
    route=c=>c.path.includes('/command-center/campaigns')?{items:[{id:CAMPAIGN,name:'Kardelo',status:'ACTIVE'}]}
      :c.path.includes('/campaign-insights')?(down?Response.json({message:'User request limit reached'},{status:429}):insightsFor(rows,c)):{};
    const view=async()=>(await (await metaApi(new Request(`http://panel.test/api/meta/campaigns?accountId=${ACC}&preset=today`)))!.json());
    // Konto bez kampanii z panelu trafia do odświeżania, gdy ekran je pokaże (wcześniej worker nie woła nawet exchange'u).
    calls=[];expect(await syncInsights()).toMatchObject({accounts:0,fetched:0});expect(calls).toEqual([]);
    expect(await view()).toMatchObject({results:null,resultsError:expect.stringContaining('wczytują się w tle')});
    const t=new Date();await syncInsights(t);
    expect(await view()).toMatchObject({resultsError:null,results:{metaAsOf:t.toISOString(),metaError:null},campaigns:[{id:CAMPAIGN,results:{spend:10}}]});
    // Meta blokuje: jeden nieudany odczyt, konto czeka 2 min; panel dalej pokazuje 10 zł z ostatniego odczytu i powód.
    down=true;calls=[];
    expect(await syncInsights(new Date(t.getTime()+5*60_000))).toMatchObject({fetched:1,errors:[expect.stringContaining('User request limit reached')]});
    expect(await syncInsights(new Date(t.getTime()+6*60_000))).toMatchObject({fetched:0,waiting:1});
    expect(calls.filter(c=>c.path.includes('/campaign-insights'))).toHaveLength(1);
    expect(await view()).toMatchObject({resultsError:null,results:{metaAsOf:t.toISOString(),metaError:expect.stringContaining('User request limit reached')},campaigns:[{results:{spend:10}}]});
    // Po przerwie: świeży odczyt zastępuje wiersze dnia (reklama bez emisji znika), błąd znika.
    down=false;rows=[{dateStart:today,spend:'25',impressions:'300',clicks:'4',purchases:'1',purchaseValue:'139.99'}];
    const later=new Date(t.getTime()+8*60_000);
    expect(await syncInsights(later)).toMatchObject({fetched:3,errors:[]});
    expect(await view()).toMatchObject({results:{metaAsOf:later.toISOString(),metaError:null},campaigns:[{results:{spend:25,purchases:1}}]});
    expect((await baza().query("SELECT level,count(*)::int AS n FROM meta_insight_rows WHERE day=$1 GROUP BY level ORDER BY level",[today])).rows).toEqual([{level:'campaign',n:1}]);
  });
  it('lista Kampanie: nazwa produktu kampanii z panelu do filtra „Produkt” i linku',async()=>{
    await launchRow();
    route=c=>c.path.includes('/command-center/campaigns')?{items:[{id:CAMPAIGN,name:'Kardelo — sprzedaż',status:'PAUSED'},{id:'120000000999',name:'Obca',status:'ACTIVE'}]}:{};
    const data=await (await metaApi(new Request(`http://panel.test/api/meta/campaigns?accountId=${ACC}&preset=last_7d`)))!.json();
    expect(data.campaigns.map((c:any)=>c.id)).toEqual([CAMPAIGN,'120000000999']);
    expect(data.app.campaigns[CAMPAIGN].productId).toBe(productId);
    expect(data.products).toEqual([{id:productId,name:'Kompresor'}]);
  });
  it('faktyczny stan: kampania z zestawem zatrzymanym przez automat nie jest „Aktywna” ani „działająca”; stan w bazie; odrzucone reklamy po 30 min w „Wymaga uwagi”',async()=>{
    await launchRow();
    await baza().query("UPDATE meta_launches SET started_at=now()-interval '1 day'");
    // Automat wstrzymał jedyny zestaw: kampania w Meta dalej ACTIVE, zestaw PAUSED, reklamy ADSET_PAUSED.
    await baza().query("INSERT INTO meta_autostop_adsets(adset_id,account_id,campaign_id,window_from,paused_at) VALUES('120000000101',$1,$2,now()-interval '2 days',now()-interval '1 hour')",[ACC,CAMPAIGN]);
    await baza().query("INSERT INTO meta_autostop_decisions(adset_id,campaign_id,account_id,action,rule,result,reason) VALUES('120000000101',$1,$2,'pause','low_roas','paused','ROAS 0,50 poniżej progu 3,00 po wydaniu 60,00 zł (≥ 3× ceny).')",[CAMPAIGN,ACC]);
    let set={id:'120000000101',name:'Z',status:'PAUSED',effectiveStatus:'PAUSED',dailyBudget:5000},ad={id:'120000000111',name:'R',status:'ACTIVE',effectiveStatus:'ADSET_PAUSED'};
    const campaign={id:CAMPAIGN,name:'KARDELO_PL_SPRZEDAZ',status:'ACTIVE',effectiveStatus:'ACTIVE',dailyBudget:null};
    route=c=>c.path.includes('/command-center/campaigns')?{items:[campaign]}:c.path.endsWith('/hierarchy')?{campaign,adSets:[{adSet:set,ads:[ad]}]}:{};
    const data=await (await metaApi(new Request(`http://panel.test/api/meta/campaigns?accountId=${ACC}&preset=last_7d`)))!.json();
    expect(data.campaigns[0].delivery).toMatchObject({state:'autostop',label:'Zatrzymana przez automat',running:false,runningBudget:0,note:expect.stringContaining('ROAS 0,50')});
    expect(data.campaigns[0].adSets[0].delivery).toMatchObject({state:'autostop',label:'Zatrzymany przez automat'});
    expect((await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)).toMatchObject({state:'autostop',running:false,attention:false});
    // Zatrzymanie przez automat to decyzja, nie awaria — bez alertu.
    expect((await attentionItems()).some(i=>i.key.startsWith('campaign-state:'))).toBe(false);
    // Operator wznawia zestaw, a reklamy Meta odrzuca: krok workera zapisuje „Reklamy odrzucone”; alert dopiero po 30 min w tym stanie.
    set={...set,status:'ACTIVE',effectiveStatus:'ACTIVE'};ad={...ad,effectiveStatus:'DISAPPROVED'};
    await baza().query('UPDATE meta_autostop_adsets SET paused_at=NULL');
    expect(await campaignStateTick(Date.now()+10*60_000)).toMatchObject({saved:1,errors:[]});
    expect((await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)).toMatchObject({state:'rejected',label:'Reklamy odrzucone',attention:true});
    expect((await attentionItems()).some(i=>i.key.startsWith('campaign-state:'))).toBe(false);
    await baza().query("UPDATE meta_campaign_state SET since=now()-interval '31 minutes',attention_since=now()-interval '31 minutes'");
    expect((await attentionItems()).find(i=>i.key===`campaign-state:${CAMPAIGN}:rejected`)).toMatchObject({severity:'warning',title:expect.stringContaining('reklamy odrzucone'),panel:`#/products/${productId}/campaign`});
    // Zmiana przyczyny (odrzucone → wszystkie reklamy wstrzymane) nie zeruje czasu bez emisji: alert od razu z nową przyczyną.
    ad={...ad,status:'PAUSED',effectiveStatus:'PAUSED'};
    await campaignStateTick(Date.now()+15*60_000);
    expect((await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)).toMatchObject({state:'no_ads',attention:true});
    expect((await attentionItems()).find(i=>i.key===`campaign-state:${CAMPAIGN}:no_ads`)).toBeTruthy();
    // Błąd odczytu hierarchii na ekranie: bez stanu (nie „bez reklam”) i bez nadpisania ostatniego znanego.
    const before=(await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)!.checked_at;
    route=c=>c.path.includes('/command-center/campaigns')?{items:[campaign]}:c.path.endsWith('/hierarchy')?Response.json({message:'Meta nie odpowiada'},{status:502}):{};
    const broken=await (await metaApi(new Request(`http://panel.test/api/meta/campaigns?accountId=${ACC}&preset=last_7d`)))!.json();
    expect(broken.campaigns[0].delivery).toBeUndefined();
    expect((await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)).toMatchObject({state:'no_ads',checked_at:before});
    // Kampania usunięta w Meta (brak w kopii exchange) — archiwum, nie „działa”.
    route=c=>c.path.endsWith('/hierarchy')?Response.json({status:'NOT_FOUND',message:'Meta campaign not found in local cache'},{status:404}):{};
    expect(await campaignStateTick(Date.now()+25*60_000)).toMatchObject({saved:1});
    expect((await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)).toMatchObject({state:'archived',running:false});
  });
  it('kampania włączona poza panelem (Menedżer reklam) przestaje czekać na start',async()=>{
    await launchRow();
    const campaign={id:CAMPAIGN,name:'K',status:'ACTIVE',effectiveStatus:'ACTIVE',dailyBudget:8000};
    route=c=>c.path.endsWith('/hierarchy')?{campaign,adSets:[{adSet:{id:'120000000101',status:'ACTIVE',effectiveStatus:'ACTIVE'},ads:[{id:'120000000111',status:'ACTIVE',effectiveStatus:'ACTIVE'}]}]}:{};
    expect((await baza().query('SELECT started_at FROM meta_launches')).rows[0].started_at).toBeNull();
    await campaignStateTick(Date.now()+45*60_000);
    expect((await storedCampaignStates([CAMPAIGN])).get(CAMPAIGN)).toMatchObject({state:'active',running:true});
    expect((await baza().query('SELECT started_at FROM meta_launches')).rows[0].started_at).not.toBeNull();
    // Działa, a sklep sprzedaje — bez alertu; sklep zdjęty z publikacji — pilne „wydaje, a sklep nie sprzedaje”.
    expect((await attentionItems()).some(i=>i.key.startsWith('campaign-store:'))).toBe(false);
    await baza().query('UPDATE stores SET live_url=NULL WHERE id=$1',[storeId]);
    expect((await attentionItems()).find(i=>i.key===`campaign-store:${CAMPAIGN}`)).toMatchObject({severity:'urgent',text:expect.stringContaining('nie jest opublikowany')});
  });
  it('bez naszej marki kampania nie rusza — nigdy pod marką konkurencji z brand_name',async()=>{
    await baza().query("DELETE FROM app_sessions WHERE product_id=$1 AND stage='brand'",[productId]);
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:{};
    expect((await launchOptions(productId,'pl-PL')).product.brand).toBeNull();
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).rejects.toThrow('pod naszą marką');
    expect(calls.some(c=>c.path.includes('/launch/full'))).toBe(false);
    expect((await baza().query('SELECT count(*)::int AS n FROM meta_launches')).rows[0].n).toBe(0);
  });
  it('start: zestaw wideo i zestaw zdjęć z własnymi budżetami na rynek z formularza',async()=>{
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:c.path.endsWith('/launch/full/validate')?{valid:true}:c.path.endsWith('/launch/full/async')?{requestId:'req-1'}:{};
    const launch=await startLaunch({productId,assetIds:[img,vid],budgets:{video:6000,image:4000},requestId:randomUUID(),marketId:'pl-PL'});
    expect(launch).toMatchObject({status:'accepted',marketId:'pl-PL',dailyBudget:10000,budgets:{video:6000,image:4000},creativeCount:2});
    const sent=calls.find(c=>c.path.endsWith('/launch/full/async'))!.body;
    // Reklamy ze Strony marki produktu — także w sprawdzeniu przed startem.
    expect(sent.pageId).toBe(PAGE);expect(calls.find(c=>c.path.endsWith('/launch/full/validate'))!.body.pageId).toBe(PAGE);
    // Nazwy kodowane (meta-naming.ts): kampania, zestawy i reklamy z DNA kreacji (tu kopie reklam konkurencji 1 i 2).
    expect(sent.name).toBe(`KARDELO_PL_SPRZEDAZ_${today}`);
    expect(sent.adSets.map((s:any)=>[s.name,s.dailyBudget])).toEqual([['KARDELO_PL_WIDEO',6000],['KARDELO_PL_ZDJECIA',4000]]);
    expect(sent.ads.map((a:any)=>[a.name,a.adSetName])).toEqual([[`KARDELO_PL_K1_KOPIA_ZDJ_BRAK_BRAK_BRAK_BRAK_${today}`,'KARDELO_PL_ZDJECIA'],[`KARDELO_PL_K2_KOPIA_WIDEO_BRAK_BRAK_BRAK_BRAK_${today}`,'KARDELO_PL_WIDEO']]);
    // Domyślnie wstrzymana: exchange tworzy wszystko jako PAUSED; publish=true tylko po „Uruchom od razu”.
    expect(sent.publish).toBe(false);expect(launch).toMatchObject({activate:false,startedAt:null});
    expect(await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL',activate:true})).toMatchObject({status:'accepted',activate:true});
    expect(calls.filter(c=>c.path.endsWith('/launch/full/async')).map(c=>c.body.publish)).toEqual([false,true]);
    // Rynek bez opublikowanego sklepu nie startuje (nie wraca po cichu do PL).
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'de-DE'})).rejects.toThrow('Niemcy');
  });

  it('nowy zestaw w istniejącej kampanii: zlecenie przed wywołaniem, ten sam requestId bez drugiego zestawu',async()=>{
    const launchId=await launchRow();
    // Ta sama kreacja jest już w kampanii: nowa reklama dostaje -2 w polu KREACJA (nazwy niepowtarzalne w kampanii).
    route=c=>c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000011',name:'KARDELO_PL_WIDEO',status:'ACTIVE'},ads:[{id:'120000000012',name:`KARDELO_PL_K1_KOPIA_ZDJ_BRAK_BRAK_BRAK_BRAK_${today}`,status:'ACTIVE'}]}]}
      :c.path===`/bff/meta/accounts/${ACC}/campaigns/${CAMPAIGN}/adsets`?{adSet:{id:'120000000099',name:c.body.name},ads:[{id:'1'}],failures:[]}:{};
    const requestId=randomUUID();
    const a=await appendAdSet({launchId,assetIds:[img],dailyBudget:5000,requestId});
    expect(a).toMatchObject({status:'completed',adSetId:'120000000099',dailyBudget:5000,creativeCount:1});
    const post=calls.filter(c=>c.method==='POST'&&c.path.endsWith(`/campaigns/${CAMPAIGN}/adsets`));
    expect(post).toHaveLength(1);
    expect(post[0].body).toMatchObject({name:expect.stringMatching(/^KARDELO_PL_ZDJECIA_\d{4}-\d{2}-\d{2}-\d{4}$/),countries:['PL'],dailyBudget:5000,status:'PAUSED',pageId:PAGE,
      optimizationGoal:'OFFSITE_CONVERSIONS',promotedObjectJson:'{"pixel_id":"px1","custom_event_type":"PURCHASE"}'});
    expect(post[0].body.ads[0].name).toBe(`KARDELO_PL_K1-2_KOPIA_ZDJ_BRAK_BRAK_BRAK_BRAK_${today}`);
    expect(post[0].body.ads[0]).toMatchObject({productId,creative:{format:'SINGLE_IMAGE',libraryCreativeId:img,renderUrl:`/api/assets/${img}`,checksum:'a'.repeat(64),cta:'SHOP_NOW',
      headline:'Opona w 3 minuty',landingUrl:'https://kardelo.example/?utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}'}});
    expect(await appendAdSet({launchId,assetIds:[img],dailyBudget:5000,requestId})).toMatchObject({id:a.id,status:'completed'});
    expect(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/adsets'))).toHaveLength(1);
    // Kampania spoza panelu albo niegotowa — odmowa.
    await expect(appendAdSet({launchId:randomUUID(),assetIds:[img],dailyBudget:5000,requestId:randomUUID()})).rejects.toThrow('uruchomionej z panelu');
    // „Uruchom zestaw od razu” — tylko wtedy ACTIVE.
    await appendAdSet({launchId,assetIds:[img],dailyBudget:5000,requestId:randomUUID(),activate:true});
    expect(calls.filter(c=>c.method==='POST'&&c.path.endsWith(`/campaigns/${CAMPAIGN}/adsets`)).map(c=>c.body.status)).toEqual(['PAUSED','ACTIVE']);
  });

  // Start kończy serwer, nie otwarty ekran (dotąd tylko ekran odpytywał exchange co 4 s, mówiąc „Możesz zamknąć”).
  it('worker kończy start bez ekranu: ponowienie exchange to jeszcze nie koniec, zakończony trafia pod automat, „Wznów” to start; przerwany przed zleceniem → nieudany',async()=>{
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:c.path.endsWith('/launch/full/validate')?{valid:true}:c.path.endsWith('/launch/full/async')?{requestId:'req-9'}:{};
    const launch=await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'});
    expect(launch).toMatchObject({status:'accepted',activate:false});
    // Limit Meta w trakcie: exchange potwierdził pauzę i sam ponowi za minutę — panel czeka, nie ogłasza porażki.
    let request:any={requestId:'req-9',status:'FAILED',currentStep:'CREATE_ADS',metaCampaignId:CAMPAIGN,compensationStatus:'COMPLETED',retryAttempts:0,
      nextRetryAt:new Date(Date.now()+60_000).toISOString(),errorMessage:'Meta API rate limit reached'};
    route=c=>c.path===`/bff/meta/accounts/${ACC}/launch/full/req-9`?request:c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000201',status:'PAUSED'},ads:[{id:'120000000301',status:'PAUSED'}]}]}:{};
    expect(await launchTick()).toMatchObject({checked:1,completed:0,guarded:0,errors:[]});
    expect((await baza().query('SELECT status,meta_campaign_id,error,exchange_state FROM meta_launches WHERE id=$1',[launch.id])).rows[0]).toMatchObject({status:'processing',meta_campaign_id:CAMPAIGN,error:null,
      exchange_state:expect.objectContaining({status:'FAILED',step:'CREATE_ADS',compensation:'COMPLETED',nextRetryAt:request.nextRetryAt})});
    request={...request,status:'COMPLETED',currentStep:'COMPLETED',nextRetryAt:null,retryAttempts:1};
    expect(await launchTick()).toMatchObject({checked:1,completed:1});
    expect(await launchStatus(launch.id)).toMatchObject({status:'completed',metaCampaignId:CAMPAIGN,activate:false,startedAt:null});
    // Zakończony nie jest już odpytywany.
    calls=[];expect(await launchTick()).toMatchObject({checked:0});expect(calls).toEqual([]);
    // Pod automatem od razu (zestawy wstrzymane — bez oceny i bez pauzy); panel widzi „czeka na start”.
    expect(await autostopTick()).toMatchObject({checked:0,paused:0,errors:[]});
    expect(calls.some(c=>c.path.endsWith(`/campaigns/${CAMPAIGN}/hierarchy`))).toBe(true);
    expect((await campaignAppView([CAMPAIGN])).campaigns[CAMPAIGN].launch).toEqual({status:'completed',activate:false,startedAt:null,error:null,guard:null,issue:null});
    expect(await getProduct(productId)).toMatchObject({campaign_status:'completed',campaign_id:CAMPAIGN,campaign_waiting:true});
    // Pierwsze „Wznów” w Kampaniach budzi zestaw i reklamę i zapisuje start.
    expect(await setStatus(ACC,'campaign',CAMPAIGN,'activate')).toEqual({ok:true,woken:{adSets:1,ads:1}});
    expect((await campaignAppView([CAMPAIGN])).campaigns[CAMPAIGN].launch.startedAt).toEqual(expect.any(Date));
    expect((await getProduct(productId)).campaign_waiting).toBe(false);
    // Start sprzed 20 min zawieszony na sprawdzaniu, a exchange nie zna zlecenia → nic nie powstało.
    const stuck=(await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,updated_at) VALUES($1,$2,$3,'k-stuck','validating',5000,$4,'{}',now()-interval '20 minutes') RETURNING id",
      [randomUUID(),productId,ACC,[img]])).rows[0].id;
    const fresh=(await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload) VALUES($1,$2,$3,'k-fresh','validating',5000,$4,'{}') RETURNING id",
      [randomUUID(),productId,ACC,[img]])).rows[0].id;
    route=c=>c.path.includes('/launch/full/by-key?idempotencyKey=')?{launch:null}:{};
    calls=[];await launchTick();
    expect(calls.map(c=>c.path)).toEqual([`/bff/meta/accounts/${ACC}/launch/full/by-key?idempotencyKey=k-stuck`]);
    expect(await launchStatus(stuck)).toMatchObject({status:'failed',error:expect.stringContaining('nic nie powstało')});
    expect(await launchStatus(fresh)).toMatchObject({status:'validating'});
  });

  // Start „failed” po limicie Meta, pauza kompensacyjna exchange'u też padła, kampania wydawała poza automatem.
  // Exchange odmówił przyjęcia zlecenia (409 po 18 s — nie sprawdził Strony przez lokalny limit zapytań), a panel
  // zapisał start jako „w toku”. Exchange nie znał klucza, więc kampania „tworzyła się” bez końca i blokowała kolejne próby.
  it('odmowa przyjęcia zlecenia (4xx) to odrzucona próba z powodem; start „w toku”, którego exchange nie zna, kończy się po 15 min',async()=>{
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:c.path.endsWith('/launch/full/validate')?{valid:true}
      :c.path.endsWith('/launch/full/async')?Response.json({code:'INVALID_STATE',message:'Meta chwilowo ogranicza zapytania z tego konta reklamowego.'},{status:409}):{};
    const refused=await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'});
    expect(refused).toMatchObject({status:'rejected',error:'Serwer Meta: Meta chwilowo ogranicza zapytania z tego konta reklamowego.'});
    // Odrzucona próba jest skończona: worker o nią nie pyta, a produkt może dostać następną.
    calls=[];expect(await launchTick()).toMatchObject({checked:0});expect(calls).toEqual([]);
    // Brak odpowiedzi serwera (504) nadal zostaje w toku do uzgodnienia po kluczu…
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:c.path.endsWith('/launch/full/validate')?{valid:true}
      :c.path.endsWith('/launch/full/async')?Response.json({message:'timeout'},{status:504}):c.path.includes('/launch/full/by-key?idempotencyKey=')?{launch:null}:{};
    const lost=await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'});
    expect(lost).toMatchObject({status:'processing',error:'Serwer Meta: timeout'});
    expect(await launchTick()).toMatchObject({checked:1,completed:0});
    expect(await launchStatus(lost.id)).toMatchObject({status:'processing'});
    // …ale po 15 min od utworzenia exchange, który nie zna klucza, niczego nie przyjął — koniec z powodem, nie wieczne „tworzy się”.
    await baza().query("UPDATE meta_launches SET created_at=now()-interval '20 minutes' WHERE id=$1",[lost.id]);
    expect(await launchTick()).toMatchObject({checked:1,completed:0});
    expect(await launchStatus(lost.id)).toMatchObject({status:'failed',error:expect.stringContaining('nic nie powstało')});
    // Start z numerem zlecenia nie wygasa po czasie: o jego końcu mówi tylko exchange.
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:c.path.endsWith('/launch/full/validate')?{valid:true}
      :c.path.endsWith('/launch/full/async')?{requestId:'req-slow'}:c.path.endsWith('/launch/full/req-slow')?{requestId:'req-slow',status:'PROCESSING'}:{};
    const slow=await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'});
    await baza().query("UPDATE meta_launches SET created_at=now()-interval '20 minutes' WHERE id=$1",[slow.id]);
    await launchTick();
    expect(await launchStatus(slow.id)).toMatchObject({status:'processing'});
  });

  it('nieudany start z kampanią w Meta: worker raz ją sprawdza — działającą bez potwierdzonej pauzy wstrzymuje, wstrzymanej nie rusza; automat pilnuje jej zestawów',async()=>{
    const failed=async(campaign:string)=>(await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,exchange_request_id,error,created_at) VALUES($1,$2,$3,$4,'failed',5000,$5,$6,$7,$8,'Meta API rate limit reached for account act_1. Retry after 1800 seconds.',now()-interval '2 days') RETURNING id",
      [randomUUID(),productId,ACC,'k'+randomUUID(),[img],{publish:true},campaign,'req-'+campaign])).rows[0].id as string;
    const active=await failed('120000000501'),paused=await failed('120000000502');
    const state:Record<string,string>={'120000000501':'ACTIVE','120000000502':'PAUSED'};
    route=c=>{
      const r=c.path.match(/\/launch\/full\/req-(\d+)$/);if(r)return {requestId:'req-'+r[1],status:'FAILED',metaCampaignId:r[1],compensationStatus:'FAILED',compensationMessage:'Failed to confirm pause for CAMPAIGN',nextRetryAt:null};
      const g=c.path.match(/\/campaigns\/(\d+)$/);if(g&&c.method==='GET')return {id:g[1],status:state[g[1]]};
      const s=c.path.match(/\/campaigns\/(\d+)\/pause$/);if(s){state[s[1]]='PAUSED';return {status:'PAUSED'};}
      if(c.path.endsWith('/activate'))throw Error('nic nie włącza kampanii z nieudanego startu');
      if(c.path.endsWith('/hierarchy'))return {adSets:[{adSet:{id:c.path.includes('/120000000501/')?'120000000511':'120000000512',status:'ACTIVE'}}]};
      if(c.path.includes('/campaign-insights?'))return insightsFor([{dateStart:today,adsetId:'120000000511',campaignId:'120000000501',spend:'150.00',purchases:'0'}],c);
      return c.path.endsWith('/pause')?{status:'PAUSED'}:{};
    };
    expect(await launchTick()).toMatchObject({guarded:2,paused:1,errors:[]});
    expect(calls.filter(c=>c.method==='POST').map(c=>c.path)).toEqual([`/bff/meta/accounts/${ACC}/campaigns/120000000501/pause`]);
    expect(await launchStatus(active)).toMatchObject({status:'failed',metaCampaignId:'120000000501',guard:{status:'PAUSED',before:'ACTIVE',compensation:'FAILED',paused:true}});
    expect(await launchStatus(paused)).toMatchObject({guard:{status:'PAUSED',before:'PAUSED',paused:false}});
    // Nowego zestawu do nieudanego startu nie dokładamy.
    await expect(appendAdSet({launchId:active,assetIds:[img],dailyBudget:5000,requestId:randomUUID()})).rejects.toThrow('uruchomionej z panelu');
    // Automat wyłączania bierze też kampanie z nieudanego startu (wcześniej tylko „completed”).
    await syncInsights();calls=[];state['120000000501']='ACTIVE';
    expect(await autostopTick()).toMatchObject({checked:2,paused:1,errors:[]});
    expect(calls.filter(c=>c.method==='POST').map(c=>c.path)).toEqual([`/bff/meta/accounts/${ACC}/adsets/120000000511/pause`]);
    expect((await campaignAppView(['120000000501'])).campaigns['120000000501'].launch).toMatchObject({status:'failed',activate:true,startedAt:null,guard:expect.objectContaining({paused:true}),issue:null});
    expect(await saveAutostopRules({scope:'campaign',id:'120000000501',campaignId:'120000000501',noSaleSpendX:2})).toEqual({ok:true});
    // Ochrona jest jednorazowa: kampanii wznowionej potem świadomie nie zatrzymuje drugi raz. Kolejny takt uzgadnia start z Meta
    //: plan bez brakujących elementów → start „completed”, stan kampanii bez zmian (same odczyty, nic nie włącza).
    calls=[];
    expect(await launchTick()).toMatchObject({checked:0,guarded:0,finished:2,errors:[]});
    expect(calls.every(c=>c.method==='GET'&&c.path.endsWith('/hierarchy'))).toBe(true);
    expect(await launchStatus(active)).toMatchObject({status:'completed',error:null,completion:{state:'done',attempts:0},guard:{paused:true}});
    expect(state['120000000501']).toBe('ACTIVE');
  });

  // Bez gotowej Strony marki ani kampanii, ani zestawu; nigdy Strona konta.
  it('bez gotowej Strony marki: odmowa startu i nowego zestawu przed jakimkolwiek wywołaniem Meta',async()=>{
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}:c.path.endsWith('/launch/full/validate')?{valid:true}:c.path.endsWith('/launch/full/async')?{requestId:'req-2'}:{};
    const launchId=await launchRow();
    // Strona założona, ale jej treść (logo, tło, posty) nie była jeszcze potwierdzona — to nie jest gotowa Strona.
    await baza().query("UPDATE facebook_pages SET status='queued',content_version=0 WHERE product_id=$1",[productId]);
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).rejects.toThrow(NO_BRAND_PAGE);
    await expect(appendAdSet({launchId,assetIds:[img],dailyBudget:5000,requestId:randomUUID()})).rejects.toThrow(NO_BRAND_PAGE);
    await baza().query('DELETE FROM facebook_pages WHERE product_id=$1',[productId]);
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).rejects.toThrow('Strona marki');
    expect(calls.filter(c=>c.method==='POST')).toEqual([]);
    expect((await baza().query('SELECT count(*)::int AS n FROM meta_launches WHERE product_id=$1',[productId])).rows[0].n).toBe(1);
    expect((await baza().query('SELECT count(*)::int AS n FROM meta_adset_appends')).rows[0].n).toBe(0);
    const options=await launchOptions(productId,'pl-PL');expect(options.adPage).toBeNull();
    // Gotowa Strona w poprawce według uwag operatora nadal jest Stroną marki — kampania rusza z niej.
    await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,content_version,operator_notes) VALUES($1,'Konkurent','queued',$2,1,'Popraw wąż')",[productId,PAGE]);
    expect((await launchOptions(productId,'pl-PL')).adPage).toEqual({id:PAGE,name:'Konkurent',url:null});
    expect(await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).toMatchObject({status:'accepted'});
    expect(calls.find(c=>c.path.endsWith('/launch/full/async'))!.body.pageId).toBe(PAGE);
  });

  it('Strona marki niedostępna do reklam dla tokenu konta: odmowa z instrukcją, bez zlecenia w exchange',async()=>{
    route=c=>c.path.endsWith('/launch/readiness')?{blockers:[],canStartWizard:true}
      :c.path.endsWith('/launch/full/validate')?{valid:false,message:'PAGE_NOT_PROMOTABLE: Meta nie udostępnia wybranej strony do promowania na tym koncie z obecnym tokenem.'}:{};
    const launch=await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'});
    expect(launch.status).toBe('rejected');
    // Dostęp przygotowuje system (page-access) — komunikat mówi to wprost, bez instrukcji ręcznego przypisywania.
    expect(launch.error).toContain('Strona marki „Konkurent” nie ma jeszcze potwierdzonego dostępu do reklam. System przygotowuje dostęp automatycznie');
    expect(launch.error).toContain('PAGE_NOT_PROMOTABLE');
    expect(calls.some(c=>c.path.endsWith('/launch/full/async'))).toBe(false);
  });

  it('zgubiona odpowiedź: stan nieznany, uzgodnienie po nazwie w hierarchii, bez ponawiania',async()=>{
    const launchId=await launchRow();let created:string|null=null;
    route=c=>{
      if(c.path.endsWith('/hierarchy'))return {adSets:created?[{adSet:{id:'120000000077',name:created,status:'ACTIVE'}}]:[]};
      if(c.path.endsWith(`/campaigns/${CAMPAIGN}/adsets`)){created=c.body.name;throw Object.assign(new Error('The operation was aborted due to timeout'),{name:'TimeoutError'});}
      return {};
    };
    // Pierwsze sprawdzenie zaraz po błędzie jeszcze nie widzi zestawu (opóźnienie Meta) → unknown; status później go znajduje.
    let hidden=true;const base=route;route=c=>c.path.endsWith('/hierarchy')&&hidden&&created?{adSets:[]}:base(c);
    const a=await appendAdSet({launchId,assetIds:[vid],dailyBudget:3000,requestId:randomUUID()});
    expect(a).toMatchObject({status:'unknown',adSetId:null});
    hidden=false;
    expect(await appendStatus(a.id)).toMatchObject({status:'completed',adSetId:'120000000077'});
    expect(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/adsets'))).toHaveLength(1);
  });

  it('automat: pauza zestawu bez zakupu po cenie produktu, zakup z naszego zamówienia chroni zestaw, ręczne wznowienie liczy od nowa',async()=>{
    await launchRow();
    let adSets=[{id:'120000000101',status:'ACTIVE'},{id:'120000000102',status:'ACTIVE'},{id:'120000000103',status:'PAUSED'}];
    // Wiersze dzienne; starszy dzień przed startem kampanii (2 dni temu) nie liczy się do okna.
    let insights:any[]=[{dateStart:today,adsetId:'120000000101',campaignId:CAMPAIGN,spend:'150.00',purchases:'0'},{dateStart:today,adsetId:'120000000102',campaignId:CAMPAIGN,spend:'150.00',purchases:'0'},
      {dateStart:today,adsetId:'120000000103',spend:'900'},{dateStart:'2020-01-01',adsetId:'120000000102',spend:'5000'}];
    route=c=>c.path.endsWith('/hierarchy')?{adSets:adSets.map(s=>({adSet:{...s,name:'Z '+s.id}}))}
      :c.path.includes('/campaign-insights?')?insightsFor(insights,c):c.path.endsWith('/pause')?{status:'PAUSED'}:{};
    // Meta zakupu nie widzi, ale nasze opłacone zamówienie ma utm_term tego zestawu.
    await baza().query("INSERT INTO store_orders(store_id,product_id,currency,unit_amount,total_amount,status,paid_at,metadata) VALUES($1,$2,'pln',13999,13999,'paid',now()-interval '1 hour',$3)",[storeId,commerceId,{utm_term:'120000000102',utm_campaign:CAMPAIGN}]);
    const t0=new Date();
    await syncInsights(t0);calls=[];
    expect(await autostopTick(t0)).toMatchObject({mode:'on',checked:2,paused:1,failed:0,errors:[]});
    expect(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/pause')).map(c=>c.path)).toEqual([`/bff/meta/accounts/${ACC}/adsets/120000000101/pause`]);
    // Wyniki zestawów z bazy: automat sam nie pyta Meta.
    expect(calls.some(c=>c.path.includes('/campaign-insights'))).toBe(false);
    const d=(await baza().query('SELECT adset_id,action,rule,result,reason,numbers FROM meta_autostop_decisions ORDER BY id')).rows;
    expect(d).toEqual([expect.objectContaining({adset_id:'120000000101',action:'pause',rule:'no_sale',result:'paused',reason:expect.stringContaining('bez zakupu'),
      numbers:expect.objectContaining({spend:150,purchases:0,price:139.99,breakeven_roas:1.85,currency:'PLN'})})]);
    // Odstęp 30 min.
    expect(await autostopTick(new Date(t0.getTime()+60_000))).toMatchObject({skipped:'interval'});
    // Operator wznawia zestaw: automat liczy od nowa i nie pauzuje za te same 150 zł.
    adSets=adSets.map(s=>s.id==='120000000101'?{...s,status:'ACTIVE'}:s);
    await syncInsights(new Date(t0.getTime()+31*60_000));calls=[];
    await autostopTick(new Date(t0.getTime()+31*60_000));
    expect(calls.some(c=>c.path.endsWith('/pause'))).toBe(false);
    expect((await baza().query("SELECT action,result FROM meta_autostop_decisions WHERE adset_id='120000000101' ORDER BY id DESC LIMIT 1")).rows[0]).toEqual({action:'reset',result:'noted'});
    // Kolejne 140 zł bez zakupu po wznowieniu → znowu pauza.
    insights=insights.map(r=>r.adsetId==='120000000101'?{...r,spend:'290.00'}:r);
    // Nieświeże wyniki (odczyt sprzed 31 min) — automat czeka zamiast liczyć ze starych.
    expect(await autostopTick(new Date(t0.getTime()+62*60_000))).toMatchObject({errors:[expect.stringContaining('nieaktualne')]});
    await baza().query('UPDATE meta_autostop_state SET last_run_at=NULL');
    await syncInsights(new Date(t0.getTime()+62*60_000));
    await autostopTick(new Date(t0.getTime()+62*60_000));
    expect(calls.filter(c=>c.path.endsWith('/120000000101/pause'))).toHaveLength(1);
    const view=(await campaignAppView([CAMPAIGN,'999999999'])).campaigns;
    expect(Object.keys(view)).toEqual([CAMPAIGN]);
    expect(view[CAMPAIGN]).toMatchObject({productId,marketId:'pl-PL',basis:{price:13999,currency:'PLN',breakevenRoas:1.85,loss:false}});
    expect(view[CAMPAIGN].decisions.map((x:any)=>x.action)).toEqual(['pause','reset','pause']);
    expect(view[CAMPAIGN].adSets['120000000101']).toMatchObject({pausedAt:expect.any(Date)});
  });
  it('automat: błąd przebiegu i nieudana pauza zostają w bazie dla „Wymaga uwagi”, udany przebieg je czyści',async()=>{
    await launchRow();const state=async()=>(await baza().query('SELECT last_error,error_since,failed_pauses FROM meta_autostop_state WHERE id=1')).rows[0];
    route=c=>c.path.endsWith('/hierarchy')?Response.json({message:'Meta nie odpowiada'},{status:502}):{};
    const t0=new Date();await autostopTick(t0);
    expect(await state()).toEqual({last_error:expect.stringContaining('Meta nie odpowiada'),error_since:t0,failed_pauses:0});
    route=c=>c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000101',status:'ACTIVE',name:'Z'}}]}
      :c.path.includes('/campaign-insights?')?insightsFor([{dateStart:today,adsetId:'120000000101',campaignId:CAMPAIGN,spend:'150.00',purchases:'0'}],c)
      :c.path.endsWith('/pause')?Response.json({message:'Limit Meta'},{status:500}):{};
    await syncInsights(new Date(t0.getTime()+31*60_000));
    expect(await autostopTick(new Date(t0.getTime()+31*60_000))).toMatchObject({failed:1,errors:[]});
    expect(await state()).toEqual({last_error:null,error_since:t0,failed_pauses:1});
    route=c=>c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000101',status:'PAUSED',name:'Z'}}]}:{};
    await autostopTick(new Date(t0.getTime()+62*60_000));
    expect(await state()).toEqual({last_error:null,error_since:null,failed_pauses:0});
  });

  it('licznik „do zapłaty na AliExpress”: tylko opłacone zamówienia live czekające na naszą płatność',async()=>{
    const testStore=randomUUID();
    await baza().query("INSERT INTO stores(id,product_id,payment_mode,status) VALUES($1,$2,'test','complete')",[testStore,commerceId]);
    const add=(store:string,status:string,ae:string|null,paid=true)=>baza().query("INSERT INTO store_orders(store_id,product_id,currency,unit_amount,total_amount,status,aliexpress_status,paid_at) VALUES($1,$2,'pln',100,100,$3,$4,$5)",[store,commerceId,status,ae,paid?new Date():null]);
    await add(storeId,'fulfillment_unpaid','WAIT_BUYER_PAY');await add(storeId,'fulfilled','WAIT_BUYER_PAY');await add(storeId,'fulfilled','WAIT_SELLER_SEND_GOODS');
    await add(storeId,'refunded','WAIT_BUYER_PAY');await add(testStore,'fulfillment_unpaid','WAIT_BUYER_PAY');await add(storeId,'fulfillment_unpaid',null,false);
    expect(await supplierUnpaidCount()).toBe(2);
  });

  it('automat: próg z kampanii, tryb próby bez pauzy i wyłącznik',async()=>{
    await launchRow();
    route=c=>c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000201',name:'Z',status:'ACTIVE'}}]}
      :c.path.includes('/campaign-insights')?insightsFor([{dateStart:today,adsetId:'120000000201',spend:'200',purchases:'0'}],c):c.path.endsWith('/pause')?{}:{};
    await expect(saveAutostopRules({scope:'campaign',id:'555555555',campaignId:'555555555',noSaleSpendX:2})).rejects.toThrow('z panelu');
    await saveAutostopRules({scope:'campaign',id:CAMPAIGN,campaignId:CAMPAIGN,noSaleSpendX:2});
    const t0=new Date();
    await syncInsights(t0);
    expect(await autostopTick(t0)).toMatchObject({checked:1,paused:0});
    // Nadpisanie zestawu wraca do 1× ceny; w trybie próby decyzja trafia do dziennika raz, bez pauzy.
    await saveAutostopRules({scope:'adset',id:'120000000201',campaignId:CAMPAIGN,noSaleSpendX:1});
    vi.stubEnv('META_AUTOSTOP','dry');
    await syncInsights(new Date(t0.getTime()+31*60_000));
    expect(await autostopTick(new Date(t0.getTime()+31*60_000))).toMatchObject({mode:'dry',dry:1,paused:0});
    await syncInsights(new Date(t0.getTime()+62*60_000));
    await autostopTick(new Date(t0.getTime()+62*60_000));
    expect(calls.some(c=>c.path.endsWith('/pause'))).toBe(false);
    expect((await baza().query("SELECT result FROM meta_autostop_decisions WHERE action='pause'")).rows).toEqual([{result:'dry_run'}]);
    vi.stubEnv('META_AUTOSTOP','off');calls=[];
    expect(await autostopTick(new Date(t0.getTime()+99*60_000))).toEqual({mode:'off'});
    expect(calls).toEqual([]);
    await saveAutostopRules({scope:'adset',id:'120000000201',campaignId:CAMPAIGN,clear:true});
    expect((await baza().query("SELECT count(*)::int AS n FROM meta_autostop_rules WHERE scope='adset'")).rows[0].n).toBe(0);
  });
  it('automat: kampania starsza niż 31 dni — okno ostatnich 31 dni z bazy; odczyty workera najwyżej po 31 dni (limit exchange)',async()=>{
    await launchRow(new Date(Date.now()-90*86400_000));
    route=c=>c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000301',name:'Z',status:'ACTIVE'}}]}:c.path.includes('/campaign-insights')?insightsFor([{dateStart:today,adsetId:'120000000301',spend:'10'}],c):{};
    // Przed pierwszym odczytem workera automat czeka bez błędu.
    expect(await autostopTick(new Date())).toMatchObject({checked:0,errors:[]});
    await baza().query('UPDATE meta_autostop_state SET last_run_at=NULL');
    await syncInsights();
    expect(await autostopTick(new Date())).toMatchObject({checked:1,paused:0,errors:[]});
    const spans=calls.filter(c=>c.path.includes('/campaign-insights')).map(c=>{const q=new URL('http://x'+c.path).searchParams;return {from:q.get('from')!,days:(Date.parse(q.get('to')!)-Date.parse(q.get('from')!))/86400_000};});
    expect(Math.max(...spans.map(s=>s.days))).toBeLessThanOrEqual(30);
    expect(spans.map(s=>s.from).sort()[0]).toBe(new Date(Date.parse(today)-30*86400_000).toISOString().slice(0,10));
  });
});
