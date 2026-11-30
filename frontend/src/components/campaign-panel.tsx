import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ExternalLink, Heart, ImageOff, Loader2, Pause, Play, RotateCw } from "lucide-react";
import { Button } from "./ui/button";
import { FilterMenu, FilterOption, Fold, Loading, MarketFlag, StatusNote } from "./common";
import { Kpi } from "./metrics";
import { CampaignCreate, marketsOf } from "./campaign-launch";
import { useFinale, useLaunch } from "./product-finale";
import { CampaignTable, MetaStale, StatusText, awaitingStart, budgetText, useCampaignActions } from "./campaigns";
import { api, date, errorText, fileUrl, thumbUrl } from "../lib/api";
import { Dialog } from "./dialog";
import { usePolling } from "../lib/poll";
import { askConfirm } from "../lib/confirm";
import { countries, marketName } from "../lib/market";
import { MISSING_LABEL, finaleOf, money, budgetSum, names, publishConfirm, publishResultText, type FinaleCampaignMarket, type FinaleView, stoppedNow } from "../lib/finale";
import { LAUNCH_RUNNING, PERIODS, count, launchLabel, major, times, type Campaign, type Launch, type LaunchCreative, type LaunchGroup, type LaunchMarket, type LaunchOptions, type LaunchProduct, type PagePromotionView, type Period, type ProductCampaigns, type ProductFunnel, type FunnelCounts } from "../lib/commerce";

// Zakładka Kampania produktu: stan widać od razu, a każdy brak ma prosty przycisk, który go uzupełnia (np. Strona na Facebooku
// i jej podpięcie do kampanii). Jedna kolumna zamiast kroków po lewej i panelu po prawej:
// 1) nagłówek — stan kampanii jednym słowem i jedyna główna akcja („Uruchom kampanię”, gdy kampanie krajów czekają; budżety krajów
//    zmienia się w jej oknie, bez osobnej sekcji „Budżety”);
// 2) „Przygotowanie” — sklep, Strona na Facebooku, piksel, konto: każdy wiersz to stan i przycisk, który robi brakującą rzecz
//    („Opublikuj” — to samo jedno działanie co w Sklepie, „Załóż Stronę”, „Ponów”…), a gdy wszystko gotowe — jedna zwinięta linia;
// 3) „Kraje” — tabela: sklep, ulubione kreacje (♥ N z M ▾ rozwija pas kreacji pod wierszem), stan kampanii kraju i „Wznów”;
//    kreacje to miniatury serwera (thumbUrl), wybór do kampanii zmienia tylko serduszko i zawsze z potwierdzeniem; kliknięcie w
//    miniaturę otwiera powiększenie w oknie (większe i w wyższej jakości, bez nowej karty); gdy kampania kraju już powstała, serduszko przy
//    kreacji spoza niej dokłada ją do tej kampanii (backend/campaign-additions.ts);
// 4) „Wyniki” — monitoring kampanii po krajach, gdy którakolwiek powstała; 5) „Więcej” — ręczna kampania i historia startów.
// Kampanie krajów nadal tworzy sam serwer (product-finale.ts), wstrzymane; reklamy idą ze Strony marki produktu (jednej na produkt).
type Tone = "ok" | "wait" | "todo" | "bad";
type Item = { key: string; label: string; tone: Tone; text: ReactNode; action?: ReactNode; below?: ReactNode };
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
/** Adres sklepu z wersją językową („aksamitka.example/de-de”) — kraje produktu dzielą domenę. */
const site = (url: string) => { try { const u = new URL(url); return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`; } catch { return url; } };
const slash = (url: string | null | undefined) => (url ?? "").trim().replace(/\/+$/, "");
const hasCampaign = (l: Launch) => !!l.metaCampaignId && (l.status === "completed" || l.status === "failed");
const clock = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";
/** Kampania bierze najwyżej tyle ulubionych kraju (meta-launch.ts startPausedLaunch) — w kolejności kreacji. */
const CAMPAIGN_CREATIVES = 10;

function Dot({ tone }: { tone: Tone }) {
  return <span className="cp-dot" data-tone={tone} aria-hidden>{tone === "ok" ? <Check size={11} strokeWidth={3} /> : tone === "wait" ? <i /> : null}</span>;
}

/** W zakładce Kampania produktu bez onProduct i onBack: bez wyboru produktu i powrotu do Kampanii. */
export function CampaignPanel({ productId, onProduct, onBack }: { productId: string; onProduct?: (id: string) => void; onBack?: () => void }) {
  const picker = !!onProduct || !productId;
  const [products, setProducts] = useState<LaunchProduct[] | null>(picker ? null : []), [options, setOptions] = useState<LaunchOptions | null>(null), [error, setError] = useState("");
  const [promo, setPromo] = useState<PagePromotionView | null>(null), [promoBusy, setPromoBusy] = useState(false), [promoError, setPromoError] = useState("");
  // manual = „Utwórz kampanię ręcznie”; fresh = start zlecony na tym ekranie (wynik i instrukcja zostają widoczne).
  const [manual, setManual] = useState(false), [fresh, setFresh] = useState(false);
  useEffect(() => { if (picker) api<{ products: LaunchProduct[] }>("/api/meta/launch/products").then((d) => setProducts(d.products)).catch((e) => setError(errorText(e))); }, [picker]);
  // Bez wskazanego produktu: pierwszy z opublikowanym sklepem.
  const current = productId || products?.find((p) => p.ready)?.id || products?.[0]?.id || "";
  const load = useCallback(async () => {
    if (!current) return;
    try { setOptions(await api<LaunchOptions>(`/api/meta/launch/options?productId=${current}`)); setError(""); } catch (e) { setError(errorText(e)); }
  }, [current]);
  // Dostęp do reklam ze Strony marki: odczyt Meta zapamiętany na 2 min; „Sprawdź ponownie” czyta od razu.
  const checkPromo = useCallback(async (fresh = false) => {
    if (!current) return;
    setPromoBusy(true); setPromoError("");
    try { setPromo(await api<PagePromotionView>(`/api/meta/page-promotion?productId=${current}${fresh ? "&fresh=1" : ""}`)); } catch (e) { setPromoError(errorText(e)); } finally { setPromoBusy(false); }
  }, [current]);
  useEffect(() => { setOptions(null); setPromo(null); setManual(false); setFresh(false); }, [current]);
  const launches = options?.launches ?? [], running = launches.find((l) => LAUNCH_RUNNING.has(l.status)), made = launches.find(hasCampaign);
  const fbPage = options?.facebookPage?.enabled ? options.facebookPage.page : null;
  // Stan zakładki sam się odświeża: szybko, gdy Meta tworzy kampanię; co 30 s, gdy powstaje Strona albo dostęp do reklam; inaczej co 2 min.
  const going = !!fbPage && (fbPage.status === "queued" || fbPage.status === "creating") || promo?.promotion?.status === "ABSENT";
  usePolling(load, current ? (running ? 5000 : going ? 30000 : 120000) : null, current);
  const finale = useFinale(current), autoView = finale.view?.campaign.auto ? finale.view : null;
  const changed = (d?: FinaleView | null) => { if (d) finale.set(d); else void finale.reload(); void load(); };
  const launch = useLaunch(current, autoView, (d) => changed(finaleOf(d)));
  const pageId = options?.adPage?.id;
  useEffect(() => { setPromo(null); if (pageId) void checkPromo(); }, [pageId, checkPromo]);
  // Po przerwie Meta Strona sprawdza się sama (bez „Sprawdź ponownie”), chwilę po jej końcu.
  const promoRetry = promo?.promotion?.retryAt ? Date.parse(promo.promotion.retryAt) : NaN;
  useEffect(() => {
    if (!Number.isFinite(promoRetry)) return;
    const t = setTimeout(() => void checkPromo(true), Math.max(promoRetry - Date.now(), 0) + 5000);
    return () => clearTimeout(t);
  }, [promoRetry, checkPromo]);
  const product = products?.find((p) => p.id === current);

  const top = picker && (onBack || (products && products.length > 0)) ? <div className="cp-picker">
    {onBack && <button type="button" className="inline-action" onClick={onBack}><ArrowLeft size={14} /> Kampanie</button>}
    {/* Wybór produktu tym samym przyciskiem z listą co reszta panelu. */}
    {onProduct && products && products.length > 0 && <div className="cp-product">
      <FilterMenu title="Produkt kampanii" label={<span className="filter-menu-text">{product ? (product.brand ? `${product.brand} · ${product.name}` : product.name) : "Wybierz produkt"}</span>}>
        {products.map((p) => <FilterOption key={p.id} multi={false} on={p.id === current} onClick={() => onProduct(p.id)}
          option={{ key: p.id, label: p.brand ? `${p.brand} · ${p.name}` : p.name, hint: p.ready ? undefined : "Sklep nieopublikowany" }} />)}
      </FilterMenu></div>}
  </div> : null;

  let body: ReactNode;
  if (error && !options) body = <StatusNote tone="error" title="Nie udało się wczytać" actions={<button type="button" className="inline-action" onClick={() => void load()}>Spróbuj ponownie</button>}>{error}</StatusNote>;
  else if (!products || (current && !options)) body = <Loading label="Wczytywanie…" />;
  else if (!current) body = <div className="pane-empty"><span>Żaden produkt nie ma jeszcze sklepu do sprzedaży. Zbuduj go w zakładce Sklep produktu.</span></div>;
  else if (options) {
    const markets = marketsOf(options), currency = autoView?.campaign.currency ?? options.account?.currency ?? "PLN";
    const page = pageItem(options, promo, promoBusy, promoError);
    const ready = { page: page.tone === "ok", pixel: pixelItem(options).tone === "ok", account: !!options.account?.ready };
    const legacy = !autoView && (!!finale.view || finale.failed);
    const status = headline(options, autoView, legacy, ready, running, metaPause(options, promo));
    // Ręczna kampania czeka na Stronę, piksel, konto i choć jeden gotowy kraj (serwer i tak odmówi startu bez nich).
    const blocked = [...(ready.page ? [] : ["Strona na Facebooku"]), ...(ready.pixel ? [] : ["piksel Meta"]), ...(ready.account ? [] : ["konto reklamowe"]),
      ...(markets.some((m) => m.ready) ? [] : ["kraj ze sklepem live i kreacjami"])];
    // Start w toku z wcześniejszego wejścia: pakiet krajów, a start sprzed pakietów jako pakiet jednego kraju.
    const group: LaunchGroup | null = !running ? null : options.group?.markets.some((m) => m.launch && LAUNCH_RUNNING.has(m.launch.status)) ? options.group
      : { id: "", productId: current, activate: !!running.activate, createdAt: running.createdAt, markets: [{ marketId: running.marketId ?? "pl-PL", launch: running, error: null }] };
    const create = <CampaignCreate key={`${current}:${manual}`} productId={current} options={options} blocked={blocked} initial={fresh ? null : group}
      onLaunched={() => { setFresh(true); void load(); }} onChanged={() => void load()} onMonitor={() => { setManual(false); setFresh(false); void load(); }} />;
    body = <>
      <header className="cp-top">
        <div className="cp-top-title"><h2>Kampania</h2><span className="cp-pill" data-tone={status.tone}><Dot tone={status.tone} />{status.text}</span></div>
        {autoView?.campaign.paused.length ? <div className="cp-top-actions">{launch.button}</div> : null}
      </header>
      {(launch.error || launch.notice) && <p className={launch.error ? "product-markets-error" : "product-markets-notice"} role={launch.error ? "alert" : "status"}>{launch.error || launch.notice}</p>}
      {error && <StatusNote tone="error" title="Nie udało się odświeżyć">{error}</StatusNote>}
      <Readiness productId={current} options={options} finale={finale.view} page={page} onRecheck={() => void checkPromo(true)} onChanged={changed} />
      <Countries productId={current} markets={markets} finale={autoView} publish={finale.view?.publish ?? null} launches={launches} currency={currency} onChanged={changed} />
      {/* Bez finału formularz jest główną drogą; w trakcie startu zostaje w tym samym miejscu (postęp i wynik krajów). */}
      {legacy && (!made || fresh || !!running || manual) && <section className="cp-section" aria-label="Nowa kampania"><div className="cp-section-head"><h3>Nowa kampania</h3></div>{create}</section>}
      {/* Wyniki dopiero po uruchomieniu (wcześniej puste, a start robi „Uruchom kampanię”); bez finału — jak dotąd, od utworzenia. */}
      {(launches.some((l) => hasCampaign(l) && (!!l.startedAt || !!l.activate)) || (legacy && made)) && <section className="cp-section" aria-label="Wyniki"><div className="cp-section-head"><h3>Wyniki</h3></div>
        <CampaignMonitor productId={current} markets={markets} /></section>}
      <Fold title="Więcej" className="cp-more" open={!legacy && (manual || fresh || !!running)}>
        {!legacy && (manual || fresh || running) ? create
          : !(legacy && (!made || fresh || running || manual)) && <p><button type="button" className="inline-action" onClick={() => setManual(true)}>{legacy ? "Utwórz kolejną kampanię" : "Utwórz kampanię ręcznie"}</button></p>}
        {launches.length > 0 && <div className="cp-history"><small>Wcześniejsze starty</small>
          <ul className="launch-history">{launches.map((l) => <li key={l.id}><span>{date(l.createdAt)} · <MarketFlag market={{ id: l.marketId ?? "pl-PL" }} /> {markets.find((m) => m.id === (l.marketId ?? "pl-PL"))?.name ?? marketName(l.marketId ?? "pl-PL")}</span>
            <span data-tone={l.status === "completed" ? "good" : l.status === "failed" || l.status === "rejected" ? "bad" : "info"}>{launchLabel(l)}</span></li>)}</ul></div>}
      </Fold>
    </>;
  }
  return <div className="workspace campaign-panel"><div className="cp-page">{top}{body}</div></div>;
}

/**
 * Przerwa Meta: po starcie kampanii
 * z 10 reklamami Meta ogranicza zapytania konta (aplikacja na poziomie deweloperskim) i przez ok. 30 min nic nie sprawdzi. To nie brak
 * dostępu i nie sprawa do „Wymaga uwagi” — mija samo. Koniec przerwy z konta (BFF) albo ze sprawdzenia Strony; null — brak przerwy.
 */
function metaPause(o: LaunchOptions, promo: PagePromotionView | null): string | null {
  const at = [o.account?.pauseUntil, promo?.promotion?.code === "META_RATE_LIMITED" ? promo.promotion.retryAt : null]
    .map((v) => (v ? Date.parse(v) : NaN)).filter((t) => Number.isFinite(t) && t > Date.now());
  return at.length ? new Date(Math.max(...at)).toISOString() : null;
}

/** Stan kampanii jednym zdaniem w nagłówku: co się dzieje albo na co czeka. */
function headline(o: LaunchOptions, view: FinaleView | null, legacy: boolean, ready: { page: boolean; pixel: boolean; account: boolean }, running: Launch | undefined, pause: string | null): { tone: Tone; text: string } {
  const list = view?.campaign.markets ?? [], has = (s: FinaleCampaignMarket["state"]) => list.filter((m) => m.state === s).map((m) => m.market_id);
  // Kampania w trakcie, którą serwer dokończy później (np. po przerwie Meta): kiedy, zamiast samego „tworzy”.
  const resume = pause ?? list.filter((m) => m.state === "creating" && m.at).map((m) => m.at!).sort().pop() ?? null;
  if (running || has("creating").length) return { tone: "wait", text: resume ? `Meta tworzy kampanię · dokończy ok. ${clock(resume)}` : "Meta tworzy kampanię" };
  if (pause) return { tone: "wait", text: `Przerwa w Mecie do ok. ${clock(pause)}` };
  // „Działa” tylko to, co faktycznie się wyświetla; uruchomione, które teraz stoją (automat, pauza, odrzucone) — osobno.
  const started = list.filter((m) => m.state === "started" && !stoppedNow(m)).map((m) => m.market_id), stopped = list.filter(stoppedNow),
    paused = view?.campaign.paused ?? [], starting = list.filter((m) => m.state === "starting");
  // Start w toku (zlecenie „Uruchom kampanię”): co już działa, co się włącza i kiedy dokończy po przerwie Meta.
  if (starting.length) {
    const next = pause ?? starting.map((m) => m.at).filter((v): v is string => !!v).sort().pop() ?? null;
    return { tone: "wait", text: [started.length && `Działa: ${names(started)}`, `Uruchamia się: ${names(starting.map((m) => m.market_id))}`, next && `dokończy ok. ${clock(next)}`].filter(Boolean).join(" · ") };
  }
  const halted = stopped.map((m) => `${names([m.market_id])} — ${m.delivery!.label.toLowerCase()}`).join(" · ");
  if (started.length) return { tone: stopped.some((m) => m.delivery!.attention) ? "bad" : "ok", text: [paused.length ? `Działa: ${names(started)} · czeka: ${names(paused.map((p) => p.market_id))}` : `Działa${list.length > 1 ? `: ${names(started)}` : ""}`, halted && `nie działa: ${halted}`].filter(Boolean).join(" · ") };
  if (stopped.length) return { tone: stopped.some((m) => m.delivery!.attention) ? "bad" : "todo", text: list.length > 1 || paused.length ? `Nie działa: ${halted}` : `${stopped[0].delivery!.label}${stopped[0].delivery!.note ? ` · ${stopped[0].delivery!.note}` : ""}` };
  if (paused.length) return { tone: "todo", text: `Gotowa do uruchomienia · ${names(paused.map((p) => p.market_id))}` };
  // Bez finału (stary serwer, AUTO_CAMPAIGNS=off) nic nie powstaje samo: kampanię tworzy formularz, a start — „Wznów” w Wynikach.
  const made = o.launches.filter(hasCampaign);
  if (legacy && made.length) return made.some((l) => l.startedAt || l.activate) ? { tone: "ok", text: "Uruchomiona" } : { tone: "todo", text: "Wstrzymana — ▶ Wznów w Wynikach" };
  const soon = [...has("settling"), ...has("pending")];
  if (soon.length) return { tone: "wait", text: `Powstanie sama · ${names(soon)}` };
  const markets = marketsOf(o);
  if (!markets.some((m) => m.store?.ready && m.store.ownDomain)) return { tone: "todo", text: "Czeka na sklep" };
  if (!ready.page) return { tone: "wait", text: "Czeka na Stronę na Facebooku" };
  if (!ready.account) return { tone: "bad", text: "Konto reklamowe niegotowe" };
  if (!view && !legacy) return { tone: "wait", text: "Sprawdzam stan…" };
  if (legacy) return markets.some((m) => m.ready) ? { tone: "todo", text: "Gotowa do utworzenia" } : { tone: "todo", text: "Czeka na kreacje" };
  if (has("creatives").length) return { tone: "todo", text: "Wybierz kreacje (♥)" };
  if (has("refused").length || has("failed").length) return { tone: "bad", text: "Kampania wymaga uwagi" };
  return { tone: "wait", text: "Powstanie sama, wstrzymana" };
}

/** Strona marki na Facebooku: jedna na produkt, reklamy wszystkich krajów idą z niej; gotowa = założona i udostępniona do reklam. */
function pageItem(o: LaunchOptions, promo: PagePromotionView | null, busy: boolean, error: string): Item & { kind: string } {
  const fb = o.facebookPage?.enabled ? o.facebookPage : null, p = fb?.page, out = !!fb?.session && fb.session.state !== "ok";
  const base = { key: "page", label: "Strona na Facebooku" };
  if (o.adPage) {
    const s = promo?.promotion?.status, name = o.adPage.url ? <a className="inline-action" href={o.adPage.url} target="_blank" rel="noreferrer">{o.adPage.name}</a> : <strong>{o.adPage.name}</strong>;
    if (s === "ELIGIBLE") return { ...base, kind: "ready", tone: "ok", text: <>{name} · reklamy wszystkich krajów idą z tej Strony</> };
    if (s === "ABSENT") return { ...base, kind: "absent", tone: "wait", text: <>{name} · system udostępnia ją do reklam</> };
    // Przerwa Meta: Strona nie była sprawdzana — to nie brak dostępu; sprawdzi się sama po przerwie (wyjaśnienie w wierszu konta).
    if (s === "UNVERIFIED" && promo?.promotion?.code === "META_RATE_LIMITED")
      return { ...base, kind: "paused", tone: "wait", text: <>{name} · sprawdzę dostęp do reklam po przerwie w Mecie{promo.promotion.retryAt ? ` (ok. ${clock(promo.promotion.retryAt)})` : ""}</> };
    if (s === "UNVERIFIED") return { ...base, kind: "unverified", tone: "bad", text: <>{name} · nie udało się sprawdzić, czy konto może z niej reklamować</> };
    if (error) return { ...base, kind: "error", tone: "bad", text: <>{name} · {error}</> };
    return { ...base, kind: "checking", tone: "wait", text: <>{name} · {busy ? "sprawdzam dostęp do reklam…" : "dostęp do reklam niesprawdzony"}</> };
  }
  if (!fb) return { ...base, kind: "off", tone: "bad", text: "zakładanie Stron wyłączone na serwerze" };
  if (p?.status === "creating") return { ...base, kind: "creating", tone: "wait", text: `agent zakłada Stronę „${p.name}”…` };
  if (p?.status === "queued") return { ...base, kind: "queued", tone: out ? "bad" : "wait",
    text: out ? "czeka na logowanie Facebooka" : `${p.operator_notes ? "poprawka w kolejce" : "w kolejce"}${fb.ahead ? ` (${fb.ahead} przed nią)` : ""} · ${fb.paused ?? (fb.next_attempt_at ? `start ${date(fb.next_attempt_at)}` : fb.daily.used >= fb.daily.max ? "limit Stron na dziś, start jutro" : "start w ciągu minuty")}` };
  if (p?.status === "manual") return { ...base, kind: "manual", tone: "bad", text: `nie założona: ${p.error ?? "agent nie dał rady"}` };
  if (p?.status === "ready") return { ...base, kind: "checking", tone: "wait", text: `„${p.name}” · podpinam do konta reklamowego` };
  if (!o.store?.ready) return { ...base, kind: "later", tone: "wait", text: "założy się i podepnie sama po publikacji sklepu" };
  return { ...base, kind: "none", tone: "todo", text: "brak" };
}

/** Piksel konta reklamowego na sklepie: podpina go sam serwer przy publikacji (jedno konto dla wszystkich wersji językowych). */
function pixelItem(o: LaunchOptions): Item {
  const markets = marketsOf(o), a = o.account;
  const s = (markets.find((m) => m.store?.ready && m.store.ownDomain) ?? markets.find((m) => m.store?.ready) ?? markets[0])?.store;
  const base = { key: "pixel", label: "Piksel Meta" };
  if (!a) return { ...base, tone: "wait", text: "czeka na konto reklamowe" };
  if (!s?.ready) return { ...base, tone: "wait", text: "podepnie się sam po publikacji sklepu" };
  if (!s.pixel?.id) return { ...base, tone: "bad", text: "konto reklamowe nie ma piksela" };
  if (!s.ownDomain) return { ...base, tone: "bad", text: "sklep bez własnej domeny — piksel działa tylko na domenie sklepu" };
  return { ...base, tone: "ok", text: `podpięty na ${host(s.liveUrl!)}${s.pixel.linkedNow ? " · teraz" : ""}${s.pixel.matches ? "" : " · przepnie się przy starcie"}` };
}

/** „Przygotowanie”: sklep, Strona na Facebooku, piksel i konto — stan i przycisk, który robi brakującą rzecz; gotowe zwija się do jednej linii. */
function Readiness({ productId, options: o, finale, page, onRecheck, onChanged }: { productId: string; options: LaunchOptions; finale: FinaleView | null;
  page: Item & { kind: string }; onRecheck: () => void; onChanged: (d?: FinaleView | null) => void }) {
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState(""), [fixing, setFixing] = useState(false), [notes, setNotes] = useState("");
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key); setError(""); setNotice("");
    try { await work(); } catch (e) { setError(errorText(e)); } finally { setBusy(""); }
  };
  const markets = marketsOf(o), live = markets.filter((m) => m.store?.ready && m.store.ownDomain), pub = finale?.publish;
  const shopTab = <a className="inline-action" href={`#/products/${productId}/page`}>Otwórz Sklep</a>;
  const publish = () => run("publish", async () => {
    const now = pub?.now.map((x) => x.market_id) ?? [];
    if (!(await askConfirm(publishConfirm(now, pub?.later ?? [])))) return;
    const d = await api<FinaleView & { result?: any }>(`/api/products/${encodeURIComponent(productId)}/finale`, { action: "publish" });
    const out = publishResultText(d.result, finaleOf(d)?.publish.problems ?? []);
    if (out.bad) setError(out.text); else setNotice(out.text);
    onChanged(finaleOf(d));
  });
  let store: Item;
  const mainUrl = (o.store?.ready && o.store.liveUrl) || live[0]?.store?.liveUrl || null;
  if (markets.length && live.length === markets.length) store = { key: "store", label: "Sklep", tone: "ok",
    text: <><a className="inline-action" href={mainUrl!} target="_blank" rel="noreferrer">{host(mainUrl!)}</a>{` · live${markets.length > 1 ? ` · ${countries(markets.length)}` : ""}`}</> };
  else if (pub?.consent) store = { key: "store", label: "Sklep", tone: "wait", text: `${live.length ? `live: ${names(live.map((m) => m.id))} · ` : ""}${pub.waiting ?? "reszta opublikuje się sama po odbiorze"}` };
  else if (pub?.can) store = { key: "store", label: "Sklep", tone: "todo",
    text: pub.now.length ? `gotowe do publikacji: ${names(pub.now.map((x) => x.market_id))}${pub.later.length ? ` · ${names(pub.later)} po odbiorze` : ""}` : pub.waiting ?? "sklep główny kończy odbiór",
    action: <Button size="sm" disabled={!!busy} onClick={() => void publish()}>{busy === "publish" ? "Publikowanie…" : "Opublikuj"}</Button> };
  else if (pub) store = { key: "store", label: "Sklep", tone: "todo", text: pub.missing.length ? `brakuje: ${pub.missing.map((k) => MISSING_LABEL[k]).join(", ")}` : pub.waiting ?? "nieopublikowany", action: shopTab };
  else store = { key: "store", label: "Sklep", tone: live.length ? "ok" : "todo", text: live.length ? `live: ${names(live.map((m) => m.id))}` : "nieopublikowany", action: live.length ? undefined : shopTab };

  // Strona: przycisk tam, gdzie człowiek może coś zrobić; reszta dzieje się sama (kolejka agenta, dostęp do reklam, podpięcie).
  const fb = o.facebookPage?.enabled ? o.facebookPage : null, fbp = fb?.page, liveUrl = o.store?.ready ? o.store.liveUrl : null;
  const requestPage = (text?: string) => run("page", async () => { await api("/api/meta/facebook-page", { productId, ...(text ? { notes: text } : {}) }); setFixing(false); setNotes(""); onChanged(); });
  const pageAction = page.kind === "none" ? <Button size="sm" disabled={!!busy} onClick={() => void requestPage()}>{busy === "page" ? "Zlecanie…" : "Załóż Stronę"}</Button>
    : page.kind === "manual" ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void requestPage()}>{busy === "page" ? "Zlecanie…" : "Spróbuj ponownie"}</Button>
    // Logowanie przez agenta: formularz w panelu; po udanym logowaniu sprawdzenie wznawia kolejkę Stron.
    : page.kind === "queued" && page.tone === "bad" ? <a className="inline-action" href="#/login/facebook">Zaloguj</a>
    : page.kind === "absent" ? <button type="button" className="inline-action" disabled={!!busy} onClick={() => void run("page", async () => { await api("/api/meta/page-access", { productId }); onRecheck(); onChanged(); })}>{busy === "page" ? "Przygotowanie…" : "Ponów"}</button>
    : page.kind === "unverified" || page.kind === "error" ? <button type="button" className="inline-action" onClick={onRecheck}><RotateCw size={13} aria-hidden /> Sprawdź ponownie</button>
    : page.kind === "ready" && fbp?.status === "ready" && !fixing ? <button type="button" className="inline-action" onClick={() => setFixing(true)}>Popraw</button> : undefined;
  // Strona założona przed publikacją sklepu nie ma jego adresu: jedna poprawka agenta dopisuje witrynę.
  const noWebsite = !!o.adPage && !!liveUrl && fbp?.status === "ready" && slash(o.website) !== slash(liveUrl);
  const below = <>
    {noWebsite && <p className="cp-item-note">Strona nie ma adresu sklepu · <button type="button" className="inline-action" disabled={!!busy}
      onClick={() => void requestPage(`Ustaw witrynę Strony na ${liveUrl} (sekcja „Informacje” → „Witryna”). Poza tym nic na Stronie nie zmieniaj.`)}>Dopisz {host(liveUrl!)}</button></p>}
    {fixing && <div className="cp-fix">
      <textarea className="native-select" rows={3} aria-label="Co poprawić na Stronie" placeholder="Np. na tle i w poście 1 produkt jest źle narysowany — zrób nowe grafiki" value={notes} disabled={!!busy} onChange={(e) => setNotes(e.target.value)} />
      <span><Button size="sm" disabled={!!busy || notes.trim().length < 5} onClick={() => void requestPage(notes.trim())}>{busy === "page" ? "Zlecanie…" : "Wyślij agentowi"}</Button>
        <button type="button" className="inline-action" disabled={!!busy} onClick={() => { setFixing(false); setNotes(""); }}>Anuluj</button></span>
    </div>}
  </>;
  // Przerwa Meta dotyczy konta reklamowego (limit zapytań jest na koncie): tu jedno wyjaśnienie, bez powtarzania w wierszu Strony.
  const pause = o.account?.ready && o.account.pauseUntil && Date.parse(o.account.pauseUntil) > Date.now() ? o.account.pauseUntil : null;
  const account: Item = { key: "account", label: "Konto reklamowe", tone: !o.account?.ready ? "bad" : pause ? "wait" : "ok",
    text: o.accountError ?? (!o.account ? "brak konta" : !o.account.ready ? o.account.blockers.join(" ")
      : pause ? `${o.account.name} · Meta chwilowo ogranicza zapytania (za dużo naraz), wraca ok. ${clock(pause)} — nic nie trzeba robić`
      : `${o.account.name}${o.account.currency ? ` · ${o.account.currency}` : ""}`) };
  const items: Item[] = [store, { ...page, action: pageAction, below }, pixelItem(o), account];
  const done = items.every((i) => i.tone === "ok") && !fixing && !noWebsite;
  const list = <ul className="cp-ready" aria-label="Przygotowanie">{items.map((i) => <li key={i.key} data-tone={i.tone}>
    <Dot tone={i.tone} /><strong>{i.label}</strong><span className="cp-ready-text">{i.text}</span>{i.action ? <span className="cp-ready-action">{i.action}</span> : <span />}
    {i.below && <div className="cp-ready-below">{i.below}</div>}
  </li>)}</ul>;
  const messages = (error || notice) && <p className={error ? "product-markets-error" : "product-markets-notice"} role={error ? "alert" : "status"}>{error || notice}</p>;
  if (done) return <details className="cp-section cp-ready-fold"><summary><Dot tone="ok" /><span>Sklep, Strona na Facebooku, piksel i konto gotowe</span><ChevronDown size={15} aria-hidden /></summary>{list}{messages}</details>;
  return <section className="cp-section" aria-label="Przygotowanie"><div className="cp-section-head"><h3>Przygotowanie</h3></div>{list}{messages}</section>;
}

/** Stan kampanii kraju krótko, z tonem (wiersz kraju). */
function campaignCell(m: FinaleCampaignMarket, currency: string): { tone: Tone; text: string } {
  switch (m.state) {
    case "store": return { tone: "wait", text: "czeka na sklep" };
    case "creatives": return m.creatives ? { tone: "todo", text: "wybierz kreacje (♥)" } : { tone: "bad", text: "brak gotowych kreacji" };
    case "conflict": return { tone: "wait", text: "jeden język na kraj" };
    case "settling": return { tone: "wait", text: `powstanie ok. ${clock(m.at)}, wstrzymana` };
    case "pending": return { tone: "wait", text: "powstanie sama, wstrzymana" };
    case "gate": return { tone: "wait", text: `czeka: ${m.reason ?? "Strona i konto"}` };
    case "creating": return { tone: "wait", text: m.at ? `Meta tworzy kampanię · dokończy ok. ${clock(m.at)}` : "Meta tworzy kampanię" };
    case "paused": return m.reason ? { tone: "bad", text: `nie wystartowała — ${m.reason}` } : { tone: "todo", text: `wstrzymana · ${money(budgetSum(m.launch?.budgets ?? {}), currency)} dziennie` };
    // Po „Uruchom kampanię” serwer włącza reklamy, zestaw i kampanię kraju po kolei; przerwa Meta — dokończy sam o tej godzinie.
    case "starting": return { tone: "wait", text: m.at ? `uruchamia się · dokończy ok. ${clock(m.at)}` : "uruchamia się…" };
    // Ruszyła, a teraz nie działa (automat, pauza w Meta, odrzucone reklamy): faktyczny stan z serwera zamiast „działa”.
    case "started": return stoppedNow(m) ? { tone: m.delivery!.attention || m.delivery!.tone === "bad" ? "bad" : "todo", text: [m.delivery!.label.toLowerCase(), m.delivery!.note].filter(Boolean).join(" · ") } : { tone: "ok", text: m.delivery?.state === "review" ? "w sprawdzaniu w Meta" : "działa" };
    case "failed": return { tone: "bad", text: "niepełna" };
    case "waiting": return { tone: "wait", text: `ponowienie ok. ${clock(m.at)}` };
    case "refused": return { tone: "bad", text: "nie powstała" };
  }
}

/** „Kraje”: jeden wiersz na kraj — sklep, ulubione kreacje (rozwijany pas), kampania kraju i jej akcja. */
function Countries({ productId, markets, finale, publish, launches, currency, onChanged }: { productId: string; markets: LaunchMarket[]; finale: FinaleView | null;
  publish: FinaleView["publish"] | null; launches: Launch[]; currency: string; onChanged: (d?: FinaleView | null) => void }) {
  const [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState(""), [error, setError] = useState("");
  const post = async (key: string, body: Record<string, unknown>) => {
    setBusy(key); setError("");
    try { const d = await api<FinaleView & { result?: { queued?: unknown[] } | null }>(`/api/products/${encodeURIComponent(productId)}/finale`, body); onChanged(finaleOf(d)); return d; }
    catch (e) { setError(errorText(e)); return null; } finally { setBusy(""); }
  };
  // Serduszko = kreacja w kampanii kraju; zmiana idzie też na tę samą reklamę w pozostałych krajach (market-favorites.ts), więc zawsze z potwierdzeniem.
  const favorite = async (c: LaunchCreative) => {
    const add = !c.favorite;
    const ok = await askConfirm({ title: add ? "Dodać do kampanii?" : "Usunąć z kampanii?",
      body: `„${c.label}” ${add ? "pójdzie" : "nie pójdzie"} do kampanii — także ta sama reklama w pozostałych krajach.`, ok: add ? "Dodaj do kampanii" : "Usuń z kampanii" });
    if (ok) await post(c.assetId, { action: "favorite", asset_id: c.assetId, value: add });
  };
  // Kampania kraju już powstała: serduszko dokłada kreację do niej (i tę samą reklamę do kampanii pozostałych krajów, które ją mają
  // gotową). Uruchomiona — reklama od razu się wyświetla; wstrzymana — ruszy z „Uruchom kampanię”. Brak zestawu tego typu = nowy zestaw.
  const addToCampaign = async (m: LaunchMarket, fm: FinaleCampaignMarket, c: LaunchCreative) => {
    const started = fm.state === "started", noSet = fm.launch?.budgets?.[c.media] == null, kind = c.media === "video" ? "wideo" : "zdjęć";
    const ok = await askConfirm({ title: "Dodać do kampanii?", ok: "Dodaj do kampanii",
      body: `„${c.label}” dojdzie do kampanii: ${m.name}${started ? " i od razu zacznie się wyświetlać" : " — ruszy razem z nią po „Uruchom kampanię”"}. Ta sama reklama dojdzie też do kampanii w pozostałych krajach, w których jest gotowa.${noSet ? ` Kampania nie ma jeszcze zestawu ${kind} — powstanie nowy z budżetem ${money(DEFAULT_SET_BUDGET, currency)} dziennie${started ? ", od razu włączony" : ""}.` : ""}` });
    if (!ok) return;
    const d = await post(c.assetId, { action: "campaign_add", asset_id: c.assetId });
    if (d && !d.result?.queued?.length) setError(`„${c.label}” nie doszła — jest już w kampanii albo nie jest gotowa do reklam w tym kraju.`);
  };
  return <section className="cp-section" aria-label="Kraje">
    <div className="cp-section-head"><h3>Kraje</h3></div>
    <div className="cp-countries" role="table" aria-label="Kraje kampanii">
      <div className="cp-country-cols" role="row"><span role="columnheader">Kraj</span><span role="columnheader">Sklep</span><span role="columnheader">Kreacje do kampanii</span><span role="columnheader">Kampania</span><span /></div>
      {markets.map((m) => {
        const fm = finale?.campaign.markets.find((x) => x.market_id === m.id);
        const s = m.store, store: { tone: Tone; text: ReactNode } = !s ? { tone: "bad", text: "brak wersji kraju" }
          : s.ready && s.ownDomain ? { tone: "ok", text: <a className="inline-action" href={s.liveUrl!} target="_blank" rel="noreferrer">{site(s.liveUrl!)}</a> }
          : s.ready ? { tone: "bad", text: "bez własnej domeny" }
          // Wersja kraju przed publikacją: gotowa (czeka na „Opublikuj” w Przygotowaniu), publikuje się po zgodzie albo jeszcze się robi.
          : publish?.now.some((x) => x.market_id === m.id) ? (publish.consent ? { tone: "wait", text: "publikuje się" } : { tone: "todo", text: "gotowy do publikacji" })
          : publish?.later.includes(m.id) ? { tone: "wait", text: "w przygotowaniu" } : { tone: "wait", text: "nieopublikowany" };
        const own = launches.filter((l) => (l.marketId ?? "pl-PL") === m.id), last = own.find(hasCampaign) ?? own[0];
        const camp = fm ? campaignCell(fm, currency) : last ? { tone: (hasCampaign(last) ? "ok" : LAUNCH_RUNNING.has(last.status) ? "wait" : "bad") as Tone, text: launchLabel(last).toLowerCase() }
          : { tone: "wait" as Tone, text: m.conflict ?? (m.ready ? "gotowy do kampanii" : !(s?.ready && s.ownDomain) ? "czeka na sklep" : !m.creatives.length ? "czeka na kreacje" : m.blockers[0] ?? "niegotowy") };
        // Kampania w Meta, do której serduszko dokłada (wstrzymana, uruchamiana albo działająca); w trakcie tworzenia i niepełna — tylko podgląd.
        const live = fm && ["paused", "starting", "started"].includes(fm.state) && fm.campaign_assets ? fm : null;
        const editable = !fm || !["creating", "paused", "starting", "started", "failed"].includes(fm.state);
        const favs = live ? m.creatives.filter((c) => live.campaign_assets!.includes(c.assetId)).length : m.creatives.filter((c) => c.favorite).length;
        const expanded = open === m.id;
        return <div key={m.id} className="cp-country" role="rowgroup" data-open={expanded || undefined}>
          <div className="cp-country-row" role="row">
            <span className="cp-country-name" role="cell"><MarketFlag market={m} /><strong>{m.name}</strong></span>
            <span className="cp-cell" role="cell" data-label="Sklep"><Dot tone={store.tone} /><span>{store.text}</span></span>
            <span className="cp-cell" role="cell" data-label="Kreacje">{m.creatives.length
              ? <button type="button" className="cp-fav-toggle" data-tone={favs ? undefined : "todo"} aria-expanded={expanded} aria-controls={`cp-drawer-${m.id}`} onClick={() => setOpen(expanded ? null : m.id)}>
                <Heart size={14} aria-hidden /><strong>{favs}</strong>{" "}<small>z {m.creatives.length}</small><ChevronDown className="cp-chevron" size={15} aria-hidden /><span className="sr-only"> {expanded ? "Zwiń kreacje" : "Pokaż kreacje"}</span></button>
              : <><Dot tone="bad" /><a className="inline-action" href={`#/products/${productId}/creatives`}>brak — zakładka Reklamy</a></>}</span>
            <span className="cp-cell" role="cell" data-label="Kampania" title={fm?.reason ?? last?.error ?? undefined}><Dot tone={camp.tone} /><span>{camp.text}</span></span>
            <span className="cp-country-actions" role="cell">{fm && (fm.state === "refused" || fm.state === "failed") && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void post(`resume:${m.id}`, { action: "resume", kind: "campaign", market_id: m.id })}>Wznów</Button>}</span>
          </div>
          {expanded && <CreativeDrawer id={`cp-drawer-${m.id}`} creatives={m.creatives} editable={editable && !!finale} busy={busy} onFavorite={(c) => void favorite(c)}
            campaign={live ? { started: live.state === "started", assets: live.campaign_assets!, additions: live.additions ?? [] } : null} onAdd={live ? (c) => void addToCampaign(m, live, c) : undefined} />}
        </div>;
      })}
    </div>
    {error && <p className="product-markets-error" role="alert">{error}</p>}
  </section>;
}

/** Domyślny budżet dzienny nowego zestawu (meta-launch.ts DEFAULT_ADSET_BUDGET) — w potwierdzeniu dołożenia kreacji bez zestawu jej typu. */
const DEFAULT_SET_BUDGET = 5000;
type DrawerCampaign = { started: boolean; assets: string[]; additions: NonNullable<FinaleCampaignMarket["additions"]> };
/** Pas kreacji kraju pod jego wierszem: domyślnie te w kampanii (♥), „Wszystkie” do dobrania. Kafelek niczego nie zaznacza — kliknięcie
 *  w miniaturę powiększa ją w oknie, wybór zmienia tylko serduszko, z potwierdzeniem. Przed kampanią: kampania weźmie pierwsze 10
 *  ulubionych (kolejne są oznaczone). Kampania już jest (campaign): serduszko przy kreacji spoza niej dokłada ją do kampanii. */
function CreativeDrawer({ id, creatives, editable, busy, onFavorite, campaign, onAdd }: { id: string; creatives: LaunchCreative[]; editable: boolean; busy: string;
  onFavorite: (c: LaunchCreative) => void; campaign?: DrawerCampaign | null; onAdd?: (c: LaunchCreative) => void }) {
  const inCampaign = new Set(campaign ? campaign.assets : creatives.filter((c) => c.favorite).slice(0, CAMPAIGN_CREATIVES).map((c) => c.assetId));
  const additions = new Map((campaign?.additions ?? []).map((a) => [a.asset_id, a]));
  const listed = (c: LaunchCreative) => campaign ? inCampaign.has(c.assetId) || additions.get(c.assetId)?.state === "waiting" : !!c.favorite;
  const chosen = creatives.filter(listed), favs = creatives.filter((c) => c.favorite);
  const [all, setAll] = useState(!chosen.length), [preview, setPreview] = useState<string | null>(null);
  const shown = all ? creatives : chosen, open = creatives.find((c) => c.assetId === preview) ?? null;
  const note = campaign ? (campaign.started ? "Serduszko dokłada kreację do działającej kampanii — od razu się wyświetla." : "Serduszko dokłada kreację do kampanii — ruszy z nią po „Uruchom kampanię”.")
    : !editable ? "Kampania tego kraju jest w trakcie tworzenia — kreacje dołożysz serduszkiem, gdy będzie gotowa." : favs.length > CAMPAIGN_CREATIVES ? `Kampania bierze pierwsze ${CAMPAIGN_CREATIVES} z ${favs.length}.` : "Serduszko dodaje albo usuwa kreację z kampanii.";
  /** Akcja kreacji: w pasie — serduszko, w powiększeniu — ten sam wybór jako przycisk. */
  const action = (c: LaunchCreative, big = false) => {
    const added = additions.get(c.assetId), spin = busy === c.assetId || added?.state === "waiting";
    if (campaign) {
      if (inCampaign.has(c.assetId)) return big ? <span className="cp-preview-state"><Heart size={14} aria-hidden /> W kampanii</span> : <span className="cp-heart" aria-label="W kampanii" title="W kampanii" data-static><Heart size={14} /></span>;
      if (spin) return big ? <span className="cp-preview-state"><Loader2 className="animate-spin" size={14} aria-hidden /> Dodaje się do kampanii…</span> : <span className="cp-heart" aria-label="Dodaje się do kampanii" title="Dodaje się do kampanii" data-static><Loader2 className="animate-spin" size={14} /></span>;
      const label = `Dodaj do kampanii: ${c.label}`;
      return big ? <Button size="sm" disabled={!!busy || !onAdd} onClick={() => onAdd?.(c)}><Heart size={14} aria-hidden /> Dodaj do kampanii</Button>
        : <button type="button" className="cp-heart" aria-pressed={false} disabled={!!busy || !onAdd} title={added?.reason ? `Nie doszła: ${added.reason} — kliknij, żeby spróbować jeszcze raz` : "Dodaj do kampanii"} aria-label={label} onClick={() => onAdd?.(c)}><Heart size={14} /></button>;
    }
    if (!editable) return c.favorite ? (big ? <span className="cp-preview-state"><Heart size={14} aria-hidden /> W kampanii</span> : <span className="cp-heart" aria-label="W kampanii" data-static><Heart size={14} /></span>) : null;
    const label = c.favorite ? "Usuń z kampanii" : "Dodaj do kampanii";
    return big ? <Button size="sm" variant={c.favorite ? "outline" : "default"} disabled={!!busy} onClick={() => onFavorite(c)}><Heart size={14} aria-hidden /> {label}</Button>
      : <button type="button" className="cp-heart" aria-pressed={!!c.favorite} disabled={!!busy} title={label} aria-label={`${label}: ${c.label}`} onClick={() => onFavorite(c)}>{busy === c.assetId ? <Loader2 className="animate-spin" size={14} /> : <Heart size={14} />}</button>;
  };
  return <div id={id} className="cp-drawer">
    <div className="cp-drawer-bar">
      <div className="segmented" role="group" aria-label="Kreacje">
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>W kampanii · {chosen.length}</button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>Wszystkie · {creatives.length}</button>
      </div>
      <small>{note}</small>
    </div>
    {shown.length ? <ul className="cp-tiles" aria-label={all ? "Wszystkie kreacje" : "Kreacje w kampanii"}>{shown.map((c) => {
      const added = additions.get(c.assetId), refused = added?.state === "refused";
      // Ulubiona poza kampanią: przed kampanią — ponad 10; kampania już jest — serduszko bez dołożenia (np. z Reklam).
      const over = !!c.favorite && !inCampaign.has(c.assetId) && added?.state !== "waiting", src = thumbUrl(c.url, 320);
      return <li key={c.assetId} className="cp-tile" data-fav={(campaign ? inCampaign.has(c.assetId) : c.favorite) || undefined} data-over={over || undefined}>
        <button type="button" className="cp-tile-media" aria-label={`Powiększ: ${c.label}`} title="Powiększ" onClick={() => setPreview(c.assetId)}>
          {src ? <img src={src} alt="" loading="lazy" decoding="async" onLoad={(e) => e.currentTarget.setAttribute("data-loaded", "")} /> : <ImageOff aria-hidden />}
          {c.media === "video" && <small className="cp-tile-badge">wideo</small>}
          {refused ? <small className="cp-tile-badge" data-over data-bad title={added?.reason ?? undefined}>nie doszła</small>
            : over && <small className="cp-tile-badge" data-over>{campaign ? "poza kampanią" : `ponad ${CAMPAIGN_CREATIVES}`}</small>}
        </button>
        {action(c)}
        <span className="cp-tile-text"><small>{c.label}</small>{c.headline && <span title={c.headline}>{c.headline}</span>}</span>
      </li>;
    })}</ul> : <p className="side-text">{campaign ? "Kampania nie ma jeszcze kreacji z tej listy — dodaj je serduszkiem w „Wszystkie”." : "Żadna kreacja nie ma serduszka — dodaj je w „Wszystkie”."}</p>}
    {open && <CreativePreview c={open} action={action(open, true)} reason={additions.get(open.assetId)?.state === "refused" ? additions.get(open.assetId)!.reason : null} onClose={() => setPreview(null)} />}
  </div>;
}

/** Powiększenie kreacji w oknie nad panelem (nie nowa karta, nie cały ekran): od razu miniatura 640 px, a na nią pełny plik w pełnej
 *  jakości; film gra z dźwiękiem i kontrolkami. Pod spodem tekst reklamy i ten sam wybór co serduszko. Esc, × i tło zamykają. */
function CreativePreview({ c, action, reason, onClose }: { c: LaunchCreative; action: ReactNode; reason: string | null; onClose: () => void }) {
  const full = fileUrl(c.url), low = thumbUrl(c.url, 640), [loaded, setLoaded] = useState(false);
  return <Dialog title={c.headline || c.label} meta={c.headline ? `${c.label}${c.media === "video" ? " · wideo" : ""}` : c.media === "video" ? "wideo" : undefined} onClose={onClose} className="cp-preview"
    footer={<div className="cp-preview-foot">{reason && <small className="cp-preview-reason">Nie doszła: {reason}</small>}{action}</div>}>
    <div className="cp-preview-media" data-loaded={loaded || undefined}>
      {!full ? <ImageOff aria-hidden /> : c.media === "video"
        ? <video src={full} poster={low} controls autoPlay playsInline preload="auto" onLoadedData={() => setLoaded(true)} />
        : <>{low && low !== full && <img className="cp-preview-low" src={low} alt="" aria-hidden />}<img className="cp-preview-full" src={full} alt={c.headline || c.label} decoding="async" onLoad={() => setLoaded(true)} /></>}
    </div>
    {c.primaryText && <p className="cp-preview-text">{c.primaryText}</p>}
  </Dialog>;
}

// Ścieżka klienta w sklepie bez cookies: każdy, kto otworzył
// sklep — także bez zgody na cookies — krok po kroku; kraje w kolumnach, urządzenia i błędy pod spodem. Ten sam okres co wyniki kampanii.
const FUNNEL_ROWS: [keyof FunnelCounts, string, string?][] = [
  ["visits", "Wejścia na stronę", "Każde wczytanie strony sklepu, także bez zgody na cookies"],
  ["from_ads", "z reklamy", "Wejście z linku reklamy Meta"],
  ["ready", "Strona wczytała się do końca"],
  ["scroll50", "Przewinęli do połowy"],
  ["scroll100", "Przewinęli do końca"],
  ["consent_granted", "Zgoda na cookies: „Akceptuję”"],
  ["consent_denied", "Zgoda na cookies: „Tylko niezbędne”"],
  ["consent_none", "Bez wyboru w banerze"],
  ["add", "Dodali do koszyka"],
  ["cart_open", "Otworzyli koszyk"],
  ["checkout_click", "Kliknęli „Przejdź do kasy”"],
  ["checkout_click_terms_unchecked", "w tym bez zaznaczonego regulaminu"],
  ["checkout_error", "Zobaczyli błąd pod przyciskiem kasy"],
  ["checkout_ok", "Przeszli do płatności Stripe"],
  ["checkout_fail", "Przejście do płatności nie wyszło"],
  ["back_cancel", "Wrócili z płatności bez zakupu"],
  ["paid", "Zapłacili", "Opłacone zamówienia sklepów produktu w okresie"],
  ["js_errors", "Błąd skryptu na stronie", "Wizyty z błędem JavaScript — patrz lista niżej"],
];
const DEVICE: Record<string, string> = { iphone: "iPhone", ipad: "iPad", android: "Android", desktop: "Komputer", other: "Inne" };
const APP: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", messenger: "Messenger", browser: "przeglądarka" };
const share = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : "");
function StoreFunnel({ productId, preset, nameOf }: { productId: string; preset: Period; nameOf: (id: string) => string }) {
  const [data, setData] = useState<ProductFunnel | null>(null), [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await api<ProductFunnel>(`/api/meta/product-funnel?productId=${productId}&preset=${preset}`)); setError(""); } catch (e) { setError(errorText(e)); }
  }, [productId, preset]);
  usePolling(load, 120000, load);
  if (error && !data) return <StatusNote tone="warning" title="Ścieżka w sklepie chwilowo niedostępna" details={error} />;
  if (!data) return null;
  const total = data.total, cols = data.markets;
  const cell = (c: FunnelCounts, k: keyof FunnelCounts) => {
    const v = Number(c[k] ?? 0);
    return <td key={k} className="num">{count(v)}{k !== "visits" && c.visits > 0 && <small className="funnel-pct"> {share(v, c.visits)}</small>}</td>;
  };
  return <Fold className="store-funnel" label="Ścieżka w sklepie" title="Ścieżka w sklepie" count={total?.visits ?? 0}
    hint="bez cookies — liczy też osoby, które nie zgodziły się na cookies" open={!!total}>
    {!total ? <p className="side-text">W tym okresie nikt jeszcze nie otworzył sklepu (liczymy od 9.11.2026).</p> : <>
      <div className="table-scroll"><table className="data-table funnel-table">
        <thead><tr><th>Krok</th><th className="num">Razem</th>{cols.map((m) => <th key={m.market_id} className="num" title={nameOf(m.market_id)}><MarketFlag market={{ id: m.market_id }} title={nameOf(m.market_id)} /></th>)}</tr></thead>
        <tbody>
          {FUNNEL_ROWS.map(([k, label, hint]) => <tr key={k}><td title={hint}>{label}</td>{cell(total, k)}{cols.map((m) => cell(m, k))}</tr>)}
          <tr><td>Czas wczytania strony (mediana)</td><td className="num">{total.load_ms_median != null ? `${(total.load_ms_median / 1000).toFixed(1)} s` : "—"}</td>{cols.map((m) => <td key={m.market_id} className="num">{m.load_ms_median != null ? `${(m.load_ms_median / 1000).toFixed(1)} s` : "—"}</td>)}</tr>
          <tr><td>Czas na stronie (mediana)</td><td className="num">{total.seconds_median != null ? `${total.seconds_median} s` : "—"}</td>{cols.map((m) => <td key={m.market_id} className="num">{m.seconds_median != null ? `${m.seconds_median} s` : "—"}</td>)}</tr>
        </tbody>
      </table></div>
      {data.devices.length > 0 && <div className="table-scroll"><table className="data-table funnel-table">
        <thead><tr><th>Urządzenie</th><th className="num">Wejścia</th><th className="num">Koszyk</th><th className="num">„Przejdź do kasy”</th><th className="num">Stripe</th><th className="num">Błąd skryptu</th></tr></thead>
        <tbody>{data.devices.map((d) => <tr key={d.device + d.app}><td>{DEVICE[d.device] ?? d.device} · {APP[d.app] ?? d.app}</td><td className="num">{count(d.visits)}</td>
          <td className="num">{count(d.add)} <small className="funnel-pct">{share(d.add, d.visits)}</small></td><td className="num">{count(d.checkout_click)}</td><td className="num">{count(d.checkout_ok)}</td><td className="num">{count(d.js_errors)}</td></tr>)}</tbody>
      </table></div>}
      {data.messages.length > 0 && <><p className="side-text">Błędy pod przyciskiem kasy:</p><ul className="funnel-list">{data.messages.map((m) => <li key={m.msg}>{m.msg} <small>× {m.n}</small></li>)}</ul></>}
      {data.errors.length > 0 && <><p className="side-text">Błędy skryptów strony:</p><ul className="funnel-list">{data.errors.map((e) => <li key={e.msg + e.file + e.os}>{e.msg} <small>{e.file} · {e.os} · × {e.n}</small></li>)}</ul></>}
    </>}
  </Fold>;
}

/** „Wyniki”: kampanie produktu pogrupowane po krajach — w każdym kraju główna kampania z jedną akcją, jej zestawy i reklamy;
 *  na górze wyniki okresu wszystkich krajów. */
function CampaignMonitor({ productId, markets }: { productId: string; markets: LaunchMarket[] }) {
  const [preset, setPreset] = useState<Period>("last_7d"), [data, setData] = useState<ProductCampaigns | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api<ProductCampaigns>(`/api/meta/product-campaigns?productId=${productId}&preset=${preset}`)); setError(""); } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
  }, [productId, preset]);
  usePolling(load, 120000, load);
  const currency = data?.results?.currency ?? data?.account?.currency ?? "PLN";
  const { busy, notice, actionError, status, budget } = useCampaignActions(data?.account?.id, currency, load);
  if (error && !data) return <StatusNote tone="error" title="Nie udało się wczytać kampanii" actions={<button type="button" className="inline-action" onClick={() => void load()}>Odśwież</button>}>{error}</StatusNote>;
  if (!data) return <Loading label="Wczytywanie kampanii…" />;
  const apps = data.app?.campaigns ?? {}, waiting = (c: Campaign) => c.status === "PAUSED" && awaitingStart(apps[c.id]);
  const nameOf = (id: string) => markets.find((m) => m.id === id)?.name ?? marketName(id);
  // Główna kampania kraju: działająca, potem czekająca na start, potem najnowsza; reszta kraju niżej w tej samej tabeli.
  // Faktyczny stan z serwera: działająca pierwsza (nie sama włączona kampania z zestawami wstrzymanymi przez automat).
  const live = (c: Campaign) => (c.delivery ? c.delivery.running : c.status === "ACTIVE");
  const list = [...data.campaigns].sort((a, b) => Number(live(b)) - Number(live(a)) || Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || Number(waiting(b)) - Number(waiting(a)));
  const marketOf = (c: Campaign) => data.markets?.[c.id] ?? apps[c.id]?.marketId ?? "pl-PL";
  const order = [...new Set([...markets.map((m) => m.id), ...list.map(marketOf)])];
  const groups = order.map((id) => ({ id, list: list.filter((c) => marketOf(c) === id) })).filter((g) => g.list.length);
  const sum = (k: "spend" | "revenue" | "payments" | "purchases", from = list) => from.some((c) => c.results?.[k] != null) ? from.reduce((n, c) => n + (c.results?.[k] ?? 0), 0) : null;
  const spend = sum("spend"), revenue = sum("revenue"), payments = sum("payments"), purchases = sum("purchases");
  const auto = data.app?.autostop, act = data.account?.metaAccountId?.replace(/^act_/, "");
  const resume = async (main: Campaign) => {
    const first = waiting(main) ? " Ruszą razem z nią jej zestawy i reklamy." : "";
    if (await askConfirm(`Wznowić kampanię „${main.name}”?${first} Meta zacznie wydawać do ${budgetText(main.dailyBudget, currency)} dziennie po sprawdzeniu reklam.`, "Wznów")) status("campaign", main, "activate");
  };
  return <div className="cp-monitor">
    {!list.length && <StatusNote tone="warning" title="Meta nie pokazuje kampanii tego produktu">{data.missing.length ? `Kampanie ${data.missing.join(", ")} są usunięte albo zarchiwizowane w Meta.` : "Odśwież za chwilę."}</StatusNote>}
    {(notice || actionError) && <div className="campaign-notes">
      {actionError && <StatusNote tone="error" title="Meta nie przyjęła zmiany">{actionError}</StatusNote>}
      {notice && <StatusNote tone="success" title={notice} />}
    </div>}
    <div className="cp-monitor-bar">
      <div className="segmented" role="group" aria-label="Okres">
        {PERIODS.map(([key, label]) => <button key={key} type="button" aria-pressed={preset === key} onClick={() => setPreset(key)}>{label}</button>)}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="Odśwież" title="Odśwież" disabled={loading} onClick={() => void load()}>{loading ? <Loader2 className="animate-spin" /> : <RotateCw />}</Button>
      {data.results?.metaAsOf && <small className="cp-monitor-asof" title="Serwer pobiera wyniki z Meta co kilka minut">wyniki Meta z {date(data.results.metaAsOf)}</small>}
    </div>
    <div className="kpi-grid">
      <Kpi label="Wydatki" value={major(spend, currency)} hint={groups.length > 1 ? countries(groups.length) : undefined} />
      <Kpi label="Zakupy" value={count(payments)} hint={<span title="Płatności Stripe z kampanii; w nawiasie zakupy według Meta">Stripe · Meta {count(purchases)}</span>} />
      <Kpi label="Sprzedaż" value={major(revenue, currency)} hint="Stripe, po zwrotach" />
      <Kpi label="ROAS" value={times(spend && revenue != null ? revenue / spend : null)} hint="sprzedaż ÷ wydatki" />
    </div>
    {data.resultsError && <StatusNote tone="warning" title="Wyniki chwilowo niedostępne" details={data.resultsError}>Wstrzymywanie i budżety działają.</StatusNote>}
    {data.results?.metaError && <MetaStale results={data.results} />}
    <StoreFunnel productId={productId} preset={preset} nameOf={nameOf} />
    {auto?.lastError && <StatusNote tone="warning" title="Ostatni przebieg automatu z błędem" details={auto.lastError}>Następny przebieg spróbuje ponownie.</StatusNote>}
    {data.account && groups.map((g) => {
      const main = g.list[0], s = sum("spend", g.list), r = sum("revenue", g.list);
      return <section key={g.id} className="cp-monitor-market" aria-label={`Kampanie: ${nameOf(g.id)}`}>
        <div className="cp-monitor-head">
          <span className="cp-monitor-name"><span className="cp-monitor-title"><MarketFlag market={{ id: g.id }} title={nameOf(g.id)} /><strong title={main.name}>{main.name}</strong></span>
            <small><StatusText node={main} />{main.delivery ? (main.delivery.note && main.delivery.state !== "waiting" ? ` · ${main.delivery.note}` : "") : waiting(main) ? " · czeka na start" : ""} · budżet {budgetText(main.dailyBudget, currency)} dziennie{groups.length > 1 ? ` · wydatki ${major(s, currency)} · ROAS ${times(s && r != null ? r / s : null)}` : ""}</small></span>
          <span className="cp-monitor-actions">
            {busy === main.id ? <Loader2 className="animate-spin" size={16} aria-label="Zapisywanie" />
              : main.status === "ACTIVE" ? <Button variant="outline" size="sm" onClick={() => status("campaign", main, "pause")}><Pause /> Wstrzymaj</Button>
              : main.status === "PAUSED" ? <Button size="sm" onClick={() => void resume(main)}><Play /> Wznów kampanię</Button> : null}
            {act && <a className="inline-action" href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act}&selected_campaign_ids=${main.id}`} target="_blank" rel="noreferrer">Menedżer reklam <ExternalLink size={12} aria-hidden /></a>}
          </span>
        </div>
        <CampaignTable key={`${productId}:${preset}:${g.id}`} campaigns={g.list} apps={apps} autostop={data.app?.autostop ?? null} currency={currency} busy={busy} showOff
          accountId={data.account!.id} preset={preset} onStatus={status} onBudget={budget} onReload={() => void load()} lead={main.id} />
      </section>;
    })}
    {data.missing.length > 0 && list.length > 0 && <p className="side-text">Bez wpisu w Meta (usunięte albo zarchiwizowane): {data.missing.join(", ")}.</p>}
  </div>;
}
