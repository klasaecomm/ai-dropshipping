import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import { StatusNote } from "./common";
import { api, errorText } from "../lib/api";
import { askConfirm } from "../lib/confirm";
import type { CopyRecovery } from "../lib/types";

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("pl-PL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const providerName = (p: string) => p === "higgsfield" ? "Higgsfield" : p === "elevenlabs" ? "ElevenLabs" : p;
const what = (r: CopyRecovery) => r.kind === "video" ? "film" : r.kind === "image" ? "obraz" : "zlecenie";
// Krótka przyczyna na wierzchu notki; pełny fakt z historii dostawcy w „Szczegóły”.
const REASONS: Record<string, string> = {
  ambiguous: "Kilka zleceń pasuje do tej operacji.",
  unmatched_jobs: "W historii jest obce zlecenie z tego okna.",
  history_out_of_range: "Historia nie sięga tego zlecenia.",
  model_spend: "Kredyty za ten model pobrane w tym czasie.",
  unreadable: "Brak odczytu historii tego dostawcy.",
  deleted: "Produkt usunięty.",
};

/**
 * Kopia zatrzymana na zleceniu dostawcy: zamiast ogólnego komunikatu jedna notka ze stanem uzgadniania — system sprawdza historię dostawcy, odbiera wynik, czeka na dostęp lub kredyty
 * albo wznawia kopię sam. Akcja człowieka tylko przy nierozstrzygniętym fakcie, a szczegóły zwinięte.
 */
export function CopyRecoveryNote({ sessionId, recovery: r, onChanged }: { sessionId: string; recovery: CopyRecovery; onChanged: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = providerName(r.provider);
  const job = r.model ? `${what(r)} ${r.model}` : what(r);
  const notStarted = async () => {
    if (busy || !r.call_id || !(await askConfirm({ title: `Zamknąć zlecenie jako nieprzyjęte przez ${name}?`,
      body: "Kopia wyśle je ponownie w tym samym budżecie i modelu. Jeśli dostawca jednak je wykonał, zapłacisz drugi raz.",
      facts: [["Zlecenie", `${job} z ${when(r.created_at)}`], ["Ustalenie", r.fact ?? "brak"]], ok: "Zamknij i wznów" }))) return;
    setBusy(true); setError("");
    try { await api(`/api/sessions/${sessionId}/provider-not-started`, { call_id: r.call_id }); await onChanged(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (r.state === "checking") return <StatusNote tone="running" title={`Sprawdzam zlecenie w ${name}`}
    details={<p>{`${job} z ${when(r.created_at)} nie ma numeru zadania. Czytam historię zleceń i wydatki kredytów dostawcy: odnalezione zlecenie zostanie odebrane, a nieprzyjęte wysłane ponownie w tym samym budżecie i modelu.`}</p>}>
    Czytam historię i kredyty — bez opłaty.
  </StatusNote>;
  if (r.state === "collecting") return <StatusNote tone="running" title={`Odbieram ${what(r)} z ${name}`}
    details={<p>{r.fact ?? `Zlecenie ${r.provider_id ?? ""} u dostawcy.`} Po odbiorze kopia ruszy sama.</p>}>
    Zlecenie pracuje u dostawcy.
  </StatusNote>;
  if (r.state === "provider_unreachable") return <StatusNote tone="warning" title={`Brak dostępu do ${name}`}
    details={<p>{`Nie mogę odczytać historii zleceń${r.error ? ` (${r.error})` : ""}. ${job} z ${when(r.created_at)} czeka; bez nowej opłaty.`}</p>}>
    {`Ponowię odczyt ${r.next_at ? `ok. ${when(r.next_at)}` : "za kilka minut"}.`}
  </StatusNote>;
  if (r.state === "credits") return <StatusNote tone="running" title={`Za mało kredytów w ${name}`}
    details={<p>{r.required_credits ? `Zlecenie potrzebuje ok. ${r.required_credits} kredytów. ` : ""}Saldo sprawdzam co kilka minut; gotowe materiały zostają.</p>}>
    Ruszy sama po doładowaniu konta.
  </StatusNote>;
  if (r.state === "resuming") return <StatusNote tone="running" title="Kopia wznawia się sama"
    details={<>{r.fact && <p>{r.fact}</p>}{r.provider_id && <p>{`Zlecenie ${r.provider_id} odnalezione w historii ${name}.`}</p>}<p>Ten sam budżet i model; gotowe filmy zostają.</p></>}>
    {r.provider_id ? "Wynik odebrany — dokańczam kopie." : r.created_at ? `${name} nie przyjął — dokańczam kopie.` : "Dokańczam kopie."}
  </StatusNote>;
  return <>
    <StatusNote tone="warning" title={`Zlecenie ${name} do rozstrzygnięcia`}
      actions={r.can_confirm && r.call_id ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void notStarted()}>{busy && <Loader2 className="animate-spin" />}{name} go nie przyjął — wznów</Button> : undefined}
      details={<>{r.fact && <p>{r.fact}</p>}<p>{`${job} z ${when(r.created_at)}. Kopia stoi, żeby nie zapłacić dwa razy.`}{r.next_at ? ` Kolejny odczyt historii ok. ${when(r.next_at)}.` : ""}</p></>}>
      {(r.reason && REASONS[r.reason]) ?? r.fact ?? `Nie udało się ustalić, czy ${name} przyjął to zlecenie.`}
    </StatusNote>
    {error && <StatusNote tone="error" title="Nie udało się zamknąć zlecenia">{error}</StatusNote>}
  </>;
}
