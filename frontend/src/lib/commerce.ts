import type { Tone } from "./utils";
import { date } from "./api";
import { orderNumber } from "../../../shared/order-number";
import { addressRejection } from "../../../shared/address-rejection";
import type { Delivery } from "../../../shared/campaign-delivery";
// Sprzedaż i kampanie: typy odpowiedzi /api/commerce/orders i /api/meta/*, stan zamówienia słowami
// i formatowanie kwot. Kwoty zamówień w groszach, wyniki Meta w złotych, budżety Meta w groszach.

export type Address = { fullName?: string | null; phoneNumber?: string | null; email?: string | null; countryIsoCode?: string | null; country?: string | null;
  province?: string | null; city?: string | null; addressLine1?: string | null; addressLine2?: string | null; zipCode?: string | null };
export type Order = {
  id: string; created_at: string; status: string; currency: string; total_amount: number; quantity: number;
  product_id: string | null; store_id: string | null; customer_name: string | null; customer_email: string | null; customer_phone: string | null;
  shipping_address: Address | null; paid_at: string | null; fulfilled_at: string | null; tracking_number: string | null; tracking_status: string | null;
  aliexpress_order_id: string | null; aliexpress_status: string | null; last_error: string | null; aliexpress_sync_error: string | null;
  confirmation_email_sent_at: string | null; tracking_email_sent_at: string | null; last_email_error: string | null; financial_hold: boolean;
  /** Paczka po wysyłce: etap z nakładki śledzenia, problem z doręczeniem i przewoźnik ostatniej mili. */
  parcel_milestone?: string | null; parcel_problem?: string | null; parcel_carrier?: string | null;
  /** Koszt u dostawcy w walucie zamówienia (towar + wysyłka) i ostatnia zmiana statusu AliExpress. */
  product_cost_amount?: number; shipping_cost_amount?: number; aliexpress_status_updated_at?: string | null;
  /** Kolor wybrany przez klienta, w języku sklepu. */
  variant_label?: string | null; variant_name?: string | null;
  /** Pozycje wspólnego koszyka: kolor i ilość każdej; brak = zamówienie jednej pozycji. */
  items?: OrderItem[] | null;
};
export type OrderItem = { variant_sku_id?: string | null; variant_name?: string | null; variant_label?: string | null; quantity: number };
/** Co kupił klient, krótko: „2× Różowy, 1× Niebieski”; jeden kolor — „Kolor: Różowy × 2”; bez koloru — ilość albo nic. */
export function orderItemsText(o: Pick<Order, "items" | "variant_label" | "variant_name" | "quantity">) {
  if (o.items && o.items.length > 1) return o.items.map((i) => `${i.quantity}× ${i.variant_name || "—"}`).join(", ");
  const one = o.items?.[0], name = one?.variant_name ?? o.variant_name, label = one?.variant_label ?? o.variant_label;
  return [name ? `${label || "Wariant"}: ${name}` : "", o.quantity > 1 ? `× ${o.quantity}` : ""].filter(Boolean).join(" ");
}
export type Job = { id: string; store_order_id: string; status: string; error_message: string | null; attempt_count: number; max_attempts: number; updated_at: string };
/** Agent płacący u dostawcy (commerce-supplier-pay.ts): ostatni przebieg i najbliższa próba. */
export type SupplierPay = { enabled: boolean; last?: { state: string; outcome: string | null; error: string | null; created_at: string; finished_at: string | null; orders: number } | null; next_attempt_at?: string | null; manual_order_ids?: string[];
  /** Rachunek AliExpress ponad limit agenta: kwoty w jednostkach drobnych waluty zamówienia. */
  over_limit?: { order_id: string; currency: string; bill: number; goods: number; shipping: number; extra: number; limit: number; paid: number }[] };
/** Płatność ze stanem ze zwrotów i sporów: paid | partially_refunded | refunded | disputed | chargeback. */
export type Payment = { id: string; store_order_id: string; livemode: boolean | null; status?: string; payment_intent?: string | null; refunded?: number;
  dispute?: { id: string; status: string; amount: number; currency: string; dueBy: number | null; reason: string | null } | null };
export type OrdersData = {
  orders: Order[];
  payments: Payment[];
  products: { id: string; name: string; thumbnail_url: string | null; panel_product_id: string | null }[];
  stores: { id: string; fulfillment_mode: string; payment_mode: string; live_url: string | null; brand_name: string | null }[];
  jobs?: Job[];
  supplier_pay?: SupplierPay;
};
/** Co operator robi z zamówieniem; jedna akcja na stan. */
export type OrderAction = "address" | "reconcile" | "pay_supplier" | "email" | "stripe" | "dispute" | null;
export type OrderGroup = "attention" | "active" | "done";
export type OrderState = { label: string; tone: Tone; group: OrderGroup; step: 0 | 1 | 2 | 3; action?: OrderAction; reason?: string; details?: string };
export type SaleOrder = Order & {
  number: string; test: boolean; state: OrderState; job?: Job; paymentId?: string; payment?: Payment;
  product?: OrdersData["products"][number]; store?: OrdersData["stores"][number];
};

/** Numer, który klient widzi w mailach — ten sam co commerce-emails (shared/order-number). */
export { orderNumber };
export const ALIEXPRESS_STATUS: Record<string, string> = {
  WAIT_BUYER_PAY: "Czeka na naszą płatność u dostawcy", PLACE_ORDER_SUCCESS: "Zamówienie przyjęte", PLACE_ORDER_FAILED: "AliExpress odrzucił zamówienie",
  WAIT_SELLER_EXAMINE_MONEY: "Sprzedawca weryfikuje płatność", WAIT_SELLER_SEND_GOODS: "Czeka na wysyłkę u sprzedawcy", SELLER_PART_SEND_GOODS: "Wysłane częściowo",
  WAIT_BUYER_ACCEPT_GOODS: "W drodze do klienta", FUND_PROCESSING: "Rozliczenie płatności", IN_CANCEL: "Anulowanie w toku", CANCELLED: "Anulowane",
  CANCELED: "Anulowane", CLOSED: "Zamknięte", IN_ISSUE: "Spór z dostawcą", IN_FROZEN: "Zamówienie zamrożone", RISK_CONTROL: "Kontrola ryzyka AliExpress",
  FINISH: "Zakończone", FINISHED: "Zakończone", MANUALLY_RECONCILED: "Powiązane ręcznie",
};
const STOPPED_JOB = new Set(["manual_action", "blocked", "dead_letter"]);
const OPEN_DISPUTE = new Set(["needs_response", "warning_needs_response"]);
export const stripeDisputeUrl = (id: string) => `https://dashboard.stripe.com/disputes/${encodeURIComponent(id)}`;
/** Odmowa dostawcy jednym zdaniem; surowy komunikat (BFF, AliExpress) zostaje w szczegółach. */
export function supplierError(raw: string | null | undefined): { text: string; details?: string } | undefined {
  if (!raw?.trim()) return undefined;
  const address = addressRejection(raw);
  if (address) return { text: address, details: raw };
  const known: [RegExp, string][] = [
    [/zip ?code|postal|NN-NNN/i, "Zły kod pocztowy — w Polsce format NN-NNN."], [/phone/i, "Zły albo brakujący numer telefonu."],
    [/email/i, "Zły adres e-mail klienta."], [/address|street|city|province/i, "Niepełny adres dostawy."],
    [/stock|inventory|sku|out of/i, "Dostawca nie ma tego wariantu."], [/price|amount/i, "Cena u dostawcy się zmieniła."],
  ];
  const hit = known.find(([pattern]) => pattern.test(raw));
  if (hit) return { text: hit[1], details: raw };
  return /^(BFF|HTTP|AliExpress)\b|[{}]/.test(raw) || raw.length > 90 ? { text: "Dostawca odrzucił zamówienie.", details: raw } : { text: raw };
}
// Tuż po płatności wstrzymanie finansowe jest normalne (zdejmuje je pierwsze uzgodnienie ze Stripe); alarm dopiero po 2 h.
const HOLD_ALARM_MS = 2 * 3600_000;

/** Stan zamówienia słowami: czego potrzebuje od człowieka albo na jakim jest etapie (płatność → dostawca → w drodze → dostarczone). */
export function orderState(order: Order, ctx: { job?: Job; paymentId?: string; payment?: Payment; test: boolean; manualStore: boolean }, now = Date.now()): OrderState {
  const s = order.status, ae = (order.aliexpress_status ?? "").toUpperCase(), job = ctx.job?.status ?? "";
  const step: OrderState["step"] = ae === "FINISH" || ae === "FINISHED" || order.parcel_milestone === "delivered" || /dostarcz|delivered/i.test(order.tracking_status ?? "") ? 3
    : order.tracking_number ? 2 : order.aliexpress_order_id || s === "fulfilled" ? 1 : 0;
  const attention = (label: string, tone: Tone, action: OrderAction, reason?: string, details?: string): OrderState => ({ label, tone, group: "attention", step, action, reason, details });
  if (s === "refunded" || s === "partially_refunded") return { label: s === "refunded" ? "Zwrócone" : "Częściowo zwrócone", tone: "neutral", group: "done", step };
  // Spór: termin odpowiedzi ze Stripe; po wysłaniu odpowiedzi czeka na bank, nie na człowieka.
  if (s === "chargeback") return { label: "Spór przegrany", tone: "bad", group: "done", step };
  if (s === "disputed") {
    const d = ctx.payment?.dispute;
    if (d && !OPEN_DISPUTE.has(d.status)) return { label: "Spór w rozpatrzeniu", tone: "warn", group: "active", step };
    return attention("Spór o płatność", "bad", d ? "dispute" : null, `Klient zakwestionował płatność. Odpowiedz w Stripe${d?.dueBy ? ` do ${date(new Date(d.dueBy * 1000).toISOString())}` : ""} — bez odpowiedzi spór przepada.`);
  }
  if (ctx.test) return { label: s === "simulation_completed" ? "Test zakończony" : "Testowe", tone: "neutral", group: "done", step };
  if (s === "payment_validation_failed") return attention("Płatność do sprawdzenia", "bad", ctx.paymentId ? "stripe" : null, order.last_error ?? "Stripe nie potwierdził płatności.");
  if (STOPPED_JOB.has(job) || s === "fulfillment_blocked")
    return ctx.manualStore ? attention("Zamów ręcznie u dostawcy", "warn", null, "Sklep ma ręczną realizację — automat nie zamawia u dostawcy.")
      : (() => { const e = supplierError(ctx.job?.error_message ?? order.last_error); return attention("Realizacja zatrzymana", "bad", ctx.job ? "address" : null, e?.text, e?.details); })();
  if (job === "reconciliation_required" || s === "fulfillment_reconciliation_required")
    return attention("Sprawdź w AliExpress", "warn", ctx.job ? "reconcile" : null, "Dostawca mógł przyjąć zamówienie bez potwierdzenia. Znajdź je w AliExpress i wpisz numer.");
  if (s === "fulfillment_unpaid" || ae === "WAIT_BUYER_PAY") return attention("Zapłać u dostawcy", "warn", order.aliexpress_order_id ? "pay_supplier" : null, "Zamówienie u dostawcy czeka na naszą płatność — paczka nie ruszy.");
  if (s === "fulfillment_cancelled") return attention("Anulowane u dostawcy", "bad", null, "Zamów ponownie albo zwróć płatność klientowi w Stripe.");
  if (order.paid_at && !ctx.paymentId) return attention("Brak potwierdzenia Stripe", "warn", null, "Zamówienie ma datę płatności, ale Stripe jej nie potwierdził.");
  if (order.financial_hold && order.paid_at && now - Date.parse(order.paid_at) > HOLD_ALARM_MS)
    return attention("Płatność do uzgodnienia", "warn", "stripe", order.last_error ?? "Płatność czeka na uzgodnienie ze Stripe, a realizacja na nią.");
  if (order.last_email_error) return attention("Mail do klienta", "warn", "email", order.last_email_error);
  if (order.aliexpress_sync_error) return attention("Brak odczytu z AliExpress", "warn", null, "Automat ponowi odczyt statusu paczki.", order.aliexpress_sync_error);
  if (step === 3) return { label: "Dostarczone", tone: "good", group: "done", step };
  if (step === 2) return { label: "W drodze", tone: "info", group: "active", step };
  if (step === 1) return { label: "Zamówione u dostawcy", tone: "info", group: "active", step };
  if (s === "fulfillment_retry") return { label: "Ponawiam zamówienie", tone: "info", group: "active", step };
  return { label: "Opłacone", tone: "info", group: "active", step };
}

/** Zamówienie live czeka na naszą płatność u dostawcy (ta sama reguła co licznik /api/commerce/attention). */
export const awaitsSupplierPayment = (o: SaleOrder) => !o.test && !!o.paid_at && !["refunded", "partially_refunded", "disputed", "chargeback"].includes(o.status)
  && (o.status === "fulfillment_unpaid" || (o.aliexpress_status ?? "").toUpperCase() === "WAIT_BUYER_PAY");
/** Zamówienia opłacone (porzucone koszyki pomijamy) z produktem, sklepem, zadaniem realizacji i stanem; najnowsze pierwsze. */
export function saleOrders(data: OrdersData, now = Date.now()): SaleOrder[] {
  const products = new Map(data.products.map((p) => [p.id, p])), stores = new Map(data.stores.map((s) => [s.id, s]));
  const payments = new Map(data.payments.map((p) => [p.store_order_id, p])), jobs = new Map((data.jobs ?? []).map((j) => [j.store_order_id, j]));
  return data.orders.filter((o) => o.paid_at || o.status === "payment_validation_failed").map((o) => {
    const store = o.store_id ? stores.get(o.store_id) : undefined, payment = payments.get(o.id), job = jobs.get(o.id);
    const test = store?.payment_mode === "test" || payment?.livemode === false;
    return { ...o, number: orderNumber(o.id, store?.brand_name), test, job, paymentId: payment?.id, payment, store, product: o.product_id ? products.get(o.product_id) : undefined,
      state: orderState(o, { job, paymentId: payment?.id, payment, test, manualStore: store?.fulfillment_mode === "manual" }, now) };
  });
}

// ── „Wymaga uwagi”: /api/commerce/attention — ta sama lista co alerty mailowe i licznik w nawigacji ──
export type AttentionItem = { key: string; kind: string; severity: "urgent" | "warning"; stage: number; title: string; text: string; since: string; deadline?: string | null;
  orderId?: string | null; panel: string; link?: { href: string; label: string } | null; dismissible: boolean;
  /** Konto agenta do zalogowania przez agenta (#/login/<serwis>, backend/service-login.ts). */
  login?: "facebook" | "instagram" | "aliexpress" | null };
export type AttentionData = { supplierUnpaid: number; items: AttentionItem[]; count: number; urgent: number;
  alerts: { recipient: string | null; last: { kind: string; status: string; error: string | null; created_at: string; sent_at: string | null } | null } };
/** „Konta” w „Wymaga uwagi”: stan logowania kont agentów z ostatnich sprawdzeń. */
export type LoginServiceName = "facebook" | "instagram" | "aliexpress";
export type ServiceAccount = { service: LoginServiceName; label: string; account: string | null; state: "ok" | "logged_out" | "confirm" | "checking" | "unknown";
  checked_at: string | null; reason: string | null; login_needed: boolean; logging_in: boolean; can_check: boolean };
export type AccountsData = { accounts: ServiceAccount[] };

export const money = (minor: number | null | undefined, currency = "PLN") =>
  minor == null ? "—" : new Intl.NumberFormat("pl-PL", { style: "currency", currency: currency.toUpperCase() }).format(minor / 100);
/** Kwota w złotych (wyniki Meta): grosze tylko poniżej 1000 zł. */
export const major = (value: number | null | undefined, currency = "PLN") =>
  value == null ? "—" : new Intl.NumberFormat("pl-PL", { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(value);
export const count = (value: number | null | undefined) => (value == null ? "—" : Math.round(value).toLocaleString("pl-PL"));
export const percent = (value: number | null | undefined) =>
  value == null ? "—" : new Intl.NumberFormat("pl-PL", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
export const times = (value: number | null | undefined) =>
  value == null ? "—" : `${value.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×`;
export const addressLines = (a: Address | null | undefined) =>
  a ? [a.fullName, a.addressLine1, a.addressLine2, [a.zipCode, a.city].filter(Boolean).join(" "), a.countryIsoCode ?? a.country].filter((v): v is string => !!v && !!v.trim()) : [];

// ── Kampanie ──
export type MetaAccount = { id: string; name: string; metaAccountId: string | null; status: string; currency: string | null; linked: boolean };
export type CampaignResults = { spend: number | null; impressions: number | null; clicks: number | null; ctr: number | null; cpc: number | null;
  purchases: number | null; payments: number | null; revenue: number | null; cpa: number | null; roas: number | null; complete: boolean };
/** Faktyczny stan z serwera (shared/campaign-delivery.ts): czy reklamy się wyświetlają, a jeśli nie — dlaczego. */
export type { Delivery };
export type MetaNode = { id: string; name: string; status: string; effectiveStatus: string; dailyBudget: number | null; delivery?: Delivery };
export type MetaAd = MetaNode & { adSetId: string | null; thumbnail: string | null };
export type Campaign = { id: string; name: string; status: string; effectiveStatus: string; objective: string | null; ours: boolean; productId: string | null;
  dailyBudget: number | null; budget: { level: "campaign" | "adset"; id: string } | null; adSets: MetaNode[]; ads: MetaAd[]; results: CampaignResults | null;
  /** Stan kampanii z jej zestawami i reklamami; runningBudget — budżet dzienny tego, co faktycznie działa. */ delivery?: Delivery & { runningBudget: number | null } };
export type CampaignOverview = { campaigns: Campaign[]; resultsError: string | null;
  results: { period: { from: string; to: string }; currency: string; timezone: string; storeCount: number; unvalidated: number; unmatched: { count: number; revenue: number } | null; asOf: string;
    /** Wyniki Meta są z bazy: kiedy odczytano ostatni dzień okresu i trwający błąd odświeżania (wtedy widać ostatnie dane). */
    metaAsOf?: string | null; metaError?: string | null } | null;
  app?: CampaignApp;
  /** Nazwy produktów kampanii z panelu: filtr „Produkt” i link do produktu. */ products?: { id: string; name: string }[] };
export type AdResult = { spend: number; impressions: number; clicks: number; purchases: number; purchaseValue: number; ctr: number | null; cpc: number | null; cpa: number | null };
// Kampanie z panelu: automat wyłączania zestawów i nowe zestawy w istniejącej kampanii.
export type AutostopRules = { enabled: boolean; noSaleSpendX: number; roasCheckSpendX: number; minRoas: number | null };
export type AutostopOverride = { [K in keyof AutostopRules]?: AutostopRules[K] | null } | null;
export type AutostopDecision = { id: number; adSetId: string; action: "pause" | "reset" | "skip"; rule: "no_sale" | "low_roas" | null;
  result: "paused" | "dry_run" | "failed" | "noted"; reason: string; error: string | null; at: string };
export type AdSetAppend = { id: string; name: string; status: "creating" | "completed" | "partial" | "failed" | "unknown"; adSetId: string | null; dailyBudget: number;
  error: string | null; failures: { name: string; message: string }[]; createdAt: string };
export type AppCampaign = { launchId: string; productId: string; marketId: string;
  /** Start z panelu: utworzona wstrzymana (activate false, startedAt null) czeka na „Wznów”; failed = start z kampanią w Meta, którą
   *  serwer jeszcze uzgadnia; issue — niepełna po 3 próbach dokończenia: jeden konkretny powód. */
  launch?: { status: Launch["status"]; activate: boolean; startedAt: string | null; error: string | null; guard: CampaignGuard | null; issue?: string | null };
  basis: { price: number | null; currency: string | null; breakevenRoas: number | null; loss: boolean; reason: string | null } | null;
  override: AutostopOverride; adSets: Record<string, { override?: AutostopOverride; windowFrom?: string; pausedAt?: string | null; checkedAt?: string | null; note?: string | null }>;
  decisions: AutostopDecision[]; appends: AdSetAppend[] };
export type CampaignApp = { autostop: { mode: "on" | "dry" | "off"; defaults: AutostopRules;
  /** Harmonogram automatu: co ile minut sprawdza zestawy, ostatni przebieg i jego błąd. */ intervalMin?: number; lastRunAt?: string | null; lastError?: string | null } | null;
  campaigns: Record<string, AppCampaign>; error?: string };
export const PERIODS = [["today", "Dziś"], ["yesterday", "Wczoraj"], ["last_7d", "7 dni"], ["last_30d", "30 dni"]] as const;
export type Period = (typeof PERIODS)[number][0];
/** Włączony zestaw albo reklama pod wstrzymaną kampanią lub zestawem (wiersz przygaszony, bez napisu w każdym wierszu). */
export const inheritedPause = (node: { status: string; effectiveStatus: string }) => node.status === "ACTIVE" && (node.effectiveStatus === "CAMPAIGN_PAUSED" || node.effectiveStatus === "ADSET_PAUSED");
/** Stan obiektu Meta słowami; `masc` dla zestawu reklam. */
export function metaState(node: { status: string; effectiveStatus: string; delivery?: Delivery }, masc = false): { label: string; tone: Tone; active: boolean } {
  // Kampania i zestaw: faktyczny stan z serwera (zestawy wstrzymane przez automat, odrzucone reklamy, konto) zamiast samego przełącznika.
  if (node.delivery) return { label: node.delivery.label, tone: node.delivery.tone, active: node.delivery.running || node.delivery.attention || node.delivery.state === "waiting" };
  const e = node.effectiveStatus, a = masc ? "y" : "a";
  if (e === "WITH_ISSUES" || e === "DISAPPROVED") return { label: "Problem w Meta", tone: "bad", active: node.status === "ACTIVE" };
  if (e === "PENDING_BILLING_INFO") return { label: "Brak płatności w Meta", tone: "bad", active: node.status === "ACTIVE" };
  if (node.status === "ACTIVE" && (e === "IN_PROCESS" || e === "PENDING_REVIEW")) return { label: "W sprawdzaniu", tone: "info", active: true };
  if (inheritedPause(node)) return { label: `Wstrzyman${a}`, tone: "neutral", active: true };
  if (node.status === "ACTIVE") return { label: `Aktywn${a}`, tone: "good", active: true };
  if (node.status === "ARCHIVED" || node.status === "DELETED") return { label: "Archiwum", tone: "neutral", active: false };
  return { label: `Wstrzyman${a}`, tone: "neutral", active: false };
}

// ── Nowa kampania ──
export type LaunchProduct = { id: string; name: string; brand: string | null; liveUrl: string | null; ready: boolean };
export type LaunchCreative = { assetId: string; source: "own" | "copy"; label: string; media: "image" | "video"; headline: string; primaryText: string; url: string; favorite?: boolean; notes?: string[] };
export type Launch = { id: string; productId: string; status: "validating" | "accepted" | "processing" | "completed" | "failed" | "rejected"; metaCampaignId: string | null;
  /** Rynek kampanii; groupId — pakiet kampanii na kraje (jedno „Utwórz kampanie”). */ marketId?: string; groupId?: string | null;
  error: string | null; dailyBudget: number; budgets?: { video?: number; image?: number } | null; creativeCount: number; createdAt: string;
  /** „Uruchom od razu” przy starcie; false = kampania powstała wstrzymana. */ activate?: boolean;
  /** Pierwsze „Wznów” kampanii w panelu; null = jeszcze nie ruszyła. */ startedAt?: string | null;
  guard?: CampaignGuard | null; compensation?: string | null;
  /** Start z kampanią w Meta, który serwer dokańcza: refused — po 3 próbach, reason to jeden konkretny powód. */
  completion?: { state: "waiting" | "refused" | "done"; reason: string | null } | null };
/** Odczyt serwera po nieudanym starcie, po którym kampania została w Meta: jej stan i czy panel ją wstrzymał. */
export type CampaignGuard = { status: string; before: string; compensation: string | null; paused: boolean; checkedAt: string };
/** Strona marki na Facebooku zakładana przez agenta w Chrome maszyny Windows; enabled:false — wyłączone na serwerze. */
export type FacebookPage = { enabled: false } | {
  enabled: true;
  page: { status: "queued" | "creating" | "ready" | "manual"; name: string; page_id: string | null; page_url: string | null; error: string | null; source: "auto" | "operator"; updated_at: string;
    /** Uwagi „Popraw Stronę” czekające na przebieg agenta. */ operator_notes?: string | null } | null;
  last: { state: string; outcome: string | null; error: string | null; created_at: string; finished_at: string | null } | null;
  /** Strony przed tą w kolejce; najbliższy start po odstępie albo blokadzie; powód wstrzymania kolejki; limit Stron na dobę. */
  ahead: number; next_attempt_at: string | null; paused: string | null; daily: { used: number; max: number };
  /** Ostatni znany stan logowania Facebooka na maszynie agenta (sprawdzenie sesji albo przebieg Strony). */
  session?: FacebookSession | null;
};
export type FacebookSession = { state: "ok" | "login_required" | "checkpoint" | "blocked"; checked_at: string; account: string | null };
export type LaunchOptions = {
  product: { id: string; name: string; brand: string | null };
  store: { id: string; liveUrl: string | null; ready: boolean;
    /** Opublikowany na własnej domenie (tylko tam jest piksel i zgoda cookies). */ ownDomain?: boolean;
    /** Piksel sklepu; matches = piksel i konto, z którego pójdzie kampania; linkedNow = podpięty przy tym sprawdzeniu. */ pixel?: { id: string | null; matches: boolean; linkedNow: boolean } } | null;
  /** Witryna podana agentowi przy ostatnim udanym przebiegu Strony marki (null = Strona bez adresu sklepu). */
  website?: string | null;
  /** pauseUntil — koniec przerwy Meta (za dużo zapytań z konta reklamowego): konto jest w porządku, Meta tylko chwilowo nie odpowiada. */
  account: { id: string; name: string; currency: string | null; ready: boolean; blockers: string[]; pauseUntil?: string | null } | null; accountError: string | null;
  creatives: LaunchCreative[]; launches: Launch[];
  /** Rynek kampanii: kraj kierowania; budżet zawsze w walucie konta Meta. */
  market?: { id: string; label: string; countries: string[]; currency: string };
  facebookPage?: FacebookPage | null;
  /** Strona marki, z której pójdą reklamy; null = brak gotowej Strony i start jest zablokowany. */
  adPage?: { id: string; name: string; url: string | null } | null;
  /** Kraje produktu (osobna kampania na kraj): sklep i kreacje każdego rynku i powody, dla których nie wystartuje. */
  markets?: LaunchMarket[];
  /** Ostatni pakiet kampanii na kraje produktu z wynikiem każdego kraju. */
  group?: LaunchGroup | null;
};
/** Kraj produktu w panelu kampanii: sklep tego rynku (wersja językowa), gotowe kreacje tego rynku, kraje kierowania i blokady
 *  (sklep, kreacje, drugi język kraju — conflict); ready = może dostać kampanię, o ile wspólne warunki (Strona, konto) są spełnione. */
export type LaunchMarket = { id: string; name: string; tag: string; country: string; language: string; countries: string[]; currency: string;
  store: LaunchOptions["store"]; creatives: LaunchCreative[]; conflict: string | null; blockers: string[]; ready: boolean };
/** Pakiet kampanii na kraje: start każdego kraju albo powód, dla którego nie ruszył. */
export type LaunchGroup = { id: string; productId: string; activate: boolean; createdAt: string; markets: { marketId: string; launch: Launch | null; error: string | null }[] };
/** Czy konto reklamowe może reklamować ze Strony marki: świeży odczyt exchange'u, zapamiętany na 2 min. */
/** retryAt — koniec przerwy Meta (kod META_RATE_LIMITED): Strona nie była sprawdzana, jej dostęp jest nieznany, a nie brakujący. */
export type PagePromotion = { status: "ELIGIBLE" | "ABSENT" | "UNVERIFIED"; code: string | null; error: string | null; checkedAt: string; retryAt?: string | null };
export type PagePromotionView = { page: { id: string; name: string; url: string | null } | null; account: { id: string; name: string } | null; promotion: PagePromotion | null; businessId?: string };
/** Monitoring w panelu kampanii produktu: kampanie produktu z wynikami okresu, zestawami, reklamami i automatem. */
export type ProductCampaigns = { account: { id: string; name: string; metaAccountId: string | null; currency: string | null } | null; campaigns: Campaign[];
  results: CampaignOverview["results"]; resultsError: string | null; app: CampaignApp | null; missing: string[];
  /** Kraj każdej kampanii produktu (id kampanii → rynek); monitoring grupuje po krajach. */ markets?: Record<string, string> };
export const LAUNCH_RUNNING = new Set(["validating", "accepted", "processing"]);
export const LAUNCH_STATE: Record<Launch["status"], string> = { validating: "Sprawdzanie w Meta", accepted: "Meta tworzy kampanię", processing: "Meta tworzy kampanię",
  completed: "Kampania utworzona", failed: "Nie udało się", rejected: "Meta odrzuciła kampanię" };
/** Start z kampanią w Meta, której serwer nie dokończył po 3 próbach; wcześniej to zwykłe „tworzy się”. */
export const incomplete = (l: Pick<Launch, "status" | "metaCampaignId" | "completion">) => l.status === "failed" && !!l.metaCampaignId && l.completion?.state === "refused";
/** Stan startu słowami: utworzona wstrzymana czeka na „Wznów”; start z kampanią w Meta serwer dokańcza sam. */
export function launchLabel(l: Pick<Launch, "status" | "metaCampaignId" | "activate" | "startedAt" | "completion">) {
  if (l.status === "completed") return l.activate || l.startedAt ? "Kampania uruchomiona" : "Utworzona, wstrzymana";
  if (l.status === "failed" && l.metaCampaignId) return incomplete(l) ? "Kampania niepełna" : LAUNCH_STATE.processing;
  return LAUNCH_STATE[l.status];
}

/** Etap paczki słowami (te same co w mailach do klienta, parcel-email-i18n.ts). */
export const PARCEL_STATUS: Record<string, string> = { info: "Przesyłka zarejestrowana", shipped: "Nadana", in_transit: "W drodze", in_country: "W Polsce / w kraju klienta",
  out_for_delivery: "W doręczeniu", pickup_ready: "Czeka na odbiór", delivered: "Doręczona", delivery_failed: "Nieudana próba doręczenia", returning: "Wraca do nadawcy" };

/** Ścieżka klienta w sklepie bez cookies: wizyty = wczytania strony, które doszły do kroku. */
export type FunnelCounts = { visits: number; from_ads: number; ready: number; load_ms_median: number | null; scroll50: number; scroll100: number;
  consent_granted: number; consent_denied: number; consent_none: number; add: number; cart_open: number; checkout_click: number;
  checkout_click_terms_unchecked: number; checkout_error: number; checkout_start: number; checkout_ok: number; checkout_fail: number;
  back_cancel: number; back_success: number; seconds_median: number | null; js_errors: number; paid: number };
export type ProductFunnel = { markets: (FunnelCounts & { market_id: string })[]; total: FunnelCounts | null; period: { from: string; to: string };
  devices: { device: string; app: string; visits: number; add: number; checkout_click: number; checkout_ok: number; js_errors: number }[];
  messages: { msg: string; n: number }[]; errors: { msg: string; file: string; os: string; n: number }[] };
