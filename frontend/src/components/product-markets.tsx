import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { api, errorText } from "../lib/api";
import { askConfirm } from "../lib/confirm";
import { confirmGeneration, TIME } from "../lib/generation";
import { countries, marketById, marketFlag, marketName } from "../lib/market";
import { usePolling } from "../lib/poll";
import type { ProductMarket } from "../lib/types";
import { FilterMenu, FilterOption, MarketFlag, MarketFlags } from "./common";
import { ProductFinale } from "./product-finale";
import { CAMPAIGN_GOING, type CampaignState, type FinaleView, campaignLabel, stoppedNow, type CampaignDeliveryView } from "../lib/finale";

// Kraje produktu: po dodaniu rynków system po kolei uzupełnia wszystko dla brakujących, a gotowy rynek główny zostaje
// i się nie nadpisuje. Flagi w pasku
// produktu otwierają listę jego krajów: na górze finał produktu („Opublikuj”, „Uruchom kampanię”, product-finale.tsx), pod nim
// stan reklam, wersji sklepu i kampanii każdego kraju oraz to, co zostaje dla człowieka (wybór kreacji, „Ponów”/„Wznów” po wyczerpaniu
// prób, „Wznów” wersji sklepu po odmowie, wstrzymaniu albo usunięciu). „Dodaj kraje” dopisuje kraje, a serwer sam, po kolei, robi im od zera te prace rynku głównego, które dały gotowe reklamy
// (backend/product-market-fill.ts). Rynek główny zostaje bez zmian.
type FillState = "done" | "working" | "stopped" | "missing" | "waiting" | "refused" | "manual";
type FillWork = { key: string; stage: "creatives" | "own"; label: string; state: FillState; reason: string | null; session_id: string | null };
type StoreState = "building" | "waiting_source" | "pending" | "waiting" | "translating" | "review" | "awaiting_publish" | "publishing" | "live" | "blocked" | "refused" | "unsupported" | "none";
type Ads = { total: number; done: number; working: number; missing: number; waiting: number; refused: number; stopped: number; manual?: number; works: FillWork[] };
export type ProductMarketView = {
  id: string; name: string; main: boolean; auto_fill: boolean; removable: boolean; store_problem: string | null; ads: Ads;
  store: { state: StoreState | null; reason: string | null; url: string | null; live: boolean };
  campaign: { state: CampaignState | "none"; reason: string | null; at?: string | null; delivery?: CampaignDeliveryView | null };
  todo: { area: "ads" | "store" | "campaign"; text: string; action?: "creatives" | "resume_publish" | "resume_campaign" | "resume_store" }[];
};
export type ProductMarketsView = {
  product_id: string; main: string; auto: boolean; markets: ProductMarketView[]; finale?: FinaleView | null;
  available: { id: string; name: string; store_problem: string | null }[];
  /** Na nowy kraj: prace od zera (kopie, film) i ich koszt w kraju głównym oraz ulubione „Własne” do tłumaczenia 1:1. */
  estimate: { creatives: number; own: number; translations: number; usd: number; own_usd?: number };
};
type Tab = "page" | "creatives" | "own";

const STORE_LABELS: Record<StoreState, string> = { building: "Buduje się", waiting_source: "Czeka na sklep główny", pending: "Zlecamy wersję", waiting: "Czeka na wycenę dostawy", translating: "Tłumaczy się", review: "Odbiór", awaiting_publish: "Czeka na „Opublikuj”", publishing: "Publikowanie", live: "Live", blocked: "Wstrzymana", refused: "Odmowa", unsupported: "Bez obsługi", none: "Bez wersji" };
const WORK_LABELS: Record<FillState, string> = { done: "Gotowe", working: "W toku", stopped: "Stanęła", missing: "W kolejce", waiting: "Ponowienie wkrótce", refused: "Nie ruszyła", manual: "Na Twoje polecenie" };
const STORE_GOING: (StoreState | null)[] = ["pending", "translating", "review", "publishing", "building"];
const plural = (n: number, one: string, few: string, many: string) => n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;
const works = (n: number) => `${n} ${plural(n, "praca", "prace", "prac")}`;
const usd = (n: number) => `${n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
const flagText = (id: string) => { const { flag, lang } = marketFlag({ id }); return lang ? `${flag} ${lang}` : flag; };
const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
/** Zamknięcie listy przed przejściem do zakładki (lista leży nad treścią produktu). */
const closeMenu = (event: MouseEvent<HTMLElement>) => { const menu = event.currentTarget.closest("details"); if (menu) menu.open = false; };

function adsText(m: ProductMarketView, main: string) {
  const a = m.ads;
  if (m.main) return a.total ? `Źródło dla pozostałych krajów: ${works(a.total)} z gotowymi reklamami` : "Brak gotowych reklam — inne kraje dostaną je, gdy powstaną";
  if (!a.total) return `Czeka na gotowe reklamy w kraju głównym (${marketName(main)})`;
  const parts = [`${a.done} z ${a.total} gotowe`];
  if (a.working) parts.push(`${a.working} w toku`);
  if (a.missing) parts.push(m.auto_fill ? `${a.missing} w kolejce` : `${a.missing} brakuje`);
  if (a.waiting) parts.push(`${a.waiting} ponowienie wkrótce`);
  if (a.refused) parts.push(`${a.refused} nie ruszyło`);
  if (a.stopped) parts.push(`${a.stopped} stanęło`);
  if (a.manual) parts.push(`${a.manual} „Własnych” na Twoje polecenie`);
  return parts.join(" · ");
}

export function ProductMarkets({ productId, markets, onChanged, onOpen }: {
  productId: string; markets?: ProductMarket[];
  /** Po zmianie krajów: odświeżenie produktu (flagi i chipy krajów). */ onChanged?: () => unknown;
  /** Przejście do zakładki produktu (Sklep, Reklamy, Własne), opcjonalnie z oglądanym krajem. */ onOpen?: (tab: Tab, market?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ProductMarketsView | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const current = useRef(productId);
  current.current = productId;
  const path = `/api/products/${encodeURIComponent(productId)}/markets`;
  useEffect(() => { setView(null); setDraft([]); setError(""); setNotice(""); }, [productId]);
  const load = useCallback(async () => {
    try {
      const d = await api<ProductMarketsView>(path);
      if (current.current !== productId) return;
      if (Array.isArray(d?.markets)) setView((prev) => (prev === d ? prev : d));
      setError("");
    } catch (e) { if (current.current === productId) setError(errorText(e)); }
  }, [path, productId]);
  // Odczyt tylko przy otwartej liście: co 5 s, gdy coś się uzupełnia albo tłumaczy, inaczej co 30 s.
  const going = !!view?.markets.some((m) => m.ads.working > 0 || (m.auto_fill && m.ads.missing > 0) || STORE_GOING.includes(m.store.state) || CAMPAIGN_GOING.includes(m.campaign.state as CampaignState));
  usePolling(load, open ? (going ? 5000 : 30000) : null, `${productId}:${open}`);

  /** true — zapis się udał (np. „Dodaj kraje” czyści zaznaczenie tylko wtedy; po błędzie zaznaczenie zostaje do ponowienia). */
  const post = async (body: Record<string, unknown>, done?: (d: ProductMarketsView & { added?: string[]; started?: number }) => string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const d = await api<ProductMarketsView & { added?: string[]; started?: number }>(path, body);
      if (current.current !== productId) return false;
      if (Array.isArray(d?.markets)) setView(d);
      if (done) setNotice(done(d));
      await onChanged?.();
      return true;
    } catch (e) { setError(errorText(e)); return false; } finally { setBusy(false); }
  };
  const add = async () => {
    if (!view || !draft.length || busy) return;
    const chosen = [...draft], names = chosen.map((id) => `${flagText(id)} ${marketName(id)}`).join(", "), main = marketName(view.main);
    // Same ruszają tylko kopie reklam wybranych przez Ciebie w kraju głównym (gotowe, z serduszkiem); „Własne” — na Twoje polecenie.
    const e = view.estimate, total = e.creatives;
    const what = `${e.creatives} ${plural(e.creatives, "ulubiona kopia reklamy konkurencji", "ulubione kopie reklam konkurencji", "ulubionych kopii reklam konkurencji")} (ta sama reklama w języku kraju)`;
    const own = [e.translations && `${e.translations} ${plural(e.translations, "ulubiona przetłumaczona", "ulubione przetłumaczone", "ulubionych przetłumaczonych")} 1:1`, e.own && `${works(e.own)} od zera (film)`].filter(Boolean).join(", ");
    const unsupported = chosen.map((id) => view.available.find((a) => a.id === id)).filter((a) => a?.store_problem);
    const ok = await askConfirm({
      title: `Dodać ${countries(chosen.length)}: ${names}?`,
      body: `${main} (rynek główny) zostaje bez zmian — nic w nim nie powstaje od nowa ani nie jest nadpisywane.`,
      facts: [
        ["Kopie", total ? `W języku każdego kraju: ${what} — z serduszkiem jak w kraju głównym.` : `${main} nie ma jeszcze gotowych kopii z serduszkiem — dojdą do nowych krajów same, gdy je wybierzesz.`],
        ["Kolejność", "Po kolei: na kraj najwyżej jedna praca kopii naraz. Tylko kopie reklam wybranych serduszkiem w kraju głównym — nowe serduszka też dojdą same."],
        ["Własne", own ? `Na Twoje polecenie: „Zrób Własne” przy kraju (${own}).` : "Robisz je sam; ulubione z kraju głównego przetłumaczysz przyciskiem „Zrób Własne” przy kraju."],
        ["Sklep", unsupported.length ? `Wersja językowa ruszy sama po odbiorze sklepu głównego; bez sklepu: ${unsupported.map((a) => a!.name).join(", ")}.` : "Wersja językowa ruszy sama po odbiorze sklepu głównego."],
        ["Koszt", e.usd > 0 ? `ok. ${usd(e.usd)} na kraj za kopie (tyle kosztowały ich filmy w kraju głównym), razem ok. ${usd(e.usd * chosen.length)}.` : total ? "Jak w kraju głównym — za każdy kraj; obrazy w limitach AI." : "Na razie bez kosztu."],
        ["Publikacja i kampania", "Po „Opublikuj” wersja kraju publikuje się sama; kampania kraju powstaje wstrzymana i rusza dopiero po „Uruchom kampanię”."],
      ],
      ok: `Dodaj ${countries(chosen.length)}`,
    });
    if (!ok) return;
    if (await post({ action: "add", market_ids: chosen }, (d) => `Dodano: ${chosen.map(marketName).join(", ")}. ${d.started ? `Ruszyło od razu: ${works(d.started)}; reszta po kolei.` : total ? "Kopie ruszą po kolei w ciągu minuty." : "Kopie dojdą, gdy wybierzesz je serduszkiem w kraju głównym."}`)) setDraft([]);
  };
  const fill = async (m: ProductMarketView, on: boolean) => {
    if (on && !(await askConfirm({ title: `Uzupełniać kopie: ${marketName(m.id)}?`, body: `${marketName(m.id)} dostanie po kolei kopie reklam wybranych serduszkiem w kraju głównym (gotowe kopie)${m.ads.missing ? ` — brakuje ${works(m.ads.missing)}` : ""}. „Własne” zostają na Twoje polecenie. Kraj główny zostaje bez zmian.`,
      facts: [["Koszt", view && view.estimate.usd > 0 ? `do ok. ${usd(view.estimate.usd)} (tyle kosztowały filmy tych kopii w kraju głównym)` : "Jak te kopie w kraju głównym."]], ok: "Uzupełniaj" }))) return;
    await post({ action: "fill", market_id: m.id, on });
  };
  /** „Zrób Własne”: jedna praca „Własnych” w kraju na Twoje polecenie (tłumaczenia 1:1 ulubionych albo praca od zera, np. film). */
  const own = async (m: ProductMarketView) => {
    const e = view?.estimate;
    if (!(await askConfirm({ title: `Zrobić „Własne”: ${marketName(m.id)}?`, body: `Rusza jedna praca „Własnych” w języku kraju — najpierw tłumaczenia 1:1 ulubionych z kraju głównego, potem prace od zera (np. film). Na kraj ${m.ads.manual ?? 0} do zrobienia; kolejną pracę zlecisz, gdy ta skończy.`,
      facts: [["Koszt", e?.own_usd && e.own_usd > 0 ? `tłumaczenia w limitach AI, bez dopłat; prace od zera do ok. ${usd(e.own_usd)} (tyle kosztowały w kraju głównym)` : "Tłumaczenia w limitach AI, bez dopłat."]], ok: "Zrób Własne" }))) return;
    await post({ action: "own", market_id: m.id }, (d) => d.started ? `${marketName(m.id)}: ruszyła praca „Własnych”.` : `${marketName(m.id)}: praca „Własnych” nie ruszyła — powód przy kraju.`);
  };
  const remove = async (m: ProductMarketView) => {
    if (!(await askConfirm({ title: `Usunąć kraj: ${marketName(m.id)}?`, body: "Kraj nie ma jeszcze żadnych prac, sklepu ani kampanii — zniknie z produktu.", ok: "Usuń" }))) return;
    await post({ action: "remove", market_id: m.id });
  };
  /** „Wznów” po wyczerpaniu prób publikacji albo kampanii kraju (finał produktu) i wersji sklepu kraju. */
  const resume = async (m: ProductMarketView, kind: "publish" | "campaign" | "store") => {
    setBusy(true); setError(""); setNotice("");
    try { await api(`/api/products/${encodeURIComponent(productId)}/finale`, { action: "resume", kind, market_id: m.id }); await load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // „Wznów” wersji sklepu: odmowa wraca
  // do oceny automatu, wstrzymana albo usunięta wersja dostaje nowe tłumaczenie — praca agenta, więc najpierw okno z zakresem i czasem.
  const resumeStore = async (m: ProductMarketView) => {
    const p = marketById(m.id);
    if (!(await confirmGeneration({ title: `Zrobić wersję językową: ${marketName(m.id)}?`,
      creates: `Tłumaczenie sklepu na ${p ? `${p.pl.jezyk} z ceną w ${p.currency}` : m.id} pod /${p?.path ?? m.id.toLowerCase()}/ tej domeny: teksty, strony prawne i cena dla kraju.`,
      keeps: "Wygląd i zdjęcia ze sklepu głównego; sklep główny bez zmian.", time: TIME.translation, scope: marketName(m.id), ok: "Wznów" }))) return;
    await resume(m, "store");
  };
  const toggle = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  const go = (event: MouseEvent<HTMLElement>, tab: Tab, market?: string) => { closeMenu(event); onOpen?.(tab, market); };

  const list = markets ?? [];
  const title = list.length ? `Kraje produktu: ${list.map((m) => marketName(m.id)).join(", ")} — stan krajów i dodawanie nowych` : "Kraje produktu — dodaj kraje";
  return (
    <div className="product-markets">
      <FilterMenu align="end" title={title} active={list.length > 1} onToggle={(isOpen) => { setOpen(isOpen); if (!isOpen) { setDraft([]); setNotice(""); } }}
        label={<>{list.length ? <MarketFlags markets={list} max={5} /> : null}<span className={list.length ? "sr-only" : undefined}>Kraje</span></>}>
        <div className="product-markets-head"><strong>Kraje produktu</strong>
          <small>{view ? `Rynek główny: ${marketName(view.main)} — zostaje bez zmian, z niego uzupełniamy pozostałe kraje.` : error || "Wczytywanie…"}</small>
          {view && !view.auto && <small className="product-markets-error">Uzupełnianie krajów jest wyłączone na serwerze (MARKET_AUTO_FILL=off).</small>}
        </div>
        {view?.finale && <ProductFinale productId={productId} view={view.finale} onChanged={() => load()} />}
        {view?.markets.map((m) => (
          <section key={m.id} className="product-market" data-main={m.main || undefined} aria-label={marketName(m.id)}>
            <div className="product-market-title"><MarketFlag market={{ id: m.id }} /><strong>{marketName(m.id)}</strong>
              {m.main ? <small>rynek główny</small> : !m.auto_fill && <small>bez uzupełniania</small>}</div>
            <dl className="product-market-facts">
              <dt>Reklamy</dt><dd>{adsText(m, view.main)}</dd>
              <dt>Sklep</dt><dd>{m.store.state ? <>{STORE_LABELS[m.store.state]}{m.store.live && m.store.url && <> · <a href={m.store.url} target="_blank" rel="noreferrer">{host(m.store.url)}</a></>}</> : (m.store.reason ?? "Bez sklepu")}</dd>
              <dt>Kampania</dt><dd>{campaignLabel(m.campaign)}{m.campaign.delivery?.note && stoppedNow(m.campaign) ? <small> · {m.campaign.delivery.note}</small> : null}</dd>
            </dl>
            {m.todo.length > 0 && <ul className="product-market-todo" aria-label={`Dla Ciebie: ${marketName(m.id)}`}>{m.todo.map((t, i) => (
              <li key={i}>{t.text}{" "}
                {t.action === "resume_publish" || t.action === "resume_campaign" || t.action === "resume_store" ? <button type="button" className="inline-action" disabled={busy}
                  onClick={() => void (t.action === "resume_store" ? resumeStore(m) : resume(m, t.action === "resume_publish" ? "publish" : "campaign"))}>Wznów</button>
                  : t.action === "creatives" ? <button type="button" className="inline-action" onClick={(event) => go(event, "creatives", m.id)}>Reklamy →</button>
                  : t.area === "campaign" ? <a href={`#/campaigns/new/${encodeURIComponent(productId)}`} onClick={closeMenu}>Kampania →</a>
                  : <button type="button" className="inline-action" onClick={(event) => go(event, t.area === "store" ? "page" : m.ads.works.find((w) => w.state === "stopped")?.stage ?? "creatives", m.id)}>{t.area === "store" ? "Sklep →" : "Reklamy →"}</button>}
              </li>))}</ul>}
            {!m.main && m.ads.works.some((w) => w.reason) && <details className="product-market-works"><summary>Powody ({m.ads.works.filter((w) => w.reason).length})</summary>
              <ul>{m.ads.works.filter((w) => w.reason).map((w) => <li key={w.key}><strong>{w.label}</strong> — {WORK_LABELS[w.state]}: {w.reason}</li>)}</ul></details>}
            {!m.main && <div className="product-market-actions">
              {(m.ads.refused > 0 || m.ads.waiting > 0) && <button type="button" className="inline-action" disabled={busy} onClick={() => void post({ action: "retry", market_id: m.id })}>Ponów</button>}
              {(m.ads.manual ?? 0) > 0 && <button type="button" className="inline-action" disabled={busy} onClick={() => void own(m)}>Zrób Własne ({m.ads.manual})</button>}
              {m.auto_fill ? <button type="button" className="inline-action" disabled={busy} onClick={() => void fill(m, false)}>Wyłącz uzupełnianie</button>
                : <button type="button" className="inline-action" disabled={busy} onClick={() => void fill(m, true)}>{m.ads.missing ? `Uzupełnij brakujące (${m.ads.missing})` : "Uzupełniaj"}</button>}
              {m.removable && <button type="button" className="inline-action" disabled={busy} onClick={() => void remove(m)}>Usuń</button>}
            </div>}
          </section>
        ))}
        {view && view.available.length > 0 && <>
          <p className="product-markets-add">Dodaj kraje</p>
          {view.available.map((a) => <FilterOption key={a.id} option={{ key: a.id, label: `${flagText(a.id)} ${a.name}`, hint: [marketById(a.id) && `${marketById(a.id)!.pl.jezyk} · ${marketById(a.id)!.currency}`, a.store_problem && "sklep jeszcze bez obsługi"].filter(Boolean).join(" · ") || undefined }}
            on={draft.includes(a.id)} disabled={busy} onClick={() => toggle(a.id)} />)}
          <div className="market-select-foot">
            <span>{draft.length ? `Nowe kraje dostaną po kolei kopie reklam wybranych w kraju głównym (${view.estimate.creatives} na kraj); „Własne” na Twoje polecenie.` : "Zaznacz kraje — wybrane kopie i wersja sklepu uzupełnią się same."}</span>
            <div><button type="button" className="inline-action market-save" disabled={busy || !draft.length} onClick={() => void add()}>{draft.length ? `Dodaj ${countries(draft.length)}` : "Dodaj kraje"}</button></div>
          </div>
        </>}
        {(notice || (error && view)) && <p className={error ? "product-markets-error" : "product-markets-notice"} role={error ? "alert" : "status"}>{error || notice}</p>}
      </FilterMenu>
    </div>
  );
}
