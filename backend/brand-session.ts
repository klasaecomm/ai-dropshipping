// Marka jako jedna sesja agenta (jeden etap = jedna sesja). Agent w środowisku wykonawczym
// dobiera nazwę i palety z gotowego researchu, rysuje warianty logo narzędziem aplikacji generate_image i oddaje wynik
// przez finish. Wynik składa aplikacja tymi samymi funkcjami co przepływ z jednym pytaniem (visual-brand.ts), więc panel
// i odbiór etapu widzą ten sam kształt. Zmiana marki to kolejna wiadomość w tej samej rozmowie (agent pamięta markę);
// wybór zapisanego wariantu logo zostaje bez płatnego wywołania. Bez ocen logo i automatycznych poprawek, jak dotąd.
import { z } from 'zod';
import { baza } from './db';
import { KnownToolError } from './types';
import type { ChainDeps } from './fleet-chain';
import { runStageAgent, SESSION_PROTOCOL, STAGE_AGENT_TOOL, type StageVerdict } from './stage-agent';
import { stageAssetUrl, type StageTool } from './stage-mcp';
import { LOGO_COUNT, LOGO_STYLES, LOGO_STYLE_HINTS, LOGO_NAME_COLOR, normalizeStyle, logoPlan, type LogoStyle } from './brand-chain';
import { runBrand, savedBrief, nameOptions, namedBrief, logoPrompts, logoEditPrompt, variantsResult, logoFixResult, paletteChoiceResult, proposalsResult,
  setsResult, setLogoFixResult, setPrompts, savedSets, SET_COUNT, Palette, NAME_RULES, BRAND_NAME, PALETTE_DIVERSITY, type Brief, type BrandSet } from './visual-brand';
import { comAvailability, type ComCheck } from './store-launch';
import type { StageAgentPlugin } from './workflow';

/** Co robi agent: fresh — nowa marka (zestawy); sets — nowe zestawy przy obecnej marce („Nowe zestawy”, także z nową nazwą
 * wybraną przez operatorkę, uwaga o kolorach albo całości); redraw — logo od nowa z nową nazwą (w zestawach każde w palecie swojego zestawu); edit — jedna poprawiona
 * grafika obecnego logo; names — same propozycje nazw; old — bez agenta (wybór zestawu albo zapisanego logo, kierunek starszej marki). */
export type BrandMode='fresh'|'sets'|'redraw'|'edit'|'names'|'old';
export function brandMode(change:any,base:any):BrandMode{
  if(!change)return 'fresh';
  if(change.kind==='logo'||change.kind==='direction')return 'old';
  // Wybór zestawu nic nie rysuje; przemalowanie logo zostaje tylko dla wersji sprzed zestawów.
  if(change.kind==='palette')return !savedSets(base)&&base?.logo_asset_id?'edit':'old';
  if(change.kind==='remark'&&change.part==='logo')return base?.logo_asset_id?'edit':'redraw';
  if(change.kind==='names')return 'names';
  if(change.kind==='palettes'||change.kind==='remark'&&(change.part==='kolory'||change.part==='calosc'))return 'sets';
  return 'redraw';
}
/** Najwięcej grafik w jednej sesji marki: jedno logo na zestaw (albo wariant) i jedna ponowna próba każdego; nowa marka
 * ma zapas na jedną zmianę nazwy, gdy aplikacja odrzuci nazwę bez angielskiej pisowni albo wolnej .com. */
const DRAW_LIMIT:Record<BrandMode,number>={fresh:SET_COUNT*3,sets:SET_COUNT*2,redraw:Math.max(SET_COUNT,LOGO_COUNT)*2,edit:2,names:0,old:0};

const clip=(value:any,max:number)=>{const text=JSON.stringify(value??null);return text.length<=max?value:{excerpt:text.slice(0,max),truncated:true};};
async function fromResult(s:any){
  const id=s.input?.options?.from_session;
  return id?(await baza().query('SELECT result FROM app_sessions WHERE id=$1 AND product_id=$2',[id,s.product_id])).rows[0]?.result??null:null;
}
/** Pliki narysowane w tej sesji etapu: asset_id → argumenty generate_image. */
async function drawnImages(sessionId:string){
  const rows=(await baza().query("SELECT arguments,result FROM app_calls WHERE session_id=$1 AND tool='generate_image' AND status='complete'",[sessionId])).rows;
  return new Map<string,any>(rows.flatMap((r:any)=>(Array.isArray(r.result?.assets)?r.result.assets:[]).map((a:any)=>[String(a.id),r.arguments??{}] as [string,any])));
}
const chosenSet=(brand:any,sets:BrandSet[])=>Number.isInteger(brand?.chosen_set)&&sets[brand.chosen_set]?brand.chosen_set as number:0;
/** Zestawy dla logo_prompts: paleta, typ znaku i motyw każdego zestawu. */
const setSpecs=(sets:BrandSet[])=>sets.map(set=>({palette:set.palette,logo_type:normalizeStyle(set.logo_style)??'minimalistyczny',logo_idea:set.logo_idea}));

/** get_context marki: research, faktyczny SKU, kolory innych naszych marek i obecna wersja marki z adresami logo. */
async function brandContext(s:any){
  const options=s.input?.options??{};const research=s.input?.previous?.research??{};const sku=s.input?.previous?.supplier?.selected_product??null;
  const url=(id:unknown)=>typeof id==='string'?stageAssetUrl(s.id,id):null;
  const brand=await fromResult(s)??s.input?.previous?.brand??null;const sets=savedSets(brand);
  const photos=(Array.isArray(sku?.assets)?sku.assets:[]).filter((a:any)=>/^image\//.test(String(a?.mime_type??''))&&a.metadata?.other_variant_only!==true)
    .sort((a:any,b:any)=>Number(b.id===sku.selected_image_asset_id||b.selected_sku_image===true)-Number(a.id===sku.selected_image_asset_id||a.selected_sku_image===true));
  return {
    // Reklamy i sklep konkurencji nie są potrzebne marce.
    previous:null,
    research:{key_facts:clip(research.key_facts??{},10000),documents:Object.entries(research.documents??{}).filter(([,id])=>typeof id==='string').map(([kind,id])=>({kind,id,url:url(id)}))},
    sku:sku?{title:sku.details?.title??null,variant:sku.variant??null,properties:clip(sku.details?.properties??null,3000),photos:photos.slice(0,8).map((a:any)=>({id:a.id,url:url(a.id)}))}:null,
    competitor_brand:s.input?.product?.brand_name??null,
    used_palettes:Array.isArray(options.used_palettes)?options.used_palettes.slice(0,40):[],
    current_brand:brand?{name:brand.name??null,name_options:brand.name_options??[],palette:brand.palette??null,palette_name:brand.palette_name??null,
      // Zestawy (paleta + logo w tej palecie); wersja sprzed zestawów ma palety do wyboru i warianty logo jednej palety.
      ...(sets?{sets:sets.map((set,i)=>({set:i+1,nazwa:set.palette_name,nastroj:set.mood,palette:set.palette,logo_type:set.logo_style,logo_idea:set.logo_idea,logo:{asset_id:set.logo_asset_id,url:url(set.logo_asset_id)}})),chosen_set:chosenSet(brand,sets)}
        :{palette_options:brand.palette_options??[],logo_types:brand.logo_types??[],logo_idea:brand.logo_idea??''}),
      logo:brand.logo_asset_id?{asset_id:brand.logo_asset_id,style:brand.logo_style??null,url:url(brand.logo_asset_id)}:null,
      logo_candidates:(Array.isArray(brand.logo_candidates)?brand.logo_candidates:[]).map((c:any)=>({asset_id:c.asset_id,style:c.style??null,url:url(c.asset_id)})),approval:brand.approval?.status??null}:null,
    change:options.change??null,
  };
}

const hexSchema={type:'string',pattern:'^#[0-9a-fA-F]{6}$'};
const paletteSchema={type:'object',additionalProperties:false,required:['primary','secondary','accent','bg','text','light','dark'],properties:Object.fromEntries(['primary','secondary','accent','bg','text','light','dark'].map(role=>[role,hexSchema]))};
const LOGO_PROMPTS:StageTool={name:'logo_prompts',
  description:`Gotowe prompty logo według zasad marki (bez kosztu, nic nie rysuje). Zestawy: podaj name i sets (dla każdego zestawu palette, logo_type, logo_idea, w kolejności zestawów); dostaniesz po jednym prompcie na zestaw, w jego palecie. Warianty jednej palety (marka sprzed zestawów): name, palette, logo_types i logo_idea; dostaniesz ${LOGO_COUNT} prompty. Poprawka obecnego logo: name i edit (uwaga operatorki), palette tylko przy zmianie kolorów. feedback — uwaga operatorki do poprzednich logo. Każdy prompt przekaż do generate_image bez zmian.`,
  inputSchema:{type:'object',additionalProperties:false,required:['name'],properties:{name:{type:'string',minLength:2,maxLength:30},palette:paletteSchema,
    sets:{type:'array',minItems:1,maxItems:SET_COUNT,items:{type:'object',additionalProperties:false,required:['palette','logo_type'],properties:{palette:paletteSchema,logo_type:{type:'string',enum:[...LOGO_STYLES]},logo_idea:{type:'string',maxLength:200}}}},
    logo_types:{type:'array',minItems:1,maxItems:3,items:{type:'string',enum:[...LOGO_STYLES]}},logo_idea:{type:'string',maxLength:200},feedback:{type:'string',maxLength:1500},edit:{type:'string',maxLength:1500}}}};
const CHECK_COM:StageTool={name:'check_com',
  description:'Sprawdza w rejestratorze domen, czy dla nazw marki są wolne domeny .com (bez kosztu, nic nie kupuje). Dla każdej nazwy: exact — dokładnie nazwa.com i exact_available, available — wolne adresy .com tej nazwy (dokładny i warianty get…/try…/…shop.com). Sprawdź nazwę i propozycje PRZED rysowaniem logo.',
  inputSchema:{type:'object',additionalProperties:false,required:['names'],properties:{names:{type:'array',minItems:1,maxItems:10,items:{type:'string',minLength:2,maxLength:30}}}}};
const PromptArgs=z.object({name:z.string().trim().min(2).max(30),palette:Palette.optional(),logo_types:z.array(z.string()).max(3).optional(),logo_idea:z.string().max(200).optional(),
  sets:z.array(z.object({palette:Palette,logo_type:z.string(),logo_idea:z.string().max(200).optional()})).min(1).max(SET_COUNT).optional(),
  feedback:z.string().max(1500).optional(),edit:z.string().trim().min(3).max(1500).optional()});
const styles=(value:unknown)=>[...new Set((Array.isArray(value)?value:[value]).map(normalizeStyle).filter((v):v is LogoStyle=>!!v))];

/** Wtyczka etapu marki: rysowanie wyłącznie logo (purpose=logo, kwadrat), prompty z zasad marki i limit grafik. */
export const brandSessionPlugin:StageAgentPlugin={appTools:['generate_image'],extra:[LOGO_PROMPTS,CHECK_COM],context:brandContext,
  async handle(s,name,args,{appTool}){
    if(name==='check_com'){
      const names=z.array(z.string().trim().min(2).max(30)).min(1).max(10).parse(args?.names);
      try{return {results:await comAvailability(names)};}
      catch(e){throw new KnownToolError(`Nie udało się sprawdzić domen .com: ${e instanceof Error?e.message:String(e)}. Spróbuj ponownie za chwilę.`);}
    }
    if(name==='logo_prompts'){
      const a=PromptArgs.parse(args);
      if(a.edit)return {prompts:[{prompt:logoEditPrompt({name:a.name,text:a.edit,palette:a.palette??null})}]};
      if(a.sets){
        const sets=a.sets.map(set=>({palette:set.palette,logo_type:normalizeStyle(set.logo_type),logo_idea:set.logo_idea??''}));
        if(sets.some(set=>!set.logo_type))throw new KnownToolError(`logo_type każdego zestawu z listy: ${LOGO_STYLES.join(', ')}.`);
        return {prompts:setPrompts(a.name,sets as {palette:Brief['palette'];logo_type:LogoStyle;logo_idea:string}[],a.feedback??null)};
      }
      const types=styles(a.logo_types);
      if(!a.palette||!types.length)throw new KnownToolError(`Podaj sets (zestawy: palette, logo_type, logo_idea) albo palette (7 kolorów #RRGGBB) i logo_types z listy: ${LOGO_STYLES.join(', ')}.`);
      return {prompts:logoPrompts({name:a.name,palette:a.palette,logo_types:types,logo_idea:a.logo_idea??''},a.feedback??null).map((p,i)=>({variant:i+1,...p}))};
    }
    if(name!=='generate_image')return undefined;
    const limit=DRAW_LIMIT[brandMode(s.input?.options?.change,await fromResult(s))];
    const used=Number((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[s.id])).rows[0].n);
    if(used>=limit)throw new KnownToolError(limit?`Limit grafik w tej sesji marki (${limit}) wyczerpany. Oddaj wynik narzędziem finish.`:'W tej zmianie marki nic nie rysujemy. Oddaj wynik narzędziem finish.');
    return appTool('generate_image',{...args,name:String(args?.name||'logo').slice(0,120),purpose:'logo',aspect_ratio:'1:1'});
  }};

// ── Polecenia ───────────────────────────────────────────────────────────────────────────────────────────
const RULES=[
  `Nazwa marki: ${NAME_RULES}. Jedna angielska nazwa na wszystkie rynki — dopracowana marka handlowa, która budzi skojarzenie z korzyścią lub stylem życia klienta z researchu; bez pojedynczych pospolitych słów i sztucznych zlepków. Domena: zanim narysujesz logo, sprawdź nazwę i propozycje narzędziem check_com — nazwa główna musi mieć wolną domenę .com (najlepiej dokładnie nazwa.com, inaczej wolny adres z available), propozycje (name_options) też tylko z wolną .com. Rozważ wewnętrznie kilka różnych kandydatur i wybierz jedną; nie wypisuj listy ani analizy.`,
  `Zestawy: marka to ${SET_COUNT} zestawy do wyboru, a każdy zestaw to paleta i jedno logo narysowane DOKŁADNIE w tej palecie (wybór zestawu niczego nie przerysowuje). Paleta zestawu: nazwa (nazwa), nastrój w kilku słowach (nastroj) i kolory primary, secondary, accent, bg, text, light, dark (#RRGGBB). ${PALETTE_DIVERSITY} Kolory innych naszych marek są w get_context.used_palettes — Twoje palety mają się od nich wyraźnie różnić.`,
  `Logo: bardzo minimalistyczne i premium — jeden prosty znak z kilku czystych kształtów, najwyżej dwa płaskie kolory z palety zestawu, jasne jednolite tło, nazwa marki zawsze czarna (${LOGO_NAME_COLOR}); bez gradientów, cieni, 3D, makiet, maskotek, rysunku produktu i hasła. Typ znaku (logo_type) i motyw (logo_idea, najwyżej jedno zdanie) dobierz dla każdego zestawu osobno — mogą się różnić, żeby był realny wybór. Typy: ${LOGO_STYLES.map(style=>`${style} (${LOGO_STYLE_HINTS[style]})`).join(', ')}.`,
  'Rysowanie: prompty bierz z narzędzia logo_prompts i każdy przekaż do generate_image bez zmian (z name; przy poprawce z reference_asset_ids). generate_image rysuje tu wyłącznie logo. Nie oceniaj logo — wybiera operatorka. Bez dodatkowych wersji i automatycznych poprawek; tylko gdy generate_image zwróci błąd, ponów to logo raz.',
].join('\n');
const SET_SHAPE='{"nazwa":"…","nastroj":"…","palette":{"primary":"#RRGGBB","secondary":"#RRGGBB","accent":"#RRGGBB","bg":"#RRGGBB","text":"#RRGGBB","light":"#RRGGBB","dark":"#RRGGBB"},"logo_type":"<typ znaku>","logo_idea":"…","asset_id":"<id logo tego zestawu z generate_image>"}';
const NAME_SHAPE='"name":"…","name_options":["…","…","…","…"],';
const setsShape=(withName:boolean)=>`{"summary":"…","warnings":[],${withName?NAME_SHAPE:''}"chosen_set":0,"sets":[${SET_SHAPE},…]}`;
const LOGOS_SHAPE='"logos":[{"asset_id":"<id z generate_image>","style":"<typ znaku>"}]';
const SET_LOGOS_SHAPE='"logos":[{"set":1,"asset_id":"<id z generate_image>"},…]';
const draw=`dokładnie ${LOGO_COUNT} warianty: logo_prompts, potem generate_image dla każdego promptu (możesz równolegle)`;
const drawSets=`dla każdego zestawu jedno logo: logo_prompts z name i sets (palette, logo_type, logo_idea każdego zestawu, w kolejności zestawów), potem generate_image dla każdego promptu (możesz równolegle); asset_id logo wpisz do jego zestawu`;

function intro(s:any){
  return `Etap „Marka” produktu ${JSON.stringify(String(s.input.product?.name??''))}: nazwa i ${SET_COUNT} zestawy (paleta + logo w tej palecie) naszej marki na podstawie GOTOWEGO researchu (get_context.research) i faktycznego produktu z AliExpress (get_context.sku — zdjęcia możesz pobrać i obejrzeć). Bez kierunków marki, person, sloganów, ocen logo i automatycznych poprawek; nazwy sprawdzasz tylko pod wolną .com (check_com). Nie kopiuj marki konkurencji ${JSON.stringify(String(s.input.product?.brand_name??''))}. Ta rozmowa zostaje na kolejne zmiany marki: operatorka napisze, co zmienić, a Ty zmieniasz tylko wskazaną część.\n${RULES}`;
}
function freshTask(current:Brief|null){
  return [current?`Zadanie: nowa wersja marki. Nazwa zostaje dokładnie ${JSON.stringify(current.name)} (razem z propozycjami nazw); ${SET_COUNT} nowe zestawy, inne niż obecne.`:'Zadanie: nowa marka.',
    current?'1. Nazwy nie zmieniaj (name i name_options pomiń w wyniku).':'1. name: jedna nazwa do logo; name_options: 4 inne nazwy w tym samym duchu, różne od siebie i od nazwy głównej.',
    `2. sets: ${SET_COUNT} zestawy — każdy z paletą (nazwa, nastroj, palette), logo_type i logo_idea; chosen_set: numer (0–${SET_COUNT-1}) zestawu, który najlepiej pasuje do produktu i klienta.`,
    `3. Logo: ${drawSets}.`,
    `Wynik finish: ${setsShape(!current)}`].join('\n');
}
/** Polecenie zmiany: kolejna wiadomość w rozmowie albo część polecenia nowej sesji (gdy rozmowy nie ma). */
function changeTask(s:any,base:any,current:Brief|null,option:any){
  const change=s.input.options.change;const logo=base?.logo_asset_id;const sets=savedSets(base);const chosen=sets?sets[chosenSet(base,sets)]:null;
  const head=`Zmiana marki ${JSON.stringify(String(current?.name??base?.name??''))} — prośba operatorki. Aktualna wersja jest w get_context.current_brand${logo?` (obecne logo${chosen?` — wybrany zestaw „${chosen.palette_name}”`:''}: asset_id ${logo})`:''}. Zmieniaj tylko to, czego dotyczy prośba.`;
  if(change.kind==='names')return `${head}\nZaproponuj 4 NOWE inne nazwy, różne od ${JSON.stringify([current!.name,...current!.name_options])} — angielskie, wyłącznie litery a–z, każda z wolną .com (sprawdź check_com). Nic nie rysuj.\nWynik finish: {"summary":"…","name_options":["…","…","…","…"]}`;
  if(change.kind==='palette')return `${head}\nOperatorka wybrała paletę „${option.nazwa}”: ${JSON.stringify(option.palette)}. Przemaluj obecne logo jedną grafiką: generate_image z reference_asset_ids=["${logo}"] i dokładnie tym promptem:\n${logoEditPrompt({name:current!.name,text:`Zmień kolory logo na paletę „${option.nazwa}”.`,palette:Palette.parse(option.palette)})}\nWynik finish: {"summary":"…","logos":[{"asset_id":"<id nowej grafiki>"}]}`;
  if(change.kind==='remark'&&change.part==='logo'&&logo)return `${head}\nPopraw obecne logo według uwagi: ${JSON.stringify(change.text)}. Reszta znaku, krój i nazwa bez zmian${sets?'; pozostałe zestawy zostają':''}. Jedna grafika: prompt z logo_prompts (name ${JSON.stringify(current!.name)}, edit = ta uwaga), potem generate_image z reference_asset_ids=["${logo}"]. Gdy uwaga dotyczy kolorów, dobierz nową paletę (7 kolorów) zgodną z uwagą, podaj ją w logo_prompts i w finish jako palette${sets?' (z krótką nazwą palette_name)':''}; inaczej kolory zostają.\nWynik finish: {"summary":"…","logos":[{"asset_id":"<id nowej grafiki>"}],"palette":{…tylko przy zmianie kolorów}${sets?',"palette_name":"…"':''}}`;
  if(change.kind==='remark'&&change.part==='logo')return `${head}\nUwaga do logo: ${JSON.stringify(change.text)}. Narysuj ${draw} — z obecną nazwą, paletą, typami i motywem oraz feedback = ta uwaga.\nWynik finish: {"summary":"…",${LOGOS_SHAPE}}`;
  if(change.kind==='name'||change.kind==='remark'&&change.part==='nazwa'){
    const named=change.kind==='name'?String(change.name).trim():null;
    const step=named?`Nowa nazwa marki: ${JSON.stringify(named)} (dokładnie ta pisownia).`:`Uwaga operatorki (Nazwa): ${JSON.stringify(change.text)}. Zmień nazwę (name) i inne propozycje (name_options, 4 nazwy) — angielskie, wyłącznie litery a–z, z wolną .com sprawdzoną check_com przed rysowaniem logo.`;
    if(sets)return `${head}\n${step} Logo zawiera nazwę, więc narysuj na nowo logo każdego zestawu z nową nazwą; palety, typy i motywy zestawów zostają: logo_prompts z name i sets=${JSON.stringify(setSpecs(sets))}, potem generate_image dla każdego promptu.\nWynik finish: {"summary":"…",${named?'':NAME_SHAPE}${SET_LOGOS_SHAPE}}`;
    return `${head}\n${step} Logo zawiera nazwę, więc narysuj ${draw} — z nową nazwą; paleta, typy znaku i motyw zostają: ${JSON.stringify({palette:current!.palette,logo_types:current!.logo_types,logo_idea:current!.logo_idea})}.\nWynik finish: {"summary":"…",${named?'':NAME_SHAPE}${LOGOS_SHAPE}}`;
  }
  // Nowe zestawy: „Nowe zestawy” i uwaga o kolorach — nazwa zostaje albo jest nazwą wybraną przez operatorkę (jedno zlecenie
  // zamiast zmiany nazwy i osobnych zestawów); uwaga o całości — może zmienić też nazwę.
  const primaries=JSON.stringify(sets?sets.map(set=>set.palette.primary):[current!.palette.primary,...current!.palette_options.map(o=>o.palette.primary)]);
  const named=change.kind==='palettes'&&change.name?String(change.name).trim():null;
  const why=named?`Nowa nazwa marki: ${JSON.stringify(named)} (dokładnie ta pisownia; name i name_options pomiń w wyniku). Nowe zestawy, logo każdego z nazwą ${JSON.stringify(named)} (name w logo_prompts).`
    :change.kind==='palettes'?`Nowe zestawy. Nazwa ${JSON.stringify(current!.name)} zostaje.`
    :change.part==='kolory'?`Uwaga operatorki (Kolory): ${JSON.stringify(change.text)}. Nazwa ${JSON.stringify(current!.name)} zostaje.`
    :`Uwaga operatorki (Całość): ${JSON.stringify(change.text)}. Możesz zmienić też nazwę (name, name_options).`;
  const withName=change.kind==='remark'&&change.part==='calosc';
  return `${head}\n${why} Przygotuj ${SET_COUNT} NOWE zestawy (paleta, logo_type, logo_idea), wyraźnie inne niż obecne (kolory główne obecnych: ${primaries}); chosen_set — zestaw najlepiej pasujący do produktu. Logo: ${drawSets}.\nWynik finish: ${setsShape(withName)}`;
}

// ── Odbiór wyniku agenta ────────────────────────────────────────────────────────────────────────────────
const issuesOf=(error:z.ZodError)=>error.issues.slice(0,8).map(i=>`${i.path.join('.')||'(całość)'}: ${i.message}`).join('; ');
const retryText=(issues:string[])=>`Aplikacja nie przyjęła wyniku: ${issues.join(' ')} Uzupełnij i ponownie wywołaj finish.`;
const NameReply=z.object({name:z.string().trim().min(2).max(30),name_options:z.array(z.string().trim().min(2).max(30)).max(6).default([])});
type NameDomains={results:ComCheck[];error:string|null};
/** Wolna .com dla angielskich nazw (jeden odczyt rejestratora). Awaria sprawdzenia nie blokuje marki — zostaje ostrzeżenie. */
async function nameDomains(names:string[]):Promise<NameDomains>{
  const valid=[...new Set(names.filter(n=>BRAND_NAME.test(n)))];if(!valid.length)return {results:[],error:null};
  try{return {results:await comAvailability(valid),error:null};}catch(e){return {results:[],error:e instanceof Error?e.message:String(e)};}
}
const hasCom=(d:NameDomains,name:string)=>!!d.error||!!d.results.find(r=>r.name===name)?.available.length;
const domainCheck=(d:NameDomains)=>({checked_at:new Date().toISOString(),...(d.error?{error:d.error}:{results:d.results})});

function acceptor(s:any,deps:ChainDeps,mode:BrandMode,base:any,current:Brief|null,option:any){
  const change=s.input.options?.change;
  return async(result:any,last:boolean):Promise<StageVerdict>=>{
    if(mode==='names'){
      const parsed=z.object({name_options:z.array(z.string().trim().min(2).max(30)).min(1).max(6)}).safeParse(result);
      const proposed=parsed.success?nameOptions(current!.name,parsed.data.name_options):[];
      const checked=await nameDomains(proposed);const names=proposed.filter(n=>BRAND_NAME.test(n)&&hasCom(checked,n));
      const problem=!parsed.success?issuesOf(parsed.error):!proposed.length?'name_options: brak nowych nazw.'
        :!names.length?`name_options: żadna z nazw ${JSON.stringify(proposed)} nie jest angielską nazwą z liter a–z z wolną .com — sprawdź nowe check_com.`:null;
      if(problem){if(last)throw new KnownToolError(`Agent nie oddał propozycji nazw (${problem}).`);return {retry:retryText([problem])};}
      await deps.finishResult(s,proposalsResult(s,base,current!,{name_options:names}));
      return {done:true};
    }
    const drawn=await drawnImages(s.id);const sets=savedSets(base);
    if(mode==='edit'){
      const id=String((Array.isArray(result?.logos)?result.logos[0]?.asset_id:null)??result?.logo_asset_id??'');const args=drawn.get(id);const issues:string[]=[];
      if(!args)issues.push('logos[0].asset_id: wskaż grafikę narysowaną w tej zmianie narzędziem generate_image.');
      else if(!(args.reference_asset_ids??[]).includes(base.logo_asset_id))issues.push(`Poprawka ma zachować obecne logo: generate_image z reference_asset_ids=["${base.logo_asset_id}"].`);
      let palette=current!.palette;
      if(change.kind==='remark'&&result?.palette){const parsed=Palette.safeParse(result.palette);if(parsed.success)palette=parsed.data;else issues.push('palette: 7 kolorów #RRGGBB (primary, secondary, accent, bg, text, light, dark).');}
      if(issues.length){
        if(last)throw new KnownToolError(change.kind==='palette'?'Nie powstało logo w nowych kolorach. Wznów etap albo wybierz inną paletę.':'Nie powstała poprawiona wersja logo. Wznów etap albo spróbuj innej uwagi.');
        return {retry:retryText(issues)};
      }
      await deps.finishResult(s,change.kind==='palette'?paletteChoiceResult(s,base,current!,option,id)
        :sets?setLogoFixResult(s,base,id,palette,typeof result?.palette_name==='string'?result.palette_name:null):logoFixResult(s,base,current!,id,palette));
      return {done:true};
    }
    // Nazwa: wybrana albo wpisana, od agenta (nowa marka, uwaga o nazwie albo całości), inaczej obecna.
    const issues:string[]=[];let name=current?.name??'';let name_options=current?.name_options??[];
    // Jedna angielska marka z wolną .com: nazwa od agenta bez tego wraca do poprawki; w ostatniej turze
    // i przy nazwie wpisanej przez operatorkę zostaje widoczne ostrzeżenie, a sklep i tak sprawdzi domeny przed zakupem.
    const nameWarnings:string[]=[];let checked:NameDomains|null=null;
    if(change?.kind==='name'||change?.kind==='palettes'&&change.name){
      ({name,name_options}=namedBrief(current!,change.name));checked=await nameDomains([name]);
      if(!BRAND_NAME.test(name))nameWarnings.push(`Nazwa „${name}” nie jest angielską nazwą z samych liter a–z.`);
      else if(!hasCom(checked,name))nameWarnings.push(`Dla „${name}” nie ma wolnej domeny .com.`);
    }
    else if(!current||change?.kind==='remark'&&(change.part==='nazwa'||change.part==='calosc')){
      const parsed=NameReply.safeParse({name:result?.name,name_options:Array.isArray(result?.name_options)?result.name_options.slice(0,6):result?.name_options});
      if(!parsed.success){if(last)throw new KnownToolError(`Agent nie oddał poprawnej nazwy marki (${issuesOf(parsed.error)}).`);return {retry:retryText([issuesOf(parsed.error)])};}
      name=parsed.data.name;const proposed=nameOptions(name,parsed.data.name_options);checked=await nameDomains([name,...proposed]);
      const problem=!BRAND_NAME.test(name)?`name: „${name}” — angielska nazwa, wyłącznie litery a–z (3–20), bez polskich znaków, cyfr, spacji i myślników.`
        :!hasCom(checked,name)?`name: dla „${name}” nie ma wolnej domeny .com — wybierz inną nazwę, sprawdź ją check_com i narysuj logo z nową nazwą.`:null;
      if(problem){issues.push(problem);nameWarnings.push(problem.replace(/^name: /,''));}
      name_options=proposed.filter(n=>BRAND_NAME.test(n)&&hasCom(checked!,n));
      const dropped=proposed.filter(n=>!name_options.includes(n));
      if(dropped.length)nameWarnings.push(`Pominięte propozycje nazw bez angielskiej pisowni albo wolnej .com: ${dropped.join(', ')}.`);
      if(name_options.length<3)issues.push('name_options: potrzebne 4 inne angielskie nazwy z wolną .com, różne od nazwy głównej.');
    }
    if(checked?.error)nameWarnings.push(`Nie udało się sprawdzić domen .com: ${checked.error}`);
    const finish=(r:any)=>deps.finishResult(s,{...r,warnings:[...(r.warnings??[]),...nameWarnings],
      ...(checked?{domain_check:domainCheck(checked)}:base?.domain_check&&r.name===base.name?{domain_check:base.domain_check}:{})});
    /** Logo narysowane w tej sesji, z nazwą marki w prompcie i (dla zestawu) w kolorze głównym jego palety. */
    const drawnLogo=(id:string,where:string,palette?:Brief['palette'])=>{
      const args=drawn.get(id);
      if(!args){issues.push(`${where}: ${id||'brak asset_id'} nie pochodzi z generate_image tej sesji.`);return false;}
      const prompt=String(args.prompt??'');
      if(!prompt.includes(name)){issues.push(`${where}: prompt nie zawiera nazwy „${name}” — narysuj to logo z promptem z logo_prompts.`);return false;}
      if(palette&&!prompt.toUpperCase().includes(palette.primary)){issues.push(`${where}: logo nie jest narysowane w palecie zestawu (${palette.primary}) — weź prompt z logo_prompts z paletą tego zestawu.`);return false;}
      return true;
    };
    if(mode==='fresh'||mode==='sets'){
      const raw:any[]=Array.isArray(result?.sets)?result.sets.slice(0,SET_COUNT):[];const out:(BrandSet|null)[]=[];
      raw.forEach((x,i)=>{
        const where=`sets[${i}]`;const palette=Palette.safeParse(x?.palette);const nazwa=String(x?.nazwa??x?.palette_name??'').trim();const id=String(x?.asset_id??x?.logo_asset_id??'');
        if(!palette.success)issues.push(`${where}.palette: 7 kolorów #RRGGBB (primary, secondary, accent, bg, text, light, dark).`);
        else if(!nazwa)issues.push(`${where}.nazwa: podaj nazwę palety.`);
        else if(out.some(y=>y?.palette.primary===palette.data.primary))issues.push(`${where}: kolor główny ${palette.data.primary} powtarza inny zestaw — każdy zestaw z innej rodziny barw.`);
        else if(out.some(y=>y?.logo_asset_id===id))issues.push(`${where}: to samo logo co w innym zestawie — każdy zestaw ma własne logo.`);
        else if(drawnLogo(id,where,palette.data)){
          out.push({palette_name:nazwa.slice(0,60),mood:String(x?.nastroj??x?.mood??'').trim().slice(0,160),palette:palette.data,logo_asset_id:id,
            logo_style:normalizeStyle(x?.logo_type??x?.style)??'minimalistyczny',logo_idea:String(x?.logo_idea??'').trim().slice(0,200)});
          return;
        }
        out.push(null);
      });
      const ok=out.filter((x):x is BrandSet=>!!x);
      if(ok.length<SET_COUNT)issues.push(`Potrzebne ${SET_COUNT} zestawy (paleta i logo narysowane w tej palecie), jest ${ok.length}.`);
      if(issues.length&&!last)return {retry:retryText(issues)};
      if(!ok.length)throw new KnownToolError('Nie powstał żaden zestaw logo i palety.');
      const pick=Number.isInteger(result?.chosen_set)?out[result.chosen_set]:null;
      const warnings=Array.from({length:Math.max(0,SET_COUNT-ok.length)},(_,i)=>`Nie powstał zestaw ${ok.length+i+1}.`);
      // Ta sama nazwa: wcześniejsze logo zestawów (z ich paletami) zostają do przywrócenia.
      const earlier=current&&name===current.name?((base??s.input.previous?.brand)?.logo_candidates??[]):[];
      await finish(setsResult(s,{name,name_options},ok,pick?ok.indexOf(pick):0,warnings,earlier));
      return {done:true};
    }
    // redraw: logo od nowa z (nową) nazwą — w zestawach każde w palecie swojego zestawu, w starszej wersji 3 warianty obecnej palety.
    const logos:any[]=Array.isArray(result?.logos)?result.logos:[];
    if(sets){
      const numbered=logos.some(l=>l?.set!=null);
      const out=sets.map((set,i)=>{
        const id=String((numbered?logos.find(l=>Number(l?.set)===i+1):logos[i])?.asset_id??'');
        return drawnLogo(id,`logos[zestaw ${i+1}]`,set.palette)?{...set,logo_asset_id:id}:null;
      });
      const ok=out.filter((x,i):x is BrandSet=>!!x&&out.findIndex(y=>y?.logo_asset_id===x.logo_asset_id)===i);
      if(ok.length<sets.length)issues.push(`Potrzebne logo z nazwą „${name}” dla każdego zestawu (${sets.length}), jest ${ok.length}.`);
      if(issues.length&&!last)return {retry:retryText(issues)};
      if(!ok.length)throw new KnownToolError('Nie powstało logo z nową nazwą.');
      const pick=out[chosenSet(base,sets)];
      const warnings=sets.filter((_,i)=>!ok.includes(out[i] as BrandSet)).map(set=>`Nie powstało logo zestawu „${set.palette_name}” z nową nazwą.`);
      await finish(setsResult(s,{name,name_options},ok,pick&&ok.includes(pick)?ok.indexOf(pick):0,warnings));
      return {done:true};
    }
    const config:Brief={...current!,name,name_options};
    const plan=logoPlan(config.logo_types);const candidates:{asset_id:string;style:string}[]=[];
    for(const [i,logo] of logos.entries()){
      const id=String(logo?.asset_id??'');
      if(candidates.some(c=>c.asset_id===id))continue;
      if(!drawnLogo(id,`logos[${i}]`))continue;
      candidates.push({asset_id:id,style:normalizeStyle(logo?.style)??plan[candidates.length]??plan[0]});
    }
    if(candidates.length<LOGO_COUNT)issues.push(`Potrzebne ${LOGO_COUNT} warianty logo z nazwą „${name}”, jest ${candidates.length}.`);
    if(issues.length&&!last)return {retry:retryText(issues)};
    if(!candidates.length)throw new KnownToolError('Nie powstał żaden wariant logo.');
    const warnings=Array.from({length:Math.max(0,LOGO_COUNT-candidates.length)},(_,i)=>`Nie powstał wariant logo ${candidates.length+i+1}.`);
    await finish(variantsResult(s,config,candidates.slice(0,LOGO_COUNT),warnings));
    return {done:true};
  };
}

// ── Rozmowa ──────────────────────────────────────────────────────────────────────────────────────────────
/** Rozmowa środowiska, w której powstała zmieniana wersja marki: jej ostatnia tura agenta i sesja etapu, która rozmowę
 * zaczęła (rozmowa niesie jej serwer MCP). Rozmów starszych niż 6 dni nie kontynuujemy — środowisko sprząta je po 7 dniach. */
async function previousConversation(s:any,fromSession:string){
  // Wybór zestawu albo zapisanego logo nie ma tury agenta — rozmowa jest w wersji, na której oparto ten wybór (najwyżej 10 kroków wstecz).
  let id:string|null=fromSession;let last:any=null;
  for(let hop=0;id&&!last&&hop<10;hop++){
    last=(await baza().query(`SELECT provider_checkpoint->>'sesja' AS sesja FROM app_calls WHERE session_id=$1 AND tool=$2 AND provider_checkpoint->>'runtime'='srodowisko'
      AND provider_checkpoint ? 'sesja' AND COALESCE(finished_at,created_at)>now()-interval '6 days' ORDER BY created_at DESC LIMIT 1`,[id,STAGE_AGENT_TOOL])).rows[0]??null;
    if(last)break;
    const row:any=(await baza().query(`SELECT result->>'based_on_session' AS prev,EXISTS(SELECT 1 FROM app_calls WHERE session_id=$1) AS calls FROM app_sessions WHERE id=$1 AND product_id=$2 AND stage='brand'`,[id,s.product_id])).rows[0];
    if(!row||row.calls)return null;
    id=row.prev??null;
  }
  if(!last?.sesja)return null;
  const root=(await baza().query(`SELECT c.session_id FROM app_calls c JOIN app_sessions s ON s.id=c.session_id WHERE s.product_id=$1 AND s.stage='brand' AND c.tool=$2
    AND c.provider_checkpoint->>'sesja'=$3 AND c.provider_checkpoint->'execution'->>'previous_session' IS NULL ORDER BY c.created_at LIMIT 1`,[s.product_id,STAGE_AGENT_TOOL,last.sesja])).rows[0];
  return {sesja:String(last.sesja),root:String(root?.session_id??fromSession)};
}
/** Sesja etapu, której serwer MCP niesie kontynuowana rozmowa — narzędzia z niej wykonuje ta sesja (stage-mcp.ts). */
async function setConversation(s:any,root:string|null){
  if((s.input.options?.agent_conversation??null)===root)return;
  if(root)await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,agent_conversation}',to_jsonb($2::text)) WHERE id=$1",[s.id,root]);
  else await baza().query("UPDATE app_sessions SET input=input #- '{options,agent_conversation}' WHERE id=$1",[s.id]);
  const {agent_conversation:_,...options}=s.input.options??{};
  s.input={...s.input,options:root?{...options,agent_conversation:root}:options};
}
const slimBrand=(b:any)=>{const sets=savedSets(b);return b?{name:b.name,name_options:b.name_options,palette:b.palette,palette_name:b.palette_name,
  ...(sets?{sets:sets.map(({logo_asset_id:_,...set})=>set),chosen_set:chosenSet(b,sets)}:{palette_options:b.palette_options,logo_types:b.logo_types,logo_idea:b.logo_idea}),logo_asset_id:b.logo_asset_id,logo_style:b.logo_style}:null;};

export async function runBrandSession(s:any,deps:ChainDeps){
  const options=s.input.options??{};const change=options.change;
  const base=options.from_session?(await deps.getSession(options.from_session)).result:null;
  const mode=brandMode(change,base);
  if(mode==='old')return runBrand(s,deps);
  if(!s.input.previous?.research?.key_facts)throw new KnownToolError('Najpierw wykonaj research produktu.');
  if(change&&!base)throw new KnownToolError('Brak zapisanej wersji marki.');
  const current=savedBrief(s,base);
  const option=change?.kind==='palette'?(base.palette_options??[])[change.index]:null;
  if(change?.kind==='palette'&&(!current||!option))throw new KnownToolError('Tej palety nie ma w propozycjach tej marki.');
  if(!current&&change?.kind==='palettes')throw new KnownToolError('Brak zapisanej marki, do której można dobrać nowe zestawy.');
  if(!current&&change?.kind==='names')throw new KnownToolError('Brak zapisanej marki, do której można dobrać nazwy.');
  if(!current&&(change?.kind==='name'||change?.kind==='remark'&&change.part==='logo'))throw new KnownToolError('Brak zapisanej palety i motywu logo.');
  if(!current&&change)throw new KnownToolError('Brak zapisanej wersji marki, którą można zmienić.');
  // Zmiana idzie do tej samej rozmowy; wersja ze starszego przepływu (bez rozmowy) — do nowej sesji z obecną marką w poleceniu.
  const conversation=change?await previousConversation(s,options.from_session):null;
  await setConversation(s,conversation?.root??null);
  await deps.progress(s,1,change?'Marka: zmiana w rozmowie z agentem marki.':'Marka: agent dobiera nazwę i trzy zestawy (paleta + logo) w jednej sesji.');
  const hints=String(options.hints??'').trim();
  const fresh=()=>[intro(s),change?`Marka już istnieje — obecna wersja: ${JSON.stringify(slimBrand(base))}.\n${changeTask(s,base,current,option)}`:freshTask(current),SESSION_PROTOCOL,hints?`WSKAZÓWKI OPERATORKI: ${hints}`:''].filter(Boolean).join('\n');
  const run=(continueFrom:string|null,key?:string)=>runStageAgent(s,deps,{label:change?'Zmiana marki':'Marka',timeoutSec:1800,maxTurns:3,continueFrom,key,
    prompt:continueFrom?changeTask(s,base,current,option):fresh(),accept:acceptor(s,deps,mode,base,current,option)});
  if(!conversation){await run(null);return;}
  try{await run(conversation.sesja);}
  catch(error){
    // Środowisko nie zna już tej rozmowy: ta sama zmiana w nowej sesji z obecną marką w poleceniu (nic nie zlecono ani nie naliczono).
    if(!(error instanceof KnownToolError&&/HTTP 404/.test(error.message)))throw error;
    await setConversation(s,null);
    await run(null,'nowa');
  }
}
