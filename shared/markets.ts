// Rynki docelowe: jeden globalny wybór profilu w panelu, z którego NOWE prace dziedziczą kraj klienta,
// język treści i mowy, walutę i warunki sprzedaży. Kraj, język i waluta są osobnymi danymi (Belgia ma dwa języki, Szwajcaria
// trzy, Czechy płacą w CZK). Panel zespołu zostaje po polsku. Wyszukiwanie produktów i źródła konkurencji (GetHookd US/GB/en)
// się NIE zmieniają — rynek przechodzi dalej: reklamy, głos, napisy, sklep, maile, Stripe i kampania.
// Profil jest wersjonowany: praca zapisuje snapshot przy starcie, a retry/callback czyta zapisany snapshot, nie bieżący default.

/** Reguła waluty klienta: wykładnik jednostek drobnych i jawna polityka końcówek ceny (krok i końcówka w jednostkach drobnych). */
export type CurrencyRule={code:string;exponent:2;step:number;end:number;label:string};
export const CURRENCY_RULES:Record<string,CurrencyRule>={
  PLN:{code:'PLN',exponent:2,step:100,end:99,label:'x,99 zł'},
  EUR:{code:'EUR',exponent:2,step:100,end:99,label:'x,99 €'},
  GBP:{code:'GBP',exponent:2,step:100,end:99,label:'£x.99'},
  CHF:{code:'CHF',exponent:2,step:100,end:90,label:'x.90 CHF'},
  CZK:{code:'CZK',exponent:2,step:1000,end:900,label:'pełne korony kończące się na 9 (np. 499 Kč)'},
  SEK:{code:'SEK',exponent:2,step:1000,end:900,label:'pełne korony kończące się na 9 (np. 299 kr)'},
  DKK:{code:'DKK',exponent:2,step:1000,end:900,label:'pełne korony kończące się na 9 (np. 249 kr.)'},
  NOK:{code:'NOK',exponent:2,step:1000,end:900,label:'pełne korony kończące się na 9 (np. 299 kr)'},
  HUF:{code:'HUF',exponent:2,step:10000,end:9000,label:'pełne setki forintów kończące się na 90 (np. 9 990 Ft)'},
  RON:{code:'RON',exponent:2,step:100,end:99,label:'x,99 lei'},
};

export type MarketProfile={
  /** Stabilny identyfikator profilu = locale treści (kraj + język), np. „de-DE”, „fr-BE”, „nl-BE”. */
  id:string;
  version:number;
  /** Kraj klienta (ISO 3166-1 alpha-2): dostawa, checkout, targetowanie kampanii. */
  country:string;
  /** Język treści klienta (BCP 47): reklamy, sklep, maile. */
  content_locale:string;
  /** Język mowy i napisów w filmach. */
  speech_locale:string;
  /** Kod języka ISO 639-1 (lang w HTML, ElevenLabs language_code). */
  language:string;
  currency:string;
  /** Strefa czasowa rynku (harmonogram w treściach klienta); strefa i waluta konta reklamowego są osobne. */
  time_zone:string;
  /** Locale Stripe Checkout (lista obsługiwana przez Stripe). */
  stripe_locale:string;
  /** Prefiks ścieżki wersji językowej na wspólnej domenie sklepu (bez ukośników), np. „de-de”. */
  path:string;
  /** Kraje dostawy oferowane w checkoutcie: tylko kraj profilu (inne wymagają własnego profilu i wyceny). */
  ship_countries:string[];
  /** Kraje kierowania kampanii Meta. */
  meta_countries:string[];
  eu:boolean;
  /** Nazwy po polsku dla panelu i poleceń modeli (polecenia techniczne zostają po polsku, zmienia się język klienta). */
  pl:{kraj:string;w_kraju:string;jezyk:string;po:string;znaki:string};
  /** Nazwa języka po angielsku — do angielskich poleceń modeli obrazu i wideo. */
  en:{language:string;country:string};
  /** Nazwa języka w nim samym (przełącznik wersji językowych sklepu). */
  native:string;
};

const p=(id:string,o:{country:string;currency:string;tz:string;stripe:string;eu:boolean;kraj:string;w_kraju:string;jezyk:string;znaki:string;en:string;enCountry:string;native:string}):MarketProfile=>{
  const language=id.split('-')[0];
  return {id,version:1,country:o.country,content_locale:id,speech_locale:id,language,currency:o.currency,time_zone:o.tz,stripe_locale:o.stripe,path:id.toLowerCase(),
    ship_countries:[o.country],meta_countries:[o.country],eu:o.eu,
    pl:{kraj:o.kraj,w_kraju:o.w_kraju,jezyk:o.jezyk,po:'po '+o.jezyk.replace(/i$/,'u'),znaki:o.znaki},en:{language:o.en,country:o.enCountry},native:o.native};
};
/** Przygotowane profile europejskie. Dodanie rynku to nowy wpis (i jego waluta w CURRENCY_RULES), bez zmian kodu ścieżek. */
export const MARKET_PROFILES:MarketProfile[]=[
  p('pl-PL',{country:'PL',currency:'PLN',tz:'Europe/Warsaw',stripe:'pl',eu:true,kraj:'Polska',w_kraju:'w Polsce',jezyk:'polski',znaki:'ą, ć, ę, ł, ń, ó, ś, ź, ż',en:'Polish',enCountry:'Poland',native:'Polski'}),
  p('de-DE',{country:'DE',currency:'EUR',tz:'Europe/Berlin',stripe:'de',eu:true,kraj:'Niemcy',w_kraju:'w Niemczech',jezyk:'niemiecki',znaki:'ä, ö, ü, ß',en:'German',enCountry:'Germany',native:'Deutsch'}),
  p('de-AT',{country:'AT',currency:'EUR',tz:'Europe/Vienna',stripe:'de',eu:true,kraj:'Austria',w_kraju:'w Austrii',jezyk:'niemiecki',znaki:'ä, ö, ü, ß',en:'German (Austria)',enCountry:'Austria',native:'Deutsch (Österreich)'}),
  p('de-CH',{country:'CH',currency:'CHF',tz:'Europe/Zurich',stripe:'de',eu:false,kraj:'Szwajcaria',w_kraju:'w Szwajcarii',jezyk:'niemiecki',znaki:'ä, ö, ü (bez ß — w Szwajcarii „ss”)',en:'Swiss Standard German',enCountry:'Switzerland',native:'Deutsch (Schweiz)'}),
  p('fr-CH',{country:'CH',currency:'CHF',tz:'Europe/Zurich',stripe:'fr',eu:false,kraj:'Szwajcaria',w_kraju:'w Szwajcarii',jezyk:'francuski',znaki:'é, è, ê, à, ç, ô, û, ï, œ',en:'French (Switzerland)',enCountry:'Switzerland',native:'Français (Suisse)'}),
  p('fr-FR',{country:'FR',currency:'EUR',tz:'Europe/Paris',stripe:'fr',eu:true,kraj:'Francja',w_kraju:'we Francji',jezyk:'francuski',znaki:'é, è, ê, à, ç, ô, û, ï, œ',en:'French',enCountry:'France',native:'Français'}),
  p('fr-BE',{country:'BE',currency:'EUR',tz:'Europe/Brussels',stripe:'fr',eu:true,kraj:'Belgia',w_kraju:'w Belgii',jezyk:'francuski',znaki:'é, è, ê, à, ç, ô, û, ï, œ',en:'French (Belgium)',enCountry:'Belgium',native:'Français (Belgique)'}),
  p('nl-BE',{country:'BE',currency:'EUR',tz:'Europe/Brussels',stripe:'nl',eu:true,kraj:'Belgia',w_kraju:'w Belgii',jezyk:'niderlandzki',znaki:'ë, ï, é (rzadko)',en:'Dutch (Flemish, Belgium)',enCountry:'Belgium',native:'Nederlands (België)'}),
  p('nl-NL',{country:'NL',currency:'EUR',tz:'Europe/Amsterdam',stripe:'nl',eu:true,kraj:'Holandia',w_kraju:'w Holandii',jezyk:'niderlandzki',znaki:'ë, ï, é (rzadko)',en:'Dutch',enCountry:'Netherlands',native:'Nederlands'}),
  p('it-IT',{country:'IT',currency:'EUR',tz:'Europe/Rome',stripe:'it',eu:true,kraj:'Włochy',w_kraju:'we Włoszech',jezyk:'włoski',znaki:'à, è, é, ì, ò, ù',en:'Italian',enCountry:'Italy',native:'Italiano'}),
  p('es-ES',{country:'ES',currency:'EUR',tz:'Europe/Madrid',stripe:'es',eu:true,kraj:'Hiszpania',w_kraju:'w Hiszpanii',jezyk:'hiszpański',znaki:'á, é, í, ó, ú, ñ, ü, ¿, ¡',en:'Spanish (Spain)',enCountry:'Spain',native:'Español'}),
  p('pt-PT',{country:'PT',currency:'EUR',tz:'Europe/Lisbon',stripe:'pt',eu:true,kraj:'Portugalia',w_kraju:'w Portugalii',jezyk:'portugalski',znaki:'á, â, ã, à, ç, é, ê, í, ó, ô, õ, ú',en:'European Portuguese',enCountry:'Portugal',native:'Português'}),
  p('cs-CZ',{country:'CZ',currency:'CZK',tz:'Europe/Prague',stripe:'cs',eu:true,kraj:'Czechy',w_kraju:'w Czechach',jezyk:'czeski',znaki:'á, č, ď, é, ě, í, ň, ó, ř, š, ť, ú, ů, ý, ž',en:'Czech',enCountry:'Czech Republic',native:'Čeština'}),
  p('sk-SK',{country:'SK',currency:'EUR',tz:'Europe/Bratislava',stripe:'sk',eu:true,kraj:'Słowacja',w_kraju:'na Słowacji',jezyk:'słowacki',znaki:'á, ä, č, ď, é, í, ĺ, ľ, ň, ó, ô, ŕ, š, ť, ú, ý, ž',en:'Slovak',enCountry:'Slovakia',native:'Slovenčina'}),
  p('hu-HU',{country:'HU',currency:'HUF',tz:'Europe/Budapest',stripe:'hu',eu:true,kraj:'Węgry',w_kraju:'na Węgrzech',jezyk:'węgierski',znaki:'á, é, í, ó, ö, ő, ú, ü, ű',en:'Hungarian',enCountry:'Hungary',native:'Magyar'}),
  p('ro-RO',{country:'RO',currency:'RON',tz:'Europe/Bucharest',stripe:'ro',eu:true,kraj:'Rumunia',w_kraju:'w Rumunii',jezyk:'rumuński',znaki:'ă, â, î, ș, ț',en:'Romanian',enCountry:'Romania',native:'Română'}),
  p('sv-SE',{country:'SE',currency:'SEK',tz:'Europe/Stockholm',stripe:'sv',eu:true,kraj:'Szwecja',w_kraju:'w Szwecji',jezyk:'szwedzki',znaki:'å, ä, ö',en:'Swedish',enCountry:'Sweden',native:'Svenska'}),
  p('da-DK',{country:'DK',currency:'DKK',tz:'Europe/Copenhagen',stripe:'da',eu:true,kraj:'Dania',w_kraju:'w Danii',jezyk:'duński',znaki:'æ, ø, å',en:'Danish',enCountry:'Denmark',native:'Dansk'}),
  p('nb-NO',{country:'NO',currency:'NOK',tz:'Europe/Oslo',stripe:'nb',eu:false,kraj:'Norwegia',w_kraju:'w Norwegii',jezyk:'norweski',znaki:'æ, ø, å',en:'Norwegian (Bokmål)',enCountry:'Norway',native:'Norsk bokmål'}),
  p('fi-FI',{country:'FI',currency:'EUR',tz:'Europe/Helsinki',stripe:'fi',eu:true,kraj:'Finlandia',w_kraju:'w Finlandii',jezyk:'fiński',znaki:'ä, ö, å',en:'Finnish',enCountry:'Finland',native:'Suomi'}),
  p('en-IE',{country:'IE',currency:'EUR',tz:'Europe/Dublin',stripe:'en-GB',eu:true,kraj:'Irlandia',w_kraju:'w Irlandii',jezyk:'angielski',znaki:'bez znaków diakrytycznych',en:'English (Ireland)',enCountry:'Ireland',native:'English (Ireland)'}),
  p('en-GB',{country:'GB',currency:'GBP',tz:'Europe/London',stripe:'en-GB',eu:false,kraj:'Wielka Brytania',w_kraju:'w Wielkiej Brytanii',jezyk:'angielski',znaki:'bez znaków diakrytycznych',en:'British English',enCountry:'United Kingdom',native:'English (UK)'}),
  p('lt-LT',{country:'LT',currency:'EUR',tz:'Europe/Vilnius',stripe:'lt',eu:true,kraj:'Litwa',w_kraju:'na Litwie',jezyk:'litewski',znaki:'ą, č, ę, ė, į, š, ų, ū, ž',en:'Lithuanian',enCountry:'Lithuania',native:'Lietuvių'}),
  p('lv-LV',{country:'LV',currency:'EUR',tz:'Europe/Riga',stripe:'lv',eu:true,kraj:'Łotwa',w_kraju:'na Łotwie',jezyk:'łotewski',znaki:'ā, č, ē, ģ, ī, ķ, ļ, ņ, š, ū, ž',en:'Latvian',enCountry:'Latvia',native:'Latviešu'}),
  p('et-EE',{country:'EE',currency:'EUR',tz:'Europe/Tallinn',stripe:'et',eu:true,kraj:'Estonia',w_kraju:'w Estonii',jezyk:'estoński',znaki:'ä, ö, õ, ü, š, ž',en:'Estonian',enCountry:'Estonia',native:'Eesti'}),
  p('hr-HR',{country:'HR',currency:'EUR',tz:'Europe/Zagreb',stripe:'hr',eu:true,kraj:'Chorwacja',w_kraju:'w Chorwacji',jezyk:'chorwacki',znaki:'č, ć, đ, š, ž',en:'Croatian',enCountry:'Croatia',native:'Hrvatski'}),
  p('sl-SI',{country:'SI',currency:'EUR',tz:'Europe/Ljubljana',stripe:'sl',eu:true,kraj:'Słowenia',w_kraju:'w Słowenii',jezyk:'słoweński',znaki:'č, š, ž',en:'Slovenian',enCountry:'Slovenia',native:'Slovenščina'}),
];
export const DEFAULT_MARKET_ID='pl-PL';
export const marketProfile=(id:string|null|undefined)=>MARKET_PROFILES.find(m=>m.id===id)??null;
/** Rynek bez zapisanego profilu = prace sprzed rynków. Przed wprowadzeniem rynków aplikacja działała wyłącznie na Polskę
 *  (research PL, teksty po polsku, oferta PLN, kampanie PL), więc to jest jawna grupa „legacy-PL”, nie zgoda na dzisiejszy default. */
export const LEGACY_MARKET_ID=DEFAULT_MARKET_ID;

export type MarketSnapshot=MarketProfile&{profile_version:number;bound_at:string;origin:'global-default'|'inherited'|'legacy'|'explicit';setting_revision?:number|null;
  /** Praca na istniejącym artefakcie: skąd przejęto zapisany snapshot (ta sama wersja profilu co rodzic). */ inherited_from?:{kind:'creative'|'concept';id:string;session_id:string|null}};
export function snapshotMarket(id:string,origin:MarketSnapshot['origin'],at=new Date(),revision:number|null=null):MarketSnapshot{
  const profile=marketProfile(id);if(!profile)throw new Error(`Nieznany profil rynku: ${id}.`);
  return {...structuredClone(profile),profile_version:profile.version,bound_at:at.toISOString(),origin,setting_revision:revision};
}
export const isPolish=(m:{id?:string}|null|undefined)=>!m||m.id===DEFAULT_MARKET_ID;
/** Etykieta do panelu: „Niemcy · niemiecki · EUR”. */
export const marketLabel=(m:Pick<MarketProfile,'pl'|'currency'>)=>`${m.pl.kraj} · ${m.pl.jezyk} · ${m.currency}`;

/** Zaokrąglenie ceny w górę do najbliższej końcówki waluty (krok/końcówka w jednostkach drobnych). */
export function roundUpPrice(minor:number,rule:Pick<CurrencyRule,'step'|'end'>){return Math.max(rule.end,Math.ceil((Math.ceil(minor)-rule.end)/rule.step)*rule.step+rule.end);}
export function roundDownPrice(minor:number,rule:Pick<CurrencyRule,'step'|'end'>){return Math.floor((Math.floor(minor)-rule.end)/rule.step)*rule.step+rule.end;}
export const currencyRule=(code:string)=>CURRENCY_RULES[String(code).toUpperCase()]??null;
export function formatMoney(minor:number,currency:string,locale:string){
  // Wąska spacja niełamiąca (U+202F) → zwykła niełamiąca, jak w dotychczasowym zl() — kwota nie łamie się w wierszu.
  return new Intl.NumberFormat(locale,{style:'currency',currency:currency.toUpperCase()}).format(minor/100).replace(/\u202f/g,'\u00a0');
}

/** Stałe napisy bloku ceny sklepu w języku klienta (offer_view.text): dostawa, cena w przygotowaniu, najniższa cena z 30 dni. */
export const STORE_LABELS:Record<string,{shipping:string;placeholder:string;lowest_30d:string}>={
  pl:{shipping:'Darmowa dostawa',placeholder:'Cena w przygotowaniu',lowest_30d:'Najniższa cena z 30 dni przed obniżką'},
  de:{shipping:'Kostenloser Versand',placeholder:'Preis in Vorbereitung',lowest_30d:'Niedrigster Preis der letzten 30 Tage vor der Preissenkung'},
  fr:{shipping:'Livraison gratuite',placeholder:'Prix en préparation',lowest_30d:'Prix le plus bas des 30 jours précédant la réduction'},
  nl:{shipping:'Gratis verzending',placeholder:'Prijs volgt binnenkort',lowest_30d:'Laagste prijs in de 30 dagen vóór de korting'},
  it:{shipping:'Spedizione gratuita',placeholder:'Prezzo in preparazione',lowest_30d:'Prezzo più basso dei 30 giorni precedenti lo sconto'},
  es:{shipping:'Envío gratuito',placeholder:'Precio en preparación',lowest_30d:'Precio más bajo de los 30 días anteriores al descuento'},
  pt:{shipping:'Envio gratuito',placeholder:'Preço em preparação',lowest_30d:'Preço mais baixo dos 30 dias anteriores ao desconto'},
  cs:{shipping:'Doprava zdarma',placeholder:'Cena se připravuje',lowest_30d:'Nejnižší cena za 30 dní před slevou'},
  sk:{shipping:'Doprava zadarmo',placeholder:'Cena sa pripravuje',lowest_30d:'Najnižšia cena za 30 dní pred zľavou'},
  hu:{shipping:'Ingyenes szállítás',placeholder:'Az ár előkészítés alatt',lowest_30d:'A kedvezmény előtti 30 nap legalacsonyabb ára'},
  ro:{shipping:'Livrare gratuită',placeholder:'Preț în pregătire',lowest_30d:'Cel mai mic preț din cele 30 de zile dinaintea reducerii'},
  sv:{shipping:'Fri frakt',placeholder:'Priset förbereds',lowest_30d:'Lägsta pris under de 30 dagarna före rabatten'},
  da:{shipping:'Gratis fragt',placeholder:'Prisen er under forberedelse',lowest_30d:'Laveste pris i de 30 dage før rabatten'},
  nb:{shipping:'Gratis frakt',placeholder:'Prisen er under forberedelse',lowest_30d:'Laveste pris de siste 30 dagene før rabatten'},
  fi:{shipping:'Ilmainen toimitus',placeholder:'Hinta valmisteilla',lowest_30d:'Alin hinta alennusta edeltäneiden 30 päivän ajalta'},
  en:{shipping:'Free delivery',placeholder:'Price coming soon',lowest_30d:'Lowest price in the 30 days before the discount'},
  lt:{shipping:'Nemokamas pristatymas',placeholder:'Kaina ruošiama',lowest_30d:'Mažiausia kaina per 30 dienų iki nuolaidos'},
  lv:{shipping:'Bezmaksas piegāde',placeholder:'Cena tiek sagatavota',lowest_30d:'Zemākā cena 30 dienās pirms atlaides'},
  et:{shipping:'Tasuta tarne',placeholder:'Hind on ettevalmistamisel',lowest_30d:'Madalaim hind 30 päeva jooksul enne allahindlust'},
  hr:{shipping:'Besplatna dostava',placeholder:'Cijena u pripremi',lowest_30d:'Najniža cijena u 30 dana prije sniženja'},
  sl:{shipping:'Brezplačna dostava',placeholder:'Cena v pripravi',lowest_30d:'Najnižja cena v 30 dneh pred znižanjem'},
};
export const storeLabels=(language:string)=>{const l=STORE_LABELS[language];if(!l)throw new Error(`Brak napisów sklepu dla języka ${language}.`);return l;};
/** Publiczne komunikaty sklepu rynku zagranicznego (POST ./checkout, GET ./offer, brak pliku) w języku TEGO sklepu: bezpieczny tekst dla
 *  klienta obok stabilnego kodu (code) zamiast wewnętrznego wyjątku. Sklepy PL odpowiadają dotychczasowymi komunikatami (bez tej tabeli). */
export type StoreErrorKind='sale_not_ready'|'invalid_quantity'|'invalid_request'|'checkout_unavailable'|'price_unavailable'|'not_found';
export const STORE_ERRORS:Record<string,Record<StoreErrorKind,string>>={
  de:{sale_not_ready:'Der Kauf ist noch nicht verfügbar.',invalid_quantity:'Bitte wähle eine Menge zwischen 1 und 20.',invalid_request:'Der Bestellvorgang konnte nicht gestartet werden. Bitte lade die Seite neu und versuche es erneut.',checkout_unavailable:'Die Kasse ist vorübergehend nicht erreichbar. Bitte versuche es gleich noch einmal.',price_unavailable:'Der Preis ist vorübergehend nicht verfügbar.',not_found:'Seite nicht gefunden.'},
  fr:{sale_not_ready:'L’achat n’est pas encore disponible.',invalid_quantity:'Choisissez une quantité entre 1 et 20.',invalid_request:'Impossible de lancer le paiement. Actualisez la page et réessayez.',checkout_unavailable:'Le paiement est temporairement indisponible. Veuillez réessayer dans un instant.',price_unavailable:'Le prix est temporairement indisponible.',not_found:'Page introuvable.'},
  nl:{sale_not_ready:'Kopen is nog niet mogelijk.',invalid_quantity:'Kies een aantal tussen 1 en 20.',invalid_request:'Het afrekenen kon niet worden gestart. Vernieuw de pagina en probeer het opnieuw.',checkout_unavailable:'Afrekenen is tijdelijk niet beschikbaar. Probeer het zo meteen opnieuw.',price_unavailable:'De prijs is tijdelijk niet beschikbaar.',not_found:'Pagina niet gevonden.'},
  it:{sale_not_ready:'L’acquisto non è ancora disponibile.',invalid_quantity:'Scegli una quantità tra 1 e 20.',invalid_request:'Impossibile avviare il pagamento. Ricarica la pagina e riprova.',checkout_unavailable:'Il pagamento è temporaneamente non disponibile. Riprova tra poco.',price_unavailable:'Il prezzo è temporaneamente non disponibile.',not_found:'Pagina non trovata.'},
  es:{sale_not_ready:'La compra aún no está disponible.',invalid_quantity:'Elige una cantidad entre 1 y 20.',invalid_request:'No se ha podido iniciar el pago. Recarga la página e inténtalo de nuevo.',checkout_unavailable:'El pago no está disponible temporalmente. Inténtalo de nuevo en un momento.',price_unavailable:'El precio no está disponible temporalmente.',not_found:'Página no encontrada.'},
  pt:{sale_not_ready:'A compra ainda não está disponível.',invalid_quantity:'Escolha uma quantidade entre 1 e 20.',invalid_request:'Não foi possível iniciar o pagamento. Atualize a página e tente novamente.',checkout_unavailable:'O pagamento está temporariamente indisponível. Tente novamente dentro de momentos.',price_unavailable:'O preço está temporariamente indisponível.',not_found:'Página não encontrada.'},
  cs:{sale_not_ready:'Nákup zatím není k dispozici.',invalid_quantity:'Zvolte množství od 1 do 20.',invalid_request:'Platbu se nepodařilo zahájit. Obnovte stránku a zkuste to znovu.',checkout_unavailable:'Pokladna je dočasně nedostupná. Zkuste to prosím za chvíli.',price_unavailable:'Cena je dočasně nedostupná.',not_found:'Stránka nenalezena.'},
  sk:{sale_not_ready:'Nákup zatiaľ nie je k dispozícii.',invalid_quantity:'Zvoľte množstvo od 1 do 20.',invalid_request:'Platbu sa nepodarilo spustiť. Obnovte stránku a skúste to znova.',checkout_unavailable:'Pokladňa je dočasne nedostupná. Skúste to prosím o chvíľu.',price_unavailable:'Cena je dočasne nedostupná.',not_found:'Stránka sa nenašla.'},
  hu:{sale_not_ready:'A vásárlás még nem érhető el.',invalid_quantity:'Válasszon 1 és 20 közötti mennyiséget.',invalid_request:'A fizetést nem sikerült elindítani. Frissítse az oldalt, és próbálja újra.',checkout_unavailable:'A pénztár átmenetileg nem érhető el. Kérjük, próbálja újra egy perc múlva.',price_unavailable:'Az ár átmenetileg nem érhető el.',not_found:'Az oldal nem található.'},
  ro:{sale_not_ready:'Achiziția nu este încă disponibilă.',invalid_quantity:'Alegeți o cantitate între 1 și 20.',invalid_request:'Plata nu a putut fi inițiată. Reîncărcați pagina și încercați din nou.',checkout_unavailable:'Plata este temporar indisponibilă. Încercați din nou în câteva momente.',price_unavailable:'Prețul este temporar indisponibil.',not_found:'Pagina nu a fost găsită.'},
  sv:{sale_not_ready:'Köp är inte tillgängligt ännu.',invalid_quantity:'Välj ett antal mellan 1 och 20.',invalid_request:'Det gick inte att starta betalningen. Ladda om sidan och försök igen.',checkout_unavailable:'Kassan är tillfälligt otillgänglig. Försök igen om en stund.',price_unavailable:'Priset är tillfälligt otillgängligt.',not_found:'Sidan hittades inte.'},
  da:{sale_not_ready:'Køb er endnu ikke muligt.',invalid_quantity:'Vælg et antal mellem 1 og 20.',invalid_request:'Betalingen kunne ikke startes. Genindlæs siden, og prøv igen.',checkout_unavailable:'Kassen er midlertidigt utilgængelig. Prøv igen om lidt.',price_unavailable:'Prisen er midlertidigt utilgængelig.',not_found:'Siden blev ikke fundet.'},
  nb:{sale_not_ready:'Kjøp er ikke tilgjengelig ennå.',invalid_quantity:'Velg et antall mellom 1 og 20.',invalid_request:'Betalingen kunne ikke startes. Last inn siden på nytt og prøv igjen.',checkout_unavailable:'Kassen er midlertidig utilgjengelig. Prøv igjen om litt.',price_unavailable:'Prisen er midlertidig utilgjengelig.',not_found:'Siden ble ikke funnet.'},
  fi:{sale_not_ready:'Ostaminen ei ole vielä mahdollista.',invalid_quantity:'Valitse määrä väliltä 1-20.',invalid_request:'Maksua ei voitu aloittaa. Päivitä sivu ja yritä uudelleen.',checkout_unavailable:'Kassa ei ole tilapäisesti käytettävissä. Yritä hetken kuluttua uudelleen.',price_unavailable:'Hinta ei ole tilapäisesti saatavilla.',not_found:'Sivua ei löytynyt.'},
  en:{sale_not_ready:'Purchasing is not available yet.',invalid_quantity:'Choose a quantity between 1 and 20.',invalid_request:'We could not start the checkout. Refresh the page and try again.',checkout_unavailable:'Checkout is temporarily unavailable. Please try again in a moment.',price_unavailable:'The price is temporarily unavailable.',not_found:'Page not found.'},
  lt:{sale_not_ready:'Pirkti kol kas negalima.',invalid_quantity:'Pasirinkite kiekį nuo 1 iki 20.',invalid_request:'Nepavyko pradėti mokėjimo. Atnaujinkite puslapį ir bandykite dar kartą.',checkout_unavailable:'Kasa laikinai nepasiekiama. Bandykite dar kartą po akimirkos.',price_unavailable:'Kaina laikinai nepasiekiama.',not_found:'Puslapis nerastas.'},
  lv:{sale_not_ready:'Pirkšana vēl nav pieejama.',invalid_quantity:'Izvēlieties daudzumu no 1 līdz 20.',invalid_request:'Neizdevās sākt maksājumu. Atsvaidziniet lapu un mēģiniet vēlreiz.',checkout_unavailable:'Kase īslaicīgi nav pieejama. Lūdzu, mēģiniet vēlreiz pēc brīža.',price_unavailable:'Cena īslaicīgi nav pieejama.',not_found:'Lapa nav atrasta.'},
  et:{sale_not_ready:'Ostmine pole veel saadaval.',invalid_quantity:'Valige kogus vahemikus 1-20.',invalid_request:'Makset ei õnnestunud alustada. Värskendage lehte ja proovige uuesti.',checkout_unavailable:'Kassa ei ole ajutiselt saadaval. Proovige hetke pärast uuesti.',price_unavailable:'Hind ei ole ajutiselt saadaval.',not_found:'Lehte ei leitud.'},
  hr:{sale_not_ready:'Kupnja još nije dostupna.',invalid_quantity:'Odaberite količinu od 1 do 20.',invalid_request:'Plaćanje nije moguće pokrenuti. Osvježite stranicu i pokušajte ponovno.',checkout_unavailable:'Blagajna je privremeno nedostupna. Pokušajte ponovno za trenutak.',price_unavailable:'Cijena je privremeno nedostupna.',not_found:'Stranica nije pronađena.'},
  sl:{sale_not_ready:'Nakup še ni na voljo.',invalid_quantity:'Izberite količino od 1 do 20.',invalid_request:'Plačila ni bilo mogoče začeti. Osvežite stran in poskusite znova.',checkout_unavailable:'Blagajna je začasno nedosegljiva. Poskusite znova čez trenutek.',price_unavailable:'Cena je začasno nedosegljiva.',not_found:'Strani ni mogoče najti.'},
};
/** Komunikat dla klienta sklepu w języku sklepu; null tylko dla języka spoza katalogu (wtedy odpowiedź niesie sam kod). */
export const storeError=(language:string,kind:StoreErrorKind)=>STORE_ERRORS[language]?.[kind]??null;

