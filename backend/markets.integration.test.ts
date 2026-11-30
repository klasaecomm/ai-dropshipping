// Rynki docelowe na prawdziwym PostgreSQL: globalny default z rewizją, snapshot rynku przy przyjęciu
// zlecenia, dziedziczenie z istniejącej kreacji, retry bez czytania nowego defaultu, rozdzielone galerie i kampanie PL/DE
// tego samego produktu, sklep innego rynku na wspólnej domenie. Bez płatnych wywołań.
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {createStage,getSession,getStages,resumeSession} from './workflow';
import {marketSetting,saveMarketSetting,MarketConflict,MarketSnapshotError,sessionMarket} from './markets';
import {ownStore,ownView} from './own/store';
import {researchProductBasis} from './research-source';
import {readyCreatives,launchPayload} from './meta-launch';
import {storeBuilderHandler} from './store-builder';
import {attachSharedDomain,domainAlternates,routeForBuild,storeMarket} from './store-market';
import {storefront} from './store-runtime';
import {MARKET_PROFILES,snapshotMarket,STORE_ERRORS} from '../shared/markets';
import {launchState} from './store-launch';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000e1';
const searchId='00000000-0000-4000-8000-0000000000e2';
const selected={ready:true,product_id:'1005009000001',sku_id:'12000000001',assets:[],variant:{label:'Szara'},details:{title:'Pet glove',properties:[],descriptionHtml:'<p>Glove</p>'}};

describe.skipIf(!enabled)('rynki docelowe',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  afterAll(async()=>{await closeDb();});
  async function session(stage:string,input:any,result:any,extra:{market_id?:string}={}){
    return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now(),$6) RETURNING id",[randomUUID(),productId,stage,input,result,extra.market_id??null])).rows[0].id;
  }
  beforeEach(async()=>{
    await baza().query('TRUNCATE product_markets,store_market_routes,store_launches,store_build_runs,store_build_drafts,meta_launches,market_shipping_quotes,own_creatives,own_concepts,own_series,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions,app_market_setting CASCADE');
    await baza().query("INSERT INTO app_market_setting(id,market_id) VALUES('global','pl-PL')");
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Rękawica','r','r','example.com/r','https://example.com/r','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    await session('supplier',{},{summary:'s',selected_product:selected});
    await session('research',{previous:{supplier:{selected_product:selected}}},{summary:'r',product_basis:researchProductBasis(selected)});
    await session('brand',{},{summary:'b',brand_flow:'research_v2',name:'Vexilo',approval:{status:'approved'}});
  });
  const own=(job:any,extra:any={})=>createStage(productId,'own',{request_id:randomUUID(),own:job,...extra});
  const finish=(id:string)=>baza().query("UPDATE app_sessions SET status='completed',result='{\"summary\":\"ok\"}' WHERE id=$1",[id]);

  it('globalny default ma rewizję; nieaktualna karta dostaje konflikt zamiast nadpisania',async()=>{
    const start=await marketSetting();expect(start.market_id).toBe('pl-PL');
    const de=await saveMarketSetting('de-DE',start.revision,'panel');expect(de.market_id).toBe('de-DE');expect(de.revision).toBe(start.revision+1);
    await expect(saveMarketSetting('cs-CZ',start.revision,'panel')).rejects.toBeInstanceOf(MarketConflict);
    await expect(saveMarketSetting('xx-XX',de.revision,'panel')).rejects.toThrow('Nieznany profil');
    expect((await marketSetting()).market_id).toBe('de-DE');
  });

  it('nowe zlecenie zapisuje snapshot rynku; retry i wznowienie nie czytają nowego defaultu',async()=>{
    const s0=await marketSetting();await saveMarketSetting('de-DE',s0.revision,'panel');
    const {id}=await own({job:'concepts',source:'research',count:1});
    let s=await getSession(id);expect(s.market_id).toBe('de-DE');expect(s.input.market).toMatchObject({id:'de-DE',country:'DE',currency:'EUR',content_locale:'de-DE',profile_version:1,origin:'global-default'});
    // Operator przełącza na Czechy w trakcie zlecenia; zlecenie przerwane i wznowione zostaje niemieckie.
    const s1=await marketSetting();await saveMarketSetting('cs-CZ',s1.revision,'panel');
    await baza().query("UPDATE app_sessions SET status='failed',error='x' WHERE id=$1",[id]);
    await resumeSession(id);s=await getSession(id);
    expect(s.status).toBe('queued');expect(s.market_id).toBe('de-DE');expect(sessionMarket(s).id).toBe('de-DE');
    // Nieaktualna rewizja karty: konflikt przed zapisaniem pracy.
    await baza().query("UPDATE app_sessions SET status='cancelled' WHERE id=$1",[id]);
    await expect(own({job:'concepts',source:'research',count:1},{market_revision:s1.revision})).rejects.toThrow('Rynek w panelu jest nieaktualny');
  });

  it('praca na istniejącej kreacji dziedziczy jej rynek, a mieszanie rynków jest odrzucane',async()=>{
    const pl=await session('own',{},{summary:'pl'});const plConcept=await ownStore.addConcept(productId,pl,{source:'research',angle:'PL'});
    const plCreative=await ownStore.addCreative(productId,plConcept.id);
    const s0=await marketSetting();await saveMarketSetting('de-DE',s0.revision,'panel');
    const fix=await own({job:'correct',creative_id:plCreative.id,text:'Popraw literówkę w nagłówku'});
    const fixed=await getSession(fix.id);expect(fixed.market_id).toBe('pl-PL');expect(fixed.input.market.origin).toBe('legacy');
    await finish(fix.id);
    const de=await own({job:'concepts',source:'research',count:1});await finish(de.id);
    const deConcept=await ownStore.addConcept(productId,de.id,{source:'research',angle:'DE'});const deCreative=await ownStore.addCreative(productId,deConcept.id);
    expect(deConcept.market_id).toBe('de-DE');expect((await ownStore.creative(deCreative.id,productId)) as any).toMatchObject({market_id:'de-DE'});
    await expect(own({job:'regenerate',creative_ids:[plCreative.id,deCreative.id]})).rejects.toThrow('różnych rynków');
    // Stara kreacja PL (bez rynku) razem z nową PL ze snapshotem: ten sam rynek, snapshot nowej — nie „uszkodzony zapis”.
    await saveMarketSetting('pl-PL',(await marketSetting()).revision,'panel');
    const plNew=await own({job:'concepts',source:'research',count:1});await finish(plNew.id);
    const plNewCreative=await ownStore.addCreative(productId,(await ownStore.addConcept(productId,plNew.id,{source:'research',angle:'PL nowy'})).id);
    const both=await own({job:'regenerate',creative_ids:[plCreative.id,plNewCreative.id]});
    expect((await getSession(both.id)).input.market).toMatchObject({id:'pl-PL',origin:'inherited',inherited_from:{id:plNewCreative.id}});
  });

  it('poprawka istniejącej kreacji dziedziczy zapisaną wersję profilu, nie bieżący wpis rejestru; uszkodzony zapis to jawny błąd',async()=>{
    const s0=await marketSetting();await saveMarketSetting('de-DE',s0.revision,'panel');
    const de=await own({job:'concepts',source:'research',count:1});await finish(de.id);
    const concept=await ownStore.addConcept(productId,de.id,{source:'research',angle:'DE'});const creative=await ownStore.addCreative(productId,concept.id);
    const original=(await getSession(de.id)).input.market;expect(original).toMatchObject({id:'de-DE',profile_version:1,ship_countries:['DE']});
    // Rejestr profilu zmienia się po wdrożeniu (nowa wersja, inne dane), a panel ma już inny default.
    const profile=MARKET_PROFILES.find(m=>m.id==='de-DE')!,saved=structuredClone(profile);
    try{
      Object.assign(profile,{version:2,ship_countries:['DE','AT'],stripe_locale:'de-x'});
      const s1=await marketSetting();await saveMarketSetting('cs-CZ',s1.revision,'panel');
      for(const job of [{job:'correct',creative_id:creative.id,text:'Popraw literówkę'},{job:'regenerate',creative_ids:[creative.id]}]){
        const r=await own(job),s=await getSession(r.id);
        expect(s.market_id).toBe('de-DE');
        expect(s.input.market).toMatchObject({id:'de-DE',profile_version:1,version:1,ship_countries:['DE'],stripe_locale:'de',origin:'inherited',inherited_from:{kind:'creative',id:creative.id,session_id:de.id}});
        expect(sessionMarket(s).profile_version).toBe(1);await finish(r.id);
      }
      // Nowa praca (bez rodzica) bierze bieżący default i bieżącą wersję rejestru.
      await saveMarketSetting('de-DE',(await marketSetting()).revision,'panel');
      const fresh=await own({job:'concepts',source:'research',count:1});expect((await getSession(fresh.id)).input.market).toMatchObject({profile_version:2,ship_countries:['DE','AT'],origin:'global-default'});await finish(fresh.id);
      // Kreacje z różnych wersji profilu nie dostają zgadniętej wspólnej wersji.
      const c2=await ownStore.addConcept(productId,fresh.id,{source:'research',angle:'DE v2'});const v2=await ownStore.addCreative(productId,c2.id);
      await expect(own({job:'regenerate',creative_ids:[creative.id,v2.id]})).rejects.toThrow('różne wersje profilu rynku de-DE');
    }finally{Object.assign(profile,saved);}
    // Uszkodzony snapshot rynku zagranicznego: bez cichego powrotu do PL — w poprawce, w odczycie sesji i w sklepie.
    const broken=await session('own',{market:{id:'de-DE'}},{summary:'x'},{market_id:'de-DE'});
    const bc=await ownStore.addConcept(productId,broken,{source:'research',angle:'X'});const bcr=await ownStore.addCreative(productId,bc.id);
    await expect(own({job:'correct',creative_id:bcr.id,text:'Popraw literówkę w nagłówku'})).rejects.toBeInstanceOf(MarketSnapshotError);
    expect(()=>sessionMarket(({market_id:'de-DE',input:{market:{id:'de-DE'}}}))).toThrow('uszkodzony');
    expect(()=>sessionMarket(({market_id:'de-DE',input:{}}))).toThrow('uszkodzony');
    expect(()=>sessionMarket(({market_id:'cs-CZ',input:{market:snapshotMarket('de-DE','global-default')}}))).toThrow('uszkodzony');
    expect(sessionMarket({market_id:null,input:{},created_at:'2026-10-01T00:00:00Z'})).toMatchObject({id:'pl-PL',origin:'legacy'});
    expect(()=>storeMarket({market:{id:'de-DE',pl:{kraj:'Niemcy'}}})).toThrow('uszkodzony');
    expect(storeMarket({})).toMatchObject({id:'pl-PL',origin:'legacy'});expect(storeMarket({market:snapshotMarket('de-DE','global-default')}).id).toBe('de-DE');
  });

  it('ten sam produkt: galerie, etapy i kampania PL i DE nie mieszają się',async()=>{
    const pl=await session('own',{},{summary:'pl'});await session('creatives',{},{creatives:[]},{market_id:'pl-PL'});
    const plConcept=await ownStore.addConcept(productId,pl,{source:'research',angle:'Polski tekst'});await ownStore.addCreative(productId,plConcept.id);
    const deSession=await session('own',{market:{id:'de-DE'}},{summary:'de'},{market_id:'de-DE'});
    const deConcept=await ownStore.addConcept(productId,deSession,{source:'research',angle:'Deutscher Text'});await ownStore.addCreative(productId,deConcept.id);
    expect((await ownStore.concepts(productId,'pl-PL')).map(c=>c.angle)).toEqual(['Polski tekst']);
    expect((await ownStore.concepts(productId,'de-DE')).map(c=>c.angle)).toEqual(['Deutscher Text']);
    expect((await ownView(productId,'de-DE')).concepts.map((c:any)=>c.angle)).toEqual(['Deutscher Text']);
    const stagesDe=await getStages(productId,'de-DE'),stagesPl=await getStages(productId,'pl-PL');
    expect(stagesDe.find(s=>s.key==='own')).toMatchObject({session_id:deSession,market_id:'de-DE'});
    expect(stagesPl.find(s=>s.key==='own')).toMatchObject({session_id:pl,market_id:'pl-PL'});
    expect(stagesDe.find(s=>s.key==='creatives')?.status).toBe('idle');
    // Gotowe kreacje kampanii tylko z rynku kampanii.
    const asset=async(sessionId:string,concept:string)=>{const a=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','a.png','image/png',1,$3,'k') RETURNING id",[productId,sessionId,randomUUID()])).rows[0].id;
      await baza().query("UPDATE own_creatives SET status='done',asset_id=$2 WHERE concept_id=$1",[concept,a]);return a;};
    const plAsset=await asset(pl,plConcept.id),deAsset=await asset(deSession,deConcept.id);
    expect((await readyCreatives(productId,'pl-PL')).map(c=>c.assetId)).toEqual([plAsset]);
    expect((await readyCreatives(productId,'de-DE')).map(c=>c.assetId)).toEqual([deAsset]);
    // Kraje pracują równolegle: praca PL blokuje tylko kolejną pracę PL, DE rusza obok niej.
    const running=await session('own',{},{},{market_id:'pl-PL'});await baza().query("UPDATE app_sessions SET status='running',result=NULL WHERE id=$1",[running]);
    expect((await getStages(productId,'de-DE')).find(s=>s.key==='own')).not.toHaveProperty('other_market_active');
    await expect(own({job:'concepts',source:'research',count:1})).rejects.toThrow('rynek: Polska');
    const s0=await marketSetting();await saveMarketSetting('de-DE',s0.revision,'panel');
    expect((await getSession((await own({job:'concepts',source:'research',count:1})).id)).market_id).toBe('de-DE');
  });

  it('kampania kieruje na kraj rynku, a budżet zostaje w walucie konta',()=>{
    const p=launchPayload({productId,brand:'Vexilo',liveUrl:'https://vexilo.example/de-de/',pixelId:'px',pageId:'1000000000000102',budgets:{image:5000},idempotencyKey:'k',countries:['DE'],creatives:[{assetId:randomUUID(),source:'own',label:'x',media:'image',sha256:'s',headline:'Nie wieder Haare',primaryText:'Text',url:'u'}]});
    expect(JSON.parse(p.adSets[0].targetingJson)).toEqual({geo_locations:{countries:['DE']}});
    expect(p.adSets[0].dailyBudget).toBe(5000);expect(p.creatives[0].landingUrl).toContain('https://vexilo.example/de-de/?utm_source=meta');
    expect(JSON.parse(launchPayload({productId,brand:'B',liveUrl:'https://b.pl/',pixelId:'p',pageId:'1000000000000102',idempotencyKey:'k',creatives:[{assetId:randomUUID(),source:'own',label:'x',media:'video',sha256:'s',headline:'',primaryText:'',url:'u'}]}).adSets[0].targetingJson)).toEqual({geo_locations:{countries:['PL']}});
  });

  it('wybór szablonu przypina rynek; ten sam request z innym rynkiem to konflikt, sklep PL ma dotychczasowy odcisk',async()=>{
    const call=async(body:any)=>{const r=await storeBuilderHandler(new Request('http://t/api/store-builder',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,body:await r!.json()};};
    const catalog=(await call({action:'catalog'})).body.templates;const template=catalog[0].id,requestId=randomUUID();
    const pl=await call({action:'save',product_id:productId,template_id:template,notes:'',request_id:requestId});
    expect(pl.status).toBe(201);expect(pl.body.draft.market_id).toBe('pl-PL');expect(pl.body.draft.spec.market).toMatchObject({id:'pl-PL',currency:'PLN'});
    const s0=await marketSetting();await saveMarketSetting('de-DE',s0.revision,'panel');
    expect((await call({action:'save',product_id:productId,template_id:template,notes:'',request_id:requestId})).status).toBe(409);
    const de=await call({action:'save',product_id:productId,template_id:template,notes:'',request_id:randomUUID()});
    expect(de.body.draft.spec.market).toMatchObject({id:'de-DE',currency:'EUR',ship_countries:['DE']});
  });

  it('publiczne /checkout, /offer i brak pliku sklepu DE mówią po niemiecku z kodem; sklep PL zachowuje dotychczasowe komunikaty',async()=>{
    vi.stubEnv('COMMERCE_BACKEND','local');vi.stubEnv('COMMERCE_PUBLIC','off');
    try{
      const shop=async(market:string,saleStage:string)=>{
        const d=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction',$5) RETURNING id",
          [randomUUID(),productId,randomUUID(),{source:'ai',product_id:productId,market:snapshotMarket(market,'global-default')},market])).rows[0].id;
        const hash=randomUUID().replace(/-/g,'').repeat(2);
        const id=(await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,market_id,candidate_hash,sale_stage) VALUES($1,$2,$3,'v','full','reviewing',$4,$5,$6) RETURNING id",[randomUUID(),d,randomUUID(),market,hash,saleStage])).rows[0].id;
        return `http://shops.localhost:8080/s/${id}/${hash}/`;
      };
      const call=async(url:string,init:RequestInit={})=>{const r=(await storefront(new Request(url,{...init,headers:{host:'shops.localhost:8080','content-type':'application/json',...(init.headers??{})}})))!;return {status:r.status,text:await r.text()};};
      const post=(url:string,body:string,key:string|null='k-1')=>call(url+'checkout',{method:'POST',body,headers:key?{'idempotency-key':key}:{}});
      const de=STORE_ERRORS.de,deDesign=await shop('de-DE','design'),deSale=await shop('de-DE','sale'),plSale=await shop('pl-PL','sale');
      const polish=/Nieprawidłowa|Brak identyfikatora|Błąd checkoutu|Cena chwilowo|Podgląd wyglądu|Nie znaleziono|Sprzedaż|Nieznan|włączona/;
      const cases:[Promise<{status:number;text:string}>,number,string,string][]=[
        [post(deDesign,'{"quantity":1}'),409,de.sale_not_ready,'SALE_NOT_READY'],
        [post(deSale,'{"quantity":0}'),422,de.invalid_quantity,'INVALID_QUANTITY'],
        [post(deSale,'{"quantity":1}',null),422,de.invalid_request,'MISSING_IDEMPOTENCY_KEY'],
        [post(deSale,'nie json'),422,de.invalid_request,'INVALID_REQUEST'],
        // Wewnętrzny błąd commerce (polski komunikat operatora) nie trafia do klienta sklepu DE — dawny zakup i koszyk ({items}).
        [post(deSale,'{"quantity":1}'),422,de.checkout_unavailable,'CHECKOUT_FAILED'],
        [post(deSale,'{"items":[{"quantity":1}]}'),422,de.checkout_unavailable,'CHECKOUT_FAILED'],
        [post(deSale,'{"items":[{"quantity":21}]}'),422,de.invalid_quantity,'INVALID_QUANTITY'],
      ];
      for(const [pending,status,error,code] of cases){
        const r=await pending,body=JSON.parse(r.text);
        expect(r.status,code).toBe(status);expect(body,code).toMatchObject({error,code:expect.any(String)});expect(r.text,code).not.toMatch(polish);
        if(code!=='CHECKOUT_FAILED')expect(body.code).toBe(code);
      }
      const offer=await call(deSale+'offer');expect(offer.status).toBe(503);
      expect(JSON.parse(offer.text)).toMatchObject({error:de.price_unavailable,code:'PRICE_UNAVAILABLE',text:{placeholder:'Preis in Vorbereitung'}});
      const missing=await call(deSale+'brak.png');expect(missing).toEqual({status:404,text:de.not_found});
      // Sklep PL: te same sytuacje z dotychczasowymi polskimi komunikatami (plus kod).
      expect(JSON.parse((await post(plSale,'{"quantity":0}')).text)).toEqual({error:'Nieprawidłowa ilość',code:'INVALID_QUANTITY'});
      expect(JSON.parse((await post(plSale,'{"quantity":1}',null)).text)).toEqual({error:'Brak identyfikatora checkoutu',code:'MISSING_IDEMPOTENCY_KEY'});
      expect(JSON.parse((await call(plSale+'offer')).text)).toMatchObject({error:'Cena chwilowo niedostępna',code:'PRICE_UNAVAILABLE'});
      expect(await call(plSale+'brak.png')).toEqual({status:404,text:'Nie znaleziono'});
    }finally{vi.unstubAllEnvs();}
  });

  it('wersja innego rynku dołącza do kupionej domeny pod ścieżką rynku i dostaje powiązania hreflang',async()=>{
    const draft=async(market:string)=>(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction',$5) RETURNING id",
      [randomUUID(),productId,randomUUID(),{source:'ai',product_id:productId,market:{id:market,path:market.toLowerCase(),pl:{kraj:'x'}}},market])).rows[0].id;
    const run=async(d:string,market:string)=>(await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,market_id) VALUES($1,$2,$3,'v','full','ready',$4) RETURNING id",[randomUUID(),d,randomUUID(),market])).rows[0].id;
    const plBuild=await run(await draft('pl-PL'),'pl-PL');
    await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at) VALUES($1,'ready','vexilo.example','kontakt@vexilo.example',now())",[plBuild]);
    const deBuild=await run(await draft('de-DE'),'de-DE');
    const route=await attachSharedDomain(baza(),deBuild);
    expect(route).toMatchObject({domain:'vexilo.example',path:'de-de',owner_build_id:plBuild});
    expect(await routeForBuild(deBuild)).toMatchObject({path:'de-de'});
    const state=await launchState(deBuild);
    expect(state.launch).toMatchObject({domain:'vexilo.example',contact_email:'kontakt@vexilo.example',path:'de-de',shared_from:plBuild});expect(state.quotes).toEqual([]);
    expect(await domainAlternates('vexilo.example')).toEqual({alternates:[{hreflang:'pl-PL',href:'https://vexilo.example/'},{hreflang:'de-DE',href:'https://vexilo.example/de-de/'}],x_default:'https://vexilo.example/'});
    // Wejście na korzeń z Niemiec (kraj z workera domeny) trafia do wersji niemieckiej z UTM; z Polski, z przełącznika języka
    // (Referer z tej domeny) i dla robotów zostaje korzeń; bez kraju decyduje język przeglądarki.
    const visit=async(headers:Record<string,string>)=>{const r=(await storefront(new Request('http://shops.localhost:8080/d/vexilo.example/?utm_source=fb',{headers:{host:'shops.localhost:8080',...headers}})))!;return r.status===302?r.headers.get('location'):null;};
    expect(await visit({'x-visitor-country':'DE'})).toBe('https://vexilo.example/de-de/?utm_source=fb');
    expect(await visit({'cf-ipcountry':'AT','accept-language':'de-AT,de;q=0.9'})).toBe('https://vexilo.example/de-de/?utm_source=fb');
    expect(await visit({'accept-language':'de-DE,de;q=0.9,en;q=0.8'})).toBe('https://vexilo.example/de-de/?utm_source=fb');
    expect(await visit({'x-visitor-country':'PL','accept-language':'de'})).toBeNull();
    expect(await visit({'x-visitor-country':'DE',referer:'https://vexilo.example/de-de/'})).toBeNull();
    expect(await visit({'x-visitor-country':'DE','user-agent':'facebookexternalhit/1.1'})).toBeNull();
    expect(await visit({'x-visitor-country':'US','accept-language':'en-US'})).toBeNull();
    // Druga budowa tego samego rynku co właściciel domeny nie dołącza (zostaje dotychczasowy wybór domeny).
    expect(await attachSharedDomain(baza(),await run(await draft('pl-PL'),'pl-PL'))).toBeNull();
  });
});
