import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Loader2, Megaphone, Pause, Pencil, Play, Plus, RotateCw, Settings2, X } from "lucide-react";
import { Button } from "./ui/button";
import { FilterMenu, FilterOption, Loading, MarketFlag, StatusNote } from "./common";
import { marketName } from "../lib/market";
import { api, date, errorText, peek } from "../lib/api";
import { usePolling } from "../lib/poll";
import { PERIODS, count, inheritedPause, major, metaState, percent, times, type AdResult, type AppCampaign, type Campaign, type CampaignApp, type CampaignOverview, type MetaAccount, type MetaNode, type Period } from "../lib/commerce";
import { AutomatPanel, RulesForm, adSetAutomat, effectiveRules } from "./campaign-automat";
import { ProductFilter, useProductFilter } from "./product-filter";

// Kampanie: po lewej konto, okres
// i podsumowanie, po prawej tabela. Sprzedaż i ROAS z prawdziwych płatności Stripe, nie z raportu Meta.
// Kampanie z panelu mają po rozwinięciu automat wyłączania, progi kampanii i zestawów oraz „Nowy zestaw”.
// Kampania z panelu powstaje wstrzymana — do pierwszego „Wznów” jest widoczna bez filtra jako „czeka na start”.
// Tabela (CampaignTable) i akcje (useCampaignActions) służą też monitoringowi w panelu kampanii produktu.
// Układ jak w Produktach: u góry konto, okres i widok w przyciskach z listą, pod nimi pasek wyników, niżej tabela na całą
// szerokość. W wierszu tylko nazwa, stan i krótkie oznaczenia; automat, progi i nowy zestaw po rozwinięciu kampanii.
// Osobna kampania na kraj: kampania z panelu ma przy nazwie flagę swojego kraju (rynek startu).
// Filtr „Produkt” obok okresu i widoku, a przy kampanii z panelu nazwa produktu prowadzi do jego zakładki Kampania.
// Bez noty „Nieudany start” (start z kampanią w Meta serwer dokańcza sam), bez „Zestaw reklam” przy każdym zestawie i bez
// „Wstrzymany wyżej” w każdym wierszu — zestaw i reklama pod wstrzymaną kampanią są przygaszone. Monitoring produktu pokazuje
// kampanię raz, w nagłówku (CampaignTable lead).
const PERIOD_KEY = "kampanie-okres";
const stored = (key: string) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch {} };
type SortKey = "name" | "budget" | "spend" | "ctr" | "cpc" | "payments" | "cpa" | "revenue" | "roas";
const COLUMNS: { key: SortKey; label: string; title?: string }[] = [
  { key: "budget", label: "Budżet", title: "Budżet dzienny" }, { key: "spend", label: "Wydatki" },
  { key: "ctr", label: "CTR", title: "Kliknięcia ÷ wyświetlenia" }, { key: "cpc", label: "CPC", title: "Koszt kliknięcia" },
  { key: "payments", label: "Sprzedaże", title: "Płatności Stripe z tej kampanii" }, { key: "cpa", label: "CPA", title: "Koszt sprzedaży: wydatki ÷ sprzedaże" },
  { key: "revenue", label: "Przychód", title: "Płatności Stripe po zwrotach" }, { key: "roas", label: "ROAS", title: "Przychód ÷ wydatki" },
];
/** Polska odmiana: 1 płatność, 2–4 płatności, 5+ płatności. */
const plural = (n: number, [one, few, many]: [string, string, string]) =>
  `${count(n)} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
const day = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
const valueOf = (c: Campaign, key: SortKey): number | string | null => key === "name" ? c.name.toLocaleLowerCase("pl") : key === "budget" ? c.dailyBudget : c.results?.[key] ?? null;
/** Budżet w groszach jako kwota; pełne złote bez „,00”. */
export const budgetText = (minor: number | null, currency: string) => minor == null ? "—"
  : new Intl.NumberFormat("pl-PL", { style: "currency", currency, minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(minor / 100);
const sum = (values: (number | null | undefined)[]) => values.some((v) => v != null) ? values.reduce<number>((n, v) => n + (v ?? 0), 0) : null;
const ratio = (a: number | null, b: number | null) => (a != null && b != null && b > 0 ? a / b : null);

/** Pauza, wznowienie i budżet z odświeżeniem po zmianie; komunikat o wyniku albo błąd Meta. */
export function useCampaignActions(accountId: string | undefined, currency: string, reload: () => Promise<void> | void) {
  const [busy, setBusy] = useState<string | null>(null), [notice, setNotice] = useState(""), [actionError, setActionError] = useState("");
  const act = async (key: string, path: string, body: Record<string, unknown>, message: string) => {
    setBusy(key); setActionError(""); setNotice("");
    try { await api(path, { accountId, ...body }); setNotice(message); await reload(); }
    catch (e) { setActionError(errorText(e)); } finally { setBusy(null); }
  };
  // Zestaw idzie z kampanią: wznowienie wstrzymanego „Nowego zestawu” budzi też jego reklamy.
  const status = (level: "campaign" | "adset" | "ad", node: MetaNode, action: "pause" | "activate", campaignId?: string) =>
    void act(node.id, "/api/meta/status", { level, id: node.id, action, ...(campaignId ? { campaignId } : {}) }, `${action === "pause" ? "Wstrzymano" : "Wznowiono"}: ${node.name}`);
  const budget = (level: "campaign" | "adset", id: string, name: string, dailyBudget: number) =>
    void act(id, "/api/meta/budget", { level, id, dailyBudget }, `Nowy budżet dzienny: ${name} — ${budgetText(dailyBudget, currency)}`);
  return { busy, notice, actionError, status, budget };
}

export function CampaignsPage({ onNew }: { onNew?: () => void } = {}) {
  const [accounts, setAccounts] = useState<{ accounts: MetaAccount[]; defaultAccountId: string } | null>(null), [accountsError, setAccountsError] = useState("");
  const [preset, setPreset] = useState<Period>(() => (PERIODS.some(([key]) => key === stored(PERIOD_KEY)) ? stored(PERIOD_KEY) as Period : "last_7d"));
  const [data, setData] = useState<CampaignOverview | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  const [showOff, setShowOff] = useState(false), [withForeign, setWithForeign] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "spend", dir: -1 });
  const [product, chooseProduct] = useProductFilter("kampanie-produkt");
  const version = useRef(0);
  const loadAccounts = useCallback(async () => {
    try {
      const d = await api<{ accounts: MetaAccount[]; defaultAccountId: string }>("/api/meta/accounts");
      if (!d.accounts.some((a) => a.id === d.defaultAccountId)) {
        setAccounts(null); setAccountsError("Skonfigurowane konto AI Dropshipping jest niedostępne."); return;
      }
      setAccounts(d); setAccountsError("");
    }
    catch (e) { setAccountsError(errorText(e)); }
  }, []);
  useEffect(() => { void loadAccounts(); }, [loadAccounts]);
  // To samo konto co przy tworzeniu kampanii; dawny wybór sandboxa w localStorage nie ma wpływu.
  const account = accounts?.accounts.find((a) => a.id === accounts.defaultAccountId);
  const load = useCallback(async () => {
    if (!account) return;
    const v = ++version.current; setLoading(true);
    try { const d = await api<CampaignOverview>(`/api/meta/campaigns?accountId=${account.id}&preset=${preset}`); if (v === version.current) { setData(d); setError(""); } }
    catch (e) { if (v === version.current) setError(errorText(e)); }
    finally { if (v === version.current) setLoading(false); }
  }, [account?.id, preset]);
  // Wyniki z Meta liczą się ~1,5 s: po powrocie na Kampanie (albo przy innym okresie widzianym wcześniej) ostatnie są od razu.
  useEffect(() => { setData(account ? peek<CampaignOverview>(`/api/meta/campaigns?accountId=${account.id}&preset=${preset}`) ?? null : null); }, [account?.id, preset]); // eslint-disable-line react-hooks/exhaustive-deps
  usePolling(load, 120000, load);
  const currency = data?.results?.currency ?? account?.currency ?? "PLN";
  const { busy, notice, actionError, status, budget } = useCampaignActions(account?.id, currency, load);
  const campaigns = data?.campaigns ?? [];
  // Kampania uruchomiona z panelu jest nasza także bez potwierdzonego powiązania z produktem (np. z nieudanego startu).
  const ours = campaigns.filter((c) => c.ours || !!data?.app?.campaigns[c.id]), foreign = ours.length > 0 && ours.length < campaigns.length;
  // Konto bywa wspólne z obcymi kampaniami: gdy są „nasze” (powiązane z produktem), domyślnie tylko one.
  const scoped = foreign && !withForeign ? ours : campaigns;
  // Wyłączone (wstrzymane, zarchiwizowane) domyślnie znikają z widoku i z sum; „Widok: wszystkie” je pokazuje,
  // także wstrzymane zestawy i reklamy działającej kampanii (np. przez automat).
  // Kampania z panelu czekająca na pierwsze „Wznów” nie jest wyłączona — operator musi ją widzieć, żeby ją uruchomić.
  const waiting = (c: Campaign) => c.status === "PAUSED" && awaitingStart(data?.app?.campaigns[c.id]);
  // „Działające” = faktycznie się wyświetlają albo są włączone i wymagają uwagi (odrzucone, problem, płatność); kampania z wszystkimi
  // zestawami wstrzymanymi przez automat nie jest działająca. Bez stanu z serwera — jak dotąd przełącznik kampanii.
  const isOn = (c: Campaign) => (c.delivery ? c.delivery.running || c.delivery.attention || c.delivery.state === "waiting" : c.status === "ACTIVE" || waiting(c));
  // Produkt kampanii to produkt jej startu w panelu; liczba przy produkcie — kampanie w bieżącym widoku.
  const productOf = (c: Campaign) => data?.app?.campaigns[c.id]?.productId ?? null;
  const names = useMemo(() => Object.fromEntries((data?.products ?? []).map((p) => [p.id, p.name])), [data?.products]);
  const shown = scoped.filter((c) => showOff || isOn(c));
  const productOptions = [...new Set(scoped.map(productOf).filter((id): id is string => !!id))]
    .map((id) => ({ id, name: names[id] ?? "Produkt", count: shown.filter((c) => productOf(c) === id).length })).sort((a, b) => a.name.localeCompare(b.name, "pl"));
  const chosen = productOptions.some((p) => p.id === product) ? product : "";
  const visible = useMemo(() => [...shown.filter((c) => !chosen || productOf(c) === chosen)].sort((a, b) => {
    const x = valueOf(a, sort.key), y = valueOf(b, sort.key);
    if (x == null || y == null) return x == null && y == null ? a.name.localeCompare(b.name, "pl") : x == null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  }), [scoped, showOff, sort, data?.app, chosen]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = visible.map((c) => c.results);
  // Budżet tego, co faktycznie działa; jeden nieznany składnik — suma nieznana (nie zaniżona).
  const runningBudgets = visible.map((c) => (c.delivery ? c.delivery.runningBudget : c.status === "ACTIVE" ? c.dailyBudget : 0));
  const spend = sum(r.map((x) => x?.spend)), revenue = sum(r.map((x) => x?.revenue)), payments = sum(r.map((x) => x?.payments));
  const clicks = sum(r.map((x) => x?.clicks)), impressions = sum(r.map((x) => x?.impressions)), purchases = sum(r.map((x) => x?.purchases));
  const results = data?.results;
  const periodLabel = PERIODS.find(([key]) => key === preset)?.[1] ?? "";
  return (
    <div className="page campaigns-page">
      <section className="catalogue-toolbar" aria-label="Kampanie — okres i wyniki">
        <div className="catalogue-head">
          <div className="catalogue-count"><h1>Kampanie</h1>{data && <span title="Kampanie w widoku">{visible.length}</span>}</div>
          <div className="catalogue-actions">
            {account && <Button variant="outline" size="icon-sm" aria-label="Odśwież" title="Odśwież" disabled={loading} onClick={() => void load()}>{loading ? <Loader2 className="animate-spin" /> : <RotateCw />}</Button>}
            {onNew && <Button size="sm" onClick={onNew}><Plus /> Nowa kampania</Button>}
          </div>
        </div>
        {account && <div className="catalogue-filters" role="group" aria-label="Widok kampanii">
          <FilterMenu label={`Okres: ${periodLabel}`}>
            {PERIODS.map(([key, label]) => <FilterOption key={key} multi={false} on={preset === key} onClick={() => { setPreset(key); store(PERIOD_KEY, key); }} option={{ key, label }} />)}
          </FilterMenu>
          {data && campaigns.length > 0 && <FilterMenu label={`Widok: ${showOff ? "wszystkie" : "działające"}${withForeign ? " + inne konta" : ""}`} active={showOff || withForeign}>
            <FilterOption multi={false} on={!showOff} onClick={() => setShowOff(false)} count={scoped.filter(isOn).length} option={{ key: "on", label: "Działające", hint: "Także czekające na pierwszy start" }} />
            <FilterOption multi={false} on={showOff} onClick={() => setShowOff(true)} count={scoped.length} option={{ key: "all", label: "Wszystkie", hint: "Także wstrzymane i zakończone kampanie, zestawy i reklamy" }} />
            {foreign && <FilterOption on={withForeign} onClick={() => setWithForeign((v) => !v)} count={campaigns.length - ours.length} option={{ key: "foreign", label: "Inne kampanie konta", hint: "Spoza panelu, bez powiązanego produktu" }} />}
          </FilterMenu>}
          {productOptions.length > 0 && <ProductFilter products={productOptions} value={chosen} total={shown.length} onChange={chooseProduct} />}
        </div>}
        {data && <dl className="stat-strip" aria-label="Wyniki kampanii w widoku">
          <div><dt>Wydatki</dt><dd>{major(spend, currency)}</dd></div>
          <div title="Płatności Stripe po zwrotach"><dt>Sprzedaż</dt><dd>{major(revenue, currency)}</dd></div>
          <div title="Sprzedaż ÷ wydatki"><dt>ROAS</dt><dd>{times(ratio(revenue, spend))}</dd></div>
          <div title={`Zakupy wg Meta: ${count(purchases ?? 0)}`}><dt>Koszt sprzedaży</dt><dd>{major(ratio(spend, payments), currency)} <small>{plural(payments ?? 0, ["sprzedaż", "sprzedaże", "sprzedaży"])}</small></dd></div>
          {!!results?.unmatched?.count && <div title="Płatności bez kampanii"><dt>Poza kampaniami</dt><dd>{major(results.unmatched.revenue, currency)} <small>{plural(results.unmatched.count, ["płatność", "płatności", "płatności"])}</small></dd></div>}
          {results && <p className="stat-strip-note">{results.period.from === results.period.to ? day(results.period.from) : `${day(results.period.from)} – ${day(results.period.to)}`} · wyniki Meta z {date(results.metaAsOf ?? results.asOf)}</p>}
        </dl>}
      </section>
      {accountsError ? <StatusNote tone="error" title="Brak połączenia z Meta" actions={<button type="button" className="inline-action" onClick={() => void loadAccounts()}>Spróbuj ponownie</button>}>{accountsError}</StatusNote>
        : !accounts ? <Loading label="Łączenie z Meta…" />
        : !account ? <div className="pane-empty"><span><Megaphone size={22} className="mx-auto mb-2" aria-hidden />Brak kont reklamowych Meta podpiętych do panelu.</span></div>
        : error && !data ? <StatusNote tone="error" title="Nie udało się wczytać kampanii" actions={<button type="button" className="inline-action" onClick={() => void load()}>Odśwież</button>}>{error}</StatusNote>
        : !data ? <Loading label="Wczytywanie kampanii…" />
        : <>
          {(notice || actionError || data.resultsError || results?.metaError || !!results?.unvalidated || results?.storeCount === 0) && <div className="campaign-notes">
            {actionError && <StatusNote tone="error" title="Meta nie przyjęła zmiany">{actionError}</StatusNote>}
            {notice && <StatusNote tone="success" title={notice} />}
            {data.resultsError && <StatusNote tone="warning" title="Wyniki chwilowo niedostępne" details={data.resultsError}>Wstrzymywanie i budżety działają.</StatusNote>}
            {results?.metaError && <MetaStale results={results} />}
            {!!results?.unvalidated && <StatusNote tone="warning" title={`${plural(results.unvalidated, ["płatność", "płatności", "płatności"])} bez potwierdzenia Stripe`}>Sprzedaż i ROAS mogą być zaniżone.</StatusNote>}
            {results?.storeCount === 0 && <p className="side-text">Do tego konta nie jest podpięty żaden nasz sklep, więc sprzedaży ze Stripe nie ma z czym połączyć.</p>}
          </div>}
          {visible.length === 0 ? <div className="pane-empty"><span><Megaphone size={22} className="mx-auto mb-2" aria-hidden />{campaigns.length ? "Żadna kampania nie działa. Wstrzymane pokażesz w „Widok: wszystkie”." : "Na tym koncie nie ma jeszcze kampanii."}</span></div>
          : <CampaignTable key={`${account.id}:${preset}`} campaigns={visible} apps={data.app?.campaigns} autostop={data.app?.autostop ?? null} currency={currency} busy={busy} showOff={showOff}
            accountId={account.id} preset={preset} onStatus={status} onBudget={budget} onReload={() => void load()} productLink productNames={names}
            sort={sort} onSort={(key) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "name" ? 1 : -1 }))}
            footer={<tr>
              <td /><td className="cell-name">Razem</td>
              <td className="num" title="Budżet dzienny tego, co faktycznie działa (kampanie i zestawy)">{budgetText(runningBudgets.some((b) => b == null) ? null : sum(runningBudgets), currency)}</td>
              <td className="num">{major(spend, currency)}</td><td className="num" title={`Kliknięcia: ${count(clicks)}`}>{percent(ratio(clicks, impressions))}</td>
              <td className="num">{major(ratio(spend, clicks), currency)}</td><td className="num">{count(payments)}</td><td className="num">{major(ratio(spend, payments), currency)}</td>
              <td className="num">{major(revenue, currency)}</td><td className="num">{times(ratio(revenue, spend))}</td><td />
            </tr>} />}
        </>}
    </div>
  );
}

/** Utworzona z panelu jako wstrzymana i jeszcze nieuruchomiona. */
export const awaitingStart = (app?: AppCampaign) => !!app?.launch && app.launch.status === "completed" && !app.launch.activate && !app.launch.startedAt;
type TableProps = Omit<Handlers, "app"> & { campaigns: Campaign[]; apps?: Record<string, AppCampaign>; footer?: ReactNode; initialOpen?: string[];
  sort?: { key: SortKey; dir: 1 | -1 }; onSort?: (key: SortKey) => void;
  /** Kampania pokazana nad tabelą (nagłówek kraju w monitoringu): bez własnego wiersza, od razu jej automat, zestawy i reklamy. */ lead?: string };
/** Kampanie jako wiersze tabeli; po rozwinięciu automat, zestawy i reklamy z pauzą, wznowieniem i budżetem w miejscu. */
export function CampaignTable({ campaigns, apps, footer, initialOpen = [], sort, onSort, lead, ...h }: TableProps) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(initialOpen));
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const header = (key: SortKey, label: string, title?: string, className = "num") => (
    <th className={className} aria-sort={sort?.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined} title={title}>
      {onSort ? <button type="button" onClick={() => onSort(key)}>{label}</button> : label}
    </th>
  );
  return <div className="table-wrap">
    <table className="data-table campaigns-table">
      <thead><tr>
        <th className="cell-expand" aria-label="Rozwiń" />
        {header("name", "Kampania", undefined, "cell-name")}
        {COLUMNS.map((c) => <Fragment key={c.key}>{header(c.key, c.label, c.title)}</Fragment>)}
        <th className="cell-actions" aria-label="Akcje" />
      </tr></thead>
      <tbody>{campaigns.map((c) => c.id === lead ? <ChildRows key={c.id} campaign={c} {...h} app={apps?.[c.id]} />
        : <CampaignRow key={c.id} campaign={c} open={open.has(c.id)} onToggle={() => toggle(c.id)} {...h} app={apps?.[c.id]} />)}</tbody>
      {footer && <tfoot>{footer}</tfoot>}
    </table>
  </div>;
}
type Handlers = { busy: string | null; currency: string; accountId: string; preset: Period; showOff: boolean; app?: AppCampaign; autostop: CampaignApp["autostop"]; onReload: () => void;
  /** Link „panel produktu” przy kampanii z panelu (lista Kampanie; w samym panelu produktu zbędny). */ productLink?: boolean;
  /** Nazwy produktów kampanii (lista Kampanie): nazwa przy kampanii prowadzi do zakładki Kampania produktu. */ productNames?: Record<string, string>;
  onStatus: (level: "campaign" | "adset" | "ad", node: MetaNode, action: "pause" | "activate", campaignId?: string) => void;
  onBudget: (level: "campaign" | "adset", id: string, name: string, dailyBudget: number) => void };
function CampaignRow({ campaign: c, open, onToggle, ...h }: Handlers & { campaign: Campaign; open: boolean; onToggle: () => void }) {
  const x = c.results, expandable = c.adSets.length > 0 || c.ads.length > 0 || !!h.app;
  const stopped = h.app ? c.adSets.filter((s) => h.app!.adSets[s.id]?.pausedAt && s.status !== "ACTIVE").length : 0;
  // Oznaczenia zamiast zdania z kropkami: tylko to, co wymaga uwagi. Ze stanem z serwera — jego uzupełnienie (np. „automat zatrzymał
  // 1 z 2 zestawów”, powód pauzy automatu, odrzucone reklamy); bez niego — jak dotąd czekanie na start i pauza automatu.
  const tags = (c.delivery ? [c.delivery.note && c.delivery.state !== "waiting" && { label: c.delivery.note, tone: c.delivery.tone === "bad" ? "bad" : "warn", title: "Szczegóły po rozwinięciu" }]
    : [
      c.status === "PAUSED" && awaitingStart(h.app) && { label: "Czeka na start", tone: "info", title: "Utworzona wstrzymana — uruchomisz ją przyciskiem ▶ obok" },
      stopped > 0 && { label: `Automat wstrzymał ${stopped === 1 ? "1 zestaw" : `${stopped} zestawy`}`, tone: "warn", title: "Szczegóły po rozwinięciu" },
    ]).filter(Boolean) as { label: string; tone: string; title: string }[];
  return <>
    <tr className="campaign-row" data-open={open || undefined}>
      <td className="cell-expand">{expandable && <button type="button" className="icon-action" aria-expanded={open} aria-label={`${open ? "Zwiń" : "Pokaż reklamy"}: ${c.name}`} onClick={onToggle}><ChevronRight size={15} /></button>}</td>
      <td className="cell-name">{h.app?.marketId ? <span className="cell-name-line"><MarketFlag market={{ id: h.app.marketId }} title={marketName(h.app.marketId)} /><strong title={c.name}>{c.name}</strong></span>
        : <strong title={c.name}>{c.name}</strong>}
        <span className="cell-tags"><StatusText node={c} />{tags.map((t) => <span key={t.label} className="cell-tag" data-tone={t.tone} title={t.title}>{t.label}</span>)}
          {h.productLink && h.app?.productId && <a className="cell-tag" href={`#/products/${h.app.productId}/campaign`} title="Otwórz produkt">{h.productNames?.[h.app.productId] ?? "Produkt"}</a>}</span></td>
      <td className="num"><BudgetCell value={c.dailyBudget} currency={h.currency} busy={h.busy === c.budget?.id} name={c.name}
        hint={c.budget ? undefined : c.adSets.length > 1 ? "Budżet w zestawach — zmień po rozwinięciu" : undefined}
        onSave={c.budget ? (value) => h.onBudget(c.budget!.level, c.budget!.id, c.name, value) : undefined} /></td>
      <td className="num">{major(x?.spend, h.currency)}</td><td className="num" title={x?.clicks != null ? `Kliknięcia: ${count(x.clicks)}` : undefined}>{percent(x?.ctr)}</td>
      <td className="num">{major(x?.cpc, h.currency)}</td>
      <td className="num" title={x?.purchases != null ? `Zakupy wg Meta: ${count(x.purchases)}` : undefined}>{count(x?.payments)}</td>
      <td className="num">{major(x?.cpa, h.currency)}</td>
      <td className="num" title={x && !x.complete ? "Część płatności czeka na uzgodnienie ze Stripe" : undefined}>{major(x?.revenue, h.currency)}{x && !x.complete && x.payments ? <sup aria-label="niepełne">*</sup> : null}</td>
      <td className="num">{times(x?.roas)}</td>
      <td className="cell-actions"><StatusAction node={c} busy={h.busy === c.id} onChange={(action) => h.onStatus("campaign", c, action)} /></td>
    </tr>
    {open && <ChildRows campaign={c} {...h} />}
  </>;
}

/** Stan kampanii, zestawu lub reklamy: kropka i słowo (kolor tylko dla problemów). */
export function StatusText({ node, masc = false }: { node: MetaNode; masc?: boolean }) {
  const s = metaState(node, masc);
  return <span className="meta-state" data-tone={s.tone}><i aria-hidden />{s.label}</span>;
}
/** Wstrzymaj od razu; wznowienie (wydaje pieniądze) wymaga drugiego kliknięcia. */
function StatusAction({ node, busy, onChange }: { node: MetaNode; busy: boolean; onChange: (action: "pause" | "activate") => void }) {
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (!confirm) return; const t = setTimeout(() => setConfirm(false), 5000); return () => clearTimeout(t); }, [confirm]);
  if (!node.status || node.status === "ARCHIVED" || node.status === "DELETED") return null;
  if (busy) return <Loader2 className="animate-spin inline" size={14} aria-label="Zapisywanie" />;
  if (node.status === "ACTIVE") return <button type="button" className="icon-action" title="Wstrzymaj" aria-label={`Wstrzymaj: ${node.name}`} onClick={() => onChange("pause")}><Pause size={14} /></button>;
  return confirm ? <button type="button" className="inline-action" onClick={() => { setConfirm(false); onChange("activate"); }}>Wznowić?</button>
    : <button type="button" className="icon-action" title="Wznów" aria-label={`Wznów: ${node.name}`} onClick={() => setConfirm(true)}><Play size={14} /></button>;
}

/** Budżet dzienny: kliknięcie zmienia go w miejscu; ponad dwukrotna podwyżka wymaga potwierdzenia. */
function BudgetCell({ value, currency, busy, name, hint, onSave }: { value: number | null; currency: string; busy: boolean; name: string; hint?: string; onSave?: (minor: number) => void }) {
  const [editing, setEditing] = useState(false), [text, setText] = useState(""), [confirm, setConfirm] = useState(false);
  const minor = Math.round(Number(text.replace(/\s/g, "").replace(",", ".")) * 100);
  const valid = text.trim() !== "" && Number.isSafeInteger(minor) && minor >= 370 && minor <= 2_000_000;
  const big = valid && value != null && minor > value * 2;
  const cancel = () => { setEditing(false); setConfirm(false); };
  if (busy) return <Loader2 className="animate-spin inline" size={14} aria-label="Zapisywanie" />;
  if (!editing) return onSave
    ? <button type="button" className="budget-value" title="Zmień budżet dzienny" aria-label={`Zmień budżet: ${name}`} onClick={() => { setText(value != null ? String(value / 100).replace(".", ",") : ""); setEditing(true); }}>
        {budgetText(value, currency)}<Pencil size={12} aria-hidden /></button>
    : <span title={hint}>{budgetText(value, currency)}</span>;
  return (
    <form className="budget-edit" onSubmit={(e) => { e.preventDefault(); if (!valid) return; if (big && !confirm) { setConfirm(true); return; } onSave?.(minor); cancel(); }}>
      <input autoFocus inputMode="decimal" aria-label={`Budżet dzienny (${currency}): ${name}`} value={text} onKeyDown={(e) => { if (e.key === "Escape") cancel(); }}
        onChange={(e) => { setText(e.target.value); setConfirm(false); }} />
      <button type="submit" className="inline-action" disabled={!valid} title={valid ? undefined : "Od 3,70 do 20 000"}>{confirm ? "Potwierdź" : "Zapisz"}</button>
      <button type="button" className="icon-action" aria-label="Anuluj" onClick={cancel}><X size={13} /></button>
    </form>
  );
}

/** Odświeżanie wyników z Meta stoi (np. przerwa po limicie Meta): tabela pokazuje ostatnie wyniki z bazy, a serwer sam spróbuje ponownie. */
export function MetaStale({ results }: { results: NonNullable<CampaignOverview["results"]> }) {
  return <StatusNote tone="warning" title="Wyniki z Meta chwilowo się nie odświeżają" details={results.metaError ?? undefined}>
    Widać ostatnie z {date(results.metaAsOf ?? undefined)}. Serwer sam spróbuje ponownie, a wstrzymywanie i budżety działają.</StatusNote>;
}

/** Zestawy i reklamy jako wiersze tej samej tabeli. Sprzedaż Stripe jest przypisana do kampanii, więc przy reklamach
 * w kolumnach Sprzedaże i CPA stoją zakupy według Meta — przygaszone, z podpowiedzią. */
function ChildRows({ campaign: c, ...h }: Handlers & { campaign: Campaign }) {
  const [results, setResults] = useState<Record<string, AdResult> | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let alive = true; setResults(null); setError("");
    // Wyniki reklam z bazy; `pending` — okresu jeszcze nie ma w bazie (pierwszy odczyt albo przerwa Meta).
    api<{ ads: Record<string, AdResult> | null; pending?: string | null }>(`/api/meta/ad-results?accountId=${h.accountId}&campaignId=${c.id}&preset=${h.preset}`)
      .then((d) => { if (!alive) return; if (d.ads) setResults(d.ads); else setError(d.pending || "Wyniki reklam są chwilowo niedostępne."); }).catch((e) => { if (alive) setError(errorText(e)); });
    return () => { alive = false; };
  }, [h.accountId, c.id, h.preset]);
  // Te same zasady w środku kampanii: wyłączone zestawy i reklamy tylko z filtrem „Wyłączone”.
  // Zestaw zatrzymany przez automat widać także w „Działających” — to powód, dla którego kampania (albo jej część) nie działa.
  const on = (n: MetaNode) => h.showOff || n.status === "ACTIVE" || n.delivery?.state === "autostop";
  const groups = c.adSets.filter(on).map((set) => ({ set, ads: c.ads.filter((a) => a.adSetId === set.id && on(a)) }));
  const loose = c.ads.filter((a) => on(a) && (!a.adSetId || !c.adSets.some((s) => s.id === a.adSetId)));
  const wait = (v: string) => (results ? v : "…");
  const [rules, setRules] = useState<string | null>(null);
  // Wyniki zestawu = suma jego reklam z okresu (zakupy według Meta).
  const setResult = (id: string) => {
    if (!results) return null;
    const t = c.ads.filter((a) => a.adSetId === id).reduce((n, a) => { const r = results[a.id]; if (r) { n.spend += r.spend; n.clicks += r.clicks; n.impressions += r.impressions; n.purchases += r.purchases; } return n; },
      { spend: 0, clicks: 0, impressions: 0, purchases: 0 });
    return { ...t, ctr: t.impressions ? t.clicks / t.impressions : null, cpc: t.clicks ? t.spend / t.clicks : null, cpa: t.purchases ? t.spend / t.purchases : null };
  };
  const automat = h.app && h.autostop;
  const inherited = automat ? effectiveRules(h.autostop!.defaults, h.app!.override) : null;
  const ad = (a: Campaign["ads"][number]) => {
    const x = results?.[a.id], off = inheritedPause(a);
    return <tr key={a.id} className="child-row ad-row" data-off={off || undefined}>
      <td />
      <td className="cell-name"><span className="ad-name">{a.thumbnail ? <img src={a.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <i aria-hidden />}
        <span><span className="ad-title" title={a.name}>{a.name}</span>{!off && <span className="cell-tags"><StatusText node={a} /></span>}</span></span></td>
      <td />
      <td className="num">{wait(major(x?.spend ?? 0, h.currency))}</td>
      <td className="num" title={x ? `Kliknięcia: ${count(x.clicks)}` : undefined}>{percent(x?.ctr)}</td>
      <td className="num">{major(x?.cpc, h.currency)}</td>
      <td className="num meta-num" title="Zakupy według Meta">{wait(count(x?.purchases ?? 0))}</td>
      <td className="num meta-num" title="Koszt zakupu według Meta">{major(x?.cpa, h.currency)}</td>
      <td /><td />
      <td className="cell-actions"><StatusAction node={a} busy={h.busy === a.id} onChange={(action) => h.onStatus("ad", a, action)} /></td>
    </tr>;
  };
  return <>
    {error && <tr className="child-row"><td /><td colSpan={2 + COLUMNS.length}><StatusNote tone="warning" title="Brak wyników reklam" details={error}>Stan i budżety są aktualne.</StatusNote></td></tr>}
    {automat && <tr className="child-row automat-row"><td /><td colSpan={1 + COLUMNS.length + 1}>
      <AutomatPanel app={h.app!} autostop={h.autostop} campaignId={c.id} adSetName={(id) => c.adSets.find((s) => s.id === id)?.name ?? `zestaw ${id}`} onReload={h.onReload}
        productHref={h.productLink ? `#/products/${h.app!.productId}/campaign` : undefined} /></td></tr>}
    {groups.map(({ set, ads }) => { const r = setResult(set.id), note = adSetAutomat(h.app, set.id), off = inheritedPause(set); return <Fragment key={set.id}>
      <tr className="child-row adset-row" data-off={off || undefined}>
        <td />
        <td className="cell-name"><strong title={set.name}>{set.name}</strong>
          {(!off || note || set.delivery?.note) && <span className="cell-tags">{!off && <StatusText node={set} masc />}{note && <span className="cell-tag" data-tone="warn">{note}</span>}
            {set.delivery?.note && set.delivery.state !== "autostop" && <span className="cell-tag" data-tone={set.delivery.tone === "bad" ? "bad" : "warn"}>{set.delivery.note}</span>}</span>}</td>
        <td className="num"><BudgetCell value={set.dailyBudget} currency={h.currency} busy={h.busy === set.id} name={set.name}
          onSave={set.dailyBudget != null && c.budget?.level !== "campaign" ? (value) => h.onBudget("adset", set.id, set.name, value) : undefined} /></td>
        <td className="num">{wait(major(r?.spend ?? 0, h.currency))}</td>
        <td className="num" title={r ? `Kliknięcia: ${count(r.clicks)}` : undefined}>{percent(r?.ctr)}</td>
        <td className="num">{major(r?.cpc, h.currency)}</td>
        <td className="num meta-num" title="Zakupy według Meta">{wait(count(r?.purchases ?? 0))}</td>
        <td className="num meta-num" title="Koszt zakupu według Meta">{major(r?.cpa, h.currency)}</td>
        <td /><td />
        <td className="cell-actions"><span className="row-actions">
          {automat && <button type="button" className="icon-action automat-edit" title="Progi automatu dla zestawu" aria-label={`Progi automatu: ${set.name}`} aria-expanded={rules === set.id}
            onClick={() => setRules((v) => (v === set.id ? null : set.id))}><Settings2 size={14} /></button>}
          <StatusAction node={set} busy={h.busy === set.id} onChange={(action) => h.onStatus("adset", set, action, c.id)} /></span></td>
      </tr>
      {rules === set.id && inherited && <tr className="child-row automat-row"><td /><td colSpan={1 + COLUMNS.length + 1}>
        <RulesForm scope="adset" id={set.id} campaignId={c.id} inherited={inherited} override={h.app!.adSets[set.id]?.override ?? null} app={h.app!}
          onDone={() => { setRules(null); h.onReload(); }} onCancel={() => setRules(null)} /></td></tr>}
      {ads.map(ad)}
    </Fragment>; })}
    {loose.map(ad)}
  </>;
}
