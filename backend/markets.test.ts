// Rynki docelowe: język klienta w poleceniach (PL bez zmian), ceny w walucie rynku, wycena dostawy do
// kraju klienta bez cichego PL, napisy ceny sklepu i maile w języku zamówienia.
import {describe,expect,it} from 'vitest';
import {jezyk,localizePrompt,polishResidue,withCustomerLanguage,videoLanguageRule,customerLanguageRule} from './market-language';
import {snapshotMarket,MARKET_PROFILES,CURRENCY_RULES,STORE_LABELS,STORE_ERRORS} from '../shared/markets';
import * as opus from './own/opus-author';import * as studio from './own/studio';import * as sstudio from './own/session-studio';import * as film from './own/film';
import * as args from './own/arguments';import * as customer from './own/customer-copy';import * as portfolio from './own/portfolio';
import * as cvp from './copy-video-prompt';import * as cvf from './copy-video-film';import * as cvd from './copy-video-direct';import * as speech from './copy-speech';
import {CREATIVE_DIRECTION} from './media-tools';
import {computePricing,offerView,regularPrice,discountPct} from './store-pricing';
import {quoteFromResponse,deliveryDays} from './market-shipping';
import {deliveryRuleProblem} from './delivery-rule';
import {confirmationEmail,trackingEmail,orderLocale,type EmailContext} from './commerce-emails';
import {emailStrings} from './commerce-email-i18n';
import {localizeStoreInstruction,marketDeliveryPromise,pickVersion,polishUiProblems,ruleDeliveryPhrase,storeMarketRule} from './store-market';
import {deliveryPromiseProblems} from './store-checks';
import {STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION} from './store-sale-instructions';
import {STORE_VISUAL_BUILD_INSTRUCTION,STORE_VISUAL_REVIEW_INSTRUCTION} from './store-visual-instructions';
import {domainCandidates} from './store-launch';
import {readFileSync} from 'node:fs';

const DE=snapshotMarket('de-DE','global-default'),PL=snapshotMarket('pl-PL','global-default'),CZ=snapshotMarket('cs-CZ','global-default'),SE=snapshotMarket('sv-SE','global-default');
const prompts=Object.entries({...opus,...studio,...sstudio,...film,...args,...customer,...portfolio,...cvp,...cvf,...cvd,...speech,CREATIVE_DIRECTION}).filter(([,v])=>typeof v==='string'&&(v as string).length>60) as [string,string][];

describe('profile rynków',()=>{
  it('kraj, język i waluta są osobno; każdy profil ma politykę ceny, napisy sklepu i ścieżkę',()=>{
    expect(MARKET_PROFILES.filter(m=>m.country==='BE').map(m=>m.language).sort()).toEqual(['fr','nl']);
    expect(MARKET_PROFILES.filter(m=>m.country==='CH').map(m=>`${m.language}/${m.currency}`).sort()).toEqual(['de/CHF','fr/CHF']);
    for(const m of MARKET_PROFILES){expect(CURRENCY_RULES[m.currency],m.id).toBeTruthy();expect(STORE_LABELS[m.language],m.id).toBeTruthy();expect(m.path).toMatch(/^[a-z]{2}-[a-z]{2}$/);expect(m.pl.po).toMatch(/^po \S+u$/);}
    expect(new Set(MARKET_PROFILES.map(m=>m.currency))).toEqual(new Set(['PLN','EUR','CHF','CZK','HUF','RON','SEK','DKK','NOK','GBP']));
  });
});

describe('język klienta w poleceniach',()=>{
  it('rynek PL dostaje dokładnie dotychczasowe polecenia (te same bajty)',()=>{
    const j=jezyk(PL);for(const [,v] of prompts){expect(localizePrompt(v,j)).toBe(v);expect(withCustomerLanguage(v,j)).toBe(v);}
    expect(videoLanguageRule(j)).toBe('');
  });
  it('rynek DE nie zostawia wymogu polskich tekstów w żadnej ścieżce generatora; zdania dla operatora zostają po polsku',()=>{
    for(const m of [DE,CZ,snapshotMarket('fr-BE','global-default'),snapshotMarket('nl-BE','global-default')]){
      const j=jezyk(m);
      for(const [name,v] of prompts)expect(polishResidue(withCustomerLanguage(v,j)),`${m.id} ${name}`).toEqual([]);
    }
    const review=localizePrompt(opus.OPUS_REVIEW_METHOD,jezyk(DE));
    expect(review).toContain('defect jednym zdaniem po polsku');expect(review).toContain('z poprawnymi znakami języka niemieckiego');
    expect(localizePrompt(CREATIVE_DIRECTION,jezyk(DE))).toContain('Render every quoted German text exactly once');
  });
  it('polecenia składane w sesjach (kopie, Własne, film, mowa, render) po lokalizacji nie wymagają polskiego dla DE',()=>{
    const j=jezyk(DE);
    for(const f of ['backend/copy-session.ts','backend/own/session.ts','backend/own/prompts.ts','backend/own/film.ts','backend/copy-video-prompt.ts','backend/copy-video-film.ts','backend/copy-video-direct.ts','backend/copy-speech.ts','backend/own/opus-author.ts','backend/own/studio.ts','backend/own/session-studio.ts','backend/media-tools.ts']){
      const literals=[...readFileSync(f,'utf8').matchAll(/`([^`]{40,})`|'([^'\n]{40,})'/g)].map(x=>x[1]??x[2]).filter(l=>!/^\s*\/\*\*|polski\?prompt|nadal wymaga polskich napisów/.test(l));
      expect(literals.flatMap(l=>polishResidue(localizePrompt(l,j))),f).toEqual([]);
    }
  });
  it('zasada języka i mowy niesie locale, language_code i bramkę odsłuchu',()=>{
    const j=jezyk(DE);
    expect(customerLanguageRule(j)).toContain('po niemiecku (de-DE)');
    expect(videoLanguageRule(j)).toContain('language_code="de"');expect(videoLanguageRule(j)).toContain('Czeka na odsłuch');
    expect(customerLanguageRule(jezyk(snapshotMarket('en-GB','global-default')))).toContain('każdy zakaz „angielskich słów/napisów”');
  });
});

describe('ceny w walucie rynku',()=>{
  const fx={effective_date:'2026-10-16',rates:{PLN:1,USD:3.6,EUR:4.25,CNY:0.5,CZK:0.17,SEK:0.38}};
  const source={product_id:'1',sku_id:'2',price:5,currency:'USD',shipping:14,shipping_currency:'CNY'};
  it('PL: cena × 3 + dostawa i końcówki x,99 zł',()=>{
    const p=computePricing(source,fx);
    // 18 × 3 + 7 + cło i opłaty UE paczki z Chin (6,15 € × 4,25 = 26,14 zł) = 87,14 → 87,99 zł, ale próg zarobku 25%
    // ((25 + 26,14 + 1) ÷ (1/1,23 − 1,5% − 25%) = 95,14) podnosi cenę do 95,99 zł.
    expect(p).toMatchObject({currency:'pln',product_cost_amount:1800,shipping_cost_amount:700,cogs_amount:2500,import_fee_amount:2614,floor_amount:9599,unit_amount:9599});
    // 95,99 zł to cena docelowa (po przecenie); na start × 4/3 w górę do x,99 zł (startPrice).
    expect(p).toMatchObject({regular_amount:12799,discount_pct:25});
  });
  // Za granicą (koszt SKU + dostawa do kraju) × 3 to cena sprzedaży, × 4 cena regularna (przekreślona), bez zatwierdzania.
  it('DE: (koszt SKU + fracht do kraju klienta) × 3, cena regularna × 4, w EUR przez kurs krzyżowy, końcówka x,99 €',()=>{
    const p=computePricing({...source,country:'DE'},fx,new Date(),DE);
    // 5 USD × 3,6 / 4,25 = 4,24 EUR + 14 CNY × 0,5 / 4,25 = 1,65 EUR = 5,89 → × 3 = 17,67 + cło i opłaty DE (5 € + VAT 19% = 5,95 €)
    // = 23,62 → 23,99 €; × 4 = 23,56 + 5,95 = 29,51 → 29,99 €.
    expect(p.currency).toBe('eur');expect(p.cogs_amount).toBe(424+165);expect(p.import_fee_amount).toBe(595);expect(p.unit_amount).toBe(2399);expect(p.regular_amount).toBe(2999);
    expect(p.discount_pct).toBe(20);expect(p.multiplier).toBe(3);expect(p.formula).toContain('w EUR');expect(p.formula).toContain('× 4 + cło i opłaty = cena regularna');
    expect(p.fx.rates).toEqual({USD:3.6,CNY:0.5,EUR:4.25});
  });
  it('CZ i SE: pełne korony kończące się na 9, bez symbolu PLN ani EUR',()=>{
    const cz=computePricing({...source,country:'CZ'},fx,new Date(),CZ),se=computePricing({...source,country:'SE'},fx,new Date(),SE);
    expect(cz.currency).toBe('czk');expect(cz.unit_amount%1000).toBe(900);expect(cz.unit_amount).toBeGreaterThanOrEqual(cz.cogs_amount*3);
    expect(cz.regular_amount%1000).toBe(900);expect(cz.regular_amount).toBeGreaterThanOrEqual(cz.cogs_amount*4);
    expect(se.currency).toBe('sek');expect(se.unit_amount%1000).toBe(900);
    for(const p of [cz,se])expect(p.regular_amount).toBeGreaterThan(p.unit_amount);
    expect(regularPrice(49900,CURRENCY_RULES.CZK)).toBeGreaterThan(49900);
  });
  it('brak kursu waluty klienta to czekanie, nie kurs 1',()=>{
    expect(()=>computePricing(source,{effective_date:'x',rates:{PLN:1,USD:3.6,CNY:0.5}},new Date(),DE)).toThrow('kurs NBP dla EUR');
  });
  it('blok ceny sklepu DE: format i napisy klienta; PL bez zmian',()=>{
    const de=offerView({price:2399,currency:'eur',regular_price:2999,lowest_30d:2999,discount_pct:20},DE);
    expect(de).toMatchObject({currency:'EUR',text:{price:'23,99\u00a0€',regular_price:'29,99\u00a0€',shipping:'Kostenloser Versand',lowest_30d_label:'Niedrigster Preis der letzten 30 Tage vor der Preissenkung'}});
    expect(offerView(null,DE).text.placeholder).toBe('Preis in Vorbereitung');
    expect(offerView({price:9999,discount_pct:null})).toMatchObject({currency:'PLN',text:{price:'99,99 zł',shipping:'Darmowa dostawa'}});
  });
});

describe('wycena dostawy do kraju klienta',()=>{
  const ok={countryIsoCode:'DE',skuFound:true,saleable:true,stock:12,offerSalePrice:4.2,currency:'USD',shippingOptions:[{serviceName:'CAINIAO_STANDARD',estimatedDeliveryTime:'8-14day',freightAmount:3.1,freightCurrency:'USD',errorCode:'0'},{serviceName:'AE_STD',freightAmount:2.5,freightCurrency:'USD',errorCode:'0',estimatedDeliveryTime:'12-20day'}]};
  it('najtańsza opcja w zasadzie sklepu (dostawa do 14 dni), potem do 30 i do 90 dni; dłuższa albo bez terminu blokuje sprzedaż',()=>{
    // Zasada sklepu: tańsza AE_STD (12–20 dni) przegrywa z CAINIAO_STANDARD (8–14 dni).
    expect(quoteFromResponse(ok,'DE',1,'1','2')).toMatchObject({status:'ok',sku:{price:4.2,currency:'USD'},shipping:{service:'CAINIAO_STANDARD',amount:3.1,min_days:8,max_days:14}});
    const slow={...ok,shippingOptions:[ok.shippingOptions[1],{...ok.shippingOptions[1],serviceName:'SLOW_PLUS',freightAmount:4,estimatedDeliveryTime:'15-25day'}]};
    expect(quoteFromResponse(slow,'DE',1,'1','2')).toMatchObject({status:'ok',shipping:{service:'AE_STD',amount:2.5,min_days:12,max_days:20}});
    // Termin do 90 dni przechodzi sam; dłuższy albo bez terminu w dniach — powód blokady.
    for(const days of [14,20,31,90])expect(deliveryRuleProblem({max_days:days},'DE')).toBeNull();
    expect(deliveryRuleProblem({max_days:91},'DE')).toBe('Dostawa AliExpress do kraju DE trwa do 91 dni, a sklep przyjmuje dostawę najdłużej do 90 dni. Wybierz ofertę z dostawą do 90 dni.');
    expect(deliveryRuleProblem({max_days:null},'DE')).toContain('nie podał terminu');expect(deliveryRuleProblem({max_days:null},'DE')).not.toContain('14 dni');
    // Bez opcji w 14 dniach: tańsza do 30 dni wygrywa z tańszą wolniejszą, a znany termin do 90 dni z opcją bez terminu.
    const far={...ok,shippingOptions:[{...ok.shippingOptions[1],serviceName:'FREE_SLOW',freightAmount:0,estimatedDeliveryTime:'40-60day'},{...ok.shippingOptions[1],serviceName:'MID',freightAmount:3,estimatedDeliveryTime:'18-28day'}]};
    expect(quoteFromResponse(far,'DE',1,'1','2')).toMatchObject({status:'ok',shipping:{service:'MID',max_days:28}});
    const unknown={...ok,shippingOptions:[{...ok.shippingOptions[1],serviceName:'CHOICE',freightAmount:0,estimatedDeliveryTime:'90'},{...ok.shippingOptions[1],serviceName:'SLOW',freightAmount:2,estimatedDeliveryTime:'40-60day'}]};
    expect(quoteFromResponse(unknown,'DE',1,'1','2')).toMatchObject({status:'ok',shipping:{service:'SLOW',max_days:60}});
    expect(deliveryDays('15-30 days')).toEqual({min_days:15,max_days:30});
    // Jednostka ma znaczenie dla zasady 14 dni: tygodnie na dni, godzin i miesięcy nie zgadujemy.
    expect(deliveryDays('2-3 weeks')).toEqual({min_days:14,max_days:21});expect(deliveryDays('1-2 weeks')).toEqual({min_days:7,max_days:14});expect(deliveryDays('2w')).toEqual({min_days:14,max_days:14});
    expect(deliveryDays('1 week to 3 weeks')).toEqual({min_days:7,max_days:21});expect(deliveryDays('1w-3w')).toEqual({min_days:7,max_days:21});expect(deliveryDays('2 days to 5 days')).toEqual({min_days:2,max_days:5});
    expect(deliveryDays('3 days to 1 week')).toEqual({min_days:3,max_days:7});expect(deliveryDays('10 days to 3 weeks')).toEqual({min_days:10,max_days:21});expect(deliveryDays('7 to 14 business days')).toEqual({min_days:7,max_days:14});
    expect(deliveryDays('od 3 do 20 dni')).toEqual({min_days:null,max_days:null});
    expect(deliveryDays('24-48 hours')).toEqual({min_days:null,max_days:null});expect(deliveryDays('1-2 months')).toEqual({min_days:null,max_days:null});
  });
  it('brak trasy albo SKU to jawne „unsupported”, bez podmiany na wycenę do PL',()=>{
    expect(quoteFromResponse({...ok,shippingOptions:[],shippingError:'not deliverable'},'DE',1,'1','2')).toMatchObject({status:'unsupported',error:expect.stringContaining('nie dostarcza wybranego SKU do kraju DE z magazynu CN (not deliverable)')});
    expect(quoteFromResponse({...ok,countryIsoCode:'SE',skuFound:false},'SE',1,'1','2').status).toBe('unsupported');
    expect(()=>quoteFromResponse({...ok,countryIsoCode:'PL'},'DE',1,'1','2')).toThrow('nie potwierdził wyceny dla kraju DE');
  });
});

describe('maile w języku zamówienia',()=>{
  const base:EmailContext={orderNumber:'VXL-1A2B3C4D',storeName:'Vexilo',brand:'Vexilo',storeUrl:'https://vexilo.example/de-de/',logoUrl:null,productImageUrl:null,customerName:'Anna Schmidt',productName:'Vexilo Handschuh',quantity:1,unitAmount:2399,totalAmount:2399,currency:'eur',
    shippingAddress:{fullName:'Anna Schmidt',addressLine1:'Hauptstr. 1',zipCode:'10115',city:'Berlin',countryIsoCode:'DE',phoneNumber:'+491701234567'},trackingNumber:'LP123',trackingStatus:null};
  it('DE: niemiecki temat, treść, kwoty i stała zasada dostawy; bez obietnicy wysłanej paczki',()=>{
    const m=confirmationEmail({...base,locale:'de-DE'});
    expect(m.subject).toBe('Vexilo — Bestellung VXL-1A2B3C4D eingegangen');expect(m.html).toContain('<html lang="de">');expect(m.html).toContain('23,99\u00a0€');
    expect(m.text).toContain('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen.');expect(m.text).toContain('Deutschland');expect(m.text).not.toMatch(/Dziękujemy|zł|7–14 dni/);
    expect(trackingEmail({...base,locale:'de-DE'}).subject).toBe('Vexilo — Dein Paket zur Bestellung VXL-1A2B3C4D ist unterwegs');
  });
  it('CZ i SE: język i waluta zamówienia',()=>{
    const cz=confirmationEmail({...base,currency:'czk',unitAmount:59900,totalAmount:59900,locale:'cs-CZ',shippingAddress:{...base.shippingAddress,countryIsoCode:'CZ'}});
    expect(cz.subject).toBe('Vexilo — Objednávka VXL-1A2B3C4D přijata');expect(cz.text).toMatch(/599,00\sKč/);expect(cz.text).toContain('Česko');expect(cz.text).toContain('Odeslání do 1 pracovního dne, doručení do 14 dnů.');
    expect(confirmationEmail({...base,currency:'sek',locale:'sv-SE'}).subject).toBe('Vexilo — Beställning VXL-1A2B3C4D mottagen');
  });
  it('zamówienie bez rynku (sklep PL) ma polski szablon ze stałą zasadą dostawy; język z zamówienia, nie z panelu',()=>{
    // Zasada sklepu: ten sam zapis co na stronie i w regulaminie — nie szacunek AliExpress z zamówienia.
    const pl=confirmationEmail({...base,currency:'pln'});expect(pl.subject).toBe('Vexilo — Zamówienie VXL-1A2B3C4D przyjęte');
    expect(pl.text).toContain('Wysyłka w 1 dzień roboczy, dostawa do 14 dni.');expect(pl.html).toContain('Wysyłka w 1 dzień roboczy, dostawa do 14 dni.');expect(pl.text).not.toMatch(/7–14|2–10|Przewidywany czas/);
    expect(orderLocale({metadata:{locale:'de-DE',delivery_days:'8-14'}})).toEqual({locale:'de-DE'});
    expect(orderLocale({metadata:{},store_market:{content_locale:'fr-BE'}})).toEqual({locale:'fr-BE'});
    expect(orderLocale({metadata:{}})).toEqual({});expect(orderLocale({metadata:{delivery_days:'2-10'}})).toEqual({});
    for(const l of ['de','fr','nl','it','es','pt','cs','sk','sv','da','nb','fi','en'])expect(emailStrings(l),l).toBeTruthy();
  });
});

describe('sklep rynku',()=>{
  it('każdy język profili ma napisy ceny i publiczne komunikaty sklepu (bez polskich ani angielskich zastępstw)',()=>{
    const kinds=['sale_not_ready','invalid_quantity','invalid_request','checkout_unavailable','price_unavailable','not_found'] as const;
    for(const m of MARKET_PROFILES.filter(p=>p.language!=='pl')){
      expect(STORE_LABELS[m.language],m.id).toBeTruthy();
      const e=STORE_ERRORS[m.language];expect(e,`${m.id}: brak komunikatów sklepu`).toBeTruthy();
      for(const k of kinds){expect(e[k]?.trim(),`${m.id}.${k}`).toBeTruthy();expect(e[k],`${m.id}.${k}`).not.toMatch(/Nieprawidłowa|Błąd|Brak identyfikatora|Cena chwilowo|Podgląd wyglądu|Nie znaleziono/);
        if(m.language!=='en')expect(e[k],`${m.id}.${k} = angielski`).not.toBe(STORE_ERRORS.en[k]);}
    }
  });
  it('polecenia kreatora i odbioru DE: bez zł i polskich napisów, z walutą, napisami ceny i ścieżką względną',()=>{
    for(const text of [STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION,STORE_VISUAL_BUILD_INSTRUCTION,STORE_VISUAL_REVIEW_INSTRUCTION]){
      const out=localizeStoreInstruction(text,DE)+'\n'+storeMarketRule(DE,{route:{domain:'vexilo.example',path:'de-de'}});
      expect(polishResidue(out)).toEqual([]);expect(out).not.toMatch(/\d zł|x,99 zł|Darmowa dostawa|Cena w przygotowaniu/);
      expect(out).toContain('<html lang="de"');expect(out).toContain('/de-de/');
      // Stała zasada dostawy w języku rynku — ten sam zapis co w mailu potwierdzenia.
      expect(out).toContain('„Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen”');expect(out).not.toContain('Wysyłka w 1 dzień roboczy');
      expect(localizeStoreInstruction(text,PL)).toBe(text);
    }
    expect(localizeStoreInstruction(STORE_SALE_BUILD_INSTRUCTION,DE)).toContain('w EUR, w górę do końcówki x,99 €');
  });
  it('dostawa do kraju ponad 14 dni (do 90): klient dostaje prawdziwy termin w języku kraju, nie „14 Tagen”',()=>{
    expect(marketDeliveryPromise(DE,{max_days:13})).toEqual({max_days:14,text:'Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen',basis:'rule'});
    const long=marketDeliveryPromise(DE,{max_days:17});
    expect(long).toEqual({max_days:17,text:'Versand innerhalb von 1 Werktag, Lieferung innerhalb von 17 Tagen',basis:'selected_offer'});
    // Bez terminu do 90 dni sprzedaż do kraju i tak stoi — zostaje zasada (nie ma czego obiecać).
    for(const d of [null,{max_days:null},{max_days:91}])expect(marketDeliveryPromise(DE,d).basis).toBe('rule');
    const rule=storeMarketRule(DE,{route:null,promise:long});
    expect(rule).toContain('„Versand innerhalb von 1 Werktag, Lieferung innerhalb von 17 Tagen”');expect(rule).not.toContain('dokładnie ten zapis przy bloku ceny, w FAQ, regulaminie i stronie zwrotów (ten sam serwer');
    expect(polishResidue(rule)).toEqual([]);
    expect(storeMarketRule(DE,{route:null,promise:marketDeliveryPromise(DE,{max_days:10})})).toContain('stała zasada sklepu: „Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen”');
    // Sprawdzenie paczki kraju: dawna zasada w języku rynku to nieprawdziwa obietnica, brak terminu kraju — poprawka przed odbiorem.
    expect(ruleDeliveryPhrase(DE)).toBe('Lieferung innerhalb von 14 Tagen');expect(ruleDeliveryPhrase(PL)).toBeNull();
    const page=(text:string)=>[{path:'index.html',bytes:Buffer.from(`<p>${text}</p>`)},{path:'regulamin.html',bytes:Buffer.from(text)},{path:'returns.html',bytes:Buffer.from(text)}];
    expect(deliveryPromiseProblems(page(long.text),long,ruleDeliveryPhrase(DE))).toEqual([]);
    const stale=deliveryPromiseProblems(page('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen'),long,ruleDeliveryPhrase(DE));
    expect(stale[0]).toContain('Strona obiecuje dostawę do 14 dni (index.html, regulamin.html, returns.html)');expect(stale[1]).toContain('Brak terminu dostawy sklepu „Versand innerhalb von 1 Werktag, Lieferung innerhalb von 17 Tagen”');
    // Widerrufsrecht 14 Tage to prawo odstąpienia, nie termin dostawy.
    expect(deliveryPromiseProblems(page(`${long.text}. Widerruf innerhalb von 14 Tagen`),long,ruleDeliveryPhrase(DE))).toEqual([]);
  });
  it('paczka DE z polskimi napisami interfejsu albo lang=pl wraca do poprawki; sklep PL bez tej kontroli',()=>{
    const files=[{path:'index.html',bytes:Buffer.from('<html lang="pl"><body><button>Kup teraz</button><p>Darmowa dostawa</p></body></html>')},{path:'app.js',bytes:Buffer.from('const x="Kostenloser Versand"')}];
    expect(polishUiProblems(files,DE)).toEqual(['index.html: „Kup teraz”','index.html: <html lang="pl"> zamiast „de”']);
    expect(polishUiProblems([{path:'index.html',bytes:Buffer.from('<html lang="de"><p>Jetzt kaufen</p></html>')}],DE)).toEqual([]);
    expect(polishUiProblems(files,PL)).toEqual([]);
  });
  it('propozycje domen dla rynku zagranicznego bez „polska”/„sklep”',()=>{
    expect(domainCandidates('Vexilo').some(d=>/polska|sklep/.test(d))).toBe(false);
    expect(domainCandidates('Vexilo').every(d=>d.endsWith('.com'))).toBe(true);
  });
});

// Sklep sam wykrywa kraj odwiedzającego — wersja kraju, w kraju dwujęzycznym język przeglądarki, bez wersji kraju język.
describe('wersja sklepu dla odwiedzającego',()=>{
  const alt=['pl-PL','de-DE','fr-BE','nl-BE'].map((id,i)=>({hreflang:id,href:i?`https://x.example/${id.toLowerCase()}/`:'https://x.example/'}));
  it('kraj, potem język',()=>{
    expect(pickVersion(alt,'DE',[])).toBe('https://x.example/de-de/');
    expect(pickVersion(alt,'BE',['nl','fr'])).toBe('https://x.example/nl-be/');
    expect(pickVersion(alt,'BE',['en'])).toBe('https://x.example/fr-be/');
    expect(pickVersion(alt,'PL',['de'])).toBe('https://x.example/');
    expect(pickVersion(alt,'AT',['de'])).toBe('https://x.example/de-de/');
    expect(pickVersion(alt,'US',['en'])).toBeNull();
    expect(pickVersion(alt,null,['fr'])).toBe('https://x.example/fr-be/');
  });
});
