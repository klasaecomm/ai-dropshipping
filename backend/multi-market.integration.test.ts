// Wiele krajów naraz (każdy krok robi się automatycznie dla każdego zaznaczonego kraju) na prawdziwym PostgreSQL: ustawienie z listą rynków i rewizją, sesja na każdy kraj ze stałym identyfikatorem
// (Polska z dotychczasowym), częściowa porażka, blokady, wznowienie i auto-recovery w obrębie rynku, kopie z autopilota
// po zatwierdzeniu marki. Bez płatnych wywołań — zlecenia tylko trafiają do kolejki.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {prepareCopySources,createStage,getSession,recoverStale,resumeSession} from './workflow';
import {marketSetting,saveMarketSetting,MarketConflict} from './markets';
import {derivedRequestId} from './research-chain';
import {researchProductBasis} from './research-source';
import {ownStore} from './own/store';
import {productMarkets} from './product-list';
import {handler} from './index';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000c1';
const searchId='00000000-0000-4000-8000-0000000000c2';
const selected={ready:true,product_id:'1005009000002',sku_id:'12000000002',assets:[],variant:{label:'Szara'},details:{title:'Pet glove',properties:[],descriptionHtml:'<p>Glove</p>'}};
const call=async(method:string,path:string,body?:any)=>{const r=await handler(new Request(`http://panel.test${path}`,{method,...(body!==undefined?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})}));return {status:r!.status,body:await r!.json()};};

describe.skipIf(!enabled)('wiele rynków naraz',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  // Zlecenia z tego pliku tylko czekają w kolejce — nie zostawiamy ich workerom kolejnych plików testów.
  const clean=()=>baza().query('TRUNCATE product_markets,own_creatives,own_concepts,own_series,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions,app_market_setting CASCADE');
  afterAll(async()=>{await clean();await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL'])");await closeDb();});
  let brandId='';
  async function session(stage:string,input:any,result:any,extra:{market_id?:string|null;status?:string}={}){
    return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,$3,'t','t',$4,$5,$6,now(),$7) RETURNING id",
      [randomUUID(),productId,stage,input,extra.status??'completed',result,extra.market_id??null])).rows[0].id as string;
  }
  beforeEach(async()=>{
    await clean();
    await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL'])");
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Rękawica','r','r','example.com/r','https://example.com/r','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    await session('ads',{},{ads:[{id:'a1',source:'gethookd',media_asset_ids:[]}]});
    await session('store',{},{summary:'sklep'});
    await session('supplier',{},{summary:'s',selected_product:selected});
    await session('research',{previous:{supplier:{selected_product:selected}}},{summary:'r',product_basis:researchProductBasis(selected)});
    brandId=await session('brand',{},{summary:'b',brand_flow:'research_v2',name:'Vexilo',approval:{status:'approved',auto_copy:true}});
  });
  const choose=async(ids:string[])=>saveMarketSetting(ids,(await marketSetting()).revision,'panel');
  // Praca „Własnych” od zera na każdy kraj: scenariusz wideo (seria zdjęć powstaje tylko w rynku głównym — tłumaczenia).
  const concepts=(request_id=randomUUID(),extra:any={})=>createStage(productId,'own',{request_id,own:{job:'concepts',source:'research',count:1,medium:'wideo'},...extra});
  const marketsOf=async()=>(await baza().query('SELECT market_id FROM product_markets WHERE product_id=$1 ORDER BY added_at,market_id',[productId])).rows.map((r:any)=>r.market_id);

  it('ustawienie: lista krajów z rewizją, rynek główny w market_id, stary panel z jednym rynkiem, konflikt nieaktualnej karty',async()=>{
    const start=(await call('GET','/api/settings/market')).body;
    expect(start).toMatchObject({market_id:'pl-PL',market_ids:['pl-PL']});
    const put=(body:any)=>call('PUT','/api/settings/market',body);
    const multi=await put({market_ids:['de-DE','pl-PL','fr-BE'],expected_revision:start.revision});
    expect(multi.status).toBe(200);
    expect(multi.body).toMatchObject({market_id:'de-DE',market_ids:['de-DE','pl-PL','fr-BE'],label:'Niemcy · niemiecki · EUR',revision:start.revision+1,profile:{id:'de-DE'}});
    // Zgodność wstecz: kolumna market_id zawsze równa się pierwszemu zaznaczonemu rynkowi.
    expect((await baza().query("SELECT market_id,market_ids FROM app_market_setting WHERE id='global'")).rows[0]).toEqual({market_id:'de-DE',market_ids:['de-DE','pl-PL','fr-BE']});
    expect((await call('GET','/api/markets')).body.setting).toMatchObject({market_id:'de-DE',market_ids:['de-DE','pl-PL','fr-BE']});
    // Inna karta z nieaktualną rewizją: 409, bez zmiany.
    const stale=await put({market_ids:['pl-PL'],expected_revision:start.revision});
    expect(stale.status).toBe(409);expect(stale.body.error).toContain('Rynek zmieniono w międzyczasie');
    await expect(saveMarketSetting(['pl-PL'],start.revision,'panel')).rejects.toBeInstanceOf(MarketConflict);
    // Co najmniej jeden kraj, tylko znane profile, bez powtórzeń.
    expect((await put({market_ids:[],expected_revision:multi.body.revision})).status).toBe(400);
    expect((await put({market_ids:['xx-XX'],expected_revision:multi.body.revision})).body.error).toContain('Nieznany profil rynku');
    expect((await put({market_ids:['pl-PL','pl-PL'],expected_revision:multi.body.revision})).body.error).toContain('dwa razy');
    expect((await marketSetting()).market_ids).toEqual(['de-DE','pl-PL','fr-BE']);
    // Stary panel (jeden market_id) ustawia listę jednego rynku.
    const single=await put({market_id:'cs-CZ',expected_revision:multi.body.revision});
    expect(single.body).toMatchObject({market_id:'cs-CZ',market_ids:['cs-CZ'],revision:multi.body.revision+1});
  });

  it('nowa praca rusza dla każdego kraju: Polska z dotychczasowym identyfikatorem, ponowione kliknięcie daje te same sesje',async()=>{
    await choose(['pl-PL','de-DE','cs-CZ']);
    const request_id=randomUUID();
    const first=await concepts(request_id);
    expect(first.sessions!.map(s=>[s.market_id,s.created])).toEqual([['pl-PL',true],['de-DE',true],['cs-CZ',true]]);
    expect(first.id).toBe(first.sessions![0].id);expect(first.created).toBe(true);
    const rows=await Promise.all(first.sessions!.map(s=>getSession(s.id!)));
    expect(rows.map(r=>[r.market_id,r.input.market.id,r.input.market.origin])).toEqual([['pl-PL','pl-PL','global-default'],['de-DE','de-DE','global-default'],['cs-CZ','cs-CZ','global-default']]);
    expect(rows[0].request_id).toBe(request_id);
    expect(rows[1].request_id).toBe(derivedRequestId(request_id,'market:de-DE'));
    expect(rows[2].request_id).toBe(derivedRequestId(request_id,'market:cs-CZ'));
    expect(await marketsOf()).toEqual(['pl-PL','de-DE','cs-CZ']);
    // Podwójne kliknięcie: te same sesje, nic nowego.
    const again=await concepts(request_id);
    expect(again.sessions).toEqual(first.sessions!.map(s=>({...s,created:false})));
    expect(Number((await baza().query("SELECT count(*) FROM app_sessions WHERE product_id=$1 AND stage='own'",[productId])).rows[0].count)).toBe(3);
    // Kopie konkurencji: tylko rynek główny;
    // kraje dostaną kopie ulubionych gotowych reklam (copy-counterparts.ts).
    await baza().query("UPDATE app_sessions SET status='completed' WHERE stage='own'");
    const copy=await createStage(productId,'creatives',{request_id:randomUUID()});
    expect(copy.sessions!.map(s=>[s.market_id,s.created])).toEqual([['pl-PL',true]]);
    // Seria zdjęć: tylko rynek główny produktu; kraje dostaną tłumaczenia ulubionych.
    await baza().query("UPDATE app_sessions SET status='completed' WHERE stage IN ('own','creatives')");
    const photos=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',count:1}});
    expect(photos.sessions!.map(s=>[s.market_id,s.created])).toEqual([['pl-PL',true]]);
    expect((await getSession(photos.id)).input.options.market_group).toBeTruthy();
    // Kraje z rozdziału nowej pracy są krajami z uzupełnianiem (tłumaczenia ulubionych), rynek główny — nie.
    expect((await baza().query('SELECT market_id,auto_fill FROM product_markets WHERE product_id=$1 ORDER BY market_id',[productId])).rows)
      .toEqual([{market_id:'cs-CZ',auto_fill:true},{market_id:'de-DE',auto_fill:true},{market_id:'pl-PL',auto_fill:false}]);
  });

  it('zlecenia niezależne od języka idą raz na rynek główny; praca na kreacjach zostaje na ich rynku; zasady na galerii oglądanego kraju',async()=>{
    await choose(['de-DE','pl-PL']);
    const angles=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'angles'}});
    expect(angles.sessions).toBeUndefined();expect((await getSession(angles.id)).market_id).toBe('de-DE');
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[angles.id]);
    const pl=await session('own',{},{summary:'pl'});
    const creative=await ownStore.addCreative(productId,(await ownStore.addConcept(productId,pl,{source:'research',angle:'PL'})).id);
    const fix=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'correct',creative_id:creative.id,text:'Popraw literówkę w nagłówku'}});
    expect(fix.sessions).toBeUndefined();expect((await getSession(fix.id)).market_id).toBe('pl-PL');
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[fix.id]);
    const rules=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'rules_apply'},market_id:'pl-PL'});
    expect(rules.sessions).toBeUndefined();expect((await getSession(rules.id)).input.market).toMatchObject({id:'pl-PL',origin:'explicit'});
    // Jawny kraj w zleceniu (np. „Zacznij w nowej rozmowie” pracy jednego kraju): tylko ten kraj, bez rozdziału.
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[rules.id]);
    const single=await concepts(randomUUID(),{market_id:'pl-PL',fresh_conversation:true});
    expect(single.sessions).toBeUndefined();expect((await getSession(single.id))).toMatchObject({market_id:'pl-PL',input:{market:{id:'pl-PL',origin:'explicit'}}});
    await expect(concepts(randomUUID(),{market_id:'xx-XX'})).rejects.toThrow('Nieznany profil rynku: xx-XX.');
  });

  it('porażka jednego kraju nie cofa pozostałych; gdy żaden nie ruszył — błąd rynku głównego',async()=>{
    await choose(['pl-PL','de-DE']);
    const de=await session('own',{},null,{market_id:'de-DE',status:'running'});
    const r=await concepts();
    expect(r.sessions).toEqual([{market_id:'pl-PL',id:r.id,created:true},{market_id:'de-DE',error:'Ten etap produktu już trwa (rynek: Niemcy).'}]);
    expect(await marketsOf()).toEqual(['pl-PL']);
    // Polska też pracuje: nic nie ruszyło, odpowiedź to błąd rynku głównego.
    await expect(concepts()).rejects.toThrow('Ten etap produktu już trwa (rynek: Polska).');
    // Rynek główny zajęty, Niemcy wolne: id/created to sesja, która ruszyła.
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[de]);
    const partial=await concepts();
    expect(partial.sessions!.map(s=>[s.market_id,!!s.id])).toEqual([['pl-PL',false],['de-DE',true]]);
    expect(partial.id).toBe(partial.sessions![1].id);
  });

  it('dwa rynki równolegle: blokady, wznowienie i nierozliczona operacja tylko w obrębie rynku',async()=>{
    await choose(['pl-PL','de-DE']);
    const both=await concepts();
    const [plId,deId]=both.sessions!.map(s=>s.id!);
    // Baza też pozwala na aktywną sesję PL i DE tego samego etapu, ale nie na drugą w tym samym rynku.
    await expect(session('own',{},null,{market_id:'pl-PL',status:'queued'})).rejects.toMatchObject({code:'23505'});
    // Wznowienie DE, gdy PL pracuje.
    await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[plId]);
    await baza().query("UPDATE app_sessions SET status='failed',error='fetch failed' WHERE id=$1",[deId]);
    expect((await resumeSession(deId)).status).toBe('queued');
    // Druga praca DE, gdy DE trwa — blokada tylko dla DE.
    await choose(['de-DE']);
    await expect(concepts()).rejects.toThrow('rynek: Niemcy');
    // Nierozliczona płatna operacja DE blokuje nową pracę DE, a nie PL.
    await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[deId]);
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,paid) VALUES($1,'generate_image','f','{}','reserved',true)",[deId]);
    await expect(concepts()).rejects.toThrow('Poprzednia praca na tym etapie (rynek: Niemcy) ma nierozliczoną operację');
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[plId]);
    await choose(['pl-PL','de-DE']);
    const next=await concepts();
    expect(next.sessions!.map(s=>[s.market_id,s.created??s.error])).toEqual([['pl-PL',true],['de-DE',expect.stringContaining('nierozliczoną operację')]]);
  });

  it('auto-recovery wznawia kraj niezależnie od pracy innego kraju',async()=>{
    const de=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,message,step,max_steps,budget_usd,reserved_usd,deadline_at,finished_at,market_id)
      VALUES($1,$2,'own','t','t','{}','failed','fetch failed','fetch failed',2,24,12,0.5,now()-interval '20 minutes',now(),'de-DE') RETURNING id`,[randomUUID(),productId])).rows[0].id;
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,lease_until,market_id) VALUES($1,$2,'own','t','t','{}','running',now()+interval '1 hour','pl-PL')",[randomUUID(),productId]);
    await recoverStale();
    expect((await getSession(de)).next_auto_retry_at).not.toBeNull();
    await baza().query("UPDATE app_sessions SET next_auto_retry_at=now()-interval '1 second' WHERE id=$1",[de]);
    await recoverStale();
    expect(await getSession(de)).toMatchObject({status:'queued',auto_retries:1});
  });

  it('po zatwierdzeniu marki kopie nie ruszają same; „Skopiuj wybrane” na dwa kraje rusza tylko w rynku głównym z dokładnie wybranymi reklamami, drugi kraj dostaje uzupełnianie',async()=>{
    await choose(['pl-PL','de-DE']);
    // Reklamy i sklep konkurencji są pobrane — zatwierdzenie marki niczego nie zleca, kopii też nie.
    expect(await prepareCopySources(productId)).toEqual({started:[]});
    expect(Number((await baza().query("SELECT count(*) FROM app_sessions WHERE product_id=$1 AND stage='creatives'",[productId])).rows[0].count)).toBe(0);
    const request_id=randomUUID();
    await createStage(productId,'creatives',{request_id,copy_ad_ids:['a1']});
    const rows=(await baza().query("SELECT market_id,input->'options' AS options FROM app_sessions WHERE product_id=$1 AND stage='creatives' ORDER BY market_id DESC",[productId])).rows;
    expect(rows.map((r:any)=>r.market_id)).toEqual(['pl-PL']);expect(rows[0].options).toMatchObject({copy_ad_ids:['a1'],adCount:1});
    expect((await baza().query('SELECT market_id,auto_fill FROM product_markets WHERE product_id=$1 ORDER BY market_id',[productId])).rows)
      .toEqual([{market_id:'de-DE',auto_fill:true},{market_id:'pl-PL',auto_fill:false}]);
    // Reklama spoza pobranych — odmowa, nic nie powstaje (po zakończeniu pierwszej kopii, żeby etap nie trwał).
    await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE product_id=$1 AND stage='creatives'",[productId]);
    await expect(createStage(productId,'creatives',{request_id:randomUUID(),copy_ad_ids:['obca'],new_version:true})).rejects.toThrow('nie należy do pobranych reklam konkurencji');
    expect(Number((await baza().query("SELECT count(*) FROM app_sessions WHERE product_id=$1 AND stage='creatives'",[productId])).rows[0].count)).toBe(1);
  });

  it('kraje produktu: na liście i w produkcie z flagą i stanem pracy rynku',async()=>{
    await choose(['pl-PL','de-DE','fr-BE','it-IT']);
    const r=await concepts();
    const [pl,de,be,it]=r.sessions!.map(s=>s.id!);
    // PL: gotowe kreacje; DE: trwa; BE (fr): ostatnia sesja stanęła; IT: odrzucony błąd i nic gotowego.
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[pl]);
    const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','a.png','image/png',1,$3,'k') RETURNING id",[productId,pl,randomUUID()])).rows[0].id;
    const k=await ownStore.addCreative(productId,(await ownStore.addConcept(productId,pl,{source:'research',angle:'PL'})).id);
    await baza().query("UPDATE own_creatives SET status='done',asset_id=$2 WHERE id=$1",[k.id,asset]);
    await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[de]);
    await baza().query("UPDATE app_sessions SET status='failed',error='x' WHERE id=$1",[be]);
    await baza().query("UPDATE app_sessions SET status='failed',error='x' WHERE id=$1",[it]);
    expect((await call('POST',`/api/sessions/${it}/dismiss`,{})).status).toBe(200);
    const expected=[{id:'pl-PL',country:'PL',state:'done'},{id:'de-DE',country:'DE',state:'working'},{id:'fr-BE',country:'BE',state:'error'},{id:'it-IT',country:'IT',state:'idle'}];
    expect((await productMarkets([productId])).get(productId)).toEqual(expected);
    const list=(await call('GET','/api/products')).body.products.find((p:any)=>p.id===productId);
    expect(list.markets).toEqual(expected);
    const product=(await call('GET',`/api/products/${productId}?market=de-DE`)).body;
    expect(product.product.markets).toEqual(expected);
    // Widok kraju: etap Własne pokazuje sesję oglądanego rynku.
    expect(product.stages.find((s:any)=>s.key==='own')).toMatchObject({session_id:de,status:'running',market_id:'de-DE'});
    expect((await call('GET',`/api/products/${productId}?market=pl-PL`)).body.stages.find((s:any)=>s.key==='own')).toMatchObject({session_id:pl,market_id:'pl-PL'});
    // Prace sprzed tabeli (bez wpisu w product_markets): kraje z sesji kopii i Własnych bez odrzuconych, NULL to Polska.
    await baza().query('TRUNCATE product_markets');await baza().query('UPDATE app_sessions SET market_id=NULL WHERE id=$1',[pl]);
    expect((await productMarkets([productId])).get(productId)!.map(m=>[m.id,m.state])).toEqual([['pl-PL','done'],['de-DE','working'],['fr-BE','error']]);
  });
});
