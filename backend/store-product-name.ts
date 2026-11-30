// Nazwa produktu dla klienta w kasie Stripe i w mailach zamówień (bez tego kasa i mail pokazują roboczą nazwę z panelu, której agent
// nie może zmienić, także w wersji językowej).
// Nazwa pochodzi ze sklepu tego rynku: commerce.product_name w store-bundle.json, a bez niej tytuł strony (og:title, potem
// <title>) bez marki. Robocza nazwa produktu z panelu zostaje wyłącznie w sklepie PL, gdy strona nie daje żadnej innej.
import type {MarketSnapshot} from '../shared/markets';
import {isPolishStore} from './store-market';
import {bezDlugichMyslnikowWSklepie} from './store-dashes';

export const PRODUCT_NAME_MIN=3,PRODUCT_NAME_MAX=120;
export type ProductNameSource='bundle'|'page'|'panel';
export type ProductNameChoice={name:string;source:ProductNameSource};
/** Zapis wybranej nazwy przy ofercie budowy (store_build_runs.offer.product_name): dla której wersji sklepu i skąd. */
export type ProductNameRecord=ProductNameChoice&{hash:string;at:string};

const POLISH_LETTERS=[...'ąćęłńóśźż'];
const ENTITIES:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',middot:'·',bull:'•',laquo:'«',raquo:'»',bdquo:'„',ldquo:'“',rdquo:'”',lsquo:'‘',rsquo:'’'};
const codePoint=(code:number,fallback:string)=>Number.isInteger(code)&&code>0&&code<=0x10ffff?String.fromCodePoint(code):fallback;
const decode=(s:string)=>s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,(m,e:string)=>{
 const l=e.toLowerCase();
 return l.startsWith('#x')?codePoint(parseInt(l.slice(2),16),m):l.startsWith('#')?codePoint(Number(l.slice(1)),m):ENTITIES[l]??m;
});
// Bez długich myślników: nazwa idzie do kasy Stripe i maili.
const clean=(s:string)=>bezDlugichMyslnikowWSklepie(decode(s)).replace(/\s+/g,' ').trim();
const fold=(s:string)=>s.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,' ').trim();
// Separatory tytułu „marka — nazwa”, „marka – nazwa”, „marka | nazwa”, „nazwa · marka”.
const SEPARATOR=/\s+[—–|·•-]\s+|\s*\|\s*/;

/** Nazwa bez marki: pierwszy segment tytułu, który nie jest samą marką; marka na początku segmentu (z dwukropkiem) odpada. */
export function withoutBrand(text:string,brand?:string|null){
 const b=brand?fold(brand):'';
 for(let part of clean(text).split(SEPARATOR).map(p=>p.trim()).filter(Boolean)){
  if(b&&fold(part)===b)continue;
  const lead=brand?.trim()??'';
  if(b&&fold(part.slice(0,lead.length))===b&&/^[\s:,]/.test(part.slice(lead.length)))part=part.slice(lead.length).replace(/^[\s:,]+/,'');
  if(part)return part;
 }
 return null;
}
/** Nazwa podana wprost (commerce.product_name): całość bez dzielenia, tylko marka na początku („marka — nazwa”) odpada. */
function stripLeadingBrand(text:string,brand?:string|null){
 const name=clean(text),lead=brand?.trim()??'';
 if(!lead)return name||null;
 if(fold(name)===fold(lead))return null;
 const rest=name.slice(lead.length);
 if(fold(name.slice(0,lead.length))===fold(lead)&&/^(\s+[—–|·•-]\s+|\s*\|\s*|[\s:,]+)/.test(rest))return rest.replace(/^(\s+[—–|·•-]\s+|\s*\|\s*|[\s:,]+)/,'').trim()||null;
 return name||null;
}
const firstSentence=(s:string)=>(s.split(/(?<=[.!?])\s/)[0]??'').replace(/[\s.!?:;,]+$/,'').trim();
const capitalize=(s:string,language:string)=>{const [first='',...rest]=[...s];try{return first.toLocaleUpperCase(language)+rest.join('');}catch{return first.toUpperCase()+rest.join('');}};

/** Nazwa produktu z jego strony: og:title, potem <title>, bez marki i dopisków po pierwszym zdaniu, wielką literą. */
export function pageProductName(html:string,brand?:string|null,language='pl'){
 const head=html.slice(0,300_000);
 const og=/<meta\b[^>]*\bproperty\s*=\s*["']og:title["'][^>]*>/i.exec(head)?.[0];
 const content=og?/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(og):null;
 const title=/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
 for(const raw of [content?(content[1]??content[2]):null,title??null]){
  if(!raw)continue;
  const name=firstSentence(withoutBrand(raw,brand)??'');
  if(name.length>=PRODUCT_NAME_MIN)return capitalize(name,language);
 }
 return null;
}

/** Litery spoza alfabetu rynku, które są polskie (ą, ć, ę, ł, ń, ó, ś, ź, ż poza literami języka rynku — np. czeskie ó, litewskie ą/ę). */
export function polishLetters(name:string,market:Pick<MarketSnapshot,'pl'>){
 const own=new Set(String(market.pl?.znaki??'').split(/[\s,()„”—]+/).filter(t=>[...t].length===1).map(t=>t.toLocaleLowerCase()));
 return [...new Set([...name.toLocaleLowerCase()].filter(ch=>POLISH_LETTERS.includes(ch)&&!own.has(ch)))];
}
/** Problem nazwy produktu dla klienta albo null: długość, znaczniki i adresy, a w sklepie innego rynku polskie litery i robocza nazwa z panelu. */
export function productNameProblem(name:string,market:MarketSnapshot,working?:string|null){
 if(name.length<PRODUCT_NAME_MIN||name.length>PRODUCT_NAME_MAX)return `ma ${name.length} znaków (dozwolone ${PRODUCT_NAME_MIN}–${PRODUCT_NAME_MAX})`;
 if(/[<>{}\\\u0000-\u001f\u007f]|https?:\/\/|www\./i.test(name))return 'zawiera znaczniki, znaki sterujące albo adres';
 if(!/\p{L}{2}/u.test(name))return 'nie zawiera nazwy';
 if(!isPolishStore(market)){
  const letters=polishLetters(name,market);
  if(letters.length)return `zawiera polskie litery (${letters.join(', ')}), a sklep jest na rynek ${market.pl.kraj} (${market.content_locale})`;
  if(working&&fold(name)===fold(working))return `jest roboczą nazwą produktu z panelu, a nie nazwą w języku rynku ${market.content_locale}`;
 }
 return null;
}

/**
 * Nazwa produktu dla kasy i maili tej wersji sklepu: commerce.product_name z paczki, potem tytuł strony, a w sklepie PL na końcu
 * robocza nazwa z panelu. Sklep innego rynku bez poprawnej nazwy w swoim języku dostaje konkretną uwagę dla budującego (poprawka
 * przed odbiorem) — tę nazwę agent zmienia sam w paczce, więc odbiór nie stoi na czymś, czego nie da się poprawić.
 */
export function chooseProductName(o:{given:unknown;html:string|null;brand?:string|null;market:MarketSnapshot;working?:string|null}):ProductNameChoice|{problem:string}{
 const notes:string[]=[];
 if(o.given!==undefined&&o.given!==null&&o.given!==''){
  const name=typeof o.given==='string'?stripLeadingBrand(o.given,o.brand):null;
  const problem=name?productNameProblem(name,o.market,o.working):'nie zawiera nazwy produktu';
  if(!problem)return {name:name!,source:'bundle'};
  notes.push(`commerce.product_name „${String(o.given).slice(0,PRODUCT_NAME_MAX)}” ${problem}`);
 }
 const page=o.html?pageProductName(o.html,o.brand,o.market.language):null;
 if(page){
  const problem=productNameProblem(page,o.market,o.working);
  if(!problem)return {name:page,source:'page'};
  notes.push(`tytuł strony (og:title, <title>) daje „${page}”, która ${problem}`);
 }else notes.push('strona nie ma w og:title ani <title> nazwy produktu poza marką');
 const working=o.working?clean(o.working):'';
 // Sklep PL bez nazwy na stronie: jak dotąd nazwa produktu z panelu (bez nowej blokady dla sklepów, które dziś przechodzą odbiór).
 if(isPolishStore(o.market)&&working)return {name:working.slice(0,200),source:'panel'};
 return {problem:`Nazwa produktu dla kasy Stripe i maili zamówień: ${notes.join('; ')}. Zapisz w store-bundle.json commerce.product_name — nazwę produktu z tej strony w języku rynku (${o.market.content_locale}), bez marki; serwer ustawia ją przed odbiorem w kasie („marka — nazwa — kolor”) i w mailach.`};
}
/** Linia kasy „marka - nazwa” (kolor dokłada checkout); zwykły „-”, nie długi myślnik. */
export const offerLineName=(brand:string|null|undefined,name:string|null|undefined)=>bezDlugichMyslnikowWSklepie(String([brand?.trim(),name?.trim()].filter(Boolean).join(' - ')||'Produkt')).slice(0,200);
/** Nazwa produktu bez marki z oferty sklepu (maile: „nazwa — kolor”): zapisana product_name, a w ofercie sprzed niej linia kasy bez marki. */
export function offerProductName(offer:{name?:unknown;product_name?:unknown}|null|undefined,brand?:string|null){
 const own=typeof offer?.product_name==='string'?offer.product_name.trim():'';
 if(own)return own;
 const line=typeof offer?.name==='string'?offer.name.trim():'';
 const b=brand?.trim();
 // Linia „marka - nazwa”, a w starszych ofertach „marka — nazwa”.
 if(line&&b&&(line.startsWith(b+' - ')||line.startsWith(b+' — ')))return line.slice(b.length+3).trim()||null;
 return line||null;
}
/** Sprawdzenie nazwy dla kasy i maili w opisie narzędzi agenta (configure_offer, get_context.offer). */
export const PRODUCT_NAME_NOTE='Nazwa produktu w kasie Stripe (linia „marka — nazwa — kolor”) i w mailach zamówień pochodzi ze sklepu: commerce.product_name w store-bundle.json — nazwa produktu z tej strony w języku rynku, bez marki, 3–120 znaków — a bez niej tytuł strony (og:title, potem <title>) bez marki. Serwer ustawia ją w ofercie, produkcie Stripe i mailach przy przyjęciu paczki, przed odbiorem; checkout_line to linia kasy po ostatniej przyjętej paczce. Robocza nazwa z panelu zostaje tylko w sklepie PL bez żadnej innej.';
