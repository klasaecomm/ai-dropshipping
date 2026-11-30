import * as cheerio from 'cheerio';
import {z} from 'zod';

export const SUPPLIER_MATERIALS_POLICY='ali-description-images-v1';
export type SupplierDescriptionImage={id:string;source_url:string;asset_id:string|null;mime_type:string|null};
const mediaUrl=(raw:unknown,base:string)=>{if(typeof raw!=='string'||!raw.trim())return null;try{const u=new URL(raw.trim(),base);return /^https?:$/.test(u.protocol)?u.toString():null;}catch{return null;}};

/** The description is often entirely pictures. Keep its sources alongside text instead of stripping it to "". */
export function supplierMaterials(selected:any){
 const details=selected?.details??{};
 const base=`https://www.aliexpress.com/item/${selected?.product_id??details.productId??''}.html`;
 const $=cheerio.load(String(details.descriptionHtml??''));
 const urls:string[]=[];
 const add=(raw:unknown)=>{const url=mediaUrl(raw,base);if(url&&!urls.includes(url))urls.push(url);};
 $('img').each((_,el)=>{for(const key of ['src','data-src','data-original'])add($(el).attr(key));});
 $('img, picture source').each((_,el)=>{for(const key of ['srcset','data-srcset']){const candidates=String($(el).attr(key)??'').split(',').map(x=>x.trim().split(/\s+/)[0]).filter(Boolean);if(candidates.length)add(candidates.at(-1));}});
 $('script,style,noscript').remove();
 $('br').replaceWith(' ');
 $('p,div,li,td,th,tr,h1,h2,h3,h4,h5,h6,section,article,dt,dd').append(' ');
 const text=$.root().text().replace(/\s+/g,' ').trim();
 const assets=Array.isArray(selected?.assets)?selected.assets:[];
 const material=(source_url:string,id:string):SupplierDescriptionImage=>{
  const asset=assets.find((a:any)=>[a.source_url,...(Array.isArray(a.metadata?.source_urls)?a.metadata.source_urls:[])].some(u=>mediaUrl(u,base)===source_url));
  return {id,source_url,asset_id:asset?.id??null,mime_type:asset?.mime_type??null};
 };
 const images=urls.map((url,i)=>material(url,`description-${i+1}`));
 const galleryUrls=[...new Set<string>((Array.isArray(details.imageUrls)?details.imageUrls:[]).map((u:unknown)=>mediaUrl(u,base)).filter((u:string|null):u is string=>!!u&&!urls.includes(u)))];
 const gallery=galleryUrls.map((url,i)=>material(url,`gallery-${i+1}`));
 return {policy:SUPPLIER_MATERIALS_POLICY,text,images,gallery};
}

const Review=z.object({id:z.string(),status:z.enum(['viewed','unavailable']),applicability:z.enum(['selected_sku','other_variant','other_product','uncertain']),observations:z.string().trim().min(5)});
/** Check delivery coverage, not marketing quality: every source must be accounted for, including a failed download. */
export function readSupplierMaterialsReview(value:unknown,selected:any){
 const materials=supplierMaterials(selected);
 const read=z.array(Review).parse(value??[]);
 if(read.length!==materials.images.length||new Set(read.map(r=>r.id)).size!==read.length||read.some(r=>!materials.images.some(m=>m.id===r.id)))
  throw new Error('Research nie rozliczył wszystkich grafik opisu AliExpress.');
 const images=materials.images.map(m=>({...m,...read.find(r=>r.id===m.id)!}));
 return {policy:SUPPLIER_MATERIALS_POLICY,images,complete:images.every(i=>i.status==='viewed')};
}

export const SUPPLIER_MATERIALS_METHOD=`OPIS OFERTY W GRAFIKACH jest częścią danych produktu, także gdy opis tekstowy jest pusty. Obejrzyj KAŻDĄ grafikę z listy „Grafiki opisu AliExpress”, odczytaj napisy i ilustracje. To osobne materiały od głównego zdjęcia wariantu; obejrzenie samego SKU nie wystarcza. Pobierz zapisane kopie przez terminal pod podanymi adresami (curl -L), zapisz pliki i obejrzyj je narzędziem obrazu. Do oględzin używaj czytelnych kopii JPEG do 1024 px, po kilka obrazów; długie grafiki możesz podzielić na czytelne fragmenty. Nie ładuj całej galerii jako pełnowymiarowych PNG. Galeria oferty jest dodatkowym materiałem: sprawdź istotne instrukcje i cechy, zawsze rozróżniając warianty. Pracujesz wyłącznie z tymczasowymi kopiami materiałów, bez zmiany repozytorium. Przy braku zapisanej kopii użyj oryginalnego adresu. Gdy zapisany plik nie działa, spróbuj adresu źródłowego; gdy nadal go nie odczytasz, zapisz unavailable i przyczynę zamiast twierdzić, że oferta nie zawiera informacji.

Oddziel: widoczną konstrukcję i instrukcję; DEKLARACJE SPRZEDAWCY dotyczące funkcji i zwykłego zastosowania; relacje klientów; wyniki niezależnych pomiarów. Brak własnego badania nie oznacza braku deklarowanej funkcji. Zapisz, co oferta faktycznie deklaruje i jak łączy funkcję z potrzebą, bez przepisywania nieudokumentowanych procentów jako dowodów. Sprawdź zgodność każdej grafiki z wybranym SKU: oferta może zawierać inne warianty, inne produkty, obcą markę, sprzeczne parametry i dodatki, których ten wariant nie zawiera. Zapisz je jako takie zamiast dopisywać ich cechy do SKU.

W raporcie i briefie połącz faktyczne funkcje oraz właściwie przypisane deklaracje z głównymi problemami i powodami zakupu z badania klientów. Rozdziel codzienny komfort i pielęgnację od obietnic leczenia. Zalecenia o testach i braki dowodów zapisuj osobno; nie zastępuj przez nie całego celu zakupu edukacją, wyglądem lub samą wymianą rzeczy. Nie przepisuj instrukcji sprzedawcy ani tej instrukcji jako gotowego tekstu reklam.

W JSON sekcji fakty dodaj pole supplier_materials: tablicę po JEDNYM wpisie na każdą grafikę opisu, z dokładnym id z listy. Kształt wpisu: {"id":"description-1","status":"viewed","applicability":"selected_sku","observations":"Co odczytano, jakie funkcje sprzedawca deklaruje, istotne ograniczenie przypisania do wariantu"}. status=viewed|unavailable; applicability=selected_sku|other_variant|other_product|uncertain. Dla unavailable podaj przyczynę w observations. Tablica [] tylko przy braku grafik opisu. Szczegóły i źródła odczytu umieść też w raporcie, aby kolejne etapy miały pełny materiał.`;
