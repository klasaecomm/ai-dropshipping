import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, Check, Search, ShoppingBag } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { StatusPill } from "./ui/status-pill";
import { ExternalLink, Fold, Loading, Panes, StatusNote } from "./common";
import { ProductFilter, useProductFilter } from "./product-filter";
import { Kpi } from "./metrics";
import { api, date, errorText, peek } from "../lib/api";
import { usePolling } from "../lib/poll";
import { PARCEL_STATUS, ALIEXPRESS_STATUS, addressLines, awaitsSupplierPayment, money, orderItemsText, saleOrders, stripeDisputeUrl, type OrdersData, type SaleOrder, type SupplierPay } from "../lib/commerce";

// Sprzedaż: po lewej liczby, filtr i zamówienia,
// po prawej zamówienie z jedną właściwą akcją, jak w Poczcie. Porzucone koszyki nie są zamówieniami.
// Agregacje po produktach: filtr „Produkt” jak w Produktach,
// zwinięte „Produkty” z zamówieniami, przychodem i marżą po dostawcy każdego produktu; productId — zakładka Sprzedaż produktu
// (odczyt tylko jego zamówień, bez filtra i bez „Otwórz produkt”).
type Filter = "attention" | "active" | "all";
const FILTERS: [Filter, string][] = [["attention", "Do obsługi"], ["active", "W realizacji"], ["all", "Wszystkie"]];
const DAY = 86400_000;
const aliExpressUrl = (id: string) => `https://www.aliexpress.com/p/order/detail.html?orderId=${encodeURIComponent(id)}`;
// Logowanie przez agenta: „Zaloguj” (#/login/aliexpress) to formularz w panelu — e-mail konta, potem kod od AliExpress.
const LOGIN_HOWTO = "„Zaloguj” — wystarczy e-mail konta i kod, który przyjdzie od AliExpress.";
const LoginLink = () => <a className="inline-action" href="#/login/aliexpress">Zaloguj</a>;
/** Wylogowanie albo blokada agenta wychodzi z codziennego sprawdzenia także wtedy, gdy nic nie czeka na zapłatę. */
const payAgentAlert = (sp: SupplierPay | undefined) =>
  !sp?.enabled || sp.last?.orders ? null
  : sp.last?.outcome === "login_required" ? { title: "AliExpress wymaga zalogowania", text: LOGIN_HOWTO }
  : sp.last?.outcome === "blocked" ? { title: "AliExpress zatrzymał agenta płatności", text: "Zabezpieczenie strony (suwak albo captcha) przy sprawdzaniu logowania — „Zaloguj” spróbuje jeszcze raz." }
  : null;
/** Co robi agent płacący u dostawcy; bez agenta płaci człowiek, jak dotąd. */
const payAgentNote = (sp: SupplierPay | undefined) => {
  if (!sp?.enabled) return null;
  const last = sp.last, next = sp.next_attempt_at ? ` Kolejna próba ok. ${date(sp.next_attempt_at)}.` : "";
  if (!last) return "Agent opłaci je sam w ciągu kilku minut.";
  if (last.state === "starting" || last.state === "running") return `Agent płaci teraz (od ${date(last.created_at)}). Jeśli bank poprosi o potwierdzenie, zatwierdź płatność w aplikacji banku.`;
  if (last.outcome === "login_required") return `Agent nie jest zalogowany do AliExpress. ${LOGIN_HOWTO}${next}`;
  if (last.outcome === "bank_confirmation") return `Bank żądał potwierdzenia, którego agent nie mógł dać (kod SMS albo minął czas). Zatwierdź płatność w aplikacji banku przy kolejnej próbie albo zapłać sam.${next}`;
  if (last.outcome === "blocked") return `AliExpress zatrzymał agenta zabezpieczeniem strony.${next} Jeśli to się powtarza, zapłać sam.`;
  if (last.state === "failed") return `Ostatnia próba agenta się nie udała${last.error ? ` (${last.error})` : ""}.${next}`;
  return `Agent opłaca te zamówienia sam.${next}`;
};
/** Ile czeka: „40 min”, „5 h”, „3 dni”. */
const waited = (since: string | null | undefined, now = Date.now()) => {
  const ms = since ? now - Date.parse(since) : NaN; if (!Number.isFinite(ms) || ms < 0) return null;
  const h = ms / 3600_000; return h < 1 ? `${Math.max(1, Math.round(ms / 60_000))} min` : h < 48 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} dni`;
};

export function SalesPage({ onOpenProduct, orderId, productId }: { onOpenProduct?: (id: string) => void; orderId?: string; productId?: string }) {
  const path = productId ? `/api/commerce/orders?product=${encodeURIComponent(productId)}` : "/api/commerce/orders";
  // Po powrocie na Sprzedaż lista zamówień jest od razu (ostatnia odpowiedź), a odczyt ją odświeża.
  const [data, setData] = useState<OrdersData | null>(() => peek<OrdersData>(path) ?? null), [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter | null>(orderId ? "all" : null), [query, setQuery] = useState(""), [selected, setSelected] = useState<string | null>(orderId ?? null);
  const [chosen, choose] = useProductFilter("sprzedaz-produkt"), product = productId ? "" : chosen;
  // Link do zamówienia (#/sales/<id>, z „Wymaga uwagi” albo alertu): pokazuje je także spoza „Do obsługi” i spoza wybranego produktu.
  useEffect(() => { if (orderId) { setSelected(orderId); setFilter("all"); choose(""); } }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  const alive = useRef(true);
  const load = useCallback(async () => {
    try { const d = await api<OrdersData>(path); if (alive.current) { setData(d); setError(""); } }
    catch (e) { if (alive.current) setError(errorText(e)); }
  }, [path]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  usePolling(load, 30000, path);
  // Zakupy próbne przy odbiorze sklepu (tryb testowy Stripe) nie są sprzedażą — nie ma ich na liście;
  // link do takiego zamówienia nadal je otwiera.
  const all = useMemo(() => (data ? saleOrders(data).filter((o) => !o.test || o.id === orderId) : []), [data, orderId]);
  const products = useMemo(() => productSales(all), [all]);
  const orders = useMemo(() => (product && products.some((p) => p.id === product) ? all.filter((o) => o.product_id === product) : all), [all, product, products]);
  // Najdłużej czekające na naszą płatność u dostawcy pierwsze.
  const toPay = orders.filter(awaitsSupplierPayment).sort((a, b) => Date.parse(a.aliexpress_status_updated_at ?? a.paid_at ?? "") - Date.parse(b.aliexpress_status_updated_at ?? b.paid_at ?? ""));
  const counts: Record<Filter, number> = { attention: orders.filter((o) => o.state.group === "attention").length, active: orders.filter((o) => o.state.group === "active").length, all: orders.length };
  // Domyślnie „Do obsługi”; gdy nic nie czeka na człowieka — wszystkie.
  const shown = filter ?? (counts.attention ? "attention" : "all");
  const q = query.trim().toLocaleLowerCase("pl");
  const visible = orders.filter((o) => (shown === "all" || o.state.group === shown) &&
    (!q || [o.number, o.id, o.customer_name, o.customer_email, o.tracking_number, o.aliexpress_order_id, o.product?.name, o.store?.brand_name].some((v) => v?.toLocaleLowerCase("pl").includes(q))));
  const current = all.find((o) => o.id === selected) ?? visible[0];
  const agentAlert = payAgentAlert(data?.supplier_pay);
  const recent = orders.filter((o) => !o.test && o.paid_at && Date.now() - Date.parse(o.paid_at) < 30 * DAY), currency = recent[0]?.currency ?? "pln";
  return (
    <div className="workspace sales-page">
      <Panes sideLabel="Zamówienia" mainLabel="Zamówienie" side={<>
        <div className="stage-head"><h2>Sprzedaż</h2></div>
        {error && <StatusNote tone="error" title="Nie udało się wczytać zamówień" actions={<button type="button" className="inline-action" onClick={() => void load()}>Odśwież</button>}>{error}</StatusNote>}
        {!productId && products.length > 0 && <div className="catalogue-filters" role="group" aria-label="Filtry">
          <ProductFilter products={products.map((p) => ({ id: p.id, name: p.name, count: p.count }))} value={product} total={products.reduce((n, p) => n + p.count, 0)} onChange={(id) => { choose(id); setSelected(null); }} />
        </div>}
        {data && <div className="kpi-grid">
          <Kpi label="Sprzedaż · 30 dni" value={money(recent.filter((o) => o.currency === currency).reduce((n, o) => n + o.total_amount, 0), currency)} hint="brutto, bez testowych" />
          <Kpi label="Zamówienia · 30 dni" value={recent.length} />
        </div>}
        {!productId && !product && products.length > 0 && <Fold title="Produkty" count={products.length}>
          <ul className="mail-list" aria-label="Sprzedaż produktów">{products.map((p) => <li key={p.id}>
            <button type="button" onClick={() => { choose(p.id); setSelected(null); }}>
              <span className="mail-list-top"><strong>{p.name}</strong><small>{amounts(p.revenue)}</small></span>
              <span className="mail-list-from" title="Przychód po zwrotach minus koszt u dostawcy; bez reklam i prowizji Stripe">{ordersText(p.count)} · marża {amounts(p.margin)}</span>
            </button></li>)}</ul>
        </Fold>}
        {!toPay.length && agentAlert && <StatusNote tone="warning" title={agentAlert.title} actions={<LoginLink />}>{agentAlert.text}</StatusNote>}
        {toPay.length > 0 && <section className="pay-supplier" aria-label="Do zapłaty na AliExpress">
          <h3>Do zapłaty na AliExpress · {toPay.length}</h3>
          {payAgentNote(data?.supplier_pay) && <p className="pay-agent">{payAgentNote(data?.supplier_pay)}{["login_required", "blocked"].includes(data?.supplier_pay?.last?.outcome ?? "") && <> <LoginLink /></>}</p>}
          <ul>{toPay.map((o) => { const cost = (o.product_cost_amount ?? 0) + (o.shipping_cost_amount ?? 0), since = o.aliexpress_status_updated_at ?? o.paid_at, w = waited(since);
            return <li key={o.id}>
              <strong>{o.aliexpress_order_id ? <ExternalLink href={aliExpressUrl(o.aliexpress_order_id)}>AliExpress {o.aliexpress_order_id}</ExternalLink> : "Brak numeru AliExpress — sprawdź zamówienia w AliExpress"}</strong>
              <span>{o.product?.name ?? "Zamówienie"}{orderItemsText(o) ? ` (${orderItemsText(o)})` : ""} · {o.number} · klient zapłacił {money(o.total_amount, o.currency)}{cost > 0 ? ` · koszt u dostawcy ok. ${money(cost, o.currency)}` : ""}</span>
              <span>{w ? `Czeka ${w} (od ${date(since!)})` : "Czeka na płatność"}{(() => { const over = data?.supplier_pay?.over_limit?.find((x) => x.order_id === o.id);
                if (over) return ` · AliExpress chce ${money(over.bill, over.currency)} (w tym cło i opłaty ${money(over.extra, over.currency)}), limit agenta ${money(over.limit, over.currency)} — zapłać sam albo zwróć płatność`;
                return data?.supplier_pay?.manual_order_ids?.includes(o.id) ? " · agent nie zdołał opłacić — zapłać sam" : ""; })()} · <button type="button" className="inline-action" onClick={() => setSelected(o.id)}>Szczegóły</button></span>
            </li>; })}</ul>
        </section>}
        {data && orders.length > 0 && <>
          <div className="segmented" role="group" aria-label="Zamówienia">
            {FILTERS.map(([key, label]) => <button key={key} type="button" aria-pressed={shown === key} onClick={() => setFilter(key)}>{label}<small>{counts[key]}</small></button>)}
          </div>
          <div className="search-field"><Search size={15} aria-hidden /><input aria-label="Szukaj zamówienia" placeholder="Numer, klient, przesyłka" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
          {visible.length ? <ul className="mail-list order-list" aria-label="Lista zamówień">{visible.map((o) => <li key={o.id}>
            <button type="button" aria-current={current?.id === o.id ? "true" : undefined} onClick={() => setSelected(o.id)}>
              <span className="mail-list-top"><strong>{o.product?.name ?? "Zamówienie"}</strong><small>{money(o.total_amount, o.currency)}</small></span>
              {orderItemsText(o) && <span className="mail-list-from">{orderItemsText(o)}</span>}
              <span className="mail-list-from">{o.number} · {o.customer_name || o.customer_email || "Klient"}</span>
              <span className="order-state" data-tone={o.state.tone}><i aria-hidden />{o.state.label}<small>{date(o.paid_at ?? o.created_at)}</small></span>
            </button></li>)}</ul>
            : <p className="side-text">{q ? "Nic nie pasuje do wyszukiwania." : shown === "attention" ? "Nic nie czeka na Ciebie." : "Brak zamówień w tym widoku."}</p>}
        </>}
      </>}>
        {!data && !error ? <Loading label="Wczytywanie zamówień…" />
          : current ? <OrderDetail key={current.id} order={current} onChanged={() => void load()} onOpenProduct={productId ? undefined : onOpenProduct} />
          : data && <div className="pane-empty"><span><ShoppingBag size={22} className="mx-auto mb-2" aria-hidden />Nie ma jeszcze zamówień. Pojawią się tutaj po pierwszej płatności w sklepie.</span></div>}
      </Panes>
    </div>
  );
}

/** Sprzedaż według produktów: opłacone zamówienia, przychód po zwrotach i marża po koszcie u dostawcy (osobno w każdej walucie); najwięcej zamówień pierwsze. */
type ProductSale = { id: string; name: string; count: number; revenue: Record<string, number>; margin: Record<string, number> };
export function productSales(orders: SaleOrder[]): ProductSale[] {
  const byProduct = new Map<string, ProductSale>();
  for (const o of orders) {
    if (o.test || !o.paid_at || !o.product_id) continue;
    const p = byProduct.get(o.product_id) ?? { id: o.product_id, name: o.product?.name ?? "Produkt", count: 0, revenue: {}, margin: {} };
    const net = o.total_amount - (o.payment?.refunded ?? 0), cost = (o.product_cost_amount ?? 0) + (o.shipping_cost_amount ?? 0), c = o.currency.toUpperCase();
    p.count += 1; p.revenue[c] = (p.revenue[c] ?? 0) + net; p.margin[c] = (p.margin[c] ?? 0) + net - cost;
    byProduct.set(o.product_id, p);
  }
  return [...byProduct.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "pl"));
}
const ordersText = (n: number) => `${n} ${n === 1 ? "zamówienie" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "zamówienia" : "zamówień"}`;
const amounts = (sums: Record<string, number>) => Object.entries(sums).map(([c, n]) => money(n, c)).join(" + ") || "—";

const STEPS = ["Opłacone", "U dostawcy", "W drodze", "Dostarczone"];
function OrderSteps({ order }: { order: SaleOrder }) {
  const at = order.state.step, stuck = order.state.group === "attention";
  return (
    <ol className="order-steps" aria-label="Etapy zamówienia">
      {STEPS.map((label, i) => {
        const state = i <= at ? "done" : i === at + 1 ? (stuck ? "attention" : "current") : "todo";
        return <li key={label} data-state={state}><i aria-hidden>{state === "done" && <Check size={11} strokeWidth={3} />}</i>{label}</li>;
      })}
    </ol>
  );
}

function OrderDetail({ order, onChanged, onOpenProduct }: { order: SaleOrder; onChanged: () => void; onOpenProduct?: (id: string) => void }) {
  const ae = order.aliexpress_status?.toUpperCase();
  const panel = order.product?.panel_product_id;
  // Zwrot i spór ze Stripe: częściowy zwrot nie zatrzymuje wysyłki, zwrot całości tak.
  const p = order.payment, dispute = p?.dispute, refund = p?.refunded ? `${p.status === "refunded" ? "Zwrot całości" : "Częściowy zwrot"} ${money(p.refunded, order.currency)}` : null;
  return (
    <article className="readable order-detail" aria-label={`Zamówienie ${order.number}`}>
      <header className="order-head">
        <div>
          <h3 className="readable-title">{order.number}</h3>
          <p className="side-text">{[order.store?.brand_name, date(order.paid_at ?? order.created_at), order.test && "zamówienie testowe"].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="order-head-side">
          <strong className="order-amount">{money(order.total_amount, order.currency)}</strong>
          <StatusPill size="sm" tone={order.state.tone} dot>{order.state.label}</StatusPill>
        </div>
      </header>
      <OrderSteps order={order} />
      {order.state.group === "attention" && <OrderTask order={order} onDone={onChanged} />}
      <dl className="readable-data">
        <div><dt>Produkt</dt><dd>{order.product?.name ?? "—"}{order.items && order.items.length > 1
            ? <span className="block">{order.items.map((i, n) => <span key={n} className="block">{i.quantity}× {i.variant_label || "Wariant"}: {i.variant_name || "—"}</span>)}<span className="block side-text">Razem {order.quantity} szt.</span></span>
            : orderItemsText(order) && ` — ${orderItemsText(order)}`}
          {panel && onOpenProduct && <button type="button" className="inline-action order-link" onClick={() => onOpenProduct(panel)}>Otwórz produkt <ArrowUpRight size={14} aria-hidden /></button>}</dd></div>
        <div><dt>Klient</dt><dd>{order.customer_name || "—"}{order.customer_email && <span className="block side-text">{order.customer_email}</span>}{order.customer_phone && <span className="block side-text">{order.customer_phone}</span>}</dd></div>
        <div><dt>Adres dostawy</dt><dd>{addressLines(order.shipping_address).map((line, i) => <span key={i} className="block">{line}</span>)}</dd></div>
        <div><dt>Płatność</dt><dd>{order.paid_at ? `Opłacone ${date(order.paid_at)}` : "Nie potwierdzona"}
          {refund ? <span className="block side-text">{refund}</span> : order.financial_hold && order.paid_at && <span className="block side-text">Czeka na uzgodnienie ze Stripe</span>}
          {dispute && <span className="block side-text"><ExternalLink href={stripeDisputeUrl(dispute.id)}>Spór {money(dispute.amount, dispute.currency)}</ExternalLink>{dispute.dueBy ? ` · odpowiedź do ${date(new Date(dispute.dueBy * 1000).toISOString())}` : ""}</span>}</dd></div>
        <div><dt>Dostawca</dt><dd>{order.aliexpress_order_id ? <ExternalLink href={aliExpressUrl(order.aliexpress_order_id)}>AliExpress {order.aliexpress_order_id}</ExternalLink> : "Jeszcze nie zamówione"}
          {ae && <span className="block side-text">{ALIEXPRESS_STATUS[ae] ?? ae}</span>}</dd></div>
        <div><dt>Przesyłka</dt><dd>{order.tracking_number ?? "Jeszcze nie nadana"}{(order.parcel_problem || order.parcel_milestone)
          ? <span className="block side-text">{PARCEL_STATUS[order.parcel_problem || order.parcel_milestone || ""] ?? order.parcel_milestone}{order.parcel_carrier && ` · ${order.parcel_carrier}`}</span>
          : order.tracking_status && <span className="block side-text">{order.tracking_status}</span>}</dd></div>
        <div><dt>Maile</dt><dd>
          <span className="block">Potwierdzenie: {order.confirmation_email_sent_at ? `wysłane ${date(order.confirmation_email_sent_at)}` : "jeszcze nie"}</span>
          <span className="block">Numer przesyłki: {order.tracking_email_sent_at ? `wysłany ${date(order.tracking_email_sent_at)}` : "jeszcze nie"}</span>
        </dd></div>
      </dl>
    </article>
  );
}

/** Jedna sprawa do załatwienia: krótki opis i akcja, która ją zamyka. */
function OrderTask({ order, onDone }: { order: SaleOrder; onDone: () => void }) {
  const { action, label, reason, details, tone } = order.state;
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  const run = async (request: () => Promise<unknown>, message: string) => {
    setBusy(true); setError("");
    try { await request(); setDone(message); setOpen(false); onDone(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const toggle = (text: string) => <button type="button" className="inline-action" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{text}</button>;
  const actions = action === "address" ? toggle("Popraw adres i ponów")
    : action === "reconcile" ? toggle("Wpisz numer z AliExpress")
    : action === "email" ? toggle("Sprawdź mail")
    : action === "pay_supplier" && order.aliexpress_order_id ? <ExternalLink href={aliExpressUrl(order.aliexpress_order_id)} className="inline-action">Zapłać w AliExpress</ExternalLink>
    : action === "dispute" && order.payment?.dispute ? <ExternalLink href={stripeDisputeUrl(order.payment.dispute.id)} className="inline-action">Odpowiedz w Stripe</ExternalLink>
    : action === "stripe" && order.paymentId ? <button type="button" className="inline-action" disabled={busy}
        onClick={() => void run(() => api("/api/commerce/finance/reconcile", { paymentId: order.paymentId }), "Płatność uzgodniona ze Stripe.")}>{busy ? "Uzgadnianie…" : "Uzgodnij ze Stripe"}</button>
    : undefined;
  const long = !!reason && reason.length > 90;
  return (
    <div className="order-task">
      {done ? <StatusNote tone="success" title={done} />
        : <StatusNote tone={tone === "bad" ? "error" : "warning"} title={label} actions={actions} details={details ?? (long ? reason : undefined)}>{long ? undefined : reason}</StatusNote>}
      {error && <StatusNote tone="error" title="Nie udało się" >{error}</StatusNote>}
      {open && action === "address" && order.job && <AddressForm order={order} busy={busy}
        onSubmit={(shippingAddress) => void run(() => api("/api/commerce/fulfillment/correct", { jobId: order.job!.id, shippingAddress }), "Adres zapisany — zamówienie wróciło do realizacji.")} />}
      {open && action === "reconcile" && order.job && <ReconcileForm busy={busy}
        onSubmit={(aliExpressOrderId, operatorNote) => void run(() => api("/api/commerce/fulfillment/reconcile", { jobId: order.job!.id, aliExpressOrderId, operatorNote }), "Zamówienie powiązane z AliExpress.")} />}
      {open && action === "email" && <EmailCheck orderId={order.id} onDone={onDone} />}
    </div>
  );
}

const ADDRESS_FIELDS = [["fullName", "Imię i nazwisko"], ["phoneNumber", "Telefon"], ["email", "E-mail"], ["addressLine1", "Ulica i numer"],
  ["addressLine2", "Lokal (opcjonalnie)"], ["zipCode", "Kod pocztowy"], ["city", "Miasto"], ["countryIsoCode", "Kraj (np. PL)"]] as const;
type AddressValues = Record<(typeof ADDRESS_FIELDS)[number][0], string>;
function AddressForm({ order, busy, onSubmit }: { order: SaleOrder; busy: boolean; onSubmit: (address: Record<string, string | null>) => void }) {
  const a = order.shipping_address ?? {};
  const [values, setValues] = useState<AddressValues>({ fullName: a.fullName ?? order.customer_name ?? "", phoneNumber: a.phoneNumber ?? order.customer_phone ?? "",
    email: a.email ?? order.customer_email ?? "", addressLine1: a.addressLine1 ?? "", addressLine2: a.addressLine2 ?? "", zipCode: a.zipCode ?? "", city: a.city ?? "",
    countryIsoCode: a.countryIsoCode ?? "PL" });
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit({ ...values, countryIsoCode: values.countryIsoCode.trim().toUpperCase(), addressLine2: values.addressLine2.trim() || null, province: null }); };
  return (
    <form className="order-form" onSubmit={submit} aria-label="Popraw adres">
      {ADDRESS_FIELDS.map(([key, label]) => <label key={key} className="order-field">
        <span className="field-label">{label}</span>
        <Input className="h-10 px-3 text-sm" name={key} value={values[key]} required={key !== "addressLine2"} disabled={busy} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
      </label>)}
      <Button size="sm" type="submit" disabled={busy}>{busy ? "Zapisywanie…" : "Zapisz i ponów zamówienie"}</Button>
    </form>
  );
}

function ReconcileForm({ busy, onSubmit }: { busy: boolean; onSubmit: (id: string, note: string) => void }) {
  const [id, setId] = useState(""), [note, setNote] = useState("Zamówienie widoczne w panelu AliExpress");
  return (
    <form className="order-form" aria-label="Numer zamówienia AliExpress" onSubmit={(e) => { e.preventDefault(); onSubmit(id.trim(), note.trim()); }}>
      <label className="order-field"><span className="field-label">Numer zamówienia AliExpress</span>
        <Input className="h-10 px-3 text-sm" name="aliExpressOrderId" value={id} required pattern="[A-Za-z0-9._:\-]{3,128}" disabled={busy} onChange={(e) => setId(e.target.value)} /></label>
      <label className="order-field"><span className="field-label">Notatka</span>
        <Input className="h-10 px-3 text-sm" name="operatorNote" value={note} required maxLength={2000} disabled={busy} onChange={(e) => setNote(e.target.value)} /></label>
      <Button size="sm" type="submit" disabled={busy || !id.trim()}>{busy ? "Zapisywanie…" : "Powiąż zamówienie"}</Button>
    </form>
  );
}

type Delivery = { kind: keyof typeof KIND; status: string; provider_message_id: string | null; provider_last_event: string | null; last_error: string | null; sent_at: string | null };
const KIND = { confirmation: "Potwierdzenie zamówienia", tracking: "Numer przesyłki", parcel_in_country: "Paczka w kraju klienta", parcel_out_for_delivery: "Paczka w doręczeniu",
  parcel_pickup_ready: "Paczka czeka na odbiór", parcel_delivered: "Paczka doręczona", parcel_problem: "Problem z doręczeniem" };
const DELIVERY: Record<string, string> = { prepared: "Przygotowany", sending: "Wysyłanie", retry: "Ponawiam wysyłkę", sent: "Wysłany", uncertain: "Nie wiadomo, czy wyszedł" };
const EVENT: Record<string, string> = { delivered: "doręczony", bounced: "odbity", complained: "oznaczony jako spam", opened: "otwarty", clicked: "kliknięty", delivery_delayed: "opóźniony", sent: "wysłany",
  queued: "w kolejce u dostawcy", scheduled: "zaplanowany", failed: "dostawca nie wysłał", suppressed: "wstrzymany przez dostawcę", canceled: "anulowany", cancelled: "anulowany" };
/** Mail, którego wysłania nie da się potwierdzić: albo ID z Resend (był wysłany), albo decyzja „nie wyszedł — wyślij”. */
function EmailCheck({ orderId, onDone }: { orderId: string; onDone: () => void }) {
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [resend, setResend] = useState(""), [note, setNote] = useState("");
  const load = useCallback(() => api<{ deliveries: Delivery[] }>(`/api/commerce/email-status?orderId=${orderId}`).then((d) => setDeliveries(d.deliveries)).catch((e) => setError(errorText(e))), [orderId]);
  useEffect(() => { void load(); }, [load]);
  const send = async (path: string, body: Record<string, unknown>, message: string) => {
    setBusy(true); setError("");
    try { const r = await api<{ warning?: string | null }>(path, { orderId, ...body }); setNotice(r.warning ? `${message} ${r.warning}` : message); await load(); onDone(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (!deliveries && !error) return <p className="side-text">Wczytywanie stanu maili…</p>;
  return (
    <div className="order-form">
      {error && <StatusNote tone="error" title={error} />}
      {notice && <StatusNote tone="success" title={notice} />}
      {deliveries?.length === 0 && <p className="side-text">Wysyłka jeszcze się nie zaczęła.</p>}
      {deliveries?.map((d) => <div key={d.kind} className="order-email">
        <p><strong>{KIND[d.kind]}</strong> · {DELIVERY[d.status] ?? d.status}{d.provider_last_event && ` · ${EVENT[d.provider_last_event] ?? d.provider_last_event}`}</p>
        {d.last_error && <p className="side-text">{d.last_error}</p>}
        {d.status === "uncertain" && <div className="order-email-actions">
          <label className="order-field"><span className="field-label">Był wysłany — ID wiadomości z Resend</span>
            <span className="order-inline"><Input className="h-10 px-3 text-sm" value={resend} disabled={busy} onChange={(e) => setResend(e.target.value)} />
              <Button size="sm" variant="outline" disabled={busy || !resend.trim()} onClick={() => void send("/api/commerce/email-status/verify", { kind: d.kind, providerMessageId: resend.trim() }, "Wysyłka potwierdzona.")}>Potwierdź</Button></span></label>
          <label className="order-field"><span className="field-label">Nie wyszedł — dlaczego wysłać ponownie</span>
            <span className="order-inline"><Input className="h-10 px-3 text-sm" value={note} placeholder="Np. brak wiadomości w historii Resend" disabled={busy} onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" variant="outline" disabled={busy || note.trim().length < 10} onClick={() => void send("/api/commerce/email-status/confirm", { kind: d.kind, confirmNotSent: true, note: note.trim() }, "Mail zostanie wysłany ponownie.")}>Wyślij ponownie</Button></span></label>
        </div>}
      </div>)}
    </div>
  );
}
