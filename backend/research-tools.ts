import * as cheerio from 'cheerio';
import {competitorIdentity} from '../shared/competitor';
import { resolve4, resolve6 } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { fetchPublic } from './network';
import { podgladDoPorownania, zdjecieDoWyszukiwania, zrzutBezPaskow } from './image-provider';
import { pytanie } from './fleet';
import {NO_DELIVERY} from '../shared/offer-availability';
import {importFeeRule} from '../shared/import-fees';
import {interpretListingMatch,interpretTriage,listingImages,listingMatchPrompt,LISTING_MATCH_SCHEMA,QUERY_IMAGES_MAX,shipFromOf,TRIAGE_SCHEMA,triagePrompt,type ListingImage} from './supplier-match';
import {SCOUT_REFERENCES,supplierReferenceIds} from './supplier-scout';
import { downloadHls, isHls } from './hls';
import { baza } from './db';
import { unpackMcp } from './search/policy';
import { KnownToolError, type ToolContext, type ToolDefinition } from './types';

import {createStorePreview} from './store-preview';
import {createStoreRender,productRedirectProblem,sameProductUrl} from './store-render';
export {storePreviewHtml} from './store-preview';
const str={type:'string'};
const schema=(properties:Record<string,any>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
export const researchToolDefinitions:ToolDefinition[]=[
 {name:'get_ad',description:'Pełny rekord wcześniej znalezionej reklamy (tekst, multimedia, parametry, transkrypcje). Bez nowego wyszukiwania.',parameters:schema({ad_id:{type:'integer'}},['ad_id'])},
 {name:'find_brand',description:'Szuka marki do wzorowania po nazwie albo adresie sklepu: reklamy GetHookd pasujące do zapytania, z markami. Płatne wyniki GetHookd.',paid:true,parameters:schema({query:str},['query'])},
 {name:'get_ads',description:'Pobiera bezpłatnie pełne rekordy do 10 wybranych reklam w jednym kroku. Wszystkie muszą pochodzić z zapisanych wyników.',parameters:schema({ad_ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:10}},['ad_ids'])},
 {name:'archive_ads_media',description:'Archiwizuje multimedia i klatki WYBRANYCH wcześniej pobranych reklam, bez nowego GetHookd search. Zwraca asset IDs do inspect_media. ad_ids max10.',parameters:schema({ad_ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:10}},['ad_ids'])},
 {name:'search_brand_ads',description:'Kandydaci reklam WYŁĄCZNIE już przypisanej marki konkurenta. Płatne wyniki GetHookd; max 30 rekordów na raz, 2 kredyty na sesję. query jest opcjonalne: pomiń je, aby przejrzeć reklamy znanej marki bez ograniczeń indeksu tekstowego. Kontroler wyłącza domyślny limit 4 reklam na markę i grupowanie wariantów; sam wybierz i deduplikuj dokładny produkt.',paid:true,parameters:schema({query:str,page:{type:'integer',minimum:1,maximum:4},limit:{type:'integer',minimum:1,maximum:30},sort_column:{type:'string',enum:['performance_score','days_active','start_date']},brand_id:{type:'integer',minimum:1,description:'Dodatkowa marka do wzorowania z listy zlecenia; pomiń dla marki głównej.'}})},
 {name:'inspiration_search',description:'Biblioteka inspiracji kreacji: najskuteczniejsze reklamy różnych marek z niszy GetHookd (najwyżej 2 na markę). Płatne wyniki GetHookd; max 15 rekordów na raz.',paid:true,parameters:schema({query:str,niche:{type:'string',pattern:'^\\d+(,\\d+)*$'},page:{type:'integer',minimum:1,maximum:3},limit:{type:'integer',minimum:1,maximum:15}})},
 {name:'gethookd_niches',description:'Lista nisz GetHookd (identyfikatory do inspiration_search). Bezpłatne.',parameters:schema({})},
 {name:'archive_store',description:'Pobiera znaną stronę produktu i archiwizuje HTML, tekst, sekcje, JSON-LD oraz wszystkie dostępne multimedia produktu. Zapisuje postęp i wznawia brakujące pliki. Maks. 100 MB na plik.',parameters:schema({url:str},['url'])},
 {name:'render_store',description:'Bezpłatnie renderuje zapisaną stronę dokładnie tego produktu w izolowanym Chromium. Archiwum HTML i historia pozostają; podgląd PNG nie służy generowaniu mediów.',parameters:schema({snapshot_asset_id:str},['snapshot_asset_id'])},
 {name:'archive_rendered_media',description:'Pobiera zdjęcia i filmy odkryte podczas renderowania strony produktu. Wznawia brakujące pliki, zachowując pobrane.',parameters:schema({urls:{type:'array',items:str,minItems:1,maxItems:150}},['urls'])},
 {name:'fetch_page',description:'Czyta jedną publiczną stronę źródłową (tekst/JSON), zapisuje jej snapshot. Nie interpretuje obrazów.',parameters:schema({url:str},['url'])},
 {name:'archive_media',description:'Archiwizuje zdjęcie, GIF lub film źródłowy do wewnętrznej analizy. Plik pozostaje kind=source; nie wolno publikować jako własny.',parameters:schema({url:str,name:str},['url'])},
 {name:'aliexpress_image_search',description:'Rzeczywiste wyszukiwanie AliExpress obrazem znanego produktu (aliexpress.ds.image.searchV2 + V1). Asset zdjęcia albo publiczny HTTPS image_url. Przy ofercie: skuId — wariant, którego zdjęcie pasuje (sprzedawcy łączą kilka wzorów w jednej aukcji), similarity (dopasowanie zdjęcia 0–1, wyniki od najwyższego), shipFrom (magazyn), orders, galleryImageUrls. Pionowy zrzut z telefonu jest szukany też bez pasków aplikacji. Wyniki nie potwierdzają identyczności ani dropshippingu.',parameters:schema({asset_id:str,image_url:str,count:{type:'integer',minimum:1,maximum:30}})},
 {name:'aliexpress_text_search',description:'Rzeczywiste wyszukiwanie AliExpress po słowach (aliexpress.ds.text.search): krótka angielska fraza — rodzaj produktu i jego wyróżnik, np. "electric shoe dryer". Zwraca kandydatów z ceną katalogową w USD, liczbą zamówień, oceną w gwiazdkach (rating) i odsetkiem pozytywnych opinii (positiveRate); page 2–5 to dalsze wyniki tej samej frazy. Nie potwierdza identyczności — sprawdź SKU, szczegóły i dostawę.',parameters:schema({query:str,count:{type:'integer',minimum:1,maximum:30},page:{type:'integer',minimum:1,maximum:5}},['query'])},
 {name:'aliexpress_variants',description:'Rzeczywiste SKU, zdjęcia, dostępność i ceny konkretnej oferty AliExpress.',parameters:schema({product_id:str},['product_id'])},
 {name:'aliexpress_product_details',description:'Pełny rzeczywisty opis, parametry, galeria, filmy i warianty oferty AliExpress. Nie dopisuje brakujących danych.',parameters:schema({product_id:str},['product_id'])},
 {name:'archive_aliexpress_product',description:'Pobiera pełne dane i wszystkie dostępne multimedia faktycznie wybranego produktu/SKU. Zapisuje manifest, pliki i jawne braki; wznawia bez ponownego pobierania gotowych plików.',parameters:schema({product_id:str,sku_id:str},['product_id','sku_id'])},
 {name:'aliexpress_shipping',description:'Koszt i czas dostawy konkretnego SKU do kraju (country, domyślnie PL), jednej sztuki, oraz import_fee — cło i opłaty UE, które AliExpress dolicza przy zakupie paczki spoza UE (magazyn w UE: 0) — terminy w dniach jak na stronie oferty (także AliExpress Choice, aliexpress.ds.freight.query; deliveryDateDesc to daty dostawy). Podaj rzeczywisty kraj magazynu SKU (np. ES/FR/PL — bywa w nazwie wariantu), domyślnie CN. Gdy AliExpress nie dowozi tego wariantu do kraju, wynik ma deliverable=false i no_route z powodem — to rozstrzygnięcie, nie chwilowy błąd (magazyny w Europie często wysyłają tylko w swoim kraju).',parameters:schema({product_id:str,sku_id:str,ship_from_country:{type:'string',pattern:'^[A-Z]{2}$'},country:{type:'string',pattern:'^[A-Z]{2}$'}},['product_id','sku_id'])},
 {name:'compare_listing',description:'Porównuje CAŁĄ aukcję AliExpress z naszym produktem: model widzi zdjęcia naszego produktu (pierwsze to wariant, który sprzedajemy) i wszystkie zdjęcia wariantów oraz galerii aukcji naraz. Zwraca match: same_product (ten sam model, także w innym kolorze/wzorze), exact_sku_ids (dokładnie nasz wariant), same_model_sku_ids (ten sam model, inny wzór), best_sku_id (nasz wariant z towarem), note; oraz variants (stan, cena, magazyn ship_from). Wynik liczy się jako porównanie zdjęć w kontroli etapu. reference_asset_ids opcjonalnie — domyślnie zdjęcia naszego produktu wybrane przez aplikację.',parameters:schema({product_id:str,reference_asset_ids:{type:'array',items:str,maxItems:3}},['product_id'])},
 {name:'web_search',description:'Wyszukuje publiczne źródła nazwy/kolizji lub produktu. Zwraca linki i fragmenty; blokadę wyszukiwarki zgłasza uczciwie.',parameters:schema({query:str},['query'])},
 {name:'check_name',description:'Sprawdza DNS domeny .pl/.com i publiczne wyniki nazwy; brak DNS NIE dowodzi dostępności domeny. Rejestry znaków wymagają osobnego sprawdzenia; narzędzie nie daje potwierdzenia prawnego.',parameters:schema({name:str,domain:str},['name'])},
];
function requiredString(value:any,label:string,max=2000) {if(typeof value!=='string'||!value.trim()||value.length>max)throw new KnownToolError(`Nieprawidłowy parametr ${label}.`);return value.trim();}
export function canonicalBrandSearchArgs(args:any){
 if(args.query!=null&&(typeof args.query!=='string'||args.query.length>140))throw new KnownToolError('Nieprawidłowy parametr query.');
 const query=typeof args.query==='string'?args.query.trim():'';
 return {...(query?{query}:{}),limit:Math.max(1,Math.min(30,Number(args.limit)||20)),page:Math.max(1,Math.min(4,Number(args.page)||1)),sort_column:['performance_score','days_active','start_date'].includes(args.sort_column)?args.sort_column:'performance_score',ads_per_brand_limit:0,collapse_variants:false,
  // Dodatkowa marka zostaje w argumentach: inaczej jej wyszukiwanie miało odcisk marki głównej i oddawało jej zapisane reklamy.
  ...(args.brand_id!=null?{brand_id:Number(args.brand_id)}:{})};
}
/** Biblioteka inspiracji: reklamy wielu marek z niszy, posortowane skutecznością, najwyżej 2 na markę. */
export function inspirationSearchArgs(args:any){
 if(args.query!=null&&(typeof args.query!=='string'||args.query.length>140))throw new KnownToolError('Nieprawidłowy parametr query.');
 if(args.niche!=null&&(typeof args.niche!=='string'||!/^\d+(,\d+)*$/.test(args.niche)))throw new KnownToolError('Nieprawidłowy parametr niche.');
 const query=typeof args.query==='string'?args.query.trim():'';const niche=typeof args.niche==='string'?args.niche:'';
 if(!query&&!niche)throw new KnownToolError('Podaj niszę albo zapytanie biblioteki inspiracji.');
 return {...(query?{query}:{}),...(niche?{niche}:{}),limit:Math.max(1,Math.min(15,Number(args.limit)||15)),page:Math.max(1,Math.min(3,Number(args.page)||1)),sort_column:'performance_score',sort_direction:'desc',status:'active',ads_per_brand_limit:2,collapse_variants:true,personalize:false,compact:false};
}
export function summarizeSearchMeta(meta:any){
 if(!meta||typeof meta!=='object')return undefined;
 return Object.fromEntries(['result_count','current_page','per_page','total','last_page','has_more','ads_per_brand_limit','total_basis','total_is_exact','enumeration_incomplete','query_match_basis','query_relaxed','sort_applied','as_of'].filter(key=>meta[key]!==undefined).map(key=>[key,meta[key]]));
}
function aliId(value:any){const id=String(value);if(!/^\d{10,20}$/.test(id))throw new KnownToolError('Nieprawidłowy identyfikator AliExpress.');return id;}
async function knownAd(session:any,id:number) {
 const sourceId=Number(session.input.product.ad_id);
 if(id===sourceId)return;
 // Reklama wskazana przez operatorkę jako wzór konkurencji (link GetHookd przy własnym produkcie).
 if(id===Number(session.input.product?.evidence?.brand?.ad_id)||id===Number(session.input.product?.evidence?.competitor?.ad_id))return;
 // Reklama z linku wklejonego w „Własne kreacje → Z linku” (kopia prawie 1:1).
 const link=String(session.input?.options?.own?.link??'');
 if(session.stage==='own'&&link.includes('gethookd')&&(link.includes(`ad_id=${id}`)||new RegExp(`/${id}(?:\\D|$)`).test(link)))return;
 const {rows}=await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='search_brand_ads' AND status='complete'",[session.id]);
 if(!rows.some((row:any)=>Array.isArray(row.result?.data)&&row.result.data.some((ad:any)=>Number(ad.id)===id)))throw new KnownToolError('Reklama nie należy do zapisanych kandydatów produktu.');
}
export async function gethookd(name:string,args:any,session:any) {
 if(!process.env.GETHOOKD_AI_TOKEN)throw new KnownToolError('GetHookd nie jest skonfigurowany.');
 let tool:string,params:any;
 if(name==='get_ad'){
  const id=Number(args.ad_id);if(!Number.isSafeInteger(id)||id<=0)throw new KnownToolError('Nieprawidłowe ad_id.');await knownAd(session,id);tool='get_ad';params={ad_id:id};
 }else if(name==='inspiration_search'){tool='search_ads';params=inspirationSearchArgs(args);
 }else if(name==='gethookd_niches'){tool='list_niches';params={};
 }else if(name==='find_brand'){
  // Produkt dodany ręcznie: marka do wzorowania wpisana przez operatorkę — szukamy jej reklam bez znanego brand_id.
  const query=requiredString(args.query,'query',140);tool='search_ads';params={...canonicalBrandSearchArgs({query,limit:15,page:1}),personalize:false,compact:false,sort_direction:'desc'};
 }else{
  // Dodatkowe marki do wzorowania — tylko z listy zapisanej w zleceniu.
  const extra=Number(args.brand_id);const allowed=(Array.isArray(session.input.product.extra_brand_ids)?session.input.product.extra_brand_ids:[]).map(Number);
  if(args.brand_id!=null&&!allowed.includes(extra))throw new KnownToolError('Ta marka nie jest na liście marek do wzorowania tego produktu.');
  const brandId=args.brand_id!=null?extra:Number(session.input.product.brand_id??session.input.product.evidence?.brand?.id);
  if(!Number.isSafeInteger(brandId)||brandId<=0)throw new KnownToolError('Brak zapisanego identyfikatora marki; nie uruchomiono poszukiwania innej marki.');
  tool='search_ads';params={...canonicalBrandSearchArgs(args),brand_id:brandId,personalize:false,compact:false,sort_direction:'desc'};
 }
 const r=await fetch('https://app.gethookd.ai/api/mcp/v1',{method:'POST',headers:{Authorization:`Bearer ${process.env.GETHOOKD_AI_TOKEN}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2024-11-05'},body:JSON.stringify({jsonrpc:'2.0',id:crypto.randomUUID(),method:'tools/call',params:{name:tool,arguments:params}}),signal:AbortSignal.timeout(45000)});
 if(!r.ok)throw new Error(`GetHookd HTTP ${r.status}; brak automatycznego ponowienia.`);
 const raw=await r.text();let payload:any;
 try{payload=JSON.parse(raw);}catch{const event=raw.split('\n').reverse().find(line=>line.startsWith('data:'));if(!event)throw new Error('Nieczytelna odpowiedź MCP.');payload=JSON.parse(event.slice(5));}
 const data=unpackMcp(payload);
 // Lista nisz jest bezpłatna i nie zawsze podaje naliczony koszt.
 if(name==='gethookd_niches'){data.used_credits=Number(data.used_credits)||0;return data;}
 if(data.used_credits==null||!Number.isFinite(Number(data.used_credits)))throw new Error('GetHookd nie podał naliczonego kosztu.');
 data.used_credits=Number(data.used_credits);
 return data;
}
export function summarizeAd(ad:any){
 if(!ad)return null;
 return {id:ad.id,brand:ad.brand,title:ad.title,body:ad.body,status:ad.status,days_active:ad.days_active,performance_score:ad.performance_score,performance_score_title:ad.performance_score_title,used_count:ad.used_count,landing_page:ad.landing_page,share_url:ad.share_url,countries:ad.countries,language:ad.language,transcripts:JSON.stringify(ad.transcripts??ad.transcript??'').slice(0,12000),primary_media:ad.primary_media?{type:ad.primary_media.type,url:ad.primary_media.url,thumbnail_url:ad.primary_media.thumbnail_url,video_length_seconds:ad.primary_media.video_length_seconds,keyframe_count:ad.primary_media.keyframes?.length??0}:null};
}
function adIds(args:any){if(!Array.isArray(args.ad_ids)||args.ad_ids.length<1||args.ad_ids.length>10||args.ad_ids.some((id:any)=>!Number.isSafeInteger(id)||id<=0))throw new KnownToolError('Podaj od 1 do 10 ad_ids.');return [...new Set<number>(args.ad_ids)];}
async function savedAds(sessionId:string){const {rows}=await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool IN ('get_ad','get_ads') AND status='complete'",[sessionId]);return rows.flatMap(row=>Array.isArray(row.result?.data)?row.result.data:[row.result?.data]).filter(Boolean);}
async function getAds(args:any,ctx:ToolContext,session:any){const data=[];let used=0;for(const id of adIds(args)){const existing=(await savedAds(session.id)).find(ad=>Number(ad.id)===id);if(existing){data.push(existing);continue;}const raw=await gethookd('get_ad',{ad_id:id},session);used+=raw.used_credits;data.push(Array.isArray(raw.data)?raw.data[0]:raw.data);await ctx.checkpoint({ads:data,used_credits:used});}return {data,used_credits:used};}
async function archiveAds(args:any,ctx:ToolContext,session:any){
 const known=await savedAds(session.id);const result=[];
 for(const id of adIds(args)){
  const ad=known.find(a=>Number(a.id)===id);if(!ad)throw new KnownToolError(`Nie pobrano szczegółów reklamy ${id}.`);
  const media=args.primary_only?[ad.primary_media??ad.media?.[0]].filter(Boolean):ad.primary_media?[ad.primary_media,...(Array.isArray(ad.media)?ad.media:[])]:Array.isArray(ad.media)?ad.media:[];
  const urls=new Set<string>();if(args.primary_only){for(const item of media){const url=item.url??item.download_url;if(typeof url==='string')urls.add(url);}}else for(const item of media){for(const key of ['url','download_url','thumbnail_url','resized_url'])if(typeof item[key]==='string')urls.add(item[key]);for(const frame of item.keyframes??[])if(frame.image_url||frame.download_url)urls.add(frame.image_url??frame.download_url);}
  if(!args.primary_only)for(const frame of ad.keyframes??[])if(frame.image_url||frame.download_url)urls.add(frame.image_url??frame.download_url);
  const assets=[];const missing=[];for(const url of [...urls].slice(0,14)){try{const prior=await baza().query('SELECT id FROM app_assets WHERE product_id=$1 AND source_url=$2',[ctx.productId,url]);if(prior.rows[0]){assets.push(await ctx.getAsset(prior.rows[0].id));continue;}const saved=await archiveMedia({url,name:`reklama-${id}-${assets.length+1}`},ctx);assets.push(saved.asset);}catch(error){missing.push({url,error:error instanceof Error?error.message:String(error)});}}
  result.push({ad_id:id,assets:assets.map(({absolutePath,...a}:any)=>a),missing,visual_analysis:'not_viewed'});
 }
 return {ads:result};
}
function urlOf(value:string,base:string){try{const u=new URL(value,base);if(['http:','https:'].includes(u.protocol))return u.toString();}catch{}return null;}
function cleanText($:cheerio.CheerioAPI){$('script,style,noscript,svg,header nav,footer nav').remove();return $('body').text().replace(/[ \t]+/g,' ').replace(/\n\s*\n/g,'\n').trim();}
export async function archiveMedia(args:any,ctx:ToolContext){
 const url=requiredString(args.url,'url');const value=await fetchPublic(url,{maxBytes:100*1024*1024});
 if(value.status<200||value.status>=300)throw new KnownToolError(`Zasób HTTP ${value.status}.`);
 // Strumień HLS (.m3u8) to film: pobieramy jedną wersję jakości jako MP4, pozostałe adresy to ten sam film.
 if(isHls(value.url,value.mimeType)){
  let film;try{film=await downloadHls(url,value.bytes.toString('utf8'),value.url);}catch(error){throw new KnownToolError(`Nie pobrano filmu HLS: ${error instanceof Error?error.message:String(error)}`);}
  const name=typeof args.name==='string'?args.name:'film-sklepu.mp4';const aliases=[...new Set(film.aliases)];
  const asset=await ctx.saveAsset({bytes:film.bytes,name,mimeType:film.mimeType,kind:'source',sourceUrl:value.url,metadata:{source_urls:aliases,hls:true,fetched_at:new Date().toISOString(),rights:'internal_analysis_only',visual_analysis:'not_viewed'}});
  await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[asset.id,JSON.stringify({source_urls:[...new Set([...(asset.metadata?.source_urls??[]),...aliases])]})]);
  asset.metadata={...asset.metadata,source_urls:aliases};
  return {asset,source_url:value.url,visual_analysis:'not_viewed'};
 }
 if(!/^(image|video|audio)\//.test(value.mimeType))throw new KnownToolError(`Adres nie zwrócił multimedia (${value.mimeType}).`);
 const name=typeof args.name==='string'?args.name:new URL(value.url).pathname.split('/').pop()||'source-media';
 const asset=await ctx.saveAsset({bytes:value.bytes,name,mimeType:value.mimeType,kind:'source',sourceUrl:value.url,metadata:{source_urls:[url],fetched_at:new Date().toISOString(),rights:'internal_analysis_only',visual_analysis:'not_viewed'}});
 const aliases=[...new Set([...(asset.metadata?.source_urls??[]),url,value.url])];
 await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[asset.id,JSON.stringify({source_urls:aliases})]);
 asset.metadata={...asset.metadata,source_urls:aliases};
 return {asset,source_url:value.url,visual_analysis:'not_viewed'};
}
async function pageData(url:string,ctx:ToolContext){
 const value=await fetchPublic(url);
 if(value.status<200||value.status>=300)throw new KnownToolError(`Strona źródłowa HTTP ${value.status}.`);
 const text=value.bytes.toString('utf8');
 const snapshot=await ctx.saveAsset({bytes:value.bytes,name:'source-page-'+new URL(value.url).hostname+(value.mimeType.includes('json')?'.json':'.html'),mimeType:value.mimeType,kind:'source',sourceUrl:value.url,metadata:{fetched_at:new Date().toISOString(),rights:'internal_analysis_only'}});
 if(value.mimeType.includes('json'))return {url:value.url,requested_url:url,snapshot_asset_id:snapshot.id,text:text.slice(0,65000),json:JSON.parse(text),assets:[],missing_assets:[]};
 const $=cheerio.load(text);const title=$('title').text();
 // Recommendations and site furniture are not evidence about this product.
 $('product-recommendations,[id*="recommendation"],[class*="recommendation"],[class*="related-product"],header,footer,nav').remove();
 const productScope=$('main').length?$('main'):$('body');
 const sections:any[]=[];$('h1,h2,h3').each((i,el)=>{const heading=$(el);sections.push({order:i,title:heading.text().trim(),content:heading.parent().text().replace(/\s+/g,' ').trim().slice(0,4000)});});
 const jsonLd:any[]=[];$('script[type="application/ld+json"]').each((_,el)=>{try{jsonLd.push(JSON.parse($(el).html()||''));}catch{}});
 const resources=new Map<string,{url:string,alt:string,element:string}>();
 const add=(raw:string,alt:string,element:string)=>{const u=urlOf(raw,value.url);if(!u)return;if(/(logo|favicon|payment[_-]?icon|pixel|analytics|badge-trust|social-icon)/i.test(u))return;resources.set(u,{url:u,alt,element});};
 productScope.find('img,video,video source,picture source,a[href]').add($('meta[property="og:image"],meta[property="og:video"]')).each((_,el)=>{
  const element=$(el),tag=el.tagName;const alt=element.attr('alt')||element.attr('title')||'';
  for(const attr of ['src','data-src','data-original','data-lazy-src','poster','content']){const raw=element.attr(attr);if(raw)add(raw,alt,tag);}
  const href=element.attr('href');if(href&&/\.(png|jpe?g|webp|gif|mp4|webm)(\?|$)/i.test(href))add(href,alt,tag);
  // Przecinki w nazwie pliku (Shopline) są częścią URL; separator jest po deskryptorze albo ze spacją.
  for(const attr of ['srcset','data-srcset']){const raw=element.attr(attr);if(raw){const largest=raw.split(/(?<=\s\d+(?:\.\d+)?[wx]),\s*|,\s+/).at(-1)?.trim().split(/\s+/)[0];if(largest)add(largest,alt,tag);}}
 });
 $('[style]').each((_,el)=>{const style=$(el).attr('style')??'';for(const m of style.matchAll(/url\(['"]?([^'")]+)['"]?\)/g))add(m[1],'','css-background');});
 for(const block of jsonLd){const queue=[block];let n=0;while(queue.length&&n++<200){const obj=queue.shift();if(typeof obj==='string'&&/\.(jpe?g|png|webp|gif|mp4)(\?|$)/i.test(obj))add(obj,'','json-ld');else if(obj&&typeof obj==='object')queue.push(...Object.values(obj));}}
 const textOnly=cleanText($);
 return {url:value.url,requested_url:url,title,snapshot_asset_id:snapshot.id,text:textOnly.slice(0,65000),sections:sections.slice(0,70),structured_data:jsonLd,media_candidates:[...resources.values()],text_truncated:textOnly.length>65000};
}
export const STORE_ARCHIVE_VERSION='complete-v2';
async function archiveStore(args:any,ctx:ToolContext){
 const url=requiredString(args.url,'url');const previous=ctx.checkpointData?.store_archive;
 let page:any;
 if(previous?.requested_url===url&&previous.page?.snapshot_asset_id){
  try{await ctx.getAsset(previous.page.snapshot_asset_id);page=previous.page;}catch{}
 }
 page??=await pageData(url,ctx);
 const media:any[]=page.media_candidates??[];
 const {assets,missing_assets:missing}=await archiveMediaCandidates(media,ctx,async(assets,missing)=>{
  await ctx.checkpoint({store_archive:{version:STORE_ARCHIVE_VERSION,requested_url:url,page,assets,missing_assets:missing,processed:assets.length+missing.length,total:media.length}});
 });
 let preview:any={};if(!('json' in page)){const snapshot=await ctx.getAsset(page.snapshot_asset_id);preview=await createStorePreview(snapshot,assets,ctx);}
 return {...page,...preview,archive_version:STORE_ARCHIVE_VERSION,assets,missing_assets:missing,visual_analysis:'not_viewed',dynamic_content:'Archiwum HTML; dynamiczne treści wymagające JS nie są potwierdzone.',fetched_at:new Date().toISOString()};
}
async function archiveMediaCandidates(media:any[],ctx:ToolContext,checkpoint:(assets:any[],missing:string[])=>Promise<void>){
 const assets:any[]=[];const missing:string[]=[];
 // Files committed before a lost checkpoint are reusable too. Include aliases
 // because a CDN redirect or content deduplication can change source_url.
 const {rows}=await baza().query("SELECT id,source_url,metadata FROM app_assets WHERE product_id=$1 AND kind='source' AND mime_type ~ '^(image|video|audio)/'",[ctx.productId]);
 const cached=new Map<string,any>();for(const asset of rows)for(const source of [asset.source_url,...(asset.metadata?.source_urls??[])].filter(Boolean))cached.set(source,asset);
 const saveProgress=()=>checkpoint(assets,missing);
 await saveProgress();
 // Filmy HLS na końcu i pojedynczo, listy główne (krótsze adresy) przed wersjami jakości — wtedy wersje trafiają w zapisany film.
 const hlsLast=[...media.filter(m=>!isHls(m.url)),...media.filter(m=>isHls(m.url)).sort((a,b)=>a.url.length-b.url.length)];
 media=hlsLast;
 const firstHls=media.findIndex(m=>isHls(m.url));
 const batchSize=(offset:number)=>firstHls<0||offset+3<=firstHls?3:offset<firstHls?firstHls-offset:1;
 for(let offset=0;offset<media.length;offset+=batchSize(offset)){
  await ctx.assertActive?.();
  const batch=await Promise.all(media.slice(offset,offset+batchSize(offset)).map(async item=>{
   const prior=cached.get(item.url);if(prior){try{return {asset:{...await ctx.getAsset(prior.id),alt:item.alt,element:item.element}};}catch{}}
   // Wersja jakości filmu HLS pobranego już z listy głównej: ten sam plik, bez drugiego pobierania.
   if(isHls(item.url)){const same=(await baza().query("SELECT id FROM app_assets WHERE product_id=$1 AND (source_url=$2 OR metadata->'source_urls' ? $2) LIMIT 1",[ctx.productId,item.url])).rows[0];if(same){try{return {asset:{...await ctx.getAsset(same.id),alt:item.alt,element:item.element}};}catch{}}}
   for(let attempt=0;;attempt++){
    try{const saved=await archiveMedia({url:item.url},ctx);return {asset:{...saved.asset,alt:item.alt,element:item.element}};}
    catch(error){const message=error instanceof Error?error.message:String(error);
     if(attempt<2&&/(HTTP (408|425|429|5\d\d)\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|czas pobierania|timed?\s*out)/i.test(message)){await new Promise(resolve=>setTimeout(resolve,250*4**attempt));await ctx.assertActive?.();continue;}
     return {error:`${item.url}: ${message}`};
    }
   }
  }));
  for(const result of batch){if(result.asset){const {absolutePath,...asset}=result.asset as any;assets.push(asset);}else if(result.error)missing.push(result.error);}
  await saveProgress();
 }
 return {assets,missing_assets:missing};
}
function pageUrl(raw:string){const url=new URL(raw);url.hash='';return url.toString();}
async function renderStore(args:any,ctx:ToolContext,session:any){
 const snapshot=await ctx.getAsset(requiredString(args.snapshot_asset_id,'snapshot_asset_id'));
 if(snapshot.kind!=='source'||!snapshot.mime_type.includes('html'))throw new KnownToolError('Render wymaga zapisanego HTML właściwej strony produktu.');
 // The completed download proves the request-to-final-URL mapping, including
 // historical snapshots and content-deduplicated files with multiple aliases.
 const {rows}=await baza().query("SELECT tool,arguments,result FROM app_calls WHERE session_id=$1 AND status='complete' AND tool IN ('archive_store','fetch_page') AND result->>'snapshot_asset_id'=$2 ORDER BY created_at DESC",[ctx.sessionId,snapshot.id]);
 // Adres strony, którą ta sesja pobrała (archive_store sprawdza, że to przypisany sklep produktu — także wpisany przez operatorkę).
 const requested=pageUrl(rows.find(row=>row.tool==='archive_store'&&row.arguments?.url)?.arguments.url??session.input.product.landing_page);
 const aliases=[snapshot.source_url,...(snapshot.metadata?.source_urls??[])].filter(Boolean).map(pageUrl);
 // Pobranie z adresu produktu (z dokładnością do www, końcowego „/”, ?variant/utm i prefiksu rynku) dowodzi przekierowania
 // HTTP na zapisany adres — także na inny host (np. sklep zmienił domenę).
 const download=rows.find(row=>row.arguments?.url&&row.result?.url&&sameProductUrl(row.arguments.url,requested)&&aliases.some(alias=>alias===pageUrl(row.result.url)));
 // Bez takiego pobrania: zapis tego samego produktu albo strony produktu pod nowym uchwytem na tym samym hoście sklepu.
 const resolved=download?pageUrl(download.result.url):aliases.find(alias=>sameProductUrl(alias,requested))??aliases.find(alias=>!productRedirectProblem(requested,alias));
 if(!resolved)throw new KnownToolError('Render wymaga zapisanego HTML właściwej strony produktu.');
 // Druga próba po nieudanym renderze w tej sesji (wznowienie, także automatyczne) czeka cierpliwiej na leniwe zdjęcia.
 const patient=args.patient===true||(await baza().query("SELECT 1 FROM app_calls WHERE session_id=$1 AND tool='render_store' AND error IS NOT NULL LIMIT 1",[ctx.sessionId])).rowCount!>0;
 return createStoreRender(resolved,ctx,snapshot.id,{patient});
}
/** AliExpress chwilowo blokuje za częste zapytania („ApiCallLimit … ban will last 1 seconds”): to darmowe odczyty, więc odczekujemy i ponawiamy.
 *  freight.query ma też limit na jeden produkt („508 - DELIVERY_RATE_LIMIT_FOR_SINGLE_PRODUCT”: dwa szybkie zapytania przechodzą,
 *  trzecie nie, po ok. 3 s znowu tak) — bez ponowienia odświeżenie zostawiało „90” zamiast 8–11 dni. */
export const aliRateLimited=(message:string)=>/ApiCallLimit|frequency exceeds the limit|DELIVERY_RATE_LIMIT/i.test(message);
/** Wywołanie AliExpress przez BFF. destination opisuje kraj, dla którego odczyt liczy cenę/dostawę (dotychczasowe narzędzia: PL). */
export async function ali(path:string,body?:any,destination='PL'){
 const base=(process.env.ALIEXPRESS_BFF_URL??process.env.META_BFF_URL??'').replace(/\/$/,'');
 const token=process.env.ALIEXPRESS_BFF_AUTH_TOKEN??process.env.META_BFF_AUTH_TOKEN??process.env.BFF_AUTH_TOKEN;
 if(!base||!token)throw new KnownToolError('AliExpress BFF nie jest skonfigurowany.');
 let response:Response;let value:any;
 for(let attempt=0;;attempt++){
  response=await fetch(`${base}${process.env.ALIEXPRESS_API_PREFIX??'/bff/aliexpress'}${path}`,{method:body?'POST':'GET',headers:{Authorization:token.startsWith('Bearer ')?token:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(45000)});
  value=await response.json().catch(()=>null);
  if(!response.ok&&attempt<4&&aliRateLimited(String(value?.message??''))){await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));continue;}
  break;
 }
 if(!response.ok)throw new KnownToolError(`AliExpress HTTP ${response.status}: ${String(value?.message??value?.status??'brak odpowiedzi').slice(0,350)}`);
 return {data:value,checked_at:new Date().toISOString(),source:`AliExpress API ${path}`,destination};
}
// Wyszukiwanie po słowach (aliexpress.ds.text.search). „API rejected request: 00” bywa błędem bramki AliExpress (kod sukcesu
// „00” brany za odmowę). Po naszej stronie zostaje higiena frazy: litery, cyfry i spacje, do 8 słów i 100 znaków (exchange: 2–120),
// a odrzuconą frazę raz upraszczamy.
export function aliKeyword(raw:string){
 // Znaki towarowe przed NFKD (™ → „TM” sklejało się z wyrazem), potem bez akcentów i znaków spoza liter/cyfr.
 const text=raw.replace(/[™®©℠]/g,' ').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{N}\s.+-]+/gu,' ').replace(/(^|\s)[.+-]+(?=\s|$)/g,' ').replace(/\s+/g,' ').trim();
 return text.split(' ').slice(0,8).join(' ').slice(0,100).trim();
}
/** Prostsza fraza: bez liczb, jednostek i spójników, najwyżej 4 pierwsze słowa („12V electric boot dryer” → „electric boot dryer”). */
export const simplerAliKeyword=(keyword:string)=>keyword.split(' ').filter(w=>!/\d/.test(w)&&!/^(pcs|pc|set|v|volt|volts|w|watt|watts|mm|cm|inch|for|with|and|the|a|an|of|to|in)$/i.test(w)).slice(0,4).join(' ');
async function aliTextSearch(raw:string,count:number,page=1){
 const keyword=aliKeyword(raw);if(keyword.length<2)throw new KnownToolError('Podaj krótką angielską frazę produktu (litery i cyfry), np. "electric shoe dryer".');
 const paging=page>1?{page}:{};
 try{return {...await ali('/text-search',{keyword,productCount:count,...paging}),query:keyword};}
 catch(error){
  const message=error instanceof Error?error.message:String(error);const simpler=simplerAliKeyword(keyword);
  if(!(error instanceof KnownToolError)||aliRateLimited(message)||!/rejected request|no product list/i.test(message)||simpler.length<2||simpler===keyword)throw error;
  return {...await ali('/text-search',{keyword:simpler,productCount:count,...paging}),query:simpler,simplified_from:keyword};
 }
}
// Wyszukiwanie obrazem. aliexpress-exchange łączy aliexpress.ds.image.searchV2 (wariant SKU
// o pasującym zdjęciu, similarity, magazyn) z V1. Pionowy zrzut z telefonu szukamy drugi raz bez pasków aplikacji i łączymy po
// similarity: na całym zrzucie z TikToka AliExpress łapie elementy interfejsu, bez pasków produkt jest pierwszy. Błąd drugiego
// wyszukiwania nie psuje pierwszego.
async function aliImageSearch(bytes:Buffer,count:number){
 const full=await ali('/image-search',{imageBase64:bytes.toString('base64'),productCount:count});
 const cropped=await zrzutBezPaskow(bytes);
 if(!cropped)return full;
 try{
  const crop=await ali('/image-search',{imageBase64:cropped.toString('base64'),productCount:count});
  const products=mergeImageOffers([crop.data?.products,full.data?.products],count);
  return {...full,data:{...full.data,products,count:products.length,searches:{without_app_bars:crop.data?.searches,full_image:full.data?.searches}},screenshot:'szukane całe zdjęcie i bez pasków aplikacji (8% u góry, 20% u dołu)'};
 }catch(error){return {...full,screenshot:`wyszukiwanie bez pasków aplikacji nie powiodło się: ${error instanceof Error?error.message:String(error)}`};}
}
// Zdjęcie operatorki a warianty z wyszukiwania obrazem: agent sesji potrafi zapisać jednakowe werdykty „inny wzór” bez
// obejrzenia zdjęć (pobiera je tylko na dysk) i pominąć aukcje z dokładnym wzorem. Aplikacja pokazuje modelowi zdjęcie operatorki (bez pasków aplikacji)
// i zdjęcia 4 najlepszych wariantów, bez tytułów ofert, i dopisuje photo_check. Błąd porównania zostawia wyniki bez niego.
const PHOTO_CHECK_TOP=4;
const PHOTO_CHECK_SCHEMA={type:'object',additionalProperties:false,required:['results'],properties:{results:{type:'array',items:{type:'object',additionalProperties:false,required:['image','same_product','note'],properties:{image:{type:'integer'},same_product:{type:'boolean'},note:{type:'string'}}}}}};
const photoCheckPrompt=(n:number)=>`Zdjęcie 1 pokazuje produkt, który sprzedajemy — często zrzut ekranu z TikToka albo Instagrama: patrz wyłącznie na sam produkt, pomiń interfejs aplikacji, dłonie, piloty i tło. Zdjęcia 2–${n+1} to warianty ofert AliExpress. Dla każdego ze zdjęć 2–${n+1} oceń, czy przedstawia TEN SAM produkt co zdjęcie 1: ten sam model, kształt i wzór lub motyw. Inny kolor tego samego modelu to ten sam produkt; inny motyw, scena, kształt albo inna rzecz o podobnym zastosowaniu to inny produkt. W note jedno zdanie o tym, co widać na danym zdjęciu.`;
async function withPhotoCheck(found:any,bytes:Buffer){
 const products:any[]=found.data?.products??[];
 const top=products.filter(p=>p?.imageUrl&&p?.skuId).slice(0,PHOTO_CHECK_TOP);
 if(!top.length)return found;
 try{
  const images=[{url:await podgladDoPorownania((await zrzutBezPaskow(bytes))??bytes)}];const checked:any[]=[];
  for(const p of top){try{const img=await fetchPublic(String(p.imageUrl),{maxBytes:15*1024*1024});if(img.mimeType.startsWith('image/')){images.push({url:await podgladDoPorownania(img.bytes)});checked.push(p);}}catch{}}
  if(!checked.length)return found;
  const answer=await pytanie({prompt:photoCheckPrompt(checked.length),schema:PHOTO_CHECK_SCHEMA,images,czekajSek:180,label:'Zdjęcie operatorki a warianty AliExpress'});
  const results:any[]=(answer.dane as any)?.results??[];
  const verdict=new Map(checked.map((p,i)=>[p,results.find(r=>Number(r?.image)===i+2)]));
  const next=products.map(p=>{const v=verdict.get(p);return v?{...p,photo_check:{same_product:v.same_product===true,note:String(v.note??'').slice(0,300),by:'aplikacja'}}:p;});
  return {...found,data:{...found.data,products:next},photo_check:`Aplikacja porównała zdjęcie operatorki z ${checked.length} najlepszymi wariantami — photo_check.same_product=true to ten sam produkt.`};
 }catch(error){return {...found,photo_check_error:error instanceof Error?error.message:String(error)};}
}
/** Jedna oferta na productId: lepsze similarity wygrywa (jego skuId), puste pola uzupełnia druga lista. Najpierw oferty
 * z similarity malejąco, potem te bez (same V1) w kolejności list. */
export function mergeImageOffers(lists:any[][],count:number){
 const offers=new Map<string,any>();
 const score=(o:any)=>{const n=Number.parseFloat(o?.similarity);return Number.isFinite(n)?n:-1;};
 for(const list of lists)for(const offer of list??[]){
  if(!offer?.productId)continue;
  const known=offers.get(offer.productId);
  if(!known){offers.set(offer.productId,{...offer});continue;}
  const [better,other]=score(offer)>score(known)?[offer,known]:[known,offer];
  const merged={...better};for(const [key,value] of Object.entries(other))if(merged[key]==null||merged[key]==='')merged[key]=value;
  offers.set(offer.productId,merged);
 }
 return [...offers.values()].map((offer,order)=>({offer,order})).sort((a,b)=>score(b.offer)-score(a.offer)||a.order-b.order).slice(0,count).map(x=>x.offer);
}
// Dostawa do PL: freight.calculate daje kody usług używane przy zamówieniu, aliexpress.ds.freight.query terminy
// w dniach jak na stronie oferty. Choice w starym zapytaniu miał samo „90”, a część ofert w ogóle nie
// miała tam opcji Choice. Usługę o tym samym kodzie uzupełniamy terminem; kod tylko z freight.query dokładamy.
// Błąd freight.query nie psuje odpowiedzi — zostają opcje jak dotąd. Gdy padnie freight.calculate, błąd niesie też odpowiedź
// freight.query (delivery_error): „505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS” odróżnia brak dostawy od chwilowej awarii.
export async function aliShipping(productId:string,skuId:string,origin='CN',country='PL'){
 const path=`/products/${aliId(productId)}/variants/${aliId(skuId)}`;
 if(!/^[A-Z]{2}$/.test(country))throw new KnownToolError('Nieprawidłowy kraj dostawy.');
 const failed=(error:unknown)=>({error:error instanceof Error?error.message:String(error)});
 const [calc,query]=await Promise.all([
  ali(`${path}/shipping-options?countryIsoCode=${country}&quantity=1&shipFromCountryIsoCode=${origin}`,undefined,country).catch((error:unknown)=>({thrown:error})),
  ali(`${path}/delivery-options?countryIsoCode=${country}&quantity=1`,undefined,country).catch(failed)]);
 if('thrown' in calc){const error=calc.thrown;if(error&&typeof error==='object'&&'error' in query)(error as any).delivery_error=query.error;throw error;}
 const base=Array.isArray(calc.data)?calc.data:calc.data?.options??calc.data?.shippingOptions??[];
 if('error' in query)return {...calc,data:base,delivery_days:{error:query.error}};
 const found=Array.isArray(query.data)?query.data:[];
 return {...calc,data:mergeDeliveryOptions(base,found,origin),delivery_days:{source:'aliexpress.ds.freight.query',options:found.length}};
}
/**
 * Dostawa do kraju albo jawne „nie wysyła” (np. aukcje z magazynów w innym kraju — freight.calculate „return null”,
 * freight.query „505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS” do PL, a do FR ta sama oferta 3–10 dni). Agent dostawał to jako
 * „HTTP 502” (retryable), więc brał to za chwilową awarię. Jawna odmowa dostawy jest teraz wynikiem z deliverable=false.
 */
export async function shippingOrNoRoute(productId:string,skuId:string,origin:string,country:string){
 // Cło i opłaty UE paczki: agent porównuje koszt łączny — magazyn w UE ich nie płaci, paczka z Chin ok. 27 zł do Polski.
 try{const fee=importFeeRule({country,ship_from:origin});
  return {...await aliShipping(productId,skuId,origin,country),deliverable:true,country,ship_from:origin,import_fee:{applies:fee.applies,eur:fee.eur,note:fee.applies?`AliExpress doliczy przy zakupie ok. ${fee.eur.toFixed(2)} € za paczkę (${fee.note}) — dolicz do kosztu`:fee.note}};}
 catch(error){
  const text=`${error instanceof Error?error.message:String(error)} ${String((error as any)?.delivery_error??'')}`;
  if(!NO_DELIVERY.test(text))throw error;
  return {data:[],deliverable:false,country,ship_from:origin,checked_at:new Date().toISOString(),source:`AliExpress API /products/${productId}/variants/${skuId}/shipping-options`,destination:country,
   no_route:{country,ship_from:origin,reason:`AliExpress nie wysyła tego wariantu do ${country} z magazynu ${origin}`,detail:text.slice(0,400)}};
 }
}
const COMPARE_PREVIEW_SIDE=512;
/** compare_listing — cała aukcja obok naszego produktu (supplier-match.ts). */
async function compareListing(args:any,ctx:ToolContext,session:any){
 const productId=aliId(args.product_id);
 const wanted:string[]=Array.isArray(args.reference_asset_ids)&&args.reference_asset_ids.length?args.reference_asset_ids.map(String).slice(0,SCOUT_REFERENCES):await supplierReferenceIds(session);
 const refIds:string[]=[];const refs:{url:string}[]=[];
 for(const id of wanted){try{const a=await ctx.getAsset(id);if(!a.mime_type.startsWith('image/'))continue;refs.push({url:await podgladDoPorownania(await readFile(a.absolutePath))});refIds.push(id);}catch{}}
 if(!refs.length)throw new KnownToolError('Brak zdjęć naszego produktu do porównania (reference_asset_ids).');
 const variants:any[]=(await ali(`/products/${productId}/variants`)).data?.variants??[];
 const slim=variants.map((v:any)=>({skuId:String(v.skuId),label:v.label??null,stock:v.stock??null,saleable:v.saleable??null,offerSalePrice:v.offerSalePrice??null,currency:v.currency??null,imageUrl:v.imageUrl??null,ship_from:shipFromOf(v)}));
 if(!variants.length)return {match:{...interpretListingMatch({same_product:false,our_variant_images:[],same_model_images:[],note:'AliExpress nie zwraca wariantów — aukcja usunięta albo niedostępna.'},[],[],productId,refs.length),gone:true},variants:[],reference_asset_ids:refIds,gone:true};
 let gallery:string[]=[];try{gallery=(await ali(`/products/${productId}/details`)).data?.imageUrls??[];}catch{}
 const shown:{url:string}[]=[];const kept:ListingImage[]=[];
 for(const image of listingImages(variants,gallery,refs.length+1)){
  try{const file=await fetchPublic(image.url,{maxBytes:15*1024*1024});if(!file.mimeType.startsWith('image/'))continue;shown.push({url:await podgladDoPorownania(file.bytes,COMPARE_PREVIEW_SIDE)});kept.push(image);}catch{}
 }
 if(!kept.length)throw new KnownToolError('Nie pobrano zdjęć aukcji do porównania.');
 const images=kept.map((image,i)=>({...image,n:refs.length+1+i}));
 const answer=await pytanie({prompt:listingMatchPrompt(refs.length,images),schema:LISTING_MATCH_SCHEMA,images:[...refs,...shown],czekajSek:240,label:'Ta sama aukcja AliExpress'});
 return {match:interpretListingMatch(answer.dane,images,variants,productId,refs.length),variants:slim,reference_asset_ids:refIds,model:answer.model??null};
}
/** triage_listings — sito miniatur przed pełnym porównaniem (supplier-match.ts). Tylko dla zwiadu aplikacji, agent go nie ma. */
async function triageListings(args:any,ctx:ToolContext,session:any){
 const items=(Array.isArray(args.items)?args.items:[]).filter((i:any)=>/^\d{6,25}$/.test(String(i?.product_id??''))&&/^https:\/\//.test(String(i?.image_url??'')));
 const wanted:string[]=Array.isArray(args.reference_asset_ids)&&args.reference_asset_ids.length?args.reference_asset_ids.map(String).slice(0,2):(await supplierReferenceIds(session)).slice(0,2);
 const refs:{url:string}[]=[];
 for(const id of wanted){try{const a=await ctx.getAsset(id);if(a.mime_type.startsWith('image/'))refs.push({url:await podgladDoPorownania(await readFile(a.absolutePath))});}catch{}}
 if(!refs.length)throw new KnownToolError('Brak zdjęć naszego produktu do sita.');
 const ids:string[]=[];const shown:{url:string}[]=[];
 for(const item of items.slice(0,QUERY_IMAGES_MAX-refs.length)){try{const f=await fetchPublic(String(item.image_url),{maxBytes:15*1024*1024});if(!f.mimeType.startsWith('image/'))continue;shown.push({url:await podgladDoPorownania(f.bytes,384)});ids.push(String(item.product_id));}catch{}}
 if(!ids.length)return {keep:[],checked:[]};
 const answer=await pytanie({prompt:triagePrompt(refs.length,ids.length),schema:TRIAGE_SCHEMA,images:[...refs,...shown],czekajSek:180,label:'Sito aukcji AliExpress'});
 return {keep:interpretTriage(answer.dane,ids,refs.length),checked:ids,scores:(answer.dane as any)?.scores??[]};
}
/** Opcje freight.calculate z terminem z freight.query („15-20day”, poprzedni zapis w apiDeliveryTime) plus usługi tylko z freight.query
 *  z tego samego magazynu. shippingFeeCent to mimo nazwy kwota w jednostkach waluty („0.99” przy „US $0.99”). */
export function mergeDeliveryOptions(calc:any[],query:any[],origin:string){
 const term=(q:any)=>Number.isFinite(Number(q?.maxDeliveryDays))&&Number(q.maxDeliveryDays)>0?(Number.isFinite(Number(q.minDeliveryDays))&&Number(q.minDeliveryDays)>0?`${q.minDeliveryDays}-${q.maxDeliveryDays}day`:`${q.maxDeliveryDays}day`):null;
 const local=query.filter((q:any)=>q?.code&&term(q)&&(!q.shipFromCountry||q.shipFromCountry===origin));
 const merged=calc.map((o:any)=>{const q=local.find((q:any)=>q.code===o?.serviceName);return q?{...o,estimatedDeliveryTime:term(q),apiDeliveryTime:o.estimatedDeliveryTime??null,deliveryDateDesc:q.deliveryDateDesc??null}:o;});
 for(const q of local)if(!calc.some((o:any)=>o?.serviceName===q.code)&&(q.freeShipping===true||Number.isFinite(Number(q.shippingFeeCent))))
  merged.push({serviceName:q.code,estimatedDeliveryTime:term(q),freightAmount:q.freeShipping===true?0:Number(q.shippingFeeCent),freightCurrency:q.shippingFeeCurrency??'USD',errorCode:0,deliveryDateDesc:q.deliveryDateDesc??null,source:'aliexpress.ds.freight.query'});
 return merged;
}
export function aliExpressMediaUrls(details:any,variant:any){
 const $=cheerio.load(details.descriptionHtml??'');
 const descriptionImages=$('img').toArray().flatMap(el=>['src','data-src','data-original'].map(k=>$(el).attr(k)).filter(Boolean));
 const descriptionVideos=$('video,video source,a[href]').toArray().flatMap(el=>{const url=$(el).attr('src')??$(el).attr('href');return url&&(/\.(mp4|webm)(?:[?#]|$)/i.test(url)||$(el).is('video,source'))?[url]:[];});
 return [...new Set<string>([variant?.imageUrl,...(details.imageUrls??[]),...(details.videoUrls??[]),...descriptionImages,...descriptionVideos].filter(Boolean).flatMap(url=>{try{const u=new URL(url,`https://www.aliexpress.com/item/${details.productId}.html`);return ['https:','http:'].includes(u.protocol)?[u.toString()]:[];}catch{return [];} }))];
}
/**
 * Plik, którego nie da się pobrać na stałe (adres prowadzi do strony odtwarzacza zamiast pliku, 403/404/410,
 * za duży): nie jest „brakującym” materiałem, który blokuje dostawcę — zostaje w uwagach.
 */
export const permanentlyUnavailable=(message:string)=>/nie zwrócił multimedia|HTTP (403|404|410)\b|przekracza limit|pusty/i.test(message);
export async function archiveAliExpressProduct(args:any,ctx:ToolContext){
 const productId=aliId(args.product_id),skuId=aliId(args.sku_id);
 const checkpoint=ctx.checkpointData?.product_id===productId&&ctx.checkpointData?.sku_id===skuId?ctx.checkpointData:{};
 const details=checkpoint.details??(await ali(`/products/${productId}/details`)).data;
 if(String(details.productId)!==productId)throw new KnownToolError('Dane AliExpress wskazują inny produkt.');
 const variant=(details.variants??[]).find((v:any)=>String(v.skuId)===skuId);
 if(!variant)throw new KnownToolError('Wybrany SKU nie należy do pobranego produktu.');
 const urls=aliExpressMediaUrls(details,variant);
 const assets:any[]=[];const missing:any[]=[];
 let detailsAssetId=checkpoint.details_asset_id;
 if(!detailsAssetId)detailsAssetId=(await ctx.saveAsset({bytes:JSON.stringify(details,null,2),name:`aliexpress-${productId}-${skuId}.json`,mimeType:'application/json',kind:'document',metadata:{supplier_product_id:productId,supplier_sku_id:skuId,source:'AliExpress API',authoritative_product:true}})).id;
 const progress=()=>ctx.checkpoint({product_id:productId,sku_id:skuId,details,details_asset_id:detailsAssetId,assets,missing,urls});
 await progress();
 for(const url of urls){
  await ctx.assertActive?.();
  try{
   const prior=(await baza().query("SELECT id FROM app_assets WHERE product_id=$1 AND (source_url=$2 OR metadata->'source_urls' ? $2) ORDER BY created_at LIMIT 1",[ctx.productId,url])).rows[0];
   const saved=prior?await ctx.getAsset(prior.id):(await archiveMedia({url,name:`aliexpress-${productId}-${assets.length+1}`},ctx)).asset;
   const variantIds=(details.variants??[]).filter((v:any)=>v.imageUrl===url).map((v:any)=>String(v.skuId));
   const metadata={supplier_product_ids:[...new Set([...(saved.metadata?.supplier_product_ids??[]),productId])],supplier_sku_ids:[...new Set([...(saved.metadata?.supplier_sku_ids??[]),skuId])],authoritative_product:true,depicted_sku_ids:variantIds,other_variant_only:variantIds.length>0&&!variantIds.includes(skuId)};
   await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[saved.id,JSON.stringify(metadata)]);
   const {absolutePath,...asset}=saved as any;assets.push({...asset,metadata:{...asset.metadata,...metadata},selected_sku_image:url===variant.imageUrl});
  }catch(error){missing.push({url,error:error instanceof Error?error.message:String(error)});}
  await progress();
 }
 // Wariant bez własnego zdjęcia (oferta z jednym wariantem — AliExpress podaje imageUrl=null): produktem jest główne zdjęcie oferty.
 const mainImage=!variant.imageUrl?assets.find(a=>a.mime_type.startsWith('image/')&&(details.imageUrls??[])[0]&&[a.source_url,...(a.metadata?.source_urls??[])].includes(details.imageUrls[0]))??assets.find(a=>a.mime_type.startsWith('image/')):null;
 if(mainImage)mainImage.selected_sku_image=true;
 const selected=assets.find(a=>a.selected_sku_image&&a.mime_type.startsWith('image/'));
 const imageCount=assets.filter(a=>a.mime_type.startsWith('image/')).length;
 const unavailable=missing.filter(m=>permanentlyUnavailable(m.error));const retry=missing.filter(m=>!permanentlyUnavailable(m.error));
 return {archive_version:'aliexpress-product-v1',product_id:productId,sku_id:skuId,details,variant,details_asset_id:detailsAssetId,selected_image_asset_id:selected?.id??null,assets,missing_assets:retry,unavailable_assets:unavailable,available_media_count:urls.length,image_count:imageCount,video_count:assets.filter(a=>a.mime_type.startsWith('video/')).length,ready:!!selected&&imageCount>0&&retry.length===0,checked_at:new Date().toISOString()};
}
async function webSearch(query:string,ctx:ToolContext){
 const url=`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
 const value=await fetchPublic(url,{maxBytes:2000000});const $=cheerio.load(value.bytes.toString());
 const results:any[]=[];$('.result').each((_,el)=>{const a=$(el).find('.result__a');let href=a.attr('href')||'';try{const u=new URL(href,'https://duckduckgo.com');href=u.searchParams.get('uddg')||u.toString();}catch{}if(href.startsWith('http'))results.push({title:a.text(),url:href,snippet:$(el).find('.result__snippet').text()});});
 const asset=await ctx.saveAsset({bytes:value.bytes,name:'search-source.html',mimeType:'text/html',kind:'source',sourceUrl:url,metadata:{query,checked_at:new Date().toISOString()}});
 return {query,source_url:url,snapshot_asset_id:asset.id,results:results.slice(0,12),available:results.length>0,warning:results.length?null:'Wyszukiwarka nie udostępniła wyników. Nie potwierdzono braku kolizji.'};
}
async function checkName(args:any,ctx:ToolContext){
 const name=requiredString(args.name,'name',60);const slug=name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9-]/g,'');
 const domain=typeof args.domain==='string'?args.domain:`${slug}.pl`;if(!/^[a-z0-9-]+\.(pl|com|eu)$/i.test(domain))throw new KnownToolError('Podaj domenę .pl, .com lub .eu.');
 const addresses=await Promise.allSettled([resolve4(domain),resolve6(domain)]);const exists=addresses.some(r=>r.status==='fulfilled'&&r.value.length>0);
 const search=await webSearch(`"${name}" marka sklep znak towarowy`,ctx);
 return {name,domain,dns_exists:exists,domain_availability:'unconfirmed',checked_at:new Date().toISOString(),search,
  name_checks:[{source:'DNS',url:`https://${domain}`,status:exists?'in_use':'unconfirmed',details:exists?'Domena ma DNS.':'Brak DNS nie potwierdza dostępności rejestracji.'},{source:'UPRP',url:'https://ewyszukiwarka.pue.uprp.gov.pl/search/simple-search',status:'manual_check_required',details:'Nie odczytano wyników rejestru znaków.'},{source:'TMview/EUIPO',url:'https://www.tmdn.org/tmview/',status:'manual_check_required',details:'Nie odczytano wyników rejestru znaków.'}]};
}
export async function executeResearchTool(name:string,args:any,ctx:ToolContext,session:any):Promise<any>{
 switch(name){
 case 'get_ad':case 'search_brand_ads':case 'find_brand':case 'inspiration_search':case 'gethookd_niches':return gethookd(name,args,session);
 case 'get_ads':return getAds(args,ctx,session);
 case 'archive_ads_media':return archiveAds(args,ctx,session);
 case 'archive_store': {
  // Przypisany sklep produktu: strona z reklamy źródłowej albo sklep konkurenta (wpisany przez operatorkę, potwierdzony, ustalony przez agenta).
  const requested=new URL(requiredString(args.url,'url'));const product=session.input.product??{};
  const known=new Set([product.landing_page,product.evidence?.competitor_identity?.store_url,competitorIdentity(product).store.url].map(url=>{try{return new URL(String(url)).hostname;}catch{return null;}}).filter(Boolean));
  if(!known.has(requested.hostname))throw new KnownToolError('Archiwizacja sklepu musi zaczynać się od przypisanego sklepu produktu.');
  return archiveStore(args,ctx);
 }
 case 'render_store':return renderStore(args,ctx,session);
 case 'archive_rendered_media':{
  if(!Array.isArray(args.urls)||!args.urls.length||args.urls.length>150||args.urls.some((url:any)=>typeof url!=='string'))throw new KnownToolError('Podaj od 1 do 150 adresów multimediów.');
  const media=[...new Set<string>(args.urls)].map(url=>({url}));
  return archiveMediaCandidates(media,ctx,async(assets,missing_assets)=>{await ctx.checkpoint({rendered_archive:{assets,missing_assets,total:media.length}});});
 }
 case 'fetch_page':return pageData(requiredString(args.url,'url'),ctx);
 case 'archive_media':return archiveMedia(args,ctx);
 case 'aliexpress_image_search': {
  let bytes:Buffer;let operatorPhoto=false;
  if(args.asset_id){const asset=await ctx.getAsset(args.asset_id);if(!asset.mime_type.startsWith('image/'))throw new KnownToolError('Wyszukiwanie wymaga zdjęcia produktu.');operatorPhoto=(asset as any).metadata?.manual_upload===true;bytes=await readFile(asset.absolutePath);}else{const image=await fetchPublic(requiredString(args.image_url,'image_url'),{maxBytes:40*1024*1024});if(!image.mimeType.startsWith('image/'))throw new KnownToolError('Nie pobrano zdjęcia.');bytes=image.bytes;}
  bytes=await zdjecieDoWyszukiwania(bytes);
  if(bytes.length>5000000)throw new KnownToolError('Zdjęcie przekracza 5 MB.');
  const found=await aliImageSearch(bytes,Math.max(1,Math.min(30,Number(args.count)||20)));
  return operatorPhoto?withPhotoCheck(found,bytes):found;
 }
 case 'aliexpress_text_search':return aliTextSearch(requiredString(args.query,'query',400),Math.max(1,Math.min(30,Number(args.count)||20)),Math.max(1,Math.min(5,Number(args.page)||1)));
 case 'aliexpress_variants':{
  const read=await ali(`/products/${aliId(args.product_id)}/variants`);
  // Usunięta aukcja (bez wariantów, tytułu i zdjęć) — mówimy to wprost, nie „brak SKU”.
  return Array.isArray(read.data?.variants)&&!read.data.variants.length?{...read,note:'AliExpress nie zwraca żadnego wariantu tej oferty — aukcja jest najpewniej usunięta albo zablokowana. Nie da się jej zamówić; szukaj tego samego produktu na innych aukcjach.'}:read;
 }
 case 'aliexpress_product_details':return ali(`/products/${aliId(args.product_id)}/details`);
 case 'archive_aliexpress_product':return archiveAliExpressProduct(args,ctx);
 case 'aliexpress_shipping':{
  const origin=args.ship_from_country??'CN';if(!/^[A-Z]{2}$/.test(origin))throw new KnownToolError('Nieprawidłowy kraj magazynu SKU.');
  const country=args.country??'PL';if(!/^[A-Z]{2}$/.test(country))throw new KnownToolError('Nieprawidłowy kraj dostawy.');
  // Agent potrafi zadać dziesiątki zapytań o dostawę tej samej oferty z różnymi magazynami, gdy API daje „90”. Po dwóch
  // odpowiedziach dla SKU (i kraju) oddajemy zapisaną — kolejne pytania nie zmieniają odpowiedzi AliExpress, tylko zjadają kroki agenta.
  const prior=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='aliexpress_shipping' AND status='complete' AND arguments->>'product_id'=$2 AND arguments->>'sku_id'=$3 AND COALESCE(arguments->>'country','PL')=$4 ORDER BY created_at DESC",[ctx.sessionId,String(args.product_id),String(args.sku_id),country]).catch(()=>({rows:[]as any[]}))).rows;
  if(prior.length>=2&&prior[0]?.result)return {...prior[0].result,repeated:true,note:'Dostawę tego SKU sprawdzono już dwa razy — to zapisana odpowiedź AliExpress. „90” bez jednostki oznacza brak terminu w API, nie 90 dni; nie pytaj ponownie, działaj dalej.'};
  return shippingOrNoRoute(String(args.product_id),String(args.sku_id),origin,country);
 }
 case 'compare_listing':return compareListing(args,ctx,session);
 case 'triage_listings':return triageListings(args,ctx,session);
 case 'web_search':return webSearch(requiredString(args.query,'query',200),ctx);
 case 'check_name':return checkName(args,ctx);
 case 'build_page':throw new KnownToolError('Stary generator został wycofany. Wybierz film w nowym kreatorze sklepu.');
 default:throw new KnownToolError('Nieznane narzędzie analizy.');
 }
}
