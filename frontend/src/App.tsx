import { Suspense, lazy, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  BellRing,
  Layers3,
  Loader2,
  LogOut,
  Mail,
  Megaphone,
  Package,
  ShoppingBag,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Loading, StatusNote } from "./components/common";
import { ProductCatalogue } from "./components/catalogue";
import { ApiError, api, errorText, forgetResponses, prefetch } from "./lib/api";
import { usePolling } from "./lib/poll";
import { previewReturnPath } from "../../preview-access";
import { MarketSelect } from "./components/market-select";
import { useMarket } from "./lib/market";
const storeCall=(body:Record<string,unknown>)=>api('/api/store-builder',body);
export { ProductCatalogue };
// Podział paczki: po zalogowaniu od razu jest tylko lista produktów; produkt i pozostałe ekrany
// dochodzą osobnymi plikami. Produkt pobiera się w tle zaraz po starcie, a ekran z nawigacji — po najechaniu na jego link.
const loadWorkspace = () => import("./components/product-workspace");
const PAGES = {
  search: () => import("./components/search"),
  mail: () => import("./components/mail"),
  campaigns: () => import("./components/campaigns"),
  launch: () => import("./components/campaign-panel"),
  sales: () => import("./components/sales"),
  attention: () => import("./components/attention"),
  login: () => import("./components/login-view"),
};
const ProductWorkspace = lazy(() => loadWorkspace().then((m) => ({ default: m.ProductWorkspace })));
const SearchPage = lazy(() => PAGES.search().then((m) => ({ default: m.SearchPage })));
const StoreInbox = lazy(() => PAGES.mail().then((m) => ({ default: m.StoreInbox })));
const CampaignsPage = lazy(() => PAGES.campaigns().then((m) => ({ default: m.CampaignsPage })));
const CampaignPanel = lazy(() => PAGES.launch().then((m) => ({ default: m.CampaignPanel })));
const SalesPage = lazy(() => PAGES.sales().then((m) => ({ default: m.SalesPage })));
const AttentionPage = lazy(() => PAGES.attention().then((m) => ({ default: m.AttentionPage })));
const LoginPage = lazy(() => PAGES.login().then((m) => ({ default: m.LoginPage })));
const warm = (page: keyof typeof PAGES) => () => void PAGES[page]().catch(() => {});

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/login", { password });
      onSuccess();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login-page">
      <div className="login-form-wrap">
        <form className="login-form" onSubmit={(e) => void submit(e)}>
          <span className="brand">
            <span className="brand-icon">
              <Layers3 size={24} />
            </span>
            <span className="brand-ai">AI</span>Dropshipping
          </span>
          {error && (
            <StatusNote tone="error" title="Nie udało się zalogować">
              {error}
            </StatusNote>
          )}
          <div className="space-y-2">
            <label className="field-label" htmlFor="password">
              Hasło
            </label>
            <input
              id="password"
              name="password"
              type="password"
              className="text-input"
              autoComplete="current-password"
              value={password}
              required
              autoFocus
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}{" "}
            Zaloguj się
          </Button>
        </form>
      </div>
    </main>
  );
}
// Dawne adresy: „Szukaj z AI” to panel w Produktach (#/products/search), a panel kampanii
// produktu (#/campaigns/new/<produkt>) — jego zakładka Kampania. Adres podmieniamy bez nowego wpisu w historii.
function legacyHash(hash: string) {
  const parts = hash.replace(/^#\/?/, "").split("/");
  if (parts[0] === "search") return "#/products/search";
  if (parts[0] === "campaigns" && parts[1] === "new" && parts[2]) return `#/products/${parts[2]}/campaign`;
  return null;
}
function route() {
  let hash = window.location.hash;
  const legacy = legacyHash(hash);
  if (legacy) { window.history.replaceState(null, "", legacy); hash = legacy; }
  const parts = hash.replace(/^#\/?/, "").split("/");
  const search = parts[0] === "products" && parts[1] === "search";
  return {
    page: parts[0] || "products",
    id: parts[0] === "products" && !search ? parts[1] : undefined,
    search,
    tab: parts[2] ?? "ads",
    // #/campaigns/new: panel kampanii z wyborem produktu (warunki → Strona marki → kampania → monitoring); z produktem —
    // zakładka Kampania produktu (legacyHash).
    launch: parts[0] === "campaigns" && parts[1] === "new" ? parts[2] ?? "" : null,
    // #/sales/<zamówienie>: link z „Wymaga uwagi” i z alertu mailowego.
    order: parts[0] === "sales" ? parts[1] || undefined : undefined,
    // #/login/<serwis>: logowanie konta agenta przez agenta (facebook, instagram, aliexpress — backend/service-login.ts).
    login: parts[0] === "login" ? parts[1] || undefined : undefined,
  };
}
export default function App() {
  const [auth, setAuth] = useState<"loading" | "in" | "out">("loading");
  const [authError, setAuthError] = useState("");
  const [current, setCurrent] = useState(route);
  const market = useMarket();
  // Zmiana rynku przeładowuje widoki; pierwsze wczytanie ustawienia rynku przy starcie — nie (inaczej cała treść
  // montowałaby się przy starcie dwa razy, a lista czytałaby się podwójnie).
  const [marketView, setMarketView] = useState(0);
  const seenMarket = useRef<string | null>(null);
  useEffect(() => {
    const id = market.setting?.market_id;
    if (!id) return;
    // Zapamiętane odpowiedzi dotyczą poprzedniego rynku — po zmianie ekrany czytają od nowa, bez pokazywania starych danych.
    if (seenMarket.current && seenMarket.current !== id) { forgetResponses(); setMarketView((view) => view + 1); }
    seenMarket.current = id;
  }, [market.setting?.market_id]);
  // Treść przewija się w <main> pod stałą nawigacją; przy zmianie adresu wracamy na górę.
  const mainRef = useRef<HTMLElement>(null);
  const refreshAuth = useCallback(async () => {
    try {
      const response = await api<{ authenticated?: boolean; user?: unknown }>(
        "/api/me",
      );
      setAuth(response.authenticated === false ? "out" : "in");
      setAuthError("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setAuth("out");
        setAuthError("");
      } else setAuthError(errorText(e));
    }
  }, []);
  useEffect(() => {
    // Lista produktów rusza równolegle ze sprawdzeniem logowania (bez zalogowania odczyt po prostu się nie uda).
    if (route().page === "products") prefetch("/api/products");
    void refreshAuth();
    const change = () => {
      setCurrent(route());
      if (mainRef.current) mainRef.current.scrollTop = 0;
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [refreshAuth]);
  useEffect(() => {
    if (auth !== "in") return;
    const target = previewReturnPath(new URLSearchParams(window.location.search).get("returnTo"));
    if (target) window.location.replace(target);
  }, [auth]);
  // Zamówienia czekające na naszą płatność u dostawcy: licznik przy „Sprzedaży”, żeby nic nie wisiało;
  // „Wymaga uwagi”: licznik spraw z tego samego odczytu, czerwony, gdy jest coś pilnego.
  const [toPay, setToPay] = useState(0), [attention, setAttention] = useState({ count: 0, urgent: 0 });
  const loadAttention = useCallback(() => api<{ supplierUnpaid: number; count?: number; urgent?: number }>("/api/commerce/attention")
    .then((d) => { setToPay(d.supplierUnpaid); setAttention({ count: d.count ?? 0, urgent: d.urgent ?? 0 }); }).catch(() => {}), []);
  usePolling(loadAttention, auth === "in" ? 120000 : null, current.page);
  // Ekran produktu pobiera się w tle, gdy przeglądarka ma chwilę — pierwsze otwarcie produktu nie czeka na plik.
  useEffect(() => {
    if (auth !== "in") return;
    const idle = (window as any).requestIdleCallback ?? ((run: () => void) => setTimeout(run, 1200));
    idle(() => void loadWorkspace().catch(() => {}));
  }, [auth]);
  const navigate = useCallback((hash: string) => {
    window.location.hash = hash;
  }, []);
  // Stałe funkcje: wiersze listy (memo) nie przerysowują się, gdy zmienia się coś innego w aplikacji.
  const openProduct = useCallback((id: string, tab?: string) => navigate(`/products/${id}${tab ? `/${tab}` : ""}`), [navigate]);
  const openSearch = useCallback(() => navigate("/products/search"), [navigate]);
  const logout = async () => {
    try {
      await api("/api/logout", {});
      forgetResponses();
      setAuth("out");
    } catch (e) {
      setAuthError(errorText(e));
    }
  };
  if (auth === "loading")
    return (
      <main className="auth-loading">
        {authError ? (
          <StatusNote tone="error" title="Nie udało się połączyć z aplikacją" actions={
            <button className="inline-action" onClick={() => void refreshAuth()}>Spróbuj ponownie</button>}>
            {authError}
          </StatusNote>
        ) : (
          <Loading label="Przygotowujemy Twoją przestrzeń…" />
        )}
      </main>
    );
  if (auth === "out") return <Login onSuccess={() => void refreshAuth()} />;
  return (
    <div className="app-shell">
      <header className="app-header">
        <a href="#/" className="brand">
          <span className="brand-icon">
            <Layers3 size={18} aria-hidden />
          </span>
          <span className="brand-ai">AI</span>
          <span>Dropshipping</span>
        </a>
        <nav className="main-nav" aria-label="Nawigacja główna">
          <a
            href="#/"
            aria-current={current.page === "products" ? "page" : undefined}
          >
            <Package size={15} /> Produkty
          </a>
          <a href="#/campaigns" onPointerEnter={warm("campaigns")} aria-current={current.page === "campaigns" ? "page" : undefined}><Megaphone size={15} /> Kampanie</a>
          <a href="#/sales" onPointerEnter={warm("sales")} aria-current={current.page === "sales" ? "page" : undefined}><ShoppingBag size={15} /> Sprzedaż{toPay > 0 && <small className="nav-count" title="Do zapłaty na AliExpress">{toPay}</small>}</a>
          <a href="#/mail" onPointerEnter={warm("mail")} aria-current={current.page==='mail'?'page':undefined}><Mail size={15} /> Poczta</a>
          <a href="#/attention" onPointerEnter={warm("attention")} aria-current={current.page === "attention" ? "page" : undefined}><BellRing size={15} /> Wymaga uwagi{attention.count > 0 &&
            <small className="nav-count" data-tone={attention.urgent ? "urgent" : undefined} title={attention.urgent ? `Pilne: ${attention.urgent}` : "Sprawy do sprawdzenia"}>{attention.count}</small>}</a>
        </nav>
        <MarketSelect />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Wyloguj"
          title="Wyloguj"
          onClick={() => void logout()}
        >
          <LogOut size={16} />
        </Button>
      </header>
      {/* Zmiana rynku (także w innej karcie) przeładowuje widoki: pokazują reklamy, sklepy i kampanie wybranego rynku. */}
      <main ref={mainRef} key={marketView}>
        {authError && (
          <div className="app-alert">
            <StatusNote tone="error" title="Nie udało się wykonać operacji">
              {authError}
            </StatusNote>
          </div>
        )}
        <Suspense fallback={<Loading label="Wczytywanie…" />}>
        {current.page === 'mail' ? <StoreInbox call={storeCall}/> : current.page === "login" && current.login ? <LoginPage key={current.login} service={current.login} /> : current.page === "attention" ? <AttentionPage onChanged={() => void loadAttention()} /> : current.page === "campaigns" ? (current.launch !== null
            ? <CampaignPanel productId={current.launch} onProduct={(id) => navigate(`/products/${id}/campaign`)} onBack={() => navigate("/campaigns")} />
            : <CampaignsPage onNew={() => navigate("/campaigns/new")} />)
          : current.page === "sales" ? <SalesPage orderId={current.order} onOpenProduct={(id) => navigate(`/products/${id}/sales`)} /> : (
          // Lista i produkt obok siebie: lista
          // zostaje zamontowana, więc filtry, wyszukiwanie i miejsce na liście nie giną po otwarciu i zamknięciu produktu.
          // Lista się nie chowa; dawne
          // „produkty-lista-ukryta” w localStorage nic już nie znaczy.
          // „Szukaj z AI”: ten sam ekran w miejscu produktu.
          <div className="products-split" data-open={current.id || current.search ? "" : undefined}>
            <ProductCatalogue
              selectedId={current.id}
              searching={current.search}
              onOpen={openProduct}
              onSearch={openSearch}
            />
            {current.search && <section className="product-panel" aria-label="Szukaj z AI">
              <Suspense fallback={<Loading label="Wczytywanie…" />}>
              <SearchPage onOpen={openProduct} onBack={() => navigate("/")} />
              </Suspense>
            </section>}
            {current.id && <section className="product-panel" aria-label="Otwarty produkt">
              <Suspense fallback={<Loading label="Wczytywanie produktu…" />}>
              <ProductWorkspace
                key={current.id}
                id={current.id}
                initialTab={current.tab}
                onBack={() => navigate("/")}
                onTab={(tab) =>
                  window.history.replaceState(
                    null,
                    "",
                    `#/products/${current.id}/${tab}`,
                  )
                }
              />
              </Suspense>
            </section>}
          </div>
        )}
        </Suspense>
      </main>
    </div>
  );
}
