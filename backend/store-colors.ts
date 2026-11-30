import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { assetRoot } from './assets';
import { productColors,ensureColorImages } from './product-colors';

// Kolory w sklepie: klient wybiera kolor spośród kolorów produktu (backend/product-colors.ts),
// a wybór idzie do Stripe, zamówienia, maili, panelu „Sprzedaż” i zakupu na AliExpress (źródło SKU w BFF, FORCE_SOURCE).
// Nazwy kolorów w języku sklepu pisze kreator w product-variants.json; serwer zna wyłącznie sku_id z listy kolorów.
export const VARIANTS_FILE='product-variants.json';
export type StoreColorOption={sku_id:string;label:string;main:boolean;price:number|null;currency:string|null;image_asset_id:string|null;image_url:string|null};
// image (opcjonalne): ścieżka zdjęcia koloru w paczce — wspólny koszyk pokazuje je przy pozycji i próbce koloru;
// bez niego koszyk pokazuje zdjęcie produktu (og:image).
export const VariantsFile=z.object({label:z.string().trim().min(1).max(30),options:z.array(z.object({sku_id:z.string().regex(/^\d{1,30}$/),name:z.string().trim().min(1).max(40),image:z.string().trim().min(1).max(300).optional()}).strict()).min(2).max(12)}).strict();
export type VariantNames=z.infer<typeof VariantsFile>;

/** Kolory produktu dla catalog_product (≥ 2) albo null; zdjęcia kolorów przez adres wejściowy budowy. Kolor bez pobranego
 *  zdjęcia nie trafia do sklepu (kreator pokazuje i generuje kolor wyłącznie ze zdjęcia tego koloru). */
export async function storeColorOptions(productId:string,selected:any,inputUrl:(file:string)=>string):Promise<StoreColorOption[]|null>{
 const colors=(await productColors(productId,selected)).colors.filter(c=>c.image_asset_id);
 if(colors.length<2)return null;
 return colors.map(c=>({sku_id:c.sku_id,label:c.label,main:c.main,price:c.price,currency:c.currency,image_asset_id:c.image_asset_id,image_url:c.image_asset_id?inputUrl(c.image_asset_id):null}));
}
const failedImages=new Map<string,number>();
/** Brakujące zdjęcia kolorów pobiera kolejka budowy (raz; potem są w archiwum dostawcy). Błąd jednego zdjęcia nie wstrzymuje
 *  budowy — kolor czeka poza sklepem, a kolejna próba jest najwcześniej po godzinie. true = pobrano coś nowego. */
export async function ensureStoreColorImages(productId:string,supplierSessionId:string,selected:any){
 const {colors}=await productColors(productId,selected);let fetched=false;
 if(colors.length<2)return false;
 for(const c of colors.filter(c=>!c.image_asset_id&&c.image_url&&Date.now()-(failedImages.get(c.image_url)??0)>3600e3)){
  try{await ensureColorImages(productId,supplierSessionId,selected,[c]);fetched=true;}
  catch(e){failedImages.set(c.image_url!,Date.now());console.error('[store-colours]',productId,c.sku_id,e instanceof Error?e.message:String(e));}
 }
 return fetched;
}
/** Cena sklepu pokrywa najdroższy kolor (ta sama waluta co główny SKU); inne pola produktu bez zmian. */
export function priceForColors(product:any){
 const options:StoreColorOption[]=Array.isArray(product?.color_options)?product.color_options:[];
 const currency=String(product?.currency??'').toUpperCase(),base=Number(product?.price);
 const prices=options.filter(o=>String(o.currency??'').toUpperCase()===currency&&Number.isFinite(Number(o.price))).map(o=>Number(o.price));
 const max=Math.max(base,...prices);
 return Number.isFinite(base)&&max>base?{...product,price:max,priced_by_color:true}:product;
}
/** Paczka sklepu z kolorami: product-variants.json obejmuje dokładnie kolory produktu, każdy z nazwą w języku sklepu. */
export function variantsProblem(files:{path:string;bytes:Buffer}[],options:StoreColorOption[]|null|undefined):string|null{
 const file=files.find(f=>f.path===VARIANTS_FILE);
 if(!options?.length)return file?`${VARIANTS_FILE} jest tylko dla produktu z kolorami (catalog_product.color_options); usuń go.`:null;
 if(!file)return `Produkt ma ${options.length} kolorów (catalog_product.color_options): pokaż wybór koloru (próbki ze zdjęciem koloru i nazwą w języku sklepu, domyślnie main=true), wysyłaj variant: sku_id wybranego koloru w JSON POST ./checkout i zapisz ${VARIANTS_FILE}={label,options:[{sku_id,name}]} dla wszystkich kolorów (label = „Kolor” w języku sklepu).`;
 let parsed:VariantNames;try{parsed=VariantsFile.parse(JSON.parse(file.bytes.toString('utf8').replace(/^﻿/,'')));}
 catch(e){return `${VARIANTS_FILE} ma zły kształt: {label:"Kolor",options:[{sku_id,name}]} (label 1–30 znaków, name 1–40). ${e instanceof Error?e.message.slice(0,300):''}`;}
 const wanted=options.map(o=>o.sku_id).sort().join(),given=parsed.options.map(o=>o.sku_id).sort().join();
 if(wanted!==given)return `${VARIANTS_FILE} musi obejmować dokładnie kolory z catalog_product.color_options (sku_id: ${options.map(o=>o.sku_id).join(', ')}).`;
 if(new Set(parsed.options.map(o=>o.name.toLocaleLowerCase())).size!==parsed.options.length)return `Nazwy kolorów w ${VARIANTS_FILE} muszą się różnić.`;
 const missing=parsed.options.find(o=>o.image&&!(/\.(png|jpe?g|webp|avif|gif)$/i.test(o.image)&&files.some(f=>f.path===o.image!.replace(/^\.?\//,''))));
 if(missing)return `${VARIANTS_FILE}: image koloru „${missing.name}” (${missing.image}) musi być ścieżką zdjęcia JPG, PNG, WebP lub AVIF z paczki (np. img/kolor-${missing.sku_id}.webp).`;
 return cartProblem(files,options.length);
}
/** Koszyk wielu kolorów: sklep z kolorami opiera okno
 *  koszyka na wspólnej logice serwera (__cart/store-cart.js, window.storeCart). Sprawdzenie obejmuje każdą paczkę z kolorami —
 *  także budowy z instrukcjami sprzed koszyka (context.cart_note) i wersje językowe — bo bez niej klient kupi tylko jeden kolor naraz. */
export function cartProblem(files:{path:string;bytes:Buffer}[],colours:number):string|null{
 const text=(re:RegExp)=>files.filter(f=>re.test(f.path)).map(f=>f.bytes.toString('utf8'));
 const tag=text(/\.html?$/i).some(h=>/<script\b[^>]*\bsrc\s*=\s*["']?(?:\.\/)?__cart\/store-cart\.js(?:[?#"'\s>])/i.test(h));
 const used=text(/\.(?:m?js|html?)$/i).some(s=>/\bstoreCart\b/.test(s.replace(/__cart\/store-cart\.js/g,'')));
 if(tag&&used)return null;
 return `Produkt ma ${colours} kolorów, więc koszyk musi przyjmować kilka kolorów naraz, każdy w swojej ilości (context.cart_note): ${tag?'':'dołącz <script src="__cart/store-cart.js"></script> przed skryptem sklepu (pliku nie kopiuj do paczki, serwuje go sklep) i '}oprzyj okno koszyka w stylu sklepu na window.storeCart — add(sku, ilość), setQuantity, remove, items(), total(), variants() do „Dodaj inny kolor”, checkout() → POST ./checkout {items}. Wygląd koszyka zostaje sklepu.`;
}
/** Nazwy kolorów z paczki, którą klient właśnie ogląda (kandydat albo opublikowana wersja). */
export async function bundleVariantNames(buildId:string,hash:string|null|undefined):Promise<VariantNames|null>{
 if(!hash||!/^[a-f0-9]{64}$/.test(hash))return null;
 try{return VariantsFile.parse(JSON.parse(await readFile(path.join(assetRoot(),'store-builds',buildId,hash,VARIANTS_FILE),'utf8')));}catch{return null;}
}
