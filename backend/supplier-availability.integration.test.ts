// Granice sprzedaży przy niedostępnej ofercie AliExpress na prawdziwym PostgreSQL (panel „Gotowe”, a AliExpress
// „item is no longer available” i „can't be shipped to your address”). Odpowiedzi BFF w kształcie prawdziwych.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {commerceDb,resetCommerce,one,seedStore,seedPayment,commerceEnv,routeFetch,fakeStripe,BFF,type Store} from './test-fixtures/commerce';
import {refreshSupplierOffer,supplierRefreshTick} from './supplier-refresh';
import {OfferUnavailable,offerUnavailable,orderOfferUnavailable,storeOfferUnavailable} from './supplier-availability';
import {approvePublish} from './store-sale';
import {startLaunchGroup} from './meta-launch';
import {checkoutRoute,createCheckout} from './commerce-checkout';
import {processFulfillmentOutbox} from './commerce-fulfillment';
import {getStages} from './workflow';
import {listStages} from './product-list';
import {offerState} from '../shared/offer-availability';

const ID='1005000000500050',WHITE='12000000000500060',BLUE='12000000000500050';
const NOT_REACHABLE={status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress shipping options request rejected: queryShippingOptionForItem return not reachable (requestId=212e000000000000000000001)',upstreamStatus:502};
const NO_ADDRESS={status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress delivery options request rejected: 505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS (requestId=2100000000000000000000001)',upstreamStatus:502};
const variant=(sku:string,o:any={})=>({skuId:sku,skuAttr:'14:29',label:sku===WHITE?'White / USB Type-C / China Mainland':'Blue / China Mainland / USB Type-C',stock:11,saleable:true,offerSalePrice:10.50,currency:'USD',...o});
// Zapisany wybór dostawcy (skrót): zdjęcia, opis, cena, „90”, czerwona flaga i błąd ostatniego odświeżenia.
const SEALER={ready:true,mode:'exact',url:`https://www.aliexpress.com/item/${ID}.html`,product_id:ID,sku_id:WHITE,price:10.20,currency:'USD',
 variant:variant(WHITE),variants:[variant(WHITE),variant(BLUE,{stock:6,offerSalePrice:11.40})],details:{title:'Mini Bag Sealer',store:{storeName:"Pinewood Demo Store"},reviewCount:734,ordersCount:4200},
 assets:[{id:'d1000012-0000-4000-a000-000000000012',mime_type:'image/jpeg'}],selected_image_asset_id:'d1000012-0000-4000-a000-000000000012',image_count:16,video_count:1,
 shipping_cost:0.99,shipping_currency:'USD',shipping_service:'CAINIAO_FULFILLMENT_STD',shipping_options:[{serviceName:'CAINIAO_FULFILLMENT_STD',freightAmount:0.99,freightCurrency:'USD',estimatedDeliveryTime:'90',errorCode:'0'}],
 red_flags:['Dostawa do Polski według AliExpress: 90 (CAINIAO_FULFILLMENT_STD) — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni” albo bez jasnego terminu. Sprawdź datę na stronie oferty.'],
 checked_at:'2026-10-16T14:12:06.963Z',reputation:{tier:'target',orders:4200,rating:4.9,reviews:734},
 offer_refresh:{at:'2026-10-29T22:14:42.029173+00:00',error:`AliExpress HTTP 502: ${NOT_REACHABLE.message}`,service:'CAINIAO_FULFILLMENT_STD',delivery:'90',meets_rule:false}};

describe.skipIf(!process.env.TEST_DATABASE_URL)('dostępność oferty AliExpress — odświeżenie i granice sprzedaży',()=>{
 let productId:string,sessionId:string,buildId:string,live:Store,ali:{variants:any;variantsStatus?:number;ship:any;shipStatus?:number;delivery:any;deliveryStatus?:number};
 let net:ReturnType<typeof routeFetch>,stripe:ReturnType<typeof fakeStripe>;
 beforeAll(commerceDb);
 // Gotowy do sprzedaży sklep i oferta z tego pliku nie mogą zostać dla workerów kolejnych plików (tłumaczenia, odświeżanie oferty).
 const clean=async()=>{await resetCommerce();await baza().query('TRUNCATE app_sessions,ai_product_search_results,ai_product_search_sessions,store_build_runs,store_build_drafts,meta_launch_groups,meta_launches CASCADE');};
 beforeEach(async()=>{
  await clean();
  commerceEnv(vi);stripe=fakeStripe();
  // Odczyt: jeden wariant, 0 sztuk, saleable=false; wysyłka 502 „not reachable”, terminy 505 brak dostawy na adres.
  ali={variants:{aliExpressProductId:ID,variants:[variant(WHITE,{stock:0,saleable:false,offerSalePrice:10.4})]},ship:NOT_REACHABLE,shipStatus:502,delivery:NO_ADDRESS,deliveryStatus:502};
  net=routeFetch({
   [`${BFF}/bff/aliexpress/products/`]:c=>c.url.includes('/shipping-options')?Response.json(ali.ship,{status:ali.shipStatus??200})
    :c.url.includes('/delivery-options')?Response.json(ali.delivery,{status:ali.deliveryStatus??200})
    :Response.json(ali.variants,{status:ali.variantsStatus??200}),
   [`${BFF}/bff/aliexpress/orders`]:()=>Response.json({aliExpressOrderId:'8200000000001'}),
   'https://api.nbp.pl':()=>Response.json([{effectiveDate:'2026-10-30',rates:[{code:'USD',mid:3.9251}]}]),
   'https://api.stripe.com':stripe.handler});
  vi.stubGlobal('fetch',net.fetch);
  const searchId=randomUUID();productId=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,4671,'Ręczna zgrzewarka do woreczków','z','zgrzewarka','example.com/z','https://example.com/z','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  sessionId=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now()) RETURNING id",[randomUUID(),productId,{selected_product:SEALER,selected_product_id:ID,selected_sku_id:WHITE}])).rows[0].id;
  // Sklep czekający na publikację (cena zatwierdzona, odbiór zaliczony) i sklep live z kreatora sprzedający ten SKU.
  const draft=(await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction') RETURNING id",[randomUUID(),productId,randomUUID()])).rows[0].id;
  buildId=(await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,report,offer,sale_stage) VALUES($1,$2,$3,'v','full','awaiting_publish',$4,$5,'sale') RETURNING id",
   [randomUUID(),draft,randomUUID(),{passed:true,checks:[]},{pricing:{source:{product_id:ID,sku_id:WHITE,price:10.20,currency:'USD'}},manual_price:{steps:[9999],step:0}}])).rows[0].id;
  live=await seedStore({autonomous_build_id:buildId,autonomous_offer:{unit_amount:9999,currency:'pln',live_price_id:'price_live_fixture',cogs_amount:4640}});
  await baza().query('INSERT INTO store_variant_sources(product_id,sku_id,source_id,main) VALUES($1,$2,7,true),($1,$3,8,false)',[live.productId,WHITE,BLUE]);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await clean();await closeDb();});
 const selected=async()=>(await one("SELECT result->'selected_product' AS sp FROM app_sessions WHERE id=$1",[sessionId])).sp;
 const checkout=(body:Record<string,unknown>,key=`checkout-${randomUUID()}`)=>checkoutRoute(new Request('https://shop.test/functions/v1/store-create-checkout-session',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify({store_id:live.storeId,...body})}));

 it('stan sprzed poprawki (błąd 502 z „90”) to „nie potwierdzono” bez blokady; świeży odczyt rozstrzyga „niedostępna” i zachowuje materiały',async()=>{
  expect(offerState(await selected())).toMatchObject({status:'unconfirmed',blocked:false});
  expect(await offerUnavailable(productId)).toBeNull();
  expect(await refreshSupplierOffer(productId)).toMatchObject({status:'unavailable',reason:'sku_unavailable'});
  const sp=await selected();
  // Zdjęcia, opis, cena, wysyłka, flagi i historia wyboru zostają; zmienia się tylko wynik sprawdzenia.
  const {offer_refresh,...rest}=sp;const {offer_refresh:_old,...before}=SEALER;
  expect(rest).toEqual(before);
  expect(offer_refresh).toMatchObject({status:'unavailable',reason:'sku_unavailable',sku:{found:true,stock:0,saleable:false},confirmed:{status:'unavailable'}});
  expect(offer_refresh.detail).toContain('DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS');
  // Ścieżka na liście i w produkcie liczy się z tych samych pól.
  const full=(await getStages(productId)).find((s:any)=>s.key==='supplier')!;
  const listed=(await listStages([{id:productId,evidence:{}}])).get(productId)!.find((s:any)=>s.key==='supplier');
  expect(offerState(full.result.selected_product)).toMatchObject({status:'unavailable',blocked:true});
  expect(offerState(listed.result.selected_product)).toMatchObject({status:'unavailable',blocked:true});
  expect(listed.result.selected_product).not.toHaveProperty('offer_refresh.detail');
 });

 it('worker na prawdziwym PostgreSQL: zapis z błędem sprzed poprawki jest do sprawdzenia po 3 h, świeże sprawdzenie czeka dobę',async()=>{
  // Ostatnie odświeżenie z błędem 502 — dawniej czekał dobę, teraz „nie potwierdzono” wraca po 3 h.
  await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,offer_refresh,at}',to_jsonb((now()-interval '4 hours')::text)) WHERE id=$1",[sessionId]);
  expect(await supplierRefreshTick()).toEqual([expect.objectContaining({product_id:productId,status:'unavailable',reason:'sku_unavailable'})]);
  expect((await selected()).offer_refresh).toMatchObject({status:'unavailable',confirmed:{status:'unavailable'}});
  // Rozstrzygnięty wynik sprzed 4 h nie wraca przed dobą; „nie potwierdzono” sprzed 4 h — tak; świeży — nie.
  const at=(sql:string)=>baza().query(`UPDATE app_sessions SET result=jsonb_set(jsonb_set(result,'{selected_product,offer_refresh,at}',to_jsonb((now()-interval '4 hours')::text)),'{selected_product,offer_refresh,status}',to_jsonb($2::text)) WHERE id=$1`,[sessionId,sql]);
  await at('unavailable');expect(await supplierRefreshTick()).toEqual([]);
  ali.variants={message:'AliExpress API timeout'};ali.variantsStatus=504;ali.delivery={message:'Service Unavailable'};ali.deliveryStatus=503;
  await at('unconfirmed');expect(await supplierRefreshTick()).toEqual([expect.objectContaining({product_id:productId,status:'unconfirmed'})]);
  expect(await supplierRefreshTick()).toEqual([]);
 });

 it('potwierdzona niedostępność: bez publikacji, kampanii, płatności i zakupu u dostawcy; sklep zostaje nietknięty',async()=>{
  await refreshSupplierOffer(productId);
  expect(await offerUnavailable(productId)).toMatch(/^Oferta AliExpress niedostępna: Wybrany wariant „White \/ USB Type-C \/ China Mainland” ma 0 sztuk na AliExpress\. W zakładce AliExpress kliknij „Szukaj innej oferty”/);
  // „Opublikuj”: odmowa z powodem, budowa dalej czeka na publikację.
  await expect(approvePublish('ai',buildId,productId,'ai:authenticated-panel')).rejects.toBeInstanceOf(OfferUnavailable);
  expect(await one('SELECT status,publish_approved_at FROM store_build_runs WHERE id=$1',[buildId])).toEqual({status:'awaiting_publish',publish_approved_at:null});
  // Start kampanii: odmowa przed jakimkolwiek zapisem i wywołaniem Meta.
  await expect(startLaunchGroup({productId,requestId:randomUUID(),markets:[{marketId:'pl-PL',assetIds:[randomUUID()]}]})).rejects.toMatchObject({status:409,message:expect.stringContaining('0 sztuk')});
  expect((await one('SELECT count(*)::int AS n FROM meta_launch_groups')).n).toBe(0);
  expect(net.calls.some(c=>c.url.includes('/bff/meta/'))).toBe(false);
  // Kasa live: SKU sklepu (główny kolor) niedostępny — bez zamówienia i sesji Stripe; inny kolor tej oferty nie jest blokowany.
  const refused=await checkout({});
  expect(refused.status).toBe(409);expect(await refused.json()).toMatchObject({error:'This product is temporarily unavailable',code:'SUPPLIER_OFFER_UNAVAILABLE'});
  expect((await one('SELECT count(*)::int AS n FROM store_orders')).n).toBe(0);expect(stripe.state.created).toEqual([]);
  expect(await storeOfferUnavailable(live.storeId)).toContain('0 sztuk');
  // Niebieski zniknął z oferty (odczyt ma tylko biały) — ten kolor też jest zablokowany.
  expect(await storeOfferUnavailable(live.storeId,BLUE)).toBe('Tego wariantu nie ma już w ofercie AliExpress.');
  // Sklep testowy (zakup próbny w odbiorze) nie jest blokowany kasą — blokada jest na publikacji.
  const sandbox=await seedStore({payment_mode:'test',autonomous_build_id:buildId,autonomous_offer:{unit_amount:9999,currency:'pln',test_price_id:'price_test_fixture',cogs_amount:4640}});
  expect(await storeOfferUnavailable(sandbox.storeId)).toContain('0 sztuk');
  // Zamówienie opłacone wcześniej: realizacja nie kupuje u dostawcy, czeka na decyzję człowieka.
  const p=await seedPayment(live);
  await baza().query('UPDATE store_orders SET financial_hold=false WHERE id=$1',[p.order]);
  await baza().query('UPDATE store_financial_state SET checked_at=now(),last_error=NULL WHERE payment_id=$1',[p.id]);
  await baza().query("INSERT INTO store_fulfillment_jobs(store_order_id,status) VALUES($1,'pending')",[p.order]);
  expect(await orderOfferUnavailable(p.order)).toContain('0 sztuk');
  expect(await processFulfillmentOutbox()).toMatchObject({claimed:1});
  expect(net.calls.some(c=>c.url===`${BFF}/bff/aliexpress/orders`)).toBe(false);
  expect(await one('SELECT j.status,o.status AS order_status,o.last_error FROM store_fulfillment_jobs j JOIN store_orders o ON o.id=j.store_order_id WHERE o.id=$1',[p.order]))
   .toMatchObject({status:'manual_action',order_status:'fulfillment_blocked',last_error:expect.stringContaining('Zamówienie nie poszło do AliExpress')});
  // Nic nie zostało usunięte ani przestawione.
  expect(await one('SELECT status,payment_mode,autonomous_build_id FROM stores WHERE id=$1',[live.storeId])).toEqual({status:'complete',payment_mode:'live',autonomous_build_id:buildId});
 });

 it('brak dostawy do PL przy dostępnym SKU blokuje sprzedaż w PL, nie wersję sklepu i kampanię innego kraju',async()=>{
  ali={variants:{aliExpressProductId:ID,variants:[variant(WHITE)]},ship:[],delivery:NO_ADDRESS,deliveryStatus:502};
  expect(await refreshSupplierOffer(productId)).toMatchObject({status:'unavailable',reason:'no_route'});
  expect(await offerUnavailable(productId)).toContain('nie wysyła wybranego wariantu');
  expect(await offerUnavailable(productId,'DE')).toBeNull();expect(await offerUnavailable(productId,null)).toBeNull();
  // Wersja sklepu na DE: publikacja nie jest wstrzymywana trasą do PL (decyduje wycena kraju), sklep PL — tak.
  await baza().query("UPDATE store_build_runs SET market_id='de-DE' WHERE id=$1",[buildId]);
  await expect(approvePublish('ai',buildId,productId,'ai:authenticated-panel')).resolves.toMatchObject({build:{status:'publishing'}});
  await baza().query("UPDATE store_build_runs SET market_id='pl-PL',status='awaiting_publish',publish_approved_at=NULL WHERE id=$1",[buildId]);
  await expect(approvePublish('ai',buildId,productId,'ai:authenticated-panel')).rejects.toBeInstanceOf(OfferUnavailable);
  // Kampania: wspólne warunki przechodzą (stan SKU dobry), kraj PL dostaje odmowę w swoim starcie — tu przed Stroną marki (brak w teście).
  await expect(startLaunchGroup({productId,requestId:randomUUID(),markets:[{marketId:'pl-PL',assetIds:[randomUUID()]}]})).rejects.not.toMatchObject({message:expect.stringContaining('nie wysyła')});
 });

 it('wyprzedany sam główny wariant: odmowa wskazuje inny wariant, nie inną ofertę',async()=>{
  ali.variants={aliExpressProductId:ID,variants:[variant(WHITE,{stock:0,saleable:false}),variant(BLUE,{stock:6})]};
  await refreshSupplierOffer(productId);
  expect(await offerUnavailable(productId)).toMatch(/^Główny wariant AliExpress niedostępny: .*0 sztuk.*Inne warianty tej oferty mają towar \(1\) — wybierz inny główny wariant/);
 });

 it('chwilowa awaria po „niedostępna” nie odblokowuje; powrót stanu na AliExpress odblokowuje, a wyprzedany kolor zostaje zablokowany',async()=>{
  await refreshSupplierOffer(productId);
  // Wszystko chwilowo leży (504/502/503, bez jawnej odmowy dostawy).
  ali={variants:{message:'AliExpress API timeout'},variantsStatus:504,ship:NOT_REACHABLE,shipStatus:502,delivery:{message:'Service Unavailable'},deliveryStatus:503};
  expect(await refreshSupplierOffer(productId)).toMatchObject({status:'unconfirmed'});
  expect((await selected()).offer_refresh).toMatchObject({status:'unconfirmed',confirmed:{status:'unavailable',reason:'sku_unavailable'}});
  expect(await offerUnavailable(productId)).toContain('0 sztuk');
  expect((await checkout({})).status).toBe(409);
  // Sprzedawca uzupełnił biały, niebieski wyprzedany; wysyłka i termin do PL wracają.
  ali={variants:{aliExpressProductId:ID,variants:[variant(WHITE,{stock:7,offerSalePrice:10.5}),variant(BLUE,{stock:0,saleable:false})]},
   ship:[{serviceName:'CAINIAO_FULFILLMENT_STD',freightAmount:0.99,freightCurrency:'USD',estimatedDeliveryTime:'90',errorCode:'0'}],
   delivery:[{code:'CAINIAO_FULFILLMENT_STD',minDeliveryDays:8,maxDeliveryDays:13,shippingFeeCent:'0.99',shippingFeeCurrency:'USD',freeShipping:false,shipFromCountry:'CN'}]};
  expect(await refreshSupplierOffer(productId)).toMatchObject({status:'available',refreshed:true,meets_rule:true});
  const sp=await selected();
  expect(sp).toMatchObject({price:10.5,shipping_service:'CAINIAO_FULFILLMENT_STD',assets:SEALER.assets,details:SEALER.details,
   offer_refresh:{status:'available',delivery:'8-13day',delivery_days:{min_days:8,max_days:13},meets_rule:true,confirmed:{status:'available'}}});
  expect(offerState(sp)).toMatchObject({status:'available',blocked:false,delivery:{min_days:8,max_days:13}});
  expect(await offerUnavailable(productId)).toBeNull();
  expect(await storeOfferUnavailable(live.storeId)).toBeNull();
  expect(await storeOfferUnavailable(live.storeId,BLUE)).toBe('Ten wariant ma 0 sztuk na AliExpress.');
  // Kolor wybiera sklep (store-runtime → createCheckout z wariantem).
  const blue=await createCheckout({storeId:live.storeId,idempotencyKey:`checkout-${randomUUID()}`,variant:{sku_id:BLUE,name:'Blue',label:'Kolor'},correlation:'test'} as any);
  const white=await createCheckout({storeId:live.storeId,idempotencyKey:`checkout-${randomUUID()}`,variant:{sku_id:WHITE,name:'White',label:'Kolor'},correlation:'test'} as any);
  expect(white.status).toBe(201);
  expect(blue).toMatchObject({status:409,body:{code:'SUPPLIER_OFFER_UNAVAILABLE'}});
  const p=await seedPayment(live);
  expect(await orderOfferUnavailable(p.order,8)).toBe('Ten wariant ma 0 sztuk na AliExpress.');
  expect(await orderOfferUnavailable(p.order,7)).toBeNull();
 });
});
