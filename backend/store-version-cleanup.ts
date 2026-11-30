import {randomUUID} from 'node:crypto';
import {lstat,readdir,rename,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import type {PoolClient} from 'pg';
import {baza} from './db';
import {assetRoot} from './assets';
import {objectStore,type ObjectStore} from './object-store';
import {OFFLOAD_AFTER_DAYS,hotVersions,offloadMode,offloadVersion,recoverOffload,type OffloadMode} from './store-object-files';

/*
 * Sprzątanie nieużywanych wersji sklepów (pełne kopie paczek po kilkadziesiąt MB szybko zapełniają dysk). Każda paczka kandydata ląduje w store-builds/<build>/<sha256 paczki>/ i dotąd
 * zostawała na zawsze. Reguła — wersja zostaje, gdy spełnia choć jeden warunek:
 *  1. odnosi się do niej cokolwiek w bazie: kolumny wersji budowy (kandydat, opublikowana, projekt, robocza, kontrola serwera),
 *     źródło tłumaczenia (translation_of + translation_source_hash), edycje, przyjęta wersja, a także dowolny tekst w dowolnej
 *     tabeli (zamówienia z adresem strony, maile, wiadomości, packshoty). Pominięte są tylko spisy plików i zakończone kroki
 *     agenta (store_build_steps: dziennik pracy, wymienia każdą wersję, którą agent kiedykolwiek widział);
 *  2. jest jedną z KEEP_NEWEST najnowszych wersji budowy;
 *  3. powstała w ostatnich MIN_AGE_DAYS dniach;
 *  4. na dysku ma pliki spoza store_file_manifest albo dowiązania (nie wiemy, czy są w kopii);
 *  5. nie ma potwierdzonej kopii w wersjonowanym kubełku: każdy plik pod assets/files/<klucz> o rozmiarze z bazy i potwierdzenie
 *     <klucz>.sha256 z SHA256 z bazy (potwierdzenie powstaje dopiero po odczycie zgodnym z bazą).
 * Usuwanie w dwóch krokach, bo kopia czyta spis plików raz na przebieg (do 3 h): najpierw wiersze spisu przechodzą do
 * store_file_removed (od następnego przebiegu kopia ich nie szuka), a katalog znika dopiero po MARK_GRACE_HOURS. Przed
 * usunięciem katalog jest przenoszony pod nazwę .removing-*, a odniesienia sprawdzane ponownie pod blokadą wiersza budowy:
 * nowe odniesienie przywraca katalog i wiersze spisu. Tryb: STORE_VERSION_CLEANUP=off | dry-run (domyślnie) | on.
 */
export const KEEP_NEWEST=2;
export const MIN_AGE_DAYS=3;
export const MARK_GRACE_HOURS=4;
export const MAX_MARKS_PER_RUN=100;
export const BACKUP_PREFIX='assets/files/';
const HEX=/^[a-f0-9]{64}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRASH=/^\.removing-([a-f0-9]{64})-[0-9a-f-]{36}$/;
// Spisy plików (same w sobie nie są odniesieniem) i stan sprzątania.
const SKIP_TABLES=new Set(['store_file_manifest','store_file_removed','store_version_cleanup','app_assets']);
const FINISHED_STEP_STATES=['processed','succeeded','failed','cancelled'];

export type CleanupMode='off'|'dry-run'|'on';
export const cleanupMode=(env:NodeJS.ProcessEnv=process.env):CleanupMode=>env.STORE_VERSION_CLEANUP==='on'?'on':env.STORE_VERSION_CLEANUP==='off'?'off':'dry-run';
type Db={query:(sql:string,args?:any[])=>Promise<any>};
type ManifestFile={storage_key:string;sha256:string;size_bytes:number};
export type Version={buildId:string;hash:string;dir:string;mtimeMs:number;createdMs:number;files:number;bytes:number};
export type Keep='referenced'|'newest'|'recent'|'unlisted_files'|'no_backup';
export type Decision=Version&{keep:Keep|null;backup?:string};
const prefixOf=(v:{buildId:string;hash:string})=>`store-builds/${v.buildId}/${v.hash}/`;
const log=(event:string,data:Record<string,unknown>)=>console.log(JSON.stringify({event,...data}));
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

/** Katalogi wersji na dysku z rozmiarem i datą z spisu plików (w spisie są tylko paczki kandydatów, nie robocze podglądy). */
export async function diskVersions(db:Db=baza(),root=assetRoot()):Promise<Version[]>{
 const base=path.join(root,'store-builds'),out:Version[]=[];
 const builds=await readdir(base,{withFileTypes:true}).catch(e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;});
 for(const b of builds){
  if(!b.isDirectory()||!UUID.test(b.name))continue;
  for(const v of await readdir(path.join(base,b.name),{withFileTypes:true})){
   if(!v.isDirectory()||!HEX.test(v.name))continue;
   const dir=path.join(base,b.name,v.name);
   out.push({buildId:b.name,hash:v.name,dir,mtimeMs:(await stat(dir)).mtimeMs,createdMs:0,files:0,bytes:0});
  }
 }
 const stats=new Map<string,{files:number;bytes:number;created:number}>();
 for(const r of (await db.query(`SELECT split_part(storage_key,'/',2) AS build_id,split_part(storage_key,'/',3) AS hash,count(*)::int AS files,
   sum(size_bytes)::bigint AS bytes,extract(epoch FROM max(created_at))*1000 AS created FROM store_file_manifest
   WHERE starts_with(storage_key,'store-builds/') GROUP BY 1,2`)).rows)stats.set(r.build_id+'/'+r.hash,{files:r.files,bytes:Number(r.bytes),created:Number(r.created)});
 for(const v of out){const s=stats.get(v.buildId+'/'+v.hash);if(s){v.files=s.files;v.bytes=s.bytes;v.createdMs=s.created;}}
 return out;
}

/** Wszystkie 64-znakowe ciągi szesnastkowe obecne w bazie poza spisami plików i zakończonymi krokami agenta. */
export async function referencedHashes(db:Db=baza()):Promise<Set<string>>{
 const out=new Set<string>();
 const tables:string[]=(await db.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname=current_schema() AND c.relkind IN ('r','p') ORDER BY 1`)).rows.map((r:any)=>r.relname).filter((t:string)=>!SKIP_TABLES.has(t));
 for(const t of tables){
  const ident='"'+t.replace(/"/g,'""')+'"';
  const where=t==='store_build_steps'?` WHERE t.state<>ALL($1::text[])`:'';
  const rows=(await db.query(`SELECT DISTINCT m[1] AS h FROM ${ident} t CROSS JOIN LATERAL regexp_matches(t::text,'([a-f0-9]{64})','g') m${where}`,where?[FINISHED_STEP_STATES]:[])).rows;
  for(const r of rows)out.add(r.h);
 }
 return out;
}

/** Bezpośrednie odniesienia jednej wersji — ponowne sprawdzenie pod blokadą tuż przed zmianą. */
async function directlyReferenced(c:Db,buildId:string,hash:string){
 return (await c.query(`SELECT 1 FROM store_build_runs WHERE id=$1::uuid AND $2 IN (candidate_hash,published_hash,design_hash,working_hash,server_checks->>'hash')
  UNION ALL SELECT 1 FROM store_build_runs WHERE translation_of=$1::uuid AND translation_source_hash=$2
  UNION ALL SELECT 1 FROM store_build_edits WHERE build_id=$1::uuid AND $2 IN (base_hash,completed_hash)
  UNION ALL SELECT 1 FROM autonomous_store_builds WHERE build_id=$1::uuid AND accepted_hash=$2
  UNION ALL SELECT 1 FROM store_checkout_images WHERE strpos(review::text,$2)>0
  UNION ALL SELECT 1 FROM store_build_steps WHERE build_id=$1::uuid AND state<>ALL($3::text[]) AND strpos(request_body::text,$2)>0 LIMIT 1`,
  [buildId,hash,FINISHED_STEP_STATES])).rowCount>0;
}

/** Decyzja dla każdej wersji (bez kopii — to osobny krok). */
export function decide(versions:Version[],referenced:Set<string>,now=Date.now()):Decision[]{
 const byBuild=new Map<string,Version[]>();
 for(const v of versions){const list=byBuild.get(v.buildId)??[];list.push(v);byBuild.set(v.buildId,list);}
 const out:Decision[]=[];
 for(const list of byBuild.values()){
  const age=(v:Version)=>Math.max(v.mtimeMs,v.createdMs);
  const newest=new Set([...list].sort((a,b)=>age(b)-age(a)).slice(0,KEEP_NEWEST).map(v=>v.hash));
  for(const v of list){
   const keep:Keep|null=referenced.has(v.hash)?'referenced':newest.has(v.hash)?'newest':now-age(v)<MIN_AGE_DAYS*86_400_000?'recent':!v.files?'unlisted_files':null;
   out.push({...v,keep});
  }
 }
 return out;
}

/** Pliki katalogu wersji (ścieżki względem korzenia assetów); null, gdy jest dowiązanie albo coś innego niż zwykły plik. */
async function walk(dir:string,root:string):Promise<Map<string,number>|null>{
 const out=new Map<string,number>();
 const visit=async(d:string):Promise<boolean>=>{
  for(const e of await readdir(d,{withFileTypes:true})){
   const p=path.join(d,e.name),s=await lstat(p);
   if(s.isSymbolicLink())return false;
   if(s.isDirectory()){if(!await visit(p))return false;}
   else if(s.isFile())out.set(path.relative(root,p).split(path.sep).join('/'),s.size);
   else return false;
  }
  return true;
 };
 return await visit(dir)?out:null;
}

/** Każdy plik na dysku jest w spisie z tym samym rozmiarem i każdy wiersz spisu ma plik. */
function sameFiles(disk:Map<string,number>|null,listed:ManifestFile[],prefix:string){
 if(!disk||disk.size!==listed.length||!listed.length)return false;
 return listed.every(f=>f.storage_key.startsWith(prefix)&&disk.get(f.storage_key)===Number(f.size_bytes));
}

async function manifestRows(db:Db,prefix:string):Promise<ManifestFile[]>{
 return (await db.query('SELECT storage_key,sha256,size_bytes FROM store_file_manifest WHERE starts_with(storage_key,$1) ORDER BY storage_key',[prefix])).rows;
}

/** Kopia w kubełku: obiekt o rozmiarze z bazy i potwierdzenie (receipt) — przy deep także treść potwierdzenia = SHA256 z bazy. */
export async function backupProblems(store:ObjectStore,prefix:string,files:ManifestFile[],deep:boolean):Promise<number>{
 const listed=await store.list(BACKUP_PREFIX+prefix);
 const present=files.filter(f=>listed.get(BACKUP_PREFIX+f.storage_key)===Number(f.size_bytes)&&listed.has(BACKUP_PREFIX+f.storage_key+'.sha256'));
 let problems=files.length-present.length;
 if(!deep||problems)return problems;
 const queue=[...present];
 await Promise.all(Array.from({length:8},async()=>{
  for(let f=queue.shift();f;f=queue.shift()){
   const receipt=await store.getText(BACKUP_PREFIX+f.storage_key+'.sha256');
   if(receipt?.trim().split(/\s+/)[0]!==f.sha256)problems++;
  }
 }));
 return problems;
}

async function inTransaction<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
 const c=await baza().connect();
 try{await c.query('BEGIN');const r=await work(c);await c.query('COMMIT');return r;}
 catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
 finally{c.release();}
}
const lockBuild=(c:Db,buildId:string)=>c.query('SELECT id FROM store_build_runs WHERE id=$1 FOR UPDATE',[buildId]);

/** Krok 1: wiersze spisu wersji przechodzą do store_file_removed; pliki zostają jeszcze na dysku. */
async function mark(v:Decision,files:ManifestFile[]):Promise<boolean>{
 const prefix=prefixOf(v);
 return inTransaction(async c=>{
  await lockBuild(c,v.buildId);
  if(await directlyReferenced(c,v.buildId,v.hash))return false;
  const now=await manifestRows(c,prefix);
  if(now.length!==files.length||now.some((f,i)=>f.storage_key!==files[i].storage_key||f.sha256!==files[i].sha256))return false;
  await c.query(`INSERT INTO store_file_removed(storage_key,sha256,size_bytes,kind,build_id,created_at)
   SELECT storage_key,sha256,size_bytes,kind,build_id,created_at FROM store_file_manifest WHERE starts_with(storage_key,$1)`,[prefix]);
  await c.query('DELETE FROM store_file_manifest WHERE starts_with(storage_key,$1)',[prefix]);
  return true;
 });
}

type Marked={buildId:string;hash:string;files:ManifestFile[]};
async function dueMarks(db:Db):Promise<Marked[]>{
 const rows=(await db.query(`SELECT storage_key,sha256,size_bytes FROM store_file_removed WHERE removed_at IS NULL AND marked_at<now()-make_interval(hours=>$1)
  AND starts_with(storage_key,'store-builds/') ORDER BY storage_key`,[MARK_GRACE_HOURS])).rows as ManifestFile[];
 const out=new Map<string,Marked>();
 for(const r of rows){
  const [,buildId,hash]=r.storage_key.split('/');if(!UUID.test(buildId)||!HEX.test(hash))continue;
  const m=out.get(buildId+'/'+hash)??{buildId,hash,files:[]};m.files.push(r);out.set(buildId+'/'+hash,m);
 }
 return [...out.values()];
}

/** Krok 2: katalog oznaczonej wersji znika z dysku. Każda wątpliwość przywraca wiersze spisu albo katalog. */
async function remove(m:Marked,root:string):Promise<'removed'|'restored'|'gone'|'skipped'>{
 const prefix=prefixOf(m),dir=path.join(root,prefix);
 const unmark=(c:Db)=>c.query('DELETE FROM store_file_removed WHERE starts_with(storage_key,$1) AND removed_at IS NULL',[prefix]);
 const restoreRows=(c:Db)=>c.query(`INSERT INTO store_file_manifest(storage_key,sha256,size_bytes,kind,build_id,created_at)
  SELECT storage_key,sha256,size_bytes,kind,build_id,created_at FROM store_file_removed WHERE starts_with(storage_key,$1) AND removed_at IS NULL
  ON CONFLICT(storage_key) DO NOTHING`,[prefix]);
 // Wersja zarejestrowana ponownie (ta sama paczka zapisana jeszcze raz): oznaczenie nieaktualne.
 if((await manifestRows(baza(),prefix)).length){await inTransaction(async c=>{await unmark(c);});return 'restored';}
 const exists=await lstat(dir).then(s=>s.isDirectory(),()=>false);
 if(!exists){
  await inTransaction(async c=>{await c.query('UPDATE store_file_removed SET removed_at=now() WHERE starts_with(storage_key,$1) AND removed_at IS NULL',[prefix]);});
  return 'gone';
 }
 const trash=path.join(root,'store-builds',m.buildId,`.removing-${m.hash}-${randomUUID()}`);
 await rename(dir,trash);
 const putBack=async()=>{await rename(trash,dir).catch(async e=>{if(['EEXIST','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code||''))await rm(trash,{recursive:true,force:true});else throw e;});};
 let outcome:'removed'|'restored'|'skipped';
 try{
  outcome=await inTransaction(async c=>{
   await lockBuild(c,m.buildId);
   if(await directlyReferenced(c,m.buildId,m.hash)){await restoreRows(c);await unmark(c);return 'restored' as const;}
   if((await manifestRows(c,prefix)).length){await unmark(c);return 'restored' as const;}
   const disk=await walk(trash,trash);
   const expected=new Map(m.files.map(f=>[f.storage_key.slice(prefix.length),Number(f.size_bytes)]));
   if(!disk||disk.size!==expected.size||[...disk].some(([k,s])=>expected.get(k)!==s)){await restoreRows(c);await unmark(c);return 'skipped' as const;}
   await c.query('UPDATE store_file_removed SET removed_at=now() WHERE starts_with(storage_key,$1) AND removed_at IS NULL',[prefix]);
   return 'removed' as const;
  });
 }catch(e){await putBack();throw e;}
 if(outcome==='removed')await rm(trash,{recursive:true,force:true});else await putBack();
 return outcome;
}

/** Po przerwanym przebiegu: katalog .removing-* wraca na miejsce, chyba że usunięcie zostało już zapisane w bazie. */
async function recoverTrash(root:string,db:Db){
 const base=path.join(root,'store-builds');
 for(const b of await readdir(base,{withFileTypes:true}).catch(()=>[])){
  if(!b.isDirectory()||!UUID.test(b.name))continue;
  for(const e of await readdir(path.join(base,b.name),{withFileTypes:true})){
   const m=TRASH.exec(e.name);if(!m||!e.isDirectory())continue;
   const trash=path.join(base,b.name,e.name),dir=path.join(base,b.name,m[1]),prefix=`store-builds/${b.name}/${m[1]}/`;
   const live=(await manifestRows(db,prefix)).length>0;
   const pending=(await db.query('SELECT 1 FROM store_file_removed WHERE starts_with(storage_key,$1) AND removed_at IS NULL LIMIT 1',[prefix])).rowCount>0;
   const done=(await db.query('SELECT 1 FROM store_file_removed WHERE starts_with(storage_key,$1) AND removed_at IS NOT NULL LIMIT 1',[prefix])).rowCount>0;
   const dirExists=await lstat(dir).then(()=>true,()=>false);
   // Katalog zapisany od nowa — kosz jest zbędny; wersja żywa albo w toku — wraca; usunięcie zapisane — kosz znika; reszta wraca.
   const drop=dirExists||(!live&&!pending&&done);
   if(drop)await rm(trash,{recursive:true,force:true});else await rename(trash,dir);
   log('store.version_cleanup.trash_recovered',{buildId:b.name,hash:m[1],removed:drop});
  }
 }
}

export type CleanupSummary={mode:CleanupMode;at:string;duration_ms:number;versions:number;versions_bytes:number;kept:Record<Keep,number>;
 candidates:number;candidates_bytes:number;marked:number;marked_bytes:number;removed:number;removed_bytes:number;restored:number;
 offload_mode:OffloadMode;offload_candidates:number;offload_candidates_bytes:number;offloaded:number;offloaded_bytes:number;
 s3:'ok'|'missing_config'|'no_versioning'|'error';error?:string;list:{build_id:string;hash:string;files:number;bytes:number;age_days:number;backup:string}[]};

/** Jeden przebieg: plan (zawsze), a w trybie on — oznaczanie i usuwanie. */
export async function runCleanup(o:{mode?:CleanupMode;offload?:OffloadMode;store?:ObjectStore|null;root?:string;now?:number;stopping?:()=>boolean}={}):Promise<CleanupSummary>{
 const mode=o.mode??cleanupMode(),offload=o.offload??offloadMode(),store=o.store===undefined?objectStore():o.store,root=o.root??assetRoot(),started=Date.now(),now=o.now??started;
 const db=baza();
 if(mode==='on')await recoverTrash(root,db);
 const versions=await diskVersions(db,root);
 const decisions=decide(versions,await referencedHashes(db),now);
 const kept={referenced:0,newest:0,recent:0,unlisted_files:0,no_backup:0} as Record<Keep,number>;
 const summary:CleanupSummary={mode,at:new Date(now).toISOString(),duration_ms:0,versions:versions.length,versions_bytes:versions.reduce((s,v)=>s+v.bytes,0),kept,
  candidates:0,candidates_bytes:0,marked:0,marked_bytes:0,removed:0,removed_bytes:0,restored:0,
  offload_mode:offload,offload_candidates:0,offload_candidates_bytes:0,offloaded:0,offloaded_bytes:0,s3:'ok',list:[]};
 let s3Ready=false;
 if(!store)summary.s3='missing_config';
 else try{if(await store.versioning()==='Enabled')s3Ready=true;else summary.s3='no_versioning';}catch(e){summary.s3='error';summary.error=errorText(e);}
 for(const d of decisions){
  if(o.stopping?.())break;
  if(!d.keep){
   const prefix=prefixOf(d),files=await manifestRows(db,prefix);
   if(!sameFiles(await walk(d.dir,root),files,prefix))d.keep='unlisted_files';
   else if(!s3Ready)d.backup='unknown';
   else{
    // Pełne sprawdzenie także na sucho: lista do usunięcia obejmuje tylko wersje z potwierdzoną kopią każdego pliku.
    const problems=await backupProblems(store!,prefix,files,true).catch(e=>{summary.error=errorText(e);return -1;});
    d.backup=problems===0?'verified':problems<0?'error':`missing ${problems}`;
    if(problems!==0)d.keep='no_backup';
    else if(mode==='on'&&summary.marked<MAX_MARKS_PER_RUN){
     if(await mark(d,files)){summary.marked++;summary.marked_bytes+=d.bytes;d.backup='verified, marked';}
     else d.keep='referenced';
    }
   }
  }
  if(d.keep)kept[d.keep]++;
  else{summary.candidates++;summary.candidates_bytes+=d.bytes;summary.list.push({build_id:d.buildId,hash:d.hash,files:d.files,bytes:d.bytes,age_days:Math.floor((now-Math.max(d.mtimeMs,d.createdMs))/86_400_000),backup:d.backup??'unknown'});}
 }
 if(mode==='on'&&s3Ready){
  for(const m of await dueMarks(db)){
   if(o.stopping?.())break;
   const bytes=m.files.reduce((s,f)=>s+Number(f.size_bytes),0);
   try{
    const r=await remove(m,root);
    if(r==='removed'||r==='gone'){summary.removed++;summary.removed_bytes+=bytes;}else summary.restored++;
    log('store.version_cleanup.'+r,{buildId:m.buildId,hash:m.hash,files:m.files.length,bytes});
   }catch(e){log('store.version_cleanup.remove_failed',{buildId:m.buildId,hash:m.hash,error:errorText(e)});}
  }
 }
 // S3 jako główny magazyn: rzadko używane wersje (do których coś się odnosi, więc zostają) tylko w kubełku; spis zostaje, a wersja
 // wraca z kubełka przy pierwszym użyciu (store-object-files.ts ensureVersionDir). Wersje do usunięcia (keep=null) idą swoją drogą.
 if(offload!=='off'&&s3Ready&&!o.stopping?.()){
  if(offload==='on')await recoverOffload(root);
  const hot=await hotVersions(db);
  for(const d of decisions){
   if(o.stopping?.())break;
   if(!d.keep||d.keep==='unlisted_files'||d.keep==='no_backup'||hot.has(d.buildId+'/'+d.hash))continue;
   if(now-d.mtimeMs<OFFLOAD_AFTER_DAYS*86_400_000)continue;
   const prefix=prefixOf(d),files=await manifestRows(db,prefix);
   if(!sameFiles(await walk(d.dir,root).catch(()=>null),files,prefix))continue;
   if(await backupProblems(store!,prefix,files,true).catch(()=>-1)!==0)continue;
   summary.offload_candidates++;summary.offload_candidates_bytes+=d.bytes;
   if(offload==='on')try{
    if(await offloadVersion(d.buildId,d.hash,root)){summary.offloaded++;summary.offloaded_bytes+=d.bytes;log('store.version_cleanup.offloaded',{buildId:d.buildId,hash:d.hash,files:d.files,bytes:d.bytes});}
   }catch(e){log('store.version_cleanup.offload_failed',{buildId:d.buildId,hash:d.hash,error:errorText(e)});}
  }
 }
 summary.duration_ms=Date.now()-started;
 return summary;
}

/** Przebieg z dzierżawą w bazie (jeden pod naraz) i zapisem wyniku do store_version_cleanup. */
export async function cleanupTick(o:{stopping?:()=>boolean}={}){
 const mode=cleanupMode();if(mode==='off'&&offloadMode()==='off')return null;
 const token=randomUUID(),db=baza();
 const leased=(await db.query(`INSERT INTO store_version_cleanup(id,lease_until,lease_token) VALUES(1,now()+interval '2 hours',$1)
  ON CONFLICT(id) DO UPDATE SET lease_until=EXCLUDED.lease_until,lease_token=EXCLUDED.lease_token
  WHERE store_version_cleanup.lease_until IS NULL OR store_version_cleanup.lease_until<now() RETURNING id`,[token])).rowCount===1;
 if(!leased)return null;
 try{
  const summary=await runCleanup({mode,stopping:o.stopping});
  const {list,...short}=summary;
  log('store.version_cleanup.run',{...short,listed:list.length});
  await db.query('UPDATE store_version_cleanup SET last_run_at=now(),mode=$2,summary=$3 WHERE id=1 AND lease_token=$1',[token,mode,JSON.stringify(summary)]);
  return summary;
 }catch(e){log('store.version_cleanup.failed',{error:errorText(e)});throw e;}
 finally{await db.query('UPDATE store_version_cleanup SET lease_until=NULL,lease_token=NULL WHERE id=1 AND lease_token=$1',[token]).catch(()=>{});}
}
