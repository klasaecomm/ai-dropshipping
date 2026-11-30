import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, Loader2, RotateCcw, Sparkles, Square, X } from "lucide-react";
import { Button } from "./ui/button";
import {
  Blank,
  FilterMenu,
  FilterOption,
  IssueNote,
  Loading,
  ProductRow,
  ROW_COLUMNS,
  Status,
  StatusNote,
  statusLabels,
} from "./common";
import { api, date, errorText, isRunning, number, peek, requestId } from "../lib/api";
import { usePolling } from "../lib/poll";
import type { InstagramStatus, Product, SearchDetail, Session } from "../lib/types";
import { explainIssue, progressText } from "../lib/issues";
import { InstagramAccount, InstagramEvidence, InstagramProgress, ProductReview } from "./search-instagram";
import { confirmGeneration } from "../lib/generation";

// Szukaj z AI:
// u góry tylko to, co potrzebne do nowego wyszukiwania — źródła i kierunek w takich samych przyciskach z listą jak filtry
// Produktów — i „Szukaj produktów”. Historia wyszukiwań to lista do wyboru nad wynikami, a propozycje to ta sama lista
// co w Produktach (te same kolumny, stan i akcje). Ustawienia sesji Instagrama zostają domyślne (nie ma ich na wierzchu).
type Source = "gethookd" | "instagram";
type ListResponse = { products: Product[]; facebook?: Product["facebook_queue"] };
const SOURCES_KEY = "search:sources";
const INSTAGRAM = { stream: "feed", minutes: 30, target: 5 } as const;
const SOURCES: { key: Source; label: string; hint: string }[] = [
  { key: "gethookd", label: "Reklamy GetHookd", hint: "Aktywne od 30 dni w USA i Wielkiej Brytanii. Do 5 kredytów, około 15 minut." },
  { key: "instagram", label: "Instagram", hint: "Agent przegląda rekomendacje konta, profile marek i komentarze. Około 30 minut." },
];
const sourcesOf = (session?: Session | null): Source[] => session?.settings?.sources?.length ? session.settings.sources : ["gethookd"];
const sourceLabel = (sources: Source[]) => sources.map((s) => s === "gethookd" ? "GetHookd" : "Instagram").join(" + ");
const products = (n: number) => `${n} ${n === 1 ? "produkt" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "produkty" : "produktów"}`;

export function SearchPage({
  onOpen,
  onBack,
}: {
  onOpen: (id: string, tab?: string) => void;
  /** Panel obok listy Produktów: „×” zamyka go jak produkt. */
  onBack?: () => void;
}) {
  const [list, setList] = useState<{
    sessions: Session[];
    configured: boolean;
  } | null>(null);
  const [selected, setSelected] = useState("");
  const selectedRef = useRef("");
  const [detail, setDetail] = useState<SearchDetail | null>(null);
  const [hints, setHints] = useState("");
  // Źródła tej samej sesji: GetHookd, Instagram albo oba. Wybór zostaje na następny raz.
  const [sources, setSources] = useState<Source[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(SOURCES_KEY) ?? "null"); if (Array.isArray(saved) && saved.length) return saved.filter((s) => s === "gethookd" || s === "instagram"); } catch { /* domyślnie GetHookd */ }
    return ["gethookd"];
  });
  const [igStatus, setIgStatus] = useState<InstagramStatus | null>(null);
  const toggleSource = (source: Source) => setSources((current) => {
    const next = current.includes(source) ? current.filter((s) => s !== source) : [...current, source];
    localStorage.setItem(SOURCES_KEY, JSON.stringify(next));
    return next;
  });
  const wantsInstagram = sources.includes("instagram");
  useEffect(() => {
    if (wantsInstagram) void api<InstagramStatus>("/api/search/instagram").then(setIgStatus).catch(() => {});
  }, [wantsInstagram]);
  // Propozycje to produkty z listy Produktów (ze stanem i następnym krokiem); po powrocie lista jest od razu.
  const withQueue = (response: ListResponse) => response.products.map((product) => ({ ...product, facebook_queue: response.facebook ?? null }));
  const lastCatalogue = useRef<ListResponse | undefined>(peek<ListResponse>("/api/products"));
  const [catalogue, setCatalogue] = useState<Product[] | null>(() => lastCatalogue.current ? withQueue(lastCatalogue.current) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const mounted = useRef(true);
  const fetching = useRef(false);
  const wantsInstagramRef = useRef(wantsInstagram);
  wantsInstagramRef.current = wantsInstagram;
  const refresh = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const [response, latest] = await Promise.all([
        api<{ sessions: Session[]; configured: boolean }>("/api/search/sessions"),
        api<ListResponse>("/api/products").catch(() => null),
      ]);
      if (!mounted.current) return;
      setList(response);
      // Bez zmian (304) ten sam obiekt: lista się nie przerysowuje.
      if (latest && Array.isArray(latest.products) && latest !== lastCatalogue.current) { lastCatalogue.current = latest; setCatalogue(withQueue(latest)); }
      if (wantsInstagramRef.current || response.sessions.some((s) => isRunning(s.status) && sourcesOf(s).includes("instagram")))
        void api<InstagramStatus>("/api/search/instagram").then((value) => mounted.current && setIgStatus(value)).catch(() => {});
      const id =
        selectedRef.current ||
        response.sessions.find((session) => isRunning(session.status))?.id ||
        response.sessions[0]?.id;
      if (id) {
        const result = await api<SearchDetail>(
          `/api/search/sessions/${encodeURIComponent(id)}`,
        );
        if (
          !mounted.current ||
          (selectedRef.current && id !== selectedRef.current)
        )
          return;
        selectedRef.current = id;
        setSelected(id);
        setDetail(result);
      }
      setLoadError("");
    } catch (e) {
      if (mounted.current) setLoadError(errorText(e));
    } finally {
      fetching.current = false;
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const changed = useCallback(() => { void refresh(); }, [refresh]);
  // Co 5 s tylko, gdy wyszukiwanie trwa; inaczej co 30 s, a w karcie w tle wcale (lib/poll.ts).
  usePolling(refresh, list?.sessions.some((session) => isRunning(session.status)) ? 5000 : 30000);
  const choose = (id: string) => {
    if (id === selectedRef.current) return;
    selectedRef.current = id;
    setSelected(id);
    setDetail(null);
    setError(""); setLoadError("");
    void refresh();
  };
  const start = async () => {
    if (busy) return;
    // Szukanie produktów zużywa kredyty GetHookd i czas sesji Instagrama — potwierdzasz źródła, czas i limit przed startem.
    const gh = sources.includes("gethookd"), ig = sources.includes("instagram");
    if (!(await confirmGeneration({ title: `Szukać produktów (${sourceLabel(sources)})?`,
      creates: `Do 10 propozycji produktów${gh ? " z reklam GetHookd" : ""}${gh && ig ? " i" : ""}${ig ? " z rekomendacji Instagrama" : ""}${hints.trim() ? ` według kierunku „${hints.trim().slice(0, 80)}”` : ""}; trafią na listę Produktów.`,
      keeps: "Dotychczasowe produkty i wyszukiwania zostają.", time: [gh && "GetHookd około 15 min", ig && "Instagram do 30 min"].filter(Boolean).join(", "),
      cost: gh ? "GetHookd: limit 5 kredytów na wyszukiwanie" : undefined, ok: "Szukaj produktów" }))) return;
    setBusy(true);
    setError("");
    try {
      const key = "search:pending-request";
      const response = await api<{ id: string }>("/api/search/sessions/start", {
        request_id: requestId(key),
        hints,
        target: 10,
        sources,
        instagram: INSTAGRAM,
      });
      sessionStorage.removeItem(key);
      selectedRef.current = response.id;
      setSelected(response.id);
      setDetail(null);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/api/search/sessions/${detail.session.id}/cancel`, {});
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const resume = async () => {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/search/sessions/${detail.session.id}/resume`, {});
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Wyniki sesji w jej kolejności, każdy jako produkt z listy (stan, ścieżka, akcje); bez listy — sam wynik sesji.
  const byId = useMemo(() => new Map((catalogue ?? []).map((product) => [product.id, product])), [catalogue]);
  const results = useMemo(() => (detail?.results ?? []).map((result) => byId.get(result.id) ?? result), [detail, byId]);
  const reviews = useMemo(() => new Map((detail?.results ?? []).map((result) => [result.id, result])), [detail]);

  const active = list?.sessions.find((session) => isRunning(session.status));
  const locked = busy || !!active;
  const session = detail?.session;
  const sessionIssue = session && !isRunning(session.status) && !["complete", "completed"].includes(session.status)
    && (session.error || ["failed", "interrupted", "blocked"].includes(session.status))
    ? explainIssue(session.error ?? session.message ?? session.resume_reason, { blocked: session.can_resume === false, hasSavedAssets: !!detail?.results.length }) : null;
  const sessionHint = (item: Session) => `${sourceLabel(sourcesOf(item))} · ${statusLabels[item.status] ?? item.status} · ${products(item.result_count ?? 0)}`;
  const sessionSources = sourcesOf(session);
  const current = list?.sessions.find((item) => item.id === selected);
  const direction = hints.trim();
  const meta = session ? [
    sourceLabel(sessionSources),
    sessionSources.includes("gethookd") && `zużyto ${number((session.used_units ?? 0) / 100)} z ${number((session.budget_units ?? 500) / 100)} kredytów GetHookd`,
    session.hints && `kierunek: ${session.hints}`,
  ].filter(Boolean).join(" · ") : "";
  return (
    <div className="page catalogue search-page">
      <section className="catalogue-toolbar" aria-label="Nowe wyszukiwanie">
        <div className="catalogue-head">
          <div className="catalogue-count">{onBack && <button type="button" className="icon-button" onClick={onBack} aria-label="Zamknij szukanie" title="Zamknij i wróć do listy"><X size={18} /></button>}<h1>Szukaj z AI</h1></div>
          <div className="catalogue-actions">
            <FilterMenu label={sources.length ? `Źródła: ${sourceLabel(sources)}` : "Źródła: brak"} disabled={locked} title="Gdzie szukamy?">
              {SOURCES.map((source) => <FilterOption key={source.key} option={source} on={sources.includes(source.key)} onClick={() => toggleSource(source.key)} />)}
              {wantsInstagram && <div className="filter-menu-extra"><InstagramAccount status={igStatus} onChanged={() => void refresh()} /></div>}
              <p className="filter-menu-note">Znanych produktów nie powtarza. Koszt AI liczy się osobno.</p>
            </FilterMenu>
            <FilterMenu label={<span className="filter-menu-text">{direction ? `Kierunek: ${direction}` : "Kierunek"}</span>} active={!!direction} disabled={locked} align="end" title="Czego szukamy? (opcjonalnie)">
              <label className="filter-menu-field">
                <span>Czego szukamy?</span>
                <textarea
                  id="search-hints"
                  value={hints}
                  onChange={(e) => setHints(e.target.value)}
                  maxLength={1500}
                  rows={3}
                  placeholder="Np. coś do małej kuchni, bez elektroniki."
                />
                <small>Opcjonalnie. Puste — AI samo wybierze kierunek.</small>
              </label>
            </FilterMenu>
            <Button size="sm" onClick={() => void start()} disabled={locked || !list?.configured || !sources.length} title={!sources.length ? "Zaznacz przynajmniej jedno źródło." : undefined}>
              {locked ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {active ? "Wyszukiwanie trwa" : "Szukaj produktów"}
            </Button>
          </div>
        </div>
        {!!list?.sessions.length && <div className="catalogue-filters search-history" aria-live="polite">
          <FilterMenu label={<><History size={13} aria-hidden />{current ? `${date(current.created_at)} · ${products(results.length || current.result_count || 0)}` : "Historia wyszukiwań"}</>} title="Historia wyszukiwań">
            {list.sessions.map((item) => <FilterOption key={item.id} multi={false} on={item.id === selected} onClick={() => choose(item.id)}
              option={{ key: item.id, label: date(item.created_at), hint: sessionHint(item) }} />)}
          </FilterMenu>
          {session && <Status status={session.status} />}
          {meta && <span className="search-meta" title={meta}>{meta}</span>}
          {session && isRunning(session.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel()}><Square /> Zatrzymaj</Button>}
          {session?.can_resume && <Button size="sm" variant="outline" disabled={busy || !!active} onClick={() => void resume()}><RotateCcw /> Wznów wyszukiwanie</Button>}
        </div>}
        {results.length > 0 && <div className="list-head" aria-hidden="true">
          {ROW_COLUMNS.map((column) => <span key={column.key} data-col={column.key} title={column.hint}>{column.label}</span>)}
        </div>}
      </section>
      {error && <StatusNote tone="error" title="Nie udało się wykonać operacji">{error}</StatusNote>}
      {loadError && <StatusNote tone="error" title="Nie udało się odświeżyć wyszukiwania" actions={<button className="inline-action" onClick={() => void refresh()}>Odśwież widok</button>}>{loadError}</StatusNote>}
      {list && !list.configured && <StatusNote tone="info" title="Wyszukiwanie jest chwilowo niedostępne">Zapisane produkty i wyniki są dostępne.</StatusNote>}
      {active && active.id !== selected && (
        <StatusNote tone="running" title="Trwa nowe wyszukiwanie" actions={<button className="inline-action" onClick={() => choose(active.id)}>Przejdź do aktualnego postępu</button>} />
      )}
      {!list && !error && !loadError && <Loading />}
      {list && !list.sessions.length && <Blank title="Jeszcze nie szukaliśmy">Wybierz źródła i kierunek u góry albo od razu kliknij „Szukaj produktów” — AI samo wybierze kierunek.</Blank>}
      {!!list?.sessions.length && !detail && !error && !loadError && <Loading label="Wczytywanie wyników…" />}
      {session && (sessionIssue ? <IssueNote issue={{ ...sessionIssue, nextStep: session.can_resume ? "Wybierz „Wznów wyszukiwanie”, aby kontynuować na zapisanych wynikach." : `Tego wyszukiwania nie da się dokończyć${detail?.results.length ? ", ale znalezione produkty są zapisane" : ""}. Nowe wyszukiwanie uruchomisz przyciskiem „Szukaj produktów”.` }} />
        : session.message ? isRunning(session.status) ? <StatusNote tone="running" title={progressText(session.message)} />
          // Zakończone bez uwag: liczbę propozycji widać nad listą, opis sesji nic nie dodaje.
          : !["complete", "completed"].includes(session.status) && <p className="side-text search-message">{progressText(session.message)}</p> : null)}
      {session?.unknown_cost && <StatusNote tone="warning" title="Koszt czeka na potwierdzenie">Płatnych wywołań nie ponawiamy automatycznie.</StatusNote>}
      {detail?.instagram && <InstagramProgress detail={detail.instagram} />}
      {results.length > 0 && <div className="catalogue-section">
        <div className="product-list">{results.map((product) => <Fragment key={product.id}>
          <ProductRow product={product} onOpen={onOpen} onChanged={changed} />
          {(product.ad as any)?.source === "instagram" && <div className="row-extra">
            <details className="more-options"><summary>Dowody z Instagrama</summary><InstagramEvidence product={product} /></details>
            <ProductReview product={reviews.get(product.id) ?? product} onChanged={changed} />
          </div>}
        </Fragment>)}</div>
      </div>}
      {session && !isRunning(session.status) && !detail?.results.length && (
        <Blank
          title={
            session.status === "failed" || session.status === "interrupted"
              ? "Wyszukiwanie przerwane"
              : "Tym razem bez nowych propozycji"
          }
        >
          {session.status === "failed" || session.status === "interrupted"
            ? "Nie udało się ukończyć wyszukiwania. Powód jest widoczny powyżej."
            : "Nie znaleziono nowych produktów spełniających kryteria."}
        </Blank>
      )}
    </div>
  );
}
