import {expect,it} from 'vitest';
import {catalogForRequest,parseCatalogWriting,bindCatalogDirections,formatArtExcerpt,storedBrandPalette,catalogRefusal} from './catalog-direction';
const product={description:'Dwie pokrywki silikonowe.',components:['Pokrywka mała','Pokrywka duża']};
const copy={id:'c1',angle:'Przykrywanie misek bez folii',voice:'direct' as const,visible_text:['Folia znowu skleiła się, zanim przykryłeś miskę?'],primary_text:''};
const placements=[{slot:'k1',copy_id:'c1',format_id:'headline-ads'},{slot:'k2',copy_id:'c1',format_id:'ugly-post-it-ads'}];
const visual_identity={image_treatment:'fotografia',typography:'ręczne litery',color_direction:'brąz marki',composition:'produkt z kartką'};
it('uses the live existing image catalog and rejects removed or invented formats',()=>{
  expect(catalogForRequest({}).map(f=>f.id)).toContain('hot-girl-ig-stories');
  expect(catalogForRequest({format_id:'headline-ads'}).map(f=>f.id)).toEqual(['headline-ads']);
  for(const id of ['phone','poster','press-ads'])expect(()=>catalogForRequest({format_ids:[id]})).toThrow();
});
it('explicit format, slot ownership and written copy are binding before any image call',()=>{
  const data={product,copy:[copy],placements};
  expect(parseCatalogWriting(data,[{key:'k1'},{key:'k2'}],placements.map(p=>p.format_id)).placements).toEqual(placements);
  expect(()=>parseCatalogWriting(data,[{key:'k1',format_id:'us-vs-them-ads'},{key:'k2'}],placements.map(p=>p.format_id))).toThrow();
  for(const replacement of [{...placements[1],slot:'k1'},{...placements[1],copy_id:'unknown'},{...placements[1],format_id:'poster'}])
    expect(()=>parseCatalogWriting({...data,placements:[placements[0],replacement]},[{key:'k1'},{key:'k2'}],placements.map(p=>p.format_id))).toThrow();
});
it('art returns scenes per slot in any order, cannot substitute format or words, and can reuse copy',()=>{
  const ads=placements.slice().reverse().map(p=>({slot:p.slot,image_prompt:'Konkretny opis produktu i miejsca na tekst.',visual_identity}));
  const bound=bindCatalogDirections({ads},[copy],placements,catalogForRequest({}));
  expect(bound.map(a=>a.format_id)).toEqual(placements.map(p=>p.format_id));
  expect(bound.map(a=>a.visible_text)).toEqual([copy.visible_text,copy.visible_text]);
  expect(()=>bindCatalogDirections({ads:[{...ads[0],format_id:'headline-ads'},ads[1]]},[copy],placements,catalogForRequest({}))).toThrow();
  expect(()=>bindCatalogDirections({ads:[{...ads[0],visible_text:['Zmiana']},ads[1]]},[copy],placements,catalogForRequest({}))).toThrow();
});
it('locked corrections cannot choose another slot’s copy; natural story needs no logo',()=>{
  expect(()=>parseCatalogWriting({product,placements:[placements[0]]},[{key:'k1',copy_id:'c2'}],['headline-ads'],[copy])).toThrow();
  const [ad]=bindCatalogDirections({ads:[{slot:'k1',image_prompt:'Zwykłe zdjęcie z telefonu i proste czytelne napisy.',visual_identity}]},[{...copy,voice:'casual'}],[{...placements[0],format_id:'hot-girl-ig-stories'}],catalogForRequest({}));
  expect(ad.branding).toBe('none');expect(ad.visible_text).toEqual(copy.visible_text);
});

it('compact art keeps original library excerpts and binds scenes without a duplicate style object',()=>{
  const [f]=catalogForRequest({format_id:'headline-ads'}),excerpt=formatArtExcerpt(f);
  expect(excerpt.id).toBe(f.id);expect(excerpt.instruction.length).toBeLessThan(f.instruction.length);
  expect(excerpt.instruction).toContain('## Czym jest');expect(excerpt.instruction).toContain('## Odmiany');
  const [ad]=bindCatalogDirections({ads:[{slot:'k1',image_prompt:'Duży packshot produktu i krótki zamknięty tekst.'}]},[copy],[placements[0]],[f],true);
  expect(ad.visible_text).toEqual(copy.visible_text);expect(ad.format_id).toBe('headline-ads');
});

it('passes existing legacy brand colors without inventing a new palette or changing modern brands',()=>{
  const palette={primary:'#73907A'},colors=['ciepła biel #FAF7F0','grafit #26312D'];
  expect(storedBrandPalette({palette,colors})).toBe(palette);
  expect(storedBrandPalette({colors})).toBe(colors);
  expect(storedBrandPalette({})).toBeNull();
});

it('reports an explicit refusal instead of retrying it as malformed ad copy',()=>{
  const reason='Nie mogę przygotować reklam zachęcających do zakupu akcesoriów do palenia.';
  expect(catalogRefusal({product,placements:[],copy:[{...copy,visible_text:[],primary_text:reason}]})).toBe(reason);
  expect(catalogRefusal({product,placements:[],copy:[{...copy,primary_text:'Nie mogę odkręcić słoika.'}]})).toBeNull();
  expect(catalogRefusal({product,placements,copy:[copy]})).toBeNull();
});
