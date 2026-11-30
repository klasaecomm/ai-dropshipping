/**
 * Ten sam produkt na innych aukcjach AliExpress — porównanie CAŁEJ aukcji z naszym produktem. Wynik wyszukiwania obrazem pokazuje
 * często jeden SKU z planszy kilku wzorów, więc agent bez porównania wszystkich zdjęć sprawdza w dobrej aukcji zły wariant. Aplikacja pokazuje teraz modelowi nasze zdjęcia i WSZYSTKIE zdjęcia wariantów oraz galerii aukcji
 * naraz i pyta: czy to ten sam produkt i które warianty to dokładnie nasz. Wynik wiąże SKU z obrazem — agent nie zgaduje wariantu.
 */
import {LOW_STOCK} from '../shared/offer-availability';

export const LISTING_MATCH_VERSION='listing-match-v1';
/** Środowisko przyjmuje najwyżej 16 obrazów w jednym pytaniu (HTTP 422 przy 18) — nasze zdjęcia plus zdjęcia aukcji. */
export const QUERY_IMAGES_MAX=16;
/** Ile zdjęć aukcji pokazujemy modelowi przy danej liczbie naszych zdjęć: unikalne zdjęcia wariantów, potem galeria. */
export const listingImagesMax=(refCount:number)=>Math.max(4,QUERY_IMAGES_MAX-refCount);
export const LISTING_GALLERY_MAX=4;

export type ListingVariant={skuId:string;label?:string|null;imageUrl?:string|null;stock?:number|null;saleable?:boolean|null;offerSalePrice?:number|null;currency?:string|null;skuAttr?:string|null};
export type ListingImage={n:number;url:string;sku_ids:string[];gallery:boolean};
export type ListingMatch={version:string;product_id:string;same_product:boolean;exact_sku_ids:string[];same_model_sku_ids:string[];best_sku_id:string|null;
  best_reason:string|null;note:string;images:ListingImage[];reference_count:number;checked_at:string};

/** Zdjęcia aukcji do porównania: najpierw zdjęcia wariantów (każde raz, z listą SKU, które je mają), potem galeria. */
export function listingImages(variants:ListingVariant[],gallery:string[],start:number,max=listingImagesMax(start-1)):ListingImage[]{
  const out:ListingImage[]=[];const key=(u:string)=>u.replace(/^https?:/,'').split('?')[0].replace(/_\d+x\d+\.\w+$/,'');
  for(const v of variants){
    const url=String(v.imageUrl??'');if(!/^https?:\/\//.test(url))continue;
    const known=out.find(i=>key(i.url)===key(url));
    if(known){if(!known.sku_ids.includes(String(v.skuId)))known.sku_ids.push(String(v.skuId));continue;}
    if(out.length>=max)continue;
    out.push({n:0,url,sku_ids:[String(v.skuId)],gallery:false});
  }
  for(const url of gallery.slice(0,LISTING_GALLERY_MAX)){
    if(out.length>=max)break;if(!/^https?:\/\//.test(url)||out.some(i=>key(i.url)===key(url)))continue;
    out.push({n:0,url,sku_ids:[],gallery:true});
  }
  return out.map((image,i)=>({...image,n:start+i}));
}

export const LISTING_MATCH_SCHEMA={type:'object',additionalProperties:false,required:['same_product','our_variant_images','same_model_images','note'],properties:{
  same_product:{type:'boolean'},our_variant_images:{type:'array',items:{type:'integer'}},same_model_images:{type:'array',items:{type:'integer'}},note:{type:'string'}}};

export function listingMatchPrompt(refCount:number,images:ListingImage[]){
  const first=refCount+1,last=refCount+images.length;
  const refs=refCount===1?'Zdjęcie 1 pokazuje':`Zdjęcia 1–${refCount} pokazują`;
  const sku=images.filter(i=>!i.gallery).map(i=>i.n);const gal=images.filter(i=>i.gallery).map(i=>i.n);
  return `${refs} NASZ produkt — ten, który sprzedajemy. Zdjęcie 1 to dokładnie nasz wariant (kolor i wzór, który sprzedajemy); `
    +`${refCount>1?'pozostałe nasze zdjęcia mogą pokazywać ten sam model w innych kolorach albo wzorach. ':''}`
    +`Zdjęcia ${first}–${last} to JEDNA aukcja AliExpress: ${sku.length?`zdjęcia wariantów (${sku.join(', ')})`:''}${sku.length&&gal.length?' i ':''}${gal.length?`zdjęcia galerii (${gal.join(', ')})`:''}. `
    +'Na zdjęciach aukcji bywa znak wodny sklepu, inne tło, inne ujęcie albo inna modelka — to nie zmienia produktu. Patrz na sam produkt: krój, konstrukcję, materiał, charakterystyczne elementy (kaptur, kieszenie, nadruk, obszycia, kształt). '
    +'same_product=true, gdy aukcja sprzedaje TEN SAM model co nasz — także w innym kolorze albo z innym motywem/nadrukiem tego samego modelu. '
    +'Podobna rzecz o innym kroju lub konstrukcji, inna kategoria albo tylko podobne zastosowanie to same_product=false. '
    +`our_variant_images: numery zdjęć aukcji (${first}–${last}), które pokazują DOKŁADNIE nasz wariant ze zdjęcia 1 (ten sam model, kolor i wzór). `
    +'same_model_images: numery zdjęć aukcji z tym samym modelem w innym kolorze albo wzorze. Zdjęcie może być tylko w jednej z list; puste listy, gdy nic nie pasuje. '
    +'W note jedno, dwa zdania: co sprzedaje aukcja i czym różni się od naszego produktu (albo że to ten sam).';
}

const ints=(v:unknown)=>Array.isArray(v)?[...new Set(v.map(Number).filter(Number.isInteger))]:[];
/** Odpowiedź modelu → SKU. Zdjęcie z obu list liczy się jako nasz wariant. Same zdjęcia galerii nie wskazują SKU. */
export function interpretListingMatch(answer:any,images:ListingImage[],variants:ListingVariant[],productId:string,refCount:number,at=new Date()):ListingMatch{
  const ours=ints(answer?.our_variant_images),model=ints(answer?.same_model_images).filter(n=>!ours.includes(n));
  const skus=(nums:number[])=>[...new Set(images.filter(i=>nums.includes(i.n)).flatMap(i=>i.sku_ids))];
  const exact=skus(ours),same=skus(model).filter(s=>!exact.includes(s));
  // Ten sam produkt bez wskazanego wariantu (np. tylko galeria): nadal ten sam produkt, ale SKU musi wskazać agent.
  const sameProduct=answer?.same_product===true||exact.length>0;
  const best=sameProduct?bestSku(variants,exact,same):{sku:null,reason:null};
  return {version:LISTING_MATCH_VERSION,product_id:productId,same_product:sameProduct,exact_sku_ids:exact,same_model_sku_ids:same,best_sku_id:best.sku,best_reason:best.reason,
    note:String(answer?.note??'').slice(0,400),images,reference_count:refCount,checked_at:at.toISOString()};
}

const stockOf=(v:ListingVariant|undefined)=>v?.stock==null||!Number.isFinite(Number(v.stock))?null:Number(v.stock);
const sellable=(v:ListingVariant|undefined)=>!!v&&v.saleable!==false&&stockOf(v)!==0;
/** Wariant do sprawdzenia: nasz wariant z towarem (najpierw ≥ LOW_STOCK sztuk), potem ten sam model w innym wzorze z towarem. */
export function bestSku(variants:ListingVariant[],exact:string[],same:string[]):{sku:string|null;reason:string|null}{
  const find=(ids:string[])=>ids.map(id=>variants.find(v=>String(v.skuId)===id)).filter((v):v is ListingVariant=>!!v);
  const pick=(list:ListingVariant[])=>list.filter(sellable).sort((a,b)=>Number((stockOf(b)??LOW_STOCK)>=LOW_STOCK)-Number((stockOf(a)??LOW_STOCK)>=LOW_STOCK))[0];
  const e=pick(find(exact));if(e)return {sku:String(e.skuId),reason:'nasz wariant'};
  const s=pick(find(same));if(s)return {sku:String(s.skuId),reason:exact.length?'nasz wariant bez towaru — ten sam model w innym wzorze':'ten sam model w innym wzorze'};
  const any=find(exact)[0]??find(same)[0];
  return any?{sku:String(any.skuId),reason:'bez towaru'}:{sku:null,reason:null};
}

/** Kraj magazynu wariantu: z etykiety („france / type a-1”, „type a / One Size / spain”), inaczej z wyniku wyszukiwania. */
const SHIP_FROM:[RegExp,string][]=[[/\bchina\b|\bcn\b/i,'CN'],[/\bspain\b|españa/i,'ES'],[/\bfrance\b/i,'FR'],[/\bpoland\b|polska/i,'PL'],[/\bgermany\b/i,'DE'],[/czech/i,'CZ'],[/\bitaly\b/i,'IT'],
  [/\bbelgium\b/i,'BE'],[/netherlands/i,'NL'],[/hungary/i,'HU'],[/united states|\busa\b/i,'US'],[/united kingdom|\buk\b/i,'GB'],[/\brussia/i,'RU'],[/turkey|türkiye/i,'TR'],[/\bbrazil/i,'BR'],
  [/\bkorea/i,'KR'],[/\bisrael\b/i,'IL'],[/australia/i,'AU'],[/saudi/i,'SA'],[/ukraine/i,'UA'],[/\bchile\b/i,'CL'],[/mexico/i,'MX'],[/vietnam/i,'VN'],[/emirates|\buae\b/i,'AE'],[/portugal/i,'PT'],[/romania/i,'RO'],[/slovakia/i,'SK'],[/austria/i,'AT']];
export function shipFromOf(variant:ListingVariant|undefined,fallback?:string|null){
  const label=String(variant?.label??'');
  for(const part of label.split('/').map(s=>s.trim()))for(const [re,code] of SHIP_FROM)if(re.test(part)&&part.length<=24)return code;
  return /^[A-Z]{2}$/.test(String(fallback??''))?String(fallback):'CN';
}

/**
 * Sito przed pełnym porównaniem: druga runda wyszukiwania daje kilkanaście nowych aukcji, a pełne
 * porównanie kosztuje ok. 12 s każde — aukcja z Chin z 999 szt. była 10. wśród nowych. Jedno pytanie: nasze zdjęcia i po jednej
 * miniaturze aukcji (wariant, który wyszukiwarka uznała za podobny); pełne porównanie dostają tylko te z tym samym modelem.
 */
export const TRIAGE_SCHEMA={type:'object',additionalProperties:false,required:['scores'],properties:{scores:{type:'array',items:{type:'object',additionalProperties:false,required:['image','score'],properties:{image:{type:'integer'},score:{type:'integer'}}}}}};
export function triagePrompt(refCount:number,count:number){
  const first=refCount+1,last=refCount+count;
  return `${refCount===1?'Zdjęcie 1 pokazuje':`Zdjęcia 1–${refCount} pokazują`} NASZ produkt. Zdjęcia ${first}–${last} to po jednym zdjęciu z różnych aukcji AliExpress. `
    +'Oceń każde ze zdjęć aukcji w skali 0–3: 3 — ten sam model co nasz (ten sam krój i konstrukcja, te same charakterystyczne elementy; kolor, nadruk lub motyw mogą być inne, tło, modelka i znak wodny nie mają znaczenia); '
    +'2 — prawdopodobnie ten sam model, ale zdjęcie nie pozwala tego potwierdzić; 1 — podobna rzecz innego kroju lub konstrukcji; 0 — inna rzecz. Bądź surowy: rzecz o podobnym przeznaczeniu, ale innego rodzaju (np. kostium, koc z rękawami albo peleryna zamiast szlafroka) to 0 albo 1.';
}
/** Aukcje do pełnego porównania: ocena 3, potem 2; w obrębie oceny kolejność wejścia (powtórzenia w wyszukiwaniach, podobieństwo). */
export function interpretTriage(answer:any,ids:string[],refCount:number,min=2){
  const scores=new Map<string,number>();
  for(const r of Array.isArray(answer?.scores)?answer.scores:[]){const id=ids[Number(r?.image)-refCount-1];const v=Number(r?.score);if(id&&Number.isFinite(v))scores.set(id,Math.max(scores.get(id)??0,v));}
  return ids.filter(id=>(scores.get(id)??0)>=min).sort((a,b)=>(scores.get(b)??0)-(scores.get(a)??0)||ids.indexOf(a)-ids.indexOf(b));
}
