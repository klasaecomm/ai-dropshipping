import { baza } from '../db';
import { marketSql } from '../markets';
import {currentAnglesSql,OWN_ARGUMENT_POLICY,RETIRED_ANGLE_REASON} from './arguments';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getAsset, publicAsset, saveAsset } from '../assets';
import { stagePrompt, PROMPT_VERSION } from '../prompts';
import { DOMYSLNE_KPI, ocenWynik, sprawdzKpi, type Kpi, type Wynik } from './series';
import { splaszczNisze } from './inspirations';
import { nazwaStylu } from './visual-styles';

// Stan etapu 2 „Stwórz własne kreacje”: pomysły, kreacje z wersjami, serie, KPI z wynikami,
// zasady sceny, zdjęcie i fakty o produkcie, ustawienia kreacji.
// Bez płatnych operacji — te idą przez sesje etapu „own” i dziennik app_calls.

export type OwnConcept={id:string;product_id:string;numer:number;source:string;typ:string|null;format_id:string|null;angle:string;slogan:string;copy_pl:any;image_prompt:string;produkcja:string|null;
  pattern_asset_id:string|null;pattern_ad_id:string|null;parent_creative_id:string|null;aspect:string;warning:string|null;excluded:boolean;created_at:string;
  seria_id:string|null;medium:string;format_uzasadnienie:any;inspiration_ref:string|null;visual_style:string|null;naglowek_test:any;brief_key?:string|null;editorial?:any;visible_text?:string[]|null;
  /** Rynek klienta pomysłu; NULL = praca sprzed rynków (PL). */ market_id?:string|null};
export type OwnCreative={id:string;product_id:string;concept_id:string;numer:number;wariant:number|null;status:string;asset_id:string|null;versions:any[];review:any;uwagi:string|null;error:string|null;
  for_ads:boolean;ulubiona?:boolean;rules_result:any;meta_text:any;created_at:string;updated_at:string;cancel_requested:boolean;market_id?:string|null};
export type OwnRule={id:string;numer:number;tresc:string;kiedy:string;aktywna:boolean};
export type OwnFacts={photo_asset_id:string|null;wyglad:string|null;uzycie:string|null;uzycie_manual:boolean;photo_manual:boolean;source_key?:string|null;source_basis?:any};
export type OwnNiche={key:string;name:string;queries:string[]};
export type OwnInspiration={id:string;niche_key:string;niche_name:string;ad_id:string;brand_name:string;title:string|null;body:string|null;media_url:string;share_url:string|null;
  performance_score:number|null;score_title:string|null;days_active:number|null;asset_id:string|null;excluded:boolean;created_at:string};
export type OwnSeries={id:string;product_id:string;numer:number;tryb:string;medium:string;cel:string;format_id:string|null;parent_creative_id:string|null;dowody:any;created_at:string};

/** Angle sprzedażowy do wyboru przed generowaniem kreacji. */
export type OwnAngle={id:string;product_id:string;session_id:string|null;numer:number;nazwa:string;bol:string;obietnica:string;hook:string;dla_kogo:string;z_opinii:boolean;excluded:boolean;excluded_reason?:string|null;created_at:string};
export type NowyAngle=Pick<OwnAngle,'nazwa'|'bol'|'obietnica'|'hook'|'dla_kogo'>&{z_opinii?:boolean};
export type OwnStore={
  brief(productId:string,key:string):Promise<import('./ad-brief').AdBrief|null>;
  saveBrief(productId:string,key:string,sessionId:string,brief:import('./ad-brief').AdBrief):Promise<void>;
  /** marketId: tylko pomysły tego rynku (reklamy DE nie widzą polskich jako „użytych tekstów”); bez — wszystkie. */
  concepts(productId:string,marketId?:string):Promise<OwnConcept[]>;
  concept(id:string,productId:string):Promise<OwnConcept|null>;
  /** jobKey: ten sam krok tej samej sesji (wznowienie) oddaje zapisany pomysł zamiast dopisywać nowy. */
  addConcept(productId:string,sessionId:string|null,c:Partial<OwnConcept>&{source:string;market_id?:string|null},jobKey?:string):Promise<OwnConcept>;
  /** The author replaces one refused scene; closed words, SKU and branding remain unchanged. */
  saveSceneRecovery(id:string,productId:string,imagePrompt:string,recovery:Record<string,unknown>):Promise<void>;
  creative(id:string,productId:string):Promise<OwnCreative|null>;
  creatives(productId:string,marketId?:string):Promise<OwnCreative[]>;
  addCreative(productId:string,conceptId:string,wariant?:number|null,job?:{sessionId:string;jobKey:string}):Promise<OwnCreative>;
  updateCreative(id:string,patch:Partial<OwnCreative>):Promise<void>;
  rules(productId:string,activeOnly?:boolean):Promise<OwnRule[]>;
  facts(productId:string):Promise<OwnFacts|null>;
  saveFacts(productId:string,f:Partial<OwnFacts>):Promise<void>;
  sessionFacts(productId:string,sessionId:string):Promise<OwnFacts|null>;
  saveSessionFacts(productId:string,sessionId:string,f:OwnFacts):Promise<void>;
  /** Seria zlecenia — jedna na sesję, więc wznowienie jej nie dubluje. */
  addSeries(productId:string,sessionId:string,s:{tryb:string;medium:string;cel:string;format_id?:string|null;parent_creative_id?:string|null;dowody?:unknown[]}):Promise<OwnSeries>;
  /** Wyniki reklam ocenione względem KPI produktu. */
  evidence(productId:string):Promise<{kpi:Kpi|null;wyniki:ReturnType<typeof ocenWynik>[]}>;
  setting(key:string):Promise<string|null>;
  /** Nisza produktu dla biblioteki inspiracji (dobrana przez AI albo zmieniona przez operatorkę). */
  niche(productId:string):Promise<OwnNiche|null>;
  saveNiche(productId:string,n:OwnNiche):Promise<void>;
  /** Biblioteka niszy — wspólna dla wszystkich produktów tej niszy; bez reklam usuniętych przez operatorkę. */
  inspirations(nicheKey:string):Promise<OwnInspiration[]>;
  /** Dopisuje reklamy do biblioteki niszy (ta sama reklama raz). Zwraca liczbę nowych. */
  saveInspirations(nicheKey:string,nicheName:string,sessionId:string,items:(import('./inspirations').Inspiracja&{asset_id:string})[]):Promise<number>;
  /** Obraz inspiracji jako plik tego produktu (kopia pliku zapisanego przy pobieraniu biblioteki). */
  inspirationAsset(productId:string,sessionId:string,i:OwnInspiration):Promise<string|null>;
  angles(productId:string):Promise<OwnAngle[]>;
  angle(id:string,productId:string):Promise<OwnAngle|null>;
  /** Angle usunięte przez operatorkę z powodem, najnowsze pierwsze — kolejne propozycje mają ich unikać. */
  rejectedAngles?(productId:string):Promise<OwnAngle[]>;
  /** Zapis propozycji angle'i zlecenia — wznowienie tej samej sesji oddaje zapisane zamiast dopisywać. */
  addAngles(productId:string,sessionId:string,list:NowyAngle[]):Promise<OwnAngle[]>;
  /** Screeny operatorki do researchu (bez usuniętych), najstarsze pierwsze. */
  researchScreens(productId:string):Promise<EkranResearchu[]>;
  saveScreenScan(productId:string,assetId:string,scan:OdczytEkranu):Promise<void>;
};
/**
 * Screeny do researchu: własny research operatorki, opinie klientów albo fakty; AI je odczytuje i bierze
 * pod uwagę przy angle'ach i grafikach. Plik to zasób produktu, odczyt AI — w jego metadanych.
 */
export type OdczytEkranu={rodzaj:string;streszczenie:string;cytaty:{tekst:string;tlumaczenie:string}[];bole:string[];pragnienia:string[];fakty:string[];jezyk_klientow:string[]};
export type EkranResearchu={id:string;created_at:string;note:string;scan:OdczytEkranu|null};

const lockProduct=async(db:any,productId:string)=>{const r=await db.query('SELECT id FROM ai_product_search_results WHERE id=$1 FOR UPDATE',[productId]);if(!r.rowCount)throw new Error('Nie znaleziono produktu.');};
async function inTx<T>(fn:(db:any)=>Promise<T>){const db=await baza().connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
const CREATIVE_FIELDS=['concept_id','status','asset_id','versions','review','uwagi','error','for_ads','rules_result','meta_text'] as const;
const kpiRow=(r:any):Kpi|null=>r?{max_cpa:r.max_cpa==null?null:Number(r.max_cpa),min_roas:r.min_roas==null?null:Number(r.min_roas),min_zakupy:r.min_zakupy,min_dni:r.min_dni,waluta:r.waluta,zapas:r.zapas}:null;

const SCREEN_SQL=`SELECT id,created_at,metadata FROM app_assets WHERE product_id=$1 AND metadata->>'purpose'='research_screen' AND COALESCE(metadata->>'removed','false')<>'true' ORDER BY created_at,id`;
const screenRow=(r:any):EkranResearchu=>({id:r.id,created_at:r.created_at,note:String(r.metadata?.note??''),scan:r.metadata?.scan??null});
export const ownStore:OwnStore={
  researchScreens:async productId=>(await baza().query(SCREEN_SQL,[productId])).rows.map(screenRow),
  saveScreenScan:async(productId,assetId,scan)=>{await baza().query("UPDATE app_assets SET metadata=metadata||jsonb_build_object('scan',$3::jsonb,'scanned_at',now()) WHERE id=$1 AND product_id=$2 AND metadata->>'purpose'='research_screen'",[assetId,productId,JSON.stringify(scan)]);},
  brief:async(productId,key)=>(await baza().query('SELECT brief FROM own_ad_briefs WHERE product_id=$1 AND source_key=$2',[productId,key])).rows[0]?.brief??null,
  saveBrief:async(productId,key,sessionId,brief)=>{await baza().query('INSERT INTO own_ad_briefs(product_id,source_key,session_id,brief) VALUES($1,$2,$3,$4) ON CONFLICT(product_id,source_key) DO NOTHING',[productId,key,sessionId,JSON.stringify(brief)]);},
  angles:async productId=>(await baza().query(currentAnglesSql+' ORDER BY a.numer DESC',[productId])).rows,
  angle:async(id,productId)=>(await baza().query('SELECT * FROM own_angles WHERE id=$1 AND product_id=$2',[id,productId])).rows[0]??null,
  rejectedAngles:async productId=>(await baza().query(`SELECT a.* FROM own_angles a JOIN app_sessions s ON s.id=a.session_id WHERE a.product_id=$1 AND a.excluded AND s.input->'options'->>'own_angle_policy'='${OWN_ARGUMENT_POLICY}' AND COALESCE(a.excluded_reason,'') NOT LIKE 'method-retired:%' ORDER BY a.excluded_at DESC NULLS LAST,a.numer DESC LIMIT 40`,[productId])).rows,
  addAngles:async(productId,sessionId,list)=>inTx(async db=>{
    await lockProduct(db,productId);
    const prior=(await db.query('SELECT * FROM own_angles WHERE product_id=$1 AND session_id=$2 ORDER BY numer',[productId,sessionId])).rows;if(prior.length)return prior;
    const current=(await db.query("SELECT input->'options'->>'own_angle_policy' AS policy FROM app_sessions WHERE id=$1",[sessionId])).rows[0]?.policy===OWN_ARGUMENT_POLICY;
    const out:OwnAngle[]=[];
    for(const a of list)out.push((await db.query(`INSERT INTO own_angles(product_id,session_id,numer,nazwa,bol,obietnica,hook,dla_kogo,z_opinii,excluded,excluded_reason,excluded_at)
      SELECT $1,$2,COALESCE(MAX(numer),0)+1,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $9 THEN now() ELSE NULL END FROM own_angles WHERE product_id=$1 RETURNING *`,[productId,sessionId,a.nazwa,a.bol,a.obietnica,a.hook,a.dla_kogo,!!a.z_opinii,!current,current?null:RETIRED_ANGLE_REASON])).rows[0]);
    return out;}),
  concepts:async(productId,marketId)=>(await baza().query(`SELECT * FROM own_concepts WHERE product_id=$1${marketId?` AND ${marketSql()}=$2`:''} ORDER BY numer DESC`,marketId?[productId,marketId]:[productId])).rows,
  concept:async(id,productId)=>(await baza().query('SELECT * FROM own_concepts WHERE id=$1 AND product_id=$2',[id,productId])).rows[0]??null,
  saveSceneRecovery:async(id,productId,imagePrompt,recovery)=>{
    const r=await baza().query(`UPDATE own_concepts SET image_prompt=$3,
      editorial=COALESCE(editorial,'{}'::jsonb)||jsonb_build_object('opus',COALESCE(editorial->'opus','{}'::jsonb)||
        jsonb_build_object('context',$4::jsonb->'context','caption_position',$4::jsonb->'caption_position','scene_recovery',$4::jsonb))
      WHERE id=$1 AND product_id=$2`,[id,productId,imagePrompt,JSON.stringify(recovery)]);
    if(!r.rowCount)throw new Error('Nie znaleziono pomysłu przy zapisie nowej sceny autora.');
  },
  addConcept:(productId,sessionId,c,jobKey)=>inTx(async db=>{
    await lockProduct(db,productId);
    if(sessionId&&jobKey){const prior=(await db.query('SELECT * FROM own_concepts WHERE session_id=$1 AND job_key=$2',[sessionId,jobKey])).rows[0];if(prior)return prior;}
    // Rynek pomysłu = rynek sesji, która go napisała (wgranie bez sesji: rynek podany przez panel).
    const {rows}=await db.query(`INSERT INTO own_concepts(product_id,session_id,numer,source,typ,format_id,angle,slogan,copy_pl,image_prompt,produkcja,pattern_asset_id,pattern_ad_id,parent_creative_id,aspect,warning,job_key,seria_id,medium,format_uzasadnienie,inspiration_ref,visual_style,naglowek_test,brief_key,editorial,visible_text,market_id)
      SELECT $1,$2,COALESCE(MAX(numer),0)+1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,COALESCE($26::text,(SELECT market_id FROM app_sessions WHERE id=$2)) FROM own_concepts WHERE product_id=$1 RETURNING *`,
      [productId,sessionId,c.source,c.typ??null,c.format_id??null,c.angle??'',c.slogan??'',c.copy_pl??{},c.image_prompt??'',c.produkcja??null,c.pattern_asset_id??null,c.pattern_ad_id??null,c.parent_creative_id??null,c.aspect??'4:5',c.warning??null,jobKey??null,
       c.seria_id??null,c.medium??'obraz',c.format_uzasadnienie?JSON.stringify(c.format_uzasadnienie):null,c.inspiration_ref??null,c.visual_style??null,c.naglowek_test?JSON.stringify(c.naglowek_test):null,c.brief_key??null,c.editorial?JSON.stringify(c.editorial):null,c.visible_text?JSON.stringify(c.visible_text):null,c.market_id??null]);
    return rows[0];
  }),
  creative:async(id,productId)=>(await baza().query('SELECT * FROM own_creatives WHERE id=$1 AND product_id=$2',[id,productId])).rows[0]??null,
  creatives:async(productId,marketId)=>(await baza().query(`SELECT * FROM own_creatives WHERE product_id=$1${marketId?` AND ${marketSql()}=$2`:''} ORDER BY numer DESC`,marketId?[productId,marketId]:[productId])).rows,
  addCreative:(productId,conceptId,wariant=null,job)=>inTx(async db=>{
    await lockProduct(db,productId);
    if(job){const prior=(await db.query('SELECT * FROM own_creatives WHERE session_id=$1 AND job_key=$2',[job.sessionId,job.jobKey])).rows[0];if(prior)return prior;}
    // Kreacja należy do rynku swojego pomysłu (teksty w rastrze są w jego języku).
    const {rows}=await db.query(`INSERT INTO own_creatives(product_id,concept_id,numer,wariant,status,session_id,job_key,market_id) SELECT $1,$2,COALESCE(MAX(numer),0)+1,$3,'queued',$4,$5,(SELECT market_id FROM own_concepts WHERE id=$2) FROM own_creatives WHERE product_id=$1 RETURNING *`,[productId,conceptId,wariant,job?.sessionId??null,job?.jobKey??null]);
    return rows[0];
  }),
  updateCreative:async(id,patch)=>inTx(async db=>{
    const keys=CREATIVE_FIELDS.filter(k=>k in patch);if(!keys.length)return;
    const old=patch.concept_id?(await db.query('SELECT concept_id FROM own_creatives WHERE id=$1 FOR UPDATE',[id])).rows[0]?.concept_id:null;
    await db.query(`UPDATE own_creatives SET ${keys.map((k,i)=>`${k}=$${i+2}`).join(',')},updated_at=now() WHERE id=$1`,[id,...keys.map(k=>{const v=(patch as any)[k];return ['versions','review','rules_result','meta_text'].includes(k)&&v!=null?JSON.stringify(v):v;})]);
    if(old&&old!==patch.concept_id)await db.query('UPDATE own_concepts SET excluded=true WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM own_creatives WHERE concept_id=$1)',[old]);
  }),
  rules:async(productId,activeOnly=false)=>(await baza().query(`SELECT id,numer,tresc,kiedy,aktywna FROM own_rules WHERE product_id=$1${activeOnly?' AND aktywna':''} ORDER BY numer`,[productId])).rows,
  facts:async productId=>(await baza().query('SELECT photo_asset_id,wyglad,uzycie,uzycie_manual,photo_manual,source_key,source_basis FROM own_product_facts WHERE product_id=$1',[productId])).rows[0]??null,
  saveFacts:async(productId,f)=>{await baza().query(`INSERT INTO own_product_facts(product_id,photo_asset_id,wyglad,uzycie,uzycie_manual,photo_manual,source_key,source_basis) VALUES($1,$2,$3,$4,COALESCE($5,false),COALESCE($6,false),$7,$8)
    ON CONFLICT(product_id) DO UPDATE SET photo_asset_id=COALESCE($2,own_product_facts.photo_asset_id),wyglad=COALESCE($3,own_product_facts.wyglad),uzycie=COALESCE($4,own_product_facts.uzycie),uzycie_manual=COALESCE($5,own_product_facts.uzycie_manual),photo_manual=COALESCE($6,own_product_facts.photo_manual),
    source_key=CASE WHEN $7 IS NOT NULL THEN $7 WHEN ($2 IS NOT NULL AND $2 IS DISTINCT FROM own_product_facts.photo_asset_id) OR ($3 IS NOT NULL AND $3 IS DISTINCT FROM own_product_facts.wyglad) THEN NULL ELSE own_product_facts.source_key END,
    source_basis=CASE WHEN $8 IS NOT NULL THEN $8 WHEN ($2 IS NOT NULL AND $2 IS DISTINCT FROM own_product_facts.photo_asset_id) OR ($3 IS NOT NULL AND $3 IS DISTINCT FROM own_product_facts.wyglad) THEN NULL ELSE own_product_facts.source_basis END,updated_at=now()`,
    [productId,f.photo_asset_id??null,f.wyglad??null,f.uzycie??null,f.uzycie_manual??null,f.photo_manual??null,f.source_key??null,f.source_basis?JSON.stringify(f.source_basis):null]);},
  sessionFacts:async(productId,sessionId)=>(await baza().query('SELECT facts FROM own_session_facts WHERE product_id=$1 AND session_id=$2',[productId,sessionId])).rows[0]?.facts??null,
  saveSessionFacts:async(productId,sessionId,f)=>{await baza().query('INSERT INTO own_session_facts(product_id,session_id,facts) VALUES($1,$2,$3) ON CONFLICT(session_id) DO NOTHING',[productId,sessionId,JSON.stringify(f)]);},
  addSeries:(productId,sessionId,s)=>inTx(async db=>{
    await lockProduct(db,productId);
    const prior=(await db.query('SELECT * FROM own_series WHERE session_id=$1',[sessionId])).rows[0];if(prior)return prior;
    return (await db.query(`INSERT INTO own_series(product_id,session_id,numer,tryb,medium,cel,format_id,parent_creative_id,dowody,market_id) SELECT $1,$2,COALESCE(MAX(numer),0)+1,$3,$4,$5,$6,$7,$8,(SELECT market_id FROM app_sessions WHERE id=$2) FROM own_series WHERE product_id=$1 RETURNING *`,
      [productId,sessionId,s.tryb,s.medium,s.cel,s.format_id??null,s.parent_creative_id??null,JSON.stringify(s.dowody??[])])).rows[0];
  }),
  evidence:async productId=>{
    const [k,rows]=await Promise.all([baza().query('SELECT * FROM own_kpi WHERE product_id=$1',[productId]),
      baza().query(`SELECT r.id,r.creative_id,c.numer,r.nazwa,to_char(r.okno_od,'YYYY-MM-DD') AS okno_od,to_char(r.okno_do,'YYYY-MM-DD') AS okno_do,r.waluta,r.wydatek,r.zakupy,r.przychod,r.dni
        FROM own_results r LEFT JOIN own_creatives c ON c.id=r.creative_id WHERE r.product_id=$1 ORDER BY r.okno_do DESC,r.updated_at DESC`,[productId])]);
    const kpi=kpiRow(k.rows[0]);
    return {kpi,wyniki:(rows.rows as Wynik[]).map(w=>ocenWynik(w,kpi))};
  },
  setting:async key=>(await baza().query('SELECT value FROM own_settings WHERE key=$1',[key])).rows[0]?.value??null,
  niche:async productId=>{const r=(await baza().query('SELECT niche_key,niche_name,niche_queries FROM own_product_facts WHERE product_id=$1 AND niche_key IS NOT NULL',[productId])).rows[0];
    return r?{key:r.niche_key,name:r.niche_name??'',queries:Array.isArray(r.niche_queries)?r.niche_queries.map(String):[]}:null;},
  saveNiche:async(productId,n)=>{await baza().query(`INSERT INTO own_product_facts(product_id,niche_key,niche_name,niche_queries) VALUES($1,$2,$3,$4)
    ON CONFLICT(product_id) DO UPDATE SET niche_key=$2,niche_name=$3,niche_queries=$4,updated_at=now()`,[productId,n.key,n.name,JSON.stringify(n.queries)]);},
  inspirations:async nicheKey=>(await baza().query('SELECT * FROM own_inspirations WHERE niche_key=$1 AND NOT excluded ORDER BY performance_score DESC NULLS LAST,created_at',[nicheKey])).rows.map(inspirationRow),
  saveInspirations:async(nicheKey,nicheName,sessionId,items)=>{let added=0;
    for(const i of items){const r=await baza().query(`INSERT INTO own_inspirations(niche_key,niche_name,ad_id,brand_name,title,body,media_url,share_url,performance_score,score_title,days_active,asset_id,session_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(niche_key,ad_id) DO NOTHING`,[nicheKey,nicheName,i.ad_id,i.brand_name,i.title,i.body,i.media_url,i.share_url,i.performance_score,i.score_title,i.days_active,i.asset_id,sessionId]);added+=r.rowCount??0;}
    return added;},
  inspirationAsset:async(productId,sessionId,i)=>{
    if(!i.asset_id)return null;
    const own=(await baza().query("SELECT id FROM app_assets WHERE product_id=$1 AND (id=$2 OR metadata->>'inspiration_id'=$3) LIMIT 1",[productId,i.asset_id,i.id])).rows[0];if(own)return own.id;
    const src=await getAsset(i.asset_id).catch(()=>null);if(!src)return null;
    const copy=await saveAsset(productId,sessionId,{bytes:await readFile(src.absolutePath),name:`inspiracja-${i.ad_id}`,mimeType:src.mime_type,kind:'source',sourceUrl:i.media_url,
      metadata:{rights:'internal_analysis_only',inspiration_id:i.id,gethookd_ad_id:i.ad_id,brand:i.brand_name,visual_analysis:'not_viewed'}});
    return copy.id;
  },
};
const inspirationRow=(r:any):OwnInspiration=>({...r,performance_score:r.performance_score==null?null:Number(r.performance_score)});

/** Zdjęcia wybranego SKU AliExpress (definitywne pierwsze) — produkt, który dostanie klient. */
async function skuPhotoIds(productId:string){
  const selected=(await baza().query("SELECT result FROM app_sessions WHERE product_id=$1 AND stage='supplier' AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1",[productId])).rows[0]?.result?.selected_product;
  if(selected?.ready!==true)return [];
  const ids=[selected.selected_image_asset_id,...(Array.isArray(selected.assets)?selected.assets:[]).filter((a:any)=>a?.metadata?.other_variant_only!==true).map((a:any)=>a?.id??a?.asset_id)];
  return [...new Set(ids.filter((x:any)=>typeof x==='string'))] as string[];
}
/**
 * Zdjęcia, które mogą zostać „zdjęciem produktu na kreacjach”: wybranego SKU, wgrane przez operatorkę
 * i wycięte na białe tło (obraz „product” z sesji etapu own) z jednego z nich. Zdjęcia sklepu konkurencji
 * nie są produktem, który dostanie klient.
 */
async function photoCandidates(productId:string,sku:string[]){
  const rows=(await baza().query(`SELECT * FROM app_assets WHERE product_id=$1 AND mime_type ~ '^image/(png|jpeg|webp)$'
    AND (id=ANY($2::uuid[]) OR metadata->>'manual_upload'='true' OR metadata->>'own_photo'='true'
      OR (metadata->>'purpose'='product' AND session_id IN (SELECT id FROM app_sessions WHERE product_id=$1 AND stage='own'))) ORDER BY created_at`,[productId,sku])).rows;
  // Cudze zdjęcie (screen rolki, kadr z Instagrama) służy do szukania dostawcy, nie jako nasz produkt na kreacjach.
  const ok=new Set(rows.filter((a:any)=>sku.includes(a.id)||a.metadata?.own_photo||a.metadata?.manual_upload&&!a.metadata?.third_party).map((a:any)=>a.id));
  // Wycięcie liczy się, gdy powstało z dozwolonego zdjęcia; created_at gwarantuje, że źródło jest już ocenione.
  for(const a of rows)if(!ok.has(a.id)&&(a.metadata?.reference_asset_ids??[]).some((r:string)=>ok.has(r)))ok.add(a.id);
  const rank=(id:string)=>{const i=sku.indexOf(id);return i<0?sku.length:i;};
  return rows.filter((a:any)=>ok.has(a.id)).sort((a:any,b:any)=>rank(a.id)-rank(b.id)).map(publicAsset);
}

/** Widok dla panelu: wszystko, co operatorka widzi w trybie „Stwórz własne kreacje”. */
/**
 * Angle, z którego powstał pomysł (żeby było widać, ile polubionych kreacji ma jeden angle): „Kierunek reklamy”
 * wybrany w zleceniu, a bez niego grupa z „Pogrupuj angle'e”; „Podobne” (poza „Ta grafika, inny angle”) dziedziczą angle kreacji wyjściowej.
 */
async function kierunkiPomyslow(concepts:OwnConcept[],creatives:OwnCreative[]){
  const out=new Map<string,{id:string;nazwa:string}>();
  const sids=[...new Set(concepts.map(c=>(c as any).session_id).filter(Boolean).map(String))];
  const sesje=new Map<string,any>(sids.length?(await baza().query(`SELECT s.id,s.input->'options'->'own' AS own,a.id AS angle_id,a.nazwa FROM app_sessions s
    LEFT JOIN own_angles a ON a.id::text=s.input->'options'->'own'->>'angle_id' AND a.product_id=s.product_id WHERE s.id=ANY($1::uuid[])`,[sids])).rows.map((r:any)=>[String(r.id),r]):[]);
  const pomyslKreacji=new Map(creatives.map(c=>[c.id,c.concept_id]));
  for(let krok=0;krok<4;krok++)for(const c of concepts){
    if(out.has(c.id))continue;const r:any=sesje.get(String((c as any).session_id));
    if(r?.angle_id){out.set(c.id,{id:String(r.angle_id),nazwa:String(r.nazwa)});continue;}
    // Bez wybranego angle'a: grupa nadana przez „Pogrupuj angle'e” (own/angle-groups.ts); angle produktu łączy się z wybranym w zleceniu.
    const g=c.editorial?.angle_grupa;
    if(g?.nazwa){out.set(c.id,{id:g.angle_id?String(g.angle_id):`grupa:${String(g.nazwa).toLocaleLowerCase('pl-PL')}`,nazwa:String(g.nazwa)});continue;}
    const own=r?.own??{};const rodzic=own.job==='variations'&&own.mode!=='inny_angle'&&own.creative_id?pomyslKreacji.get(own.creative_id):null;
    const k=rodzic?out.get(rodzic):null;if(k)out.set(c.id,k);
  }
  return out;
}
export async function ownView(productId:string,marketId?:string){
  const angles=await ownStore.angles(productId);
  // Galeria rynku widoku: reklamy DE i PL tego samego produktu nie mieszają się. Angle, zasady, zdjęcie
  // produktu i research są wspólne — to tematy i fakty, nie teksty klienta.
  const [concepts,stored,rules,facts,active,series,evidence,photos]=await Promise.all([ownStore.concepts(productId,marketId),ownStore.creatives(productId,marketId),ownStore.rules(productId),ownStore.facts(productId),
    // Zlecenie oglądanego rynku (kilka krajów pracuje równolegle); bez rynku — dowolne.
    baza().query(`SELECT ${marketSql()} AS market_id FROM app_sessions WHERE product_id=$1 AND stage='own' AND status IN ('queued','running') AND ($2::text IS NULL OR ${marketSql()}=$2) LIMIT 1`,[productId,marketId??null]),
    baza().query(`SELECT * FROM own_series WHERE product_id=$1${marketId?` AND ${marketSql()}=$2`:''} ORDER BY numer DESC`,marketId?[productId,marketId]:[productId]),ownStore.evidence(productId),skuPhotoIds(productId).then(sku=>photoCandidates(productId,sku))]);
  // Zdjęcie spoza dozwolonych (np. ze sklepu konkurencji albo poprzedniego SKU) nie jest już produktem na kreacjach.
  if(facts?.photo_asset_id&&!photos.some((p:any)=>p.id===facts.photo_asset_id))facts.photo_asset_id=null;
  // Render przerwany razem ze zleceniem (błąd, restart, „Zatrzymaj”) nie wisi jako „renderuje się”.
  const films=new Set(concepts.filter(c=>c.editorial?.film).map(c=>c.id));
  const creatives=active.rows.length?stored:stored.map(c=>['queued','rendering'].includes(c.status)?{...c,status:c.asset_id?'done':'error',error:c.error??(films.has(c.concept_id)?'Produkcja filmu przerwana. „Wznów” dokończy ją z zapisanych zleceń.':'Render przerwany. Kliknij „Narysuj ponownie”.')}:c);
  const ids=[...new Set([...creatives.flatMap(c=>[c.asset_id,...(c.versions??[]).map((v:any)=>v.asset_id)]),...concepts.map(c=>c.pattern_asset_id),facts?.photo_asset_id].filter(Boolean))];
  const assets=ids.length?(await baza().query('SELECT * FROM app_assets WHERE product_id=$1 AND id=ANY($2::uuid[])',[productId,ids])).rows.map(publicAsset):[];
  const niche=await ownStore.niche(productId);const library=niche?await ownStore.inspirations(niche.key):[];
  // Skąd wygląd kreacji — operatorka widzi, że kolejne kreacje biorą inne wzory albo style.
  const brands=new Map((await inspirationsByRef(concepts.map(c=>c.inspiration_ref))).map(i=>[`lib:${i.id}`,i.brand_name]));
  const wyglad=(c:OwnConcept)=>c.inspiration_ref?.startsWith('lib:')?`Układ z reklamy ${brands.get(c.inspiration_ref)??'z biblioteki'} (biblioteka niszy)`:c.inspiration_ref?.startsWith('ad:')?'Układ z reklamy konkurencji (zakładka Reklamy)':c.inspiration_ref?.startsWith('link:')?'Kopia reklamy z linku':c.inspiration_ref?.startsWith('produkt:')?'Wygląd z kreacji innego produktu':nazwaStylu(c.visual_style)?`Styl: ${nazwaStylu(c.visual_style)}`:null;
  const kierunki=await kierunkiPomyslow(concepts,stored);
  const polubioneKopie=Number((await baza().query('SELECT count(*)::int AS n FROM copy_favorites WHERE product_id=$1',[productId])).rows[0]?.n??0);
  return {concepts:concepts.map(c=>({...c,wyglad:wyglad(c),generation_method:c.editorial?.generation_method??null,kierunek:kierunki.get(c.id)??null})),creatives,copy_favorites:polubioneKopie,rules,facts,assets,angles,series:series.rows,kpi:evidence.kpi,kpi_defaults:DOMYSLNE_KPI,wyniki:evidence.wyniki,photos,
    inspiration:{niche,items:library.map(({body:_b,niche_key:_k,...i})=>i)},kolejka:active.rows.length?await ownQueue(productId,marketId):null,
    market_id:marketId??null,active_market_id:active.rows[0]?.market_id??null};
}
async function inspirationsByRef(refs:(string|null)[]){
  const ids=[...new Set(refs.filter((r):r is string=>!!r?.startsWith('lib:')).map(r=>r.slice(4)).filter(id=>/^[0-9a-f-]{36}$/i.test(id)))];
  return ids.length?(await baza().query('SELECT id,brand_name FROM own_inspirations WHERE id=ANY($1::uuid[])',[ids])).rows:[];
}
/** „Usuń z biblioteki” / „Przywróć” — biblioteka jest wspólna dla niszy, więc dotyczy wszystkich produktów tej niszy. */
/** Usunięcie angle'a przez operatorkę z powodem. Kreacje z niego zostają; powód trafia do kolejnych propozycji. */
export async function excludeAngle(productId:string,id:string,reason:string){
  const r=await baza().query('UPDATE own_angles SET excluded=true,excluded_reason=$3,excluded_at=now() WHERE id=$1 AND product_id=$2 AND NOT excluded',[id,productId,reason]);
  if(!r.rowCount)throw new Error("Nie ma takiego angle'a albo już go usunięto.");
}
export async function setInspirationExcluded(id:string,value:boolean){const r=await baza().query('UPDATE own_inspirations SET excluded=$2 WHERE id=$1',[id,value]);if(!r.rowCount)throw new Error('Nie znaleziono inspiracji.');}
/** Nisze GetHookd z ostatniego pobrania (bez nowego wywołania): do zmiany niszy produktu. */
export async function knownNiches(){
  const r=(await baza().query("SELECT result FROM app_calls WHERE tool='gethookd_niches' AND status='complete' ORDER BY created_at DESC LIMIT 1")).rows[0];
  return r?splaszczNisze(r.result?.data??r.result):[];
}

// ── Operacje bez kosztu (przyciski panelu) ──────────────────────────────────────────
export async function addRule(productId:string,tresc:string,kiedy:string){
  return inTx(async db=>{await lockProduct(db,productId);
    return (await db.query('INSERT INTO own_rules(product_id,numer,tresc,kiedy) SELECT $1,COALESCE(MAX(numer),0)+1,$2,$3 FROM own_rules WHERE product_id=$1 RETURNING *',[productId,tresc.trim(),kiedy.trim()])).rows[0];});
}
export async function updateRule(productId:string,id:string,patch:{tresc?:string;kiedy?:string;aktywna?:boolean}){
  const r=await baza().query('UPDATE own_rules SET tresc=COALESCE($3,tresc),kiedy=COALESCE($4,kiedy),aktywna=COALESCE($5,aktywna) WHERE id=$1 AND product_id=$2 RETURNING *',[id,productId,patch.tresc?.trim()??null,patch.kiedy?.trim()??null,patch.aktywna??null]);
  if(!r.rowCount)throw new Error('Nie znaleziono zasady.');return r.rows[0];
}
export async function deleteRule(productId:string,id:string){await baza().query('DELETE FROM own_rules WHERE id=$1 AND product_id=$2',[id,productId]);}
/** Ulubiona kreacja — kampania pokazuje ją pierwszą i zaznacza na start. */
/** „Odsłuchałem — przyjmij”: the operator listened to an own film waiting for it; the review keeps its notes.
 *  despiteIssues — „Obejrzałem (i odsłuchałem) — przyjmij mimo uwag”: ostatnie słowo ma człowiek, uwagi zostają przy filmie albo zdjęciu. */
export async function acceptListenedFilm(productId:string,id:string,despiteIssues=false){
  const r=await baza().query(`UPDATE own_creatives SET review=review||jsonb_build_object('ready',true,'awaiting_listen',false,'listened_at',now())
      ||CASE WHEN $3 THEN jsonb_build_object('quality_blocked',false,'accepted_despite_issues',true) ELSE '{}'::jsonb END,updated_at=now()
    WHERE id=$1 AND product_id=$2 AND status='done' AND asset_id IS NOT NULL AND CASE WHEN $3
      THEN COALESCE(review->>'ready','false')<>'true' AND (review->'issues'->0 IS NOT NULL OR review->>'quality_blocked'='true')
      ELSE review->>'awaiting_listen'='true' AND COALESCE(review->>'quality_blocked','false')<>'true' END`,[id,productId,despiteIssues]);
  if(!r.rowCount)throw new Error(despiteIssues?'Ta kreacja nie ma uwag do pominięcia albo jest już przyjęta.':'Ten film nie czeka na odsłuch albo wymaga poprawy wskazanych wad.');
}
export async function setFavorite(productId:string,id:string,value:boolean){const r=await baza().query('UPDATE own_creatives SET ulubiona=$3 WHERE id=$1 AND product_id=$2',[id,productId,value]);if(!r.rowCount)throw new Error('Nie znaleziono kreacji.');}
/** „Odsłuchałem — przyjmij” dla kopii konkurencji: film kopii czeka w galerii etapu kopii, po odsłuchu trafia do kampanii.
 *  despiteIssues — „przyjmij mimo uwag”: kopia z uwagami samooceny trafia do kampanii, uwagi zostają zapisane. */
export async function acceptListenedCopy(productId:string,assetId:string,despiteIssues=false){
  const db=await baza().connect();
  try{
    await db.query('BEGIN');
    const s=(await db.query(`SELECT id,result FROM app_sessions WHERE product_id=$1 AND stage='creatives' AND result->'creatives' @> $2::jsonb ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,[productId,JSON.stringify([{asset_id:assetId}])])).rows[0];
    const list:any[]=Array.isArray(s?.result?.creatives)?s.result.creatives:[];const i=list.findIndex(c=>c?.asset_id===assetId);const c=list[i];
    const issues=Array.isArray(c?.review?.issues)?c.review.issues.length:0;
    if(despiteIssues?!c?.review||c.review.publication_ready===true||!issues:!c||c.review?.awaiting_listen!==true||issues)
      throw new Error(despiteIssues?'Ta kopia nie ma uwag do pominięcia albo jest już przyjęta.':'Ta kopia nie czeka na odsłuch albo wymaga poprawy wskazanych wad.');
    list[i]={...c,review:{...c.review,publication_ready:true,awaiting_listen:false,listened_at:new Date().toISOString(),...(despiteIssues?{accepted_despite_issues:true}:{})}};
    await db.query("UPDATE app_sessions SET result=jsonb_set(result,'{creatives}',$2::jsonb),updated_at=now() WHERE id=$1",[s.id,JSON.stringify(list)]);
    await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
/** Ulubione kopie konkurencji produktu — po pliku kopii. */
export async function copyFavorites(productId:string):Promise<string[]>{return (await baza().query('SELECT asset_id FROM copy_favorites WHERE product_id=$1 ORDER BY created_at',[productId])).rows.map((r:any)=>String(r.asset_id));}
export async function setCopyFavorite(productId:string,assetId:string,value:boolean){
  if(!value){await baza().query('DELETE FROM copy_favorites WHERE product_id=$1 AND asset_id=$2',[productId,assetId]);return;}
  const a=(await baza().query("SELECT 1 FROM app_assets WHERE id=$1 AND product_id=$2 AND kind='generated'",[assetId,productId])).rows[0];
  if(!a)throw new Error('To nie jest nasza kreacja tego produktu.');
  await baza().query('INSERT INTO copy_favorites(product_id,asset_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[productId,assetId]);
}
export async function setForAds(productId:string,id:string,value:boolean){const r=await baza().query('UPDATE own_creatives SET for_ads=$3,updated_at=now() WHERE id=$1 AND product_id=$2',[id,productId,value]);if(!r.rowCount)throw new Error('Nie znaleziono kreacji.');}
/** „Odłóż na bok” / „Przywróć” (pomysł znika z listy, ale można go odzyskać). */
export async function setAsideConcept(productId:string,id:string,value:boolean){const r=await baza().query('UPDATE own_concepts SET excluded=$3 WHERE id=$1 AND product_id=$2',[id,productId,value]);if(!r.rowCount)throw new Error('Nie znaleziono pomysłu.');}
/** „Usuń pomysł”: tylko taki, z którego nie powstała jeszcze żadna kreacja. */
export async function deleteConcept(productId:string,id:string){
  const r=await baza().query('DELETE FROM own_concepts c WHERE id=$1 AND product_id=$2 AND NOT EXISTS(SELECT 1 FROM own_creatives k WHERE k.concept_id=c.id)',[id,productId]);
  if(!r.rowCount)throw new Error('Tego pomysłu nie da się usunąć: powstała z niego kreacja. Możesz go odłożyć na bok.');
}
/** „Przerwij”: kreacja czekająca w zleceniu nie zostanie narysowana; trwającego obrazu nie da się cofnąć. */
export async function cancelCreative(productId:string,id:string){
  const r=await baza().query("UPDATE own_creatives SET cancel_requested=true,updated_at=now() WHERE id=$1 AND product_id=$2 AND status IN ('queued','rendering')",[id,productId]);
  if(!r.rowCount)throw new Error('Ta kreacja już się nie renderuje.');
}
/** „Cofnij”: wraca do wersji sprzed ostatniej zmiany. Wersja zdjęta z listy nie znika z plików. */
export async function undoCreative(productId:string,id:string){
  return inTx(async db=>{
    const c=(await db.query("SELECT * FROM own_creatives WHERE id=$1 AND product_id=$2 AND status IN ('done','error') FOR UPDATE",[id,productId])).rows[0];
    const versions=Array.isArray(c?.versions)?c.versions:[];if(versions.length<2)throw new Error('Nie ma wcześniejszej wersji.');
    const kept=versions.slice(0,-1);const prev=kept[kept.length-1];
    await db.query("UPDATE own_creatives SET versions=$3,asset_id=$4,review=$5,uwagi=$6,concept_id=COALESCE($7::uuid,concept_id),status=CASE WHEN $5::jsonb->>'ready'='false' THEN 'error' ELSE 'done' END,error=NULL,rules_result=NULL,meta_text=NULL,updated_at=now() WHERE id=$1 AND product_id=$2",[id,productId,JSON.stringify(kept),prev.asset_id,prev.review?JSON.stringify(prev.review):null,prev.uwagi??null,prev.concept_id??null]);
  });
}
export async function setUsage(productId:string,uzycie:string){await ownStore.saveFacts(productId,{uzycie:uzycie.trim(),uzycie_manual:true});}
/** Wybór zdjęcia produktu na kreacje. Opis wyglądu powstanie od nowa z tego zdjęcia przy następnym renderze. */
export async function setPhoto(productId:string,assetId:string){
  if(!(await photoCandidates(productId,await skuPhotoIds(productId))).some(p=>p.id===assetId))throw new Error('Wybierz jedno ze zdjęć produktu.');
  await baza().query(`INSERT INTO own_product_facts(product_id,photo_asset_id,photo_manual) VALUES($1,$2,true)
    ON CONFLICT(product_id) DO UPDATE SET photo_asset_id=$2,photo_manual=true,wyglad=NULL,source_key=NULL,source_basis=NULL,updated_at=now()`,[productId,assetId]);
}
export async function saveKpi(productId:string,raw:unknown){
  const k=sprawdzKpi(raw);
  await baza().query(`INSERT INTO own_kpi(product_id,max_cpa,min_roas,min_zakupy,min_dni,waluta,zapas) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(product_id) DO UPDATE SET max_cpa=$2,min_roas=$3,min_zakupy=$4,min_dni=$5,waluta=$6,zapas=$7,updated_at=now()`,[productId,k.max_cpa,k.min_roas,k.min_zakupy,k.min_dni,k.waluta,k.zapas]);
}
export type ResultInput={creative_id:string;nazwa:string;okno_od:string;okno_do:string;waluta:string;wydatek:number|null;zakupy:number|null;przychod:number|null;dni:number|null};
async function ownCreative(productId:string,id:string){if(!(await ownStore.creative(id,productId)))throw new Error('Wskaż kreację tego produktu.');}
export async function addResult(productId:string,r:ResultInput){
  await ownCreative(productId,r.creative_id);
  return (await baza().query(`INSERT INTO own_results(product_id,creative_id,nazwa,okno_od,okno_do,waluta,wydatek,zakupy,przychod,dni) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [productId,r.creative_id,r.nazwa,r.okno_od,r.okno_do,r.waluta,r.wydatek,r.zakupy,r.przychod,r.dni])).rows[0];
}
export async function updateResult(productId:string,id:string,r:ResultInput){
  await ownCreative(productId,r.creative_id);
  const u=await baza().query(`UPDATE own_results SET creative_id=$3,nazwa=$4,okno_od=$5,okno_do=$6,waluta=$7,wydatek=$8,zakupy=$9,przychod=$10,dni=$11,updated_at=now() WHERE id=$1 AND product_id=$2`,
    [id,productId,r.creative_id,r.nazwa,r.okno_od,r.okno_do,r.waluta,r.wydatek,r.zakupy,r.przychod,r.dni]);
  if(!u.rowCount)throw new Error('Nie znaleziono wyniku.');
}
export async function deleteResult(productId:string,id:string){await baza().query('DELETE FROM own_results WHERE id=$1 AND product_id=$2',[id,productId]);}
export async function saveSetting(key:string,value:string){
  if(!value.trim())await baza().query('DELETE FROM own_settings WHERE key=$1',[key]);
  else await baza().query('INSERT INTO own_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2,updated_at=now()',[key,value]);
}

/** Plik operatorki zapisany bez kosztu w zakończonej sesji etapu „own” (pliki zawsze mają sesję). */
async function uploadSession(productId:string,summary:string){
  return (await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,message,result,finished_at)
    VALUES($1,$2,'own',$3,$4,$5,'completed',$6,$7,now()) RETURNING id`,
    [randomUUID(),productId,stagePrompt('own'),PROMPT_VERSION,{source_mode:'own_upload',previous:{},options:{own:{job:'upload'}}},summary,{summary,warnings:[],sources:[],own_job:'upload'}])).rows[0].id as string;
}
/**
 * „Wgraj wideo lub obraz” (jak w głównym panelu): plik operatorki staje się kreacją z wersją
 * wyjściową. Format kadru i długość filmu odczytuje przeglądarka z pliku.
 */
const UPLOAD_IMAGE=/^image\/(png|jpeg|webp)$/;const UPLOAD_VIDEO=/^video\/(mp4|quicktime|webm)$/;
export async function uploadCreative(productId:string,file:{bytes:Buffer;mimeType:string;name:string},o:{aspect:string;opis:string;czas?:number|null;market_id:string}){
  const video=UPLOAD_VIDEO.test(file.mimeType);
  if(!video&&!UPLOAD_IMAGE.test(file.mimeType))throw new Error('Wgraj obraz PNG, JPEG, WebP albo film MP4, MOV, WebM.');
  if(!file.bytes.length||file.bytes.length>120_000_000)throw new Error('Plik jest pusty albo większy niż 120 MB.');
  if(!['4:5','1:1','9:16','16:9'].includes(o.aspect))throw new Error('Wybierz format 4:5, 1:1, 9:16 albo 16:9.');
  const sessionId=await uploadSession(productId,'Wgrano własną kreację.');
  const czas=typeof o.czas==='number'&&Number.isFinite(o.czas)&&o.czas>0?Math.round(o.czas*10)/10:null;
  const asset=await saveAsset(productId,sessionId,{bytes:file.bytes,name:file.name||'wlasna-kreacja',mimeType:file.mimeType,kind:'generated',metadata:{purpose:'creative',own_upload:true,rights:'operator_owned',...(video?{rodzaj:'wideo',czas_trwania_s:czas}:{}),aspect_ratio:o.aspect}});
  // Wgrana kreacja należy do rynku widoku, w którym ją wgrano (jej język zna operatorka).
  const concept=await ownStore.addConcept(productId,sessionId,{source:'upload',angle:o.opis.trim().slice(0,300),aspect:o.aspect,medium:video?'wideo':'obraz',market_id:o.market_id});
  const creative=await ownStore.addCreative(productId,concept.id);
  await ownStore.updateCreative(creative.id,{status:'done',asset_id:asset.id,versions:[{asset_id:asset.id,reason:'wgrana przez operatorkę',created_at:new Date().toISOString()}]});
  return {id:creative.id,asset_id:asset.id};
}
/** Screen do researchu: zapis pliku z dopiskiem operatorki; AI czyta go zleceniem „screens”. Ten sam obraz drugi raz wraca jako ten sam screen. */
export async function uploadResearchScreen(productId:string,file:{bytes:Buffer;mimeType:string;name:string},note:string){
  if(!UPLOAD_IMAGE.test(file.mimeType))throw new Error('Wgraj screen jako obraz PNG, JPEG albo WebP.');
  if(!file.bytes.length||file.bytes.length>20_000_000)throw new Error('Screen jest pusty albo większy niż 20 MB.');
  const sessionId=await uploadSession(productId,'Wgrano screen do researchu.');
  const asset=await saveAsset(productId,sessionId,{bytes:file.bytes,name:file.name||'screen-researchu',mimeType:file.mimeType,kind:'source',metadata:{purpose:'research_screen',note:note.trim().slice(0,300),rights:'operator_owned'}});
  await baza().query("UPDATE app_assets SET metadata=metadata||jsonb_build_object('purpose','research_screen','removed',false)||CASE WHEN $3<>'' THEN jsonb_build_object('note',$3::text) ELSE '{}'::jsonb END WHERE id=$1 AND product_id=$2",[asset.id,productId,note.trim().slice(0,300)]);
  return {id:asset.id};
}
export const researchScreens=(productId:string)=>ownStore.researchScreens(productId);
/** Trwające zlecenie Własne (np. czytanie screenów) — panel pokazuje jego postęp przy screenach. */
/**
 * Trwające zlecenie „Własnych”, które czeka w kolejce na maszynę AI: od kiedy, czy to kontynuacja rozmowy
 * (ta musi ruszyć na tej samej maszynie — wtedy panel proponuje „Zacznij w nowej rozmowie”) i jakie zlecenie powtórzyć.
 */
export async function ownQueue(productId:string,marketId?:string){
  // Od zlecenia tury: przebieg, który nie ruszył, czekał od submitted_at, nawet gdy kolejkę odczytano dopiero po restarcie panelu.
  const r=(await baza().query(`SELECT s.id,s.input->'options'->'own' AS own,to_char(LEAST((c.provider_checkpoint->>'queued_since')::timestamptz,COALESCE((c.provider_checkpoint->>'submitted_at')::timestamptz,'infinity')) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS since,
      c.provider_checkpoint->'execution'->>'previous_session' IS NOT NULL AS continued,
      c.provider_checkpoint->>'waiting_reason' AS reason,c.provider_checkpoint->>'retry_at' AS retry_at,(c.provider_checkpoint->>'attempt')::int AS attempt
    FROM app_sessions s JOIN app_calls c ON c.session_id=s.id AND c.tool='stage_agent' AND c.status='reserved'
    WHERE s.product_id=$1 AND s.stage='own' AND s.status='running' AND ($2::text IS NULL OR ${marketSql('s')}=$2)
      AND (c.provider_checkpoint ? 'queued_since' AND NOT (c.provider_checkpoint ? 'started_at') OR COALESCE(c.provider_checkpoint->>'waiting_reason','')<>'')
    ORDER BY c.created_at DESC LIMIT 1`,[productId,marketId??null])).rows[0];
  if(!r)return null;
  const since=r.since?String(r.since):null;
  return {session_id:String(r.id),since,minutes:since?Math.max(0,Math.floor((Date.now()-Date.parse(since))/60000)):0,continued:r.continued===true,own:r.own??null,
    reason:r.reason||null,retry_at:r.retry_at||null,attempt:r.attempt??null};
}
export async function activeOwnJob(productId:string){
  const r=(await baza().query("SELECT input->'options'->'own'->>'job' AS job,message FROM app_sessions WHERE product_id=$1 AND stage='own' AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1",[productId])).rows[0];
  return r?{job:String(r.job??''),message:String(r.message??'')}:null;
}
export async function removeResearchScreen(productId:string,assetId:string){
  const r=await baza().query("UPDATE app_assets SET metadata=metadata||'{\"removed\":true}'::jsonb WHERE id=$1 AND product_id=$2 AND metadata->>'purpose'='research_screen'",[assetId,productId]);
  if(!r.rowCount)throw new Error('Nie ma takiego screena w tym produkcie.');
}
/** „Wgraj własne” zdjęcie produktu: od razu staje się zdjęciem produktu na kreacjach. */
export async function uploadPhoto(productId:string,file:{bytes:Buffer;mimeType:string;name:string}){
  if(!UPLOAD_IMAGE.test(file.mimeType))throw new Error('Wgraj zdjęcie PNG, JPEG albo WebP.');
  if(!file.bytes.length||file.bytes.length>20_000_000)throw new Error('Zdjęcie jest puste albo większe niż 20 MB.');
  const sessionId=await uploadSession(productId,'Wgrano zdjęcie produktu.');
  const asset=await saveAsset(productId,sessionId,{bytes:file.bytes,name:file.name||'zdjecie-produktu',mimeType:file.mimeType,kind:'source',metadata:{own_photo:true,rights:'operator_owned'}});
  await setPhoto(productId,asset.id);
  return {asset_id:asset.id};
}
