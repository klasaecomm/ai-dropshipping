# Nazwy kampanii, zestawów i reklam w Meta = DNA kreacji

Nazwa w Menedżerze reklam mówi, co to za kreacja, bez jej otwierania. Każde pole to zmienna, po której da się filtrować
i ciąć wyniki: który kąt działa w którym kraju, który format i styl daje sprzedaż, która osoba w filmie wygrywa.
Nazwy składa kod (`backend/meta-naming.ts`), nikt ich nie wpisuje ręcznie i nie ma dodatkowego wywołania AI.

## Wzory

```
kampania  MARKA_KRAJ_SPRZEDAZ_DATA
zestaw    MARKA_KRAJ_ZDJECIA  |  MARKA_KRAJ_WIDEO
          MARKA_KRAJ_ZDJECIA_DATA-GGMM        („Nowy zestaw”, MIESZANY przy wideo i zdjęciach razem)
reklama   MARKA_KRAJ_KREACJA_TEST_FORMAT_KAT_STYL_SWIADOMOSC_MODEL_DATA
```

Przykłady dla marki `LAMPIO`:

```
LAMPIO_PL_SPRZEDAZ_2026-10-26
LAMPIO_PL_ZDJECIA
LAMPIO_PL_W11_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26
LAMPIO_PL_W50_NOWA_ZDJ-4X5_BRAK_EXPLAINER_BRAK_BRAK_2026-10-26
LAMPIO_PL_W2_NOWA_ZDJ-4X5_BRAK_NATIVE_BRAK_BRAK_2026-10-20
```

oraz wzory innych typów: film UGC `MARKA_PL_W61_NOWA_UGC-9X16_BRAK_BRAK_BRAK_KOBIETA_2026-10-28`, kopia reklamy
konkurencji `MARKA_DE_K000110_KOPIA_WIDEO-9X16_BRAK_BRAK_BRAK_BRAK_2026-10-20`.

Zasady: pola rozdziela `_`, w polu tylko wielkie litery ASCII, cyfry i `-` (polskie znaki zamienione: Ł→L, Ż→Z…).
Nieznane pole to `BRAK`, więc reklama ma zawsze 10 pól na tych samych pozycjach — podział nazwy po `_` w eksporcie
z Meta daje kolumny arkusza. Pola mają własne limity (marka 20, kąt 20, styl 16 znaków), nazwa reklamy mieści się
w 200 znakach. W kampanii nazwy są niepowtarzalne: ta sama kreacja drugi raz dostaje `-2` w polu KREACJA (`W11-2`).

## Pola reklamy

| Pole | Odpowiednik w arkuszu wyników | Skąd | Wartości |
|---|---|---|---|
| MARKA | PRODUCT | nasza marka sklepu albo zatwierdzona marka produktu | `LAMPIO` |
| KRAJ | AUDIENCE (kierowanie) | rynek kampanii (`marketTag`) | `PL`, `DE`, `BE-FR`, `CH-DE` |
| KREACJA | VARIATION | własna: `W` + `own_creatives.numer` (+`-wariant`; starsza wersja z `versions` ma ten sam numer); kopia: `K` + 6 ostatnich znaków `source_ad_id` | `W11`, `K000110` |
| TEST | TEST TYPE | własna z researchu i inne nowe: `NOWA`; `own_concepts.source = variation` albo wariant: `WARIANT`; kopia reklamy konkurencji: `KOPIA` | `NOWA`, `WARIANT`, `KOPIA` |
| FORMAT | FORMAT | rodzaj (zdjęcie `ZDJ`, film UGC `UGC`, wideo kopii `WIDEO`, karuzela `KARUZ`) + proporcje (`own_concepts.aspect`, u kopii `format`) | `ZDJ-4X5`, `UGC-9X16` |
| KAT | ANGLE | grupa angle'a kreacji (`own_concepts.editorial.angle_grupa`, „Grupuj według angle'a” w Reklamach), bez spójników | `SUCHA-SWEDZACA-SKORA`; bez grupy `BRAK` |
| STYL | AD | oprawa autora (`editorial.opus.art`), a bez niej format z biblioteki (`format_id`) | `POSTER`, `NATIVE`, `SPLIT`, `EXPLAINER` |
| SWIADOMOSC | AWARENESS | nie zapisujemy poziomu świadomości | `BRAK` |
| MODEL | MODEL | płeć osoby filmu UGC (`editorial.film.plan.presenter.voice.gender`) | `KOBIETA`, `MEZCZYZNA`, `BRAK` |
| DATA | DELIVERY DATE | dzień powstania pliku kreacji, który poszedł do Meta (strefa Warszawy) | `2026-10-26` |

Kąt to jedyne pole, które wymaga wcześniejszego grupowania: pojedyncza kreacja ma własny, długi „powód zakupu”, więc
wspólny kod dla kilku kreacji daje dopiero grupa angle'a (3–6 na produkt). Produkty bez grupowania mają `BRAK` — po
„Grupuj według angle'a” nowe kampanie i przepisanie nazw biorą grupę. Pole SWIADOMOSC zostaje w nazwie (`BRAK`), żeby
pozycje pól nie zmieniły się, gdy zaczniemy je zapisywać.

## Gdzie powstają nazwy

- Start kampanii z panelu, pakiet krajów i wstrzymane kampanie krajów tworzone przez serwer (`product-finale.ts`) —
  wszystkie przez `launchPayload` w `backend/meta-launch.ts` (DNA z `creativeDna`).
- „Nowy zestaw” (`appendAdSet`) — zestaw ze znacznikiem czasu, reklamy niepowtarzalne względem tych, które już są w kampanii.
- Dokańczanie niepełnej kampanii z nieudanego startu — nazwy z planu startu.

„Uruchom kampanię” rozpoznaje zestaw wideo i zdjęć po typie w nazwie (`adSetMedia`) — w nowych i dawnych nazwach
(„Marka — PL — zdjęcia”).

## Istniejące kampanie

`tools/rename-campaigns.ts` (w obrazie: `node dist/tools/rename-campaigns.js`) przepisuje nazwy kampanii aplikacji:

```
node dist/tools/rename-campaigns.js                    # podgląd: same odczyty, plan from → to
node dist/tools/rename-campaigns.js --launch=<id>      # jedna kampania (meta_launches.id)
node dist/tools/rename-campaigns.js --apply            # zmiana nazw w Meta, odstęp 2 s między zapisami
node dist/tools/rename-campaigns.js --apply --gap-ms=5000
```

Kampania: `PATCH /bff/meta/accounts/{konto}/campaigns/{id}` z `{name}`, reklama: `PATCH …/ads/{id}` z `{name}`
(bramka Meta przyjmuje `name` także dla zestawów, ale BFF nie ma `PATCH …/adsets/{id}` — zestawy zostają ze starą
nazwą i są w podglądzie jako `unsupported`). Przebieg jest idempotentny (nazwa równa docelowej jest pomijana), pierwszy
błąd limitu Meta go zatrzymuje (reszta `pending`, kolejne uruchomienie dokończy), a po każdej zmianie zlecenie w bazie
(`meta_launches.payload`, `meta_adset_appends.payload`) dostaje nową nazwę. Reklama dodana poza panelem (bez zapisu
kreacji) ma status `unknown` i zostaje bez zmian.

## Jak zmienić konwencję

1. Kody i kolejność pól: `backend/meta-naming.ts` (`adName`, `ownDna`, `copyDna`).
2. Testy: `backend/meta-naming.test.ts`, `backend/meta-launch.test.ts`.
3. Istniejące kampanie: podgląd narzędziem, potem `--apply`.
