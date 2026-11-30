// Panel kampanii produktu na prawdziwym PostgreSQL: warunek piksela podpinany przy sprawdzeniu, sklep tylko na własnej
// domenie, dostęp do reklam ze Strony marki (odczyt przez BFF, zapamiętany na 2 min) i monitoring kampanii produktu. Meta (BFF) to atrapa fetch.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {launchOptions,startLaunch} from './meta-launch';
import {pagePromotion,productCampaigns,ensurePageAccess,pageAccessTick} from './campaign-panel';
import {metaApi} from './meta-routes';
import {getProduct} from './workflow';
import {clearMetaAccountCache} from './meta-link';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000d1',searchId='00000000-0000-4000-8000-0000000000d2';
const commerceId='00000000-0000-4000-8000-0000000000d3',storeId='00000000-0000-4000-8000-0000000000d4',testStoreId='00000000-0000-4000-8000-0000000000d5';
const ACC='00000000-0000-4000-8000-0000000000ac',OTHER='11111111-2222-4333-8444-555555555555',PAGE='1000000000000102',CAMPAIGN='120000000001';
const img='00000000-0000-4000-8000-0000000000b1';
type Call={method:string;path:string;body:any};

describe.skipIf(!enabled)('panel kampanii produktu',()=>{
  let calls:Call[]=[],route:(c:Call)=>unknown=()=>({}),readiness:any={blockers:[],canStartWizard:true};
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  afterAll(async()=>{await closeDb();});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE meta_page_promotions,meta_autostop_decisions,meta_autostop_adsets,meta_autostop_rules,meta_autostop_state,meta_adset_appends,meta_launches,store_orders,stores,autonomous_product_map,commerce_products,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,8,'Suszarka','s','s','example.com/s','https://example.com/s','https://example.com/t',30,'Konkurent','{}','p','r','r','n')",[productId,searchId]);
    const session=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'creatives','t','t','{}','completed',$3,now()) RETURNING id",
      [randomUUID(),productId,{creatives:[{asset_id:img,source_ad_id:'1',review:{publication_ready:true},copy_pl:{headline:'Suche buty rano'}}]}])).rows[0].id;
    await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,$3,'generated','k','image/png',10,$4,'x')",[img,productId,session,'c'.repeat(64)]);
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'brand','t','t','{}','completed',$3,now())",[randomUUID(),productId,{name:'Tavio',approval:{status:'approved'}}]);
    await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,page_url,content_version) VALUES($1,'Tavio','ready',$2,'https://www.facebook.com/profile.php?id=61500000000003',1)",[productId,PAGE]);
    await baza().query("INSERT INTO commerce_products(id,name) VALUES($1,'Suszarka')",[commerceId]);
    await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[productId,commerceId]);
    // Opublikowany sklep live na własnej domenie i jego sklep testowy — jeszcze bez konta Meta (jak przed pierwszym sprawdzeniem).
    await baza().query("INSERT INTO stores(id,product_id,payment_mode,live_url,status) VALUES($1,$2,'live','https://tavio.example/','complete'),($3,$2,'test',NULL,'complete')",[storeId,commerceId,testStoreId]);
    calls=[];route=()=>({});readiness={blockers:[],canStartWizard:true};
    vi.stubEnv('META_BFF_URL','http://bff.test');vi.stubEnv('META_ACCOUNT_ID',ACC);vi.stubEnv('FB_BUSINESS_ID','1000000000000106');clearMetaAccountCache();
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
      const u=new URL(String(url)),c={method:init?.method??'GET',path:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):undefined};calls.push(c);
      if(c.path===`/bff/meta/accounts/${ACC}`)return Response.json({id:ACC,name:'Konto testowe',metaAccountId:'act_1000000000000101',pixelId:'px1',pageId:'pg1',currency:'PLN',status:'ACTIVE',timezone:'Europe/Warsaw'});
      if(c.path.endsWith('/launch/readiness'))return Response.json(readiness);
      const r=await route(c);return r instanceof Response?r:Response.json(r??{});
    }));
  });
  const promotionCalls=()=>calls.filter(c=>c.path.startsWith(`/bff/meta/accounts/${ACC}/page-promotion`));

  it('warunek piksela: opublikowany sklep bez konta Meta podpina się przy sprawdzeniu, raz i bez przepinania obcego konta',async()=>{
    const first=await launchOptions(productId,'pl-PL');
    expect(first.store).toMatchObject({ready:true,ownDomain:true,pixel:{id:'px1',matches:true,linkedNow:true}});
    expect((await baza().query('SELECT id,meta_konto_id::text AS konto,meta_piksel_id FROM stores ORDER BY id')).rows).toEqual([
      {id:storeId,konto:ACC,meta_piksel_id:'px1'},{id:testStoreId,konto:ACC,meta_piksel_id:'px1'}]);
    expect((await launchOptions(productId,'pl-PL')).store!.pixel).toEqual({id:'px1',matches:true,linkedNow:false});
    // Sklep podpięty do innego konta zostaje (przepina go dopiero start kampanii), a warunek mówi, że piksel jest inny.
    await baza().query('UPDATE stores SET meta_konto_id=$1,meta_piksel_id=$2',[OTHER,'px-old']);
    expect((await launchOptions(productId,'pl-PL')).store!.pixel).toEqual({id:'px-old',matches:false,linkedNow:false});
    expect((await baza().query('SELECT DISTINCT meta_piksel_id FROM stores')).rows).toEqual([{meta_piksel_id:'px-old'}]);
  });

  it('sklep bez własnej domeny nie wystarcza do kampanii — tam nie ma piksela ani zgody cookies',async()=>{
    await baza().query("UPDATE stores SET live_url='http://shops.localhost:8080/s/d1000003-0000-4000-8000-000000000003/live/' WHERE id=$1",[storeId]);
    expect((await launchOptions(productId,'pl-PL')).store).toMatchObject({ready:true,ownDomain:false});
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).rejects.toThrow('własnej domenie');
    expect(calls.some(c=>c.path.includes('/launch/full'))).toBe(false);
  });

  it('dostęp do reklam ze Strony: odczyt przez BFF zapamiętany na 2 min, „Sprawdź ponownie” czyta od razu, awaria = UNVERIFIED',async()=>{
    let status='ABSENT';
    route=c=>c.path.startsWith(`/bff/meta/accounts/${ACC}/page-promotion`)?{status,code:status==='ABSENT'?'PAGE_NOT_PROMOTABLE':'PAGE_PROMOTION_VERIFIED',message:'m',pageId:PAGE}:{};
    expect(await pagePromotion(ACC,PAGE)).toMatchObject({status:'ABSENT',code:'PAGE_NOT_PROMOTABLE',error:null});
    expect(promotionCalls().map(c=>c.path)).toEqual([`/bff/meta/accounts/${ACC}/page-promotion?pageId=${PAGE}`]);
    status='ELIGIBLE';
    expect((await pagePromotion(ACC,PAGE)).status).toBe('ABSENT');
    expect(promotionCalls()).toHaveLength(1);
    expect((await pagePromotion(ACC,PAGE,true)).status).toBe('ELIGIBLE');
    expect((await pagePromotion(ACC,PAGE,false,Date.now()+3*60_000)).status).toBe('ELIGIBLE');
    expect(promotionCalls()).toHaveLength(3);
    // Ścieżka produktu czyta ostatni odczyt (krok „Strona FB” bez dostępu do reklam to „wymaga akcji”).
    expect((await getProduct(productId)).facebook_promotion).toBe('ELIGIBLE');
    route=c=>c.path.includes('/page-promotion')?new Response(JSON.stringify({message:'Not Found'}),{status:404}):{};
    expect(await pagePromotion(ACC,PAGE,true)).toMatchObject({status:'UNVERIFIED',error:'Serwer Meta: Not Found'});
    await expect(pagePromotion(ACC,'61500000000003&x=1')).rejects.toThrow('Nieprawidłowe');
  });

  it('trasa /api/meta/page-promotion: Strona marki produktu, konto domyślne i portfolio; bez Strony — nic nie sprawdza',async()=>{
    route=c=>c.path.includes('/page-promotion')?{status:'ABSENT',code:'PAGE_NOT_PROMOTABLE'}:{};
    const r=await metaApi(new Request(`http://panel/api/meta/page-promotion?productId=${productId}&fresh=1`));
    expect(r!.status).toBe(200);
    expect(await r!.json()).toMatchObject({page:{id:PAGE,name:'Tavio'},account:{id:ACC,name:'Konto testowe'},promotion:{status:'ABSENT'},businessId:'1000000000000106'});
    await baza().query('UPDATE facebook_pages SET page_id=NULL WHERE product_id=$1',[productId]);calls=[];
    expect(await (await metaApi(new Request(`http://panel/api/meta/page-promotion?productId=${productId}`)))!.json()).toMatchObject({page:null,promotion:null});
    expect(promotionCalls()).toHaveLength(0);
  });

  it('start bez dostępu do reklam: odmowa na świeżym odczycie, bez zlecenia w Meta; po przypisaniu Strony start idzie',async()=>{
    let status='ABSENT';
    route=c=>c.path.includes('/page-promotion')||c.path.includes('/page-access')?{status}:c.path.endsWith('/launch/full/validate')?{valid:true}:c.path.endsWith('/launch/full/async')?{requestId:'req-1'}:{};
    await pagePromotion(ACC,PAGE);
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).rejects.toThrow('System przygotowuje dostęp automatycznie');
    expect(calls.some(c=>c.method==='POST'&&c.path.includes('/page-access'))).toBe(true);
    expect(promotionCalls()).toHaveLength(1);
    expect(calls.some(c=>c.path.includes('/launch/full'))).toBe(false);
    expect((await baza().query('SELECT count(*)::int AS n FROM meta_launches')).rows[0].n).toBe(0);
    status='ELIGIBLE';
    expect(await startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).toMatchObject({status:'accepted',activate:false});
    expect(calls.find(c=>c.path.endsWith('/launch/full/async'))!.body.pageId).toBe(PAGE);
  });

  it('nowa Strona dostaje dostęp przez worker; zwykły odczyt nie nadaje praw i udany grant jest zapamiętany',async()=>{
    route=c=>c.path.includes('/page-access')?{status:'ELIGIBLE',code:'PAGE_PROMOTION_VERIFIED'}:{status:'ABSENT'};
    await pagePromotion(ACC,PAGE);
    expect(calls.some(c=>c.method==='POST')).toBe(false);
    await baza().query("UPDATE meta_page_promotions SET checked_at=now()-interval '6 minutes'");
    expect(await pageAccessTick()).toMatchObject({checked:1,results:[{pageId:PAGE,status:'ELIGIBLE'}]});
    const writes=calls.filter(c=>c.method==='POST'&&c.path.includes('/page-access'));
    expect(writes.map(c=>c.path)).toEqual([`/bff/meta/accounts/${ACC}/page-access?pageId=${PAGE}`]);
    expect(await pageAccessTick()).toMatchObject({checked:0});
    expect((await pagePromotion(ACC,PAGE)).status).toBe('ELIGIBLE');
    await expect(ensurePageAccess(ACC,'99999&user=other')).rejects.toThrow('Nieprawidłowe');
  });

  it('witryna Strony: adres sklepu z ostatniego udanego przebiegu agenta (Strona sprzed sklepu go nie ma)',async()=>{
    expect((await launchOptions(productId,'pl-PL')).website).toBeNull();
    await baza().query("INSERT INTO facebook_page_runs(id,product_id,request,state,outcome,created_at) VALUES($1,$2,$3,'done','created',now()-interval '2 days'),($4,$2,$5,'done','failed',now())",
      [randomUUID(),productId,{prompt:'Strona ma mieć:\n- Nazwę: Tavio\n- Witrynę: https://tavio.example/\n- Zdjęcie profilowe: logo'},randomUUID(),{prompt:'- Witrynę: https://zla.example/'}]);
    expect((await launchOptions(productId,'pl-PL')).website).toBe('https://tavio.example/');
  });

  it('monitoring: tylko kampanie produktu z konta startu, harmonogram automatu i kampanie, których Meta już nie pokazuje',async()=>{
    for(const [campaign,created] of [[CAMPAIGN,'2026-10-29T09:00:00Z'],['120000000002','2026-10-20T09:00:00Z']])
      await baza().query("INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,meta_campaign_id,created_at) VALUES($1,$2,$3,$4,'completed',5000,$5,'{}',$6,$7)",
        [randomUUID(),productId,ACC,'k'+randomUUID(),[img],campaign,created]);
    await baza().query("INSERT INTO meta_autostop_state(id,last_run_at) VALUES(1,'2026-10-29T09:30:00Z')");
    route=c=>c.path.startsWith(`/bff/meta/accounts/${ACC}/command-center/campaigns`)?{items:[{id:CAMPAIGN,name:'Tavio — sprzedaż',status:'PAUSED',effectiveStatus:'PAUSED'},{id:'120000000099',name:'Obca',status:'ACTIVE',effectiveStatus:'ACTIVE'}]}
      :c.path.endsWith(`/campaigns/${CAMPAIGN}/hierarchy`)?{adSets:[{adSet:{id:'120000000101',name:'Tavio — PL — zdjęcia',status:'PAUSED',dailyBudget:5000},ads:[{id:'120000000201',name:'Tavio — reklama 1',status:'PAUSED'}]}]}:{};
    const view=await productCampaigns(productId,'last_7d');
    expect(view.account).toEqual({id:ACC,name:'Konto testowe',metaAccountId:'act_1000000000000101',currency:'PLN'});
    expect(view.campaigns.map(c=>[c.id,c.status,c.adSets.map(s=>[s.id,s.dailyBudget]),c.ads.length])).toEqual([[CAMPAIGN,'PAUSED',[['120000000101',5000]],1]]);
    expect(calls.some(c=>c.path.includes('/campaigns/120000000099/hierarchy'))).toBe(false);
    expect(view.missing).toEqual(['120000000002']);
    expect(view.app).toMatchObject({autostop:{mode:'on',intervalMin:30,lastRunAt:new Date('2026-10-29T09:30:00Z')},campaigns:{[CAMPAIGN]:{productId,launch:{status:'completed',activate:false,startedAt:null}}}});
    // Produkt bez kampanii z panelu: pusty monitoring, bez wołania Meta.
    await baza().query('DELETE FROM meta_launches');calls=[];
    expect(await productCampaigns(productId,'last_7d')).toMatchObject({account:null,campaigns:[],missing:[]});
    expect(calls).toHaveLength(0);
  });
  // Po starcie CZ Meta ograniczyła zapytania konta; sprawdzenie nadpisało gotową Stronę „brakiem
  // dostępu do reklam”, a wiersz konta powtarzał komunikat o Stronie konta. Przerwa to osobny stan z końcem, nie brak dostępu.
  it('przerwa Meta: znany stan Strony zostaje, do końca przerwy bez pytania BFF; konto bez komunikatu o Stronie konta, a start czeka do końca przerwy',async()=>{
    const until=new Date(Date.now()+20*60_000).toISOString();
    const promo=(r:unknown)=>{route=c=>c.path.startsWith(`/bff/meta/accounts/${ACC}/page-promotion`)?r:{};};
    promo({status:'ELIGIBLE',code:'PAGE_PROMOTION_VERIFIED'});
    expect((await pagePromotion(ACC,PAGE)).status).toBe('ELIGIBLE');
    promo({status:'UNVERIFIED',code:'META_RATE_LIMITED',message:'Meta chwilowo ogranicza zapytania.',retryAt:until});
    expect(await pagePromotion(ACC,PAGE,true)).toMatchObject({status:'ELIGIBLE',code:'PAGE_PROMOTION_VERIFIED',retryAt:until});
    calls=[];
    expect((await pagePromotion(ACC,PAGE,true)).status).toBe('ELIGIBLE');
    expect(promotionCalls()).toEqual([]);
    // Strona bez znanego stanu: UNVERIFIED z kodem przerwy i jej końcem.
    await baza().query('DELETE FROM meta_page_promotions');
    expect(await pagePromotion(ACC,PAGE,true)).toMatchObject({status:'UNVERIFIED',code:'META_RATE_LIMITED',retryAt:until});
    // Worker dostępu Stron nie podchodzi w czasie przerwy.
    calls=[];
    expect(await pageAccessTick()).toMatchObject({checked:0});
    expect(calls.some(c=>c.path.includes('/page-access'))).toBe(false);
    // Po przerwie odczyt wraca i zdejmuje jej koniec.
    await baza().query("UPDATE meta_page_promotions SET retry_at=now()-interval '1 second'");
    promo({status:'ELIGIBLE',code:'PAGE_PROMOTION_VERIFIED'});
    expect(await pagePromotion(ACC,PAGE,true)).toMatchObject({status:'ELIGIBLE',retryAt:null});
    // Konto: przerwa jako pauseUntil (bez blokady konta), a start czeka z ludzkim powodem i bez zlecenia w Meta.
    readiness={canStartWizard:false,blockers:[{code:'META_RATE_LIMITED',message:'Meta chwilowo ogranicza zapytania.',retryAt:until}]};
    expect((await launchOptions(productId,'pl-PL')).account).toMatchObject({ready:true,blockers:[],pauseUntil:until});
    await expect(startLaunch({productId,assetIds:[img],requestId:randomUUID(),marketId:'pl-PL'})).rejects.toThrow('Meta chwilowo ogranicza zapytania z konta reklamowego');
    expect(calls.some(c=>c.path.includes('/launch/full'))).toBe(false);
    // Strona KONTA (nie marki) z BFF nie trafia do wiersza konta — reklamy idą tylko ze Strony marki.
    readiness={canStartWizard:false,blockers:[{code:'PAGE_PROMOTION_UNVERIFIED',message:'Nie udało się potwierdzić dostępności strony w Meta.'}]};
    expect((await launchOptions(productId,'pl-PL')).account).toMatchObject({ready:true,blockers:[],pauseUntil:null});
    readiness={canStartWizard:false,blockers:[{code:'META_ACCOUNT_NOT_ACTIVE',message:'Account must be ACTIVE before launching campaigns.'}]};
    expect((await launchOptions(productId,'pl-PL')).account).toMatchObject({ready:false,blockers:['Account must be ACTIVE before launching campaigns.']});
  });
});
