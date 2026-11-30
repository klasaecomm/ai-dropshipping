import {randomUUID} from 'node:crypto';
import {baza} from '../db';
import {activeElapsedMs} from './resume';
import {SETTINGS,parseDecision,eligible,isKnown,type Ad} from './policy';
import {knownProducts,saveCandidate,finish,assertRunning} from './store';
import {mcp} from './runner';

// Explicit recovery of a completed choice after a failed formatting repair.
// No model request or paid search is allowed here. The uncertain repair remains
// in the audit ledger; this only consumes an already received selection.
export async function recoverSavedFinal(id:string,modelCallId:string){
 const db=await baza().connect();const runToken=randomUUID();let decision:ReturnType<typeof parseDecision>;let found:Set<number>;
 try{
  await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(731029,1)');
  const s=(await db.query('SELECT * FROM ai_product_search_sessions WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!s || !['partial','failed','interrupted'].includes(s.status))throw Error('Recovery requires a stopped search.');
  if((await db.query("SELECT 1 FROM ai_product_search_sessions WHERE status='running'")).rowCount)throw Error('Another search is running.');
  const model=(await db.query("SELECT * FROM app_search_model_calls WHERE id=$1 AND session_id=$2 AND status='complete'",[modelCallId,id])).rows[0];
  if(!model || !s.settings?.pending_model_prompt?.startsWith(model.prompt) || Number(s.settings?.pending_model_step)!==Number(s.step))throw Error('The completed response does not match the pending final step.');
  const diagnostics=(await db.query("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_format_error' AND fingerprint=$2",[id,`format-${s.step}`])).rows[0];
  if(!diagnostics?.result.errors?.length || !diagnostics.result.errors.every((e:any)=>e.code==='too_big' && e.path?.length===1 && e.path[0]==='rejected'))throw Error('Only oversized rejection diagnostics may be recovered.');
  decision=parseDecision(model.result.dane ?? JSON.parse(model.result.odpowiedz));
  if(decision.action!=='finish')throw Error('The saved response is not a final choice.');
  const calls=(await db.query('SELECT * FROM ai_product_search_calls WHERE session_id=$1',[id])).rows;
  if(calls.some(c=>c.status!=='complete' && (c.tool==='search_ads' || Number(c.reserved_units)>0)))throw Error('A paid provider outcome is unknown.');
  if(calls.some(c=>c.status==='complete' && Number(c.used_units)>Number(c.reserved_units)))throw Error('Provider cost exceeded its reservation.');
  found=new Set(calls.flatMap(c=>c.status==='complete' && c.tool==='search_ads'?c.result.data as Ad[]:[]).filter(eligible).map(a=>a.id));
  const elapsed=activeElapsedMs(s),remaining=SETTINGS.maxMinutes*60_000-elapsed;
  if(remaining<10_000)throw Error('No active time remains for source verification.');
  const settings={...s.settings,run_token:runToken,run_started_at:new Date().toISOString(),resume_elapsed_ms:elapsed};
  await db.query("UPDATE ai_product_search_sessions SET status='running',settings=$2,error=NULL,message='Odzyskiwanie zapisanego wyboru bez nowych płatnych wywołań',finished_at=NULL,updated_at=now(),deadline_at=now()+($3::text||' milliseconds')::interval WHERE id=$1",[id,settings,remaining]);
  await db.query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,used_units,result,finished_at) VALUES($1,'agent_recovery',$2,$3,'complete',0,$4,now())",[id,randomUUID(),{model_call_id:modelCallId},{source:'completed model response',decision,uncertain_repair_retained:true}]);
  await db.query('COMMIT');
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 try{
  for(const c of decision.candidates){
   const s=await assertRunning(id,runToken);
   const n=(await baza().query('SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1',[id])).rows[0].n;
   if(n>=s.target)break;
   if(!found.has(c.ad_id) || !c.physical_gadget || c.excluded_category || c.already_known)continue;
   const known=await knownProducts();if(known.some(k=>Number(k.ad_id)===c.ad_id))continue;
   const p=await mcp(id,'get_ad',{ad_id:c.ad_id},0,'final',runToken);const ad=p.data as Ad;
   if(eligible(ad) && !isKnown(ad,c,known))await saveCandidate(id,c,ad,runToken);
  }
  const n=(await baza().query('SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1',[id])).rows[0].n;
  await finish(id,`Zapisano ${n} produktów. Odzyskano zapisany wybór i zweryfikowano źródła bez nowych płatnych wyszukiwań.`,false,runToken);
  return {saved:n};
 }catch(error){await finish(id,error instanceof Error?error.message:String(error),true,runToken);throw error;}
}
