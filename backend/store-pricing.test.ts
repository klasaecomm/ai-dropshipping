import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {nbpRates,storePricing,computePricing,pricingSource,upTo99,regularPrice,discountPct,offerView,sameSource,clearRatesCache,PricingBlocked,PricingUnavailable,followMainPricing,withMainPrice,sameMainPrice,startPrice,manualOffer} from './store-pricing';
// Przelicznik: cena AliExpress × 3 + dostawa AliExpress, w PLN po kursie NBP, w górę do x,99 zł;
// + cło i opłaty UE paczki spoza UE (3 € + 2 € + VAT 23% = 6,15 € × 4,2735 = 26,29 zł), raz, bez mnożnika.
const table=(date='2026-10-09',usd=3.642)=>[{table:'A',no:'197/A/NBP/2026',effectiveDate:date,rates:[{code:'USD',mid:usd},{code:'EUR',mid:4.2735},{code:'CNY',mid:0.5104},{code:'GBP',mid:4.9312}]}];
let nbp:ReturnType<typeof vi.fn>;
beforeEach(()=>{clearRatesCache();nbp=vi.fn(async()=>Response.json(table()));vi.stubGlobal('fetch',nbp);});
afterEach(()=>vi.unstubAllGlobals());
it('rounds up to x,99 zł and makes the regular price read −20%',()=>{
 expect([upTo99(8548),upTo99(8599),upTo99(8600),upTo99(50),upTo99(9016.4)]).toEqual([8599,8599,8699,99,9099]);
 for(const sale of [8599,9099,13999,14799,19999,29999]){const regular=regularPrice(sale);expect(regular%100).toBe(99);expect(regular).toBeGreaterThanOrEqual(sale*1.25);expect(discountPct(sale,regular)).toBe(20);}
 // Poniżej ok. 64 zł żadne x,99 nie daje równo −20% (49,99 → 61,99 = −19%, 62,99 = −21%): najbliższe x,49 wzwyż.
 expect([regularPrice(4999),regularPrice(999)]).toEqual([6249,1249]);
 for(const sale of Array.from({length:400},(_,i)=>99+i*100))expect(discountPct(sale,regularPrice(sale))).toBe(20);
});
it('reads NBP table A once per day, keeps its effective date and converts USD price plus CNY shipping',async()=>{
 const rates=await nbpRates('2026-10-10');expect(rates).toEqual({effective_date:'2026-10-09',rates:{PLN:1,USD:3.642,EUR:4.2735,CNY:0.5104,GBP:4.9312}});
 await nbpRates('2026-10-10');expect(nbp).toHaveBeenCalledTimes(1);expect(String(nbp.mock.calls[0][0])).toBe('https://api.nbp.pl/api/exchangerates/tables/A/?format=json');
 nbp.mockImplementation(async()=>Response.json(table('2026-10-12',3.7)));expect((await nbpRates('2026-10-12')).rates.USD).toBe(3.7);expect(nbp).toHaveBeenCalledTimes(2);
 clearRatesCache();nbp.mockImplementation(async()=>Response.json(table()));
 // AliExpress podaje dostawę w CNY (total_unknown=true): obie kwoty po kursie NBP; 27,72 × 3 + 7,24 + 26,29 cła i opłat = 116,69 → 116,99 zł.
 const p=await storePricing({product_id:'1005000000500040',sku_id:'12000000000500040',price:7.61,currency:'USD',shipping_cost:14.18,shipping_currency:'CNY',total_unknown:true},'2026-10-10');
 expect(p).toMatchObject({currency:'pln',product_cost_amount:2772,shipping_cost_amount:724,cogs_amount:3496,import_fee_amount:2629,unit_amount:11699,regular_amount:15599,discount_pct:25,shipping_amount:0,free_shipping:true,multiplier:3,fx:{table:'A',effective_date:'2026-10-09',rates:{USD:3.642,CNY:0.5104,EUR:4.2735}}});
 expect(p.import_fee).toMatchObject({applies:true,ship_from:'CN',rule_eur:6.15});
});
it('prices realistic SKUs: USD with USD shipping, EUR with free shipping, PLN from an EU warehouse without customs',async()=>{
 const fx={effective_date:'2026-10-09',rates:{PLN:1,USD:3.642,EUR:4.2735,CNY:0.5104}};
 // 4,79 USD + 1,20 USD → 17,45 × 3 + 4,37 + 26,29 cła i opłat = 83,01 → 83,99 zł; próg zarobku 25% podnosi ją do 89,99 zł
 // (docelowa), na start × 4/3 = 119,99 zł.
 expect(computePricing(pricingSource({price:4.79,currency:'USD',shipping_cost:1.2,shipping_currency:'USD'}),fx)).toMatchObject({cogs_amount:2182,import_fee_amount:2629,floor_amount:8999,unit_amount:8999,regular_amount:11999,discount_pct:25});
 // 12,80 EUR + darmowa dostawa → 54,70 zł × 3 + 26,29 = 190,39 → 190,99 zł.
 expect(computePricing(pricingSource({price:12.8,currency:'EUR',shipping_cost:0,shipping_currency:'EUR'}),fx)).toMatchObject({cogs_amount:5470,unit_amount:19099,regular_amount:25499,discount_pct:25});
 // Magazyn w UE (Trailo — Hiszpania): bez cła i opłaty, cena jak dotąd 20 × 3 + 4,63 = 64,63 → 64,99 zł.
 expect(await storePricing({price:20,currency:'PLN',shipping_cost:4.63},undefined,{ship_from:'ES'})).toMatchObject({unit_amount:6499,import_fee_amount:0,import_fee:{applies:false}});
 // Ta sama oferta z Chin: + 26,29 zł → 90,92 → 90,99 zł, a próg zarobku 25% → 94,99 zł; współczynnik z rachunków AliExpress (0,947) → 24,88 zł.
 expect(await storePricing({price:20,currency:'PLN',shipping_cost:4.63},undefined,{ship_from:'CN'})).toMatchObject({unit_amount:9499,floor_amount:9499,import_fee_amount:2629});
 expect(await storePricing({price:20,currency:'PLN',shipping_cost:4.63},undefined,{ship_from:'CN',factor:.947})).toMatchObject({import_fee_amount:2488});
 // Pufcio: Pack of 2 za 1,34 USD + 0,99 USD dostawy przy USD 3,9714 i EUR 4,3627 — towar 5,32 zł × 3 + 3,93 + 26,84 = 46,73 → 46,99 zł;
 // przy 46,99 zł zostawało ok. 7 zł, więc próg zarobku 25% daje 67,99 zł.
 const pufcio=computePricing(pricingSource({price:1.34,currency:'USD',shipping_cost:.99,shipping_currency:'USD'}),{effective_date:'2026-11-16',rates:{PLN:1,USD:3.9714,EUR:4.3627}},new Date('2026-11-16T12:00:00Z'));
 expect(pufcio).toMatchObject({cogs_amount:925,import_fee_amount:2684,floor_amount:6799,unit_amount:6799});
 // Bez kursu EUR wycena czeka na NBP (nie liczy bez cła).
 expect(()=>computePricing(pricingSource({price:1,currency:'USD',shipping_cost:1,shipping_currency:'USD'}),{effective_date:'2026-11-16',rates:{PLN:1,USD:4}})).toThrow(PricingUnavailable);
 // Bez shipping_cost: najtańsza opcja z listy dostaw.
 expect(pricingSource({price:3,currency:'USD',shipping_options:[{freightAmount:'9.10',freightCurrency:'CNY'},{freightAmount:'4.55',freightCurrency:'CNY'}]})).toMatchObject({shipping:4.55,shipping_currency:'CNY'});
});
it('blocks with a clear message when the AliExpress total is unknown and waits when NBP is unavailable',async()=>{
 const blocked=(product:any)=>{try{pricingSource(product);}catch(e){expect(e).toBeInstanceOf(PricingBlocked);return (e as Error).message;}throw Error('expected block');};
 expect(blocked({price:7.61,currency:'USD',total_unknown:true})).toMatch(/^Nieznany łączny koszt AliExpress — brak kosztu dostawy do Polski, waluty dostawy/);
 expect(blocked({price:7.61,currency:'USD',shipping_cost:12,shipping_currency:'RUB',total_unknown:true})).toContain('waluty dostawy (RUB)');
 expect(blocked({price:null,currency:'USD',shipping_cost:1,shipping_currency:'USD'})).toContain('ceny wariantu');
 expect(blocked(null)).toContain('Brak wybranego produktu AliExpress');
 nbp.mockImplementation(async()=>new Response('busy',{status:503}));
 await expect(storePricing({price:1,currency:'USD',shipping_cost:1,shipping_currency:'USD'})).rejects.toBeInstanceOf(PricingUnavailable);
 nbp.mockImplementation(async()=>Response.json([{effectiveDate:'2026-10-09',rates:[{code:'USD',mid:3.6}]}]));
 await expect(nbpRates('2026-10-11')).rejects.toThrow('niepełna tabela A');
});
it('normalizes offer_view for the storefront: minor units, a discount only when present, Polish texts',()=>{
 expect(offerView({price:13999,currency:'PLN',regular_price:17499,lowest_30d:17499,discount_pct:20,free_shipping:true})).toEqual({price:13999,currency:'PLN',regular_price:17499,lowest_30d:17499,discount_pct:20,free_shipping:true,text:{price:'139,99 zł',regular_price:'174,99 zł',lowest_30d:'174,99 zł',discount:'−20%',shipping:'Darmowa dostawa',placeholder:null}});
 // Złote z ułamkiem przeliczamy na grosze; bez discount_pct nie ma ceny przekreślonej ani linii 30 dni.
 expect(offerView({price:174.99,regular_price:218.99,lowest_30d:174.99,discount_pct:null})).toMatchObject({price:17499,regular_price:null,lowest_30d:null,discount_pct:null,text:{regular_price:null,discount:null}});
 expect(offerView(null)).toMatchObject({price:null,free_shipping:true,text:{price:null,placeholder:'Cena w przygotowaniu',shipping:'Darmowa dostawa'}});
 expect(offerView({price:13999,regular_price:13000,discount_pct:20}).discount_pct).toBeNull();
});
it('treats only a changed AliExpress cost as a new price, not an exchange-rate move',()=>{
 const a=pricingSource({product_id:'1',sku_id:'2',price:7.61,currency:'USD',shipping_cost:14.18,shipping_currency:'CNY'});
 expect(sameSource(a,{...a})).toBe(true);expect(sameSource(a,{...a,price:7.99})).toBe(false);expect(sameSource(a,{...a,shipping_currency:'USD'})).toBe(false);expect(sameSource(null,a)).toBe(false);
});

// Wersje krajów za ceną sklepu głównego: cena PL 619,99 zł → waluta rynku po kursie NBP, końcówka waluty;
// regularna × 4/3; poniżej kosztu kraju null (zostaje przelicznik kosztu), ta sama waluta bez przeliczenia.
it('followMainPricing: cena sklepu głównego w walucie rynku, regularna × 4/3, poniżej kosztu przelicznik kosztu',()=>{
 const fx={effective_date:'2026-11-09',rates:{PLN:1,USD:3.642,EUR:4.2735,CZK:0.18}};
 const cz={currency:'CZK',pl:{kraj:'Czechy'}},de={currency:'EUR',pl:{kraj:'Niemcy'}};
 const cost=computePricing(pricingSource({price:30,currency:'USD',shipping_cost:5,shipping_currency:'USD'}),fx,new Date('2026-11-09T10:00:00Z'),cz);
 const main={unit_amount:61999,currency:'pln',build_id:'b'};
 expect(followMainPricing(cost,main,fx,cz)).toMatchObject({unit_amount:344900,regular_amount:459900,discount_pct:25,cogs_amount:cost.cogs_amount,base:{...main,followed:true}});
 // 619,99 zł / 4,2735 = 145,08 € → 145,99 €; × 4/3 = 194,99 €.
 const eur=computePricing(pricingSource({price:30,currency:'USD',shipping_cost:5,shipping_currency:'USD'}),fx,new Date(),de);
 expect(followMainPricing(eur,main,fx,de)).toMatchObject({unit_amount:14599,regular_amount:19499,currency:'eur'});
 // Główny w tej samej walucie: bez przeliczenia.
 expect(followMainPricing(eur,{unit_amount:15099,currency:'eur',build_id:'d'},fx,de)).toMatchObject({unit_amount:15099,regular_amount:20199});
 // 99,99 zł = 555 Kč < koszt CZ → null; withMainPrice zostawia koszt × 3 i zapisuje, że cenę główną sprawdzono.
 const cheap={unit_amount:9999,currency:'pln',build_id:'b'};
 expect(followMainPricing(cost,cheap,fx,cz)).toBeNull();
 expect(withMainPrice(cost,cheap,fx,cz)).toMatchObject({unit_amount:cost.unit_amount,regular_amount:cost.regular_amount,base:{...cheap,followed:false}});
 expect(withMainPrice(cost,null,fx,cz)).toBe(cost);
 expect([sameMainPrice(undefined,null),sameMainPrice({unit_amount:61999,currency:'pln'},main),sameMainPrice({unit_amount:83999,currency:'pln'},main),sameMainPrice(undefined,main)]).toEqual([true,true,false,false]);
 expect(()=>followMainPricing(cost,main,{effective_date:'x',rates:{PLN:1}},cz)).toThrow(PricingUnavailable);
});

// Kwota wpisana ręcznie to cena docelowa już po promocji: przez tydzień sklep pokazuje wyższą (×4), potem kreśli do docelowej.
it('treats the manual price (and ×3) as the target after the promo: the start price is × 4/3, then the server crosses it out',()=>{
 // Trailo: 364,99 zł ręcznie → na start 486,99 zł; ×3 softwren 629,99 → 839,99 zł.
 expect([startPrice(36499),startPrice(62999),startPrice(7999),startPrice(1899)]).toEqual([48699,83999,10699,2599]);
 for(const t of [999,4999,36499,62999])expect(startPrice(t)).toBeGreaterThan(t);
 // Pierwsza (jedyna) cena z panelu: oferta z ceną na start, faza startowa i przekreślenie przez promoTick.
 expect(manualOffer({steps:[36499],step:0})).toEqual({unit_amount:36499,regular_amount:48699});
 expect(manualOffer({steps:[83999,62999,39999],step:0})).toEqual({unit_amount:83999,regular_amount:111999});
 // „Obniż cenę do …” (kolejna cena z planu): obniżka od razu, przekreślona = najniższa z 30 dni; cena na start, gdy klient nigdy
 // nie płacił więcej (softwren PL od razu po 629,99 zł).
 expect(manualOffer({steps:[83999,62999,39999],step:1})).toEqual({unit_amount:62999,regular_amount:83999,manual_promo:true});
 // Sklep, który już sprzedawał po tej cenie (start=false): cena od razu, przekreślenie tylko przy prawdziwej obniżce.
 expect(manualOffer({steps:[62999],step:0,start:false})).toEqual({unit_amount:62999,manual_promo:true});
 expect(manualOffer({steps:[62999,57999],step:1,start:false})).toEqual({unit_amount:57999,manual_promo:true});
});
