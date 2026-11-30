import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {assetRoot} from './assets';
import {persistObject} from './store-object-files';

async function record(storageKey:string,sha:string,size:number,kind:string,buildId:string|null){
 const result=await baza().query('INSERT INTO store_file_manifest(storage_key,sha256,size_bytes,kind,build_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(storage_key) DO UPDATE SET storage_key=EXCLUDED.storage_key RETURNING sha256,size_bytes',[storageKey,sha,size,kind,buildId]);
 if(result.rows[0].sha256!==sha||Number(result.rows[0].size_bytes)!==size)throw Error('Niezgodny hash niezmiennego pliku sklepu');
}
export async function recordStoreFile(storageKey:string,bytes:Uint8Array,kind:'candidate'|'evidence',buildId:string){
 const sha=createHash('sha256').update(bytes).digest('hex');await record(storageKey,sha,bytes.length,kind,buildId);
 // S3 jako główny magazyn: plik od razu do kubełka (w tle), z odczytem kontrolnym i potwierdzeniem jak w kopii assets-backup.
 persistObject(storageKey,bytes,{sha256:sha});
}
export async function registerStoreReferences(){
 const directory=process.env.STORE_REFERENCE_DIR;if(!directory)return;
 const relative=path.relative(assetRoot(),path.resolve(directory));
 if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('Materiały wzorców muszą należeć do katalogu assetów objętych backupem');
 for(const filename of await readdir(directory)){
  if(!/^[a-z0-9-]+-[a-f0-9]{12}\.(mp4|jpg)$/.test(filename))continue;
  const file=path.join(directory,filename),info=await stat(file);if(!info.isFile())continue;
  const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);
  const sha=hash.digest('hex');if(!filename.includes('-'+sha.slice(0,12)+'.'))throw Error('Nieprawidłowy hash wzorca '+filename);
  await record(path.posix.join(relative.split(path.sep).join('/'),filename),sha,info.size,'reference',null);
 }
}
