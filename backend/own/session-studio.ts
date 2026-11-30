import {z} from 'zod';
import {ProductIdentity} from './arguments';
import {WrittenCopy} from './copywriting';
import origin from './session-origin.json';

// Independent of the legacy application catalog and its one-response author.
export const SESSION_STUDIO_POLICY='t3-session-studio-v1';
const Draft=z.object({source:z.string().min(3),motivation:z.string().min(5),copy:WrittenCopy}).strict();
const CopyReply=z.object({product:ProductIdentity,drafts:z.array(Draft).min(1).max(8)}).strict().superRefine((v,ctx)=>{
  if(new Set(v.drafts.map(d=>d.copy.id)).size!==v.drafts.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:'Powtórzone ID zamkniętych tekstów.'});
});
const Placement=z.object({slot:z.string(),copy_id:z.string(),execution:z.string().min(3),graphic_language:z.string().min(40),scene:z.string().min(40)}).strict();
const ArtReply=z.object({placements:z.array(Placement).min(1).max(10)}).strict();
type Slot={key:string;reuse?:boolean;renderOnly?:boolean;copyOnly?:boolean;original?:any};
type Ask=(key:string,options:any)=>Promise<any>;

export const SESSION_COPY_METHOD=`Pracujesz nad tekstami reklam tak jak w rozmowie z klientem, PRZED projektowaniem obrazów. Przeczytaj cały bieżący research, obejrzyj definitywne zdjęcie SKU i oryginalne logo. Rozdziel fakty produktu od problemów, języka i doświadczeń klientów. Zapisz product.description i components po angielsku: rzeczywisty wygląd, skład, charakterystyczne części, mocowanie i fizyka użycia. Nie przepisuj zaleceń autora raportu jako tekstu reklamy i nie przypisuj ofercie funkcji innego wariantu. Marka reklamy nie przemianowuje oznaczeń sprzętu ani aplikacji OEM.

Wybierz najmocniejsze konkretne powody zakupu. Dla każdego zapisz source — faktyczny fragment/sekcję materiałów, motivation — jednym zdaniem, co człowiek chce zmienić i dlaczego ta funkcja jest odpowiedzią, oraz gotowe copy. Nie robisz opisu kategorii, parametrów ani listy obsługi. Nazwij znany człowiekowi moment, jego irytujący skutek lub nieskuteczną dotychczasową metodę. Obraz ma potem pokazać tę myśl, nie zastąpić jej braku. Dopowiedzenie łączy problem z odpowiedzią TEJ rzeczy, bez ogólnego „może pomóc”. Nie usuwaj skutku, który nadaje sytuacji znaczenie, zostawiając instrukcję sprawdzania lub odkładania.

Pisz zwykłymi polskimi słowami, jak człowiek. Bez wierszy, rymów, zagadek, aforyzmów i sztucznego reklamowego tonu. Krótki nagłówek oraz proste dopowiedzenie; delikatne wezwanie do sprawdzenia produktu może domknąć reklamę. Nie wypełniaj wszystkich tych miejsc na siłę. Każdy fragment, także ewentualne CTA, jest już ostatecznym tekstem. visible_text zawiera kolejno nagłówek, dopowiedzenie i ewentualne CTA. To nie musi być osobny argument na każdy obraz: ten sam mocny gotowy tekst ma prawo dostać kilka całkiem różnych opraw. W Mix rozważ różne mocne motywacje z całego researchu, nie trzy parafrazy pierwszej myśli. Maksimum nie jest liczbą do wypełnienia słabszymi propozycjami.

Możesz także dopracować osobistą, krótką historię do mocnego argumentu, jeśli pasuje: zwyczajny moment, nawyk, jego skutek i własny powód użycia rzeczy. To alternatywna forma gotowego tekstu, nie obowiązkowy trzeci slot. voice=casual, cała wypowiedź w jednym visible_text; potoczny rytm, dozwolone małe litery, bez sprzedawania marki, nagłówka, CTA i formalnych łączników. Nie opowiadaj samego chodzenia i naciskania przycisków. Zapisz naturalne łamanie krótkiego podpisu na telefon, bez rozdzielania zdań na trzy hasła. To fikcyjny scenariusz kreacji, bez udawania zweryfikowanej recenzji lub autora. Zdjęcie bez napisów może mieć visible_text=[] oraz osobny primary_text, wyłącznie gdy taki post jest częścią zlecenia.

Na tym etapie nie wybierasz formatów, stylów, scen ani układów. Dopracuj słowa, zanim przekażesz je do opraw. Nie wymyślaj cen, dowodów, wyników, gwarancji ani skutków zdrowotnych. Funkcja jawnie opisana w ofercie wystarcza do pokazania jej zwykłego zastosowania. Oddaj tylko końcowy JSON, bez ocen i toku rozumowania: {product:{description,components},drafts:[{source,motivation,copy:{id,angle,voice,visible_text,primary_text}}]}. voice=direct|casual. Przy locked_copy oddaj wyłącznie {product}; tych słów nie zmieniasz.`;

export const SESSION_ART_METHOD=`Masz już DOPRACOWANE, ZAMKNIĘTE słowa. Teraz wykonaj osobne zadanie zaprojektowania całej serii, jak przy powstawaniu zaakceptowanej serii wzorcowej. Nie pisz nowych tekstów i nie streszczaj istniejących. Każda pozycja wskazuje copy_id; wolno użyć tego samego dobrego tekstu wielokrotnie. Nie potrzebujesz nowej słabszej myśli dla kolejnego obrazu.

Nie korzystasz z biblioteki formatów aplikacji. Materiał graphic_directions zawiera dosłowne instrukcje opraw z tamtej sesji: to punkt odniesienia konkretności projektu i rzeczywistej rozpiętości wizualnej. Z całego repertuaru wybierz i przypisz faktycznie różne wykonania dla tej paczki, dopasowane do argumentów i produktu; możesz zaprojektować własne równie konkretne wykonanie. Nie ma stałego zestawu ani kolejności dla każdego produktu. Decyzja o oprawie jest obowiązującym projektem dla obrazu, nie luźną inspiracją. Sam nowy kadr, tło, kolor lub podział zdjęcia nie daje różnorodności. Porównaj projekty razem w tej samej pracy: co widz widzi pierwsze, jaki jest rodzaj obrazu, jaka skala produktu i liter, ile pustej przestrzeni, gdzie jest tekst. Nie oddawaj trzech wariantów tej samej fotografii z nagłówkiem. Nie sprowadzaj palety do kremowego tła każdego projektu.

Dla każdego slotu zwróć execution — nazwę konkretnej oprawy, graphic_language — pełne stanowcze polecenie projektu (hierarchia, proporcje, rodzaj obrazu, typografia, pusta przestrzeń, położenie zamkniętych słów i logo), oraz scene — osobny konkretny kontekst fotografii/ilustracji i użycia produktu. W oryginalnym procesie obie te części szły bezpośrednio do generatora. Nie skracaj ich do „minimalizm”, „editorial” albo samego zdjęcia w użyciu. W miarę potrzeby dokładnie określ relacje wielkości i położenia. Nie powtarzaj napisów ani całej specyfikacji SKU.

Nazwa, oryginalne logo i projektowane kolory pochodzą z zatwierdzonej marki. Naturalne otoczenie i produkt zachowują swoje kolory. Zachowaj wyraźne różnice między małym packshotem w pustej przestrzeni, plakatem typograficznym, kolażem, detalem, ilustracją, editorialem, schematem i studyjnym światłem — to możliwe decyzje, nie obowiązkowa rotacja. Nie dokładaj fikcyjnych danych ani słabszego copy, żeby uzasadnić oprawę.

Krótka osobista historia jest w tej samej puli: wybierz gotowy tekst voice=casual tylko gdy zwykły telefoniczny moment służy argumentowi. Zdjęcie ma wyglądać jak uchwycone w codziennej czynności, nie jak reklama wnętrza lub katalogowe zbliżenie z małym podpisem. Zaplanuj, co w kadrze pokazuje powód użycia rzeczy. Naturalne rekwizyty i niedoskonałość, zwykły punkt widzenia, bez domyślnego swetra/roślin/kubka. Jeden regularny czytelny podpis w spokojnym obszarze, bez nagłówka, karty, dodanego logo, CTA i makiety IG. Nie musi wystąpić w każdej serii.

Aktualne SKU rozstrzyga kształt i zestaw. W scenie muszą być wiarygodne mocowanie, kierunek, podparcie i skala. Główne części zestawu są rozpoznawalne; nie rozkładaj opakowań i drobnych zapasów dla katalogowej kompletności. Cała głowa przy sylwetce; detal ręki naturalnie z krawędzi. Nie wymyślaj wyników ekranów ani interfejsu. Uwagi operatora i wskazane wzory wiążą. Przy poprawce copy zachowaj dostarczony projekt, przy graphic zachowaj dosłowne locked_copy. Zwróć wyłącznie JSON {placements:[{slot,copy_id,execution,graphic_language,scene}]}, po jednej pozycji na każdy wymagany slot. Żadnego format_id ani nowych słów reklamy.`;

export async function writeSessionAds(o:{context:any;refs:string[];slots:Slot[];ask:Ask;active:()=>Promise<void>;progress:()=>Promise<void>;offerGuidance:string}){
  const {context,slots}=o;
  const locked=slots.every(s=>s.reuse||s.renderOnly);
  const originals=slots.map((s,i)=>s.original?{slot:s.key,copy:{id:`c${i+1}`,angle:s.original.angle,voice:s.original.editorial?.fast?.branding==='none'?'casual':'direct',visible_text:s.original.visible_text??s.original.copy_pl?.story_lines??[],primary_text:s.original.copy_pl?.primary_text??''},image_prompt:s.original.image_prompt,execution:s.original.editorial?.fast?.execution}:null);
  const lockedCopy=locked?originals.map(x=>x!.copy as z.infer<typeof WrittenCopy>):undefined;
  const writing={research:context.research,sku:context.sku,brand:context.brand,rules:context.rules,research_screens:context.research_screens,references:context.references,usage:context.usage,chosen_angle:context.chosen_angle,request:context.request,originals,...(lockedCopy?{locked_copy:lockedCopy}:{}),max_drafts:slots.every(s=>s.copyOnly)?slots.length:Math.min(8,Math.max(3,slots.length+2))};
  const written=await o.ask('session-copy-v1',{instructions:SESSION_COPY_METHOD+'\n'+o.offerGuidance,prompt:'PEŁNE AKTUALNE MATERIAŁY I ZLECENIE:\n'+JSON.stringify(writing),images:o.refs,effort:'medium',timeoutSec:300,retryModelTimeout:false,label:'Research → dopracowane teksty',parse:(v:any)=>locked?z.object({product:ProductIdentity}).strict().parse(v):CopyReply.parse(v)});
  if(written.error)return written;
  const drafts=lockedCopy?lockedCopy.map(copy=>({source:'Zamknięte słowa wybranej kreacji',motivation:copy.angle,copy})):written.drafts;
  const copies: z.infer<typeof WrittenCopy>[]=drafts.map((d:any)=>d.copy);
  if(slots.every(s=>s.copyOnly||s.renderOnly))return {product:written.product,ads:slots.map((s,i)=>({...copies[locked?i:0],copy_id:copies[locked?i:0].id,branding:copies[locked?i:0].voice==='casual'?'none':'logo',execution:originals[i]!.execution??'Zaakceptowana scena',image_prompt:originals[i]!.image_prompt}))};
  await o.active();await o.progress();
  const designed=await o.ask('session-art-v1',{instructions:SESSION_ART_METHOD,prompt:'ZAPROJEKTUJ KONKRETNE OPRAWY DO ZAMKNIĘTYCH TEKSTÓW:\n'+JSON.stringify({product:written.product,brand:context.brand,closed_drafts:drafts,graphic_directions:origin.graphic_directions,request:context.request,rules:context.rules,usage:context.usage,// Bez zamkniętych słów oryginał slotu nie ma identyfikatora tekstu: inaczej oprawy wskazują c1…c4
     // oryginałów zamiast nowych d1…, a walidacja odrzuca cały plan.
     slots:slots.map((s,i)=>({slot:s.key,...(locked?{copy_id:copies[i].id}:{}),original:locked||!originals[i]?originals[i]:{...originals[i],copy:{...originals[i]!.copy,id:undefined}}})),references:context.references}),images:o.refs,effort:'medium',timeoutSec:300,retryModelTimeout:false,label:'Gotowe teksty → konkretne różne oprawy',parse:(v:any)=>{
    const r=ArtReply.parse(v);
    if(r.placements.length!==slots.length||new Set(r.placements.map(p=>p.slot)).size!==slots.length)throw new Error('Niepełny lub powtórzony plan opraw.');
    for(const p of r.placements){const i=slots.findIndex(s=>s.key===p.slot);if(i<0||!copies.some(c=>c.id===p.copy_id)||locked&&p.copy_id!==copies[i].id)throw new Error('Oprawa nie wskazuje właściwego zamkniętego tekstu.');}
    return r;
  }});
  if(designed.error)return designed;
  return {product:written.product,ads:slots.map((slot,i)=>{
    const p=designed.placements.find((p:any)=>p.slot===slot.key),c=copies.find(c=>c.id===p?.copy_id);
    if(!p||!c||locked&&p.copy_id!==copies[i].id)throw new Error('Oprawa nie wskazuje właściwego zamkniętego tekstu.');
    return {...c,copy_id:c.id,branding:c.voice==='casual'?'none':'logo',execution:p.execution,image_prompt:p.graphic_language+'\n\nSPECIFIC PHOTO/ART CONTEXT:\n'+p.scene};
  })};
}

export function sessionImagePrompt(o:{aspect:string;copy:any;product:any;brand:any;edit?:boolean}){
  if(o.copy.branding==='none'&&!o.copy.visible_text.length)return sessionPhotoPrompt(o.aspect,o.copy,o.product);
  if(o.copy.branding==='none')return `Create the complete everyday smartphone photograph, aspect ${o.aspect}. Reference 1 is the exact selected SKU only. ${o.edit?'Reference 1 is instead the accepted photograph to edit, reference 2 identifies the real SKU. Preserve that photograph outside the requested caption change.':''} All photograph and writing must be generated inside the returned raster.\nLOCKED SKU: ${JSON.stringify(o.product)}\nPHONE PHOTOGRAPH AND CAPTION PLACEMENT:\n${o.copy.image_prompt}\n${origin.native_caption_style}\nEXACT NEW CAPTION:\n${o.copy.visible_text.join('\n')}\nNo brand logo, CTA, panel or social UI. Preserve exact words, Polish diacritics and natural anatomy. Return only the finished image.`;
  const common=origin.complete_ad_prompt.replace('portrait 4:5','portrait '+o.aspect);
  return (o.edit?common.replace('Reference 1 identifies the selected SKU, reference 2 is the selected brand logo.','Reference 1 is the original advertisement to edit: preserve all elements outside the requested correction. Reference 2 identifies the actual SKU; reference 3 is the original logo.'):common)+`\nEXACT SKU IDENTITY:\n${JSON.stringify(o.product)}\n\nACTUAL BRAND IDENTITY:\n${JSON.stringify(o.brand)}. Use the authentic reference logo and approved palette. Clean Karla-like brand sans typography, varied hierarchy as the specific design requires.\n\nMANDATORY GRAPHIC LANGUAGE AND SPECIFIC PHOTO/ART CONTEXT:\n${o.copy.image_prompt}\n\nEXACT HEADLINE:\n${o.copy.visible_text[0]??''}\n\nEXACT REMAINING ADVERTISING WORDS IN ORDER:\n${o.copy.visible_text.slice(1).join('\n')}\n\nFinal checks: exact copy and original logo; same selected SKU in every occurrence; plausible hands, use and physical contact; and the distinctive layout above, not the default headline/photo/footer template. Return only the complete finished image.`;
}

export function sessionPhotoPrompt(aspect:string,copy:any,product:any){
  return `Create the complete ordinary handheld smartphone photograph, aspect ${aspect}. Reference 1 identifies the exact selected SKU only, not its supplier composition or background. This is the photo stage of a later caption edit: NO overlaid words, labels, brand logo, CTA, panel or social UI. Preserve natural product markings only. The final caption will be added in the next image edit. Reserve the quiet area described for it, but do not draw any lettering now.\nLOCKED ACTUAL SKU:\n${JSON.stringify(product)}\nCONCRETE PHONE PHOTOGRAPH AND FRAMING:\n${copy.image_prompt}\nShow the product in the meaningful everyday action, not a glossy furniture photograph. Natural physical contact, scale, attachment and anatomy, entire head if a torso appears. Return only the complete photograph.`;
}
