import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {assetRoot} from './assets';
import {shareImageCandidates} from './store-checks';
import {VariantsFile,VARIANTS_FILE,type VariantNames} from './store-colors';
import {CART_MAX_LINES,CART_MAX_QUANTITY} from './commerce-checkout';
import {storeOfferUnavailableSkus} from './supplier-availability';
// Koszyk wielu kolorów: kilka wariantów w jednym koszyku, jedna płatność i jedno zamówienie w AliExpress. Wygląd koszyka zostaje sklepu — serwer daje wyłącznie wspólną logikę bez UI: __cart/store-cart.js (window.storeCart: pozycje
// w localStorage tej przeglądarki i wersji sklepu, kolory gotowe do zakupu z ./cart.json, ceny i suma z ./offer, limity,
// POST ./checkout {items, attribution} z Idempotency-Key → Stripe, zdarzenie zmiany). Okno koszyka rysuje sklep w swoim stylu.
// Serwer nie trzyma stanu koszyka: cart.json jest taki sam dla każdego klienta, a koszyk żyje wyłącznie w przeglądarce.
const ASSETS:Record<string,string>={'store-cart.js':'text/javascript; charset=utf-8'};
const cache=new Map<string,{bytes:Buffer;version:string}>();
async function asset(name:string){
 let hit=cache.get(name);
 if(!hit){const bytes=await readFile(path.join('backend','store-cart',name));hit={bytes,version:createHash('sha256').update(bytes).digest('hex').slice(0,12)};cache.set(name,hit);}
 return hit;
}
/** Odcisk pliku logiki koszyka (do adresu z ?v=…). */
export const cartAssetVersion=async(name='store-cart.js')=>(await asset(name)).version;
/** Plik logiki koszyka (__cart/store-cart.js): adres z aktualnym ?v=<odcisk> jest niezmienny, bez odcisku — krótka pamięć podręczna,
 *  żeby paczki sklepów odwołujące się do __cart/store-cart.js dostawały poprawki logiki bez przebudowy. */
export async function cartAsset(req:Request,name:string):Promise<Response|null>{
 const type=ASSETS[name];if(!type||!['GET','HEAD'].includes(req.method))return null;
 const a=await asset(name),versioned=new URL(req.url).searchParams.get('v')===a.version;
 return new Response(req.method==='HEAD'?null:new Uint8Array(a.bytes),{headers:{'content-type':type,'cache-control':versioned?'public, max-age=31536000, immutable':'public, max-age=300','x-content-type-options':'nosniff'}});
}
const exists=(file:string)=>stat(file).then(s=>s.isFile(),()=>false);
const fileOf=(src:string)=>{try{const u=new URL(src,'https://sklep.invalid/');return u.host==='sklep.invalid'?decodeURIComponent(u.pathname).replace(/^\/+/,''):null;}catch{return null;}};
export type CartOption={sku_id:string;name:string;image:string|null;available:boolean};
export type CartConfig={v:1;language:string;locale:string;label:string|null;options:CartOption[]|null;limits:{lines:number;quantity:number}};
/** ./cart.json: kolory oglądanej wersji (product-variants.json) z gotowością do zakupu — kolor przypięty do źródła AliExpress
 *  (store_variant_sources) i bez potwierdzonej niedostępności u dostawcy w sklepie live; w fazie bez sprzedaży wszystkie kolory
 *  pokazuje się jako podgląd (kasa i tak odmawia). Zdjęcie koloru — image z pliku kolorów, gdy istnieje w paczce. */
export async function cartConfig(o:{buildId:string;dir:string;language:string|null;locale:string|null;live:boolean;saleOpen:boolean;variants?:VariantNames|null}):Promise<CartConfig>{
 let variants=o.variants;
 if(variants===undefined){try{variants=VariantsFile.parse(JSON.parse(await readFile(path.join(o.dir,VARIANTS_FILE),'utf8')));}catch{variants=null;}}
 const base={v:1 as const,language:o.language??'pl',locale:o.locale??'pl-PL',limits:{lines:CART_MAX_LINES,quantity:CART_MAX_QUANTITY}};
 if(!variants)return {...base,label:null,options:null};
 const skus=variants.options.map(v=>v.sku_id);
 let ready=(_sku:string)=>true;
 if(o.saleOpen){
  const build=(await baza().query('SELECT product_id,test_store_id,live_store_id FROM autonomous_store_builds WHERE build_id=$1',[o.buildId])).rows[0];
  const pinned=new Set(build?(await baza().query('SELECT sku_id FROM store_variant_sources WHERE product_id=$1',[build.product_id])).rows.map((r:any)=>String(r.sku_id)):[]);
  const blocked=o.live&&build?await storeOfferUnavailableSkus(build.live_store_id,skus).catch(()=>new Map<string,string|null>()):new Map<string,string|null>();
  ready=sku=>pinned.has(sku)&&!blocked.get(sku);
 }
 const options=await Promise.all(variants.options.map(async v=>{const img=v.image?fileOf(v.image):null;
  return {sku_id:v.sku_id,name:v.name,image:img&&await exists(path.join(o.dir,img))?img:null,available:ready(v.sku_id)};}));
 return {...base,label:variants.label,options};
}
/** Zdjęcie produktu do linii kolorów w kasie Stripe: og:image oglądanej wersji (plik paczki) pod adresem tej wersji sklepu. */
export async function storeProductImage(buildId:string,hash:string,baseUrl:string){
 const dir=path.join(assetRoot(),'store-builds',buildId,hash),html=await readFile(path.join(dir,'index.html'),'utf8');
 for(const p of shareImageCandidates(html))if(/\.(jpe?g|png)$/i.test(p)&&await exists(path.join(dir,p)))return new URL(p.split('/').map(encodeURIComponent).join('/'),baseUrl).href;
 return null;
}
