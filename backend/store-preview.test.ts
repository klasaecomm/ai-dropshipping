import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as network from './network';
import {sanitizePreviewCss,storePreviewHtml,createStorePreview} from './store-preview';
const assets=[{id:'image',url:'/api/assets/image',source_url:'https://shop.example/product.png'}];
describe('archived store styling',()=>{
 it('keeps layout CSS and local media while removing imports, tracking and escaped URLs',()=>{
  const css=sanitizePreviewCss('@import url("https://track.example/style");.product{display:grid;grid-template-columns:1fr 2fr;background:url(../product.png)}.tracking{background:u\\72l("https://track.example/pixel")}','https://shop.example/styles/theme.css',assets);
  expect(css).toContain('grid-template-columns:1fr 2fr');expect(css).toContain('url("/api/assets/image")');expect(css).not.toContain('track.example');expect(css).not.toContain('@import');
 });
 it('preserves form structure and stylesheet cascade without executable HTML',()=>{
  const html=storePreviewHtml('<html><head><link rel="stylesheet" href="/theme.css"><style>.product{color:red}</style></head><body><form class="product" onsubmit="bad()"><button formaction="/checkout">Buy</button></form></body></html>','https://shop.example/product',assets,[{url:'https://shop.example/theme.css',css:'.product{display:grid;background:url(/product.png)}'}]);
  expect(html).toContain('<div class="product">');expect(html).toContain('url("/api/assets/image")');expect(html.indexOf('display:grid')).toBeLessThan(html.indexOf('color:red'));expect(html).not.toContain('onsubmit');expect(html).not.toContain('formaction');expect(html).not.toContain('<link');
 });
 it('fetches at most 12 CSS files, keeps technical files separate and ignores imports',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'store-preview-css-'));const path=join(dir,'snapshot.html');const saved:any[]=[];
  try{await writeFile(path,'<html><head>'+Array.from({length:14},(_,i)=>`<link rel="stylesheet" href="/theme-${i}.css">`).join('')+'</head><body>Product</body></html>');
   const fetch=vi.spyOn(network,'fetchPublic').mockImplementation(async url=>({url,bytes:Buffer.from('@import "/another.css";.product{display:grid}'),mimeType:'text/css',status:200,headers:{}}));
   const result=await createStorePreview({id:'snapshot',absolutePath:path,source_url:'https://shop.example/product'},[],{saveAsset:async(input:any)=>{const value={...input,id:`asset-${saved.length}`,url:`/api/assets/asset-${saved.length}`,metadata:input.metadata};saved.push(value);return value;}} as any);
   expect(fetch).toHaveBeenCalledTimes(12);expect(result.stylesheet_asset_ids).toHaveLength(12);expect(result.missing_stylesheets).toContain('Część arkuszy poza limitem 12 CSS.');expect(saved.filter(a=>a.metadata.purpose==='store_preview_stylesheet')).toHaveLength(12);expect(saved.at(-1).bytes).not.toContain('@import');
  }finally{vi.restoreAllMocks();await rm(dir,{recursive:true,force:true});}
 });

});
