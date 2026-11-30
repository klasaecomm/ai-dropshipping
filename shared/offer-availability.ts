/**
 * Dostępność wybranego SKU AliExpress — wspólna dla serwera (odświeżanie oferty, sklep, kampania, kasa, realizacja) i panelu.
 * Bez zależności poza terminem dostawy.
 *
 * Oferta może mieć zapisane zdjęcia, cenę i dostawę, a mimo to być niedostępna: świeży odczyt tej samej oferty i SKU daje
 * stock 0, saleable false, a terminy dostawy do kraju „505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS” (strona oferty: „Sorry,
 * this item is no longer available!”). Taki wynik to nie chwilowe „HTTP 502”. Gotowość oferty to ostatni rozstrzygający odczyt
 * SKU i dostawy do kraju, nie zapisane zdjęcia i cena z dnia wyboru; brak odpowiedzi AliExpress to „nie potwierdzono”, nigdy
 * „wyprzedane”.
 */
import {deliveryDays} from './delivery-days';

export type OfferStatus='available'|'unavailable'|'unconfirmed';
/** sku_missing — SKU zniknął z listy wariantów oferty; sku_unavailable — 0 sztuk albo saleable=false; no_route — AliExpress
 *  jawnie nie dostarcza do kraju; offer_gone — cała aukcja zniknęła z AliExpress (pusta lista wariantów i puste dane oferty:
 *  bez tytułu, zdjęć i wariantów); request_failed / sku_unknown / id_mismatch — nie da się rozstrzygnąć (nie potwierdzono). */
export type OfferReason='sku_missing'|'sku_unavailable'|'no_route'|'offer_gone'|'request_failed'|'sku_unknown'|'id_mismatch';
export type SkuState={found:boolean;saleable:boolean|null;stock:number|null;label:string|null};
export type VariantStock={sku_id:string;stock:number|null;saleable:boolean|null};
export type Confirmed={status:'available'|'unavailable';at:string;reason:OfferReason|null;problem:string|null};
/** Wynik ostatniego sprawdzenia (selected_product.offer_refresh). confirmed to ostatni rozstrzygający wynik, przenoszony przez
 *  nieudane próby: chwilowy błąd nie zmienia niedostępnej oferty w dostępną ani dostępnej w wyprzedaną. */
export type OfferRefresh={at:string;status:OfferStatus;reason:OfferReason|null;country:string;problem:string|null;detail:string|null;
  sku:SkuState|null;variants?:VariantStock[];variants_at?:string;confirmed:Confirmed|null;
  service?:string;delivery?:string|null;delivery_days?:{min_days:number|null;max_days:number|null};meets_rule?:boolean};
export type OfferCheck={status:OfferStatus;reason:OfferReason|null;sku:SkuState|null;variants:VariantStock[]|null;problem:string|null;detail:string|null};
type Read={ok:true;data:any}|{ok:false;error:string};
export type OfferCheckInput={product_id:string;sku_id:string;country?:string;variants:Read;
  /** Dane oferty (…/details) czytane, gdy lista wariantów jest pusta — rozróżnia usuniętą aukcję od niepełnej odpowiedzi. */
  details?:Read;
  /** usable — liczba opcji z kwotą i bez kodu błędu; delivery_error — błąd zapytania o terminy (freight.query). */
  shipping:{ok:true;usable:number}|{ok:false;error:string;delivery_error?:string|null}};

const where=(country:string)=>country==='PL'?'do Polski':`do kraju ${country}`;
const num=(v:unknown)=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
/** Jawna odmowa dostawy na adres w kraju (freight.query: „505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS”). Samo „queryShippingOption…
 *  return not reachable” albo HTTP 502 tego nie rozstrzyga — przy wyprzedanym SKU AliExpress odpowiada tak samo jak przy awarii. */
export const NO_DELIVERY=/DELIVERY_NOT_AVAILABLE|can'?t be shipped|not (?:be )?deliver(?:ed|able) to/i;
const skuText=(s:SkuState|null)=>s?.label?` „${s.label}”`:'';
/** Ile wariantów oferty zapamiętujemy (stan kolorów do kasy); przy dłuższej liście brak SKU na niej niczego nie dowodzi. */
export const VARIANT_CAP=300;

/** Rozstrzyga dostępność wybranego SKU z odczytu wariantów i wysyłki do kraju. Kolejność: najpierw SKU (przy wyprzedanym wysyłka
 *  zwraca błąd, który nie jest awarią), potem dostawa. Rozstrzygają wyłącznie jawne sygnały AliExpress. */
export function checkOffer(input:OfferCheckInput):OfferCheck{
  const country=input.country??'PL',id=String(input.product_id),skuId=String(input.sku_id);
  let sku:SkuState|null=null,variants:VariantStock[]|null=null,mismatch:string|null=null;
  if(input.variants.ok){
    const answered=input.variants.data?.aliExpressProductId;
    if(answered!=null&&String(answered)!==id)mismatch=`AliExpress odpowiedział wariantami oferty ${answered} zamiast ${id}`;
    else{
      const list=(Array.isArray(input.variants.data?.variants)?input.variants.data.variants:[]).filter((v:any)=>v?.skuId!=null);
      if(list.length){
        variants=list.slice(0,VARIANT_CAP).map((v:any)=>({sku_id:String(v.skuId),stock:num(v.stock),saleable:typeof v.saleable==='boolean'?v.saleable:null}));
        const v=list.find((x:any)=>String(x.skuId)===skuId);
        sku=v?{found:true,saleable:typeof v.saleable==='boolean'?v.saleable:null,stock:num(v.stock),label:v.label?String(v.label).slice(0,120):null}:{found:false,saleable:null,stock:null,label:null};
      }
    }
  }
  const ship=input.shipping;
  const detail=[`oferta ${id}, SKU ${skuId}, dostawa ${country}`,
    sku?.found?`stan ${sku.stock??'?'} szt., saleable ${sku.saleable??'?'}`:sku?'SKU nie ma na liście wariantów':null,
    mismatch,!input.variants.ok?`warianty: ${input.variants.error}`:null,
    !ship.ok?`wysyłka: ${ship.error}`:ship.usable===0?'wysyłka: brak opcji do kraju':null,
    !ship.ok&&ship.delivery_error?`terminy: ${ship.delivery_error}`:null].filter(Boolean).join(' · ').slice(0,900);
  const out=(status:OfferStatus,reason:OfferReason|null,problem:string|null):OfferCheck=>({status,reason,sku,variants,problem,detail:status==='available'?null:detail});
  // Usunięta aukcja: warianty [], dane oferty bez tytułu, sklepu i zdjęć, freight.calculate „findItemOffer error”,
  // freight.query „DELIVERY_INFO_EMPTY”. To nie jest „AliExpress nie odpowiedział” — bez tej reguły zostałby ostatni stan
  // „dostępna”, panel pokazywałby martwą ofertę jak żywą, a sklep by jej nie blokował. Rozstrzygają dwie zgodne odpowiedzi: pusta lista wariantów tej oferty i puste dane tej samej oferty.
  if(input.variants.ok&&!mismatch&&!variants&&input.details?.ok&&offerGone(input.details.data,id))
    return out('unavailable','offer_gone','Ta aukcja zniknęła z AliExpress — nie ma już tytułu, zdjęć ani wariantów. Wybierz inną ofertę albo szukaj dostawcy od nowa.');
  if(sku&&!sku.found)return out('unavailable','sku_missing','Wybranego wariantu nie ma już w tej ofercie AliExpress.');
  if(sku&&(sku.saleable===false||sku.stock===0))return out('unavailable','sku_unavailable',sku.stock===0
    ?`Wybrany wariant${skuText(sku)} ma 0 sztuk na AliExpress.`:`AliExpress nie sprzedaje teraz wybranego wariantu${skuText(sku)}.`);
  const noRoute=ship.ok?ship.usable===0:NO_DELIVERY.test(`${ship.error} ${ship.delivery_error??''}`);
  if(noRoute)return out('unavailable','no_route',`AliExpress nie wysyła wybranego wariantu${skuText(sku)} ${where(country)}.`);
  if(mismatch)return out('unconfirmed','id_mismatch','AliExpress odpowiedział dla innej oferty niż zapisana — nie potwierdzono dostępności.');
  if(!ship.ok||!input.variants.ok)return out('unconfirmed','request_failed','AliExpress nie odpowiedział przy sprawdzaniu oferty.');
  if(!sku)return out('unconfirmed','sku_unknown','AliExpress nie podał stanu wybranego wariantu.');
  return out('available',null,null);
}

/** Dane oferty z …/details wskazują usuniętą aukcję: ta sama oferta, bez tytułu, zdjęć i wariantów. */
export function offerGone(details:any,productId:string){
  if(!details||typeof details!=='object')return false;
  if(details.productId!=null&&String(details.productId)!==String(productId))return false;
  const empty=(v:unknown)=>!Array.isArray(v)||v.length===0;
  return !String(details.title??'').trim()&&empty(details.imageUrls)&&empty(details.variants);
}
/** Zapis sprawdzenia: rozstrzygający wynik zostaje „confirmed”; nieudana próba przenosi poprzedni rozstrzygający wynik i ostatnią
 *  listę wariantów (stan kolorów do kasy). */
export function offerRefreshRecord(check:OfferCheck,at:string,previous:any,country='PL',extra:Partial<OfferRefresh>={}):OfferRefresh{
  const before=offerState({offer_refresh:previous})?.confirmed??null;
  const confirmed=check.status==='unconfirmed'?before:{status:check.status,at,reason:check.reason,problem:check.problem};
  const keep=check.variants?{variants:check.variants,variants_at:at}:Array.isArray(previous?.variants)?{variants:previous.variants,variants_at:previous.variants_at}:{};
  return {at,status:check.status,reason:check.reason,country,problem:check.problem,detail:check.detail,sku:check.sku,...keep,confirmed,...extra};
}

export type OfferState={status:OfferStatus;reason:OfferReason|null;problem:string|null;detail:string|null;
  /** Chwila ostatniej próby sprawdzenia (także nieudanej). */ at:string|null;confirmed:Confirmed|null;
  /** Ostatni rozstrzygający odczyt mówi „niedostępna”: publikacja, start sprzedaży, kampania i zamówienie u dostawcy stoją. */ blocked:boolean;
  /** Termin z ostatniego udanego odczytu dostawy (null = AliExpress nie podał terminu w dniach, np. samo „90”). */ delivery:{min_days:number;max_days:number}|null;
  sku:SkuState|null};
const days=(d:{min_days:number|null;max_days:number|null}|null|undefined)=>d?.min_days!=null&&d.max_days!=null?{min_days:d.min_days,max_days:d.max_days}:null;
const STATUSES=['available','unavailable','unconfirmed'];
/** Stan wybranej oferty do pokazania i do blokad. Zapisy sprzed tej zmiany: błąd odświeżenia = nie potwierdzono (bez daty
 *  potwierdzenia — stary zapis nadpisywał ją chwilą błędu), udane odświeżenie = dostępna; bez odświeżenia — stan z dnia wyboru. */
export function offerState(sp:any):OfferState|null{
  if(!sp||typeof sp!=='object')return null;
  const r=sp.offer_refresh&&typeof sp.offer_refresh==='object'?sp.offer_refresh:null;
  if(r&&STATUSES.includes(r.status)){
    const confirmed:Confirmed|null=r.confirmed&&STATUSES.includes(r.confirmed.status)?r.confirmed:null;
    return {status:r.status,reason:r.reason??null,problem:r.problem??null,detail:r.detail??null,at:r.at??null,confirmed,
      blocked:r.status==='unavailable'||r.status==='unconfirmed'&&confirmed?.status==='unavailable',
      delivery:r.status==='available'?days(r.delivery_days??deliveryDays(r.delivery)):null,sku:r.sku??null};
  }
  if(r?.error)return {status:'unconfirmed',reason:'request_failed',problem:'Ostatnie sprawdzenie oferty na AliExpress nie powiodło się.',detail:typeof r.error==='string'?r.error.slice(0,900):null,
    at:r.at??null,confirmed:null,blocked:false,delivery:null,sku:null};
  if(r?.at)return {status:'available',reason:null,problem:null,detail:null,at:r.at,confirmed:{status:'available',at:r.at,reason:null,problem:null},blocked:false,
    delivery:days(deliveryDays(r.delivery)),sku:null};
  // Bez odświeżenia: wybór dostawcy sprawdził SKU i dostawę do PL w chwili checked_at.
  const v=sp.variant,at=sp.checked_at?String(sp.checked_at):null;
  const sku:SkuState|null=v?{found:true,saleable:typeof v.saleable==='boolean'?v.saleable:null,stock:num(v.stock),label:v.label?String(v.label):null}:null;
  const option=[...(Array.isArray(sp.shipping_all)?sp.shipping_all:[]),...(Array.isArray(sp.shipping_options)?sp.shipping_options:[])].find((o:any)=>o?.serviceName===sp.shipping_service);
  if(sku&&(sku.saleable===false||sku.stock===0)){const problem=`Wybrany wariant${skuText(sku)} był niedostępny przy wyborze dostawcy.`;
    return {status:'unavailable',reason:'sku_unavailable',problem,detail:null,at,confirmed:at?{status:'unavailable',at,reason:'sku_unavailable',problem}:null,blocked:true,delivery:null,sku};}
  return {status:'available',reason:null,problem:null,detail:null,at,confirmed:at?{status:'available',at,reason:null,problem:null}:null,blocked:false,delivery:days(deliveryDays(option?.estimatedDeliveryTime)),sku};
}
/** Powód odmowy sprzedaży wybranego SKU (null = brak potwierdzonej niedostępności, także przy chwilowej awarii odczytu).
 *  Trasę dostawy sprawdzamy do PL — dla sklepu innego kraju decyduje jego wycena (market-quote), a wyprzedany SKU dotyczy każdego.
 *  country=null: sprzedaż w wielu krajach naraz (np. wspólne warunki kampanii) — blokuje tylko stan SKU. */
export function offerBlock(sp:any,country:string|null='PL'):string|null{
  const s=offerState(sp);if(!s?.blocked)return null;
  const last=s.status==='unavailable'?{reason:s.reason,problem:s.problem}:{reason:s.confirmed?.reason??null,problem:s.confirmed?.problem??null};
  if(last.reason==='no_route'&&country!==(sp.offer_refresh?.country??'PL'))return null;
  return last.problem??'Oferta AliExpress jest niedostępna.';
}
/** To samo dla konkretnego SKU sklepu (kolor): główny SKU — offerBlock; inny kolor tej samej oferty — ostatnia lista wariantów. */
export function skuBlock(sp:any,skuId:unknown,country:string|null='PL'):string|null{
  if(!sp)return null;
  const sku=String(skuId??sp.sku_id??'');
  if(!sku||sku===String(sp.sku_id))return offerBlock(sp,country);
  const list:VariantStock[]=Array.isArray(sp.offer_refresh?.variants)?sp.offer_refresh.variants:[];
  if(!list.length)return null;
  const v=list.find(x=>x.sku_id===sku);
  if(!v)return list.length>=VARIANT_CAP?null:'Tego wariantu nie ma już w ofercie AliExpress.';
  return v.saleable===false||v.stock===0?'Ten wariant ma 0 sztuk na AliExpress.':null;
}
/** Poniżej tylu sztuk panel ostrzega „mało”. */
export const LOW_STOCK=10;
/** Mało sztuk wybranego wariantu według ostatniego odczytu (null = nie mało albo stan nieznany). */
export function lowStock(sp:any):number|null{
  const s=offerState(sp),stock=s?.sku?.stock;
  return s&&!s.blocked&&stock!=null&&stock>0&&stock<LOW_STOCK?stock:null;
}
/** Powód szukania dostawcy od nowa przy gotowej ofercie — dla agenta. Bez powodu agent dostaje tylko poprzedni wybór
 *  i zwykle go potwierdza. */
export function searchAgainReason(sp:any):string{
  const s=offerState(sp);
  if(s?.blocked)return `${(s.status==='unavailable'?s.problem:s.confirmed?.problem)??'Oferta jest niedostępna na AliExpress.'} Znajdź ten produkt na innej aukcji z towarem.`;
  const low=lowStock(sp);
  if(low!=null)return `Wybrany wariant ma tylko ${low} szt. na AliExpress (mniej niż ${LOW_STOCK}) — za mało do sprzedaży. Znajdź ten produkt na aukcji z większym stanem.`;
  return 'Operatorka chce sprawdzić, czy jest lepsza oferta tego produktu: najpierw stan wybranego wariantu, potem łączny koszt z dostawą i opinie.';
}
export type VariantStockRow=VariantStock&{label:string|null;available:boolean};
/** Stan wszystkich wariantów z ostatniego odczytu (offer_refresh.variants) z nazwami z zapisanej oferty; pusta lista = jeszcze nie czytano. */
export function variantStocks(sp:any):VariantStockRow[]{
  const list:VariantStock[]=Array.isArray(sp?.offer_refresh?.variants)?sp.offer_refresh.variants:[];
  const names=new Map<string,string>();
  for(const v of [...(Array.isArray(sp?.details?.variants)?sp.details.variants:[]),...(Array.isArray(sp?.variants)?sp.variants:[])]){
    const id=v?.skuId??v?.sku_id;if(id!=null&&v.label)names.set(String(id),String(v.label));
  }
  return list.map(v=>({...v,label:names.get(String(v.sku_id))??null,available:v.saleable!==false&&v.stock!==0}));
}
/** Ile innych wariantów ma towar, gdy problemem jest sam wybrany SKU (niedostępne są tylko
 *  niektóre warianty). Brak dostawy dotyczy całej oferty, więc wtedy 0. Lista produktów nie niesie wariantów, tylko policzone others_in_stock. */
export function otherVariantsInStock(sp:any):number{
  const s=offerState(sp);if(!s?.blocked)return 0;
  const reason=s.status==='unavailable'?s.reason:s.confirmed?.reason;
  if(reason!=='sku_unavailable'&&reason!=='sku_missing')return 0;
  const r=sp.offer_refresh;
  if(Array.isArray(r?.variants))return variantStocks(sp).filter(v=>v.available&&String(v.sku_id)!==String(sp.sku_id)).length;
  return Number(r?.others_in_stock)||0;
}
/** Link do oferty z zaznaczonym wybranym SKU (pdp_ext_f — parametr AliExpress z linków „udostępnij” wariantu). Kraj dostawy strona
 *  bierze z adresu konta, więc panel mówi obok, do jakiego kraju sprawdzaliśmy. */
export function aliExpressItemUrl(productId:unknown,skuId?:unknown):string|null{
  const id=String(productId??''),sku=String(skuId??'');
  if(!/^\d{6,30}$/.test(id))return null;
  return `https://www.aliexpress.com/item/${id}.html`+(/^\d{1,30}$/.test(sku)?`?pdp_ext_f=${encodeURIComponent(JSON.stringify({sku_id:sku}))}`:'');
}
/** „8–13 dni” albo null, gdy AliExpress nie podał terminu w dniach („90” to nie termin). */
export function deliveryText(raw:unknown):string|null{
  const d=typeof raw==='object'&&raw?days(raw as any):days(deliveryDays(raw));
  return d?(d.min_days===d.max_days?`${d.max_days} dni`:`${d.min_days}–${d.max_days} dni`):null;
}
