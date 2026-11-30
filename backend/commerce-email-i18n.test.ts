// Maile zamówień dla całego katalogu profili rynków: każdy język oferowany w selektorze ma pełny
// szablon potwierdzenia i numeru przesyłki — bez polskiego ani angielskiego zapasu. Nowy profil bez szablonu wywraca ten test,
// a faktycznie nieznany język nadal daje kontrolowany błąd (mail i blokada pełnego sklepu), nie cichy mail w innym języku.
import {describe,expect,it} from 'vitest';
import {MARKET_PROFILES,formatMoney,snapshotMarket} from '../shared/markets';
import {deliveryPromiseFor,emailLanguages,emailStrings,type EmailStrings} from './commerce-email-i18n';
import {brandedSubject,confirmationEmail,orderDeliveryPromise,trackingEmail,type EmailContext} from './commerce-emails';
import {saleMailProblem} from './store-market';

const foreign=MARKET_PROFILES.filter(m=>m.language!=='pl');
const SENTENCES:(keyof EmailStrings)[]=['helloAnon','trackingLater','promise','questions','deliveryAddress','trackingNumber','track','trackingAddress','trackingNote','withdrawal','terms','returns'];
const n='VXL-1A2B3C4D';
// Zdania polskiego szablonu (commerce-emails.ts) — żadne nie może trafić do maila innego języka.
const POLISH=/Dziękujemy|Zamówienie|zamówieni|przesyłk|Paczka|paczk|odezwiemy|dni roboczych|Adres dostawy|Śledź|Dostawa|Razem|\bzł\b/;
const base=(m:typeof foreign[number]):EmailContext=>({orderNumber:n,storeName:'Vexilo',brand:'Vexilo',storeUrl:`https://vexilo.example/${m.path}/`,logoUrl:null,productImageUrl:null,customerName:'Alex Muster',productName:'Vexilo',quantity:2,
  unitAmount:2399,totalAmount:4798,currency:m.currency.toLowerCase(),shippingAddress:{fullName:'Alex Muster',addressLine1:'Street 1',zipCode:'1000',city:'City',countryIsoCode:m.country,phoneNumber:'+3712345678'},
  trackingNumber:'LP00123456789CN',trackingStatus:null,locale:m.content_locale});

describe('maile zamówień — cały katalog rynków',()=>{
  it('każdy język profili ma komplet tekstów; brakujący szablon to błąd testu, nie zapas po polsku albo angielsku',()=>{
    const en=emailStrings('en')!;
    for(const m of foreign){
      const t=emailStrings(m.language);expect(t,`${m.id}: brak szablonu maila dla języka ${m.language}`).toBeTruthy();
      for(const k of SENTENCES)expect(String(t![k]).trim(),`${m.id}.${k}`).not.toBe('');
      for(const k of ['confirmSubject','confirmIntro','trackingSubject','trackingIntro'] as const)expect(t![k](n),`${m.id}.${k}`).toContain(n);
      if(m.language!=='en')for(const k of ['trackingLater','promise','questions','trackingNote','withdrawal','terms','returns'] as const)expect(t![k],`${m.id}.${k} = angielski`).not.toBe(en[k]);
    }
    expect(emailLanguages.sort()).toEqual([...new Set(foreign.map(m=>m.language))].sort());
  });

  it('potwierdzenie i numer przesyłki renderują się w języku, walucie i formacie zamówienia każdego rynku',()=>{
    for(const m of foreign){
      const t=emailStrings(m.language)!,c=base(m),region=new Intl.DisplayNames([m.content_locale],{type:'region'}).of(m.country)!;
      const confirm=confirmationEmail(c),tracking=trackingEmail(c);
      for(const mail of [confirm,tracking]){
        expect(mail.html,m.id).toContain(`<html lang="${m.language}">`);
        expect(mail.text,m.id).toContain(formatMoney(4798,m.currency,m.content_locale));
        expect(mail.text,m.id).toContain(region);
        expect(`${mail.subject}\n${mail.text}`,m.id).not.toMatch(POLISH);
      }
      // Temat z marką sklepu i numerem zamówienia w każdym języku (store_mail_identity); nagłówek treści bez marki.
      expect(confirm.subject).toBe(`Vexilo — ${t.confirmSubject(n)}`);expect(tracking.subject).toBe(`Vexilo — ${t.trackingSubject(n)}`);
      expect(confirm.html,m.id).toContain(`>${t.confirmSubject(n)}</h1>`);expect(confirm.html,m.id).toContain(`<title>Vexilo — ${t.confirmSubject(n)}</title>`);
      expect(confirm.text,m.id).toContain(`${t.promise}.`);expect(confirm.html,m.id).toContain(`${t.promise}.`);
      expect(tracking.text,m.id).toContain('LP00123456789CN');
      // Potwierdzenie na trwałym nośniku: prawo odstąpienia (14 dni) i linki do regulaminu i zwrotów tej wersji sklepu.
      expect(t.withdrawal,m.id).toContain('14');
      expect(confirm.text,m.id).toContain(`${t.withdrawal}\n${t.terms}: https://vexilo.example/${m.path}/regulamin.html\n${t.returns}: https://vexilo.example/${m.path}/returns.html`);
      expect(confirm.html,m.id).toMatch(new RegExp(`<a class="lnk" href="https://vexilo\\.example/${m.path}/returns\\.html" style="color:#[0-9a-f]{6}">${t.returns}</a>`));
      for(const step of t.steps)expect(confirm.html,m.id).toContain(`>${step}</div>`);
      expect(tracking.text,m.id).not.toContain(t.withdrawal);
      // Kontakt bez obietnicy terminu odpowiedzi obsługi (brak takiej procedury dla obcych języków).
      expect(t.questions,m.id).not.toMatch(/\d/);
    }
    expect(emailStrings('en')!.questions).not.toMatch(/working day/i);expect(emailStrings('de')!.questions).not.toMatch(/Werktag/);
  });

  it('stała zasada dostawy (wysyłka w 1 dzień roboczy, dostawa do 14 dni) w każdym języku — bez szacunku AliExpress',()=>{
    for(const l of emailLanguages){const p=emailStrings(l)!.promise;expect(p.match(/\d+/g),l).toEqual(['1','14']);expect(p,l).not.toMatch(/[.–]/);}
    expect(emailStrings('de')!.promise).toBe('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen');
    expect(emailStrings('fr')!.promise).toBe('Expédition sous 1 jour ouvré, livraison sous 14 jours');
    expect(emailStrings('en')!.promise).toBe('Dispatch within 1 business day, delivery within 14 days');
  });

  it('dłuższy termin kraju w każdym języku: ten sam zapis zasady z liczbą dni i odmianą liczebnika',()=>{
    for(const lang of emailLanguages){
      const rule=emailStrings(lang)!.promise;
      expect(deliveryPromiseFor(lang,14)).toBe(rule);expect(deliveryPromiseFor(lang,9)).toBe(rule);
      for(const days of [17,20,21,31,90]){
        const long=deliveryPromiseFor(lang,days)!;
        expect(long,`${lang} ${days}`).toContain(String(days));expect(long,`${lang} ${days}`).not.toMatch(/\b14\b/);
        expect(long.split(/,\s*/)[0]).toBe(rule.split(/,\s*/)[0]);
      }
    }
    expect(deliveryPromiseFor('cs',20)).toBe('Odeslání do 1 pracovního dne, doručení do 20 dnů');
    expect(deliveryPromiseFor('de',17)).toBe('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 17 Tagen');
    expect(deliveryPromiseFor('hu',19)).toBe('Feladás 1 munkanapon belül, kézbesítés 19 napon belül');
    expect(deliveryPromiseFor('ro',19)).toBe('Expediere în 1 zi lucrătoare, livrare în maximum 19 zile');
    expect(deliveryPromiseFor('ro',31)).toBe('Expediere în 1 zi lucrătoare, livrare în maximum 31 de zile');
    expect(deliveryPromiseFor('lt',21)).toBe('Išsiuntimas per 1 darbo dieną, pristatymas per 21 dieną');
    expect(deliveryPromiseFor('lt',22)).toBe('Išsiuntimas per 1 darbo dieną, pristatymas per 22 dienas');
    expect(deliveryPromiseFor('lt',30)).toBe('Išsiuntimas per 1 darbo dieną, pristatymas per 30 dienų');
    expect(deliveryPromiseFor('lv',21)).toBe('Nosūtīšana 1 darba dienas laikā, piegāde 21 dienas laikā');
    expect(deliveryPromiseFor('lv',20)).toBe('Nosūtīšana 1 darba dienas laikā, piegāde 20 dienu laikā');
    expect(deliveryPromiseFor('xx',20)).toBeNull();
  });

  it('nieznany język: kontrolowany błąd maila i blokada pełnego sklepu; profile katalogu nie są blokowane; PL bez zmian',()=>{
    const de=snapshotMarket('de-DE','global-default');
    expect(()=>confirmationEmail({...base(MARKET_PROFILES.find(m=>m.id==='de-DE')!),locale:'xx-XX'})).toThrow('Brak szablonu maila w języku xx');
    expect(saleMailProblem({...de,language:'xx',content_locale:'xx-DE'})).toContain('wymaga szablonów maili zamówień');
    for(const m of MARKET_PROFILES)expect(saleMailProblem(snapshotMarket(m.id,'global-default')),m.id).toBeNull();
    const pl=confirmationEmail({...base(MARKET_PROFILES.find(m=>m.id==='de-DE')!),currency:'pln',locale:null});
    expect(pl.subject).toBe(`Vexilo — Zamówienie ${n} przyjęte`);expect(pl.text).toContain('odezwiemy się w dzień roboczy');expect(pl.html).toContain('<html lang="pl">');
    expect(pl.text).toContain('Masz 14 dni na odstąpienie od umowy bez podania przyczyny, licząc od dnia otrzymania paczki — wystarczy odpisać na tę wiadomość.\nRegulamin: https://vexilo.example/de-de/regulamin.html\nZwroty i reklamacje: https://vexilo.example/de-de/returns.html');
    expect(confirmationEmail({...base(MARKET_PROFILES.find(m=>m.id==='de-DE')!),currency:'pln',locale:null,storeUrl:null}).text).toContain('wystarczy odpisać na tę wiadomość.\n\nVexilo');
  });

  it('temat z marką bez podwójnego prefiksu; bez marki host sklepu, bez adresu sam temat',()=>{
    const de=base(MARKET_PROFILES.find(m=>m.id==='de-DE')!),pl={...de,currency:'pln',locale:null};
    expect(confirmationEmail({...pl,brand:'Mgłoliść',orderNumber:'MGL-5A10C001'}).subject).toBe('Mgłoliść — Zamówienie MGL-5A10C001 przyjęte');
    expect(trackingEmail({...pl,brand:'Ruvia',orderNumber:'RVU-5A10C002'}).subject).toBe('Ruvia — Paczka do zamówienia RVU-5A10C002 jest w drodze');
    // Marka już w temacie (także inną wielkością liter) nie wraca drugi raz; fragment słowa to nie marka.
    expect(brandedSubject('Vexilo — Zamówienie X przyjęte',{...pl,brand:'Vexilo'})).toBe('Vexilo — Zamówienie X przyjęte');
    expect(brandedSubject('Paczka VEXILO jest w drodze',{...pl,brand:'Vexilo'})).toBe('Paczka VEXILO jest w drodze');
    expect(brandedSubject('Zamówienie X przyjęte',{...pl,brand:'Zam'})).toBe('Zam — Zamówienie X przyjęte');
    expect(brandedSubject('Zamówienie X przyjęte',{...pl,brand:'A.B (C)'})).toBe('A.B (C) — Zamówienie X przyjęte');
    // Brak marki: host adresu sklepu (bez www); bez adresu temat zostaje bez dopisku, nigdy „Sklep — …”.
    expect(confirmationEmail({...pl,brand:null,storeName:'Sklep',storeUrl:'https://www.mglolisc.example/'}).subject).toBe(`mglolisc.example — Zamówienie ${n} przyjęte`);
    expect(confirmationEmail({...pl,brand:'  ',storeName:'Sklep',storeUrl:null}).subject).toBe(`Zamówienie ${n} przyjęte`);
  });

  it('termin dostawy z oferty w treści potwierdzenia, w PL i w języku kraju',()=>{
    const de=base(MARKET_PROFILES.find(m=>m.id==='de-DE')!),pl={...de,currency:'pln',locale:null};
    const long=confirmationEmail({...pl,deliveryPromise:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni'});
    for(const body of [long.text,long.html])expect(body).toContain('Wysyłka w 1 dzień roboczy, dostawa do 17 dni.');
    expect(`${long.text}${long.html}`).not.toContain('dostawa do 14 dni');
    expect(confirmationEmail(pl).text).toContain('Wysyłka w 1 dzień roboczy, dostawa do 14 dni.');
    // Kraj z dłuższą dostawą: termin zamówienia w języku maila, bez „14 Tagen”.
    const foreignMail=confirmationEmail({...de,deliveryPromise:'Versand innerhalb von 1 Werktag, Lieferung innerhalb von 17 Tagen'});
    expect(foreignMail.text).toContain('Versand innerhalb von 1 Werktag, Lieferung innerhalb von 17 Tagen.');expect(foreignMail.text).not.toMatch(POLISH);
    expect(`${foreignMail.text}${foreignMail.html}`).not.toContain('Lieferung innerhalb von 14 Tagen');
    expect(confirmationEmail(de).text).toContain(`${emailStrings('de')!.promise}.`);
    // Nieznany termin zamówienia (null): bez zdania o terminie, reszta maila bez zmian.
    const unknown=confirmationEmail({...pl,deliveryPromise:null});
    expect(`${unknown.text}${unknown.html}`).not.toMatch(/dostawa do \d+ dni/);expect(unknown.text).toContain('Numer przesyłki wyślemy osobnym mailem, gdy paczka ruszy.');
  });

  it('termin zamówienia z chwili zakupu: migawka kasy, potem szacunek z kasy; bez nich nieznany',()=>{
    expect(orderDeliveryPromise({delivery_promise:' Wysyłka w 1 dzień roboczy, dostawa do 14 dni ',delivery_days:'8-17'})).toBe('Wysyłka w 1 dzień roboczy, dostawa do 14 dni');
    expect(orderDeliveryPromise({delivery_days:'8-17'})).toBe('Wysyłka w 1 dzień roboczy, dostawa do 17 dni');
    expect(orderDeliveryPromise({delivery_days:'8-13'})).toBe('Wysyłka w 1 dzień roboczy, dostawa do 14 dni');
    for(const m of [{},null,{delivery_days:'90'},{delivery_promise:'  '}])expect(orderDeliveryPromise(m)).toBeNull();
    // Zamówienie kraju: migawka kasy, potem szacunek z kasy w języku zamówienia; bez nich — zasada rynku (undefined).
    expect(orderDeliveryPromise({delivery_promise:'Expediere în 1 zi lucrătoare, livrare în maximum 31 de zile',delivery_days:'10-31'},'ro')).toBe('Expediere în 1 zi lucrătoare, livrare în maximum 31 de zile');
    expect(orderDeliveryPromise({delivery_days:'10-20'},'cs')).toBe('Odeslání do 1 pracovního dne, doručení do 20 dnů');
    expect(orderDeliveryPromise({delivery_days:'8-13'},'de')).toBe(emailStrings('de')!.promise);
    expect(orderDeliveryPromise({},'hu')).toBeUndefined();
  });
});
