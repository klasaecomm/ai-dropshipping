import {expect,it} from 'vitest';
import {privacyCheck,priceCheck,checkProblems,mediaProblems,shareImageCandidates,shareImageProblems,shippingCopyProblems,supplierNameProblems,deliveryPromiseProblems} from './store-checks';
import {bytesResponse} from './byte-range';
import {domainCandidates,domainLabel,merchantSchema,merchantMissing,nipValid,storeDomainCandidates} from './store-launch';
import {storeProgress} from './store-progress';
const f=(path:string,text:string)=>({path,bytes:Buffer.from(text)});
it('flags third-party resource hosts and trackers but not plain links, and lists cookie writers for the review',()=>{
 const check=privacyCheck([
  f('index.html','<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><link rel="canonical" href="https://kolodemo.example/"><a href="https://ec.europa.eu/">ODR</a><img src="./hero.webp" srcset="hero.webp 1x, //cdn.example.com/hero@2x.webp 2x"><div style="background:url(https://img.example.net/a.png)"></div><script src="app.js"></script>'),
  f('style.css','@import url("https://fonts.googleapis.com/css2?family=X");.a{background:url(./a.png)}'),
  f('app.js',"gtag('config','G-1');document.cookie='consent=rejected;path=/';const ns='http://www.w3.org/2000/svg';"),
  f('video.mp4','https://evil.example/')],"default-src 'self'");
 expect(check.passed).toBe(false);
 expect(check.third_party.map(x=>`${x.file}:${x.host}`).sort()).toEqual(['index.html:cdn.example.com','index.html:fonts.googleapis.com','index.html:img.example.net','style.css:fonts.googleapis.com']);
 expect(check.trackers).toEqual([{file:'app.js',name:'Google Analytics/Tag Manager'}]);expect(check.cookie_writers).toEqual(['app.js']);
 expect(privacyCheck([f('index.html','<img src="hero.webp"><a href="https://kolodemo.example/regulamin.html">x</a>')],'x').passed).toBe(true);
});
it('requires prices from ./offer and rejects the offer amount written into the page',()=>{
 expect(priceCheck([f('index.html','<p class="price">Cena w przygotowaniu</p>'),f('app.js',"fetch('./offer')")],[13999,17499])).toEqual({passed:true,hardcoded:[],offer_fetch:true});
 const bad=priceCheck([f('index.html','<p>139,99 zł</p><s>174.99</s><p>1139,990</p>'),f('regulamin.html','Cena 139,99 zł')],[13999,17499]);
 expect(bad).toEqual({passed:false,offer_fetch:false,hardcoded:[{file:'index.html',amount:'139,99'},{file:'index.html',amount:'174.99'},{file:'regulamin.html',amount:'139,99'}]});
 expect(checkProblems(privacyCheck([],'x'),bad).join('\n')).toMatch(/nie pobiera ceny z GET \.\/offer[\s\S]*regulamin\.html: 139,99/);
});
it('dłuższy przyjęty termin wybranej oferty: paczka z „do 14 dni” albo bez terminu sklepu wraca do poprawki przed odbiorem',()=>{
 const f=(path:string,text:string)=>({path,bytes:Buffer.from(text)});
 const promise={basis:'selected_offer',max_days:17,text:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni'};
 const ok=[f('index.html','<p class="ship">Darmowa dostawa · Wysyłka w 1 dzień roboczy, <b>dostawa do&nbsp;17 dni</b></p><p>Masz 14 dni na odstąpienie.</p>'),
  f('regulamin.html','<p>Termin: Wysyłka w 1 dzień roboczy,\n dostawa do 17 dni.</p>'),f('returns.html','<p>Wysyłka w 1 dzień roboczy, dostawa do 17 dni. Zwrot w ciągu 14 dni od otrzymania.</p>'),f('vendor/lib.js','dostawa do 14 dni')];
 expect(deliveryPromiseProblems(ok,promise)).toEqual([]);
 // Rewizja ze stałą zasadą 14 dni w FAQ i dokumentach mimo oferty 8–17 dni.
 const stale=[f('index.html','<p>Wysyłka w 1 dzień roboczy, dostawa do 14 dni</p>'),f('regulamin.html','Dostawa w ciągu 14 dni'),f('returns.html','Wysyłka w 1 dzień roboczy, dostawa do 17 dni')];
 const problems=deliveryPromiseProblems(stale,promise);
 expect(problems[0]).toContain('Strona obiecuje dostawę do 14 dni (index.html, regulamin.html)');expect(problems[1]).toContain('w: index.html (blok ceny i FAQ), regulamin.html');
 // Blok ceny renderowany skryptem liczy się jak index.html.
 expect(deliveryPromiseProblems([f('index.html','<div id="price"></div>'),f('app.js','el.textContent="Wysyłka w 1 dzień roboczy, dostawa do 17 dni"'),ok[1],ok[2]],promise)).toEqual([]);
 // Stała zasada (oferta w 14 dniach albo potwierdzenie operatorki) i brak terminu: bez nowych wymagań — ocenia odbiorca.
 for(const p of [{basis:'rule',max_days:14,text:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni'},{basis:'operator',max_days:14,text:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni'},null])expect(deliveryPromiseProblems(stale,p)).toEqual([]);
});
it('rejects card films mirrored onto a worker canvas (blank in Safari) and keeps plain <video> cards',()=>{
 const plain=[f('index.html','<video data-video muted loop playsinline poster="a.webp"><source src="a.mp4"></video>'),f('assets/js/app.js','v.play();v.requestVideoFrameCallback(()=>{});'),f('a.mp4','transferControlToOffscreen')];
 expect(mediaProblems(plain)).toEqual([]);
 const mirrored=[...plain,f('assets/js/app.js','const oc=c.transferControlToOffscreen();'),f('assets/js/video-canvas.js','const fr=new VideoFrame(v);')];
 expect(mediaProblems(mirrored)).toHaveLength(1);
 expect(mediaProblems(mirrored)[0]).toMatch(/assets\/js\/app\.js, assets\/js\/video-canvas\.js\): w Safari ten canvas zostaje pusty[\s\S]*zwykłym <video muted loop playsinline>/);
});
it('proposes domains from our brand with Polish letters transliterated',()=>{
 expect(domainLabel('Kołodemo')).toBe('kolodemo');expect(domainLabel('Merila Żółć Ąę')).toBe('merilazolcae');expect(domainLabel('Łódź Straße')).toBe('lodzstrasse');
 expect(domainCandidates('Kołodemo')).toEqual(expect.arrayContaining(['kolodemo.com','getkolodemo.com']));expect(domainCandidates('Kołodemo').every(d=>d.endsWith('.com'))).toBe(true);expect(domainCandidates('Kołodemo').some(d=>d.startsWith('komir'))).toBe(false);
 expect(()=>domainCandidates('ł')).toThrow('naszej marki');
});
it('store domains: many .com options around the same brand, with prefixes and hyphens',()=>{
 const all=storeDomainCandidates('Wavio');
 expect(all.slice(0,domainCandidates('Wavio').length)).toEqual(domainCandidates('Wavio'));
 expect(all).toEqual(expect.arrayContaining(['getwavio.com','gowavio.com','waviohome.com','wavio-shop.com','get-wavio.com']));
 expect(all.length).toBeGreaterThan(50);expect(new Set(all).size).toBe(all.length);
 expect(all.every(d=>/^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.com$/.test(d)&&d.includes('wavio'))).toBe(true);
 expect(()=>storeDomainCandidates('ł')).toThrow('naszej marki');
});
it('validates the merchant profile: NIP checksum, REGON, KRS with court and share capital, phone; empty optional fields are absent',()=>{
 const base={name:'Kołodemo sp. z o.o.',address:'ul. Prosta 1, 00-850 Warszawa',country:'PL',tax_id:'123-456-32-18',returns_address:'ul. Zwrotna 2, 00-001 Warszawa',phone:'+48 500 000 000'};
 expect(nipValid('1234563218')).toBe(true);expect(nipValid('1234567890')).toBe(false);
 expect(merchantSchema.parse({...base,regon:'',krs:'',court:'',share_capital:'',email:''})).toEqual(base);
 expect(merchantMissing({...base,tax_id:'1234567890'})).toEqual(['NIP']);
 expect(merchantMissing({...base,krs:'0000123456'})).toEqual(['sąd rejestrowy']);
 expect(merchantMissing({...base,krs:'0000123456',court:'Sąd Rejonowy dla m.st. Warszawy',share_capital:'5 000 zł',regon:'123456785'})).toEqual([]);
 // Profil sprzed rozszerzenia (bez telefonu) nie jest kompletny.
 expect(merchantMissing({name:'Firma',address:'ul. Długa 1, Warszawa',country:'PL',tax_id:'1234563218',returns_address:'ul. Długa 1, Warszawa'})).toEqual(['telefon']);
 expect(merchantMissing(null)).toEqual(['dane sprzedawcy']);
});
it('names the human wait instead of claiming the machine is working',()=>{
 expect(storeProgress({status:'queued',error:'Oczekiwanie na zatwierdzenie domeny w panelu'})).toBe('Oczekiwanie na zatwierdzenie domeny w panelu');
 expect(storeProgress({status:'queued',error:'Oczekiwanie na dane sprzedawcy w panelu: telefon'})).toBe('Oczekiwanie na dane sprzedawcy w panelu: telefon');
 expect(storeProgress({status:'awaiting_publish'})).toBe('Oczekiwanie na zatwierdzenie publikacji');
 expect(storeProgress({status:'publishing',error:'Oczekiwanie na faktyczny odbiór potwierdzenia zakupu w Poczcie'})).toContain('Poczcie');
 expect(storeProgress({status:'publishing'})).toBe('Publikowanie sklepu');
});
it('og:image: zdjęcie produktu z paczki (adres sklepu, ścieżka względna, prefiks rynku), JPG albo PNG',()=>{
 const og=(content:string)=>`<head><meta content="${content}" property="og:image"></head>`;
 expect(shareImageCandidates(og('https://gettrailo.example/assets/img/pompka.jpg'))).toEqual(['assets/img/pompka.jpg']);
 expect(shareImageCandidates(og('https://gettrailo.example/de-de/assets/img/pompka.jpg'))).toEqual(['de-de/assets/img/pompka.jpg','assets/img/pompka.jpg']);
 expect(shareImageCandidates(og('./assets/img/pompka.jpg'))).toEqual(['assets/img/pompka.jpg']);
 expect(shareImageCandidates('<meta name="description" content="x">')).toEqual([]);
 const img=f('assets/img/pompka.jpg','JPEG');
 expect(shareImageProblems([f('index.html',og('https://gettrailo.example/assets/img/pompka.jpg')),img])).toEqual([]);
 expect(shareImageProblems([f('index.html',og('https://gettrailo.example/assets/img/brak.jpg')),img])[0]).toContain('og:image');
 expect(shareImageProblems([f('index.html','<h1>bez og</h1>'),img])[0]).toContain('og:image');
 expect(shareImageProblems([f('index.html',og('assets/img/pompka.webp')),f('assets/img/pompka.webp','RIFF')])[0]).toContain('JPG lub PNG');
});
it('pliki sklepu z zakresem bajtów: 206 z Content-Range, HEAD z długością, 416 poza plikiem (Safari/iPhone, 2026-10-23)',async()=>{
 const bytes=Buffer.from('0123456789'),get=(range?:string,method='GET')=>bytesResponse(new Request('https://s.test/a.mp4',{method,headers:range?{range}:{}}),bytes,{'content-type':'video/mp4'});
 const part=get('bytes=0-1');expect([part.status,part.headers.get('content-range'),part.headers.get('content-length'),part.headers.get('accept-ranges'),await part.text()]).toEqual([206,'bytes 0-1/10','2','bytes','01']);
 const tail=get('bytes=-3');expect([tail.status,await tail.text()]).toEqual([206,'789']);
 const all=get();expect([all.status,all.headers.get('content-length'),all.headers.get('accept-ranges'),await all.text()]).toEqual([200,'10','bytes','0123456789']);
 const head=get(undefined,'HEAD');expect([head.status,head.headers.get('content-length'),await head.text()]).toEqual([200,'10','']);
 expect([get('bytes=20-30').status,get('bytes=20-30').headers.get('content-range')]).toEqual([416,'bytes */10']);
});
it('darmowa dostawa bez „koszt przesyłki jest w cenie” — zdania z pompki trailo odrzucone, zwykłe opisy dostawy przechodzą',()=>{
 for(const text of ['<p>Darmowa dostawa · 0 zł</p><p>Koszt przesyłki jest w cenie.</p>','<p>Dostawa jest darmowa — jej koszt jest już wliczony w cenę.</p>','<p>Dostawa jest darmowa: 0 zł. Koszt przesyłki jest wliczony w cenę produktu.</p>','<li>Cena podana przy produkcie jest ceną całkowitą w złotych polskich za jedną sztukę: zawiera podatki i koszt dostawy.</li>','<p>Cena nie zawiera kosztów dostawy.</p>'])
  expect(shippingCopyProblems([f('index.html',text)])[0]).toContain('przeczy darmowej dostawie');
 expect(shippingCopyProblems([f('index.html','<p>Darmowa dostawa</p><p>Wysyłka w 1 dzień roboczy, dostawa do 14 dni</p><p>Najniższa cena z 30 dni przed obniżką</p>'),f('regulamin.html','<p>Dostawa jest bezpłatna (0 zł). Cena w kasie Stripe jest ostateczna.</p>')])).toEqual([]);
});
it('strona klienta bez nazwy platformy dostawcy — „dostawca AliExpress” z regulaminu pompki odrzucony',()=>{
 expect(supplierNameProblems([f('regulamin.html','<p>Kompresor wysyła nasz dostawca, z którym realizujemy zamówienia przez platformę AliExpress.</p>'),f('privacy.html','<p>Dostawca Ali Express — realizacja wysyłki.</p>')])[0]).toMatch(/regulamin\.html: „AliExpress”.*privacy\.html: „Ali Express”/);
 expect(supplierNameProblems([f('regulamin.html','<p>Kompresor wysyła nasz dostawca; przesyłkę doręcza przewoźnik.</p><p>Cena zawiera podatki. Adres wejścia zawiera parametry kampanii.</p>'),f('assets/vendor/lib.js','// aliexpress')])).toEqual([]);
 expect(shippingCopyProblems([f('privacy.html','<p>Jeżeli adres wejścia zawiera parametry kampanii, zapisujemy je.</p><p>Koszty odesłania towaru w ramach reklamacji ponosi Sprzedawca.</p>')])).toEqual([]);
});

// Oznaczenia koszyka: sklep z __cart/store-cart.js ma data-checkout (albo data-cart-checkout sklepów sprzed
// kontraktu) i aria-modal; bez koszyka — bez wymagań.
it('cartContractProblems: koszyk bez data-checkout albo aria-modal wraca do poprawki, oba style oznaczeń przechodzą',async()=>{
 const {cartContractProblems}=await import('./store-checks');
 const f=(path:string,text:string)=>({path,bytes:Buffer.from(text)});
 const head='<script src="__cart/store-cart.js"></script>';
 expect(cartContractProblems([f('index.html','<button data-buy>Kup teraz</button>')])).toEqual([]);
 expect(cartContractProblems([f('index.html',`${head}<aside role="dialog" aria-modal="true"><button data-checkout>Przejdź do płatności</button><p data-checkout-error hidden></p></aside>`)])).toEqual([]);
 expect(cartContractProblems([f('index.html',`${head}<aside role="dialog" aria-modal="true"><button data-cart-checkout>Přejít k platbě</button></aside>`)])).toEqual([]);
 expect(cartContractProblems([f('index.html',`${head}<div class="cart"></div>`),f('js/app.js',"panel.setAttribute('aria-modal', 'true');btn.dataset.x=1")]))
  .toEqual([expect.stringContaining('data-checkout')]);
 expect(cartContractProblems([f('index.html',`${head}<div class="cart"><button data-checkout>Kasa</button><p data-checkout-error></p></div>`)]))
  .toEqual([expect.stringContaining('aria-modal')]);
});
