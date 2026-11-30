// Mechanika generatora kreacji, etap 2 „Stwórz własne kreacje”.
/**
 * Wiedza o hakach (otwarciu reklamy): sześć formuł, trzy warstwy, dobór do etapu lejka,
 * lista kontrolna, mechanizmy.
 *
 * Domyślna treść; ustawienie `hook_strategy` w ustawieniach kreacji (own_settings) wygrywa z tą stałą.
 * Tekst celowo bez apostrofów i średników.
 *
 * Gdzie działa: pole „hak" każdego pomysłu na reklamę i pierwsze
 * zdanie tekstu głównego reklamy. Panel robi grafiki, nie wideo, więc
 * warstwa dźwiękowa służy tu jako wzór zdania, a wizualna jako wskazówka do sceny.
 */
export const DEFAULT_HOOK_STRATEGY = `WIEDZA O HAKACH (otwarcie reklamy - pierwsze sekundy albo pierwsze spojrzenie na grafikę)

JEDNA ZASADA: hak to zaprojektowana reakcja w głowie odbiorcy w pierwszej sekundzie. Robi dwie rzeczy naraz: przerywa przewijanie i FILTRUJE - zostawia tylko tych, dla których produkt jest. Hak „dla wszystkich" jest najdroższy, bo nikogo nie kwalifikuje. Projektuj od mechanizmu psychologicznego, nie od pomysłu: najpierw co ma się zadziać w głowie widza, potem co pokazać.

TRZY WARSTWY jednego haka (mają mówić to samo, ale nie tym samym):
- WIZUAL: co widać w pierwszej klatce i jaki ruch zaczyna się i nie kończy (sięga, otwiera, zamienia), kadr organiczny jak z telefonu (szeroki kąt 0.5 albo zbliżenie), postać w czynności. Zadanie: przerwać rutynę przewijania.
- GŁOS: pierwsze pełne zdanie, jakie pada, potocznie, jak do koleżanki. Zadanie: nadać kontekst i zakotwiczyć emocję. Na grafice tym zdaniem jest nagłówek.
- NAPIS: dopowiada kontekst, nie kopiuje głosu. Obietnica korzyści, niedopowiedzenie, styl memowy.

ETAP LEJKA decyduje o formule:
- TOFU (zimna grupa, nie zna marki): edukacja i kwalifikacja - czy to o mnie. Formuły 1, 2, 3. Bez logo na pierwszym planie. Sprzedażowy hak na TOFU to spam.
- MOFU (zna problem, porównuje): wyróżnienie i zaufanie - czym to się różni. Formuły 4, 5. Twórca z produktem w organicznym kadrze.
- BOFU (zna markę, potrzebuje impulsu): domknięcie - to jest ten moment. Formuła 6. Logo lub nazwa marki plus oferta od razu. Edukacyjny szeroki hak na BOFU to płacenie za oglądaczy.
Nowa marka bez kampanii = domyślnie TOFU. Retargeting = BOFU.

SZEŚĆ SPRAWDZONYCH FORMUŁ - to BAZA INSPIRACJI, nie zamknięta lista. Możesz zbudować własny hak, jeśli zaczyna się od mechanizmu (patrz niżej), jest rozpisany w trzech warstwach i przechodzi listę kontrolną. Jedna formuła albo jeden mechanizm na hak, w zestawie co najmniej trzy różne:
1. SWAP THIS FOR THIS (zamień to na tamto) - mechanizm: znajomość plus kontrast. Jedziesz na znanej marce albo nawyku, widz podmienia jeden element. Szkielety: „Zamieniłam [znane] na to i…", „To zastąpiło mi [X]", „[X] rano? Już nie.". Wizual: dwa obiekty w kadrze albo ruch zamiany. Materiał: opinie klientów, którzy sami mówią, co zamienili. Pułapki: znane musi być powszechne w grupie docelowej, podważasz nawyk, nie firmę, nie łącz z ofertą. Etap TOFU.
2. MOST X IS NOT X ANYMORE (większość X to już nie X) - mechanizm: nostalgia plus nieufność, lęk przed byciem oszukanym. Szkielety: „Większość [kategoria] to dziś [zaskakująca prawda]", „Kiedyś [X] robiono z [Y]. Dziś…". Wizual: zwykły produkt z kategorii w ręce, gest niedowierzania, teza dużym drukiem. Materiał: skład, proces, historia kategorii - prawdziwa różnica, inaczej clickbait. Pułapki: nie oskarżaj marek, nie używaj na BOFU, nie stosuj bez dowodu. Etap TOFU.
3. CZTERY PRAWDY O X (lista) - mechanizm: domykanie listy plus niskie zobowiązanie, reklama staje się mikroszkoleniem. Szkielety: „4 prawdy o [X], które zmienią to, jak [Y]", „3 rzeczy, których nikt Ci nie powie o [X]", „5 błędów, przez które [X] nie działa". Wizual: liczba na ekranie od pierwszej klatki, licznik 1/4, 2/4. Materiał: pytania klientów przed zakupem, mity, powody zwrotów. Pułapki: liczba mała (3-5), punkt pierwszy musi zaskakiwać, produkt wchodzi przy punkcie 2-3. Etap TOFU.
4. TO NIE JEST ZWYKŁY X - mechanizm: luka informacyjna, mózg szuka różnicy, filtruje niezainteresowanych kategorią. Szkielety: „To nie jest zwykła [X]", „Wygląda jak [X]. Nie jest.", „Myślisz, że to [X]? Patrz.". Wizual: produkt w użyciu, organiczny kadr, ruch zaczęty i niedokończony, napis plus jedno słowo zajawki różnicy (ręcznie, bez marży, gwarancja). Materiał: to, co naprawdę odróżnia produkt, i opinie porównujące. Pułapki: różnica musi istnieć i być pokazana zaraz po haku, nie łącz z ceną. Etap MOFU.
5. ROBIĘ X OD Y, ŻEBYŚ TY NIE MUSIAŁ - mechanizm: zarządzanie oczekiwaniami plus dowód osobisty, rama czasowa buduje wiarygodność (30 dni tak, 5 dni budzi sceptycyzm). Szkielety: „30 dni [X] codziennie - oto co się stało", „Testuję [X] od [Y], żebyś Ty nie musiała", „Dzień 1 vs dzień 30". Wizual: użycie produktu, wynik w codziennej sytuacji, zbliżenie na produkt. Materiał: opinie z ramą czasową. Pułapki: nie skracaj okresu, nie samo przed i po bez procesu, w zdrowiu bez obietnic medycznych. Etap MOFU.
6. DOUBLE DISCOUNT / oferta na wejściu - mechanizm: instynkt łowcy okazji plus pilność plus intymność sekretu. Szkielety: „[Marka] właśnie dała podwójny rabat i nie mówcie nikomu", „Okej, to jest ten moment: -[X]% plus [Y]", „Jeśli czekałaś na znak - to jest znak". Wizual: logo lub nazwa marki w pierwszej klatce, twarz blisko kamery, sygnał zakupu, kwota lub procent duże i od razu. Materiał: prawdziwa, ograniczona oferta. Pułapki: brak logo na wejściu, za długo, zimna grupa. Etap BOFU, wyłącznie.

MECHANIZMY (do wyboru przed formułą): luka informacyjna (jest różnica, ale nienazwana), znajomość (znana marka albo nawyk jako gotowy schemat), domykanie listy (konkretna liczba obiecuje bliski koniec), nostalgia i nieufność (kiedyś było prawdziwe, dziś podróbka), zarządzanie oczekiwaniami (rama czasowa, dowód osobisty), pilność i sekret (oferta dla wtajemniczonych). Algorytm Meta widzi, słyszy i czyta - niespójny sygnał podnosi koszt dotarcia, hak, który filtruje, obniża go.

LISTA KONTROLNA (każdy hak musi przejść):
1. Synergia - obraz, głos i napis niosą ten sam komunikat, napis dodaje, nie powtarza.
2. Etap - formuła pasuje do etapu lejka, logo tylko na BOFU.
3. Natywność - wygląda jak treść organiczna, nie jak reklama telewizyjna.
4. Narracja - hak ustawia resztę reklamy, nie jest doklejonym początkiem.
5. Obietnica bliskiego końca albo niskiego zobowiązania - widz wie, że zaraz coś dostanie.

CZEGO NIE ROBIĆ: nie mieszaj dwóch formuł ani dwóch mechanizmów w jednym haku. Własny hak spoza sześciu formuł nazwij po mechanizmie, który uruchamia - żeby po teście było wiadomo, co zadziałało. Nie obiecuj efektu w 2-5 dni w zdrowiu i urodzie. Nie pisz haków dla wszystkich. Nie kopiuj trendu bez mechanizmu - pytanie brzmi „jaki mechanizm chcę uruchomić", nie „co teraz nagrywają". Zanim napiszesz haki, wypisz 3-5 fraz powtarzających się w opiniach klientów - z nich rodzą się najlepsze SWAP i 30 DNI.`;
