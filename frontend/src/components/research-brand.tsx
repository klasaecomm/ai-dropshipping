import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, Boxes, Check, ChevronDown, FileText, ImagePlus, ListChecks, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "./ui/button";
import { FilterMenu, FilterOption, Fold, Panes, StatusNote } from "./common";
import { Textarea } from "./ui/textarea";
import { Markdown } from "./markdown";
import { ResearchScreens } from "./research-screens";
import { api, fileUrl, thumbUrl } from "../lib/api";
import { usePolling } from "../lib/poll";
import type { Asset } from "../lib/types";
import { paletteColors } from "../lib/palette";
import { TIME, type GenerationSpec } from "../lib/generation";

// Marka z researchu: operatorka wybiera zestaw (paleta + logo w tej palecie) i zatwierdza markę.

export const RESEARCH_STEP_LABELS = [
  "Odczyt strony konkurencji",
  "Analiza strony sprzedażowej",
  "Metodyka researchu",
  "Plan badania rynku",
  "Pogłębiony research rynku",
  "Raport jako podstawa dokumentów",
  "Karta awatara",
  "Brief oferty",
  "Zasady przekonań",
  "Niezbędne przekonania",
  "Kluczowe fakty",
];
const DOCUMENTS: [string, string][] = [
  ["raport_asset_id", "Raport z researchu"],
  ["awatar_asset_id", "Karta awatara"],
  ["oferta_asset_id", "Brief oferty"],
  ["przekonania_asset_id", "Niezbędne przekonania"],
  ["analiza_asset_id", "Analiza strony konkurencji"],
];
// Promptów i wiedzy panel nie pokazuje: „Prompt badawczy” nie ma przycisku dokumentu.
const FACTS: [string, string][] = [
  ["audience", "Klient"],
  ["pains", "Bóle"],
  ["desires", "Pragnienia"],
  ["objections", "Obiekcje"],
  ["beliefs", "Przekonania"],
  ["big_idea", "Wielka idea"],
  ["ump", "Mechanizm problemu"],
  ["ums", "Mechanizm rozwiązania"],
];
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const assetLink = (id: string) => fileUrl(`/api/assets/${id}`);

export function ResearchSteps({ step, running, done, singleSession = false }: { step: number; running: boolean; done: boolean; singleSession?: boolean }) {
  const labels = singleSession ? ["Odczyt strony konkurencji", "Badanie rynku i przygotowanie dokumentów", "Zapis gotowych dokumentów"] : RESEARCH_STEP_LABELS;
  return <ol className="research-steps">{labels.map((label, index) => {
    const number = index + 1;
    const state = done || number < step ? "done" : running && number === step ? "active" : "todo";
    return <li key={label} data-state={state}>
      <span aria-hidden="true">{state === "done" ? <Check size={14} /> : state === "active" ? <Loader2 size={14} className="animate-spin" /> : number}</span>
      {label}
    </li>;
  })}</ol>;
}

type ResearchPane = "facts" | "anatomy" | "screens" | string;
// Krótkie fakty (jedno zdanie) i listy faktów. Listy (zamiast wąskich kart z osobnym „Wszystkie”) to rozwijane sekcje na całą szerokość: nagłówek z liczbą i pierwszym punktem, po rozwinięciu cała lista w kolumnach.
const TEXT_FACTS = ["audience", "big_idea", "ump", "ums"];
function FactSection({ label, items, open }: { label: string; items: unknown[]; open?: boolean }) {
  return <details className="fact-section" open={open || undefined}>
    <summary><span className="fact-label">{label}</span><span className="link-count">{items.length}</span><span className="fact-preview">{String(items[0] ?? "")}</span><ChevronDown size={16} aria-hidden /></summary>
    <ul className="fact-items">{items.map((item, index) => <li key={index}>{String(item)}</li>)}</ul>
  </details>;
}
/**
 * Research w dwóch panelach: po lewej jedno menu — kluczowe fakty, budowa produktu,
 * dokumenty i Twoje screeny; po prawej wybrany widok w czytelnej szerokości. Fakty są zwięzłe: zdania na górze, listy po trzy punkty.
 */
export function ResearchView({ result, step, running, message, singleSession = false, sideTop, productId, screens = false }: {
  result: any; step: number; running: boolean; message?: string; singleSession?: boolean;
  sideTop?: ReactNode; productId?: string; screens?: boolean;
}) {
  const [pane, setPane] = useState<ResearchPane>("facts");
  const facts = result?.key_facts ?? {};
  const documents = result?.documents ?? {};
  const has = (key: string) => list(facts[key]).length > 0 || typeof facts[key] === "string" && !!facts[key];
  const shownFacts = FACTS.filter(([key]) => has(key));
  const textFacts = shownFacts.filter(([key]) => TEXT_FACTS.includes(key) || !Array.isArray(facts[key]));
  const listFacts = shownFacts.filter(([key]) => !textFacts.some(([k]) => k === key));
  const shownDocs = DOCUMENTS.filter(([key]) => typeof documents[key] === "string");
  const doc = shownDocs.find(([key]) => key === pane);
  const item = (key: ResearchPane, label: string, icon: ReactNode) => <button key={key} type="button" aria-current={pane === key ? "page" : undefined} onClick={() => setPane(key)}>{icon}{label}</button>;
  const side = <>
    {sideTop}
    {(result || screens && productId) && <nav className="doc-menu" aria-label="Research">
      {result && <>
        {item("facts", "Kluczowe fakty", <ListChecks size={14} aria-hidden />)}
        {productId && item("anatomy", "Budowa produktu", <Boxes size={14} aria-hidden />)}
        {shownDocs.length > 0 && <span className="pane-label">Dokumenty</span>}
        {shownDocs.map(([key, label]) => item(key, label, <FileText size={14} aria-hidden />))}
      </>}
      {screens && productId && <>
        <span className="pane-label">Twoje materiały</span>
        {item("screens", "Screeny do researchu", <ImagePlus size={14} aria-hidden />)}
      </>}
    </nav>}
  </>;
  const factText = (key: string) => Array.isArray(facts[key]) ? list(facts[key]).map(String).join(" ") : String(facts[key]);
  return <Panes side={side} mainLabel="Research">
    <div className="research-view">
      {pane !== "screens" && <>
        {!result && !running && !step && <p className="pane-empty visual-empty">Brak researchu. Po nim AI przygotuje markę do zatwierdzenia.</p>}
        {running && message && <p className="research-message">{message}</p>}
        {!result && (running || step > 0) && <ResearchSteps step={step} running={running} done={false} singleSession={singleSession} />}
        {result && pane === "anatomy" && productId ? <AnatomyView productId={productId} /> : result && (doc ? <DocumentView key={doc[0]} title={doc[1]} url={assetLink(documents[doc[0]])!} />
          : <div className="readable research-summary research-wide">
            <h3 className="readable-title">Kluczowe fakty</h3>
            {shownFacts.length ? <>
              {textFacts.length > 0 && <dl className="research-facts">{textFacts.map(([key, label]) => <div key={key} data-fact={key}><dt>{label}</dt><dd>{factText(key)}</dd></div>)}</dl>}
              {listFacts.length > 0 && <div className="research-fact-lists">{listFacts.map(([key, label], index) => <FactSection key={key} label={label} items={list(facts[key])} open={index === 0} />)}</div>}
            </> : <p className="side-text">Research nie ma zapisanych kluczowych faktów. Otwórz dokument z menu po lewej.</p>}
          </div>)}
      </>}
      {screens && productId && <div hidden={pane !== "screens"}><ResearchScreens productId={productId} onAdded={() => setPane("screens")} /></div>}
    </div>
  </Panes>;
}

type AnatomyCard = { product: string; parts: { name: string; location: string }[]; connections: { item: string; from: string; to: string }[]; in_use: string; storage: string;
  kit: { item: string; count: number }[]; never: string[]; uncertain: string[] };
/**
 * Karta budowy produktu: spisana ze wszystkich zdjęć oferty i filmu dostawcy, wklejana do każdego promptu
 * zdjęć sklepu i reklam. Teksty po angielsku, bo idą wprost do modelu obrazu.
 */
function AnatomyView({ productId }: { productId: string }) {
  const [data, setData] = useState<{ state: string; card: AnatomyCard | null; error: string | null } | null>(null);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  usePolling(() => api<{ state: string; card: AnatomyCard | null; error: string | null }>(`/api/products/${productId}/anatomy`).then((d) => { if (alive.current) { setData(d); setError(""); } }, (e) => { if (alive.current) setError(e instanceof Error ? e.message : String(e)); }), 30000, productId);
  const card = data?.card;
  return <div className="readable">
    <h3 className="readable-title">Budowa produktu</h3>
    {error && <StatusNote tone="error" title="Nie wczytano karty budowy">{error}</StatusNote>}
    {!data && !error && <p className="side-text">Wczytywanie…</p>}
    {data?.state === "none" && <p className="side-text">Karta powstaje po wyborze produktu u dostawcy.</p>}
    {data?.state === "pending" && <p className="side-text">AI spisuje budowę produktu ze wszystkich zdjęć oferty i filmu dostawcy (kilka minut).</p>}
    {data?.state === "failed" && <StatusNote tone="error" title="Karta budowy nie powstała">{data.error ?? "Spróbuje ponownie za pół godziny."}</StatusNote>}
    {card && <dl className="research-facts">
      <div><dt>Produkt</dt><dd>{card.product}</dd></div>
      <div><dt>Części</dt><dd><ul>{card.parts.map((p, i) => <li key={i}><b>{p.name}</b> — {p.location}</li>)}</ul></dd></div>
      {card.connections.length > 0 && <div><dt>Połączenia</dt><dd><ul>{card.connections.map((c, i) => <li key={i}><b>{c.item}</b>: {c.from} → {c.to}</li>)}</ul></dd></div>}
      <div><dt>W użyciu</dt><dd>{card.in_use}</dd></div>
      {card.storage && <div><dt>Do przechowania</dt><dd>{card.storage}</dd></div>}
      {card.kit.length > 0 && <div><dt>W zestawie</dt><dd><ul>{card.kit.map((k, i) => <li key={i}>{k.count}× {k.item}</li>)}</ul></dd></div>}
      <div><dt>Nigdy nie rysować</dt><dd><ul>{card.never.map((n, i) => <li key={i}>{n}</li>)}</ul></dd></div>
      {card.uncertain.length > 0 && <div><dt>Niepewne</dt><dd><ul>{card.uncertain.map((u, i) => <li key={i}>{u}</li>)}</ul></dd></div>}
    </dl>}
  </div>;
}

/** Dokument researchu (Markdown) wczytany i pokazany w prawym panelu, bez otwierania nowej karty. */
function DocumentView({ title, url }: { title: string; url: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    fetch(url, { credentials: "same-origin" }).then(async response => { if (!response.ok) throw new Error(String(response.status)); return response.text(); })
      .then(body => { if (alive) setText(body); }, () => { if (alive) setError("Nie udało się wczytać dokumentu."); });
    return () => { alive = false; };
  }, [url]);
  return <article className="readable doc-view">
    <header className="doc-view-head"><h3 className="readable-title">{title}</h3><a className="inline-action" href={url} target="_blank" rel="noreferrer">Otwórz osobno <ArrowUpRight size={14} aria-hidden /></a></header>
    {error ? <StatusNote tone="error" title={error} /> : text === null ? <p className="side-text"><Loader2 size={14} className="animate-spin inline" /> Wczytywanie…</p> : <Markdown text={text} />}
  </article>;
}

export type BrandChange =
  | { kind: "direction"; index: number }
  | { kind: "logo"; asset_id: string }
  | { kind: "remark"; part: "nazwa" | "kolory" | "logo" | "calosc"; text: string }
  | { kind: "name"; name: string }
  | { kind: "names" }
  | { kind: "palette"; index: number }
  /** Nowe zestawy; z name — w tym samym zleceniu nowa nazwa (logo zestawów od razu z nią). */
  | { kind: "palettes"; name?: string };

/**
 * Co zrobi zmiana marki, zgodnie z backendem (brand-session.ts
 * brandMode, visual-brand.ts): null — wybór już zapisanego (zestaw, wcześniejsze logo), bez rysowania i bez pytania.
 * Każda wersja z nowymi grafikami czeka na zatwierdzenie; same propozycje nazw nie zmieniają marki.
 */
export function brandChangeSpec(change: BrandChange, result: any): GenerationSpec | null {
  const name = String(result?.name ?? "");
  const sets = list(result?.sets).some(set => set?.logo_asset_id && set?.palette);
  const pending = "Nowa wersja czeka na Twoje zatwierdzenie.";
  // Panel pokazuje najnowszą propozycję; istniejące strony i gotowe kreacje nie są przy tym przebudowywane.
  const approved = !result?.approval || result.approval.status === "approved";
  const stays = approved ? " Nową propozycję zobaczysz w panelu do zatwierdzenia. Gotowe kreacje i strony sklepów nie są przebudowywane." : "";
  const history = `Obecna wersja${name ? ` „${name}”` : ""} w historii.${stays}`;
  const scope = "jedna marka na wszystkie kraje";
  switch (change.kind) {
    case "logo": return null;
    case "palette": {
      if (sets || !result?.logo_asset_id) return null;
      const option = list(result?.palette_options)[change.index];
      return { title: `Przemalować logo na paletę „${String(option?.nazwa ?? `Paleta ${change.index + 1}`)}”?`, creates: `Nowa wersja obecnego logo w tych kolorach; kształt i nazwa zostają. ${pending}`,
        keeps: "Poprzednie logo do przywrócenia.", time: TIME.logoFix, ok: "Przemaluj logo" };
    }
    case "palettes": {
      // Nowa nazwa z nowymi zestawami: jedno zlecenie zamiast zmiany nazwy i osobnych zestawów po kolei.
      const named = change.name?.trim();
      if (named) return { title: `Wygenerować markę „${named}” z nowymi kolorami?`,
        creates: `Nazwa „${named}” i 3 nowe zestawy — każdy z własną paletą i logo z tą nazwą. ${pending}`,
        keeps: `${history}${name ? ` „${name}” zostaje wśród propozycji nazw.` : ""}`, time: TIME.brandSets, scope: `3 palety i 3 logo — ${scope}`, ok: `Generuj markę „${named}”` };
      return { title: "Wygenerować nowe logo i kolory?", creates: `3 nowe zestawy — każdy z własną paletą i logo. ${pending}`,
        keeps: `Nazwa${name ? ` „${name}”` : ""} zostaje; obecne zestawy trafią do „Wcześniejsze wersje”.${stays}`,
        time: TIME.brandSets, scope: `3 palety i 3 logo — ${scope}`, ok: "Generuj logo i kolory" };
    }
    case "names": return { title: "Zaproponować nowe nazwy?", creates: "4 nowe propozycje nazwy, każda z wolną domeną .com.",
      keeps: "Obecna nazwa, logo i kolory bez zmian — nazwę zmienisz dopiero wyborem propozycji i zleceniem nowej wersji.", time: TIME.brandNames, ok: "Zaproponuj nazwy" };
    case "name": return { title: `Zmienić nazwę na „${change.name}”?`, creates: `${sets ? "Logo każdego z 3 zestawów" : "Trzy warianty logo"} narysowane od nowa z nazwą „${change.name}”. ${pending}`,
      keeps: `Palety, typ znaku i motyw zostają. ${history}`, time: TIME.brandName, scope: `${sets ? "3 logo" : "3 warianty logo"} — ${scope}`, ok: `Generuj logo „${change.name}”` };
    case "direction": { const direction = list(result?.directions)[change.index];
      return { title: `Wybrać kierunek „${String(direction?.name ?? "")}”?`, creates: `Nazwa, slogan i paleta tego kierunku oraz trzy nowe warianty logo. ${pending}`,
        keeps: "Obecna wersja w historii.", time: TIME.brand, ok: "Wybierz kierunek" }; }
    case "remark": {
      const text = change.text.length > 90 ? `„${change.text.slice(0, 88)}…”` : `„${change.text}”`;
      if (change.part === "logo") return { title: "Poprawić logo?", creates: `Jedna poprawiona wersja obecnego logo według uwagi ${text}. ${pending}`, keeps: "Reszta marki i poprzednie logo zostają.", time: TIME.logoFix, ok: "Popraw logo" };
      if (change.part === "nazwa") return { title: "Zmienić nazwę według uwagi?", creates: `Nowa nazwa i propozycje według uwagi ${text}, logo narysowane od nowa z nową nazwą. ${pending}`, keeps: "Palety i motyw logo zostają.", time: TIME.brandName, ok: "Zmień nazwę" };
      if (change.part === "kolory") return { title: "Zmienić kolory według uwagi?", creates: `3 nowe zestawy (paleta i logo) według uwagi ${text}. ${pending}`, keeps: `Nazwa${name ? ` „${name}”` : ""} zostaje; obecne zestawy w historii.`, time: TIME.brandSets, ok: "Zmień kolory" };
      return { title: "Przerobić całą markę według uwagi?", creates: `Nowe zestawy, a jeśli trzeba — także nowa nazwa, według uwagi ${text}. ${pending}`, keeps: "Obecna wersja w historii.", time: TIME.brandSets, ok: "Przerób markę" };
    }
  }
}

const ROLE_LABEL: Record<string, string> = { primary: "główny", secondary: "drugi", accent: "akcent", dark: "ciemny", bg: "tło", light: "jasny", text: "tekst" };
const colorTitle = (role: string, hex: string) => `${String(hex).toUpperCase()} · ${ROLE_LABEL[role] ?? role}`;

/** Kropki palety; kod koloru tylko w podpowiedzi. */
function Swatches({ palette }: { palette: Record<string, string> | undefined }) {
  return <div className="brand-swatches">{paletteColors(palette).map(([role, hex]) => <i key={role} title={colorTitle(role, hex)} style={{ backgroundColor: hex }} />)}</div>;
}
/** Paleta zestawu jako jeden pasek. */
function PaletteStrip({ palette, name }: { palette: Record<string, string>; name?: string }) {
  return <div className="brand-strip" role="img" aria-label={`Paleta${name ? ` „${name}”` : ""}: ${paletteColors(palette).map(([, hex]) => String(hex).toUpperCase()).join(", ")}`}>
    {paletteColors(palette).map(([role, hex]) => <i key={role} title={colorTitle(role, hex)} style={{ backgroundColor: hex }} />)}
  </div>;
}

/** Karta w siatce: zestaw (paleta + logo) albo — w marce sprzed zestawów — wariant logo. */
type BrandCard = { id: string; palette?: Record<string, string>; name: string; mood?: string; current: boolean; choose?: BrandChange };
/** Zestawy marki albo, dla wersji sprzed zestawów, obecne logo i jego warianty; reszta to wcześniejsze wersje. */
export function brandCards(result: any): { sets: boolean; cards: BrandCard[]; history: BrandCard[] } {
  const sets = list(result?.sets).filter(set => set?.logo_asset_id && set?.palette);
  if (sets.length) {
    const chosen = Number.isInteger(result?.chosen_set) && sets[result.chosen_set] ? result.chosen_set : 0;
    return {
      sets: true,
      cards: sets.map((set, index) => ({ id: String(set.logo_asset_id), palette: set.palette, name: String(set.palette_name ?? `Zestaw ${index + 1}`), mood: set.mood ? String(set.mood) : undefined, current: index === chosen, choose: { kind: "palette", index } })),
      history: list(result?.logo_candidates).filter(c => c?.asset_id && !sets.some(set => set.logo_asset_id === c.asset_id))
        .map(c => ({ id: String(c.asset_id), palette: c.palette, name: String(c.palette_name ?? c.style ?? "Logo"), mood: c.remark ? `Poprawka: ${c.remark}` : undefined, current: false, choose: { kind: "logo", asset_id: String(c.asset_id) } })),
    };
  }
  const currentId = result?.logo_asset_id ?? result?.logo_mark_asset_id;
  const others = list(result?.logo_candidates).filter(c => c?.asset_id && c.asset_id !== currentId && c.asset_id !== result?.logo_mark_asset_id)
    .map(c => ({ id: String(c.asset_id), name: String(typeof c.palette === "string" ? c.palette : c.style ?? "Logo"), mood: c.publication_ready === false ? "z zastrzeżeniami" : undefined, current: false, choose: { kind: "logo", asset_id: String(c.asset_id) } as BrandChange }));
  const current = currentId ? [{ id: String(currentId), palette: result?.palette, name: String(result?.palette_name ?? result?.logo_style ?? "Obecne logo"), current: true }] : [];
  return { sets: false, cards: [...current, ...others.slice(0, 2)], history: others.slice(2) };
}

function LogoImage({ assets, id, alt }: { assets: Map<string, Asset>; id: string; alt: string }) {
  const asset = assets.get(id);
  return asset ? <img src={thumbUrl(asset.url ?? `/api/assets/${asset.id}`, 640)} alt={alt} loading="lazy" /> : <span className="side-text">Brak pliku logo</span>;
}

type FixPart = "nazwa" | "kolory" | "logo" | "calosc";
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("pl-PL") === b.trim().toLocaleLowerCase("pl-PL");
/**
 * Zlecenie nowej wersji z panelu: nazwa (obecna, propozycja albo własna) i kolory (nowe albo obecne) dają JEDNĄ
 * zmianę — logo zawsze rysuje się od nowa z wybraną nazwą. null — nic do zlecenia (obecna nazwa i obecne kolory).
 */
export function brandDraftChange(current: string, chosen: string, newColors: boolean): BrandChange | null {
  const name = chosen.trim() && !sameName(chosen, current) ? chosen.trim() : "";
  if (!name) return newColors ? { kind: "palettes" } : null;
  return newColors ? { kind: "palettes", name } : { kind: "name", name };
}
const FIX_OK: Record<FixPart, string> = { logo: "Popraw logo", nazwa: "Zmień nazwę", kolory: "Zmień kolory", calosc: "Przerób markę" };

/**
 * Jeden panel zmiany marki.
 * „Nowa wersja”: nazwa z propozycjami i ich odświeżeniem w jednym miejscu, kolory i jedna akcja, która mówi, co powstanie.
 * „Popraw”: uwaga do części marki (logo zestawu, nazwa, kolory, całość). Kliknięcie nazwy tylko wybiera; zlecenie idzie dopiero
 * przyciskiem i potwierdzeniem. Szkic żyje do zlecenia — anulowane potwierdzenie go nie rusza, a w trakcie zmiany panelu nie ma.
 */
function BrandStudio({ result, visualOnly, chosenSet, busy, onChange }: {
  result: any; visualOnly: boolean; chosenSet?: string; busy: boolean; onChange: (change: BrandChange) => void;
}) {
  const name = String(result?.name ?? "");
  const options = list(result?.name_options).map(String).filter(option => option && !sameName(option, name));
  const [mode, setMode] = useState<"new" | "fix">("new");
  const [picked, setPicked] = useState("");
  const [own, setOwn] = useState("");
  const [colors, setColors] = useState<"new" | "keep">("new");
  const [part, setPart] = useState<FixPart>(chosenSet !== undefined ? "logo" : "nazwa");
  const [remark, setRemark] = useState("");
  const typed = own.trim();
  const chosen = typed || (options.includes(picked) ? picked : "");
  const named = chosen && !sameName(chosen, name) ? chosen : "";
  // Marka sprzed zestawów z kierunkami (bez visual_v1) zmienia tu tylko nazwę; obecne kolory przy obecnej nazwie to brak zmiany.
  const newColors = visualOnly && (!named || colors === "new");
  // Nazwa ma 2–30 znaków (backend BrandChange); w trakcie wpisywania krótszej przycisk czeka.
  const change = named.length === 1 ? null : brandDraftChange(name, named, newColors);
  // Krótko, żeby w wąskim panelu było widać wybraną nazwę: „markę” — nowe palety i logo, „logo” — obecne palety, logo z nową nazwą.
  const go = named ? <>Generuj {newColors ? "markę" : "logo"} „<b>{named}</b>”</> : newColors ? "Generuj nowe logo i kolory" : "Wybierz nową nazwę";
  const parts: [FixPart, string][] = [["logo", `Logo${chosenSet ? ` · ${chosenSet}` : ""}`], ["nazwa", visualOnly ? "Nazwa w logo" : "Nazwa i slogan"],
    ["kolory", visualOnly ? "Kolory — nowe zestawy" : "Kolory"], ["calosc", visualOnly ? "Całość — nazwa i zestawy" : "Całość — nowe kierunki"]];
  const submitFix = () => { if (remark.trim().length >= 3) onChange({ kind: "remark", part, text: remark.trim() }); };
  const chip = (option: string, on: boolean, pick: () => void, current = false) =>
    <button key={option} type="button" role="radio" className="brand-chip" aria-checked={on} data-active={on || undefined} data-current={current || undefined} disabled={busy}
      title={option} onClick={pick}>{option}{current && <small>obecna</small>}</button>;
  return <section className="brand-studio" aria-label="Zmiana marki">
    <div className="segmented" role="group" aria-label="Rodzaj zmiany">
      <button type="button" aria-pressed={mode === "new"} onClick={() => setMode("new")}>Nowa wersja</button>
      <button type="button" aria-pressed={mode === "fix"} onClick={() => setMode("fix")}>Popraw</button>
    </div>
    {mode === "new" ? <div className="brand-studio-body">
      <div className="brand-studio-field" role="group" aria-labelledby="brand-name-label">
        <div className="brand-studio-head">
          <span id="brand-name-label">Nazwa</span>
          <button type="button" className="inline-action" disabled={busy} title="Nowe propozycje nazwy z wolną domeną .com (bez zmiany marki)" onClick={() => onChange({ kind: "names" })}>
            <RefreshCw size={13} aria-hidden />{options.length ? "Inne propozycje" : "Zaproponuj nazwy"}</button>
        </div>
        <div className="brand-chips" role="radiogroup" aria-label="Nazwa nowej wersji">
          {name && chip(name, !named, () => { setPicked(""); setOwn(""); }, true)}
          {options.map(option => chip(option, !typed && picked === option, () => { setPicked(picked === option ? "" : option); setOwn(""); }))}
        </div>
        <label className="brand-own-name"><span className="sr-only">Własna nazwa</span>
          <input value={own} maxLength={30} disabled={busy} onChange={event => { setOwn(event.target.value); setPicked(""); }} placeholder="Własna nazwa" /></label>
      </div>
      {visualOnly && <div className="brand-studio-head">
        <span id="brand-colors-label">Kolory</span>
        <div className="segmented" role="group" aria-labelledby="brand-colors-label">
          <button type="button" aria-pressed={newColors} disabled={busy} onClick={() => setColors("new")}>Nowe</button>
          <button type="button" aria-pressed={!newColors} disabled={busy || !named} title={named ? "Palety zestawów zostają, logo z nową nazwą" : "Przy obecnej nazwie powstają nowe kolory"}
            onClick={() => setColors("keep")}>Obecne</button>
        </div>
      </div>}
      <Button size="sm" className="brand-go w-full" disabled={busy || !change} onClick={() => change && onChange(change)}>
        {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}<span className="brand-go-text">{go}</span></Button>
    </div>
    : <form className="brand-studio-body brand-fix" onSubmit={event => { event.preventDefault(); submitFix(); }}>
      <div className="brand-studio-head">
        <label htmlFor="brand-fix">Co poprawić</label>
        <FilterMenu label={<span className="filter-menu-text">{parts.find(([key]) => key === part)![1]}</span>} title="Co poprawić" align="end">
          {parts.map(([key, text]) => <FilterOption key={key} multi={false} option={{ key, label: text }} on={part === key} onClick={() => setPart(key)} />)}
        </FilterMenu>
      </div>
      <Textarea id="brand-fix" className="min-h-[64px] px-3 py-2 text-sm" value={remark} rows={2} maxLength={1500} disabled={busy} onChange={event => setRemark(event.target.value)}
        placeholder={part === "logo" ? "Np. pogrub nazwę, uprość znak" : part === "nazwa" ? "Np. cieplejsza i krótsza" : part === "kolory" ? "Np. jaśniejsze, bez różu" : "Np. bardziej premium"}
        title={part === "logo" ? "Poprawimy tylko to logo (przy zmianie koloru także jego paletę). Poprzednie zostaje do przywrócenia." : undefined} />
      <Button type="submit" size="sm" className="w-full" disabled={busy || remark.trim().length < 3}>{busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{FIX_OK[part]}</Button>
    </form>}
  </section>;
}

/**
 * Marka: po lewej nasza marka (nazwa, slogan, paleta, domena) i jeden panel zmiany
 * (nowa wersja albo poprawka); szczegóły starszej marki zwinięte. Po prawej zestawy do wyboru (bez kosztu) i wcześniejsze wersje.
 * Zatwierdzenie i „Wygeneruj nową wersję” stoją w pasku etapu (główna akcja i „⋯”).
 */
export function BrandView({ result, assets, active, busy, onChange, sideTop }: {
  result: any; assets: Map<string, Asset>; active: boolean; busy: boolean;
  onChange: (change: BrandChange) => void; sideTop?: ReactNode;
}) {
  const name = String(result?.name ?? "");
  const visualOnly = result?.brand_scope === "visual_v1";
  const { sets, cards, history } = brandCards(result);
  const chosen = cards.find(card => card.current);
  // Starsza marka (bez zestawów): palety do wyboru przemalowują obecne logo — jak dotąd.
  const legacyPalettes = !sets && visualOnly ? list(result?.palette_options).map((option: any, index: number) => ({ option, index })).filter(({ option }) => option?.palette) : [];
  const otherDirections = list(result?.directions).map((direction, index) => ({ direction, index })).filter(item => item.index !== result?.chosen_direction);
  const typography = result?.typography;
  // Domena .com nazwy z odczytu rejestratora przy wyborze nazwy — stan z chwili sprawdzenia; sklep sprawdza ponownie przed zakupem.
  const com: any = list(result?.domain_check?.results).find((r: any) => r?.name === name);
  const domain = com ? (com.exact_available ? `Wolna domena: ${com.exact}` : list(com.available).length ? `Wolna domena: ${list(com.available)[0]} (${com.exact} zajęta)` : "Brak wolnej domeny .com dla tej nazwy") : null;
  const facts = !visualOnly && (result?.positioning || result?.tone || list(result?.research_basis).length || result?.chosen_reason || result?.logo_choice_reason || result?.name_check?.domain);
  const side = <>
    {sideTop}
    <section className="visual-brand pane-section" aria-label="Marka">
      <div className="brand-title">
        <h3>{name}</h3>
        {result?.slogan && <p className="brand-slogan">{String(result.slogan)}</p>}
        {result?.palette && <div className="brand-title-palette"><Swatches palette={result.palette} />{result?.palette_name && <span>{String(result.palette_name)}</span>}</div>}
        {domain && <p className="side-text brand-domain">{domain}</p>}
      </div>
      {!visualOnly && typography?.headings?.family && <p className="side-text">Kroje: {typography.headings.family} (nagłówki) · {typography.body?.family} (tekst)</p>}
    </section>
    {!active && <BrandStudio result={result} visualOnly={visualOnly} chosenSet={chosen ? sets ? chosen.name : "" : undefined} busy={busy} onChange={onChange} />}
    {!active && (otherDirections.length > 0 || facts) && <Fold className="brand-details" title="Szczegóły marki">
      {otherDirections.length > 0 && <div className="brand-change">
        <h4>Inny kierunek przygotowany przez AI</h4>
        <div className="brand-options">{otherDirections.map(({ direction, index }) => <article key={index} className="brand-option">
          <strong>{String(direction.name)}</strong>
          {direction.slogan && <p className="brand-slogan">{String(direction.slogan)}</p>}
          {direction.positioning && <p className="text-sm text-muted-foreground">{String(direction.positioning)}</p>}
          <Swatches palette={direction.palette} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange({ kind: "direction", index })}>Wybierz ten kierunek</Button>
        </article>)}</div>
      </div>}
      {facts && <dl className="brand-facts">
        {result?.positioning && <div><dt>Pozycjonowanie</dt><dd>{String(result.positioning)}</dd></div>}
        {result?.tone && <div><dt>Ton</dt><dd>{String(result.tone)}</dd></div>}
        {list(result?.research_basis).length > 0 && <div><dt>Oparcie w researchu</dt><dd><ul>{list(result.research_basis).map((item, index) => <li key={index}>{String(item)}</li>)}</ul></dd></div>}
        {result?.chosen_reason && <div><dt>Dlaczego ten kierunek</dt><dd>{String(result.chosen_reason)}</dd></div>}
        {result?.logo_choice_reason && <div><dt>Dlaczego ten znak</dt><dd>{String(result.logo_choice_reason)}</dd></div>}
        {result?.name_check?.domain && <div><dt>Domena</dt><dd>{result.name_check.domain}: {result.name_check.dns_exists ? "ma już DNS — nazwa może być zajęta" : "brak DNS (dostępność do potwierdzenia)"}. Znaki towarowe wymagają ręcznego sprawdzenia.</dd></div>}
      </dl>}
    </Fold>}
  </>;
  const columns = Math.max(1, Math.min(cards.length, 3));
  return <Panes side={side} mainLabel={sets ? "Zestawy marki" : "Logo"} className="brand-v2">
    <div className="brand-main">
      {cards.length ? <div className="brand-sets" style={{ "--cols": columns } as CSSProperties}>{cards.map(card =>
        <article key={card.id} className="brand-set" data-current={card.current || undefined} aria-label={sets ? `Zestaw „${card.name}”` : `Logo: ${card.name}`}>
          <div className="brand-set-logo"><LogoImage assets={assets} id={card.id} alt={`Logo ${name}${card.palette ? ` w palecie „${card.name}”` : ""}`} /></div>
          {card.palette && <PaletteStrip palette={card.palette} name={card.name} />}
          <div className="brand-set-foot">
            <div className="brand-set-name"><strong>{card.name}</strong>{card.mood && <span title={card.mood}>{card.mood}</span>}</div>
            {card.current ? <span className="brand-set-current"><Check size={14} /> {sets ? "Wybrany" : "Obecne"}</span>
              : !active && card.choose && <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange(card.choose!)}>Wybierz</Button>}
          </div>
        </article>)}</div>
        : <p className="pane-empty visual-empty">{active ? "Zestawy pojawią się tutaj, gdy będą gotowe." : "Brak logo."}</p>}
      {/* Starsza marka: wybór palety przemalowuje obecne logo (jak dotąd); nowe marki mają zestawy. */}
      {!active && legacyPalettes.length > 0 && <section className="brand-legacy-palettes" aria-label="Palety">
        <h4 className="pane-label">Palety · wybór przemaluje obecne logo</h4>
        <div>{legacyPalettes.map(({ option, index }) => {
          const current = JSON.stringify(option.palette) === JSON.stringify(result?.palette);
          return <article key={index} className="brand-palette-option" data-current={current || undefined}>
            <PaletteStrip palette={option.palette} name={String(option.nazwa ?? "")} />
            <strong title={option.nastroj ? String(option.nastroj) : undefined}>{String(option.nazwa ?? `Paleta ${index + 1}`)}</strong>
            {current ? <span className="brand-set-current"><Check size={14} /> Obecna</span>
              : <Button size="sm" variant="ghost" disabled={busy} onClick={() => onChange({ kind: "palette", index })}>Wybierz</Button>}
          </article>;
        })}</div>
      </section>}
      {history.length > 0 && <details className="more-options brand-history">
        <summary>Wcześniejsze wersje ({history.length})</summary>
        <div className="brand-history-grid">{history.map(item => <article key={item.id} className="brand-history-item">
          <div className="brand-set-logo"><LogoImage assets={assets} id={item.id} alt={`Wcześniejsze logo ${name}`} /></div>
          {item.palette && <PaletteStrip palette={item.palette} name={item.name} />}
          <strong title={item.mood}>{item.name}</strong>
          {!active && item.choose && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onChange(item.choose!)}>Przywróć</Button>}
        </article>)}</div>
      </details>}
    </div>
  </Panes>;
}
