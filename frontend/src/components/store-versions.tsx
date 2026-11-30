import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { MarketFlag, StatusNote } from "./common";
import { marketFlag, marketName } from "../lib/market";
import { askConfirm } from "../lib/confirm";
import { usePolling } from "../lib/poll";
import { api, errorText } from "../lib/api";
import { finaleOf, names, publishConfirm, publishResultText, revokeConfirm } from "../lib/finale";
type Call = (body: Record<string, unknown>) => Promise<any>;
// Wersje krajów sklepu produktu (produkt startuje sam na wielu rynkach, każdy w swoim języku): sklep główny i wersja na każdy kraj produktu pod tą samą domeną
// (/de-de/). Wersje zleca sam serwer po zaliczonym odbiorze sklepu głównego (backend/store-versions.ts); odmowę albo wstrzymaną wersję
// wznawia „Wznów” przy kraju w „Kraje produktu” — bez ręcznej „Wersji językowej”.
// Publikacja: jedno „Opublikuj” — zgoda na cały produkt, po której gotowe wersje publikują się same (product-finale.ts).
export type VersionState = "building" | "waiting_source" | "pending" | "waiting" | "translating" | "review" | "awaiting_publish" | "publishing" | "live" | "blocked" | "refused" | "unsupported" | "none";
export type StoreVersion = { market_id: string; main: boolean; state: VersionState; reason: string | null; build_id: string | null; url: string | null; live: boolean; auto: boolean };
export type Publishable = { build_id: string; market_id: string };
export type StoreVersionsView = { source: { build_id: string; market_id: string; domain: string } | null; auto: boolean; countries: string[]; waiting: string | null; versions: StoreVersion[]; publishable: Publishable[];
  /** Zgoda „Opublikuj” (kto i kiedy); null — gotowe wersje czekają na kliknięcie. */ consent?: { at: string; by: string } | null };
/** Skutek „Opublikuj” albo „Cofnij zgodę”; panel — budowa, w której kroku „Publikacja” kliknięto (tam też widać wynik). */
export type PublishNotice = { tone: "ok" | "bad"; text: string; panel?: string };
const LABELS: Record<VersionState, string> = { building: "Buduje się", waiting_source: "Czeka na sklep główny", pending: "Zlecamy wersję", waiting: "Czeka na wycenę dostawy", translating: "Tłumaczy się", review: "Odbiór", awaiting_publish: "Czeka na publikację", publishing: "Publikowanie", live: "Live", blocked: "Wstrzymana", refused: "Odmowa", unsupported: "Bez obsługi", none: "Bez wersji" };
const tone = (s: VersionState) => s === "live" ? "good" : s === "awaiting_publish" ? "warn" : ["blocked", "refused"].includes(s) ? "bad" : ["waiting_source", "unsupported", "none"].includes(s) ? "idle" : "info";
const IN_PROGRESS: VersionState[] = ["pending", "translating", "review", "publishing", "building"];
const address = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const flagText = (id: string) => { const { flag, lang } = marketFlag({ id }); return lang ? `${flag} ${lang}` : flag; };

/** Wersje krajów produktu: od razu po wejściu, co 15 s, gdy któraś się zleca, tłumaczy albo publikuje, inaczej co minutę (wersję zleca
 *  worker w tle); zmiana listy sklepów (refreshKey) czyta od nowa. Ta sama odpowiedź nie przerysowuje panelu. Tu też stan
 *  „Opublikuj”, żeby wynik został po przeniesieniu przycisku (lista gotowych pustoszeje po publikacji). */
export function useStoreVersions(call: Call, productId: string, refreshKey: string) {
  const [data, setData] = useState<StoreVersionsView | null>(null), [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false), [notice, setNotice] = useState<PublishNotice | null>(null);
  const current = useRef(productId);
  current.current = productId;
  useEffect(() => { setData(null); setError(""); setNotice(null); }, [productId]);
  const reload = useCallback(async () => {
    if (!productId) return;
    try {
      const raw = await call({ action: "versions", product_id: productId });
      if (current.current !== productId) return;
      // Odpowiedź bez listy (serwer sprzed wersji krajów) — bez sekcji, zamiast błędu ekranu sklepu.
      const d: StoreVersionsView | null = Array.isArray(raw?.versions) ? { ...raw, countries: Array.isArray(raw.countries) ? raw.countries : [], publishable: Array.isArray(raw.publishable) ? raw.publishable : [] } : null;
      setData((prev) => (prev && d && JSON.stringify(prev) === JSON.stringify(d) ? prev : d));
      setError("");
    } catch (e) { if (current.current === productId) setError(e instanceof Error ? e.message : String(e)); }
  }, [call, productId]);
  const busy = !!data?.versions.some((v) => IN_PROGRESS.includes(v.state));
  usePolling(reload, productId ? (busy ? 15000 : 60000) : null, `${productId}:${refreshKey}`);
  /** Jedno „Opublikuj”: zgoda
   *  na publikację całego produktu — serwer publikuje gotowe wersje teraz, a kolejne po odbiorze sam. Pokazany sklep spoza gotowych
   *  wersji (ponowienie bramki publikacji, sklep na innej domenie) dostaje obok swoje zatwierdzenie publikacji, jak dotąd. sale —
   *  „Włączam sprzedaż…” zaznaczone w kroku „Publikacja”. true — okno potwierdzone i publikacja wysłana. */
  const publishStore = async (onDone: () => Promise<unknown>, o: { shown?: { id: string; market_id?: string }; sale?: boolean } = {}) => {
    const ready = data?.publishable ?? [], has = (id: string | null) => ready.some((p) => p.build_id === id);
    const own = o.shown && !has(o.shown.id) ? { id: o.shown.id, market: o.shown.market_id ?? "pl-PL" } : null;
    const now = [...new Set([...(own ? [own.market] : []), ...ready.map((p) => p.market_id)])];
    const later = (data?.versions ?? []).filter((v) => !v.live && !has(v.build_id) && v.build_id !== own?.id && !["refused", "unsupported", "none", "blocked"].includes(v.state)).map((v) => v.market_id);
    if (!(await askConfirm(publishConfirm(now, later, o.sale)))) return false;
    setPublishing(true); setNotice(null);
    const done: string[] = [], panel = o.shown?.id;
    try {
      if (own) { await call({ action: "publish_approve", build_id: own.id, product_id: productId }); done.push(own.market); }
      const d = await api<{ result?: { published?: string[]; waiting?: string[]; refused?: string[] } }>(`/api/products/${encodeURIComponent(productId)}/finale`, { action: "publish" });
      const out = publishResultText({ ...d?.result, published: [...new Set([...done, ...(d?.result?.published ?? [])])] }, finaleOf(d)?.publish.problems ?? []);
      setNotice({ tone: out.bad ? "bad" : "ok", text: out.text, panel });
    } catch (e) { setNotice({ tone: "bad", text: [done.length ? `Publikujemy: ${names(done)}.` : "", errorText(e)].filter(Boolean).join(" "), panel }); }
    try { await onDone(); await reload(); } finally { setPublishing(false); }
    return true;
  };
  const revoke = async () => {
    if (!(await askConfirm(revokeConfirm))) return;
    try { await api(`/api/products/${encodeURIComponent(productId)}/finale`, { action: "publish_revoke" }); setNotice(null); } catch (e) { setNotice({ tone: "bad", text: errorText(e) }); }
    await reload();
  };
  return { data, error, reload, publishing, notice, publishStore, revoke };
}

/** „Opublikuj” pod listą wersji, gdy pokazany sklep nie czeka na publikację — to samo działanie co w kroku „Publikacja”. */
export function PublishStore({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return <Button size="sm" disabled={busy} onClick={onClick}>{busy ? "Publikowanie…" : "Opublikuj"}</Button>;
}

/** Lista wersji krajów (flaga, stan, adres, powód) i „Opublikuj”, gdy pokazany sklep nie czeka na publikację, a inne wersje tak. */
export function StoreVersions({ view, error, notice, shownId, publishAll, onRevoke, onShow }: {
  view: StoreVersionsView | null; error?: string; notice?: PublishNotice | null; shownId?: string;
  /** „Opublikuj” (null, gdy stoi w kroku „Publikacja” pokazanego sklepu). */
  publishAll?: ReactNode; /** „Cofnij zgodę” przy aktywnej zgodzie. */ onRevoke?: () => void; onShow: (buildId: string) => void;
}) {
  const others = view?.source ? view.versions.filter((v) => !v.main) : [];
  if (!view || (!others.length && !(view.countries.length > 1 && !view.source))) return error ? <StatusNote tone="error" title={error} /> : null;
  return (
    <section className="sts-sale sts-versions" aria-label="Wersje krajów">
      <h3>Wersje krajów</h3>
      {error && <StatusNote tone="error" title={error} />}
      {!view.source ? <p className="sts-hint">{view.waiting} Kraje produktu: {view.countries.map((id) => `${flagText(id)} ${marketName(id)}`).join(", ")}.</p> : <>
        <ul className="sts-versions-list" aria-label="Wersje krajów">
          {view.versions.map((v) => (
            <li key={v.market_id} className="sts-version" data-state={v.state} aria-current={v.build_id && v.build_id === shownId ? "true" : undefined}>
              <span className="sts-version-main">
                {v.build_id ? <button type="button" className="sts-version-name" title="Pokaż w podglądzie" onClick={() => onShow(v.build_id!)}><MarketFlag market={{ id: v.market_id }} /><strong>{marketName(v.market_id)}</strong></button>
                  : <span className="sts-version-name"><MarketFlag market={{ id: v.market_id }} /><strong>{marketName(v.market_id)}</strong></span>}
                {v.url && <small>{v.main ? "sklep główny · " : ""}{v.live ? <a href={v.url} target="_blank" rel="noreferrer">{address(v.url)}</a> : address(v.url)}</small>}
                {v.reason && <small className="sts-version-reason" title={v.reason}>{v.reason}</small>}
              </span>
              <span className="sts-state" data-tone={tone(v.state)}>{LABELS[v.state]}{v.live && v.state !== "live" ? " · live" : ""}</span>
            </li>
          ))}
        </ul>
        {view.waiting && others.length > 0 ? <p className="sts-hint">{view.waiting} Wersje krajów ruszą potem same.</p>
          : others.some((v) => v.state === "pending") ? <p className="sts-hint">Sklep główny jest gotowy — serwer zleca wersje krajów (do minuty). Każda przechodzi zakup testowy i odbiór{view.consent ? " i publikuje się sama" : ""}.</p> : null}
        {view.consent && <p className="sts-hint">Publikuje się samo: wersje po odbiorze. {onRevoke && <button type="button" className="inline-action" onClick={onRevoke}>Cofnij zgodę</button>}</p>}
        {publishAll && <div className="sts-actions">{publishAll}</div>}
        {notice && <p className="sts-hint" role={notice.tone === "bad" ? "alert" : "status"}>{notice.text}</p>}
      </>}
    </section>
  );
}
