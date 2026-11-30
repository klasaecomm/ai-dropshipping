import {baza,jednaKopia,type Blokada} from './db';
import {higgsfieldRead} from './copy-retry';
import {callCopyTool} from './copy-video-api';
import {copyCapability} from './copy-video';

/** Jedna kopia na całą bazę (db.ts jednaKopia; blokada na wspólnym połączeniu poda, praca na zwykłych połączeniach z puli). */
export const COPY_ANALYSIS_LOCK:Blokada={klucz:[982771,41]};
/** Recover accepted analysis receipts even after the agent ended its turn.
 * No generation, no resume, no invented cost, and no settlement without an ID.
 */
export async function collectCopyAnalyses(){
 await jednaKopia(COPY_ANALYSIS_LOCK,async sygnal=>{
  const db=baza();
  const rows=(await db.query(`SELECT c.id,c.session_id,c.arguments,c.provider_checkpoint FROM app_calls c
   JOIN app_sessions s ON s.id=c.session_id JOIN ad_copy_jobs j ON j.id::text=c.arguments->>'job_id' AND j.session_id=c.session_id
   WHERE c.tool='copy_provider' AND c.status IN ('reserved','uncertain') AND c.arguments->>'provider'='higgsfield'
   AND c.arguments->>'kind'='analysis' AND c.arguments->>'tool'='video_analysis_create'
   AND COALESCE(c.provider_checkpoint->>'provider_id','')<>'' AND (s.stage='creatives' OR s.stage='own' AND COALESCE(s.input->'options'->>'own_film_policy','')<>'') AND s.status NOT IN ('running','queued')
   AND COALESCE(c.provider_checkpoint->>'analysis_checked_at','1970-01-01')::timestamptz<now()-interval '1 minute'
   ORDER BY c.created_at LIMIT 4`)).rows;
  const results=await Promise.allSettled(rows.map(async op=>({op,value:(await higgsfieldRead('video_analysis_status',{video_analyze_id:op.provider_checkpoint.provider_id})).result})));
  for(let i=0;i<results.length;i++){
   sygnal.throwIfAborted();
   const r=results[i];const op=rows[i];
   await db.query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||jsonb_build_object('analysis_checked_at',now()) WHERE id=$1",[op.id]);
   if(r.status!=='fulfilled')continue;
   const v=r.value.value;
   if(!v||v.id!==op.provider_checkpoint.provider_id||!['completed','failed'].includes(v.status))continue;
   if(v.status==='completed'&&(!Array.isArray(v.scenes)||!v.scenes.length))continue;
   await callCopyTool('finish_operation',{job_id:op.arguments.job_id,capability:copyCapability(op.arguments.job_id),operation_key:op.arguments.operation_key,
    status:v.status==='completed'?'complete':'failed',provider_id:v.id,result:{...v,receipt_recovered:true}});
  }
 });
}
