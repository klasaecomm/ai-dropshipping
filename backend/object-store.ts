import {AwsClient} from 'aws4fetch';
import {createHash} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

// Kubełek aplikacji w magazynie S3 (własna tożsamość z prawami tylko do niego). Kopia plików (zadanie kopii zapasowej)
// trzyma tam każdy plik pod assets/files/<storage_key> i obok potwierdzenie <klucz>.sha256 — zapisywane dopiero po odczycie
// z kubełka zgodnym z SHA256 z bazy. Sprzątanie wersji sklepów sprawdza tu kopię, zanim usunie pliki z dysku, a od S3 jako głównego
// magazynu (store-object-files.ts) aplikacja sama zapisuje tu nowe pliki i pobiera z powrotem wersje trzymane tylko w kubełku.
export type ObjectStore={
 bucket:string;
 /** Status wersjonowania kubełka ('Enabled', 'Suspended') albo null, gdy nigdy nie było włączone. */
 versioning():Promise<string|null>;
 /** Wszystkie obiekty pod prefiksem: klucz → rozmiar w bajtach. */
 list(prefix:string):Promise<Map<string,number>>;
 /** Treść małego obiektu albo null, gdy go nie ma. */
 getText(key:string):Promise<string|null>;
 /** Cały obiekt w pamięci albo null, gdy go nie ma. */
 getBytes(key:string):Promise<Buffer|null>;
 /** Obiekt strumieniem do nowego pliku (SHA256 liczony po drodze) albo null, gdy go nie ma. */
 download(key:string,file:string):Promise<{size:number;sha256:string}|null>;
 put(key:string,body:Uint8Array,o?:{contentType?:string;sha256?:string}):Promise<void>;
};

export class ObjectStoreError extends Error {}

const unescapeXml=(s:string)=>s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,e:string)=>{
 const l=e.toLowerCase();
 if(l==='amp')return '&';if(l==='lt')return '<';if(l==='gt')return '>';if(l==='quot')return '"';if(l==='apos')return "'";
 return String.fromCodePoint(l.startsWith('#x')?parseInt(l.slice(2),16):parseInt(l.slice(1),10));
});
const tag=(xml:string,name:string)=>{const m=new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);return m?unescapeXml(m[1]):null;};
/** Klucz w ścieżce: każdy segment zakodowany osobno (RFC 3986), ukośniki zostają. */
export const encodeKey=(key:string)=>key.split('/').map(s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())).join('/');
/** Lista z ListObjectsV2: klucze z odpowiedzi XML (bez encoding-type, więc tylko encje XML do odkodowania). */
export function parseListing(xml:string){
 const objects:{key:string;size:number}[]=[];
 for(const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)){
  const key=tag(m[1],'Key'),size=Number(tag(m[1],'Size'));
  if(key===null||!Number.isSafeInteger(size))throw new ObjectStoreError('Nieczytelna lista obiektów S3');
  objects.push({key,size});
 }
 return {objects,truncated:tag(xml,'IsTruncated')==='true',next:tag(xml,'NextContinuationToken')};
}

export function objectStore(env:NodeJS.ProcessEnv=process.env,fetchImpl:typeof fetch=fetch):ObjectStore|null{
 const endpoint=env.S3_ENDPOINT?.replace(/\/+$/,''),bucket=env.S3_BUCKET,accessKeyId=env.S3_ACCESS_KEY,secretAccessKey=env.S3_SECRET_KEY;
 if(!endpoint||!bucket||!accessKeyId||!secretAccessKey)return null;
 const aws=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:env.S3_REGION||'us-east-1'});
 const base=`${endpoint}/${encodeURIComponent(bucket)}`;
 const call=async(url:string)=>{
  const signed=await aws.sign(url,{method:'GET'});
  return fetchImpl(signed,{signal:AbortSignal.timeout(60_000)});
 };
 const fail=async(r:Response,what:string)=>new ObjectStoreError(`S3 ${what}: HTTP ${r.status} ${(await r.text().catch(()=>'')).slice(0,200)}`);
 return {
  bucket,
  async versioning(){
   const r=await call(`${base}?versioning`);if(!r.ok)throw await fail(r,'versioning');
   return tag(await r.text(),'Status');
  },
  async list(prefix){
   const out=new Map<string,number>();let token:string|null=null;
   for(let page=0;page<10_000;page++){
    const q=new URLSearchParams({'list-type':'2',prefix,'max-keys':'1000'});if(token)q.set('continuation-token',token);
    const r=await call(`${base}?${q.toString().replace(/\+/g,'%20')}`);if(!r.ok)throw await fail(r,'list');
    const l=parseListing(await r.text());for(const o of l.objects)out.set(o.key,o.size);
    if(!l.truncated)return out;
    if(!l.next)throw new ObjectStoreError('S3 list: brak tokenu kolejnej strony');
    token=l.next;
   }
   throw new ObjectStoreError('S3 list: zbyt wiele stron');
  },
  async getText(key){
   const r=await call(`${base}/${encodeKey(key)}`);
   if(r.status===404){await r.body?.cancel();return null;}
   if(!r.ok)throw await fail(r,'get');
   return r.text();
  },
  async getBytes(key){
   const r=await call(`${base}/${encodeKey(key)}`);
   if(r.status===404){await r.body?.cancel();return null;}
   if(!r.ok)throw await fail(r,'get');
   return Buffer.from(await r.arrayBuffer());
  },
  async download(key,file){
   const signed=await aws.sign(`${base}/${encodeKey(key)}`,{method:'GET'});
   const r=await fetchImpl(signed,{signal:AbortSignal.timeout(600_000)});
   if(r.status===404){await r.body?.cancel();return null;}
   if(!r.ok||!r.body)throw await fail(r,'get');
   const hash=createHash('sha256');let size=0;
   const count=new Transform({transform(chunk,_e,done){hash.update(chunk);size+=chunk.length;done(null,chunk);}});
   await pipeline(Readable.fromWeb(r.body as any),count,createWriteStream(file,{flags:'wx',mode:0o600}));
   return {size,sha256:hash.digest('hex')};
  },
  async put(key,body,o={}){
   const headers:Record<string,string>={'content-type':o.contentType??'application/octet-stream'};
   if(o.sha256)headers['x-amz-meta-sha256']=o.sha256;
   const signed=await aws.sign(`${base}/${encodeKey(key)}`,{method:'PUT',headers,body:body as unknown as BodyInit});
   const r=await fetchImpl(signed,{signal:AbortSignal.timeout(600_000)});
   if(!r.ok)throw await fail(r,'put');
   await r.body?.cancel();
  },
 };
}
