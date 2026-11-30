// „Wklej link do AliExpress” na prawdziwym PostgreSQL: oferta operatorki ma pierwszeństwo i nie jest „innym produktem”.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baza, closeDb, initDb } from './db';
import { createStage, getSession, searchAgainPrompt, validateResult } from './workflow';
import { saveAsset } from './assets';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000e1';
const searchId='00000000-0000-4000-8000-0000000000e2';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
const common={summary:'Wynik przeanalizowany na podstawie dostępnych źródeł.',warnings:[],sources:[]};
const seedCall=async(session:any,tool:string,args:any,result:any)=>(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,$2,$3,$4,'complete',$5,now()) RETURNING *",[session.id,tool,randomUUID(),args,result])).rows[0];
let assetDir='';

describe.skipIf(!enabled)('AliExpress: oferta wskazana przez operatorkę',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;assetDir=await mkdtemp(join(tmpdir(),'ai-supplier-link-'));process.env.ASSET_DIR=assetDir;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,91,'Wiertło','w','w','example.com/w','https://example.com/w','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});

  it('link zamienia się w wskazanie dla AI; zły link jest odrzucany',async()=>{
    await expect(createStage(productId,'supplier',{request_id:randomUUID(),supplier_url:'https://allegro.pl/oferta/1'})).rejects.toThrow(/nie wygląda na link do produktu AliExpress/);
    await expect(createStage(productId,'ads',{request_id:randomUUID(),supplier_url:'https://www.aliexpress.com/item/1005000000500000.html'})).rejects.toThrow(/zakładce AliExpress/);
    const created=await createStage(productId,'supplier',{request_id:randomUUID(),supplier_url:'https://pl.aliexpress.com/item/1005000000500000.html?skuId=12000000000500010'});
    const s=await getSession(created.id);
    expect(s.input.options.operator_offer).toEqual({url:'https://www.aliexpress.com/item/1005000000500000.html',product_id:'1005000000500000',sku_id:'12000000000500010'});
    expect(s.input.options.hints).toContain('OPERATORKA ZNALAZŁA TEN PRODUKT');expect(s.input.options.supplier_url).toBeUndefined();
  });

  // Niski stan potwierdzony świeżym odczytem nie jest powodem do ponownego szukania — agent dostaje obecną ofertę, nie sam poprzedni wybór.
  it('szukanie od nowa przy gotowej ofercie: agent dostaje obecną ofertę, powód i zasadę świeżego odczytu; link operatorki bez tego',async()=>{
    const sp={ready:true,product_id:'1005000000500010',sku_id:'12000000000500000',url:'https://www.aliexpress.com/item/1005000000500010.html',variant:{label:'light gray 30x10cm',stock:3,saleable:true},
      offer_refresh:{at:'2026-11-05T13:47:33.448Z',status:'available',reason:null,country:'PL',problem:null,detail:null,sku:{found:true,stock:3,saleable:true,label:'light gray 30x10cm'},confirmed:{status:'available',at:'2026-11-05T13:47:33.448Z',reason:null,problem:null}}};
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,'supplier','t','t','{}','completed',$3)",[randomUUID(),productId,{...common,selected_product:sp}]);
    const again=await getSession((await createStage(productId,'supplier',{request_id:randomUUID()})).id);
    expect(again.input.options.search_again).toEqual({product_id:'1005000000500010',sku_id:'12000000000500000',url:sp.url,variant:'light gray 30x10cm',
      reason:'Wybrany wariant ma tylko 3 szt. na AliExpress (mniej niż 10) — za mało do sprzedaży. Znajdź ten produkt na aukcji z większym stanem.'});
    const prompt=searchAgainPrompt(again.input.options.search_again);
    expect(prompt).toContain('SZUKANIE OD NOWA: obecna oferta https://www.aliexpress.com/item/1005000000500010.html (SKU 12000000000500000 „light gray 30x10cm”). Powód: Wybrany wariant ma tylko 3 szt.');
    expect(prompt).toContain('stan, cenę i dostawę KAŻDEJ oferty, także obecnej, sprawdź w tym szukaniu');
    expect(searchAgainPrompt(undefined)).toBe('');
    await baza().query("UPDATE app_sessions SET status='cancelled' WHERE id=$1",[again.id]);
    const link=await getSession((await createStage(productId,'supplier',{request_id:randomUUID(),supplier_url:'https://www.aliexpress.com/item/1005009999999999.html'})).id);
    expect(link.input.options.search_again).toBeUndefined();
  });

  it('oferta operatorki wygrywa z tańszą ofertą AI i nie jest oznaczona jako inny produkt',async()=>{
    const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'Wiertło',landing_page:'https://example.com/w'},options:{operator_offer:{url:'https://www.aliexpress.com/item/1005000000500000.html',product_id:'1005000000500000',sku_id:'111'}},previous:{}}])).rows[0];
    const offers=[{id:'1005000000500000',sku:'111',price:'9.99'},{id:'1005009999999999',sku:'222',price:'2.00'}];
    const suppliers=[];
    for(const o of offers){
      const imageUrl=`https://ae.example.com/${o.id}.jpg`;
      const img=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from(o.id)]),name:`${o.id}.png`,mimeType:'image/png',kind:'source',sourceUrl:imageUrl});
      await seedCall(s,'aliexpress_variants',{product_id:o.id},{data:{variants:[{skuId:o.sku,offerSalePrice:o.price,currency:'USD',imageUrl}]}});
      await seedCall(s,'aliexpress_shipping',{product_id:o.id,sku_id:o.sku},{data:[{freightAmount:'1.00',freightCurrency:'USD',estimatedDeliveryTime:'7-12day'}]});
      const details=await saveAsset(productId,s.id,{bytes:`{"o":"${o.id}"}`,name:`${o.id}.json`,mimeType:'application/json',kind:'document'});
      await seedCall(s,'archive_aliexpress_product',{product_id:o.id,sku_id:o.sku},{ready:true,product_id:o.id,sku_id:o.sku,details_asset_id:details.id,selected_image_asset_id:img.id,assets:[img],details:{title:`Oferta ${o.id}`}});
      suppliers.push({url:`https://www.aliexpress.com/item/${o.id}.html`,product_id:o.id,sku_id:o.sku,exact_match:false});
    }
    const checked=await validateResult(s,{...common,suppliers});
    expect(checked.status).toBe('completed');
    expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000500000.html');
    expect(checked.result.selected_product).toMatchObject({mode:'operator_choice',operator_confirmed:true,original_is_different_product:false,source_role:'matching_reference'});
    expect((checked.result.suppliers as any[]).find(x=>x.product_id==='1005009999999999').operator_confirmed).toBeUndefined();
  });
});
