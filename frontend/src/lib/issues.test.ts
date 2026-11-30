import { describe, expect, it } from "vitest";
import { explainIssue, progressText, userErrorText } from "./issues";
import { ApiError, errorText } from "./api";

describe("human explanations of provider failures", () => {
  it("explains the actual overloaded logo review and protects the saved work", () => {
    const issue = explainIssue(
      "Ocena wizualna AI HTTP 502: Our servers are currently overloaded. Please try again later. Wynik płatnej operacji niepewny.",
      { hasLogo: true, blocked: true },
    );
    expect(issue.title).toBe("Ocena logo nie została dokończona");
    expect(issue.description).toContain("przeciążony");
    expect(issue.description).toContain("Logo jest zapisane");
    expect(issue.nextStep).toContain("żeby nie naliczyć kosztu drugi raz");
    expect(JSON.stringify(issue)).not.toMatch(
      /502|HTTP|Ocena wizualna AI|Our servers|płatnej operacji niepewny/,
    );
  });
  it.each([
    "GetHookd HTTP 504; brak automatycznego ponowienia.",
    "ETIMEDOUT socket",
    "Utracono odpowiedź",
  ])("explains a missing response: %s", (raw) => {
    const issue = explainIssue(raw, { canResume: true, hasSavedAssets: true });
    expect(issue.title).toBe("Nie otrzymaliśmy odpowiedzi na czas");
    expect(issue.nextStep).toContain("Wznów z zapisanych danych");
    expect(issue.description).toContain("materiały są zapisane");
  });
  it("uses the HTTP status for unreadable server responses without exposing their body", () => {
    const message = errorText(
      new ApiError("<!DOCTYPE html><h1>502 Bad Gateway</h1>", 502),
    );
    expect(message).toContain("nie odpowiedział prawidłowo");
    expect(message).not.toMatch(/DOCTYPE|502|Gateway/);
  });
  it("does not expose unknown exceptions, schemas or internal paths", () => {
    for (const raw of [
      "TypeError: cannot read /data/assets/private.png",
      "[{code: invalid_type, schema: JSON}]",
      "internal error abc123",
    ]) {
      expect(userErrorText(raw)).toBe(
        "Wystąpił problem podczas wykonywania tej operacji. Spróbuj ponownie za chwilę.",
      );
    }
  });
  it("retains meaningful missing prerequisites and explains authentication", () => {
    expect(userErrorText("Najpierw przygotuj etap: Nasza marka.")).toBe(
      "Najpierw przygotuj etap: Nasza marka.",
    );
    expect(
      errorText(new ApiError("Zaloguj się, aby kontynuować.", 401)),
    ).toContain("Twoja sesja wygasła");
    expect(errorText(new ApiError("Nieprawidłowe hasło.", 401))).toContain(
      "Hasło jest nieprawidłowe",
    );
  });
  it("explains the unconfirmed prior cost before an explicit model continuation", () => {
    expect(
      explainIssue("timeout", { canResume: true, modelContinuation: true })
        .nextStep,
    ).toContain("Koszt poprzedniej próby pozostaje niepotwierdzony");
  });
  it("explains a request the AI fleet refused before accepting it: nothing was charged and the panel resumes by itself", () => {
    for (const raw of ["Gateway is restarting", "Środowisko AI chwilowo nie przyjmuje zleceń (Gateway is restarting). Nic nie zlecono ani nie naliczono."]) {
      expect(explainIssue(raw, { stage: "supplier", canResume: true, responseContinuation: true })).toEqual({
        title: "AI było chwilowo niedostępne",
        description: "Zlecenia nie przyjęto — nic nie wykonano ani nie naliczono.",
        nextStep: "Panel wznowi etap sam za kilka minut. Możesz też od razu wybrać „Wznów z zapisanych danych”.",
      });
    }
  });
  it("explains an AI answer dropped mid-step and the automatic resume, without naming the old model gateway", () => {
    for (const raw of ["fetch failed", "fetch failed (ECONNRESET)", "terminated", "stream error: stream disconnected before completion: stream closed before response.completed"]) {
      const issue = explainIssue(raw, { stage: "supplier", responseContinuation: true });
      expect(issue.title).toBe("Odpowiedź AI urwała się");
      expect(issue.nextStep).toContain("Panel wznowi etap sam");
      expect(JSON.stringify(issue)).not.toMatch(/bramk|restart/i);
    }
    expect(explainIssue("The operation was aborted due to timeout", { stage: "supplier" }).title).not.toBe("Odpowiedź AI urwała się");
  });
  it("shows old progress messages about the model gateway in plain words", () => {
    expect(progressText("Połączenie z AI zostało zerwane (restart bramki modeli) — wznowiono automatycznie.")).toBe("Wznowiono po przerwanej odpowiedzi AI.");
    expect(progressText("Research 5/11: Pogłębiony research rynku")).toBe("Research 5/11: Pogłębiony research rynku");
  });
  it("names a model overload during a stage and promises the automatic resume", () => {
    for (const raw of ["Our servers are currently overloaded. Please try again later.", "Środowisko AI chwilowo nie przyjmuje zleceń (Our servers are currently overloaded. Please try again later.). Nic nie zlecono ani nie naliczono."]) {
      const issue = explainIssue(raw, { stage: "own" });
      expect(issue.title).toBe("Serwery AI były przeciążone");
      expect(issue.nextStep).toContain("Panel wznowi etap sam");
    }
  });
});

it("panel szukał konkurencji i nic nie znalazł: mówi, czego szukał, i co wpisać", () => {
  const issue = explainIssue("Brakuje marki konkurencji: w GetHookd nie ma reklam podobnego produktu (szukano: „water pipe”, „smoking pipe”, „pipe”). Wpisz w zakładce „Reklamy konkurencji” nazwę marki, adres jej sklepu albo inną angielską nazwę produktu.", { stage: "ads" });
  expect(issue.title).toBe("Panel nie znalazł konkurencji");
  expect(issue.description).toContain("(„water pipe”, „smoking pipe”, „pipe”)");
  expect(issue.nextStep).toContain("karcie „Konkurent”");
  expect(explainIssue("Brakuje marki konkurencji: wpisz w zakładce „Reklamy konkurencji” nazwę marki albo link do jej sklepu lub reklamy w GetHookd.", { stage: "ads" }).title).toBe("Brakuje marki konkurencji");
});

it("brak kredytów Higgsfield: mówi wprost, co zrobić, zamiast „sprawdź wynik poprzedniej próby”", () => {
  const issue = explainIssue("Reklama 90000106: Produkcja zatrzymana: Higgsfield generate_video odrzucił zlecenie komunikatem 'Out of credits in the selected workspace'.", { stage: "creatives", partial: true, canResume: false });
  expect(issue.title).toBe("Skończyły się kredyty w Higgsfield");
  expect(issue.nextStep).toContain("Doładuj kredyty Higgsfield");
});

it("zero pomysłów: pokazuje powód odmowy AI i co zrobić", () => {
  const issue = explainIssue("Nie powstał żaden pomysł. AI nie użyło wybranego formatu: Brak prawdziwych zdjęć przed i po tego produktu.", { stage: "own" });
  expect(issue.title).toBe("Nie powstał żaden pomysł");
  expect(issue.description).toContain("Brak prawdziwych zdjęć przed i po");
  expect(issue.nextStep).toContain("Wybierz inny format");
});

it("odmowa AI przy angle'ach: pokazuje powód i co zostaje", () => {
  const issue = explainIssue("Nie powstały propozycje angle'i. AI odmówiło: Nie mogę przygotować kątów sprzedażowych dla fajki wodnej.", { stage: "own" });
  expect(issue.title).toBe("Nie powstały propozycje angle'i");
  expect(issue.description).toContain("AI odmówiło");
  expect(issue.nextStep).toContain("akcesoriów do palenia");
});
