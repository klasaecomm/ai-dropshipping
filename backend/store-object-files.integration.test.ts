import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readFile,readdir,rename,rm,stat,utimes,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import type {ObjectStore} from './object-store';
import {OBJECT_PREFIX,ensureFile,ensureVersionDir,persistObject,recoverOffload,uploadVerified,uploadsSettled,useObjectStore} from './store-object-files';
import {runCleanup} from './store-version-cleanup';

const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const hex=(s:string)=>sha(Buffer.from(s));
const DAY=86_400_000;
const exists=(p:string)=>stat(p).then(()=>true,()=>false);

/** Kubełek w pamięci z licznikami wywołań. */
function fakeStore(){
 const objects=new Map<string,Buffer>(),calls={put:0,download:0};
 const store:ObjectStore={bucket:'test',versioning:async()=>'Enabled',
  list:async prefix=>new Map([...objects].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,v.length])),
  getText:async key=>objects.get(key)?.toString('utf8')??null,
  getBytes:async key=>objects.get(key)??null,
  download:async(key,file)=>{calls.download++;const b=objects.get(key);if(!b)return null;await new Promise(r=>setTimeout(r,5));await writeFile(file,b,{flag:'wx'});return {size:b.length,sha256:sha(b)};},
  put:async(key,body)=>{calls.put++;objects.set(key,Buffer.from(body));}};
 return {store,objects,calls};
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('S3 as primary store for shop versions and product files',()=>{
 let root:string;const s3=fakeStore();const build=randomUUID();
 const files=(tag:string)=>[{path:'index.html',bytes:Buffer.from(`<h1>${tag}</h1>`)},{path:'img/kolor-Różowy.jpg',bytes:Buffer.from('jpg '+tag)}];
 /** Wersja na dysku, w spisie i z potwierdzoną kopią w kubełku. */
 async function version(name:string,ageDays=10){
  const h=hex(name+build),when=new Date(Date.now()-ageDays*DAY);
  for(const f of files(h)){
   const key=`store-builds/${build}/${h}/${f.path}`;await mkdir(path.dirname(path.join(root,key)),{recursive:true});await writeFile(path.join(root,key),f.bytes);
   await baza().query(`INSERT INTO store_file_manifest(storage_key,sha256,size_bytes,kind,build_id,created_at) VALUES($1,$2,$3,'candidate',$4,$5)`,[key,sha(f.bytes),f.bytes.length,build,when]);
   await uploadVerified(s3.store,{key,bytes:f.bytes,sha256:sha(f.bytes)});
  }
  await utimes(path.join(root,'store-builds',build,h),when,when);
  return h;
 }
 const dir=(h:string)=>path.join(root,'store-builds',build,h);
 const H:Record<string,string>={};

 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();
  root=await mkdtemp(path.join(os.tmpdir(),'store-s3-'));process.env.ASSET_DIR=root;useObjectStore(s3.store);
  const c=await baza().connect();
  try{
   await c.query('SET session_replication_role=replica');
   await c.query('TRUNCATE store_file_removed,store_version_cleanup');
   for(const n of ['candidate','published','old-edit','open-edit','served','fresh'])H[n]=hex(n+build);
   await c.query(`INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status,candidate_hash,published_hash) VALUES($1,$2,$3,'test','ready',$4,$5)`,[build,randomUUID(),randomUUID(),H.candidate,H.published]);
   await c.query(`INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode,completed_at) VALUES($1,$2,$3,$4,'n','visual',now())`,[randomUUID(),randomUUID(),build,H['old-edit']]);
   await c.query(`INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode) VALUES($1,$2,$3,$4,'n','visual')`,[randomUUID(),randomUUID(),build,H['open-edit']]);
   await c.query(`INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode,completed_at) VALUES($1,$2,$3,$4,'n','visual',now())`,[randomUUID(),randomUUID(),build,H.served]);
   await c.query(`INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode,completed_at) VALUES($1,$2,$3,$4,'n','visual',now())`,[randomUUID(),randomUUID(),build,H.fresh]);
  }finally{c.release();}
  for(const n of ['candidate','published','old-edit','open-edit','served'])await version(n);
  await version('fresh',2);
 });
 afterAll(async()=>{useObjectStore(undefined);delete process.env.ASSET_DIR;await closeDb();await rm(root,{recursive:true,force:true});});

 it('uploads with a readback and a receipt, and does not upload a confirmed file twice',async()=>{
  const bytes=Buffer.from('nowe zdjęcie produktu'),key='0d3c-asset-'+randomUUID();
  persistObject(key,bytes);await uploadsSettled();
  expect(s3.objects.get(OBJECT_PREFIX+key)).toEqual(bytes);
  expect(s3.objects.get(OBJECT_PREFIX+key+'.sha256')?.toString()).toBe(`${sha(bytes)}  ${OBJECT_PREFIX+key}\n`);
  const puts=s3.calls.put;
  expect(await uploadVerified(s3.store,{key,bytes,sha256:sha(bytes)})).toBe('present');expect(s3.calls.put).toBe(puts);
  const broken:ObjectStore={...s3.store,getBytes:async()=>Buffer.from('inne'),getText:async()=>null};
  await expect(uploadVerified(broken,{key:key+'-x',bytes,sha256:sha(bytes)})).rejects.toThrow(/niezgodny/);
  expect(s3.objects.has(OBJECT_PREFIX+key+'-x.sha256')).toBe(false);
 });

 it('keeps cold referenced versions only in S3 and restores them on first use, byte for byte',async()=>{
  // Wersja „served” była niedawno oglądana (czas katalogu odświeżony przy wejściu), więc zostaje na dysku.
  await ensureVersionDir(build,H.served,{root});
  const dry=await runCleanup({mode:'dry-run',offload:'dry-run',store:s3.store,root});
  expect(dry.offload_candidates).toBe(1);expect(await exists(dir(H['old-edit']))).toBe(true);
  const on=await runCleanup({mode:'dry-run',offload:'on',store:s3.store,root});
  expect(on.offloaded).toBe(1);
  expect(await exists(dir(H['old-edit']))).toBe(false);
  for(const n of ['candidate','published','open-edit','served','fresh'])expect(await exists(dir(H[n]))).toBe(true);
  // Spis zostaje: kopia dalej zna te pliki (a w kubełku jest ich potwierdzona kopia).
  expect(Number((await baza().query('SELECT count(*) FROM store_file_manifest WHERE starts_with(storage_key,$1)',[`store-builds/${build}/${H['old-edit']}/`])).rows[0].count)).toBe(2);
  const before=s3.calls.download;
  const [a,b]=await Promise.all([ensureVersionDir(build,H['old-edit'],{root}),ensureVersionDir(build,H['old-edit'],{root})]);
  expect(a).toBe(dir(H['old-edit']));expect(b).toBe(a);expect(s3.calls.download-before).toBe(2);
  for(const f of files(H['old-edit']))expect(await readFile(path.join(a,f.path))).toEqual(f.bytes);
  expect((await readdir(path.join(root,'store-builds',build))).filter(n=>n.startsWith('.'))).toEqual([]);
 });

 it('refuses a restored version whose bytes differ from the database and leaves nothing half-written',async()=>{
  await runCleanup({mode:'dry-run',offload:'on',store:s3.store,root});
  await utimes(dir(H['old-edit']),new Date(Date.now()-10*DAY),new Date(Date.now()-10*DAY));
  expect((await runCleanup({mode:'dry-run',offload:'on',store:s3.store,root})).offloaded).toBe(1);
  const key=`${OBJECT_PREFIX}store-builds/${build}/${H['old-edit']}/index.html`,good=s3.objects.get(key)!;
  s3.objects.set(key,Buffer.from('podmieniony'));
  await expect(ensureVersionDir(build,H['old-edit'],{root})).rejects.toThrow(/niezgodny/);
  expect(await exists(dir(H['old-edit']))).toBe(false);
  expect((await readdir(path.join(root,'store-builds',build))).filter(n=>n.startsWith('.'))).toEqual([]);
  s3.objects.set(key,good);
  await ensureVersionDir(build,H['old-edit'],{root});expect(await exists(path.join(dir(H['old-edit']),'index.html'))).toBe(true);
 });

 it('restores a product file from S3 only with the SHA256 from the database',async()=>{
  const bytes=Buffer.from('film produktu'),key=`${randomUUID()}-${sha(bytes).slice(0,16)}`;
  await uploadVerified(s3.store,{key,bytes,sha256:sha(bytes)});
  expect(await readFile(await ensureFile(key,sha(bytes),{root}))).toEqual(bytes);
  const other=`${randomUUID()}-x`;await uploadVerified(s3.store,{key:other,bytes,sha256:sha(bytes)});
  await expect(ensureFile(other,'0'.repeat(64),{root})).rejects.toThrow(/niezgodny/);
  expect(await exists(path.join(root,other))).toBe(false);
  await expect(ensureFile('../poza',sha(bytes),{root})).rejects.toThrow();
 });

 it('puts back a version left under an offloading name by an interrupted run',async()=>{
  const trash=path.join(root,'store-builds',build,`.offloading-${H.fresh}-${randomUUID()}`);
  await rename(dir(H.fresh),trash);
  await recoverOffload(root);
  expect(await exists(trash)).toBe(false);expect(await exists(path.join(dir(H.fresh),'index.html'))).toBe(true);
 });
});
