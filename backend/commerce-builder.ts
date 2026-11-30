import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {baza} from './db';
import {CommerceError,StripeError,env,ensureStripePrice,ensureStripeProduct,json,safeError,stripeApi,type Mode,type PlanStripe} from './commerce-stripe';
import {aliexpressBff,createCheckout,offerView,priceDisplay,priceRows,productSourcing,validateAliExpressCheckoutSource,type AliExpressSourcing,type PriceRow} from './commerce-checkout';
import {mapAliExpressProduct} from './commerce-fulfillment';
import {resendReceiptReader,verifyReceipt} from './commerce-emails';
import {orderWebhooks} from './commerce-webhook';
import {CURRENCY_RULES} from '../shared/markets';
// Sprzedaż sklepów z kreatora w tym procesie (COMMERCE_BACKEND=local): akcje prepare, offer, offer_view, fulfillment,
// status, checkout, publish, readiness, identity. Względem poprzedniej wersji backendu: oferta zmienna z historią cen,
// promocja z prawdziwej historii (Omnibus) i obiekty Stripe wyszukiwane przed utworzeniem.
// Rynki zagraniczne: każda waluta z polityką ceny profili rynków (CZK, SEK, CHF…), wykładnik 2 w Stripe.
const CURRENCIES=[...new Set(['pln','usd','eur','gbp','cad','aud',...Object.keys(CURRENCY_RULES).map(c=>c.toLowerCase())])] as [string,...string[]];
const MarketOffer=z.object({id:z.string().min(5).max(10),country:z.string().regex(/^[A-Z]{2}$/),currency:z.string().regex(/^[A-Z]{3}$/),content_locale:z.string().min(2).max(10),language:z.string().regex(/^[a-z]{2}$/),stripe_locale:z.string().min(2).max(10),profile_version:z.number().int().positive()}).strict();
const Delivery=z.object({country:z.string().regex(/^[A-Z]{2}$/),ship_from:z.string().regex(/^[A-Z]{2}$/).optional(),service:z.string().max(200),min_days:z.number().int().nullable(),max_days:z.number().int().nullable(),estimated:z.string().max(100).nullable(),checked_at:z.string().max(40)}).strict();
const offerSchema=z.object({name:z.string().min(1).max(200),unit_amount:z.number().int().positive().max(100000000),regular_amount:z.number().int().positive().max(100000000).optional(),
 currency:z.enum(CURRENCIES),cogs_amount:z.number().int().positive(),shipping_amount:z.number().int().nonnegative().max(10000000),
 shipping_countries:z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),merchant:z.record(z.unknown()),market:MarketOffer.optional(),delivery:Delivery.nullable().optional(),
 // Ręczna obniżka operatorki: przekreślona cena z historii (najniższa z 30 dni), bez automatu promoTick.
 manual_promo:z.boolean().optional(),
 // Nazwa produktu ze sklepu rynku bez marki (store-product-name.ts): maile „nazwa — kolor”; name to linia kasy „marka — nazwa”.
 product_name:z.string().trim().min(1).max(200).optional()}).strict()
 .refine(o=>o.regular_amount===undefined||o.regular_amount>o.unit_amount,{message:'regular_amount musi być wyższa od unit_amount',path:['regular_amount']});
type Offer=z.infer<typeof offerSchema>;
const input=z.object({action:z.enum(['prepare','offer','offer_view','fulfillment','status','checkout','publish','readiness']),build_id:z.string().uuid(),source:z.enum(['ai','main']).optional(),source_product_id:z.string().uuid().optional(),
 snapshot:z.record(z.any()).optional(),offer:offerSchema.optional(),candidate_url:z.string().url().optional(),live_url:z.string().url().optional(),image_url:z.string().url().optional(),image_urls:z.record(z.string().max(40),z.string().max(2000)).optional(),accepted_hash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 quantity:z.number().int().min(1).max(20).optional(),checkout_key:z.string().max(100).optional(),mode:z.enum(['live','test']).optional(),
 metadata:z.record(z.string().max(500)).refine(m=>Object.keys(m).length<=20,{message:'Za dużo metadanych'}).optional(),
 mapping:z.object({aliExpressProductId:z.string().regex(/^[0-9]+$/),aliExpressSkuId:z.string().min(1)}).optional(),
 // Kolory sklepu: pozostałe SKU tej samej oferty jako źródła BFF i kolor wybrany przez klienta w checkoucie.
 colours:z.array(z.string().regex(/^\d{1,30}$/)).max(12).optional(),
 variant:z.object({sku_id:z.string().regex(/^\d{1,30}$/),name:z.string().trim().min(1).max(40),label:z.string().trim().min(1).max(30)}).strict().optional(),
 // Wspólny koszyk sklepu: pozycje po kolorach; limity i łączenie kolorów sprawdza createCheckout.
 items:z.array(z.object({quantity:z.number().int().min(1).max(20),variant:z.object({sku_id:z.string().regex(/^\d{1,30}$/),name:z.string().trim().min(1).max(40),label:z.string().trim().min(1).max(30)}).strict().optional()}).strict()).min(1).max(20).optional(),
 brand:z.object({name:z.string().min(1).max(200),logo_url:z.string().url().optional(),palette:z.record(z.unknown()).optional()}).optional(),market:MarketOffer.optional()}).strict();
const identityInput=z.object({action:z.literal('identity'),build_id:z.string().uuid(),domain:z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/),contact_email:z.string().email()}).strict();
// Nazwa produktu dla klienta: linia kasy i nazwa do maili ze sklepu rynku, bez zmiany ceny i historii cen.
const nameInput=z.object({action:z.literal('name'),build_id:z.string().uuid(),name:z.string().trim().min(1).max(200),product_name:z.string().trim().min(1).max(200)}).strict();
const readiness=()=>({stripe_live:!!env('STRIPE_SECRET_KEY'),stripe_test:!!env('STRIPE_TEST_SECRET_KEY'),test_webhook:!!env('STRIPE_TEST_WEBHOOK_SECRET'),resend:!!env('RESEND_API_KEY'),test_email:!!env('STORE_BUILDER_TEST_EMAIL')});
async function tx<T>(work:(c:PoolClient)=>Promise<T>){const c=await baza().connect();try{await c.query('BEGIN');const v=await work(c);await c.query('COMMIT');return v;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
const lockBuild=(c:PoolClient,id:string)=>c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['commerce-offer:'+id]);

// ── Ceny: faza startowa po cenie regularnej, potem promocja ──
// Jedyne miejsce z regułą „po ilu dniach rusza promocja”: STORE_PROMO_AFTER_DAYS (domyślnie 7), liczone od startu sprzedaży
// po bieżącej cenie regularnej.
export function promoSwitchAt(sellingSince:Date){
 const raw=Number(env('STORE_PROMO_AFTER_DAYS')??7),days=Number.isFinite(raw)&&raw>=0?raw:7;
 return new Date(sellingSince.getTime()+days*86_400_000);
}
/** Najwcześniejsza chwila, w której obniżka do `unit` będzie prawdziwa: 30 dni po ostatniej sprzedaży po tej cenie albo niższej
 *  (najniższa z 30 dni przed obniżką musi być wyższa — priceDisplay). null — sklep nigdy nie sprzedawał tak tanio. Sklep, który już
 *  sprzedawał po cenie docelowej i dostał fazę startową, przekreśla dopiero po tym czasie, nie po 7 dniach. */
export function cheapUntil(rows:PriceRow[],unit:number,currency:string,now:Date){
 let end:number|null=null;
 rows.forEach((r,i)=>{if(r.currency!==currency||r.unit_amount>unit)return;const e=i+1<rows.length?new Date(rows[i+1].valid_from).getTime():now.getTime();end=Math.max(end??e,e);});
 return end===null?null:new Date(end+30*86_400_000+60_000);
}
// Przekreślona cena dla obniżki do `unit` od chwili `at`, policzona z historii; null = to nie byłaby prawdziwa obniżka.
export function promoRegular(rows:PriceRow[],unit:number,currency:string,at:Date){
 const shown=priceDisplay([...rows,{id:0,unit_amount:unit,regular_amount:1,currency,valid_from:at,source:'candidate',stripe_price_id:null}]);
 return shown?.regular_price??null;
}
// Cena, którą sklep ma sprzedawać przy danej ofercie: w promocji cena sprzedaży (o ile obniżka jest prawdziwa),
// poza nią cena regularna — przekreślenia nie ma, dopóki klient nie widział wyższej ceny w sprzedaży.
function target(rows:PriceRow[],offer:Offer,at:Date):{unit:number;regular:number|null}{
 const strike=()=>promoRegular(rows,offer.unit_amount,offer.currency,at),last=rows.at(-1);
 // „Obniż cenę do…” z planu: obniżka od razu; bez prawdziwej wyższej ceny wcześniej (i z ceną na start) — najpierw faza startowa.
 if(offer.manual_promo){const regular=strike();if(regular||!offer.regular_amount)return {unit:offer.unit_amount,regular};}
 if(!offer.regular_amount)return {unit:offer.unit_amount,regular:null};
 if(last?.regular_amount!=null){const regular=strike();if(regular)return {unit:offer.unit_amount,regular};}
 // Sklep sprzedaje już po cenie docelowej bez przekreślenia (sprzed zasady ceny na start): przekreślenie od razu,
 // gdy obniżka do niej była prawdziwa (np. 486,99 → 364,99 zł); inaczej faza startowa, a przekreślenie, gdy najniższa
 // z 30 dni będzie wyższa (cheapUntil).
 if(last&&last.regular_amount==null&&last.unit_amount===offer.unit_amount&&last.currency===offer.currency){const regular=strike();if(regular)return {unit:offer.unit_amount,regular};}
 return {unit:offer.regular_amount,regular:null};
}
// Zmiana ceny bez Stripe pod blokadą. Wcześniej transakcja z blokadą budowy (lockBuild + FOR UPDATE na
// autonomous_store_builds i zapis do stores) trwała przez wyszukiwanie i tworzenie Product/Price w Stripe — do 30 s na wywołanie,
// kilka wywołań na sklep — i przez cały ten czas trzymała połączenie z puli. Teraz w dwóch krokach:
// 1. plan bez blokady: odczyt budowy i historii cen, Product i Price w Stripe. Oba są wyszukiwane przed utworzeniem i tworzone
//    z kluczem idempotencji zależnym od budowy, trybu, kwoty i waluty, więc równoległe zmiany na tę samą kwotę dostają ten sam Price
//    (a różne kwoty — różne Price'y, jak przy zmianach jedna po drugiej);
// 2. krótki zapis pod blokadą: tylko gdy oferta, przyjęta wersja i ostatni wpis historii każdego sklepu są takie jak przy planie.
//    Inaczej plan od nowa na świeżym stanie (do PLAN_ATTEMPTS razy). Wpis historii dostaje clock_timestamp() pod blokadą, a Price
//    z wpisu ma dokładnie kwotę i walutę wpisu na produkcie tej budowy — historia (Omnibus) zgadza się ze Stripe.
type Want={unit:number;regular:number|null};
type PricePlan={mode:Mode;storeId:string;want:Want;currency:string;lastId:number|null;changed:boolean;priceId:string;productId:string|null};
const PLAN_ATTEMPTS=4;
/** Cena do zapisania (bez blokady): bez zmiany — dotychczasowy Price; nowa — Product i Price w Stripe przygotowane przed zapisem. */
async function planPrice(plan:Plan,build:any,store:{id:string;mode:Mode},want:Want,currency:string,rows?:PriceRow[]):Promise<PricePlan>{
 const last=(rows??await priceRows(store.id,store.mode)).at(-1),base={mode:store.mode,storeId:store.id,want,currency,lastId:last?.id??null};
 if(last&&last.unit_amount===want.unit&&last.regular_amount===want.regular&&last.currency===currency&&last.stripe_price_id)return {...base,changed:false,priceId:last.stripe_price_id,productId:null};
 // Produkt bez zapisanego ID: ensureStripeProduct nadaje znalezionemu nazwę z planu — po odmowie wraca nazwa przyjętej oferty.
 if(!build.offer?.[`${store.mode}_product_id`])plan.nazwy=true;
 const productId=await ensureStripeProduct(store.mode,build.build_id,build.offer?.name??'Produkt',build.offer?.[`${store.mode}_product_id`]);
 const priceId=last&&last.unit_amount===want.unit&&last.currency===currency&&last.stripe_price_id?last.stripe_price_id:await ensureStripePrice(store.mode,build.build_id,productId,want.unit,currency,plan);
 return {...base,changed:true,priceId,productId};
}
/** Zapis planu ceny pod blokadą budowy: wpis historii (gdy cena się zmienia) i identyfikatory Stripe w ofercie. */
async function commitPrice(c:PoolClient,offer:Record<string,any>,plan:PricePlan,source:string){
 if(plan.changed)await c.query('INSERT INTO store_price_history(store_id,mode,unit_amount,regular_amount,currency,source,stripe_price_id,valid_from) VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp())',[plan.storeId,plan.mode,plan.want.unit,plan.want.regular,plan.currency,source,plan.priceId]);
 if(plan.productId)offer[`${plan.mode}_product_id`]=plan.productId;
 offer[`${plan.mode}_price_id`]=plan.priceId;
}
const planState=(b:any)=>JSON.stringify([b?.offer??null,b?.accepted_hash??null,b?.live_url??null]);
const CONFLICT=Symbol('conflict');
/** Plan jednej zmiany oferty: Price'y utworzone w Stripe (PlanStripe) i czy plan zmieniał nazwę produktów w Stripe. */
type Plan=PlanStripe&{nazwy:boolean};
const usedPrice=async(priceId:string)=>Boolean((await baza().query('SELECT 1 FROM store_price_history WHERE stripe_price_id=$1 LIMIT 1',[priceId])).rowCount);
/**
 * Zmiana oferty budowy: plan(build) bez blokady (odczyty, sieć), potem commit pod blokadą budowy, jeśli od planu nic się nie zmieniło
 * (oferta, przyjęta wersja, adres i ostatni wpis historii cen każdego sklepu z planu). plan zwraca null — nic do zrobienia.
 * Po końcu (druga runda): Price'y utworzone przez ten plan, których zapis nie użył — także wszystkie po odmowie
 * (OFFER_CHANGED po PLAN_ATTEMPTS próbach) albo błędzie — są wyłączane w Stripe, a po odmowie albo błędzie nazwa produktów w Stripe
 * wraca do nazwy przyjętej oferty (plan mógł ją już zmienić).
 */
async function underBuild<P extends {prices:PricePlan[]},R>(buildId:string,plan:(build:any,ctx:Plan)=>Promise<P|null>,commit:(c:PoolClient,build:any,p:P)=>Promise<R>):Promise<R|null>{
 const ctx:Plan={id:randomUUID(),utworzone:[],uzyta:usedPrice,nazwy:false};
 try{
  for(let attempt=1;;attempt++){
   const seen=(await baza().query('SELECT * FROM autonomous_store_builds WHERE build_id=$1',[buildId])).rows[0];
   if(!seen)throw new CommerceError('Nieznany sklep',404);
   const p=await plan(seen,ctx);if(!p){await retirePrices(buildId,ctx,new Set());return null;}
   const done=await tx(async c=>{
    await lockBuild(c,buildId);
    const build=(await c.query('SELECT * FROM autonomous_store_builds WHERE build_id=$1 FOR UPDATE',[buildId])).rows[0];
    if(planState(build)!==planState(seen))return CONFLICT;
    for(const pr of p.prices)if(((await priceRows(pr.storeId,pr.mode,c)).at(-1)?.id??null)!==pr.lastId)return CONFLICT;
    return {value:await commit(c,build,p)};
   });
   if(done!==CONFLICT){const kept=new Set(p.prices.map(pr=>pr.priceId));await publishPrices(buildId,ctx,kept);await retirePrices(buildId,ctx,kept);return done.value;}
   if(attempt>=PLAN_ATTEMPTS)throw new CommerceError('Oferta sklepu zmieniła się w trakcie zapisu. Spróbuj ponownie',409,'OFFER_CHANGED');
  }
 }catch(error){
  await retirePrices(buildId,ctx,new Set());
  if(ctx.nazwy)await acceptedNames(buildId).catch(e=>{const s=safeError(e,'STRIPE_NAME_RESTORE_FAILED');console.error(JSON.stringify({event:'commerce.offer.name_restore_failed',buildId,errorCode:s.code,error:s.message}));});
  throw error;
 }
}
/** Price'y planu zapisane w ofercie: bez znacznika planu (metadata plan), więc kolejne zmiany na tę kwotę biorą je z wyszukiwania także
 *  wtedy, gdy historia cen w bazie zniknie. Błąd Stripe tylko w logu — zostaje sprawdzenie historii cen (ensureStripePrice). */
async function publishPrices(buildId:string,ctx:Plan,kept:Set<string>){
 for(const p of ctx.utworzone){
  if(!kept.has(p.id))continue;
  try{await stripeApi(p.mode,`prices/${encodeURIComponent(p.id)}`,{form:{'metadata[plan]':''}});}
  catch(e){const s=safeError(e,'STRIPE_PRICE_PUBLISH_FAILED');console.error(JSON.stringify({event:'commerce.offer.price_publish_failed',buildId,mode:p.mode,priceId:p.id,errorCode:s.code,error:s.message}));}
 }
}
/** Price'y planu bez zapisu (przegrany plan, zmiana planu między próbami): wyłączone w Stripe. Nikt inny ich nie zapisał — plan
 *  innej zmiany bierze cudzy Price tylko wtedy, gdy jest w historii cen (ensureStripePrice). Błąd Stripe zostaje w logu. */
async function retirePrices(buildId:string,ctx:Plan,kept:Set<string>){
 for(const p of ctx.utworzone.splice(0)){
  if(kept.has(p.id))continue;
  try{await stripeApi(p.mode,`prices/${encodeURIComponent(p.id)}`,{form:{active:'false'}});}
  catch(e){const s=safeError(e,'STRIPE_PRICE_RETIRE_FAILED');console.error(JSON.stringify({event:'commerce.offer.price_retire_failed',buildId,mode:p.mode,priceId:p.id,errorCode:s.code,error:s.message}));}
 }
}
/** Nazwa produktów w Stripe = nazwa przyjętej (zapisanej) oferty; ponownie, jeśli w międzyczasie zapisano inną. */
async function acceptedNames(buildId:string){
 const read=async()=>(await baza().query('SELECT offer FROM autonomous_store_builds WHERE build_id=$1',[buildId])).rows[0]?.offer;
 for(let i=0;i<3;i++){
  const offer=await read();if(!offer?.name)return;
  await renameStripeProducts(offer,offer.name);
  const again=await read();
  if(again?.name===offer.name&&again?.test_product_id===offer.test_product_id&&again?.live_product_id===offer.live_product_id)return;
 }
}
/** Nowa nazwa na istniejących produktach Stripe tej oferty (test i live): ten sam produkt, bez nowego — idempotentne ustawienie nazwy.
 *  Produkt usunięty w Stripe (404) nie zatrzymuje oferty: linie koszyka i tak niosą nazwę oferty, a nową cenę dostanie nowy produkt.
 *  plan — zmiana w trakcie planu (po odmowie nazwa wraca do przyjętej oferty). */
async function renameStripeProducts(offer:any,name:string,plan?:Plan){
 if(plan)plan.nazwy=true;
 for(const mode of ['test','live'] as Mode[]){const id=offer?.[`${mode}_product_id`];if(!id)continue;
  try{await stripeApi(mode,`products/${encodeURIComponent(String(id))}`,{form:{name}});}
  catch(e){if(!(e instanceof StripeError&&e.status===404))throw e;console.warn('[commerce-name]',mode,id,'produkt Stripe nie istnieje — nazwa tylko w ofercie');}}
}
async function saveOffer(c:PoolClient,build:any,offer:Record<string,unknown>){
 await c.query('UPDATE autonomous_store_builds SET offer=$2::jsonb,updated_at=now() WHERE build_id=$1',[build.build_id,json(offer)]);
 await c.query('UPDATE stores SET autonomous_offer=$2::jsonb,manual_shipping_amount=$3 WHERE id=ANY($1::uuid[])',[[build.test_store_id,build.live_store_id],json(offer),Number(offer.shipping_amount??0)]);
 build.offer=offer;
}
const published=async(build:any,db?:PoolClient)=>Boolean(build.accepted_hash)||(await priceRows(build.live_store_id,'live',db)).length>0;
async function setOffer(build:any,offer:Offer){
 const fingerprint=createHash('sha256').update(JSON.stringify(offer)).digest('hex');
 return underBuild(build.build_id,async(seen,plan)=>{
  const ids=Object.fromEntries(Object.entries(seen.offer??{}).filter(([k])=>/^(test|live)_(product|price)_id$/.test(k)));
  // Zmieniona nazwa (sklep rynku, store-product-name.ts) idzie na te same produkty Stripe, zanim zapiszemy ofertę.
  if(seen.offer?.name&&seen.offer.name!==offer.name)await renameStripeProducts(ids,offer.name,plan);
  // Oferta jest zmienna: nowa cena to nowy Price i wpis w historii; dawne ID produktów Stripe zostają.
  const pending={...seen,offer:{...offer,fingerprint,...ids}},now=new Date();
  const modes:[Mode,string][]=[['test',seen.test_store_id],...(await published(seen)?[['live',seen.live_store_id] as [Mode,string]]:[])];
  const prices:PricePlan[]=[];
  for(const [mode,storeId] of modes){const rows=await priceRows(storeId,mode);prices.push(await planPrice(plan,pending,{id:storeId,mode},target(rows,offer,now),offer.currency,rows));}
  return {prices,offer:pending.offer};
 },async(c,build,p)=>{
  const next={...p.offer};
  for(const pr of p.prices)await commitPrice(c,next,pr,'offer');
  await saveOffer(c,build,next);
  return build;
 }) as Promise<any>;
}
/**
 * Kiedy sklep live przejdzie z fazy startowej (cena regularna) na promocję z przekreśleniem — ta sama reguła co promoTick
 *. null: promocja już trwa, nie jest planowana
 * (cena ręczna, brak regularnej) albo sklep jeszcze nie sprzedaje.
 */
export async function promoStartAt(liveStoreId:string,now=new Date()):Promise<string|null>{
 const offer=(await baza().query('SELECT offer FROM autonomous_store_builds WHERE live_store_id=$1',[liveStoreId])).rows[0]?.offer;
 if(!offer?.regular_amount||!(offer.regular_amount>offer.unit_amount))return null;
 const rows=await priceRows(liveStoreId,'live'),last=rows.at(-1);
 if(!last||last.regular_amount!=null||last.unit_amount!==offer.regular_amount)return null;
 let start=rows.length-1;while(start>0&&rows[start-1].regular_amount==null)start--;
 const switchAt=promoSwitchAt(new Date(rows[start].valid_from)),cheap=cheapUntil(rows,offer.unit_amount,offer.currency,now);
 const at=cheap&&cheap>switchAt?cheap:switchAt;
 return at>now?at.toISOString():null;
}
// Przełączenie na promocję po fazie startowej (worker sprzedaży). Nigdy z tekstu agenta: przekreślona = najniższa z 30 dni.
export async function promoTick(now=new Date()){
 const builds=(await baza().query("SELECT build_id FROM autonomous_store_builds WHERE (offer->>'regular_amount') IS NOT NULL")).rows;
 const switched:Record<string,unknown>[]=[];
 for(const {build_id} of builds){
  try{
   const done=await underBuild(build_id,async(build,plan)=>{
    const offer=build.offer;
    if(!offer?.regular_amount||!(offer.regular_amount>offer.unit_amount))return null;
    const prices:PricePlan[]=[],out:Record<string,unknown>[]=[];
    for(const [mode,storeId] of [['test',build.test_store_id],['live',build.live_store_id]] as [Mode,string][]){
     const rows=await priceRows(storeId,mode),last=rows.at(-1);
     if(!last||last.regular_amount!=null||last.unit_amount!==offer.regular_amount||last.currency!==offer.currency)continue;
     let start=rows.length-1;while(start>0&&rows[start-1].regular_amount==null)start--;
     if(now<promoSwitchAt(new Date(rows[start].valid_from)))continue;
     const regular=promoRegular(rows,offer.unit_amount,offer.currency,now);if(!regular)continue;
     prices.push(await planPrice(plan,build,{id:storeId,mode},{unit:offer.unit_amount,regular},offer.currency,rows));
     out.push({build_id,mode,store_id:storeId,unit_amount:offer.unit_amount,regular_amount:regular});
    }
    return prices.length?{prices,out}:null;
   },async(c,build,p)=>{
    const next={...build.offer};
    for(const pr of p.prices)await commitPrice(c,next,pr,'promo_start');
    await saveOffer(c,build,next);
    return p.out;
   })??[];
   switched.push(...done);
  }catch(e){console.error('[commerce-promo]',build_id,e instanceof Error?e.message:String(e));}
 }
 return switched;
}

/** Nazwa produktu dla klienta ze sklepu rynku: zapis w ofercie obu sklepów (test i live) i na produktach Stripe, bez nowej ceny,
 *  wpisu historii ani nowego produktu. Ta sama nazwa drugi raz niczego nie wywołuje. */
async function rename(raw:unknown){
 const p=nameInput.parse(raw);
 const r=await underBuild(p.build_id,async(build,plan)=>{
  if(!build.offer)throw new CommerceError('Brak oferty');
  if(build.offer.name===p.name&&build.offer.product_name===p.product_name)return {prices:[],changed:false};
  // Stripe przed zapisem i bez blokady; przy zmianie w międzyczasie plan od nowa, więc nazwa w Stripe i w ofercie zostaje ta sama.
  if(build.offer.name!==p.name)await renameStripeProducts(build.offer,p.name,plan);
  return {prices:[],changed:true};
 },async(c,build,plan)=>{
  if(plan.changed)await saveOffer(c,build,{...build.offer,name:p.name,product_name:p.product_name});
  return {offer:build.offer,changed:plan.changed};
 });
 return r!;
}
async function identity(raw:unknown){
 const p=identityInput.parse(raw);
 if(p.contact_email!==`kontakt@${p.domain}`)throw new CommerceError('Nieprawidłowy adres sklepu');
 const key=env('STORE_RESEND_API_KEY');if(!key)throw new CommerceError('Brak połączenia poczty sklepów');
 const r=await fetch('https://api.resend.com/domains',{headers:{authorization:`Bearer ${key}`},signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw new CommerceError('Nie udało się sprawdzić domeny poczty');
 const domains:any=await r.json();if(!domains.data?.some((d:any)=>d.name===p.domain&&d.status==='verified'))throw new CommerceError('Domena nadawcy nie jest zweryfikowana');
 return tx(async c=>{
  const row=(await c.query('SELECT * FROM autonomous_store_builds WHERE build_id=$1 FOR UPDATE',[p.build_id])).rows[0];if(!row)throw new CommerceError('Nieznany sklep');
  if(row.domain&&row.domain!==p.domain)throw new CommerceError('Domena sklepu jest już przypisana');
  await c.query('UPDATE autonomous_store_builds SET domain=$2,contact_email=$3 WHERE build_id=$1',[p.build_id,p.domain,p.contact_email]);
  await c.query('UPDATE stores SET contact_email=$2,mail_domain_verified=true WHERE id=ANY($1::uuid[])',[[row.test_store_id,row.live_store_id],p.contact_email]);
  return {domain:p.domain,contact_email:p.contact_email,verified:true};
 });
}
/** Marka sklepu z AI = marka produktu z etapu „marka” (snapshot budowy). Maile, numer zamówienia, „Sprzedaż” i kampanie czytają
 *  ją z commerce_brands, więc nie może zależeć od tego, czy agent sam podał ją w configure_fulfillment. Nie nadpisuje marki już przypiętej (agent z logo, sklep z panelu). */
async function ensureBrand(c:PoolClient,stores:{test_store_id:string;live_store_id:string},brand:any){
 const name=String(brand?.name??'').trim().slice(0,200);if(!name)return;
 await c.query('INSERT INTO commerce_brands(id,name,palette) VALUES($1,$2,$3::jsonb) ON CONFLICT(id) DO NOTHING',[stores.live_store_id,name,json(brand.palette??{})]);
 await c.query('UPDATE stores SET my_brand_id=$2 WHERE id=ANY($1::uuid[]) AND my_brand_id IS NULL',[[stores.test_store_id,stores.live_store_id],stores.live_store_id]);
}
async function prepare(p:z.infer<typeof input>){
 if(!p.source||!p.source_product_id||!p.snapshot)throw new CommerceError('Brak źródła produktu');
 return tx(async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[p.build_id]);
  const old=(await c.query('SELECT * FROM autonomous_store_builds WHERE build_id=$1',[p.build_id])).rows[0];
  if(old){if(old.source!==p.source||old.source_product_id!==p.source_product_id)throw new CommerceError('Konflikt identyfikacji produktu');if(p.source==='ai')await ensureBrand(c,old,p.snapshot!.brand);return old;}
  let productId=p.source_product_id!;
  if(p.source==='ai'){
   // Produkt z AI ma jawne mapowanie do katalogu sprzedaży; nie łączymy po nazwie.
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['ai:'+p.source_product_id]);
   const mapped=(await c.query("SELECT product_id FROM autonomous_product_map WHERE source='ai' AND source_product_id=$1",[p.source_product_id])).rows[0];
   if(mapped)productId=mapped.product_id;else{
    productId=randomUUID();const product=p.snapshot!.product??{};
    await c.query('INSERT INTO commerce_products(id,name,thumbnail_url,notes) VALUES($1,$2,$3,$4)',[productId,String(product.name||'Produkt').slice(0,200),product.thumbnail_url||null,JSON.stringify(p.snapshot).slice(0,20000)]);
    await c.query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[p.source_product_id,productId]);
   }
  }else if(!(await c.query('SELECT 1 FROM commerce_products WHERE id=$1',[productId])).rowCount)throw new CommerceError('Nieznany produkt');
  const testId=randomUUID(),liveId=randomUUID(),brand=p.source==='main'?p.snapshot!.selected_brand_id??null:null;
  // Rynek sklepu (stały dla budowy): język maili i locale checkoutu; sklepy PL bez wpisu (NULL = dotychczasowy polski).
  const market=p.market?json(p.market):null;
  for(const [id,mode] of [[testId,'test'],[liveId,'live']])await c.query("INSERT INTO stores(id,product_id,my_brand_id,template_id,status,mode,payment_mode,fulfillment_mode,shipping_cost_source,manual_shipping_amount,brief,autonomous_build_id,market) VALUES($1,$2,$3,NULL,'building','custom',$4,'manual','fixed',0,$5::jsonb,$6,$7::jsonb)",[id,productId,brand,mode,json({autonomous_build_id:p.build_id,source:p.source}),p.build_id,market]);
  if(p.source==='ai')await ensureBrand(c,{test_store_id:testId,live_store_id:liveId},p.snapshot!.brand);
  return (await c.query('INSERT INTO autonomous_store_builds(build_id,source,source_product_id,product_id,test_store_id,live_store_id,market) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *',[p.build_id,p.source,p.source_product_id,productId,testId,liveId,market])).rows[0];
 });
}
/** Źródła sklepu: każdy SKU sklepu (główny i kolory tej samej oferty) ma własne źródło w BFF — dopisujemy brakujące, wyłączamy
 *  kolory zdjęte z listy i zapisujemy SKU → źródło dla checkoutu (FORCE_SOURCE). Także produkt z jednym SKU (Mgłoliść):
 *  przy ALLOW_BACKUP exchange kupuje u źródła PRIMARY, a nowe mapowanie dostaje BACKUP, więc po zmianie oferty zakup szedłby pod
 *  stary SKU zamiast tego ze strony. */
async function mapColours(productId:string,main:{aliExpressProductId:string;aliExpressSkuId:string},colours:string[],sourcing:AliExpressSourcing){
 const offer=main.aliExpressProductId,wanted=[...new Set([main.aliExpressSkuId,...colours])];
 const of=(s:AliExpressSourcing)=>(s.sources??[]).filter(x=>String(x.aliExpressProductId)===offer);
 let changed=false;
 for(const sku of wanted)if(!of(sourcing).some(x=>String(x.aliExpressSkuId)===sku)){await mapAliExpressProduct(productId,{aliExpressProductId:offer,aliExpressSkuId:sku});sourcing=await productSourcing(productId);}
 for(const s of of(sourcing)){
  const on=wanted.includes(String(s.aliExpressSkuId));
  if(s.sourceId!=null&&(s.enabled!==false)!==on&&(on||String(s.aliExpressSkuId)!==main.aliExpressSkuId)){
   const r=await aliexpressBff(`/bff/aliexpress/product-mappings/${encodeURIComponent(String(s.sourceId))}`,{method:'PATCH',body:{enabled:on}});
   if(!r.ok)throw new CommerceError(`Serwer AliExpress: ${r.data?.message??`HTTP ${r.status}`}`);
   changed=true;
  }
 }
 if(changed)sourcing=await productSourcing(productId);
 const rows=wanted.map(sku=>({sku,source:of(sourcing).find(x=>String(x.aliExpressSkuId)===sku&&x.enabled!==false)?.sourceId}));
 if(rows.some(r=>r.source==null))throw new CommerceError('Serwer AliExpress nie zwrócił włączonego źródła dla każdego SKU sklepu');
 await tx(async c=>{
  await c.query('DELETE FROM store_variant_sources WHERE product_id=$1',[productId]);
  for(const r of rows)await c.query('INSERT INTO store_variant_sources(product_id,sku_id,source_id,main) VALUES($1,$2,$3,$4)',[productId,r.sku,Number(r.source),r.sku===main.aliExpressSkuId]);
 });
 return sourcing;
}
export async function builderCommerce(raw:any):Promise<any>{
 try{
  if(raw?.action==='identity')return await identity(raw);
  if(raw?.action==='name')return await rename(raw);
  const p=input.parse(raw);
  if(p.action==='readiness')return readiness();
  if(p.action==='prepare')return await prepare(p);
  let row=(await baza().query('SELECT * FROM autonomous_store_builds WHERE build_id=$1',[p.build_id])).rows[0];if(!row)throw new CommerceError('Nieznany sklep',404);
  if(p.action==='fulfillment'){
   let sourcing=await productSourcing(row.product_id);
   if(p.mapping&&!(sourcing.sources||[]).some(s=>s.aliExpressProductId===p.mapping!.aliExpressProductId&&s.aliExpressSkuId===p.mapping!.aliExpressSkuId)){
    await mapAliExpressProduct(row.product_id,p.mapping);sourcing=await productSourcing(row.product_id);
   }
   const check=validateAliExpressCheckoutSource(sourcing);if(!check.ok)throw new CommerceError(check.reason);
   if(p.mapping)sourcing=await mapColours(row.product_id,p.mapping,p.colours??[],sourcing);
   if(p.brand){
    const brandId=row.live_store_id;
    await baza().query('INSERT INTO commerce_brands(id,name,logo_url,palette) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,logo_url=EXCLUDED.logo_url,palette=EXCLUDED.palette',[brandId,p.brand.name,p.brand.logo_url??null,json(p.brand.palette??{})]);
    await baza().query('UPDATE stores SET my_brand_id=$2 WHERE id=ANY($1::uuid[])',[[row.test_store_id,row.live_store_id],brandId]);
   }
   await baza().query("UPDATE stores SET fulfillment_mode='auto' WHERE id=$1",[row.live_store_id]);
   return {sourcing,fulfillment_mode:'auto'};
  }
  if(p.action==='offer'){
   if(!p.offer)throw new CommerceError('Brak oferty');
   if(row.contact_email&&p.offer.merchant.contact_email!==row.contact_email)throw new CommerceError('Oferta musi używać zweryfikowanego adresu sklepu');
   if(p.offer.unit_amount<p.offer.cogs_amount+p.offer.shipping_amount)throw new CommerceError('Cena jest poniżej potwierdzonego kosztu realizacji');
   row=await setOffer(row,p.offer);
   return {offer:row.offer,test_store_id:row.test_store_id,prices:{test:await offerView(row.test_store_id),live:await published(row)?await offerView(row.live_store_id):null}};
  }
  if(p.action==='offer_view'){
   const mode=p.mode??(await published(row)?'live':'test');
   return offerView(mode==='live'?row.live_store_id:row.test_store_id);
  }
  if(p.action==='status'){
   const sourcing=await productSourcing(row.product_id).catch(()=>null);
   const orders=(await baza().query("SELECT id,status,paid_at,stripe_checkout_session_id,source_preference,source_id,quantity,items,metadata->>'variant_sku_id' AS variant_sku_id,metadata->>'variant_name' AS variant_name FROM store_orders WHERE store_id=$1 ORDER BY created_at DESC LIMIT 10",[row.test_store_id])).rows;
   const key=env('STORE_RESEND_API_KEY')||env('RESEND_API_KEY');
   if(key){
    const deliveries=(await baza().query("SELECT d.store_order_id,d.kind,d.provider_message_id FROM store_order_email_deliveries d JOIN store_orders o ON o.id=d.store_order_id WHERE o.store_id=$1 AND d.provider_message_id IS NOT NULL AND (d.verified_at IS NULL OR d.verified_at<now()-interval '30 seconds')",[row.test_store_id])).rows;
    for(const d of deliveries)await verifyReceipt(baza(),d.store_order_id,d.kind,d.provider_message_id,randomUUID(),resendReceiptReader(key));
   }
   const emails=(await baza().query('SELECT d.store_order_id,d.kind,d.status,d.provider_message_id,d.provider_last_event,d.verified_at FROM store_order_email_deliveries d JOIN store_orders o ON o.id=d.store_order_id WHERE o.store_id=$1',[row.test_store_id])).rows;
   // Odbiór sprzedaży: przy każdym zamówieniu wynik webhooka i SKU przypiętego źródła zakupu (fulfillment_sources),
   // żeby order_webhook i FORCE_SOURCE dało się potwierdzić faktami z bazy, a nie domysłem z paid_at.
   const webhooks=await orderWebhooks(orders.map((o:any)=>o.id));
   const pins=(await baza().query('SELECT sku_id,source_id,main FROM store_variant_sources WHERE product_id=$1 ORDER BY main DESC,sku_id',[row.product_id])).rows;
   // Koszyk: każda pozycja koloru ze swoim źródłem zakupu i SKU przypiętym do tego źródła (odbiór sprawdza FORCE_SOURCE każdej).
   const pinned=(source:unknown)=>pins.find((p:any)=>String(p.source_id)===String(source))?.sku_id??null;
   const withFacts=orders.map((o:any)=>({...o,source_sku_id:o.source_preference==='FORCE_SOURCE'?pinned(o.source_id):null,
    items:Array.isArray(o.items)?o.items.map((i:any)=>({...i,source_preference:'FORCE_SOURCE',source_sku_id:pinned(i.source_id)})):null,webhook:webhooks.get(o.id)}));
   return {...row,orders:withFacts,emails,sourcing,fulfillment_sources:pins,configuration:{...readiness(),test_email:row.contact_email||env('STORE_BUILDER_TEST_EMAIL')||null}};
  }
  if(p.action==='checkout'){
   // Sesja Checkout powstaje w tej bazie tylko wtedy, gdy webhooki też trafiają tutaj (COMMERCE_PUBLIC=on); inaczej płatność
   // przyszłaby do starej apki, która nie zna zamówienia.
   if(env('COMMERCE_PUBLIC')!=='on')throw new CommerceError('Sprzedaż w tej aplikacji nie jest jeszcze włączona (COMMERCE_PUBLIC)',503,'COMMERCE_PUBLIC_OFF');
   const mode=p.mode??'test';if(mode==='live'&&!row.accepted_hash)throw new CommerceError('Sklep nie przeszedł odbioru');
   if(!p.checkout_key||!p.candidate_url)throw new CommerceError('Brak identyfikatora checkoutu');
   if(row.domain&&new URL(p.candidate_url).hostname!==row.domain)throw new CommerceError('Powrót checkoutu musi prowadzić do domeny sklepu');
   // Koszyk sklepu ({items}) i dawny zakup jednego koloru wracają tak samo: na stronę sklepu (?checkout=success|cancel); pozycje
   // koszyka czekają w przeglądarce klienta (store-cart.js).
   const r=await createCheckout({storeId:mode==='test'?row.test_store_id:row.live_store_id,customerEmail:mode==='test'?row.contact_email||env('STORE_BUILDER_TEST_EMAIL'):undefined,
    successUrl:p.candidate_url+'?checkout=success',cancelUrl:p.candidate_url+'?checkout=cancel',idempotencyKey:p.checkout_key,correlation:randomUUID(),metadata:p.metadata,
    ...(p.items?{items:p.items,imageUrl:p.image_url??null,imageUrls:p.image_urls??null}:{quantity:p.quantity??1,variant:p.variant})});
   if(r.status>=400)throw new CommerceError(String(r.body.error??'Checkout niedostępny'),r.status>=500?503:422,String(r.body.code??''));
   return r.body;
  }
  if(p.action==='publish'){
   // Wersja językowa na wspólnej domenie publikuje się pod ścieżką rynku (https://domena/de-de/).
   if(row.domain&&!(p.live_url===`https://${row.domain}/`||/^[a-z]{2}-[a-z]{2}\/$/.test(String(p.live_url).slice(`https://${row.domain}/`.length))&&String(p.live_url).startsWith(`https://${row.domain}/`)))throw new CommerceError('Publikacja wymaga zatwierdzonej domeny');
   if(!p.accepted_hash||!p.live_url||!row.offer)throw new CommerceError('Brak przyjętej wersji i oferty');
   const live=(await baza().query('SELECT fulfillment_mode FROM stores WHERE id=$1',[row.live_store_id])).rows[0];
   if(live?.fulfillment_mode!=='auto')throw new CommerceError('Brak automatycznej realizacji zamówień');
   if(!validateAliExpressCheckoutSource(await productSourcing(row.product_id)).ok)throw new CommerceError('Źródło produktu nie jest gotowe do sprzedaży');
   const offer=offerSchema.safeParse(Object.fromEntries(Object.entries(row.offer).filter(([k])=>k!=='fingerprint'&&!/_(product|price)_id$/.test(k))));
   if(!offer.success)throw new CommerceError('Zapisana oferta jest niekompletna');
   const done=await underBuild(p.build_id,async(build,plan)=>{
    // Nowy sklep live startuje po cenie regularnej, bez przekreślenia; ponowna publikacja nie zeruje fazy promocji.
    const rows=await priceRows(build.live_store_id,'live');
    const want=rows.length?{unit:rows.at(-1)!.unit_amount,regular:rows.at(-1)!.regular_amount}:{unit:offer.data.regular_amount??offer.data.unit_amount,regular:null};
    return {prices:[await planPrice(plan,build,{id:build.live_store_id,mode:'live'},want,rows.at(-1)?.currency??offer.data.currency,rows)]};
   },async(c,build,plan)=>{
    const next={...build.offer};
    await commitPrice(c,next,plan.prices[0],'publish');
    await c.query('UPDATE autonomous_store_builds SET offer=$2::jsonb,accepted_hash=$3,live_url=$4,updated_at=now() WHERE build_id=$1',[p.build_id,json(next),p.accepted_hash,p.live_url]);
    await c.query('UPDATE stores SET autonomous_offer=$1::jsonb WHERE id=$2',[json(next),build.test_store_id]);
    await c.query("UPDATE stores SET autonomous_offer=$2::jsonb,live_url=$3,status='complete',content_url=$3,preview_url=$3 WHERE id=$1",[build.live_store_id,json(next),p.live_url]);
    return next;
   });
   // Zdjęcie produktu w kasie Stripe: produkt Stripe powstaje z samą nazwą; publikacja dokłada og:image strony.
   // Błąd Stripe nie cofa opublikowanego sklepu — zostaje w logu, a kolejna publikacja ustawia zdjęcie ponownie.
   if(p.image_url)for(const mode of ['live','test'] as Mode[]){const id=done?.[`${mode}_product_id`];if(!id)continue;
    try{await stripeApi(mode,`products/${encodeURIComponent(id)}`,{form:{'images[0]':p.image_url}});}catch(e){console.error('[store-publish] image',p.build_id,mode,e instanceof Error?e.message:e);}}
   return {live_url:p.live_url,store_id:row.live_store_id,offer:done};
  }
  throw new CommerceError('Nieznana operacja');
 }catch(e){
  if(e instanceof z.ZodError)throw new CommerceError('Nieprawidłowe dane',422);
  throw e;
 }
}
