import {SUPPLIER_MATERIALS_POLICY} from '../supplier-materials';
import { researchOutdated } from '../research-source';
import { supplierBlock } from '../research-single';
import { factsFlow, factsBasis, factsSourceKey } from './product-facts';
import { adSystem, obietniceZOpinii, adBriefKey, briefFlow, sessionFlow, BriefShape, BRIEF_SCHEMA, briefPrompt, EditorialShape, EDITORIAL_SCHEMA, editorialPrompt, assertVisibleCopy, type AdBrief } from './ad-brief';
import { z } from 'zod';
import {PortfolioOptions,PORTFOLIO_POLICY,nativeExecution,type ExecutionContract,executionPrompt} from './portfolio';
import {customerCopyFlow,usesBrandLogo} from './customer-copy';
import { KnownToolError, SUPPLIER_FIRST } from '../types';
import { BladFloty, NIEPRZYJETE } from '../flota-blad';
import { parseJsonReply, StoppedSignal, type ChainDeps } from '../fleet-chain';
import { uporzadkujGleboko, uporzadkujTekstReklamy } from '../ad-text';
import { productPhotos } from '../copy-chain';
import { zastrzezeniaWTekstach, ZASADA_DOWODOW, CREATIVE_PL_QA, napisyZPromptu, poleceniePoprawki, poprawkaZOcena } from './creative-knowledge';
import { STYLE_NAGLOWKOW, TYPY_KONCEPTOW, TYP_PROBLEM, TYP_PROBLEM_BEZ_PRODUKTU, blokProblemu, jestProblem, pozycjaProblemu, brakDoGenerowania, kolejnyTyp, polecenieZResearchu, polecenieZeWzorca, polecenieZWlasnegoPomyslu, polecenieZWygladuKreacji } from './concept-modes';
import { odczytajWybor, promptDoboru, type Wybor } from './format-library';
import { naruszeniaDoRenderu, odczytajOceny, odczytajRade, promptDoradcy, promptSprawdzenia, type Zasada } from './creative-rules';
import { CHWYTY } from './ad-devices';
import { CUTOUT_PROMPT, SCHEMAT_EKRANU, blokEkranow, promptEkranu, CUTOUT_QUESTION, SCHEMAT_FORMATU, SCHEMAT_KONCEPTU, SCHEMAT_POLSZCZYZNY, SCHEMAT_TESTU_NAGLOWKA, FACTS_SCHEMA, TRYBY_WARIACJI, autoFixText, blokWygladu, conceptSystem, controlQuestion, correctionRoles, factsPrompt, metaTextPrompt, metaTextSchema, polecenieZFormatu, przechodziTest, renderPrompt, testNaglowkaPrompt, variationPrompt, variationSchema, type ResearchDocs } from './prompts';
import type { OwnConcept, OwnCreative, OwnFacts, OwnInspiration, OwnNiche, OwnSeries, OwnStore } from './store';
import { SCHEMAT_NISZY, kluczNiszy, kolejkaWzorow, polecenieNiszy, splaszczNisze, wybierzInspiracje, type Wzor } from './inspirations';
import { kolejnyStyl } from './visual-styles';
import { sprawdzTryb } from './series';
import { FILM_LENGTH_IDS, FILM_PRESENTER_IDS, filmBudgetUsd } from '../../shared/own-generation';
import {sessionMarketId} from '../markets';
import {customerLanguageRule,jezyk,videoLanguageRule,withCustomerLanguage} from '../market-language';
import {sessionMarket} from '../markets';
import {runAngleGroups} from './angle-groups';
import {creativeSelected,creativeVariantOf} from '../product-colors';
import {TRANSLATE_BATCH} from '../own-translations';

// Etap 2 kreacji „Stwórz własne kreacje” — generator głównego panelu w architekturze panelu ai.
// Każde kliknięcie operatorki to jedna sesja etapu „own” (options.own = zlecenie). Płatne kroki
// przechodzą przez dziennik: pytania do Sola (own_step), generate_image i inspect_media.
// Kolejność i zasady jak w głównym panelu: pomysły z researchu (11 typów), ze wzorca,
// z własnego pomysłu albo z formatu biblioteki; kontrola polszczyzny; render z prawdziwym
// zdjęciem produktu, logo i paletą; kontrola produktu z jedną automatyczną poprawką;
// poprawki tekstem z cofaniem; wariacje w trzech stopniach; zasady sceny; tekst do Meta;
// serie (odwzorowanie / wariacje / nowe) z KPI; scenariusze wideo i plany karuzel;
// „Stwórz 10 kreacji z marki źródłowej”; „Wytnij na białe tło”.

const Aspect=z.enum(['4:5','1:1','9:16','16:9']);
export const ConceptsJob=z.object({job:z.literal('concepts'),source:z.enum(['research','pattern','idea','format','link']),count:z.number().int().min(1).max(10).default(3),idea:z.string().trim().max(2000).optional(),
  portfolio:PortfolioOptions.optional(),
  format_ids:z.array(z.string().max(80)).max(10).optional(),
  /** Angle wybrany przez operatorkę z propozycji (job „angles”) — wszystkie pomysły serii mają ten angle. */
  angle_id:z.string().uuid().optional(),
  /** Obietnice z opinii klientów („może pomóc przy migrenie”) — decyzja operatorki, domyślnie tak. */
  obietnice:z.boolean().optional(),
  /** „Z linku”: reklama do skopiowania prawie 1:1 (link GetHookd albo bezpośredni obraz). */
  link:z.string().trim().url().max(2000).optional(),
  /** „Zrób taką dla innego produktu”: wygląd z kreacji innego naszego produktu, teksty nowe. */
  z_kreacji:z.object({product_id:z.string().uuid(),asset_id:z.string().uuid()}).optional(),
  pattern_ad_ids:z.array(z.union([z.string(),z.number()]).transform(String)).max(10).default([]),format_id:z.string().max(80).optional(),aspect:Aspect.default('4:5'),cel:z.string().trim().max(2000).optional(),
  /** Grafika, scenariusz wideo albo plan karuzeli (te dwa tylko z formatu biblioteki, bez renderu). */
  medium:z.enum(['obraz','wideo','karuzela']).default('obraz'),
  /** „Nowe pomysły od razu rysujemy”, jak w głównym panelu. */
  render:z.boolean().default(false),
  /** Pomysły z researchu biorą układ z biblioteki inspiracji niszy i z marki źródłowej (albo styl wizualny). */
  inspire:z.boolean().default(true),
  seria:z.object({tryb:z.enum(['odwzorowanie','wariacje','nowe']),parent_creative_id:z.string().uuid().optional()}).optional()});
export type ConceptsJob=z.infer<typeof ConceptsJob>;
/** Własny film UGC: scenariusz autora z researchu → jedna sesja produkcji → pionowa rolka w galerii. */
export const FilmJob=z.object({job:z.literal('film'),count:z.number().int().min(1).max(3).default(1),length:z.enum(FILM_LENGTH_IDS).default('standard'),
  /** Osoba w filmie — jedno z ustawień reklamy. */
  presenter:z.enum(FILM_PRESENTER_IDS).default('auto'),notes:z.string().trim().max(2000).default(''),angle_id:z.string().uuid().optional(),obietnice:z.boolean().optional()});
export type FilmJob=z.infer<typeof FilmJob>;
/** Poprawka gotowego filmu wskazana przez operatora: tekst, głos albo konkretne ujęcia; zakończone ujęcia są dziedziczone. */
export const FilmFixJob=z.object({job:z.literal('film_fix'),creative_id:z.string().uuid(),text:z.string().trim().min(3).max(1500),scope:z.enum(['speech','shots','all']).default('all')});
export type FilmFixJob=z.infer<typeof FilmFixJob>;
export const OwnJob=z.discriminatedUnion('job',[
  ConceptsJob,
  FilmJob,
  FilmFixJob,
  z.object({job:z.literal('auto_source'),aspect:Aspect.default('4:5')}),
  z.object({job:z.literal('cutout'),asset_id:z.string().uuid()}),
  z.object({job:z.literal('render'),concept_ids:z.array(z.string().uuid()).min(1).max(10)}),
  z.object({job:z.literal('regenerate'),creative_ids:z.array(z.string().uuid()).min(1).max(10)}),
  z.object({job:z.literal('rerender'),creative_id:z.string().uuid()}),
  z.object({job:z.literal('correct'),creative_id:z.string().uuid(),text:z.string().trim().min(3).max(1500),scope:z.enum(['copy','graphic','all']).optional()}),
  z.object({job:z.literal('variations'),creative_id:z.string().uuid(),mode:z.enum(['blisko','inna_grafika','inny_angle']).default('blisko'),count:z.number().int().min(1).max(6).default(3)}),
  z.object({job:z.literal('rules_check'),creative_ids:z.array(z.string().uuid()).max(60).optional(),include_for_ads:z.boolean().default(false)}),
  z.object({job:z.literal('rules_fix'),creative_ids:z.array(z.string().uuid()).min(1).max(30)}),
  /** Zasada wpisana raz działa na wszystkie kreacje: sprawdź gotowe i narysuj od nowa te, które ją łamią. */
  z.object({job:z.literal('rules_apply'),include_for_ads:z.boolean().default(false)}),
  /** Odczyt screenów operatorki do researchu. */
  z.object({job:z.literal('screens'),
    /** „Przeczytaj od nowa”: wznowienie albo powtórzenie zatrzymanego procesu. */
    again:z.boolean().default(false),ids:z.array(z.string().uuid()).min(1).max(20).optional()}),
  /** Propozycje angle'i sprzedażowych do wyboru przed generowaniem. */
  z.object({job:z.literal('angles'),count:z.number().int().min(3).max(8).default(6),
    /** Kierunek (angle) podpowiedziany przez operatorkę. */
    podpowiedz:z.string().trim().max(500).optional(),obietnice:z.boolean().optional()}),
  // Grupowanie kreacji według angle'a dla panelu polubionych — own/angle-groups.ts.
  z.object({job:z.literal('angle_groups')}),
  z.object({job:z.literal('rule_advice'),tresc:z.string().trim().min(3).max(600),kiedy:z.string().trim().max(300).default(''),pomin_numer:z.number().int().optional()}),
  z.object({job:z.literal('meta_text'),creative_id:z.string().uuid(),chwyt:z.string().max(60).optional(),count:z.number().int().min(1).max(5).default(3)}),
  /** Biblioteka inspiracji: nisza produktu i najskuteczniejsze zdjęciowe reklamy różnych marek z niej (GetHookd). */
  z.object({job:z.literal('inspirations'),niche_id:z.string().regex(/^\d+(,\d+)*$/).max(40).optional(),more:z.boolean().default(false)}),
  /** Tłumaczenie 1:1 ulubionych kreacji rynku głównego na język kraju sesji (own/translate.ts, own-translations.ts). */
  z.object({job:z.literal('translate'),source_ids:z.array(z.string().uuid()).min(1).max(TRANSLATE_BATCH)}),
]);
export type OwnJob=z.infer<typeof OwnJob>;
/**
 * Limit rezerw zlecenia (USD): każde płatne wywołanie rezerwuje ok. 1 USD (pytanie do Sola, obraz,
 * ocena obrazu), a faktyczny koszt jest dużo niższy. Limit rośnie z wielkością zlecenia — pomysł
 * to pomysł + test nagłówka z ponownym testem + kontrola polszczyzny, render to obraz + ocena +
 * najwyżej jedna poprawka z oceną — i nie przekracza 100 USD.
 */
export function ownBudgetUsd(job:OwnJob,flow?:string){
  // Film: real Seedance/ElevenLabs money per film, one automatic correction included; above the image cap.
  if(job.job==='film')return Math.min(200,job.count*filmBudgetUsd(job.length)+3);
  if(job.job==='film_fix')return 32;
  const n=job.job==='regenerate'?job.creative_ids.length*8+3:job.job==='concepts'?job.count*5+2+(job.render&&job.medium==='obraz'?job.count*4:0):job.job==='auto_source'?92:job.job==='cutout'?3:job.job==='inspirations'?3:
    job.job==='render'?job.concept_ids.length*4+2:job.job==='variations'?job.count*8+3:
    job.job==='translate'?job.source_ids.length*3+2:job.job==='rules_check'?(job.creative_ids?.length??48)+2:job.job==='rules_fix'?job.creative_ids.length*4+2:job.job==='rules_apply'?100:job.job==='angles'?3:job.job==='screens'?22:job.job==='rerender'?11:job.job==='correct'?11:2;
  // Sesja agenta (own/session.ts): tury sesji rezerwują po 1 USD, a wycięcie ma kontrolę i poprawki jak kreacja.
  return Math.min(100,n+(flow==='session_v1'?(job.job==='cutout'?5:3):0));
}
export type OwnDeps=ChainDeps&{store:OwnStore;
  /** Kopia obrazu kreacji innego produktu do tego produktu (wzór wyglądu). */
  copyAssetFrom?:(s:any,fromProductId:string,assetId:string)=>Promise<{id:string;mime_type:string}>};
export const msg=(e:unknown)=>e instanceof Error?e.message:String(e);
export const budgetSpent=(e:unknown)=>e instanceof KnownToolError&&/limit rezerw/i.test(e.message);
export const IMAGE_MIME=/^image\/(png|jpeg|webp)$/;
// Nazwa obrazu niesie sesję: wznowienie tej samej sesji odbiera zapisany obraz, a „Narysuj ponownie”
// w nowej sesji naprawdę rysuje od nowa (dziennik nie podsunie obrazu z poprzedniego kliknięcia).
export const imageName=(s:any,numer:number|string,tag:string)=>`kreacja-${numer}-${tag}-${String(s.id).slice(0,8)}`;
export const stepKey=(s:any,key:string)=>s.own_prefix?`${s.own_prefix}:${key}`:key;
export const captions=(c:Pick<OwnConcept,'visible_text'|'image_prompt'>)=>Array.isArray(c.visible_text)?c.visible_text:napisyZPromptu(c.image_prompt);
const withVersion=(versions:any[]|null|undefined,v:any)=>{const list=Array.isArray(versions)?versions:[];return list.some(x=>x?.asset_id===v.asset_id)?list:[...list,v];};

// ── Pytanie do Sola przez dziennik ─────────────────────────────────────────────────
/** Odpowiedź poprawna w formie, ale merytorycznie odmowna (np. AI nie chce użyć wybranego formatu) — pokazujemy jej powód. */
export class Odmowa extends Error{}
/**
 * Model odmówił pomysłu („Nie mogę opracować reklamy promującej…”) — puste
 * teksty i obraz, powód w angle/produkcja. Pokazujemy powód zamiast „złego kształtu”; odmowy nie obchodzimy.
 */
export function odmowaPomyslu(v:any){
  const pusty=!String(v?.image_prompt??'').trim()&&!String(v?.slogan??'').trim();
  const powod=[v?.angle,v?.produkcja].map(x=>String(x??'').trim()).find(x=>/(nie mogę|nie moge|nie przygotuj|odmawiam|cannot|can't|unable to)/i.test(x));
  if(pusty&&powod)throw new Odmowa(`AI odmówiło tego pomysłu: ${powod.slice(0,400)}`);
}
export async function ask<T>(s:any,d:OwnDeps,key:string,o:{prompt:string;instructions?:string;schema?:Record<string,any>;images?:string[];label:string;timeoutSec?:number;retryModelTimeout?:boolean;effort?:string;
  /** Model only for this step; other steps keep the application model. */
  model?:string;
  /** Longer side of the image previews sent to the model (default 640). */
  imageSide?:number;
  /** A paid answer that cannot be read stays complete and is not re-bought on resume; the step ends with a permanent error. */
  keepPaid?:boolean;
  parse:(v:any)=>T}):Promise<T|{error:string}>{
  const call=await d.reserve(s,'own_step',{session:s.id,step:stepKey(s,key)});
  let unread='';
  const read=(result:any)=>{if(result?.refusal)throw new Odmowa(`AI odmówiło: ${String(result.refusal).slice(0,400)}`);let v=result?.dane;if(v==null)try{v=parseJsonReply(String(result?.odpowiedz??''));}catch{unread='odpowiedź nie zawiera obiektu danych';return null;}if(v?.status==='refused'||v?.refusal)throw new Odmowa(`AI odmówiło: ${String(v.reason??v.refusal??'Dostawca odmówił tego zadania.').slice(0,400)}`);try{return o.parse(v);}catch(e){if(e instanceof Odmowa)throw e;unread=e instanceof z.ZodError?e.issues.slice(0,3).map(i=>`${i.path.join('.')}: ${i.message}`).join('; '):msg(e);return null;}};
  const kept=()=>({error:`${o.label}: autor oddał odpowiedź, której aplikacja nie odczytała (${unread.slice(0,300)}). Odpowiedź zapisano, a płatnego kroku nie ponowiono. Zacznij nowe zlecenie.`});
  if(call.cached){
    if(call.status==='complete'){try{const v=read(call.result);return v??(o.keepPaid?kept():{error:'Zapisana odpowiedź ma niepełny kształt.'});}catch(e){return {error:msg(e)};}}
    if(call.status==='failed')return {error:call.error??'Krok nie powiódł się.'};
    throw new Error(`Nieznany wynik kroku „${o.label}”. Nie ponowiono płatnego wywołania.`);
  }
  // Rynek klienta: reguły pisania dostają język klienta sesji; materiały (prompt z danymi) bez zmian.
  // PL: dokładnie dotychczasowe polecenie. Bez instructions zasada języka idzie przed treścią polecenia.
  // Odczyt screenów operatorki to materiał researchu dla panelu (po polsku), nie tekst dla klienta.
  // Tłumaczenie 1:1 (own/translate.ts) ma w poleceniu jawnie język oryginału i kraju — bez zasady transkreacji.
  const j=jezyk(['screens','translate'].includes(s.input?.options?.own?.job)?null:sessionMarket(s));
  if(!j.polski){const video=/^film-/.test(key)?'\n\n'+videoLanguageRule(j):'';o={...o,...(o.instructions?{instructions:withCustomerLanguage(o.instructions,j)+video}:{prompt:customerLanguageRule(j)+video+'\n\n'+o.prompt})};}
  let images:{url:string}[]=[];
  try{for(const id of o.images??[])images.push({url:await d.imagePreview(id,s.product_id,o.imageSide)});}
  catch(e){await d.failCall(call,e,true);return {error:`Nie przygotowano podglądu obrazu: ${msg(e)}`};}
  try{
    const result=await d.fleet.pytanie({prompt:o.prompt,...(o.instructions?{instructions:o.instructions}:{}),schema:o.schema,...(o.model?{model:o.model}:{}),...(o.effort?{effort:o.effort}:{}),...(o.retryModelTimeout===undefined?{}:{retryModelTimeout:o.retryModelTimeout}),images:images.length?images:undefined,czekajSek:o.timeoutSec??600,label:o.label.slice(0,80)});
    await d.complete(call,result,true);
    let v:T|null;try{v=read(result);}catch(e){if(!o.keepPaid)await d.discard([call.id],msg(e));return {error:msg(e)};}
    if(v==null){if(o.keepPaid)return kept();await d.discard([call.id],'Odpowiedź w niepełnym kształcie.');return {error:'Model oddał odpowiedź w złym kształcie. Spróbuj ponownie.'};}
    return v;
  }catch(e){
    const known=e instanceof BladFloty&&[400,401,403,409,422,424,429].includes(e.kod);
    if(o.retryModelTimeout===false&&e instanceof BladFloty&&typeof e.szczegoly?.przebieg==='string')await d.checkpoint(call,{model_query_id:e.szczegoly.przebieg,model_query_terminal:true});
    await d.failCall(call,e,known);if(!known)throw e;
    // AI nie przyjmowało pytań przez 5 minut (restart, przeciążenie): kończymy zlecenie tym błędem — panel wznowi je sam
    // (auto-recovery.ts), a gotowe kroki wrócą z zapisu, zamiast pomijać pomysł po cichu.
    if(e.message.startsWith(NIEPRZYJETE))throw new KnownToolError(e.message);
    return {error:`${o.label}: ${e.message}`};
  }
}
/** Ile pomysłów i grafik liczymy naraz w jednym zleceniu (OWN_PARALLEL, domyślnie 3, najwyżej 4). */
const OWN_PARALLEL=Math.max(1,Math.min(4,Number(process.env.OWN_PARALLEL)||3));
/**
 * Równolegle najwyżej `limit` zadań, wyniki w kolejności wejścia. Po pierwszym błędzie nie startują nowe zadania,
 * trwające kończą się (płatne kroki muszą się rozliczyć), a błąd wraca dopiero potem.
 */
export async function pool<T,R>(items:T[],limit:number,fn:(item:T,index:number)=>Promise<R>):Promise<R[]>{
  const out:R[]=new Array(items.length);let next=0;let failed=false;let failure:unknown;
  const worker=async()=>{while(!failed&&next<items.length){const i=next++;try{out[i]=await fn(items[i],i);}catch(e){if(!failed){failed=true;failure=e;}}}};
  await Promise.all(Array.from({length:Math.min(Math.max(1,limit),items.length)},worker));
  if(failed)throw failure;
  return out;
}
export const isErr=(v:any):v is {error:string}=>!!v&&typeof v==='object'&&typeof v.error==='string'&&Object.keys(v).length===1;

export async function tool(s:any,d:OwnDeps,name:string,args:Record<string,any>){
  try{return await d.toolCall(s,name,args);}
  // Ocena obrazu, której AI nie przyjmowało przez 5 minut (przeciążenie): zlecenie kończy się do automatycznego wznowienia.
  catch(e){if(e instanceof KnownToolError&&!budgetSpent(e)&&!e.message.startsWith(NIEPRZYJETE))return {error:e.message};throw e;}
}

// ── Angle do wyboru ────────────────────────────────────────────────────────────────
const SCHEMAT_ANGLI={type:'object',required:['angle'],properties:{angle:{type:'array',items:{type:'object',required:['nazwa','bol','obietnica','hook','dla_kogo','z_opinii'],
  properties:{nazwa:{type:'string'},bol:{type:'string'},obietnica:{type:'string'},hook:{type:'string'},dla_kogo:{type:'string'},z_opinii:{type:'boolean'}}}}}};
export const AngleList=z.array(z.object({nazwa:z.string().trim().min(2).max(80),bol:z.string().trim().min(5).max(400),obietnica:z.string().trim().min(5).max(400),hook:z.string().trim().max(200).default(''),dla_kogo:z.string().trim().max(200).default(''),
  /** Angle opiera się na efekcie z opinii klientów (np. „może pomóc przy migrenie”) — operatorka decyduje, czy go użyć. */
  z_opinii:z.boolean().default(false)})).min(1);
/** Polecenie propozycji angle'i — to samo w łańcuchu i w sesji agenta. */
/** Angle usunięte przez operatorkę z powodem — do polecenia kolejnych propozycji. */
export const odrzuconeAngle=(list:{nazwa:string;bol:string;excluded_reason?:string|null}[])=>list.map(a=>`- ${a.nazwa}: ${a.bol}${a.excluded_reason?` (powód: ${a.excluded_reason})`:''}`).join('\n');
export function polecenieAngli(o:{product:string;count:number;podpowiedz?:string;ekrany:number;wczesniej:string;odrzucone?:string}){
  return `Zaproponuj ${o.count} RÓŻNYCH angle'i sprzedażowych dla „${o.product}”.${o.ekrany?` Co najmniej połowa angle'i ma wyrastać z materiałów operatorki ze screenów (ich bóle, pragnienia i język klientów).`:''}${o.podpowiedz?.trim()?`\nPODPOWIEDŹ OPERATORKI — kierunek, nad którym masz się pochylić: „${o.podpowiedz.trim()}”. Wszystkie propozycje mają rozwijać ten kierunek (różne ujęcia tego bólu, różne sytuacje, różni klienci) — nie odchodź od niego. Jeśli research go nie porusza, oprzyj się na tym, co klient zna z życia, bez wymyślania liczb i badań.`:''} Każdy angle to JEDEN konkretny ból, problem albo pragnienie klienta z researchu (najlepiej jego słowami) i to, jak produkt go rozwiązuje. Angle ma wytykać problem i zachęcać do zakupu — nie opisywać samego produktu i nie być „uczciwym podejściem” ani „sprawdzaniem testów”.\nUnikaj już zaproponowanych:\n${o.wczesniej}\n${o.odrzucone?`ODRZUCONE PRZEZ OPERATORKĘ — nie proponuj ich ponownie ani podobnych; jej powody to wskazówki na resztę propozycji (np. „zbyt podobne do reszty” = szukaj innych bólów i sytuacji):\n${o.odrzucone}\n`:''}Angle mają dotyczyć RÓŻNYCH bólów i korzyści (nie kilka ujęć tej samej korzyści). Dla każdego: nazwa (2–5 słów, po polsku), bol (problem klienta jednym zdaniem, tak jak on to mówi), obietnica (co mu dajemy, jednym zdaniem), hook (przykładowy nagłówek reklamy, który go zatrzyma), dla_kogo (kto to jest, krótko), z_opinii (true, gdy angle obiecuje efekt opisany przez klientów w opiniach — np. „może pomóc przy migrenie” — a nie wynikający wprost z oferty; operatorka zdecyduje, czy go użyć).`;
}
/**
 * Angle do wyboru przez operatora, zrozumiałe i nazywające ból klienta.
 * Każdy angle = konkretny ból klienta z researchu + co mu dajemy + hak; bez zastrzeżeń.
 */
async function runAngles(s:any,d:OwnDeps,count:number,warnings:string[],podpowiedz?:string){
  const product=String(s.input.product?.name??'produkt');
  const researchDocs=await docs(s,d);
  const brak=brakDoGenerowania({result_markdown:researchDocs.report,avatar_markdown:researchDocs.avatar,offer_brief_markdown:researchDocs.offer,beliefs_markdown:researchDocs.beliefs});
  if(brak)throw new KnownToolError(brak.replace('na jego karcie','w zakładce Research'));
  await d.progress(s,0,podpowiedz?.trim()?`Rozwijam Twój kierunek: „${podpowiedz.trim().slice(0,80)}”…`:'Szukam w researchu bólów klientów i układam angle…');
  const context=briefFlow(s)?await adBrief(s,d,researchDocs,warnings):null;
  const ekrany=await screensMaterial(s,d,warnings);
  const system=[context?adSystem(s.input.previous?.brand,context.brief,await d.store.setting('hook_strategy'),obietniceZOpinii(s)):conceptSystem(s.input.previous?.brand,researchDocs,await d.store.setting('hook_strategy')),ekrany.text].filter(Boolean).join('\n\n');
  const wczesniej=(await d.store.angles(s.product_id)).map(a=>`- ${a.nazwa}: ${a.bol}`).join('\n')||'(brak)';
  const odrzucone=odrzuconeAngle(await d.store.rejectedAngles?.(s.product_id)??[]);
  const r=await ask(s,d,'angle',{prompt:`${system}\n\n${polecenieAngli({product,count,podpowiedz,ekrany:ekrany.count,wczesniej,odrzucone})} Zwróć JSON {"angle":[…]}.`,
    schema:SCHEMAT_ANGLI,label:'Angle sprzedażowe',
    parse:v=>{const o=v as any;if(Array.isArray(o?.angle)&&!o.angle.length){const powod=String(o.informacja??o.powod??o.uwagi??'').trim();if(powod)throw new Odmowa(`AI odmówiło: ${powod.slice(0,400)}`);}
      return z.object({angle:AngleList}).parse(v).angle;}});
  if(isErr(r))throw new KnownToolError(`Nie powstały propozycje angle'i. ${r.error}`);
  const dobre=r.filter(a=>{if(briefFlow(s))return true;const zle=zastrzezeniaWTekstach({slogan:a.hook,copy_pl:{nazwa:a.nazwa,bol:a.bol,obietnica:a.obietnica}});if(zle.length)warnings.push(`Pominięto angle „${a.nazwa}”: zastrzeżenia zamiast sprzedaży.`);return !zle.length;}).slice(0,count);
  if(!dobre.length)throw new KnownToolError('AI nie zaproponowało żadnego angle\'a, który sprzedaje. Spróbuj ponownie.');
  return anglesResult(await d.store.addAngles(s.product_id,s.id,dobre),ekrany.count);
}
export const anglesResult=(saved:{id:string}[],screens:number)=>({summary:`Zaproponowano ${saved.length} angle'i${screens?` (z ${screens} ${screens===1?'screenem':'screenami'} do researchu)`:''} — wybierz jeden i generuj kreacje.`,angles:saved.map(a=>a.id),screens_used:screens});

// ── Screeny do researchu ────────────────────────────────────────────────────────────
/** AI czyta nowe screeny operatorki; odczyt trafia do metadanych pliku (widać go pod screenem w zakładce Research). */
async function runScreens(s:any,d:OwnDeps,job:{again:boolean;ids?:string[]},warnings:string[]){
  const {read,total}=await readScreens(s,d,warnings,job);
  if(!total)return {summary:job.ids?'Nie ma już tych screenów.':'Wszystkie screeny są już przeczytane.',screens_read:0};
  return {summary:`${job.again||job.ids?'Przeczytano od nowa':'Przeczytano'} ${read} z ${total} screenów. AI weźmie je pod uwagę przy kolejnych angle'ach i kreacjach.`,screens_read:read,incomplete:read<total};
}
/**
 * Materiały ze screenów do TEGO zlecenia (angle, pomysły, redakcja). Najpierw doczytujemy nieprzeczytane —
 * inaczej nowe angle powstają bez screenów, których czytanie zatrzymano.
 */
export function screensMaterial(s:any,d:OwnDeps,warnings:string[]):Promise<{text:string;count:number}>{
  s.own_screens??=(async()=>{
    if((await d.store.researchScreens(s.product_id)).some(x=>!x.scan)){await d.progress(s,0,'Czytam Twoje screeny do researchu…');await readScreens(s,d,warnings);}
    const scanned=(await d.store.researchScreens(s.product_id)).filter(x=>x.scan);
    return {text:blokEkranow(scanned),count:scanned.length};
  })();
  return s.own_screens;
}
/** Domyślnie nieprzeczytane; „od nowa” — wszystkie albo wskazane (wznowienie tej samej sesji oddaje już przeczytane z zapisu). */
async function readScreens(s:any,d:OwnDeps,warnings:string[],o:{again?:boolean;ids?:string[]}={}){
  const all=await d.store.researchScreens(s.product_id);
  const todo=(o.ids?all.filter(x=>o.ids!.includes(x.id)):o.again?all:all.filter(x=>!x.scan)).slice(0,20);
  let read=0;
  for(const [i,x] of todo.entries()){
    await d.progress(s,i+1,`Czytam screen ${i+1}/${todo.length}`);
    const r=await ask(s,d,`ekran-${x.id}`,{prompt:promptEkranu({produkt:String(s.input.product?.name??'produkt'),note:x.note}),schema:SCHEMAT_EKRANU,images:[x.id],label:'Odczyt screena do researchu',
      parse:v=>z.object({rodzaj:z.string(),streszczenie:z.string().trim().min(1),cytaty:z.array(z.object({tekst:z.string(),tlumaczenie:z.string().default('')})).default([]),
        bole:z.array(z.string()).default([]),pragnienia:z.array(z.string()).default([]),fakty:z.array(z.string()).default([]),jezyk_klientow:z.array(z.string()).default([])}).parse(v)});
    if(isErr(r)){warnings.push(`Screen ${i+1}: ${r.error}`);continue;}
    await d.store.saveScreenScan(s.product_id,x.id,r);read++;
  }
  return {read,total:todo.length};
}

// ── Wzór z linku ────────────────────────────────────────────────────────────────────
/** Rozpoznanie linku do reklamy, którą operatorka chce skopiować. */
export function rodzajLinku(link:string):{gethookd:number|null;blocked:string|null}{
  let u:URL;try{u=new URL(link);}catch{return {gethookd:null,blocked:'To nie wygląda na link.'};}
  const host=u.hostname.replace(/^www\./,'').toLowerCase();
  if(/(^|\.)gethookd\.ai$/.test(host)){
    const id=Number(u.searchParams.get('ad_id')??u.pathname.match(/(\d{4,})/)?.[1]);
    return Number.isSafeInteger(id)&&id>0?{gethookd:id,blocked:null}:{gethookd:null,blocked:'W tym linku GetHookd nie ma numeru reklamy — wklej link do konkretnej reklamy.'};
  }
  if(/(^|\.)(facebook|fb|instagram)\.com$/.test(host))return {gethookd:null,blocked:'Linków z Facebooka i Instagrama nie da się pobrać. Znajdź tę reklamę w GetHookd i wklej jej link albo wklej link do samego obrazka (prawy przycisk na obrazku → „Kopiuj adres obrazu”).'};
  return {gethookd:null,blocked:null};
}
/** Wzór wyglądu z kreacji innego naszego produktu: kopia obrazu do tego produktu (zasoby są przypisane do produktu). */
export const REF_Z_PRODUKTU='produkt:';
export async function wzorZKreacji(s:any,d:OwnDeps,z:{product_id:string;asset_id:string}){
  if(!d.copyAssetFrom)throw new KnownToolError('Kopiowanie wyglądu między produktami nie jest dostępne.');
  await d.progress(s,0,'Pobieram kreację-wzór z drugiego produktu…');
  const a=await d.copyAssetFrom(s,z.product_id,z.asset_id).catch(e=>{throw new KnownToolError(`Nie pobrano kreacji-wzoru: ${msg(e)}`);});
  if(!IMAGE_MIME.test(String(a.mime_type)))throw new KnownToolError('Wzorem może być tylko kreacja-obraz.');
  return {asset:String(a.id),ref:`${REF_Z_PRODUKTU}${z.product_id}:${z.asset_id}`};
}
export async function wzorZLinku(s:any,d:OwnDeps,link:string){
  const r=rodzajLinku(link);if(r.blocked)throw new KnownToolError(r.blocked);
  await d.progress(s,0,'Pobieram reklamę z linku…');
  let mediaUrl=link;let tekst:string|null=null;let adId:string|null=null;
  if(r.gethookd){
    const got=await tool(s,d,'get_ad',{ad_id:r.gethookd});if(isErr(got))throw new KnownToolError(`Nie pobrano reklamy z GetHookd: ${got.error}`);
    const ad=Array.isArray(got?.data)?got.data[0]:got?.data;if(!ad)throw new KnownToolError('GetHookd nie oddał tej reklamy.');
    adId=String(ad.id);tekst=[ad.title,ad.body].filter(Boolean).join(' — ').slice(0,600)||null;
    const media=[ad.primary_media,...(Array.isArray(ad.media)?ad.media:[])].filter(Boolean);
    const image=media.find((m:any)=>m.type!=='video'&&(m.url||m.download_url));
    if(!image)throw new KnownToolError('To reklama wideo — tutaj kopiujemy reklamy-obrazy. Film skopiujesz w „Kopiach konkurencji”.');
    mediaUrl=image.url??image.download_url;
  }
  const a=await tool(s,d,'archive_media',{url:mediaUrl,name:`wzor-z-linku${adId?`-${adId}`:''}`});
  if(isErr(a))throw new KnownToolError(`Nie pobrano obrazu z linku: ${a.error}`);
  if(!a?.asset?.id||!IMAGE_MIME.test(String(a.asset.mime_type)))throw new KnownToolError('Pod tym linkiem nie ma obrazu reklamy (to strona, a nie obrazek). Wklej link do reklamy w GetHookd albo bezpośredni link do obrazka.');
  return {asset:String(a.asset.id),tekst,adId};
}

// ── Kontekst ────────────────────────────────────────────────────────────────────────
export async function docs(s:any,d:OwnDeps):Promise<ResearchDocs>{
  const r=s.input.previous?.research;const ids=r?.documents??{};
  const read=async(id:any)=>{if(typeof id!=='string')return '';try{return await d.readAssetText(id,s.product_id);}catch{return '';}};
  return {facts:r?.key_facts??null,report:await read(ids.raport_asset_id),avatar:await read(ids.awatar_asset_id),offer:await read(ids.oferta_asset_id),beliefs:await read(ids.przekonania_asset_id)};
}
export async function adBrief(s:any,d:OwnDeps,researchDocs:ResearchDocs,warnings:string[]):Promise<{brief:AdBrief|null;key:string;facts:OwnFacts}>{
  const facts=await productFacts(s,d,warnings);const key=adBriefKey(s,facts);
  // Sesja agenta: bez briefu — agent czyta research sam; klucz zostaje kluczem wersji produktu i researchu.
  if(sessionFlow(s))return {brief:null,key,facts};
  const cached=await d.store.brief(s.product_id,key);if(cached)return {brief:cached,key,facts};
  await d.progress(s,0,'Przygotowuję brief reklamowy faktycznego produktu…');
  const r=await ask(s,d,factsFlow(s)?`ad-brief-${key}`:'ad-brief',{prompt:briefPrompt(creativeSelected(s),facts,researchDocs),schema:BRIEF_SCHEMA,
    images:[facts.photo_asset_id!],label:'Brief reklamowy SKU',parse:v=>BriefShape.parse(v)});
  if(isErr(r))throw new KnownToolError(`Nie powstał brief reklamowy. ${r.error}`);
  if(r.status!=='ready'||!r.selling||!r.internal)throw new KnownToolError(r.reason||'AI nie przygotowało materiału reklamowego.');
  const brief:AdBrief={selling:r.selling,internal:r.internal};
  await d.store.saveBrief(s.product_id,key,s.id,brief);return {brief,key,facts};
}
async function editCopy(s:any,d:OwnDeps,key:string,brief:AdBrief,copy:Copy,rawImage=false){
  const material=(await screensMaterial(s,d,[])).text;
  const r=await ask(s,d,key,{prompt:editorialPrompt(brief,copy,rawImage,s.input.previous?.brand,material,obietniceZOpinii(s)),schema:EDITORIAL_SCHEMA,label:'Redakcja reklamy',parse:v=>EditorialShape.parse(v)});
  if(isErr(r))throw new KnownToolError(`Redakcja nie powiodła się: ${r.error}`);
  if(!r.approved)throw new KnownToolError(`Reklama nie jest gotowa: ${r.reason||'Redaktor nie zatwierdził tekstów.'}`);
  try{assertVisibleCopy(r,rawImage);}catch(e){throw new KnownToolError(msg(e));}
  return r;
}
async function logoOf(s:any,d:OwnDeps){
  const brand=s.input.previous?.brand;
  for(const id of [brand?.logo_asset_id,brand?.logo_mark_asset_id]){if(typeof id!=='string')continue;try{const a=await d.assetInfo(id,s.product_id);if(IMAGE_MIME.test(a.mime_type))return a.id;}catch{}}
  return null;
}
/** Zdjęcie wybranego SKU, wgrane przez operatorkę albo wycięte z jednego z nich — nie zdjęcie konkurencji. */
async function ourPhoto(s:any,d:OwnDeps,id:string,sku:string[],depth=0):Promise<boolean>{
  if(sku.includes(id))return true;
  const a=await d.assetInfo(id,s.product_id).catch(()=>null);
  if(!a||!IMAGE_MIME.test(a.mime_type))return false;
  if(a.metadata?.own_photo||a.metadata?.manual_upload&&!a.metadata?.third_party)return true;
  if(a.metadata?.purpose!=='product'||depth>2)return false;
  for(const ref of a.metadata?.reference_asset_ids??[])if(await ourPhoto(s,d,ref,sku,depth+1))return true;
  return false;
}
/**
 * Zdjęcie produktu, opis wyglądu i sposób użycia — raz na produkt. Ręczny opis użycia wygrywa,
 * a zdjęcie wybrane lub wgrane przez operatorkę zostaje (AI opisuje wtedy tylko je). Bez ręcznego
 * wyboru produkt pochodzi wyłącznie z wybranego SKU AliExpress; opis spisany wcześniej z innego
 * zdjęcia (np. ze sklepu konkurencji albo poprzedniego SKU) powstaje od nowa.
 */
async function productFacts(s:any,d:OwnDeps,warnings:string[]):Promise<OwnFacts>{
  if(sessionFlow(s))return faktySesji(s,d);
  const current=factsFlow(s);
  if(current){const pinned=await d.store.sessionFacts(s.product_id,s.id);if(pinned)return pinned;}
  const pin=async(facts:import('./store').OwnFacts)=>{
    if(!current)return facts;
    await d.store.saveSessionFacts(s.product_id,s.id,facts);
    return (await d.store.sessionFacts(s.product_id,s.id))!;
  };
  const saved=await d.store.facts(s.product_id);
  const sku=await productPhotos(s,d);
  // Kolor wybrany do kreacji wygrywa z ręcznym zdjęciem produktu; jego opis nie zastępuje zapisanego dla produktu.
  const variant=creativeVariantOf(s);
  const ours=saved?.photo_asset_id&&await ourPhoto(s,d,saved.photo_asset_id,sku)?saved.photo_asset_id:null;
  if(!variant&&!current&&ours&&saved?.wyglad&&(saved.photo_manual||sku.includes(ours)))return saved;
  const chosen=saved?.photo_manual&&!variant?ours:null;
  // Środowisko przyjmuje najwyżej 8 obrazów w jednym pytaniu; definitywne zdjęcie SKU jest pierwsze.
  const photos=chosen?[chosen]:sku.slice(0,8);
  if(!photos.length)throw new KnownToolError('Brak zdjęć wybranego produktu AliExpress. Pobierz je ponownie w zakładce AliExpress albo wgraj zdjęcie produktu.');
  const selected=creativeSelected(s);
  const basis=factsBasis(selected,photos,!!chosen);const sourceKey=factsSourceKey(basis);
  if(current&&ours&&saved?.wyglad&&saved.source_key===sourceKey)return pin(saved);
  const name=current?String(selected?.details?.title||'produkt z AliExpress'):String(s.input.product?.name??'produkt');
  const prompt=factsPrompt(name,photos.length)+(current?`\n${supplierBlock(selected)}\nOpis wyglądu i konstrukcji spisz z obrazu 1, który rozstrzyga wariant. Pozostałe obrazy pomagają wyłącznie w detalach zgodnych z obrazem 1. Nie łącz części ani cech różnych wariantów. Opisz dokładnie otwarte przestrzenie, otwory i obrys; nie dopowiadaj zamkniętej powierzchni w pustym środku. Dane oferty służą ustaleniu fizycznego użycia, nie zgadywaniu wyglądu.`:'');
  const r=await ask(s,d,current?`fakty-produktu-${sourceKey}`:`fakty-produktu-${photos[0]}`,{prompt,schema:FACTS_SCHEMA,images:photos,label:'Zdjęcie i opis produktu',
    parse:v=>z.object({zdjecie:z.coerce.number().int(),wyglad:z.string(),uzycie:z.string()}).parse(v)});
  const base={uzycie_manual:!!saved?.uzycie_manual,photo_manual:!!chosen};
  if(isErr(r)){if(current)throw new KnownToolError(`Nie spisano wyglądu faktycznego SKU: ${r.error}`);warnings.push(`Nie spisano wyglądu produktu ze zdjęcia: ${r.error}`);return {...base,photo_asset_id:photos[0],wyglad:null,uzycie:saved?.uzycie??null};}
  if(current&&!r.wyglad.trim())throw new KnownToolError('Nie powstał opis wyglądu faktycznego SKU.');
  // Definitywne zdjęcie wybranego SKU wygrywa z galerią (ta bywa innym wariantem), jak w kopiach reklam.
  const definitive=!chosen&&photos[0]===selected?.selected_image_asset_id?photos[0]:null;
  const facts={...base,photo_asset_id:chosen??(current?photos[0]:definitive??photos[r.zdjecie-1]??photos[0]),wyglad:r.wyglad.trim(),uzycie:saved?.uzycie_manual?saved.uzycie:r.uzycie.trim(),...(current?{source_key:sourceKey,source_basis:basis}:{})};
  if(!variant)await d.store.saveFacts(s.product_id,facts);
  return pin(facts);
}
/**
 * Sesja agenta: bez pytania „Zdjęcie i opis produktu” — agent sam ogląda zdjęcia SKU. Produktem na
 * kreacjach jest zdjęcie wybrane/wgrane przez operatorkę albo definitywne zdjęcie wybranego SKU; opis wyglądu tylko ten zapisany
 * wcześniej dla dokładnie tego SKU i zdjęcia (bez nowego pytania), użycie — zapisane. Fakty są przypięte do sesji jak w łańcuchu.
 */
export async function faktySesji(s:any,d:OwnDeps):Promise<OwnFacts>{
  const pinned=await d.store.sessionFacts(s.product_id,s.id);if(pinned)return pinned;
  const saved=await d.store.facts(s.product_id);const sku=await productPhotos(s,d);
  const ours=saved?.photo_asset_id&&await ourPhoto(s,d,saved.photo_asset_id,sku)?saved.photo_asset_id:null;
  const chosen=saved?.photo_manual&&!creativeVariantOf(s)?ours:null;const photos=chosen?[chosen]:sku.slice(0,8);
  if(!photos.length)throw new KnownToolError('Brak zdjęć wybranego produktu AliExpress. Pobierz je ponownie w zakładce AliExpress albo wgraj zdjęcie produktu.');
  const basis=factsBasis(creativeSelected(s),photos,!!chosen);const sourceKey=factsSourceKey(basis);
  const facts:OwnFacts=ours&&saved?.wyglad&&saved.source_key===sourceKey?saved
    :{photo_asset_id:photos[0],wyglad:null,uzycie:saved?.uzycie_manual?saved.uzycie:null,uzycie_manual:!!saved?.uzycie_manual,photo_manual:!!chosen,source_key:sourceKey,source_basis:basis};
  await d.store.saveSessionFacts(s.product_id,s.id,facts);
  return (await d.store.sessionFacts(s.product_id,s.id))!;
}

// ── Pomysły ─────────────────────────────────────────────────────────────────────────
const ConceptShape=z.object({angle:z.string().default(''),slogan:z.string().min(1),copy_pl:z.record(z.any()).default({}),image_prompt:z.string().min(20),produkcja:z.string().optional()}).passthrough();
const QaShape=z.object({slogan:z.string().min(1),copy_pl:z.record(z.any()).default({}),image_prompt:z.string().min(20)});

const TestShape=z.object({co_rozumiem:z.string().default(''),jasny:z.boolean(),trafia:z.boolean(),sila:z.coerce.number().int().min(1).max(5),dlaczego:z.string().default(''),angielskie:z.array(z.string()).default([]),
  poprawka:z.object({slogan:z.string().optional(),copy_pl:z.record(z.any()).optional(),image_prompt:z.string().optional()}).nullish()});
type Copy={slogan:string;copy_pl:any;image_prompt:string};
const napisyKreacji=(c:Copy)=>{const n=napisyZPromptu(c.image_prompt);return n.length?n:[c.copy_pl?.headline,c.copy_pl?.hook,c.slogan].filter((x):x is string=>typeof x==='string'&&!!x.trim());};
/**
 * Test nagłówka „zimnym czytelnikiem” z jedną poprawką i ponownym testem poprawki. Poprawka
 * zostaje, gdy przeszła test albo jest mocniejsza od oryginału; inaczej zostaje oryginał z uwagą.
 */
async function testNaglowka(s:any,d:OwnDeps,i:number,o:{produkt:string;angle:string;fakty:unknown;copy:Copy}){
  const pytaj=(copy:Copy,key:string,ponowny=false)=>ask(s,d,key,{prompt:testNaglowkaPrompt({napisy:napisyKreacji(copy),produkt:o.produkt,angle:o.angle,fakty:o.fakty,copy,ponowny}),schema:SCHEMAT_TESTU_NAGLOWKA,label:'Test nagłówka',parse:v=>TestShape.parse(v)});
  const opis=(t:z.infer<typeof TestShape>,poprawiony:boolean,wczesniej?:string)=>({co_rozumiem:t.co_rozumiem,jasny:t.jasny,trafia:t.trafia,sila:t.sila,dlaczego:t.dlaczego,angielskie:t.angielskie,przeszedl:przechodziTest(t),poprawiony,...(wczesniej?{wczesniej}:{})});
  const first=await pytaj(o.copy,`naglowek-${i}`);
  if(isErr(first))return {copy:o.copy,test:null,warning:`Test nagłówka nie powiódł się: ${first.error}`};
  if(przechodziTest(first))return {copy:o.copy,test:opis(first,false),warning:null};
  const fix=first.poprawka;
  const next:Copy={slogan:fix?.slogan?.trim()||o.copy.slogan,copy_pl:{...(o.copy.copy_pl??{}),...(fix?.copy_pl??{})},image_prompt:(fix?.image_prompt?.trim().length??0)>=20?fix!.image_prompt!.trim():o.copy.image_prompt};
  if(!fix||JSON.stringify(next)===JSON.stringify(o.copy))return {copy:o.copy,test:opis(first,false),warning:`Nagłówek nie przeszedł testu: ${first.dlaczego}`};
  const second=await pytaj(next,`naglowek-${i}-ponowny`,true);
  if(isErr(second))return {copy:next,test:opis(first,true),warning:`Nagłówek poprawiono, ale ponowny test nie powiódł się: ${second.error}`};
  if(przechodziTest(second))return {copy:next,test:opis(second,true,first.co_rozumiem),warning:null};
  const lepsza=(second.jasny&&second.trafia&&!second.angielskie.length)||second.sila>first.sila;
  return lepsza?{copy:next,test:opis(second,true,first.co_rozumiem),warning:`Nagłówek po poprawce nadal słaby: ${second.dlaczego}`}
    :{copy:o.copy,test:opis(first,false),warning:`Nagłówek nie przeszedł testu: ${first.dlaczego}`};
}

type Wyglad={wzor:{ref:string;asset:string;adId:string;marka:string;zrodlo:'biblioteka'|'marka źródłowa';tekst:string|null}|null;styl:ReturnType<typeof kolejnyStyl>|null};
/**
 * Wygląd kolejnych kreacji z researchu: wzór układu na zmianę z biblioteki niszy (2) i z marki
 * źródłowej (1), bez powtórek w produkcie, a gdy wzorów brak — styl wizualny, którego produkt
 * miał najmniej. Kolejka zużywa się w trakcie zlecenia, więc w jednym zleceniu wzory się nie powtarzają.
 */
async function planWygladu(s:any,d:OwnDeps,job:ConceptsJob,ads:any[],existing:OwnConcept[]){
  const style=existing.map(c=>c.visual_style);let kolejka:Wzor[]=[];let lib=new Map<string,OwnInspiration>();
  if(job.inspire){
    const niche=await d.store.niche(s.product_id);const items=niche?await d.store.inspirations(niche.key):[];lib=new Map(items.map(i=>[i.id,i]));
    const adIds=ads.filter(a=>!/video/i.test(String(a.media_type??''))&&Array.isArray(a.media_asset_ids)&&a.media_asset_ids.length).map(a=>String(a.id));
    kolejka=kolejkaWzorow(items.map(i=>i.id),adIds,[...existing].reverse().map(c=>c.inspiration_ref));
  }
  return async(typ:string|null):Promise<Wyglad>=>{
    while(kolejka.length){
      const w=kolejka.shift()!;
      if(w.kind==='lib'){const i=lib.get(w.id)!;const asset=await d.store.inspirationAsset(s.product_id,s.id,i).catch(()=>null);
        if(asset)return {wzor:{ref:w.ref,asset,adId:i.ad_id,marka:i.brand_name,zrodlo:'biblioteka',tekst:i.title},styl:null};continue;}
      const ad=ads.find(a=>String(a.id)===w.id);
      for(const id of ad?.media_asset_ids??[]){const a=await d.assetInfo(id,s.product_id).catch(()=>null);
        if(a&&IMAGE_MIME.test(a.mime_type))return {wzor:{ref:w.ref,asset:a.id,adId:w.id,marka:String(ad.brand?.name??'marka źródłowa'),zrodlo:'marka źródłowa',tekst:ad.title??null},styl:null};}
    }
    const styl=kolejnyStyl(style,typ);style.push(styl.id);return {wzor:null,styl};
  };
}

/**
 * Przygotowanie zlecenia pomysłów — wspólne dla łańcucha i sesji agenta (own/session.ts): walidacja, research, brief SKU,
 * screeny, seria, wykluczenia, plan wyglądu i wybrany angle.
 */
export async function prepareConcepts(s:any,d:OwnDeps,job:ConceptsJob,warnings:string[]){
  let product=String(s.input.product?.name??'produkt');
  const idea=job.source==='idea'?(job.idea??'').trim():'';
  if(job.source==='idea'&&idea.length<10)throw new KnownToolError('Napisz pomysł pełnym zdaniem — z trzech słów nie da się zrobić reklamy.');
  if(job.medium!=='obraz'&&job.source!=='format')throw new KnownToolError('Scenariusz wideo i plan karuzeli powstają z formatu biblioteki — wybierz „Format z biblioteki”.');
  const tryb=job.seria?.tryb;
  if(tryb==='odwzorowanie'&&job.source!=='pattern')throw new KnownToolError('Seria „odwzorowanie” powstaje z reklam marki źródłowej.');
  if(tryb&&tryb!=='odwzorowanie'&&job.source!=='format')throw new KnownToolError('Seria wariacji albo nowych angle powstaje z formatu biblioteki.');
  const ads:any[]=Array.isArray(s.input.previous?.ads?.ads)?s.input.previous.ads.ads:[];
  const patterns=job.source==='pattern'?job.pattern_ad_ids.map(id=>ads.find(a=>String(a.id)===id)).filter(Boolean):[];
  if(job.source==='pattern'&&!patterns.length)throw new KnownToolError('Zaznacz co najmniej jedną reklamę konkurencji jako wzorzec.');
  if(job.source==='link'&&!job.link&&!job.z_kreacji)throw new KnownToolError('Wklej link do reklamy, którą kopiujemy.');
  if(job.z_kreacji?.product_id===s.product_id)throw new KnownToolError('Ta kreacja jest już w tym produkcie — użyj „Podobne”.');
  let parent:{c:OwnCreative;concept:OwnConcept}|null=null;
  if(job.seria?.parent_creative_id){
    const c=await d.store.creative(job.seria.parent_creative_id,s.product_id);const concept=c&&await d.store.concept(c.concept_id,s.product_id);
    if(!c||c.status!=='done'||!c.asset_id||!concept)throw new KnownToolError('Kreacja wyjściowa musi być gotowa.');
    parent={c,concept};
  }
  if(tryb)try{sprawdzTryb(tryb,patterns.length,!!parent);}catch(e){throw new KnownToolError(msg(e));}
  // Postęp od pierwszej chwili: planowanie i pisanie pomysłów trwa kilka minut, a bez komunikatu wygląda jak przestój.
  await d.progress(s,0,'Czytam research i planuję pomysły…');
  const researchDocs=await docs(s,d);
  const brak=brakDoGenerowania({result_markdown:researchDocs.report,avatar_markdown:researchDocs.avatar,offer_brief_markdown:researchDocs.offer,beliefs_markdown:researchDocs.beliefs});
  if(brak)throw new KnownToolError(brak.replace('na jego karcie','w zakładce Research'));
  const adContext=briefFlow(s)?await adBrief(s,d,researchDocs,warnings):null;
  if(adContext?.brief)product=adContext.brief.selling.product_name;
  const ekrany=await screensMaterial(s,d,warnings);
  const system=[adContext?adSystem(s.input.previous?.brand,adContext.brief,await d.store.setting('hook_strategy'),obietniceZOpinii(s)):conceptSystem(s.input.previous?.brand,researchDocs,await d.store.setting('hook_strategy')),ekrany.text].filter(Boolean).join('\n\n');
  let seria:OwnSeries|null=null;let dowody:any[]=[];
  if(tryb){
    // Dowody to liczby zwycięzców (dla wariacji — tej kreacji), nie wyjaśnienie, dlaczego zadziałały.
    const ev=await d.store.evidence(s.product_id);
    dowody=ev.wyniki.filter(w=>w.spelnia&&(!parent||w.creative_id===parent.c.id)).map(w=>({kreacja:w.numer??null,reklama:w.nazwa,okno:`${w.okno_od} – ${w.okno_do}`,zakupy:w.zakupy,cpa:w.cpa,roas:w.roas,waluta:w.waluta}));
    seria=await d.store.addSeries(s.product_id,s.id,{tryb,medium:job.medium,format_id:job.format_id??null,parent_creative_id:parent?.c.id??null,dowody,
      cel:job.cel??(tryb==='odwzorowanie'?'Zachowaj angle i układ reklamy źródłowej.':tryb==='wariacje'?'Zachowaj argument, zmień format i sposób pokazania produktu.':'Nowe angle i nowe wykonania z researchu.')});
  }
  const cel=seria?.cel??job.cel;
  const kontekst=parent?`KREACJA WYJŚCIOWA (obraz w załączniku): ${JSON.stringify({angle:parent.concept.angle,prompt:parent.concept.image_prompt,copy:parent.concept.copy_pl})}`:'';
  const existing=await d.store.concepts(s.product_id,sessionMarketId(s));
  // Wszystkie dotychczasowe nagłówki produktu (najnowsze 40), nie tylko z bieżącego briefu: nowy research
  // nie może czyścić listy wykluczeń, bo wtedy kolejne kreacje powtarzają ten sam nagłówek.
  const exclusions=existing.slice(0,40).map(c=>({slogan:c.slogan,angle:c.angle}));
  const usedTypes=existing.map(c=>c.typ??'').filter(Boolean);
  const count=idea?1:job.source==='pattern'?Math.min(job.count,patterns.length*5):job.count;
  const wyglad=job.source==='research'&&job.medium==='obraz'?await planWygladu(s,d,job,ads,existing):null;
  // Szybciej niż pomysł po pomyśle: najpierw po kolei przydzielamy każdemu pomysłowi
  // typ konceptu, wzór układu albo styl (tanie kroki), potem liczymy pomysły równolegle, a zapisujemy po kolei.
  const exclText=exclusions.length?exclusions.map(e=>`- "${e.slogan}" (angle: ${e.angle})`).join('\n'):'(brak — to pierwszy pomysł)';
  // Pomysły jednej paczki liczą się równolegle i nie widzą siebie nawzajem — bez tego wszystkie brały te same
  // 2–3 korzyści z researchu. Najpierw rozdzielamy różne argumenty, potem każdy pomysł dostaje swój.
  // Angle wybrany przez operatorkę: każdy pomysł serii dostaje ten sam angle (różnią się typem, sceną i wykonaniem).
  const wybrany=job.angle_id?await d.store.angle(job.angle_id,s.product_id):null;
  if(job.angle_id&&!wybrany)throw new KnownToolError('Nie ma już tego angle\'a — wybierz inny albo zaproponuj nowe.');
  const angleText=wybrany?`„${wybrany.nazwa}” — ból klienta: ${wybrany.bol} Co mu dajemy: ${wybrany.obietnica}${wybrany.hook?` Przykładowy hak (tylko żeby zrozumieć ton — NIE kopiuj go jako nagłówka): „${wybrany.hook}”.`:''}${wybrany.dla_kogo?` Dla kogo: ${wybrany.dla_kogo}.`:''}`:null;
  return {job,product,idea,tryb,patterns,parent,researchDocs,adContext,system,seria,dowody,cel,kontekst,exclusions,usedTypes,count,wyglad,exclText,wybrany,angleText};
}
export type ConceptsPrep=Awaited<ReturnType<typeof prepareConcepts>>;
export type ConceptPlan={i:number;typ:string|null;images:string[];pattern:any;patternAsset:string|null;patternAdId:string|null;inspirationRef:string|null;visualStyle:string|null;polecenie:string};
/** Plan kolejnych pomysłów: typ konceptu, wzór układu albo styl i polecenie — tanie kroki po kolei, bez modelu. */
export async function planConcepts(s:any,d:OwnDeps,p:ConceptsPrep,argumenty:string[],warnings:string[]){
  const {job,product,idea,patterns,exclText,usedTypes,wyglad,angleText,adContext,cel,count}=p;
  const zKreacji=job.source==='link'&&job.z_kreacji?await wzorZKreacji(s,d,job.z_kreacji):null;
  const zLinku=job.source==='link'&&!zKreacji?await wzorZLinku(s,d,job.link!):null;
  const plans:ConceptPlan[]=[];
  for(let i=0;i<count;i++){
    const p:ConceptPlan={i,typ:null,images:[],pattern:null,patternAsset:null,patternAdId:null,inspirationRef:null,visualStyle:null,polecenie:''};
    if(idea)p.polecenie=polecenieZWlasnegoPomyslu({produkt:product,aspect:job.aspect,wykluczenia:exclText,pomysl:idea});
    else if(zKreacji){
      p.images=[zKreacji.asset];p.patternAsset=zKreacji.asset;p.inspirationRef=zKreacji.ref;
      p.polecenie=polecenieZWygladuKreacji({produkt:product,aspect:job.aspect,wykluczenia:exclText,wersja:i+1});
    }
    else if(zLinku){
      // Kopia prawie 1:1 reklamy z linku: ten sam układ i kąt, nasz produkt, marka i polskie słowa; kolejne warianty różnią się nagłówkiem i sceną.
      p.images=[zLinku.asset];p.patternAsset=zLinku.asset;p.patternAdId=zLinku.adId;p.inspirationRef=`link:${zLinku.adId??'obraz'}`;
      p.polecenie=polecenieZeWzorca({produkt:product,aspect:job.aspect,wykluczenia:exclText,wzorzec:{url:'(obraz w załączniku)',tekst:zLinku.tekst}})
        +(i>0?`\n\nTo wariant ${i+1} tej samej kopii: zachowaj układ i kąt, ale napisz inny nagłówek i pokaż inną scenę niż poprzednie warianty.`:'');
    }
    else if(job.source==='pattern'){
      p.pattern=patterns[i%patterns.length];
      for(const id of p.pattern.media_asset_ids??[]){try{const a=await d.assetInfo(id,s.product_id);if(IMAGE_MIME.test(a.mime_type)){p.patternAsset=a.id;break;}}catch{}}
      if(!p.patternAsset){warnings.push(`Reklama ${p.pattern.id} nie ma pobranego obrazu do wzorca.`);continue;}
      p.images=[p.patternAsset];
      p.polecenie=polecenieZeWzorca({produkt:product,aspect:job.aspect,wykluczenia:exclText,wzorzec:{url:'(obraz w załączniku)',tekst:[p.pattern.title,p.pattern.text].filter(Boolean).join(' — ')||null}})
        // Kilka wersji tej samej reklamy-wzoru („Więcej wersji” przy kopii): każda kolejna z innym nagłówkiem i sceną.
        +(i>=patterns.length?`\n\nTo wersja ${Math.floor(i/patterns.length)+1} tej samej reklamy-wzoru: zachowaj układ i kąt, ale napisz inny nagłówek i pokaż inną scenę niż poprzednie wersje.`:'');
    }else if(job.source!=='format'&&s.input.options?.own_portfolio_policy===PORTFOLIO_POLICY){
      p.typ='portfolio';
      p.polecenie=`Zaplanuj argument i wykonanie tej pozycji W RAMACH CAŁEJ SERII przed renderem. Produkt: ${product}; kadr: ${job.aspect}. ${angleText?`Wybrany angle: ${angleText}`:'Argumenty wybierz z researchu; dobry argument może mieć różne oprawy.'} Dotychczasowe pomysły (unikaj przypadkowych duplikatów):\n${exclText}`;
      // References remain available as optional inspiration, never force every slot back to the same scene.
      const w=wyglad?await wyglad(null):{wzor:null,styl:null};
      if(w.wzor){p.images=[w.wzor.asset];p.inspirationRef=w.wzor.ref;}
    }else if(job.source!=='format'){
      // Czarny charakter: połowa pozycji o przyczynie problemu, produkt na zmianę mały albo wcale.
      const problem=pozycjaProblemu(usedTypes.length-i,i);const problemyDotad=usedTypes.filter(jestProblem).length;
      p.typ=problem?(problemyDotad%2===1?TYP_PROBLEM_BEZ_PRODUKTU:TYP_PROBLEM):kolejnyTyp(usedTypes);usedTypes.push(p.typ);
      const w=wyglad?await wyglad(p.typ):{wzor:null,styl:null};
      if(w.wzor){p.images=[w.wzor.asset];p.patternAsset=w.wzor.asset;p.patternAdId=w.wzor.adId;p.inspirationRef=w.wzor.ref;}
      if(w.styl)p.visualStyle=w.styl.id;
      p.polecenie=[polecenieZResearchu({produkt:product,aspect:job.aspect,wykluczenia:exclText,typ:p.typ as typeof TYPY_KONCEPTOW[number],argument:angleText??argumenty[i%Math.max(1,argumenty.length)]??null,wybranyAngle:!!angleText,stylNaglowka:angleText?STYLE_NAGLOWKOW[i%STYLE_NAGLOWKOW.length]:null}),blokWygladu({wzor:w.wzor,styl:w.styl}),jestProblem(p.typ)?blokProblemu(p.typ===TYP_PROBLEM_BEZ_PRODUKTU):''].filter(Boolean).join('\n\n');
    }
    if(s.own_edit&&adContext){
      const base=s.own_edit.concept as OwnConcept;
      if(base.brief_key!==adContext.key||base.editorial?.approved!==true)throw new KnownToolError('Najpierw zregeneruj tę kreację z aktualnego researchu.');
      const mode=s.own_edit.mode as keyof typeof TRYBY_WARIACJI|undefined;
      p.polecenie+=`\nKREACJA WYJŚCIOWA (zatwierdzona dla tego SKU): ${JSON.stringify({angle:base.angle,copy_pl:base.copy_pl,image_prompt:base.image_prompt})}`;
      if(mode)p.polecenie+=`\nBEZ ZMIAN: ${TRYBY_WARIACJI[mode].zostaje}. ZMIENIA SIĘ: ${TRYBY_WARIACJI[mode].zmienia}.`;
      p.images.push(s.own_edit.creative.asset_id);
      if(mode!=='inna_grafika')p.patternAsset=s.own_edit.creative.asset_id;
    }
    if(cel&&job.source!=='format')p.polecenie+=`\nCEL KREACJI: ${cel}`;
    plans.push(p);
  }
  return plans;
}
async function runConcepts(s:any,d:OwnDeps,job:ConceptsJob,warnings:string[]){
  const p=await prepareConcepts(s,d,job,warnings);
  const {product,idea,tryb,parent,researchDocs,adContext,system,seria,dowody,cel,kontekst,exclusions,usedTypes,count,exclText,wybrany}=p;
  const created:string[]=[];
  let argumenty:string[]=[];
  if(job.source==='research'&&!idea&&count>1&&!wybrany){
    const r=await ask(s,d,'argumenty',{prompt:`${system}\n\nPodaj ${count} RÓŻNYCH głównych argumentów reklamowych dla „${product}” z researchu powyżej. Każdy to inny ból albo pragnienie klienta, które produkt rozwiązuje (np. włosy wypadają, skóra ściąga po prysznicu, zapach chloru) — nie ta sama korzyść innymi słowami. NIE „czy to w ogóle działa”, NIE testy, dowody ani uczciwość marki. Unikaj już użytych kątów:\n${exclText}\nKażdy argument: jedno zdanie po polsku. Zwróć JSON {"argumenty":["…"]}.`,
      schema:{type:'object',required:adContext?['status','reason','argumenty']:['argumenty'],properties:{status:{type:'string',enum:['ready','refused']},reason:{type:'string'},argumenty:{type:'array',items:{type:'string'}}}},label:'Argumenty pomysłów',
      parse:v=>{if(adContext&&v?.status!=='ready')throw new Odmowa(String(v?.reason??'AI nie przygotowało argumentów.'));return z.object({argumenty:z.array(z.string().trim().min(5).max(400)).min(1)}).parse(v).argumenty;}});
    if(isErr(r)){if(adContext)throw new KnownToolError(`Nie powstały argumenty reklamowe. ${r.error}`);warnings.push(`Nie rozdzielono argumentów między pomysły: ${r.error}`);}else argumenty=r;
  }
  const plans=await planConcepts(s,d,p,argumenty,warnings);
  const qaPrompt=(c:Copy,zastrzezenia:string[]=[])=>`${CREATIVE_PL_QA}\n${ZASADA_DOWODOW}\nUsuń z copy i z tekstów w cudzysłowie w image_prompt każde zastrzeżenie albo meta-komentarz o obietnicach, leczeniu, testach, dowodach i ograniczeniach — zastąp je zdaniem, które sprzedaje (problem klienta → produkt).${zastrzezenia.length?` TE TEKSTY MAJĄ ZNIKNĄĆ albo zostać przepisane na sprzedażowe: ${zastrzezenia.map(t=>`„${t}”`).join(', ')}.`:''}\nPopraw polszczyznę, zachowaj sens i ton. Każdy tekst przeznaczony na grafikę (w cudzysłowie w image_prompt i w copy_pl) ma być po polsku — angielski napis zamień na polski. Zwróć wyłącznie JSON zgodny ze schematem:\n${JSON.stringify(SCHEMAT_POLSZCZYZNY)}\n\n${JSON.stringify(c)}`;
  const runQa=(c:Copy,key:string,zastrzezenia:string[]=[])=>ask(s,d,key,{prompt:qaPrompt(c,zastrzezenia),schema:SCHEMAT_POLSZCZYZNY,label:'Kontrola polszczyzny',parse:v=>QaShape.parse(v)});
  let ready=0;
  // Dobór formatu korzysta z formatów już użytych w tym zleceniu, więc pomysły z biblioteki formatów liczymy po kolei.
  await d.progress(s,0,`Piszę pomysły: 0/${plans.length} gotowe (kilka naraz, każdy z kontrolą nagłówka i polszczyzny)`);
  const drafts=await pool(plans,job.source==='format'?1:OWN_PARALLEL,async plan=>{
    const {i}=plan;let {typ,images,polecenie}=plan;let formatId:string|null=null;let uzasadnienie:any=null;
    if(job.source==='format'){
      images=parent?[parent.c.asset_id!]:[];
      const wybor=await ask(s,d,`format-${i}`,{prompt:`${system}\nCEL: ${cel??'Nowe angle i nowe wykonania z researchu.'}\n${kontekst}\n${promptDoboru(job.medium,usedTypes,job.format_id)}`,schema:SCHEMAT_FORMATU,images,label:'Dobór formatu kreacji',
        parse:v=>{const w=v as Wybor;if(job.format_id&&!String(w?.id??'').trim()&&String(w?.powod??'').trim())throw new Odmowa(`AI nie użyło wybranego formatu: ${String(w.powod).trim().slice(0,400)}`);return odczytajWybor(w,job.medium,job.format_id);}});
      if(isErr(wybor)){warnings.push(`Pomysł ${i+1}: ${wybor.error}`);return null;}
      formatId=wybor.id;typ=wybor.id;usedTypes.push(wybor.id);uzasadnienie={powod:wybor.powod,warunki:wybor.warunki,zrodla:wybor.zrodla};
      polecenie=polecenieZFormatu({produkt:product,aspect:job.aspect,wykluczenia:exclText,wybor,cel,tryb:tryb==='wariacje'?'wariacje':'nowe',kontekst,dowody});
    }
    if(adContext){images=[adContext.facts.photo_asset_id!,...images.filter(id=>id!==adContext.facts.photo_asset_id)].slice(0,8);polecenie=`ROLE OBRAZÓW: obraz 1 to faktyczny produkt SKU. Dalsze obrazy są WYŁĄCZNIE inspiracją kompozycją, nie produktem.\n${polecenie}`;}
    const conceptSchema=adContext?{...SCHEMAT_KONCEPTU,required:[...SCHEMAT_KONCEPTU.required,'status','reason'],properties:{...SCHEMAT_KONCEPTU.properties,status:{type:'string',enum:['ready','refused']},reason:{type:'string'}}}:SCHEMAT_KONCEPTU;
    const raw=await ask(s,d,`concept-${i}`,{prompt:`${system}\n\n${polecenie}\n\nZwróć wyłącznie JSON zgodny ze schematem:\n${JSON.stringify(conceptSchema)}`,schema:conceptSchema,images,label:`Pomysł reklamy: ${product}`,parse:v=>{if(adContext&&v?.status!=='ready')throw new Odmowa(String(v?.reason??'AI nie napisało reklamy.'));odmowaPomyslu(v);return ConceptShape.parse(v);}});
    if(isErr(raw)){warnings.push(`Pomysł ${i+1}: ${raw.error}`);return null;}
    if(formatId==='raw-image-ad'){const t=raw.copy_pl?.primary_text;if(typeof t!=='string'||t.trim().split(/\s+/).length<500){warnings.push('Raw Image Ad nie zawiera pełnej historii opartej na źródłach.');return null;}}
    let copy:Copy={slogan:raw.slogan,copy_pl:raw.copy_pl,image_prompt:raw.image_prompt};const uwagi:string[]=[];let naglowek:any=null;let editorial:any=null;
    if(adContext){
      try{const edited=await editCopy(s,d,`editorial-${i}`,adContext.brief!,copy,formatId==='raw-image-ad');copy=edited;editorial={approved:true,reason:edited.reason};}
      catch(e){if(!(e instanceof KnownToolError))throw e;warnings.push(`Pomysł ${i+1}: ${msg(e)}`);return null;}
    }
    if(!adContext&&formatId!=='raw-image-ad'){
      // Nagłówek to hak: z samych napisów ma być jasne, o co chodzi (pomysł operatorki zostaje jej słowami).
      // Test nagłówka i kontrola polszczyzny biegną naraz; gdy test przepisze nagłówek, polszczyznę sprawdzamy jeszcze raz.
      const needsTest=job.medium==='obraz'&&!idea;
      const [t,qa]=await Promise.all([needsTest?testNaglowka(s,d,i,{produkt:product,angle:String(raw.angle??''),fakty:researchDocs.facts,copy}):Promise.resolve(null),runQa(copy,`qa-${i}`)]);
      let polished=qa;
      if(t){naglowek=t.test;if(t.warning)uwagi.push(t.warning);if(t.copy!==copy){copy=t.copy;polished=await runQa(copy,`qa-${i}-po-naglowku`);}}
      if(isErr(polished))uwagi.push(`Kontrola polszczyzny nie powiodła się: ${polished.error}. Zachowano oryginalny tekst.`);else copy=polished;
    }
    // Twarda blokada zastrzeżeń („bez obietnic leczenia”, „brak testów tego modelu” na kreacjach):
    // jedna dodatkowa poprawka z listą złych tekstów; jeśli dalej są — pomysł odpada i nie jest rysowany.
    let zle=adContext?[]:zastrzezeniaWTekstach(copy);
    if(zle.length){const again=await runQa(copy,`qa-${i}-zastrzezenia`,zle);if(!isErr(again)){copy=again;zle=zastrzezeniaWTekstach(copy);}}
    if(zle.length){warnings.push(`Pomysł ${i+1} pominięty: AI dopisywało zastrzeżenia zamiast sprzedawać (${zle.slice(0,2).map(t=>`„${t}”`).join(', ')}).`);return null;}
    await d.progress(s,++ready,`Pomysły: ${ready}/${plans.length} gotowe`);
    return {plan,raw,copy,typ,formatId,uzasadnienie,naglowek,editorial,warning:uwagi.length?uwagi.join(' '):null};
  });
  for(const draft of drafts){
    if(!draft)continue;const {plan,raw,copy,typ,formatId,uzasadnienie,naglowek,editorial,warning}=draft;
    const slogan=adContext?copy.slogan:uporzadkujTekstReklamy(copy.slogan);const angle=String(raw.angle??'').trim();
    const saved=await d.store.addConcept(s.product_id,s.id,conceptFields(conceptBase(s,p),plan,{typ,formatId,uzasadnienie,angle,slogan,copy_pl:adContext?copy.copy_pl:uporzadkujGleboko(copy.copy_pl??{}),image_prompt:copy.image_prompt,
      produkcja:raw.produkcja?String(raw.produkcja):null,warning,naglowek,editorial,visible_text:adContext?(copy as z.infer<typeof EditorialShape>).visible_text:null}),stepKey(s,`concept-${plan.i}`));
    exclusions.push({slogan,angle});created.push(saved.id);
  }
  assertConceptsCreated(created,count,warnings);
  const r=job.render&&job.medium==='obraz'&&created.length?await renderConcepts(s,d,created,warnings):null;
  return conceptsResult(job,created,count,r,seria?.id??null);
}
/** Zero pomysłów to błąd z powodem, nie „Gotowe”: zlecenie nie może skończyć się po cichu bez wyniku. */
export function assertConceptsCreated(created:string[],count:number,warnings:string[]){
  if(!created.length&&count>0)throw new KnownToolError(`Nie powstał żaden pomysł. ${[...new Set(warnings.map(w=>w.replace(/^Pomysł \d+: /,'')))].slice(0,2).join(' ')}`.trim().slice(0,900));
}
/** Wynik zlecenia pomysłów w kształcie, który czyta panel (łańcuch i sesja agenta). */
export function conceptsResult(job:Pick<ConceptsJob,'medium'|'render'>,created:string[],count:number,render:{done:number;total:number}|null,seriesId:string|null){
  const what=job.medium==='wideo'?['scenariusz','scenariuszy']:job.medium==='karuzela'?['plan karuzeli','planów karuzel']:['pomysł','pomysłów'];
  let summary=`Powstało ${created.length} ${created.length===1?what[0]:what[1]}.`;const rendered=render?.done??0;
  if(render)summary+=` Narysowano ${render.done} z ${render.total} kreacji.`;
  return {summary,concepts_created:created.length,concept_ids:created,rendered,incomplete:created.length<count||(job.render&&job.medium==='obraz'&&rendered<created.length),series_id:seriesId};
}
/** Stałe pola pomysłu zlecenia (źródło, seria, rodzic, klucz briefu) — zapisywalne w planie sesji agenta. */
export type ConceptBase={job:ConceptsJob;seriaId:string|null;parentId:string|null;briefKey:string|null};
export const conceptBase=(s:any,p:ConceptsPrep):ConceptBase=>({job:p.job,seriaId:p.seria?.id??null,parentId:p.parent?.c.id??s.own_edit?.creative.id??null,briefKey:p.adContext?.key??null});
/** Rekord pomysłu dla own_concepts — ten sam kształt z łańcucha i z sesji agenta. */
export function conceptFields(b:ConceptBase,plan:ConceptPlan,o:{typ:string|null;formatId:string|null;uzasadnienie:any;angle:string;slogan:string;copy_pl:any;image_prompt:string;produkcja:string|null;warning:string|null;naglowek:any;editorial:any;visible_text:string[]|null}){
  return {source:b.job.source==='link'?'pattern':b.job.source,typ:o.typ,format_id:o.formatId,angle:o.angle,slogan:o.slogan,copy_pl:o.copy_pl,image_prompt:o.image_prompt,
    produkcja:o.produkcja,pattern_asset_id:plan.patternAsset,pattern_ad_id:plan.pattern?String(plan.pattern.id):plan.patternAdId,aspect:b.job.aspect,warning:o.warning,
    seria_id:b.seriaId,medium:b.job.medium,format_uzasadnienie:o.uzasadnienie,parent_creative_id:b.parentId,
    inspiration_ref:plan.inspirationRef??(plan.pattern?`ad:${plan.pattern.id}`:null),visual_style:plan.visualStyle,naglowek_test:o.naglowek,brief_key:b.briefKey,editorial:o.editorial,visible_text:o.visible_text};
}

// ── Biblioteka inspiracji ───────────────────────────────────────────────────────────
const NiszaShape=z.object({niche_ids:z.array(z.coerce.string()).default([]),niche_name:z.string().trim().min(1),queries:z.array(z.string()).default([])});
/**
 * „Dobierz inspiracje z GetHookd”: nisza produktu (AI dobiera ją raz; operatorka może zmienić),
 * potem do trzech płatnych wyszukiwań najskuteczniejszych reklam niszy (najwyżej 2 na markę)
 * i zapis zdjęciowych reklam do wspólnej biblioteki niszy. Gdy biblioteka jest już pełna,
 * nic nie kupujemy — chyba że operatorka prosi o więcej.
 */
async function runInspirations(s:any,d:OwnDeps,job:Extract<OwnJob,{job:'inspirations'}>,warnings:string[]){
  await d.progress(s,1,'Nisze GetHookd');
  const raw=await tool(s,d,'gethookd_niches',{});
  if(isErr(raw))warnings.push(`Lista nisz GetHookd jest niedostępna: ${raw.error}`);
  const nisze=raw&&!isErr(raw)?splaszczNisze(raw.data??raw):[];
  const saved=await d.store.niche(s.product_id);let niche:OwnNiche;
  if(job.niche_id){
    const ids=job.niche_id.split(',');const names=ids.map(id=>nisze.find(n=>n.id===id)?.name).filter(Boolean);
    if(nisze.length&&names.length!==ids.length)throw new KnownToolError('Nie ma takiej niszy w GetHookd. Wybierz niszę z listy.');
    niche={key:kluczNiszy(ids,''),name:names.join(', ')||`Nisza ${job.niche_id}`,queries:saved?.queries??[]};
  }else if(saved)niche=saved;
  else{
    await d.progress(s,2,'Dobieram niszę produktu');
    const r=await ask(s,d,'nisza',{prompt:polecenieNiszy({produkt:String(s.input.product?.name??'produkt'),fakty:s.input.previous?.research?.key_facts,nisze}),schema:SCHEMAT_NISZY,label:'Nisza produktu',parse:v=>NiszaShape.parse(v)});
    if(isErr(r))throw new KnownToolError(r.error);
    const ids=r.niche_ids.filter(id=>nisze.some(n=>n.id===id)).slice(0,2);
    const name=ids.length?ids.map(id=>nisze.find(n=>n.id===id)!.name).join(', '):r.niche_name.slice(0,80);
    niche={key:kluczNiszy(ids,r.niche_name),name:r.niche_name.trim().slice(0,80)||name,queries:r.queries.map(q=>q.trim().slice(0,60)).filter(Boolean).slice(0,2)};
    if(!niche.key)throw new KnownToolError('Nie udało się dobrać niszy produktu. Wybierz ją ręcznie.');
  }
  await d.store.saveNiche(s.product_id,niche);
  const before=await d.store.inspirations(niche.key);
  if(before.length>=12&&!job.more)return {summary:`Biblioteka niszy „${niche.name}” ma już ${before.length} reklam — nowe kreacje z researchu biorą z niej układy.`,niche,inspirations:before.length,added:0};
  const ids=niche.key.startsWith('q:')?'':niche.key;const q=niche.queries[0];const start=before.length?2:1;
  const plan:Record<string,any>[]=(ids?[{niche:ids,page:start},...(q?[{niche:ids,query:q,page:start}]:[]),{niche:ids,page:start+1}]
    :niche.queries.map(query=>({query,page:start})).concat(q?[{query:q,page:start+1}]:[])).slice(0,3);
  if(!plan.length)throw new KnownToolError('Nisza nie ma identyfikatora GetHookd ani frazy do wyszukania. Wybierz niszę z listy.');
  const found:any[]=[];let picked:ReturnType<typeof wybierzInspiracje>=[];
  for(const [i,args] of plan.entries()){
    await d.progress(s,3+i,`Szukam reklam niszy „${niche.name}” (${i+1}/${plan.length})`);
    const r=await tool(s,d,'inspiration_search',{...args,limit:15});
    if(isErr(r)){warnings.push(`Wyszukiwanie ${i+1}: ${r.error}`);if(/rezerwy GetHookd/i.test(r.error))break;continue;}
    found.push(...(Array.isArray(r?.data)?r.data:[]));picked=wybierzInspiracje(found,before);
    if(picked.length>=24)break;
  }
  const items:(ReturnType<typeof wybierzInspiracje>[number]&{asset_id:string})[]=[];
  for(const [i,item] of picked.entries()){
    await d.progress(s,10+i,`Zapisuję reklamę ${i+1}/${picked.length}: ${item.brand_name}`.slice(0,200));
    try{const a=await d.toolCall(s,'archive_media',{url:item.media_url,name:`inspiracja-${item.ad_id}`});if(a?.asset?.id&&IMAGE_MIME.test(String(a.asset.mime_type)))items.push({...item,asset_id:a.asset.id});}
    catch(e){if(e instanceof StoppedSignal||budgetSpent(e))throw e;}
  }
  if(picked.length>items.length)warnings.push(`Nie pobrano obrazu ${picked.length-items.length} reklam — pominięto je.`);
  const added=await d.store.saveInspirations(niche.key,niche.name,s.id,items);const total=before.length+added;
  return {summary:added?`Do biblioteki niszy „${niche.name}” dodano ${added} reklam ${new Set(items.map(x=>x.brand_name)).size} marek. Razem: ${total}.`:`Nie znaleziono nowych zdjęciowych reklam w niszy „${niche.name}”. W bibliotece: ${total}.`,niche,inspirations:total,added};
}

// ── Zasady produktu: sprawdzenie i render od nowa ───────────────────────────────────
export async function activeRules(s:any,d:OwnDeps){
  const rules=(await d.store.rules(s.product_id,true)).map(r=>({id:r.id,numer:r.numer,tresc:r.tresc,kiedy:r.kiedy}));
  if(!rules.length)throw new KnownToolError('Ten produkt nie ma jeszcze żadnej zasady. Dodaj pierwszą.');
  return rules;
}
/** Gotowe kreacje-obrazy; oznaczonych do reklam nie ruszamy — chyba że zaznaczono je wprost albo „także oznaczone”. */
export async function rulesTargets(s:any,d:OwnDeps,ids:string[]|undefined,includeForAds:boolean){
  const media=new Map((await d.store.concepts(s.product_id,sessionMarketId(s))).map(c=>[c.id,c.medium]));
  const all=(await d.store.creatives(s.product_id,sessionMarketId(s))).filter(c=>c.status==='done'&&c.asset_id&&media.get(c.concept_id)!=='wideo');
  const list=ids?all.filter(c=>ids.includes(c.id)):all.filter(c=>includeForAds||!c.for_ads);
  if(!list.length)throw new KnownToolError('Nie ma gotowych kreacji do sprawdzenia.');
  return list;
}
/** Ocena każdej kreacji pod zasady; zwraca kreacje, które którąś łamią. */
async function checkRules(s:any,d:OwnDeps,list:OwnCreative[],rules:Zasada[],warnings:string[]){
  const broken:string[]=[];
  for(const [i,c] of list.entries()){
    await d.progress(s,i+1,`Sprawdzanie zasad ${i+1}/${list.length}`);
    const r=await ask(s,d,`zasady-${c.id}-${c.asset_id}`,{prompt:promptSprawdzenia(rules),images:[c.asset_id!],label:'Sprawdzenie zasad kreacji',parse:v=>{const o=odczytajOceny(JSON.stringify(v),rules);if(!o)throw new Error('kształt');return o;}});
    if(isErr(r)){warnings.push(`Kreacja ${c.numer}: ${r.error}`);continue;}
    const doPoprawy=r.some(o=>o.zlamana);if(doPoprawy)broken.push(c.id);
    await d.store.updateCreative(c.id,{rules_result:{zasady:r,do_poprawy:doPoprawy,sprawdzono_at:new Date().toISOString()}});
  }
  return broken;
}
/**
 * Render od nowa pod zasady i SPRAWDZENIE wyniku (kreacja narysowana od nowa może dalej łamać zasadę,
 * a nikt tego nie oglądał). Najwyżej 2 próby; co nadal łamie, zostaje z opisem przy kreacji. Pomysł sprzed obecnego
 * briefu (nowy przepływ) nie da się narysować wprost — przechodzi pełną regenerację, która też dostaje zasady produktu.
 */
async function fixRules(s:any,d:OwnDeps,ids:string[],rules:Zasada[],warnings:string[],offset:number){
  const ctx=await renderCtx(s,d,warnings);let done=0;
  for(const [i,id] of ids.entries()){
    const {c,concept}=await needCreative(s,d,id);
    if(!naruszeniaDoRenderu(rules,c.rules_result?.zasady??[])){warnings.push(`Kreacja ${c.numer} nie łamie zasad — pominięta.`);continue;}
    if(concept.source==='upload'){warnings.push(`Kreacja ${c.numer} jest wgrana — popraw ją przyciskiem „Popraw”.`);continue;}
    await d.progress(s,offset+i+1,`Render pod zasady ${i+1}/${ids.length}`);
    let ok=false;
    for(let proba=1;proba<=2&&!ok;proba++){
      const cur=await needCreative(s,d,id);
      const violations=naruszeniaDoRenderu(rules,cur.c.rules_result?.zasady??[]);if(!violations){ok=true;break;}
      // Złamana zasada to zwykle zła SCENA, a tę buduje render — więc render od nowa, nie poprawka obrazu.
      if(briefFlow(s)&&(cur.concept.editorial?.approved!==true||cur.concept.brief_key!==adBriefKey(s,ctx.facts))){
        if(!(await regenerate(s,d,[id],warnings)).regenerated)break;
      }else if(!(await renderCreative(s,d,ctx,cur.concept,cur.c,{reason:`render od nowa pod zasady produktu:\n${violations}`,violations,tag:proba===1?'z':'z2'})))break;
      const nowa=(await d.store.creative(id,s.product_id))!;
      ok=!!nowa.asset_id&&!(await checkRules(s,d,[nowa],rules,warnings)).length;
    }
    if(ok)done++;else warnings.push(`Kreacja ${c.numer} nadal łamie zasadę po poprawce — opis przy kreacji. Popraw ją przyciskiem „Popraw” albo doprecyzuj zasadę.`);
  }
  return done;
}

// ── Render z kontrolą produktu ──────────────────────────────────────────────────────
export type RenderCtx={facts:{photo_asset_id:string|null;wyglad:string|null;uzycie:string|null};logo:string|null;brand:any;rules:Zasada[]};
export async function renderCtx(s:any,d:OwnDeps,warnings:string[]):Promise<RenderCtx>{
  const facts=await productFacts(s,d,warnings);const logo=await logoOf(s,d);if(!logo)warnings.push('Marka nie ma pliku logo do użycia na kreacjach.');
  const rules=(await d.store.rules(s.product_id,true)).map(r=>({id:r.id,numer:r.numer,tresc:r.tresc,kiedy:r.kiedy}));
  return {facts,logo,brand:s.input.previous?.brand,rules};
}
/** Argumenty niezależnej kontroli kreacji (inspect_media): te same w łańcuchu i w sesji agenta, więc wynik się nie dubluje. */
export function reviewArgs(s:any,ctx:RenderCtx,assetId:string,napisy:string[]){
  return {asset_ids:[assetId,ctx.facts.photo_asset_id],target_asset_ids:[assetId],question:controlQuestion(napisy,ctx.facts.uzycie,factsFlow(s)&&s.input.options?.own_review_policy==='sku_context_v1'?ctx.facts.wyglad:null)};
}
export async function review(s:any,d:OwnDeps,assetId:string,ctx:RenderCtx,napisy:string[]){
  const r=await tool(s,d,'inspect_media',reviewArgs(s,ctx,assetId,napisy));
  if(!r)return {ready:false,issues:['Ocena obrazu nie powiodła się.']};
  if(isErr(r))return {ready:false,issues:[r.error]};
  const issues=Array.isArray(r.result?.publication_issues)?r.result.publication_issues.map(String):[];
  return {ready:r.result?.publication_ready===true&&r.result?.product_match!==false&&!issues.length,product_match:r.result?.product_match??null,issues};
}
/** Render (lub render od nowa) jednej kreacji z jej pomysłu. Zwraca false, gdy obraz nie powstał. */
async function renderCreative(s:any,d:OwnDeps,ctx:RenderCtx,concept:OwnConcept,creative:OwnCreative,o:{reason:string;violations?:string|null;tag:string}){
  if(briefFlow(s)&&(concept.editorial?.approved!==true||concept.brief_key!==adBriefKey(s,ctx.facts)))throw new KnownToolError('Ten pomysł wymaga regeneracji z aktualnego briefu produktu.');
  await d.store.updateCreative(creative.id,{status:'rendering',error:null});
  const napisy=captions(concept);
  const first=await tool(s,d,'generate_image',renderArgs(s,ctx,concept,creative.numer,o.tag,o.violations));
  const asset=first?.assets?.[0];
  if(!asset){await d.store.updateCreative(creative.id,{status:briefFlow(s)?'error':creative.asset_id?'done':'error',error:isErr(first)?first.error:'Nie powstał obraz.'});return false;}
  let finalId=asset.id;let verdict=await review(s,d,asset.id,ctx,napisy);let corrected=false;
  if(!verdict.ready&&verdict.issues.length){
    const fix=await correctImage(s,d,ctx,asset.id,autoFixText(verdict.issues,napisy),`${o.tag}-kontrola`,concept.aspect,creative.numer);
    if(fix){finalId=fix;corrected=true;verdict=await review(s,d,fix,ctx,napisy);}
  }
  return applyRender(s,d,creative,concept,{finalId,verdict,corrected,reason:o.reason});
}
/** Polecenie renderu pomysłu (zasady renderu, role obrazów, nazwa z sesją) — wspólne dla łańcucha i sesji agenta. */
export function renderArgs(s:any,ctx:RenderCtx,concept:Pick<OwnConcept,'image_prompt'|'format_id'|'aspect'|'pattern_asset_id'|'typ'|'inspiration_ref'>&{visible_text?:string[]|null;execution?:ExecutionContract;editorial?:any},numer:number|string,tag:string,violations?:string|null){
  const pattern=concept.pattern_asset_id;const napisy=captions(concept as OwnConcept);
  const execution=concept.execution??concept.editorial?.portfolio?.execution;const currentBranding=customerCopyFlow(s);
  const logo=!!ctx.logo&&(!execution||usesBrandLogo(execution,currentBranding))&&!['native-photo','native-story'].includes(concept.format_id??'');
  if(currentBranding&&execution&&usesBrandLogo(execution,true)&&!ctx.logo)throw new KnownToolError('Brak zatwierdzonego pliku logo do brandowanej kreacji. Nie zastępuję znaku napisem nazwy.');
  const brand=currentBranding&&execution&&execution.branding==='none'?null:ctx.brand;
  // Czarny charakter bez produktu: bez zdjęcia produktu w referencjach, o ile zostaje wzór albo logo (generator kreacji wymaga referencji).
  const bez=concept.typ===TYP_PROBLEM_BEZ_PRODUKTU&&(!!pattern||!!ctx.logo&&concept.format_id!=='raw-image-ad');
  if(bez)return {prompt:renderPrompt({imagePrompt:concept.image_prompt,formatId:concept.format_id,aspect:concept.aspect,rules:ctx.rules,violations,pattern:!!pattern,logo:!!ctx.logo,brand:ctx.brand,napisy,typ:concept.typ,bezProduktu:true}),
    name:imageName(s,numer,tag),reference_asset_ids:[...(pattern?[pattern]:[]),...(ctx.logo?[ctx.logo]:[])],aspect_ratio:concept.aspect,purpose:'creative'};
  const prompt=renderPrompt({imagePrompt:execution?`${concept.image_prompt}\n${executionPrompt(execution,currentBranding)}`:concept.image_prompt,formatId:concept.format_id,aspect:concept.aspect,wyglad:ctx.facts.wyglad,uzycie:ctx.facts.uzycie,rules:ctx.rules,violations,pattern:!!pattern,logo,brand,napisy,typ:concept.typ,execution,
    wzorWygladu:String(concept.inspiration_ref??'').startsWith(REF_Z_PRODUKTU)});
  const refs=[...(pattern?[pattern]:[]),ctx.facts.photo_asset_id!,...(logo&&concept.format_id!=='raw-image-ad'?[ctx.logo!]:[])];
  return {prompt,name:imageName(s,numer,tag),reference_asset_ids:refs,aspect_ratio:concept.aspect,purpose:'creative'};
}
/**
 * Zapis gotowego obrazu w kreacji: poprzedni obraz zostaje w wersjach (Cofnij przywraca go razem z tekstami), ocena,
 * uwagi i stan — w nowym przepływie obraz bez zaliczonej kontroli ma status error. Wspólne dla łańcucha i sesji agenta.
 */
export async function applyRender(s:any,d:OwnDeps,creative:OwnCreative,concept:OwnConcept,o:{finalId:string;verdict:{ready:boolean;issues:string[];product_match?:any};corrected:boolean;reason:string}){
  const {finalId,verdict,corrected}=o;
  const history=(creative.versions??[]).map(v=>({...v,concept_id:v.concept_id??creative.concept_id}));
  const base=creative.asset_id?withVersion(history,{asset_id:creative.asset_id,concept_id:creative.concept_id,review:creative.review,uwagi:creative.uwagi,reason:'wersja przed regeneracją',created_at:new Date().toISOString()}):history;
  const versions=withVersion(base,{concept_id:concept.id,brief_key:concept.brief_key??null,asset_id:finalId,reason:o.reason,auto_fixed:corrected,review:verdict,uwagi:verdict.ready?null:verdict.issues.join('; '),created_at:new Date().toISOString()});
  await d.store.updateCreative(creative.id,{concept_id:concept.id,status:briefFlow(s)&&!verdict.ready?'error':'done',asset_id:finalId,versions,review:verdict,uwagi:verdict.ready?null:`Kreacja odbiega od założeń: ${verdict.issues.join('; ')}`,error:briefFlow(s)&&!verdict.ready?'Obraz nie przeszedł kontroli po poprawce.':null,rules_result:null,meta_text:null});
  return briefFlow(s)?verdict.ready:true;
}
/** Polecenie poprawki gotowego obrazu: kreacja do poprawienia, zdjęcie produktu i logo jako referencje. */
export function correctionArgs(s:any,ctx:RenderCtx,assetId:string,poprawka:string,tag:string,aspect:string,numer:number|string,bezProduktu=false){
  if(bezProduktu)return {prompt:`${poleceniePoprawki(poprawka)}\n\n${correctionRoles({logo:!!ctx.logo,brand:ctx.brand,bezProduktu:true})}`,name:imageName(s,numer,tag),reference_asset_ids:[assetId,...(ctx.logo?[ctx.logo]:[])],aspect_ratio:aspect,purpose:'creative'};
  // Sesja agenta bywa bez zapisanego opisu wyglądu i użycia — puste wiersze pomijamy (przy obu tekst polecenia bez zmian).
  const prompt=`${poleceniePoprawki(poprawka)}\n\n${correctionRoles({logo:!!ctx.logo,brand:ctx.brand})}${factsFlow(s)&&s.input.options?.own_review_policy==='sku_context_v1'?`${ctx.facts.wyglad?`\nPRODUCT — exact appearance of the selected SKU: ${ctx.facts.wyglad}`:''}${ctx.facts.uzycie?`\nPHYSICAL USE: ${ctx.facts.uzycie}`:''}`:''}`;
  return {prompt,name:imageName(s,numer,tag),reference_asset_ids:[assetId,ctx.facts.photo_asset_id!,...(ctx.logo?[ctx.logo]:[])],aspect_ratio:aspect,purpose:'creative'};
}
async function correctImage(s:any,d:OwnDeps,ctx:RenderCtx,assetId:string,poprawka:string,tag:string,aspect:string,numer:number){
  const r=await tool(s,d,'generate_image',correctionArgs(s,ctx,assetId,poprawka,tag,aspect,numer));
  return r?.assets?.[0]?.id??null;
}
/** Render pomysłów: kreacje powstają od razu jako „w kolejce”, więc każdą można przerwać, zanim przyjdzie jej kolej. */
async function renderConcepts(s:any,d:OwnDeps,conceptIds:string[],warnings:string[]){
  const items:{concept:OwnConcept;creative:OwnCreative}[]=[];
  for(const id of conceptIds){
    const concept=await d.store.concept(id,s.product_id);
    if(!concept||concept.excluded){warnings.push('Pominięto pomysł, którego już nie ma.');continue;}
    if(concept.medium!=='obraz'){warnings.push(`Pomysł ${concept.numer} to scenariusz do produkcji — nie rysujemy go jako grafiki.`);continue;}
    items.push({concept,creative:await d.store.addCreative(s.product_id,concept.id,null,{sessionId:s.id,jobKey:`render-${concept.id}`})});
  }
  if(!items.length)return {done:0,total:0};
  const ctx=await renderCtx(s,d,warnings);let done=0;let finished=0;
  // Grafiki rysujemy po kilka naraz (każda ma własny obraz, ocenę i ewentualną poprawkę).
  await pool(items,OWN_PARALLEL,async item=>{
    const creative=(await d.store.creative(item.creative.id,s.product_id))??item.creative;
    if(creative.status==='done'&&creative.asset_id){done++;finished++;return;}
    if(creative.cancel_requested){await d.store.updateCreative(creative.id,{status:'error',error:'Przerwano.'});finished++;return;}
    if(await renderCreative(s,d,ctx,item.concept,creative,{reason:'render',tag:'r'}))done++;
    finished++;await d.progress(s,finished,`Rysowanie: ${finished}/${items.length} gotowe`);
  });
  return {done,total:items.length};
}
export async function needCreative(s:any,d:OwnDeps,id:string){const c=await d.store.creative(id,s.product_id);if(!c)throw new KnownToolError('Nie znaleziono kreacji.');const concept=await d.store.concept(c.concept_id,s.product_id);if(!concept)throw new KnownToolError('Kreacja nie ma pomysłu.');
  if(concept.medium==='wideo')throw new KnownToolError('Kreacji wideo nie poprawiamy w panelu — wgraj nową wersję filmu.');return {c,concept};}

/** Fresh copy, scene and image, keeping the creative ID and complete version history. */
async function regenerate(s:any,d:OwnDeps,ids:string[],warnings:string[]){
  if(!briefFlow(s))throw new KnownToolError('Regeneracja wymaga nowego przepływu reklam.');
  const ctx=await renderCtx(s,d,warnings);const context=await adBrief(s,d,await docs(s,d),warnings);let done=0;let finished=0;
  await pool(ids,OWN_PARALLEL,async id=>{
    const {c,concept}=await needCreative(s,d,id);
    if(concept.source==='upload')throw new KnownToolError('Wgranej kreacji nie regenerujemy automatycznie.');
    if((c.versions??[]).some(v=>v.regeneration_session_id===s.id)){if(c.review?.ready===true)done++;finished++;return;}
    if(c.cancel_requested){warnings.push(`Kreacja ${c.numer}: przerwana.`);finished++;return;}
    const local={...s,own_prefix:`regen-${id}`};
    let result:Awaited<ReturnType<typeof runConcepts>>;
    try{result=await runConcepts(local,d,ConceptsJob.parse({job:'concepts',source:concept.format_id?'format':'research',format_id:concept.format_id??undefined,
      count:1,aspect:concept.aspect,medium:'obraz',render:false,inspire:!!concept.inspiration_ref,cel:`Główny argument tej kreacji: ${context.brief!.selling.angles[(c.numer-1)%context.brief!.selling.angles.length]}`}),warnings);}
    catch(e){if(!(e instanceof KnownToolError)||budgetSpent(e)||e.message.startsWith(NIEPRZYJETE))throw e;await d.store.updateCreative(c.id,{status:'error',error:msg(e)});warnings.push(`Kreacja ${c.numer}: ${msg(e)}`);finished++;return;}
    const next=await d.store.concept(result.concept_ids[0],s.product_id);if(!next)throw new KnownToolError('Nie zapisano nowego pomysłu.');
    if(await renderCreative(local,d,ctx,next,c,{reason:'pełna regeneracja: nowy tekst, scena i obraz',tag:'regen'}))done++;
    await markRegenerated(s,d,id,next.id);
    finished++;await d.progress(s,finished,`Regeneracja: ${finished}/${ids.length}, zatwierdzono ${done}`);
  });
  return regenerateResult(done,ids.length);
}
/** Znacznik pełnej regeneracji w wersji kreacji. Dziennik renderu i wersja są trwałe wcześniej; po awarii wznowienie odbiera zapisane operacje. */
export async function markRegenerated(s:any,d:OwnDeps,id:string,conceptId:string){
  const saved=await d.store.creative(id,s.product_id);
  if(saved?.concept_id===conceptId)await d.store.updateCreative(id,{versions:saved.versions.map(v=>v.concept_id===conceptId?{...v,regeneration_session_id:s.id}:v)});
}
export const regenerateResult=(done:number,total:number)=>({summary:`Zregenerowano i zatwierdzono ${done} z ${total} kreacji.`,regenerated:done,total,incomplete:done<total});
export const correctResult=(ok:boolean)=>({incomplete:!ok,summary:ok?'Poprawka gotowa. Poprzednią wersję można przywrócić przyciskiem „Cofnij”.':'Poprawka nie przeszła kontroli. Poprzednia wersja jest w historii.'});

// ── Zlecenia ────────────────────────────────────────────────────────────────────────
export async function runOwn(s:any,d:OwnDeps){
  const job=OwnJob.parse(s.input.options?.own);const warnings:string[]=[];let extra:Record<string,any>={};
  assertOwnReady(s);
  try{
    switch(job.job){
      case 'regenerate':extra=await regenerate(s,d,job.creative_ids,warnings);break;
      case 'concepts':extra=await runConcepts(s,d,job,warnings);break;
      case 'inspirations':extra=await runInspirations(s,d,job,warnings);break;
      case 'angles':extra=await runAngles(s,d,job.count,warnings,job.podpowiedz);break;
      case 'screens':extra=await runScreens(s,d,job,warnings);break;
      case 'render':{const r=await renderConcepts(s,d,job.concept_ids,warnings);extra={summary:`Wyrenderowano ${r.done} z ${r.total} kreacji.`,incomplete:r.done<r.total};break;}
      case 'auto_source':{
        // „Stwórz 10 kreacji z marki źródłowej”: najlepsze zdjęciowe reklamy z etapu „Reklamy konkurencji”
        // (ta sama reklama i ten sam obraz tylko raz), po jednym pomyśle ze wzorca na reklamę, od razu render.
        const ads:any[]=Array.isArray(s.input.previous?.ads?.ads)?s.input.previous.ads.ads:[];const picked:string[]=[];const seen=new Set<string>();
        for(const ad of ads){
          if(picked.length>=10)break;if(/video/i.test(String(ad.media_type??'')))continue;
          for(const id of ad.media_asset_ids??[]){try{const a=await d.assetInfo(id,s.product_id);if(IMAGE_MIME.test(a.mime_type)){if(!seen.has(a.id)){seen.add(a.id);picked.push(String(ad.id));}break;}}catch{}}
        }
        if(!picked.length)throw new KnownToolError('Brak zdjęciowych reklam marki źródłowej. Najpierw pobierz reklamy konkurencji w zakładce Reklamy.');
        await d.progress(s,1,`Dobrano ${picked.length} wzorców z marki źródłowej`);
        extra=await runConcepts(s,d,{job:'concepts',source:'pattern',count:picked.length,pattern_ad_ids:picked,aspect:job.aspect,medium:'obraz',render:true,inspire:false,seria:{tryb:'odwzorowanie'}},warnings);break;
      }
      case 'cutout':{
        const photo=await d.assetInfo(job.asset_id,s.product_id).catch(()=>null);
        if(!photo||!IMAGE_MIME.test(photo.mime_type))throw new KnownToolError('Wybierz zdjęcie produktu do wycięcia.');
        await d.progress(s,1,'Wycinam produkt na białe tło');
        const r=await tool(s,d,'generate_image',{prompt:CUTOUT_PROMPT,name:`zdjecie-produktu-biale-tlo-${String(s.id).slice(0,8)}`,reference_asset_ids:[photo.id],aspect_ratio:'1:1',purpose:'product'});
        const out=r?.assets?.[0];if(!out)throw new KnownToolError(isErr(r)?r.error:'Nie powstało zdjęcie na białym tle.');
        const check=await tool(s,d,'inspect_media',{asset_ids:[out.id,photo.id],target_asset_ids:[out.id],question:CUTOUT_QUESTION});
        const issues:string[]=isErr(check)?[check.error]:!check?['Ocena obrazu nie powiodła się.']:(Array.isArray(check.result?.publication_issues)?check.result.publication_issues.map(String):[]);
        const ok=!issues.length&&check?.result?.product_match!==false;
        // Ten sam produkt: opis wyglądu zostaje; zdjęcie na kreacjach podmieniamy tylko po pozytywnej ocenie.
        if(ok)await d.store.saveFacts(s.product_id,{photo_asset_id:out.id,photo_manual:true});
        extra={summary:ok?'Zdjęcie na białym tle gotowe — od teraz kreacje biorą produkt z niego.':'Zdjęcie na białym tle odbiega od produktu, więc zostaje poprzednie.',cutout_asset_id:out.id,cutout_ok:ok,issues};break;
      }
      case 'rerender':{
        if(briefFlow(s)){extra=await regenerate(s,d,[job.creative_id],warnings);break;}
        const {c,concept}=await needCreative(s,d,job.creative_id);if(concept.source==='upload')throw new KnownToolError('Wgranej kreacji nie rysujemy od nowa — popraw ją przyciskiem „Popraw”.');
        const ctx=await renderCtx(s,d,warnings);
        await d.progress(s,1,'Render od nowa');await renderCreative(s,d,ctx,concept,c,{reason:'ponowny render',tag:'r2'});extra={summary:'Kreacja wyrenderowana od nowa.'};break;
      }
      case 'correct':{
        if(briefFlow(s)){
          const {c,concept}=await needCreative(s,d,job.creative_id);if(!c.asset_id)throw new KnownToolError('Najpierw wyrenderuj kreację.');
          const local={...s,own_prefix:`correct-${c.id}`,own_edit:{creative:c,concept}};
          const written=await runConcepts(local,d,ConceptsJob.parse({job:'concepts',source:'idea',idea:`Popraw tę kreację według uwagi operatorki: ${job.text}`,count:1,aspect:concept.aspect,render:false}),warnings);
          const next=(await d.store.concept(written.concept_ids[0],s.product_id))!;
          const ok=await renderCreative(local,d,await renderCtx(s,d,warnings),next,c,{reason:`poprawka: ${job.text}`,tag:'p2'});
          extra=correctResult(ok);break;
        }
        const {c,concept}=await needCreative(s,d,job.creative_id);if(!c.asset_id)throw new KnownToolError('Nie ma czego poprawiać — najpierw wyrenderuj kreację.');
        const ctx=await renderCtx(s,d,warnings);await d.progress(s,1,`Poprawiam kreację: ${job.text}`.slice(0,200));
        await d.store.updateCreative(c.id,{status:'rendering'});
        // Ogólne „popraw całą kreację” nie mówi modelowi, co jest źle — dokładamy usterki z oceny i właściwe napisy.
        const fixed=await correctImage(s,d,ctx,c.asset_id,poprawkaZOcena(job.text,c.review?.issues??[],captions(concept)),'p',concept.aspect,c.numer);
        if(!fixed){await d.store.updateCreative(c.id,{status:'done',error:'Poprawka się nie udała.'});throw new KnownToolError('Poprawka się nie udała. Poprzednia wersja została.');}
        const verdict=await review(s,d,fixed,ctx,captions(concept));
        await d.store.updateCreative(c.id,{status:'done',asset_id:fixed,review:verdict,error:null,rules_result:null,uwagi:verdict.ready?null:`Kreacja odbiega od założeń: ${verdict.issues.join('; ')}`,
          versions:withVersion(c.versions,{asset_id:fixed,reason:`poprawka: ${job.text}`,review:verdict,uwagi:verdict.ready?null:verdict.issues.join('; '),created_at:new Date().toISOString()})});
        extra={summary:'Poprawka gotowa. Poprzednią wersję można przywrócić przyciskiem „Cofnij”.'};break;
      }
      case 'variations':{
        if(briefFlow(s)){
          const {c,concept}=await needCreative(s,d,job.creative_id);if(!c.asset_id)throw new KnownToolError('Najpierw wyrenderuj kreację.');
          extra=await runConcepts({...s,own_edit:{creative:c,concept,mode:job.mode}},d,ConceptsJob.parse({job:'concepts',source:'research',count:job.count,aspect:concept.aspect,render:true,
            cel:`Wariacje: ${TRYBY_WARIACJI[job.mode].etykieta}. Inspiracja pierwotnym wykonaniem: ${concept.visual_style??concept.typ??'reklama produktu'}. Nowe argumenty i teksty bierz wyłącznie z aktualnego briefu SKU.`}),warnings);break;
        }
        const {c,concept}=await needCreative(s,d,job.creative_id);if(!c.asset_id)throw new KnownToolError('Najpierw wyrenderuj kreację.');
        if(concept.source==='upload')throw new KnownToolError('Podobne robimy z kreacji wygenerowanych w panelu — wgrana nie ma opisu sceny.');
        await d.progress(s,1,`Wariacje: ${TRYBY_WARIACJI[job.mode].etykieta}`);
        const r=await ask(s,d,'wariacje',{prompt:variationPrompt({ile:job.count,tryb:job.mode,angle:concept.angle,imagePrompt:concept.image_prompt}),schema:variationSchema(job.count),label:'Wariacje kreacji',
          parse:v=>z.object({warianty:z.array(z.object({angle:z.string(),image_prompt:z.string().min(20)})).min(1)}).parse(v).warianty});
        if(isErr(r))throw new KnownToolError(r.error);
        const ctx=await renderCtx(s,d,warnings);let wariant=Math.max(0,...(await d.store.creatives(s.product_id,sessionMarketId(s))).filter(x=>x.concept_id===concept.id).map(x=>x.wariant??0));let done=0;let finished=0;
        // Najpierw po kolei zakładamy wariacje (numery), potem rysujemy je po kilka naraz.
        const children:{child:OwnConcept;added:OwnCreative}[]=[];
        for(const [i,v] of r.entries()){
          const child=await d.store.addConcept(s.product_id,s.id,{source:'variation',typ:job.mode,format_id:concept.format_id,angle:job.mode==='inny_angle'?(v.angle.trim()||concept.angle):concept.angle,slogan:concept.slogan,copy_pl:concept.copy_pl,
            image_prompt:v.image_prompt.trim(),pattern_asset_id:job.mode==='inna_grafika'?null:c.asset_id,parent_creative_id:c.id,aspect:concept.aspect,seria_id:concept.seria_id??null},`var-${i}`);
          children.push({child,added:await d.store.addCreative(s.product_id,child.id,++wariant,{sessionId:s.id,jobKey:`var-${i}`})});
        }
        await pool(children,OWN_PARALLEL,async({child,added})=>{
          const creative=(await d.store.creative(added.id,s.product_id))??added;
          if(creative.status==='done'&&creative.asset_id){done++;finished++;return;}
          if(creative.cancel_requested){await d.store.updateCreative(creative.id,{status:'error',error:'Przerwano.'});finished++;return;}
          if(await renderCreative(s,d,ctx,child,creative,{reason:`wariacja: ${TRYBY_WARIACJI[job.mode].etykieta}`,tag:'w'}))done++;
          finished++;await d.progress(s,finished+1,`Wariacje: ${finished}/${children.length} gotowe`);
        });
        extra={summary:`Powstało ${done} wariacji.`};break;
      }
      case 'rules_check':{
        const rules=await activeRules(s,d);
        const list=await rulesTargets(s,d,job.creative_ids,job.include_for_ads);
        const broken=await checkRules(s,d,list,rules,warnings);
        extra={summary:broken.length?`Zasady łamie ${broken.length} z ${list.length} kreacji. Zaznacz je i kliknij „Popraw zaznaczone”.`:`Wszystkie ${list.length} kreacji spełniają zasady.`};break;
      }
      case 'rules_fix':{
        const done=await fixRules(s,d,job.creative_ids,await activeRules(s,d),warnings,0);
        extra={summary:`Poprawiono ${done} kreacji pod zasady.`};break;
      }
      case 'rules_apply':{
        const rules=await activeRules(s,d);
        const list=await rulesTargets(s,d,undefined,job.include_for_ads);
        const broken=await checkRules(s,d,list,rules,warnings);
        if(broken.length>30)warnings.push(`Zasady łamie ${broken.length} kreacji — poprawiono pierwsze 30, resztę popraw kolejnym kliknięciem.`);
        const done=broken.length?await fixRules(s,d,broken.slice(0,30),rules,warnings,list.length):0;
        extra={summary:broken.length?`Sprawdzono ${list.length} kreacji: ${broken.length} łamało zasady, poprawiono i sprawdzono ${done}. Poprzednie wersje można przywrócić „Cofnij”.`:`Sprawdzono ${list.length} kreacji — wszystkie spełniają zasady.`};break;
      }
      case 'angle_groups':extra=await runAngleGroups(s,d);break;
      case 'rule_advice':{
        const rules=(await d.store.rules(s.product_id)).filter(r=>r.numer!==job.pomin_numer);const facts=await d.store.facts(s.product_id);
        const r=await ask(s,d,'doradca',{prompt:promptDoradcy({tresc:job.tresc,kiedy:job.kiedy},rules,{nazwa:s.input.product?.name,kontekst:facts?.uzycie}),label:'Doradca zasad',
          parse:v=>odczytajRade(JSON.stringify(v),{tresc:job.tresc,kiedy:job.kiedy})});
        extra={summary:'Rada do zasady gotowa.',rule_numer:job.pomin_numer??null,rada:isErr(r)?odczytajRade('',{tresc:job.tresc,kiedy:job.kiedy}):r};if(isErr(r))warnings.push(r.error);break;
      }
      case 'meta_text':{
        const {c,concept}=await needCreative(s,d,job.creative_id);await d.progress(s,1,'Tekst reklamy do Meta');
        const r=await ask(s,d,'tekst-meta',{prompt:metaTextPrompt({produkt:String(s.input.product?.name??'produkt'),brand:s.input.previous?.brand,docs:await docs(s,d),grafika:{angle:concept.angle,slogan:concept.slogan,copy:concept.copy_pl,imagePrompt:concept.image_prompt,formatId:concept.format_id},ile:job.count,chwyt:job.chwyt,hook:await d.store.setting('hook_strategy')}),
          schema:metaTextSchema,label:'Tekst reklamy',parse:v=>z.object({propozycje:z.array(z.object({chwyt:z.string(),hook:z.string(),tekst:z.string(),dlaczego:z.string()})).min(1)}).parse(v).propozycje});
        if(isErr(r))throw new KnownToolError(r.error);
        const nazwy=new Map(CHWYTY.map(x=>[x.id,x.nazwa]));
        const propozycje=r.map(x=>({...x,hook:uporzadkujTekstReklamy(x.hook),tekst:uporzadkujTekstReklamy(x.tekst),nazwa:nazwy.get(x.chwyt)??x.chwyt})).filter(x=>x.tekst.trim());
        if(!propozycje.length)throw new KnownToolError('Model nie zwrócił tekstu.');
        await d.store.updateCreative(c.id,{meta_text:{propozycje,created_at:new Date().toISOString()}});extra={summary:'Tekst reklamy gotowy.'};break;
      }
    }
  }catch(e){
    if(!budgetSpent(e))throw e;
    warnings.push('Osiągnięto budżet tego zlecenia. Zapisano to, co gotowe.');extra={summary:'Zlecenie przerwane po wyczerpaniu budżetu.',incomplete:true};
  }
  await finishOwn(s,d,job,warnings,extra);
}
/** Wynik zlecenia w kształcie, który czyta panel i kolejka regeneracji. */
export async function finishOwn(s:any,d:OwnDeps,job:OwnJob,warnings:string[],extra:Record<string,any>){
  await d.finishResult(s,{summary:extra.summary??'Gotowe.',warnings,sources:[],own_job:job.job,...extra});
}
/** Bez wybranego produktu AliExpress i aktualnego researchu nic nie zlecamy — kreacje pokazują produkt, który dostanie klient. */
export function assertOwnReady(s:any){
  if(s.input.previous?.supplier?.selected_product?.ready!==true)throw new KnownToolError(SUPPLIER_FIRST);
  if(briefFlow(s)){
    const selected=s.input.previous.supplier.selected_product;
    const outdated=researchOutdated(selected,selected,s.input.previous?.research,s.input.options?.supplier_materials_policy===SUPPLIER_MATERIALS_POLICY);
    if(outdated)throw new KnownToolError(`${outdated} Najpierw odśwież research.`);
  }
}
