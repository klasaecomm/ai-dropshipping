import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./ui/button";
import { MarketFlag } from "./common";
import { api, errorText } from "../lib/api";
import { askConfirm } from "../lib/confirm";
import { marketName } from "../lib/market";
import { usePolling } from "../lib/poll";
import { BUDGET_MAX, BUDGET_MIN, CAMPAIGN_GOING, CAMPAIGN_MISSING_LABEL, MISSING_LABEL, budgetSum, budgetValid, finaleOf, mediaLabel, mediaOf, money, names, publishConfirm, publishResultText, revokeConfirm, toMinor, type FinaleView, type Media, stoppedNow } from "../lib/finale";

// Finał produktu: dwie decyzje
// człowieka, każda z jedną linią stanu i krótkimi brakami. Reszta dzieje się sama (backend/product-finale.ts): wersje krajów publikują
// się po zgodzie, kampanie krajów powstają wstrzymane. Osadzany w „Kraje produktu” i na stronie kampanii.
type Result = FinaleView & { result?: any };
const path = (productId: string) => `/api/products/${encodeURIComponent(productId)}/finale`;

/** Odczyt finału poza listą krajów (strona kampanii): co 5 s, gdy kampania się tworzy, inaczej co 30 s. null = brak odczytu. */
export function useFinale(productId: string) {
  const [view, setView] = useState<FinaleView | null>(null), [failed, setFailed] = useState(false);
  const current = useRef(productId);
  current.current = productId;
  useEffect(() => { setView(null); setFailed(false); }, [productId]);
  const load = useCallback(async () => {
    if (!productId) return;
    try { const d = finaleOf(await api(path(productId))); if (current.current !== productId) return; setView((p) => (p === d ? p : d)); setFailed(!d); }
    catch { if (current.current === productId) setFailed(true); }
  }, [productId]);
  // Kreacja dokładana do kampanii (serduszko przy kampanii, która już jest) — odśwież szybko, aż dojdzie.
  const going = !!view?.campaign.markets.some((m) => CAMPAIGN_GOING.includes(m.state) || m.additions?.some((a) => a.state === "waiting"));
  usePolling(load, productId ? (going ? 5000 : 30000) : null, productId);
  return { view, failed, reload: load, set: setView };
}

type Budgets = Partial<Record<Media, number>>;
type Paused = FinaleView["campaign"]["paused"][number];
/** Kwota w polu budżetu: „50”, „37,50”. */
const amount = (minor: number) => String(minor / 100).replace(".", ",");
/** Symbol waluty konta do pola budżetu („zł”, „€”). */
const unit = (currency: string) => { try { return new Intl.NumberFormat("pl-PL", { style: "currency", currency }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency; } catch { return currency; } };

/**
 * „Uruchom kampanię”: sam przycisk, bez osobnych „Budżety” (budżety są w oknie startu). Okno potwierdzenia wygląda jak każde inne (lib/confirm.ts), a zamiast
 * suchej listy ma kraje z budżetem dziennym do poprawy na miejscu i sumę liczoną na żywo; „Uruchom” startuje z tymi kwotami.
 */
export function useLaunch(productId: string, view: FinaleView | null, onDone: (d: Result) => unknown, onStart?: () => void) {
  const paused = view?.campaign.paused ?? [], currency = view?.campaign.currency ?? "PLN";
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const key = paused.map((p) => p.id).join();
  useEffect(() => { setOpen(false); }, [key]);
  const start = async (list: { market_id: string; budgets: Budgets }[], afterPromo = false) => {
    setOpen(false);
    if (!list.length || busy) return;
    setBusy(true); setError(""); setNotice(""); onStart?.();
    try {
      const d = await api<Result>(path(productId), { action: "launch", market_ids: list.map((p) => p.market_id), budgets: Object.fromEntries(list.map((p) => [p.market_id, p.budgets])), ...(afterPromo ? { after_promo: true } : {}) });
      // Start to zlecenie: część krajów rusza od razu, reszta uruchamia się sama po kolei (przerwy Meta) — to nie błąd.
      const rows: { market_id: string; started: boolean; queued?: boolean; at?: string | null; error: string | null }[] = Array.isArray(d?.result) ? d.result : [];
      const ok = rows.filter((r) => r.started).map((r) => r.market_id), queued = rows.filter((r) => !r.started && r.queued), bad = rows.filter((r) => !r.started && !r.queued);
      const at = queued.map((r) => r.at).filter((v): v is string => !!v).sort().pop();
      const parts = [ok.length && `Uruchomiono: ${names(ok)}.`, queued.length && (afterPromo ? `Ruszy samo, gdy w sklepie wejdzie przecena: ${names(queued.map((r) => r.market_id))}${at ? ` (ok. ${when(at)})` : ""}.` : `Uruchamia się samo: ${names(queued.map((r) => r.market_id))}${at ? ` (ok. ${when(at)})` : ""} — Meta przepuszcza ograniczoną liczbę zmian naraz.`)].filter(Boolean);
      if (parts.length) setNotice(parts.join(" "));
      if (bad.length) setError(bad.map((r) => r.error).join(" · "));
      await onDone(d);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const some = !!view?.campaign.markets.some((m) => m.state === "started");
  const button = <>
    <Button size="sm" disabled={!paused.length || busy} aria-haspopup="dialog" onClick={() => setOpen(true)}>{busy ? "Uruchamianie…" : some && paused.length ? `Uruchom kampanię · ${names(paused.map((p) => p.market_id))}` : "Uruchom kampanię"}</Button>
    {open && paused.length > 0 && <LaunchConfirm paused={paused} currency={currency} onCancel={() => setOpen(false)} onConfirm={(list, afterPromo) => void start(list, afterPromo)} />}
  </>;
  return { button, error, notice, clear: () => { setError(""); setNotice(""); } };
}

/** Dzień i godzina startu („13.11, 12:27”), dziś — sama godzina. */
const when = (iso: string) => { const d = new Date(iso), today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString("pl-PL", today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); };
/** Okno startu: tytuł z krajami, jedno zdanie skutku, kraje z budżetem dziennym (pole z walutą), suma i „Uruchom”. Esc i „Anuluj” zamykają. */
function LaunchConfirm({ paused, currency, onCancel, onConfirm }: { paused: Paused[]; currency: string; onCancel: () => void;
  onConfirm: (list: { market_id: string; budgets: Budgets }[], afterPromo: boolean) => void }) {
  const id = useId(), box = useRef<HTMLFormElement>(null), cancel = useRef(onCancel);
  cancel.current = onCancel;
  const [draft, setDraft] = useState<Record<string, Partial<Record<Media, string>>>>(() =>
    Object.fromEntries(paused.map((p) => [p.market_id, Object.fromEntries(mediaOf(p.budgets).map((m) => [m, amount(p.budgets[m]!)]))])));
  const list = paused.map((p) => ({ market_id: p.market_id, budgets: Object.fromEntries(mediaOf(p.budgets).map((m) => [m, toMinor(draft[p.market_id]?.[m] ?? "")])) as Budgets }));
  const valid = list.every((p) => mediaOf(p.budgets).every((m) => budgetValid(p.budgets[m]!)));
  const total = list.reduce((n, p) => n + budgetSum(p.budgets), 0), sign = unit(currency);
  // „Uruchom, gdy ruszy przecena”: kraje, których sklep jest jeszcze w fazie
  // startowej, ruszają same kilka minut po włączeniu przeceny; pozostałe — od razu. Domyślnie wyłączone.
  const [afterPromo, setAfterPromo] = useState(false), waiting = paused.filter((p) => p.promo_at);
  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById("root"), wasInert = root?.hasAttribute("inert") ?? false;
    if (root && !wasInert) root.setAttribute("inert", "");
    (box.current?.querySelector<HTMLElement>("input") ?? box.current)?.focus();
    const key = (e: KeyboardEvent) => {
      if (!box.current) return;
      if (e.key === "Escape") { e.preventDefault(); cancel.current(); return; }
      if (e.key !== "Tab") return;
      // Fokus zostaje w oknie: Tab i Shift+Tab krążą po polach i przyciskach.
      const items = [...box.current.querySelectorAll<HTMLElement>("input:not([disabled]), button:not([disabled])")];
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at === -1 || at === items.length - 1 ? 0 : at + 1);
      e.preventDefault(); items[next].focus();
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (root && !wasInert) root.removeAttribute("inert");
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, []);
  const title = `Uruchomić kampanię: ${names(paused.map((p) => p.market_id))}?`;
  return createPortal(
    <div className="app-confirm" onMouseDown={(e) => { if (e.target === e.currentTarget) cancel.current(); }}>
      <form ref={box} className="app-confirm-box launch-confirm" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`} tabIndex={-1} noValidate
        onSubmit={(e) => { e.preventDefault(); if (valid) onConfirm(list, afterPromo); }}>
        <h2 className="app-confirm-title" id={`${id}-title`}>{title}</h2>
        <p id={`${id}-body`}>Meta zacznie wydawać budżet po przeglądzie reklam.</p>
        <div className="launch-budgets" role="group" aria-label="Budżet dzienny krajów">
          <div className="launch-budgets-head" aria-hidden><span>Kraj</span><span>Budżet dzienny</span></div>
          {paused.map((p) => {
            const media = mediaOf(p.budgets);
            return <div key={p.id} className="launch-budget">
              <span className="launch-budget-market"><MarketFlag market={{ id: p.market_id }} />{marketName(p.market_id)}</span>
              <span className="launch-budget-fields">{media.map((m) => {
                const text = draft[p.market_id]?.[m] ?? "", bad = !budgetValid(toMinor(text));
                return <label key={m} className="launch-budget-field">
                  {media.length > 1 && <small>{mediaLabel(m)}</small>}
                  <span className="launch-budget-input" data-invalid={bad || undefined}>
                    <input inputMode="decimal" autoComplete="off" value={text} aria-invalid={bad}
                      aria-label={`${marketName(p.market_id)}${media.length > 1 ? ` · ${mediaLabel(m)}` : ""}: budżet dzienny (${currency})`}
                      onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...d, [p.market_id]: { ...d[p.market_id], [m]: v } })); }} />
                    <span aria-hidden>{sign}</span>
                  </span>
                </label>;
              })}</span>
            </div>;
          })}
          <div className="launch-budget launch-budget-total"><span>Razem</span><strong>{valid ? `${money(total, currency)} dziennie` : "—"}</strong></div>
        </div>
        {waiting.length > 0 && <label className="launch-promo">
          <input type="checkbox" checked={afterPromo} onChange={(e) => setAfterPromo(e.target.checked)} />
          <span>Uruchom, gdy w sklepie ruszy przecena<small>{waiting.map((p) => `${marketName(p.market_id)} od ${when(p.promo_at!)}`).join(" · ")}{waiting.length < paused.length ? " · pozostałe od razu" : ""}</small></span>
        </label>}
        {valid ? <p className="launch-confirm-note">Nowe kraje powstaną wstrzymane — uruchomisz je osobno.</p>
          : <p className="launch-confirm-note" data-tone="bad" role="alert">Budżet dzienny od {money(BUDGET_MIN, currency)} do {money(BUDGET_MAX, currency)}.</p>}
        <div className="app-confirm-actions">
          <button type="button" className="app-confirm-no" onClick={() => cancel.current()}>Anuluj</button>
          <button type="submit" className="app-confirm-yes" disabled={!valid}>Uruchom</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/** Blok „Finał”: „Opublikuj” (to samo jedno działanie co w kreatorze sklepu) i „Uruchom kampanię”, każdy z jedną linią stanu i brakami. */
export function ProductFinale({ productId, view, onChanged }: { productId: string; view: FinaleView | null; onChanged: (d?: Result) => unknown }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const launch = useLaunch(productId, view, onChanged, () => { setError(""); setNotice(""); });
  if (!view) return null;
  const p = view.publish, c = view.campaign, currency = c.currency ?? "PLN";
  const post = async (body: Record<string, unknown>, done: (d: Result) => string | { text: string; bad: boolean }) => {
    setBusy(true); setError(""); setNotice(""); launch.clear();
    try { const d = await api<Result>(path(productId), body); const out = done(d); if (typeof out !== "string" && out.bad) setError(out.text); else setNotice(typeof out === "string" ? out : out.text); await onChanged(d); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const nowIds = p.now.map((x) => x.market_id);
  const publish = async () => {
    if (busy || !(await askConfirm(publishConfirm(nowIds, p.later)))) return;
    // Prawdziwy skutek: co się opublikowało, co ponowi się samo i co odmówiło — bez „opublikują się same” po porażce.
    await post({ action: "publish" }, (d) => publishResultText(d.result, finaleOf(d)?.publish.problems ?? []));
  };
  const revoke = async () => { if (!busy && (await askConfirm(revokeConfirm))) await post({ action: "publish_revoke" }, () => "Zgoda cofnięta."); };

  const storeLine = p.consent ? `Publikuje się samo${p.live.length ? ` · live: ${names(p.live)}` : ""}`
    : p.can ? (nowIds.length ? `Gotowe: ${names(nowIds)}` : p.live.length ? `Live: ${names(p.live)}` : "Sklep główny opublikuje się po odbiorze") + (p.later.length ? ` · potem same: ${names(p.later)}` : "")
    : "Brakuje:";
  const by = (s: string) => c.markets.filter((m) => m.state === s).map((m) => m.market_id);
  // „Działa” tylko faktycznie działające; uruchomione, które teraz stoją (automat, pauza, odrzucone) — „nie działa” z powodem.
  const halted = c.markets.filter(stoppedNow), started = c.markets.filter((m) => m.state === "started" && !stoppedNow(m)).map((m) => m.market_id);
  const paused = c.paused.map((x) => x.market_id), starting = by("starting"), making = [...by("creating"), ...by("settling"), ...by("pending")];
  const sum = c.paused.reduce((n, x) => n + budgetSum(x.budgets), 0);
  const parts = [started.length && `działa: ${names(started)}`, halted.length && `nie działa: ${halted.map((m) => `${names([m.market_id])} (${m.delivery!.label.toLowerCase()})`).join(", ")}`, starting.length && `uruchamia się: ${names(starting)}`, paused.length && `wstrzymane: ${names(paused)} · ${money(sum, currency)} dziennie`, making.length && `powstaje sama: ${names(making)}`].filter(Boolean) as string[];
  const campaignLine = parts.length ? parts.join(" · ").replace(/^./, (s) => s.toUpperCase()) : c.missing.length ? "Brakuje:" : "Powstanie sama, wstrzymana";
  const campaignMissing = c.missing.map((k) => k === "creatives" ? `${CAMPAIGN_MISSING_LABEL.creatives}: ${names(by("creatives"))}` : CAMPAIGN_MISSING_LABEL[k]);
  const chips = (list: string[]) => list.length ? <span className="product-finale-missing">{list.map((t) => <span key={t} className="review-chip">{t}</span>)}</span> : null;
  return (
    <section className="product-finale" aria-label="Finał">
      <div className="product-finale-row">
        <span className="product-finale-text"><strong>Sklep</strong><small>{storeLine}</small>{!p.consent && !p.can && chips(p.missing.map((k) => MISSING_LABEL[k]))}</span>
        <span className="product-finale-actions">{p.consent ? <button type="button" className="inline-action" disabled={busy} onClick={() => void revoke()}>Cofnij zgodę</button>
          : <Button size="sm" disabled={!p.can || busy} onClick={() => void publish()}>{busy ? "Publikowanie…" : "Opublikuj"}</Button>}</span>
      </div>
      <div className="product-finale-row">
        <span className="product-finale-text"><strong>Kampania</strong><small>{campaignLine}</small>{chips(campaignMissing)}</span>
        <span className="product-finale-actions">{launch.button}</span>
      </div>
      {(error || launch.error || notice || launch.notice) && <p className={error || launch.error ? "product-markets-error" : "product-markets-notice"} role={error || launch.error ? "alert" : "status"}>{error || launch.error || notice || launch.notice}</p>}
    </section>
  );
}
