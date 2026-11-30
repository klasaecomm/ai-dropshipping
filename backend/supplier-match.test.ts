// Porównanie całej aukcji z naszym produktem — bez modelu i sieci.
import {describe,expect,it} from 'vitest';
import {bestSku,interpretListingMatch,listingImages,listingImagesMax,listingMatchPrompt,QUERY_IMAGES_MAX,shipFromOf} from './supplier-match';

// Aukcja z Chin z naszym zielonym wariantem (1005000000500210): dziesięć wzorów „standard”, trzy „Basic standard”.
const cn=[
  {skuId:'12000000000500250',label:'standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/Sb5b2.jpg',stock:999,saleable:true,offerSalePrice:42.25,currency:'USD'},
  {skuId:'12000000000500260',label:'standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/Sc0fd.jpg',stock:999,saleable:true,offerSalePrice:42.25,currency:'USD'},
  {skuId:'12000000000500230',label:'Basic standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/Sc3e6.jpg',stock:999,saleable:true,offerSalePrice:29.90,currency:'USD'},
  {skuId:'12000000000500240',label:'Basic standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/S80eb.jpg',stock:999,saleable:true,offerSalePrice:29.90,currency:'USD'},
];

describe('listingImages',()=>{
  it('każde zdjęcie wariantu raz, z wszystkimi SKU, które je mają; potem galeria; numeracja po naszych zdjęciach',()=>{
    const variants=[...cn,{skuId:'X',label:'standard / One Size',imageUrl:'https://ae01.alicdn.com/kf/Sc0fd.jpg_220x220.jpg',stock:5}];
    const images=listingImages(variants,['https://ae01.alicdn.com/kf/G1.jpg','https://ae01.alicdn.com/kf/Sb5b2.jpg'],3);
    expect(images.map(i=>i.n)).toEqual([3,4,5,6,7]);
    expect(images.find(i=>i.url.includes('Sc0fd'))!.sku_ids).toEqual(['12000000000500260','X']);
    expect(images.filter(i=>i.gallery).map(i=>i.url)).toEqual(['https://ae01.alicdn.com/kf/G1.jpg']);
  });
  it('razem z naszymi zdjęciami nie więcej niż 16 obrazów (limit środowiska, HTTP 422 przy 18)',()=>{
    const many=Array.from({length:30},(_,i)=>({skuId:String(i),imageUrl:`https://ae01.alicdn.com/kf/V${i}.jpg`}));
    expect(listingImages(many,[],3).length).toBe(listingImagesMax(2));
    expect(2+listingImages(many,[],3).length).toBeLessThanOrEqual(QUERY_IMAGES_MAX);
  });
});

describe('interpretListingMatch',()=>{
  const images=listingImages(cn,[],3);
  it('nasz wariant → exact_sku_ids i best_sku_id; ten sam model w innym wzorze → same_model_sku_ids',()=>{
    const m=interpretListingMatch({same_product:true,our_variant_images:[5],same_model_images:[6,5],note:'zdjęcie 5 to nasz zielony'},images,cn,'1005000000500210',2);
    expect(m).toMatchObject({same_product:true,exact_sku_ids:['12000000000500230'],same_model_sku_ids:['12000000000500240'],best_sku_id:'12000000000500230',best_reason:'nasz wariant'});
  });
  it('inny produkt: brak SKU; nasz wariant bez same_product nadal liczy się jako ten sam produkt',()=>{
    expect(interpretListingMatch({same_product:false,our_variant_images:[],same_model_images:[],note:'inny model'},images,cn,'1',2)).toMatchObject({same_product:false,best_sku_id:null});
    expect(interpretListingMatch({same_product:false,our_variant_images:[5],same_model_images:[],note:''},images,cn,'1',2).same_product).toBe(true);
  });
});

describe('bestSku',()=>{
  it('nasz wariant z towarem, potem ten sam model w innym wzorze, gdy nasz nie ma towaru',()=>{
    const v=[{skuId:'a',stock:0,saleable:false},{skuId:'b',stock:3},{skuId:'c',stock:50},{skuId:'d',stock:40}];
    expect(bestSku(v,['b','c'],['d'])).toEqual({sku:'c',reason:'nasz wariant'});
    expect(bestSku(v,['a'],['d'])).toEqual({sku:'d',reason:'nasz wariant bez towaru — ten sam model w innym wzorze'});
    expect(bestSku(v,['a'],[])).toEqual({sku:'a',reason:'bez towaru'});
  });
});

describe('shipFromOf',()=>{
  it('magazyn z nazwy wariantu („france / type a-1”, „type a / One Size / spain”), inaczej z wyszukiwania albo CN',()=>{
    expect(shipFromOf({skuId:'1',label:'france / type a-1 / One Size'})).toBe('FR');
    expect(shipFromOf({skuId:'1',label:'type a / One Size / spain'})).toBe('ES');
    expect(shipFromOf({skuId:'1',label:'Basic standard / One Size'},'PL')).toBe('PL');
    expect(shipFromOf({skuId:'1',label:'Basic standard / One Size'})).toBe('CN');
  });
});

describe('listingMatchPrompt',()=>{
  it('mówi, które zdjęcia są nasze, a które z aukcji, i że inny wzór tego samego modelu to ten sam produkt',()=>{
    const text=listingMatchPrompt(2,listingImages(cn,['https://ae01.alicdn.com/kf/G1.jpg'],3));
    expect(text).toContain('Zdjęcia 1–2 pokazują NASZ produkt');
    expect(text).toContain('Zdjęcia 3–7 to JEDNA aukcja');
    expect(text).toContain('zdjęcia galerii (7)');
    expect(text).toContain('innym kolorze albo z innym motywem');
  });
});
