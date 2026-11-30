import {VAT_RATES} from './import-fees';
import {currencyRule,roundUpPrice} from './markets';
// Najniższa cena z zarobkiem.
// Po VAT kraju klienta, towarze z dostawą, cle i opłatach UE paczki i prowizji Stripe na zamówieniu jednej sztuki zostaje co najmniej
// MIN_MARGIN_SHARE ceny brutto — wtedy reklama zarabia od ROAS 1/MIN_MARGIN_SHARE (przy 25%: od ROAS 4). Cenę poniżej tego progu
// system podnosi sam (store-runtime.ts manualOfferTick i versionPriceTick), panel jej nie przyjmuje, a wycena ×3 nie schodzi niżej.

/** Prowizja Stripe za kartę z EOG według cennika standardowego: 1,5% + stała kwota w walucie płatności (jednostki drobne). */
export const STRIPE_FEE={percent:.015,fixed:{PLN:100,EUR:25,GBP:20,CHF:30,CZK:650,SEK:180,DKK:180,NOK:200,HUF:8500,RON:125} as Record<string,number>};
/** Udział ceny brutto, który zostaje po wszystkich kosztach zamówienia (przed reklamą). */
export const MIN_MARGIN_SHARE=.25;
export type FloorInput={cogs:number;importFee?:number;currency:string;country:string};
const vatOf=(country:string)=>VAT_RATES[String(country).toUpperCase()];
const fixedOf=(currency:string)=>STRIPE_FEE.fixed[String(currency).toUpperCase()]??0;
/** Zarobek na zamówieniu jednej sztuki przed reklamą (jednostki drobne waluty ceny); null — brak stawki VAT kraju. */
export function orderProfit(o:FloorInput&{price:number}){
 const vat=vatOf(o.country);if(vat==null)return null;
 return o.price/(1+vat)-o.cogs-(o.importFee??0)-(o.price*STRIPE_FEE.percent+fixedOf(o.currency));
}
/** Najniższa cena brutto z zarobkiem co najmniej MIN_MARGIN_SHARE ceny, zaokrąglona w górę do końcówki waluty (49,99 zł, 12,99 €).
 *  null — brak stawki VAT kraju, polityki końcówek waluty albo kosztu (wtedy nikt nie zgaduje progu). */
export function floorPrice(o:FloorInput):number|null{
 const vat=vatOf(o.country),rule=String(o.currency).toUpperCase()==='PLN'?{step:100,end:99}:currencyRule(o.currency);
 if(vat==null||!rule||!(o.cogs>0))return null;
 const share=1/(1+vat)-STRIPE_FEE.percent-MIN_MARGIN_SHARE;if(!(share>0))return null;
 return roundUpPrice((o.cogs+(o.importFee??0)+fixedOf(o.currency))/share,rule);
}
/** Plan cen ręcznych (cena bieżąca i zaplanowane obniżki) podniesiony do progu: każda cena co najmniej `floor`, kolejne dalej
 *  coraz niższe (ceny, które po podniesieniu się zrównały, zlewają się w jedną), a bieżąca wskazuje swoją podniesioną cenę.
 *  Plan bez ceny poniżej progu wraca bez zmian (ten sam obiekt). */
export function raiseToFloor<T extends {steps:number[];step:number}>(manual:T,floor:number|null):T{
 if(!(floor!=null&&floor>0)||!manual.steps.length||manual.steps.every(v=>v>=floor))return manual;
 const lifted=manual.steps.map(v=>Math.max(v,floor));
 const steps=lifted.filter((v,i)=>i===0||v<lifted[i-1]);
 const at=Math.min(Math.max(manual.step,0),lifted.length-1);
 return {...manual,steps,step:steps.indexOf(lifted[at])};
}
