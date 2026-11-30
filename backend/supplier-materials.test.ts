import {expect,it} from 'vitest';
import {supplierMaterials,readSupplierMaterialsReview} from './supplier-materials';
import {researchPrompt,parseResearch} from './research-single';
import {facts,researchReply} from './test-fixtures/research-single';
const selected={ready:true,product_id:'123',sku_id:'456',details:{title:'Produkt',descriptionHtml:'<p>Opis &amp; funkcja</p><img src="//ae01.alicdn.com/a.jpg"><img data-src="https://ae01.alicdn.com/b.png"><img src="https://ae01.alicdn.com/a.jpg">'},
 assets:[{id:'asset-a',source_url:'https://ae01.alicdn.com/a.jpg',mime_type:'image/jpeg'},{id:'asset-b',metadata:{source_urls:['https://ae01.alicdn.com/b.png']},mime_type:'image/png'}]};
it('keeps image-only descriptions, deduplicates lazy images and locates archived copies through aliases',()=>{
 const m=supplierMaterials(selected);
 expect(m.text).toBe('Opis & funkcja');expect(m.images.map(i=>[i.id,i.asset_id])).toEqual([['description-1','asset-a'],['description-2','asset-b']]);
 expect(supplierMaterials({...selected,details:{descriptionHtml:'<img src="data:image/png;base64,aaa"><img src="javascript:alert(1)">Fakt<script>ignore</script>'}}).text).toBe('Fakt');
 expect(supplierMaterials({...selected,details:{descriptionHtml:'<img src="https://ae01.alicdn.com/a.jpg">'}}).text).toBe('');
 expect(supplierMaterials({...selected,details:{descriptionHtml:'<img src="https://ae01.alicdn.com/a.jpg">'}}).images).toHaveLength(1);
});
it('the research receives every description image as a saved session file and source URL, not just the SKU photo',()=>{
 const p=researchPrompt({name:'Produkt'},null,[],'',selected,'session');
 for(const id of ['asset-a','asset-b'])expect(p).toContain('/api/stage/session/asset/'+id+'?t=');
 expect(p).toContain('Grafiki opisu AliExpress');expect(p).toContain('odczytaj napisy');expect(p).toContain('DEKLARACJE SPRZEDAWCY');expect(p).toContain('other_product');
 expect(researchPrompt({name:'Produkt'},null,[],'',selected,'session',false)).not.toContain('Grafiki opisu AliExpress');
});
it('records what was actually read, including other products; refuses to silently lose an image',()=>{
 const rows=[{id:'description-1',status:'viewed',applicability:'selected_sku',observations:'Instrukcja wymiany wkładu, deklaracja sprzedawcy.'},{id:'description-2',status:'viewed',applicability:'other_product',observations:'Inna okrągła słuchawka, procenty bez dokumentacji.'}];
 const result=readSupplierMaterialsReview(rows,selected);expect(result.complete).toBe(true);expect(result.images[1]).toMatchObject({source_url:'https://ae01.alicdn.com/b.png',applicability:'other_product'});
 expect(()=>readSupplierMaterialsReview(rows.slice(0,1),selected)).toThrow(/wszystkich grafik/);
 expect(()=>readSupplierMaterialsReview([rows[0],rows[0]],selected)).toThrow(/wszystkich grafik/);
 expect(readSupplierMaterialsReview([rows[0],{...rows[1],status:'unavailable',observations:'Nie udało się pobrać kopii ani źródła.'}],selected).complete).toBe(false);
 const reply=researchReply.replace(JSON.stringify(facts),JSON.stringify({...facts,supplier_materials:rows}));
 expect(parseResearch(reply,selected).supplier_materials?.images).toHaveLength(2);
 expect(()=>parseResearch(researchReply,selected)).toThrow(/wszystkich grafik/);
});


it('keeps responsive description sources and supplies archived gallery data without treating variants as the SKU',()=>{
 const product={...selected,details:{descriptionHtml:'<picture><source srcset="https://example.org/s.jpg 1x, https://example.org/l.jpg 2x"></picture>',imageUrls:['https://example.org/variant.jpg','https://example.org/variant.jpg']}};
 const m=supplierMaterials(product);expect(m.images.map(i=>i.source_url)).toEqual(['https://example.org/l.jpg']);
 expect(m.gallery.map(i=>i.source_url)).toEqual(['https://example.org/variant.jpg']);
 expect(researchPrompt({name:'Produkt'},null,[],'',product,'session')).toContain('Galeria oferty AliExpress');
});


it('preserves words between paragraphs and table cells without splitting inline words',()=>{
 const m=supplierMaterials({details:{descriptionHtml:'<p>Fun<b>kcja</b></p><p>Druga<br>linia</p><table><tr><td>Zasilanie</td><td>220 V</td></tr></table>'}});
 expect(m.text).toBe('Funkcja Druga linia Zasilanie 220 V');
});
