import {z} from 'zod';
import {baza} from './db';
import {stanLancucha,anuluj} from './srodowisko';
import {attachSharedDomain} from './store-market';

const PENDING='operator_appearance_pending';
export class DesignApprovalRefused extends Error{}
const inputSchema=z.object({build_id:z.string().uuid(),product_id:z.string().uuid(),base_hash:z.string().regex(/^[a-f0-9]{64}$/)});
export function designApprovalProblem(row:any,hash:string,now=Date.now()):string|null{
 if(!row||row.deleted_at)return 'Nieznany sklep';
 if(row.build_mode!=='full'||row.sale_stage!=='design'||row.translation_of||row.trial_batch)return 'Ta akcja dotyczy wyglądu pełnego sklepu przed przygotowaniem sprzedaży';
 if(!row.candidate_url||!row.candidate_hash||row.candidate_hash!==hash)return 'Podgląd zmienił się. Odśwież go przed zatwierdzeniem';
 if(row.published_hash||row.publish_approved_at)return 'Ten sklep przeszedł już do publikacji';
 if(row.lease_until&&new Date(row.lease_until).getTime()>now)return 'Trwa odczyt stanu sklepu. Spróbuj za kilka sekund';
 return null;
}
async function unsettled(c:any,id:string){return !!(await c.query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[id])).rowCount;}
/** Decyzja człowieka o wyglądzie. Nie jest raportem testów i nie zatwierdza domeny ani publikacji. */
export async function approveStoreDesign(source:string,value:unknown){
 const input=inputSchema.parse(value),c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.* FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 FOR UPDATE OF r',[input.build_id,source,input.product_id])).rows[0];
  // Ponowne kliknięcie po zakończeniu nie tworzy drugiej rewizji.
  if(row?.design_report?.kind==='operator_appearance_approval'&&row.design_hash===input.base_hash){await c.query('COMMIT');return {accepted:true,pending:false};}
  const problem=designApprovalProblem(row,input.base_hash);if(problem)throw new DesignApprovalRefused(problem);
  if(await unsettled(c,row.id))throw new DesignApprovalRefused('Najpierw rozlicz trwające lub nieznane operacje sklepu');
  if(row.design_report?.kind!==PENDING||row.design_report?.candidate_hash!==input.base_hash){
   const intent={kind:PENDING,scope:'appearance_only',candidate_hash:input.base_hash,approved_by:source+':authenticated-panel',approved_at:new Date().toISOString()};
   await c.query("UPDATE store_build_runs SET status='blocked',design_report=$2,error='Wygląd zaakceptowany — zatrzymujemy poprzednią pracę przed przygotowaniem sprzedaży',updated_at=now() WHERE id=$1",[row.id,intent]);
  }
  await c.query('COMMIT');return {accepted:true,pending:true};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** Najpierw potwierdzone zatrzymanie wykonawcy; dopiero później setup na tym samym pliku. */
export async function advanceDesignApproval(){
 const row=(await baza().query("SELECT r.* FROM store_build_runs r WHERE r.status='blocked' AND r.design_report->>'kind'=$1 AND r.deleted_at IS NULL ORDER BY r.updated_at LIMIT 1",[PENDING])).rows[0];
 if(!row)return;
 const step=(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1 AND revision=$2 ORDER BY created_at DESC LIMIT 1',[row.id,row.revision])).rows[0];
 let settledState:string|null=null;
 if(step?.gateway_session&&step.srodowisko_run){
  const state=await stanLancucha(step.gateway_session,step.srodowisko_run);
  if(['queued','running','uncertain'].includes(state.stan)){await anuluj(state.przebieg);return;}
  if(!['succeeded','failed','cancelled','interrupted'].includes(state.stan))return;
  settledState=state.stan;
 }
 const c=await baza().connect();try{
  await c.query('BEGIN');
  const current=(await c.query('SELECT * FROM store_build_runs WHERE id=$1 FOR UPDATE',[row.id])).rows[0];
  if(current?.status!=='blocked'||current.design_report?.kind!==PENDING||current.revision!==row.revision){await c.query('ROLLBACK');return;}
  const problem=designApprovalProblem(current,current.design_report.candidate_hash);
  if(problem||await unsettled(c,row.id)){await c.query('ROLLBACK');return;}
  if(step){await c.query("UPDATE store_build_steps SET state=$2,updated_at=now() WHERE id=$1",[step.id,settledState??'cancelled']);}
  // Świadomie przyjęta jest pokazana wersja. Historia nie twierdzi, że AI wykonało oczekujące zmiany.
  await c.query("UPDATE store_build_edits SET completed_at=now(),completed_hash=$2,notes=notes||E'\\n[Operatorka zatwierdziła pokazaną wersję; niewprowadzone zmiany zastąpione jej decyzją.]' WHERE build_id=$1 AND completed_hash IS NULL",[row.id,current.candidate_hash]);
  const report={...current.design_report,kind:'operator_appearance_approval',technical_review_pending:true};
  await c.query("UPDATE store_build_runs SET sale_stage='setup',design_hash=candidate_hash,design_report=$2,design_completed_at=now(),report=NULL,review_session=NULL,edit_id=NULL,edit_mode=NULL,working_hash=NULL,working_updated_at=NULL,revision=revision+1,sale_revision=revision+1,status='queued',error=NULL,updated_at=now() WHERE id=$1",[row.id,report]);
  await c.query('UPDATE store_domain_quotes SET expires_at=LEAST(expires_at,now()) WHERE build_id=$1',[row.id]);
  if(!(await attachSharedDomain(c,row.id)))await c.query("INSERT INTO store_launches(build_id) VALUES($1) ON CONFLICT(build_id) DO UPDATE SET state='searching',error=NULL,next_attempt_at=now() WHERE store_launches.approved_at IS NULL AND store_launches.purchase_started_at IS NULL",[row.id]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
