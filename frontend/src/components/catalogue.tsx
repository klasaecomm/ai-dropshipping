import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpDown, Pin, Plus, Search, Sparkles, X } from "lucide-react";
import { Button } from "./ui/button";
import { Blank, FilterMenu, FilterOption, Loading, MoreMenu, ProductItem, ProductRow, ROW_COLUMNS, STATUSES, StatusNote, ourBrandName, productStatus, type MenuOption, type StatusKey } from "./common";
// Formularz dodawania otwiera się rzadko — osobny plik, ładowany po kliknięciu.
const ManualProductForm = lazy(() => import("./manual-product").then((m) => ({ default: m.ManualProductForm })));
import { trackOf } from "../lib/pipeline";
import { api, errorText, peek } from "../lib/api";
import { usePolling } from "../lib/poll";
import type { Product } from "../lib/types";

// Lista produktów: tylko lista ze stałymi kolumnami (bez Bloczków) i jeden rodzaj filtra — przycisk z listą
// opcji i liczbami: Stan, Postęp (co już jest gotowe), Oznaczenia, Źródło; obok kolejność. Bez „etapu”, bo produkt nie jest
// w jednym etapie — ma wiele części, z których część jest gotowa. Przypięte zawsze na górze, w osobnej grupie.
// Po otwarciu produktu lista zwęża się do kolumny po lewej, a produkt otwiera się obok; filtry, wyszukiwanie i miejsce na liście
// zostają, także po przejściu do innej części aplikacji i powrocie (ostatnio otwierany produkt jest zaznaczony).
type DoneKey = "supplier" | "research" | "brand" | "creatives" | "page" | "facebook" | "campaign";
type MarkKey = "pinned" | "picked" | "autopilot";
type SourceKey = "search" | "manual" | "instagram";
type Sort = "status" | "new" | "name";
type Filters = { status: StatusKey[]; done: DoneKey[]; marks: MarkKey[]; source: SourceKey[] };
type Row = { product: Product; status: StatusKey; done: Set<string>; marks: Set<string>; source: SourceKey; text: string };
/** Jeden filtr: opcje wykluczające się (stan, źródło) łączy „lub”, cechy (postęp, oznaczenia) — „i”. */
type Facet = { key: keyof Filters; label: string; any: boolean; options: MenuOption[]; has: (row: Row, option: string) => boolean };

const FILTERS_KEY = "produkty-filtry-2", SORT_KEY = "produkty-kolejnosc", QUERY_KEY = "produkty-szukaj", LAST_KEY = "produkty-ostatni";
const NO_FILTERS: Filters = { status: [], done: [], marks: [], source: [] };
const FACETS: Facet[] = [
  { key: "status", label: "Stan", any: true, options: STATUSES.map(item => ({ key: item.key, label: item.label, hint: item.hint, status: item.key })), has: (row, option) => row.status === option },
  { key: "done", label: "Postęp", any: false, has: (row, option) => row.done.has(option), options: [
    { key: "supplier", label: "Dostawca wybrany" },
    { key: "research", label: "Research zrobiony" },
    { key: "brand", label: "Marka zatwierdzona" },
    { key: "creatives", label: "Reklamy gotowe" },
    { key: "page", label: "Sklep gotowy" },
    { key: "facebook", label: "Strona FB gotowa" },
    { key: "campaign", label: "Kampania uruchomiona" },
  ] },
  { key: "marks", label: "Oznaczenia", any: false, has: (row, option) => row.marks.has(option), options: [
    { key: "pinned", label: "Przypięte" },
    { key: "picked", label: "Wybrane do kampanii" },
    { key: "autopilot", label: "Autopilot włączony" },
  ] },
  { key: "source", label: "Źródło", any: true, has: (row, option) => row.source === option, options: [
    { key: "search", label: "Z „Szukaj z AI”" },
    { key: "manual", label: "Dodane ręcznie" },
    { key: "instagram", label: "Z Instagrama" },
  ] },
];
const SORTS: { key: Sort; label: string }[] = [
  { key: "status", label: "Według stanu" },
  { key: "new", label: "Najnowsze" },
  { key: "name", label: "Nazwa A–Z" },
];
// Kolejność to upodobanie (localStorage), filtry i wyszukiwanie dotyczą bieżącej pracy (sessionStorage tej karty).
const stored = (session: boolean, key: string) => { try { return (session ? sessionStorage : localStorage).getItem(key); } catch { return null; } };
const store = (session: boolean, key: string, value: string) => { try { (session ? sessionStorage : localStorage).setItem(key, value); } catch {} };
const savedFilters = (): Filters => {
  try {
    const saved = JSON.parse(stored(true, FILTERS_KEY) ?? "null");
    return Object.fromEntries(FACETS.map(facet => [facet.key,
      Array.isArray(saved?.[facet.key]) ? saved[facet.key].filter((value: unknown) => facet.options.some(option => option.key === value)) : []])) as Filters;
  } catch { return NO_FILTERS; }
};
const productCount = (n: number) => n === 1 ? "produkt" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "produkty" : "produktów";
/** Bez wielkości liter i polskich znaków: „lozko” znajdzie „Łóżko”. */
const fold = (text: string) => text.toLocaleLowerCase("pl").replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "");
const host = (url?: string) => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
/** Wyszukiwarka: nazwa, rodzaj, nasza marka, marka konkurencji, konto i sklep źródłowy. */
function searchText(product: Product) {
  const ad = (product.ad ?? {}) as any;
  const identity = ad.competitor_identity ?? {};
  return fold([product.name, product.family, product.brand_name, ourBrandName(product), ad.competitor?.name, ad.competitor?.query, ad.brand?.name, ad.brand?.query,
    ad.instagram_source?.handle, host(product.landing_page), identity.name, host(identity.store_url), host(ad.brand?.store_url)].filter(value => typeof value === "string").join(" "));
}
function rowOf(product: Product): Row {
  const ad = (product.ad ?? {}) as any;
  return {
    product,
    status: productStatus(product).key,
    done: new Set(trackOf(product).filter(block => block.state === "done").map(block => block.key)),
    marks: new Set([product.pinned_at && "pinned", product.campaign_ready_at && "picked", product.autopilot?.enabled && "autopilot"].filter((value): value is string => !!value)),
    source: ad.source === "instagram" ? "instagram" : ad.manual ? "manual" : "search",
    text: searchText(product),
  };
}
const passes = (row: Row, facet: Facet, chosen: string[]) => chosen.length === 0 || (facet.any ? chosen.some(option => facet.has(row, option)) : chosen.every(option => facet.has(row, option)));

/** Jeden wygląd każdego filtra: przycisk z nazwą (i wyborem), po kliknięciu lista opcji z liczbami. */
export function ProductCatalogue({
  onOpen,
  onSearch,
  selectedId,
  searching = false,
}: {
  onOpen: (id: string, tab?: string) => void;
  onSearch: () => void;
  /** Produkt otwarty obok: lista jest wtedy wąską kolumną z zaznaczoną pozycją. */
  selectedId?: string;
  /** „Szukaj z AI” otwarte obok: lista jest wąską kolumną, a przycisk z iskrami — wciśnięty. */
  searching?: boolean;
}) {
  const compact = !!selectedId || searching;
  type ListResponse = { products: Product[]; facebook?: Product["facebook_queue"] };
  // Kolejka Stron jest wspólna: każdy produkt w kolejce pokazuje jej start albo powód wstrzymania.
  const withQueue = (response: ListResponse) => response.products.map(product => ({ ...product, facebook_queue: response.facebook ?? null }));
  const lastResponse = useRef<ListResponse | undefined>(peek<ListResponse>("/api/products"));
  // Po powrocie z innej części aplikacji lista jest od razu (ostatnia odpowiedź), a odczyt tylko ją odświeża.
  const [products, setProducts] = useState<Product[] | null>(() => lastResponse.current ? withQueue(lastResponse.current) : null);
  const [error, setError] = useState("");
  const [query, setQueryState] = useState(() => stored(true, QUERY_KEY) ?? "");
  const [filters, setFiltersState] = useState<Filters>(savedFilters);
  const [list, setList] = useState<"active" | "dismissed" | "deleted">("active");
  const [sort, setSortState] = useState<Sort>(() => { const saved = stored(false, SORT_KEY); return SORTS.some(item => item.key === saved) ? saved as Sort : "status"; });
  const [adding, setAdding] = useState(false);
  const [lastId, setLastId] = useState(() => stored(true, LAST_KEY));
  const setQuery = (value: string) => { setQueryState(value); store(true, QUERY_KEY, value); };
  const setFilters = (next: Filters) => { setFiltersState(next); store(true, FILTERS_KEY, JSON.stringify(next)); };
  const toggle = (facet: Facet, option: string) => {
    const chosen = filters[facet.key] as string[];
    setFilters({ ...filters, [facet.key]: chosen.includes(option) ? chosen.filter(value => value !== option) : [...chosen, option] });
  };
  const chooseSort = (next: Sort) => { setSortState(next); store(false, SORT_KEY, next); };
  const refreshVersion = useRef(0), removedVersion = useRef(0), mounted = useRef(true);
  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    try {
      const response = await api<ListResponse>("/api/products");
      if (!mounted.current || version !== refreshVersion.current) return;
      // Bez zmian (304) ten sam obiekt: lista się nie przerysowuje.
      if (response !== lastResponse.current) { lastResponse.current = response; setProducts(withQueue(response)); }
      setError("");
    } catch (e) {
      if (mounted.current && version === refreshVersion.current) setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++refreshVersion.current; ++removedVersion.current; };
  }, []);
  // Otwarty produkt odświeża się sam; lista obok niego rzadziej, a w karcie przeglądarki w tle wcale (po powrocie od razu).
  usePolling(refresh, compact ? 30000 : 10000);
  // „Usunięte”: osobna lista z powodem usunięcia i „Przywróć”.
  const [removed, setRemoved] = useState<Product[] | null>(null);
  const loadRemoved = useCallback(async () => {
    const version = ++removedVersion.current;
    try { const response = await api<{ products: Product[] }>("/api/products?deleted=1"); if (mounted.current && version === removedVersion.current) setRemoved(response.products); }
    catch (e) { if (mounted.current && version === removedVersion.current) setError(errorText(e)); }
  }, []);
  useEffect(() => { if (list === "deleted") void loadRemoved(); }, [list, loadRemoved]);
  // Lista usuniętych odświeża się tylko wtedy, gdy jest otwarta.
  const changed = useCallback(() => { void refresh(); if (list === "deleted") void loadRemoved(); }, [refresh, loadRemoved, list]);

  // Miejsce na liście: po otwarciu produktu jego pozycja jest widoczna w wąskiej kolumnie, a po zamknięciu (albo po powrocie
  // z innej części aplikacji) lista pokazuje ostatnio otwierany produkt.
  const scroller = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<string | null>(selectedId ?? lastId);
  useEffect(() => {
    if (selectedId) { setLastId(selectedId); store(true, LAST_KEY, selectedId); }
    pendingScroll.current = selectedId ?? lastId;
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = pendingScroll.current, box = scroller.current;
    if (!id || !box || !products) return;
    pendingScroll.current = null;
    const item = [...box.querySelectorAll<HTMLElement>("[data-product-id]")].find(element => element.dataset.productId === id);
    if (!item) return;
    const frame = box.getBoundingClientRect(), place = item.getBoundingClientRect();
    const top = frame.top + (box.querySelector(".catalogue-toolbar")?.getBoundingClientRect().height ?? 0);
    if (place.top < top || place.bottom > frame.bottom) item.scrollIntoView?.({ block: "center" });
  });

  const rows = useMemo(() => ((list === "deleted" ? removed : products) ?? []).map(rowOf), [list, removed, products]);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const found = rows.filter(row => words.every(word => row.text.includes(word)) && (list !== "dismissed" || !!row.product.dismissed));
  const matches = (row: Row, skip?: keyof Filters) => FACETS.every(facet => facet.key === skip || passes(row, facet, filters[facet.key]));
  const visible = list !== "active" ? found : found.filter(row => matches(row));
  // Liczba przy opcji: ile produktów zostanie po jej zaznaczeniu przy pozostałych filtrach bez zmian.
  const count = (facet: Facet, option: string) => found.filter(row => matches(row, facet.key)
    && passes(row, facet, facet.any ? [option] : [...new Set([...filters[facet.key], option])])).length;
  const active = FACETS.some(facet => filters[facet.key].length > 0) || words.length > 0;
  const clear = () => { setFilters(NO_FILTERS); setQuery(""); };
  const pill = (facet: Facet) => {
    const chosen = filters[facet.key] as string[];
    const first = facet.options.find(option => option.key === chosen[0])?.label;
    return chosen.length === 0 ? facet.label : `${facet.label}: ${first}${chosen.length > 1 ? ` +${chosen.length - 1}` : ""}`;
  };

  // Przypięte: osobna grupa nad wszystkimi, ostatnio przypięty pierwszy.
  const pinned = list === "deleted" ? [] : visible.filter(row => !!row.product.pinned_at).sort((a, b) => String(b.product.pinned_at).localeCompare(String(a.product.pinned_at)));
  const rest = list === "deleted" ? visible : visible.filter(row => !row.product.pinned_at);
  // Lista przychodzi od najnowszych; w grupie stanu zostaje ta kolejność.
  const ordered = (items: Row[]) => sort === "name" ? [...items].sort((a, b) => a.product.name.localeCompare(b.product.name, "pl")) : items;
  const groups: { key: string; label?: string; hint?: string; rows: Row[] }[] = list === "active" && sort === "status"
    ? STATUSES.map(item => ({ key: item.key, label: item.label, hint: item.hint, rows: rest.filter(row => row.status === item.key) }))
    : [{ key: "all", rows: ordered(rest) }];

  const item = ({ product }: Row) => {
    const props = { product, onOpen, onChanged: changed, selected: product.id === selectedId, last: !selectedId && product.id === lastId };
    return compact ? <ProductItem key={product.id} {...props} /> : <ProductRow key={product.id} {...props} />;
  };
  const items = (entries: Row[], pinnedGroup = false) =>
    <div className={compact ? "product-items" : "product-list"} data-pinned={pinnedGroup || undefined}>{entries.map(item)}</div>;
  const section = (key: string, label: ReactNode, count: number, content: ReactNode, extra: { status?: string; hint?: string; className?: string } = {}) =>
    <section key={key} className={`catalogue-section ${extra.className ?? ""}`} aria-label={typeof label === "string" ? label : undefined}>
      <h2 className="catalogue-group" data-status={extra.status} title={extra.hint}>{extra.status && <i aria-hidden />}{label} <span>{count}</span></h2>
      {content}
    </section>;

  // Szeroka lista: tytuł, wyszukiwarka, filtry i przyciski w jednym
  // pasie. Wąska lista obok produktu zostaje jak była (zatwierdzona): tytuł z małymi przyciskami, pod nimi wyszukiwarka, niżej filtry.
  // „⋯” z listami Pominięte i Usunięte: na szerokiej liście na końcu pasa, za przyciskami, w wąskiej — na końcu filtrów.
  const more = list === "active" && <MoreMenu label="Pominięte i usunięte" className="catalogue-more">
    <button type="button" className="more-menu-item" onClick={() => setList("dismissed")}>Pominięte</button>
    <button type="button" className="more-menu-item" onClick={() => setList("deleted")}>Usunięte</button>
  </MoreMenu>;
  const actions = <div className="catalogue-actions">
    <Button variant="outline" size={compact ? "icon-sm" : "sm"} title="Dodaj własny produkt" aria-label="Dodaj własny produkt" onClick={() => setAdding(true)}><Plus />{!compact && "Dodaj własny produkt"}</Button>
    <Button size={compact ? "icon-sm" : "sm"} title="Szukaj z AI" aria-label="Szukaj z AI" aria-pressed={searching || undefined} onClick={onSearch}><Sparkles />{!compact && "Szukaj z AI"}</Button>
    {!compact && more}
  </div>;
  const filterBar = list !== "active" ? <div className="catalogue-filters">
    <button type="button" className="filter-reset" onClick={() => setList("active")}><ArrowLeft size={14} /> Wróć do produktów</button>
  </div> : <div className="catalogue-filters" role="group" aria-label="Filtry">
    {FACETS.map(facet => <FilterMenu key={facet.key} label={pill(facet)} active={filters[facet.key].length > 0}>
      {facet.options.map(option => <FilterOption key={option.key} option={option} on={(filters[facet.key] as string[]).includes(option.key)} count={count(facet, option.key)} onClick={() => toggle(facet, option.key)} />)}
      {facet.key === "done" && <p className="filter-menu-note">Pokazuje produkty, które mają gotowe wszystkie zaznaczone elementy.</p>}
    </FilterMenu>)}
    <FilterMenu label={<><ArrowUpDown size={13} aria-hidden />{SORTS.find(item => item.key === sort)?.label}</>} align="end">
      {SORTS.map(item => <FilterOption key={item.key} option={item} on={sort === item.key} multi={false} onClick={() => chooseSort(item.key)} />)}
    </FilterMenu>
    {active && <button type="button" className="filter-reset" onClick={clear}><X size={13} aria-hidden /> Wyczyść filtry</button>}
    {compact && more}
  </div>;

  return (
    <div className="page catalogue" ref={scroller} data-compact={compact || undefined}>
      <section className="catalogue-toolbar" aria-label="Filtrowanie produktów">
        <div className="catalogue-head">
          <div className="catalogue-count">
            <h1>{list === "deleted" ? "Usunięte produkty" : list === "dismissed" ? "Pominięte produkty" : "Produkty"}</h1>
            {products && list === "active" && <span title={`${products.length} ${productCount(products.length)}`}>{products.length}</span>}
          </div>
          <div className="search-field">
            <Search size={15} aria-hidden />
            <input aria-label="Szukaj produktów" placeholder="Szukaj: nazwa, marka, sklep, konto" value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && <button type="button" className="search-clear" aria-label="Wyczyść wyszukiwanie" onClick={() => setQuery("")}><X size={14} aria-hidden /></button>}
          </div>
          {compact ? actions : <div className="catalogue-tools">{filterBar}{actions}</div>}
        </div>
        {compact && filterBar}
        {!compact && <div className="list-head" aria-hidden="true">
          {ROW_COLUMNS.map(column => <span key={column.key} data-col={column.key} title={column.hint}>{column.label}</span>)}
        </div>}
      </section>
      {adding && <Suspense fallback={<Loading label="Otwieranie formularza…" />}><ManualProductForm onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); onOpen(id); }} /></Suspense>}
      {error && (
        <StatusNote tone="error" title="Nie udało się wczytać produktów" actions={<button onClick={() => void refresh()} className="inline-action">Odśwież</button>}>
          {error}
        </StatusNote>
      )}
      {products === null && !error && <Loading label="Wczytywanie Twoich produktów…" />}
      {pinned.length > 0 && section("pinned", <><Pin size={13} aria-hidden />Przypięte</>, pinned.length, items(pinned, true), { className: "catalogue-pinned" })}
      {groups.map(group => group.rows.length === 0 ? null : group.label
        ? section(group.key, group.label, group.rows.length, items(group.rows), { status: group.key, hint: group.hint })
        : <div key={group.key} className="catalogue-section">{items(group.rows)}</div>)}
      {list === "deleted" && visible.length === 0 && removed && <Blank title="Nie ma usuniętych produktów">Usunięty produkt trafia tutaj razem z powodem; możesz go przywrócić.</Blank>}
      {list !== "deleted" && products && visible.length === 0 && (
        <Blank title={products.length ? "Nie ma produktów pasujących do filtrów" : "Pierwszy produkt czeka na odkrycie"}>
          {products.length ? <>
            <span>Zmień wyszukiwanie albo filtry.</span>
            {active && <button type="button" className="inline-action mt-3" onClick={clear}><X size={14} /> Wyczyść filtry</button>}
          </> : <>
            <span>Zacznij od wyszukiwania AI. Zapisane propozycje pojawią się tutaj.</span>
            <Button className="mt-5" onClick={onSearch}><Sparkles /> Szukaj produktów</Button>
          </>}
        </Blank>
      )}
    </div>
  );
}
