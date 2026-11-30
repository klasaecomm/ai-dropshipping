import { fileUrl } from '../lib/api';
import { MediaGrid, type Media } from './competitor';

/** Zdjęcia i filmy oferty: wybrany produkt pierwszy, podpis tylko przy wybranym i innym wariancie; film odtwarza się po kliknięciu. */
export function AliExpressGallery({product}:{product:any}) {
  const assets=(Array.isArray(product.assets)?product.assets:[]).filter((a:any)=>a.id&&/^(image|video)\//.test(a.mime_type??''));
  const unique=[...new Map<string,any>(assets.map((a:any)=>[a.id,a])).values()]
    .sort((a,b)=>Number(b.id===product.selected_image_asset_id)-Number(a.id===product.selected_image_asset_id));
  if(!unique.length)return null;
  const items:Media[]=unique.map(asset=>({key:asset.id,url:fileUrl(`/api/assets/${asset.id}`)??'',video:String(asset.mime_type).startsWith('video/'),
    source:asset.id===product.selected_image_asset_id?'Wybrany produkt':asset.metadata?.other_variant_only?'Inny wariant':''}));
  return <section className="supplier-gallery" aria-label="Zdjęcia i filmy z AliExpress">
    <h4 className="pane-label">Zdjęcia i filmy z oferty · {unique.length}</h4>
    <MediaGrid small items={items} label="Zdjęcie z oferty" />
  </section>;
}
