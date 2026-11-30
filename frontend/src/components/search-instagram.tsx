// Instagram w „Szukaj z AI”: stan konta i przeglądarki w „Źródłach”, liczniki sesji nad wynikami,
// dowody pod wierszem produktu i ocena operatora — osobno produktu i profilu. Ustawienia sesji (strumień, czas, cel) są domyślne.
import { useState } from "react";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { StatusNote } from "./common";
import { api, date, errorText, number, safeUrl } from "../lib/api";
import type { InstagramDetail, InstagramStatus, Product } from "../lib/types";

export type InstagramChoice = { stream: "feed" | "reels"; minutes: number; target: number };
export const STREAMS: { key: InstagramChoice["stream"]; label: string }[] = [
  { key: "feed", label: "Dla Ciebie" },
  { key: "reels", label: "Reels" },
];

/** Stan konta: maszyna z Chrome i ostatnie sprawdzenie logowania. Logowanie robi człowiek w Chrome maszyny. */
export function InstagramAccount({ status, onChanged }: { status: InstagramStatus | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!status) return <p className="side-text">Sprawdzanie konta Instagram…</p>;
  const check = async () => {
    setBusy(true); setError("");
    try { await api("/api/search/instagram/check", {}); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const login = status.login;
  const state = !status.worker.online ? "offline" : status.checking ? "checking" : login?.state === "blocked" ? "login" : login?.state === "ok" ? "ok" : "unknown";
  const label = {
    offline: "Czeka na przeglądarkę",
    checking: "Sprawdzanie logowania…",
    login: login?.blocker === "wrong_account" ? `Zalogowane inne konto${login.username ? ` (@${login.username})` : ""}` : "Wymaga zalogowania",
    ok: `Zalogowane${login?.username ? ` jako @${login.username}` : ""}`,
    unknown: "Logowanie niesprawdzone",
  }[state];
  return (
    <div className="ig-account" data-state={state}>
      <div className="ig-account-line">
        <span className="ig-dot" aria-hidden />
        <div className="min-w-0">
          <strong>@{status.account}</strong>
          <small>{label}{login?.checked_at && state !== "checking" ? ` · ${date(login.checked_at)}` : ""}</small>
        </div>
        <button type="button" className="inline-action" disabled={busy || status.checking || !status.worker.online} onClick={() => void check()}>
          {busy || status.checking ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sprawdź
        </button>
      </div>
      {state === "offline" && <p className="side-text">Maszyna {status.worker.id} z Chrome jest niedostępna. Sesja poczeka, aż wróci.</p>}
      {state === "login" && <p className="side-text">Samym kontem Instagram, bez łączenia z Facebookiem · <a className="inline-action" href="#/login/instagram">Zaloguj</a></p>}
      {error && <p className="side-text text-destructive">{error}</p>}
    </div>
  );
}

// Bieżący krok pokazuje nagłówek sesji; tu tylko stany, które wymagają uwagi.
const PHASES: Record<string, { tone: "warning" | "error"; title: string }> = {
  waiting_browser: { tone: "warning", title: "Instagram: czeka na przeglądarkę" },
  login_required: { tone: "error", title: "Instagram wymaga zalogowania" },
};
/** Faktyczny postęp sesji: przejrzane, pominięte, profile, nowe produkty i powtórki; interakcje osobno. */
export function InstagramProgress({ detail }: { detail: InstagramDetail }) {
  const c = detail.counters;
  const phase = PHASES[detail.phase];
  const tiles: [string, number | string][] = [
    ["Przejrzano", c.viewed], ["Pominięto", c.skipped], ["Profile", c.profiles],
    ["Nowe produkty", `${c.saved} z ${detail.settings.target}`], ["Powtórki", c.duplicates],
  ];
  return (
    <section className="ig-progress" aria-label="Postęp Instagrama">
      {phase && <StatusNote tone={phase.tone} title={phase.title}>
        {detail.phase === "login_required" ? <>Konto @{detail.settings.account} · <a className="inline-action" href="#/login/instagram">Zaloguj</a>, potem „Wznów wyszukiwanie”.</>
          : detail.phase === "waiting_browser" ? "Sesja ruszy, gdy maszyna z Chrome będzie wolna." : undefined}
      </StatusNote>}
      <dl className="ig-counters">
        {tiles.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{typeof value === "number" ? number(value, 0) : value}</dd></div>)}
      </dl>
      <p className="ig-interactions">
        <span>Polubienia <b>{c.likes}</b></span><span>Obserwowania <b>{c.follows}</b></span><span>„Nie interesuje mnie” <b>{c.not_interested}</b></span>
        <span className="ig-meta">@{detail.settings.account} · {STREAMS.find((s) => s.key === detail.settings.stream)?.label ?? detail.settings.stream} · {detail.settings.minutes} min</span>
      </p>
      {detail.summary && <p className="side-text">{detail.summary}</p>}
      {!!detail.limitations.length && <details className="more-options"><summary>Ograniczenia ({detail.limitations.length})</summary>
        <ul className="ig-list">{detail.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
    </section>
  );
}

const compact = (value: number) => value >= 1_000_000 ? `${number(value / 1_000_000, 1)} mln` : value >= 10_000 ? `${number(value / 1000, 0)} tys.` : number(value, 0);
// Brak odczytu to „brak danych”, nigdy zero.
const stat = (value: number | null | undefined, unit: string) => value == null ? `${unit} — brak danych` : `${compact(value)} ${unit}`;
const day = (value?: string | null) => {
  const d = value && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(`${value.slice(0, 10)}T12:00:00`) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("pl-PL", { day: "numeric", month: "short", year: "numeric" }) : value || "data — brak danych";
};
/** Dowody z Instagrama przy karcie produktu: jedno zdanie, filmy z datami i liczbami (brak odczytu ≠ zero), zastrzeżenia. */
export function InstagramEvidence({ product }: { product: Product }) {
  const ev = (product.ad as any) ?? {};
  const ig = ev.instagram ?? {};
  const source = ev.instagram_source ?? {};
  const materials: any[] = Array.isArray(ig.materials) ? ig.materials : [];
  const store = safeUrl(ig.store?.url);
  return (
    <div className="ig-evidence">
      {ig.summary && <p className="ig-summary">{ig.summary}</p>}
      <div className="ig-links">
        {safeUrl(source.profile_url) && <a href={source.profile_url} target="_blank" rel="noreferrer">Otwórz Instagram @{source.handle} <ExternalLink size={12} aria-hidden /></a>}
        {store && <a href={store} target="_blank" rel="noreferrer">{ig.store?.confirmed ? "Sklep" : "Sklep (niepotwierdzony)"} <ExternalLink size={12} aria-hidden /></a>}
        {ig.price?.amount ? <span>{number(ig.price.amount)} {ig.price.currency ?? ""}</span> : <span className="ig-muted">cena: brak danych</span>}
        {ig.gift?.potential && <span>na prezent</span>}
      </div>
      {!!materials.length && <ul className="ig-materials">
        {materials.slice(0, 3).map((m) => <li key={m.url}>
          <a href={m.url} target="_blank" rel="noreferrer" title="Otwórz film na Instagramie">{day(m.published_at)}</a>
          <span>{stat(m.views, "wyśw.")} · {stat(m.likes, "polub.")} · {stat(m.comments, "kom.")}</span>
        </li>)}
        {materials.length > 3 && <li className="ig-muted">+{materials.length - 3} kolejnych filmów</li>}
      </ul>}
      {!!ig.variants?.length && <p className="ig-muted">Warianty: {ig.variants.join(", ")}</p>}
      {!!ig.caveats?.length && <details className="more-options ig-caveats"><summary>Zastrzeżenia ({ig.caveats.length})</summary>
        <ul className="ig-list">{ig.caveats.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul>
        {ig.response && <p className="side-text">Odzew: {ig.response}</p>}</details>}
    </div>
  );
}

export const VERDICTS: { key: string; label: string }[] = [
  { key: "good_direction", label: "Trafny kierunek" },
  { key: "weak_results", label: "Za słabe wyniki" },
  { key: "common", label: "Pospolity produkt" },
  { key: "no_wow", label: "Brak wow" },
  { key: "bad_profile", label: "Zły profil" },
  { key: "other", label: "Własna uwaga" },
];
/** Ocena operatora: produkt i profil osobno; trafia jako przykład do kolejnych sesji. Usunięcie z powodem to „Archiwum”. */
export function ProductReview({ product, onChanged }: { product: Product; onChanged?: () => void }) {
  const reviews = product.reviews ?? {};
  const [scope, setScope] = useState<"product" | "profile" | null>(null);
  const [verdict, setVerdict] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = (key?: string) => VERDICTS.find((v) => v.key === key)?.label;
  const save = async () => {
    if (!scope || !verdict) return;
    setBusy(true); setError("");
    try { await api(`/api/products/${product.id}/review`, { scope, verdict, note }); setScope(null); setVerdict(""); setNote(""); onChanged?.(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="product-review">
      <div className="product-review-line">
        {(["product", "profile"] as const).map((s) => <button key={s} type="button" className="review-chip" aria-pressed={scope === s} data-verdict={reviews[s]?.verdict}
          onClick={() => { setScope(scope === s ? null : s); setVerdict(""); setNote(""); }}>
          {s === "product" ? "Produkt" : "Profil"}: {label(reviews[s]?.verdict) ?? "oceń"}
        </button>)}
      </div>
      {scope && <div className="product-review-form">
        <div className="review-options" role="group" aria-label={scope === "product" ? "Ocena produktu" : "Ocena profilu"}>
          {VERDICTS.filter((v) => scope === "profile" ? v.key !== "common" && v.key !== "no_wow" : v.key !== "bad_profile").map((v) =>
            <button key={v.key} type="button" aria-pressed={verdict === v.key} onClick={() => setVerdict(v.key)}>{v.label}</button>)}
        </div>
        {verdict && <input className="text-input" value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} placeholder={verdict === "other" ? "Co nie pasuje?" : "Uwaga (opcjonalnie)"} />}
        <div className="flex gap-2">
          <button type="button" className="inline-action" disabled={busy || !verdict || verdict === "other" && !note.trim()} onClick={() => void save()}>{busy ? "Zapisywanie…" : "Zapisz ocenę"}</button>
          <button type="button" className="inline-action" onClick={() => setScope(null)}>Anuluj</button>
        </div>
        {error && <p className="side-text text-destructive">{error}</p>}
      </div>}
    </div>
  );
}
