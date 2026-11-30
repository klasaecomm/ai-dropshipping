import {baza} from './db';
import {storeDrift} from './store-drift';
import {startSupplierEdit,EditRefused} from './store-edits';

// Worker, nie otwarcie panelu: działa również bez przeglądarki. Każda budowa ma blokadę w transakcji startSupplierEdit.
// Trwająca budowa kończy swój krok; po odbiorze następny przebieg dogoni najnowszy zatwierdzony wybór dostawcy.
export async function syncStoreSuppliers(){
 const products=(await baza().query(`SELECT DISTINCT d.product_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id
  JOIN ai_product_search_results p ON p.id=d.product_id AND p.deleted_at IS NULL
  WHERE d.source='ai' AND r.deleted_at IS NULL AND r.build_mode='full' AND r.candidate_hash IS NOT NULL
  AND (r.status IN ('ready','awaiting_publish') OR (r.status='blocked' AND r.error LIKE 'Realizacja zamówień zablokowana: produkt źródłowy AliExpress zniknął%'))
  AND r.edit_mode IS NULL AND (r.lease_until IS NULL OR r.lease_until<now())`)).rows;
 for(const p of products){
  try{
   const drifts=await storeDrift(p.product_id);
   for(const d of drifts){
    if(d.adapting||d.sync_problem||!['ready','awaiting_publish','blocked'].includes(d.status))continue;
    try{await startSupplierEdit('ai',d.build_id,p.product_id,'system:supplier-sync','',true);}
    catch(e){if(!(e instanceof EditRefused))throw e;}
   }
  }catch(e){console.error('[store-supplier-sync]',p.product_id,e instanceof Error?e.message:String(e));}
 }
}
