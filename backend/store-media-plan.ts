import {load} from 'cheerio';

export const MEDIA_PLAN_VERSION='product-media-v1';
const excluded = /(?:preview_images|\.thumbnail\.|favicon|(?:^|[/_-])(?:logo|icon|icons|avatar|payment|social)(?:[./_-]|$)|facebook.*icon|instagram.*icon)/i;
const furniture='header,footer,nav,product-recommendations,[id*="recommendation"],[class*="recommendation"],[class*="related-product"],[class*="review"],[id*="review"],[class*="testimonial"],[class*="loox"],[class*="jdgm"],[class*="yotpo"],[class*="upsell"],[class*="cross-sell"]';

// Strip only known Shopify image transforms. Other hosts may use a query to
// select a genuinely different product image, so retain their query strings.
export function storeMediaIdentity(raw:unknown) {
 if(typeof raw!=='string')return null;
 try{
  const url=new URL(raw);url.hash='';
  if(/\/cdn\/shop\/(?:files|videos)\//.test(url.pathname)||/(^|\.)shopify\.com$/.test(url.hostname)){
   for(const key of ['width','height','crop','format'])url.searchParams.delete(key);
   url.pathname=url.pathname.replace(/_\d+x\d*(?=\.[^.]+$)/,'');
  }
  url.searchParams.sort();return url.toString();
 }catch{return null;}
}

function productMediaUrls(html:string,base:string){
 const $=load(html);$(furniture).remove();const root=$('main').length?$('main'):$('body');const urls=new Set<string>();
 const add=(raw:string|undefined)=>{if(!raw)return;try{const url=new URL(raw,base).toString();const key=storeMediaIdentity(url);if(key&&!excluded.test(url))urls.add(key);}catch{}};
 root.find('img,video,video source,picture source').each((_,node)=>{
  const element=$(node);
  for(const attr of ['src','data-src','data-original','data-lazy-src'])add(element.attr(attr));
  for(const attr of ['srcset','data-srcset'])for(const item of (element.attr(attr)??'').split(/(?<=\s\d+(?:\.\d+)?[wx]),\s*|,\s+/))add(item.trim().split(/\s+/)[0]);
 });
 root.find('[style]').each((_,node)=>{for(const match of ($(node).attr('style')??'').matchAll(/url\(['"]?([^'")]+)['"]?\)/g))add(match[1]);});
 $('meta[property="og:image"],meta[property="og:video"]').each((_,node)=>add($(node).attr('content')));
 return urls;
}

export function storeMediaPlan(store:any,assets:any[],html?:string){
 const entries=Array.isArray(store?.assets)?store.assets:[];
 const selected=html===undefined?null:productMediaUrls(html,store.url??store.store_url??store.source_url);
 const groups=new Map<string,{entry:any,score:number,aliases:Set<string>}>();
 for(const entry of entries){
  const id=entry.asset_id??entry.source_asset_id??entry.id;
  const asset=assets.find(a=>a.id===id)??entry;const metadata=asset.metadata??{};
  const mime=asset.mime_type??entry.mime_type??'';
  if(!id||!(/^(image|video)\//.test(mime)||!mime)||metadata.primary===false||['thumbnail','frame','intermediate'].includes(metadata.role)||metadata.purpose==='store_render_preview')continue;
  const sourceUrls=[asset.source_url,...(metadata.source_urls??[])].filter((url):url is string=>typeof url==='string');
  if(sourceUrls.length&&sourceUrls.every(url=>excluded.test(url)))continue;
  const identities=sourceUrls.map(storeMediaIdentity).filter((key):key is string=>!!key);
  if(selected&&!identities.some(key=>selected.has(key)))continue;
  const identity=identities[0]??String(id);const score=Math.max(0,...sourceUrls.map(url=>{try{return Number(new URL(url).searchParams.get('width'))||0;}catch{return 0;}}));
  const prior=groups.get(identity);const aliases=prior?.aliases??new Set<string>();aliases.add(id);
  for(const alias of entry.source_asset_ids??[])aliases.add(alias);
  if(!prior||score>prior.score)groups.set(identity,{entry:{...entry,asset_id:id,source_asset_id:id,mime_type:mime,name:asset.name??entry.name},score,aliases});
 }
 return [...groups.values()].map(({entry,aliases})=>({...entry,source_asset_ids:[...aliases]}));
}
