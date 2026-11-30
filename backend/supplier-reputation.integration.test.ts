// Wybór dostawcy AliExpress na prawdziwym PostgreSQL: zamówienia i opinie,
// pułapka „pierwszy wariant to sama część” i wariant wskazany przez operatorkę.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// Stały kurs NBP: porównanie ofert w złotych bez sieci.
vi.mock('./store-pricing',async(orig)=>({...(await orig() as any),nbpRates:async()=>({effective_date:'2026-10-28',rates:{USD:4,CNY:0.55,EUR:4.3}})}));
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baza, closeDb, initDb } from './db';
import { recoverablePaidCall, validateResult } from './workflow';
import { ocenPorazke } from './auto-recovery';
import { saveAsset } from './assets';
import { SOURCE_COMPARISON_VERSION } from './media-tools';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000f1';
const searchId='00000000-0000-4000-8000-0000000000f2';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
const common={summary:'Wynik przeanalizowany na podstawie dostępnych źródeł.',warnings:[],sources:[]};
const seedCall=async(session:any,tool:string,args:any,result:any)=>(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,$2,$3,$4,'complete',$5,now()) RETURNING *",[session.id,tool,randomUUID(),args,result])).rows[0];
type Offer={id:string;skus:{sku:string;label:string;price:string;stock?:number}[];pick:string;orders?:number;rating?:string;eta?:string};
let assetDir='';let n=0;

async function session(options:any={}){
  return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'Filtr',landing_page:'https://example.com/f'},options,previous:{}}])).rows[0];
}
/** Oferta z potwierdzonym porównaniem zdjęć, ceną, dostawą i archiwum wybranego wariantu. */
async function offer(s:any,o:Offer){
  const source=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('src'+(++n))]),name:`zrodlo-${n}.png`,mimeType:'image/png',kind:'source',sourceUrl:`https://example.com/zrodlo-${n}.jpg`});
  const variants=o.skus.map(v=>({skuId:v.sku,label:v.label,offerSalePrice:v.price,currency:'USD',imageUrl:`https://ae.example.com/${o.id}-${v.sku}.jpg`,...(v.stock!=null?{stock:v.stock,saleable:v.stock>0}:{})}));
  await seedCall(s,'aliexpress_variants',{product_id:o.id},{data:{variants}});
  await seedCall(s,'aliexpress_product_details',{product_id:o.id},{data:{productId:o.id,title:`Oferta ${o.id}`,...(o.orders!=null?{ordersCount:o.orders,averageRating:o.rating,reviewCount:Math.round(o.orders/10)}:{})}});
  const picked=variants.find(v=>v.skuId===o.pick)!;
  const img=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from(o.id+o.pick)]),name:`${o.id}-${o.pick}.png`,mimeType:'image/png',kind:'source',sourceUrl:picked.imageUrl});
  await seedCall(s,'aliexpress_shipping',{product_id:o.id,sku_id:o.pick},{data:[{freightAmount:'1.00',freightCurrency:'USD',estimatedDeliveryTime:o.eta??'7-12day'}]});
  await seedCall(s,'inspect_media',{asset_ids:[source.id,img.id]},{observed:[{asset_id:source.id},{asset_id:img.id}],result:{product_match:true}});
  const details=await saveAsset(productId,s.id,{bytes:`{"o":"${o.id}${o.pick}"}`,name:`${o.id}-${o.pick}.json`,mimeType:'application/json',kind:'document'});
  await seedCall(s,'archive_aliexpress_product',{product_id:o.id,sku_id:o.pick},{ready:true,product_id:o.id,sku_id:o.pick,details_asset_id:details.id,selected_image_asset_id:img.id,assets:[img],details:{title:`Oferta ${o.id}`}});
  return {url:`https://www.aliexpress.com/item/${o.id}.html`,product_id:o.id,sku_id:o.pick,exact_match:true};
}

describe.skipIf(!enabled)('AliExpress: sprawdzony sprzedawca i cały produkt',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;assetDir=await mkdtemp(join(tmpdir(),'ai-supplier-rep-'));process.env.ASSET_DIR=assetDir;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,93,'Filtr','f','f','example.com/f','https://example.com/f','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});

  it('dokładny produkt z dostawą ponad 14 dni przegrywa z tym samym produktem w 14 dniach, ale nie odpada (2026-10-28)',async()=>{
    const s=await session();
    const suppliers=[
      await offer(s,{id:'1005000000000041',skus:[{sku:'41',label:'Silver',price:'2.00'}],pick:'41',orders:15000,rating:'4.9',eta:'15-30day'}),
      await offer(s,{id:'1005000000000042',skus:[{sku:'42',label:'Silver',price:'3.00'}],pick:'42',orders:700,rating:'4.7',eta:'5-9day'}),
    ];
    const checked=await validateResult(s,{...common,suppliers});
    expect(checked.status).toBe('completed');
    expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000042.html');
    expect((checked.result.selected_product as any).shipping_options.map((o:any)=>o.estimatedDeliveryTime)).toEqual(['5-9day']);
    expect((checked.result.suppliers as any[])[0].red_flags.join(' ')).toContain('Dostawa do Polski według AliExpress: 15–30 dni');
  });
  it('jedyny dokładny produkt z dostawą ponad 14 dni przechodzi bez zastrzeżenia; zamiennik odpada dopiero ponad 90 dni',async()=>{
    const slow=await session();
    const exact=await offer(slow,{id:'1005000000000043',skus:[{sku:'43',label:'Silver',price:'2.00'}],pick:'43',orders:15000,rating:'4.9',eta:'10-20day'});
    const far=await offer(slow,{id:'1005000000000046',skus:[{sku:'46',label:'Silver',price:'2.00'}],pick:'46',orders:15000,rating:'4.9',eta:'95-120day'});
    const only=await validateResult(slow,{...common,suppliers:[exact]});
    expect(only.status).toBe('completed');
    // Znany termin to nie zastrzeżenie wybranej oferty — zostaje uwagą etapu, a panel pokazuje go kolorem przy dostawie.
    expect((only.result.selected_product as any).red_flags.join(' ')).not.toContain('10–20 dni');
    expect((only.result.warnings as string[]).join(' ')).toContain('10–20 dni');
    // Zamiennik: porównanie zdjęcia SKU mówi „to samo zastosowanie, inny produkt” (pozytywne porównanie SKU oznaczałoby dokładny produkt).
    await baza().query("UPDATE app_calls SET tool='compare_source_media',result=jsonb_set(jsonb_set(result,'{result}',$2::jsonb),'{review_version}',to_jsonb($3::text)) WHERE session_id=$1 AND tool='inspect_media'",[slow.id,JSON.stringify({product_match:false,same_use_case:true}),SOURCE_COMPARISON_VERSION]);
    // Zamiennik z dostawą 10–20 dni przechodzi (termin do 90 dni), termin zostaje uwagą etapu.
    const replacement=await validateResult(slow,{...common,suppliers:[{...exact,exact_match:false}]});
    expect(replacement.status).toBe('completed');expect(replacement.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000043.html');
    expect((replacement.result.selected_product as any).shipping_options.map((o:any)=>o.estimatedDeliveryTime)).toEqual(['10-20day']);
    expect((replacement.result.warnings as string[]).join(' ')).toContain('10–20 dni');
    // Zamiennik ponad 90 dni odpada, ale nie znika: idzie do operatorki jako propozycja z powodem.
    const tooFar=await validateResult(slow,{...common,suppliers:[{...far,exact_match:false}]});
    expect(tooFar.status).not.toBe('completed');expect(tooFar.result.recommended_supplier_url).toBeNull();
    expect(JSON.stringify(tooFar)).toContain('Odrzucono zamienniki z dostawą do Polski dłuższą niż 90 dni');
    expect(tooFar.result.proposals).toMatchObject([{product_id:'1005000000000046',kind:'replacement'}]);
    expect((tooFar.result.proposals as any[])[0].reasons.join(' ')).toContain('95-120day');
  });
  it('„90” z API (AliExpress Choice) nie odrzuca oferty: zamiennik przechodzi na czerwono',async()=>{
    const s=await session();
    const choice=await offer(s,{id:'1005000000500030',skus:[{sku:'51',label:'Pink',price:'20.00'}],pick:'51',orders:1000,rating:'4.9',eta:'90'});
    const checked=await validateResult(s,{...common,suppliers:[{...choice,exact_match:false}]});
    expect(checked.status).toBe('completed');
    expect((checked.result.selected_product as any).red_flags.join(' ')).toContain('brak terminu w dniach (API: „90”)');
  });
  it('ceny w USD i wysyłki w CNY porównuje w złotych zamiast odrzucać',async()=>{
    const s=await session();
    const a=await offer(s,{id:'1005000000000044',skus:[{sku:'44',label:'A',price:'5.00'}],pick:'44',orders:1000,rating:'4.8'});
    const b=await offer(s,{id:'1005000000000045',skus:[{sku:'45',label:'A',price:'4.00'}],pick:'45',orders:1000,rating:'4.8'});
    await baza().query("UPDATE app_calls SET result=$2 WHERE session_id=$1 AND tool='aliexpress_shipping' AND arguments->>'sku_id'='44'",[s.id,{data:[{freightAmount:'10',freightCurrency:'CNY',estimatedDeliveryTime:'8-13day'}]}]);
    await baza().query("UPDATE app_calls SET result=$2 WHERE session_id=$1 AND tool='aliexpress_shipping' AND arguments->>'sku_id'='45'",[s.id,{data:[{freightAmount:'30',freightCurrency:'CNY',estimatedDeliveryTime:'8-13day'}]}]);
    const checked=await validateResult(s,{...common,suppliers:[a,b]});
    expect(checked.status).toBe('completed');
    // 5 USD + 10 CNY = 25,50 zł; 4 USD + 30 CNY = 32,50 zł.
    expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000044.html');
    expect((checked.result.suppliers as any[]).map(x=>x.total_pln)).toEqual([25.5,32.5]);
    expect(checked.result.selected_product as any).toMatchObject({total_unknown:true,shipping_currency:'CNY',shipping_cost:10});
  });

  it('bierze ofertę spełniającą cel (1000+ i 4,8), choć jest droższa od słabszych',async()=>{
    const s=await session();
    const suppliers=[
      await offer(s,{id:'1005000000000001',skus:[{sku:'11',label:'Silver',price:'2.00'}],pick:'11',orders:120,rating:'4.4'}),
      await offer(s,{id:'1005000000000002',skus:[{sku:'21',label:'Silver',price:'3.00'}],pick:'21',orders:700,rating:'4.7'}),
      await offer(s,{id:'1005000000000003',skus:[{sku:'31',label:'Silver',price:'6.00'}],pick:'31',orders:15000,rating:'4.9'}),
    ];
    const checked=await validateResult(s,{...common,suppliers});
    expect(checked.status).toBe('completed');
    expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000003.html');
    expect((checked.result.selected_product as any).reputation).toMatchObject({orders:15000,rating:4.9,tier:'target'});
    expect(checked.result.warnings.join(' ')).not.toMatch(/ujdzie|Słaby dostawca|nie podał/);
  });

  it('bez danych o zamówieniach wybiera jak dotąd najtańszą i prosi o sprawdzenie',async()=>{
    const s=await session();
    const suppliers=[await offer(s,{id:'1005000000000004',skus:[{sku:'41',label:'A',price:'5.00'}],pick:'41'}),await offer(s,{id:'1005000000000005',skus:[{sku:'51',label:'A',price:'4.00'}],pick:'51'})];
    const checked=await validateResult(s,{...common,suppliers});
    expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000005.html');
    expect(checked.result.warnings).toContain('AliExpress nie podał liczby zamówień i ocen tej oferty — sprawdź je na stronie oferty przed zamówieniem.');
  });

  it('w tym samym progu zostaje oferta wskazana przez agenta, także po rewalidacji',async()=>{
    const s=await session();
    const suppliers=[
      await offer(s,{id:'1005000000000011',skus:[{sku:'111',label:'Wireless',price:'29.30'}],pick:'111',orders:6,rating:'5'}),
      await offer(s,{id:'1005000000000012',skus:[{sku:'121',label:'Battery Powered / spain',price:'29.51'}],pick:'121',orders:5,rating:'0'}),
    ];
    const agent='https://www.aliexpress.com/item/1005000000000012.html';
    const checked=await validateResult(s,{...common,suppliers,recommended_supplier_url:agent});
    expect(checked.result.recommended_supplier_url).toBe(agent);
    expect(checked.result.agent_recommended_supplier_url).toBe(agent);
    expect((checked.result.selected_product as any).url).toBe(agent);
    const again=await validateResult(s,structuredClone(checked.result));
    expect((again.result.selected_product as any).url).toBe(agent);
  });

  it('aukcja z wyraźnie większą liczbą zamówień wygrywa ze wskazaniem agenta i panel mówi dlaczego',async()=>{
    const s=await session();
    const suppliers=[
      await offer(s,{id:'1005000000000013',skus:[{sku:'131',label:'A',price:'5.00'}],pick:'131',orders:40,rating:'4.5'}),
      await offer(s,{id:'1005000000000014',skus:[{sku:'141',label:'A',price:'6.00'}],pick:'141',orders:4000,rating:'4.8'}),
    ];
    const checked=await validateResult(s,{...common,suppliers,recommended_supplier_url:'https://www.aliexpress.com/item/1005000000000013.html'});
    expect(checked.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000014.html');
    expect(checked.result.warnings).toContain('Agent wskazał ofertę 1005000000000013, ale wybrano 1005000000000014 — aukcja z wyraźnie większą liczbą zamówień.');
  });

  it('pierwszy, tani wariant „Fliter” to część: ostrzeżenie i lista wariantów do zmiany',async()=>{
    const s=await session();
    const skus=[{sku:'61',label:'Fliter',price:'15.58'},{sku:'62',label:'Silver 3 Filter',price:'38.90'},{sku:'63',label:'Black 5 Filter',price:'44.10'}];
    const checked=await validateResult(s,{...common,suppliers:[await offer(s,{id:'1005000000000006',skus,pick:'61',orders:3000,rating:'4.8'})]});
    expect((checked.result.selected_product as any).part_warning).toMatch(/„Fliter” może być samą częścią/);
    expect(checked.result.warnings.join(' ')).toMatch(/Zmień wariant/);
    expect((checked.result.selected_product as any).variants.map((v:any)=>v.skuId)).toEqual(['61','62','63']);
  });

  it('wariant wskazany przez operatorkę wiąże i nie dostaje ostrzeżenia o części',async()=>{
    const skus=[{sku:'71',label:'Fliter',price:'15.58'},{sku:'72',label:'Silver 3 Filter',price:'38.90'},{sku:'73',label:'Black 5 Filter',price:'44.10'}];
    const s=await session({operator_offer:{url:'https://www.aliexpress.com/item/1005000000000007.html',product_id:'1005000000000007',sku_id:'72'}});
    const cheap=await offer(s,{id:'1005000000000007',skus,pick:'71',orders:3000,rating:'4.8'});
    const mine=await offer(s,{id:'1005000000000007',skus,pick:'72',orders:3000,rating:'4.8'});
    const checked=await validateResult(s,{...common,suppliers:[cheap,mine]});
    expect(checked.result.selected_product as any).toMatchObject({sku_id:'72',operator_confirmed:true,part_warning:null});
    expect((checked.result.suppliers as any[]).find(x=>x.sku_id==='71').operator_confirmed).toBeUndefined();
  });
  it('zdjęcie od operatorki: zamiennik o innym wyglądzie nie przechodzi sam, tylko czeka na jej zatwierdzenie',async()=>{
    const run=async(searched:boolean,operator=false)=>{
      await baza().query('TRUNCATE app_assets,app_calls,app_sessions CASCADE');
      const s=await session(operator?{operator_offer:{product_id:'1005000000000081',sku_id:null}}:{});
      const photo=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('operatorka')]),name:'zdjecie-produktu-1',mimeType:'image/png',kind:'source',metadata:{manual_upload:true,rights:'operator_owned'}});
      const o=await offer(s,{id:'1005000000000081',skus:[{sku:'81',label:'Black',price:'5.00'}],pick:'81',orders:1000,rating:'4.7'});
      await baza().query("DELETE FROM app_calls WHERE tool='inspect_media'");
      const img=(await baza().query("SELECT id FROM app_assets WHERE name='1005000000000081-81.png'")).rows[0].id;
      await seedCall(s,'compare_source_media',{asset_ids:[photo.id,img]},{review_version:SOURCE_COMPARISON_VERSION,observed:[{asset_id:photo.id},{asset_id:img}],result:{product_match:false,same_use_case:true}});
      if(searched)await seedCall(s,'aliexpress_image_search',{asset_id:photo.id,count:10},{data:{products:[{url:'https://www.aliexpress.com/item/1005000000500180.html',title:'Magic Trail Wall Light 3D LED'}]}});
      return validateResult(s,{...common,suppliers:[{...o,exact_match:false}]});
    };
    const blind=await run(false);
    expect(blind.status).not.toBe('completed');expect(blind.result.selected_product).toBeNull();
    expect(JSON.stringify(blind)).toContain('Uruchom aliexpress_image_search');
    const searched=await run(true);
    expect(searched.status).not.toBe('completed');expect(searched.result.recommended_supplier_url).toBeNull();
    expect(JSON.stringify(searched)).toContain('Magic Trail Wall Light 3D LED (https://www.aliexpress.com/item/1005000000500180.html)');
    expect(searched.result.proposals).toMatchObject([{product_id:'1005000000000081',kind:'replacement',photo_replacement:true,title:'Oferta 1005000000000081'}]);
    // Oferta wskazana przez operatorkę wiąże, nawet gdy wygląda inaczej.
    const mine=await run(true,true);
    expect(mine.status).toBe('completed');
    expect(mine.result.selected_product as any).toMatchObject({mode:'operator_choice',operator_confirmed:true});
  });
  it('zdjęcie operatorki: dokładny produkt przechodzi mimo długiej dostawy i słabych opinii — oznaczone na czerwono',async()=>{
    const s=await session();
    await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('zdjecie-operatorki')]),name:'zdjecie-produktu-1',mimeType:'image/png',kind:'source',metadata:{manual_upload:true,rights:'operator_owned'}});
    const exact=await offer(s,{id:'1005000000500170',skus:[{sku:'91',label:'A',price:'23.00'}],pick:'91',orders:30,rating:'3.4',eta:'90'});
    const checked=await validateResult(s,{...common,suppliers:[exact]});
    expect(checked.status).toBe('completed');
    const flags=(checked.result.selected_product as any).red_flags.join(' ');
    expect(flags).toContain('Dostawa do Polski według AliExpress: brak terminu w dniach (API: „90”)');
    expect(flags).toMatch(/30 zamówień|ocena 3,4|Słaby/);
    // Bez zdjęcia operatorki dokładny produkt też nie odpada — „90” to brak terminu w API.
    await baza().query("DELETE FROM app_assets WHERE name='zdjecie-produktu-1'");
    const again=await validateResult(s,{...common,suppliers:[exact]});
    expect(again.status).toBe('completed');
    expect((again.result.selected_product as any).red_flags.join(' ')).toContain('Dostawa do Polski według AliExpress');
  });

  it('link operatorki: odpada tylko jej oferta, inne nie są podstawiane, a długa dostawa jest na czerwono',async()=>{
    const s=await session({operator_offer:{product_id:'1005000000000095',sku_id:null}});
    const other=await offer(s,{id:'1005000000000096',skus:[{sku:'96',label:'Lamp',price:'5.00'}],pick:'96',orders:5000,rating:'4.9'});
    const missingHers=await validateResult(s,{...common,suppliers:[other]});
    expect(missingHers.status).not.toBe('completed');expect(missingHers.result.recommended_supplier_url).toBeNull();
    expect(JSON.stringify(missingHers)).toContain('Oferta wskazana przez operatorkę (1005000000000095) nie przeszła sprawdzenia');
    const hers=await offer(s,{id:'1005000000000095',skus:[{sku:'95',label:'A',price:'20.00'}],pick:'95',orders:900,rating:'4.8',eta:'90'});
    const ok=await validateResult(s,{...common,suppliers:[other,{...hers,exact_match:false}]});
    expect(ok.status).toBe('completed');
    expect(ok.result.recommended_supplier_url).toBe('https://www.aliexpress.com/item/1005000000000095.html');
    expect((ok.result.selected_product as any).red_flags.join(' ')).toContain('Dostawa do Polski według AliExpress: brak terminu w dniach (API: „90”)');
  });
  it('link operatorki z wariantem: w notce tylko powody wskazanego SKU, nie innych wariantów tej aukcji',async()=>{
    const s=await session({operator_offer:{product_id:'1005000000000098',sku_id:'98'}});
    const hers=await offer(s,{id:'1005000000000098',skus:[{sku:'98',label:'Czerwony',price:'20.00',stock:0},{sku:'99',label:'Niebieski',price:'20.00',stock:0}],pick:'98',orders:900,rating:'4.8'});
    const checked=await validateResult(s,{...common,suppliers:[hers,{...hers,sku_id:'99'}]});
    expect(checked.status).not.toBe('completed');
    const note=String((checked.result.missing_requirements as string[]).find(m=>m.startsWith('Oferta wskazana przez operatorkę (1005000000000098)'))??'');
    expect(note).toContain('SKU 98');expect(note).not.toContain('SKU 99');
    // Agent zwrócił tylko inny, wyprzedany wariant: notka nie podaje jego powodu, więc ponawianie nie uzna linku za niezdatny.
    const onlyOther=await validateResult(s,{...common,suppliers:[{...hers,sku_id:'99'}]});
    const otherNote=String((onlyOther.result.missing_requirements as string[]).find(m=>m.startsWith('Oferta wskazana przez operatorkę (1005000000000098)'))??'');
    expect(otherNote).toContain('agent nie zwrócił wskazanego wariantu (SKU 98)');expect(otherNote).not.toMatch(/SKU 99|ma 0 sztuk/);
    const at=Date.now();const failed={status:'partial',stage:'supplier',step:3,max_steps:24,reserved_usd:1,budget_usd:12,auto_retries:0,finished_at:new Date(at-5*60_000).toISOString(),error:null,auto_recovery:null,result:onlyOther.result};
    expect(ocenPorazke(failed,[{id:'t1',paid:true,tool:'stage_agent',status:'complete',provider_checkpoint:{sesja:'env-1'}}],recoverablePaidCall,at)).toMatchObject({klasa:'partial_agent'});
  });
  it('zdjęcie operatorki: dokładny produkt z wysyłką w innej walucie przechodzi bez sumy',async()=>{
    const s=await session();
    await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('koc')]),name:'zdjecie-produktu-1',mimeType:'image/png',kind:'source',metadata:{manual_upload:true,rights:'operator_owned'}});
    const o=await offer(s,{id:'1005000000500140',skus:[{sku:'97',label:'Koc',price:'15.00'}],pick:'97',orders:40,rating:'4.6'});
    await baza().query("UPDATE app_calls SET result=$2 WHERE session_id=$1 AND tool='aliexpress_shipping'",[s.id,{data:[{freightAmount:'64.73',freightCurrency:'CNY',estimatedDeliveryTime:'8-13day'}]}]);
    const checked=await validateResult(s,{...common,suppliers:[o]});
    expect(checked.status).toBe('completed');
    expect(checked.result.selected_product as any).toMatchObject({mode:'exact',total_unknown:true,shipping_currency:'CNY'});
  });

  // Stan jest podstawą zamówienia, potem łączny koszt, potem opinie; potwierdzony niski stan nie wymusza ponownego szukania.
  it('szukanie od nowa: stan i dostawa tylko z tego szukania — odczyt z poprzedniego nie wystarcza',async()=>{
    const before=await session();
    const o=await offer(before,{id:'1005000000000071',skus:[{sku:'71',label:'Grey',price:'4.00',stock:40}],pick:'71',orders:3000,rating:'4.8'});
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[before.id]);
    const again=await session();
    const stale=await validateResult(again,{...common,suppliers:[o],recommended_supplier_url:o.url});
    expect(stale.status).toBe('partial');
    expect(stale.result.selected_product).toBeNull();
    const missing=(stale.result.missing_requirements as string[]).join('\n');
    expect(missing).toContain('stan i cenę wariantu sprawdzono tylko w poprzednim szukaniu — sprawdź je teraz przez aliexpress_variants');
    expect(missing).toContain('dostawę do Polski sprawdzono tylko w poprzednim szukaniu');
    // Świeży odczyt w tym szukaniu: ta sama oferta przechodzi, a zapisany wariant i chwila odczytu są z niego (nie z archiwum).
    await seedCall(again,'aliexpress_variants',{product_id:o.product_id},{data:{variants:[{skuId:'71',label:'Grey',offerSalePrice:'4.00',currency:'USD',imageUrl:'https://ae.example.com/1005000000000071-71.jpg',stock:25,saleable:true}]}});
    await seedCall(again,'aliexpress_shipping',{product_id:o.product_id,sku_id:'71'},{data:[{freightAmount:'1.00',freightCurrency:'USD',estimatedDeliveryTime:'7-12day'}]});
    const fresh=await validateResult(again,{...common,suppliers:[o],recommended_supplier_url:o.url});
    expect(fresh.status).toBe('completed');
    expect((fresh.result.selected_product as any).variant).toMatchObject({skuId:'71',stock:25});
    expect((fresh.result.selected_product as any).variants).toEqual([expect.objectContaining({skuId:'71',stock:25})]);
  });

  it('wariant z 0 sztuk odpada z powodem dla agenta, a nie samym „nie potwierdzono produktu”',async()=>{
    const s=await session();
    const o=await offer(s,{id:'1005000000000072',skus:[{sku:'72',label:'light gray 30x10cm',price:'3.00',stock:0},{sku:'73',label:'dark gray',price:'3.00',stock:39}],pick:'72',orders:5000,rating:'4.8'});
    const checked=await validateResult(s,{...common,suppliers:[o]});
    expect(checked.status).toBe('partial');
    expect(checked.result.missing_requirements).toEqual(expect.arrayContaining([expect.stringContaining('wybrany wariant „light gray 30x10cm” (SKU 72) ma 0 sztuk na AliExpress — weź wariant tej oferty z towarem albo inną aukcję')]));
  });

  it('mało sztuk przegrywa z tym samym produktem z towarem, także z większą liczbą zamówień i wskazaniem agenta',async()=>{
    const s=await session();
    const suppliers=[
      await offer(s,{id:'1005000000000074',skus:[{sku:'74',label:'Grey',price:'2.00',stock:3}],pick:'74',orders:15000,rating:'4.9'}),
      await offer(s,{id:'1005000000000075',skus:[{sku:'75',label:'Grey',price:'3.00',stock:120}],pick:'75',orders:700,rating:'4.7'}),
    ];
    const checked=await validateResult(s,{...common,suppliers,recommended_supplier_url:suppliers[0].url});
    expect(checked.status).toBe('completed');
    expect(checked.result.recommended_supplier_url).toBe(suppliers[1].url);
    expect(checked.result.warnings).toEqual(expect.arrayContaining(['Agent wskazał ofertę 1005000000000074, ale jej wariant ma tylko 3 szt. — wybrano 1005000000000075 z większym stanem.']));
    expect((checked.result.selected_product as any).red_flags.join(' ')).not.toContain('Mało sztuk');
    const listed=(checked.result.proposals as any[]).find(p=>p.product_id==='1005000000000074');
    expect(listed).toMatchObject({stock:3});expect(listed.reasons).toContain('Mało sztuk: 3 szt. wybranego wariantu.');
  });

  it('mało sztuk bez lepszej aukcji: oferta zostaje, ale czeka na decyzję operatorki',async()=>{
    const s=await session();
    const o=await offer(s,{id:'1005000000000076',skus:[{sku:'76',label:'Grey',price:'2.00',stock:4}],pick:'76',orders:15000,rating:'4.9'});
    const checked=await validateResult(s,{...common,suppliers:[o]});
    expect(checked.status).toBe('completed');
    expect((checked.result.selected_product as any).red_flags).toEqual(expect.arrayContaining([expect.stringMatching(/^Mało sztuk: wybrany wariant ma 4 szt\. na AliExpress \(mniej niż 10\)/)]));
  });
});
