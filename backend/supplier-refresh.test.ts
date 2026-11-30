import {beforeEach,describe,expect,it,vi} from 'vitest';
const db=vi.hoisted(()=>({query:vi.fn()}));
const api=vi.hoisted(()=>({ali:vi.fn()}));
vi.mock('./db',()=>({baza:()=>db}));
vi.mock('./research-tools',()=>({ali:api.ali,aliShipping:(id:string,sku:string,origin:string)=>api.ali(`/products/${id}/variants/${sku}/shipping-options?countryIsoCode=PL&quantity=1&shipFromCountryIsoCode=${origin}`)}));
vi.mock('./store-pricing',()=>({nbpRates:async()=>({effective_date:'2026-10-28',rates:{PLN:1,USD:3.7,CNY:0.52}})}));
import {chooseShipping,refreshSupplierOffer} from './supplier-refresh';
const SLOW={serviceName:'AE_CN_SUPER_ECONOMY_G',freightAmount:0,freightCurrency:'CNY',estimatedDeliveryTime:'55-70day'};
const ECO={serviceName:'CAINIAO_ECONOMY',freightAmount:4,freightCurrency:'PLN',estimatedDeliveryTime:'6-9day'};
const STD={serviceName:'CAINIAO_STANDARD',freightAmount:32.05,freightCurrency:'CNY',estimatedDeliveryTime:'8-18day'};
it('wybór wysyłki: rozsądna — nigdy darmowa 55–70 dni',()=>{
 expect(chooseShipping([SLOW,ECO,STD])).toMatchObject({chosen:ECO,meets_rule:true});
 expect(chooseShipping([SLOW,STD])).toMatchObject({chosen:STD,meets_rule:false});
 expect(chooseShipping([{...SLOW,errorCode:'1'}]).chosen).toBeNull();
});
// Wybrany SKU w liście wariantów bez nowej ceny: odświeżenie zostawia cenę, sprawdza tylko stan i wysyłkę.
const SKU={skuId:'12000000000500120',stock:12,saleable:true};
let selected:any,updates:any[],blocked:any[];
beforeEach(()=>{
 selected={ready:true,product_id:'1005000000500070',sku_id:'12000000000500120',price:1.5,currency:'USD',shipping_cost:0,shipping_currency:'CNY',shipping_service:SLOW.serviceName,details:{title:'Rękawica'},red_flags:['Dostawa do Polski według AliExpress: 55-70day — stara']};
 updates=[];blocked=[{id:'b1',error:'Dostawa AliExpress do kraju PL trwa do 70 dni, a zasada sklepu to „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”.'},{id:'b2',error:'Inny błąd'}];
 db.query.mockReset();api.ali.mockReset();
 db.query.mockImplementation(async(sql:string,args:any[]=[])=>{
  if(sql.includes("FROM app_sessions WHERE product_id=$1 AND stage='supplier'"))return {rows:[{id:'s1',result:{selected_product:selected}}]};
  if(sql.includes('FROM app_calls'))return {rows:[{c:'CN'}]};
  if(sql.startsWith('UPDATE app_sessions')){updates.push(JSON.parse(args[1]));return {rowCount:1};}
  if(sql.includes('FROM store_build_runs'))return {rows:blocked};
  if(sql.startsWith('UPDATE store_build_runs')){updates.push({resume:args[0]});return {rowCount:1};}
  return {rows:[]};
 });
 api.ali.mockImplementation(async(path:string)=>path.includes('shipping-options')?{data:{options:[SLOW,ECO,STD]}}:{data:{variants:[{skuId:'12000000000500120',offerSalePrice:1.7,currency:'USD'}]}});
});
it('odświeża cenę SKU i wysyłkę bez zmiany produktu; sklep zatrzymany tylko na terminie rusza dalej',async()=>{
 const r=await refreshSupplierOffer('p1');
 // Darmowa wolna i płatna szybsza: najszybsza zapisana, ale wybór czeka na operatorkę — sklep jeszcze nie rusza.
 expect(r).toMatchObject({refreshed:true,meets_rule:true,service:'CAINIAO_ECONOMY',shipping_choice_needed:true,resumed:0});
 expect(api.ali.mock.calls[0][0]).toBe('/products/1005000000500070/variants/12000000000500120/shipping-options?countryIsoCode=PL&quantity=1&shipFromCountryIsoCode=CN');
 expect(updates[0]).toMatchObject({product_id:selected.product_id,sku_id:selected.sku_id,details:{title:'Rękawica'},price:1.7,shipping_cost:4,shipping_currency:'PLN',shipping_service:'CAINIAO_ECONOMY',red_flags:[],shipping_choice_needed:true,offer_refresh:{meets_rule:true}});
 expect(updates.filter(u=>u.resume)).toEqual([]);
 // Bez darmowej opcji wyboru nie ma: sklep zatrzymany tylko na terminie rusza dalej.
 updates.length=0;api.ali.mockImplementation(async(path:string)=>path.includes('shipping-options')?{data:{options:[ECO,STD]}}:{data:{variants:[SKU]}});
 expect(await refreshSupplierOffer('p1')).toMatchObject({service:'CAINIAO_ECONOMY',shipping_choice_needed:false,resumed:1});
 expect(updates.filter(u=>u.resume).map(u=>u.resume)).toEqual(['b1']);
});
it('bez opcji w 14 dniach: rozsądna bez zastrzeżenia, sklep rusza dalej — termin wybranej oferty przyjmuje sam',async()=>{
 // Darmowa 55–70 dni i płatna szybsza: najpierw wybór wysyłki operatorki, sklep czeka.
 api.ali.mockImplementation(async(path:string)=>path.includes('shipping-options')?{data:[SLOW,STD]}:{data:{variants:[SKU]}});
 const r=await refreshSupplierOffer('p1');
 expect(r).toMatchObject({meets_rule:false,service:'CAINIAO_STANDARD',shipping_choice_needed:true,resumed:0});
 // Bez wyboru wysyłki termin 8–18 dni nie zatrzymuje sklepu.
 api.ali.mockImplementation(async(path:string)=>path.includes('shipping-options')?{data:[STD]}:{data:{variants:[SKU]}});
 expect(await refreshSupplierOffer('p1')).toMatchObject({meets_rule:false,service:'CAINIAO_STANDARD',shipping_choice_needed:false,resumed:1});
 expect(updates.filter(u=>u.resume).map(u=>u.resume)).toEqual(['b1']);
 // Znany termin 8–18 dni to nie zastrzeżenie (panel oznacza go przy dostawie); dawna flaga terminu znika.
 expect(updates[0].price).toBe(1.5);expect(updates[0].red_flags).toEqual([]);
});
import {applyShippingChoice,shippingChoiceNeeded} from './supplier-refresh';
it('zastrzeżeniem zostaje tylko brak terminu w dniach; inne flagi bez zmian',()=>{
 const weak='Słaby dostawca: 93 zamówień, ocena 4,6 (10 opinii).';
 const old='Dostawa do Polski według AliExpress: 12–18 dni — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. Sklep przyjmie termin tej oferty sam, bez potwierdzania — jeśli jest za długi, weź inną ofertę.';
 const sp={currency:'USD',price:1.5,shipping_all:[STD],red_flags:[old,weak]};
 expect(applyShippingChoice(sp,null).red_flags).toEqual([weak]);
 const choice={serviceName:'CAINIAO_FULFILLMENT_STD',freightAmount:0,freightCurrency:'USD',estimatedDeliveryTime:'90'};
 const flags=applyShippingChoice({...sp,shipping_all:[choice]},null).red_flags;
 expect(flags[0]).toBe(weak);expect(flags[1]).toContain('brak terminu w dniach (API: „90”)');expect(flags).toHaveLength(2);
});
it('wybór wysyłki należy do operatorki, gdy płatna jest szybsza od darmowej',()=>{
 expect(shippingChoiceNeeded([SLOW,ECO,STD])).toBe(true);
 expect(shippingChoiceNeeded([ECO,STD])).toBe(false);// brak darmowej
 expect(shippingChoiceNeeded([{...ECO,freightAmount:0},STD])).toBe(false);// darmowa jest najszybsza
 const sp={currency:'USD',price:1.5,shipping_all:[SLOW,ECO,STD],red_flags:[]};
 expect(applyShippingChoice(sp,null)).toMatchObject({shipping_service:'CAINIAO_ECONOMY',shipping_choice_needed:true,shipping_choice:null});
 const picked=applyShippingChoice(sp,{service:SLOW.serviceName,by:'operator'});
 expect(picked).toMatchObject({shipping_service:SLOW.serviceName,shipping_cost:0,shipping_choice_needed:false,shipping_choice:{service:SLOW.serviceName}});
 // Usługi wybranej przez operatorkę już nie ma: wraca rozsądna i prośba o wybór.
 expect(applyShippingChoice({...sp,shipping_all:[SLOW,STD]},{service:ECO.serviceName})).toMatchObject({shipping_service:STD.serviceName,shipping_choice:null,shipping_choice_needed:true});
});

// Lampka na ścianę: z opcji bliźniaczej aukcji była wybrana Premium za 351 CNY (8–12 dni), bo tylko ona mieściła
// się w 14 dniach. Teraz liczy się koszt w złotych z dopłatą za termin: Standard zamiast Premium, a Choice za 0,99 USD wygrywa.
const LAMP=[
 {serviceName:'CAINIAO_STANDARD_SG_AIR',freightAmount:70.00,freightCurrency:'CNY',estimatedDeliveryTime:'13-16day'},
 {serviceName:'CAINIAO_STANDARD',freightAmount:75.00,freightCurrency:'CNY',estimatedDeliveryTime:'10-15day'},
 {serviceName:'CAINIAO_STANDARD_HEAVY',freightAmount:230.00,freightCurrency:'CNY',estimatedDeliveryTime:'29-46day'},
 {serviceName:'CAINIAO_PREMIUM',freightAmount:350.00,freightCurrency:'CNY',estimatedDeliveryTime:'8-12day'}];
const CHOICE={serviceName:'CAINIAO_FULFILLMENT_STD',freightAmount:0.99,freightCurrency:'USD',estimatedDeliveryTime:'8-11day'};
it('rozsądna wysyłka zamiast Premium za 58 USD; Choice za 0,99 USD wygrywa ze Standardem za 48 CNY',()=>{
 const toPln=(v:unknown,c:unknown)=>({PLN:1,USD:3.7,CNY:0.52} as any)[String(c)]*Number(v);
 expect(chooseShipping(LAMP,toPln).chosen.serviceName).not.toBe('CAINIAO_PREMIUM');
 expect(['CAINIAO_STANDARD_SG_AIR','CAINIAO_STANDARD']).toContain(chooseShipping(LAMP,toPln).chosen.serviceName);
 expect(chooseShipping([{serviceName:'CAINIAO_STANDARD',freightAmount:48.17,freightCurrency:'CNY',estimatedDeliveryTime:'10-15day'},CHOICE],toPln).chosen).toEqual(CHOICE);
 // Premium wygrywa tylko przy małej dopłacie (tu 2 zł do opcji 16-dniowej).
 expect(chooseShipping([{...LAMP[0],freightAmount:20,freightCurrency:'PLN'},{...LAMP[3],freightAmount:22,freightCurrency:'PLN'}],toPln).chosen.serviceName).toBe('CAINIAO_PREMIUM');
});

// Dostępność wybranego SKU: odpowiedzi BFF w kształcie prawdziwych.
import {offerBlock,offerState} from '../shared/offer-availability';
import {RETRY_UNCONFIRMED_HOURS,REFRESH_AFTER_HOURS,supplierRefreshTick} from './supplier-refresh';
const NOT_REACHABLE='AliExpress HTTP 502: AliExpress shipping options request rejected: queryShippingOptionForItem return not reachable (requestId=212e000000000000000000001)';
const NO_ADDRESS='AliExpress HTTP 502: AliExpress delivery options request rejected: 505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS (requestId=2100000000000000000000001)';
const shipFail=(message:string,delivery?:string)=>Object.assign(new Error(message),delivery?{delivery_error:delivery}:{});
const respond=(o:{variants?:any;ship?:any;shipError?:Error;variantsError?:Error})=>api.ali.mockImplementation(async(path:string)=>{
 if(path.includes('shipping-options')){if(o.shipError)throw o.shipError;return {data:o.ship};}
 if(o.variantsError)throw o.variantsError;return {data:o.variants};});
const sessionUpdates=()=>db.query.mock.calls.filter(c=>String(c[0]).startsWith('UPDATE app_sessions'));
const SEALER={skuId:'12000000000500120',label:'White / USB Type-C / China Mainland',stock:11,saleable:true,offerSalePrice:10.4,currency:'USD'};
const CHOICE_90={serviceName:'CAINIAO_FULFILLMENT_STD',freightAmount:0.99,freightCurrency:'USD',estimatedDeliveryTime:'90',errorCode:'0'};
describe('dostępność wybranego SKU przy odświeżaniu',()=>{
 it('stock 0 i saleable false przy 502 wysyłki: „niedostępna”, zapis tylko wyniku — cena, zdjęcia, flagi i sklep bez zmian',async()=>{
  selected.offer_refresh={at:'2026-10-29T22:14:42.029173+00:00',error:NOT_REACHABLE,service:'CAINIAO_FULFILLMENT_STD',delivery:'90',meets_rule:false};
  selected.assets=[{id:'a1'}];
  respond({variants:{aliExpressProductId:selected.product_id,variants:[{...SEALER,stock:0,saleable:false}]},shipError:shipFail(NOT_REACHABLE,NO_ADDRESS)});
  expect(await refreshSupplierOffer('p1')).toMatchObject({refreshed:false,status:'unavailable',reason:'sku_unavailable',problem:'Wybrany wariant „White / USB Type-C / China Mainland” ma 0 sztuk na AliExpress.'});
  const [sql,args]=sessionUpdates().at(-1)!;
  expect(sql).toContain("'{selected_product,offer_refresh}'");expect(sql).toContain("result->'selected_product'->>'sku_id'=$4");
  expect(args.slice(2)).toEqual([selected.product_id,selected.sku_id]);
  const record=JSON.parse(args[1]);
  expect(record).toMatchObject({status:'unavailable',reason:'sku_unavailable',country:'PL',sku:{found:true,stock:0,saleable:false},confirmed:{status:'unavailable',reason:'sku_unavailable'}});
  // Stare „90” i błąd nie udają już terminu ani świeżych danych.
  expect(record).not.toHaveProperty('service');expect(record).not.toHaveProperty('delivery');expect(record).not.toHaveProperty('error');
  expect(record.detail).toContain('DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS');
  expect(db.query.mock.calls.some(c=>String(c[0]).includes('store_build_runs'))).toBe(false);
  expect(offerBlock({...selected,offer_refresh:record})).toContain('0 sztuk');
 });
 it('brak wysyłki do PL przy dostępnym SKU: pusta lista opcji albo 505 DELIVERY_NOT_AVAILABLE',async()=>{
  respond({variants:{variants:[SEALER]},ship:[]});
  expect(await refreshSupplierOffer('p1')).toMatchObject({status:'unavailable',reason:'no_route'});
  respond({variants:{variants:[SEALER]},shipError:shipFail(NOT_REACHABLE,NO_ADDRESS)});
  expect(await refreshSupplierOffer('p1')).toMatchObject({status:'unavailable',reason:'no_route',problem:expect.stringContaining('do Polski')});
 });
 it('stary sukces + odświeżenie 502: „nie potwierdzono”, poprzednie potwierdzenie zostaje, nic nie blokuje i sklep nie rusza',async()=>{
  selected.offer_refresh={at:'2026-10-29T10:00:00.000Z',status:'available',reason:null,country:'PL',confirmed:{status:'available',at:'2026-10-29T10:00:00.000Z',reason:null,problem:null},service:'CAINIAO_ECONOMY',delivery:'6-9day',meets_rule:true};
  respond({variants:{variants:[SEALER]},shipError:shipFail(NOT_REACHABLE)});
  expect(await refreshSupplierOffer('p1')).toMatchObject({refreshed:false,status:'unconfirmed',reason:'request_failed'});
  const record=JSON.parse(sessionUpdates().at(-1)![1][1]);
  expect(record).toMatchObject({status:'unconfirmed',confirmed:{status:'available',at:'2026-10-29T10:00:00.000Z'}});
  expect(offerState({...selected,offer_refresh:record})).toMatchObject({status:'unconfirmed',blocked:false,delivery:null});
  expect(db.query.mock.calls.some(c=>String(c[0]).includes('store_build_runs'))).toBe(false);
  // Awaria odczytu wariantów też nie jest „wyprzedane”.
  respond({variantsError:new Error('AliExpress HTTP 504: brak odpowiedzi'),ship:{options:[ECO]}});
  expect(await refreshSupplierOffer('p1')).toMatchObject({status:'unconfirmed',reason:'request_failed'});
 });
 it('niespójność ID/SKU: SKU zniknął z oferty = niedostępny; warianty innej oferty = nie potwierdzono',async()=>{
  respond({variants:{aliExpressProductId:selected.product_id,variants:[{...SEALER,skuId:'12000000000500140'}]},ship:{options:[ECO]}});
  expect(await refreshSupplierOffer('p1')).toMatchObject({status:'unavailable',reason:'sku_missing'});
  respond({variants:{aliExpressProductId:'1005000000500060',variants:[SEALER]},ship:{options:[ECO]}});
  expect(await refreshSupplierOffer('p1')).toMatchObject({status:'unconfirmed',reason:'id_mismatch'});
 });
 it('sprawne SKU z nieznanym terminem („90”): dostępna, zasada niepotwierdzona, termin bez dni; lista wariantów zapisana',async()=>{
  respond({variants:{variants:[SEALER,{...SEALER,skuId:'12000000000500130',stock:0,saleable:false}]},ship:[CHOICE_90]});
  expect(await refreshSupplierOffer('p1')).toMatchObject({refreshed:true,status:'available',meets_rule:false,service:'CAINIAO_FULFILLMENT_STD'});
  const next=JSON.parse(sessionUpdates().at(-1)![1][1]);
  expect(next).toMatchObject({price:10.4,offer_refresh:{status:'available',reason:null,delivery:'90',delivery_days:{min_days:null,max_days:null},meets_rule:false,sku:{found:true,stock:11},
   variants:[{sku_id:'12000000000500120',stock:11,saleable:true},{sku_id:'12000000000500130',stock:0,saleable:false}]}});
  expect(next.offer_refresh.confirmed).toEqual({status:'available',at:next.offer_refresh.at,reason:null,problem:null});
  expect(offerState(next)).toMatchObject({status:'available',blocked:false,delivery:null});
 });
 it('worker: po nierozstrzygniętym sprawdzeniu ponowienie po 3 h (nie co minutę), inaczej raz na dobę; nieoczekiwany błąd = „nie potwierdzono”',async()=>{
  db.query.mockImplementation(async(sql:string)=>{
   if(sql.includes('GROUP BY s.product_id'))return {rows:[{product_id:'p1'}]};
   if(sql.includes("FROM app_sessions WHERE product_id=$1 AND stage='supplier'"))throw new Error('connection reset');
   return {rows:[],rowCount:1};
  });
  expect(await supplierRefreshTick()).toEqual([{product_id:'p1',error:'connection reset'}]);
  const [pick,pickArgs]=db.query.mock.calls[0];
  expect(pick).toContain("THEN $3::int ELSE $1::int END");expect(pickArgs).toEqual([REFRESH_AFTER_HOURS,5,RETRY_UNCONFIRMED_HOURS]);
  expect(RETRY_UNCONFIRMED_HOURS).toBe(3);
  const [save,saveArgs]=sessionUpdates().at(-1)!;
  expect(save).toContain("'status','unconfirmed'");expect(save).toContain("jsonb_build_object('confirmed'");expect(saveArgs).toEqual(['p1','connection reset']);
 });
});
