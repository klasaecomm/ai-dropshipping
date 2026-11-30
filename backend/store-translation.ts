import {ensureVersionDir} from './store-object-files';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {baza} from './db';
import {assetRoot} from './assets';
import {addProductMarket,marketProfile,snapshotMarket} from './markets';
import {routeForBuild,saleMailProblem,storeMarket} from './store-market';
import {storeLabels,type MarketSnapshot} from '../shared/markets';
import {STORE_TRANSLATION_INSTRUCTION_VERSION} from './store-instructions';
import {STORE_TRANSLATION_BUILD_INSTRUCTION,STORE_TRANSLATION_REVIEW_INSTRUCTION} from './store-translation-instructions';
import {storeEditView} from './store-edits';

// Wersja językowa sklepu (jedna angielska marka na wszystkie rynki, podmieniamy tylko logo, teksty, walutę i cenę).
// Z zaakceptowanego pełnego sklepu powstaje nowa pełna budowa jawnie wskazanego rynku
// (kraj produktu wybrany w panelu albo zlecony przez worker — store-versions.ts):
// startuje od paczki źródła (translation_of + translation_source_hash), dołącza do tej samej kupionej domeny pod ścieżką rynku
// (store_market_routes) i wchodzi w zwykłą maszynę stanów od sale_stage=sale — prepare/identity/oferta rynku, krok tłumaczenia,
// sprawdzenia serwera, odbiór z zakupem testowym, „Opublikuj”. Bez nowej domeny, researchu, marki i budżetu Higgsfield.
export class TranslationRefused extends Error {status=409;}
export const STORE_TRANSLATION_IMAGE_LIMIT=12;
// budget_usd>0 w schemacie; Higgsfield i tak odrzuca reserve_operation wersji językowej (store-mcp), zostają tylko wymiany obrazów.
const STORE_TRANSLATION_BUDGET_USD=1;
// market_revision zostaje w schemacie dla starych kart (ignorowany): rynek wersji jest jawny, nie z nagłówka panelu.
export const translationSchema=z.object({build_id:z.string().uuid(),product_id:z.string().uuid(),request_id:z.string().uuid(),market_id:z.string().min(5).max(10).optional(),market_revision:z.number().int().min(0).optional()});
/** Źródło wersji językowej: pełny sklep po zaliczonym odbiorze sprzedaży (opublikowany albo czekający na „Opublikuj”), bez trwającej poprawki. */
export const canTranslateStore=(row:any)=>row?.build_mode==='full'&&row.sale_stage==='sale'&&['ready','awaiting_publish'].includes(row.status)&&!row.edit_mode&&!!row.candidate_hash;
const label=(m:MarketSnapshot)=>`${m.pl.kraj} (${m.pl.jezyk})`;

export async function requestStoreTranslation(source:string,value:unknown){
 const input=translationSchema.parse(value);
 // Jawny kraj wersji: kraj produktu z panelu albo z workera, nigdy bieżący
 // rynek główny nagłówka. Stara karta bez market_id dostaje powód zamiast wersji na nieoczekiwany rynek.
 if(!input.market_id)throw new TranslationRefused('Wybierz kraj wersji językowej (odśwież panel).');
 if(!marketProfile(input.market_id))throw new TranslationRefused(`Nieznany rynek wersji językowej: ${input.market_id}.`);
 const market=snapshotMarket(input.market_id,'explicit');
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  const src=(await c.query('SELECT r.*,d.spec,d.template_id,d.template_version FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 FOR UPDATE OF r',[input.build_id,source,input.product_id])).rows[0];
  if(!src)throw new TranslationRefused('Nieznany sklep');
  const old=(await c.query('SELECT * FROM store_build_runs WHERE request_id=$1',[input.request_id])).rows[0];
  if(old){
   if(old.translation_of!==src.id||old.market_id!==market.id)throw new TranslationRefused('Identyfikator zlecenia dotyczy innej wersji językowej');
   await c.query('COMMIT');return {build:storeEditView(old),created:false};
  }
  if(!canTranslateStore(src))throw new TranslationRefused('Wersję językową robimy z gotowego sklepu do sprzedaży po zaliczonym odbiorze, bez trwających poprawek');
  const sourceMarket=storeMarket(src.spec);
  if(sourceMarket.id===market.id)throw new TranslationRefused(`Ten sklep jest już na rynek ${label(market)}. Wybierz inny kraj wersji językowej.`);
  const route=await routeForBuild(src.id,c),owner=route?.owner_build_id??src.id;
  const domain=(await c.query('SELECT l.domain,d.spec FROM store_launches l JOIN store_build_runs r ON r.id=l.build_id JOIN store_build_drafts d ON d.id=r.draft_id WHERE l.build_id=$1 AND l.purchased_at IS NOT NULL AND l.domain IS NOT NULL',[owner])).rows[0];
  if(!domain)throw new TranslationRefused('Wersja językowa działa pod domeną sklepu źródłowego — ten sklep nie ma jeszcze kupionej domeny');
  if(storeMarket(domain.spec).id===market.id)throw new TranslationRefused(`Korzeń domeny ${domain.domain} jest już na rynek ${label(market)}.`);
  const mail=saleMailProblem(market);if(mail)throw new TranslationRefused(mail);
  try{storeLabels(market.language);}catch{throw new TranslationRefused(`Sklep nie ma jeszcze napisów ceny w języku rynku ${label(market)}.`);}
  const busy=(await c.query("SELECT 1 FROM store_market_routes m JOIN store_build_runs r ON r.id=m.build_id WHERE m.domain=$1 AND m.path=$2 AND r.status NOT IN ('ready','blocked','failed') LIMIT 1",[domain.domain,market.path])).rowCount;
  if(busy)throw new TranslationRefused(`Wersja ${label(market)} tej domeny jest już w przygotowaniu`);
  const hash=src.candidate_hash;
  const spec={...src.spec,market,translation:{source_build_id:src.id,source_hash:hash,source_market_id:sourceMarket.id},instruction_version:STORE_TRANSLATION_INSTRUCTION_VERSION};
  const fingerprint=createHash('sha256').update(JSON.stringify({source,translation_of:src.id,source_hash:hash,market:market.id})).digest('hex');
  const draft=(await c.query(`INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,notes,spec,status,market_id) VALUES($1,$2,$3,$4,$5,$6,$7,'',$8,'awaiting_instruction',$9) RETURNING *`,
   [randomUUID(),source,input.product_id,input.request_id,fingerprint,src.template_id,src.template_version,spec,market.id])).rows[0];
  // Od razu etap sprzedaży: wygląd jest odebrany w źródle (design_hash = jego hash), domena i dane sprzedawcy należą do właściciela domeny.
  const build=(await c.query(`INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,instructions,build_mode,budget_usd,market_id,build_effort,sale_stage,design_hash,design_completed_at,translation_of,translation_source_hash)
   VALUES($1,$2,$3,$4,$5,'full',$6,$7,'high','sale',$8,now(),$9,$8) RETURNING *`,
   [randomUUID(),draft.id,input.request_id,STORE_TRANSLATION_INSTRUCTION_VERSION,{build:STORE_TRANSLATION_BUILD_INSTRUCTION,review:STORE_TRANSLATION_REVIEW_INSTRUCTION},STORE_TRANSLATION_BUDGET_USD,market.id,hash,src.id])).rows[0];
  await c.query('INSERT INTO store_market_routes(build_id,domain,path,owner_build_id) VALUES($1,$2,$3,$4)',[build.id,domain.domain,market.path,owner]);
  // Sklep na kraj to praca produktu na tym rynku — kraj dochodzi do flag produktu (produkty panelu; „main” nie ma tej tabeli).
  if(source==='ai')await addProductMarket(c,input.product_id,market.id);
  await c.query('COMMIT');return {build:storeEditView(build),created:true};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

/** Kompletna paczka zapisanej wersji jako {path,base64} — baza pracy agenta (poprawka z panelu, wersja językowa). */
export async function bundleFiles(base:string){
 const files:{path:string;base64:string}[]=[];
 const walk=async(dir:string)=>{for(const entry of await readdir(path.join(base,dir),{withFileTypes:true})){const name=path.posix.join(dir,entry.name);if(entry.isDirectory())await walk(name);else if(entry.isFile())files.push({path:name,base64:(await readFile(path.join(base,name))).toString('base64')});}};
 await walk('');return files;
}
export const translationSourceDir=(row:{translation_of:string;translation_source_hash:string})=>path.join(assetRoot(),'store-builds',row.translation_of,row.translation_source_hash);

/** Kontekst kreatora i odbioru: źródło, jego rynek i rynek tej wersji (null dla zwykłych budów). */
export async function translationContext(row:any,o:{inputUrl:(file:string)=>string;shop:string}){
 if(!row.translation_of)return null;
 const src=(await baza().query('SELECT d.spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[row.translation_of])).rows[0];
 const used=Number((await baza().query("SELECT count(*) AS n FROM store_build_operations WHERE build_id=$1 AND tool='panel.generate_product_image' AND status<>'failed'",[row.id])).rows[0].n);
 return {source_build_id:row.translation_of,source_hash:row.translation_source_hash,source_url:`${o.shop}/s/${row.translation_of}/${row.translation_source_hash}/`,source_bundle_url:o.inputUrl('translation-source'),
  source_market:src?storeMarket(src.spec):null,target_market:storeMarket(row.spec),image_replacements_left:Math.max(0,STORE_TRANSLATION_IMAGE_LIMIT-used)};
}
/** Język źródła i celu — doklejane po lokalizacji polecenia (źródłem może być sklep dowolnego rynku). */
export function translationRule(t:{source_market:MarketSnapshot|null;target_market:MarketSnapshot;source_hash:string}){
 const s=t.source_market,m=t.target_market;
 return `WERSJA JĘZYKOWA: źródło ${s?`${s.content_locale} (język ${s.pl.jezyk})`:'sklep źródłowy'} → ta budowa ${m.content_locale} (język ${m.pl.jezyk}, klienci ${m.pl.w_kraju}, waluta ${m.currency}). Źródło: context.translation.source_url i context.translation.source_bundle_url (hash ${t.source_hash}). Wymiany obrazów z napisem: najwyżej context.translation.image_replacements_left.`;
}

// Sprawdzenia serwera wersji językowej (przed płatnym odbiorem): multimedia jak w źródle poza zgłoszonymi wymianami
// i brak dłuższych zdań pozostawionych w języku źródła. Zdania z danymi sprzedawcy (nazwy własne, adresy, sąd) się nie liczą.
const MEDIA=/\.(png|jpe?g|webp|gif|avif|svg|ico|mp4|webm|mov|m4v|woff2?|ttf|otf|glb|gltf|bin|ktx2)$/i;
const LEFTOVER_WORDS=6,LEFTOVER_LIMIT=3;
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const plain=(s:string)=>s.replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/\s+/g,' ').trim();
export function htmlSentences(html:string){
 const out=new Set<string>();
 const body=html.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi,' ');
 for(const chunk of body.split(/<[^>]+>/))for(const sentence of plain(chunk).split(/(?<=[.!?…])\s+/))if((sentence.match(/\p{L}{2,}/gu)??[]).length>=LEFTOVER_WORDS)out.add(sentence);
 return out;
}
async function readTree(base:string){
 const files=new Map<string,Buffer>();
 const walk=async(dir:string)=>{for(const entry of await readdir(path.join(base,dir),{withFileTypes:true})){const name=path.posix.join(dir,entry.name);if(entry.isDirectory())await walk(name);else if(entry.isFile())files.set(name,await readFile(path.join(base,name)));}};
 await walk('');return files;
}
export function compareTranslation(source:Map<string,Buffer>,files:{path:string;bytes:Buffer}[],o:{sourceHash:string;sameLanguage:boolean;merchant:any}){
 const problems:string[]=[],candidate=new Map(files.map(f=>[f.path,f.bytes]));
 let report:any=null;try{const raw=candidate.get('translation-report.json');report=raw?JSON.parse(raw.toString('utf8').replace(/^﻿/,'')):null;}catch{}
 if(!report)problems.push('Brak poprawnego translation-report.json (zmienione pliki, zmiany CSS, wymiany obrazów).');
 else if(report.source_hash!==o.sourceHash)problems.push(`translation-report.json dotyczy innej wersji źródła (source_hash ${String(report.source_hash)}, oczekiwano ${o.sourceHash}).`);
 const declared=new Set<string>((Array.isArray(report?.replaced_media)?report.replaced_media:[]).flatMap((r:any)=>[r?.path,r?.replacement]).filter((p:unknown)=>typeof p==='string'));
 const media=[...new Set([...source.keys(),...candidate.keys()])].filter(p=>MEDIA.test(p)).sort();
 const changes=media.map(p=>({path:p,change:!candidate.has(p)?'removed':!source.has(p)?'added':sha(source.get(p)!)!==sha(candidate.get(p)!)?'changed':null})).filter(x=>x.change);
 const undeclared=changes.filter(x=>!declared.has(x.path));
 if(undeclared.length)problems.push(`Pliki multimediów zmienione względem źródła bez wpisu w translation-report.json (replaced_media): ${undeclared.slice(0,12).map(x=>`${x.path} (${x.change})`).join(', ')}. Zachowaj pliki źródła; wymieniaj wyłącznie obrazy z napisem w języku źródła.`);
 // Te same zdania w źródle i w wersji (≥ 6 słów) to tekst bez tłumaczenia; ten sam język (np. de-DE → de-AT) nie podlega temu sprawdzeniu.
 const merchant=Object.values(o.merchant??{}).filter((v):v is string=>typeof v==='string'&&v.trim().length>=5).map(v=>plain(v).toLowerCase());
 const leftovers:{file:string;text:string}[]=[];
 if(!o.sameLanguage)for(const [file,bytes] of candidate){
  if(!/\.html?$/i.test(file)||!source.has(file))continue;
  const before=htmlSentences(source.get(file)!.toString('utf8'));
  for(const text of htmlSentences(bytes.toString('utf8')))if(before.has(text)&&!merchant.some(m=>text.toLowerCase().includes(m)))leftovers.push({file,text:text.slice(0,200)});
 }
 if(leftovers.length>=LEFTOVER_LIMIT)problems.push(`Zdania pozostawione w języku źródła (${leftovers.length}): ${leftovers.slice(0,6).map(l=>`${l.file}: „${l.text}”`).join('; ')}. Przetłumacz każdy tekst widoczny dla klienta.`);
 return {problems,summary:{source_hash:o.sourceHash,report:!!report,media_changes:changes,undeclared_media:undeclared.map(x=>x.path),identical_sentences:leftovers.slice(0,40),identical_count:leftovers.length,same_language:o.sameLanguage}};
}
export async function translationCheck(row:any,files:{path:string;bytes:Buffer}[],merchant:any){
 const ctx=(await baza().query('SELECT r.translation_of,r.translation_source_hash,d.spec,sd.spec AS source_spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id JOIN store_build_runs s ON s.id=r.translation_of JOIN store_build_drafts sd ON sd.id=s.draft_id WHERE r.id=$1',[row.id])).rows[0];
 if(!ctx)return null;
 await ensureVersionDir(String(ctx.translation_of),ctx.translation_source_hash);
 const source=await readTree(translationSourceDir(ctx));
 return compareTranslation(source,files,{sourceHash:ctx.translation_source_hash,sameLanguage:storeMarket(ctx.source_spec).language===storeMarket(ctx.spec).language,merchant});
}
