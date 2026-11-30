import { z } from 'zod';
import { KnownToolError } from './types';
import { fleetJsonTurn, type ChainDeps } from './fleet-chain';
import * as M from './research-methodology';

// Marka po researchu: trzy kierunki, sprawdzenie nazw i trzy gotowe warianty logo.
// Każdy wariant powstaje jednym wywołaniem GPT Image, razem z nazwą marki.
// Bez ocen, wyboru AI i automatycznych poprawek. Operatorka wybiera zapisany plik.

export const LOGO_STYLES=['minimalistyczny','geometryczny','organiczny','premium','monogram','dynamiczny'] as const;
export type LogoStyle=typeof LOGO_STYLES[number];
/** Podpowiedzi stylów 1:1 z głównego panelu (generate-brand-logo, WARIANTY). */
export const LOGO_STYLE_HINTS:Record<LogoStyle,string>={
  minimalistyczny:'jedna mocna forma, dużo pustej przestrzeni',
  geometryczny:'z podstawowych figur, symetria; figury TWORZĄ znak, a nie ramę wokół niego',
  organiczny:'miękkie, płynne linie',
  premium:'smukła kreska, dużo powietrza; luksus z powściągliwości, nie z liczby detali',
  monogram:'pierwsza litera nazwy jako forma graficzna',
  dynamiczny:'skos, ostry kąt, wrażenie prędkości',
};
const LOGO_STYLE_EN:Record<LogoStyle,string>={
  minimalistyczny:'minimalist: one strong form, lots of empty space',
  geometryczny:'geometric: built from basic shapes with symmetry; the shapes FORM the mark, they are not a frame around it',
  organiczny:'organic: soft, flowing lines',
  premium:'premium: a thin refined stroke and lots of air; luxury through restraint, not through the number of details',
  monogram:'monogram: the first letter of the brand name as a graphic form',
  dynamiczny:'dynamic: a slant, a sharp angle, a sense of speed',
};
export const DOMYSLNA_INSTRUKCJA='Jeden prosty znak, czytelny w małym rozmiarze jak ikona aplikacji. JEDNO przedstawienie: jeden kształt, jedna rzecz — nigdy dwa motywy złączone ani dostawione obok.';
export const FORMA_TECHNICZNA='Płaska grafika wektorowa, kwadratowy kadr, bez cieni, bez gradientów, bez ramki.';
export const LOGO_COUNT=3;

const STYLE_ALIASES:Record<string,LogoStyle>={minimalist:'minimalistyczny',minimal:'minimalistyczny',minimalistyczne:'minimalistyczny',geometric:'geometryczny',geometryczne:'geometryczny',organic:'organiczny',organiczne:'organiczny',luxury:'premium',luksusowy:'premium',dynamic:'dynamiczny',dynamiczne:'dynamiczny',lettermark:'monogram',litera:'monogram'};
export function normalizeStyle(value:unknown):LogoStyle|null{
  const key=String(value??'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ł/g,'l').replace(/[^a-z]/g,'');
  if((LOGO_STYLES as readonly string[]).includes(key))return key as LogoStyle;
  return STYLE_ALIASES[key]??null;
}
/** Trzy miejsca na znaki rozdzielone między typy dobrane przez AI: 1 typ → 3×, 2 typy → 2+1, 3 typy → po jednym. */
export function logoPlan(types:LogoStyle[],count=LOGO_COUNT):LogoStyle[]{
  const unique=[...new Set(types)].slice(0,3);if(!unique.length)unique.push('minimalistyczny');
  return Array.from({length:count},(_,i)=>unique.length===1?unique[0]:unique.length===2?(i<count-1?unique[0]:unique[1]):unique[i%unique.length]);
}
export const initialOf=(name:string)=>(String(name).match(/\p{L}/u)?.[0]??'A').toLocaleUpperCase('pl-PL');
const slugOf=(name:string)=>String(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ł/g,'l').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'marka';

const Hex=z.string().trim().regex(/^#[0-9a-fA-F]{6}$/,'kolor w formacie #RRGGBB').transform(v=>v.toUpperCase());
const Font=z.object({family:z.string().trim().min(2).max(60),weight:z.coerce.number().int().min(100).max(900).catch(400)});
const Text=(max:number)=>z.preprocess(v=>v==null?'':Array.isArray(v)?v.join('; '):v,z.string().max(max)).transform(v=>v.trim());
const List=(max:number)=>z.preprocess(v=>v==null?[]:typeof v==='string'?[v]:v,z.array(z.preprocess(x=>typeof x==='string'?x:JSON.stringify(x),z.string())).max(max)).transform(v=>v.map(x=>x.trim()).filter(Boolean));
const Persona=z.object({name:Text(80),age:Text(200),situation:Text(400),pain:Text(400),looking_for:Text(400),where_buys:Text(300),decision_factors:Text(400),messages:Text(400)}).partial().passthrough();
export const Direction=z.object({
  name:z.string().trim().min(2).max(30),
  slogan:z.string().trim().min(2).max(90),
  alt_slogans:List(8).default([]),
  positioning:z.string().trim().min(10).max(700),
  short_desc:Text(300).default(''),long_desc:Text(1400).default(''),mission:Text(500).default(''),promise:Text(400).default(''),tone:Text(300).default(''),
  avoid:List(12).default([]),values:List(8).default([]),keywords:List(15).default([]),
  palette:z.object({primary:Hex,secondary:Hex,accent:Hex,bg:Hex,text:Hex,light:Hex,dark:Hex}),
  typography:z.object({headings:Font,body:Font}),
  personas:z.array(Persona).max(3).default([]),
  research_basis:List(6).refine(v=>v.length>=1,'Podaj co najmniej jeden punkt oparcia w researchu.'),
  logo_types:z.preprocess(v=>(Array.isArray(v)?v:[v]).map(normalizeStyle).filter(Boolean),z.array(z.enum(LOGO_STYLES)).min(1,'Wybierz od 1 do 3 typów znaku z listy.')).transform(v=>[...new Set(v)].slice(0,3)),
  logo_types_reason:Text(600).default(''),
  logo_idea:Text(600).default(''),
});
export type BrandDirection=z.infer<typeof Direction>&{name_check?:any};
export const Directions=z.object({directions:z.array(Direction).length(3),chosen:z.coerce.number().int().min(0).max(2),chosen_reason:Text(900).default('')});
export const Correction=z.object({direction:Direction,zmiany:Text(900).default('')});

export const PART_LABELS={nazwa:'Nazwa',kolory:'Kolory',logo:'Logo',calosc:'Całość'} as const;
const PART_SCOPE={
  nazwa:'zmieniasz name, slogan i alt_slogans; wszystkie pozostałe pola przepisz bez zmian',
  kolory:'zmieniasz wyłącznie palette (7 kolorów); wszystkie pozostałe pola przepisz bez zmian',
  logo:'zmieniasz wyłącznie logo_types, logo_types_reason i logo_idea (typy i motyw znaku); wszystkie pozostałe pola przepisz bez zmian',
} as const;
const NAME_RULES='Nazwa: krótka, chwytliwa i charakterystyczna, łatwa do wymówienia, zapamiętania i zapisania ze słuchu, dobrze wygląda w logo i budzi skojarzenie z korzyścią lub stylem życia. Unikaj zwykłych opisów funkcji, pojedynczych pospolitych słów, sztucznych zlepków oraz dodatków „Pro”, „Max” i „Tech”.';
const LOGO_TYPES_TEXT=LOGO_STYLES.map(style=>`- ${style}: ${LOGO_STYLE_HINTS[style]}`).join('\n');
const DIRECTION_SHAPE=`{"name":"…","slogan":"…","alt_slogans":["…"],"positioning":"…","short_desc":"…","long_desc":"…","mission":"…","promise":"…","tone":"…","avoid":["…"],"values":["…"],"keywords":["…"],
 "palette":{"primary":"#RRGGBB","secondary":"#RRGGBB","accent":"#RRGGBB","bg":"#RRGGBB","text":"#RRGGBB","light":"#RRGGBB","dark":"#RRGGBB"},
 "typography":{"headings":{"family":"…","weight":600},"body":{"family":"…","weight":400}},
 "personas":[{"name":"…","age":"…","situation":"…","pain":"…","looking_for":"…","where_buys":"…","decision_factors":"…","messages":"…"}],
 "research_basis":["fakt z researchu → decyzja marki"],"logo_types":["minimalistyczny"],"logo_types_reason":"…","logo_idea":"…"}`;

export type ResearchContext={facts:any;avatar:string;offer:string;beliefs:string;report:string};
const cap=(value:string,max:number)=>value.length>max?value.slice(0,max)+'\n…[skrócono]':value;
function researchBlock(ctx:ResearchContext,full=true){
  return [`=== KLUCZOWE FAKTY ===\n${JSON.stringify(ctx.facts??{},null,1)}`,
    ...(full?[`=== KARTA AWATARA ===\n${cap(ctx.avatar,8000)}`,`=== BRIEF OFERTY ===\n${cap(ctx.offer,6000)}`,`=== NIEZBĘDNE PRZEKONANIA ===\n${cap(ctx.beliefs,4000)}`,`=== FRAGMENT RAPORTU Z RESEARCHU ===\n${cap(ctx.report,12000)}`]:[])].join('\n\n');
}
const competitorLine=(product:any)=>product?.brand_name?`Marka konkurencji, na której się wzorujemy: „${product.brand_name}”${product.landing_page?` (${product.landing_page})`:''} — nie kopiuj jej nazwy, znaku ani hasła.`:'Nie kopiuj nazw, znaków ani haseł konkurencji.';

export function promptKierunki(product:any,ctx:ResearchContext,remark?:string|null){
  return `Jesteś strategiem marki i projektantem identyfikacji wizualnej. Budujesz NASZĄ nową markę dla produktu „${product?.name}” na rynek polski. Każda decyzja ma wynikać z researchu poniżej: kim jest klient, co go boli, czego pragnie, w co musi uwierzyć, żeby kupić, i jakie ma obiekcje.

TRYB ODPOWIEDZI
Pracuj wyłącznie na dostarczonym researchu. Nie używaj narzędzi, nie zapisuj ani nie sprawdzaj plików, nie wykonuj dodatkowych badań. Zwróć od razu sam obiekt JSON. Każde pole opisz zwięźle, bez powtarzania researchu; wiek persony podaj krótko i zachowaj oznaczenie hipotezy, jeśli nie jest ustalony.

ZADANIE
1. Przygotuj TRZY wyraźnie różne kierunki marki. Różnią się nazwą, pozycjonowaniem, tonem, paletą i typem znaku — to trzy realne alternatywy, nie trzy warianty jednej idei.
2. Wybierz jeden najlepszy kierunek dla tego produktu i tego klienta (chosen: 0, 1 albo 2) i uzasadnij wybór dwoma zdaniami (chosen_reason).

TOŻSAMOŚĆ: ${M.BRAND_IDENTITY}
${NAME_RULES}
${competitorLine(product)}
PALETA: ${M.BRAND_PALETTE}
TYPOGRAFIA: krój nagłówków i krój tekstu — prawdziwe, dostępne kroje z Google Fonts z polskimi znakami, pasujące do charakteru marki.
PERSONY: ${M.BRAND_PERSONAS}
SLOGANY: ${M.BRAND_SLOGANS}
POZYCJONOWANIE: jedno-dwa zdania: dla kogo jest marka, jaki problem rozwiązuje i czym różni się od konkurencji.
OPARCIE W RESEARCHU (research_basis): 2–5 krótkich punktów „fakt z researchu → decyzja marki”.

TYP ZNAKU: dla każdego kierunku wybierz od 1 do 3 typów znaku, które najlepiej pasują do charakteru tej marki — nie wszystkie. Kolejność ma znaczenie: pierwszy typ pasuje najbardziej.
${LOGO_TYPES_TEXT}
W logo_idea opisz jednym-dwoma zdaniami motyw znaku: jedna prosta rzecz związana z obietnicą marki, a nie rysunek produktu. W logo_types_reason napisz, dlaczego te typy.
${remark?`\nUWAGI OPERATORKI DO POPRZEDNIEJ PROPOZYCJI — uwzględnij je we wszystkich trzech kierunkach:\n${remark}\n`:''}
RESEARCH
${researchBlock(ctx)}

FORMAT ODPOWIEDZI
Wszystkie teksty po polsku. Cała odpowiedź ma być JEDNYM obiektem JSON, bez płotków \`\`\` i bez komentarza:
{"directions":[KIERUNEK,KIERUNEK,KIERUNEK],"chosen":0,"chosen_reason":"…"}
gdzie KIERUNEK ma dokładnie taki kształt:
${DIRECTION_SHAPE}`;
}

export function promptPoprawka(product:any,direction:BrandDirection,part:keyof typeof PART_SCOPE,remark:string,ctx:ResearchContext){
  const {name_check:_,...current}=direction as any;
  const rules=part==='nazwa'?`${NAME_RULES}\n${competitorLine(product)}\nSLOGANY: ${M.BRAND_SLOGANS}`:part==='kolory'?`PALETA: ${M.BRAND_PALETTE}`:`TYP ZNAKU (1–3 typy, pierwszy pasuje najbardziej):\n${LOGO_TYPES_TEXT}\nW logo_idea opisz motyw znaku: jedna prosta rzecz związana z obietnicą marki, nie rysunek produktu.`;
  return `Poprawiasz JEDNĄ część gotowego kierunku marki dla produktu „${product?.name}”, zgodnie z uwagą operatorki. Resztę zostaw dokładnie bez zmian.

CZĘŚĆ DO ZMIANY: ${PART_LABELS[part]} — ${PART_SCOPE[part]}.
UWAGA OPERATORKI: ${remark}

${rules}

OBECNY KIERUNEK (JSON):
${JSON.stringify(current,null,1)}

RESEARCH
${researchBlock(ctx,false)}

FORMAT ODPOWIEDZI
Ostatnią rzeczą, którą wypiszesz, ma być JEDEN obiekt JSON, bez płotków \`\`\` i bez komentarza:
{"direction":KIERUNEK,"zmiany":"jedno-dwa zdania po polsku: co zmieniłaś i dlaczego"}
gdzie KIERUNEK to cały kierunek w tym samym kształcie co wyżej.`;
}
/** Z poprawki bierzemy tylko zmienianą część — model nie może po cichu przestawić reszty marki. */
export function mergeCorrection(previous:BrandDirection,next:BrandDirection,part:keyof typeof PART_SCOPE):BrandDirection{
  if(part==='nazwa'){const {name_check:_,...rest}=previous as any;return {...rest,name:next.name,slogan:next.slogan,alt_slogans:next.alt_slogans};}
  if(part==='kolory')return {...previous,palette:next.palette};
  return {...previous,logo_types:next.logo_types,logo_types_reason:next.logo_types_reason,logo_idea:next.logo_idea};
}

/**
 * Nazwa marki w logo zawsze czarna (jasnokremowa nazwa „Nimo” na białym tle była
 * nieczytelna). Tło logo musi być więc jasne: ciemne tło z palety zamieniamy na białe.
 */
export const LOGO_NAME_COLOR='#111111';
export function logoBackground(bg:string){
  const m=/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(bg??'');if(!m)return '#FFFFFF';
  const [r,g,b]=m.slice(1).map(h=>parseInt(h,16)/255);
  return 0.2126*r+0.7152*g+0.0722*b>=0.75?bg.toUpperCase():'#FFFFFF';
}
export function markPrompt(d:BrandDirection,style:LogoStyle,variant:number,feedback?:string|null){
  const letter=initialOf(d.name);
  return [
    `Brand logo for "${d.name}". ${d.positioning}`,
    `Logo type — ${LOGO_STYLE_EN[style]}. (${LOGO_STYLE_HINTS[style]})`,
    d.logo_idea?`Motif idea: ${d.logo_idea}`:'',
    `${DOMYSLNA_INSTRUKCJA} One simple mark readable at small size like an app icon; ONE depiction — never two motifs merged or placed side by side.`,
    style==='monogram'
      ?`The symbol IS the single letter "${letter}" — the first letter of the brand name — reshaped into a graphic form. This one letterform is the whole mark; no other letters inside the symbol.`
      :'The symbol contains no letters or words.',
    `Place the brand name "${d.name}" once below the symbol in the ${d.typography.headings.family} typeface (weight ${d.typography.headings.weight}), color ${LOGO_NAME_COLOR} (black — always, whatever the palette). Exact spelling: ${[...d.name].join(' ')}. No other words, no slogan.`,
    `Colors: ${d.palette.primary} as the main color, optionally ${d.palette.accent} as a single accent, on a plain solid ${logoBackground(d.palette.bg)} background.`,
    FORMA_TECHNICZNA,'Flat vector graphic, square frame, no shadows, no gradients, no frame.',
    feedback?`Operator feedback on the previous logos (Polish, follow it): ${feedback}`:'',
    `Proposal ${variant+1} of ${LOGO_COUNT}: make it clearly different from the other proposals.`,
  ].filter(Boolean).join('\n');
}
export const brandColorsFromPalette=(palette:BrandDirection['palette'])=>Object.entries(palette).map(([role,hex])=>({role:role==='bg'?'background':role,hex}));

type Candidate={asset_id:string;style:LogoStyle};

async function researchContext(s:any,deps:ChainDeps,warnings:string[]):Promise<ResearchContext>{
  const research=s.input.previous?.research;const docs=research?.documents??{};
  const read=async(id:any,label:string)=>{if(typeof id!=='string')return '';try{return await deps.readAssetText(id,s.product_id);}catch{warnings.push(`Nie odczytano dokumentu researchu: ${label}.`);return '';}};
  return {facts:research?.key_facts??{},avatar:await read(docs.awatar_asset_id,'karta awatara'),offer:await read(docs.oferta_asset_id,'brief oferty'),beliefs:await read(docs.przekonania_asset_id,'przekonania'),report:await read(docs.raport_asset_id,'raport')};
}

async function generate(s:any,deps:ChainDeps,args:Record<string,any>,warnings:string[]){
  try{const r=await deps.toolCall(s,'generate_image',args);const asset=r?.assets?.[0];if(!asset)warnings.push(`Nie powstał plik: ${args.name}.`);return asset??null;}
  catch(error){if(error instanceof KnownToolError){warnings.push(`Generowanie „${args.name}”: ${error.message}`);return null;}throw error;}
}

/**
 * Jak Promise.all, ale czeka na WSZYSTKIE wywołania, zanim zgłosi błąd: płatna operacja, która jeszcze
 * trwa, nie może zostać porzucona w połowie, bo jej wynik i koszt muszą trafić do dziennika.
 */
export async function settleAll<T>(work:Promise<T>[]):Promise<T[]>{
  const settled=await Promise.allSettled(work);
  const failed=settled.find((r):r is PromiseRejectedResult=>r.status==='rejected');
  if(failed)throw failed.reason;
  return settled.map(r=>(r as PromiseFulfilledResult<T>).value);
}
async function checkNames(s:any,deps:ChainDeps,directions:BrandDirection[]){
  const checked:BrandDirection[]=[];
  for(const d of directions){
    if(d.name_check?.name===d.name){checked.push(d);continue;}
    try{const r=await deps.toolCall(s,'check_name',{name:d.name});checked.push({...d,name_check:r?{name:d.name,domain:r.domain,dns_exists:r.dns_exists===true,search_available:r.search?.available===true,results:(r.search?.results??[]).slice(0,3).map((x:any)=>({title:String(x.title??''),url:String(x.url??'')})),name_checks:r.name_checks??[]}:{name:d.name,name_checks:[]}});}
    catch(error){checked.push({...d,name_check:{name:d.name,error:error instanceof Error?error.message:String(error),name_checks:[]}});}
  }
  return checked;
}

export async function runBrand(s:any,deps:ChainDeps){
  const product=s.input.product;const options=s.input.options??{};const change=options.change??null;const warnings:string[]=[];
  const step=(n:number,label:string)=>deps.progress(s,n,`Marka ${n}/3: ${label}`);
  if(!s.input.previous?.research?.documents)throw new KnownToolError('Najpierw wykonaj research produktu („Research i marka”).');
  const base=options.from_session?(await deps.getSession(options.from_session)).result:null;
  if(change&&!Array.isArray(base?.directions))throw new KnownToolError('Wybrana wersja marki nie ma zapisanych kierunków do zmiany.');

  // 1. Kierunki marki
  let directions:BrandDirection[];let chosen:number;let chosenReason:string;let correctionNote:string|null=null;
  await step(1,change?'Zmiana według uwagi':'Trzy kierunki marki z researchu');
  if(!change||change.kind==='remark'&&change.part==='calosc'){
    const ctx=await researchContext(s,deps,warnings);
    const {value}=await fleetJsonTurn(s,deps,{tool:'brand_step',key:'kierunki',label:'Trzy kierunki marki',schema:Directions,prompt:promptKierunki(product,ctx,change?.text??null)});
    directions=value.directions as BrandDirection[];chosen=value.chosen;chosenReason=String(value.chosen_reason??'');
  }else if(change.kind==='direction'){directions=base.directions;chosen=change.index;chosenReason='Kierunek wybrany przez operatorkę.';}
  else if(change.kind==='logo'){directions=base.directions;chosen=base.chosen_direction;chosenReason=base.chosen_reason;}
  else{
    directions=[...base.directions];chosen=base.chosen_direction;chosenReason=base.chosen_reason;
    const ctx=await researchContext(s,deps,warnings);
    const {value}=await fleetJsonTurn(s,deps,{tool:'brand_step',key:`poprawka-${change.part}`,label:`Poprawka: ${PART_LABELS[change.part as keyof typeof PART_LABELS]}`,schema:Correction,prompt:promptPoprawka(product,directions[chosen],change.part,change.text,ctx)});
    directions[chosen]=mergeCorrection(directions[chosen],value.direction as BrandDirection,change.part);correctionNote=String(value.zmiany??'')||null;
  }

  // 2. Sprawdzenie nazw (DNS i publiczne wyniki; bez obietnicy prawnej)
  await step(2,'Sprawdzenie nazw');
  directions=await checkNames(s,deps,directions);
  const direction=directions[chosen];
  if(direction.name_check?.dns_exists)warnings.push(`Domena ${direction.name_check.domain} ma już DNS — nazwa „${direction.name}” może być zajęta.`);

  // Gotowe warianty z nazwą, bez oceny ani dodatkowego generowania po wyborze.
  const newLogos=!change||change.kind==='direction'||change.kind==='remark';
  let candidates:Candidate[];let selected:Candidate;
  if(!newLogos){
    candidates=(base.logo_candidates??[]).map((c:any)=>({asset_id:c.asset_id,style:c.style}));
    const found=candidates.find(c=>c.asset_id===change.asset_id);
    if(!found)throw new KnownToolError('Wybrane logo nie należy do zapisanych propozycji tej marki.');
    selected=found;
  }else{
    await step(3,'Trzy warianty logo');
    const plan=logoPlan(direction.logo_types);const feedback=change?.kind==='remark'&&change.part==='logo'?change.text:null;
    const drawn=await settleAll(plan.map((style,i)=>generate(s,deps,{prompt:markPrompt(direction,style,i,feedback),name:`logo-${slugOf(direction.name)}-${i+1}-${style}`,aspect_ratio:'1:1',purpose:'logo'},warnings)
      .then(asset=>asset?{asset_id:asset.id as string,style}:null)));
    candidates=drawn.filter((c):c is Candidate=>!!c);
    if(!candidates.length)throw new KnownToolError('Nie powstał żaden wariant logo.');
    selected=candidates[0];
  }

  const {name_check,...chosenDirection}=direction as any;
  // Pola kierunku najpierw: pola systemowe wyniku (podsumowanie, logo, zatwierdzenie) zawsze wygrywają.
  await deps.finishResult(s,{
    ...chosenDirection,
    summary:`Marka „${direction.name}” czeka na zatwierdzenie.`,warnings,sources:[],
    brand_flow:'research_v2',research_session_id:s.input.previous_sessions?.research??null,
    tagline:direction.slogan,
    colors:brandColorsFromPalette(direction.palette),
    logo_generation_mode:'variants_only',
    logo_mark_asset_id:selected.asset_id,logo_asset_id:selected.asset_id,logo_style:selected.style,
    logo_choice_reason:change?.kind==='logo'?'Wariant wybrany przez operatorkę.':null,
    logo_candidates:candidates,
    name_checks:name_check?.name_checks?.length?name_check.name_checks:[{source:'Sprawdzenie nazwy',url:'https://www.tmdn.org/tmview/',status:'manual_check_required',details:'Nie sprawdzono automatycznie.'}],
    name_check:name_check??null,
    directions,chosen_direction:chosen,chosen_reason:chosenReason,
    change:change?{...change,note:correctionNote}:null,based_on_session:options.from_session??null,
    approval:{status:'pending'},
  });
}
