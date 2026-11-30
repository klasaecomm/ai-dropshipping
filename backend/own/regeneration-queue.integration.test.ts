import {beforeAll,beforeEach,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,initDb,closeDb} from '../db';
import {researchProductBasis} from '../research-source';
import {regenerationQueueTick} from './regeneration-queue';

const enabled=!!process.env.TEST_DATABASE_URL;
const product=randomUUID();const search=randomUUID();
const selected={ready:true,product_id:'123',sku_id:'456',details:{title:'Domowy produkt',properties:[]}};
async function session(stage:string,status:string,result:any=null,request=randomUUID()){
 return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,status,prompt,prompt_version,input,result) VALUES($1,$2,$3,$4,'test','test',$5,$6) RETURNING *",
  [request,product,stage,status,{previous:{supplier:{selected_product:selected}}},result])).rows[0];
}
async function ready(){await session('supplier','completed',{selected_product:selected});return session('research','completed',{product_basis:researchProductBasis(selected)});}
async function queue(position=0){return (await baza().query("INSERT INTO own_regeneration_queue(campaign,position,request_id,product_id,creative_ids) VALUES('test',$1,$2,$3,$4) RETURNING *",[position,randomUUID(),product,[randomUUID()]])).rows[0];}
const start=vi.fn(async(pid:string,_stage:string,options:any)=>{expect(pid).toBe(product);expect(options.own.job).toBe('regenerate');const s=await session('own','queued',null,options.request_id);return {id:s.id,created:true};});
const state=async(id:string)=>(await baza().query('SELECT * FROM own_regeneration_queue WHERE id=$1',[id])).rows[0];

describe.skipIf(!enabled)('durable own regeneration queue',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  start.mockClear();
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Produkt','produkt','produkt','test','https://example.com/product','https://example.com/ad',90,'Marka','{}','Problem','Powód','Ryzyko','Sprawdź')",[product,search]);
 });
 afterAll(async()=>{await closeDb();});
 it('waits for completed, current SKU research, then starts exactly one batch per product',async()=>{
  await session('supplier','completed',{selected_product:selected});
  const r=await session('research','running');const first=await queue();const second=await queue(10);
  await regenerationQueueTick(start);expect(start).not.toHaveBeenCalled();expect((await state(first.id)).status).toBe('blocked');
  await baza().query("UPDATE app_sessions SET status='completed',result=$2 WHERE id=$1",[r.id,{product_basis:researchProductBasis(selected)}]);
  await regenerationQueueTick(start);await regenerationQueueTick(start);
  expect(start).toHaveBeenCalledTimes(1);expect((await state(first.id)).session_id).toBeTruthy();expect((await state(second.id)).session_id).toBeNull();
  await baza().query("UPDATE app_sessions SET status='completed',result='{}' WHERE id=$1",[(await state(first.id)).session_id]);
  await regenerationQueueTick(start);expect(start).toHaveBeenCalledTimes(2);expect((await state(first.id)).status).toBe('completed');
 });
 it('rejects legacy research and changed SKU specs before any paid work',async()=>{
  await ready();const q=await queue();
  await baza().query("UPDATE app_sessions SET result='{}' WHERE stage='research'");
  await regenerationQueueTick(start);expect(start).not.toHaveBeenCalled();
  await baza().query("UPDATE app_sessions SET result=$1 WHERE stage='research'",[{product_basis:researchProductBasis({...selected,sku_id:'other'})}]);
  await regenerationQueueTick(start);expect(start).not.toHaveBeenCalled();expect((await state(q.id)).error).toContain('zmieniły');
 });
 it('adopts a session created before a crash without submitting a duplicate',async()=>{
  await ready();const q=await queue();const existing=await session('own','queued',null,q.request_id);
  await regenerationQueueTick(start);expect(start).not.toHaveBeenCalled();expect((await state(q.id)).session_id).toBe(existing.id);
 });
 it('does not launch another paid batch after a failed or interrupted prior batch; resume unblocks it',async()=>{
  await ready();const first=await queue();const second=await queue(10);
  await regenerationQueueTick(start);const s=(await state(first.id)).session_id;
  await baza().query("UPDATE app_sessions SET status='failed',error='AI odmówiło' WHERE id=$1",[s]);
  await regenerationQueueTick(start);expect(start).toHaveBeenCalledTimes(1);expect((await state(second.id)).status).toBe('blocked');
  await baza().query("UPDATE app_sessions SET status='interrupted' WHERE id=$1",[s]);
  await regenerationQueueTick(start);expect(start).toHaveBeenCalledTimes(1);
  await baza().query("UPDATE app_sessions SET status='completed',error=NULL WHERE id=$1",[s]);
  await regenerationQueueTick(start);expect(start).toHaveBeenCalledTimes(2);
 });
 it('holds the queue lock across session creation and waits on uncertain paid operations',async()=>{
  await ready();const q=await queue();let release!:()=>void;let entered!:()=>void;
  const gate=new Promise<void>(r=>{release=r;});const started=new Promise<void>(r=>{entered=r;});
  const slow=vi.fn(async(...args:Parameters<typeof start>)=>{entered();await gate;return start(...args);});
  const first=regenerationQueueTick(slow);await started;
  try{await regenerationQueueTick(slow);expect(slow).toHaveBeenCalledTimes(1);}finally{release();await first;}
  const s=(await state(q.id)).session_id;await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[s]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status) VALUES($1,'generate_image','uncertain','{}',true,'uncertain')",[s]);
  await queue(10);await regenerationQueueTick(start);expect(start).toHaveBeenCalledTimes(1);
 });
});
