// Kraje produktu z uzupełnianiem (dodany rynek uzupełnia się po kolei, rynek główny się nie nadpisuje) na prawdziwym PostgreSQL: dodany kraj dostaje od zera tylko te prace
// rynku głównego, które dały gotowe reklamy, po kolei (jedna praca naraz na kraj i etap), ze stałym identyfikatorem rozdziału;
// rynek główny bez zmian; kraj z rozdziału nowej pracy nie dostaje dubla; błąd → ponowienie → odmowa z powodem → „Ponów”.
// Bez płatnych wywołań — zlecenia tylko trafiają do kolejki.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {createStage,marketRequestId} from './workflow';
import {marketSetting,saveMarketSetting} from './markets';
import {researchProductBasis} from './research-source';
import {ownStore} from './own/store';
import {pendingTranslationMarkets} from './own-translations';
import {COPY_COUNTERPARTS,pendingCounterpartMarkets} from './copy-counterparts';
import {marketFavoritesTick} from './market-favorites';
import {readyCreatives} from './meta-launch';
import {addProductMarkets,fillMarketOwn,fillProduct,marketFillTick,productMarketView,removeProductMarket,retryMarketFill,setMarketFill} from './product-market-fill';
import {handler} from './index';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000f1';
const searchId='00000000-0000-4000-8000-0000000000f2';
const selected={ready:true,product_id:'1005009000003',sku_id:'12000000003',assets:[],variant:{label:'Szara'},details:{title:'Pet glove',properties:[],descriptionHtml:'<p>Glove</p>'}};
const call=async(method:string,path:string,body?:any)=>{const r=await handler(new Request(`http://panel.test${path}`,{method,...(body!==undefined?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})}));return {status:r!.status,body:await r!.json()};};

describe.skipIf(!enabled)('kraje produktu z uzupełnianiem',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  const clean=()=>baza().query('TRUNCATE product_market_fill,product_markets,own_creatives,own_concepts,own_series,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions,app_market_setting CASCADE');
  afterAll(async()=>{await clean();await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL'])");await closeDb();});
  /** Zapisana praca etapu z opcjami zlecenia (input.options) — tak, jak zapisuje ją createStage. */
  async function work(stage:string,options:any,o:{status?:string;result?:any;market_id?:string|null;request_id?:string}={}){
    const request_id=o.request_id??randomUUID();
    const id=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,$3,'t','t',$4,$5,$6,now(),$7) RETURNING id",
      [request_id,productId,stage,{options:{request_id,...options}},o.status??'completed',o.result??null,o.market_id??null])).rows[0].id as string;
    if(o.market_id!==undefined||['creatives','own'].includes(stage))await baza().query('INSERT INTO product_markets(product_id,market_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[productId,o.market_id??'pl-PL']);
    return {id,request_id};
  }
  /** Gotowa kreacja „Własnych” zlecenia (pomysł + wyrenderowany plik); excluded — pomysł odłożony; favorite — z serduszkiem. */
  async function readyOwn(sessionId:string,excluded=false,favorite=false){
    const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','a.png','image/png',1,$3,'k') RETURNING id",[productId,sessionId,randomUUID()])).rows[0].id;
    const concept=await ownStore.addConcept(productId,sessionId,{source:'research',angle:'A'});
    const k=await ownStore.addCreative(productId,concept.id);
    await baza().query("UPDATE own_creatives SET status='done',asset_id=$2,ulubiona=$3 WHERE id=$1",[k.id,asset,favorite]);
    if(excluded)await baza().query('UPDATE own_concepts SET excluded=true WHERE id=$1',[concept.id]);
    return k.id as string;
  }
  /** Gotowe tłumaczenie kreacji rynku głównego w kraju (wynik own/translate.ts): kreacja kraju z powiązaniem source_creative_id. */
  async function translated(sourceId:string,market:string,sessionId:string){
    const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','t.png','image/png',1,$3,'k') RETURNING id",[productId,sessionId,randomUUID()])).rows[0].id;
    const concept=await ownStore.addConcept(productId,sessionId,{source:'research',angle:'A',market_id:market});
    const k=await ownStore.addCreative(productId,concept.id,null,{sessionId,jobKey:`translate-${sourceId}`});
    await baza().query("UPDATE own_creatives SET status='done',asset_id=$2,source_creative_id=$3 WHERE id=$1",[k.id,asset,sourceId]);
    return k.id as string;
  }
  const sessionsOf=async(market:string)=>(await baza().query(`SELECT id,stage,request_id,status,input->'options' AS options,input->'market'->>'id' AS snapshot FROM app_sessions
    WHERE product_id=$1 AND stage IN ('creatives','own') AND COALESCE(market_id,'pl-PL')=$2 ORDER BY created_at,id`,[productId,market])).rows;
  const finish=(id:string,result:any={creatives:[{asset_id:randomUUID()}]})=>baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[id,result]);
  const tickStarted=async()=>{const r=await marketFillTick();return 'started' in r?r.started:null;};
  const copies={creatives:[{asset_id:'00000000-0000-4000-8000-00000000a001',copy_pl:{headline:'H'}}]};
  /** Kopia w sesji kopii (plik tej sesji, pozycja wyniku z reklamą źródłową i odbiorem — jak runVideoCopy i seria zdjęć); favorite — serduszko. */
  async function readyCopy(sessionId:string,ad:string,o:{favorite?:boolean;ready?:boolean;format?:string;job?:string}={}){
    const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','c',$4,1,$3,'k') RETURNING id",[productId,sessionId,randomUUID(),o.job?'video/mp4':'image/png'])).rows[0].id as string;
    await baza().query(`UPDATE app_sessions SET status='completed',result=jsonb_build_object('creatives',COALESCE(result->'creatives','[]'::jsonb)||$2::jsonb) WHERE id=$1`,
      [sessionId,JSON.stringify([{asset_id:asset,source_ad_id:ad,format:o.format??'9:16',review:{publication_ready:o.ready??true},copy_pl:{headline:'H'},...(o.job?{media_type:'video',copy_job_id:o.job}:{})}])]);
    if(o.favorite)await baza().query('INSERT INTO copy_favorites(product_id,asset_id) VALUES($1,$2)',[productId,asset]);
    return asset;
  }
  const copySessions=async(market:string)=>(await sessionsOf(market)).filter(s=>s.stage==='creatives');

  beforeEach(async()=>{
    await clean();
    await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL'])");
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Rękawica','r','r','example.com/r','https://example.com/r','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    await work('ads',{},{result:{ads:[{id:'a1',source:'gethookd',media_asset_ids:[]},{id:'a2',source:'gethookd',media_asset_ids:[]}]}});
    await work('store',{},{result:{summary:'sklep'}});
    await work('supplier',{},{result:{summary:'s',selected_product:selected}});
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now())",
      [randomUUID(),productId,{previous:{supplier:{selected_product:selected}}},{summary:'r',product_basis:researchProductBasis(selected)}]);
    await work('brand',{},{result:{summary:'b',brand_flow:'research_v2',name:'Vexilo',approval:{status:'approved',auto_copy:true}}});
  });

  it('dodane kraje: kopia ulubionej reklamy rusza sama; „Własne” (tłumaczenia 1:1 ulubionych i praca od zera) tylko na „Zrób Własne”, po jednej; Polska zostaje bez zmian',async()=>{
    // Polska: kopie (gotowa ulubiona a1, gotowa nieulubiona a2), seria zdjęć z ulubioną i nieulubioną kreacją, Własne nieudane, angle'e
    // (niezależne od języka), wariacje gotowej kreacji (praca na istniejącej), film z odłożonym pomysłem i scenariusz wideo z formatu
    // (gotowy). Od zera powtarzamy scenariusz; kopie — tylko ulubioną a1; seria zdjęć nie powstaje w kraju od nowa —
    // kraj dostaje tłumaczenie jej ulubionej kreacji.
    const copy=await work('creatives',{copy_ad_ids:['a1','a2'],formats:['9:16'],hints:'mocno'},{market_id:'pl-PL'});
    await readyCopy(copy.id,'a1',{favorite:true});await readyCopy(copy.id,'a2');
    const own=await work('own',{own:{job:'concepts',source:'research',count:2}},{market_id:'pl-PL'});
    const liked=await readyOwn(own.id,false,true);await readyOwn(own.id);
    await work('own',{own:{job:'concepts',source:'idea',count:1}},{status:'failed',market_id:'pl-PL'});
    const angles=await work('own',{own:{job:'angles',count:6}},{market_id:'pl-PL'});await readyOwn(angles.id);
    const variations=await work('own',{own:{job:'variations',creative_id:randomUUID(),count:3}},{market_id:'pl-PL'});await readyOwn(variations.id);
    const film=await work('own',{own:{job:'film',count:1}},{market_id:'pl-PL'});await readyOwn(film.id,true);
    const script=await work('own',{own:{job:'concepts',source:'format',count:1,format_ids:['f1'],medium:'wideo'}},{market_id:'pl-PL'});await readyOwn(script.id);
    const polish=(await sessionsOf('pl-PL')).map(s=>[s.id,s.status]);

    const before=await productMarketView(productId);
    expect(before.main).toBe('pl-PL');
    expect(before.estimate).toMatchObject({creatives:1,own:1,translations:1});
    expect(before.available.map(a=>a.id)).toContain('de-DE');

    expect(await addProductMarkets(productId,['de-DE','cs-CZ'])).toEqual(['de-DE','cs-CZ']);
    const first=await fillProduct(productId);
    // Same ruszają tylko kopie reklamy wybranej przez operatora serduszkiem w PL — „Własnych” automat nie zleca.
    expect(first.started).toHaveLength(2);
    expect((await sessionsOf('de-DE')).map(s=>s.stage)).toEqual(['creatives']);
    expect((await sessionsOf('cs-CZ')).map(s=>s.stage)).toEqual(['creatives']);
    expect((await fillProduct(productId)).started).toEqual([]);expect(await tickStarted()).toEqual([]);
    const manual=(await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!;
    expect(manual.ads).toMatchObject({total:3,working:1,manual:2,missing:0});
    expect(manual.ads.works.filter(w=>w.stage==='own').map(w=>w.state)).toEqual(['manual','manual']);
    // „Zrób Własne” przy kraju: najpierw tłumaczenie ulubionej „Własnej”, jedna praca naraz.
    expect((await fillMarketOwn(productId,'de-DE')).started).toHaveLength(1);
    expect((await fillMarketOwn(productId,'cs-CZ')).started).toHaveLength(1);
    await expect(fillMarketOwn(productId,'de-DE')).rejects.toThrow('trwa już praca „Własnych”');
    await expect(fillMarketOwn(productId,'pl-PL')).rejects.toThrow('rynek główny');
    const de=await sessionsOf('de-DE');
    expect(de.map(s=>s.stage).sort()).toEqual(['creatives','own']);
    const deCopy=de.find(s=>s.stage==='creatives')!,deOwn=de.find(s=>s.stage==='own')!;
    // Kopia tylko ulubionej reklamy, z kluczem pracy rynku głównego (serduszko i tożsamość) i znacznikiem odpowiedników.
    expect(deCopy.options).toMatchObject({copy_ad_ids:['a1'],formats:['9:16'],hints:'mocno',market_id:'de-DE',market_group:copy.request_id,copy_counterparts:COPY_COUNTERPARTS});
    expect(deCopy.snapshot).toBe('de-DE');
    expect(deOwn.options).toMatchObject({own:{job:'translate',source_ids:[liked]},market_id:'de-DE',own_translate_policy:'own-translate-v1'});
    expect(deOwn.snapshot).toBe('de-DE');
    expect((await sessionsOf('cs-CZ')).map(s=>s.options.own?.job??'copy').sort()).toEqual(['copy','translate']);
    // Seria zdjęć nie rusza w kraju od zera.
    expect((await sessionsOf('de-DE')).some(s=>s.options.own?.job==='concepts')).toBe(false);
    // Rynek główny nietknięty.
    expect((await sessionsOf('pl-PL')).map(s=>[s.id,s.status])).toEqual(polish);

    // Kolejny takt w trakcie pracy: nic nowego (kraj i etap zajęte).
    expect((await fillProduct(productId)).started).toEqual([]);
    const view=await productMarketView(productId);
    const deView=view.markets.find(m=>m.id==='de-DE')!;
    expect(deView).toMatchObject({auto_fill:true,main:false,removable:false,ads:{total:3,working:2,missing:0,manual:1,done:0}});
    expect(deView.ads.works.find(w=>w.key===`translate:${liked}`)).toMatchObject({stage:'own',state:'working',session_id:deOwn.id});
    expect(deView.ads.works.find(w=>w.stage==='creatives')).toMatchObject({label:'Kopia reklamy a1',state:'working',session_id:deCopy.id});
    // Kampania kraju czeka na odpowiedniki (tłumaczenie i kopię).
    expect(await pendingCounterpartMarkets(productId)).toEqual(new Set(['de-DE','cs-CZ']));
    expect(view.markets[0]).toMatchObject({id:'pl-PL',main:true,ads:{total:3,done:3}});

    // Tłumaczenie DE gotowe → scenariusz od zera czeka na kolejne „Zrób Własne”; kopie DE gotowe → koniec kopii.
    await translated(liked,'de-DE',deOwn.id);await finish(deOwn.id,{});await readyCopy(deCopy.id,'a1');
    expect((await fillProduct(productId)).started).toEqual([]);
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads).toMatchObject({done:2,manual:1,working:0});
    // Kraj z tłumaczeniem do zrobienia nie wstrzymuje kampanii ani autopilota — czeka na decyzję człowieka, nie na automat.
    expect(await pendingTranslationMarkets(productId)).toEqual(new Set(['cs-CZ']));
    const second=await fillMarketOwn(productId,'de-DE');
    expect(second.started.filter(s=>s.includes('de-DE'))).toHaveLength(1);
    const deNext=(await sessionsOf('de-DE')).find(s=>s.request_id===marketRequestId(script.request_id,'de-DE'));
    expect(deNext?.options.own).toMatchObject({job:'concepts',source:'format',format_ids:['f1'],medium:'wideo'});
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads).toMatchObject({done:2,working:1,missing:0,manual:0});
    await expect(fillMarketOwn(productId,'de-DE')).rejects.toThrow('trwa już praca „Własnych”');
    await finish(deNext!.id,{});
    await expect(fillMarketOwn(productId,'de-DE')).rejects.toThrow('nie brakuje „Własnych”');
    expect((await sessionsOf('pl-PL')).map(s=>[s.id,s.status])).toEqual(polish);
  });

  it('kraj z rozdziału nowej pracy nie dostaje dubla; uzupełnianie włącza się osobno, a nowe gotowe prace rynku głównego dochodzą same',async()=>{
    await saveMarketSetting(['pl-PL','de-DE'],(await marketSetting()).revision,'panel');
    const request_id=randomUUID();
    // Starszy rozdział: kopia ta sama praca w obu krajach (market_group), DE ma już kopię polubionej reklamy.
    const pl=(await work('creatives',{copy_ad_ids:['a1'],market_group:request_id},{market_id:'pl-PL',request_id})).id;
    const de=(await work('creatives',{copy_ad_ids:['a1'],market_group:request_id},{market_id:'de-DE',request_id:marketRequestId(request_id,'de-DE')})).id;
    await baza().query("UPDATE product_markets SET auto_fill=true WHERE product_id=$1 AND market_id='de-DE'",[productId]);
    await readyCopy(pl,'a1',{favorite:true});await readyCopy(de,'a1');
    // DE z rozdziału jest krajem z uzupełnianiem — kopia tej reklamy już jest, więc takt nic nie zleca.
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')).toMatchObject({auto_fill:true,ads:{total:1,done:1}});
    expect((await fillProduct(productId)).started).toEqual([]);
    // Nowa praca kopii przy dwóch zaznaczonych krajach powstaje tylko w Polsce.
    const fresh=await createStage(productId,'creatives',{request_id:randomUUID(),copy_ad_ids:['a2']});
    expect(fresh.sessions!.map(s=>s.market_id)).toEqual(['pl-PL']);
    await readyCopy(fresh.id,'a2');
    expect((await fillProduct(productId)).started).toEqual([]);
    // Nowa seria zdjęć powstaje tylko w Polsce, także przy zaznaczonych dwóch krajach; DE dostaje tłumaczenie tylko ulubionej.
    const later=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',count:1}});
    expect(later.sessions!.map(s=>s.market_id)).toEqual(['pl-PL']);
    expect((await fillProduct(productId)).started).toEqual([]);
    const k=await readyOwn(later.id);await finish(later.id,{});
    expect(await tickStarted()).toEqual([]);
    await baza().query('UPDATE own_creatives SET ulubiona=true WHERE id=$1',[k]);
    // Nowa ulubiona „Własna” w PL: krok workera jej nie tłumaczy — czeka na „Zrób Własne”.
    expect(await tickStarted()).toEqual([]);
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads).toMatchObject({manual:1});
    expect((await fillMarketOwn(productId,'de-DE')).started).toHaveLength(1);
    expect((await sessionsOf('de-DE')).filter(s=>s.stage==='own').map(s=>s.options.own)).toEqual([{job:'translate',source_ids:[k]}]);
    // „Wyłącz uzupełnianie” zatrzymuje też tłumaczenia nowych ulubionych.
    await setMarketFill(productId,'de-DE',false);
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')).toMatchObject({auto_fill:false});
    // Rynku głównego nie da się uzupełniać.
    await expect(setMarketFill(productId,'pl-PL',true)).rejects.toThrow('rynek główny');
  });

  it('kopie PL bez serduszka albo niegotowe (film czeka na odsłuch) nie mają odpowiedników; szacunek liczy tylko gotowe ulubione i koszt ich filmu',async()=>{
    const pl=await work('creatives',{copy_ad_ids:['a1','a2']},{market_id:'pl-PL'});
    await readyCopy(pl.id,'a1');
    // Film a2: ulubiony, ale czeka na odsłuch operatorki; jego dostawcy w Polsce kosztowali 14,25 USD.
    const src=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'source','z.mp4','video/mp4',1,$3,'k') RETURNING id",[productId,pl.id,randomUUID()])).rows[0].id;
    const job=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,status) VALUES($1,'a2',$2,'{}','{}','reviewed') RETURNING id",[pl.id,src])).rows[0].id;
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,cost_usd) VALUES($1,'copy_provider','f1',$2,true,'complete',9.25),($1,'copy_provider','f2',$2,true,'complete',5)",[pl.id,{job_id:job}]);
    await readyCopy(pl.id,'a2',{favorite:true,ready:false,job});
    expect((await productMarketView(productId)).estimate).toMatchObject({creatives:0,usd:0});
    await addProductMarkets(productId,['de-DE']);
    expect(await tickStarted()).toEqual([]);
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads).toMatchObject({total:0});
    expect(await pendingCounterpartMarkets(productId)).toEqual(new Set());
    // Operatorka przyjmuje film po odsłuchu — odpowiednik rusza sam w następnym takcie, tylko tej reklamy.
    await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{creatives,1,review,publication_ready}','true') WHERE id=$1`,[pl.id]);
    expect((await productMarketView(productId)).estimate).toMatchObject({creatives:1,usd:14.25});
    expect(await tickStarted()).toEqual([`${productId.slice(0,8)} de-DE kopie ulubionych reklam (1)`]);
    expect((await copySessions('de-DE')).map(x=>x.options.copy_ad_ids)).toEqual([['a2']]);
  });

  it('praca, która nie rusza: ponowienie, po trzech próbach odmowa z powodem, „Ponów” wraca do kolejki',async()=>{
    // Marka cofnięta do zatwierdzenia po pracy rynku głównego: zlecenie kraju odmawia za każdym razem.
    const pl=await work('creatives',{copy_ad_ids:['a1']},{market_id:'pl-PL'});await readyCopy(pl.id,'a1',{favorite:true});
    await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{approval,status}','"pending"') WHERE product_id=$1 AND stage='brand'`,[productId]);
    const reason='Najpierw zatwierdź markę w zakładce „Marka”.';
    await addProductMarkets(productId,['de-DE']);
    for(let i=0;i<3;i++){
      await fillProduct(productId);
      await baza().query("UPDATE product_market_fill SET next_attempt_at=now()-interval '1 minute' WHERE state='waiting'");
    }
    const fill=(await baza().query('SELECT state,attempts,reason FROM product_market_fill WHERE product_id=$1',[productId])).rows;
    expect(fill).toEqual([{state:'refused',attempts:3,reason}]);
    const de=(await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!;
    expect(de.ads).toMatchObject({refused:1,missing:0});
    expect(de.ads.works[0]).toMatchObject({state:'refused',reason});
    expect(de.todo.map(t=>t.area)).toContain('ads');
    expect(de.removable).toBe(true);
    // Odmowa nie wraca co takt.
    expect((await fillProduct(productId)).started).toEqual([]);
    await retryMarketFill(productId,'de-DE');
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads).toMatchObject({refused:0,missing:1});
  });

  it('API: dodanie od razu zleca brakujące prace, usunięcie tylko kraju bez prac, rynek główny z ustawienia dla świeżego produktu',async()=>{
    const copy=await work('creatives',{copy_ad_ids:[]},{market_id:'pl-PL'});await readyCopy(copy.id,'a1',{favorite:true});
    const added=await call('POST',`/api/products/${productId}/markets`,{action:'add',market_ids:['de-DE','fr-BE']});
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({main:'pl-PL',added:['de-DE','fr-BE'],started:2});
    expect(added.body.markets.map((m:any)=>[m.id,m.auto_fill])).toEqual([['pl-PL',false],['de-DE',true],['fr-BE',true]]);
    expect((await sessionsOf('de-DE'))[0].options).toMatchObject({copy_ad_ids:['a1'],market_group:copy.request_id,copy_counterparts:COPY_COUNTERPARTS});
    // Kraj z pracą zostaje; wyłączone uzupełnianie niczego nie zleca.
    const removeDe=await call('POST',`/api/products/${productId}/markets`,{action:'remove',market_id:'de-DE'});
    expect(removeDe.status).toBe(409);expect(removeDe.body.error).toContain('nie usuwam kraju');
    expect((await call('POST',`/api/products/${productId}/markets`,{action:'fill',market_id:'de-DE',on:false})).body.markets.find((m:any)=>m.id==='de-DE').auto_fill).toBe(false);
    // Kraj bez prac (uzupełnianie wyłączone przed pierwszym zleceniem) da się usunąć.
    await call('POST',`/api/products/${productId}/markets`,{action:'add',market_ids:['it-IT']});
    await baza().query("DELETE FROM app_sessions WHERE COALESCE(market_id,'pl-PL')='it-IT'");
    await setMarketFill(productId,'it-IT',false);
    const removed=await call('POST',`/api/products/${productId}/markets`,{action:'remove',market_id:'it-IT'});
    expect(removed.status).toBe(200);
    expect(removed.body.markets.map((m:any)=>m.id)).not.toContain('it-IT');
    await expect(removeProductMarket(productId,'pl-PL')).rejects.toThrow('rynek główny');
    expect((await call('POST',`/api/products/${productId}/markets`,{action:'add',market_ids:['xx-XX']})).body.error).toContain('Nieznany profil rynku');
    // „Uzupełniaj” z nieznanym krajem też odmawia i nie dopisuje go do krajów produktu.
    const unknownFill=await call('POST',`/api/products/${productId}/markets`,{action:'fill',market_id:'xx-XX',on:true});
    expect(unknownFill.status).toBe(409);expect(unknownFill.body.error).toContain('Nieznany profil rynku');
    expect((await baza().query("SELECT 1 FROM product_markets WHERE market_id='xx-XX'")).rowCount).toBe(0);
    expect((await call('GET',`/api/products/${productId}/markets`)).body.markets).toHaveLength(3);
  });

  it('usunięty produkt nie dostaje prac; świeży produkt bez prac bierze rynek główny z ustawienia',async()=>{
    await addProductMarkets(productId,['de-DE']);
    const view=await productMarketView(productId);
    expect(view.main).toBe('pl-PL');
    expect(view.markets.map(m=>m.id)).toEqual(['pl-PL','de-DE']);
    expect(view.markets[1]).toMatchObject({removable:true,ads:{total:0}});
    await work('creatives',{},{result:copies,market_id:'pl-PL'});
    await baza().query('UPDATE ai_product_search_results SET deleted_at=now() WHERE id=$1',[productId]);
    expect((await fillProduct(productId)).started).toEqual([]);
    expect(await tickStarted()).toEqual([]);
  });
  // Wybory pracy rynku głównego, które się zestarzały (np. SKU koloru kopii rynku głównego ze starej oferty
  // AliExpress — „Tego koloru nie ma na liście kolorów produktu”), nie zatrzymują kraju.
  const colorOffer={...selected,details:{...selected.details,variants:[
    {skuId:'12000000003',label:'Szara',skuAttr:'14:1',offerSalePrice:10,currency:'USD',imageUrl:'https://ae.test/szara.jpg',saleable:true,stock:5},
    {skuId:'12000000004',label:'Czarna',skuAttr:'14:2',offerSalePrice:10,currency:'USD',imageUrl:'https://ae.test/czarna.jpg',saleable:true,stock:5}]}};
  const optionsOf=async(market:string)=>(await sessionsOf(market)).map(s=>s.options);

  it('powielenie ze starym kolorem: SKU spoza listy kolorów odpada (bez żadnego — kolor główny), kolor z listy zostaje',async()=>{
    await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product}',$2::jsonb) WHERE product_id=$1 AND stage='supplier'",[productId,JSON.stringify(colorOffer)]);
    // Zdjęcie koloru już w archiwum dostawcy — bez pobierania z AliExpress.
    await baza().query("INSERT INTO app_assets(product_id,kind,name,mime_type,size_bytes,sha256,storage_key,source_url) VALUES($1,'source','czarna.jpg','image/png',1,$2,'k','https://ae.test/czarna.jpg')",[productId,randomUUID()]);
    const w1=await work('creatives',{copy_ad_ids:['a1'],formats:['9:16'],variant:{sku_ids:['12000000000900008']}},{market_id:'pl-PL'});await readyCopy(w1.id,'a1',{favorite:true});
    const w2=await work('creatives',{copy_ad_ids:['a2'],formats:['9:16'],variant:{sku_ids:['12000000000900008','12000000004']}},{market_id:'pl-PL'});await readyCopy(w2.id,'a2',{favorite:true});
    await addProductMarkets(productId,['de-DE']);
    expect((await fillProduct(productId)).started).toEqual([`${productId.slice(0,8)} de-DE kopie ulubionych reklam (1)`]);
    const [first]=await optionsOf('de-DE');
    expect(first).toMatchObject({copy_ad_ids:['a1'],formats:['9:16'],market_id:'de-DE'});
    expect(first.variant).toBeUndefined();
    expect(first.creative_variant).toBeUndefined();
    await readyCopy((await sessionsOf('de-DE'))[0].id,'a1');
    expect((await fillProduct(productId)).started).toHaveLength(1);
    const second=(await optionsOf('de-DE'))[1];
    expect(second).toMatchObject({copy_ad_ids:['a2'],variant:{sku_ids:['12000000004']},creative_variant:{mode:'single',sku_ids:['12000000004'],labels:['Czarna']}});
    expect((await baza().query('SELECT count(*)::int AS n FROM product_market_fill WHERE product_id=$1 AND state<>$2',[productId,'requested'])).rows[0].n).toBe(0);
  });

  it('reklamy i angle spoza bieżących: odpadają; gdy nie zostaje żadna reklama — odmowa od razu, z powodem',async()=>{
    const c1=await work('creatives',{copy_ad_ids:['a1','zniknela'],formats:['9:16']},{market_id:'pl-PL'});await readyCopy(c1.id,'a1',{favorite:true});
    const own=await work('own',{own:{job:'concepts',source:'pattern',count:1,medium:'wideo',pattern_ad_ids:['a2','zniknela'],angle_id:randomUUID()}},{market_id:'pl-PL'});await readyOwn(own.id);
    const c2=await work('creatives',{copy_ad_ids:['zniknela'],formats:['9:16']},{market_id:'pl-PL'});await readyCopy(c2.id,'zniknela',{favorite:true});
    await addProductMarkets(productId,['de-DE']);
    const r=await fillProduct(productId);
    // Sama rusza kopia; praca „Własnych” od zera — na „Zrób Własne”.
    expect(r.started).toHaveLength(1);
    expect((await fillMarketOwn(productId,'de-DE')).started).toHaveLength(1);
    const [copy,ownDe]=await sessionsOf('de-DE');
    expect(copy.options.copy_ad_ids).toEqual(['a1']);
    expect(ownDe.options.own).toMatchObject({job:'concepts',source:'pattern',medium:'wideo',pattern_ad_ids:['a2']});
    expect(ownDe.options.own.angle_id).toBeUndefined();
    await readyCopy(copy.id,'a1');
    const next=await fillProduct(productId);
    expect(next.refused).toEqual([`${productId.slice(0,8)} de-DE kopie ulubionych reklam (1)`]);
    const refused=(await baza().query("SELECT attempts,reason FROM product_market_fill WHERE product_id=$1 AND state='refused'",[productId])).rows;
    expect(refused).toEqual([{attempts:0,reason:'Wybranych reklam z tej pracy rynku głównego nie ma już wśród pobranych reklam konkurencji — w kraju Niemcy tej pracy nie powtórzymy.'}]);
  });

  it('wdrożenie: wpisy stojące na starym kolorze wracają do kolejki same, raz (schema.sql); kraje dostają kopię ulubionej reklamy w kolorze głównym',async()=>{
    const pl=await work('creatives',{copy_ad_ids:['a1'],variant:{sku_ids:['12000000000900008']}},{market_id:'pl-PL'});await readyCopy(pl.id,'a1',{favorite:true});
    await addProductMarkets(productId,['de-DE','cs-CZ']);
    const reason='Tego koloru nie ma na liście kolorów produktu. Dodaj go w zakładce AliExpress („Kolory produktu”).';
    for(const [m,state,attempts] of [['de-DE','waiting',1],['cs-CZ','refused',3]] as const)
      await baza().query(`INSERT INTO product_market_fill(product_id,market_id,work_key,stage,source_session_id,request_id,state,reason,attempts,next_attempt_at)
        VALUES($1,$2,$3,'creatives',$4,$5,$6,$7,$8,now()+interval '30 minutes')`,[productId,m,pl.request_id,pl.id,randomUUID(),state,reason,attempts]);
    await initDb({force:true});
    const rows=async()=>(await baza().query('SELECT market_id,state,attempts,reason FROM product_market_fill WHERE product_id=$1 ORDER BY market_id',[productId])).rows;
    expect(await rows()).toEqual([{market_id:'cs-CZ',state:'waiting',attempts:0,reason:null},{market_id:'de-DE',state:'waiting',attempts:0,reason:null}]);
    const view=(await productMarketView(productId)).markets.find(m=>m.id==='cs-CZ')!;
    expect(view.ads).toMatchObject({missing:1,refused:0,waiting:0});
    expect(view.todo).toEqual([]);
    // Bez kliknięcia: takt zleca oba kraje (kopia ulubionej reklamy, w kolorze głównym), kolejny start wdrożenia niczego nie zmienia.
    expect(await tickStarted()).toHaveLength(2);
    expect((await sessionsOf('de-DE'))[0].options).toMatchObject({copy_ad_ids:['a1'],copy_counterparts:COPY_COUNTERPARTS});
    expect((await sessionsOf('de-DE'))[0].options.variant).toBeUndefined();
    await initDb({force:true});
    expect((await baza().query("SELECT state FROM product_market_fill WHERE product_id=$1 AND work_key LIKE 'copy:%' ORDER BY market_id",[productId])).rows.map(r=>r.state)).toEqual(['requested','requested']);
  });

  // Stan w chwili wdrożenia zmiany: wiersze own i kopii w stanie requested, każdy z sesją zakończoną,
  // częściową albo nieudaną. Po zmianie żaden nie rusza sam — ani w kroku workera, ani po „Ponów”; „Własne” czekają na „Zrób Własne”.
  it('wdrożenie zmiany: wiersze requested own (zakończone, częściowe, nieudane) i kopii nie ruszają same',async()=>{
    const plCopy=await work('creatives',{copy_ad_ids:['a1']},{market_id:'pl-PL'});await readyCopy(plCopy.id,'a1',{favorite:true});
    const series=await work('own',{own:{job:'concepts',source:'research',count:2}},{market_id:'pl-PL'});
    const liked=await readyOwn(series.id,false,true);
    await addProductMarkets(productId,['de-DE','cs-CZ']);
    for(const [m,status] of [['de-DE','partial'],['cs-CZ','failed']] as const){
      const own=(await work('own',{own:{job:'concepts',source:'research',count:2},market_group:series.request_id,market_id:m},{status,market_id:m,request_id:marketRequestId(series.request_id,m)})).id;
      const translate=(await work('own',{own:{job:'translate',source_ids:[liked]},market_id:m},{status:status==='failed'?'completed':status,market_id:m})).id;
      const copy=(await work('creatives',{copy_ad_ids:['a1'],market_group:plCopy.request_id,copy_counterparts:COPY_COUNTERPARTS},{status:'partial',market_id:m})).id;
      for(const [key,stage,session] of [[series.request_id,'own',own],[`translate:${liked}`,'own',translate],[`copy:${plCopy.request_id}|a1|9:16`,'creatives',copy]] as const)
        await baza().query(`INSERT INTO product_market_fill(product_id,market_id,work_key,stage,source_session_id,request_id,state,session_id,attempts) VALUES($1,$2,$3,$4,$5,$6,'requested',$7,1)`,
          [productId,m,key,stage,stage==='own'?series.id:plCopy.id,randomUUID(),session]);
    }
    const count=async()=>Number((await baza().query("SELECT count(*) FROM app_sessions WHERE product_id=$1 AND stage IN ('creatives','own')",[productId])).rows[0].count);
    const before=await count();
    expect(await tickStarted()).toEqual([]);expect(await tickStarted()).toEqual([]);
    for(const m of ['de-DE','cs-CZ'])await retryMarketFill(productId,m);
    expect(await tickStarted()).toEqual([]);
    expect(await count()).toBe(before);
    expect((await baza().query("SELECT DISTINCT state FROM product_market_fill WHERE product_id=$1",[productId])).rows).toEqual([{state:'requested'}]);
    // „Własne” w krajach: stanęła albo na Twoje polecenie — nic nie jest w kolejce automatu ani w toku.
    for(const m of ['de-DE','cs-CZ'])for(const w of (await productMarketView(productId)).markets.find(x=>x.id===m)!.ads.works.filter(w=>w.stage==='own'))
      expect(['stopped','manual','done']).toContain(w.state);
    expect(await pendingTranslationMarkets(productId)).toEqual(new Set());
  });

  // Kraje dodane, gdy stary kod powielał w nich serie zdjęć od zera — część trwała, reszta czekała.
  it('nieruszone prace own nie startują, trwające kończą się; 15 ulubionych tłumaczy się na „Zrób Własne” w 4 krajach (nie samo) i dostaje serduszka',async()=>{
    const markets=['cs-CZ','de-DE','hu-HU','ro-RO'];
    // Polska kopia gotowa, ale bez serduszka — kraje jej nie powielają.
    const plCopy=await work('creatives',{copy_ad_ids:['a1']},{market_id:'pl-PL'});const plAsset=await readyCopy(plCopy.id,'a1');
    const series:{id:string;request_id:string}[]=[];
    for(let i=0;i<3;i++)series.push(await work('own',{own:{job:'concepts',source:'research',count:6}},{market_id:'pl-PL'}));
    const liked:string[]=[];
    for(const x of series){for(let i=0;i<5;i++)liked.push(await readyOwn(x.id,false,true));await readyOwn(x.id);}
    await addProductMarkets(productId,markets);
    // Stan sprzed wdrożenia: DE i CZ robią od zera serię 1, HU już ją skończył, RO nic; serie 2–3 czekają w kolejce każdego kraju.
    const running:Record<string,string>={};
    for(const m of ['de-DE','cs-CZ'])running[m]=(await work('own',{own:{job:'concepts',source:'research',count:6},market_group:series[0].request_id,market_id:m},{status:'running',market_id:m,request_id:marketRequestId(series[0].request_id,m)})).id;
    const hu=await work('own',{own:{job:'concepts',source:'research',count:6},market_group:series[0].request_id,market_id:'hu-HU'},{market_id:'hu-HU',request_id:marketRequestId(series[0].request_id,'hu-HU')});await readyOwn(hu.id);
    for(const m of markets)for(const x of series.slice(1))await baza().query(`INSERT INTO product_market_fill(product_id,market_id,work_key,stage,source_session_id,request_id,state,attempts,next_attempt_at)
      VALUES($1,$2,$3,'own',$4,$5,'waiting',0,now()-interval '1 minute')`,[productId,m,x.request_id,x.id,marketRequestId(x.request_id,m)]);
    // Wdrożenie: wpisy kolejki serii zdjęć znikają (schema.sql, raz), prace w toku zostają.
    await initDb({force:true});
    expect((await baza().query("SELECT count(*)::int AS n FROM product_market_fill WHERE product_id=$1 AND stage='own'",[productId])).rows[0].n).toBe(0);
    await initDb({force:true});
    // Krok workera: bez kopii (nieulubiona) i bez „Własnych” (robi je ręcznie) — 15 ulubionych czeka w każdym kraju.
    expect(await tickStarted()).toEqual([]);
    for(const m of markets)expect(await copySessions(m)).toEqual([]);
    for(const m of markets)expect((await productMarketView(productId)).markets.find(x=>x.id===m)!.ads.manual).toBe(15);
    // Nic nie trwa w HU i RO, więc kampania i autopilot nie czekają na tłumaczenia, których nikt nie zlecił.
    expect(await pendingTranslationMarkets(productId)).toEqual(new Set());
    // „Zrób Własne” w HU i RO: od razu tłumaczą 15 ulubionych; DE i CZ — dopiero po swojej serii.
    const first=[...(await fillMarketOwn(productId,'hu-HU')).started,...(await fillMarketOwn(productId,'ro-RO')).started];
    expect(first.sort()).toEqual([`${productId.slice(0,8)} hu-HU tłumaczenia „Własnych” (15)`,`${productId.slice(0,8)} ro-RO tłumaczenia „Własnych” (15)`]);
    await expect(fillMarketOwn(productId,'de-DE')).rejects.toThrow('trwa już praca „Własnych”');
    for(const m of ['hu-HU','ro-RO'])expect((await sessionsOf(m)).filter(x=>x.options.own?.job==='translate').map(x=>x.options.own.source_ids)).toEqual([liked]);
    const scratch=async()=>Number((await baza().query("SELECT count(*) FROM app_sessions WHERE product_id=$1 AND stage='own' AND market_id IS NOT NULL AND market_id<>'pl-PL' AND input->'options'->'own'->>'job'='concepts'",[productId])).rows[0].count);
    expect(await scratch()).toBe(3);
    // Kampania kraju czeka na zlecone tłumaczenia (HU, RO) — bez prośby o wybór kreacji.
    expect([...await pendingTranslationMarkets(productId)].sort()).toEqual(['hu-HU','ro-RO']);
    // Seria DE i CZ kończy się jak dotąd; krok workera dalej nic nie zleca, „Zrób Własne” — ich tłumaczenia, nic od zera.
    for(const m of ['de-DE','cs-CZ'])await finish(running[m],{});
    expect(await tickStarted()).toEqual([]);
    const second=[...(await fillMarketOwn(productId,'cs-CZ')).started,...(await fillMarketOwn(productId,'de-DE')).started];
    expect(second.filter(x=>x.includes('tłumaczenia')).sort()).toEqual([`${productId.slice(0,8)} cs-CZ tłumaczenia „Własnych” (15)`,`${productId.slice(0,8)} de-DE tłumaczenia „Własnych” (15)`]);
    expect(await scratch()).toBe(3);
    // Tłumaczenia gotowe w każdym kraju → serduszka bez klikania (krok market_favorites), kampanie widzą te same 15 reklam.
    for(const m of markets){
      const t=(await sessionsOf(m)).find(x=>x.options.own?.job==='translate')!;for(const id of liked)await translated(id,m,t.id);await finish(t.id,{});
    }
    expect(await marketFavoritesTick()).toEqual({inherited:60});
    for(const m of markets)expect((await readyCreatives(productId,m)).filter(c=>c.favorite)).toHaveLength(15);
    expect(await pendingTranslationMarkets(productId)).toEqual(new Set());
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads).toMatchObject({total:15,done:15});
    expect(await tickStarted()).toEqual([]);
    // Serduszko na polskiej kopii później: krok market_fill zleca jej kopię w każdym kraju sam, a gotowa dziedziczy serduszko.
    await baza().query('INSERT INTO copy_favorites(product_id,asset_id) VALUES($1,$2)',[productId,plAsset]);
    expect((await tickStarted())!.sort()).toEqual(markets.map(m=>`${productId.slice(0,8)} ${m} kopie ulubionych reklam (1)`));
    expect([...await pendingCounterpartMarkets(productId)].sort()).toEqual(markets);
    for(const m of markets)await readyCopy((await copySessions(m))[0].id,'a1');
    expect(await marketFavoritesTick()).toEqual({inherited:4});
    for(const m of markets)expect((await readyCreatives(productId,m)).filter(c=>c.favorite)).toHaveLength(16);
    expect(await pendingCounterpartMarkets(productId)).toEqual(new Set());
    expect(await tickStarted()).toEqual([]);
  });

  it('tłumaczenie, które nie przeszło kontroli: stoi z powodem; „Ponów” zleca je od nowa (ta sama kreacja kraju, nowa praca)',async()=>{
    const own=await work('own',{own:{job:'concepts',source:'research',count:1}},{market_id:'pl-PL'});const liked=await readyOwn(own.id,false,true);
    await addProductMarkets(productId,['de-DE']);
    expect((await fillProduct(productId)).started).toEqual([]);
    expect((await fillMarketOwn(productId,'de-DE')).started).toHaveLength(1);
    const [s1]=await sessionsOf('de-DE');
    const t=await translated(liked,'de-DE',s1.id);
    await baza().query("UPDATE own_creatives SET status='error',error='Tłumaczenie nie przeszło kontroli po poprawce: zostało polskie „Ciepło”' WHERE id=$1",[t]);
    await finish(s1.id,{});
    const de=(await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!;
    expect(de.ads.works).toEqual([expect.objectContaining({key:`translate:${liked}`,label:expect.stringContaining('(tłumaczenie)'),state:'stopped',reason:expect.stringContaining('zostało polskie')})]);
    expect(de.todo.map(x=>x.text)).toContain('1 praca reklam stanęła — wznów w zakładce Reklamy (kraj Niemcy).');
    expect((await fillProduct(productId)).started).toEqual([]);
    // „Ponów” przywraca tłumaczenie do kolejki; zleca je „Zrób Własne” (automat „Własnych” nie zleca).
    await retryMarketFill(productId,'de-DE');
    expect((await fillProduct(productId)).started).toEqual([]);
    expect((await fillMarketOwn(productId,'de-DE')).started).toHaveLength(1);
    const [,s2]=await sessionsOf('de-DE');
    expect(s2.request_id).not.toBe(s1.request_id);expect(s2.options.own).toEqual({job:'translate',source_ids:[liked]});
    expect((await baza().query('SELECT id,status,error,session_id FROM own_creatives WHERE source_creative_id=$1',[liked])).rows).toEqual([{id:t,status:'queued',error:null,session_id:null}]);
    // Odłożona albo nieulubiona kreacja nie jest tłumaczona.
    await baza().query('UPDATE own_creatives SET ulubiona=false WHERE id=$1',[liked]);
    expect((await productMarketView(productId)).markets.find(m=>m.id==='de-DE')!.ads.total).toBe(0);
  });
});
