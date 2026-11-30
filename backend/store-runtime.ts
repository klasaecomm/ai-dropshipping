import {advanceDesignApproval} from './store-design-approval';
import {syncStoreSuppliers} from './store-supplier-sync';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {mkdir,readFile,rename,writeFile,rm,stat,utimes} from 'node:fs/promises';
import path from 'node:path';
import type {PoolClient} from 'pg';
import {baza,bladBazy} from './db';
import {assetRoot} from './assets';
import {recordStoreFile} from './store-file-manifest';
import {ensureVersionDir} from './store-object-files';
import {validateBundle,acceptReview,safeEvidenceName,AgentOutputRejected,agentOutputError} from './store-bundle';
import {STORE_INSTRUCTION_VERSION,STORE_VISUAL_INSTRUCTION_VERSION,STORE_REVIEW_ENVIRONMENT,currentMachineRequest,currentMachineText} from './store-instructions';
import {STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION} from './store-sale-instructions';
import {VISUAL_CONTINUITY,VISUAL_CONTINUITY_REVIEW,STORE_VISUAL_BUILD_INSTRUCTION,STORE_VISUAL_REVIEW_INSTRUCTION} from './store-visual-instructions';
import {launchState} from './store-launch';
import {storePricing,pricingSource,sameSource,offerView,zl,PricingUnavailable,PricingBlocked,PRICE_FORMULA,computePricing,nbpRates,sameMainPrice,withMainPrice,manualOffer,type MainPrice,type StorePricing} from './store-pricing';
import {importFeeFactor,importFeeFor,productShipFrom} from './import-fees';
import {floorPrice,raiseToFloor,MIN_MARGIN_SHARE} from '../shared/price-floor';
import {catalogDelivery,marketQuote} from './market-shipping';
import {DELIVERY_RULE,deliveryPromise,deliveryRuleProblem,meetsDeliveryRule,type DeliveryPromise} from './delivery-rule';
import {canResumeDeliverySetup,storeDeliveryCheck} from './store-delivery-confirmation';
import {storeStatsRoute,withStoreStats} from './store-stats';
import {attachSharedDomain,deliveryRuleText,domainAlternates,isPolishStore,visitorRedirect,localizeStoreInstruction,marketDeliveryPromise,polishUiProblems,routeForBuild,ruleDeliveryPhrase,saleMailProblem,storeMarket,storeMarketRule} from './store-market';
import {MARKET_PROFILES,formatMoney,storeError,storeLabels,type MarketSnapshot,type StoreErrorKind} from '../shared/markets';
import {CommerceError} from './commerce-stripe';
import {cartContractProblems,privacyCheck,priceCheck,checkProblems,mediaProblems,shareImageProblems,shareImageCandidates,shippingCopyProblems,supplierNameProblems,deliveryPromiseProblems} from './store-checks';
import {bytesResponse} from './byte-range';
import {createStage,getSession,resumeSession} from './workflow';
import {PROMPT_VERSION} from './prompts';
import {storeContinuationPrompt,storeFeedback} from './store-continuation';
import {preparedStoreProduct} from './store-product-preparation';
import {anatomyText,readyAnatomy} from './product-anatomy';
import {competitorStore} from './store-competitor';
import {storeProgress} from './store-progress';
import {srodowiskoPodpiete,SrodowiskoBlad,nowaSesja,sesjaPoKluczu,wiadomosc,stanLancucha,plikiLancucha,artefakt as srodowiskoArtefakt,mozliwosci} from './srodowisko';
import {BRAK_SRODOWISKA} from './fleet';
import {builderCommerce} from './commerce-builder';
import {templateMirror} from './store-template-embed';
import {linkBuildToMeta} from './meta-link';
import {STORE_EDIT_INSTRUCTION,STORE_OPERATOR_NOTES_INSTRUCTION,startNotesEdit,startDeliveryEdit,DELIVERY_EDIT_LIMIT,settleOperatorNotes,notesDelivered,canResumeReview,canResumeBuild} from './store-edits';
import {REVIEW_FAILED_SQL,storeBlocker} from './store-blocker';
import {REPEAT_REVIEW_KEY,canRepeatReview,environmentGate,environmentHoldText,environmentRetry,environmentWaitText,machineVersions,failedReviewNext,repeatReviewNote,repeatReviewStep,reviewEvidenceDir,REVIEW_LIMIT,REVIEW_LIMIT_ERROR,environmentResumeWaitText,ENVIRONMENT_RESUME_REASON,continuationLimit,continuationMinutes,continuationReason,stepFailureCode,sessionGone,stepContinuable} from './store-review-repeat';
import {environmentFailure,failureDetail,failureLine} from '../shared/failure-reason';
import {withStoreStudio} from './store-studio-bridge';
import {plikSklepuBezDlugichMyslnikow,bezDlugichMyslnikowWSklepie,STORE_DASH_RULE} from './store-dashes';
import {storePixelFor,withStorePixel,withMetaPixelCsp} from './store-pixel';
import {storeMetaEventRoute} from './store-meta-events';
import {checkoutImageRoute,checkoutLineImages,productPackshotUrl} from './checkout-images';
import {FBP,FBC} from './commerce-meta';
import {visualPhase} from './store-phase';
import {serveWorkingPreview,workingPreviewUrl,STORE_WORKING_PREVIEW_INSTRUCTION} from './store-working-preview';
import {translationCheck,translationContext,translationRule} from './store-translation';
import {STORE_TRANSLATION_BUILD_INSTRUCTION,STORE_TRANSLATION_REVIEW_INSTRUCTION} from './store-translation-instructions';
import {bundleVariantNames,ensureStoreColorImages,priceForColors,storeColorOptions,variantsProblem} from './store-colors';
import {latestSupplier} from './product-colors';
import {cartAsset,cartConfig,storeProductImage} from './store-cart';
import {normalizeCheckoutItems} from './commerce-checkout';
import {parcelPage} from './parcel-page';
import {cancelPage} from './order-cancel';
import {chooseProductName,offerLineName,PRODUCT_NAME_NOTE,type ProductNameChoice,type ProductNameRecord} from './store-product-name';

// Host sklepów musi różnić się od hosta panelu (storefrontHost rozpoznaje sklep po nagłówku Host). Lokalnie oba adresy
// trafiają na ten sam serwer: *.localhost wskazuje na tę samą maszynę.
export const shopOrigin=()=>process.env.STORE_SHOP_ORIGIN||'http://shops.localhost:8080';
// Ramka desktopu dla odbioru (<adres kandydata>__desktop): iframe zawsze 1440×900 px, skala tylko wizualna (transform), więc układ
// kandydata liczy się od prawdziwego viewportu ramki, a nie od okna przeglądarki odbiorcy.
const DESKTOP_FRAME_SCRIPT=`(()=>{const f=document.querySelector('iframe'),box=document.getElementById('box'),m=document.getElementById('m'),full=new URLSearchParams(location.search).get('skala')==='1';
document.body.classList.toggle('full',full);document.getElementById('z').textContent=full?'Dopasuj do okna':'Skala 1:1';document.getElementById('z').href=full?'?':'?skala=1';
const fit=()=>{const s=full?1:Math.min(1,(innerWidth-16)/1440,(innerHeight-40)/900);f.style.transform='scale('+s+')';box.style.width=1440*s+'px';box.style.height=900*s+'px';
let inner='ramka się wczytuje';try{const w=f.contentWindow;if(w&&w.innerWidth)inner='viewport ramki zmierzony: '+w.innerWidth+'×'+w.innerHeight+' px';}catch(e){}
m.textContent=inner+' · podgląd w skali '+Math.round(s*100)+'%';};
addEventListener('resize',fit);f.addEventListener('load',fit);fit();})();`;
const DESKTOP_FRAME_SCRIPT_HASH=`sha256-${createHash('sha256').update(DESKTOP_FRAME_SCRIPT).digest('base64')}`;
const DESKTOP_FRAME_HTML=`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Desktop 1440×900</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#d9d9d9;font:13px/1.3 system-ui,sans-serif;color:#222}body.full{overflow:auto}header{height:32px;display:flex;align-items:center;gap:12px;padding:0 12px;white-space:nowrap}#box{position:relative;margin:0 auto}iframe{position:absolute;left:0;top:0;width:1440px;height:900px;border:0;background:#fff;box-shadow:0 0 0 1px #8a8a8a;transform-origin:0 0}</style><body><header><strong>Desktop 1440×900</strong><span id="m"></span><a id="z" href="?skala=1">Skala 1:1</a></header><div id="box"><iframe src="./" title="Kandydat na desktopie 1440×900"></iframe></div><script>${DESKTOP_FRAME_SCRIPT}</script></body></html>`;
const appOrigin=()=>process.env.APP_ORIGIN||'http://localhost:8080';
// CSP pełnego sklepu: wszystkie żądania wyłącznie do własnego hosta (sklep, ./offer, ./checkout) — przed zgodą nic nie
// idzie do obcych serwerów. Wyjątek: strony opublikowanego sklepu z pikselem dopuszczają hosty Meta (withMetaPixelCsp),
// a skrypt piksela łączy się z nimi dopiero po „Akceptuję”. Podgląd wizualny zostaje przy dotychczasowych CDN-ach i fontach Google.
const STORE_FULL_CSP=()=>`default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'self' ${appOrigin()}; base-uri 'self'; form-action 'self' https://checkout.stripe.com`;
const STORE_PREVIEW_CSP=()=>`default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; media-src 'self' blob: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; object-src 'none'; frame-ancestors 'self' ${appOrigin()}; base-uri 'self'; form-action 'self' https://checkout.stripe.com`;
class IntegrationNotReady extends Error {}
class ProductSourceChanged extends Error {}
class CommerceTemporarilyUnavailable extends Error {}
// Krok zatrzymany po wyczerpanych kontynuacjach albo na błędzie danych (stoppedStepText): zawsze „blocked”, nawet gdy konkret z błędu
// agenta brzmi jak chwilowy („fetch failed”, „timeout”) — inaczej sklep stałby „w budowie” bez przycisku.
class StepStopped extends Error {}
// Paczka odrzucona przez sprawdzenia serwera (prywatność, cena z ./offer): poprawka w tej samej sesji, bez płatnego odbioru.
class CandidateRejected extends Error {}
// Publiczne odpowiedzi sklepu: sklep rynku zagranicznego mówi do klienta w języku TEJ budowy (spec.market),
// ze stabilnym kodem i bezpiecznym tekstem; wewnętrzny wyjątek (po polsku, z diagnostyką dostawcy) idzie tylko do logu.
// Sklep PL (market null) odpowiada dotychczasowymi komunikatami, z dodanym kodem.
class PublicStoreError extends Error {constructor(readonly kind:StoreErrorKind,readonly code:string,readonly pl:string){super(pl);}}
const publicError=(market:{language:string}|null,kind:StoreErrorKind,code:string,status:number,pl:string)=>Response.json({error:market?storeError(market.language,kind)??code:pl,code},{status});
const notFound=(market:{language:string}|null)=>market?new Response(storeError(market.language,'not_found')??'Not found',{status:404,headers:{'content-type':'text/plain; charset=utf-8'}}):new Response('Nie znaleziono',{status:404});
const socketOutage=(message:string)=>/\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)\b|Connection terminated unexpectedly|timeout exceeded when trying to connect/i.test(message);
// Środowisko wykonawcze: kroki sklepu idą wyłącznie do środowiska uruchomieniowego agentów
// (SRODOWISKO_URL i SRODOWISKO_API_KEY). Dawna bramka floty jest odpięta — bez zapasu. Limit/przeciążenie modelu, przekroczony czas i utratę maszyny wznawia samo środowisko;
// resume_count liczy wyłącznie ponowne uruchomienia po wyczerpaniu jego wznowień.
export const SRODOWISKO_BUILD_TIMEOUT_SEC=43200,SRODOWISKO_REVIEW_TIMEOUT_SEC=7200;
const SRODOWISKO_AUTO_RESUME={rate_limit:true,timeout:true,worker_lost:true,max:10};
// Odmowa puli kont bramki (model_pool_unavailable, środowisko wznawia ją najwyżej 4 razy z rzędu) też jest limitem, nie błędem sklepu.
const RESUME_REASON=ENVIRONMENT_RESUME_REASON;
// Łańcuch zakończony kodem, który środowisko wznawia samo, oznacza wyczerpane auto_resume (inaczej czekałaby kontynuacja).
// Proces agenta zabity z zewnątrz (SIGKILL/SIGTERM: brak pamięci, restart usługi) w starszych wersjach środowiska wracał
// jako agent_crashed — to utrata maszyny, nie błąd agenta: ponowne uruchomienie kontynuuje tę samą sesję (stepFailureCode).
export const environmentResumeExhausted=(state:any)=>['failed','interrupted'].includes(state?.stan)&&Object.hasOwn(RESUME_REASON,stepFailureCode(state));
/** Powód kontynuacji z konkretem z błędu środowiska: „limicie modelu (bramka modeli, HTTP 429, konto x)”. */
const continuationCause=(state:any)=>{const detail=failureDetail(state?.blad?.error);return `${continuationReason(state)}${detail?` (${detail})`:''}`;};
/** Błąd zatrzymanego kroku dla panelu: kategoria, konkret i co sprawdzić. Po wyczerpanych kontynuacjach — ile było i że „Wznów” kontynuuje
 *  tę samą sesję; błąd danych (kontekst, model, zlecenie) — od razu, bez pętli. */
export function stoppedStepText(state:any,continued:number){
 const f=environmentFailure(state?.blad),code=stepFailureCode(state);
 const n=continued%10>=2&&continued%10<=4&&(continued%100<12||continued%100>14)?'automatyczne kontynuacje':continued===1?'automatyczna kontynuacja':'automatycznych kontynuacji';
 if(stepContinuable(state))return `${failureLine(f)} — ${continued} ${n} bez skutku. ${f.hint} „Wznów” kontynuuje tę samą sesję.`;
 return `Agent zakończył zadanie: ${state?.stan}${code?` (${code})`:''}${f.category==='unknown'&&!f.detail?'':` — ${failureLine(f)}. ${f.hint}`}`;
}
// Rozmowa sesji skasowana przez środowisko: katalog i rozmowa sesji żyją retain_days
// od ostatniego przebiegu, a rekord sesji zostaje — POST /messages przechodzi, ale `claude --resume` kończy się
// agent_crashed „No conversation found with session ID” (koszt 0). Taka sesja jest martwa jak po 404.
// context_unavailable (środowisko 2026-11): maszyna nie ma już zapisu rozmowy — to samo co skasowana rozmowa (store-review-repeat.ts sessionGone).
export const conversationGone=sessionGone;
const SESSION_GONE='Środowisko wykonawcze nie ma już rozmowy tej sesji (wygasła po okresie przechowywania). Zleć poprawkę w panelu — ruszy w nowej sesji z paczką sklepu.';
const EDIT_NEW_SESSION_NOTE='\nPoprzednia rozmowa tej budowy nie istnieje już w środowisku wykonawczym: pracujesz w nowej sesji. Pobierz context.edit_request.source_bundle_url i rozpakuj paczkę jako bazę projektu; wprowadź tylko zakres poprawki, nie buduj sklepu od nowa.';
// Sesje budowy żyją dłużej niż domyślne 7 dni środowiska: poprawki przychodzą po tygodniach,
// a kontynuacja w tej samej sesji zachowuje pracę agenta. Środowisko przyjmuje 1–90 dni od ostatniego przebiegu.
export const SRODOWISKO_BUILD_RETAIN_DAYS=30;
const payloadTooLarge=(error:string|null)=>/^Środowisko wykonawcze HTTP (413\b|422 validation_error: prompt must be at most)/.test(error||'');
// Krok zlecony dawnej bramce floty (srodowisko=false): bramki już nie ma, więc kroku nie da się odebrać ani kontynuować.
// Ponowne uruchomienie budowy zaczyna go od nowa jako nową sesję środowiska (restartLegacyStep).
export const LEGACY_STEP='Krok zlecono dawnej bramce floty, która została odpięta; jego wyniku nie da się już odebrać. Uruchom budowę ponownie — krok zacznie się od nowa w środowisku wykonawczym.';
const LEGACY_REPAIR_NOTE='\nPoprzednia sesja budowy była na dawnej bramce floty i nie jest dostępna: zbuduj sklep od nowa według kontraktu i od początku uwzględnij powyższe uwagi odbioru.';
export const buildCapability=(id:string)=>createHmac('sha256',process.env.STORE_BUILDER_SERVICE_KEY||'').update('store-build:'+id).digest('base64url');
export function validCapability(id:string,token:string){const wanted=buildCapability(id);return !!process.env.STORE_BUILDER_SERVICE_KEY&&typeof token==='string'&&timingSafeEqual(createHash('sha256').update(wanted).digest(),createHash('sha256').update(token).digest());}
export async function commerce(body:Record<string,unknown>){
 // COMMERCE_BACKEND=local: sprzedaż w tym procesie (commerce-builder.ts); domyślnie remote — backend starej apki przez HTTP.
 if(process.env.COMMERCE_BACKEND==='local')return builderCommerce(body).catch((e:unknown)=>{throw e instanceof Error&&socketOutage(e.message)?new CommerceTemporarilyUnavailable('Oczekiwanie na połączenie backendu commerce'):e;});
 const base=process.env.STORE_COMMERCE_URL||'http://localhost:3000';
 const r=await fetch(base.replace(/\/$/,'')+'/functions/v1/store-builder-commerce',{method:'POST',headers:{Authorization:`Bearer ${process.env.STORE_BUILDER_SERVICE_KEY}`,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
 if([408,429].includes(r.status)||r.status>=500)throw new CommerceTemporarilyUnavailable(`Oczekiwanie na backend commerce (HTTP ${r.status})`);
 const data=await r.json();if(!r.ok){
  if(typeof data.error==='string'&&socketOutage(data.error))throw new CommerceTemporarilyUnavailable('Oczekiwanie na połączenie backendu commerce');
  throw Error(data.error||`Commerce HTTP ${r.status}`);
 }return data;
}
// Oferta serwera dla kontekstu agenta: tylko liczby potrzebne do zrozumienia bloku ceny (bez kosztów i marży). Kwoty to plan
// (plan.promo_price po włączeniu obniżki), nie cena na dziś: odbiorca potrafił wziąć plan za cenę,
// choć ./offer w fazie startowej zwraca cenę regularną. Wzorcem strony jest wyłącznie live_offer (GET ./offer).
const PLAN_NOTE='plan to oferta docelowa po włączeniu obniżki, NIE cena na dziś. Cena na dziś i jedyny wzorzec bloku ceny (strona, kasa, odbiór) to odpowiedź GET live_offer (./offer kandydata) — w fazie startowej bez rabatu, z ceną regularną. Kwot nie wpisuj na stronę ani do regulaminu; blok ceny czyta wyłącznie GET ./offer.';
// Termin dostawy przyjęty dla bieżącej oferty i SKU (operatorka albo sam wybór oferty) — kreator nie zatrzymuje
// z jego powodu sklepu (sklep stanął w sprzedaży na „Termin dostawy niepotwierdzony dla aktualnego SKU”).
const deliveryConfirmation=(row:any)=>{const c=row.offer?.delivery_confirmation;if(!c)return {};
 return {delivery_confirmation:c,delivery_warning:row.offer.delivery_warning??null,delivery_note:`${c.confirmed_by==='operator'?'Operatorka potwierdziła na stronie AliExpress dostawę do 14 dni':'Termin dostawy przyjęty razem z wyborem oferty w zakładce AliExpress'} dla oferty ${c.product_id} / SKU ${c.sku_id}. Rozbieżność szacunku API jest zapisana do audytu; sama nie jest blokadą sklepu. Termin dla klientów to wyłącznie delivery_promise.text. Potwierdzenie innej oferty lub SKU nie obowiązuje — dla nowego SKU serwer przyjmuje termin sam przy wycenie (offer.delivery_confirmation), nie zatrzymuj z tego powodu sprzedaży.`};};
/** Termin dostawy, który sklep PL podaje klientom (delivery-rule.ts deliveryPromise): zapisany w ofercie przez
 *  serverOffer, a dla oferty sprzed tej zmiany wyliczony z jej terminu i potwierdzenia. Ten sam zapis dostaje kreator, sprawdzenie
 *  paczki przed odbiorem, odbiorca i mail zamówienia. */
export const offerDeliveryPromise=(offer:any):DeliveryPromise|null=>offer?.delivery_promise?.text?offer.delivery_promise:deliveryPromise(offer?.delivery,offer?.delivery_confirmation);
/** Polecenie terminu dla sesji, której kontrakt mówi „zawsze do 14 dni”: dłuższy przyjęty termin
 *  wybranej oferty idzie w kontekście i w poleceniu każdego kroku, więc stara sesja Opusa i odbiorcy dostaje go tak samo jak nowa. */
export const deliveryPromiseNote=(p:DeliveryPromise|null)=>p?.basis==='selected_offer'?`TERMIN DOSTAWY TEGO SKLEPU: wybrana oferta ma potwierdzony termin dostawy do ${p.max_days} dni, przyjęty razem z jej wyborem. Sklep podaje klientom dokładnie „${p.text}” — przy bloku ceny, w FAQ, regulaminie i na stronie zwrotów (ten sam zapis serwer daje w mailu potwierdzenia). To zastępuje stałą zasadę „${DELIVERY_RULE.text}” z wcześniejszych poleceń tej sesji: „dostawa do 14 dni” byłaby nieprawdziwą obietnicą. Oferty, SKU, usługi wysyłki ani ceny nie zmieniasz.`:'';
const promiseView=(row:any)=>{const p=offerDeliveryPromise(row.offer);return p?{...p,note:deliveryPromiseNote(p)||`Sklep podaje klientom dokładnie „${p.text}” — przy bloku ceny, w FAQ, regulaminie i na stronie zwrotów; ten sam zapis jest w mailu potwierdzenia.`}:null;};
/** Termin klientów sklepu kraju (store-market.ts marketDeliveryPromise): stała zasada w języku rynku albo dłuższy
 *  termin dostawy do kraju do 90 dni. Zapis w ofercie (serverOffer, automatyczna poprawka terminu startDeliveryEdit) ma pierwszeństwo;
 *  oferta sprzed niego — termin z jej szacunku. */
const marketOfferPromise=(market:MarketSnapshot,offer:any):DeliveryPromise=>offer?.delivery_promise?.text?offer.delivery_promise:marketDeliveryPromise(market,offer?.delivery);
/** Ten termin z poleceniem dla kreatora i odbiorcy. */
const marketPromiseView=(market:MarketSnapshot,offer:any)=>{const p=marketOfferPromise(market,offer);
 return {...p,note:p.basis==='selected_offer'?`TERMIN DOSTAWY TEGO SKLEPU: dostawa do kraju ${market.country} trwa do ${p.max_days} dni — dłużej niż stała zasada „${deliveryRuleText(market)}”. Sklep podaje klientom dokładnie „${p.text}” — przy bloku ceny, w FAQ, regulaminie i na stronie zwrotów (ten sam zapis serwer daje w mailu potwierdzenia); „14 dni” dostawy byłoby nieprawdziwą obietnicą. Oferty, SKU, usługi wysyłki ani ceny nie zmieniasz.`:'Stała zasada dostawy sklepu w języku rynku — dokładnie ten zapis przy bloku ceny, w FAQ, regulaminie i na stronie zwrotów.'};};
const liveOffer=(row:any)=>row.candidate_url?`${String(row.candidate_url).replace(/\/?$/,'/')}offer`:'./offer';
/** Nazwa produktu w kasie i mailach w ofercie dla agenta (configure_offer, get_context.offer): linia kasy, nazwa, źródło i zasada. */
const productNameView=(row:any)=>row.offer?.offer?.name?{checkout_line:row.offer.offer.name,name:row.offer.product_name?.name??null,source:row.offer.product_name?.source??'panel',version_hash:row.offer.product_name?.hash??null,note:PRODUCT_NAME_NOTE}:{checkout_line:null,note:PRODUCT_NAME_NOTE};
export function publicOffer(row:any,market?:MarketSnapshot|null){
 const foreign=!!market&&!isPolishStore(market);
 if(visualPhase(row))return foreign?{price:null,free_shipping:true,note:`Etap wyglądu: brak sprzedaży; GET ./offer zwraca price=null — blok ceny pokazuje text.placeholder („${storeLabels(market!.language).placeholder}”) i placeholder bez liczb.`}:{price:null,free_shipping:true,note:'Etap wyglądu: brak sprzedaży; GET ./offer zwraca price=null — blok ceny pokazuje „Cena w przygotowaniu” i placeholder bez liczb.'};
 const p=row.offer?.pricing;if(!p)return null;
 // Rynek zagraniczny: waluta i format klienta z oferty serwera (nigdy podmiana symbolu na kwocie w PLN).
 if(foreign){const currency=String(p.currency).toUpperCase(),fmt=(v:number)=>formatMoney(v,currency,market!.content_locale);
  return {currency,plan:{promo_price:p.unit_amount,regular_price:p.regular_amount,discount_pct:p.discount_pct,text:{promo_price:fmt(p.unit_amount),regular_price:fmt(p.regular_amount),discount:`−${p.discount_pct}%`}},free_shipping:true,formula:p.formula,delivery:row.offer?.delivery??null,delivery_promise:marketPromiseView(market!,row.offer),
   live_offer:liveOffer(row),product_name:productNameView(row),launch_phase:`Sklep najpierw sprzedaje po cenie regularnej; obniżkę −${p.discount_pct}% z prawdziwą ceną sprzed obniżki i najniższą ceną z 30 dni (historia tej oferty i tej waluty) włącza serwer. Strona zawsze renderuje to, co zwraca GET ./offer.`,note:PLAN_NOTE};}
 const manual=row.offer?.manual_price;
 if(manual?.steps?.length)return {currency:'PLN',plan:{steps:manual.steps.map(zl),current:zl(manual.steps[manual.step])},free_shipping:true,formula:'Cena ręczna operatorki: '+manual.steps.map(zl).join(' → '),delivery:row.offer?.delivery??null,delivery_promise:promiseView(row),
  ...deliveryConfirmation(row),live_offer:liveOffer(row),product_name:productNameView(row),launch_phase:'Cena operatorki z panelu to cena docelowa: sklep najpierw sprzedaje po cenie startowej (× 4/3), potem serwer przekreśla ją do docelowej; kolejne obniżki klika operatorka. Przekreślona cena to zawsze najniższa z 30 dni (historia). Strona zawsze renderuje to, co zwraca GET ./offer.',note:PLAN_NOTE};
 return {currency:'PLN',plan:{promo_price:p.unit_amount,regular_price:p.regular_amount,discount_pct:p.discount_pct,text:{promo_price:zl(p.unit_amount),regular_price:zl(p.regular_amount),discount:`−${p.discount_pct}%`}},free_shipping:true,formula:PRICE_FORMULA,delivery:row.offer?.delivery??null,delivery_promise:promiseView(row),
  ...deliveryConfirmation(row),
  live_offer:liveOffer(row),product_name:productNameView(row),launch_phase:'Sklep najpierw sprzedaje po cenie regularnej; obniżkę −20% z prawdziwą ceną sprzed obniżki i najniższą ceną z 30 dni włącza serwer. Strona zawsze renderuje to, co zwraca GET ./offer.',note:PLAN_NOTE};
}
const BRAND_LOOK=['name','colors','palette','logo_asset_id','logo_mark_asset_id','logo_style','brand_flow','approval'];
export const storeBrand=(brand:any)=>brand?Object.fromEntries(BRAND_LOOK.filter(k=>brand[k]!==undefined).map(k=>[k,brand[k]])):brand;
// Uwagi operatora z podglądu w trakcie budowy, które czekają na wprowadzenie; base_url to wersja,
// na której je wskazano (roboczy podgląd albo kandydat w odbiorze).
export async function operatorNotes(id:string,candidateHash:string|null){
 return (await baza().query("SELECT id,notes,target,base_hash,created_at FROM store_build_edits WHERE build_id=$1 AND kind='note' AND completed_hash IS NULL ORDER BY created_at",[id])).rows.map((n:any)=>({id:n.id,notes:n.notes,target:n.target,created_at:n.created_at,base_url:n.base_hash===candidateHash?`${shopOrigin()}/s/${id}/${n.base_hash}/`:workingPreviewUrl(id,n.base_hash)}));
}
export async function buildContext(id:string){
 const row=(await baza().query('SELECT r.*,d.spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[id])).rows[0];if(!row)throw Error('Nieznana budowa');
 const cap=buildCapability(id),inputUrl=(file:string)=>`${appOrigin()}/api/store-builder/input/${id}/${encodeURIComponent(file)}?capability=${cap}`;
 const working_preview={upload_url:`${appOrigin()}/api/store-builder/working-preview/${id}?capability=${cap}`,sync_script_url:inputUrl('preview-sync'),state_url:inputUrl('preview-state'),interval_seconds:3};
 // Nagrania szablonu tylko wtedy, gdy plik jest na dysku; bez nich kreator i odbiorca pracują na żywej stronie szablonu (source_url).
 const reference=(file?:string)=>file?stat(path.join(process.env.STORE_REFERENCE_DIR||'reference-media',file)).then(s=>s.isFile(),()=>false):Promise.resolve(false);
 const spec=structuredClone(row.spec);
 if(await reference(spec.template.video_file))spec.template.video_url=inputUrl('reference-video');
 if(await reference(spec.template.poster_file))spec.template.poster_url=inputUrl('reference-poster');
 if(await reference(spec.template.mobile_video_file))spec.template.mobile_video_url=inputUrl('reference-mobile-video');
 if(await reference(spec.template.mobile_poster_file))spec.template.mobile_poster_url=inputUrl('reference-mobile-poster');
 spec.product_snapshot.assets=(spec.product_snapshot.assets||[]).map((a:any)=>({...a,url:inputUrl(a.id)}));
 let product_supplements:any=null,catalog_product:any=null,product_preparation:any=null,competitor_store:any=null;
 if(spec.source==='ai'){
  product_preparation=await preparedStoreProduct(spec.product_id);
  if(product_preparation.product){
   product_preparation.product.assets=product_preparation.product.assets.map((a:any)=>({...a,url:inputUrl(a.id)}));
   // Research i sesje są już w product_preparation.product; w snapshocie zostaje to, czego kreator używa bezpośrednio.
   // Marka w sklepie to wyłącznie nazwa, logo i paleta: slogan, ton i lista zakazów marki
   // ciągnęły treści w stronę haseł-wierszy i wypłukiwały argumenty konkurencji. Fingerprint liczy się z pełnej marki w bazie.
   product_preparation.product.brand=storeBrand(product_preparation.product.brand);
   const {sessions:_sessions,research:_research,notes:_notes,...snapshot}=spec.product_snapshot;
   spec.product_snapshot={...snapshot,brand:product_preparation.product.brand,assets:product_preparation.product.assets};
   delete spec.notes;
  }
  const supplier=(await baza().query("SELECT id,status,result,updated_at FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY (result->'selected_product'->>'ready'='true') DESC NULLS LAST,created_at DESC LIMIT 1",[spec.product_id])).rows[0];
  // Pliki wycofanego etapu multimediów nie trafiają do sklepu; potrzebne materiały kreator generuje sam z catalog_product.
  // Lista bez metadanych: 225 plików z metadanymi dawało 350 kB i „Prompt is too long”. Pełne dane
  // mają catalog_product (SKU), product_preparation (logo) i competitor_store.media (zdjęcia konkurencji).
  // Bez historii: kreator widzi tylko źródła — zdjęcia SKU, media konkurencji i logo —
  // a nie wcześniej wygenerowane kreacje, reklamy i materiały, które niosły stare teksty i wygląd.
  const assets=(await baza().query("SELECT a.id,a.name,a.mime_type,a.kind,a.metadata,s.stage FROM app_assets a JOIN app_sessions s ON s.id=a.session_id WHERE a.product_id=$1 AND (s.stage IN ('supplier','ads','store') OR (s.stage='brand' AND a.metadata->>'purpose'='logo')) ORDER BY a.created_at",[spec.product_id])).rows.map((a:any)=>({...a,url:inputUrl(a.id)}));
  const selected=supplier?.result?.selected_product;
  if(selected?.ready===true){
   const ids=new Set((selected.assets??[]).map((a:any)=>a.id));
   catalog_product={...selected,assets:assets.filter((a:any)=>ids.has(a.id)),details_url:inputUrl(selected.details_asset_id)};
   // Kolory produktu: przy co najmniej dwóch kolorach strona ma wybór koloru; lista kolorów wchodzi do odcisku źródła.
   const colours=await storeColorOptions(spec.product_id,selected,inputUrl);if(colours)catalog_product.color_options=colours;
   // Karta budowy produktu: text do filmów Higgsfield, usage_reference_asset_ids do zdjęć. Brak gotowej karty —
   // generate_product_image zbuduje ją przy pierwszym zdjęciu, a kolejny get_context już ją pokaże.
   const card=await readyAnatomy(spec.product_id);
   catalog_product.anatomy=card?{text:anatomyText(card),usage_reference_asset_ids:card.usage_reference_asset_ids,usage_reference_urls:card.usage_reference_asset_ids.map(inputUrl),uncertain:card.uncertain}:null;
   catalog_product.source_fingerprint=createHash('sha256').update(JSON.stringify({product_id:selected.product_id,sku_id:selected.sku_id,details:selected.details,media_asset_ids:[...ids].sort(),...(colours?{color_sku_ids:colours.map(c=>c.sku_id)}:{})})).digest('hex');
  }
  competitor_store=await competitorStore(spec.product_id,inputUrl);
  product_supplements={supplier:supplier?{id:supplier.id,status:supplier.status,updated_at:supplier.updated_at}:null,assets:assets.map(({metadata,...a}:any)=>a),note:'catalog_product to rzeczywisty produkt AliExpress, który dostanie klient: jedyna referencja wyglądu, konstrukcji i parametrów przy każdym generowanym materiale. Pliki z stage=ads/store to media konkurencji: możesz je przejrzeć, gdy pomogą wymyślić sytuację lub kadr, ale nie są wzorcem produktu ani materiałem do publikacji; przy same_use_replacement pokazują INNY produkt. Marka/logo/szablon pozostają kontekstem stylu.'};
  spec.product_snapshot.source_product_role=catalog_product?.original_is_different_product?'different_product_inspiration':'original_research_reference';
  if(catalog_product?.original_is_different_product)spec.product_snapshot.assets=spec.product_snapshot.assets.map((a:any)=>({...a,reference_role:a.metadata?.purpose==='logo'?'brand_logo':a.kind==='generated'?'own_catalog_product_media':'different_product_inspiration',depicts_catalog_product:a.kind==='generated'&&a.metadata?.purpose!=='logo'}));
 }
 const market=storeMarket(row.spec),route=await routeForBuild(id);
 const edit=row.edit_id?(await baza().query('SELECT * FROM store_build_edits WHERE id=$1',[row.edit_id])).rows[0]:null;
 const edit_request=row.edit_mode&&edit?{...edit,base_url:`${shopOrigin()}/s/${id}/${edit.base_hash}/`,source_bundle_url:inputUrl('edit-source')}:null;
 const operations=(await baza().query('SELECT operation_key,tool,status,provider_id,cost_usd,result FROM store_build_operations WHERE build_id=$1 ORDER BY created_at',[id])).rows;
 // Wersja językowa: źródłowa paczka i rynki źródła/celu; zwykłe budowy mają null.
 const translation=await translationContext(row,{inputUrl,shop:shopOrigin()});
 return {edit_request,operator_notes:await operatorNotes(id,row.candidate_hash),operations,build_id:id,build_mode:visualPhase(row)?'visual_preview':row.build_mode,target_mode:row.build_mode,sale_stage:row.sale_stage,status:row.status,spec,
  market:isPolishStore(market)?null:{...market,delivery:row.offer?.delivery??null,route:route?{domain:route.domain,path:route.path}:null},translation,catalog_product,product_preparation,product_supplements,competitor_store,input_base:`${appOrigin()}/api/store-builder/input/${id}`,working_preview,commerce:visualPhase(row)?null:row.commerce,launch:visualPhase(row)?null:await launchState(id),candidate_hash:row.candidate_hash,candidate_url:row.candidate_url,checkout_path:visualPhase(row)?null:'./checkout',offer_path:'./offer',
  // Koszyk wielu kolorów: także dla sesji z instrukcjami sprzed niego.
  cart_script:'__cart/store-cart.js',cart_config_path:'./cart.json',cart_note:'Koszyk wielu kolorów: okno koszyka rysuje strona w swoim stylu, a logikę daje serwer — <script src="__cart/store-cart.js"></script> (bez kopiowania do paczki) udostępnia window.storeCart: add(sku,ilość), setQuantity, remove, items(), count(), total(), format(), variants() z ./cart.json (tylko available=true do „Dodaj inny kolor”), offer() z ./offer, limity 10 kolorów i 20 sztuk, checkout() → POST ./checkout {items, attribution} z Idempotency-Key i przejście do Stripe (linia na kolor), zdarzenie storecart:change. Koszyk listuje wiele pozycji (kolor + ilość każdej, +/−, usuń, „Dodaj inny kolor”, suma). Dawny POST ./checkout {quantity, variant} nadal od razu otwiera Stripe z jedną pozycją. Odbiór kupuje testowo dwa kolory, ilość > 1, i sprawdza orders[].items z FORCE_SOURCE każdej pozycji w commerce_status.',
  // Pasek promocji: także dla sesji z instrukcjami sprzed niego (reguła bloku ceny).
  // Blokada środowiska odbioru: także dla sesji odbiorcy z instrukcjami sprzed environment_blocked.
  review_environment_note:STORE_REVIEW_ENVIRONMENT,
  promo_bar_note:'Pasek promocji: na samej górze strony, nad nagłówkiem, bardzo cienki pasek na całą szerokość (jedna linia, także na telefonie) w kroju i kolorach sklepu, z treścią wyłącznie z ./offer w języku sklepu: przy discount_pct — text.discount, text.price zamiast przekreślonej text.regular_price i text.shipping; bez obniżki albo przy price=null — sama darmowa dostawa. Bez odliczania czasu i daty końca promocji; przyklejony nagłówek zaczyna się pod paskiem i go nie zasłania.',offer:publicOffer(row,market),server_checks:row.server_checks??null,budget_usd:Number(row.budget_usd),capability:cap,instruction_version:row.instruction_version};
}
// Wybór pary serii podglądów. Wcześniej pod blokadą serii i FOR UPDATE na budowach szły: stan łańcucha w środowisku
// wykonawczym (sieć) i nowe polecenie dawnego kroku (buildContext — odczyty innym połączeniem z puli). Teraz to plan bez blokad,
// a w krótkiej transakcji te same warunki na zablokowanych wierszach i ten sam ostatni krok każdej wznawianej budowy (odcisk
// wiersza); inaczej błąd z prośbą o ponowny wybór — nic nie wznawiamy na podstawie nieaktualnego stanu.
const TRIAL_ROWS="SELECT r.*,EXISTS(SELECT 1 FROM store_build_steps s WHERE s.build_id=r.id) AS has_step FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.trial_batch=$1 AND r.build_mode='visual_preview' AND d.source=$2";
const LAST_STEP='SELECT s.*,md5(s::text) AS fingerprint FROM store_build_steps s WHERE s.build_id=$1 AND s.revision=$2 ORDER BY s.created_at DESC LIMIT 1';
function trialChecks(rows:any[],ids:string[]){
 if(!ids.every(id=>rows.some(r=>r.id===id)))throw Error('Nieznana budowa w serii');
 if(rows.some(r=>r.lease_until&&new Date(r.lease_until).getTime()>Date.now()))throw Error('Poczekaj na uzgodnienie trwającego kroku kolejki');
 if(rows.some(r=>!ids.includes(r.id)&&r.has_step&&!['ready','blocked','failed'].includes(r.status)))throw Error('Poczekaj na zakończenie aktywnej pary przed wybraniem kolejnej');
}
type TrialResume={fingerprint:string;revision:number;error:string|null;action:'legacy'|'environment'|'payload';body?:unknown};
async function planTrialResume(row:any):Promise<TrialResume>{
 const step=(await baza().query(LAST_STEP,[row.id,row.revision])).rows[0];
 if(!step)throw Error('Brak zapisanego kroku do wznowienia');
 const base={fingerprint:step.fingerprint as string,revision:row.revision as number,error:row.error??null};
 if(!step.srodowisko&&step.state!=='processed')return {...base,action:'legacy',body:await legacyStepBody(row,step)};
 if(step.srodowisko&&step.gateway_session){
  const live=await stanLancucha(step.gateway_session,step.srodowisko_run);
  if(!environmentResumeExhausted(live))throw Error('Najpierw uzgodnij wynik wykonawcy; nie można powtórzyć nieznanej operacji');
  return {...base,action:'environment'};
 }
 if(step.srodowisko&&payloadTooLarge(row.error))return {...base,action:'payload'};
 throw Error('Budowa wymaga uzgodnienia zapisanego błędu');
}
export async function selectTrialPair(source:string,batch:string,ids:string[],notBefore?:string){
 if(ids.length!==2||new Set(ids).size!==2)throw Error('Wybierz dwie różne budowy');
 const seen=(await baza().query(TRIAL_ROWS,[batch,source])).rows;trialChecks(seen,ids);
 const plans=new Map<string,TrialResume>();
 for(const row of seen.filter(r=>ids.includes(r.id)&&r.status==='blocked'))plans.set(row.id,await planTrialResume(row));
 const db=await baza().connect();try{
  await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['store-trial:'+batch]);
  const rows=(await db.query(TRIAL_ROWS+' FOR UPDATE OF r',[batch,source])).rows;trialChecks(rows,ids);
  for(const row of rows.filter(r=>ids.includes(r.id)&&r.status==='blocked')){
   const step=(await db.query(LAST_STEP,[row.id,row.revision])).rows[0],plan=plans.get(row.id);
   if(!step)throw Error('Brak zapisanego kroku do wznowienia');
   if(!plan||plan.revision!==row.revision||plan.error!==(row.error??null)||plan.fingerprint!==step.fingerprint)throw Error('Stan budowy zmienił się w trakcie wyboru. Wybierz parę ponownie');
   if(plan.action==='legacy')await restartLegacyStep(db,row,step,plan.body);
   else if(plan.action==='environment')await db.query("UPDATE store_build_steps SET previous_session=gateway_session,gateway_session=NULL,srodowisko_run=NULL,state='waiting',resume_count=0,resume_epoch=resume_epoch+1,retry_after=NULL,request_key=$2 WHERE id=$1",[step.id,`store:${row.id}:${step.kind}:${row.revision}:pair:${randomUUID()}`]);
   else await db.query("UPDATE store_build_steps SET state='waiting',retry_after=NULL WHERE id=$1",[step.id]);
   await db.query('UPDATE store_build_runs SET status=$2,error=NULL,updated_at=now() WHERE id=$1',[row.id,step.kind==='review'?'reviewing':step.kind==='repair'?'repairing':'building']);
  }
  const control=(await db.query('INSERT INTO store_trial_batches(batch,selected_build_ids,not_before) VALUES($1,$2,COALESCE($3::timestamptz,now())) ON CONFLICT(batch) DO UPDATE SET selected_build_ids=EXCLUDED.selected_build_ids,not_before=EXCLUDED.not_before,paused=false,updated_at=now() RETURNING *',[batch,ids,notBefore??null])).rows[0];
  await db.query('COMMIT');return {...control,concurrency:2,advance:'manual_after_review'};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
export async function holdTrialBatch(source:string,batch:string){
 const row=(await baza().query(`UPDATE store_trial_batches t SET paused=true,updated_at=now() WHERE t.batch=$1
 AND EXISTS(SELECT 1 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.trial_batch=t.batch AND d.source=$2)
 AND NOT EXISTS(SELECT 1 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.trial_batch=t.batch AND d.source<>$2) RETURNING t.*`,[batch,source])).rows[0];
 if(!row)throw Error('Nieznana seria prób');return row;
}
// Budżet budowy dotyczy tylko Higgsfielda (zdjęcia mają limit liczby w store-mcp). Podgląd: dwukrotność największego
// zmierzonego zużycia jednej serii (9,50 USD). Pełna budowa zostaje przy dotychczasowych 35 USD.
const STORE_VISUAL_BUDGET_USD=20,STORE_BUDGET_USD=35;
/**
 * Cena ręczna operatorki (np. 839,99, później 629,99 i później 419,99; obniżki klika sama, przy obniżce przekreślona cena). steps: kolejne ceny w groszach (malejąco) — zapis zaczyna od pierwszej;
 * next: następna obniżka. Zastępuje przelicznik i automat −20% tylko w tym sklepie (rynek PL). Gotowa oferta sprzedaży zmienia się
 * od razu (nowy Price w Stripe i wpis historii); przekreślona = najniższa cena z 30 dni z historii (Omnibus).
 */
export async function setManualPrice(source:string,input:{build_id?:string;product_id?:string;steps?:number[];next?:boolean}){
 if(!input.build_id||!input.product_id)throw new PreviewSaleRefused('Wybierz sklep i produkt');
 // Bez transakcji na czas wywołania sprzedaży (Stripe, inne połączenia; saveOfferIfSeen): odczyt, oferta w commerce, zapis tylko
 // wtedy, gdy oferta wiersza jest dalej tą odczytaną. Zmieniona w międzyczasie (worker, druga zakładka) — całość od nowa ze stanu
 // po zmianie, najwyżej 3 razy. Gdy sprzedaż dostała już ofertę z odrzuconej próby, a kolejna kończy się odmową albo błędem,
 // sprzedaż wraca do oferty zapisanej w wierszu.
 let pushed:string|null=null;
 try{return await manualPriceAttempts(source,input,id=>{pushed=id;});}
 catch(e){if(pushed)await restoreSaleOffer(pushed).catch(err=>console.error('[manual-price] restore',pushed,err instanceof Error?err.message:String(err)));throw e;}
}
async function manualPriceAttempts(source:string,input:{build_id?:string;product_id?:string;steps?:number[];next?:boolean},pushedTo:(id:string)=>void){
 for(let attempt=1;;attempt++){
  const row=(await baza().query(`SELECT r.*,d.spec,${OFFER_SEEN} AS offer_seen FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL`,[input.build_id,source,input.product_id])).rows[0];
  if(!row)throw new PreviewSaleRefused('Nieznany sklep');
  if(!isPolishStore(storeMarket(row.spec)))throw new PreviewSaleRefused('Cenę ręczną ustawiamy na razie tylko w sklepie na Polskę');
  const current=row.offer??{};let manual=current.manual_price??null;
  if(input.steps){
   const steps=input.steps;
   if(!steps.length||steps.length>5||steps.some(v=>!Number.isInteger(v)||v<100||v>10_000_000))throw new PreviewSaleRefused('Podaj od 1 do 5 cen w złotych');
   if(steps.some((v,i)=>i>0&&v>=steps[i-1]))throw new PreviewSaleRefused('Kolejne ceny muszą być coraz niższe');
   // Koszt z cłem i opłatami UE paczki (9,31 zł towaru z dostawą i 27 zł opłat przy płatności u AliExpress).
   const cogs=Number(current.pricing?.cogs_amount??current.offer?.cogs_amount);
   const fee=Number.isFinite(cogs)?(Number.isFinite(Number(current.pricing?.import_fee_amount))&&current.pricing?.import_fee?Number(current.pricing.import_fee_amount)
    :await importFeeFor({country:'PL',ship_from:await productShipFrom(input.product_id),currency:'PLN'}).then(r=>r.amount).catch(()=>0)):0;
   // Próg zarobku: każda cena planu co najmniej najniższa cena z zarobkiem.
   const floor=Number.isFinite(cogs)?floorPrice({cogs,importFee:fee,currency:'PLN',country:'PL'}):null;
   if(floor!=null&&steps.some(v=>v<floor))throw new PreviewSaleRefused(`Najniższa cena, przy której sklep zarabia: ${zl(floor)}. Przy niej po VAT, prowizji, towarze z dostawą${fee?` (${zl(cogs)}) i cle z opłatami UE (${zl(fee)})`:` (${zl(cogs)})`} zostaje ${Math.round(MIN_MARGIN_SHARE*100)}% ceny`);
   if(Number.isFinite(cogs)&&steps.some(v=>v<=cogs+fee))throw new PreviewSaleRefused(fee?`Każda cena musi być wyższa od kosztu AliExpress z cłem i opłatami UE (${zl(cogs+fee)}: towar z dostawą ${zl(cogs)}, cło i opłaty ${zl(fee)})`:`Każda cena musi być wyższa od kosztu AliExpress (${zl(cogs)})`);
   // Sklep, który już sprzedaje (start=false): nowa cena bez fazy startowej — niższa od obecnej to obniżka od razu z przekreśleniem.
   manual={steps,step:0,set_at:new Date().toISOString(),...(manual?.start===false?{start:false}:{})};
  }else if(input.next){
   if(!manual?.steps?.length)throw new PreviewSaleRefused('Najpierw ustaw ceny ręcznie');
   if(manual.step>=manual.steps.length-1)throw new PreviewSaleRefused('To już ostatnia zaplanowana cena');
   manual={...manual,step:manual.step+1,lowered_at:new Date().toISOString()};
  }else throw new PreviewSaleRefused('Podaj ceny albo wybierz kolejną obniżkę');
  let next={...current,manual_price:manual};
  // Oferta sprzedaży już istnieje: nowa cena od razu (tak jak serverOffer — ta sama akcja commerce 'offer').
  if(current.offer&&current.commerce){
   const {regular_amount:_old,manual_promo:_flag,...rest}=current.offer;
   const offer={...rest,...manualOffer(manual)};
   const result=await commerce({action:'offer',build_id:row.id,offer});pushedTo(row.id);
   next={...next,offer,commerce:result,history:[...(current.history??[]),{manual_price:manual,replaced_at:new Date().toISOString()}]};
  }
  // Zatwierdzona cena zdejmuje czekanie na nią; budowa rusza w następnym takcie.
  if(await saveOfferIfSeen(row.id,row.offer_seen,next,PRICE_WAIT))return {manual_price:manual,applied:!!(current.offer&&current.commerce)};
  if(attempt>=3)throw Error(OFFER_CHANGED);
 }
}
const OFFER_CHANGED='Oferta sklepu zmieniła się w trakcie zapisu ceny. Odśwież panel i spróbuj ponownie.';
// Zapis oferty po odczytach i wywołaniach sprzedaży (versionPriceTick trzymał blokadę wiersza
// store_build_runs przez wywołania NBP/commerce i czekał na odczyt z innego połączenia, a migracja w kolejce zatrzymała sklepy).
// Jedno UPDATE — najkrótsza transakcja — przechodzi tylko wtedy, gdy oferta jest dalej tą odczytaną (md5 jej tekstu jsonb).
const OFFER_SEEN="md5(COALESCE(r.offer::text,''))";
async function saveOfferIfSeen(id:string,seen:string,next:unknown,clearError?:string){
 const sql=`UPDATE store_build_runs r SET offer=$2::jsonb,updated_at=now()${clearError?',error=CASE WHEN error=$4 THEN NULL ELSE error END':''} WHERE r.id=$1 AND ${OFFER_SEEN}=$3`;
 return !!(await baza().query(sql,clearError?[id,JSON.stringify(next),seen,clearError]:[id,JSON.stringify(next),seen])).rowCount;
}
// Konflikt zapisu po wywołaniu commerce: sprzedaż (Stripe, oferta sklepu) wraca do oferty zapisanej w wierszu — pierwszeństwo ma
// ten, kto ją zapisał; kolejny takt workera policzy cenę od nowa ze stanu po zmianie.
async function restoreSaleOffer(id:string){
 const saved=(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[id])).rows[0]?.offer;
 if(saved?.offer&&saved?.commerce)await commerce({action:'offer',build_id:id,offer:saved.offer});
}
/**
 * „Potwierdzam do 14 dni — kontynuuj sklep” poza przygotowaniem sprzedaży (agent zatrzymuje sklep
 * w sprzedaży, gdy potwierdzenie dotyczyło poprzedniej aukcji, a API nowej podaje samo „90”). Zapisuje potwierdzenie dla bieżącej
 * oferty i SKU; setup=true — wznowienie jak resumeDeliverySetup, inaczej panel zleca poprawkę z tą informacją.
 */
export async function confirmCurrentDelivery(source:string,input:{build_id?:string;product_id?:string}){
 if(!input.build_id||!input.product_id)throw new PreviewSaleRefused('Wybierz sklep i produkt');
 const c=await baza().connect();try{
  await c.query('BEGIN');
  const row=(await c.query(`SELECT r.*,s.state AS execution_state FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id
   LEFT JOIN LATERAL(SELECT state FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true
   WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL FOR UPDATE OF r`,[input.build_id,source,input.product_id])).rows[0];
  if(!row)throw new PreviewSaleRefused('Nieznany sklep');
  if(canResumeDeliverySetup(row)){await c.query('COMMIT');return {setup:true,candidate_hash:row.candidate_hash};}
  if(row.status!=='blocked'||storeBlocker(row)?.kind!=='delivery')throw new PreviewSaleRefused('Sklep nie stoi na terminie dostawy');
  const supplier=(await c.query("SELECT result->'selected_product' AS selected FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' ORDER BY created_at DESC,id DESC LIMIT 1",[input.product_id])).rows[0]?.selected;
  if(!supplier?.ready||!supplier.product_id||!supplier.sku_id)throw new PreviewSaleRefused('Najpierw wybierz gotową ofertę w zakładce AliExpress');
  const confirmation={confirmed_by:'operator',supplier_mode:supplier.mode??null,product_id:String(supplier.product_id),sku_id:String(supplier.sku_id),country:'PL',max_days:14,confirmed_at:new Date().toISOString()};
  await c.query("UPDATE store_build_runs SET offer=COALESCE(offer,'{}'::jsonb)||jsonb_build_object('delivery_confirmation',$2::jsonb),updated_at=now() WHERE id=$1",[row.id,JSON.stringify(confirmation)]);
  await c.query('COMMIT');return {setup:false,candidate_hash:row.candidate_hash,confirmation};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function resumeDeliverySetup(source:string,input:{build_id?:string;product_id?:string}){
 if(!input.build_id||!input.product_id)throw new PreviewSaleRefused('Wybierz sklep i produkt');
 const c=await baza().connect();try{
  await c.query('BEGIN');
  const row=(await c.query(`SELECT r.*,s.state AS execution_state FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id
   LEFT JOIN LATERAL(SELECT state FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true
   WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL FOR UPDATE OF r`,[input.build_id,source,input.product_id])).rows[0];
  if(!row)throw new PreviewSaleRefused('Nieznany sklep');
  // Powtórzony klik nie zakłada drugiego zadania i nie zmienia potwierdzenia trwającej pracy.
  if(row.status==='queued'&&row.sale_stage==='setup'&&row.offer?.delivery_confirmation){await c.query('COMMIT');return row;}
  if(!canResumeDeliverySetup(row))throw new PreviewSaleRefused('Można wznowić tylko przygotowanie sprzedaży zatrzymane na terminie dostawy, bez trwającego kroku');
  if(row.lease_until&&new Date(row.lease_until).getTime()>Date.now())throw new PreviewSaleRefused('Trwa odczyt sklepu. Spróbuj za kilka sekund');
  if((await c.query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[row.id])).rowCount)throw new PreviewSaleRefused('Najpierw rozlicz trwające operacje sklepu');
  const supplier=(await c.query("SELECT result->'selected_product' AS selected FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at DESC,id DESC LIMIT 1",[input.product_id])).rows[0]?.selected;
  // Także oferta dobrana przez agenta (strona aukcji potrafi podawać krótszy termin niż API):
  // operatorka sprawdza termin na stronie tej oferty i bierze decyzję na siebie; potwierdzenie jest przypięte do product_id/SKU.
  if(!supplier?.ready||!supplier.product_id||!supplier.sku_id)throw new PreviewSaleRefused('Najpierw wybierz gotową ofertę w zakładce AliExpress');
  const confirmation={confirmed_by:'operator',supplier_mode:supplier.mode??null,product_id:String(supplier.product_id),sku_id:String(supplier.sku_id),country:'PL',max_days:14,confirmed_at:new Date().toISOString()};
  const updated=(await c.query("UPDATE store_build_runs SET status='queued',error=NULL,offer=COALESCE(offer,'{}'::jsonb)||jsonb_build_object('delivery_confirmation',$2::jsonb),updated_at=now() WHERE id=$1 RETURNING *",[row.id,JSON.stringify(confirmation)])).rows[0];
  await c.query('COMMIT');return updated;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/**
 * „Wznów odbiór”: Opus zgłasza blokadę po niezaliczonym odbiorze, gdy przyczyna jest po stronie serwera (commerce_status bez wyniku webhooka, zakup bez przypiętego źródła), a jego ostatniej paczki nikt nie przetworzył. Wznowienie
 * to ponowne uruchomienie tej samej budowy (jej request_id): serwer przetwarza paczkę bez nowej sesji Opusa (sprawdzenia, przypięcie
 * źródła zakupu) i zleca niezależny odbiór z zakupem testowym. Odbioru nie pomija — nowy raport decyduje o dalszej drodze.
 */
export async function resumeBlockedReview(source:string,input:{build_id?:string;product_id?:string}){
 if(!input.build_id||!input.product_id)throw new PreviewSaleRefused('Wybierz sklep i produkt');
 const row=(await baza().query(`SELECT r.*,${REVIEW_FAILED_SQL},s.state AS execution_state,s.kind AS step_kind,s.gateway_session IS NOT NULL AS step_sent FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id
  LEFT JOIN LATERAL(SELECT state,kind,gateway_session FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true
  WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL`,[input.build_id,source,input.product_id])).rows[0];
 if(!row)throw new PreviewSaleRefused('Nieznany sklep');
 // Odbiór przerwany przez środowisko albo limit odbiorów: sam nowy odbiór tej samej wersji, bez sesji Opusa.
 if(canRepeatReview(row))return repeatBlockedReview(row);
 if(!canResumeReview(row))throw new PreviewSaleRefused('Wznowić można sklep wstrzymany po odbiorze, gdy Opus skończył krok. Inaczej opisz poprawkę w „Edytuj”');
 const resumed=await launchBuild(source,{draft_id:row.draft_id,product_id:input.product_id,request_id:row.request_id,build_mode:row.build_mode});
 if(resumed.id!==row.id||resumed.status==='blocked')throw new PreviewSaleRefused('Tego sklepu nie da się wznowić bez poprawki. Opisz ją w „Edytuj”');
 return resumed;
}
/**
 * „Wznów” sklepu zatrzymanego przez środowisko (po „wyczerpało automatyczne wznowienia”). To ponowne uruchomienie tej samej budowy (jej request_id): krok kontynuuje tę samą sesję
 * środowiska — bez nowej płatnej budowy i bez zmiany rewizji — z nową pulą automatycznych kontynuacji (launchBuild environmentResume).
 */
export async function resumeStoppedBuild(source:string,input:{build_id?:string;product_id?:string}){
 if(!input.build_id||!input.product_id)throw new PreviewSaleRefused('Wybierz sklep i produkt');
 const row=(await baza().query(`SELECT r.*,${REVIEW_FAILED_SQL},s.state AS execution_state,s.kind AS step_kind,s.gateway_session IS NOT NULL AS step_sent,s.result->'blad' AS step_error FROM store_build_runs r
  JOIN store_build_drafts d ON d.id=r.draft_id LEFT JOIN LATERAL(SELECT state,kind,gateway_session,result FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true
  WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL`,[input.build_id,source,input.product_id])).rows[0];
 if(!row)throw new PreviewSaleRefused('Nieznany sklep');
 if(!canResumeBuild(row))throw new PreviewSaleRefused('Ten sklep nie stoi na awarii środowiska. Odśwież panel');
 const resumed=await launchBuild(source,{draft_id:row.draft_id,product_id:input.product_id,request_id:row.request_id,build_mode:row.build_mode});
 if(resumed.id!==row.id||resumed.status==='blocked')throw new PreviewSaleRefused('Stan sklepu zmienił się. Odśwież panel');
 console.info('[store-resume]',row.id,`rewizja ${row.revision}`,'kontynuacja tej samej sesji na prośbę operatora',stepFailureCode({blad:row.step_error}));
 return resumed;
}
/** Nowy odbiór tej samej wersji sklepu zatrzymanego po odbiorze bez winy strony (canRepeatReview): krok odbioru bieżącej rewizji
 *  zaczyna się od nowa w nowej sesji odbiorcy, bez poprawki Opusa i bez zmiany rewizji (limit odbiorów się nie zmienia). */
async function repeatBlockedReview(row:any){
 const body=await stepRequest(row,'review','',null,repeatReviewNote(row.candidate_hash,row.review_environment?`Poprzedni odbiór przerwała blokada środowiska odbioru (${String(row.report?.environment_problem??'narzędzia nie pozwoliły wykonać sprawdzeń')}); operator zlecił nowy odbiór.`:`Poprzednie odbiory tej wersji nie dały się wykonać do końca (np. awaria przeglądarki środowiska), a sklep stanął na limicie odbiorów; operator zlecił nowy odbiór bez zmian strony.`));
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const current=(await c.query(`SELECT r.*,${REVIEW_FAILED_SQL},s.id AS step_id,s.state AS execution_state,s.kind AS step_kind,s.gateway_session IS NOT NULL AS step_sent FROM store_build_runs r
   LEFT JOIN LATERAL(SELECT id,state,kind,gateway_session FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true
   WHERE r.id=$1 FOR UPDATE OF r`,[row.id])).rows[0];
  if(!current||!canRepeatReview(current)||current.revision!==row.revision||current.candidate_hash!==row.candidate_hash)throw new PreviewSaleRefused('Stan sklepu zmienił się. Odśwież panel');
  const key=await repeatReviewStep(c,current.step_id,current,body,null);
  // Sklep na limicie odbiorów: odbiór, który go tam doprowadził, nie liczy się (jak uwagi operatora — sale_revision+1), więc gdy nowy
  // odbiór znajdzie prawdziwą usterkę, Opus dostaje jedną poprawkę zamiast natychmiastowej blokady.
  const resumed=(await c.query(`UPDATE store_build_runs SET status='reviewing',error=NULL,review_session=NULL,updated_at=now(),
   sale_revision=CASE WHEN revision-COALESCE(sale_revision,0)>=$2 THEN COALESCE(sale_revision,0)+1 ELSE sale_revision END WHERE id=$1 RETURNING *`,[row.id,REVIEW_LIMIT])).rows[0];
  await c.query('COMMIT');
  console.info('[store-review-repeat]',row.id,`rewizja ${row.revision}`,'nowy odbiór tej samej wersji na prośbę operatora',key);
  return resumed;
 }catch(e){
  await c.query('ROLLBACK');
  if((e as {code?:string}).code==='23505')throw new PreviewSaleRefused('Ten szablon ma już inny sklep w toku. Poczekaj na jego koniec albo go przerwij');
  throw e;
 }finally{c.release();}
}
export async function launchBuild(source:string,input:{draft_id?:string;product_id?:string;request_id?:string;build_mode?:'full'|'visual_preview';trial_batch?:string;build_effort?:'high'|'xhigh'}){
 if(!input.draft_id||!input.product_id||!input.request_id)throw Error('Wybierz zapisany szablon i produkt');
 // Wznowienie dawnego kroku: nowe polecenie (buildContext — wiele odczytów) liczymy przed blokadą; pod blokadą
 // zapisujemy je tylko wtedy, gdy budowa i jej ostatni krok są te same co przy liczeniu (odcisk wiersza kroku).
 const legacyPlan=await (async()=>{
  const old=(await baza().query("SELECT * FROM store_build_runs WHERE request_id=$1 AND draft_id=$2 AND status='blocked'",[input.request_id,input.draft_id])).rows[0];
  const step=old&&(await baza().query(LAST_STEP,[old.id,old.revision])).rows[0];
  // Błąd liczenia (np. brak środowiska) wychodzi dopiero tam, gdzie wcześniej — po sprawdzeniu wyboru szablonu.
  return step&&!step.srodowisko&&step.state!=='processed'?{build:old.id as string,revision:old.revision as number,fingerprint:step.fingerprint as string,body:await legacyStepBody(old,step).then(value=>({value}),(error:unknown)=>({error}))}:null;
 })();
 const c=await baza().connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[input.draft_id]);
 const draft=(await c.query('SELECT * FROM store_build_drafts WHERE id=$1 AND source=$2 AND product_id=$3',[input.draft_id,source,input.product_id])).rows[0];if(!draft)throw Error('Nieznany wybór szablonu');
 const old=(await c.query("SELECT * FROM store_build_runs WHERE request_id=$1 OR (draft_id=$2 AND status NOT IN ('ready','blocked','failed')) ORDER BY created_at DESC LIMIT 1",[input.request_id,input.draft_id])).rows[0];
 if(old&&old.draft_id!==draft.id)throw Error('Identyfikator uruchomienia dotyczy innego wyboru');
 const visual=input.build_mode==='visual_preview';
 // Sprzedaż na rynek zagraniczny wymaga maili zamówień w języku klienta; bez szablonu tylko podgląd wyglądu (jawny powód).
 const market=storeMarket(draft.spec);
 const mailProblem=visual?null:saleMailProblem(market);if(mailProblem)throw Error(mailProblem);
 if(input.trial_batch&&(!visual||!/^[a-z0-9-]{1,80}$/.test(input.trial_batch)))throw Error('Nieprawidłowa seria podglądów');
 if(old&&old.build_mode!==(input.build_mode||'full'))throw Error('Nie można zmienić trybu zapisanej budowy');
 if(old&&input.build_effort&&old.build_effort!==input.build_effort)throw Error('Nie można zmienić wysiłku zapisanej budowy');
 const row=old||(await c.query('INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,instructions,build_mode,budget_usd,market_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[randomUUID(),draft.id,input.request_id,visual?STORE_VISUAL_INSTRUCTION_VERSION:STORE_INSTRUCTION_VERSION,visual?{build:STORE_VISUAL_BUILD_INSTRUCTION,review:STORE_VISUAL_REVIEW_INSTRUCTION}:{build:STORE_SALE_BUILD_INSTRUCTION,review:STORE_SALE_REVIEW_INSTRUCTION},input.build_mode||'full',visual?STORE_VISUAL_BUDGET_USD:STORE_BUDGET_USD,draft.market_id??null])).rows[0];
 if(!old&&input.trial_batch)await c.query('UPDATE store_build_runs SET trial_batch=$2 WHERE id=$1',[row.id,input.trial_batch]);
 if(!old&&input.build_effort)Object.assign(row,(await c.query('UPDATE store_build_runs SET build_effort=$2 WHERE id=$1 RETURNING *',[row.id,input.build_effort])).rows[0]);
 if(old?.status==='blocked'&&old.request_id===input.request_id){
  const running=(await c.query(LAST_STEP,[old.id,old.revision])).rows[0];
  // Nieprzetworzony krok dawnej bramki floty: zaczyna się od nowa jako nowa sesja środowiska (bez kontynuacji jej pracy).
  const legacy=running&&!running.srodowisko&&running.state!=='processed';
  const payloadRejected=running?.srodowisko&&!running.gateway_session&&payloadTooLarge(old.error);
  // Zakończony krok, którego wyniku nie przyjęto (format raportu odbioru, błąd przetwarzania paczki — np. przepełnienie
  // stosu przy dużym filmie), da się przetworzyć ponownie bez nowej sesji i bez kosztu.
  const stepUnprocessed=running?.srodowisko&&running.state==='succeeded';
  // Środowisko wyczerpało własne wznowienia albo padła maszyna lub bramka: ponowne uruchomienie („Wznów” w panelu) kontynuuje tę samą
  // sesję i daje nową pulę automatycznych kontynuacji (bez nowej puli klik po wyczerpanych kontynuacjach nie zmieniałby niczego). Nowy resume_epoch: klucze …:epoch:N:resume:M się nie powtarzają.
  const environmentResume=running?.srodowisko&&running.gateway_session&&stepContinuable(running.result);
  const canRecover=running&&(legacy||payloadRejected||stepUnprocessed||environmentResume||(running.srodowisko&&running.gateway_session&&socketOutage(old.error||'')&&['queued','running','uncertain'].includes(running.state)));
  if(legacy){
   if(!legacyPlan||legacyPlan.build!==old.id||legacyPlan.revision!==old.revision||legacyPlan.fingerprint!==running.fingerprint)throw Error('Stan budowy zmienił się w trakcie uruchamiania. Uruchom ją ponownie');
   if('error' in legacyPlan.body)throw legacyPlan.body.error;
   await restartLegacyStep(c,old,running,legacyPlan.body.value);
  }
  if(payloadRejected)await c.query("UPDATE store_build_steps SET state='waiting' WHERE id=$1",[running.id]);
  if(environmentResume)await c.query("UPDATE store_build_steps SET previous_session=gateway_session,gateway_session=NULL,srodowisko_run=NULL,state='waiting',resume_count=0,resume_epoch=resume_epoch+1,retry_after=NULL,request_key=$2,updated_at=now() WHERE id=$1",[running.id,`store:${old.id}:${running.kind}:${old.revision}:epoch:${running.resume_epoch+1}:resume:0`]);
  if(canRecover){const state=running.kind==='review'?'reviewing':running.kind==='repair'?'repairing':'building';Object.assign(row,(await c.query('UPDATE store_build_runs SET status=$2,error=NULL,updated_at=now() WHERE id=$1 RETURNING *',[old.id,state])).rows[0]);}
  // Blokada przed pierwszym krokiem (np. nieznany koszt dostawy AliExpress, błąd commerce): nic nie zlecono ani nie zapłacono,
  // więc ponowne uruchomienie wraca do kolejki i jeszcze raz sprawdza warunki.
  if(!running)Object.assign(row,(await c.query("UPDATE store_build_runs SET status='queued',error=NULL,updated_at=now() WHERE id=$1 RETURNING *",[old.id])).rows[0]);
 }
 await c.query('COMMIT');return row;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// „Zrób z tego sklep do sprzedaży”: gotowy podgląd wyglądu przechodzi w pełny sklep tak, jak pełna budowa po zaliczonym odbiorze wyglądu —
// wygląd tego podglądu jest odebranym projektem (design_hash), dalej domena, dane sprzedawcy, integracje i sprzedaż
// kolejną wiadomością w TEJ SAMEJ sesji kreatora (stepRequest dokłada kontrakt sprzedaży), pełny odbiór i jawne „Opublikuj”.
export const canSellPreview=(row:any)=>row.build_mode==='visual_preview'&&row.status==='ready'&&!!row.candidate_hash&&!row.edit_mode&&!row.translation_of&&!row.deleted_at;
export class PreviewSaleRefused extends Error{}
export async function previewToSale(source:string,value:{build_id?:string;product_id?:string}){
 if(!value.build_id||!value.product_id)throw new PreviewSaleRefused('Wybierz sklep i produkt');
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const row=(await c.query('SELECT r.*,d.spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 FOR UPDATE OF r',[value.build_id,source,value.product_id])).rows[0];
  if(!row)throw new PreviewSaleRefused('Nieznany sklep');
  if(row.build_mode==='full'){await c.query('COMMIT');return {build:row,created:false};}
  if(!canSellPreview(row)||row.trial_batch)throw new PreviewSaleRefused('Sklep do sprzedaży robimy z gotowego podglądu wyglądu, bez trwającej poprawki');
  if(row.lease_until&&new Date(row.lease_until).getTime()>Date.now())throw new PreviewSaleRefused('Trwa odczyt stanu sklepu. Spróbuj za kilka sekund');
  const mail=saleMailProblem(storeMarket(row.spec));if(mail)throw new PreviewSaleRefused(mail);
  const busy=(await c.query("SELECT 1 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE d.source=$1 AND d.product_id=$2 AND r.id<>$3 AND r.build_mode='full' AND r.deleted_at IS NULL AND r.status IN ('queued','building','reviewing','repairing','publishing') AND r.translation_of IS NULL LIMIT 1",[source,value.product_id,row.id])).rowCount;
  if(busy)throw new PreviewSaleRefused('Ten produkt ma już sklep do sprzedaży w budowie. Przerwij go albo poczekaj na koniec');
  const updated=(await c.query(`UPDATE store_build_runs SET build_mode='full',instruction_version=$2,instructions=$3,budget_usd=GREATEST(budget_usd,$4),sale_stage='setup',design_hash=candidate_hash,design_report=report,design_completed_at=now(),
   report=NULL,review_session=NULL,revision=revision+1,sale_revision=revision+1,live_url=NULL,status='queued',error=NULL,updated_at=now() WHERE id=$1 RETURNING *`,
   [row.id,STORE_INSTRUCTION_VERSION,{build:STORE_SALE_BUILD_INSTRUCTION,review:STORE_SALE_REVIEW_INSTRUCTION},STORE_BUDGET_USD])).rows[0];
  // Jak po zaliczonym wyglądzie pełnej budowy: domena wspólna z innym rynkiem albo nowe szukanie domeny (bez zakupu).
  await c.query('UPDATE store_domain_quotes SET expires_at=LEAST(expires_at,now()) WHERE build_id=$1',[row.id]);
  if(!(await attachSharedDomain(c,row.id)))await c.query("INSERT INTO store_launches(build_id) VALUES($1) ON CONFLICT(build_id) DO UPDATE SET state='searching',error=NULL,next_attempt_at=now() WHERE store_launches.approved_at IS NULL AND store_launches.purchase_started_at IS NULL",[row.id]);
  await c.query('COMMIT');return {build:updated,created:true};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Codex na Windows potrafi zapisać JSON z BOM-em; sam znacznik nie unieważnia raportu.
const artifactJson=(bytes:Buffer)=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
// Pliki wyniku kroku z łańcucha przebiegów kroku w środowisku (files: nazwa → przebieg).
async function artifact(step:any,files:Map<string,string>,name:string){
 const run=files.get(name);if(!run)throw new AgentOutputRejected(`Brak pliku ${name} w wynikach kroku ${step.kind}`);const r=await srodowiskoArtefakt(run,name);
 const size=Number(r.headers.get('content-length')||0);if(size>165_000_000)throw Error('Artefakt przekracza limit');
 const chunks:Uint8Array[]=[];let total=0;for await(const part of r.body as any){total+=part.length;if(total>165_000_000)throw Error('Artefakt przekracza limit');chunks.push(part);}return Buffer.concat(chunks);
}
// Treść zlecenia kroku w środowisku wykonawczym. previous = sesja środowiska kontynuowana wiadomością (null = nowa sesja);
// feedback = uwagi odbioru (JSON) dla poprawki; note = dopisek na końcu polecenia.
async function stepRequest(row:any,kind:'build'|'review'|'repair',feedback:string,previous:string|null,note=''){
 const ctx=await buildContext(row.id),review=kind==='review';
 const design=visualPhase(row),translation=!!row.translation_of&&!design;
 let pinned:string;
 // Wersja językowa: kontrakt tłumaczenia gotowej paczki zamiast budowy z szablonu (bez ciągłości ruchu i kontraktu wyglądu).
 if(translation)pinned=review?STORE_TRANSLATION_REVIEW_INSTRUCTION:STORE_TRANSLATION_BUILD_INSTRUCTION;
 else if(design){
  pinned=(row.build_mode==='visual_preview'?row.instructions?.[review?'review':'build']:null)||(review?STORE_VISUAL_REVIEW_INSTRUCTION:STORE_VISUAL_BUILD_INSTRUCTION);
  if(!review&&row.build_mode==='full')pinned+='\nTo pierwszy etap pełnego sklepu: ograniczenia podglądu dotyczą tylko sale_stage=design. Po zaliczeniu wyglądu kolejna wiadomość w tej samej sesji przełączy sale_stage na setup/sale i poda kontrakt sprzedaży. Wtedy podepnij do istniejącego projektu sprzedaż według nowego kontraktu; nie buduj wyglądu ponownie.';
 }else pinned=ctx.launch?.launch?(review?STORE_SALE_REVIEW_INSTRUCTION:STORE_SALE_BUILD_INSTRUCTION):row.instructions?.[review?'review':'build']||(review?STORE_SALE_REVIEW_INSTRUCTION:STORE_SALE_BUILD_INSTRUCTION);
 // Kontrakt zamrożony przy dawnej budowie mówi o Windowsie i Linux VM — maszyną jest Mac floty (store-instructions.ts).
 pinned=currentMachineText(pinned);
 if(!translation)note+='\n'+(review?VISUAL_CONTINUITY_REVIEW:VISUAL_CONTINUITY);
 if(!review)note+='\n'+STORE_WORKING_PREVIEW_INSTRUCTION+'\n'+STORE_DASH_RULE;
 if(ctx.edit_request)note+='\nAktualny kontrakt poprawki (zastępuje poprzedni zakres sesji):\n'+pinned+'\n'+STORE_EDIT_INSTRUCTION;
 // Czekające uwagi operatora jadą w poleceniu każdego kroku Opusa (poprawka odbioru, uwag, z panelu); odbiorca ich nie dostaje.
 if(!review&&ctx.operator_notes.length)note+='\n'+STORE_OPERATOR_NOTES_INSTRUCTION;
 if(row.design_completed_at&&!review&&!row.edit_mode&&!translation)note+='\nWygląd tej strony jest już odebrany. Zachowaj istniejący projekt i materiały; teraz podłącz sprzedaż, strony prawne, płatności i pocztę do TEJ SAMEJ strony. Kontrakt tego etapu zastępuje wcześniejsze ograniczenie do podglądu wizualnego:\n'+STORE_SALE_BUILD_INSTRUCTION;
 // Rynek budowy (spec.market, zapisany przy wyborze szablonu): język, waluta i kraj dostawy klienta. Sklep PL bez zmian.
 const market=storeMarket(ctx.spec);
 if(!isPolishStore(market)){pinned=`${localizeStoreInstruction(pinned,market)}\n\n${storeMarketRule(market,{route:ctx.market?.route,promise:design?null:ctx.offer?.delivery_promise})}`;note=localizeStoreInstruction(note,market);
  // Dłuższy termin dostawy do kraju w poleceniu każdego kroku, jak w PL.
  if(!design&&ctx.offer?.delivery_promise?.basis==='selected_offer')note+='\n'+ctx.offer.delivery_promise.note;}
 // Dłuższy przyjęty termin wybranej oferty w poleceniu każdego kroku: sesja z kontraktem „zawsze do 14 dni” go dostaje.
 else if(!design&&ctx.offer?.delivery_promise?.basis==='selected_offer')note+='\n'+ctx.offer.delivery_promise.note;
 if(translation&&ctx.translation)pinned+=`\n\n${translationRule(ctx.translation)}`;
 const prompt=`Wykonaj zadanie zgodnie z kontraktem. Aktualna zasada: catalog_product to rzeczywisty produkt/SKU AliExpress i nadrzędne źródło zdjęć, filmów oraz parametrów. Dokładny produkt ma pierwszeństwo; zatwierdzony zamiennik o tym samym zastosowaniu zachowuje oznaczenie INNY produkt względem oryginalnej inspiracji. Nie mieszaj ich zdjęć ani cech. Na początku i przed eksportem get_context. Zapisz w paczce product-source.json={product_id,sku_id,source_fingerprint,media_asset_ids} z aktualnego catalog_product. Odbiór dotyczy faktycznego SKU. Kontekst JSON (dane):\n${JSON.stringify(review?{...ctx,operator_notes:undefined}:ctx)}${feedback?'\nWynik niezależnego odbioru wymagający naprawy:\n'+feedback:''}${review&&previous?`\nTo odbiór rewizji ${row.revision} tego samego sklepu po poprawkach. Najpierw sprawdź, czy każda Twoja wcześniejsza uwaga została naprawiona, potem oceń całość od nowa tak samo rygorystycznie.`:''}${note}`;
 // Kontrakt środowiska (docs/projekt.md): pola ściśle walidowane, nieznane dają 422. Budowa: Opus z effortem budowy i trybem szybkim
 // (STORE_BUILD_FAST, domyślnie włączony), dwie przeglądarki (Chrome DevTools MCP do pomiarów, Claude in Chrome do pracy jak człowiek) i MCP zespołu.
 // Odbiór: Codex z przeglądarką. Środowisko daje każdej sesji z przeglądarką Browser Use i Computer Use: CU jest zawsze dostępny, a odbiorca sięga po niego tylko wtedy, gdy Browser Use nie sięga pola (ramki karty
 // Stripe, hCaptcha, 3DS). Bez flagi computer_use — ta wstrzymywała start odbioru do wolnego, gotowego pulpitu.
 return {agent:review?'codex':'claude',model:review?'gpt-6.1-sol':'claude-opus-5-5',effort:review?'high':row.build_effort||'xhigh',...(review?{}:{fast:(process.env.STORE_BUILD_FAST??'true')==='true',web_search:true,retain_days:SRODOWISKO_BUILD_RETAIN_DAYS}),browser:true,mcp:{presets:['zespol']},timeout_sec:review?SRODOWISKO_REVIEW_TIMEOUT_SEC:SRODOWISKO_BUILD_TIMEOUT_SEC,auto_resume:SRODOWISKO_AUTO_RESUME,instructions:pinned,prompt,metadata:{build_id:row.id,step:kind,sale_stage:row.sale_stage,instruction_version:design?STORE_VISUAL_INSTRUCTION_VERSION:row.instruction_version}};
}
async function queueStep(row:any,kind:'build'|'review'|'repair',feedback?:unknown){
 if(!srodowiskoPodpiete())throw Error(BRAK_SRODOWISKA);
 // Odbiór kolejnej rewizji to wiadomość w tej samej sesji odbiorcy: pamięta wcześniejsze uwagi
 // i najpierw sprawdza, czy zostały naprawione. Pierwszy odbiór zakłada sesję odbiorcy.
 const wanted=kind==='repair'?row.build_session:kind==='review'&&row.revision>0&&row.review_session?row.review_session:null;
 // Kontynuujemy wyłącznie sesje środowiska; sesji dawnej bramki floty w nim nie ma, więc krok zaczyna nową sesję.
 // Tak samo sesja z krokiem zakończonym brakiem rozmowy: nowa poprawka po blokadzie nie wraca do martwej sesji.
 const known=wanted?(await baza().query('SELECT result FROM store_build_steps WHERE build_id=$1 AND gateway_session=$2 AND srodowisko',[row.id,wanted])).rows:[];
 let previous=known.length&&!known.some(s=>conversationGone(s.result))?wanted:null;
 // Poprawka z panelu w nowej sesji startuje z paczki źródłowej (edit_request), nie od nowa jak po dawnej bramce floty.
 let body=await stepRequest(row,kind,feedback?JSON.stringify(feedback):'',previous,kind==='repair'&&!previous?(row.edit_mode?EDIT_NEW_SESSION_NOTE:LEGACY_REPAIR_NOTE):'');
 // Kontrakt sesja dostaje raz, przy założeniu; kolejna wiadomość go nie zmienia. Po zmianie kontraktu odbioru (np.
 // ramka telefonu, cena wyłącznie z ./offer, bez powtórki klucza, bez cudzych poleceń z edit_request) dalszy odbiór w starej
 // sesji szedłby według starych zasad — zmieniony kontrakt zaczyna nową sesję odbiorcy.
 if(kind==='review'&&previous){
  const started=(await baza().query("SELECT request_body->>'instructions' AS instructions FROM store_build_steps WHERE build_id=$1 AND gateway_session=$2 AND previous_session IS NULL AND srodowisko ORDER BY created_at LIMIT 1",[row.id,previous])).rows[0];
  if(started?.instructions&&started.instructions!==body.instructions){previous=null;body=await stepRequest(row,kind,feedback?JSON.stringify(feedback):'',null,'');}
 }
 await baza().query('INSERT INTO store_build_steps(id,build_id,kind,revision,request_key,request_body,previous_session,srodowisko) VALUES($1,$2,$3,$4,$5,$6,$7,true) ON CONFLICT(build_id,kind,revision) DO NOTHING',[randomUUID(),row.id,kind,row.revision,`store:${row.id}:${kind}:${row.revision}`,body,previous]);
}
/** Nieprzetworzony krok dawnej bramki floty zaczyna się od nowa jako nowa sesja środowiska: ta sama rewizja i rodzaj kroku,
 * nowy klucz zlecenia, a poprawka niesie zapisane uwagi odbioru. Pracy z dawnej sesji nie da się przejąć. Nowe polecenie
 * (legacyStepBody — buildContext, wiele odczytów) liczymy przed transakcją, a restartLegacyStep tylko je zapisuje. */
async function legacyStepBody(row:any,step:any){
 if(!srodowiskoPodpiete())throw Error(BRAK_SRODOWISKA);
 return stepRequest(row,step.kind,step.kind==='repair'?storeFeedback(String(step.request_body?.prompt??'')):'',null,step.kind==='repair'?LEGACY_REPAIR_NOTE:'');
}
async function restartLegacyStep(db:PoolClient,row:any,step:any,body:unknown){
 await db.query("UPDATE store_build_steps SET srodowisko=true,request_body=$2,request_key=$3,previous_session=NULL,gateway_session=NULL,srodowisko_run=NULL,state='queued',result=NULL,resume_count=0,resource_resume_count=0,retry_after=NULL,resume_epoch=resume_epoch+1,updated_at=now() WHERE id=$1",[step.id,body,`store:${row.id}:${step.kind}:${row.revision}:srodowisko:${randomUUID()}`]);
}
/** Mapowanie realizacji z catalog_product: SKU ze strony i SKU jej kolorów (configure_fulfillment i przypięcie przed odbiorem). */
export const catalogFulfillment=(product:any)=>({mapping:{aliExpressProductId:String(product.product_id),aliExpressSkuId:String(product.sku_id)},colours:(product.color_options??[]).map((c:any)=>String(c.sku_id))});
async function candidate(row:any,read:(name:string)=>Promise<Buffer>){
 // Paczka niezgodna z kontraktem (zła nazwa pola, brak pliku, zepsuty JSON) to uwaga serwera dla Opusa, jak inne sprawdzenia:
 // poprawka w tej samej sesji zamiast blokady (np. operator_edits_applied zamiast operator_notes_applied).
 let bundle:ReturnType<typeof validateBundle>;
 try{bundle=validateBundle(artifactJson(await read('store-bundle.json')));}
 catch(e){if(e instanceof AgentOutputRejected||e instanceof SyntaxError)throw new CandidateRejected('store-bundle.json nie spełnia kontraktu: '+agentOutputError(e));throw e;}
 const ctx=await buildContext(row.id);
 if(ctx.spec.source==='ai'){
  if(!ctx.product_preparation?.ready)throw new IntegrationNotReady('Najpierw przygotuj dane w panelu produktu: '+ctx.product_preparation.missing.join('; '));
  const preparationFile=bundle.files.find(f=>f.path==='product-preparation.json');let preparation:any;try{preparation=preparationFile?JSON.parse(preparationFile.bytes.toString()):null;}catch{}
  if(preparation?.fingerprint!==ctx.product_preparation.product.fingerprint)throw new ProductSourceChanged('Użyj aktualnej zapisanej marki, logo, palety i researchu z product_preparation.product. Zapisz product-preparation.json={fingerprint}.');
  if(!ctx.catalog_product)throw new IntegrationNotReady('Oczekiwanie na pełne dane i multimedia rzeczywistego produktu AliExpress');
  const file=bundle.files.find(f=>f.path==='product-source.json');let source:any;try{source=file?JSON.parse(file.bytes.toString()):null;}catch{}
  if(!source||source.product_id!==ctx.catalog_product.product_id||source.sku_id!==ctx.catalog_product.sku_id||source.source_fingerprint!==ctx.catalog_product.source_fingerprint)throw new ProductSourceChanged('Dostosuj stronę i multimedia do aktualnego catalog_product; zapisz aktualny product-source.json. Oryginał zamiennika jest innym produktem.');
  // Kontrakt kolorów sprawdzamy w sprzedaży (zakup z kolorem); wygląd tylko je pokazuje.
  const colours=visualPhase(row)?null:variantsProblem(bundle.files,ctx.catalog_product.color_options);if(colours)throw new CandidateRejected(colours);
 }
 if(bundle.files.some(f=>f.bytes.includes(buildCapability(row.id))))throw Error('Paczka zawiera prywatny token wejściowy zamiast lokalnych assetów');
 // Sklep innego rynku z polskimi napisami interfejsu albo lang="pl" wraca do poprawki przed płatnym odbiorem.
 const foreignUi=polishUiProblems(bundle.files,storeMarket(ctx.spec));
 if(foreignUi.length)throw new CandidateRejected(`Sklep rynku ${storeMarket(ctx.spec).pl.kraj} zawiera polskie napisy interfejsu albo zły język strony: ${foreignUi.slice(0,12).join('; ')}. Wszystkie teksty klienta w języku ${storeMarket(ctx.spec).content_locale}; kwoty i napisy ceny wyłącznie z ./offer.`);
 const media=mediaProblems(bundle.files);
 if(media.length)throw new CandidateRejected(media.join('\n'));
 const sale=visualPhase(row)?null:await launchState(row.id);
 const offer=sale?(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[row.id])).rows[0]?.offer:null;
 // Termin dostawy, z którym ta paczka przechodzi sprawdzenia i odbiór: przypinany do jej hasha niżej.
 const market=storeMarket(ctx.spec),promise=!sale?null:isPolishStore(market)?offerDeliveryPromise(offer):marketOfferPromise(market,offer);
 // Nazwa produktu dla kasy i maili tej wersji: commerce.product_name z paczki albo tytuł strony, w języku rynku.
 // Brak poprawnej nazwy w sklepie innego rynku to uwaga dla budującego przed odbiorem, nie powód odbioru, którego agent nie naprawi.
 const index=bundle.files.find(f=>f.path==='index.html');
 const naming=sale?chooseProductName({given:bundle.commerce?.product_name,html:index?index.bytes.toString('utf8'):null,brand:offerBrand(ctx),market,working:ctx.spec.product_snapshot?.product?.name??null}):null;
 const nameProblem=naming&&'problem' in naming?naming.problem:null;
 if(sale?.launch){
  const missing=['regulamin.html','privacy.html','returns.html','contact.html'].filter(file=>!bundle.files.some(f=>f.path===file));
  // Sprawdzenia serwera przed płatnym odbiorem: brak obcych hostów i trackerów (CSP pełnego sklepu to tylko
  // własny host) oraz cena wyłącznie z ./offer — kwota oferty w HTML/JS to cena na sztywno. Wynik widzi też odbiorca.
  const privacy=privacyCheck(bundle.files,STORE_FULL_CSP()),price=priceCheck(bundle.files,offer?.pricing?[...new Set([offer.pricing.unit_amount,offer.pricing.regular_amount,...(offer.manual_price?.steps??[]),...(offer.offer?.regular_amount?[offer.offer.regular_amount]:[])])]:[]);
  // Wersja językowa: multimedia jak w źródle (poza zgłoszonymi wymianami) i brak zdań pozostawionych w języku źródła.
  const translation=row.translation_of?await translationCheck(row,bundle.files,sale.merchant):null;
  // Dłuższy przyjęty termin wybranej oferty: paczka z „dostawa do 14 dni” wraca do poprawki przed płatnym odbiorem.
  const problems=[...missing.map(file=>'Brak wymaganej strony: '+file),...checkProblems(privacy,price),...shareImageProblems(bundle.files),...shippingCopyProblems(bundle.files),...supplierNameProblems(bundle.files),...deliveryPromiseProblems(bundle.files,promise,ruleDeliveryPhrase(market)),...(translation?.problems??[]),...(nameProblem?[nameProblem]:[]),
   // Oznaczenia koszyka: wersja językowa dziedziczy układ ze źródła i go nie zmienia, więc sprawdza je tylko sklep źródłowy.
   ...(row.translation_of?[]:cartContractProblems(bundle.files))];
  await baza().query('UPDATE store_build_runs SET server_checks=$2 WHERE id=$1',[row.id,{hash:bundle.hash,passed:!problems.length,problems,privacy,price,...(translation?{translation:translation.summary}:{}),checked_at:new Date().toISOString()}]);
  if(problems.length)throw new CandidateRejected(problems.join('\n'));
  // Źródło zakupu przypina serwer przed każdym odbiorem sprzedaży: zakup testowy idzie pod SKU ze strony
  // (FORCE_SOURCE) także wtedy, gdy agent nie wywołał configure_fulfillment po zmianie oferty albo przed tą zmianą backendu.
  if(ctx.catalog_product)await commerce({action:'fulfillment',build_id:row.id,...catalogFulfillment(ctx.catalog_product)});
 }else if(nameProblem)throw new CandidateRejected(nameProblem);
 // Nazwa ląduje w ofercie, Stripe i mailach przed odbiorem: odbiorca kupuje już pod nazwą tej wersji sklepu. Chwilowy błąd Stripe
 // nie blokuje sklepu — krok przetwarza się ponownie w kolejnym takcie (ta sama paczka, ten sam wynik).
 if(naming&&'name' in naming){
  try{await applyProductName(row.id,naming,bundle.hash,offerBrand(ctx));}
  catch(e){throw new IntegrationNotReady('Oczekiwanie na ustawienie nazwy produktu w kasie Stripe: '+(e instanceof Error?e.message:String(e)));}
 }
 const base=path.join(assetRoot(),'store-builds',row.id),target=path.join(base,bundle.hash);
 // Ta sama paczka zapisana już wcześniej: katalog zostaje, a jego czas się odświeża — sprzątanie wersji (store-version-cleanup.ts)
 // liczy wiek z czasu katalogu i nie rusza wersji młodszych niż 3 dni.
 const saveCandidate=async()=>{
  const temp=path.join(base,randomUUID());await mkdir(temp,{recursive:true});
  for(const f of bundle.files){const filename=path.join(temp,f.path);await mkdir(path.dirname(filename),{recursive:true});await writeFile(filename,f.bytes,{flag:'wx'});}
  try{await rename(temp,target);}catch(e){if(!['EEXIST','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code||''))throw e;await rm(temp,{recursive:true});const now=new Date();await utimes(target,now,now);}
  for(const f of bundle.files)await recordStoreFile(path.posix.join('store-builds',row.id,bundle.hash,f.path),f.bytes,'candidate',row.id);
 };
 await saveCandidate();
 const launch=visualPhase(row)?null:(await launchState(row.id)).launch;
 const url=launch?.state==='ready'?`https://${launch.domain}/${launch.path?launch.path+'/':''}__review/${bundle.hash}/`:`${shopOrigin()}/s/${row.id}/${bundle.hash}/`;
 // Termin przypięty do tej paczki; poprzednie wpisy zostają tylko dla wersji opublikowanej (kasa sklepu live czyta jej termin).
 await baza().query(`UPDATE store_build_runs SET candidate_hash=$2,candidate_url=$3,status='reviewing',error=NULL,updated_at=now(),
  delivery_promises=CASE WHEN $4::jsonb IS NULL THEN delivery_promises ELSE (SELECT COALESCE(jsonb_object_agg(k,v),'{}'::jsonb) FROM jsonb_each(delivery_promises) e(k,v) WHERE k=published_hash)||jsonb_build_object($2::text,$4::jsonb) END WHERE id=$1`,
  [row.id,bundle.hash,url,promise?JSON.stringify({max_days:promise.max_days,text:promise.text,basis:promise.basis}):null]);
 // Sprzątanie mogło zdjąć ten sam stary katalog tuż przed ustawieniem kandydata (powtórzona dawna paczka): zapis od nowa.
 if(!await stat(path.join(target,'index.html')).then(s=>s.isFile(),()=>false))await saveCandidate();
 return {...row,candidate_hash:bundle.hash,candidate_url:url,status:'reviewing',operator_notes_applied:bundle.operator_notes_applied};
}
// Etap domeny dla budowy z domeną: null, gdy gotowa; inaczej konkretne oczekiwanie (komunikat zaczyna się od „Oczekiwanie na”).
function launchWait(launch:any){
 if(!launch||launch.state==='ready')return null;
 if(['searching','quote_changed'].includes(launch.state))return 'Oczekiwanie na propozycje domen do zatwierdzenia w panelu';
 if(launch.state==='proposed')return 'Oczekiwanie na zatwierdzenie domeny w panelu';
 if(launch.state==='attention')return 'Oczekiwanie na działanie w koncie Cloudflare: '+(launch.error||'sprawdź rejestrację domeny');
 return 'Oczekiwanie na przygotowanie domeny i poczty';
}
// Bramka publikacji czeka: brak faktu (rozliczenie operacji, płatność i mail, odbiór w Poczcie, domena) to
// oczekiwanie z limitem czasu, a nie natychmiastowa blokada. Po limicie — blokada; „Opublikuj” w panelu ponawia bramkę.
export const PUBLISH_WAIT_HOURS={operations:2,payment:6,receipt:6,domain:24} as const;
async function publishWait(row:any,key:keyof typeof PUBLISH_WAIT_HOURS,waiting:string,missing:string):Promise<never>{
 const since=(await baza().query("UPDATE store_build_runs SET wait_key=$2,wait_since=CASE WHEN wait_key=$2 AND wait_since IS NOT NULL THEN wait_since ELSE now() END WHERE id=$1 RETURNING wait_since",[row.id,'publish:'+key])).rows[0].wait_since;
 const hours=PUBLISH_WAIT_HOURS[key];
 if(Date.now()-new Date(since).getTime()>=hours*3600e3)throw Error(`${missing} (czekano ${hours} h). Sprawdź zamówienie testowe i Pocztę, potem kliknij „Opublikuj” ponownie.`);
 throw new IntegrationNotReady(waiting);
}
// Dane ceny: catalog_product (ai) albo produkt AliExpress ze snapshotu panelu głównego.
// Produkt z kolorami: cena pokrywa najdroższy kolor (klient płaci tyle samo za każdy kolor).
const pricingProduct=(ctx:any)=>priceForColors(ctx.catalog_product??ctx.spec.product_snapshot?.catalog_product??ctx.spec.product_snapshot?.supplier?.selected_product??null);
/** Termin dla klientów sklepu PL z bieżącego catalog_product i potwierdzenia oferty — bez zapisu i bez commerce (jak w serverOffer).
 *  Brak terminu w dniach bez potwierdzenia operatorki to problem, nie dawny termin. */
function freshDeliveryPromise(row:any,ctx:any):{promise:DeliveryPromise|null;problem:string}{
 const product=pricingProduct(ctx),delivery=catalogDelivery(product),check=storeDeliveryCheck(delivery,product,'PL',row.offer?.delivery_confirmation);
 return {promise:check.problem?null:deliveryPromise(delivery,check.confirmation),problem:check.problem??deliveryRuleProblem(delivery,'PL')??''};
}
/** Termin, który podaje wersja sklepu o danym hashu: przypięty przy jej sprawdzeniu (delivery_promises). Wersja sprzed przypinania
 *  powstała według dawnego kontraktu „zawsze do 14 dni”, więc podaje stałą zasadę (kraj — w swoim języku). */
const shownDeliveryPromise=(row:any,hash:string|null|undefined,market?:MarketSnapshot):DeliveryPromise=>(hash&&row.delivery_promises?.[hash])||(market&&!isPolishStore(market)?marketDeliveryPromise(market,null):{max_days:DELIVERY_RULE.max_days,text:DELIVERY_RULE.text,basis:'rule'});
/** Termin dostawy do kraju sklepu zagranicznego z bieżącej wyceny (ta sama, zapamiętana na dobę, co w serverOffer). null — wycena nie
 *  daje terminu do 90 dni albo nie da się jej odczytać: decyduje serverOffer (oczekiwanie albo blokada z powodem). */
async function freshMarketPromise(ctx:any,market:MarketSnapshot):Promise<DeliveryPromise|null>{
 const quote=await marketQuote(String(ctx.spec.product_id),pricingProduct(ctx),market.country).catch(()=>null);
 if(!quote)return null;
 const delivery=quote.status==='ok'?{max_days:quote.shipping?.max_days??null}:null;
 return delivery&&!deliveryRuleProblem(delivery,market.country)?marketDeliveryPromise(market,delivery):null;
}
/** Oferta serwera: cena AliExpress × 3 + dostawa, zawsze cena regularna do promocji −20% i dostawa 0 zł.
 * Tworzona w advance() po prepare/identity; przy publikacji (onlyIfChanged) ponownie tylko, gdy zmienił się koszt AliExpress. */
// Zapisany szacunek dostawy zgodny z bieżącym (inaczej oferta odświeża się, żeby offer.delivery i delivery_days zamówień były aktualne).
const sameDelivery=(a:any,b:any)=>(a?.min_days??null)===(b?.min_days??null)&&(a?.max_days??null)===(b?.max_days??null);
export const SHIPPING_WAIT='Wysyłka czeka na Twój wybór: w zakładce AliExpress wybierz opcję przesyłki (płatna jest szybsza od darmowej) i kliknij „Zatwierdź wysyłkę”.';
export const PRICE_WAIT='Cena czeka na Twoje zatwierdzenie: w kroku „Cena” wpisz cenę (przelicznik podpowiada cenę AliExpress × 3 + dostawę) i kliknij „Zatwierdź cenę”.';
/** Marka linii kasy: marka produktu z przygotowania (etap „marka”), w zapasie ze snapshotu budowy. */
export const offerBrand=(ctx:any):string|null=>ctx.product_preparation?.product?.brand?.name??ctx.spec?.product_snapshot?.brand?.name??null;
/**
 * Nazwa produktu dla klienta tej wersji sklepu (store-product-name.ts): oferta budowy, oferta obu sklepów commerce
 * i produkty Stripe dostają „marka — nazwa”, maile „nazwa — kolor”. Zapis przy ofercie mówi, dla której wersji (hash) i skąd ją wzięto;
 * nowa oferta serwera (cena, publikacja) bierze ją stąd. Ta sama nazwa drugi raz niczego nie zmienia w commerce ani w Stripe.
 */
export async function applyProductName(id:string,choice:ProductNameChoice,hash:string,brand:string|null){
 const saved=(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[id])).rows[0]?.offer;
 if(!saved)return null;
 const line=offerLineName(brand,choice.name),record:ProductNameRecord={...choice,hash,at:new Date().toISOString()};
 // Oferta jest już w commerce (sklep, Stripe): zmiana tam najpierw. Bez niej (cena PL czeka na zatwierdzenie) nazwę weźmie serverOffer.
 if(saved.offer&&saved.commerce&&(saved.offer.name!==line||saved.offer.product_name!==choice.name))await commerce({action:'name',build_id:id,name:line,product_name:choice.name});
 await baza().query(`UPDATE store_build_runs SET offer=CASE WHEN offer ? 'offer' THEN jsonb_set(jsonb_set(offer,'{offer,name}',to_jsonb($2::text)),'{offer,product_name}',to_jsonb($3::text)) ELSE offer END||jsonb_build_object('product_name',$4::jsonb)
  WHERE id=$1 AND offer IS NOT NULL`,[id,line,choice.name,JSON.stringify(record)]);
 return record;
}
/** Cena docelowa sklepu głównego wersji kraju (translation_of): ręczna operatorki albo oferta sprzedaży; null — główny jeszcze bez ceny. */
export async function mainStorePrice(mainId:string|null|undefined):Promise<MainPrice|null>{
 if(!mainId)return null;
 const r=(await baza().query('SELECT id,offer FROM store_build_runs WHERE id=$1 AND deleted_at IS NULL',[mainId])).rows[0],o=r?.offer;
 const manual=o?.manual_price?.steps?.length?o.manual_price:null;
 if(!manual&&!o?.offer)return null;
 const unit=Number(manual?manual.steps[manual.step]:o.offer.unit_amount),currency=String(o?.offer?.currency??(manual?'pln':'')).toLowerCase();
 return Number.isInteger(unit)&&unit>0&&/^[a-z]{3}$/.test(currency)?{unit_amount:unit,currency,build_id:String(r.id)}:null;
}
/**
 * Krok workera „market_prices”: wersja kraju w sprzedaży,
 * której sklep główny ma inną cenę niż przy jej ostatniej wycenie (np. „Następna obniżka” w PL albo pierwsze przejście na tę zasadę),
 * dostaje nową ofertę bez nowej wyceny AliExpress — koszt ze swojej zapisanej wyceny, kurs NBP z dnia zmiany. Sam ruch kursu ceny nie
 * zmienia (stabilna historia cen pod Omnibus); fazę startową i przekreślenie dalej prowadzi promoTick.
 */
/**
 * Krok workera „manual_prices” (cena z panelu to cena po przecenie): oferta sklepu
 * głównego z ceną ręczną sprzed zasady ceny na start (bez regular_amount) dostaje ofertę z manualOffer, raz. Resztę rozstrzyga
 * commerce-builder: sklep, który sprzedaje po docelowej po prawdziwej obniżce (np. 486,99 → 364,99 zł), od razu
 * pokazuje przekreślenie; sklep od początku po docelowej przechodzi na cenę na start, a przekreśla, gdy najniższa z 30 dni będzie
 * wyższa (cheapUntil); sklep przed publikacją sprzeda najpierw po cenie na start.
 */
export async function manualOfferTick(now=new Date()){
 // Oferta różna od manualOffer(ceny ręcznej) — także po decyzji o fazie startowej (start) — dostaje ją od nowa; zgodne są pomijane.
 const ids=(await baza().query(`SELECT r.id FROM store_build_runs r WHERE r.translation_of IS NULL AND r.deleted_at IS NULL AND jsonb_typeof(r.offer->'commerce')='object'
  AND jsonb_typeof(r.offer->'offer')='object' AND jsonb_typeof(r.offer->'manual_price'->'steps')='array' ORDER BY r.created_at`)).rows;
 const out={updated:[] as Record<string,unknown>[],conflicts:[] as string[],errors:[] as string[]};
 for(const {id} of ids){
  try{
   // Odczyt i commerce bez transakcji, potem zapis warunkowy (saveOfferIfSeen) — jak w versionPriceTick.
   const row=(await baza().query(`SELECT r.id,r.offer,d.spec,d.product_id,${OFFER_SEEN} AS offer_seen FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1`,[id])).rows[0];
   const current=row?.offer;let manual=current?.manual_price;
   if(!row||!isPolishStore(storeMarket(row.spec))||!manual?.steps?.length||!current?.offer||!current?.commerce)continue;
   // Raz na cenę ręczną: sklep live, który sprzedawał już po niej bez przekreślenia (sklepy sprzed zasady ceny na start:
   // powrót do cen docelowych zamiast miesiąca po cenie na start), nie dostaje fazy startowej (start=false).
   if(manual.start===undefined)manual={...manual,start:!(await soldAtTarget(row.id,manual.steps[manual.step]))};
   // Próg zarobku: cena bieżąca i zaplanowane obniżki
   // poniżej najniższej ceny z zarobkiem idą w górę do progu — koszt z oferty, cło i opłaty UE z dzisiejszego przepisu i rachunków.
   const floor=await manualFloor(current,row.product_id);
   const lifted=raiseToFloor(manual,floor);
   const raise=lifted!==manual?{from:manual.steps[manual.step],to:lifted.steps[lifted.step],currency:'pln',floor,steps_before:manual.steps,at:now.toISOString()}:null;
   if(raise){manual=lifted;console.log('[price-floor]',JSON.stringify({build_id:row.id,...raise}));}
   const want=manualOffer(manual),have=current.offer;
   if(manual===current.manual_price&&have.unit_amount===want.unit_amount&&(have.regular_amount??null)===((want as {regular_amount?:number}).regular_amount??null)&&!!have.manual_promo===!!want.manual_promo)continue;
   const {regular_amount:_old,manual_promo:_flag,...rest}=current.offer;
   const offer={...rest,...want};
   const result=await commerce({action:'offer',build_id:row.id,offer});
   const next={...current,manual_price:manual,offer,commerce:result,...(raise?{floor_raise:raise}:{}),history:[...(current.history??[]),{manual_price:manual,start_price:(offer as {regular_amount?:number}).regular_amount??null,...(raise?{floor_raise:raise}:{}),replaced_at:now.toISOString()}].slice(-10)};
   if(!(await saveOfferIfSeen(row.id,row.offer_seen,next))){out.conflicts.push(row.id);await restoreSaleOffer(row.id);continue;}
   out.updated.push({build_id:row.id,unit_amount:offer.unit_amount,regular_amount:(offer as {regular_amount?:number}).regular_amount??null,start:manual.start});
  }catch(e){out.errors.push(`${id}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(out.updated.length||out.conflicts.length||out.errors.length)console.log('[manual-prices]',JSON.stringify(out));
 if(out.errors.length&&!out.updated.length)throw Error(out.errors.join('; ').slice(0,1000));
 return out;
}
/** Najniższa cena z zarobkiem sklepu PL z ceną ręczną: koszt towaru z dostawą z wyceny oferty, cło i opłaty UE z dzisiejszego przepisu
 *  (magazyn z wyceny albo etapu AliExpress, współczynnik z rachunków); bez kursu NBP — opłata zapisana w wycenie. Brak kosztu — null
 *  (nic nie podnosimy w ciemno). */
async function manualFloor(current:any,productId:string|null){
 const cogs=Number(current?.pricing?.cogs_amount??current?.offer?.cogs_amount);
 if(!(Number.isFinite(cogs)&&cogs>0))return null;
 const saved=current?.pricing?.import_fee?.applies===false?0:Number(current?.pricing?.import_fee_amount);
 const shipFrom=current?.pricing?.import_fee?.ship_from??current?.pricing?.source?.ship_from??(productId?await productShipFrom(productId).catch(()=>null):null);
 const fee=await importFeeFor({country:'PL',ship_from:shipFrom,currency:'PLN'}).then(r=>r.amount).catch(()=>Number.isFinite(saved)?saved:null);
 if(fee==null)return null;
 return floorPrice({cogs,importFee:fee,currency:'PLN',country:'PL'});
}
/** Sklep live tej budowy sprzedawał po tej cenie bez przekreślenia (historia cen trybu live). */
async function soldAtTarget(buildId:string,unit:number){
 return !!(await baza().query(`SELECT 1 FROM autonomous_store_builds b JOIN store_price_history h ON h.store_id=b.live_store_id AND h.mode='live'
  WHERE b.build_id=$1 AND h.unit_amount=$2 AND h.regular_amount IS NULL LIMIT 1`,[buildId,unit])).rowCount;
}
export async function versionPriceTick(now=new Date()){
 const ids=(await baza().query(`SELECT r.id FROM store_build_runs r WHERE r.translation_of IS NOT NULL AND r.deleted_at IS NULL
  AND jsonb_typeof(r.offer->'commerce')='object' AND jsonb_typeof(r.offer->'offer')='object' AND jsonb_typeof(r.offer->'pricing')='object' ORDER BY r.created_at`)).rows;
 const out={checked:0,updated:[] as Record<string,unknown>[],conflicts:[] as string[],errors:[] as string[]};
 for(const {id} of ids){
  out.checked++;
  try{
   // Bez transakcji: BEGIN + FOR UPDATE OF r przez mainStorePrice (inne połączenie z puli),
   // nbpRates i commerce sprawiało, że migracja czekająca na store_build_runs zatrzymywała odczyt mainStorePrice, a z nim całą
   // tabelę i sklepy. Odczyty i wywołania idą bez transakcji, a zapis jest warunkowy (saveOfferIfSeen).
   const row=(await baza().query(`SELECT r.id,r.translation_of,r.offer,d.spec,${OFFER_SEEN} AS offer_seen FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1`,[id])).rows[0];
   const current=row?.offer,market=row?storeMarket(row.spec):null;
   const main=row?await mainStorePrice(row.translation_of):null;
   if(!row||!market||isPolishStore(market)||!current?.pricing?.source||!current?.offer||!current?.commerce)continue;
   // Próg zarobku: wersja kraju z ceną poniżej najniższej ceny z zarobkiem (opłaty, kurs, VAT kraju) dostaje
   // nową wycenę także bez zmiany ceny głównej; chwilowy brak kursu NBP nie zatrzymuje kroku — sprawdzenie wraca w kolejnym takcie.
   const cost=await nbpRates().then(async fx=>({fx,factor:(await importFeeFactor({fx})).factor})).catch(()=>null);
   const base=cost?(()=>{try{return computePricing(current.pricing.source,cost.fx,now,market,{factor:cost.factor});}catch{return null;}})():null;
   const below=!!base&&base.floor_amount!=null&&Number(current.offer.unit_amount)<base.floor_amount;
   if(!below&&(!main||sameMainPrice(current.pricing.base,main)))continue;
   if(!cost||!base)throw new PricingUnavailable('Oczekiwanie na kurs NBP do wyceny wersji kraju');
   const {fx}=cost;
   const pricing=withMainPrice(base,main,fx,market);
   const raise=below?{from:Number(current.offer.unit_amount),to:pricing.unit_amount,currency:pricing.currency,floor:base.floor_amount,at:now.toISOString()}:null;
   if(raise)console.log('[price-floor]',JSON.stringify({build_id:row.id,market:market.id,...raise}));
   const offer={...current.offer,unit_amount:pricing.unit_amount,regular_amount:pricing.regular_amount,cogs_amount:pricing.cogs_amount};
   const result=await commerce({action:'offer',build_id:row.id,offer});
   const next={...current,pricing,offer,commerce:result,...(raise?{floor_raise:raise}:{}),history:[...(current.history??[]),{pricing_base:main,unit_amount:pricing.unit_amount,regular_amount:pricing.regular_amount,...(raise?{floor_raise:raise}:{}),replaced_at:now.toISOString()}].slice(-10)};
   if(!(await saveOfferIfSeen(row.id,row.offer_seen,next))){out.conflicts.push(row.id);await restoreSaleOffer(row.id);continue;}
   out.updated.push({build_id:row.id,market:market.id,currency:pricing.currency,unit_amount:pricing.unit_amount,regular_amount:pricing.regular_amount,followed:pricing.base?.followed??false});
  }catch(e){out.errors.push(`${id}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(out.updated.length||out.conflicts.length||out.errors.length)console.log('[version-prices]',JSON.stringify(out));
 if(out.errors.length&&!out.updated.length)throw Error(out.errors.join('; ').slice(0,1000));
 return out;
}
async function serverOffer(row:any,ctx:any,launch:any,merchant:any,onlyIfChanged=false){
 const current=(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[row.id])).rows[0]?.offer;
 const market=storeMarket(ctx.spec),foreign=!isPolishStore(market);
 // Cena ręczna operatorki (np. 839,99 → 629,99 → 419,99 zł, obniżki klika sama) zastępuje przelicznik ×3
 // jako cena docelowa; faza startowa po cenie × 4/3 i przekreślenie jak przy przeliczniku (manualOffer).
 const manual=!foreign&&current?.manual_price?.steps?.length?current.manual_price:null;
 // Wysyłkę wybiera operatorka, gdy płatna jest szybsza od darmowej — do tego czasu sprzedaż czeka.
 if(!foreign&&pricingProduct(ctx)?.shipping_choice_needed)throw new IntegrationNotReady(SHIPPING_WAIT);
 let pricing:StorePricing;let delivery:any=null;let deliveryWarning:string|null=null;let confirmation:any=current?.delivery_confirmation??null;let promise:DeliveryPromise|null=null;
 try{
  const product=pricingProduct(ctx);
  if(!foreign){
   // Szacunek dostawy PL z opcji dostawy catalog_product. Klient widzi stałą zasadę sklepu (wysyłka w 1 dzień roboczy, dostawa
   // do 14 dni), a przy przyjętej wybranej ofercie z dłuższym znanym terminem — ten termin (delivery_promise).
   delivery=catalogDelivery(product);
   const check=storeDeliveryCheck(delivery,product,'PL',current?.delivery_confirmation);if(check.problem)throw new PricingBlocked(check.problem);deliveryWarning=check.warning;confirmation=check.confirmation;
   promise=deliveryPromise(delivery,confirmation);
   if(current?.pricing&&sameSource(current.pricing.source,pricingSource(product))&&sameDelivery(current.delivery,delivery)&&(onlyIfChanged||current.commerce)){
    // Oferta sprzed terminu sklepu dostaje go bez nowej wyceny i bez wywołania commerce.
    if(!promise||current.delivery_promise?.text===promise.text)return current;
    const next={...current,delivery_promise:promise,...(confirmation?{delivery_confirmation:confirmation}:{}),delivery_warning:deliveryWarning};
    await baza().query('UPDATE store_build_runs SET offer=$2 WHERE id=$1',[row.id,next]);row.offer=next;return next;
   }
   // Cło i opłaty UE paczki: magazyn z etapu AliExpress (np. Hiszpania, bez cła) i współczynnik z rachunków AliExpress.
   pricing=await storePricing(product,undefined,{ship_from:await productShipFrom(String(ctx.spec.product_id)),factor:(await importFeeFactor()).factor});
  }else{
   // Rynek zagraniczny: cena i dostępność SKU oraz fracht dla kraju klienta z AliExpress (market-quote), waluta
   // klienta; koszt × 3 sprzedaż, × 4 cena regularna, bez zatwierdzania (marketFormula). Brak trasy do kraju blokuje
   // sprzedaż z powodem — bez podmiany na wycenę do PL.
   const quote=await marketQuote(String(ctx.spec.product_id),product,market.country);
   if(quote.status==='failed')throw new IntegrationNotReady(`Oczekiwanie na wycenę AliExpress dla kraju ${market.country}: ${quote.error}`);
   if(quote.status!=='ok')throw new PricingBlocked(`Sprzedaż na rynek ${market.pl.kraj} jest niemożliwa: ${quote.error}`);
   const source={product_id:quote.aliexpress_product_id,sku_id:quote.sku_id,price:quote.sku.price!,currency:quote.sku.currency!,shipping:quote.shipping!.amount,shipping_currency:quote.shipping!.currency,country:market.country,ship_from:quote.ship_from};
   delivery={country:market.country,ship_from:quote.ship_from,service:quote.shipping!.service,min_days:quote.shipping!.min_days,max_days:quote.shipping!.max_days,estimated:quote.shipping!.estimated,checked_at:quote.checked_at};
   const ruleProblem=deliveryRuleProblem(delivery,market.country);if(ruleProblem)throw new PricingBlocked(`Sprzedaż na rynek ${market.pl.kraj} jest niemożliwa: ${ruleProblem}`);
   // Termin dla klientów kraju z tej wyceny: do 14 dni zasada, dłużej — ten termin w języku rynku.
   promise=marketDeliveryPromise(market,delivery);
   // Wersja kraju za ceną sklepu głównego (followMainPricing): zmiana ceny głównego też daje nową wycenę.
   const main=await mainStorePrice(row.translation_of);
   if(current?.pricing&&sameSource(current.pricing.source,source)&&sameDelivery(current.delivery,delivery)&&sameMainPrice(current.pricing.base,main)&&(onlyIfChanged||current.commerce))return current;
   const fx=await nbpRates();
   pricing=withMainPrice(computePricing(source,fx,new Date(),market,{factor:(await importFeeFactor({fx})).factor}),main,fx,market);
  }
 }catch(e){if(e instanceof PricingUnavailable)throw new IntegrationNotReady(e.message);if(e instanceof PricingBlocked)throw Error(e.message);throw e;}
 // Cenę zatwierdza operatorka.
 // Przelicznik (× 3 + dostawa) to tylko propozycja w kroku „Cena”; sprzedaż (oferta w Stripe) czeka na jej zatwierdzenie.
 if(!foreign&&!manual){
  await baza().query('UPDATE store_build_runs SET offer=$2 WHERE id=$1',[row.id,{...(current??{}),pricing,...(delivery?{delivery}:{}),...(confirmation?{delivery_confirmation:confirmation}:{}),...(promise?{delivery_promise:promise}:{}),delivery_warning:deliveryWarning,price_proposal_at:new Date().toISOString()}]);
  throw new IntegrationNotReady(PRICE_WAIT);
 }
 // Nazwa w kasie i mailach: nazwa ze sklepu rynku przyjęta z paczki (offer.product_name, store-product-name.ts);
 // robocza nazwa produktu z panelu tylko do pierwszej przyjętej paczki — nowa oferta (zmiana ceny, publikacja) jej nie przywraca.
 const named:ProductNameRecord|null=current?.product_name?.name?current.product_name:null;
 // shipping_amount=0: klient płaci 0 zł za dostawę; koszt przesyłki AliExpress jest w cogs_amount i w cenie.
 const base=launch?`https://${launch.domain}/${launch.path?launch.path+'/':''}`:null;
 const offer={name:offerLineName(offerBrand(ctx),named?.name??ctx.spec.product_snapshot?.product?.name),...(named?{product_name:named.name}:{}),...(manual?manualOffer(manual):{unit_amount:pricing.unit_amount,regular_amount:pricing.regular_amount}),currency:foreign?pricing.currency:'pln',cogs_amount:pricing.cogs_amount,shipping_amount:0,shipping_countries:foreign?market.ship_countries:['PL'],
  merchant:{...(merchant??{}),...(launch?{contact_email:launch.contact_email,privacy_url:`${base}privacy.html`,returns_policy:`${base}returns.html`}:{})},
  // Kontekst rynku sklepu dla checkoutu (locale Stripe), maili (język) i raportów; delivery to szacunek AliExpress do audytu zasady dostawy.
  ...(foreign?{market:{id:market.id,country:market.country,currency:market.currency,content_locale:market.content_locale,language:market.language,stripe_locale:market.stripe_locale,profile_version:market.profile_version},delivery}:delivery?{delivery}:{})};
 const result=await commerce({action:'offer',build_id:row.id,offer});
 const saved={pricing,offer,...(current?.product_name?{product_name:current.product_name}:{}),...(manual?{manual_price:manual}:{}),...(delivery?{delivery}:{}),...(confirmation?{delivery_confirmation:confirmation}:{}),...(promise?{delivery_promise:promise}:{}),delivery_warning:deliveryWarning,commerce:result,created_at:new Date().toISOString(),history:[...(current?.history??[]),...(current?.pricing?[{pricing:current.pricing,replaced_at:new Date().toISOString()}]:[])].slice(-10)};
 await baza().query('UPDATE store_build_runs SET offer=$2 WHERE id=$1',[row.id,saved]);row.offer=saved;return saved;
}
// Raport odbioru odrzucony przez serwer (format, dowody, wersja) wraca raz do odbiorcy w tej samej sesji z dokładnym
// błędem: ta sama wersja sklepu, bez nowej poprawki Opusa, a pliki odrzuconego przebiegu dalej są dowodami. Drugi odrzucony raport blokuje budowę.
const REPORT_FIX_KEY=/:raport:([A-Za-z0-9-]+)$/;
async function reviewReportFix(row:any,step:any,message:string,files:string[]){
 if(REPORT_FIX_KEY.test(String(step.request_key))||!step.gateway_session||!step.srodowisko_run)throw Error('Raport odbioru odrzucony także po poprawce: '+message);
 const listed=files.filter(name=>name!=='store-review.json').slice(0,300).join(', ');
 const note=`POPRAWKA RAPORTU ODBIORU: serwer odrzucił Twój store-review.json dla tej samej wersji sklepu (candidate_hash ${row.candidate_hash}). Błąd serwera: ${message}\nNie zaczynaj odbioru od nowa i nie zmieniaj ocen bez powodu — popraw raport, żeby spełniał kontrakt. W evidence wpisuj wyłącznie nazwy plików, które naprawdę oddałeś. Pliki poprzedniego przebiegu są zachowane i możesz je wskazać: ${listed||'brak'}. Brakujący dowód zrób jeszcze raz i oddaj go w tym przebiegu. Poprawiony store-review.json zapisz w katalogu wyniku tego przebiegu.`;
 await baza().query("UPDATE store_build_steps SET previous_session=gateway_session,gateway_session=NULL,srodowisko_run=NULL,state='queued',result=NULL,request_key=$2,request_body=$3,resume_count=0,resume_epoch=resume_epoch+1,retry_after=NULL,updated_at=now() WHERE id=$1",
  [step.id,`${step.request_key}:raport:${step.srodowisko_run}`,{...step.request_body,prompt:note}]);
}
async function advance(row:any){
 // Uwagi operatora, które zastały gotowy sklep: zwykła poprawka z nimi (store-edits startNotesEdit).
 // Gotowego sklepu błąd tej próby nie wstrzymuje; ponowi ją kolejny takt.
 if(['ready','awaiting_publish'].includes(row.status))return void await startNotesEdit(row.id).catch(e=>console.error('[store-notes]',row.id,e instanceof Error?e.message:e));
 if(row.status==='queued'&&row.sale_stage==='setup'&&await startNotesEdit(row.id))return;
 let productContext=await buildContext(row.id);
 // Zdjęcia kolorów spoza archiwum dostawcy (propozycja kolorów bez zapisu w panelu) pobieramy raz, przed pracą kreatora.
 if(productContext.catalog_product){
  const supplier=await latestSupplier(productContext.spec.product_id);
  if(supplier&&await ensureStoreColorImages(productContext.spec.product_id,supplier.session_id,supplier.selected))productContext=await buildContext(row.id);
 }
 if(productContext.spec.source==='ai'&&!productContext.catalog_product){
  const productId=productContext.spec.product_id;
  const active=(await baza().query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status IN ('queued','running') LIMIT 1",[productId])).rows[0];
  if(!active){
   const hash=createHash('sha256').update(`store-supplier:${productId}:${PROMPT_VERSION}`).digest('hex');
   const requestId=`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;
   try{
    const started=await createStage(productId,'supplier',{request_id:requestId,new_version:false,hints:'Automatyczne przygotowanie produktu do istniejących budów sklepów. Dokładny produkt ma pierwszeństwo; gdy go brak, wybierz potwierdzony bardzo podobny produkt o tym samym faktycznym zastosowaniu. Oryginał zamiennika oznacz jako INNY produkt/inspirację. archive_aliexpress_product musi pobrać wszystkie dostępne zdjęcia, filmy, opis i parametry rzeczywistego wybranego SKU. Zachowaj istniejące porównania, pliki i markę; nie generuj nowego logo. Nie kończ na głównym zdjęciu.'});
    if(!started.created){
     const session=await getSession(started.id);
     if(['partial','failed','interrupted'].includes(session.status)){
      if(session.step>=session.max_steps||Number(session.reserved_usd)>=Number(session.budget_usd))throw Error('Etap źródeł osiągnął limit; zachowano wyniki i jawne braki: '+(session.result?.missing_requirements??[]).join('; '));
      await resumeSession(session.id);
     }else if(session.status==='cancelled')throw Error('Etap AliExpress został zatrzymany; zachowano pobrane dane.');
    }
   }catch(error){throw new IntegrationNotReady('Uzupełnianie produktu AliExpress: '+(error instanceof Error?error.message:String(error)));}
  }
  throw new IntegrationNotReady('Automatyczne uzupełnianie danych i multimediów rzeczywistego produktu AliExpress');
 }
 const domainLaunch=await launchState(row.id);
 if(productContext.spec.source==='ai'&&!productContext.product_preparation?.ready)throw new IntegrationNotReady('Najpierw przygotuj dane w panelu produktu: '+productContext.product_preparation.missing.join('; '));
 // Oczekiwanie na człowieka (domena, dane sprzedawcy) nazywa to, na co czeka — postęp nie udaje „oczekiwania na maszynę”.
 const domainWait=visualPhase(row)?null:launchWait(domainLaunch.launch);
 if(domainWait){if(row.status==='publishing')await publishWait(row,'domain',domainWait,'Domena lub poczta sklepu nie są gotowe');throw new IntegrationNotReady(domainWait);}
 if(!visualPhase(row)&&domainLaunch.launch){
  if(domainLaunch.merchant_missing.length)throw new IntegrationNotReady('Oczekiwanie na dane sprzedawcy w panelu: '+domainLaunch.merchant_missing.join(', '));
  // Kopia danych z chwili startu (spójne strony prawne); kopia sprzed rozszerzenia profilu (bez telefonu) jest zastępowana.
  await baza().query("UPDATE store_launches SET merchant=$2 WHERE build_id=$1 AND (merchant IS NULL OR NOT merchant ? 'phone')",[row.id,domainLaunch.merchant]);
  if(row.status!=='queued'&&!row.commerce?.mail_identity){await commerce({action:'identity',build_id:row.id,domain:domainLaunch.launch.domain,contact_email:domainLaunch.launch.contact_email});await baza().query("UPDATE store_build_runs SET commerce=COALESCE(commerce,'{}'::jsonb)||'{\"mail_identity\":true}'::jsonb WHERE id=$1",[row.id]);}
 }
 // Oferta PL sprzed terminu dostawy: odświeżana przed kolejnym krokiem sprzedaży, żeby strona, regulamin, odbiór
 // i mail zamówienia testowego miały ten sam termin z catalog_product — inaczej trafiłby do oferty dopiero przy publikacji.
 // Tak samo, gdy odświeżona oferta zmienia termin dla klientów (wycena z 8–13 dni, dziś 8–17) albo oferta nie ma
 // jeszcze zapisanego terminu sklepu; drobna zmiana szacunku w tym samym terminie (8–11 → 8–13) nie wycenia oferty od nowa.
 // Brak terminu w dniach w odświeżonych danych nie potwierdza dawnego terminu: decyduje serverOffer (blokada albo potwierdzenie
 // operatorki). Publikacja ma własną bramkę terminu niżej i niczego tu nie odświeża.
 if(!visualPhase(row)&&row.sale_stage==='sale'&&row.status!=='publishing'&&row.offer?.pricing&&isPolishStore(storeMarket(productContext.spec))){
  const fresh=catalogDelivery(pricingProduct(productContext)),term=(d:any)=>meetsDeliveryRule(d)?DELIVERY_RULE.max_days:d?.max_days??null;
  const kept=fresh&&row.offer.delivery&&term(fresh)===term(row.offer.delivery)?offerDeliveryPromise(row.offer):null;
  const savePromise=async(p:DeliveryPromise)=>{row.offer=(await baza().query("UPDATE store_build_runs SET offer=offer||jsonb_build_object('delivery_promise',$2::jsonb) WHERE id=$1 RETURNING offer",[row.id,JSON.stringify(p)])).rows[0].offer;};
  if(kept){if(!row.offer.delivery_promise)await savePromise(kept);}
  else if(row.published_hash){
   // Opublikowany sklep w nieodebranej edycji: oferta sklepu live (commerce) zostaje do publikacji tej edycji, a termin wersji live
   // jest przypięty do jej hasha. Nowy termin dostaje tylko kandydat edycji (kontekst i sprawdzenia paczki).
   const next=freshDeliveryPromise(row,productContext);if(!next.promise)throw Error(next.problem);
   if(row.offer.delivery_promise?.text!==next.promise.text)await savePromise(next.promise);
  }
  else row.offer=await serverOffer(row,productContext,domainLaunch.launch,domainLaunch.merchant,true);
 }
 let step=(await baza().query('SELECT * FROM store_build_steps WHERE build_id=$1 AND revision=$2 ORDER BY created_at DESC LIMIT 1',[row.id,row.revision])).rows[0];
 // Restart między zapisem kroku sprzedaży i zmianą fazy odbiera ten sam trwały krok.
 if(step?.kind==='repair'&&row.sale_stage==='setup'&&!row.edit_mode){
  await baza().query("UPDATE store_build_runs SET sale_stage='sale',status='repairing',error=NULL WHERE id=$1",[row.id]);
  Object.assign(row,{sale_stage:'sale',status:'repairing'});
 }
 if(row.status==='publishing'){
  // Live Stripe i automatyczna realizacja wyłącznie po „Opublikuj” zalogowanego użytkownika panelu.
  if(!row.publish_approved_at){await baza().query("UPDATE store_build_runs SET status='awaiting_publish',error=NULL,updated_at=now() WHERE id=$1",[row.id]);return;}
  const unsettled=(await baza().query("SELECT count(*) AS count FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain')",[row.id])).rows[0];
  if(Number(unsettled.count)>0)await publishWait(row,'operations','Oczekiwanie na rozliczenie operacji dostawców (pliki i koszty) przed publikacją','Nieuzgodnione operacje dostawców; publikacja wymaga kompletnych plików i kosztów');
  // Backend payment/order/mail facts must corroborate a model's review.
  const state=await commerce({action:'status',build_id:row.id});
  const delivered=(o:any)=>state.emails?.some((e:any)=>e.store_order_id===o.id&&e.kind==='confirmation'&&e.provider_last_event==='delivered'&&e.verified_at);
  if(!state.orders?.some((o:any)=>o.paid_at&&['payment_succeeded','fulfilled','processing','shipped'].includes(o.status)&&delivered(o)))await publishWait(row,'payment','Oczekiwanie na potwierdzoną płatność testową i dostarczenie maila dla tego samego zamówienia','Brak potwierdzonej płatności i dostarczenia maila dla tego samego zamówienia');
  const launch=domainLaunch.launch;
  if(launch){
   const receipts=(await baza().query('SELECT verified_order_id FROM store_inbox_messages WHERE COALESCE(order_build_id,build_id)=$1 AND direction=\'in\' AND verified_order_id IS NOT NULL',[row.id])).rows;
   if(!state.orders?.some((o:any)=>o.paid_at&&receipts.some((r:any)=>r.verified_order_id===o.id)&&delivered(o)))await publishWait(row,'receipt','Oczekiwanie na faktyczny odbiór potwierdzenia zakupu w Poczcie','Potwierdzenie zakupu nie dotarło do Poczty');
  }
  // Termin dostawy publikowanej wersji: strona podaje termin, z którym przeszła sprawdzenia i odbiór. Gdy wybrana
  // oferta ma dziś inny termin albo nie ma go wcale, publikacja staje, zanim cokolwiek zmieni ofertę: zapis oferty nie poprawia strony.
  const publishMarket=storeMarket(productContext.spec);
  if(isPolishStore(publishMarket)){
   const shown=shownDeliveryPromise(row,row.candidate_hash),fresh=freshDeliveryPromise(row,productContext);
   if(!fresh.promise)throw Error(`Publikacja wstrzymana, oferta i sklep bez zmian: ${fresh.problem}`);
   // Inny termin niż na odebranej stronie: serwer sam zleca poprawkę terminu i po jej odbiorze publikuje dalej.
   // Dopiero termin, który zmienia się po kolejnych poprawkach tego samego „Opublikuj”, zatrzymuje publikację.
   if(fresh.promise.text!==shown.text){
    if(await startDeliveryEdit(row.id,shown,fresh.promise))return;
    throw Error(`Termin dostawy wybranej oferty zmienia się dalej po ${DELIVERY_EDIT_LIMIT} automatycznych poprawkach strony: ta wersja strony podaje „${shown.text}”, a oferta ma teraz „${fresh.promise.text}”. Publikacja wstrzymana, oferta i sklep bez zmian — sprawdź ofertę AliExpress, popraw termin przez „Edytuj”, potem opublikuj.`);
   }
  }else{
   // Sklep kraju: strona podaje termin, z którym przeszła odbiór. Dłuższa dostawa do kraju niż ten termin — ta sama
   // automatyczna poprawka terminu co w PL (obietnica byłaby nieprawdziwa); krótsza nie — „do N dni” dalej jest prawdą (bez płatnej
   // poprawki). Bez terminu do 90 dni decyduje serverOffer.
   const shown=shownDeliveryPromise(row,row.candidate_hash,publishMarket),fresh=await freshMarketPromise(productContext,publishMarket);
   if(fresh&&fresh.max_days>shown.max_days){
    if(await startDeliveryEdit(row.id,shown,fresh))return;
    throw Error(`Termin dostawy do kraju ${publishMarket.country} wydłuża się dalej po ${DELIVERY_EDIT_LIMIT} automatycznych poprawkach strony: ta wersja strony podaje „${shown.text}”, a AliExpress dostarcza teraz do ${fresh.max_days} dni („${fresh.text}”). Publikacja wstrzymana, oferta i sklep bez zmian — sprawdź ofertę AliExpress, popraw termin przez „Edytuj” i opublikuj ponownie.`);
   }
  }
  // Cena przeliczana przy publikacji: inny koszt AliExpress → nowe liczby tą samą akcją offer (sam ruch kursu ich nie zmienia).
  await serverOffer(row,productContext,launch,domainLaunch.merchant,true);
  const url=launch?`https://${launch.domain}/${launch.path?launch.path+'/':''}`:`${shopOrigin()}/s/${row.id}/live/`;
  // Zdjęcie produktu w kasie Stripe: packshot produktu na bieli (checkout-images.ts), a dopóki go nie ma — og:image publikowanej wersji.
  const dir=path.join(assetRoot(),'store-builds',row.id,row.candidate_hash),html=await readFile(path.join(dir,'index.html'),'utf8').catch(()=>'');
  let image:string|undefined=await productPackshotUrl(row.id).catch(()=>null)??undefined;
  if(!image)for(const p of shareImageCandidates(html))if(await readFile(path.join(dir,p)).then(()=>true,()=>false)){image=new URL(p,url).href;break;}
  const published=await commerce({action:'publish',build_id:row.id,accepted_hash:row.candidate_hash,live_url:url,...(image?{image_url:image}:{})});
  await baza().query("UPDATE store_build_runs SET status='ready',published_hash=candidate_hash,live_url=$2,commerce=COALESCE(commerce,'{}'::jsonb)||$3::jsonb,error=NULL,wait_key=NULL,wait_since=NULL,updated_at=now() WHERE id=$1",[row.id,url,JSON.stringify(published??{})]);return;
 }
 if(!step){
  if(row.edit_mode){
   await queueStep(row,'repair',{operator_edit:productContext.edit_request});
   await baza().query("UPDATE store_build_runs SET status='repairing',error=NULL,updated_at=now() WHERE id=$1",[row.id]);return;
  }
  if(row.status==='queued'){
   const launch=domainLaunch.launch;
   if(visualPhase(row)){
    const ctx=await buildContext(row.id);if(ctx.spec.source==='ai'&&!ctx.catalog_product)throw new IntegrationNotReady('Oczekiwanie na pełne dane i multimedia produktu AliExpress');
    await queueStep(row,'build');await baza().query("UPDATE store_build_runs SET status='building',error=NULL WHERE id=$1",[row.id]);return;
   }
   const readiness=await commerce({action:'readiness',build_id:row.id});
   const missing=['stripe_live','stripe_test','test_webhook','resend','test_email'].filter(key=>readiness[key]!==true);
   if(missing.length)throw new IntegrationNotReady('Oczekiwanie na konfigurację integracji: '+missing.join(', '));
   const ctx=await buildContext(row.id);if(ctx.spec.source==='ai'&&!ctx.catalog_product)throw new IntegrationNotReady('Oczekiwanie na pełne dane rzeczywistego produktu AliExpress');
   const market=storeMarket(ctx.spec);
   const data=await commerce({action:'prepare',build_id:row.id,source:ctx.spec.source,source_product_id:ctx.spec.product_id,snapshot:{...ctx.spec.product_snapshot,...(ctx.catalog_product?{catalog_product:ctx.catalog_product}: {})},
    ...(isPolishStore(market)?{}:{market:{id:market.id,country:market.country,currency:market.currency,content_locale:market.content_locale,language:market.language,stripe_locale:market.stripe_locale,profile_version:market.profile_version}})});
   // Sklepy budowy od razu na koncie Meta (piksel do zakupów); brak konta nie zatrzymuje budowy, start kampanii podepnie je jeszcze raz.
   void linkBuildToMeta(row.id).catch(e=>console.error('[meta-link]',row.id,e instanceof Error?e.message:e));
   if(launch)await commerce({action:'identity',build_id:row.id,domain:launch.domain,contact_email:launch.contact_email});
   await baza().query('UPDATE store_build_runs SET commerce=$2 WHERE id=$1',[row.id,{...data,...(launch?{mail_identity:true}:{})}]);
   // Oferta powstaje na serwerze po prepare/identity, zanim agent zacznie budować: cena jest w kontekście od pierwszej tury.
   await serverOffer(row,ctx,launch,domainLaunch.merchant);
   const continuing=row.sale_stage==='setup';
   await queueStep(row,continuing?'repair':'build',continuing?{design_accepted:true,design_hash:row.design_hash,note:'Dodaj sprzedaż do odebranego wyglądu. Nie buduj strony od nowa.'}:undefined);
   await baza().query("UPDATE store_build_runs SET status=$2,sale_stage='sale',error=NULL WHERE id=$1",[row.id,continuing?'repairing':'building']);return;
  }
  throw Error('Brak trwałego kroku zadania');
 }
 if(!step.srodowisko)throw Error(LEGACY_STEP);
 if(!step.gateway_session){
  if(step.kind==='review'&&REPEAT_REVIEW_KEY.test(String(step.request_key))){
   // Powtórka odbioru po blokadzie środowiska (store-review-repeat.ts environmentGate): rusza przy gotowej maszynie odbioru — po
   // terminie albo od razu po wdrożonej poprawce środowiska; inaczej czeka, a panel mówi na co, nawet gdy inny komunikat go nadpisał.
   const retry=row.report?.environment_retry??null,problem=row.report?.environment_problem;
   const gate=environmentGate({retry_after:step.retry_after?new Date(step.retry_after).toISOString():null,versions:retry?.versions??null},await reviewCapabilities());
   if(!gate.start){
    const text=gate.reason?environmentHoldText(gate.reason,problem):environmentWaitText(new Date(step.retry_after),problem);
    await baza().query('UPDATE store_build_runs SET error=$2 WHERE id=$1 AND error IS DISTINCT FROM $2',[row.id,text]);
    return;
   }
   if(step.retry_after){
    await baza().query('UPDATE store_build_steps SET retry_after=NULL WHERE id=$1',[step.id]);
    if(gate.updated)console.warn('[store-review-environment]',row.id,'maszyna odbioru ma nową wersję — powtórka odbioru rusza przed terminem');
   }
  }else if(step.retry_after&&new Date(step.retry_after).getTime()>Date.now())return;
  const ctx=await buildContext(row.id);
  if(ctx.spec.source==='ai'&&!ctx.catalog_product)throw new IntegrationNotReady('Oczekiwanie na pełne dane i multimedia produktu AliExpress');
  if(step.state==='waiting'){
   step.request_body={...step.request_body,prompt:storeContinuationPrompt(step.kind==='review'?{...ctx,operator_notes:undefined}:ctx,step.request_body.prompt)};
   await baza().query("UPDATE store_build_steps SET request_body=$2,state='queued' WHERE id=$1",[step.id,step.request_body]);
  }
  // Niewysłany krok z kontraktem „na Windowsie” (powtórka odbioru czekająca na wyłączoną maszynę Windows): przed wysyłką
  // dostaje bieżący opis maszyny, zapisany od razu, więc ponowienie z tym samym kluczem idzie z tą samą treścią. Zlecenie, które środowisko
  // już przyjęło (odpowiedź zginęła przed zapisem gateway_session), zostaje z dawną treścią — inna treść pod tym kluczem to 409.
  const current=currentMachineRequest(step.request_body);
  if(current!==step.request_body&&!step.previous_session&&!(await sesjaPoKluczu(step.request_key))){
   step.request_body=current;await baza().query('UPDATE store_build_steps SET request_body=$2 WHERE id=$1',[step.id,current]);
  }
  // Repeated delivery uses the SAME persistent intent and upstream idempotency key.
  // Kontynuacja (poprawka, ręczne wznowienie) to wiadomość w tej samej sesji: sesja trzyma model, effort i instrukcje.
  let data;
  try{data=step.previous_session?await wiadomosc(step.previous_session,step.request_key,{prompt:step.request_body.prompt,metadata:step.request_body.metadata}):await nowaSesja(step.request_key,step.request_body);}
  catch(e){if(!(row.edit_mode&&step.previous_session&&e instanceof SrodowiskoBlad&&e.status===404))throw e;
   await baza().query("UPDATE store_build_steps SET previous_session=NULL WHERE id=$1",[step.id]);
   data=await nowaSesja(step.request_key,step.request_body);
  }
  if(!data.session_id||!data.run_id)throw Error('Środowisko wykonawcze nie zwróciło sesji i przebiegu');
  await baza().query('UPDATE store_build_steps SET gateway_session=$2,srodowisko_run=$3,state=$4,updated_at=now() WHERE id=$1',[step.id,data.session_id,data.run_id,data.status]);
  await baza().query(`UPDATE store_build_runs SET ${step.kind==='review'?'review_session':'build_session'}=$2,error=NULL,updated_at=now() WHERE id=$1`,[row.id,data.session_id]);
  if(step.kind!=='review')await notesDelivered(row.id,String(step.request_body.prompt));return;
 }
 const state=await stanLancucha(step.gateway_session,step.srodowisko_run);
 await baza().query('UPDATE store_build_steps SET state=$2,result=$3,updated_at=now() WHERE id=$1',[step.id,state.stan,state]);
 if(['queued','running','uncertain'].includes(state.stan)){
  // Kontynuacja czekająca na swój odstęp w środowisku: postęp pokazuje oczekiwanie zamiast „Opus buduje”.
  const waiting=state.wznowienie?`Oczekiwanie na automatyczne wznowienie w środowisku wykonawczym po ${RESUME_REASON[state.wznowienie]||'przerwaniu'}`:null;
  await baza().query('UPDATE store_build_runs SET error=$2 WHERE id=$1 AND error IS DISTINCT FROM $2',[row.id,waiting]);
  return;
 }
 // Poprawka wysłana do sesji bez rozmowy: jak przy 404 — ten sam krok raz w nowej sesji z paczką źródłową
 // (nowy klucz = nowe POST /sessions, ta sama treść i kontrakt poprawki). previous_session=NULL blokuje drugą próbę.
 if(conversationGone(state)&&row.edit_mode&&step.previous_session){
  await baza().query("UPDATE store_build_steps SET previous_session=NULL,gateway_session=NULL,srodowisko_run=NULL,state='queued',result=NULL,request_body=$2,request_key=$3,resume_count=0,resume_epoch=resume_epoch+1,retry_after=NULL,updated_at=now() WHERE id=$1",[step.id,{...step.request_body,prompt:step.request_body.prompt+EDIT_NEW_SESSION_NOTE},`store:${row.id}:${step.kind}:${row.revision}:nowa-sesja:${randomUUID()}`]);
  // Martwa sesja znika też z budowy: gdy nowa sesja nie powstanie, kolejna poprawka i tak nie wróci do starej.
  await baza().query(`UPDATE store_build_runs SET ${step.kind==='review'?'review_session':'build_session'}=NULL,updated_at=now() WHERE id=$1`,[row.id]);
  return;
 }
 // Środowisko samo wznawia po limicie, czasie i utracie maszyny; tu dociera dopiero wynik ostateczny łańcucha.
 // Wyczerpane wznowienia środowiska nie zatrzymują sklepu (store-review-repeat.ts ENVIRONMENT_RESUME_LIMIT): ta sama sesja kontynuuje
 // po odczekaniu — jak ręczne ponowne uruchomienie (launchBuild environmentResume) — a sklep zostaje w swoim stanie z czytelnym czekaniem.
 // Także awaria maszyny lub bramki (STORE_CONTINUE_REASON, najwyżej 3 razy po 10, 30, 60 min), a tekst czekania mówi,
 // który limit, konto albo maszyna (shared/failure-reason.ts failureDetail).
 const limit=stepContinuable(state)?continuationLimit(state):0;
 if(limit&&(step.resume_count??0)<limit){
  const next=(step.resume_count??0)+1,minutes=continuationMinutes(state,next),at=new Date(Date.now()+minutes*60_000);
  await baza().query("UPDATE store_build_steps SET previous_session=gateway_session,gateway_session=NULL,srodowisko_run=NULL,state='waiting',resume_count=$2,retry_after=$3,request_key=$4,updated_at=now() WHERE id=$1",
   [step.id,next,at.toISOString(),`store:${row.id}:${step.kind}:${row.revision}${step.resume_epoch?`:epoch:${step.resume_epoch}`:''}:resume:${next}`]);
  await baza().query('UPDATE store_build_runs SET error=$2,updated_at=now() WHERE id=$1',[row.id,environmentResumeWaitText(continuationCause(state),at)]);
  console.warn('[store-environment-resume]',row.id,step.kind,`rewizja ${row.revision}`,`wznowienie ${next}/${limit}`,continuationCause(state),`za ${minutes} min`);
  return;
 }
 if(state.stan!=='succeeded')throw conversationGone(state)?Error(SESSION_GONE):new StepStopped(stoppedStepText(state,step.resume_count??0));
 if(state.artifacts_state==='incomplete')throw Error('Niekompletne artefakty agenta');
 if(state.artifacts_state==='pending'){
  if(state.finished_at&&Date.now()-new Date(state.finished_at).getTime()>30*60*1000)throw Error('Dostarczenie artefaktów agenta wymaga uzgodnienia');
  return;
 }
 if(step.state==='processed')return;
 const files=await plikiLancucha(state),read=(name:string)=>artifact(step,files,name);
 // Poprawka raportu odbioru: dowody z odrzuconego przebiegu tej samej wersji zostają w środowisku i nadal się liczą.
 const fixedFrom=step.kind==='review'?REPORT_FIX_KEY.exec(String(step.request_key))?.[1]:null;
 if(fixedFrom&&step.previous_session)for(const [name,run] of await plikiLancucha(await stanLancucha(step.previous_session,fixedFrom)))if(!files.has(name))files.set(name,run);
 if(step.kind!=='review'){
  try{const next=await candidate({...row,build_session:step.gateway_session},read);
   // Uwagi operatora: wpisane przez agenta albo wysłane w tym kroku są w tej wersji. Pozostałe idą przed płatnym
   // odbiorem kolejną wiadomością w tej samej sesji; odbiór rusza raz, na poprawionej wersji. Bez zużycia limitu poprawek odbioru.
   const pending=await settleOperatorNotes(row.id,next.candidate_hash,next.operator_notes_applied,String(step.request_body?.prompt??''));
   if(pending.length){
    const fix={...next,revision:row.revision+1};await queueStep(fix,'repair',{operator_notes:pending});
    await baza().query("UPDATE store_build_runs SET build_session=$2,revision=$3,sale_revision=sale_revision+1,status='repairing',error=NULL,updated_at=now() WHERE id=$1",[row.id,step.gateway_session,fix.revision]);
   }else await queueStep(next,'review');
  }
  catch(error){
   if(!(error instanceof ProductSourceChanged||error instanceof CandidateRejected))throw error;
   if(error instanceof CandidateRejected&&row.revision-(row.sale_revision??0)>=3)throw Error('Paczka nie przeszła sprawdzeń serwera po trzech poprawkach: '+error.message);
   const next={...row,build_session:step.gateway_session,revision:row.revision+1};
   await queueStep(next,'repair',error instanceof CandidateRejected?{passed:false,server_checks_failed:true,details:error.message}:{product_source_changed:true,details:error.message});
   await baza().query("UPDATE store_build_runs SET build_session=$2,revision=$3,status='repairing',error=NULL WHERE id=$1",[row.id,step.gateway_session,next.revision]);
  }
 }else{
  const ctx=await buildContext(row.id);
  if(ctx.spec.source==='ai'){
   if(!ctx.catalog_product)throw new IntegrationNotReady('Oczekiwanie na rzeczywisty produkt AliExpress');
   let source:any;try{source=JSON.parse(await readFile(path.join(assetRoot(),'store-builds',row.id,row.candidate_hash,'product-source.json'),'utf8'));}catch{}
   if(source?.source_fingerprint!==ctx.catalog_product.source_fingerprint){const next={...row,revision:row.revision+1};await queueStep(next,'repair',{product_source_changed:true,details:'Produkt AliExpress zmienił się po eksporcie. Dostosuj paczkę do aktualnego catalog_product i ponów odbiór.'});await baza().query("UPDATE store_build_runs SET revision=$2,status='repairing',error=NULL WHERE id=$1",[row.id,next.revision]);await baza().query("UPDATE store_build_steps SET state='processed' WHERE id=$1",[step.id]);return;}
  }
  // Nazwa pliku nie blokuje sklepu (np. nagranie „motion/page@5c8f….webm” jako dowód odbioru koszyka). Dowodem może być każdy oddany plik o bezpiecznej ścieżce względnej; plik o niebezpiecznej
  // nazwie nie jest dowodem — sprawdzenie stoi na pozostałych albo raport wraca do poprawki (reviewReportFix), nigdy do blokady.
  const names=[...files.keys()].filter(safeEvidenceName);
  const design=visualPhase(row);
  let report:ReturnType<typeof acceptReview>;
  try{report=acceptReview(artifactJson(await read('store-review.json')),row.id,row.candidate_hash,names,!design&&!!(await launchState(row.id)).launch,design);}
  catch(e){if(!(e instanceof AgentOutputRejected||e instanceof SyntaxError))throw e;return reviewReportFix(row,step,agentOutputError(e),names);}
  // Preserve independent evidence locally before accepting or requesting repairs.
  // Powtórka odbioru tej samej rewizji (store-review-repeat.ts) zapisuje dowody we własnym katalogu: plik o tej samej nazwie z innego
  // przebiegu nie jest „niezgodnym plikiem dowodu”.
  const evidenceDir=reviewEvidenceDir(row.revision,String(step.request_key));
  const evidence=path.join(assetRoot(),'store-builds',row.id,'reviews',evidenceDir);await mkdir(evidence,{recursive:true});
  // Środowisko wykonawcze oddaje pliki z podkatalogami wynik/<run>/ (np. evidence/hero.jpg); acceptReview zostawia w evidence
  // wyłącznie nazwy z `names`, więc tu trafiają tylko bezpieczne ścieżki.
  for(const name of new Set<string>(report.checks.flatMap(x=>x.evidence))){const bytes=await read(name),filename=path.join(evidence,name);await mkdir(path.dirname(filename),{recursive:true});try{await writeFile(filename,bytes,{flag:'wx'});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;if(!(await readFile(filename)).equals(bytes))throw Error('Niezgodny plik dowodu przy ponowieniu odbioru');}await recordStoreFile(path.posix.join('store-builds',row.id,'reviews',evidenceDir,name),bytes,'evidence',row.id);}
  // Blokada środowiska odbioru: bez poprawki Opusa i bez limitu odbiorów — świeży odbiór tej samej wersji później.
  // Numer próby i termin zapisuje raport (kolejna blokada tej wersji wydłuża odstęp do 60 minut).
  const failure=report.passed?null:failedReviewNext(row,report);
  const retry=failure==='environment'?environmentRetry(row.report,row.candidate_hash,step.srodowisko_run??null,new Date(),machineVersions(await reviewCapabilities())):null;
  await baza().query('UPDATE store_build_runs SET report=$2 WHERE id=$1',[row.id,retry?{...report,environment_retry:retry}:report]);
  if(report.passed&&row.edit_mode){
   const unsettled=(await baza().query("SELECT 1 FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain') LIMIT 1",[row.id])).rowCount;
   if(unsettled)throw new IntegrationNotReady('Oczekiwanie na rozliczenie materiałów poprawki');
   const c=await baza().connect();try{await c.query('BEGIN');
    const kind=(await c.query('UPDATE store_build_edits SET completed_hash=$2,completed_at=now() WHERE id=$1 RETURNING kind',[row.edit_id,row.candidate_hash])).rows[0]?.kind;
    if(row.edit_mode==='visual'&&row.build_mode==='full')await c.query("UPDATE store_build_runs SET edit_mode=NULL,sale_stage='setup',design_hash=candidate_hash,design_report=$2,design_completed_at=now(),report=NULL,review_session=NULL,revision=revision+1,sale_revision=revision+1,status='queued',error=NULL,updated_at=now() WHERE id=$1",[row.id,report]);
    // Automatyczna poprawka terminu z bramki publikacji (delivery_edit) wraca do publikacji z tym samym zatwierdzeniem „Opublikuj”;
    // „Dostosuj sklep do nowej oferty” (supplier_edit) — z zatwierdzeniem z kliknięcia operatorki (store-edits.ts startSupplierEdit).
    else await c.query("UPDATE store_build_runs SET edit_mode=NULL,status=CASE WHEN $3 AND publish_approved_at IS NOT NULL THEN 'publishing' ELSE $2 END,live_url=CASE WHEN build_mode='visual_preview' THEN candidate_url ELSE live_url END,error=NULL,updated_at=now() WHERE id=$1",
     [row.id,row.build_mode==='visual_preview'?'ready':'awaiting_publish',(kind==='delivery_edit'||kind==='supplier_edit')&&row.build_mode==='full']);
    await c.query("UPDATE store_build_steps SET state='processed' WHERE id=$1",[step.id]);await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }
  else if(report.passed&&design){
   const unsettled=(await baza().query("SELECT count(*) AS count FROM store_build_operations WHERE build_id=$1 AND status IN ('reserved','pending','uncertain')",[row.id])).rows[0];
   if(Number(unsettled.count)>0)throw new IntegrationNotReady('Oczekiwanie na rozliczenie materiałów podglądu');
   if(row.build_mode==='visual_preview')await baza().query("UPDATE store_build_runs SET status='ready',live_url=candidate_url,error=NULL,updated_at=now() WHERE id=$1",[row.id]);
   else{
    const c=await baza().connect();try{await c.query('BEGIN');
     await c.query("UPDATE store_build_runs SET sale_stage='setup',design_hash=candidate_hash,design_report=$2,design_completed_at=now(),report=NULL,review_session=NULL,revision=revision+1,sale_revision=revision+1,status='queued',error=NULL,updated_at=now() WHERE id=$1 AND sale_stage='design'",[row.id,report]);
     await c.query('UPDATE store_domain_quotes SET expires_at=LEAST(expires_at,now()) WHERE build_id=$1',[row.id]);
     // Jedna domena dla wielu rynków: budowa innego rynku tego samego produktu dołącza do kupionej domeny
     // pod ścieżką swojego rynku; dopiero bez takiej domeny rusza dotychczasowy wybór i zakup domeny.
     if(!(await attachSharedDomain(c,row.id)))await c.query("INSERT INTO store_launches(build_id) VALUES($1) ON CONFLICT(build_id) DO UPDATE SET state='searching',error=NULL,next_attempt_at=now() WHERE store_launches.approved_at IS NULL AND store_launches.purchase_started_at IS NULL",[row.id]);
     await c.query("UPDATE store_build_steps SET state='processed' WHERE id=$1",[step.id]);await c.query('COMMIT');
    }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
   }
  }
  // Zaliczony odbiór pełnego sklepu czeka na „Opublikuj” w panelu; żadne narzędzie agenta ani MCP nie publikuje.
  else if(report.passed)await baza().query("UPDATE store_build_runs SET status='awaiting_publish',error=NULL,updated_at=now() WHERE id=$1",[row.id]);
  // Krok odbioru wraca do kolejki z terminem (ten sam wiersz), więc nie jest oznaczany jako przetworzony.
  else if(retry)return waitForReviewEnvironment(row,step,report,retry);
  else{
   const next={...row,revision:row.revision+1};await queueStep(next,'repair',report);
   await baza().query("UPDATE store_build_runs SET status='repairing',revision=$2,updated_at=now() WHERE id=$1",[row.id,next.revision]);
  }
 }
 await baza().query("UPDATE store_build_steps SET state='processed' WHERE id=$1",[step.id]);
 // Uwaga dodana w czasie odbioru czeka na jego wynik: poprawka odbioru ją zabiera, a gotowy sklep dostaje poprawkę z uwagami.
 if(step.kind==='review')await startNotesEdit(row.id);
}
/** Maszyny środowiska (/v1/capabilities) dla bramki powtórek odbioru — wspólny odczyt na 45 s dla wszystkich sklepów w pętli.
 *  Błąd odczytu = null: powtórka rusza wtedy według samego terminu, nigdy nie stoi na zawsze. */
let capabilitiesCache:{at:number;value:any}|null=null;
export async function reviewCapabilities(now=Date.now()){
 if(capabilitiesCache&&now-capabilitiesCache.at<45_000)return capabilitiesCache.value;
 let value:any=null;
 try{value=await mozliwosci();}catch(e){console.warn('[store-review-environment] capabilities',e instanceof Error?e.message:e);}
 capabilitiesCache={at:now,value};
 return value;
}
export const resetReviewCapabilities=()=>{capabilitiesCache=null;};
/** Raport z blokadą środowiska odbioru (store-review-repeat.ts): ten sam krok odbioru zaczyna się od nowa w nowej sesji po terminie
 *  retry_after; sklep zostaje w „reviewing” ze stanem systemowym w error, rewizja i limit odbiorów bez zmian. */
async function waitForReviewEnvironment(row:any,step:any,report:{environment_problem?:string},retry:{attempt:number;minutes:number;retry_after:string}){
 const problem=String(report.environment_problem??'narzędzia nie pozwoliły wykonać sprawdzeń');
 const body=await stepRequest(row,'review','',null,repeatReviewNote(row.candidate_hash,`Poprzedni odbiór przerwała blokada środowiska odbioru (${problem}).`));
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const key=await repeatReviewStep(c,step.id,row,body,retry.retry_after);
  await c.query("UPDATE store_build_runs SET status='reviewing',review_session=NULL,error=$2,updated_at=now() WHERE id=$1",[row.id,environmentWaitText(new Date(retry.retry_after),problem)]);
  await c.query('COMMIT');
  console.warn('[store-review-environment]',row.id,`rewizja ${row.revision}`,`próba ${retry.attempt}`,`ponowienie za ${retry.minutes} min (${retry.retry_after})`,key,problem);
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Agent zgłosił blokadę w trakcie kroku (report_blocker): budowa jest „blocked”, więc tick przestał czytać jej
// krok, który w środowisku zaraz potem się kończy. Krok zostawał „running” na zawsze, a panel odmawiał poprawki („Poczekaj na
// zakończenie obecnej budowy”). Tu rozliczamy sam stan takiego kroku (co najwyżej raz na pół minuty), bez przetwarzania wyniku
// i bez zmiany stanu budowy: wznawia ją poprawka operatora albo ponowne uruchomienie.
async function settleBlockedStep(){
 const step=(await baza().query(`SELECT s.id,s.gateway_session,s.srodowisko_run FROM store_build_runs r
  JOIN LATERAL(SELECT * FROM store_build_steps x WHERE x.build_id=r.id AND x.revision=r.revision ORDER BY x.created_at DESC LIMIT 1) s ON true
  WHERE r.status='blocked' AND r.deleted_at IS NULL AND s.srodowisko AND s.gateway_session IS NOT NULL AND s.srodowisko_run IS NOT NULL
  AND s.state IN ('queued','running','uncertain') AND s.updated_at<now()-interval '30 seconds' ORDER BY s.updated_at LIMIT 1`)).rows[0];
 if(!step)return;
 const state=await stanLancucha(step.gateway_session,step.srodowisko_run);
 await baza().query('UPDATE store_build_steps SET state=$2,result=$3,updated_at=now() WHERE id=$1',[step.id,state.stan,state]);
}
/**
 * Bez limitu odbiorów: sklep zatrzymany dawnym limitem trzech odbiorów („Sklep wymaga dalszych poprawek po trzech
 * odbiorach”) dostaje poprawkę Opusa z ostatnim raportem odbioru i wraca do pętli poprawka → odbiór. Jeden na takt.
 */
export async function resumeReviewLimitBlocked(){
 const row=(await baza().query(`SELECT * FROM store_build_runs WHERE status='blocked' AND error=$1 AND deleted_at IS NULL AND edit_mode IS NULL
  AND report IS NOT NULL AND (lease_until IS NULL OR lease_until<now()) ORDER BY updated_at LIMIT 1`,[REVIEW_LIMIT_ERROR])).rows[0];
 if(!row)return null;
 const next={...row,revision:row.revision+1};await queueStep(next,'repair',row.report);
 await baza().query("UPDATE store_build_runs SET status='repairing',revision=$2,error=NULL,updated_at=now() WHERE id=$1 AND status='blocked'",[row.id,next.revision]);
 console.info('[store-review-limit]',row.id,`rewizja ${next.revision}`,'poprawka po dawnym limicie odbiorów');
 return row.id as string;
}
let ticking=false;
let nextSupplierSync=0;
export async function storeBuildTick(){
 if(ticking)return;ticking=true;let row:any;const leaseToken=randomUUID();let heartbeat:ReturnType<typeof setInterval>|undefined;
 try{
  if(Date.now()>=nextSupplierSync){nextSupplierSync=Date.now()+60_000;await syncStoreSuppliers().catch(e=>console.error('[store-supplier-sync]',e instanceof Error?e.message:String(e)));}
  await advanceDesignApproval().catch(e=>console.error('[store-design-approval]',e instanceof Error?e.message:String(e)));
  await settleBlockedStep().catch(e=>console.error('[store-blocked-step]',e instanceof Error?e.message:String(e)));
  await resumeReviewLimitBlocked().catch(e=>console.error('[store-review-limit]',e instanceof Error?e.message:String(e)));
  row=(await baza().query(`UPDATE store_build_runs SET lease_until=now()+interval '3 minutes',lease_token=$1 WHERE id=(SELECT r.id FROM store_build_runs r WHERE (r.status IN ('queued','building','reviewing','repairing','publishing') OR (r.status IN ('ready','awaiting_publish') AND EXISTS(SELECT 1 FROM store_build_edits e WHERE e.build_id=r.id AND e.kind='note' AND e.completed_hash IS NULL))) AND r.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM store_trial_batches t WHERE t.batch=r.trial_batch AND (t.paused OR NOT(r.id=ANY(t.selected_build_ids)) OR t.not_before>now())) AND (lease_until IS NULL OR lease_until<now()) ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[leaseToken])).rows[0];
  if(!row)return;
  heartbeat=setInterval(()=>{void baza().query("UPDATE store_build_runs SET lease_until=now()+interval '3 minutes' WHERE id=$1 AND lease_token=$2",[row.id,leaseToken]).catch(e=>console.error('[store-lease]',e.code));},30000);heartbeat.unref();
  await advance(row);
 }catch(error){
  if(row){const message=error instanceof Error?error.message:'Błąd budowy';
   // Transport faults stay pending for reconciliation; no new model/provider job.
   const retry=error instanceof StepStopped?false:error instanceof SrodowiskoBlad?error.chwilowy:error instanceof IntegrationNotReady||error instanceof CommerceTemporarilyUnavailable||socketOutage(message)||/fetch failed|timeout|aborted/i.test(message);
   await baza().query('UPDATE store_build_runs SET status=CASE WHEN $3 THEN status ELSE \'blocked\' END,error=$2,updated_at=now() WHERE id=$1',[row.id,message,retry]);
  }
 }finally{if(heartbeat)clearInterval(heartbeat);try{if(row)await baza().query('UPDATE store_build_runs SET lease_until=NULL,lease_token=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2',[row.id,leaseToken]);}finally{ticking=false;}}
}
const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.webm':'video/webm','.woff':'font/woff','.woff2':'font/woff2','.glb':'model/gltf-binary','.gltf':'model/gltf+json'};
const ATTRIBUTION=['utm_source','utm_medium','utm_campaign','utm_term','utm_content','fbclid'];
/** Skąd przyszedł klient: UTM i fbclid z adresu strony sklepu (link reklamy Meta), IP i przeglądarka — do przypisania sprzedaży
 *  kampanii i do zakupu w CAPI. Tylko wartości stałe dla kliknięcia, bo metadane wchodzą do odcisku idempotencji checkoutu. */
export function checkoutTrace(req:Request,given?:unknown){
 const cut=(v:string|null|undefined,n:number)=>v?v.trim().slice(0,n):'',out:Record<string,string>={};
 const page=cut(req.headers.get('referer'),450);
 if(page){out.strona=page;try{const q=new URL(page).searchParams;for(const k of ATTRIBUTION){const v=cut(q.get(k),200);if(v)out[k]=v;}}catch{}}
 // Zapas: strona zapamiętuje UTM z adresu wejścia i odsyła je w {attribution}, gdy przeglądarka nie poda Referer z zapytaniem.
 if(given&&typeof given==='object'&&!Array.isArray(given))for(const k of ATTRIBUTION){const v=(given as Record<string,unknown>)[k];
  if(!out[k]&&typeof v==='string'&&!/[\u0000-\u001f]/.test(v)&&cut(v,200))out[k]=cut(v,200);}
 const ip=cut(req.headers.get('cf-connecting-ip'),100)||cut(req.headers.get('x-forwarded-for'),400).split(',')[0].trim();if(ip)out.klient_ip=ip;
 const ua=cut(req.headers.get('user-agent'),400);if(ua)out.klient_ua=ua;
 // _fbp/_fbc po zgodzie: Worker domeny nie przekazuje cookies, więc piksel sklepu dokłada je do POST ./checkout nagłówkami;
 // zakup w CAPI niesie je w user_data. Stałe dla przeglądarki, więc odcisk idempotencji ponowienia się nie zmienia.
 const fbp=cut(req.headers.get('x-meta-fbp'),300),fbc=cut(req.headers.get('x-meta-fbc'),600);if(FBP.test(fbp))out.fbp=fbp;if(FBC.test(fbc))out.fbc=fbc;
 return out;
}
/** Żądanie do hosta sklepów (po samym nagłówku Host, bez bazy): server.ts obsługuje je na puli sklepów (db.ts sklepy()). */
export const storefrontHost=(req:Request)=>req.headers.get('host')?.split(':')[0]===new URL(shopOrigin()).hostname;
export async function storefront(req:Request):Promise<Response|null>{
 if(!storefrontHost(req))return null;
 const u=new URL(req.url);let custom:any=null;
 const working=/^\/s\/([a-f0-9-]{36})\/working\/([a-f0-9]{64})\/(.*)$/.exec(u.pathname);
 if(working)return serveWorkingPreview(req,working[1],working[2],working[3],STORE_PREVIEW_CSP());
 // Strona szablonu do podglądu w panelu (szablony, które nie pozwalają się osadzić wprost).
 const szablon=/^\/szablony\/([a-z0-9-]{1,60})\/(.*)$/.exec(u.pathname);
 if(szablon)return templateMirror(req,szablon[1],szablon[2]);
 const trial=/^\/trials\/([a-z0-9-]{1,80})\/$/.exec(u.pathname);
 if(trial&&req.method==='GET'){
  const rows=(await baza().query("SELECT r.id,r.status,r.revision,r.candidate_url,r.live_url,r.updated_at,r.error,s.state AS execution_state,s.kind AS step_kind,d.template_id,d.spec->'template'->>'name' AS template_name,d.spec->'product_snapshot'->'product'->>'name' AS product_name FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id LEFT JOIN LATERAL (SELECT state,kind FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true WHERE r.build_mode='visual_preview' AND r.trial_batch=$1 AND r.deleted_at IS NULL ORDER BY d.spec->'product_snapshot'->'product'->>'name',r.created_at",[trial[1]])).rows;
  const pair=(await baza().query('SELECT * FROM store_trial_batches WHERE batch=$1',[trial[1]])).rows[0];
  for(const row of rows){
   if(pair&&row.status!=='ready'&&!pair.selected_build_ids.includes(row.id))row.status='Czeka na Twoją ocenę — kolejna para';
   else if(pair?.paused&&row.status!=='ready')row.status='Wstrzymane — najpierw pełne dane w panelu produktu';
   else if(pair&&row.status!=='ready'&&new Date(pair.not_before).getTime()>Date.now())row.status='Start wybranej pary: '+new Date(pair.not_before).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'});
   else if(['queued','building','repairing','reviewing'].includes(row.status))row.status=storeProgress(row);
  }
  if(u.searchParams.has('json'))return Response.json({builds:rows},{headers:{'cache-control':'no-store'}});
  return new Response(`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Testy sklepów</title><style>body{font:16px system-ui;background:#faf7f2;color:#252126;max-width:1200px;margin:40px auto;padding:20px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}article{background:white;border:1px solid #ddd;border-radius:16px;padding:22px}a{color:#593acc}p{line-height:1.5}small{color:#666}</style><h1>Testy generatora sklepów</h1><p>Dziesięć wzorców · trzy produkty. Strona aktualizuje postęp automatycznie. Są to podglądy wizualne, zakup jest niedostępny.</p><main></main><script>const labels={queued:'W kolejce',building:'Opus buduje',reviewing:'Codex sprawdza',repairing:'Opus poprawia',ready:'Odbiór wizualny zaliczony',blocked:'Wymaga interwencji',failed:'Błąd'};let refreshing=false;async function refresh(){if(refreshing)return;refreshing=true;try{const r=await fetch('?json=1',{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Status unavailable');const d=await r.json(),main=document.querySelector('main');main.replaceChildren();for(const b of d.builds){const card=document.createElement('article'),title=document.createElement('h2'),product=document.createElement('p'),state=document.createElement('p');title.textContent=b.template_name;product.textContent=b.product_name;state.className='store-progress';state.textContent=labels[b.status]||b.status;card.append(title,product,state);if(b.candidate_url){const a=document.createElement('a');a.href=b.candidate_url;a.target='_blank';a.rel='noopener';a.textContent=b.status==='ready'?'Otwórz wynik':'Obejrzyj kandydat w trakcie oceny';card.append(a);}main.append(card);}}catch{document.querySelectorAll('.store-progress').forEach(p=>p.textContent='Brak aktualnego odczytu postępu')}finally{refreshing=false}}refresh();setInterval(refresh,15000);</script></html>`,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"}});
 }
 // Zdjęcie pozycji kasy Stripe: gotowy packshot pod stałym adresem, niezależnym od wersji sklepu.
 const packshot=/^\/checkout-image\/([0-9a-f-]{36})\.jpg$/.exec(u.pathname);
 if(packshot)return checkoutImageRoute(req,packshot[1]);
 const routed=/^\/d\/([a-z0-9.-]+)\/(.*)$/.exec(u.pathname);
 let match:string[]|null=/^\/s\/([a-f0-9-]{36})\/(live|[a-f0-9]{64})\/(.*)$/.exec(u.pathname);
 let prefix='';
 if(routed){
  custom=(await baza().query('SELECT * FROM store_launches WHERE domain=$1 AND purchased_at IS NOT NULL',[routed[1]])).rows[0];
  if(!custom)return new Response('Nie znaleziono',{status:404});
  if(routed[2]==='__store_health')return Response.json({build_id:custom.build_id},{headers:{'cache-control':'no-store'}});
  // Strona śledzenia paczki (parcel-page.ts): link z maili sklepu, także pod ścieżką wersji rynku.
  const track=/^(?:[a-z]{2}-[a-z]{2}\/)?track\/([A-Za-z0-9_-]{44})$/.exec(routed[2]);
  if(track&&['GET','HEAD'].includes(req.method))return parcelPage(custom.build_id,track[1],req.method);
  // „Anuluj zamówienie” z potwierdzenia (order-cancel.ts): GET pyta, POST anuluje i pokazuje stan.
  const cancel=/^(?:[a-z]{2}-[a-z]{2}\/)?cancel\/([A-Za-z0-9_-]{44})$/.exec(routed[2]);
  if(cancel&&['GET','HEAD','POST'].includes(req.method))return cancelPage(custom.build_id,cancel[1],req.method);
  // Wersja językowa na wspólnej domenie: /de-de/… → najnowsza opublikowana budowa tego rynku; odbiór pod
  // /de-de/__review/<hash>/. Korzeń domeny zostaje przy budowie, która ją kupiła.
  const lang=/^([a-z]{2}-[a-z]{2})(\/(.*))?$/.exec(routed[2]);
  const builds=lang?(await baza().query('SELECT m.build_id,r.status,r.candidate_hash,r.published_hash FROM store_market_routes m JOIN store_build_runs r ON r.id=m.build_id WHERE m.domain=$1 AND m.path=$2 ORDER BY r.updated_at DESC',[custom.domain,lang[1]])).rows:[];
  if(lang&&builds.length){
   if(lang[2]===undefined)return new Response(null,{status:308,headers:{location:`https://${custom.domain}/${lang[1]}/`}});
   const rest=lang[3]??'',review=/^__review\/([a-f0-9]{64})\/(.*)$/.exec(rest);
   const target=review?builds.find((b:any)=>b.candidate_hash===review[1]):builds.find((b:any)=>b.status==='ready'||b.published_hash);
   if(!target)return notFound(MARKET_PROFILES.find(m=>m.path===lang[1])??null);
   prefix=lang[1]+'/';match=['',target.build_id,review?review[1]:'live',review?review[2]:rest];
  }else{
   const review=/^__review\/([a-f0-9]{64})\/(.*)$/.exec(routed[2]);
   // Wejście na korzeń domeny z wersjami językowymi: odwiedzający z kraju, który ma swoją wersję, trafia do niej (store-market.ts).
   if(!review&&(routed[2]===''||routed[2]==='index.html')&&['GET','HEAD'].includes(req.method)){
    const to=await visitorRedirect(custom.domain,req,u.search).catch(()=>null);
    if(to)return new Response(null,{status:302,headers:{location:to,'cache-control':'no-store',vary:'x-visitor-country, cf-ipcountry, accept-language, referer'}});
   }
   match=['',custom.build_id,review?review[1]:'live',review?review[2]:routed[2]];
  }
 }
 if(!match)return new Response('Nie znaleziono',{status:404});
 const row=(await baza().query("SELECT r.*,d.spec->'market' AS spec_market FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1",[match[1]])).rows[0],live=match[2]==='live';
 const viewMarket=row?.spec_market?.id&&row.spec_market.id!=='pl-PL'?row.spec_market:null;
 if(!row||row.deleted_at||(live?row.status!=='ready'&&!row.published_hash:row.candidate_hash!==match[2]&&row.published_hash!==match[2]&&!(await baza().query('SELECT 1 FROM store_build_edits WHERE build_id=$1 AND base_hash=$2',[row.id,match[2]])).rowCount))return notFound(viewMarket);
 const baseUrl=custom?`https://${custom.domain}/${prefix}`+(live?'':`__review/${match[2]}/`):`${shopOrigin()}/s/${row.id}/${match[2]}/`;
 const version=live?row.published_hash||row.candidate_hash:match[2];
 // Wersja trzymana tylko w kubełku (store-object-files.ts) wraca na dysk przed pierwszym odczytem; błąd kubełka daje dawne 404 plików.
 await ensureVersionDir(row.id,version).catch(()=>{});
 // Sprzedaż tej wersji: ten sam warunek dla kasy i gotowości kolorów koszyka.
 const saleClosed=visualPhase(row)||row.sale_stage==='setup'||(row.design_hash===row.candidate_hash&&row.server_checks?.hash!==row.candidate_hash);
 if(match[3]==='checkout'&&req.method==='POST'){
  if(saleClosed)return publicError(viewMarket,'sale_not_ready','SALE_NOT_READY',409,'Podgląd wyglądu — zakup będzie dostępny po przygotowaniu sprzedaży');
  try{const body=await req.json().catch(()=>{throw new PublicStoreError('invalid_request','INVALID_REQUEST','Nieprawidłowe dane zamówienia');})??{};
   const key=req.headers.get('idempotency-key');
   // Kolor: wyłącznie sku_id z product-variants.json oglądanej wersji; nazwa i etykieta w języku sklepu idą z paczki.
   const names=await bundleVariantNames(row.id,version);
   const checkoutKey=()=>{if(!key||key.length>100)throw new PublicStoreError('invalid_request','MISSING_IDEMPOTENCY_KEY','Brak identyfikatora checkoutu');return createHash('sha256').update(`${row.id}:${match[2]}:${key}`).digest('hex');};
   if(body&&typeof body==='object'&&'items' in body){
    // Koszyk sklepu: POST ./checkout {items:[{variant?,quantity}]} → jedna płatność Stripe, linia na kolor.
    if(!Array.isArray(body.items)||!body.items.length||body.items.length>20)throw new PublicStoreError('invalid_request','INVALID_CART','Koszyk jest pusty');
    const items=body.items.map((raw:any)=>{
     const quantity=raw?.quantity;if(!Number.isInteger(quantity)||quantity<1||quantity>20)throw new PublicStoreError('invalid_quantity','INVALID_QUANTITY','Nieprawidłowa ilość');
     const chosen=names?.options.find(o=>o.sku_id===String(raw?.variant??''));
     if(names?!chosen:raw?.variant!=null)throw new PublicStoreError('invalid_request','INVALID_VARIANT',names?'Wybierz kolor':'Ten produkt nie ma wyboru koloru');
     return {quantity,...(chosen?{variant:{sku_id:chosen.sku_id,name:chosen.name,label:names!.label}}:{})};
    });
    const merged=normalizeCheckoutItems(items);if(!merged.ok)throw new PublicStoreError(merged.code==='INVALID_QUANTITY'?'invalid_quantity':'invalid_request',merged.code,merged.error);
    // Zdjęcia linii: każdy kolor swoje — packshot SKU albo zdjęcie koloru z paczki; zdjęcie produktu tylko w zapasie.
    const checkout_key=checkoutKey(),image=await storeProductImage(row.id,version,baseUrl).catch(()=>null),images=await checkoutLineImages(row.id,version,baseUrl).catch(()=>({}));
    return Response.json(await commerce({action:'checkout',build_id:row.id,mode:live?'live':'test',items:merged.lines,checkout_key,candidate_url:baseUrl,metadata:checkoutTrace(req,body.attribution),...(image?{image_url:image}:{}),...(Object.keys(images).length?{image_urls:images}:{})}));
   }
   // Dawny „Kup teraz” ({quantity, variant}) — bez zmian: od razu kasa Stripe z jedną pozycją (sklepy przed poprawką koszyka).
   const quantity=body.quantity??1;
   if(!Number.isInteger(quantity)||quantity<1||quantity>20)throw new PublicStoreError('invalid_quantity','INVALID_QUANTITY','Nieprawidłowa ilość');
   const checkout_key=checkoutKey();
   const chosen=names?.options.find(o=>o.sku_id===String(body.variant??''));
   if(names?!chosen:body.variant!=null)throw new PublicStoreError('invalid_request','INVALID_VARIANT',names?'Wybierz kolor':'Ten produkt nie ma wyboru koloru');
   return Response.json(await commerce({action:'checkout',build_id:row.id,mode:live?'live':'test',quantity,checkout_key,candidate_url:baseUrl,metadata:checkoutTrace(req,body.attribution),...(chosen?{variant:{sku_id:chosen.sku_id,name:chosen.name,label:names!.label}}:{})}));
  }catch(e){
   if(e instanceof PublicStoreError)return publicError(viewMarket,e.kind,e.code,422,e.pl);
   const code=e instanceof CommerceTemporarilyUnavailable?'CHECKOUT_TEMPORARILY_UNAVAILABLE':e instanceof CommerceError&&e.code?e.code:'CHECKOUT_FAILED';
   // Klient (także sklep PL) dostaje ogólny tekst (dotąd szła treść błędu, np. „timeout exceeded when trying to connect”);
   // szczegół w logu. Zostają tylko komunikaty kasy dla klienta (CommerceError 4xx z createCheckout, np. limit sztuk).
   const forClient=e instanceof CommerceError&&e.status<500?e.message:e instanceof CommerceTemporarilyUnavailable?'Kasa chwilowo niedostępna. Spróbuj ponownie za chwilę':'Nie udało się rozpocząć płatności. Spróbuj ponownie';
   console.error(JSON.stringify({event:'store.checkout.failed',buildId:row.id,market:viewMarket?.id??'pl-PL',code,...bladBazy(e)}));
   return publicError(viewMarket,'checkout_unavailable',code,422,forClient);
  }
 }
 // Wspólna logika koszyka bez wyglądu: plik tej samej domeny i konfiguracja kolorów oglądanej wersji.
 const cartFile=/^__cart\/([a-z.-]+)$/.exec(match[3]);
 if(cartFile){const r=await cartAsset(req,cartFile[1]);return r??notFound(viewMarket);}
 if(match[3]==='cart.json'&&['GET','HEAD'].includes(req.method)){
  const config=await cartConfig({buildId:row.id,dir:path.join(assetRoot(),'store-builds',row.id,version),language:viewMarket?.language??null,locale:viewMarket?.content_locale??null,live,saleOpen:!saleClosed});
  return new Response(req.method==='HEAD'?null:bezDlugichMyslnikowWSklepie(JSON.stringify(config)),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
 }
 // Cena przy każdym wyświetleniu: sklep nie ma kwot w paczce, tylko pyta ./offer. Commerce
 // offer_view zna fazę startu i historię cen (Omnibus); podgląd wizualny nie ma sprzedaży — price=null i „Cena w przygotowaniu”.
 if(match[3]==='offer'&&['GET','HEAD'].includes(req.method)){
  const headers={'cache-control':'no-store','content-type':'application/json; charset=utf-8'};
  const body=async()=>visualPhase(row)||row.sale_stage==='setup'?offerView(null,viewMarket):offerView(await commerce({action:'offer_view',build_id:row.id,mode:live?'live':'test'}),viewMarket);
  try{const view=await body();return new Response(req.method==='HEAD'?null:JSON.stringify(view),{headers});}
  catch{return new Response(req.method==='HEAD'?null:JSON.stringify({...offerView(null,viewMarket),error:viewMarket?storeError(viewMarket.language,'price_unavailable')??'PRICE_UNAVAILABLE':'Cena chwilowo niedostępna',code:'PRICE_UNAVAILABLE'}),{status:503,headers});}
 }
 // Zdarzenia ścieżki zakupu do Meta Conversions API (store-meta-events.ts): tylko opublikowany sklep na swojej domenie.
 if(match[3]==='__meta/event'){if(!custom||!live)return notFound(viewMarket);return storeMetaEventRoute(req,{buildId:row.id,domain:custom.domain});}
 // Anonimowa ścieżka klienta bez cookies (store-stats.ts): tylko opublikowany sklep na swojej domenie.
 if(match[3]==='__stats'){if(!custom||!live)return notFound(viewMarket);return storeStatsRoute(req,{buildId:row.id,marketId:viewMarket?.id??'pl-PL'});}
 // Widok telefonu dla odbioru: przeglądarka Codexa (cua) nie ustawia rozmiaru okna, więc odbiorca otwiera
 // <adres kandydata>__mobile — kandydat w ramce 390×844 z tego samego hosta (frame-ancestors 'self'); media queries
 // liczą się od szerokości ramki. Tylko wersje do odbioru, nie opublikowany sklep.
 if(match[3]==='__mobile'&&!live&&['GET','HEAD'].includes(req.method)){
  const html=`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Telefon 390×844</title><style>body{margin:0;padding:16px;background:#d9d9d9;display:flex;justify-content:center}iframe{width:390px;height:844px;border:0;background:#fff;box-shadow:0 0 0 1px #8a8a8a}</style><iframe src="./" title="Kandydat na telefonie 390×844"></iframe></html>`;
  return new Response(req.method==='HEAD'?null:html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':`default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; frame-ancestors 'self' ${appOrigin()}; base-uri 'none'`}});
 }
 // Widok desktopu dla odbioru (przeglądarka Codexa ma stałe okno 1280×639 i odmawia zmiany
 // rozmiaru): <adres kandydata>__desktop — kandydat w ramce o prawdziwym viewporcie 1440×900 (media queries, vh i innerWidth ramki),
 // pomniejszonej transformacją do okna; ?skala=1 pokazuje ramkę 1:1 z przewijaniem strony. Pasek podaje rozmiar zmierzony w ramce.
 if(match[3]==='__desktop'&&!live&&['GET','HEAD'].includes(req.method)){
  return new Response(req.method==='HEAD'?null:DESKTOP_FRAME_HTML,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':`default-src 'none'; style-src 'unsafe-inline'; script-src '${DESKTOP_FRAME_SCRIPT_HASH}'; frame-src 'self'; frame-ancestors 'self' ${appOrigin()}; base-uri 'none'`}});
 }
 if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405});
 let relative:string;try{relative=decodeURIComponent(match[3]||'index.html');}catch{return new Response(null,{status:400});}
 if(relative.split('/').some(s=>s==='..'||s==='.'||!s)||!/^[-a-zA-Z0-9_./ ]+$/.test(relative))return new Response(null,{status:404});
 try{let bytes=await readFile(path.join(assetRoot(),'store-builds',row.id,version,relative));
  // Zwykły „-” zamiast długich myślników w tekstach paczki (store-dashes.ts) — przed dopisaniem skryptów serwera.
  bytes=plikSklepuBezDlugichMyslnikow(bytes,relative);
  // Powiązania wersji językowych wspólnej domeny (hreflang + x-default) w <head> opublikowanej strony; pliki paczki bez zmian.
  if(custom&&live&&relative==='index.html'){const alt=await domainAlternates(custom.domain).catch(()=>null);
   if(alt){const links=[...alt.alternates.map(a=>`<link rel="alternate" hreflang="${a.hreflang}" href="${a.href}">`),`<link rel="alternate" hreflang="x-default" href="${alt.x_default}">`].join('');
    const html=bytes.toString('utf8'),at=html.search(/<\/head>/i);if(at>=0)bytes=Buffer.from(html.slice(0,at)+links+html.slice(at),'utf8') as typeof bytes;}}
  if(relative==='index.html')bytes=withStoreStudio(bytes,req);
  // Piksel Meta ze zgodą na stronach HTML opublikowanego sklepu na jego domenie (store-pixel.ts); bez piksela sklepu — bez zmian.
  const pixel=custom&&live&&/\.html$/i.test(relative)&&!u.searchParams.has('__studio')?await storePixelFor(row.id,relative,u,String(viewMarket?.language??'pl'),new URL('__meta/event',baseUrl).pathname).catch(e=>{console.error('[store-pixel]',row.id,e instanceof Error?e.message:e);return null;}):null;
  if(pixel)bytes=withStorePixel(bytes,pixel) as typeof bytes;
  // Ścieżka klienta bez cookies (store-stats.ts) na każdej stronie HTML opublikowanego sklepu — także bez piksela i bez zgody.
  if(custom&&live&&/\.html$/i.test(relative)&&!u.searchParams.has('__studio'))bytes=withStoreStats(bytes,new URL('__stats',baseUrl).pathname,relative==='index.html'?'product':relative==='privacy.html'?'privacy':'other') as typeof bytes;
  const csp=row.build_mode!=='visual_preview'&&row.server_checks?STORE_FULL_CSP():STORE_PREVIEW_CSP();
  return bytesResponse(req,bytes,{'content-type':mime[path.extname(relative)]||'application/octet-stream','cache-control':live?'no-cache':'private,max-age=60','content-security-policy':pixel?withMetaPixelCsp(csp):csp});}catch{return notFound(viewMarket);}
}
