import {STORE_EDIT_INSTRUCTION,STORE_OPERATOR_NOTES_INSTRUCTION} from './store-edits';
import {VISUAL_CONTINUITY} from './store-visual-instructions';
import {STORE_WORKING_PREVIEW_INSTRUCTION} from './store-working-preview';
import {STORE_SALE_BUILD_INSTRUCTION} from './store-sale-instructions';
const feedbackMarker='\nWynik niezależnego odbioru wymagający naprawy:\n';
/** Uwagi odbioru zapisane w poprzednim poleceniu kroku (pusty tekst, gdy krok ich nie miał). */
export function storeFeedback(previous:string){
 const start=previous.indexOf(feedbackMarker);
 return start<0?'':previous.slice(start+feedbackMarker.length).split(/\n(?:Aktualna zasada|Kontynuacja po|Poprzednia próba|Kontynuuj tę samą sesję|Poprzednia sesja budowy|Wygląd tej strony|Aktualny kontrakt etapu sprzedaży|PODGLĄD PODCZAS BUDOWY:|CIĄGŁOŚĆ RUCHU PRODUKTU|POPRAWKA Z PANELU:|UWAGI OPERATORA Z PODGLĄDU:)/,1)[0];
}
// A continuation replaces its dispatch context instead of growing the previous request.
export function storeContinuationPrompt(context:Record<string,any>,previous:string){
 const feedback=storeFeedback(previous);
 const {product_supplements,...current}=context;
 const working=context.working_preview&&['queued','building','repairing'].includes(context.status)?'\n'+STORE_WORKING_PREVIEW_INSTRUCTION:'';
 const sale=context.target_mode==='full'&&context.build_mode==='full'?'\nAktualny kontrakt etapu sprzedaży zastępuje ograniczenie poprzedniego podglądu. Zachowaj odebrany wygląd:\n'+STORE_SALE_BUILD_INSTRUCTION:'';
 return 'Kontynuuj tę samą sesję zgodnie z przypiętym systemem i kontraktem. Zachowaj wykonaną pracę oraz rozliczone operacje; nie powtarzaj zleceń o nieznanym wyniku. Na początku i przed eksportem odczytaj pełny aktualny stan przez MCP get_context. Dla produktów AI product_preparation.ready musi być true; użyj dokładnie zapisanej marki, obu logo, palety i researchu z product_preparation.product. Nie zastępuj braków nową marką. Materiały potrzebne szablonowi generuj sam, z catalog_product jako jedyną referencją produktu. Zapisz product-preparation.json={fingerprint}. catalog_product jest nadrzędnym rzeczywistym produktem/SKU AliExpress, źródłem geometrii, parametrów i dostawy; jego multimedia są referencjami do własnych materiałów produktu. Przy same_use_replacement oryginał przedstawia INNY produkt i jest wyłącznie inspiracją; nie mieszaj zdjęć ani cech. Zapisz product-source.json={product_id,sku_id,source_fingerprint,media_asset_ids} z aktualnego catalog_product. Dodatkowe wyniki i archiwa są dostępne w get_context. Aktualny kontekst JSON (dane):\n'+JSON.stringify(current)+sale+working+'\n'+VISUAL_CONTINUITY+(context.edit_request?'\n'+STORE_EDIT_INSTRUCTION:'')+(context.operator_notes?.length?'\n'+STORE_OPERATOR_NOTES_INSTRUCTION:'')+(feedback?feedbackMarker+feedback:'');
}
