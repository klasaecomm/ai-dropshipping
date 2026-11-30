import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import type {AddressInfo} from 'node:net';
import os from 'node:os';import path from 'node:path';
import pg from 'pg';
import {baza,closeDb,initDb} from './db';
import {storeBuilderHandler} from './store-builder';
import {buildCapability,buildContext,launchBuild,storefront} from './store-runtime';
import {storeInput,storeWorkingPreviewUpload} from './store-mcp';
const key='working-preview-test-key-at-least-32-characters';
const bundle=(text:string)=>({version:1,files:[{path:'index.html',base64:Buffer.from('<h1>'+text+'</h1><link rel="stylesheet" href="style.css">').toString('base64')},{path:'style.css',base64:Buffer.from('body{color:'+text+'}').toString('base64')}]});
describe.skipIf(!process.env.TEST_DATABASE_URL)('working preview before the build or domain is finished',()=>{
 let root:string,id:string,product:string;
 const panel=async(body:any)=>{const r=await storeBuilderHandler(new Request('http://app/api/store-builder',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r!.status,data:await r!.json()};};
 const upload=(value:any,cap=buildCapability(id),build=id)=>storeWorkingPreviewUpload(new Request(`http://app/api/store-builder/working-preview/${build}?capability=${cap}`,{method:'POST',body:JSON.stringify(value)}),build);
 const shop=(url:string,method='GET')=>storefront(new Request(url,{method,headers:{host:'shops.localhost'}}));
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'working-preview-'));});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});
 beforeEach(async()=>{await baza().query('TRUNCATE store_build_drafts CASCADE');
  // Nowa budowa bierze globalny profil rynku; inne pliki testów zostawiają w bazie inny kraj.
  await baza().query("INSERT INTO app_market_setting(id,market_id,market_ids) VALUES('global','pl-PL',ARRAY['pl-PL']) ON CONFLICT(id) DO UPDATE SET market_id=EXCLUDED.market_id,market_ids=EXCLUDED.market_ids");
  vi.stubEnv('ASSET_DIR',root);vi.stubEnv('STORE_BUILDER_SERVICE_KEY',key);product=randomUUID();
  const saved=await panel({action:'save',product_id:product,template_id:'koffiracha',request_id:randomUUID(),snapshot:{product_id:product,product:{name:'Test'}}});
  id=(await launchBuild('main',{draft_id:saved.data.draft.id,product_id:product,request_id:randomUUID(),build_mode:'full'})).id;
 });
 afterEach(()=>vi.unstubAllEnvs());
 const row=async()=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[id])).rows[0];
 it('shows partial files and subsequent changes while building, without domain, payment or changing the review candidate',async()=>{
  expect((await upload(bundle('red'),'wrong')).status).toBe(401);expect((await upload(bundle('red'),buildCapability(id),randomUUID())).status).toBe(401);
  const first=await (await upload(bundle('red'))).json();expect(first.changed).toBe(true);
  expect(await row()).toMatchObject({status:'queued',sale_stage:'design',candidate_hash:null,report:null,working_hash:first.hash});
  expect((await baza().query('SELECT 1 FROM store_launches WHERE build_id=$1',[id])).rowCount).toBe(0);
  expect(await (await shop(first.url))!.text()).toContain('<h1>red</h1>');expect((await shop(first.url+'checkout','POST'))!.status).toBe(409);
  expect(await (await shop(first.url+'offer'))!.json()).toMatchObject({price:null});
  // Logika koszyka działa już w podglądzie roboczym: plik __cart/store-cart.js i ./cart.json tej wersji (bez kolorów).
  expect(await (await shop(first.url+'__cart/store-cart.js'))!.text()).toContain('w.storeCart = api');
  expect(await (await shop(first.url+'cart.json'))!.json()).toEqual({v:1,language:'pl',locale:'pl-PL',label:null,options:null,limits:{lines:10,quantity:20}});
  const replay=await (await upload(bundle('red'))).json();expect(replay).toMatchObject({hash:first.hash,updated_at:first.updated_at,changed:false});
  const next=await (await upload(bundle('blue'))).json();expect(next.hash).not.toBe(first.hash);
  expect(await (await shop(next.url+'style.css'))!.text()).toContain('blue');expect(await (await shop(first.url))!.text()).toContain('red');
  for(const action of ['status','list']){const data=(await panel({action,build_id:id,product_id:product})).data;const b=action==='status'?data.build:data.builds[0];expect(b).toMatchObject({preview_url:next.url,status:'queued',candidate_url:null});}
  expect((await panel({action:'domain_refresh',build_id:id,product_id:product})).status).toBe(409);
  expect((await panel({action:'publish_approve',build_id:id,product_id:product})).status).toBe(409);
  const ctx=await buildContext(id);expect(ctx.working_preview).toMatchObject({interval_seconds:3});
  expect(await (await storeInput(new Request(ctx.working_preview.state_url),id,'preview-state')).json()).toEqual({open:true,operator_notes:[]});
  expect(await (await storeInput(new Request(ctx.working_preview.sync_script_url),id,'preview-sync')).text()).toContain('def main():');
 });
 it('retains three working versions and leaves final candidates and review evidence intact',async()=>{
  const candidate=path.join(root,'store-builds',id,'a'.repeat(64),'index.html');await mkdir(path.dirname(candidate),{recursive:true});await writeFile(candidate,'candidate evidence');
  const results=[];for(const color of ['red','blue','green','orange','purple'])results.push(await (await upload(bundle(color))).json());
  expect((await readdir(path.join(root,'store-builds',id,'working'))).length).toBe(3);expect(await readFile(candidate,'utf8')).toBe('candidate evidence');
  expect((await shop(results[0].url))!.status).toBe(404);expect((await shop(results.at(-1)!.url))!.status).toBe(200);
 });
 it('rejects tokens and traversal and closes uploads once the final candidate enters review',async()=>{
  expect((await upload(bundle(buildCapability(id)))).status).toBe(422);
  const invalid=bundle('red');invalid.files[0].path='../index.html';expect((await upload(invalid)).status).toBe(422);expect((await row()).working_hash).toBeNull();
  const preview=await (await upload(bundle('red'))).json();await baza().query("UPDATE store_build_runs SET status='reviewing',candidate_hash=$2 WHERE id=$1",[id,'b'.repeat(64)]);
  expect((await upload(bundle('blue'))).status).toBe(409);expect(await row()).toMatchObject({working_hash:preview.hash,candidate_hash:'b'.repeat(64),status:'reviewing'});
  const ctx=await buildContext(id);expect(await (await storeInput(new Request(ctx.working_preview.state_url),id,'preview-state')).json()).toEqual({open:false});
  expect((await shop(preview.url+'checkout','POST'))!.status).toBe(409);
 });
 // Odmowa pod blokadą (budowa zamknięta w trakcie zapisu) nie może zostawić zapisanych plików wersji (do 165 MB).
 it('refusal under the lock (build closed while the files were being written) removes the files just written and keeps the saved preview',async()=>{
  const preview=await (await upload(bundle('red'))).json();
  const working=path.join(root,'store-builds',id,'working');
  expect(await readdir(working)).toEqual([preview.hash]);
  const lock=new pg.Client({connectionString:process.env.TEST_DATABASE_URL});await lock.connect();
  try{
   await lock.query('BEGIN');await lock.query('SELECT 1 FROM store_build_runs WHERE id=$1 FOR UPDATE',[id]);
   const pending=upload(bundle('blue'));
   // Zapis plików przeszedł i zapis czeka na blokadę wiersza.
   await vi.waitFor(async()=>expect((await baza().query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rows[0].n).toBe(1),{timeout:4000});
   expect((await readdir(working)).length).toBe(2);
   await lock.query("UPDATE store_build_runs SET status='reviewing',candidate_hash=$2 WHERE id=$1",[id,'c'.repeat(64)]);await lock.query('COMMIT');
   expect((await pending).status).toBe(409);
  }finally{await lock.end();}
  expect(await readdir(working)).toEqual([preview.hash]);
  expect(await row()).toMatchObject({working_hash:preview.hash,status:'reviewing'});
  expect((await shop(preview.url))!.status).toBe(200);
 });
 it('the actual synchronizer sends edits automatically, excludes private files and exits after handoff',async()=>{
  const site=path.join(root,'site-'+id),config=path.join(root,'config-'+id+'.json');await mkdir(site);
  await mkdir(path.join(site,'src'));await writeFile(path.join(site,'src','index.html'),'<h1>first draft</h1>');await writeFile(path.join(site,'.env'),'private');await mkdir(path.join(site,'node_modules'));await writeFile(path.join(site,'node_modules','secret.js'),'private');
  await mkdir(path.join(site,'ref'));await writeFile(path.join(site,'ref','competitor.html'),'private source');await mkdir(path.join(site,'ads'));await writeFile(path.join(site,'ads','competitor.mp4'),'private source');
  await writeFile(path.join(root,'private.css'),'private');await symlink(path.join(root,'private.css'),path.join(site,'outside.css'));
  let uploads=0;const bodies:any[]=[];
  const server=createServer(async(req,res)=>{
   if(req.url==='/state'){res.setHeader('content-type','application/json');res.end(JSON.stringify({open:['queued','building','repairing'].includes((await row()).status),operator_notes:[{id:'n1',notes:'Większe logo w nagłówku'}]}));return;}
   const chunks:Buffer[]=[];for await(const part of req)chunks.push(part);const body=JSON.parse(Buffer.concat(chunks).toString());bodies.push(body);
   const result=await upload(body);if(result.ok)uploads++;res.writeHead(result.status,{'content-type':'application/json'});res.end(await result.text());
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  await writeFile(config,JSON.stringify({upload_url:base+'/upload',state_url:base+'/state'}));
  const child=spawn('python3',['backend/store-preview-sync.py','--root',site,'--config',config,'--watch'],{stdio:'ignore'});
  let exit:number|null|undefined;child.once('exit',code=>{exit=code;});
  try{
   await vi.waitFor(()=>expect(uploads).toBe(1),{timeout:4000});const first=(await row()).working_hash;
   await writeFile(path.join(site,'src','index.html'),'<h1>changed while the agent is building</h1>');
   await vi.waitFor(()=>expect(uploads).toBe(2),{timeout:5000});expect((await row()).working_hash).not.toBe(first);
   expect(bodies[0].files.map((f:any)=>f.path)).toEqual(['src/index.html','index.html']);
   expect(Buffer.from(bodies[0].files[1].base64,'base64').toString()).toContain('<base href="./src/">');
   // Uwagi operatora z preview-state lądują obok konfiguracji (.agent/), nigdy w katalogu strony ani w paczce podglądu.
   expect(JSON.parse(await readFile(path.join(root,'operator-notes.json'),'utf8'))).toEqual({operator_notes:[{id:'n1',notes:'Większe logo w nagłówku'}]});
   expect(bodies.flatMap(b=>b.files.map((f:any)=>f.path))).not.toContain('operator-notes.json');
   await baza().query("UPDATE store_build_runs SET status='reviewing' WHERE id=$1",[id]);await writeFile(path.join(site,'src','index.html'),'<h1>late write after handoff</h1>');
   await vi.waitFor(()=>expect(exit).toBe(0),{timeout:5000});expect(uploads).toBe(2);
  }finally{
   if(exit===undefined){child.kill('SIGTERM');await new Promise<void>(resolve=>child.once('exit',()=>resolve()));}
   server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
 },18000);
});
