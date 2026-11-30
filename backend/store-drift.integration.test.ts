// Sklep a obecna oferta AliExpress na prawdziwym PostgreSQL: dostawca zmienił się
// ze zniknętej aukcji na aukcję z Chin, a opublikowany sklep dalej sprzedawał i zamawiał 5 kolorów ze starej.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {commerceDb,resetCommerce,one,seedStore,commerceEnv,routeFetch,type Store} from './test-fixtures/commerce';
import {storeDrift,storeOfferMismatch} from './store-drift';
import {storeOfferUnavailable,storeOfferUnavailableSkus} from './supplier-availability';
import {syncStoreSuppliers} from './store-supplier-sync';
import {startSupplierEdit} from './store-edits';
import {attentionItems} from './operator-attention';
import {PRODUCT_QUERY} from './workflow';

const OLD='1005000000500150',NEW='1005000000500210';
const PINS=['12000000000500170','12000000000500160','12000000000500190','12000000000500180','12000000000500150'];
const HASH='a'.repeat(64);
const SP={ready:true,mode:'operator_choice',url:`https://www.aliexpress.com/item/${NEW}.html`,product_id:NEW,sku_id:'12000000000500230',price:29.90,currency:'USD',
 shipping_cost:140.00,shipping_currency:'CNY',shipping_service:'CAINIAO_STANDARD_SG_AIR',variant:{label:'Basic standard / One Size',skuId:'12000000000500230'},
 shipping_options:[{serviceName:'CAINIAO_STANDARD_SG_AIR',freightAmount:140.00,freightCurrency:'CNY',estimatedDeliveryTime:'9-19day',errorCode:'0'}]};

describe.skipIf(!process.env.TEST_DATABASE_URL)('sklep a obecna oferta AliExpress (szlafrok)',()=>{
 let productId:string,buildId:string,live:Store;
 beforeAll(commerceDb);
 const clean=async()=>{await resetCommerce();await baza().query('TRUNCATE app_sessions,ai_product_search_results,ai_product_search_sessions,store_build_runs,store_build_drafts,store_build_edits CASCADE');};
 beforeEach(async()=>{
  await clean();commerceEnv(vi);
  vi.stubGlobal('fetch',routeFetch({'https://api.nbp.pl':()=>Response.json([{effectiveDate:'2026-11-09',rates:[{code:'USD',mid:3.92},{code:'CNY',mid:0.5873},{code:'EUR',mid:4.39}]}])}).fetch);
  const searchId=randomUUID();productId=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,4672,'szlafrok świąteczny z podgrzaniem','s','szlafrok-drift','example.com/s','https://example.com/s','',30,'b','{}','p','r','r','n')",[productId,searchId]);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now())",[randomUUID(),productId,{selected_product:SP}]);
  const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),productId,randomUUID()])).rows[0].id;
  // Sklep live: wycena i obietnica dostawy ze starej aukcji, cena ręczna, zatwierdzona publikacja.
  buildId=(await baza().query(`INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,report,offer,sale_stage,candidate_hash,published_hash,publish_approved_at,publish_approved_by)
   VALUES($1,$2,$3,'v','full','ready',$4,$5,'sale',$6,$6,now()-interval '4 days','ai:authenticated-panel') RETURNING id`,
   [randomUUID(),draft,randomUUID(),{passed:true,checks:[]},{pricing:{source:{product_id:OLD,sku_id:PINS[0],price:26.00,currency:'USD',shipping:130.00,shipping_currency:'CNY'}},
    manual_price:{steps:[49999],step:0},delivery_promise:{text:'Wysyłka w 1 dzień roboczy, dostawa do 18 dni',basis:'selected_offer',max_days:18}},HASH])).rows[0].id;
  live=await seedStore({autonomous_build_id:buildId,autonomous_offer:{unit_amount:49999,currency:'pln',live_price_id:'price_live_fixture',cogs_amount:17984}});
  for(const [i,sku] of PINS.entries())await baza().query('INSERT INTO store_variant_sources(product_id,sku_id,source_id,main) VALUES($1,$2,$3,$4)',[live.productId,sku,100+i,i===0]);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await clean();await closeDb();});

 it('rozjazd: inna aukcja (krytyczne) i dłuższa dostawa niż na stronie; panel może zlecić „Dostosuj sklep”',async()=>{
  const [d]=await storeDrift(productId);
  expect(d).toMatchObject({build_id:buildId,critical:true,adapting:false,can_adapt:true});
  expect(d.items.map(i=>i.kind)).toEqual(['offer','delivery']);
  expect(d.items[0].text).toContain(`aukcję ${OLD}, a dostawcą jest teraz aukcja ${NEW}`);
 });
 it('kasa i koszyk czekają na dostosowanie; opłacone zamówienie (realizacja) nie — idzie do aukcji, którą klient widział',async()=>{
  expect(await storeOfferUnavailable(live.storeId)).toContain('System dostosuje sklep automatycznie');
  expect(await storeOfferUnavailable(live.storeId,PINS[1],false)).toBeNull();
  const skus=await storeOfferUnavailableSkus(live.storeId,[PINS[0],PINS[1]]);
  expect([...skus.values()].every(v=>String(v).includes('System dostosuje sklep automatycznie'))).toBe(true);
  expect(await storeOfferMismatch(live.storeId)).toContain(`sprzedaje aukcję ${OLD}, a dostawcą jest ${NEW}`);
 });
 it('lista produktów i „Wymaga uwagi” mówią o sklepie ze starą aukcją',async()=>{
  expect((await one(`${PRODUCT_QUERY} WHERE p.id=$1`,[productId])).store_offer_drift).toBe(true);
  const item=(await attentionItems()).find(i=>i.kind==='store_supplier_drift');
  expect(item).toMatchObject({key:`store-drift:${productId}`,severity:'urgent',panel:`#/products/${productId}/page`});
  expect(item!.text).toContain(`Dostawcą jest teraz aukcja ${NEW}, a sklep dalej sprzedaje i zamawia ${OLD}`);
 });
 it('„Dostosuj sklep”: poprawka supplier_edit z notatką, wersja live zostaje, publikacja zatwierdzona kliknięciem; potem „w toku” bez alertu',async()=>{
  const [d]=await storeDrift(productId);
  const r=await startSupplierEdit('ai',buildId,productId,'ai:authenticated-panel','DOSTOSUJ SKLEP… '+d.items.map(i=>i.text).join(' '));
  expect(r.edit).toMatchObject({kind:'supplier_edit',base_hash:HASH});
  const run=await one('SELECT status,edit_mode,published_hash,publish_approved_at,publish_approved_by,revision FROM store_build_runs WHERE id=$1',[buildId]);
  expect(run).toMatchObject({status:'queued',edit_mode:'sale',published_hash:HASH,publish_approved_by:'ai:authenticated-panel'});
  expect(Date.now()-new Date(run.publish_approved_at).getTime()).toBeLessThan(60_000);
  expect((await storeDrift(productId))[0]).toMatchObject({adapting:true,can_adapt:false});
  expect((await attentionItems()).some(i=>i.kind==='store_supplier_drift')).toBe(false);
  // Drugie kliknięcie w trakcie: odmowa z powodem, bez drugiej poprawki.
  await expect(startSupplierEdit('ai',buildId,productId,'ai:authenticated-panel','x'.repeat(10))).rejects.toThrow('w trakcie pracy');
 });
 it('sklep na tej samej aukcji co dostawca: bez rozjazdu, kasa jak dotąd',async()=>{
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(offer,'{pricing,source}',$2::jsonb) WHERE id=$1",[buildId,JSON.stringify({product_id:NEW,sku_id:SP.sku_id,price:29.90,currency:'USD',shipping:140.00,shipping_currency:'CNY'})]);
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(offer,'{delivery_promise,max_days}','19') WHERE id=$1",[buildId]);
  await baza().query('DELETE FROM store_variant_sources WHERE product_id=$1',[live.productId]);
  await baza().query('INSERT INTO store_variant_sources(product_id,sku_id,source_id,main) VALUES($1,$2,1,true)',[live.productId,SP.sku_id]);
  expect(await storeDrift(productId)).toEqual([]);
  expect(await storeOfferMismatch(live.storeId)).toBeNull();
  expect((await one(`${PRODUCT_QUERY} WHERE p.id=$1`,[productId])).store_offer_drift).toBe(false);
 });
 it('worker bez otwartego panelu zleca jedną aktualizację mimo dwóch równoległych przebiegów',async()=>{
  await Promise.all([syncStoreSuppliers(),syncStoreSuppliers()]);
  const edits=(await baza().query("SELECT * FROM store_build_edits WHERE build_id=$1 AND kind='supplier_edit'",[buildId])).rows;
  expect(edits).toHaveLength(1);expect(edits[0].supplier_sync_key).toMatch(/^[a-f0-9]{64}$/);
  const r=await one('SELECT * FROM store_build_runs WHERE id=$1',[buildId]);
  expect(r).toMatchObject({status:'queued',edit_mode:'sale',published_hash:HASH,publish_approved_by:'system:supplier-sync'});
  expect(r.offer.manual_price.steps).toEqual([49999]);
  expect(edits[0].notes).toContain(`product_id ${NEW}`);
  // Restart workera i kolejne tyknięcie nie tworzą drugiego zlecenia.
  await syncStoreSuppliers();expect((await one('SELECT count(*)::int AS n FROM store_build_edits WHERE build_id=$1',[buildId])).n).toBe(1);
 });
 it('niezaakceptowana oferta czeka, zaakceptowana uruchamia automat bez dodatkowego kliknięcia',async()=>{
  const set=async(sp:any)=>baza().query("UPDATE app_sessions SET result=jsonb_build_object('selected_product',$2::jsonb) WHERE product_id=$1",[productId,JSON.stringify(sp)]);
  await set({...SP,red_flags:['Mało zamówień']});await syncStoreSuppliers();
  expect((await one('SELECT status FROM store_build_runs WHERE id=$1',[buildId])).status).toBe('ready');
  await set({...SP,red_flags:['Mało zamówień'],red_flags_accepted:{flags:['Mało zamówień']}});await syncStoreSuppliers();
  expect((await one('SELECT status FROM store_build_runs WHERE id=$1',[buildId])).status).toBe('queued');
 });
 it('budowa w toku jest pomijana, po zakończeniu automat bierze najnowszą ofertę',async()=>{
  await baza().query("UPDATE store_build_runs SET status='reviewing' WHERE id=$1",[buildId]);await syncStoreSuppliers();
  expect((await one('SELECT count(*)::int AS n FROM store_build_edits WHERE build_id=$1',[buildId])).n).toBe(0);
  await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,product_id}',$2::jsonb) WHERE product_id=$1",[productId,JSON.stringify("1005000000500220")]);
  await baza().query("UPDATE store_build_runs SET status='ready' WHERE id=$1",[buildId]);await syncStoreSuppliers();
  expect((await one('SELECT notes FROM store_build_edits WHERE build_id=$1',[buildId])).notes).toContain('product_id 1005000000500220');
 });
 it('nierozliczona operacja blokuje automatyczne zlecenie; nic nie jest kasowane ani rozliczane na siłę',async()=>{
  await baza().query("INSERT INTO store_build_operations(id,build_id,operation_key,tool,arguments,status,reserved_usd) VALUES($1,$2,'unknown','image','{}','uncertain',1)",[randomUUID(),buildId]);
  await syncStoreSuppliers();expect((await one('SELECT status FROM store_build_runs WHERE id=$1',[buildId])).status).toBe('ready');
  expect((await one('SELECT status FROM store_build_operations WHERE build_id=$1',[buildId])).status).toBe('uncertain');
 });
 it('automat nie zatwierdza pierwszej publikacji nieopublikowanego sklepu',async()=>{
  await baza().query("UPDATE store_build_runs SET status='awaiting_publish',published_hash=NULL,publish_approved_at=NULL,publish_approved_by=NULL WHERE id=$1",[buildId]);
  await syncStoreSuppliers();expect(await one('SELECT status,publish_approved_at FROM store_build_runs WHERE id=$1',[buildId])).toMatchObject({status:'queued',publish_approved_at:null});
 });
 it('przerwany odbiór tej samej oferty nie zleca w kółko nowych płatnych poprawek',async()=>{
  await syncStoreSuppliers();
  await baza().query("UPDATE store_build_runs SET status='ready',edit_mode=NULL WHERE id=$1",[buildId]);
  await syncStoreSuppliers();
  expect((await one('SELECT count(*)::int AS n FROM store_build_edits WHERE build_id=$1',[buildId])).n).toBe(1);
  expect((await storeDrift(productId))[0].sync_problem).toContain('nie usunęła rozbieżności');
 });
 it('blokada po zniknięciu starego źródła wznawia ten sam sklep, a ręczne przerwanie nie',async()=>{
  await baza().query("UPDATE store_build_runs SET status='blocked',published_hash=NULL,error='Przerwano na prośbę operatorki' WHERE id=$1",[buildId]);
  await syncStoreSuppliers();expect((await one('SELECT status FROM store_build_runs WHERE id=$1',[buildId])).status).toBe('blocked');
  await baza().query("INSERT INTO store_build_steps(id,build_id,kind,revision,request_key,request_body,state) VALUES($1,$2,'build',0,$3,'{}','processed')",[randomUUID(),buildId,randomUUID()]);
  await baza().query("UPDATE store_build_runs SET error='Realizacja zamówień zablokowana: produkt źródłowy AliExpress zniknął.',publish_approved_at=NULL WHERE id=$1",[buildId]);
  await syncStoreSuppliers();expect(await one('SELECT status,published_hash,publish_approved_at FROM store_build_runs WHERE id=$1',[buildId])).toMatchObject({status:'queued',published_hash:null,publish_approved_at:null});
 });

 it('koszt i termin sklepu DE porównuje z wyceną DE, nie z polską wysyłką',async()=>{
  await baza().query("UPDATE store_build_runs SET market_id='de-DE',offer=jsonb_set(offer,'{pricing,source}',$2::jsonb) WHERE id=$1",[buildId,JSON.stringify({product_id:NEW,sku_id:SP.sku_id,price:29.90,currency:'USD',shipping:140.00,shipping_currency:'CNY'})]);
  await baza().query('DELETE FROM store_variant_sources WHERE product_id=$1',[live.productId]);
  const q={country:'DE',ship_from:'CN',sku:{price:12,currency:'EUR'},shipping:{amount:5,currency:'EUR',service:'DE_ROUTE',min_days:18,max_days:22}};
  await baza().query("INSERT INTO market_shipping_quotes(product_id,aliexpress_product_id,sku_id,country,ship_from,status,result) VALUES($1,$2,$3,'DE','CN','ok',$4)",[productId,NEW,SP.sku_id,q]);
  const [d]=await storeDrift(productId);
  expect(d.items.map(x=>x.kind)).toEqual(['cost','delivery']);
  expect(d.items[0].text).toContain('74,63 zł');expect(d.items[1].text).toContain('18–22 dni');
 });

 it('po zakończonej aktualizacji sklep jest zgodny; kolejna zmiana ceny zleca nową aktualizację z zachowaniem ceny ręcznej',async()=>{
  await syncStoreSuppliers();
  await baza().query("UPDATE store_build_runs SET status='ready',edit_mode=NULL,offer=jsonb_set(jsonb_set(offer,'{pricing,source}',$2::jsonb),'{delivery_promise,max_days}','19') WHERE id=$1",[buildId,JSON.stringify({product_id:NEW,sku_id:SP.sku_id,price:SP.price,currency:SP.currency,shipping:SP.shipping_cost,shipping_currency:SP.shipping_currency})]);
  await baza().query('DELETE FROM store_variant_sources WHERE product_id=$1',[live.productId]);
  expect(await storeDrift(productId)).toEqual([]);await syncStoreSuppliers();
  expect((await one('SELECT count(*)::int AS n FROM store_build_edits WHERE build_id=$1',[buildId])).n).toBe(1);
  await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,price}','50') WHERE product_id=$1",[productId]);
  await syncStoreSuppliers();
  expect((await one('SELECT count(*)::int AS n FROM store_build_edits WHERE build_id=$1',[buildId])).n).toBe(2);
  expect((await one('SELECT offer FROM store_build_runs WHERE id=$1',[buildId])).offer.manual_price.steps).toEqual([49999]);
 });

});
