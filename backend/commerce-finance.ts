import {baza} from './db';
import {CommerceError,json,modeOf,stripeReader,type Mode,type StripeRead} from './commerce-stripe';
import {metaBff} from './commerce-meta';
import {notStoredYet,storedInsights} from './meta-insights';
// Księga finansowa płatności sklepów: aktualny stan Stripe (zwroty, spory, ruchy salda) zamiast ufania treści webhooka.
type JsonObject=Record<string,unknown>;
export type ExpectedPayment={paymentIntentId:string;amount:number;currency:string};
export type FinancialAdjustment={id:string;kind:'refund'|'dispute';amount:number;currency:string;status:string;created:number;balanceTransactionId:string|null;failureBalanceTransactionId:string|null;balanceTransactions:JsonObject[];dueBy?:number|null;reason?:string|null};
const refundStates=new Set(['pending','requires_action','succeeded','failed','canceled']);
const disputeStates=new Set(['warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost','prevented']);
function object(value:unknown):JsonObject{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid Stripe object');return value as JsonObject;}
function integer(value:unknown,name:string){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw Error(`Invalid Stripe ${name}`);return value;}
export function stripeObjectId(value:unknown):string|null{
 if(value===null||value===undefined)return null;
 const id=typeof value==='string'?value:object(value).id;
 if(typeof id!=='string'||!/^[a-z]+_[a-zA-Z0-9_]+$/.test(id))throw Error('Invalid Stripe object id');
 return id;
}
function requiredId(value:unknown,prefix:string){const id=stripeObjectId(value);if(!id?.startsWith(prefix))throw Error(`Missing Stripe ${prefix} id`);return id;}
// Zwrot płatności BLIK (i innych metod z „py_” zamiast „ch_”) ma w Stripe identyfikator pyr_, nie re_;
// bez tego refund.created i charge.refunded byłyby odrzucane i zamówienie zostawałoby opłacone mimo zwrotu.
const ADJUSTMENT_PREFIX={refund:['re_','pyr_'],dispute:['du_']} as const;
function adjustmentId(value:unknown,kind:'refund'|'dispute'){const id=stripeObjectId(value),ok=ADJUSTMENT_PREFIX[kind];if(!id||!ok.some(p=>id.startsWith(p)))throw Error(`Missing Stripe ${ok.join('/')} id`);return id;}
function requiredChargeId(value:unknown){const id=stripeObjectId(value);if(!id||!(id.startsWith('ch_')||id.startsWith('py_')))throw Error('Missing Stripe charge id');return id;}
async function listAll(read:StripeRead,kind:'refunds'|'disputes',chargeId:string){
 const rows:JsonObject[]=[],ids=new Set<string>();let cursor:string|null=null;
 for(let page=0;page<100;page++){
  const q=new URLSearchParams({charge:chargeId,limit:'100'});if(cursor)q.set('starting_after',cursor);
  const result=object(await read(`/v1/${kind}?${q}`));
  if(result.object!=='list'||!Array.isArray(result.data)||typeof result.has_more!=='boolean')throw Error('Incomplete Stripe page');
  for(const raw of result.data){const row=object(raw),id=adjustmentId(row.id,kind==='refunds'?'refund':'dispute');if(ids.has(id))throw Error('Stripe pagination repeated an object; retry the snapshot');ids.add(id);rows.push(row);}
  if(!result.has_more)return rows;
  if(!result.data.length)throw Error('Stripe pagination did not advance');
  cursor=String(rows.at(-1)!.id);
 }
 throw Error('Stripe pagination exceeded the bounded snapshot; nothing was saved');
}
function chargeSnapshot(raw:unknown,chargeId:string,expected:ExpectedPayment){
 const c=object(raw);
 if(c.object!=='charge'||c.id!==chargeId||requiredId(c.payment_intent,'pi_')!==expected.paymentIntentId)throw Error('Stripe charge belongs to another payment');
 if(typeof c.currency!=='string'||c.currency!==expected.currency.toLowerCase())throw Error('Stripe charge currency mismatch');
 if(integer(c.amount_captured,'captured amount')!==expected.amount||integer(c.amount,'amount')!==expected.amount)throw Error('Stripe charge amount mismatch');
 if(c.paid!==true||c.captured!==true||c.status!=='succeeded')throw Error('Stripe charge is not captured');
 if(typeof c.disputed!=='boolean')throw Error('Missing Stripe dispute indicator');
 return {chargeId,currency:c.currency,paymentIntentId:expected.paymentIntentId,capturedAmount:expected.amount,reportedRefundedAmount:integer(c.amount_refunded,'refunded amount'),disputed:c.disputed,balanceTransactionId:requiredId(c.balance_transaction,'txn_')};
}
function adjustment(row:JsonObject,kind:'refund'|'dispute',chargeId:string,expected:ExpectedPayment):FinancialAdjustment{
 if(row.object!==kind||requiredChargeId(row.charge)!==chargeId)throw Error('Stripe adjustment belongs to another charge');
 if(row.payment_intent!=null&&requiredId(row.payment_intent,'pi_')!==expected.paymentIntentId)throw Error('Stripe adjustment belongs to another payment');
 if(row.currency!==expected.currency.toLowerCase())throw Error('Stripe adjustment currency mismatch; reconciliation required');
 if(typeof row.status!=='string'||!(kind==='refund'?refundStates:disputeStates).has(row.status))throw Error('Unknown Stripe adjustment status');
 if(kind==='dispute'&&!Array.isArray(row.balance_transactions))throw Error('Missing dispute balance transactions');
 // Termin odpowiedzi na spór i jego powód — „Wymaga uwagi” pokazuje je przy sporze; brak terminu nie blokuje księgi.
 const due=kind==='dispute'?(row.evidence_details as JsonObject|null|undefined)?.due_by:null;
 return {id:adjustmentId(row.id,kind),kind,amount:integer(row.amount,'adjustment amount'),currency:String(row.currency),status:row.status,created:integer(row.created,'creation time'),
  balanceTransactionId:stripeObjectId(row.balance_transaction),failureBalanceTransactionId:stripeObjectId(row.failure_balance_transaction),
  balanceTransactions:kind==='dispute'?(row.balance_transactions as unknown[]).map(object):[],
  ...(kind==='dispute'?{dueBy:typeof due==='number'&&Number.isSafeInteger(due)&&due>0?due:null,reason:typeof row.reason==='string'?row.reason.slice(0,80):null}:{})};
}
export type BalanceEntry={id:string;amount:number;fee:number;net:number;currency:string;status:string;created:number;source:string|null;category:string};
function balanceEntry(raw:unknown,id:string):BalanceEntry{
 const t=object(raw);
 if(t.object!=='balance_transaction'||t.id!==id)throw Error('Wrong Stripe balance transaction');
 for(const key of ['amount','fee','net'])if(typeof t[key]!=='number'||!Number.isSafeInteger(t[key]))throw Error('Invalid balance amount');
 if((t.amount as number)-(t.fee as number)!==t.net)throw Error('Inconsistent Stripe net amount');
 if(typeof t.currency!=='string'||!/^[a-z]{3}$/.test(t.currency))throw Error('Invalid balance currency');
 if(!['pending','available'].includes(String(t.status)))throw Error('Unknown balance status');
 return {id,amount:t.amount as number,fee:t.fee as number,net:t.net as number,currency:t.currency,status:String(t.status),created:integer(t.created,'balance creation time'),source:stripeObjectId(t.source),category:String(t.reporting_category??t.type??'unknown')};
}
// Pełny odczyt jednego obciążenia: charge przed i po, wszystkie strony zwrotów i sporów, każdy ruch salda dokładnie raz.
export async function readStripeFinancialState(read:StripeRead,chargeId:string,expected:ExpectedPayment,trigger?:{kind:'refund'|'dispute';id:string}){
 requiredChargeId(chargeId);requiredId(expected.paymentIntentId,'pi_');integer(expected.amount,'expected amount');
 if(!/^[a-z]{3}$/.test(expected.currency.toLowerCase()))throw Error('Invalid payment currency');
 const path=`/v1/charges/${encodeURIComponent(chargeId)}`,before=chargeSnapshot(await read(path),chargeId,expected);
 const [refunds,disputes]=await Promise.all([listAll(read,'refunds',chargeId),listAll(read,'disputes',chargeId)]);
 const adjustments=[...refunds.map(r=>adjustment(r,'refund',chargeId,expected)),...disputes.map(r=>adjustment(r,'dispute',chargeId,expected))];
 if(trigger&&!adjustments.some(a=>a.kind===trigger.kind&&a.id===trigger.id))throw Error('Triggering Stripe adjustment is not visible yet; retry');
 if(before.disputed&&!disputes.length)throw Error('Disputed charge has no visible dispute; retry');
 const refunded=adjustments.filter(a=>a.kind==='refund'&&a.status==='succeeded').reduce((n,a)=>n+a.amount,0);
 if(refunded>expected.amount||before.reportedRefundedAmount>expected.amount)throw Error('Refund amount exceeds payment');
 if(before.reportedRefundedAmount>0&&!refunds.length)throw Error('Refunds are not visible yet; retry');
 const balanceIds=new Set<string>([before.balanceTransactionId]);
 for(const a of adjustments){
  if(a.kind==='refund'&&a.status==='succeeded'&&!a.balanceTransactionId)throw Error('Successful refund has no balance transaction yet; retry');
  if(a.kind==='refund'&&a.status==='failed'&&a.balanceTransactionId&&!a.failureBalanceTransactionId)throw Error('Refund reversal is not visible yet; retry');
  if(a.balanceTransactionId)balanceIds.add(requiredId(a.balanceTransactionId,'txn_'));
  if(a.failureBalanceTransactionId)balanceIds.add(requiredId(a.failureBalanceTransactionId,'txn_'));
  for(const t of a.balanceTransactions)balanceIds.add(requiredId(t.id,'txn_'));
 }
 const balanceTransactions:BalanceEntry[]=[];
 for(const id of balanceIds)balanceTransactions.push(balanceEntry(await read(`/v1/balance_transactions/${encodeURIComponent(id)}`),id));
 const after=chargeSnapshot(await read(path),chargeId,expected);
 if(JSON.stringify(before)!==JSON.stringify(after))throw Error('Stripe charge changed during the snapshot; retry');
 const active=adjustments.filter(a=>a.kind==='refund'&&!['failed','canceled'].includes(a.status)).reduce((s,a)=>s+a.amount,0);
 if(refunded>after.reportedRefundedAmount||after.reportedRefundedAmount>active)throw Error('Refund list and charge totals disagree; retry');
 return {...after,adjustments,balanceTransactions};
}

// ── Synchronizacja księgi (dzierżawa w bazie, zapis atomowy w save_store_financial_state) ──
type EventClaim={id:string;token:string;trigger?:{kind:'refund'|'dispute';id:string};chargeId:string};
export async function reconcilePayment(paymentId:string,read:StripeRead,event?:EventClaim){
 const claim=(await baza().query('SELECT claim_store_financial_sync($1,$2) AS claim',[paymentId,Boolean(event)])).rows[0]?.claim;
 if(!claim)throw Error('Financial sync already running; retry');
 const {token,payment}=claim as {token:string;payment:{id:string;store_order_id:string;provider_payment_intent_id:string;amount:number;currency:string}};
 try{
  const intent=await read('/v1/payment_intents/'+encodeURIComponent(payment.provider_payment_intent_id)) as JsonObject;
  if(intent.id!==payment.provider_payment_intent_id||intent.status!=='succeeded')throw Error('PaymentIntent is not confirmed');
  const chargeId=stripeObjectId(intent.latest_charge);
  if(!chargeId||(event&&chargeId!==event.chargeId))throw Error('Charge does not match confirmed PaymentIntent');
  const state=await readStripeFinancialState(read,chargeId,{paymentIntentId:payment.provider_payment_intent_id,amount:payment.amount,currency:payment.currency},event?.trigger);
  const saved=(await baza().query('SELECT save_store_financial_state($1,$2,$3::jsonb,$4,$5) AS ok',[paymentId,token,json(state),event?.id??null,event?.token??null])).rows[0]?.ok;
  if(saved!==true)throw Error('Financial snapshot was not saved');
  return {ok:true as const,paymentId,storeOrderId:payment.store_order_id};
 }catch(e){
  try{await baza().query('SELECT fail_store_financial_sync($1,$2,$3)',[paymentId,token,e instanceof Error?e.message:String(e)]);}
  catch(failed){throw Error(`Financial sync failed and retry could not be saved: ${failed instanceof Error?failed.message:String(failed)}`);}
  throw e;
 }
}
export const financialEventTypes=new Set(['charge.refunded','refund.created','refund.updated','refund.failed','charge.refund.updated','charge.dispute.created','charge.dispute.updated','charge.dispute.closed','charge.dispute.funds_withdrawn','charge.dispute.funds_reinstated']);
export async function reconcileFinancialEvent(event:{id:string;type:string;data:{object:Record<string,unknown>}},token:string,read:StripeRead){
 const kind=event.type.startsWith('charge.dispute.')?'dispute':event.type==='charge.refunded'?null:'refund';
 const id=stripeObjectId(event.data.object.id);if(!id)throw Error('Financial event has no object id');
 const signedIntent=stripeObjectId(event.data.object.payment_intent);
 if(signedIntent)await baza().query('SELECT note_store_financial_event($1,$2::jsonb)',[signedIntent,json(kind?{kind,id}:null)]);
 const item=kind?await read(`/v1/${kind==='refund'?'refunds':'disputes'}/${encodeURIComponent(id)}`) as JsonObject:null;
 if(item&&item.id!==id)throw Error('Wrong Stripe financial object');
 const chargeId=kind?stripeObjectId(item?.charge):id;if(!chargeId)throw Error('Financial event has no charge');
 const charge=await read('/v1/charges/'+encodeURIComponent(chargeId)) as JsonObject;
 if(charge.id!==chargeId)throw Error('Wrong Stripe charge');
 const pi=stripeObjectId(charge.payment_intent);
 const found=pi?(await baza().query("SELECT id FROM store_payments WHERE provider='stripe' AND provider_payment_intent_id=$1",[pi])).rows[0]:null;
 if(!found){
  const intent=pi?await read('/v1/payment_intents/'+encodeURIComponent(pi)) as JsonObject:null;
  const own=[charge.metadata,intent?.metadata].some(m=>m&&typeof m==='object'&&('store_order_id' in m||'store_id' in m||(m as JsonObject).checkout_source==='store-checkout'));
  if(own)throw Error('Own Stripe payment not recorded yet; retry financial event');
  return null;
 }
 return reconcilePayment(String(found.id),read,{id:event.id,token,chargeId,trigger:kind?{kind,id}:undefined});
}
// Tryb płatności z jej zdarzenia, a dla starych wierszy bez dowodu — z trybu sklepu (nie zawsze live).
export async function paymentMode(paymentId:string):Promise<Mode>{
 const row=(await baza().query('SELECT p.livemode,s.payment_mode FROM store_payments p JOIN store_orders o ON o.id=p.store_order_id JOIN stores s ON s.id=o.store_id WHERE p.id=$1',[paymentId])).rows[0];
 if(!row)throw new CommerceError('Nieznana płatność',404);
 return row.livemode===null?(row.payment_mode==='test'?'test':'live'):modeOf(row.livemode);
}
export async function reconcileDuePayments(limit=5,readFor:(mode:Mode)=>StripeRead=stripeReader){
 const due=(await baza().query('SELECT store_financial_payments_due($1) AS due',[limit])).rows[0]?.due;
 if(!Array.isArray(due))throw Error('Invalid financial queue response');
 const results:any[]=[];
 for(const row of due){
  try{results.push(await reconcilePayment(String(row.payment_id),readFor(await paymentMode(String(row.payment_id)))));}
  catch(e){results.push({ok:false,paymentId:row.payment_id,error:e instanceof Error?e.message:String(e)});}
 }
 return results;
}

// ── Raport finansów panelu (bez zmian zapytania; płatności testowe nie są przychodem) ──
export async function financeReport(from:string|null,to:string|null,before:{date:string;id:string}|null=null){
 const {rows}=await baza().query(`WITH selected AS (
  SELECT p.id,p.store_order_id,p.amount,lower(p.currency) AS currency,o.paid_at,o.status AS order_status,
   o.product_cost_amount,o.shipping_cost_amount,o.financial_hold,s.checked_at,s.last_error,
   (s.checked_at IS NOT NULL AND s.last_error IS NULL AND s.lease_token IS NULL AND s.pending_triggers='[]'::jsonb) AS reconciled,
   coalesce(s.lease_token IS NOT NULL OR s.pending_triggers<>'[]'::jsonb OR s.last_error='Oczekuje na uzgodnienie zdarzenia Stripe',false) AS sync_pending,o.product_id,coalesce(pr.name,'Produkt niedostępny') AS product_name,
   coalesce(o.shipping_address->>'countryIsoCode',o.shipping_address->>'country','Nieznany') AS market
  FROM store_payments p JOIN store_orders o ON o.id=p.store_order_id
  LEFT JOIN store_financial_state s ON s.payment_id=p.id LEFT JOIN commerce_products pr ON pr.id=o.product_id
  WHERE p.provider='stripe' AND p.livemode IS NOT FALSE AND p.status IN ('paid','refunded','partially_refunded','disputed','chargeback') AND o.paid_at IS NOT NULL
   AND ($1::date IS NULL OR o.paid_at >= ($1::date::timestamp AT TIME ZONE 'Europe/Warsaw'))
   AND ($2::date IS NULL OR o.paid_at < (($2::date+1)::timestamp AT TIME ZONE 'Europe/Warsaw'))
 ), adjustments AS (
  SELECT a.payment_id,
   coalesce(sum(a.amount) FILTER(WHERE a.kind='refund' AND a.status='succeeded'),0) AS refunded,
   coalesce(sum(a.amount) FILTER(WHERE a.kind='refund' AND a.status IN ('pending','requires_action')),0) AS pending_refund,
   coalesce(sum(a.amount) FILTER(WHERE a.kind='dispute' AND a.status IN ('needs_response','under_review','warning_needs_response','warning_under_review')),0) AS open_dispute,
   coalesce(sum(a.amount) FILTER(WHERE a.kind='dispute' AND a.status='lost'),0) AS lost_dispute
  FROM store_financial_adjustments a JOIN selected p ON p.id=a.payment_id GROUP BY a.payment_id
 ), summary AS (
  SELECT p.currency,sum(p.amount) AS gross,count(*) AS paid_count,
   count(*) FILTER(WHERE p.reconciled) AS checked_count,
   count(*) FILTER(WHERE p.financial_hold) AS held_count,
   count(*) FILTER(WHERE p.order_status='fulfillment_cancelled') AS cancelled_count,
   coalesce(sum(a.refunded),0) AS refunded,coalesce(sum(a.pending_refund),0) AS pending_refund,
   coalesce(sum(a.open_dispute),0) AS open_dispute,coalesce(sum(a.lost_dispute),0) AS lost_dispute,
   count(*) FILTER(WHERE p.product_cost_amount IS NULL OR p.shipping_cost_amount IS NULL OR p.order_status<>'fulfilled') AS uncertain_cost_count,
   sum(p.product_cost_amount+p.shipping_cost_amount) FILTER(WHERE p.product_cost_amount IS NOT NULL AND p.shipping_cost_amount IS NOT NULL AND p.order_status='fulfilled') AS estimated_cost
  FROM selected p LEFT JOIN adjustments a ON a.payment_id=p.id GROUP BY p.currency
 ), settlement AS (
  SELECT b.currency,sum(b.amount) AS amount,sum(b.fee) AS fee,sum(b.net) AS net,
   sum(b.net) FILTER(WHERE b.status='pending') AS pending,count(*) AS entry_count
  FROM store_stripe_balance_entries b JOIN selected p ON p.id=b.payment_id GROUP BY b.currency
 ), recent AS (
  SELECT p.*,coalesce(a.refunded,0) AS refunded,coalesce(a.pending_refund,0) AS pending_refund,
   coalesce(a.open_dispute,0) AS open_dispute,coalesce(a.lost_dispute,0) AS lost_dispute
  FROM selected p LEFT JOIN adjustments a ON a.payment_id=p.id
  WHERE ($3::timestamptz IS NULL OR (p.paid_at,p.id)<($3::timestamptz,$4::uuid))
  ORDER BY p.paid_at DESC,p.id DESC LIMIT 50
 ), monthly AS (
  SELECT p.currency,to_char(p.paid_at AT TIME ZONE 'Europe/Warsaw','YYYY-MM') AS month,
   sum(p.amount) AS gross,coalesce(sum(a.refunded),0) AS refunded,bool_and(p.reconciled) AS complete
  FROM selected p LEFT JOIN adjustments a ON a.payment_id=p.id GROUP BY p.currency,month
 ), products_total AS (
  SELECT currency,product_id,product_name,sum(amount) AS gross,count(*) AS count FROM selected GROUP BY currency,product_id,product_name
 ), markets_total AS (
  SELECT currency,market,sum(amount) AS gross,count(*) AS count FROM selected GROUP BY currency,market
 ) SELECT jsonb_build_object('sales',coalesce((SELECT jsonb_agg(summary ORDER BY currency) FROM summary),'[]'::jsonb),
  'settlement',coalesce((SELECT jsonb_agg(settlement ORDER BY currency) FROM settlement),'[]'::jsonb),
  'payments',coalesce((SELECT jsonb_agg(recent ORDER BY paid_at DESC,id DESC) FROM recent),'[]'::jsonb),
  'totalPayments',(SELECT count(*) FROM selected),'hasMore',(SELECT count(*)>50 FROM selected WHERE ($3::timestamptz IS NULL OR (paid_at,id)<($3::timestamptz,$4::uuid))),
  'unvalidated',(SELECT count(*) FROM store_orders o JOIN stores st ON st.id=o.store_id WHERE o.paid_at IS NOT NULL AND st.payment_mode='live' AND NOT EXISTS(SELECT 1 FROM store_payments p WHERE p.store_order_id=o.id AND p.provider='stripe' AND p.status IN ('paid','refunded','partially_refunded','disputed','chargeback'))
   AND ($1::date IS NULL OR o.paid_at >= ($1::date::timestamp AT TIME ZONE 'Europe/Warsaw')) AND ($2::date IS NULL OR o.paid_at < (($2::date+1)::timestamp AT TIME ZONE 'Europe/Warsaw'))),
  'monthly',coalesce((SELECT jsonb_agg(monthly ORDER BY month) FROM monthly),'[]'::jsonb),
  'products',coalesce((SELECT jsonb_agg(products_total ORDER BY gross DESC) FROM (SELECT * FROM (SELECT products_total.*,row_number() OVER(PARTITION BY currency ORDER BY gross DESC,product_id) AS rank FROM products_total) ranked WHERE rank<=6) products_total),'[]'::jsonb),
  'markets',coalesce((SELECT jsonb_agg(markets_total ORDER BY gross DESC) FROM (SELECT * FROM (SELECT markets_total.*,row_number() OVER(PARTITION BY currency ORDER BY gross DESC,market) AS rank FROM markets_total) ranked WHERE rank<=8) markets_total),'[]'::jsonb),'asOf',now()) AS report`,
 [from,to,before?.date??null,before?.id??null]);
 return rows[0].report;
}
export function reportDate(value:string|null){
 if(!value)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new CommerceError('Nieprawidłowa data',400);
 return value;
}

// ── Analiza kampanii: sprzedaż sklepów konta Meta w strefie i walucie konta ──
export type CampaignSales={campaignId:string|null;currency:string;count:number;checked:number;gross:number;refunded:number;pendingRefund:number;disputed:number};
export type CampaignFinance={storeCount:number;unvalidated:number;sales:CampaignSales[];asOf:string};
export async function campaignFinance(accountId:string,from:string,exclusiveTo:string,timezone:string):Promise<CampaignFinance>{
 const {rows}=await baza().query(`WITH scoped_stores AS (
  SELECT id FROM stores WHERE meta_konto_id=$1::uuid
 ), selected AS (
  SELECT p.id,p.amount,lower(p.currency) AS currency,(s.checked_at IS NOT NULL AND s.last_error IS NULL AND s.lease_token IS NULL AND s.pending_triggers='[]'::jsonb) AS reconciled,
   CASE WHEN trim(o.metadata->>'utm_campaign') ~ '^[0-9]{6,}$' THEN trim(o.metadata->>'utm_campaign')
    WHEN trim(o.metadata->>'kampania') ~ '^[0-9]{6,}$' THEN trim(o.metadata->>'kampania')
    WHEN trim(o.metadata->>'meta_campaign_id') ~ '^[0-9]{6,}$' THEN trim(o.metadata->>'meta_campaign_id') ELSE NULL END AS campaign_id
  FROM store_payments p JOIN store_orders o ON o.id=p.store_order_id JOIN scoped_stores st ON st.id=o.store_id
  LEFT JOIN store_financial_state s ON s.payment_id=p.id
  WHERE p.provider='stripe' AND p.livemode IS NOT FALSE AND p.status IN ('paid','refunded','partially_refunded','disputed','chargeback')
   AND o.paid_at >= ($2::date::timestamp AT TIME ZONE $4) AND o.paid_at < ($3::date::timestamp AT TIME ZONE $4)
 ), corrections AS (
  SELECT a.payment_id,
   coalesce(sum(amount) FILTER(WHERE kind='refund' AND status='succeeded'),0) AS refunded,
   coalesce(sum(amount) FILTER(WHERE kind='refund' AND status IN ('pending','requires_action')),0) AS pending_refund,
   coalesce(sum(amount) FILTER(WHERE kind='dispute' AND status IN ('needs_response','under_review','lost','warning_needs_response','warning_under_review')),0) AS disputed
  FROM store_financial_adjustments a WHERE payment_id IN (SELECT id FROM selected) GROUP BY payment_id
 ), grouped AS (
  SELECT p.campaign_id AS "campaignId",p.currency,count(*) AS count,
   count(*) FILTER(WHERE p.reconciled) AS checked,
   sum(p.amount) AS gross,coalesce(sum(c.refunded),0) AS refunded,
   coalesce(sum(c.pending_refund),0) AS "pendingRefund",coalesce(sum(c.disputed),0) AS disputed
  FROM selected p LEFT JOIN corrections c ON c.payment_id=p.id GROUP BY p.campaign_id,p.currency
 ) SELECT jsonb_build_object('storeCount',(SELECT count(*) FROM scoped_stores),
  'unvalidated',(SELECT count(*) FROM store_orders o JOIN scoped_stores st ON st.id=o.store_id
   WHERE o.paid_at >= ($2::date::timestamp AT TIME ZONE $4) AND o.paid_at < ($3::date::timestamp AT TIME ZONE $4)
   AND NOT EXISTS(SELECT 1 FROM store_payments p WHERE p.store_order_id=o.id AND p.provider='stripe' AND p.status IN ('paid','refunded','partially_refunded','disputed','chargeback'))),
  'sales',coalesce((SELECT jsonb_agg(grouped ORDER BY "campaignId",currency) FROM grouped),'[]'::jsonb),'asOf',now()) AS report`,
 [accountId,from,exclusiveTo,timezone]);
 return rows[0].report;
}
export type Period='today'|'yesterday'|'last_7d'|'last_30d';
export const PERIODS:Period[]=['today','yesterday','last_7d','last_30d'];
// „7 dni” i „30 dni” razem z dziś (last_7d z Meta
// kończy się wczoraj, więc kampanie uruchomione dziś nie miały wyników). Wyniki Meta czytamy jawnym zakresem dat w strefie konta (insightsRange),
// nie presetem Meta, więc tabela, suma i sprzedaż Stripe liczą ten sam okres. „Wczoraj” — sam wczorajszy dzień.
export function periodRange(preset:Period,timezone:string,now=new Date()){
 if(!timezone)throw Error('Konto Meta nie ma strefy czasowej.');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const shift=(days:number)=>{const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
 const back={today:0,yesterday:1,last_7d:6,last_30d:29}[preset];if(back===undefined)throw Error('Nieprawidłowy okres.');
 return preset==='yesterday'?{from:shift(-1),to:shift(-1),exclusiveTo:today}:{from:shift(-back),to:today,exclusiveTo:shift(1)};
}
/** Parametry odczytu wyników Meta (BFF campaign-insights) dla okresu z periodRange: dzienne wiersze od `from` do `to` włącznie. */
export const insightsRange=(period:{from:string;to:string})=>`from=${period.from}&to=${period.to}`;
type Insight={dateStart?:string|null;dateStop?:string|null;campaignId?:string|null;campaignName?:string|null;spend?:string|number|null;impressions?:string|number|null;clicks?:string|number|null;purchases?:string|number|null;purchaseValue?:string|number|null};
type Totals={spend:number|null;impressions:number|null;clicks:number|null;purchases:number|null;purchaseValue:number|null};
const FIELDS=['spend','impressions','clicks','purchases','purchaseValue'] as const;
function metaAmount(raw:unknown,field:string){
 if(raw==null||raw==='')return null;
 if((typeof raw!=='number'&&typeof raw!=='string')||(typeof raw==='string'&&!/^\d+(\.\d+)?$/.test(raw.trim())))throw Error(`Meta zwróciła nieprawidłową wartość: ${field}.`);
 const n=Number(raw);if(!Number.isFinite(n)||n<0||n>Number.MAX_SAFE_INTEGER/100)throw Error(`Meta zwróciła nieprawidłową wartość: ${field}.`);return n;
}
const isDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
// Sumujemy wyłącznie dzienne wiersze kampanii z Meta; brak jednej wartości daje brak sumy, nie zero.
export function summarizeInsights(input:Insight[]){
 if(!Array.isArray(input))throw Error('Meta nie zwróciła listy wyników.');
 const unique=new Set<string>(),totals:Totals={spend:0,impressions:0,clicks:0,purchases:0,purchaseValue:0};
 for(const row of input){
  if(!row||!row.campaignId||!isDay(row.dateStart)||row.dateStop!==row.dateStart)throw Error('Dane Meta nie zawierają jednoznacznych dziennych wyników kampanii.');
  const key=`${row.campaignId}:${row.dateStart}`;if(unique.has(key))throw Error('Meta zwróciła powtórzone wyniki kampanii. Odśwież dane.');unique.add(key);
  for(const f of FIELDS){const v=metaAmount((row as any)[f],f);totals[f]=totals[f]==null||v==null?null:totals[f]!+v;}
 }
 return input.length?totals:null;
}
const ratio=(a:number|null,b:number|null)=>a!=null&&b!=null&&b>0?a/b:null;
export function financialMajor(amount:number,currency:string){
 if(!Number.isSafeInteger(amount)||!/^[a-z]{3}$/i.test(currency))throw Error('Nieprawidłowa kwota lub waluta');
 const code=currency.toUpperCase(),digits=['ISK','UGX'].includes(code)?2:(new Intl.NumberFormat('pl-PL',{style:'currency',currency:code}).resolvedOptions().maximumFractionDigits??2);
 return amount/10**digits;
}
export function campaignAnalysis(insights:Insight[],finance:CampaignFinance,currency:string,period:ReturnType<typeof periodRange>){
 const totals=summarizeInsights(insights),groups=new Map<string,Insight[]>();
 for(const row of insights){
  if(row.dateStart!<period.from||row.dateStart!>period.to)throw Error('Wyniki Meta są spoza wybranego okresu. Ponów odczyt.');
  groups.set(row.campaignId!,[...(groups.get(row.campaignId!)??[]),row]);
 }
 const rows=[...groups].map(([id,values])=>{
  const meta=summarizeInsights(values)!,sales=finance.sales.filter(s=>s.campaignId===id);
  const complete=finance.storeCount>0&&sales.every(s=>s.checked===s.count);
  const comparable=complete&&sales.every(s=>s.currency.toUpperCase()===currency.toUpperCase()&&s.pendingRefund===0&&s.disputed===0);
  const payments=finance.storeCount>0?sales.reduce((n,s)=>n+s.count,0):null;
  const net=comparable?sales.reduce((n,s)=>n+financialMajor(s.gross-s.refunded,s.currency),0):null;
  return {id,name:values[0].campaignName||id,...meta,sales,payments,complete,ctr:ratio(meta.clicks,meta.impressions),cpc:ratio(meta.spend,meta.clicks),cpa:ratio(meta.spend,payments),roas:ratio(net,meta.spend)};
 }).sort((a,b)=>(b.spend??-1)-(a.spend??-1)||a.id.localeCompare(b.id));
 return {totals,rows,unmatched:finance.sales.filter(s=>!s.campaignId||!groups.has(s.campaignId))};
}
/**
 * Raport kampanii konta: wyniki Meta z bazy (meta-insights.ts — odświeża je worker, ekran nie pyta Meta) i sprzedaż Stripe z bazy.
 * Konto (waluta, strefa) z kopii exchange'u, bez Meta. meta.asOf — kiedy odczytano ostatni dzień okresu; meta.error — trwający błąd odświeżania.
 */
export async function campaignReport(accountId:string,preset:Period){
 const account=await metaBff(`/bff/meta/accounts/${accountId}`);
 if(account?.id!==accountId||!account.timezone||!account.currency||!/^[a-z]{3}$/i.test(account.currency))throw Error('Konto Meta nie ma poprawnej waluty lub strefy czasowej.');
 const period=periodRange(preset,account.timezone,new Date());
 const [stored,finance]=await Promise.all([storedInsights(accountId,'campaign',period.from,period.to),campaignFinance(accountId,period.from,period.exclusiveTo,account.timezone)]);
 if(!stored.complete)throw Error(notStoredYet(stored));
 return {...finance,...campaignAnalysis(stored.rows,finance,account.currency,period),period,account:{id:account.id,name:account.name??account.id,currency:account.currency,timezone:account.timezone},
  meta:{asOf:stored.asOf,error:stored.error,errorSince:stored.errorSince}};
}
