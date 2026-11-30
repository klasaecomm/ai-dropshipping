import {readFile} from 'node:fs/promises';
import {load} from 'cheerio';
import {baza} from './db';
import {getAsset} from './assets';
import {storeMediaPlan} from './store-media-plan';

// Opinie, polecenia i nawigacja nie są treścią produktu; opinii konkurencji nie przenosimy.
const noise='script,style,noscript,svg,iframe,template,header,footer,nav,form,product-recommendations,[id*="recommendation"],[class*="recommendation"],[class*="related-product"],[class*="review"],[id*="review"],[class*="testimonial"],[class*="loox"],[class*="jdgm"],[class*="yotpo"],[class*="upsell"],[class*="cross-sell"],[aria-hidden="true"]';
const blocks='h1,h2,h3,h4,h5,h6,p,li,dt,dd,summary,blockquote,td,th,figcaption,button,label';
const LIMIT=24000;
// Napisy interfejsu sklepu (galeria, odtwarzacz), nie treść o produkcie.
const chrome=/^(?:skip to .*|open media \d+ in modal|play video|of|\d+|view full details|your browser does not support.*)$/i;

/** Czytelny tekst strony produktu konkurencji, w kolejności z dokumentu i bez powtórzeń. */
export function competitorPageText(html:string){
 const $=load(html);$(noise).remove();
 const root=$('main').length?$('main'):$('body');
 root.find('br').replaceWith('\n');
 root.find(blocks).each((_,node)=>{$(node).append('\n');});
 const seen=new Set<string>();const lines:string[]=[];
 for(const raw of root.text().split('\n')){
  const line=raw.replace(/\s+/g,' ').trim();
  if(line.length<2||seen.has(line)||chrome.test(line))continue;
  seen.add(line);lines.push(line);
 }
 const text=lines.join('\n');
 return text.length>LIMIT?text.slice(0,LIMIT):text;
}

/** Strona produktu konkurencji dla kreatora sklepu: wzorzec informacji, nie materiał do publikacji. */
export async function competitorStore(productId:string,inputUrl:(file:string)=>string){
 const store=(await baza().query("SELECT result FROM app_sessions WHERE product_id=$1 AND stage='store' AND status='completed' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.result;
 // Własny produkt i produkt z Instagrama: wynik „Sklepu” to zdjęcia naszego produktu i oferta AliExpress, nie strona konkurencji.
 if(!store||store.source_mode==='manual_v1')return null;
 let text='',html:string|undefined;
 if(store.snapshot_asset_id)try{html=await readFile((await getAsset(store.snapshot_asset_id,productId)).absolutePath,'utf8');text=competitorPageText(html);}catch{}
 // Główne zdjęcia i filmy produktu z jego strony, bez miniatur i duplikatów rozmiarów (jak w planie mediów sklepu).
 const assets=(await baza().query('SELECT id,name,mime_type,source_url,metadata FROM app_assets WHERE product_id=$1',[productId])).rows;
 const media=storeMediaPlan(store,assets,html).slice(0,40).map((m:any)=>({url:inputUrl(m.asset_id),name:m.name,mime_type:m.mime_type}));
 const preview=/\/api\/assets\/([0-9a-f-]{36})/.exec(String(store.preview_url??''))?.[1];
 return {
  url:store.url??store.store_url??null,
  text,
  media,
  snapshot_url:store.snapshot_asset_id?inputUrl(store.snapshot_asset_id):null,
  preview_url:preview?inputUrl(preview):null,
  note:'Strona produktu konkurencji to zbiór sprawdzonych pomysłów na treści i zdjęcia, nie szablon: o sekcjach decyduje szablon. Wybierz to, co najlepiej pasuje do jego sekcji, resztę pomiń. Treść piszesz od nowa po polsku, zdjęcia robisz własne z faktycznym SKU; nie kopiujesz zdań, nazw, liczb, opinii ani plików.',
 };
}
