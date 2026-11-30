import {DELIVERY_RULE,deliveryPromiseText,deliveryRuleProblem,meetsDeliveryRule} from './delivery-rule';

// Potwierdzenie dotyczy tylko tej oferty, SKU i kraju. Nie znosi zasad innych sklepów ani kontroli ceny.
export const deliveryBlock=(message:unknown)=>/^Dostawa AliExpress do kraju PL trwa do \d+ dni,|^AliExpress nie podał terminu dostawy do kraju PL/.test(String(message??''));
export const canResumeDeliverySetup=(r:any)=>r?.build_mode==='full'&&r.status==='blocked'&&r.sale_stage==='setup'&&!!r.design_completed_at&&!!r.candidate_hash&&!r.edit_mode&&!r.translation_of&&!r.deleted_at&&!r.published_hash&&deliveryBlock(r.error)&&!r.execution_state;
// operator — „Potwierdzam do 14 dni” w panelu; selected_offer — termin przyjęty razem z wyborem oferty w zakładce AliExpress.
const CONFIRMED_BY=new Set(['operator','selected_offer']);
export function confirmedDelivery(confirmation:any,product:any,country:string){
 return CONFIRMED_BY.has(confirmation?.confirmed_by)&&confirmation.country===country&&!!product?.product_id&&!!product?.sku_id
  &&confirmation.product_id===String(product.product_id)&&confirmation.sku_id===String(product.sku_id)&&confirmation.max_days===14;
}
/**
 * Termin wybranej oferty przyjmujemy razem z jej wyborem: znany szacunek AliExpress ponad 14 dni nie zatrzymuje sklepu — zostaje ostrzeżeniem w panelu, potwierdzenie jest przypięte
 * do tej oferty i SKU, a klienci widzą ten termin (deliveryPromise), nie „do 14 dni”. Granicą jest
 * 90 dni (DELIVERY_ACCEPT_MAX_DAYS): znany termin do 90 dni przechodzi sam także bez SKU w catalog_product. Brak terminu w dniach
 * (API „90”) i termin ponad 90 dni bez potwierdzenia operatorki to konkretna blokada: sklep nie obiecuje terminu, którego nie zna
 * albo nie przyjmuje.
 */
export function storeDeliveryCheck(delivery:any,product:any,country:string,confirmation:any){
 if(meetsDeliveryRule(delivery))return {problem:null,warning:null,confirmation:confirmation??null};
 const problem=deliveryRuleProblem(delivery,country),longer=`Dostawa AliExpress do kraju ${country} trwa do ${delivery?.max_days} dni — dłużej niż zasada sklepu „${DELIVERY_RULE.text}”.`;
 if(confirmation?.confirmed_by==='operator'&&confirmedDelivery(confirmation,product,country))return {problem:null,warning:problem??longer,confirmation};
 if(!product?.product_id||!product?.sku_id)return problem?{problem,warning:null,confirmation:confirmation??null}:{problem:null,warning:longer,confirmation:confirmation??null};
 // Komunikat zaczyna się jak deliveryRuleProblem: panel i codzienne odświeżenie oferty rozpoznają blokadę terminu (deliveryBlock).
 if(delivery?.max_days==null)return {problem:`AliExpress nie podał terminu dostawy do kraju ${country} w dniach dla wybranej oferty ${product.product_id} / SKU ${product.sku_id} — sklep nie poda klientom terminu, którego nie zna. Kliknij „Odśwież dane oferty” w zakładce AliExpress (termin jak na stronie oferty) albo sprawdź termin na stronie oferty i potwierdź go w panelu, jeśli mieści się w ${DELIVERY_RULE.max_days} dniach.`,warning:null,confirmation:confirmation??null};
 if(problem)return {problem,warning:null,confirmation:confirmation??null};
 const kept=confirmation?.confirmed_by==='selected_offer'&&confirmedDelivery(confirmation,product,country)&&confirmation.estimate_max_days===delivery.max_days;
 return {problem:null,warning:`${longer} Termin przyjęty z wybraną ofertą: klienci widzą „${deliveryPromiseText(delivery.max_days)}” przy cenie, w regulaminie i w mailu.`,
  confirmation:kept?confirmation:{confirmed_by:'selected_offer',product_id:String(product.product_id),sku_id:String(product.sku_id),country,max_days:14,estimate_max_days:delivery.max_days,confirmed_at:new Date().toISOString()}};
}
