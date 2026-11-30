// Ulubione między krajami (bez osobnego klikania ulubionych dla każdego rynku)
// na prawdziwym PostgreSQL: kopia kraju dodanego później dziedziczy serduszko polskiej kopii, gdy
// powstanie; przy produkcie od początku na kilka krajów kliknięcie (i zdjęcie) serduszka idzie na tę samą kopię w pozostałych krajach;
// odziedziczona decyzja nie wraca po ręcznej zmianie; odpowiednik tylko z tej samej pracy, reklamy źródłowej i formatu; „Własne” bez
// odpowiedników. Bez płatnych wywołań — zlecenia tylko trafiają do kolejki, wyniki kopii wpisuje test.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {createStage,marketRequestId} from './workflow';
import {marketSetting,saveMarketSetting} from './markets';
import {researchProductBasis} from './research-source';
import {ownStore} from './own/store';
import {addProductMarkets,fillProduct} from './product-market-fill';
import {COPY_COUNTERPARTS} from './copy-counterparts';
import {inheritFavorites,marketFavoritesTick} from './market-favorites';
import {readyCreatives} from './meta-launch';
import {handler} from './index';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000e1';
const searchId='00000000-0000-4000-8000-0000000000e2';
const selected={ready:true,product_id:'1005009000005',sku_id:'12000000005',assets:[],variant:{label:'Różowy'},details:{title:'Robe',properties:[],descriptionHtml:'<p>Robe</p>'}};
const post=async(path:string,body:any)=>{const r=await handler(new Request(`http://panel.test${path}`,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}));return {status:r!.status,body:await r!.json()};};
const heart=(asset:string,value=true)=>post(`/api/products/${productId}/finale`,{action:'favorite',asset_id:asset,value});

describe.skipIf(!enabled)('ulubione między krajami',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  const clean=()=>baza().query('TRUNCATE market_favorite_marks,copy_favorites,product_market_fill,product_markets,own_creatives,own_concepts,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions,app_market_setting CASCADE');
  afterAll(async()=>{await clean();await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL'])");await closeDb();});
  async function work(stage:string,options:any,o:{result?:any;market_id?:string|null;request_id?:string}={}){
    const request_id=o.request_id??randomUUID();
    const id=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,market_id) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now(),$6) RETURNING id",
      [request_id,productId,stage,{options:{request_id,...options}},o.result??null,o.market_id??null])).rows[0].id as string;
    if(['creatives','own'].includes(stage))await baza().query('INSERT INTO product_markets(product_id,market_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[productId,o.market_id??'pl-PL']);
    return {id,request_id};
  }
  /** Gotowa kopia sesji: plik wygenerowany w tej sesji i pozycja wyniku (reklama źródłowa, format, odbiór). */
  async function finishCopies(sessionId:string,items:{ad:string;format?:string}[]){
    const out:string[]=[],creatives:any[]=[];
    for(const x of items){
      const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','k.png','image/png',1,$3,'k') RETURNING id",[productId,sessionId,randomUUID()])).rows[0].id as string;
      out.push(asset);creatives.push({asset_id:asset,source_ad_id:x.ad,format:x.format??'9:16',review:{publication_ready:true},copy_pl:{headline:`H ${x.ad}`,primary_text:'T'}});
    }
    await baza().query("UPDATE app_sessions SET status='completed',result=$2,updated_at=now() WHERE id=$1",[sessionId,{creatives}]);
    return out;
  }
  const favorites=async()=>new Set((await baza().query('SELECT asset_id FROM copy_favorites WHERE product_id=$1',[productId])).rows.map(r=>String(r.asset_id)));
  const sessionOf=async(market:string)=>(await baza().query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='creatives' AND COALESCE(market_id,'pl-PL')=$2 ORDER BY created_at DESC LIMIT 1",[productId,market])).rows[0].id as string;
  const optionsOf=async(id:string)=>(await baza().query("SELECT input->'options' AS o FROM app_sessions WHERE id=$1",[id])).rows[0].o;

  beforeEach(async()=>{
    await clean();
    await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL'])");
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    await work('ads',{},{result:{ads:[{id:'a1',source:'gethookd',media_asset_ids:[]},{id:'a2',source:'gethookd',media_asset_ids:[]},{id:'a3',source:'gethookd',media_asset_ids:[]}]}});
    await work('store',{},{result:{summary:'sklep'}});
    await work('supplier',{},{result:{summary:'s',selected_product:selected}});
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t',$3,'completed',$4,now())",
      [randomUUID(),productId,{previous:{supplier:{selected_product:selected}}},{summary:'r',product_basis:researchProductBasis(selected)}]);
    await work('brand',{},{result:{summary:'b',brand_flow:'research_v2',name:'Kapturia',approval:{status:'approved',auto_copy:true}}});
  });

  it('kraj dodany do gotowego produktu: dostaje kopię tylko polubionej reklamy, która dziedziczy serduszko polskiej, gdy powstanie — raz; ręczna zmiana nie wraca sama',async()=>{
    const pl=await work('creatives',{copy_ad_ids:['a1','a2'],formats:['9:16']},{market_id:'pl-PL'});
    const [p1,p2]=await finishCopies(pl.id,[{ad:'a1'},{ad:'a2'}]);
    expect((await heart(p1)).status).toBe(200);
    await addProductMarkets(productId,['de-DE','cs-CZ']);
    expect((await fillProduct(productId)).started).toHaveLength(2);
    // Kraj dostaje kopię tylko tej jednej reklamy (a1), z kluczem polskiej pracy i znacznikiem odpowiedników.
    expect(await optionsOf(await sessionOf('de-DE'))).toMatchObject({copy_ad_ids:['a1'],formats:['9:16'],market_id:'de-DE',market_group:pl.request_id,copy_counterparts:COPY_COUNTERPARTS});
    // Kopie krajów jeszcze powstają — nic do dziedziczenia.
    expect(await marketFavoritesTick()).toEqual({inherited:0});
    const [d1]=await finishCopies(await sessionOf('de-DE'),[{ad:'a1'}]);
    expect(await marketFavoritesTick()).toEqual({inherited:1});
    expect(await favorites()).toEqual(new Set([p1,d1]));
    const de=await readyCreatives(productId,'de-DE');
    expect(de.map(c=>[c.assetId,c.favorite])).toEqual([[d1,true]]);
    // Gotowy odpowiednik — kolejny takt niczego nie zleca.
    expect((await fillProduct(productId)).started.filter(x=>x.includes('de-DE'))).toEqual([]);
    expect((await baza().query('SELECT source,from_asset_id,favorite FROM market_favorite_marks WHERE asset_id=$1',[d1])).rows).toEqual([{source:'inherited',from_asset_id:p1,favorite:true}]);
    // Zdjęcie serduszka w Niemczech (Kopie reklam, po pliku) — ta sama reklama traci je wszędzie, a takt go nie przywraca.
    expect((await post(`/api/products/${productId}/own/copy-favorites`,{asset_id:d1,value:false})).status).toBe(200);
    expect(await favorites()).toEqual(new Set());
    expect(await marketFavoritesTick()).toEqual({inherited:0});
    expect(await favorites()).toEqual(new Set());
    // Czechy kończą później: dziedziczą bieżący wybór (bez serduszka), a ponowne kliknięcie w Polsce idzie na oba kraje.
    const [c1]=await finishCopies(await sessionOf('cs-CZ'),[{ad:'a1'}]);
    expect(await marketFavoritesTick()).toEqual({inherited:0});
    await heart(p1);
    expect(await favorites()).toEqual(new Set([p1,d1,c1]));
    // Kampania kraju bierze tylko kreacje gotowe do reklam swojego kraju: kopia DE z uwagami nie idzie, choć ma serduszko.
    await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{creatives,0,review}','{"publication_ready":false}') WHERE id=$1`,[await sessionOf('de-DE')]);
    expect((await readyCreatives(productId,'de-DE')).map(c=>c.assetId)).toEqual([]);
    // Niepolubiona polska kopia (a2) nie ma odpowiedników.
    expect((await baza().query("SELECT count(*)::int AS n FROM app_sessions WHERE product_id=$1 AND stage='creatives' AND input->'options'->'copy_ad_ids' ? 'a2' AND COALESCE(market_id,'pl-PL')<>'pl-PL'",[productId])).rows[0].n).toBe(0);
    expect(p2).toBeTruthy();
  });

  it('produkt od początku na kilka krajów: kopie tylko w Polsce; serduszko zleca kopię tej reklamy w pozostałych krajach, która je dziedziczy; zdjęcie serduszka idzie na kraje; „Własne” zostają w kraju',async()=>{
    await saveMarketSetting(['pl-PL','de-DE','cs-CZ'],(await marketSetting()).revision,'panel');
    const request_id=randomUUID();
    const r=await createStage(productId,'creatives',{request_id,copy_ad_ids:['a1','a2']});
    // Kopie powstają tylko w rynku głównym; pozostałe zaznaczone kraje są krajami z uzupełnianiem.
    expect(r.sessions!.map(s=>s.market_id)).toEqual(['pl-PL']);
    expect((await baza().query('SELECT market_id,auto_fill FROM product_markets WHERE product_id=$1 ORDER BY market_id',[productId])).rows)
      .toEqual([{market_id:'cs-CZ',auto_fill:true},{market_id:'de-DE',auto_fill:true},{market_id:'pl-PL',auto_fill:false}]);
    const [p1,p2]=await finishCopies(r.id,[{ad:'a1'},{ad:'a2'}]);
    // Bez serduszka (i bez gotowości) kraje nie dostają żadnej kopii.
    expect((await fillProduct(productId)).started).toEqual([]);
    await heart(p2);
    expect((await fillProduct(productId)).started).toHaveLength(2);
    const de=await sessionOf('de-DE'),cs=await sessionOf('cs-CZ');
    expect(await optionsOf(de)).toMatchObject({copy_ad_ids:['a2'],market_group:request_id,copy_counterparts:COPY_COUNTERPARTS});
    const [d2]=await finishCopies(de,[{ad:'a2'}]);
    expect(await marketFavoritesTick()).toEqual({inherited:1});
    expect(await favorites()).toEqual(new Set([p2,d2]));
    const [c2]=await finishCopies(cs,[{ad:'a2'}]);
    expect(await marketFavoritesTick()).toEqual({inherited:1});
    expect(await favorites()).toEqual(new Set([p2,d2,c2]));
    // Zdjęcie serduszka w Polsce zdejmuje je w Niemczech i Czechach (pliki zostają).
    await heart(p2,false);
    expect(await favorites()).toEqual(new Set());
    // Serduszko na drugiej polskiej kopii później: kraje dostają jej kopię samą (kolejna praca odpowiedników) i serduszko.
    await heart(p1);
    expect((await fillProduct(productId)).started).toHaveLength(2);
    const de1=await sessionOf('de-DE');expect(de1).not.toBe(de);
    expect(await optionsOf(de1)).toMatchObject({copy_ad_ids:['a1'],market_group:request_id,copy_counterparts:COPY_COUNTERPARTS});
    const [d1]=await finishCopies(de1,[{ad:'a1'}]);const [c1]=await finishCopies(await sessionOf('cs-CZ'),[{ad:'a1'}]);
    expect(await marketFavoritesTick()).toEqual({inherited:2});
    expect(await favorites()).toEqual(new Set([p1,d1,c1]));
    expect(await inheritFavorites(productId)).toEqual([]);
    // „Własne”: każdy kraj ma osobno napisane reklamy — serduszko polskiej nie przechodzi na niemiecką o tym samym numerze.
    const ownWork=async(market:string)=>{
      const s=await work('own',{own:{job:'concepts',source:'research',count:1}},{market_id:market});
      const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','o.png','image/png',1,$3,'k') RETURNING id",[productId,s.id,randomUUID()])).rows[0].id as string;
      const concept=await ownStore.addConcept(productId,s.id,{source:'research',angle:'A',copy_pl:{headline:'H'}} as any);
      const k=await ownStore.addCreative(productId,concept.id);
      await baza().query("UPDATE own_creatives SET status='done',asset_id=$2,review='{\"ready\":true}' WHERE id=$1",[k.id,asset]);
      return asset;
    };
    const ownPl=await ownWork('pl-PL'),ownDe=await ownWork('de-DE');
    expect((await heart(ownPl)).status).toBe(200);
    await marketFavoritesTick();
    const ulubiona=async(asset:string)=>(await baza().query('SELECT ulubiona FROM own_creatives WHERE asset_id=$1',[asset])).rows[0].ulubiona;
    expect([await ulubiona(ownPl),await ulubiona(ownDe)]).toEqual([true,false]);
  });

  it('odpowiednik bez zgadywania: ta sama praca (także rozdział sprzed market_group), reklama źródłowa i format',async()=>{
    // Praca rozdzielona przed zapisem market_group: niemiecka sesja ma identyfikator marketRequestId(polskiej, de-DE).
    const pl=await work('creatives',{copy_ad_ids:['a1','a2']},{market_id:'pl-PL'});
    const de=await work('creatives',{copy_ad_ids:['a1','a2']},{market_id:'de-DE',request_id:marketRequestId(pl.request_id,'de-DE')});
    // Inna praca w Niemczech kopiująca tę samą reklamę a1 — to nie odpowiednik polskiej pracy.
    const other=await work('creatives',{copy_ad_ids:['a1']},{market_id:'de-DE'});
    const [p1,p2]=await finishCopies(pl.id,[{ad:'a1'},{ad:'a2'}]);
    const [d1,d1square,d3]=await finishCopies(de.id,[{ad:'a1'},{ad:'a1',format:'1:1'},{ad:'a3'}]);
    const [o1]=await finishCopies(other.id,[{ad:'a1'}]);
    // Serduszka sprzed wdrożenia (bez wpisu) — dziedziczą je odpowiedniki.
    await baza().query('INSERT INTO copy_favorites(product_id,asset_id) VALUES($1,$2),($1,$3)',[productId,p1,p2]);
    expect(await inheritFavorites(productId)).toEqual([d1]);
    expect(await favorites()).toEqual(new Set([p1,p2,d1]));
    for(const a of [d1square,d3,o1])expect((await favorites()).has(a)).toBe(false);
  });

  it('tłumaczenia „Własnych”: gotowe dziedziczy serduszko oryginału raz; zdjęcie w Polsce zdejmuje je z tłumaczeń bez usuwania plików; kliknięcie w kraju idzie wszędzie',async()=>{
    const own=async(market:string,o:{source?:string;status?:string;favorite?:boolean}={})=>{
      const s=await work('own',{own:{job:o.source?'translate':'concepts',...(o.source?{source_ids:[o.source]}:{source:'research',count:1})}},{market_id:market});
      const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'generated','o.png','image/png',1,$3,'k') RETURNING id",[productId,s.id,randomUUID()])).rows[0].id as string;
      const concept=await ownStore.addConcept(productId,s.id,{source:'research',angle:'A',copy_pl:{headline:`H ${market}`}} as any);
      const k=await ownStore.addCreative(productId,concept.id);
      await baza().query('UPDATE own_creatives SET status=$2,asset_id=$3,source_creative_id=$4,ulubiona=$5 WHERE id=$1',[k.id,o.status??'done',asset,o.source??null,o.favorite??false]);
      return {id:k.id as string,asset};
    };
    const state=async()=>Object.fromEntries((await baza().query("SELECT market_id,ulubiona,status,asset_id FROM own_creatives WHERE product_id=$1 ORDER BY market_id",[productId])).rows.map(r=>[r.market_id,[r.ulubiona,r.status]]));
    const pl=await own('pl-PL',{favorite:true});
    // Tłumaczenie jeszcze powstaje — nic do dziedziczenia; gotowe dostaje serduszko oryginału, z wpisem (kreacja własna).
    const de=await own('de-DE',{source:pl.id,status:'rendering'});
    expect(await marketFavoritesTick()).toEqual({inherited:0});
    await baza().query("UPDATE own_creatives SET status='done' WHERE id=$1",[de.id]);
    expect(await marketFavoritesTick()).toEqual({inherited:1});
    expect((await baza().query('SELECT kind,source,from_asset_id,favorite FROM market_favorite_marks WHERE asset_id=$1',[de.id])).rows).toEqual([{kind:'own',source:'inherited',from_asset_id:pl.id,favorite:true}]);
    expect((await readyCreatives(productId,'de-DE')).map(c=>[c.assetId,c.favorite])).toEqual([[de.asset,true]]);
    // Czechy gotowe później; zdjęcie serduszka w Polsce (zakładka Własne) zdejmuje je z tłumaczeń — pliki i kreacje zostają.
    const cs=await own('cs-CZ',{source:pl.id});
    expect((await post(`/api/products/${productId}/own/creatives/${pl.id}/favorite`,{value:false})).status).toBe(200);
    expect(await state()).toEqual({'cs-CZ':[false,'done'],'de-DE':[false,'done'],'pl-PL':[false,'done']});
    expect((await ownStore.creative(de.id,productId))!.asset_id).toBe(de.asset);
    // Ręczna decyzja nie wraca sama z dziedziczenia.
    expect(await marketFavoritesTick()).toEqual({inherited:0});
    // Kliknięcie przy tłumaczeniu w Niemczech (wybór kreacji do kampanii, po pliku) — oryginał i Czechy też.
    expect((await heart(de.asset)).status).toBe(200);
    expect(await state()).toEqual({'cs-CZ':[true,'done'],'de-DE':[true,'done'],'pl-PL':[true,'done']});
    expect(await inheritFavorites(productId)).toEqual([]);
    expect(cs.id).toBeTruthy();
  });
});
