// Legacy result exports remain available for saved data and regression coverage.
import { History } from "lucide-react";
import { date, number } from "../lib/api";
import type { Asset, Call, Session } from "../lib/types";

type SessionDetail = { session: Session; calls: Call[]; assets: Asset[] };

export function SessionCosts({ session }: { session: Session }) {
  const costs = session.costs;
  return (
    <div className="cost-line">
      <span>
        GetHookd:{" "}
        {number(
          costs?.gethookd_credits ??
            (session.used_units == null ? null : session.used_units / 100),
        )}{" "}
        kred.
      </span>
      <span>
        {costs?.unknown || session.unknown_cost ? "Potwierdzone AI" : "AI"}:{" "}
        {number(costs?.model_usd, 4)} USD
      </span>
      <span>
        {costs?.unknown || session.unknown_cost
          ? "Potwierdzone multimedia"
          : "Multimedia"}
        : {number(costs?.generation_usd, 4)} USD
      </span>
      {(costs?.unknown || session.unknown_cost) && (
        <span className="text-warning">
          Część kosztów czeka na potwierdzenie
        </span>
      )}
    </div>
  );
}
export function SessionHistory({ detail }: { detail: SessionDetail }) {
  const session = detail.session;
  return (
    <details className="source-details">
      <summary>
        <History size={16} /> Przebieg i zapis sesji
      </summary>
      <div className="session-history">
        <dl className="readable-data">
          <div>
            <dt>Rozpoczęto</dt>
            <dd>{date(session.created_at)}</dd>
          </div>
          <div>
            <dt>Ostatnia aktywność</dt>
            <dd>{date(session.updated_at)}</dd>
          </div>
        </dl>
        <ol className="timeline">
          {detail.calls.map((call, index) => (
            <li key={call.id ?? index}>
              <span className="timeline-dot" />
              <div>
                <strong>{toolName(call.tool)}</strong>
                <span className="text-xs text-muted-foreground ml-3">
                  {date(call.created_at)}
                </span>
                <p className="text-sm text-muted-foreground">
                  {call.message ??
                    call.error ??
                    {
                      completed: "Zapisano wynik",
                      complete: "Zapisano wynik",
                      running: "W trakcie",
                      failed: "Operacja nie powiodła się",
                      error: "Operacja nie powiodła się",
                      cached: "Użyto zapisanego wyniku",
                      reserved: "Rozpoczęto operację",
                    }[call.status] ??
                    call.status}
                </p>
              </div>
            </li>
          ))}
        </ol>
        {/* Promptów i danych przekazanych agentowi panel nie pokazuje. */}
      </div>
    </details>
  );
}
function toolName(tool?: string) {
  const names: Record<string, string> = {
    search_ads: "Pobranie reklam",
    get_ads: "Pobranie reklam",
    get_brand: "Sprawdzenie marki",
    fetch_page: "Pobranie strony",
    fetch_store: "Pobranie sklepu",
    archive_asset: "Zapis materiału źródłowego",
    search_aliexpress: "Szukanie dostawców",
    generate_image: "Generowanie obrazu",
    generate_video: "Generowanie filmu",
    generate_speech: "Generowanie lektora",
    save_page: "Zapis strony",
    save_result: "Zapis wyniku",
    web_search: "Sprawdzanie źródeł",
    agent: "Ocena agenta",
    agent_format_error: "Poprawienie formatu odpowiedzi",
    check_name: "Sprawdzenie nazwy",
    render_creative: "Przygotowanie kreacji",
  };
  return (
    names[tool ?? ""] ?? (tool ? tool.replaceAll("_", " ") : "Krok agenta")
  );
}
export { ProductWorkspace } from "./visual-product-workspace";
