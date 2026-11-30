import {supplierMaterials,SUPPLIER_MATERIALS_POLICY} from './supplier-materials';
import { createHash } from 'node:crypto';

export const RESEARCH_PRODUCT_POLICY='aliexpress_v2';
/** Stable identity of what the customer receives; timestamps, prices and downloaded asset IDs are excluded. */
export function researchProductKey(selected:any):string {
  const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const d=selected?.details??{};
  return createHash('sha256').update(JSON.stringify(canonical({product_id:String(selected?.product_id??''),sku_id:String(selected?.sku_id??''),
    variant:selected?.variant?.label??'',title:d.title??'',properties:d.properties??[],description:d.descriptionHtml??''}))).digest('hex');
}
export function researchProductBasis(selected:any){return {policy:RESEARCH_PRODUCT_POLICY,key:researchProductKey(selected),product_id:String(selected?.product_id??''),sku_id:String(selected?.sku_id??'')};}
export function researchOutdated(used:any,current:any,result?:any,requireMaterials=true):string|null {
  if(current?.ready!==true||!current?.product_id)return null;
  // „To ten sam produkt, tylko inna aukcja”: operatorka potwierdziła, że research pasuje do
  // tej konkretnej oferty. Każda kolejna zmiana oferty lub wariantu zmienia klucz i znów pyta.
  if(result?.same_product_as?.key&&result.same_product_as.key===researchProductKey(current))return null;
  if(used?.ready!==true||!used?.product_id)return 'Ten research powstał, zanim wybrano produkt z AliExpress — opisuje produkt marki źródłowej, a nie ten, który dostanie klient.';
  if(String(used.product_id)!==String(current.product_id))return 'Ten research powstał dla innej oferty AliExpress niż obecnie wybrana.';
  if(result!==undefined){
    if(result?.product_basis?.policy!==RESEARCH_PRODUCT_POLICY)return 'Ten research powstał według starej metody opartej na marce źródłowej. Odśwież go dla faktycznego produktu z AliExpress.';
    if(result.product_basis.key!==researchProductKey(current))return 'Dane lub wybrany wariant produktu AliExpress zmieniły się od czasu researchu.';
    const images=supplierMaterials(current).images;
    if(requireMaterials&&images.length&&(result.supplier_materials?.policy!==SUPPLIER_MATERIALS_POLICY||result.supplier_materials?.complete!==true||images.some(m=>!(Array.isArray(result.supplier_materials.images)&&result.supplier_materials.images.some((r:any)=>r.id===m.id&&r.source_url===m.source_url&&r.status==='viewed')))))return 'Research nie obejmuje pełnego odczytu grafik opisu AliExpress. Odśwież go z kompletnymi materiałami oferty.';
  }
  return null;
}
