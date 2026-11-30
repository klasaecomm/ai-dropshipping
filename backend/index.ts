import {supplierPanel} from './supplier-panel';
import { z } from 'zod';
import { baza,initDb } from './db';
import { reportBuild } from './app-build';
import {registerStoreReferences} from './store-file-manifest';
import {cleanupMode,cleanupTick} from './store-version-cleanup';
import { STAGES,type StageKey } from './types';
import { publicAsset,serveAsset } from './assets';
import { refreshSupplierOffer } from './supplier-refresh';
import { prepareCopySources,autopilotDeps,createStage,deleteProduct,restoreProduct,getProduct,getSession,getStages,sessionRow,productRow,cancelSession,dismissSession,resumeSession,revalidateSupplierSession,acceptSupplierFlags,rejectSupplierProposal,chooseSupplierShipping,keepResearchForOffer,workerTick,stopWorker,recoverStale,PRODUCT_QUERY,modelTimeoutContinuationInfo,recoverablePaidCall,approveBrand } from './workflow';
import { autopilotState,autopilotStates,skipAutopilotCopies,startAutopilot,stopAutopilot } from './product-autopilot';
import { listStages,productMarkets } from './product-list';
import { addProductMarkets,fillMarketOwn,fillProduct,productMarketView,removeProductMarket,retryMarketFill,setMarketFill } from './product-market-fill';
import { addToCampaigns,approveProductPublish,finaleView,launchProductCampaigns,resumeFinale,revokeProductPublish,setCampaignFavorite } from './product-finale';
import { mediaCapabilities } from './media-tools';
import { configured } from './search/runner';
import { runSearchSession as runSearch,stopSearchAgents } from './search/agent';
import { SETTINGS as SEARCH_SETTINGS } from './search/policy';
import { createSession,listSessions,session as searchSession,knownProducts,reconcileSessions,resumeSearch,searchResumeInfo } from './search/store';
import { searchContext } from './fleet';
import { InstagramOptions,instagramSettings,instagramStatus,startInstagramCheck,instagramDetail,REVIEW_LABELS } from './search/instagram';
import { mozliwosci, sesja as sesjaSrodowiska } from './srodowisko';
import { missingResponseRecoveryInfo } from './response-recovery';
import { settleProviderNotStarted } from './copy-video-api';
import { copyRecoveryState } from './copy-reconcile';
import {storeBuildTick} from './store-runtime';
import { createManualProduct, chooseSourceBrand, setCompetitor, startLinkedSuppliers, addExtraBrand, removeExtraBrand } from './manual-create';
import { addCompetitorMaterials, removeCompetitorMaterial, saveCompetitorIdentity, saveCompetitorLogo, setAdExcluded, type UploadedFile } from './competitor-edit';
import { ownRoutes } from './own/routes';
import { MARKET_PROFILES,marketCapabilities,marketProfile,marketSetting,saveMarketSetting } from './markets';
import { CURRENCY_RULES } from '../shared/markets';
import { latestSupplier,productColors,saveProductColors } from './product-colors';
import {launchTick} from './store-launch';
import {domainAgentTick} from './store-domain-agent';
import {anatomyTick,anatomyView} from './product-anatomy';
import {inboxTick} from './store-inbox';
import {copyVideoProgress,recoverableCopyAssets,recoverCopyAsset} from './copy-recovery';
import {facebookQueue} from './facebook-pages';
import {productSummary} from './product-summary';
export { initDb } from './db';
const UUID=z.string().uuid();
const json=(value:any,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
async function body(req:Request){const text=await req.text();if(text.length>100000)throw new Error('Żądanie jest zbyt duże.');return text?JSON.parse(text):{};}
const safe=async(fn:()=>Promise<Response|null>)=>{try{return await fn();}catch(error){return json({error:error instanceof Error?error.message:'Nie udało się wykonać operacji.'},error instanceof z.ZodError?400:409);}};
/** Rynek widoku: ?market= z panelu (karta pokazuje to, co wybrała), inaczej bieżący globalny default. */
// Podgląd sesji odpytywany co kilka sekund nie sprząta zawieszonych sesji przy każdym odczycie (wydajność):
// robi to worker w każdym cyklu, a odczyt najwyżej raz na 30 s.
let staleCheckedAt=0;
const recoverStaleThrottled=async()=>{if(Date.now()-staleCheckedAt<30_000)return;staleCheckedAt=Date.now();await recoverStale();};
async function viewMarket(url:URL){const m=url.searchParams.get('market');return m&&marketProfile(m)?m:(await marketSetting()).market_id;}
export async function handler(req:Request):Promise<Response|null>{return safe(async()=>{
 const url=new URL(req.url);const path=url.pathname;
 if(path==='/api/capabilities'&&req.method==='GET')return json({search:configured(),media:mediaCapabilities()});
 // Rynek docelowy: jeden globalny profil dla nowych prac. Zmiana niczego nie publikuje, nie kupuje i nie
 // przelicza cen live — dotyczy tylko kolejnych zleceń. expected_revision chroni przed nadpisaniem z nieaktualnej karty.
 // Możliwości profilu (bez zgadywania): teksty i mowa generatorów, napisy sklepu, maile zamówień, waluta z polityką ceny.
 if(path==='/api/markets'&&req.method==='GET')return json({profiles:MARKET_PROFILES.map(m=>({...m,capabilities:marketCapabilities(m)})),currencies:CURRENCY_RULES,setting:await marketSetting()});
 if(path==='/api/settings/market'&&req.method==='GET')return json(await marketSetting());
 // Wiele krajów naraz: market_ids w kolejności (pierwszy = główny); stary panel wysyła jeden market_id.
 if(path==='/api/settings/market'&&req.method==='PUT'){const input=z.object({market_ids:z.array(z.string().min(5).max(10)).min(1,'Zaznacz co najmniej jeden kraj.').max(MARKET_PROFILES.length).optional(),market_id:z.string().min(5).max(10).optional(),expected_revision:z.number().int().min(0)})
  .refine(v=>!!v.market_ids||!!v.market_id,'Zaznacz co najmniej jeden kraj.').parse(await body(req));return json(await saveMarketSetting(input.market_ids??input.market_id!,input.expected_revision,'panel'));}
 if(path==='/api/products'&&req.method==='GET'){
  // Usunięte produkty nie wiszą na liście; ?deleted=1 pokazuje je osobno, z powodem i „Przywróć”.
  const deleted=url.searchParams.get('deleted')==='1';
  const {rows}=await baza().query(PRODUCT_QUERY+(deleted?' WHERE p.deleted_at IS NOT NULL ORDER BY p.deleted_at DESC':' WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC'));
  // Stan autopilota (▶) przy każdym produkcie: lista liczy go do „W toku”, a karta pokazuje etap albo powód zatrzymania.
  // Lista bierze streszczenia etapów wszystkich produktów naraz (product-list.ts); evidence to to samo co ad.
  // Kolejka Stron na Facebooku: start i wstrzymanie są wspólne dla kolejki, ścieżka produktu pokazuje je przy „w kolejce”.
  // Kraje produktu z flagami i stanem pracy rynku (product-list.ts productMarkets) — jedno zapytanie dla całej listy.
  const [autopilot,stages,facebook,markets]=await Promise.all([autopilotStates(rows.map(row=>row.id)),viewMarket(url).then(market=>listStages(rows,market)),facebookQueue().catch(()=>null),productMarkets(rows.map(row=>String(row.id)))]);
  const products=rows.map(row=>{const {evidence,...product}=productRow(row);return {...product,stages:stages.get(String(row.id))??[],autopilot:autopilot.get(row.id)??null,markets:markets.get(String(row.id))??[]};});
  return json({products,facebook});
 }
 // „Dodaj własny produkt”: zdjęcia (multipart) albo link do AliExpress i opcjonalnie marka do wzorowania.
 if(path==='/api/products/manual'&&req.method==='POST'){
  const form=await req.formData();const text=(k:string)=>{const v=form.get(k);return typeof v==='string'?v:'';};
  const photos=[];for(const f of form.getAll('photos'))if(f&&typeof f!=='string'&&(f as File).size>0){const file=f as File;photos.push({bytes:Buffer.from(await file.arrayBuffer()),mimeType:file.type,name:file.name});}
  const created=await createManualProduct({name:text('name'),description:text('description'),aliexpress_url:text('aliexpress_url'),brand_query:text('brand_query'),instagram_screenshot:text('instagram_screenshot')==='on'},photos);
  void workerTick().catch(e=>console.error('[worker]',e.message));return json(created,201);
 }
 const own=await ownRoutes(req,path,{json,body});if(own)return own;
 // Liczby przy zakładkach Sprzedaż i Poczta produktu: zamówienia i nieprzeczytane wiadomości, sama baza.
 const summary=path.match(/^\/api\/products\/([^/]+)\/summary$/);
 if(summary&&req.method==='GET')return json(await productSummary(UUID.parse(summary[1])));
 // Ptaszek „Gotowy do kampanii” na karcie produktu — tylko oznaczenie, nic nie uruchamia.
 const ready=path.match(/^\/api\/products\/([^/]+)\/campaign-ready$/);
 if(ready&&req.method==='POST'){const id=UUID.parse(ready[1]);const {value}=z.object({value:z.boolean()}).parse(await body(req));
  const r=await baza().query('UPDATE ai_product_search_results SET campaign_ready_at=CASE WHEN $2 THEN COALESCE(campaign_ready_at,now()) END WHERE id=$1 AND deleted_at IS NULL RETURNING campaign_ready_at',[id,value]);
  if(!r.rowCount)return json({error:'Nie znaleziono produktu.'},404);return json({campaign_ready_at:r.rows[0].campaign_ready_at});}
 // Przypięcie produktu nad listą (jak przypięty post na Instagramie) — tylko oznaczenie, nic nie uruchamia.
 const pin=path.match(/^\/api\/products\/([^/]+)\/pin$/);
 if(pin&&req.method==='POST'){const id=UUID.parse(pin[1]);const {value}=z.object({value:z.boolean()}).parse(await body(req));
  const r=await baza().query('UPDATE ai_product_search_results SET pinned_at=CASE WHEN $2 THEN COALESCE(pinned_at,now()) END WHERE id=$1 AND deleted_at IS NULL RETURNING pinned_at',[id,value]);
  if(!r.rowCount)return json({error:'Nie znaleziono produktu.'},404);return json({pinned_at:r.rows[0].pinned_at});}
 let match=path.match(/^\/api\/products\/([^/]+)\/(delete|restore)$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);
  if(match[2]==='restore')return json(await restoreProduct(id));
  const {reason,stop}=z.object({reason:z.string().trim().max(1000).default(''),stop:z.boolean().default(false)}).parse(await body(req));return json(await deleteProduct(id,reason,stop));}
 // Dodatkowe marki do wzorowania: dodanie i usunięcie; reklamy wszystkich marek pobierają się od nowa.
 match=path.match(/^\/api\/products\/([^/]+)\/competitor\/extra(\/remove)?$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const b=await body(req);
  const r=match[2]?await removeExtraBrand(id,z.object({index:z.number().int().min(0).max(10)}).parse(b).index):await addExtraBrand(id,z.object({value:z.string().max(300)}).parse(b).value);
  void workerTick().catch(e=>console.error('[worker]',e.message));return json(r,202);}
 // Konkurent uzupełniany ręcznie: nazwa, sklep, profile, logo, materiały i „nie pasuje do produktu” — każda część osobno.
 match=path.match(/^\/api\/products\/([^/]+)\/competitor\/(identity|logo|materials|materials\/remove|exclude)$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);
  const files=async(form:FormData,key:string)=>{const out:UploadedFile[]=[];for(const f of form.getAll(key))if(f&&typeof f!=='string'&&(f as File).size>0){const file=f as File;out.push({bytes:Buffer.from(await file.arrayBuffer()),name:file.name,type:file.type});}return out;};
  if(match[2]==='identity'){const r=await saveCompetitorIdentity(id,await body(req));if(r.started)void workerTick().catch(e=>console.error('[worker]',e.message));return json(r);}
  if(match[2]==='logo'){const form=/multipart\/form-data/i.test(req.headers.get('content-type')??'')?await req.formData():null;return json(await saveCompetitorLogo(id,form?(await files(form,'logo'))[0]??null:null));}
  if(match[2]==='materials'){const form=await req.formData();const link=form.get('links');return json(await addCompetitorMaterials(id,await files(form,'files'),typeof link==='string'?link:''));}
  if(match[2]==='materials/remove')return json(await removeCompetitorMaterial(id,z.object({id:z.string().min(3).max(80)}).parse(await body(req)).id));
  const {ad_id,excluded,reason}=z.object({ad_id:z.coerce.string().min(1).max(120),excluded:z.boolean(),reason:z.string().max(300).default('')}).parse(await body(req));
  return json(await setAdExcluded(id,ad_id,excluded,reason));}
 match=path.match(/^\/api\/products\/([^/]+)\/competitor$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const {value,reset}=z.object({value:z.string().max(300).default(''),reset:z.boolean().default(false)}).parse(await body(req));const r=await setCompetitor(id,value,reset);void workerTick().catch(e=>console.error('[worker]',e.message));return json(r,202);}
 // Kraje produktu z uzupełnianiem (product-market-fill.ts): lista krajów ze stanem reklam, sklepu i kampanii;
 // „Dodaj kraje”, „Uzupełnij brakujące”/„Wyłącz uzupełnianie”, „Ponów”, „Zrób Własne” i usunięcie nieużywanego kraju. Po dodaniu,
 // włączeniu i ponowieniu pierwsze brakujące kopie ruszają od razu (dalsze po kolei w kroku market_fill workera sprzedaży).
 match=path.match(/^\/api\/products\/([^/]+)\/markets$/);
 if(match&&req.method==='GET')return json(await productMarketView(UUID.parse(match[1])));
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const Market=z.string().min(5).max(10);
  const input=z.discriminatedUnion('action',[z.object({action:z.literal('add'),market_ids:z.array(Market).min(1,'Zaznacz co najmniej jeden kraj.').max(MARKET_PROFILES.length)}),
   z.object({action:z.literal('fill'),market_id:Market,on:z.boolean()}),z.object({action:z.literal('retry'),market_id:Market}),z.object({action:z.literal('remove'),market_id:Market}),
   // own — „Zrób Własne” przy kraju: jedna praca „Własnych” na polecenie człowieka (automaty ich nie zlecają).
   z.object({action:z.literal('own'),market_id:Market})]).parse(await body(req));
  if(input.action==='own'){const r=await fillMarketOwn(id,input.market_id);if(r.started.length)void workerTick().catch(e=>console.error('[worker]',e.message));
   return json({...(await productMarketView(id)),added:[],started:r.started.length,own:r});}
  let added:string[]=[];
  if(input.action==='add')added=await addProductMarkets(id,input.market_ids);
  else if(input.action==='fill')await setMarketFill(id,input.market_id,input.on);
  else if(input.action==='retry')await retryMarketFill(id,input.market_id);
  else await removeProductMarket(id,input.market_id);
  let started:string[]=[];
  if(input.action!=='remove'&&!(input.action==='fill'&&!input.on)){
   started=(await fillProduct(id).catch(e=>{console.error('[market-fill]',id,e instanceof Error?e.message:e);return {started:[] as string[]};})).started;
   if(started.length)void workerTick().catch(e=>console.error('[worker]',e.message));
  }
  return json({...(await productMarketView(id)),added,started:started.length});}
 // Finał produktu (product-finale.ts): „Opublikuj sklep” (zgoda na publikację całego produktu i jej cofnięcie),
 // „Uruchom kampanię” (wstrzymane kampanie krajów z budżetami z potwierdzenia), „Wznów” po wyczerpaniu prób i wybór kreacji kampanii.
 match=path.match(/^\/api\/products\/([^/]+)\/finale$/);
 if(match&&req.method==='GET')return json(await finaleView(UUID.parse(match[1])));
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const {action,...rest}=z.object({action:z.enum(['publish','publish_revoke','launch','resume','favorite','campaign_add'])}).passthrough().parse(await body(req));
  const actor='ai:authenticated-panel';let result:unknown=null;
  if(action==='publish')result=await approveProductPublish(id,actor);
  else if(action==='publish_revoke')await revokeProductPublish(id,actor);
  else if(action==='launch')result=await launchProductCampaigns(id,rest);
  else if(action==='resume'){const r=z.object({kind:z.enum(['publish','campaign','store']),market_id:z.string().min(5).max(10)}).parse(rest);result=await resumeFinale(id,r.kind,r.market_id);}
  // Kampania kraju już powstała: serduszko dokłada kreację do kampanii (campaign-additions.ts).
  else if(action==='campaign_add'){const r=z.object({asset_id:UUID}).strict().parse(rest);result=await addToCampaigns(id,r.asset_id);}
  else{const r=z.object({asset_id:UUID,value:z.boolean()}).parse(rest);await setCampaignFavorite(id,r.asset_id,r.value);}
  return json({...(await finaleView(id)),result});}
 // Autopilot produktu (▶/■, „Start”): cała ścieżka produktu po kolei — do marki, nasze reklamy i nasz sklep — z decyzjami człowieka
 // jako bramkami; kończy przed „Opublikuj sklep” i „Uruchom kampanię” (product-autopilot.ts).
 match=path.match(/^\/api\/products\/([^/]+)\/autopilot$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const {action}=z.object({action:z.enum(['start','stop','skip_copies'])}).parse(await body(req));
  // skip_copies — „Bez kopii” przy bramce wyboru reklam konkurencji do skopiowania (copy_pick): autopilot idzie dalej bez kopii.
  const state=action==='start'?await startAutopilot(id,autopilotDeps):action==='skip_copies'?await skipAutopilotCopies(id,autopilotDeps):await stopAutopilot(id);void workerTick().catch(e=>console.error('[worker]',e.message));return json({autopilot:state});}
 // Kolory produktu: propozycja serwera albo wybór operatora; zapis pobiera zdjęcia kolorów z AliExpress.
 match=path.match(/^\/api\/products\/([^/]+)\/colors$/);
 if(match&&req.method==='GET'){const id=UUID.parse(match[1]);const supplier=await latestSupplier(id);
  return json(supplier?await productColors(id,supplier.selected):{variants:[],chosen:[],colors:[],source:'none'});}
 if(match&&req.method==='PUT'){const id=UUID.parse(match[1]);const {sku_ids}=z.object({sku_ids:z.array(z.string().regex(/^\d{1,30}$/)).max(40)}).parse(await body(req));
  return json(await saveProductColors(id,sku_ids));}
 // Karta budowy produktu (Research → Budowa produktu): stan i treść dla bieżącego SKU.
 match=path.match(/^\/api\/products\/([^/]+)\/anatomy$/);
 if(match&&req.method==='GET')return json(await anatomyView(UUID.parse(match[1])));
 // „Akceptuję — działamy dalej” przy czerwonych niezgodnościach dostawcy.
 // Wybór wysyłki przez operatorkę.
 match=path.match(/^\/api\/products\/([^/]+)\/supplier\/view$/);
 if(match&&req.method==='GET')return json(await supplierPanel(UUID.parse(match[1])));
 match=path.match(/^\/api\/products\/([^/]+)\/supplier\/shipping$/);
 if(match&&req.method==='POST'){const {service}=z.object({service:z.string().trim().min(2).max(120)}).parse(await body(req));return json(await chooseSupplierShipping(UUID.parse(match[1]),service));}
 // „Odśwież dane oferty”: cena SKU i wysyłka do PL z AliExpress teraz, bez agenta.
 match=path.match(/^\/api\/products\/([^/]+)\/supplier\/refresh$/);
 if(match&&req.method==='POST'){const r=await refreshSupplierOffer(UUID.parse(match[1]));if(!r)return json({error:'Brak gotowej oferty AliExpress do odświeżenia.'},409);return json(r);}
 // „To ten sam produkt — zostaw research” po zmianie linku AliExpress.
 match=path.match(/^\/api\/products\/([^/]+)\/research\/keep$/);
 if(match&&req.method==='POST')return json(await keepResearchForOffer(UUID.parse(match[1])));
 match=path.match(/^\/api\/products\/([^/]+)\/supplier\/accept$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const {session_id}=z.object({session_id:UUID}).parse(await body(req));return json(await acceptSupplierFlags(id,session_id));}
 // „Odrzuć” przy propozycji oferty dostawcy.
 match=path.match(/^\/api\/products\/([^/]+)\/supplier\/proposals\/reject$/);
 if(match&&req.method==='POST'){const {session_id,url}=z.object({session_id:UUID,url:z.string().url().max(2000)}).parse(await body(req));return json(await rejectSupplierProposal(UUID.parse(match[1]),session_id,url));}
 match=path.match(/^\/api\/products\/([^/]+)\/source-brand$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const r=await chooseSourceBrand(id,await body(req));void workerTick().catch(e=>console.error('[worker]',e.message));return json(r,202);}
 match=path.match(/^\/api\/products\/([^/]+)$/);
 if(match&&req.method==='GET'){
  const id=UUID.parse(match[1]);const product=await getProduct(id);
  // Zakładki Reklamy i Własne oglądają jeden kraj (?market= z chipów produktu); filmy kopii też tylko tego kraju.
  const market=await viewMarket(url);
  const [stages,sessions,assets,autopilot,recoverable,copyProgress,markets]=await Promise.all([getStages(id,market),baza().query('SELECT id,stage,status,created_at,updated_at FROM app_sessions WHERE product_id=$1 ORDER BY created_at DESC',[id]),baza().query('SELECT * FROM app_assets WHERE product_id=$1 ORDER BY created_at',[id]),autopilotState(id),recoverableCopyAssets(id,market),copyVideoProgress(id,market),productMarkets([id])]);
  return json({product:{...product,autopilot,markets:markets.get(id)??[]},stages,sessions:sessions.rows,assets:assets.rows.map(publicAsset),recoverable_copy_assets:recoverable.map(item=>item.item),copy_video_progress:copyProgress});
 }
 match=path.match(/^\/api\/products\/([^/]+)\/creatives\/recover$/);
 if(match&&req.method==='POST'){
  const id=UUID.parse(match[1]);const {asset_id}=z.object({asset_id:UUID}).parse(await body(req));
  return json(await recoverCopyAsset(id,asset_id));
 }
 match=path.match(/^\/api\/products\/([^/]+)\/stages\/([^/]+)\/(start|run)$/);
 if(match&&req.method==='POST'){
  const id=UUID.parse(match[1]);const stage=z.enum(STAGES).parse(match[2]);const input=await body(req);
  // Szukanie dostawcy z panelu dopiero po reklamach i sklepie konkurencji — agent
  // szuka po ich zdjęciach. Wklejony link do oferty (supplier_url) i ścieżki wewnętrzne działają bez tego warunku.
  // Własny produkt i produkt z Instagrama (evidence.manual) mają zdjęcie produktu w etapie „Sklep” — reklamy konkurencji
  // są dla nich dodatkiem, nie warunkiem (inaczej produkty ze screenem stoją na zablokowanym AliExpress).
  if(stage==='supplier'&&!String((input as any)?.supplier_url??'').trim()){
   const {rows}=await baza().query("SELECT DISTINCT ON(stage) stage FROM app_sessions WHERE product_id=$1 AND stage IN ('ads','store') AND result IS NOT NULL ORDER BY stage,created_at DESC",[id]);
   const flags=(await baza().query("SELECT evidence->>'manual'='true' AS manual,jsonb_path_exists(evidence,'$.competitor_materials[*] ? (@.kind == \"file\")') AS own_ads FROM ai_product_search_results WHERE id=$1",[id])).rows[0];
   const manual=flags?.manual===true;
   // Reklamy dodane ręcznie liczą się jak pobrane reklamy konkurencji.
   const missing=(manual?['store'] as const:['ads','store'] as const).filter(key=>!rows.some((r:any)=>r.stage===key)&&!(key==='ads'&&flags?.own_ads===true));
   if(missing.length)return json({error:manual?'Najpierw dodaj zdjęcie produktu albo link do AliExpress — dostawcę szukamy po zdjęciu.':`Najpierw pobierz ${missing.map(key=>key==='ads'?'reklamy':'sklep').join(' i ')} konkurencji — dostawcę szukamy po ich zdjęciach.`},409);
  }
  const result=await createStage(id,stage,input);
  void workerTick().catch(e=>console.error('[worker]',e.message));return json(result,result.created?202:200);
 }
 match=path.match(/^\/api\/products\/([^/]+)\/brand\/approve$/);
 if(match&&req.method==='POST'){const id=UUID.parse(match[1]);const input=z.object({session_id:UUID}).parse(await body(req));const approved=await approveBrand(id,input.session_id);
  // Po zatwierdzeniu marki ruszają tylko brakujące pobrania konkurencji; reklamy do skopiowania wybiera człowiek.
  let copy:any=null;try{copy=await prepareCopySources(id);}catch(error){copy={error:error instanceof Error?error.message:String(error)};}
  void workerTick().catch(e=>console.error('[worker]',e.message));return json({...approved,copy});}
 // Diagnoza kolejki maszyn AI (dlaczego zadanie długo czeka) — tylko odczyt: maszyny środowiska
 // (capabilities) i przebiegi rozmów, które zlecenie panelu otworzyło albo kontynuuje. Bez treści poleceń i odpowiedzi.
 if(path==='/api/srodowisko/stan'&&req.method==='GET'){
  const bez=(o:any)=>{if(!o||typeof o!=='object')return o;const {prompt:_p,result:_r,instructions:_i,files:_f,mcp:_m,metadata:_x,...rest}=o;return rest;};
  const maszyny=await mozliwosci().catch((e:any)=>({blad:String(e?.message??e)}));
  const sid=new URL(req.url).searchParams.get('sesja');const rozmowy:any[]=[];
  if(sid){
   const ids=(await baza().query("SELECT DISTINCT provider_checkpoint->>'sesja' AS s FROM app_calls WHERE session_id=$1 AND provider_checkpoint ? 'sesja'",[UUID.parse(sid)])).rows.map((r:any)=>String(r.s));
   for(const x of ids){try{const v=await sesjaSrodowiska(x);rozmowy.push({...bez(v),current_run:bez(v?.current_run),runs:(v?.runs??[]).map(bez)});}catch(e:any){rozmowy.push({session_id:x,blad:String(e?.message??e)});}}
  }
  return json({maszyny,rozmowy});
 }
 match=path.match(/^\/api\/sessions\/([^/]+)(?:\/(cancel|dismiss|resume|revalidate|provider-not-started))?$/);
 if(match){
  const id=UUID.parse(match[1]);
  if(req.method==='GET'&&!match[2]){await recoverStaleThrottled();const session=await getSession(id);const [calls,assets]=await Promise.all([baza().query('SELECT * FROM app_calls WHERE session_id=$1 ORDER BY created_at',[id]),baza().query('SELECT * FROM app_assets WHERE session_id=$1 ORDER BY created_at',[id])]);const uncertain=calls.rows.some(c=>c.paid&&['reserved','uncertain'].includes(c.status)&&!recoverablePaidCall(c));return json({session:{...sessionRow(session),can_resume:sessionRow(session).can_resume&&!uncertain,...modelTimeoutContinuationInfo(session,calls.rows),...missingResponseRecoveryInfo(session,calls.rows),copy_recovery:await copyRecoveryState(id)},calls:calls.rows,assets:assets.rows.map(publicAsset)});}
  if(req.method==='POST'&&match[2]==='cancel')return json(await cancelSession(id));
  if(req.method==='POST'&&match[2]==='dismiss')return json(await dismissSession(id));
  if(req.method==='POST'&&match[2]==='revalidate'){const {review_only}=z.object({review_only:z.boolean().default(false)}).parse(await body(req));return json(await revalidateSupplierSession(id,review_only));}
  if(req.method==='POST'&&match[2]==='provider-not-started'){const {call_id}=z.object({call_id:z.string().uuid()}).parse(await body(req));return json(await settleProviderNotStarted(id,call_id));}
  if(req.method==='POST'&&match[2]==='resume'){const options=z.object({acknowledge_model_timeout:z.boolean().default(false),acknowledge_missing_response:z.boolean().default(false),confirmed_call_ids:z.array(z.string().uuid()).max(24).default([]),extend_budget:z.boolean().default(false),copy_correction:z.object({job_id:UUID,request_id:UUID,notes:z.string().trim().min(5).max(6000)}).optional()}).parse(await body(req));const result=await resumeSession(id,{...options,operator:true});void workerTick().catch(e=>console.error('[worker]',e.message));return json(result,202);}
 }
 if(path==='/api/search/sessions'&&req.method==='GET')return json({sessions:await listSessions(),configured:configured()});
 if(path==='/api/search/sessions/start'&&req.method==='POST'){
  if(!configured())return json({error:'Szukaj z AI nie jest skonfigurowane.'},503);
  // Źródła: GetHookd, Instagram albo oba — ta sama sesja i lista wyników.
  const input=z.object({request_id:UUID,target:z.number().int().min(SEARCH_SETTINGS.targetMin).max(SEARCH_SETTINGS.targetMax).default(SEARCH_SETTINGS.targetDefault),hints:z.string().max(1500).default(''),
   sources:z.array(z.enum(['gethookd','instagram'])).min(1,'Wybierz przynajmniej jedno źródło.').max(2).default(['gethookd']),instagram:InstagramOptions.default({})}).parse(await body(req));
  await knownProducts();const result=await createSession(input.request_id,input.target,input.hints,{sources:input.sources,instagram:input.sources.includes('instagram')?instagramSettings(input.instagram):null});
  if(result.created)void searchContext.run({sessionId:result.session.id,runToken:result.session.settings?.run_token},()=>runSearch(result.session.id)).catch(e=>console.error('[search]',e.message));
  return json({id:result.session.id,created:result.created},result.created?202:200);
 }
 // Instagram w „Szukaj z AI”: konto, maszyna z Chrome i ostatnie sprawdzenie logowania; „Sprawdź logowanie” zleca krótką sesję.
 if(path==='/api/search/instagram'&&req.method==='GET')return json(await instagramStatus());
 if(path==='/api/search/instagram/check'&&req.method==='POST')return json(await startInstagramCheck(),202);
 // Ocena operatorki: osobno produkt i profil; ostatnia ocena trafia jako przykład do kolejnych sesji Instagrama.
 match=path.match(/^\/api\/products\/([^/]+)\/review$/);
 if(match&&req.method==='POST'){
  const id=UUID.parse(match[1]);const r=z.object({scope:z.enum(['product','profile']),verdict:z.enum(Object.keys(REVIEW_LABELS) as [keyof typeof REVIEW_LABELS]),note:z.string().trim().max(600).default('')}).parse(await body(req));
  if(r.verdict==='other'&&!r.note)return json({error:'Napisz krótko, co nie pasuje.'},400);
  const row=(await baza().query('INSERT INTO product_reviews(product_id,scope,verdict,note) SELECT id,$2,$3,$4 FROM ai_product_search_results WHERE id=$1 RETURNING scope,verdict,note,created_at',[id,r.scope,r.verdict,r.note])).rows[0];
  if(!row)return json({error:'Nie znaleziono produktu.'},404);return json({review:row});
 }
 match=path.match(/^\/api\/search\/sessions\/([^/]+)(?:\/(cancel|resume))?$/);
 if(match){
  const id=UUID.parse(match[1]);
  if(req.method==='GET'&&!match[2]){const session=await searchSession(id);const [results,calls,modelCalls]=await Promise.all([baza().query(`SELECT x.*,(SELECT jsonb_object_agg(r.scope,jsonb_build_object('verdict',r.verdict,'note',r.note,'created_at',r.created_at)) FROM (SELECT DISTINCT ON (scope) * FROM product_reviews WHERE product_id=x.id ORDER BY scope,created_at DESC) r) AS reviews FROM (${PRODUCT_QUERY} WHERE p.session_id=$1 AND p.deleted_at IS NULL) x ORDER BY x.created_at`,[id]),baza().query('SELECT * FROM ai_product_search_calls WHERE session_id=$1 ORDER BY created_at',[id]),baza().query('SELECT * FROM app_search_model_calls WHERE session_id=$1 ORDER BY created_at',[id])]);return json({session:{...session,...await searchResumeInfo(session)},results:results.rows.map(productRow),calls:calls.rows,model_calls:modelCalls.rows,instagram:await instagramDetail(session)});}
  if(req.method==='POST'&&match[2]==='cancel'){await baza().query("UPDATE ai_product_search_sessions s SET status='cancelled',message='Zatrzymano na żądanie. Trwające wywołanie może zostać rozliczone.',finished_at=now(),updated_at=now(),unknown_cost=EXISTS(SELECT 1 FROM ai_product_search_calls WHERE session_id=s.id AND status='reserved') WHERE id=$1 AND status='running'",[id]);return json({id,status:(await searchSession(id)).status});}
  if(req.method==='POST'&&match[2]==='resume'){if(!configured())return json({error:'Szukaj z AI nie jest skonfigurowane.'},503);const result=await resumeSearch(id);if(result.created)void searchContext.run({sessionId:id,runToken:result.session.settings?.run_token},()=>runSearch(id)).catch(e=>console.error('[search]',e.message));return json({id,created:result.created},result.created?202:200);}
 }
 match=path.match(/^\/api\/assets\/([^/]+)$/);
 if(match&&req.method==='GET')return serveAsset(UUID.parse(match[1]),url.searchParams.get('w'),req.headers.get('range'));
 if(path.startsWith('/api/'))return json({error:'Nie znaleziono endpointu.'},404);
 return null;
});}
export async function initWorker(){
 // Build zgłoszony przed pierwszą sesją tego poda: starszy pod w trakcie wdrożenia od razu zostawia mu jego sesje (app-build.ts).
 await initDb();await reportBuild(true);await registerStoreReferences();await recoverStale();await reconcileSessions();
 // Własne produkty z linkiem do AliExpress: dostawcą jest ten link, także dla dodanych wcześniej.
 await startLinkedSuppliers().catch(e=>console.error('[supplier-link]',e instanceof Error?e.message:String(e)));
 let storeWork:Promise<void>|undefined;
 let launchWork:Promise<void>|undefined,mailWork:Promise<void>|undefined,anatomyWork:Promise<void>|undefined;
 const launches=setInterval(()=>{if(!launchWork)launchWork=launchTick().catch(()=>console.error('[store-launch] configuration pending')).then(()=>domainAgentTick()).catch(e=>console.error('[store-domains]',e instanceof Error?e.message:e)).finally(()=>{launchWork=undefined;});},10000);launches.unref();
 // Karty budowy produktów (product-anatomy.ts): nowe po researchu i brakujące dla produktów ze sklepem albo reklamami, jedna na krok.
 const anatomy=setInterval(()=>{if(!anatomyWork)anatomyWork=anatomyTick().catch(e=>console.error('[product-anatomy]',e instanceof Error?e.message:e)).finally(()=>{anatomyWork=undefined;});},60000);anatomy.unref();
 const mailbox=setInterval(()=>{if(!mailWork)mailWork=inboxTick().catch(()=>console.error('[store-inbox] provider pending')).finally(()=>{mailWork=undefined;});},30000);mailbox.unref();
 const stores=setInterval(()=>{if(!storeWork)storeWork=storeBuildTick().catch(e=>console.error('[store-builder]',e.message)).finally(()=>{storeWork=undefined;});},5000);stores.unref();
 const interval=setInterval(()=>{void workerTick().catch(e=>console.error('[worker]',e.message));void reconcileSessions().catch(e=>console.error('[search-recovery]',e.message));},5000);interval.unref();
 void workerTick().catch(e=>console.error('[worker]',e.message));
 // Sprzątanie nieużywanych wersji sklepów (store-version-cleanup.ts): pierwszy przebieg 3 min po starcie, potem co godzinę przy
 // usuwaniu (katalogi oznaczone 4 h wcześniej znikają w kolejnym przebiegu) i co 6 h na sucho; przy zamykaniu przebieg kończy
 // bieżącą wersję i staje.
 let cleanupWork:Promise<unknown>|undefined,stopping=false;
 const runCleanupTick=()=>{if(!cleanupWork)cleanupWork=cleanupTick({stopping:()=>stopping}).catch(e=>console.error('[store-version-cleanup]',e instanceof Error?e.message:e)).finally(()=>{cleanupWork=undefined;});};
 const cleanupFirst=setTimeout(runCleanupTick,180_000);cleanupFirst.unref();
 const cleanup=setInterval(runCleanupTick,(cleanupMode()==='on'?1:6)*3600_000);cleanup.unref();
  return async()=>{stopping=true;stopSearchAgents();clearTimeout(cleanupFirst);clearInterval(cleanup);clearInterval(interval);clearInterval(stores);clearInterval(launches);clearInterval(mailbox);clearInterval(anatomy);await Promise.all([storeWork,launchWork,mailWork,anatomyWork,cleanupWork]);await stopWorker();};
}
