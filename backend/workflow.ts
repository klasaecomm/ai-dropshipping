import {previousSupplierReference} from './supplier-reference';
import {supplierWithShipping} from './supplier-panel';
import {mergeSavedInternet,savedInternetSession,savedInternetReceivable,savedInternetLinks} from './saved-internet-ads';
import {instagramBlockedMessage,instagramLoginOf,instagramWorker,latestInstagramLogin,recordInstagramLogin} from './instagram-login';
import {competitorIdentity,plausibleCandidates,settleAds,withOperatorEdits} from '../shared/competitor';
import {collectInternetAds,internetReportResult,INTERNET_ADS_TOOL,socialLinks,canonicalInternetUrl,publicWebUrl} from './internet-ads';
import {productInputFiles} from './instagram-screenshot';
import {instagramReelsTechnique,scanTiles,viralGap,viralGapMessage} from './instagram-technique';
import {SUPPLIER_MATERIALS_POLICY} from './supplier-materials';
import {REFERENCE_FIRST_POLICY,REFERENCE_FIRST_VERSION,OWN_LOOK_POLICY} from './copy-video-direct';
import {PHONE_AUDIO_POLICY} from './copy-audio';
import {NATURAL_AUDIO_POLICY} from './copy-video-contract';
import {REELS_SPEECH_POLICY} from './copy-speech';
import {SOURCE_PACED_NATIVE_POLICY,SOURCE_PACED_NATIVE_VERSION} from './copy-video-production';
import {OWN_CATALOG_POLICY} from './own/catalog-direction';
import {SESSION_STUDIO_POLICY} from './own/session-studio';
import {OPUS_AUTHOR_POLICY,OPUS_SCENE_RECOVERY_POLICY,OPUS_REVIEW_POLICY} from './own/opus-author';
import {TRESC_ODRZUCONA} from './image-provider';
import {OWN_ARGUMENT_POLICY,OWN_OFFER_POLICY,OWN_BOLD_COPY_POLICY,OWN_STORY_POLICY,OWN_COPY_FINISH_POLICY,assertCurrentAngle} from './own/arguments';
import { researchOutdated, researchProductKey, RESEARCH_PRODUCT_POLICY } from './research-source';
import { creativeVariantFor,latestSupplier,type CreativeVariant } from './product-colors';
import { regenerationQueueTick } from './own/regeneration-queue';
import { autopilotTick, type AutopilotDeps } from './product-autopilot';
export { researchOutdated } from './research-source';
import { randomUUID, createHash } from 'node:crypto';
import { open,readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { load as loadHtml } from 'cheerio';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z, ZodError } from 'zod';
import { baza } from './db';
import { przyjmijWynik } from './przyjecie-wyniku';
import { stagePrompt,sessionStagePrompt,PROMPT_VERSION } from './prompts';
import { runStageAgent,STAGE_AGENT_TOOL,SESSION_PROTOCOL } from './stage-agent';
import { registerStageToolHost,stageAssetUrl,recordAgentComparison,type StageTool } from './stage-mcp';
import { srodowiskoPodpiete } from './srodowisko';
import { pytanie,BladFloty } from './fleet';
import { toolContext,publicAsset,getAsset,saveAsset,copyPatternAsset } from './assets';
import { STAGES,KnownToolError,SUPPLIER_FIRST,type StageKey } from './types';
import { researchToolDefinitions,executeResearchTool,summarizeAd,canonicalBrandSearchArgs,inspirationSearchArgs,summarizeSearchMeta,aliExpressMediaUrls,permanentlyUnavailable } from './research-tools';
import { mediaToolDefinitions,executeMediaTool,mediaCapabilities,preflightMediaProductAssets,VISUAL_REVIEW_VERSION,SOURCE_COMPARISON_VERSION,inspectionFilter } from './media-tools';
import { PAGE_LAUNCH_REQUIREMENTS,MISSING_PRODUCT_MEDIA } from './page';
import { assertReviewedProductAsset } from './product-fidelity';
import { VIDEO_LAYOUT_VERSION } from './video-layout';
import { isInspectionTarget } from './inspection-scope';
import { AGENT_MODEL, AGENT_EFFORT } from './agent-model';
import { REFUSED_BEFORE_START_RE } from './copy-video-api';
import { creditRefusal, higgsfieldCredits, COPY_RETRY_MESSAGE } from './copy-retry';
import {collectCopyAnalyses} from './copy-provider-recovery';
import {reconcileCopyIntents} from './copy-reconcile';
import { srodowiskoSesje } from './copy-execution';
import { autoRecoveryTick, ORPHANED_CALL, AUTO_RETRY_LIMIT, zastapionaKopiami } from './auto-recovery';
import { NEWER_BUILD_SQL, REQUEUE_BUILD_SQL, reportBuild } from './app-build';
import { AD_FORMATS, nearestAdFormat } from './ad-format';
import { normalizeBrandResult, brandTypography } from '../shared/brand-result';
import { assertMissingResponseAcknowledgement } from './response-recovery';
import {storeMediaPlan,MEDIA_PLAN_VERSION} from './store-media-plan';
import { ShutdownSignal,StoppedSignal,type ChainDeps } from './fleet-chain';
import { derivedRequestId } from './research-chain';
import { runResearch, RESEARCH_PERSUASION_POLICY } from './research-single';
import { runBrand, VisualBrief } from './visual-brand';
import { runBrandSession, brandSessionPlugin } from './brand-session';
import { runCopy } from './copy-chain';
import { runCopySession,copyAgentPlugin } from './copy-session';
import { runOwn, OwnJob, ownBudgetUsd } from './own/chain';
import { ownStore } from './own/store';
import { OWN_SESSION_FLOW, ownSessionJob, ownSessionPlugin, runOwnSession } from './own/session';
import {OWN_FAST_POLICY,fastOwnFlow,fastOwnJob,runFastOwn} from './own/fast';
import {runOwnFilm} from './own/film';
import {FILM_VOICE_POLICY} from './own/film-narrative';
import {FILM_VOICE_CAST_POLICY} from './own/film-voices';
import {OWN_FILM_POLICY} from '../shared/own-generation';
import {LEGACY_MARKET_ID,addProductMarket,inheritedMarketFor,isMarketStage,marketForNewWork,marketName,marketProfile,marketSql,marketsForNewWork,sessionMarket,sessionMarketId,snapshotMarket,type MarketSnapshot} from './markets';
import {CUSTOMER_COPY_POLICY} from './own/customer-copy';
import { aliProductId, brandCandidates, matchBrand, operatorOffer, operatorOfferHint, selectBrandAds } from './manual-product';
import { chooseOffer, partVariantWarning, reputationOf, reputationWarning } from './supplier-reputation';
import { DELIVERY_ACCEPT_MAX_DAYS, DELIVERY_RULE, deliveryDays, deliveryFlag, fastestOptions, optionAcceptsDelivery, optionMeetsDeliveryRule, plnConverter, reasonableShipping, shippingScore } from './delivery-rule';
import { LOW_STOCK, offerGone, offerState, searchAgainReason } from '../shared/offer-availability';
import {LISTING_MATCH_VERSION,shipFromOf,type ListingMatch} from './supplier-match';
import {doKraju,listingMatches,runScout,SCOUT_VERSION,scoutPrompt,supplierCountriesFrom,type ScoutSummary} from './supplier-scout';
import { selectedOffer } from './supplier-availability';
import { knownLongDeliveryFlag } from '../shared/offer-flags';
import { nbpRates } from './store-pricing';
import { applyShippingChoice } from './supplier-refresh';
import { storeOperatorWait, storeSystemWait } from './store-progress';
import type { ToolDefinition } from './types';
import {OWN_TRANSLATE_POLICY,productMainMarket,translatedOwnWork} from './own-translations';
import {marketRequestId} from './market-request';
import {COPY_COUNTERPARTS} from './copy-counterparts';
import {runOwnTranslate} from './own/translate';
// Operacje kontrolerów „research” i „marka”: nie trafiają do listy narzędzi agenta,
// ale przechodzą przez ten sam dziennik rezerwacji i kosztów co każde płatne wywołanie.
export const controllerToolDefinitions:ToolDefinition[]=[
 {name:'research_step',description:'Tura rozmowy researchu Marka na flocie.',paid:true,reserveUsd:1.5},
 {name:'research_deep',description:'Pogłębiony research rynku na flocie.',paid:true,reserveUsd:8},
 {name:'brand_visual_brief',description:'Paleta i motyw logo z gotowego researchu, jedno pytanie do modelu.',paid:true,reserveUsd:1.5},
 {name:'brand_step',description:'Kierunki marki albo poprawka części marki na flocie.',paid:true,reserveUsd:1.5},
 {name:'brand_logo_choice',description:'Wybór najlepszego znaku przez ocenę obrazów.',paid:true,reserveUsd:1},
 {name:INTERNET_ADS_TOOL,description:'Wyszukiwanie publicznych materiałów marki w internecie.',paid:true},
 {name:'copy_video_step',description:'Produkcja pełnego filmu przez Sola i MCP Higgsfield/ElevenLabs v4.',paid:true,reserveUsd:1.5},
 {name:'copy_video_review',description:'Niezależny odbiór całego filmu i audio.',paid:true,reserveUsd:1.5},
 {name:'copy_provider',description:'Trwałe zlecenie dostawcy odtwarzania filmu.',paid:true},
 {name:'copy_analysis',description:'Analiza reklamy konkurencji i nasza wersja tekstów (kopiowanie).',paid:true,reserveUsd:1},
 {name:'own_step',description:'Krok generatora własnych kreacji (pomysł, kontrola polszczyzny, zasady, tekst do Meta).',paid:true,reserveUsd:1},
 {name:STAGE_AGENT_TOOL,description:'Tura etapu prowadzonego jako jedna sesja agenta w środowisku wykonawczym.',paid:true,reserveUsd:1},
];
export const allTools=[...researchToolDefinitions,...mediaToolDefinitions,...controllerToolDefinitions];
const FLEET_SESSION_TOOLS=[INTERNET_ADS_TOOL,'research_step','research_deep','brand_step','copy_video_step','copy_video_review',STAGE_AGENT_TOOL];
/** Płatna operacja bez wyniku, którą da się bezpiecznie odebrać po zapisanym uchwycie dostawcy. */
export const recoverablePaidCall=(c:any)=>(c.tool==='copy_provider'&&!!c.provider_checkpoint?.provider_id)||(FLEET_SESSION_TOOLS.includes(c.tool)&&!!(c.provider_checkpoint?.sesja||c.provider_checkpoint?.submission_key));
/** To samo co recoverablePaidCall, w SQL (alias c). */
const RECOVERABLE_CALL_SQL=`(c.tool='copy_provider' AND COALESCE(c.provider_checkpoint->>'provider_id','')<>'') OR (c.tool IN (${FLEET_SESSION_TOOLS.map(t=>`'${t}'`).join(',')}) AND (COALESCE(c.provider_checkpoint->>'sesja','')<>'' OR COALESCE(c.provider_checkpoint->>'submission_key','')<>''))`;
const COPY_BLOCKED_MESSAGE='Kopia czeka na rozliczenie zlecenia u dostawcy (nie wiadomo, czy ruszyło). Sprawdź je poniżej — potem wznów.';
/** Etapy kontrolerów: wspólna klasyfikacja odzyskiwania; wykonanie w osobnych torach. */
const LONG_LANE_SQL=`(stage='research' OR (stage='brand' AND COALESCE(input->'options'->>'brand_flow','')='research_v2') OR (stage='creatives' AND COALESCE(input->'options'->>'creative_flow','')='copy_v1'))`;
/** Zlecenia „Stwórz własne kreacje” to kliknięcia operatorki: własny tor, żeby nie czekały za researchem ani multimediami. */
const OWN_LANE_SQL=`stage='own'`;
/** Własne filmy: produkcja trwa godzinę i dłużej, więc ma własny tor i nie zajmuje miejsc zwykłych „Własnych”. */
const FILM_LANE_SQL=`(stage='own' AND COALESCE(input->'options'->>'own_film_policy','')<>'')`;
const FILM_SESSION_SQL=`(s.stage='own' AND COALESCE(s.input->'options'->>'own_film_policy','')<>'')`;
const BRAND_LANE_SQL=`(stage='brand' AND COALESCE(input->'options'->>'brand_flow','')='research_v2')`;
const COPY_LANE_SQL=`(stage='creatives' AND COALESCE(input->'options'->>'creative_flow','')='copy_v1')`;
// Dostawca i reklamy marki jako sesje agenta trwają minuty: własny pas, żeby nie blokowały pobierania i innych etapów.
/** „Reklamy konkurencji” własnego produktu jako jedna sesja agenta: marka i jej materiały (GetHookd, Instagram, TikTok, sklep). */
export const COMPETITOR_FLOW='competitor_v1';
const AGENT_LANE_SQL=`(stage IN ('supplier','ads') AND COALESCE(input->'options'->>'agent_flow','')='session_v1')`;
/** Zajęcie sesji z kolejki. Czekanie w kolejce nie zjada limitu czasu etapu (kopie czekały w kolejce kopii
 * dłużej niż swoje 3 h i padały od razu na „Sesja nie jest aktywna.”) — termin przesuwamy o czas od zakolejkowania. */
const CLAIM_SET=`status='running',worker_id=$1,lease_until=now()+interval '90 seconds',deadline_at=deadline_at+GREATEST(interval '0',now()-updated_at),updated_at=now()`;
/** Kolejka do zajęcia: bez sesji nowszego, działającego buildu (rolling update, app-build.ts) — stary pod nie psuje sesji, której opcji
 *  nie zna; zostawia ją nowemu. Wszystkie tory i etapy. */
const QUEUED_SQL=`status='queued' AND NOT ${NEWER_BUILD_SQL('app_sessions.app_build')}`;
const stageDeadline=(stage:string,options?:any)=>stage==='own'&&options?.own_film_policy?(options.own?.job==='film'?`${120+90*Number(options.own.count??1)} minutes`:'3 hours'):options?.agent_flow==='session_v1'&&stage!=='creatives'?(stage==='supplier'||stage==='own'?'3 hours':'90 minutes'):stage==='research'?'4 hours':stage==='brand'?'90 minutes':stage==='creatives'&&options?.creative_flow==='copy_v1'?'3 hours':stage==='own'?'2 hours':'45 minutes';
const STAGE_LABELS:Record<StageKey,string>={ads:'Reklamy konkurencji',store:'Sklep konkurencji',supplier:'Dostawcy',research:'Research',brand:'Nasza marka',media:'Multimedia',creatives:'Nasze reklamy',own:'Własne kreacje',page:'Strona sprzedażowa'};
const allowed:Record<StageKey,string[]>={
 ads:['get_ad','get_ads','archive_ads_media','search_brand_ads','archive_media','inspect_media'],
 store:['archive_store','render_store','fetch_page','archive_media','inspect_media'],
 supplier:['aliexpress_image_search','aliexpress_text_search','aliexpress_variants','aliexpress_product_details','archive_aliexpress_product','aliexpress_shipping','compare_listing','fetch_page','archive_media','compare_source_media','inspect_media'],
 research:[],
 own:[],
 brand:['web_search','check_name','fetch_page','generate_image','inspect_media'],
 media:['generate_image','edit_image','compose_video','inspect_media'],
 creatives:['generate_image','edit_image','voice_capabilities','generate_voice','compose_video','inspect_media'],
 page:[],
};
const Decision=z.object({action:z.string().max(60),arguments_json:z.string().max(80000),reason:z.string().max(2000),result_json:z.string().max(100000)}).superRefine((value,ctx)=>{
 const keys:('arguments_json'|'result_json')[]=value.action==='finish'?['arguments_json','result_json']:['arguments_json'];
 for(const key of keys){
  try{const parsed=JSON.parse(value[key]);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();}
  catch{ctx.addIssue({code:'custom',path:[key],message:'Wymagany kompletny obiekt JSON.'});}
 }
});
const DECISION_SCHEMA={type:'object',additionalProperties:false,properties:{action:{type:'string'},arguments_json:{type:'string'},reason:{type:'string'},result_json:{type:'string'}},required:['action','arguments_json','reason','result_json']};
const workerId=randomUUID();let active=false;let shuttingDown=false;
function stable(value:any):string {if(Array.isArray(value))return '['+value.map(stable).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';return JSON.stringify(value);}
function fingerprint(args:any){return createHash('sha256').update(stable(args)).digest('hex');}
// store_operator_wait: sklep w toku, który czeka na decyzję człowieka (cena, wysyłka, domena, dane) — na liście „czeka na Ciebie”,
// nie praca w toku; pełny powód (store_error) nie idzie do listy. store_system_wait: sklep czeka na system (odbiór na sprawną
// przeglądarkę środowiska) — krótki stan z godziną ponowienia w linii stanu, nie decyzja.
export function productRow(row:any){const {store_error,...rest}=row;return {...rest,ad_id:Number(row.ad_id),brand_id:row.evidence?.brand?.id??null,ad:row.evidence,
 ...('store_status' in row?{store_operator_wait:storeOperatorWait({status:row.store_status,error:store_error}),store_system_wait:storeSystemWait({status:row.store_status,error:store_error})}:{})};}
/** Limit kosztu wyczerpany (np. powtórka pogłębionego researchu zjadła rezerwę):
 * operatorka może jawnie podnieść limit o BUDGET_STEP_USD i wznowić, najwyżej do BUDGET_CAP_USD. Panel sam limitu nie podnosi. */
export const BUDGET_STEP_USD=10,BUDGET_CAP_USD=50;
const canExtendBudget=(row:any)=>['interrupted','failed','partial','cancelled'].includes(row.status)&&!['page','media'].includes(row.stage)&&Number(row.budget_usd)<BUDGET_CAP_USD&&Number(row.step)<Number(row.max_steps)
 &&(Number(row.reserved_usd)>=Number(row.budget_usd)||/limit rezerw kosztu|limit budżetu/i.test(String(row.error??''))
  // Own film: one film of the series reached its own limit (copy-video-api filmBudgetLeft).
  // The production agent may also stop before reserving and describe the budget in its own words.
  ||row.stage==='own'&&!!row.input?.options?.own_film_policy&&/limit kosztu tego filmu|remaining[ _]budget|budżet|budget/i.test(JSON.stringify(row.result?.warnings??[])));
export function sessionRow(row:any){return {...row,can_extend_budget:canExtendBudget(row),costs:{gethookd_credits:Number(row.used_gethookd_units)/100,model_usd:Number(row.model_usd),generation_usd:Number(row.generation_usd),reserved_usd:Number(row.reserved_usd),budget_usd:Number(row.budget_usd),unknown:row.unknown_cost},can_resume:['interrupted','failed','partial','cancelled'].includes(row.status)&&row.stage!=='page'&&row.stage!==SUPPLIER_ARCHIVE_STAGE&&Number(row.reserved_usd)<Number(row.budget_usd)&&(Number(row.step)<Number(row.max_steps)||row.stage==='supplier'&&row.status==='partial'&&Number(row.max_steps)<60)};}
/** Zdjęcie produktu na liście i w nagłówku: wybrany produkt AliExpress — to, co dostanie klient.
 * Bez wybranego SKU — pierwsze zdjęcie źródłowe.
 * store_status/store_ready (tylko odczyt): stan najnowszej budowy naszego sklepu i czy któraś jest gotowa —
 * lista produktów liczy z nich etap „Sklep” na ścieżce produktu.
 * Ścieżka do kampanii (etapy, w trakcie z podetapami, potem przygotowanie strony i start kampanii): store_sale_stage (wygląd → sprzedaż), Strona marki na Facebooku (facebook-pages.ts) i ostatnie
 * uruchomienie kampanii z panelu (meta_launches); campaign_waiting = utworzona wstrzymana, jeszcze bez „Wznów”;
 * campaign_starting = po „Uruchom kampanię” serwer ją jeszcze włącza (zlecenie startu).
 * Nieudany start z kampanią w Meta, który worker jeszcze uzgadnia (completion ≠ refused), to „processing” — kampania się tworzy.
 * Kraje produktu (pakiet i kampanie krajów z finału): z ostatniego startu KAŻDEGO kraju — najpierw kraj czekający
 * na „Wznów”, potem z kampanią albo w toku, potem najnowszy. Odmowa albo nieudany start jednego kraju nie przykrywa kampanii pozostałych
 * (start jednego kraju odbity od przerwy Meta nie może dawać na liście „start nie udał się”, gdy pozostałe czekają wstrzymane).
 * facebook_promotion (krok „Strona marki” panelu kampanii): ostatni odczyt, czy konto reklamowe może reklamować ze Strony.
 * Wydajność: zdjęcie oferty po kluczu pliku, zdjęcie źródłowe z indeksu app_assets_product_photo (schema.sql). */
export const PRODUCT_QUERY=`SELECT p.*, CASE WHEN COALESCE(ali.id,thumb.id) IS NOT NULL THEN '/api/assets/'||COALESCE(ali.id,thumb.id) END AS image_url,
 ali.id IS NOT NULL AS image_from_supplier, sb.status AS store_status, sb.error AS store_error, COALESCE(sb.ready,false) AS store_ready,sb.sale_stage AS store_sale_stage,sb.build_mode AS store_build_mode,COALESCE(sb.offer_drift,false) AS store_offer_drift,
 fb.status AS facebook_status,fb.page_url AS facebook_page_url,fb.error AS facebook_error,pp.status AS facebook_promotion,ml.status AS campaign_status,ml.meta_campaign_id AS campaign_id,
 (ml.status='completed' AND ml.started_at IS NULL AND ml.publish IS DISTINCT FROM 'true' AND ml.start_state IS DISTINCT FROM 'waiting') AS campaign_waiting,
 (ml.status='completed' AND ml.started_at IS NULL AND ml.start_state='waiting') AS campaign_starting
 FROM ai_product_search_results p LEFT JOIN LATERAL (SELECT a.id FROM app_sessions s JOIN app_assets a ON a.id=(CASE WHEN s.result->'selected_product'->>'selected_image_asset_id'
 ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN (s.result->'selected_product'->>'selected_image_asset_id')::uuid END)
 AND a.product_id=p.id AND a.mime_type LIKE 'image/%' WHERE s.product_id=p.id AND s.stage='supplier' ORDER BY s.created_at DESC LIMIT 1) ali ON true
 LEFT JOIN LATERAL (SELECT a.id FROM app_assets a WHERE a.product_id=p.id AND a.mime_type LIKE 'image/%'
 AND COALESCE(a.metadata->>'purpose','')<>'logo' AND (a.kind='source' OR a.metadata->>'purpose'='product')
 ORDER BY CASE WHEN a.kind='source' THEN 0 ELSE 1 END,a.created_at LIMIT 1) thumb ON true
 LEFT JOIN LATERAL (SELECT r.status,r.sale_stage,r.build_mode,r.error,EXISTS(SELECT 1 FROM store_build_runs x JOIN store_build_drafts xd ON xd.id=x.draft_id WHERE xd.source='ai' AND xd.product_id=p.id AND x.status='ready' AND x.deleted_at IS NULL) AS ready,
 EXISTS(SELECT 1 FROM store_build_runs x JOIN store_build_drafts xd ON xd.id=x.draft_id WHERE xd.source='ai' AND xd.product_id=p.id AND x.deleted_at IS NULL AND x.build_mode='full'
  AND (x.published_hash IS NOT NULL OR x.status='ready') AND x.offer->'pricing'->'source'->>'product_id'<>(SELECT s.result->'selected_product'->>'product_id' FROM app_sessions s
  WHERE s.product_id=p.id AND s.stage='supplier' AND s.status='completed' AND s.result->'selected_product'->>'ready'='true' ORDER BY s.created_at DESC LIMIT 1)) AS offer_drift
 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE d.source='ai' AND d.product_id=p.id AND r.deleted_at IS NULL ORDER BY r.created_at DESC LIMIT 1) sb ON true
 LEFT JOIN facebook_pages fb ON fb.product_id=p.id
 LEFT JOIN LATERAL (SELECT x.status FROM meta_page_promotions x WHERE x.page_id=fb.page_id ORDER BY x.checked_at DESC LIMIT 1) pp ON true
 LEFT JOIN LATERAL (SELECT CASE WHEN m.status='failed' AND m.meta_campaign_id IS NOT NULL AND COALESCE(m.completion->>'state','')<>'refused' THEN 'processing' ELSE m.status END AS status,
  m.meta_campaign_id,m.started_at,m.payload->>'publish' AS publish,m.start_request->>'state' AS start_state FROM meta_launches m WHERE m.product_id=p.id
  AND m.id IN (SELECT DISTINCT ON (COALESCE(x.market_id,'${LEGACY_MARKET_ID}')) x.id FROM meta_launches x WHERE x.product_id=p.id ORDER BY COALESCE(x.market_id,'${LEGACY_MARKET_ID}'),x.created_at DESC)
  ORDER BY (m.status='completed' AND m.started_at IS NULL AND m.payload->>'publish' IS DISTINCT FROM 'true') DESC,(m.meta_campaign_id IS NOT NULL OR m.status IN ('validating','accepted','processing')) DESC,m.created_at DESC LIMIT 1) ml ON true`;
type Db={query:(sql:string,args?:any[])=>Promise<any>};
/** db — połączenie transakcji, gdy czyta je kod pod blokadą (bez drugiego połączenia z puli w transakcji). */
export async function getProduct(id:string,db:Db=baza()){const {rows}=await db.query(PRODUCT_QUERY+' WHERE p.id=$1',[id]);if(!rows[0])throw new Error('Nie znaleziono produktu.');return productRow(rows[0]);}
/** „Usuń produkt”: znika z listy i wyników wyszukiwania, dane i powód zostają. Nie usuwamy produktu w trakcie pracy. */
export const WORK_IN_PROGRESS='Trwa praca nad tym produktem';
export async function deleteProduct(id:string,reason:string,stop=false){
 const running=(await baza().query("SELECT id,stage FROM app_sessions WHERE product_id=$1 AND status IN ('queued','running') ORDER BY created_at",[id])).rows;
 // „Zatrzymaj pracę i usuń” (produkt z zawieszoną pracą też musi dać się usunąć):
 // zatrzymujemy jak przyciskiem „Zatrzymaj” — trwająca płatna operacja zostanie rozliczona, kolejnych nie będzie.
 if(running.length&&!stop)throw new Error(`${WORK_IN_PROGRESS} (${[...new Set(running.map(r=>STAGE_LABELS[r.stage as StageKey]??r.stage))].join(', ')}). Usunięcie ją zatrzyma.`);
 for(const r of running)await cancelSession(r.id);
 const r=await baza().query('UPDATE ai_product_search_results SET deleted_at=now(),delete_reason=$2 WHERE id=$1 AND deleted_at IS NULL RETURNING id',[id,reason.trim()||null]);
 if(!r.rowCount){await getProduct(id);throw new Error('Ten produkt jest już usunięty.');}
 return {id,deleted:true};
}
export async function restoreProduct(id:string){
 const r=await baza().query('UPDATE ai_product_search_results SET deleted_at=NULL,delete_reason=NULL WHERE id=$1 RETURNING id',[id]);
 if(!r.rowCount)throw new Error('Nie znaleziono produktu.');return {id,deleted:false};
}
export async function getSession(id:string){const {rows}=await baza().query('SELECT * FROM app_sessions WHERE id=$1',[id]);if(!rows[0])throw new Error('Nie znaleziono sesji.');return rows[0];}
export async function getStages(productId:string,marketId:string=LEGACY_MARKET_ID){
 // Etapy rynkowe (kopie, Własne) pokazują stan wybranego rynku; inne etapy są wspólne dla produktu.
 const scope=`(stage NOT IN ('creatives','own') OR ${marketSql()}=$2)`;
 // Zlecenia odrzucone przez operatorkę („Usuń ten błąd”) nie są stanem etapu.
 const {rows}=await baza().query(`SELECT DISTINCT ON(stage) * FROM app_sessions WHERE product_id=$1 AND ${scope} AND NOT (status='cancelled' AND message IS NOT DISTINCT FROM $3) ORDER BY stage,created_at DESC`,[productId,marketId,DISMISSED_MESSAGE]);
 // Ostatni UKOŃCZONY wynik etapu: gdy późniejsza próba stanęła albo trwa, panel nadal pokazuje gotową pracę.
 const {rows:done}=await baza().query(`SELECT DISTINCT ON(stage) stage,id,result,input->'previous'->'supplier'->'selected_product' AS supplier_used FROM app_sessions WHERE product_id=$1 AND status='completed' AND result IS NOT NULL AND ${scope} ORDER BY stage,created_at DESC`,[productId,marketId]);
 const product=await getProduct(productId);const savedWeb=await savedInternetSession(baza(),productId,product);
 // Materiały dodane przez operatorkę i odrzucone reklamy (evidence) dokładamy do wyniku „Reklamy” przy odczycie (shared/competitor.ts).
 const edit=(r:any)=>withOperatorEdits(r,product.evidence);
 const research=done.find(row=>row.stage==='research');const outdated=research?researchOutdated(research.supplier_used,done.find(row=>row.stage==='supplier')?.result?.selected_product,research.result):null;
 return STAGES.map(key=>{const latest=rows.find(row=>row.stage===key);const s=key==='ads'&&savedWeb&&['queued','running'].includes(savedWeb.status)?savedWeb:latest;const c=done.find(row=>row.stage===key);const completed=c&&c.id!==s?.id?{completed_session_id:c.id,completed_result:key==='ads'?edit(c.result):c.result}:{};
  const extra=key==='research'&&outdated?{outdated}:key==='ads'&&savedWeb?{saved_internet_session_id:savedWeb.id,saved_internet_can_receive:savedInternetReceivable(savedWeb)}:{};
  // Reklamy: wynik złożony ze wszystkich źródeł i ich wspólna ocena (settleAds — brak marki w GetHookd nie przesłania pobranych materiałów).
  const ads=key==='ads'&&s?settleAds(s.status,edit(mergeSavedInternet(s.result,savedWeb?.result))):null;
  // Stan automatycznego ponawiania (tylko odczyt): lista produktów pokazuje zaplanowane ponowienie jako pracę w toku, nie błąd.
  return s?{key,status:ads?ads.status:s.status,session_id:s.id,result:ads?ads.result:s.result,message:s.message,updated_at:s.updated_at,costs:sessionRow(s).costs,next_auto_retry_at:s.next_auto_retry_at??null,auto_retries:Number(s.auto_retries??0),auto_recovery:s.auto_recovery??null,market_id:isMarketStage(key)?sessionMarketId(s):null,...completed,...extra}:key==='ads'&&edit(null)?{key,status:'idle',result:edit(null)}:{key,status:'idle'};});
}
/** Etapy „Nasze”: ruszają dopiero, gdy jest gotowy wybrany produkt AliExpress. */
const OUR_STAGES:StageKey[]=['research','brand','creatives','own','page'];
/** Research robimy raz na produkt: gotowego nie powtarzamy. */
const RESEARCH_DONE='Research tego produktu z AliExpress jest już gotowy. Drugi raz go nie robimy — otwórz zakładkę Research, żeby go zobaczyć.';
/**
 * Research opisuje produkt, który dostanie klient (najpierw AliExpress, research z produktu
 * z AliExpress, marka źródłowa to tylko inspiracja). Research sprzed wyboru oferty AliExpress albo dla innej oferty
 * jest nieaktualny — tylko taki wolno zrobić drugi raz (wyjątek od „research raz na produkt”). Wariant (kolor, wtyczka)
 * tej samej oferty researchu nie zmienia.
 */
const CURRENT_SUPPLIER_SQL="(SELECT result->'selected_product' FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1)";
async function researchDone(db:any,productId:string,exceptId?:string){
 const {rows}=await db.query(`SELECT result,input->'previous'->'supplier'->'selected_product' AS used,${CURRENT_SUPPLIER_SQL} AS current FROM app_sessions WHERE product_id=$1 AND stage='research' AND status='completed' AND id<>COALESCE($2::uuid,'00000000-0000-0000-0000-000000000000')`,[productId,exceptId??null]);
 return rows.some((r:any)=>!researchOutdated(r.used,r.current,r.result));
}
export async function plannedStoreResult(store:any,productId:string,db:Db=baza()){
 if(!store)return store;
 const {rows:assets}=await db.query('SELECT * FROM app_assets WHERE product_id=$1',[productId]);
 let html:string|undefined;
 if(store.snapshot_asset_id)try{html=await readFile((await getAsset(store.snapshot_asset_id,productId,db)).absolutePath,'utf8');}catch{}
 return {...store,assets:storeMediaPlan(store,assets,html),media_plan_version:MEDIA_PLAN_VERSION};
}
export async function sourceAdMediaFormat(ids:string[],productId:string){
 for(const id of [...new Set(ids)])try{
  const asset=await getAsset(id,productId);if(!/^(image|video)\//.test(asset.mime_type))continue;
  const {stdout}=await promisify(execFile)('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-select_streams','v:0','-show_entries','stream=width,height','-of','json',asset.absolutePath],{timeout:20000,maxBuffer:100000});
  const stream=JSON.parse(stdout).streams?.[0];if(!(stream?.width>0&&stream?.height>0))continue;
  // Najbliższy obsługiwany format (np. 3:4 → 4:5); format_fitted mówi, że kopia ma inne proporcje niż plik źródłowy.
  const fit=nearestAdFormat(stream.width,stream.height);
  return {format:fit?.format??null,format_fitted:!!fit&&!fit.exact,media_width:stream.width,media_height:stream.height};
 }catch{}
 return {format:null,media_width:null,media_height:null};
}
const BrandChange=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('direction'),index:z.number().int().min(0).max(2)}),
 z.object({kind:z.literal('logo'),asset_id:z.string().uuid()}),
 z.object({kind:z.literal('remark'),part:z.enum(['nazwa','kolory','logo','calosc']),text:z.string().trim().min(3).max(1500)}),
 // Inna nazwa (z propozycji albo wpisana) i nowe propozycje nazw.
 z.object({kind:z.literal('name'),name:z.string().trim().min(2,'Nazwa ma co najmniej 2 znaki.').max(30,'Nazwa ma najwyżej 30 znaków.')}),
 z.object({kind:z.literal('names')}),
 // Wybór palety z propozycji i nowe propozycje palet. Nowe zestawy z nową nazwą
 // („Inna nazwa” i „Nowe logo i kolory” w jednym panelu) to jedno zlecenie: palety i logo każdego zestawu od razu z tą nazwą.
 z.object({kind:z.literal('palette'),index:z.number().int().min(0).max(2)}),
 z.object({kind:z.literal('palettes'),name:z.string().trim().min(2,'Nazwa ma co najmniej 2 znaki.').max(30,'Nazwa ma najwyżej 30 znaków.').optional()}),
]);
/** Marki sprzed zatwierdzania (bez pola approval) traktujemy jak zatwierdzone, żeby nie zablokować starych produktów. */
export const brandApproved=(brand:any)=>!!brand&&(!brand.approval||brand.approval.status==='approved');
export async function approveBrand(productId:string,sessionId:string){
 const db=await baza().connect();
 try{
  await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(982771,3)');
  const running=await db.query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='brand' AND status IN ('queued','running')",[productId]);if(running.rows[0])throw new Error('Trwa zmiana marki. Zatwierdź po jej zakończeniu.');
  const {rows}=await db.query("SELECT id,status,result FROM app_sessions WHERE product_id=$1 AND stage='brand' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",[productId]);
  const latest=rows[0];if(!latest||latest.id!==sessionId)throw new Error('Zatwierdzić można tylko najnowszą wersję marki. Odśwież widok.');
  if(latest.status!=='completed'||latest.result?.missing_requirements?.length)throw new Error('Najpierw ukończ markę wraz z gotowym logo.');
  if(!latest.result?.approval)throw new Error('Ta wersja marki nie wymaga zatwierdzenia.');
  await db.query("UPDATE app_sessions SET result=jsonb_set(result,'{approval}',jsonb_build_object('status','approved','approved_at',now(),'auto_copy',true)),message='Marka zatwierdzona.',updated_at=now() WHERE id=$1",[sessionId]);
  await db.query('COMMIT');
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 return {id:sessionId,approval:'approved'};
}
// Multimedia wycofane: kreator sklepu sam generuje materiały pod szablon z danych AliExpress.
const MEDIA_RETIRED='Etap „Multimedia” jest wycofany. Kreator sklepu sam przygotuje potrzebne materiały z produktu AliExpress.';
/** Zlecenia „Własnych” niezależne od języka klienta (wiele krajów naraz) — idą raz, na rynek główny: odczyt
 *  screenów do researchu, biblioteka inspiracji niszy, propozycje angle'i i rada do zasady (tematy i uwagi dla operatorki po
 *  polsku, wspólne dla produktu), grupowanie kreacji według angle'a (wszystkie rynki naraz) i wycięcie zdjęcia produktu. */
export const MARKET_FREE_OWN_JOBS=['screens','inspirations','angles','angle_groups','rule_advice','cutout'];
/** Sprawdzenie i zastosowanie zasad na całej galerii (bez wskazanych kreacji): jeden rynek — panel podaje oglądany kraj (market_id). */
const GALLERY_OWN_JOBS=['rules_check','rules_apply'];
const ownParents=(own:any)=>({creatives:[own?.creative_id,...(Array.isArray(own?.creative_ids)?own.creative_ids:[]),own?.seria?.parent_creative_id].filter(Boolean) as string[],
 concepts:(Array.isArray(own?.concept_ids)?own.concept_ids:[]) as string[]});
/** Nowa praca etapu rynkowego rusza osobno dla każdego zaznaczonego kraju (reklamy robione od zera na kraj): kopie reklam
 *  konkurencji i nowe „Własne” (seria, film, „z marki źródłowej”). Wyjątek: „Własne” z obrazem powstają tylko
 *  w rynku głównym produktu — kraje dostają tłumaczenia 1:1 ulubionych (own-translations.ts, translatedOwnWork). Bez rozdziału: praca na istniejących kreacjach (zostaje na ich
 *  rynku), zlecenia niezależne od języka, zasady na galerii, nowa wersja po zgubionej odpowiedzi (rynek tamtej sesji) i zlecenie
 *  z jawnym krajem (market_id — np. zasady na oglądanej galerii, „Zacznij w nowej rozmowie” zatrzymanej pracy jednego kraju). */
export function fansOutToMarkets(stage:StageKey,request:any){
 if(!isMarketStage(stage)||request.recovery_session_id||request.market_id)return false;
 return rootMarketWork(stage,request);
}
/** Praca od zera na etapie rynkowym (reklamy powstają od nowa na każdy kraj): kopie reklam konkurencji i nowe „Własne” bez
 *  rodzica — bez prac na istniejących kreacjach, zleceń niezależnych od języka i zasad na galerii. Ten sam warunek rozdziału na
 *  kraje (fansOutToMarkets) i uzupełniania krajów produktu (product-market-fill.ts), także dla zapisanych opcji sesji. */
export function rootMarketWork(stage:string,options:any){
 if(stage==='creatives')return true;
 const own=options?.own;if(stage!=='own'||!own||MARKET_FREE_OWN_JOBS.includes(own.job)||GALLERY_OWN_JOBS.includes(own.job)||own.job==='translate')return false;
 const parents=ownParents(own);return !parents.creatives.length&&!parents.concepts.length;
}
/** Kraj z rozdziału nowej pracy produktu robionego od razu na kilka krajów: kraj z uzupełnianiem (tłumaczenia ulubionych „Własnych”
 *  i brakujące prace rynku głównego). Kraj, który produkt już ma, zostaje bez zmian. */
const addFilledMarket=(db:{query:(sql:string,args?:any[])=>Promise<any>},productId:string,marketId:string)=>
 db.query('INSERT INTO product_markets(product_id,market_id,auto_fill,fill_added_at) VALUES($1,$2,true,now()) ON CONFLICT(product_id,market_id) DO NOTHING',[productId,marketId]);
/** Tłumaczenie 1:1 (own.job='translate'): jawny kraj sesji i gotowe obrazy „Własnych” jednego innego rynku, które same nie są tłumaczeniem. */
async function assertTranslationSources(productId:string,request:any){
 if(!request.market_id)throw new Error('Tłumaczenie kreacji wymaga kraju (market_id).');
 const ids=[...new Set<string>(request.own.source_ids)];
 const {rows}=await baza().query(`SELECT oc.id,oc.numer,oc.status,oc.asset_id,oc.source_creative_id,${marketSql('oc')} AS market_id,COALESCE(c.medium,'obraz') AS medium,a.mime_type
  FROM own_creatives oc JOIN own_concepts c ON c.id=oc.concept_id LEFT JOIN app_assets a ON a.id=oc.asset_id WHERE oc.product_id=$1 AND oc.id=ANY($2::uuid[])`,[productId,ids]);
 if(rows.length!==ids.length)throw new Error('Nie znaleziono kreacji do tłumaczenia.');
 const markets=new Set(rows.map((r:any)=>String(r.market_id)));
 if(markets.size!==1)throw new Error('Tłumaczone kreacje muszą być z jednego rynku.');
 if(markets.has(request.market_id))throw new Error(`Kreacje są już w języku rynku ${marketName(request.market_id)}.`);
 const bad=rows.find((r:any)=>r.source_creative_id||r.status!=='done'||!r.asset_id||r.medium!=='obraz'||!/^image\//.test(String(r.mime_type??'')));
 if(bad)throw new Error(`Kreacja ${bad.numer} nie jest gotowym obrazem rynku głównego — tłumaczymy tylko takie.`);
}
/** Identyfikator zlecenia rynku przy pracy rozdzielanej na kraje: Polska zachowuje identyfikator żądania (prace zlecone przed
 *  wieloma rynkami i ponowione kliknięcie dają tę samą sesję), inne rynki — stały identyfikator pochodny od żądania i rynku. */
export {marketRequestId};
/** Rynek nowej sesji etapu rynkowego, gdy praca nie jest rozdzielana na kraje: zlecenie na istniejących kreacjach/pomysłach
 *  dziedziczy zapisany snapshot ich sesji (ta sama wersja profilu; wszystkie muszą mieć ten sam rynek), nowa wersja po zgubionej
 *  odpowiedzi — rynek tamtej sesji, zlecenie z jawnym krajem — ten kraj, a reszta bierze rynek główny (z kontrolą rewizji z panelu).
 *  Pozostałe etapy są wspólne (null). */
async function stageMarket(db:any,productId:string,stage:StageKey,request:any):Promise<MarketSnapshot|null>{
 if(!isMarketStage(stage))return null;
 const {creatives,concepts}=ownParents(request.own);
 const inherited=await inheritedMarketFor(db,productId,creatives,concepts);if(inherited)return inherited;
 if(request.recovery_session_id){
  const previous=(await db.query('SELECT * FROM app_sessions WHERE id=$1 AND product_id=$2 AND stage=$3',[request.recovery_session_id,productId,stage])).rows[0];
  if(previous)return {...structuredClone(sessionMarket(previous)),bound_at:new Date().toISOString()};
 }
 if(request.market_id){
  if(!marketProfile(request.market_id))throw new Error(`Nieznany profil rynku: ${request.market_id}.`);
  return snapshotMarket(request.market_id,'explicit');
 }
 return marketForNewWork(db,request.market_revision);
}
// Zlecenia „Własnych”, które rysują produkt: tylko przy nich ma sens wybór koloru.
const COLOR_JOBS=['concepts','film','auto_source'];
/** Praca na istniejących kreacjach (wariacje, poprawki, ponowny render) zostaje w ich kolorze; różne kolory naraz — osobno. */
async function inheritedVariant(db:any,productId:string,own:any):Promise<CreativeVariant|null>{
 const {creatives,concepts}=ownParents(own);
 if(!creatives.length&&!concepts.length)return null;
 const {rows}=await db.query(`SELECT DISTINCT (s.input->'options'->'creative_variant')::text AS v FROM app_sessions s WHERE s.id IN (
  SELECT session_id FROM own_creatives WHERE product_id=$1 AND id=ANY($2::uuid[]) UNION SELECT session_id FROM own_concepts WHERE product_id=$1 AND id=ANY($3::uuid[]))`,[productId,creatives,concepts]);
 if(rows.length>1)throw new Error('Wybrane kreacje mają różne kolory produktu. Zleć je osobno dla każdego koloru.');
 return rows[0]?.v?JSON.parse(rows[0].v):null;
}
/** Reklamy konkurencji widziane przez zlecenie: wynik etapu reklam z zapisanymi materiałami z internetu; kopie i dalsze etapy
 *  (edited) — z materiałami operatorki i bez odrzuconych, samo szukanie reklam — surowy wynik poprzednika. */
async function competitorAds(db:any,productId:string,product:any,ads:any,edited:boolean){
 const savedWeb=await savedInternetSession(db,productId,product);
 const merged=savedWeb?mergeSavedInternet(ads,savedWeb.result):ads;
 return edited?withOperatorEdits(merged??null,product.evidence)||merged:merged;
}
/** Identyfikatory reklam konkurencji, które zlecenie kopii przyjęłoby teraz (copy_ad_ids spoza tej listy createStage odrzuca). */
export async function competitorAdIds(productId:string){
 const ads=(await baza().query("SELECT result FROM app_sessions WHERE product_id=$1 AND stage='ads' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.result;
 const current=await competitorAds(baza(),productId,await getProduct(productId),ads,true);
 return new Set<string>((Array.isArray(current?.ads)?current.ads:[]).map((ad:any)=>String(ad.id)));
}
/** Przyjęcie zlecenia. sessions: praca rozdzielona na kraje — wynik każdego rynku (porażka jednego nie cofa pozostałych). */
export type StageStart={id:string;created:boolean;sessions?:{market_id:string;id?:string;created?:boolean;error?:string}[]};
/** bound: jedna sesja rozdzielonej pracy — rynek i kolor przygotowane raz przez wywołanie nadrzędne (wewnętrzne, nie z panelu). */
export async function createStage(productId:string,stage:StageKey,options:any,bound?:{market:MarketSnapshot;variant:CreativeVariant|null;fill?:boolean}):Promise<StageStart>{
 if(stage==='page')throw new Error('Tworzenie stron jest wyłączone.');
 if(stage==='media')throw new Error(MEDIA_RETIRED);
 const request:any=z.object({request_id:z.string().uuid(),adCount:z.number().int().min(1).max(12).default(3),formats:z.array(z.enum(['9:16','4:5','1:1','16:9'])).min(1).max(4).default(['9:16']),pageMode:z.enum(['preview','storefront']).default('storefront'),hints:z.string().max(2000).default(''),new_version:z.boolean().default(false),recovery_session_id:z.string().uuid().optional(),acknowledge_missing_response:z.boolean().default(false),confirmed_call_ids:z.array(z.string().uuid()).max(24).default([]),
  ads_gethookd:z.boolean().default(true),ads_internet:z.boolean().default(false),ads_instagram_screenshot:z.boolean().default(false),internet_download:z.boolean().optional(),internet_links:z.string().max(3000).default(''),copy_ad_ids:z.array(z.coerce.string().min(1).max(120)).max(10).default([]),then_brand:z.boolean().default(false),research_again:z.boolean().default(false),fresh_conversation:z.boolean().default(false),supplier_url:z.string().trim().max(1000).optional(),from_session:z.string().uuid().optional(),change:BrandChange.optional(),own:OwnJob.optional(),market_revision:z.number().int().min(0).optional(),market_id:z.string().min(5).max(10).optional(),market_group:z.string().uuid().optional(),copy_counterparts:z.literal(COPY_COUNTERPARTS).optional(),variant:z.object({sku_ids:z.array(z.string().regex(/^\d{1,30}$/)).min(1).max(4)}).optional()}).parse(options);
 if(stage==='ads'){if(!request.ads_gethookd&&!request.ads_internet)throw new Error('Wybierz przynajmniej jedno źródło reklam.');request.internet_links=socialLinks(request.internet_links);}
 if(request.internet_download&&(stage!=='ads'||!request.ads_internet||request.ads_gethookd||request.ads_instagram_screenshot||!request.internet_links.length))throw new Error('Pobieranie plików wymaga wskazanych linków i wyłącznie źródła internetowego.');
 if(request.ads_instagram_screenshot&&(stage!=='ads'||!request.ads_internet))throw new Error('Szukanie konta ze screena wymaga źródła internetowego w reklamach konkurencji.');
 if(stage==='own'&&!request.own)throw new Error('Wybierz, co zrobić w trybie „Stwórz własne kreacje”.');
 if((await getProduct(productId)).deleted_at)throw new Error('Ten produkt jest usunięty. Przywróć go, żeby dalej nad nim pracować.');
 // Kolor kreacji: kolor z listy kolorów produktu albo mix 2–4 kolorów (tylko obrazy). Zdjęcia
 // kolorów i plansza mixu powstają przed transakcją (pobranie z AliExpress, ffmpeg); kolor główny = dotychczasowa praca.
 let variant:CreativeVariant|null=bound?bound.variant:null;
 if(request.variant&&!bound){
  if(!(stage==='creatives'||stage==='own'&&COLOR_JOBS.includes(request.own?.job)))throw new Error('Kolor produktu wybiera się przy generowaniu kreacji.');
  const supplier=await latestSupplier(productId);if(!supplier)throw new Error(SUPPLIER_FIRST);
  variant=await creativeVariantFor(productId,supplier,request.variant.sku_ids,{video:stage==='own'&&['film','film_fix'].includes(request.own.job)});
 }
 // Wiele krajów naraz: osobna sesja na każdy zaznaczony rynek, każda we własnej transakcji.
 if(!bound&&fansOutToMarkets(stage,request)){
  const selected=await marketsForNewWork(baza(),request.market_revision);
  // „Własne” z obrazem i kopie reklam konkurencji (kraj
  // dostaje tylko kopie gotowych i polubionych reklam rynku głównego): jeden kraj — rynek główny produktu, gdy jest wśród zaznaczonych,
  // inaczej pierwszy zaznaczony (jak dotąd); pozostałe zaznaczone kraje są krajami z uzupełnianiem i dostają odpowiedniki ulubionych
  // (tłumaczenia „Własnych”, kopie tej samej reklamy — copy-counterparts.ts).
  let markets=selected;
  if(stage==='creatives'||stage==='own'&&translatedOwnWork(request.own)){const main=await productMainMarket(productId);markets=[selected.find(m=>m.id===main)??selected[0]];}
  return startForMarkets(productId,stage,options,request.request_id,markets,variant,selected.filter(m=>!markets.includes(m)));
 }
 if(stage==='own'&&request.own?.job==='translate')await assertTranslationSources(productId,request);
 const db=await baza().connect();
 try{
  await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(982771,3)');
  const prior=await db.query('SELECT id FROM app_sessions WHERE request_id=$1',[request.request_id]);if(prior.rows[0]){await db.query('COMMIT');return {id:prior.rows[0].id,created:false};}
  // Rynek klienta: praca na istniejącej kreacji dziedziczy jej rynek; nowa praca bierze rynek przypięty
  // przez rozdział na kraje albo rynek główny.
  const market=bound?bound.market:await stageMarket(db,productId,stage,request);
  // Jedna aktywna sesja etapu na produkt, a etapu rynkowego — na produkt i rynek (PL i DE pracują równolegle).
  const marketId=market?.id??null;
  const running=await db.query(`SELECT id FROM app_sessions WHERE product_id=$1 AND stage=$2 AND status IN ('queued','running') AND ($3::text IS NULL OR ${marketSql()}=$3)`,[productId,stage,marketId]);
  if(running.rows[0])throw new Error(marketId?`Ten etap produktu już trwa (rynek: ${marketName(marketId)}).`:'Ten etap produktu już trwa.');
  // „Zrób research od nowa” — świadoma decyzja operatorki, wyjątek od „research raz na produkt”.
  if(stage==='research'&&!request.research_again&&await researchDone(db,productId))throw new Error(RESEARCH_DONE);
  if(request.acknowledge_missing_response){
   const previous=await db.query('SELECT * FROM app_sessions WHERE id=$1 AND product_id=$2 AND stage=$3 FOR UPDATE',[request.recovery_session_id??null,productId,stage]);
   if(!request.new_version||!previous.rows[0])throw new Error('Wybierz zapisaną sesję, dla której tworzysz nową wersję.');
   const calls=await db.query("SELECT * FROM app_calls WHERE session_id=$1 AND paid=true AND status IN ('reserved','uncertain') FOR UPDATE",[previous.rows[0].id]);
   const ids=assertMissingResponseAcknowledgement(previous.rows[0],calls.rows,request.confirmed_call_ids,true);
   await acknowledgeMissingResponses(db,previous.rows[0].id,ids,'new_version');
  }
  const unresolved=await db.query(`SELECT c.id FROM app_calls c JOIN app_sessions s ON s.id=c.session_id WHERE s.product_id=$1 AND s.stage=$2 AND ($3::text IS NULL OR ${marketSql('s')}=$3) AND c.paid=true AND (c.status IN ('reserved','uncertain') OR (c.tool='generate_video' AND c.result->>'pending'='true')) LIMIT 1`,[productId,stage,marketId]);
  if(unresolved.rows.length)throw new Error(`Poprzednia praca na tym etapie${marketId?` (rynek: ${marketName(marketId)})`:''} ma nierozliczoną operację — została przerwana w trakcie. Kliknij „Wznów” u góry zakładki, żeby ją dokończyć; potem uruchomisz kolejną.`);
  const product=await getProduct(productId,db);
  // Wyniki etapów rynkowych (kopie, Własne) tylko z tego samego rynku: reklamy DE nie dostają polskich poprzedników.
  const {rows:previous}=await db.query(`SELECT DISTINCT ON(stage) stage,result,id FROM app_sessions WHERE product_id=$1 AND result IS NOT NULL AND stage<>'${SUPPLIER_ARCHIVE_STAGE}' AND (stage NOT IN ('creatives','own') OR ${marketSql()}=$2) ORDER BY stage,created_at DESC`,[productId,market?.id??LEGACY_MARKET_ID]);
  const priorResults=Object.fromEntries(previous.map(s=>[s.stage,s.result]));
  const ads=await competitorAds(db,productId,product,priorResults.ads,stage!=='ads');if(ads!==undefined)priorResults.ads=ads;
  if(priorResults.store)priorResults.store=await plannedStoreResult(priorResults.store,productId,db);
  // Najpierw produkt z AliExpress: wszystko „nasze” powstaje wokół SKU, który dostanie klient.
  // Bez zmiany częściowej marki — wybór zapisanego wariantu logo nie dotyka produktu.
  // Tłumaczenie gotowej kreacji nie zależy od bieżącego doboru produktu ani researchu — obraz i produkt już są na kreacji.
  const translation=stage==='own'&&request.own?.job==='translate';
  if(OUR_STAGES.includes(stage)&&!(stage==='brand'&&request.change)&&!translation){
   const supplier=(await db.query("SELECT status FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
   if(supplier?.status!=='completed'||priorResults.supplier?.selected_product?.ready!==true)throw new Error(SUPPLIER_FIRST);
  }
  if(stage==='own'&&!request.variant)variant=await inheritedVariant(db,productId,request.own);
  const offer=priorResults.supplier?.selected_product;
  if(variant&&(String(offer?.product_id)!==variant.offer_product_id||String(offer?.sku_id)!==variant.main_sku_id)){
   if(request.variant)throw new Error('Produkt AliExpress zmienił się w trakcie. Wybierz kolor ponownie.');
   variant=null;
  }
  if(variant)request.creative_variant=variant;
  const prerequisites:Partial<Record<StageKey,StageKey[]>>={brand:['research'],creatives:['ads','store','brand'],own:['research','brand'],page:['store','supplier','brand']};
  const missing=(prerequisites[stage]??[]).filter(key=>!priorResults[key]);if(missing.length)throw new Error(`Najpierw przygotuj etap: ${missing.map(key=>STAGE_LABELS[key]).join(', ')}.`);
  if(['creatives','own','page'].includes(stage)&&!brandApproved(priorResults.brand))throw new Error('Najpierw zatwierdź markę w zakładce „Marka”.');
  if(translation)request.own_translate_policy=OWN_TRANSLATE_POLICY;
  else if(stage==='own'){
   const research=(await db.query("SELECT status,result,input->'previous'->'supplier'->'selected_product' AS used FROM app_sessions WHERE product_id=$1 AND stage='research' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
   if(research?.status!=='completed')throw new Error('Najpierw ukończ aktualny research produktu z AliExpress.');
   const outdated=researchOutdated(research.used,priorResults.supplier?.selected_product,research.result);
   if(outdated)throw new Error(`${outdated} Zrób research od nowa przed generowaniem reklam.`);
   if(request.own.job==='concepts'&&request.own.angle_id)await assertCurrentAngle(db,productId,request.own.angle_id);
   request.supplier_materials_policy=SUPPLIER_MATERIALS_POLICY;request.own_flow='brief_v2';request.own_facts_policy='sku_photo_v2';request.own_review_policy='sku_context_v1';
   // Zlecenie „Własnych” jako jedna sesja agenta; poza sesją zostaje tylko odczyt screenów (szybkie pytania).
   // Własny film UGC: autor Opus pisze scenariusz, produkcję robi sesja środowiska z Higgsfield i ElevenLabs.
   if(request.own.job==='film'||request.own.job==='film_fix'){
    if(!srodowiskoPodpiete())throw new Error('Filmy wymagają podpiętego środowiska wykonawczego.');
    request.own_film_policy=OWN_FILM_POLICY;
    request.own_film_voice_policy=FILM_VOICE_POLICY;
    request.own_film_voice_cast_policy=FILM_VOICE_CAST_POLICY;
   }
   else if(fastOwnJob(request.own)){request.own_fast_policy=OWN_FAST_POLICY;request.own_visual_policy=request.own.job==='concepts'&&(request.own.source==='format'||request.own.portfolio?.mode==='selected'&&request.own.format_ids?.length)?OWN_CATALOG_POLICY:request.own.job==='concepts'&&['research','idea'].includes(request.own.source)?OPUS_AUTHOR_POLICY:SESSION_STUDIO_POLICY;request.own_writing_policy=OWN_ARGUMENT_POLICY;request.own_offer_policy=OWN_OFFER_POLICY;request.own_bold_copy_policy=OWN_BOLD_COPY_POLICY;request.own_story_policy=OWN_STORY_POLICY;request.own_copy_finish_policy=OWN_COPY_FINISH_POLICY;if(request.own.job==='angles')request.own_angle_policy=OWN_ARGUMENT_POLICY;if(request.own.job==='correct')request.own_base_image_policy='correction-v1';}
   else if(srodowiskoPodpiete()&&ownSessionJob(request.own)){request.agent_flow=OWN_SESSION_FLOW;request.own_portfolio_policy='portfolio-v1';request.own_execution_policy='physical-native-v2';request.own_marketing_policy=CUSTOMER_COPY_POLICY;}
   if(request.own_visual_policy===OPUS_AUTHOR_POLICY){request.own_scene_recovery_policy=OPUS_SCENE_RECOVERY_POLICY;request.own_review_policy=OPUS_REVIEW_POLICY;}
  }
  if(stage==='research'){request.research_flow='single_v2';request.research_subject=RESEARCH_PRODUCT_POLICY;request.supplier_materials_policy=SUPPLIER_MATERIALS_POLICY;request.research_persuasion_policy=RESEARCH_PERSUASION_POLICY;}
  // Dostawca, reklamy marki i marka jako jedna sesja agenta z narzędziami aplikacji.
  if(['supplier','ads','brand'].includes(stage)&&srodowiskoPodpiete())request.agent_flow='session_v1';
  // Własny produkt (także ze screena i z Instagrama): marka konkurencji i jej materiały w jednej sesji agenta, bez wyboru źródeł.
  // „Pobierz pliki” z zapisanych linków to samo szukanie w internecie z linkami, bez ponownego ustalania marki.
  if(stage==='ads'&&request.agent_flow==='session_v1'&&product.evidence?.manual&&!(request.ads_gethookd===false&&request.internet_links.length)){request.ads_flow=COMPETITOR_FLOW;request.agent_plugin='competitor';}
  // „Wklej link do AliExpress”: AI sprawdza tylko wskazaną ofertę.
  if(request.supplier_url){
   if(stage!=='supplier')throw new Error('Link do AliExpress podaje się w zakładce AliExpress.');
   const offer=operatorOffer(request.supplier_url);if(!offer)throw new Error('To nie wygląda na link do produktu AliExpress (…aliexpress.com/item/…).');
   request.operator_offer=offer;request.hints=[operatorOfferHint(offer),request.hints].filter(Boolean).join('\n');delete request.supplier_url;
  }
  // „Szukaj dostawcy od nowa” przy gotowej ofercie (niski stan potwierdzony
  // ponownie nie jest powodem do szukania od nowa): agent dostaje obecną ofertę i powód, zamiast samego poprzedniego wyboru, który dotąd zwykle potwierdzał.
  if(stage==='supplier'&&!request.operator_offer){
   const current=await selectedOffer(productId,db);
   if(current?.product_id)request.search_again={product_id:String(current.product_id),sku_id:current.sku_id==null?null:String(current.sku_id),url:current.url??null,
    variant:current.variant?.label?String(current.variant.label).slice(0,120):null,reason:searchAgainReason(current)};
  }
  if(stage==='brand'){
   request.brand_flow='research_v2';
   // Różnorodność palet: AI widzi kolory innych naszych marek.
   request.used_palettes=(await db.query(`SELECT DISTINCT ON(product_id) (result->'palette'->>'primary')||'/'||(result->'palette'->>'accent') AS c FROM app_sessions
    WHERE stage='brand' AND product_id<>$1 AND result->'palette' ? 'primary' ORDER BY product_id,created_at DESC LIMIT 40`,[productId])).rows.map((r:any)=>r.c).filter(Boolean);
   if(request.change){
    if(!request.from_session)throw new Error('Wybierz wersję marki, którą zmieniasz.');
    const base=(await db.query("SELECT result FROM app_sessions WHERE id=$1 AND product_id=$2 AND stage='brand' AND result IS NOT NULL",[request.from_session,productId])).rows[0]?.result;
    if(base?.brand_flow!=='research_v2'||(!Array.isArray(base.directions)&&base.brand_scope!=='visual_v1'))throw new Error('Tej wersji marki nie da się zmienić częściowo. Wygeneruj markę od nowa.');
    if(request.change.kind==='direction'&&(!base.directions?.[request.change.index]||request.change.index===base.chosen_direction))throw new Error('Wybierz inny kierunek tej wersji marki.');
    if((request.change.kind==='name'||request.change.kind==='palettes'&&request.change.name)&&String(base.name??'').trim().toLocaleLowerCase('pl-PL')===request.change.name!.toLocaleLowerCase('pl-PL'))throw new Error('To jest obecna nazwa marki. Wybierz albo wpisz inną.');
    if(request.change.kind==='logo'&&(request.change.asset_id===base.logo_mark_asset_id||!(base.logo_candidates??[]).some((c:any)=>c.asset_id===request.change.asset_id)))throw new Error('Wybierz inną propozycję znaku tej wersji marki.');
    if(request.change.kind==='palette'&&!(base.palette_options??[])[request.change.index])throw new Error('Tej palety nie ma w propozycjach tej wersji marki.');
    // Zestawy: wybór zestawu to wybór jego logo i palety, bez rysowania.
    if(request.change.kind==='palette'&&Array.isArray(base.sets)&&(!base.sets[request.change.index]||request.change.index===(base.chosen_set??0)))throw new Error('To jest obecny zestaw. Wybierz inny zestaw tej wersji marki.');
    request.new_version=true;
   }else if(request.from_session)throw new Error('Zmiana marki wymaga wskazania, co zmienić.');
  }
  // Etap 1 kreacji: kopiowanie reklam konkurencji. Nowe sesje: seria obrazów jako jedna sesja agenta.
  if(stage==='creatives'){request.creative_flow='copy_v1';if(srodowiskoPodpiete())request.agent_flow='session_v1';}
  if(stage==='creatives'){const count=Array.isArray(priorResults.ads?.ads)?priorResults.ads.ads.length:0;if(!count)throw new Error('Najpierw pobierz reklamy konkurencji.');if(request.copy_ad_ids.length){const selected=new Set(request.copy_ad_ids);if([...selected].some(id=>!priorResults.ads.ads.some((ad:any)=>String(ad.id)===id)))throw new Error('Wybrana reklama nie należy do pobranych reklam konkurencji.');request.adCount=selected.size;}else request.adCount=count;}
  const input={source_mode:'download_v1',product,previous:priorResults,previous_sessions:Object.fromEntries(previous.map(s=>[s.stage,s.id])),options:request,commerce:{configured:false,payments:[],seller:null,delivery:null},capabilities:mediaCapabilities(),...(market?{market}:{})};
  // Research to pogłębione badanie; marka to jedno pytanie o paletę i trzy równoległe logo.
  // Zlecenia „own” mają limit dopasowany do wielkości (najwyżej 80 USD rezerw), OWN_BUDGET_USD nadpisuje go jawnie.
  const budget=stage==='own'?Math.max(1,Number(process.env.OWN_BUDGET_USD)||ownBudgetUsd(request.own,request.agent_flow)):Math.max(1,Math.min(50,Number(stage==='research'?process.env.RESEARCH_BUDGET_USD:stage==='brand'?process.env.BRAND_BUDGET_USD:stage==='creatives'?process.env.COPY_BUDGET_USD:process.env.STAGE_BUDGET_USD)||(stage==='research'?25:stage==='brand'?15:stage==='creatives'?40:12)));
  // Kroki to tylko bezpiecznik przed pętlą, nie limit pracy — z zapasem na każdy etap.
  const maxSteps=500;
  const {rows}=await db.query('INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,budget_usd,max_steps,deadline_at,message,market_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+$9::interval,$10,$11) RETURNING id',[request.request_id,productId,stage,stagePrompt(stage),PROMPT_VERSION,input,budget,maxSteps,stageDeadline(stage,request),stage==='brand'?'Oczekiwanie na rozpoczęcie generowania marki':'Oczekiwanie na rozpoczęcie pracy',marketId]);
  // Kraj produktu (flagi na liście): dopisany razem z przyjętą pracą rynku.
  if(marketId)await (bound?.fill?addFilledMarket:addProductMarket)(db,productId,marketId);
  await db.query('COMMIT');return {id:rows[0].id,created:true};
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
/** Praca rozdzielona na kraje: sesja na każdy rynek (główny pierwszy) ze stałym identyfikatorem rynku, więc ponowione kliknięcie
 *  oddaje te same sesje. Porażka jednego rynku (np. jego etap już trwa) nie cofa pozostałych; gdy żaden nie ruszył — błąd
 *  rynku głównego. id/created to sesja rynku głównego (albo pierwszego, który ruszył). */
async function startForMarkets(productId:string,stage:StageKey,options:any,requestId:string,markets:MarketSnapshot[],variant:CreativeVariant|null,filled:MarketSnapshot[]=[]):Promise<StageStart>{
 const sessions:NonNullable<StageStart['sessions']>=[];let first:unknown=null;
 // Kraje produktu robionego od razu na kilka krajów są krajami z uzupełnianiem: dostają tłumaczenia ulubionych
 // „Własnych” i brakujące prace rynku głównego. Rynek główny produktu i kraje, które produkt już ma, bez zmian.
 const mainMarket=markets.length>1?await productMainMarket(productId):null;
 for(const market of markets){
  // market_group: wspólny klucz pracy wszystkich krajów (uzupełnianie krajów produktu rozpoznaje po nim, że kraj już ją ma).
  try{const r=await createStage(productId,stage,{...options,request_id:marketRequestId(requestId,market.id),market_group:requestId},{market,variant,fill:!!mainMarket&&market.id!==mainMarket});sessions.push({market_id:market.id,id:r.id,created:r.created});}
  catch(error){first??=error;sessions.push({market_id:market.id,error:error instanceof Error?error.message:String(error)});}
 }
 const main=sessions.find(s=>s.id);if(!main)throw first;
 // Pozostałe zaznaczone kraje pracy tylko w rynku głównym: kraje z uzupełnianiem (odpowiedniki ulubionych); kraj, który produkt już ma, bez zmian.
 for(const market of filled)await addFilledMarket(baza(),productId,market.id);
 return {id:main.id!,created:!!main.created,sessions};
}
/**
 * Po zatwierdzeniu marki (approval.auto_copy) zlecamy brakujące pobrania reklam i sklepu konkurencji — materiał do wyboru kopii.
 * Samych kopii już nie: robi je
 * „Skopiuj wybrane” w zakładce Nasze reklamy (createStage z copy_ad_ids). Identyfikatory żądań wynikają z sesji marki, więc
 * powtórzenie niczego nie dubluje, a nieudane pobranie nie jest ponawiane po cichu.
 */
export const noCompetitorFound=(queries:string[])=>`Brakuje marki konkurencji: w GetHookd nie ma reklam podobnego produktu (szukano: ${queries.map(q=>`„${q}”`).join(', ')}). Wpisz w zakładce „Reklamy konkurencji” nazwę marki, adres jej sklepu albo inną angielską nazwę produktu.`;
/** Dwie krótkie angielskie frazy rodzaju produktu do szukania reklam konkurencji (tytuły AliExpress są za długie i zaśmiecone). */
async function competitorQueries(s:any,title:string,name:string):Promise<string[]>{
 // Wyróżnik produktu (np. wypełnienie: „buckwheat pillow” zamiast „cervical support pillow”) musi zostać w pierwszej frazie.
 const prompt=`Produkt: „${name}”. Tytuł oferty AliExpress: „${title}”.\nPodaj 3 krótkie angielskie frazy, którymi sklep reklamujący ten produkt na Facebooku nazwałby go w reklamie. 1) Najkrótsza potoczna nazwa z WYRÓŻNIKIEM produktu, jeśli go określa (np. materiał lub wypełnienie: „buckwheat pillow”, „silicone pet hair remover”), 2–3 słowa. 2) Inna potoczna nazwa tego samego produktu, 2–3 słowa. 3) Ogólna kategoria, 1–2 słowa (np. „shower filter”). Bez liczb, rozmiarów, kolorów i przymiotników sprzedażowych. Zwróć JSON {"queries":["…","…","…"]}.`;
 const parse=(r:any)=>[...new Set(z.object({queries:z.array(z.string().trim().min(2).max(60)).min(1).max(4)}).parse(r?.dane??JSON.parse(r?.odpowiedz??'null')).queries.map(q=>q.toLowerCase()))].slice(0,3);
 const call=await reserve(s,'agent_step',{prompt,model:AGENT_MODEL,effort:AGENT_EFFORT},'competitor-query-v2');
 if(call.cached){if(call.status==='complete')return parse(call.result);throw new Error('Nieznany wynik wcześniejszego wywołania modelu; zatrzymano ponowienie.');}
 try{const result=await pytanie({prompt,schema:{type:'object',additionalProperties:false,required:['queries'],properties:{queries:{type:'array',items:{type:'string'},minItems:1,maxItems:4}}},model:AGENT_MODEL,effort:AGENT_EFFORT,czekajSek:300,czekajNaSlot:false,label:`AI ads ${s.product_id.slice(0,8)} fraza konkurencji`});
  await complete(call,result,true);return parse(result);}
 catch(error){const known=error instanceof BladFloty&&[400,401,403,409,422,424,429].includes(error.kod)||error instanceof ZodError||error instanceof SyntaxError;await failCall(call,error,known);throw error;}
}
/** Własny produkt bez wskazanej konkurencji — ekran prosi o nazwę marki albo link. */
export const NO_COMPETITOR='Brakuje marki konkurencji: wpisz w zakładce „Reklamy konkurencji” nazwę marki albo link do jej sklepu lub reklamy w GetHookd.';
export async function prepareCopySources(productId:string){
 const {rows}=await baza().query("SELECT DISTINCT ON(stage) stage,id,status,result FROM app_sessions WHERE product_id=$1 ORDER BY stage,created_at DESC",[productId]);
 const latest:Record<string,any>=Object.fromEntries(rows.map(row=>[row.stage,row]));
 const brand=latest.brand;
 if(!brand?.result?.approval||brand.result.approval.status!=='approved'||brand.result.approval.auto_copy!==true)return null;
 const started:string[]=[];
 // Własny produkt bez marki konkurencji: nie uruchamiamy pobierania reklam, które musiałoby się wywrócić.
 // Bez tytułu oferty AliExpress panel nie ma czym szukać konkurencji sam (zob. brandAdsCollection).
 const evidence=(await getProduct(productId)).evidence??{};
 // Agent konkurencji (środowisko wykonawcze) sam szuka marki; bez niego własny produkt bez żadnej wskazówki nie ma czego szukać.
 const noCompetitor=!srodowiskoPodpiete()&&evidence.manual&&!evidence.brand?.id&&!evidence.brand?.query&&!evidence.brand?.ad_id&&!evidence.instagram_source?.handle&&!latest.supplier?.result?.selected_product?.details?.title;
 for(const stage of ['ads','store'] as const){
  if(stage==='ads'&&noCompetitor)continue;
  const row=latest[stage];if(row?.result)continue;if(row&&['queued','running'].includes(row.status))continue;
  // Produkt z Instagrama: konto marki jest znane, więc reklamy konkurencji szukają też w internecie (od tego konta i rolek).
  // Reklamy konkurencji kompleksowo: GetHookd i internet; własny produkt i tak idzie jedną sesją agenta.
  const r=await createStage(productId,stage,{request_id:derivedRequestId(brand.id,stage),...(stage==='ads'?{ads_internet:true}:{})});if(r.created)started.push(stage);
 }
 return {started};
}
/** „Usuń ten błąd”: nieudane zlecenie bez nierozliczonych
 *  płatnych operacji i bez zaplanowanego ponowienia znika z widoku etapu — panel pokazuje znów ostatnią udaną pracę. Zapis zostaje. */
export const DISMISSED_MESSAGE='Odrzucone przez operatorkę — nieudane zlecenie, wcześniejsza praca zostaje.';
export async function dismissSession(id:string){
 const r=await baza().query(`UPDATE app_sessions s SET status='cancelled',message=$2,finished_at=COALESCE(finished_at,now()),updated_at=now() WHERE s.id=$1 AND s.status IN ('failed','interrupted','partial')
  AND s.provider_retry_at IS NULL AND s.next_auto_retry_at IS NULL AND NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain'))`,[id,DISMISSED_MESSAGE]);
 if(!r.rowCount)throw new KnownToolError('Tego zlecenia nie można usunąć: trwa, czeka na ponowienie albo ma nierozliczoną płatną operację.');
 return {id,status:'cancelled'};
}
export async function cancelSession(id:string){await baza().query("UPDATE app_sessions SET status='cancelled',provider_retry_at=NULL,next_auto_retry_at=NULL,message='Zatrzymano. Trwająca operacja zostanie rozliczona, nie będzie kolejnych.',finished_at=now(),updated_at=now() WHERE id=$1 AND (status IN ('queued','running') OR (provider_retry_at IS NOT NULL OR next_auto_retry_at IS NOT NULL) AND status IN ('partial','failed','interrupted'))",[id]);return {id,status:(await getSession(id)).status};}
const isModelTimeout=(call:any)=>call.paid===true&&call.tool==='agent_step'&&call.status==='uncertain'&&typeof call.error==='string'&&/(?:\btimeout\b|\btimed?\s*out\b|przekroczono czas|nie odpowiedziała w \d+\s*s)/i.test(call.error);
export function modelTimeoutContinuationInfo(session:any,calls:any[]){
 const unresolved=calls.filter(c=>c.paid&&['reserved','uncertain'].includes(c.status));
 const eligible=['interrupted','failed'].includes(session.status)&&Number(session.reserved_usd)<Number(session.budget_usd)&&session.step<session.max_steps&&unresolved.length>0&&unresolved.every(isModelTimeout);
 return {can_continue_after_model_timeout:eligible,model_timeout_warning:eligible?'Poprzednia odpowiedź modelu nie dotarła. Kontynuacja zachowa nieznany koszt i dotychczasowe rezerwy oraz zleci nową odpowiedź na zapisanych danych.':null};
}
async function acknowledgeMissingResponses(db:any,id:string,ids:string[],action:string){
 await db.query(`UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now(),'continuation_action',$2::text,'reason','explicit continuation after missing response') WHERE id=ANY($1::uuid[])`,[ids,action]);
 await db.query('UPDATE app_sessions SET unknown_cost=true WHERE id=$1',[id]);
}
/** auto — wznowienie z polityki auto-recovery.ts (numer próby i powód do komunikatu); bez niego to decyzja operatorki. */
export async function resumeSession(id:string,options:{acknowledge_model_timeout?:boolean;acknowledge_missing_response?:boolean;confirmed_call_ids?:string[];extend_budget?:boolean;copy_correction?:{job_id:string;request_id:string;notes:string};automatic_copy_credits?:boolean;auto?:{proba:number;powod:string;czesciowe:boolean};
 /** „Wznów” operatorki z panelu: nowa pula automatycznych prób, gdy po naprawie przyczyny znów coś chwilowo padnie. */ operator?:boolean}={}){
 const db=await baza().connect();try{
  await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(982771,3)');const {rows}=await db.query('SELECT * FROM app_sessions WHERE id=$1 FOR UPDATE',[id]);const s=rows[0];if(!s)throw new Error('Nie znaleziono sesji.');
  let copyCorrection:any=null;
  if(options.copy_correction){
   const request=options.copy_correction;
   if(options.auto||options.automatic_copy_credits||s.stage!=='creatives'||!request.notes.trim()||request.notes.length>6000)throw new Error('Poprawka filmu wymaga jawnego zlecenia operatora i konkretnych uwag.');
   copyCorrection=(await db.query('SELECT * FROM ad_copy_jobs WHERE id=$1 AND session_id=$2 FOR UPDATE',[request.job_id,id])).rows[0];
   if(!copyCorrection)throw new Error('Poprawka dotyczy innej sesji lub nieistniejącego filmu.');
   if(copyCorrection.context.operator_correction?.request_id===request.request_id){
    if(copyCorrection.context.operator_correction.notes!==request.notes)throw new Error('Identyfikator poprawki dotyczy innych uwag.');
    await db.query('COMMIT');return {id,status:s.status};
   }
   if(copyCorrection.manifest||['produced','reviewed'].includes(copyCorrection.status))throw new Error('Zatwierdzony film wymaga osobnej rewizji.');
   if(copyCorrection.context.reference_policy!=='selected-sku-shots-v2')throw new Error('Ta poprawka wymaga ocenionych referencji wybranego SKU.');
   if(['running','queued'].includes(s.status))throw new Error('Film nadal pracuje. Nie uruchomiono drugiej poprawki.');
  }
  if(options.automatic_copy_credits){
   const eligible=(s.stage==='creatives'||s.stage==='own'&&!!s.input?.options?.own_film_policy)&&['failed','interrupted','partial'].includes(s.status)&&s.provider_retry_at&&new Date(s.provider_retry_at).getTime()<=Date.now();
   const current=eligible&&(await db.query(`SELECT 1 FROM ai_product_search_results p WHERE p.id=$1 AND p.deleted_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=$1 AND n.stage=$2 AND ${marketSql('n')}=$4 AND n.created_at>(SELECT created_at FROM app_sessions WHERE id=$3))`,[s.product_id,s.stage,s.id,sessionMarketId(s)])).rowCount;
   if(!current){await db.query('COMMIT');return {id,status:s.status};}
  }
  if(s.stage==='page')throw new Error('Tworzenie stron jest wyłączone.');
  if(s.stage===SUPPLIER_ARCHIVE_STAGE)throw new Error(SUPERSEDED_MESSAGE);
  if(s.stage==='media')throw new Error(MEDIA_RETIRED);
  if(['running','queued'].includes(s.status)){await db.query('COMMIT');return {id,status:s.status};}
  if(s.status==='completed')throw new Error('Sesja jest już ukończona. Możesz wygenerować nową wersję.');
  if(s.stage==='research'&&!s.input?.options?.research_again&&await researchDone(db,s.product_id,s.id))throw new Error(RESEARCH_DONE);
  // Etap rynkowy: inna wersja blokuje tylko w tym samym rynku (wznowienie DE, gdy pracuje PL, jest dozwolone).
  const other=await db.query(`SELECT id FROM app_sessions WHERE product_id=$1 AND stage=$2 AND id<>$3 AND status IN ('queued','running') AND ($4::text IS NULL OR ${marketSql()}=$4)`,[s.product_id,s.stage,id,isMarketStage(s.stage)?sessionMarketId(s):null]);if(other.rows.length)throw new Error('Inna wersja tego etapu już trwa.');
  const unresolvedPaid=await db.query("SELECT * FROM app_calls WHERE session_id=$1 AND paid=true AND status IN ('reserved','uncertain') FOR UPDATE",[id]);
  if(options.acknowledge_missing_response===true){
   const ids=assertMissingResponseAcknowledgement(s,unresolvedPaid.rows,options.confirmed_call_ids);
   await acknowledgeMissingResponses(db,id,ids,'resume');
  }else if(options.acknowledge_model_timeout===true){
   if(!modelTimeoutContinuationInfo(s,unresolvedPaid.rows).can_continue_after_model_timeout)throw new Error('Kontynuacja po czasie oczekiwania dotyczy wyłącznie utraconej odpowiedzi modelu. Inne nierozliczone operacje, bieżące wywołania lub limity nadal blokują wznowienie.');
   await db.query(`UPDATE app_calls SET status='abandoned',cost_usd=NULL,provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('model_response_missing_acknowledged_at',now(),'reason','explicit continuation after model timeout') WHERE id=ANY($1::uuid[])`,[unresolvedPaid.rows.map(c=>c.id)]);
   await db.query('UPDATE app_sessions SET unknown_cost=true WHERE id=$1',[id]);
  }else if(unresolvedPaid.rows.some(c=>!recoverablePaidCall(c)))throw new Error('Trwa wywołanie lub jego wynik jest nieznany. Najpierw trzeba je rozliczyć; nie ponowimy płatnej operacji.');
  // Zakończone porażką tury środowiska (znany wynik) wznowienie wykonuje od nowa, pod nowym odciskiem.
  await db.query(`UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now(),'continuation_action','resume') WHERE session_id=$1 AND paid=true AND tool IN ('research_step','research_deep','brand_step','copy_video_step','copy_video_review','internet_ads_step','brand_visual_brief','brand_logo_choice','copy_analysis','own_step','stage_agent') AND status='failed'`,[id]);
  // Marka po researchu: znane porażki generowania i oceny (np. odrzucone żądanie) jawne wznowienie wykonuje ponownie.
  if((s.stage==='brand'&&s.input?.options?.brand_flow==='research_v2')||(s.stage==='creatives'&&s.input?.options?.creative_flow==='copy_v1')||s.stage==='own')await db.query(`UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now(),'continuation_action','resume') WHERE session_id=$1 AND paid=true AND tool IN ('generate_image','inspect_media') AND status='failed'
    AND NOT ($2::boolean AND tool='generate_image' AND COALESCE(error,'') LIKE $3)`,[id,s.input?.options?.own_scene_recovery_policy===OPUS_SCENE_RECOVERY_POLICY,TRESC_ODRZUCONA+'%']);
  await db.query(`UPDATE app_calls SET status='abandoned',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('response_missing_acknowledged_at',now(),'continuation_action','resume') WHERE session_id=$1 AND paid=true AND tool IN ('agent_step','inspect_media') AND status='failed' AND error ~* 'HTTP (429|5[0-9][0-9])|timeout|overload|przeciąż|nie przyjmuje zleceń|gateway is restarting'`,[id]);
  await db.query("UPDATE app_calls SET status='retryable',error=COALESCE(error,'Przerwane bezpłatne pobranie; można wznowić.') WHERE session_id=$1 AND paid=false AND status IN ('reserved','uncertain','failed')",[id]);
  if(s.stage==='store')await db.query(`UPDATE app_calls SET status='retryable',provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('store_archive',jsonb_build_object('requested_url',arguments->>'url','page',result))
   WHERE session_id=$1 AND tool='archive_store' AND paid=false AND status='complete' AND jsonb_array_length(COALESCE(result->'missing_assets','[]'::jsonb))>0`,[id]);
  if(s.stage==='store')await db.query("UPDATE app_calls SET status='retryable' WHERE session_id=$1 AND tool='archive_rendered_media' AND paid=false AND status='complete' AND jsonb_array_length(COALESCE(result->'missing_assets','[]'::jsonb))>0",[id]);
  if(s.stage==='supplier')await db.query("UPDATE app_calls SET status='retryable' WHERE session_id=$1 AND tool='archive_aliexpress_product' AND paid=false AND status='complete' AND result->>'ready'='false'",[id]);
  // Reklamy: brakujące pliki pobieramy jeszcze raz (już zapisane wracają z archiwum po adresie, bez sieci).
  if(s.stage==='ads')await db.query("UPDATE app_calls SET status='retryable' WHERE session_id=$1 AND tool='archive_ads_media' AND paid=false AND status='complete' AND jsonb_path_exists(COALESCE(result,'{}'),'$.ads[*].missing[*]')",[id]);
  // Ręczne „Wznów” dostawcy z niepełnym wynikiem: agent dostaje 10 nowych kroków (do 60), żeby wznowienie
  // mogło coś zmienić — wcześniej przy 22/24 krokach kończył od razu tym samym wynikiem.
  if(s.stage==='supplier'&&s.status==='partial'&&Number(s.max_steps)-Number(s.step)<10&&Number(s.max_steps)<60){
   const max=Math.min(60,Number(s.step)+10);await db.query('UPDATE app_sessions SET max_steps=$2 WHERE id=$1',[id,max]);s.max_steps=max;
  }
  if(options.extend_budget===true){
   if(!canExtendBudget(s))throw new Error(`Limitu tego etapu nie można już podnieść (najwyżej ${BUDGET_CAP_USD} USD) albo to nie on blokuje wznowienie.`);
   const to=Math.min(BUDGET_CAP_USD,Number(s.budget_usd)+BUDGET_STEP_USD);
   await db.query('UPDATE app_sessions SET budget_usd=$2 WHERE id=$1',[id,to]);
   await db.query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'controller',$2,'{}','complete',$3,now())",[id,`budget-extend-${to}`,{operator:'extend_budget',from:Number(s.budget_usd),to}]);
   s.budget_usd=to;
  }
  if(Number(s.reserved_usd)>=Number(s.budget_usd)||s.step>=s.max_steps)throw new Error('Sesja wykorzystała limit budżetu lub kroków. Zapisane pliki i wyniki są dostępne.');
  if(copyCorrection){
   const correction={...options.copy_correction,requested_at:new Date().toISOString()};
   // A corrected copy also gets our own person and room, never the competitor's look.
   const context={...copyCorrection.context,production_policy:REFERENCE_FIRST_POLICY,look_policy:OWN_LOOK_POLICY,version:REFERENCE_FIRST_VERSION,audio_policy:NATURAL_AUDIO_POLICY,audio_render_policy:PHONE_AUDIO_POLICY,speech_policy:REELS_SPEECH_POLICY,operator_correction:correction};
   await db.query("UPDATE ad_copy_jobs SET context=$2,status='producing',blocker=NULL,updated_at=now() WHERE id=$1",[copyCorrection.id,context]);
   await db.query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'controller',$2,$3,'complete',$4,now())",[id,`copy-correction-${correction.request_id}`,correction,{operator:'copy_correction',job_id:copyCorrection.id}]);
  }
  // A resumed session keeps its own outputs and ledger, but must use the latest
  // saved prerequisites instead of a stale brand verdict or inflated media plan.
  if(['research','brand','creatives','supplier'].includes(s.stage)){
   const {rows:latest}=await db.query(`SELECT DISTINCT ON(stage) stage,id,result FROM app_sessions WHERE product_id=$1 AND stage<>$2 AND stage<>'${SUPPLIER_ARCHIVE_STAGE}' AND result IS NOT NULL AND (stage NOT IN ('creatives','own') OR ${marketSql()}=$3) ORDER BY stage,created_at DESC`,[s.product_id,s.stage,sessionMarketId(s)]);
   // Archiwum dostawcy (i dawny zapis sprawdzenia linku) nie należy do wejścia — także z wcześniej zapisanego.
   const {supplier_archive:_a,supplier_check:_c,...kept}=s.input.previous??{};const {supplier_archive:_sa,supplier_check:_sc,...keptSessions}=s.input.previous_sessions??{};
   const previous={...kept,...Object.fromEntries(latest.map(row=>[row.stage,row.result]))};
   if(previous.store)previous.store=await plannedStoreResult(previous.store,s.product_id);
   const input={...s.input,previous,previous_sessions:{...keptSessions,...Object.fromEntries(latest.map(row=>[row.stage,row.id]))},capabilities:mediaCapabilities()};
   await db.query('UPDATE app_sessions SET input=$2 WHERE id=$1',[id,input]);
  }
  if(s.prompt_version!==PROMPT_VERSION)await db.query("UPDATE app_sessions SET prompt=$2,prompt_version=$3,input=jsonb_set(input,'{prompt_history}',COALESCE(input->'prompt_history','[]'::jsonb)||$4::jsonb) WHERE id=$1",[id,stagePrompt(s.stage),PROMPT_VERSION,JSON.stringify([{prompt:s.prompt,prompt_version:s.prompt_version,replaced_at:new Date().toISOString()}])]);
  // Wynik częściowy etapu prowadzonego jako sesja agenta: wznowienie nie odtwarza tych samych tur, tylko wysyła braki
  // agentowi jako wiadomość w tej samej sesji środowiska (runStageAgent, input.agent_continuation).
  if(s.status==='partial'){
   const last=(await db.query("SELECT arguments,provider_checkpoint,result FROM app_calls WHERE session_id=$1 AND tool=$2 AND status='complete' ORDER BY created_at DESC LIMIT 1",[id,STAGE_AGENT_TOOL])).rows[0];
   const sesja=last?.provider_checkpoint?.sesja??last?.result?.sesja;const gaps=(Array.isArray(s.result?.missing_requirements)?s.result.missing_requirements:[]).map(String).filter(Boolean).slice(0,12);
   if(sesja&&gaps.length){
    const chain=String(last.arguments?.step??'agent').replace(/-\d+$/,'').replace(/-uzupelnienie\d+$/,'');
    await db.query("UPDATE app_sessions SET input=jsonb_set(input,'{agent_continuation}',$2::jsonb) WHERE id=$1",[id,JSON.stringify({sesja,chain,gaps,round:Number(s.input?.agent_continuation?.round??0)+1})]);
   }
  }
  // Ręczne wznowienie zaczyna od nowa ocenę polityki automatycznej; automatyczne zapisuje numer próby (notatka w panelu).
  const auto=options.auto?{proba:options.auto.proba,w_toku:true,...(options.auto.czesciowe?{partial_retries:Number(s.auto_recovery?.partial_retries??0)+1}:{})}:null;
  // Wznowienie zapisuje build wznawiającego (nowsze wejście, prompt i opcje), bez obniżania wersji sesji nowszego buildu.
  await db.query(`UPDATE app_sessions SET status='queued',message=$3,finished_at=NULL,error=NULL,deadline_at=now()+$2::interval,updated_at=now(),worker_id=NULL,lease_until=NULL,${REQUEUE_BUILD_SQL},
   next_auto_retry_at=NULL,auto_recovery=CASE WHEN $4::jsonb IS NULL THEN NULL ELSE COALESCE(auto_recovery,'{}')||$4::jsonb END,auto_retries=CASE WHEN $5 THEN 0 ELSE auto_retries END WHERE id=$1`,
   [id,stageDeadline(s.stage,s.input?.options),options.auto?`Ponawiam automatycznie (próba ${options.auto.proba}/${AUTO_RETRY_LIMIT}): ${options.auto.powod}.`:'Wznawianie z zapisanych wyników',auto?JSON.stringify(auto):null,options.operator===true&&!options.auto]);
  await db.query('COMMIT');return {id,status:'queued'};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
// Per-call reservations remain immutable for audit. Session exposure includes
// confirmed spend plus the full reserve of every still unbilled operation.
const gethookdExposureSql=`SELECT COALESCE(SUM(CASE WHEN status='complete' AND used_units IS NOT NULL THEN used_units ELSE reserved_units END),0)::int AS units FROM app_calls WHERE session_id=$1`;
/** Limit kosztu etapu liczy tylko prawdziwe pieniądze:
 * głos ElevenLabs i zlecenia filmów u dostawców (Higgsfield i in.). Modele, agenci i obrazy
 * gpt-image idą z abonamentu przez środowisko wykonawcze — rezerwują 0 USD, ale dalej są „paid”, więc wywołanie o nieznanym
 * wyniku nadal nie jest powtarzane. Kredyty GetHookd mają osobny twardy limit (budget_gethookd_units). */
export const REAL_MONEY_TOOLS=new Set(['generate_voice','copy_provider']);
async function reserve(session:any,tool:string,args:any,phase=''){
 const def=allTools.find(t=>t.name===tool);const isModel=tool==='agent_step';
 const units=tool==='search_brand_ads'?Math.max(1,Math.min(30,Number(args.limit)||20))*2:tool==='inspiration_search'?Math.max(1,Math.min(15,Number(args.limit)||15))*2:tool==='find_brand'?30:0;
 const usd=REAL_MONEY_TOOLS.has(tool)?Number(def?.reserveUsd??0):0;const paid=isModel||!!def?.paid;
 const generation=['generate_image','generate_video','generate_voice'].includes(tool);
 const generationVersion=generation&&session.input?.options?.new_version?session.request_id:undefined;
 let fp=fingerprint({args,phase,...(generationVersion?{generationVersion}:{})});let retryOf:string|undefined;const db=await baza().connect();
 try{
  await db.query('BEGIN');const {rows}=await db.query('SELECT * FROM app_sessions WHERE id=$1 FOR UPDATE',[session.id]);const s=rows[0];
  if(s.status!=='running'||new Date(s.deadline_at).getTime()<Date.now())throw new Error('Sesja nie jest aktywna.');
  let prior=await db.query('SELECT * FROM app_calls WHERE session_id=$1 AND tool=$2 AND fingerprint=$3',[s.id,tool,fp]);
  while(prior.rows[0]?.status==='abandoned'&&prior.rows[0]?.provider_checkpoint?.response_missing_acknowledged_at){
   retryOf=prior.rows[0].id;fp=fingerprint({args,phase,retryOf,...(generationVersion?{generationVersion}:{})});
   prior=await db.query('SELECT * FROM app_calls WHERE session_id=$1 AND tool=$2 AND fingerprint=$3',[s.id,tool,fp]);
  }
  if(prior.rows[0]){
   if(prior.rows[0].status==='retryable'&&!prior.rows[0].paid){const retried=await db.query("UPDATE app_calls SET status='reserved',finished_at=NULL,provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('free_retry_at',now()) WHERE id=$1 RETURNING *",[prior.rows[0].id]);await db.query('COMMIT');return {...retried.rows[0],cached:false};}
   await db.query('COMMIT');return {...prior.rows[0],cached:true};
  }
  if(tool==='search_brand_ads'){
   const previous=await db.query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='search_brand_ads' ORDER BY created_at,id",[s.id]);
   const stream=(a:any)=>{const c=canonicalBrandSearchArgs(a);return stable({query:c.query??'',sort_column:c.sort_column,brand_id:a?.brand_id??null});};
   const first=previous.rows.find(row=>stream(row.arguments)===stream(args));
   if(first&&canonicalBrandSearchArgs(first.arguments).limit!==args.limit)throw new KnownToolError(`Zachowaj limit=${canonicalBrandSearchArgs(first.arguments).limit} dla kolejnych stron tego samego zapytania i sortowania. Zmiana limitu przesuwa zakres wyników i może ponownie naliczyć koszt tych samych reklam.`);
  }
  // Repeating an explicit stage reuses immutable completed paid operations for
  // this same product and stage. The new ledger links its original invoice.
  if(paid&&!isModel&&!retryOf&&!generationVersion){
   const maxAge=tool==='search_brand_ads'?'24 hours':'7 days';
   // Tylko z sesji tego samego rynku: wynik pracy PL nie zasila pracy DE tego samego produktu.
   const reusable=await db.query(`SELECT c.* FROM app_calls c JOIN app_sessions previous ON previous.id=c.session_id
     WHERE previous.product_id=$1 AND previous.stage=$2 AND c.session_id<>$3 AND c.tool=$4 AND c.fingerprint=$5
     AND c.status='complete' AND c.created_at>now()-$6::interval AND c.cache_hit=false AND ${marketSql('previous')}=$7 ORDER BY c.created_at DESC LIMIT 1`,[s.product_id,s.stage,s.id,tool,fp,maxAge,sessionMarketId(s)]);
   const cachedResult=reusable.rows[0]?.result;
   const cachedAssetIds=Array.isArray(cachedResult?.assets)?cachedResult.assets.map((a:any)=>a.id).filter(Boolean):[];
   // Jedno połączenie transakcji: sprawdzenia po kolei (pg nie przyjmuje równoległych zapytań na jednym kliencie).
   const assetChecks:boolean[]=[];for(const id of cachedAssetIds)assetChecks.push(await getAsset(id,s.product_id,db).then(()=>true,()=>false));
   if(reusable.rows[0]&&!cachedResult?.pending&&assetChecks.every(Boolean)){
    const original=reusable.rows[0];
    const copied=await db.query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_units,used_units,reserved_usd,cost_usd,result,provider_checkpoint,source_call_id,cache_hit,finished_at)
      VALUES($1,$2,$3,$4,false,'complete',0,0,0,0,$5,$6,$7,true,now()) RETURNING *`,[s.id,tool,fp,args,original.result,original.provider_checkpoint,original.id]);
    await db.query('COMMIT');return {...copied.rows[0],cached:true};
   }
  }
  const exposure=Number((await db.query(gethookdExposureSql,[s.id])).rows[0].units);
  if(exposure+units>s.budget_gethookd_units)throw new KnownToolError('Brak rezerwy GetHookd na tę operację. Zakończ z zapisanymi reklamami.');
  if(Number(s.reserved_usd)+usd>Number(s.budget_usd))throw new KnownToolError('Osiągnięto limit rezerw kosztu sesji.');
  const {rows:inserted}=await db.query('INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,reserved_units,reserved_usd,provider_checkpoint) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[s.id,tool,fp,args,paid,units,usd,retryOf?{retry_of_call_id:retryOf}:null]);
  await db.query('UPDATE app_sessions SET reserved_gethookd_units=$2,reserved_usd=reserved_usd+$3,updated_at=now() WHERE id=$1',[s.id,exposure+units,usd]);
  await db.query('COMMIT');return inserted[0];
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
/** Dziennik płatnych operacji — dla testów integracyjnych przyjęcia wyniku (przyjecie-wyniku.integration.test.ts). */
export const dziennikWywolan={reserve:(...a:Parameters<typeof reserve>)=>reserve(...a),complete:(...a:Parameters<typeof complete>)=>complete(...a)};
async function complete(call:any,result:any,isModel=false){
 const units=typeof result.used_credits==='number'?Math.ceil(result.used_credits*100-1e-8):0;
 const rawCost=isModel?result.kosztUsd:result.cost_usd;const cost=typeof rawCost==='number'&&Number.isFinite(rawCost)&&rawCost>=0?rawCost:call.paid&&!['search_brand_ads','inspiration_search','get_ad','get_ads'].includes(call.tool)?null:0;
 const db=await baza().connect();try{
  await db.query('BEGIN');await db.query('SELECT id FROM app_sessions WHERE id=$1 FOR UPDATE',[call.session_id]);
  // Wynik zlecenia wchodzi do dziennika raz (paragon work_result_id, F02); powtórka po restarcie albo drugi odczyt
  // tego samego wyniku nie nalicza drugi raz, a ten sam wynik nie zostanie przyjęty dla innego wywołania.
  let updated:{rowCount:number|null}={rowCount:0};
  const zapisz=async(tx:typeof db)=>{updated=await tx.query("UPDATE app_calls SET status='complete',result=$2,used_units=$3,cost_usd=$4,finished_at=now() WHERE id=$1 AND status IN ('reserved','uncertain') RETURNING id",[call.id,result,units,cost]);return !!updated.rowCount;};
  await przyjmijWynik(db,{wynikId:isModel?result?.wynikId??null:null,praca:String(result?.przebieg??''),wlasciciel:`app_sessions:${call.session_id}`,cel:`app_calls:${call.id}`,
   rewizja:String(call.status??'reserved'),ladunek:result?.odpowiedz??result?.dane??null},zapisz);
  const modelCost=isModel||['inspect_media','compare_source_media'].includes(call.tool);
  if(updated.rowCount){const exposure=Number((await db.query(gethookdExposureSql,[call.session_id])).rows[0].units);await db.query(`UPDATE app_sessions SET used_gethookd_units=used_gethookd_units+$2,reserved_gethookd_units=$5,${modelCost?'model_usd':'generation_usd'}=${modelCost?'model_usd':'generation_usd'}+$3,unknown_cost=unknown_cost OR $4,updated_at=now() WHERE id=$1`,[call.session_id,units,cost??0,cost===null,exposure]);}
  if(updated.rowCount&&call.tool==='inspect_media'&&Array.isArray(result.assessment_asset_ids))for(const id of result.assessment_asset_ids.filter((id:string)=>(result.observed??[]).some((item:any)=>item.asset_id===id)))await db.query("UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1 AND kind='generated' AND product_id=(SELECT product_id FROM app_sessions WHERE id=$3)",[id,JSON.stringify({visual_review:{product_match:result.result?.product_match??null,publication_ready:result.result?.publication_ready??null,publication_issues:result.result?.publication_issues??[],review_version:result.review_version??null,discrepancies:result.result?.discrepancies??[],session_id:call.session_id,call_id:call.id,coverage:result.visual_analysis}}),call.session_id]);
  await db.query('COMMIT');
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
 if(units>Number(call.reserved_units))throw new Error('GetHookd naliczył więcej niż zarezerwowano; zatrzymano dalsze wywołania.');
}
async function failCall(call:any,error:any,known:boolean){const received=error instanceof BladFloty&&error.kod===422?error.szczegoly:null;const updated=await baza().query("UPDATE app_calls SET status=$2,error=$3,result=COALESCE($4::jsonb,result),finished_at=now() WHERE id=$1 AND status='reserved' RETURNING id",[call.id,known?'failed':'uncertain',error?.message??String(error),received]);if(updated.rowCount&&call.paid)await baza().query('UPDATE app_sessions SET unknown_cost=true WHERE id=$1',[call.session_id]);}
function compact(value:any,max=16000){const s=JSON.stringify(value);return s.length<=max?value:{excerpt:s.slice(0,max),truncated:true};}
function canonicalToolArgs(tool:string,args:any){
 if(tool==='search_brand_ads')return canonicalBrandSearchArgs(args);
 if(tool==='inspiration_search')return inspirationSearchArgs(args);
 if(tool==='inspect_media')return {...args,review_version:VISUAL_REVIEW_VERSION};
 if(tool==='compare_source_media')return {...args,review_version:SOURCE_COMPARISON_VERSION};
 if(tool==='compose_video')return {...args,layout_version:VIDEO_LAYOUT_VERSION};
 if(tool==='compare_listing')return {...args,match_version:LISTING_MATCH_VERSION};
 // Kraj dostawy PL to dotychczasowe zapytanie bez kraju — ten sam odcisk, zapisane odpowiedzi zostają ważne.
 if(tool==='aliexpress_shipping'&&args?.country==='PL'){const {country:_pl,...rest}=args;return rest;}
 return args;
}
async function contextFor(session:any){
 const {rows:calls}=await baza().query("SELECT id,tool,arguments,status,result,error,provider_checkpoint FROM app_calls WHERE session_id=$1 AND tool<>'workspace_repair' ORDER BY created_at",[session.id]);
 const {rows:assets}=await baza().query('SELECT * FROM app_assets WHERE product_id=$1 ORDER BY created_at',[session.product_id]);
 const prior=await baza().query(`SELECT c.id,c.tool,c.arguments,c.result,c.status,c.session_id AS source_session_id FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
 WHERE s.product_id=$1 AND s.stage=$2 AND s.id<>$3 AND c.status='complete' AND c.tool NOT IN ('agent_step','workspace_repair') AND c.cache_hit=false AND c.created_at>now()-interval '24 hours' ORDER BY c.created_at DESC LIMIT 40`,[session.product_id,session.stage,session.id]);
 const observations=[...prior.rows.map(c=>({...c,reused_context:true})),...calls].map(c=>{
  if(c.tool==='agent_step')return {id:c.id,tool:c.tool,status:c.status,decision:c.result?.dane??c.result?.odpowiedz,error:c.error};
  if(['inspect_media','compare_source_media'].includes(c.tool))return {...c,result:c.result?{result:c.result.result,observed:c.result.observed,review_version:c.result.review_version,assessment_asset_ids:c.result.assessment_asset_ids,source_comparison_asset_ids:c.result.source_comparison_asset_ids,visual_analysis:c.result.visual_analysis}:null};
  if(c.tool==='archive_aliexpress_product'&&c.result){const r=c.result;return {...c,provider_checkpoint:undefined,result:{archive_version:r.archive_version,product_id:r.product_id,sku_id:r.sku_id,variant:r.variant,ready:r.ready,details_asset_id:r.details_asset_id,selected_image_asset_id:r.selected_image_asset_id,assets:r.assets?.map((a:any)=>({id:a.id,mime_type:a.mime_type,selected_sku_image:a.selected_sku_image,other_variant_only:a.metadata?.other_variant_only})),missing_assets:r.missing_assets,image_count:r.image_count,video_count:r.video_count,details:{title:r.details?.title,properties:r.details?.properties,description_excerpt:r.details?.descriptionHtml?.slice(0,5000)}}};}
  if(['get_ad','get_ads','search_brand_ads'].includes(c.tool)&&c.result?.data){const ads=Array.isArray(c.result.data)?c.result.data:[c.result.data];return {...c,result:{used_credits:c.result.used_credits,data:ads.map(summarizeAd),meta:summarizeSearchMeta(c.result.meta)}};}
  return {...c,result:compact(c.result,c.tool==='archive_store'?40000:18000)};
 });
 return {observations,assets:assets.map(row=>{const a=publicAsset(row);return {...a,metadata:compact(a.metadata,1600)};})};
}
async function modelDecision(s:any,step:number,repair?:string){
 const tools=allTools.filter(t=>allowed[s.stage as StageKey].includes(t.name));const ctx=await contextFor(s);
 const text=`${s.prompt}\nWEJŚCIE SESJI: ${JSON.stringify(s.input)}\nNARZĘDZIA: ${JSON.stringify(tools)}\n${TOOL_PROTOCOL}\nZAPISANE PLIKI: ${JSON.stringify(ctx.assets)}\nDZENNIK OBSERWACJI: ${JSON.stringify(ctx.observations)}\n${s.input.options?.new_version&&['brand','media','creatives'].includes(s.stage)?'UŻYTKOWNIK ZLECIŁ NOWĄ WERSJĘ: wykonaj nową generację w tej sesji, nie oddawaj starego pliku jako nowej wersji. Zachowaj wybraną nazwę marki i źródła produktu. Oceniaj nowy plik przed zakończeniem.':''}\n${ctx.observations.some((c:any)=>c.provider_checkpoint?.response_missing_acknowledged_at)?'UŻYTKOWNIK WZNOWIŁ PRACĘ: brakującą odpowiedź oznaczono abandoned; można ponownie zlecić tę ocenę. Zachowaj gotowe pliki i nie generuj ponownie zapisanego poprawnego logo.':''}\nLIMITY: ${JSON.stringify({step,max_steps:s.max_steps,gethookd_reserved:s.reserved_gethookd_units/100,gethookd_used:s.used_gethookd_units/100,reserved_usd:s.reserved_usd,budget_usd:s.budget_usd})}\n${step>=s.max_steps?'Zakończ teraz finish na dostępnych danych.':''}${repair?'\nPoprzednia odpowiedź planera miała błąd formatu; to NIE oznacza błędu wykonania narzędzia ani powodu do finish. Na podstawie dziennika wybierz następną dozwoloną operację, w szczególności ocenę już wygenerowanego pliku lub pierwsze wyszukiwanie dostawcy. Nie wykonuj ponownie operacji zapisanej jako complete ani uncertain. Zwróć jeden obiekt JSON bez komentarzy. Błędy: '+repair:''}`;
 const call=await reserve(s,'agent_step',{prompt:text,model:AGENT_MODEL,effort:AGENT_EFFORT},`step-${step}${repair?'-repair':''}`);
 if(call.cached){if(call.status!=='complete')throw new Error('Nieznany wynik wcześniejszego wywołania modelu; zatrzymano ponowienie.');return Decision.parse(call.result.dane??JSON.parse(call.result.odpowiedz??'null'));}
 try{const result=await pytanie({prompt:text,schema:DECISION_SCHEMA,model:AGENT_MODEL,effort:AGENT_EFFORT,czekajSek:600,czekajNaSlot:false,label:`AI ${s.stage} ${s.product_id.slice(0,8)} krok ${step}`});await complete(call,result,true);return Decision.parse(result.dane??JSON.parse(result.odpowiedz??'null'));}
 catch(error){const known=error instanceof BladFloty&&[400,401,403,409,422,424,429].includes(error.kod)||error instanceof ZodError||error instanceof SyntaxError;await failCall(call,error,known);if(!repair&&((error instanceof BladFloty&&error.kod===422)||error instanceof ZodError||error instanceof SyntaxError))return modelDecision(await getSession(s.id),step,error instanceof Error?error.message:String(error));throw error;}
}
/**
 * Wynik agenta bez wywracania całego etapu przez jeden zły wpis (np. wewnętrzny adres
 * „/api/assets/…” w sources zamiast pełnego linku nie może z jednym „Invalid url” wywrócić całego etapu).
 * Źródła bez pełnego adresu http(s) odpadają, ostrzeżenia są tekstem, brak podsumowania nie zatrzymuje kontroli.
 */
export function tolerantResult(result:any){
 if(!result||typeof result!=='object'||Array.isArray(result))return result;
 const out:any={...result};
 if(Array.isArray(out.sources))out.sources=out.sources.flatMap((x:any)=>{const url=String(x?.url??'').trim();try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)?[{...x,url,title:String(x?.title??u.hostname)}]:[];}catch{return [];}});
 else if(out.sources!=null)delete out.sources;
 if(Array.isArray(out.warnings))out.warnings=out.warnings.filter((w:any)=>w!=null&&w!=='').map((w:any)=>typeof w==='string'?w:JSON.stringify(w));
 else if(out.warnings!=null)delete out.warnings;
 if(typeof out.summary!=='string'||out.summary.trim().length<3)out.summary='Wynik bez podsumowania agenta.';
 return out;
}
/** Kraje dostawy etapu dostawcy: rynek główny produktu (sklep główny, inaczej pierwszy rynek) i pozostałe rynki produktu. */
async function supplierCountries(productId:string){
 const markets=await baza().query('SELECT market_id FROM product_markets WHERE product_id=$1 ORDER BY added_at,market_id',[productId]).then(r=>r.rows.map((x:any)=>String(x.market_id))).catch(()=>[] as string[]);
 // Produkt bez krajów (sprzed tabeli krajów) — Polska jak dotąd, nie globalne ustawienie „Kraje” (to dotyczy nowej pracy).
 if(!markets.length)return supplierCountriesFrom(null,[]);
 return supplierCountriesFrom(await productMainMarket(productId).catch(()=>null),markets);
}
/** Aukcje z tym samym produktem potwierdzone przez aplikację w tym szukaniu (compare_listing), których agent nie zwrócił. Wariant:
 *  nasz wzór z trasą do kraju głównego, potem inny wzór z trasą, potem aukcja bez trasy (żeby operatorka widziała powód). */
export function scoutSuppliers(live:any[],listing:Map<string,ListingMatch>,main:string,existing:any[]){
 const have=new Set(existing.map((x:any)=>String(x?.product_id??String(x?.url??'').match(/\/item\/(\d+)/)?.[1]??'')));
 const hits=new Map<string,any>();
 for(const c of live.filter(c=>c.tool==='aliexpress_image_search'))for(const p of c.result?.data?.products??[])if(p?.productId&&!hits.has(String(p.productId)))hits.set(String(p.productId),p);
 const usable=(c:any)=>(Array.isArray(c.result?.data)?c.result.data:[]).some((v:any)=>v?.freightAmount!=null&&(v.errorCode==null||String(v.errorCode)==='0'));
 const out:any[]=[];
 for(const [id,m] of listing){
  if(!m.same_product||have.has(id))continue;
  const compared=live.find(c=>c.tool==='compare_listing'&&String(c.result?.match?.product_id)===id);if(!compared)continue;
  const ships=live.filter(c=>c.tool==='aliexpress_shipping'&&String(c.arguments?.product_id)===id&&String(c.arguments?.country??'PL')===main);
  const ours=(c:any)=>m.exact_sku_ids.includes(String(c.arguments?.sku_id));
  const pick=ships.find(c=>usable(c)&&ours(c))??ships.find(usable)??ships.find(c=>c.result?.no_route)??null;
  const sku=String(pick?.arguments?.sku_id??m.best_sku_id??'');if(!sku)continue;
  const v=(compared.result?.variants??[]).find((x:any)=>String(x.skuId)===sku);
  out.push({name:String(hits.get(id)?.title??`Aukcja ${id}`).slice(0,160),url:`https://www.aliexpress.com/item/${id}.html`,product_id:id,sku_id:sku,variant:v?.label??null,
   exact_match:true,same_use_case:true,found_by:'app',
   match_confidence:`Aplikacja porównała całą aukcję: ${m.exact_sku_ids.includes(sku)?'nasz wariant':'ten sam model w innym wzorze'}. ${m.note}`.slice(0,400)});
 }
 return out;
}
/** Zwiad aplikacji przed agentem (supplier-scout.ts). Zapisany jako wywołanie sesji — wznowienie bierze zapisany wynik. Błąd zwiadu
 *  nie zatrzymuje szukania: agent szuka wtedy sam jak dotąd. */
async function supplierScoutStep(s:any):Promise<ScoutSummary|null>{
 try{
  const countries=await supplierCountries(s.product_id);
  const current=await getSession(s.id);
  const call=await reserve(current,'supplier_scout',{version:SCOUT_VERSION,countries:countries.all});
  if(call.cached&&call.status==='complete'&&call.result)return call.result as ScoutSummary;
  await baza().query("UPDATE app_sessions SET message='Aplikacja szuka tego samego produktu na AliExpress (zdjęcia, warianty, dostawa do krajów).',updated_at=now() WHERE id=$1 AND status='running'",[s.id]);
  try{const summary=await runScout(current,(tool,args)=>sourceCall(current,tool,args),{countries});await complete(call,summary);return summary;}
  catch(error){await failCall(call,error,true);throw error;}
 }catch(error){console.error('[supplier-scout]',s.id,error instanceof Error?error.message:String(error));return null;}
}
export async function validateResult(session:any,result:any,reviewSuppliersOnly=false){
 const base=z.object({summary:z.string().min(3),warnings:z.array(z.string()).default([]),sources:z.array(z.object({title:z.string(),url:z.string().url()})).default([])}).passthrough().parse(tolerantResult(session.stage==='brand'?normalizeBrandResult(result):result));
 const missing:string[]=[];
 const requireArray=(key:string)=>{if(!Array.isArray(base[key])||!base[key].length)missing.push(`Brak ${key}.`);return Array.isArray(base[key])?base[key]:[];};
 const verifyAsset=async(id:any,kind?:string,mime?:RegExp)=>{if(typeof id!=='string'){missing.push('Brak wymaganego pliku.');return;}try{const a=await getAsset(id,session.product_id);if(kind&&a.kind!==kind)missing.push(`Nieprawidłowy rodzaj pliku ${a.name}.`);if(mime&&!mime.test(a.mime_type))missing.push(`Niewłaściwy format ${a.name}.`);}catch{missing.push(`Plik ${id} jest niedostępny.`);}};
 const {rows:toolCalls}=await baza().query(`SELECT c.* FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
   WHERE s.product_id=$1 AND s.stage=$2 AND c.status='complete' AND (c.session_id=$3 OR c.tool='inspect_media' OR c.created_at>now()-interval '24 hours') ORDER BY c.created_at DESC`,[session.product_id,session.stage,session.id]);
 const {rows:productAssets}=await baza().query('SELECT * FROM app_assets WHERE product_id=$1',[session.product_id]);
 const visualCalls=toolCalls.filter(c=>c.tool==='inspect_media');
 const brandChange=session.stage==='brand'&&session.input.options?.brand_flow==='research_v2'?session.input.options?.change:null;
 const selectingBrandLogo=brandChange?.kind==='logo';
 const prior=selectingBrandLogo||brandChange?.kind==='palette'?await getSession(session.input.options.from_session):null;
 // Wybór zestawu to logo i paleta zapisanego zestawu — bez rysowania; przemalowanie starszej marki rysuje jak dotąd.
 const selectingBrandSet=brandChange?.kind==='palette'&&Array.isArray(prior?.result?.sets);
 // Same propozycje nazw nie rysują nowego logo — wynik wskazuje zapisane pliki poprzedniej wersji. „Nowe zestawy” rysują.
 const namesOnly=brandChange?.kind==='names';
 if(selectingBrandLogo){
  if(prior.product_id!==session.product_id||prior.stage!=='brand'||!prior.result?.logo_candidates?.some((c:any)=>c.asset_id===base.logo_asset_id)||base.logo_asset_id!==session.input.options.change.asset_id)
   throw new KnownToolError('Wybrane logo nie należy do zapisanych propozycji tej marki.');
 }
 if(selectingBrandSet&&(prior.product_id!==session.product_id||prior.stage!=='brand'||prior.result.sets[brandChange.index]?.logo_asset_id!==base.logo_asset_id))
  throw new KnownToolError('Wybrany zestaw nie należy do zapisanych zestawów tej marki.');
 if(!selectingBrandLogo&&!selectingBrandSet&&!namesOnly&&session.input.options?.new_version&&['brand','media','creatives'].includes(session.stage)&&base.creative_flow!=='copy_v1'
   &&!toolCalls.some(c=>c.session_id===session.id&&['generate_image','generate_video','generate_voice'].includes(c.tool)&&!c.cache_hit&&!c.result?.pending))
  throw new KnownToolError('Użytkownik zlecił nową wersję. Najpierw wykonaj nową generację i oceń nowy plik; zapisany wcześniej wynik nie jest nową wersją.');
 if(!selectingBrandLogo&&!selectingBrandSet&&!namesOnly&&session.input.options?.new_version&&['brand','media','creatives'].includes(session.stage)&&base.creative_flow!=='copy_v1'){
  const generatedIds=new Set(toolCalls.filter(c=>c.session_id===session.id&&!c.cache_hit&&['generate_image','generate_video','generate_voice'].includes(c.tool)).flatMap(c=>(c.result?.assets??[]).map((a:any)=>a.id)));
  const outputs=session.stage==='media'?base.items:base.creatives;
  const outputIds=session.stage==='brand'?[base.logo_asset_id]:(Array.isArray(outputs)?outputs:[]).map((item:any)=>item.asset_id);
  if(outputIds.some((id:string)=>id&&!generatedIds.has(id)&&!productAssets.some(a=>a.id===id&&a.session_id===session.id)))
   throw new KnownToolError('Nowa wersja musi wskazywać nowe pliki z tej sesji, zamiast oddawać poprzedni wynik.');
 }
 const sourceArchives=session.stage==='supplier'?(await baza().query("SELECT c.result FROM app_calls c JOIN app_sessions s ON s.id=c.session_id WHERE s.product_id=$1 AND c.status='complete' AND c.tool IN ('archive_store','archive_ads_media')",[session.product_id])).rows:[];
 const archivedSourceIds=new Set(sourceArchives.flatMap(c=>[...(c.result?.assets??[]),...(c.result?.ads??[]).flatMap((a:any)=>a.assets??[])].map((a:any)=>a.id)));
 // Zdjęcia, których adresy były na pobranej stronie produktu (fetch_page) — sklep często trzyma je na innej domenie
 // niż strona (oldflow.example → cdn.hostcloudly.example; porównanie „to samo zastosowanie” było ignorowane).
 const hostOf=(u:any)=>{try{return new URL(String(u)).hostname;}catch{return null;}};const landingHost=hostOf(session.input?.product?.landing_page);
 const pageMedia=new Set<string>(toolCalls.filter(c=>c.tool==='fetch_page'&&landingHost&&hostOf(c.result?.url??c.arguments?.url)===landingHost).flatMap(c=>(c.result?.media_candidates??[]).map((m:any)=>String(m?.url??''))).filter(Boolean));
 const observed=(call:any,id:string)=>(call.result?.observed??[]).some((item:any)=>item.asset_id===id);
 const fidelityIssues=async(asset:any)=>{
  if(asset.metadata?.visual_review?.coverage==='full_video_and_audio'){try{await assertReviewedProductAsset(asset,{productId:session.product_id,getAsset:(id)=>getAsset(id,session.product_id)});return [];}catch(e){return [e instanceof Error?e.message:String(e)];}}
  const lineage=new Set<string>([...(asset.metadata?.reference_asset_ids??[]),asset.metadata?.image_asset_id,...(asset.metadata?.scenes??[]).map((scene:any)=>scene.asset_id)].filter(Boolean));
  for(let depth=0;depth<4;depth++){const size=lineage.size;for(const id of [...lineage]){const source=productAssets.find(a=>a.id===id);for(const parent of [...(source?.metadata?.reference_asset_ids??[]),source?.metadata?.image_asset_id,...(source?.metadata?.scenes??[]).map((scene:any)=>scene.asset_id)].filter(Boolean))lineage.add(parent);}if(size===lineage.size)break;}
  const selected=session.input?.previous?.supplier?.selected_product;
  const realIds=new Set((selected?.assets??[]).map((a:any)=>a.id));
  const refs=productAssets.filter(a=>a.kind==='source'&&lineage.has(a.id)&&(!(session.stage==='media'&&selected?.ready)||realIds.has(a.id))).map(a=>a.id);
  const possible=visualCalls.filter(c=>observed(c,asset.id)&&refs.some(id=>observed(c,id)));const comparisons=[];
  for(const call of possible)if(await isInspectionTarget(call.result,asset.id,{getAsset:async(id)=>{const row=productAssets.find(a=>a.id===id);if(!row)throw Error('Brak pliku');return {...row,absolutePath:''};}}))comparisons.push(call);
  if(!refs.length)return [`Materiał ${asset.name} nie ma powiązanej referencji rzeczywistego produktu.`];
  if(comparisons[0]?.result?.result?.product_match===false)return [`Materiał ${asset.name} nie zachowuje produktu według porównania wizualnego.`];
  if(comparisons[0]?.result?.result?.product_match!==true)return [`Materiał ${asset.name} wymaga porównania z rzeczywistym produktem; nie potwierdzono wierności.`];
  const latest=comparisons[0]?.result?.result;
  if(latest?.publication_ready!==true||!Array.isArray(latest.publication_issues)||latest.publication_issues.length)return [`Materiał ${asset.name} wymaga potwierdzenia gotowości do publikacji przez inspect_media: ${(latest?.publication_issues??['brak oceny tekstów i obietnic']).join('; ')}`];
  return [];
 };
 const checkRealMedia=async(asset:any)=>{const file=await open(asset.absolutePath,'r');try{const bytes=Buffer.alloc(32);const {bytesRead}=await file.read(bytes,0,32,0);const b=bytes.subarray(0,bytesRead);if(asset.mime_type.startsWith('image/'))return b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b[0]===255&&b[1]===216||b.toString('ascii',0,6).startsWith('GIF8')||b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP';if(asset.mime_type.startsWith('video/'))return b.toString('ascii',4,8)==='ftyp'||b.subarray(0,4).equals(Buffer.from([26,69,223,163]));return false;}finally{await file.close();}};
 const checkRatio=async(asset:any,format:string)=>{if(!['9:16','4:5','1:1','16:9'].includes(format))return false;try{const {stdout}=await promisify(execFile)('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-select_streams','v:0','-show_entries','stream=width,height','-of','json',asset.absolutePath],{timeout:20000,maxBuffer:100000});const stream=JSON.parse(stdout).streams?.[0];const [w,h]=format.split(':').map(Number);return stream?.width>0&&stream?.height>0&&Math.abs(stream.width/stream.height-w/h)<.025;}catch{return false;}};
 switch(session.stage){
 case 'ads':{
  // Dodatkowe marki: do 10 reklam marki głównej i do 5 z każdej dodatkowej z listy zlecenia.
  const brandIds=[Number(session.input.product.brand_id),...(Array.isArray(session.input.product.extra_brand_ids)?session.input.product.extra_brand_ids:[]).map(Number)];
  const maxAds=10+5*(brandIds.length-1)+(((base as any).internet?.items??[]).filter((i:any)=>i.media_asset_ids?.length).length);
  const selected=requireArray('ads');if(selected.length>maxAds)throw new KnownToolError(`Wybór zawiera więcej niż ${maxAds} reklam.`);
  const ids=new Set<number>();const rows=toolCalls.filter(c=>['get_ad','get_ads'].includes(c.tool));
  for(const ad of selected){if(ad.source==='internet'){
   const item=((base as any).internet?.items??[]).find((i:any)=>canonicalInternetUrl(i.url)===canonicalInternetUrl(ad.share_url));
   if(!item||!(ad.media_asset_ids??[]).length)throw new KnownToolError('Materiał internetowy nie ma źródła ani pobranego pliku.');
   for(const id of ad.media_asset_ids){await verifyAsset(id,'source');const a=await getAsset(id,session.product_id);if(![a.metadata?.internet_source_url,...(a.metadata?.source_urls??[])].includes(item.url)||!item.media_asset_ids.includes(id))throw new KnownToolError('Plik nie należy do tego materiału internetowego.');}
   Object.assign(ad,await sourceAdMediaFormat(ad.media_asset_ids,session.product_id));if(!ad.format)missing.push(`Materiał ${ad.share_url}: nie potwierdzono proporcji pliku.`);continue;
  }const id=Number(ad.id);if(ids.has(id))throw new KnownToolError('Duplikat reklamy w wyniku.');ids.add(id);const raw=rows.flatMap(r=>Array.isArray(r.result?.data)?r.result.data:[r.result?.data]).find(r=>Number(r?.id)===id);if(!raw){
    const prior=(session.input.previous?.ads?.ads??[]).find((a:any)=>String(a.id)===String(ad.id));
    if(!prior||JSON.stringify(prior.media_asset_ids)!==JSON.stringify(ad.media_asset_ids)||prior.share_url!==ad.share_url)throw new KnownToolError('Wybrana reklama nie ma pobranego rekordu źródłowego.');
    for(const asset of ad.media_asset_ids??[])await verifyAsset(asset,'source');
    Object.assign(ad,structuredClone(prior));if(!(ad.media_asset_ids??[]).length)missing.push(`Reklama ${ad.id}: nie pobrano multimediów.`);continue;
   }
   const relevant=visualCalls.filter(c=>(ad.media_asset_ids??[]).some((assetId:string)=>observed(c,assetId)));
   ad.visual_analysis=relevant.length?'images_and_sampled_frames':'not_viewed';ad.days_active=raw.days_active;ad.share_url=raw.share_url;ad.brand_name=raw.brand?.name;
   if(relevant.some(c=>c.result?.result?.product_match===false))missing.push(`Reklama ${id}: kontrola wizualna wskazała inny produkt.`);
   if(!brandIds.includes(Number(raw.brand?.id)))missing.push(`Reklama ${id} nie pochodzi z przypisanej marki.`);
   for(const asset of ad.media_asset_ids??[])await verifyAsset(asset,'source');
   if(base.source_mode==='download_v1'){
    ad.media_asset_ids=[...new Set(ad.media_asset_ids??[])];Object.assign(ad,await sourceAdMediaFormat(ad.media_asset_ids,session.product_id));
    if(!ad.format)missing.push(ad.media_width?`Reklama ${id}: plik ${ad.media_width}×${ad.media_height} ma skrajne proporcje — żaden format kopii (${AD_FORMATS.join(', ')}) go nie oddaje.`:`Reklama ${id}: nie potwierdzono obsługi rzeczywistych proporcji pliku.`);
   }
   if(base.source_mode==='download_v1'&&!(ad.media_asset_ids??[]).length)missing.push(`Reklama ${id}: nie pobrano multimediów.`);
   if(base.source_mode==='download_v1')for(const item of ad.missing_assets??[])missing.push(`Reklama ${id}: ${item.error??item}`);
  }
  // Wylogowany Instagram: etap nie jest gotowy, nawet z reklamami GetHookd — rolek marki nie dało się pobrać.
  for(const item of (base as any).internet?.items??[])if(item.media_file&&!item.media_asset_ids?.length)
   missing.push(`Materiał ${item.url}: nie odebrano wyeksportowanego pliku. ${item.missing??''}`.trim());
  if(typeof (base as any).instagram_blocked?.message==='string')missing.push((base as any).instagram_blocked.message);
  break;
 }
 case 'store':if(base.source_mode==='manual_v1'){
  // Produkt dodany ręcznie: zdjęcia operatorki i/lub multimedia oferty AliExpress zamiast strony konkurencji.
  const start=missing.length;const assets=requireArray('assets');for(const item of assets)await verifyAsset(item.asset_id,'source');
  for(const item of Array.isArray(base.missing_assets)?base.missing_assets:[])missing.push(typeof item==='string'?item:`Niepobrany materiał: ${item?.url??JSON.stringify(item)}`);
  base.media_download={status:missing.length>start?'partial':'completed',missing:missing.slice(start),asset_count:assets.length};
  break;
 }else if(base.source_mode!=='download_v1'){requireArray('sections');if(!base.offer)missing.push('Brak oferty sklepu.');}{
  // Braki pobierania wyliczamy ponownie z plików i wywołań. Stara lista (np. piksel Bing) nie może
  // pozostać w gotowym wyniku po ponownym sprawdzeniu zapisanych materiałów.
  if(base.source_mode==='download_v1')base.missing_requirements=[];
  if(base.source_mode==='download_v1'){if(base.render_error||!base.rendered_preview_asset_id)missing.push('Nie przygotowano rzeczywistego podglądu sklepu.');else await verifyAsset(base.rendered_preview_asset_id,'source',/^image\/png$/);if((base.render_metadata as any)?.truncated)missing.push('Podgląd nie obejmuje całej strony — przekroczono limit wysokości renderu.');}
  const mediaMissing:string[]=[];
  const archives=toolCalls.filter(c=>c.tool==='archive_store'&&(base.source_mode!=='download_v1'||c.session_id===session.id));if(!archives.length){missing.push('Nie zapisano archiwum strony.');mediaMissing.push('Nie zapisano archiwum strony.');}
  for(const call of archives){for(const item of call.result?.missing_assets??[])mediaMissing.push(`Niepobrany materiał sklepu: ${typeof item==='string'?item:JSON.stringify(item)}`);await verifyAsset(call.result?.snapshot_asset_id,'source');}
  const materialPlan=base.source_mode==='download_v1'?(Array.isArray(base.assets)?base.assets:[]):requireArray('assets');for(const item of materialPlan){const start=missing.length;await verifyAsset(item.asset_id??item.source_asset_id,'source');mediaMissing.push(...missing.slice(start));}
  for(const item of [...(Array.isArray(base.missing_assets)?base.missing_assets:[]),...(Array.isArray(base.rendered_media_missing)?base.rendered_media_missing:[])])mediaMissing.push(typeof item==='string'?item:JSON.stringify(item));
  // Adres, który nie jest zdjęciem ani filmem (piksel śledzący, link „przypnij”, obrazek prowadzący do strony HTML), to uwaga, nie brak
  // blokujący sklep (inaczej jeden piksel śledzący z renderu zatrzymuje autopilota). Błędy HTTP (np. 404 z CDN) dalej blokują i wracają przy wznowieniu.
  const notMedia=(m:string)=>/nie zwrócił multimedia/i.test(m)||/https?:\/\/bat\.bing\.net\/action\//i.test(m);
  const skipped=[...new Set(mediaMissing.filter(notMedia))],blocking=[...new Set(mediaMissing.filter(m=>!notMedia(m)))];
  missing.push(...blocking);
  if(skipped.length)base.warnings=[...new Set([...(Array.isArray(base.warnings)?base.warnings:[]),...skipped.map(m=>`Pominięty plik, którego nie da się pobrać: ${m.replace(/^Niepobrany materiał sklepu: /,'').slice(0,300)}`)])];
  base.media_download={status:blocking.length?'partial':'completed',missing:blocking,...(skipped.length?{skipped}:{}),asset_count:materialPlan.length};
  }break;
 case 'supplier':{
  if(Array.isArray(base.missing_requirements))base.warnings.push(...base.missing_requirements.map((v:any)=>'Niepotwierdzone dane źródłowe: '+String(v)));
  base.missing_requirements=[];
  // Kraje dostawy: główny
  // kraj produktu rozstrzyga wybór, pozostałe rynki dostają trasę wybranej oferty i uwagę, gdy aukcja tam nie wysyła.
  const countries=await supplierCountries(session.product_id);const main=countries.main;
  const listing=listingMatches(toolCalls);
  // Siatka bezpieczeństwa: aukcja z tym samym produktem potwierdzona przez aplikację (compare_listing w tym
  // szukaniu) trafia do ofert także wtedy, gdy agent jej nie zwrócił — z wariantem, który ma trasę do kraju głównego.
  if(!Array.isArray(base.suppliers))base.suppliers=[];
  // Jeden zły wpis nie wyrzuca wyniku: oferta spoza AliExpress
  // odpada z uwagą, reszta idzie dalej.
  base.suppliers=(base.suppliers as any[]).filter((x:any)=>{const ok=!!x&&typeof x==='object'&&/^https:\/\/([a-z0-9-]+\.)?aliexpress\.(com|us)\//i.test(String(x.url??''));if(!ok&&x)base.warnings.push(`Pominięto wpis dostawcy spoza AliExpress: ${String(x?.url??JSON.stringify(x)).slice(0,160)}`);return ok;});
  (base.suppliers as any[]).push(...scoutSuppliers(toolCalls.filter(c=>c.session_id===session.id),listing,main,base.suppliers as any[]));
  const list=requireArray('suppliers');
  const priorReference=previousSupplierReference(session,productAssets);
  const operatorOfferId=String(session.input.options?.operator_offer?.product_id??'');const operatorSku=String(session.input.options?.operator_offer?.sku_id??'');
  // Stan, cena i dostawa wyłącznie z odczytów tego szukania (inaczej „Szukaj od nowa” oddaje tę samą ofertę z wariantami
  // i dostawą z poprzedniego szukania, bez nowego zapytania do AliExpress). Porównania zdjęć, archiwum mediów i opinie mogą pochodzić z wcześniejszych prób.
  const live=toolCalls.filter(c=>c.session_id===session.id);
  for(const supplier of list){
   supplier.missing_requirements=[];
   const productId=String(supplier.product_id??supplier.url.match(/\/item\/(\d+)/)?.[1]??'');const skuId=String(supplier.sku_id??'');
   supplier.product_id=productId;supplier.sku_id=skuId;
   // Zamówienia i opinie oferty (zasada operatorki: dużo zamówień, dobre opinie) — z odpowiedzi AliExpress, bez zgadywania.
   supplier.reputation=reputationOf(toolCalls.find(c=>c.tool==='aliexpress_product_details'&&String(c.arguments.product_id)===productId&&String(c.result?.data?.productId)===productId)?.result?.data);
   // SKU z ceną potwierdza aliexpress_variants albo lista wariantów w aliexpress_product_details (ta sama odpowiedź
   // AliExpress — agent nie musi wołać osobno aliexpress_variants).
   const isSkuCall=(c:any)=>['aliexpress_variants','aliexpress_product_details'].includes(c.tool)&&String(c.arguments.product_id)===productId;
   const isShippingCall=(c:any)=>c.tool==='aliexpress_shipping'&&String(c.arguments.product_id)===productId&&String(c.arguments.sku_id)===skuId&&String(c.arguments.country??'PL')===main;
   const skuCalls=live.filter(isSkuCall).sort((a,b)=>Number(b.tool==='aliexpress_variants')-Number(a.tool==='aliexpress_variants'));
   const variantCall=skuCalls.find(c=>(c.result?.data?.variants??[]).some((v:any)=>String(v.skuId)===skuId))??skuCalls[0];
   const variants=variantCall?.result?.data?.variants??[];const variant=variants.find((v:any)=>String(v.skuId)===skuId);
   const shippingCall=live.find(isShippingCall);
   // Usunięta aukcja: świeży odczyt bez żadnego wariantu — powód wprost, nie „brak SKU”.
   supplier.gone=live.some(c=>c.tool==='aliexpress_variants'&&String(c.arguments.product_id)===productId&&Array.isArray(c.result?.data?.variants)&&!c.result.data.variants.length)&&!skuCalls.some(c=>(c.result?.data?.variants??[]).length);
   // Odczyt tylko z poprzedniego szukania: agent ma go powtórzyć teraz (mówimy wprost, czego brakuje). Usunięta aukcja — nie.
   if(!variant&&!supplier.gone&&toolCalls.some(c=>c.session_id!==session.id&&isSkuCall(c)))supplier.missing_requirements.push(`Oferta ${productId}: stan i cenę wariantu sprawdzono tylko w poprzednim szukaniu — sprawdź je teraz przez aliexpress_variants; aplikacja przyjmuje wyłącznie świeże odczyty.`);
   if(!shippingCall&&toolCalls.some(c=>c.session_id!==session.id&&isShippingCall(c)))supplier.missing_requirements.push(`Oferta ${productId}: dostawę ${doKraju(main)} sprawdzono tylko w poprzednim szukaniu — sprawdź ją teraz przez aliexpress_shipping.`);
   // Stan wybranego wariantu: 0 sztuk odpada z powodem dla
   // agenta (dotąd odpadało po cichu i agent dostawał tylko „nie potwierdzono produktu”), poniżej LOW_STOCK przegrywa w rankingu.
   const stock=variant?.stock==null||variant.stock===''?null:Number(variant.stock);
   supplier.stock=stock!=null&&Number.isFinite(stock)?stock:null;
   supplier.sold_out=!!variant&&(variant.saleable===false||supplier.stock===0);
   supplier.low_stock=!supplier.sold_out&&supplier.stock!=null&&supplier.stock<LOW_STOCK;
   if(supplier.sold_out)supplier.missing_requirements.push(`Oferta ${productId}: wybrany wariant${variant.label?` „${String(variant.label).slice(0,80)}”`:''} (SKU ${skuId}) ${supplier.stock===0?'ma 0 sztuk':'nie jest teraz sprzedawany'} na AliExpress — weź wariant tej oferty z towarem albo inną aukcję z tym produktem.`);
   const shipping=Array.isArray(shippingCall?.result?.data)?shippingCall.result.data:shippingCall?.result?.data?.options??[];
   const usableShipping=shipping.filter((v:any)=>v.freightAmount!=null&&Number.isFinite(Number(v.freightAmount))&&Number(v.freightAmount)>=0&&v.freightCurrency&&(v.errorCode==null||String(v.errorCode)==='0'));
   // Termin dostawy do Polski: liczą się opcje ze znanym
   // szacunkiem AliExpress do 90 dni; zamiennik bez takiej opcji odpada. Dostawa w 14 dniach (zasada sklepu) zostaje
   // preferencją — wybór wysyłki (reasonableShipping) i ranking ofert (delivery_confirmed, shipping_score).
   const ruleShipping=usableShipping.filter(optionMeetsDeliveryRule),acceptedShipping=usableShipping.filter(optionAcceptsDelivery);
   supplier.usable_shipping=usableShipping;
   supplier.source_evidence={variant:variant??null,shipping_options:acceptedShipping,variant_call_id:variantCall?.id??null,shipping_call_id:shippingCall?.id??null};
   if(supplier.gone){supplier.missing_requirements.push(`Oferta ${productId}: aukcja zniknęła z AliExpress (AliExpress nie zwraca żadnego wariantu) — nie da się jej zamówić.`);supplier.exact_match=false;}
   else if(!variant){supplier.missing_requirements.push(`Oferta ${productId||supplier.url}: brak potwierdzonego SKU w odpowiedzi AliExpress.`);supplier.exact_match=false;}
   // Jawne „nie wysyła” (np. magazyn w innym kraju): to rozstrzygnięcie, nie chwilowy błąd — powód wprost.
   const noRoute=shippingCall?.result?.no_route;
   // Usunięta aukcja ma już swój powód — bez dokładania „nie potwierdzono dostawy” i „brak ceny”.
   if(supplier.gone){/* powód wyżej */}
   else if(noRoute){supplier.no_route={country:main,ship_from:String(noRoute.ship_from??shippingCall.arguments?.ship_from_country??''),reason:String(noRoute.reason??'')};
    // Strona AliExpress pokazuje zwykłemu klientowi dostawę (Kartuzy, „3 dni” z Francji), a kanał zamówień
    // dla sklepów (aliexpress.ds.freight.query i freight.calculate, także z województwem i miastem) tej dostawy nie ma — mówimy to wprost.
    supplier.missing_requirements.push(`Oferta ${productId}: AliExpress nie wysyła tego wariantu ${doKraju(main)} (magazyn ${supplier.no_route.ship_from||'?'}) — tego wariantu nie zamówimy ${doKraju(main)}. Strona AliExpress może pokazywać klientom dostawę, ale zamówień od sklepów, takich jak nasze, z tego magazynu ${doKraju(main)} nie przyjmuje.`);}
   else if(!usableShipping.length)supplier.missing_requirements.push(`Oferta ${productId||supplier.url}: nie potwierdzono kosztu i warunków dostawy ${doKraju(main)}.`);
   else if(!acceptedShipping.length){supplier.delivery_rule_rejected=true;supplier.missing_requirements.push(`Oferta ${productId||supplier.url}: dostawa ${doKraju(main)} ${[...new Set(usableShipping.map((v:any)=>String(v.estimatedDeliveryTime??'bez terminu')))].join(', ')} — sklep przyjmuje dostawę najdłużej do ${DELIVERY_ACCEPT_MAX_DAYS} dni.`);}
   if(!supplier.gone&&(!variant?.offerSalePrice||!variant?.currency))supplier.missing_requirements.push(`Oferta ${productId||supplier.url}: brak rzeczywistej ceny i waluty wariantu.`);
   // Zdjęcie SKU albo każde zarchiwizowane zdjęcie tej oferty (inny kolor = ten sam produkt):
   // potwierdzenie na zdjęciu z galerii liczy się tak samo jak na zdjęciu SKU.
   const candidateAssetIds=productAssets.filter(a=>variant?.imageUrl&&[a.source_url,...(a.metadata?.source_urls??[])].includes(variant.imageUrl)||productId&&(a.metadata?.supplier_product_ids??[]).map(String).includes(productId)).map(a=>a.id);
   const sourceIds=productAssets.filter(a=>a.kind==='source'&&(a.id===priorReference||a.metadata?.manual_upload===true||archivedSourceIds.has(a.id)||[a.source_url,...(a.metadata?.source_urls??[])].some(url=>pageMedia.has(String(url)))||[a.source_url,...(a.metadata?.source_urls??[])].some(url=>{try{const host=new URL(url??'').hostname;return host===new URL(session.input.product.landing_page).hostname||host==='app.gethookd.ai';}catch{return false;}}))).map(a=>a.id);
   const comparisons=toolCalls.filter(c=>['inspect_media','compare_source_media'].includes(c.tool)&&candidateAssetIds.some(id=>observed(c,id))&&sourceIds.some(id=>observed(c,id)));
   // photo_check aplikacji przy wyszukiwaniu obrazem na zdjęciu operatorki (ten sam produkt i ten sam SKU) liczy się jak porównanie.
   const wholeListing=listing.get(productId);
   const listingOurs=!!skuId&&!!wholeListing?.same_product&&wholeListing.exact_sku_ids.includes(skuId);
   const listingModel=!!skuId&&!!wholeListing?.same_product&&wholeListing.same_model_sku_ids.includes(skuId);
   // Porównanie całej aukcji (compare_listing) liczy się jak porównanie zdjęcia SKU: nasz wariant albo ten sam model w innym wzorze.
   const appPhotoMatch=!!skuId&&(photoCheckedMatches(toolCalls).some((p:any)=>String(p.productId)===productId&&String(p.skuId)===skuId)||listingOurs||listingModel);
   // Inny wzór tego samego modelu przegrywa z aukcją z naszym wariantem (sklep pokazuje nasz wzór).
   supplier.other_design=!listingOurs&&listingModel;
   if(wholeListing&&(listingOurs||listingModel))supplier.listing_match={our_variant:listingOurs,note:wholeListing.note};
   // Trasy do pozostałych krajów produktu (odczyty tego szukania): brak trasy to uwaga dla operatorki i niższe miejsce w rankingu.
   supplier.market_routes=countries.all.filter(c=>c!==main).map(country=>{
    const call=live.find(c=>c.tool==='aliexpress_shipping'&&String(c.arguments.product_id)===productId&&String(c.arguments.sku_id)===skuId&&String(c.arguments.country??'PL')===country);
    const opts=Array.isArray(call?.result?.data)?call.result.data:[];
    return {country,state:!call?'unknown':call.result?.no_route?'no_route':opts.some((v:any)=>v.freightAmount!=null&&(v.errorCode==null||String(v.errorCode)==='0'))?'ok':'unknown',
     time:opts[0]?.estimatedDeliveryTime??null};
   });
   supplier.market_gaps=supplier.market_routes.filter((r:any)=>r.state==='no_route').length;
   const compared=appPhotoMatch||comparisons.some(c=>c.result?.result?.product_match===true);
   supplier.same_use_case=compared||comparisons.some(c=>c.tool==='compare_source_media'&&c.result?.review_version===SOURCE_COMPARISON_VERSION&&c.result?.result?.same_use_case===true);
   // Ofertę wskazaną przez operatorkę traktujemy jako potwierdzoną: to ona decyduje, co sprzedajemy.
   // Wariant wskazany przez operatorkę („Zmień wariant”) wiąże: inny SKU tej oferty nie jest jej wyborem.
   if(operatorOfferId&&productId===operatorOfferId&&(!operatorSku||skuId===operatorSku)){supplier.same_use_case=true;supplier.operator_confirmed=true;}
   if(supplier.exact_match===true&&!compared){supplier.exact_match=false;supplier.match_confidence='niepotwierdzone';supplier.missing_requirements.push(`Oferta ${productId}: brak pozytywnego porównania rzeczywistych zdjęć źródłowego produktu i wybranego SKU.`);}
   // Porównanie zdjęcia TEGO SKU z produktem dało product_match=true, a agent wpisał exact_match=false —
   // dowód z porównania wygrywa.
   const skuPhotoIds=variant?.imageUrl?productAssets.filter(a=>[a.source_url,...(a.metadata?.source_urls??[])].includes(variant.imageUrl)).map(a=>a.id):[];
   if(supplier.exact_match!==true&&(appPhotoMatch||comparisons.some(c=>c.result?.result?.product_match===true&&skuPhotoIds.some(id=>observed(c,id))))){supplier.exact_match=true;supplier.match_confidence=supplier.match_confidence??'porównanie zdjęcia SKU';}
   // Dokładny produkt ze zdjęcia operatorki albo jej link nie odpada na terminie dostawy — termin i słabe opinie oznaczamy na czerwono,
   // decyduje operatorka.
   // Tak było przy dekoracji ściennej: API AliExpress podało samo „90” dla każdego magazynu, a strona oferty „Dostawa: 7–13 lis”.
   supplier.red_flags=[];
   const operatorPhoto=productAssets.some(a=>a.kind==='source'&&a.metadata?.manual_upload===true&&String(a.mime_type).startsWith('image/'));
   supplier.photo_exact=supplier.exact_match===true&&operatorPhoto;
   // Dokładny produkt nie odpada na dostawie — trafia do potwierdzenia przez operatora.
   // „90” bez jednostki (AliExpress Choice w starym zapytaniu o fracht) to brak terminu w API, nie długa dostawa: taka oferta
   // też nie odpada, tylko idzie na czerwono.
   const unknownDays=usableShipping.filter((v:any)=>deliveryDays(v.estimatedDeliveryTime).max_days==null);
   if(supplier.delivery_rule_rejected&&(supplier.operator_confirmed||supplier.exact_match===true||unknownDays.length)){
    const own=supplier.operator_confirmed||supplier.exact_match===true;
    supplier.delivery_rule_rejected=false;supplier.source_evidence.shipping_options=own?usableShipping:unknownDays;
    supplier.missing_requirements=supplier.missing_requirements.filter((m:string)=>!m.includes('sklep przyjmuje dostawę najdłużej'));
    supplier.red_flags.push(deliveryFlag(own?usableShipping:unknownDays));
   }
   // Znany termin ponad 14 dni do 90 (przechodzi sam): uwaga etapu i powód przy pozostałych ofertach jak dotąd —
   // nie zastrzeżenie wybranej oferty (knownLongDeliveryFlag niżej i w panelu).
   else if(!supplier.delivery_rule_rejected&&usableShipping.length&&!ruleShipping.length)supplier.red_flags.push(deliveryFlag(supplier.operator_confirmed||supplier.exact_match===true?usableShipping:acceptedShipping));
   // Dokładny produkt i oferta operatorki wybierają spośród wszystkich opcji (reasonableShipping) — nie tylko tych do 14 dni, bo wtedy
   // jedyną bywała droga opcja Premium. Zamiennik tylko z opcji ze znanym terminem do 90 dni.
   if(supplier.operator_confirmed||supplier.exact_match===true)supplier.source_evidence.shipping_options=usableShipping;
   supplier.delivery_confirmed=ruleShipping.length>0;
   // Potwierdzona dostawa ponad 14 dni (nie „90”) — w rankingu za ofertami z tym produktem w 14 dniach (preferencja, nie odrzucenie).
   supplier.delivery_long=!supplier.delivery_confirmed&&!unknownDays.length&&usableShipping.length>0;
  }
  // Porównanie ofert w złotych po kursie NBP: cena bywa w USD, a płatna wysyłka w CNY — bez przeliczenia
  // taka oferta wypadała z porównania po cichu. Bez kursu zostaje porównanie w jednej walucie jak dotąd.
  const codes=new Set(list.flatMap((x:any)=>[x.source_evidence?.variant?.currency,...(x.source_evidence?.shipping_options??[]).filter((v:any)=>Number(v.freightAmount)!==0).map((v:any)=>v.freightCurrency)]).filter(Boolean).map((c:any)=>String(c).toUpperCase()));
  // Kurs potrzebny zawsze, gdy jest płatna wysyłka: wybór wysyłki porównuje koszty w złotych (opcje Choice z freight.query są w USD,
  // pozostałe bywają w CNY).
  let fx=codes.size>1||list.some((x:any)=>(x.source_evidence?.shipping_options??[]).some((v:any)=>Number(v.freightAmount)>0))?await nbpRates().catch(()=>null):null;
  const toPln=(value:unknown,currency:unknown)=>plnConverter(fx)(value,currency);
  const priced=list.flatMap((supplier:any)=>{const variant=supplier.source_evidence.variant;const price=Number(variant?.offerSalePrice);
   const converted=fx?supplier.source_evidence.shipping_options.filter((v:any)=>toPln(v.freightAmount,v.freightCurrency)!=null):[];
   const same=converted.length&&toPln(price,variant?.currency)!=null?converted:supplier.source_evidence.shipping_options.filter((v:any)=>v.freightCurrency===variant?.currency||Number(v.freightAmount)===0);
   // Oferty z linku operatorki nie porównujemy z innymi, więc dostawa w innej walucie (AliExpress bywa podaje ją w CNY) wystarcza — bez sumy.
   // Tak samo dokładny produkt ze zdjęcia operatorki (np. cena w USD, wysyłka w CNY).
   const shipping=same.length?same:supplier.operator_confirmed===true||supplier.photo_exact===true?supplier.source_evidence.shipping_options:[];
   if((supplier.exact_match!==true&&supplier.same_use_case!==true)||supplier.sold_out||variant?.offerSalePrice==null||!Number.isFinite(price)||price<0||!variant?.currency||!shipping.length)return [];
   // Rozsądna wysyłka: koszt w złotych z dopłatą za termin ponad 14 dni, do 30 dni (wcześniej zawsze najszybsza).
   const cheapest=reasonableShipping<any>(shipping,v=>toPln(v.freightAmount,v.freightCurrency))!;const freight=Number(cheapest.freightAmount);
   const days=deliveryDays(cheapest.estimatedDeliveryTime).max_days;
   // Ranking jak przy ręcznym wyborze: wybrana wysyłka ponad 14 dni (nie „90”) przegrywa z tym samym produktem w 14 dniach — ale drogą
   // wysyłką rankOffers przesuwa niżej (shipping_score), więc droga opcja Premium nie wygrywa samym terminem.
   supplier.shipping_days=days;supplier.delivery_confirmed=days!=null&&days<=DELIVERY_RULE.max_days;supplier.delivery_long=days!=null&&days>DELIVERY_RULE.max_days;
   const fcur=String(cheapest.freightCurrency??variant.currency);const pricePln=toPln(price,variant.currency),freightPln=toPln(freight,fcur);
   supplier.price=price;supplier.currency=variant.currency;supplier.shipping_cost=freight;supplier.shipping_service=cheapest.serviceName;
   supplier.shipping_currency=freight===0?variant.currency:fcur;supplier.total_unknown=freight!==0&&fcur!==variant.currency;
   supplier.total_pln=pricePln!=null&&freightPln!=null?Math.round((pricePln+freightPln)*100)/100:null;
   // Do porównania aukcji z tym samym produktem: cena z wysyłką w złotych plus dopłata za jej termin (rankOffers).
   supplier.shipping_score=pricePln!=null&&freightPln!=null?Math.round(shippingScore(cheapest,pricePln+freightPln)*100)/100:null;
   supplier.total_price=supplier.total_unknown?price:price+freight;
   if(supplier.total_unknown&&supplier.total_pln==null)base.warnings.push(`Dostawa podana w ${fcur} (${freight}), a cena produktu w ${variant.currency} — łącznej ceny nie przeliczono.`);
   return [supplier];});
  const exact=priced.filter((s:any)=>s.exact_match===true);const mine=priced.filter((s:any)=>s.operator_confirmed===true);
  // Przy linku operatorki wybieramy wyłącznie jej ofertę: gdy odpada, etap mówi czemu, zamiast podsuwać inny produkt.
  const eligible=operatorOfferId?mine:mine.length?mine:exact.length?exact:priced;
  // Powody wskazanego wariantu — powody innych wariantów tej aukcji nie są powodami odrzucenia linku. Gdy agent nie zwrócił
  // wskazanego SKU, z innych wariantów zostaje tylko powód całej aukcji: inaczej ponawianie uznałoby link za niezdatny (auto-recovery).
  const hers=list.filter((x:any)=>String(x.product_id)===operatorOfferId);const hersSku=operatorSku?hers.filter((x:any)=>String(x.sku_id??'')===operatorSku):hers;
  const hersWhy=hersSku.length?hersSku.flatMap((x:any)=>x.missing_requirements??[]):[...new Set(hers.flatMap((x:any)=>(x.missing_requirements??[]).filter((m:string)=>/aukcja zniknęła/.test(m))))];
  const hersNone=operatorSku&&hers.length?`agent nie zwrócił wskazanego wariantu (SKU ${operatorSku}) w suppliers.`:'agent jej nie zwrócił w suppliers.';
  if(operatorOfferId&&!mine.length)missing.push(`Oferta wskazana przez operatorkę (${operatorOfferId}) nie przeszła sprawdzenia: ${hersWhy.join(' ')||hersNone} Innej oferty nie wybieramy za Ciebie — weź jedną z listy albo wklej inny link.`);
  // Wszystkie kwoty w złotych — oferty w różnych walutach są porównywalne.
  const inPln=eligible.length>0&&eligible.every((s:any)=>s.total_pln!=null);
  if(inPln)for(const o of eligible)o.total_price=o.total_pln;
  const currencies=new Set(inPln?['PLN']:eligible.map((s:any)=>s.currency));
  // Wskazanie agenta zapisujemy przy pierwszym odbiorze — recommended_supplier_url dostaje wybraną ofertę, a rewalidacja musi znać wybór agenta.
  const agentUrl=String(base.agent_recommended_supplier_url??base.recommended_supplier_url??'');base.agent_recommended_supplier_url=agentUrl||null;
  const agentProductId=agentUrl.match(/\/item\/(\d+)/)?.[1]??null;
  let chosen=currencies.size===1?chooseOffer(eligible,agentProductId):null;
  // Zdjęcie od operatorki pokazuje konkretny produkt: szukamy dokładnie jego, bez zamienników o innym wyglądzie.
  // Zamiennik przechodzi tylko, gdy operatorka sama go wskaże („Ustaw jako dostawcę”, wklejony link).
  const uploads=productAssets.filter(a=>a.kind==='source'&&a.metadata?.manual_upload===true&&String(a.mime_type).startsWith('image/'));
  if(chosen&&chosen.exact_match!==true&&chosen.operator_confirmed!==true&&uploads.length){
   const searches=toolCalls.filter(c=>c.session_id===session.id&&c.tool==='aliexpress_image_search'&&uploads.some(a=>a.id===c.arguments?.asset_id));
   const closest=[...new Map(searches.flatMap(c=>c.result?.data?.products??[]).filter((p:any)=>p?.url).map((p:any)=>[p.skuId?`${p.url}?skuId=${p.skuId}`:String(p.url),String(p.title??'').slice(0,90)])).entries()].slice(0,5);
   // Gdy dokładnego produktu naprawdę nie ma, zamiennik idzie do niej do zatwierdzenia (base.proposals), nie sam.
   missing.push(`Na zdjęciu operatorki jest konkretny produkt, a wybrana oferta ${chosen.url} wygląda inaczej — zamiennik czeka na zatwierdzenie operatorki. `
    +(searches.length?'':`Uruchom aliexpress_image_search z asset_id ${uploads.map(a=>a.id).join(' lub ')}. `)
    +'Szukaj dalej dokładnie produktu ze zdjęcia albo tego samego modelu w innym kolorze (wyszukiwanie obrazem na każdym zdjęciu i frazy z jego wyróżnikami). Dokładny produkt bierz także przy słabych opiniach i dłuższej dostawie; gdy go nie ma, zakończ z najbliższym zamiennikiem w suppliers — aplikacja pokaże go operatorce.'
    +(closest.length?' Najbliższe wyniki wyszukiwania po zdjęciu: '+closest.map(([url,title])=>`${title} (${url})`).join('; ')+'.':''));
   chosen=null;
  }
  const agentPick=agentProductId?eligible.find((s:any)=>String(s.product_id)===agentProductId):undefined;
  if(chosen&&agentPick&&String(chosen.product_id)!==agentProductId)base.warnings.push(agentPick.low_stock&&!chosen.low_stock?`Agent wskazał ofertę ${agentProductId}, ale jej wariant ma tylko ${agentPick.stock} szt. — wybrano ${chosen.product_id} z większym stanem.`:`Agent wskazał ofertę ${agentProductId}, ale wybrano ${chosen.product_id} — aukcja z wyraźnie większą liczbą zamówień.`);
  // Aplikacja potwierdziła na zdjęciu wariant z wyszukiwania obrazem (photo_check), a nie ma go wśród dokładnych ofert — agent ma go
  // sprawdzić i zwrócić, zamiast uznać „inny wzór” bez obejrzenia zdjęć.
  // Bez aukcji, o których już wiadomo, że nie dowożą do kraju głównego.
  const missedPhoto=uploads.length&&chosen?.exact_match!==true?photoCheckedMatches(toolCalls).filter((p:any)=>!priced.some((s:any)=>String(s.product_id)===String(p.productId)&&s.exact_match===true)&&!list.some((s:any)=>String(s.product_id)===String(p.productId)&&s.no_route)&&!((m:any)=>m&&(!m.same_product||m.gone))(listing.get(String(p.productId)))):[];
  if(missedPhoto.length)missing.push(`Aplikacja porównała zdjęcie operatorki z wariantami z wyszukiwania obrazem: ten sam produkt to ${missedPhoto.slice(0,3).map((p:any)=>`${String(p.title??'').slice(0,70)} (${p.url}?skuId=${p.skuId})`).join('; ')}. Sprawdź tę ofertę z tym SKU (aliexpress_variants, aliexpress_shipping, archive_aliexpress_product) i zwróć ją w suppliers z exact_match=true — tytuł oferty bywa mylący, decyduje zdjęcie wariantu.`);
  if(reviewSuppliersOnly)chosen=null;
  base.recommended_supplier_url=chosen?.url??null;
  let archive=chosen?toolCalls.find(c=>c.tool==='archive_aliexpress_product'&&String(c.arguments.product_id)===String(chosen.product_id)&&String(c.arguments.sku_id)===String(chosen.sku_id))?.result:null;
  // Archiwum gotowe także wtedy, gdy brakuje wyłącznie plików niedostępnych na stałe (zapis sprzed tej zasady też).
  // Zapis sprzed tej zasady: wariant bez własnego zdjęcia nie miał wskazanego zdjęcia produktu — bierzemy główne zdjęcie oferty.
  if(archive&&!archive.selected_image_asset_id&&!archive.variant?.imageUrl&&Array.isArray(archive.assets)){
   const main=archive.details?.imageUrls?.[0];const first=archive.assets.find((a:any)=>String(a.mime_type).startsWith('image/')&&(!main||[a.source_url,...(a.metadata?.source_urls??[])].includes(main)))??archive.assets.find((a:any)=>String(a.mime_type).startsWith('image/'));
   if(first)archive={...archive,selected_image_asset_id:first.id,ready:archive.ready||(archive.missing_assets??[]).length===0};
  }
  const archiveReady=(a:any)=>!!a&&(a.ready===true||(!!a.selected_image_asset_id&&Number(a.image_count)>0&&(a.missing_assets??[]).every((m:any)=>permanentlyUnavailable(String(m?.error??'')))));
  if(chosen&&archiveReady(archive)){
   const extraDetails=toolCalls.filter(c=>c.tool==='aliexpress_product_details'&&String(c.arguments.product_id)===String(chosen.product_id)&&String(c.result?.data?.productId)===String(chosen.product_id)).map(c=>c.result.data);
   const details={...archive.details,imageUrls:[...new Set([...(archive.details?.imageUrls??[]),...extraDetails.flatMap(d=>d.imageUrls??[])])],videoUrls:[...new Set([...(archive.details?.videoUrls??[]),...extraDetails.flatMap(d=>d.videoUrls??[])])]};
   const urls=[...new Set([...(archive.assets??[]).flatMap((a:any)=>[a.source_url,...(a.metadata?.source_urls??[])]).filter(Boolean),...aliExpressMediaUrls(details,archive.variant),...extraDetails.flatMap(d=>aliExpressMediaUrls(d,archive.variant))])];
   const media=productAssets.filter(a=>a.kind==='source'&&/^(image|video)\//.test(a.mime_type)&&[a.source_url,...(a.metadata?.source_urls??[])].some(url=>urls.includes(url)));
   // Pliki niedostępne na stałe (np. adres strony odtwarzacza zamiast filmu) nie blokują dostawcy — tylko uwaga.
   const failedMedia=(await baza().query("SELECT arguments->>'url' AS url,error FROM app_calls WHERE session_id=$1 AND tool='archive_media' AND status='failed'",[session.id])).rows;
   const unavailable=new Map<string,string>([...[...(archive.unavailable_assets??[]),...(archive.missing_assets??[]).filter((m:any)=>permanentlyUnavailable(String(m?.error??'')))].map((m:any)=>[m.url,m.error] as [string,string]),...failedMedia.filter(m=>permanentlyUnavailable(String(m.error??''))).map(m=>[m.url,m.error] as [string,string])]);
   const absent=urls.filter(url=>!unavailable.has(url)&&!media.some(a=>[a.source_url,...(a.metadata?.source_urls??[])].includes(url)));
   for(const [url,error] of unavailable)if(urls.includes(url))base.warnings.push(`Pominięto plik niedostępny do pobrania: ${url} (${String(error).slice(0,160)})`);
   const detailsAsset=await saveAsset(session.product_id,session.id,{bytes:JSON.stringify(details,null,2),name:`aliexpress-${chosen.product_id}-${chosen.sku_id}-complete.json`,mimeType:'application/json',kind:'document',metadata:{supplier_product_id:String(chosen.product_id),supplier_sku_id:String(chosen.sku_id),source:'AliExpress API',authoritative_product:true}});
   archive={...archive,details,details_asset_id:detailsAsset.id,assets:media.map(a=>publicAsset(a)),unavailable_assets:[...unavailable].map(([url,error])=>({url,error})),available_media_count:urls.length,image_count:media.filter(a=>a.mime_type.startsWith('image/')).length,video_count:media.filter(a=>a.mime_type.startsWith('video/')).length,ready:absent.length===0,missing_assets:absent.map(url=>({url,error:'Nowsze dane AliExpress udostępniają ten plik, ale nie został jeszcze pobrany.'}))};
   if(absent.length)missing.push('Pobierz dodatkowe multimedia wybranego produktu przez archive_media: '+absent.join(', '));
  }
  // Akceptacja niezgodności przez operatorkę przeżywa rewalidację tej samej oferty.
 const accepted=(base.selected_product as any)?.red_flags_accepted??null;const acceptedUrl=(base.selected_product as any)?.url??null;
 // Wysyłka zatwierdzona przez operatorkę zostaje przy rewalidacji tego samego SKU.
 const prevChoice=(base.selected_product as any)?.shipping_choice??null,prevSku=String((base.selected_product as any)?.sku_id??'');
 base.selected_product=null;
  if(chosen&&archive?.ready===true){
   const mediaIds=(archive.assets??[]).map((a:any)=>a.id);
   for(const id of mediaIds)await verifyAsset(id,'source');
   await verifyAsset(archive.details_asset_id,'document');
   // Wariant ze stanem i chwila odczytu z tego szukania — archiwum mediów bywa z wcześniejszej próby, a jego wariant ma stary stan.
   const freshRead=live.find(c=>c.id===chosen.source_evidence.variant_call_id);
   base.selected_product={...archive,variant:{...(archive.variant??{}),...(chosen.source_evidence.variant??{})},checked_at:freshRead?new Date(freshRead.finished_at??freshRead.created_at).toISOString():archive.checked_at,mode:chosen.exact_match===true?'exact':chosen.operator_confirmed?'operator_choice':'same_use_replacement',operator_confirmed:chosen.operator_confirmed===true,url:chosen.url,price:chosen.price,currency:chosen.currency,shipping_cost:chosen.shipping_cost,shipping_service:chosen.shipping_service,shipping_currency:chosen.shipping_currency??chosen.currency,total_unknown:chosen.total_unknown===true,shipping_options:chosen.source_evidence.shipping_options,shipping_all:chosen.usable_shipping??chosen.source_evidence.shipping_options,source_evidence:chosen.source_evidence,original_is_different_product:chosen.exact_match!==true&&chosen.operator_confirmed!==true,source_role:chosen.exact_match===true||chosen.operator_confirmed?'matching_reference':'different_product_inspiration'};
  }else if(chosen)missing.push('Wybrany produkt wymaga archive_aliexpress_product: pełnych danych i wszystkich dostępnych multimediów rzeczywistego SKU.');
  if(currencies.size>1)missing.push('Oferty są w różnych walutach; nie potwierdzono najniższej łącznej ceny.');
  // Konkretny powód dla agenta zamiast samego „nie potwierdzono” (wyprzedany wariant, odczyt tylko z poprzedniego szukania).
  if(!chosen)missing.push(...[...new Set(list.flatMap((x:any)=>(x.missing_requirements??[]).filter((m:string)=>/ma 0 sztuk|nie jest teraz sprzedawany|tylko w poprzednim szukaniu/.test(m))))].slice(0,4) as string[]);
  if(!chosen)missing.push('Nie potwierdzono produktu o tym samym zastosowaniu z ceną i dostawą.');
  if(!chosen&&list.some((s:any)=>s.delivery_rule_rejected))missing.push(`Odrzucono zamienniki z dostawą ${doKraju(main)} dłuższą niż ${DELIVERY_ACCEPT_MAX_DAYS} dni — szukaj oferty z szybszą dostawą, np. z magazynu w Europie.`);
  // Ten sam produkt jest, ale nie dojeżdża do kraju głównego — mówimy to wprost, zamiast „nie potwierdzono”.
  if(!chosen&&list.some((s:any)=>s.no_route))missing.push(`Aukcje z tym produktem, które nie wysyłają ${doKraju(main)}: ${list.filter((s:any)=>s.no_route).map((s:any)=>`${s.product_id} (magazyn ${s.no_route.ship_from||'?'})`).slice(0,4).join(', ')} — szukaj tej samej rzeczy z magazynu, który dowozi ${doKraju(main)} (zwykle Chiny).`);
  // Oferty, które nie zostały wybrane, idą do operatorki z powodem — zatwierdza („Biorę tę ofertę”) albo odrzuca.
  if(!chosen&&!fx)fx=await nbpRates().catch(()=>null);
  // Kilka najlepszych sprawdzonych ofert zawsze, nie tylko bez wyboru, a jedna z nich polecana przez agenta.
  // Wybrana zostaje ustawiona (nic nie czeka), inną bierze się jednym
  // kliknięciem. Po „Biorę tę ofertę” lista z poprzedniego wyboru zostaje, z nowym znacznikiem wybranej.
  // Przy ofercie wziętej przez operatorkę „polecana przez agenta” zostaje z poprzedniej listy.
  const marks={recommended:operatorOfferId?null:agentProductId,selected:chosen?{product_id:String(chosen.product_id),sku_id:String(chosen.sku_id??'')}:null};
  const priorProposals=operatorOfferId?((session.input?.previous?.supplier?.proposals??[]) as any[]).filter(p=>p&&!p.rejected_at):[];
  const fresh=supplierProposals(list,toolCalls,uploads.length>0,toPln,marks);
  // Link operatorki odpadł: świeże oferty — jej link z powodem i nowo znalezione — przed listą
  // z poprzedniego szukania, żeby było widać, czemu jej oferta nie przeszła.
  base.proposals=!priorProposals.length?fresh:chosen?mergeProposals(priorProposals,fresh,marks.selected)
   :[...fresh,...priorProposals.filter(p=>!fresh.some((f:any)=>String(f.product_id)===String(p.product_id)))].slice(0,5);
  if(reviewSuppliersOnly&&(base.proposals as any[]).length){
   const generic=missing.indexOf('Nie potwierdzono produktu o tym samym zastosowaniu z ceną i dostawą.');if(generic>=0)missing.splice(generic,1);
   missing.push('Sprawdzone oferty czekają na Twój wybór.');
  }
  if(chosen){
   const warning=reputationWarning(chosen.reputation);if(warning)base.warnings.push(warning);
   // Mało sztuk, a innej aukcji z tym produktem i większym stanem nie ma: operatorka decyduje. Wariant wskazany
   // przez operatorkę — tylko uwaga, bo wybrała go sama.
   if(chosen.low_stock){const text=`Mało sztuk: wybrany wariant ma ${chosen.stock} szt. na AliExpress (mniej niż ${LOW_STOCK}) — w tym szukaniu nie znaleziono innej aukcji z tym produktem i większym stanem.`;
    if(chosen.operator_confirmed)base.warnings.push(text);else (chosen.red_flags??=[]).push(text);}
   // Ten sam model w innym wzorze (compare_listing), bo aukcji z naszym wariantem nie ma
   // (model bywa myli inny produkt z „tym samym modelem w innym wzorze”): decyduje operatorka.
   if(chosen.other_design&&!chosen.operator_confirmed)(chosen.red_flags??=[]).push(`Inny wzór niż nasz: aplikacja uznała tę aukcję za ten sam model, ale nie ma w niej naszego wariantu${chosen.listing_match?.note?` (${String(chosen.listing_match.note).slice(0,200)})`:''}. Sprawdź zdjęcia przed akceptacją.`);
   // Znany termin ponad 14 dni nie jest zastrzeżeniem wybranej oferty (shared/offer-flags.ts) — zostaje uwagą etapu.
   const redFlags=[...(chosen.red_flags??[]).filter((f:string)=>!knownLongDeliveryFlag(f)),...(warning&&(chosen.operator_confirmed||chosen.exact_match===true)?[warning]:[])];base.warnings.push(...(chosen.red_flags??[]));
   const allVariants=(live.find(c=>c.tool==='aliexpress_variants'&&String(c.arguments.product_id)===String(chosen.product_id))??live.find(c=>c.id===chosen.source_evidence.variant_call_id))?.result?.data?.variants??[];
   // Część zamiast całego produktu — chyba że operatorka sama wskazała ten wariant.
   const part=operatorSku&&String(chosen.sku_id)===operatorSku?null:partVariantWarning(chosen.source_evidence?.variant,allVariants,String(chosen.sku_id));
   if(part)base.warnings.push(part);
   const gaps=(chosen.market_routes??[]).filter((r:any)=>r.state==='no_route').map((r:any)=>r.country);
   if(gaps.length)base.warnings.push(`Wybrana oferta nie wysyła ${gaps.map(doKraju).join(', ')} — w tych krajach sklep nie sprzeda tego wariantu, dopóki nie znajdziemy innej aukcji.`);
   if(base.selected_product)Object.assign(base.selected_product as any,{market_routes:[{country:main,state:'ok'},...(chosen.market_routes??[])],listing_match:chosen.listing_match??null});
   if(base.selected_product)Object.assign(base.selected_product as any,{reputation:chosen.reputation,part_warning:part,red_flags:redFlags,red_flags_accepted:accepted&&acceptedUrl===chosen.url?accepted:null,variants:allVariants.map((v:any)=>({skuId:String(v.skuId),label:v.label??v.skuAttr??null,offerSalePrice:v.offerSalePrice??null,currency:v.currency??null,imageUrl:v.imageUrl??null,saleable:v.saleable??null,stock:v.stock??null}))});
   // Wybór wysyłki: płatna szybsza od darmowej — decyduje operatorka; inaczej rozsądna.
   if(base.selected_product)base.selected_product=applyShippingChoice(base.selected_product,String(chosen.sku_id)===prevSku?prevChoice:null,toPln);
  }
  if((base.selected_product as any)?.original_is_different_product)base.warnings.push('Oryginalne zdjęcie pokazuje inny produkt i służy wyłącznie inspiracji. Sklep powstaje wokół wybranego produktu AliExpress.');
  break;
 }
 case 'research':{
  const docs=(base.documents??{}) as Record<string,any>;
  for(const key of ['analiza_asset_id','prompt_asset_id','raport_asset_id','awatar_asset_id','oferta_asset_id','przekonania_asset_id'])await verifyAsset(docs[key],'document');
  if(!base.key_facts||typeof base.key_facts!=='object'||Object.keys(base.key_facts).length<5)missing.push('Brak kluczowych faktów z researchu.');
  break;
 }
 case 'brand':{
  if(!base.name||!Array.isArray(base.colors)||!base.colors.length)missing.push('Brak nazwy lub palety marki.');
  if(base.brand_scope==='visual_v1'&&!VisualBrief.shape.palette.safeParse(base.palette).success)missing.push('Niekompletna paleta marki.');
  if(base.brand_scope!=='visual_v1'){if(!brandTypography(base.typography))missing.push('Niekompletna tożsamość marki.');requireArray('name_checks');}
  // Nowe warianty wymagają tylko prawdziwego pliku; stare wyniki zachowują zapisane oceny.
  for(const [key,reviewKey,label] of [['logo_mark_asset_id','logo_mark_review','Sam znak'],['logo_asset_id','logo_review','Logo z nazwą']] as const){
   await verifyAsset(base[key],'generated',/^image\//);
   if(typeof base[key]==='string')try{
    const logo=await getAsset(base[key],session.product_id);const reviewId=logo.metadata?.visual_review?.call_id;
    if(!await checkRealMedia(logo))missing.push(`${label}: brak poprawnego pliku obrazu.`);
    if(session.input.options?.brand_flow==='research_v2'&&base.logo_generation_mode==='variants_only')continue;
    const {rows}=await baza().query("SELECT c.result FROM app_calls c JOIN app_sessions s ON s.id=c.session_id WHERE c.id=$1 AND s.product_id=$2 AND c.tool='inspect_media' AND c.status='complete'",[reviewId??null,session.product_id]);
    const review=rows[0]?.result;const verdict=review?.result;
    const target=review&&await isInspectionTarget(review,logo.id,{getAsset:(id)=>getAsset(id,session.product_id)});
    if(!target||!review.observed?.some((item:any)=>item.asset_id===logo.id)||verdict?.publication_ready!==true||!Array.isArray(verdict.publication_issues)||verdict.publication_issues.length)missing.push(`${label}: wymaga poprawy lub zapisanej pozytywnej oceny.`);
    if(target)base[reviewKey]={product_match:verdict?.product_match??null,publication_ready:verdict?.publication_ready===true,publication_issues:verdict?.publication_issues??[]};
   }catch{missing.push(`${label}: nie można zweryfikować zapisanego pliku.`);}
  }
  if(Array.isArray(base.missing_requirements))missing.push(...base.missing_requirements);
  break;
 }
 case 'media':{
  // The controller recomputes completeness; old UUID-based requirements are
  // not carried forward after duplicate source resolutions have been grouped.
  base.missing_requirements=[];
  const store=await plannedStoreResult(session.input.previous?.store,session.product_id);
  const planned=Array.isArray(store?.assets)?store.assets:[];
  const items=requireArray('items');const mapped=new Set<string>();const outputIds=new Set<string>();
  for(const item of items){const before=missing.length;const sourceIds=[item.source_asset_id,...(Array.isArray(item.source_asset_ids)?item.source_asset_ids:[])].filter(Boolean);
   const sources=planned.filter((entry:any)=>[entry.asset_id??entry.source_asset_id,...(entry.source_asset_ids??[])].some(id=>sourceIds.includes(id)));
   if(sources.length>1)missing.push('Jeden własny plik nie zastępuje kilku odrębnych mediów produktu.');
   await verifyAsset(item.asset_id,'generated',/^(image|video)\//);if(outputIds.has(item.asset_id))missing.push('Ten sam plik został użyty jako kilka niezależnych materiałów.');outputIds.add(item.asset_id);
   try{const a=await getAsset(item.asset_id,session.product_id);missing.push(...await fidelityIssues(a));if(a.metadata?.purpose==='logo')missing.push('Logo nie zastępuje własnego medium produktu.');if(sources[0]?.mime_type?.startsWith('video/')&&!a.mime_type.startsWith('video/'))missing.push('Źródłowy film wymaga własnego filmu, zamiast statycznego obrazu.');if(!await checkRealMedia(a))missing.push(`Plik ${a.name} nie zawiera poprawnego obrazu lub filmu.`);}catch{}
   if(missing.length===before)for(const id of sourceIds)mapped.add(id);
  }
  let pending=0;
  for(const entry of planned){const ids=[entry.asset_id??entry.source_asset_id,...(entry.source_asset_ids??[])];if(ids.some(id=>mapped.has(id)))continue;pending++;}
  if(pending)missing.push(`Brakuje własnych odpowiedników ${pending} z ${planned.length} mediów produktu.`);
  if(!planned.length)missing.push('Nie zapisano istotnych materiałów ze sklepu.');
  base.completion={ready:planned.length-pending,total:planned.length};base.missing_assets=[...new Set(missing)];break;
 }
 case 'creatives':if(base.creative_flow==='copy_v1'){
  // Kopie obrazów i pełnych filmów; filmy wymagają manifestu oraz pełnego odbioru audio i lip-sync.
  const items=requireArray('creatives');const used=new Set<string>();
  for(const item of items){
   await verifyAsset(item.asset_id,'generated',item.media_type==='video'?/^video\//:/^image\//);if(used.has(item.asset_id))missing.push('Ten sam plik powtórzono jako dwie kopie.');used.add(item.asset_id);
   try{const a=await getAsset(item.asset_id,session.product_id);if(!await checkRealMedia(a))missing.push(`Kopia reklamy ${item.source_ad_id}: brak poprawnego obrazu lub filmu.`);if(!await checkRatio(a,item.format))missing.push(`Kopia reklamy ${item.source_ad_id}: plik nie ma formatu ${item.format}.`);for(const issue of await fidelityIssues(a))missing.push(`Kopia reklamy ${item.source_ad_id}: ${issue}`);}catch{}
  }
  missing.push(...(base.missing_requirements as string[]??[]));
  break;
 }else{
  const items=requireArray('creatives');const sourceAds=session.input.previous?.ads?.ads;const mappedAds=new Set<number>();if(Array.isArray(sourceAds)){for(const item of items){const source=sourceAds.find((a:any)=>Number(a.id)===Number(item.source_ad_id));if(!source||mappedAds.has(Number(item.source_ad_id)))missing.push('Każda reklama wymaga osobnej reklamy źródłowej konkurencji.');mappedAds.add(Number(item.source_ad_id));if(source){try{const file=await getAsset(item.asset_id,session.product_id);const isVideo=source.media_type==='video'||source.primary_media?.type==='video'||/\.(mp4|webm)(?:\?|$)/i.test(source.media_url??'');if(isVideo!==file.mime_type.startsWith('video/'))missing.push('Format reklamy musi odpowiadać reklamie źródłowej konkurencji.');}catch{}}}if(sourceAds.some((a:any)=>!mappedAds.has(Number(a.id))))missing.push('Brak odpowiednika reklamy konkurencji.');}if(items.length!==session.input.options.adCount)missing.push(`Przygotowano ${items.length} z ${session.input.options.adCount} kreacji.`);const used=new Set<string>();
  for(const item of items){const variants=[{format:item.format,asset_id:item.asset_id,subtitle_asset_id:item.subtitle_asset_id},...(Array.isArray(item.variants)?item.variants:[])].filter(v=>v.asset_id);
   if(!variants.length)missing.push(`Kreacja ${item.title??''} nie ma gotowego pliku.`);
   for(const format of (Array.isArray(sourceAds)?[sourceAds.find((a:any)=>Number(a.id)===Number(item.source_ad_id))?.format??'9:16']:session.input.options.formats??[]))if(!variants.some(v=>v.format===format))missing.push(`Kreacja ${item.title??''}: brak zamówionego formatu ${format}.`);
   for(const variant of variants){await verifyAsset(variant.asset_id,'generated',/^(image|video)\//);if(used.has(variant.asset_id))missing.push('Ten sam plik został powtórzony jako osobna kreacja lub format.');used.add(variant.asset_id);
    try{const a=await getAsset(variant.asset_id,session.product_id);if(!await checkRealMedia(a))missing.push(`Plik ${a.name} nie zawiera poprawnego obrazu lub filmu.`);if(a.metadata?.purpose==='logo')missing.push('Logo nie jest gotową kreacją reklamową.');if(!await checkRatio(a,variant.format))missing.push(`Plik ${a.name} nie potwierdza rzeczywistego formatu ${variant.format}.`);missing.push(...await fidelityIssues(a));if(a.mime_type.startsWith('video/'))await verifyAsset(variant.subtitle_asset_id,'document');}catch{}
   }
   if(Array.isArray(item.missing))missing.push(...item.missing);
  }break;
 }
 case 'own':{
  // Tłumaczenie 1:1 (own/translate.ts) podaje konkretne braki: odnawialne (auto-recovery wznawia pracę) albo kreacje do decyzji człowieka.
  if(session.input.options?.own_translate_policy){if(Array.isArray(base.missing_requirements))missing.push(...base.missing_requirements.map(String));break;}
  if(session.input.options?.own_flow==='brief_v2'&&base.incomplete===true)missing.push(session.input.options?.own_film_policy?'Nie wszystkie zamówione filmy powstały. Sprawdź błąd przy filmie; „Wznów” kontynuuje produkcję z zapisanych zleceń, bez ponownego kupowania gotowych ujęć.':fastOwnFlow(session)?'Nie wszystkie zamówione obrazy powstały. Zapisano gotowe reklamy; sprawdź błędy przy pozostałych.':'Nie wszystkie zamówione kreacje przeszły redakcję i kontrolę obrazu. Sprawdź błędy przy kreacjach.');
  break;
 }
 case 'page':{
  await verifyAsset(base.html_asset_id,'document',/^text\/html/);base.checkout_ready=false;base.page_mode=session.input.options?.pageMode==='preview'?'preview':'storefront';base.preview_url=typeof base.html_asset_id==='string'?`/api/assets/${base.html_asset_id}`:null;
  base.launch_requirements=[...PAGE_LAUNCH_REQUIREMENTS];base.product_media_ready=false;
  const launchOnly=new Set([...PAGE_LAUNCH_REQUIREMENTS,'Wymagana rzeczywista konfiguracja sprzedawcy, płatności, dostawy i dokumentów sklepu.']);
  base.missing_requirements=(Array.isArray(base.missing_requirements)?base.missing_requirements:[]).filter((item:any)=>base.page_mode!=='preview'||!launchOnly.has(item));
  if(!toolCalls.some(c=>c.tool==='build_page'&&c.result?.html_asset_id===base.html_asset_id))missing.push('Brak zakończonego build_page dla tego pliku strony.');
  try{
   const page=await getAsset(base.html_asset_id as string,session.product_id);const content=page.metadata?.content;
   const html=await readFile(page.absolutePath,'utf8');const $=loadHtml(html);
   if(!/<!doctype html>/i.test(html)||!/<\/html>\s*$/i.test(html)||$('html').attr('lang')!=='pl'||$('h1').length!==1||$('main section').length<4||!$('meta[name="viewport"]').length||!$('button.checkout-button[disabled]').length||page.metadata?.checkout_ready!==false||page.metadata?.preview!==true)missing.push('Plik nie zawiera kompletnego polskiego podglądu z wyłączonym zakupem.');
   if(!content?.hero_title||!Array.isArray(content.sections)||content.sections.length<3||content.sections.some((section:any)=>!section?.title?.trim()||!section?.body?.trim()))missing.push('Brak kompletnej treści wymaganych sekcji podglądu.');
   const usedIds=Array.isArray(page.metadata?.source_asset_ids)?page.metadata.source_asset_ids:[];const productIds=new Set([...(Array.isArray(content?.gallery_asset_ids)?content.gallery_asset_ids:[]),...(Array.isArray(content?.sections)?content.sections.map((s:any)=>s.asset_id).filter(Boolean):[])]);
   const logoId=content?.logo_asset_id??session.input.previous?.brand?.logo_asset_id;let productMedia=0;
   for(const id of usedIds){try{const a=await getAsset(id,session.product_id);if(a.kind!=='generated')throw new KnownToolError('Strona wskazuje cudzy materiał źródłowy.');if(id===logoId&&a.metadata?.purpose==='logo'&&!productIds.has(id))continue;if(a.metadata?.purpose==='logo')throw new KnownToolError('Logo nie zastępuje zdjęcia produktu.');await assertReviewedProductAsset(a,{productId:session.product_id,getAsset:(ref)=>getAsset(ref,session.product_id)});productMedia++;}catch(error){missing.push(error instanceof Error?error.message:String(error));}}
   base.product_media_ready=productMedia>0;if(!productMedia)missing.push(MISSING_PRODUCT_MEDIA);
  }catch(error){missing.push(`Nie można zweryfikować podglądu: ${error instanceof Error?error.message:String(error)}`);}
  if(base.page_mode!=='preview')missing.push(...PAGE_LAUNCH_REQUIREMENTS);
  missing.push(...(base.missing_requirements as string[]));break;
 }
 }
 base.warnings=[...new Set(base.warnings)];
 base.missing_requirements=[...new Set([...(Array.isArray(base.missing_requirements)?base.missing_requirements:[]),...missing])];
 return {result:base,status:missing.length?'partial':'completed'};
}
// „Sprawdź ponownie”: validateResult (odczyty plików, ffprobe, dziesiątki zapytań innymi połączeniami) szło w transakcji
// z blokadą sesji. Teraz sprawdzenie bez blokady, a pod blokadą te same warunki i ten sam zapisany wynik (odcisk) przed zapisem.
const REVALIDATE_SESSION="SELECT s.*,md5(jsonb_build_array(s.status,s.result)::text) AS result_fp FROM app_sessions s WHERE s.id=$1";
async function revalidationChecks(db:Db,session:any,id:string,reviewOnly:boolean){
 if(!session||!['supplier','store'].includes(session.stage)||!['completed','partial'].includes(session.status)||!session.result)throw new KnownToolError('Sprawdzenie wymaga zapisanego wyniku dostawcy albo sklepu konkurencji; nie zmienia trwającej sesji.');
 if(reviewOnly&&session.stage!=='supplier')throw new KnownToolError('Przegląd ofert dotyczy tylko dostawcy.');
 if(reviewOnly&&session.status==='completed')throw new KnownToolError('Ta sesja ma już wybranego dostawcę. Zapisane oferty przeglądamy w nieukończonym wyszukiwaniu.');
 if((await db.query("SELECT 1 FROM app_calls WHERE session_id=$1 AND paid=true AND status IN ('reserved','uncertain') LIMIT 1",[id])).rowCount)throw new KnownToolError('Najpierw uzgodnij trwającą lub nieznaną operację etapu.');
}
export async function revalidateSupplierSession(id:string,reviewOnly=false){
 const seen=(await baza().query(REVALIDATE_SESSION,[id])).rows[0];
 await revalidationChecks(baza(),seen,id,reviewOnly);
 const checked=await validateResult(seen,structuredClone(seen.result),reviewOnly);
 if(reviewOnly)for(const p of (checked.result.proposals as any[]??[])){const old=seen.result.proposals?.find((o:any)=>o.url===p.url&&String(o.sku_id)===String(p.sku_id));if(old?.rejected_at)p.rejected_at=old.rejected_at;}
 const db=await baza().connect();try{
  await db.query('BEGIN');
  const session=(await db.query(REVALIDATE_SESSION+' FOR NO KEY UPDATE OF s',[id])).rows[0];
  await revalidationChecks(db,session,id,reviewOnly);
  if(session.result_fp!==seen.result_fp)throw new KnownToolError('Wynik etapu zmienił się w trakcie sprawdzania. Kliknij „Sprawdź ponownie” jeszcze raz.');
  await db.query('UPDATE app_sessions SET result=$2,status=$3,message=$4,next_auto_retry_at=NULL,auto_recovery=NULL,updated_at=now() WHERE id=$1',[id,checked.result,checked.status,reviewOnly&&(checked.result.proposals as any[])?.length?'Sprawdzone oferty czekają na Twój wybór.':checked.status==='completed'?'Etap gotowy.':'Zachowano wynik i wskazane braki źródeł.']);
  await db.query('COMMIT');return {id,status:checked.status,product_ready:(checked.result.selected_product as any)?.ready===true};
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
/** Operatorka zatwierdza usługę wysyłki z listy oferty. Sklep czekający na ten wybór rusza w następnym takcie. */
export async function chooseSupplierShipping(productId:string,service:string){
 const s=(await baza().query("SELECT id,result FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result->'selected_product'->>'ready'='true' ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
 const sp=s?.result?.selected_product;if(!sp)throw new KnownToolError('Brak gotowej oferty AliExpress.');
 const next=applyShippingChoice(await supplierWithShipping(s.id,sp),{service,by:'operator',at:new Date().toISOString()});
 if(next.shipping_choice?.service!==service)throw new KnownToolError('Tej wysyłki nie ma już w ofercie. Odśwież dane oferty.');
 const saved=await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{selected_product}',$2::jsonb),updated_at=now() WHERE id=$1 AND result->'selected_product'=$3::jsonb",[s.id,JSON.stringify({...next,costs_pln:null}),JSON.stringify(sp)]);
 if(!saved.rowCount)throw new KnownToolError('Oferta zmieniła się podczas wyboru. Wczytaj aktualne opcje dostawy.');
 // Sklep czekający na ten wybór przestaje czekać od razu, jak przy
 // zatwierdzeniu ceny: znika SHIPPING_WAIT (store-runtime), a kolejka podejmuje budowę w swoim miejscu (updated_at bez zmian).
 // Gdyby wybór jednak nie wystarczył, kolejny takt sam wpisze oczekiwanie z powrotem.
 if(!next.shipping_choice_needed)await baza().query("UPDATE store_build_runs r SET error=NULL FROM store_build_drafts d WHERE d.id=r.draft_id AND d.product_id=$1 AND r.deleted_at IS NULL AND r.error LIKE 'Wysyłka czeka na Twój wybór%'",[productId]);
 return {shipping_service:next.shipping_service,shipping_cost:next.shipping_cost,shipping_currency:next.shipping_currency};
}
/**
 * „To ten sam produkt — zostaw research” (np. ten sam produkt u tego samego sprzedawcy, tańsza aukcja
 * z wysyłką w cenie). Zmiana linku AliExpress przy tym samym produkcie nie wymaga researchu od nowa: ostatni ukończony
 * research dostaje potwierdzenie dla bieżącej oferty (klucz produktu), bez nowego płatnego badania.
 */
export async function keepResearchForOffer(productId:string){
 const db=await baza().connect();try{
  await db.query('BEGIN');
  const current=(await db.query(`SELECT ${CURRENT_SUPPLIER_SQL} AS current`,[productId])).rows[0]?.current;
  if(current?.ready!==true||!current?.product_id)throw new KnownToolError('Najpierw ukończ dobór produktu AliExpress.');
  const research=(await db.query("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='research' AND status='completed' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1 FOR NO KEY UPDATE",[productId])).rows[0];
  if(!research)throw new KnownToolError('Brak ukończonego researchu do zachowania.');
  const mark={key:researchProductKey(current),product_id:String(current.product_id),sku_id:String(current.sku_id??''),url:current.url??null,at:new Date().toISOString()};
  await db.query("UPDATE app_sessions SET result=jsonb_set(result,'{same_product_as}',$2::jsonb),updated_at=now() WHERE id=$1",[research.id,JSON.stringify(mark)]);
  await db.query('COMMIT');return {research_session_id:research.id,same_product_as:mark};
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
/**
 * „Akceptuję — działamy dalej”: czerwone niezgodności dostawcy (opinie, dostawa) nigdy nie blokują
 * dalszych etapów; operatorka potwierdza je jednym kliknięciem i ramka przestaje być czerwona. Zapisujemy, które
 * niezgodności przyjęła — nowa niezgodność po zmianie oferty wraca na czerwono.
 */
export async function acceptSupplierFlags(productId:string,sessionId:string){
 const {rows}=await baza().query(`UPDATE app_sessions SET result=jsonb_set(result,'{selected_product,red_flags_accepted}',jsonb_build_object('at',now(),'flags',COALESCE(result->'selected_product'->'red_flags','[]'::jsonb))),updated_at=now()
  WHERE id=$1 AND product_id=$2 AND stage='supplier' AND status='completed' AND jsonb_typeof(result->'selected_product')='object' RETURNING result->'selected_product'->'red_flags_accepted' AS accepted`,[sessionId,productId]);
 if(!rows.length)throw new KnownToolError('Brak gotowego wyniku dostawcy do zaakceptowania. Odśwież stronę.');
 return {accepted:rows[0].accepted};
}
/** „Odrzuć” przy propozycji oferty. */
export async function rejectSupplierProposal(productId:string,sessionId:string,url:string){
 const row=(await baza().query("SELECT result FROM app_sessions WHERE id=$1 AND product_id=$2 AND stage='supplier' AND jsonb_typeof(result->'proposals')='array'",[sessionId,productId])).rows[0];
 const proposals=(row?.result?.proposals??[]) as any[];
 if(!proposals.some(p=>p.url===url))throw new KnownToolError('Tej propozycji już nie ma. Odśwież stronę.');
 if(proposals.some(p=>p.url===url&&p.selected))throw new KnownToolError('To jest wybrana oferta — weź inną, zamiast ją odrzucać.');
 const next=proposals.map(p=>p.url===url?{...p,rejected_at:new Date().toISOString()}:p);
 await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{proposals}',$3::jsonb),updated_at=now() WHERE id=$1 AND product_id=$2",[sessionId,productId,JSON.stringify(next)]);
 return {proposals:next};
}
/**
 * Dostawca z ofertą, ale bez zapisanych danych i zdjęć wybranego SKU: to darmowy krok, którego model czasem
 * nie wykonuje przed zakończeniem (oferta zostaje wtedy „częściowa”). Kontroler
 * robi go sam — archive_aliexpress_product dla wybranego SKU i archive_media dla dodatkowych plików oferty.
 */
export async function completeSupplierArchive(s:any,checked:any){
 const r=checked.result;const chosen=(r.suppliers??[]).find((x:any)=>x.url===r.recommended_supplier_url);
 if(!chosen?.product_id||!chosen?.sku_id)return false;
 const missing:string[]=(r.missing_requirements??[]).map(String);let acted=false;
 const run=async(tool:string,args:any)=>{try{await controllerCall(s,tool,args);acted=true;}catch(error){if(error instanceof StoppedSignal)throw error;}};
 if(missing.some(m=>m.startsWith('Wybrany produkt wymaga archive_aliexpress_product')))await run('archive_aliexpress_product',{product_id:String(chosen.product_id),sku_id:String(chosen.sku_id)});
 for(const m of missing.filter(m=>m.startsWith('Pobierz dodatkowe multimedia wybranego produktu przez archive_media: ')))
  for(const url of m.slice(m.indexOf(': ')+2).split(', ').filter(u=>/^https?:\/\//.test(u)).slice(0,20))await run('archive_media',{url,name:`aliexpress-${chosen.product_id}-dodatkowy`});
 return acted;
}
/**
 * Szukanie dostawcy kończone za wcześnie (suszarka do obuwia: wyszukiwanie po słowach dało kandydatki,
 * a model zakończył w kroku 11 z 24 bez porównania zdjęć i archiwum). Gdy wynik nie daje gotowego dostawcy, a zostały
 * kroki, kontroler odsyła model z listą braków — najwyżej 2 razy na sesję. Oferty z linku operatorki dokańcza sam.
 */
/** Model potrafi skończyć z „narzędzia AliExpress nie są dostępne”, nie wywoławszy żadnego. */
export const TOOL_PROTOCOL='Narzędzia z listy NARZĘDZIA są dostępne w tym etapie. Wywołujesz je odpowiedzią JSON: action = nazwa narzędzia, arguments_json = jego argumenty. Nie są to funkcje API modelu — ich brak wśród funkcji modelu NIE znaczy, że są niedostępne. Nie kończ etapu z powodu „braku narzędzi”.';
export async function supplierPushback(s:any,result:any){
 if(s.input?.options?.operator_offer||s.step>=s.max_steps-4)return false;
 // Najwyżej 2 odesłania bez postępu (bez żadnego wywołania narzędzia od poprzedniego) i 6 łącznie: dwa odesłania mogą
 // zużyć się na „nie mam narzędzi”, a agent, który potem już szuka, nie może skończyć przedwcześnie bez odesłania.
 const counts=(await baza().query(`SELECT count(*)::int AS total,count(*) FILTER (WHERE created_at>COALESCE((SELECT max(created_at) FROM app_calls WHERE session_id=$1 AND tool NOT IN ('validation','agent_step')),'-infinity'::timestamptz))::int AS since
  FROM app_calls WHERE session_id=$1 AND tool='validation' AND fingerprint LIKE 'supplier-pushback-%'`,[s.id])).rows[0];
 const prior=Number(counts.total);
 if(Number(counts.since)>=2||prior>=6)return false;
 let checked;try{checked=await validateResult(s,structuredClone(result));}catch{return false;}
 if(checked.status==='completed')return false;
 const missing=((checked.result.missing_requirements as any[])??[]).map(String).slice(0,6);
 const searched=Number((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool IN ('aliexpress_text_search','aliexpress_image_search','aliexpress_product_details','aliexpress_variants') AND status='complete'",[s.id])).rows[0].n)>0;
 const start=searched?'':`Nie wywołałeś jeszcze żadnego narzędzia AliExpress — są dostępne (${TOOL_PROTOCOL}). Zacznij teraz: action "aliexpress_text_search", arguments_json {"query":"<krótka angielska nazwa rodzaju produktu>","count":10}. `;
 const message=`Kontroler nie przyjął zakończenia — brak gotowego dostawcy: ${missing.join('; ')||'brak potwierdzonej oferty'}. Masz jeszcze ${s.max_steps-s.step} kroków. ${start}Zanim zakończysz: weź DOKŁADNY produkt z najlepszymi danymi (najpierw towar — wybrany wariant z co najmniej ${LOW_STOCK} sztukami, gdy jest taka aukcja; potem najwięcej zamówień, potem ocena; słabe opinie i termin „90” go nie wykluczają), a gdy go nie ma — najbliższy zamiennik o TYM SAMYM zastosowaniu, sprawdź jej SKU (aliexpress_variants), dostawę do PL (aliexpress_shipping), porównaj zdjęcie SKU ze zdjęciem produktu (compare_source_media) i zapisz ją (archive_aliexpress_product). Jeśli żadna znaleziona oferta nie pasuje, spróbuj aliexpress_text_search z inną frazą.`;
 await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'validation',$2,'{}','complete',$3,now())",[s.id,`supplier-pushback-${prior+1}`,{error:message}]);
 await baza().query("UPDATE app_sessions SET message=$2,updated_at=now() WHERE id=$1 AND status='running'",[s.id,'Wynik niekompletny — AI szuka dalej.']);
 return true;
}
async function finishResult(s:any,result:any){
 if(s.stage==='ads')result=mergeSavedInternet(result,s.input?.previous?.ads);
 // Agent konkurencji (competitor_v1) zebrał materiały internetowe w tej samej sesji — bez drugiego szukania.
 if(s.stage==='ads'&&s.input?.options?.ads_internet&&s.input.options.ads_flow!==COMPETITOR_FLOW){
  const prior=s.input?.previous?.ads??{};
  const keep=(prior.ads??[]).filter((a:any)=>a.source==='internet'||!(result.ads??[]).some((x:any)=>x.source!=='internet'));
  // „Pobierz pliki” z zapisanych linków nie szuka marki od nowa: ustalona konkurencja i jej reklamy zostają.
  const linksOnly=s.input.options.ads_gethookd===false&&(s.input.options.internet_links??[]).length>0;
  const carried=linksOnly?Object.fromEntries(['competitor','brand_id','brand_ids','ads_selection'].filter(k=>prior[k]!=null&&result[k]==null).map(k=>[k,prior[k]])):{};
  const checkpoint={...result,...carried,ads:[...new Map([...keep,...(result.ads??[])].map((a:any)=>[String(a.id),a])).values()],internet:prior.internet};
  await chainDeps.saveResultCheckpoint!(s,checkpoint);
  result=await collectInternetAds(s,chainDeps,checkpoint);
 }
 // Zapisy serwera przy wyborze dostawcy (odrzucone linki, archiwum) nie przychodzą od agenta — inaczej treść czytana przez agenta
 // mogłaby podrobić notkę „odrzucona oferta” z dowolnym linkiem albo ukryć oferty na liście.
 if(s.stage==='supplier')result=withoutServerSupplierKeys(result);
 let checked=await validateResult(s,structuredClone(result));
 if(s.stage==='supplier'&&checked.status!=='completed'&&await completeSupplierArchive(s,checked))checked=await validateResult(s,structuredClone(result));
 await baza().query("UPDATE app_sessions SET status=$2,result=$3,message=$4,finished_at=now(),updated_at=now(),lease_until=NULL WHERE id=$1 AND status='running'",[s.id,checked.status,checked.result,checked.status==='completed'?'Etap gotowy.':'Zapisano wynik częściowy. Sprawdź wskazane braki.']);}
export const KEPT_SUPPLIER_MESSAGE='Twój link nie nadaje się do zamówienia — dostawca bez zmian.';
/** Archiwum dostawcy poza etapem „supplier” (keepSupplierForOperatorLink): sprawdzenie linku operatorki, które odpadło przy gotowym
 *  dostawcy, i zastąpione nim nieudane próby po obecnym wyborze. Żadne miejsce czytające etap „supplier” go nie widzi; w bazie tylko
 *  zakończone (CHECK app_sessions_supplier_archive_done). */
export const SUPPLIER_ARCHIVE_STAGE='supplier_archive';
export const SUPERSEDED_MESSAGE='Zastąpione sprawdzeniem linku operatorki — dostawca bez zmian.';
/** Ile odrzuconych ofert (różnych aukcji i wariantów) zostaje przy obecnym wyborze (link_checks): panel ukrywa je na liście ofert. */
export const LINK_CHECKS_MAX=50;
/** Klucze wyniku dostawcy zapisywane wyłącznie przez serwer (keepSupplierForOperatorLink, pierwsza wersja). */
const SERVER_SUPPLIER_KEYS=['link_checks','operator_check','link_check','kept_supplier_from','kept_supplier_session_id','superseded_session_ids'];
export function withoutServerSupplierKeys(result:any){
 if(!result||typeof result!=='object'||Array.isArray(result))return result;
 const copy={...result};for(const k of SERVER_SUPPLIER_KEYS)delete copy[k];return copy;
}
/** Rozstrzygnięcie AliExpress o ofercie z linku, ustalone przez samą aplikację (operatorOfferProblem): całej aukcji albo wskazanego wariantu. */
export type LinkProblem={text:string;scope:'listing'|'variant'};
/**
 * Link operatorki odpadł, a produkt ma gotowego dostawcę: etap nie może zostać na „Częściowy wynik”, lista produktów
 * pisać „bez potwierdzonej oferty”, a przygotowanie sklepu stać, gdy dostawca jest wybrany. Tylko przy rozstrzygnięciu, które aplikacja sama odczytała z AliExpress dla dokładnie tej oferty i tego
 * wariantu (operatorOfferProblem, przed szukaniem) — wynik agenta i kontrola wyniku nigdy tu nie prowadzą (agent bywa sprawdza
 * inny wariant albo pustą listę bierze za usunięcie). Obecny wybór zostaje tą samą sesją (bez kopii: jedno źródło dla odświeżania oferty, akceptacji,
 * wyboru wysyłki i budowy sklepu) i dostaje operator_check z powodem; ta sesja i nieudane próby po obecnym wyborze (nieudane
 * szukanie, wcześniejsze złe linki — zastąpione tym działaniem operatorki) idą do archiwum dostawcy (SUPPLIER_ARCHIVE_STAGE), więc
 * etap pokazuje „Gotowe”, a stara porażka nie wznawia się sama. Jedna transakcja, obecny wybór i zastępowane próby zablokowane.
 * False — nic nie zmieniono (brak gotowego dostawcy, jego oferta niedostępna, problem dotyczy obecnego wyboru, sesja już nie trwa,
 * zastępowana próba ma nierozliczoną płatną operację). Obecny dostawca jak CURRENT_SUPPLIER_SQL: ostatnia ukończona sesja według
 * utworzenia; starsza gotowa nie wraca w jej miejsce.
 */
export async function keepSupplierForOperatorLink(s:any,problem:LinkProblem,record:any){
 const offer=s.input?.options?.operator_offer;const operatorId=String(offer?.product_id??'');if(!operatorId)return false;
 const db=await baza().connect();
 try{
  await db.query('BEGIN');
  // Najpierw sesja sprawdzenia (jak rezerwacja narzędzia): równoległa rezerwacja płatnej operacji kończy się przed decyzją albo czeka na nią.
  const self=(await db.query('SELECT status FROM app_sessions WHERE id=$1 FOR UPDATE',[s.id])).rows[0];
  if(self?.status!=='running'){await db.query('ROLLBACK');return false;}
  const cur=(await db.query(`SELECT id,result FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND status='completed' AND result IS NOT NULL AND id<>$2
   ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`,[s.product_id,s.id])).rows[0];
  if(!cur){await db.query('ROLLBACK');return false;}
  const sp=cur?.result?.selected_product;
  // Ta sama aukcja co obecny wybór: zostaje on tylko wtedy, gdy odpadł inny wskazany wariant, a nie cała aukcja ani ten sam SKU.
  const same=String(sp?.product_id??'')===operatorId&&!(problem.scope==='variant'&&!!offer.sku_id&&String(offer.sku_id)!==String(sp?.sku_id??''));
  if(sp?.ready!==true||offerState(sp)?.blocked||same){await db.query('ROLLBACK');return false;}
  const check={product_id:operatorId,sku_id:offer.sku_id?String(offer.sku_id):null,url:`https://www.aliexpress.com/item/${operatorId}.html`,problem:problem.text,scope:problem.scope,checked_at:new Date().toISOString(),session_id:s.id};
  // Próby po obecnym wyborze, które zasłaniałyby go w panelu i mogłyby wznowić się same; z nierozliczoną płatną operacją — bez zmian.
  const between=(await db.query(`SELECT id,status,message,EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=x.id AND c.paid AND c.status IN ('reserved','uncertain')) AS unsettled
   FROM app_sessions x WHERE product_id=$1 AND stage='supplier' AND id<>$2 AND created_at>=(SELECT created_at FROM app_sessions WHERE id=$3) AND id<>$3 FOR UPDATE`,[s.product_id,s.id,cur.id])).rows;
  // Także sama sesja sprawdzenia: z nierozliczoną operacją zostaje na etapie (jej odbiór i blokada następnego zlecenia działają dalej).
  const own=(await db.query("SELECT 1 FROM app_calls WHERE session_id=$1 AND status IN ('reserved','uncertain') LIMIT 1",[s.id])).rowCount;
  if(own||between.some((r:any)=>r.unsettled||['queued','running'].includes(r.status))){await db.query('ROLLBACK');return false;}
  const done=await db.query(`UPDATE app_sessions SET stage=$2,status='completed',result=$3,message=$4,finished_at=now(),updated_at=now(),lease_until=NULL WHERE id=$1 AND status='running'`,
   [s.id,SUPPLIER_ARCHIVE_STAGE,{...(record??{}),link_check:check,kept_supplier_session_id:cur.id,superseded_session_ids:between.map((r:any)=>r.id),
    superseded:between.map((r:any)=>({id:r.id,status:r.status,message:r.message??null}))},KEPT_SUPPLIER_MESSAGE]);
  if(!done.rowCount){await db.query('ROLLBACK');return false;}
  if(between.length)await db.query(`UPDATE app_sessions SET stage=$2,status=CASE WHEN status='completed' THEN status ELSE 'cancelled' END,message=$3,next_auto_retry_at=NULL,provider_retry_at=NULL,
   lease_until=NULL,finished_at=COALESCE(finished_at,now()),updated_at=now() WHERE id=ANY($1::uuid[])`,[between.map((r:any)=>r.id),SUPPLIER_ARCHIVE_STAGE,SUPERSEDED_MESSAGE]);
  // Tylko klucz link_checks (najnowsze pierwsze; ta sama aukcja i wariant raz — powtórzony link nie wypycha innych; do LINK_CHECKS_MAX):
  // równoległe odświeżenie oferty (selected_product) i akceptacje nie giną, a dawny operator_check kopii z pierwszej wersji zostaje
  // nietknięty (odcisk danych sklepu go liczy, link_checks — nie).
  await db.query(`UPDATE app_sessions SET result=jsonb_set(result,'{link_checks}',(SELECT COALESCE(jsonb_agg(e ORDER BY i),'[]'::jsonb)
   FROM jsonb_array_elements(jsonb_build_array($2::jsonb)||COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(result->'link_checks')='array' THEN result->'link_checks' ELSE '[]'::jsonb END) x
    WHERE NOT (x->>'product_id' IS NOT DISTINCT FROM $4 AND COALESCE(x->>'sku_id','')=COALESCE($5,''))),'[]'::jsonb)) WITH ORDINALITY t(e,i) WHERE i<=$3)) WHERE id=$1`,
   [cur.id,JSON.stringify(check),LINK_CHECKS_MAX,operatorId,check.sku_id]);
  await db.query('COMMIT');return true;
 }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}finally{db.release();}
}
async function execute(s:any,decision:z.infer<typeof Decision>){
 if(!allowed[s.stage as StageKey].includes(decision.action))throw new KnownToolError('Agent wybrał narzędzie niedozwolone w tym etapie.');
 const args=canonicalToolArgs(decision.action,JSON.parse(decision.arguments_json));
 await preflightMediaProductAssets(decision.action,args,{productId:s.product_id,getAsset:(id)=>getAsset(id,s.product_id)});
 const call=await reserve(s,decision.action,args);
 if(call.cached){if(call.status==='complete'||call.status==='failed')return;throw new Error('Nieznany wynik wcześniejszej operacji. Nie ponowiono płatnego wywołania.');}
 try{
  const ctx=toolContext(s,call);const result=researchToolDefinitions.some(t=>t.name===decision.action)?await executeResearchTool(decision.action,args,ctx,s):await executeMediaTool(decision.action,args,ctx);
  await complete(call,result);
 }catch(error){const known=error instanceof KnownToolError||error instanceof ZodError;await failCall(call,error,known||!call.paid);if(!known&&call.paid)throw error;}
}
// The download controller uses the same durable reservations and accounting as
// model tools. A lost paid response remains uncertain and is never repeated.
async function sourceCall(s:any,tool:string,args:any){
 const current=await getSession(s.id);if(current.status!=='running')throw new KnownToolError('Pobieranie zatrzymano.');
 const canonical=canonicalToolArgs(tool,args);const call=await reserve(current,tool,canonical);
 if(call.cached){if(call.status==='complete')return call.result;if(call.status==='failed')return null;throw new Error('Nieznany wynik wcześniejszej operacji. Nie ponowiono płatnego wywołania.');}
 try{const ctx={...toolContext(current,call),assertActive:async()=>{const latest=await getSession(s.id);if(latest.status!=='running'||new Date(latest.deadline_at).getTime()<Date.now())throw new KnownToolError('Pobieranie zatrzymano; zapisane pliki można wznowić.');}};const result=await executeResearchTool(tool,canonical,ctx,current);await complete(call,result);return result;}
 catch(error){await failCall(call,error,error instanceof KnownToolError||error instanceof ZodError||!call.paid);throw error;}
}
// Narzędzie wywołane przez kontroler researchu lub marki: ta sama rezerwacja, ten sam
// zapis kosztu i ta sama zasada co u agenta — nieznany wynik płatnej operacji nie wraca.
async function controllerCall(s:any,tool:string,args:any){
 const current=await getSession(s.id);if(current.status!=='running')throw new StoppedSignal('narzędzie '+tool);
 const canonical=canonicalToolArgs(tool,args);
 await preflightMediaProductAssets(tool,canonical,{productId:s.product_id,getAsset:(id)=>getAsset(id,s.product_id)});
 const call=await reserve(current,tool,canonical);
 if(call.cached){if(call.status==='complete')return call.result;if(call.status==='failed'){
   if(tool==='generate_image'&&s.input.options?.own_scene_recovery_policy===OPUS_SCENE_RECOVERY_POLICY)throw new KnownToolError(call.error??'Zapisane generowanie obrazu nie powiodło się.');
   return null;
  }throw new Error('Nieznany wynik wcześniejszej operacji. Nie ponowiono płatnego wywołania.');}
 try{const ctx=toolContext(current,call);const result=researchToolDefinitions.some(t=>t.name===tool)?await executeResearchTool(tool,canonical,ctx,current):await executeMediaTool(tool,canonical,ctx);await complete(call,result);return result;}
 catch(error){const known=error instanceof KnownToolError||error instanceof ZodError;await failCall(call,error,known||!call.paid);throw error;}
}
/** Zakończony przebieg środowiska, którego wyniku nie przyjmujemy: koszt jest znany, status failed. */
async function settleFailed(call:any,result:any,message:string){
 const cost=typeof result?.kosztUsd==='number'&&Number.isFinite(result.kosztUsd)&&result.kosztUsd>=0?result.kosztUsd:null;
 const db=await baza().connect();try{
  await db.query('BEGIN');await db.query('SELECT id FROM app_sessions WHERE id=$1 FOR UPDATE',[call.session_id]);
  const updated=await db.query("UPDATE app_calls SET status='failed',result=$2,cost_usd=$3,error=$4,finished_at=now() WHERE id=$1 AND status IN ('reserved','uncertain') RETURNING id",[call.id,result,cost,message]);
  if(updated.rowCount)await db.query('UPDATE app_sessions SET model_usd=model_usd+$2,unknown_cost=unknown_cost OR $3,updated_at=now() WHERE id=$1',[call.session_id,cost??0,cost===null]);
  await db.query('COMMIT');
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
const chainDeps:ChainDeps={
 reserve:(s,tool,args)=>reserve(s,tool,args),complete,failCall,settleFailed,
 discard:async(ids,message)=>{await baza().query("UPDATE app_calls SET status='failed',error=$2 WHERE id=ANY($1::uuid[]) AND status='complete'",[ids,message]);},
 checkpoint:async(call,data)=>{await baza().query("UPDATE app_calls SET provider_checkpoint=COALESCE(provider_checkpoint,'{}')||$2::jsonb WHERE id=$1",[call.id,JSON.stringify(data)]);},
 getSession,finishResult,
 saveResultCheckpoint:async(s,result)=>{await baza().query("UPDATE app_sessions SET result=$2,updated_at=now() WHERE id=$1 AND status='running' AND worker_id=$3",[s.id,result,workerId]);},
 progress:async(s,step,message)=>{await baza().query("UPDATE app_sessions SET step=GREATEST(step,$2),message=$3,updated_at=now() WHERE id=$1 AND status='running'",[s.id,step,message]);},
 toolCall:controllerCall,
 readAssetText:async(id,productId)=>readFile((await getAsset(id,productId)).absolutePath,'utf8'),
 assetInfo:async(id,productId)=>{const a=await getAsset(id,productId);return {id:a.id,mime_type:a.mime_type,size_bytes:a.size_bytes,kind:a.kind,name:a.name,metadata:a.metadata};},
 imagePreview:async(id,productId,side)=>{
  const a=await getAsset(id,productId);const dir=await mkdtemp(path.join(tmpdir(),'ai-logo-'));
  try{const out=path.join(dir,'logo.jpg');await promisify(execFile)('ffmpeg',['-y','-protocol_whitelist','file,pipe','-i',a.absolutePath,'-frames:v','1','-vf',inspectionFilter(side),'-q:v','3',out],{timeout:30000,maxBuffer:500000});return `data:image/jpeg;base64,${(await readFile(out)).toString('base64')}`;}
  finally{await rm(dir,{recursive:true,force:true});}
 },
 saveDocument:(s,name,markdown,metadata={})=>saveAsset(s.product_id,s.id,{bytes:markdown,name,mimeType:'text/markdown; charset=utf-8',kind:'document',metadata}),
 shuttingDown:()=>shuttingDown,
 sleep:(ms)=>new Promise(resolve=>setTimeout(resolve,ms)),
 fleet:{pytanie},
};
/** Po gotowym researchu (then_brand z przycisku „Zrób research”) marka rusza sama, z identyfikatorem żądania wyprowadzonym z sesji. */
// ── Etap jako jedna sesja agenta ─────────────────────────────────────────────
// Agent w środowisku wykonawczym woła narzędzia aplikacji przez MCP „aplikacja” (stage-mcp.ts). Wykonanie idzie przez
// controllerCall: ta sama rezerwacja, dziennik, budżet GetHookd i zasada „nieznanego wyniku nie ponawiamy” co w pętli.
/** Zestaw narzędzi etapu jako sesji. appTools wykonuje controllerCall (rezerwacja, dziennik, budżet); extra i handle
 * dokładają narzędzia etapu (np. zapis werdyktu), context dokłada pola do get_context. Klucz: options.agent_plugin
 * albo nazwa etapu. Moduły etapów eksportują wtyczki, a rejestruje je workflow (bez zależności cyklicznych). */
export type StageAgentPlugin={appTools:string[];extra?:StageTool[];
 handle?:(s:any,name:string,args:any,helpers:{appTool:(name:string,args:any)=>Promise<any>})=>Promise<unknown|undefined>;
 context?:(s:any)=>Promise<Record<string,unknown>>};
const stageAgentPlugins=new Map<string,StageAgentPlugin>();
export function registerStageAgentPlugin(key:string,plugin:StageAgentPlugin){stageAgentPlugins.set(key,plugin);}
const pluginFor=(s:any)=>stageAgentPlugins.get(String(s.input?.options?.agent_plugin??s.stage));
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const objectSchema=(properties:Record<string,unknown>,required:string[])=>({type:'object',properties,required,additionalProperties:false});
const AGENT_EXTRA_TOOLS={
 get_context:{name:'get_context',description:'Dane etapu: produkt, wskazówki operatorki, wcześniejsze wyniki, pliki produktu z adresami url do pobrania i obejrzenia, pozostały budżet GetHookd.',inputSchema:objectSchema({},[])},
 finish:{name:'finish',description:'Oddaj kompletny wynik etapu (obiekt JSON z summary, warnings, sources i polami etapu). Aplikacja go sprawdzi; braki odeśle w kolejnej wiadomości.',inputSchema:objectSchema({result:{type:'object',additionalProperties:true}},['result'])},
 record_comparison:{name:'record_comparison',description:'Zapisz SWÓJ werdykt porównania obejrzanych zdjęć: source_asset_id = zapisane zdjęcie znanego produktu (kind=source), candidate_asset_id = zarchiwizowane zdjęcie konkretnego SKU. product_match=true tylko przy tym samym produkcie; same_use_case=true przy tym samym rzeczywistym zastosowaniu — klient z reklamy uznałby kandydata za ten sam rodzaj rzeczy (forma i efekt); wspólna ogólna kategoria, np. „oświetlenie” czy „dekoracja”, nie wystarcza.',
  inputSchema:objectSchema({source_asset_id:{type:'string',format:'uuid'},candidate_asset_id:{type:'string',format:'uuid'},product_match:{type:['boolean','null']},same_use_case:{type:['boolean','null']},observations:{type:'array',items:{type:'string'},maxItems:12},discrepancies:{type:'array',items:{type:'string'},maxItems:12}},['source_asset_id','candidate_asset_id','product_match','same_use_case','observations'])},
};
const AgentComparison=z.object({source_asset_id:z.string().uuid(),candidate_asset_id:z.string().uuid(),product_match:z.boolean().nullable(),same_use_case:z.boolean().nullable(),observations:z.array(z.string().max(500)).max(12),discrepancies:z.array(z.string().max(500)).max(12).optional()}).strict();
/** Wynik narzędzia dla agenta: zwięzły, z adresami url plików, które może pobrać i obejrzeć. */
function agentView(s:any,tool:string,result:any){
 const urls:Record<string,string>={};
 const walk=(value:any,depth=0)=>{if(!value||typeof value!=='object'||depth>6)return;if(Array.isArray(value)){value.forEach(item=>walk(item,depth+1));return;}
  for(const [key,item] of Object.entries(value)){if(typeof item==='string'&&UUID_RE.test(item)&&((key==='id'&&'mime_type' in value)||/asset_id$/.test(key)))urls[item]=stageAssetUrl(s.id,item);else walk(item,depth+1);}};
 walk(result);
 let view:any=result;
 if(['get_ad','get_ads','search_brand_ads'].includes(tool)&&result?.data){const ads=Array.isArray(result.data)?result.data:[result.data];
  view={used_credits:result.used_credits,data:ads.map((ad:any)=>({...summarizeAd(ad),media_url:ad.primary_media?.url??null,media_type:ad.primary_media?.type??null,thumbnail_url:ad.primary_media?.thumbnail_url??ad.primary_media?.thumbnail??null,landing_page:ad.landing_page??null})),meta:summarizeSearchMeta(result.meta)};}
 const body=compact(view,18000);
 return {...(body&&typeof body==='object'&&!Array.isArray(body)?body:{value:body}),...(Object.keys(urls).length?{asset_urls:urls}:{})};
}
async function agentStageContext(s:any){
 const assets=(await baza().query('SELECT id,kind,name,mime_type,source_url,metadata FROM app_assets WHERE product_id=$1 ORDER BY created_at',[s.product_id])).rows.filter((a:any)=>a.metadata?.removed!==true).slice(-80);
 const exposure=Number((await baza().query(gethookdExposureSql,[s.id])).rows[0].units);
 const previous=Object.fromEntries(Object.entries(s.input?.previous??{}).filter(([key])=>['store','ads','supplier'].includes(key)));
 return {stage:s.stage,product:compact(s.input?.product,8000),hints:s.input?.options?.hints??'',operator_offer:s.input?.options?.operator_offer??null,search_again:s.input?.options?.search_again??null,
  previous:compact(previous,20000),
  assets:assets.map((a:any)=>({id:a.id,kind:a.kind,name:a.name,mime_type:a.mime_type,source_url:a.source_url,purpose:a.metadata?.purpose??null,url:stageAssetUrl(s.id,a.id)})),
  gethookd_credits_left:Math.max(0,(Number(s.budget_gethookd_units)-exposure)/100)};
}
registerStageAgentPlugin('supplier',{appTools:['aliexpress_image_search','aliexpress_text_search','aliexpress_variants','aliexpress_product_details','archive_aliexpress_product','aliexpress_shipping','compare_listing','fetch_page','archive_media'],
 extra:[AGENT_EXTRA_TOOLS.record_comparison],
 async handle(s,name,args){if(name==='record_comparison')return recordAgentComparison(s,AgentComparison.parse(args),SOURCE_COMPARISON_VERSION);return undefined;}});
registerStageAgentPlugin('ads',{appTools:['search_brand_ads','get_ads']});
registerStageAgentPlugin('competitor',competitorPlugin());
registerStageAgentPlugin('brand',brandSessionPlugin);
registerStageAgentPlugin('creatives',copyAgentPlugin);
registerStageAgentPlugin('own',ownSessionPlugin({...chainDeps,store:ownStore,copyAssetFrom:copyPatternAsset}));
registerStageToolHost({
 tools(s){
  const plugin=pluginFor(s);const names=plugin?.appTools??[];
  return [AGENT_EXTRA_TOOLS.get_context,...allTools.filter(t=>names.includes(t.name)).map(t=>({name:t.name,description:t.description,inputSchema:t.parameters??objectSchema({},[])})),
   ...(plugin?.extra??[]),AGENT_EXTRA_TOOLS.finish];
 },
 async call(s,name,args){
  if(s.status!=='running')throw new KnownToolError('Etap nie jest aktywny; nie wykonano narzędzia.');
  const plugin=pluginFor(s);
  if(name==='get_context')return {...await agentStageContext(s),...(plugin?.context?await plugin.context(s):{})};
  if(name==='finish'){
   const result=args&&typeof args==='object'&&args.result&&typeof args.result==='object'?args.result:args;
   await baza().query("UPDATE app_sessions SET agent_result=$2,updated_at=now() WHERE id=$1 AND status='running'",[s.id,{at:new Date().toISOString(),result}]);
   return {accepted:true,message:'Wynik zapisany. Zakończ odpowiedź jednym zdaniem; aplikacja go sprawdzi i ewentualnie odeśle braki.'};
  }
  const appTool=async(tool:string,toolArgs:any)=>agentView(s,tool,await controllerCall(s,tool,toolArgs));
  if(plugin?.handle){const handled=await plugin.handle(s,name,args,{appTool});if(handled!==undefined)return handled;}
  if(!(plugin?.appTools??[]).includes(name))throw new KnownToolError(`Narzędzie ${name} nie jest dostępne w tym etapie.`);
  return appTool(name,args);
 },
});
/** Warianty z wyszukiwania obrazem, które aplikacja uznała za ten sam produkt co zdjęcie operatorki (photo_check). */
export function photoCheckedMatches(toolCalls:any[]){
 return [...new Map(toolCalls.filter((c:any)=>c.tool==='aliexpress_image_search').flatMap((c:any)=>c.result?.data?.products??[])
  .filter((p:any)=>p?.photo_check?.same_product===true&&p.productId&&p.skuId).map((p:any)=>[`${p.productId}:${p.skuId}`,p])).values()];
}
/** Oferty do decyzji operatorki, gdy etap nie wybrał dostawcy: dokładny produkt odsiany na opiniach albo
 *  dostawie i zamiennik, gdy dokładnego nie ma. „Biorę tę ofertę” sprawdza ją jak wklejony link — wtedy wiąże. */
type ProposalMarks={recommended?:string|null;selected?:{product_id:string;sku_id:string}|null};
const isSelected=(p:{product_id?:unknown;sku_id?:unknown},sel?:ProposalMarks['selected'])=>!!sel&&String(p.product_id)===sel.product_id&&(!sel.sku_id||String(p.sku_id??'')===sel.sku_id);
/** Poprzednia lista ofert z nowym wyborem: świeże dane wybranej oferty zastępują stare, reszta zostaje do porównania. */
export function mergeProposals(prior:any[],fresh:any[],selected:ProposalMarks['selected']){
 const merged=[...fresh.filter(p=>isSelected(p,selected)),...prior.filter(p=>!fresh.some(f=>isSelected(f,selected)&&f.product_id===p.product_id))];
 return merged.map(p=>({...p,selected:isSelected(p,selected)})).slice(0,5);
}
export function supplierProposals(list:any[],toolCalls:any[],photo:boolean,toPln:(value:unknown,currency:unknown)=>number|null=()=>null,marks:ProposalMarks={}){
 return list.filter((x:any)=>(x.exact_match===true||x.same_use_case===true)&&/^https:\/\//.test(String(x.url??''))&&x.product_id).map((x:any)=>{
  const details=toolCalls.find((c:any)=>c.tool==='aliexpress_product_details'&&String(c.arguments?.product_id)===String(x.product_id))?.result?.data;
  // Główna dostawa propozycji = ta, którą aplikacja by wybrała (rozsądna); najszybsza zostaje oznaczona na liście.
  const fastest=reasonableShipping<any>(x.usable_shipping??[],o=>toPln(o.freightAmount,o.freightCurrency));
  const archived=toolCalls.find((c:any)=>c.tool==='archive_aliexpress_product'&&String(c.arguments?.product_id)===String(x.product_id)&&String(c.arguments?.sku_id)===String(x.sku_id))?.result;
  const productPln=toPln(x.source_evidence?.variant?.offerSalePrice??x.price,x.source_evidence?.variant?.currency??x.currency);
  const shippingPln=fastest?toPln(fastest.freightAmount,fastest.freightCurrency):null;
  const why=[...new Set([...(x.low_stock?[`Mało sztuk: ${x.stock} szt. wybranego wariantu.`]:[]),...(x.missing_requirements??[]),...(x.red_flags??[])].map(String))].slice(0,4);
  return {url:String(x.url),product_id:String(x.product_id),sku_id:x.sku_id?String(x.sku_id):null,title:String(details?.title??x.name??'').slice(0,200)||null,
   kind:x.exact_match===true?'exact':'replacement',photo_replacement:photo&&x.exact_match!==true,
   image_asset_id:archived?.selected_image_asset_id??null,variant:x.source_evidence?.variant?.label??x.variant??null,
   total_pln:productPln!=null&&shippingPln!=null?Math.round((productPln+shippingPln)*100)/100:null,
   delivery_options:(x.usable_shipping??[]).map((o:any)=>{const cost=toPln(o.freightAmount,o.freightCurrency);return {service:o.serviceName,cost_pln:cost,time:o.estimatedDeliveryTime??null,total_pln:productPln!=null&&cost!=null?Math.round((productPln+cost)*100)/100:null,fastest:fastestOptions<any>(x.usable_shipping??[]).includes(o),recommended:o===fastest};}),
   price:x.source_evidence?.variant?.offerSalePrice??x.price??null,currency:x.source_evidence?.variant?.currency??x.currency??null,
   price_pln:toPln(x.source_evidence?.variant?.offerSalePrice??x.price,x.source_evidence?.variant?.currency??x.currency),
   delivery:fastest?{service:fastest.serviceName??null,cost:fastest.freightAmount??null,currency:fastest.freightCurrency??null,cost_pln:toPln(fastest.freightAmount,fastest.freightCurrency),time:fastest.estimatedDeliveryTime??null}:null,
   reputation:x.reputation??null,reasons:why,stock:x.stock??null,
   // Aukcja bez dostawy do kraju głównego (magazyn w innym kraju) — widać ją z powodem, ale nie da się jej wziąć.
   no_route:x.no_route??null,our_variant:x.listing_match?x.listing_match.our_variant===true:null,found_by:x.found_by??null,operator:x.operator_confirmed===true,gone:x.gone===true,low_stock:x.low_stock===true,
   recommended:!!marks.recommended&&String(x.product_id)===marks.recommended,selected:isSelected(x,marks.selected)};
 }).sort((a:any,b:any)=>Number(b.selected)-Number(a.selected)||Number(b.operator)-Number(a.operator)||Number(!b.no_route&&!b.gone)-Number(!a.no_route&&!a.gone)
  // Nasz wzór z towarem przed innym wzorem i małym stanem (aukcja z dużym stanem i bez zamówień nie może wypaść z piątki).
  ||Number(a.our_variant===false)-Number(b.our_variant===false)||Number(a.low_stock)-Number(b.low_stock)||Number(b.recommended)-Number(a.recommended)||Number(b.kind==='exact')-Number(a.kind==='exact')||(b.reputation?.orders??-1)-(a.reputation?.orders??-1)).slice(0,5);
}
/** Braki wyniku dostawcy do odesłania agentowi (ta sama ocena co odbiór etapu) albo null, gdy wynik jest gotowy. */
async function supplierGap(s:any,result:any){
 if(s.input?.options?.operator_offer)return null;
 let checked;try{checked=await validateResult(s,structuredClone(result));}catch(error){return `Wynik nie przeszedł kontroli: ${error instanceof Error?error.message:String(error)}`;}
 if(checked.status==='completed')return null;
 const missing=((checked.result.missing_requirements as any[])??[]).map(String).slice(0,8);
 return `Aplikacja nie przyjęła wyniku — brak gotowego dostawcy: ${missing.join('; ')||'brak potwierdzonej oferty'}. Uzupełnij: weź DOKŁADNY produkt (ten sam model, także w innym kolorze) z najlepszymi danymi — najpierw towar (wybrany wariant z co najmniej ${LOW_STOCK} sztukami, gdy jest taka aukcja; 0 sztuk odpada), potem najwięcej zamówień, potem ocena; słabe opinie i termin „90” go nie wykluczają — a gdy go nie ma, najbliższy zamiennik o TYM SAMYM zastosowaniu (pójdzie do operatorki do zatwierdzenia); porównaj całą aukcję przez compare_listing i weź SKU z naszym wzorem (best_sku_id), potwierdź SKU przez aliexpress_variants, cenę i walutę wariantu, dostawę do kraju produktu przez aliexpress_shipping z country i magazynem wariantu (deliverable=false = ta aukcja tam nie wysyła — weź inną z tym samym produktem), zarchiwizuj ofertę przez archive_aliexpress_product. Potem ponownie wywołaj finish.`;
}
/** Szukanie od nowa: obecna oferta, powód i zasada świeżych odczytów (pusty tekst przy pierwszym szukaniu i linku operatorki). */
export function searchAgainPrompt(again:any){
 if(!again?.product_id)return '';
 return `SZUKANIE OD NOWA: obecna oferta ${again.url??again.product_id}${again.sku_id?` (SKU ${again.sku_id}${again.variant?` „${again.variant}”`:''})`:''}. Powód: ${again.reason} `
  +'Dane z poprzedniego szukania (previous.supplier) są nieaktualne i aplikacja ich nie przyjmie: stan, cenę i dostawę KAŻDEJ oferty, także obecnej, sprawdź w tym szukaniu (aliexpress_variants, aliexpress_shipping). '
  +`Szukaj od nowa — wyszukiwanie obrazem i 2–3 frazy — i sprawdź inne aukcje z tym samym produktem. Obecną ofertę zwróć ponownie tylko wtedy, gdy świeży odczyt daje jej wariantowi co najmniej ${LOW_STOCK} sztuk i nadal jest najlepsza; w suppliers zwróć też inne sprawdzone aukcje.\n`;
}
/** Oferta z linku operatorki, która się nie nadaje (usunięta, bez towaru, nie wysyła do kraju głównego) — powód albo null. Odczyty
 *  idą jak zwykłe narzędzia sesji, więc kontrola wyniku ich użyje. Błąd odczytu to nie powód (agent sprawdzi ofertę sam). */
export async function operatorOfferProblem(s:any,main:string):Promise<LinkProblem|null>{
 const offer=s.input?.options?.operator_offer;if(!offer?.product_id)return null;
 // Nieudany (także zapisany wcześniej) odczyt to nie werdykt. Pusta lista wariantów to „zniknęła” dopiero z pustymi danymi oferty
 // (offerGone, jak przy odświeżaniu) — inaczej rozstrzyga zwykła ścieżka.
 // Te same reguły co odświeżanie oferty (checkOffer): odpowiedź z wariantami innej aukcji to brak wyroku, wpisy bez SKU się nie liczą.
 let variants:any[];try{const read=await sourceCall(s,'aliexpress_variants',{product_id:String(offer.product_id)});if(!Array.isArray(read?.data?.variants))return null;
  const answered=read.data.aliExpressProductId;if(answered!=null&&String(answered)!==String(offer.product_id))return null;
  variants=read.data.variants.filter((v:any)=>v?.skuId!=null);}catch{return null;}
 if(!variants.length){
  let details:any;try{details=await sourceCall(s,'aliexpress_product_details',{product_id:String(offer.product_id)});}catch{return null;}
  return details?.data&&offerGone(details.data,String(offer.product_id))?{text:'aukcja zniknęła z AliExpress (AliExpress nie zwraca żadnego wariantu)',scope:'listing'}:null;
 }
 const wanted=offer.sku_id?variants.find((v:any)=>String(v.skuId)===String(offer.sku_id)):null;
 if(offer.sku_id&&!wanted)return {text:`wskazanego wariantu (SKU ${offer.sku_id}) nie ma już w tej aukcji`,scope:'variant'};
 // Nieznany stan (stock null, pusty albo nieliczbowy — jak w checkOffer) to nie „brak towaru”.
 const stockOf=(v:any)=>v.stock==null||v.stock===''||!Number.isFinite(Number(v.stock))?null:Number(v.stock);
 const empty=(v:any)=>v.saleable===false||stockOf(v)===0;
 if(wanted&&empty(wanted))return {text:`wskazany wariant${wanted.label?` „${wanted.label}”`:''} nie ma towaru`,scope:'variant'};
 const candidates=wanted?[wanted]:variants.filter((v:any)=>!empty(v));if(!candidates.length)return {text:'żaden wariant tej aukcji nie ma towaru',scope:'listing'};
 // Bez wskazanego wariantu: każdy wariant z towarem — aukcja odpada dopiero wtedy, gdy żaden nie dowozi (odmowa dla jednego SKU nie
 // przesądza o innych, także z tego samego magazynu). Przy większej liczbie wariantów rozstrzyga zwykła ścieżka (agent i kontrola
 // wyniku). Błąd odczytu to nie powód.
 if(candidates.length>OPERATOR_PRECHECK_SKUS)return null;
 const gaps=new Set<string>();
 for(const v of candidates){
  let r:any;try{r=await sourceCall(s,'aliexpress_shipping',{product_id:String(offer.product_id),sku_id:String(v.skuId),ship_from_country:shipFromOf(v),country:main});}catch{return null;}
  if(!r?.no_route)return null;gaps.add(String(r.no_route.ship_from||shipFromOf(v)));
 }
 return {text:`AliExpress nie wysyła ${wanted?`tego wariantu${wanted.label?` „${String(wanted.label).slice(0,80)}”`:''}`:'żadnego wariantu tej aukcji'} ${doKraju(main)} (magazyn ${[...gaps].join(', ')}) — zamówień od sklepów, takich jak nasze, z tego magazynu ${doKraju(main)} nie przyjmuje, choć strona może pokazywać klientom dostawę`,scope:wanted?'variant':'listing'};
}
/** Najwięcej wariantów linku bez SKU sprawdzanych przed szukaniem (po dwa zapytania AliExpress na wariant). */
export const OPERATOR_PRECHECK_SKUS=8;
async function runSupplierAgent(s:any){
 // Zwiad aplikacji (supplier-scout.ts): przy zwykłym szukaniu zawsze, przy linku operatorki tylko wtedy, gdy jej oferta się nie nadaje —
 // wtedy ten sam produkt z innych aukcji idzie do niej jako propozycje.
 const operator=!!s.input?.options?.operator_offer;
 const problem=operator?await operatorOfferProblem(s,(await supplierCountries(s.product_id)).main):null;
 // Link się nie nadaje, a produkt ma gotowego dostawcę (bez kilkuminutowego zwiadu i agenta tylko po to, żeby
 // powiedzieć „nie wysyła do Polski”): od razu odpowiedź, dostawca bez zmian, bez zwiadu i agenta.
 // Tylko bez nierozliczonych operacji sesji (wznowiona sesja z odczytem agenta w toku idzie zwykłą ścieżką, która go odbierze).
 if(problem&&!(await baza().query("SELECT 1 FROM app_calls WHERE session_id=$1 AND status IN ('reserved','uncertain') LIMIT 1",[s.id])).rowCount
  &&await keepSupplierForOperatorLink(s,{text:`Oferta ${s.input.options.operator_offer.product_id}: ${problem.text}.`,scope:problem.scope},{summary:'Sprawdzono link operatorki przed szukaniem.'}))return;
 const scout=!operator||problem?await supplierScoutStep(s):null;
 const operatorNote=problem?`OFERTA Z LINKU OPERATORKI SIĘ NIE NADAJE: ${problem.text}. Zwróć ją w suppliers (aplikacja pokaże operatorce powód), a DODATKOWO zwróć w suppliers aukcje z tym samym produktem ze zwiadu poniżej — operatorka wybierze jedną z nich. Tym razem inne oferty są potrzebne.\n`:'';
 await baza().query("UPDATE app_sessions SET message='Agent szuka dostawcy na AliExpress (jedna sesja).',updated_at=now() WHERE id=$1 AND status='running'",[s.id]);
 await runStageAgent(s,chainDeps,{label:'Dobór dostawcy AliExpress',timeoutSec:3600,maxTurns:4,
  prompt:`${sessionStagePrompt('supplier')}\n${SESSION_PROTOCOL}\n${s.input?.options?.hints?`WSKAZÓWKI OPERATORKI: ${s.input.options.hints}\n`:''}${searchAgainPrompt(s.input?.options?.search_again)}${operatorNote}${scoutPrompt(scout)}Wynik finish ma pola etapu supplier opisane wyżej (suppliers z url, product_id, sku_id, exact_match, match_confidence oraz wybór).`,
  async accept(result,last){
   const gap=last?null:await supplierGap(s,result);if(gap)return {retry:gap};
   await finishResult(s,result);return {done:true};
  }});
}
/** Ta sama kreacja pod wieloma id reklam GetHookd — bez
 * duplikatów. Klucz to zapisane pliki (ten sam plik = ten sam asset przez sha256), bez plików — adres mediów. Zostaje
 * reklama z najlepszym wynikiem i najdłuższą emisją. */
export async function uniqueAdsByMedia<T extends {id:any;media_asset_ids?:string[];media_url?:string;days_active?:number;metrics?:{performance_score?:number}}>(productId:string,ads:T[]){
 const ids=[...new Set(ads.flatMap(a=>a.media_asset_ids??[]))];
 const sha=new Map<string,string>(ids.length?(await baza().query('SELECT id,sha256 FROM app_assets WHERE product_id=$1 AND id=ANY($2::uuid[])',[productId,ids])).rows.map((r:any)=>[String(r.id),String(r.sha256)]):[]);
 const key=(a:T)=>{const files=(a.media_asset_ids??[]).map(id=>sha.get(id)??id).sort();return files.length?'f:'+files.join(','):a.media_url?'u:'+a.media_url:'i:'+a.id;};
 const score=(a:T)=>[Number(a.metrics?.performance_score)||0,Number(a.days_active)||0];
 const best=new Map<string,T>();
 for(const a of ads){const k=key(a),prev=best.get(k);if(!prev){best.set(k,a);continue;}const [x,y]=score(a),[px,py]=score(prev);if(x>px||x===px&&y>py)best.set(k,a);}
 const kept=ads.filter(a=>best.get(key(a))===a);
 return {kept,dropped:ads.filter(a=>best.get(key(a))!==a).map(a=>({id:a.id,same_as:best.get(key(a))!.id}))};
}
/** Wpis reklamy w wyniku etapu „Reklamy” (rekord GetHookd + zapisane pliki). */
const adEntry=(ad:any,saved:any)=>({id:ad.id,title:ad.title,text:ad.body,brand_name:ad.brand?.name,brand_id:ad.brand?.id,days_active:ad.days_active,share_url:ad.share_url,media_url:ad.primary_media?.url,media_type:ad.primary_media?.type,format:sourceFormat(ad),media_asset_ids:(saved?.assets??[]).filter((a:any)=>/^(image|video)\//.test(a.mime_type)).map((a:any)=>a.id),metrics:{performance_score:ad.performance_score,used_count:ad.used_count},missing_assets:saved?.missing??[]});
/** Pełne rekordy i pliki wybranych reklam — po 10 naraz (limit narzędzi), tylko marek z listy. */
async function adsWithMedia(s:any,ids:number[],brandIds:number[]){
 const records:any[]=[];
 for(let i=0;i<ids.length;i+=10){const chunk=ids.slice(i,i+10);const full=await sourceCall(s,'get_ads',{ad_ids:chunk});
  records.push(...(Array.isArray(full?.data)?full.data:[]).filter((ad:any)=>brandIds.includes(Number(ad?.brand?.id))&&chunk.includes(Number(ad.id))));}
 const saved:any[]=[];
 for(let i=0;i<records.length;i+=10){const archive=await sourceCall(s,'archive_ads_media',{ad_ids:records.slice(i,i+10).map((a:any)=>Number(a.id)),primary_only:true});saved.push(...(archive?.ads??[]));}
 return records.map(ad=>adEntry(ad,saved.find((a:any)=>Number(a.ad_id)===Number(ad.id))));
}
/** Kilka marek: reklamy na przemian (najpierw główna), żeby kopie (najwyżej 10) objęły każdą markę. */
export function interleaveByBrand<T extends {brand_id?:any}>(ads:T[],order:number[]){
 const groups=order.map(id=>ads.filter(a=>Number(a.brand_id)===id));const rest=ads.filter(a=>!order.includes(Number(a.brand_id)));const out:T[]=[];
 for(let i=0;groups.some(g=>i<g.length);i++)for(const g of groups)if(i<g.length)out.push(g[i]);
 return [...out,...rest];
}
export const EXTRA_BRANDS_MAX=3;
/** Zapas GetHookd na dodatkową markę: rozpoznanie nazwy (find_brand 30) i dwa wyszukiwania jej reklam (2×60). */
export const EXTRA_BRAND_UNITS=150;
/**
 * Dodatkowe marki do wzorowania (więcej niż jedna marka).
 * Nazwa → marka tylko przy jednoznacznym dopasowaniu; link do reklamy → jej marka. Rozpoznane id zapisujemy przy produkcie.
 */
async function resolveExtraBrands(s:any,primary:number,warnings:string[]){
 const list:any[]=(Array.isArray(s.input.product?.evidence?.extra_brands)?s.input.product.evidence.extra_brands:[]).slice(0,EXTRA_BRANDS_MAX);
 // Marki dodane przez operatorkę mają własny zapas GetHookd (raz na zlecenie, także po wznowieniu).
 if(list.length)await baza().query(`UPDATE app_sessions SET budget_gethookd_units=budget_gethookd_units+$2,input=jsonb_set(input,'{product,extra_brands_units}',to_jsonb($2::int))
  WHERE id=$1 AND NOT (input->'product' ? 'extra_brands_units')`,[s.id,EXTRA_BRAND_UNITS*list.length]);
 const out:{id:number;name:string}[]=[];
 for(const [i,b] of list.entries()){
  let id=Number(b?.id);let name=String(b?.name??b?.query??'').trim();
  if(!(Number.isSafeInteger(id)&&id>0)&&Number(b?.ad_id)>0){
   const got=await sourceCall(s,'get_ad',{ad_id:Number(b.ad_id)});const ad=Array.isArray(got?.data)?got.data[0]:got?.data;
   id=Number(ad?.brand?.id);name=String(ad?.brand?.name??name);
   if(!(id>0)){warnings.push(`Reklama ${b.ad_id} nie ma przypisanej marki w GetHookd — dodaj tę markę po nazwie albo adresie sklepu.`);continue;}
  }
  if(!(Number.isSafeInteger(id)&&id>0)){
   const query=String(b?.query??'').trim();if(!query)continue;
   const found=await sourceCall(s,'find_brand',{query});const candidates=brandCandidates(found?.data??[]);const match=matchBrand(query,candidates);
   if(!match){warnings.push(candidates.length?`Marka „${query}”: nie wiem, którą masz na myśli (${candidates.slice(0,4).map((c:any)=>c.name).join(', ')}) — wpisz dokładną nazwę albo link do jej reklamy w GetHookd.`:`Nie znaleziono reklam marki „${query}” w GetHookd.`);continue;}
   id=match.id;name=match.name;
  }
  if(id===primary||out.some(x=>x.id===id))continue;
  out.push({id,name});
  await baza().query(`UPDATE ai_product_search_results SET evidence=jsonb_set(evidence,ARRAY['extra_brands',$4::text],(evidence->'extra_brands'->$4::int)||jsonb_build_object('id',$2::bigint,'name',$3::text))
   WHERE id=$1 AND jsonb_array_length(COALESCE(evidence->'extra_brands','[]'::jsonb))>$4::int`,[s.product_id,id,name,i]);
 }
 // Wyszukiwanie reklam przyjmuje brand_id tylko z tej listy.
 await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{product,extra_brand_ids}',$2::jsonb) WHERE id=$1",[s.id,JSON.stringify(out.map(x=>x.id))]);
 return out;
}
/** Reklamy marki do wzorowania wybiera agent: przegląda reklamy marki w GetHookd, ogląda kreacje i zostawia tylko te
 * z tym produktem (wcześniej fraza tekstowa plus dobieranie najlepszych reklam marki, także innych produktów). */
async function brandAdsAgent(s:any,brandId:number,productQuery:string,extras:{id:number;name:string}[]=[],preWarnings:string[]=[]){
 let askedForDistinct=false;
 const brandIds=[brandId,...extras.map(x=>x.id)];const maxAds=10+5*extras.length;
 await baza().query("UPDATE app_sessions SET message='Agent wybiera reklamy tego produktu (jedna sesja).',updated_at=now() WHERE id=$1 AND status='running'",[s.id]);
 const product=s.input.product;const ali=s.input.previous?.supplier?.selected_product;
 await runStageAgent(s,chainDeps,{label:'Reklamy produktu u marki do wzorowania',timeoutSec:2400,maxTurns:3,
  prompt:[`Zadanie: znajdź reklamy marki o id ${brandId} w GetHookd, które pokazują TEN produkt: „${product?.name??''}”${ali?.details?.title?` (oferta AliExpress: „${String(ali.details.title).slice(0,200)}”)`:''}${productQuery?`; fraza produktu: „${productQuery}”`:''}.`,
   'Marka może reklamować wiele produktów — odrzuć reklamy INNYCH RODZAJÓW produktów (np. przy ręczniku: rękawice, szampony, zawieszki). Reklama tego samego rodzaju produktu o tym samym zastosowaniu, ale w wersji marki (inny kolor, wzór, logo, wykończenie) to TEN produkt — zostaw ją, bo kopiujemy reklamy wersji konkurencji. Szukaj narzędziem search_brand_ads (marka jest już przypisana; podawaj query z frazami produktu, limit 10–20, kolejne strony), szczegóły bierz przez get_ads. Obejrzyj kreacje (media_url, thumbnail_url) i porównaj je ze zdjęciami produktu z get_context (url plików).',
   ...(extras.length?[`DODATKOWE MARKI DO WZOROWANIA (operatorka): ${extras.map(x=>`„${x.name}” (brand_id ${x.id})`).join(', ')}. Ich reklamy przeglądasz tym samym search_brand_ads z parametrem brand_id. Z marki głównej wybierz do 10 reklam tego produktu, z każdej dodatkowej do 5 — te same zasady (ten produkt, różne kreacje).`]:[]),
   ...((product?.evidence?.excluded_ads??[]).length?[`Operatorka odrzuciła jako niepasujące do produktu reklamy: ${(product.evidence.excluded_ads??[]).map((x:any)=>x.id).join(', ')} — nie wybieraj ich.`]:[]),
   'Wybierz do 10 najlepszych reklam tego produktu (performance_score, aktywność). Każda ma być INNĄ kreacją: GetHookd często ma ten sam film albo obraz pod wieloma id reklam — duplikatów (ta sama kreacja, ten sam plik) nie wybieraj, aplikacja i tak zostawi z nich jedną. Budżet GetHookd jest twardo ograniczony — szukaj oszczędnie, nie pobieraj stron bez potrzeby.',
   SESSION_PROTOCOL,
   'Wynik finish: {"summary":"…","warnings":[…],"sources":[],"ad_ids":[liczby id wybranych reklam],"rejected":[{"id":…,"reason":"inny produkt"}]}. Gdy marka nie ma reklam tego produktu, ad_ids jest puste, a warnings mówi to wprost.'].join('\n'),
  async accept(result,last){
   const ids=[...new Set((Array.isArray(result.ad_ids)?result.ad_ids:[]).map(Number).filter((id:number)=>Number.isSafeInteger(id)&&id>0))].slice(0,maxAds);
   // Wybór tylko spośród reklam tej marki widzianych w tej sesji (bez zgadywania id).
   const seen=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool IN ('search_brand_ads','get_ads') AND status='complete'",[s.id])).rows
    .flatMap((row:any)=>Array.isArray(row.result?.data)?row.result.data:[]).filter((ad:any)=>brandIds.includes(Number(ad?.brand?.id)));
   const unknown=ids.filter(id=>!seen.some((ad:any)=>Number(ad.id)===id));
   if(unknown.length&&!last)return {retry:`Reklamy ${unknown.join(', ')} nie pochodzą z wyszukiwań tej marki w tej sesji. Wybierz wyłącznie spośród reklam zwróconych przez search_brand_ads/get_ads i ponownie wywołaj finish.`};
   const chosen=ids.filter(id=>!unknown.includes(id));
   const ads=interleaveByBrand(await adsWithMedia(s,chosen.map(Number),brandIds),brandIds);
   const unique=await uniqueAdsByMedia(s.product_id,ads);
   // Duplikaty raz wracają do agenta: może dobrać inne, różne kreacje; za drugim razem zostają tylko unikalne.
   if(unique.dropped.length&&!last&&!askedForDistinct){askedForDistinct=true;
    return {retry:`Reklamy ${unique.dropped.map(d=>`${d.id} (to samo co ${d.same_as})`).join(', ')} mają identyczny plik jak inne wybrane — to ta sama kreacja. Zostawiam po jednej (${unique.kept.map(a=>a.id).join(', ')}). Jeśli marka ma INNE kreacje tego produktu, dobierz je (różne pliki), a potem wywołaj finish z pełną listą ad_ids; jeśli nie ma, wywołaj finish z tą listą.`};}
   const warnings=[...preWarnings,...(Array.isArray(result.warnings)?result.warnings.map(String).slice(0,10):[])];
   if(unique.dropped.length)warnings.push(`Pominięto powtórzone kreacje (ten sam plik pod innym id reklamy): ${unique.dropped.length}.`);
   await finishResult(s,{source_mode:'download_v1',ads_selection:'agent_session_v1',brand_ids:brandIds,summary:String(result.summary||'Wybrano reklamy tego produktu.').slice(0,300),warnings,sources:unique.kept.filter((a:any)=>a.share_url).map((a:any)=>({title:'Reklama',url:a.share_url})),ads:unique.kept,count:unique.kept.length,brand_id:brandId,rejected_ads:Array.isArray(result.rejected)?result.rejected.slice(0,30):[]});
   return {done:true};
  }});
}
/** Narzędzia agenta konkurencji: GetHookd (find_brand, search_brand_ads, get_ads) i choose_brand przypinający znalezioną markę. */
function competitorPlugin():StageAgentPlugin{
 const seenAds=async(sessionId:string)=>(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool IN ('find_brand','search_brand_ads','get_ads','get_ad') AND status='complete'",[sessionId])).rows
  .flatMap((row:any)=>Array.isArray(row.result?.data)?row.result.data:row.result?.data?[row.result.data]:[]);
 return {appTools:['find_brand','search_brand_ads','get_ads'],
  extra:[{name:'choose_brand',description:'Przypnij markę konkurencji znalezioną przez find_brand (brand_id z wyników tej sesji). Potem search_brand_ads przegląda reklamy tej marki.',
   inputSchema:objectSchema({brand_id:{type:'integer'}},['brand_id'])}],
  async context(s){
   const p=s.input?.product??{},ev=p.evidence??{};const landing=String(p.landing_page??'');
   return {competitor:{product:p.name,operator_hint:ev.brand?.name||ev.brand?.query||ev.brand?.ad_id?{name:ev.brand?.name??null,query:ev.brand?.query??null,gethookd_ad_id:ev.brand?.ad_id??null}:null,
    instagram_source:ev.instagram_source??null,instagram_reels:(ev.instagram?.materials??[]).map((m:any)=>m.url).slice(0,20),
    // Linki znalezione wcześniej bez plików (np. szukanie sprzed zalogowanego Chrome) — agent zaczyna od nich.
    saved_links:savedInternetLinks(s.input?.previous?.ads),
    store_url:landing&&!/aliexpress\./i.test(landing)?landing:ev.brand?.store_url??null,aliexpress_title:s.input?.previous?.supplier?.selected_product?.details?.title??null,
    input_files:(s.input?.options?.competitor_files??[]).map((f:any)=>f.path),chosen_brand_id:Number(p.brand_id)||null,
    // Części konkurenta wpisane przez operatorkę (nazwa, sklep, profile) są pewne; odrzucone reklamy nie pasują do produktu.
    operator_identity:ev.competitor_identity?{name:ev.competitor_identity.name??null,store_url:ev.competitor_identity.store_url??null,profiles:(ev.competitor_identity.profiles??[]).map((x:any)=>x.url)}:null,
    rejected_ad_ids:(ev.excluded_ads??[]).map((x:any)=>String(x.id)).slice(0,60)}};
  },
  async handle(s,name,args){
   if(name!=='choose_brand')return undefined;
   const id=Number(args?.brand_id);if(!Number.isSafeInteger(id)||id<=0)throw new KnownToolError('Podaj brand_id marki z wyników find_brand tej sesji.');
   const ad=(await seenAds(s.id)).find((a:any)=>Number(a?.brand?.id)===id);
   if(!ad)throw new KnownToolError('Ta marka nie pojawiła się w wynikach find_brand tej sesji. Najpierw ją znajdź.');
   const brandName=String(ad.brand?.name??`Marka ${id}`).slice(0,200);
   await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{product,brand_id}',to_jsonb($2::bigint)) WHERE id=$1",[s.id,id]);
   await baza().query("UPDATE ai_product_search_results SET brand_name=$3,evidence=jsonb_set(evidence,'{brand}',COALESCE(evidence->'brand','{}'::jsonb)||jsonb_build_object('id',$2::bigint,'name',$3::text)) WHERE id=$1",[s.product_id,id,brandName]);
   return {chosen:true,brand_id:id,name:brandName,message:'Marka przypisana. search_brand_ads przegląda teraz jej reklamy.'};
  }};
}
const COMPETITOR_ITEM='{"url":"https://…","platform":"instagram|tiktok|store|meta|web","author_handle":"konto autora","title":"…","same_brand":true,"same_product":true,"brand_evidence_url":"https://… (profil albo sklep marki)","brand_evidence":"konkretny dowód powiązania z marką i produktem","published_at":null,"paid_confirmed":false,"ad_library_url":null,"metrics":{"views":null,"likes":null,"comments":null},"media_file":"internet-media/<nazwa>.mp4 albo null","video_url":"adres MP4 rolki z video_versions albo null","viewed":true,"description":"z oględzin: co pokazuje, odzew odbiorców","missing":"powód braku pliku"}';
export function competitorPrompt(s:any,files:{path:string}[]){
 const p=s.input?.product??{};
 return [`Wyizolowane zadanie: ustal MARKĘ KONKURENCJI dla naszego produktu „${p.name??''}” i zbierz jej reklamy oraz filmy. To jedna sesja: sam dobierasz kroki i źródła i szukasz, aż znajdziesz markę — albo jasno stwierdzisz, że jej nie ma. Dane produktu, wskazówka operatorki, znane konto Instagram i oferta AliExpress są w get_context (pole competitor).${files.length?` Pliki wejściowe (zdjęcia i screeny dodane do produktu): ${files.map(f=>f.path).join(', ')} — obejrzyj je.`:''}`,
  `1. Marka konkurencji = konkretna marka lub sklep sprzedający TEN fizyczny produkt — nie AliExpress, nie zbiorcze konta typu Amazon finds / TikTok made me buy it, nie przypadkowy reseller. Źródła od najpewniejszych:
- potwierdzone konto marki z aplikacji (competitor.instagram_source), części wpisane przez operatorkę (competitor.operator_identity: nazwa, sklep, profile — są pewne) i jej wskazówka (nazwa, sklep, reklama GetHookd);
- pliki wejściowe: screen z Instagrama albo TikToka → dokładna nazwa konta AUTORA rolki (nie komentującego, nie nagrania audio); nie zgaduj liter; zdjęcie produktu → po czym go szukać;
- GetHookd: find_brand po nazwie marki, domenie sklepu albo krótkich angielskich frazach produktu (np. z tytułu oferty AliExpress); marka pasuje, gdy jej reklamy pokazują ten sam produkt;
- Instagram w tym Chrome (konto jest zalogowane): wyszukiwarka, hashtagi rodzaju produktu, profil marki i link w bio; TikTok i wyszukiwarka internetowa (sklep marki, jej strona produktu). Po otwarciu Instagrama sprawdź, czy konto jest zalogowane (strumień albo odnośnik do profilu zalogowanego konta) i podaj to w instagram. Strona logowania, prośba o hasło lub kod, checkpoint albo captcha: niczego nie wpisuj i nie zmieniaj konta — instagram.logged_in=false z blokerem; nie zastępuj tego publicznym profilem bez logowania.
- Nazwa marki i sklep z dowodów: bio profilu, link w bio, powiązana strona, oznaczone produkty. Sklep tylko, gdy istnieje i sprzedaje TEN produkt (store_url); bez sklepu store_url=null — nie wymyślaj adresu.
Potwierdź, że marka sprzedaje TEN produkt (zdjęcia, filmy, strona sklepu). Najpierw sprawdzaj to, co najbardziej obiecujące (np. przy screenie z Instagrama — Instagram).`,
  `2. Marka ma rekord w GetHookd: choose_brand(brand_id), potem search_brand_ads (query z frazami tego produktu) i wybierz do 10 najlepszych reklam TEGO produktu, każda inna kreacja (ad_ids). Obejrzyj kreację każdej wybranej reklamy (media_url) — marka bywa podpięta pod obce obrazy (np. żelki przy butelce), a reklama innego produktu tej marki nie jest wzorem. Nie wybieraj reklam z competitor.rejected_ad_ids. Budżet GetHookd jest twardy — szukaj oszczędnie.`,
  `3. Filmy marki poza GetHookd: competitor.saved_links to linki znalezione wcześniej bez plików — sprawdź je razem z kafelkami profilu. Rolki jej konta na Instagramie z tym produktem — NAJBARDZIEJ VIRALOWE według wyświetleń, do 5 — oraz TikTok i filmy ze sklepu. Zapisz widoczne wyświetlenia, polubienia, komentarze i daty (nieodczytane = null, nigdy 0). Pobierz oryginalne pliki (nie miniatury ani klatki), najwyżej 20 po 40 MB, i wyeksportuj je jako internet-media/<unikalna-nazwa>.mp4|webm|jpg|png|webp w katalogu wynik/ sesji (ścieżka względna). Obejrzyj materiały, których treść opisujesz. Bez serwisów pobierających, bez obchodzenia logowania i CAPTCHA; nie publikuj, nie komentuj, nie polubiaj i nie obserwuj, nie zmieniaj konta.\n${instagramReelsTechnique(5)}`,
  `4. Nigdzie nie ma tej marki: brand=null, a w searched wypisz, co i gdzie sprawdziłeś. Nie zgaduj marki i nie podstawiaj podobnej.`,
  SESSION_PROTOCOL,
  `Wynik finish: {"summary":"krótko po polsku","warnings":[],"sources":[],"brand":{"name":"…","gethookd_brand_id":null,"instagram_handle":"konto bez @ albo null","instagram_verified":true,"tiktok_url":null,"store_url":"https://… albo null","evidence":"dowód, że marka sprzedaje ten produkt"} albo null,"searched":["co sprawdzono"],"screenshots":["ścieżki plików wejściowych, które są zrzutami cudzych postów, a nie zdjęciem produktu"],"ad_ids":[id reklam GetHookd],"items":[${COMPETITOR_ITEM}],"profile_scan":[{"url":"https://www.instagram.com/reel/…/","views":0}],"rejected_reels":[{"url":"…","reason":"inny produkt"}],"limitations":[],"instagram":{"logged_in":true,"username":"konto zalogowane w Chrome","blocker":null|"login_required"|"checkpoint"|"captcha"|"rate_limited"|"wrong_account"|"other"}}. instagram_verified=true tylko po sprawdzeniu profilu z tym produktem.`,
 ].join('\n\n');
}
/** „Reklamy konkurencji” własnego produktu: jedna sesja agenta w zalogowanym Chrome (Instagram) z narzędziami GetHookd. */
async function competitorAgent(s:any){
 // Konto marki z Instagrama (screen, link operatorki, „Szukaj z AI”) bez zalogowanego Chrome to same linki bez plików. Ostatnio zgłoszone wylogowanie zatrzymuje szukanie przed zleceniem — z konkretną blokadą, bez kosztu.
 const ev=s.input?.product?.evidence??{};
 if(ev.instagram_source?.handle||(ev.instagram?.materials??[]).length){
  const login=await latestInstagramLogin();
  if(login?.state==='blocked'&&login.blocker)throw new KnownToolError(`${instagramBlockedMessage(login.blocker,login.username)} Szukania nie uruchomiono.`);
 }
 await baza().query("UPDATE app_sessions SET message='Agent szuka konkurencji i jej materiałów.',updated_at=now() WHERE id=$1 AND status='running'",[s.id]);
 const files=await productInputFiles(s,'competitor_files','zdjecie-produktu');
 s=await getSession(s.id);
 let final:any=null;let askedForVirals=false;
 await runStageAgent(s,chainDeps,{label:'Marka konkurencji i jej materiały',timeoutSec:2700,maxTurns:3,browser:true,prompt:competitorPrompt(s,files),
  // Zalogowany Instagram jest w stałym Chrome maszyny Instagrama (search/instagram.ts); wyszukiwarka do sklepów i TikToka.
  body:{worker_id:instagramWorker(),web_search:true,retain_days:3,...(files.length?{files:files.map(({file_id,path})=>({file_id,path}))}:{})},
  async accept(result,last){
   const ids=[...new Set((Array.isArray(result.ad_ids)?result.ad_ids:[]).map(Number).filter((id:number)=>Number.isSafeInteger(id)&&id>0))].slice(0,10) as number[];
   const current=await getSession(s.id);const brandId=Number(current.input?.product?.brand_id)||0;
   if(ids.length&&!brandId&&!last)return {retry:'Wybrałeś reklamy GetHookd bez przypisanej marki. Wywołaj choose_brand z brand_id tej marki, a potem ponownie finish.'};
   const seen=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool IN ('search_brand_ads','get_ads') AND status='complete'",[s.id])).rows
    .flatMap((row:any)=>Array.isArray(row.result?.data)?row.result.data:[]).filter((ad:any)=>Number(ad?.brand?.id)===brandId);
   const unknown=ids.filter(id=>!seen.some((ad:any)=>Number(ad.id)===id));
   if(unknown.length&&!last)return {retry:`Reklamy ${unknown.join(', ')} nie pochodzą z search_brand_ads/get_ads przypisanej marki w tej sesji. Wybierz tylko spośród nich i ponownie wywołaj finish.`};
   const items=Array.isArray(result.items)?result.items:[];
   // Virale: wybór najsłabszych filmów zamiast najbardziej viralowych, niezgodny z wyświetleniami kafelków wraca raz do agenta.
   const gap=viralGap(items.filter((i:any)=>i?.platform==='instagram'),scanTiles(result.profile_scan),(Array.isArray(result.rejected_reels)?result.rejected_reels:[]).map((r:any)=>r?.url));
   if(gap.length&&!last&&!askedForVirals){askedForVirals=true;return {retry:viralGapMessage(gap)};}
   final={...result,ad_ids:brandId?ids.filter(id=>!unknown.includes(id)):[],items};
   return {done:true};
  }});
 s=await getSession(s.id);
 // Screeny cudzych postów rozpoznaje agent: służą do szukania, nie jako zdjęcie naszego produktu na kreacjach.
 const shots=files.filter(f=>(Array.isArray(final.screenshots)?final.screenshots:[]).map(String).some((p:string)=>p.replace(/^\.?\//,'')===f.path)).map(f=>f.asset_id);
 if(shots.length)await baza().query(`UPDATE app_assets SET metadata=metadata||'{"third_party":true,"rights":"third_party"}'::jsonb WHERE product_id=$1 AND id=ANY($2::uuid[])`,[s.product_id,shots]);
 const brandId=Number(s.input?.product?.brand_id)||0;
 const ads=brandId&&final.ad_ids.length?interleaveByBrand(await adsWithMedia(s,final.ad_ids,[brandId]),[brandId]):[];
 const unique=ads.length?await uniqueAdsByMedia(s.product_id,ads):{kept:[] as any[],dropped:[] as any[]};
 const brand=final.brand&&typeof final.brand==='object'?final.brand:null;
 const handle=typeof brand?.instagram_handle==='string'&&/^[A-Za-z0-9._]{1,30}$/.test(brand.instagram_handle.replace(/^@/,''))?brand.instagram_handle.replace(/^@/,'').toLowerCase():null;
 const known=s.input?.product?.evidence?.instagram_source??null;
 const account=handle&&brand.instagram_verified===true?{handle,profile_url:`https://www.instagram.com/${handle}/`,verified_product:true,confidence:'high',source:'competitor_agent'}:known;
 const storeUrl=publicWebUrl(brand?.store_url);const searched=(Array.isArray(final.searched)?final.searched:[]).map(String).map((x:string)=>x.slice(0,200)).slice(0,20);
 // Stan logowania z tej sesji trafia tam, gdzie „Szukaj z AI” i „Sprawdź logowanie”; wylogowanie to jawna blokada etapu.
 const login=instagramLoginOf(final.instagram);
 if(login)await recordInstagramLogin({...login,note:login.note||`Agent konkurencji: ${login.blocker??'zalogowany'}`});
 const blocked=login?.blocker?{blocker:login.blocker,username:login.username,message:instagramBlockedMessage(login.blocker,login.username)}:null;
 // Sklep marki z dowodów agenta zostaje przy produkcie także przy marce z GetHookd (wpis operatorki ma pierwszeństwo — osobne pole).
 if(storeUrl&&brandId)await baza().query(`UPDATE ai_product_search_results SET evidence=jsonb_set(evidence,'{brand}',COALESCE(evidence->'brand','{}'::jsonb)||jsonb_build_object('store_url',$2::text))
  WHERE id=$1 AND nullif(evidence->'brand'->>'store_url','') IS NULL`,[s.product_id,storeUrl]);
 // Marka bez rekordu w GetHookd (tylko Instagram/sklep) też jest marką konkurencji: nazwa i sklep zostają przy produkcie.
 if(brand?.name&&!brandId)await baza().query(`UPDATE ai_product_search_results SET brand_name=COALESCE(nullif(trim(brand_name),''),$2),
  evidence=jsonb_set(evidence,'{brand}',COALESCE(evidence->'brand','{}'::jsonb)||jsonb_strip_nulls(jsonb_build_object('name',COALESCE(nullif(evidence->'brand'->>'name',''),$2::text),'store_url',$3::text))) WHERE id=$1`,[s.product_id,String(brand.name).slice(0,200),storeUrl]);
 const warnings=[...(Array.isArray(final.warnings)?final.warnings.map(String).slice(0,10):[]),...(unique.dropped.length?[`Pominięto powtórzone kreacje (ten sam plik pod innym id reklamy): ${unique.dropped.length}.`]:[]),
  ...(!brand?[`Nie znaleziono marki konkurencji. Sprawdzono: ${searched.join('; ')||'brak opisu'}.`]:[]),...(blocked?[blocked.message]:[])];
 const base={source_mode:'download_v1',ads_selection:COMPETITOR_FLOW,summary:String(final.summary||(brand?`Marka konkurencji: ${brand.name}.`:'Nie znaleziono marki konkurencji.')).slice(0,400),warnings,
  sources:[...unique.kept.filter((a:any)=>a.share_url).map((a:any)=>({title:'Reklama',url:a.share_url})),...(storeUrl?[{title:'Sklep marki',url:storeUrl}]:[]),...(account?.profile_url?[{title:'Instagram marki',url:account.profile_url}]:[])],
  ads:unique.kept,count:unique.kept.length,...(brandId?{brand_id:brandId,brand_ids:[brandId]}:{}),internet:s.input?.previous?.ads?.internet,
  competitor:{name:brand?.name??null,gethookd_brand_id:brandId||null,instagram_handle:account?.handle??null,store_url:storeUrl,tiktok_url:publicWebUrl(brand?.tiktok_url),evidence:String(brand?.evidence??'').slice(0,700)||null,searched},
  ...(blocked?{instagram_blocked:blocked}:{})};
 // Pliki ze wszystkich tur sesji (poprawka viralowych rolek to kolejna tura); późniejsza tura wygrywa.
 const turns=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool=$2 AND status='complete' ORDER BY created_at",[s.id,STAGE_AGENT_TOOL])).rows.map((r:any)=>r.result).filter((t:any)=>t?.sesja&&t?.przebieg);
 const merged=await internetReportResult(s,chainDeps,base,{items:final.items,limitations:final.limitations??[]},turns,{account:account&&account!==known?account:null});
 await finishResult(s,{...merged,summary:`${base.summary} ${merged.summary}`.slice(0,600)});
 if(storeUrl)await startCompetitorStore(s,storeUrl);
}
/** Sklep marki znaleziony przez agenta: to samo pobranie strony i jej mediów co po wpisaniu sklepu przez operatorkę (competitor-edit.ts),
 *  raz na sesję agenta (stały request_id) i tylko gdy etap „Sklep” nie ma jeszcze strony konkurencji. */
export async function startCompetitorStore(s:any,storeUrl:string){
 if(!s.input?.product?.evidence?.manual)return;
 const latest=(await baza().query("SELECT status,result FROM app_sessions WHERE product_id=$1 AND stage='store' ORDER BY created_at DESC LIMIT 1",[s.product_id])).rows[0];
 const archived=(latest?.result?.assets??[]).some((a:any)=>a?.origin==='store')||!!latest?.result?.rendered_preview_asset_id;
 if(archived||['queued','running'].includes(latest?.status))return;
 try{await createStage(s.product_id,'store',{request_id:derivedRequestId(s.id,'competitor-store')});}
 catch(error){await baza().query("UPDATE app_sessions SET result=jsonb_set(result,'{warnings}',COALESCE(result->'warnings','[]'::jsonb)||to_jsonb($2::text)) WHERE id=$1",[s.id,`Sklep ${storeUrl} zapisany, ale pobieranie strony nie ruszyło: ${error instanceof Error?error.message:String(error)}`]);}
}
async function afterResearch(id:string){
 const s=await getSession(id);if(s.status!=='completed'||!s.input?.options?.then_brand)return;
 try{await createStage(s.product_id,'brand',{request_id:derivedRequestId(s.id,'brand')});await baza().query("UPDATE app_sessions SET message='Research gotowy. Marka powstaje automatycznie.',updated_at=now() WHERE id=$1",[id]);}
 catch(error){await baza().query('UPDATE app_sessions SET message=$2,updated_at=now() WHERE id=$1',[id,`Research gotowy. Markę uruchom ręcznie: ${error instanceof Error?error.message:String(error)}`]);}
}
// Wstępny format z metadanych GetHookd; ostateczny ustala walidacja z wymiarów pobranego pliku (sourceAdMediaFormat).
function sourceFormat(ad:any){const media=ad.primary_media??{};if((AD_FORMATS as readonly string[]).includes(media.aspect_ratio))return media.aspect_ratio;return nearestAdFormat(Number(media.width),Number(media.height))?.format??'9:16';}
function productUrl(raw:any){try{const u=new URL(String(raw??''));u.hash='';for(const key of [...u.searchParams.keys()])if(/^(utm_|fbclid$|gclid$)/i.test(key))u.searchParams.delete(key);return u.hostname.toLowerCase()+u.pathname.replace(/\/$/,'')+u.search;}catch{return null;}}
export function sameSourceProduct(ad:any,source:any,product:any){
 if(Number(ad.brand?.id)!==Number(product.brand_id))return false;
 if(Number(ad.id)===Number(product.ad_id))return true;
 const known=productUrl(source.landing_page??product.landing_page);const candidate=productUrl(ad.landing_page);
 // A homepage or category link is not evidence of the exact product.
 if(known&&candidate===known&&known.split('/').length>1&&!/\/(?:collections|categories|shop)\/?(?:\?|$)/i.test(known))return true;
 const ids=['product_id','sku','gtin','mpn'];return ids.some(key=>source[key]!=null&&String(source[key]).trim()!==''&&String(source[key])===String(ad[key]));
}
export function selectSourceAds(candidates:any[],source:any,product:any){
 const unique=new Map<number,any>();for(const ad of candidates)if(Number.isSafeInteger(Number(ad?.id))&&sameSourceProduct(ad,source,product))unique.set(Number(ad.id),ad);
 const seenMedia=new Set<string>();return [...unique.values()].sort((a,b)=>(Number(b.performance_score)||0)-(Number(a.performance_score)||0)||(b.status==='active'?1:0)-(a.status==='active'?1:0)||(Number(b.days_active)||0)-(Number(a.days_active)||0)||Number(a.id)-Number(b.id)).filter(ad=>{const url=ad.primary_media?.url;if(!url)return true;if(seenMedia.has(url))return false;seenMedia.add(url);return true;}).slice(0,10);
}
/**
 * Produkt dodany ręcznie. „Sklep”: zdjęcia operatorki plus dane i multimedia oferty AliExpress.
 * „Reklamy konkurencji”: reklamy marki, na której się wzorujemy — najpierw znalezienie jej po nazwie
 * (jednoznaczna sama, kilka podobnych = wybór operatorki), potem najlepsze reklamy tej marki.
 */
async function manualSourceCollection(s:any){
 const product=s.input.product;
 if(s.stage==='store'){
  const {rows:uploads}=await baza().query("SELECT * FROM app_assets WHERE product_id=$1 AND kind='source' AND metadata->>'manual_upload'='true' ORDER BY created_at",[s.product_id]);
  const assets:any[]=uploads.map(a=>({asset_id:a.id,source_asset_id:a.id,mime_type:a.mime_type,name:a.name}));const missing:any[]=[];const warnings:string[]=[];const uploadIds=new Set(uploads.map(a=>String(a.id)));
  const aliId=aliProductId(product.evidence?.aliexpress?.url??product.landing_page);
  if(aliId){
   const details=await sourceCall(s,'aliexpress_product_details',{product_id:aliId});const data=details?.data;
   const sku=(data?.variants??[]).find((v:any)=>v?.imageUrl)?.skuId??data?.variants?.[0]?.skuId;
   if(!data||!sku)warnings.push('AliExpress nie oddał danych tej oferty.');
   else{const archive=await sourceCall(s,'archive_aliexpress_product',{product_id:aliId,sku_id:String(sku)});
    for(const a of archive?.assets??[])if(!assets.some(x=>x.asset_id===a.id))assets.push({asset_id:a.id,source_asset_id:a.id,mime_type:a.mime_type,name:a.name});
    missing.push(...(archive?.missing_assets??[]));}
  }
  const own={source_mode:'manual_v1',summary:aliId?'Pobrano dane i zdjęcia oferty AliExpress.':'Zdjęcia produktu dodane ręcznie.',warnings,sources:aliId?[{title:'AliExpress',url:`https://www.aliexpress.com/item/${aliId}.html`}]:[],
   url:aliId?`https://www.aliexpress.com/item/${aliId}.html`:null,assets:assets.map(a=>({...a,origin:uploadIds.has(a.asset_id)?'operator':'aliexpress'})),missing_assets:missing};
  // Znany sklep konkurencji (wpisany, z „Szukaj z AI” albo ustalony przez agenta): ta sama strona i media co przy produkcie z GetHookd,
  // obok zdjęć produktu. Podgląd strony nie blokuje etapu — zdjęcia produktu wystarczą dalej.
  const store=storeTarget(product);
  if(!store){await finishResult(s,own);return;}
  await finishResult(s,await archiveStorePage(s,store,page=>({...page,...own,summary:`${own.summary} Pobrano stronę sklepu konkurencji.`,sources:[...own.sources,...page.sources],url:own.url??page.url,
   assets:[...own.assets,...page.assets.filter((a:any)=>!own.assets.some(x=>x.asset_id===a.asset_id))],missing_assets:[...missing,...page.missing_assets]})));return;
 }
 if(product.evidence?.instagram_source?.handle&&!(Number(product.brand_id??product.evidence?.brand?.id)>0)){await instagramBrandAds(s);return;}
 await brandAdsCollection(s,'brand');
}
/**
 * Konto marki z Instagrama („Szukaj z AI” albo potwierdzone ze screena) to marka konkurencji: bez pytania o markę i bez „nie znaleziono marki”. GetHookd sprawdzamy
 * po domenie sklepu, nazwie i koncie — jednoznaczne trafienie pobiera też płatne reklamy tej marki; inaczej źródłem są filmy z Instagrama.
 */
async function instagramBrandAds(s:any){
 const product=s.input.product;const ev=product.evidence??{};const ig=ev.instagram_source;
 const storeDomain=(()=>{try{return ev.instagram?.store?.confirmed&&product.landing_page?new URL(product.landing_page).hostname.replace(/^www\./,''):null;}catch{return null;}})();
 const queries=[...new Set([storeDomain,ev.brand?.query,ev.brand?.name,ig.handle].filter((q:unknown)=>typeof q==='string'&&q.trim().length>1).map((q:string)=>q.trim()))].slice(0,3);
 for(const query of queries){
  const found=await sourceCall(s,'find_brand',{query});const match=matchBrand(query,brandCandidates(found?.data??[]));
  if(!match)continue;
  await baza().query("UPDATE ai_product_search_results SET evidence=jsonb_set(evidence,'{brand}',COALESCE(evidence->'brand','{}'::jsonb)||jsonb_build_object('id',$2::bigint,'name',$3::text,'query',$4::text)) WHERE id=$1",[s.product_id,match.id,match.name,query]);
  s.input.product={...product,brand_id:match.id,evidence:{...ev,brand:{...(ev.brand??{}),id:match.id,name:match.name,query}}};
  await brandAdsCollection(s,'brand');return;
 }
 await finishResult(s,{source_mode:'download_v1',summary:`Marka konkurencji z Instagrama: @${ig.handle}.`,sources:ig.profile_url?[{title:'Instagram marki',url:ig.profile_url}]:[],ads:[],count:0,
  warnings:[`W GetHookd nie ma jednoznacznej marki @${ig.handle}${s.input?.options?.ads_internet?' — materiałami są jej filmy z Instagrama.':'. Zaznacz „Szukaj też w internecie”, żeby pobrać jej filmy z Instagrama.'}`]});
}
/**
 * Reklamy marki do wzorowania. Przy własnym produkcie marka siedzi w evidence.brand, przy produkcie
 * z wyszukiwania — w evidence.competitor (evidence.brand to wtedy marka reklamy źródłowej i jej nie ruszamy).
 */
async function brandAdsCollection(s:any,key:'brand'|'competitor'){
 const product=s.input.product;const target=product.evidence?.[key]??{};const own=key==='brand';
 const save=(name:string,id:number,extra:Record<string,unknown>={})=>baza().query(`UPDATE ai_product_search_results SET ${own?'brand_name=$2,':''}evidence=jsonb_set(evidence,'{${key}}',COALESCE(evidence->'${key}','{}'::jsonb)||jsonb_build_object('id',$3::bigint,'name',$2::text)||$4::jsonb) WHERE id=$1`,[s.product_id,name,id,JSON.stringify(extra)]);
 let brandId=Number(own?product.brand_id??target.id:target.id);const query=String(target.query??(own?product.brand_name:'')??'').trim();
 // Link do reklamy w GetHookd: marką do wzorowania jest marka tej reklamy.
 const competitorAd=Number(target.ad_id);
 if(!(Number.isSafeInteger(brandId)&&brandId>0)&&Number.isSafeInteger(competitorAd)&&competitorAd>0){
  const got=await sourceCall(s,'get_ad',{ad_id:competitorAd});const ad=Array.isArray(got?.data)?got.data[0]:got?.data;const id=Number(ad?.brand?.id);
  if(!(Number.isSafeInteger(id)&&id>0))throw new KnownToolError('Reklama z tego linku nie ma przypisanej marki w GetHookd. Wpisz nazwę marki albo adres jej sklepu.');
  brandId=id;
  await save(String(ad.brand?.name??`Marka ${id}`),id);
 }
 if(!(Number.isSafeInteger(brandId)&&brandId>0)&&!query&&own){
  // Własny produkt bez wskazanej konkurencji: panel sam szuka
  // w GetHookd marek reklamujących podobny produkt — po krótkich angielskich frazach z tytułu oferty AliExpress —
  // i daje je do wyboru. Wybór marki zostaje przy operatorce.
  const title=String(s.input.previous?.supplier?.selected_product?.details?.title??'').trim();
  if(!title)throw new KnownToolError(NO_COMPETITOR);
  const queries=await competitorQueries(s,title,String(product.name??''));
  for(const q of queries){
   const found=await sourceCall(s,'find_brand',{query:q});const candidates=brandCandidates(found?.data??[]);
   if(candidates.length){await finishResult(s,{source_mode:'download_v1',summary:'Te marki reklamują podobny produkt — wybierz, na której się wzorujemy.',warnings:[],sources:[],ads:[],count:0,brand_query:q,auto_search:true,brand_candidates:candidates.slice(0,8),
    missing_requirements:['Wybierz markę konkurencji z listy albo wpisz własną.']});return;}
  }
  throw new KnownToolError(noCompetitorFound(queries));
 }
 if(!(Number.isSafeInteger(brandId)&&brandId>0)){
  if(!query)throw new KnownToolError(NO_COMPETITOR);
  const found=await sourceCall(s,'find_brand',{query});const candidates=brandCandidates(found?.data??[]);
  const match=matchBrand(query,candidates);
  // Do wyboru tylko marki podobne do wpisanej (nie dowolne wyniki wyszukiwania GetHookd). Bez takich
  // GetHookd tej marki nie ma — mówimy to wprost; marka zostaje przy produkcie, a jej materiały może znaleźć szukanie w internecie.
  const similar=plausibleCandidates(query,candidates);
  if(!match){await finishResult(s,{source_mode:'download_v1',summary:similar.length?'Wybierz markę do wzorowania.':`W GetHookd nie ma marki „${query}”.`,warnings:[],sources:[],ads:[],count:0,brand_query:query,brand_candidates:similar.slice(0,8),
   missing_requirements:[similar.length?`Znaleziono ${similar.length} pasujących marek — wybierz właściwą.`:`W GetHookd nie ma reklam marki „${query}”. Dodaj sklep albo profil marki, wtedy szukanie w internecie znajdzie jej filmy.`]});return;}
  brandId=match.id;
  await save(match.name,brandId,{query});
 }
 // Wejście sesji musi znać markę: z niego biorą ją wyszukiwanie reklam i kontrola wyniku.
 await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{product,brand_id}',to_jsonb($2::bigint)) WHERE id=$1",[s.id,brandId]);
 const warnings:string[]=[];const extras=await resolveExtraBrands(s,brandId,warnings);
 s=await getSession(s.id);
 if(s.input?.options?.agent_flow==='session_v1'){await brandAdsAgent(s,brandId,String(target.product_query??'').trim(),extras,warnings);return;}
 const candidates:any[]=[];
 // Marka znaleziona po nazwie produktu: bierzemy jej reklamy TEGO produktu (najlepsze reklamy marki bywają
 // o innych produktach, z których kopii się nie zrobi). Gdy takich jest mniej niż 3, dobieramy resztę.
 const productQuery=String(target.product_query??'').trim();
 const collect=async(query?:string)=>{for(let page=1;page<=4;page++){
  const current=await getSession(s.id);const exposure=Number((await baza().query(gethookdExposureSql,[s.id])).rows[0].units);
  if(exposure+60>Number(current.budget_gethookd_units)){warnings.push('Osiągnięto limit pobierania reklam.');break;}
  const result=await sourceCall(s,'search_brand_ads',{page,limit:30,sort_column:'performance_score',...(query?{query}:{})});if(!result)break;
  candidates.push(...(Array.isArray(result.data)?result.data:[]));
  if(selectBrandAds(candidates,brandId).length>=10||result.meta?.has_more===false||!result.data?.length)break;
 }};
 if(productQuery)await collect(productQuery);
 if(selectBrandAds(candidates,brandId).length<3)await collect();
 const selected=selectBrandAds(candidates,brandId).map(a=>Number(a.id));
 // Dodatkowe marki: do 5 najlepszych reklam każdej (fraza produktu, jeśli jest).
 for(const extra of extras){
  const found:any[]=[];
  for(const query of productQuery?[productQuery,undefined]:[undefined]){
   const current=await getSession(s.id);const exposure=Number((await baza().query(gethookdExposureSql,[s.id])).rows[0].units);
   if(exposure+60>Number(current.budget_gethookd_units)){warnings.push(`Osiągnięto limit pobierania reklam — marka „${extra.name}” ma mniej reklam.`);break;}
   const result=await sourceCall(s,'search_brand_ads',{page:1,limit:30,sort_column:'performance_score',brand_id:extra.id,...(query?{query}:{})});
   found.push(...(Array.isArray(result?.data)?result.data:[]));if(selectBrandAds(found,extra.id,5).length>=3)break;
  }
  selected.push(...selectBrandAds(found,extra.id,5).map(a=>Number(a.id)));
 }
 const brandIds=[brandId,...extras.map(x=>x.id)];
 const ads=interleaveByBrand(await adsWithMedia(s,selected,brandIds),brandIds);
 const unique=await uniqueAdsByMedia(s.product_id,ads);if(unique.dropped.length)warnings.push(`Pominięto powtórzone kreacje (ten sam plik pod innym id reklamy): ${unique.dropped.length}.`);
 await finishResult(s,{source_mode:'download_v1',summary:extras.length?`Pobrano reklamy ${brandIds.length} marek do wzorowania.`:`Pobrano reklamy marki do wzorowania.`,warnings,sources:unique.kept.filter(a=>a.share_url).map(a=>({title:'Reklama',url:a.share_url})),ads:unique.kept,count:unique.kept.length,brand_id:brandId,brand_ids:brandIds});
}
/** Adres sklepu konkurencji do pobrania: wpisany przez operatorkę, inaczej strona z reklamy źródłowej (GetHookd) albo ustalony sklep marki. */
export function storeTarget(product:any):string|null{
 const op=product?.evidence?.competitor_identity?.store_url;if(typeof op==='string'&&publicWebUrl(op))return op;
 if(!product?.evidence?.manual)return product?.landing_page||null;
 return competitorIdentity(product).store.url;
}
/**
 * Strona produktu konkurencji: archiwum strony, render w Chromium i media odkryte w renderze — ten sam przebieg dla każdego źródła
 * produktu (link do sklepu uruchamia to samo pobieranie strony i jej multimediów). shape składa wynik
 * etapu (własny produkt dokłada swoje zdjęcia i ofertę AliExpress); pliki strony mają origin=store.
 */
async function archiveStorePage(s:any,url:string|null,shape:(page:any)=>any){
 if(!url)throw new KnownToolError('Brak adresu sklepu konkurencji. Wklej go w zakładce „Sklep”.');
 const result=await sourceCall(s,'archive_store',{url});if(!result)throw new KnownToolError('Nie pobrano strony produktu.');
 const collected=()=>shape({source_mode:'download_v1',summary:'Pobrano stronę produktu.',sources:[{title:'Produkt',url:result.url}],store_url:result.url,url:result.url,preview_url:`/api/assets/${result.preview_asset_id??result.snapshot_asset_id}`,preview_asset_id:result.preview_asset_id,rendered_preview_asset_id:result.rendered_preview_asset_id,rendered_preview_url:result.rendered_preview_url,render_metadata:result.render_metadata,render_error:result.render_error,snapshot_asset_id:result.snapshot_asset_id,assets:(result.assets??[]).map((a:any)=>({asset_id:a.id,source_asset_id:a.id,url:a.url,mime_type:a.mime_type,name:a.name,origin:'store'})),missing_assets:result.missing_assets??[],rendered_media_missing:[] as string[]});
 // Downloaded media remain visible and resumable while Chromium prepares the preview.
 await chainDeps.saveResultCheckpoint!(s,(await validateResult(s,collected())).result);
 let rendered:any={};try{rendered=await sourceCall(s,'render_store',{snapshot_asset_id:result.snapshot_asset_id})??{render_error:'Nie przygotowano renderu strony.'};}catch(error){const reason=error instanceof Error?error.message:String(error);console.warn('[store-render]',s.id,s.product_id,reason);rendered={render_error:reason};}
 Object.assign(result,rendered);
 const archived=new Set((result.assets??[]).flatMap((a:any)=>[a.source_url,...(a.metadata?.source_urls??[])]).filter(Boolean));
 const renderedUrls=[...new Set<string>((result.render_metadata?.media_urls??[]).map((item:any)=>item?.url).filter((url:any)=>typeof url==='string'&&!archived.has(url)))];
 let renderedMissing:string[]=[];
 if(renderedUrls.length){try{const extra=await sourceCall(s,'archive_rendered_media',{urls:renderedUrls});if(extra){const ids=new Set((result.assets??[]).map((a:any)=>a.id));result.assets=[...(result.assets??[]),...(extra.assets??[]).filter((a:any)=>!ids.has(a.id))];renderedMissing=extra.missing_assets??[];}}catch(error){renderedMissing=[error instanceof Error?error.message:String(error)];}}
 return {...collected(),rendered_media_missing:renderedMissing};
}
async function runSourceCollection(s:any){
 if(s.stage==='ads'&&s.input?.options?.ads_flow===COMPETITOR_FLOW){await competitorAgent(s);return;}
 if(s.stage==='ads'&&s.input?.options?.ads_internet&&s.input.options.ads_gethookd===false){await finishResult(s,{source_mode:'download_v1',ads:[],warnings:[],sources:[]});return;}

 await baza().query("UPDATE app_sessions SET message='Pobieranie materiałów źródłowych',updated_at=now() WHERE id=$1 AND status='running'",[s.id]);
 if(s.input.product?.evidence?.manual){await manualSourceCollection(s);return;}
 // Produkt z wyszukiwania z marką wskazaną przez operatorkę: reklamy tej marki zamiast marki reklamy źródłowej.
 if(s.stage==='ads'&&s.input.product?.evidence?.competitor){await brandAdsCollection(s,'competitor');return;}
 // Dodatkowe marki przy produkcie z wyszukiwania bez wskazanej marki: główną jest marka reklamy źródłowej.
 if(s.stage==='ads'&&s.input.product?.evidence?.extra_brands?.length&&Number(s.input.product.brand_id)>0){
  s.input.product.evidence.competitor={id:Number(s.input.product.brand_id),name:s.input.product.brand_name};await brandAdsCollection(s,'competitor');return;}
 if(s.stage==='store'){await finishResult(s,await archiveStorePage(s,storeTarget(s.input.product),page=>page));return;}
 const fetched=await sourceCall(s,'get_ad',{ad_id:Number(s.input.product.ad_id)});const source=Array.isArray(fetched?.data)?fetched.data[0]:fetched?.data;
 if(!source)throw new KnownToolError('Nie pobrano źródłowej reklamy.');
 let candidates=[source];const warnings:string[]=[];
 for(let page=1;page<=4;page++){
  const current=await getSession(s.id);const exposure=Number((await baza().query(gethookdExposureSql,[s.id])).rows[0].units);
  if(exposure+60>Number(current.budget_gethookd_units)){warnings.push('Osiągnięto limit pobierania reklam.');break;}
  const result=await sourceCall(s,'search_brand_ads',{page,limit:30,sort_column:'performance_score'});if(!result)break;
  candidates.push(...(Array.isArray(result.data)?result.data:[]));
  if(selectSourceAds(candidates,source,s.input.product).length>=10||result.meta?.has_more===false||!result.data?.length)break;
 }
 const selected=selectSourceAds(candidates,source,s.input.product);
 const full=selected.length?await sourceCall(s,'get_ads',{ad_ids:selected.map(a=>Number(a.id))}):null;
 const records=Array.isArray(full?.data)?full.data:selected;
 // Recheck detail records; search summaries cannot overrule a different product URL.
 const confirmed=selectSourceAds(records,source,s.input.product);
 const archive=confirmed.length?await sourceCall(s,'archive_ads_media',{ad_ids:confirmed.map(a=>Number(a.id)),primary_only:true}):null;
 const ads=confirmed.map(ad=>{const saved=archive?.ads?.find((a:any)=>Number(a.ad_id)===Number(ad.id));return {id:ad.id,title:ad.title,text:ad.body,brand_name:ad.brand?.name,days_active:ad.days_active,share_url:ad.share_url,media_url:ad.primary_media?.url,media_type:ad.primary_media?.type,format:sourceFormat(ad),media_asset_ids:(saved?.assets??[]).filter((a:any)=>/^(image|video)\//.test(a.mime_type)).map((a:any)=>a.id),metrics:{performance_score:ad.performance_score,used_count:ad.used_count},missing_assets:saved?.missing??[]};});
 const unique=await uniqueAdsByMedia(s.product_id,ads);if(unique.dropped.length)warnings.push(`Pominięto powtórzone kreacje (ten sam plik pod innym id reklamy): ${unique.dropped.length}.`);
 await finishResult(s,{source_mode:'download_v1',summary:'Pobrano reklamy produktu.',warnings,sources:unique.kept.filter(a=>a.share_url).map(a=>({title:'Reklama',url:a.share_url})),ads:unique.kept,count:unique.kept.length});
}
async function recoverAcknowledgedAssessments(s:any){
 // Tylko etapy agenta z inspect_media. „Własne kreacje” oceniają w swoim łańcuchu — tu kończyło się to błędem
 // „Agent wybrał narzędzie niedozwolone” po automatycznym wznowieniu.
 if(!allowed[s.stage as StageKey]?.includes('inspect_media'))return;
 const {rows}=await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='inspect_media' AND status='abandoned' AND provider_checkpoint->>'continuation_action'='resume' AND provider_checkpoint ? 'response_missing_acknowledged_at' ORDER BY created_at",[s.id]);
 for(const call of rows){
  const current=await getSession(s.id);if(current.status!=='running')return;
  await baza().query("UPDATE app_sessions SET message='Dokończenie oceny zapisanych materiałów',updated_at=now() WHERE id=$1 AND status='running'",[s.id]);
  await execute(current,{action:'inspect_media',arguments_json:JSON.stringify(call.arguments),reason:'Dokończenie oceny zapisanych materiałów',result_json:'{}'});
 }
}
async function runSession(id:string){
 const heartbeat=setInterval(()=>{void baza().query("UPDATE app_sessions SET lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=$1 AND status='running' AND worker_id=$2",[id,workerId]).catch(()=>{});},15000);heartbeat.unref();
 try{
  let s=await getSession(id);await recoverAcknowledgedAssessments(s);
  if(['ads','store'].includes(s.stage)){try{await runSourceCollection(s);}catch(error){
   // Zastępczy wynik „GetHookd nie odpowiedział” jest dla dawnego szukania. Agent konkurencji (wylogowany Instagram, brak dostępu
   // do maszyny we Flocie) kończy się swoim błędem — inaczej etap pokazywał błąd walidacji „summary” zamiast przyczyny.
   if(s.stage!=='ads'||!s.input?.options?.ads_internet||s.input.options.ads_flow===COMPETITOR_FLOW||error instanceof ShutdownSignal||error instanceof StoppedSignal)throw error;const current=await getSession(s.id);if(current.result?.internet||current.status!=='running')throw error;const uncertain=await baza().query("SELECT id FROM app_calls WHERE session_id=$1 AND paid=true AND status IN ('reserved','uncertain') LIMIT 1",[s.id]);if(uncertain.rows.length)throw error;const webCall=await baza().query("SELECT id FROM app_calls WHERE session_id=$1 AND tool=$2 LIMIT 1",[s.id,INTERNET_ADS_TOOL]);if(webCall.rows.length)throw error;await finishResult(s,{source_mode:'download_v1',ads:[],sources:[],warnings:[`GetHookd: ${error instanceof Error?error.message:String(error)}`]});}await prepareCopySources(s.product_id).catch(e=>console.error('[autopilot]',e instanceof Error?e.message:String(e)));return;}
  if(s.stage==='research'){await runResearch(s,chainDeps);await afterResearch(id);return;}
  if(s.stage==='creatives'&&s.input?.options?.creative_flow==='copy_v1'){await (s.input.options.agent_flow==='session_v1'?runCopySession:runCopy)(s,chainDeps);return;}
  if(s.stage==='own'){
   if(s.input.options?.own_translate_policy===OWN_TRANSLATE_POLICY){await runOwnTranslate(s,{...chainDeps,store:ownStore,copyAssetFrom:copyPatternAsset});return;}
   if(s.input.options?.own_flow==='brief_v2'){
    const current=(await baza().query("SELECT result->'selected_product' AS selected FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at DESC LIMIT 1",[s.product_id])).rows[0]?.selected;
    const outdated=researchOutdated(s.input.previous?.supplier?.selected_product,current,s.input.previous?.research,s.input.options?.supplier_materials_policy===SUPPLIER_MATERIALS_POLICY);
    if(current?.ready!==true||outdated)throw new KnownToolError(outdated??'Najpierw ukończ dobór produktu AliExpress.');
   }
   if(s.input.options?.own_film_policy===OWN_FILM_POLICY){await runOwnFilm(s,{...chainDeps,store:ownStore,copyAssetFrom:copyPatternAsset});return;}
   if(fastOwnFlow(s)){await runFastOwn(s,{...chainDeps,store:ownStore,copyAssetFrom:copyPatternAsset});return;}
   if(s.input.options?.agent_flow===OWN_SESSION_FLOW){await runOwnSession(s,{...chainDeps,store:ownStore,copyAssetFrom:copyPatternAsset});return;}
   await runOwn(s,{...chainDeps,store:ownStore,copyAssetFrom:copyPatternAsset});return;}
  if(s.stage==='brand'&&s.input?.options?.brand_flow==='research_v2'){await (s.input.options.agent_flow==='session_v1'?runBrandSession:runBrand)(s,chainDeps);return;}
  if(s.stage==='supplier'&&s.input?.options?.agent_flow==='session_v1'){await runSupplierAgent(s);return;}
  while(!shuttingDown){s=await getSession(id);if(s.status!=='running')return;if(new Date(s.deadline_at).getTime()<Date.now())throw new Error('Upłynął limit czasu etapu. Zapisane rezultaty można wznowić.');
   if(s.step>=s.max_steps)throw new Error('Osiągnięto limit kroków etapu. Zachowano zebrane materiały.');
   const step=s.step+1;await baza().query("UPDATE app_sessions SET step=$2,message=$3,updated_at=now() WHERE id=$1 AND status='running'",[id,step,`Agent pracuje nad etapem (${step}/${s.max_steps}).`]);
   const decision=await modelDecision(s,step);s=await getSession(id);if(s.status!=='running')return;
   await baza().query("UPDATE app_sessions SET message=$2,updated_at=now() WHERE id=$1 AND status='running'",[id,decision.reason]);
   if(decision.action==='finish'){if(s.stage==='supplier'&&await supplierPushback(s,JSON.parse(decision.result_json)))continue;try{await finishResult(s,JSON.parse(decision.result_json));return;}catch(error){await baza().query('INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,\'validation\',$2,\'{}\',\'complete\',$3,now())',[id,`finish-${step}`,{error:error instanceof Error?error.message:String(error)}]);continue;}}
   try{await execute(s,decision);}catch(error){if(error instanceof KnownToolError){await baza().query('INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,\'controller\',$2,\'{}\',\'complete\',$3,now())',[id,`control-${step}`,{error:error.message}]);continue;}throw error;}
  }
 }catch(error){if(error instanceof ShutdownSignal||error instanceof StoppedSignal)return;const uncertain=await baza().query("SELECT id FROM app_calls WHERE session_id=$1 AND status IN ('reserved','uncertain')",[id]);// Tylko własna sesja: po przejęciu przez inny proces (restart, wygasła dzierżawa) jego praca trwa — nie oznaczamy jej porażką.
  await baza().query("UPDATE app_sessions SET status=$2,error=$3,message=$3,finished_at=now(),updated_at=now(),lease_until=NULL WHERE id=$1 AND status='running' AND worker_id=$4",[id,uncertain.rows.length?'interrupted':'failed',error instanceof Error?error.message:String(error),workerId]);}
 finally{clearInterval(heartbeat);if(shuttingDown)await baza().query(`UPDATE app_sessions s SET
  status=CASE WHEN NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain') AND NOT ((c.tool IN ('research_step','research_deep','brand_step','copy_video_step','copy_video_review','internet_ads_step','stage_agent') AND COALESCE(c.provider_checkpoint ? 'sesja',false)) OR (c.tool='copy_provider' AND COALESCE(c.provider_checkpoint ? 'provider_id',false)))) AND step<max_steps AND reserved_usd<budget_usd THEN 'queued' ELSE 'interrupted' END,
  message='Zapisano bieżącą operację; kontynuacja po aktualizacji aplikacji.',worker_id=NULL,lease_until=NULL,updated_at=now()
  WHERE id=$1 AND status='running'`,[id]);}
}
let recoveringCopyCredits=false;
export async function resumeCopyCredits(){
 if(recoveringCopyCredits)return;recoveringCopyCredits=true;
 try{
  // Upgrade historical, explicitly refused requests too. Preserve all other uncertain outcomes and cancelled versions.
  const historical=(await baza().query(`SELECT c.* FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
   WHERE (s.stage='creatives' OR ${FILM_SESSION_SQL}) AND s.status IN ('failed','interrupted','partial') AND c.tool='copy_provider' AND c.status='failed' AND (c.cost_usd IS NULL OR c.cost_usd=0)
   AND NOT (COALESCE(c.provider_checkpoint,'{}'::jsonb) ? 'reserve_released') AND c.result::text ~* 'out of credits|insufficient credits'
   AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=s.product_id AND n.stage=s.stage AND ${marketSql('n')}=${marketSql('s')} AND n.created_at>s.created_at)
   AND EXISTS(SELECT 1 FROM ad_copy_jobs j WHERE j.id::text=c.arguments->>'job_id' AND j.status NOT IN ('produced','reviewed')) LIMIT 10`)).rows;
  for(const op of historical){if(!creditRefusal(op.result)||op.provider_checkpoint?.provider_id)continue;
   const c=await baza().connect();try{await c.query('BEGIN');await c.query('SELECT id FROM app_sessions WHERE id=$1 FOR UPDATE',[op.session_id]);
    const updated=await c.query(`UPDATE app_calls SET cost_usd=0,provider_checkpoint=COALESCE(provider_checkpoint,'{}')||jsonb_build_object('reserve_released',true,'credit_retry',true,'credit_refusals',1,'retry_after',now())
     WHERE id=$1 AND status='failed' AND NOT (COALESCE(provider_checkpoint,'{}'::jsonb) ? 'reserve_released') RETURNING id`,[op.id]);
    if(updated.rowCount)await c.query('UPDATE app_sessions SET reserved_usd=GREATEST(0,reserved_usd-$2),provider_retry_at=now(),message=$3 WHERE id=$1',[op.session_id,op.reserved_usd,COPY_RETRY_MESSAGE]);
    await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }
  // Pętla w dzienniku („Trwa wywołanie lub jego wynik jest nieznany” co ~3 s dla dwóch kopii): kopia z niepewnym
  // zleceniem dostawcy bez numeru zadania nigdy nie przejdzie resumeSession, a provider_retry_at zostawał w przeszłości, więc
  // każdy tick (i każde odświeżenie panelu) pytał o saldo i próbował od nowa. Taka kopia nie czeka już na kredyty, tylko
  // na rozliczenie zlecenia przez człowieka — panel pokazuje wtedy to zlecenie z akcją zamiast „wznowi się sama”.
  const blocked=(await baza().query(`UPDATE app_sessions s SET provider_retry_at=NULL,message=$1 WHERE (s.stage='creatives' OR ${FILM_SESSION_SQL}) AND s.provider_retry_at IS NOT NULL
   AND s.status IN ('failed','interrupted','partial') AND EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain') AND NOT (${RECOVERABLE_CALL_SQL})) RETURNING s.id`,[COPY_BLOCKED_MESSAGE])).rows;
  for(const {id} of blocked)console.error('[copy-credits-resume]',id,'czeka na rozliczenie zlecenia dostawcy — bez dalszych prób automatycznych');
  const candidates=(await baza().query(`SELECT s.id,s.product_id,s.stage,s.market_id,s.input FROM app_sessions s JOIN ai_product_search_results p ON p.id=s.product_id
   WHERE (s.stage='creatives' OR ${FILM_SESSION_SQL}) AND s.status IN ('failed','interrupted','partial') AND s.provider_retry_at<=now() AND p.deleted_at IS NULL
   AND s.reserved_usd<s.budget_usd AND s.step<s.max_steps
   AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=s.product_id AND n.stage=s.stage AND ${marketSql('n')}=${marketSql('s')} AND n.created_at>s.created_at)
   ORDER BY s.provider_retry_at LIMIT 10`)).rows;
  // Kopia kraju powielona z rynku głównego dawnym uzupełnianiem (kraj dostaje tylko odpowiedniki ulubionych) — bez ponowień.
  const live:any[]=[];
  for(const row of candidates){if(await zastapionaKopiami(row))await baza().query('UPDATE app_sessions SET provider_retry_at=NULL WHERE id=$1',[row.id]);else live.push(row);}
  if(!live.length)return;
  // Check credits without starting a billable model turn while the upstream account is still empty.
  let credits:number;try{credits=await higgsfieldCredits();}catch{await baza().query("UPDATE app_sessions SET provider_retry_at=now()+interval '1 minute' WHERE id=ANY($1::uuid[]) AND provider_retry_at<=now()",[live.map(c=>c.id)]);return;}
  for(const {id} of live){
   const needed=(await baza().query(`SELECT MAX(CASE WHEN jsonb_typeof(result->'required_credits')='number' THEN (result->>'required_credits')::numeric ELSE 1 END) AS credits FROM app_calls WHERE session_id=$1 AND tool='copy_provider' AND status='failed' AND provider_checkpoint->>'credit_retry'='true'`,[id])).rows[0]?.credits;
   if(credits<Math.max(1,Number(needed??1))){await baza().query("UPDATE app_sessions SET provider_retry_at=now()+interval '1 minute' WHERE id=$1 AND provider_retry_at<=now()",[id]);continue;}
   // Ta sama kolejka wznawia kopię po uzgodnieniu zlecenia z historią dostawcy (copy-reconcile.ts) — wtedy bez mowy o kredytach.
   const reason=(await baza().query(`SELECT bool_or(provider_checkpoint->>'credit_retry'='true') AS credits FROM app_calls WHERE session_id=$1 AND tool='copy_provider' AND status='failed'`,[id])).rows[0]?.credits
    ?'Kredyty dostawcy są dostępne — kopia wznowiona automatycznie.':'Zlecenie u dostawcy uzgodnione — kopia wznowiona automatycznie.';
   try{const result=await resumeSession(id,{automatic_copy_credits:true});if(result.status==='queued')await baza().query("UPDATE app_sessions SET provider_retry_at=NULL,message=$2 WHERE id=$1 AND status='queued'",[id,reason]);}
   catch(e){
    // Każda inna odmowa: następna próba za 10 minut, nie w następnym ticku (jeden wpis w dzienniku na próbę).
    await baza().query("UPDATE app_sessions SET provider_retry_at=now()+interval '10 minutes' WHERE id=$1 AND provider_retry_at<=now()",[id]);
    console.error('[copy-credits-resume]',id,e instanceof Error?e.message:String(e));
   }
  }
 }finally{recoveringCopyCredits=false;}
}
export async function recoverStale(){
 await collectCopyAnalyses().catch(e=>console.error('[copy-analysis-receipt]',e instanceof Error?e.message:String(e)));
 // Zlecenia kopii bez numeru zadania uzgadniamy z historią Higgsfield, zanim kolejka kredytów zdecyduje o wznowieniu.
 await reconcileCopyIntents().catch(e=>console.error('[copy-reconcile]',e instanceof Error?e.message:String(e)));
 await resumeCopyCredits().catch(e=>console.error('[copy-credits]',e instanceof Error?e.message:String(e)));
 // „Najnowsza sesja etapu” liczona w obrębie rynku: PL i DE tego samego produktu odzyskują się niezależnie.
 // A panel rollout does not stop the environment's agent. Continue collecting its SAME run, including media receipts
 // that the agent has not written yet; no fresh model or generation submission is allowed by this recovery.
 await baza().query(`UPDATE app_sessions s SET status='queued',error=NULL,finished_at=NULL,
  deadline_at=CASE WHEN ${FILM_LANE_SQL} THEN GREATEST(deadline_at,now()+interval '3 hours') ELSE now()+interval '3 hours' END,
  message='Odbiór kopii ze środowiska wykonawczego',updated_at=now(),worker_id=NULL,lease_until=NULL
  WHERE (stage='creatives' OR ${FILM_LANE_SQL}) AND (status='interrupted' OR status='running' AND lease_until<now())
  AND EXISTS(SELECT 1 FROM ai_product_search_results p WHERE p.id=s.product_id AND p.deleted_at IS NULL)
  AND EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.tool IN ('copy_video_step','copy_video_review') AND c.status IN ('reserved','uncertain') AND c.provider_checkpoint->>'runtime'='srodowisko' AND c.provider_checkpoint ? 'sesja')
  AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=s.product_id AND n.stage=s.stage AND ${marketSql('n')}=${marketSql('s')} AND n.created_at>s.created_at)
  AND NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain') AND c.tool NOT IN ('copy_provider','copy_video_step','copy_video_review'))`);
 // A film session interrupted after the author finished resumes its film production from the saved receipts.
 await baza().query(`UPDATE app_sessions s SET status='queued',error=NULL,finished_at=NULL,message='Odbiór produkcji filmu ze środowiska wykonawczego',updated_at=now(),worker_id=NULL,lease_until=NULL
  WHERE ${FILM_LANE_SQL} AND status='interrupted' AND deadline_at>now() AND reserved_usd<budget_usd AND step<max_steps
  AND EXISTS(SELECT 1 FROM ai_product_search_results p WHERE p.id=s.product_id AND p.deleted_at IS NULL)
  AND EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.tool='copy_video_step')
  AND NOT EXISTS(SELECT 1 FROM app_sessions n WHERE n.product_id=s.product_id AND n.stage=s.stage AND ${marketSql('n')}=${marketSql('s')} AND n.created_at>s.created_at)
  AND NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain') AND NOT (${RECOVERABLE_CALL_SQL}))`);
 // Późne potwierdzenie po utracie POST: odnajdujemy wyłącznie istniejące operacje.
 const pending=await baza().query(`SELECT c.id,c.provider_checkpoint FROM app_calls c JOIN app_sessions s ON s.id=c.session_id
  WHERE s.status='interrupted' AND s.stage IN ('research','brand','creatives') AND s.deadline_at>now()
  AND c.tool IN ('research_step','research_deep','brand_step','copy_video_step','copy_video_review') AND c.status IN ('reserved','uncertain')
  AND c.provider_checkpoint ? 'submission_key' AND NOT (c.provider_checkpoint ? 'sesja') AND c.provider_checkpoint->>'runtime'='srodowisko' LIMIT 4`);
 for(const call of pending.rows){try{
  const handle=await srodowiskoSesje(call.provider_checkpoint.execution).znajdzZlecenie(call.provider_checkpoint.submission_key);
  await baza().query("UPDATE app_calls SET provider_checkpoint=provider_checkpoint||$2::jsonb WHERE id=$1 AND status IN ('reserved','uncertain')",[call.id,JSON.stringify({...handle,reconciled_at:new Date().toISOString()})]);
 }catch{}}
 await baza().query(`UPDATE app_sessions s SET status='queued',error=NULL,finished_at=NULL,message='Odnaleziono zlecony krok; odbiór zapisanej pracy',updated_at=now(),worker_id=NULL,lease_until=NULL
  WHERE ${LONG_LANE_SQL} AND status='interrupted' AND deadline_at>now() AND step<max_steps AND reserved_usd<budget_usd
  AND EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain'))
  AND NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain') AND NOT ((c.tool IN ('research_step','research_deep','brand_step','copy_video_step','copy_video_review') AND COALESCE(c.provider_checkpoint ? 'sesja',false)) OR (c.tool='copy_provider' AND COALESCE(c.provider_checkpoint ? 'provider_id',false))))`);
 await baza().query(`UPDATE app_sessions s SET status='queued',message='Automatyczne wznowienie przerwanego pobierania sklepu',deadline_at=now()+interval '45 minutes',updated_at=now(),worker_id=NULL,lease_until=NULL
  WHERE stage='store' AND status='running' AND lease_until<now() AND NOT EXISTS(SELECT 1 FROM app_calls WHERE session_id=s.id AND paid=true);
  UPDATE app_calls c SET status='retryable' FROM app_sessions s WHERE c.session_id=s.id AND s.stage='store' AND s.status='queued' AND c.paid=false AND c.status IN ('reserved','uncertain','failed')`);
 // Research i marka po restarcie: jedyne niezakończone płatne operacje mają zapisany uchwyt
 // przebiegu środowiska, więc wznowienie tylko ODCZYTUJE ten sam przebieg — nic nie zleca ponownie.
 await baza().query(`UPDATE app_sessions s SET status='queued',message='Odbiór zleconego kroku po restarcie aplikacji',updated_at=now(),worker_id=NULL,lease_until=NULL
  WHERE ${LONG_LANE_SQL} AND status='running' AND lease_until<now() AND deadline_at>now()
  AND NOT EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.paid=true AND c.status IN ('reserved','uncertain') AND NOT ((c.tool IN ('research_step','research_deep','brand_step','copy_video_step','copy_video_review') AND COALESCE(c.provider_checkpoint ? 'sesja',false)) OR (c.tool='copy_provider' AND COALESCE(c.provider_checkpoint ? 'provider_id',false))))`);
 await baza().query("UPDATE app_sessions SET status='interrupted',message='Proces został przerwany. Zapisano wyniki i pliki; można wznowić bez ponawiania rozliczonych operacji.',finished_at=now(),updated_at=now(),worker_id=NULL,lease_until=NULL WHERE status='running' AND lease_until<now()");
 await orphanedCallsUncertain();
 await releaseUnstartedReserves().catch(e=>console.error('[unstarted-reserves]',e instanceof Error?e.message:String(e)));
 // Na końcu: drogi, które tylko odbierają zlecony już krok (wyżej), mają pierwszeństwo przed ponowieniem.
 await autoRecoveryTick({resume:resumeSession,recoverable:recoverablePaidCall}).catch(e=>console.error('[auto-recovery]',e instanceof Error?e.message:String(e)));
}
/** Restart aplikacji w trakcie płatnej operacji (np. ocena kreacji przerwana wdrożeniem) nie może blokować na stałe
 * „Popraw”, „Podobne” i nowych kreacji. Operacja bez uchwytu u dostawcy zostawała
 * „reserved”: nie dało się jej ani wznowić, ani potwierdzić. Teraz staje się „uncertain” z opisem —
 * operatorka widzi „Wznów” i sama potwierdza nieznany wynik (bez automatycznego ponawiania). */
export { ORPHANED_CALL };
/** A provider answer without a started job (e.g. Higgsfield preset recommendation „No job submitted”) was recorded as failed
 * with cost 0 before such answers released their reserve. Release each one exactly once. */
export async function releaseUnstartedReserves(){
 const {rows}=await baza().query(`SELECT c.id,c.session_id FROM app_calls c WHERE c.tool='copy_provider' AND c.status='failed' AND COALESCE(c.cost_usd,0)=0 AND c.reserved_usd>0
  AND NOT COALESCE((c.provider_checkpoint->>'reserve_released')::boolean,false) AND NOT (COALESCE(c.provider_checkpoint,'{}'::jsonb) ? 'provider_id')
  AND c.result::text ~* 'no job submitted' LIMIT 20`);
 for(const op of rows){
  const db=await baza().connect();
  try{
   await db.query('BEGIN');await db.query('SELECT id FROM app_sessions WHERE id=$1 FOR UPDATE',[op.session_id]);
   const r=await db.query(`UPDATE app_calls SET cost_usd=0,provider_checkpoint=COALESCE(provider_checkpoint,'{}')||'{"reserve_released":true}'::jsonb
    WHERE id=$1 AND status='failed' AND NOT COALESCE((provider_checkpoint->>'reserve_released')::boolean,false) RETURNING reserved_usd`,[op.id]);
   if(r.rowCount)await db.query('UPDATE app_sessions SET reserved_usd=GREATEST(0,reserved_usd-$2),updated_at=now() WHERE id=$1',[op.session_id,r.rows[0].reserved_usd]);
   await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
 }
}
async function orphanedCallsUncertain(){
 // copy_provider wykonuje i zgłasza zewnętrzna maszyna (finish_operation), nie ten proces — restart panelu jej nie przerywa.
 // Przywracamy rezerwację, którą starsza wersja tej funkcji błędnie oznaczyła.
 await baza().query("UPDATE app_calls SET status='reserved',error=NULL,finished_at=NULL WHERE tool='copy_provider' AND status='uncertain' AND error=$1",[ORPHANED_CALL]);
 // Odmowa dostawcy przed startem zapisana wcześniej jako „uncertain” (zob. refusedBeforeStart w copy-video-api).
 await baza().query(`UPDATE app_calls SET status='failed',cost_usd=0 WHERE tool='copy_provider' AND status='uncertain' AND NOT (COALESCE(provider_checkpoint,'{}'::jsonb) ? 'provider_id')
  AND COALESCE(result->>'provider_id_returned','false')<>'true' AND result->>'provider_id' IS NULL AND result::text ~* $1`,[REFUSED_BEFORE_START_RE]);
 await baza().query(`UPDATE app_calls c SET status='uncertain',error=$1,finished_at=now() FROM app_sessions s
  WHERE c.session_id=s.id AND s.status='interrupted' AND COALESCE(s.finished_at,s.updated_at)<now()-interval '2 minutes'
  AND c.paid=true AND c.status='reserved' AND c.tool<>'copy_provider'
  AND NOT (COALESCE(c.provider_checkpoint,'{}'::jsonb) ?| array['operation_id','sesja','submission_key','provider_id'])`,[ORPHANED_CALL]);
}
const longLane=new Set<string>();let claimingLong=false;
const longLaneLimit=()=>Math.max(1,Math.min(4,Number(process.env.RESEARCH_CONCURRENCY)||2));
async function longLaneTick(){
 if(claimingLong||shuttingDown)return;claimingLong=true;
 try{
  while(!shuttingDown&&longLane.size<longLaneLimit()){
   const {rows}=await baza().query(`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND ${LONG_LANE_SQL} AND NOT ${COPY_LANE_SQL} AND NOT ${BRAND_LANE_SQL} ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,[workerId]);
   if(!rows[0])return;const id=rows[0].id as string;longLane.add(id);
   void runSession(id).catch(e=>console.error('[research]',e instanceof Error?e.message:String(e))).finally(()=>{longLane.delete(id);void longLaneTick().catch(()=>{});});
  }
 }finally{claimingLong=false;}
}
// Paleta i równoległe logo nie korzystają ze slotów długich sesji badawczych.
const brandLane=new Set<string>();let claimingBrand=false;
const brandLaneLimit=()=>Math.max(1,Math.min(4,Number(process.env.BRAND_CONCURRENCY)||2));
async function brandLaneTick(){
 if(claimingBrand||shuttingDown)return;claimingBrand=true;
 try{
  while(!shuttingDown&&brandLane.size<brandLaneLimit()){
   const {rows}=await baza().query(`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND ${BRAND_LANE_SQL} ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,[workerId]);
   if(!rows[0])return;const id=rows[0].id as string;brandLane.add(id);
   void runSession(id).catch(e=>console.error('[brand]',e instanceof Error?e.message:String(e))).finally(()=>{brandLane.delete(id);void brandLaneTick().catch(()=>{});});
  }
 }finally{claimingBrand=false;}
}
const copyLane=new Set<string>();let claimingCopy=false;
const copyLaneLimit=()=>Math.max(1,Math.min(2,Number(process.env.COPY_CONCURRENCY)||1));
/** Agent sesji nadal pracuje w środowisku wykonawczym: tura z zapisanym uchwytem sesji środowiska, której panel jeszcze nie odebrał. */
const LIVE_RUN_SQL=(session:string)=>`EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=${session} AND c.status='reserved' AND c.tool IN (${FLEET_SESSION_TOOLS.map(t=>`'${t}'`).join(',')})
 AND c.provider_checkpoint->>'runtime'='srodowisko' AND COALESCE(c.provider_checkpoint->>'sesja','')<>'')`;
/**
 * Zajęcie sesji pasa kopii. Przy wdrożeniu nowy pod potrafił brać z kolejki inną, starszą kopię, zanim stary oddał swoją,
 * więc oddana czekała, choć jej agent dalej pracował w środowisku. Limit liczy więc kopie trzymane przez wszystkie pody (żywa dzierżawa), a z kolejki
 * najpierw idą sesje, których agent nadal pracuje: ich odbiór nie czeka za nową produkcją.
 */
export const COPY_CLAIM_SQL=`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND ${COPY_LANE_SQL}
 AND (SELECT count(*) FROM app_sessions r WHERE r.status='running' AND r.lease_until>now() AND r.stage='creatives' AND COALESCE(r.input->'options'->>'creative_flow','')='copy_v1')<$2
 ORDER BY ${LIVE_RUN_SQL('app_sessions.id')} DESC,created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`;
export const COPY_LANE_LOCK=[982771,44];
export async function claimCopySession(limit=copyLaneLimit()):Promise<string|null>{
 const db=await baza().connect();
 try{
  await db.query('BEGIN');
  // Dwa pody w trakcie wdrożenia zajmują miejsca po kolei: zapytanie po blokadzie widzi zajęcie poprzedniego.
  await db.query('SELECT pg_advisory_xact_lock($1,$2)',COPY_LANE_LOCK);
  const {rows}=await db.query(COPY_CLAIM_SQL,[workerId,limit]);
  await db.query('COMMIT');return (rows[0]?.id as string|undefined)??null;
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
async function copyLaneTick(){
 if(claimingCopy||shuttingDown)return;claimingCopy=true;
 try{
  while(!shuttingDown&&copyLane.size<copyLaneLimit()){
   const id=await claimCopySession();
   if(!id)return;copyLane.add(id);
   void runSession(id).catch(e=>console.error('[copy]',e instanceof Error?e.message:String(e))).finally(()=>{copyLane.delete(id);void copyLaneTick().catch(()=>{});});
  }
 }finally{claimingCopy=false;}
}
const agentLane=new Set<string>();let claimingAgent=false;
const agentLaneLimit=()=>Math.max(1,Math.min(8,Number(process.env.AGENT_CONCURRENCY)||4));
async function agentLaneTick(){
 if(claimingAgent||shuttingDown)return;claimingAgent=true;
 try{
  while(!shuttingDown&&agentLane.size<agentLaneLimit()){
   const {rows}=await baza().query(`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND ${AGENT_LANE_SQL} ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,[workerId]);
   if(!rows[0])return;const id=rows[0].id as string;agentLane.add(id);
   void runSession(id).catch(e=>console.error('[agent]',e instanceof Error?e.message:String(e))).finally(()=>{agentLane.delete(id);void agentLaneTick().catch(()=>{});});
  }
 }finally{claimingAgent=false;}
}
const ownLane=new Set<string>();let claimingOwn=false;
const ownLaneLimit=()=>Math.max(1,Math.min(6,Number(process.env.OWN_CONCURRENCY)||3));
async function ownLaneTick(){
 if(claimingOwn||shuttingDown)return;claimingOwn=true;
 try{
  while(!shuttingDown&&ownLane.size<ownLaneLimit()){
   const {rows}=await baza().query(`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND ${OWN_LANE_SQL} AND NOT ${FILM_LANE_SQL} ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,[workerId]);
   if(!rows[0])return;const id=rows[0].id as string;ownLane.add(id);
   void runSession(id).catch(e=>console.error('[own]',e instanceof Error?e.message:String(e))).finally(()=>{ownLane.delete(id);void ownLaneTick().catch(()=>{});});
  }
 }finally{claimingOwn=false;}
}
const filmLane=new Set<string>();let claimingFilm=false;
const filmLaneLimit=()=>Math.max(1,Math.min(4,Number(process.env.FILM_CONCURRENCY)||2));
async function filmLaneTick(){
 if(claimingFilm||shuttingDown)return;claimingFilm=true;
 try{
  while(!shuttingDown&&filmLane.size<filmLaneLimit()){
   const {rows}=await baza().query(`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND ${FILM_LANE_SQL} ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,[workerId]);
   if(!rows[0])return;const id=rows[0].id as string;filmLane.add(id);
   void runSession(id).catch(e=>console.error('[film]',e instanceof Error?e.message:String(e))).finally(()=>{filmLane.delete(id);void filmLaneTick().catch(()=>{});});
  }
 }finally{claimingFilm=false;}
}
/** Zależności autopilota produktu: te same drogi co przyciski panelu („Pobierz…”, „Wznów z zapisanych danych”, „Zatwierdź markę”,
 *  „Generuj” we Własnych, „Zbuduj sklep”). Kreator sklepu ładowany przy użyciu (store-builder importuje ten moduł). */
export const autopilotDeps:AutopilotDeps={start:createStage,resume:(id:string)=>resumeSession(id),recoverable:recoverablePaidCall,
 approve:approveBrand,copyAds:async(productId:string)=>(await competitorAdIds(productId)).size,build:(productId,ids)=>import('./store-builder').then(m=>m.autopilotStoreBuild(productId,ids))};
export async function workerTick(){
 if(shuttingDown)return;
 // Build tego poda żyje (app-build.ts): starszy pod w trakcie wdrożenia zostawia mu jego sesje.
 await reportBuild().catch(e=>console.error('[app-build]',e instanceof Error?e.message:String(e)));
 await regenerationQueueTick(createStage);
 if(shuttingDown)return;
 await autopilotTick(autopilotDeps).catch(e=>console.error('[autopilot]',e instanceof Error?e.message:String(e)));
 if(shuttingDown)return;
 void brandLaneTick().catch(e=>console.error('[brand]',e instanceof Error?e.message:String(e)));
 void longLaneTick().catch(e=>console.error('[research]',e instanceof Error?e.message:String(e)));
 void copyLaneTick().catch(e=>console.error('[copy]',e instanceof Error?e.message:String(e)));
 void ownLaneTick().catch(e=>console.error('[own]',e instanceof Error?e.message:String(e)));
 void filmLaneTick().catch(e=>console.error('[film]',e instanceof Error?e.message:String(e)));
 void agentLaneTick().catch(e=>console.error('[agent]',e instanceof Error?e.message:String(e)));
 if(active)return;active=true;
 try{
  await recoverStale();const {rows}=await baza().query(`UPDATE app_sessions SET ${CLAIM_SET} WHERE id=(SELECT id FROM app_sessions WHERE ${QUEUED_SQL} AND NOT ${LONG_LANE_SQL} AND NOT ${OWN_LANE_SQL} AND NOT ${AGENT_LANE_SQL} ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,[workerId]);
  if(rows[0])await runSession(rows[0].id);
 }finally{active=false;}
}
export async function stopWorker(){shuttingDown=true;const deadline=Date.now()+1800000;while((active||longLane.size||brandLane.size||ownLane.size||filmLane.size||copyLane.size||agentLane.size)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,250));}
