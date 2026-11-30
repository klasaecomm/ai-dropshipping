import {expect,it} from 'vitest';
import {bindStudio,studioCatalog,studioSchema,STUDIO_POLICY} from './studio';
import {catalogForRequest,catalogPolicies,OWN_CATALOG_POLICY} from './catalog-direction';

const product={description:'Komplet dwóch rozciągliwych pokrywek silikonowych.',components:['Pokrywka mała','Pokrywka duża']};
const copy={id:'c1',angle:'Nawyk przykrywania misek folią',voice:'direct' as const,visible_text:['Folia znowu skleiła się, zanim przykryłeś miskę?','Naciągnij pokrywkę na brzeg miski.'],primary_text:''};
const placement={slot:'k1',copy_id:'c1',format_id:'headline-ads',execution:'Oszczędna typografia i mały komplet',image_prompt:'Mały fotograficzny komplet dwóch pokrywek w prawym dolnym rogu. Dużo pustego tła, krótki tekst po lewej i małe logo w górnym rogu.'};
const formats=catalogForRequest({});

it('binds authored execution to the exact written copy and slot, independent of response order',()=>{
 const second={...placement,slot:'k2',format_id:'ugly-post-it-ads',execution:'Kartka na zwykłym zdjęciu',image_prompt:'Zwykłe zdjęcie łóżka, dwa elementy kompletu i niewielka kartka z tym samym gotowym tekstem. Naturalne światło bez stopki.'};
 const r=bindStudio({product,copy:[copy],placements:[second,placement]},[{key:'k1'},{key:'k2'}],formats);
 expect(r.ads.map(x=>x.format_id)).toEqual(['headline-ads','ugly-post-it-ads']);
 expect(r.ads.map(x=>x.visible_text)).toEqual([copy.visible_text,copy.visible_text]);
 expect(r.ads[0].image_prompt).toBe(placement.image_prompt);
 r.ads[0].visible_text[0]='zmiana';expect(r.ads[1].visible_text[0]).toBe(copy.visible_text[0]);
});
it('rejects nonexistent copy, duplicate slots and formats outside the actual selected library',()=>{
 for(const p of [{...placement,copy_id:'unknown'},{...placement,format_id:'poster'},{...placement,slot:'other'}])
  expect(()=>bindStudio({product,copy:[copy],placements:[p]},[{key:'k1'}],formats)).toThrow();
 expect(()=>bindStudio({product,copy:[copy],placements:[placement,placement]},[{key:'k1'},{key:'k2'}],formats)).toThrow();
 expect(()=>bindStudio({product,copy:[copy],placements:[placement]},[{key:'k1',format_id:'us-vs-them-ads'}],formats)).toThrow();
});
it('graphic corrections cannot rewrite copy or borrow another slot’s locked words',()=>{
 expect(bindStudio({product,placements:[placement]},[{key:'k1',copy_id:'c1'}],formats,[copy]).ads[0].visible_text).toEqual(copy.visible_text);
 expect(()=>bindStudio({product,copy:[{...copy,visible_text:['Nowe hasło']}],placements:[placement]},[{key:'k1',copy_id:'c1'}],formats,[copy])).toThrow();
 expect(()=>bindStudio({product,placements:[placement]},[{key:'k1',copy_id:'c2'}],formats,[copy])).toThrow();
 expect(()=>bindStudio({product,copy:[copy],placements:[{...placement,visible_text:['Inne hasło']}]},[{key:'k1'}],formats)).toThrow();
});
it('natural stories use the original full caption without logo, while Raw Image stays text-free',()=>{
 const story={...copy,voice:'casual' as const,visible_text:['Co wieczór szarpię się z folią nad miską. Wolę naciągnąć pokrywkę.']};
 const p={...placement,format_id:'hot-girl-ig-stories'};
 const r=bindStudio({product,copy:[story],placements:[p]},[{key:'k1'}],formats);
 expect(r.ads[0].branding).toBe('none');expect(r.ads[0].visible_text).toEqual(story.visible_text);
 expect(()=>bindStudio({product,copy:[copy],placements:[{...p,format_id:'raw-image-ad'}]},[{key:'k1'}],formats)).toThrow();
 expect(bindStudio({product,copy:[{...story,visible_text:[],primary_text:'Historia pod zdjęciem.'}],placements:[{...p,format_id:'raw-image-ad'}]},[{key:'k1'}],formats).ads[0].visible_text).toEqual([]);
});
it('pins the new contract without removing paid v1/v2 sessions and uses only existing format IDs',()=>{
 expect(OWN_CATALOG_POLICY).toBe(STUDIO_POLICY);expect(catalogPolicies).toEqual(['catalog-brand-v1','catalog-brand-v2','catalog-brand-v3','catalog-brand-v4','catalog-brand-v5','catalog-brand-v6',STUDIO_POLICY]);
 expect(studioCatalog(formats).map(x=>x.id)).toEqual(formats.map(x=>x.id));
 const schema=studioSchema(2,false,['headline-ads','hot-girl-ig-stories']);
 expect(schema.properties.placements.items.properties.format_id.enum).toEqual(['headline-ads','hot-girl-ig-stories']);
 expect(schema.properties.placements.items.required).toContain('image_prompt');
});

it('compact author input preserves the actual catalog and its variant names without foreign ad copy',()=>{
 const full=studioCatalog(formats),compact=studioCatalog(formats,true);
 expect(compact.map(f=>f.id)).toEqual(full.map(f=>f.id));
 expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length/2);
 const headlines=compact.find(f=>f.id==='headline-ads')!;
 expect(headlines.variants).toContain('Problem nazwany wprost');
 expect(compact.find(f=>f.id==='hot-girl-ig-stories')!.variants).toBe(full.find(f=>f.id==='hot-girl-ig-stories')!.variants);
});
