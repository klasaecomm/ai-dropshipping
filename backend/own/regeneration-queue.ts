import { baza,jednaKopia,type Blokada } from '../db';
import { researchOutdated } from '../research-source';

type Start=(productId:string,stage:'own',options:any)=>Promise<{id:string;created:boolean}>;

/** Jedna kopia kolejki na całą bazę (db.ts jednaKopia; blokada na wspólnym połączeniu poda, zapytania na zwykłych połączeniach z puli). */
export const REGENERATION_QUEUE_LOCK:Blokada={klucz:[982771,24]};
/** Explicitly queued backfills survive the operator's browser, this process and deployments.
 * Paid work always starts through createStage, with the same durable request_id on recovery. */
export async function regenerationQueueTick(start:Start){
 await jednaKopia(REGENERATION_QUEUE_LOCK,async sygnal=>{
  const db=baza();
  // A crash between creating the session and recording its ID is recovered without another order.
  await db.query(`UPDATE own_regeneration_queue q SET session_id=s.id,updated_at=now()
   FROM app_sessions s WHERE q.session_id IS NULL AND s.request_id=q.request_id
   AND s.product_id=q.product_id AND s.stage='own'`);
  await db.query(`UPDATE own_regeneration_queue q SET status=v.status,error=v.error,updated_at=now()
   FROM (SELECT q.id,CASE WHEN s.status IN ('queued','running','interrupted') THEN 'running' ELSE s.status END AS status,s.error
    FROM own_regeneration_queue q JOIN app_sessions s ON s.id=q.session_id) v
   WHERE q.id=v.id AND (q.status IS DISTINCT FROM v.status OR q.error IS DISTINCT FROM v.error)`);
  const {rows}=await db.query(`SELECT DISTINCT ON(q.product_id) q.*,p.deleted_at,
    r.status AS research_status,r.result AS research,r.input->'previous'->'supplier'->'selected_product' AS used,
    supplier.result->'selected_product' AS selected,
    EXISTS(SELECT 1 FROM own_regeneration_queue older JOIN app_sessions s ON s.id=older.session_id
     WHERE older.campaign=q.campaign AND older.product_id=q.product_id AND older.position<q.position
     AND s.status IN ('failed','cancelled','interrupted')) AS previous_stopped
   FROM own_regeneration_queue q JOIN ai_product_search_results p ON p.id=q.product_id
   LEFT JOIN LATERAL(SELECT * FROM app_sessions WHERE product_id=q.product_id AND stage='research' ORDER BY created_at DESC LIMIT 1) r ON true
   LEFT JOIN LATERAL(SELECT * FROM app_sessions WHERE product_id=q.product_id AND stage='supplier' ORDER BY created_at DESC LIMIT 1) supplier ON true
   WHERE q.session_id IS NULL AND q.status IN ('queued','blocked')
    AND NOT EXISTS(SELECT 1 FROM own_regeneration_queue older WHERE older.campaign=q.campaign AND older.product_id=q.product_id AND older.position<q.position AND older.session_id IS NULL)
    AND NOT EXISTS(SELECT 1 FROM app_sessions s WHERE s.product_id=q.product_id AND s.stage='own' AND s.status IN ('queued','running'))
    AND NOT EXISTS(SELECT 1 FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
      WHERE s.product_id=q.product_id AND s.stage='own' AND c.paid AND c.status IN ('reserved','uncertain'))
   ORDER BY q.product_id,q.created_at,q.position`);
  for(const q of rows){
   sygnal.throwIfAborted();
   let problem:string|null=q.deleted_at?'Produkt jest usunięty.':q.previous_stopped?'Poprzednia partia wymaga wznowienia.':null;
   if(!problem&&q.research_status!=='completed')problem='Oczekiwanie na ukończenie researchu faktycznego SKU.';
   if(!problem)problem=researchOutdated(q.used,q.selected,q.research);
   if(problem){
    await db.query("UPDATE own_regeneration_queue SET status='blocked',error=$2,updated_at=now() WHERE id=$1 AND (status<>'blocked' OR error IS DISTINCT FROM $2)",[q.id,problem]);
    continue;
   }
   try{
    const session=await start(q.product_id,'own',{request_id:q.request_id,own:{job:'regenerate',creative_ids:q.creative_ids}});
    await db.query("UPDATE own_regeneration_queue SET session_id=$2,status='running',error=NULL,updated_at=now() WHERE id=$1",[q.id,session.id]);
   }catch(error){
    if(sygnal.aborted)throw error;
    // Prerequisite failures wait for the normal product workflow; never bypass its paid-call guard.
    await db.query("UPDATE own_regeneration_queue SET status='blocked',error=$2,updated_at=now() WHERE id=$1 AND (status<>'blocked' OR error IS DISTINCT FROM $2)",[q.id,error instanceof Error?error.message:String(error)]);
   }
  }
 });
}
