import type { ReactNode } from "react";
import {
  Download,
  ExternalLink as LinkIcon,
  File,
  Play,
  ArrowUpRight,
} from "lucide-react";
import { Panel, SectionHeading } from "./ui/section";
import { Badge } from "./ui/badge";
import { StatusPill } from "./ui/status-pill";
import { Blank, ExternalLink, Notice } from "./common";
import { date, fileUrl, number, safeUrl, thumbUrl } from "../lib/api";
import type { Asset, StageKey } from "../lib/types";

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown): string {
  return value == null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : Array.isArray(value)
          ? value.map(text).filter(Boolean).join(" · ")
          : "";
}
const labels: Record<string, string> = {
  exact_match: "Ten sam produkt",
  archived_at: "Data archiwizacji",
  missing_requirements: "Do uzupełnienia",
  page_sale: "Cena promocyjna na stronie",
  page_regular: "Cena regularna na stronie",
  product_json_price: "Cena w danych produktu",
  product_json_compare_at_price: "Cena porównawcza w danych produktu",
  displayed_price: "Wyświetlana cena",
  displayed_saving: "Wyświetlana oszczędność",
  displayed_reference_price: "Cena odniesienia",
  label: "Wariant oferty",
  countries: "Kraje emisji",
  used_count: "Liczba użyć",
  video_length_seconds: "Długość filmu (s)",
  performance_score_title: "Ocena GetHookd",
  hooks_and_formats: "Otwarcia i formaty reklam",
  matching_reason: "Dowody dopasowania",
  seller_rating: "Ocena sprzedawcy",
  source_asset_ids: "Materiały źródłowe",
  adaptation_plan: "Plan odpowiedników",
  missing_assets: "Brakujące materiały",
  transcript: "Transkrypcja",
  transcription: "Transkrypcja",
  visual_analysis: "Analiza obrazu",
  visual_evidence: "Obserwacje wizualne",
  positioning: "Pozycjonowanie marki",
  alternatives: "Pozostałe propozycje",
  analysis_references: "Wnioski z analizy",
  product_fidelity_check: "Wierność rzeczywistemu produktowi",
  missing: "Do uzupełnienia",
  rejected: "Odrzucone reklamy",
  criteria: "Kryteria wyboru",
  recommended_supplier_url: "Polecany dostawca",
  count_requested: "Zamówiona liczba kreacji",
  sections: "Sekcje",
  checked: "Sprawdzenie",
  source: "Źródło",
  details: "Szczegóły",
  assets: "Plan materiałów",
  observations: "Obserwacje",
  hooks: "Otwarcia",
  formats: "Formaty",
  promise: "Obietnica marki",
  mood: "Charakter marki",
  price: "Cena",
  currency: "Waluta",
  shipping_cost: "Koszt dostawy",
  delivery: "Dostawa",
  delivery_days: "Czas dostawy",
  match_confidence: "Pewność dopasowania",
  confidence: "Pewność",
  dropshipping_evidence: "Potwierdzenie dropshippingu",
  assumptions: "Założenia",
  estimated_margin: "Szacowana marża",
  rating: "Ocena",
  supplier_rating: "Ocena dostawcy",
  risks: "Ryzyka",
  reason: "Uzasadnienie",
  selection_reason: "Dlaczego ta reklama",
  variants: "Warianty",
  parameters: "Parametry",
  specifications: "Specyfikacja",
  active: "Aktywna",
  days_active: "Dni emisji",
  impressions: "Wyświetlenia",
  reach: "Zasięg",
  performance_score: "Wskaźnik GetHookd",
  title: "Tytuł",
  name: "Nazwa",
  role: "Rola w sprzedaży",
  content: "Treść",
  adaptation: "Plan dla naszej marki",
  purpose: "Zastosowanie",
  description: "Opis",
  notes: "Uwagi",
  strategy: "Strategia",
  hook: "Otwarcie",
  script: "Scenariusz",
  voiceover: "Lektor",
  cta: "Wezwanie do działania",
  format: "Format",
  concept: "Koncept",
  evidence: "Źródło oceny",
  status: "Status",
  checked_at: "Data sprawdzenia",
  claim: "Twierdzenie",
  finding: "Wniosek",
  offer: "Oferta",
  bundles: "Zestawy",
  benefits: "Korzyści",
  communication: "Komunikacja",
  typography: "Typografia",
  voice: "Ton komunikacji",
  tagline: "Hasło",
  url: "Link",
  source_url: "Źródło",
  rationale: "Uzasadnienie",
  available: "Dostępność",
  domain: "Domena",
  registry: "Rejestr",
  outcome: "Wynik",
  limitations: "Ograniczenia",
  recommendation: "Rekomendacja",
};
const technicalKeys = new Set([
  "id",
  "asset_id",
  "html_asset_id",
  "logo_asset_id",
  "source_asset_id",
  "subtitle_asset_id",
  "media_asset_ids",
  "session_id",
  "product_id",
  "request_id",
  "metadata",
  "model",
  "prompt",
  "input",
  "output_schema",
]);
export function ReadableValue({
  value,
  depth = 0,
}: {
  value: any;
  depth?: number;
}) {
  if (value == null)
    return (
      <span className="text-muted-foreground">Brak potwierdzonych danych</span>
    );
  if (typeof value === "boolean") return <span>{value ? "Tak" : "Nie"}</span>;
  if (typeof value !== "object") {
    const url = safeUrl(value);
    return url ? (
      <ExternalLink href={url}>{new URL(url).hostname}</ExternalLink>
    ) : (
      <span className="whitespace-pre-line">{String(value)}</span>
    );
  }
  if (Array.isArray(value))
    return (
      <ul className="result-list">
        {value.map((item, index) => (
          <li key={index}>
            <ReadableValue value={item} depth={depth + 1} />
          </li>
        ))}
      </ul>
    );
  return (
    <dl className={`readable-data ${depth > 1 ? "readable-data-nested" : ""}`}>
      {Object.entries(value)
        .filter(([key]) => !technicalKeys.has(key))
        .map(([key, val]) => (
          <div key={key}>
            <dt>{labels[key] ?? key.replaceAll("_", " ")}</dt>
            <dd>
              <ReadableValue value={val} depth={depth + 1} />
            </dd>
          </div>
        ))}
    </dl>
  );
}
export function AssetReviewStatus({ asset }: { asset: Asset }) {
  if (asset.kind !== "generated") return null;
  const review = asset.metadata?.visual_review;
  if (asset.metadata?.purpose === "logo")
    return (
      <div className="text-xs text-muted-foreground">
        Logo marki — ocena zgodności konstrukcji produktu nie dotyczy tego
        pliku.
      </div>
    );
  if (review?.product_match === false)
    return (
      <div className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 space-y-2">
        <p className="text-sm font-semibold text-destructive">
          Nie używać — niezgodny z produktem
        </p>
        <p className="text-xs text-muted-foreground">
          Ocena wykryła różnice względem rzeczywistego produktu. Ten plik wymaga
          poprawy.
        </p>
        {array(review.discrepancies).length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">
              Zobacz wykryte różnice
            </summary>
            <ul className="list-disc pl-4 mt-2 space-y-2 text-muted-foreground">
              {array(review.discrepancies).map((value, index) => (
                <li key={index}>{text(value)}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    );
  if (review?.publication_ready === false)
    return (
      <div className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 space-y-2">
        <p className="text-sm font-semibold text-destructive">
          Nie używać — wymaga poprawek
        </p>
        <p className="text-xs text-muted-foreground">
          Zgodność wyglądu produktu nie wystarcza do publikacji. Ocena wykryła
          problemy w tym materiale.
        </p>
        {array(review.publication_issues).length > 0 && (
          <ul className="list-disc pl-4 space-y-1 text-xs text-muted-foreground">
            {array(review.publication_issues).map((value, index) => (
              <li key={index}>{text(value)}</li>
            ))}
          </ul>
        )}
      </div>
    );
  if (review?.product_match !== true)
    return (
      <div className="rounded-lg border border-warning/25 bg-warning/5 p-3 space-y-1">
        <p className="text-sm font-semibold text-warning">Wymaga oceny</p>
        <p className="text-xs text-muted-foreground">
          Brak potwierdzonej oceny zgodności z produktem. Samo wygenerowanie
          pliku nie oznacza, że nadaje się do użycia.
        </p>
      </div>
    );
  const mime = asset.mime_type ?? asset.mime ?? "";
  const coverage = review.coverage;
  const imageOnly = mime.startsWith("image/");
  const label = imageOnly
    ? "Sprawdzono wygląd na obrazie"
    : coverage === "images_and_sampled_frames"
      ? "Sprawdzono wybrane klatki filmu"
      : "Sprawdzono zapisany zakres materiału";
  const note = imageOnly
    ? "Porównanie potwierdziło zgodność widocznych cech. Nie jest to test działania produktu."
    : coverage === "images_and_sampled_frames"
      ? "Zgodność dotyczy obejrzanych klatek, nie całego filmu ani działania produktu."
      : "Zgodność dotyczy wyłącznie zakresu zapisanego w ocenie; nie potwierdza działania produktu.";
  return (
    <div className="rounded-lg border border-border p-3 space-y-2">
      <p className="text-sm font-medium">
        {review.publication_ready === true
          ? "Ocena publikacji pozytywna"
          : "Zgodność produktu sprawdzona; publikacja wymaga oceny"}
      </p>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

export function AssetGallery({
  assets,
  title = "Pliki",
  empty = true,
}: {
  assets: Asset[];
  title?: string;
  empty?: boolean;
}) {
  return (
    <section className="space-y-4" aria-label={title}>
      <SectionHeading size="sm" title={title} count={assets.length} />
      {assets.length ? (
        <div className="asset-grid">
          {assets.map((asset) => {
            const url = fileUrl(asset.url ?? asset.download_url);
            const mime = asset.mime_type ?? asset.mime ?? "";
            return (
              <article className="asset-card" key={asset.id}>
                <div className="asset-preview">
                  {url && mime.startsWith("image/") ? (
                    <img
                      src={thumbUrl(url, 640)}
                      loading="lazy"
                      alt={asset.name ?? asset.title ?? "Materiał produktu"}
                    />
                  ) : url && mime.startsWith("video/") ? (
                    <video src={url} controls preload="metadata" playsInline />
                  ) : url && mime.startsWith("audio/") ? (
                    <audio src={url} controls preload="metadata" />
                  ) : (
                    <File size={34} strokeWidth={1.2} aria-hidden />
                  )}
                </div>
                <div className="p-4 space-y-2">
                  <h4 className="font-semibold break-words">
                    {asset.name ??
                      asset.title ??
                      asset.filename ??
                      "Plik produktu"}
                  </h4>
                  <div className="text-xs text-muted-foreground">
                    {asset.kind === "source"
                      ? "Materiał źródłowy · analiza wewnętrzna"
                      : asset.kind === "generated"
                        ? asset.metadata?.purpose === "logo"
                          ? "Wygenerowane logo marki"
                          : "Wygenerowany materiał"
                        : "Dokument"}
                    {asset.created_at ? ` · ${date(asset.created_at)}` : ""}
                  </div>
                  <AssetReviewStatus asset={asset} />
                  <div className="flex flex-wrap gap-4 text-sm">
                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="external-link"
                      >
                        <Download size={14} /> Otwórz plik
                      </a>
                    )}
                    <ExternalLink href={asset.source_url}>Źródło</ExternalLink>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : empty ? (
        <Blank title="Pliki jeszcze nie powstały">
          Pojawią się tutaj po zapisaniu ich przez agenta.
        </Blank>
      ) : null}
    </section>
  );
}
export function Sources({ sources }: { sources: any }) {
  const values = array(sources);
  return values.length ? (
    <details className="source-details">
      <summary>
        Źródła i data sprawdzenia <span>{values.length}</span>
      </summary>
      <div className="space-y-3 pt-4">
        {values.map((source, index) =>
          typeof source === "string" ? (
            <div key={index}>
              <ExternalLink href={source}>
                {safeUrl(source) ? new URL(source).hostname : source}
              </ExternalLink>
            </div>
          ) : (
            <div key={index}>
              <ExternalLink href={source.url ?? source.source_url}>
                {source.title ?? source.name ?? source.url}
              </ExternalLink>
              {(source.checked_at ?? source.fetched_at) && (
                <p className="text-xs text-muted-foreground mt-1">
                  {date(source.checked_at ?? source.fetched_at)}
                </p>
              )}
            </div>
          ),
        )}
      </div>
    </details>
  ) : null;
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return children ? (
    <div className="result-fact">
      <h4>{label}</h4>
      <div>{children}</div>
    </div>
  ) : null;
}
export function StageResult({
  stage,
  result,
  assets,
}: {
  stage: StageKey;
  result: Record<string, any>;
  assets: Asset[];
}) {
  const output = result ?? {};
  const warnings = array(output.warnings);
  const handled: Record<StageKey, string[]> = {
    ads: ["ads"],
    store: ["sections", "offer", "missing_assets", "assets"],
    supplier: ["suppliers"],
    research: ["documents", "key_facts"],
    brand: [
      "name",
      "tagline",
      "colors",
      "typography",
      "voice",
      "communication",
      "name_checks",
    ],
    media: ["items", "missing_assets"],
    creatives: ["creatives"],
    own: ["own_job", "concepts_created", "rada", "rule_numer"],
    page: [
      "preview_url",
      "checkout_ready",
      "missing_requirements",
      "page_mode",
      "launch_requirements",
    ],
  };
  const extra = Object.fromEntries(
    Object.entries(output).filter(
      ([key]) =>
        !["summary", "warnings", "sources", ...handled[stage]].includes(key) &&
        !technicalKeys.has(key),
    ),
  );
  const items =
    stage === "ads"
      ? array(output.ads)
      : stage === "store"
        ? array(output.sections)
        : stage === "supplier"
          ? array(output.suppliers)
          : stage === "media"
            ? array(output.items)
            : stage === "creatives"
              ? array(output.creatives)
              : [];
  return (
    <div className="stage-result space-y-6">
      {output.summary && (
        <p className="result-summary">{text(output.summary)}</p>
      )}
      {warnings.length > 0 && (
        <Notice title="Warto wiedzieć">
          <ul className="list-disc pl-4 space-y-1">
            {warnings.map((warning, index) => (
              <li key={index}>
                {text(warning) || <ReadableValue value={warning} />}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {stage === "ads" && (
        <>
          <div className="text-sm text-muted-foreground">
            Wybrano {items.length} reklam. Wskaźniki reklam nie potwierdzają
            sprzedaży ani rentowności.
          </div>
          <div className="result-card-grid">
            {items.map((ad, index) => (
              <Panel key={ad.id ?? index} className="space-y-4">
                <div className="flex justify-between gap-3">
                  <h3 className="text-lg font-semibold">
                    {ad.title ?? `Reklama ${index + 1}`}
                  </h3>
                  {ad.days_active != null && (
                    <Badge variant="outline">{ad.days_active} dni</Badge>
                  )}
                </div>
                {ad.text && (
                  <p className="whitespace-pre-line text-sm">{text(ad.text)}</p>
                )}
                {ad.selection_reason && (
                  <Fact label="Dlaczego ta reklama">
                    {text(ad.selection_reason)}
                  </Fact>
                )}
                {(ad.transcript || ad.transcription) && (
                  <Fact label="Transkrypcja">
                    <ReadableValue value={ad.transcript ?? ad.transcription} />
                  </Fact>
                )}
                {ad.visual_evidence && (
                  <Fact label="Obserwacje wizualne">
                    <ReadableValue value={ad.visual_evidence} />
                  </Fact>
                )}
                {ad.metrics && <ReadableValue value={ad.metrics} />}
                {ad.visual_analysis === "not_viewed" && (
                  <p className="text-xs text-muted-foreground">
                    Obrazu lub filmu nie obejrzano — ocena dotyczy dostępnych
                    danych.
                  </p>
                )}
                {ad.visual_analysis === "images_and_sampled_frames" && (
                  <p className="text-xs text-muted-foreground">
                    Obejrzano zdjęcia i wybrane klatki filmu. Ocena nie obejmuje
                    całego filmu.
                  </p>
                )}
                {ad.visual_analysis === "viewed" && (
                  <p className="text-xs text-muted-foreground">
                    Materiały poddano analizie wizualnej.
                  </p>
                )}
                <ExternalLink href={ad.share_url ?? ad.url}>
                  Otwórz reklamę
                </ExternalLink>
                <AssetGallery
                  title="Materiały reklamy"
                  assets={assets.filter((asset) =>
                    array(ad.media_asset_ids).includes(asset.id),
                  )}
                  empty={false}
                />
              </Panel>
            ))}
          </div>
        </>
      )}
      {stage === "store" && (
        <>
          {output.offer && (
            <Panel>
              <SectionHeading size="sm" title="Oferta" />
              <div className="mt-4">
                <ReadableValue value={output.offer} />
              </div>
            </Panel>
          )}
          <section className="space-y-4">
            <SectionHeading
              size="sm"
              title="Układ i plan strony"
              count={items.length}
            />
            {items.map((section, index) => (
              <Panel key={index} className="space-y-3">
                <div className="eyebrow">Sekcja {index + 1}</div>
                <h3 className="text-xl">{section.title ?? section.name}</h3>
                <Fact label="Rola w sprzedaży">{text(section.role)}</Fact>
                <Fact label="Treść źródłowa">{text(section.content)}</Fact>
                <Fact label="Odpowiednik naszej marki">
                  <ReadableValue value={section.adaptation} />
                </Fact>
              </Panel>
            ))}
          </section>
          {array(output.assets).length > 0 && (
            <section
              className="space-y-4"
              aria-label="Plan multimediów naszej marki"
            >
              <SectionHeading
                size="sm"
                title="Plan multimediów naszej marki"
                count={array(output.assets).length}
                description="Rola materiałów źródłowych i pomysł na własne odpowiedniki. To plan do realizacji, nie gotowe multimedia naszej marki."
              />
              <div className="result-card-grid">
                {array(output.assets).map((item, index) => {
                  const source = assets.find(
                    (asset) => asset.id === item.asset_id,
                  );
                  const url = fileUrl(source?.url ?? source?.download_url);
                  return (
                    <Panel key={item.asset_id ?? index} className="space-y-4">
                      <div className="flex gap-4 items-start">
                        {url && source?.mime_type?.startsWith("image/") && (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Otwórz materiał źródłowy ${index + 1}`}
                            className="block shrink-0"
                          >
                            <img
                              src={thumbUrl(url, 320)}
                              alt={
                                source.name ?? `Materiał źródłowy ${index + 1}`
                              }
                              loading="lazy"
                              className="h-24 w-24 rounded-lg object-contain bg-secondary/40"
                            />
                          </a>
                        )}
                        <div>
                          <div className="eyebrow">Materiał {index + 1}</div>
                          <h3 className="font-semibold">
                            {text(item.title) || "Odpowiednik naszej marki"}
                          </h3>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Źródło do analizy wewnętrznej
                          </p>
                        </div>
                      </div>
                      <Fact label="Rola źródła w sprzedaży">
                        <ReadableValue value={item.role} />
                      </Fact>
                      <Fact label="Co przygotujemy dla naszej marki">
                        <ReadableValue value={item.adaptation} />
                      </Fact>
                      {url ? (
                        <a
                          className="external-link text-sm"
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Zobacz materiał źródłowy <ArrowUpRight size={15} />
                        </a>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          Powiązany materiał źródłowy jest niedostępny.
                        </p>
                      )}
                    </Panel>
                  );
                })}
              </div>
            </section>
          )}
          {array(output.missing_assets).length > 0 && (
            <Notice title="Braki i ograniczenia analizy">
              <ReadableValue value={output.missing_assets} />
            </Notice>
          )}
        </>
      )}
      {stage === "supplier" && (
        <div className="result-card-grid">
          {items.map((supplier, index) => (
            <Panel key={index} className="space-y-4">
              <h3 className="text-xl">
                {supplier.name ?? `Dostawca ${index + 1}`}
              </h3>
              {supplier.exact_match === false && (
                <StatusPill size="sm" tone="warn">
                  Podobny produkt
                </StatusPill>
              )}
              {supplier.match_confidence != null && (
                <Badge variant="outline">
                  Dopasowanie: {text(supplier.match_confidence)}
                </Badge>
              )}
              <ReadableValue
                value={Object.fromEntries(
                  Object.entries(supplier).filter(
                    ([key]) =>
                      !["name", "url", "match_confidence"].includes(key),
                  ),
                )}
              />
              <ExternalLink href={supplier.url}>
                Zobacz ofertę AliExpress
              </ExternalLink>
            </Panel>
          ))}
        </div>
      )}
      {stage === "brand" && (
        <>
          <Panel className="space-y-5">
            <div className="eyebrow">Nasza marka</div>
            <h3 className="brand-name">{output.name ?? "Propozycja marki"}</h3>
            {output.tagline && (
              <p className="text-xl text-muted-foreground">
                {text(output.tagline)}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              {array(output.colors).map((color, index) => {
                const value =
                  typeof color === "string"
                    ? color
                    : (color.hex ?? color.value);
                return (
                  <div className="color-swatch" key={index}>
                    <span
                      style={{
                        backgroundColor: /^#[\da-f]{3,8}$/i.test(value ?? "")
                          ? value
                          : "var(--muted)",
                      }}
                    />
                    <span>
                      {value}
                      {color.name ? ` · ${color.name}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
            <Fact label="Typografia">
              <ReadableValue value={output.typography} />
            </Fact>
            <Fact label="Głos marki">
              <ReadableValue value={output.voice ?? output.communication} />
            </Fact>
          </Panel>
          {output.name_checks && (
            <Panel>
              <SectionHeading size="sm" title="Sprawdzenie nazwy" />
              <div className="mt-4">
                <ReadableValue value={output.name_checks} />
              </div>
            </Panel>
          )}
        </>
      )}
      {(stage === "media" || stage === "creatives") && items.length > 0 && (
        <div className="result-card-grid">
          {items.map((item, index) => (
            <Panel key={index} className="space-y-3">
              <div className="eyebrow">
                {stage === "media" ? "Materiał" : "Kreacja"} {index + 1}
                {item.format ? ` · ${text(item.format)}` : ""}
              </div>
              <h3 className="text-xl">
                {item.title ?? item.name ?? item.concept}
              </h3>
              <ReadableValue
                value={Object.fromEntries(
                  Object.entries(item).filter(
                    ([key]) => !["title", "name", "format"].includes(key),
                  ),
                )}
              />
            </Panel>
          ))}
        </div>
      )}
      {stage === "page" && (
        <>
          <Panel className="space-y-4">
            <SectionHeading
              size="sm"
              title={
                output.page_mode === "preview"
                  ? "Podgląd strony"
                  : "Strona naszej marki"
              }
            />
            {fileUrl(output.preview_url) ? (
              <a
                href={fileUrl(output.preview_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="preview-link"
              >
                Otwórz podgląd strony <ArrowUpRight size={20} />
              </a>
            ) : (
              <p className="text-muted-foreground">
                Podgląd strony nie jest jeszcze dostępny.
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {output.page_mode === "preview"
                ? "Zakup wyłączony w podglądzie."
                : output.checkout_ready === true
                  ? "Ścieżka zakupu jest przygotowana zgodnie z zapisanymi integracjami."
                  : "Strona nie jest gotowa do przyjmowania płatności."}
            </p>
          </Panel>
          {array(output.missing_requirements).length > 0 && (
            <Notice
              title={
                output.page_mode === "preview"
                  ? "Do uzupełnienia w podglądzie"
                  : "Do uzupełnienia przed sprzedażą"
              }
            >
              <ReadableValue value={output.missing_requirements} />
            </Notice>
          )}
        </>
      )}
      <AssetGallery
        assets={assets}
        title={
          stage === "ads" || stage === "store"
            ? "Archiwum materiałów źródłowych"
            : "Zapisane pliki"
        }
        empty={false}
      />
      {stage === "media" && array(output.missing_assets).length > 0 && (
        <Notice title="Brakujące materiały">
          <ReadableValue value={output.missing_assets} />
        </Notice>
      )}
      {Object.keys(extra).length > 0 && (
        <section className="space-y-4">
          <SectionHeading size="sm" title="Dodatkowe ustalenia" />
          <ReadableValue value={extra} />
        </section>
      )}
      <Sources sources={output.sources} />
    </div>
  );
}
