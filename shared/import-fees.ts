// Cło i opłaty UE na paczkę spoza Unii (rachunek dostawcy bywa wyższy niż cena towaru z wysyłką). AliExpress dolicza je dopiero przy płatności zamówienia — API produktu i dostawy ich nie podaje (sprawdzone na
// surowych odpowiedziach aliexpress.ds.product.get i ds.freight.query: tylko price_include_tax i fracht). Przykładowy rachunek:
// towar 3,36 USD + wysyłka 0,93 USD, razem 11,13 USD — 6,84 USD to cło i opłaty (przepis niżej: 6,15 € ≈ 6,76 USD).
//  • cło 3 € od każdej kategorii taryfowej w paczce — od 1 lipca 2026 (rozporządzenie Rady (UE) 2026/382),
//  • opłata manipulacyjna 2 € od paczki — od 1 listopada 2026,
//  • VAT kraju klienta od tych kwot (cena towaru na AliExpress dla UE już zawiera VAT: price_include_tax=true).
// Magazyn w UE (aukcje „z Polski/Hiszpanii/Francji…”) nie płaci cła ani opłaty — dlatego przy wyborze dostawcy liczy się koszt łączny.
// Kwotę z przepisu koryguje współczynnik z prawdziwych rachunków AliExpress (backend/import-fees.ts), a różnica ponad 5% daje alert.

/** Kraje Unii (unia celna): paczka z magazynu w jednym z nich nie płaci cła ani opłaty manipulacyjnej. */
export const EU_COUNTRIES=new Set(['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE']);
/** Standardowe stawki VAT kraju klienta (2026). Kraj spoza tabeli = brak progu opłacalności (meta-autostop). */
export const VAT_RATES:Record<string,number>={PL:.23,DE:.19,AT:.2,CH:.081,FR:.2,BE:.21,NL:.21,IT:.22,ES:.21,PT:.23,CZ:.21,SK:.23,HU:.27,RO:.21,
 SE:.25,DK:.25,NO:.25,FI:.255,IE:.23,GB:.2,LT:.21,LV:.21,EE:.24,HR:.25,SI:.22,BG:.2,CY:.19,GR:.24,LU:.17,MT:.18};
export const DUTY_EUR=3,HANDLING_EUR=2;
const DUTY_FROM=Date.parse('2026-07-01T00:00:00+02:00'),HANDLING_FROM=Date.parse('2026-11-01T00:00:00+01:00');
/** Granice współczynnika z rachunków: pojedynczy dziwny rachunek nie przestawia cen o rząd wielkości. */
export const FACTOR_MIN=.8,FACTOR_MAX=1.5,DEVIATION_ALERT=.05;

export type ImportFeeRule={applies:boolean;country:string;ship_from:string;duty_eur:number;handling_eur:number;vat_rate:number;
 /** Kwota z przepisu (cło + opłata, z VAT), w euro. */ rule_eur:number;
 /** Współczynnik z prawdziwych rachunków AliExpress (1 = sam przepis). */ factor:number;
 /** Kwota do kosztu: przepis × współczynnik, w euro. */ eur:number;note:string};

const code=(v:unknown,fallback:string)=>{const s=String(v??'').trim().toUpperCase();return /^[A-Z]{2}$/.test(s)?s:fallback;};

/** Cło i opłaty jednej paczki do kraju klienta. Magazyn nieznany = Chiny (bezpieczniej policzyć opłatę, niż ją przeoczyć). */
export function importFeeRule(o:{country?:string|null;ship_from?:string|null;categories?:number;factor?:number|null;at?:Date}):ImportFeeRule{
 const country=code(o.country,'PL'),ship_from=code(o.ship_from,'CN'),at=(o.at??new Date()).getTime();
 const factor=Number.isFinite(Number(o.factor))&&Number(o.factor)>0?Math.min(FACTOR_MAX,Math.max(FACTOR_MIN,Number(o.factor))):1;
 const none=(note:string):ImportFeeRule=>({applies:false,country,ship_from,duty_eur:0,handling_eur:0,vat_rate:0,rule_eur:0,factor,eur:0,note});
 if(!EU_COUNTRIES.has(country))return none(`kraj klienta ${country} poza UE — bez unijnego cła`);
 if(EU_COUNTRIES.has(ship_from))return none(`magazyn w UE (${ship_from}) — bez cła i opłaty`);
 const categories=Math.max(1,Math.floor(Number(o.categories)||1));
 const duty=at>=DUTY_FROM?DUTY_EUR*categories:0,handling=at>=HANDLING_FROM?HANDLING_EUR:0;
 if(!duty&&!handling)return none('przed 1 lipca 2026 — bez cła');
 const vat=VAT_RATES[country]??.27,rule=Math.round((duty+handling)*(1+vat)*100)/100;
 return {applies:true,country,ship_from,duty_eur:duty,handling_eur:handling,vat_rate:vat,rule_eur:rule,factor,eur:Math.round(rule*factor*100)/100,
  note:`paczka z ${ship_from}: cło ${duty} € + opłata ${handling} € + VAT ${Math.round(vat*100)}%`};
}
/** Kwota opłat w jednostkach drobnych waluty `currency`; rates = kursy do PLN (NBP, tabela A, PLN=1). Brak kursu EUR = błąd. */
export function importFeeMinor(fee:ImportFeeRule,currency:string,rates:Record<string,number>){
 if(!fee.applies||!(fee.eur>0))return 0;
 const target=currency.toUpperCase(),eur=rates.EUR,to=target==='PLN'?1:rates[target];
 if(!(eur>0)||!(to>0))throw new Error(`Brak kursu ${!(eur>0)?'EUR':target} do policzenia cła i opłat`);
 // Zaokrąglenie do mikrogroszy przed ceil: 5,95 € × 4,25 / 4,25 nie może dać 596 centów przez błąd zmiennoprzecinkowy.
 return Math.ceil(Math.round(fee.eur*eur/to*100*1e6)/1e6);
}

/** Rachunek AliExpress z odpowiedzi aliexpress.trade.ds.order.get (status zamówienia z BFF, pole rawResponse). Kwoty w walucie
 *  rachunku (zwykle USD). extra = cło, opłaty i podatek doliczone ponad towar i wysyłkę. */
export type SupplierBill={currency:string;total:number;goods:number;shipping:number;tax:number|null;extra:number;end_reason:string|null;logistics_status:string|null;order_status:string|null};
const amount=(v:any)=>{const n=Number(v?.amount??v);return Number.isFinite(n)?n:null;};
export function supplierBill(status:unknown):SupplierBill|null{
 let raw:any=(status as any)?.rawResponse??null;
 if(typeof raw==='string'){try{raw=JSON.parse(raw);}catch{return null;}}
 const r=raw?.result??raw?.aliexpress_trade_ds_order_get_response?.result??null;if(!r||typeof r!=='object')return null;
 const children:any[]=Array.isArray(r.child_order_list)?r.child_order_list:Array.isArray(r.child_order_list?.ae_child_order_info)?r.child_order_list.ae_child_order_info:[];
 const total=amount(r.order_amount)??amount(r.user_order_amount);if(total==null)return null;
 const currency=String(r.order_amount?.currency_code??r.user_order_amount?.currency_code??children[0]?.actual_fee?.currency_code??'USD').toUpperCase();
 let goods=0,shipping=0,tax:number|null=null;
 for(const c of children){goods+=amount(c.sale_fee)??(amount(c.product_price)??0)*(Number(c.product_count)||1);shipping+=amount(c.actual_shipping_fee)??amount(c.shipping_fee)??0;
  const t=amount(c.actual_tax_fee);if(t!=null)tax=(tax??0)+t;}
 const end=children.map(c=>c?.end_reason).find(Boolean)??r.end_reason??null;
 return {currency,total,goods:Math.round(goods*100)/100,shipping:Math.round(shipping*100)/100,tax,extra:Math.round((total-goods-shipping)*100)/100,
  end_reason:end?String(end):null,logistics_status:r.logistics_status?String(r.logistics_status):null,order_status:r.order_status?String(r.order_status):null};
}
/** Zamówienie zamknięte bez wysyłki (np. PAYMENT_TIMEOUT_BUYER — nie zapłaciliśmy w 2 h): AliExpress podaje wtedy FINISH, czyli to samo
 *  co przy dostarczonej paczce. Bez tego nieopłacone i wygasłe zamówienie wyglądałoby na dostarczone. */
export function closedWithoutShipping(bill:SupplierBill|null){
 if(!bill)return false;
 if(bill.end_reason&&/PAY(MENT)?_?TIME_?OUT|CANCEL|NOT_?PAY|RISK|FRAUD|SELLER_?SEND_?GOODS_?TIMEOUT/i.test(bill.end_reason))return true;
 return String(bill.order_status??'').toUpperCase()==='FINISH'&&String(bill.logistics_status??'').toUpperCase()==='NO_LOGISTICS';
}
