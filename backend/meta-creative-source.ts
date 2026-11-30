import {ensureFile} from './store-object-files';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {z} from 'zod';
import {baza} from './db';
import {assetRoot} from './assets';
// Źródło plików kreacji dla meta-ads-exchange (kontrakt meta-creative-source v1 ze starej apki): exchange przy starcie
// kampanii pyta o opis (describe) i bajty (content) kreacji wskazanej w libraryAssets. Kreacje nowej apki to pliki
// app_assets (kind=generated) produktu; renderUrl to /api/assets/<id>. Kreacji, których tu nie ma, szukamy w starej apce
// (META_CREATIVE_SOURCE_LEGACY_URL), więc przełączenie exchange na to źródło niczego nie psuje.
const MIME:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'};
const IMAGE_MAX=30*1024*1024,VIDEO_MAX=256*1024*1024;
const request=z.object({version:z.literal(1),action:z.enum(['describe','content']),productId:z.string().uuid(),creativeId:z.string().uuid(),
 expectedRenderUrl:z.string().min(1).max(4096),checksum:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
const fail=(status:number,error:string)=>Response.json({error},{status,headers:{'cache-control':'no-store'}});
export const creativeRenderUrl=(assetId:string)=>`/api/assets/${assetId}`;
export function creativeSourceKey(secret:string){return createHmac('sha256',secret).update('meta-creative-source:v1').digest('hex');}
function authorized(req:Request,secret:string){
 const given=Buffer.from(req.headers.get('x-creative-source-key')??''),expected=Buffer.from(creativeSourceKey(secret));
 return given.length===expected.length&&timingSafeEqual(given,expected);
}
async function legacy(text:string,key:string){
 const url=process.env.META_CREATIVE_SOURCE_LEGACY_URL;if(!url)return fail(404,'Nie znaleziono kreacji.');
 const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json','x-creative-source-key':key},body:text,redirect:'manual',signal:AbortSignal.timeout(110_000)});
 const headers=new Headers({'cache-control':'no-store'});
 for(const h of ['content-type','content-length','x-creative-sha256'])if(r.headers.get(h))headers.set(h,r.headers.get(h)!);
 return new Response(r.body,{status:r.status,headers});
}
export async function creativeSource(req:Request):Promise<Response>{
 if(req.method!=='POST')return new Response(null,{status:405});
 const secret=process.env.META_CREATIVE_SOURCE_KEY??'';
 if(secret.length<32)return fail(503,'Źródło kreacji nie jest skonfigurowane.');
 if(!authorized(req,secret))return fail(401,'Brak dostępu.');
 const text=await req.text();if(text.length>16_384)return fail(413,'Żądanie jest zbyt duże.');
 let input:z.infer<typeof request>;try{input=request.parse(JSON.parse(text));}catch{return fail(400,'Nieprawidłowe żądanie.');}
 const row=(await baza().query("SELECT id,mime_type,size_bytes,sha256,storage_key FROM app_assets WHERE id=$1 AND product_id=$2 AND kind='generated'",[input.creativeId,input.productId])).rows[0];
 if(!row)return legacy(text,req.headers.get('x-creative-source-key')!);
 if(input.expectedRenderUrl!==creativeRenderUrl(row.id))return fail(409,'Kreacja zmieniła się od przygotowania kampanii.');
 const mimeType=String(row.mime_type).split(';')[0].trim().toLowerCase(),ext=MIME[mimeType],size=Number(row.size_bytes),video=mimeType.startsWith('video/');
 if(!ext)return fail(422,'Meta nie przyjmie tego formatu pliku.');
 if(!(size>0)||size>(video?VIDEO_MAX:IMAGE_MAX))return fail(413,'Plik kreacji jest za duży dla Meta.');
 if(input.action==='describe')return Response.json({version:1,productId:input.productId,creativeId:input.creativeId,checksum:row.sha256,sizeBytes:size,
  mimeType,type:video?'VIDEO':'IMAGE',originalFilename:`${input.creativeId}.${ext}`},{headers:{'cache-control':'no-store'}});
 if(input.checksum&&input.checksum!==row.sha256)return fail(409,'Kreacja zmieniła się od przygotowania kampanii.');
 const stream=Readable.toWeb(createReadStream(await ensureFile(row.storage_key,row.sha256))) as ReadableStream;
 return new Response(stream,{headers:{'content-type':mimeType,'content-length':String(size),'x-creative-sha256':row.sha256,'cache-control':'no-store'}});
}
