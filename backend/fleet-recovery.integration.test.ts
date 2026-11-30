import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,initDb,closeDb} from './db';
import {recoverStale,getSession} from './workflow';
import {copyExecutionBody} from './copy-execution';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';

describe.skipIf(!process.env.TEST_DATABASE_URL)('safe autonomous research reconciliation',()=>{
 let product:string;let fake:FakeSrodowisko;
 const execution={request_body:copyExecutionBody('Zrób research',7200),previous_session:null};
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();fake=await fakeSrodowisko();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE app_sessions,ai_product_search_sessions CASCADE');product=randomUUID();const search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Product','test',$1::text,$1::text,'https://source.test/product','https://source.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);fake.calls.length=0;fake.sessions.clear();fake.runs.clear();
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});afterAll(async()=>{await fake.close();await closeDb();});
 async function seed(checkpoint:any,status='interrupted'){
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,deadline_at,error) VALUES($1,$2,'research','test','test','{}',$3,now()+interval '1 hour','timeout') RETURNING *",[randomUUID(),product,status])).rows[0];
  const c=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,'research_step','metodyka','{}',true,'uncertain',$2) RETURNING *",[s.id,checkpoint])).rows[0];return {s,c};
 }
 it('late environment confirmation saves the exact handle then queues the same session without a second job',async()=>{
  // Przebieg przyjęty przez środowisko, ale odpowiedź na POST zginęła: odczyt tym samym kluczem i tą samą treścią.
  const accepted=await (await fetch(fake.url+'/v1/sessions',{method:'POST',headers:{authorization:`Bearer ${fake.apiKey}`,'content-type':'application/json','idempotency-key':'research-call'},body:JSON.stringify(execution.request_body)})).json();
  fake.calls.length=0;
  const {s,c}=await seed({runtime:'srodowisko',execution,submission_key:'research-call'});
  await recoverStale();expect((await getSession(s.id)).status).toBe('queued');
  expect((await baza().query('SELECT provider_checkpoint FROM app_calls WHERE id=$1',[c.id])).rows[0].provider_checkpoint).toMatchObject({submission_key:'research-call',sesja:accepted.session_id,przebieg:accepted.run_id});
  expect(fake.sessions.size).toBe(1);expect(fake.calls.map(x=>x.headers['idempotency-key'])).toEqual(['research-call']);
 });
 it('never contacts the old gateway for a legacy turn, an older keyless timeout, or a cancelled session',async()=>{
  const legacy=await seed({submission_key:'research-legacy'}),keyless=await seed(null),cancelled=await seed({runtime:'srodowisko',execution,sesja:'known'},'cancelled');
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  await recoverStale();
  for(const {s} of [legacy,keyless])expect((await getSession(s.id)).status).toBe('interrupted');expect((await getSession(cancelled.s.id)).status).toBe('cancelled');
  expect(fetcher).not.toHaveBeenCalled();
 });
});
