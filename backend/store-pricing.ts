import {currencyRule,formatMoney,roundDownPrice,roundUpPrice,storeLabels} from '../shared/markets';
import {importFeeMinor,importFeeRule,type ImportFeeRule} from '../shared/import-fees';
import {floorPrice} from '../shared/price-floor';
// Przelicznik ceny sklepu: cena produktu AliExpress × 3
// plus przesyłka AliExpress, w PLN, liczony WYŁĄCZNIE na serwerze. To propozycja — cenę zatwierdza operatorka (krok „Cena”).
// Agent jej nie ustala ani nie zmienia; strona pobiera ją przy wyświetleniu z GET ./offer (offerView niżej).
/** Mnożnik ceny PRODUKTU (przesyłka doliczana raz, bez mnożnika). */
export const PRICE_MULTIPLIER=3,REGULAR_DISCOUNT_PCT=20;
export const PRICE_FORMULA='cena AliExpress × 3 + dostawa AliExpress do Polski + cło i opłaty UE od paczki (spoza UE: 3 € cła + 2 € opłaty + VAT, z poprawką z rachunków AliExpress; magazyn w UE — 0), w PLN po średnim kursie NBP (tabela A), w górę do x,99 zł = cena docelowa (po przecenie); × 4/3 w górę do x,99 zł = cena na start, przekreślona po fazie startowej; dostawa dla klienta 0 zł';
const SUPPORTED=['PLN','USD','EUR','CNY'] as const;
// Rynki zagraniczne: waluta klienta z profilu rynku; kurs krzyżowy przez PLN ze średnich NBP (tabela A).
// Źródło (SKU w USD, fracht w USD/CNY) może być w każdej walucie tabeli; brak kursu = czekanie, nigdy kurs 1.
const NBP_TABLE='https://api.nbp.pl/api/exchangerates/tables/A/?format=json';
/** Chwilowy brak kursu: budowa czeka i ponawia odczyt. */
export class PricingUnavailable extends Error {}
/** Brak danych AliExpress do wyliczenia ceny: budowa staje z jasnym komunikatem (sam czas tego nie naprawi). */
export class PricingBlocked extends Error {}
export type Rates={effective_date:string;rates:Record<string,number>};
// Kurs liczymy raz na dzień (Europe/Warsaw); effective_date mówi, z której tabeli NBP pochodzi (w weekend — piątkowa).
const cache=new Map<string,Rates>();
export const warsawDay=(d=new Date())=>d.toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
export const clearRatesCache=()=>cache.clear();
export async function nbpRates(day=warsawDay()):Promise<Rates>{
 const hit=cache.get(day);if(hit)return hit;
 let r:Response;
 try{r=await fetch(NBP_TABLE,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000)});}
 catch(e){throw new PricingUnavailable('Oczekiwanie na kurs NBP: '+(e instanceof Error?e.message:String(e)));}
 if(!r.ok)throw new PricingUnavailable(`Oczekiwanie na kurs NBP (HTTP ${r.status})`);
 const table=(await r.json().catch(()=>null))?.[0];
 const rates:Record<string,number>={PLN:1};
 for(const x of table?.rates??[])if(/^[A-Z]{3}$/.test(String(x?.code))&&Number(x.mid)>0)rates[x.code]=Number(x.mid);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(table?.effectiveDate))||SUPPORTED.some(c=>!rates[c]))throw new PricingUnavailable('Oczekiwanie na kurs NBP: niepełna tabela A');
 const value={effective_date:String(table.effectiveDate),rates};cache.clear();cache.set(day,value);return value;
}
export type PricingSource={product_id:string|null;sku_id:string|null;price:number;currency:string;shipping:number;shipping_currency:string;
 /** Kraj klienta wyceny (rynki zagraniczne); brak = dotychczasowa wycena do Polski. */ country?:string;
 /** Magazyn nadania trasy market-quote (rynki zagraniczne): inny magazyn to inna trasa, nawet przy tych samych kwotach. */ ship_from?:string};
/** Dane ceny z catalog_product / supplier.selected_product: cena wariantu (zwykle USD) i najtańsza dostawa do PL za 1 szt.
 * (bywa w CNY z total_unknown=true — to tylko brak sumy w aplikacji; przeliczamy obie kwoty po kursie NBP). */
export function pricingSource(product:any):PricingSource{
 if(!product)throw new PricingBlocked('Brak wybranego produktu AliExpress z ceną i dostawą; cena sklepu = cena AliExpress × 3 + dostawa.');
 const price=Number(product.price),currency=String(product.currency??'').toUpperCase();
 let shipping=product.shipping_cost==null||product.shipping_cost===''?NaN:Number(product.shipping_cost);
 let shippingCurrency=String(product.shipping_currency??(product.total_unknown?'':product.currency)??'').toUpperCase();
 // Zapis bez shipping_cost: najtańsza użyteczna opcja z listy dostaw (te same pola co odpowiedź aliexpress_shipping).
 if(!Number.isFinite(shipping)){
  const cheapest=(Array.isArray(product.shipping_options)?product.shipping_options:[]).filter((o:any)=>o?.freightCurrency&&Number.isFinite(Number(o.freightAmount))&&Number(o.freightAmount)>=0).sort((a:any,b:any)=>Number(a.freightAmount)-Number(b.freightAmount))[0];
  if(cheapest){shipping=Number(cheapest.freightAmount);shippingCurrency=String(cheapest.freightCurrency).toUpperCase();}
 }
 const missing=[!(Number.isFinite(price)&&price>0)&&'ceny wariantu',!(SUPPORTED as readonly string[]).includes(currency)&&`waluty ceny (${currency||'brak'})`,!(Number.isFinite(shipping)&&shipping>=0)&&'kosztu dostawy do Polski',!(SUPPORTED as readonly string[]).includes(shippingCurrency)&&`waluty dostawy (${shippingCurrency||'brak'})`].filter(Boolean);
 if(missing.length)throw new PricingBlocked(`Nieznany łączny koszt AliExpress — brak ${missing.join(', ')}. Uzupełnij cenę i dostawę w etapie AliExpress (obsługiwane waluty: ${SUPPORTED.join(', ')}); cena sklepu = cena × 3 + dostawa.`);
 return {product_id:product.product_id==null?null:String(product.product_id),sku_id:product.sku_id==null?null:String(product.sku_id),price,currency,shipping,shipping_currency:shippingCurrency};
}
/** Kwota w groszach zaokrąglona W GÓRĘ do pełnych złotych minus 1 gr (x,99 zł). */
export const upTo99=(grosze:number)=>Math.max(99,Math.ceil((Math.ceil(grosze)-99)/100)*100+99);
const downTo99=(grosze:number)=>Math.floor((Math.floor(grosze)-99)/100)*100+99;
export const discountPct=(sale:number,regular:number)=>Math.round((regular-sale)/regular*100);
/** Cena regularna ≈ cena / 0,8 w górę do x,99 tak, by oznaczenie pokazało −20%. Poniżej ok. 64 zł żadne x,99 nie musi dawać
 * równo 20% (np. 49,99 → 61,99 to −19%, 62,99 to −21%) — wtedy najbliższe x,49/x,99 wzwyż, a w ostateczności kwota dokładna. */
export function regularPrice(sale:number,rule:{step:number;end:number}=PLN_RULE){
 const exact=sale*5/4,ok=(r:number)=>r>sale&&discountPct(sale,r)===REGULAR_DISCOUNT_PCT;
 const halfStep=rule.step/2,half=Math.ceil((Math.ceil(exact)-rule.end%halfStep)/halfStep)*halfStep+rule.end%halfStep;
 return [roundUpPrice(exact,rule),roundDownPrice(exact,rule),half,Math.ceil(exact)].find(ok)??Math.ceil(exact);
}
const PLN_RULE={step:100,end:99};
/**
 * Cena na start sklepu: cena docelowa (×3 albo ręczna,
 * w każdym kraju) × 4/3 w górę do końcówki waluty, co najmniej o krok wyżej. Sklep sprzedaje po niej w fazie startowej, potem
 * promoTick przekreśla ją do docelowej (Omnibus: przekreślona = najniższa z 30 dni). Przy ×3 to ≈ ×4 kosztu AliExpress.
 */
export const startPrice=(target:number,rule:{step:number;end:number}=PLN_RULE)=>Math.max(roundUpPrice(target*MARKET_REGULAR_MULTIPLIER/MARKET_SALE_MULTIPLIER,rule),target+rule.step);
/** Rynki zagraniczne (operatorka zatwierdza cenę w PL, a reszta sama się przelicza z tej samej aukcji): cena sprzedaży =
 *  (cena SKU + dostawa AliExpress do kraju klienta) × 3, cena regularna = ten sam koszt × 4, obie w górę do końcówki waluty; bez
 *  zatwierdzania. Przekreślenie pokazuje serwer zgodnie z Omnibusem (najpierw sprzedaż po cenie regularnej, potem obniżka na stałe).
 *  Polska: propozycja × 3 + dostawa (cena docelowa), cenę zatwierdza operatorka; na start ta sama zasada × 4/3 (startPrice). */
export const MARKET_SALE_MULTIPLIER=3,MARKET_REGULAR_MULTIPLIER=4;
export const marketFormula=(m:{currency:string;pl:{kraj:string}})=>`(cena SKU AliExpress dla rynku ${m.pl.kraj} + dostawa AliExpress do kraju klienta) × ${MARKET_SALE_MULTIPLIER} + cło i opłaty UE od paczki = cena sprzedaży, × ${MARKET_REGULAR_MULTIPLIER} + cło i opłaty = cena regularna (przekreślona po fazie startowej), w ${m.currency} po średnich kursach NBP (tabela A, kurs krzyżowy przez PLN), w górę do końcówki ${currencyRule(m.currency)?.label??m.currency}; dostawa dla klienta 0`;
export type StorePricing={currency:string;unit_amount:number;regular_amount:number;discount_pct:number;cogs_amount:number;product_cost_amount:number;shipping_cost_amount:number;
 /** Cło i opłaty UE jednej paczki, w jednostkach drobnych waluty ceny; cogs_amount zostaje towarem z dostawą za sztukę. */
 import_fee_amount?:number;import_fee?:ImportFeeRule;
 /** Najniższa cena z zarobkiem (shared/price-floor.ts): cena sprzedaży nigdy nie schodzi niżej; null — brak VAT kraju. */
 floor_amount?:number|null;shipping_amount:0;free_shipping:true;multiplier:number;source:PricingSource;fx:{table:'A';effective_date:string;rates:Record<string,number>};formula:string;computed_at:string;
 /** Wersja kraju za ceną sklepu głównego (followMainPricing); followed=false — cena główna poniżej kosztu rynku, został przelicznik kosztu. */
 base?:MainPrice&{followed:boolean}};
/** Opcje opłat: magazyn nadania (gdy źródło go nie ma — PL bierze magazyn z etapu AliExpress) i współczynnik z rachunków. */
export type FeeOptions={ship_from?:string|null;factor?:number|null};
export function computePricing(source:PricingSource,fx:Rates,now=new Date(),market?:{currency:string;pl:{kraj:string}}|null,fees:FeeOptions={}){
 const target=(market?.currency??'PLN').toUpperCase(),rule=target==='PLN'?PLN_RULE:currencyRule(target);
 if(!rule)throw new PricingBlocked(`Waluta ${target} nie ma polityki ceny (końcówek) — dodaj ją do profili rynków.`);
 for(const c of [source.currency,source.shipping_currency,target])if(!fx.rates[c])throw new PricingUnavailable(`Oczekiwanie na kurs NBP dla ${c}`);
 // PLN: kurs[PLN]=1, więc to dokładnie dotychczasowe grosze. Inna waluta: kurs krzyżowy przez PLN.
 const minor=(amount:number,currency:string)=>Math.round(amount*fx.rates[currency]/fx.rates[target]*100);
 const product=minor(source.price,source.currency),shipping=minor(source.shipping,source.shipping_currency),cogs=product+shipping;
 // Cło i opłaty UE jednej paczki mogą przekroczyć koszt towaru z wysyłką: doliczone
 // do ceny raz, bez mnożnika — marża zostaje z towaru, a opłata przechodzi na klienta po koszcie.
 const fee=importFeeRule({country:source.country??'PL',ship_from:source.ship_from??fees.ship_from,factor:fees.factor,at:now});
 if(fee.applies&&!fx.rates.EUR)throw new PricingUnavailable('Oczekiwanie na kurs NBP dla EUR (cło i opłaty UE)');
 const importFee=fee.applies?Math.round(importFeeMinor(fee,target,{...fx.rates,PLN:1})):0;
 if(cogs<=0)throw new PricingBlocked(target==='PLN'?'Koszt AliExpress wynosi 0 zł; sprawdź cenę wariantu w etapie AliExpress.':`Koszt AliExpress wynosi 0 ${target}; sprawdź wycenę SKU dla rynku.`);
 const foreign=!!market&&target!=='PLN';
 // Próg zarobku: przelicznik nie schodzi poniżej najniższej ceny z zarobkiem —
 // tanie produkty z Chin z cłem i opłatami UE paczki dostają cenę, przy której po VAT, prowizji i koszcie zostaje próg zarobku.
 const floor=floorPrice({cogs,importFee,currency:target,country:source.country??'PL'});
 const formulaSale=foreign?roundUpPrice(cogs*MARKET_SALE_MULTIPLIER+importFee,rule):roundUpPrice(product*PRICE_MULTIPLIER+shipping+importFee,rule);
 const sale=floor!=null&&floor>formulaSale?floor:formulaSale;
 const regular=foreign&&sale===formulaSale?Math.max(roundUpPrice(cogs*MARKET_REGULAR_MULTIPLIER+importFee,rule),sale+rule.step):startPrice(sale,rule);
 const used=Object.fromEntries([...new Set([source.currency,source.shipping_currency,...(target==='PLN'?[]:[target]),...(fee.applies?['EUR']:[])])].map(c=>[c,fx.rates[c]]));
 return {currency:target.toLowerCase(),unit_amount:sale,regular_amount:regular,discount_pct:discountPct(sale,regular),cogs_amount:cogs,product_cost_amount:product,shipping_cost_amount:shipping,import_fee_amount:importFee,import_fee:fee,floor_amount:floor,shipping_amount:0,free_shipping:true,multiplier:foreign?MARKET_SALE_MULTIPLIER:PRICE_MULTIPLIER,source,fx:{table:'A',effective_date:fx.effective_date,rates:used},formula:foreign?marketFormula(market!):PRICE_FORMULA,computed_at:now.toISOString()} as StorePricing;
}
/**
 * Oferta z ceny ręcznej:
 * cena z panelu = cena docelowa, a regular_amount = cena na start × 4/3 (startPrice) — commerce-builder sprzedaje po niej w fazie
 * startowej, promoTick przekreśla do docelowej. Kolejna zaplanowana obniżka („Obniż cenę do…”) działa od razu (manual_promo,
 * przekreślona = najniższa z 30 dni), gdy klient płacił wcześniej więcej; bez tego (sklep od początku po tej cenie
 * od razu po cenie docelowej) — najpierw faza startowa po cenie na start.
 */
export const manualOffer=(manual:{steps:number[];step:number;start?:boolean})=>{const unit=manual.steps[manual.step];
 // Sklep, który już sprzedawał po tej cenie (start=false): bez ceny na start — cena z panelu od razu, z przekreśleniem tylko przy prawdziwej obniżce (manual_promo).
 if(manual.start===false)return {unit_amount:unit,manual_promo:true as const};
 return manual.step>0?{unit_amount:unit,regular_amount:startPrice(unit),manual_promo:true as const}:{unit_amount:unit,regular_amount:startPrice(unit)};};
/** Cena docelowa sklepu głównego produktu (ręczna operatorki albo zatwierdzona oferta), w groszach jego waluty. */
export type MainPrice={unit_amount:number;currency:string;build_id:string};
/**
 * Wersje krajów za ceną sklepu głównego (cena docelowa z panelu albo ×3; bez tego kraje z własnego kosztu ×3/×4 wychodzą
 * wyraźnie drożej niż Polska): cena sprzedaży wersji = cena docelowa sklepu głównego po średnim kursie NBP (krzyżowo przez PLN) w walucie rynku, w górę do
 * końcówki waluty; cena regularna = ta sama × 4/3 (jak koszt × 4 przy × 3) — przekreślona dopiero po fazie startowej (promoTick,
 * Omnibus). Poniżej kosztu rynku (dostawa do kraju bywa droższa) → null: zostaje przelicznik kosztu.
 */
export function followMainPricing(p:StorePricing,main:MainPrice,fx:Rates,market:{currency:string;pl:{kraj:string}}):StorePricing|null{
 const target=market.currency.toUpperCase(),from=main.currency.toUpperCase(),rule=target==='PLN'?PLN_RULE:currencyRule(target);
 if(!rule)return null;
 const rate=(c:string)=>c==='PLN'?1:fx.rates[c];
 for(const c of [from,target])if(!rate(c))throw new PricingUnavailable(`Oczekiwanie na kurs NBP dla ${c}`);
 const sale=roundUpPrice(main.unit_amount*rate(from)/rate(target),rule);
 // Cena główna poniżej kosztu albo progu zarobku rynku (inny VAT, opłaty w walucie kraju) — zostaje przelicznik kosztu z progiem.
 if(sale<=p.cogs_amount+(p.import_fee_amount??0)||(p.floor_amount!=null&&sale<p.floor_amount))return null;
 const regular=startPrice(sale,rule);
 const label=target==='PLN'?'':` w ${target} po średnich kursach NBP (tabela A, ${fx.effective_date}, kurs krzyżowy przez PLN)`;
 return {...p,unit_amount:sale,regular_amount:regular,discount_pct:discountPct(sale,regular),multiplier:Math.round(sale/p.cogs_amount*100)/100,
  fx:{...p.fx,rates:{...p.fx.rates,[from]:rate(from),[target]:rate(target)}},base:{...main,followed:true},
  formula:`cena sklepu głównego (${(main.unit_amount/100).toFixed(2)} ${from})${label}, w górę do końcówki ${currencyRule(target)?.label??target} = cena sprzedaży; × 4/3 = cena regularna (przekreślona po fazie startowej); dostawa dla klienta 0`};
}
/** Wycena wersji z ceną sklepu głównego, gdy jest; cena główna poniżej kosztu rynku zostawia przelicznik kosztu z zapisem sprawdzenia. */
export const withMainPrice=(p:StorePricing,main:MainPrice|null,fx:Rates,market:{currency:string;pl:{kraj:string}}):StorePricing=>
 main?followMainPricing(p,main,fx,market)??{...p,base:{...main,followed:false}}:p;
/** Ta sama cena sklepu głównego co przy ostatniej wycenie wersji (bez zmiany — bez nowej oferty). */
export const sameMainPrice=(a:{unit_amount?:number;currency?:string}|null|undefined,b:MainPrice|null)=>(a?.unit_amount??null)===(b?.unit_amount??null)&&(a?.currency??null)===(b?.currency??null);
// Koszt w samych złotówkach nie potrzebuje kursu (bez zapytania do NBP).
// Kurs zawsze z NBP: nawet koszt w samych złotówkach potrzebuje EUR do cła i opłat UE.
export async function storePricing(product:any,day?:string,fees:FeeOptions={}){const source=pricingSource(product);return computePricing(source,await nbpRates(day),new Date(),null,fees);}
/** Ten sam koszt AliExpress (kwoty i waluty źródła): sam ruch kursu nie zmienia ceny — stabilna historia cen (Omnibus). */
export const sameSource=(a:PricingSource|undefined|null,b:PricingSource)=>!!a&&a.price===b.price&&a.currency===b.currency&&a.shipping===b.shipping&&a.shipping_currency===b.shipping_currency&&a.product_id===b.product_id&&a.sku_id===b.sku_id&&(a.country??null)===(b.country??null)&&(a.ship_from??null)===(b.ship_from??null);
export const zl=(grosze:number)=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(grosze/100).replace(/ /g,' ');
// offer_view z commerce zwraca kwoty jak unit_amount (grosze). Ułamek oznacza złote — wtedy przeliczamy (ceny kończą się na ,99,
// więc kwota w złotych nigdy nie jest całkowita). Strona dostaje grosze i gotowe napisy; nic poza tym nie przechodzi.
const minor=(v:unknown)=>{if(v==null||v==='')return null;const n=Number(v);if(!Number.isFinite(n)||n<=0)return null;return Number.isInteger(n)?n:Math.round(n*100);};
export function offerView(view:any,market?:{content_locale:string;language:string;currency:string}|null){
 const price=minor(view?.price),regular=minor(view?.regular_price),lowest=minor(view?.lowest_30d);
 const pct=Number(view?.discount_pct),discount=price&&regular&&regular>price&&Number.isInteger(pct)&&pct>0&&pct<100?pct:null;
 // Sklep sprzed rynków (bez profilu): dotychczasowa polska odpowiedź bajt w bajt.
 if(!market||market.content_locale==='pl-PL')return {price,currency:'PLN',regular_price:discount?regular:null,lowest_30d:discount?lowest:null,discount_pct:discount,free_shipping:true as const,
  text:{price:price?zl(price):null,regular_price:discount&&regular?zl(regular):null,lowest_30d:discount&&lowest?zl(lowest):null,discount:discount?`−${discount}%`:null,shipping:'Darmowa dostawa',placeholder:price?null:'Cena w przygotowaniu'}};
 // Rynek zagraniczny: waluta oferty z commerce (nigdy podmiana symbolu), format i napisy w języku klienta.
 const currency=String(view?.currency??market.currency).toUpperCase(),labels=storeLabels(market.language),fmt=(v:number)=>formatMoney(v,currency,market.content_locale);
 return {price,currency,regular_price:discount?regular:null,lowest_30d:discount?lowest:null,discount_pct:discount,free_shipping:true as const,
  text:{price:price?fmt(price):null,regular_price:discount&&regular?fmt(regular):null,lowest_30d:discount&&lowest?fmt(lowest):null,discount:discount?`−${discount}%`:null,shipping:labels.shipping,placeholder:price?null:labels.placeholder,lowest_30d_label:labels.lowest_30d}};
}
