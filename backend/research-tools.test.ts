import {afterEach,describe,it,expect,vi} from 'vitest';
import {gethookd,canonicalBrandSearchArgs,summarizeSearchMeta,researchToolDefinitions,executeResearchTool,mergeImageOffers,mergeDeliveryOptions,aliShipping} from './research-tools';
const session={id:'00000000-0000-4000-8000-000000000001',input:{product:{brand_id:9000113,ad_id:900000105}}};
const envelope=(data:any[],meta:any={})=>Response.json({result:{content:[{type:'text',text:JSON.stringify({data,meta,used_credits:.1,remaining_credits:5})}]}});
describe('brand ad candidate discovery',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('allows missing query for a known brand and removes provider four-ad cap on the wire',async()=>{
  process.env.GETHOOKD_AI_TOKEN='test-only';let sent:any;
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{sent=JSON.parse(init.body);return envelope(Array.from({length:10},(_,i)=>({id:i+1})),{ads_per_brand_limit:0,total:10});}));
  const result=await gethookd('search_brand_ads',{limit:30,page:1},session);
  expect(sent.params.name).toBe('search_ads');expect(sent.params.arguments).toMatchObject({brand_id:9000113,ads_per_brand_limit:0,collapse_variants:false,limit:30,page:1,personalize:false});
  expect(sent.params.arguments).not.toHaveProperty('query');expect(result.data).toHaveLength(10);
  const definition=researchToolDefinitions.find(t=>t.name==='search_brand_ads')!;expect(definition.parameters?.required??[]).not.toContain('query');
 });
 it('agent arguments cannot replace stored brand, enlarge batch or restore hidden collapse',async()=>{
  process.env.GETHOOKD_AI_TOKEN='test-only';let sent:any;
  vi.stubGlobal('fetch',vi.fn(async(_url:any,init:any)=>{sent=JSON.parse(init.body);return envelope([]);}));
  await gethookd('search_brand_ads',{query:' jar opener ',ads_per_brand_limit:4,collapse_variants:true,limit:300,page:99},session);
  expect(sent.params.arguments).toMatchObject({brand_id:9000113,query:'jar opener',ads_per_brand_limit:0,collapse_variants:false,limit:30,page:4});
  // Inna marka tylko z listy dodatkowych marek zlecenia; spoza listy — jawna odmowa bez zapytania.
  sent=null;
  await expect(gethookd('search_brand_ads',{brand_id:999,limit:30},session)).rejects.toThrow('nie jest na liście marek');expect(sent).toBeNull();
  await gethookd('search_brand_ads',{brand_id:777,limit:30},{...session,input:{product:{...session.input.product,extra_brand_ids:[777]}}});
  expect(sent.params.arguments).toMatchObject({brand_id:777,limit:30});
  expect(canonicalBrandSearchArgs({brand_id:777})).not.toEqual(canonicalBrandSearchArgs({}));
 });
 it('normalizes empty and missing queries identically for the cost cache',()=>{
  expect(canonicalBrandSearchArgs({query:'  '})).toEqual(canonicalBrandSearchArgs({}));
  expect(canonicalBrandSearchArgs({query:'jar opener'})).toEqual(canonicalBrandSearchArgs({query:' jar opener '}));
  expect(canonicalBrandSearchArgs({})).toMatchObject({ads_per_brand_limit:0,collapse_variants:false});
 });
 it('never submits a broad query without the recorded brand',async()=>{
  process.env.GETHOOKD_AI_TOKEN='test-only';const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  await expect(gethookd('search_brand_ads',{}, {input:{product:{}}})).rejects.toThrow('Brak zapisanego identyfikatora marki');expect(fetcher).not.toHaveBeenCalled();
 });
 it('retains result scope and query caveats in model metadata without media envelope noise',()=>{
  const meta=summarizeSearchMeta({total:21,total_is_exact:true,has_more:true,ads_per_brand_limit:0,query_match_basis:'all words',sort_applied:{column:'days_active',leads_with_relevance:false},card_blocks:{image_bytes_used:99999},as_of:'2026-09-30'});
  expect(meta).toMatchObject({total:21,has_more:true,ads_per_brand_limit:0,query_match_basis:'all words',sort_applied:{leads_with_relevance:false}});expect(meta).not.toHaveProperty('card_blocks');
 });

 it('AliExpress „ApiCallLimit” (blokada na sekundę) — odczekuje i ponawia ten sam darmowy odczyt',async()=>{
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  let calls=0;vi.stubGlobal('fetch',vi.fn(async()=>++calls<3?Response.json({message:'AliExpress API rejected request: ApiCallLimit - Api access frequency exceeds the limit. this ban will last 1 seconds'},{status:502}):Response.json({productId:'1005000000000100',variants:[]})));
  const out=await executeResearchTool('aliexpress_variants',{product_id:'1005000000000100'},{} as any,{} as any);
  expect(out.data).toMatchObject({productId:'1005000000000100'});expect(calls).toBe(3);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({message:'AliExpress API rejected request: InvalidParameter'},{status:502})));
  await expect(executeResearchTool('aliexpress_variants',{product_id:'1005000000000100'},{} as any,{} as any)).rejects.toThrow('InvalidParameter');
  expect(fetch).toHaveBeenCalledTimes(1);vi.unstubAllEnvs();vi.unstubAllGlobals();
 },15000);
 // Aliexpress_text_search „API rejected request” — fraza bez znaków spoza liter/cyfr, odrzucona raz upraszczana.
 it('AliExpress text search sends a clean short keyword and retries a rejected one once in a simpler form',async()=>{
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  const sent:any[]=[];vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{expect(String(url)).toBe('https://bff.test/bff/aliexpress/text-search');sent.push(JSON.parse(init.body));
   return sent.length===1?Response.json({message:'AliExpress API rejected request: InvalidParameter - keyWord'},{status:502}):Response.json({products:[{productId:'1005000000000100'}],count:1});}));
  const out=await executeResearchTool('aliexpress_text_search',{query:'  „12V” electric boot-dryer™ (portable) — 2 pack 🔥 ',count:10},{} as any,{} as any);
  expect(sent).toEqual([{keyword:'12V electric boot-dryer portable 2 pack',productCount:10},{keyword:'electric boot-dryer portable pack',productCount:10}]);
  expect(out).toMatchObject({query:'electric boot-dryer portable pack',simplified_from:'12V electric boot-dryer portable 2 pack',data:{count:1}});
  // Odrzucenie prostszej frazy (albo brak prostszej) zostaje błędem; limit zapytań nie zmienia frazy.
  sent.length=0;vi.stubGlobal('fetch',vi.fn(async(_u:any,init:any)=>{sent.push(JSON.parse(init.body));return Response.json({message:'AliExpress API rejected request: InvalidParameter'},{status:502});}));
  await expect(executeResearchTool('aliexpress_text_search',{query:'shoe dryer'},{} as any,{} as any)).rejects.toThrow('InvalidParameter');expect(sent).toHaveLength(1);
  await expect(executeResearchTool('aliexpress_text_search',{query:'🔥 ™'},{} as any,{} as any)).rejects.toThrow('angielską frazę');
  // Dalsze strony tej samej frazy (page) idą do exchange tylko powyżej 1.
  sent.length=0;vi.stubGlobal('fetch',vi.fn(async(_u:any,init:any)=>{sent.push(JSON.parse(init.body));return Response.json({products:[],count:0,page:2});}));
  await executeResearchTool('aliexpress_text_search',{query:'holiday glow path wall lamp',count:20,page:2},{} as any,{} as any);
  expect(sent).toEqual([{keyword:'holiday glow path wall lamp',productCount:20,page:2}]);
  vi.unstubAllEnvs();vi.unstubAllGlobals();
 });
 // Wyniki obrazu z kilku zdjęć łączymy po productId; lepsze similarity daje SKU, a kolejność
 // idzie po similarity — oferty bez niego (same V1) na końcu.
 it('merges image search offers by product and orders them by photo similarity',()=>{
  const crop=[{productId:'1005000000000114',skuId:'12000000000900010',similarity:'0.68',orders:''},{productId:'1005000000000115',skuId:'12000000000900011',similarity:'0.67'}];
  const full=[{productId:'1005000000000101',similarity:'0.58',orders:'407'},{productId:'1005000000000114',skuId:'12000000000900009',similarity:'0.52',orders:'3',galleryImageUrls:['https://a/1.jpg']},{productId:'1005009999999999',matchedBy:'image-v1'}];
  const merged=mergeImageOffers([crop,full],30);
  expect(merged.map(o=>o.productId)).toEqual(['1005000000000114','1005000000000115','1005000000000101','1005009999999999']);
  expect(merged[0]).toMatchObject({skuId:'12000000000900010',similarity:'0.68',orders:'3',galleryImageUrls:['https://a/1.jpg']});
  expect(mergeImageOffers([crop,full],2)).toHaveLength(2);
  expect(mergeImageOffers([undefined as any,full],30)).toHaveLength(3);
 });
 it('searches a tall phone screenshot also without app bars and keeps the full-image result when that fails',async()=>{
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  const {spawnSync}=await import('node:child_process');
  const png=(w:number,h:number)=>spawnSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=gray:s=${w}x${h}`,'-frames:v','1','-f','image2pipe','-c:v','png','pipe:1']).stdout as Buffer;
  const {mkdtemp,writeFile}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const dir=await mkdtemp(join(tmpdir(),'ali-image-'));
  const asset=(file:string)=>({getAsset:async()=>({mime_type:'image/png',absolutePath:join(dir,file)})}) as any;
  await writeFile(join(dir,'tall.png'),png(300,660));await writeFile(join(dir,'square.png'),png(400,400));
  const sizes:number[]=[];let calls=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{expect(String(url)).toBe('https://bff.test/bff/aliexpress/image-search');calls++;
   const body=JSON.parse(init.body);sizes.push(Buffer.from(body.imageBase64,'base64').length);
   return Response.json(calls===1?{products:[{productId:'1005000000000101',similarity:'0.58'}],count:1,searches:[{method:'full'}]}:{products:[{productId:'1005000000000114',skuId:'12000000000900010',similarity:'0.68'}],count:1,searches:[{method:'crop'}]});}));
  const out:any=await executeResearchTool('aliexpress_image_search',{asset_id:'tall',count:30},asset('tall.png'),{} as any);
  expect(calls).toBe(2);expect(sizes[1]).not.toBe(sizes[0]);
  expect(out.data.products.map((p:any)=>p.productId)).toEqual(['1005000000000114','1005000000000101']);
  expect(out.data.searches).toEqual({without_app_bars:[{method:'crop'}],full_image:[{method:'full'}]});
  calls=0;await executeResearchTool('aliexpress_image_search',{asset_id:'square',count:30},asset('square.png'),{} as any);expect(calls).toBe(1);
  calls=0;vi.stubGlobal('fetch',vi.fn(async()=>++calls===1?Response.json({products:[{productId:'1005000000000101'}],count:1}):Response.json({message:'AliExpress API rate limit exceeded'},{status:429})));
  const kept:any=await executeResearchTool('aliexpress_image_search',{asset_id:'tall',count:30},asset('tall.png'),{} as any);
  expect(kept.data.products).toHaveLength(1);expect(kept.screenshot).toContain('nie powiodło się');
  vi.unstubAllEnvs();vi.unstubAllGlobals();
 },30000);
 // Terminy z aliexpress.ds.freight.query zamiast „90”; usługa tylko z freight.query (Choice) dochodzi.
 it('merges freight.query delivery days into freight.calculate options',()=>{
  const calc=[{serviceName:'CAINIAO_FULFILLMENT_STD_PRE_SG',freightAmount:0.99,freightCurrency:'USD',estimatedDeliveryTime:'90',errorCode:0},{serviceName:'CAINIAO_STANDARD',freightAmount:48.17,freightCurrency:'CNY',estimatedDeliveryTime:'10-15day'}];
  const query=[{code:'CAINIAO_FULFILLMENT_STD_PRE_SG',minDeliveryDays:15,maxDeliveryDays:20,deliveryDateDesc:'Nov 12 - 17',shippingFeeCent:'0.99',shippingFeeCurrency:'USD',freeShipping:false,shipFromCountry:'CN'},
   {code:'CAINIAO_FULFILLMENT_STD',minDeliveryDays:8,maxDeliveryDays:11,shippingFeeCent:'0.99',shippingFeeCurrency:'USD',freeShipping:false,shipFromCountry:'CN'},
   {code:'CAINIAO_PREMIUM',minDeliveryDays:3,maxDeliveryDays:5,shippingFeeCent:'20',shippingFeeCurrency:'USD',shipFromCountry:'ES'}];
  const merged=mergeDeliveryOptions(calc,query,'CN');
  expect(merged).toEqual([
   {...calc[0],estimatedDeliveryTime:'15-20day',apiDeliveryTime:'90',deliveryDateDesc:'Nov 12 - 17'},calc[1],
   {serviceName:'CAINIAO_FULFILLMENT_STD',estimatedDeliveryTime:'8-11day',freightAmount:0.99,freightCurrency:'USD',errorCode:0,deliveryDateDesc:null,source:'aliexpress.ds.freight.query'}]);
 });
 it('aliexpress_shipping retries the per-product freight.query limit instead of keeping „90”',async()=>{
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  let queries=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>!String(url).includes('delivery-options')?Response.json([{serviceName:'CAINIAO_FULFILLMENT_STD',freightAmount:0.99,freightCurrency:'USD',estimatedDeliveryTime:'90',errorCode:'0'}])
   :++queries===1?Response.json({status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress delivery options request rejected: 508 - DELIVERY_RATE_LIMIT_FOR_SINGLE_PRODUCT (requestId=213b000000000000000000001)'},{status:502})
   :Response.json([{code:'CAINIAO_FULFILLMENT_STD',minDeliveryDays:8,maxDeliveryDays:11,shippingFeeCent:'0.99',shippingFeeCurrency:'USD',freeShipping:false,shipFromCountry:'CN'}])));
  const out:any=await aliShipping('1005000000000108','12000000000900004');
  expect(queries).toBe(2);expect(out.data).toMatchObject([{serviceName:'CAINIAO_FULFILLMENT_STD',estimatedDeliveryTime:'8-11day',apiDeliveryTime:'90'}]);
  vi.unstubAllEnvs();vi.unstubAllGlobals();
 },10000);
 it('aliexpress_shipping: przy błędzie freight.calculate błąd niesie odpowiedź freight.query',async()=>{
  // Odpowiedzi BFF dla 1005000000000103 / 12000000000900001 (stock 0, saleable false).
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>String(url).includes('delivery-options')
   ?Response.json({status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress delivery options request rejected: 505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS (requestId=2100000000000000000000001)',upstreamStatus:502},{status:502})
   :Response.json({status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress shipping options request rejected: queryShippingOptionForItem return not reachable (requestId=212e000000000000000000001)',upstreamStatus:502},{status:502})));
  const error:any=await aliShipping('1005000000000103','12000000000900001').catch(e=>e);
  expect(error.message).toContain('AliExpress HTTP 502');expect(error.message).toContain('not reachable');
  expect(error.delivery_error).toContain('DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS');
  vi.unstubAllEnvs();vi.unstubAllGlobals();
 });
 it('aliexpress_shipping keeps freight.calculate options when delivery-options fails',async()=>{
  vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>String(url).includes('delivery-options')?Response.json({message:'boom'},{status:500}):Response.json([{serviceName:'CAINIAO_STANDARD',freightAmount:48.17,freightCurrency:'CNY',estimatedDeliveryTime:'10-15day'}])));
  const ctx={sessionId:'00000000-0000-4000-8000-000000000009'} as any;
  const out:any=await executeResearchTool('aliexpress_shipping',{product_id:'1005000000000107',sku_id:'12000000000900003'},ctx,{} as any);
  expect(out.data).toHaveLength(1);expect(out.delivery_days.error).toContain('500');
  vi.unstubAllEnvs();vi.unstubAllGlobals();
 });
});
