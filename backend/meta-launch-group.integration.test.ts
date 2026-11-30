// Pakiet kampanii na kraje na prawdziwym PostgreSQL: jedno kliknięcie = osobna kampania na każdy gotowy kraj produktu, z jego
// sklepem w jego języku, jego kreacjami, kierowaniem i budżetem; porażka jednego kraju nie blokuje innych, ponowione kliknięcie
// nie tworzy drugich kampanii, a drugi język kraju (BE, CH) jest zablokowany z powodem. Meta (BFF) i NBP to atrapy fetch.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {launchOptions,launchRequestId,startLaunch,startLaunchGroup,NO_BRAND_PAGE} from './meta-launch';
import {autostopTick,breakevenRoas,campaignAppView} from './meta-autostop';
import {productCampaigns} from './campaign-panel';
import {metaApi} from './meta-routes';
import {clearMetaAccountCache} from './meta-link';
import {getProduct} from './workflow';
import {metaInsightsTick} from './meta-insights';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000e1',searchId='00000000-0000-4000-8000-0000000000e2',commerceId='00000000-0000-4000-8000-0000000000e3';
const ACC='00000000-0000-4000-8000-0000000000ac',PAGE='1000000000000102';
// Kraje produktu w kolejności dodania; Francja ma reklamy, ale nie ma jeszcze sklepu po francusku.
const MARKETS=['pl-PL','de-DE','fr-BE','nl-BE','fr-FR'] as const;
const asset:Record<string,string>={'pl-PL':'00000000-0000-4000-8000-0000000000f1','de-DE':'00000000-0000-4000-8000-0000000000f2','fr-BE':'00000000-0000-4000-8000-0000000000f3',
 'nl-BE':'00000000-0000-4000-8000-0000000000f4','fr-FR':'00000000-0000-4000-8000-0000000000f5'};
const shop:Record<string,string|null>={'pl-PL':'https://kardelo.example/','de-DE':'https://kardelo.example/de-de/','fr-BE':'https://kardelo.example/fr-be/','nl-BE':'https://kardelo.example/nl-be/','fr-FR':null};
const store:Record<string,string>={'pl-PL':'00000000-0000-4000-8000-0000000000d1','de-DE':'00000000-0000-4000-8000-0000000000d2','fr-BE':'00000000-0000-4000-8000-0000000000d3',
 'nl-BE':'00000000-0000-4000-8000-0000000000d4','fr-FR':'00000000-0000-4000-8000-0000000000d5'};
type Call={method:string;path:string;body:any};
const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

describe.skipIf(!enabled)('pakiet kampanii na kraje',()=>{
  let calls:Call[]=[],route:(c:Call)=>unknown=()=>({});
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  afterAll(async()=>{await closeDb();});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE meta_insight_rows,meta_insight_days,meta_insight_sync,meta_page_promotions,meta_autostop_decisions,meta_autostop_adsets,meta_autostop_rules,meta_autostop_state,meta_adset_appends,meta_launches,meta_launch_groups,product_markets,store_orders,stores,autonomous_product_map,commerce_products,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,9,'Kompresor','k','k','example.com/k','https://example.com/k','https://example.com/s',30,'Konkurent','{}','p','r','r','n')",[productId,searchId]);
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),productId,{name:'Kardelo',approval:{status:'approved'}}]);
    await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,page_url,content_version) VALUES($1,'Kardelo','ready',$2,'https://www.facebook.com/profile.php?id=61500000000002',1)",[productId,PAGE]);
    await baza().query("INSERT INTO commerce_products(id,name) VALUES($1,'Kompresor')",[commerceId]);
    await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[productId,commerceId]);
    for(const [i,m] of MARKETS.entries()){
      // Kopie reklam powstały osobno dla każdego kraju (sesja rynku), w jego języku; PL sprzed rynków ma market_id NULL.
      const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now(),$4) RETURNING id",
        [randomUUID(),productId,{creatives:[{asset_id:asset[m],source_ad_id:String(i+1),review:{publication_ready:true},copy_pl:{headline:`Nagłówek ${m}`,primary_text:`Tekst ${m}`}}]},m==='pl-PL'?null:m])).rows[0].id;
      await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,$3,'generated','k','image/png',10,$4,'x')",[asset[m],productId,session,String(i+1).repeat(64)]);
      await baza().query("INSERT INTO product_markets(product_id,market_id,added_at) VALUES($1,$2,now()+make_interval(secs=>$3))",[productId,m,i]);
      // Wersja językowa sklepu na wspólnej domenie (store_market_routes) — osobny sklep sprzedaży z rynkiem w stores.market.
      await baza().query("INSERT INTO stores(id,product_id,payment_mode,live_url,status,market,autonomous_offer,created_at) VALUES($1,$2,'live',$3,'complete',$4,$5,now()+make_interval(secs=>$6))",
        [store[m],commerceId,shop[m],m==='pl-PL'?null:{id:m},m==='pl-PL'?{unit_amount:13999,currency:'pln',cogs_amount:3500}:{unit_amount:3499,currency:'eur',cogs_amount:800},i]);
    }
    calls=[];route=()=>({});
    vi.stubEnv('META_BFF_URL','http://bff.test');vi.stubEnv('META_ACCOUNT_ID',ACC);clearMetaAccountCache();
    let n=0;
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
      const u=new URL(String(url)),c={method:init?.method??'GET',path:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):undefined};calls.push(c);
      if(c.path===`/bff/meta/accounts/${ACC}`)return Response.json({id:ACC,name:'Konto',pixelId:'px1',pageId:'pg1',currency:'PLN',status:'ACTIVE',timezone:'Europe/Warsaw'});
      if(c.path.endsWith('/launch/readiness'))return Response.json({blockers:[],canStartWizard:true});
      if(c.path.includes('/page-promotion'))return Response.json({status:'ELIGIBLE',code:'PAGE_PROMOTION_VERIFIED'});
      const r=await route(c);if(r!==undefined)return r instanceof Response?r:Response.json(r);
      if(c.path.endsWith('/launch/full/validate'))return Response.json({valid:true});
      if(c.path.endsWith('/launch/full/async'))return Response.json({requestId:`req-${++n}`});
      return Response.json({});
    }));
  });
  const sent=()=>calls.filter(c=>c.path.endsWith('/launch/full/async')).map(c=>c.body);
  const pick=(...ids:string[])=>ids.map(marketId=>({marketId,assetIds:[asset[marketId]],budgets:{image:marketId==='de-DE'?7000:5000}}));

  it('warunki: każdy kraj produktu ze swoim sklepem w swoim języku, swoimi kreacjami i powodem, gdy nie wystartuje',async()=>{
    const o=await launchOptions(productId,'pl-PL');
    expect(o.markets.map(m=>[m.id,m.tag,m.countries,m.store?.liveUrl??null,m.creatives.map(c=>c.assetId),m.ready])).toEqual([
      ['pl-PL','PL',['PL'],'https://kardelo.example/',[asset['pl-PL']],true],['de-DE','DE',['DE'],'https://kardelo.example/de-de/',[asset['de-DE']],true],
      ['fr-BE','BE-FR',['BE'],'https://kardelo.example/fr-be/',[asset['fr-BE']],true],['nl-BE','BE-NL',['BE'],'https://kardelo.example/nl-be/',[asset['nl-BE']],true],
      ['fr-FR','FR',['FR'],null,[asset['fr-FR']],false]]);
    expect(o.markets[4].blockers).toEqual([expect.stringMatching(/^Najpierw opublikuj sklep produktu na rynek Francja — wersję językową \(francuski\)/)]);
    expect(o.markets[1]).toMatchObject({name:'Niemcy',language:'niemiecki',currency:'EUR',store:{ownDomain:true,pixel:{id:'px1',matches:true}}});
    // Jedno podpięcie piksela obejmuje sklepy wszystkich wersji językowych produktu.
    expect((await baza().query('SELECT DISTINCT meta_piksel_id FROM stores')).rows).toEqual([{meta_piksel_id:'px1'}]);
    // Kraj bez gotowych kreacji: powód, nie start.
    await baza().query("UPDATE app_sessions SET result='{}' WHERE market_id='de-DE'");
    expect((await launchOptions(productId,'pl-PL')).markets[1]).toMatchObject({ready:false,blockers:['Brak gotowych kreacji na rynek Niemcy (niemiecki) — zakładka Reklamy.']});
  });

  it('jedno kliknięcie: osobna, wstrzymana kampania na każdy gotowy kraj, z rynkiem w nazwie, kierowaniem, sklepem i budżetem kraju; kraj bez sklepu nie rusza z powodem',async()=>{
    const requestId=randomUUID();
    const g=await startLaunchGroup({productId,requestId,markets:pick('pl-PL','de-DE','fr-FR')});
    expect(g.markets.map(m=>[m.marketId,m.launch?.status??null,m.launch?.groupId??null])).toEqual([['pl-PL','accepted',requestId],['de-DE','accepted',requestId],['fr-FR',null,null]]);
    expect(g.markets[2].error).toMatch(/^Najpierw opublikuj sklep produktu na rynek Francja/);
    const [pl,de]=sent();
    expect([pl.name,de.name]).toEqual([`KARDELO_PL_SPRZEDAZ_${day}`,`KARDELO_DE_SPRZEDAZ_${day}`]);
    expect(de.adSets.map((s:any)=>[s.name,s.dailyBudget,JSON.parse(s.targetingJson)])).toEqual([['KARDELO_DE_ZDJECIA',7000,{geo_locations:{countries:['DE']}}]]);
    expect(pl.adSets.map((s:any)=>[s.dailyBudget,JSON.parse(s.targetingJson)])).toEqual([[5000,{geo_locations:{countries:['PL']}}]]);
    // Link do wersji sklepu w języku kraju, kreacje tylko tego rynku, Strona marki i wstrzymana (publish=false).
    expect(de.creatives.map((c:any)=>[c.assetId,c.headline,c.landingUrl.split('?')[0]])).toEqual([[asset['de-DE'],'Nagłówek de-DE','https://kardelo.example/de-de/']]);
    expect(de.creatives[0].landingUrl).toContain('?utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}');
    expect(Object.keys(de.libraryAssets)).toEqual([asset['de-DE']]);
    expect([pl.publish,de.publish,pl.pageId,de.pageId]).toEqual([false,false,PAGE,PAGE]);
    expect([pl.idempotencyKey,de.idempotencyKey]).toEqual([`ai-launch:${launchRequestId(requestId,'pl-PL')}`,`ai-launch:${launchRequestId(requestId,'de-DE')}`]);
    const rows=(await baza().query('SELECT market_id,request_id,group_id,daily_budget,budgets FROM meta_launches ORDER BY created_at')).rows;
    expect(rows).toEqual([{market_id:'pl-PL',request_id:launchRequestId(requestId,'pl-PL'),group_id:requestId,daily_budget:5000,budgets:{image:5000}},
      {market_id:'de-DE',request_id:launchRequestId(requestId,'de-DE'),group_id:requestId,daily_budget:7000,budgets:{image:7000}}]);
    expect((await baza().query('SELECT market_ids,budgets,activate,errors FROM meta_launch_groups')).rows[0]).toEqual({market_ids:['pl-PL','de-DE','fr-FR'],
      budgets:{'pl-PL':{image:5000},'de-DE':{image:7000},'fr-FR':{image:5000}},activate:false,errors:{'fr-FR':expect.stringContaining('Francja')}});
    // Podwójne kliknięcie: te same zlecenia, bez drugiej kampanii w Meta; kraj, który nie ruszył, próbuje jeszcze raz (wciąż bez sklepu).
    const again=await startLaunchGroup({productId,requestId,markets:pick('pl-PL','de-DE','fr-FR')});
    expect(again.markets.map(m=>m.launch?.id??null)).toEqual(g.markets.map(m=>m.launch?.id??null));
    expect(sent()).toHaveLength(2);expect(calls.filter(c=>c.path.endsWith('/launch/full/validate'))).toHaveLength(2);
    // Ten sam requestId z innym wyborem to konflikt, nie nowy start.
    await expect(startLaunchGroup({productId,requestId,markets:pick('pl-PL','de-DE')})).rejects.toThrow('inny wybór krajów');
    // Sklep po francusku opublikowany: to samo kliknięcie uruchamia teraz Francję, reszta bez zmian.
    await baza().query("UPDATE stores SET live_url='https://kardelo.example/fr-fr/' WHERE id=$1",[store['fr-FR']]);
    const later=await startLaunchGroup({productId,requestId,markets:pick('pl-PL','de-DE','fr-FR')});
    expect(later.markets.map(m=>[m.marketId,m.launch?.status,m.error])).toEqual([['pl-PL','accepted',null],['de-DE','accepted',null],['fr-FR','accepted',null]]);
    expect(sent().map(b=>b.name)).toEqual([`KARDELO_PL_SPRZEDAZ_${day}`,`KARDELO_DE_SPRZEDAZ_${day}`,`KARDELO_FR_SPRZEDAZ_${day}`]);
    expect((await baza().query('SELECT errors FROM meta_launch_groups')).rows[0].errors).toEqual({});
  });

  it('porażka jednego kraju w Meta nie cofa ani nie blokuje pozostałych; zgubiona odpowiedź zostaje w toku',async()=>{
    route=c=>c.path.endsWith('/launch/full/validate')&&c.body.name.includes('_DE_')?{valid:false,message:'Meta odrzuciła reklamę: tekst w obrazie'}
      :c.path.endsWith('/launch/full/async')&&c.body.name.includes('_PL_')?Response.json({message:'timeout'},{status:504}):undefined;
    const g=await startLaunchGroup({productId,requestId:randomUUID(),markets:pick('pl-PL','de-DE','fr-BE')});
    expect(g.markets.map(m=>[m.marketId,m.launch?.status,m.launch?.error??m.error])).toEqual([['pl-PL','processing','Serwer Meta: timeout'],
      ['de-DE','rejected','Meta odrzuciła reklamę: tekst w obrazie'],['fr-BE','accepted',null]]);
    expect(sent().map(b=>b.name)).toEqual([`KARDELO_PL_SPRZEDAZ_${day}`,`KARDELO_BE-FR_SPRZEDAZ_${day}`]);
    // Status pakietu uzgadnia otwarte starty z exchange po kluczu idempotencji (jak pojedynczy start).
    route=c=>c.path.includes('/launch/full/by-key?idempotencyKey=')?{launch:{request:{requestId:'req-pl',status:'COMPLETED',metaCampaignId:'120000000777'}}}
      :c.path.includes('/launch/full/req-')?{requestId:'req-x',status:'PROCESSING'}:undefined;
    const r=await metaApi(new Request(`http://panel/api/meta/launch-group?id=${g.id}`));
    expect(r!.status).toBe(200);
    expect((await r!.json()).group.markets.map((m:any)=>[m.marketId,m.launch.status,m.launch.metaCampaignId])).toEqual([['pl-PL','completed','120000000777'],['de-DE','rejected',null],['fr-BE','processing',null]]);
  });

  it('ścieżka produktu: z ostatniego pakietu kraj czekający na „Wznów” albo z kampanią, nie odmowa Meta innego kraju; pojedynczy start jak dotąd',async()=>{
    route=c=>c.path.endsWith('/launch/full/validate')&&c.body.name.includes('_DE_')?{valid:false,message:'odmowa'}:undefined;
    await startLaunchGroup({productId,requestId:randomUUID(),markets:pick('pl-PL','de-DE')});
    expect(await getProduct(productId)).toMatchObject({campaign_status:'accepted'});
    await baza().query("UPDATE meta_launches SET status='completed',meta_campaign_id='120000000801' WHERE market_id='pl-PL'");
    expect(await getProduct(productId)).toMatchObject({campaign_status:'completed',campaign_id:'120000000801',campaign_waiting:true});
    // Późniejszy pojedynczy start (bez pakietu) zastępuje pakiet, także odrzucony — jak przed pakietami.
    await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,market_id,created_at) VALUES($1,$2,$3,$4,'rejected',5000,$5,'{}','pl-PL',now()+interval '1 minute')",
      [randomUUID(),productId,ACC,'k'+randomUUID(),[asset['pl-PL']]]);
    expect(await getProduct(productId)).toMatchObject({campaign_status:'rejected',campaign_waiting:false});
  });

  // Kampanie krajów z finału to osobne starty bez pakietu. Rumunia odbita od przerwy Meta (ostatnia)
  // przykrywała na liście wstrzymane PL i CZ — „Kampania: start nie udał się”. Liczy się ostatni start każdego kraju.
  it('ścieżka produktu: nieudany ostatni start jednego kraju nie przykrywa wstrzymanych kampanii innych krajów; nowszy start tego samego kraju — tak',async()=>{
    const add=(market:string,status:string,campaign:string|null,minutes:number)=>baza().query(`INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,market_id,meta_campaign_id,created_at)
      VALUES($1,$2,$3,$4,$5,5000,$6,'{}',$7,$8,now()+make_interval(mins=>$9))`,[randomUUID(),productId,ACC,'k'+randomUUID(),status,[asset['pl-PL']],market,campaign,minutes]);
    await add('pl-PL','completed','120000000901',1);await add('de-DE','completed','120000000902',2);await add('fr-BE','failed',null,3);
    expect(await getProduct(productId)).toMatchObject({campaign_status:'completed',campaign_waiting:true});
    // Nowszy, odrzucony start Polski zastępuje jej wcześniejszą kampanię, ale nie Niemiec.
    await add('pl-PL','rejected',null,4);
    expect(await getProduct(productId)).toMatchObject({campaign_status:'completed',campaign_id:'120000000902',campaign_waiting:true});
    await add('de-DE','rejected',null,5);
    expect(await getProduct(productId)).toMatchObject({campaign_status:'rejected',campaign_waiting:false});
  });

  it('Belgia i Szwajcaria: jeden język na kraj — drugi język zablokowany z powodem, bez nakładającej się kampanii; kierowanie bez zgadniętych locales',async()=>{
    const g=await startLaunchGroup({productId,requestId:randomUUID(),markets:pick('fr-BE','nl-BE')});
    expect(g.markets.map(m=>[m.marketId,m.launch?.status??null])).toEqual([['fr-BE','accepted'],['nl-BE',null]]);
    expect(g.markets[1].error).toBe('Belgia ma już kampanię po francusku — Meta kierowałaby obie na cały kraj (bez rozróżnienia języków), więc na razie jeden język na kraj.');
    expect(sent()).toHaveLength(1);
    expect(JSON.parse(sent()[0].adSets[0].targetingJson)).toEqual({geo_locations:{countries:['BE']}});
    // Warunki pokazują blokadę przy niderlandzkim; francuski może dostać kolejną kampanię, pojedynczy start niderlandzkiego też odmawia.
    const o=await launchOptions(productId,'pl-PL');
    expect(o.markets.find(m=>m.id==='nl-BE')).toMatchObject({ready:false,conflict:expect.stringContaining('po francusku')});
    expect(o.markets.find(m=>m.id==='fr-BE')).toMatchObject({ready:true,conflict:null});
    await expect(startLaunch({productId,assetIds:[asset['nl-BE']],requestId:randomUUID(),marketId:'nl-BE'})).rejects.toThrow('jeden język na kraj');
    // Start odrzucony przez Meta niczego nie utworzył — wtedy drugi język nie jest blokowany.
    await baza().query("UPDATE meta_launches SET status='rejected' WHERE market_id='fr-BE'");
    expect((await launchOptions(productId,'pl-PL')).markets.find(m=>m.id==='nl-BE')).toMatchObject({ready:true,conflict:null});
  });

  it('wspólne warunki (Strona marki, konto) sprawdzane raz — bez nich nie rusza żaden kraj i nic nie jest zapisane',async()=>{
    await baza().query('DELETE FROM facebook_pages WHERE product_id=$1',[productId]);
    await expect(startLaunchGroup({productId,requestId:randomUUID(),markets:pick('pl-PL','de-DE')})).rejects.toThrow(NO_BRAND_PAGE);
    expect((await baza().query('SELECT (SELECT count(*) FROM meta_launches)::int AS l,(SELECT count(*) FROM meta_launch_groups)::int AS g')).rows[0]).toEqual({l:0,g:0});
    expect(calls.some(c=>c.path.includes('/launch/full'))).toBe(false);
    await expect(startLaunchGroup({productId,requestId:randomUUID(),markets:[...pick('pl-PL'),...pick('pl-PL')]})).rejects.toThrow('tylko raz');
    // Trasa panelu: 202 i wynik per kraj.
    await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,content_version) VALUES($1,'Kardelo','ready',$2,1)",[productId,PAGE]);
    const r=await metaApi(new Request('http://panel/api/meta/launch-group',{method:'POST',body:JSON.stringify({productId,requestId:randomUUID(),markets:pick('de-DE')})}));
    expect(r!.status).toBe(202);expect((await r!.json()).group.markets).toEqual([expect.objectContaining({marketId:'de-DE',launch:expect.objectContaining({status:'accepted',marketId:'de-DE'})})]);
  });

  it('automat i monitoring per kraj: próg w walucie i z VAT kraju kampanii, cena przeliczona na walutę konta, kampanie z krajem',async()=>{
    const launch=async(market:string,campaign:string)=>baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,created_at) VALUES($1,$2,$3,$4,'completed',5000,$5,'{}',$6,$7,now()-interval '1 day')",
      [randomUUID(),productId,ACC,'k'+randomUUID(),[asset[market]],campaign,market]);
    await launch('de-DE','120000000901');await launch('fr-BE','120000000902');await launch('pl-PL','120000000903');
    const view=(await campaignAppView(['120000000901','120000000902','120000000903'])).campaigns;
    expect(view['120000000901']).toMatchObject({marketId:'de-DE',basis:{price:3499,currency:'EUR',breakevenRoas:breakevenRoas({price:3499,cogs:800,currency:'EUR',country:'DE'}).roas}});
    expect(view['120000000902']).toMatchObject({marketId:'fr-BE',basis:{price:3499,currency:'EUR',breakevenRoas:breakevenRoas({price:3499,cogs:800,currency:'EUR',country:'BE'}).roas}});
    expect(view['120000000903']).toMatchObject({marketId:'pl-PL',basis:{price:13999,currency:'PLN',breakevenRoas:1.85}});
    // VAT kraju zmienia próg: Niemcy 19%, Belgia 21%, Polska 23%.
    expect([view['120000000901'].basis.breakevenRoas,view['120000000902'].basis.breakevenRoas]).toEqual([1.7,1.74]);
    // Konto w PLN, sklep DE w EUR: 34,99 € po kursie NBP 4,25 = 148,71 zł; 150 zł bez zakupu → pauza tylko zestawu DE.
    await baza().query("DELETE FROM meta_launches WHERE market_id<>'de-DE'");
    route=c=>c.path.startsWith('/api/exchangerates/tables/A')?[{effectiveDate:today,rates:[{code:'EUR',mid:4.25}]}]
      :c.path.endsWith('/hierarchy')?{adSets:[{adSet:{id:'120000000911',name:'Kardelo — DE — zdjęcia',status:'ACTIVE'}}]}
      // Wyniki zestawów z bazy: najpierw odczyt workera, wiersze tylko na poziomie zestawu.
      :c.path.includes('/campaign-insights?')?(c.path.includes('level=adset')&&c.path.includes(`to=${today}`)&&!c.path.includes(`from=${today}`)?[{dateStart:today,dateStop:today,campaignId:'120000000901',adsetId:'120000000911',spend:'150.00',purchases:'0'}]:[])
      :c.path.endsWith('/pause')?{status:'PAUSED'}:undefined;
    expect(await metaInsightsTick({budget:99})).toMatchObject({errors:[]});
    expect(await autostopTick()).toMatchObject({checked:1,paused:1,errors:[]});
    const d=(await baza().query('SELECT rule,numbers FROM meta_autostop_decisions')).rows[0];
    expect(d.rule).toBe('no_sale');expect(d.numbers).toMatchObject({currency:'PLN',spend:150,breakeven_roas:1.7});expect(d.numbers.price).toBeCloseTo(148.71,2);
    expect((await productCampaigns(productId,'last_7d')).markets).toEqual({'120000000901':'de-DE'});
  });
});
