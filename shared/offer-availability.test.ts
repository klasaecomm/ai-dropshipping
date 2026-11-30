import {describe,expect,it} from 'vitest';
import {VARIANT_CAP,aliExpressItemUrl,checkOffer,deliveryText,lowStock,offerBlock,offerRefreshRecord,offerState,otherVariantsInStock,searchAgainReason,skuBlock,variantStocks} from './offer-availability';

// Przykładowe odpowiedzi BFF (oferta 1005090000000003 / SKU 12000100000000011, Kamyk Store).
const ID='1005090000000003',SKU='12000100000000011';
const NOT_REACHABLE='AliExpress HTTP 502: AliExpress shipping options request rejected: queryShippingOptionForItem return not reachable (requestId=212e000000000000000000001)';
const NO_ADDRESS='AliExpress HTTP 502: AliExpress delivery options request rejected: 505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS (requestId=2100000000000000000000001)';
const variants=(...v:any[])=>({ok:true as const,data:{aliExpressProductId:ID,variants:v}});
const white=(o:any={})=>({skuId:SKU,label:'White / USB Type-C / China Mainland',stock:11,saleable:true,offerSalePrice:10.4,currency:'USD',...o});
const AT='2026-10-30T16:14:00.000Z';

describe('checkOffer — co rozstrzyga dostępność wybranego SKU',()=>{
 it('sprawne SKU z opcją dostawy do PL: dostępna',()=>{
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:true,usable:1}})).toMatchObject({status:'available',reason:null,problem:null,detail:null,sku:{found:true,stock:11,saleable:true}});
 });
 it('stock 0 / saleable false: niedostępna, choć wysyłka zwraca tylko 502 „not reachable” (zgrzewarka)',()=>{
  const c=checkOffer({product_id:ID,sku_id:SKU,variants:variants(white({stock:0,saleable:false})),shipping:{ok:false,error:NOT_REACHABLE,delivery_error:NO_ADDRESS}});
  expect(c).toMatchObject({status:'unavailable',reason:'sku_unavailable',sku:{stock:0,saleable:false}});
  expect(c.problem).toBe('Wybrany wariant „White / USB Type-C / China Mainland” ma 0 sztuk na AliExpress.');
  expect(c.detail).toContain('stan 0 szt., saleable false');expect(c.detail).toContain('not reachable');expect(c.detail).toContain('DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS');
  // saleable=false przy dodatnim stanie też nie jest do kupienia.
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white({stock:4,saleable:false})),shipping:{ok:true,usable:1}})).toMatchObject({status:'unavailable',reason:'sku_unavailable'});
 });
 it('brak wysyłki do PL: pusta lista opcji albo jawne DELIVERY_NOT_AVAILABLE przy dostępnym SKU',()=>{
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:true,usable:0}})).toMatchObject({status:'unavailable',reason:'no_route',problem:'AliExpress nie wysyła wybranego wariantu „White / USB Type-C / China Mainland” do Polski.'});
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:false,error:NOT_REACHABLE,delivery_error:NO_ADDRESS}})).toMatchObject({status:'unavailable',reason:'no_route'});
  expect(checkOffer({product_id:ID,sku_id:SKU,country:'DE',variants:variants(white()),shipping:{ok:true,usable:0}}).problem).toContain('do kraju DE');
 });
 it('sam 502 albo timeout to „nie potwierdzono”, nigdy „wyprzedane”',()=>{
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:false,error:NOT_REACHABLE}})).toMatchObject({status:'unconfirmed',reason:'request_failed',problem:'AliExpress nie odpowiedział przy sprawdzaniu oferty.'});
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:{ok:false,error:'AliExpress HTTP 504: timeout'},shipping:{ok:true,usable:1}})).toMatchObject({status:'unconfirmed',reason:'request_failed'});
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:{ok:false,error:'AbortError'},shipping:{ok:false,error:'AliExpress HTTP 503: brak odpowiedzi'}})).toMatchObject({status:'unconfirmed'});
  // Pusta lista wariantów nie mówi nic o SKU.
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(),shipping:{ok:true,usable:1}})).toMatchObject({status:'unconfirmed',reason:'sku_unknown'});
 });
 it('niespójność ID/SKU: SKU spoza listy wariantów oferty = niedostępny; odpowiedź dla innej oferty = nie potwierdzono',()=>{
  expect(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white({skuId:'12000100000000010',label:'Blue'})),shipping:{ok:false,error:NOT_REACHABLE}})).toMatchObject({status:'unavailable',reason:'sku_missing',problem:'Wybranego wariantu nie ma już w tej ofercie AliExpress.'});
  const other=checkOffer({product_id:ID,sku_id:SKU,variants:{ok:true,data:{aliExpressProductId:'1005090000000004',variants:[white()]}},shipping:{ok:true,usable:1}});
  expect(other).toMatchObject({status:'unconfirmed',reason:'id_mismatch',sku:null});expect(other.detail).toContain('1005090000000004');
 });
});

describe('offerState / offerBlock — co widzi panel i co blokuje sprzedaż',()=>{
 const sp=(offer_refresh:any,extra:any={})=>({ready:true,product_id:ID,sku_id:SKU,price:9.64,currency:'USD',...extra,...(offer_refresh===undefined?{}:{offer_refresh})});
 it('zapisane „90” z dawnego błędu odświeżenia (stan zgrzewarki przed poprawką): nie potwierdzono, bez blokady i bez terminu',()=>{
  const legacy={at:'2026-10-29T22:14:42.029173+00:00',error:NOT_REACHABLE,service:'CAINIAO_FULFILLMENT_STD',delivery:'90',meets_rule:false};
  expect(offerState(sp(legacy))).toMatchObject({status:'unconfirmed',blocked:false,confirmed:null,delivery:null,detail:NOT_REACHABLE});
  expect(offerBlock(sp(legacy))).toBeNull();
  // Dawny udany zapis to dostępna oferta z datą sprawdzenia.
  expect(offerState(sp({at:AT,service:'CAINIAO_STANDARD',delivery:'8-13day',meets_rule:true}))).toMatchObject({status:'available',blocked:false,delivery:{min_days:8,max_days:13},confirmed:{status:'available',at:AT}});
 });
 it('rozstrzygający wynik przechodzi przez nieudane próby: chwilowy błąd nie odblokowuje i nie blokuje',()=>{
  const unavailable=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white({stock:0,saleable:false})),shipping:{ok:false,error:NOT_REACHABLE,delivery_error:NO_ADDRESS}}),AT,null);
  expect(offerBlock(sp(unavailable))).toContain('0 sztuk');
  const later=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:{ok:false,error:'AliExpress HTTP 504'},shipping:{ok:false,error:NOT_REACHABLE}}),'2026-10-30T19:14:00.000Z',unavailable);
  expect(later).toMatchObject({status:'unconfirmed',confirmed:{status:'unavailable',at:AT,reason:'sku_unavailable'},variants:unavailable.variants,variants_at:AT});
  expect(offerState(sp(later))).toMatchObject({status:'unconfirmed',blocked:true});expect(offerBlock(sp(later))).toContain('0 sztuk');
  const available=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:true,usable:1}}),AT,null,'PL',{delivery:'90',delivery_days:{min_days:null,max_days:null}});
  const flaky=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:false,error:NOT_REACHABLE}}),'2026-10-30T19:14:00.000Z',available);
  expect(offerState(sp(flaky))).toMatchObject({status:'unconfirmed',blocked:false,confirmed:{status:'available',at:AT}});expect(offerBlock(sp(flaky))).toBeNull();
  // Nieznany termin („90”): dostępna, ale bez terminu w dniach.
  expect(offerState(sp(available))).toMatchObject({status:'available',delivery:null});
 });
 it('brak trasy dotyczy kraju sprawdzenia (PL); wyprzedany SKU — każdego kraju; bez odświeżenia liczy się stan z dnia wyboru',()=>{
  const noRoute=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white()),shipping:{ok:true,usable:0}}),AT,null);
  expect(offerBlock(sp(noRoute),'PL')).toContain('do Polski');expect(offerBlock(sp(noRoute),'DE')).toBeNull();
  // Wiele krajów naraz (wspólne warunki kampanii): brak trasy do PL nie zatrzymuje pozostałych krajów, wyprzedany SKU — tak.
  expect(offerBlock(sp(noRoute),null)).toBeNull();
  const soldOut=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white({stock:0})),shipping:{ok:true,usable:1}}),AT,null);
  expect(offerBlock(sp(soldOut),'DE')).toContain('0 sztuk');
  expect(offerBlock(sp(soldOut),null)).toContain('0 sztuk');
  expect(offerState(sp(undefined,{checked_at:AT,variant:white(),shipping_service:'S',shipping_options:[{serviceName:'S',estimatedDeliveryTime:'7-12day'}]}))).toMatchObject({status:'available',blocked:false,at:AT,delivery:{min_days:7,max_days:12}});
  expect(offerState(sp(undefined,{checked_at:AT,variant:white({stock:0})}))).toMatchObject({status:'unavailable',blocked:true});
  expect(offerState(null)).toBeNull();
 });
 it('kolory sklepu: inny SKU tej samej oferty według ostatniej listy wariantów',()=>{
  const record=offerRefreshRecord(checkOffer({product_id:ID,sku_id:SKU,variants:variants(white(),{skuId:'12000100000000010',label:'Blue',stock:0,saleable:false}),shipping:{ok:true,usable:1}}),AT,null);
  const s=sp(record);
  expect(skuBlock(s,SKU)).toBeNull();expect(skuBlock(s,null)).toBeNull();
  expect(skuBlock(s,'12000100000000010')).toBe('Ten wariant ma 0 sztuk na AliExpress.');
  expect(skuBlock(s,'12000000000000000')).toBe('Tego wariantu nie ma już w ofercie AliExpress.');
  expect(skuBlock(sp({at:AT,service:'S'}),'12000100000000010')).toBeNull();// bez listy wariantów nie zgadujemy
  // Oferta z bardzo długą listą wariantów: zapisujemy VARIANT_CAP pozycji, więc brak koloru na liście niczego nie dowodzi.
  const many=Array.from({length:VARIANT_CAP+20},(_,i)=>({skuId:String(12000000000000000+i),stock:5,saleable:true}));
  const big=offerRefreshRecord(checkOffer({product_id:ID,sku_id:'12000000000000000',variants:variants(...many),shipping:{ok:true,usable:1}}),AT,null);
  expect(big.variants).toHaveLength(VARIANT_CAP);expect(skuBlock(sp({...big}),String(12000000000000000+VARIANT_CAP+5))).toBeNull();
 });
});

it('link do oferty prowadzi do wybranego SKU; termin bez dni to brak terminu',()=>{
 const url=aliExpressItemUrl(ID,SKU)!;
 expect(url.startsWith(`https://www.aliexpress.com/item/${ID}.html?pdp_ext_f=`)).toBe(true);
 expect(JSON.parse(new URL(url).searchParams.get('pdp_ext_f')!)).toEqual({sku_id:SKU});
 expect(aliExpressItemUrl(ID)).toBe(`https://www.aliexpress.com/item/${ID}.html`);
 expect(aliExpressItemUrl('javascript:alert(1)',SKU)).toBeNull();expect(aliExpressItemUrl(ID,'1;x')).toBe(`https://www.aliexpress.com/item/${ID}.html`);
 expect(deliveryText('90')).toBeNull();expect(deliveryText('8-13day')).toBe('8–13 dni');expect(deliveryText('12day')).toBe('12 dni');
 expect(deliveryText({min_days:7,max_days:12})).toBe('7–12 dni');expect(deliveryText({min_days:null,max_days:null})).toBeNull();
});

describe('otherVariantsInStock — wyprzedany sam główny wariant',()=>{
 const refresh=(o:any={})=>({at:AT,status:'unavailable',reason:'sku_unavailable',variants:[{sku_id:'1',stock:0,saleable:false},{sku_id:'2',stock:39,saleable:true},{sku_id:'3',stock:0,saleable:false},{sku_id:'4',stock:null,saleable:null}],...o});
 it('liczy inne warianty z towarem, bez głównego i wyprzedanych',()=>{
  expect(otherVariantsInStock({sku_id:'1',offer_refresh:refresh()})).toBe(2);
  expect(offerBlock({sku_id:'1',offer_refresh:refresh({problem:'0 sztuk.'})})).toBe('0 sztuk.');
 });
 it('brak dostawy dotyczy całej oferty, a dostępna oferta nie ma czego zastępować',()=>{
  expect(otherVariantsInStock({sku_id:'1',offer_refresh:refresh({reason:'no_route'})})).toBe(0);
  expect(otherVariantsInStock({sku_id:'1',offer_refresh:refresh({status:'available',reason:null})})).toBe(0);
 });
 it('chwilowy błąd odczytu nie gubi rozstrzygniętego stanu; lista produktów niesie gotową liczbę',()=>{
  expect(otherVariantsInStock({sku_id:'1',offer_refresh:refresh({status:'unconfirmed',reason:'request_failed',confirmed:{status:'unavailable',at:AT,reason:'sku_unavailable',problem:null}})})).toBe(2);
  expect(otherVariantsInStock({offer_refresh:{status:'unavailable',reason:'sku_unavailable',others_in_stock:6}})).toBe(6);
 });
 it('nazwy ze szczegółów i listy oferty; bez odczytu pusta lista',()=>{
  expect(variantStocks({details:{variants:[{skuId:'2',label:'black'}]},variants:[{skuId:'1',label:'gray'}],offer_refresh:refresh()}).map(v=>[v.label,v.available])).toEqual([['gray',false],['black',true],[null,false],[null,true]]);
  expect(variantStocks({variants:[{skuId:'1',label:'gray'}]})).toEqual([]);
 });
});

// Niski, ale prawdziwy stan magazynu nie uruchamia nowego szukania; agent dostaje powód nowego szukania.
describe('szukanie od nowa: mało sztuk i powód dla agenta',()=>{
 const refreshed=(sku:any,extra:any={})=>({offer_refresh:{at:AT,status:'available',reason:null,country:'PL',problem:null,detail:null,sku,confirmed:{status:'available',at:AT,reason:null,problem:null},...extra}});
 it('mało sztuk tylko przy dostępnym wariancie z 1–9 sztukami',()=>{
  expect(lowStock(refreshed({found:true,stock:3,saleable:true,label:'gray'}))).toBe(3);
  expect(lowStock(refreshed({found:true,stock:10,saleable:true,label:'gray'}))).toBeNull();
  expect(lowStock(refreshed({found:true,stock:null,saleable:true,label:'gray'}))).toBeNull();
  // Bez odświeżenia: stan z dnia wyboru dostawcy.
  expect(lowStock({variant:{label:'gray',stock:2,saleable:true},checked_at:AT})).toBe(2);
  expect(lowStock({variant:{label:'gray',stock:0,saleable:false},checked_at:AT})).toBeNull();
 });
 it('powód: wyprzedany wariant, mało sztuk albo zwykłe porównanie ofert',()=>{
  const problem='Wybrany wariant „light gray 30x10cm” ma 0 sztuk na AliExpress.';
  expect(searchAgainReason({offer_refresh:{at:AT,status:'unavailable',reason:'sku_unavailable',country:'PL',problem,detail:null,sku:{found:true,stock:0,saleable:false,label:'light gray 30x10cm'},confirmed:{status:'unavailable',at:AT,reason:'sku_unavailable',problem}}}))
   .toBe(`${problem} Znajdź ten produkt na innej aukcji z towarem.`);
  expect(searchAgainReason(refreshed({found:true,stock:3,saleable:true,label:'gray'}))).toBe('Wybrany wariant ma tylko 3 szt. na AliExpress (mniej niż 10) — za mało do sprzedaży. Znajdź ten produkt na aukcji z większym stanem.');
  expect(searchAgainReason(refreshed({found:true,stock:80,saleable:true,label:'gray'}))).toMatch(/^Operatorka chce sprawdzić, czy jest lepsza oferta tego produktu: najpierw stan/);
 });
});

// Aukcja zniknęła z AliExpress: warianty [], dane oferty bez tytułu, sklepu i zdjęć, wysyłka „findItemOffer error”,
// terminy „DELIVERY_INFO_EMPTY”. To nie „nie potwierdzono” z ostatnim stanem „dostępna” — martwa oferta nie może wyglądać jak żywa.
describe('checkOffer — usunięta aukcja',()=>{
 const GONE='1005090000000007',GSKU='12000100000000015';
 const empty={ok:true as const,data:{aliExpressProductId:GONE,variants:[]}};
 const ship={ok:false as const,error:'AliExpress HTTP 502: calculateFreight error … itemOfferService.findItemOffer error',delivery_error:'AliExpress HTTP 502: 501 - DELIVERY_INFO_EMPTY'};
 const deadDetails={ok:true as const,data:{store:null,title:null,variants:[],imageUrls:[],productId:GONE,videoUrls:[],properties:[]}};
 it('pusta lista wariantów i puste dane tej oferty: niedostępna (offer_gone), blokuje każdy kraj',()=>{
  const c=checkOffer({product_id:GONE,sku_id:GSKU,variants:empty,details:deadDetails,shipping:ship});
  expect(c).toMatchObject({status:'unavailable',reason:'offer_gone'});
  expect(c.problem).toContain('zniknęła z AliExpress');
  const sp={product_id:GONE,sku_id:GSKU,offer_refresh:offerRefreshRecord(c,AT,null)};
  expect(offerBlock(sp,'DE')).toContain('zniknęła z AliExpress');
  expect(searchAgainReason(sp)).toContain('Znajdź ten produkt na innej aukcji');
 });
 it('pusta lista wariantów bez danych oferty albo z tytułem: dalej „nie potwierdzono” (chwilowa niepełna odpowiedź)',()=>{
  expect(checkOffer({product_id:GONE,sku_id:GSKU,variants:empty,shipping:ship}).status).toBe('unconfirmed');
  expect(checkOffer({product_id:GONE,sku_id:GSKU,variants:empty,details:{ok:true,data:{...deadDetails.data,title:'Christmas robe'}},shipping:ship}).status).toBe('unconfirmed');
  expect(checkOffer({product_id:GONE,sku_id:GSKU,variants:empty,details:{ok:false,error:'HTTP 502'},shipping:ship}).status).toBe('unconfirmed');
  expect(checkOffer({product_id:GONE,sku_id:GSKU,variants:empty,details:{ok:true,data:{...deadDetails.data,productId:'1'}},shipping:ship}).status).toBe('unconfirmed');
 });
});
