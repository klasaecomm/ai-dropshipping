import { describe,it,expect } from 'vitest';
import { researchProductKey,researchProductBasis,researchOutdated } from './research-source';
const selected={ready:true,product_id:'123',sku_id:'220',variant:{label:'EU 220 V'},details:{title:'Domowa suszarka do butów',properties:[{name:'Voltage',value:'220 V'}]}};
describe('research faktycznego produktu AliExpress',()=>{
 it('starszy research i inny produkt wymagają odświeżenia',()=>{
  expect(researchOutdated(null,selected,{})).toContain('zanim wybrano');
  expect(researchOutdated({...selected,product_id:'999'},selected,{})).toContain('innej oferty');
  expect(researchOutdated(selected,selected,{})).toContain('starej metody');
  expect(researchOutdated(selected,selected,{product_basis:researchProductBasis(selected)})).toBeNull();
 });
 it('zmiana SKU/parametrów unieważnia research, timestamp/cena/pliki nie',()=>{
  const research={product_basis:researchProductBasis(selected)};
  expect(researchOutdated(selected,{...selected,sku_id:'12'},research)).toContain('wariant');
  expect(researchOutdated(selected,{...selected,details:{...selected.details,title:'Narciarska suszarka 12 V'}},research)).toContain('zmieniły');
  expect(researchProductKey({...selected,price:99,checked_at:'today',assets:[{id:'new'}]})).toBe(research.product_basis.key);
 });
});

it('a report made without reading picture descriptions is stale until every source is accounted for',()=>{
 const product={...selected,details:{...selected.details,descriptionHtml:'<img src="https://example.org/description.jpg">'}};
 const result:any={product_basis:researchProductBasis(product)};
 expect(researchOutdated(product,product,result)).toContain('grafik opisu');
 expect(researchOutdated(product,product,result,false)).toBeNull();
 result.supplier_materials={policy:'ali-description-images-v1',complete:true,images:[{id:'description-1',source_url:'https://example.org/description.jpg',status:'viewed'}]};
 expect(researchOutdated(product,product,result)).toBeNull();
 result.supplier_materials.images[0].status='unavailable';expect(researchOutdated(product,product,result)).toContain('grafik opisu');
});
describe('ten sam produkt, inna aukcja',()=>{
 it('potwierdzenie operatorki zachowuje research dla tej oferty; kolejna zmiana oferty znów pyta',()=>{
  const old={...selected,product_id:'111'};const research={product_basis:researchProductBasis(old)};
  expect(researchOutdated(old,selected,research)).toContain('innej oferty');
  const kept={...research,same_product_as:{key:researchProductKey(selected),product_id:'123'}};
  expect(researchOutdated(old,selected,kept)).toBeNull();
  expect(researchOutdated(old,{...selected,product_id:'456'},kept)).toContain('innej oferty');
 });
});
