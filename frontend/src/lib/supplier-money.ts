export type PlnCosts={currency:'PLN';product:number;shipping:number;total:number;effective_date:string;rates:Record<string,number>};
export const pln=(minor:number|null|undefined)=>minor==null?'Przeliczanie na zł…':new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(minor/100);
export function supplierMoney(value:unknown,currency:unknown,costs?:PlnCosts|null){
 if(value==null||value===''||!Number.isFinite(Number(value)))return 'Cena nieznana';
 const code=String(currency??'').toUpperCase(),rate=code==='PLN'?1:costs?.rates?.[code];
 return Number(value)===0?pln(0):rate?pln(Math.round(Number(value)*rate*100)):'Oczekiwanie na kurs zł';
}
