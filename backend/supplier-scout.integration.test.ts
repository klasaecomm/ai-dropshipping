// Zwiad dostawcy na prawdziwym PostgreSQL: zwiad aplikacji potwierdza ten sam produkt na trzech
// aukcjach — Francja i Hiszpania nie wysyłają do PL, Chiny tak — a agent oddaje inny produkt i źródło „/api/assets/…”.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
vi.mock('./store-pricing',async(orig)=>({...(await orig() as any),nbpRates:async()=>({effective_date:'2026-11-09',rates:{USD:3.92,CNY:0.5873,EUR:4.39}})}));
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {baza,closeDb,initDb} from './db';
import {getStages,keepSupplierForOperatorLink,withoutServerSupplierKeys,KEPT_SUPPLIER_MESSAGE,LINK_CHECKS_MAX,OPERATOR_PRECHECK_SKUS,operatorOfferProblem,resumeSession,sessionRow,SUPERSEDED_MESSAGE,SUPPLIER_ARCHIVE_STAGE,tolerantResult,validateResult} from './workflow';
import {listStages} from './product-list';
import {BFF,commerceEnv,routeFetch} from './test-fixtures/commerce';
import {saveAsset} from './assets';
import {interpretListingMatch,listingImages,LISTING_MATCH_VERSION} from './supplier-match';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000c1';
const searchId='00000000-0000-4000-8000-0000000000c2';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
const FR='1005000000500240',ES='1005000000500200',CN='1005000000500210',OTHER='1005000000500160';
const seed=async(s:any,tool:string,args:any,result:any)=>(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,$2,$3,$4,'complete',$5,now()) RETURNING *",[s.id,tool,randomUUID(),args,result])).rows[0];
let assetDir='';

const variants:Record<string,any[]>={
  [FR]:[{skuId:'12000000000500270',label:'france / type b / One Size',imageUrl:'https://ae01.alicdn.com/kf/fr-green.jpg',stock:66,saleable:true,offerSalePrice:49.90,currency:'USD'}],
  [ES]:[{skuId:'12000000000500220',label:'spain / type b / One Size',imageUrl:'https://ae01.alicdn.com/kf/es-green.jpg',stock:8,saleable:true,offerSalePrice:52.90,currency:'USD'}],
  [CN]:[{skuId:'12000000000500250',label:'standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/basic.jpg',stock:999,saleable:true,offerSalePrice:39.90,currency:'USD'},
    {skuId:'12000000000500230',label:'Basic standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/green.jpg',stock:999,saleable:true,offerSalePrice:29.90,currency:'USD'}],
};
async function session(){
  return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok',landing_page:'https://www.aliexpress.com/item/1005000000500150.html'},options:{},previous:{}}])).rows[0];
}
/** Odczyty zwiadu: porównanie całej aukcji, warianty, opinie, dostawa do PL (FR/ES: no_route). */
async function scout(s:any,{markets=['PL'] as string[],modelOnly=[] as string[]}={}){
  for(const [id,ours] of [[FR,'12000000000500270'],[ES,'12000000000500220'],[CN,'12000000000500230']] as const){
    const v=variants[id];const images=listingImages(v,[],3);const nums=images.filter(i=>i.sku_ids.includes(ours)).map(i=>i.n);
    const model=modelOnly.includes(id);
    await seed(s,'compare_listing',{product_id:id,match_version:LISTING_MATCH_VERSION},{match:interpretListingMatch({same_product:true,our_variant_images:model?[]:nums,same_model_images:model?nums:[],note:model?'Ten sam model, wzór Mikołaja.':'Ten sam szlafrok z kapturem Grincha.'},images,v,id,2),variants:v});
    await seed(s,'aliexpress_variants',{product_id:id},{data:{aliExpressProductId:id,variants:v}});
    await seed(s,'aliexpress_product_details',{product_id:id},{data:{productId:id,title:`Szlafrok ${id}`,ordersCount:0,averageRating:0,reviewCount:0}});
    const origin=id===FR?'FR':id===ES?'ES':'CN';
    for(const country of markets){
      const args={product_id:id,sku_id:ours,ship_from_country:origin,...(country==='PL'?{}:{country})};
      const ok=origin==='CN'?country==='PL':origin===country;
      await seed(s,'aliexpress_shipping',args,ok?{data:[{serviceName:'CAINIAO_STANDARD_SG_AIR',freightAmount:137.42,freightCurrency:'CNY',estimatedDeliveryTime:'9-16day',errorCode:'0'}],deliverable:true}
        :{data:[],deliverable:false,no_route:{country,ship_from:origin,reason:`AliExpress nie wysyła tego wariantu do ${country} z magazynu ${origin}`}});
    }
  }
  await seed(s,'aliexpress_image_search',{asset_id:'ref'},{data:{products:[FR,CN,ES].map((id,i)=>({productId:id,similarity:String(0.95-i*0.03),title:`Szlafrok ${id}`}))}});
  const img=await saveAsset(productId,s.id,{bytes:Buffer.concat([png,Buffer.from('green')]),name:'cn-green.png',mimeType:'image/png',kind:'source',sourceUrl:'https://ae01.alicdn.com/kf/green.jpg'});
  const details=await saveAsset(productId,s.id,{bytes:'{"cn":1}',name:'cn.json',mimeType:'application/json',kind:'document'});
  await seed(s,'archive_aliexpress_product',{product_id:CN,sku_id:'12000000000500230'},{ready:true,product_id:CN,sku_id:'12000000000500230',details_asset_id:details.id,selected_image_asset_id:img.id,assets:[img],details:{title:'Christmas Cloak'}});
}
const agent={summary:'Przywrócono sprawdzoną ofertę.',warnings:[{nie:'tekst'}],sources:[{url:'https://www.aliexpress.com/item/1005000000500160.html',title:'AliExpress'},{url:'/api/assets/d1000015-0000-4000-9000-000000000015',title:'archiwum'}],
  suppliers:[{url:`https://www.aliexpress.com/item/${OTHER}.html`,product_id:OTHER,sku_id:'12000000000500210',exact_match:false,same_use_case:true},{url:'/api/assets/x',name:'zły wpis'}],recommended_supplier_url:`https://www.aliexpress.com/item/${OTHER}.html`};

describe.skipIf(!enabled)('Dostawca: zwiad aplikacji i kraje produktu (szlafrok świąteczny)',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;assetDir=await mkdtemp(join(tmpdir(),'ai-supplier-scout-'));process.env.ASSET_DIR=assetDir;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,product_markets,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,94,'szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});

  it('agent oddał inny szlafrok i złe źródło — etap i tak wybiera aukcję z Chin z naszym wariantem; FR i ES z powodem „nie wysyła do Polski”',async()=>{
    await baza().query("INSERT INTO product_markets(product_id,market_id) VALUES($1,'pl-PL')",[productId]);
    const s=await session();await scout(s);
    const checked=await validateResult(s,structuredClone(agent));
    expect(checked.status).toBe('completed');
    expect(checked.result.recommended_supplier_url).toBe(`https://www.aliexpress.com/item/${CN}.html`);
    expect((checked.result.selected_product as any).variant.skuId).toBe('12000000000500230');
    expect((checked.result.sources as any[]).map(x=>x.url)).toEqual(['https://www.aliexpress.com/item/1005000000500160.html']);
    expect((checked.result.warnings as string[]).join(' ')).toContain('Pominięto wpis dostawcy spoza AliExpress');
    const proposals=checked.result.proposals as any[];
    const fr=proposals.find(p=>p.product_id===FR);
    expect(fr).toMatchObject({no_route:{country:'PL',ship_from:'FR'},our_variant:true});
    expect(fr.reasons.join(' ')).toContain('nie wysyła tego wariantu do Polski (magazyn FR)');
    expect(proposals.find(p=>p.product_id===CN)).toMatchObject({selected:true,our_variant:true,no_route:null});
  });
  it('bez aukcji, która dowozi do PL: etap mówi wprost, które aukcje z tym produktem nie wysyłają do Polski',async()=>{
    const s=await session();await scout(s);
    await baza().query("DELETE FROM app_calls WHERE session_id=$1 AND arguments->>'product_id'=$2",[s.id,CN]);
    const checked=await validateResult(s,{summary:'Nic.',warnings:[],sources:[],suppliers:[]});
    expect(checked.status).not.toBe('completed');
    const missing=(checked.result.missing_requirements as string[]).join(' ');
    expect(missing).toContain(`${FR} (magazyn FR)`);expect(missing).toContain('nie wysyłają do Polski');
  });
  it('produkt w PL i we Francji: wybrana aukcja z Chin, uwaga o braku dostawy do Francji',async()=>{
    // Polska dodana pierwsza — rynek główny (productMainMarket: pierwszy rynek produktu), Francja potem.
    await baza().query("INSERT INTO product_markets(product_id,market_id,added_at) VALUES($1,'pl-PL',now()-interval '1 day'),($1,'fr-FR',now())",[productId]);
    const s=await session();await scout(s,{markets:['PL','FR']});
    const checked=await validateResult(s,structuredClone(agent));
    expect(checked.status).toBe('completed');
    expect(checked.result.recommended_supplier_url).toBe(`https://www.aliexpress.com/item/${CN}.html`);
    expect((checked.result.selected_product as any).market_routes).toEqual([{country:'PL',state:'ok'},{country:'FR',state:'no_route',time:null}]);
    expect((checked.result.warnings as string[]).join(' ')).toContain('Wybrana oferta nie wysyła do Francji');
  });
});

describe.skipIf(!enabled)('Dostawca: link operatorki z magazynu, który nie dowozi',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  it('link operatorki z FR: powód wprost, jej oferta pierwsza na liście („Twój link”), aukcja z Chin do wzięcia',async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,product_markets,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,94,'szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    // Poprzednie szukanie zostawiło listę ofert — przy odpadłym linku świeże oferty idą przed nią.
    const prior=[{url:'https://www.aliexpress.com/item/1005000000000099.html',product_id:'1005000000000099',kind:'exact',selected:false}];
    const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok'},options:{operator_offer:{url:`https://www.aliexpress.com/item/${FR}.html`,product_id:FR,sku_id:null}},previous:{supplier:{proposals:prior}}}])).rows[0];
    await scout(s);
    const checked=await validateResult(s,{summary:'Sprawdzono.',warnings:[],sources:[],suppliers:[{url:`https://www.aliexpress.com/item/${FR}.html`,product_id:FR,sku_id:'12000000000500270',exact_match:true}]});
    expect(checked.result.recommended_supplier_url).toBeNull();
    expect((checked.result.missing_requirements as string[]).join(' ')).toContain('nie wysyła tego wariantu do Polski (magazyn FR)');
    const proposals=checked.result.proposals as any[];
    expect(proposals[0]).toMatchObject({product_id:FR,operator:true,no_route:{ship_from:'FR'}});
    expect(proposals.find(p=>p.product_id===CN)).toMatchObject({no_route:null,our_variant:true});
    expect(proposals.at(-1)?.product_id).toBe('1005000000000099');
  });
});

describe.skipIf(!enabled)('Dostawca: link operatorki odpada, a dostawca już jest — zapis sprawdzenia linku',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  // Odrzucony link operatorki nie może zostawiać etapu „Częściowy wynik” i listy „bez potwierdzonej oferty”, gdy dostawca jest wybrany.
  const CN_SKU='12000000000500230',OTHER_SKU='12000000000500250';
  const ready=(extra:any={})=>({selected_product:{ready:true,product_id:CN,sku_id:CN_SKU,url:`https://www.aliexpress.com/item/${CN}.html`,price:29.90,currency:'USD',...extra},
    recommended_supplier_url:`https://www.aliexpress.com/item/${CN}.html`,proposals:[{url:`https://www.aliexpress.com/item/${CN}.html`,product_id:CN,sku_id:CN_SKU,kind:'exact',selected:true}],missing_requirements:[],warnings:[]});
  async function setup(current:any,offer:{product_id:string;sku_id:string|null}={product_id:FR,sku_id:'12000000000500270'}){
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,product_markets,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,94,'szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    const cur=current?(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now()-interval '1 hour',now()-interval '2 hours') RETURNING id",[randomUUID(),productId,current])).rows[0].id:null;
    const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok'},options:{operator_offer:{url:`https://www.aliexpress.com/item/${offer.product_id}.html`,...offer}}}])).rows[0];
    return {s,cur};
  }
  const row=async(id:string)=>(await baza().query('SELECT stage,status,message,result FROM app_sessions WHERE id=$1',[id])).rows[0];
  it('link z FR odrzucony przez aplikację: obecny wybór zostaje tą samą sesją z powodem, sprawdzenie linku to osobny zapis poza etapem',async()=>{
    const {s,cur}=await setup(ready());
    await scout(s);
    const text=`Oferta ${FR}: AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — zamówień od sklepów, takich jak nasze, z tego magazynu do Polski nie przyjmuje, choć strona może pokazywać klientom dostawę.`;
    const problem={text,scope:'variant' as const};
    expect(await keepSupplierForOperatorLink(s,problem,{summary:'x'})).toBe(true);
    const check=await row(s.id);
    expect(check).toMatchObject({stage:SUPPLIER_ARCHIVE_STAGE,status:'completed',message:KEPT_SUPPLIER_MESSAGE});
    expect(check.result).toMatchObject({kept_supplier_session_id:cur,link_check:{product_id:FR,sku_id:'12000000000500270',scope:'variant',session_id:s.id}});
    const current=await row(cur!);
    expect(current.result.selected_product).toEqual(ready().selected_product);
    expect(current.result.link_checks).toEqual([expect.objectContaining({product_id:FR,url:`https://www.aliexpress.com/item/${FR}.html`,problem:text,scope:'variant'})]);
    expect(current.result.operator_check).toBeUndefined();
    // Etap „supplier” to dalej obecny wybór — bez „Częściowego wyniku”; odczyty sprawdzenia linku zostają przy jego zapisie.
    const stage=(await getStages(productId)).find((x:any)=>x.key==='supplier')!;
    expect(stage).toMatchObject({status:'completed',session_id:cur});
    expect((await baza().query('SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1',[s.id])).rows[0].n).toBeGreaterThan(0);
  });
  it('bez zachowania: brak dostawcy, jego oferta niedostępna, najnowsza ukończona bez wyboru, problem obecnego wyboru, sesja już nie trwa',async()=>{
    const cases:[any,any,{text:string;scope:'listing'|'variant'}][]=[
      [null,undefined,{text:'x',scope:'variant'}],
      [ready({offer_refresh:{status:'unavailable',reason:'offer_gone',problem:'Aukcja zniknęła z AliExpress.',at:'2026-11-09T12:00:00Z'}}),undefined,{text:'x',scope:'variant'}],
      [ready(),{product_id:CN,sku_id:CN_SKU},{text:'wskazany wariant nie ma towaru',scope:'variant'}],
      [ready(),{product_id:CN,sku_id:null},{text:'AliExpress nie wysyła żadnego wariantu tej aukcji',scope:'listing'}],
      [ready(),{product_id:CN,sku_id:OTHER_SKU},{text:`Oferta ${CN}: aukcja zniknęła z AliExpress`,scope:'listing'}],
    ];
    for(const [current,offer,problem] of cases){
      const {s,cur}=await setup(current,offer);
      expect(await keepSupplierForOperatorLink(s,problem,{})).toBe(false);
      expect(await row(s.id)).toMatchObject({stage:'supplier',status:'running'});
      if(cur)expect((await row(cur)).result.link_checks).toBeUndefined();
    }
    // Starsza gotowa sesja nie wraca jako dostawca, gdy najnowsza ukończona nie ma wyboru.
    const {s,cur}=await setup(ready());
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now(),now()-interval '30 minutes')",[randomUUID(),productId,{selected_product:{ready:false},missing_requirements:[]}]);
    expect(await keepSupplierForOperatorLink(s,{text:'x',scope:'variant'},{})).toBe(false);
    expect((await row(cur!)).result.link_checks).toBeUndefined();
    // Sesja już nie trwa (anulowana): nic się nie zmienia, także obecny wybór.
    const stopped=await setup(ready());
    await baza().query("UPDATE app_sessions SET status='cancelled' WHERE id=$1",[stopped.s.id]);
    expect(await keepSupplierForOperatorLink(stopped.s,{text:'x',scope:'variant'},{})).toBe(false);
    expect((await row(stopped.cur!)).result.link_checks).toBeUndefined();
  });
  it('wyprzedany inny wariant obecnej aukcji: obecny wariant zostaje, powód przy obecnym wyborze',async()=>{
    const {s,cur}=await setup(ready(),{product_id:CN,sku_id:OTHER_SKU});
    expect(await keepSupplierForOperatorLink(s,{text:`Oferta ${CN}: wskazany wariant „standard” nie ma towaru.`,scope:'variant'},{})).toBe(true);
    expect((await row(cur!)).result).toMatchObject({selected_product:{sku_id:CN_SKU},link_checks:[{product_id:CN,sku_id:OTHER_SKU}]});
  });
  it('równoczesne zapisy do obecnego wyboru (odświeżenie oferty, akceptacja, wybór wysyłki) i powód linku: wszystkie zostają',async()=>{
    for(let round=0;round<5;round++){
      const {s,cur}=await setup(ready());
      // Osobne połączenia z puli naraz: zapis powodu linku (transakcja z blokadą) i trzy zapisy innych kluczy obecnego wyboru.
      const [kept]=await Promise.all([
        keepSupplierForOperatorLink(s,{text:'nie wysyła do Polski',scope:'variant'},{}),
        // Odświeżenie „dostępna” (przy „niedostępna” zachowania słusznie nie ma — patrz test bez zachowania).
        baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,offer_refresh}',$2::jsonb) WHERE id=$1",[cur,JSON.stringify({status:'available',at:'2026-11-09T19:00:00Z'})]),
        baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,red_flags_accepted}',$2::jsonb) WHERE id=$1",[cur,JSON.stringify({by:'operator'})]),
        baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,shipping_choice}',$2::jsonb) WHERE id=$1",[cur,JSON.stringify({service:'CAINIAO_STANDARD'})])]);
      expect(kept).toBe(true);
      const r=(await row(cur!)).result;
      expect(r.link_checks[0].problem).toBe('nie wysyła do Polski');
      expect(r.selected_product).toMatchObject({offer_refresh:{status:'available'},red_flags_accepted:{by:'operator'},shipping_choice:{service:'CAINIAO_STANDARD'}});
    }
  });
  it('nieudane próby po obecnym wyborze idą do archiwum razem ze sprawdzeniem: etap „Gotowe”, bez samoczynnego wznowienia',async()=>{
    const {s,cur}=await setup(ready());
    // Nieudane „Szukaj od nowa” (z zaplanowanym ponowieniem) i wcześniejszy zły link — obie po obecnym wyborze.
    const failed=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,error,next_auto_retry_at,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','failed',NULL,'przeciążenie',now()+interval '5 minutes',now(),now()-interval '40 minutes') RETURNING id",[randomUUID(),productId])).rows[0].id;
    const partial=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','partial',$3,now(),now()-interval '20 minutes') RETURNING id",[randomUUID(),productId,{missing_requirements:['x'],proposals:[]}])).rows[0].id;
    // Próba sprzed obecnego wyboru zostaje, jak była.
    const older=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','partial','{}',now(),now()-interval '3 hours') RETURNING id",[randomUUID(),productId])).rows[0].id;
    expect(await keepSupplierForOperatorLink(s,{text:'nie wysyła do Polski',scope:'variant'},{})).toBe(true);
    for(const id of [failed,partial])expect(await baza().query('SELECT stage,status,message,next_auto_retry_at FROM app_sessions WHERE id=$1',[id]).then(r=>r.rows[0])).toMatchObject({stage:SUPPLIER_ARCHIVE_STAGE,status:'cancelled',message:SUPERSEDED_MESSAGE,next_auto_retry_at:null});
    expect((await row(older)).stage).toBe('supplier');
    expect((await row(s.id)).result.superseded_session_ids.sort()).toEqual([failed,partial].sort());
    // Poprzedni stan zastąpionych prób zostaje w zapisie sprawdzenia (ślad: na czym padły).
    expect((await row(s.id)).result.superseded.map((x:any)=>x.status).sort()).toEqual(['failed','partial']);
    expect((await getStages(productId)).find((x:any)=>x.key==='supplier')).toMatchObject({status:'completed',session_id:cur});
    const listed=(await listStages([{id:productId}])).get(productId)!.find((x:any)=>x.key==='supplier');
    expect(listed).toMatchObject({status:'completed',session_id:cur});
    // Kandydat do automatycznego wznowienia: porażka etapu „supplier” bez nowszej sesji — nie ma żadnej.
    expect((await baza().query("SELECT count(*)::int AS n FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status IN ('failed','interrupted','partial') AND created_at>(SELECT created_at FROM app_sessions WHERE id=$2)",[productId,cur])).rows[0].n).toBe(0);
  });
  it('próba po obecnym wyborze z nierozliczoną płatną operacją: bez zmian (zwykła ścieżka)',async()=>{
    const {s,cur}=await setup(ready());
    const mid=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','failed',now(),now()-interval '20 minutes') RETURNING id",[randomUUID(),productId])).rows[0].id;
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,paid) VALUES($1,'stage_agent',$2,'{}','uncertain',true)",[mid,randomUUID()]);
    expect(await keepSupplierForOperatorLink(s,{text:'x',scope:'variant'},{})).toBe(false);
    expect(await row(mid)).toMatchObject({stage:'supplier',status:'failed'});
    expect((await row(cur!)).result.link_checks).toBeUndefined();
    expect(await row(s.id)).toMatchObject({stage:'supplier',status:'running'});
  });
  it('archiwum dostawcy w bazie tylko zakończone (nie trafi do kolejki)',async()=>{
    await setup(ready());
    await expect(baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,$3,'t','t','{}','queued')",[randomUUID(),productId,SUPPLIER_ARCHIVE_STAGE])).rejects.toMatchObject({code:'23514'});
  });
  it('wynik agenta nie niesie zapisów serwera (odrzucone linki, archiwum) — nie da się podrobić notki ani ukryć ofert',async()=>{
    const fake={summary:'x',suppliers:[],link_checks:[{product_id:'1',url:'https://evil.example/login',checked_at:new Date().toISOString(),problem:'Aukcja zniknęła z AliExpress.'}],
      operator_check:{product_id:'2'},link_check:{},kept_supplier_from:'a',kept_supplier_session_id:'b',superseded_session_ids:['c']};
    expect(withoutServerSupplierKeys(fake)).toEqual({summary:'x',suppliers:[]});
    expect(withoutServerSupplierKeys(null)).toBeNull();
  });
  it('równoległa rezerwacja płatnej operacji w sesji sprawdzenia: archiwizacja czeka na nią i rezygnuje',async()=>{
    const {s,cur}=await setup(ready());
    const other=await baza().connect();
    try{
      await other.query('BEGIN');
      await other.query('SELECT id FROM app_sessions WHERE id=$1 FOR UPDATE',[s.id]);
      await other.query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,paid) VALUES($1,'stage_agent',$2,'{}','reserved',true)",[s.id,randomUUID()]);
      const pending=keepSupplierForOperatorLink(s,{text:'nie wysyła do Polski',scope:'variant'},{});
      await new Promise(r=>setTimeout(r,300));
      await other.query('COMMIT');
      expect(await pending).toBe(false);
    }finally{other.release();}
    expect(await row(s.id)).toMatchObject({stage:'supplier',status:'running'});
    expect((await row(cur!)).result.link_checks).toBeUndefined();
  });
  it('ten sam zły link kilka razy: jeden wpis (najnowszy), inne odrzucone oferty zostają',async()=>{
    const first=await setup(ready());const cur=first.cur;
    const offers=[[FR,'12000000000500270'],[ES,'12000000000500220'],[FR,'12000000000500270'],[FR,'12000000000500270']];
    for(const [i,[pid,sku]] of offers.entries()){
      const s=i===0?first.s:(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok'},options:{operator_offer:{url:`https://www.aliexpress.com/item/${pid}.html`,product_id:pid,sku_id:sku}}}])).rows[0];
      expect(await keepSupplierForOperatorLink(s,{text:`powód ${i}`,scope:'variant'},{})).toBe(true);
    }
    expect((await row(cur!)).result.link_checks.map((c:any)=>[c.product_id,c.problem])).toEqual([[FR,'powód 3'],[ES,'powód 1']]);
  });
  it('kolejne złe linki: lista przy obecnym wyborze (najnowsze pierwsze, do limitu), dawny operator_check kopii z pierwszej wersji nietknięty',async()=>{
    const legacy={product_id:'1005000000000077',problem:'nie wysyła do Polski',checked_at:'2026-11-09T15:17:00Z'};
    const first=await setup({...ready(),kept_supplier_from:'00000000-0000-4000-8000-0000000000aa',operator_check:legacy});const cur=first.cur;
    for(let i=0;i<LINK_CHECKS_MAX+2;i++){
      // Jedna aktywna sesja etapu naraz: kolejny link dopiero po zapisaniu poprzedniego.
      const s=i===0?first.s:(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok'},options:{operator_offer:{url:`https://www.aliexpress.com/item/${FR}.html`,product_id:FR,sku_id:`1200000009426${8000+i}`}}}])).rows[0];
      expect(await keepSupplierForOperatorLink(s,{text:`powód ${i}`,scope:'variant'},{})).toBe(true);
    }
    const r=(await row(cur!)).result;
    expect(r.operator_check).toEqual(legacy);
    expect(r.link_checks.map((c:any)=>c.problem)).toEqual(Array.from({length:LINK_CHECKS_MAX},(_,k)=>`powód ${LINK_CHECKS_MAX+1-k}`));
  });
  it('nierozliczona operacja samej sesji sprawdzenia: bez zmian (zostaje na etapie)',async()=>{
    const {s,cur}=await setup(ready());
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,paid) VALUES($1,'compare_source_media',$2,'{}','uncertain',true)",[s.id,randomUUID()]);
    expect(await keepSupplierForOperatorLink(s,{text:'nie wysyła do Polski',scope:'variant'},{})).toBe(false);
    expect(await row(s.id)).toMatchObject({stage:'supplier',status:'running'});
    expect((await row(cur!)).result.link_checks).toBeUndefined();
  });
  it('próba w archiwum: bez wznowienia, czytelna odmowa',async()=>{
    const {s,cur}=await setup(ready());
    const partial=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at,created_at) VALUES($1,$2,'supplier','t','t','{}','partial',$3,now(),now()-interval '20 minutes') RETURNING id",[randomUUID(),productId,{missing_requirements:['x']}])).rows[0].id;
    expect(await keepSupplierForOperatorLink(s,{text:'nie wysyła do Polski',scope:'variant'},{})).toBe(true);
    const archived=(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[partial])).rows[0];
    expect(sessionRow(archived).can_resume).toBe(false);
    await expect(resumeSession(partial)).rejects.toThrow(SUPERSEDED_MESSAGE);
    expect(cur).toBeTruthy();
  });
  it('migracja: zapisy sprawdzenia linku z wcześniejszej wersji przechodzą do archiwum',async()=>{
    await setup(ready());
    await baza().query('ALTER TABLE app_sessions DROP CONSTRAINT app_sessions_supplier_archive_done');
    await baza().query('ALTER TABLE app_sessions DROP CONSTRAINT app_sessions_stage_check');
    await baza().query("ALTER TABLE app_sessions ADD CONSTRAINT app_sessions_stage_check CHECK(stage IN ('ads','store','supplier','research','brand','media','creatives','own','page','supplier_check'))");
    const old=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier_check','t','t','{}','completed','{}',now()) RETURNING id",[randomUUID(),productId])).rows[0].id;
    await initDb({force:true});
    expect((await row(old)).stage).toBe(SUPPLIER_ARCHIVE_STAGE);
    await expect(baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier_check','t','t','{}','completed')",[randomUUID(),productId])).rejects.toMatchObject({code:'23514'});
  });
});

describe.skipIf(!enabled)('Dostawca: wstępne sprawdzenie linku operatorki (operatorOfferProblem)',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
  const NOROUTE={status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress shipping options request rejected: queryShippingOptionForItem(forBuyer方法内) return null',upstreamStatus:502};
  const NOADDR={status:'ALIEXPRESS_UPSTREAM_ERROR',message:'AliExpress delivery options request rejected: 505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS',upstreamStatus:502};
  const sku=(n:number)=>`1200000009426${String(8800+n)}`;
  const v=(id:string,label:string,o:any={})=>({skuId:id,label,stock:66,saleable:true,offerSalePrice:50,currency:'USD',...o});
  async function check(variantsList:any[]|null,wanted:string|null,ships:string[],details:any={productId:FR,title:'Robe',imageUrls:['x']},answered:string=FR){
    commerceEnv(vi);
    vi.stubGlobal('fetch',routeFetch({[`${BFF}/bff/aliexpress/products/`]:c=>{
      const inUrl=c.url.match(/variants\/(\d+)\//)?.[1];const ok=!!inUrl&&ships.includes(inUrl);
      if(c.url.includes('/shipping-options'))return ok?Response.json([{serviceName:'CAINIAO_STANDARD',freightAmount:10,freightCurrency:'USD',estimatedDeliveryTime:'9-16day',errorCode:'0'}]):Response.json(NOROUTE,{status:502});
      if(c.url.includes('/delivery-options'))return ok?Response.json([]):Response.json(NOADDR,{status:502});
      if(c.url.includes('/details'))return Response.json(details);
      // null — chwilowa awaria odczytu wariantów (502).
      return variantsList?Response.json({aliExpressProductId:answered,variants:variantsList}):Response.json({status:'ALIEXPRESS_UPSTREAM_ERROR',message:'timeout'},{status:502});
    }}).fetch);
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,product_markets,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,94,'szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok'},options:{operator_offer:{url:`https://www.aliexpress.com/item/${FR}.html`,product_id:FR,sku_id:wanted}}}])).rows[0];
    return operatorOfferProblem(s,'PL');
  }
  const shipped=async()=>(await baza().query("SELECT arguments->>'sku_id' AS sku,status FROM app_calls WHERE tool='aliexpress_shipping' ORDER BY created_at")).rows;
  it('bez wskazanego wariantu: FR bez dostawy nie przekreśla wariantu z Chin; nieznany stan to nie brak towaru',async()=>{
    expect(await check([v(sku(1),'france / green / One Size'),v(sku(2),'China / green / One Size',{stock:null})],null,[sku(2)])).toBeNull();
    expect(await shipped()).toEqual([{sku:sku(1),status:'complete'},{sku:sku(2),status:'complete'}]);
  });
  it('bez wskazanego wariantu: dwa SKU z tego samego magazynu — odmowa dla pierwszego nie przesądza o drugim',async()=>{
    expect(await check([v(sku(1),'China / green / One Size'),v(sku(2),'China / red / One Size')],null,[sku(2)])).toBeNull();
  });
  it('bez wskazanego wariantu: żaden wariant nie dowozi — powód z magazynami',async()=>{
    const why=await check([v(sku(1),'france / green / One Size'),v(sku(2),'spain / green / One Size')],null,[]);
    expect(why?.text).toContain('nie wysyła żadnego wariantu tej aukcji do Polski (magazyn FR, ES)');
    expect(why?.scope).toBe('listing');
  });
  it('wskazany wariant z FR: „nie wysyła tego wariantu”, choć inny wariant aukcji dowozi',async()=>{
    const why=await check([v(sku(1),'france / green / One Size'),v(sku(2),'China / green / One Size')],sku(1),[sku(2)]);
    expect(why?.text).toContain('nie wysyła tego wariantu „france / green / One Size” do Polski (magazyn FR)');
    expect(why?.scope).toBe('variant');
  });
  it('te same reguły co odświeżanie oferty: warianty innej aukcji i pusty stan to brak wyroku',async()=>{
    // AliExpress odpowiada wariantami innej aukcji — nie „wariantu nie ma już”.
    commerceEnv(vi);
    expect(await check([v(sku(9),'China / x / One Size')],sku(1),[],undefined,'1005000000000999')).toBeNull();
    // Pusty stan wskazanego wariantu to stan nieznany, nie „nie ma towaru” — wariant z Chin dowozi, więc wyroku nie ma.
    expect(await check([v(sku(1),'China / green / One Size',{stock:''})],sku(1),[sku(1)])).toBeNull();
  });
  it('pusta lista wariantów albo błąd odczytu: „zniknęła” tylko przy pustych danych oferty',async()=>{
    expect(await check(null,null,[])).toBeNull();
    expect(await check([],null,[])).toBeNull();
    expect(await check([],null,[],{productId:FR,title:'',imageUrls:[],variants:[]})).toEqual({text:'aukcja zniknęła z AliExpress (AliExpress nie zwraca żadnego wariantu)',scope:'listing'});
  });
  it('więcej wariantów niż limit sprawdzenia: bez rozstrzygania przed szukaniem (zwykła ścieżka)',async()=>{
    const many=Array.from({length:OPERATOR_PRECHECK_SKUS+1},(_,i)=>v(sku(i+1),'france / c / One Size'));
    expect(await check(many,null,[])).toBeNull();
    expect(await shipped()).toEqual([]);
  });
});

describe.skipIf(!enabled)('Dostawca: stary link do usuniętej aukcji',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  it('aukcja zniknęła: powód wprost, bez „Biorę tę ofertę”; nasz wzór z towarem przed aukcjami z zamówieniami w innym wzorze',async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,product_markets,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,94,'szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    const GONE='1005000000500150';
    const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t',$3,'running') RETURNING *",[randomUUID(),productId,{product:{name:'szlafrok'},options:{operator_offer:{url:`https://www.aliexpress.com/item/${GONE}.html`,product_id:GONE,sku_id:'12000000000500200'}},previous:{}}])).rows[0];
    await seed(s,'aliexpress_variants',{product_id:GONE},{data:{aliExpressProductId:GONE,variants:[]}});
    // Ta sama aukcja czytana już w poprzednim szukaniu (drugi test tego samego linku) — bez „sprawdzono tylko w poprzednim szukaniu”.
    const before=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t','{}','partial') RETURNING *",[randomUUID(),productId])).rows[0];
    await seed(before,'aliexpress_variants',{product_id:GONE},{data:{aliExpressProductId:GONE,variants:[]}});
    await scout(s,{modelOnly:[]});
    // Cztery aukcje innego wzoru z zamówieniami — kiedyś wypychały z piątki aukcję z naszym wzorem i 0 zamówień.
    for(const n of [1,2,3,4]){const id=`100501300000000${n}`;const v=[{skuId:`m${n}`,label:'Santa',imageUrl:`https://ae01.alicdn.com/kf/m${n}.jpg`,stock:500,saleable:true,offerSalePrice:40,currency:'USD'}];
      const images=listingImages(v,[],3);
      await seed(s,'compare_listing',{product_id:id,match_version:LISTING_MATCH_VERSION},{match:interpretListingMatch({same_product:true,our_variant_images:[],same_model_images:[3],note:'Mikołaj.'},images,v,id,2),variants:v});
      await seed(s,'aliexpress_variants',{product_id:id},{data:{aliExpressProductId:id,variants:v}});
      await seed(s,'aliexpress_product_details',{product_id:id},{data:{productId:id,title:`Mikołaj ${n}`,ordersCount:500*n,averageRating:4.8,reviewCount:50}});
      await seed(s,'aliexpress_shipping',{product_id:id,sku_id:`m${n}`,ship_from_country:'CN'},{data:[{serviceName:'CAINIAO_STANDARD',freightAmount:10,freightCurrency:'USD',estimatedDeliveryTime:'10-14day',errorCode:'0'}],deliverable:true});}
    const checked=await validateResult(s,{summary:'Sprawdzono.',warnings:[],sources:[],suppliers:[{url:`https://www.aliexpress.com/item/${GONE}.html`,product_id:GONE,sku_id:'12000000000500200',exact_match:true}]});
    expect((checked.result.missing_requirements as string[]).join(' ')).toContain('aukcja zniknęła z AliExpress');
    expect((checked.result.missing_requirements as string[]).join(' ')).not.toContain('brak potwierdzonego SKU');
    expect((checked.result.missing_requirements as string[]).join(' ')).not.toContain('tylko w poprzednim szukaniu');
    const proposals=checked.result.proposals as any[];
    expect(proposals[0]).toMatchObject({product_id:GONE,operator:true,gone:true});
    expect(proposals[1]).toMatchObject({product_id:CN,our_variant:true});
  });
});

describe.skipIf(!enabled)('Dostawca: inny wzór tego samego modelu',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  it('jedyna aukcja z dostawą do PL ma ten sam model w innym wzorze: wybór z zastrzeżeniem do akceptacji operatorki',async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,product_markets,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,94,'szlafrok','s','s','example.com/s','https://example.com/s','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    const s=await session();await scout(s,{modelOnly:[CN]});
    const checked=await validateResult(s,{summary:'Nic.',warnings:[],sources:[],suppliers:[]});
    expect(checked.result.recommended_supplier_url).toBe(`https://www.aliexpress.com/item/${CN}.html`);
    expect((checked.result.selected_product as any).red_flags.join(' ')).toContain('Inny wzór niż nasz');
    expect((checked.result.proposals as any[]).find(p=>p.product_id===CN)).toMatchObject({our_variant:false});
  });
});

describe('tolerantResult',()=>{
  it('źródło bez pełnego adresu odpada zamiast wywracać cały etap; ostrzeżenia to tekst; brak podsumowania nie blokuje',()=>{
    expect(tolerantResult({sources:[{url:'/api/assets/1',title:'a'},{url:'https://x.pl/a'}],warnings:['a',{b:1},null],summary:''}))
      .toEqual({sources:[{url:'https://x.pl/a',title:'x.pl'}],warnings:['a','{"b":1}'],summary:'Wynik bez podsumowania agenta.'});
  });
});
