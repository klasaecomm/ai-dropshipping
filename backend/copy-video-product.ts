import {supplierMaterials} from './supplier-materials';

/**
 * What a competitor copy reads to understand our product. A session that saw only the selected SKU photo could stop with
 * „Jedyne zdjęcie SKU nie potwierdza zamka…”, while another offer photo shows the detail. The copy reads every AliExpress photo and
 * the offer data here, not as a gallery in get_context.photos/photo_ids, so photos/photo_ids/product_photo are the selected SKU
 * photo alone. They are for looking and
 * understanding only: the generator still receives the selected SKU photo alone
 * (assertReferenceFirstRequest, copyReferenceImage). Every photo inside generator requests (all-aliexpress-v1) once gave three
 * different hair dryers in one film.
 */
export const PRODUCT_UNDERSTANDING=`PRODUKT: przed rozpiską scen obejrzyj WSZYSTKIE product_understanding.photos i przeczytaj jego offer, research_notes i supplier_warnings: konstrukcja, funkcje, rozmiary, warianty. Cecha widoczna na którymkolwiek zdjęciu albo opisana w danych oferty jest potwierdzona: nie wstrzymuj się pytaniem o nią, także w samoocenie. Generator dostaje wyłącznie product_photo (zdjęcie wybranego SKU); innych zdjęć do niego nie podłączaj, serwer je odrzuci. Przy różnicach wariantów trzymaj się wybranego SKU (selected_sku_image, offer.variant).`;

/** Noise and internal bookkeeping of the supplier record: exchange rates, our tool-call ids, archive and operator state. */
const OFFER_OMIT=new Set(['costs_pln','source_evidence','assets','details_asset_id','archive_version','checked_at','ready','image_count','video_count','available_media_count','missing_assets','unavailable_assets','shipping_all','shipping_choice','shipping_choice_needed','red_flags_accepted','operator_confirmed']);
/** descriptionHtml becomes plain text; image and video URLs are the photos and videos of this block; variants sit at offer level. */
const DETAILS_OMIT=new Set(['descriptionHtml','imageUrls','videoUrls','variants']);
const MAX_ITEMS=60,MAX_TEXT=6000;
const bounded=(v:any):any=>typeof v==='string'?(v.length>MAX_TEXT?v.slice(0,MAX_TEXT)+'…':v)
 :Array.isArray(v)?v.slice(0,MAX_ITEMS).map(bounded)
 :v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,bounded(x)])):v;
const without=(o:any,omit:Set<string>)=>Object.fromEntries(Object.entries(o&&typeof o==='object'?o:{}).filter(([k])=>!omit.has(k)));

type Input=(asset_id:string)=>{asset_id:string;url:string};
/** Read-only product material of a copy job, built from its saved context. URLs go through the job's input route. */
export function productUnderstanding(context:any,input:Input){
 const supplier=context?.supplier??{},details=supplier.details??{},selected=supplier.selected_image_asset_id;
 const assets:any[]=Array.isArray(supplier.assets)?supplier.assets:[];
 const assetOf=(id:string)=>assets.find(a=>(a?.id??a?.asset_id)===id);
 const allVariants:any[]=[...(Array.isArray(supplier.variants)?supplier.variants:[]),...(Array.isArray(details.variants)?details.variants:[])];
 const label=(sku:string)=>allVariants.find(v=>String(v?.skuId)===sku)?.label??sku;
 const main=Array.isArray(details.imageUrls)?details.imageUrls[0]:null;
 const notes:any[]=Array.isArray(context?.research?.supplier_materials?.images)?context.research.supplier_materials.images:[];
 const note=(n:any)=>({id:n.id,applicability:n.applicability,observations:n.observations});
 const ids:string[]=[...new Set<string>((Array.isArray(context?.photo_ids)?context.photo_ids:[]).filter(Boolean))];
 const photos=[...ids.filter(id=>id===selected),...ids.filter(id=>id!==selected)].map(id=>{
  const a=assetOf(id),urls=[a?.source_url,...(Array.isArray(a?.metadata?.source_urls)?a.metadata.source_urls:[])].filter(Boolean);
  const depicted:string[]=Array.isArray(a?.metadata?.depicted_sku_ids)?a.metadata.depicted_sku_ids.map(String):[];
  const n=notes.find(x=>x?.asset_id===id);
  return {...input(id),...(a?.mime_type?{mime_type:a.mime_type}:{}),selected_sku_image:id===selected,main_image:!!main&&urls.includes(main),
   other_variant_only:a?.metadata?.other_variant_only===true,...(depicted.length?{depicted_variants:depicted.map(label)}:{}),...(n?{research_note:note(n)}:{})};
 });
 const videos=assets.filter(a=>String(a?.mime_type).startsWith('video/')&&(a.id??a.asset_id)).map(a=>({...input(a.id??a.asset_id),mime_type:a.mime_type}));
 // The selected variant stays when a long variant list is cut.
 const sku=String(supplier.sku_id??'');
 const variants=Array.isArray(supplier.variants)?supplier.variants:Array.isArray(details.variants)?details.variants:[];
 const ordered=[...variants.filter((v:any)=>String(v?.skuId)===sku),...variants.filter((v:any)=>String(v?.skuId)!==sku)];
 const description=supplierMaterials(supplier).text;
 const offer=bounded({...without(supplier,OFFER_OMIT),variants:ordered,details:{...without(details,DETAILS_OMIT),...(description?{description_text:description}:{})}});
 return {purpose:'Do obejrzenia i zrozumienia produktu: konstrukcja, funkcje, rozmiary, warianty. To nie są referencje generatora; generator dostaje wyłącznie product_photo.',
  photos,...(videos.length?{videos}:{}),offer,supplier_warnings:bounded(Array.isArray(context?.supplier_warnings)?context.supplier_warnings:[]),
  research_notes:bounded(notes.filter(n=>!ids.includes(n?.asset_id)).map(n=>({...note(n),source_url:n.source_url,status:n.status})))};
}
/** Supplier media a copy job may read besides its photos (AliExpress product videos). */
export const supplierMediaIds=(context:any):string[]=>(Array.isArray(context?.supplier?.assets)?context.supplier.assets:[]).map((a:any)=>a?.id??a?.asset_id).filter(Boolean);
