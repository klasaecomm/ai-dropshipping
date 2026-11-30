import {expect,it} from 'vitest';
import {storeMediaPlan,storeMediaIdentity} from './store-media-plan';

it('plans one highest resolution product image, not posters, reviews, icons or repeated entries',()=>{
 const base='https://shop.example';const url=(name:string,width=0)=>`${base}/cdn/shop/files/${name}?v=1${width?'&width='+width:''}`;
 const assets=[{id:'small',mime_type:'image/jpeg',source_url:url('product.jpg',200)},{id:'large',mime_type:'image/jpeg',source_url:url('product.jpg',1900)},{id:'poster',mime_type:'image/jpeg',source_url:url('preview_images/movie.thumbnail.1.jpg')},{id:'review',mime_type:'image/jpeg',source_url:url('person.jpg')},{id:'icon',mime_type:'image/png',source_url:url('instagram-white-icon.webp')},{id:'video',mime_type:'video/mp4',source_url:'https://cdn.shopify.com/videos/c/o/v/movie.mp4'}];
 const store={url:base,assets:[...assets,assets[0]].map(a=>({asset_id:a.id}))};
 const html=`<main><img src="${url('product.jpg',200)}" srcset="${url('product.jpg',1900)} 1900w"><video poster="${assets[2].source_url}"><source src="${assets[5].source_url}"></video><div class="loox-review"><img src="${assets[3].source_url}"></div><img src="${assets[4].source_url}"></main>`;
 const plan=storeMediaPlan(store,assets,html);expect(plan.map(a=>a.asset_id)).toEqual(['large','video']);expect(plan[0].source_asset_ids).toEqual(['small','large']);
 expect(new Set(storeMediaPlan({...store,assets:plan},assets,html)[0].source_asset_ids)).toEqual(new Set(['small','large']));
});
it('does not collapse another CDN query or distinct version of an image',()=>{
 expect(storeMediaIdentity('https://cdn.example/image?id=1')).not.toBe(storeMediaIdentity('https://cdn.example/image?id=2'));
 expect(storeMediaIdentity('https://shop.example/cdn/shop/files/a.jpg?v=1&width=200')).not.toBe(storeMediaIdentity('https://shop.example/cdn/shop/files/a.jpg?v=2&width=200'));
});
