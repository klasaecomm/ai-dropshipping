import {createHash,randomUUID} from 'node:crypto';
import {baza} from './db';
import {plannedStoreResult,validateResult} from './workflow';

export const WORKSPACE_REPAIR_VERSION='2026-10-02.1';
// Reconcile metadata using only saved files and evidence. No model/provider,
// generation, reservation, budget reset or queue operation is performed.
export async function repairWorkspace(productId:string,apply=false){
 const db=await baza().connect();
 try{
  await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(982771,3)');
  const {rows}=await db.query('SELECT DISTINCT ON(stage) * FROM app_sessions WHERE product_id=$1 ORDER BY stage,created_at DESC',[productId]);
  const previous=Object.fromEntries(rows.filter(s=>s.result).map(s=>[s.stage,s.result]));
  if(previous.store)previous.store=await plannedStoreResult(previous.store,productId);
  const changes=[];
  for(const stage of ['ads','media']){
   const s=rows.find(row=>row.stage===stage);if(!s?.result||['running','queued'].includes(s.status)||s.input.workspace_repair_version===WORKSPACE_REPAIR_VERSION)continue;
   await db.query('SELECT id FROM app_sessions WHERE id=$1 FOR UPDATE',[s.id]);
   const input={...s.input,previous:{...s.input.previous,...previous},workspace_repair_version:WORKSPACE_REPAIR_VERSION};
   delete input.previous[stage];
   const checked=await validateResult({...s,input},s.result);
   changes.push({id:s.id,stage,before_status:s.status,status:checked.status,completion:checked.result.completion,formats:stage==='ads'?(checked.result.ads as any[]).map(ad=>({id:ad.id,format:ad.format})):undefined,requirements:checked.result.missing_requirements});
   previous[stage]=checked.result;
   if(apply){
    const fingerprint=createHash('sha256').update(WORKSPACE_REPAIR_VERSION).digest('hex');
    await db.query(`INSERT INTO app_calls(id,session_id,tool,fingerprint,arguments,status,result,paid,reserved_usd,cost_usd,finished_at)
      VALUES($1,$2,'workspace_repair',$3,$4,'complete',$5,false,0,0,now()) ON CONFLICT(session_id,tool,fingerprint) DO NOTHING`,[randomUUID(),s.id,fingerprint,{version:WORKSPACE_REPAIR_VERSION},{before:{input:s.input,result:s.result,status:s.status},after:{input,result:checked.result,status:checked.status}}]);
    await db.query('UPDATE app_sessions SET input=$2,result=$3,status=$4,updated_at=now() WHERE id=$1',[s.id,input,checked.result,checked.status]);
   }
  }
  await db.query(apply?'COMMIT':'ROLLBACK');return {applied:apply,product_id:productId,planned_media:previous.store?.assets?.length??0,changes};
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
