/** Przy szukaniu kolejnej oferty wzorcem jest także wcześniej wybrany, gotowy produkt AliExpress.
 *  Nie dodajemy dowolnych zdjęć z nowych kandydatów ani nieukończonego wyboru. */
export function previousSupplierReference(session:any,assets:any[]):string|null{
 const prior=session.input?.previous?.supplier?.selected_product;
 if(prior?.ready!==true||!prior.selected_image_asset_id)return null;
 return assets.some(a=>a.id===prior.selected_image_asset_id&&a.kind==='source'&&String(a.mime_type).startsWith('image/'))?String(prior.selected_image_asset_id):null;
}
