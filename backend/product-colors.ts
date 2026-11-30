import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baza } from './db';
import { getAsset,saveAsset } from './assets';
import { fetchPublic } from './network';
import { KnownToolError } from './types';

// Kolory produktu: kreacje i strony powstają z opcjami kolorystycznymi, z wyborem przy
// kreacji na podstawie oferty AliExpress i z opcją mixu kolorów. Kolory to warianty TEJ SAMEJ oferty AliExpress, które
// różnią się tylko kolorem. Sprzedawcy wpisują pod właściwością „Color” (14) także wzory, ilości, modele i rozmiary, więc
// serwer tylko proponuje kolory (ta sama reszta cech, ta sama ilość/rozmiar w nazwie, cena ±10%, dostępny, ze zdjęciem),
// a operator poprawia listę w zakładce AliExpress. Kreacja pokazuje kolor główny, inny kolor z listy albo mix 2–4 kolorów.
const exec=promisify(execFile);
export const COLOR_POLICY='product-colors-v1';
const COLOR_PROP='14';
export const MAX_COLORS=12,MIX_MAX=4;
const PRICE_TOLERANCE=0.1;
const IMAGE=/^image\/(png|jpeg|webp)$/;

export type OfferVariant={sku_id:string;label:string;image_url:string|null;price:number|null;currency:string|null;stock:number|null;saleable:boolean|null;props:Record<string,string>};
export type ColorVariant=OfferVariant&{main:boolean;suggested:boolean;selectable:boolean;reason:string|null};
export type ProductColor={sku_id:string;label:string;image_url:string|null;image_asset_id:string|null;price:number|null;currency:string|null;main:boolean};
export type CreativeVariant={policy:typeof COLOR_POLICY;mode:'single'|'mix';offer_product_id:string;main_sku_id:string;sku_ids:string[];labels:string[];image_asset_ids:string[];image_asset_id:string};

/** „14:173;200007763:201336100” → {14:'173',200007763:'201336100'}; własna nazwa po „#” nie zmienia wartości. */
export function skuProps(attr:unknown){
 const out:Record<string,string>={};
 for(const part of String(attr??'').split(';')){const i=part.indexOf(':');if(i<=0)continue;const k=part.slice(0,i).trim(),v=part.slice(i+1).split('#')[0].trim();if(k&&v)out[k]=v;}
 return out;
}
const num=(v:unknown)=>{if(v==null||v==='')return null;const n=typeof v==='string'?Number(v.replace(',','.')):Number(v);return Number.isFinite(n)?n:null;};
/** Wszystkie SKU oferty: pełne dane z details (z skuAttr), uzupełnione listą aliexpress_variants. */
export function offerVariants(selected:any):OfferVariant[]{
 const seen=new Map<string,OfferVariant>();
 for(const v of [...(Array.isArray(selected?.details?.variants)?selected.details.variants:[]),...(Array.isArray(selected?.variants)?selected.variants:[])]){
  const id=String(v?.skuId??v?.sku_id??'').trim();if(!/^\d{1,30}$/.test(id)||seen.has(id))continue;
  seen.set(id,{sku_id:id,label:String(v.label??v.skuAttr??'').trim().slice(0,160),image_url:typeof v.imageUrl==='string'&&/^https?:\/\//.test(v.imageUrl)?v.imageUrl:null,
   price:num(v.offerSalePrice),currency:v.currency?String(v.currency):null,stock:num(v.stock),saleable:typeof v.saleable==='boolean'?v.saleable:null,props:skuProps(v.skuAttr)});
 }
 return [...seen.values()];
}
// Ilość, rozmiar i zestaw w nazwie wariantu („30x10cm”, „2 Pcs”, „Pack of 4”): różne oznaczają inny produkt, nie kolor.
const SIZE=/\d+(?:[.,]\d+)?(?:\s*[x×*]\s*\d+(?:[.,]\d+)?)*\s*(?:cm|mm|ml|kg|mah|inch|in|pcs|pc|pieces|piece|szt|pack|sets?|m|l|g|w|v)\b|pack\s*of\s*\d+/gi;
const sizeKey=(label:string)=>[...new Set((label.toLowerCase().match(SIZE)??[]).map(t=>t.replace(/\s+/g,'')))].sort().join('|');
const restKey=(v:OfferVariant)=>Object.entries(v.props).filter(([k])=>k!==COLOR_PROP).map(([k,x])=>`${k}:${x}`).sort().join(';');
const available=(v:OfferVariant)=>v.saleable!==false&&v.stock!==0&&v.price!=null;
/** Warianty oferty względem wybranego SKU: propozycja kolorów i powód, gdy wariant nie jest proponowany. Główny SKU pierwszy. */
export function colorVariants(selected:any):ColorVariant[]{
 const all=offerVariants(selected),main=all.find(v=>v.sku_id===String(selected?.sku_id??''));
 if(!main)return [];
 const taken=new Set([main.props[COLOR_PROP]??'']);
 const rows=all.map(v=>{
  if(v===main)return {...v,main:true,suggested:true,selectable:true,reason:null};
  const selectable=available(v)&&!!v.image_url;
  const reason=!available(v)?'Niedostępny na AliExpress':!v.image_url?'Bez zdjęcia wariantu'
   :!(COLOR_PROP in v.props)||!(COLOR_PROP in main.props)?'To nie jest wariant koloru'
   :restKey(v)!==restKey(main)?'Inna wysyłka, rozmiar albo zestaw'
   :taken.has(v.props[COLOR_PROP])?'Ten sam kolor co inny wariant'
   :sizeKey(v.label)!==sizeKey(main.label)?'Inny rozmiar albo ilość'
   :main.price!=null&&Math.abs(v.price!-main.price)>main.price*PRICE_TOLERANCE?'Inna cena — zwykle inny model albo zestaw':null;
  if(!reason)taken.add(v.props[COLOR_PROP]);
  return {...v,main:false,suggested:!reason,selectable,reason};
 });
 return [rows.find(r=>r.main)!,...rows.filter(r=>!r.main&&r.suggested),...rows.filter(r=>!r.main&&!r.suggested)];
}
/** Wybór operatora (gdy dotyczy tej samej oferty i tego samego głównego SKU), inaczej propozycja serwera. */
export async function colorChoice(productId:string,selected:any){
 const variants=colorVariants(selected);if(!variants.length)return {variants,chosen:[] as string[],source:'none' as const,updated_at:null};
 const row=(await baza().query('SELECT * FROM product_color_choices WHERE product_id=$1',[productId])).rows[0];
 const main=variants[0];const ok=(id:string)=>variants.some(v=>v.sku_id===id&&v.selectable);
 const saved=row&&row.offer_product_id===String(selected.product_id)&&row.main_sku_id===main.sku_id?(row.sku_ids as string[]).filter(ok):null;
 const chosen=[...new Set([main.sku_id,...(saved??variants.filter(v=>v.suggested).map(v=>v.sku_id))])].slice(0,MAX_COLORS);
 return {variants,chosen,source:saved?'operator' as const:'suggested' as const,updated_at:row?.updated_at??null};
}
async function archivedImage(productId:string,url:string|null){
 if(!url)return null;
 return (await baza().query("SELECT id FROM app_assets WHERE product_id=$1 AND kind='source' AND mime_type ~ '^image/(png|jpeg|webp)$' AND (source_url=$2 OR metadata->'source_urls' ? $2) ORDER BY created_at LIMIT 1",[productId,url])).rows[0]?.id??null;
}
/** Kolory produktu w kolejności wyboru: główny SKU ma zawsze swoje definitywne zdjęcie z dostawcy. */
export async function productColors(productId:string,selected:any){
 const choice=await colorChoice(productId,selected);
 const colors:ProductColor[]=[];
 for(const id of choice.chosen){
  const v=choice.variants.find(x=>x.sku_id===id)!;
  colors.push({sku_id:v.sku_id,label:v.label,image_url:v.image_url,image_asset_id:v.main?selected.selected_image_asset_id??null:await archivedImage(productId,v.image_url),price:v.price,currency:v.currency,main:v.main});
 }
 return {offer_product_id:String(selected?.product_id??''),main_sku_id:choice.variants[0]?.sku_id??null,...choice,colors};
}
export async function latestSupplier(productId:string){
 const row=(await baza().query("SELECT id,result->'selected_product' AS selected FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
 return row?.selected?.ready===true?{session_id:String(row.id),selected:row.selected}:null;
}
/** Zdjęcia kolorów spoza archiwum dostawcy pobieramy z AliExpress (bez kosztu) i opisujemy, który SKU pokazują. */
export async function ensureColorImages(productId:string,sessionId:string,selected:any,colors:ProductColor[]){
 const main=String(selected.sku_id);
 for(const c of colors){
  if(c.image_asset_id)continue;
  if(!c.image_url)throw new KnownToolError(`Kolor „${c.label}” nie ma zdjęcia na AliExpress.`);
  let value;try{value=await fetchPublic(c.image_url,{maxBytes:15*1024*1024});}catch(e){throw new KnownToolError(`Nie pobrano zdjęcia koloru „${c.label}” z AliExpress: ${e instanceof Error?e.message:String(e)}`);}
  if(value.status<200||value.status>=300||!IMAGE.test(value.mimeType))throw new KnownToolError(`AliExpress nie zwrócił zdjęcia koloru „${c.label}” (HTTP ${value.status}, ${value.mimeType}).`);
  const asset=await saveAsset(productId,sessionId,{bytes:value.bytes,name:`aliexpress-${selected.product_id}-${c.sku_id}-kolor`,mimeType:value.mimeType,kind:'source',sourceUrl:c.image_url,metadata:{source_urls:[c.image_url],fetched_at:new Date().toISOString(),rights:'internal_analysis_only'}});
  const m=asset.metadata??{};const depicted=[...new Set([...(m.depicted_sku_ids??[]),c.sku_id])];
  await baza().query('UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1',[asset.id,JSON.stringify({supplier_product_ids:[...new Set([...(m.supplier_product_ids??[]),String(selected.product_id)])],supplier_sku_ids:[...new Set([...(m.supplier_sku_ids??[]),c.sku_id])],depicted_sku_ids:depicted,other_variant_only:!depicted.includes(main),authoritative_product:true,color_option:true})]);
  c.image_asset_id=asset.id;
 }
 return colors;
}
/** Zapis listy kolorów z panelu: wyłącznie dostępne warianty tej oferty ze zdjęciem; główny SKU zawsze jest na liście. */
export async function saveProductColors(productId:string,skuIds:unknown){
 const supplier=await latestSupplier(productId);if(!supplier)throw new KnownToolError('Najpierw wybierz produkt na AliExpress.');
 const variants=colorVariants(supplier.selected);if(!variants.length)throw new KnownToolError('Brak wariantów wybranej oferty AliExpress.');
 const ids=Array.isArray(skuIds)?[...new Set(skuIds.map(String))]:[];
 const bad=ids.filter(id=>!variants.some(v=>v.sku_id===id&&v.selectable));
 if(bad.length)throw new KnownToolError('Wybierz wyłącznie dostępne warianty tej oferty ze zdjęciem.');
 const chosen=[...new Set([variants[0].sku_id,...ids])];if(chosen.length>MAX_COLORS)throw new KnownToolError(`Najwyżej ${MAX_COLORS} kolorów.`);
 await baza().query(`INSERT INTO product_color_choices(product_id,offer_product_id,main_sku_id,sku_ids) VALUES($1,$2,$3,$4::jsonb)
  ON CONFLICT(product_id) DO UPDATE SET offer_product_id=EXCLUDED.offer_product_id,main_sku_id=EXCLUDED.main_sku_id,sku_ids=EXCLUDED.sku_ids,updated_at=now()`,[productId,String(supplier.selected.product_id),variants[0].sku_id,JSON.stringify(chosen)]);
 const view=await productColors(productId,supplier.selected);
 await ensureColorImages(productId,supplier.session_id,supplier.selected,view.colors);
 return view;
}
/** Plansza mixu: zdjęcia wybranych kolorów obok siebie na białym tle (bez podpisów — tekst trafiłby na kreację). */
export async function colorBoard(productId:string,sessionId:string,colors:ProductColor[]){
 const dir=await mkdtemp(join(tmpdir(),'kolory-'));
 try{
  const inputs:string[]=[];for(const c of colors)inputs.push('-i',(await getAsset(c.image_asset_id!,productId)).absolutePath);
  const tile=768,n=colors.length;
  const tiles=colors.map((_,i)=>`[${i}:v]scale=${tile-32}:${tile-32}:force_original_aspect_ratio=decrease,pad=${tile}:${tile}:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1,format=rgb24[t${i}]`).join(';');
  const layout=n===4?'[t0][t1][t2][t3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]':`${colors.map((_,i)=>`[t${i}]`).join('')}hstack=inputs=${n}[out]`;
  await exec('ffmpeg',['-y','-v','error',...inputs,'-filter_complex',`${tiles};${layout}`,'-map','[out]','-frames:v','1','-c:v','png','plansza.png'],{cwd:dir,timeout:60000,maxBuffer:500000});
  const bytes=await readFile(join(dir,'plansza.png'));
  const asset=await saveAsset(productId,sessionId,{bytes,name:`plansza-kolorow-${colors.map(c=>c.sku_id.slice(-6)).join('-')}.png`,mimeType:'image/png',kind:'source',
   metadata:{purpose:'color_board',color_board:true,sku_ids:colors.map(c=>c.sku_id),labels:colors.map(c=>c.label),image_asset_ids:colors.map(c=>c.image_asset_id),depicted_sku_ids:colors.map(c=>c.sku_id),authoritative_product:true}});
  return String(asset.id);
 }finally{await rm(dir,{recursive:true,force:true});}
}
/** Kolor zlecenia kreacji: null = kolor główny (dotychczasowe zachowanie). Mix tylko dla obrazów. */
export async function creativeVariantFor(productId:string,supplier:{session_id:string;selected:any},skuIds:string[],o:{video:boolean}):Promise<CreativeVariant|null>{
 const view=await productColors(productId,supplier.selected);
 const ids=[...new Set(skuIds.map(String))];
 if(!ids.length||ids.some(id=>!view.colors.some(c=>c.sku_id===id)))throw new KnownToolError('Tego koloru nie ma na liście kolorów produktu. Dodaj go w zakładce AliExpress („Kolory produktu”).');
 if(ids.length===1&&ids[0]===view.main_sku_id)return null;
 if(ids.length>MIX_MAX)throw new KnownToolError(`Mix to najwyżej ${MIX_MAX} kolory.`);
 if(ids.length>1&&o.video)throw new KnownToolError('Mix kolorów działa przy zdjęciach. Film zrób w jednym kolorze.');
 const chosen=ids.map(id=>view.colors.find(c=>c.sku_id===id)!);
 await ensureColorImages(productId,supplier.session_id,supplier.selected,chosen);
 const board=chosen.length>1?await colorBoard(productId,supplier.session_id,chosen):null;
 return {policy:COLOR_POLICY,mode:board?'mix':'single',offer_product_id:view.offer_product_id,main_sku_id:view.main_sku_id!,sku_ids:ids,labels:chosen.map(c=>c.label),image_asset_ids:chosen.map(c=>c.image_asset_id!),image_asset_id:board??chosen[0].image_asset_id!};
}
export const creativeVariantOf=(s:any):CreativeVariant|null=>{const v=s?.input?.options?.creative_variant;return v?.policy===COLOR_POLICY&&Array.isArray(v.sku_ids)&&v.sku_ids.length&&v.image_asset_id?v:null;};
/** Zasada koloru dla autora i odbioru kreacji (część danych produktu w kontekście sesji). */
export function colorBrief(v:CreativeVariant){
 return v.mode==='single'
  ?{mode:'single',colour:v.labels[0],sku_id:v.sku_ids[0],rule:'Operator wybrał ten kolor produktu do tej kreacji. Zdjęcie produktu (referencja SKU) pokazuje dokładnie ten kolor: produkt na kreacji ma ten kolor, inne kolory oferty nie występują.'}
  :{mode:'mix',colours:v.labels,sku_ids:v.sku_ids,rule:`Operator wybrał mix kolorów do tej kreacji. Zdjęcie produktu (referencja SKU) to plansza z tym samym produktem w kolorach, od lewej: ${v.labels.join(', ')}. Pokaż ten produkt w kilku z tych kolorów: każdy egzemplarz dokładnie w jednym kolorze z planszy, kształt, części, proporcje i oznaczenia identyczne jak na planszy. W tym zleceniu różne kolory egzemplarzy nie są usterką; każda inna różnica nadal jest. Nie wymyślaj kolorów spoza planszy. W poleceniu dla generatora obrazu napisz to wprost po angielsku (colour mix: units differ only in colour, exactly as on the colour board).`};
}
/**
 * Produkt widziany przez kreację: wybrany kolor zastępuje wariant, definitywne zdjęcie i sku_id; mix pokazuje planszę.
 * Dane researchu i ich aktualność dalej liczymy z input.previous.supplier.selected_product (ten widok ich nie zmienia).
 * video: film przyjmuje jedno zdjęcie produktu, więc mix daje w nim pierwszy wybrany kolor.
 */
export function creativeSelected(s:any,o:{video?:boolean}={}){
 const selected=s?.input?.previous?.supplier?.selected_product;const v=creativeVariantOf(s);
 if(!selected||!v)return selected;
 const single=v.mode==='single'||o.video===true;
 const sku=single?v.sku_ids[0]:String(selected.sku_id);
 const raw=(Array.isArray(selected.details?.variants)?selected.details.variants:[]).find((x:any)=>String(x.skuId)===sku);
 return {...selected,sku_id:sku,variant:single?(raw??{skuId:sku,label:v.labels[0]}):{...selected.variant,label:v.labels.join(' + ')},
  selected_image_asset_id:single?v.image_asset_ids[0]:v.image_asset_id,creative_variant:colorBrief(single?{...v,mode:'single',sku_ids:[v.sku_ids[0]],labels:[v.labels[0]],image_asset_ids:[v.image_asset_ids[0]],image_asset_id:v.image_asset_ids[0]}:v)};
}
/** Zdjęcia AliExpress, które wolno pokazać obok wybranego koloru: ogólne (bez przypisanego SKU) albo przedstawiające ten kolor. */
export function fitsCreativeColor(v:CreativeVariant,metadata:any,o:{video?:boolean}={}){
 const depicted:string[]=Array.isArray(metadata?.depicted_sku_ids)?metadata.depicted_sku_ids.map(String):[];
 if(metadata?.color_board)return false;
 const wanted=v.mode==='single'||o.video?[v.sku_ids[0]]:v.sku_ids;
 return !depicted.length||depicted.some(id=>wanted.includes(id));
}
/** Zdanie dla generatora obrazu (po angielsku), dopisywane do polecenia grafiki tej kreacji. */
export function colorPromptLine(s:any){
 const v=creativeVariantOf(s);if(!v)return '';
 return v.mode==='single'
  ?`\nProduct colour for this ad: exactly the colour shown in the product reference photo (${v.labels[0]}); show no other colour of the product.`
  :`\nColour mix for this ad: the product reference is a board showing the same product in these colours, left to right: ${v.labels.join(', ')}. Show our product in several of these colours — each unit exactly one colour from the board, with identical shape, parts, proportions and markings. Units differing only in colour is intended here; never invent other colours.`;
}
