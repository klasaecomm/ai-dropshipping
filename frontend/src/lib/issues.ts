import { classifyFailure } from "../../../shared/failure-reason";
export type IssueContext = {
  status?: number;
  stage?: string;
  canResume?: boolean;
  blocked?: boolean;
  modelContinuation?: boolean;
  responseContinuation?: boolean;
  responseRestart?: boolean;
  hasLogo?: boolean;
  hasSavedAssets?: boolean;
  partial?: boolean;
};
export type UserIssue = {
  title: string;
  description: string;
  nextStep: string;
};

const technical =
  /\bHTTP\b|\b(?:TypeError|SyntaxError|Exception|ECONN\w*|ETIMEDOUT|EAI_AGAIN|JSON|schema|stack|provider)\b|https?:\/\/|\/(?:api|tmp|data)\//i;
const networkFailure =
  /failed to fetch|fetch failed|network|load failed|ECONN\w*|EAI_AGAIN|socket hang up|połączy/i;

/** Skończyły się kredyty u dostawcy generowania (Higgsfield) — kopia nie powstanie, dopóki ktoś nie doładuje konta. */
export const PROVIDER_CREDITS = /out of credits|niewystarczaj\w* saldo|insufficient credits/i;

/** Własny produkt bez wskazanej marki konkurencji (stary i nowy komunikat serwera). */
export const NO_COMPETITOR = /Podaj markę, na której reklamach się wzorujemy|Brakuje marki konkurencji/;

/** Historical provider errors stay in the audit log; the UI explains the outcome. */
export function explainIssue(
  value: unknown,
  context: IssueContext = {},
): UserIssue {
  const raw = typeof value === "string" ? value : "";
  let issue: UserIssue = {
    title: "Nie udało się dokończyć pracy",
    description: "Wystąpił problem podczas wykonywania tej operacji.",
    nextStep: "Spróbuj ponownie za chwilę.",
  };
  if(context.partial){
    issue={title:"Ten etap nie jest jeszcze kompletny",description:context.stage==='supplier'?"Nie potwierdzono jeszcze oferty dokładnie tego produktu z ceną i dostawą.":context.stage==='creatives'?"Część materiałów wymaga jeszcze przygotowania lub oceny.":"Zapisany wynik wymaga jeszcze uzupełnienia.",nextStep:"Wznów pracę z zapisanych danych."};
  }

  if (/^(Wybierz markę konkurencji z listy|Znaleziono \d+ pasujących marek)/.test(raw)) {
    return {
      title: "Wybierz markę konkurencji",
      description: "Panel znalazł w GetHookd marki, które reklamują podobny produkt.",
      nextStep: "Kliknij „Wybierz” przy właściwej marce albo wpisz markę, sklep lub profil w karcie „Konkurent”.",
    };
  }
  if (/^Nie powstały propozycje angle'i/.test(raw)) {
    const why = raw.replace(/^Nie powstały propozycje angle'i\.?\s*/, "").trim();
    return {
      title: "Nie powstały propozycje angle'i",
      description: why || "AI nie oddało propozycji.",
      nextStep: /AI odmówiło/.test(why) ? "AI nie robi angle'i sprzedażowych dla akcesoriów do palenia — przy takim produkcie zostają kreacje pokazujące sam produkt (z formatu albo Twój pomysł)." : "Spróbuj ponownie albo podpowiedz kierunek.",
    };
  }
  if (/^Nie powstał żaden pomysł/.test(raw)) {
    const why = raw.replace(/^Nie powstał żaden pomysł\.\s*/, "").trim();
    return {
      title: "Nie powstał żaden pomysł",
      description: why || "AI nie oddało żadnego pomysłu.",
      nextStep: /wybranego formatu/.test(why) ? "Wybierz inny format albo „Z researchu” — tam AI samo dobiera typ reklamy."
        : /AI odmówiło/.test(why) ? "Zmień pomysł: AI nie robi reklam, które pokazują palenie, tytoń ani ich imitację." : "Spróbuj ponownie albo zmień ustawienia generatora.",
    };
  }
  // Środowisko wykonawcze nie dopuszcza aplikacji do maszyny z zalogowanym Instagramem/Facebookiem (aplikacji nie ma na liście
  // uprawnionych do tej maszyny) — zlecenie nie ruszyło; to blokada dostępu, nie błąd produktu.
  if (/may not use worker ([\w.-]+)/i.test(raw)) {
    const worker = raw.match(/may not use worker ([\w.-]+)/i)?.[1] ?? "dedykowanej";
    return {
      title: "Brak dostępu do maszyny z zalogowanym Instagramem",
      description: `Środowisko wykonawcze nie pozwala tej aplikacji używać maszyny ${worker}, więc zlecenie nie ruszyło i nic nie zapłacono.`,
      nextStep: "Dostęp nadaje się w konfiguracji środowiska wykonawczego (lista maszyn aplikacji). Po nadaniu wybierz „Szukaj ponownie”.",
    };
  }
  // Wylogowany Instagram zgłoszony przez agenta albo ostatnie sprawdzenie logowania (backend instagram-login.ts).
  if (/^Instagram w Chrome maszyny/.test(raw)) {
    return { title: "Instagram wymaga zalogowania", description: raw.replace(/\s*(Szukania|Pobierania) nie uruchomiono\.?$/, ""), nextStep: /(Szukania|Pobierania) nie uruchomiono/.test(raw) ? `${/Pobierania/.test(raw) ? "Pobierania" : "Szukania"} nie uruchomiono — nic nie zapłacono.` : "" };
  }
  if (PROVIDER_CREDITS.test(raw)) {
    return {
      title: "Skończyły się kredyty w Higgsfield",
      description: "Kopie filmów nie powstały (nic nie pobrano). Kopii obrazów to nie blokuje.",
      nextStep: "Doładuj kredyty Higgsfield, potem kliknij „Skopiuj od nowa”, żeby powstały też filmy.",
    };
  }
  if (NO_COMPETITOR.test(raw) && /nie ma reklam podobnego produktu/.test(raw)) {
    const tried = raw.match(/\(szukano: ([^)]+)\)/)?.[1];
    return {
      title: "Panel nie znalazł konkurencji",
      description: `Brak reklam podobnego produktu w GetHookd${tried ? ` (${tried})` : ""}.`,
      nextStep: "Wpisz markę, sklep albo profil w karcie „Konkurent” i kliknij „Szukaj reklam”.",
    };
  }
  if (NO_COMPETITOR.test(raw)) {
    return {
      title: "Brakuje marki konkurencji",
      description: "Produkt dodano ręcznie, więc panel nie wie, czyje reklamy pobrać.",
      nextStep: "Wpisz markę, sklep albo profil w karcie „Konkurent” i kliknij „Szukaj reklam”. „Wznów” tego nie naprawi.",
    };
  }
  if (/nieprawidłowe hasło/i.test(raw)) {
    return {
      title: "Nie udało się zalogować",
      description: "Hasło jest nieprawidłowe.",
      nextStep: "Sprawdź hasło i spróbuj ponownie.",
    };
  }
  if (context.status === 401 || /zaloguj się|sesja wygasła/i.test(raw)) {
    return {
      title: "Zaloguj się ponownie",
      description: "Twoja sesja wygasła.",
      nextStep: "Zaloguj się, aby wrócić do zapisanych produktów.",
    };
  }
  // AI odrzuciło zlecenie, zanim je przyjęło: nic nie naliczono, panel wznawia sam.
  // Teksty są krótkie i aktualne: AI działa w środowisku wykonawczym.
  if (/chwilowo nie przyjmuje zleceń|gateway is restarting/i.test(raw)) {
    return {
      title: /overloaded|at capacity/i.test(raw) ? "Serwery AI były przeciążone" : "AI było chwilowo niedostępne",
      description: "Zlecenia nie przyjęto — nic nie wykonano ani nie naliczono.",
      nextStep: "Panel wznowi etap sam za kilka minut. Możesz też od razu wybrać „Wznów z zapisanych danych”.",
    };
  }
  // Własne kreacje: krok z „overloaded” panel wznawia sam, jak przerwaną odpowiedź.
  if (context.stage === "own" && /overloaded|at capacity/i.test(raw)) {
    return {
      title: "Serwery AI były przeciążone",
      description: "Gotowe kroki są zapisane.",
      nextStep: "Panel wznowi etap sam za kilka minut (do 3 prób). Jeśli dalej stoi, wybierz „Wznów z zapisanych danych”.",
    };
  }
  // Odpowiedź AI urwana w trakcie kroku: panel wznawia sam.
  // Tylko błąd zapisany w etapie; zerwana sieć przy kliknięciu w panelu to co innego.
  if (context.stage && /^(fetch failed|terminated)|other side closed|ECONNRESET|UND_ERR_SOCKET|socket hang up|stream (error|disconnected)|stream closed before/i.test(raw)) {
    return {
      title: "Odpowiedź AI urwała się",
      description: "Krok się nie dokończył; jego koszt czeka na potwierdzenie.",
      nextStep: "Panel wznowi etap sam za kilka minut (do 3 prób). Jeśli dalej stoi, wybierz „Wznów z zapisanych danych”.",
    };
  }
  if (/zbyt wiele prób logowania/i.test(raw)) {
    return {
      title: "Zrób chwilę przerwy",
      description: "Wykonano zbyt wiele prób logowania.",
      nextStep: "Spróbuj ponownie za 15 minut.",
    };
  }
  if (
    /nierozliczon|nieznany wynik|wynik .*niepewn|trwa wywołanie|najpierw trzeba je rozliczyć/i.test(
      raw,
    )
  ) {
    issue = {
      title: "Czekamy na potwierdzenie poprzedniej próby",
      description: "Nie wiadomo, czy poprzednia operacja się skończyła.",
      nextStep: "Kliknij „Wznów”, żeby ją dokończyć — potem uruchomisz kolejną.",
    };
  }
  // A provider's overload is more useful to the person than the appended audit caveat.
  if (
    /overload|przeciąż|rate.?limit|too many requests|HTTP (429|502|503)\b/i.test(
      raw,
    ) ||
    (!networkFailure.test(raw) && [429, 502, 503].includes(context.status ?? 0))
  ) {
    // Który limit albo usługa.
    const failure = classifyFailure(raw);
    const known = ["ai_limit", "ai_pool", "ai_overload", "service_limit", "meta", "aliexpress"].includes(failure.category);
    const base = /overload|przeciąż|429|rate.?limit|too many requests/i.test(raw)
      ? "Serwer obsługujący ten etap jest chwilowo przeciążony"
      : "Serwer obsługujący ten etap nie odpowiedział prawidłowo";
    // Kody HTTP zostają w dzienniku; na ekranie usługa, konto, maszyna i kiedy minie.
    const detail = failure.detail.split(", ").filter((part) => part && !/^HTTP \d{3}$/.test(part)).join(", ");
    issue = {
      title: known ? failure.title : "Usługa jest chwilowo niedostępna",
      description: `${base}${detail ? ` (${detail})` : ""}.`,
      nextStep: known ? failure.hint : "Spróbuj ponownie za chwilę.",
    };
  } else if (
    /HTTP (408|504)\b|timeout|timed?\s*out|nie odpowiedzi(?:ał|ała)|upłynął limit czasu|przekroczono czas|utracono odpowiedź/i.test(
      raw,
    ) ||
    [408, 504].includes(context.status ?? 0)
  ) {
    issue = {
      title: "Nie otrzymaliśmy odpowiedzi na czas",
      description: "Usługa odpowiadała zbyt długo.",
      nextStep: "Spróbuj ponownie za chwilę.",
    };
  } else if (networkFailure.test(raw)) {
    issue = {
      title: "Nie udało się połączyć z usługą",
      description:
        "Połączenie zostało przerwane lub usługa jest chwilowo niedostępna.",
      nextStep: "Spróbuj ponownie za chwilę.",
    };
  } else if (/wdrożeni|aktualizacj|proces został przerwany/i.test(raw)) {
    issue = {
      title: "Praca została przerwana",
      description:
        "Aplikacja została zaktualizowana przed zakończeniem tego etapu.",
      nextStep: "Wznów pracę z zapisanych danych.",
    };
  } else if (
    /limit.*(?:budżet|koszt|rezerw|krok)|brak rezerwy|wykorzystała limit/i.test(
      raw,
    )
  ) {
    issue = /limit rezerw kosztu|limit budżetu/i.test(raw) ? {
      title: "Osiągnięto limit kosztu tego etapu",
      description: "Praca stanęła na limicie zarezerwowanego kosztu.",
      nextStep: "Kliknij „Zwiększ limit o 10 USD i wznów” — praca pójdzie dalej z zapisanych danych.",
    } : {
      title: "Osiągnięto limit tego etapu",
      description: "Ten etap wykorzystał dostępny limit pracy lub kosztu.",
      nextStep: "Sprawdź zapisane wyniki przed rozpoczęciem kolejnej próby.",
    };
  } else if (/nie przygotowano.*podglądu|render|chromium/i.test(raw)) {
    issue = {
      title: "Podgląd sklepu nie jest jeszcze gotowy",
      description: "Nie udało się przygotować widoku strony produktu.",
      nextStep: "Wznów przygotowanie podglądu.",
    };
  } else if (/logo wymaga|nie można zweryfikować.*logo/i.test(raw)) {
    issue = {
      title: "Logo czeka na ocenę lub poprawę",
      description: "Logo nie ma jeszcze potwierdzonej gotowości.",
      nextStep: "Dokończ ocenę istniejącego logo.",
    };
  } else if (
    /materiał sklepu|zasób HTTP|strona źródłowa|poza limitem|limit wielkości|nie pobrano/i.test(
      raw,
    )
  ) {
    issue = {
      title: "Nie pobrano wszystkich materiałów",
      description:
        "Część plików źródłowych była niedostępna lub zbyt duża do pobrania.",
      nextStep: "Wznów pobieranie brakujących materiałów.",
    };
  } else if (
    !technical.test(raw) &&
    /^(Najpierw |Nie potwierdzono |Brak potwierdzen|Wymagana |Ten etap |Nie znaleziono |Tworzenie stron |Nie udało się odczytać odpowiedzi|Wpisz nazwę marki|Wpisz od |Link z Facebooka|To link do AliExpress|W tym linku GetHookd|Konkurencję wskazuje|Reklama z tego linku|To (nazwa marki|adres sklepu|profil|link do|nie jest poprawny)|Z tego linku |Najwyżej |Plik „|Logo może|Dodaj plik|„|Link do AliExpress|Nie ma takiego materiału|Konkurencja: |Adres zapisany)/.test(
      raw,
    )
  ) {
    issue = { title: "Ten krok wymaga uwagi", description: raw, nextStep: "" };
  }

  if (context.hasLogo) {
    if (/ocena|wizual|inspect_media|logo/i.test(raw))
      issue.title = "Ocena logo nie została dokończona";
    issue.description += " Logo jest zapisane i nadal możesz je obejrzeć.";
  } else if (context.hasSavedAssets) {
    issue.description += " Dotychczasowe materiały są zapisane.";
  }
  if (context.responseContinuation) {
    issue.nextStep =
      "„Wznów z zapisanych danych” dokończy brakującą ocenę, „Wygeneruj nową wersję” zleci nową; koszt poprzedniej próby pozostaje niepotwierdzony.";
  } else if (context.responseRestart) {
    issue.nextStep = "Wybierz „Wygeneruj nową wersję”. Zapisane pliki zostają; koszt poprzedniej próby pozostaje niepotwierdzony.";
  } else if (context.blocked) {
    issue.nextStep =
      "Najpierw trzeba sprawdzić wynik poprzedniej próby — start od nowa jest zablokowany, żeby nie naliczyć kosztu drugi raz.";
  } else if (context.modelContinuation) {
    issue.nextStep =
      "Wznowienie zleci nową odpowiedź na zapisanych danych. Koszt poprzedniej próby pozostaje niepotwierdzony.";
  } else if (context.canResume && context.stage === "supplier") {
    issue.nextStep =
      "„Wznów z zapisanych danych” szuka dalej. Znasz dobrą ofertę? Wklej jej link do AliExpress — panel weźmie ją od razu.";
  } else if (context.canResume) {
    issue.nextStep =
      "Wybierz „Wznów z zapisanych danych”, aby dokończyć ten etap.";
  }
  return issue;
}

/** Powód podany przez serwer: ludzki zostaje, techniczny (HTTP, wyjątki, adresy) dostaje ludzkie wyjaśnienie. */
export const humanReason = (raw: string) => (technical.test(raw) ? userErrorText(raw) : raw);
export function userErrorText(value: unknown, status?: number): string {
  const issue = explainIssue(value, { status });
  return [issue.description, issue.nextStep].filter(Boolean).join(" ");
}

export function progressText(value: string): string {
  // Komunikaty postępu o restarcie bramki modeli albo środowiska AI pokazujemy po ludzku.
  if (/bramki modeli|połączenie z ai zostało zerwane/i.test(value)) return "Wznowiono po przerwanej odpowiedzi AI.";
  if (/\bai znów przyjmuje/i.test(value)) return "Wznowiono automatycznie.";
  return technical.test(value) ? "Praca nad tym etapem trwa…" : value;
}
