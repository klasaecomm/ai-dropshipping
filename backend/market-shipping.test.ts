// Wycena dostawy do kraju klienta: brak kwoty frachtu nie jest darmową dostawą, opcje w różnych
// walutach nie są porównywane gołymi kwotami (kurs NBP z zapisem albo jawny brak wyboru), odpowiedź dla innego magazynu
// niż zapytany nie jest wyceną tej trasy.
import {describe,expect,it} from 'vitest';
import {catalogDelivery,cheapestOption,freightAmount,quoteFromResponse,shippingCurrencies} from './market-shipping';

const opt=(serviceName:string,freightAmount:unknown,freightCurrency:unknown,extra:any={})=>({serviceName,freightAmount,freightCurrency,errorCode:'0',estimatedDeliveryTime:'8-14day',...extra});
const base={countryIsoCode:'DE',skuFound:true,saleable:true,stock:5,offerSalePrice:4.2,currency:'USD',shippingError:null};
const FX={effective_date:'2026-10-17',rates:{PLN:1,USD:4,CNY:0.55,EUR:4.3}};

describe('kwota i waluta frachtu',()=>{
  it('null, undefined, pusty i błędny zapis to brak kwoty; rzeczywiste 0 zostaje zerem',()=>{
    for(const v of [null,undefined,'','  ','abc','1,5',NaN,-1,Infinity,{},[]])expect(freightAmount(v),String(v)).toBeNull();
    expect(freightAmount(0)).toBe(0);expect(freightAmount('0')).toBe(0);expect(freightAmount('2.50')).toBe(2.5);expect(freightAmount(3.1)).toBe(3.1);
  });
  it('opcja bez kwoty nie wygrywa jako darmowa; same opcje bez kwoty to nieznany koszt, nie brak trasy ani 0',()=>{
    const choice=cheapestOption([opt('NULL_FREIGHT',null,'USD'),opt('EMPTY','', 'USD'),opt('AE_STD',2.5,'USD')]);
    expect(choice).toMatchObject({ok:true,amount:2.5,currency:'USD',option:{serviceName:'AE_STD'}});
    const unknown=quoteFromResponse({...base,shippingOptions:[opt('NULL_FREIGHT',null,'USD'),opt('NO_CURRENCY',1.2,null)]},'DE',1,'1','2');
    expect(unknown).toMatchObject({status:'unsupported',reason:'unknown_cost',shipping:null});expect(unknown.error).toContain('koszt nieznany');
    const free=quoteFromResponse({...base,shippingOptions:[opt('FREE',0,'USD'),opt('PAID',3,'USD')]},'DE',1,'1','2');
    expect(free).toMatchObject({status:'ok',shipping:{service:'FREE',amount:0,currency:'USD',compared_fx:null}});
    expect(quoteFromResponse({...base,shippingOptions:[opt('ERR',1,'USD',{errorCode:'B_NOT_DELIVER'})],shippingError:'no route'},'DE',1,'1','2')).toMatchObject({status:'unsupported',reason:'no_route'});
  });
  it('różne waluty: bez kursu brak wyboru (1 CNY nie wygrywa z 2 USD), z kursem NBP porównanie z zapisanymi kursami',()=>{
    const mixed=[opt('CNY_LINE',1,'CNY'),opt('USD_LINE',2,'usd ')];
    expect(shippingCurrencies(mixed)).toEqual(['CNY','USD']);
    expect(cheapestOption(mixed)).toMatchObject({ok:false,reason:'currency_incomparable'});
    const blocked=quoteFromResponse({...base,shippingOptions:mixed},'DE',1,'1','2');
    expect(blocked).toMatchObject({status:'unsupported',reason:'currency_incomparable',shipping:null});expect(blocked.error).toContain('CNY, USD');
    // 1 CNY = 0,55 zł < 2 USD = 8 zł → CNY; 10 CNY = 5,50 zł > 1 USD = 4 zł → USD (nie najmniejsza goła kwota).
    expect(cheapestOption(mixed,FX)).toMatchObject({ok:true,currency:'CNY',amount:1,compared_fx:{table:'A',effective_date:'2026-10-17',rates:{CNY:0.55,USD:4}}});
    const usd=quoteFromResponse({...base,shippingOptions:[opt('CNY_LINE',10,'CNY'),opt('USD_LINE',1,'USD')]},'DE',1,'1','2',undefined,{fx:FX});
    expect(usd).toMatchObject({status:'ok',shipping:{service:'USD_LINE',amount:1,currency:'USD',compared_fx:{rates:{CNY:0.55,USD:4}}}});
    expect(cheapestOption([opt('A',1,'CNY'),opt('B',2,'XAF')],FX)).toMatchObject({ok:false,reason:'currency_incomparable',problem:expect.stringContaining('brak kursu NBP dla XAF')});
    // Ta sama waluta zapisana różnie (wielkość liter, spacje) to jedna waluta — bez kursu.
    expect(cheapestOption([opt('A',3,'usd'),opt('B',2,' USD')])).toMatchObject({ok:true,amount:2,currency:'USD',compared_fx:null});
  });
  it('wycena zapisuje magazyn nadania; odpowiedź dla innego magazynu niż zapytany jest odrzucana',()=>{
    expect(quoteFromResponse({...base,shipFromCountryIsoCode:'ES',shippingOptions:[opt('ES_LINE',1,'EUR')]},'DE',1,'1','2',undefined,{origin:'ES'})).toMatchObject({status:'ok',ship_from:'ES'});
    expect(()=>quoteFromResponse({...base,shipFromCountryIsoCode:'CN',shippingOptions:[opt('CN_LINE',1,'USD')]},'DE',1,'1','2',undefined,{origin:'ES'})).toThrow('zamiast z magazynu ES');
    expect(quoteFromResponse({...base,shippingOptions:[]},'DE',1,'1','2').error).toContain('z magazynu CN');
  });
});

describe('termin dostawy sklepu PL z catalog_product',()=>{
  it('wolniejsza niewybrana usługa nie blokuje wycenionej dostawy do 14 dni',()=>{
    const options=[opt('FREE',0,'USD',{estimatedDeliveryTime:'7-14day'}),opt('SLOW',3,'USD',{estimatedDeliveryTime:'10-18day'})];
    expect(catalogDelivery({shipping_cost:0,shipping_currency:'USD',shipping_options:options})).toMatchObject({service:'FREE',max_days:14});
    expect(catalogDelivery({shipping_cost:3,shipping_currency:'USD',shipping_options:options})).toMatchObject({service:'SLOW',max_days:18});
    const samePrice=[...options,opt('OTHER_FREE',0,'CNY',{estimatedDeliveryTime:'9-18day'})];
    expect(catalogDelivery({shipping_cost:0,shipping_currency:'USD',shipping_options:samePrice})).toMatchObject({max_days:18});
    expect(catalogDelivery({shipping_service:'FREE',shipping_cost:0,shipping_currency:'USD',shipping_options:samePrice})).toMatchObject({service:'FREE',max_days:14});
    expect(catalogDelivery({shipping_service:'FREE',shipping_cost:3,shipping_currency:'USD',shipping_options:options})).toBeNull();
  });
  it('od najkrótszego do najdłuższego szacunku użytecznych opcji; opcje z błędem i bez szacunku pomijane',()=>{
    // Opcje oferty: magazyn w Hiszpanii, strona i regulamin „2–10 dni”, mail miał na sztywno „7–14 dni roboczych”.
    const options=[opt('GLS_ES',0,'CNY',{estimatedDeliveryTime:'2-9day'}),opt('DHL_ES',0,'CNY',{estimatedDeliveryTime:'2-10day'}),opt('SPAIN_OVERSEAS_DHL',0,'CNY',{estimatedDeliveryTime:'3-10day'}),
      opt('BROKEN',0,'CNY',{errorCode:'1',estimatedDeliveryTime:'1-30day'}),opt('NO_ESTIMATE',0,'CNY',{estimatedDeliveryTime:null})];
    expect(catalogDelivery({shipping_options:options,checked_at:'2026-10-20T16:15:41.868Z'})).toEqual({country:'PL',service:'GLS_ES, DHL_ES, SPAIN_OVERSEAS_DHL, NO_ESTIMATE',min_days:2,max_days:10,estimated:'2-10day',checked_at:'2026-10-20T16:15:41.868Z'});
    expect(catalogDelivery({shipping_options:[opt('X',0,'CNY',{estimatedDeliveryTime:null})]})).toBeNull();
    expect(catalogDelivery({})).toBeNull();
    expect(catalogDelivery(null)).toBeNull();
  });
});
