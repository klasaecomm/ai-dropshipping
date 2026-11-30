import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,initDb,closeDb} from './db';
import {approveBrand,createStage} from './workflow';
describe.skipIf(!process.env.TEST_DATABASE_URL)('brand approval no longer starts the retired media stage',()=>{
 let product:string,brand:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE app_sessions,ai_product_search_sessions CASCADE');product=randomUUID();const search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Product','test',$1::text,$1::text,'https://source.test/product','https://source.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  for(const stage of ['research','store','supplier','brand']){
   const result=stage==='brand'?{name:'Prepared brand',approval:{status:'pending'},logo_asset_id:randomUUID(),logo_mark_asset_id:randomUUID(),missing_requirements:[]}:stage==='supplier'?{selected_product:{ready:true,product_id:'ali',sku_id:'sku',assets:[],details:{title:'Actual SKU'}}}:{assets:[]};
   const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result) VALUES($1,$2,$3,'test','test','{}','completed',$4) RETURNING id",[randomUUID(),product,stage,result])).rows[0];if(stage==='brand')brand=s.id;
  }
 });
 afterAll(closeDb);
 it('rejects partial brand approval',async()=>{
  await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[brand]);
  await expect(approveBrand(product,brand)).rejects.toThrow('gotowym logo');
 });
 it('approves the brand without enqueueing paid media work and refuses new media sessions',async()=>{
  expect(await approveBrand(product,brand)).toEqual({id:brand,approval:'approved'});
  expect((await baza().query("SELECT count(*) FROM app_sessions WHERE product_id=$1 AND stage='media'",[product])).rows[0].count).toBe('0');
  await expect(createStage(product,'media',{request_id:randomUUID()})).rejects.toThrow('wycofany');
 });
});
