// Maile zamówień w języku konkretnego zamówienia. Język pochodzi z zamówienia
// (store_orders.metadata.locale zapisane przy checkoutcie), nie z bieżącego ustawienia panelu. Zamówienia
// sklepów sprzed rynków zachowują dotychczasowy polski szablon (commerce-emails.ts) bajt w bajt. Treść opisuje faktyczny stan:
// po płatności zamówienie idzie do realizacji u dostawcy — bez obietnicy, że paczka już jest w drodze. Szablon ma każdy język
// profili rynków (shared/markets.ts; test commerce-email-i18n.test.ts pilnuje całego katalogu). Obce maile nie obiecują terminu
// odpowiedzi obsługi (brak procedury obsługi klienta w obcych językach). promise to stała zasada dostawy sklepu (delivery-rule.ts)
// w języku rynku — ten sam zapis, który strona i regulamin wersji językowej podają klientowi; dłuższy termin kraju
// to ten sam zapis z liczbą dni oferty (deliveryPromiseFor).
export type EmailStrings={
  hello:(name:string)=>string;helloAnon:string;
  confirmSubject:(n:string)=>string;confirmIntro:(n:string)=>string;
  trackingLater:string;promise:string;questions:string;
  delivery:string;free:string;total:string;deliveryAddress:string;
  trackingSubject:(n:string)=>string;trackingIntro:(n:string)=>string;trackingNumber:string;track:string;trackingAddress:string;trackingNote:string;
  /** Prawo odstąpienia w potwierdzeniu (trwały nośnik) i nazwy linków do regulaminu oraz strony zwrotów sklepu. */
  withdrawal:string;terms:string;returns:string;
  /** Pasek postępu zamówienia w mailu: opłacone, wysłane, dostarczone. */
  steps:readonly [string,string,string];
};
const T:Record<string,EmailStrings>={
  de:{hello:n=>`Hallo ${n},`,helloAnon:'Hallo,',confirmSubject:n=>`Bestellung ${n} eingegangen`,confirmIntro:n=>`vielen Dank für deine Bestellung ${n}. Wir haben deine Zahlung erhalten und geben die Bestellung jetzt zur Bearbeitung weiter.`,
    trackingLater:'Die Sendungsnummer schicken wir dir in einer separaten E-Mail, sobald das Paket unterwegs ist.',promise:'Versand innerhalb von 1 Werktag, Lieferung innerhalb von 14 Tagen',questions:'Stimmt etwas mit der Bestellung oder Zahlung nicht? Antworte einfach auf diese E-Mail.',
    delivery:'Versand',free:'Kostenlos',total:'Gesamt',deliveryAddress:'Lieferadresse',trackingSubject:n=>`Dein Paket zur Bestellung ${n} ist unterwegs`,trackingIntro:n=>`dein Paket zur Bestellung ${n} ist unterwegs.`,
    trackingNumber:'Sendungsnummer',track:'Sendung verfolgen →',trackingAddress:'Das Paket geht an',trackingNote:'Die ersten Scans können ein paar Tage später erscheinen – bei internationalen Sendungen ist das normal. Fragen? Antworte einfach auf diese E-Mail.',
    withdrawal:'Du kannst den Vertrag innerhalb von 14 Tagen ab Erhalt des Pakets ohne Angabe von Gründen widerrufen – antworte dazu einfach auf diese E-Mail.',terms:'AGB',returns:'Widerruf und Reklamationen',steps:['Bezahlt','Versendet','Zugestellt']},
  fr:{hello:n=>`Bonjour ${n},`,helloAnon:'Bonjour,',confirmSubject:n=>`Commande ${n} reçue`,confirmIntro:n=>`Merci pour votre commande ${n}. Nous avons bien reçu votre paiement et transmettons maintenant la commande pour traitement.`,
    trackingLater:'Nous vous enverrons le numéro de suivi dans un e-mail séparé dès que le colis sera en route.',promise:'Expédition sous 1 jour ouvré, livraison sous 14 jours',questions:'Un problème avec la commande ou le paiement ? Répondez simplement à cet e-mail.',
    delivery:'Livraison',free:'Gratuite',total:'Total',deliveryAddress:'Adresse de livraison',trackingSubject:n=>`Votre colis de la commande ${n} est en route`,trackingIntro:n=>`Votre colis de la commande ${n} est en route.`,
    trackingNumber:'Numéro de suivi',track:'Suivre le colis →',trackingAddress:'Le colis sera livré à',trackingNote:'Les premiers scans peuvent apparaître avec quelques jours de retard, c’est normal pour un envoi international. Une question ? Répondez à cet e-mail.',
    withdrawal:'Vous pouvez vous rétracter dans les 14 jours suivant la réception du colis, sans avoir à vous justifier : il suffit de répondre à cet e-mail.',terms:'Conditions générales de vente',returns:'Retours et réclamations',steps:['Payée','Expédiée','Livrée']},
  nl:{hello:n=>`Hoi ${n},`,helloAnon:'Hoi,',confirmSubject:n=>`Bestelling ${n} ontvangen`,confirmIntro:n=>`bedankt voor je bestelling ${n}. We hebben je betaling ontvangen en geven de bestelling nu door voor verwerking.`,
    trackingLater:'Het trackingnummer sturen we je in een aparte e-mail zodra het pakket onderweg is.',promise:'Verzending binnen 1 werkdag, levering binnen 14 dagen',questions:'Klopt er iets niet met de bestelling of betaling? Beantwoord gewoon deze e-mail.',
    delivery:'Verzending',free:'Gratis',total:'Totaal',deliveryAddress:'Bezorgadres',trackingSubject:n=>`Je pakket voor bestelling ${n} is onderweg`,trackingIntro:n=>`je pakket voor bestelling ${n} is onderweg.`,
    trackingNumber:'Trackingnummer',track:'Volg je pakket →',trackingAddress:'Het pakket gaat naar',trackingNote:'De eerste scans kunnen een paar dagen later verschijnen, dat is normaal bij internationale zendingen. Vragen? Beantwoord deze e-mail.',
    withdrawal:'Je kunt de overeenkomst binnen 14 dagen na ontvangst van het pakket zonder opgave van redenen herroepen – beantwoord hiervoor gewoon deze e-mail.',terms:'Algemene voorwaarden',returns:'Retourneren en klachten',steps:['Betaald','Verzonden','Bezorgd']},
  it:{hello:n=>`Ciao ${n},`,helloAnon:'Ciao,',confirmSubject:n=>`Ordine ${n} ricevuto`,confirmIntro:n=>`Grazie per il tuo ordine ${n}. Abbiamo ricevuto il pagamento e ora inoltriamo l’ordine per l’evasione.`,
    trackingLater:'Ti invieremo il numero di tracciamento in un’e-mail separata non appena il pacco sarà partito.',promise:'Spedizione entro 1 giorno lavorativo, consegna entro 14 giorni',questions:'Qualcosa non va con l’ordine o il pagamento? Rispondi semplicemente a questa e-mail.',
    delivery:'Spedizione',free:'Gratuita',total:'Totale',deliveryAddress:'Indirizzo di consegna',trackingSubject:n=>`Il pacco dell’ordine ${n} è in viaggio`,trackingIntro:n=>`Il pacco dell’ordine ${n} è in viaggio.`,
    trackingNumber:'Numero di tracciamento',track:'Traccia il pacco →',trackingAddress:'Il pacco è diretto a',trackingNote:'Le prime scansioni possono comparire con qualche giorno di ritardo: è normale per le spedizioni internazionali. Domande? Rispondi a questa e-mail.',
    withdrawal:'Puoi recedere dal contratto entro 14 giorni dal ricevimento del pacco senza indicarne il motivo: basta rispondere a questa e-mail.',terms:'Termini e condizioni',returns:'Resi e reclami',steps:['Pagato','Spedito','Consegnato']},
  es:{hello:n=>`Hola ${n}:`,helloAnon:'Hola:',confirmSubject:n=>`Pedido ${n} recibido`,confirmIntro:n=>`Gracias por tu pedido ${n}. Hemos recibido el pago y ahora pasamos el pedido a preparación.`,
    trackingLater:'Te enviaremos el número de seguimiento en otro correo en cuanto el paquete esté en camino.',promise:'Envío en 1 día hábil, entrega en un máximo de 14 días',questions:'¿Algo no va bien con el pedido o el pago? Responde a este correo.',
    delivery:'Envío',free:'Gratis',total:'Total',deliveryAddress:'Dirección de entrega',trackingSubject:n=>`Tu paquete del pedido ${n} está en camino`,trackingIntro:n=>`Tu paquete del pedido ${n} está en camino.`,
    trackingNumber:'Número de seguimiento',track:'Seguir el paquete →',trackingAddress:'El paquete va a',trackingNote:'Los primeros escaneos pueden aparecer con unos días de retraso; es normal en envíos internacionales. ¿Dudas? Responde a este correo.',
    withdrawal:'Puedes desistir del contrato en un plazo de 14 días desde la recepción del paquete sin indicar el motivo: basta con responder a este correo.',terms:'Condiciones de venta',returns:'Devoluciones y reclamaciones',steps:['Pagado','Enviado','Entregado']},
  pt:{hello:n=>`Olá ${n},`,helloAnon:'Olá,',confirmSubject:n=>`Encomenda ${n} recebida`,confirmIntro:n=>`Obrigado pela sua encomenda ${n}. Recebemos o pagamento e vamos agora enviar a encomenda para processamento.`,
    trackingLater:'Enviaremos o número de seguimento num e-mail separado assim que a encomenda seguir viagem.',promise:'Envio em 1 dia útil, entrega em até 14 dias',questions:'Algo não está bem com a encomenda ou o pagamento? Responda a este e-mail.',
    delivery:'Envio',free:'Grátis',total:'Total',deliveryAddress:'Morada de entrega',trackingSubject:n=>`A sua encomenda ${n} está a caminho`,trackingIntro:n=>`A sua encomenda ${n} está a caminho.`,
    trackingNumber:'Número de seguimento',track:'Seguir a encomenda →',trackingAddress:'A encomenda segue para',trackingNote:'Os primeiros registos podem surgir com alguns dias de atraso, o que é normal em envios internacionais. Dúvidas? Responda a este e-mail.',
    withdrawal:'Pode exercer o direito de livre resolução no prazo de 14 dias a contar da receção da encomenda, sem indicar o motivo: basta responder a este e-mail.',terms:'Termos e condições',returns:'Devoluções e reclamações',steps:['Paga','Enviada','Entregue']},
  cs:{hello:_n=>'Dobrý den,',helloAnon:'Dobrý den,',confirmSubject:n=>`Objednávka ${n} přijata`,confirmIntro:n=>`Děkujeme za objednávku ${n}. Platbu jsme přijali a objednávku nyní předáváme k vyřízení.`,
    trackingLater:'Číslo zásilky vám pošleme v samostatném e-mailu, jakmile bude balík na cestě.',promise:'Odeslání do 1 pracovního dne, doručení do 14 dnů',questions:'Něco není v pořádku s objednávkou nebo platbou? Odpovězte na tento e-mail.',
    delivery:'Doprava',free:'Zdarma',total:'Celkem',deliveryAddress:'Doručovací adresa',trackingSubject:n=>`Balík k objednávce ${n} je na cestě`,trackingIntro:n=>`Balík k objednávce ${n} je na cestě.`,
    trackingNumber:'Číslo zásilky',track:'Sledovat zásilku →',trackingAddress:'Balík míří na adresu',trackingNote:'První záznamy o zásilce se mohou objevit s několikadenním zpožděním – u zásilek ze zahraničí je to běžné. Máte dotaz? Odpovězte na tento e-mail.',
    withdrawal:'Od smlouvy můžete odstoupit bez udání důvodu do 14 dnů od převzetí zásilky – stačí odpovědět na tento e-mail.',terms:'Obchodní podmínky',returns:'Vrácení a reklamace',steps:['Zaplaceno','Odesláno','Doručeno']},
  sk:{hello:_n=>'Dobrý deň,',helloAnon:'Dobrý deň,',confirmSubject:n=>`Objednávka ${n} prijatá`,confirmIntro:n=>`Ďakujeme za objednávku ${n}. Platbu sme prijali a objednávku teraz odovzdávame na vybavenie.`,
    trackingLater:'Číslo zásielky vám pošleme v samostatnom e-maile, keď bude balík na ceste.',promise:'Odoslanie do 1 pracovného dňa, doručenie do 14 dní',questions:'Niečo nie je v poriadku s objednávkou alebo platbou? Odpovedzte na tento e-mail.',
    delivery:'Doprava',free:'Zadarmo',total:'Spolu',deliveryAddress:'Doručovacia adresa',trackingSubject:n=>`Balík k objednávke ${n} je na ceste`,trackingIntro:n=>`Balík k objednávke ${n} je na ceste.`,
    trackingNumber:'Číslo zásielky',track:'Sledovať zásielku →',trackingAddress:'Balík smeruje na adresu',trackingNote:'Prvé záznamy o zásielke sa môžu objaviť s niekoľkodňovým oneskorením – pri zásielkach zo zahraničia je to bežné. Máte otázku? Odpovedzte na tento e-mail.',
    withdrawal:'Od zmluvy môžete odstúpiť bez uvedenia dôvodu do 14 dní od prevzatia zásielky – stačí odpovedať na tento e-mail.',terms:'Obchodné podmienky',returns:'Vrátenie a reklamácie',steps:['Zaplatené','Odoslané','Doručené']},
  sv:{hello:n=>`Hej ${n},`,helloAnon:'Hej,',confirmSubject:n=>`Beställning ${n} mottagen`,confirmIntro:n=>`Tack för din beställning ${n}. Vi har tagit emot betalningen och skickar nu vidare beställningen för hantering.`,
    trackingLater:'Spårningsnumret skickar vi i ett separat mejl så snart paketet är på väg.',promise:'Skickas inom 1 arbetsdag, leverans inom 14 dagar',questions:'Är något fel med beställningen eller betalningen? Svara på det här mejlet.',
    delivery:'Frakt',free:'Gratis',total:'Totalt',deliveryAddress:'Leveransadress',trackingSubject:n=>`Ditt paket för beställning ${n} är på väg`,trackingIntro:n=>`Ditt paket för beställning ${n} är på väg.`,
    trackingNumber:'Spårningsnummer',track:'Spåra paketet →',trackingAddress:'Paketet skickas till',trackingNote:'De första skanningarna kan dröja några dagar – det är normalt för internationella försändelser. Frågor? Svara på det här mejlet.',
    withdrawal:'Du har 14 dagars ångerrätt från den dag du tar emot paketet och behöver inte ange något skäl – svara bara på det här mejlet.',terms:'Köpvillkor',returns:'Returer och reklamationer',steps:['Betald','Skickad','Levererad']},
  da:{hello:n=>`Hej ${n},`,helloAnon:'Hej,',confirmSubject:n=>`Ordre ${n} modtaget`,confirmIntro:n=>`Tak for din ordre ${n}. Vi har modtaget betalingen og sender nu ordren videre til behandling.`,
    trackingLater:'Vi sender sporingsnummeret i en separat e-mail, så snart pakken er på vej.',promise:'Afsendelse inden for 1 hverdag, levering inden for 14 dage',questions:'Er der noget galt med ordren eller betalingen? Svar på denne e-mail.',
    delivery:'Fragt',free:'Gratis',total:'I alt',deliveryAddress:'Leveringsadresse',trackingSubject:n=>`Din pakke til ordre ${n} er på vej`,trackingIntro:n=>`Din pakke til ordre ${n} er på vej.`,
    trackingNumber:'Sporingsnummer',track:'Følg pakken →',trackingAddress:'Pakken sendes til',trackingNote:'De første scanninger kan komme et par dage senere – det er normalt for internationale forsendelser. Spørgsmål? Svar på denne e-mail.',
    withdrawal:'Du har 14 dages fortrydelsesret fra den dag, du modtager pakken, og skal ikke begrunde det – svar blot på denne e-mail.',terms:'Handelsbetingelser',returns:'Returnering og reklamationer',steps:['Betalt','Afsendt','Leveret']},
  nb:{hello:n=>`Hei ${n},`,helloAnon:'Hei,',confirmSubject:n=>`Bestilling ${n} mottatt`,confirmIntro:n=>`Takk for bestillingen ${n}. Vi har mottatt betalingen og sender nå bestillingen videre til behandling.`,
    trackingLater:'Sporingsnummeret sender vi i en egen e-post så snart pakken er på vei.',promise:'Sendes innen 1 virkedag, levering innen 14 dager',questions:'Er noe galt med bestillingen eller betalingen? Svar på denne e-posten.',
    delivery:'Frakt',free:'Gratis',total:'Totalt',deliveryAddress:'Leveringsadresse',trackingSubject:n=>`Pakken din for bestilling ${n} er på vei`,trackingIntro:n=>`Pakken din for bestilling ${n} er på vei.`,
    trackingNumber:'Sporingsnummer',track:'Spor pakken →',trackingAddress:'Pakken sendes til',trackingNote:'De første skanningene kan komme noen dager senere – det er normalt for internasjonale sendinger. Spørsmål? Svar på denne e-posten.',
    withdrawal:'Du har 14 dagers angrerett fra du mottar pakken, uten å oppgi grunn – svar bare på denne e-posten.',terms:'Kjøpsvilkår',returns:'Retur og reklamasjon',steps:['Betalt','Sendt','Levert']},
  fi:{hello:n=>`Hei ${n},`,helloAnon:'Hei,',confirmSubject:n=>`Tilaus ${n} vastaanotettu`,confirmIntro:n=>`Kiitos tilauksestasi ${n}. Olemme vastaanottaneet maksun ja välitämme tilauksen nyt käsiteltäväksi.`,
    trackingLater:'Lähetämme seurantanumeron erillisessä sähköpostissa heti, kun paketti on matkalla.',promise:'Lähetys 1 arkipäivän kuluessa, toimitus 14 päivän kuluessa',questions:'Onko tilauksessa tai maksussa jotain vialla? Vastaa tähän sähköpostiin.',
    delivery:'Toimitus',free:'Maksuton',total:'Yhteensä',deliveryAddress:'Toimitusosoite',trackingSubject:n=>`Tilauksen ${n} paketti on matkalla`,trackingIntro:n=>`Tilauksesi ${n} paketti on matkalla.`,
    trackingNumber:'Seurantanumero',track:'Seuraa pakettia →',trackingAddress:'Paketti toimitetaan osoitteeseen',trackingNote:'Ensimmäiset seurantatiedot voivat näkyä muutaman päivän viiveellä – se on tavallista kansainvälisissä lähetyksissä. Kysyttävää? Vastaa tähän sähköpostiin.',
    withdrawal:'Sinulla on 14 päivän peruuttamisoikeus paketin vastaanottamisesta ilman perusteluja – vastaa vain tähän sähköpostiin.',terms:'Toimitusehdot',returns:'Palautukset ja reklamaatiot',steps:['Maksettu','Lähetetty','Toimitettu']},
  en:{hello:n=>`Hi ${n},`,helloAnon:'Hi,',confirmSubject:n=>`Order ${n} received`,confirmIntro:n=>`Thank you for your order ${n}. We have received your payment and are now passing the order on for fulfilment.`,
    trackingLater:'We will send the tracking number in a separate email as soon as the parcel is on its way.',promise:'Dispatch within 1 business day, delivery within 14 days',questions:'Anything wrong with the order or payment? Just reply to this email.',
    delivery:'Delivery',free:'Free',total:'Total',deliveryAddress:'Delivery address',trackingSubject:n=>`Your parcel for order ${n} is on its way`,trackingIntro:n=>`Your parcel for order ${n} is on its way.`,
    trackingNumber:'Tracking number',track:'Track your parcel →',trackingAddress:'The parcel is going to',trackingNote:'The first scans can take a few days to appear, which is normal for international shipments. Questions? Just reply to this email.',
    withdrawal:'You can withdraw from the contract within 14 days of receiving the parcel without giving a reason — just reply to this email.',terms:'Terms and conditions',returns:'Returns and complaints',steps:['Paid','Shipped','Delivered']},
  // Języki z wołaczem imienia (lt, lv, hr, sl) witają się bez imienia, jak cs/sk — bez ryzyka złej odmiany.
  hu:{hello:n=>`Kedves ${n}!`,helloAnon:'Kedves Vásárlónk!',confirmSubject:n=>`Rendelését megkaptuk (${n})`,confirmIntro:n=>`Köszönjük a rendelését (${n}). Megkaptuk a fizetést, és a rendelést most továbbítjuk feldolgozásra.`,
    trackingLater:'A csomagkövetési számot külön e-mailben küldjük el, amint a csomag úton van.',promise:'Feladás 1 munkanapon belül, kézbesítés 14 napon belül',questions:'Probléma van a rendeléssel vagy a fizetéssel? Egyszerűen válaszoljon erre az e-mailre.',
    delivery:'Szállítás',free:'Ingyenes',total:'Összesen',deliveryAddress:'Szállítási cím',trackingSubject:n=>`A csomagja úton van (${n})`,trackingIntro:n=>`Rendelésének (${n}) csomagja úton van.`,
    trackingNumber:'Csomagkövetési szám',track:'Csomag követése →',trackingAddress:'A csomag erre a címre érkezik',trackingNote:'Az első követési adatok néhány napos késéssel jelenhetnek meg – ez nemzetközi küldeményeknél megszokott. Kérdése van? Válaszoljon erre az e-mailre.',
    withdrawal:'A csomag átvételétől számított 14 napon belül indoklás nélkül elállhat a szerződéstől – ehhez elég válaszolnia erre az e-mailre.',terms:'ÁSZF',returns:'Elállás és reklamáció',steps:['Fizetve','Feladva','Kézbesítve']},
  ro:{hello:n=>`Bună ziua, ${n},`,helloAnon:'Bună ziua,',confirmSubject:n=>`Comanda ${n} a fost primită`,confirmIntro:n=>`Vă mulțumim pentru comanda ${n}. Am primit plata și transmitem acum comanda spre procesare.`,
    trackingLater:'Vă vom trimite numărul de urmărire într-un e-mail separat, imediat ce coletul este pe drum.',promise:'Expediere în 1 zi lucrătoare, livrare în maximum 14 zile',questions:'Există o problemă cu comanda sau cu plata? Răspundeți la acest e-mail.',
    delivery:'Livrare',free:'Gratuită',total:'Total',deliveryAddress:'Adresa de livrare',trackingSubject:n=>`Coletul pentru comanda ${n} este pe drum`,trackingIntro:n=>`Coletul pentru comanda ${n} este pe drum.`,
    trackingNumber:'Număr de urmărire',track:'Urmăriți coletul →',trackingAddress:'Coletul va fi livrat la',trackingNote:'Primele scanări pot apărea cu câteva zile întârziere – este normal pentru expedierile internaționale. Aveți întrebări? Răspundeți la acest e-mail.',
    withdrawal:'Vă puteți retrage din contract în termen de 14 zile de la primirea coletului, fără a indica motivul – este suficient să răspundeți la acest e-mail.',terms:'Termeni și condiții',returns:'Retururi și reclamații',steps:['Plătită','Expediată','Livrată']},
  lt:{hello:_n=>'Sveiki,',helloAnon:'Sveiki,',confirmSubject:n=>`Užsakymas ${n} gautas`,confirmIntro:n=>`Dėkojame už užsakymą ${n}. Mokėjimą gavome ir dabar perduodame užsakymą vykdyti.`,
    trackingLater:'Siuntos sekimo numerį atsiųsime atskiru el. laišku, kai tik siunta bus išsiųsta.',promise:'Išsiuntimas per 1 darbo dieną, pristatymas per 14 dienų',questions:'Kilo problemų dėl užsakymo ar mokėjimo? Tiesiog atsakykite į šį laišką.',
    delivery:'Pristatymas',free:'Nemokamai',total:'Iš viso',deliveryAddress:'Pristatymo adresas',trackingSubject:n=>`Užsakymo ${n} siunta jau pakeliui`,trackingIntro:n=>`Jūsų užsakymo ${n} siunta jau pakeliui.`,
    trackingNumber:'Siuntos numeris',track:'Sekti siuntą →',trackingAddress:'Siunta bus pristatyta adresu',trackingNote:'Pirmieji siuntos sekimo duomenys gali atsirasti po kelių dienų – tarptautinėms siuntoms tai įprasta. Turite klausimų? Atsakykite į šį laišką.',
    withdrawal:'Per 14 dienų nuo siuntos gavimo galite atsisakyti sutarties nenurodydami priežasties – tiesiog atsakykite į šį laišką.',terms:'Pirkimo taisyklės',returns:'Grąžinimas ir pretenzijos',steps:['Apmokėta','Išsiųsta','Pristatyta']},
  lv:{hello:_n=>'Labdien,',helloAnon:'Labdien,',confirmSubject:n=>`Pasūtījums ${n} saņemts`,confirmIntro:n=>`Paldies par pasūtījumu ${n}. Esam saņēmuši maksājumu un tagad nododam pasūtījumu izpildei.`,
    trackingLater:'Sūtījuma izsekošanas numuru nosūtīsim atsevišķā e-pastā, tiklīdz sūtījums būs ceļā.',promise:'Nosūtīšana 1 darba dienas laikā, piegāde 14 dienu laikā',questions:'Radušās problēmas ar pasūtījumu vai maksājumu? Vienkārši atbildiet uz šo e-pastu.',
    delivery:'Piegāde',free:'Bez maksas',total:'Kopā',deliveryAddress:'Piegādes adrese',trackingSubject:n=>`Pasūtījuma ${n} sūtījums ir ceļā`,trackingIntro:n=>`Jūsu pasūtījuma ${n} sūtījums ir ceļā.`,
    trackingNumber:'Sūtījuma numurs',track:'Izsekot sūtījumu →',trackingAddress:'Sūtījums tiks piegādāts uz adresi',trackingNote:'Pirmie izsekošanas dati var parādīties ar dažu dienu nokavēšanos – starptautiskiem sūtījumiem tas ir ierasts. Jautājumi? Atbildiet uz šo e-pastu.',
    withdrawal:'Jūs varat atkāpties no līguma 14 dienu laikā no sūtījuma saņemšanas, nenorādot iemeslu, – vienkārši atbildiet uz šo e-pastu.',terms:'Lietošanas noteikumi',returns:'Atgriešana un pretenzijas',steps:['Apmaksāts','Nosūtīts','Piegādāts']},
  et:{hello:n=>`Tere, ${n}!`,helloAnon:'Tere!',confirmSubject:n=>`Tellimus ${n} on vastu võetud`,confirmIntro:n=>`Täname tellimuse ${n} eest. Oleme makse kätte saanud ja edastame tellimuse nüüd töötlemiseks.`,
    trackingLater:'Saadame jälgimisnumbri eraldi e-kirjaga kohe, kui pakk on teel.',promise:'Saatmine 1 tööpäeva jooksul, kohaletoimetamine 14 päeva jooksul',questions:'Kas tellimuse või maksega on midagi valesti? Vastake lihtsalt sellele e-kirjale.',
    delivery:'Tarne',free:'Tasuta',total:'Kokku',deliveryAddress:'Tarneaadress',trackingSubject:n=>`Tellimuse ${n} pakk on teel`,trackingIntro:n=>`Teie tellimuse ${n} pakk on teel.`,
    trackingNumber:'Jälgimisnumber',track:'Jälgi pakki →',trackingAddress:'Pakk saadetakse aadressile',trackingNote:'Esimesed jälgimisandmed võivad ilmuda mõnepäevase viivitusega – rahvusvaheliste saadetiste puhul on see tavaline. Küsimusi? Vastake sellele e-kirjale.',
    withdrawal:'Teil on õigus lepingust taganeda 14 päeva jooksul alates paki kättesaamisest põhjust esitamata – vastake lihtsalt sellele e-kirjale.',terms:'Müügitingimused',returns:'Tagastamine ja pretensioonid',steps:['Makstud','Saadetud','Kohale toimetatud']},
  hr:{hello:_n=>'Poštovani,',helloAnon:'Poštovani,',confirmSubject:n=>`Narudžba ${n} je zaprimljena`,confirmIntro:n=>`Hvala vam na narudžbi ${n}. Primili smo uplatu i sada narudžbu prosljeđujemo na obradu.`,
    trackingLater:'Broj za praćenje pošiljke poslat ćemo vam u zasebnoj e-poruci čim paket krene.',promise:'Slanje u roku od 1 radnog dana, dostava u roku od 14 dana',questions:'Nešto nije u redu s narudžbom ili plaćanjem? Jednostavno odgovorite na ovu poruku.',
    delivery:'Dostava',free:'Besplatno',total:'Ukupno',deliveryAddress:'Adresa dostave',trackingSubject:n=>`Paket za narudžbu ${n} je na putu`,trackingIntro:n=>`Paket za vašu narudžbu ${n} je na putu.`,
    trackingNumber:'Broj za praćenje',track:'Prati pošiljku →',trackingAddress:'Paket se dostavlja na adresu',trackingNote:'Prvi podaci o praćenju mogu se pojaviti s nekoliko dana zakašnjenja – to je uobičajeno za međunarodne pošiljke. Imate pitanje? Odgovorite na ovu poruku.',
    withdrawal:'Od ugovora možete odustati bez navođenja razloga u roku od 14 dana od primitka paketa – jednostavno odgovorite na ovu poruku.',terms:'Uvjeti prodaje',returns:'Povrat i reklamacije',steps:['Plaćeno','Poslano','Dostavljeno']},
  sl:{hello:_n=>'Pozdravljeni,',helloAnon:'Pozdravljeni,',confirmSubject:n=>`Naročilo ${n} je prejeto`,confirmIntro:n=>`Hvala za vaše naročilo ${n}. Plačilo smo prejeli in naročilo zdaj posredujemo v obdelavo.`,
    trackingLater:'Številko za sledenje pošiljke vam bomo poslali v ločenem e-sporočilu, takoj ko bo paket na poti.',promise:'Odprema v 1 delovnem dnevu, dostava v 14 dneh',questions:'Je kaj narobe z naročilom ali plačilom? Preprosto odgovorite na to sporočilo.',
    delivery:'Dostava',free:'Brezplačno',total:'Skupaj',deliveryAddress:'Naslov za dostavo',trackingSubject:n=>`Paket za naročilo ${n} je na poti`,trackingIntro:n=>`Paket za vaše naročilo ${n} je na poti.`,
    trackingNumber:'Številka za sledenje',track:'Sledi pošiljki →',trackingAddress:'Paket bo dostavljen na naslov',trackingNote:'Prvi podatki o sledenju se lahko pojavijo z nekajdnevno zamudo – pri mednarodnih pošiljkah je to običajno. Imate vprašanje? Odgovorite na to sporočilo.',
    withdrawal:'Od pogodbe lahko odstopite brez navedbe razloga v 14 dneh od prejema paketa – preprosto odgovorite na to sporočilo.',terms:'Splošni pogoji',returns:'Vračila in reklamacije',steps:['Plačano','Poslano','Dostavljeno']},
};
/** Szablony maili gotowe dla języka; brak = sprzedaż na ten rynek zablokowana z jasnym powodem (bez maila w obcym języku). */
export const emailLanguages=Object.keys(T);
export const emailStrings=(language:string)=>T[language]??null;
// Liczebnik z rzeczownikiem tam, gdzie forma zależy od liczby dni (pozostałe języki: ta sama forma dla każdej liczby ponad 14).
const DAYS:Record<string,[RegExp,(n:number)=>string]>={
  ro:[/14 zile/,n=>n%100===0||n%100>=20?`${n} de zile`:`${n} zile`],
  lt:[/14 dienų/,n=>n%10===1&&n%100!==11?`${n} dieną`:n%10===0||(n%100>=10&&n%100<=20)?`${n} dienų`:`${n} dienas`],
  lv:[/14 dienu/,n=>n%10===1&&n%100!==11?`${n} dienas`:`${n} dienu`],
};
/** Termin dostawy dla klienta w języku rynku: do 14 dni — stała zasada (promise), dłuższy znany termin — ten sam
 *  zapis z jego liczbą dni, np. „Odeslání do 1 pracovního dne, doručení do 20 dnů”. null = brak szablonu języka. */
export function deliveryPromiseFor(language:string,maxDays:number){
  const s=T[language];if(!s)return null;
  if(maxDays<=14)return s.promise;
  const [pattern,form]=DAYS[language]??[/\b14\b/,(n:number)=>String(n)];
  return s.promise.replace(pattern,form(maxDays));
}
