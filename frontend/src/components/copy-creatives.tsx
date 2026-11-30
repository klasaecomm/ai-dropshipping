import { useEffect, useState, type ReactNode } from "react";
import { Check, CirclePause, Download, FileX, Heart, Loader2 } from "lucide-react";
import { Fold, Panes } from "./common";
import { VideoTile } from "./competitor";
import { Button } from "./ui/button";
import { api, errorText, fileUrl, requestId, thumbUrl } from "../lib/api";
import { ForOtherProduct } from "./for-other-product";
import { currentMarketIds, startProblems } from "../lib/market";
import { confirmGeneration } from "../lib/generation";
import { ownJobSpec } from "./own-confirm";
import { Dialog } from "./dialog";

// Kopie reklam konkurencji jako NASZE kreacje:
// galeria jak „Własne” — na pierwszym planie nasza kreacja, jeden stan na kafelku, ulubione i pobranie; wzór konkurencji, uwagi AI,
// analiza i tekst do Meta dopiero na żądanie.
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const image = (id: unknown) => (typeof id === "string" ? fileUrl(`/api/assets/${id}`) : undefined);

const ANALYSIS: [string, string][] = [
  ["co_sie_dzieje", "Co się dzieje"],
  ["hook", "Hook"],
  ["obietnica", "Obietnica"],
  ["cta", "CTA"],
  ["kat", "Kąt"],
  ["dlaczego_dziala", "Dlaczego działa"],
];
const ASPECT_OK = ["4:5", "1:1", "9:16", "16:9"];

/**
 * Jedna lista kopii dla galerii i licznika: zapisane kopie etapu, filmy w toku
 * i wygenerowane, ale niedodane — ten sam film (zlecenie, plik albo reklama źródłowa) liczy się raz.
 */
export function copyItems(result: any, progress: any[] = [], recovered: any[] = []): any[] {
  const items = list(result?.creatives);
  const progressItemsBySource = new Map<string, any>();
  for (const entry of progress) {
    const item = entry?.item && typeof entry.item === "object" ? entry.item : entry;
    // Film powstaje tylko przy zleceniu w produkcji i pracującej sesji (backend copyJobWorking); zablokowane albo z zakończonej
    // sesji to film wstrzymany — także przy starszej odpowiedzi serwera z loading: true.
    const stopped = item?.stopped === true || entry?.status === "blocked" || (!!entry?.session?.status && !["queued", "running", "interrupted"].includes(entry.session.status));
    const loading = (entry?.loading === true || item?.loading === true) && !stopped;
    const assetId = item?.asset_id ?? entry?.output_asset_id ?? null;
    const normalized = { ...item, copy_video_progress: entry, asset_id: assetId, loading,
      ...(!assetId && !loading && stopped ? { stopped: true, blocker: item?.blocker ?? entry?.blocker ?? null } : {}) };
    const sourceKey = `${String(normalized.source_ad_id ?? "")}:${String(normalized.media_type ?? "")}`;
    const previous = progressItemsBySource.get(sourceKey);
    // Kilka przerwanych prób tej samej reklamy to jedna karta; gotowy plik wygrywa ze starszą próbą bez pliku.
    if (!previous || typeof normalized.asset_id === "string" || typeof previous.asset_id !== "string") progressItemsBySource.set(sourceKey, normalized);
  }
  const progressItems = [...progressItemsBySource.values()];
  const recoveredItems = recovered.filter(item => typeof item?.asset_id === "string");
  const sameItem = (left: any, right: any) => (left?.copy_job_id && right?.copy_job_id && String(left.copy_job_id) === String(right.copy_job_id)) ||
    (left?.asset_id && right?.asset_id && String(left.asset_id) === String(right.asset_id)) ||
    (left?.source_ad_id && right?.source_ad_id && String(left.source_ad_id) === String(right.source_ad_id) && left?.media_type === right?.media_type);
  return [...items,
    ...progressItems.filter(item => !items.some(existing => sameItem(existing, item))),
    ...recoveredItems.filter(item => !items.some(existing => sameItem(existing, item)) && !progressItems.some(existing => sameItem(existing, item))),
  ];
}

export type CopyState = "working" | "stopped" | "added" | "review" | "ready" | "missing";
/** Jeden stan kopii: powstaje, wstrzymana (zlecenie bez pliku, które już nie pracuje), wygenerowana (do dodania), do oceny człowieka,
 *  gotowa albo bez pliku. */
export function copyState(item: any, accepted = false): CopyState {
  if (item.loading === true) return "working";
  if (typeof item.asset_id !== "string") return item.stopped === true ? "stopped" : "missing";
  if (item.recovered === true) return "added";
  return accepted || item.review?.publication_ready === true ? "ready" : "review";
}
/** Stan etapu kopii: tylko ocena człowieka czeka (bez błędów i pracy w toku) — „Do oceny”, nie „wznów” ani „generuj ponownie”. */
export function copiesAwaitReview(items: any[]) {
  const states = items.map(item => copyState(item));
  return states.includes("review") && states.every(state => state === "review" || state === "ready");
}
// Plakietka tylko na naszej kreacji, która czeka na decyzję; stan bez pliku mówi kafelek w miejscu kreacji (jeden raz).
const BADGE: Partial<Record<CopyState, { label: string; tone: string }>> = { added: { label: "Do dodania", tone: "warn" }, review: { label: "Do oceny", tone: "warn" } };
const SUMMARY: [CopyState, string][] = [["ready", "gotowe"], ["review", "do oceny"], ["working", "powstaje"], ["stopped", "wstrzymane"], ["added", "do dodania"], ["missing", "bez pliku"]];

/** „Więcej wersji”: ta kopia jako wzór zlecenia „Własne” — N nowych wersji, ten sam układ, inny nagłówek i scena. */
function MoreVersions({ productId, adId, format, onStarted }: { productId: string; adId: unknown; format: unknown; onStarted: () => void }) {
  const [count, setCount] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async () => {
    const own = { job: "concepts", source: "pattern", pattern_ad_ids: [String(adId)], count, aspect: ASPECT_OK.includes(String(format)) ? String(format) : "4:5", medium: "obraz", render: true, inspire: false };
    if (busy || !(await confirmGeneration(ownJobSpec(own, undefined, currentMarketIds())))) return;
    setBusy(true); setError("");
    const key = `own:${productId}:${JSON.stringify(own)}`;
    try {
      const started = await api(`/api/products/${productId}/stages/own/start`, { request_id: requestId(key), own }); sessionStorage.removeItem(key);
      // Nowe wersje powstają dla każdego zaznaczonego kraju; kraj, dla którego nie ruszyły, pokazujemy wprost.
      const problem = startProblems(started); if (problem) setError(problem); else onStarted();
    }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <div className="copy-more-versions">
    <label>Więcej wersji w „Własnych”<select aria-label={`Ile wersji reklamy ${adId}`} value={count} onChange={e => setCount(Number(e.target.value))}>{[1, 2, 3, 4, 5].map(i => <option key={i} value={i}>{i}</option>)}</select></label>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void start()}>{busy && <Loader2 className="animate-spin" />}Zrób {count} {count === 1 ? "wersję" : count < 5 ? "wersje" : "wersji"}</Button>
    {error && <p className="own-note" data-bad role="alert">{error}</p>}
  </div>;
}

/**
 * Kopie konkurencji: galeria jak „Własne” —
 * kafelek to nasza kreacja (albo jeden stan, gdy pliku nie ma), jedna decyzja („Oceń” / „Dodaj do kreacji”) i „Wzór i tekst”;
 * wzór konkurencji, tekst do Meta, analiza, ocena z uwagami AI i „Więcej wersji” w oknie nad galerią, bez spychania kafelków.
 */
export function CopyCreatives({ result, progress = [], recovered = [], running, message, productId, onRecovered, onMoreStarted, sideTop }: { result: any; progress?: any[]; recovered?: any[]; running: boolean; message?: string; productId?: string; onRecovered?: () => void; onMoreStarted?: () => void; sideTop?: ReactNode }) {
  const allItems = copyItems(result, progress, recovered);
  const skipped = list(result?.skipped);
  // Ulubione kopie — po pliku kopii; kampania pokazuje je pierwsze i zaznacza na start.
  const [favorites, setFavorites] = useState<string[]>([]);
  useEffect(() => { if (productId) api<{ asset_ids: string[] }>(`/api/products/${productId}/own/copy-favorites`).then(d => setFavorites(list(d.asset_ids)), () => undefined); }, [productId]);
  const toggleFavorite = async (assetId: string) => {
    const on = !favorites.includes(assetId);
    setFavorites(f => on ? [...f, assetId] : f.filter(x => x !== assetId));
    try { await api(`/api/products/${productId}/own/copy-favorites`, { asset_id: assetId, value: on }); }
    catch { setFavorites(f => on ? f.filter(x => x !== assetId) : [...f, assetId]); }
  };
  // Przyjęcie w tej sesji ekranu liczy się od razu (podsumowanie i kafelek), zanim odczyt produktu przyniesie zapisaną ocenę.
  const [accepted, setAccepted] = useState<Record<string, "listen" | "despite">>({});
  useEffect(() => setAccepted({}), [productId]);
  // Jedno okno szczegółów naraz, po kluczu kafelka.
  const [opened, setOpened] = useState("");
  const keyOf = (item: any) => `${String(item.source_ad_id)}:${String(item.copy_job_id ?? item.asset_id)}`;
  const counts = allItems.reduce((acc, item) => { const s = copyState(item, !!accepted[String(item.asset_id)]); acc[s] = (acc[s] ?? 0) + 1; return acc; }, {} as Partial<Record<CopyState, number>>);
  // Podsumowanie stanów dopiero przy kilku kopiach — przy jednej powtarzałoby kafelek.
  const summary = allItems.length > 1 ? SUMMARY.filter(([state]) => counts[state]).map(([state, label]) => `${counts[state]} ${label}`).join(" · ") : "";
  const side = <>
    {sideTop}
    {running && message && <p className="research-message">{message}</p>}
    {summary && <p className="side-text">{summary}</p>}
    {skipped.length > 0 && <Fold className="copy-skipped" label="Pominięte reklamy" title="Pominięte" count={skipped.length}>
      <ul>{skipped.map(item => <li key={String(item.source_ad_id)}>Reklama {String(item.source_ad_id)}: {String(item.reason)}</li>)}</ul>
    </Fold>}
  </>;
  const shown = allItems.find(item => keyOf(item) === opened);
  return <Panes side={side} mainLabel="Kopie reklam konkurencji">
    <section className="own-results copy-results" aria-label="Kopie">
      <div className="own-results-head"><h3>Kopie{allItems.length ? ` (${allItems.length})` : ""}</h3></div>
      {!allItems.length ? <p className="own-empty">{!result || running ? "Kopie pojawią się tutaj." : "Nie powstała żadna kopia."}</p>
        : <div className="own-grid copy-grid">{allItems.map(item => <CopyTile key={keyOf(item)} item={item} productId={productId} onRecovered={onRecovered} onOpen={() => setOpened(keyOf(item))}
          accepted={accepted[String(item.asset_id)] ?? ""}
          favorite={typeof item.asset_id === "string" && favorites.includes(item.asset_id)} onFavorite={productId && typeof item.asset_id === "string" ? () => void toggleFavorite(item.asset_id) : undefined} />)}</div>}
    </section>
    {shown && <CopyDialog item={shown} productId={productId} onMoreStarted={onMoreStarted} accepted={accepted[String(shown.asset_id)] ?? ""} onClose={() => setOpened("")}
      onAccepted={kind => { setAccepted(all => ({ ...all, [String(shown.asset_id)]: kind })); setOpened(""); onRecovered?.(); }} />}
  </Panes>;
}

const aspectOf = (item: any) => (ASPECT_OK.includes(String(item.format)) ? String(item.format) : item.media_type === "video" ? "9:16" : "4:5").replace(":", " / ");
const patternOf = (item: any) => item.media_type === "video" ? image(item.source_video_asset_id) : image(item.source_image_asset_id);
const hasText = (item: any) => !!(item.copy_pl?.primary_text || item.copy_pl?.headline);

function CopyTile({ item, productId, onRecovered, onOpen, favorite = false, onFavorite, accepted = "" }: { item: any; productId?: string; onRecovered?: () => void; onOpen: () => void;
  favorite?: boolean; onFavorite?: () => void; accepted?: "" | "listen" | "despite" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = copyState(item, !!accepted);
  const video = item.media_type === "video";
  const despite = accepted === "despite" || item.review?.accepted_despite_issues === true;
  const issues = list(item.review?.issues);
  const ours = image(item.asset_id);
  const recover = async () => {
    if (!productId || typeof item.asset_id !== "string") return;
    setBusy(true); setError("");
    try { await api(`/api/products/${productId}/creatives/recover`, { asset_id: item.asset_id }); onRecovered?.(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const badge = BADGE[state];
  const label = `kopia reklamy ${item.source_ad_id}`;
  const details = !!patternOf(item) || hasText(item) || state === "stopped";
  return <article className="own-tile copy-tile" aria-label={`Kopia reklamy ${item.source_ad_id}`} data-state={state}>
    {/* Nasza kreacja w kadrze formatu; film jako plakat z „Odtwórz”. Bez pliku — jeden stan zamiast pustej ramki filmu. */}
    {ours ? <div className="own-tile-media copy-tile-media" style={{ aspectRatio: aspectOf(item) }}>
      {video ? <VideoTile url={ours} label={`Odtwórz nasz film ${item.source_ad_id}`} />
        : <a className="copy-fill" href={ours} target="_blank" rel="noreferrer"><img src={thumbUrl(ours, 640)} alt={`Nasza kopia reklamy ${item.source_ad_id}`} loading="lazy" /></a>}
      {badge && <span className="own-badge" data-tone={badge.tone}>{badge.label}</span>}
      {onFavorite && <button type="button" className="fav-heart" aria-pressed={favorite} title={favorite ? "Ulubiona — kampania zaznaczy ją na start" : "Dodaj do ulubionych — kampania zaznaczy ją na start"}
        aria-label={`${favorite ? "Usuń z ulubionych" : "Dodaj do ulubionych"}: ${label}`} onClick={onFavorite}><Heart /></button>}
    </div>
      : <div className="own-tile-media copy-tile-empty" data-state={state} role="status" aria-label={`${state === "working" ? `Powstaje ${video ? "film" : "kopia"}` : state === "stopped" ? (video ? "Film wstrzymany" : "Kopia wstrzymana") : "Brak pliku kopii"}: reklama ${item.source_ad_id}`}>
        {state === "working" ? <Loader2 className="animate-spin" size={18} aria-hidden /> : state === "stopped" ? <CirclePause size={18} aria-hidden /> : <FileX size={18} aria-hidden />}
        <strong>{state === "working" ? `Powstaje ${video ? "film" : "kopia"}` : state === "stopped" ? (video ? "Film wstrzymany" : "Kopia wstrzymana") : "Brak pliku kopii"}</strong>
      </div>}
    {item.angle && <p className="own-note own-look" title={String(item.angle)}>{String(item.angle)}</p>}
    <div className="own-tile-actions">
      {state === "review" && productId && <Button size="sm" className="copy-review" onClick={onOpen}>Oceń</Button>}
      {state === "added" && productId && <Button size="sm" disabled={busy} title="Plik już powstał. Dodanie zapisze go w galerii; potem ocenisz go jak inne kopie." onClick={() => void recover()}>{busy ? <Loader2 className="animate-spin" /> : <Check />}Dodaj do kreacji</Button>}
      {details && <Button size="sm" variant="ghost" className="copy-open" aria-haspopup="dialog" onClick={onOpen}>{hasText(item) ? "Wzór i tekst" : "Wzór reklamy"}</Button>}
      {ours && <a className="own-download" href={ours} download title="Pobierz" aria-label={`Pobierz ${label}`}><Download size={16} /></a>}
    </div>
    {state === "ready" && despite && issues.length > 0 && <details className="more-options copy-despite"><summary>Przyjęta mimo uwag ({issues.length})</summary><ul className="copy-issues">{issues.map((issue, index) => <li key={index}>{String(issue)}</li>)}</ul></details>}
    {error && <p className="own-note" data-bad role="alert">{error}</p>}
  </article>;
}

/** Okno kopii: nasza kreacja obok wzoru konkurencji, ocena z uwagami AI, tekst do Meta, scenariusz i analiza, nowe wersje. */
function CopyDialog({ item, productId, onMoreStarted, accepted, onAccepted, onClose }: { item: any; productId?: string; onMoreStarted?: () => void; accepted: "" | "listen" | "despite";
  onAccepted: (kind: "listen" | "despite") => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = copyState(item, !!accepted);
  const video = item.media_type === "video";
  const issues = list(item.review?.issues);
  const ours = image(item.asset_id);
  const pattern = patternOf(item);
  const copy = item.copy_pl ?? {};
  const scenes = list(item.scenes);
  const analysis = ANALYSIS.filter(([key]) => item.analysis?.[key]);
  const avoid = list(item.analysis?.nie_przenosimy);
  const blocker = typeof item.blocker === "string" ? item.blocker.trim() : "";
  const review = state === "review" && !!productId;
  const accept = async () => {
    setBusy(true); setError("");
    const withIssues = issues.length > 0;
    try { await api(`/api/products/${productId}/own/copy-listened`, withIssues ? { asset_id: item.asset_id, despite_issues: true } : { asset_id: item.asset_id }); onAccepted(withIssues ? "despite" : "listen"); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const meta = [video ? "Film" : "Obraz", String(item.format ?? "").includes(":") ? String(item.format) : "", item.duration_seconds ? `${Math.round(Number(item.duration_seconds))} s` : ""].filter(Boolean).join(" · ");
  const ourLabel = state === "working" ? `Powstaje ${video ? "film" : "kopia"}` : state === "stopped" ? (video ? "Film wstrzymany" : "Kopia wstrzymana") : "Brak pliku kopii";
  // Bez naszego pliku okno jest węższe: sam wzór i powód — bez pustej ramki „naszej kopii”.
  return <Dialog className={ours ? "copy-dialog" : "copy-dialog copy-dialog-single"} title={`Kopia reklamy ${item.source_ad_id}`} meta={meta} onClose={onClose}
    footer={review ? <div className="copy-review" role="group" aria-label={`Ocena: kopia reklamy ${item.source_ad_id}`}>
      <Button disabled={busy} onClick={() => void accept()}>{busy ? <Loader2 className="animate-spin" /> : <Check />}{issues.length ? "Przyjmij mimo uwag" : video ? "Przyjmij film" : "Przyjmij"}</Button>
      <span>Przyjęta kopia trafia do kampanii{issues.length ? ", uwagi zostają przy niej" : ""}.</span>
      {error && <p className="own-note" data-bad role="alert">{error}</p>}
    </div> : undefined}>
    <div className="copy-compare">
      {ours && <figure>
        <figcaption>Nasza kopia</figcaption>
        <div className="copy-compare-media">
          {video ? <VideoTile url={ours} label={`Odtwórz nasz film ${item.source_ad_id}`} />
            : <a href={ours} target="_blank" rel="noreferrer"><img src={thumbUrl(ours, 640)} alt={`Nasza kopia reklamy ${item.source_ad_id}`} /></a>}
        </div>
      </figure>}
      <figure>
        <figcaption>Wzór konkurencji</figcaption>
        <div className="copy-compare-media">
          {pattern ? video ? <VideoTile url={pattern} label={`Odtwórz film konkurencji ${item.source_ad_id}`} />
            : <a href={pattern} target="_blank" rel="noreferrer"><img src={thumbUrl(pattern, 640)} alt={`Reklama konkurencji ${item.source_ad_id}`} /></a>
            : <p className="copy-compare-empty">Brak pliku wzoru</p>}
        </div>
      </figure>
    </div>
    {review && <section className="copy-dialog-section" aria-label="Uwagi AI">
      <h3>{issues.length ? `Uwagi AI (${issues.length})` : video ? "Do odsłuchu" : "Do obejrzenia"}</h3>
      {issues.length ? <ul className="copy-issues">{issues.map((issue, index) => <li key={index}>{String(issue)}</li>)}</ul>
        : <p className="manual-hint">{video ? "Obejrzyj i odsłuchaj cały film: produkt, głos, emocje i pauzy." : "Obejrzyj kreację: produkt, tekst i marka."}</p>}
    </section>}
    {state === "working" && <section className="copy-dialog-section" aria-label={ourLabel}><h3 className="copy-dialog-state"><Loader2 className="animate-spin" size={15} aria-hidden />{ourLabel}</h3>
      <p>Plik pojawi się w galerii, gdy produkcja się skończy.</p></section>}
    {state === "missing" && <section className="copy-dialog-section" aria-label={ourLabel}><h3>{ourLabel}</h3></section>}
    {state === "stopped" && <section className="copy-dialog-section" aria-label="Dlaczego film nie powstał">
      <h3>{video ? "Dlaczego film nie powstał" : "Dlaczego kopia nie powstała"}</h3>
      <p>Zlecenie zatrzymało się, zanim powstał plik.</p>
      {blocker && <details className="more-options copy-dialog-fold"><summary>Opis z produkcji</summary><p className="copy-primary">{blocker}</p></details>}
    </section>}
    {(copy.headline || copy.primary_text) && <section className="copy-dialog-section" aria-label="Tekst do Meta">
      <h3>Tekst do Meta</h3>
      <dl className="brand-facts copy-text">
        {copy.headline && <div><dt>Nagłówek</dt><dd>{String(copy.headline)}</dd></div>}
        {copy.primary_text && <div><dt>Tekst główny</dt><dd className="copy-primary">{String(copy.primary_text)}</dd></div>}
        {copy.cta && <div><dt>CTA</dt><dd>{String(copy.cta)}</dd></div>}
        {copy.hook && <div><dt>Hook</dt><dd>{String(copy.hook)}</dd></div>}
      </dl>
    </section>}
    {video && scenes.length > 0 && <details className="more-options copy-dialog-fold"><summary>Scenariusz filmu · {Math.round(item.duration_seconds ?? 0)} s</summary>
      <ol>{scenes.map((scene, i) => <li key={i}>{scene.start}–{scene.end} s: {scene.source_description}{scene.speech && <p>{scene.speech}</p>}</li>)}</ol></details>}
    {(analysis.length > 0 || avoid.length > 0) && <details className="more-options copy-dialog-fold"><summary>Analiza wzoru</summary>
      <dl className="brand-facts">{analysis.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{String(item.analysis[key])}</dd></div>)}
        {avoid.length > 0 && <div><dt>Czego nie przenosimy</dt><dd><ul>{avoid.map((x, i) => <li key={i}>{String(x)}</li>)}</ul></dd></div>}
      </dl></details>}
    {productId && !video && ours && <section className="copy-dialog-section copy-derived" aria-label="Na podstawie tej kopii">
      <h3>Na podstawie tej kopii</h3>
      {onMoreStarted && <MoreVersions productId={productId} adId={item.source_ad_id} format={item.format} onStarted={onMoreStarted} />}
      {typeof item.asset_id === "string" && <ForOtherProduct productId={productId} assetId={item.asset_id} aspect={String(item.format ?? "")} />}
    </section>}
  </Dialog>;
}
