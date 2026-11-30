import { z } from 'zod';
import { KnownToolError } from './types';
import { BladFloty } from './flota-blad';
import { parseJsonReply, type ChainDeps } from './fleet-chain';
import { LOGO_STYLES, LOGO_NAME_COLOR, logoBackground, logoPlan, markPrompt, brandColorsFromPalette, settleAll, normalizeStyle, type BrandDirection, type LogoStyle } from './brand-chain';

const Hex=z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(v=>v.toUpperCase());
export const Palette=z.object({primary:Hex,secondary:Hex,accent:Hex,bg:Hex,text:Hex,light:Hex,dark:Hex});
/** Paleta do wyboru: kilka różnorodnych palet zamiast jednej. */
export const PaletteOption=z.object({nazwa:z.string().trim().min(1).max(40),nastroj:z.string().trim().max(160).default(''),palette:Palette});
export const VisualBrief=z.object({
  name:z.string().trim().min(2).max(30),
  palette:Palette,
  palette_options:z.array(PaletteOption).max(3).default([]),
  logo_types:z.array(z.enum(LOGO_STYLES)).min(1).max(3),
  logo_idea:z.string().trim().max(200),
  /** Inne propozycje nazwy w tym samym duchu. */
  name_options:z.array(z.string().trim().min(2).max(30)).max(6).default([]),
});
const hexSchema={type:'string',pattern:'^#[0-9a-fA-F]{6}$'};
const paletteSchema={type:'object',additionalProperties:false,required:['primary','secondary','accent','bg','text','light','dark'],properties:Object.fromEntries(['primary','secondary','accent','bg','text','light','dark'].map(role=>[role,hexSchema]))};
const schema={type:'object',additionalProperties:false,required:['name','palette_options','chosen_palette','logo_types','logo_idea','name_options'],properties:{
  name:{type:'string',minLength:2,maxLength:30},
  name_options:{type:'array',minItems:3,maxItems:5,items:{type:'string',minLength:2,maxLength:30}},
  palette_options:{type:'array',minItems:3,maxItems:3,items:{type:'object',additionalProperties:false,required:['nazwa','nastroj','palette'],properties:{nazwa:{type:'string',maxLength:40},nastroj:{type:'string',maxLength:160},palette:paletteSchema}}},
  chosen_palette:{type:'integer',minimum:0,maximum:2},
  logo_types:{type:'array',minItems:1,maxItems:3,items:{type:'string',enum:LOGO_STYLES}},
  logo_idea:{type:'string',maxLength:200},
}};
export type Brief=z.infer<typeof VisualBrief>;
/** Odpowiedź modelu: trzy palety i numer wybranej (starsze odpowiedzi — jedna paleta). */
export const ModelBrief=VisualBrief.omit({palette:true}).extend({palette:Palette.optional(),chosen_palette:z.number().int().min(0).max(2).default(0)})
  .transform(({chosen_palette,...v})=>({...v,palette:v.palette_options[chosen_palette]?.palette??v.palette_options[0]?.palette??v.palette}))
  .refine((v):v is Brief=>!!v.palette,'Brak palety.');
/** Domyślna paleta modeli: morski/ciemnozielony albo granat z miodowym akcentem na złamanej bieli. */
export const PALETTE_DIVERSITY='Każda z 3 palet z INNEJ rodziny barw i w innym nastroju (np. ciepła i ziemista, chłodna i świeża, odważna i kontrastowa), dopasowana do produktu i klienta z researchu; kolor główny i akcent wyraźnie różne między paletami. NIE używaj zestawu, który mają już prawie wszystkie nasze marki: morski, ciemnozielony albo granatowy kolor główny z miodowym/pomarańczowym akcentem na złamanej bieli. Tło (bg) może być jasne albo w kolorze marki — tekst ma być czytelny.';
export const PALETTE_RULES=`${PALETTE_DIVERSITY} W chosen_palette podaj numer palety, która najlepiej pasuje do produktu.`;
// Jedna angielska marka na wszystkie rynki: tylko litery a–z, żeby ta sama nazwa, logo i domena .com działały wszędzie.
export const NAME_RULES='angielska, krótka, chwytliwa i charakterystyczna, łatwa do wymówienia, zapamiętania i zapisania ze słuchu po angielsku, polsku, niemiecku i francusku, dobrze wygląda w logo; wyłącznie litery a–z (3–20, bez polskich znaków, cyfr, spacji i myślników); bez dodatków „Pro”, „Max”, „Tech” i bez zwykłego opisu funkcji';
export const BRAND_NAME=/^[A-Za-z]{3,20}$/;
const sameName=(a:string,b:string)=>a.trim().toLocaleLowerCase('pl-PL')===b.trim().toLocaleLowerCase('pl-PL');
/** Propozycje bez nazwy głównej i bez powtórek. */
export const nameOptions=(name:string,options:string[])=>options.map(o=>o.trim()).filter((o,i,all)=>o&&!sameName(o,name)&&all.findIndex(x=>sameName(x,o))===i).slice(0,6);
const typography={headings:{family:'Karla',weight:600},body:{family:'Karla',weight:400}};

export function visualPrompt(s:any,current:Brief|null){
  const change=s.input.options?.change;
  const used=(Array.isArray(s.input.options?.used_palettes)?s.input.options.used_palettes:[]).map(String).slice(0,40);
  return `Dobierz wyłącznie paletę i prosty motyw logo dla produktu ${JSON.stringify(s.input.product?.name)} na podstawie GOTOWEGO researchu poniżej. Jeden zestaw, bez kierunków marki, person, sloganów i dodatkowych badań. Zwróć tylko JSON zgodny ze schematem.
Nazwa: ${current?`zachowaj dokładnie ${JSON.stringify(current.name)}, chyba że uwaga dotyczy nazwy.`:'wybierz jedną krótką nazwę do umieszczenia w logo.'} Nie kopiuj marki konkurencji ${JSON.stringify(s.input.product?.brand_name??'')}.
Inne nazwy (name_options): ${change?.kind==='names'?`zaproponuj 4 NOWE nazwy, różne od ${JSON.stringify([current?.name,...(current?.name_options??[])].filter(Boolean))}`:'zaproponuj 4 inne nazwy w tym samym duchu, różne od siebie i od nazwy głównej'} — każda ${NAME_RULES}.
Palety (palette_options): ${change?.kind==='palettes'?`3 NOWE palety, inne niż obecna i dotychczasowe propozycje ${JSON.stringify((current?.palette_options??[]).map(o=>o.palette.primary).concat(current?[current.palette.primary]:[]))}. `:''}3 propozycje, każda z nazwą (nazwa), nastrojem w kilku słowach (nastroj) i kolorami primary, secondary, accent, bg, text, light, dark. ${PALETTE_RULES}${used.length?` Kolory główne/akcenty innych naszych marek — Twoje palety mają się od nich wyraźnie różnić: ${used.join(', ')}.`:''}
Wybierz 1–3 typy logo z listy ${LOGO_STYLES.join(', ')} i jeden motyw (najwyżej jedno zdanie).
${current?`Obecny zestaw: ${JSON.stringify(current)}`:''}
${change?.kind==='remark'?`Uwaga operatorki (${change.part}): ${change.text}. Zmieniaj tylko wskazaną część.`:''}
Gotowy research: ${JSON.stringify(s.input.previous.research.key_facts??{}).slice(0,10000)}`;
}

/** Nowy zestaw z odpowiedzi modelu albo agenta, zawężony do części, której dotyczy zmiana. */
export function mergeBrief(change:any,current:Brief|null,next:Brief):Brief{
  const part=change?.part;
  if(!current||part==='calosc')return next;
  if(change?.kind==='names')return {...current,name_options:nameOptions(current.name,next.name_options)};
  if(change?.kind==='palettes')return {...current,palette_options:next.palette_options};
  if(part==='nazwa')return {...current,name:next.name,name_options:nameOptions(next.name,next.name_options)};
  if(part==='kolory')return {...current,palette:next.palette,palette_options:next.palette_options};
  return {...next,name:current.name,name_options:current.name_options};
}
/** Zapisany zestaw, który zmieniamy: wersja wskazana w zmianie, a bez niej poprzednia marka produktu. */
export function savedBrief(s:any,base:any):Brief|null{
  const change=s.input.options?.change;
  const source=change?.kind==='direction'?base.directions?.[change.index]:base??s.input.previous?.brand;
  const parsed=VisualBrief.safeParse(source?{...source,logo_idea:String(source.logo_idea??'').slice(0,200),logo_types:source.logo_types??['minimalistyczny'],palette_options:(source.palette_options??[]).slice(0,3)}:null);
  return parsed.success?parsed.data:null;
}
// Kształty wyników marki — wspólne dla przepływu z jednym pytaniem i dla marki jako sesji agenta (brand-session.ts).
/** Zestaw z gotowymi wariantami logo; pierwszy jest bieżącym logo. */
export function variantsResult(s:any,config:Brief,candidates:{asset_id:string;style:string}[],warnings:string[]){
  const options=s.input.options??{};const selected=candidates[0];
  return {
    ...config,typography,colors:brandColorsFromPalette(config.palette),
    summary:`Logo i paleta „${config.name}” czekają na zatwierdzenie.`,warnings,sources:[],
    brand_flow:'research_v2',brand_scope:'visual_v1',research_session_id:s.input.previous_sessions?.research??null,
    logo_generation_mode:'variants_only',logo_asset_id:selected.asset_id,logo_mark_asset_id:selected.asset_id,logo_style:selected.style,logo_candidates:candidates,
    approval:{status:'pending'},change:options.change??null,based_on_session:options.from_session??null,
  };
}
/** Poprawione obecne logo (jedna grafika); poprzednie zostaje do wyboru. */
export function logoFixResult(s:any,base:any,current:Brief,id:string,palette:Brief['palette']){
  const change=s.input.options.change;
  const candidates=[{asset_id:id,style:base.logo_style??'poprawka',edited_from:base.logo_asset_id,remark:change.text},...(base.logo_candidates??[]).filter((c:any)=>c.asset_id!==id)];
  return {...base,palette,colors:brandColorsFromPalette(palette),logo_asset_id:id,logo_mark_asset_id:id,logo_candidates:candidates,logo_choice_reason:null,
    summary:`Poprawione logo „${current.name}” czeka na zatwierdzenie.`,warnings:[],approval:{status:'pending'},change,based_on_session:s.input.options.from_session};
}
/** Wybrana paleta; obecne logo przemalowane (logo=id nowej grafiki) albo bez logo. */
export function paletteChoiceResult(s:any,base:any,current:Brief,option:any,logo:string|null){
  const change=s.input.options.change;const palette=Palette.parse(option.palette);
  const id=logo??base.logo_asset_id;
  const candidates=logo?[{asset_id:logo,style:base.logo_style??'paleta',edited_from:base.logo_asset_id,palette:option.nazwa},...(base.logo_candidates??[]).filter((c:any)=>c.asset_id!==logo)]:base.logo_candidates??[];
  return {...base,palette,colors:brandColorsFromPalette(palette),palette_name:option.nazwa,logo_asset_id:id,logo_mark_asset_id:id,logo_candidates:candidates,logo_choice_reason:null,
    summary:`Marka „${current.name}” w palecie „${option.nazwa}” czeka na zatwierdzenie.`,warnings:[],approval:{status:'pending'},change,based_on_session:s.input.options.from_session};
}
// ── Zestawy marki: kilka wersji loga i palety; zmiana palety nie rysuje loga od nowa. Zestaw = paleta i logo narysowane w tej palecie. Wybór zestawu nic nie rysuje. Wynik trzyma
// dotychczasowe pola wybranego zestawu (palette, colors, logo_asset_id…), bo czytają je sklep, kopie i własne kreacje.
export const SET_COUNT=3;
const BrandSetSchema=z.object({palette_name:z.string().trim().min(1).max(60),mood:z.string().max(160).catch(''),palette:Palette,
  logo_asset_id:z.string().min(1),logo_style:z.string().min(1).catch('minimalistyczny'),logo_idea:z.string().max(200).catch('')});
export type BrandSet=z.infer<typeof BrandSetSchema>;
/** Zestawy zapisanej wersji marki; null — wersja sprzed zestawów (paleta i warianty logo jak dotąd). */
export function savedSets(result:any):BrandSet[]|null{
  if(!Array.isArray(result?.sets)||!result.sets.length)return null;
  const sets=result.sets.map((set:any)=>BrandSetSchema.safeParse(set));
  return sets.every((p:any)=>p.success)?sets.map((p:any)=>p.data):null;
}
const chosenOf=(result:any,sets:BrandSet[])=>Number.isInteger(result?.chosen_set)&&sets[result.chosen_set]?result.chosen_set as number:0;
/** Wpis logo zestawu z migawką palety — przywrócone logo wraca razem z kolorami, w których powstało. */
const setCandidate=(set:BrandSet,index:number,extra:Record<string,unknown>={})=>({asset_id:set.logo_asset_id,style:set.logo_style,set:index,palette_name:set.palette_name,palette:set.palette,...extra});
/** Wcześniejsze logo zestawów (poprawki i poprzednie zestawy) — tylko te z migawką palety, najwyżej 12. */
const history=(candidates:any,sets:BrandSet[])=>(Array.isArray(candidates)?candidates:[])
  .filter((c:any)=>c?.asset_id&&Palette.safeParse(c.palette).success&&!sets.some(set=>set.logo_asset_id===c.asset_id)).slice(0,12);
/** Pola wybranego zestawu w dotychczasowym kształcie; palette_options i logo_types odpowiadają zestawom dla starszych odbiorców. */
function setFields(sets:BrandSet[],chosen:number){
  const set=sets[chosen];const types=[...new Set(sets.map(x=>normalizeStyle(x.logo_style)).filter((v):v is LogoStyle=>!!v))];
  return {sets,chosen_set:chosen,palette:set.palette,palette_name:set.palette_name,colors:brandColorsFromPalette(set.palette),
    palette_options:sets.map(x=>({nazwa:x.palette_name,nastroj:x.mood,palette:x.palette})),logo_types:types.length?types:['minimalistyczny'],logo_idea:set.logo_idea,
    logo_asset_id:set.logo_asset_id,logo_mark_asset_id:set.logo_asset_id,logo_style:set.logo_style};
}
/** Nowe zestawy (nowa marka, „Nowe zestawy”, nowa nazwa). earlier — wcześniejsze logo zestawów tej samej nazwy do przywrócenia. */
export function setsResult(s:any,brief:{name:string;name_options:string[]},sets:BrandSet[],chosen:number,warnings:string[],earlier:any[]=[]){
  const options=s.input.options??{};
  return {name:brief.name,name_options:brief.name_options,...setFields(sets,chosen),typography,
    summary:`Logo i paleta „${brief.name}” czekają na zatwierdzenie.`,warnings,sources:[],
    brand_flow:'research_v2',brand_scope:'visual_v1',research_session_id:s.input.previous_sessions?.research??null,
    logo_generation_mode:'variants_only',logo_candidates:[...sets.map((set,i)=>setCandidate(set,i)),...history(earlier,sets)],
    approval:{status:'pending'},change:options.change??null,based_on_session:options.from_session??null};
}
/** Wybór zestawu: zero wywołań, logo i paleta zestawu stają się marką. */
export function setChoiceResult(s:any,base:any,index:number){
  const sets=savedSets(base);if(!sets?.[index])throw new KnownToolError('Tego zestawu nie ma w tej wersji marki.');
  const change=s.input.options.change;
  return {...base,...setFields(sets,index),logo_choice_reason:null,summary:`Marka „${base.name}” w zestawie „${sets[index].palette_name}” czeka na zatwierdzenie.`,
    warnings:[],approval:{status:'pending'},change,based_on_session:s.input.options.from_session};
}
/** Przywrócone wcześniejsze logo zastępuje wybrany zestaw (razem ze swoją paletą); zastąpione zostaje we wcześniejszych wersjach. */
export function setRestoreResult(s:any,base:any,candidate:any){
  const sets=[...savedSets(base)!];const i=chosenOf(base,sets);const palette=Palette.safeParse(candidate.palette);
  sets[i]={...sets[i],logo_asset_id:String(candidate.asset_id),logo_style:String(candidate.style||sets[i].logo_style),
    ...(palette.success?{palette:palette.data,palette_name:String(candidate.palette_name||sets[i].palette_name)}:{})};
  const candidates=[setCandidate(sets[i],i),...(base.logo_candidates??[]).filter((c:any)=>c.asset_id!==candidate.asset_id)];
  return {...base,...setFields(sets,i),logo_candidates:candidates,logo_choice_reason:null,summary:`Przywrócone logo „${base.name}” czeka na zatwierdzenie.`,
    warnings:[],approval:{status:'pending'},change:s.input.options.change,based_on_session:s.input.options.from_session};
}
/** „Popraw logo” zestawu: zmienia się tylko logo wybranego zestawu (przy uwadze o kolorach także jego paleta). */
export function setLogoFixResult(s:any,base:any,id:string,palette:Brief['palette'],paletteName?:string|null){
  const change=s.input.options.change;const sets=[...savedSets(base)!];const i=chosenOf(base,sets);const old=sets[i];
  const recolored=JSON.stringify(palette)!==JSON.stringify(old.palette);
  sets[i]={...old,logo_asset_id:id,palette,...(recolored?{palette_name:String(paletteName||old.palette_name).slice(0,60),mood:''}:{})};
  const candidates=[setCandidate(sets[i],i,{edited_from:old.logo_asset_id,remark:change.text}),...(base.logo_candidates??[]).filter((c:any)=>c.asset_id!==id)];
  return {...base,...setFields(sets,i),logo_candidates:candidates,logo_choice_reason:null,summary:`Poprawione logo „${base.name}” czeka na zatwierdzenie.`,
    warnings:[],approval:{status:'pending'},change,based_on_session:s.input.options.from_session};
}
/** Prompty logo zestawów: każdy zestaw rysowany swoją paletą, typem i motywem. */
export function setPrompts(name:string,sets:{palette:Brief['palette'];logo_type:LogoStyle;logo_idea?:string}[],feedback:string|null=null){
  return sets.map((set,i)=>({set:i+1,style:set.logo_type,
    prompt:markPrompt({name,palette:set.palette,logo_types:[set.logo_type],logo_idea:set.logo_idea??'',typography,positioning:''} as unknown as BrandDirection,set.logo_type,i,feedback)}));
}

/** Same nowe propozycje nazw albo palet: logo i obecne kolory zostają. Zatwierdzona marka zostaje zatwierdzona, bez ponownego kopiowania reklam. */
export function proposalsResult(s:any,base:any,current:Brief,patch:{name_options:string[]}|{palette_options:Brief['palette_options']}){
  const change=s.input.options.change;
  const approval=base.approval?.status==='approved'?{...base.approval,auto_copy:false}:{status:'pending'};
  return {...base,...patch,summary:'name_options' in patch?`Nowe propozycje nazwy dla „${current.name}”.`:`Nowe propozycje palet dla „${current.name}”.`,warnings:[],approval,change,based_on_session:s.input.options.from_session};
}

async function brief(s:any,deps:ChainDeps,current:Brief|null):Promise<Brief>{
  const prompt=visualPrompt(s,current);
  const call=await deps.reserve(s,'brand_visual_brief',{session:s.id,prompt});
  let result:any;
  if(call.cached){
    if(call.status!=='complete')throw call.status==='failed'?new KnownToolError('Dobór palety nie powiódł się. Wznów etap.'):new Error('Nieznany wynik doboru palety. Nie ponowiono płatnego wywołania.');
    result=call.result;
  }else{
    try{result=await deps.fleet.pytanie({prompt,schema,czekajSek:120,label:'Paleta i motyw logo'});}
    catch(error){const known=error instanceof BladFloty&&[400,401,403,404,409,422,424,429].includes(error.kod);await deps.failCall(call,error,known);throw error;}
    // Rozliczamy odebraną odpowiedź przed walidacją, także gdy model odda zły format.
    await deps.complete(call,result,true);
  }
  try{
    return mergeBrief(s.input.options?.change,current,ModelBrief.parse(result.dane??parseJsonReply(result.odpowiedz??'')) as Brief);
  }catch(error){
    await deps.discard([call.id],'Niepoprawny format palety i motywu logo.');
    throw new KnownToolError('Model oddał niepoprawny zestaw kolorów. Nie uruchomiono automatycznej poprawki.');
  }
}

/** Uwaga do logo o kolorach — wtedy zmieniamy też kolory marki, żeby logo, paleta i kreacje się zgadzały. */
export const COLOR_REMARK=/kolor|barw|czerwon|zielon|niebiesk|granat|błękit|żółt|pomarańcz|fiolet|róż|czarn|biał|szar|brąz|beż|turkus|złot|srebr|ciemn|jasn|#[0-9a-f]{6}/i;
/** Poprawka TEGO logo według uwagi operatorki: reszta znaku, krój i nazwa bez zmian. */
export function logoEditPrompt(o:{name:string;text:string;palette?:Brief['palette']|null}){
  return [`Edit the brand logo shown in the reference image (brand name "${o.name}").`,
    `Requested change (written in Polish by the operator — apply exactly this): ${o.text}`,
    `Keep everything else identical: the symbol's shape, proportions and composition, the typeface, the layout and the exact spelling ${[...o.name].join(' ')}.`,
    o.palette?`Brand colors after the change: main ${o.palette.primary}, accent ${o.palette.accent}, background ${logoBackground(o.palette.bg)}.`:'',
    `The brand name is always written in black ${LOGO_NAME_COLOR} on a light background, clearly readable — whatever the other colors.`,
    'Flat vector logo, square frame, plain solid background, no shadows, no gradients, no mockup, no extra words.'].filter(Boolean).join('\n');
}

/** Wybrana albo wpisana nazwa; poprzednia zostaje wśród propozycji. */
export const namedBrief=(current:Brief,name:string):Brief=>({...current,name:name.trim(),name_options:nameOptions(name,[current.name,...current.name_options])});
/** Prompty trzech wariantów logo (typy rozdzielone przez logoPlan); feedback — uwaga operatorki do poprzednich logo. */
export function logoPrompts(config:Pick<Brief,'name'|'palette'|'logo_types'|'logo_idea'>,feedback:string|null=null){
  const direction={...config,typography,positioning:''} as unknown as BrandDirection;
  return logoPlan(config.logo_types).map((style,i)=>({style,prompt:markPrompt(direction,style,i,feedback)}));
}

/** Rysuje logo zestawów (każde w palecie swojego zestawu); nieudany zestaw znanym błędem dostawcy odpada z ostrzeżeniem. */
async function drawSets(s:any,deps:ChainDeps,name:string,specs:Omit<BrandSet,'logo_asset_id'>[],warnings:string[]){
  const prompts=setPrompts(name,specs.map(x=>({palette:x.palette,logo_type:normalizeStyle(x.logo_style)??'minimalistyczny',logo_idea:x.logo_idea})));
  const drawn=await settleAll(prompts.map(async({prompt,style},i)=>{
    try{
      const r=await deps.toolCall(s,'generate_image',{prompt,name:`logo-zestaw-${i+1}-${style}`,aspect_ratio:'1:1',purpose:'logo'});
      if(r?.assets?.[0])return {...specs[i],logo_asset_id:String(r.assets[0].id)} as BrandSet;
      warnings.push(`Nie powstał zestaw ${i+1}.`);return null;
    }catch(error){if(!(error instanceof KnownToolError))throw error;warnings.push(`Zestaw ${i+1}: ${error.message}`);return null;}
  }));
  return drawn;
}
/** Zestawy z trzech palet modelu: typy znaku rozdzielone przez logoPlan, wspólny motyw. */
const setSpecs=(config:Brief)=>{const plan=logoPlan(config.logo_types);
  return config.palette_options.slice(0,SET_COUNT).map((o,i)=>({palette_name:o.nazwa,mood:o.nastroj,palette:o.palette,logo_style:plan[i],logo_idea:config.logo_idea}));};
/** Wynik z narysowanych zestawów; wybrany zostaje wskazany (albo pierwszy, gdy wskazany nie powstał). */
function finishSets(s:any,brief:{name:string;name_options:string[]},drawn:(BrandSet|null)[],chosen:number,warnings:string[],earlier:any[]=[]){
  const sets=drawn.filter((x):x is BrandSet=>!!x);
  if(!sets.length)throw new KnownToolError('Nie powstał żaden zestaw logo i palety.');
  return setsResult(s,brief,sets,Math.max(0,sets.indexOf(drawn[chosen]!)),warnings,earlier);
}

export async function runBrand(s:any,deps:ChainDeps){
  if(!s.input.previous?.research?.key_facts)throw new KnownToolError('Najpierw wykonaj research produktu.');
  const options=s.input.options??{};const change=options.change;
  const base=options.from_session?(await deps.getSession(options.from_session)).result:null;
  if(change&&!base)throw new KnownToolError('Brak zapisanej wersji marki.');
  const sets=savedSets(base);
  let config:Brief;
  if(change?.kind==='logo'){
    const candidate=(base.logo_candidates??[]).find((c:any)=>c.asset_id===change.asset_id);
    if(!candidate)throw new KnownToolError('Wybrane logo nie należy do zapisanych wariantów.');
    if(sets){
      const index=sets.findIndex(set=>set.logo_asset_id===candidate.asset_id);
      await deps.finishResult(s,index>=0?setChoiceResult(s,base,index):setRestoreResult(s,base,candidate));
      return;
    }
    await deps.finishResult(s,{...base,logo_asset_id:candidate.asset_id,logo_mark_asset_id:candidate.asset_id,logo_style:candidate.style,logo_choice_reason:null,approval:{status:'pending'},change,based_on_session:options.from_session});
    return;
  }
  // Wybór zestawu: logo i paleta zestawu bez żadnego wywołania.
  if(change?.kind==='palette'&&sets){await deps.finishResult(s,setChoiceResult(s,base,change.index));return;}
  const current=savedBrief(s,base);
  // „Popraw logo” (np. inny kolor): poprawiamy
  // obecne logo zamiast rysować trzy nowe; przy zmianie koloru dobieramy też paletę; poprzednie logo zostaje do wyboru.
  if(change?.kind==='remark'&&change.part==='logo'&&base?.logo_asset_id&&current){
    await deps.progress(s,1,'Marka: poprawka logo');
    const palette=COLOR_REMARK.test(change.text)?(await brief(s,deps,current)).palette:current.palette;
    const r=await deps.toolCall(s,'generate_image',{prompt:logoEditPrompt({name:current.name,text:change.text,palette:palette===current.palette?null:palette}),name:'logo-poprawka',aspect_ratio:'1:1',purpose:'logo',reference_asset_ids:[base.logo_asset_id]});
    const id=r?.assets?.[0]?.id;if(!id)throw new KnownToolError('Nie powstała poprawiona wersja logo. Wznów etap albo spróbuj innej uwagi.');
    await deps.finishResult(s,sets?setLogoFixResult(s,base,String(id),palette):logoFixResult(s,base,current,String(id),palette));
    return;
  }
  if(change?.kind==='palette'){
    // Wersja sprzed zestawów: wybrana paleta przemalowuje obecne logo — kształt i nazwa zostają, poprzednie logo do wyboru.
    const option=(base.palette_options??[])[change.index];
    if(!current||!option)throw new KnownToolError('Tej palety nie ma w propozycjach tej marki.');
    const palette=Palette.parse(option.palette);
    await deps.progress(s,1,`Marka: paleta „${option.nazwa}”`);
    let logo:string|null=null;
    if(base.logo_asset_id){
      const r=await deps.toolCall(s,'generate_image',{prompt:logoEditPrompt({name:current.name,text:`Zmień kolory logo na paletę „${option.nazwa}”.`,palette}),name:'logo-paleta',aspect_ratio:'1:1',purpose:'logo',reference_asset_ids:[base.logo_asset_id]});
      const id=r?.assets?.[0]?.id;if(!id)throw new KnownToolError('Nie powstało logo w nowych kolorach. Wznów etap albo wybierz inną paletę.');
      logo=String(id);
    }
    await deps.finishResult(s,paletteChoiceResult(s,base,current,option,logo));
    return;
  }
  if(change?.kind==='palettes'){
    // „Nowe zestawy”: trzy nowe palety, każda z własnym logo; nazwa zostaje, wcześniejsze logo zestawów do przywrócenia.
    // Z nazwą wybraną przez operatorkę to samo zlecenie rysuje logo zestawów od razu z nową nazwą (stara trafia do propozycji).
    if(!current)throw new KnownToolError('Brak zapisanej marki, do której można dobrać zestawy.');
    const named=change.name?namedBrief(current,change.name):current;
    await deps.progress(s,1,'Marka 1/2: Nowe palety');
    const next=await brief(s,deps,current);
    await deps.progress(s,2,change.name?`Marka 2/2: Logo każdego zestawu z nazwą „${named.name}”`:'Marka 2/2: Logo każdego zestawu');
    const warnings:string[]=[];const specs=setSpecs(next);
    if(!specs.length)throw new KnownToolError('Model nie zaproponował nowych palet. Spróbuj ponownie.');
    await deps.finishResult(s,finishSets(s,named,await drawSets(s,deps,named.name,specs,warnings),0,warnings,named.name===current.name?base.logo_candidates:[]));
    return;
  }
  if(change?.kind==='names'){
    // Same propozycje nazw: logo i paleta zostają, nic nie rysujemy.
    if(!current)throw new KnownToolError('Brak zapisanej marki, do której można dobrać nazwy.');
    await deps.progress(s,1,'Marka: nowe propozycje nazwy');
    const next=await brief(s,deps,current);
    // Marka się nie zmienia: zatwierdzona zostaje zatwierdzona, ale bez ponownego automatycznego kopiowania reklam.
    await deps.finishResult(s,proposalsResult(s,base,current,{name_options:next.name_options}));
    return;
  }
  if(change?.kind==='name'){
    // Wybrana albo wpisana nazwa: logo zawiera nazwę, więc logo rysujemy od nowa (w zestawach — każde w palecie zestawu).
    if(!current)throw new KnownToolError('Brak zapisanej palety i motywu logo.');
    config=namedBrief(current,change.name);
  }else if(change?.kind==='direction'||change?.kind==='remark'&&change.part==='logo'){
    if(!current)throw new KnownToolError('Brak zapisanej palety i motywu logo.');
    config=current;
  }else{
    await deps.progress(s,1,'Marka 1/2: Paleta, nazwy i motyw logo z gotowego researchu');
    config=await brief(s,deps,current);
    config={...config,name_options:nameOptions(config.name,config.name_options)};
  }
  const feedback=change?.kind==='remark'&&change.part==='logo'?change.text:null;
  // Nowa nazwa w zestawach: palety, typy i motywy zestawów zostają.
  if(sets&&(change?.kind==='name'||change?.kind==='remark'&&change.part==='nazwa')){
    await deps.progress(s,2,'Marka 2/2: Logo każdego zestawu z nową nazwą');
    const warnings:string[]=[];
    await deps.finishResult(s,finishSets(s,config,await drawSets(s,deps,config.name,sets,warnings),chosenOf(base,sets),warnings));
    return;
  }
  // Nowe palety (nowa marka, uwaga o kolorach albo całości): trzy zestawy, każdy z logo w swojej palecie.
  if(change?.kind!=='name'&&change?.kind!=='direction'&&!(change?.kind==='remark'&&['logo','nazwa'].includes(change.part))&&config.palette_options.length>=2){
    await deps.progress(s,2,'Marka 2/2: Logo każdego zestawu');
    const warnings:string[]=[];const specs=setSpecs(config);
    const chosen=Math.max(0,specs.findIndex(x=>JSON.stringify(x.palette)===JSON.stringify(config.palette)));
    // Ta sama nazwa: wcześniejsze logo zestawów zostają do przywrócenia.
    const earlier=base&&base.name===config.name?base.logo_candidates:!base&&current?.name===config.name?s.input.previous?.brand?.logo_candidates:[];
    await deps.finishResult(s,finishSets(s,config,await drawSets(s,deps,config.name,specs,warnings),chosen,warnings,earlier??[]));
    return;
  }
  await deps.progress(s,2,'Marka 2/2: Trzy warianty logo');
  const warnings:string[]=[];
  const drawn=await settleAll(logoPrompts(config,feedback).map(async({style,prompt},i)=>{
    try{
      const r=await deps.toolCall(s,'generate_image',{prompt,name:`logo-${i+1}-${style}`,aspect_ratio:'1:1',purpose:'logo'});
      if(r?.assets?.[0])return {asset_id:String(r.assets[0].id),style};
      warnings.push(`Nie powstał wariant logo ${i+1}.`);return null;
    }catch(error){if(!(error instanceof KnownToolError))throw error;warnings.push(`Logo ${i+1}: ${error.message}`);return null;}
  }));
  const candidates=drawn.filter((c):c is NonNullable<typeof c>=>!!c);
  if(!candidates.length)throw new KnownToolError('Nie powstał żaden wariant logo.');
  await deps.finishResult(s,variantsResult(s,config,candidates,warnings));
}
