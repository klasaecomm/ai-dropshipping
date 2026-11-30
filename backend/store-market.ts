// Rynek sklepu: budowa zapisuje profil rynku w spec przy wyborze szablonu, a kreator, odbiór, oferta,
// checkout i maile czytają ten zapis — nie bieżący default panelu. Jedna domena może obsłużyć wiele wersji językowych:
// budowa innego rynku tego samego produktu dołącza do kupionej domeny pod własną ścieżką (/de-de/), bez osobnego zakupu,
// wdrożenia ani kopii aplikacji. Sklepy sprzed rynków (spec bez market) są polskie i działają bez zmian.
import {baza} from './db';
import {jezyk,localizePrompt} from './market-language';
import {deliveryPromiseFor,emailStrings} from './commerce-email-i18n';
import {CURRENCY_RULES,LEGACY_MARKET_ID,marketProfile,snapshotMarket,storeLabels,type MarketSnapshot} from '../shared/markets';
import {validSnapshot} from './markets';
import {DELIVERY_RULE,acceptsDeliveryTerm,meetsDeliveryRule,type DeliveryPromise} from './delivery-rule';

/** Rynek budowy z jej spec (snapshot przy wyborze szablonu). Brak zapisu = sklep sprzed rynków (PL); uszkodzony zapis = jawny błąd. */
export const storeMarket=(spec:any):MarketSnapshot=>{
  if(spec?.market==null)return snapshotMarket(LEGACY_MARKET_ID,'legacy');
  if(validSnapshot(spec.market))return spec.market;
  throw new Error(`Zapisany rynek sklepu (${spec.market?.id??'brak id'}) jest uszkodzony — budowa nie zgaduje rynku i nie wraca po cichu do polskiego. Zapisz szablon ponownie.`);
};
export const isPolishStore=(m:{id:string})=>m.id===LEGACY_MARKET_ID;
/** Stała zasada dostawy (delivery-rule.ts) w języku rynku — ten sam zapis, który idzie w mailu potwierdzenia. */
export const deliveryRuleText=(m:MarketSnapshot)=>isPolishStore(m)?DELIVERY_RULE.text:emailStrings(m.language)?.promise??DELIVERY_RULE.text;
/** Termin dla klientów sklepu kraju (dostawa do kraju ponad 14 dni nie blokuje sprzedaży do 90 dni): w 14 dniach —
 *  stała zasada w języku rynku, dłuższy znany termin wyceny kraju (market-quote) — ten termin w języku rynku (basis 'selected_offer',
 *  jak w PL), np. „Odeslání do 1 pracovního dne, doručení do 20 dnů”. Bez terminu do 90 dni sprzedaż do kraju i tak stoi
 *  (deliveryRuleProblem), więc zostaje zasada. */
export function marketDeliveryPromise(m:{language:string},delivery:{max_days:number|null}|null|undefined):DeliveryPromise{
  const rule={max_days:DELIVERY_RULE.max_days,text:emailStrings(m.language)?.promise??DELIVERY_RULE.text,basis:'rule' as const};
  if(meetsDeliveryRule(delivery)||!acceptsDeliveryTerm(delivery))return rule;
  const days=delivery!.max_days!,text=deliveryPromiseFor(m.language,days);
  return text?{max_days:days,text,basis:'selected_offer'}:rule;
}
/** Dawna obietnica „dostawa do 14 dni” w języku rynku (część zasady po przecinku, np. „doručení do 14 dnů”) — sprawdzenie paczki
 *  z dłuższym terminem kraju (store-checks.ts deliveryPromiseProblems). */
export const ruleDeliveryPhrase=(m:MarketSnapshot)=>isPolishStore(m)?null:String(emailStrings(m.language)?.promise??'').split(/,\s*/).pop()||null;
/** Sprzedaż na rynek zagraniczny wymaga maili zamówień w języku klienta; bez szablonu tylko podgląd wyglądu (jawny powód).
 *  Każdy profil z shared/markets.ts ma szablon (test katalogu) — ten powód dotyczy wyłącznie nieznanego języka. */
export function saleMailProblem(m:MarketSnapshot){
  if(isPolishStore(m)||emailStrings(m.language))return null;
  return `Sklep do sprzedaży na rynek ${m.pl.kraj} (${m.content_locale}) wymaga szablonów maili zamówień w tym języku — jeszcze ich nie ma. Zbuduj podgląd wyglądu albo wybierz rynek z gotowymi mailami.`;
}

/** Stałe polecenia kreatora/odbioru dla rynku zagranicznego: język klienta, waluta i napisy bloku ceny. PL bez zmian. */
export function localizeStoreInstruction(text:string,m:MarketSnapshot){
  if(isPolishStore(m)||!text)return text;
  const j=jezyk(m),labels=storeLabels(m.language),rule=CURRENCY_RULES[m.currency];
  const pairs:[string|RegExp,string][]=[
    ['cena AliExpress × 3 + dostawa AliExpress, w PLN, w górę do x,99 zł',`cena SKU AliExpress dla rynku ${m.pl.kraj} × 3 + dostawa AliExpress do kraju klienta, w ${m.currency}, w górę do końcówki ${rule?.label??m.currency}`],
    ['kwoty w groszach',`kwoty w jednostkach drobnych ${m.currency}`],
    ['„Darmowa dostawa” (0 zł — koszt przesyłki jest w cenie)',`text.shipping („${labels.shipping}” — koszt przesyłki jest w cenie)`],
    ['„Najniższa cena z 30 dni przed obniżką: {text.lowest_30d}”',`„{text.lowest_30d_label}: {text.lowest_30d}” (np. „${labels.lowest_30d}: …”)`],
    ['„Cena w przygotowaniu” (text.placeholder)',`text.placeholder („${labels.placeholder}”)`],
    [/„Darmowa dostawa”/g,`„${labels.shipping}”`],[/Darmowa dostawa/g,labels.shipping],
    [/„Cena w przygotowaniu”/g,`„${labels.placeholder}”`],
    [/„Najniższa cena z 30 dni przed obniżką”/g,`„${labels.lowest_30d}”`],
    [/darmową dostawę \(0 zł; koszt przesyłki jest w cenie\)/g,'darmową dostawę (0; koszt przesyłki jest w cenie)'],
    [/\(0 zł\)/g,'(0)'],[/0 zł/g,'0'],
    [`„${DELIVERY_RULE.text}”`,`„${deliveryRuleText(m)}”`],
  ];
  let out=text;
  for(const [from,to] of pairs)out=typeof from==='string'?out.split(from).join(to):out.replace(from,to);
  return localizePrompt(out,j);
}
/** Nadrzędna zasada rynku dla kreatora i odbioru (doklejana do poleceń budowy zagranicznej). */
export function storeMarketRule(m:MarketSnapshot,o:{route?:{domain:string;path:string}|null;promise?:{text:string;basis:string}|null}={}){
  if(isPolishStore(m))return '';
  const j=jezyk(m),labels=storeLabels(m.language);
  // Dłuższy termin dostawy do kraju zastępuje stałą zasadę — także w wersji tłumaczonej ze sklepu „do 14 dni”.
  const delivery=o.promise?.basis==='selected_offer'&&o.promise.text
   ?`Termin dostawy tego sklepu: dostawa do kraju ${m.country} trwa dłużej niż stała zasada sklepu, więc klient dostaje prawdziwy termin — dokładnie „${o.promise.text}” (context.offer.delivery_promise.text) przy bloku ceny, w FAQ, regulaminie i stronie zwrotów (ten sam zapis serwer podaje w mailu potwierdzenia). Zasady „${deliveryRuleText(m)}” ani żadnego „14 dni” dostawy nie podawaj (także gdy sklep źródłowy ją podaje — zamień ją na ten zapis); szacunku AliExpress z context.market.delivery ani innego terminu też nie.`
   :`Termin dostawy to stała zasada sklepu: „${deliveryRuleText(m)}” — dokładnie ten zapis przy bloku ceny, w FAQ, regulaminie i stronie zwrotów (ten sam serwer podaje w mailu potwierdzenia); szacunku AliExpress z context.market.delivery ani innego terminu nie podawaj.`;
  return `RYNEK SKLEPU: klient ${j.w_kraju} (${m.content_locale}), waluta ${m.currency}, dostawa wyłącznie do kraju ${m.country}. Wszystkie teksty widoczne dla klienta — sekcje, nagłówki, FAQ, przyciski (np. odpowiednik „Kup teraz”), koszyk, formularze, komunikaty błędów, stany powrotu z kasy (?checkout=success/cancelled), stopka, strony prawne (regulamin, prywatność, zwroty, kontakt — nazwy plików bez zmian), alt obrazów, <title> i meta description — piszesz ${j.po} (${m.content_locale}), jak rodzimy copywriter dla tego rynku, bez resztek tekstów w innym języku. <html lang="${m.language}" dir="ltr">. Kwoty i walutę pokazuje wyłącznie ./offer (gotowe napisy w text.* w formacie ${m.content_locale}: text.shipping „${labels.shipping}”, text.placeholder „${labels.placeholder}”, text.lowest_30d_label „${labels.lowest_30d}”); nie wpisuj kwot, symbolu waluty ani „zł”. Daty i liczby w formacie ${m.content_locale}. ${delivery} Dane sprzedawcy z context.launch.merchant podawaj dokładnie (nazwa firmy, adres, numery rejestrowe bez tłumaczenia); sprzedawca pozostaje tym samym podmiotem, nie wymyślaj lokalnej rejestracji, przedstawiciela ani adresu zwrotów w kraju klienta. Prawa konsumenta opisz dla klienta ${j.w_kraju} na podstawie faktycznego procesu (odstąpienie 14 dni, reklamacje), bez deklarowania zgodności, której nie potwierdzono. ${o.route?`Ta wersja językowa działa na wspólnej domenie ${o.route.domain} pod ścieżką /${o.route.path}/ — wyłącznie ścieżki względne (./offer, ./checkout, ./privacy.html), nigdy linki od „/”.`:'Strona może działać pod prefiksem ścieżki wspólnej domeny — wyłącznie ścieżki względne (./offer, ./checkout, ./privacy.html), nigdy linki od „/”.'}`;
}
/** Twarde polskie napisy interfejsu w paczce sklepu innego rynku = resztki szablonu PL (serwer odsyła do poprawki przed odbiorem). */
const POLISH_UI=/Darmowa dostawa|Wysyłka w 1 dzień roboczy|Cena w przygotowaniu|Najniższa cena z 30 dni|Kup teraz|Dodaj do koszyka|Polityka prywatności|Regulamin sklepu|\d\s?zł\b/;
export function polishUiProblems(files:{path:string;bytes:Buffer}[],m:MarketSnapshot){
  if(isPolishStore(m))return [];
  const out:string[]=[];
  for(const f of files){
    if(!/\.(html?|js|mjs)$/i.test(f.path))continue;const text=f.bytes.toString('utf8');
    const hit=POLISH_UI.exec(text);if(hit)out.push(`${f.path}: „${hit[0]}”`);
    if(/\.html?$/i.test(f.path)){const lang=/<html[^>]*\blang\s*=\s*["']?([a-zA-Z-]+)/i.exec(text)?.[1]?.toLowerCase();if(lang&&!lang.startsWith(m.language))out.push(`${f.path}: <html lang="${lang}"> zamiast „${m.language}”`);}
  }
  return out;
}

export type StoreRoute={domain:string;path:string;owner_build_id:string};
export async function routeForBuild(buildId:string,db:{query:(sql:string,args?:any[])=>Promise<any>}=baza()):Promise<StoreRoute|null>{
  return (await db.query('SELECT domain,path,owner_build_id FROM store_market_routes WHERE build_id=$1',[buildId])).rows[0]??null;
}
/**
 * Po odebranym wyglądzie pełna budowa innego rynku tego samego produktu dołącza do już kupionej domeny pod ścieżką rynku
 * (zamiast proponować zakup nowej). Zwraca trasę albo null (wtedy dotychczasowy zakup domeny). Korzeń domeny zostaje przy
 * budowie, która ją kupiła.
 */
export async function attachSharedDomain(db:{query:(sql:string,args?:any[])=>Promise<any>},buildId:string){
  const row=(await db.query(`SELECT r.id,d.product_id,COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id,d.spec->'market'->>'path' AS path FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1`,[buildId])).rows[0];
  if(!row)return null;
  const existing=await routeForBuild(buildId,db);if(existing)return existing;
  const owner=(await db.query(`SELECT l.build_id,l.domain FROM store_launches l JOIN store_build_runs r ON r.id=l.build_id JOIN store_build_drafts d ON d.id=r.draft_id
    WHERE d.product_id=$1 AND l.purchased_at IS NOT NULL AND l.domain IS NOT NULL AND l.build_id<>$2 AND COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}')<>$3
    ORDER BY l.purchased_at LIMIT 1`,[row.product_id,buildId,row.market_id])).rows[0];
  if(!owner)return null;
  const path=row.path||String(row.market_id).toLowerCase();
  await db.query('INSERT INTO store_market_routes(domain,path,build_id,owner_build_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[owner.domain,path,buildId,owner.build_id]);
  return routeForBuild(buildId,db);
}
/** Wersja dla odwiedzającego korzeń domeny: wersje kraju odwiedzającego, a z kilku (Belgia, Szwajcaria) ta w pierwszym pasującym języku przeglądarki; bez
 *  wersji kraju (albo bez kraju) — pierwsza wersja w języku przeglądarki (Austriak z niemieckim dostaje wersję niemiecką). Brak
 *  pasującej wersji = null (zostaje korzeń). */
export function pickVersion(alternates:{hreflang:string;href:string}[],country:string|null,languages:string[]){
  const versions=alternates.map(a=>({...a,profile:marketProfile(a.hreflang)})).filter(a=>a.profile);
  const byLanguage=(list:typeof versions)=>languages.map(l=>list.find(v=>v.profile!.language===l)).find(Boolean);
  const local=country?versions.filter(v=>v.profile!.country===country):[];
  const chosen=local.length?(local.length>1?byLanguage(local)??local[0]:local[0]):byLanguage(versions);
  return chosen?chosen.href:null;
}
const BOT=/bot|crawl|spider|slurp|facebookexternalhit|meta-externalagent|preview/i;
/** Przekierowanie wejścia na korzeń domeny do wersji kraju odwiedzającego. Tylko wejście z zewnątrz (Referer spoza domeny), żeby
 *  przełącznik języka na stronie prowadził do korzenia; roboty zostają przy korzeniu. Kraj: x-visitor-country z workera domeny
 *  (store-launch.ts edgeWorker), w zapasie cf-ipcountry; adres zachowuje parametry (UTM). */
export async function visitorRedirect(domain:string,req:Request,search:string){
  const ref=req.headers.get('referer');
  try{if(ref&&new URL(ref).hostname===domain)return null;}catch{/* zły Referer = wejście z zewnątrz */}
  if(BOT.test(req.headers.get('user-agent')??''))return null;
  const alt=await domainAlternates(domain);if(!alt)return null;
  const raw=(req.headers.get('x-visitor-country')||req.headers.get('cf-ipcountry')||'').toUpperCase(),country=/^[A-Z]{2}$/.test(raw)&&raw!=='XX'&&raw!=='T1'?raw:null;
  const languages=(req.headers.get('accept-language')??'').split(',').map(x=>x.split(';')[0].trim().toLowerCase().split('-')[0]).filter(l=>/^[a-z]{2}$/.test(l));
  const href=pickVersion(alt.alternates,country,languages);
  return href&&href!==`https://${domain}/`?href+search:null;
}
/** Wersje językowe domeny do powiązań hreflang: korzeń (budowa właściciela) i ścieżki rynków z opublikowaną wersją. */
export async function domainAlternates(domain:string){
  const owner=(await baza().query(`SELECT l.build_id,COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id FROM store_launches l JOIN store_build_runs r ON r.id=l.build_id JOIN store_build_drafts d ON d.id=r.draft_id WHERE l.domain=$1 AND (r.status='ready' OR r.published_hash IS NOT NULL)`,[domain])).rows[0];
  const routes=(await baza().query(`SELECT DISTINCT ON(m.path) m.path,COALESCE(r.market_id,d.market_id,'${LEGACY_MARKET_ID}') AS market_id FROM store_market_routes m JOIN store_build_runs r ON r.id=m.build_id JOIN store_build_drafts d ON d.id=r.draft_id WHERE m.domain=$1 AND (r.status='ready' OR r.published_hash IS NOT NULL) ORDER BY m.path,r.updated_at DESC`,[domain])).rows;
  const out=[...(owner?[{hreflang:owner.market_id,href:`https://${domain}/`}]:[]),...routes.map((r:any)=>({hreflang:r.market_id,href:`https://${domain}/${r.path}/`}))];
  return out.length>1?{alternates:out,x_default:owner?`https://${domain}/`:out[0].href}:null;
}
