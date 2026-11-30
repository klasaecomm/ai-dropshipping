import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, Bot, Loader2, Plus, Settings2, X } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { StatusNote } from "./common";
import { budgetValid, toMinor } from "./campaign-launch";
import { api, date, errorText, thumbUrl } from "../lib/api";
import { money, type AdSetAppend, type AppCampaign, type AutostopDecision, type AutostopOverride, type AutostopRules, type CampaignApp, type LaunchOptions } from "../lib/commerce";

// Kampanie z panelu: automat wyłączania zestawów (tylko pauza; progi kampanii i zestawu, dziennik decyzji)
// oraz nowy zestaw w istniejącej kampanii — wybór kreacji produktu z rynku kampanii, budżet i potwierdzenie jak przy starcie.
// Nowy zestaw domyślnie wstrzymany („Uruchom zestaw od razu” odznaczone); kampania z nieudanego startu ma notę i automat.
// Stan automatu jako oznaczenie, progi jako dwie linie z kwotami, akcje i link do panelu produktu w nagłówku bloku.
// Bez noty „Nieudany start” — start z kampanią w Meta serwer dokańcza sam; nota tylko,
// gdy po 3 próbach czegoś brakuje (launch.issue): jeden konkretny powód i „Wznów”.
export function effectiveRules(defaults: AutostopRules, ...layers: AutostopOverride[]): AutostopRules {
  const out = { ...defaults } as Record<string, unknown>;
  for (const layer of layers) for (const [k, v] of Object.entries(layer ?? {})) if (v != null && k in out) out[k] = v;
  return out as AutostopRules;
}
const x = (v: number) => `${String(Math.round(v * 100) / 100).replace(".", ",")}×`;
const roas = (v: number) => v.toFixed(2).replace(".", ",");
const num = (t: string) => Number(t.trim().replace(",", "."));
/** Krótki stan automatu przy zestawie (null = nic do pokazania). */
export function adSetAutomat(app: AppCampaign | undefined, adSetId: string) {
  const state = app?.adSets[adSetId], last = app?.decisions.find((d) => d.adSetId === adSetId && d.action !== "skip");
  if (state?.pausedAt && last?.action === "pause" && last.result === "paused") return `automat wstrzymał ${date(last.at)}`;
  if (last?.action === "reset" && state?.windowFrom) return `automat liczy od ${date(state.windowFrom)}`;
  if (last?.result === "dry_run") return "automat (próba) wstrzymałby";
  if (state?.override) return "własne progi automatu";
  return null;
}
const DECISION: Record<string, string> = { "pause:paused": "Wstrzymany", "pause:dry_run": "Próba — wstrzymałby", "pause:failed": "Nie udało się wstrzymać", "reset:noted": "Liczy od nowa", "skip:noted": "Uwaga" };
const tone = (d: AutostopDecision) => (d.result === "failed" ? "bad" : d.action === "pause" ? "warn" : "info");

/** Progi słowami jak w tabeli: „Bez zakupu → pauza po 604,99 zł (1× ceny)”, „ROAS poniżej 1,68 → pauza po … (3× ceny)”. */
function RulesFacts({ rules: r, app }: { rules: AutostopRules; app: AppCampaign }) {
  const b = app.basis, amount = (k: number) => (b?.price != null && b.currency ? money(Math.round(b.price * k), b.currency) : `${x(k)} ceny`);
  const share = (k: number) => (b?.price != null && b.currency ? ` (${x(k)} ceny)` : "");
  const min = r.minRoas ?? b?.breakevenRoas ?? null;
  const floor = min != null ? `ROAS poniżej ${roas(min)}${r.minRoas == null ? " — próg opłacalności" : ""}` : b?.loss ? "Cena nie pokrywa kosztów" : "ROAS — brak progu opłacalności";
  return <dl className="automat-rules">
    <div><dt>Bez zakupu</dt><dd>pauza po wydaniu {amount(r.noSaleSpendX)}<small>{share(r.noSaleSpendX)}</small></dd></div>
    <div><dt>{floor}</dt><dd>pauza po wydaniu {amount(r.roasCheckSpendX)}<small>{share(r.roasCheckSpendX)}</small></dd></div>
  </dl>;
}

export function AutomatPanel({ app, autostop, campaignId, adSetName, onReload, productHref }: { app: AppCampaign; autostop: CampaignApp["autostop"]; campaignId: string;
  adSetName: (id: string) => string; onReload: () => void; productHref?: string }) {
  const [editing, setEditing] = useState(false), [adding, setAdding] = useState(false), [resuming, setResuming] = useState(false), [resumeError, setResumeError] = useState("");
  const mode = autostop?.mode ?? "on", rules = autostop ? effectiveRules(autostop.defaults, app.override) : null;
  const open = app.appends.filter((a) => a.status !== "completed"), failed = app.launch?.status === "failed", issue = failed ? app.launch?.issue : null;
  const resume = async () => {
    setResuming(true); setResumeError("");
    try { await api("/api/meta/launch/complete", { launchId: app.launchId }); onReload(); } catch (e) { setResumeError(errorText(e)); } finally { setResuming(false); }
  };
  const state = mode === "off" ? "wyłączony na serwerze" : !rules?.enabled ? "wyłączony dla tej kampanii" : mode === "dry" ? "próba — tylko zapisuje decyzje" : "włączony";
  return <div className="automat-panel">
    {issue && <StatusNote tone="warning" title="Kampania niepełna" details={resumeError || undefined}
      actions={<button type="button" className="inline-action" disabled={resuming} onClick={() => void resume()}>Wznów</button>}>{issue}</StatusNote>}
    <div className="automat-head">
      <span className="automat-title"><Bot size={14} aria-hidden /><strong>Automat wyłączania</strong><span className="cell-tag" data-tone={state === "włączony" ? "info" : undefined}>{state}</span></span>
      <span className="automat-actions">
        <button type="button" className="inline-action" aria-expanded={editing} onClick={() => setEditing((v) => !v)}><Settings2 size={13} aria-hidden /> Progi kampanii</button>
        {!failed && <button type="button" className="inline-action" aria-expanded={adding} onClick={() => setAdding((v) => !v)}><Plus size={13} aria-hidden /> Nowy zestaw</button>}
        {productHref && <a className="inline-action" href={productHref}>Panel produktu <ArrowUpRight size={13} aria-hidden /></a>}
      </span></div>
    {mode !== "off" && rules?.enabled && <RulesFacts rules={rules} app={app} />}
    {editing && autostop && <RulesForm scope="campaign" id={campaignId} campaignId={campaignId} inherited={autostop.defaults} override={app.override} app={app}
      onDone={() => { setEditing(false); onReload(); }} onCancel={() => setEditing(false)} />}
    {adding && <AppendAdSet app={app} onDone={onReload} onClose={() => setAdding(false)} />}
    {open.map((a) => <AppendResult key={a.id} append={a} onChanged={onReload} />)}
    {app.decisions.length > 0 && <div className="automat-decisions"><span className="field-label">Ostatnie decyzje</span>
      <ul className="automat-log" aria-label="Decyzje automatu">{app.decisions.slice(0, 6).map((d) =>
      <li key={d.id} data-tone={tone(d)}><span>{date(d.at)}</span><span><strong>{DECISION[`${d.action}:${d.result}`] ?? d.action}</strong> · {adSetName(d.adSetId)}: {d.reason}{d.error ? ` Błąd Meta: ${d.error}` : ""}</span></li>)}</ul></div>}
  </div>;
}

export function RulesForm({ scope, id, campaignId, inherited, override, app, onDone, onCancel }: { scope: "campaign" | "adset"; id: string; campaignId: string;
  inherited: AutostopRules; override: AutostopOverride | undefined; app: AppCampaign; onDone: () => void; onCancel: () => void }) {
  const eff = effectiveRules(inherited, override ?? null), comma = (v: number) => String(v).replace(".", ",");
  const [enabled, setEnabled] = useState(eff.enabled), [noSale, setNoSale] = useState(comma(eff.noSaleSpendX)), [check, setCheck] = useState(comma(eff.roasCheckSpendX));
  const [min, setMin] = useState(eff.minRoas != null ? comma(eff.minRoas) : ""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const valid = num(noSale) >= 0.2 && num(noSale) <= 20 && num(check) >= 0.5 && num(check) <= 50 && (!min.trim() || (num(min) >= 0.1 && num(min) <= 20));
  const save = async (clear = false) => {
    setBusy(true); setError("");
    try { await api("/api/meta/autostop/rules", clear ? { scope, id, campaignId, clear: true } : { scope, id, campaignId, enabled, noSaleSpendX: num(noSale), roasCheckSpendX: num(check), minRoas: min.trim() ? num(min) : null }); onDone(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (valid) void save(); };
  const be = app.basis?.breakevenRoas;
  return <form className="automat-form" aria-label={scope === "campaign" ? "Progi automatu kampanii" : "Progi automatu zestawu"} onSubmit={submit}>
    <label className="automat-check"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} /> Automat włączony dla {scope === "campaign" ? "kampanii" : "zestawu"}</label>
    <label className="order-field"><span className="field-label">Pauza bez zakupu po (× ceny)</span>
      <Input className="h-9 px-3 text-sm" inputMode="decimal" value={noSale} disabled={busy} onChange={(e) => setNoSale(e.target.value)} /></label>
    <label className="order-field"><span className="field-label">Sprawdzenie ROAS po (× ceny)</span>
      <Input className="h-9 px-3 text-sm" inputMode="decimal" value={check} disabled={busy} onChange={(e) => setCheck(e.target.value)} /></label>
    <label className="order-field"><span className="field-label">Minimalny ROAS · puste = próg opłacalności{be != null ? ` (${roas(be)})` : ""}</span>
      <Input className="h-9 px-3 text-sm" inputMode="decimal" value={min} disabled={busy} onChange={(e) => setMin(e.target.value)} /></label>
    <div className="automat-buttons">
      <Button size="sm" type="submit" disabled={!valid || busy}>{busy ? "Zapisywanie…" : "Zapisz progi"}</Button>
      {override && <button type="button" className="inline-action" disabled={busy} onClick={() => void save(true)}>{scope === "adset" ? "Jak w kampanii" : "Domyślne progi"}</button>}
      <button type="button" className="inline-action" disabled={busy} onClick={onCancel}>Anuluj</button>
    </div>
    <p className="side-text">Automat tylko wstrzymuje zestaw — nigdy go nie włącza i nie zmienia budżetu. Po ręcznym wznowieniu liczy od nowa.</p>
    {error && <StatusNote tone="error" title="Nie zapisano progów">{error}</StatusNote>}
  </form>;
}

/** Wynik dodania zestawu; nieznany (zgubiona odpowiedź Meta) można sprawdzić ponownie — bez drugiego zlecenia. */
function AppendResult({ append: a, onChanged }: { append: AdSetAppend; onChanged: (a: AdSetAppend) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const recheck = async () => {
    setBusy(true); setError("");
    try { const d = await api<{ append: AdSetAppend }>(`/api/meta/adsets/status?id=${a.id}`); onChanged(d.append); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (a.status === "completed") return <StatusNote tone="success" title="Zestaw dodany">{a.name}</StatusNote>;
  if (a.status === "partial") return <StatusNote tone="warning" title="Zestaw dodany, część reklam nie przeszła" details={a.failures.map((f) => `${f.name}: ${f.message}`).join("\n")}>{a.name}</StatusNote>;
  if (a.status === "failed") return <StatusNote tone="error" title="Meta nie utworzyła zestawu" details={a.error ?? undefined}>{a.name}</StatusNote>;
  return <StatusNote tone="warning" title={a.status === "creating" ? "Meta tworzy zestaw" : "Meta nie potwierdziła zestawu"} details={error || a.error || undefined}
    actions={<button type="button" className="inline-action" disabled={busy} onClick={() => void recheck()}>{busy ? "Sprawdzanie…" : "Sprawdź ponownie"}</button>}>
    {a.name} — nie zlecam drugi raz; sprawdzam, czy zestaw jest w kampanii.</StatusNote>;
}

export function AppendAdSet({ app, onDone, onClose }: { app: AppCampaign; onDone: () => void; onClose: () => void }) {
  const [options, setOptions] = useState<LaunchOptions | null>(null), [error, setError] = useState(""), [selected, setSelected] = useState<string[]>([]);
  const [budget, setBudget] = useState("50"), [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [result, setResult] = useState<AdSetAppend | null>(null);
  const [activate, setActivate] = useState(false);
  const intent = useRef<{ key: string; id: string } | null>(null);
  useEffect(() => {
    let alive = true;
    api<LaunchOptions>(`/api/meta/launch/options?productId=${app.productId}&market=${app.marketId}`).then((d) => { if (alive) setOptions(d); }).catch((e) => { if (alive) setError(errorText(e)); });
    return () => { alive = false; };
  }, [app.productId, app.marketId]);
  // Nowy zestaw też idzie ze Strony marki produktu — bez gotowej Strony przycisk jest zablokowany.
  const minor = toMinor(budget), currency = options?.account?.currency ?? "PLN", ok = budgetValid(minor) && selected.length > 0 && !busy && !!options?.adPage;
  const toggle = (id: string) => { setConfirm(false); setSelected((s) => (s.includes(id) ? s.filter((v) => v !== id) : s.length >= 10 ? s : [...s, id])); };
  const submit = async () => {
    if (!confirm) { setConfirm(true); return; }
    setBusy(true); setError("");
    const key = JSON.stringify([selected, minor, activate]);
    if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() };
    try { const d = await api<{ append: AdSetAppend }>("/api/meta/adsets", { launchId: app.launchId, assetIds: selected, dailyBudget: minor, activate, requestId: intent.current.id }); setResult(d.append); setConfirm(false); onDone(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <div className="append-panel">
    <div className="append-head"><strong>Nowy zestaw w tej kampanii</strong>
      <button type="button" className="icon-action" aria-label="Zamknij nowy zestaw" onClick={onClose}><X size={13} /></button></div>
    {!options && !error ? <p className="side-text"><Loader2 className="animate-spin inline" size={14} aria-hidden /> Wczytywanie kreacji…</p>
      : options && (options.creatives.length ? <div className="append-grid" role="group" aria-label="Kreacje nowego zestawu">{options.creatives.map((c) => {
        const on = selected.includes(c.assetId);
        return <button key={c.assetId} type="button" className="launch-card" aria-pressed={on} disabled={busy || !!result} onClick={() => toggle(c.assetId)} aria-label={`${on ? "Odznacz" : "Wybierz"}: ${c.label}`}>
          <span className="launch-media"><img src={thumbUrl(c.url, 320)} alt="" loading="lazy" decoding="async" /></span>
          <span className="launch-text"><small>{c.label}{c.media === "video" ? " · wideo" : ""}</small>{c.headline && <strong>{c.headline}</strong>}</span></button>;
      })}</div> : <p className="side-text">Brak gotowych kreacji tego produktu na rynek kampanii.</p>)}
    {!result && <div className="append-foot">
      <label className="order-field"><span className="field-label">Budżet dzienny zestawu ({currency})</span>
        <Input className="h-9 px-3 text-sm" inputMode="decimal" value={budget} disabled={busy} aria-invalid={!budgetValid(minor)} onChange={(e) => { setBudget(e.target.value); setConfirm(false); }} /></label>
      <Button size="sm" disabled={!ok} onClick={() => void submit()}>{busy ? "Tworzenie…" : confirm ? (activate ? `Potwierdź start · ${money(minor, currency)} dziennie` : "Potwierdź · dodaj wstrzymany") : `Dodaj zestaw${selected.length ? ` · ${selected.length}` : ""}`}</Button>
    </div>}
    {!result && <label className="automat-check"><input type="checkbox" checked={activate} disabled={busy} onChange={(e) => { setActivate(e.target.checked); setConfirm(false); }} /> Uruchom zestaw od razu</label>}
    {!result && <p className="side-text">{activate ? "Zestaw ruszy od razu i zacznie wydawać budżet po sprawdzeniu reklam przez Meta." : "Odznaczone: zestaw i jego reklamy powstaną wstrzymane. Uruchomisz je ▶ „Wznów” przy zestawie."}
      {` Kraj kampanii, zakup na pikselu, link sklepu z UTM zestawu${options?.adPage ? `, reklamy ze Strony „${options.adPage.name}”` : ""}.`}</p>}
    {options && !options.adPage && !result && <StatusNote tone="warning" title="Najpierw Strona marki">Reklamy idą tylko ze Strony marki produktu na Facebooku. Nowy zestaw dodasz, gdy Strona marki będzie gotowa (zakładka Kampania produktu).</StatusNote>}
    {result && <AppendResult append={result} onChanged={(a) => { setResult(a); onDone(); }} />}
    {error && <StatusNote tone="error" title="Nie udało się">{error}</StatusNote>}
  </div>;
}
