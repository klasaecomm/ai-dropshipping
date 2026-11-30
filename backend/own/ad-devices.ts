// Mechanika generatora kreacji, etap 2 „Stwórz własne kreacje”.
/**
 * CHWYTY, NA KTÓRYCH STOI TEKST GŁÓWNY REKLAMY.
 *
 * PO CO TO ISTNIEJE: bez osobnego autora „Tekst główny" w kreatorze kampanii
 * brałby domyślnie `short_desc` marki — zdanie o tym, co firma sprzedaje, czyli
 * opis katalogowy pod grafiką, która mówi o zupełnie innym problemie klienta.
 *
 * Research — awatar, przekonania, bóle, cytaty klientów — ma dochodzić także do
 * tekstu, bo to tekst decyduje, czy ktoś przestanie przewijać.
 *
 * DLACZEGO LISTA CHWYTÓW, A NIE JEDEN PROMPT „NAPISZ DOBRY TEKST": bo „dobry tekst"
 * nie jest instrukcją. Każdy z tych chwytów ma inny warunek wejścia — inny stan
 * klienta, przy którym działa. Podanie ich modelowi razem z warunkami zamienia
 * pisanie w dobór narzędzia do sytuacji, a nie w losowanie tonu.
 *
 * Wszystkie pochodzą z praktyki direct response i wszystkie są sprawdzalne na
 * researchu produktu: jeśli w awatarze nie ma sprawcy bólu, „czarny charakter"
 * po prostu nie ma czego obsadzić.
 */
export type Chwyt = {
  id: string;
  nazwa: string;
  /** Kiedy ten chwyt ma sens — model dobiera po tym, nie po guście. */
  kiedy: string;
  /** Z czego zbudowany jest tekst. Szkielet, nie szablon do wypełnienia. */
  szkielet: string;
};

export const CHWYTY: Chwyt[] = [
  {
    id: "czarny_charakter",
    nazwa: "Czarny charakter i wybawca",
    kiedy:
      "ból ma konkretnego SPRAWCĘ, którym nie jest klient — resztka szamponu, kurz, wilgoć, tania konstrukcja",
    szkielet:
      "Najpierw nienawidzimy sprawcy: co robi, po czym go poznać, czym się kończy. Dopiero potem wchodzi produkt i odbiera mu robotę. Klient jest ofiarą, nie winnym; produkt jest narzędziem, nie bohaterem samym w sobie.",
  },
  {
    id: "mit_i_sprostowanie",
    nazwa: "Mit i sprostowanie",
    kiedy: "klient od lat robi coś w dobrej wierze i to właśnie jest źródłem problemu",
    szkielet:
      "Zdanie, które obala powszechne przekonanie („twój pies nie jest brudny — jest niedopłukany”), potem wyjaśnienie, dlaczego tak jest, potem co z tym zrobić. Sprostowanie musi być SPRAWDZALNE w researchu, nie efektowne.",
  },
  {
    id: "to_nie_twoja_wina",
    nazwa: "To nie twoja wina",
    kiedy: "klient obwinia siebie: że się nie stara, że nie umie, że mu się nie chce",
    szkielet:
      "Zdejmujemy winę i przenosimy ją na narzędzie albo warunki. Ulga jest tu obietnicą samą w sobie; produkt pojawia się jako to, czego brakowało, a nie jako kolejny wysiłek do podjęcia.",
  },
  {
    id: "bol_podkrecenie_ulga",
    nazwa: "Ból, podkręcenie, ulga",
    kiedy: "ból jest codzienny i oczywisty, ale klient się z nim pogodził",
    szkielet:
      "Nazwać ból tak, jak mówi o nim klient. Podkręcić: pokazać, co jeszcze za sobą ciągnie. Dopiero potem ulga — konkretna, mierzalna, nie ogólna.",
  },
  {
    id: "przed_po_most",
    nazwa: "Przed, po i most",
    kiedy: "różnica jest widoczna i szybka, a klient nie wierzy, że u niego też",
    szkielet:
      "Jak jest teraz (jego słowami). Jak będzie (konkretnie, bez przymiotników). Most: co dokładnie się zmienia i dlaczego to działa. Most jest najważniejszy — bez niego „po” brzmi jak obietnica bez pokrycia.",
  },
  {
    id: "historia",
    nazwa: "Historia jednej osoby",
    kiedy: "w researchu są cytaty klientów albo konkretna sytuacja z życia",
    szkielet:
      "Pierwsza osoba, jedna scena, czas przeszły. Zaczyna się w środku zdarzenia, nie od przedstawiania się. Produkt wchodzi jako zwrot akcji, a kończy się tym, co się zmieniło — nie zachwytem.",
  },
  {
    id: "mechanizm",
    nazwa: "Mechanizm",
    kiedy: "produkt ma konkretne „dlaczego to działa”, którego konkurencja nie ma",
    szkielet:
      "Dlaczego dotychczasowe sposoby zawodzą — mechanicznie, nie ogólnikowo. Potem czym ten produkt się różni. Dla klienta, który już próbował i mu nie wyszło.",
  },
  {
    id: "koszt_zaniechania",
    nazwa: "Koszt zaniechania",
    kiedy: "nicnierobienie kosztuje więcej niż produkt — w pieniądzach, czasie albo zdrowiu",
    szkielet:
      "Policzyć, ile kosztuje zostawienie tego tak, jak jest. Liczba ma być z researchu, nie zmyślona. Produkt jako mniejszy wydatek, nie jako przyjemność.",
  },
  {
    id: "my_kontra_oni",
    nazwa: "My kontra oni",
    kiedy: "klient zna alternatywy i każda ma wadę, którą czuje na własnej skórze",
    szkielet:
      "Wymienić alternatywy z ich prawdziwymi wadami — bez pogardy, bo klient ich używa. Potem czym ten produkt je zastępuje. Uczciwie: nie deprecjonujemy tego, co komuś działa.",
  },
  {
    id: "zbicie_obiekcji",
    nazwa: "Zbicie obiekcji",
    kiedy: "jedna konkretna obiekcja z przekonań klienta blokuje zakup",
    szkielet:
      "Powiedzieć obiekcję głośno, jego słowami, zanim on ją pomyśli. Potem odpowiedź: dowód, gwarancja albo mechanizm. Nigdy zaprzeczenie bez pokrycia.",
  },
  {
    id: "lista_sygnalow",
    nazwa: "Lista sygnałów",
    kiedy: "problem bywa nierozpoznany — klient go ma, ale nie wie, że to on",
    szkielet:
      "Krótka lista objawów, które klient rozpozna u siebie. Każdy z życia, nie z ulotki. Na końcu: co je łączy i co z tym zrobić.",
  },
];

export const CHWYTY_LISTA = CHWYTY.map((c) => `- ${c.id} (${c.nazwa}) — ${c.kiedy}`).join("\n");
