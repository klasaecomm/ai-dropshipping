import path from 'node:path';
import {baza} from './db';
import {UUID,stripeApi} from './commerce-stripe';
import {purchaseEventId} from './commerce-meta';
// Piksel Meta w przeglądarce sklepu (bez niego Meta dostaje tylko zakup z serwera, bez wyświetleń strony docelowej, i optymalizuje
// na ślepo). Serwer dokłada piksel przy serwowaniu każdej strony HTML
// opublikowanego sklepu na jego domenie, więc mają go wszystkie obecne i przyszłe sklepy bez zmian w paczkach (paczka nadal nie
// może mieć trackerów — privacyCheck). Kandydaci, odbiór (__review), podgląd panelu (__studio) i /s/<build>/live/ zostają bez piksela.
// Zgoda (UE): przed „Akceptuję” nie ma żadnego żądania do Meta ani cookies — zdarzenia czekają w pamięci strony; wybór w localStorage.
// Baner nie zasłania otwartego okna sklepu (na telefonie zasłaniałby w koszyku pole „Akceptuję Regulamin”, bez którego
// „Przejdź do kasy” tylko pokazuje błąd): przy widocznym [aria-modal=true] albo <dialog open> jest ukryty i
// wraca po zamknięciu okna — zmiany stanu okien łapie MutationObserver.
// Zdarzenia: PageView na każdej stronie, ViewContent na stronie produktu (index.html), AddToCart przy dodaniu do koszyka sklepu
// (zdarzenie storecart:add z __cart/store-cart.js), InitiateCheckout przy POST ./checkout (jedna pozycja albo {items} — suma sztuk),
// Purchase na powrocie z kasy (?checkout=success&order_id=…) z eventID „zakup-<zamówienie>” — tym samym co CAPI, więc Meta skleja oba.
// Ścieżka zakupu także z serwera: po zgodzie każde zdarzenie poza Purchase ma własny eventID i idzie równolegle na
// <sklep>/__meta/event (store-meta-events.ts → Conversions API z IP, przeglądarką i _fbp/_fbc); Meta skleja parę po eventID.
export type StorePixelPurchase={event_id:string;value:number;currency:string;quantity:number};
export type StorePixel={pixelId:string;productId:string|null;language:string;page:'product'|'privacy'|'other';purchase:StorePixelPurchase|null;
 /** Adres zdarzeń serwera tej wersji sklepu (ścieżka na domenie sklepu); null — tylko piksel w przeglądarce. */
 events?:string|null};
type ConsentText={label:string;text:string;privacy:string;accept:string;necessary:string;settings:string;heading:string;policy:string;granted:string;denied:string};
// Napisy w języku sklepu (te same języki co STORE_LABELS); „Tylko niezbędne” i „Akceptuję” są równorzędne (ten sam wygląd).
export const CONSENT_TEXT:Record<string,ConsentText>={
 pl:{label:'Pliki cookies',text:'Za Twoją zgodą używamy plików cookies Meta (Facebook), aby mierzyć skuteczność naszych reklam. Wybór możesz w każdej chwili zmienić.',privacy:'Polityka prywatności',accept:'Akceptuję',necessary:'Tylko niezbędne',settings:'Zmień ustawienia cookies',
  heading:'Pliki cookies Meta (piksel)',policy:'Za Twoją zgodą strona ładuje piksel Meta (Meta Platforms Ireland Ltd.), który zapisuje w przeglądarce pliki cookies _fbp i _fbc (do 90 dni) i przekazuje Meta informacje o wyświetleniu strony, rozpoczęciu zakupu i zakupie - do pomiaru i ulepszania naszych reklam. Podstawa: zgoda (art. 6 ust. 1 lit. a RODO); możesz ją w każdej chwili wycofać poniżej, bez wpływu na zgodność z prawem wcześniejszego przetwarzania. Bez zgody piksel się nie ładuje. Po opłaconym zamówieniu serwer sklepu przekazuje Meta także identyfikator kliknięcia reklamy (fbclid), a po zgodzie - identyfikatory z tych plików cookies, żeby połączyć zakup z reklamą.',
  granted:'Zgoda na pliki cookies Meta: udzielona.',denied:'Zgoda na pliki cookies Meta: nieudzielona.'},
 de:{label:'Cookies',text:'Mit deiner Einwilligung verwenden wir Cookies von Meta (Facebook), um den Erfolg unserer Werbung zu messen. Du kannst deine Wahl jederzeit ändern.',privacy:'Datenschutzerklärung',accept:'Akzeptieren',necessary:'Nur notwendige',settings:'Cookie-Einstellungen ändern',
  heading:'Meta-Cookies (Pixel)',policy:'Mit deiner Einwilligung lädt diese Seite das Meta-Pixel (Meta Platforms Ireland Ltd.). Es speichert die Cookies _fbp und _fbc in deinem Browser (bis zu 90 Tage) und übermittelt Meta Seitenaufrufe, Kaufstarts und Käufe, damit wir unsere Werbung messen und verbessern können. Rechtsgrundlage: Einwilligung (Art. 6 Abs. 1 lit. a DSGVO); du kannst sie jederzeit unten widerrufen, ohne dass die Rechtmäßigkeit der bisherigen Verarbeitung berührt wird. Ohne Einwilligung wird das Pixel nicht geladen. Nach einer bezahlten Bestellung übermittelt unser Shop-Server Meta außerdem die Klick-ID der Anzeige (fbclid) und, mit deiner Einwilligung, die Kennungen aus diesen Cookies, um den Kauf der Anzeige zuzuordnen.',
  granted:'Einwilligung in Meta-Cookies: erteilt.',denied:'Einwilligung in Meta-Cookies: nicht erteilt.'},
 fr:{label:'Cookies',text:'Avec votre accord, nous utilisons des cookies de Meta (Facebook) pour mesurer l’efficacité de nos publicités. Vous pouvez modifier votre choix à tout moment.',privacy:'Politique de confidentialité',accept:'J’accepte',necessary:'Uniquement les nécessaires',settings:'Modifier les paramètres des cookies',
  heading:'Cookies Meta (pixel)',policy:'Avec votre accord, ce site charge le pixel Meta (Meta Platforms Ireland Ltd.), qui enregistre les cookies _fbp et _fbc dans votre navigateur (jusqu’à 90 jours) et transmet à Meta les pages vues, les débuts de paiement et les achats afin que nous puissions mesurer et améliorer nos publicités. Base juridique : consentement (art. 6, par. 1, point a) du RGPD) ; vous pouvez le retirer à tout moment ci-dessous, sans remettre en cause la licéité du traitement antérieur. Sans consentement, le pixel n’est pas chargé. Après une commande payée, le serveur de notre boutique transmet aussi à Meta l’identifiant de clic publicitaire (fbclid) et, avec votre accord, les identifiants de ces cookies pour relier l’achat à la publicité.',
  granted:'Consentement aux cookies Meta : donné.',denied:'Consentement aux cookies Meta : refusé.'},
 nl:{label:'Cookies',text:'Met je toestemming gebruiken we cookies van Meta (Facebook) om de effectiviteit van onze advertenties te meten. Je kunt je keuze altijd wijzigen.',privacy:'Privacybeleid',accept:'Accepteren',necessary:'Alleen noodzakelijke',settings:'Cookie-instellingen wijzigen',
  heading:'Meta-cookies (pixel)',policy:'Met je toestemming laadt deze site de Meta-pixel (Meta Platforms Ireland Ltd.). Die slaat de cookies _fbp en _fbc op in je browser (tot 90 dagen) en geeft Meta door welke pagina’s je bekijkt, wanneer je begint met afrekenen en wat je koopt, zodat we onze advertenties kunnen meten en verbeteren. Grondslag: toestemming (art. 6 lid 1 sub a AVG); je kunt die hieronder altijd intrekken, zonder gevolgen voor de rechtmatigheid van eerdere verwerking. Zonder toestemming wordt de pixel niet geladen. Na een betaalde bestelling stuurt onze winkelserver Meta ook de klik-ID van de advertentie (fbclid) en, met je toestemming, de ID’s uit deze cookies om de aankoop aan de advertentie te koppelen.',
  granted:'Toestemming voor Meta-cookies: gegeven.',denied:'Toestemming voor Meta-cookies: niet gegeven.'},
 it:{label:'Cookie',text:'Con il tuo consenso utilizziamo i cookie di Meta (Facebook) per misurare l’efficacia delle nostre pubblicità. Puoi modificare la tua scelta in qualsiasi momento.',privacy:'Informativa sulla privacy',accept:'Accetto',necessary:'Solo necessari',settings:'Modifica le impostazioni dei cookie',
  heading:'Cookie di Meta (pixel)',policy:'Con il tuo consenso questo sito carica il pixel di Meta (Meta Platforms Ireland Ltd.), che salva nel browser i cookie _fbp e _fbc (fino a 90 giorni) e comunica a Meta le pagine visualizzate, l’avvio del pagamento e gli acquisti, così possiamo misurare e migliorare le nostre pubblicità. Base giuridica: consenso (art. 6, par. 1, lett. a) GDPR); puoi revocarlo in qualsiasi momento qui sotto, senza pregiudicare la liceità del trattamento precedente. Senza consenso il pixel non viene caricato. Dopo un ordine pagato, il server del negozio invia a Meta anche l’identificativo del clic sull’annuncio (fbclid) e, con il tuo consenso, gli identificativi di questi cookie per collegare l’acquisto all’annuncio.',
  granted:'Consenso ai cookie Meta: dato.',denied:'Consenso ai cookie Meta: non dato.'},
 es:{label:'Cookies',text:'Con tu consentimiento usamos cookies de Meta (Facebook) para medir la eficacia de nuestros anuncios. Puedes cambiar tu elección en cualquier momento.',privacy:'Política de privacidad',accept:'Acepto',necessary:'Solo las necesarias',settings:'Cambiar la configuración de cookies',
  heading:'Cookies de Meta (píxel)',policy:'Con tu consentimiento, este sitio carga el píxel de Meta (Meta Platforms Ireland Ltd.), que guarda las cookies _fbp y _fbc en tu navegador (hasta 90 días) y comunica a Meta las páginas vistas, el inicio del pago y las compras para que podamos medir y mejorar nuestros anuncios. Base jurídica: consentimiento (art. 6.1.a RGPD); puedes retirarlo en cualquier momento aquí abajo, sin que ello afecte a la licitud del tratamiento anterior. Sin consentimiento, el píxel no se carga. Tras un pedido pagado, el servidor de la tienda también envía a Meta el identificador del clic en el anuncio (fbclid) y, con tu consentimiento, los identificadores de estas cookies para vincular la compra con el anuncio.',
  granted:'Consentimiento para las cookies de Meta: otorgado.',denied:'Consentimiento para las cookies de Meta: no otorgado.'},
 pt:{label:'Cookies',text:'Com o seu consentimento, utilizamos cookies da Meta (Facebook) para medir a eficácia dos nossos anúncios. Pode alterar a sua escolha a qualquer momento.',privacy:'Política de privacidade',accept:'Aceito',necessary:'Apenas os necessários',settings:'Alterar as definições de cookies',
  heading:'Cookies da Meta (píxel)',policy:'Com o seu consentimento, este site carrega o píxel da Meta (Meta Platforms Ireland Ltd.), que guarda os cookies _fbp e _fbc no seu navegador (até 90 dias) e comunica à Meta as páginas vistas, o início do pagamento e as compras, para podermos medir e melhorar os nossos anúncios. Fundamento jurídico: consentimento (art. 6.º, n.º 1, alínea a), do RGPD); pode retirá-lo a qualquer momento abaixo, sem afetar a licitude do tratamento anterior. Sem consentimento, o píxel não é carregado. Após uma encomenda paga, o servidor da loja envia também à Meta o identificador do clique no anúncio (fbclid) e, com o seu consentimento, os identificadores destes cookies para associar a compra ao anúncio.',
  granted:'Consentimento para cookies da Meta: dado.',denied:'Consentimento para cookies da Meta: não dado.'},
 cs:{label:'Cookies',text:'S vaším souhlasem používáme soubory cookie Meta (Facebook) k měření účinnosti naší reklamy. Svou volbu můžete kdykoli změnit.',privacy:'Zásady ochrany osobních údajů',accept:'Přijímám',necessary:'Jen nezbytné',settings:'Změnit nastavení cookies',
  heading:'Soubory cookie Meta (pixel)',policy:'S vaším souhlasem tato stránka načítá pixel Meta (Meta Platforms Ireland Ltd.), který ve vašem prohlížeči ukládá soubory cookie _fbp a _fbc (až 90 dní) a předává společnosti Meta informace o zobrazení stránek, zahájení platby a nákupu, abychom mohli měřit a zlepšovat naši reklamu. Právní základ: souhlas (čl. 6 odst. 1 písm. a) GDPR); můžete jej kdykoli odvolat níže, aniž by tím byla dotčena zákonnost dřívějšího zpracování. Bez souhlasu se pixel nenačte. Po zaplacené objednávce předává server obchodu společnosti Meta také identifikátor kliknutí na reklamu (fbclid) a s vaším souhlasem i identifikátory z těchto souborů cookie, aby propojil nákup s reklamou.',
  granted:'Souhlas s cookies Meta: udělen.',denied:'Souhlas s cookies Meta: neudělen.'},
 sk:{label:'Cookies',text:'S vaším súhlasom používame súbory cookie Meta (Facebook) na meranie účinnosti našej reklamy. Svoju voľbu môžete kedykoľvek zmeniť.',privacy:'Zásady ochrany osobných údajov',accept:'Súhlasím',necessary:'Len nevyhnutné',settings:'Zmeniť nastavenia cookies',
  heading:'Súbory cookie Meta (pixel)',policy:'S vaším súhlasom táto stránka načítava pixel Meta (Meta Platforms Ireland Ltd.), ktorý vo vašom prehliadači ukladá súbory cookie _fbp a _fbc (až 90 dní) a odovzdáva spoločnosti Meta informácie o zobrazení stránok, začatí platby a nákupe, aby sme mohli merať a zlepšovať našu reklamu. Právny základ: súhlas (čl. 6 ods. 1 písm. a) GDPR); môžete ho kedykoľvek odvolať nižšie bez vplyvu na zákonnosť predchádzajúceho spracúvania. Bez súhlasu sa pixel nenačíta. Po zaplatenej objednávke odovzdáva server obchodu spoločnosti Meta aj identifikátor kliknutia na reklamu (fbclid) a s vaším súhlasom aj identifikátory z týchto súborov cookie, aby prepojil nákup s reklamou.',
  granted:'Súhlas s cookies Meta: udelený.',denied:'Súhlas s cookies Meta: neudelený.'},
 hu:{label:'Sütik',text:'Hozzájárulásával a Meta (Facebook) sütijeit használjuk hirdetéseink hatékonyságának méréséhez. Döntését bármikor módosíthatja.',privacy:'Adatvédelmi tájékoztató',accept:'Elfogadom',necessary:'Csak a szükségesek',settings:'Sütibeállítások módosítása',
  heading:'Meta-sütik (pixel)',policy:'Hozzájárulásával ez az oldal betölti a Meta pixelt (Meta Platforms Ireland Ltd.), amely a böngészőjében tárolja a _fbp és _fbc sütiket (legfeljebb 90 napig), és továbbítja a Metának az oldalmegtekintéseket, a fizetés megkezdését és a vásárlásokat, hogy mérni és javítani tudjuk hirdetéseinket. Jogalap: hozzájárulás (GDPR 6. cikk (1) bekezdés a) pont); bármikor visszavonhatja alább, ez nem érinti a korábbi adatkezelés jogszerűségét. Hozzájárulás nélkül a pixel nem töltődik be. Kifizetett rendelés után a bolt szervere a hirdetésre kattintás azonosítóját (fbclid), hozzájárulása esetén pedig ezen sütik azonosítóit is továbbítja a Metának, hogy a vásárlást a hirdetéshez kapcsolja.',
  granted:'Hozzájárulás a Meta-sütikhez: megadva.',denied:'Hozzájárulás a Meta-sütikhez: nincs megadva.'},
 ro:{label:'Cookie-uri',text:'Cu acordul dumneavoastră, folosim cookie-uri Meta (Facebook) pentru a măsura eficiența reclamelor noastre. Vă puteți schimba alegerea oricând.',privacy:'Politica de confidențialitate',accept:'Accept',necessary:'Doar cele necesare',settings:'Modificați setările cookie',
  heading:'Cookie-uri Meta (pixel)',policy:'Cu acordul dumneavoastră, acest site încarcă pixelul Meta (Meta Platforms Ireland Ltd.), care salvează în browser cookie-urile _fbp și _fbc (până la 90 de zile) și transmite către Meta paginile vizualizate, inițierea plății și achizițiile, ca să putem măsura și îmbunătăți reclamele noastre. Temei juridic: consimțământul (art. 6 alin. (1) lit. a) din GDPR); îl puteți retrage oricând mai jos, fără a afecta legalitatea prelucrării anterioare. Fără consimțământ, pixelul nu se încarcă. După o comandă plătită, serverul magazinului transmite către Meta și identificatorul clicului pe reclamă (fbclid) și, cu acordul dumneavoastră, identificatorii din aceste cookie-uri, pentru a asocia achiziția cu reclama.',
  granted:'Acord pentru cookie-urile Meta: acordat.',denied:'Acord pentru cookie-urile Meta: neacordat.'},
 sv:{label:'Cookies',text:'Med ditt samtycke använder vi cookies från Meta (Facebook) för att mäta hur väl våra annonser fungerar. Du kan ändra ditt val när som helst.',privacy:'Integritetspolicy',accept:'Jag godkänner',necessary:'Endast nödvändiga',settings:'Ändra cookieinställningar',
  heading:'Meta-cookies (pixel)',policy:'Med ditt samtycke laddar webbplatsen Meta-pixeln (Meta Platforms Ireland Ltd.), som sparar cookies _fbp och _fbc i din webbläsare (upp till 90 dagar) och skickar sidvisningar, påbörjade betalningar och köp till Meta så att vi kan mäta och förbättra våra annonser. Rättslig grund: samtycke (artikel 6.1 a i GDPR); du kan när som helst återkalla det nedan utan att det påverkar lagligheten i tidigare behandling. Utan samtycke laddas pixeln inte. Efter en betald beställning skickar butikens server även annonsens klick-id (fbclid) till Meta och, med ditt samtycke, id:na från dessa cookies för att koppla köpet till annonsen.',
  granted:'Samtycke till Meta-cookies: givet.',denied:'Samtycke till Meta-cookies: inte givet.'},
 da:{label:'Cookies',text:'Med dit samtykke bruger vi cookies fra Meta (Facebook) til at måle effekten af vores annoncer. Du kan til enhver tid ændre dit valg.',privacy:'Privatlivspolitik',accept:'Jeg accepterer',necessary:'Kun nødvendige',settings:'Skift cookieindstillinger',
  heading:'Meta-cookies (pixel)',policy:'Med dit samtykke indlæser siden Meta-pixlen (Meta Platforms Ireland Ltd.), som gemmer cookies _fbp og _fbc i din browser (op til 90 dage) og sender sidevisninger, påbegyndte betalinger og køb til Meta, så vi kan måle og forbedre vores annoncer. Retsgrundlag: samtykke (artikel 6, stk. 1, litra a, i GDPR); du kan til enhver tid trække det tilbage nedenfor uden at påvirke lovligheden af tidligere behandling. Uden samtykke indlæses pixlen ikke. Efter en betalt ordre sender butikkens server også annoncens klik-id (fbclid) til Meta og, med dit samtykke, id’erne fra disse cookies for at knytte købet til annoncen.',
  granted:'Samtykke til Meta-cookies: givet.',denied:'Samtykke til Meta-cookies: ikke givet.'},
 nb:{label:'Informasjonskapsler',text:'Med ditt samtykke bruker vi informasjonskapsler fra Meta (Facebook) for å måle effekten av annonsene våre. Du kan når som helst endre valget ditt.',privacy:'Personvernerklæring',accept:'Jeg godtar',necessary:'Bare nødvendige',settings:'Endre innstillinger for informasjonskapsler',
  heading:'Meta-informasjonskapsler (piksel)',policy:'Med ditt samtykke laster nettstedet Meta-pikselen (Meta Platforms Ireland Ltd.), som lagrer informasjonskapslene _fbp og _fbc i nettleseren din (opptil 90 dager) og sender sidevisninger, påbegynte betalinger og kjøp til Meta, slik at vi kan måle og forbedre annonsene våre. Rettslig grunnlag: samtykke (personvernforordningen artikkel 6 nr. 1 bokstav a); du kan når som helst trekke det tilbake nedenfor uten at det påvirker lovligheten av tidligere behandling. Uten samtykke lastes ikke pikselen. Etter en betalt bestilling sender butikkens server også annonsens klikk-ID (fbclid) til Meta og, med ditt samtykke, ID-ene fra disse informasjonskapslene for å knytte kjøpet til annonsen.',
  granted:'Samtykke til Meta-informasjonskapsler: gitt.',denied:'Samtykke til Meta-informasjonskapsler: ikke gitt.'},
 fi:{label:'Evästeet',text:'Suostumuksellasi käytämme Metan (Facebook) evästeitä mainostemme tehokkuuden mittaamiseen. Voit muuttaa valintaasi milloin tahansa.',privacy:'Tietosuojaseloste',accept:'Hyväksyn',necessary:'Vain välttämättömät',settings:'Muuta evästeasetuksia',
  heading:'Metan evästeet (pikseli)',policy:'Suostumuksellasi sivusto lataa Metan pikselin (Meta Platforms Ireland Ltd.), joka tallentaa selaimeesi evästeet _fbp ja _fbc (enintään 90 päiväksi) ja välittää Metalle tiedot sivujen katseluista, maksun aloituksista ja ostoista, jotta voimme mitata ja parantaa mainontaamme. Oikeusperuste: suostumus (tietosuoja-asetuksen 6 artiklan 1 kohdan a alakohta); voit perua sen milloin tahansa alla vaikuttamatta aiemman käsittelyn lainmukaisuuteen. Ilman suostumusta pikseliä ei ladata. Maksetun tilauksen jälkeen kaupan palvelin välittää Metalle myös mainoksen klikkaustunnisteen (fbclid) ja suostumuksellasi näiden evästeiden tunnisteet ostoksen yhdistämiseksi mainokseen.',
  granted:'Suostumus Metan evästeisiin: annettu.',denied:'Suostumus Metan evästeisiin: ei annettu.'},
 en:{label:'Cookies',text:'With your consent, we use Meta (Facebook) cookies to measure how well our ads work. You can change your choice at any time.',privacy:'Privacy policy',accept:'Accept',necessary:'Necessary only',settings:'Change cookie settings',
  heading:'Meta cookies (pixel)',policy:'With your consent, this site loads the Meta pixel (Meta Platforms Ireland Ltd.), which stores the _fbp and _fbc cookies in your browser (up to 90 days) and tells Meta about page views, checkout starts and purchases so we can measure and improve our ads. Legal basis: consent (Art. 6(1)(a) GDPR); you can withdraw it at any time below without affecting the lawfulness of earlier processing. Without consent, the pixel does not load. After a paid order, our store server also sends Meta the ad click ID (fbclid) and, with your consent, the identifiers from these cookies to link the purchase to the ad.',
  granted:'Consent to Meta cookies: given.',denied:'Consent to Meta cookies: not given.'},
 lt:{label:'Slapukai',text:'Jums sutikus, naudojame „Meta“ (Facebook) slapukus mūsų reklamos veiksmingumui matuoti. Savo pasirinkimą galite bet kada pakeisti.',privacy:'Privatumo politika',accept:'Sutinku',necessary:'Tik būtini',settings:'Keisti slapukų nustatymus',
  heading:'„Meta“ slapukai (pikselis)',policy:'Jums sutikus, ši svetainė įkelia „Meta“ pikselį („Meta Platforms Ireland Ltd.“), kuris jūsų naršyklėje išsaugo slapukus _fbp ir _fbc (iki 90 dienų) ir perduoda „Meta“ informaciją apie peržiūrėtus puslapius, pradėtą mokėjimą ir pirkimus, kad galėtume matuoti ir gerinti savo reklamą. Teisinis pagrindas: sutikimas (BDAR 6 straipsnio 1 dalies a punktas); galite bet kada jį atšaukti žemiau, tai neturės įtakos ankstesnio tvarkymo teisėtumui. Be sutikimo pikselis neįkeliamas. Po apmokėto užsakymo parduotuvės serveris „Meta“ taip pat perduoda reklamos paspaudimo identifikatorių (fbclid), o jums sutikus - ir šių slapukų identifikatorius, kad pirkimą susietų su reklama.',
  granted:'Sutikimas dėl „Meta“ slapukų: duotas.',denied:'Sutikimas dėl „Meta“ slapukų: neduotas.'},
 lv:{label:'Sīkdatnes',text:'Ar jūsu piekrišanu mēs izmantojam Meta (Facebook) sīkdatnes, lai novērtētu mūsu reklāmu efektivitāti. Savu izvēli varat mainīt jebkurā laikā.',privacy:'Privātuma politika',accept:'Piekrītu',necessary:'Tikai nepieciešamās',settings:'Mainīt sīkdatņu iestatījumus',
  heading:'Meta sīkdatnes (pikselis)',policy:'Ar jūsu piekrišanu šī vietne ielādē Meta pikseli (Meta Platforms Ireland Ltd.), kas jūsu pārlūkā saglabā sīkdatnes _fbp un _fbc (līdz 90 dienām) un nodod Meta informāciju par lapu skatījumiem, maksājuma sākšanu un pirkumiem, lai mēs varētu mērīt un uzlabot savas reklāmas. Juridiskais pamats: piekrišana (VDAR 6. panta 1. punkta a) apakšpunkts); varat to jebkurā laikā atsaukt zemāk, neietekmējot iepriekšējās apstrādes likumību. Bez piekrišanas pikselis netiek ielādēts. Pēc apmaksāta pasūtījuma veikala serveris nodod Meta arī reklāmas klikšķa identifikatoru (fbclid) un, ar jūsu piekrišanu, šo sīkdatņu identifikatorus, lai pirkumu sasaistītu ar reklāmu.',
  granted:'Piekrišana Meta sīkdatnēm: dota.',denied:'Piekrišana Meta sīkdatnēm: nav dota.'},
 et:{label:'Küpsised',text:'Teie nõusolekul kasutame Meta (Facebook) küpsiseid, et mõõta meie reklaamide tõhusust. Oma valikut saate igal ajal muuta.',privacy:'Privaatsuspoliitika',accept:'Nõustun',necessary:'Ainult vajalikud',settings:'Muuda küpsiste seadeid',
  heading:'Meta küpsised (piksel)',policy:'Teie nõusolekul laadib see sait Meta piksli (Meta Platforms Ireland Ltd.), mis salvestab teie brauserisse küpsised _fbp ja _fbc (kuni 90 päeva) ning edastab Metale andmed lehevaatamiste, makse alustamise ja ostude kohta, et saaksime oma reklaame mõõta ja parandada. Õiguslik alus: nõusolek (isikuandmete kaitse üldmääruse artikli 6 lõike 1 punkt a); saate selle igal ajal allpool tagasi võtta, ilma et see mõjutaks varasema töötlemise seaduslikkust. Nõusolekuta pikslit ei laadita. Pärast makstud tellimust edastab poe server Metale ka reklaamiklõpsu tunnuse (fbclid) ning teie nõusolekul nende küpsiste tunnused, et siduda ost reklaamiga.',
  granted:'Nõusolek Meta küpsistele: antud.',denied:'Nõusolek Meta küpsistele: andmata.'},
 hr:{label:'Kolačići',text:'Uz vašu privolu koristimo kolačiće tvrtke Meta (Facebook) za mjerenje učinkovitosti naših oglasa. Svoj izbor možete promijeniti u bilo kojem trenutku.',privacy:'Pravila privatnosti',accept:'Prihvaćam',necessary:'Samo nužni',settings:'Promijeni postavke kolačića',
  heading:'Meta kolačići (piksel)',policy:'Uz vašu privolu ova stranica učitava Meta piksel (Meta Platforms Ireland Ltd.), koji u vašem pregledniku sprema kolačiće _fbp i _fbc (do 90 dana) i tvrtki Meta prosljeđuje podatke o pregledima stranica, početku plaćanja i kupnjama kako bismo mogli mjeriti i poboljšavati svoje oglase. Pravna osnova: privola (članak 6. stavak 1. točka (a) Opće uredbe o zaštiti podataka); možete je u bilo kojem trenutku povući u nastavku, bez utjecaja na zakonitost ranije obrade. Bez privole piksel se ne učitava. Nakon plaćene narudžbe poslužitelj trgovine tvrtki Meta prosljeđuje i identifikator klika na oglas (fbclid) te, uz vašu privolu, identifikatore iz tih kolačića kako bi kupnju povezao s oglasom.',
  granted:'Privola za Meta kolačiće: dana.',denied:'Privola za Meta kolačiće: nije dana.'},
 sl:{label:'Piškotki',text:'Z vašim soglasjem uporabljamo piškotke Meta (Facebook) za merjenje učinkovitosti naših oglasov. Svojo izbiro lahko kadar koli spremenite.',privacy:'Politika zasebnosti',accept:'Sprejmem',necessary:'Samo nujni',settings:'Spremeni nastavitve piškotkov',
  heading:'Piškotki Meta (piksel)',policy:'Z vašim soglasjem ta stran naloži piksel Meta (Meta Platforms Ireland Ltd.), ki v vašem brskalniku shrani piškotka _fbp in _fbc (do 90 dni) in družbi Meta posreduje podatke o ogledih strani, začetku plačila in nakupih, da lahko merimo in izboljšujemo svoje oglase. Pravna podlaga: privolitev (člen 6(1)(a) Splošne uredbe o varstvu podatkov); kadar koli jo lahko prekličete spodaj, kar ne vpliva na zakonitost prejšnje obdelave. Brez soglasja se piksel ne naloži. Po plačanem naročilu strežnik trgovine družbi Meta posreduje tudi identifikator klika na oglas (fbclid) in z vašim soglasjem identifikatorja iz teh piškotkov, da nakup poveže z oglasom.',
  granted:'Soglasje za piškotke Meta: dano.',denied:'Soglasje za piškotke Meta: ni dano.'},
};
const PIXEL_ID=/^\d{5,20}$/;
// Hosty piksela dopisywane do CSP wyłącznie stron z pikselem; przed zgodą skrypt i tak nie wysyła do nich niczego.
export const META_PIXEL_SOURCES:Record<string,string[]>={'script-src':['https://connect.facebook.net'],'img-src':['https://www.facebook.com'],'connect-src':['https://www.facebook.com','https://connect.facebook.net']};
export function withMetaPixelCsp(csp:string){
 const parts=csp.split(';').map(s=>s.trim()).filter(Boolean);
 for(const [name,hosts] of Object.entries(META_PIXEL_SOURCES)){
  const i=parts.findIndex(p=>p.split(/\s+/)[0]===name);
  if(i<0)parts.push(`${name} 'self' ${hosts.join(' ')}`);else{const have=parts[i].split(/\s+/);parts[i]=[...have,...hosts.filter(h=>!have.includes(h))].join(' ');}
 }
 return parts.join('; ');
}
/** Zakup w przeglądarce tylko po potwierdzonej płatności live (samo wejście na ?checkout=success&order_id=…
 *  wysyłało Purchase dla nieopłaconego zamówienia i fałszowało wyniki kampanii). Dowód: płatność live przyjęta przez webhook
 *  (store_payments, jak zakup w CAPI), a gdy klient wraca z kasy szybciej niż webhook — sesja Stripe live tego zamówienia odczytana
 *  z API: opłacona, z kwotą i walutą zamówienia. Wartość to kwota zapłacona, ta sama co w CAPI. Błąd odczytu = brak zakupu w przeglądarce
 *  (serwer i tak wyśle go do Meta po webhooku, z tym samym eventID). */
async function paidPurchase(o:any):Promise<{amount:number;currency:string}|null>{
 if(o.paid_amount!=null)return {amount:Number(o.paid_amount),currency:String(o.paid_currency)};
 const sid=String(o.stripe_checkout_session_id??'');
 if(o.paid_at||!sid.startsWith('cs_live_'))return null;
 try{
  const s:any=await stripeApi('live',`checkout/sessions/${encodeURIComponent(sid)}`,{timeoutMs:3000});
  if(s?.id===sid&&s.livemode!==false&&s.payment_status==='paid'&&Number(s.amount_total)===Number(o.total_amount)&&String(s.currency??'').toLowerCase()===String(o.currency).toLowerCase())
   return {amount:Number(s.amount_total),currency:String(s.currency)};
 }catch(e){console.error('[store-pixel] sesja Stripe',o.id,e instanceof Error?e.message:e);}
 return null;
}
/** Piksel strony opublikowanego sklepu: piksel i produkt ze sklepu live budowy; zakup tylko dla opłaconego zamówienia tego sklepu z ostatnich 2 dni. */
export async function storePixelFor(buildId:string,relative:string,url:URL,language:string,events:string|null=null):Promise<StorePixel|null>{
 const s=(await baza().query('SELECT s.id,s.meta_piksel_id,s.product_id FROM autonomous_store_builds b JOIN stores s ON s.id=b.live_store_id WHERE b.build_id=$1',[buildId])).rows[0];
 const pixelId=String(s?.meta_piksel_id??'').trim();if(!PIXEL_ID.test(pixelId))return null;
 const page=relative==='index.html'?'product':path.posix.basename(relative)==='privacy.html'?'privacy':'other';
 const orderId=url.searchParams.get('order_id')??'';let purchase:StorePixelPurchase|null=null;
 if(page==='product'&&url.searchParams.get('checkout')==='success'&&UUID.test(orderId)){
  const o=(await baza().query(`SELECT o.id,o.total_amount,o.currency,o.quantity,o.paid_at,o.stripe_checkout_session_id,p.amount AS paid_amount,p.currency AS paid_currency
   FROM store_orders o LEFT JOIN LATERAL (SELECT amount,currency FROM store_payments WHERE store_order_id=o.id AND livemode IS TRUE AND status IN ('paid','partially_refunded') ORDER BY created_at DESC LIMIT 1) p ON true
   WHERE o.id=$1 AND o.store_id=$2 AND o.status<>'checkout_failed' AND o.created_at>now()-interval '2 days'`,[orderId,s.id])).rows[0];
  const paid=o?await paidPurchase(o):null;
  if(paid)purchase={event_id:purchaseEventId(o.id),value:Math.round(paid.amount)/100,currency:paid.currency.toUpperCase(),quantity:Number(o.quantity)||1};
 }
 return {pixelId,productId:s.product_id??null,language:CONSENT_TEXT[language]?language:'en',page,purchase,events};
}
// Skrypt w przeglądarce (bez ukośników wstecznych i ${}, bo żyje w szablonie). Kolejka zdarzeń do zgody; po „Akceptuję” standardowy
// kod bazowy Meta (fbevents.js) i wysłanie kolejki. fetch/XHR: POST ./checkout → InitiateCheckout i nagłówki x-meta-fbp/x-meta-fbc
// (Worker domeny usuwa cookies z żądań, więc serwer dostaje identyfikatory tylko tak), GET ./offer → cena do ViewContent.
// Baner w shadow DOM (style sklepu go nie zmieniają); stoi na dole, a gdy pod nim jest przypięty pasek z przyciskiem (np. „Kup teraz”),
// przesuwa się nad niego. Ponowne otwarcie: blok na privacy.html, [data-cookie-settings], link #cookies.
const CLIENT=`(function(C){
var w=window,d=document,K='store-consent-v1',T=C.text,CTA='a,button,[role=button],input,select';
if(w.__storePixel)return;w.__storePixel=true;
function get(k){try{return w.localStorage.getItem(k)}catch(e){return null}}
function put(k,v){try{w.localStorage.setItem(k,v)}catch(e){}}
var state=get(K);if(state!=='granted'&&state!=='denied')state=null;
var queue=[],loaded=false,offer=null,viewed=false,P=C.product?{content_ids:[C.product],content_type:'product'}:{},f=w.fetch;
var SERVER={PageView:'pv',ViewContent:'vc',AddToCart:'atc',InitiateCheckout:'ic'};
function rid(n){var r='';try{var b=new Uint8Array(12);w.crypto.getRandomValues(b);for(var i=0;i<b.length;i++)r+=('0'+b[i].toString(16)).slice(-2)}catch(e){r=Math.random().toString(16).slice(2)+Date.now().toString(16)}return (SERVER[n]||'ev')+'-'+r}
function mirror(a){if(!C.events||typeof f!=='function')return;var n=0;
 (function go(){if(state!=='granted')return;if(!cookie('_fbp')&&n++<6){setTimeout(go,500);return}
  var b={name:a[1],event_id:a[3].eventID,url:location.href,data:a[2]},p=cookie('_fbp'),c=cookie('_fbc');if(p)b.fbp=p;if(c)b.fbc=c;
  try{var r=f.call(w,C.events,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b),keepalive:true,credentials:'omit'});if(r&&r.catch)r.catch(function(){})}catch(e){}})()}
function send(a){if(a[1]==='Purchase'){var k='store-pixel-'+a[3].eventID;if(get(k))return;put(k,'1')}w.fbq.apply(w,a);if(SERVER[a[1]])mirror(a)}
function track(name,data,id){var a=['track',name,data||{},{eventID:id||rid(name)}];if(loaded)send(a);else queue.push(a)}
function load(){if(loaded)return;loaded=true;
 if(!w.fbq){var n=w.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!w._fbq)w._fbq=n;n.push=n;n.loaded=true;n.version='2.0';n.queue=[];
  var t=d.createElement('script');t.async=true;t.src='https://connect.facebook.net/en_US/fbevents.js';(d.head||d.documentElement).appendChild(t)}
 w.fbq('init',C.pixel);queue.splice(0).forEach(send)}
function cookie(name){var all=d.cookie?d.cookie.split('; '):[];for(var i=0;i<all.length;i++){var p=all[i].indexOf('=');if(p>0&&all[i].slice(0,p)===name)return decodeURIComponent(all[i].slice(p+1))}return ''}
function clearIds(){var h=location.hostname.split('.');['_fbp','_fbc'].forEach(function(n){d.cookie=n+'=; Max-Age=0; path=/';for(var i=0;i<h.length-1;i++)d.cookie=n+'=; Max-Age=0; path=/; domain=.'+h.slice(i).join('.')})}
function ids(){var out=[];if(state==='granted'){var p=cookie('_fbp'),c=cookie('_fbc');if(p)out.push(['x-meta-fbp',p]);if(c)out.push(['x-meta-fbc',c])}return out}
function view(){if(viewed||C.page!=='product'||C.purchase)return;viewed=true;track('ViewContent',Object.assign({},P,offer||{}))}
function seen(o){if(o&&typeof o.price==='number'&&o.price>0&&typeof o.currency==='string'){offer={value:Math.round(o.price)/100,currency:o.currency.toUpperCase()};view()}}
function kind(u,m){try{var x=new URL(u,location.href);if(x.origin!==location.origin)return '';if(m==='POST'&&x.pathname.slice(-9)==='/checkout')return 'checkout';if(m==='GET'&&x.pathname.slice(-6)==='/offer')return 'offer'}catch(e){}return ''}
function started(body,key){var n=1;try{var b=typeof body==='string'?JSON.parse(body):null;
 if(b&&Array.isArray(b.items)){n=0;b.items.forEach(function(i){var q=i&&Math.floor(i.quantity)===i.quantity&&i.quantity>=1&&i.quantity<=20?i.quantity:0;n+=q});if(n<1)n=1}
 else if(b&&Math.floor(b.quantity)===b.quantity&&b.quantity>=1&&b.quantity<=20)n=b.quantity}catch(e){}
 track('InitiateCheckout',Object.assign({},P,{num_items:n},offer?{value:Math.round(offer.value*n*100)/100,currency:offer.currency}:{}),key?'ic-'+key:null)}
function added(e){var x=e&&e.detail,n=x&&Math.floor(x.quantity)===x.quantity&&x.quantity>=1?x.quantity:1;
 track('AddToCart',Object.assign({},P,{num_items:n},offer?{value:Math.round(offer.value*n*100)/100,currency:offer.currency}:{}))}
w.addEventListener('storecart:add',added);
track('PageView');
if(C.page==='product'&&!C.purchase)setTimeout(view,4000);
if(C.purchase){var q=C.purchase;track('Purchase',Object.assign({},P,{value:q.value,currency:q.currency,num_items:q.quantity},C.product?{contents:[{id:C.product,quantity:q.quantity}]}:{}),q.event_id)}
if(typeof f==='function')w.fetch=function(input,init){var k='';
 try{var req=typeof Request==='function'&&input instanceof Request,m=String((init&&init.method)||(req?input.method:'GET')).toUpperCase();k=kind(req?input.url:String(input),m);
  if(k==='checkout'){var h=new Headers((init&&init.headers)||(req?input.headers:undefined)),x=ids();started(init&&init.body,h.get('idempotency-key'));
   if(!req&&x.length){x.forEach(function(e){h.set(e[0],e[1])});init=Object.assign({},init,{headers:h})}}}catch(e){}
 var r=f.call(w,input,init);
 if(k==='offer'&&r&&r.then)r.then(function(res){if(res&&res.ok)res.clone().json().then(seen,function(){})},function(){});
 return r};
var X=w.XMLHttpRequest&&w.XMLHttpRequest.prototype;
if(X){var xo=X.open,xs=X.send,xh=X.setRequestHeader;
 X.open=function(m,u){try{this.__storePixel=kind(String(u),String(m).toUpperCase());this.__storeKey=null}catch(e){}return xo.apply(this,arguments)};
 X.setRequestHeader=function(n,v){try{if(String(n).toLowerCase()==='idempotency-key')this.__storeKey=v}catch(e){}return xh.apply(this,arguments)};
 X.send=function(body){var s=this;try{if(s.__storePixel==='checkout'){started(body,s.__storeKey);ids().forEach(function(e){xh.call(s,e[0],e[1])})}
  if(s.__storePixel==='offer')s.addEventListener('load',function(){try{if(s.status>=200&&s.status<300)seen(JSON.parse(s.responseText))}catch(e){}})}catch(e){}return xs.apply(this,arguments)}}
var FONT='system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';
var BOX=':host{all:initial}.box{position:fixed;z-index:2147483600;left:12px;right:12px;bottom:12px;box-sizing:border-box;max-width:440px;margin:0;padding:14px 16px;background:#fff;color:#1d1d1f;border:1px solid rgba(0,0,0,.16);border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.18);font:14px/1.45 '+FONT+';text-align:left}.box[hidden]{display:none}p{margin:0 0 12px}a{color:inherit;text-decoration:underline}.row{display:flex;gap:8px;flex-wrap:wrap}button{flex:1 1 140px;min-height:44px;margin:0;padding:10px 14px;border:1px solid #1d1d1f;border-radius:8px;background:#1d1d1f;color:#fff;font:600 14px/1.2 '+FONT+';cursor:pointer}button:hover{background:#3a3a3c}a:focus-visible,button:focus-visible{outline:3px solid #2563eb;outline-offset:2px}@media (min-width:640px){.box{left:16px;right:auto;bottom:16px}}';
var PANEL=':host{all:initial;display:block}section{box-sizing:border-box;max-width:720px;margin:32px auto;padding:20px;background:#fff;color:#1d1d1f;border:1px solid rgba(0,0,0,.16);border-radius:12px;font:15px/1.5 '+FONT+';text-align:left}h2{margin:0 0 8px;font:600 17px/1.3 '+FONT+'}p{margin:0 0 12px}button{min-height:44px;padding:10px 16px;border:1px solid #1d1d1f;border-radius:8px;background:#1d1d1f;color:#fff;font:600 14px/1.2 '+FONT+';cursor:pointer}button:focus-visible{outline:3px solid #2563eb;outline-offset:2px}';
function el(tag,attrs,text){var e=d.createElement(tag);for(var a in attrs)e.setAttribute(a,attrs[a]);if(text)e.textContent=text;return e}
var host=null,box=null,line=null,timer=0,settle=0;
function later(){if(!timer)timer=setTimeout(function(){timer=0;place()},250);clearTimeout(settle);settle=setTimeout(place,700)}
function bar(n){for(var i=0;n&&n!==d.body&&n!==d.documentElement&&i<15;n=n.parentElement,i++){var pos=getComputedStyle(n).position;if(pos==='fixed'||pos==='sticky'){var r=n.getBoundingClientRect();return r.height<innerHeight*0.4&&(n.matches(CTA)||n.querySelector(CTA))?r:null}}return null}
function modal(){var m=d.querySelectorAll('[aria-modal="true"],dialog[open]'),i,e,cs;for(i=0;i<m.length;i++){e=m[i];if(e.closest('[hidden]'))continue;cs=getComputedStyle(e);if(cs.display!=='none'&&cs.visibility!=='hidden')return true}return false}
function place(){if(!box||box.hidden)return;var open=modal();box.style.visibility=open?'hidden':'';if(open)return;box.style.top='';box.style.bottom='';
 var r=box.getBoundingClientRect(),top=Infinity,memo=new Map(),x,y,i,s,e,b;if(!d.elementsFromPoint)return;
 for(y=r.top+4;y<r.bottom;y+=18)for(x=r.left+8;x<r.right;x+=60){s=d.elementsFromPoint(x,y);for(i=0;i<s.length;i++){e=s[i];if(e===host)continue;if(!memo.has(e))memo.set(e,bar(e));b=memo.get(e);if(b&&b.top<top)top=b.top}}
 if(top===Infinity)return;
 if(top-r.height-20>0)box.style.bottom=(innerHeight-top+8)+'px';else{box.style.top='12px';box.style.bottom='auto'}}
function show(){if(!d.body)return;
 if(!host){host=el('store-consent',{lang:C.lang,'data-store-consent':''});host.style.cssText='all:initial !important';var root=host.attachShadow({mode:'open'});
  box=el('div',{'class':'box',role:'region','aria-label':T.label});var p=el('p',{},T.text+' ');p.appendChild(el('a',{href:'privacy.html'},T.privacy));
  var row=el('div',{'class':'row'});row.appendChild(el('button',{type:'button','data-v':'denied'},T.necessary));row.appendChild(el('button',{type:'button','data-v':'granted'},T.accept));
  box.appendChild(p);box.appendChild(row);root.appendChild(el('style',{},BOX));root.appendChild(box);
  root.addEventListener('click',function(e){var b=e.target&&e.target.closest?e.target.closest('button[data-v]'):null;if(b)decide(b.getAttribute('data-v'))});
  d.body.appendChild(host);w.addEventListener('scroll',later,{passive:true});w.addEventListener('resize',later);
  if(w.MutationObserver)new MutationObserver(later).observe(d.body,{subtree:true,attributes:true,attributeFilter:['hidden','open','aria-modal','class','style']})}
 box.hidden=false;place();setTimeout(place,1200);setTimeout(place,3000)}
function status(){if(line)line.textContent=state==='granted'?T.granted:T.denied}
function decide(v){state=v;put(K,v);if(box)box.hidden=true;try{w.dispatchEvent(new CustomEvent('store:consent',{detail:v}))}catch(e){}
 if(v==='granted'){if(loaded)w.fbq('consent','grant');else load()}else{if(loaded)w.fbq('consent','revoke');clearIds()}
 status()}
function settings(){var s=el('store-consent-settings',{lang:C.lang,'data-store-consent-settings':''});s.style.cssText='all:initial !important;display:block !important';
 var root=s.attachShadow({mode:'open'}),sec=el('section'),b=el('button',{type:'button'},T.settings);line=el('p');
 sec.appendChild(el('h2',{},T.heading));sec.appendChild(el('p',{},T.policy));sec.appendChild(line);sec.appendChild(b);b.addEventListener('click',show);
 root.appendChild(el('style',{},PANEL));root.appendChild(sec);status();
 var foot=d.querySelector('footer');if(foot&&foot.parentNode)foot.parentNode.insertBefore(s,foot);else d.body.appendChild(s)}
if(state==='granted')load();
function boot(){if(!state)show();if(C.page==='privacy')settings();
 d.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('[data-cookie-settings],a[href$="#cookies"]'):null;if(a){e.preventDefault();show()}});
 if(location.hash==='#cookies')show();w.addEventListener('hashchange',function(){if(location.hash==='#cookies')show()})}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',boot);else boot();
})`;
export function storePixelTag(p:StorePixel){
 const config={pixel:p.pixelId,product:p.productId,page:p.page,purchase:p.purchase,lang:p.language,text:CONSENT_TEXT[p.language]??CONSENT_TEXT.en,events:p.events??null};
 const json=JSON.stringify(config).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
 return `<script data-store-pixel>${CLIENT}(${json});</script>`;
}
/** Skrypt na początku <head> (po meta charset), przed skryptami paczki — owija fetch zanim strona zapyta ./offer czy ./checkout. */
export function withStorePixel(html:Buffer,pixel:StorePixel){
 const text=html.toString('utf8'),script=text.search(/<script\b/i),charset=/<meta\b[^>]*charset[^>]*>/i.exec(text);
 const open=charset&&(script<0||charset.index<script)?charset:/<head\b[^>]*>/i.exec(text)??/<html\b[^>]*>/i.exec(text),at=open?open.index+open[0].length:0;
 return Buffer.from(text.slice(0,at)+storePixelTag(pixel)+text.slice(at),'utf8');
}
