// Dostawca z linku operatorki: AI sprawdziło ofertę, ale nie zapisało danych i zdjęć wybranego SKU,
// albo jeden plik oferty był stroną odtwarzacza zamiast filmu — etap zostawał „częściowy”, a produkt bez dostawcy.
import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {archiveAliExpressProduct} from './research-tools';
import {baza,initDb,closeDb} from './db';
import {validateResult,completeSupplierArchive,supplierPushback,TOOL_PROTOCOL,resumeSession,sessionRow} from './workflow';
import {saveAsset,toolContext} from './assets';
import * as network from './network';
// Stały kurs NBP: porównanie ofert w złotych bez sieci.
vi.mock('./store-pricing',async(orig)=>({...(await orig() as any),nbpRates:async()=>({effective_date:'2026-10-28',rates:{USD:4,CNY:0.55}})}));
import {SOURCE_COMPARISON_VERSION} from './media-tools';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000d1';
const searchId='00000000-0000-4000-8000-0000000000d2';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
const ids={product_id:'1005000000500020',sku_id:'12000000000500030'};
const url=`https://www.aliexpress.com/item/${ids.product_id}.html`;
const imageUrl='https://cdn.test/sku.png',playUrl='https://video.aliexpress-media.com/play/50004918289';
let assetDir='';
async function seedSession(status='running'){const {rows}=await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,deadline_at) VALUES($1,$2,'supplier','t','t',$3,$4,now()+interval '30 minutes') RETURNING *",[randomUUID(),productId,{product:{name:'Zbieraczka',landing_page:url},options:{operator_offer:{...ids,url}},previous:{}},status]);return rows[0];}
async function seedCall(session:any,tool:string,args:any,result:any,status='complete',error:string|null=null){await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,error,finished_at) VALUES($1,$2,$3,$4,$5,$6,$7,now())",[session.id,tool,randomUUID(),args,status,result,error]);}
const offerEvidence=async(s:any)=>{
  await seedCall(s,'aliexpress_variants',{product_id:ids.product_id},{data:{variants:[{skuId:ids.sku_id,offerSalePrice:'4.20',currency:'USD',imageUrl}]}});
  await seedCall(s,'aliexpress_shipping',{...ids},{data:[{freightAmount:'1.10',freightCurrency:'USD',estimatedDeliveryTime:'7-12day'}]});
};
const result={summary:'Sprawdzono ofertę z linku operatorki.',warnings:[],sources:[],suppliers:[{...ids,url,exact_match:false,same_use_case:true}]};

describe.skipIf(!enabled)('dostawca z linku operatorki — archiwum oferty',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;assetDir=await mkdtemp(join(tmpdir(),'ai-supplier-archive-'));process.env.ASSET_DIR=assetDir;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Zbieraczka','z','z','example.com/z',$3,'',30,'Src','{}','P','R','R','N')",[productId,searchId,url]);
    vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});
  afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});

  it('archiwum z plikiem niedostępnym na stałe (strona odtwarzacza zamiast filmu) jest gotowe, a plik trafia do uwag',async()=>{
    const s=await seedSession();
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({productId:ids.product_id,title:'Zbieraczka',variants:[{skuId:ids.sku_id,imageUrl}],imageUrls:[imageUrl],videoUrls:[playUrl]})));
    vi.spyOn(network,'fetchPublic').mockImplementation(async(u)=>String(u)===playUrl?{url:playUrl,bytes:Buffer.from('<html>'),mimeType:'text/html',status:200,headers:{}}:{url:String(u),bytes:png,mimeType:'image/png',status:200,headers:{}});
    const archive=await archiveAliExpressProduct(ids,toolContext(s,{id:randomUUID()}));
    expect(archive.ready).toBe(true);expect(archive.missing_assets).toEqual([]);
    expect(archive.unavailable_assets).toEqual([{url:playUrl,error:'Adres nie zwrócił multimedia (text/html).'}]);
    await offerEvidence(s);await seedCall(s,'archive_aliexpress_product',ids,archive);
    const checked=await validateResult(s,structuredClone(result));
    expect(checked.status).toBe('completed');expect(checked.result.selected_product).toMatchObject({...ids,ready:true,operator_confirmed:true});
    expect(checked.result.warnings.join(' ')).toContain(`Pominięto plik niedostępny do pobrania: ${playUrl}`);
  });

  it('zapisane wcześniej archiwum z samym niedostępnym filmem (sprzed tej zasady) też wystarcza',async()=>{
    const s=await seedSession();await offerEvidence(s);
    const sku=await saveAsset(productId,s.id,{bytes:png,name:'sku.png',mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
    const details=await saveAsset(productId,s.id,{bytes:'{}',name:'details.json',mimeType:'application/json',kind:'document'});
    await seedCall(s,'archive_aliexpress_product',ids,{...ids,ready:false,details_asset_id:details.id,selected_image_asset_id:sku.id,image_count:1,assets:[sku],details:{productId:ids.product_id,imageUrls:[imageUrl],videoUrls:[playUrl],variants:[{skuId:ids.sku_id,imageUrl}]},variant:{skuId:ids.sku_id,imageUrl},missing_assets:[{url:playUrl,error:'Adres nie zwrócił multimedia (text/html).'}]});
    expect((await validateResult(s,structuredClone(result))).status).toBe('completed');
  });

  it('AI nie zapisało danych i zdjęć wybranego SKU — kontroler robi to sam i dostawca jest gotowy',async()=>{
    const s=await seedSession();await offerEvidence(s);
    const first=await validateResult(s,structuredClone(result));
    expect(first.status).toBe('partial');expect(String(first.result.missing_requirements)).toContain('Wybrany produkt wymaga archive_aliexpress_product');
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({productId:ids.product_id,title:'Zbieraczka',variants:[{skuId:ids.sku_id,imageUrl}],imageUrls:[imageUrl],videoUrls:[]})));
    vi.spyOn(network,'fetchPublic').mockImplementation(async(u)=>({url:String(u),bytes:png,mimeType:'image/png',status:200,headers:{}}));
    expect(await completeSupplierArchive(s,first)).toBe(true);
    const calls=(await baza().query("SELECT tool,status,paid FROM app_calls WHERE session_id=$1 AND tool='archive_aliexpress_product'",[s.id])).rows;
    expect(calls).toEqual([{tool:'archive_aliexpress_product',status:'complete',paid:false}]);
    const second=await validateResult(s,structuredClone(result));
    expect(second.status).toBe('completed');expect(second.result.selected_product).toMatchObject({...ids,ready:true});
  });

  it('bez wybranej oferty kontroler niczego nie pobiera',async()=>{
    const s=await seedSession();
    const checked=await validateResult(s,structuredClone(result));
    expect(checked.result.recommended_supplier_url).toBeNull();
    expect(await completeSupplierArchive(s,checked)).toBe(false);
  });

  it('oferta z linku z dostawą w innej walucie (CNY) jest dostawcą, a sumę liczymy w złotych po kursie NBP',async()=>{
    const s=await seedSession();
    const sku=await saveAsset(productId,s.id,{bytes:png,name:'sku.png',mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
    const details=await saveAsset(productId,s.id,{bytes:'{}',name:'details.json',mimeType:'application/json',kind:'document'});
    await seedCall(s,'aliexpress_variants',{product_id:ids.product_id},{data:{variants:[{skuId:ids.sku_id,offerSalePrice:9.00,currency:'USD',imageUrl,saleable:true,stock:70}]}});
    await seedCall(s,'aliexpress_shipping',{...ids,ship_from_country:'CN'},{data:[{freightAmount:56.00,freightCurrency:'CNY',estimatedDeliveryTime:'7-12day',errorCode:'0'}]});
    await seedCall(s,'archive_aliexpress_product',ids,{...ids,ready:true,details_asset_id:details.id,selected_image_asset_id:sku.id,image_count:1,assets:[sku],details:{productId:ids.product_id,imageUrls:[imageUrl],videoUrls:[],variants:[{skuId:ids.sku_id,imageUrl}]},variant:{skuId:ids.sku_id,imageUrl}});
    const checked=await validateResult(s,structuredClone(result));
    expect(checked.status).toBe('completed');
    expect(checked.result.selected_product).toMatchObject({...ids,price:9.00,currency:'USD',shipping_cost:56.00,shipping_currency:'CNY',total_unknown:true,operator_confirmed:true});
    // 9,00 USD × 4 + 56,00 CNY × 0,55 = 66,80 zł — bez uwagi „łącznej ceny nie przeliczono”.
    expect((checked.result.suppliers as any[])[0].total_pln).toBe(66.80);
    expect(checked.result.warnings.join(' ')).not.toContain('łącznej ceny nie przeliczono');
    // Bez linku operatorki cudza oferta bez porównania zdjęć nie przechodzi.
    await baza().query("UPDATE app_sessions SET input=input #- '{options,operator_offer}' WHERE id=$1",[s.id]);
    const other=await validateResult({...s,input:{...s.input,options:{}}},structuredClone({...result,suppliers:[{...ids,url,exact_match:false,same_use_case:true}]}));
    expect(other.result.recommended_supplier_url).toBeNull();
  });

  it('oferta z jednym wariantem bez własnego zdjęcia: produktem jest główne zdjęcie oferty (nowe i stare archiwum)',async()=>{
    const s=await seedSession();
    const main='https://cdn.test/main.jpg',second='https://cdn.test/second.jpg';
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({productId:ids.product_id,title:'Filtr',variants:[{skuId:ids.sku_id,imageUrl:null}],imageUrls:[main,second],videoUrls:[]})));
    vi.spyOn(network,'fetchPublic').mockImplementation(async(u)=>({url:String(u),bytes:Buffer.concat([png,Buffer.from(String(u))]),mimeType:'image/png',status:200,headers:{}}));
    const archive=await archiveAliExpressProduct(ids,toolContext(s,{id:randomUUID()}));
    expect(archive.ready).toBe(true);
    expect(archive.assets.find((a:any)=>a.id===archive.selected_image_asset_id)?.source_url).toBe(main);
    // Zapis sprzed poprawki: ready=false i brak wskazanego zdjęcia mimo kompletu plików.
    await seedCall(s,'aliexpress_variants',{product_id:ids.product_id},{data:{variants:[{skuId:ids.sku_id,offerSalePrice:16.05,currency:'USD',imageUrl:null,saleable:true,stock:5}]}});
    await seedCall(s,'aliexpress_shipping',{...ids},{data:[{freightAmount:'0.99',freightCurrency:'USD',estimatedDeliveryTime:'7-12day'}]});
    await seedCall(s,'archive_aliexpress_product',ids,{...archive,ready:false,selected_image_asset_id:null});
    const checked=await validateResult(s,structuredClone(result));
    expect(checked.status).toBe('completed');expect((checked.result.selected_product as any).selected_image_asset_id).toBe(archive.selected_image_asset_id);
  });

  it('szukanie dostawcy zakończone za wcześnie: kontroler odsyła model z listą braków, najwyżej 2 razy i tylko gdy zostały kroki',async()=>{
    const s=await seedSession();
    const search={...s,step:11,max_steps:24,input:{...s.input,options:{}}};
    const early={summary:'Nie znaleziono oferty spełniającej progi.',warnings:[],sources:[],suppliers:[]};
    expect(await supplierPushback(search,early)).toBe(true);
    const note=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='validation'",[s.id])).rows[0].result.error;
    expect(note).toContain('Kontroler nie przyjął zakończenia');expect(note).toContain('compare_source_media');expect(note).toContain('aliexpress_text_search');
    // Model nie wywołał żadnego narzędzia AliExpress („narzędzia nie są dostępne”) — dostaje to wprost.
    expect(note).toContain('Nie wywołałeś jeszcze żadnego narzędzia AliExpress');expect(note).toContain(TOOL_PROTOCOL);
    expect(await supplierPushback(search,early)).toBe(true);
    expect(await supplierPushback(search,early)).toBe(false);
    // Postęp (wywołane narzędzie) zeruje licznik — agent, który zaczął szukać, znów dostaje odesłanie; łącznie najwyżej 6.
    for(let i=0;i<4;i++){
      await new Promise(r=>setTimeout(r,5));await seedCall(s,'aliexpress_text_search',{query:`q${i}`},{data:[]});
      expect(await supplierPushback(search,early)).toBe(true);
    }
    await new Promise(r=>setTimeout(r,5));await seedCall(s,'aliexpress_text_search',{query:'q-last'},{data:[]});
    expect(await supplierPushback(search,early)).toBe(false);
    // Bez zapasu kroków albo przy linku operatorki — bez odsyłania.
    await baza().query("DELETE FROM app_calls WHERE session_id=$1 AND tool='validation'",[s.id]);
    expect(await supplierPushback({...search,step:21},early)).toBe(false);
    expect(await supplierPushback({...s,step:5,max_steps:24},early)).toBe(false);
  });

  it('SKU z ceną z aliexpress_product_details wystarcza, gdy agent nie wywołał osobno aliexpress_variants',async()=>{
    const s=await seedSession();
    const search={...s,input:{...s.input,options:{}}};
    await baza().query('UPDATE app_sessions SET input=$2 WHERE id=$1',[s.id,search.input]);
    await seedCall(s,'aliexpress_product_details',{product_id:ids.product_id},{data:{productId:ids.product_id,ordersCount:16,averageRating:5,reviewCount:4,variants:[{skuId:'12000000000500020',offerSalePrice:4.00,currency:'USD',imageUrl:'https://cdn.test/other.png'},{skuId:ids.sku_id,offerSalePrice:19.00,currency:'USD',imageUrl,saleable:true,stock:5}]}});
    await seedCall(s,'aliexpress_shipping',{...ids},{data:[{freightAmount:'0.99',freightCurrency:'USD',estimatedDeliveryTime:'7-12day',errorCode:'0'}]});
    const checked=await validateResult(search,structuredClone({...result,suppliers:[{...ids,url,exact_match:false,same_use_case:true}]}));
    const supplier=(checked.result.suppliers as any[])[0];
    expect(supplier.source_evidence.variant).toMatchObject({skuId:ids.sku_id,offerSalePrice:19.00});
    expect(supplier.missing_requirements.join(' ')).not.toContain('brak potwierdzonego SKU');
    expect(supplier.missing_requirements.join(' ')).not.toContain('brak rzeczywistej ceny');
  });

  it('„Wznów” dostawcy z niepełnym wynikiem przy wyczerpanych krokach daje 10 nowych (do 60)',async()=>{
    const s=await seedSession('partial');
    await baza().query('UPDATE app_sessions SET step=24,max_steps=24,result=$2,budget_usd=12 WHERE id=$1',[s.id,{summary:'x'}]);
    const row=(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[s.id])).rows[0];
    expect(sessionRow(row).can_resume).toBe(true);
    await resumeSession(s.id);
    const after=(await baza().query('SELECT status,max_steps FROM app_sessions WHERE id=$1',[s.id])).rows[0];
    expect(after).toEqual({status:'queued',max_steps:34});
    await baza().query("UPDATE app_sessions SET status='partial',step=60,max_steps=60 WHERE id=$1",[s.id]);
    expect(sessionRow((await baza().query('SELECT * FROM app_sessions WHERE id=$1',[s.id])).rows[0]).can_resume).toBe(false);
  });

  it('zdjęcie produktu z CDN sklepu (inna domena niż strona) liczy się jako źródłowe, gdy było na pobranej stronie produktu',async()=>{
    const landing='https://www.faucetly.example/products/faucet',cdn='https://cdn2.example/image/78e4.jpg';
    const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,deadline_at) VALUES($1,$2,'supplier','t','t',$3,'running',now()+interval '30 minutes') RETURNING *",[randomUUID(),productId,{product:{name:'Przedłużka',landing_page:landing},options:{},previous:{}}])).rows[0];
    const source=await saveAsset(productId,s.id,{bytes:png,name:'known-product-source.jpg',mimeType:'image/png',kind:'source',sourceUrl:cdn});
    const offer=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('offer')]),name:'offer.png',mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
    const details=await saveAsset(productId,s.id,{bytes:'{}',name:'details.json',mimeType:'application/json',kind:'document'});
    await seedCall(s,'fetch_page',{url:landing},{url:landing,media_candidates:[{url:cdn,alt:'Faucet',element:'img'}]});
    await seedCall(s,'aliexpress_variants',{product_id:ids.product_id},{data:{variants:[{skuId:ids.sku_id,offerSalePrice:7.57,currency:'USD',imageUrl,saleable:true,stock:9}]}});
    await seedCall(s,'aliexpress_shipping',{...ids},{data:[{freightAmount:'0.99',freightCurrency:'USD',estimatedDeliveryTime:'7-12day',errorCode:'0'}]});
    await seedCall(s,'compare_source_media',{source_asset_id:source.id,candidate_asset_id:offer.id},{review_version:SOURCE_COMPARISON_VERSION,observed:[{asset_id:source.id},{asset_id:offer.id}],result:{product_match:false,same_use_case:true}});
    await seedCall(s,'archive_aliexpress_product',ids,{...ids,ready:true,details_asset_id:details.id,selected_image_asset_id:offer.id,assets:[offer],details:{title:'Faucet extender'}});
    const checked=await validateResult(s,structuredClone({...result,suppliers:[{...ids,url,exact_match:false,same_use_case:true}]}));
    expect((checked.result.suppliers as any[])[0].same_use_case).toBe(true);
    expect(checked.status).toBe('completed');expect(checked.result.selected_product).toMatchObject({...ids,mode:'same_use_replacement'});
  });
});
