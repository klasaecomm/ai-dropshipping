// Sklep a obecna oferta AliExpress (dostawca zmienił się po publikacji sklepu).
import {describe,expect,it} from 'vitest';
import {compareStoreToOffer,mismatchText,supplierEditNotes,supplierSyncKey,supplierSyncProblem,type StoreBasis} from './store-drift';

const OLD='1005000000500150',NEW='1005000000500210';
// Zapis sklepu (store_build_runs.offer): stara aukcja, wariant 585, dostawa do 18 dni; 5 przypiętych SKU.
const basis:StoreBasis={product_id:OLD,sku_id:'12000000000500170',price:26.00,currency:'USD',shipping:130.00,shipping_currency:'CNY',delivery_max_days:18,
  pins:['12000000000500170','12000000000500160','12000000000500190','12000000000500180','12000000000500150']};
const toPln=(v:unknown,c:unknown)=>v==null?null:Number(v)*({USD:3.92,CNY:0.5873,PLN:1} as any)[String(c)];
const option=(time:string)=>[{serviceName:'CAINIAO_STANDARD_SG_AIR',freightAmount:140.00,freightCurrency:'CNY',estimatedDeliveryTime:time}];
const now={product_id:NEW,sku_id:'12000000000500230',price:29.90,currency:'USD',shipping_cost:140.00,shipping_currency:'CNY',shipping_service:'CAINIAO_STANDARD_SG_AIR',
  shipping_options:option('9-19day'),variant:{label:'Basic standard / One Size'}};

describe('compareStoreToOffer',()=>{
  it('inna aukcja: krytyczne, z kosztem przed i po; termin z oferty różny od obietnicy na stronie — uwaga',()=>{
    const items=compareStoreToOffer(basis,now,toPln);
    expect(items.map(i=>[i.kind,i.severity])).toEqual([['offer','critical'],['delivery','warning']]);
    expect(items[0].text).toContain(`Sklep sprzedaje i zamawia aukcję ${OLD}, a dostawcą jest teraz aukcja ${NEW} „Basic standard / One Size”`);
    expect(items[0].text).toContain('było 178,27 zł, teraz 199,43 zł');
    expect(items[1].text).toBe('Strona obiecuje dostawę do 18 dni, a obecna oferta dowozi w 9–19 dni.');
  });
  it('ta sama aukcja i wariant, podobny koszt i termin: brak rozjazdów',()=>{
    const same={...now,product_id:OLD,sku_id:basis.sku_id,price:26.25,shipping_cost:130.00,shipping_options:option('10-17day')};
    expect(compareStoreToOffer(basis,same,toPln)).toEqual([]);
    // Dzień dłużej niż obietnica na stronie — już uwaga.
    expect(compareStoreToOffer(basis,{...same,shipping_options:option('10-19day')},toPln).map(i=>i.kind)).toEqual(['delivery']);
  });
  it('ta sama aukcja: inny główny wariant to uwaga; kolory, których nie ma w ofercie — główny krytyczny; koszt +10 zł i 10% — uwaga',()=>{
    const sp={...now,product_id:OLD,sku_id:'12000000000500160',price:40,shipping_cost:130.00,shipping_options:option('10-18day'),
      offer_refresh:{status:'available',variants:[{sku_id:'12000000000500160'},{sku_id:'12000000000500190'}]}};
    const items=compareStoreToOffer(basis,sp,toPln);
    expect(items.map(i=>[i.kind,i.severity])).toEqual([['sku','warning'],['colors','critical'],['cost','warning']]);
    expect(items[1].text).toBe('3 z 5 wariantów sklepu nie ma już w ofercie AliExpress — klient nie kupi tych kolorów.');
    expect(items[2].text).toContain('zmienił się z 178,27 zł na 233,15 zł');
  });
  it('bez kursu albo bez terminu po jednej stronie — tylko to, co da się porównać',()=>{
    expect(compareStoreToOffer({...basis,delivery_max_days:null},now).map(i=>i.kind)).toEqual(['offer']);
    expect(compareStoreToOffer(basis,{...now,product_id:OLD,sku_id:basis.sku_id,shipping_options:[]})).toEqual([]);
  });
});

describe('mismatchText i notatka dla agenta',()=>{
  it('kasa i kampania: tylko inna aukcja (inny wariant tej samej aukcji nie blokuje)',()=>{
    expect(mismatchText({product_id:OLD,sku_id:'1'},{product_id:NEW,sku_id:'2'})).toContain('System dostosuje sklep automatycznie');
    expect(mismatchText({product_id:OLD,sku_id:'1'},{product_id:OLD,sku_id:'2'})).toBeNull();
    expect(mismatchText({product_id:OLD},null)).toBeNull();
  });
  it('notatka mówi, że zmiana SKU jest świadoma, i każe nie budować od nowa',()=>{
    const text=supplierEditNotes(compareStoreToOffer(basis,now,toPln),now);
    expect(text).toContain(`product_id ${NEW}, sku_id 12000000000500230`);
    expect(text).toContain('wyjątek od zasady „zachowaj SKU”');
    expect(text).toContain('Nie buduj sklepu od nowa');
    expect(text).toContain('1. Sklep sprzedaje i zamawia aukcję');
  });
});

it('dostawa w 14 dniach nie zleca bez końca poprawki obietnicy „do 14 dni”',()=>{
 const b={...basis,product_id:now.product_id,sku_id:now.sku_id,price:now.price,shipping:now.shipping_cost,delivery_max_days:14,pins:[]};
 expect(compareStoreToOffer(b,{...now,shipping_options:option('8-11day')},toPln)).toEqual([]);
 expect(compareStoreToOffer({...b,delivery_max_days:18},{...now,shipping_options:option('8-11day')},toPln).map(i=>i.kind)).toEqual(['delivery']);
});
it('automat czeka na akceptację i wysyłkę, nie wybiera sam propozycji ani wyprzedanej oferty',()=>{
 const sp={...now,ready:true,red_flags:['Mało zamówień']};
 expect(supplierSyncProblem(sp)).toContain('zaakceptuj');
 const accepted={...sp,red_flags_accepted:{flags:sp.red_flags}};
 expect(supplierSyncProblem(accepted)).toBeNull();
 expect(supplierSyncProblem({...accepted,shipping_choice_needed:true})).toContain('wybór wysyłki');
 expect(supplierSyncProblem({...accepted,offer_refresh:{status:'unavailable',problem:'Brak towaru'}})).toBe('Brak towaru');
 expect(supplierSyncProblem({...accepted,offer_refresh:{status:'unconfirmed'}})).toContain('potwierdzenie dostępności');
 expect(supplierSyncProblem({...accepted,ready:false})).not.toBeNull();
 const noPL={...accepted,offer_refresh:{status:'unavailable',reason:'no_route',country:'PL',problem:'Brak dostawy PL'}};
 expect(supplierSyncProblem(noPL)).toBe('Brak dostawy PL');
 expect(supplierSyncProblem(noPL,'DE')).toBeNull();
});
it('cel aktualizacji nie zmienia się z datą odświeżenia; zmienia się przy innym SKU, koszcie i terminie klienta',()=>{
 expect(supplierSyncKey(now)).toBe(supplierSyncKey({...now,checked_at:'jutro',offer_refresh:{at:'jutro'}}));
 expect(supplierSyncKey(now)).not.toBe(supplierSyncKey({...now,sku_id:'inny'}));
 expect(supplierSyncKey(now)).not.toBe(supplierSyncKey({...now,price:40}));
 expect(supplierSyncKey(now)).not.toBe(supplierSyncKey({...now,shipping_options:option('10-25day')}));
});
