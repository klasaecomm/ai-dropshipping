import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { baza } from './db';
import { validateResult } from './workflow';

/** Revalidate persisted output only: never runs a model, generator or provider. */
export async function revalidateBrandResults(productId:string,apply=false){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId))throw Error('Wymagany UUID produktu.');
 const client=await baza().connect();const updated:any[]=[];
 try{
  await client.query('BEGIN');
  const {rows}=await client.query("SELECT * FROM app_sessions WHERE product_id=$1 AND stage='brand' AND status IN ('partial','completed') AND result IS NOT NULL ORDER BY created_at FOR UPDATE",[productId]);
  for(const session of rows){
   // Recompute these controller checks; retain all other reported missing work.
   const recomputed=new Set(['Niekompletna tożsamość marki.','Brak name_checks.','Logo wymaga poprawy lub zapisanej pozytywnej oceny.','Nie można zweryfikować zapisanego logo.','Logo nie zawiera poprawnego pliku obrazu.']);
   const original={...session.result,missing_requirements:(Array.isArray(session.result.missing_requirements)?session.result.missing_requirements:[]).filter((item:string)=>!recomputed.has(item)&&!/^(Sam znak|Logo z nazwą): /.test(item))};
   const checked=await validateResult(session,original);
   const changed=!isDeepStrictEqual(session.result,checked.result)||session.status!==checked.status;
   if(apply&&changed){
    const audit={previous_status:session.status,previous_result:session.result,result:checked.result,status:checked.status};
    const fingerprint=createHash('sha256').update(JSON.stringify(audit)).digest('hex');
    await client.query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,paid,used_units,cost_usd,result,finished_at) VALUES($1,'brand_result_revalidation',$2,'{}','complete',false,0,0,$3,now()) ON CONFLICT(session_id,tool,fingerprint) DO NOTHING",[session.id,fingerprint,audit]);
    await client.query("UPDATE app_sessions SET result=$2,status=$3,message=$4,updated_at=now() WHERE id=$1",[session.id,checked.result,checked.status,checked.status==='completed'?'Etap gotowy.':'Zapisano wynik częściowy. Sprawdź wskazane braki.']);
   }
   updated.push({id:session.id,changed,applied:apply&&changed,status:checked.status,missing_requirements:checked.result.missing_requirements});
  }
  await client.query('COMMIT');return {product_id:productId,sessions:updated};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
