// „Własne” krajów jako tłumaczenia 1:1 (ta sama reklama w innym języku, przez generator obrazów, bez programowej podmiany
// tekstu; na każdy kraj te same ulubione kreacje). Obrazy „Własnych” powstają od zera tylko w rynku głównym; kraj produktu z uzupełnianiem dostaje tłumaczenie każdej
// ulubionej, gotowej do reklam kreacji rynku głównego: ten sam obraz przerobiony przez GPT Image na język kraju (own/translate.ts),
// zapisany jako kreacja własna kraju z jawnym powiązaniem own_creatives.source_creative_id. Tu: które kreacje tłumaczymy, do jakich
// krajów i jaki jest stan każdej pary kreacja × kraj — wspólny odczyt dla uzupełniania krajów, finału, autopilota i serduszek.
import {baza} from './db';
import {env} from './commerce-stripe';
import {LEGACY_MARKET_ID,marketProfile,marketSetting} from './markets';
import {mainStoreMarkets} from './store-versions';

/** Zlecenie „Własnych”, które tłumaczy gotowe kreacje rynku głównego na język kraju sesji (own.job='translate'). */
export const OWN_TRANSLATE_POLICY='own-translate-v1';
/** Ile kreacji najwyżej tłumaczy jedna praca kraju (kolejne ulubione dobiera ta sama praca po skończeniu, potem — następna). */
export const TRANSLATE_BATCH=20;
/** Wersja zasad kontroli tłumaczenia zapisywana w werdykcie (own_creatives.review.kontrola, own/translate.ts). v2:
 *  drobne przesunięcie małego ozdobnika za tekstem innej długości nie jest usterką wierności. */
export const TRANSLATION_CHECK='wiernosc-v2';
/** Klucz wpisu product_market_fill tłumaczenia jednej kreacji. */
export const translationKey=(sourceId:string)=>`translate:${sourceId}`;
const autoFill=()=>env('MARKET_AUTO_FILL')!=='off';

/** Praca od zera, której obrazy kraje dostają jako tłumaczenia ulubionych zamiast powtarzać ją u siebie: nowa seria z obrazem
 *  (concepts, medium obraz — z researchu, formatu, pomysłu, wzoru, linku) i „z marki źródłowej”. Film, scenariusz wideo i plan
 *  karuzeli — jak dotąd (osobno na kraj); GPT Image ich nie przerobi. */
export function translatedOwnWork(own:any){
 if(!own||typeof own!=='object')return false;
 return own.job==='auto_source'||own.job==='concepts'&&(own.medium??'obraz')==='obraz';
}

type MarketRow={market_id:string;auto_fill:boolean};
/** Rynek główny produktu (ten sam wybór w uzupełnianiu krajów, rozdziale nowych „Własnych” i tłumaczeniach): rynek sklepu głównego,
 *  bez sklepu — pierwszy kraj produktu bez uzupełniania (kraje z samych prac sprzed tabeli krajów — po nich), a świeży produkt —
 *  rynek główny ustawienia „Kraje”. */
export function pickMainMarket(markets:{id:string;auto_fill:boolean}[],setting:string){
 return markets.find(m=>!m.auto_fill)?.id??setting;
}
export async function productMainMarket(productId:string){
 const [store,rows,works]=await Promise.all([
  mainStoreMarkets([productId]).then(m=>m.get(productId)),
  baza().query('SELECT market_id,auto_fill FROM product_markets WHERE product_id=$1 ORDER BY added_at,market_id',[productId]).then(r=>r.rows as MarketRow[]),
  baza().query(`SELECT COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id FROM app_sessions WHERE product_id=$1 AND stage IN ('creatives','own')
   GROUP BY 1 ORDER BY min(created_at),1`,[productId]).then(r=>r.rows.map((x:any)=>String(x.market_id))),
 ]);
 if(store)return store;
 const markets=rows.map(r=>({id:String(r.market_id),auto_fill:r.auto_fill===true}));
 for(const m of works)if(!markets.some(x=>x.id===m))markets.push({id:m,auto_fill:false});
 return pickMainMarket(markets,(await marketSetting()).market_id);
}

export type TranslationSource={id:string;numer:number;asset_id:string;session_id:string|null;market_id:string};
/** Kreacje do tłumaczenia: ulubione „Własne” rynku głównego gotowe do reklam (obraz po odbiorze bez wady — ten sam warunek co
 *  kampania, OWN_CAMPAIGN_READY), które same nie są tłumaczeniem; pomysł odłożony przez operatorkę — nie. */
export async function translationSources(productId:string,main:string):Promise<TranslationSource[]>{
 const {rows}=await baza().query(`SELECT oc.id,oc.numer,oc.asset_id,oc.session_id FROM own_creatives oc JOIN own_concepts c ON c.id=oc.concept_id
  JOIN app_assets a ON a.id=oc.asset_id AND a.kind='generated' AND a.mime_type LIKE 'image/%'
  WHERE oc.product_id=$1 AND oc.ulubiona AND oc.status='done' AND oc.source_creative_id IS NULL AND COALESCE(oc.market_id,'${LEGACY_MARKET_ID}')=$2
   AND COALESCE(c.medium,'obraz')='obraz' AND NOT COALESCE(c.excluded,false)
   AND (COALESCE(oc.review->>'ready','true')<>'false' OR COALESCE(oc.review->>'quality_blocked','false')<>'true') ORDER BY oc.numer`,[productId,main]);
 return rows.map((r:any)=>({id:String(r.id),numer:Number(r.numer),asset_id:String(r.asset_id),session_id:r.session_id?String(r.session_id):null,market_id:main}));
}
/** Kraje, do których tłumaczymy: kraje produktu z uzupełnianiem (dodane w produkcie albo z rozdziału nowej pracy), poza rynkiem głównym. */
export async function translationTargets(productId:string,main:string){
 if(!autoFill())return [] as string[];
 const {rows}=await baza().query('SELECT market_id FROM product_markets WHERE product_id=$1 AND auto_fill ORDER BY added_at,market_id',[productId]);
 return rows.map((r:any)=>String(r.market_id)).filter(id=>id!==main&&!!marketProfile(id));
}

export type TranslationState='done'|'working'|'missing'|'waiting'|'refused'|'stopped';
export type TranslationItem={key:string;source:TranslationSource;market_id:string;state:TranslationState;reason:string|null;session_id:string|null;creative_id:string|null};
type Row={id:string;source_id:string;market_id:string;status:string;asset_id:string|null;error:string|null;session_id:string|null};
type Session={id:string;market_id:string;status:string;error:string|null;active:boolean;sources:string[]};
type Fill={market_id:string;work_key:string;state:string;session_id:string|null;reason:string|null;next_attempt_at:Date|null};
const STATUS:Record<string,string>={failed:'nie udała się',interrupted:'została przerwana',blocked:'jest wstrzymana',cancelled:'została zatrzymana',partial:'skończyła się częściowo',completed:'skończyła się bez tłumaczenia'};
const stoppedReason=(s:Session|undefined,marketId:string)=>s?`Praca tłumaczenia ${STATUS[s.status]??s.status}${s.error?`: ${s.error.slice(0,300)}`:''} — wznów ją w zakładce Reklamy (kraj ${marketProfile(marketId)?.pl.kraj??marketId}) albo kliknij „Ponów”.`:'Tłumaczenie przerwane — kliknij „Ponów”.';

/** Zapisane tłumaczenia produktu, prace tłumaczenia i wpisy uzupełniania (jeden odczyt na produkt). */
async function facts(productId:string){
 const [rows,sessions,fills]=await Promise.all([
  baza().query(`SELECT id,source_creative_id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id,status,asset_id,error,session_id FROM own_creatives WHERE product_id=$1 AND source_creative_id IS NOT NULL`,[productId])
   .then(r=>r.rows.map((x:any):Row=>({id:String(x.id),source_id:String(x.source_creative_id),market_id:String(x.market_id),status:String(x.status),asset_id:x.asset_id?String(x.asset_id):null,error:x.error??null,session_id:x.session_id?String(x.session_id):null}))),
  baza().query(`SELECT id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id,status,error,input->'options'->'own'->'source_ids' AS sources,
    (status IN ('queued','running') OR next_auto_retry_at IS NOT NULL OR provider_retry_at IS NOT NULL) AS active
   FROM app_sessions WHERE product_id=$1 AND stage='own' AND input->'options'->>'own_translate_policy' IS NOT NULL ORDER BY created_at`,[productId])
   .then(r=>r.rows.map((x:any):Session=>({id:String(x.id),market_id:String(x.market_id),status:String(x.status),error:x.error??null,active:x.active===true,sources:Array.isArray(x.sources)?x.sources.map(String):[]}))),
  baza().query("SELECT market_id,work_key,state,session_id,reason,next_attempt_at FROM product_market_fill WHERE product_id=$1 AND work_key LIKE 'translate:%'",[productId])
   .then(r=>r.rows.map((x:any):Fill=>({...x,session_id:x.session_id?String(x.session_id):null,next_attempt_at:x.next_attempt_at?new Date(x.next_attempt_at):null}))),
 ]);
 return {rows,sessions,fills};
}
/**
 * Stan tłumaczenia jednej kreacji w kraju: done — gotowe; working — praca tłumaczenia trwa albo czeka na automatyczne ponowienie;
 * missing — do zlecenia; waiting/refused — zlecenie nie ruszyło (ponowienie, po 3 próbach odmowa); stopped — praca stanęła albo
 * tłumaczenie nie przeszło kontroli (decyzja człowieka: „Wznów” w zakładce Reklamy kraju albo „Ponów” w krajach produktu).
 */
function stateOf(source:TranslationSource,marketId:string,f:Awaited<ReturnType<typeof facts>>,now:Date):TranslationItem{
 const base={key:translationKey(source.id),source,market_id:marketId};
 const t=f.rows.find(r=>r.source_id===source.id&&r.market_id===marketId)??null;
 const item=(state:TranslationState,reason:string|null=null,session:string|null=t?.session_id??null)=>({...base,state,reason,session_id:session,creative_id:t?.id??null});
 if(t?.status==='done'&&t.asset_id)return item('done');
 const going=f.sessions.find(s=>s.market_id===marketId&&s.active&&(t?.session_id===s.id||s.sources.includes(source.id)&&(!t||!t.session_id||t.session_id===s.id)));
 if(going)return item('working',null,going.id);
 if(t){
  if(t.status==='error')return item('stopped',t.error??'Tłumaczenie nie przeszło kontroli.');
  // Po „Ponów” kreacja czeka bez pracy (session_id=NULL) — zlecamy ją od nowa.
  if(!t.session_id)return item('missing');
  return item('stopped',stoppedReason(f.sessions.find(s=>s.id===t.session_id),marketId));
 }
 const fill=f.fills.find(x=>x.market_id===marketId&&x.work_key===base.key);
 if(fill?.state==='requested'&&fill.session_id)return item('stopped',stoppedReason(f.sessions.find(s=>s.id===fill.session_id),marketId),fill.session_id);
 if(fill?.state==='refused')return item('refused',fill.reason);
 if(fill?.state==='waiting'&&fill.next_attempt_at&&fill.next_attempt_at>now)return item('waiting',fill.reason);
 return item('missing');
}
/** Każda para ulubiona kreacja rynku głównego × kraj docelowy ze stanem (kolejność: kraj, numer kreacji). */
export async function translationItems(productId:string,o:{main:string;targets:string[];now?:Date;sources?:TranslationSource[]}){
 const sources=o.sources??(o.targets.length?await translationSources(productId,o.main):[]);
 if(!o.targets.length)return {sources,items:[] as TranslationItem[]};
 if(!sources.length)return {sources,items:[] as TranslationItem[]};
 const f=await facts(productId),now=o.now??new Date();
 return {sources,items:o.targets.flatMap(m=>sources.map(s=>stateOf(s,m,f,now)))};
}
/** Kraje produktu, w których trwa zlecone tłumaczenie ulubionych — kampania kraju i bramka wyboru kreacji czekają na nie, zamiast
 *  prosić człowieka o serduszka albo ruszać z częścią kreacji. */
export async function pendingTranslationMarkets(productId:string){
 const main=await productMainMarket(productId);
 const {items}=await translationItems(productId,{main,targets:await translationTargets(productId,main)});
 // Tylko trwające: brakujących tłumaczeń automaty nie zlecają („Własne” na polecenie człowieka, „Zrób Własne” przy
 // kraju), więc kampania kraju i autopilot nie czekają na coś, co bez decyzji człowieka nie ruszy.
 return new Set(items.filter(i=>i.state==='working').map(i=>i.market_id));
}
/** Tłumaczenia kraju, które „Ponów” zleca od nowa: nieudane po kontroli i przerwane bez trwającej pracy (bez usuwania plików —
 *  poprzedni obraz zostaje w wersjach kreacji). */
export async function resetStoppedTranslations(productId:string,marketId:string){
 await baza().query(`UPDATE own_creatives oc SET status='queued',error=NULL,session_id=NULL,updated_at=now() WHERE oc.product_id=$1 AND oc.source_creative_id IS NOT NULL
  AND COALESCE(oc.market_id,'${LEGACY_MARKET_ID}')=$2 AND oc.status<>'done'
  AND NOT EXISTS(SELECT 1 FROM app_sessions s WHERE s.id=oc.session_id AND (s.status IN ('queued','running') OR s.next_auto_retry_at IS NOT NULL OR s.provider_retry_at IS NOT NULL))`,[productId,marketId]);
 await baza().query("DELETE FROM product_market_fill WHERE product_id=$1 AND market_id=$2 AND work_key LIKE 'translate:%'",[productId,marketId]);
}
/** Usterki, które kontrola v2 przepuszcza: przesunięty ozdobnik (gwiazdka, element dekoracyjny). */
const OZDOBNIK='ozdob|dekoracyj|gwiazd';
/**
 * Jednorazowe ponowienie tłumaczeń odrzuconych przez kontrolę sprzed TRANSLATION_CHECK wyłącznie za przesunięty ozdobnik (np. gwiazdka
 * za dłuższym napisem). Jak „Ponów” (resetStoppedTranslations), ale
 * samo i tylko dla tych kreacji: wracają do kolejki bez pracy, uzupełnianie kraju w tym samym takcie zleca je od nowa (nowy build,
 * nowa kontrola), poprzedni obraz zostaje w wersjach, a gotowe dziedziczy serduszko oryginału. Idempotentnie: po ponowieniu werdykt
 * ma review.kontrola=TRANSLATION_CHECK, więc kolejny takt (i kolejna porażka) już ich nie rusza. Tylko ulubione, gotowe oryginały
 * i kraje z uzupełnianiem — inaczej nikt by ich nie zlecił.
 */
export async function retryStrictFidelityTranslations(productId:string){
 const {rows}=await baza().query(`WITH reset AS (UPDATE own_creatives oc SET status='queued',error=NULL,session_id=NULL,updated_at=now()
   WHERE oc.product_id=$1 AND oc.source_creative_id IS NOT NULL AND oc.status='error' AND oc.error LIKE 'Tłumaczenie nie przeszło kontroli po poprawce:%'
    AND COALESCE(oc.review->>'kontrola','')<>$2 AND COALESCE(oc.review->>'product_match','')<>'false'
    AND jsonb_typeof(oc.review->'issues')='array' AND jsonb_array_length(oc.review->'issues')>0
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(oc.review->'issues') i(t) WHERE i.t !~* $3)
    AND EXISTS(SELECT 1 FROM own_creatives src WHERE src.id=oc.source_creative_id AND src.ulubiona AND src.status='done')
    AND EXISTS(SELECT 1 FROM product_markets pm WHERE pm.product_id=oc.product_id AND pm.market_id=COALESCE(oc.market_id,'${LEGACY_MARKET_ID}') AND pm.auto_fill)
    AND NOT EXISTS(SELECT 1 FROM app_sessions s WHERE s.id=oc.session_id AND (s.status IN ('queued','running') OR s.next_auto_retry_at IS NOT NULL OR s.provider_retry_at IS NOT NULL))
   RETURNING oc.id,COALESCE(oc.market_id,'${LEGACY_MARKET_ID}') AS market_id,oc.source_creative_id),
  fill AS (DELETE FROM product_market_fill f USING reset r WHERE f.product_id=$1 AND f.market_id=r.market_id AND f.work_key='translate:'||r.source_creative_id::text RETURNING f.work_key)
  SELECT id,market_id FROM reset`,[productId,TRANSLATION_CHECK,OZDOBNIK]);
 if(rows.length)console.log('[own-translations] kontrola wierności v2: ponawiam tłumaczenia',JSON.stringify({product:productId,creatives:rows.map((r:any)=>`${r.market_id}:${r.id}`)}));
 return rows.map((r:any)=>String(r.id));
}
