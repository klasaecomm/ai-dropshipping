import {chromium} from 'playwright-core';
import {access,readFile} from 'node:fs/promises';
import {baza} from './db';
import {fetchPublic,publicAddress} from './network';
import {isIP} from 'node:net';
import type {ToolContext} from './types';
export const STORE_RENDER_VERSION='chromium-v4-media';
const VIEWPORT={width:1440,height:1000};
const MAX_HEIGHT=24000;
const MAX_REQUESTS=300;
const MAX_BYTES=80*1024*1024;
const MAX_MEDIA=150;
// Galleries, GIFs and players that only exist after JavaScript runs. Store furniture
// (header, footer, navigation, other products) is not product media.
export function collectRenderedMedia(){
 const found=new Map<string,{url:string,kind:string}>();
 const add=(raw:string|null|undefined,kind:string)=>{if(!raw||/^(data|blob):/.test(raw))return;try{const url=new URL(raw,location.href);if(!/^https?:$/.test(url.protocol)||/\.svg(\?|$)/i.test(url.pathname))return;url.hash='';if(!found.has(url.toString()))found.set(url.toString(),{url:url.toString(),kind});}catch{}};
 const furniture='header,footer,nav,product-recommendations,[id*="recommend"],[class*="recommend"],[class*="related"],[class*="also-like"],[class*="guess"],[class*="upsell"],[class*="cross-sell"]';
 // Product descriptions often live in open shadow roots of custom elements.
 const roots:ParentNode[]=[document];for(let i=0;i<roots.length&&i<200;i++)for(const element of roots[i].querySelectorAll('*'))if(element.shadowRoot)roots.push(element.shadowRoot);
 const all=(selector:string)=>roots.flatMap(root=>[...root.querySelectorAll(selector)]);
 const outside=(element:Element)=>{let node:Node|null=element;while(node){if(node instanceof Element&&node.closest(furniture))return true;node=node.getRootNode() instanceof ShadowRoot?(node.getRootNode() as ShadowRoot).host:null;}return false;};
 // A picture that links to another product page belongs to that product.
 const current=location.pathname.replace(/\/$/,'');
 const otherProduct=(element:Element)=>{const href=element.closest('a[href]')?.getAttribute('href');if(!href)return false;try{const path=new URL(href,location.href).pathname.replace(/\/$/,'');return /\/products?\//.test(path)&&path!==current;}catch{return false;}};
 // Tak samo jak w archiwum HTML: nie rozcinaj przecinków wewnątrz adresu zdjęcia.
 const largest=(srcset:string|null)=>srcset?srcset.split(/(?<=\s\d+(?:\.\d+)?[wx]),\s*|,\s+/).map(item=>item.trim().split(/\s+/)).filter(item=>item[0]).sort((a,b)=>parseFloat(b[1]||'0')-parseFloat(a[1]||'0'))[0]?.[0]:undefined;
 for(const img of all('img') as HTMLImageElement[]){
  if(outside(img)||otherProduct(img))continue;
  if(img.complete&&img.naturalWidth>0&&(img.naturalWidth<120||img.naturalHeight<120))continue;
  add(largest(img.getAttribute('srcset')??img.getAttribute('data-srcset'))??img.getAttribute('data-zoom-src')??img.getAttribute('data-zoom')??img.getAttribute('data-large')??img.getAttribute('data-full')??(img.currentSrc||img.getAttribute('data-src')||img.src),'image');
 }
 for(const video of all('video') as HTMLVideoElement[]){
  if(outside(video)||otherProduct(video))continue;
  add(video.currentSrc||video.getAttribute('src'),'video');for(const source of video.querySelectorAll('source'))add(source.getAttribute('src'),'video');
 }
 for(const element of all('main *,[role=main] *,.product *').slice(0,6000)){
  if(outside(element)||otherProduct(element))continue;const box=element.getBoundingClientRect();if(box.width<200||box.height<200)continue;
  for(const match of getComputedStyle(element).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g))add(match[1],'image');
 }
 return [...found.values()];
}
let pending=Promise.resolve();
async function serial<T>(work:()=>Promise<T>):Promise<T>{const prior=pending;let release!:()=>void;pending=new Promise<void>(resolve=>{release=resolve;});await prior;try{return await work();}finally{release();}}
export function allowedRenderRequest(raw:string,method='GET'){
 try{const url=new URL(raw);const host=url.hostname.replace(/^\[|\]$/g,'');if(isIP(host)&&!publicAddress(host))return false;return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&(!url.port||['80','443'].includes(url.port))&&['GET','HEAD'].includes(method)&&!/(^|\/)(cart|checkout|checkouts|orders|account|admin|payments|apps\/[^/]*proxy)(\/|\.|$)/i.test(url.pathname)&&!/localhost|\.local$|\.internal$|(^|\.)(google-analytics|googletagmanager|facebook|doubleclick|clarity|hotjar|segment)\./i.test(url.hostname);}catch{return false;}
}
// Przekierowania produktu. Sklep bywa pod www i bez, przenosi produkt pod nowy uchwyt albo do rynku
// (/en-us/, /pl-pl/ — Shopify Markets, toolnest.example) i dopisuje ?variant=. To nadal ten produkt tego sklepu; inny host albo
// strona, która nie jest produktem (kolekcja, hasło, logowanie), już nie.
const shopHost=(url:URL)=>url.hostname.toLowerCase().replace(/^www\./,'');
const LOCALE=/^\/[a-z]{2}(?:[-_][a-z0-9]{2,4})?(?=\/)/i;
const productPath=(url:URL)=>url.pathname.replace(LOCALE,'').replace(/\/+$/,'')||'/';
const isProductPath=(path:string)=>/\/products?\/[^/]+$/i.test(path);
/** Ten sam produkt: ten sam sklep (bez www, dowolny protokół) i ta sama ścieżka bez prefiksu rynku; zapytanie i # bez znaczenia. */
export function sameProductUrl(a:string,b:string){try{const x=new URL(a),y=new URL(b);return shopHost(x)===shopHost(y)&&productPath(x)===productPath(y);}catch{return false;}}
/** null = końcowy adres to nadal produkt z `requested` (ten sam albo strona produktu na tym samym hoście); inaczej powód. */
export function productRedirectProblem(requested:string,final:string):string|null{
 let from:URL,to:URL;try{from=new URL(requested);to=new URL(final);}catch{return `nieprawidłowy adres ${final}`;}
 if(!allowedRenderRequest(final))return `niedozwolony adres ${to.hostname}${to.pathname}`;
 if(shopHost(from)!==shopHost(to))return `inny sklep ${to.hostname}`;
 return productPath(from)===productPath(to)||isProductPath(productPath(to))?null:`${to.pathname} nie jest stroną produktu`;
}
export function collectStoreRenderDiagnostics(){
 const visible=(element:Element|null)=>{if(!element)return false;const style=getComputedStyle(element),rect=element.getBoundingClientRect();return rect.width>0&&rect.height>0&&style.display!=='none'&&style.visibility!=='hidden'&&Number(style.opacity||'1')>0;};
 const loaded=(img:HTMLImageElement)=>img.complete&&img.naturalWidth>40&&img.naturalHeight>40;
 // Sklep może mieć kilka <main> (pierwszy to pusty panel koszyka bez zdjęć) — produkt jest
 // w tym kontenerze, który ma najwięcej załadowanych zdjęć poza szufladami, koszykiem i oknami.
 const drawer='aside,[class*="drawer"],[class*="cart"],[aria-modal="true"],[role="dialog"]';
 const own=(root:Element)=>[...root.querySelectorAll('img')].filter(img=>loaded(img as HTMLImageElement)&&!img.closest(drawer)).length;
 const roots=[...document.querySelectorAll('main,[role=main],.product')].filter(root=>!root.closest(drawer)||own(root)>0);
 const main=roots.sort((a,b)=>own(b)-own(a))[0]??document.body;
 const h1=document.querySelector('h1');
 // Product names may be H2s or theme-specific titles; an empty SEO H1 does not
 // make the visible product page invalid. Site furniture is not product content.
 const candidates=[...main.querySelectorAll('h1,[itemprop="name"],.product-title,.product__title,[data-product-title]'),...main.querySelectorAll('h2,h3')];
 const heading=candidates.find(element=>visible(element)&&!!element.textContent?.trim()&&!element.closest('header,footer,nav,product-recommendations,[class*="recommend"],[class*="related"]')&&!/^(?:description|details|reviews|customer reviews|you may also like|related products|recommended products)$/i.test(element.textContent.trim()));
 const images=[...document.querySelectorAll('img')],inMain=[...main.querySelectorAll('img')],outside=inMain.filter(img=>!img.closest(drawer)),productImages=outside.length?outside:inMain;
 return {title:document.title,h1:h1?.textContent??'',h1_visible:visible(h1),product_heading:heading?.textContent?.trim()??'',product_heading_visible:!!heading,loaded_product_images:productImages.filter(loaded).length,loaded_images:images.filter(loaded).length,image_failures:images.filter(img=>!img.complete||img.naturalWidth===0).length,font_status:document.fonts.status};
}
export function assertStoreRenderContent(content:{title:string,h1:string,h1_visible:boolean,product_heading?:string,product_heading_visible?:boolean,loaded_product_images:number}){
 const heading=content.product_heading??content.h1,visible=content.product_heading_visible??content.h1_visible;
 if(!visible||!heading.trim()||content.loaded_product_images<1||/just a moment|access denied|attention required|verify.*(?:human|identity)|captcha/i.test(content.title+' '+heading))throw new Error('Strona nie udostępniła widocznego produktu i załadowanych zdjęć; nie zapisano pustego podglądu lub ekranu blokady.');
}
export function assertStoreRenderPng(bytes:Buffer,width:number,height:number){
 if(bytes.length<24||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)throw new Error('Wymiary PNG nie odpowiadają pełnemu renderowi strony; nie zapisano uciętego podglądu.');
}
async function executablePath(){const paths=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/chromium',chromium.executablePath(),'/Applications/Chromium.app/Contents/MacOS/Chromium'].filter(Boolean) as string[];for(const path of paths){try{await access(path);return path;}catch{}}throw new Error('Chromium nie jest zainstalowany; nie przygotowano renderu sklepu.');}
/** Cierpliwy render (druga próba po „nie udostępniła widocznego produktu”): dłuższe czekanie na sieć, leniwe
 * zdjęcia i drugi przejazd przewijania. Wybór kontenera produktu i kontrola treści zostają te same. */
export type RenderOptions={patient?:boolean};
const WAITS={normal:{deadline:75000,watchdog:90000,idle:12000,fonts:3000,scroll:100,images:3500,settle:300,passes:1},patient:{deadline:150000,watchdog:180000,idle:30000,fonts:6000,scroll:400,images:12000,settle:2000,passes:2}};
async function renderPage(url:string,opts:RenderOptions={}){
 const wait=opts.patient?WAITS.patient:WAITS.normal;
 if(!allowedRenderRequest(url))throw new Error('Nieprawidłowy publiczny adres produktu.');
 const browser=await chromium.launch({executablePath:await executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-extensions','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],timeout:20000});
 let loadExpired=false,captureExpired=false,captureWatchdog:ReturnType<typeof setTimeout>|undefined;
 const watchdog=setTimeout(()=>{loadExpired=true;void browser.close();},wait.watchdog);watchdog.unref();
 const context=await browser.newContext({viewport:VIEWPORT,deviceScaleFactor:1,serviceWorkers:'block',acceptDownloads:false,locale:'en-US',reducedMotion:'reduce'});
 let requests=0,totalBytes=0,blocked=0,blockedNavigation:string|null=null,servedDocument:string|null=null;const deadline=Date.now()+wait.deadline;const playerMedia=new Set<string>();
 try{
  await context.routeWebSocket(/.*/,ws=>ws.close());
  await context.route('**/*',async route=>{
   const request=route.request();if(request.resourceType?.()==='media'&&allowedRenderRequest(request.url()))playerMedia.add(request.url());
   // Nawigacja głównej ramki (dokument strony). Mock w testach nie ma tych metod — wtedy zwykłe żądanie.
   let nav=false;try{nav=!!request.isNavigationRequest?.()&&!request.frame?.()?.parentFrame?.();}catch{}
   if(!allowedRenderRequest(request.url(),request.method())||Date.now()>deadline||requests++>=MAX_REQUESTS||totalBytes>=MAX_BYTES){
    blocked++;
    // Zablokowana nawigacja (aplikacja geolokalizacji wysyła POST /localization) — 204 zostawia
    // załadowaną stronę produktu; abort kończył się chrome-error i „przekierowała poza dozwolony produkt”.
    if(nav){blockedNavigation=request.url();await route.fulfill({status:204,body:''}).catch(()=>{});return;}
    await route.abort().catch(()=>{});return;
   }
   try{const response=await fetchPublic(request.url(),{timeoutMs:12000,maxBytes:Math.min(8*1024*1024,MAX_BYTES-totalBytes),urlGuard:allowedRenderRequest});
    // fetchPublic sam przechodzi przekierowania serwera, a przeglądarka widzi stary adres (Chromium nie podąża za 3xx z
    // route.fulfill) — adres faktycznie podanego dokumentu zapisujemy do kontroli produktu.
    if(nav)servedDocument=response.url;
    if(!allowedRenderRequest(response.url)){blocked++;await route.abort();return;}totalBytes+=response.bytes.length;if(totalBytes>MAX_BYTES){blocked++;await route.abort();return;}
    await route.fulfill({status:response.status,body:request.method()==='HEAD'?Buffer.alloc(0):response.bytes,headers:{'content-type':response.mimeType,'cache-control':'no-store',...Object.fromEntries(['access-control-allow-origin','access-control-allow-headers','access-control-allow-methods','access-control-expose-headers','cross-origin-resource-policy','cross-origin-opener-policy'].flatMap(name=>{const value=response.headers[name];return typeof value==='string'?[[name,value]]:[];}))}});
   }catch{blocked++;await route.abort().catch(()=>{});}
  });
  const page=await context.newPage();page.on('popup',popup=>{void popup.close();});page.on('download',download=>{void download.cancel();});
  // Pierwsze wejście przekierowane na niedozwolony adres (np. /account/login) to nie chwilowy brak odpowiedzi.
  const redirectedAway=()=>new Error(`Strona przekierowała poza dozwolony produkt: niedozwolony adres ${blockedNavigation}.`);
  const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:40000}).catch(error=>{if(blockedNavigation)throw redirectedAway();throw error;});
  if(!response&&blockedNavigation)throw redirectedAway();
  if(!response?.ok())throw new Error(`Sklep nie załadował strony produktu (${response?.status()??'brak odpowiedzi'}).`);
  await page.waitForLoadState('networkidle',{timeout:wait.idle}).catch(()=>{});
  await page.evaluate(async(ms)=>{await Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,ms))]);},wait.fonts);
  let height=await page.evaluate(()=>Math.max(document.body.scrollHeight,document.documentElement.scrollHeight));
  for(let pass=0;pass<wait.passes;pass++)for(let y=0;y<Math.min(height,MAX_HEIGHT)&&Date.now()<deadline;y+=800){await page.evaluate(value=>window.scrollTo({top:value,left:0,behavior:'instant'}),y);await page.waitForTimeout(wait.scroll);height=await page.evaluate(()=>Math.max(document.body.scrollHeight,document.documentElement.scrollHeight));}
  if(opts.patient)await page.waitForLoadState('networkidle',{timeout:wait.idle}).catch(()=>{});
  await page.evaluate(async(ms)=>{await Promise.race([Promise.all([...document.images].map(img=>img.complete?Promise.resolve():new Promise<void>(resolve=>{img.addEventListener('load',()=>resolve(),{once:true});img.addEventListener('error',()=>resolve(),{once:true});}))),new Promise(resolve=>setTimeout(resolve,ms))]);window.scrollTo({top:0,left:0,behavior:'instant'});},wait.images);
  await page.waitForTimeout(wait.settle);
  const finalUrl=page.url();
  // Nawigacja skryptu, której nie udało się pobrać (chrome-error) — strona nie wczytała się, to nie przekierowanie.
  if(!/^https?:/i.test(finalUrl))throw new Error(`Sklep przerwał ładowanie strony produktu (net::ERR, ${finalUrl.slice(0,60)}).`);
  const problem=productRedirectProblem(url,finalUrl)??(servedDocument?productRedirectProblem(url,servedDocument):null);if(problem)throw new Error(`Strona przekierowała poza dozwolony produkt: ${problem}.`);
  const diagnostics=await page.evaluate(collectStoreRenderDiagnostics);assertStoreRenderContent(diagnostics);
  const collected=await page.evaluate(collectRenderedMedia);const rendered=Array.isArray(collected)?collected:[];const media_urls=[...rendered,...[...playerMedia].filter(url=>!rendered.some(item=>item.url===url)).map(url=>({url,kind:'video'}))].slice(0,MAX_MEDIA);
  height=await page.evaluate(()=>Math.max(document.body.scrollHeight,document.documentElement.scrollHeight));const screenshotHeight=Math.min(height,MAX_HEIGHT);
  // Ładowanie nie zużywa czasu przeznaczonego na zapis PNG: przy długim ładowaniu watchdog zamykał CDP w trakcie captureScreenshot.
  // Produkt i obrazy są już sprawdzone; zatrzymaj dalsze ładowanie oraz animacje, zanim Chromium złoży pełną stronę.
  clearTimeout(watchdog);captureWatchdog=setTimeout(()=>{captureExpired=true;void browser.close();},60000);captureWatchdog.unref();
  await page.evaluate(()=>{window.stop();for(const animation of document.getAnimations()){try{animation.finish();}catch{animation.pause();}}});
  const captureStarted=Date.now();
  const cdp=await context.newCDPSession(page);const capture=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,fromSurface:true,clip:{x:0,y:0,width:VIEWPORT.width,height:screenshotHeight,scale:1}});const bytes=Buffer.from(capture.data,'base64');await cdp.detach();assertStoreRenderPng(bytes,VIEWPORT.width,screenshotHeight);
  return {bytes,metadata:{purpose:'store_render_preview',render_version:STORE_RENDER_VERSION,viewport:VIEWPORT,rendered_at:new Date().toISOString(),source_url:url,final_url:finalUrl,page_height:height,screenshot_height:screenshotHeight,capture_ms:Date.now()-captureStarted,truncated:height>MAX_HEIGHT,...diagnostics,requests,blocked_requests:blocked,downloaded_bytes:totalBytes,media_urls,rights:'internal_analysis_only'}};
 }catch(error){
  if(captureExpired)throw new Error('Przekroczono 60 s przy zapisywaniu obrazu strony konkurencji; nie zapisano niekompletnego podglądu.');
  if(loadExpired)throw new Error('Przekroczono czas ładowania strony konkurencji przed zapisem podglądu.');
  throw error;
 }finally{clearTimeout(watchdog);clearTimeout(captureWatchdog);await context.close().catch(()=>{});await browser.close().catch(()=>{});}
}
// Both cache lookup and rendering share one lock, so simultaneous jobs cannot
// launch two browsers or create another render while the first one is saving.
export async function createStoreRender(url:string,ctx:ToolContext,snapshotAssetId?:string,opts:RenderOptions={}){
 return serial(async()=>{
  const {rows}=await baza().query("SELECT id FROM app_assets WHERE product_id=$1 AND kind='source' AND metadata->>'purpose'='store_render_preview' AND metadata->>'render_version'=$2 AND metadata->>'source_url'=$3 AND ($4::text IS NULL OR metadata->>'snapshot_asset_id'=$4) ORDER BY created_at DESC LIMIT 1",[ctx.productId,STORE_RENDER_VERSION,url,snapshotAssetId??null]);
  if(rows[0]){try{const cached=await ctx.getAsset(rows[0].id);assertStoreRenderPng(await readFile(cached.absolutePath),VIEWPORT.width,Number(cached.metadata.screenshot_height));return {rendered_preview_asset_id:cached.id,rendered_preview_url:cached.url,render_metadata:cached.metadata,cached:true};}catch{}}
  const rendered=await renderPage(url,opts);const asset=await ctx.saveAsset({bytes:rendered.bytes,name:'source-store-render.png',mimeType:'image/png',kind:'source',sourceUrl:url,metadata:{...rendered.metadata,snapshot_asset_id:snapshotAssetId??null,...(opts.patient?{patient_render:true}:{})}});
  return {rendered_preview_asset_id:asset.id,rendered_preview_url:asset.url,render_metadata:asset.metadata,cached:false};
 });
}
// Explicit product-render diagnostic: same isolated renderer, no application jobs.
export function renderStorePage(url:string){return serial(()=>renderPage(url));}
