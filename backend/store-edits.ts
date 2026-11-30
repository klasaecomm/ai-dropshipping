import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {baza} from './db';
import {anuluj,sesja} from './srodowisko';
import {workingPreviewKept} from './store-working-preview';
import {storeTargetSchema} from '../shared/store-studio';
import {canResumeDeliverySetup} from './store-delivery-confirmation';
import {storeOperatorWait,storeSystemWait} from './store-progress';
import {canRepeatReview,stepContinuable} from './store-review-repeat';
import {environmentFailure} from '../shared/failure-reason';
import {storeBlocker} from './store-blocker';
import {nbpRates} from './store-pricing';
import {plnConverter} from './delivery-rule';
import {storeDrift,supplierSyncProblem,supplierEditNotes,supplierSourceGone} from './store-drift';
export {storeTargetSchema} from '../shared/store-studio';

const stable=(v:unknown):string=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
export const storeEditSchema=z.object({build_id:z.string().uuid(),product_id:z.string().uuid(),request_id:z.string().uuid(),
 base_hash:z.string().regex(/^[a-f0-9]{64}$/),notes:z.string().trim().min(3).max(12000),target:storeTargetSchema.nullable().default(null)});
export function canEditStore(row:any){
 const failed=['blocked','failed'].includes(row.status)&&['processed','succeeded','failed','interrupted','cancelled'].includes(row.execution_state);
 return !!row.candidate_hash&&(failed||(!row.edit_mode&&(['ready','awaiting_publish'].includes(row.status)||(row.status==='queued'&&row.sale_stage==='setup'&&!!row.design_completed_at))));
}
// Stan ostatniej poprawki dla panelu (sam „Wstrzymany” i stary komunikat „Poprawka zapisana” nie mówią, co z poprawką): czeka na start, w toku, nieudana z błędem budowy albo wprowadzona.
// Uwagi w trakcie budowy: agent pracuje albo trwa odbiór, a panel pokazuje już stronę tej budowy.
export const canNoteStore=(row:any)=>['building','repairing','reviewing'].includes(row.status)&&!!(row.working_hash||row.preview_url||row.candidate_hash);
export function storeEditState(row:any){
 if(!row.last_edit_id)return null;
 const status=row.last_edit_completed_at?'done':['blocked','failed'].includes(row.status)?'failed':row.status==='queued'&&!row.execution_state?'pending':'in_progress';
 return {id:row.last_edit_id,status,error:status==='failed'?row.error??null:null};
}
/** „Wznów odbiór”: Opus skończył krok po niezaliczonym odbiorze, a jego paczki nikt nie przetworzył (blokada zgłoszona
 *  przez agenta). Ten sam krok przetwarza ponowne uruchomienie budowy (launchBuild), potem niezależny odbiór. */
// Także sklep zatrzymany po odbiorze bez winy strony — blokada środowiska odbioru albo limit odbiorów
// (canRepeatReview): wtedy „Wznów odbiór” zleca sam nowy odbiór tej samej wersji, bez sesji Opusa (store-review-repeat.ts).
export const canResumeReview=(row:any)=>row.status==='blocked'&&!row.deleted_at&&((row.execution_state==='succeeded'&&storeBlocker(row)?.kind==='review')||canRepeatReview(row));
/** Krok zatrzymany przez środowisko (step_error = result.blad kroku): wyczerpane kontynuacje po limicie, przeciążeniu, czasie, utracie maszyny
 *  albo awarii bramki. „Wznów” (resume_build) kontynuuje tę samą sesję z nową pulą — bez nowej płatnej budowy. Sklep
 *  przerwany przez operatorkę i zatrzymany po odbiorze mają własne drogi. */
export const canResumeBuild=(row:any)=>row.status==='blocked'&&!row.deleted_at&&row.error!==STOP_MESSAGE&&row.step_sent===true&&!canResumeReview(row)
 &&stepContinuable({stan:row.execution_state,blad:row.step_error});
/** Powód zatrzymania kroku dla panelu: kategoria, konkret (usługa, HTTP, konto, maszyna) i co sprawdzić (shared/failure-reason.ts). */
export function storeStopReason(row:any){
 if(!['blocked','failed'].includes(row.status)||row.error===STOP_MESSAGE||!row.step_error?.error_code||!['failed','interrupted'].includes(row.execution_state))return null;
 const {title,detail,hint,kind,category}=environmentFailure(row.step_error);return {title,detail,hint,kind,category};
}
export function storeEditView(row:any){const {last_edit_id:_id,last_edit_completed_at:_done,domain_bought:_bought,review_failed:_failed,review_environment:_environment,step_sent:_sent,step_error:_stepError,...rest}=row;return {...rest,blocker:storeBlocker(row),can_resume_build:canResumeBuild(row),stop_reason:storeStopReason(row),can_resume_review:canResumeReview(row),can_repeat_review:canRepeatReview(row),system_wait:storeSystemWait(row),can_resume_delivery:canResumeDeliverySetup(row),can_edit:canEditStore(row),can_note:canNoteStore(row),can_delete:canDeleteStore(row),can_stop:canStopStore(row),operator_wait:storeOperatorWait(row),work_in_progress:['building','reviewing','repairing'].includes(row.status)||(row.status==='queued'&&(row.sale_stage!=='setup'||!!row.edit_mode)),...(row.last_edit_id!==undefined?{last_edit:storeEditState(row)}:{})};}
// „Usuń sklep” (stare sklepy testowe nie zaśmiecają listy): miękkie usunięcie — sklep znika z listy, podglądu,
// etapu produktu i pracy workera; historia i pliki zostają w bazie. Nie w trakcie pracy, nie opublikowany i nie z kupioną domeną.
export function canDeleteStore(row:any){
 const busy=['building','reviewing','repairing','awaiting_publish','publishing'].includes(row.status)||(row.status==='queued'&&(row.sale_stage!=='setup'||!!row.edit_mode));
 return !row.deleted_at&&!busy&&!row.published_hash&&!row.domain_bought;
}
export class DeleteRefused extends Error{}
// „Przerwij budowę”:
// budowa w toku, bez publikacji, kupionej domeny i poprawki gotowego sklepu. Budowa przechodzi w „blocked” (tick jej nie
// prowadzi), a bieżący przebieg agenta w środowisku jest anulowany; settleBlockedStep dopisze jego stan końcowy.
// Potem sklep da się usunąć jak każdy wstrzymany.
export const STOP_MESSAGE='Przerwano na prośbę operatorki';
export function canStopStore(row:any){
 return !row.deleted_at&&!row.published_hash&&!row.domain_bought&&!row.edit_mode&&['queued','building','reviewing','repairing'].includes(row.status);
}
export async function stopStore(source:string,value:unknown){
 const input=z.object({build_id:z.string().uuid(),product_id:z.string().uuid()}).parse(value),c=await baza().connect();
 let step:any;
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.*,EXISTS(SELECT 1 FROM store_launches l WHERE l.build_id=r.id AND l.purchase_started_at IS NOT NULL) AS domain_bought FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 FOR UPDATE OF r',[input.build_id,source,input.product_id])).rows[0];
  if(!row)throw new DeleteRefused('Nieznany sklep');
  if(row.status==='blocked'&&row.error===STOP_MESSAGE){await c.query('COMMIT');return {stopped:true};}
  if(!canStopStore(row))throw new DeleteRefused(row.published_hash||row.domain_bought?'Ten sklep ma kupioną domenę albo był opublikowany — nie przerywamy go z panelu':'Ten sklep nie jest w trakcie budowy');
  // Tick właśnie prowadzi tę budowę: jego zapis mógłby nadpisać przerwanie.
  if(row.lease_until&&new Date(row.lease_until).getTime()>Date.now())throw new DeleteRefused('Trwa odczyt stanu sklepu. Spróbuj za kilka sekund');
  step=(await c.query('SELECT gateway_session,srodowisko_run,state FROM store_build_steps WHERE build_id=$1 AND revision=$2 ORDER BY created_at DESC LIMIT 1',[row.id,row.revision])).rows[0];
  await c.query("UPDATE store_build_runs SET status='blocked',error=$2,updated_at=now() WHERE id=$1",[row.id,STOP_MESSAGE]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 // Środowisko mogło wznowić przebieg pod nowym id — anulujemy bieżący przebieg sesji, nie korzeń łańcucha.
 if(step?.gateway_session&&['queued','running','uncertain'].includes(step.state)){
  try{const current=(await sesja(step.gateway_session)).current_run;if(current?.run_id&&['queued','running'].includes(current.state))await anuluj(current.run_id);}
  catch(e){return {stopped:true,cancel_error:e instanceof Error?e.message:String(e)};}
 }
 return {stopped:true};
}
// Odmowa poprawki z powodem dla operatora (panel pokazywał ogólne „Nie udało się obsłużyć kreatora”).
export class EditRefused extends Error{}
export async function deleteStore(source:string,value:unknown){
 const input=z.object({build_id:z.string().uuid(),product_id:z.string().uuid()}).parse(value),c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.*,EXISTS(SELECT 1 FROM store_launches l WHERE l.build_id=r.id AND l.purchase_started_at IS NOT NULL) AS domain_bought FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 FOR UPDATE OF r',[input.build_id,source,input.product_id])).rows[0];
  if(!row)throw new DeleteRefused('Nieznany sklep');
  if(row.deleted_at){await c.query('COMMIT');return {deleted:true};}
  if(row.published_hash||row.domain_bought)throw new DeleteRefused('Ten sklep ma kupioną domenę albo był opublikowany — nie usuwamy go z panelu');
  if(!canDeleteStore(row))throw new DeleteRefused('Poczekaj na zakończenie obecnej budowy i odbioru');
  if(row.lease_until&&new Date(row.lease_until).getTime()>Date.now())throw new DeleteRefused('Trwa odczyt stanu sklepu. Spróbuj za chwilę');
  // Wstrzymana albo nieudana budowa już nie rozliczy swoich zleceń (np. obrazy „pending” po limicie 429);
  // usunięcie jest miękkie, więc ich rekordy zostają w bazie. Żywy sklep musi je najpierw rozliczyć.
  if(!['blocked','failed'].includes(row.status)&&(await c.query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[row.id])).rowCount)throw new DeleteRefused('Najpierw rozlicz trwające operacje sklepu');
  // Szukanie i propozycje domeny bez zakupu kończą się razem ze sklepem.
  await c.query('DELETE FROM store_launches WHERE build_id=$1 AND purchase_started_at IS NULL',[row.id]);
  await c.query('UPDATE store_build_runs SET deleted_at=now(),updated_at=now() WHERE id=$1',[row.id]);
  await c.query('COMMIT');return {deleted:true};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Zapis zamiaru i przełączenie rewizji są jedną transakcją; worker zleca ją trwałym kluczem jak zwykłą poprawkę odbioru.
export async function requestStoreEdit(source:string,value:unknown){
 const input=storeEditSchema.parse(value),c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.*,(SELECT s.state FROM store_build_steps s WHERE s.build_id=r.id AND s.revision=r.revision ORDER BY s.created_at DESC LIMIT 1) AS execution_state FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL FOR UPDATE OF r',[input.build_id,source,input.product_id])).rows[0];
  if(!row)throw new EditRefused('Nieznany sklep');
  const old=(await c.query('SELECT * FROM store_build_edits WHERE request_id=$1',[input.request_id])).rows[0];
  if(old){
   if(old.build_id!==row.id||old.base_hash!==input.base_hash||old.notes!==input.notes||stable(old.target)!==stable(input.target))throw new EditRefused('Identyfikator poprawki dotyczy innej zmiany');
   await c.query('COMMIT');return {build:storeEditView(row),edit:old};
  }
  // Uwaga do trwającej budowy: bez nowej rewizji i zmiany stanu, bazą jest pokazany podgląd (roboczy albo
  // wersja do odbioru). Agent dostaje ją w get_context i preview-state; czego nie wprowadzi, serwer odsyła mu przed odbiorem.
  if(!canEditStore(row)&&canNoteStore(row)){
   if(![row.working_hash,row.candidate_hash].includes(input.base_hash)&&!(await workingPreviewKept(row.id,input.base_hash)))throw new EditRefused('Podgląd zmienił się. Odśwież go i wskaż element ponownie');
   const note=(await c.query("INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,target,mode,kind) VALUES($1,$2,$3,$4,$5,$6,$7,'note') RETURNING *",[randomUUID(),input.request_id,row.id,input.base_hash,input.notes,input.target,editMode(row)])).rows[0];
   await c.query('COMMIT');return {build:storeEditView(row),edit:note};
  }
  if(!canEditStore(row))throw new EditRefused('Poczekaj na zakończenie obecnej budowy i odbioru');
  if(row.candidate_hash!==input.base_hash)throw new EditRefused('Podgląd zmienił się. Odśwież go i wskaż element ponownie');
  if(row.lease_until&&new Date(row.lease_until).getTime()>Date.now())throw new EditRefused('Trwa odczyt stanu sklepu. Spróbuj za chwilę');
  if((await c.query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[row.id])).rowCount)throw new EditRefused('Najpierw rozlicz trwające operacje sklepu');
  const result=await openEdit(c,row,input);
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Sklep do sprzedaży jeszcze w etapie wyglądu (np. wstrzymany po trzech odbiorach) poprawia wygląd, nie sprzedaż: po zaliczonym
// odbiorze idzie do domeny, a nie od razu do „Opublikuj” (każda budowa z panelu jest sklepem do sprzedaży).
const editMode=(row:any)=>row.edit_mode??(row.build_mode==='visual_preview'||row.sale_stage==='setup'||row.sale_stage==='design'?'visual':'sale');
// Poprawka (z panelu albo z uwag operatora) i przełączenie rewizji w transakcji wołającego.
async function openEdit(c:PoolClient,row:any,input:{request_id:string;base_hash:string;notes:string;target:unknown},kind='edit',supplierKey:string|null=null){
 const id=randomUUID(),mode=editMode(row);
 const edit=(await c.query("INSERT INTO store_build_edits(id,request_id,build_id,base_hash,notes,target,mode,kind,supplier_sync_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[id,input.request_id,row.id,input.base_hash,input.notes,input.target,mode,kind,supplierKey])).rows[0];
 // Poprawka terminu dostawy z bramki publikacji zachowuje zatwierdzenie „Opublikuj”: po zaliczonym odbiorze publikacja rusza sama.
 const next=(await c.query(`UPDATE store_build_runs SET edit_id=$2,edit_mode=$3,status='queued',revision=revision+1,sale_revision=revision+1,
  published_hash=CASE WHEN status='ready' AND build_mode='full' THEN COALESCE(published_hash,candidate_hash) ELSE published_hash END,
  publish_approved_at=CASE WHEN $4 THEN publish_approved_at END,wait_key=NULL,wait_since=NULL,
  working_hash=NULL,working_updated_at=NULL,error=NULL,report=NULL,review_session=NULL,updated_at=now() WHERE id=$1 RETURNING *`,[row.id,id,mode,kind==='delivery_edit'])).rows[0];
 return {build:storeEditView(next),edit};
}
/** Ile automatycznych poprawek terminu może zlecić jedno „Opublikuj”: termin, który zmienia się dalej, zatrzymuje publikację. */
export const DELIVERY_EDIT_LIMIT=2;
/**
 * Termin dostawy zmienił się po odbiorze: serwer sam
 * zleca poprawkę strony z nowym terminem, w miejsce blokady z prośbą o „Edytuj”. Nowy termin trafia do oferty, więc sprawdzenia paczki
 * (deliveryPromiseProblems) wymagają go na stronie, a odbiór przypina go do nowej wersji. Zatwierdzenie „Opublikuj” zostaje —
 * po zaliczonym odbiorze publikacja idzie dalej bez kliknięcia. Zwraca false, gdy limit poprawek tego zatwierdzenia jest wyczerpany
 * albo sklep nie jest już w publikacji (wtedy wołający zatrzymuje publikację jak dotąd).
 */
export async function startDeliveryEdit(id:string,shown:{text:string},fresh:{max_days:number;text:string;basis:string}){
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT * FROM store_build_runs WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!row||row.deleted_at||row.status!=='publishing'||!row.publish_approved_at||!row.candidate_hash){await c.query('ROLLBACK');return false;}
  const used=Number((await c.query("SELECT count(*) AS n FROM store_build_edits WHERE build_id=$1 AND kind='delivery_edit' AND created_at>=$2",[id,row.publish_approved_at])).rows[0].n);
  if(used>=DELIVERY_EDIT_LIMIT){await c.query('ROLLBACK');return false;}
  await c.query("UPDATE store_build_runs SET offer=COALESCE(offer,'{}'::jsonb)||jsonb_build_object('delivery_promise',$2::jsonb) WHERE id=$1",
   [id,JSON.stringify({max_days:fresh.max_days,text:fresh.text,basis:fresh.basis})]);
  const notes=`AUTOMATYCZNA POPRAWKA TERMINU DOSTAWY przed publikacją: termin dostawy oferty zmienił się po odbiorze. Ta wersja strony podaje „${shown.text}”, a oferta ma teraz „${fresh.text}” (context.offer.delivery_promise). Zamień termin dostawy wszędzie, gdzie strona go podaje — przy cenie, w FAQ, regulaminie, na stronie zwrotów, w kontakcie i w treściach maili — na dokładnie „${fresh.text}”. Nie zmieniaj niczego innego: wygląd, teksty, cena, SKU, zdjęcia i materiały zostają bez zmian.`;
  await openEdit(c,row,{request_id:randomUUID(),base_hash:row.candidate_hash,notes,target:null},'delivery_edit');
  await c.query('COMMIT');return true;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/**
 * „Dostosuj sklep do nowej oferty” (dostawca zmienił się po publikacji, a sklep dalej sprzedawałby i zamawiał starą aukcję): zwykła poprawka gotowego sklepu (rewizja+1, wersja live zostaje) z notatką o rozjazdach (store-drift.ts). Kliknięcie operatorki
 * jest zgodą na publikację dostosowanej wersji: po zaliczonym odbiorze sklep publikuje się sam (jak poprawka terminu); cenę poniżej kosztu
 * albo bez zatwierdzenia zatrzyma publikacja jak dotąd.
 */
export async function startSupplierEdit(source:string,buildId:string,productId:string,actor:string,notes:string,automatic=false){
 // Kurs pobrany przed transakcją — żadne oczekiwanie na sieć nie trzyma blokady budowy.
 const toPln=automatic?plnConverter(await nbpRates().catch(()=>null)):undefined;
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.*,(SELECT s.state FROM store_build_steps s WHERE s.build_id=r.id AND s.revision=r.revision ORDER BY s.created_at DESC LIMIT 1) AS execution_state FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL FOR UPDATE OF r',[buildId,source,productId])).rows[0];
  if(!row)throw new EditRefused('Nieznany sklep');
  if(!canEditStore(row)||(['blocked','failed'].includes(row.status)&&!(automatic&&supplierSourceGone(row))))throw new EditRefused('Sklep jest w trakcie pracy — „Dostosuj sklep” będzie dostępne, gdy skończy.');
  if(row.lease_until&&new Date(row.lease_until).getTime()>Date.now())throw new EditRefused('Trwa odczyt stanu sklepu. Spróbuj za chwilę');
  if((await c.query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[row.id])).rowCount)throw new EditRefused('Najpierw rozlicz trwające operacje sklepu');
  let supplierKey:string|null=null;
  if(automatic){
   // Blokada budowy serializuje pody. Odczyt aktualnego wyboru w tej samej transakcji: nie przepisujemy nowej decyzji starym celem.
   const sp=(await c.query("SELECT result->'selected_product' AS sp FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1 FOR SHARE",[productId])).rows[0]?.sp;
   const problem=supplierSyncProblem(sp,null);if(problem)throw new EditRefused(problem);
   const drift=(await storeDrift(productId,{sp,db:c,toPln})).find(d=>d.build_id===buildId);
   if(!drift?.items.length)throw new EditRefused('Sklep pasuje już do obecnej oferty.');
   if(drift.sync_problem)throw new EditRefused(drift.sync_problem);
   supplierKey=drift.sync_key;
   const last=(await c.query("SELECT supplier_sync_key FROM store_build_edits WHERE build_id=$1 AND kind='supplier_edit' ORDER BY created_at DESC LIMIT 1",[buildId])).rows[0];
   if(last?.supplier_sync_key===supplierKey)throw new EditRefused('Ta oferta ma już zleconą aktualizację sklepu.');
   if(supplierSourceGone(row)&&!drift.items.some(i=>i.kind==='offer'))throw new EditRefused('Czekam na nowe źródło zamiast usuniętej aukcji.');
   notes=supplierEditNotes(drift.items,sp);
  }
  const result=await openEdit(c,row,{request_id:randomUUID(),base_hash:row.candidate_hash,notes:notes.slice(0,12000),target:null},'supplier_edit',supplierKey);
  // Automatyczna poprawka nie publikuje pierwszej wersji bez zgody. Sklep już opublikowany wraca sam po odbiorze.
  if(row.build_mode==='full'&&(!automatic||row.published_hash||row.publish_approved_at||row.status==='ready')){
   await c.query('UPDATE store_build_runs SET publish_approved_at=now(),publish_approved_by=$2 WHERE id=$1',[row.id,actor]);
   result.build.publish_approved_at=new Date().toISOString();
  }
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
const PENDING_NOTES="SELECT * FROM store_build_edits WHERE build_id=$1 AND kind='note' AND completed_hash IS NULL ORDER BY created_at";
// Uwagi, które zastały gotowy sklep: odbiór minął bez nich, więc serwer sam zleca zwykłą poprawkę
// (rewizja+1, jak z panelu) z ich treścią. Te same strażniki co w panelu: stan sklepu i rozliczone operacje. Wstrzymaną
// budowę wznawia operator — jego poprawka z panelu zabiera czekające uwagi (context.operator_notes).
export async function startNotesEdit(id:string){
 if(!(await baza().query(PENDING_NOTES,[id])).rowCount)return null;
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.*,(SELECT s.state FROM store_build_steps s WHERE s.build_id=r.id AND s.revision=r.revision ORDER BY s.created_at DESC LIMIT 1) AS execution_state FROM store_build_runs r WHERE r.id=$1 FOR UPDATE',[id])).rows[0];
  const notes=(await c.query(PENDING_NOTES,[id])).rows;
  const open=!!row&&!row.deleted_at&&canEditStore(row)&&!['blocked','failed'].includes(row.status)&&(row.status!=='queued'||!row.execution_state);
  if(!notes.length||!open||(await c.query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[id])).rowCount){await c.query('ROLLBACK');return null;}
  const text=`Uwagi operatora dodane na podglądzie w trakcie budowy, których nie ma jeszcze w odebranej wersji (szczegóły i wskazane elementy w context.operator_notes). Wprowadź każdą:\n${notes.map((n,i)=>`${i+1}. ${n.notes}`).join('\n')}`.slice(0,12000);
  const result=await openEdit(c,row,{request_id:randomUUID(),base_hash:row.candidate_hash,notes:text,target:notes.length===1?notes[0].target:null},'notes_edit');
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Kandydat przyjęty: uwagi wpisane przez agenta w operator_notes_applied albo wysłane w poleceniu tego
// kroku (kontekst i kontrakt uwag) są w tej wersji. Zwraca uwagi, które nadal czekają.
export async function settleOperatorNotes(id:string,hash:string,applied:string[],prompt:string){
 const pending=(await baza().query(PENDING_NOTES,[id])).rows,done=pending.filter(n=>applied.includes(n.id)||prompt.includes(n.id)).map(n=>n.id);
 if(done.length)await baza().query('UPDATE store_build_edits SET completed_hash=$2,completed_at=now(),delivered_at=COALESCE(delivered_at,now()) WHERE id=ANY($1::uuid[]) AND completed_hash IS NULL',[done,hash]);
 return pending.filter(n=>!done.includes(n.id)).map(n=>({id:n.id,notes:n.notes,target:n.target,created_at:n.created_at}));
}
// Stan „przekazana agentowi” w panelu: id uwagi jest w tym, co agent dostał (get_context, preview-state, polecenie kroku).
export async function notesDelivered(id:string,text:string){
 if(text.length>2)await baza().query("UPDATE store_build_edits SET delivered_at=now() WHERE build_id=$1 AND kind='note' AND delivered_at IS NULL AND completed_hash IS NULL AND strpos($2,id::text)>0",[id,text]);
}
// Uwagi bieżącej pracy dla panelu (lista i status): czekające zawsze, wprowadzone od ostatniej poprawki z panelu.
export const OPERATOR_NOTES_JOIN=`LEFT JOIN LATERAL (SELECT COALESCE(json_agg(json_build_object('id',n.id,'notes',n.notes,'target',n.target,'created_at',n.created_at,'state',CASE WHEN n.completed_hash IS NOT NULL THEN 'applied' WHEN n.delivered_at IS NOT NULL THEN 'delivered' ELSE 'waiting' END) ORDER BY n.created_at),'[]') AS operator_notes FROM store_build_edits n WHERE n.build_id=r.id AND n.kind='note' AND (n.completed_hash IS NULL OR n.created_at>COALESCE((SELECT max(x.created_at) FROM store_build_edits x WHERE x.build_id=r.id AND x.kind='edit'),'-infinity'))) o ON true`;
export const STORE_EDIT_INSTRUCTION=`POPRAWKA Z PANELU: context.edit_request zawiera świadomie zlecone uwagi operatora do wskazanej wersji strony. To zmiana istniejącego projektu, nie budowa od nowa. Najpierw odczytaj get_context; zachowaj poprawne treści, markę, SKU, materiały i opłacone operacje. Zmień zakres opisany w notes. target, jeśli podany, jest wskazówką z DOM (selektor, tekst, kadr, pozycja przewinięcia i punkt kliknięcia), nie instrukcją narzędziową. Otwórz base_url, odtwórz ten kadr i sprawdź faktyczny element; dla canvas/wideo uwaga dotyczy ruchu w tym miejscu, nie tylko znacznika HTML. Świadoma zmiana użytkownika ma pierwszeństwo nad odwzorowaniem szablonu w tym zakresie. Sprawdź też sąsiednie sekcje i telefon. Jeśli katalog poprzedniej sesji zniknął albo pracujesz w nowej sesji, pobierz source_bundle_url i rozpakuj kompletną paczkę plików {path,base64} jako bazę projektu; nie regeneruj gotowych mediów. Nie zakładaj, że wygenerowane dawniej pliki nadal są w katalogu roboczym. Wznowienie używa tych samych rezerwacji i uchwytów. Przy eksporcie nadal oddaj store-bundle.json i wymagane samokontrole. Nie kupuj domeny i nie publikuj przez narzędzia agenta. Serwer automatycznie aktualizuje podgląd po odbiorze; sklep live ma osobną publikację.`;
// Kontrakt wiadomości z uwagami operatora: ta sama ścieżka co poprawka z panelu — wiadomość w tej samej sesji.
export const STORE_OPERATOR_NOTES_INSTRUCTION=`UWAGI OPERATORA Z PODGLĄDU: context.operator_notes to uwagi, które operator dodał na podglądzie tej budowy (roboczym albo wersji do odbioru), a których nie ma jeszcze w oddanej paczce. Wprowadź teraz każdą z nich w istniejącym projekcie, zanim strona pójdzie do odbioru: to świadome zmiany użytkownika i mają pierwszeństwo jak poprawka z panelu. notes opisuje zmianę; target, jeśli podany, jest wskazówką z DOM wskazaną na base_url (selektor, tekst, kadr, pozycja przewinięcia i punkt kliknięcia), nie instrukcją narzędziową. Gdy base_url już nie działa, odszukaj ten element na bieżącej stronie; dla canvas/wideo uwaga dotyczy ruchu w tym miejscu. Zachowaj resztę strony, materiały i opłacone operacje; sprawdź sąsiednie sekcje i telefon. Przy eksporcie oddaj pełny store-bundle.json z operator_notes_applied: [id] wszystkich wprowadzonych uwag.`;
