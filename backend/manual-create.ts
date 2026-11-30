import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { baza } from './db';
import { srodowiskoPodpiete } from './srodowisko';
import { saveAsset } from './assets';
import { createStage, getProduct, EXTRA_BRANDS_MAX } from './workflow';
import { stagePrompt, PROMPT_VERSION } from './prompts';
import { aliProductId, aliCanonical, operatorOffer } from './manual-product';
import { derivedRequestId } from './research-chain';
import { classifyCompetitorInput } from '../shared/competitor';

// „Dodaj własny produkt”: operatorka wrzuca zdjęcia produktu albo link do AliExpress i opcjonalnie
// podaje markę, na której reklamach się wzorujemy. Produkt trafia na tę samą listę co wyniki
// „Szukaj z AI” i przechodzi te same etapy. Zdjęcia zapisujemy od razu; pobranie z AliExpress
// i znalezienie marki to zwykłe etapy „Sklep” i „Reklamy konkurencji” z dziennikiem kosztów.
// Link do AliExpress to od razu NASZ dostawca: etap „Dostawca” rusza
// z tym linkiem i sprawdza tylko tę ofertę (wariant, cena, dostawa), bez szukania innych.

/** Jedna wspólna „sesja wyszukiwania” na produkty dodane ręcznie (wymóg klucza obcego tabeli wyników). */
const MANUAL_SEARCH_REQUEST='8f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5';
const IMAGE=/^image\/(png|jpeg|webp)$/;
export const ManualProductInput=z.object({
  name:z.string().trim().min(2,'Podaj nazwę produktu.').max(120),
  description:z.string().trim().max(1500).default(''),
  aliexpress_url:z.string().trim().max(1000).default(''),
  brand_query:z.string().trim().max(200).default(''),
  instagram_screenshot:z.boolean().default(false),
});
export type UploadedPhoto={bytes:Buffer;mimeType:string;name:string};

async function manualSearchSession(){
  await baza().query(`INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings,message,finished_at) VALUES($1,'complete',5,'Produkty dodane ręcznie',$2,'Produkty dodane ręcznie',now()) ON CONFLICT(request_id) DO NOTHING`,[MANUAL_SEARCH_REQUEST,{manual:true}]);
  return (await baza().query('SELECT id FROM ai_product_search_sessions WHERE request_id=$1',[MANUAL_SEARCH_REQUEST])).rows[0].id as string;
}

export async function createManualProduct(raw:unknown,photos:UploadedPhoto[]){
  const input=ManualProductInput.parse(raw);
  const aliId=input.aliexpress_url?aliProductId(input.aliexpress_url):null;
  if(input.aliexpress_url&&!aliId)throw new Error('To nie wygląda na link do produktu AliExpress (…aliexpress.com/item/…).');
  if(!photos.length&&!aliId)throw new Error('Dodaj zdjęcie produktu albo link do AliExpress.');
  if(input.instagram_screenshot&&!photos.length)throw new Error('Dodaj screen z Instagrama z widoczną nazwą konta.');
  if(photos.length>6)throw new Error('Najwyżej 6 zdjęć naraz.');
  for(const p of photos){if(!IMAGE.test(p.mimeType))throw new Error(`Plik „${p.name}” nie jest zdjęciem PNG, JPEG ani WebP.`);if(!p.bytes.length||p.bytes.length>12_000_000)throw new Error(`Zdjęcie „${p.name}” jest puste albo większe niż 12 MB.`);}
  const searchId=await manualSearchSession();
  const key=randomUUID();
  const offer=input.aliexpress_url?operatorOffer(input.aliexpress_url):null;
  // Jedno pole „Konkurencja”: nazwa marki, adres sklepu, profil albo link do reklamy GetHookd — każde trafia tam, gdzie pasuje
  // (adres sklepu nie jest już nazwą marki, a GetHookd szuka marki po domenie).
  const typed=input.brand_query?classifyCompetitorInput(input.brand_query):null;
  if(typed?.kind==='invalid'||typed?.kind==='material')throw new Error(typed.kind==='invalid'?`Konkurencja: ${typed.error}`:'Konkurencja: to link do posta albo filmu. Wpisz nazwę marki, adres sklepu albo profil — film dodasz potem w „Reklamy konkurencji”.');
  const brandName=typed?.kind==='name'?typed.name:null;
  const store=typed?.kind==='store'?typed:null;const profile=typed?.kind==='profile'?typed:null;
  const brand={id:null,name:brandName,query:brandName??store?.domain??null,...(typed?.kind==='gethookd_ad'?{query:`reklama GetHookd ${typed.ad_id}`,ad_id:typed.ad_id}:{}),...(store?{store_url:store.url}:{})};
  const identity=store||profile||brandName?{competitor_identity:{...(brandName?{name:brandName}:{}),...(store?{store_url:store.url}:{}),...(profile?{profiles:[{platform:profile.platform,url:profile.url,handle:profile.handle,added_at:new Date().toISOString()}]}:{})}}:{};
  const igSource=profile?.platform==='instagram'&&profile.handle?{instagram_source:{handle:profile.handle,profile_url:profile.url,verified_product:true,confidence:'high',source:'operator'}}:{};
  const evidence={manual:true,title:input.name,body:input.description||null,aliexpress:aliId?{product_id:aliId,url:aliCanonical(aliId),sku_id:offer?.sku_id??null,link:input.aliexpress_url}:null,brand,...identity,...igSource};
  let productId:string;
  try{
    productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
      VALUES($1,-nextval('manual_product_seq'),$2,$2,$3,$4,$5,'',NULL,$6,$7,$8,'Produkt dodany ręcznie','','') RETURNING id`,
      [searchId,input.name,`manual:${key}`,aliId?aliCanonical(aliId):`manual:${key}`,aliId?aliCanonical(aliId):'',brandName,evidence,input.description])).rows[0].id;
  }catch(error:any){if(error?.code==='23505')throw new Error('Ten produkt AliExpress jest już na liście.');throw error;}
  if(photos.length){
    // Zdjęcia operatorki to zdjęcia NASZEGO produktu: zapis jako materiał źródłowy, wynik etapu „Sklep” od razu gotowy.
    const sessionId=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,message,finished_at) VALUES($1,$2,'store',$3,$4,$5,'running','Zapisywanie zdjęć produktu',NULL) RETURNING id`,
      [randomUUID(),productId,stagePrompt('store'),PROMPT_VERSION,{source_mode:'manual_v1',product:await getProduct(productId),previous:{},options:{}}])).rows[0].id;
    const assets=[];
    for(const [i,p] of photos.entries()){const a=await saveAsset(productId,sessionId,{bytes:p.bytes,name:p.name||`zdjecie-produktu-${i+1}`,mimeType:p.mimeType,kind:'source',metadata:{manual_upload:true,...(input.instagram_screenshot?{rights:'third_party',third_party:true}:{rights:'operator_owned'})}});assets.push({asset_id:a.id,source_asset_id:a.id,mime_type:a.mime_type,name:a.name});}
    await baza().query("UPDATE app_sessions SET status='completed',message='Zdjęcia produktu zapisane.',finished_at=now(),updated_at=now(),result=$2 WHERE id=$1",
      [sessionId,{source_mode:'manual_v1',summary:'Zdjęcia produktu dodane ręcznie.',warnings:[],sources:[],url:aliId?aliCanonical(aliId):null,assets,missing_assets:[],missing_requirements:[]}]);
  }
  const started:string[]=[];
  // Z linku AliExpress etap „Sklep” pobiera dane i wszystkie zdjęcia oferty, a z adresu sklepu konkurencji — jego stronę i media
  // (zdjęcia operatorki zostają w wyniku).
  if(aliId||store){await createStage(productId,'store',{request_id:randomUUID()});started.push('store');}
  if(aliId){await createStage(productId,'supplier',{request_id:derivedRequestId(productId,'supplier-link'),supplier_url:input.aliexpress_url});started.push('supplier');}
  // Reklamy konkurencji: z agentem (środowisko wykonawcze) jedna sesja sama szuka marki po zdjęciach, screenie i wskazówce
  // i sama rozpoznaje screeny. Bez niego — dawne źródła.
  if(srodowiskoPodpiete()&&(photos.length||input.brand_query)){await createStage(productId,'ads',{request_id:randomUUID()});started.push('ads');}
  else if(input.instagram_screenshot){await createStage(productId,'ads',{request_id:randomUUID(),ads_gethookd:false,ads_internet:true,ads_instagram_screenshot:true});started.push('ads');}
  else if(input.brand_query){await createStage(productId,'ads',{request_id:randomUUID()});started.push('ads');}
  return {id:productId,started};
}

/** Wybór marki do wzorowania spośród kandydatów — zapis na produkcie i ponowne pobranie jej reklam. */
export async function chooseSourceBrand(productId:string,raw:unknown){
  const {brand_id,brand_name}=z.object({brand_id:z.number().int().positive(),brand_name:z.string().trim().min(1).max(200)}).parse(raw);
  const product=await getProduct(productId);const key=product.evidence?.manual?'brand':'competitor';
  // Ostatni wynik z listą marek (po wyborze przychodzą już pobrane reklamy, a wybór można zmienić).
  const latest=(await baza().query("SELECT result FROM app_sessions WHERE product_id=$1 AND stage='ads' AND result ? 'brand_candidates' AND jsonb_array_length(COALESCE(result->'brand_candidates','[]'::jsonb))>0 ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.result;
  if(!(latest?.brand_candidates??[]).some((c:any)=>Number(c.id)===brand_id))throw new Error('Wybierz markę z listy znalezionych.');
  // Fraza, po której znaleziono markę — po niej pobierzemy jej reklamy tego produktu.
  const productQuery=String(latest?.brand_query??'').trim()||null;
  await baza().query(`UPDATE ai_product_search_results SET ${key==='brand'?'brand_name=$2,':''}evidence=jsonb_set(evidence,'{${key}}',COALESCE(evidence->'${key}','{}'::jsonb)||jsonb_build_object('id',$3::bigint,'name',$2::text,'query',evidence->'${key}'->'query','product_query',$4::text)) WHERE id=$1`,[productId,brand_name,brand_id,productQuery]);
  return createStage(productId,'ads',{request_id:randomUUID()});
}

/**
 * Produkty dodane z linkiem do AliExpress przed tą zmianą: dostawcą jest ich link. Uruchamiamy
 * etap „Dostawca” z linkiem tam, gdzie nie ma gotowego dostawcy ani trwającego etapu. Stały
 * identyfikator zlecenia sprawia, że każdy produkt dostaje to automatycznie tylko raz.
 */
export async function startLinkedSuppliers(){
  const {rows}=await baza().query(`SELECT p.id,p.evidence FROM ai_product_search_results p
    WHERE p.deleted_at IS NULL AND p.evidence->>'manual'='true' AND p.evidence->'aliexpress'->>'product_id' IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM app_sessions s WHERE s.product_id=p.id AND s.stage='supplier' AND (s.status IN ('queued','running') OR (s.status='completed' AND s.result->'selected_product'->>'ready'='true')))`);
  const started:string[]=[];
  for(const p of rows){
    const a=p.evidence.aliexpress;const link=typeof a.link==='string'&&a.link?a.link:a.sku_id?`${a.url}?skuId=${a.sku_id}`:a.url;
    try{const r=await createStage(p.id,'supplier',{request_id:derivedRequestId(p.id,'supplier-link'),supplier_url:link});if(r.created)started.push(p.id);}
    catch(e){console.error('[supplier-link]',p.id,e instanceof Error?e.message:String(e));}
  }
  return started;
}

/**
 * „Na czyich reklamach się wzorujemy?” (produkty dodane z samym linkiem do AliExpress
 * nie miały marki konkurencji, więc pobieranie reklam od razu się wywracało, a „Wznów” robiło to samo).
 * Przyjmuje nazwę marki, adres sklepu (szukamy po domenie) albo link do reklamy w GetHookd (marka z tej reklamy).
 */
export function competitorInput(raw:unknown):{query:string;ad_id:number|null}{
  const v=String(raw??'').trim();
  if(v.length<2||v.length>300)throw new Error('Wpisz nazwę marki albo wklej link (od 2 do 300 znaków).');
  let url:URL|null=null;
  if(!/\s/.test(v)&&/\./.test(v))try{url=new URL(/^https?:\/\//i.test(v)?v:`https://${v}`);}catch{}
  if(!url)return {query:v,ad_id:null};
  const host=url.hostname.replace(/^www\./,'').toLowerCase();
  if(/(^|\.)gethookd\.ai$/.test(host)){
    const id=Number(url.searchParams.get('ad_id')??url.pathname.match(/(\d{4,})/)?.[1]);
    if(!Number.isSafeInteger(id)||id<=0)throw new Error('W tym linku GetHookd nie ma numeru reklamy. Wklej link do konkretnej reklamy albo wpisz nazwę marki.');
    return {query:`reklama GetHookd ${id}`,ad_id:id};
  }
  if(/(^|\.)(facebook|fb|instagram)\.com$/.test(host))throw new Error('Link z Facebooka nie wskazuje marki w GetHookd. Wpisz nazwę marki albo adres jej sklepu.');
  if(/(^|\.)aliexpress\./.test(host))throw new Error('To link do AliExpress, czyli dostawca. Tu wpisz markę konkurencji albo adres jej sklepu.');
  return {query:host,ad_id:null};
}
/**
 * Marka do wzorowania przy każdym produkcie.
 * Własny produkt: evidence.brand. Produkt z wyszukiwania: evidence.competitor — marka reklamy źródłowej
 * zostaje, a `reset` wraca do niej.
 */
/**
 * Dodatkowe marki do wzorowania (więcej niż jedna marka, także dodana ręcznie).
 * Lista w evidence.extra_brands; po zmianie reklamy wszystkich marek pobierają się od nowa.
 */
export async function addExtraBrand(productId:string,raw:unknown){
  const product=await getProduct(productId);const ev=product.evidence??{};
  const {query,ad_id}=competitorInput(raw);
  const list:any[]=Array.isArray(ev.extra_brands)?ev.extra_brands:[];
  if(list.length>=EXTRA_BRANDS_MAX)throw new Error(`Najwyżej ${EXTRA_BRANDS_MAX} dodatkowe marki. Usuń którąś, żeby dodać nową.`);
  const low=(v:any)=>String(v??'').trim().toLocaleLowerCase('pl-PL');
  const main=ev.manual?ev.brand:ev.competitor??{name:product.brand_name};
  const same=(b:any)=>ad_id?Number(b?.ad_id)===ad_id:[b?.query,b?.name].some(v=>low(v)===low(query));
  if(same(main))throw new Error('To jest już główna marka do wzorowania.');
  if(list.some(same))throw new Error('Ta marka jest już na liście.');
  // Produkt z wyszukiwania bez wskazanej marki: główną zostaje marka reklamy źródłowej — zapisujemy ją jawnie,
  // żeby reklamy wszystkich marek pobierała jedna ścieżka (marka + produkt).
  const keepSource=!ev.manual&&!ev.competitor&&Number(product.brand_id)>0;
  await baza().query(`UPDATE ai_product_search_results SET evidence=jsonb_set(${keepSource?"jsonb_set(evidence,'{competitor}',jsonb_build_object('id',$4::bigint,'name',$5::text,'query',$5::text))":'evidence'},'{extra_brands}',
    COALESCE(evidence->'extra_brands','[]'::jsonb)||jsonb_build_array(jsonb_build_object('id',NULL::bigint,'name',NULL::text,'query',$2::text,'ad_id',$3::bigint))) WHERE id=$1`,
    [productId,query,ad_id,...(keepSource?[Number(product.brand_id),String(product.brand_name??'')]:[])]);
  return createStage(productId,'ads',{request_id:randomUUID()});
}
export async function removeExtraBrand(productId:string,index:number){
  const product=await getProduct(productId);const list:any[]=Array.isArray(product.evidence?.extra_brands)?product.evidence.extra_brands:[];
  if(!Number.isInteger(index)||index<0||index>=list.length)throw new Error('Nie ma takiej marki na liście.');
  await baza().query("UPDATE ai_product_search_results SET evidence=evidence #- ARRAY['extra_brands',$2::text] WHERE id=$1",[productId,index]);
  return createStage(productId,'ads',{request_id:randomUUID()});
}
export async function setCompetitor(productId:string,raw:unknown,reset=false){
  const product=await getProduct(productId);const manual=!!product.evidence?.manual;
  if(reset){
    if(manual)throw new Error('Własny produkt nie ma reklamy źródłowej — wpisz markę, na której się wzorujemy.');
    if(!product.evidence?.competitor)throw new Error('Ten produkt już wzoruje się na marce z reklamy źródłowej.');
    await baza().query("UPDATE ai_product_search_results SET evidence=evidence-'competitor' WHERE id=$1",[productId]);
    return createStage(productId,'ads',{request_id:randomUUID()});
  }
  const {query,ad_id}=competitorInput(raw);
  await baza().query(`UPDATE ai_product_search_results SET ${manual?'brand_name=NULL,':''}
    evidence=jsonb_set(evidence,'{${manual?'brand':'competitor'}}',jsonb_build_object('id',NULL::bigint,'name',NULL::text,'query',$2::text,'ad_id',$3::bigint)) WHERE id=$1`,[productId,query,ad_id]);
  return createStage(productId,'ads',{request_id:randomUUID()});
}
