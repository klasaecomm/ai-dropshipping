/**
 * Zwiad dostawcy — aplikacja sama, zanim ruszy agent. Agent sam potrafi przeoczyć w wynikach wyszukiwania obrazem właściwą aukcję
 * (sprawdzić zły wariant, wziąć aukcje z magazynów w Europie za chwilowy błąd) i szukać dalej innego produktu. Aplikacja: (1) szuka obrazem na kilku zdjęciach naszego produktu, (2) każdą z najlepszych aukcji porównuje
 * CAŁĄ (compare_listing — wszystkie zdjęcia wariantów i galerii obok naszego produktu), (3) dla tej samej rzeczy sprawdza dostawę
 * naszego wariantu do każdego kraju produktu, także z innego magazynu tej aukcji. Agent dostaje gotową listę: ten sam produkt,
 * który wariant, ile sztuk, czy i za ile dojedzie do każdego kraju — i wybiera z niej, zamiast zgadywać.
 * Każdy krok to zwykłe wywołanie narzędzia sesji (zapisane w app_calls): wznowienie bierze zapisane odpowiedzi, kontrola wyniku
 * widzi te same odczyty co przy agencie.
 */
import {baza} from './db';
import {marketProfile} from '../shared/markets';
import {shipFromOf,type ListingMatch,type ListingVariant} from './supplier-match';

export const SCOUT_VERSION='supplier-scout-v2';
/** Ile zdjęć naszego produktu (wyszukiwanie obrazem i wzorzec porównania). */
export const SCOUT_REFERENCES=3;
/** Ile najlepszych aukcji z wyszukiwania obrazem porównujemy w całości. */
export const SCOUT_LISTINGS=10;
/** Druga runda: ile zdjęć potwierdzonych aukcji szuka dalej i ile nowych aukcji z tych wyszukiwań porównujemy. */
export const SCOUT_SEEDS=3;
export const SCOUT_MORE=8;
/** Ile kandydatek drugiej rundy ocenia sito miniatur w jednym pytaniu (16 obrazów razem z dwoma naszymi zdjęciami). */
export const TRIAGE_MAX=14;
/** Ile magazynów jednej aukcji sprawdzamy na kraj (np. FR nie dowozi do PL, CN tak). */
const ORIGINS_PER_COUNTRY=3;

const PL='PL';
/** Kraje produktu: główny (rynek sklepu głównego, inaczej pierwszy rynek produktu — productMainMarket) i pozostałe rynki produktu.
 *  Bez rynków — Polska. Moduł bez zależności od sklepu: rynki podaje wywołujący (workflow). */
export function supplierCountriesFrom(mainMarketId:string|null|undefined,marketIds:string[]):{main:string;all:string[]}{
  const country=(id:unknown)=>{const c=marketProfile(String(id??''))?.country;return c&&/^[A-Z]{2}$/.test(c)?c:null;};
  const all=[...new Set(marketIds.map(country).filter((c):c is string=>!!c))];
  const main=country(mainMarketId)??(all.includes(PL)||!all.length?PL:all[0]);
  return {main,all:[main,...all.filter(c=>c!==main)]};
}
/** „do Polski”, „do Niemiec”, „na Węgry” — kraj dostawy w komunikatach dla operatorki i agenta. */
const DO_KRAJU:Record<string,string>={PL:'do Polski',DE:'do Niemiec',AT:'do Austrii',CH:'do Szwajcarii',CZ:'do Czech',SK:'na Słowację',HU:'na Węgry',RO:'do Rumunii',FR:'do Francji',
  ES:'do Hiszpanii',IT:'do Włoch',NL:'do Holandii',BE:'do Belgii',PT:'do Portugalii',SE:'do Szwecji',DK:'do Danii',FI:'do Finlandii',IE:'do Irlandii',LT:'na Litwę',LV:'na Łotwę',EE:'do Estonii',
  SI:'do Słowenii',HR:'do Chorwacji',BG:'do Bułgarii',GR:'do Grecji',GB:'do Wielkiej Brytanii',US:'do USA',NO:'do Norwegii'};
export const doKraju=(country:string)=>DO_KRAJU[country]??`do ${country}`;

/** Zdjęcia naszego produktu, pierwsze to dokładnie wariant, który sprzedajemy: zdjęcie operatorki, zdjęcie dotąd wybranego SKU,
 *  zdjęcie z karty produktu, potem galeria dotychczasowej oferty i zdjęcia ze sklepu konkurencji. */
export async function supplierReferenceIds(session:any,max=SCOUT_REFERENCES,db:{query:(sql:string,args?:any[])=>Promise<any>}=baza()):Promise<string[]>{
  const rows=(await db.query("SELECT id,metadata,created_at FROM app_assets WHERE product_id=$1 AND kind='source' AND mime_type LIKE 'image/%' AND COALESCE(metadata->>'purpose','')<>'logo' ORDER BY created_at",[session.product_id])).rows as any[];
  const known=new Set(rows.map(r=>String(r.id)));const ids:string[]=[];
  const add=(id:unknown)=>{const v=String(id??'');if(v&&known.has(v)&&!ids.includes(v)&&ids.length<max)ids.push(v);};
  const prev=session.input?.previous?.supplier?.selected_product;
  for(const r of rows.filter(r=>r.metadata?.manual_upload===true).slice(0,2))add(r.id);
  add(prev?.selected_image_asset_id);
  add(String(session.input?.product?.image_url??'').match(/\/api\/assets\/([0-9a-f-]{36})/i)?.[1]);
  for(const a of prev?.assets??[])if(String(a?.mime_type??'').startsWith('image/'))add(a.id);
  // Zdjęcia ze sklepu konkurencji (archive_store) albo inne zapisane źródła produktu — gdy nic lepszego nie ma.
  for(const r of rows.filter(r=>!(r.metadata?.supplier_product_ids??[]).length))add(r.id);
  return ids;
}

export type Route={country:string;ok:boolean;sku_id:string;ship_from:string;service?:string|null;time?:string|null;cost?:number|null;currency?:string|null;reason?:string|null};
export type ScoutListing={product_id:string;url:string;title:string|null;similarity:number|null;orders:number|null;same_product:boolean;our_variant:boolean;
  sku_id:string|null;variant:string|null;stock:number|null;price:number|null;currency:string|null;note:string;routes:Route[];gone?:boolean};
export type ScoutSummary={version:string;references:string[];countries:{main:string;all:string[]};searched:number;compared:number;listings:ScoutListing[];errors:string[]};
export type ScoutCall=(tool:string,args:any)=>Promise<any>;

const num=(v:unknown)=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const canonical=(id:string)=>`https://www.aliexpress.com/item/${id}.html`;
/** Wyniki wyszukiwań obrazem → jedna pozycja na aukcję, najlepsze similarity wygrywa (z jego skuId i magazynem). */
export function mergeSearchHits(results:any[]):any[]{
  const best=new Map<string,any>();
  for(const r of results)for(const p of r?.data?.products??[]){
    const id=String(p?.productId??'');if(!/^\d{6,25}$/.test(id))continue;
    const prev=best.get(id);if(!prev||(num(p.similarity)??-1)>(num(prev.similarity)??-1))best.set(id,{...prev,...p});
  }
  return [...best.values()].sort((a,b)=>(num(b.similarity)??-1)-(num(a.similarity)??-1));
}
/** Wyniki kilku wyszukiwań → aukcje, które zwraca więcej wyszukiwań, najpierw; potem najlepsze podobieństwo. */
export function rankRepeated(results:any[]):any[]{
  const agg=new Map<string,{hit:any;n:number;sim:number}>();
  for(const r of results){const once=new Set<string>();for(const p of r?.data?.products??[]){
    const id=String(p?.productId??'');if(!/^\d{6,25}$/.test(id)||once.has(id))continue;once.add(id);
    const a=agg.get(id)??{hit:p,n:0,sim:-1};a.n++;const sim=num(p.similarity)??-1;if(sim>a.sim){a.sim=sim;a.hit={...a.hit,...p};}agg.set(id,a);
  }}
  return [...agg.values()].sort((a,b)=>b.n-a.n||b.sim-a.sim).map(a=>a.hit);
}
/** Odpowiedź aliexpress_shipping → trasa. Brak dostawy (no_route) jest wynikiem, nie błędem. */
export function routeOf(country:string,skuId:string,origin:string,result:any,error?:string|null):Route{
  if(result?.no_route)return {country,ok:false,sku_id:skuId,ship_from:origin,reason:String(result.no_route.reason??`nie wysyła do ${country}`)};
  const options=(Array.isArray(result?.data)?result.data:[]).filter((o:any)=>num(o?.freightAmount)!=null&&(o?.errorCode==null||String(o.errorCode)==='0'));
  if(!options.length)return {country,ok:false,sku_id:skuId,ship_from:origin,reason:error?`nie potwierdzono dostawy: ${error.slice(0,160)}`:'brak opcji dostawy'};
  const cheapest=[...options].sort((a:any,b:any)=>Number(a.freightAmount)-Number(b.freightAmount))[0];
  return {country,ok:true,sku_id:skuId,ship_from:origin,service:cheapest.serviceName??null,time:cheapest.estimatedDeliveryTime??null,cost:num(cheapest.freightAmount),currency:cheapest.freightCurrency??null};
}

/** SKU tej samej rzeczy, pogrupowane po magazynie: nasz wariant z towarem najpierw, potem ten sam model w innym wzorze. */
function candidatesByOrigin(variants:ListingVariant[],match:ListingMatch,searchShipFrom?:string|null){
  const sellable=(v:ListingVariant)=>v.saleable!==false&&num(v.stock)!==0;
  const ours=match.exact_sku_ids.map(id=>variants.find(v=>String(v.skuId)===id)).filter((v):v is ListingVariant=>!!v&&sellable(v));
  const model=match.same_model_sku_ids.map(id=>variants.find(v=>String(v.skuId)===id)).filter((v):v is ListingVariant=>!!v&&sellable(v));
  const list=ours.length?ours:model;
  const byOrigin=new Map<string,ListingVariant>();
  for(const v of [...list].sort((a,b)=>(num(b.stock)??0)-(num(a.stock)??0))){const o=shipFromOf(v,searchShipFrom);if(!byOrigin.has(o))byOrigin.set(o,v);}
  return {ours:ours.length>0,byOrigin};
}

/**
 * Zwiad: wyszukiwanie obrazem na zdjęciach naszego produktu, porównanie całych aukcji, dostawa do krajów produktu.
 * Błąd pojedynczego kroku nie zatrzymuje reszty — trafia do errors, agent szuka dalej sam.
 */
export async function runScout(session:any,call:ScoutCall,opts:{countries:{main:string;all:string[]};references?:string[];listings?:number;more?:number}):Promise<ScoutSummary>{
  const references=opts.references??await supplierReferenceIds(session);
  const countries=opts.countries;
  const errors:string[]=[];const searches:any[]=[];const listings:ScoutListing[]=[];let compared=0;
  const search=async(args:any,label:string)=>{try{const r=await call('aliexpress_image_search',{...args,count:20});searches.push(r);return r;}catch(e){errors.push(`wyszukiwanie obrazem ${label}: ${msg(e)}`);return null;}};
  /** Jedna aukcja: porównanie całej aukcji, a dla tej samej rzeczy świeże warianty, opinie i dostawa do każdego kraju. */
  const visit=async(hit:any):Promise<ListingMatch|null>=>{
    const id=String(hit.productId);
    let match:ListingMatch|null=null;let variants:ListingVariant[]=[];
    try{const r=await call('compare_listing',{product_id:id,reference_asset_ids:references});match=r?.match??null;variants=r?.variants??[];compared++;}
    catch(e){errors.push(`porównanie aukcji ${id}: ${msg(e)}`);return null;}
    const base:ScoutListing={product_id:id,url:canonical(id),title:String(hit.title??'').slice(0,160)||null,similarity:num(hit.similarity),orders:num(hit.orders),
      same_product:!!match?.same_product,our_variant:false,sku_id:null,variant:null,stock:null,price:null,currency:null,note:String(match?.note??''),routes:[],gone:!variants.length};
    if(!match?.same_product||!variants.length){listings.push(base);return match;}
    // Świeży odczyt wariantów i opinii tej aukcji jako zwykłe narzędzia sesji — kontrola wyniku liczy stan, cenę i zamówienia z nich.
    for(const tool of ['aliexpress_variants','aliexpress_product_details']){try{await call(tool,{product_id:id});}catch(e){errors.push(`${tool} ${id}: ${msg(e)}`);}}
    const {ours,byOrigin}=candidatesByOrigin(variants,match,hit.shipFrom);
    base.our_variant=ours;
    const routes:Route[]=[];
    for(const country of countries.all){
      // Najpierw magazyn w tym kraju, potem Chiny, potem pozostałe magazyny tej aukcji.
      const origins=[...byOrigin.keys()].sort((a,b)=>Number(b===country)-Number(a===country)||Number(b==='CN')-Number(a==='CN')).slice(0,ORIGINS_PER_COUNTRY);
      let found:Route|null=null;const misses:Route[]=[];
      for(const origin of origins){
        const v=byOrigin.get(origin)!;let result:any=null;let error:string|null=null;
        try{result=await call('aliexpress_shipping',{product_id:id,sku_id:String(v.skuId),ship_from_country:origin,country});}catch(e){error=msg(e);}
        const route=routeOf(country,String(v.skuId),origin,result,error);
        if(route.ok){found=route;break;}misses.push(route);
      }
      routes.push(found??misses[0]??{country,ok:false,sku_id:'',ship_from:'?',reason:'brak wariantu z towarem'});
    }
    const mainRoute=routes.find(r=>r.country===countries.main&&r.ok)??routes.find(r=>r.ok)??routes[0];
    const chosen=variants.find(v=>String(v.skuId)===mainRoute?.sku_id)??byOrigin.values().next().value;
    Object.assign(base,{routes,sku_id:chosen?String(chosen.skuId):null,variant:chosen?.label??null,stock:num(chosen?.stock),price:num(chosen?.offerSalePrice),currency:chosen?.currency??null});
    listings.push(base);
    return match;
  };
  for(const asset_id of references)await search({asset_id},asset_id);
  const seen=new Set<string>();const confirmed:{hit:any;match:ListingMatch}[]=[];
  const first=mergeSearchHits(searches);
  for(const hit of first.slice(0,opts.listings??SCOUT_LISTINGS)){
    seen.add(String(hit.productId));const match=await visit(hit);
    if(match?.same_product)confirmed.push({hit,match});
  }
  // Druga runda: wyszukiwanie po samym zdjęciu operatorki nie zwróciło aukcji z Chin z 999 szt. i dostawą
  // 9–16 dni, a znalazło ją zdjęcie planszy wzorów z galerii innej aukcji tego produktu. Zdjęcia potwierdzonych aukcji —
  // główne zdjęcie galerii i zdjęcie naszego wariantu — szukają kolejnych sprzedawców tej samej rzeczy.
  const seeds:string[]=[];
  for(const {match} of confirmed.slice(0,2)){
    const gallery=match.images.find(i=>i.gallery)?.url;
    const ours=match.images.find(i=>i.sku_ids.some(s=>match.exact_sku_ids.includes(s)))?.url;
    for(const url of [gallery,ours])if(url&&!seeds.includes(url))seeds.push(url);
  }
  const before=searches.length;
  for(const url of seeds.slice(0,SCOUT_SEEDS))await search({image_url:url},url);
  // Kandydatki drugiej rundy: nowe aukcje z wyszukiwań po zdjęciach potwierdzonych aukcji (najpierw te, które zwraca kilka zdjęć,
  // potem podobieństwo) i dalsze wyniki pierwszego wyszukiwania. Sito miniatur wybiera te z tym samym modelem; pełne porównanie
  // tylko dla nich (właściwa aukcja bywa daleko na liście nowych, a sito i tak ją wyłapuje).
  const pool=[...rankRepeated(searches.slice(before)),...first.slice(opts.listings??SCOUT_LISTINGS)]
    .filter((h,i,all)=>!seen.has(String(h.productId))&&all.findIndex(x=>String(x.productId)===String(h.productId))===i&&/^https:\/\//.test(String(h.imageUrl??'')))
    .slice(0,TRIAGE_MAX);
  let keep:string[]=[];
  if(pool.length){
    try{keep=(await call('triage_listings',{reference_asset_ids:references.slice(0,2),items:pool.map(h=>({product_id:String(h.productId),image_url:String(h.imageUrl)}))}))?.keep??[];}
    catch(e){errors.push(`sito aukcji: ${msg(e)}`);keep=pool.slice(0,Math.ceil((opts.more??SCOUT_MORE)/2)).map(h=>String(h.productId));}
  }
  for(const id of keep.slice(0,opts.more??SCOUT_MORE)){const hit=pool.find(h=>String(h.productId)===id);if(!hit||seen.has(id))continue;seen.add(id);await visit(hit);}
  return {version:SCOUT_VERSION,references,countries,searched:searches.length,compared,listings,errors};
}
const msg=(e:unknown)=>String(e instanceof Error?e.message:e).slice(0,240);

const routeText=(r:Route)=>r.ok?`${r.country}: dowozi z magazynu ${r.ship_from}${r.time?` (${String(r.time).replace(/day$/,' dni')})`:''}${r.cost!=null?`, wysyłka ${r.cost} ${r.currency??''}`.trimEnd():''}, SKU ${r.sku_id}`
  :`${r.country}: NIE wysyła (magazyn ${r.ship_from}${r.reason?` — ${r.reason}`:''})`;
/** Zwiad dla agenta: aukcje z tym samym produktem na początku, z wariantem i trasami do krajów produktu. */
export function scoutPrompt(s:ScoutSummary|null){
  if(!s)return '';
  const same=s.listings.filter(l=>l.same_product&&!l.gone);
  const other=s.listings.filter(l=>!l.same_product||l.gone);
  const line=(l:ScoutListing)=>`- ${l.url} — ${l.our_variant?'NASZ WARIANT':'ten sam model, inny wzór'}: SKU ${l.sku_id??'?'}${l.variant?` „${l.variant}”`:''}, ${l.stock??'?'} szt., ${l.price??'?'} ${l.currency??''}; ${l.routes.map(routeText).join('; ')}. ${l.note}`;
  return `ZWIAD APLIKACJI (zrobiony przed Tobą, zapisany w sesji — nie powtarzaj tych wywołań): wyszukiwanie obrazem na ${s.references.length} zdjęciach naszego produktu (asset ${s.references.join(', ')}), porównanie ${s.compared} całych aukcji (compare_listing: wszystkie zdjęcia wariantów i galerii obok naszego produktu) i dostawa do krajów produktu (${s.countries.all.join(', ')}; główny ${s.countries.main}).\n`
    +(same.length?`TEN SAM PRODUKT (aplikacja potwierdziła na zdjęciach; SKU to wariant z naszym wzorem i towarem):\n${same.map(line).join('\n')}\n`
      +`Wybierz spośród nich: najpierw aukcja z NASZYM WARIANTEM, która dowozi do ${s.countries.main} (i najlepiej do wszystkich krajów produktu), z towarem; potem zamówienia, ocena, łączny koszt. Aukcja, która NIE wysyła do ${s.countries.main}, odpada dla tego kraju — to nie jest chwilowy błąd. Zwróć je w suppliers z exact_match=true i tym SKU; zarchiwizuj wybraną przez archive_aliexpress_product.\n`
      :`Zwiad nie znalazł aukcji z tym samym produktem${s.errors.length?` (błędy: ${s.errors.slice(0,3).join('; ')})`:''}. Szukaj dalej: aliexpress_text_search z 2–3 krótkimi angielskimi frazami i aliexpress_image_search na innych zdjęciach; każdą obiecującą aukcję sprawdź przez compare_listing.\n`)
    +(other.length?`Inne aukcje z wyszukiwania (nie ten sam produkt albo usunięte): ${other.map(l=>`${l.product_id}${l.gone?' (usunięta)':''}`).join(', ')}.\n`:'');
}

/** Ostatnie porównania całych aukcji (compare_listing) z odczytów etapu — do kontroli wyniku i propozycji. */
export function listingMatches(toolCalls:any[]):Map<string,ListingMatch>{
  const out=new Map<string,ListingMatch>();
  for(const c of [...toolCalls].sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime()))
    if(c.tool==='compare_listing'&&c.result?.match?.product_id)out.set(String(c.result.match.product_id),c.result.match);
  return out;
}
