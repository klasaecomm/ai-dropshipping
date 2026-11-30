// Autopilot produktu: jeden przycisk Start uruchamia wszystkie etapy po kolei, autonomicznie, z bramkami człowieka tylko
// w decyzjach krytycznych. ▶ przechodzi po kolei: reklamy i sklep konkurencji (z multimediami), AliExpress, research i markę, potem sam zatwierdza
// markę (człowiek zmienia ją później w zakładce Marka) i zleca nasz sklep (szablon domyślny, ten sam kreator co „Zbuduj sklep”).
// Nasze reklamy: kopie reklam konkurencji czekają na wybór człowieka — bramka „wybierz reklamy konkurencji do
// skopiowania”, jak przy domenie — a kopie robią dokładnie wybrane (panel, createStage z copy_ad_ids); „Własne” (zdjęcia i film)
// robi człowiek ręcznie, autopilot ich nie zleca. Na decyzji człowieka (zastrzeżenia albo niedostępność oferty, wybór reklam do
// kopii, domena, cena, wysyłka bez domyślnej, dane sprzedawcy i produktu, „Wznów” po wyczerpaniu prób, wybór kreacji do kampanii)
// czeka włączony z jasnym powodem (gate) i po niej idzie dalej sam. Kończy, gdy zostają tylko „Opublikuj sklep” i „Uruchom kampanię” (finał
// produktu, product-finale.ts). Stan siedzi w product_autopilot, więc restart go nie gubi.
// Etap rusza tylko przez te same drogi co przyciski panelu (createStage z request_id z przebiegu, approveBrand, kreator sklepu) — drugi
// raz nic nie powstanie — albo raz przez resumeSession (jak „Wznów”). Chwilowe porażki etapów ponawia auto-recovery,
// a autopilot czeka; chwilowy błąd samego uruchomienia autopilot ponawia do 3 razy co 10 min; porażka, która wymaga człowieka,
// zatrzymuje autopilota z powodem. Ponowne ▶ to nowy przebieg.
import { baza,jednaKopia,type Blokada } from './db';
import { derivedRequestId } from './research-chain';
import { ocenPorazke, ponawialna } from './auto-recovery';
import { researchOutdated } from './research-source';
import { storeOperatorWait, type OperatorWait } from './store-progress';
import { productMarketIds, readyCreatives } from './meta-launch';
import { pendingCounterpartMarkets } from './copy-counterparts';
import { mainStoreMarkets } from './store-versions';
import { LEGACY_MARKET_ID, marketName, marketSetting, marketSql } from './markets';
import { classifyFailure, failureLine } from '../shared/failure-reason';
import { offerState, otherVariantsInStock } from '../shared/offer-availability';
import { offerFlags } from '../shared/offer-flags';

/** Etapy z sesjami (app_sessions) do marki; po niej autopilot prowadzi nasze reklamy (creatives) i nasz sklep (page). */
export const SESSION_STAGES=['ads','store','supplier','research','brand'] as const;
export const AUTOPILOT_STAGES=[...SESSION_STAGES,'creatives','page'] as const;
export type SessionStage=typeof SESSION_STAGES[number];
export type AutopilotStage=typeof AUTOPILOT_STAGES[number];
export const AUTOPILOT_LABELS:Record<AutopilotStage,string>={ads:'Reklamy konkurencji',store:'Sklep konkurencji',supplier:'AliExpress',research:'Research',brand:'Marka',creatives:'Nasze reklamy',page:'Nasz sklep'};
/** Na co czeka autopilot (decyzja człowieka): oferta AliExpress, wybór reklam konkurencji do skopiowania (copy_pick), decyzje sklepu
 *  (store-progress.ts storeOperatorWait), „Wznów” sklepu albo kopii po wyczerpaniu prób i wybór kreacji do kampanii. 'own' — dawne
 *  „Wznów” „Własnych” zleconych przez autopilota (starsze przebiegi, zapis w bazie). Panel prowadzi z nich do zakładki decyzji. */
export type AutopilotGate='offer'|OperatorWait|'store'|'copy_pick'|'copies'|'own'|'favorites';
export type AutopilotDeps={
 start(productId:string,stage:SessionStage,options:any):Promise<{id:string;created:boolean}>;
 resume(id:string):Promise<{status:string}>;
 recoverable(c:any):boolean;
 /** „Zatwierdź markę” (approveBrand) — kopie po nim czekają na wybór reklam przez człowieka (bramka copy_pick). */
 approve(productId:string,sessionId:string):Promise<unknown>;
 /** Ile reklam konkurencji można teraz wybrać do kopii (competitorAdIds — te same, które przyjmie createStage z copy_ad_ids). */
 copyAds(productId:string):Promise<number>;
 /** Nasz sklep: zapis szablonu i „Zbuduj sklep” (kreator, build_mode full) z kluczami z przebiegu. */
 build(productId:string,ids:{save:string;launch:string}):Promise<{id:string}>;
};
export type AutopilotState={enabled:boolean;current_stage:AutopilotStage|null;paused_stage:AutopilotStage|null;paused_reason:string|null;
 gate:AutopilotGate|null;gate_text:string|null;gate_detail:string|null;started_at:string|null;finished_at:string|null;updated_at:string};
type Gate={kind:'gate';stage:AutopilotStage;gate:AutopilotGate;text:string;detail:string|null};
type Plan={kind:'done'}|{kind:'wait';stage:AutopilotStage}|{kind:'pause';stage:AutopilotStage;reason:string}|Gate
 |{kind:'start';stage:AutopilotStage;options:any}|{kind:'resume';stage:AutopilotStage;sessionId:string}
 |{kind:'approve';stage:'brand';sessionId:string}|{kind:'build';stage:'page'};

const list=(v:any):any[]=>Array.isArray(v)?v:[];
const TRWA=['queued','running'],PORAZKA=['failed','interrupted','partial'];
const COMPETITOR='Wpisz albo wybierz markę konkurencji w zakładce „Reklamy konkurencji”.';
const SUPPLIER_UNCONFIRMED='Nie potwierdzono oferty AliExpress — wklej link do właściwej oferty albo wznów szukanie.';
const NO_COMPETITOR_RE=/Brakuje marki konkurencji|Wybierz markę konkurencji|pasujących marek — wybierz|Nie znaleziono reklam marki/i;
// Etapy z zapisanym wynikiem, którego używają kolejne (jak bloki ścieżki w panelu): częściowe reklamy z reklamami
// i częściowy sklep (np. bez podglądu) nie blokują dalszej pracy — braki widać w ich zakładkach.
function usable(stage:SessionStage,latest:any,done:any,supplier:any):boolean{
 if(stage==='ads')return [latest?.status==='completed'||latest?.status==='partial'?latest:null,done].some(r=>list(r?.result?.ads).length>0);
 if(stage==='store')return !!done||latest?.status==='partial'&&!!latest.result;
 if(stage==='supplier')return latest?.status==='completed'&&latest.result?.selected_product?.ready===true;
 if(stage==='research')return !!done&&!researchOutdated(done.used,supplier?.result?.selected_product,done.result);
 return !!done;
}
/** Powód zatrzymania: to, co ma zrobić człowiek (ocena auto-recovery), a bez niej błąd albo pierwszy brak etapu. */
function reasonOf(stage:SessionStage,s:any):string{
 if(stage==='ads'&&(list(s.result?.brand_candidates).length||NO_COMPETITOR_RE.test(String(s.error??s.message??''))))return COMPETITOR;
 if(s.status==='cancelled')return 'Etap zatrzymano ręcznie — wznów go w jego zakładce albo naciśnij ▶ jeszcze raz.';
 if(stage==='supplier'&&s.status==='completed')return SUPPLIER_UNCONFIRMED;
 const text=s.auto_recovery?.komunikat||(s.status==='partial'?list(s.result?.missing_requirements)[0]:s.error)||s.message;
 return String(text||'Etap wymaga Twojej decyzji.').slice(0,400);
}
/** Decyzja przy wybranej ofercie: potwierdzona niedostępność (wybierz inną) albo czerwone niezgodności bez „Akceptuj ofertę” — ta sama
 *  reguła co panel (shared/offer-flags.ts: wszystkie obecne niezgodności są na liście przyjętych; znany termin ponad 14 dni to nie
 *  niezgodność). */
export function offerGate(sp:any):{text:string;detail:string|null}|null{
 if(!sp||typeof sp!=='object')return null;
 const state=offerState(sp);
 if(state?.blocked)return {text:otherVariantsInStock(sp)>0?'wybierz inny wariant AliExpress':'wybierz inną ofertę AliExpress',detail:state.problem??'Wybrana oferta jest niedostępna na AliExpress.'};
 const {flags,accepted}=offerFlags(sp);
 if(flags.length&&!accepted)return {text:'zaakceptuj ofertę AliExpress',detail:flags.slice(0,3).join(' · ').slice(0,400)};
 return null;
}
/**
 * Następny ruch autopilota do marki (czysta funkcja, testowana bez bazy). Pierwszy etap bez użytecznego
 * wyniku: trwa albo czeka na ponowienie — czekamy; nie było go — startujemy; stanął przed tym ▶ — raz wznawiamy, gdy
 * porażka jest do ponowienia; stanął w trakcie przebiegu (po ponowieniach auto-recovery) — zatrzymujemy się z powodem.
 * done — wszystko do wygenerowanej marki gotowe; dalej prowadzi planFinish (zatwierdzenie marki, nasze reklamy, nasz sklep).
 */
export function planAutopilot(input:{productId:string;runId:string;startedAt:string|Date;attempts:Record<string,string>;product:any;latest:Record<string,any>;done:Record<string,any>;calls?:Record<string,any[]>},recoverable:(c:any)=>boolean):Plan{
 const {productId,runId,attempts,product,latest,done}=input;const evidence=product?.evidence??{};const since=new Date(input.startedAt).getTime();
 for(const stage of SESSION_STAGES){
  const s=latest[stage];
  // Własny produkt: agent konkurencji pracuje obok (inne etapy mogą trwać równolegle) i nie wstrzymuje AliExpress, researchu ani marki.
  if(stage==='ads'&&evidence.manual&&s&&TRWA.includes(s.status))continue;
  if(s&&TRWA.includes(s.status))return {kind:'wait',stage};
  // auto-recovery jeszcze nie ocenił świeżej porażki, zaplanował próbę albo ją właśnie wykonuje — czekamy na jej wynik.
  if(s&&PORAZKA.includes(s.status)&&(s.next_auto_retry_at||s.fresh&&(!s.evaluated||ponawialna(s.auto_recovery))))return {kind:'wait',stage};
  if(usable(stage,s,done[stage],latest.supplier)){
   // Zastrzeżenia albo niedostępność wybranej oferty to decyzja człowieka (jak dziś w zakładce AliExpress): autopilot czeka włączony
   // i rusza sam po „Akceptuj ofertę” albo wyborze innej oferty — zanim research, reklamy i sklep pójdą na tę ofertę.
   const offer=stage==='supplier'?offerGate(s?.result?.selected_product):null;
   if(offer)return {kind:'gate',stage,gate:'offer',...offer};
   continue;
  }
  // Własny produkt i produkt z Instagrama: reklamy konkurencji są dodatkiem — brak marki, pusty albo nieudany wynik nie
  // zatrzymuje AliExpress, researchu i marki (inaczej własne produkty bez reklam stoją na tym kroku).
  if(stage==='ads'&&evidence.manual&&s)continue;
  if(stage==='research'&&done.research&&s?.id===done.research.id){
   // Research zrobiony dla innej oferty albo starą metodą: nowy research kosztuje — decyduje człowiek (marka zostaje).
   // Nowsza, nieudana próba researchu idzie zwykłą drogą porażki (niżej).
   return {kind:'pause',stage,reason:`${researchOutdated(done.research.used,latest.supplier?.result?.selected_product,done.research.result)} Zrób research od nowa w zakładce Research.`};
  }
  if(!s){
   const run=derivedRequestId(runId,`autopilot-${stage}`);
   // Reklamy konkurencji kompleksowo, bez wyboru źródeł: GetHookd i internet; własny produkt — jedna sesja
   // agenta, który sam szuka marki (także bez wskazówki), więc nie pomijamy go i nie czekamy na niego.
   if(stage==='ads')return {kind:'start',stage,options:{request_id:run,ads_gethookd:true,ads_internet:true}};
   if(stage==='supplier'){
    // Link do AliExpress z „Dodaj własny produkt” jest dostawcą — ten sam request_id co startLinkedSuppliers.
    const a=evidence.manual?evidence.aliexpress:null;const link=a?.product_id&&typeof a.url==='string'?(typeof a.link==='string'&&a.link?a.link:a.sku_id?`${a.url}?skuId=${a.sku_id}`:a.url):null;
    return {kind:'start',stage,options:link?{request_id:derivedRequestId(productId,'supplier-link'),supplier_url:link}:{request_id:run}};
   }
   // Marka po researchu: ten sam request_id co then_brand (afterResearch), więc łańcuch i autopilot nie zdublują marki.
   if(stage==='brand')return {kind:'start',stage,options:{request_id:derivedRequestId(done.research.id,'brand')}};
   return {kind:'start',stage,options:{request_id:run}};
  }
  const during=new Date(s.finished_at??s.updated_at).getTime()>=since;
  if(attempts[stage]===s.id||s.request_id===derivedRequestId(runId,`autopilot-${stage}`)||during)return {kind:'pause',stage,reason:reasonOf(stage,s)};
  if(stage==='ads'&&reasonOf(stage,s)===COMPETITOR)return {kind:'pause',stage,reason:COMPETITOR};
  if(s.status==='cancelled')return {kind:'resume',stage,sessionId:s.id};
  if(s.status==='completed')return {kind:'pause',stage,reason:reasonOf(stage,s)};
  // Porażka sprzed tego ▶ (np. sprzed tygodnia, bez ponowień): oceniamy ją jak przy pierwszej próbie — chwilową wznawiamy raz, resztę zostawiamy człowiekowi.
  const o=ocenPorazke({...s,auto_retries:0,auto_recovery:{...(s.auto_recovery??{}),partial_retries:0}},input.calls?.[s.id]??[],recoverable);
  if(!o)return {kind:'wait',stage};
  if(ponawialna(o))return {kind:'resume',stage,sessionId:s.id};
  return {kind:'pause',stage,reason:String(o.komunikat??reasonOf(stage,s)).slice(0,400)};
 }
 return {kind:'done'};
}


// ——— Po marce: zatwierdzenie, wybór reklam do kopii, nasz sklep, decyzje człowieka ———
/** Bramka kopii: kopiowanie czeka na decyzję operatora (jak domena), który wybiera reklamy konkurencji do kopii,
 *  a nie wszystkie naraz. Kopie robią dokładnie reklamy zaznaczone w zakładce Nasze reklamy → Kopie („Skopiuj wybrane”,
 *  createStage z copy_ad_ids); „Bez kopii” przy bramce zapisuje decyzję w przebiegu (attempts.copy='skip'). „Własne” — zdjęcia i film —
 *  robi człowiek ręcznie: autopilot ich nie zleca (wcześniej zlecał serię 3 zdjęć i rolkę UGC). Kraje dodane później uzupełnia
 *  product-market-fill (tylko kopie reklam wybranych w rynku głównym). */
export const COPY_PICK_TEXT='wybierz reklamy konkurencji do skopiowania';
export const COPY_SKIP='skip';
/** Praca autopilota po marce: none — nie ruszyła, working — trwa albo czeka na ponowienie/ocenę auto-recovery, done — skończona (także
 *  częściowo albo zatrzymana przez człowieka), stuck — stanęła po ponowieniach (decyzja człowieka: „Wznów” albo „Usuń ten błąd”),
 *  choose — kopie czekają na wybór reklam przez człowieka. */
export type Work={state:'none'|'working'|'done'|'stuck'|'choose';reason?:string|null};
export type StoreFacts={state:'none'|'working'|'wait'|'stuck'|'ready';wait?:OperatorWait;reason?:string|null};
export type FinishFacts={
 /** Przebieg ▶. */ runId:string;
 brand:{id:string;status:string;approval:string|null;missing:string|null}|null;
 copies:Work;
 /** „Własne” zlecone przez autopilota w starszym przebiegu (te same klucze market_group) — czekamy na nie, „Wznów” przy
  *  stanięciu; nowe przebiegi ich nie mają (null). */ own:Work|null;
 /** Trwa jakaś praca „Własnych” produktu (zleconych przez człowieka) — wybór kreacji czeka, aż skończy. */ ownBusy:boolean;
 store:StoreFacts;
 /** Ten przebieg już zlecił budowę sklepu (attempts.page) — brak budowy znaczy, że człowiek ją usunął. */ built:boolean;
 /** Kraje z gotowymi kreacjami bez ulubionych; null — nie sprawdzano (reklamy jeszcze powstają). none — żaden kraj nie ma gotowej kreacji. */
 favorites:{missing:string[];none:boolean}|null;
 /** Kraje, na które jeszcze powstają odpowiedniki ulubionych (kopie) albo zlecone tłumaczenia „Własnych” (serduszka dojdą same). */
 translating?:string[];
};
const busy=(w:Work|null)=>!!w&&(w.state==='none'||w.state==='working');
const gate=(stage:AutopilotStage,g:AutopilotGate,text:string,detail:string|null=null):Gate=>({kind:'gate',stage,gate:g,text,detail:detail?detail.replace(/\s+/g,' ').trim().slice(0,400):null});
const STORE_GATES:Record<OperatorWait,string>={price:'zatwierdź cenę',shipping:'wybierz wysyłkę',domain:'kup domenę',merchant:'uzupełnij dane sprzedawcy',product:'uzupełnij dane produktu'};
/**
 * Następny ruch po wygenerowanej marce (czysta funkcja). Kolejność: marka (zatwierdzenie za człowieka — zmienia ją potem w zakładce Marka),
 * budowa sklepu, wybór reklam do kopii (bramka), decyzje sklepu, „Wznów”, wybór kreacji, praca w toku, koniec: sklep czeka już tylko
 * na „Opublikuj sklep” (albo jest live), reklamy gotowe i wybrane.
 */
export function planFinish(f:FinishFacts):Plan{
 const b=f.brand;
 if(!b)return {kind:'pause',stage:'brand',reason:'Brak wygenerowanej marki — wygeneruj ją w zakładce Marka.'};
 if(TRWA.includes(b.status))return {kind:'wait',stage:'brand'};
 if(b.approval&&b.approval!=='approved'){
  if(b.status!=='completed'||b.missing)return {kind:'pause',stage:'brand',reason:`Najnowsza wersja marki nie jest gotowa${b.missing?`: ${b.missing}`:''} — dokończ ją w zakładce Marka.`.slice(0,400)};
  return {kind:'approve',stage:'brand',sessionId:b.id};
 }
 // Budowa tego przebiegu usunięta w „Nasz sklep” (ten sam klucz oddałby usuniętą): decyzja człowieka, nowy ▶ zleci nową.
 if(f.store.state==='none')return f.built?{kind:'pause',stage:'page',reason:'Sklep zlecony przez autopilota został usunięty — zbuduj sklep w zakładce „Nasz sklep” albo naciśnij ▶ jeszcze raz.'}:{kind:'build',stage:'page'};
 // Kopie: zamiast zlecać wszystkie reklamy konkurencji — czekamy na wybór człowieka (sklep buduje się w tym czasie dalej).
 if(f.copies.state==='choose')return gate('creatives','copy_pick',COPY_PICK_TEXT,f.copies.reason??null);
 const s=f.store;
 if(s.state==='wait'&&s.wait)return gate('page',s.wait,STORE_GATES[s.wait],s.reason??null);
 if(s.state==='stuck')return gate('page','store','wznów sklep',s.reason??null);
 if(f.copies.state==='stuck')return gate('creatives','copies','wznów kopie reklam',f.copies.reason??null);
 if(f.own?.state==='stuck')return gate('creatives','own','wznów własne kreacje',f.own.reason??null);
 const creativesBusy=busy(f.copies)||busy(f.own)||f.ownBusy||!!f.translating?.length;
 if(!creativesBusy&&f.favorites?.none)return gate('creatives','favorites','przejrzyj kreacje','Żadna kreacja nie jest jeszcze gotowa do kampanii (np. film czeka na odsłuch albo zdjęcia mają uwagi AI) — przejrzyj kopie albo zrób „Własne” w zakładce Własne.');
 if(!creativesBusy&&f.favorites?.missing.length)return gate('creatives','favorites','wybierz kreacje do kampanii',`Serduszko przy reklamach, które mają iść do kampanii: ${f.favorites.missing.map(marketName).join(', ')}.`);
 if(creativesBusy)return {kind:'wait',stage:'creatives'};
 if(s.state!=='ready')return {kind:'wait',stage:'page'};
 return {kind:'done'};
}
/** Stan kopii bez żadnej sesji kopii: decyzja „Bez kopii” albo dawne autopilotCopy bez czego kopiować (attempts.copy) — gotowe;
 *  reklamy konkurencji jeszcze się pobierają — praca w toku; brak reklam do kopii — gotowe (nie ma czego wybrać); inaczej wybór. */
export function copyChoice(o:{attempt:string|undefined;adsRunning:boolean;ads:number}):Work{
 if(o.attempt)return {state:'done'};
 if(o.adsRunning)return {state:'working'};
 if(!o.ads)return {state:'done'};
 return {state:'choose',reason:`Reklamy konkurencji do wyboru: ${o.ads}. Zaznacz w zakładce Nasze reklamy → Kopie te, które kopiujemy, i kliknij „Skopiuj wybrane” (albo „Bez kopii”).`};
}

/** Stan jednej sesji pracy po marce — te same reguły co czekanie autopilota na etapy (auto-recovery ponawia albo jeszcze nie ocenił). */
function workOf(s:any):Work['state']{
 if(TRWA.includes(s.status)||s.next_auto_retry_at||s.provider_retry_at)return 'working';
 // Praca kraju zastąpiona tłumaczeniami ulubionych (auto-recovery.ts, superseded) nie czeka na człowieka — gotowe kreacje zostają.
 if(s.evaluated&&s.auto_recovery?.klasa==='superseded')return 'done';
 if(PORAZKA.includes(s.status)&&s.fresh&&(!s.evaluated||ponawialna(s.auto_recovery)))return 'working';
 return ['failed','interrupted','blocked'].includes(s.status)?'stuck':'done';
}
/** Kilka sesji jednej pracy (kraje): trwa, gdy trwa któraś; stoi, gdy stoi któraś (z powodem i krajem); inaczej gotowa. */
function groupWork(sessions:any[],main:string):Work|null{
 if(!sessions.length)return null;
 const states=sessions.map(s=>({s,state:workOf(s)}));
 if(states.some(x=>x.state==='working'))return {state:'working'};
 const stuck=states.find(x=>x.state==='stuck');
 if(stuck){const why=String(stuck.s.auto_recovery?.komunikat||stuck.s.error||stuck.s.message||'Praca stanęła.');
  return {state:'stuck',reason:(stuck.s.market_id&&stuck.s.market_id!==main?`${marketName(stuck.s.market_id)}: `:'')+why};}
 return {state:'done'};
}
const STORE_SQL=`SELECT r.id,r.status,r.error,r.published_hash IS NOT NULL AS live,COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id,
  (jsonb_typeof(r.offer->'manual_price')='object' OR jsonb_typeof(r.offer->'offer'->'market')='object') AS priced
 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id
 WHERE d.source='ai' AND d.product_id=$1 AND r.build_mode='full' AND r.translation_of IS NULL AND r.deleted_at IS NULL ORDER BY r.created_at DESC LIMIT 20`;
/** Nasz sklep produktu: najnowsza pełna budowa sklepu głównego (ta, którą prowadzi kreator), a opublikowana któraś — sklep jest gotowy. */
export function storeFacts(rows:any[]):StoreFacts{
 if(!rows.length)return {state:'none'};
 if(rows.some(r=>r.live))return {state:'ready'};
 const r=rows[0];
 if(['awaiting_publish','publishing','ready'].includes(r.status)){
  // Cenę PL zatwierdza człowiek (rynek zagraniczny liczy ją sam); po odbiorze bez ceny publikacja nie ruszy.
  if(r.status==='awaiting_publish'&&!r.priced&&r.market_id===LEGACY_MARKET_ID)return {state:'wait',wait:'price'};
  return {state:'ready'};
 }
 if(['blocked','failed'].includes(r.status))return {state:'stuck',reason:r.error?String(r.error):null};
 const wait=storeOperatorWait(r);
 if(wait)return {state:'wait',wait,reason:wait==='product'?String(r.error??''):null};
 // Budowa, odbiór, poprawki i czekanie na system (store_system_wait) — praca w toku; zgoda na publikację przed końcem budowy też
 // (finał opublikuje sklep sam po odbiorze).
 return {state:'working'};
}
/** Klucze „Własnych” zlecanych przez autopilota wcześniej (seria zdjęć i film) — starsze przebiegi czekają na nie dalej. */
const LEGACY_OWN_KEYS=['autopilot-own-photos','autopilot-own-film'];
async function loadFinish(productId:string,runId:string,attempts:Record<string,string>,deps:AutopilotDeps):Promise<FinishFacts>{
 const keys=LEGACY_OWN_KEYS.map(k=>derivedRequestId(runId,k));
 const [brand,work,ads,store,mainStore]=await Promise.all([
  baza().query(`SELECT id,status,result->'approval'->>'status' AS approval,CASE WHEN jsonb_typeof(result->'missing_requirements')='array' THEN result->'missing_requirements'->>0 END AS missing
   FROM app_sessions WHERE product_id=$1 AND stage='brand' AND (result IS NOT NULL OR status IN ('queued','running')) ORDER BY created_at DESC LIMIT 1`,[productId]),
  // Kopie: najnowsza praca każdego kraju; „Własne”: dawne prace autopilota z tego przebiegu (market_group z jego klucza) i każda trwająca.
  baza().query(`SELECT s.id,s.stage,s.status,s.error,s.message,s.auto_recovery,s.next_auto_retry_at,s.provider_retry_at,${marketSql('s')} AS market_id,
    s.input->'options'->>'market_group' AS grp,COALESCE(s.finished_at,s.updated_at)>now()-interval '24 hours' AS fresh,
    COALESCE(s.auto_recovery->>'for' IS NOT DISTINCT FROM COALESCE(s.finished_at,s.updated_at)::text,false) AS evaluated
   FROM app_sessions s WHERE s.product_id=$1 AND (s.stage='creatives' OR s.stage='own' AND (s.status IN ('queued','running') OR s.input->'options'->>'market_group'=ANY($2::text[])))
   ORDER BY s.created_at DESC`,[productId,keys]),
  baza().query("SELECT status FROM app_sessions WHERE product_id=$1 AND stage='ads' ORDER BY created_at DESC LIMIT 1",[productId]),
  baza().query(STORE_SQL,[productId]),
  mainStoreMarkets([productId]),
 ]);
 const b=brand.rows[0];
 const main=mainStore.get(productId)??store.rows[0]?.market_id??(await marketSetting()).market_id;
 const sessions=work.rows;
 // Kopie: najnowsza sesja każdego kraju. Bez żadnej — wybór człowieka (bramka), chyba że nie ma czego kopiować albo zdecydował „Bez kopii”.
 const copiesLatest:any[]=[],seen=new Set<string>();
 for(const s of sessions)if(s.stage==='creatives'&&!seen.has(s.market_id)){seen.add(s.market_id);copiesLatest.push(s);}
 const adsRunning=TRWA.includes(ads.rows[0]?.status);
 const copies:Work=groupWork(copiesLatest,main)??copyChoice({attempt:attempts.copy,adsRunning,ads:adsRunning||attempts.copy?0:await deps.copyAds(productId)});
 const own=groupWork(sessions.filter(s=>s.stage==='own'&&keys.includes(s.grp)),main);
 const facts:FinishFacts={runId,brand:b?{id:String(b.id),status:String(b.status),approval:b.approval??null,missing:b.missing??null}:null,copies,own,
  ownBusy:sessions.some(s=>s.stage==='own'&&TRWA.includes(s.status)),store:storeFacts(store.rows),built:!!attempts.page,favorites:null};
 // Wybór kreacji sprawdzamy dopiero, gdy reklamy skończyły powstawać (także odpowiedniki ulubionych kopii i zlecone tłumaczenia na
 // kraje): kraje produktu z gotowymi kreacjami bez żadnej ulubionej.
 facts.translating=[...await pendingCounterpartMarkets(productId)];
 if(!busy(copies)&&copies.state!=='choose'&&!busy(own)&&!facts.ownBusy&&!facts.translating.length){
  const markets=await productMarketIds(productId,main);
  const ready=await Promise.all(markets.map(async m=>({m,list:await readyCreatives(productId,m)})));
  facts.favorites={missing:ready.filter(x=>x.list.length&&!x.list.some(c=>c.favorite)).map(x=>x.m),none:ready.every(x=>!x.list.length)};
 }
 return facts;
}

const STATE_SQL='SELECT product_id,enabled,current_stage,paused_stage,paused_reason,gate,gate_text,gate_detail,started_at,finished_at,updated_at FROM product_autopilot';
const stateRow=(r:any):AutopilotState=>({enabled:r.enabled,current_stage:r.current_stage,paused_stage:r.paused_stage,paused_reason:r.paused_reason,
 gate:r.enabled?r.gate??null:null,gate_text:r.enabled?r.gate_text??null:null,gate_detail:r.enabled?r.gate_detail??null:null,started_at:r.started_at,finished_at:r.finished_at,updated_at:r.updated_at});
export async function autopilotStates(ids:string[]){
 const {rows}=ids.length?await baza().query(STATE_SQL+' WHERE product_id=ANY($1::uuid[])',[ids]):{rows:[] as any[]};
 return new Map<string,AutopilotState>(rows.map(r=>[r.product_id,stateRow(r)]));
}
export async function autopilotState(id:string){return (await autopilotStates([id])).get(id)??null;}

async function load(productId:string){
 const [product,latest,done]=await Promise.all([
  baza().query('SELECT evidence,deleted_at FROM ai_product_search_results WHERE id=$1',[productId]),
  // fresh/evaluated: czy auto-recovery (ostatnia doba) już ocenił tę porażkę — klucz taki sam jak w auto-recovery.ts.
  baza().query(`SELECT DISTINCT ON(stage) s.*,COALESCE(s.finished_at,s.updated_at)>now()-interval '24 hours' AS fresh,
   COALESCE(s.auto_recovery->>'for' IS NOT DISTINCT FROM COALESCE(s.finished_at,s.updated_at)::text,false) AS evaluated
   FROM app_sessions s WHERE product_id=$1 AND stage=ANY($2::text[]) ORDER BY stage,created_at DESC`,[productId,SESSION_STAGES]),
  baza().query(`SELECT DISTINCT ON(stage) stage,id,result,input->'previous'->'supplier'->'selected_product' AS used FROM app_sessions
   WHERE product_id=$1 AND stage=ANY($2::text[]) AND status='completed' AND result IS NOT NULL ORDER BY stage,created_at DESC`,[productId,SESSION_STAGES]),
 ]);
 const byStage=(rows:any[])=>Object.fromEntries(rows.map(r=>[r.stage,r]));
 return {product:product.rows[0],latest:byStage(latest.rows) as Record<string,any>,done:byStage(done.rows) as Record<string,any>};
}
type Retry={n:number;at:string;reason:string};
type Patch={enabled?:boolean;current_stage?:string|null;paused_stage?:string|null;paused_reason?:string|null;finished?:boolean;attempt?:[string,string];
 gate?:{key:AutopilotGate;text:string;detail:string|null}|null;retry?:[string,Retry|null]};
const save=(productId:string,runId:string,patch:Patch)=>baza().query(
 `UPDATE product_autopilot SET enabled=COALESCE($3,enabled),current_stage=CASE WHEN $4 THEN $5 ELSE current_stage END,paused_stage=CASE WHEN $6 THEN $7 ELSE paused_stage END,
  paused_reason=CASE WHEN $6 THEN $8 ELSE paused_reason END,finished_at=CASE WHEN $9 THEN now() ELSE finished_at END,
  attempts=CASE WHEN $10::text IS NULL THEN attempts ELSE attempts||jsonb_build_object($10::text,$11::text) END,
  gate=CASE WHEN $12 THEN $13 ELSE gate END,gate_text=CASE WHEN $12 THEN $14 ELSE gate_text END,gate_detail=CASE WHEN $12 THEN $15 ELSE gate_detail END,
  retries=CASE WHEN $16::text IS NULL THEN retries WHEN $17::jsonb IS NULL THEN retries-$16::text ELSE retries||jsonb_build_object($16::text,$17::jsonb) END,updated_at=now()
  WHERE product_id=$1 AND run_id=$2 AND enabled`,
 [productId,runId,patch.enabled??null,'current_stage' in patch,patch.current_stage??null,'paused_reason' in patch,patch.paused_stage??null,patch.paused_reason??null,!!patch.finished,
  patch.attempt?.[0]??null,patch.attempt?.[1]??null,'gate' in patch,patch.gate?.key??null,patch.gate?.text??null,patch.gate?.detail??null,
  patch.retry?.[0]??null,patch.retry?.[1]?JSON.stringify(patch.retry[1]):null]);
const pause=(id:string,run:string,stage:string,reason:string)=>{console.log('[autopilot]',id,'zatrzymany:',stage,reason);return save(id,run,{enabled:false,current_stage:null,paused_stage:stage,paused_reason:reason,gate:null});};
/** Chwilowy błąd uruchomienia (sieć, 5xx, limit — shared/failure-reason.ts renewable): kolejna próba za RETRY_MIN, po RETRY_LIMIT zatrzymanie z powodem. */
const RETRY_MIN=10,RETRY_LIMIT=3;
const taskOf=(plan:Plan)=>plan.kind==='start'?plan.stage:plan.kind==='approve'?'approve':plan.kind==='build'?'page':plan.kind==='resume'?plan.stage:'';

/** Jeden krok autopilota dla produktu: co najwyżej jedno uruchomienie, wznowienie albo zatwierdzenie; poza tym czekanie albo decyzja człowieka. */
export async function stepAutopilot(productId:string,deps:AutopilotDeps){
 const row=(await baza().query('SELECT * FROM product_autopilot WHERE product_id=$1 AND enabled',[productId])).rows[0];if(!row)return null;
 const run=row.run_id as string;const attempts=(row.attempts??{}) as Record<string,string>;const data=await load(productId);
 if(!data.product||data.product.deleted_at)return pause(productId,run,'ads','Produkt jest usunięty.');
 // Ocena starej porażki potrzebuje jej wywołań (nierozliczone płatne operacje blokują wznowienie).
 const calls:Record<string,any[]>={};
 for(const s of Object.values(data.latest))if(PORAZKA.includes(s.status)&&!s.next_auto_retry_at)calls[s.id]=(await baza().query('SELECT * FROM app_calls WHERE session_id=$1',[s.id])).rows;
 let plan=planAutopilot({productId,runId:run,startedAt:row.started_at,attempts,...data,calls},deps.recoverable);
 // Do wygenerowanej marki gotowe: dalej zatwierdzenie marki, nasze reklamy i nasz sklep, decyzje człowieka i koniec przed finałem.
 if(plan.kind==='done')plan=planFinish(await loadFinish(productId,run,attempts,deps));
 if(plan.kind==='done'){console.log('[autopilot]',productId,'gotowe: zostają „Opublikuj sklep” i „Uruchom kampanię”');return save(productId,run,{enabled:false,current_stage:null,paused_reason:null,gate:null,finished:true});}
 if(plan.kind==='gate'){
  if(row.gate!==plan.gate||row.gate_text!==plan.text||(row.gate_detail??null)!==plan.detail||row.current_stage!==plan.stage){
   console.log('[autopilot]',productId,'czeka na człowieka:',plan.gate,plan.text);await save(productId,run,{current_stage:plan.stage,gate:{key:plan.gate,text:plan.text,detail:plan.detail}});
  }
  return plan;
 }
 if(plan.kind==='wait'){if(row.current_stage!==plan.stage||row.gate)await save(productId,run,{current_stage:plan.stage,gate:null});return plan;}
 if(plan.kind==='pause')return pause(productId,run,plan.stage,plan.reason);
 const task=taskOf(plan),retry=((row.retries??{}) as Record<string,Retry>)[task];
 if(retry&&new Date(retry.at).getTime()>Date.now()){if(row.current_stage!==plan.stage||row.gate)await save(productId,run,{current_stage:plan.stage,gate:null});return {kind:'wait',stage:plan.stage} as Plan;}
 const cleared=retry?{retry:[task,null] as [string,null]}:{};
 // ■ mogło przyjść w trakcie oceny — sprawdzamy jeszcze raz tuż przed uruchomieniem pracy.
 if(!(await baza().query('SELECT 1 FROM product_autopilot WHERE product_id=$1 AND run_id=$2 AND enabled',[productId,run])).rowCount)return null;
 try{
  if(plan.kind==='start'){
   const r=await deps.start(productId,plan.stage as SessionStage,plan.options);
   await save(productId,run,{current_stage:plan.stage,gate:null,attempt:[plan.stage,r.id],...cleared});
   console.log('[autopilot]',productId,'start:',plan.stage,r.created?'nowa sesja':'istniejąca sesja');
  }else if(plan.kind==='resume'){await save(productId,run,{current_stage:plan.stage,gate:null,attempt:[plan.stage,plan.sessionId],...cleared});await deps.resume(plan.sessionId);console.log('[autopilot]',productId,'wznowienie:',plan.stage);}
  else if(plan.kind==='approve'){
   await deps.approve(productId,plan.sessionId);
   await save(productId,run,{current_stage:'creatives',gate:null,attempt:['approve',plan.sessionId],...cleared});
   console.log('[autopilot]',productId,'marka zatwierdzona — kopie czekają na wybór reklam');
  }else if(plan.kind==='build'){
   const b=await deps.build(productId,{save:derivedRequestId(run,'autopilot-page-save'),launch:derivedRequestId(run,'autopilot-page-launch')});
   await save(productId,run,{current_stage:'page',gate:null,attempt:['page',b.id],...cleared});console.log('[autopilot]',productId,'budowa sklepu:',b.id);
  }
 }catch(error){
  const text=(error instanceof Error?error.message:String(error)).replace(/\s+/g,' ').trim();
  // Ktoś (panel, then_brand) właśnie uruchomił ten etap — to nie porażka, czekamy na niego.
  if(/już trwa|Inna wersja tego etapu/i.test(text))return save(productId,run,{current_stage:plan.stage,gate:null});
  const f=classifyFailure(text);
  if(f.kind==='renewable'){
   const n=(retry?.n??0)+1;
   if(n<RETRY_LIMIT){console.log('[autopilot]',productId,'ponowienie za',RETRY_MIN,'min:',task,text.slice(0,200));
    return save(productId,run,{current_stage:plan.stage,gate:null,retry:[task,{n,at:new Date(Date.now()+RETRY_MIN*60_000).toISOString(),reason:text.slice(0,400)}]});}
   return pause(productId,run,plan.stage,`${failureLine(f)} — ${RETRY_LIMIT} automatyczne próby bez skutku. ${f.hint}`.slice(0,400));
  }
  return pause(productId,run,plan.stage,(text||'Nie udało się uruchomić etapu.').slice(0,400));
 }
 return plan;
}
/** ▶: nowy przebieg (nowy run_id), gdy autopilot nie działa; drugi ▶ w trakcie niczego nie zmienia. */
export async function startAutopilot(productId:string,deps:AutopilotDeps){
 const p=(await baza().query('SELECT deleted_at FROM ai_product_search_results WHERE id=$1',[productId])).rows[0];
 if(!p)throw new Error('Nie znaleziono produktu.');if(p.deleted_at)throw new Error('Ten produkt jest usunięty. Przywróć go, żeby dalej nad nim pracować.');
 await baza().query(`INSERT INTO product_autopilot(product_id,enabled,run_id,started_at) VALUES($1,true,gen_random_uuid(),now())
  ON CONFLICT(product_id) DO UPDATE SET enabled=true,run_id=gen_random_uuid(),attempts='{}',retries='{}',current_stage=NULL,paused_stage=NULL,paused_reason=NULL,
   gate=NULL,gate_text=NULL,gate_detail=NULL,started_at=now(),finished_at=NULL,updated_at=now()
  WHERE NOT product_autopilot.enabled`,[productId]);
 await stepAutopilot(productId,deps).catch(e=>console.error('[autopilot]',productId,e instanceof Error?e.message:String(e)));
 return autopilotState(productId);
}
/** „Bez kopii” przy bramce wyboru reklam: decyzja zapisana w bieżącym przebiegu (attempts.copy), autopilot idzie dalej bez kopii.
 *  Kopie można potem zrobić ręcznie w zakładce Nasze reklamy — nowa praca kopii i tak jest widoczna dla autopilota. */
export async function skipAutopilotCopies(productId:string,deps:AutopilotDeps){
 const r=await baza().query(`UPDATE product_autopilot SET attempts=attempts||jsonb_build_object('copy',$2::text),gate=NULL,gate_text=NULL,gate_detail=NULL,updated_at=now()
  WHERE product_id=$1 AND enabled AND gate='copy_pick'`,[productId,COPY_SKIP]);
 if(!r.rowCount)throw new Error('Autopilot nie czeka teraz na wybór reklam do skopiowania.');
 await stepAutopilot(productId,deps).catch(e=>console.error('[autopilot]',productId,e instanceof Error?e.message:String(e)));
 return autopilotState(productId);
}
/** ■: autopilot nie uruchomi kolejnych etapów; trwający etap dokończy pracę (zatrzymuje go „Zatrzymaj” w jego zakładce). */
export async function stopAutopilot(productId:string){
 await baza().query('UPDATE product_autopilot SET enabled=false,current_stage=NULL,paused_stage=NULL,paused_reason=NULL,gate=NULL,gate_text=NULL,gate_detail=NULL,updated_at=now() WHERE product_id=$1',[productId]);
 return autopilotState(productId);
}
/** Jedna kopia autopilota na całą bazę (db.ts jednaKopia; blokada na wspólnym połączeniu poda, kroki na zwykłych połączeniach z puli). */
export const AUTOPILOT_LOCK:Blokada={klucz:[982771,25]};
/** Przebieg workera (workerTick, co ~5 s): krok dla każdego włączonego autopilota; jeden proces naraz (blokada doradcza). */
export async function autopilotTick(deps:AutopilotDeps){
 await jednaKopia(AUTOPILOT_LOCK,async sygnal=>{
  const {rows}=await baza().query('SELECT product_id FROM product_autopilot WHERE enabled ORDER BY updated_at LIMIT 50');
  // Utrata blokady (db.ts jednaKopia): koniec przed kolejnym produktem.
  for(const {product_id} of rows){sygnal.throwIfAborted();await stepAutopilot(product_id,deps).catch(e=>{if(sygnal.aborted)throw e;console.error('[autopilot]',product_id,e instanceof Error?e.message:String(e));});}
 });
}
