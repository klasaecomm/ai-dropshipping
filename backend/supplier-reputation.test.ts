import { describe, expect, it } from 'vitest';
import { chooseOffer, rankOffers, reputationOf, reputationWarning } from './supplier-reputation';

// Cel 1000+ zamówień i 4,8; „ujdzie” 500+ i 4,7. Progi nie są barierą:
// najwięcej zamówień, potem ocena przy sensownej liczbie opinii; ocena 0 bez opinii to „brak opinii”.
const offer = (id: string, total_price: number, d: any) => ({ id, total_price, reputation: reputationOf(d) });

describe('dostawca AliExpress: zamówienia i opinie', () => {
  it('progi i brak opinii', () => {
    expect(reputationOf({ ordersCount: 1000, averageRating: '4.8', reviewCount: 210 }).tier).toBe('target');
    expect(reputationOf({ ordersCount: 999, averageRating: 4.9 }).tier).toBe('acceptable');
    expect(reputationOf({ ordersCount: 5000, averageRating: 4.7 }).tier).toBe('acceptable');
    expect(reputationOf({ ordersCount: 499, averageRating: 5 }).tier).toBe('weak');
    expect(reputationOf({ ordersCount: 5000, averageRating: 4.6 }).tier).toBe('weak');
    expect(reputationOf({ ordersCount: 5000 }).tier).toBe('unknown');
    // 19 zamówień, ocena 0, 0 opinii — nowa aukcja, nie zła ocena.
    expect(reputationOf({ ordersCount: 19, averageRating: 0, reviewCount: 0 })).toMatchObject({ rating: null, tier: 'no_reviews' });
    expect(reputationOf(undefined)).toEqual({ orders: null, rating: null, reviews: null, store: null, tier: 'unknown' });
  });
  it('kolejność: najwięcej zamówień, potem ocena przy sensownej liczbie opinii, potem potwierdzona dostawa i cena', () => {
    const ranked = rankOffers([
      offer('60-piatka', 2, { ordersCount: 60, averageRating: 5, reviewCount: 30 }),
      offer('900-4,5', 9, { ordersCount: 900, averageRating: 4.5, reviewCount: 120 }),
      offer('bez-danych', 1, {}),
      offer('1000-4,6', 8, { ordersCount: 1000, averageRating: 4.6, reviewCount: 300 }),
      offer('1000-4,9', 12, { ordersCount: 1000, averageRating: 4.9, reviewCount: 500 }),
      offer('1000-5,0-dwie-opinie', 3, { ordersCount: 1000, averageRating: 5, reviewCount: 2 }),
    ]);
    // 900 zamówień i 4,5 przed 60 zamówieniami i 5,0.
    expect(ranked.map(o => o.id)).toEqual(['1000-4,9', '1000-4,6', '1000-5,0-dwie-opinie', '900-4,5', '60-piatka', 'bez-danych']);
    const same = { ordersCount: 1000, averageRating: 4.8, reviewCount: 100 };
    expect(rankOffers([{ ...offer('90', 1, same) }, { ...offer('8-13', 5, same), delivery_confirmed: true }]).map(o => o.id)).toEqual(['8-13', '90']);
  });
  it('w tym samym rzędzie zamówień wygrywa oferta agenta, z wyższego — więcej zamówień', () => {
    const p = (product_id: string, total_price: number, d: any) => ({ product_id, total_price, reputation: reputationOf(d) });
    // 6 zamówień z Chin nie wygrywa z ofertą z Hiszpanii (5 zamówień), którą wskazał agent.
    const chiny = p('cn', 31.00, { ordersCount: 6, averageRating: 5 }), hiszpania = p('es', 30.50, { ordersCount: 5, averageRating: 0 });
    expect(chooseOffer([chiny, hiszpania])).toBe(chiny);
    expect(chooseOffer([chiny, hiszpania], 'es')).toBe(hiszpania);
    const sprawdzony = p('cel', 40, { ordersCount: 3000, averageRating: 4.9 });
    expect(chooseOffer([hiszpania, sprawdzony], 'es')).toBe(sprawdzony);
    expect(chooseOffer([hiszpania, sprawdzony], 'brak')).toBe(sprawdzony);
    expect(chooseOffer([], 'es')).toBeUndefined();
  });
  it('uwagi mówią, ile zamówień i jaka ocena, i zostawiają decyzję operatorce', () => {
    expect(reputationWarning(reputationOf({ ordersCount: 2000, averageRating: 4.9 }))).toBeNull();
    expect(reputationWarning(reputationOf({ ordersCount: 600, averageRating: 4.7, reviewCount: 80 }))).toMatch(/^Dostawca „ujdzie”: 600 zamówień, ocena 4,7 \(80 opinii\)/);
    expect(reputationWarning(reputationOf({ ordersCount: 120, averageRating: 4.4 }))).toMatch(/^Poniżej celu: 120 zamówień, ocena 4,4 .*zdecyduj/);
    expect(reputationWarning(reputationOf({ ordersCount: 19, averageRating: 0, reviewCount: 0 }))).toMatch(/^Aukcja bez opinii: 19 zamówień/);
    expect(reputationWarning(reputationOf({}))).toMatch(/nie podał liczby zamówień/);
  });
});

import { partVariantWarning } from './supplier-reputation';
describe('pułapka: pierwszy wariant to sama część', () => {
  const variants = [{ skuId: '1', label: 'Fliter', offerSalePrice: '15.58' }, { skuId: '2', label: 'Silver 3 Filter', offerSalePrice: '38.90' }, { skuId: '3', label: 'Black 5 Filter', offerSalePrice: '44.10' }, { skuId: '4', label: 'Pink', offerSalePrice: '36.00' }];
  it('sam wkład filtra za 15,58 przy wariantach po ok. 38 to część', () => {
    expect(partVariantWarning(variants[0], variants, '1')).toMatch(/„Fliter” może być samą częścią .*nazwa „Fliter” wskazuje na część i kosztuje 15\.58, a pozostałe warianty zwykle ok\. 38\.90/);
  });
  it('cały produkt z filtrem w nazwie nie jest sygnałem; tani wariant bez nazwy części tak', () => {
    expect(partVariantWarning(variants[1], variants, '2')).toBeNull();
    expect(partVariantWarning({ label: 'Shower head with filter', offerSalePrice: '30' }, [{ skuId: 'x', offerSalePrice: '31' }], 'y')).toBeNull();
    expect(partVariantWarning({ label: 'Blue', offerSalePrice: '9' }, [{ skuId: 'a', offerSalePrice: '30' }, { skuId: 'b', offerSalePrice: '32' }], 'c')).toMatch(/kosztuje 9\.00/);
    expect(partVariantWarning({ label: 'Refill pack', offerSalePrice: '20' }, [], 'r')).toMatch(/wskazuje na część/);
  });
});

// Lampka: ten sam produkt na dwóch aukcjach bez zamówień — łączny koszt z rozsądną wysyłką wygrywa z aukcją,
// która mieści się w 14 dniach tylko dzięki Premium.
it('puts an offer with a grossly expensive shipping last, then keeps the 14-day preference',()=>{
 const none={orders:0,rating:null,reviews:0,store:null,tier:'no_reviews'} as any;
 // Ta sama rzecz — Premium w 14 dniach za ~280 zł razem i Standard 9–16 dni za ~82 zł.
 const premium={product_id:'A',reputation:none,total_price:280,delivery_confirmed:true,delivery_long:false,shipping_score:280};
 const standard={product_id:'B',reputation:none,total_price:82,delivery_confirmed:false,delivery_long:true,shipping_score:94};
 const choice={product_id:'C',reputation:none,total_price:89,delivery_confirmed:true,delivery_long:false,shipping_score:89};
 expect(rankOffers([premium,standard]).map(o=>o.product_id)).toEqual(['B','A']);
 // W rozsądnym koszcie dostawa w 14 dniach dalej wygrywa.
 expect(rankOffers([premium,standard,choice]).map(o=>o.product_id)).toEqual(['C','B','A']);
 // Agent nie przeskoczy do rażąco droższej wysyłki.
 expect(chooseOffer([premium,standard],'A')?.product_id).toBe('B');
 // Bez kursu (brak shipping_score) zostaje dotychczasowa kolejność: dostawa w zasadzie, potem cena.
 expect(rankOffers([{...standard,shipping_score:null},{...premium,shipping_score:null}]).map(o=>o.product_id)).toEqual(['A','B']);
});

// Najpierw stan, potem łączny koszt, potem opinie.
it('mało sztuk przegrywa z tym samym produktem z towarem — także z większą liczbą zamówień i ze wskazaniem agenta', () => {
  const popular = { ...offer('popularna', 20, { ordersCount: 15000, averageRating: 4.9, reviewCount: 900 }), low_stock: true };
  const stocked = { ...offer('z-towarem', 25, { ordersCount: 700, averageRating: 4.7, reviewCount: 70 }), low_stock: false };
  expect(rankOffers([popular, stocked]).map(o => o.id)).toEqual(['z-towarem', 'popularna']);
  expect(chooseOffer([popular, stocked])).toBe(stocked);
  // Wskazanie agenta nie przeskakuje do aukcji z małym stanem.
  expect(chooseOffer([{ ...popular, product_id: 'p' }, { ...stocked, product_id: 's' }], 'p')?.id).toBe('z-towarem');
  // Gdy innej nie ma, mała liczba sztuk zostaje.
  expect(chooseOffer([popular])).toBe(popular);
});
