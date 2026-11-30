// Uzgadnianie nieudanego startu z kampanią w Meta („Nieudany start” po limicie Meta, a kampania
// powstała w całości). Prawdziwy PostgreSQL, BFF/exchange jako atrapa fetch: worker porównuje strukturę kampanii z planem startu,
// dokłada brakujące zestawy i reklamy (zawsze PAUSED, nic nie włącza), po 3 próbach — jeden konkretny powód i „Wznów”. Do tego
// DNA nazw dla starszych wersji kreacji i przepisanie nazw istniejących kampanii (meta-rename.ts).
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {launchPayload,launchPlan,launchStatus,launchTick,missingFromPlan,type LaunchCreative} from './meta-launch';
import {campaignAppView} from './meta-autostop';
import {clearMetaAccountCache} from './meta-link';
import {getProduct} from './workflow';
import {finaleView} from './product-finale';
import {metaApi} from './meta-routes';
import {creativeDna} from './meta-naming';
import {renameCampaigns} from './meta-rename';
import {parseHierarchy} from './meta-ads';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000d1',searchId='00000000-0000-4000-8000-0000000000d2';
const ACC='00000000-0000-4000-8000-0000000000ac',CAMPAIGN='120000000601',PAGE='1000000000000102';
const assets=['00000000-0000-4000-8000-0000000000e1','00000000-0000-4000-8000-0000000000e2','00000000-0000-4000-8000-0000000000e3'];
type Call={method:string;path:string;body:any};
type Node={id:string;name:string;status:string};

describe.skipIf(!enabled)('uzgadnianie nieudanego startu',()=>{
  let calls:Call[]=[],sets:{set:Node;ads:Node[]}[]=[],fail:((c:Call)=>string|null)=()=>null,n=0,campaignName='';
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  afterAll(async()=>{await closeDb();});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE meta_adset_appends,meta_launches,own_creatives,own_concepts,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,7,'Pompka','k','k','example.com/k','https://example.com/k','https://example.com/s',30,'Konkurent','{}','p','r','r','n')",[productId,searchId]);
    calls=[];sets=[];fail=()=>null;n=0;campaignName='';
    vi.stubEnv('META_BFF_URL','http://bff.test');vi.stubEnv('META_ACCOUNT_ID',ACC);clearMetaAccountCache();
    const hierarchy=()=>({adSets:sets.map(s=>({adSet:s.set,ads:s.ads}))});
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
      const u=new URL(String(url)),c={method:init?.method??'GET',path:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):undefined};calls.push(c);
      const error=fail(c);if(error)return Response.json({message:error},{status:400});
      const base=`/bff/meta/accounts/${ACC}`;
      if(c.path===`${base}/campaigns/${CAMPAIGN}/hierarchy`||c.method==='POST'&&c.path===`${base}/campaigns/${CAMPAIGN}/refresh`)return Response.json(hierarchy());
      if(c.path===`${base}/campaigns/${CAMPAIGN}`){if(c.method==='PATCH')campaignName=c.body.name;return Response.json({id:CAMPAIGN,name:campaignName,status:'PAUSED'});}
      const patched=c.method==='PATCH'&&c.path.match(/\/ads\/(\d+)$/);
      if(patched){const node=sets.flatMap(x=>x.ads).find(a=>a.id===patched[1])!;node.name=c.body.name;return Response.json(node);}
      if(c.method==='POST'&&c.path===`${base}/campaigns/${CAMPAIGN}/adsets`){
        const set={id:`1200000007${++n}0`,name:c.body.name,status:c.body.status};sets.push({set,ads:c.body.ads.map((a:any,i:number)=>({id:`${set.id}${i}`,name:a.name,status:c.body.status}))});
        return Response.json({adSet:set,failures:[]});
      }
      const ad=c.path.match(/\/adsets\/(\d+)\/ads$/);
      if(c.method==='POST'&&ad){const s=sets.find(x=>x.set.id===ad[1])!;const node={id:`${ad[1]}9${s.ads.length}`,name:c.body.name,status:c.body.status};s.ads.push(node);return Response.json(node);}
      if(/\/(activate|pause)$/.test(c.path))throw Error('uzgadnianie niczego nie włącza ani nie wstrzymuje');
      return Response.json({});
    }));
  });
  const creative=(i:number,media:'image'|'video'='image'):LaunchCreative=>({assetId:assets[i],source:'own',label:`W${i+1}`,media,sha256:String(i).repeat(64),headline:`Nagłówek ${i+1}`,primaryText:'',url:''});
  /** Nieudany start po limicie Meta z kampanią w Meta i planem z launchPayload (jak w produkcji); ochrona już sprawdziła kampanię. */
  const failedLaunch=async(o:{creatives:LaunchCreative[];error?:string;failedAgo?:number;publish?:boolean})=>{
    const payload=launchPayload({productId,brand:'wandrell',liveUrl:'https://wandrell.example/',pixelId:'px1',pageId:PAGE,idempotencyKey:'k',creatives:o.creatives,day:'2026-10-26',activate:o.publish});
    const id=(await baza().query(`INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,error,campaign_guard,market_id,updated_at)
      VALUES($1,$2,$3,$4,'failed',5000,$5,$6,$7,$8,$9,'pl-PL',now()-make_interval(secs=>$10)) RETURNING id`,
      [randomUUID(),productId,ACC,'k'+randomUUID(),o.creatives.map(c=>c.assetId),payload,CAMPAIGN,o.error??'Meta API rate limit reached for account act_1000000000000101. Retry after 1800 seconds.',
       {status:'PAUSED',before:'PAUSED',compensation:'FAILED',paused:false,checkedAt:new Date().toISOString()},o.failedAgo??7200])).rows[0].id as string;
    return {id,payload};
  };
  const writes=()=>calls.filter(c=>c.method==='POST'&&!c.path.endsWith('/refresh'));
  const later=(minutes:number)=>new Date(Date.now()+minutes*60_000);

  it('kampania w Meta ma wszystko z planu: start staje się utworzoną kampanią, bez zapisów w Meta i bez wznawiania',async()=>{
    const {id,payload}=await failedLaunch({creatives:[creative(0),creative(1),creative(2)]});
    sets=[{set:{id:'120000000611',name:payload.adSets[0].name,status:'PAUSED'},ads:payload.ads.map((a,i)=>({id:`12000000062${i}`,name:a.name,status:'PAUSED'}))}];
    expect(await launchTick()).toMatchObject({finished:1,errors:[]});
    // Sam odczyt hierarchii z exchange'u — wszystko jest, więc nawet bez świeżego odczytu z Meta.
    expect(calls.map(c=>`${c.method} ${c.path.replace(`/bff/meta/accounts/${ACC}`,'')}`)).toEqual([`GET /campaigns/${CAMPAIGN}/hierarchy`]);
    expect(await launchStatus(id)).toMatchObject({status:'completed',error:null,metaCampaignId:CAMPAIGN,activate:false,startedAt:null,completion:{state:'done',attempts:0,total:3}});
    // Prawdziwy stan: utworzona, wstrzymana — czeka na „Uruchom kampanię”, a nie „Nieudany start”.
    expect(await getProduct(productId)).toMatchObject({campaign_status:'completed',campaign_waiting:true});
    expect((await finaleView(productId)).campaign.markets.find(m=>m.market_id==='pl-PL')).toMatchObject({state:'paused'});
    expect((await campaignAppView([CAMPAIGN])).campaigns[CAMPAIGN].launch).toMatchObject({status:'completed',issue:null});
  });

  it('brakuje zestawu i reklamy: po „Retry after” worker sam dokłada je wstrzymane ze Strony marki; w trakcie kampania „tworzy się”',async()=>{
    const {id,payload}=await failedLaunch({creatives:[creative(0),creative(1,'video'),creative(2)],failedAgo:600});
    const image=payload.adSets.find(s=>s.name==='WANDRELL_PL_ZDJECIA')!;
    sets=[{set:{id:'120000000611',name:image.name,status:'PAUSED'},ads:[{id:'120000000621',name:payload.ads[0].name,status:'PAUSED'}]}];
    // Start padł 10 min temu, Meta kazała czekać 30 min: sprawdzenie (z świeżym odczytem przed decyzją), bez zapisów.
    expect(await launchTick()).toMatchObject({finished:0,errors:[]});
    expect(calls.some(c=>c.method==='POST'&&c.path.endsWith(`/campaigns/${CAMPAIGN}/refresh`))).toBe(true);
    expect(writes()).toEqual([]);
    expect((await launchStatus(id)).completion).toMatchObject({state:'waiting',attempts:0,missing:2,total:3});
    expect(await getProduct(productId)).toMatchObject({campaign_status:'processing'});
    expect((await finaleView(productId)).campaign.markets.find(m=>m.market_id==='pl-PL')).toMatchObject({state:'creating'});
    calls=[];
    expect(await launchTick(later(25))).toMatchObject({finished:1,errors:[]});
    const [set,ad]=writes();
    expect(set.path).toBe(`/bff/meta/accounts/${ACC}/campaigns/${CAMPAIGN}/adsets`);
    expect(set.body).toMatchObject({name:'WANDRELL_PL_WIDEO',status:'PAUSED',countries:['PL'],dailyBudget:5000,pageId:PAGE,optimizationGoal:'OFFSITE_CONVERSIONS',
      ads:[{name:payload.ads[1].name,productId,creative:{format:'SINGLE_VIDEO',libraryCreativeId:assets[1],renderUrl:`/api/assets/${assets[1]}`,checksum:'1'.repeat(64),cta:'SHOP_NOW'}}]});
    expect(ad.path).toBe(`/bff/meta/accounts/${ACC}/adsets/120000000611/ads`);
    expect(ad.body).toMatchObject({name:payload.ads[2].name,status:'PAUSED',productId,creative:{format:'SINGLE_IMAGE',libraryCreativeId:assets[2],pageId:PAGE,headline:'Nagłówek 3'}});
    expect(writes()).toHaveLength(2);
    expect(await launchStatus(id)).toMatchObject({status:'completed',completion:{state:'done',attempts:1}});
    // Zakończony nie wraca do uzgadniania.
    calls=[];expect(await launchTick(later(90))).toMatchObject({finished:0});expect(calls).toEqual([]);
  });

  it('limit Meta przy dokładaniu: 3 próby co najmniej 30 min, potem jeden konkretny powód i działające „Wznów” (nowa pula prób)',async()=>{
    const {id,payload}=await failedLaunch({creatives:[creative(0),creative(1),creative(2)]});
    sets=[{set:{id:'120000000611',name:payload.adSets[0].name,status:'PAUSED'},ads:payload.ads.slice(0,2).map((a,i)=>({id:`12000000062${i}`,name:a.name,status:'PAUSED'}))}];
    fail=c=>c.method==='POST'&&c.path.endsWith('/ads')?'Meta API rate limit reached for account act_1000000000000101. Retry after 1800 seconds.':null;
    await launchTick();
    expect((await launchStatus(id)).completion).toMatchObject({state:'waiting',attempts:1});
    await launchTick(later(10));
    expect(writes()).toHaveLength(1);
    await launchTick(later(31));
    await launchTick(later(62));
    expect(writes()).toHaveLength(3);
    const done=await launchStatus(id);
    expect(done).toMatchObject({status:'failed',completion:{state:'refused',attempts:3,missing:1}});
    expect(done.completion!.reason).toBe('Brakuje reklam: 1/3 — Meta odrzuca (konto act_1000000000000101, odnowienie za ok. 30 min)');
    await launchTick(later(200));expect(writes()).toHaveLength(3);
    // Jeden powód w jednym miejscu: przy kampanii, w kroku kampanii kraju i na ścieżce produktu.
    expect((await campaignAppView([CAMPAIGN])).campaigns[CAMPAIGN].launch.issue).toBe(done.completion!.reason);
    expect((await finaleView(productId)).campaign.markets.find(m=>m.market_id==='pl-PL')).toMatchObject({state:'failed',reason:done.completion!.reason});
    expect(await getProduct(productId)).toMatchObject({campaign_status:'failed'});
    // „Wznów” w panelu: nowa pula prób od razu, Meta już przyjmuje.
    fail=()=>null;
    const r=await metaApi(new Request('http://app/api/meta/launch/complete',{method:'POST',body:JSON.stringify({launchId:id})}));
    expect(r!.status).toBe(200);
    expect((await r!.json()).launch.completion).toMatchObject({state:'waiting',attempts:0,manual:true});
    expect(await launchTick(later(201))).toMatchObject({finished:1});
    expect(await launchStatus(id)).toMatchObject({status:'completed',completion:{state:'done'}});
  });

  // Kampania mogła pójść ze starszą wersją kreacji (np. część reklam to wersje sprzed poprawki autora).
  it('DNA nazwy reklamy także dla starszej wersji kreacji: ten sam numer, koncept tej wersji i dzień jej pliku',async()=>{
    const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'own','t','t','{}','completed') RETURNING id",[randomUUID(),productId])).rows[0].id;
    for(const [i,id] of assets.entries())await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,created_at) VALUES($1,$2,$3,'generated','k','image/png',10,$4,'x',$5)",
      [id,productId,session,String(i).repeat(64),`2026-10-2${i}T10:00:00Z`]);
    const concept=(o:{numer:number;art:string})=>baza().query("INSERT INTO own_concepts(product_id,numer,source,aspect,editorial) VALUES($1,$2,'research','4:5',$3) RETURNING id",[productId,o.numer,{opus:{art:o.art}}]).then(r=>r.rows[0].id as string);
    const before=await concept({numer:1,art:'native'}),after=await concept({numer:2,art:'poster'});
    await baza().query("INSERT INTO own_creatives(product_id,concept_id,numer,status,asset_id,versions) VALUES($1,$2,7,'done',$3,$4)",
      [productId,after,assets[1],JSON.stringify([{stage:'photo',asset_id:assets[0],concept_id:before},{stage:'ad',asset_id:assets[1],concept_id:after}])]);
    const dna=await creativeDna(productId,[assets[0],assets[1],assets[2]]);
    expect(dna.get(assets[1])).toMatchObject({kreacja:'W7',test:'NOWA',format:'ZDJ-4X5',styl:'POSTER',data:'2026-10-21'});
    expect(dna.get(assets[0])).toMatchObject({kreacja:'W7',styl:'NATIVE',data:'2026-10-20'});
    // Plik bez zapisu kreacji (ani własnej, ani kopii) nie ma DNA — start dostaje wtedy numer pozycji i BRAK.
    expect(dna.has(assets[2])).toBe(false);
  });

  // Istniejące kampanie: przepisanie nazw na DNA kreacji — podgląd bez zapisów, zastosowanie przez BFF (kampania i reklamy;
  // zestawów BFF nie przepisuje), pierwszy limit Meta zatrzymuje przebieg, kolejne uruchomienie dokańcza, a powtórka nic nie robi.
  it('przepisanie nazw istniejącej kampanii: podgląd, zastosowanie z odstępem, stop na limicie Meta, idempotentnie; zlecenie w bazie z nowymi nazwami',async()=>{
    const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'own','t','t','{}','completed') RETURNING id",[randomUUID(),productId])).rows[0].id;
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'brand','t','t','{}','completed',$3)",[randomUUID(),productId,{name:'wandrell',approval:{status:'approved'}}]);
    for(const [i,[id,numer,art]] of ([[assets[0],11,'poster'],[assets[1],50,'explainer'],[assets[2],7,'native']] as const).entries()){
      await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,created_at) VALUES($1,$2,$3,'generated','k','image/png',10,$4,'x','2026-10-26T10:00:00Z')",[id,productId,session,String(i).repeat(64)]);
      const c=(await baza().query("INSERT INTO own_concepts(product_id,numer,source,aspect,editorial) VALUES($1,$2,'research','4:5',$3) RETURNING id",[productId,numer,{opus:{art}}])).rows[0].id;
      await baza().query("INSERT INTO own_creatives(product_id,concept_id,numer,status,asset_id) VALUES($1,$2,$3,'done',$4)",[productId,c,numer,id]);
    }
    // Start sprzed konwencji: „marka — sprzedaż — data”, „marka — PL — zdjęcia”, „marka — reklama N”.
    const fresh=launchPayload({productId,brand:'wandrell',liveUrl:'https://wandrell.example/',pixelId:'px1',pageId:PAGE,idempotencyKey:'k',creatives:[creative(0),creative(1),creative(2)],day:'2026-10-26'});
    const old=(i:number)=>`wandrell — reklama ${i+1}`;
    const legacy={...fresh,name:'wandrell — sprzedaż — 2026-10-26',adSets:fresh.adSets.map(x=>({...x,name:'wandrell — PL — zdjęcia'})),
      creatives:fresh.creatives.map((x,i)=>({...x,name:old(i)})),ads:fresh.ads.map((a,i)=>({...a,name:old(i),creativeName:old(i),adSetName:'wandrell — PL — zdjęcia'}))};
    const id=(await baza().query(`INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,market_id,created_at)
      VALUES($1,$2,$3,$4,'completed',5000,$5,$6,$7,'pl-PL','2026-10-26T18:55:39Z') RETURNING id`,[randomUUID(),productId,ACC,'k'+randomUUID(),assets,legacy,CAMPAIGN])).rows[0].id as string;
    campaignName=legacy.name;
    sets=[{set:{id:'120000000611',name:'wandrell — PL — zdjęcia',status:'PAUSED'},ads:[...legacy.ads.map((a,i)=>({id:`12000000062${i}`,name:a.name,status:'PAUSED'})),{id:'120000000629',name:'Ręczna reklama',status:'PAUSED'}]}];
    const patches=()=>calls.filter(c=>c.method==='PATCH').map(c=>[c.path.replace(`/bff/meta/accounts/${ACC}`,''),c.body.name]);
    const want=['WANDRELL_PL_W11_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26','WANDRELL_PL_W50_NOWA_ZDJ-4X5_BRAK_EXPLAINER_BRAK_BRAK_2026-10-26','WANDRELL_PL_W7_NOWA_ZDJ-4X5_BRAK_NATIVE_BRAK_BRAK_2026-10-26'];
    const preview=await renameCampaigns();
    expect(patches()).toEqual([]);
    expect(preview.campaigns[0]).toMatchObject({launchId:id,campaign:{from:legacy.name,to:'WANDRELL_PL_SPRZEDAZ_2026-10-26',status:'planned'},
      adSets:[{id:'120000000611',to:'WANDRELL_PL_ZDJECIA',status:'unsupported'}]});
    expect(preview.campaigns[0].ads.map(a=>[a.to,a.status])).toEqual([...want.map(w=>[w,'planned']),['Ręczna reklama','unknown']]);
    // Limit Meta przy drugiej reklamie: przebieg staje, reszta czeka na kolejne uruchomienie.
    fail=c=>c.method==='PATCH'&&c.path.endsWith('/ads/120000000621')?'Meta API rate limit reached for account act_1000000000000101. Retry after 600 seconds.':null;
    const first=await renameCampaigns({apply:true,gapMs:0});
    expect(first).toMatchObject({renamed:2,errors:1,stopped:'Meta odrzuca (konto act_1000000000000101, odnowienie za ok. 10 min)'});
    expect(first.campaigns[0].ads.map(a=>a.status)).toEqual(['renamed','error','pending','unknown']);
    fail=()=>null;calls=[];
    const second=await renameCampaigns({apply:true,gapMs:0});
    expect(second).toMatchObject({renamed:2,errors:0,stopped:null});
    expect(patches()).toEqual([['/ads/120000000621',want[1]],['/ads/120000000622',want[2]]]);
    expect([campaignName,...sets[0].ads.map(a=>a.name)]).toEqual(['WANDRELL_PL_SPRZEDAZ_2026-10-26',...want,'Ręczna reklama']);
    calls=[];expect(await renameCampaigns({apply:true,gapMs:0})).toMatchObject({renamed:0,errors:0});expect(patches()).toEqual([]);
    // Zlecenie w bazie zna nowe nazwy: uzgadnianie startu i „Uruchom kampanię” dalej rozpoznają obiekty po nazwach.
    const payload=(await baza().query('SELECT payload FROM meta_launches WHERE id=$1',[id])).rows[0].payload;
    expect([payload.name,...payload.ads.map((a:any)=>a.name)]).toEqual(['WANDRELL_PL_SPRZEDAZ_2026-10-26',...want]);
    expect(missingFromPlan(launchPlan(payload),parseHierarchy({adSets:sets.map(x=>({adSet:x.set,ads:x.ads}))}))).toMatchObject({sets:[],ads:[]});
  });

  it('błąd, który sam nie przejdzie: od razu jeden powód, bez prób w Meta',async()=>{
    const {id,payload}=await failedLaunch({creatives:[creative(0),creative(1)],error:'Kreacja zmieniła się od wyboru w bibliotece. Wybierz aktualną wersję.'});
    sets=[{set:{id:'120000000611',name:payload.adSets[0].name,status:'PAUSED'},ads:[{id:'120000000621',name:payload.ads[0].name,status:'PAUSED'}]}];
    await launchTick();
    expect(writes()).toEqual([]);
    expect((await launchStatus(id)).completion).toMatchObject({state:'refused',attempts:0,missing:1,
      reason:'Brakuje reklam: 1/2 — Nie udało się dokończyć (Kreacja zmieniła się od wyboru w bibliotece)'});
  });
});
