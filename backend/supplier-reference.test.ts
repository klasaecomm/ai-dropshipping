import {beforeEach,expect,it,vi} from 'vitest';
const db=vi.hoisted(()=>({query:vi.fn()}));
vi.mock('./db',()=>({baza:()=>db}));
vi.mock('./store-pricing',async orig=>({...await orig() as any,nbpRates:async()=>({effective_date:'2026-10-28',rates:{PLN:1,USD:4,CNY:0.55}})}));
import {validateResult} from './workflow';
import {previousSupplierReference} from './supplier-reference';
import {SOURCE_COMPARISON_VERSION} from './media-tools';
import {ocenPorazke,ponawialna} from './auto-recovery';
const prior={id:'old-image',kind:'source',mime_type:'image/jpeg',source_url:'https://ae01.alicdn.com/old.jpg',metadata:{supplier_product_ids:['old-product']}};
const candidate={id:'new-image',kind:'source',mime_type:'image/jpeg',source_url:'https://ae01.alicdn.com/new.jpg',metadata:{supplier_product_ids:['1005000000500090'],depicted_sku_ids:['12000000000500080']}};
const session={id:'s1',stage:'supplier',product_id:'p1',status:'partial',input:{product:{name:'Poduszka',landing_page:'https://gryczka.example/'},options:{},previous:{supplier:{selected_product:{ready:true,selected_image_asset_id:prior.id,product_id:'old-product'}}}}};
const result=()=>({summary:'Tańsza oferta poduszki',sources:[],warnings:[],suppliers:[{url:'https://www.aliexpress.com/item/1005000000500090.html',product_id:'1005000000500090',sku_id:'12000000000500080',exact_match:false,same_use_case:false}],selected_product:null});
let calls:any[];
beforeEach(()=>{
 calls=[
 {tool:'aliexpress_product_details',arguments:{product_id:'1005000000500090'},result:{data:{productId:'1005000000500090',title:'Poduszka gryczana',ordersCount:100,averageRating:4.7,reviewCount:10,variants:[{skuId:'12000000000500080',offerSalePrice:22.50,currency:'USD',imageUrl:candidate.source_url}]}}},
 {tool:'aliexpress_shipping',arguments:{product_id:'1005000000500090',sku_id:'12000000000500080'},result:{data:[{serviceName:'CAINIAO_STANDARD',freightAmount:3.00,freightCurrency:'USD',estimatedDeliveryTime:'9-16day'},{serviceName:'CAINIAO_PREMIUM',freightAmount:50.00,freightCurrency:'USD',estimatedDeliveryTime:'8-12day'}]}},
 {tool:'compare_source_media',arguments:{asset_ids:[prior.id,candidate.id]},result:{review_version:SOURCE_COMPARISON_VERSION,observed:[{asset_id:prior.id},{asset_id:candidate.id}],result:{product_match:true,same_use_case:true}}}
 ].map(c=>({session_id:session.id,...c}));// odczyty tej sesji (stan i dostawa liczą się tylko z bieżącego szukania)
 db.query.mockReset();db.query.mockImplementation(async(sql:string)=>sql.includes('SELECT c.*')?{rows:calls}:sql.startsWith('SELECT * FROM app_assets')?{rows:[prior,candidate]}:{rows:[]});
});
it('odzyskuje ofertę porównaną z poprzednio wybraną poduszką AliExpress, bez zmiany dostawcy lub nowego agenta',async()=>{
 const out=await validateResult(session,result(),true);
 expect(out.status).toBe('partial');expect(out.result.selected_product).toBeNull();expect(out.result.recommended_supplier_url).toBeNull();
 // Porównanie zdjęcia tego SKU z poprzednio wybraną poduszką dało product_match=true — to ten sam produkt.
 // Główna dostawa propozycji to rozsądna Standard (12,00 zł, 9–16 dni), nie Premium za 200 zł tylko dlatego, że najszybsza.
 expect(out.result.proposals).toMatchObject([{kind:'exact',product_id:'1005000000500090',sku_id:'12000000000500080',price_pln:90.00,total_pln:102.00,delivery:{cost_pln:12.00,time:'9-16day'},delivery_options:[{cost_pln:12.00,time:'9-16day',total_pln:102.00,fastest:false,recommended:true},{cost_pln:200.00,time:'8-12day',total_pln:290.00,fastest:true,recommended:false}]}]);
 expect(out.result.missing_requirements).toEqual(['Sprawdzone oferty czekają na Twój wybór.']);
 expect(db.query.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);
});
it('nie uznaje dowolnego zdjęcia kandydata za wzorzec produktu i nie akceptuje nieukończonego starego wyboru',async()=>{
 expect(previousSupplierReference(session,[candidate])).toBeNull();
 const unfinished=structuredClone(session);unfinished.input.previous.supplier.selected_product.ready=false;
 expect(previousSupplierReference(unfinished,[prior,candidate])).toBeNull();
 const out=await validateResult(unfinished,result(),true);
 expect(out.result.proposals).toEqual([]);expect(out.result.selected_product).toBeNull();
});
it('nie ponawia płatnego wyszukiwania po pokazaniu ofert do wyboru',()=>{
 const out=ocenPorazke({...session,auto_retries:0,reserved_usd:0,budget_usd:12,result:{missing_requirements:['Sprawdzone oferty czekają na Twój wybór.']}},[],()=>false);
 expect(out?.klasa).toBe('permanent');expect(ponawialna(out)).toBe(false);
});
