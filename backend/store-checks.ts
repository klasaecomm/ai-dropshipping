import {load} from 'cheerio';
// Sprawdzenia paczki pełnego sklepu po stronie serwera, zanim zapłacimy za odbiór Codexa.
// Sieć i cookies przed zgodą: sklep pełny serwujemy z CSP ograniczonym do własnego hosta (STORE_FULL_CSP), host sklepu
// nie ustawia cookies (Worker domeny dodatkowo usuwa Set-Cookie), więc przed zgodą jedyne możliwe żądania idą do sklepu.
// Statycznie wyłapujemy to, co i tak by się zepsuło pod tym CSP (zasoby z obcych hostów) albo jest niedozwolone (trackery).
const TRACKERS:[RegExp,string][]=[[/googletagmanager\.com|google-analytics\.com|\bgtag\s*\(|\bga\s*\(\s*['"]create/,'Google Analytics/Tag Manager'],[/connect\.facebook\.net|\bfbq\s*\(/,'Meta Pixel'],[/analytics\.tiktok\.com|\bttq\.(load|page)/,'TikTok Pixel'],[/static\.hotjar\.com|\bhj\s*\(\s*['"]/,'Hotjar'],[/clarity\.ms/,'Microsoft Clarity'],[/doubleclick\.net|googleadservices\.com/,'Google Ads'],[/cdn\.segment\.com|mixpanel\.com|plausible\.io|matomo|mc\.yandex\.ru|snap\.licdn\.com|static\.ads-twitter\.com|sc-static\.net/,'analityka zewnętrzna']];
const TEXT=/\.(html?|js|mjs|css|json|svg|txt)$/i;
const RESOURCE='script[src],link[href],img[src],img[srcset],source[src],source[srcset],video[src],video[poster],audio[src],track[src],iframe[src],embed[src],object[data],image[href],use[href]';
const hostOf=(value:string)=>{const m=/^\s*(?:https?:)?\/\/([^/?#\s'"]+)/i.exec(value);return m?m[1].toLowerCase():null;};
const cssHosts=(css:string)=>[...css.matchAll(/url\(\s*['"]?([^'")]+)|@import\s+(?:url\()?\s*['"]([^'"]+)/gi)].map(m=>hostOf(m[1]??m[2]??'')).filter((h):h is string=>!!h);
export type PrivacyCheck={passed:boolean;third_party:{file:string;host:string}[];trackers:{file:string;name:string}[];cookie_writers:string[];server_cookies:false;csp:string;note:string};
export function privacyCheck(files:{path:string;bytes:Buffer}[],csp:string):PrivacyCheck{
 const thirdParty:{file:string;host:string}[]=[],trackers:{file:string;name:string}[]=[],cookieWriters:string[]=[];
 for(const f of files){
  if(!TEXT.test(f.path))continue;const text=f.bytes.toString('utf8');
  for(const [re,name] of TRACKERS)if(re.test(text))trackers.push({file:f.path,name});
  // Zapis cookies w JS bywa wyłącznie zapamiętaniem wyboru zgody — to informacja dla odbioru, nie błąd.
  if(/document\.cookie\s*=/.test(text))cookieWriters.push(f.path);
  const hosts=new Set<string>();
  if(/\.html?$/i.test(f.path)){
   const $=load(text);
   $(RESOURCE).each((_,el)=>{const a=(el as any).attribs??{};
    // Linki <a>, kanoniczne i alternatywne nie wysyłają żądań; preconnect/dns-prefetch/preload/stylesheet/ikony — tak.
    if(el.tagName==='link'&&!/(stylesheet|preload|modulepreload|prefetch|preconnect|dns-prefetch|icon|manifest)/i.test(a.rel??''))return;
    for(const key of ['src','href','poster','data','xlink:href'])if(a[key]){const h=hostOf(a[key]);if(h)hosts.add(h);}
    for(const key of ['srcset'])if(a[key])for(const part of String(a[key]).split(',')){const h=hostOf(part.trim().split(/\s+/)[0]??'');if(h)hosts.add(h);}
   });
   $('style').each((_,el)=>{for(const h of cssHosts($(el).text()))hosts.add(h);});
   $('[style]').each((_,el)=>{for(const h of cssHosts(String((el as any).attribs.style)))hosts.add(h);});
  }else if(/\.css$/i.test(f.path))for(const h of cssHosts(text))hosts.add(h);
  for(const host of hosts)thirdParty.push({file:f.path,host});
 }
 return {passed:!thirdParty.length&&!trackers.length,third_party:thirdParty,trackers,cookie_writers:cookieWriters,server_cookies:false,csp,
  note:'Host sklepu nie ustawia cookies, a CSP pełnego sklepu dopuszcza żądania wyłącznie do własnego hosta (connect/img/font/media/script: self). Zasoby z obcych hostów i trackery są zabronione; zapis document.cookie sprawdza odbiór w UI (dopiero po zgodzie albo wyłącznie zapis wyboru zgody).'};
}
// Filmy kart w zwykłym <video>: kandydat rysował klatki filmów na OffscreenCanvas w workerze
// (VideoFrame) i chował <video> — w Safari canvas zostawał pusty, a klient widział puste karty. Sprawdzenie obu etapów.
export function mediaProblems(files:{path:string;bytes:Buffer}[]){
 const mirrored=files.filter(f=>/\.(html?|js|mjs)$/i.test(f.path)).filter(f=>{const t=f.bytes.toString('utf8');return /transferControlToOffscreen|new\s+VideoFrame\s*\(/.test(t);}).map(f=>f.path);
 return mirrored.length?[`Filmy rysowane na canvasie przez OffscreenCanvas/VideoFrame (${mirrored.join(', ')}): w Safari ten canvas zostaje pusty, a ukryty <video> nie gra, więc klient widzi puste karty. Odtwarzaj filmy zwykłym <video muted loop playsinline> z plakatem i bez ukrywania go; płynność karty osiągnij transformem i opacity, bez kopii filmu na canvasie.`]:[];
}
// Zdjęcie produktu dla kasy Stripe i podglądu linku: bez niego kasa jest bez zdjęcia, bo produkt Stripe
// powstaje z samą nazwą, a serwer nie znał zdjęcia ze sklepu. Strona wskazuje je w <meta property="og:image">; publikacja
// ustawia je produktowi Stripe. Adres bezwzględny sklepu albo ścieżka względna; wersja językowa może mieć prefiks rynku.
export function shareImageCandidates(html:string){
 const tag=[...html.matchAll(/<meta\b[^>]*>/gi)].map(m=>m[0]).find(t=>/\bproperty\s*=\s*["']og:image["']/i.test(t));
 const content=tag?/\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.trim():'';if(!content)return [];
 let p:string;try{p=decodeURIComponent(new URL(content,'https://sklep.invalid/').pathname).replace(/^\/+/,'');}catch{return [];}
 return [p,p.replace(/^[a-z]{2}-[a-z]{2}\//,'')].filter((x,i,a)=>x&&a.indexOf(x)===i);
}
export function shareImageProblems(files:{path:string;bytes:Buffer}[]){
 const found=shareImageCandidates(files.find(f=>f.path==='index.html')?.bytes.toString('utf8')??'').find(p=>files.some(f=>f.path===p));
 if(!found)return ['Brak zdjęcia produktu w <meta property="og:image"> strony głównej (index.html) albo wskazanego pliku nie ma w paczce. Wskaż zdjęcie produktu JPG lub PNG z paczki adresem https://<domena sklepu>/<ścieżka pliku>: serwer ustawia je jako zdjęcie produktu w kasie Stripe, a Facebook pokazuje je w podglądzie linku.'];
 return /\.(jpe?g|png)$/i.test(found)?[]:[`og:image (${found}) ma być plikiem JPG lub PNG (zdjęcie produktu w kasie Stripe i podgląd linku na Facebooku).`];
}
// Darmowa dostawa bez „koszt przesyłki jest w cenie”: „Darmowa dostawa · 0 zł” i obok „Koszt przesyłki jest w cenie”
// to sprzeczność; to samo dotyczy innych sformułowań, np. „cena … zawiera podatki i koszt dostawy”.
const SHIPPING_IN_PRICE=/(?:przesyłk|dostaw|wysyłk)[^.<>!?]{0,60}(?:wliczon|w cenie\b|w cenę\b)|(?:wliczon|w cenie\b|w cenę\b)[^.<>!?]{0,60}(?:przesyłk|dostaw|wysyłk)|(?:zawier|obejm|uwzględni)[^.<>!?]{0,40}(?:koszt|opłat)[a-ząćęłńóśźż]*\s+(?:za\s+)?(?:przesyłk|dostaw|wysyłk)/i;
export function shippingCopyProblems(files:{path:string;bytes:Buffer}[]){
 const hits=files.filter(f=>/\.(html?|js|mjs)$/i.test(f.path)).flatMap(f=>{const m=SHIPPING_IN_PRICE.exec(f.bytes.toString('utf8'));return m?[`${f.path}: „${m[0].trim()}”`]:[];});
 return hits.length?[`Zdanie, że koszt dostawy jest w cenie lub wliczony w cenę, przeczy darmowej dostawie (${hits.slice(0,10).join('; ')}). Pisz wyłącznie „Darmowa dostawa” (w regulaminie: dostawa jest bezpłatna, 0 zł), bez wyjaśniania, że koszt przesyłki jest w cenie.`]:[];
}
// Marka bez platformy dostawcy: „dostawca AliExpress” w regulaminie albo polityce podważa wiarygodność marki. RODO wymaga kategorii odbiorcy, nie nazwy platformy — „nasz dostawca”, „dostawca realizujący wysyłkę”.
const SUPPLIER_PLATFORM=/ali\s?express|alibaba|1688\.com/i;
export function supplierNameProblems(files:{path:string;bytes:Buffer}[]){
 const hits=files.filter(f=>/\.(html?|js|mjs)$/i.test(f.path)&&!/(^|\/)vendor\//.test(f.path)).flatMap(f=>{const m=SUPPLIER_PLATFORM.exec(f.bytes.toString('utf8'));return m?[`${f.path}: „${m[0]}”`]:[];});
 return hits.length?[`Strona klienta wymienia platformę dostawcy (${hits.slice(0,10).join('; ')}). Pisz „nasz dostawca” albo „dostawca realizujący wysyłkę” — bez nazwy AliExpress ani innej platformy.`]:[];
}
// Dłuższy przyjęty termin wybranej oferty (np. CAINIAO_STANDARD 8–17 dni): sklep podaje klientom ten termin,
// nie „dostawa do 14 dni”. Paczka z dawną obietnicą albo bez terminu sklepu przy cenie, w regulaminie i na stronie zwrotów wraca do
// poprawki przed płatnym odbiorem. Termin w stałej zasadzie (do 14 dni) sprawdza jak dotąd odbiorca. Sklep kraju z dłuższym terminem
// dostawy do kraju tak samo — dawną obietnicą jest tam zasada w języku rynku (stale, np. „doručení do 14 dnů”).
const OLD_DELIVERY=/dostaw\p{L}*\s+(?:do|w\s+ciągu|w)\s+14\s+dni/iu;
const plainText=(f:{path:string;bytes:Buffer})=>{const raw=f.bytes.toString('utf8');return (/\.html?$/i.test(f.path)?load(raw).text():raw).replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').toLowerCase();};
export function deliveryPromiseProblems(files:{path:string;bytes:Buffer}[],promise:{basis:string;text:string}|null,stalePhrase?:string|null){
 if(promise?.basis!=='selected_offer')return [];
 const pages=files.filter(f=>/\.(html?|js|mjs)$/i.test(f.path)&&!/(^|\/)vendor\//.test(f.path)).map(f=>({path:f.path,text:plainText(f)}));
 const want=promise.text.replace(/\s+/g,' ').toLowerCase(),has=(p:{text:string})=>p.text.includes(want);
 const old=stalePhrase?.replace(/\s+/g,' ').toLowerCase()||null;
 const stale=pages.filter(p=>OLD_DELIVERY.test(p.text)||!!old&&p.text.includes(old)).map(p=>p.path);
 const missing=[...(pages.some(p=>(p.path==='index.html'||/\.m?js$/i.test(p.path))&&has(p))?[]:['index.html (blok ceny i FAQ)']),...['regulamin.html','returns.html'].filter(name=>!pages.some(p=>p.path===name&&has(p)))];
 return [...(stale.length?[`Strona obiecuje dostawę do 14 dni (${stale.slice(0,10).join(', ')}), a wybrana oferta ma przyjęty termin „${promise.text}” (context.offer.delivery_promise). Zamień każdy termin dostawy na ten zapis.`]:[]),
  ...(missing.length?[`Brak terminu dostawy sklepu „${promise.text}” (context.offer.delivery_promise) w: ${missing.join(', ')}. Podaj dokładnie ten zapis przy bloku ceny, w FAQ, regulaminie i na stronie zwrotów.`]:[])];
}
// Cena wyłącznie z ./offer: kwota oferty wpisana w HTML/JS to cena na sztywno (rozjedzie się z ceną serwera i historią cen).
export type PriceCheck={passed:boolean;hardcoded:{file:string;amount:string}[];offer_fetch:boolean};
export function priceCheck(files:{path:string;bytes:Buffer}[],amounts:number[]):PriceCheck{
 const forms=amounts.flatMap(a=>{const z=Math.floor(a/100),g=String(a%100).padStart(2,'0');return [`${z},${g}`,`${z}.${g}`];});
 const hardcoded:{file:string;amount:string}[]=[];let offerFetch=false;
 for(const f of files){
  if(!/\.(html?|js|mjs)$/i.test(f.path))continue;const text=f.bytes.toString('utf8');
  if(/['"`](?:\.\/)?offer(?:\?[^'"`]*)?['"`]/.test(text))offerFetch=true;
  for(const form of forms)if(new RegExp(`(^|[^0-9.,])${form.replace('.','\\.')}(?![0-9])`).test(text))hardcoded.push({file:f.path,amount:form});
 }
 return {passed:offerFetch&&!hardcoded.length,hardcoded,offer_fetch:offerFetch};
}
/**
 * Oznaczenia koszyka (na telefonie „Przejdź do płatności” potrafi zostać pod ekranem w przewijanym oknie koszyka). Sklep z koszykiem (__cart/store-cart.js) ma okno
 * role="dialog" aria-modal="true" i przycisk płatności z data-checkout (albo data-cart-checkout ze sklepów sprzed kontraktu): po nich
 * serwer przykleja rząd przycisku do dołu okna na telefonie i liczy ścieżkę klienta. Bez nich paczka wraca do poprawki przed odbiorem.
 */
export function cartContractProblems(files:{path:string;bytes:Buffer}[]){
 const code=files.filter(f=>/\.(html?|js|mjs)$/i.test(f.path)).map(f=>f.bytes.toString('utf8'));
 if(!code.some(t=>/__cart\/store-cart\.js/.test(t)))return [];
 const all=code.join('\n'),out:string[]=[];
 if(!/data-(?:cart-)?checkout(?![-\w])/.test(all))out.push('Koszyk bez oznaczonego przycisku płatności: przycisk „Przejdź do płatności” w oknie koszyka musi mieć atrybut data-checkout (błąd pod nim data-checkout-error, pole zgody na regulamin data-consent) — po nim serwer przykleja przycisk do dołu okna koszyka na telefonie.');
 if(!/aria-modal\s*=\s*["']?true|setAttribute\(\s*["']aria-modal["']\s*,\s*["']true/.test(all))out.push('Okno koszyka bez role="dialog" aria-modal="true": dodaj je do panelu koszyka (zamknięty koszyk ukrywaj atrybutem hidden albo visibility:hidden/display:none).');
 return out;
}
export function checkProblems(privacy:PrivacyCheck,price:PriceCheck|null){
 const out:string[]=[];
 if(privacy.third_party.length)out.push('Zasoby z obcych hostów (pełny sklep ładuje wszystko z paczki; CSP je zablokuje, a przed zgodą nie wolno łączyć się z innymi serwerami): '+[...new Set(privacy.third_party.map(x=>`${x.file} → ${x.host}`))].slice(0,20).join('; ')+'. Pobierz fonty, skrypty i media do paczki.');
 if(privacy.trackers.length)out.push('Niedozwolona analityka/trackery (pomiar nie jest skonfigurowany): '+privacy.trackers.map(x=>`${x.file}: ${x.name}`).join('; ')+'.');
 if(price&&!price.offer_fetch)out.push('Strona nie pobiera ceny z GET ./offer. Blok ceny (cena, przekreślona cena regularna z −{discount_pct}%, najniższa cena z 30 dni, „Darmowa dostawa”) ma czytać wyłącznie ./offer.');
 if(price?.hardcoded.length)out.push('Cena wpisana na sztywno: '+price.hardcoded.map(x=>`${x.file}: ${x.amount}`).join('; ')+'. Usuń kwoty z HTML/JS/regulaminu; cenę i promocję pokazuj wyłącznie z ./offer (regulamin odsyła do ceny przy produkcie).');
 return out;
}
