// Pas kopii w trakcie wdrożenia: nowy pod nie może brać z kolejki starszej kopii, zanim stary odda swoją — oddana sesja
// czekałaby, a jej agent w środowisku dostawałby „Sesja nie jest aktywna”.
import {beforeAll,beforeEach,afterAll,it,expect,describe} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,initDb,closeDb} from './db';
import {claimCopySession,COPY_CLAIM_SQL,COPY_LANE_LOCK} from './workflow';

let search:string;let ad=100;
const COPY={options:{creative_flow:'copy_v1',agent_flow:'session_v1'}};
// Jedna aktywna sesja etapu na produkt i rynek (app_sessions_active_stage_market): każda kopia ma własny produkt.
async function sesja(o:{status:string;stage?:string;input?:any;created?:string;lease?:string|null}){
 const product=randomUUID();
 await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,'Produkt','f',$4,$5,'https://example.com/p','https://example.com/ad',60,'{}','p','r','r','n')",[product,search,++ad,`f${ad}`,`example.com/p${ad}`]);
 return (await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd,created_at,deadline_at,worker_id,lease_until)
  VALUES($1,$2,$3,'test','test',$4,$5,40,now()-$6::interval,now()+interval '3 hours',$7,${o.lease===undefined||o.lease===null?'NULL':`now()+'${o.lease}'::interval`}) RETURNING id`,
  [randomUUID(),product,o.stage??'creatives',o.input??COPY,o.status,o.created??'0 minutes',o.lease?randomUUID():null])).rows[0].id as string;
}
const przebieg=(sessionId:string,tool='copy_video_step',status='reserved',checkpoint:any={runtime:'srodowisko',sesja:'work:live',przebieg:'work:run'})=>
 baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,provider_checkpoint) VALUES($1,$2,$3,'{}',true,$4,$5)",[sessionId,tool,randomUUID(),status,checkpoint]);

describe.skipIf(!process.env.TEST_DATABASE_URL)('pas kopii: limit wszystkich podów i pierwszeństwo trwających przebiegów',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='copy-lane-test';await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,target,prompt,settings,status) VALUES($1,$2,5,'test','{}','complete')",[search,randomUUID()]);
 });
 afterAll(async()=>{await closeDb();});

 it('nowy pod nie bierze innej kopii, dopóki stary trzyma swoją; potem najpierw odbiera kopię z pracującym agentem',async()=>{
  const starsza=await sesja({status:'queued',created:'2 days'});
  const oddana=await sesja({status:'queued',created:'1 day'});await przebieg(oddana);
  // Kopia trzymana przez stary pod (żywa dzierżawa) zajmuje jedyne miejsce pasa — także dla tego poda.
  const staryPod=await sesja({status:'running',created:'3 days',lease:'60 seconds'});
  // Inne tory nie zajmują miejsca pasa kopii.
  await sesja({status:'running',stage:'research',input:{},lease:'60 seconds'});
  expect(await claimCopySession(1)).toBeNull();
  // Stary pod oddał sesję (albo jego dzierżawa wygasła): z kolejki pierwsza idzie kopia, której agent nadal pracuje.
  await baza().query("UPDATE app_sessions SET status='partial',lease_until=NULL WHERE id=$1",[staryPod]);
  expect(await claimCopySession(1)).toBe(oddana);
  expect((await baza().query('SELECT status,lease_until>now() AS lease FROM app_sessions WHERE id=$1',[oddana])).rows[0]).toEqual({status:'running',lease:true});
  // Miejsce zajęte — starsza kopia czeka; przy limicie 2 rusza.
  expect(await claimCopySession(1)).toBeNull();
  expect(await claimCopySession(2)).toBe(starsza);
 });

 it('pierwszeństwo daje tylko nieodebrany przebieg z uchwytem sesji środowiska; reszta po kolei od najstarszej',async()=>{
  const najstarsza=await sesja({status:'queued',created:'3 days'});
  const odebrana=await sesja({status:'queued',created:'2 days'});await przebieg(odebrana,'copy_video_step','complete');
  const bezUchwytu=await sesja({status:'queued',created:'1 day'});await przebieg(bezUchwytu,'copy_video_step','reserved',{runtime:'srodowisko',submission_key:'research-x'});
  const obrazy=await sesja({status:'queued',created:'1 hour'});await przebieg(obrazy,'stage_agent');
  // Wygasła dzierżawa nie trzyma miejsca (odbiera ją recoverStale).
  await sesja({status:'running',created:'4 days',lease:'-5 minutes'});
  expect(await claimCopySession(1)).toBe(obrazy);
  await baza().query("UPDATE app_sessions SET status='completed',lease_until=NULL WHERE id=$1",[obrazy]);
  expect(await claimCopySession(1)).toBe(najstarsza);
  await baza().query("UPDATE app_sessions SET status='completed',lease_until=NULL WHERE id=$1",[najstarsza]);
  expect(await claimCopySession(1)).toBe(odebrana);
  await baza().query("UPDATE app_sessions SET status='completed',lease_until=NULL WHERE id=$1",[odebrana]);
  expect(await claimCopySession(1)).toBe(bezUchwytu);
 });

 it('dwa pody zajmujące naraz nie przekraczają limitu',async()=>{
  for(let i=0;i<3;i++)await sesja({status:'queued',created:`${i} hours`});
  // Pierwszy pod zajmuje miejsce i jeszcze nie zatwierdził; drugi w tej chwili liczyłby zero zajętych i wziąłby inną kopię.
  const pierwszy=await baza().connect();
  try{
   await pierwszy.query('BEGIN');await pierwszy.query('SELECT pg_advisory_xact_lock($1,$2)',COPY_LANE_LOCK);
   expect((await pierwszy.query(COPY_CLAIM_SQL,[randomUUID(),1])).rowCount).toBe(1);
   let drugiSkonczyl=false;const drugi=claimCopySession(1).finally(()=>{drugiSkonczyl=true;});
   await new Promise(r=>setTimeout(r,300));expect(drugiSkonczyl).toBe(false);
   await pierwszy.query('COMMIT');
   expect(await drugi).toBeNull();
  }finally{pierwszy.release();}
  expect(Number((await baza().query("SELECT count(*) FROM app_sessions WHERE status='running'")).rows[0].count)).toBe(1);
 });
});
