import {z} from 'zod';
import {katalog,formatyObrazow} from './format-library';
import {GroundedWritingReply,ProductIdentity,productSchema,groundedWritingSchema} from './arguments';
import {WrittenCopy} from './copywriting';
import {VisualIdentity,styledDirectionSchema} from './visual-direction';

// Separate from the gallery version and the already paid independent-art sessions.
export const OWN_CATALOG_POLICY='catalog-brand-v7';
export const catalogPolicies=['catalog-brand-v1','catalog-brand-v2','catalog-brand-v3','catalog-brand-v4','catalog-brand-v5','catalog-brand-v6',OWN_CATALOG_POLICY];
export const activeImageFormats=()=>katalog.filter(f=>f.medium==='obraz'&&f.tier!=='F');
export function catalogForRequest(request:{format_id?:string;format_ids?:string[]}){
  const requested=request.format_id?[request.format_id]:request.format_ids??[];
  const all=activeImageFormats();
  if(requested.some(id=>!all.some(f=>f.id===id)))throw new Error('Nie ma wybranego formatu obrazu w bibliotece.');
  return requested.length?all.filter(f=>requested.includes(f.id)):all;
}
export const catalogSummaries=()=>formatyObrazow();
const Placement=z.object({slot:z.string(),copy_id:z.string(),format_id:z.string()}).strict();
export type Placement=z.infer<typeof Placement>;
const placementSchema={type:'object',additionalProperties:false,required:['slot','copy_id','format_id'],properties:{slot:{type:'string'},copy_id:{type:'string'},format_id:{type:'string'}}};
export function catalogWritingSchema(count:number,locked=false,formatIds?:string[]){
  return {type:'object',additionalProperties:false,required:locked?['product','placements']:['product','copy','placements'],properties:{product:productSchema,...(!locked?groundedWritingSchema.properties:{}),placements:{type:'array',minItems:count,maxItems:count,items:{...placementSchema,properties:{...placementSchema.properties,slot:{type:'string',enum:Array.from({length:count},(_,i)=>`k${i+1}`)},format_id:{type:'string',...(formatIds?{enum:formatIds}:{})}}}}}};
}
export function parseCatalogWriting(value:unknown,slots:{key:string;format_id?:string;copy_id?:string}[],allowed:string[],lockedCopy?:z.infer<typeof WrittenCopy>[]){
  const full=lockedCopy?null:GroundedWritingReply.extend({placements:z.array(Placement)}).parse(value);
  const r=full??z.object({product:ProductIdentity,placements:z.array(Placement)}).strict().parse(value);
  const copy=lockedCopy??full!.copy;
  if(new Set(copy.map(c=>c.id)).size!==copy.length)throw new Error('Powtórzone identyfikatory tekstów.');
  if(r.placements.length!==slots.length||new Set(r.placements.map(p=>p.slot)).size!==slots.length)throw new Error('Niepełne lub powtórzone przypisania formatów.');
  for(const p of r.placements){
    const slot=slots.find(s=>s.key===p.slot);
    if(!slot||!copy.some(c=>c.id===p.copy_id)||!allowed.includes(p.format_id)||slot.format_id&&p.format_id!==slot.format_id||slot.copy_id&&p.copy_id!==slot.copy_id)
      throw new Error('Format lub tekst nie zgadza się ze zleceniem.');
    const c=copy.find(c=>c.id===p.copy_id)!;
    if(p.format_id==='raw-image-ad'&&c.visible_text.length)throw new Error('Raw Image Ad wymaga zdjęcia bez napisów.');
  }
  return {product:r.product,copy,placements:slots.map(s=>r.placements.find(p=>p.slot===s.key)!)};
}
export const CATALOG_WRITING_METHOD=`
FORMATY Z ISTNIEJĄCEJ BIBLIOTEKI: dobierz dla każdego slotu format_id wyłącznie z format_catalog. Najpierw rozważ formę wypowiedzi odpowiednią dla tego formatu, potem napisz końcowe słowa. placements przypina slot, copy_id i format_id przed projektowaniem grafiki. Wybór operatora wiąże. Bez wyboru dobierz stosowne różne formaty; nie sprowadzaj Mix do samych Headline Ads. Różne formaty mogą używać tego samego mocnego tekstu, jeśli do nich pasuje. Nie mnoż tekstów tylko dla liczby grafik. Wybrane formaty rozdziel między sloty, wykorzystaj każdy wskazany, jeśli liczba grafik na to pozwala. Nie ma stałego zestawu ani kolejności dla wszystkich produktów. native jest preferencją formatów naturalnej relacji z tej samej biblioteki, nie osobną ścieżką.
Mechanism/when/avoid opisują cel i warunki formatu; nie są faktami o produkcie ani tekstem reklamy. Nie wymyślaj statystyk, terminów, promocji, klientów, autorów, interfejsowych liczników ani opinii dla wypełnienia formatu. Przy jawnym wyborze wykonaj go uczciwie z dostępnymi materiałami. Relacja może być scenariuszem reklamowym codziennego użycia w pierwszej osobie, bez podszywania się pod prawdziwą osobę, twórcę lub świadectwo. Creator Low-Fi / Hot Girl IG Stories dopasuj do rzeczywistej persony i sytuacji, bez wymuszania płci, selfie, aspiracji ciała lub umowy z nieistniejącym twórcą. Krótka osobista historia na zdjęciu to taka relacja, nie Raw Image Ad z długim postem. Raw Image Ad to zdjęcie bez napisów i osobna długa historia oparta na rzeczywistych materiałach.
Zwięzła reklama nie musi zawierać listy funkcji. Nie rozciągaj tekstu do wszystkich elementów z obcego przykładu. Każdy wymagany napis (również etykiety porównania, call-out lub karteczka) zapisz teraz w visible_text; etap grafiki niczego nie dopisze. Osobista historia zachowuje voice=casual i całą historię w visible_text. Przy zdjęciu bez napisów tekst posta trafia do primary_text. Oddaj product, copy oraz placements według schematu; przy zamkniętych tekstach tylko product i placements, wskazując dostarczone copy_id.`;

export const CATALOG_ART_METHOD=`Realizujesz KONKRETNE formaty istniejącej biblioteki przypisane do slotów. Każdy slot ma zamknięte copy, format_id i definicję formatu. Nie zmieniaj formatu ani słów; nie dodawaj etykiet, CTA, podpisów czy elementów przykładu. Instrukcja formatu opisuje mechanizm wizualny, nie gotowy szablon do skopiowania. Obce przykłady, kolory, nazwy, liczby, cudze podpisy i wymyśleni autorzy nigdy nie trafiają do naszej reklamy. Uwagi o brakujących danych również nie trafiają na reklamę.
Marka daje OBOWIĄZUJĄCĄ nazwę, oryginalne logo i paletę. Projektowane tła, typografia, kształty, papier i akcenty czerpią kolory z tej palety lub bliskich odcieni. Nie twórz obcej palety dla różnorodności. Naturalne kolory produktu, skóry i sfotografowanego otoczenia zachowaj naturalne, bez filtra marki. Logo zachowuje oryginalny kształt, napis i kolory. W zaprojektowanej reklamie umieść je dyskretnie, bez automatycznej stopki. voice=casual to codzienna relacja z osobistą historią: zwykłe zdjęcie telefonem, prosty regularny czytelny napis, bez wielkiego nagłówka, panelu, dodanego logo, CTA i makiety IG.
Różnorodność powstaje przez różne wybrane formaty, kompozycję, perspektywę, skalę produktu, sposób fotografowania/ilustrowania i hierarchię. Nie zastępuj różnych formatów kolejnym kadrem tego samego zdjęcia z nagłówkiem nad nim. Także przy jednym wybranym formacie dobierz sensownie różne wykonania w jego obrębie. Patrz na wcześniejsze oprawy tej serii; brak obowiązkowego zestawu lub kolejności.
Dla slotu zwróć slot, image_prompt (zwięzły akapit, około 30–50 słów: wykonanie, scena, położenie zamkniętego tekstu i istotna fizyka użycia) i visual_identity: image_treatment, typography, color_direction (wyłącznie w marce), composition. Każde pole visual_identity to krótka konkretna fraza. Opisy mają realizować przypisany format. Nie powtarzaj copy ani całej instrukcji formatu. SKU i logo dostaniesz jako referencje. Zachowaj cały zestaw produktu i prawidłowe użycie. Przy tułowiu pokaż całą głowę i szyję; detal dłoni wchodzi z krawędzi bez fragmentu tułowia. Tekst łam wyłącznie między całymi słowami. Obraz, litery i logo rysuje model obrazowy w jednej całości. Bez ocen i redakcji tekstów.`;
const CatalogDirection=z.object({ads:z.array(z.object({slot:z.string(),image_prompt:z.string().min(20),visual_identity:VisualIdentity}).strict()).min(1).max(10)}).strict();
const CompactDirection=z.object({ads:z.array(z.object({slot:z.string(),image_prompt:z.string().min(20)}).strict()).min(1).max(10)}).strict();
export function catalogDirectionSchema(count:number,compact=false){
  if(compact)return {type:'object',additionalProperties:false,required:['ads'],properties:{ads:{type:'array',minItems:count,maxItems:count,items:{type:'object',additionalProperties:false,required:['slot','image_prompt'],properties:{slot:{type:'string'},image_prompt:{type:'string'}}}}}};
  const schema=styledDirectionSchema(count),item=schema.properties.ads.items;
  return {...schema,properties:{ads:{...schema.properties.ads,items:{...item,required:['slot','image_prompt','visual_identity'],properties:{slot:{type:'string'},image_prompt:{type:'string'},visual_identity:item.properties.visual_identity}}}}};
}
export function bindCatalogDirections(value:unknown,copy:z.infer<typeof WrittenCopy>[],placements:Placement[],formats:ReturnType<typeof activeImageFormats>,compact=false){
  const r=compact?CompactDirection.parse(value):CatalogDirection.parse(value);
  if(r.ads.length!==placements.length||new Set(r.ads.map(a=>a.slot)).size!==placements.length)throw new Error('Niepełna liczba kompozycji.');
  return placements.map(p=>{
    const a=r.ads.find(a=>a.slot===p.slot),c=copy.find(c=>c.id===p.copy_id),f=formats.find(f=>f.id===p.format_id);
    if(!a||!c||!f)throw new Error('Nieznany slot, tekst lub format kompozycji.');
    return {angle:c.angle,visible_text:[...c.visible_text],primary_text:c.primary_text,branding:c.voice==='casual'||f.id==='raw-image-ad'?'none' as const:'logo' as const,
      image_prompt:a.image_prompt,execution:f.name,copy_id:c.id,format_id:f.id,...('visual_identity' in a?{visual_identity:a.visual_identity as z.infer<typeof VisualIdentity>}:{})};
  });
}
export function catalogBrandInstruction(brand:{name:string;palette:unknown},branding:string,identity?:VisualIdentity){
  return `BRAND IDENTITY: name ${JSON.stringify(brand.name)}, approved palette ${JSON.stringify(brand.palette)}. Designed backgrounds, typography, shapes and accents MUST use this palette or close tonal shades, never a different palette for variety. Keep photographed surroundings, skin and the exact SKU in their natural colors; no brand tint over the photograph. ${branding==='logo'?'Include the authentic small logo from its reference with original lettering, shape and colors.':'No added logo, branded footer, CTA or brand presentation.'}${identity?' LOCKED FORMAT EXECUTION: '+JSON.stringify(identity)+'. Realize this treatment, typography and composition within the approved brand palette.':''}`;
}

// Excerpts from the selected library entry, not a second catalog. Full source remains pinned.
export function formatArtExcerpt(f:ReturnType<typeof activeImageFormats>[number]){
  const sections=f.instruction.split(/(?=^## )/m);
  const selected=sections.filter(x=>/^## (Czym jest|Odmiany|Co widać na przykładach)/.test(x));
  const excerpt=selected.map(x=>x.length>1800?x.slice(0,1800).replace(/\s+\S*$/,''):x).join('\n');
  return {id:f.id,name:f.name,mechanism:f.mechanism,instruction:excerpt||f.instruction.slice(0,4000)};
}
export const CATALOG_WRITING_METHOD_V2=CATALOG_WRITING_METHOD+`
Przed oddaniem przeczytaj tekst jako osoba, która nie zna raportu ani wcześniejszych reklam. Czy od razu wie, o jaką konkretną sytuację chodzi i po co kupić tę rzecz? Nie pomijaj momentu lub skutku, który nadaje problemowi znaczenie, zostawiając ogólne „jeśli trzeba coś zrobić, lepiej zrobić to wcześniej”. W osobistej relacji samo wyliczenie chodzenia, odkładania i sprawdzania jest słabsze niż rozpoznawalny nawyk, irytujący skutek lub wątpliwość i własny powód użycia rzeczy. Zredaguj to w tym samym pisaniu, bez raportu z oceny. Trafny argument może naturalnie zbiegać się z kalibracją dla tego samego produktu; nie uciekaj od niego tylko po to, żeby wymyślić inną myśl. Nie kopiuj gotowej reklamy jako szablonu.`;
export const CATALOG_ART_METHOD_V2=CATALOG_ART_METHOD.slice(0,CATALOG_ART_METHOD.indexOf('Dla slotu zwróć'))+`
Masz fragmenty WYBRANYCH oryginalnych definicji z biblioteki, w tym ich odmiany i opisy przykładów. Wykorzystaj konkretny sposób wykonania formatu, zamiast sprowadzać każdy do kremowego zdjęcia z nagłówkiem u góry. Projektowane reklamy mogą śmiało używać głównego koloru swojej marki; nie wybieraj zawsze tylko jej neutralnego tła. Same palety się nie zmieniają. Naturalna relacja ma wyglądać jak faktyczny kadr z telefonu, bez reklamowego portretu z produktem.
Zwróć wyłącznie ads: slot i image_prompt. Jeden zwięzły akapit około 25–35 słów na obraz: konkretna kompozycja i perspektywa wynikające z formatu, położenie zamkniętego tekstu i istotna fizyka użycia. Nie powtarzaj napisów, ogólnych instrukcji, palety, specyfikacji ani opisu logo. Nie zwracaj osobnego visual_identity; renderer dostaje markę, produkt i zamknięte copy bezpośrednio. Bez ocen i redagowania słów.`;

/** Read the brand as stored; older brands kept the same palette in colors. */
export function storedBrandPalette(brand:{palette?:unknown;colors?:unknown}){
  return brand.palette??brand.colors??null;
}

/** An explicit provider refusal is not an invalid ad and must not be auto-retried as malformed JSON. */
export function catalogRefusal(value:unknown){
  const r=z.object({placements:z.array(z.unknown()).max(0),copy:z.array(z.object({visible_text:z.array(z.string()).max(0),primary_text:z.string()}).passthrough()).min(1)}).passthrough().safeParse(value);
  if(!r.success)return null;
  return r.data.copy.map(c=>c.primary_text).find(t=>/^\s*(?:nie mog[eę] (?:przygotowa[cć]|stworzy[cć]) reklam|i (?:cannot|can't) (?:create|prepare) (?:ads|advertisements))/i.test(t))??null;
}
