import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {assetRoot,getAsset} from './assets';
import {PRODUCT_IMAGE_MODEL,generateProviderImage} from './image-provider';
import {anatomyText,ensureProductAnatomy} from './product-anatomy';
import {verifyGeneratedBytes} from './media-tools';
import {recordStoreFile} from './store-file-manifest';
import {KnownToolError} from './types';

// CLIProxy nie zwraca ceny.
// Zdjęcia gpt-image-2.5 idą z subskrypcji przez bramkę modeli, więc to nie realny koszt, tylko umowna stawka,
// która ogranicza liczbę zdjęć na budowę. 1,25 USD zjadało cały budżet (28 zdjęć = 35 USD) i blokowało wideo Higgsfield.
export const STORE_IMAGE_ESTIMATE_USD=0.25;
const FIDELITY_BRIEF='Create a highly photorealistic product visual for our brand. Use the supplied reference images to preserve the exact product geometry, construction, component colors, materials, markings, scale and real mechanics; do not invent parts, accessories, prints or colors that the references do not show. Physically plausible light, contact shadows, reflections and scale. No text, logos or watermarks unless the brief below asks for them.';

export const generatedFileName=(name:string,sha:string)=>'generated-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)+'-'+sha.slice(0,12);

/** Zdjęcie produktu do sklepu: gpt-image-2.5-sunburst (model zdjęć produktu) z kompletem zdjęć SKU jako referencją i zapis w paczce budowy.
 * Bez osobnej oceny innym modelem: zgodność ze zdjęciami SKU sprawdza sama sesja kreatora.
 * Karta budowy produktu (product-anatomy.ts) idzie przed sceną agenta w każdym prompcie, a zdjęcie produktu
 * w użyciu z karty dochodzi do referencji: agent opisuje scenę, budowy (przewody, połączenia) już nie. */
export async function generateStoreImage(ctx:any,args:{name:string;prompt:string;aspect_ratio:string;reference_asset_ids?:string[]}){
 const catalog=ctx.catalog_product;if(!catalog)throw new KnownToolError('Najpierw pobierz rzeczywisty produkt AliExpress.');
 const photos=(catalog.assets??[]).filter((a:any)=>/^image\/(png|jpeg|webp)$/.test(a.mime_type));
 // Kolory produktu: zdjęcie koloru (catalog_product.color_options[].image_asset_id) jest referencją zdjęć tego koloru.
 const colours:string[]=(catalog.color_options??[]).map((c:any)=>c.image_asset_id).filter(Boolean);
 const card=ctx.spec.source==='ai'?await ensureProductAnatomy(ctx.spec.product_id):null,usage=card?.usage_reference_asset_ids??[];
 const selected=photos.find((a:any)=>a.id===catalog.selected_image_asset_id)??photos[0];
 const wanted:string[]=args.reference_asset_ids?.length?[...args.reference_asset_ids]:[...new Set([selected?.id,...usage,...photos.map((a:any)=>a.id)].filter(Boolean))].slice(0,4);
 if(!wanted.length)throw new KnownToolError('Brak zdjęć faktycznego SKU do referencji.');
 if(wanted.length>4||wanted.some(id=>!photos.some((a:any)=>a.id===id)&&!colours.includes(id)&&!usage.includes(id)))throw new KnownToolError('Referencją mogą być tylko zdjęcia faktycznego SKU z catalog_product, zdjęcia jego kolorów z color_options albo zdjęcia użycia z catalog_product.anatomy (do 4).');
 // Zdjęcie w użyciu z karty budowy dochodzi do referencji agenta, gdy jest miejsce.
 const added=args.reference_asset_ids?.length&&wanted.length<4?usage.find(id=>!wanted.includes(id)):undefined;if(added)wanted.push(added);
 const references=await Promise.all(wanted.map(id=>getAsset(id,ctx.spec.product_id)));
 for(const r of references)if(r.size_bytes>12_000_000)throw new KnownToolError('Referencja przekracza 12 MB.');
 const usageNote=usage.some(id=>wanted.includes(id))?`\nReference ${wanted.findIndex(id=>usage.includes(id))+1} shows the real product in use: copy how it is held and connected.`:'';
 const prompt=`${FIDELITY_BRIEF}${card?`\n${anatomyText(card)}${usageNote}`:''}\n${args.prompt}`;
 const result=await generateProviderImage(prompt,args.aspect_ratio,await Promise.all(references.map(async r=>({bytes:await readFile(r.absolutePath),mimeType:r.mime_type}))),PRODUCT_IMAGE_MODEL);
 const dimensions=await verifyGeneratedBytes(result.bytes,'image');
 const sha=createHash('sha256').update(result.bytes).digest('hex');
 const file=generatedFileName(args.name,sha);
 const dir=path.join(assetRoot(),'store-builds',ctx.build_id,'generated');await mkdir(dir,{recursive:true});
 await writeFile(path.join(dir,file+'.png'),result.bytes);
 await recordStoreFile(path.posix.join('store-builds',ctx.build_id,'generated',file+'.png'),result.bytes,'candidate',ctx.build_id);
 return {file,url:`${ctx.input_base}/${file}?capability=${ctx.capability}`,model:result.model,...dimensions,reference_asset_ids:wanted,anatomy:!!card};
}
