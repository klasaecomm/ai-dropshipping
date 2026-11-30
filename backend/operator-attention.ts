import {randomUUID} from 'node:crypto';
import {classifyFailure,failureLine} from '../shared/failure-reason';
import {addressRejection} from '../shared/address-rejection';
import {baza} from './db';
import {CommerceError,UUID,env,json} from './commerce-stripe';
import {EMAIL_KINDS,FAILED_EMAIL_EVENTS,emailFailure,escapeHtml,sendViaResend,type EmailPayload} from './commerce-emails';
import {metaEventsHealth} from './store-meta-events';
import {SUPPLIER_PAY_MAX_ATTEMPTS,SUPPLIER_PAY_MAX_RUNS,overLimitOrders,payAttemptsSql,payRunsSql,supplierPayCard,supplierPayEnabled,type OverLimit} from './commerce-supplier-pay';
import {cancelledAtSupplier} from './commerce-supplier-sync';
import {facebookLoggedOut,facebookPagesManual} from './facebook-pages';
import {INSTAGRAM_BLOCKERS,instagramAccount,latestInstagramLogin} from './instagram-login';
import {autostopMode,storesAtLoss} from './meta-autostop';
import {runningWithoutStore} from './campaign-state';
import {autoLoginState,type AutoLoginState} from './service-login';
import {UNFULFILLABLE_H} from './order-cancel';
import {DELIVERY_RULE,orderPromisedDays} from './delivery-rule';
import {orderNumber} from '../shared/order-number';
// „Wymaga uwagi” (panel przejmuje marketer, a problemy były ciche — widać je było tylko w odpowiedniej zakładce).
// Jedno źródło prawdy: attentionItems liczy pozycje z bieżącego stanu bazy; z niego biorą lista w panelu (#/attention), licznik
// w nawigacji i alerty mailowe na OPERATOR_ALERT_EMAIL. Pilne (spór, zwrot, wylogowanie, utknięte opłacone zamówienie) idą od razu,
// reszta w jednym podsumowaniu rano (Europe/Warsaw). Zamówienia testowe (sklep testowy albo płatność livemode=false) nigdy tu nie trafiają.
// Tylko sprawy, które czekają na człowieka.
// To, co system zrobił sam do końca — podniesiona cena, zwrot przy anulowaniu z mailem do klienta, cło inne niż wyliczenie
// poprawiane w kolejnych wycenach — nie trafia tu; zostaje w historii sklepu, zamówienia i anulowania.
export type Severity='urgent'|'warning';
/** Etap (stage) rośnie przy eskalacji (np. termin sporu za mniej niż 3 dni) — wtedy mail idzie jeszcze raz. */
export type AttentionItem={key:string;kind:string;severity:Severity;stage:number;title:string;text:string;since:string;deadline?:string|null;
 orderId?:string|null;panel:string;link?:{href:string;label:string}|null;dismissible:boolean;
 /** Logowanie przez agenta (service-login.ts): w panelu jeden przycisk „Zaloguj” → #/login/<serwis>. */
 login?:'facebook'|'instagram'|'aliexpress'|null};
const H=3_600_000,DAY=24*H,LATE_WINDOW_DAYS=120,WORKER_ERRORS=5;
const iso=(v:unknown)=>new Date(v instanceof Date||typeof v==='string'||typeof v==='number'?v:Date.now()).toISOString();
const ms=(v:unknown)=>v==null?NaN:new Date(v as string).getTime();
const money=(minor:number,currency:string)=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:currency.toUpperCase()}).format(minor/100);
const when=(v:string|Date)=>new Date(v).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const waited=(ms:number)=>ms<H?`${Math.max(1,Math.round(ms/60_000))} min`:ms<2*DAY?`${Math.floor(ms/H)} h`:`${Math.floor(ms/DAY)} dni`;
const stripeUrl=(path:string)=>`https://dashboard.stripe.com/${path}`;
const aliexpressUrl=(id:string)=>`https://www.aliexpress.com/p/order/detail.html?orderId=${encodeURIComponent(id)}`;
const FINANCIAL=new Set(['refunded','disputed','chargeback']),STOPPED_JOB=new Set(['manual_action','blocked','dead_letter']);
// Spór w rozpatrzeniu (odpowiedź wysłana) nie czeka na człowieka; czeka needs_response.
const OPEN_DISPUTE=new Set(['needs_response','warning_needs_response']),FROZEN:Record<string,string>={IN_FROZEN:'zamrożone',IN_ISSUE:'spór z dostawcą',RISK_CONTROL:'kontrola ryzyka AliExpress'};
const UNPAID_AT_SUPPLIER=new Set(['','PLACE_ORDER_SUCCESS','WAIT_BUYER_PAY','IN_CANCEL']);
const REASON:Record<string,string>={fraudulent:'klient nie rozpoznaje płatności',unrecognized:'klient nie rozpoznaje płatności',product_not_received:'towar nie dotarł',
 product_unacceptable:'towar niezgodny z opisem',duplicate:'podwójne obciążenie',credit_not_processed:'nie dostał obiecanego zwrotu',general:'ogólny'};
const EVENT:Record<string,string>={'checkout.session.completed':'płatność w sklepie','checkout.session.async_payment_succeeded':'płatność w sklepie','checkout.session.expired':'wygaśnięcie koszyka'};
const eventLabel=(type:string)=>EVENT[type]??(type.startsWith('charge.dispute.')?'spór':/refund/.test(type)?'zwrot':type);
export const STEP_LABEL:Record<string,string>={recover:'zdarzenia Stripe',cancellations:'anulowania i zwroty',cancel_mail:'anulowania z maili klientów',service_logins:'logowanie kont',outbox:'zamówienia u dostawcy',supplier:'statusy z AliExpress',supplier_reorder:'ponowne zamówienia u dostawcy',parcels:'etapy paczek',supplier_pay:'agent płatności',
 facebook_pages:'Strony na Facebooku',facebook_session:'logowanie Facebooka',emails:'maile do klientów',email_delivery:'doręczenia maili',meta:'zakupy do Meta',meta_events:'zdarzenia strony do Meta',checkout_images:'zdjęcia w kasie Stripe',market_prices:'ceny krajów',promo:'promocje',
 meta_launches:'starty kampanii',campaign_state:'stan kampanii',meta_insights:'wyniki z Meta',autostop:'automat wyłączania',supplier_refresh:'odświeżanie ofert',alerts:'alerty'};
// Zamówienia live, które mogą czegoś wymagać; dokładne progi (2 h, doba, termin obiecany zamówieniu — co najmniej 14 dni) sprawdza kod niżej.
const ORDERS=`SELECT o.id,o.status,o.currency,o.total_amount,o.paid_at,o.created_at,o.financial_hold,o.financial_hold_since,o.last_error,o.stripe_paid_seen_at,
  o.aliexpress_order_id,upper(trim(coalesce(o.aliexpress_status,''))) AS ae,o.aliexpress_status_updated_at,o.tracking_status,s.fulfillment_mode,b.name AS brand,pr.name AS product,
  p.status AS payment_status,p.provider_payment_intent_id AS payment_intent,p.amount AS paid_amount,fs.last_error AS sync_error,
  j.status AS job_status,j.error_message AS job_error,j.updated_at AS job_updated_at,mp.status AS meta_status,mp.last_error AS meta_error,mp.updated_at AS meta_at,
  o.metadata->>'delivery_promise' AS delivery_promise,o.metadata->>'delivery_promise_days' AS delivery_promise_days,o.metadata->>'delivery_days' AS delivery_days,
  o.customer_email,o.tracking_number,o.tracking_updated_at,o.confirmation_email_sent_at,o.tracking_email_sent_at,o.last_email_error,coalesce(em.list,'[]'::jsonb) AS emails,
  o.parcel_milestone,o.parcel_problem,o.parcel_problem_at,o.parcel_carrier,o.aliexpress_sync_error,o.aliexpress_raw_status AS ae_raw,o.cost_breakdown,
  (SELECT c.state FROM store_order_cancellations c WHERE c.order_id=o.id) AS cancel_state,
  (SELECT max(h.status_at) FROM store_order_status_history h WHERE h.store_order_id=o.id AND h.status=o.aliexpress_status) AS ae_status_since,
  coalesce(adj.refunded,0)::int AS refunded,adj.refunded_at,coalesce(adj.disputes,'[]'::jsonb) AS disputes,
  EXISTS(SELECT 1 FROM supplier_pay_runs r WHERE o.aliexpress_order_id IS NOT NULL AND r.result->'orders' @> jsonb_build_array(jsonb_build_object('aliexpress_order_id',o.aliexpress_order_id,'paid',true))) AS agent_paid,
  ${payAttemptsSql('o.id::text','o.aliexpress_order_id','$4')}::int AS pay_attempts,${payRunsSql('o.id::text','o.aliexpress_order_id','$4')}::int AS pay_runs
 FROM store_orders o JOIN stores s ON s.id=o.store_id AND s.payment_mode='live'
 LEFT JOIN commerce_brands b ON b.id=s.my_brand_id LEFT JOIN commerce_products pr ON pr.id=o.product_id
 LEFT JOIN LATERAL (SELECT * FROM store_payments x WHERE x.store_order_id=o.id AND x.provider='stripe' ORDER BY x.created_at DESC LIMIT 1) p ON true
 LEFT JOIN store_financial_state fs ON fs.payment_id=p.id LEFT JOIN store_fulfillment_jobs j ON j.store_order_id=o.id LEFT JOIN store_meta_purchases mp ON mp.store_order_id=o.id
 LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('kind',e.kind,'status',e.status,'event',e.provider_last_event,'error',e.last_error,'id',e.provider_message_id,'sent_at',e.sent_at,'updated_at',e.updated_at)) AS list
  FROM store_order_email_deliveries e WHERE e.store_order_id=o.id) em ON true
 LEFT JOIN LATERAL (SELECT sum(a.amount) FILTER(WHERE a.kind='refund' AND a.status='succeeded') AS refunded,max(a.created_at) FILTER(WHERE a.kind='refund' AND a.status='succeeded') AS refunded_at,
  jsonb_agg(jsonb_build_object('id',a.id,'status',a.status,'amount',a.amount,'currency',a.currency,'created',a.created_at,'dueBy',a.payload->'dueBy','reason',a.payload->>'reason') ORDER BY a.created_at) FILTER(WHERE a.kind='dispute') AS disputes
  FROM store_financial_adjustments a WHERE a.payment_id=p.id) adj ON true
 WHERE NOT EXISTS(SELECT 1 FROM store_payments t WHERE t.store_order_id=o.id AND t.livemode=false)
  AND (o.paid_at IS NOT NULL OR o.status='payment_validation_failed' OR o.stripe_paid_seen_at IS NOT NULL)
  AND (o.status IN ('payment_validation_failed','fulfillment_blocked','fulfillment_reconciliation_required','fulfillment_cancelled','fulfillment_unpaid','refunded','disputed','chargeback')
   OR j.status IN ('manual_action','blocked','dead_letter','reconciliation_required') OR o.financial_hold OR o.stripe_paid_seen_at IS NOT NULL
   OR coalesce(p.status,'paid')<>'paid' OR mp.status IN ('failed','expired') OR o.parcel_problem IS NOT NULL
   OR EXISTS(SELECT 1 FROM store_order_email_deliveries e WHERE e.store_order_id=o.id AND e.kind LIKE 'parcel_%' AND e.updated_at>$1::timestamptz-interval '14 days'
    AND (e.status='uncertain' OR e.provider_last_event IN ('bounced','complained','failed','suppressed','canceled','cancelled')))
   OR upper(trim(coalesce(o.aliexpress_status,''))) IN ('WAIT_BUYER_PAY','IN_FROZEN','IN_ISSUE','RISK_CONTROL','CANCELLED','CANCELED','CLOSED','PLACE_ORDER_FAILED')
   OR (o.paid_at>$1::timestamptz-interval '14 days' AND ((o.confirmation_email_sent_at IS NULL AND o.paid_at<$1::timestamptz-interval '1 hour')
    OR (nullif(trim(o.tracking_number),'') IS NOT NULL AND o.tracking_email_sent_at IS NULL AND o.tracking_updated_at<$1::timestamptz-interval '6 hours')
    OR (upper(trim(coalesce(o.aliexpress_status,'')))='WAIT_BUYER_ACCEPT_GOODS' AND nullif(trim(o.tracking_number),'') IS NULL)
    OR EXISTS(SELECT 1 FROM store_order_email_deliveries e WHERE e.store_order_id=o.id AND (e.status='uncertain'
     OR e.provider_last_event IN ('bounced','complained','failed','suppressed','canceled','cancelled','delivery_delayed')
     OR (e.status='sent' AND coalesce(e.provider_last_event,'sent') IN ('sent','queued','scheduled') AND e.sent_at<$1::timestamptz-interval '6 hours')))))
   OR o.paid_at BETWEEN $1::timestamptz-make_interval(days=>$3) AND $1::timestamptz-make_interval(days=>$2))`;
type Dispute={id:string;status:string;amount:number;currency:string;created:string;dueBy:number|null;reason:string|null};
type OrderCtx={over:Map<string,OverLimit>};
function orderItems(r:any,now:number,agent:boolean,ctx:OrderCtx={over:new Map()}):AttentionItem[]{
 const out:AttentionItem[]=[],n=orderNumber(r.id,r.brand),what=`${n}${r.product?` (${r.product})`:''}`,amount=money(Number(r.total_amount),r.currency),panel=`#/sales/${r.id}`;
 const add=(i:Omit<AttentionItem,'orderId'|'panel'>)=>out.push({...i,orderId:r.id,panel});
 const ae=String(r.ae??''),aeId:string|null=r.aliexpress_order_id?.trim()||null,aeLink=aeId?{href:aliexpressUrl(aeId),label:`AliExpress ${aeId}`}:null;
 const paymentLink=r.payment_intent?{href:stripeUrl(`payments/${encodeURIComponent(r.payment_intent)}`),label:'Płatność w Stripe'}:null;
 const cancelled=cancelledAtSupplier(ae)||r.status==='fulfillment_cancelled',delivered=['FINISH','FINISHED'].includes(ae)||r.parcel_milestone==='delivered'||/dostarcz|delivered/i.test(r.tracking_status??'');
 // Problem z doręczeniem (parcel-tracking.ts): klient dostał mail z prośbą o odpowiedź; tu ktoś pilnuje, czy odpisał
 // (Poczta) i czy paczka nie wraca do Chin.
 if(r.parcel_problem&&!delivered)add({key:`parcel:${r.id}:${r.parcel_problem}`,kind:'parcel_problem',severity:r.parcel_problem==='returning'?'urgent':'warning',stage:1,
  title:r.parcel_problem==='returning'?'Paczka wraca do nadawcy':'Problem z doręczeniem paczki',
  text:`${what}: ${r.parcel_problem==='returning'?'przewoźnik odsyła paczkę do nadawcy':'przewoźnik nie doręczył paczki'}${r.parcel_carrier?` (${r.parcel_carrier})`:''}. Klient dostał mail z prośbą o potwierdzenie adresu i telefonu — odpowiedź zobaczysz w Poczcie. Sprawdź zamówienie u dostawcy.`,
  since:iso(r.parcel_problem_at),link:aeLink,dismissible:true});
 for(const d of r.disputes as Dispute[]){
  const link={href:stripeUrl(`disputes/${encodeURIComponent(d.id)}`),label:'Spór w Stripe'};
  if(OPEN_DISPUTE.has(d.status)){
   const due=d.dueBy?new Date(d.dueBy*1000):null;
   add({key:`dispute:${d.id}`,kind:'dispute',severity:'urgent',stage:due&&due.getTime()-now<3*DAY?2:1,title:`Spór o płatność${due?` — odpowiedz do ${when(due)}`:''}`,
    text:`${what}: klient zakwestionował ${money(Number(d.amount),d.currency)}${d.reason?` (${REASON[d.reason]??d.reason})`:''}. Bez odpowiedzi w Stripe do terminu spór przepada, a pieniądze wracają do klienta.`,
    since:iso(d.created),deadline:due?.toISOString()??null,link:{...link,label:'Odpowiedz w Stripe'},dismissible:false});
  }else if(d.status==='lost')add({key:`dispute-lost:${d.id}`,kind:'dispute_lost',severity:'warning',stage:1,title:'Spór przegrany',
   text:`${what}: bank oddał klientowi ${money(Number(d.amount),d.currency)}.${aeId&&!UNPAID_AT_SUPPLIER.has(ae)?` Zamówienie u dostawcy (AliExpress ${aeId}) nie jest anulowane.`:''}`,since:iso(d.created),link,dismissible:true});
 }
 const refunded=Number(r.refunded);
 // Zwrot z anulowania (order-cancel.ts) opisuje wpis anulowania — bez drugiego, pilnego „Zwrot całości” o tym samym.
 if(refunded>0&&r.cancel_state!=='refunded'){
  const full=r.payment_status==='refunded'||refunded>=Number(r.paid_amount??r.total_amount);
  const supplierPaid=Boolean(r.agent_paid)||Boolean(aeId&&!UNPAID_AT_SUPPLIER.has(ae)&&!cancelledAtSupplier(ae)),supplierWaiting=Boolean(aeId&&!supplierPaid&&!cancelledAtSupplier(ae));
  const [stage,title,text,link]:[number,string,string,AttentionItem['link']]=!full
   ?[1,'Częściowy zwrot — wysyłka idzie dalej',`${what}: klient dostał zwrot ${money(refunded,r.currency)} z ${amount}. Zamówienie realizuje się dalej. Jeśli klient rezygnuje, zwróć resztę w Stripe — zamówienie samo się zatrzyma.`,paymentLink]
   :supplierPaid?[3,'Zwrot po zapłacie dostawcy',`${what}: klient dostał zwrot całości (${amount}), a zamówienie AliExpress ${aeId} jest już opłacone. Zdecyduj: anuluj je u dostawcy, jeśli paczka nie wyszła, albo otwórz spór na AliExpress.`,aeLink]
   :supplierWaiting?[2,'Zwrot całości — anuluj zamówienie u dostawcy',`${what}: klient dostał zwrot ${amount}. Zamówienie AliExpress ${aeId} czeka na płatność — agent go nie opłaci; anuluj je w AliExpress.`,aeLink]
   :[2,'Zwrot całości',`${what}: klient dostał zwrot ${amount}. Zamówienie zatrzymane — nic nie pójdzie do dostawcy.`,paymentLink];
  add({key:`refund:${r.id}`,kind:'refund',severity:'urgent',stage,title,text,since:iso(r.refunded_at),link,dismissible:true});
 }
 if(FINANCIAL.has(r.status))return out;
 if(r.status==='payment_validation_failed')add({key:`validation:${r.id}`,kind:'payment_validation',severity:'urgent',stage:1,title:'Płatność do sprawdzenia',
  text:`${what}: Stripe pobrał ${amount}, ale płatność nie zgadza się z zamówieniem${r.last_error?` (${String(r.last_error).slice(0,200)})`:''}. Zamówienie nie pójdzie do dostawcy — sprawdź i zwróć płatność albo zrealizuj ręcznie.`,
  since:iso(r.paid_at??r.created_at),link:paymentLink,dismissible:true});
 if(!r.paid_at&&r.stripe_paid_seen_at&&now-ms(r.created_at)>H)add({key:`stripe-paid:${r.id}`,kind:'stripe_unprocessed',severity:'urgent',stage:1,title:'Opłacone w Stripe, zamówienie nie ruszyło',
  text:`${what}: sesja płatności jest opłacona, ale webhook Stripe nie dotarł albo nie został przetworzony — zamówienie nie trafiło do realizacji. Sprawdź webhook w Stripe (Developers → Webhooks).`,
  since:iso(r.stripe_paid_seen_at),link:{href:stripeUrl('webhooks'),label:'Webhooki w Stripe'},dismissible:false});
 const holdSince=r.paid_at?Math.max(ms(r.paid_at),r.financial_hold_since?ms(r.financial_hold_since):0):0;
 if(r.paid_at&&r.financial_hold&&r.status!=='payment_validation_failed'&&now-holdSince>2*H)add({key:`hold:${r.id}`,kind:'financial_hold',severity:'urgent',stage:1,title:'Płatność czeka na uzgodnienie ze Stripe',
  text:`${what} nie pójdzie do dostawcy, dopóki płatność nie zostanie uzgodniona (od ${waited(now-holdSince)}).${r.sync_error?` ${String(r.sync_error).slice(0,200)}`:''} W Sprzedaży: „Uzgodnij ze Stripe”.`,
  since:iso(holdSince),link:paymentLink,dismissible:false});
 if(STOPPED_JOB.has(r.job_status)||r.job_status==='reconciliation_required'||['fulfillment_blocked','fulfillment_reconciliation_required'].includes(r.status)){
  const reconcile=r.job_status==='reconciliation_required'||r.status==='fulfillment_reconciliation_required',error=String(r.job_error??r.last_error??'').slice(0,240),address=addressRejection(r.job_error??r.last_error);
  add({key:`fulfillment:${r.id}`,kind:'fulfillment',severity:'urgent',stage:1,
   title:reconcile?'Sprawdź zamówienie w AliExpress':r.fulfillment_mode==='manual'?'Zamów ręcznie u dostawcy':'Realizacja zatrzymana',
   text:reconcile?`${what}: dostawca mógł przyjąć zamówienie bez potwierdzenia. Znajdź je w AliExpress i wpisz numer w Sprzedaży.`
    :r.fulfillment_mode==='manual'?`${what}: sklep ma ręczną realizację — automat nie zamawia u dostawcy.`:address?`${what} nie poszło do dostawcy: ${address} W Sprzedaży popraw adres i ponów.`:`${what} nie poszło do dostawcy${error?`: ${error}`:''}. W Sprzedaży popraw adres i ponów.`,
   since:iso(r.job_updated_at??r.paid_at),dismissible:false});
 }
 const over=ctx.over.get(r.id);
 // Rachunek AliExpress ponad limit agenta: agent go nie dostaje — konkretne kwoty zamiast „agent nie zdołał opłacić”.
 if(over&&(r.status==='fulfillment_unpaid'||ae==='WAIT_BUYER_PAY'))add({key:`to-pay:${r.id}`,kind:'supplier_unpaid',severity:'urgent',stage:2,title:'Rachunek AliExpress wyższy niż limit — zdecyduj',
  text:`${what}: AliExpress chce ${money(over.bill,over.currency)} (towar ${money(over.goods,over.currency)}, wysyłka ${money(over.shipping,over.currency)}, cło i opłaty ${money(over.extra,over.currency)}), klient zapłacił ${money(over.paid,over.currency)}, a limit agenta to ${money(over.limit,over.currency)}. Agent tego nie opłaci — zapłać sam w AliExpress albo zwróć płatność w Stripe. Zamówienie wygasa 2 h po złożeniu.`,
  since:iso(r.aliexpress_status_updated_at??r.paid_at),link:aeLink?{...aeLink,label:'Zapłać w AliExpress'}:paymentLink,dismissible:false});
 else if(r.status==='fulfillment_unpaid'||ae==='WAIT_BUYER_PAY'){
  const since=ms(r.aliexpress_status_updated_at??r.paid_at),gaveUp=agent&&(Number(r.pay_attempts)>=SUPPLIER_PAY_MAX_ATTEMPTS||Number(r.pay_runs)>=SUPPLIER_PAY_MAX_RUNS);
  if(gaveUp||now-since>DAY)add({key:`to-pay:${r.id}`,kind:'supplier_unpaid',severity:'urgent',stage:gaveUp?2:1,
   title:gaveUp?'Agent nie opłacił zamówienia — zapłać sam':'Czeka na zapłatę u dostawcy ponad dobę',
   text:`${what}: zamówienie u dostawcy czeka na naszą płatność od ${waited(now-since)} — paczka nie ruszy.${gaveUp?` Agent próbował ${r.pay_attempts} razy.`:''}`,since:iso(since),link:aeLink?{...aeLink,label:'Zapłać w AliExpress'}:null,dismissible:false});
 }
 if(cancelled&&!delivered&&!r.cancel_state)add({key:`ae:${r.id}:cancelled`,kind:'supplier_cancelled',severity:'urgent',stage:1,title:'Anulowane u dostawcy',
  text:`${what}: klient zapłacił ${amount}, a zamówienie${aeId?` AliExpress ${aeId}`:''} jest anulowane — paczka nie wyjdzie. Zamów ponownie albo zwróć płatność w Stripe.`,
  since:iso(r.aliexpress_status_updated_at??r.paid_at),link:aeLink??paymentLink,dismissible:true});
 if(FROZEN[ae])add({key:`ae:${r.id}:${ae}`,kind:'supplier_frozen',severity:'warning',stage:1,title:`Zamówienie u dostawcy: ${FROZEN[ae]}`,
  text:`${what}: AliExpress${aeId?` ${aeId}`:''} wstrzymał zamówienie (${ae}). Sprawdź je w AliExpress — do tego czasu paczka nie wyjdzie.`,since:iso(r.aliexpress_status_updated_at??r.paid_at),link:aeLink,dismissible:true});
 // Termin obiecany TEMU zamówieniu (dostawa do 90 dni przechodzi sama), nie stałe 14 dni: migawka kasy, tekst
 // obietnicy albo szacunek z kasy (orderPromisedDays).
 const promised=orderPromisedDays(r),due=r.paid_at?ms(r.paid_at)+promised*DAY:Infinity;
 // Wysłane u dostawcy, a numeru przesyłki nie mamy: klient nie dostał maila „w drodze” ani żadnego etapu paczki (np. AliExpress
 // przez kilka dni odrzuca odczyt przesyłki — „MissingParameter origin”). Doba zapasu: numer zwykle przychodzi w kilka godzin po nadaniu.
 const shippedSince=r.ae_status_since?ms(r.ae_status_since):0;
 if(ae==='WAIT_BUYER_ACCEPT_GOODS'&&!String(r.tracking_number??'').trim()&&shippedSince&&now-shippedSince>DAY&&!delivered)add({key:`no-tracking:${r.id}`,kind:'tracking_missing',severity:'warning',stage:1,
  title:'Wysłane u dostawcy, a klient nie ma numeru przesyłki',
  text:`${what}: dostawca oznaczył wysyłkę ${waited(now-shippedSince)} temu, a my wciąż nie odczytaliśmy numeru przesyłki — klient nie dostał maila o wysyłce.${r.aliexpress_sync_error?` Ostatni błąd odczytu: ${String(r.aliexpress_sync_error).slice(0,200)}`:''} Sprawdź przesyłkę w AliExpress.`,
  since:iso(shippedSince),link:aeLink,dismissible:true});
 if(now>due&&!delivered&&!cancelled)add({key:`late:${r.id}`,kind:'late_delivery',severity:'warning',stage:1,title:`Paczka nie dotarła w ${promised} dni`,
  text:`${what}: ${Math.floor((now-ms(r.paid_at))/DAY)} dni od płatności, obiecaliśmy dostawę do ${promised} dni.${r.tracking_status?` Przesyłka: ${String(r.tracking_status).slice(0,120)}.`:aeId?'':' Zamówienie nie poszło jeszcze do dostawcy.'}`,
  since:iso(due),link:aeLink,dismissible:true});
 if(['failed','expired'].includes(r.meta_status)&&['paid','partially_refunded'].includes(r.payment_status))add({key:`meta-purchase:${r.id}`,kind:'meta_purchase',severity:'warning',stage:1,
  title:'Zakup nie doszedł do Meta',text:`${what}: Meta nie dostała tego zakupu — kampanie go nie widzą.${r.meta_error?` ${String(r.meta_error).slice(0,200)}`:''}`,since:iso(r.meta_at),dismissible:true});
 // Maile do klienta: nadany, ale odbity/wstrzymany/niedoręczony, niepewny albo w ogóle
 // niewysłany. Stan doręczenia czyta krok „doręczenia maili” z Resend (commerce-emails.ts, monitorEmailDeliveries).
 const mails:any[]=Array.isArray(r.emails)?r.emails:[],mailName=(k:string)=>k==='tracking'?'mail z numerem przesyłki':k.startsWith('parcel_')?'mail o etapie paczki':'potwierdzenie zamówienia';
 const resend=(id:string|null)=>id?{href:`https://resend.com/emails/${encodeURIComponent(id)}`,label:'Wiadomość w Resend'}:null;
 const recentMail=Boolean(r.paid_at)&&now-ms(r.paid_at)<14*DAY;
 for(const kind of EMAIL_KINDS){
  const e=mails.find(x=>x.kind===kind);if(!e)continue;
  // Maile o etapach paczki przychodzą tygodnie po płatności — liczy się świeżość samej wiadomości.
  if(!(kind.startsWith('parcel_')?now-ms(e.sent_at??e.updated_at)<14*DAY:recentMail))continue;
  if(e.event&&FAILED_EMAIL_EVENTS.has(e.event))add({key:`email:${r.id}:${kind}:${e.event}`,kind:'email_failed',severity:kind==='confirmation'?'urgent':'warning',stage:1,title:`Klient nie dostał maila — ${mailName(kind)}`,
   text:`${what}: ${emailFailure(e.event)??'Resend nie doręczył wiadomości.'} Napisz do klienta z Poczty albo sprawdź adres w Stripe.`,since:iso(e.updated_at??e.sent_at),link:resend(e.id),dismissible:true});
  else if(e.status==='uncertain')add({key:`email:${r.id}:${kind}:uncertain`,kind:'email_uncertain',severity:'urgent',stage:1,title:'Mail do klienta do sprawdzenia',
   text:`${what}: nie wiadomo, czy ${mailName(kind)} wyszedł${e.error?` (${String(e.error).slice(0,200)})`:''}. W Sprzedaży sprawdź wiadomość w Resend albo potwierdź, że nie wysłano — wtedy automat wyśle ją ponownie.`,since:iso(e.updated_at),dismissible:false});
  else if(e.status==='sent'&&(!e.event||['sent','queued','scheduled','delivery_delayed'].includes(e.event))&&now-ms(e.sent_at)>6*H)add({key:`email:${r.id}:${kind}:undelivered`,kind:'email_undelivered',severity:'warning',stage:1,
   title:'Mail do klienta bez potwierdzenia doręczenia',text:`${what}: ${mailName(kind)} nadany ${waited(now-ms(e.sent_at))} temu, a Resend nie potwierdza doręczenia${e.event==='delivery_delayed'?' (serwer odbiorcy opóźnia przyjęcie)':''}.`,
   since:iso(e.sent_at),link:resend(e.id),dismissible:true});
 }
 const settled=(kind:string)=>mails.some(x=>x.kind===kind&&['sent','uncertain'].includes(x.status));
 if(recentMail&&!r.confirmation_email_sent_at&&!settled('confirmation')&&now-ms(r.paid_at)>H)add({key:`email:${r.id}:confirmation:missing`,kind:'email_missing',severity:'urgent',stage:1,
  title:'Klient nie dostał potwierdzenia zamówienia',text:`${what}: ${waited(now-ms(r.paid_at))} od płatności, a potwierdzenie nie wyszło${!String(r.customer_email??'').trim()?' — zamówienie nie ma adresu e-mail klienta':r.last_email_error?`: ${String(r.last_email_error).slice(0,200)}`:''}.`,
  since:iso(r.paid_at),dismissible:false});
 if(recentMail&&String(r.tracking_number??'').trim()&&!r.tracking_email_sent_at&&!settled('tracking')&&r.tracking_updated_at&&now-ms(r.tracking_updated_at)>6*H)add({key:`email:${r.id}:tracking:missing`,kind:'email_missing',severity:'warning',stage:1,
  title:'Klient nie dostał numeru przesyłki',text:`${what}: numer przesyłki jest od ${waited(now-ms(r.tracking_updated_at))}, a mail z nim nie wyszedł${r.last_email_error?`: ${String(r.last_email_error).slice(0,200)}`:''}.`,
  since:iso(r.tracking_updated_at),dismissible:true});
 return out;
}
/** Wszystkie bieżące pozycje „Wymaga uwagi”, najpilniejsze i najstarsze pierwsze. Bez filtrowania „Załatwione” (to robi attentionView). */
export async function attentionItems(now=new Date()):Promise<AttentionItem[]>{
 const t=now.getTime(),agent=supplierPayEnabled();
 const [orders,events,payRun,facebook,instagram,autostop,steps,metaHealth,facebookPages,storeDrifts,over,losing,cancels,stuck,storeless]=await Promise.all([
  baza().query(ORDERS,[now,DELIVERY_RULE.max_days,LATE_WINDOW_DAYS,supplierPayCard()]),
  baza().query(`SELECT provider_event_id AS id,event_type,error_message,attempt_count,created_at,dead_lettered_at,coalesce(payload#>>'{data,object,metadata,store_order_id}',payload#>>'{data,object,client_reference_id}') AS order_id
   FROM store_payment_events WHERE provider='stripe' AND processed=false AND payload->>'livemode'='true' AND (dead_lettered_at IS NOT NULL OR created_at<$1::timestamptz-interval '1 hour') ORDER BY created_at LIMIT 50`,[now]),
  agent?baza().query(`SELECT outcome,finished_at,(SELECT min(x.finished_at) FROM supplier_pay_runs x WHERE x.finished_at>coalesce((SELECT max(y.finished_at) FROM supplier_pay_runs y
    WHERE y.finished_at IS NOT NULL AND coalesce(y.outcome,'') NOT IN ('login_required','blocked')),'-infinity')) AS since
   FROM supplier_pay_runs WHERE finished_at IS NOT NULL ORDER BY created_at DESC LIMIT 1`):null,
  facebookLoggedOut(),
  latestInstagramLogin().catch(()=>null),
  autostopMode()==='off'?null:baza().query('SELECT last_error,error_since,failed_pauses FROM meta_autostop_state WHERE id=1'),
  baza().query('SELECT name,error_count,last_error,error_since FROM commerce_worker_steps WHERE error_count>=$1 ORDER BY name',[WORKER_ERRORS]),
  metaEventsHealth().catch(()=>[] as any[]),
  facebookPagesManual().catch(()=>[]),
  // Sklep sprzedaje inną aukcję niż wybrany dostawca (store-drift.ts): kasa i start kampanii czekają na „Dostosuj sklep”.
  baza().query(`SELECT d.product_id,p.name,count(*) AS builds,min(r.offer->'pricing'->'source'->>'product_id') AS store_offer,min(sp.product_id) AS supplier_offer,min(sp.at) AS since
   FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id AND d.source='ai' JOIN ai_product_search_results p ON p.id=d.product_id AND p.deleted_at IS NULL
   JOIN LATERAL (SELECT s.result->'selected_product'->>'product_id' AS product_id,COALESCE(s.finished_at,s.updated_at) AS at FROM app_sessions s WHERE s.product_id=d.product_id AND s.stage='supplier'
    AND s.status='completed' AND s.result->'selected_product'->>'ready'='true' ORDER BY s.created_at DESC LIMIT 1) sp ON true
   WHERE r.deleted_at IS NULL AND r.build_mode='full' AND (r.published_hash IS NOT NULL OR r.status='ready') AND r.offer->'pricing'->'source'->>'product_id'<>sp.product_id
    AND NOT EXISTS(SELECT 1 FROM store_build_edits e WHERE e.id=r.edit_id AND e.kind='supplier_edit' AND r.edit_mode IS NOT NULL)
   GROUP BY d.product_id,p.name`).catch(()=>({rows:[] as any[]})),
  // Cło i opłaty UE: rachunki ponad limit agenta i sklepy, które sprzedają ze stratą.
  overLimitOrders().catch(()=>[] as OverLimit[]),storesAtLoss().catch(()=>[] as any[]),
  // Anulowania (order-cancel.ts), które czekają albo się nie udały; zakończone zwrotem albo mailem do klienta nie wymagają nikogo.
  baza().query(`SELECT c.*,o.currency,o.total_amount,b.name AS brand,coalesce(s.autonomous_offer->>'product_name',pr.name) AS product FROM store_order_cancellations c
   JOIN store_orders o ON o.id=c.order_id JOIN stores s ON s.id=o.store_id AND s.payment_mode='live' LEFT JOIN commerce_brands b ON b.id=s.my_brand_id LEFT JOIN commerce_products pr ON pr.id=o.product_id
   WHERE c.state IN ('requested','supplier_cancel','failed') ORDER BY c.updated_at`).then(r=>r.rows).catch(()=>[] as any[]),
  // Kampanie z panelu włączone, a nic się nie wyświetla (campaign-state.ts): odrzucone reklamy, problem lub płatność w Meta, brak reklam,
  // konto — od ponad 30 min (przejścia po pauzie i wznowieniu nie alarmują). Odczyt starszy niż 30 min to brak wiedzy, nie alarm.
  baza().query(`SELECT c.*,l.product_id,l.payload->>'name' AS name,COALESCE(l.market_id,'pl-PL') AS market_id FROM meta_campaign_state c
   JOIN LATERAL(SELECT product_id,payload,market_id FROM meta_launches WHERE meta_campaign_id=c.campaign_id ORDER BY created_at DESC LIMIT 1) l ON true
   WHERE c.attention AND COALESCE(c.attention_since,c.since)<$1::timestamptz-interval '30 minutes' AND c.checked_at>$1::timestamptz-interval '30 minutes' ORDER BY COALESCE(c.attention_since,c.since)`,[now]).then(r=>r.rows).catch(()=>[] as any[]),
  // Kampania wyświetla reklamy, a sklep jej kraju nie sprzedaje (nieopublikowany, towar niedostępny) — wydatek na nic.
  runningWithoutStore().catch(()=>[] as Awaited<ReturnType<typeof runningWithoutStore>>)]);
 const ctx:OrderCtx={over:new Map(over.map(o=>[o.order_id,o]))};
 const items=orders.rows.flatMap(r=>orderItems(r,t,agent,ctx));
 // Sklep poniżej progu zarobku (shared/price-floor.ts): takt cen podnosi go sam w ciągu minuty, więc wiszący alert to brak kosztu
 // albo nieudane podniesienie. Strata na zamówieniu — pilne; zarobek poniżej progu — ostrzeżenie.
 for(const l of losing){
  const name=l.brand??String(l.live_url).replace(/^https:\/\/|\/$/g,''),loss=l.profit!=null&&l.profit<=0,pct=Math.round(l.share*100);
  items.push({key:`store-loss:${l.store_id}`,kind:'store_loss',severity:loss?'urgent':'warning',stage:1,title:loss?`Sklep ${name} sprzedaje ze stratą`:`Sklep ${name} zarabia za mało`,
   text:`Cena ${money(l.lowest,l.currency)}${l.lowest<l.price?` (do tylu zejdzie po promocji)`:''}: po VAT, prowizji Stripe, towarze z dostawą ${money(l.cogs,l.currency)}${l.importFee?` i cle z opłatami UE ${money(l.importFee,l.currency)}`:''} zostaje ${money(Math.round(l.profit??0),l.currency)}. Najniższa cena z zarobkiem ${pct}%: ${money(l.floor,l.currency)}. System podnosi cenę sam — skoro alert wisi, podniesienie się nie udało; sprawdź sklep.`,
   since:now.toISOString(),panel:l.app_product_id?`#/products/${l.app_product_id}/page`:'#/attention',dismissible:false});
 }
 for(const c of storeless)items.push({key:`campaign-store:${c.campaign_id}`,kind:'campaign_state',severity:'urgent',stage:1,title:`Kampania ${c.name??c.campaign_id} wydaje, a sklep nie sprzedaje`,
  text:`Reklamy się wyświetlają, ale ${c.reason}. Wstrzymaj kampanię albo napraw sklep.`,since:now.toISOString(),panel:`#/products/${c.product_id}/campaign`,dismissible:false});
 for(const c of stuck){
  const urgent=c.state==='billing'||c.state==='account';
  items.push({key:`campaign-state:${c.campaign_id}:${c.state}`,kind:'campaign_state',severity:urgent?'urgent':'warning',stage:1,title:`Kampania ${c.name??c.campaign_id}: ${String(c.label).toLowerCase()}`,
   text:`Kampania jest włączona, ale reklamy się nie wyświetlają${c.note?` (${c.note})`:''}. ${urgent?'Meta wstrzymała wyświetlanie na koncie — sprawdź płatności i konto w Menedżerze reklam.':'Sprawdź reklamy w Menedżerze reklam albo wstrzymaj kampanię w panelu.'}`,
   since:new Date(c.attention_since??c.since).toISOString(),panel:c.product_id?`#/products/${c.product_id}/campaign`:'#/campaigns',dismissible:!urgent});
 }
 for(const e of events.rows){
  const dead=Boolean(e.dead_lettered_at),order=UUID.test(e.order_id??'')?e.order_id:null;
  items.push({key:`stripe-event:${e.id}`,kind:'stripe_event',severity:'urgent',stage:dead?2:1,title:dead?'Zdarzenie Stripe porzucone po ponowieniach':'Zdarzenie Stripe nieprzetworzone od ponad godziny',
   text:`${eventLabel(e.event_type)} (${e.event_type}): ${String(e.error_message??'czeka na ponowienie').slice(0,240)}. ${dead?'Automat już go nie ponowi — sprawdź płatność w Stripe.':`Automat ponawia (prób: ${e.attempt_count}).`}`,
   since:iso(e.created_at),orderId:order,panel:order?`#/sales/${order}`:'#/attention',link:{href:stripeUrl(`events/${encodeURIComponent(e.id)}`),label:'Zdarzenie w Stripe'},dismissible:dead});
 }
 const run=payRun?.rows[0];
 // Wylogowane AliExpress: system loguje sam przez Google (service-login.ts maybeAutoLogin) — alert dopiero, gdy agent
 // logowania pyta o kod albo potwierdzenie, albo gdy jego próba nie wyszła.
 const auto=run&&['login_required','blocked'].includes(run.outcome)?await autoLoginState('aliexpress',run.finished_at).catch(()=>({state:'manual'} as AutoLoginState)):null;
 if(auto?.state==='question')items.push({key:'supplier-pay:session',kind:'logout',severity:'urgent',stage:1,title:'AliExpress pyta o potwierdzenie przy logowaniu',
  text:`Agent loguje konto sam, ale AliExpress chce odpowiedzi: „${String(auto.question??'').slice(0,200)}”. „Zaloguj” — tam odpowiesz.`,since:auto.since??iso(run.finished_at),panel:'#/sales',dismissible:false,login:'aliexpress'});
 else if(auto&&['failed','manual'].includes(auto.state))items.push({key:'supplier-pay:session',kind:'logout',severity:'urgent',stage:1,
  title:run.outcome==='login_required'?'AliExpress wymaga zalogowania':'AliExpress zatrzymał agenta płatności',
  text:`${auto.state==='failed'?`Agent nie zalogował konta sam${auto.reason?`: ${String(auto.reason).slice(0,200)}`:'.'} `:''}${run.outcome==='login_required'?'Agent płatności nie opłaci zamówień u dostawcy. „Zaloguj” — agent loguje przez Google, a gdyby AliExpress poprosił o kod, zapyta o niego.'
   :'Zabezpieczenie strony (suwak albo captcha) zatrzymało agenta płatności — „Zaloguj” spróbuje jeszcze raz.'}`,since:iso(run.since??run.finished_at),panel:'#/sales',dismissible:false,login:'aliexpress'});
 if(facebook)items.push({key:'facebook:session',kind:'logout',severity:'urgent',stage:1,
  title:facebook.outcome==='login_required'?'Facebook nie jest zalogowany':facebook.outcome==='checkpoint'?'Facebook prosi o weryfikację konta':'Facebook zatrzymał agenta',
  // Konkretny powód: to, co agent zobaczył, zamiast samego tytułu.
  text:`${facebook.account?`Konto ${facebook.account}. `:''}${facebook.reason?`Agent: „${facebook.reason}”. `:''}Strony marek nie powstaną, a reklamy nowych produktów nie ruszą.`,since:facebook.checkedAt,panel:'#/campaigns',dismissible:false,login:'facebook'});
 // Strona marki po 3 nieudanych próbach (stan manual): powód i „Spróbuj ponownie” przy Stronie, a przy weryfikacji albo captchy — „Zaloguj”.
 for(const p of facebookPages)items.push({key:`facebook-page:${p.productId}`,kind:'facebook_page',severity:'warning',stage:1,title:`Strona marki „${p.name}” czeka na człowieka`,
  text:`${p.reason??'Agent nie założył Strony.'} ${p.login?'Przejdź przeszkodę w „Zaloguj”, potem kliknij':'Sprawdź powód i kliknij'} „Spróbuj ponownie” przy Stronie w zakładce Kampania produktu — reklamy produktu bez Strony marki nie ruszą.`,
  since:p.since,panel:`#/products/${p.productId}/campaign`,dismissible:true,login:p.login?'facebook':null});
 for(const c of cancels){
  const what=`${orderNumber(c.order_id,c.brand)}${c.product?` (${c.product})`:''}`,panel=`#/sales/${c.order_id}`;
  const who=c.source==='customer_link'?'klient anulował linkiem z potwierdzenia':c.source==='customer_mail'?`klient poprosił o anulowanie w mailu${c.reason?` (${String(c.reason).replace(/^Mail klienta: /,'')})`:''}`
   :`${String(c.reason??'zamówienia nie da się zrealizować').toLowerCase()} i przez ${UNFULFILLABLE_H} h nikt nie zamówił ponownie`;
  const since=iso(c.updated_at),age=t-Date.parse(since);
  if(c.state==='failed')items.push({key:`cancel:${c.order_id}`,kind:'order_cancel',severity:'urgent',stage:1,title:'Anulowanie wymaga człowieka',
   text:`${what}: ${who}. ${String(c.error??'').slice(0,300)}`,since,orderId:c.order_id,panel,dismissible:false});
  else if(c.state==='supplier_cancel'&&age>6*3_600_000)items.push({key:`cancel:${c.order_id}`,kind:'order_cancel',severity:'warning',stage:1,title:'Anulowanie czeka na AliExpress',
   text:`${what}: ${who}. Agent anuluje opłacone zamówienie w AliExpress — zwrot pójdzie sam zaraz po anulowaniu.${c.error?` ${String(c.error).slice(0,200)}`:''}`,since,orderId:c.order_id,panel,dismissible:false});
  else if(c.state==='requested'&&c.error&&age>30*60_000)items.push({key:`cancel:${c.order_id}`,kind:'order_cancel',severity:'urgent',stage:1,title:'Zwrot przy anulowaniu nie przechodzi',
   text:`${what}: ${who}. ${String(c.error).slice(0,300)} Automat ponawia co kilka minut.`,since,orderId:c.order_id,panel,dismissible:false});
 }
 for(const d of storeDrifts.rows)items.push({key:`store-drift:${d.product_id}`,kind:'store_supplier_drift',severity:'urgent',stage:1,title:`Sklep „${d.name}” sprzedaje starą aukcję AliExpress`,
  text:`Dostawcą jest teraz aukcja ${d.supplier_offer}, a sklep${Number(d.builds)>1?` (wersje: ${d.builds})`:''} dalej sprzedaje i zamawia ${d.store_offer}. System dostosuje sklep automatycznie do zatwierdzonego dostawcy. Do tego czasu kasa sklepu i start kampanii czekają.`,
  since:iso(d.since),panel:`#/products/${d.product_id}/page`,dismissible:false});
 // Instagram (konto wyszukiwarki i agenta konkurencji): ostatnie sprawdzenie albo przebieg zgłosił wylogowanie.
 if(instagram?.state==='blocked'&&instagram.blocker&&INSTAGRAM_BLOCKERS.includes(instagram.blocker)&&instagram.blocker!=='rate_limited')items.push({key:'instagram:session',kind:'logout',severity:'warning',stage:1,
  title:instagram.blocker==='checkpoint'?'Instagram prosi o weryfikację konta':instagram.blocker==='captcha'?'Instagram pokazał captchę':instagram.blocker==='wrong_account'?'Instagram ma zalogowane inne konto':instagram.blocker==='other'?'Instagram zablokował przeglądanie':'Instagram wymaga zalogowania',
  text:`Konto @${instagramAccount()}${instagram.blocker==='wrong_account'&&instagram.username?` (zalogowane @${instagram.username})`:''}. Rolki konkurencji się nie pobiorą, a szukanie na Instagramie nie ruszy.`,
  since:iso(instagram.checked_at),panel:'#/products/search',dismissible:false,login:'instagram'});
 const a=autostop?.rows[0];
 if(a&&(a.last_error||Number(a.failed_pauses)>0)){
  const failed=Number(a.failed_pauses);
  items.push({key:'autostop',kind:'autostop',severity:failed?'urgent':'warning',stage:failed?2:1,title:failed?'Automat nie wstrzymał zestawu reklam':'Automat wyłączania nie sprawdził kampanii',
   text:`${failed?`Zestawy do wyłączenia (${failed}) dalej wydają — wstrzymaj je w Kampaniach. `:''}${a.last_error?String(a.last_error).slice(0,300):''}`.trim(),since:iso(a.error_since),panel:'#/campaigns',dismissible:false});
 }
 // Zdarzenia strony do Meta z serwera: seria odrzuceń bez żadnego przyjętego zdarzenia — kampanie tracą pomiar ścieżki.
 for(const m of metaHealth)if(m.failed>=10&&(!m.last_sent_at||Date.parse(m.last_sent_at)<Date.parse(m.last_failed_at)))items.push({key:`meta-events:${m.store_id}`,kind:'meta_events',severity:'warning',stage:1,
  title:'Zdarzenia sklepu nie dochodzą do Meta',text:`${m.brand??'Sklep'}: ${m.failed} zdarzeń z ostatniej doby (wejścia, koszyk, płatność) Meta odrzuciła albo nie przyjęła.${m.last_error?` Ostatni błąd: ${String(m.last_error).slice(0,200)}`:''}`,
  since:iso(m.last_failed_at),panel:'#/campaigns',dismissible:true});
 for(const s of steps.rows)items.push({key:`worker:${s.name}`,kind:'worker',severity:'warning',stage:1,title:`Automat sprzedaży: nie działa krok „${STEP_LABEL[s.name]??s.name}”`,
  // Kategoria i konkret na początku (np. wyczerpane limity AI zamiast samego błędu); worker ponawia krok sam.
  text:`${(f=>f.category==='unknown'?'':`${failureLine(f)}. `)(classifyFailure(s.last_error))}${s.error_count} błędów z rzędu, automat ponawia sam. Ostatni: ${String(s.last_error??'').slice(0,300)}`,since:iso(s.error_since),panel:'#/attention',dismissible:false});
 const rank=(i:AttentionItem)=>i.severity==='urgent'?0:1;
 return items.sort((x,y)=>rank(x)-rank(y)||(x.deadline?Date.parse(x.deadline):Infinity)-(y.deadline?Date.parse(y.deadline):Infinity)||Date.parse(x.since)-Date.parse(y.since)||x.key.localeCompare(y.key));
}
// ── Przebieg pozycji, „Załatwione” i alerty mailowe ──
/** Zapis bieżących pozycji: nowe dostają first_seen_at, znikające resolved_at; powrót po zniknięciu zeruje mail i „Załatwione”. */
export async function syncAttention(items:AttentionItem[]){
 await baza().query(`INSERT INTO operator_alerts(key,kind,severity,stage,item) SELECT x.key,x.kind,x.severity,x.stage,x.item FROM jsonb_to_recordset($1::jsonb) AS x(key text,kind text,severity text,stage int,item jsonb)
  ON CONFLICT(key) DO UPDATE SET kind=excluded.kind,severity=excluded.severity,stage=excluded.stage,item=excluded.item,last_seen_at=now(),
   first_seen_at=CASE WHEN operator_alerts.resolved_at IS NULL THEN operator_alerts.first_seen_at ELSE now() END,
   alerted_stage=CASE WHEN operator_alerts.resolved_at IS NULL THEN operator_alerts.alerted_stage END,alerted_at=CASE WHEN operator_alerts.resolved_at IS NULL THEN operator_alerts.alerted_at END,
   dismissed_stage=CASE WHEN operator_alerts.resolved_at IS NULL THEN operator_alerts.dismissed_stage END,dismissed_at=CASE WHEN operator_alerts.resolved_at IS NULL THEN operator_alerts.dismissed_at END,resolved_at=NULL`,
  [json(items.map(i=>({key:i.key,kind:i.kind,severity:i.severity,stage:i.stage,item:i})))]);
 await baza().query('UPDATE operator_alerts SET resolved_at=now() WHERE resolved_at IS NULL AND NOT (key=ANY($1::text[]))',[items.map(i=>i.key)]);
}
const recipients=()=>(env('OPERATOR_ALERT_EMAIL')??'').split(',').map(v=>v.trim()).filter(v=>/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(v));
/** Bez adresu (OPERATOR_ALERT_EMAIL), klucza Resend albo domeny nadawcy lista działa, a maile są pomijane. */
function mailConfig(){
 const to=recipients(),domain=env('TRANSACTIONAL_EMAIL_DOMAIN'),key=env('RESEND_API_KEY');
 return to.length&&domain&&key?{to,from:`Dropshipping AI <alerty@${domain}>`,key}:null;
}
type Sender=(payload:EmailPayload,idempotencyKey:string)=>Promise<string>;
const origin=()=>(env('APP_ORIGIN')??'http://localhost:8080').replace(/\/+$/,'');
const plural=(n:number)=>n===1?'sprawa':[2,3,4].includes(n%10)&&![12,13,14].includes(n%100)?'sprawy':'spraw';
/** Krótki polski mail: tytuł, jedno-dwa zdania, od kiedy i termin, link do pozycji w panelu (i do Stripe/AliExpress). */
export function alertEmail(kind:'immediate'|'digest'|'test',items:AttentionItem[],total:number|null=null){
 const base=origin(),list=`${base}/#/attention`;
 const subject=kind==='test'?'Wymaga uwagi: próbny alert':kind==='digest'?`Wymaga uwagi — podsumowanie dnia: ${items.length} ${plural(items.length)}`
  :items.length===1?`Wymaga uwagi: ${items[0].title}`:`Wymaga uwagi: ${items.length} ${plural(items.length)}`;
 const intro=kind==='test'?'To próbny alert z panelu Dropshipping AI. Tak przyjdą powiadomienia o sprawach, które wymagają uwagi.'
  :kind==='digest'?'Sprawy z ostatniej doby — nie pilne, ale ktoś musi je sprawdzić:':null;
 const blocks=items.map(i=>({title:i.title,text:i.text,meta:[`od ${when(i.since)}`,i.deadline&&`termin ${when(i.deadline)}`].filter(Boolean).join(' · '),
  links:[{href:i.panel==='#/attention'?list:`${base}/${i.panel}`,label:'Otwórz w panelu'},...(i.link?[i.link]:[])]}));
 const outro=`${total!=null?`Razem w „Wymaga uwagi”: ${total}. `:''}Lista spraw: ${list}`;
 const text=[intro,...blocks.map(b=>[b.title,b.text,b.meta,...b.links.map(l=>`${l.label}: ${l.href}`)].join('\n')),outro].filter(Boolean).join('\n\n');
 const e=escapeHtml,html=`<div style="font-family:-apple-system,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">${intro?`<p>${e(intro)}</p>`:''}${
  blocks.map(b=>`<p><strong>${e(b.title)}</strong><br>${e(b.text)}<br><span style="color:#666">${e(b.meta)}</span><br>${b.links.map(l=>`<a href="${e(l.href)}">${e(l.label)}</a>`).join(' · ')}</p>`).join('')
 }<p style="color:#666">${total!=null?`Razem w „Wymaga uwagi”: ${total}. `:''}<a href="${e(list)}">Lista spraw</a></p></div>`;
 return {subject,text,html};
}
type Due={key:string;stage:number;item:AttentionItem};
async function deliver(kind:'immediate'|'digest'|'test',rows:Due[],mail:NonNullable<ReturnType<typeof mailConfig>>,send:Sender|undefined,total:number|null){
 const id=randomUUID(),message=alertEmail(kind,rows.map(r=>r.item),total);
 await baza().query('INSERT INTO operator_alert_sends(id,kind,recipient,keys,subject) VALUES($1,$2,$3,$4,$5)',[id,kind,mail.to.join(', '),rows.map(r=>r.key),message.subject]);
 try{
  const messageId=await (send??((p,k)=>sendViaResend(p,k,mail.key)))({from:mail.from,to:mail.to,...message},`operator-alert:${id}`);
  await baza().query("UPDATE operator_alert_sends SET status='sent',provider_message_id=$2,sent_at=now() WHERE id=$1",[id,messageId]);
  if(rows.length)await baza().query(`UPDATE operator_alerts a SET alerted_stage=GREATEST(coalesce(a.alerted_stage,0),x.stage),alerted_at=now() FROM jsonb_to_recordset($1::jsonb) AS x(key text,stage int) WHERE a.key=x.key`,
   [json(rows.map(r=>({key:r.key,stage:r.stage})))]);
  return {ok:true as const,id,count:rows.length};
 }catch(e){
  const error=(e instanceof Error?e.message:String(e)).slice(0,1000);
  await baza().query("UPDATE operator_alert_sends SET status='failed',error=$2 WHERE id=$1",[id,error]);console.error('[operator-alerts]',kind,error);
  return {ok:false as const,id,error};
 }
}
const DIGEST_HOUR=8;
export function warsawClock(now:Date){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 return {day:`${p.year}-${p.month}-${p.day}`,hour:Number(p.hour)};
}
/** Krok workera sprzedaży: zapis pozycji, od razu pilne, rano podsumowanie reszty. Każda pozycja raz na etap; nieudana wysyłka — ponowienie po 10 min. */
export async function operatorAlertTick({now=new Date(),send}:{now?:Date;send?:Sender}={}){
 const items=await attentionItems(now);await syncAttention(items);
 const mail=mailConfig();if(!mail)return {items:items.length,skipped:'alerts_not_configured'};
 const recipient=mail.to.join(', '),clock=warsawClock(now),state=(await baza().query('SELECT * FROM operator_alert_state WHERE id=1')).rows[0];
 if(state?.recipient!==recipient){
  // Pierwszy adres albo jego zmiana (też pierwsze wdrożenie): otwarte sprawy są w panelu, mail idzie tylko o nowe — bez lawiny z historii.
  const b=await baza().query('UPDATE operator_alerts SET alerted_stage=stage,alerted_at=now() WHERE resolved_at IS NULL AND (alerted_stage IS NULL OR alerted_stage<stage)');
  await baza().query('INSERT INTO operator_alert_state(id,recipient,baseline_at,digest_on) VALUES(1,$1,now(),$2) ON CONFLICT(id) DO UPDATE SET recipient=$1,baseline_at=now(),digest_on=$2',[recipient,clock.day]);
  return {items:items.length,baseline:b.rowCount};
 }
 const due=async(severity:Severity):Promise<Due[]>=>(await baza().query(`SELECT key,stage,item FROM operator_alerts WHERE resolved_at IS NULL AND severity=$1
  AND (alerted_stage IS NULL OR alerted_stage<stage) AND (dismissed_stage IS NULL OR dismissed_stage<stage) ORDER BY first_seen_at,key`,[severity])).rows;
 const retryLater=async(kind:string)=>Boolean((await baza().query(`SELECT 1 FROM operator_alert_sends WHERE kind=$1 AND status<>'sent' AND created_at>$2::timestamptz-interval '10 minutes' LIMIT 1`,[kind,now])).rowCount);
 const open=async()=>Number((await baza().query('SELECT count(*)::int AS n FROM operator_alerts WHERE resolved_at IS NULL AND (dismissed_stage IS NULL OR dismissed_stage<stage)')).rows[0].n);
 const out:Record<string,unknown>={items:items.length},urgent=await due('urgent');
 if(urgent.length&&!await retryLater('immediate'))out.immediate=await deliver('immediate',urgent,mail,send,null);
 if(clock.hour>=DIGEST_HOUR&&(!state.digest_on||state.digest_on<clock.day)){
  const digest=await due('warning'),done=()=>baza().query('UPDATE operator_alert_state SET digest_on=$1 WHERE id=1',[clock.day]);
  if(!digest.length)await done();
  else if(!await retryLater('digest')){const r=await deliver('digest',digest,mail,send,await open());out.digest=r;if(r.ok)await done();}
 }
 return out;
}
/** Próbny alert z panelu (sprawdzenie adresu i ścieżki Resend); zapisany w operator_alert_sends jak każdy inny. */
export async function sendTestAlert(send?:Sender){
 const mail=mailConfig();if(!mail)throw new CommerceError('Alerty mailowe są wyłączone: brak OPERATOR_ALERT_EMAIL albo konfiguracji Resend.',409);
 const r=await deliver('test',[],mail,send,null);if(!r.ok)throw new CommerceError(`Nie udało się wysłać: ${r.error}`,502);
 return {ok:true,to:mail.to.join(', ')};
}
/** Widok dla panelu i licznika: pozycje bez oznaczonych „Załatwione” na tym etapie, plus stan alertów mailowych. */
export async function attentionView(now=new Date()){
 const items=await attentionItems(now);
 const dismissed=new Map<string,number>((await baza().query('SELECT key,dismissed_stage FROM operator_alerts WHERE resolved_at IS NULL AND dismissed_stage IS NOT NULL AND key=ANY($1::text[])',[items.map(i=>i.key)])).rows.map(r=>[r.key,Number(r.dismissed_stage)]));
 const visible=items.filter(i=>!((dismissed.get(i.key)??0)>=i.stage)),mail=mailConfig();
 const last=(await baza().query("SELECT kind,status,error,created_at,sent_at FROM operator_alert_sends WHERE kind<>'test' OR status='sent' ORDER BY created_at DESC LIMIT 1")).rows[0]??null;
 return {items:visible,count:visible.length,urgent:visible.filter(i=>i.severity==='urgent').length,alerts:{recipient:mail?mail.to.join(', '):null,last}};
}
/** „Załatwione”: pozycja znika z listy i maili na tym etapie; wraca przy eskalacji albo po zniknięciu i powrocie problemu. */
export async function dismissAttention(key:string,now=new Date()){
 const items=await attentionItems(now),item=items.find(i=>i.key===key);
 if(!item)throw new CommerceError('Ta sprawa już nie wymaga uwagi.',404);
 if(!item.dismissible)throw new CommerceError('Ta sprawa zniknie sama, gdy problem zostanie usunięty.',409);
 await syncAttention(items);
 await baza().query('UPDATE operator_alerts SET dismissed_stage=$2,dismissed_at=now() WHERE key=$1',[key,item.stage]);
 return {ok:true};
}
