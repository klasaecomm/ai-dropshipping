// Produkt dodany ręcznie: zdjęcie produktu albo link do AliExpress
// oraz opcjonalnie marka, na której kreacjach się wzorujemy. Czyste funkcje — bez sieci i bazy.

/** Identyfikator oferty AliExpress z linku (…/item/1005001234567890.html albo productId=…). */
export function aliProductId(raw:unknown):string|null{
  if(typeof raw!=='string'||!raw.trim())return null;
  let url:URL;try{url=new URL(raw.trim());}catch{return null;}
  if(!/(^|\.)aliexpress\.(com|us|ru)$/i.test(url.hostname)&&!/(^|\.)aliexpress\.[a-z.]+$/i.test(url.hostname))return null;
  const id=url.pathname.match(/\/item\/(\d{10,20})(?:\.html)?/i)?.[1]??url.searchParams.get('productId')??url.searchParams.get('product_id');
  return id&&/^\d{10,20}$/.test(id)?id:null;
}
export const aliCanonical=(id:string)=>`https://www.aliexpress.com/item/${id}.html`;
/** Oferta AliExpress wskazana przez operatorkę w zakładce AliExpress: produkt i — jeśli link go ma — wariant (SKU). */
export function operatorOffer(raw:unknown){
  const id=aliProductId(raw);if(!id)return null;
  let sku:string|null=null;try{const u=new URL(String(raw).trim());sku=u.searchParams.get('skuId')??u.searchParams.get('sku_id')??u.searchParams.get('skuid');
   // Link z wyszukiwarki AliExpress niesie wybrany wariant w pdp_npi („…!@<ślad>!<skuId>!sea!PL…”) 
   // Wilena: wkleiła „1 szt.”, a bez odczytu SKU agent wziął „2 szt.”.
   sku??=/!@[0-9a-z]+!(\d{10,25})!/i.exec(u.searchParams.get('pdp_npi')??'')?.[1]??null;}catch{}
  return {url:aliCanonical(id),product_id:id,sku_id:sku&&/^\d{5,25}$/.test(sku)?sku:null};
}
export function operatorOfferHint(o:{url:string;product_id:string;sku_id:string|null}){
  return `OPERATORKA ZNALAZŁA TEN PRODUKT NA ALIEXPRESS: ${o.url} (product_id ${o.product_id}${o.sku_id?`, sku_id ${o.sku_id}`:''}). To jest produkt, który sprzedajemy — nie szukaj innych ofert. Sprawdź wyłącznie tę ofertę: aliexpress_variants (${o.sku_id?`użyj SKU ${o.sku_id}`:'wybierz wariant będący KOMPLETNYM produktem jak na zdjęciach i w reklamie — nie samą część, wkład, filtr ani dodatek; sprzedawcy często dają jako pierwszy i najtańszy wariant samą część, żeby obniżyć cenę w katalogu'}), aliexpress_product_details, aliexpress_shipping do Polski dla tego SKU, archive_aliexpress_product dla tego SKU oraz compare_source_media. Zwróć ją jako jedynego dostawcę w suppliers — także gdy termin dostawy przekracza zasadę sklepu albo sklep ma słabe oceny (aplikacja pokaże wtedy ostrzeżenie); nigdy nie podstawiaj innej oferty ani zapisanych wyników.`;
}

const norm=(value:unknown)=>String(value??'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/^https?:\/\//,'').replace(/^www\./,'').replace(/[^a-z0-9]+/g,'');
const domainOf=(value:unknown)=>{try{return new URL(String(value)).hostname.replace(/^www\./,'').toLowerCase();}catch{return null;}};

export type BrandCandidate={id:number;name:string;ads:number;domains:string[];best_score:number|null};
/** Marki z reklam znalezionych po nazwie albo adresie sklepu — każda raz, z liczbą reklam i domenami. */
export function brandCandidates(ads:any[]):BrandCandidate[]{
  const byId=new Map<number,BrandCandidate>();
  for(const ad of Array.isArray(ads)?ads:[]){
    const id=Number(ad?.brand?.id);if(!Number.isSafeInteger(id)||id<=0)continue;
    const c=byId.get(id)??{id,name:String(ad.brand?.name??`Marka ${id}`),ads:0,domains:[],best_score:null};
    c.ads++;const d=domainOf(ad.landing_page);if(d&&!c.domains.includes(d))c.domains.push(d);
    const score=Number(ad.performance_score);if(Number.isFinite(score))c.best_score=Math.max(c.best_score??score,score);
    byId.set(id,c);
  }
  return [...byId.values()].sort((a,b)=>b.ads-a.ads||(b.best_score??0)-(a.best_score??0));
}
/**
 * Marka pasuje bez pytania tylko wtedy, gdy jest jedna i jednoznaczna: nazwa albo domena sklepu
 * odpowiada temu, co wpisała operatorka. Przy kilku podobnych wybór zostaje przy niej — pomyłka
 * to kilkadziesiąt reklam nie tej firmy w kopiowaniu.
 */
export function matchBrand(query:string,candidates:BrandCandidate[]):BrandCandidate|null{
  const q=norm(query);if(!q)return null;
  const qDomain=domainOf(/^https?:\/\//i.test(query)?query:`https://${query.trim()}`);
  const exact=candidates.filter(c=>norm(c.name)===q||(qDomain&&qDomain.includes('.')&&c.domains.some(d=>d===qDomain||d.endsWith(`.${qDomain}`))));
  return exact.length===1?exact[0]:null;
}
/** Reklamy marki do wzorowania: najlepsze według oceny GetHookd, dni emisji; bez duplikatów obrazu. */
export function selectBrandAds(candidates:any[],brandId:number,limit=10){
  const unique=new Map<number,any>();
  for(const ad of candidates)if(Number.isSafeInteger(Number(ad?.id))&&Number(ad?.brand?.id)===brandId)unique.set(Number(ad.id),ad);
  const seen=new Set<string>();
  return [...unique.values()].sort((a,b)=>(Number(b.performance_score)||0)-(Number(a.performance_score)||0)||(b.status==='active'?1:0)-(a.status==='active'?1:0)||(Number(b.days_active)||0)-(Number(a.days_active)||0)||Number(a.id)-Number(b.id))
    .filter(ad=>{const url=ad.primary_media?.url;if(!url)return true;if(seen.has(url))return false;seen.add(url);return true;}).slice(0,limit);
}
