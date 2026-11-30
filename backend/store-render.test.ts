import {afterEach,describe,it,expect,vi} from 'vitest';
import {chromium} from 'playwright-core';
import * as network from './network';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {allowedRenderRequest,renderStorePage,assertStoreRenderContent,assertStoreRenderPng,productRedirectProblem,sameProductUrl} from './store-render';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllEnvs();});
function slowRenderer(loadMs:number,captureMs:number){
 vi.useFakeTimers();vi.stubEnv('CHROMIUM_EXECUTABLE_PATH',process.execPath);let closed=false;
 const page={on:vi.fn(),url:()=> 'https://shop.example/products/product',waitForLoadState:async()=>{},waitForTimeout:async()=>{},
  evaluate:async(fn:any)=>String(fn).includes('naturalWidth')?{title:'Product',h1:'Product',h1_visible:true,loaded_product_images:1}:String(fn).includes('scrollHeight')?3000:undefined,
  goto:async()=>{await vi.advanceTimersByTimeAsync(loadMs);if(closed)throw Error('Target closed');return {ok:()=>true};}};
 const context={routeWebSocket:async()=>{},route:async()=>{},newPage:async()=>page,close:async()=>{},newCDPSession:async()=>({
  send:async(_name:string,options:any)=>{await vi.advanceTimersByTimeAsync(captureMs);if(closed)throw Error('Target page, context or browser has been closed');const fake=Buffer.from(png);fake.writeUInt32BE(options.clip.width,16);fake.writeUInt32BE(options.clip.height,20);return {data:fake.toString('base64')};},detach:async()=>{}})};
 vi.spyOn(chromium,'launch').mockResolvedValue({newContext:async()=>context,close:async()=>{closed=true;}} as any);
}
it('gives PNG capture its own window after a slow load instead of closing Chromium mid-capture',async()=>{
 slowRenderer(88000,10000);
 const result=await renderStorePage('https://shop.example/products/product');
 expect(result.metadata.capture_ms).toBe(10000);expect(result.metadata.screenshot_height).toBe(3000);
});
it('bounds capture separately and reports its timeout instead of an unexplained closed CDP target',async()=>{
 slowRenderer(1000,60001);
 await expect(renderStorePage('https://shop.example/products/product')).rejects.toThrow('Przekroczono 60 s przy zapisywaniu');
});
it('keeps the loading watchdog and never accepts an unfinished page',async()=>{
 slowRenderer(90001,1000);
 await expect(renderStorePage('https://shop.example/products/product')).rejects.toThrow('czas ładowania strony');
});
describe('isolated source-store rendering',()=>{
 it('blocks transaction methods, internal literals, trackers and checkout URLs',()=>{
  for(const url of ['http://localhost/','http://127.0.0.1/','http://[::1]/','http://169.254.169.254/latest/meta-data/','https://shop.example/cart.js','https://shop.example/checkout','https://google-analytics.com/g/collect'])expect(allowedRenderRequest(url)).toBe(false);
  expect(allowedRenderRequest('https://shop.example/products/product')).toBe(true);expect(allowedRenderRequest('https://cdn.shopify.com/style.css')).toBe(true);expect(allowedRenderRequest('https://shop.example/api','POST')).toBe(false);
 });
 it('rejects a viewport-only or malformed PNG before saving a full-page render',()=>{
  expect(()=>assertStoreRenderPng(png,1,1)).not.toThrow();expect(()=>assertStoreRenderPng(png,1440,6303)).toThrow('uciętego');expect(()=>assertStoreRenderPng(Buffer.from('bad'),1,1)).toThrow();
 });
 it('rejects blank, challenged or image-less product renders',()=>{
  const good={title:'Product',h1:'Product',h1_visible:true,loaded_product_images:1};expect(()=>assertStoreRenderContent(good)).not.toThrow();
  for(const bad of [{...good,h1_visible:false},{...good,loaded_product_images:0},{...good,title:'Just a moment...'}])expect(()=>assertStoreRenderContent(bad)).toThrow('nie zapisano');
 });
 it('renders serially, captures the page height and preserves CDN CORS while blocking writes',async()=>{
  vi.stubEnv('CHROMIUM_EXECUTABLE_PATH',process.execPath);
  let active=0,maxActive=0;const fulfilled:any[]=[];const screenshots:any[]=[];const blocked:any[]=[];
  vi.spyOn(network,'fetchPublic').mockImplementation(async url=>({url,bytes:Buffer.from('<html><body>Product</body></html>'),mimeType:'text/html',status:200,headers:{'access-control-allow-origin':'*','set-cookie':['tracking=bad']}}));
  vi.spyOn(chromium,'launch').mockImplementation(async()=>{active++;maxActive=Math.max(maxActive,active);let routeHandler:any;const page={on:vi.fn(),url:()=> 'https://shop.example/products/product',waitForLoadState:async()=>{},waitForTimeout:async()=>{},evaluate:async(fn:any)=>String(fn).includes('naturalWidth')?{title:'Product',h1:'Product',h1_visible:true,loaded_product_images:1}:String(fn).includes('scrollHeight')?3000:undefined,screenshot:async(options:any)=>{screenshots.push(options);return png;},goto:async()=>{
   for(const [url,method] of [['https://cdn.shopify.com/theme.css','GET'],['https://shop.example/cart/add.js','POST']])await routeHandler({request:()=>({url:()=>url,method:()=>method}),fulfill:async(response:any)=>fulfilled.push(response),abort:async()=>blocked.push(url)});return {ok:()=>true};}};
   const context={routeWebSocket:async()=>{},route:async(_pattern:any,handler:any)=>{routeHandler=handler;},newPage:async()=>page,newCDPSession:async()=>({send:async(_name:any,options:any)=>{screenshots.push(options);const fake=Buffer.from(png);fake.writeUInt32BE(options.clip.width,16);fake.writeUInt32BE(options.clip.height,20);return {data:fake.toString('base64')};},detach:async()=>{}}),close:async()=>{}};
   return {newContext:async(options:any)=>{expect(options.serviceWorkers).toBe('block');expect(options.acceptDownloads).toBe(false);return context;},close:async()=>{active--;}} as any;
  });
  const renders=await Promise.all([renderStorePage('https://shop.example/products/product'),renderStorePage('https://shop.example/products/product')]);
  expect(maxActive).toBe(1);expect(active).toBe(0);expect(screenshots).toHaveLength(2);expect(screenshots[0].clip.height).toBe(3000);expect(renders[0].metadata.truncated).toBe(false);expect(fulfilled[0].headers['access-control-allow-origin']).toBe('*');expect(fulfilled[0].headers['set-cookie']).toBeUndefined();expect(blocked).toHaveLength(2);expect(network.fetchPublic).toHaveBeenCalledTimes(2);
 });
});
// Przekierowania produktu (toolnest.example „przekierowała poza dozwolony produkt”, petcomb.example → combly.example).
describe('product redirects',()=>{
 it('allows the same product or a product page of the same shop and blocks other sites and non-product pages',()=>{
  const from='https://toolnest.example/products/drill-bit-set';
  for(const to of [from+'?variant=40000000000001','https://www.toolnest.example/products/drill-bit-set/','https://toolnest.example/en-us/products/drill-bit-set',
   'https://toolnest.example/pl-pl/products/zestaw-5-czesciowych-wiertel-poglebiajacych','https://toolnest.example/products/countersink-set-v2','https://toolnest.example/collections/tools/products/countersink-set-v2'])expect(productRedirectProblem(from,to)).toBeNull();
  expect(productRedirectProblem('https://brand.example/',`https://brand.example/?variant=1`)).toBeNull();
  expect(productRedirectProblem(from,'https://toolnest-de.example/products/drill-bit-set')).toContain('inny sklep');
  expect(productRedirectProblem(from,'https://toolnest.example/collections/all')).toContain('nie jest stroną produktu');
  expect(productRedirectProblem(from,'https://toolnest.example/password')).toContain('nie jest stroną produktu');
  expect(productRedirectProblem(from,'https://toolnest.example/account/login')).toContain('niedozwolony adres');
  expect(productRedirectProblem(from,'chrome-error://chromewebdata/')).toContain('niedozwolony adres');
  expect(sameProductUrl('https://petcomb.example/products/comb?utm_source=fb','https://www.petcomb.example/products/comb/')).toBe(true);
  expect(sameProductUrl('https://petcomb.example/products/comb','https://combly.example/products/comb')).toBe(false);
 });
 // Prawdziwy Chromium z siecią z atrapy fetchPublic (bez internetu); pomijany, gdy przeglądarki nie ma.
 const browser=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/chromium',(()=>{try{return chromium.executablePath();}catch{return '';}})()].find(path=>path&&existsSync(path));
 const product=(script='')=>`<html><head><title>Drill</title></head><body><main><h1>Countersink drill set</h1><img src="/img.png" width="200" height="200"></main><script>${script}</script></body></html>`;
 const site=(pages:Record<string,{html?:string;redirect?:string}>)=>{
  const dir=mkdtempSync(join(tmpdir(),'render-'));const file=join(dir,'img.png');
  execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=red:s=64x64','-frames:v','1',file]);const img=readFileSync(file);rmSync(dir,{recursive:true,force:true});
  // Jak fetchPublic: przekierowanie serwera przechodzi sam i zwraca adres końcowy.
  return vi.spyOn(network,'fetchPublic').mockImplementation(async url=>{
   if(url.endsWith('/img.png'))return {url,bytes:img,mimeType:'image/png',status:200,headers:{}};
   const page=pages[url];if(!page)return {url,bytes:Buffer.from('not found'),mimeType:'text/plain',status:404,headers:{}};
   const final=page.redirect??url;return {url:final,bytes:Buffer.from(pages[final]?.html??''),mimeType:'text/html',status:200,headers:{}};
  });
 };
 const url='https://shop.example/products/drill';
 it.skipIf(!browser)('stays on the product when a geolocation app posts the market switch form (toolnest.example)',async()=>{
  site({[url]:{html:product("addEventListener('load',()=>{const f=document.createElement('form');f.method='post';f.action='/localization';document.body.append(f);f.submit();});")}});
  const rendered=await renderStorePage(url);expect(rendered.metadata.final_url).toBe(url);expect(rendered.metadata.loaded_product_images).toBeGreaterThan(0);
 },60000);
 it.skipIf(!browser)('follows a script redirect to the localized product page of the same shop',async()=>{
  const localized='https://shop.example/pl-pl/products/wiertla';
  site({[url]:{html:product(`addEventListener('load',()=>setTimeout(()=>location.replace('/pl-pl/products/wiertla'),50));`)},[localized]:{html:product()}});
  expect((await renderStorePage(url)).metadata.final_url).toBe(localized);
 },60000);
 it.skipIf(!browser)('still blocks a redirect to another site or to a non-product page',async()=>{
  site({[url]:{html:product(`addEventListener('load',()=>setTimeout(()=>location.replace('https://other.example/products/drill'),50));`)},'https://other.example/products/drill':{html:product()}});
  await expect(renderStorePage(url)).rejects.toThrow('przekierowała poza dozwolony produkt: inny sklep other.example');
  vi.restoreAllMocks();
  // Przekierowanie serwera (produkt usunięty → kolekcja): przeglądarka widzi stary adres, kontrola sprawdza podany dokument.
  site({[url]:{redirect:'https://shop.example/collections/all'},'https://shop.example/collections/all':{html:product()}});
  await expect(renderStorePage(url)).rejects.toThrow('/collections/all nie jest stroną produktu');
 },120000);
});
