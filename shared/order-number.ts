// Numer zamówienia, który klient widzi w mailach, a zespół w „Sprzedaży”. Prefiks z marki sklepu: pierwsza
// litera i kolejne spółgłoski („Pianka” → PNK, „wedrowka” → WDR). Stały prefiks dawałby klientom każdego sklepu numer cudzej
// marki; bez marki numer jest bez prefiksu.
export const orderPrefix=(brand:string|null|undefined)=>{
 const l=String(brand??'').replace(/ł/gi,'L').normalize('NFD').toUpperCase().replace(/[^A-Z]/g,'');
 return l?(l[0]+l.slice(1).replace(/[AEIOU]/g,'')+l.slice(1)).slice(0,3):'';
};
export const orderNumber=(id:string,brand?:string|null)=>{const p=orderPrefix(brand),n=id.replace(/-/g,'').slice(0,8).toUpperCase();return p?`${p}-${n}`:n;};
