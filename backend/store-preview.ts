import {load} from 'cheerio';
import {readFile} from 'node:fs/promises';
import {fetchPublic} from './network';
import type {ToolContext} from './types';

export const STORE_PREVIEW_VERSION='styles-v2';
const MAX_STYLESHEETS=12;
const MAX_CSS_BYTES=512*1024;
const MAX_TOTAL_CSS_BYTES=3*1024*1024;
function absoluteUrl(raw:string,base:string){try{const u=new URL(raw,base);return ['http:','https:'].includes(u.protocol)?u.toString():null;}catch{return null;}}
function assetUrls(assets:any[]){return new Map<string,string>(assets.filter(a=>!a.mime_type||/^(image|video)\//.test(a.mime_type)).flatMap(a=>[a.source_url,...(a.metadata?.source_urls??[])].filter(Boolean).map(url=>[url,a.url??`/api/assets/${a.id}`])));}
export function sanitizePreviewCss(css:string,base:string,assets:any[]){
 const local=assetUrls(assets);const localUrls=new Set(local.values());
 // Decode CSS escapes before finding URLs; escaped identifiers cannot bypass the
 // remote-resource policy. All unarchived URLs (including fonts) are disabled.
 return css.replace(/\\([0-9a-f]{1,6})\s?/gi,(_m,n)=>String.fromCodePoint(Math.min(parseInt(n,16)||0xfffd,0x10ffff))).replace(/\\([^\r\n])/g,'$1')
  .replace(/\/\*[\s\S]*?\*\//g,'').replace(/@import\b[^;]*(?:;|$)/gi,'')
  .replace(/(?:expression\s*\([^;]*|(?:-moz-binding|behavior)\s*:[^;}]*)/gi,'')
  .replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi,(_m,_quote,raw)=>{const url=absoluteUrl(raw.trim(),base);const mapped=localUrls.has(raw.trim())?raw.trim():url&&local.get(url);return mapped?`url("${mapped}")`:'none';})
  .replace(/</g,'\\3c ').replace(/>/g,'\\3e ');
}
export function storePreviewHtml(html:string,base:string,assets:any[],stylesheets:{css:string,url:string,media?:string,source_url?:string}[]=[]){
 const $=load(html);
 const sheets=new Map(stylesheets.map(sheet=>[sheet.source_url??sheet.url,sheet]));$('link[rel~="stylesheet"][href]').each((_,el)=>{const sheet=sheets.get(absoluteUrl($(el).attr('href')!,base)??'');if(!sheet)return;const style=$('<style></style>').text(sanitizePreviewCss(sheet.css,sheet.url,assets));if(sheet.media)style.attr('media',sheet.media);$(el).replaceWith(style);});
 $('script,iframe,object,embed,base,link,meta[http-equiv],noscript').remove();
 // Preserve form layout, while removing its submission behavior.
 $('form').each((_,el)=>{(el as any).name='div';});
 const media=assetUrls(assets);
 $('*').each((_,el)=>{const node=$(el);for(const attr of Object.keys((el as any).attribs??{})){if(/^on/i.test(attr)||['srcdoc','integrity','nonce','action','formaction'].includes(attr))node.removeAttr(attr);}
  for(const attr of ['src','poster','href']){const raw=node.attr(attr);if(!raw)continue;const absolute=absoluteUrl(raw,base);if(!absolute)node.removeAttr(attr);else node.attr(attr,media.get(absolute)??absolute);}
  node.removeAttr('srcset');node.removeAttr('data-srcset');
  if(node.attr('style'))node.attr('style',sanitizePreviewCss(node.attr('style')!,base,assets));
 });
 $('style').each((_,el)=>{$(el).text(sanitizePreviewCss($(el).html()??'',base,assets));});
 $('head').prepend(`<meta name="store-preview-version" content="${STORE_PREVIEW_VERSION}"><meta name="viewport" content="width=device-width, initial-scale=1">`);
 return '<!doctype html>'+$.html();
}
export async function createStorePreview(snapshot:any,assets:any[],ctx:ToolContext){
 const html=await readFile(snapshot.absolutePath,'utf8');const base=snapshot.source_url??snapshot.metadata?.source_urls?.[0];if(!base)throw new Error('Snapshot sklepu nie ma adresu źródłowego.');
 const $=load(html);const candidates=new Map<string,string>();$('link[rel~="stylesheet"][href]').each((_,el)=>{const url=absoluteUrl($(el).attr('href')!,base);if(url&&!candidates.has(url))candidates.set(url,$(el).attr('media')??'');});
 const stylesheets:{css:string,url:string,media:string,source_url:string}[]=[];const technicalAssetIds:string[]=[];const missing:string[]=[];let total=0;
 for(const [url,media] of [...candidates].slice(0,MAX_STYLESHEETS)){
  if(total>=MAX_TOTAL_CSS_BYTES){missing.push('Osiągnięto limit arkuszy stylów podglądu.');break;}
  try{
   const cached=assets.find(a=>a.metadata?.purpose==='store_preview_stylesheet'&&[a.source_url,...(a.metadata?.source_urls??[])].includes(url));
   let css:string;let cssUrl=url;let asset=cached;
   if(cached){const file=await ctx.getAsset(cached.id);css=await readFile(file.absolutePath,'utf8');}
   else{const response=await fetchPublic(url,{maxBytes:Math.min(MAX_CSS_BYTES,MAX_TOTAL_CSS_BYTES-total),timeoutMs:10000});if(response.status<200||response.status>=300||response.mimeType!=='text/css')throw new Error('Adres nie zwrócił CSS.');css=response.bytes.toString('utf8');cssUrl=response.url;asset=await ctx.saveAsset({bytes:css,name:'source-store-stylesheet.css',mimeType:'text/css',kind:'source',sourceUrl:url,metadata:{purpose:'store_preview_stylesheet',snapshot_asset_id:snapshot.id,stylesheet_base_url:cssUrl,rights:'internal_analysis_only'}});}
   total+=Buffer.byteLength(css);if(total>MAX_TOTAL_CSS_BYTES||Buffer.byteLength(css)>MAX_CSS_BYTES){missing.push('Arkusz poza limitem rozmiaru CSS.');continue;}
   stylesheets.push({css,url:asset.metadata?.stylesheet_base_url??cssUrl,source_url:url,media});technicalAssetIds.push(asset.id);
  }catch(error){missing.push(`${url}: ${error instanceof Error?error.message:String(error)}`);}
 }
 if(candidates.size>MAX_STYLESHEETS)missing.push('Część arkuszy poza limitem 12 CSS.');
 const preview=await ctx.saveAsset({bytes:storePreviewHtml(html,base,assets,stylesheets),name:'source-store-preview.html',mimeType:'text/html',kind:'source',sourceUrl:base,metadata:{purpose:'store_preview',snapshot_asset_id:snapshot.id,preview_version:STORE_PREVIEW_VERSION,stylesheet_asset_ids:technicalAssetIds,rights:'internal_analysis_only'}});
 return {preview_asset_id:preview.id,preview_url:preview.url,stylesheet_asset_ids:technicalAssetIds,missing_stylesheets:missing};
}
