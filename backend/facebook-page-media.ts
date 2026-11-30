import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {assetRoot,getAsset} from './assets';
import {appOrigin} from './stage-mcp';
import {KnownToolError} from './types';
import {generateProviderImage,IMAGE_MODEL,PRODUCT_IMAGE_MODEL} from './image-provider';
import {anatomyText,ensureProductAnatomy} from './product-anatomy';
// Grafiki Strony marki na Facebooku: logo jako zdjęcie profilowe, a tło i posty z grafikami pasującymi do miejsca i treści
// (nie surowe zdjęcie SKU z AliExpress i nie litera Facebooka). Agent pisze posty i polecenia obrazów, aplikacja rysuje
// je z logo i zdjęciem SKU jako referencją i przycina do wymiarów miejsca, a agent pobiera plik pod podpisanym adresem.
export type Placement='cover'|'post';
// Tło: 1640×624 (Facebook wyświetla 820×312 na komputerze i przycina boki na telefonie, zdjęcie profilowe zasłania lewy dół).
// Post: 1080×1350 (4:5, największa powierzchnia w kanale bez przycięcia).
export const PLACEMENTS:Record<Placement,{aspect:string;width:number;height:number;rule:string}>={
 cover:{aspect:'16:9',width:1640,height:624,rule:'Facebook Page cover photo: a wide, calm brand banner. It will be cropped to a 2.63:1 strip, so keep every important element inside the central band (middle 60% of the width, middle 70% of the height); the lower-left corner is covered by the profile photo, keep it empty. No logo (the profile photo shows it), no small text, no prices, no badges, no borders; at most one short headline.'},
 post:{aspect:'4:5',width:1080,height:1350,rule:'Facebook feed post image, portrait 4:5. It must illustrate exactly this post: the same situation, benefit and mood as the post text. Keep the main subject and any text away from the outer 6% margin. No prices, discounts or fake reviews.'},
};
// Limit na przebieg: kilka prób tła i postów na wypadek odrzuconej grafiki, nie bez końca.
export const IMAGE_LIMITS:Record<Placement,number>={cover:3,post:9};
const secret=()=>process.env.APP_SESSION_SECRET||'';
const token=(runId:string,imageId:string)=>createHmac('sha256',secret()).update(`facebook-page-image:${runId}:${imageId}`).digest('base64url');
export const pageImageUrl=(runId:string,imageId:string)=>`${appOrigin()}/api/facebook-page/${runId}/image/${imageId}?t=${token(runId,imageId)}`;
const sha=(v:string)=>createHash('sha256').update(v).digest();

function fit(input:Buffer,width:number,height:number){
 return new Promise<Buffer>((resolve,reject)=>{
  const p=spawn('ffmpeg',['-v','error','-i','pipe:0','-frames:v','1','-vf',`scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,'-q:v','2','-f','image2pipe','-c:v','mjpeg','pipe:1']);
  const out:Buffer[]=[],err:Buffer[]=[];p.stdout.on('data',c=>out.push(c));p.stderr.on('data',c=>err.push(c));p.on('error',reject);
  p.on('close',code=>code===0&&out.length?resolve(Buffer.concat(out)):reject(new Error(Buffer.concat(err).toString().slice(0,200)||`ffmpeg ${code}`)));
  p.stdin.on('error',()=>{});p.stdin.end(input);
 });
}
async function reference(productId:string,assetId:string|null){
 if(!assetId)return null;
 const a=await getAsset(assetId,productId).catch(()=>null);if(!a)return null;
 return {bytes:await readFile(a.absolutePath),mimeType:String(a.mime_type)};
}
/** Grafika miejsca na Stronie: logo (zawsze) i zdjęcie SKU (gdy widać produkt) jako referencje, potem przycięcie do wymiarów.
 *  Z produktem — karta budowy z researchu (product-anatomy.ts) przed sceną i zdjęcie produktu w użyciu z karty jako referencja, jak
 *  w sklepie i reklamach; bez karty model rysuje budowę produktu z samego opisu i myli jego elementy. */
export async function generatePageImage(o:{runId:string;productId:string;placement:Placement;prompt:string;showProduct:boolean;productState?:'in_use'|'stored'|null;logoAssetId:string;productAssetId:string|null;brand:string}){
 const spec=PLACEMENTS[o.placement];if(!spec)throw new KnownToolError('placement: cover albo post.');
 const prompt=String(o.prompt??'').trim();if(prompt.length<20)throw new KnownToolError('prompt: opisz scenę (co najmniej 20 znaków).');
 const used=Number((await baza().query('SELECT count(*)::int AS n FROM facebook_page_images WHERE run_id=$1 AND placement=$2',[o.runId,o.placement])).rows[0].n);
 if(used>=IMAGE_LIMITS[o.placement])throw new KnownToolError(`Limit grafik „${o.placement}” w tym przebiegu (${IMAGE_LIMITS[o.placement]}) wyczerpany — użyj już narysowanych.`);
 const logo=await reference(o.productId,o.logoAssetId),product=o.showProduct?await reference(o.productId,o.productAssetId):null;
 if(o.showProduct&&!product)throw new KnownToolError('Produkt nie ma zdjęcia wybranego SKU — narysuj grafikę bez produktu (show_product=false).');
 const card=product?await ensureProductAnatomy(o.productId):null;
 const usageId=card?.usage_reference_asset_ids.find(id=>id!==o.productAssetId)??null,usage=usageId?await reference(o.productId,usageId):null;
 // Scena użycia: pierwszą referencją jest zdjęcie produktu w użyciu z karty, nie zdjęcie wariantu (zdjęcie SKU pokazuje
 // produkt schowany i model kopiował z niego przy zbliżeniu końcówkę w klipsie, choć wąż był już na wentylu). Schowany albo zestaw — SKU.
 const inUse=!!usage&&o.productState!=='stored';
 const refs=inUse?[usage!,product!,...(logo?[logo]:[])]:[...(product?[product]:[]),...(usage?[usage]:[]),...(logo?[logo]:[])];
 const order=inUse?['The first attached photo shows the exact product in use: show it in this state — the same shape, parts and connections, nothing in its storage position. The second attached photo is the same product for colours and surface details only; it may show it stored, so take no positions of parts from it.']
  :product?['The first attached photo is the exact product: show it exactly like this (shape, colours, details), never a different device.',...(usage?['Reference 2 shows the real product in use: copy how it is held and connected.']:[])]:[];
 const full=[...(card?[anatomyText(card),'']:[]),prompt,'',spec.rule,
  `Brand: ${o.brand}. The attached logo is the brand identity: use its colours and style${o.placement==='post'?'; it may appear small and only if the scene naturally allows it':''}.`,
  ...order,...(product?['Reference photos may carry another brand\'s logo or captions: never reproduce their text or logos.']:[])].join('\n');
 const image=await generateProviderImage(full,spec.aspect,refs,product?PRODUCT_IMAGE_MODEL:IMAGE_MODEL);
 const bytes=await fit(Buffer.from(image.bytes),spec.width,spec.height);
 const id=randomUUID(),key=`facebook-pages/${id}.jpg`;
 await mkdir(path.join(assetRoot(),'facebook-pages'),{recursive:true});
 await writeFile(path.join(assetRoot(),key),bytes,{flag:'wx',mode:0o600});
 await baza().query('INSERT INTO facebook_page_images(id,run_id,placement,prompt,storage_key,sha256,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
  [id,o.runId,o.placement,prompt.slice(0,4000),key,createHash('sha256').update(bytes).digest('hex'),spec.width,spec.height]);
 return {image_id:id,placement:o.placement,width:spec.width,height:spec.height,url:pageImageUrl(o.runId,id),file_name:`${o.placement}-${id.slice(0,8)}.jpg`,anatomy:!!card};
}
/** Grafiki narysowane dla tego produktu we wcześniejszych przebiegach (przebieg padł na wgrywaniu po narysowaniu
 *  tła i trzech postów) — z adresem podpisanym dla bieżącego przebiegu, żeby agent użył ich zamiast rysować od nowa. */
export async function previousPageImages(runId:string){
 const rows=(await baza().query(`SELECT i.id,i.placement,i.prompt,i.created_at FROM facebook_page_images i JOIN facebook_page_runs r ON r.id=i.run_id
  WHERE r.product_id=(SELECT product_id FROM facebook_page_runs WHERE id=$1) AND i.run_id<>$1 ORDER BY i.created_at DESC LIMIT 12`,[runId])).rows;
 return rows.map((r:any)=>({image_id:r.id,placement:r.placement,prompt:r.prompt,url:pageImageUrl(runId,r.id),file_name:`${r.placement}-${String(r.id).slice(0,8)}.jpg`}));
}
/** Pobranie grafiki przez agenta na VM: podpisany adres przypięty do przebiegu; grafika z tego albo wcześniejszego przebiegu tego samego produktu. */
export async function servePageImage(req:Request,runId:string,imageId:string){
 if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405});
 const t=new URL(req.url).searchParams.get('t')??'';
 if(!t||!secret()||!timingSafeEqual(sha(t),sha(token(runId,imageId))))return Response.json({error:'Brak dostępu'},{status:401});
 const row=(await baza().query(`SELECT i.storage_key FROM facebook_page_images i JOIN facebook_page_runs r ON r.id=i.run_id
  WHERE i.id=$1 AND r.product_id=(SELECT product_id FROM facebook_page_runs WHERE id=$2)`,[imageId,runId])).rows[0];
 if(!row)return new Response(null,{status:404});
 try{const bytes=await readFile(path.join(assetRoot(),row.storage_key));
  return new Response(req.method==='HEAD'?null:bytes,{headers:{'content-type':'image/jpeg','content-length':String(bytes.length),'cache-control':'private,no-store'}});}
 catch{return new Response(null,{status:404});}
}
