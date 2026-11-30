import { describe, expect, it } from 'vitest';
import { aliProductId, aliCanonical, brandCandidates, matchBrand, operatorOffer, operatorOfferHint, selectBrandAds } from './manual-product';

const ad=(id:number,brand:number,name:string,landing:string,score=50,url=`https://cdn.example/${id}.jpg`)=>({id,brand:{id:brand,name},landing_page:landing,performance_score:score,status:'active',days_active:40,primary_media:{url}});

describe('produkt dodany ręcznie', () => {
  it('rozpoznaje link do oferty AliExpress i odrzuca inne adresy', () => {
    expect(aliProductId('https://www.aliexpress.com/item/1005006123456789.html?spm=a2g0o')).toBe('1005006123456789');
    expect(aliProductId('https://pl.aliexpress.com/item/1005006123456789.html')).toBe('1005006123456789');
    expect(aliProductId('https://m.aliexpress.us/item/1005006123456789.html')).toBe('1005006123456789');
    expect(aliProductId('https://www.aliexpress.com/w/wholesale-lampka.html')).toBeNull();
    expect(aliProductId('https://allegro.pl/oferta/1005006123456789')).toBeNull();
    expect(aliProductId('nie link')).toBeNull();
    expect(aliCanonical('1005006123456789')).toBe('https://www.aliexpress.com/item/1005006123456789.html');
  });
  it('marki z reklam: każda raz, z liczbą reklam i domenami; jednoznaczna pasuje sama', () => {
    const ads=[ad(1,10,'Litepath','https://litepath.example/p/a',80),ad(2,10,'Litepath','https://www.litepath.example/p/b',60),ad(3,20,'Lite Path Kids','https://litekids.example/x'),ad(4,30,'Lunaro','https://lunaro.example')];
    const c=brandCandidates(ads);
    expect(c.map(x=>[x.id,x.ads])).toEqual([[10,2],[20,1],[30,1]]);
    expect(c[0]).toMatchObject({name:'Litepath',domains:['litepath.example'],best_score:80});
    expect(matchBrand('litepath',c)?.id).toBe(10);
    expect(matchBrand('https://litepath.example/collections/all',c)?.id).toBe(10);
    expect(matchBrand('Glow',c)).toBeNull();
    expect(matchBrand('litepath',[...c,{id:11,name:'LitePath',ads:1,domains:[],best_score:null}])).toBeNull();
  });
  it('reklamy marki do wzorowania: tylko ta marka, najlepsze, bez powtórzonych obrazów, najwyżej 10', () => {
    const ads=[ad(1,10,'A','x',10),ad(2,10,'A','x',90),ad(3,20,'B','x',99),ad(4,10,'A','x',50,'https://cdn.example/2.jpg'),...Array.from({length:12},(_,i)=>ad(100+i,10,'A','x',5))];
    const picked=selectBrandAds(ads,10);
    expect(picked[0].id).toBe(2);
    expect(picked.some(a=>a.id===3)).toBe(false);
    expect(picked.some(a=>a.id===4)).toBe(false);
    expect(picked).toHaveLength(10);
  });
});

describe('oferta AliExpress wskazana przez operatorkę', () => {
  it('rozpoznaje produkt i wariant z linku, odrzuca inne strony', () => {
    expect(operatorOffer('https://pl.aliexpress.com/item/1005006123456789.html?spm=a2g0o&skuId=12000037654321098')).toEqual({url:'https://www.aliexpress.com/item/1005006123456789.html',product_id:'1005006123456789',sku_id:'12000037654321098'});
    expect(operatorOffer('https://www.aliexpress.com/item/1005006123456789.html')).toMatchObject({sku_id:null});
    // Wariant z linku wyszukiwarki (pdp_npi).
    expect(operatorOffer('https://pl.aliexpress.com/item/1005000000000109.html?spm=a2g0o.productlist.main.8&pdp_npi=6%40dis%21PLN%2114.18%2113.16%21%21%2123.39%2121.71%21%400b0000001790000000000000000000%2112000000000900005%21sea%21PL%210%21X%211%210%21n_tag%3A-29919')).toMatchObject({product_id:'1005000000000109',sku_id:'12000000000900005'});
    expect(operatorOffer('https://allegro.pl/oferta/123')).toBeNull();
    const hint=operatorOfferHint(operatorOffer('https://www.aliexpress.com/item/1005006123456789.html?skuId=12000037654321098')!);
    expect(hint).toContain('nie szukaj innych ofert');expect(hint).toContain('użyj SKU 12000037654321098');
  });
});
