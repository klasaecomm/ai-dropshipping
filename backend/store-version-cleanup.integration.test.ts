import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readdir,rm,stat,utimes,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {BACKUP_PREFIX,runCleanup,cleanupTick} from './store-version-cleanup';
import type {ObjectStore} from './object-store';

const hex=(s:string)=>createHash('sha256').update(s).digest('hex');
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const DAY=86_400_000;
const exists=(p:string)=>stat(p).then(()=>true,()=>false);

/** Kubełek w pamięci: obiekty i potwierdzenia jak po przebiegu assets-backup. */
function fakeStore(){
 const objects=new Map<string,Buffer>();let versioning:string|null='Enabled';
 const store:ObjectStore={bucket:'test',versioning:async()=>versioning,
  list:async prefix=>new Map([...objects].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,v.length])),
  getText:async key=>objects.get(key)?.toString('utf8')??null,getBytes:async key=>objects.get(key)??null,
  download:async()=>{throw Error('nie w tym teście');},put:async(key,body)=>{objects.set(key,Buffer.from(body));}};
 const backup=(key:string,bytes:Buffer,receiptSha=sha(bytes))=>{objects.set(BACKUP_PREFIX+key,bytes);objects.set(BACKUP_PREFIX+key+'.sha256',Buffer.from(`${receiptSha}  ${BACKUP_PREFIX+key}\n`));};
 return {store,objects,backup,setVersioning:(v:string|null)=>{versioning=v;}};
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('store version cleanup',()=>{
 let root:string;const s3=fakeStore();
 const build=randomUUID(),translation=randomUUID();
 const files=(h:string)=>[{path:'index.html',bytes:Buffer.from('<h1>'+h+'</h1>')},{path:'img/variant-Złocisty.jpg',bytes:Buffer.from('jpg '+h)}];
 /** Wersja na dysku i w spisie (stara, chyba że fresh), z kopią w kubełku, chyba że backup=false. */
 async function version(name:string,o:{ageDays?:number;backup?:boolean;extraFile?:boolean;badReceipt?:boolean}={}){
  const h=hex(name+build),dir=path.join(root,'store-builds',build,h),when=new Date(Date.now()-(o.ageDays??10)*DAY);
  for(const f of files(h)){
   const key=`store-builds/${build}/${h}/${f.path}`;await mkdir(path.dirname(path.join(root,key)),{recursive:true});await writeFile(path.join(root,key),f.bytes);
   await baza().query(`INSERT INTO store_file_manifest(storage_key,sha256,size_bytes,kind,build_id,created_at) VALUES($1,$2,$3,'candidate',$4,$5)`,[key,sha(f.bytes),f.bytes.length,build,when]);
   if(o.backup!==false)s3.backup(key,f.bytes,o.badReceipt?'0'.repeat(64):undefined);
  }
  if(o.extraFile)await writeFile(path.join(dir,'unlisted.txt'),'x');
  await utimes(dir,when,when);
  return h;
 }
 const manifest=async(h:string)=>Number((await baza().query('SELECT count(*) FROM store_file_manifest WHERE starts_with(storage_key,$1)',[`store-builds/${build}/${h}/`])).rows[0].count);
 const removedRows=async(h:string)=>(await baza().query('SELECT removed_at FROM store_file_removed WHERE starts_with(storage_key,$1)',[`store-builds/${build}/${h}/`])).rows;
 const backdateMarks=()=>baza().query("UPDATE store_file_removed SET marked_at=marked_at-interval '5 hours' WHERE removed_at IS NULL");
 const onDisk=(h:string)=>exists(path.join(root,'store-builds',build,h,'index.html'));
 let H:Record<string,string>={};

 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();
  root=await mkdtemp(path.join(os.tmpdir(),'store-cleanup-'));
  const c=await baza().connect();
  try{
   await c.query("SET session_replication_role=replica");
   await c.query('CREATE TABLE IF NOT EXISTS zz_cleanup_test_refs(note text)');
   // Oznaczenia z poprzednich uruchomień na tej samej bazie testowej dotyczą innych katalogów.
   await c.query('TRUNCATE store_file_removed,store_version_cleanup');
   const names=['candidate','published','design','edit','translated','mentioned','running-step','finished-step','no-backup','unlisted','bad-receipt','plain-a','plain-b','recent','newest-a','newest-b','late-reference','rewritten'];
   for(const name of names)H[name]=hex(name+build);
   await c.query(`INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status,candidate_hash,published_hash,design_hash) VALUES($1,$2,$3,'test','ready',$4,$5,$6)`,
    [build,randomUUID(),randomUUID(),H.candidate,H.published,H.design]);
   await c.query(`INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status,translation_of,translation_source_hash) VALUES($1,$2,$3,'test','ready',$4,$5)`,
    [translation,randomUUID(),randomUUID(),build,H.translated]);
   await c.query(`INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode) VALUES($1,$2,$3,$4,'n','visual')`,[randomUUID(),randomUUID(),build,H.edit]);
   await c.query('INSERT INTO zz_cleanup_test_refs VALUES($1)',[`zamówienie ze strony https://sklep.example/__review/${H.mentioned}/`]);
   await c.query(`INSERT INTO store_build_steps(id,build_id,kind,revision,request_key,request_body,state) VALUES($1,$2,'repair',1,$3,$4,'running')`,[randomUUID(),build,randomUUID(),JSON.stringify({hash:H['running-step']})]);
   await c.query(`INSERT INTO store_build_steps(id,build_id,kind,revision,request_key,request_body,state) VALUES($1,$2,'review',1,$3,$4,'processed')`,[randomUUID(),build,randomUUID(),JSON.stringify({hash:H['finished-step']})]);
   for(const name of names)await version(name,{ageDays:({'newest-a':0,'newest-b':0.1,recent:2} as Record<string,number>)[name],backup:name!=='no-backup',extraFile:name==='unlisted',badReceipt:name==='bad-receipt'});
  }finally{c.release();}
 });
 afterAll(async()=>{await baza().query('DROP TABLE IF EXISTS zz_cleanup_test_refs');await closeDb();await rm(root,{recursive:true,force:true});});

 it('dry run lists only unreferenced, old, fully listed and backed-up versions, and changes nothing',async()=>{
  const r=await runCleanup({mode:'dry-run',store:s3.store,root});
  const listed=new Set(r.list.map(x=>x.hash));
  expect([...listed].sort()).toEqual([H['finished-step'],H['plain-a'],H['plain-b'],H['late-reference'],H.rewritten].sort());
  expect(r.list.every(x=>x.backup==='verified'&&x.files===2&&x.bytes>0&&x.age_days>=9)).toBe(true);
  expect(r.kept).toMatchObject({referenced:7,newest:2,recent:1,unlisted_files:1,no_backup:2});
  expect(r.candidates).toBe(5);expect(r.marked).toBe(0);
  for(const h of Object.values(H)){expect(await onDisk(h)).toBe(true);expect(await manifest(h)).toBe(2);}
 });

 it('does not delete anything without a versioned bucket',async()=>{
  s3.setVersioning('Suspended');
  const r=await runCleanup({mode:'on',store:s3.store,root});
  s3.setVersioning('Enabled');
  expect(r.s3).toBe('no_versioning');expect(r.marked).toBe(0);
  expect(await manifest(H['plain-a'])).toBe(2);
 });

 it('marks first and removes the directory only after the grace period; later references restore the version',async()=>{
  const first=await runCleanup({mode:'on',store:s3.store,root});
  expect(first.marked).toBe(5);expect(first.removed).toBe(0);
  for(const name of ['plain-a','late-reference','rewritten']){expect(await manifest(H[name])).toBe(0);expect(await onDisk(H[name])).toBe(true);}
  expect(await manifest(H['bad-receipt'])).toBe(2);
  // Kopia startująca teraz nie widzi już oznaczonych plików; przed upływem okna nic nie znika.
  expect((await runCleanup({mode:'on',store:s3.store,root})).removed).toBe(0);
  // W oknie: nowe odniesienie do jednej wersji i ponowny zapis tej samej paczki drugiej.
  await baza().query(`INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,mode) VALUES($1,$2,$3,$4,'n','visual')`,[randomUUID(),randomUUID(),build,H['late-reference']]);
  const again=files(H.rewritten);
  for(const f of again)await baza().query(`INSERT INTO store_file_manifest(storage_key,sha256,size_bytes,kind,build_id) VALUES($1,$2,$3,'candidate',$4)`,[`store-builds/${build}/${H.rewritten}/${f.path}`,sha(f.bytes),f.bytes.length,build]);
  await utimes(path.join(root,'store-builds',build,H.rewritten),new Date(),new Date());
  await backdateMarks();
  const second=await runCleanup({mode:'on',store:s3.store,root});
  expect(second.removed).toBe(3);expect(second.restored).toBe(2);
  for(const name of ['plain-a','plain-b','finished-step']){expect(await onDisk(H[name])).toBe(false);expect((await removedRows(H[name])).every(r=>r.removed_at)).toBe(true);}
  for(const name of ['late-reference','rewritten']){expect(await onDisk(H[name])).toBe(true);expect(await manifest(H[name])).toBe(2);expect(await removedRows(H[name])).toEqual([]);}
  for(const name of ['candidate','published','design','edit','translated','mentioned','running-step','no-backup','unlisted','bad-receipt','recent','newest-a','newest-b'])expect(await onDisk(H[name])).toBe(true);
  // Kubełek nietknięty: usunięte z dysku pliki dalej mają kopię.
  expect(s3.objects.has(`${BACKUP_PREFIX}store-builds/${build}/${H['plain-a']}/img/variant-Złocisty.jpg`)).toBe(true);
  expect((await readdir(path.join(root,'store-builds',build))).filter(n=>n.startsWith('.removing-'))).toEqual([]);
 });

 it('puts back a directory left under a trash name by an interrupted run',async()=>{
  const h=await version('interrupted');
  const r1=await runCleanup({mode:'on',store:s3.store,root});expect(r1.marked).toBe(1);
  const dir=path.join(root,'store-builds',build,h),trash=path.join(root,'store-builds',build,`.removing-${h}-${randomUUID()}`);
  const {rename}=await import('node:fs/promises');await rename(dir,trash);
  await runCleanup({mode:'on',store:s3.store,root});
  expect(await exists(trash)).toBe(false);expect(await onDisk(h)).toBe(true);
 });

 it('runs once at a time through the lease and stores the summary',async()=>{
  process.env.STORE_VERSION_CLEANUP='dry-run';process.env.ASSET_DIR=root;
  const [a,b]=await Promise.all([cleanupTick(),cleanupTick()]);
  expect([a,b].filter(Boolean)).toHaveLength(1);
  const row=(await baza().query('SELECT mode,summary,lease_until FROM store_version_cleanup WHERE id=1')).rows[0];
  expect(row.mode).toBe('dry-run');expect(row.lease_until).toBeNull();expect(row.summary.versions).toBeGreaterThan(0);
  delete process.env.STORE_VERSION_CLEANUP;delete process.env.ASSET_DIR;
 });
});
