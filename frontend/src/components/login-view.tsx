import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import { Loading, StatusNote } from "./common";
import { api, date, errorText } from "../lib/api";
import { usePolling } from "../lib/poll";

// Logowanie konta agentów w panelu: natywny formularz zamiast zdalnego pulpitu, prosty i minimalistyczny, działa na telefonie. Formularz → „Loguję…” z bieżącym krokiem agenta →
// karta pytania (kod, hasło, potwierdzenie w aplikacji, wybór) → „Zalogowane” albo jasny błąd z „Spróbuj ponownie”. Konto loguje agent
// w Chrome maszyny agentów (backend/service-login.ts), więc logowanie idzie z tego samego urządzenia i IP co jego praca. Wyjście ze strony
// nie przerywa logowania — po powrocie widać ten sam krok; „Anuluj” je kończy. Hasło po wysłaniu znika z formularza.
type Question = { id: string; rodzaj: "kod" | "haslo" | "tekst" | "potwierdzenie" | "wybor"; pytanie: string; opcje: string[] };
type LoginRun = { id: string; service: string; state: "starting" | "running" | "done" | "failed" | "cancelled"; outcome: string | null; account: string | null;
  progress: string | null; queued: boolean; question: Question | null; error: string | null; started_at: string; finished_at: string | null };
type LoginData = { service: string; label: string; account: string | null; hint: string | null; password: boolean; google?: boolean; enabled: boolean;
  login: LoginRun | null; busy: { since: string } | null };

const FAIL_TITLE: Record<string, string> = { zle_dane: "Login albo hasło nie pasują", weryfikacja_niemozliwa: "Tej weryfikacji agent nie przejdzie",
  zablokowane: "Zabezpieczenie zatrzymało agenta", blad: "Nie udało się zalogować" };
const LOGIN_LABEL: Record<string, string> = { aliexpress: "E-mail lub telefon konta", facebook: "E-mail lub telefon", instagram: "Nazwa konta, e-mail lub telefon" };
const intro = (d: LoginData) =>
  d.google ? `Agent zaloguje ${d.label} przez Twoje konto Google w Chrome na maszynie agentów. Jeśli Google poprosi o adres, hasło, kod albo potwierdzenie na telefonie, zrobisz to tutaj.`
  : d.service === "facebook" ? `Agent zaloguje konto w Chrome na maszynie agentów. Gdy Facebook poprosi o potwierdzenie w aplikacji, zrobi to właściciel telefonu${d.account ? ` (${d.account})` : ""}.`
  : "Agent zaloguje konto w Chrome na maszynie agentów — samym kontem Instagram, bez Facebooka. Kod wpiszesz tutaj.";
const isActive = (r: LoginRun | null | undefined) => r?.state === "starting" || r?.state === "running";
const back = () => { if (window.history.length > 1) window.history.back(); else window.location.hash = "#/attention"; };

export function LoginPage({ service }: { service: string }) {
  const [id, setId] = useState<string | null>(null), [dismissed, setDismissed] = useState<string | null>(null);
  const [data, setData] = useState<LoginData | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const [login, setLogin] = useState(""), [haslo, setHaslo] = useState("");
  const path = `/api/logins/${service}${id ? `?id=${id}` : ""}`;
  const load = useCallback(async () => {
    try {
      const d = await api<LoginData>(path);
      setData(d); setError("");
      if (d.login && !id) setId(d.login.id);
      if (d.hint) setLogin((v) => v || d.hint!);
    } catch (e) { setError(errorText(e)); }
  }, [path, id]);
  const run = data?.login && data.login.id !== dismissed ? data.login : null, live = isActive(run);
  usePolling(load, live || data?.busy ? 4000 : 60000, path);
  // Zalogowane: chwila na przeczytanie i powrót tam, skąd przyszedł link.
  const done = run?.state === "done";
  useEffect(() => { if (!done) return; const t = setTimeout(back, 1500); return () => clearTimeout(t); }, [done]);

  const act = async (key: string, request: () => Promise<LoginRun>) => {
    setBusy(key); setError("");
    try { const r = await request(); setId(r.id); setDismissed(null); setData((d) => (d ? { ...d, login: r, busy: null } : d)); return true; }
    catch (e) { setError(errorText(e)); void load(); return false; }
    finally { setBusy(""); }
  };
  const start = async (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const body = data.google ? { service } : { service, login: login.trim(), ...(data.password ? { haslo } : {}) };
    if (await act("start", () => api<LoginRun>("/api/logins", body))) setHaslo("");
  };
  const answer = (q: Question, value: string) => run && act("answer", () => api<LoginRun>(`/api/logins/${run.id}/answer`, { pytanie: q.id, odpowiedz: value }));
  const cancel = () => run && act("cancel", () => api<LoginRun>(`/api/logins/${run.id}/cancel`, {}));
  const retry = () => { if (run) setDismissed(run.id); setId(null); setError(""); };

  return (
    <div className="workspace account-login-page">
      <div className="page account-login">
        <div className="stage-head"><h2>{data?.label ?? ""}{data?.account && <small>{data.account}</small>}</h2></div>
        {error && <StatusNote tone="error" title="Nie udało się">{error}</StatusNote>}
        {!data ? !error && <Loading label="Wczytywanie…" />
          : !data.enabled ? <StatusNote tone="info" title={`Agent ${data.label} jest wyłączony`}>Bez agenta tego serwisu nie ma kogo zalogować.</StatusNote>
          : done ? <StatusNote tone="success" title={`Zalogowane${run!.account ? ` — ${run!.account}` : ""}`}>Sprawdzam logowanie — wstrzymane zadania ruszą same.</StatusNote>
          : run && !live ? <StatusNote tone={run.state === "cancelled" ? "info" : "error"}
              title={run.state === "cancelled" ? "Logowanie anulowane" : FAIL_TITLE[run.outcome ?? "blad"] ?? FAIL_TITLE.blad}
              actions={<button type="button" className="inline-action" onClick={retry}>Spróbuj ponownie</button>}>{run.state === "cancelled" ? undefined : run.error}</StatusNote>
          : run?.question ? <QuestionCard key={run.question.id} q={run.question} data={data} busy={!!busy} onAnswer={(v) => void answer(run.question!, v)} onCancel={() => void cancel()} />
          : run ? <Working run={run} busy={busy === "cancel"} onCancel={() => void cancel()} />
          : data.busy ? <StatusNote tone="info" title={`Ktoś właśnie loguje ${data.label}`}>Od {date(data.busy.since)}. Formularz wróci, gdy skończy.</StatusNote>
          : <form className="account-login-card" onSubmit={(e) => void start(e)}>
              <p className="side-text">{intro(data)}</p>
              {!data.google && <div className="account-login-field">
                <label className="field-label" htmlFor="account-login-name">{LOGIN_LABEL[data.service] ?? "Login"}</label>
                <input id="account-login-name" name="username" className="text-input" type="text" inputMode={data.service === "instagram" ? "text" : "email"}
                  autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={200} value={login} onChange={(e) => setLogin(e.target.value)} />
              </div>}
              {data.password && <div className="account-login-field">
                <label className="field-label" htmlFor="account-login-password">Hasło</label>
                <input id="account-login-password" name="password" className="text-input" type="password" autoComplete="current-password" required maxLength={500}
                  value={haslo} onChange={(e) => setHaslo(e.target.value)} />
              </div>}
              <Button type="submit" size="lg" className="w-full" disabled={busy === "start" || (!data.google && (!login.trim() || (data.password && !haslo)))}>
                {busy === "start" && <Loader2 className="animate-spin" />}{data.google ? "Zaloguj przez Google" : "Zaloguj"}
              </Button>
            </form>}
      </div>
    </div>
  );
}

/** „Loguję…” z bieżącym krokiem agenta (postep) albo czekaniem na wolną przeglądarkę maszyny. */
function Working({ run, busy, onCancel }: { run: LoginRun; busy: boolean; onCancel: () => void }) {
  const waiting = run.queued && Date.now() - Date.parse(run.started_at) > 30_000;
  return (
    <div className="account-login-card">
      <div className="account-login-working" role="status" aria-live="polite">
        <Loader2 className="animate-spin" size={18} aria-hidden />
        <div><strong>Loguję…</strong><span>{run.progress ?? (waiting ? "Czekam, aż przeglądarka agentów skończy inną pracę" : "Uruchamiam agenta")}</span></div>
      </div>
      <p className="side-text">Możesz zamknąć tę stronę — logowanie trwa dalej, a pytanie agenta zobaczysz tutaj po powrocie.</p>
      <button type="button" className="inline-action" disabled={busy} onClick={onCancel}>Anuluj</button>
    </div>
  );
}

/** Pytanie agenta: kod (klawiatura cyfr i podpowiedź kodu z SMS-a), hasło, potwierdzenie w aplikacji („Gotowe”) albo wybór. */
function QuestionCard({ q, data, busy, onAnswer, onCancel }: { q: Question; data: LoginData; busy: boolean; onAnswer: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const typed = q.rodzaj === "kod" || q.rodzaj === "haslo" || q.rodzaj === "tekst";
  const submit = (e: FormEvent) => { e.preventDefault(); if (q.rodzaj === "potwierdzenie") onAnswer("gotowe"); else if (value) onAnswer(value); };
  return (
    <form className="account-login-card" onSubmit={submit}>
      <p className="account-login-question">{q.pytanie}</p>
      {q.rodzaj === "potwierdzenie" && <p className="side-text">{data.service === "facebook"
        ? `Konto należy do ${data.account ?? "innej osoby"} — potwierdza je właściciel telefonu w aplikacji Facebook. Kliknij „Gotowe”, gdy potwierdzi.`
        : "Potwierdź logowanie w aplikacji na telefonie, potem kliknij „Gotowe”."}</p>}
      {typed && <div className="account-login-field">
        <label className="field-label" htmlFor="account-login-answer">{q.rodzaj === "kod" ? "Kod" : q.rodzaj === "haslo" ? "Hasło" : "Odpowiedź"}</label>
        {q.rodzaj === "tekst"
          ? <input id="account-login-answer" name="username" className="text-input" type="text" inputMode="email" autoComplete="username"
              autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus maxLength={200} value={value} onChange={(e) => setValue(e.target.value)} />
          : q.rodzaj === "kod"
          ? <input id="account-login-answer" name="one-time-code" className="text-input account-login-code" type="text" inputMode="numeric" autoComplete="one-time-code"
              autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus maxLength={64} value={value} onChange={(e) => setValue(e.target.value)} />
          : <input id="account-login-answer" name="password" className="text-input" type="password" autoComplete="current-password" autoFocus maxLength={500}
              value={value} onChange={(e) => setValue(e.target.value)} />}
      </div>}
      {q.rodzaj === "wybor"
        ? <div className="account-login-options">{q.opcje.map((o) => <Button key={o} type="button" variant="outline" disabled={busy} onClick={() => onAnswer(o)}>{o}</Button>)}</div>
        : <Button type="submit" size="lg" className="w-full" disabled={busy || (typed && !value)}>{busy && <Loader2 className="animate-spin" />}{q.rodzaj === "potwierdzenie" ? "Gotowe" : "Wyślij"}</Button>}
      <button type="button" className="inline-action" disabled={busy} onClick={onCancel}>Anuluj logowanie</button>
    </form>
  );
}
