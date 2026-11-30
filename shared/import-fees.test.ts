import {expect,it} from 'vitest';
import {closedWithoutShipping,importFeeMinor,importFeeRule,supplierBill} from './import-fees';

// Przykładowy rachunek (aliexpress.trade.ds.order.get): 2 × 1,68 USD towaru, 0,93 USD wysyłki, razem 11,13 USD,
// zamknięty bez płatności (end_reason PAYMENT_TIMEOUT_BUYER, AliExpress podał FINISH).
const child={shipping_discount_fee:{amount:'0.00',currency_code:'USD'},sale_fee:{amount:'3.36',currency_code:'USD'},end_reason:'PAYMENT_TIMEOUT_BUYER',
 actual_fee:{amount:'11.13',currency_code:'USD'},product_count:2,product_price:{amount:'1.68',currency_code:'USD'},shipping_fee:{amount:'0.93',currency_code:'USD'},
 actual_shipping_fee:{amount:'0.93',currency_code:'USD'},actual_tax_fee:{amount:'5.52',currency_code:'USD'}};
const unpaid={status:'FINISH',rawResponse:JSON.stringify({result:{order_status:'FINISH',logistics_info_list:[],pay_timeout_second:'7200',
 order_amount:{amount:'11.13',currency_code:'USD'},child_order_list:[child],logistics_status:'NO_LOGISTICS'}})};
const nbp={PLN:1,EUR:4.3627,USD:3.9714,CZK:.1803,HUF:.012069,RON:.8231};

it('cło i opłaty UE: paczka z Chin do Polski 5 € z VAT 23% ≈ 27 zł, magazyn w UE i kraj spoza UE bez opłat',()=>{
 const pl=importFeeRule({country:'PL',ship_from:'CN',at:new Date('2026-11-16T12:00:00Z')});
 expect(pl).toMatchObject({applies:true,duty_eur:3,handling_eur:2,vat_rate:.23,rule_eur:6.15,eur:6.15});
 expect(importFeeMinor(pl,'pln',nbp)).toBe(2684);
 // Magazyn nieznany = Chiny; Hiszpania — bez cła.
 expect(importFeeRule({country:'PL',ship_from:null}).applies).toBe(true);
 expect(importFeeRule({country:'PL',ship_from:'ES'})).toMatchObject({applies:false,eur:0});
 expect(importFeeMinor(importFeeRule({country:'PL',ship_from:'ES'}),'pln',nbp)).toBe(0);
 expect(importFeeRule({country:'US',ship_from:'CN'}).applies).toBe(false);
 // Opłata manipulacyjna od 1 listopada, cło od 1 lipca 2026.
 expect(importFeeRule({country:'PL',ship_from:'CN',at:new Date('2026-10-01T12:00:00Z')})).toMatchObject({duty_eur:3,handling_eur:0});
 expect(importFeeRule({country:'PL',ship_from:'CN',at:new Date('2026-06-01T12:00:00Z')}).applies).toBe(false);
 // Inne kraje: VAT kraju klienta, kwota w jego walucie.
 expect(importFeeRule({country:'HU',ship_from:'CN'}).rule_eur).toBe(6.35);
 expect(importFeeMinor(importFeeRule({country:'DE',ship_from:'CN'}),'eur',nbp)).toBe(595);
 // Współczynnik z rachunków w granicach 0,8–1,5.
 expect(importFeeRule({country:'PL',ship_from:'CN',factor:.964}).eur).toBe(5.93);
 expect(importFeeRule({country:'PL',ship_from:'CN',factor:9}).factor).toBe(1.5);
 expect(()=>importFeeMinor(pl,'pln',{PLN:1})).toThrow(/EUR/);
});

it('rachunek AliExpress z odpowiedzi zamówienia i zamknięcie bez wysyłki (FINISH po braku płatności to nie dostarczone)',()=>{
 const bill=supplierBill(unpaid)!;
 expect(bill).toMatchObject({currency:'USD',total:11.13,goods:3.36,shipping:.93,tax:5.52,extra:6.84,end_reason:'PAYMENT_TIMEOUT_BUYER',order_status:'FINISH'});
 expect(closedWithoutShipping(bill)).toBe(true);
 // Przepis z rachunkiem: 6,84 USD ≈ 6,23 € przy 6,15 € z przepisu — w granicy 5%.
 expect(Math.abs(bill.extra*nbp.USD/nbp.EUR/6.15-1)).toBeLessThan(.05);
 // Dostarczona paczka: FINISH z przesyłką i bez powodu zamknięcia.
 const delivered={status:'FINISH',rawResponse:JSON.stringify({result:{order_status:'FINISH',logistics_status:'BUYER_ACCEPT_GOODS',order_amount:{amount:'11.13',currency_code:'USD'},
  child_order_list:[{...child,end_reason:'buyer_accept_goods'}]}})};
 expect(closedWithoutShipping(supplierBill(delivered))).toBe(false);
 expect(supplierBill({status:'WAIT_BUYER_PAY'})).toBeNull();
 expect(supplierBill({rawResponse:'nie json'})).toBeNull();
});
