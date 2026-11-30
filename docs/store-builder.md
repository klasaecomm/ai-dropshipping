# Autonomiczny kreator sklepów

Notatki robocze o budowie sklepu przez agenta. Opisują środowisko produkcyjne, w którym agent ma do dyspozycji
przeglądarkę; lokalne środowisko z `runtime/` jej nie ma (zob. [runtime/README.md](../runtime/README.md)).

Kreator działa w backendzie aplikacji. `save` zapisuje niezmienny snapshot produktu i szablonu, `launch` uruchamia trwałe zadanie, `list` i `status` pokazują postęp i wynik. Backend sam pobiera dane produktu. Historyczne sklepy pozostają dostępne.

## Szablony

Katalog szablonów to `backend/store-template-catalog.json`. Wpis może wskazywać nagrania wzorca (desktop i układ mobilny 390×844) oraz kadr podglądu; pliki leżą w `STORE_REFERENCE_DIR` (domyślnie `reference-media/`), z nazwami zawierającymi hash. Nagranie mobile ma desktopowy UA, więc nie zastępuje testu na urządzeniu. Zakres nagrania i braki są zapisane w katalogu osobno. Agent dostaje podpisane adresy nagrań. Repozytorium nie zawiera nagrań ani kadrów: bez nich panel pokazuje sam opis szablonu, a podgląd szablonu to jego żywa strona (`embed_url`). Krótkie podglądy z pełnych nagrań robi `tools/generate-store-template-previews.py` (ffmpeg).

## Budowa i odbiór

Kroki idą wyłącznie przez środowisko wykonawcze agentów (`backend/srodowisko.ts`), bez zapasowej ścieżki.

- Budowa: sesja Claude Opus na maszynie z przeglądarką (`browser:true`). Środowisko daje dwie przeglądarki — Chrome DevTools MCP (osobne okno, czysty profil) do pomiarów, zrzutów, emulacji telefonu i śladów wydajności oraz przeglądarkę ze wspólnym profilem i logowaniami do pracy jak człowiek, np. w kasie Stripe. Polecenie budowy opisuje tylko, co zmierzyć i zrobić; wybór przeglądarki należy do środowiska. Wersjonowany prompt: `backend/store-instructions.ts`.
- Odbiór: sesja Codex na maszynie z przeglądarką (`browser:true`, bez `computer_use`). Środowisko daje jej Browser Use i Computer Use; Computer Use jest tylko zapasem, gdy Browser Use nie sięga. Odbiór wskazuje konkretny hash; poprawki wracają do pierwotnej sesji budującej.
- Wznawianie przerwanych sesji należy do środowiska. Krok zlecony starszym mechanizmem (`srodowisko=false`) nie jest odpytywany: ponowne uruchomienie budowy zaczyna go od nowa jako nową sesję.

Na maszynie odbioru działają przewijanie, zrzuty i viewport 390×844. Runtime nie udostępnia nagrywania; odbiór opiera się wtedy na sekwencji zrzutów i obserwacji ruchu, z jawnie opisanym ograniczeniem. To nie jest pełna emulacja urządzenia.

## Narzędzia agenta

MCP `store-builder` (`/api/store-builder/mcp`, klucz `STORE_BUILDER_SERVICE_KEY`) wymaga ID budowy i jej capability. Udostępnia kontekst i podpisane wejścia, konfigurację commerce/oferty/realizacji, rezerwacje budżetu i checkpointy zleceń, status płatności i maili oraz zapis blokad. Logowanie, 2FA i rozszerzenie uprawnień zawsze wymagają rzeczywistego uwierzytelnienia przez człowieka.

Budżet materiałów: domyślnie 35 USD na budowę. Trwała rezerwacja poprzedza płatne wywołanie, job ID zapisuje się natychmiast. Nieznany wynik jest uzgadniany, bez nowej generacji. Zlecenie na maszynę zapisuje payload i klucz idempotencji przed wywołaniem; restart wznawia odczyt tej samej sesji. Lease z heartbeatem zabezpiecza koordynator.

Brak konfiguracji testowego Stripe i webhooka zostawia budowę w kolejce z komunikatem oczekiwania. Koordynator ponawia wyłącznie odczyt gotowości, bez uruchamiania modelu i dostawców; po podpięciu sandboxa sam przechodzi do budowania. Ponowny launch aktywnego draftu nie tworzy drugiego zadania. Inne konkretne błędy nadal blokują przebieg.

## Paczka sklepu

`store-bundle.json` zawiera kompletny statyczny sklep. Backend waliduje ścieżki, duplikaty, base64 i limity, a pliki publikuje pod niezmiennym hashem na hoście sklepów (`STORE_SHOP_ORIGIN`). Ten host nie udostępnia panelu ani jego API. Przeglądarka sklepu używa względnego `./checkout`. Dowody odbioru są pobierane i zapisywane; wszystkie dziesięć sprawdzeń musi mieć dowody. Po trzech cyklach poprawek zostaje konkretna blokada.

## Pełny sklep

`build_mode='full'` ma te same zasady jakości co podgląd wizualny — kontrakt `backend/store-sale-instructions.ts` składa sekcje z `backend/store-visual-instructions.ts` (szablon 1:1, żywe mierzenie obok siebie, Higgsfield 3D, 60 fps, treści konkurencji, marka = logo + paleta) i dokłada sprzedaż: strony prawne, domenę, kontrakt `POST ./checkout` z `Idempotency-Key` → `checkoutUrl`, cenę z `GET ./offer` i darmową dostawę. Trzecia reguła obok jednej strony (`STORE_PRICE_RULE`/`STORE_PRICE_REVIEW`, oba tryby): blok ceny z przekreśloną ceną regularną i oznaczeniem −20% tylko wtedy, gdy zwraca je `./offer`, linia „Najniższa cena z 30 dni przed obniżką” i „Darmowa dostawa”; w podglądzie wizualnym ten sam blok z „Cena w przygotowaniu”. Cenę liczy serwer (`backend/store-pricing.ts`), `configure_offer` tylko ją odczytuje. Odbiór pełnego sklepu: trzy pytania wyglądu i sprawdzenia sprzedaży, Computer Use jako zapas na pola karty Stripe. Publikacja live dopiero po „Opublikuj” w panelu (`awaiting_publish`). Szczegóły: `docs/store-launch.md`.

Odbiorca ma tylko przeglądarkę (`cua`) i odczyt MCP, więc kontrakt wymaga wyłącznie tego, co da się nimi sprawdzić:
- Widok telefonu: `<adres kandydata>__mobile` serwuje kandydata w ramce 390×844 z tego samego hosta (`frame-ancestors 'self'`). Działa tylko dla wersji do odbioru, nie dla opublikowanego sklepu. `cua` nie ustawia rozmiaru okna.
- Widok desktopu: okno przeglądarki odbiorcy ma stałe 1280×639, a `browser_viewport_set` jest odrzucane. `<adres kandydata>__desktop` serwuje kandydata w ramce o prawdziwym viewporcie 1440×900 (media queries, `vh` i `innerWidth` ramki), pomniejszonej transformacją do okna; pasek podaje rozmiar zmierzony w ramce, `?skala=1` pokazuje ramkę 1:1. Jedyny skrypt strony ma hash w CSP. Tylko wersje do odbioru.
- Cena: wzorcem jest wyłącznie `GET ./offer` w chwili odbioru. Oferta w `get_context`/`commerce_status` to plan serwera: sklep najpierw sprzedaje po cenie regularnej, a −20% włącza później.
- Powtórki `POST ./checkout` z tym samym `Idempotency-Key` odbiorca nie robi, bo klucz strony jest poza jego zasięgiem. Sprawdzają ją testy serwera (`commerce-checkout.integration.test.ts`) i samokontrola budującego.
- `edit_request` i `configure_*` należą do budującego. Odbiorca sprawdza efekt, np. mapowanie dostawcy w `commerce_status.sourcing`.
- Kontrakt sesja dostaje raz, przy założeniu. Gdy kontrakt odbioru zmienił się od założenia sesji odbiorcy (np. wdrożenie w trakcie budowy), kolejny odbiór zaczyna nową sesję zamiast wiadomości w starej.

## Zasada dostawy

Sklep obiecuje „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. `backend/delivery-rule.ts` trzyma zasadę (`DELIVERY_RULE`) i jej sprawdzenie. Wyjątek, w każdym kraju: znany dłuższy termin do 90 dni (`DELIVERY_ACCEPT_MAX_DAYS`) przechodzi sam, a klient widzi ten termin — PL `deliveryPromise` („Wysyłka w 1 dzień roboczy, dostawa do 17 dni”), kraj `marketDeliveryPromise` w języku rynku („Odeslání do 1 pracovního dne, doručení do 20 dnů”); bez terminu w dniach albo ponad 90 dni i bez potwierdzenia operatora sprzedaż czeka. Termin jest przypięty do wersji sklepu (`store_build_runs.delivery_promises`, hash paczki → termin z jej sprawdzenia): publikacja z innym terminem w ofercie albo bez terminu staje przed zmianą oferty, kasa zapisuje w zamówieniu termin wersji, na której kupiono (`metadata.delivery_promise`), a mail podaje ten termin (zamówienie bez migawki — `delivery_days` z kasy; bez nich bez terminu; kraj bez nich — zasada rynku). Poza tym klient widzi wyłącznie tę zasadę: przy bloku ceny obok „Darmowa dostawa”, w FAQ, regulaminie i na stronie zwrotów (polecenia kreatora i odbioru) oraz w mailu potwierdzenia (PL i każdy język rynku — `promise` w `commerce-email-i18n.ts`; ten sam zapis dostaje strona wersji językowej). Szacunek AliExpress trafia do klienta tylko jako termin ponad 14 dni (do 90); poza tym sprawdza, czy oferta mieści się w granicy:
- wybór dostawcy (`workflow.ts`, etap `supplier`) liczy opcje dostawy do Polski ze znanym szacunkiem do 90 dni; zamiennik bez takiej opcji odpada z uwagą „sklep przyjmuje dostawę najdłużej do 90 dni”. Dostawa w 14 dniach ma pierwszeństwo przy wyborze wysyłki i w rankingu. Polecenie agenta (`prompts.ts`) mówi to samo;
- oferta serwera (`serverOffer`) nie uruchamia sprzedaży, gdy szacunek nie daje terminu do 90 dni. Dla PL jest to najdłuższa opcja z `catalog_product` (`catalogDelivery`), dla rynku zagranicznego opcja z wyceny rynku (`quoteFromResponse` wybiera najtańszą opcję w 14 dniach, potem do 30, potem do 90 dni, a bez takiej opcji najtańszą w ogóle, i wtedy sprzedaż blokuje jej termin). Brak szacunku też blokuje;
- `offer.delivery` i `metadata.delivery_days` zamówienia zostają jako szacunek do audytu. Oferta budowy w sprzedaży, która nie ma jeszcze szacunku, odświeża się przed kolejnym krokiem sprzedaży (`advance`).

Usługę dostawy wybiera realizacja AliExpress (zamówienie bez `logistics_service_name`). Przypięcia opcji z zasady do zamówienia nie ma.

## Sprzedaż

Commerce korzysta ze Stripe Checkout i webhooka, zamówień, kolejki realizacji (outbox) i workera maili Resend. Produkty mają jawne mapowanie do bazy sprzedaży; nie są łączone po nazwie. Sklep testowy i live mają osobne ID. Zamówienie testowe nie kupuje u dostawcy. Cena i koszt realizacji są serwerowe ((AliExpress + dostawa) × 4, dostawa dla klienta 0 zł), checkout używa Stripe Price ID. Automatyczna realizacja live wymaga zweryfikowanego źródła AliExpress. Publikacja wymaga odbioru hasha, kliknięcia „Opublikuj” przez zalogowanego użytkownika panelu oraz opłaconego zamówienia i potwierdzonego doręczenia maila dla tego samego zamówienia (brak faktu = oczekiwanie z limitem czasu, potem blokada). Nieuzgodnione zlecenia materiałów blokują publikację.

## Konfiguracja

- `STORE_BUILDER_SERVICE_KEY` — klucz usługi dla MCP kreatora i wejść agenta.
- `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`, `STORE_BUILDER_TEST_EMAIL` — sandbox Stripe i odbiorca testowy (skrzynka symulacyjna Resend). Klucze live nie są nadpisywane.
- Testowy webhook: `/functions/v1/store-stripe-webhook?mode=test`, te same zdarzenia Checkout co live. Bez rzeczywistej karty i klienta.

Agent odbioru może mieć osobne połączenie MCP Stripe w trybie testowym (restricted key, `livemode:false`); live OAuth to osobna integracja.

`store_file_manifest` zawiera hashe i rozmiary wzorców, kompletnych kandydatów i dowodów odbioru. Backup plików łączy ten manifest z `app_assets`, więc pliki, które nie są mediami produktu, też trafiają do backupu. Dowodów istniejącego odbioru nie wolno nadpisywać inną zawartością podczas ponowienia.

Pełnego odbioru realnego sklepu nie da się zrobić bez podłączonego sandboxa Stripe i maszyny odbioru z przeglądarką.
