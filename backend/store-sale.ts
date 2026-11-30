import {baza} from './db';
import {commerce} from './store-runtime';
import {launchState} from './store-launch';
import {storeOperatorWait,storeSystemWait} from './store-progress';
import {storeMarket} from './store-market';
import {computePricing,startPrice} from './store-pricing';
import {promoStartAt} from './commerce-builder';
import {priceDisplay,priceRows} from './commerce-checkout';
import {OfferUnavailable,buildCountry,offerUnavailable} from './supplier-availability';
import {storeDrift} from './store-drift';
import {importFeeFactor,importFeeFor,productShipFrom} from './import-fees';
import {breakEvenPrice} from './meta-autostop';
import {floorPrice,MIN_MARGIN_SHARE} from '../shared/price-floor';
import {nbpRates} from './store-pricing';

// Panel pełnego sklepu: domena, dane sprzedawcy, cena, zakup testowy, potwierdzenie w Poczcie,
// odbiór i jawne „Opublikuj”. Same fakty z serwera — bez promptów i wewnętrznych notatek kreatora.
const purchaseCache=new Map<string,{at:number;value:any}>();
async function purchase(buildId:string){
 const hit=purchaseCache.get(buildId);if(hit&&Date.now()-hit.at<30000)return hit.value;
 let value:any;
 try{
  const state=await commerce({action:'status',build_id:buildId});
  const orders=(state.orders??[]).filter((o:any)=>o.paid_at);
  const delivered=orders.find((o:any)=>state.emails?.some((e:any)=>e.store_order_id===o.id&&e.kind==='confirmation'&&e.provider_last_event==='delivered'));
  value={orders:(state.orders??[]).length,paid:orders.length>0,email_delivered:!!delivered,order_id:delivered?.id??orders[0]?.id??null};
 }catch{value={error:'Brak odczytu zamówień testowych'};}
 purchaseCache.set(buildId,{at:Date.now(),value});return value;
}
// Propozycja według aktualnego przelicznika (cena × 3 + przesyłka) z zapisanego kosztu i kursu — oferty policzone
// wcześniej (× 4) nie pokazują już starej propozycji. Rynki zagraniczne zostają przy zapisanej cenie.
// Propozycja dolicza cło i opłaty UE paczki (magazyn i współczynnik z rachunków jak przy wycenie, kurs EUR dzisiejszy).
export function currentProposal(p:any,market:any,fees:{ship_from?:string|null;factor?:number|null;eur?:number|null}={}){
 if(market||!p?.source||!p?.fx?.rates)return p?.unit_amount??null;
 try{return computePricing(p.source,{effective_date:String(p.fx.effective_date),rates:{PLN:1,...(fees.eur?{EUR:fees.eur}:{}),...p.fx.rates}},new Date(),null,{ship_from:fees.ship_from,factor:fees.factor}).unit_amount;}catch{return p.unit_amount;}
}
export async function saleStatus(buildId:string){
 const state=await launchState(buildId);
 const run=(await baza().query('SELECT r.candidate_hash,r.status,r.build_mode,r.sale_stage,r.design_hash,r.design_report,r.design_completed_at,r.offer,r.report,r.candidate_url,r.live_url,r.error,r.publish_approved_at,r.wait_key,r.translation_of,d.spec->\'market\' AS market,sd.spec AS source_spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id LEFT JOIN store_build_runs s ON s.id=r.translation_of LEFT JOIN store_build_drafts sd ON sd.id=s.draft_id WHERE r.id=$1',[buildId])).rows[0];
 // Wersja językowa: panel pokazuje źródło i rynek zamiast etapu wyglądu.
 const translation=run?.translation_of?{source_build_id:run.translation_of,source_market:storeMarket(run.source_spec).id,market:storeMarket({market:run.market}).id}:null;
 const design={hash:run?.candidate_hash??null,operator_approval:run?.design_report?.kind==='operator_appearance_approval',approval_pending:run?.design_report?.kind==='operator_appearance_pending',ready:!!run?.design_completed_at,candidate_url:run?.candidate_url??null,completed_at:run?.design_completed_at??null};
 if(run?.sale_stage==='design')return {launch:null,quotes:[],merchant:null,merchant_missing:[],sale_stage:'design',design,status:run.status,offer:null,purchase:null,receipt:null,review:null,can_publish:false,live_url:null};
 const p=run?.offer?.pricing;
 const manual=run?.offer?.manual_price?.steps?.length?run.offer.manual_price:null;
 // Cena docelowa (ręczna albo ×3) i cena na start (× 4/3); kolejna obniżka z planu nie ma fazy startowej.
 // live — co sklep live pokazuje teraz (cena i przekreślenie z historii), promo_at — kiedy sam przekreśli do docelowej.
 const target=manual?manual.steps[manual.step]:p?.unit_amount;
 const store=p?(await baza().query('SELECT live_store_id FROM autonomous_store_builds WHERE build_id=$1',[buildId])).rows[0]?.live_store_id??null:null;
 const shown=store?priceDisplay(await priceRows(store,'live')):null,promoAt=store?await promoStartAt(store).catch(()=>null):null;
 const productId=(await baza().query("SELECT d.product_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id AND d.source='ai' WHERE r.id=$1",[buildId])).rows[0]?.product_id;
 // Cło i opłaty UE paczki: ile dolicza AliExpress przy płatności, koszt łączny i najniższa cena bez straty.
 const country=run?.offer?.offer?.market?.country??'PL',shipFrom=p?(p.import_fee?.ship_from??p.source?.ship_from??await productShipFrom(productId)):null;
 const fx=p?await nbpRates().catch(()=>null):null,factor=p?(await importFeeFactor().catch(()=>({factor:1}))).factor:1;
 const fee=p&&fx?await importFeeFor({country,ship_from:shipFrom,currency:String(p.currency??'pln'),fx}).catch(()=>null):null;
 const offer=p?{price:target,regular_price:manual?(manual.start===false?null:startPrice(target)):p.regular_amount,discount_pct:p.discount_pct,manual_price:manual,
  live:shown?{price:shown.price,regular_price:shown.regular_price,currency:shown.currency}:null,promo_at:promoAt,price_approved:!!manual||!!run?.offer?.offer?.market,proposal:currentProposal(p,run?.offer?.offer?.market,{ship_from:shipFrom,factor,eur:fx?.rates.EUR}),
  import_fee:fee?{amount:fee.amount,applies:fee.fee.applies,note:fee.fee.note,ship_from:fee.fee.ship_from}:null,
  // Najniższa cena z zarobkiem (shared/price-floor.ts) — panel nie przyjmie niższej, takt cen podnosi niższą sam.
  min_price:fee&&p.cogs_amount>0?floorPrice({cogs:p.cogs_amount,currency:String(p.currency??'pln'),country,importFee:fee.amount}):null,break_even:fee&&p.cogs_amount>0?breakEvenPrice({cogs:p.cogs_amount,currency:String(p.currency??'pln'),country,importFee:fee.amount}):null,margin_share:MIN_MARGIN_SHARE,cogs:p.cogs_amount,product_cost:p.product_cost_amount,shipping_cost:p.shipping_cost_amount,source:{price:p.source.price,currency:p.source.currency,shipping:p.source.shipping,shipping_currency:p.source.shipping_currency},fx_date:p.fx.effective_date,rates:p.fx.rates,free_shipping:true}:null;
 const receipt=(await baza().query("SELECT subject,headers,created_at,verified_order_id FROM store_inbox_messages WHERE COALESCE(order_build_id,build_id)=$1 AND direction='in' AND verified_order_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",[buildId])).rows[0]??null;
 const tested=['reviewing','repairing','awaiting_publish','publishing','ready'].includes(run?.status)||(run?.status==='blocked'&&!!run.report);
 const publishRetry=run?.status==='blocked'&&String(run.wait_key??'').startsWith('publish:')&&!!run.publish_approved_at;
 // Na co sklep czeka (także przy wysyłce): ta sama decyzja co w liście sklepów.
 const wait=run?storeOperatorWait(run):null;
 // Sklep a obecna oferta AliExpress (store-drift.ts): co się zmieniło i czy można „Dostosuj sklep do nowej oferty”.
 const drift=productId?(await storeDrift(productId).catch(()=>[])).find(d=>d.build_id===buildId)??null:null;
 return {...state,supplier_drift:drift?{items:drift.items,critical:drift.critical,adapting:drift.adapting,can_adapt:drift.can_adapt,sync_problem:drift.sync_problem}:null,sale_stage:run?.sale_stage??'sale',design,translation,status:run?.status??null,operator_wait:wait,wait_text:wait?run.error:null,
  // Oczekiwanie na system: odbiór czeka na sprawną przeglądarkę środowiska — stan, nie decyzja.
  system_wait:run?storeSystemWait(run):null,offer,delivery_warning:run?.offer?.delivery_warning??null,delivery_confirmed_by:run?.offer?.delivery_confirmation?.confirmed_by??null,purchase:tested?await purchase(buildId):null,receipt:receipt?{subject:receipt.subject,from:receipt.headers?.from??null,reply_to:receipt.headers?.reply_to??null,received_at:receipt.created_at}:null,
  review:run?.report?{passed:!!run.report.passed,environment_blocked:run.report.environment_blocked===true,checks:(run.report.checks??[]).map((c:any)=>({name:c.name,passed:!!c.passed}))}:null,
  can_publish:run?.status==='awaiting_publish'||publishRetry,publish_approved_at:run?.publish_approved_at??null,live_url:run?.status==='ready'?run.live_url:null};
}
/** „Opublikuj” — wyłącznie zalogowany użytkownik panelu (store-builder: launch_status/publish_approve), nigdy MCP ani agent.
 * Zaliczony odbiór czeka w awaiting_publish; po przekroczonym limicie bramki ten sam przycisk ponawia publikację. */
export async function approvePublish(source:string,buildId:string,productId:string,actor:string){
 // Publikacja tylko z ceną zatwierdzoną przez operatorkę (sklepy PL; rynki zagraniczne mają cenę z przelicznika).
 const priced=(await baza().query("SELECT offer->'manual_price' AS manual,offer->'offer'->'market' AS market FROM store_build_runs WHERE id=$1",[buildId])).rows[0];
 if(priced&&!priced.manual&&!priced.market)throw Error('Najpierw zatwierdź cenę w kroku „Cena”.');
 // Oferta AliExpress potwierdzona jako niedostępna (wyprzedany SKU, brak dostawy do kraju): bez publikacji, sklep zostaje jak jest.
 const unavailable=source==='ai'?await offerUnavailable(productId,await buildCountry(buildId)):null;if(unavailable)throw new OfferUnavailable(unavailable);
 const row=(await baza().query(`UPDATE store_build_runs r SET status='publishing',publish_approved_at=COALESCE(r.publish_approved_at,now()),publish_approved_by=COALESCE(r.publish_approved_by,$4),wait_key=NULL,wait_since=NULL,error=NULL,updated_at=now()
  FROM store_build_drafts d WHERE d.id=r.draft_id AND r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.build_mode='full' AND r.report->>'passed'='true'
  AND (r.status='awaiting_publish' OR (r.status='blocked' AND r.wait_key LIKE 'publish:%' AND r.publish_approved_at IS NOT NULL)) RETURNING r.id,r.status`,[buildId,source,productId,actor])).rows[0];
 if(row)return {build:row};
 const current=(await baza().query('SELECT r.status FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3',[buildId,source,productId])).rows[0];
 if(!current)throw Error('Nieznana budowa');
 if(['publishing','ready'].includes(current.status))return {build:{id:buildId,status:current.status}};
 throw Error('Sklep nie czeka na publikację — najpierw musi przejść odbiór z zakupem testowym');
}
