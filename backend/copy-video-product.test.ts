import {it,expect} from 'vitest';
import {productUnderstanding,supplierMediaIds,PRODUCT_UNDERSTANDING} from './copy-video-product';
import {copyVideoPrompt} from './copy-video-prompt';
import {REFERENCE_FIRST_POLICY,OWN_LOOK_POLICY} from './copy-video-direct';
import {OWN_FILM_PRODUCTION_POLICY,ownFilmPrompt} from './copy-video-film';
import {PHONE_AUDIO_POLICY} from './copy-audio';

const input=(asset_id:string)=>({asset_id,url:`https://app.test/api/ad-copy/job/input/${asset_id}?capability=c`});

it('lists the selected SKU first, marks the offer main photo and other variants, and keeps a long variant list bounded',()=>{
 const variants=Array.from({length:150},(_,i)=>({label:`Kolor ${i}`,skuId:String(1000+i)}));
 const info=productUnderstanding({photo_ids:['a','sku','b'],supplier:{selected_image_asset_id:'sku',sku_id:'1149',variants,
  details:{title:'T',imageUrls:['https://cdn/main.jpg'],descriptionHtml:'x'.repeat(9000)},
  assets:[{id:'a',source_url:'https://cdn/main.jpg',mime_type:'image/jpeg',metadata:{depicted_sku_ids:[]}},{id:'sku',mime_type:'image/jpeg',metadata:{depicted_sku_ids:['1149']}},
   {id:'b',mime_type:'image/jpeg',metadata:{other_variant_only:true,depicted_sku_ids:['1003']}},{id:'v',mime_type:'video/mp4',metadata:{}}]}},input);
 expect(info.photos.map(p=>[p.asset_id,p.selected_sku_image,p.main_image,p.other_variant_only])).toEqual([['sku',true,false,false],['a',false,true,false],['b',false,false,true]]);
 expect(info.photos[0].depicted_variants).toEqual(['Kolor 149']);expect(info.photos[2].depicted_variants).toEqual(['Kolor 3']);
 expect(info.videos).toEqual([{...input('v'),mime_type:'video/mp4'}]);
 expect(info.offer.variants).toHaveLength(60);expect(info.offer.variants[0].skuId).toBe('1149');
 expect(info.offer.details.description_text.length).toBeLessThanOrEqual(6001);
 expect(info.research_notes).toEqual([]);expect(info.supplier_warnings).toEqual([]);
 expect(supplierMediaIds({supplier:{assets:[{id:'a'},{asset_id:'b'},{}]}})).toEqual(['a','b']);
});

it('works on a context without supplier data',()=>{
 const info=productUnderstanding({photo_ids:['sku'],supplier:{selected_image_asset_id:'sku'}},input);
 expect(info.photos).toEqual([{...input('sku'),selected_sku_image:true,main_image:false,other_variant_only:false}]);
 expect(info.offer).toEqual({selected_image_asset_id:'sku',variants:[],details:{}});expect(info).not.toHaveProperty('videos');
 expect(productUnderstanding({},input).photos).toEqual([]);
});

it('tells every competitor copy to understand the product from all photos while the generator keeps the SKU photo',()=>{
 const ctx={production_policy:REFERENCE_FIRST_POLICY,photo_ids:['sku'],supplier:{selected_image_asset_id:'sku'}};
 for(const p of [copyVideoPrompt(ctx),copyVideoPrompt({...ctx,look_policy:OWN_LOOK_POLICY,audio_render_policy:PHONE_AUDIO_POLICY})]){
  expect(p).toContain(PRODUCT_UNDERSTANDING);
  // Wszystkie zdjęcia i dane oferty tylko w product_understanding, bez galerii photos.
  for(const part of ['WSZYSTKIE product_understanding.photos','nie wstrzymuj się pytaniem o nią','wyłącznie product_photo','trzymaj się wybranego SKU'])expect(p).toContain(part);
  expect(p).not.toContain('galeria photos');
 }
 // An own film works from the author's script and the SKU photo; its context has no product_understanding.
 expect(ownFilmPrompt({production_policy:OWN_FILM_PRODUCTION_POLICY,photo_ids:['sku'],supplier:{selected_image_asset_id:'sku'}})).not.toContain('product_understanding');
});
