# AI Dropshipping

Panel, który prowadzi jeden produkt od znalezienia do działającego sklepu i kampanii reklamowej. Każdy etap wykonuje
agent AI, a człowiek zatwierdza zakup domeny, cenę, publikację i start kampanii.

To repozytorium jest publiczną kopią systemu, którego używamy na produkcji: kod produkcyjny z komentarzami, testami
i przykładami oczyszczonymi z danych firmy i klientów, bez dostępów i bez wewnętrznej infrastruktury. Prywatną flotę
agentów zastępuje małe lokalne środowisko (`runtime/`), więc całość działa na własnych kluczach API.

[English version](README.md)

## Film

[![Przejście przez system produkcyjny](docs/media/demo-poster.jpg)](docs/media/ai-dropshipping-demo.mp4)

[docs/media/ai-dropshipping-demo.mp4](docs/media/ai-dropshipping-demo.mp4) (1:45, bez dźwięku) to nagranie panelu
produkcyjnego: jeden produkt przeprowadzony przez etapy, od reklamy konkurenta po opublikowany sklep i przygotowaną
kampanię. Podczas nagrania nic nie było uruchamiane; widać pracę, którą agenci wykonali wcześniej. Inne produkty, koszty,
dane sprzedawcy i materiały konkurenta są ukryte, a zamaskowany tekst widać jako kropki. Interfejs jest po polsku, napisy
po angielsku.

## Co robi

| Etap | Co się dzieje | Wynik w panelu |
|---|---|---|
| Wyszukiwanie | Agent szuka produktów, które konkurenci aktywnie reklamują | Katalog tropów produktowych |
| Reklamy konkurencji | Zbiera reklamy konkurenta i analizuje próbki kadrów z filmów | Reklamy z reklamodawcą i jego sklepem |
| Sklep konkurencji | Pobiera stronę produktu konkurenta i jej zdjęcia | Podgląd strony, zdjęcia produktu |
| Dostawca | Znajduje ten sam produkt na AliExpress, porównuje oferty, cenę i dostawę | Wybrana oferta z wariantami i materiałami |
| Research | Ustala klienta, jego problemy, pragnienia i obiekcje | Kluczowe fakty, raport, karta awatara |
| Marka | Proponuje nazwę, paletę, kroje pisma i logo, sprawdza wolną domenę .com | Marka z wariantami logo |
| Kreacje | Generuje obrazy i filmy, odtwarza dla nowej marki reklamy konkurenta wskazane przez człowieka | Kreacje do przejrzenia |
| Sklep | Buduje sklep z szablonu i tłumaczy go na inne rynki; drugi agent go sprawdza, na produkcji także próbnym zakupem | Wersje sklepu z podglądem |
| Start | Agent proponuje domeny, a serwer rejestruje tę, którą zatwierdzi człowiek; sklep jest publikowany po kliknięciu publikacji; kampanie Meta powstają wstrzymane. Na produkcji agent z przeglądarką zakłada też Stronę marki na Facebooku | Działający sklep, kampania czekająca na uruchomienie |
| Sprzedaż | Serwer przyjmuje płatności (Stripe), zamawia u dostawcy, śledzi paczki, obsługuje anulowania i zwroty | Zamówienia, finanse, sprawy wymagające człowieka |

Produkt może przejść etapy na autopilocie. Autopilot czeka na człowieka przy: zastrzeżeniach do oferty dostawcy, wyborze
reklam konkurencji do skopiowania, domenie, cenie i wysyłce, danych sprzedawcy oraz wyborze kreacji do kampanii. Kończy,
gdy zostają dwa przyciski dla człowieka: publikacja sklepu i start kampanii.

Po starcie, przy włączonych zadaniach sprzedażowych (`COMMERCE_WORKERS=on`) i podłączonym serwisie Meta, reguły wstrzymują
zestaw reklam, który wydał cenę produktu bez sprzedaży albo trzykrotność ceny poniżej progu opłacalności, i pilnują,
żeby ceny w sklepie nie spadły poniżej progu marży.

## Jak jest zbudowany

```
przeglądarka ── panel (Node 22, React, PostgreSQL) ── środowisko agentów ── Claude / GPT / modele obrazów
                    │                                        │
                    │◄──── narzędzia MCP (token etapu) ──────┘
                    │
                    ├── serwisy AliExpress i Meta (services/, opcjonalne)
                    └── Stripe, Resend, Cloudflare, ElevenLabs, S3 (opcjonalne)
```

- **Panel** (`server.ts`, `backend/`, `frontend/`, `shared/`): jeden proces Node, który obsługuje API, aplikację React
  i wygenerowane sklepy. Stan jest w PostgreSQL, pliki na dysku, opcjonalnie z kopią w S3.
- **Środowisko agentów** (`runtime/`): panel nigdy nie woła modelu bezpośrednio. Sesje, szybkie zapytania i obrazy zleca
  przez HTTP (`/v1`). Agent pracuje we własnym katalogu i wraca do panelu przez narzędzia MCP, z tokenem, który panel
  podpisuje dla tego jednego etapu. Środowisko z tego repozytorium uruchamia agentów przez Claude Agent SDK i Codex
  na jednej maszynie; na produkcji ten sam kontrakt obsługuje flota maszyn.
- **Płatne wywołania są rozliczane**: przed każdą płatną operacją panel zapisuje rezerwację i klucz zlecenia, więc
  po restarcie wznawia pracę z zapisanych odpowiedzi i nie płaci drugi raz. Operacji o nieznanym wyniku nie ponawia sam.
- **Integracje** (`services/`): trzy serwisy Spring Boot do API AliExpress i Meta. Są opcjonalne; bez nich nie działają
  wyszukiwanie dostawców i kampanie.

Od czego zacząć czytanie: `backend/workflow.ts` (etapy i rejestr płatnych wywołań), `backend/product-autopilot.ts`,
`backend/stage-mcp.ts` (narzędzia agenta), `backend/srodowisko.ts` (klient środowiska agentów), `backend/store-runtime.ts`
i `backend/store-launch.ts` (budowa sklepu, domena, publikacja), `backend/meta-autostop.ts` oraz `runtime/src/`.

Szczegóły: [runtime/README.md](runtime/README.md), [services/README.md](services/README.md),
[docs/store-launch.md](docs/store-launch.md), [docs/store-builder.md](docs/store-builder.md),
[BACKEND-CONTRACT.md](BACKEND-CONTRACT.md) (notatki robocze o API).

## Uruchomienie

Wymagania: Docker z Compose 2.24 lub nowszym. Obraz panelu zawiera Chromium i ffmpeg, więc pierwsza budowa trwa kilka
minut. Klucz Anthropic jest potrzebny tylko do etapów AI.

```bash
git clone https://github.com/klasaecomm/ai-dropshipping.git
cd ai-dropshipping
scripts/init-env.sh                # tworzy .env z wygenerowanymi sekretami i wypisuje hasło do panelu
# opcjonalnie: wpisz ANTHROPIC_API_KEY (i OPENAI_API_KEY) do .env
docker compose up -d --build
```

Otwórz <http://localhost:8080> i zaloguj się wypisanym hasłem. Adres musi się zgadzać z `APP_ORIGIN` w `.env`; zapisy
z innego adresu są odrzucane. Zmieniając `PANEL_PORT`, zmień też `APP_ORIGIN`.

Po pierwszym uruchomieniu panel jest pusty. Wczytaj dane pokazowe: jeden zmyślony produkt z pięcioma ukończonymi etapami
(reklamy konkurencji, sklep konkurencji, dostawca, research, marka).

```bash
docker compose exec panel node demo/seed.mjs            # dodaj
docker compose exec panel node demo/seed.mjs --reset    # usuń
```

![Produkt pokazowy w panelu, zakładka marki](docs/media/demo-data.jpg)

Na produkcie pokazowym da się też wypróbować etapy AI z samym kluczem Anthropic. Produkt dodany samodzielnie musi najpierw
dostać dostawcę, a do tego potrzebny jest serwis AliExpress (`services/`); bez niego dalsze etapy pozostają zablokowane.
Produkt pokazowy ma już dostawcę: przy działającym środowisku agentów można na przykład otworzyć zakładkę marki i poprosić
o nowe nazwy. To prawdziwy przebieg agenta (kilka minut, płatny z Twojego klucza), a jego wynik zastępuje markę pokazową.

Bez Dockera (bun, Node 22 i własny PostgreSQL): [docs/running-without-docker.md](docs/running-without-docker.md).

Agenci działają bez pytań o zgodę i mogą wykonać dowolne polecenie. W Dockerze dzieje się to w kontenerze środowiska
agentów; bez Dockera na Twojej maszynie i z Twoimi uprawnieniami. Zanim podasz klucze, na których Ci zależy, przeczytaj
sekcję o bezpieczeństwie w [runtime/README.md](runtime/README.md).

## Co działa z jakimi kluczami

| Masz | Działa |
|---|---|
| Nic | Panel, logowanie, dane pokazowe, wszystkie ekrany. Uruchomienie etapu AI kończy się błędem. |
| `ANTHROPIC_API_KEY` | Przebiegi agentów na produkcie pokazowym, na przykład propozycje nowych nazw marki. Większość etapów prosi o model GPT; `RUNTIME_GPT_FALLBACK=claude` (domyślne w `.env.example`) wykonuje je na Claude. Produkt dodany samodzielnie zatrzymuje się na dostawcy. |
| + `OPENAI_API_KEY` | Logo marki i obrazy reklam. Panel prosi o nazwy modeli z naszej produkcyjnej bramki; przypisz je do modeli ze swojego konta przez `RUNTIME_MODEL_MAP`. |
| + `GETHOOKD_AI_TOKEN` | Wyszukiwanie produktów i reklam konkurencji w bibliotece reklam. |
| + `services/` z dostępami AliExpress i Meta | Wyszukiwanie dostawców dla własnych produktów, które odblokowuje dla nich research, markę i budowę sklepu; zamawianie; kampanie. |
| + Stripe, Resend, Cloudflare | Kasa, maile do zamówień, sprawdzanie i rejestracja domen. |

Każda zmienna, co przestaje działać bez niej i skąd wziąć klucz: [docs/configuration.md](docs/configuration.md).

Dwie rzeczy, o których warto wiedzieć przed uruchomieniem etapu. Gdy etap się nie uda, panel pokazuje własny krótki
komunikat; przyczyna zgłoszona przez środowisko agentów (brak klucza, model, którego nie obsługuje, maszyna, której nie ma)
jest w szczegółach etapu i w logu środowiska. Etap, któremu brakuje integracji, może też uruchomić agenta, zanim się
o tym przekona, co kosztuje jedno lub dwa wywołania modelu.

## Różnice względem produkcji

- **Brak maszyn z zalogowaną przeglądarką.** Flota produkcyjna ma maszyny z pulpitem i zalogowanymi kontami. To, co od nich
  zależy, nie działa w lokalnym środowisku: wyszukiwanie i rolki z Instagrama, rozpoznanie konkurenta dla produktów dodanych
  ręcznie, zakładanie Stron na Facebooku, logowanie i płacenie na AliExpress oraz odbiór sklepu z próbnym zakupem.
  Kroki przypięte do takiej maszyny kończą się od razu błędem `machine_unavailable`; sklep, którego odbiór został
  zablokowany, zostaje w stanie „odbiór czeka na sprawną przeglądarkę”.
- **Metoda researchu i biblioteka formatów reklam.** Te prompty są tu znacznie krótsze niż na produkcji, więc research
  i kreacje dostają mniej wskazówek.
- **Szablony sklepu.** Szablon to publiczna strona użyta jako wzorzec wizualny; katalog
  (`backend/store-template-catalog.json`) zawiera ich adresy, a wybór szablonu pokazuje je na żywo przez panel. Nagrań tych
  stron, które agent budujący dostaje na produkcji, nie ma w repozytorium, więc pracuje on na żywej stronie.
- **SDK AliExpress.** `services/aliexpress-exchange` wymaga pliku SDK, który AliExpress wydaje osobno dla każdej aplikacji
  i którego nie wolno rozpowszechniać ([skąd go wziąć](services/aliexpress-exchange/libs/README.md)).
- **Brak danych.** Nie ma produktów, sklepów, zamówień ani kont. Nazwy w testach i przykładach są zmyślone.

Co zostało sprawdzone i w jaki sposób: [docs/verification.md](docs/verification.md).

## Testy

```bash
bun install
bun run typecheck
bun run test                                             # testy jednostkowe
TEST_DATABASE_URL=postgres://… bunx vitest run --no-file-parallelism   # z PostgreSQL
cd runtime && npm ci && npm test
```

Testy z bazą potrzebują osobnej, pustej bazy (czyszczą tabele) i trwają około 10 minut. Testy frontendu wypisują dużo
komunikatów happy-dom o ramkach; to nie są błędy.

CI (`.github/workflows/`) uruchamia je na czystej maszynie, buduje oba obrazy, stawia całość przez `docker compose`
i sprawdza logowanie, stan usług i dane pokazowe. Drugi workflow buduje i testuje serwisy Javy.

## Język

Produkt powstał z myślą o polskim rynku: interfejs, prompty agentów oraz większość komentarzy i nazw w kodzie są po polsku.
Dokumentacja uruchamiania jest po angielsku.

## Licencja

[PolyForm Noncommercial 1.0.0](LICENSE): kod wolno czytać, uruchamiać i zmieniać do celów niekomercyjnych.
