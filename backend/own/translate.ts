// Tłumaczenie 1:1 kreacji własnej na język kraju (ta sama reklama, inny język, przez GPT Image, bez programowej podmiany
// tekstu). Jedna praca kraju (own.job='translate', jawny rynek sesji)
// dostaje ulubione kreacje rynku głównego i dla każdej: (1) model językowy czyta gotowy obraz i tłumaczy wiernie każdy widoczny napis
// oraz tekst reklamy do Meta (nagłówek, tekst główny, propozycje); (2) GPT Image 2.5 Sunburst — ten sam model, który rysuje kreacje
// własne z produktem — dostaje gotowy obraz rynku głównego i przerabia na nim wyłącznie napisy (układ, kroje, kolory, produkt i kadr
// bez zmian; żadnego nakładania tekstu kodem); (3) istniejąca kontrola kreacji (inspect_media z controlQuestion w języku kraju)
// sprawdza napisy co do litery, resztki języka oryginału, wierność oryginałowi i produkt; jedna automatyczna poprawka, po niej
// niezaliczona kontrola = kreacja z błędem (decyzja człowieka). Wynik to kreacja własna kraju z own_creatives.source_creative_id.
// Wierność (drobny ozdobnik przesunięty za dłuższym napisem nie może oblać tłumaczenia): usterką jest
// zmieniony produkt, kadr albo układ głównych elementów, brakujący lub dodany element, inne kolory albo kroje; drobne przesunięcie
// małego ozdobnika za tekstem innej długości — nie. Werdykt zapisuje wersję kontroli (review.kontrola, TRANSLATION_CHECK).
// Odnawialne błędy (limit, przeciążenie, sieć — shared/failure-reason.ts) kończą pracę częściowo z konkretnym powodem, więc
// auto-recovery wznawia ją sama (gotowe tłumaczenia zostają, nieudane wywołania obrazu i oceny idą od nowa).
import {z} from 'zod';
import {baza} from '../db';
import {KnownToolError} from '../types';
import {StoppedSignal} from '../fleet-chain';
import {classifyFailure} from '../../shared/failure-reason';
import {jezyk,localizePrompt,type Jezyk} from '../market-language';
import {LEGACY_MARKET_ID,marketProfile,sessionMarketId} from '../markets';
import {OwnJob,ask,finishOwn,imageName,isErr,msg,pool,tool,type OwnDeps} from './chain';
import {controlQuestion} from './prompts';
import type {OwnConcept,OwnCreative} from './store';
import {OWN_TRANSLATE_POLICY,TRANSLATE_BATCH,TRANSLATION_CHECK} from '../own-translations';

/** Ile tłumaczeń naraz (jak równoległe rendery „Własnych”) i ile najwyżej w jednej pracy razem z dobranymi po drodze ulubionymi. */
const PARALLEL=3,SESSION_LIMIT=TRANSLATE_BATCH*2;
const Texts=z.object({
 texts:z.array(z.object({source:z.string().trim().min(1).max(500),target:z.string().trim().min(1).max(500)})).max(16),
 headline:z.string().max(500).default(''),primary_text:z.string().max(4000).default(''),hook:z.string().max(500).default(''),cta:z.string().max(200).default(''),
 meta:z.array(z.object({hook:z.string().max(500),tekst:z.string().max(4000)})).max(5).default([]),
});
export type TranslatedTexts=z.infer<typeof Texts>;
const str={type:'string'};
const TEXTS_SCHEMA={type:'object',additionalProperties:false,required:['texts','headline','primary_text','hook','cta','meta'],properties:{
 texts:{type:'array',items:{type:'object',additionalProperties:false,required:['source','target'],properties:{source:str,target:str}}},
 headline:str,primary_text:str,hook:str,cta:str,
 meta:{type:'array',items:{type:'object',additionalProperties:false,required:['hook','tekst'],properties:{hook:str,tekst:str}}}}};

/** Polecenie tłumaczenia tekstów: obraz 1 to gotowa reklama rynku głównego; wierne tłumaczenie, nie nowa reklama. */
export function translationTextPrompt(o:{src:Jezyk;tgt:Jezyk;visible:string[];copy:{headline:string;primary_text:string;hook:string;cta:string};meta:{hook:string;tekst:string}[]}){
 return [`TŁUMACZENIE REKLAMY 1:1. Obraz 1 to gotowa, zaakceptowana reklama dla klientów ${o.src.w_kraju} (${o.src.locale}). Ta sama reklama idzie do klientów ${o.tgt.w_kraju} (${o.tgt.locale}) i ma się różnić WYŁĄCZNIE językiem — to tłumaczenie gotowej reklamy, nie nowa reklama ani transkreacja.`,
  `Przetłumacz każdy tekst ${o.tgt.po} (${o.tgt.locale}) wiernie: ten sam sens, argument, ton, rejestr i emocja, podobna długość i ten sam podział na wiersze; naturalnie, jak napisałby rodzimy copywriter, z poprawną pisownią i znakami (${o.tgt.znaki}). Nie dopisuj, nie usuwaj i nie wzmacniaj obietnic; liczby, jednostki, nazwę marki i produktu przenieś bez zmian. Gra słów albo idiom bez odpowiednika — najbliższy naturalny odpowiednik o tym samym znaczeniu i podobnej długości.`,
  `1. texts — WSZYSTKIE napisy widoczne na obrazie 1, w kolejności czytania, każdy osobno (nagłówek, dopiski, plakietki, przycisk, podpisy, historia w kilku wierszach — wiersz po wierszu): source — dokładnie jak na obrazie, co do litery; target — tłumaczenie. Pomiń znak marki (logo) i napisy nadrukowane na samym produkcie — zostają bez zmian. Obraz bez napisów: pusta lista. Napisy zapisane przy kreacji (pomoc, rozstrzyga obraz): ${JSON.stringify(o.visible)}.`,
  `2. headline, primary_text, hook, cta — tekst reklamy do Meta: ${JSON.stringify(o.copy)}. Każde pole przetłumacz wiernie; puste zostaje puste.`,
  `3. meta — propozycje tekstu do Meta w tej samej kolejności i liczbie (hook, tekst): ${JSON.stringify(o.meta)}.`,
  'Zwróć wyłącznie JSON zgodny ze schematem.'].join('\n');
}
/** Polecenie obrazu: GPT Image przerabia gotową reklamę — zamienia napisy na język kraju, resztę zostawia bez zmian. */
export function translationImagePrompt(o:{aspect:string;pairs:{source:string;target:string}[];src:Jezyk;tgt:Jezyk}){
 return [`Edit reference image 1, a finished advertisement for customers in ${o.src.enCountry} (${o.src.locale}). Produce the SAME advertisement for customers in ${o.tgt.enCountry} (${o.tgt.locale}): identical in every respect except the language of its text.`,
  `Replace each piece of advertising text with its ${o.tgt.en} version in the same place, at the same size, with the same typeface, weight, color, case, alignment, line spacing, effects and visual hierarchy. If a translation is longer, rewrap it only between whole words inside the same text area or reduce its size slightly; never split a word, overflow or cover other elements.`,
  `Text replacements (${o.src.en} as on the image → ${o.tgt.en}, render the right side verbatim with correct ${o.tgt.en} spelling and diacritics):`,
  ...o.pairs.map((p,i)=>`${i+1}. ${JSON.stringify(p.source)} → ${JSON.stringify(p.target)}`),
  `Keep everything else exactly as in reference image 1: layout, composition, crop and framing (aspect ratio ${o.aspect}), background, colors, lighting, people (faces, poses, clothing), our product (shape, colors, parts, markings, every occurrence), the brand logo, icons and graphic elements. Text printed on the product itself and the logo stay unchanged. Do not add, remove, move or restyle anything and do not add any other text. No ${o.src.en} words may remain.`,
  'Return only the finished advertisement.'].join('\n');
}
/** Jedna automatyczna poprawka po kontroli: przetłumaczony obraz (1) i oryginał (2) jako wzór wszystkiego poza językiem. */
export function translationFixPrompt(o:{aspect:string;targets:string[];issues:string[];src:Jezyk;tgt:Jezyk}){
 return [`Reference image 1 is our ${o.tgt.en} version of an advertisement; reference image 2 is the ${o.src.en} original it must match 1:1 except for the language of the text.`,
  `Fix these defects found by the quality check: ${o.issues.map(i=>JSON.stringify(i)).join('; ')}.`,
  o.targets.length?`The advertising text must read exactly (verbatim, correct ${o.tgt.en} spelling and diacritics): ${o.targets.map(t=>JSON.stringify(t)).join(', ')}. Remove or replace any ${o.src.en} or other-language word left.`:`Remove any ${o.src.en} word left.`,
  `Everything else must match reference image 2 exactly: layout, framing (aspect ratio ${o.aspect}), people, colors, logo and our product (shape, colors, parts, every occurrence). Change nothing else and return only the finished advertisement.`].join('\n');
}
/** Istniejąca kontrola kreacji (controlQuestion w języku kraju) z punktami tłumaczenia: wierność oryginałowi i resztki języka oryginału. */
export function translationControlQuestion(o:{targets:string[];src:Jezyk;tgt:Jezyk;photo:boolean;uzycie?:string|null;wyglad?:string|null}){
 const base=localizePrompt(controlQuestion(o.targets,o.uzycie,o.wyglad),o.tgt).replace('WYŁĄCZNIE usterki z punktów 1–4.','WYŁĄCZNIE usterki z punktów 1–4 oraz 6–7.');
 return [`TO TŁUMACZENIE gotowej reklamy rynku ${o.src.kraj} (${o.src.locale}) na rynek ${o.tgt.kraj} (${o.tgt.locale}). Cel oceny: przetłumaczona kreacja. Referencje: oryginał${o.photo?' i zdjęcie naszego produktu':''}.`,base,
  `(6) WIERNOŚĆ ORYGINAŁOWI: poza językiem napisów kreacja ma być tą samą reklamą co oryginał. Usterką jest WYŁĄCZNIE: (a) zmieniony produkt — inaczej narysowany, inny kształt, części albo kolory, brak któregoś wystąpienia (wtedy także product_match=false); (b) zmieniony kadr albo układ głównych elementów (produkt, osoby, tło, bloki napisów, logo); (c) brakujący albo dodany element (także inna osoba); (d) zmienione kolory albo kroje pisma. NIE jest usterką drobne przesunięcie małego ozdobnika (gwiazdka, iskierka, kreska, strzałka, ikonka) ani inne łamanie, długość czy położenie napisu w jego miejscu, gdy wynika to z innej długości napisu ${o.tgt.po} — tego nie wpisuj do publication_issues. Treść napisów (co do litery, punkt 1) i resztki języka oryginału (punkt 7) oceniasz bez żadnej tolerancji.`,
  `(7) RESZTKI JĘZYKA ORYGINAŁU: każdy napis albo słowo ${o.src.po}, które zostało na kreacji (poza logo i napisami nadrukowanymi na samym produkcie), to usterka — zacytuj je. Napisy mają być ${o.tgt.po}, z poprawną pisownią i znakami (${o.tgt.znaki}).`,
  o.tgt.lang==='en'?`Językiem reklamy jest angielski (${o.tgt.locale}): w punkcie (4) usterką jest każde słowo w innym języku niż angielski.`:'',
  'Usterki z punktów 6–7 wpisz do publication_issues osobnymi punktami po polsku.'].filter(Boolean).join('\n');
}

/** kontrola — wersja zasad kontroli, którą oceniono obraz (own-translations.ts retryStrictFidelityTranslations). */
type Verdict={ready:boolean;product_match:boolean|null;issues:string[];kontrola?:string};
type Outcome='done'|'error'|'skipped';
const marketOfRow=(r:{market_id?:string|null})=>r.market_id??LEGACY_MARKET_ID;
async function translationOf(productId:string,sourceId:string,marketId:string):Promise<(OwnCreative&{source_creative_id?:string|null})|null>{
 return (await baza().query(`SELECT * FROM own_creatives WHERE product_id=$1 AND source_creative_id=$2 AND COALESCE(market_id,'${LEGACY_MARKET_ID}')=$3`,[productId,sourceId,marketId])).rows[0]??null;
}
/** Ulubione kreacje rynku źródłowego bez tłumaczenia w kraju tej pracy (dobierane po skończeniu listy zlecenia). */
async function untranslated(productId:string,sourceMarket:string,marketId:string){
 const {rows}=await baza().query(`SELECT oc.id FROM own_creatives oc JOIN own_concepts c ON c.id=oc.concept_id JOIN app_assets a ON a.id=oc.asset_id AND a.mime_type LIKE 'image/%'
  WHERE oc.product_id=$1 AND oc.ulubiona AND oc.status='done' AND oc.source_creative_id IS NULL AND COALESCE(oc.market_id,'${LEGACY_MARKET_ID}')=$2 AND COALESCE(c.medium,'obraz')='obraz' AND NOT COALESCE(c.excluded,false)
   AND (COALESCE(oc.review->>'ready','true')<>'false' OR COALESCE(oc.review->>'quality_blocked','false')<>'true')
   AND NOT EXISTS(SELECT 1 FROM own_creatives t WHERE t.product_id=oc.product_id AND t.source_creative_id=oc.id AND COALESCE(t.market_id,'${LEGACY_MARKET_ID}')=$3) ORDER BY oc.numer`,[productId,sourceMarket,marketId]);
 return rows.map((r:any)=>String(r.id));
}

/** Praca tłumaczenia kraju (own.job='translate'). */
export async function runOwnTranslate(s:any,d:OwnDeps){
 const job=OwnJob.parse(s.input.options?.own);
 if(job.job!=='translate'||s.input.options?.own_translate_policy!==OWN_TRANSLATE_POLICY)throw new KnownToolError('To zlecenie nie jest tłumaczeniem kreacji.');
 const marketId=sessionMarketId(s),tgt=jezyk(marketProfile(marketId));
 const facts=await d.store.facts(s.product_id);
 // Braki pracy: odnawialne (auto-recovery wznawia ją sama) mają pierwszeństwo; bez nich — kreacje do decyzji człowieka.
 const warnings:string[]=[],renewable:string[]=[],failures:string[]=[];let done=0,failed=0;
 const seen=new Set<string>(),numbers=new Map<string,number>();let sourceMarket:string|null=null;
 const label=(id:string)=>numbers.has(id)?`Kreacja ${numbers.get(id)}`:'Kreacja';
 const active=async()=>{const current=await d.getSession(s.id);if(d.shuttingDown()||current.status!=='running')throw new StoppedSignal('Tłumaczenie zatrzymano.');};

 const one=async(sourceId:string):Promise<Outcome>=>{
  await active();
  const src=await d.store.creative(sourceId,s.product_id) as (OwnCreative&{source_creative_id?:string|null})|null;
  const concept=src&&await d.store.concept(src.concept_id,s.product_id);
  if(!src||!concept)throw new KnownToolError('Nie znaleziono kreacji do tłumaczenia.');
  numbers.set(sourceId,src.numer);
  const from=marketOfRow(src);sourceMarket??=from;
  if(src.source_creative_id||from===marketId||from!==sourceMarket)throw new KnownToolError(`Kreacja ${src.numer} nie jest kreacją rynku głównego tej pracy — nie tłumaczę jej.`);
  if(!src.ulubiona){warnings.push(`Kreacja ${src.numer} nie jest już ulubiona — pominięta.`);return 'skipped';}
  if(src.status!=='done'||!src.asset_id||(concept.medium??'obraz')!=='obraz')throw new KnownToolError(`Kreacja ${src.numer} nie jest gotowym obrazem — nie ma czego tłumaczyć.`);
  const file=await d.assetInfo(src.asset_id,s.product_id);
  if(!/^image\//.test(String(file.mime_type)))throw new KnownToolError(`Kreacja ${src.numer} nie jest obrazem.`);
  const srcLang=jezyk(marketProfile(from));
  let t=await translationOf(s.product_id,src.id,marketId);
  if(t?.status==='done'&&t.asset_id)return 'done';
  if(t?.cancel_requested)return 'skipped';
  // Teksty: zapisane przy wcześniejszej próbie tego tłumaczenia albo nowe (krok w dzienniku — wznowienie go nie kupuje drugi raz).
  const prior=t?await d.store.concept(t.concept_id,s.product_id):null;
  let texts:TranslatedTexts|null=prior?.editorial?.translation?.texts?Texts.safeParse(prior.editorial.translation.texts).data??null:null;
  if(!texts){
   const copy=concept.copy_pl??{},meta=Array.isArray(src.meta_text?.propozycje)?src.meta_text.propozycje.map((p:any)=>({hook:String(p?.hook??''),tekst:String(p?.tekst??'')})):[];
   const visible=Array.isArray(concept.visible_text)?concept.visible_text:Array.isArray(copy.story_lines)?copy.story_lines.map(String):[];
   const r=await ask(s,d,`translate-text-${src.id}`,{prompt:translationTextPrompt({src:srcLang,tgt,visible,meta,copy:{headline:String(copy.headline??''),primary_text:String(copy.primary_text??''),hook:String(copy.hook??''),cta:String(copy.cta??'')}}),
    schema:TEXTS_SCHEMA,images:[src.asset_id],imageSide:1024,timeoutSec:180,label:`Tłumaczenie tekstów kreacji ${src.numer}`,
    parse:v=>{const x=Texts.parse(v);if(x.meta.length!==meta.length)throw new Error('Inna liczba propozycji tekstu do Meta niż w oryginale.');if(visible.length&&!x.texts.length)throw new Error('Brak napisów obrazu, a kreacja je ma.');return x;}});
   if(isErr(r))throw new KnownToolError(r.error);
   texts=r;
  }
  const targets=texts.texts.map(x=>x.target);
  const translation={policy:OWN_TRANSLATE_POLICY,source_creative_id:src.id,source_concept_id:concept.id,source_market_id:from,market_id:marketId,texts};
  const copyPl={headline:texts.headline,primary_text:texts.primary_text,...(texts.hook?{hook:texts.hook}:{}),...(texts.cta?{cta:texts.cta}:{}),story_lines:targets};
  // Pomysł kraju: ten sam pomysł co oryginał (angle, format, wygląd, ustawienia galerii), napisy w języku kraju.
  const mine=prior?.editorial?.translation?.texts?prior:await d.store.addConcept(s.product_id,s.id,{source:concept.source,typ:concept.typ,format_id:concept.format_id,angle:concept.angle,
   slogan:texts.headline||targets[0]||'',copy_pl:copyPl,image_prompt:concept.image_prompt,produkcja:concept.produkcja,pattern_ad_id:concept.pattern_ad_id,aspect:concept.aspect,medium:'obraz',
   inspiration_ref:concept.inspiration_ref,visual_style:concept.visual_style,brief_key:concept.brief_key??null,visible_text:targets,editorial:{...(concept.editorial??{}),translation},market_id:marketId} as Partial<OwnConcept>&{source:string;market_id:string},`translate-${src.id}`);
  if(!t){
   const created=await d.store.addCreative(s.product_id,mine.id,null,{sessionId:s.id,jobKey:`translate-${src.id}`});
   await baza().query('UPDATE own_creatives SET source_creative_id=$2,updated_at=now() WHERE id=$1 AND source_creative_id IS NULL',[created.id,src.id]);
   t=await translationOf(s.product_id,src.id,marketId);
   if(!t)throw new Error(`Nie zapisano tłumaczenia kreacji ${src.numer}.`);
  }
  if(t.status==='done'&&t.asset_id)return 'done';
  await baza().query("UPDATE own_creatives SET status='rendering',error=NULL,session_id=$2,updated_at=now() WHERE id=$1",[t.id,s.id]);
  // Obraz: napisy na obrazie przerabia GPT Image; bez napisów do zmiany to ten sam plik (nic do przerobienia).
  let finalId=src.asset_id,corrected=false;
  if(texts.texts.length){
   const r=await tool(s,d,'generate_image',{prompt:translationImagePrompt({aspect:concept.aspect,pairs:texts.texts,src:srcLang,tgt}),name:imageName(s,t.numer,'tlumaczenie'),reference_asset_ids:[src.asset_id],aspect_ratio:concept.aspect,purpose:'translation'});
   const id=r?.assets?.[0]?.id;if(!id)throw new KnownToolError(isErr(r)?r.error:'Generator nie zwrócił obrazu.');
   finalId=id;
  }
  const check=async(assetId:string):Promise<Verdict>=>{
   const photo=facts?.photo_asset_id&&facts.photo_asset_id!==src.asset_id?facts.photo_asset_id:null;
   const r=await tool(s,d,'inspect_media',{asset_ids:[assetId,...(assetId!==src.asset_id?[src.asset_id]:[]),...(photo?[photo]:[])],target_asset_ids:[assetId],
    question:translationControlQuestion({targets,src:srcLang,tgt,photo:!!photo,uzycie:facts?.uzycie??null,wyglad:facts?.wyglad??null})});
   if(!r)return {ready:false,product_match:null,issues:['Kontrola obrazu nie powiodła się.'],kontrola:TRANSLATION_CHECK};
   if(isErr(r))throw new KnownToolError(r.error);
   const issues=Array.isArray(r.result?.publication_issues)?r.result.publication_issues.map(String):[];
   return {ready:r.result?.publication_ready===true&&r.result?.product_match!==false&&!issues.length,product_match:r.result?.product_match??null,issues,kontrola:TRANSLATION_CHECK};
  };
  let verdict=await check(finalId);
  if(!verdict.ready&&verdict.issues.length&&texts.texts.length){
   await active();
   const fix=await tool(s,d,'generate_image',{prompt:translationFixPrompt({aspect:concept.aspect,targets,issues:verdict.issues,src:srcLang,tgt}),name:imageName(s,t.numer,'tlumaczenie-kontrola'),reference_asset_ids:[finalId,src.asset_id],aspect_ratio:concept.aspect,purpose:'translation'});
   const id=fix?.assets?.[0]?.id;
   if(id){finalId=id;corrected=true;verdict=await check(id);}
   else if(isErr(fix))throw new KnownToolError(fix.error);
  }
  const latest=await d.store.creative(t.id,s.product_id);if(latest?.cancel_requested)return 'skipped';
  const versions=[...(latest?.versions??t.versions??[])];
  const previous=latest?.asset_id??t.asset_id;
  if(previous&&previous!==finalId&&!versions.some((v:any)=>v.asset_id===previous))versions.push({asset_id:previous,concept_id:t.concept_id,review:t.review,reason:'Poprzednia wersja'});
  if(!versions.some((v:any)=>v.asset_id===finalId))versions.push({asset_id:finalId,concept_id:mine.id,reason:'Tłumaczenie',auto_fixed:corrected,review:verdict,generation_session_id:s.id,created_at:new Date().toISOString()});
  const meta=Array.isArray(src.meta_text?.propozycje)&&texts.meta.length?{...src.meta_text,propozycje:src.meta_text.propozycje.map((p:any,i:number)=>({...p,hook:texts!.meta[i]?.hook??p.hook,tekst:texts!.meta[i]?.tekst??p.tekst})),translated_from:src.id}:null;
  const problem=verdict.ready?null:`Tłumaczenie nie przeszło kontroli po poprawce: ${verdict.issues.join('; ')}`.slice(0,1500);
  await d.store.updateCreative(t.id,{concept_id:mine.id,status:verdict.ready?'done':'error',asset_id:finalId,versions,review:verdict,uwagi:problem,error:problem,rules_result:null,meta_text:meta});
  return verdict.ready?'done':'error';
 };

 const run=async(ids:string[])=>pool(ids,PARALLEL,async id=>{
  seen.add(id);
  try{const r=await one(id);if(r==='done')done++;else if(r==='error'){failed++;failures.push(`${label(id)}: tłumaczenie nie przeszło kontroli — powód przy kreacji kraju.`);}}
  catch(e){
   if(e instanceof StoppedSignal)throw e;
   const text=msg(e),again=classifyFailure(text).kind==='renewable';failed++;
   // Kreacja kraju wraca do kolejki przy błędzie odnawialnym (wznowienie pracy ją dokończy), przy innym — błąd z powodem.
   await baza().query(`UPDATE own_creatives SET status=$4,error=$3,updated_at=now() WHERE product_id=$1 AND source_creative_id=$2 AND COALESCE(market_id,'${LEGACY_MARKET_ID}')=$5 AND status<>'done'`,
    [s.product_id,id,text.slice(0,1500),again?'queued':'error',marketId]).catch(()=>undefined);
   (again?renewable:failures).push(`${label(id)} (tłumaczenie): ${text}`);
  }
 });
 await d.progress(s,0,`Tłumaczę ${job.source_ids.length} ${job.source_ids.length===1?'kreację':'kreacji'} na rynek ${tgt.kraj}…`);
 await run(job.source_ids);
 // Ulubione dodane w rynku głównym w trakcie pracy dobiera ta sama praca (bez czekania na kolejną).
 for(let i=0;i<3&&sourceMarket&&seen.size<SESSION_LIMIT;i++){
  const more=(await untranslated(s.product_id,sourceMarket,marketId)).filter(id=>!seen.has(id)).slice(0,SESSION_LIMIT-seen.size);
  if(!more.length)break;
  await run(more);
 }
 await active();
 // Serduszko oryginału przechodzi na gotowe tłumaczenia od razu — ten sam mechanizm co krok market_favorites (raz, z wpisem), więc kraj
 // nie prosi w międzyczasie o wybór kreacji. Błąd tu nie psuje pracy: krok workera dokończy to w ciągu minuty.
 if(done)await import('../market-favorites').then(m=>m.inheritFavorites(s.product_id)).catch(e=>console.error('[own-translate] serduszka',s.product_id,msg(e)));
 const count=seen.size;
 await finishOwn(s,d,job,warnings,{summary:`Przetłumaczono ${done}/${count} ${count===1?'kreację':'kreacji'} na rynek ${tgt.kraj}.`,translated:done,count,incomplete:failed>0,
  ...(renewable.length||failures.length?{missing_requirements:(renewable.length?renewable:failures).slice(0,10)}:{})});
}
