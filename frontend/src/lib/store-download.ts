// Read historical results too: a failed preview does not mean the media download failed.
export function storeMediaDownload(result?:Record<string,any>){
 if(!Array.isArray(result?.assets))return null;
 const list=(value:any):any[]=>Array.isArray(value)?value:[];
 const message=(value:any)=>typeof value==='string'?value:String(value?.error??value?.url??JSON.stringify(value));
 const previewIds=[result.snapshot_asset_id,result.preview_asset_id,result.rendered_preview_asset_id].filter(Boolean);
 const legacy=list(result.missing_requirements).map(message).filter(item=>
  !/Nie przygotowano rzeczywistego podglądu sklepu|Podgląd nie obejmuje całej strony/i.test(item)&&
  !previewIds.some(id=>item===`Plik ${id} jest niedostępny.`));
 const missing=[...new Set([
  ...list(result.media_download?.missing),...list(result.missing_assets),...list(result.rendered_media_missing),
  ...(result.media_download?[]:legacy),
 ].map(message))];
 return {status:missing.length||result.media_download?.status==='partial'?'partial':'completed',missing};
}
