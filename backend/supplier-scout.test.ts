// Zwiad dostawcy na przykładowym scenariuszu: aukcje wskazane przez operatora z magazynów FR i ES nie dowożą do PL,
// aukcja z Chin z naszym zielonym wariantem dowozi. Bez sieci — narzędzia sesji podstawione.
import {describe,expect,it} from 'vitest';
import {doKraju,mergeSearchHits,routeOf,runScout,scoutPrompt,supplierCountriesFrom} from './supplier-scout';
import {listingImages,interpretListingMatch} from './supplier-match';

const FR='1005000000500240',ES='1005000000500200',CN='1005000000500210',OTHER='1005000000500230',NEXT='1005000000500190';
const variants:Record<string,any[]>={
  [FR]:[{skuId:'FR-green',label:'france / type b / One Size',imageUrl:'https://x/fr-green.jpg',stock:66,saleable:true,offerSalePrice:49.90,currency:'USD'}],
  [ES]:[{skuId:'ES-green',label:'spain / type b / One Size',imageUrl:'https://x/es-green.jpg',stock:8,saleable:true,offerSalePrice:52.90,currency:'USD'}],
  [CN]:[{skuId:'basic',label:'standard / One Size',imageUrl:'https://x/basic.jpg',stock:999,saleable:true,offerSalePrice:39.90,currency:'USD'},
    {skuId:'316',label:'Basic standard / One Size',imageUrl:'https://x/green.jpg',stock:999,saleable:true,offerSalePrice:29.90,currency:'USD'}],
  [OTHER]:[{skuId:'blanket',label:'Red',imageUrl:'https://x/blanket.jpg',stock:100,saleable:true,offerSalePrice:20,currency:'USD'}],
  [NEXT]:[{skuId:'style2',label:'Style 2',imageUrl:'https://x/next-green.jpg',stock:20,saleable:true,offerSalePrice:28.90,currency:'USD'}],
};
const verdict:Record<string,{same:boolean;ours:string[]}>={[FR]:{same:true,ours:['FR-green']},[ES]:{same:true,ours:['ES-green']},[CN]:{same:true,ours:['316']},[OTHER]:{same:false,ours:[]},[NEXT]:{same:true,ours:['style2']}};
const search=(ids:string[])=>({data:{products:ids.map((id,i)=>({productId:id,similarity:String(0.95-i*0.02),title:`Aukcja ${id}`,shipFrom:id===FR?'FR':id===ES?'ES':'CN',orders:'0',imageUrl:`https://x/thumb-${id}.jpg`}))}});

function fakeCall(log:any[]){
  return async(tool:string,args:any)=>{
    log.push([tool,args]);
    if(tool==='aliexpress_image_search')return search(args.image_url==='https://x/green.jpg'?[CN,NEXT]:args.image_url?[]:args.asset_id==='ref-1'?[FR,CN,ES]:[OTHER,CN]);
    if(tool==='compare_listing'){
      const v=variants[args.product_id];const images=listingImages(v,[],3);const ours=verdict[args.product_id];
      const nums=images.filter(i=>i.sku_ids.some(s=>ours.ours.includes(s))).map(i=>i.n);
      return {match:interpretListingMatch({same_product:ours.same,our_variant_images:nums,same_model_images:[],note:ours.same?'ten sam szlafrok':'koc'},images,v,args.product_id,2),variants:v};
    }
    if(tool==='triage_listings')return {keep:args.items.filter((i:any)=>verdict[i.product_id]?.same).map((i:any)=>i.product_id)};
    if(tool==='aliexpress_shipping'){
      if(args.ship_from_country!=='CN'&&args.ship_from_country!==args.country)return {data:[],deliverable:false,no_route:{country:args.country,ship_from:args.ship_from_country,reason:`AliExpress nie wysyła tego wariantu do ${args.country} z magazynu ${args.ship_from_country}`}};
      return {data:[{serviceName:'CAINIAO_STANDARD_SG_AIR',freightAmount:137.42,freightCurrency:'CNY',estimatedDeliveryTime:'9-16day',errorCode:'0'}],deliverable:true};
    }
    return {data:{}};
  };
}

describe('runScout',()=>{
  it('szlafrok: z Chin nasz wariant z dostawą do PL; FR i ES — „nie wysyła” zamiast chwilowego błędu; koc odpada',async()=>{
    const log:any[]=[];
    const s=await runScout({product_id:'p'},fakeCall(log),{references:['ref-1','ref-2'],countries:{main:'PL',all:['PL']}});
    // Druga runda: zdjęcia potwierdzonych aukcji (nasz wariant z FR i z CN) szukają dalej i znajdują kolejną aukcję z tym produktem.
    expect(log.filter(([t,a])=>t==='aliexpress_image_search'&&a.image_url).map(([,a])=>a.image_url)).toEqual(['https://x/fr-green.jpg','https://x/green.jpg']);
    expect(s.compared).toBe(5);
    expect(s.listings.find(l=>l.product_id===NEXT)).toMatchObject({same_product:true,our_variant:true,sku_id:'style2'});
    const by=(id:string)=>s.listings.find(l=>l.product_id===id)!;
    expect(by(CN)).toMatchObject({same_product:true,our_variant:true,sku_id:'316',stock:999,routes:[{country:'PL',ok:true,ship_from:'CN',sku_id:'316'}]});
    expect(by(FR)).toMatchObject({same_product:true,our_variant:true,routes:[{country:'PL',ok:false,ship_from:'FR'}]});
    expect(by(ES).routes[0]).toMatchObject({ok:false,ship_from:'ES'});
    expect(by(OTHER)).toMatchObject({same_product:false,routes:[]});
    // Dostawy nie sprawdzamy dla innego produktu ani dla wariantu z innym wzorem (czarownica), gdy jest nasz.
    expect(log.filter(([t])=>t==='aliexpress_shipping').map(([,a])=>a.sku_id)).toEqual(['FR-green','316','ES-green','style2']);
    // Świeży odczyt wariantów i opinii tylko dla tej samej rzeczy (kontrola wyniku liczy z nich stan i zamówienia).
    expect(log.filter(([t])=>t==='aliexpress_variants').map(([,a])=>a.product_id).sort()).toEqual([CN,ES,FR,NEXT].sort());
    const text=scoutPrompt(s);
    expect(text).toContain(`https://www.aliexpress.com/item/${CN}.html — NASZ WARIANT: SKU 316`);
    expect(text).toContain('PL: NIE wysyła (magazyn FR');
    expect(text).toContain('to nie jest chwilowy błąd');
  });
  it('kilka krajów produktu: trasa do każdego, najpierw magazyn w tym kraju',async()=>{
    const log:any[]=[];
    const s=await runScout({product_id:'p'},fakeCall(log),{references:['ref-1'],countries:{main:'PL',all:['PL','FR']},listings:1});
    expect(s.listings[0]).toMatchObject({product_id:FR,routes:[{country:'PL',ok:false},{country:'FR',ok:true,ship_from:'FR'}]});
  });
  it('błąd jednego kroku nie zatrzymuje zwiadu',async()=>{
    const call=fakeCall([]);
    const s=await runScout({product_id:'p'},async(tool,args)=>{if(tool==='compare_listing'&&args.product_id===FR)throw new Error('model przeciążony');return call(tool,args);},{references:['ref-1'],countries:{main:'PL',all:['PL']}});
    expect(s.errors.join(' ')).toContain(`porównanie aukcji ${FR}: model przeciążony`);
    expect(s.listings.map(l=>l.product_id)).toEqual([CN,ES,NEXT]);
  });
});

describe('pomocnicze',()=>{
  it('mergeSearchHits: jedna pozycja na aukcję, lepsze similarity wygrywa',()=>{
    const hits=mergeSearchHits([{data:{products:[{productId:CN,similarity:'0.7',skuId:'a'}]}},{data:{products:[{productId:CN,similarity:'0.9',skuId:'b'},{productId:FR,similarity:'0.8'}]}}]);
    expect(hits.map(h=>[h.productId,h.skuId])).toEqual([[CN,'b'],[FR,undefined]]);
  });
  it('routeOf: brak opcji z błędem to nie „nie wysyła”',()=>{
    expect(routeOf('PL','1','CN',null,'HTTP 502')).toMatchObject({ok:false,reason:'nie potwierdzono dostawy: HTTP 502'});
  });
  it('kraje: Polska główna, gdy jest wśród rynków; bez rynków — Polska; główny rynek sklepu wygrywa',()=>{
    expect(supplierCountriesFrom(null,[])).toEqual({main:'PL',all:['PL']});
    expect(supplierCountriesFrom(null,['de-DE','pl-PL'])).toEqual({main:'PL',all:['PL','DE']});
    expect(supplierCountriesFrom('cs-CZ',['pl-PL','cs-CZ','hu-HU'])).toEqual({main:'CZ',all:['CZ','PL','HU']});
    expect(doKraju('HU')).toBe('na Węgry');
  });
});

describe('druga runda',()=>{
  it('sito miniatur: pełne porównanie tylko dla aukcji z tym samym modelem; błąd sita — kilka pierwszych z kolejki',async()=>{
    const log:any[]=[];const call=fakeCall(log);
    const s1=await runScout({product_id:'p'},call,{references:['ref-2'],countries:{main:'PL',all:['PL']},listings:1});
    // ref-2 daje [OTHER, CN]: w pierwszej rundzie tylko OTHER (listings:1) — inny produkt, więc bez drugiego wyszukiwania; dalsze
    // wyniki pierwszego wyszukiwania (CN) idą przez sito i CN dostaje pełne porównanie.
    expect(log.filter(([t])=>t==='triage_listings').map(([,a])=>a.items.map((i:any)=>i.product_id))).toEqual([[CN]]);
    expect(s1.listings.map(l=>l.product_id)).toEqual([OTHER,CN]);
    const log2:any[]=[];const call2=fakeCall(log2);
    const s=await runScout({product_id:'p'},call2,{references:['ref-1'],countries:{main:'PL',all:['PL']},listings:1});
    // Zdjęcie FR nic nowego nie zwraca; dalsze wyniki pierwszego wyszukiwania idą przez sito.
    expect(log2.find(([t])=>t==='triage_listings')?.[1].items.map((i:any)=>i.product_id)).toEqual([CN,ES]);
    expect(s.listings.map(l=>l.product_id)).toEqual([FR,CN,ES]);
    const s3=await runScout({product_id:'p'},async(tool,args)=>{if(tool==='triage_listings')throw new Error('przeciążony');return call2(tool,args);},{references:['ref-1'],countries:{main:'PL',all:['PL']},listings:1,more:4});
    expect(s3.errors.join(' ')).toContain('sito aukcji: przeciążony');
    expect(s3.listings.map(l=>l.product_id)).toEqual([FR,CN,ES]);
  });
});
