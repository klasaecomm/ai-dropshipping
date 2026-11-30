import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, access, rename, open, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { baza } from './db';
import type { Asset, ToolContext } from './types';
import { byteRange } from './byte-range';
import { ensureFile, persistObject } from './store-object-files';
export const assetRoot = () => resolve(process.env.ASSET_DIR??'/data/assets');
export function publicAsset(row:any): Asset { const {storage_key,sha256,...data}=row;return {...data,size_bytes:Number(data.size_bytes),url:`/api/assets/${row.id}`}; }
/** db — połączenie transakcji, gdy czyta je kod pod blokadą (bez drugiego połączenia z puli). */
export async function getAsset(id:string,productId?:string,db:{query:(sql:string,args?:any[])=>Promise<any>}=baza()) {
  const {rows} = await db.query('SELECT * FROM app_assets WHERE id=$1'+(productId?' AND product_id=$2':''),productId?[id,productId]:[id]);
  if(!rows[0]) throw new Error('Nie znaleziono pliku produktu.');
  // Plik trzymany tylko w kubełku (S3 jako główny magazyn) wraca na dysk przed odczytem, sprawdzony SHA256 z bazy.
  const absolutePath=await ensureFile(rows[0].storage_key,rows[0].sha256);
  await access(absolutePath);
  return {...publicAsset(rows[0]),absolutePath};
}
export async function saveAsset(productId:string,sessionId:string|null,input:Parameters<ToolContext['saveAsset']>[0]) {
  const bytes=typeof input.bytes==='string'?Buffer.from(input.bytes):Buffer.from(input.bytes);
  if(!bytes.length || bytes.length>120*1024*1024) throw new Error('Plik pusty lub przekracza limit 120 MB.');
  const sha=createHash('sha256').update(bytes).digest('hex');
  const prior=await baza().query('SELECT * FROM app_assets WHERE product_id=$1 AND kind=$2 AND sha256=$3',[productId,input.kind,sha]);
  if(prior.rows[0]) {
    await access(await ensureFile(prior.rows[0].storage_key,prior.rows[0].sha256));
    if(input.sourceUrl){const updated=await baza().query(`UPDATE app_assets SET metadata=jsonb_set(metadata,'{source_urls}',
      (SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements(COALESCE(metadata->'source_urls','[]'::jsonb)||jsonb_build_array($2::text))),true)
      WHERE id=$1 RETURNING *`,[prior.rows[0].id,input.sourceUrl]);return publicAsset(updated.rows[0]);}
    return publicAsset(prior.rows[0]);
  }
  await mkdir(assetRoot(),{recursive:true});
  const storageKey=`${randomUUID()}-${sha.slice(0,16)}`;
  await writeFile(join(assetRoot(),storageKey),bytes,{flag:'wx',mode:0o600});
  persistObject(storageKey,bytes,{sha256:sha,contentType:input.mimeType});
  const {rows}=await baza().query(`INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,source_url,metadata)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(product_id,kind,sha256) DO UPDATE SET sha256=EXCLUDED.sha256 RETURNING *`,[productId,sessionId,input.kind,input.name.slice(0,180),input.mimeType,bytes.length,sha,storageKey,input.sourceUrl??null,input.metadata??{}]);
  return publicAsset(rows[0]);
}
export function toolContext(session:any,call:any):ToolContext {
  return {sessionId:session.id,productId:session.product_id,callId:call.id,checkpointData:call.provider_checkpoint??undefined,market:session.input?.market??null,
    saveAsset:(input)=>saveAsset(session.product_id,session.id,input),getAsset:(id)=>getAsset(id,session.product_id),
    getVideoJob:async(operationId)=>{const {rows}=await baza().query("SELECT c.provider_checkpoint FROM app_calls c JOIN app_sessions s ON s.id=c.session_id WHERE s.product_id=$1 AND c.provider_checkpoint->>'operation_id'=$2 ORDER BY c.created_at DESC LIMIT 1",[session.product_id,operationId]);return rows[0]?.provider_checkpoint??null;},
    checkpoint:async(data)=>{await baza().query('UPDATE app_calls SET provider_checkpoint=COALESCE(provider_checkpoint,\'{}\') || $2::jsonb WHERE id=$1',[call.id,JSON.stringify(data)]);},
  };
}
/**
 * Miniatury zdjęć (wydajność: lista ładowała 46 zdjęć po ~430 KB, żeby pokazać je w 38 px): /api/assets/:id?w=160
 * zwraca zmniejszone zdjęcie (WebP, bez ffmpeg z WebP — PNG), robione raz i trzymane w katalogu tymczasowym poda. Plik produktu
 * pod danym id się nie zmienia (zapis z flagą wx), więc przeglądarka może trzymać miniaturę długo.
 */
export const THUMB_WIDTHS=[96,160,320,640];
const thumbDir=()=>process.env.THUMB_DIR??join(tmpdir(),'dropshipping-thumbs');
const run=promisify(execFile);
const thumbJobs=new Map<string,Promise<{bytes:Buffer;type:string}|null>>();
let thumbsRunning=0;const thumbWaiting:(()=>void)[]=[];
async function thumbSlot<T>(work:()=>Promise<T>):Promise<T>{
  // Najwyżej trzy ffmpeg naraz: pierwsze wejście na listę po wdrożeniu nie zajmuje całego procesora.
  if(thumbsRunning>=3)await new Promise<void>(resolve=>thumbWaiting.push(resolve));
  thumbsRunning++;
  try{return await work();}finally{thumbsRunning--;thumbWaiting.shift()?.();}
}
async function thumbnail(asset:{id:string;absolutePath:string;mime_type?:string},width:number){
  const key=`${asset.id}-${width}`;
  // Plakat filmu: klatka z 1. sekundy (krótszy film — pierwsza klatka); galeria pokazuje go zamiast pobierać film.
  const inputs=/^video\//i.test(asset.mime_type??'')?[['-ss','1','-i',asset.absolutePath],['-i',asset.absolutePath]]:[['-i',asset.absolutePath]];
  for(const [ext,type] of [['webp','image/webp'],['png','image/png']] as const)try{return {bytes:await readFile(join(thumbDir(),`${key}.${ext}`)),type};}catch{}
  if(!thumbJobs.has(key))thumbJobs.set(key,thumbSlot(async()=>{
    await mkdir(thumbDir(),{recursive:true});
    for(const input of inputs)for(const [ext,type,codec] of [['webp','image/webp',['-c:v','libwebp','-quality','80']],['png','image/png',['-c:v','png']]] as const)try{
      const {stdout}=await run('ffmpeg',['-v','error',...input,'-vf',`scale='min(${width},iw)':-2`,'-frames:v','1',...codec,'-f','image2pipe','pipe:1'],{encoding:'buffer',maxBuffer:20_000_000,timeout:20_000});
      if(!stdout.length)continue;
      const file=join(thumbDir(),`${key}.${ext}`),temp=`${file}.${randomUUID()}`;
      await writeFile(temp,stdout);await rename(temp,file);
      return {bytes:stdout,type};
    }catch{}
    return null;
  }).finally(()=>thumbJobs.delete(key)));
  return thumbJobs.get(key)!;
}
/**
 * Plik produktu. ?w= daje miniaturę zdjęcia albo plakat filmu. Zakres bajtów (Range, 206) dla filmów: Safari i iPhone odtwarzają <video> tylko z odpowiedzi 206, a przewijanie i start filmu nie muszą
 * czytać całego pliku — serwer czyta z dysku wyłącznie żądany fragment.
 */
export async function serveAsset(id:string,width?:string|null,range?:string|null) {
  const asset=await getAsset(id);
  const w=Number(width);
  if(THUMB_WIDTHS.includes(w)&&/^(image\/(jpeg|png|webp|gif|avif|bmp)|video\/(mp4|webm|quicktime))$/i.test(asset.mime_type)){
    const thumb=await thumbnail(asset,w);
    if(thumb)return new Response(new Uint8Array(thumb.bytes),{headers:{'Content-Type':thumb.type,'Content-Length':String(thumb.bytes.length),'Cache-Control':'private, max-age=2592000, immutable','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
    if(/^video\//i.test(asset.mime_type))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  }
  const html=asset.mime_type.includes('html');
  const headers:Record<string,string>={'Content-Type':asset.mime_type,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
    'Content-Disposition':html?'inline':`inline; filename*=UTF-8''${encodeURIComponent(asset.name)}`,
    'Content-Security-Policy':html?"sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; font-src 'self'; form-action 'none'; frame-ancestors 'self'":"default-src 'none'; sandbox",
  };
  if(range){
    const size=(await stat(asset.absolutePath)).size;
    let part:{start:number;end:number}|null;
    try{part=byteRange(range,size);}catch{return new Response(null,{status:416,headers:{...headers,'Content-Range':`bytes */${size}`}});}
    if(part){
      const length=part.end-part.start+1,bytes=Buffer.alloc(length),file=await open(asset.absolutePath,'r');
      try{await file.read(bytes,0,length,part.start);}finally{await file.close();}
      return new Response(new Uint8Array(bytes),{status:206,headers:{...headers,'Content-Length':String(length),'Content-Range':`bytes ${part.start}-${part.end}/${size}`}});
    }
  }
  const bytes=await readFile(asset.absolutePath);
  return new Response(bytes,{headers:{...headers,'Content-Length':String(bytes.length)}});
}

/** „Zrób taką dla innego produktu”: obraz kreacji innego produktu staje się wzorem w tym produkcie — bez sieci i kosztu. */
export async function copyPatternAsset(session:{id:string;product_id:string},fromProductId:string,assetId:string){
  const src=await getAsset(assetId,fromProductId);
  if(!/^image\//.test(src.mime_type))throw new Error('Wzorem może być tylko obraz.');
  const a=await saveAsset(session.product_id,session.id,{bytes:await readFile(src.absolutePath),name:`wzor-z-produktu-${assetId.slice(0,8)}`,mimeType:src.mime_type,kind:'source',metadata:{purpose:'pattern',copied_from:{product_id:fromProductId,asset_id:assetId}}});
  return {id:String(a.id),mime_type:String(a.mime_type)};
}
