import {isDeepStrictEqual} from 'node:util';
import {baza} from './db';
import {nbpRates,type Rates} from './store-pricing';
import {shippingChoiceNeeded} from './supplier-refresh';

/** Odtwarza pełną listę starszych ofert z już zapisanej odpowiedzi AliExpress. Bez ponownego szukania lub płatnego agenta. */
export async function supplierWithShipping(sessionId:string,sp:any){
 if(Array.isArray(sp.shipping_all)&&sp.shipping_all.length)return sp;
 const calls=await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='aliexpress_shipping' AND status='complete' AND arguments->>'product_id'=$2 AND arguments->>'sku_id'=$3 AND COALESCE(arguments->>'country','PL')='PL' ORDER BY created_at DESC LIMIT 1",[sessionId,String(sp.product_id),String(sp.sku_id)]);
 const data=calls.rows[0]?.result?.data;
 const raw=Array.isArray(data)?data:data?.options??data?.shippingOptions??sp.shipping_options??[];
 const options=(Array.isArray(raw)?raw:[]).filter(o=>o&&o.freightAmount!=null&&Number.isFinite(Number(o.freightAmount))&&Number(o.freightAmount)>=0&&o.freightCurrency&&(o.errorCode==null||String(o.errorCode)==='0'));
 // Odczyt nie zmienia wybranej usługi ani kosztu; zatwierdzenie robi osobna akcja operatorki.
 return {...sp,shipping_all:options,shipping_choice_needed:!sp.shipping_choice&&shippingChoiceNeeded(options)};
}
export function supplierCostsPln(sp:any,fx:Rates){
 const amount=(value:unknown,currency:unknown)=>{
  const code=String(currency??'').toUpperCase();
  if(value==null||value===''||!Number.isFinite(Number(value))||Number(value)<0)throw new Error('Brak potwierdzonej kwoty AliExpress. Odśwież ofertę.');
  if(Number(value)===0)return 0;
  const rate=fx.rates[code];if(!rate)throw new Error('Brak kursu NBP dla waluty oferty.');
  return Math.round(Number(value)*rate*100);
 };
 const product=amount(sp.price,sp.currency),shipping=amount(sp.shipping_cost,sp.shipping_currency??sp.currency);
 return {currency:'PLN',product,shipping,total:product+shipping,effective_date:fx.effective_date,rates:fx.rates,
  source:{product_id:sp.product_id,sku_id:sp.sku_id,price:sp.price,currency:sp.currency,shipping_cost:sp.shipping_cost,shipping_currency:sp.shipping_currency??sp.currency,shipping_service:sp.shipping_service}};
}
/** Zapis wyceny w groszach PLN obok oryginalnych kwot źródłowych, potrzebnych do zamówień w AliExpress. */
export async function supplierPanel(productId:string){
 const s=(await baza().query("SELECT id,result FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
 const original=s?.result?.selected_product;if(!original)return {product:null};
 const product=await supplierWithShipping(s.id,original);
 let costs=null,error=null;
 try{const fx=String(product.currency).toUpperCase()==='PLN'&&String(product.shipping_currency??product.currency).toUpperCase()==='PLN'?{effective_date:new Date().toISOString().slice(0,10),rates:{PLN:1}}:await nbpRates();costs=supplierCostsPln(product,fx);}
 catch(e){error=e instanceof Error?e.message:'Nie udało się przeliczyć kosztów na złote.';}
 const next={...product,costs_pln:costs};
 if(!isDeepStrictEqual(next,original)){
  const saved=await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product}',$2::jsonb) WHERE id=$1 AND result->'selected_product'=$3::jsonb",[s.id,JSON.stringify(next),JSON.stringify(original)]);
  if(!saved.rowCount)return {product:null,error:'Oferta właśnie się zmieniła. Wczytujemy aktualne koszty.'};
 }
 return {product:next,error};
}
