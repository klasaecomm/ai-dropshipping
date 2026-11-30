import {createHash,randomUUID} from 'node:crypto';
import {lstat,mkdir,readdir,rename,rm,utimes} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {objectStore,type ObjectStore} from './object-store';

/*
 * S3 jako główny magazyn plików aplikacji (pliki na dysku poda tylko jako pamięć podręczna, czyszczona).
 * Układ kluczy jest wspólny z kopią assets-backup: plik <storage_key> leży w kubełku pod assets/files/<storage_key>, a obok
 * potwierdzenie <klucz>.sha256 — zapisywane dopiero po odczycie z kubełka zgodnym z SHA256. Dzięki temu pliki z ostatnich
 * 50 dni są już w kubełku z potwierdzoną sumą (migracja = przebiegi kopii), a kopia nie wysyła drugi raz tego, co zapisała aplikacja.
 *  - zapis: każdy nowy plik spisu sklepu (store_file_manifest) i plik produktu (app_assets) idzie od razu do kubełka (kolejka w tle;
 *    gdy kubełek chwilowo nie odpowiada, plik dośle kopia assets-backup w ciągu godziny);
 *  - odczyt: wersja sklepu albo plik produktu, których nie ma na dysku, wracają z kubełka przy pierwszym użyciu, sprawdzone SHA256
 *    z bazy, i dopiero wtedy pojawiają się na dysku (atomowa zmiana nazwy katalogu albo pliku);
 *  - dysk jako pamięć podręczna: rzadko używane wersje sklepów (nie kandydat, nie opublikowana, nie baza otwartej edycji, nie źródło
 *    tłumaczenia w toku, bez wejścia od OFFLOAD_AFTER_DAYS dni) z potwierdzoną kopią każdego pliku znikają z dysku, a ich spis
 *    zostaje (store-version-cleanup.ts, STORE_VERSION_OFFLOAD). Kopia assets-backup przepuszcza wtedy brak pliku na PVC tylko
 *    przy potwierdzonej kopii w kubełku.
 */
export const OBJECT_PREFIX='assets/files/';
export const OFFLOAD_AFTER_DAYS=7;
const HEX=/^[a-f0-9]{64}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const root=()=>path.resolve(process.env.ASSET_DIR??'/data/assets');
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const log=(event:string,data:Record<string,unknown>)=>console.log(JSON.stringify({event,...data}));
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const isDir=(p:string)=>lstat(p).then(s=>s.isDirectory(),()=>false);
const isFile=(p:string)=>lstat(p).then(s=>s.isFile(),()=>false);
let defaultStore:ObjectStore|null|undefined;
const configured=()=>defaultStore===undefined?(defaultStore=objectStore()):defaultStore;
/** Tylko dla testów: inny kubełek albo jego brak. */
export function useObjectStore(store:ObjectStore|null|undefined){defaultStore=store;}
export const writeThroughOn=(env:NodeJS.ProcessEnv=process.env)=>env.ASSET_WRITE_THROUGH!=='off';

// ——— zapis do kubełka ———
type Upload={key:string;bytes:Uint8Array;sha256:string;contentType?:string};
const queue:Upload[]=[];let queuedBytes=0,active=0;const idle:(()=>void)[]=[];
const MAX_QUEUED_BYTES=512*1024*1024,CONCURRENCY=4;

/** Plik do kubełka z odczytem kontrolnym i potwierdzeniem; plik już potwierdzony nie jest wysyłany drugi raz. */
export async function uploadVerified(store:ObjectStore,u:Upload):Promise<'uploaded'|'present'>{
 const key=OBJECT_PREFIX+u.key;
 if((await store.getText(key+'.sha256'))?.trim().split(/\s+/)[0]===u.sha256)return 'present';
 await store.put(key,u.bytes,{sha256:u.sha256,contentType:u.contentType});
 const back=await store.getBytes(key);
 if(!back||sha(back)!==u.sha256)throw Error('SHA256 odczytu z kubełka niezgodny z zapisanym plikiem');
 await store.put(key+'.sha256',Buffer.from(`${u.sha256}  ${key}\n`),{contentType:'text/plain'});
 return 'uploaded';
}
function pump(){
 const store=configured();
 while(store&&active<CONCURRENCY&&queue.length){
  const u=queue.shift()!;active++;
  void uploadVerified(store,u).catch(e=>log('asset_store.upload_failed',{key:u.key,error:errorText(e)}))
   .finally(()=>{active--;queuedBytes-=u.bytes.length;pump();if(!active&&!queue.length)for(const r of idle.splice(0))r();});
 }
}
/** Nowy plik od razu do kubełka (w tle). Bez konfiguracji S3 albo przy ASSET_WRITE_THROUGH=off — nic; resztę dośle kopia. */
export function persistObject(key:string,bytes:Uint8Array,o:{sha256?:string;contentType?:string}={}){
 if(!writeThroughOn()||!configured())return;
 if(queuedBytes+bytes.length>MAX_QUEUED_BYTES){log('asset_store.upload_skipped',{key,reason:'queue_full'});return;}
 queuedBytes+=bytes.length;queue.push({key,bytes,sha256:o.sha256??sha(bytes),contentType:o.contentType});pump();
}
/** Czeka, aż kolejka zapisów się opróżni (testy i zamykanie poda). */
export function uploadsSettled():Promise<void>{return !active&&!queue.length?Promise.resolve():new Promise(r=>idle.push(r));}

// ——— odczyt z kubełka ———
const inflight=new Map<string,Promise<void>>();
function once(key:string,work:()=>Promise<void>){
 let p=inflight.get(key);
 if(!p){p=work().finally(()=>inflight.delete(key));inflight.set(key,p);}
 return p;
}
const inside=(dir:string,file:string)=>path.resolve(file).startsWith(path.resolve(dir)+path.sep);

/** Pojedynczy plik (np. produktu) z kubełka, gdy nie ma go na dysku; SHA256 musi się zgadzać z bazą. */
export async function ensureFile(storageKey:string,expectedSha:string|null|undefined,o:{store?:ObjectStore|null;root?:string}={}):Promise<string>{
 const base=o.root??root(),file=path.join(base,storageKey);
 if(!inside(base,file))throw Error('Ścieżka pliku poza katalogiem plików');
 if(await isFile(file))return file;
 const store=o.store===undefined?configured():o.store;
 if(!store||!expectedSha||!HEX.test(expectedSha))return file;
 await once('file:'+storageKey,async()=>{
  if(await isFile(file))return;
  await mkdir(path.dirname(file),{recursive:true});
  const temp=`${file}.restoring-${randomUUID()}`,started=Date.now();
  try{
   const got=await store.download(OBJECT_PREFIX+storageKey,temp);
   if(!got)return;
   if(got.sha256!==expectedSha)throw Error('SHA256 pliku z kubełka niezgodny z bazą: '+storageKey);
   await rename(temp,file);
   log('asset_store.file_restored',{key:storageKey,bytes:got.size,ms:Date.now()-started});
  }finally{await rm(temp,{force:true});}
 });
 return file;
}

const touched=new Map<string,number>();
/** Znacznik „ostatnio używana” (czas katalogu, najwyżej raz na godzinę): rzadko używane wersje trafiają tylko do kubełka. */
async function touch(dir:string){
 const now=Date.now();if((touched.get(dir)??0)>now-3600_000)return;touched.set(dir,now);
 await utimes(dir,new Date(now),new Date(now)).catch(()=>{});
}

/** Katalog wersji sklepu: gdy go nie ma na dysku, wraca z kubełka według spisu (SHA256 każdego pliku z bazy). */
export async function ensureVersionDir(buildId:string,hash:string|null|undefined,o:{store?:ObjectStore|null;root?:string}={}):Promise<string>{
 const base=o.root??root(),dir=path.join(base,'store-builds',buildId,hash??'');
 if(!UUID.test(buildId)||!hash||!HEX.test(hash))return dir;
 if(await isDir(dir)){await touch(dir);return dir;}
 const store=o.store===undefined?configured():o.store;
 if(!store)return dir;
 const prefix=`store-builds/${buildId}/${hash}/`;
 await once('dir:'+prefix,async()=>{
  if(await isDir(dir))return;
  const files=(await baza().query('SELECT storage_key,sha256,size_bytes FROM store_file_manifest WHERE starts_with(storage_key,$1) ORDER BY storage_key',[prefix])).rows as {storage_key:string;sha256:string;size_bytes:string}[];
  if(!files.length)return;
  const temp=path.join(base,'store-builds',buildId,`.restoring-${hash}-${randomUUID()}`),started=Date.now();
  try{
   await mkdir(temp,{recursive:true});
   const work=[...files];let bytes=0;
   await Promise.all(Array.from({length:6},async()=>{
    for(let f=work.shift();f;f=work.shift()){
     const file=path.join(temp,f.storage_key.slice(prefix.length));
     if(!inside(temp,file))throw Error('Ścieżka pliku wersji poza katalogiem: '+f.storage_key);
     await mkdir(path.dirname(file),{recursive:true});
     const got=await store.download(OBJECT_PREFIX+f.storage_key,file);
     if(!got)throw Error('Brak pliku wersji w kubełku: '+f.storage_key);
     if(got.sha256!==f.sha256||got.size!==Number(f.size_bytes))throw Error('Plik wersji z kubełka niezgodny z bazą: '+f.storage_key);
     bytes+=got.size;
    }
   }));
   try{await rename(temp,dir);}catch(e){if(!['EEXIST','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code||''))throw e;}
   log('asset_store.version_restored',{buildId,hash,files:files.length,bytes,ms:Date.now()-started});
  }catch(e){log('asset_store.version_restore_failed',{buildId,hash,error:errorText(e)});throw e;}
  finally{await rm(temp,{recursive:true,force:true});}
 });
 return dir;
}

// ——— dysk jako pamięć podręczna wersji ———
export type OffloadMode='off'|'dry-run'|'on';
export const offloadMode=(env:NodeJS.ProcessEnv=process.env):OffloadMode=>env.STORE_VERSION_OFFLOAD==='on'?'on':env.STORE_VERSION_OFFLOAD==='off'?'off':'dry-run';
type Db={query:(sql:string,args?:any[])=>Promise<any>};
/** Wersje używane na co dzień — zawsze na dysku. */
export async function hotVersions(db:Db=baza()):Promise<Set<string>>{
 const rows=(await db.query(`SELECT id::text AS build_id,candidate_hash AS hash FROM store_build_runs WHERE candidate_hash IS NOT NULL
  UNION SELECT id::text,published_hash FROM store_build_runs WHERE published_hash IS NOT NULL
  UNION SELECT build_id::text,base_hash FROM store_build_edits WHERE completed_at IS NULL
  UNION SELECT translation_of::text,translation_source_hash FROM store_build_runs WHERE translation_of IS NOT NULL AND translation_source_hash IS NOT NULL
   AND status NOT IN ('ready','failed','blocked') AND deleted_at IS NULL`)).rows;
 return new Set(rows.map((r:any)=>r.build_id+'/'+r.hash));
}
const isHot=async(c:Db,buildId:string,hash:string)=>(await c.query(`SELECT 1 FROM store_build_runs WHERE id=$1::uuid AND $2 IN (candidate_hash,published_hash)
  UNION ALL SELECT 1 FROM store_build_edits WHERE build_id=$1::uuid AND base_hash=$2 AND completed_at IS NULL
  UNION ALL SELECT 1 FROM store_build_runs WHERE translation_of=$1::uuid AND translation_source_hash=$2 AND status NOT IN ('ready','failed','blocked') AND deleted_at IS NULL LIMIT 1`,[buildId,hash])).rowCount>0;

/** Zdjęcie z dysku jednej rzadko używanej wersji (spis zostaje). Ponowne sprawdzenie pod blokadą budowy; użyta w międzyczasie wraca. */
export async function offloadVersion(buildId:string,hash:string,base=root()):Promise<boolean>{
 const dir=path.join(base,'store-builds',buildId,hash),trash=path.join(base,'store-builds',buildId,`.offloading-${hash}-${randomUUID()}`);
 await rename(dir,trash);
 const c=await baza().connect();let hot=true;
 try{
  await c.query('BEGIN');
  await c.query('SELECT id FROM store_build_runs WHERE id=$1 FOR UPDATE',[buildId]);
  hot=await isHot(c,buildId,hash);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});hot=true;log('asset_store.offload_check_failed',{buildId,hash,error:errorText(e)});}
 finally{c.release();}
 if(hot){await rename(trash,dir).catch(async e=>{if(['EEXIST','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code||''))await rm(trash,{recursive:true,force:true});else throw e;});return false;}
 await rm(trash,{recursive:true,force:true});
 return true;
}

/** Po przerwanym przebiegu: .offloading-* wraca na miejsce (albo znika, gdy wersja wróciła już z kubełka); .restoring-* znika. */
export async function recoverOffload(base=root()){
 const builds=path.join(base,'store-builds');
 for(const b of await readdir(builds,{withFileTypes:true}).catch(()=>[])){
  if(!b.isDirectory()||!UUID.test(b.name))continue;
  for(const e of await readdir(path.join(builds,b.name),{withFileTypes:true})){
   const m=/^\.(offloading|restoring)-([a-f0-9]{64})-[0-9a-f-]{36}$/.exec(e.name);if(!m)continue;
   const p=path.join(builds,b.name,e.name),dir=path.join(builds,b.name,m[2]);
   if(m[1]==='restoring'&&inflight.has(`dir:store-builds/${b.name}/${m[2]}/`))continue;
   if(m[1]==='offloading'&&!await isDir(dir))await rename(p,dir);else await rm(p,{recursive:true,force:true});
  }
 }
}
