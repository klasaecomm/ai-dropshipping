import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loading, StatusNote } from "./common";
import { api, date, errorText, peek } from "../lib/api";
import { usePolling } from "../lib/poll";
import type { AccountsData, AttentionData, ServiceAccount } from "../lib/commerce";

// „Wymaga uwagi”: sprawy z serwera —
// te same, z których idą maile i licznik w nawigacji. Najpilniejsze na górze; „Załatwione” tylko przy sprawach, które same nie znikną.
export function AttentionPage({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<AttentionData | null>(() => peek<AttentionData>("/api/commerce/attention") ?? null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try { setData(await api<AttentionData>("/api/commerce/attention")); setError(""); } catch (e) { setError(errorText(e)); }
  }, []);
  usePolling(load, 60000);
  const run = async (key: string, request: () => Promise<unknown>, message: string) => {
    setBusy(key); setNotice(""); setError("");
    try { await request(); setNotice(message); await load(); onChanged?.(); } catch (e) { setError(errorText(e)); } finally { setBusy(""); }
  };
  const alerts = data?.alerts, last = alerts?.last;
  return (
    <div className="workspace attention-page">
      <div className="page attention">
        <div className="stage-head"><h2>Wymaga uwagi</h2></div>
        {error && <StatusNote tone="error" title="Nie udało się" actions={<button type="button" className="inline-action" onClick={() => void load()}>Odśwież</button>}>{error}</StatusNote>}
        {notice && <StatusNote tone="success" title={notice} />}
        {!data && !error ? <Loading label="Sprawdzanie…" />
          : data && (data.items.length ? <ul className="attention-list" aria-label="Sprawy">{data.items.map((i) => <li key={i.key}>
            <StatusNote tone={i.severity === "urgent" ? "error" : "warning"} title={i.title} actions={<>
              {i.login ? <a className="inline-action" href={`#/login/${i.login}`}>Zaloguj</a> : i.panel !== "#/attention" && <a className="inline-action" href={i.panel}>Otwórz</a>}
              {i.link && <ExternalLink href={i.link.href} className="inline-action">{i.link.label}</ExternalLink>}
              {i.dismissible && <button type="button" className="inline-action" disabled={busy === i.key}
                onClick={() => void run(i.key, () => api("/api/commerce/attention/dismiss", { key: i.key }), "Oznaczone jako załatwione.")}>Załatwione</button>}
            </>}>{i.text}<span className="attention-meta">od {date(i.since)}{i.deadline && <> · <strong>termin {date(i.deadline)}</strong></>}</span></StatusNote>
          </li>)}</ul> : <p className="side-text">Nic nie wymaga uwagi.</p>)}
        <Accounts />
        {alerts && <p className="side-text">{alerts.recipient
          ? <>Alerty mailowe: {alerts.recipient} — pilne od razu, reszta rano.
            {last?.status === "failed" ? ` Ostatnia wysyłka nie wyszła: ${last.error ?? "błąd Resend"}.` : last?.sent_at ? ` Ostatni mail ${date(last.sent_at)}.` : ""}{" "}
            <button type="button" className="inline-action" disabled={busy === "test"}
              onClick={() => void run("test", () => api("/api/commerce/attention/test", {}), `Próbny alert wysłany na ${alerts.recipient}.`)}>Wyślij próbny</button></>
          : "Alerty mailowe są wyłączone — brak adresu w OPERATOR_ALERT_EMAIL."}</p>}
      </div>
    </div>
  );
}

// „Konta”:
// Facebook, Instagram i AliExpress agentów w jednym wierszu — stan z ostatniego sprawdzenia i jego czas, „Zaloguj”, gdy trzeba,
// i „Sprawdź teraz”. Stan pochodzi z istniejących sprawdzeń (backend/service-login.ts accountsView), rytm sprawdzeń się nie zmienia.
const ACCOUNT_STATE: Record<ServiceAccount["state"], string> = { ok: "zalogowane", logged_out: "wylogowane", confirm: "wymaga potwierdzenia", checking: "sprawdzam…", unknown: "nie wiadomo" };
function Accounts() {
  const [data, setData] = useState<AccountsData | null>(() => peek<AccountsData>("/api/logins/accounts") ?? null), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try { setData(await api<AccountsData>("/api/logins/accounts")); setError(""); } catch (e) { setError(errorText(e)); }
  }, []);
  const accounts = Array.isArray(data?.accounts) ? data!.accounts : [];
  usePolling(load, accounts.some((a) => a.state === "checking" || a.logging_in) ? 5000 : 60000);
  const check = async (service: string) => {
    setBusy(service); setError("");
    try { setData(await api<AccountsData>(`/api/logins/accounts/${service}/check`, {})); } catch (e) { setError(errorText(e)); } finally { setBusy(""); }
  };
  if (!accounts.length && !error) return null;
  return (
    <section className="accounts" aria-label="Konta">
      <h3>Konta</h3>
      {error && <p className="side-text text-destructive">{error}</p>}
      {!!accounts.length && <ul className="account-list">{accounts.map((a) => {
        const info = [ACCOUNT_STATE[a.state] ?? a.state, a.checked_at && a.state !== "checking" ? date(a.checked_at) : null, a.logging_in ? "trwa logowanie" : null, a.reason].filter(Boolean).join(" · ");
        return <li key={a.service} className="account-row" data-state={a.state}>
          <span className="account-dot" aria-hidden />
          <div className="min-w-0">
            <strong>{a.label}</strong>{a.account && <span className="account-name">{a.account}</span>}
            <small title={info}>{info}</small>
          </div>
          <div className="account-actions">
            {(a.login_needed || a.logging_in) && <a className="inline-action" href={`#/login/${a.service}`}>{a.logging_in ? "Otwórz logowanie" : "Zaloguj"}</a>}
            {a.can_check && <button type="button" className="inline-action" disabled={!!busy || a.state === "checking" || a.logging_in} onClick={() => void check(a.service)}>
              {busy === a.service ? "Sprawdzam…" : "Sprawdź teraz"}</button>}
          </div>
        </li>;
      })}</ul>}
    </section>
  );
}
