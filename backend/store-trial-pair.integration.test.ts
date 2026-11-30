// Wybór pary serii podglądów bez sieci pod blokadą — prawdziwy PostgreSQL, atrapa stanu łańcucha środowiska wykonawczego.
// Wcześniej stanLancucha (sieć, bez limitu czasu) szło w transakcji z blokadą serii i FOR UPDATE na budowach.
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
const env=vi.hoisted(()=>({during:null as null|(()=>Promise<void>),calls:0}));
vi.mock('./srodowisko',async original=>({...await original<typeof import('./srodowisko')>(),
 stanLancucha:async()=>{env.calls++;await env.during?.();return {stan:'failed',blad:{reason:'rate_limit',error:'Run stopped: rate_limit',error_code:'rate_limit'}};}}));
import {baza,closeDb,initDb} from './db';
import {selectTrialPair} from './store-runtime';

describe.skipIf(!process.env.TEST_DATABASE_URL)('wybór pary serii podglądów',()=>{
 let batch:string,blocked:string,ready:string,step:string;
 const openWork=async()=>Number((await baza().query("SELECT (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state LIKE 'idle in transaction%')+(SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted) AS n")).rows[0].n);
 const run=async(status:string)=>{
  const draft=randomUUID(),id=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'main',$2,$3,'h','koffiracha','2026-10-05.2','{}'::jsonb,'awaiting_instruction','pl-PL')",[draft,randomUUID(),randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,trial_batch,offer,error) VALUES($1,$2,$3,'v','visual_preview',$4,'setup','pl-PL',$5,'{}'::jsonb,$6)",[id,draft,randomUUID(),status,batch,status==='blocked'?'Run stopped: rate_limit':null]);
  return id;
 };
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 afterAll(closeDb);
 beforeEach(async()=>{
  env.during=null;env.calls=0;batch='para-'+randomUUID().slice(0,8);
  blocked=await run('blocked');ready=await run('ready');step=randomUUID();
  await baza().query("INSERT INTO store_build_steps(id,build_id,kind,revision,request_key,request_body,gateway_session,srodowisko,srodowisko_run,state) SELECT $1,$2,'build',revision,$3,'{}'::jsonb,'sesja-a',true,'run-a','failed' FROM store_build_runs WHERE id=$2",[step,blocked,'store:'+randomUUID()]);
 });

 it('stan łańcucha w środowisku odczytany bez otwartej transakcji i blokady; potem ta sama sesja wznawia krok',async()=>{
  const seen:number[]=[];env.during=async()=>{seen.push(await openWork());};
  const control=await selectTrialPair('main',batch,[blocked,ready]);
  expect(env.calls).toBe(1);expect(seen).toEqual([0]);
  expect(control).toMatchObject({batch,selected_build_ids:[blocked,ready]});
  expect((await baza().query('SELECT state,gateway_session,previous_session,resume_epoch FROM store_build_steps WHERE id=$1',[step])).rows[0]).toEqual({state:'waiting',gateway_session:null,previous_session:'sesja-a',resume_epoch:1});
  expect((await baza().query('SELECT status,error FROM store_build_runs WHERE id=$1',[blocked])).rows[0]).toEqual({status:'building',error:null});
 });

 it('krok zmieniony w trakcie odczytu środowiska: nic nie wznawiamy na starym stanie, prośba o ponowny wybór',async()=>{
  env.during=async()=>{await baza().query('UPDATE store_build_steps SET resume_count=resume_count+1 WHERE id=$1',[step]);};
  await expect(selectTrialPair('main',batch,[blocked,ready])).rejects.toThrow('Stan budowy zmienił się w trakcie wyboru');
  expect((await baza().query('SELECT state,gateway_session FROM store_build_steps WHERE id=$1',[step])).rows[0]).toEqual({state:'failed',gateway_session:'sesja-a'});
  expect((await baza().query('SELECT status FROM store_build_runs WHERE id=$1',[blocked])).rows[0].status).toBe('blocked');
  expect((await baza().query('SELECT 1 FROM store_trial_batches WHERE batch=$1',[batch])).rowCount).toBe(0);
  // Kolejny wybór (bez zmiany w trakcie) przechodzi.
  env.during=null;await selectTrialPair('main',batch,[blocked,ready]);
  expect((await baza().query('SELECT state FROM store_build_steps WHERE id=$1',[step])).rows[0].state).toBe('waiting');
 });
});
