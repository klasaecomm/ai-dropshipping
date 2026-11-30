import {deliveryBlock} from './store-delivery-confirmation';
import type {StoreBlocker} from '../shared/store-blocker';

// Powód wstrzymania sklepu dla panelu: jeden jasny powód zamiast pełnego raportu agenta. Dawny test /dostaw|termin/ na tekście agenta
// łapał każde „dostawca”/„dostawać” („zamówienia … mają dostawać source_preference=FORCE_SOURCE”), a potwierdzenie terminu zleciłoby
// płatną poprawkę z nieistotną uwagą. Termin dostawy rozpoznajemy po komunikacie serwera albo po frazie o terminie dostawy,
// a odbiór po niezaliczonych sprawdzeniach raportu tej samej wersji — nie po słowach.
export const DELIVERY_TERM=/(?:termin\p{L}*|czas\p{L}*)\s+dostawy|dostaw[aęy]\s+do\s+(?:Polski|kraju)/iu;
export function storeBlocker(row:{status?:string|null;error?:string|null;review_failed?:string[]|null;review_environment?:boolean|null}):StoreBlocker|null{
 if(!['blocked','failed'].includes(String(row.status)))return null;
 const error=String(row.error??'');
 if(deliveryBlock(error)||DELIVERY_TERM.test(error))return {kind:'delivery'};
 const checks=(row.review_failed??[]).filter(Boolean);
 // Raport z blokadą środowiska odbioru: niezaliczone sprawdzenia nie są usterkami strony.
 return checks.length?{kind:'review',checks,...(row.review_environment===true?{environment:true}:{})}:{kind:'other'};
}
/** Niezaliczone sprawdzenia raportu odbioru tej samej wersji (candidate_hash) — kolumna review_failed list i status sklepu —
 *  oraz review_environment: ten raport zgłosił blokadę środowiska odbioru (environment_blocked). */
export const REVIEW_FAILED_SQL=`CASE WHEN r.report->>'candidate_hash'=r.candidate_hash AND jsonb_typeof(r.report->'checks')='array' AND (r.report->>'passed')::boolean IS NOT TRUE
 THEN ARRAY(SELECT x->>'name' FROM jsonb_array_elements(r.report->'checks') x WHERE (x->>'passed')::boolean IS NOT TRUE AND x->>'name' IS NOT NULL) END AS review_failed,
 COALESCE(r.report->>'candidate_hash'=r.candidate_hash AND r.report->'environment_blocked'='true'::jsonb,false) AS review_environment`;
