import { createHash } from 'node:crypto';
import { load as loadHtml } from 'cheerio';
import { z } from 'zod';
import { fleetTurn, fleetJsonTurn, type ChainDeps, type HistoryEntry } from './fleet-chain';
import * as M from './research-methodology';

// Etap „research”: pełny research dla JEDNEGO produktu, ten sam łańcuch co
// w głównym panelu (sciezka-produktu: research-generate-prompt → deep-research-start →
// generate-foundational-docs → extract-key-facts). Rusza po kliknięciu „Zrób research”
// na produkcie albo z autopilota (▶); marka po nim przez then_brand albo autopilota. Model i wysiłek: gpt-6.1-sol/medium przez środowisko.
//
// Dane rynkowe pochodzą z tego, co panel ai ma o produkcie: tekst strony sklepu
// konkurencji (zapisany snapshot albo jednorazowe pobranie), teksty jej reklam i opis
// produktu z wyszukiwania. Główny panel w tym miejscu otwierał stronę w przeglądarce;
// tutaj model dostaje jej tekst wprost, bo AGENTS.md trzyma research na Solu.

export const RESEARCH_STEPS=[
  {key:'strona',label:'Odczyt strony konkurencji'},
  {key:'analiza',label:'Analiza strony sprzedażowej'},
  {key:'metodyka',label:'Metodyka researchu'},
  {key:'prompt',label:'Prompt dla agenta badawczego'},
  {key:'badanie',label:'Pogłębiony research rynku'},
  {key:'podstawa',label:'Raport jako podstawa dokumentów'},
  {key:'awatar',label:'Karta awatara'},
  {key:'oferta',label:'Brief oferty'},
  {key:'transkrypt',label:'Zasady przekonań'},
  {key:'przekonania',label:'Niezbędne przekonania'},
  {key:'fakty',label:'Kluczowe fakty'},
] as const;
type StepKey=typeof RESEARCH_STEPS[number]['key'];
const stepIndex=(key:StepKey)=>RESEARCH_STEPS.findIndex(step=>step.key===key)+1;
const stepLabel=(key:StepKey)=>RESEARCH_STEPS.find(step=>step.key===key)!.label;

export const REPORT_CAP=45000;
const cap=(value:string|null|undefined,max:number)=>value?(value.length>max?value.slice(0,max)+'\n…[skrócono]':value):'';

/** Opis produktu w miejsce {{selling_summary}} z głównego panelu. */
export function sellingSummary(product:any){
  const parts=[String(product?.name??'').trim()];
  if(product?.family&&product.family!==product.name)parts.push(`(${String(product.family).trim()})`);
  const problem=String(product?.problem??'').trim();
  return [parts.filter(Boolean).join(' '),problem?`— produkt, który rozwiązuje problem: ${problem}`:''].filter(Boolean).join(' ');
}

/** Czytelny tekst strony sklepu: bez skryptów, menu, stopki i polecanych produktów. */
export function pageText(html:string,max=20000){
  const $=loadHtml(html);
  $('script,style,noscript,svg,iframe,template,header,footer,nav,product-recommendations,[id*="recommendation"],[class*="recommendation"],[class*="related-product"],[aria-hidden="true"]').remove();
  // Bloki rozdzielamy nową linią — bez tego nagłówek i akapit zlewają się w jedno słowo.
  $('br').replaceWith('\n');$('p,div,li,h1,h2,h3,h4,h5,h6,section,article,tr,dt,dd,figcaption,blockquote').append('\n');
  const scope=$('main').length?$('main'):$('body');
  const title=$('title').first().text().trim();
  const text=scope.text().replace(/[ \t\f\v ]+/g,' ').replace(/\s*\n\s*/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  return cap([title,text].filter(Boolean).join('\n\n'),max);
}

/** Teksty reklam konkurencji: pobrane w etapie „Reklamy” albo reklama źródłowa z wyszukiwania. */
export function adTexts(previousAds:any,product:any){
  const ads=Array.isArray(previousAds?.ads)?previousAds.ads:[];
  const lines=ads.slice(0,10).map((ad:any)=>[ad.title,ad.text].filter(Boolean).join(' — ')).filter(Boolean);
  if(!lines.length){const source=[product?.evidence?.title,product?.evidence?.body].filter(Boolean).join(' — ');if(source)lines.push(source);}
  return lines.map((line:string)=>cap(String(line).replace(/\s+/g,' ').trim(),700));
}

export function promptAnaliza(product:any,page:{url:string;text:string}|null,ads:string[]){
  const parts=[M.P1.replaceAll('{{selling_summary}}',sellingSummary(product)||'(brak opisu)')];
  if(page)parts.push(`STRONA SPRZEDAŻOWA DO ANALIZY: ${page.url}\nTekst tej strony odczytany automatycznie (bez obrazów).\n\n===== TEKST STRONY =====\n${page.text}`);
  else parts.push(`Strony sprzedażowej nie udało się odczytać${product?.landing_page?` (${product.landing_page})`:''}. Oceń przekaz na podstawie opisu produktu i tekstów reklam poniżej.`);
  if(ads.length)parts.push(`===== TEKSTY REKLAM TEJ MARKI =====\n${ads.map(ad=>`- ${ad}`).join('\n')}`);
  return parts.join('\n\n');
}
export const promptMetodyka=()=>M.P2+M.METHODOLOGY_DOCS.map(doc=>`\n\n===== DOKUMENT: ${doc.name} =====\n${doc.content}`).join('\n');
export const promptBadawczy=(product:any)=>M.P3.replaceAll('{{product}}',String(product?.name??'produkt')).replaceAll('{{selling_summary}}',sellingSummary(product));
export function oprawaBadania(prompt:string){
  return ['Przeprowadź pogłębiony research rynkowy według poniższego zlecenia.','','JAK PRACOWAĆ:','- Szukaj w sieci wielokrotnie, z różnych stron: recenzje, fora, komentarze, strony konkurencji, materiały branżowe.','- Drąż dalej, gdy trafisz na coś istotnego. Nie kończ na pierwszej odpowiedzi.','- Przy każdym istotnym twierdzeniu podaj źródło (adres).','','CZEGO NIE WOLNO:','- Nie wymyślaj cytatów klientów. Cytat bez odnalezionego źródła jest gorszy niż jego brak —','  na tych cytatach stoi potem cały przekaz reklamowy. Jeśli nie znalazłeś, napisz wprost, że nie znalazłeś.','- Nie zgaduj liczb. Brak danych to informacja, zmyślona liczba to szkoda.','','WYNIK: obszerny raport w markdown, po polsku, z sekcjami i źródłami.','','===== ZLECENIE =====',prompt].join('\n');
}
export const promptPodstawa=(name:string,report:string)=>`Oto gotowy raport z pogłębionego researchu produktu „${name}”. Traktuj go jako faktyczną podstawę wszystkiego, o co poproszę dalej. Wszystko, co napiszesz, ma być po polsku — także nagłówki wypełnianych szablonów. Odpowiedz jednym zdaniem potwierdzenia.\n\n===== RAPORT Z RESEARCHU =====\n${report.length>REPORT_CAP?report.slice(0,REPORT_CAP)+'\n\n…[skrócono]':report}`;
export const promptAwatar=()=>`${M.AVATAR_PROMPT}\n\n===== SZABLON KARTY AWATARA =====\n${M.AVATAR_SHEET_TEMPLATE}`;
export const promptOferta=()=>`${M.OFFER_PROMPT}\n\n===== SZABLON BRIEFU OFERTY =====\n${M.OFFER_BRIEF_TEMPLATE}`;
export const promptTranskrypt=()=>`${M.BELIEFS_TRANSCRIPT_PROMPT}\n\n===== ZASADY PRZEKONAŃ =====\n${M.NECESSARY_BELIEFS_TRANSCRIPT}`;
export const promptPrzekonania=()=>`${M.BELIEFS_PROMPT}\n\n(Avatar sheet, offer brief i pełny raport są w naszej rozmowie powyżej.)`;

const FACT_TEXT=['audience','demographics','big_idea','ump','ums','offer_summary'] as const;
const FACT_LIST=['pains','desires','emotional_triggers','objections','beliefs','ad_angles','hooks','key_quotes'] as const;
const text=z.preprocess(v=>v==null?'':Array.isArray(v)?v.join('; '):v,z.string().max(3000)).transform(v=>v.trim());
const list=z.preprocess(v=>v==null?[]:typeof v==='string'?[v]:v,z.array(z.preprocess(x=>typeof x==='string'?x:JSON.stringify(x),z.string())).max(30)).transform(v=>v.map(x=>x.trim()).filter(Boolean));
export const KeyFacts=z.object({...Object.fromEntries(FACT_TEXT.map(k=>[k,text.optional()])),...Object.fromEntries(FACT_LIST.map(k=>[k,list.optional()]))} as Record<string,z.ZodTypeAny>)
  .transform(value=>Object.fromEntries(Object.entries(value).filter(([,v])=>Array.isArray(v)?v.length:!!v)))
  .refine(value=>Object.keys(value).length>=5,{message:'Za mało wypełnionych pól kluczowych faktów (wymagane co najmniej 5).'});
export function promptFakty(docs:{report:string;avatar:string;offer:string;beliefs:string}){
  return `Jesteś strategiem marketingu. Wyodrębniasz najważniejsze dane z dokumentów badawczych do zwięzłych pól. Pisz PO POLSKU, konkretnie i krótko (punkty), bez lania wody. Zwracasz wyłącznie poprawny JSON.

Na podstawie poniższych dokumentów wyodrębnij kluczowe dane marketingowe produktu. Zwróć WYŁĄCZNIE JSON o strukturze (puste pola pomiń lub daj pustą tablicę):
{
 "audience": "kto to jest, 1-2 zdania",
 "demographics": "wiek, płeć, rynek, dochód, sytuacja",
 "pains": ["główne bóle/problemy"],
 "desires": ["pragnienia/cele/marzenia"],
 "emotional_triggers": ["wyzwalacze emocjonalne"],
 "objections": ["obiekcje przed zakupem"],
 "beliefs": ["kluczowe przekonania (I believe that... po polsku)"],
 "ad_angles": ["angle reklamowe / kąty sprzedażowe"],
 "hooks": ["przykładowe hooki/nagłówki po polsku"],
 "key_quotes": ["dosłowne cytaty klienta z avatara"],
 "big_idea": "wielka idea",
 "ump": "unikalny mechanizm problemu",
 "ums": "unikalny mechanizm rozwiązania",
 "offer_summary": "skrót oferty"
}
Ostatnią rzeczą, którą wypiszesz, ma być ten JEDEN obiekt JSON. Bez płotków \`\`\`, bez komentarza przed ani po.

DOKUMENTY:
=== DEEP RESEARCH ===
${cap(docs.report,18000)}

=== AVATAR ===
${cap(docs.avatar,8000)}

=== OFFER BRIEF ===
${cap(docs.offer,6000)}

=== NECESSARY BELIEFS ===
${cap(docs.beliefs,4000)}`;
}

/** Adresy źródeł z raportu — do listy źródeł etapu (bez duplikatów, tylko http/https). */
export function extractSources(markdown:string,limit=25){
  const seen=new Set<string>();const sources:{title:string;url:string}[]=[];
  for(const match of String(markdown??'').matchAll(/\[([^\]\n]{1,160})\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()\]"'`]+)/g)){
    const raw=(match[2]??match[3]??'').replace(/[.,;:!?]+$/,'');
    try{const url=new URL(raw);if(!['http:','https:'].includes(url.protocol))continue;const key=url.toString();if(seen.has(key))continue;seen.add(key);sources.push({title:(match[1]??url.hostname).trim().slice(0,160)||url.hostname,url:key});}catch{}
    if(sources.length>=limit)break;
  }
  return sources;
}

/** Stały identyfikator żądania marki uruchamianej po researchu (powtórzenie nie zakłada drugiej sesji). */
export function derivedRequestId(sessionId:string,purpose:string){
  const h=createHash('sha256').update(`${sessionId}:${purpose}`).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${(8+(parseInt(h[16],16)&3)).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}

export async function competitorPage(s:any,deps:ChainDeps,warnings:string[]){
  const product=s.input.product;const store=s.input.previous?.store;
  if(store?.snapshot_asset_id){try{const html=await deps.readAssetText(store.snapshot_asset_id,s.product_id);const text=pageText(html);if(text.length>200)return {url:String(store.url??product.landing_page),text};}catch{}}
  if(!product?.landing_page){warnings.push('Produkt nie ma adresu strony konkurencji.');return null;}
  // Własny produkt z linkiem AliExpress: to oferta dostawcy (jest w poleceniu), nie strona konkurencji.
  if(/(^|\.)aliexpress\.[a-z.]+$/i.test((()=>{try{return new URL(product.landing_page).hostname;}catch{return '';}})())){warnings.push('Produkt nie ma strony konkurencji (link to oferta AliExpress).');return null;}
  try{
    const fetched=await deps.toolCall(s,'fetch_page',{url:product.landing_page});
    if(fetched?.snapshot_asset_id){const raw=await deps.readAssetText(fetched.snapshot_asset_id,s.product_id);const text=/^\s*[{[]/.test(raw)?cap(raw,20000):pageText(raw);if(text.length>200)return {url:String(fetched.url??product.landing_page),text};}
  }catch(error){warnings.push(`Nie odczytano strony konkurencji: ${error instanceof Error?error.message:String(error)}`);return null;}
  warnings.push('Strona konkurencji nie zawiera czytelnego tekstu; analiza opiera się na opisie produktu i reklamach.');
  return null;
}

export async function runResearch(s:any,deps:ChainDeps){
  const product=s.input.product;const warnings:string[]=[];
  const step=async(key:StepKey)=>deps.progress(s,stepIndex(key),`Research ${stepIndex(key)}/${RESEARCH_STEPS.length}: ${stepLabel(key)}`);
  const turn=(key:StepKey,prompt:string,extra:{continueFrom?:string|null;continueRuntime?:string|null;history?:HistoryEntry[];minLength?:number;deep?:boolean}={})=>
    step(key).then(()=>fleetTurn(s,deps,{tool:extra.deep?'research_deep':'research_step',key,label:stepLabel(key),prompt,continueFrom:extra.continueFrom,continueRuntime:extra.continueRuntime,history:extra.history,minLength:extra.minLength,pollMs:extra.deep?30000:10000}));

  await step('strona');
  const page=await competitorPage(s,deps,warnings);
  const ads=adTexts(s.input.previous?.ads,product);

  // Rozmowa 1: analiza strony → metodyka → prompt badawczy (jedna rozmowa, pamięta poprzednie tury).
  const first:HistoryEntry[]=[];
  const analiza=await turn('analiza',promptAnaliza(product,page,ads),{history:first,minLength:200});
  const metodyka=await turn('metodyka',promptMetodyka(),{continueFrom:analiza.sesja,continueRuntime:analiza.runtime,history:first,minLength:200});
  const prompt=await turn('prompt',promptBadawczy(product),{continueFrom:metodyka.sesja,continueRuntime:metodyka.runtime,history:first,minLength:100});
  // Pogłębiony research: osobna sesja, ten sam prompt badawczy w ramie z zakazem zmyślania cytatów.
  const raport=await turn('badanie',oprawaBadania(prompt.odpowiedz),{deep:true,minLength:1500});
  // Rozmowa 2: raport jako podstawa → awatar → oferta → transkrypt → przekonania.
  const second:HistoryEntry[]=[];
  const podstawa=await turn('podstawa',promptPodstawa(product.name,raport.odpowiedz),{history:second});
  const awatar=await turn('awatar',promptAwatar(),{continueFrom:podstawa.sesja,continueRuntime:podstawa.runtime,history:second,minLength:300});
  const oferta=await turn('oferta',promptOferta(),{continueFrom:awatar.sesja,continueRuntime:awatar.runtime,history:second,minLength:300});
  const transkrypt=await turn('transkrypt',promptTranskrypt(),{continueFrom:oferta.sesja,continueRuntime:oferta.runtime,history:second,minLength:50});
  const przekonania=await turn('przekonania',promptPrzekonania(),{continueFrom:transkrypt.sesja,continueRuntime:transkrypt.runtime,history:second,minLength:300});
  await step('fakty');
  const fakty=await fleetJsonTurn(s,deps,{tool:'research_step',key:'fakty',label:stepLabel('fakty'),schema:KeyFacts,
    prompt:promptFakty({report:raport.odpowiedz,avatar:awatar.odpowiedz,offer:oferta.odpowiedz,beliefs:przekonania.odpowiedz})});

  const doc=async(name:string,key:StepKey,body:string)=>(await deps.saveDocument(s,name,`# ${stepLabel(key)} — ${product.name}\n\n${body}\n`,{research_step:key,research_session_id:s.id})).id;
  const documents={
    analiza_asset_id:await doc('research-1-analiza-strony.md','analiza',analiza.odpowiedz),
    prompt_asset_id:await doc('research-2-prompt-badawczy.md','prompt',prompt.odpowiedz),
    raport_asset_id:await doc('research-3-raport.md','badanie',raport.odpowiedz),
    awatar_asset_id:await doc('research-4-karta-awatara.md','awatar',awatar.odpowiedz),
    oferta_asset_id:await doc('research-5-brief-oferty.md','oferta',oferta.odpowiedz),
    przekonania_asset_id:await doc('research-6-przekonania.md','przekonania',przekonania.odpowiedz),
  };
  await deps.finishResult(s,{
    summary:`Research gotowy: raport, karta awatara, brief oferty, przekonania i kluczowe fakty dla „${product.name}”.`,
    warnings,sources:[...(page?[{title:'Strona konkurencji',url:page.url}]:[]),...extractSources(raport.odpowiedz)].filter((v,i,a)=>{try{new URL(v.url);}catch{return false;}return a.findIndex(x=>x.url===v.url)===i;}),
    research_version:1,product_name:product.name,page_url:page?.url??null,documents,key_facts:fakty.value,
  });
}
