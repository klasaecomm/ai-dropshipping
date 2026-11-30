import { useState, type FormEvent, type ReactNode } from "react";
import { ImagePlus, Loader2, Pencil, Play, Plus, X } from "lucide-react";
import { Button } from "./ui/button";
import { ExternalLink, MoreMenu } from "./common";
import { api, errorText, fileUrl, safeUrl, thumbUrl } from "../lib/api";
import type { Asset } from "../lib/types";
import { competitorIdentity, LINK_FAILURE_LABELS, linkFailure, nameKey, nextDownloadBatch, PLATFORM_LABELS, SOURCE_LABELS, type CompetitorIdentity, type DownloadLink, type FieldSource, type LinkFailure } from "../../../shared/competitor";
import { confirmGeneration, TIME } from "../lib/generation";

/**
 * Konkurencja w produkcie: tożsamość konkurenta (marka z logo, sklep, profile) w jednej karcie, materiały
 * jako galeria plików do obejrzenia, a same linki osobno i zwinięte. Każdą część da się uzupełnić ręcznie, niezależnie od reszty.
 */
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const assetUrl = (asset: Asset) => fileUrl(asset.url ?? `/api/assets/${asset.id}`)!;
const isVideo = (asset: Asset) => (asset.mime_type ?? asset.mime ?? "").startsWith("video/");
const isVisual = (asset: Asset) => /^(image|video)\//.test(asset.mime_type ?? asset.mime ?? "");
const auxiliary = (asset: Asset) => asset.metadata?.primary === false || asset.metadata?.role === "thumbnail" || asset.metadata?.role === "frame" || /(?:thumbnail|keyframe|(?:^|[-_ ])frame\d*)/i.test(asset.name ?? asset.filename ?? "");
const count = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("pl-PL", { maximumFractionDigits: 1 })} mln` : n >= 1000 ? `${Math.round(n / 1000).toLocaleString("pl-PL")} tys.` : n.toLocaleString("pl-PL");
const plural = (n: number, one: string, few: string, many: string) => n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;
const metricText = (views?: number | null, likes?: number | null) => typeof views === "number" ? `${count(views)} wyśw.` : typeof likes === "number" ? `${count(likes)} polub.` : "";
const PLATFORMS: Record<string, string> = { ...PLATFORM_LABELS, store: "Sklep", meta: "Meta", web: "Strona" };

/** Pobrany plik, który da się obejrzeć w aplikacji. */
export type Media = { key: string; url: string; video: boolean; source: string; sourceUrl?: string; paid?: boolean; metric?: string; adId?: string; operatorId?: string; reviewPending?: boolean; awaitingReview?: boolean };
/** Materiał bez pliku w aplikacji: tylko link do źródła. attempts i failure — próby „Pobierz pliki” i powód braku pliku. */
export type LinkItem = { key: string; url: string; title: string; platform: string; metric?: string; note?: string; operatorId?: string; adId?: string } & Partial<DownloadLink>;

function sourceOf(ad: any) {
  if (ad?.source === "excluded") return "";
  if (ad?.source === "operator") return "Dodane przez Ciebie";
  if (ad?.source === "internet") return PLATFORMS[ad.platform] ?? "Internet";
  return "GetHookd";
}
function mainAsset(ad: any, key: string, assets: Asset[]) {
  const candidates = assets.filter(asset => list(ad.media_asset_ids).includes(asset.id) || ad.primary_asset_id === asset.id ||
    list(ad.assets).some(item => (typeof item === "string" ? item : item?.id) === asset.id) || String(asset.metadata?.ad_id ?? "") === key || (asset.name ?? "").startsWith(`reklama-${key}-`));
  return candidates.find(asset => isVideo(asset) && !auxiliary(asset)) ?? candidates.find(asset => isVisual(asset) && !auxiliary(asset));
}
function adMedia(ad: any, key: string, main: Asset): Media {
  return { key, url: assetUrl(main), video: isVideo(main), source: sourceOf(ad), sourceUrl: safeUrl(ad.share_url) ?? undefined, paid: ad.source === "internet" && ad.paid_confirmed === true,
    metric: metricText(ad.metrics?.views, ad.metrics?.likes), adId: String(ad.id), operatorId: ad.source === "operator" ? String(ad.id) : undefined };
}

/**
 * Reklamy konkurencji podzielone uczciwie:
 * files — reklama ma zapisany plik w aplikacji, links — tylko adres u źródła (także reklama GetHookd bez pobranego pliku),
 * excluded — odrzucone jako niepasujące do produktu (do przywrócenia).
 */
export function adMaterials(result: any, assets: Asset[]): { files: Media[]; links: LinkItem[]; excluded: Media[]; pending: Media[] } {
  const files: Media[] = [], links: LinkItem[] = [], excluded: Media[] = [], pending: Media[] = [];
  const seen = new Set<string>();
  for (const ad of list(result?.ads ?? result?.selected_ads)) {
    const key = String(ad.id ?? ad.ad_id ?? seen.size);
    if (seen.has(key)) continue;
    seen.add(key);
    const main = mainAsset(ad, key, assets);
    if (main) files.push(adMedia(ad, key, main));
    else {
      const url = safeUrl(ad.share_url) ?? safeUrl(ad.media_url ?? ad.primary_media?.url);
      if (url) links.push({ key, url, title: String(ad.title || (ad.source === "internet" ? "Materiał marki" : "Reklama GetHookd")).slice(0, 160), platform: ad.source === "internet" ? String(ad.platform ?? "web") : "gethookd", note: "Plik reklamy nie został pobrany.", adId: key });
      // Reklama bez pliku i bez adresu (np. jeszcze się pobiera) — nie ma czego pokazać ani otworzyć, ale liczy się do kopii.
      else pending.push({ key, url: "", video: false, source: sourceOf(ad), adId: key });
    }
  }
  // Starsze zapisy bez listy reklam: pliki „reklama-<id>-…” jako osobne reklamy.
  if (!seen.size && result?.ads === undefined && result?.selected_ads === undefined) {
    const groups = new Map<string, Asset[]>();
    for (const asset of assets.filter(asset => isVisual(asset) && !auxiliary(asset))) {
      const adId = asset.metadata?.ad_id ?? (asset.name ?? "").match(/^reklama-(\d+)-/)?.[1];
      if (adId) groups.set(String(adId), [...(groups.get(String(adId)) ?? []), asset]);
    }
    for (const [key, group] of groups) { const main = group.find(isVideo) ?? group[0]; files.push({ key, url: assetUrl(main), video: isVideo(main), source: "GetHookd", adId: key }); }
  }
  const withFile = new Set(list(result?.internet?.items).filter(item => list(item.media_asset_ids).length).map(item => item.url));
  for (const item of list(result?.internet?.items)) {
    const url = safeUrl(item.url);
    if (!url || withFile.has(item.url) || seen.has(`link:${url}`)) continue;
    seen.add(`link:${url}`);
    links.push({ key: url, url, title: String(item.title || item.url).slice(0, 160), platform: String(item.platform ?? "web"), metric: metricText(item.metrics?.views, item.metrics?.likes), note: item.missing ? String(item.missing) : undefined,
      attempts: Number(item.download?.attempts) || 0, failure: linkFailure(item), views: typeof item.metrics?.views === "number" ? item.metrics.views : null });
  }
  for (const item of list(result?.operator_links)) {
    const url = safeUrl(item.url);
    if (url && !seen.has(`link:${url}`)) { seen.add(`link:${url}`); links.push({ key: String(item.id), url, title: String(item.title || url), platform: String(item.platform ?? "web"), operatorId: String(item.id), note: "Dodane przez Ciebie" }); }
  }
  for (const ad of list(result?.excluded_ads)) {
    const key = String(ad.id);
    const main = mainAsset(ad, key, assets);
    excluded.push(main ? adMedia(ad, key, main) : { key, url: "", video: false, source: sourceOf(ad), sourceUrl: safeUrl(ad.share_url) ?? undefined, adId: key });
  }
  return { files, links, excluded, pending };
}

/** Plakat filmu z przyciskiem odtwarzania; film (z kontrolkami) ładuje się dopiero po kliknięciu, nie przy wejściu do galerii. */
export function VideoTile({ url, label }: { url: string; label: string }) {
  const [state, setState] = useState<"poster" | "frame" | "play">("poster");
  if (state === "play") return <video className="media-video" src={url} controls autoPlay playsInline preload="auto" aria-label={label} />;
  return <div className="media-frame">
    {state === "poster" ? <img src={thumbUrl(url, 640)} alt="" loading="lazy" onError={() => setState("frame")} />
      // Bez plakatu (np. nowy plik): pierwsza klatka z samych metadanych filmu.
      : <video src={url.includes("#") ? url : `${url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden />}
    <button type="button" className="media-play" aria-label={label} onClick={() => setState("play")}><span><Play size={22} fill="currentColor" aria-hidden /></span>Odtwórz</button>
  </div>;
}

export function MediaGrid({ items, label = "Materiał", onExclude, onRestore, onRemove, busy, small = false }: {
  items: Media[]; label?: string; busy?: boolean; small?: boolean;
  onExclude?: (item: Media) => void; onRestore?: (item: Media) => void; onRemove?: (item: Media) => void;
}) {
  return <div className={small ? "media-grid media-grid-small" : "media-grid"}>{items.map((item, index) => {
    const actions = [
      item.sourceUrl && <ExternalLink key="src" href={item.sourceUrl} className="more-menu-item">Otwórz źródło</ExternalLink>,
      onExclude && item.adId && !item.operatorId && <button key="ex" type="button" className="more-menu-item" disabled={busy} onClick={() => onExclude(item)}>Nie pasuje do produktu</button>,
      onRestore && <button key="re" type="button" className="more-menu-item" disabled={busy} onClick={() => onRestore(item)}>Przywróć</button>,
      onRemove && item.operatorId && <button key="rm" type="button" className="more-menu-item" disabled={busy} onClick={() => onRemove(item)}>Usuń materiał</button>,
    ].filter(Boolean);
    return <article className="media-card" key={item.key} aria-label={`${label} ${index + 1}`}>
      {!item.url ? <div className="media-frame media-none">Brak pliku</div>
        : item.video ? <VideoTile url={item.url} label={`Odtwórz: ${label.toLowerCase()} ${index + 1}`} />
        : <a className="media-frame" href={item.url} target="_blank" rel="noreferrer"><img src={thumbUrl(item.url, 640)} alt={`${label} ${index + 1}`} loading="lazy" /></a>}
      {(item.source || item.metric || actions.length > 0 || item.reviewPending || item.awaitingReview) && <footer className="media-meta">
        {item.source && <span className="media-source">{item.source}</span>}
        {item.metric && <span>{item.metric}</span>}
        {item.paid && <span className="media-badge">płatna</span>}
        {(item.reviewPending || item.awaitingReview) && <span>{item.awaitingReview ? "Czeka na ocenę" : "Do zatwierdzenia"}</span>}
        {actions.length > 0 && <MoreMenu label={`Akcje: ${label.toLowerCase()} ${index + 1}`}>{actions}</MoreMenu>}
      </footer>}
    </article>;
  })}</div>;
}

/** Powód braku pliku przy linku: po próbie pobrania zawsze, przed nią tylko konkretny (logowanie, usunięty, prywatny, zdjęcie). */
const failureNote = (item: LinkItem): LinkFailure | null => item.failure && (item.attempts || item.failure !== "retry") ? item.failure : null;
/** „Pobierz pliki (n)” albo „Ponów nieudane (n)” dla następnej paczki linków (shared/competitor.ts nextDownloadBatch). */
export function downloadAction(items: LinkItem[]) {
  const batch = nextDownloadBatch(items.map(item => ({ url: item.url, platform: item.platform, attempts: item.attempts, failure: item.failure, views: item.views })));
  return batch.urls.length ? { urls: batch.urls, label: `${batch.retry ? "Ponów nieudane" : "Pobierz pliki"} (${batch.urls.length})` } : null;
}
/** Same linki: zwinięta, lekka lista. Rolki Instagrama i filmy TikToka pobiera „Pobierz pliki” — paczkami, kolejne linki przy każdym kliknięciu. */
export function LinkList({ items, busy, open, onDownload, onRemove }: { items: LinkItem[]; busy?: boolean; open?: boolean; onDownload?: (urls: string[]) => void; onRemove?: (item: LinkItem) => void }) {
  if (!items.length) return null;
  const download = downloadAction(items);
  return <details className="link-list" open={open || undefined}>
    <summary>Same linki, bez pliku <span className="link-count">{items.length}</span></summary>
    {onDownload && download && <div className="link-list-actions">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onDownload(download.urls)}>{download.label}</Button>
    </div>}
    <ul>{items.map(item => { const failure = failureNote(item); return <li key={item.key} title={item.note}>
      <span className="link-platform">{PLATFORMS[item.platform] ?? (item.platform === "gethookd" ? "GetHookd" : "Strona")}</span>
      <ExternalLink href={item.url}>{item.title}</ExternalLink>
      {item.metric && <span className="link-metric">{item.metric}</span>}
      {failure && <span className="link-failure" data-failure={failure}>{LINK_FAILURE_LABELS[failure]}</span>}
      {onRemove && item.operatorId && <button type="button" className="icon-button link-remove" aria-label="Usuń link" disabled={busy} onClick={() => onRemove(item)}><X size={14} /></button>}
    </li>; })}</ul>
  </details>;
}

const ACCEPT = "video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp";
const ALLOWED = /^(video\/(mp4|webm|quicktime)|image\/(jpeg|png|webp))$/;
const MAX_BYTES = 40 * 1024 * 1024;
/** Dodanie reklam konkurencji ręcznie: pliki (zapisywane w aplikacji) albo linki (zostają linkami). */
export function AddMaterial({ productId, onAdded, onClose }: { productId: string; onAdded: (message: string) => void; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pick = (chosen: File[]) => {
    const bad = chosen.find(file => !ALLOWED.test(file.type) || file.size > MAX_BYTES);
    setError(bad ? (file => !ALLOWED.test(file.type) ? `„${file.name}”: dodaj film MP4, MOV, WebM albo obraz JPG, PNG, WebP.` : `„${file.name}” ma ponad 40 MB.`)(bad) : chosen.length > 6 ? "Najwyżej 6 plików naraz." : "");
    setFiles(bad || chosen.length > 6 ? [] : chosen);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !files.length && !links.trim()) return;
    setBusy(true); setError("");
    const form = new FormData();
    for (const file of files) form.append("files", file);
    form.append("links", links.trim());
    try {
      const response = await fetch(`/api/products/${encodeURIComponent(productId)}/competitor/materials`, { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Błąd ${response.status}`);
      const added = Number(body.added ?? 0);
      onAdded(added ? `Dodano ${added} ${plural(added, "materiał", "materiały", "materiałów")}.` : "Te materiały już są na liście.");
      setFiles([]); setLinks("");
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <form className="add-material" onSubmit={event => void submit(event)} aria-label="Dodaj reklamę konkurencji">
    <label className="file-pick"><ImagePlus size={16} aria-hidden />{files.length ? `${files.length} ${plural(files.length, "plik", "pliki", "plików")}` : "Wybierz pliki"}
      <input type="file" accept={ACCEPT} multiple onChange={event => pick([...(event.target.files ?? [])])} /></label>
    <input className="add-material-link" type="text" inputMode="url" value={links} onChange={event => setLinks(event.target.value)} placeholder="albo link do rolki, posta, reklamy" aria-label="Link do materiału" />
    <span className="add-material-hint">Pliki: MP4, MOV, WebM, JPG, PNG, WebP do 40 MB — zapisują się w aplikacji. Link zostaje linkiem.</span>
    {error && <p className="manual-error" role="alert">{error}</p>}
    <div className="add-material-actions">
      <Button size="sm" type="submit" disabled={busy || !files.length && !links.trim()}>{busy && <Loader2 className="animate-spin" />}Dodaj</Button>
      <Button size="sm" type="button" variant="ghost" onClick={onClose}>Anuluj</Button>
    </div>
  </form>;
}

type Field = "name" | "store" | "profile";
const PLACEHOLDER: Record<Field, string> = { name: "Nazwa marki", store: "https://sklep.com/products/…", profile: "https://instagram.com/konto albo @konto" };
const sourceText = (source: FieldSource | null) => source ? SOURCE_LABELS[source] : "";
/**
 * Konkurent: marka (z logo), sklep i profile — każda część z pochodzeniem i własną edycją. Brak jest pokazany jako brak.
 * Zapis sklepu od razu pobiera jego stronę i media (etap „Sklep”), pozostałe pola tylko zapisują.
 */
export function CompetitorCard({ product, productId, onChanged }: { product: any; productId: string; onChanged: () => void }) {
  const identity: CompetitorIdentity = competitorIdentity(product);
  const ad = product?.ad ?? {};
  const [editing, setEditing] = useState<Field | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const open = (field: Field, initial = "") => { setEditing(field); setValue(initial); setError(""); setNotice(""); };
  const call = async (work: () => Promise<any>, message = "") => {
    setBusy(true); setError(""); setNotice("");
    try { const r = await work(); setEditing(null); setValue(""); setNotice(r?.notice ?? (r?.started === "store" ? "Pobieranie strony sklepu ruszyło." : message)); onChanged(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // Zapis sklepu od razu pobiera jego stronę (etap „Sklep”) — to pobieranie z linku, więc z potwierdzeniem; nazwa i profil tylko się zapisują.
  const save = async (field: Field) => {
    if (field === "store" && value.trim() && !(await confirmGeneration({ title: "Zapisać sklep i pobrać jego stronę?", creates: "Archiwum strony produktu w tym sklepie, jej podgląd oraz zdjęcia i filmy.",
      keeps: "Twoje zdjęcia produktu i pozostałe części konkurenta zostają.", time: TIME.storePage, ok: "Zapisz i pobierz" }))) return;
    return call(() => api(`/api/products/${productId}/competitor/identity`, field === "name" ? { name: value.trim() || null } : field === "store" ? { store_url: value.trim() || null } : { profile_url: value.trim() }));
  };
  const uploadLogo = (file?: File) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 8_000_000) { setError("Logo: PNG, JPEG albo WebP do 8 MB."); return; }
    const form = new FormData(); form.append("logo", file);
    void call(async () => {
      const response = await fetch(`/api/products/${encodeURIComponent(productId)}/competitor/logo`, { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Błąd ${response.status}`);
      return body;
    }, "Logo zapisane.");
  };
  const form = (field: Field) => <form className="identity-form" onSubmit={event => { event.preventDefault(); void save(field); }}>
    <input autoFocus value={value} maxLength={field === "name" ? 120 : 1000} inputMode={field === "name" ? "text" : "url"} onChange={event => setValue(event.target.value)} placeholder={PLACEHOLDER[field]} aria-label={PLACEHOLDER[field]} />
    <div className="identity-form-actions">
      <Button size="sm" type="submit" disabled={busy || field === "profile" && !value.trim()}>{busy && <Loader2 className="animate-spin" />}{field === "store" ? "Zapisz i pobierz stronę" : "Zapisz"}</Button>
      <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>Anuluj</Button>
      {field === "name" && <label className="inline-action identity-logo">Logo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => uploadLogo(event.target.files?.[0])} /></label>}
      {field === "name" && identity.brand.logo_asset_id && <button type="button" className="inline-action" disabled={busy} onClick={() => void call(() => api(`/api/products/${productId}/competitor/logo`, {}), "Logo usunięte.")}>Usuń logo</button>}
      {field === "name" && ad.competitor && <button type="button" className="inline-action" disabled={busy} onClick={() => void call(() => api(`/api/products/${productId}/competitor`, { reset: true }))}>Wróć do marki z reklamy</button>}
    </div>
  </form>;
  const row = (field: Field, label: string, content: ReactNode, source: FieldSource | null, edit: () => void, missing: boolean) =>
    <div className="identity-row" data-missing={missing || undefined} data-editing={editing === field || undefined}>
      <dt>{label}</dt>
      <dd>{editing === field ? form(field) : <>
        {missing ? <span className="identity-missing">brak</span> : content}
        {!missing && source && <small className="identity-source">{sourceText(source)}</small>}
      </>}</dd>
      {editing !== field && <button type="button" className="icon-button identity-edit" aria-label={`${missing ? "Uzupełnij" : "Zmień"}: ${label.toLowerCase()}`} title={missing ? "Uzupełnij" : "Zmień"} onClick={edit}>{missing ? <Plus size={15} /> : <Pencil size={14} />}</button>}
    </div>;
  const logo = identity.brand.logo_asset_id ? <img className="identity-logo-img" src={thumbUrl(`/api/assets/${identity.brand.logo_asset_id}`, 96)} alt="" /> : null;
  const extras = list(ad.extra_brands);
  const mainKey = nameKey(identity.brand.name ?? identity.store.domain);
  return <section className="competitor-card" aria-label="Konkurent">
    <h3 className="pane-label">Konkurent</h3>
    <dl className="identity">
      {row("name", "Marka", <span className="identity-brand">{logo}<strong>{identity.brand.name}</strong></span>, identity.brand.source, () => open("name", identity.brand.name ?? ""), !identity.brand.name)}
      {row("store", "Sklep", identity.store.url && <ExternalLink href={identity.store.url}>{identity.store.domain}{identity.store.product_page ? "" : " · strona główna"}</ExternalLink>, identity.store.source, () => open("store", identity.store.url ?? ""), !identity.store.url)}
      {row("profile", "Profil", <span className="identity-profiles">{identity.profiles.map(profile => <span key={profile.url}>
        <ExternalLink href={profile.url}>{profile.handle ? `@${profile.handle}` : PLATFORM_LABELS[profile.platform]}</ExternalLink>
        <small>{PLATFORM_LABELS[profile.platform]}</small>
        {profile.source === "operator" && <button type="button" className="icon-button" aria-label={`Usuń profil ${profile.handle ?? profile.url}`} disabled={busy}
          onClick={() => void call(() => api(`/api/products/${productId}/competitor/identity`, { remove_profile_url: profile.url }))}><X size={13} /></button>}
      </span>)}</span>, null, () => open("profile"), !identity.profiles.length)}
      {extras.length > 0 && <div className="identity-row"><dt>Też</dt><dd><span className="identity-profiles">{extras.map((brand, index) => {
        const name = String(brand?.name ?? brand?.query ?? "").trim();
        return <span key={`${name}-${index}`}>{name}{nameKey(name) === mainKey && <small>ta sama marka</small>}
          <button type="button" className="icon-button" aria-label={`Usuń markę ${name}`} disabled={busy} onClick={() => void call(() => api(`/api/products/${productId}/competitor/extra/remove`, { index }))}><X size={13} /></button></span>;
      })}</span></dd></div>}
    </dl>
    {error && <p className="manual-error" role="alert">{error}</p>}
    {notice && <p className="side-text" role="status">{notice}</p>}
  </section>;
}

/** Marki z GetHookd do wyboru — po wpisanej nazwie tylko naprawdę podobne (serwer odsiewa przypadkowe), po rodzaju produktu — propozycje. */
export function BrandChoice({ productId, result, onChosen }: { productId: string; result: any; onChosen: () => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const candidates = list(result?.brand_candidates);
  if (!candidates.length) return null;
  const choose = async (c: any) => {
    if (busy !== null || !(await confirmGeneration({ title: `Wzorować się na marce „${String(c.name)}”?`, creates: "Pobranie reklam tego produktu tej marki z GetHookd (do 10 różnych kreacji) i ich plików.",
      keeps: "Pobrane wcześniej materiały i odrzucone reklamy zostają.", time: TIME.competitor, cost: "kredyty GetHookd według wyszukiwań", ok: "Wybierz markę" }))) return;
    setBusy(c.id); setError("");
    try { await api(`/api/products/${productId}/source-brand`, { brand_id: Number(c.id), brand_name: String(c.name) }); onChosen(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  return <section className="brand-choice" aria-label="Marki w GetHookd">
    <h3 className="pane-label">{result?.auto_search ? "Reklamują podobny produkt (GetHookd)" : `Pasujące marki w GetHookd${result?.brand_query ? ` · „${result.brand_query}”` : ""}`}</h3>
    <ul>{candidates.map(c => <li key={c.id}>
      <span><strong>{String(c.name)}</strong><small>{list(c.domains).slice(0, 2).join(", ") || "bez sklepu"} · {c.ads} {plural(Number(c.ads), "reklama", "reklamy", "reklam")}</small></span>
      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void choose(c)}>{busy === c.id && <Loader2 className="animate-spin" />}Wybierz</Button>
    </li>)}</ul>
    {error && <p className="manual-error" role="alert">{error}</p>}
  </section>;
}
