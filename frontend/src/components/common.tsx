import { memo, useEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from "react";
import { PROVIDER_CREDITS } from "../lib/issues";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleCheck,
  CircleAlert,
  Loader2,
  Lock,
  MoreHorizontal,
  Package,
  Pin,
} from "lucide-react";
import { StatusPill } from "./ui/status-pill";
import { api, errorText, fileUrl, isRunning, safeUrl, thumbUrl } from "../lib/api";
import { autoRetrying } from "../lib/auto-retry";
import type { Product, ProductMarket, ProductMarketState, ProductMarketStore, StageKey } from "../lib/types";
import { marketFlag, marketName, useMarket } from "../lib/market";
import { autopilotPaused, currentBlock, inProgress, lastUpdate, positionOf, trackOf, type TrackBlock, type TrackState } from "../lib/pipeline";
import { humanReason } from "../lib/issues";
import { DeleteProduct, RestoreProduct, deletedLabel } from "./delete-product";
import { NextStepBox, StepAction, nextStepOf, type NextStep } from "./next-step";
import { AutopilotButton, GATE_TABS, autopilotGateText, autopilotStageText } from "./autopilot";
import { competitorIdentity, competitorLabel } from "../../../shared/competitor";

export const stageDefinitions: {
  key: StageKey;
  name: string;
  short: string;
  description: string;
  action: string;
}[] = [
  {
    key: "ads",
    name: "Reklamy konkurencji",
    short: "Reklamy",
    description:
      "Najlepiej dopasowane reklamy dokładnie tego produktu i wnioski, które warto wykorzystać.",
    action: "Przeanalizuj reklamy",
  },
  {
    key: "store",
    name: "Sklep konkurencji",
    short: "Sklep",
    description:
      "Oferta, układ strony i materiały źródłowe — z planem ich odpowiedników dla naszej marki.",
    action: "Przeanalizuj sklep",
  },
  {
    key: "supplier",
    name: "Dostawcy na AliExpress",
    short: "AliExpress",
    description:
      "Porównanie dopasowania produktu, dostawy do Polski i kosztów.",
    action: "Znajdź dostawców",
  },
  {
    key: "research",
    name: "Research",
    short: "Research",
    description:
      "Pełny research: analiza strony, pogłębione badanie, karta awatara, brief oferty, przekonania i kluczowe fakty. Marka powstaje w następnym kroku.",
    action: "Zrób research",
  },
  {
    key: "brand",
    name: "Nasza marka",
    short: "Marka",
    description: "Nazwa, logo i spójny kierunek wizualny dla polskiego rynku.",
    action: "Stwórz markę",
  },
  {
    key: "creatives",
    name: "Reklamy naszej marki",
    short: "Nasze reklamy",
    description: "Różnorodne koncepty, gotowe kreacje, lektor i napisy.",
    action: "Stwórz reklamy",
  },
  {
    key: "own",
    name: "Własne kreacje",
    short: "Własne",
    description: "Generator z głównego panelu: pomysły z researchu, render z kontrolą produktu, poprawki, podobne, zasady i tekst do Meta.",
    action: "Stwórz własne kreacje",
  },
  {
    key: "page",
    name: "Podgląd strony",
    short: "Strona",
    description:
      "Projekt strony po polsku, z ofertą i materiałami naszej marki. Zakup pozostaje wyłączony w podglądzie.",
    action: "Przygotuj podgląd strony",
  },
];
export const statusLabels: Record<string, string> = {
  idle: "Do zrobienia",
  queued: "W kolejce",
  running: "W trakcie",
  completed: "Gotowe",
  complete: "Gotowe",
  partial: "Częściowy wynik",
  failed: "Wymaga uwagi",
  cancelled: "Zatrzymano",
  interrupted: "Przerwano",
  blocked: "Wymaga danych",
  // Zaplanowane automatyczne ponowienie (auto-recovery): spokojny stan w toku zamiast „Wymaga uwagi”.
  retrying: "Ponawiam",
};
export function Status({ status, label, tone }: { status?: string; /** Własny podpis zamiast ogólnego (np. „Brak reklam do kopii”). */ label?: string;
  /** Kolor stanu niezależny od etapu (np. marka gotowa, ale czeka na zatwierdzenie). */ tone?: "good" | "warn" | "bad" | "info" | "neutral" }) {
  const s = status ?? "idle";
  return (
    <StatusPill
      size="sm"
      tone={tone ??
        (s === "failed"
          ? "bad"
          : s === "partial" || s === "blocked" || s === "interrupted"
            ? "warn"
            : isRunning(s) || s === "retrying"
              ? "info"
              : s === "completed" || s === "complete"
                ? "good"
                : "neutral")
      }
      icon={!isRunning(s) && s !== "retrying"}
    >
      {(isRunning(s) || s === "retrying") && <Loader2 className="size-3 animate-spin" aria-hidden />}
      {label ?? statusLabels[s] ?? s}
    </StatusPill>
  );
}
export type NoteTone = "error" | "warning" | "info" | "running" | "success";
/**
 * Jedna wspólna notatka stanu: neutralna powierzchnia, mała kolorowa kropka,
 * krótki ludzki tytuł, najwyżej jedna linia opisu i akcje w wierszu. Szczegóły techniczne i dłuższe
 * wyjaśnienia czekają za „Szczegóły”. Zastępuje różowe i pomarańczowe skrzynki w całym panelu.
 */
export function StatusNote({
  tone = "info",
  title,
  children,
  details,
  actions,
  className = "",
}: {
  tone?: NoteTone;
  title: ReactNode;
  /** Jedna linia opisu (dłuższy tekst jest ucinany; pełny w podpowiedzi i w „Szczegóły”). */
  children?: ReactNode;
  details?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const plain = typeof children === "string" ? children : undefined;
  return (
    <div
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
      className={`status-note ${className}`}
      data-tone={tone}
    >
      <span className="status-note-mark" aria-hidden>
        {tone === "running" ? <Loader2 size={13} className="animate-spin" /> : <i />}
      </span>
      <div className="status-note-body">
        <strong className="status-note-title">{title}</strong>
        {children && <div className="status-note-text" title={plain}>{children}</div>}
        {(actions || details) && (
          <div className="status-note-foot">
            {actions}
            {details && (
              <details className="status-note-details">
                <summary>Szczegóły</summary>
                <div>{details}</div>
              </details>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
/** Dawne wywołania: ten sam wygląd co StatusNote (treść trafia do szczegółów, gdy jest dłuższa). */
export function Notice({
  title,
  children,
  error = false,
  warning = false,
}: {
  title: string;
  children?: ReactNode;
  error?: boolean;
  warning?: boolean;
}) {
  const short = typeof children === "string" && children.length <= 90;
  return (
    <StatusNote tone={error ? "error" : warning ? "warning" : "info"} title={title} details={children && !short ? children : undefined}>
      {short ? children : undefined}
    </StatusNote>
  );
}
/** Wyjaśnienie problemu etapu (explainIssue) jako StatusNote: tytuł, jedno zdanie, co dalej w szczegółach. */
export function IssueNote({ issue, tone = "warning", actions }: { issue: { title: string; description: string; nextStep?: string }; tone?: NoteTone; actions?: ReactNode }) {
  return (
    <StatusNote tone={tone} title={issue.title} actions={actions}
      details={issue.nextStep || issue.description.length > 80 ? <>{issue.description.length > 80 && <p>{issue.description}</p>}{issue.nextStep && <p>{issue.nextStep}</p>}</> : undefined}>
      {issue.description}
    </StatusNote>
  );
}
/**
 * Zwinięta część zakładki produktu: rzadkie opcje, alternatywy, historia
 * i szczegóły — ten sam wygląd co „Same linki” w Konkurencji. count — liczba w znaczku, hint — krótki stan obok tytułu.
 */
export function Fold({ title, count, hint, open, label, className = "", children }: {
  title: ReactNode; count?: number; hint?: ReactNode; open?: boolean; label?: string; className?: string; children: ReactNode;
}) {
  return (
    <details className={`link-list fold ${className}`} open={open} aria-label={label}>
      <summary>{title}{count != null && <span className="link-count">{count}</span>}{hint && <small className="fold-hint">{hint}</small>}</summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
/** Menu „⋯” na akcje drugorzędne (linki, Usuń). Zamyka się kliknięciem obok i klawiszem Escape. */
/** Rozwijane menu na <details> zamyka się kliknięciem obok i klawiszem Escape. */
export function useDismiss(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const outside = (event: PointerEvent) => { const menu = ref.current; if (menu?.open && !menu.contains(event.target as Node)) menu.open = false; };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && ref.current?.open) ref.current.open = false; };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [ref]);
}
/**
 * Menu „⋯” mieści się w panelu (nie wychodzi za lewą krawędź i nie nachodzi na notki): lista ma szerokość treści i otwiera się w lewo od „⋯”; gdy tam brakuje miejsca w przewijanym panelu (albo oknie) —
 * w prawo, a gdy nie mieści się po żadnej stronie — od lewej krawędzi panelu, najwyżej na jego szerokość (pozycje zawijają się).
 */
export function fitMenu(menu: HTMLDetailsElement) {
  delete menu.dataset.fit;
  menu.style.removeProperty("--menu-max");
  menu.style.removeProperty("--menu-shift");
  const pop = menu.querySelector<HTMLElement>(".more-menu-pop"), summary = menu.querySelector("summary");
  if (!menu.open || !pop || !summary) return;
  let clip = menu.parentElement;
  while (clip && clip !== document.body && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
  const bound = clip && clip !== document.body ? clip.getBoundingClientRect() : { left: 0, right: window.innerWidth };
  const at = summary.getBoundingClientRect(), width = pop.getBoundingClientRect().width;
  if (!width || width <= at.right - bound.left - 8) return;
  menu.dataset.fit = "start";
  if (width <= bound.right - at.left - 8) return;
  // Nie mieści się przy „⋯” po żadnej stronie: lista od lewej krawędzi panelu, najwyżej na jego szerokość.
  const room = bound.right - bound.left - 16;
  menu.style.setProperty("--menu-shift", `${Math.round(bound.left + 8 - at.left)}px`);
  if (width > room) menu.style.setProperty("--menu-max", `${Math.floor(room)}px`);
}
export function MoreMenu({ label = "Więcej akcji", children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDismiss(ref);
  return (
    <details ref={ref} className={`more-menu ${className}`} onToggle={(event) => fitMenu(event.currentTarget)}>
      <summary aria-label={label} title={label}><MoreHorizontal size={17} aria-hidden /></summary>
      <div className="more-menu-pop">{children}</div>
    </details>
  );
}
/** Przycisk z listą opcji (filtry Produktów) — w każdym miejscu panelu ten sam: nazwa z wyborem, po kliknięciu
 *  opcje z polem wyboru (kwadrat — kilka naraz, kółko — jedna). Wybór jednej opcji zamyka listę. */
export type MenuOption = { key: string; label: string; hint?: string; status?: StatusKey };
export function FilterMenu({ label, active, align, disabled, title, className = "", onToggle, children }: {
  label: ReactNode; active?: boolean; align?: "end"; disabled?: boolean; title?: string; className?: string;
  /** Otwarcie i zamknięcie listy (np. szkic wyboru krajów wraca do zapisanego przy otwarciu). */
  onToggle?: (open: boolean) => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDismiss(ref);
  return (
    <details ref={ref} className={`filter-menu ${className}`} data-active={active || undefined} data-align={align} data-disabled={disabled || undefined}
      onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}>
      <summary title={title} aria-disabled={disabled || undefined} onClick={disabled ? (event) => event.preventDefault() : undefined}>{label}<ChevronDown size={14} aria-hidden /></summary>
      <div className="filter-menu-pop" role="menu" onClick={(event) => { if ((event.target as HTMLElement).closest('[role="menuitemradio"]') && ref.current) ref.current.open = false; }}>
        {children}
      </div>
    </details>
  );
}
export function FilterOption({ option, on, count, multi = true, disabled, icon, onClick }: { option: MenuOption; on: boolean; count?: number; multi?: boolean; disabled?: boolean;
  /** Miniatura przed nazwą (np. zdjęcie koloru produktu). */ icon?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" role={multi ? "menuitemcheckbox" : "menuitemradio"} aria-checked={on} className="filter-option" disabled={disabled} onClick={onClick}>
      <span className="filter-check" data-round={!multi || undefined}>{on && <Check size={12} strokeWidth={3} aria-hidden />}</span>
      {option.status && <i className="status-dot" data-status={option.status} aria-hidden />}
      {icon}
      <span className="filter-option-text">{option.label}{option.hint && <small>{option.hint}</small>}</span>
      {count != null && <span className="filter-count">{count}</span>}
    </button>
  );
}
/** Stan pracy rynku produktu po polsku (podpowiedź flagi, chipy krajów w produkcie). */
export const MARKET_STATE_LABELS: Record<ProductMarketState, string> = { working: "Generuje się", done: "Gotowe", error: "Błąd", idle: "Bez reklam" };
/** Sklep kraju w podpowiedzi flagi (wersje językowe sklepu). */
const MARKET_STORE_LABELS: Record<ProductMarketStore, string> = { live: "live", publish: "czeka na publikację", working: "w budowie", blocked: "wstrzymany" };
const marketTitle = (m: ProductMarket) => `${marketName(m.id)}: ${MARKET_STATE_LABELS[m.state]}${m.store ? ` · sklep: ${MARKET_STORE_LABELS[m.store]}` : ""}`;
/** Flaga kraju (emoji) z kodem języka przy Belgii i Szwajcarii; state — kropka stanu pracy rynku (bez kropki: brak pracy). */
export function MarketFlag({ market, state, title }: { market: { id: string; country?: string }; state?: ProductMarketState; title?: string }) {
  const { flag, lang } = marketFlag(market);
  return (
    <span className="market-flag" data-state={state} title={title}>
      <span className="market-flag-emoji" aria-hidden>{flag}</span>{lang && <small aria-hidden>{lang}</small>}
      {state && state !== "idle" && <i aria-hidden />}
      {title && <span className="sr-only">{title}</span>}
    </span>
  );
}
/** Kraje produktu: flaga z kropką
 *  stanu (generuje się, gotowe, błąd), kraj i stan w podpowiedzi. max — tyle flag, reszta jako „+N”. */
export function MarketFlags({ markets, max }: { markets?: ProductMarket[]; max?: number }) {
  // Nazwy krajów przychodzą z /api/markets — wiersze listy są w memo, więc flagi same odświeżają się po ich wczytaniu.
  useMarket();
  if (!markets?.length) return null;
  const shown = max && markets.length > max ? markets.slice(0, max) : markets;
  const hidden = markets.slice(shown.length);
  return (
    <span className="market-flags">
      {shown.map((m) => <MarketFlag key={m.id} market={m} state={m.state} title={marketTitle(m)} />)}
      {hidden.length > 0 && <small className="market-more" title={hidden.map(marketTitle).join(", ")}>+{hidden.length}</small>}
    </span>
  );
}
/** Dwa panele z własnym przewijaniem: po lewej podsumowanie i akcje, po prawej wyniki. Poniżej ~1000 px jeden pod drugim. */
export function Panes({ side, children, sideLabel = "Podsumowanie", mainLabel, fill = false, className = "" }: {
  side: ReactNode; children: ReactNode; sideLabel?: string; mainLabel?: string; fill?: boolean; className?: string;
}) {
  return (
    <div className={`panes ${className}`}>
      <aside className="pane pane-side" aria-label={sideLabel}>{side}</aside>
      <section className={`pane pane-main ${fill ? "pane-fill" : ""}`} aria-label={mainLabel}>{children}</section>
    </div>
  );
}
// Grupy bloków: konkurencja, dostawca, nasze etapy, wyjście na rynek (Strona FB i kampania).
const GROUP_OF: Record<string, string> = { ads: "k", store: "k", supplier: "d", facebook: "m", campaign: "m" };
/** Ścieżka produktu: jeden mały blok na etap, w kolejności pracy. Stan i nazwa w podpowiedzi. */
export function StageTrack({ track }: { track: TrackBlock[] }) {
  return (
    <ol className="stage-track" aria-label="Etapy produktu">
      {track.map((block, index) => (
        <li key={block.key} className="track-block" data-state={block.state}
          data-gap={index > 0 && (GROUP_OF[block.key] ?? "n") !== (GROUP_OF[track[index - 1].key] ?? "n") || undefined}
          title={`${block.label}: ${block.note}`} aria-label={`${block.label}: ${block.note}`}>
          {block.state === "done" ? <Check size={10} strokeWidth={3} aria-hidden /> : <i aria-hidden />}
        </li>
      ))}
    </ol>
  );
}
/** Ikona stanu etapu w zakładkach produktu: ✓ gotowe, kółko w toku, ! błąd, kropka — decyzja, kłódka — brak warunków. */
export function StageStateIcon({ state }: { state?: TrackState }) {
  if (state === "done") return <Check className="tab-state" data-state="done" size={13} strokeWidth={2.6} aria-hidden />;
  if (state === "running") return <Loader2 className="tab-state animate-spin" data-state="running" size={13} aria-hidden />;
  if (state === "error") return <CircleAlert className="tab-state" data-state="error" size={13} strokeWidth={2.4} aria-hidden />;
  if (state === "attention") return <span className="tab-state tab-state-dot" data-state="attention" aria-hidden />;
  if (state === "locked") return <Lock className="tab-state" data-state="locked" size={12} aria-hidden />;
  return null;
}
export function ExternalLink({
  href,
  children,
  className = "",
}: {
  href?: unknown;
  children: ReactNode;
  className?: string;
}) {
  const url = safeUrl(href);
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`external-link ${className}`}
    >
      {children}
      <ArrowUpRight size={15} aria-hidden />
    </a>
  ) : null;
}
export function Loading({ label = "Wczytywanie…" }: { label?: string }) {
  return (
    <div role="status" className="loading">
      <Loader2 className="animate-spin" size={23} aria-hidden />
      {label}
    </div>
  );
}
export function Blank({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="blank">
      <Package size={32} strokeWidth={1.3} aria-hidden />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function ProductImage({
  product,
  large = false,
}: {
  product: Product;
  large?: boolean;
}) {
  const ad = product.ad ?? {};
  const image = thumbUrl(
    product.image_url ??
      ad.image_url ??
      ad.thumbnail_url ??
      ad.thumbnail ??
      ad.image ??
      ad.creative?.thumbnail_url ??
      ad.media?.[0]?.thumbnail_url,
    large ? 320 : 96,
  );
  return (
    <div className={`product-image ${large ? "product-image-large" : ""}`}>
      {image ? (
        <img
          src={image}
          alt={product.name}
          loading="lazy"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      ) : (
        <Package size={large ? 54 : 34} strokeWidth={1.2} aria-hidden />
      )}
    </div>
  );
}
/** Stan researchu, marki i kopii reklam na karcie produktu. Research rusza po kliknięciu albo z autopilota (▶). */
export function researchState(product: Pick<Product, "stages">): { label: string; tone: "good" | "warn" | "bad" | "info" | "neutral" } | null {
  const research = product.stages?.find((stage) => stage.key === "research");
  const brand = product.stages?.find((stage) => stage.key === "brand");
  const approval = brand?.result?.approval?.status;
  const copies = product.stages?.find((stage) => stage.key === "creatives");
  // Zaplanowane automatyczne ponowienie to praca w toku, nie „wymaga uwagi”.
  const busy = (stage?: { status?: string; next_auto_retry_at?: string | null }) => isRunning(stage?.status) || autoRetrying(stage);
  if (busy(copies)) return { label: "Kopiowanie reklam trwa", tone: "info" };
  // „Gotowe” tylko, gdy kopie naprawdę są (nie przy 0 kopii).
  if (approval === "approved" && copies?.result?.creative_flow === "copy_v1") {
    const made = Array.isArray(copies.result.creatives) ? copies.result.creatives.length : 0;
    if (made > 0) return { label: copies.status === "completed" ? "Kopie reklam gotowe" : `Kopie reklam: ${made} gotowe`, tone: "good" };
    return PROVIDER_CREDITS.test(JSON.stringify(copies.result.missing_requirements ?? ""))
      ? { label: "Kopie reklam: brak kredytów Higgsfield", tone: "bad" }
      : { label: "Kopie reklam: nie powstała żadna", tone: "warn" };
  }
  if (busy(brand)) return { label: "Marka powstaje", tone: "info" };
  if (busy(research)) return { label: "Research trwa", tone: "info" };
  if (approval === "pending") return { label: "Marka czeka na zatwierdzenie", tone: "warn" };
  if (approval === "approved") return { label: "Marka zatwierdzona", tone: "good" };
  if (research?.status === "completed" || research?.completed_result) return { label: "Research gotowy", tone: "good" };
  if (research && research.status !== "idle") return { label: "Research wymaga uwagi", tone: "warn" };
  return null;
}
const ago = (iso?: string) => {
  if (!iso) return "";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "przed chwilą";
  if (minutes < 60) return `${minutes} min temu`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} godz. temu`;
  return new Date(iso).toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
};
/**
 * Stan produktu na liście: każdy produkt ma
 * dokładnie jeden stan, a linia stanu na karcie mówi, dlaczego. Ten sam stan liczy filtr „Stan” i grupy listy.
 */
export type StatusKey = "error" | "you" | "working" | "idle";
export const STATUSES: { key: StatusKey; label: string; hint: string }[] = [
  { key: "error", label: "Błąd", hint: "Etap stanął na błędzie: wznów go albo popraw dane." },
  { key: "you", label: "Czeka na Ciebie", hint: "Nic się nie generuje, a dalej potrzebna jest Twoja decyzja albo kliknięcie (np. wybór marki, „Znajdź dostawcę”, publikacja sklepu)." },
  { key: "working", label: "Generuje się", hint: "AI albo agent pracuje teraz nad produktem albo etap czeka w kolejce." },
  { key: "idle", label: "Bez zadań", hint: "Nic się nie generuje i nic nie czeka na Ciebie." },
];
export type ProductStatus = { key: StatusKey; label: string; step: NextStep | null; tab?: string };
const statuses = new WeakMap<object, ProductStatus>();
/** Stan liczony raz na obiekt produktu (jak ścieżka w pipeline.ts). */
export function productStatus(product: Product): ProductStatus {
  let status = statuses.get(product);
  if (!status) { status = computeStatus(product); statuses.set(product, status); }
  return status;
}
function computeStatus(product: Product): ProductStatus {
  if (product.deleted_at) return { key: "idle", label: deletedLabel(product.deleted_at, product.delete_reason), step: null };
  const track = trackOf(product);
  // Autopilot (▶) sam robi następne kroki — to praca w toku, nie krok dla Ciebie; stojący na Twojej decyzji — „Czeka
  // na Ciebie: zatwierdź cenę” i klik prowadzi do zakładki decyzji.
  const pilot = product.autopilot, gate = autopilotGateText(pilot);
  if (pilot?.enabled) return gate ? { key: "you", label: gate, step: null, tab: GATE_TABS[pilot.gate!] } : { key: "working", label: autopilotStageText(pilot), step: null };
  const step = nextStepOf(product);
  if (autopilotPaused(product) && (!step || step.kind === "start"))
    return { key: "you", label: `Autopilot zatrzymany: ${humanReason(product.autopilot!.paused_reason!)}`, step: null, tab: product.autopilot?.paused_stage ?? undefined };
  if (step) return { key: step.tone === "bad" ? "error" : "you", label: step.label, step, tab: step.tab };
  const block = currentBlock(product, track), line = (item: TrackBlock) => `${item.label} · ${item.note}`;
  const failed = track.find(item => item.state === "error");
  if (failed) return { key: "error", label: `${failed.label}: ${failed.note}`, step: null, tab: failed.tab };
  // Etap w toku z podetapem: „Nasz sklep · 1/3 wygląd: odbiór”, „Strona FB · w kolejce, start 16:58”.
  const running = block?.state === "running" ? block : track.find(item => item.state === "running");
  if (running) return { key: "working", label: line(running), step: null, tab: running.tab };
  if (inProgress(product, track)) return { key: "working", label: "Etap w toku", step: null };
  const waiting = block?.state === "attention" ? block : track.find(item => item.state === "attention");
  if (waiting) return { key: "you", label: line(waiting), step: null, tab: waiting.tab };
  // Poprzedni etap gotowy, a następny nie rusza sam (np. „Nasze reklamy”, „Nasz sklep”) — też czeka na Ciebie.
  if (block?.state === "todo") return { key: "you", label: `Następny krok: ${block.label}`, step: null, tab: block.tab };
  const state = researchState(product);
  return { key: "idle", label: positionOf(product, track) === "live" ? "Kampania działa" : state?.label ?? "Nic do zrobienia", step: null };
}
// Zakładki produktu; Strona FB i kampania mają panel kampanii, więc z listy otwierają „Nasz sklep”.
const PRODUCT_TABS = new Set(["ads", "store", "supplier", "research", "brand", "creatives", "own", "page"]);
/** Zakładka, w której produkt otwiera się z listy: ta, o której mówi linia stanu (albo etap, na którym produkt jest). */
export function openTabOf(product: Product, status = productStatus(product)): string | undefined {
  const tab = status.tab ?? currentBlock(product)?.tab;
  return !tab ? undefined : PRODUCT_TABS.has(tab) ? tab : "page";
}
/** Nazwa naszej marki z etapu Marka, także roboczej, czekającej na zatwierdzenie. */
export function ourBrand(product: Pick<Product, "stages">): { name: string; logo?: string } {
  const brand = product.stages?.find(stage => stage.key === "brand");
  const result = brand?.status === "completed" ? brand.result : brand?.completed_result ?? brand?.result;
  const name = typeof result?.name === "string" ? result.name.trim() : "";
  return { name, logo: name && result?.logo_asset_id ? fileUrl(`/api/assets/${result.logo_asset_id}`) : undefined };
}
export const ourBrandName = (product: Pick<Product, "stages">) => ourBrand(product).name;
/** Konkurent, na którym się wzorujemy (shared/competitor.ts): nazwa marki, inaczej domena sklepu, inaczej @profil — nigdy nasza marka. */
const competitorNames = new WeakMap<object, string>();
export function competitorName(product: Product): string {
  let name = competitorNames.get(product);
  if (name === undefined) { const label = competitorLabel(competitorIdentity(product)); name = label && label !== ourBrandName(product) ? label : ""; competitorNames.set(product, name); }
  return name;
}
/** Jedna linia stanu w kolorze stanu z filtra: krok z akcją, praca w toku albo spokojny opis. */
function CardStatus({ product, status, onOpen, onChanged }: { product: Product; status: ProductStatus; onOpen: (id: string, tab?: string) => void; onChanged?: () => void }) {
  if (product.deleted_at) return <p className="card-status">{status.label}</p>;
  if (status.step) return <NextStepBox product={product} onOpen={onOpen} onChanged={onChanged} tone={status.key === "error" ? "bad" : "warn"} />;
  if (status.key === "working") return <p className="card-status" data-status="working" title={status.label}><Loader2 className="size-3 animate-spin" aria-hidden /> {status.label}</p>;
  if (status.key === "idle") return <p className="card-status" data-status="idle" title={status.label}>{status.label}</p>;
  return <button type="button" className="card-status" data-status={status.key} title={status.label} onClick={() => onOpen(product.id, openTabOf(product, status))}><i aria-hidden />{status.label}</button>;
}
function CardMenu({ product, onChanged }: { product: Product; onChanged?: () => void }) {
  const store = safeUrl(product.landing_page), ad = safeUrl(product.share_url);
  if (!store && !ad && !onChanged) return null;
  return (
    <MoreMenu label={`Więcej akcji: ${product.name}`}>
      {/* Link sklepu własnego produktu to zwykle oferta AliExpress, a źródłem produktu z Instagrama jest rolka marki. */}
      <ExternalLink href={product.landing_page} className="more-menu-item">{/aliexpress\./i.test(product.landing_page ?? "") ? "Oferta AliExpress" : "Sklep konkurencji"}</ExternalLink>
      <ExternalLink href={product.share_url} className="more-menu-item">{(product.ad as any)?.source === "instagram" ? "Rolka na Instagramie" : "Reklama źródłowa"}</ExternalLink>
      {onChanged && (product.deleted_at ? <RestoreProduct productId={product.id} onDone={onChanged} /> : <DeleteProduct productId={product.id} productName={product.name} onDone={onChanged} />)}
    </MoreMenu>
  );
}
/** Pinezka: produkt w sekcji „Przypięte”. */
function PinProduct({ product, onChanged }: { product: Product; onChanged?: () => void }) {
  const on = !!product.pinned_at;
  if (!onChanged || product.deleted_at) return null;
  const toggle = async () => { try { await api(`/api/products/${product.id}/pin`, { value: !on }); onChanged(); } catch (e) { window.alert(errorText(e)); } };
  return <button type="button" className="pin-product" aria-pressed={on} title={on ? "Przypięty na górze — kliknij, żeby odpiąć" : "Przypnij na górze listy"}
    aria-label={`${on ? "Odepnij" : "Przypnij na górze"}: ${product.name}`} onClick={() => void toggle()}><Pin aria-hidden /></button>;
}
/** Oznaczenie „Wybrany do kampanii”: filtr listy; drugi klik zdejmuje. Mały przełącznik w stopce, nie duży przycisk. */
const toggleCampaignReady = async (product: Product, onChanged: () => void) => {
  try { await api(`/api/products/${product.id}/campaign-ready`, { value: !product.campaign_ready_at }); onChanged(); } catch (e) { window.alert(errorText(e)); }
};
function CampaignReady({ product, onChanged }: { product: Product; onChanged?: () => void }) {
  const on = !!product.campaign_ready_at;
  if (!onChanged || product.deleted_at) return null;
  const toggle = () => toggleCampaignReady(product, onChanged);
  return <button type="button" className="campaign-ready" aria-pressed={on} title={on ? "Wybrany do kampanii — kliknij, żeby zdjąć" : "Oznacz jako wybrany do kampanii"}
    aria-label={`${on ? "Zdejmij oznaczenie „wybrany do kampanii”" : "Oznacz jako wybrany do kampanii"}: ${product.name}`} onClick={() => void toggle()}><CircleCheck aria-hidden />{on ? "Wybrany do kampanii" : "Do kampanii"}</button>;
}
/** Nasza marka (jeśli już jest) wyróżniona, potem marka konkurencji i skąd produkt jest. */
function CardMeta({ product }: { product: Product }) {
  const ours = ourBrandName(product);
  const source = (product.ad as any)?.source === "instagram" ? "z Instagrama" : (product.ad as any)?.manual ? "dodany ręcznie" : "";
  const competitor = competitorName(product);
  const rest = [competitor ? `${ours ? "wzór: " : ""}${competitor}` : "", product.dismissed ? "pominięty" : "", source].filter(Boolean).join(" · ");
  if (!ours && !rest) return null;
  return <p className="card-meta" title={[ours && `Nasza marka: ${ours}`, competitor && `Konkurencja: ${competitor}`].filter(Boolean).join(" · ") || undefined}>
    {ours && <b>{ours}</b>}{ours && rest ? " · " : ""}{rest}
  </p>;
}
/** Klik w puste miejsce karty otwiera produkt; przyciski, linki i menu „⋯” działają po swojemu. */
const openOnClick = (open: () => void) => (event: MouseEvent<HTMLElement>) => {
  if ((event.target as HTMLElement).closest("button, a, summary, details, input, textarea, select, label, [role='dialog']")) return;
  open();
};
type ItemProps = {
  product: Product;
  onOpen: (id: string, tab?: string) => void;
  /** Po usunięciu, przywróceniu albo kroku z wiersza lista się odświeża. Bez niej nie ma „Usuń”. */
  onChanged?: () => void;
  /** Produkt otwarty w panelu obok listy. */
  selected?: boolean;
  /** Ostatnio otwierany — żeby po powrocie było widać, gdzie skończyłeś. */
  last?: boolean;
};
/** Karta propozycji w „Szukaj z AI”: miniatura, nazwa, marki, ścieżka etapów, linia stanu, dowody i „Otwórz produkt”. */
export function ProductCard({
  product,
  onOpen,
  onChanged,
  children,
}: Omit<ItemProps, "selected" | "last"> & {
  /** Dodatkowa treść pod stanem karty (np. dowody i ocena w „Szukaj z AI”). */
  children?: ReactNode;
}) {
  const track = trackOf(product), status = productStatus(product);
  const open = () => onOpen(product.id, openTabOf(product, status));
  return (
    <article className="product-card" data-status={status.key} data-dismissed={product.dismissed || undefined}>
      <div className="product-card-top">
        <ProductImage product={product} />
        <div className="min-w-0 flex-1">
          <button type="button" className="card-title" onClick={open} title={product.name}>{product.name}</button>
          <CardMeta product={product} />
        </div>
        <PinProduct product={product} onChanged={onChanged} />
        <CardMenu product={product} onChanged={onChanged} />
      </div>
      <div className="card-track"><StageTrack track={track} /><AutopilotButton product={product} onChanged={onChanged} compact /></div>
      <CardStatus product={product} status={status} onOpen={onOpen} onChanged={onChanged} />
      {children}
      <div className="product-card-footer">
        <span>{product.days_active != null ? `Reklama aktywna ${product.days_active} dni` : ago(lastUpdate(product))}</span>
        <CampaignReady product={product} onChanged={onChanged} />
        <button type="button" onClick={open} className="open-product">Otwórz produkt <ArrowUpRight size={15} aria-hidden /></button>
      </div>
    </article>
  );
}
/** „Do kampanii” na liście: pole wyboru w stałej kolumnie. */
function CampaignCheck({ product, onChanged }: { product: Product; onChanged?: () => void }) {
  const on = !!product.campaign_ready_at;
  if (!onChanged || product.deleted_at) return null;
  return <button type="button" role="checkbox" aria-checked={on} className="campaign-check" title={on ? "Wybrany do kampanii — kliknij, żeby odznaczyć" : "Zaznacz jako wybrany do kampanii"}
    aria-label={`Do kampanii: ${product.name}`} onClick={() => void toggleCampaignReady(product, onChanged)}>{on && <Check aria-hidden />}</button>;
}
/** Kolumny listy produktów: ten sam układ ma nagłówek nad listą i każdy wiersz. */
export const ROW_COLUMNS: { key: string; label: string; hint?: string }[] = [
  { key: "product", label: "Produkt" },
  { key: "brand", label: "Nasza marka", hint: "Marka, którą budujemy dla tego produktu (etap Marka)" },
  { key: "competitor", label: "Wzorujemy się na", hint: "Marka konkurencji, której reklamy i sklep są wzorem" },
  { key: "track", label: "Etapy", hint: "Konkurencja · AliExpress · Research · Marka · Reklamy · Sklep · Strona FB · Kampania — najedź na kwadrat, żeby zobaczyć stan" },
  { key: "markets", label: "Kraje", hint: "Kraje, dla których powstają reklamy produktu — kropka: generuje się, gotowe albo błąd; najedź na flagę, żeby zobaczyć stan" },
  { key: "status", label: "Stan" },
  { key: "action", label: "Akcja", hint: "Co możesz zrobić od razu; resztę otwiera klik w wiersz" },
  { key: "campaign", label: "Do kampanii" },
  { key: "tools", label: "" },
];
/**
 * Wiersz listy produktów: stałe kolumny z nagłówkami,
 * tekst się zawija, stan i akcja zawsze w tym samym miejscu; klik w wiersz otwiera produkt obok listy.
 */
export const ProductRow = memo(function ProductRow({ product, onOpen, onChanged, selected, last }: ItemProps) {
  const track = trackOf(product), status = productStatus(product), brand = ourBrand(product), competitor = competitorName(product);
  const open = () => onOpen(product.id, openTabOf(product, status));
  return (
    <article className="product-row" data-product-id={product.id} data-status={status.key} data-dismissed={product.dismissed || undefined}
      data-pinned={!!product.pinned_at || undefined} data-last={last || undefined} aria-current={selected || undefined} onClick={openOnClick(open)}>
      <div className="row-product" data-col="product">
        <ProductImage product={product} />
        <span className="min-w-0">
          <button type="button" className="row-title" onClick={open}>{product.name}</button>
          {product.dismissed && <span className="row-note">pominięty</span>}
        </span>
      </div>
      <div className="row-cell" data-col="brand">{brand.name ? <span className="row-brand">{brand.logo && <img src={thumbUrl(brand.logo, 96)} alt="" />}{brand.name}</span> : <span className="row-empty">—</span>}</div>
      <div className="row-cell" data-col="competitor">{competitor || <span className="row-empty">—</span>}</div>
      <div className="row-track" data-col="track"><StageTrack track={track} /></div>
      <div className="row-markets" data-col="markets">{product.markets?.length ? <MarketFlags markets={product.markets} /> : <span className="row-empty">—</span>}</div>
      <div className="row-status" data-col="status" data-status={status.key}>{status.key === "working" ? <Loader2 className="animate-spin" aria-hidden /> : <i aria-hidden />}<span>{status.label}</span></div>
      <div className="row-action" data-col="action"><StepAction product={product} onChanged={onChanged} /></div>
      <div className="row-check" data-col="campaign"><CampaignCheck product={product} onChanged={onChanged} /></div>
      {/* Stałe miejsca na pinezkę, autopilota i „⋯”: ikony nie przesuwają się, gdy któraś nie dotyczy produktu. */}
      <div className="row-tools" data-col="tools">
        <span><PinProduct product={product} onChanged={onChanged} /></span>
        <span><AutopilotButton product={product} onChanged={onChanged} compact /></span>
        <span><CardMenu product={product} onChanged={onChanged} /></span>
      </div>
    </article>
  );
});
/** Pozycja wąskiej listy obok otwartego produktu: miniatura, nazwa i linia stanu; klik otwiera produkt obok. */
export const ProductItem = memo(function ProductItem({ product, onOpen, selected, last }: ItemProps) {
  const status = productStatus(product);
  const open = () => onOpen(product.id, openTabOf(product, status));
  return (
    <article className="product-item" data-product-id={product.id} data-status={status.key} data-dismissed={product.dismissed || undefined}
      data-last={last || undefined} aria-current={selected || undefined} onClick={openOnClick(open)}>
      <ProductImage product={product} />
      <div className="min-w-0">
        <div className="item-title"><button type="button" className="card-title" onClick={open} title={product.name}>{product.name}</button><MarketFlags markets={product.markets} max={4} /></div>
        <p className="item-status" title={status.label}>{status.key === "working" ? <Loader2 className="animate-spin" aria-hidden /> : <i aria-hidden />}<span>{status.label}</span></p>
      </div>
      {(product.pinned_at || product.campaign_ready_at) && <span className="item-marks">
        {product.pinned_at && <span title="Przypięty"><Pin aria-hidden /></span>}
        {product.campaign_ready_at && <span title="Wybrany do kampanii" data-tone="good"><CircleCheck aria-hidden /></span>}
      </span>}
    </article>
  );
});
export function StepIcon({
  status,
  number,
}: {
  status?: string;
  number: number;
}) {
  return (
    <span className={`step-icon ${status === "completed" ? "step-done" : ""}`}>
      {status === "completed" ? (
        <Check size={16} />
      ) : isRunning(status) ? (
        <Loader2 size={16} className="animate-spin" />
      ) : (
        number
      )}
    </span>
  );
}
