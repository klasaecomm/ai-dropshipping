import {createHash} from 'node:crypto';
import {z} from 'zod';
import {baza} from './db';
import {metaBff,metaRefused} from './commerce-meta';
import {CommerceError} from './commerce-stripe';
import {creativeRenderUrl} from './meta-creative-source';
import {defaultMetaAccount,linkStores,metaAccountInfo,type MetaAccountInfo} from './meta-link';
import {LEGACY_MARKET_ID,MARKET_PROFILES,marketName,marketProfile,marketSql,type MarketProfile} from './markets';
import {MAX_BUDGET,MIN_BUDGET,parseHierarchy,setStatus} from './meta-ads';
import {adPage,facebookPageStatus} from './facebook-pages';
import {RATE_LIMITED,pageWebsite,promotionBeforeLaunch} from './campaign-panel';
import {offerUnavailable} from './supplier-availability';
import {storeOfferMismatch} from './store-drift';
import {adName,adSetName,campaignName,creativeDna,fallbackDna,uniqueNames,type CreativeDna} from './meta-naming';
import {classifyFailure,failureLine} from '../shared/failure-reason';
// Nowa kampania z panelu: produkt ma opublikowany sklep i gotowe kreacje, operator zaznacza kreacje
// i potwierdza start — resztę robi serwer: podpina sklep do konta Meta, buduje kampanię sprzedażową (kraj rynku, zakup na pikselu,
// link sklepu z UTM kampanii) i zleca ją exchange'owi. Pliki kreacji exchange pobiera z /api/meta/creative-source.
// Osobna kampania na każdy kraj produktu jednym kliknięciem (startLaunchGroup, opis niżej).
// Domyślnie wstrzymana: bez zaznaczonego
// „Uruchom od razu” exchange dostaje publish=false i tworzy kampanię, zestawy i reklamy jako PAUSED — bez wydatku, dopóki człowiek
// nie kliknie „Wznów” w Kampaniach (meta-ads.ts setStatus budzi wtedy zestawy i reklamy). Start dokańcza worker sprzedaży
// (launchTick), nie otwarty ekran: uzgadnia zlecenie z exchange do końca, a nieudany start z kampanią w Meta sprawdza, wstrzymuje i dokańcza.
// Struktura: jedna kampania, osobny zestaw na wideo i osobny na zdjęcia, każdy z własnym budżetem dziennym
// (domyślnie 50 w walucie konta); kolejne zestawy dokłada się do istniejącej kampanii (appendAdSet).
// Strona marki (reklamy zawsze ze Strony marki produktu, nigdy ze Strony konta): start
// i nowy zestaw zawsze wysyłają exchange'owi pageId gotowej Strony marki produktu (facebook-pages.ts adPage); bez niej — odmowa,
// nigdy powrót do Strony konta reklamowego. Exchange przed zapisem sprawdza, czy token konta może reklamować z tej Strony.
type Row=Record<string,any>;
const text=(v:unknown,max:number)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
const MEDIA=/^(image\/(png|jpeg|gif|webp)|video\/(mp4|quicktime|webm))$/;
export type Media='image'|'video';
export type LaunchCreative={assetId:string;source:'own'|'copy';label:string;media:Media;sha256:string;headline:string;primaryText:string;url:string;favorite?:boolean;
 /** Uwagi AI przy zdjęciu (np. „Po poprawce autora: …”) — informacja dla operatorki, nie blokada. */
 notes?:string[]};
/** Odmowa startu i nowego zestawu bez gotowej Strony marki (ekran „Nowa kampania” pokazuje jej stan w „Strona FB”). */
export const NO_BRAND_PAGE='Najpierw Strona marki na Facebooku musi być gotowa: reklamy idą tylko ze Strony marki produktu, nigdy ze Strony konta reklamowego.';
/** Exchange nie widzi Strony marki do reklam (PAGE_NOT_PROMOTABLE: token konta nie ma jej z zadaniem ADVERTISE) — wprost, co zrobić. */
export const brandPageError=(message:string,page:{name:string})=>/PAGE_NOT_PROMOTABLE/.test(message)
 ?`Strona marki „${page.name}” nie ma jeszcze potwierdzonego dostępu do reklam. System przygotowuje dostęp automatycznie; ponów sprawdzenie w panelu kampanii. (${message})`.slice(0,1000):message;
/** Domyślny budżet dzienny zestawu w jednostkach drobnych waluty konta (50 zł). */
export const DEFAULT_ADSET_BUDGET=5000;
export const MEDIA_LABEL:Record<Media,string>={video:'wideo',image:'zdjęcia'};
export type Budgets=Partial<Record<Media,number>>;

// Kampania idzie zawsze pod naszą marką: marka naszego sklepu, a bez niej zatwierdzona marka produktu. Nigdy brand_name — to marka konkurencji ze źródła.
const OUR_BRAND_SQL=(productId:string)=>`(SELECT nullif(trim(x.result->>'name'),'') FROM app_sessions x WHERE x.product_id=${productId} AND x.stage='brand' AND x.status='completed'
  AND COALESCE(x.result->'approval'->>'status','approved')='approved' ORDER BY x.created_at DESC,x.id DESC LIMIT 1)`;
export async function ourBrand(productId:string,storeBrand?:string|null):Promise<string|null>{
 if(storeBrand?.trim())return storeBrand.trim();
 return (await baza().query(`SELECT ${OUR_BRAND_SQL('$1')} AS name`,[productId])).rows[0]?.name??null;
}
const NO_OUR_BRAND='Kampania idzie zawsze pod naszą marką — najpierw zatwierdź markę produktu.';
const NO_OWN_DOMAIN='Sklep nie działa na własnej domenie — piksel Meta i zgoda cookies są tylko na domenie sklepu. Najpierw domena i publikacja w zakładce Sklep.';
/** Odmowa bez wydatku, gdy świeży odczyt mówi, że token konta nie może reklamować ze Strony marki (jak PAGE_NOT_PROMOTABLE exchange'u). */
async function requirePromotable(accountId:string,page:{id:string;name:string}){
 const p=await promotionBeforeLaunch(accountId,page.id);
 if(p?.status==='ABSENT')throw new CommerceError(brandPageError(`PAGE_NOT_PROMOTABLE: ${p.code??'brak dostępu'}`,page),409);
}
/** Produkty z pełnym sklepem; gotowe do kampanii są te z opublikowanym sklepem (live_url). */
export async function launchProducts(){
 const {rows}=await baza().query(`SELECT p.id,p.name,COALESCE(nullif(trim(b.name),''),${OUR_BRAND_SQL('p.id')}) AS brand,s.live_url FROM ai_product_search_results p
  JOIN autonomous_product_map m ON m.source='ai' AND m.source_product_id=p.id
  JOIN LATERAL (SELECT * FROM stores s WHERE s.product_id=m.product_id AND s.payment_mode='live' ORDER BY (s.live_url IS NOT NULL) DESC,s.created_at DESC LIMIT 1) s ON true
  LEFT JOIN commerce_brands b ON b.id=s.my_brand_id WHERE p.deleted_at IS NULL ORDER BY (s.live_url IS NOT NULL) DESC,p.created_at DESC`);
 return rows.map((r:Row)=>({id:r.id,name:r.name,brand:r.brand??null,liveUrl:r.live_url??null,ready:!!r.live_url}));
}

// Rynek kampanii: sklep, kreacje i kraj kierowania tego samego rynku. Sklepy sprzed rynków (market NULL) = PL.
const storeMarketSql=`COALESCE(s.market->>'id','${LEGACY_MARKET_ID}')`;
// Własna domena: publikacja bez kupionej domeny
// daje adres /s/<budowa>/live/ na domenie panelu, a tam nie ma piksela ani zgody cookies (store-runtime.ts wstrzykuje je tylko na domenie sklepu).
const OWN_DOMAIN_SQL=`(s.live_url IS NOT NULL AND s.live_url !~ '/s/[0-9a-f-]{36}/live/')`;
export async function storeOf(productId:string,marketId:string=LEGACY_MARKET_ID){
 const {rows}=await baza().query(`SELECT s.id,s.live_url,s.product_id,s.meta_konto_id,s.meta_piksel_id,${OWN_DOMAIN_SQL} AS own_domain,b.name AS brand FROM autonomous_product_map m
  JOIN stores s ON s.product_id=m.product_id AND s.payment_mode='live' LEFT JOIN commerce_brands b ON b.id=s.my_brand_id
  WHERE m.source='ai' AND m.source_product_id=$1 AND ${storeMarketSql}=$2 ORDER BY (s.live_url IS NOT NULL) DESC,s.created_at DESC LIMIT 1`,[productId,marketId]);
 return rows[0]??null;
}
/** Sklep rynku gotowy do kampanii: opublikowany z kasą live na własnej domenie (wersja językowa kraju, np. /de-de/); null = gotowy. */
export function storeBlocker(store:Row|null,market:MarketProfile){
 if(!store?.live_url)return `Najpierw opublikuj sklep produktu na rynek ${market.pl.kraj}${market.id===LEGACY_MARKET_ID?'':` — wersję językową (${market.pl.jezyk}) w zakładce Sklep`}.`;
 return store.own_domain?null:NO_OWN_DOMAIN;
}
/** Kraje produktu w kolejności dodania (product_markets) i rynki jego sklepów sprzedaży; bez żadnego — rynek ekranu. */
export async function productMarketIds(productId:string,fallback:string){
 const {rows}=await baza().query(`SELECT market_id FROM (SELECT market_id,added_at AS at FROM product_markets WHERE product_id=$1
  UNION ALL SELECT ${storeMarketSql},s.created_at FROM autonomous_product_map m JOIN stores s ON s.product_id=m.product_id AND s.payment_mode='live'
   WHERE m.source='ai' AND m.source_product_id=$1) x GROUP BY market_id ORDER BY min(at),market_id`,[productId]);
 const ids=rows.map((r:Row)=>String(r.market_id)).filter(id=>marketProfile(id));
 return ids.length?ids:[fallback];
}
/** Kraj z kilkoma profilami językowymi (Belgia: francuski i niderlandzki, Szwajcaria: niemiecki i francuski). */
const multiLanguage=(m:MarketProfile)=>MARKET_PROFILES.filter(x=>x.country===m.country).length>1;
/** Rynek w nazwach kampanii, zestawów i reklam: kod kraju, a w kraju z kilkoma językami także język („BE-FR”, „CH-DE”). */
export const marketTag=(m:MarketProfile)=>multiLanguage(m)?`${m.country}-${m.language.toUpperCase()}`:m.country;
// Kraje z kilkoma językami (BE, CH) bez `locales`: exchange przekazuje targetingJson do Meta bez zmian, ale
// nie umie wyszukać identyfikatorów języków Meta (targeting/search obsługuje tylko adinterest), a zgadnięte identyfikatory skierowałyby
// reklamy do złych odbiorców. Dlatego kampania kieruje na cały kraj, a kraj ma kampanię tylko w jednym języku: drugi język jest
// zablokowany z powodem (kampanie po francusku i po niderlandzku na całą Belgię licytowałyby tych samych ludzi, połowę w obcym
// języku). Rozróżnienie języków (locales z wyszukiwania adlocale w exchange) to osobny krok. Liczy się start, po którym kampania
// jest albo może być w Meta (w toku, utworzona, nieudany z kampanią); odrzucony przez Meta niczego nie utworzył.
export async function languageConflict(productId:string,market:MarketProfile):Promise<string|null>{
 const siblings=MARKET_PROFILES.filter(m=>m.country===market.country&&m.id!==market.id).map(m=>m.id);
 if(!siblings.length)return null;
 const prior=(await baza().query(`SELECT market_id FROM meta_launches WHERE product_id=$1 AND market_id=ANY($2::text[])
  AND (status IN ('validating','accepted','processing','completed') OR meta_campaign_id IS NOT NULL) ORDER BY created_at DESC LIMIT 1`,[productId,siblings])).rows[0];
 const other=prior&&marketProfile(prior.market_id);
 return other?`${market.pl.kraj} ma już kampanię ${other.pl.po} — Meta kierowałaby obie na cały kraj (bez rozróżnienia języków), więc na razie jeden język na kraj.`:null;
}
/**
 * Własna kreacja gotowa do kampanii: odbiór bez zastrzeżeń albo zdjęcie z samymi uwagami AI (bez osobnego
 * potwierdzania „obejrzałam i przyjmuję”). Uwagi AI to informacja; nadal
 * blokuje wada jakości (quality_blocked) i film czekający na odsłuch człowieka (AI nie słyszy głosu).
 */
export const OWN_CAMPAIGN_READY=`(COALESCE(oc.review->>'ready','true')<>'false' OR (COALESCE(oc.review->>'quality_blocked','false')<>'true'
  AND COALESCE(oc.review->>'awaiting_listen','false')<>'true' AND a.mime_type LIKE 'image/%'))`;
/** Gotowe kreacje produktu: własne (wyrenderowane; zdjęcia także z samymi uwagami AI) i kopie konkurencji zaliczone do publikacji. */
export async function readyCreatives(productId:string,marketId:string=LEGACY_MARKET_ID):Promise<LaunchCreative[]>{
 // Tylko kreacje rynku kampanii: teksty w rastrze, mowa i napisy są w jego języku (reklamy PL i DE tego samego produktu się nie mieszają).
 const own=(await baza().query(`SELECT oc.numer,oc.meta_text,oc.ulubiona,oc.review,c.copy_pl,a.id,a.mime_type,a.sha256 FROM own_creatives oc JOIN own_concepts c ON c.id=oc.concept_id
  JOIN app_assets a ON a.id=oc.asset_id AND a.kind='generated' WHERE oc.product_id=$1 AND oc.status='done' AND ${OWN_CAMPAIGN_READY} AND ${marketSql('oc')}=$2 ORDER BY oc.numer`,[productId,marketId])).rows;
 const sessions=(await baza().query(`SELECT result FROM app_sessions WHERE product_id=$1 AND stage='creatives' AND result IS NOT NULL AND ${marketSql()}=$2 ORDER BY created_at DESC`,[productId,marketId])).rows;
 const copies=new Map<string,Row>();
 for(const s of sessions)for(const item of Array.isArray(s.result?.creatives)?s.result.creatives:[])
  if(item?.review?.publication_ready===true&&typeof item.asset_id==='string'&&!copies.has(item.asset_id))copies.set(item.asset_id,item);
 const files=new Map((await baza().query("SELECT id,mime_type,sha256 FROM app_assets WHERE product_id=$1 AND kind='generated' AND id=ANY($2::uuid[])",[productId,[...copies.keys()]])).rows.map((a:Row)=>[a.id,a]));
 const ulubione=new Set((await baza().query('SELECT asset_id FROM copy_favorites WHERE product_id=$1',[productId])).rows.map((r:Row)=>String(r.asset_id)));
 const out:LaunchCreative[]=[];
 const add=(a:Row|undefined,source:'own'|'copy',label:string,headline:string,primaryText:string,favorite=false,notes:string[]=[])=>{
  const mime=String(a?.mime_type??'').split(';')[0].toLowerCase();if(!a||!MEDIA.test(mime))return;
  out.push({assetId:a.id,source,label,media:mime.startsWith('video/')?'video':'image',sha256:a.sha256,headline:text(headline,255),primaryText:text(primaryText,2000),url:creativeRenderUrl(a.id),favorite,...(notes.length?{notes}:{})});
 };
 for(const r of own){const meta=Array.isArray(r.meta_text?.propozycje)?r.meta_text.propozycje[0]:null;
  add(r,'own',`Własna ${r.numer}`,r.copy_pl?.headline||meta?.hook||'',meta?.tekst||r.copy_pl?.primary_text||r.copy_pl?.hook||'',r.ulubiona===true,r.review?.ready===false&&Array.isArray(r.review?.issues)?r.review.issues.map(String):[]);}
 for(const [id,item] of copies)add(files.get(id),'copy',`Kopia reklamy ${item.source_ad_id??''}`.trim(),item.copy_pl?.headline||item.copy_pl?.hook||'',item.copy_pl?.primary_text||'',ulubione.has(id));
 // Ulubione (serduszko) najpierw — ekran kampanii zaznacza je na start.
 return [...out.filter(c=>c.favorite),...out.filter(c=>!c.favorite)];
}

const publicLaunch=(r:Row)=>({id:r.id,productId:r.product_id,marketId:r.market_id??LEGACY_MARKET_ID,status:r.status,metaCampaignId:r.meta_campaign_id??null,error:r.error??null,dailyBudget:r.daily_budget,
 budgets:(r.budgets??null) as Budgets|null,creativeCount:(r.asset_ids??[]).length,createdAt:r.created_at,
 /** Start z pakietu krajów (meta_launch_groups); null = start sprzed pakietów albo pojedynczy. */ groupId:(r.group_id??null) as string|null,
 /** Operator zaznaczył „Uruchom od razu” (publish=true); false = kampania powstaje wstrzymana. */ activate:r.payload?.publish===true,
 /** Pierwsze „Wznów” kampanii w panelu (albo koniec startu z publish=true); null = jeszcze nie ruszyła. */ startedAt:r.started_at??null,
 /** Nieudany start z kampanią w Meta: odczyt workera (stan kampanii, kompensacja exchange'u, czy panel ją wstrzymał). */
 guard:(r.campaign_guard??null) as CampaignGuard|null,compensation:(r.exchange_state?.compensation??null) as string|null,
 /** Uzgadnianie nieudanego startu z kampanią w Meta: dokańczanie brakujących zestawów i reklam, po 3 próbach powód. */
 completion:(r.completion??null) as Completion|null});
export type CampaignGuard={status:string;before:string;compensation:string|null;paused:boolean;checkedAt:string};
/** waiting — system sam sprawdzi i dokończy (nextAt); refused — po 3 próbach albo błąd nieodnawialny: powód i „Wznów”. */
export type Completion={state:'waiting'|'refused'|'done';attempts:number;nextAt:string|null;missing:number;total:number;error:string|null;reason:string|null;manual?:boolean;checkedAt:string};
/** Godzina w Polsce („13:05”) — koniec przerwy Meta w powodach dla człowieka. */
const clockPl=(iso:string)=>new Intl.DateTimeFormat('pl-PL',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Warsaw'}).format(new Date(iso));
/** Przerwa Meta na koncie (META_RATE_LIMITED z BFF): co mówi bramka startu i wiersz konta. */
export const metaPauseText=(until:string)=>`Meta chwilowo ogranicza zapytania z konta reklamowego (za dużo naraz) — system spróbuje ponownie po ${clockPl(until)}.`;
/**
 * Gotowość konta reklamowego. Sprawdzenie Strony KONTA z BFF (PAGE_PROMOTION_UNVERIFIED, PAGE_NOT_PROMOTABLE) pomija: reklamy idą
 * tylko ze Strony marki produktu (NO_BRAND_PAGE), sprawdzanej przed każdym startem (requirePromotable i exchange), więc w czasie przerwy Meta
 * wiersz „Konto reklamowe” nie powtarza „Nie udało się potwierdzić dostępności strony”. Przerwa Meta
 * (META_RATE_LIMITED z retryAt) to nie blokada konta, tylko pauseUntil — bramka startu i tak na nią czeka.
 */
async function accountReady(account:MetaAccountInfo):Promise<{blockers:string[];pauseUntil:string|null}>{
 const blockers:string[]=[];let pauseUntil:string|null=null;
 if(!account.pixelId)blockers.push('Konto nie ma piksela.');if(!account.pageId)blockers.push('Konto nie ma strony na Facebooku.');
 try{const r=await metaBff(`/bff/meta/accounts/${account.id}/launch/readiness`);
  const all=Array.isArray(r?.blockers)?r.blockers:[];
  for(const b of all){
   const code=String(b?.code??'');
   if(code==='PAGE_PROMOTION_UNVERIFIED'||code==='PAGE_NOT_PROMOTABLE')continue;
   if(code===RATE_LIMITED){const t=Date.parse(String(b?.retryAt??''));pauseUntil=new Date(Number.isFinite(t)&&t>Date.now()?t:Date.now()+60_000).toISOString();continue;}
   blockers.push(text(b?.message,300)||code||'Blokada konta');
  }
  if(r?.canStartWizard===false&&!all.length)blockers.push('Meta nie pozwala jeszcze uruchamiać kampanii z tego konta.');}
 catch(e){blockers.push(e instanceof Error?e.message:'Nie udało się sprawdzić konta Meta.');}
 return {blockers,pauseUntil};
}
/**
 * Wszystko, czego potrzebuje panel kampanii produktu (warunki, Strona marki, kampania) i „Nowy zestaw”. Pola store/creatives/market
 * to rynek z zapytania (Nowy zestaw kampanii danego kraju); markets — każdy kraj produktu (pakiet kampanii na kraje):
 * sklep tego rynku w jego języku, gotowe kreacje tego rynku i powody, dla których kraj nie wystartuje (ready=false).
 */
export async function launchOptions(productId:string,marketId:string=LEGACY_MARKET_ID){
 const product=(await baza().query('SELECT id,name,brand_name FROM ai_product_search_results WHERE id=$1 AND deleted_at IS NULL',[productId])).rows[0];
 if(!product)throw new CommerceError('Nie znaleziono produktu.',404);
 const market=marketProfile(marketId);if(!market)throw new CommerceError('Nieznany rynek kampanii.',400);
 const ids=await productMarketIds(productId,market.id),all=[...new Set([market.id,...ids])],profiles=all.map(id=>marketProfile(id)!);
 const readStores=()=>Promise.all(all.map(id=>storeOf(productId,id)));
 const [found,creatives,conflicts,launches,group]=await Promise.all([readStores(),Promise.all(all.map(id=>readyCreatives(productId,id))),
  Promise.all(profiles.map(m=>languageConflict(productId,m))),baza().query('SELECT * FROM meta_launches WHERE product_id=$1 ORDER BY created_at DESC LIMIT 20',[productId]),
  baza().query('SELECT id FROM meta_launch_groups WHERE product_id=$1 ORDER BY created_at DESC LIMIT 1',[productId]).then(r=>r.rows[0]?groupView(r.rows[0].id):null)]);
 // Strona marki zakładana przez agenta; awaria odczytu nie zabiera ekranu kampanii. adPage = Strona, z której pójdą reklamy (null blokuje start).
 const [facebookPage,page,website]=await Promise.all([facebookPageStatus(productId).catch(()=>null),adPage(productId).catch(()=>null),pageWebsite(productId).catch(()=>null)]);
 let stores=found,account:MetaAccountInfo|null=null,accountError:string|null=null,blockers:string[]=[],pauseUntil:string|null=null;
 const mismatches=await Promise.all(found.map(s=>s?.id?storeOfferMismatch(String(s.id)).catch(()=>null):null));
 try{account=await defaultMetaAccount();({blockers,pauseUntil}=await accountReady(account));}catch(e){accountError=e instanceof Error?e.message:'Brak konta Meta.';}
 // Warunek „piksel”: opublikowany sklep bez konta Meta podpinamy od razu przy sprawdzeniu, nie dopiero przy starcie —
 // piksel jest wtedy na stronie, zanim pójdzie pierwsza reklama. Tylko brakujące (bez przepinania z innego konta; to robi start).
 // Sklepy wszystkich krajów produktu należą do jednego produktu sprzedaży, więc jedno podpięcie obejmuje każdą wersję językową.
 let linkedNow=false;
 const unlinked=stores.find(s=>s?.live_url&&!s.meta_konto_id);
 if(unlinked&&account?.pixelId){
  const ids=(await baza().query('SELECT id FROM stores WHERE product_id=$1',[unlinked.product_id])).rows.map((r:Row)=>r.id);
  linkedNow=await linkStores(ids,account).then(n=>n>0,e=>{console.error('[meta-link]',productId,e instanceof Error?e.message:e);return false;});
  if(linkedNow){console.log('[meta-link]',JSON.stringify({product:productId,stores:ids.length,account:account.id,pixel:account.pixelId,from:'campaign-panel'}));stores=await readStores();}
 }
 const storeView=(i:number)=>{const store=stores[i];return store?{id:store.id,liveUrl:store.live_url??null,ready:!!store.live_url,ownDomain:store.own_domain===true,
  // Piksel sklepu: wstrzykiwany na stronach sklepu na jego domenie; matches = ten sam piksel i konto, z którego pójdzie kampania.
  pixel:{id:store.meta_piksel_id??null,matches:!!account?.pixelId&&store.meta_piksel_id===account.pixelId&&store.meta_konto_id===account.id,linkedNow:linkedNow&&!found[i]?.meta_konto_id&&!!store.meta_konto_id}}:null;};
 const shown=(i:number)=>creatives[i].map(({sha256,...c})=>c);
 const marketView=(i:number)=>{const m=profiles[i],why=[storeBlocker(stores[i],m),mismatches[i],creatives[i].length?null:`Brak gotowych kreacji na rynek ${m.pl.kraj} (${m.pl.jezyk}) — zakładka Reklamy.`,conflicts[i]].filter(Boolean) as string[];
  return {id:m.id,name:marketName(m.id),tag:marketTag(m),country:m.country,language:m.pl.jezyk,countries:m.meta_countries,currency:m.currency,
   store:storeView(i),creatives:shown(i),conflict:conflicts[i],blockers:why,ready:!why.length};};
 return {product:{id:product.id,name:product.name,brand:await ourBrand(productId,stores[0]?.brand??stores.find(s=>s?.brand)?.brand)},
  store:storeView(0),website,
  account:account?{id:account.id,name:account.name,currency:account.currency,ready:!blockers.length,blockers,pauseUntil}:null,accountError,
  creatives:shown(0),launches:launches.rows.map(publicLaunch),facebookPage,adPage:page,
  // Kraj kierowania z rynku; waluta i strefa konta reklamowego są osobne (budżet zawsze w walucie konta).
  market:{id:market.id,label:`${market.pl.kraj} · ${market.pl.jezyk}`,countries:market.meta_countries,currency:market.currency},
  markets:ids.map(id=>marketView(all.indexOf(id))),group};
}

/** Link reklamy: strona sklepu z UTM; makra Meta ({{campaign.id}}) muszą zostać dosłowne, więc bez URLSearchParams. */
export function landingUrl(liveUrl:string){
 const u=new URL(liveUrl);
 return `${u.origin}${u.pathname}?utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}`;
}
/** Zestawy startu: wideo i zdjęcia osobno (kolejność: wideo, zdjęcia); typ bez kreacji nie dostaje zestawu. */
export function adSetPlan(creatives:LaunchCreative[],budgets:Budgets={}){
 return (['video','image'] as Media[]).filter(m=>creatives.some(c=>c.media===m)).map(media=>({media,dailyBudget:budgets[media]??DEFAULT_ADSET_BUDGET}));
}
const promoted=(pixelId:string)=>JSON.stringify({pixel_id:pixelId,custom_event_type:'PURCHASE'});
const creativeOf=(c:LaunchCreative,name:string,link:string)=>({name,assetId:c.assetId,format:c.media==='video'?'SINGLE_VIDEO':'SINGLE_IMAGE',
 ...(c.headline?{headline:c.headline}:{}),...(c.primaryText?{primaryText:c.primaryText}:{}),cta:'SHOP_NOW',landingUrl:link});
/** Zlecenie kampanii jednego kraju: kierowanie na kraj z profilu (bez locales — zob. languageConflict), link do wersji
 *  sklepu tego rynku z UTM, kreacje tylko tego rynku. Nazwy kodowane (meta-naming.ts): kampania MARKA_KRAJ_SPRZEDAZ_DATA,
 *  zestawy MARKA_KRAJ_WIDEO / _ZDJECIA, reklamy z DNA kreacji (dna; bez wpisu — numer pozycji i BRAK), niepowtarzalne w kampanii. */
export function launchPayload(o:{productId:string;brand:string;liveUrl:string;pixelId:string;pageId:string;budgets?:Budgets;idempotencyKey:string;creatives:LaunchCreative[];day?:string;countries?:string[];
 /** Rynek w nazwach (marketTag); brak = kraje kierowania. */ tag?:string;activate?:boolean;dna?:Map<string,CreativeDna>}){
 const base=text(o.brand,60)||'Sklep',day=o.day??new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
 const countries=o.countries?.length?o.countries:['PL'],tag=o.tag||countries.join('+');
 const setName=(m:Media)=>adSetName({brand:base,tag,media:m}),link=landingUrl(o.liveUrl);
 const names=uniqueNames(o.creatives.map((c,i)=>adName({brand:base,tag,dna:o.dna?.get(c.assetId)??fallbackDna(c.media,i+1)})));
 const creatives=o.creatives.map((c,i)=>creativeOf(c,names[i],link));
 if(!/^[0-9]{5,25}$/.test(o.pageId))throw new CommerceError(NO_BRAND_PAGE,409);
 return {name:campaignName({brand:base,tag,day}),productId:o.productId,brandId:null,campaignType:'TEST',preset:'SALES',
  // publish=false: exchange zostawia kampanię, zestawy i reklamy wstrzymane (tak je tworzy); true tylko po „Uruchom od razu”.
  publish:o.activate===true,idempotencyKey:o.idempotencyKey,
  adSets:adSetPlan(o.creatives,o.budgets).map(s=>({name:setName(s.media),dailyBudget:s.dailyBudget,billingEvent:'IMPRESSIONS',optimizationGoal:'OFFSITE_CONVERSIONS',
   targetingJson:JSON.stringify({geo_locations:{countries}}),promotedObjectJson:promoted(o.pixelId)})),
  creatives,libraryAssets:Object.fromEntries(o.creatives.map(c=>[c.assetId,{renderUrl:creativeRenderUrl(c.assetId),checksum:c.sha256}])),
  ads:creatives.map((c,i)=>({name:c.name,adSetName:setName(o.creatives[i].media),creativeName:c.name})),
  // Strona marki produktu dla wszystkich reklam kampanii (object_story_spec.page_id w exchange).
  pageId:o.pageId};
}

const budget=z.number().int().min(MIN_BUDGET).max(MAX_BUDGET);
const startInput=z.object({productId:z.string().uuid(),assetIds:z.array(z.string().uuid()).min(1).max(10),requestId:z.string().uuid(),
 /** Budżet dzienny zestawu wideo i zestawu zdjęć (jednostki drobne waluty konta); brak = 50. */ budgets:z.object({video:budget.optional(),image:budget.optional()}).strict().optional(),
 /** Dawne pole: jeden budżet dla każdego zestawu. */ dailyBudget:budget.optional(),
 /** Rynek kampanii widziany na ekranie „Nowa kampania” (brak = dotychczasowa kampania PL). */ marketId:z.string().min(5).max(10).optional(),
 /** „Uruchom od razu po utworzeniu” (domyślnie odznaczone = kampania wstrzymana). */ activate:z.boolean().optional()}).strict();
const LONG=180_000;
export type Shared={page:{id:string;name:string};account:MetaAccountInfo};
/** Wspólne warunki każdego startu produktu (wszystkie kraje): gotowa Strona marki z dostępem do reklam i gotowe konto reklamowe. */
export async function launchShared(productId:string):Promise<Shared>{
 // Kampania nie startuje sprzedaży oferty potwierdzonej jako niedostępna na AliExpress (supplier-availability): wyprzedany albo
 // zniknięty SKU zatrzymuje każdy kraj przed zapisem grupy; brak dostawy do kraju — tylko ten kraj (launchMarket).
 const unavailable=await offerUnavailable(productId,null);if(unavailable)throw new CommerceError(unavailable,409);
 const page=await adPage(productId);if(!page)throw new CommerceError(NO_BRAND_PAGE,409);
 const account=await defaultMetaAccount();const {blockers,pauseUntil}=await accountReady(account);
 if(blockers.length)throw new CommerceError(`Konto Meta nie jest gotowe: ${blockers.join(' ')}`,409);
 // Przerwa Meta: start teraz i tak by padł na exchange'u (i zjadł próbę kraju) — bramka czeka do jej końca.
 if(pauseUntil)throw new CommerceError(metaPauseText(pauseUntil),409);
 // Krok „Strona marki” panelu: Strona udostępniona do reklam (bez tego exchange i tak odrzuci start; tu bez zapisu nieudanego startu).
 await requirePromotable(account.id,page);
 return {page,account};
}
/** Start po potwierdzeniu operatora. Ten sam requestId (ponowione kliknięcie) zwraca to samo zlecenie. */
export async function startLaunch(raw:unknown){
 const p=startInput.parse(raw);
 const prior=(await baza().query('SELECT * FROM meta_launches WHERE request_id=$1',[p.requestId])).rows[0];if(prior)return publicLaunch(prior);
 const market=marketProfile(p.marketId??LEGACY_MARKET_ID);if(!market)throw new CommerceError('Nieznany rynek kampanii.',400);
 const store=await storeOf(p.productId,market.id),issue=storeBlocker(store,market);if(issue)throw new CommerceError(issue,409);
 return launchMarket(await launchShared(p.productId),{productId:p.productId,requestId:p.requestId,market,store:store!,assetIds:p.assetIds,
  budgets:{video:p.budgets?.video??p.dailyBudget,image:p.budgets?.image??p.dailyBudget},activate:p.activate===true});
}
/** Wstrzymana kampania kraju tworzona przez system (product-finale.ts; operator uruchamia ją potem jednym »Uruchom«): zawsze publish=false — bez parametru, który mógłby ją
 *  uruchomić — i domyślne budżety zestawów (DEFAULT_ADSET_BUDGET, jak w panelu). Ten sam requestId oddaje to samo zlecenie. */
export async function startPausedLaunch(shared:Shared,o:{productId:string;requestId:string;marketId:string;assetIds:string[]}){
 const prior=(await baza().query('SELECT * FROM meta_launches WHERE request_id=$1',[o.requestId])).rows[0];if(prior)return publicLaunch(prior);
 const market=marketProfile(o.marketId);if(!market)throw new CommerceError('Nieznany rynek kampanii.',400);
 const store=await storeOf(o.productId,market.id),issue=storeBlocker(store,market);if(issue)throw new CommerceError(issue,409);
 return launchMarket(shared,{productId:o.productId,requestId:o.requestId,market,store:store!,assetIds:o.assetIds.slice(0,10),activate:false});
}
/** Kampania jednego kraju: kreacje tego rynku, sklep tego rynku (jego wersja językowa) i kraj kierowania z profilu; zlecenie
 *  zapisane przed wywołaniem exchange'u (request_id i klucz idempotencji), odmowa Meta to zapisany „rejected”, nie wyjątek. */
async function launchMarket({page,account}:Shared,o:{productId:string;requestId:string;market:MarketProfile;store:Row;assetIds:string[];budgets?:Budgets;activate:boolean;groupId?:string}){
 const {market,store}=o;
 const conflict=await languageConflict(o.productId,market);if(conflict)throw new CommerceError(conflict,409);
 const noRoute=await offerUnavailable(o.productId,market.country);if(noRoute)throw new CommerceError(noRoute,409);
 // Sklep sprzedaje inną aukcję niż wybrany dostawca: kampania czeka na „Dostosuj sklep do nowej oferty”.
 const mismatch=await storeOfferMismatch(store.id);if(mismatch)throw new CommerceError(mismatch,409);
 const ready=new Map((await readyCreatives(o.productId,market.id)).map(c=>[c.assetId,c]));
 const chosen=[...new Set(o.assetIds)].map(id=>ready.get(id));
 if(chosen.some(c=>!c))throw new CommerceError(`Któraś z kreacji na rynek ${market.pl.kraj} nie jest już gotowa do reklam. Odśwież widok.`,409);
 // Sklep (test i live tego produktu, wszystkie wersje językowe) na koncie, z którego idzie kampania: zakupy trafią do jego piksela.
 const stores=(await baza().query("SELECT id FROM stores WHERE product_id=$1",[store.product_id])).rows.map((r:Row)=>r.id);
 await linkStores(stores,account,true);
 const brand=await ourBrand(o.productId,store.brand);if(!brand)throw new CommerceError(NO_OUR_BRAND,409);
 const key=`ai-launch:${o.requestId}`;
 const plan=adSetPlan(chosen as LaunchCreative[],o.budgets);
 const budgets=Object.fromEntries(plan.map(s=>[s.media,s.dailyBudget])) as Budgets,total=plan.reduce((n,s)=>n+s.dailyBudget,0);
 const dna=await creativeDna(o.productId,chosen.map(c=>c!.assetId));
 const payload=launchPayload({productId:o.productId,brand,liveUrl:store.live_url,pixelId:account.pixelId!,pageId:page.id,budgets,idempotencyKey:key,creatives:chosen as LaunchCreative[],
  countries:market.meta_countries,tag:marketTag(market),activate:o.activate,dna});
 const row=(await baza().query(`INSERT INTO meta_launches(request_id,product_id,account_id,idempotency_key,status,daily_budget,asset_ids,payload,market_id,budgets,group_id)
  VALUES($1,$2,$3,$4,'validating',$5,$6,$7,$8,$9,$10) ON CONFLICT(request_id) DO NOTHING RETURNING *`,[o.requestId,o.productId,account.id,key,total,chosen.map(c=>c!.assetId),payload,market.id,budgets,o.groupId??null])).rows[0];
 if(!row)return publicLaunch((await baza().query('SELECT * FROM meta_launches WHERE request_id=$1',[o.requestId])).rows[0]);
 const save=(status:string,extra:{error?:string|null;request?:string|null}={})=>baza().query('UPDATE meta_launches SET status=$2,error=$3,exchange_request_id=COALESCE($4,exchange_request_id),updated_at=now() WHERE id=$1 RETURNING *',[row.id,status,extra.error??null,extra.request??null]).then(r=>r.rows[0]);
 const base=`/bff/meta/accounts/${account.id}/launch/full`;
 try{
  const check=await metaBff(`${base}/validate`,payload,'POST',LONG);
  if(check?.valid===false)return publicLaunch(await save('rejected',{error:brandPageError(text(check.message,1000),page)||'Meta odrzuciła kampanię.'}));
 }catch(e){return publicLaunch(await save('rejected',{error:e instanceof Error?brandPageError(e.message,page):'Meta odrzuciła kampanię.'}));}
 try{const accepted=await metaBff(`${base}/async`,payload,'POST',LONG);
  console.log('[meta-launch]',JSON.stringify({id:row.id,product:o.productId,market:market.id,group:o.groupId??null,request:accepted?.requestId,creatives:chosen.length,budgets,page:page.id,activate:o.activate}));
  return publicLaunch(await save('accepted',{request:accepted?.requestId?String(accepted.requestId):null}));
 }catch(e){
  // Odmowa 4xx (np. exchange nie sprawdził Strony przez lokalny limit zapytań ): zlecenia nie przyjęto, więc to
  // zwykła odrzucona próba z powodem, a nie start „w toku”, którego exchange nie zna i który wisiał bez końca.
  if(metaRefused(e))return publicLaunch(await save('rejected',{error:e instanceof Error?brandPageError(e.message,page):'Meta odrzuciła kampanię.'}));
  // Odpowiedź mogła zginąć po przyjęciu: status sprawdzi zlecenie po kluczu idempotencji, zamiast ślepo ponawiać.
  return publicLaunch(await save('processing',{error:e instanceof Error?e.message:null}));
 }
}

// Pakiet kampanii na kraje: jedno „Uruchom kampanie” w panelu to grupa (meta_launch_groups,
// id = requestId panelu) i osobna kampania Meta na każdy zaznaczony kraj — własny budżet, sklep rynku w jego języku, kreacje tylko
// tego rynku, kraj kierowania z profilu, własna pauza i automat. Wspólne warunki (Strona marki z dostępem do reklam, konto) są
// sprawdzane raz — bez nich nie rusza żaden kraj. Kraje startują po kolei, każdy osobno: brak sklepu lub kreacji, drugi język
// kraju albo odmowa Meta zatrzymuje tylko ten kraj (powód w errors grupy albo w jego starcie), nic nie jest cofane. Idempotencja:
// request_id kraju = launchRequestId(grupa, rynek), klucz exchange'u ai-launch:<request_id> — ponowione kliknięcie oddaje te same
// zlecenia, a kraj, który wtedy nie ruszył, próbuje jeszcze raz. Kampanie nadal powstają wstrzymane (publish=false bez „Uruchom od razu”).
const groupInput=z.object({productId:z.string().uuid(),requestId:z.string().uuid(),
 /** „Uruchom od razu po utworzeniu” dla wszystkich krajów (domyślnie odznaczone = kampanie wstrzymane). */ activate:z.boolean().optional(),
 markets:z.array(z.object({marketId:z.string().min(5).max(10),assetIds:z.array(z.string().uuid()).min(1).max(10),
  /** Budżet dzienny zestawu wideo i zdjęć tego kraju (jednostki drobne waluty konta); brak = 50. */ budgets:z.object({video:budget.optional(),image:budget.optional()}).strict().optional()}).strict())
  .min(1).max(MARKET_PROFILES.length)}).strict();
/** request_id startu kraju w grupie: stały dla grupy i rynku (ponowione kliknięcie = te same zlecenia i klucze idempotencji exchange'u). */
export function launchRequestId(groupId:string,marketId:string){
 const h=createHash('sha256').update(`${groupId}:market:${marketId}`).digest('hex');
 return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${(8+(parseInt(h[16],16)&3)).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}
const publicGroup=(g:Row,launches:Row[])=>({id:g.id as string,productId:g.product_id as string,activate:g.activate===true,createdAt:g.created_at,
 markets:(g.market_ids as string[]).map(marketId=>{const l=launches.find(x=>(x.market_id??LEGACY_MARKET_ID)===marketId);
  return {marketId,launch:l?publicLaunch(l):null,error:l?null:(g.errors?.[marketId]??null) as string|null};})});
async function groupView(id:string,reconcile=false){
 const g=(await baza().query('SELECT * FROM meta_launch_groups WHERE id=$1',[id])).rows[0];
 if(!g)throw new CommerceError('Nie znaleziono startu kampanii.',404);
 let launches=(await baza().query('SELECT * FROM meta_launches WHERE group_id=$1',[id])).rows;
 // Postęp w Meta jak przy pojedynczym starcie; awaria odczytu jednego kraju zostawia jego ostatni zapis.
 if(reconcile)launches=await Promise.all(launches.map((l:Row)=>OPEN.includes(l.status)?reconcileLaunch(l).catch(()=>l):l));
 return publicGroup(g,launches);
}
/** Postęp pakietu krajów dla panelu (ten sam zapis co worker). */
export const launchGroupStatus=(id:string)=>groupView(id,true);
export async function startLaunchGroup(raw:unknown){
 const p=groupInput.parse(raw),ids=p.markets.map(m=>m.marketId);
 if(new Set(ids).size!==ids.length)throw new CommerceError('Każdy kraj może być w starcie tylko raz.',400);
 for(const id of ids)if(!marketProfile(id))throw new CommerceError(`Nieznany rynek kampanii: ${id}.`,400);
 const request={productId:p.productId,activate:p.activate===true,markets:p.markets.map(m=>({marketId:m.marketId,assetIds:[...new Set(m.assetIds)],budgets:m.budgets??{}}))};
 const hash=createHash('sha256').update(JSON.stringify(request)).digest('hex');
 const same=(g:Row|undefined)=>{if(g&&g.request_hash!==hash)throw new CommerceError('Ten start ma już inny wybór krajów, kreacji albo budżetów. Odśwież panel i uruchom ponownie.',409);return g;};
 const existing=same((await baza().query('SELECT * FROM meta_launch_groups WHERE id=$1',[p.requestId])).rows[0]);
 const started=async()=>new Set((await baza().query('SELECT request_id FROM meta_launches WHERE group_id=$1',[p.requestId])).rows.map((r:Row)=>String(r.request_id)));
 // Wszystkie kraje już mają zlecenie: ponowione kliknięcie bez żadnego wywołania Meta.
 if(existing&&(await started()).size===ids.length)return groupView(p.requestId);
 if(!(await baza().query('SELECT 1 FROM ai_product_search_results WHERE id=$1 AND deleted_at IS NULL',[p.productId])).rowCount)throw new CommerceError('Nie znaleziono produktu.',404);
 const shared=await launchShared(p.productId);
 if(!existing){
  await baza().query('INSERT INTO meta_launch_groups(id,product_id,market_ids,budgets,activate,request_hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING',
   [p.requestId,p.productId,ids,Object.fromEntries(request.markets.map(m=>[m.marketId,m.budgets])),request.activate,hash]);
  same((await baza().query('SELECT * FROM meta_launch_groups WHERE id=$1',[p.requestId])).rows[0]);
 }
 const done=await started(),errors:Record<string,string>={};
 for(const m of request.markets){
  const market=marketProfile(m.marketId)!,requestId=launchRequestId(p.requestId,market.id);
  if(done.has(requestId))continue;
  try{
   const store=await storeOf(p.productId,market.id),issue=storeBlocker(store,market);if(issue)throw new CommerceError(issue,409);
   await launchMarket(shared,{productId:p.productId,requestId,market,store:store!,assetIds:m.assetIds,budgets:m.budgets,activate:request.activate,groupId:p.requestId});
  }catch(e){
   errors[market.id]=text(e instanceof Error?e.message:String(e),1000)||'Nie udało się uruchomić kampanii.';
   if(!(e instanceof CommerceError))console.error('[meta-launch]',JSON.stringify({group:p.requestId,market:market.id,error:errors[market.id]}));
  }
 }
 await baza().query('UPDATE meta_launch_groups SET errors=$2,updated_at=now() WHERE id=$1',[p.requestId,errors]);
 console.log('[meta-launch]',JSON.stringify({group:p.requestId,product:p.productId,markets:ids,failed:Object.keys(errors)}));
 return groupView(p.requestId);
}

const OPEN=['validating','accepted','processing'];
/** validating dłużej niż 15 min: żądanie startu dawno się skończyło (2 × 180 s), więc brak zlecenia w exchange = nic nie powstało.
 *  To samo dla startu „w toku” bez numeru zlecenia (odpowiedź przyjęcia zginęła albo była błędem): po 15 min od utworzenia exchange,
 *  który nie zna jego klucza, niczego nie przyjął — liczy się czas utworzenia, bo każde uzgodnienie odświeża updated_at. */
const STALE_VALIDATING=15*60_000;
/** Zlecenie w exchange po id, a bez niego (zgubiona odpowiedź) po kluczu idempotencji; null = exchange go nie zna. */
async function exchangeRequest(row:Row){
 const base=`/bff/meta/accounts/${row.account_id}/launch/full`;
 return row.exchange_request_id?await metaBff(`${base}/${encodeURIComponent(row.exchange_request_id)}`)
  :(await metaBff(`${base}/by-key?idempotencyKey=${encodeURIComponent(row.idempotency_key)}`))?.launch?.request??null;
}
/** Uzgodnienie startu z exchange (ekran i worker robią to samo): COMPLETED daje id kampanii w Meta, FAILED powód.
 *  FAILED z zaplanowanym ponowieniem (np. limit Meta po potwierdzonej pauzie) jeszcze się nie skończył — exchange spróbuje sam,
 *  więc zostaje w toku; wcześniej panel uznawał go za koniec i nie widział kampanii, którą ponowienie potem tworzyło. */
async function reconcileLaunch(row:Row,now=Date.now()){
 const stale=row.status==='validating'?now-new Date(row.updated_at).getTime()>STALE_VALIDATING
  :row.status==='processing'&&!row.exchange_request_id&&now-new Date(row.created_at).getTime()>STALE_VALIDATING;
 if(row.status==='validating'&&!stale)return row;
 const request=await exchangeRequest(row);
 const state=String(request?.status??'').toUpperCase();
 // Ponowienie zaległe ponad 30 min (exchange go pominął, np. wymaga sprawdzenia) to już koniec, nie wieczne „w toku”.
 const retry=!!request?.nextRetryAt&&Date.parse(request.nextRetryAt)>now-30*60_000;
 const next=state==='COMPLETED'?'completed':state==='FAILED'?(retry?'processing':'failed'):request?'processing':stale?'failed':row.status;
 const error=next!=='failed'?null:request?text(request.errorMessage,1000)||'Meta nie utworzyła kampanii.':'Start przerwany przed przyjęciem zlecenia przez Meta — nic nie powstało. Uruchom ponownie.';
 const exchange=request?{status:state,step:request.currentStep??null,compensation:request.compensationStatus??null,compensationMessage:text(request.compensationMessage,500)||null,
  retryAttempts:Number(request.retryAttempts)||0,nextRetryAt:request.nextRetryAt??null,checkedAt:new Date(now).toISOString()}:null;
 // Tylko z otwartego stanu: równoległy odczyt (ekran i worker) nie cofnie zakończonego startu.
 const saved=(await baza().query(`UPDATE meta_launches SET status=$2,meta_campaign_id=COALESCE($3,meta_campaign_id),exchange_request_id=COALESCE($4,exchange_request_id),error=$5,
  exchange_state=COALESCE($6,exchange_state),started_at=CASE WHEN $2='completed' AND payload->>'publish'='true' THEN COALESCE(started_at,now()) ELSE started_at END,updated_at=now()
  WHERE id=$1 AND status=ANY($7) RETURNING *`,[row.id,next,request?.metaCampaignId?String(request.metaCampaignId):null,request?.requestId?String(request.requestId):null,error,exchange,OPEN])).rows[0];
 return saved??(await baza().query('SELECT * FROM meta_launches WHERE id=$1',[row.id])).rows[0];
}
/** Postęp zlecenia dla ekranu „Nowa kampania” (ten sam zapis co worker). */
export async function launchStatus(id:string){
 const row=(await baza().query('SELECT * FROM meta_launches WHERE id=$1',[id])).rows[0];
 if(!row)throw new CommerceError('Nie znaleziono uruchomienia.',404);
 return publicLaunch(OPEN.includes(row.status)?await reconcileLaunch(row):row);
}
// Nieudany start z kampanią w Meta (limit Meta przerwał start, pauza kompensacyjna exchange'u też padła, a kampania
// wydawałaby poza automatem). Exchange nie ponowi pauzy sam (krok bez potwierdzenia blokuje
// dziennik operacji), więc worker raz odczytuje kampanię: działa, a exchange nie potwierdził pauzy → wstrzymuje ją (jak „Wstrzymaj”
// w Kampaniach; tylko pauza, nigdy włączenie). Wstrzymana, albo wznowiona świadomie po potwierdzonej pauzie → zostaje, jak jest.
// Zestawy takiej kampanii pilnuje automat wyłączania (meta-autostop.ts bierze każdy start z kampanią w Meta).
async function guardFailedCampaign(row:Row){
 const request=await exchangeRequest(row).catch(()=>null);
 const compensation=String(request?.compensationStatus??row.exchange_state?.compensation??'').toUpperCase()||null;
 const before=String((await metaBff(`/bff/meta/accounts/${row.account_id}/campaigns/${row.meta_campaign_id}`))?.status??'').toUpperCase();
 if(!before)throw Error('Meta nie zwróciła stanu kampanii.');
 const pause=before==='ACTIVE'&&compensation!=='COMPLETED';
 if(pause)await setStatus(row.account_id,'campaign',row.meta_campaign_id,'pause');
 const guard:CampaignGuard={status:pause?'PAUSED':before,before,compensation,paused:pause,checkedAt:new Date().toISOString()};
 console.log('[meta-launch]',JSON.stringify({guard:row.id,campaign:row.meta_campaign_id,...guard}));
 return (await baza().query('UPDATE meta_launches SET campaign_guard=$2,updated_at=now() WHERE id=$1 RETURNING *',[row.id,guard])).rows[0];
}
// Nieudany start z kampanią w Meta to zwykle kampania, która powstała w całości albo prawie („Nieudany start”
// po limicie Meta, a w Meta już zestaw z reklamami, który wydaje). Worker uzgadnia go z Meta: odczyt struktury
// kampanii (hierarchia z exchange'u, a przed decyzją o braku — świeży odczyt z Meta przez refresh) i porównanie z planem startu po
// nazwach. Wszystko jest → start „completed” z zachowaniem faktycznego stanu kampanii (nic nie jest wznawiane). Czegoś brakuje,
// a błąd jest odnawialny (shared/failure-reason.ts: limit, chwilowy błąd) → po odczekaniu (Retry after z błędu, najmniej 30 min
// między próbami) worker sam dokłada brakujące zestawy (POST /campaigns/{id}/adsets) i reklamy (POST /adsets/{id}/ads) — zawsze
// PAUSED, ze Strony marki ze zlecenia; najwyżej 3 próby. Potem albo przy błędzie nieodnawialnym: jeden konkretny powód
// („Brakuje reklam: 2/10 — Meta odrzuca (…)”) i „Wznów” w panelu (nowa pula prób). Exchange'owe partial-resolution (prepare/accept)
// to ręczna decyzja operatora z uzasadnieniem w exchange'u — nie nadaje się do automatu i niczego nie dokłada, więc go nie używamy.
const COMPLETE_MAX=3,COMPLETE_GAP_MIN=30;
export const retryAfterMs=(text:string|null|undefined)=>{const m=/retry after (\d+) ?(?:s|sec|seconds)\b/i.exec(String(text??''));return m?Number(m[1])*1000:0;};
type PlanAd={name:string;adSetName:string;creative:Row|undefined};
type PlanSet={name:string;dailyBudget:number;countries:string[];promotedObjectJson:string;optimizationGoal:string};
/** Plan startu ze zlecenia: zestawy i reklamy z nazwami, pod którymi exchange je tworzy. */
export function launchPlan(payload:Row){
 const sets:PlanSet[]=(Array.isArray(payload?.adSets)?payload.adSets:[]).map((s:Row)=>{let countries:string[]=[];try{countries=JSON.parse(String(s.targetingJson??'{}'))?.geo_locations?.countries??[];}catch{/* bez kierowania */}
  return {name:String(s.name??''),dailyBudget:Number(s.dailyBudget)||DEFAULT_ADSET_BUDGET,countries,promotedObjectJson:String(s.promotedObjectJson??''),optimizationGoal:String(s.optimizationGoal??'OFFSITE_CONVERSIONS')};});
 const creatives=new Map((Array.isArray(payload?.creatives)?payload.creatives:[]).map((c:Row)=>[String(c.name),c]));
 const ads:PlanAd[]=(Array.isArray(payload?.ads)?payload.ads:[]).map((a:Row)=>({name:String(a.name??''),adSetName:String(a.adSetName??''),creative:creatives.get(String(a.creativeName??a.name))}));
 return {sets,ads};
}
/** Czego z planu nie ma w kampanii (po nazwie; obiekt w dowolnym stanie — wstrzymany czy zarchiwizowany — liczy się jako jest). */
export function missingFromPlan(plan:ReturnType<typeof launchPlan>,h:ReturnType<typeof parseHierarchy>){
 const sets=new Map(h.adSets.map(s=>[s.name,s])),ads=new Set(h.ads.map(a=>a.name));
 return {sets:plan.sets.filter(s=>!sets.has(s.name)),ads:plan.ads.filter(a=>!ads.has(a.name)),present:sets};
}
async function campaignStructure(row:Row,fresh:boolean){
 const path=`/bff/meta/accounts/${row.account_id}/campaigns/${row.meta_campaign_id}`;
 return parseHierarchy(fresh?await metaBff(`${path}/refresh`,undefined,'POST',LONG):await metaBff(`${path}/hierarchy`));
}
/** Reklama z planu w kształcie „dodaj reklamę” exchange'u: plik z biblioteki panelu, Strona marki ze zlecenia, zawsze PAUSED. */
function planAdRequest(payload:Row,ad:PlanAd){
 const {assetId,format,...creative}=ad.creative??{},file=payload?.libraryAssets?.[assetId]??{};
 return {name:ad.name,productId:payload.productId,creative:{...creative,name:ad.name,format,libraryCreativeId:assetId,renderUrl:file.renderUrl??creativeRenderUrl(String(assetId)),checksum:file.checksum}};
}
async function addMissing(row:Row,miss:ReturnType<typeof missingFromPlan>){
 const p=row.payload,base=`/bff/meta/accounts/${row.account_id}`;
 for(const set of miss.sets){
  const ads=miss.ads.filter(a=>a.adSetName===set.name&&a.creative);
  if(!ads.length)continue;
  await metaBff(`${base}/campaigns/${row.meta_campaign_id}/adsets`,{name:set.name,countries:set.countries,dailyBudget:set.dailyBudget,status:'PAUSED',optimizationGoal:set.optimizationGoal,
   promotedObjectJson:set.promotedObjectJson,pageId:p.pageId,ads:ads.map(a=>planAdRequest(p,a))},'POST',LONG);
 }
 for(const ad of miss.ads){
  const set=miss.present.get(ad.adSetName);if(!set||!ad.creative)continue;
  const r=planAdRequest(p,ad);
  await metaBff(`${base}/adsets/${set.id}/ads`,{...r,status:'PAUSED',creative:{...r.creative,pageId:p.pageId}},'POST',LONG);
 }
}
const saveCompletion=(row:Row,c:Completion)=>baza().query("UPDATE meta_launches SET completion=$2,updated_at=now() WHERE id=$1 AND status='failed' RETURNING *",[row.id,c]).then(r=>r.rows[0]??row);
/** Jedno podejście do nieudanego startu z kampanią w Meta (opis wyżej); zwraca zapis po zmianie. */
export async function completeFailedLaunch(row:Row,now=new Date()):Promise<Row>{
 const prior:Completion|null=row.completion??null;
 if(prior?.state==='refused'||prior?.nextAt&&Date.parse(prior.nextAt)>now.getTime())return row;
 const plan=launchPlan(row.payload),total=plan.ads.length,attempts=prior?.attempts??0;
 const refuse=(error:string|null,n:number,count:number)=>saveCompletion(row,{state:'refused',attempts:n,nextAt:null,missing:count,total,error,
  reason:`${count?`Brakuje reklam: ${count}/${total}`:'Kampania niepełna'} — ${failureLine(classifyFailure(error??'Meta nie utworzyła części kampanii.'))}`,checkedAt:now.toISOString()});
 // Odczyt struktury też bywa limitowany: nieudany liczy się jak próba (bez wiecznego błędu kroku co minutę).
 const read=async(fresh:boolean)=>{try{return missingFromPlan(plan,await campaignStructure(row,fresh));}catch(e){return text(e instanceof Error?e.message:String(e),1000)||'Meta nie zwróciła struktury kampanii.';}};
 const unread=(error:string)=>attempts+1>=COMPLETE_MAX?refuse(error,attempts+1,Number(prior?.missing)||0)
  :saveCompletion(row,{state:'waiting',attempts:attempts+1,nextAt:new Date(now.getTime()+Math.max(COMPLETE_GAP_MIN*60_000,retryAfterMs(error))).toISOString(),
   missing:Number(prior?.missing)||0,total,error,reason:null,checkedAt:now.toISOString()});
 let miss=await read(false);
 if(typeof miss!=='string'&&(miss.sets.length||miss.ads.length))miss=await read(true);
 if(typeof miss==='string')return unread(miss);
 const done=async(attempts:number)=>{
  const saved=(await baza().query(`UPDATE meta_launches SET status='completed',error=NULL,completion=$2,updated_at=now() WHERE id=$1 AND status='failed' RETURNING *`,
   [row.id,{state:'done',attempts,nextAt:null,missing:0,total,error:null,reason:null,checkedAt:now.toISOString()}])).rows[0];
  console.log('[meta-launch]',JSON.stringify({completed:row.id,campaign:row.meta_campaign_id,attempts,ads:total}));
  return saved??row;
 };
 if(!miss.sets.length&&!miss.ads.length)return done(attempts);
 const last=prior?.error??row.error??null;
 // Błąd nieodnawialny nie przejdzie sam — od razu powód; „Wznów” (manual) daje jedną pulę prób mimo to.
 if(!prior?.manual&&attempts===0&&last&&classifyFailure(last).kind!=='renewable')return refuse(last,0,miss.ads.length);
 // Pierwsze podejście dopiero po „Retry after” błędu startu (liczone od jego zapisu).
 const wait=prior?null:new Date(new Date(row.updated_at).getTime()+retryAfterMs(last));
 if(wait&&wait>now)return saveCompletion(row,{state:'waiting',attempts,nextAt:wait.toISOString(),missing:miss.ads.length,total,error:last,reason:null,checkedAt:now.toISOString()});
 let error:string|null=null;
 try{await addMissing(row,miss);}catch(e){error=text(e instanceof Error?e.message:String(e),1000)||'Meta nie dodała brakujących reklam.';}
 const after=await read(true);
 if(typeof after==='string')return unread(error??after);
 console.log('[meta-launch]',JSON.stringify({complete:row.id,campaign:row.meta_campaign_id,attempt:attempts+1,missingBefore:miss.ads.length,missingAfter:after.ads.length,error}));
 if(!after.sets.length&&!after.ads.length)return done(attempts+1);
 const n=attempts+1,reason=error??last;
 if(n>=COMPLETE_MAX||error&&classifyFailure(error).kind!=='renewable')return refuse(reason,n,after.ads.length);
 return saveCompletion(row,{state:'waiting',attempts:n,nextAt:new Date(now.getTime()+Math.max(COMPLETE_GAP_MIN*60_000,retryAfterMs(reason))).toISOString(),
  missing:after.ads.length,total,error:reason,reason:null,checkedAt:now.toISOString()});
}
/** „Wznów” niepełnej kampanii (panel): nowa pula 3 prób od razu — worker sprawdzi i dokończy w najbliższym takcie. */
export async function resumeCompletion(launchId:string){
 const row=(await baza().query("SELECT * FROM meta_launches WHERE id=$1",[launchId])).rows[0];
 if(!row)throw new CommerceError('Nie znaleziono uruchomienia.',404);
 if(row.status!=='failed'||!row.meta_campaign_id)return publicLaunch(row);
 return publicLaunch(await saveCompletion(row,{state:'waiting',attempts:0,nextAt:null,missing:Number(row.completion?.missing)||0,total:Number(row.completion?.total)||0,
  error:row.completion?.error??row.error??null,reason:null,manual:true,checkedAt:new Date().toISOString()}));
}
/** Krok workera sprzedaży (co minutę): otwarte starty do końca jak na ekranie (zakończony trafia pod automat wyłączania, który
 *  bierze kampanie z meta_launches), jednorazowe sprawdzenie nieudanych startów, po których kampania została w Meta, i ich
 *  uzgadnianie z Meta (completeFailedLaunch) — w następnym takcie po ochronie. */
export async function launchTick(now=new Date()){
 const rows=(await baza().query(`SELECT * FROM meta_launches WHERE status IN ('accepted','processing') OR status='validating' AND updated_at<$1
  OR status='failed' AND meta_campaign_id IS NOT NULL AND (campaign_guard IS NULL OR COALESCE(completion->>'state','waiting')='waiting'
   AND COALESCE((completion->>'nextAt')::timestamptz,'-infinity')<=$2) ORDER BY created_at LIMIT 20`,[new Date(now.getTime()-STALE_VALIDATING),now])).rows;
 const out={checked:0,completed:0,guarded:0,paused:0,finished:0,errors:[] as string[]};
 for(let row of rows){
  try{
   if(OPEN.includes(row.status)){row=await reconcileLaunch(row,now.getTime());out.checked++;if(row.status==='completed')out.completed++;}
   if(row.status==='failed'&&row.meta_campaign_id&&!row.campaign_guard){row=await guardFailedCampaign(row);out.guarded++;if(row.campaign_guard?.paused)out.paused++;continue;}
   if(row.status==='failed'&&row.meta_campaign_id){row=await completeFailedLaunch(row,now);if(row.status==='completed')out.finished++;}
  }catch(e){out.errors.push(`${row.id}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(out.completed||out.guarded||out.finished||out.errors.length)console.log('[meta-launch]',JSON.stringify({tick:out}));
 return out;
}

// Nowy zestaw w istniejącej kampanii: tylko kampania uruchomiona z panelu (produkt, rynek i sklep z jej
// zlecenia). exchange (POST /campaigns/{id}/adsets) nie ma klucza idempotencji, więc zlecenie zapisujemy przed wywołaniem,
// nazwa zestawu jest niepowtarzalna, a zgubiona odpowiedź jest uzgadniana po nazwie w hierarchii kampanii — nigdy ślepo ponawiana.
const appendInput=z.object({launchId:z.string().uuid(),assetIds:z.array(z.string().uuid()).min(1).max(10),dailyBudget:budget,requestId:z.string().uuid(),
 /** „Uruchom zestaw od razu” (domyślnie odznaczone = zestaw i reklamy wstrzymane, start „Wznów” przy zestawie). */ activate:z.boolean().optional()}).strict();
const publicAppend=(r:Row)=>({id:r.id,launchId:r.launch_id,campaignId:r.meta_campaign_id,name:r.name,status:r.status,adSetId:r.meta_adset_id??null,dailyBudget:r.daily_budget,
 creativeCount:(r.asset_ids??[]).length,failures:(r.failures??[]) as {name:string;message:string}[],error:r.error??null,createdAt:r.created_at});
const pickId=(v:any)=>{const id=String(v?.id??v?.metaAdSetId??'').trim();return /^\d{5,30}$/.test(id)?id:null;};
/** Błąd bez odpowiedzi serwera (limit czasu, zerwane połączenie): zestaw mógł powstać. */
const unknownOutcome=(e:unknown)=>/abort|timeout|fetch failed|socket|ECONN|network/i.test(e instanceof Error?`${e.name} ${e.message}`:String(e));
const campaignNodes=async(accountId:string,campaignId:string)=>parseHierarchy(await metaBff(`/bff/meta/accounts/${accountId}/campaigns/${campaignId}/hierarchy`));
const adSetNames=async(accountId:string,campaignId:string)=>(await campaignNodes(accountId,campaignId)).adSets;
async function reconcileAppend(row:Row,transport:boolean,error:string|null){
 let found:{id:string}|undefined;
 try{found=(await adSetNames(row.account_id,row.meta_campaign_id)).find(s=>s.name===row.name);}catch{/* brak odczytu = stan nieznany */}
 const status=found?'completed':transport?'unknown':'failed';
 return (await baza().query('UPDATE meta_adset_appends SET status=$2,meta_adset_id=COALESCE($3,meta_adset_id),error=$4,updated_at=now() WHERE id=$1 RETURNING *',
  [row.id,status,found?.id??null,found?null:error])).rows[0];
}
export async function appendAdSet(raw:unknown){
 const p=appendInput.parse(raw);
 const prior=(await baza().query('SELECT * FROM meta_adset_appends WHERE request_id=$1',[p.requestId])).rows[0];if(prior)return publicAppend(prior);
 const launch=(await baza().query("SELECT * FROM meta_launches WHERE id=$1 AND status='completed' AND meta_campaign_id IS NOT NULL",[p.launchId])).rows[0];
 if(!launch)throw new CommerceError('Zestawy dodajesz tylko do kampanii uruchomionej z panelu, gdy Meta już ją utworzyła.',409);
 const market=marketProfile(launch.market_id??LEGACY_MARKET_ID);if(!market)throw new CommerceError('Nieznany rynek kampanii.',400);
 const store=await storeOf(launch.product_id,market.id);if(!store?.live_url)throw new CommerceError(`Sklep produktu na rynek ${market.pl.kraj} nie jest opublikowany.`,409);
 const page=await adPage(launch.product_id);if(!page)throw new CommerceError(NO_BRAND_PAGE,409);
 const account=await metaAccountInfo(launch.account_id);if(!account.pixelId)throw new CommerceError(`Konto Meta „${account.name}” nie ma piksela.`,409);
 await requirePromotable(account.id,page);
 const ready=new Map((await readyCreatives(launch.product_id,market.id)).map(c=>[c.assetId,c]));
 const chosen=[...new Set(p.assetIds)].map(id=>ready.get(id));
 if(chosen.some(c=>!c))throw new CommerceError('Któraś z kreacji nie jest już gotowa do reklam. Odśwież widok.',409);
 const list=chosen as LaunchCreative[],kinds=new Set(list.map(c=>c.media));
 const brand=text(await ourBrand(launch.product_id,store.brand),60);if(!brand)throw new CommerceError(NO_OUR_BRAND,409);
 // Nazwy kodowane jak przy starcie (meta-naming.ts): zestaw MARKA_KRAJ_TYP_DATA-GGMM, reklamy z DNA kreacji — niepowtarzalne w kampanii.
 const stamp=new Date().toLocaleString('sv-SE',{timeZone:'Europe/Warsaw'}).slice(0,16).replace(':','');
 const nodes=await campaignNodes(account.id,launch.meta_campaign_id),taken=new Set(nodes.adSets.map(s=>s.name));
 const tag=marketTag(market),first=adSetName({brand,tag,media:kinds.size>1?'mixed':list[0].media,stamp});
 let name=first;for(let n=2;taken.has(name);n++)name=`${first}-${n}`;
 const dna=await creativeDna(launch.product_id,list.map(c=>c.assetId));
 const adNames=uniqueNames(list.map((c,i)=>adName({brand,tag,dna:dna.get(c.assetId)??fallbackDna(c.media,i+1)})),nodes.ads.map(a=>a.name));
 const link=landingUrl(store.live_url);
 // pageId zestawu: exchange daje Stronę marki każdej reklamie zestawu (także w kampanii, która startowała ze Strony konta).
 // status PAUSED (domyślnie): exchange tworzy zestaw i jego reklamy wstrzymane; ACTIVE tylko po „Uruchom zestaw od razu”.
 const payload={name,countries:market.meta_countries,dailyBudget:p.dailyBudget,status:p.activate===true?'ACTIVE':'PAUSED',optimizationGoal:'OFFSITE_CONVERSIONS',promotedObjectJson:promoted(account.pixelId),pageId:page.id,
  ads:list.map((c,i)=>{const {assetId,format,...creative}=creativeOf(c,adNames[i],link);
   return {name:creative.name,productId:launch.product_id,creative:{...creative,format,libraryCreativeId:assetId,renderUrl:creativeRenderUrl(assetId),checksum:c.sha256}};})};
 const row=(await baza().query(`INSERT INTO meta_adset_appends(request_id,launch_id,account_id,meta_campaign_id,name,status,daily_budget,asset_ids,payload)
  VALUES($1,$2,$3,$4,$5,'creating',$6,$7,$8) ON CONFLICT(request_id) DO NOTHING RETURNING *`,[p.requestId,launch.id,account.id,launch.meta_campaign_id,name,p.dailyBudget,list.map(c=>c.assetId),payload])).rows[0];
 if(!row)return publicAppend((await baza().query('SELECT * FROM meta_adset_appends WHERE request_id=$1',[p.requestId])).rows[0]);
 try{
  const r=await metaBff(`/bff/meta/accounts/${account.id}/campaigns/${launch.meta_campaign_id}/adsets`,payload,'POST',LONG);
  const id=pickId(r?.adSet),failures=(Array.isArray(r?.failures)?r.failures:[]).map((f:Row)=>({name:text(f?.name,200),message:text(f?.message,500)}));
  if(!id)return publicAppend(await reconcileAppend(row,true,'Meta nie zwróciła identyfikatora zestawu.'));
  console.log('[meta-append]',JSON.stringify({id:row.id,launch:launch.id,campaign:launch.meta_campaign_id,adSet:id,ads:list.length,failures:failures.length,dailyBudget:p.dailyBudget,page:page.id,status:payload.status}));
  return publicAppend((await baza().query('UPDATE meta_adset_appends SET status=$2,meta_adset_id=$3,failures=$4,updated_at=now() WHERE id=$1 RETURNING *',
   [row.id,failures.length?'partial':'completed',id,JSON.stringify(failures)])).rows[0]);
 }catch(e){return publicAppend(await reconcileAppend(row,unknownOutcome(e),e instanceof Error?brandPageError(e.message,page):'Meta nie utworzyła zestawu.'));}
}
/** Stan dodania zestawu; nieznany wynik sprawdza hierarchię kampanii po nazwie (bez ponawiania zlecenia). */
export async function appendStatus(id:string){
 const row=(await baza().query('SELECT * FROM meta_adset_appends WHERE id=$1',[id])).rows[0];
 if(!row)throw new CommerceError('Nie znaleziono zlecenia zestawu.',404);
 return publicAppend(row.status==='unknown'||row.status==='creating'&&Date.now()-new Date(row.updated_at).getTime()>LONG+60_000?await reconcileAppend(row,true,row.error):row);
}

