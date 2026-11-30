import { useCallback, useEffect, useState, type ReactNode } from "react";
import { classifyFailure } from "../../../shared/failure-reason";
import { Check, ChevronDown, Clapperboard, Download, Heart, Image as ImageIcon, Loader2, RotateCcw, Scissors, Sparkles, Square, TriangleAlert, Undo2, Upload, X } from "lucide-react";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { api, errorText, requestId, thumbUrl } from "../lib/api";
import { ASPECTS, image, isImage, list, type Act, type AssetRow, type Concept, type Creative, type Facts, type Rule, type RuleAdvice, type Start, type View, type Angle, type Queue } from "./own-types";
import { ForOtherProduct } from "./for-other-product";
import { CreativeColorPicker, type CreativeColor } from "./product-colors";
import { FilterMenu, FilterOption, Panes, StatusNote } from "./common";
import { currentMarketId, currentMarketIds, forCountries, startProblems, useMarketCount } from "../lib/market";
import { confirmGeneration } from "../lib/generation";
import { ownJobSpec } from "./own-confirm";
import {OWN_FAST_POLICY,OWN_FILM_POLICY,FILM_PRESENTERS,FILM_LENGTHS,type FilmPresenter,type FilmLength} from '../../../shared/own-generation';

// Jeden generator aktualnego researchu; rzadkie ustawienia nie zasłaniają podstawowej konfiguracji.
type Mode = "blisko" | "inna_grafika" | "inny_angle";
const SIMILAR: [Mode, string][] = [["blisko", "Bardzo podobne"], ["inna_grafika", "Ten sam tekst, inna grafika"], ["inny_angle", "Nowy angle i grafika"]];
const kreacje = (n: number) => n === 1 ? "kreację" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "kreacje" : "kreacji";
const filmy = (n: number) => n === 1 ? "film" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "filmy" : "filmów";
/** Film ze scenariusza autora — rolka z produkcji, nie wgrane wideo. */
const isFilm = (c?: Concept) => !!c?.editorial?.film;

/** Trwające zlecenie „own”: z niego wiemy, ile kreacji powstaje i w jakim kadrze (puste kafelki w ich miejscu). */
type ActiveJob = { sessionId: string; own: Record<string, any> | null } | null;
/** Ile nowych kreacji przyniesie zlecenie (render, poprawka i zasady zmieniają istniejące kafelki — te mają swój stan). */
export function expectedCreatives(own: Record<string, any> | null | undefined): number {
  if (!own) return 0;
  if (own.job === "concepts") return own.render === false || (own.medium ?? "obraz") !== "obraz" ? 0 : own.source === "idea" ? 1 : Number(own.count ?? 3);
  if (own.job === "variations") return Number(own.count ?? 3);
  if (own.job === "film") return Number(own.count ?? 1);
  if (own.job === "render") return Array.isArray(own.concept_ids) ? own.concept_ids.length : 0;
  // Tłumaczenia ulubionych z rynku głównego — tyle kreacji kraju, ile tłumaczonych.
  if (own.job === "translate") return Array.isArray(own.source_ids) ? own.source_ids.length : 0;
  return 0;
}
// Nowy film rusza dla każdego zaznaczonego kraju (backend fansOutToMarkets), seria zdjęć — w rynku głównym, a kraje dostają tłumaczenia
// ulubionych; praca na istniejących kreacjach zostaje na ich rynku, angle'e, inspiracje, screeny i wycięcie zdjęcia idą raz, a zasady
// na całej galerii — na oglądany kraj.
const GALLERY_JOBS = ["rules_check", "rules_apply"];
/** Nowa seria z obrazem (jak translatedOwnWork na serwerze): powstaje w rynku głównym, kraje dostają tłumaczenia ulubionych. */
const imageWork = (job: Record<string, any>) => job.job === "auto_source" || job.job === "concepts" && (job.medium ?? "obraz") === "obraz";
export function OwnCreatives({ productId, market = null, active, updatedAt, message, result, onStarted, job = null, sideTop }: {
  productId: string; /** Oglądany kraj (chipy w produkcie); null — rynek główny. */ market?: string | null;
  active: boolean; updatedAt?: string; message?: string; result?: any; onStarted: () => void; job?: ActiveJob; sideTop?: ReactNode;
}) {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showOlder,setShowOlder]=useState<boolean|null>(null);
  // Filtr galerii po angle'u z panelu „Polubione do kampanii” — klucz jak w panelu (kluczAngle).
  const [filtr,setFiltr]=useState<string|null>(null);
  const [onlyLiked,setOnlyLiked]=useState(false);
  const load = useCallback(async () => {
    try { setView(await api<View>(`/api/products/${productId}/own${market && market !== currentMarketId() ? `?market=${encodeURIComponent(market)}` : ""}`)); }
    catch (e) { setError(errorText(e)); }
  }, [productId, market]);
  useEffect(() => { void load(); }, [load, updatedAt, active]);
  useEffect(() => { setShowOlder(null); setFiltr(null); setOnlyLiked(false); }, [productId]);

  // Każde zlecenie przez start() najpierw potwierdzasz (co powstanie, czas, kraje); anulowanie zostawia formularz bez zmian.
  const start: Start = async (job, extra, confirmed = false) => {
    if (busy || active) return false;
    // Zdjęcia powstają tylko w rynku głównym — kraje dostają tłumaczenia 1:1 ulubionych; film — w każdym kraju.
    if (!confirmed && !(await confirmGeneration(ownJobSpec(job, extra, GALLERY_JOBS.includes(String(job.job)) || (job as any).creative_id || imageWork(job) ? [] : currentMarketIds())))) return false;
    setBusy(true); setError("");
    const scoped = GALLERY_JOBS.includes(String(job.job)) && !(job as any).creative_ids && market ? { market_id: market } : {};
    const key = `own:${productId}:${JSON.stringify(job)}${extra ? JSON.stringify(extra) : ""}${scoped.market_id ? `:${scoped.market_id}` : ""}`;
    try {
      const started = await api(`/api/products/${productId}/stages/own/start`, { request_id: requestId(key), own: job, ...extra, ...scoped });
      sessionStorage.removeItem(key); onStarted(); await load();
      // Kraj, dla którego praca nie ruszyła (np. już trwa), pokazujemy wprost — pozostałe kraje pracują.
      const problem = startProblems(started); if (problem) setError(problem);
      return true;
    }
    catch (e) { setError(errorText(e)); return false; } finally { setBusy(false); }
  };
  const act: Act = async fn => {
    setBusy(true); setError("");
    try { await fn(); await load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // „Zacznij w nowej rozmowie”: kontynuacja rozmowy czekała 40 min na zajętą maszynę AI. Zatrzymujemy
  // czekające zlecenie i zlecamy to samo w nowej rozmowie; start powtarzamy, aż poprzednie zlecenie się rozliczy (kilkanaście sekund).
  const restartFresh = async (q: Queue) => {
    if (busy || !q.own) return;
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${q.session_id}/cancel`, {});
      const request_id = crypto.randomUUID();
      for (let i = 0; ; i++) {
        // Tylko kraj zatrzymanego zlecenia (oglądany), bez rozdziału na pozostałe kraje.
        try { await api(`/api/products/${productId}/stages/own/start`, { request_id, own: q.own, fresh_conversation: true, ...(market ? { market_id: market } : {}) }); break; }
        catch (e) { if (i >= 30 || !/nierozliczon|już trwa/i.test(errorText(e))) throw e; await new Promise(r => setTimeout(r, 3000)); }
      }
      onStarted(); await load();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (!view) return <Panes side={sideTop}><p className="pane-empty visual-empty">{error || "Wczytywanie…"}</p></Panes>;

  const locked = busy || active;
  const currentIds=new Set(list(view.concepts).filter(c=>(c.generation_method===OWN_FAST_POLICY||c.generation_method===OWN_FILM_POLICY)&&!c.editorial?.gallery_archived_at&&c.editorial?.fast?.visual_policy!=='independent-art-v1').map(c=>c.id));
  const olderCount=list(view.creatives).filter(c=>!currentIds.has(c.concept_id)).length;
  // Gdy produkt ma wyłącznie starsze reklamy (także poprawione pod nowe zasady), nie pokazuj pustej galerii.
  // Gdy jest nowsza seria, archiwum pozostaje schowane; ręczny wybór zawsze ma pierwszeństwo.
  const showingOlder=showOlder??(olderCount>0&&!list(view.creatives).some(c=>currentIds.has(c.concept_id)));
  // Filtr po angle'u obejmuje wszystkie kreacje tego angle'a, także starsze.
  const conceptKey=new Map(list(view.concepts).map(c=>[c.id,kluczAngle(c)]));
  const shownCreatives=list(view.creatives).filter(c=>(!filtr||conceptKey.get(c.concept_id)===filtr)&&(!onlyLiked||!!c.ulubiona&&!!c.asset_id)&&(!!filtr||onlyLiked||showingOlder||currentIds.has(c.concept_id)));
  const shownIds=new Set(shownCreatives.map(c=>c.concept_id));
  const shownConcepts=list(view.concepts).filter(c=>onlyLiked?shownIds.has(c.id):filtr?conceptKey.get(c.id)===filtr:showingOlder||currentIds.has(c.id));
  // Generator w lewym panelu (z własnym przewijaniem), kreacje w prawym — ten sam układ co reszta produktu.
  return <Panes className="own-layout" sideLabel="Nowe kreacje" mainLabel="Kreacje" side={<>
    {sideTop}
    <Generator facts={view.facts} photos={list(view.photos)} cutout={result?.own_job === "cutout" ? result : null}
      locked={locked} busy={busy} active={active} message={message} error={error} productId={productId} onStart={start} onAct={act} angles={list(view.angles)} />
  </>}>
    <Creatives olderToggle={olderCount>0&&!onlyLiked&&!filtr&&<Button size="sm" variant="ghost" aria-pressed={showingOlder} onClick={()=>setShowOlder(!showingOlder)}>{showingOlder?'Schowaj starsze':`Pokaż starsze (${olderCount})`}</Button>} creatives={shownCreatives} concepts={shownConcepts} assets={list(view.assets)} rules={list(view.rules)} advice={result?.own_job === "rule_advice" ? result.rada ?? null : null} locked={locked} active={active} error={error} productId={productId} onStart={start} onAct={act}
      queue={view.kolejka ?? null} onRestartFresh={restartFresh} busy={busy}
      liked={<LikedAngles creatives={list(view.creatives)} concepts={list(view.concepts)} angles={list(view.angles)} copyLikes={view.copy_favorites ?? 0} filtr={filtr} onlyLiked={onlyLiked} onToggleLiked={()=>{setOnlyLiked(!onlyLiked);setFiltr(null);}} onFiltr={(key,liked)=>{setFiltr(key);setOnlyLiked(liked);}} locked={locked} onGroup={() => void start({ job: "angle_groups" })} />}
      emptyMessage={onlyLiked?"Nie ma polubionych kreacji w tym widoku. Kliknij „Pokaż wszystkie”, żeby wrócić do galerii.":!filtr&&olderCount&&!showingOlder?"Starsze kreacje są ukryte. Kliknij „Pokaż starsze”, żeby je zobaczyć.":undefined}
      pending={!onlyLiked&&job ? Math.max(0, expectedCreatives(job.own) - list(view.creatives).filter(c => c.session_id === job.sessionId).length) : 0} pendingAspect={job?.own?.job === "film" ? "9:16" : String(job?.own?.aspect ?? "4:5")} />
  </Panes>;
}

// Usunięcie angle'a z powodem — powód trafia
// do kolejnych propozycji AI. Kreacje zrobione z tego angle'a zostają.
const ANGLE_REASONS = ["Zbyt podobny do innych", "Nie podoba mi się", "Nie pasuje do produktu"];
function AngleCard({ angle: a, busy, onDelete }: { angle: Angle; busy: boolean; onDelete: (reason: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [preset, setPreset] = useState("");
  const [note, setNote] = useState("");
  const reason = [preset, note.trim()].filter(Boolean).join(" — ");
  const cancel = () => { setAsking(false); setPreset(""); setNote(""); };
  return <div className="own-angle-item">
    <div className="own-angle own-angle-preview">
      <strong>{a.nazwa}</strong>
      <span><b>Problem:</b> {a.bol}</span>
      <span><b>Odpowiedź produktu:</b> {a.obietnica}</span>
      {a.hook && <span><b>Nagłówek:</b> „{a.hook}”</span>}
      {a.dla_kogo && <em>{a.dla_kogo}</em>}
      {a.z_opinii && <span className="own-badge-inline" title="Angle obiecuje efekt opisany przez klientów w opiniach — Ty decydujesz, czy go użyć.">Efekt z opinii klientów</span>}
    </div>
    {!asking && <button type="button" className="own-angle-remove" title="Usuń angle" aria-label={`Usuń angle „${a.nazwa}”`} disabled={busy} onClick={() => setAsking(true)}><X /></button>}
    {asking && <div className="own-angle-delete" role="group" aria-label={`Usuń angle „${a.nazwa}”`}>
      <span>Dlaczego usuwasz? AI weźmie to pod uwagę przy kolejnych angle'ach.</span>
      <div className="own-angle-reasons">{ANGLE_REASONS.map(r => <button key={r} type="button" aria-pressed={preset === r} data-active={preset === r} onClick={() => setPreset(preset === r ? "" : r)}>{r}</button>)}</div>
      <input type="text" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="Inny powód albo szczegół (opcjonalnie)" aria-label="Powód usunięcia" />
      <div className="own-angle-actions">
        <Button size="sm" variant="destructive" disabled={busy || reason.length < 3} onClick={() => onDelete(reason)}>Usuń angle</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={cancel}>Anuluj</Button>
      </div>
    </div>}
  </div>;
}

function Generator({ facts, photos, cutout, locked, busy, active, message, error, productId, onStart, onAct, angles = [] }: {
  facts: Facts; photos: AssetRow[]; cutout: any;
  locked: boolean; busy: boolean; active: boolean; message?: string; error: string; productId: string; onStart: Start; onAct: Act; angles?: Angle[];
}) {
  const [angleId, setAngleId] = useState("");
  const [hint, setHint] = useState("");
  const chosenAngle = angles.find(a => a.id === angleId) ?? null;
  const [aspect, setAspect] = useState("4:5");
  const [count, setCount] = useState(3);
  const [portfolioMode, setPortfolioMode] = useState<'mix' | 'native'>('mix');
  // Pomysł dotyczy tylko liczby reklam zleconych w tej serii, nie zasad produktu ani przyszłych zleceń.
  // Puste pole: research. Wpisany tekst: wiążący pomysł, bez dodatkowego przełącznika.
  const [idea, setIdea] = useState("");
  const [hook, setHook] = useState("");
  const [exact, setExact] = useState(false);
  const [obietnice, setObietnice] = useState(true);
  // „Zdjęcia / Film”: film to rolka UGC ze scenariusza autora, z osobą wybraną w ustawieniach.
  const [kind, setKind] = useState<"image" | "film">("image");
  const [films, setFilms] = useState(1);
  const [length, setLength] = useState<FilmLength>("standard");
  const [presenter, setPresenter] = useState<FilmPresenter>("auto");
  const film = kind === "film";
  const useIdea = !film && !!idea.trim();
  // Wariant produktu: główny, inny wariant ze sklepu albo mix (mix tylko na zdjęciach).
  const [color, setColor] = useState<CreativeColor>(undefined);
  const extra = color ? { variant: color } : undefined;
  // Film powstaje od zera dla każdego zaznaczonego kraju — przycisk mówi, dla ilu; seria zdjęć — w rynku głównym,
  // a kraje dostają tłumaczenia ulubionych.
  const markets = useMarketCount();
  const submit = () => film
    ? onStart({ job: "film", count: films, length, presenter, notes: idea.trim(),
      ...(obietnice ? {} : { obietnice: false }), ...(chosenAngle ? { angle_id: chosenAngle.id } : {}) }, extra)
    : onStart({ job: "concepts", source: "research", aspect, medium: "obraz", render: true,
      count, inspire: false, portfolio: { mode: portfolioMode, notes: useIdea ? "" : idea.trim(), ...(useIdea ? { pomysl: { tresc: idea.trim(), hak: hook.trim(), doslownie: exact && !!hook.trim() } } : {}) },
      ...(obietnice ? {} : { obietnice: false }), ...(chosenAngle ? { angle_id: chosenAngle.id } : {}) }, extra);
  // Ustawienia poza domyślnymi widać w podsumowaniu zwiniętej sekcji (nic nie jest ustawione po cichu).
  const changed = [color && (color.sku_ids.length > 1 ? "mix wariantów" : "inny wariant"), facts?.photo_asset_id && "wybrane zdjęcie",
    !film && portfolioMode === "native" && "naturalne zdjęcia", film && presenter !== "auto" && FILM_PRESENTERS.find(([k]) => k === presenter)?.[1],
    chosenAngle && `kierunek: ${chosenAngle.nazwa}`, !obietnice && "bez efektów z opinii"].filter(Boolean).join(" · ");
  const presenterName = FILM_PRESENTERS.find(([k]) => k === presenter)?.[1] ?? "Auto";
  return <div className="own-generator" role="group" aria-label="Nowe kreacje">
    <header className="own-generator-heading"><h2>Nowa seria</h2></header>
    <fieldset className="own-generator-settings" disabled={locked}>
      <legend className="sr-only">Ustawienia nowej serii</legend>
      <div className="own-kind" role="radiogroup" aria-label="Rodzaj reklam">
        <label data-active={!film}><input type="radio" name={`kind-${productId}`} value="image" checked={!film} onChange={() => setKind("image")} /><ImageIcon aria-hidden size={16} />Zdjęcia</label>
        <label data-active={film}><input type="radio" name={`kind-${productId}`} value="film" checked={film} onChange={() => setKind("film")} /><Clapperboard aria-hidden size={16} />Film</label>
      </div>
      {film ? <div className="own-pair">
        <label className="own-field">Liczba filmów<select value={films} onChange={e => setFilms(Number(e.target.value))}>
          {[1, 2, 3].map(i => <option key={i} value={i}>{i}</option>)}</select></label>
        <label className="own-field">Długość<select value={length} onChange={e => setLength(e.target.value as FilmLength)}>{FILM_LENGTHS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div> : <div className="own-pair">
        <label className="own-field">Liczba reklam<select value={count} onChange={e => setCount(Number(e.target.value))}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map(i => <option key={i} value={i}>{i}</option>)}</select></label>
        <label className="own-field">Kadr<select value={aspect} onChange={e => setAspect(e.target.value)}>{ASPECTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>}
      {/* Zakres widać w nazwie pola: tylko wybrana liczba reklam tego zlecenia. */}
      <label className="own-field own-idea-field">Pomysł dla {film ? (films === 1 ? "tego filmu" : `tych ${films} filmów`) : count === 1 ? "tej reklamy" : `tych ${count} reklam`} <span className="own-optional">opcjonalnie</span>
        <Textarea value={idea} maxLength={2000} rows={2} onChange={e => setIdea(e.target.value)}
          placeholder={film ? "Puste — scenariusz z researchu. Np. problem albo miejsce nagrania." : "Puste — pomysły z researchu. Np. prezent na święta dla mamy."} />
      </label>
      {useIdea && <div className="own-hook">
        <input type="text" maxLength={200} value={hook} onChange={e => setHook(e.target.value)} placeholder="Nagłówek (opcjonalnie)" aria-label="Hak / nagłówek" />
        {hook.trim() && <label className="own-check"><input type="checkbox" checked={exact} onChange={e => setExact(e.target.checked)} />Dokładnie te słowa</label>}
      </div>}
      {/* Ustawienia: krótkie wiersze z domyślnymi wartościami zamiast kart i akapitów. */}
      <details className="own-settings-more">
        <summary><span>Ustawienia<small>{changed || "domyślne"}</small></span><ChevronDown size={16} aria-hidden /></summary>
        <div className="own-settings-body">
          <CreativeColorPicker productId={productId} value={color} onChange={setColor} allowMix={!film} disabled={locked} />
          <ProductPhoto facts={facts} photos={photos} cutout={cutout} locked={locked} busy={busy} productId={productId} onStart={onStart} onAct={onAct} />
          <div className="own-setting-row"><span>{film ? "Osoba" : "Oprawa"}</span>
            {film ? <FilterMenu label={presenterName} disabled={locked} title="Osoba w filmie">
              {FILM_PRESENTERS.map(([k, label, about]) => <FilterOption key={k} multi={false} option={{ key: k, label, hint: about }} on={presenter === k} onClick={() => setPresenter(k)} />)}
            </FilterMenu>
            : <FilterMenu label={portfolioMode === "mix" ? "Różnorodne" : "Naturalne zdjęcia"} disabled={locked} title="Oprawa serii">
              <FilterOption multi={false} option={{ key: "mix", label: "Różnorodne", hint: "Różne sceny i kompozycje" }} on={portfolioMode === "mix"} onClick={() => setPortfolioMode("mix")} />
              <FilterOption multi={false} option={{ key: "native", label: "Naturalne zdjęcia", hint: "Jak z telefonu, codzienne historie" }} on={portfolioMode === "native"} onClick={() => setPortfolioMode("native")} />
            </FilterMenu>}
          </div>
          <div className="own-setting-row"><span>Kierunek</span>
            <FilterMenu label={chosenAngle?.nazwa ?? "Z researchu"} disabled={locked} title="Kierunek reklamy">
              <FilterOption multi={false} option={{ key: "", label: "Z researchu", hint: "AI dobiera kierunki" }} on={!chosenAngle} onClick={() => setAngleId("")} />
              {angles.map(a => <FilterOption key={a.id} multi={false} option={{ key: a.id, label: a.nazwa }} on={chosenAngle?.id === a.id} onClick={() => setAngleId(a.id)} />)}
            </FilterMenu>
          </div>
          {chosenAngle && <AngleCard key={chosenAngle.id} angle={chosenAngle} busy={locked}
            onDelete={reason => onAct(async () => { await api(`/api/products/${productId}/own/angles/${chosenAngle.id}/delete`, { reason }); setAngleId(''); })} />}
          <details className="own-direction-proposals">
            <summary>Zaproponuj nowe kierunki</summary>
            <div className="own-hook">
              <input type="text" maxLength={500} value={hint} onChange={e => setHint(e.target.value)} placeholder="Podpowiedź (opcjonalnie)" aria-label="Podpowiedź kierunku" />
              <Button size="sm" variant="outline" disabled={locked} onClick={() => void onStart({ job: "angles", ...(obietnice ? {} : { obietnice: false }), ...(hint.trim() ? { podpowiedz: hint.trim() } : {}) })}><Sparkles />Zaproponuj</Button>
            </div>
          </details>
          <label className="own-check" title="Efekty opisane przez klientów jako argumenty reklamy. Po wyłączeniu korzyści wynikają z oferty i funkcji produktu."><input type="checkbox" checked={obietnice} onChange={e => setObietnice(e.target.checked)} />Efekty z opinii klientów</label>
        </div>
      </details>
    </fieldset>
    <div className="own-generate-action">
      <Button size="lg" className="w-full" disabled={locked} onClick={() => void submit()}>
        {busy ? <Loader2 className="animate-spin" /> : film ? <Clapperboard /> : <Sparkles />}Generuj {film ? (films === 1 ? "film" : `${films} ${filmy(films)}`) : count === 1 ? "kreację" : `${count} ${kreacje(count)}`}{film ? forCountries(markets) : ""}</Button>
    </div>
    {active && <StatusNote tone="running" title="Trwa zlecenie">{message || "W kolejce…"}</StatusNote>}
    {error && <StatusNote tone="error" title="Nie udało się zlecić">{error}</StatusNote>}
  </div>;
}

async function upload(path: string, form: FormData) {
  const response = await fetch(path, { method: "POST", body: form, credentials: "same-origin" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : response.status === 413 ? "Plik jest za duży." : `Błąd ${response.status}`);
  return body;
}

/** Zdjęcie, z którego render bierze wygląd produktu. Bez wyboru AI samo wybiera najlepsze ze sklepu. */
function ProductPhoto({ facts, photos, cutout, locked, busy, productId, onStart, onAct }: {
  facts: Facts; photos: AssetRow[]; cutout: any; locked: boolean; busy: boolean; productId: string; onStart: Start; onAct: Act;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  const current = facts?.photo_asset_id ?? null;
  const send = (file: File) => void onAct(async () => { const form = new FormData(); form.append("file", file); await upload(`/api/products/${productId}/own/photo/upload`, form); setKey(k => k + 1); });
  return <div className="own-product">
    <div className="own-setting-row own-product-row">
      <span>Zdjęcie</span>
      <span className="own-product-value" title={current ? "Ten produkt trafia na kreacje." : "AI wybierze najlepsze zdjęcie ze sklepu."}>{current ? <img src={thumbUrl(image(current), 96)} alt="Zdjęcie produktu na kreacjach" /> : "Auto"}</span>
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Zwiń" : "Zmień"}</Button>
    </div>
    {open && <>
      {photos.length > 0 && <div className="own-photos" role="radiogroup" aria-label="Zdjęcie produktu na kreacjach">{photos.map(p =>
        <button key={p.id} type="button" role="radio" aria-checked={current === p.id} className="own-photo" data-active={current === p.id} disabled={busy || current === p.id}
          onClick={() => void onAct(() => api(`/api/products/${productId}/own/photo`, { asset_id: p.id }, "PUT"))}>
          <img src={thumbUrl(image(p.id), 160)} alt={current === p.id ? "Wybrane zdjęcie" : "Zdjęcie produktu"} loading="lazy" />
        </button>)}</div>}
      <div className="own-actions">
        <label className="own-upload"><Upload size={14} /> Wgraj zdjęcie<input key={key} type="file" accept="image/png,image/jpeg,image/webp" disabled={locked} onChange={e => { const f = e.target.files?.[0]; if (f) send(f); }} /></label>
        {current && <Button size="sm" variant="ghost" disabled={locked} onClick={() => void onStart({ job: "cutout", asset_id: current })}><Scissors /> Wytnij na białe tło</Button>}
      </div>
      {cutout && <p className={cutout.cutout_ok ? "manual-hint" : "manual-error"}>{cutout.summary}</p>}
    </>}
  </div>;
}

const hour = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
/**
 * Zdjęcie z samymi uwagami AI (np. „Po poprawce autora: …”): bez przyjmowania, tylko plakietka „Uwagi AI”;
 * kreacja jest gotowa do kampanii. Film czekający na odsłuch i wada jakości nadal wymagają człowieka.
 */
export const tylkoUwagiAI = (c: Creative, concept?: Concept) => !isFilm(concept) && !!c.asset_id && !!c.review && !c.review.ready && !c.review.quality_blocked
  && !c.review.awaiting_listen && !["queued", "rendering"].includes(c.status) && c.status !== "error" && list(c.review.issues).length > 0;
function statusOf(c: Creative, concept?: Concept) {
  if (["queued", "rendering"].includes(c.status)) return { label: c.cancel_requested ? "Przerywam…" : c.status === "queued" ? "W kolejce" : isFilm(concept) ? "Produkcja filmu…" : "Rysuję…", tone: "busy" };
  if (c.status === "error" || !c.asset_id) return { label: c.asset_id ? "Wymaga poprawy" : "Nie powstała", tone: "bad" };
  if (c.review?.quality_blocked) return { label: "Wymaga poprawy", tone: "warn" };
  if (c.review?.awaiting_listen && !c.review.ready) return { label: "Czeka na odsłuch", tone: "warn" };
  if (tylkoUwagiAI(c, concept)) return { label: "", tone: "ok" };
  return c.review && !c.review.ready ? { label: "Do sprawdzenia", tone: "warn" } : { label: "", tone: "ok" };
}

/**
 * Polubione do kampanii według angle'a: widać, ile polubionych kreacji ma każdy angle, żeby testować więcej angle'i,
 * a nie pięć kreacji jednego. Angle to „Kierunek reklamy” zlecenia
 * (backend: kierunek); kreacja bez wybranego angle'a liczy się pod swoim powodem zakupu.
 */
export const DUZO_Z_ANGLE = 3;
/** Klucz angle'a pomysłu: wybrany angle zlecenia albo (bez niego) powód zakupu z pomysłu. */
export const kluczAngle = (c: Concept | undefined) => c?.kierunek?.id ?? `powod:${c?.angle ?? ""}`;
function LikedAngles({ creatives, concepts, angles, copyLikes, filtr = null, onlyLiked = false, onToggleLiked, onFiltr, locked = false, onGroup }: { creatives: Creative[]; concepts: Concept[]; angles: Angle[]; copyLikes: number; filtr?: string | null; onlyLiked?: boolean; onToggleLiked?: () => void; onFiltr?: (k: string | null, liked: boolean) => void; locked?: boolean; onGroup?: () => void }) {
  const byConcept = new Map(concepts.map(c => [c.id, c]));
  const liked = creatives.filter(c => c.ulubiona && c.asset_id);
  if (!liked.length && !copyLikes && !filtr && !onlyLiked) return null;
  const groups = new Map<string, { nazwa: string; n: number; wybrany: boolean }>();
  for (const c of liked) {
    const k = byConcept.get(c.concept_id);
    const key = kluczAngle(k);
    const g = groups.get(key) ?? { nazwa: k?.kierunek?.nazwa ?? (k?.angle?.trim() || "Bez angle'a"), n: 0, wybrany: !!k?.kierunek };
    g.n++; groups.set(key, g);
  }
  const sorted = [...groups.entries()].map(([key, g]) => ({ key, ...g })).sort((a, b) => b.n - a.n);
  const pick = (key: string, liked = true) => {const same=filtr===key&&onlyLiked===liked;onFiltr?.(same?null:key,same?false:liked);};
  const nazwaFiltra = filtr ? sorted.find(g => g.key === filtr)?.nazwa ?? angles.find(a => a.id === filtr)?.nazwa ?? null : null;
  const bez = angles.filter(a => !groups.has(a.id));
  const many = sorted.filter(g => g.n >= DUZO_Z_ANGLE);
  // Kreacje bez wybranego angle'a mają każda własny powód zakupu — AI łączy te o tym samym bólu.
  const narysowane = new Set(creatives.filter(c => c.asset_id).map(c => c.concept_id));
  const bezGrupy = concepts.filter(c => !c.kierunek && narysowane.has(c.id)).length;
  // Jedna linia: przełącznik „tylko polubione” i liczba; podział na angle'e zwinięty.
  return <section className="own-liked" aria-label="Polubione do kampanii">
    <div className="own-liked-head"><button type="button" className="own-liked-toggle" aria-pressed={onlyLiked} onClick={onToggleLiked}><Heart aria-hidden /><strong>Polubione do kampanii: {liked.length}</strong></button>{copyLikes ? <span>· kopie konkurencji: {copyLikes}</span> : null}</div>
    {many.length > 0 && <p className="own-note" data-warn>{many.length === 1 ? `${many[0].n} polubione z angle'a „${many[0].nazwa}”` : `Kilka angle'i ma po ${DUZO_Z_ANGLE}+ polubionych`} — w kampanii lepiej przetestować różne angle'e.</p>}
    {(sorted.length > 0 || bez.length > 0 || bezGrupy > 0) && <details className="own-liked-angles" open={!!filtr || undefined}>
      <summary>Według angle'a <span className="link-count">{sorted.length + bez.length}</span></summary>
      {sorted.length > 0 && <ul className="own-liked-list">{sorted.map(g => <li key={g.key} data-many={g.n >= DUZO_Z_ANGLE}>
        <button type="button" aria-pressed={onlyLiked && filtr === g.key} title={`${g.wybrany ? "Angle wybrany w zleceniu" : "Kreacja bez wybranego angle'a — powód zakupu, który napisało AI"}. Kliknij, żeby pokazać tylko polubione kreacje z tego angle'a.`} onClick={() => pick(g.key)}>
          <span>{g.wybrany ? g.nazwa : <em>{g.nazwa}</em>}</span><b>{g.n}</b></button></li>)}</ul>}
      {bez.length > 0 && <p className="own-liked-rest">Angle'e bez polubionej kreacji: {bez.slice(0, 8).map((a, i) => <span key={a.id}>{i ? ", " : ""}<button type="button" className="inline-action" aria-pressed={!onlyLiked && filtr === a.id} onClick={() => pick(a.id,false)}>{a.nazwa}</button></span>)}{bez.length > 8 ? "…" : ""}</p>}
      {bezGrupy > 0 && onGroup && <Button size="sm" variant="outline" className="own-liked-group" disabled={locked} title="Kreacje bez wybranego angle'a mają każda własny opis. AI połączy te, które uderzają w ten sam ból, w jeden angle." onClick={onGroup}><Sparkles /> Pogrupuj angle'e ({bezGrupy})</Button>}
    </details>}
    {(filtr || onlyLiked) && <p className="own-liked-filter">{filtr ? `Pokazuję tylko ${onlyLiked?"polubione ":""}kreacje z angle'a „${nazwaFiltra ?? "wybranego"}”` : "Pokazuję tylko polubione kreacje do kampanii"} <button type="button" className="inline-action" onClick={() => onFiltr?.(null,false)}>Pokaż wszystkie</button></p>}
  </section>;
}

function Creatives({ creatives, concepts, assets, rules, advice, locked, active, error, productId, onStart, onAct, pending = 0, pendingAspect = "4:5", queue = null, onRestartFresh, busy = false, liked = null, emptyMessage, olderToggle = null }: {
  creatives: Creative[]; concepts: Concept[]; assets: AssetRow[]; rules: Rule[]; advice: RuleAdvice | null; locked: boolean; active: boolean; error: string; productId: string; onStart: Start; onAct: Act;
  pending?: number; pendingAspect?: string; queue?: Queue | null; onRestartFresh?: (q: Queue) => void; busy?: boolean; liked?: ReactNode; emptyMessage?: string; olderToggle?: ReactNode;
}) {
  const byConcept = new Map(concepts.map(c => [c.id, c]));
  const mime = new Map(assets.map(a => [a.id, a.mime_type ?? ""]));
  const rendered = new Set(creatives.map(c => c.concept_id));
  // Pomysły bez grafiki (np. sprzed rysowania od razu) — jednym kliknięciem dorysowujemy do 10.
  const waiting = concepts.filter(c => !rendered.has(c.id) && !c.excluded && isImage(c) && !["variation", "upload"].includes(c.source));
  return <section className="own-results" aria-label="Kreacje">
    <div className="own-results-head"><h3>Kreacje{creatives.length ? ` (${creatives.length})` : ""}</h3>{olderToggle}</div>
    {active && (queue?.reason
      // Limit konta i odmowa puli bramki to nie przeciążenie: tytuł mówi, gdzie zajrzeć (shared/failure-reason.ts).
      ? <StatusNote tone="warning" title={["model_overloaded", "rate_limit", "model_pool_unavailable"].includes(queue.reason) ? `${queue.reason === "model_overloaded" ? "Model AI chwilowo przeciążony" : classifyFailure("", queue.reason).title}${queue.retry_at ? ` — kolejna próba o ${hour(queue.retry_at)}` : ""}` : `AI czeka na wznowienie${queue.retry_at ? ` o ${hour(queue.retry_at)}` : ""}`}
          actions={queue.own && onRestartFresh ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onRestartFresh(queue)}>Spróbuj teraz</Button> : undefined}
          details={`To nie kolejka do maszyny: ${["rate_limit", "model_pool_unavailable"].includes(queue.reason) ? classifyFailure("", queue.reason).hint : "dostawca modelu AI odrzuca teraz zlecenia („model is at capacity”)."} Środowisko samo ponawia po 1, 5 i 15 minutach, potem co 30 minut. „Spróbuj teraz” zatrzyma czekanie i zleci to samo od razu, w nowej rozmowie — jeśli model już działa, ruszy bez czekania.`}>
          {["model_overloaded", "rate_limit"].includes(queue.reason) ? "Dostawca AI odrzuca teraz zlecenia — zlecenie nie przepadło, ruszy przy kolejnej próbie." : "Poprzednia próba została przerwana — środowisko ją wznowi."}{queue.attempt ? ` Próba ${queue.attempt}.` : ""}
        </StatusNote>
      : queue
      ? <StatusNote tone={queue.minutes >= 15 ? "warning" : "running"} title={`Czeka w kolejce na maszynę AI${queue.minutes ? ` (${queue.minutes} min)` : ""}`}
          actions={queue.continued && queue.own && onRestartFresh ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onRestartFresh(queue)}>Zacznij w nowej rozmowie</Button> : undefined}
          details={queue.continued ? "To kontynuacja wcześniejszej rozmowy z AI, więc musi trafić na tę samą maszynę. Nowa rozmowa ruszy na pierwszej wolnej maszynie — AI dostanie kreację wyjściową w poleceniu." : undefined}>
          {queue.minutes >= 15 ? "Maszyna AI jest zajęta innymi zadaniami — zlecenie jeszcze się nie zaczęło." : "Zlecenie ruszy, gdy maszyna AI się zwolni."}
        </StatusNote>
      : <StatusNote tone="running" title="Trwa zlecenie dla tego produktu">„Popraw”, „Podobne” i „Narysuj ponownie” odblokują się po nim.</StatusNote>)}
    {liked}
    <RulesBox rules={rules} advice={advice} hasCreatives={creatives.some(c => c.status === "done" && !!c.asset_id)} locked={locked} active={active} productId={productId} onStart={onStart} onAct={onAct} />
    {waiting.length > 0 && <div className="own-waiting"><span>Pomysły bez grafiki: {waiting.length}</span>
      <Button size="sm" variant="outline" disabled={locked} onClick={() => void onStart({ job: "render", concept_ids: waiting.slice(0, 10).map(c => c.id) })}><Sparkles /> Narysuj</Button></div>}
    {!creatives.length && !pending ? <p className="own-empty">{emptyMessage ?? "Tu pojawią się kreacje."}</p>
      : <div className="own-grid">{Array.from({ length: pending }, (_, n) => <PendingTile key={`pending-${n}`} aspect={pendingAspect} />)}{creatives.map(c => <CreativeTile key={c.id} creative={c} concept={byConcept.get(c.concept_id)} video={(mime.get(c.asset_id ?? "") ?? "").startsWith("video/")}
        locked={locked} active={active} error={error} productId={productId} onStart={onStart} onAct={onAct} />)}</div>}
  </section>;
}

/**
 * Zasady dla wszystkich kreacji: wpisujesz raz, np. „przed i po: ta sama kanapa”, a panel
 * sprawdza gotowe kreacje i rysuje od nowa tylko te, które ją łamią. Nowe kreacje też jej pilnują.
 */
function RulesBox({ rules, advice, hasCreatives, locked, active, productId, onStart, onAct }: {
  rules: Rule[]; advice: RuleAdvice | null; hasCreatives: boolean; locked: boolean; active: boolean; productId: string; onStart: Start; onAct: Act;
}) {
  const [text, setText] = useState("");
  const [when, setWhen] = useState("");
  const [open, setOpen] = useState(false);
  // „Popraw z AI”: doradca przepisuje zasadę tak, żeby generator i ocena ją rozumiały.
  // Propozycję pokazujemy tylko dla zasady wysłanej w tej sesji ekranu — nie starą z poprzedniego zlecenia.
  const [asked, setAsked] = useState("");
  const improve = async () => { const ok = await onStart({ job: "rule_advice", tresc: text.trim(), kiedy: when.trim() }); if (ok) setAsked(text.trim()); };
  const proposal = asked && advice && !active ? advice : null;
  const useProposal = () => { if (!proposal) return; setText(proposal.tresc); setWhen(proposal.kiedy ?? ""); setAsked(""); };
  const enabled = rules.filter(r => r.aktywna);
  const apply = (confirmed = false) => onStart({ job: "rules_apply" }, undefined, confirmed);
  const add = async () => {
    const tresc = text.trim(), kiedy = when.trim();
    // Dodanie zasady przy gotowych kreacjach od razu je poprawia — potwierdzenie przed zapisem obejmuje oba kroki.
    if (hasCreatives && !(await confirmGeneration({ ...ownJobSpec({ job: "rules_apply" }, undefined, []), title: "Dodać zasadę i poprawić kreacje?", ok: "Dodaj i popraw" }))) return;
    let saved = false;
    await onAct(async () => { await api(`/api/products/${productId}/own/rules`, { tresc, kiedy }); saved = true; });
    if (!saved) return;
    setText(""); setWhen(""); setOpen(false);
    if (hasCreatives) await apply(true);
  };
  // Zwinięte jak inne rzadkie ustawienia; złamanie zasady widać na kafelku kreacji („Łamie zasady”).
  return <details className="own-rules link-list" aria-label="Zasady dla wszystkich kreacji">
    <summary>Zasady dla wszystkich kreacji{enabled.length ? ` (${enabled.length})` : ""}</summary>
    {!rules.length && !open && <p className="own-hint">Wpisz raz — panel poprawi kreacje, które ją łamią, i będzie jej pilnował przy nowych.</p>}
    {rules.length > 0 && <ol className="own-rules-list">{rules.map(r => <li key={r.id} data-off={r.aktywna ? undefined : ""}>
      <span>{r.tresc}{r.kiedy ? <em> — gdy: {r.kiedy}</em> : null}</span>
      <button type="button" disabled={locked} onClick={() => void onAct(() => api(`/api/products/${productId}/own/rules/${r.id}`, { aktywna: !r.aktywna }, "PATCH"))}>{r.aktywna ? "Wyłącz" : "Włącz"}</button>
      <button type="button" disabled={locked} aria-label={`Usuń zasadę ${r.numer}`} onClick={() => void onAct(() => api(`/api/products/${productId}/own/rules/${r.id}`, undefined, "DELETE"))}>Usuń</button>
    </li>)}</ol>}
    {open && <div className="own-panel">
      <Textarea aria-label="Nowa zasada" rows={2} maxLength={600} value={text} onChange={e => setText(e.target.value)} placeholder="np. Przed i po: ta sama kanapa w tym samym kolorze — po lewej z sierścią, po prawej czysta." />
      <input aria-label="Kiedy stosować" maxLength={300} value={when} onChange={e => setWhen(e.target.value)} placeholder="Kiedy (opcjonalnie), np. kreacje „przed i po”" />
      {asked && active && <p className="own-hint" role="status">AI przerabia zasadę…</p>}
      {proposal && <div className="own-rule-advice" role="status">
        {proposal.ok && proposal.tresc === asked ? <p>AI: zasada jest jasna — możesz ją dodać bez zmian.</p> : <>
          <p><strong>Propozycja AI:</strong> {proposal.tresc}{proposal.kiedy ? <em> — gdy: {proposal.kiedy}</em> : null}</p>
          {proposal.uwagi && <p className="own-hint">{proposal.uwagi}</p>}
          <div className="own-pair"><Button size="sm" variant="outline" onClick={useProposal}>Użyj tej wersji</Button><Button size="sm" variant="ghost" onClick={() => setAsked("")}>Zostaw moją</Button></div>
        </>}
        {proposal.powtarza ? <p className="own-hint">To samo mówi już zasada nr {proposal.powtarza}.</p> : null}
      </div>}
      <div className="own-pair">
        <Button size="sm" disabled={locked || text.trim().length < 3} onClick={() => void add()}>{hasCreatives ? "Dodaj i popraw kreacje" : "Dodaj zasadę"}</Button>
        <Button size="sm" variant="outline" disabled={locked || text.trim().length < 3} onClick={() => void improve()}><Sparkles /> Popraw z AI</Button>
        <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setAsked(""); }}>Anuluj</Button>
      </div>
      {hasCreatives && <p className="own-hint">Panel narysuje od nowa tylko kreacje łamiące zasady; „Cofnij” przywraca poprzednią wersję.</p>}
    </div>}
    {!open && <div className="own-pair">
      <Button size="sm" variant="outline" disabled={locked} onClick={() => setOpen(true)}>Dodaj zasadę</Button>
      {enabled.length > 0 && hasCreatives && <Button size="sm" variant="ghost" disabled={locked} onClick={() => void apply()}>Sprawdź i popraw kreacje pod zasady</Button>}
    </div>}
  </details>;
}

/** Puste miejsce na kreację, która właśnie powstaje — gotowa zajmie jego miejsce. */
function PendingTile({ aspect }: { aspect: string }) {
  return <article className="own-tile" aria-label="Kreacja w przygotowaniu">
    <div className="own-tile-media own-skeleton" style={{ aspectRatio: aspect.replace(":", " / ") }}><span><Loader2 className="animate-spin" size={16} /> Powstaje…</span></div>
  </article>;
}

function CreativeTile({ creative: c, concept, video, locked, active, error, productId, onStart, onAct }: {
  creative: Creative; concept?: Concept; video: boolean; locked: boolean; active: boolean; error: string; productId: string; onStart: Start; onAct: Act;
}) {
  const [panel, setPanel] = useState<"" | "fix" | "similar" | "film">("");
  // Błąd zlecenia pokazujemy przy przycisku, który je wysłał — nie tylko na górze strony.
  const [failed, setFailed] = useState(false);
  const [fix, setFix] = useState("");
  const [scope,setScope]=useState<'copy'|'graphic'|'all'>('all');
  const [mode, setMode] = useState<Mode>("blisko");
  const [many, setMany] = useState(3);
  const [filmScope, setFilmScope] = useState<"all" | "speech" | "shots">("all");
  const status = statusOf(c, concept);
  const film = isFilm(concept);
  const rendering = status.tone === "busy";
  const listen = film && !rendering && !!c.asset_id && !!c.review?.awaiting_listen && !c.review.ready && !c.review.quality_blocked;
  // „Obejrzałem i odsłuchałem — przyjmij mimo uwag”: uwagi AI nie mają ostatniego słowa, zostają przy filmie.
  // Zdjęcie z wadą, która została po poprawce autora, przyjmuje się tak samo („Obejrzałem — przyjmij mimo uwag”).
  // Zdjęcia nie przyjmuje się ręcznie — uwagi AI to plakietka; „przyjmij mimo uwag” zostaje tylko przy filmie.
  const override = film && !listen && !rendering && !!c.asset_id && !!c.review && !c.review.ready && (list(c.review.issues).length > 0 || !!c.review.quality_blocked);
  const notes = tylkoUwagiAI(c, concept);
  const [showNotes, setShowNotes] = useState(false);
  const uploaded = concept?.source === "upload";
  const url = image(c.asset_id);
  const toggle = (p: "fix" | "similar" | "film") => { setFailed(false); setPanel(panel === p ? "" : p); };
  const close = (ok: boolean) => { setFailed(!ok); if (ok) { setPanel(""); setFix(""); } };
  const panelError = failed && error ? <p className="own-note" data-bad role="alert">{error}</p> : null;
  return <article className="own-tile" aria-label={`Kreacja ${c.numer}`}>
    <div className="own-tile-media" style={url ? undefined : { aspectRatio: (concept?.aspect ?? "4:5").replace(":", " / ") }}>
      {url ? video ? <video src={url} controls preload="metadata" playsInline aria-label={`Wideo ${c.numer}`} />
        : <a href={url} target="_blank" rel="noreferrer"><img src={thumbUrl(url, 640)} alt={`Kreacja ${c.numer}`} loading="lazy" /></a>
        : <div className="own-placeholder">{rendering && <Loader2 className="animate-spin" />}</div>}
      {status.label && <span className="own-badge" data-tone={status.tone}>{status.label}</span>}
      {notes && <button type="button" className="own-badge own-ai-notes" aria-expanded={showNotes} title={list(c.review?.issues).join("; ")} onClick={() => setShowNotes(v => !v)}><TriangleAlert size={12} aria-hidden /> Uwagi AI</button>}
      {/* Ulubiona — kampania pokazuje ją pierwszą i zaznacza na start. */}
      {c.asset_id && <button type="button" className="fav-heart" aria-pressed={!!c.ulubiona} title={c.ulubiona ? "Ulubiona — kampania zaznaczy ją na start" : "Dodaj do ulubionych — kampania zaznaczy ją na start"}
        aria-label={`${c.ulubiona ? "Usuń z ulubionych" : "Dodaj do ulubionych"}: kreacja ${c.numer}`} onClick={() => void onAct(() => api(`/api/products/${productId}/own/creatives/${c.id}/favorite`, { value: !c.ulubiona }))}><Heart /></button>}
    </div>
    {film && concept?.slogan && <p className="own-note own-look">{concept.slogan}</p>}
    {film && concept?.produkcja && <details className="more-options"><summary>Scenariusz</summary><p className="own-script">{concept.produkcja}</p></details>}
    {concept?.copy_pl?.primary_text&&<details className="more-options"><summary>Tekst posta</summary><p>{concept.copy_pl.primary_text}</p></details>}
    {concept?.wyglad && <p className="own-note own-look">{concept.wyglad}</p>}
    {concept?.warning && <p className="own-note" data-warn>{concept.warning}</p>}
    {notes && showNotes && <p className="own-note" data-warn>{list(c.review?.issues).join("; ")}</p>}
    {status.tone === "warn" && list(c.review?.issues).length > 0 && <p className="own-note">{list(c.review?.issues).join("; ")}</p>}
    {listen && <p className="manual-hint">Produkcja sprawdziła słowa, głośność i usta, ale nie słyszy głosu. Odsłuchaj cały film: brzmienie, emocje, pauzy. Brzmi sztucznie — „Popraw film”, zakres „Tekst i głos”.</p>}
    {c.review?.accepted_despite_issues && list(c.review.issues).length > 0 && <details className="more-options"><summary>Przyjęty mimo uwag ({list(c.review.issues).length})</summary><p className="own-note">{list(c.review.issues).join("; ")}</p></details>}
    {(status.tone === "bad" || film && !rendering) && c.error && <p className="own-note" data-bad>{c.error}</p>}
    {c.rules_result?.do_poprawy && <p className="own-note" data-bad>Łamie zasady: {list(c.rules_result.zasady).filter(z => z.zlamana).map(z => `${z.numer}${z.co ? ` (${z.co})` : ""}`).join("; ")}</p>}
    <div className="own-tile-actions">
      {rendering && active && !c.cancel_requested && !film && <Button size="sm" variant="ghost" onClick={() => void onAct(() => api(`/api/products/${productId}/own/creatives/${c.id}/cancel`, {}))}><Square /> Przerwij</Button>}
      {status.tone === "bad" && !uploaded && (concept?.medium ?? "obraz") === "obraz" && <Button size="sm" variant="ghost" disabled={locked} onClick={() => void onStart({ job: "rerender", creative_id: c.id })}><RotateCcw /> Narysuj ponownie</Button>}
      {listen && <Button size="sm" className="own-accept" disabled={locked} onClick={() => void onAct(() => api(`/api/products/${productId}/own/creatives/${c.id}/listened`, {}))}><Check /> Odsłuchałem — przyjmij</Button>}
      {override && <Button size="sm" variant="outline" className="own-accept" disabled={locked} title={`Uwagi to ocena AI; zostaną zapisane przy ${film ? "filmie, a film" : "zdjęciu, a zdjęcie"} trafi do kampanii.`}
        onClick={() => void onAct(() => api(`/api/products/${productId}/own/creatives/${c.id}/listened`, { despite_issues: true }))}><Check /> {film ? "Obejrzałem i odsłuchałem — przyjmij mimo uwag" : "Obejrzałem — przyjmij mimo uwag"}</Button>}
      {film && c.asset_id && !rendering && <Button size="sm" variant={panel === "film" ? "soft" : "ghost"} disabled={locked} onClick={() => toggle("film")}>Popraw film</Button>}
      {c.asset_id && !rendering && !video && <>
        <Button size="sm" variant={panel === "fix" ? "soft" : "ghost"} disabled={locked} onClick={() => toggle("fix")}>Popraw</Button>
        {!uploaded && <Button size="sm" variant={panel === "similar" ? "soft" : "ghost"} disabled={locked} onClick={() => toggle("similar")}>Podobne</Button>}
      </>}
      {list(c.versions).length > 1 && !rendering && <Button size="icon-sm" variant="ghost" title="Cofnij do poprzedniej wersji" aria-label={`Cofnij kreację ${c.numer}`} disabled={locked}
        onClick={() => void onAct(() => api(`/api/products/${productId}/own/creatives/${c.id}/undo`, {}))}><Undo2 /></Button>}
      {c.asset_id && !rendering && !video && <ForOtherProduct compact productId={productId} assetId={c.asset_id} aspect={concept?.aspect} />}
      {url && <a className="own-download" href={url} download={`kreacja-${c.numer}`} title="Pobierz" aria-label={`Pobierz kreację ${c.numer}`}><Download size={16} /></a>}
    </div>
    {panel === "fix" && <div className="own-panel">
      <Textarea aria-label="Co poprawić" rows={2} maxLength={1500} value={fix} onChange={e => setFix(e.target.value)} placeholder="Jedna rzecz, np. „logo w prawym dolnym rogu”." />
      <select aria-label="Zakres poprawki" value={scope} onChange={e=>setScope(e.target.value as typeof scope)}><option value="all">Tekst i grafika</option><option value="copy">Tylko tekst</option><option value="graphic">Tylko grafika</option></select>
      <Button size="sm" disabled={locked || fix.trim().length < 3} onClick={() => void onStart({ job: "correct", creative_id: c.id, text: fix.trim(),scope }).then(close)}>Popraw kreację</Button>
      {panelError}
    </div>}
    {panel === "film" && <div className="own-panel">
      <Textarea aria-label="Co poprawić w filmie" rows={3} maxLength={1500} value={fix} onChange={e => setFix(e.target.value)} placeholder="Np. „zakończenie mniej sprzedażowe”, „głos spokojniejszy”, „w 0:08 produkt ma złą końcówkę”." />
      <select aria-label="Zakres poprawki filmu" value={filmScope} onChange={e => setFilmScope(e.target.value as typeof filmScope)}><option value="all">Co trzeba</option><option value="speech">Tekst i głos</option><option value="shots">Konkretne ujęcia</option></select>
      <Button size="sm" disabled={locked || fix.trim().length < 3} onClick={() => void onStart({ job: "film_fix", creative_id: c.id, text: fix.trim(), scope: filmScope }).then(close)}>Popraw film</Button>
      <p className="manual-hint">Autor poprawia scenariusz, produkcja wymienia tylko to, czego dotyczy uwaga. Gotowe ujęcia i głos zostają.</p>
      {panelError}
    </div>}
    {panel === "similar" && <div className="own-panel">
      <select aria-label="Jak podobne" value={mode} onChange={e => setMode(e.target.value as Mode)}>{SIMILAR.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <div className="own-pair">
        <select aria-label="Ile podobnych" value={many} onChange={e => setMany(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map(i => <option key={i} value={i}>{i}</option>)}</select>
        <Button size="sm" disabled={locked} onClick={() => void onStart({ job: "variations", creative_id: c.id, mode, count: many }).then(close)}>Zrób podobne</Button>
      </div>
      {panelError}
    </div>}
  </article>;
}
