// @vitest-environment happy-dom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {collectRenderedMedia,collectStoreRenderDiagnostics,assertStoreRenderContent} from './store-render';

beforeEach(()=>{
 document.title='Fur Rake Comb for Pets';
 vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){return {width:this.closest('[hidden]')?0:500,height:48} as DOMRect;});
 Object.defineProperty(document,'fonts',{value:{status:'loaded'},configurable:true});
});
afterEach(()=>{document.body.innerHTML='';vi.restoreAllMocks();});
it('preserves commas inside Shopline filenames while choosing the largest srcset image',()=>{
 const base='https://img-va.myshopline.com/image/store/123/product-photo-main';
 page(`<main><h1>Dog seat cover</h1><img src="${base}.png" srcset="${base}_375x.png 375w, ${base}_1254x.png 1254w"></main>`);
 expect(collectRenderedMedia()).toEqual([{url:`${base}_1254x.png`,kind:'image'}]);
});
function page(html:string,loaded=true){
 document.body.innerHTML=html;
 for(const image of document.querySelectorAll('img'))Object.defineProperties(image,{complete:{value:loaded,configurable:true},naturalWidth:{value:loaded?600:0,configurable:true},naturalHeight:{value:loaded?600:0,configurable:true}});
 return collectStoreRenderDiagnostics();
}
it.each(['<h1>&nbsp;</h1>','', '<h1 hidden>Hidden SEO title</h1>'])('accepts a visible product heading and image without a usable H1: %s',async(h1)=>{
 const diagnostics=page(`<header><h2>Shop All</h2></header><main>${h1}<img src="/product.jpg"><h2>Tidycoat Fur Rake Comb</h2></main>`);
 expect(diagnostics.product_heading).toBe('Tidycoat Fur Rake Comb');expect(()=>assertStoreRenderContent(diagnostics)).not.toThrow();
});
it('accepts a theme-specific product title when no semantic heading is present',()=>{
 expect(()=>assertStoreRenderContent(page('<main><div class="product-title">Pet grooming comb</div><img src="/product.jpg"></main>'))).not.toThrow();
});
it('rejects an empty product page even if recommendations and header have headings',()=>{
 const diagnostics=page('<header><h1>Shop All</h1></header><main><h1>&nbsp;</h1><img src="/product.jpg"><h2>Reviews</h2><div class="related-products"><h2>Other grooming comb</h2></div></main>');
 expect(diagnostics.product_heading).toBe('');expect(()=>assertStoreRenderContent(diagnostics)).toThrow('widocznego produktu');
});
it('rejects unloaded product images and challenge screens despite a visible fallback heading',()=>{
 const html='<main><h2>Pet grooming comb</h2><img src="/product.jpg"></main>';
 expect(()=>assertStoreRenderContent(page(html,false))).toThrow('załadowanych zdjęć');
 document.title='Just a moment';expect(()=>assertStoreRenderContent(page(html))).toThrow('ekranu blokady');
});
it('finds the product in the main with images when the first main is an empty cart drawer (kitchenly.example 2026-10-11)',()=>{
 const diagnostics=page('<aside-panel class="aside-panel"><main class="aside-panel__main"><h2>Your cart</h2></main></aside-panel><div id="MainContent"><main><h1>Kuchmetr™</h1><img src="/thermometer.jpg"><img src="/thermometer-2.jpg"></main></div>');
 expect(diagnostics.product_heading).toBe('Kuchmetr™');expect(diagnostics.loaded_product_images).toBe(2);expect(()=>assertStoreRenderContent(diagnostics)).not.toThrow();
});
