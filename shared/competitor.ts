/**
 * Konkurent produktu w jednym modelu: pochodzenie produktu, tożsamość marki konkurencji, jej sklep/profil i materiały reklamowe
 * są czytelnie oddzielone od NASZEJ marki. Wspólne dla serwera i panelu, bez zależności.
 *
 * Pochodzenie produktu (GetHookd, Instagram, dodany ręcznie) mówi, skąd już mamy dane. Konkurent to trzy niezależne części:
 * nazwa marki (z logo), sklep (adres strony produktu) i profile (Instagram, TikTok, Facebook). Każda ma swoje źródło: rekord
 * GetHookd, wpis operatorki, agent konkurencji albo „Szukaj z AI”. Adres sklepu nigdy nie jest nazwą marki, a konto
 * Instagrama — nazwą sklepu; braki zostają brakami (bez zgadywania).
 */
export type CompetitorOrigin = 'gethookd' | 'instagram' | 'manual';
export type FieldSource = 'gethookd' | 'operator' | 'agent' | 'search';
export type ProfilePlatform = 'instagram' | 'tiktok' | 'facebook' | 'youtube';
export type CompetitorProfile = { platform: ProfilePlatform; url: string; handle: string | null; source: FieldSource };
export type CompetitorIdentity = {
  origin: CompetitorOrigin;
  brand: { name: string | null; source: FieldSource | null; gethookd_id: number | null; logo_asset_id: string | null };
  store: { url: string | null; domain: string | null; source: FieldSource | null; product_page: boolean };
  profiles: CompetitorProfile[];
  missing: ('brand' | 'store' | 'profile')[];
};

export const ORIGIN_LABELS: Record<CompetitorOrigin, string> = { gethookd: 'Z GetHookd', instagram: 'Z Instagrama', manual: 'Dodany ręcznie' };
export const SOURCE_LABELS: Record<FieldSource, string> = { gethookd: 'GetHookd', operator: 'wpisane przez Ciebie', agent: 'znalazł agent', search: 'Szukaj z AI' };
export const PLATFORM_LABELS: Record<ProfilePlatform, string> = { instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', youtube: 'YouTube' };
/** Najwyżej tyle profili, materiałów i odrzuconych reklam zapisuje operatorka przy jednym produkcie. */
export const MAX_PROFILES = 5, MAX_OPERATOR_MATERIALS = 30, MAX_EXCLUDED_ADS = 60;

const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const INSTAGRAM_PATHS = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'stories', 'accounts', 'direct', 'about']);

/** Publiczny adres HTTPS (bez loginów, portów i adresów lokalnych); bez kotwicy i parametrów śledzących. */
export function publicHttpsUrl(value: unknown): string | null {
  const raw = text(value);
  if (!raw || /\s/.test(raw)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if (!host.includes('.') || host === 'localhost' || /\.(local|internal)$/.test(host) || /^[\d.]+$/.test(host) || host.includes(':')) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|igsh$|si$)/i.test(key)) url.searchParams.delete(key);
    return url.toString();
  } catch { return null; }
}
// Domena ma literową końcówkę (.com, .co.uk) — „sciana.demo1” czy „kacik.demo” to raczej konto Instagrama niż sklep, więc konto porównujemy osobno.
export const looksLikeUrl = (value: unknown) => { const raw = text(value); return /^https?:\/\//i.test(raw) || !/\s/.test(raw) && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}(\/.*)?$/i.test(raw); };
export const domainOf = (value: unknown): string | null => { const url = publicHttpsUrl(value); return url ? new URL(url).hostname.replace(/^www\./, '') : null; };
const isAliExpress = (url: string | null) => !!url && /(^|\.)aliexpress\.[a-z.]+$/i.test(new URL(url).hostname);
/** Strona produktu, a nie strona główna czy kategoria — tylko taka wskazuje konkretny produkt konkurencji. */
export const isProductPage = (url: string | null) => { if (!url) return false; const path = new URL(url).pathname.replace(/\/+$/, ''); return path.length > 1 && !/^\/(collections|categories|shop|pages)(\/[^/]*)?$/i.test(path); };

export type CompetitorInput =
  | { kind: 'name'; name: string }
  | { kind: 'store'; url: string; domain: string }
  | { kind: 'profile'; platform: ProfilePlatform; url: string; handle: string | null }
  | { kind: 'material'; platform: ProfilePlatform | 'web'; url: string; handle: string | null }
  | { kind: 'gethookd_ad'; ad_id: number }
  | { kind: 'invalid'; error: string };

/** Profil albo materiał na portalu społecznościowym; inny adres to sklep (null). */
export function socialUrl(url: string): { platform: ProfilePlatform; handle: string | null; material: boolean } | null {
  const u = new URL(url), host = u.hostname.toLowerCase(), parts = u.pathname.split('/').filter(Boolean);
  if (/(^|\.)instagram\.com$/.test(host)) {
    if (parts[0] && INSTAGRAM_PATHS.has(parts[0].toLowerCase())) return { platform: 'instagram', handle: null, material: ['p', 'reel', 'reels', 'tv', 'stories'].includes(parts[0].toLowerCase()) };
    const handle = parts[0] && HANDLE.test(parts[0]) ? parts[0].toLowerCase() : null;
    return { platform: 'instagram', handle, material: parts[1] != null && ['p', 'reel', 'tv'].includes(parts[1].toLowerCase()) };
  }
  if (/(^|\.)tiktok\.com$/.test(host)) {
    const handle = parts[0]?.startsWith('@') ? parts[0].slice(1).toLowerCase() : null;
    return { platform: 'tiktok', handle, material: parts.includes('video') || parts.includes('photo') || /^vm\.|^vt\./.test(host) };
  }
  if (/(^|\.)(facebook|fb)\.com$/.test(host)) return { platform: 'facebook', handle: parts[0] && !['watch', 'reel', 'ads', 'share', 'groups'].includes(parts[0]) ? parts[0] : null, material: ['watch', 'reel', 'videos', 'share', 'ads'].some(key => parts.includes(key)) };
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return { platform: 'youtube', handle: parts[0]?.startsWith('@') ? parts[0].slice(1) : null, material: host === 'youtu.be' || ['watch', 'shorts'].includes(parts[0] ?? '') };
  return null;
}

/**
 * Co wpisała operatorka w jednym polu: nazwę marki, adres sklepu, profil (także „@konto”), link do materiału albo link do
 * reklamy w GetHookd. Adres sklepu zostaje adresem — z niego GetHookd szuka marki po domenie, a nie po pełnym URL jako nazwie.
 */
export function classifyCompetitorInput(value: unknown): CompetitorInput {
  const raw = text(value);
  if (raw.length < 2 || raw.length > 300) return { kind: 'invalid', error: 'Wpisz od 2 do 300 znaków.' };
  if (/^@[A-Za-z0-9._]{1,30}$/.test(raw)) { const handle = raw.slice(1).toLowerCase(); return { kind: 'profile', platform: 'instagram', url: `https://www.instagram.com/${handle}/`, handle }; }
  if (!looksLikeUrl(raw)) return { kind: 'name', name: raw.replace(/\s+/g, ' ') };
  const url = publicHttpsUrl(raw);
  if (!url) return { kind: 'invalid', error: 'To nie jest poprawny publiczny adres https.' };
  const host = new URL(url).hostname.toLowerCase();
  if (/(^|\.)gethookd\.ai$/.test(host)) {
    const u = new URL(url); const id = Number(u.searchParams.get('ad_id') ?? u.pathname.match(/(\d{4,})/)?.[1]);
    return Number.isSafeInteger(id) && id > 0 ? { kind: 'gethookd_ad', ad_id: id } : { kind: 'invalid', error: 'W tym linku GetHookd nie ma numeru reklamy.' };
  }
  if (isAliExpress(url)) return { kind: 'invalid', error: 'To link do AliExpress, czyli dostawca — nie konkurencja.' };
  const social = socialUrl(url);
  if (social?.material) return { kind: 'material', platform: social.platform, url, handle: social.handle };
  if (social) return social.handle || social.platform === 'facebook' ? { kind: 'profile', platform: social.platform, url, handle: social.handle } : { kind: 'invalid', error: 'Z tego linku nie da się odczytać profilu.' };
  return { kind: 'store', url, domain: host.replace(/^www\./, '') };
}

/** Porównanie nazw bez wielkości liter, znaków diakrytycznych, protokołu, „www” i końcówki domeny. */
export const nameKey = (value: unknown) => text(value).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\.(com|co|shop|store|net|org|io|us|uk|ca|au|de|pl|eu|in|example|co\.uk|com\.au)(\/.*)?$/, '').replace(/[^a-z0-9]+/g, '');
function bigrams(value: string) { const out = new Map<string, number>(); for (let i = 0; i < value.length - 1; i++) { const key = value.slice(i, i + 2); out.set(key, (out.get(key) ?? 0) + 1); } return out; }
/** Podobieństwo nazw (współczynnik Dice’a na parach liter): 1 — ta sama nazwa, 0 — nic wspólnego. */
export function nameSimilarity(a: unknown, b: unknown) {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return 0.9;
  const p = bigrams(x), q = bigrams(y); let common = 0;
  for (const [key, n] of p) common += Math.min(n, q.get(key) ?? 0);
  return (2 * common) / Math.max(1, x.length - 1 + y.length - 1);
}
/**
 * Marki GetHookd do wyboru po wpisanej nazwie (wyszukiwarka zwraca też przypadkowe marki): tylko te, których nazwa albo domena sklepu naprawdę przypomina wpisaną markę. Przypadkowe trafienia znikają —
 * wtedy uczciwie mówimy, że GetHookd tej marki nie ma. Propozycje „po rodzaju produktu” (auto_search) zostają bez zmian.
 */
export function plausibleCandidates<T extends { name?: unknown; domains?: unknown }>(query: unknown, candidates: T[]): T[] {
  const q = text(query);
  if (!q) return candidates;
  return candidates.filter(c => Math.max(nameSimilarity(q, c.name), ...list(c.domains).map(d => nameSimilarity(q, d))) >= 0.72);
}

const sourceOf = (ig: any): FieldSource => ig?.source === 'search_scroll' ? 'search' : ig?.source === 'operator' || ig?.source === 'operator_link' ? 'operator' : 'agent';
const instagramProfile = (handle: string, source: FieldSource): CompetitorProfile => ({ platform: 'instagram', url: `https://www.instagram.com/${handle}/`, handle, source });

/** Wynik etapu „Reklamy” do odczytu tożsamości: bieżący albo ostatni ukończony. */
function adsResultOf(product: any) {
  const ads = list(product?.stages).find(stage => stage?.key === 'ads');
  return ads?.result?.competitor ? ads.result : ads?.completed_result ?? ads?.result ?? null;
}

/**
 * Tożsamość konkurenta z zapisanych danych produktu (evidence = product.ad w panelu) i wyniku etapu „Reklamy”.
 * Kolejność: wpis operatorki → rekord GetHookd → dane „Szukaj z AI” → ustalenia agenta konkurencji.
 */
export function competitorIdentity(product: any): CompetitorIdentity {
  const ev = product?.ad ?? product?.evidence ?? {};
  const origin: CompetitorOrigin = ev.source === 'instagram' ? 'instagram' : ev.manual ? 'manual' : 'gethookd';
  const op = ev.competitor_identity && typeof ev.competitor_identity === 'object' ? ev.competitor_identity : {};
  const agent = adsResultOf(product)?.competitor ?? {};
  const ig = ev.instagram_source?.handle ? String(ev.instagram_source.handle).replace(/^@/, '').toLowerCase() : null;
  // Konto Instagrama to profil, nie nazwa marki; adres to sklep, nie nazwa (dawne zapisy miały tu „https://…” albo samo konto).
  const realName = (value: unknown) => { const name = text(value); return name && !looksLikeUrl(name) && !/^reklama GetHookd \d+$/i.test(name) && !(ig && nameKey(name) === nameKey(ig)) ? name : null; };
  const target = origin === 'gethookd' ? ev.competitor ?? null : ev.brand ?? null;
  let brand: CompetitorIdentity['brand'] = { name: null, source: null, gethookd_id: null, logo_asset_id: text(op.logo_asset_id) || null };
  const gethookdId = (value: unknown) => { const id = Number(value); return Number.isSafeInteger(id) && id > 0 ? id : null; };
  // Nazwa rekordu marki w GetHookd zostaje nazwą, nawet gdy wygląda jak domena (np. „Pomost.example”) — to jej nazwa w bibliotece.
  const recordName = (value: unknown, id: unknown) => gethookdId(id) ? (text(value) && !/^reklama GetHookd \d+$/i.test(text(value)) ? text(value) : null) : realName(value);
  if (realName(op.name)) brand = { ...brand, name: realName(op.name), source: 'operator' };
  else if (origin === 'gethookd' && target) brand = { ...brand, name: recordName(target.name, target.id) ?? realName(target.query), source: gethookdId(target.id) ? 'gethookd' : 'operator' };
  else if (origin === 'gethookd') brand = { ...brand, name: recordName(product?.brand_name ?? ev.brand?.name, ev.brand?.id ?? product?.brand_id) ?? realName(ev.brand?.name), source: 'gethookd' };
  else if (target) {
    const name = recordName(target.name, target.id) ?? realName(target.query);
    const source: FieldSource = gethookdId(target.id) ? 'gethookd' : origin === 'instagram' && ev.instagram_source?.source === 'search_scroll' && name && nameKey(name) === nameKey(target.query) ? 'search'
      : text(target.query) && nameKey(target.query) === nameKey(name) ? 'operator' : 'agent';
    brand = { ...brand, name, source: name ? source : null };
  }
  if (!brand.name && realName(agent.name)) brand = { ...brand, name: realName(agent.name), source: 'agent' };
  brand.gethookd_id = gethookdId(target?.id) ?? (origin === 'gethookd' && !target ? gethookdId(ev.brand?.id ?? product?.brand_id) : null) ?? gethookdId(agent.gethookd_brand_id);
  if (brand.name && brand.gethookd_id && brand.source === 'agent') brand.source = 'gethookd';

  const landing = publicHttpsUrl(product?.landing_page);
  const igStore = ev.instagram?.store?.confirmed ? publicHttpsUrl(ev.instagram.store.url) : null;
  const typedStore = [target?.name, target?.query].map(value => text(value)).find(value => looksLikeUrl(value) && !(ig && nameKey(value) === nameKey(ig)) && !socialUrl(publicHttpsUrl(value) ?? 'https://x.invalid/') && !/gethookd\.ai/i.test(value));
  const stores: [string | null, FieldSource][] = [
    [publicHttpsUrl(op.store_url), 'operator'],
    ...(origin === 'gethookd' ? [[landing && !isAliExpress(landing) ? landing : null, 'gethookd'] as [string | null, FieldSource]] : []),
    [publicHttpsUrl(ev.brand?.store_url), origin === 'gethookd' ? 'gethookd' : 'agent'],
    [igStore, 'search'],
    [origin !== 'gethookd' && landing && !isAliExpress(landing) ? landing : null, origin === 'instagram' ? 'search' : 'operator'],
    [publicHttpsUrl(agent.store_url), 'agent'],
    [publicHttpsUrl(typedStore), 'operator'],
  ];
  const [storeUrl, storeSource] = stores.find(([url]) => url && !isAliExpress(url)) ?? [null, null];
  const store = { url: storeUrl, domain: domainOf(storeUrl), source: storeUrl ? storeSource : null, product_page: isProductPage(storeUrl) };

  const profiles: CompetitorProfile[] = [];
  const add = (profile: CompetitorProfile | null) => { if (profile && !profiles.some(p => p.platform === profile.platform && (p.url === profile.url || p.handle && p.handle === profile.handle))) profiles.push(profile); };
  for (const p of list(op.profiles)) { const url = publicHttpsUrl(p?.url); const social = url ? socialUrl(url) : null; if (url && social && !social.material) add({ platform: social.platform, url, handle: social.handle, source: 'operator' }); }
  if (ig && HANDLE.test(ig)) add(instagramProfile(ig, sourceOf(ev.instagram_source)));
  if (text(agent.instagram_handle) && HANDLE.test(text(agent.instagram_handle).replace(/^@/, ''))) add(instagramProfile(text(agent.instagram_handle).replace(/^@/, '').toLowerCase(), 'agent'));
  const tiktok = publicHttpsUrl(agent.tiktok_url); const tt = tiktok ? socialUrl(tiktok) : null;
  if (tiktok && tt && tt.handle) add({ platform: 'tiktok', url: `https://www.tiktok.com/@${tt.handle}`, handle: tt.handle, source: 'agent' });

  const missing: CompetitorIdentity['missing'] = [];
  if (!brand.name) missing.push('brand');
  if (!store.url) missing.push('store');
  if (!profiles.length) missing.push('profile');
  return { origin, brand, store, profiles, missing };
}

/** Jedna krótka etykieta konkurenta (lista produktów, nagłówek): nazwa marki, inaczej domena sklepu, inaczej @konto. */
export function competitorLabel(identity: CompetitorIdentity): string {
  return identity.brand.name ?? identity.store.domain ?? (identity.profiles[0]?.handle ? `@${identity.profiles[0].handle}` : '');
}

/**
 * Ręczne materiały i decyzje operatorki przy reklamach konkurencji (evidence.competitor_materials i evidence.excluded_ads) —
 * dokładane przy odczycie do wyniku etapu „Reklamy” każdej sesji, więc przeżywają ponowne szukanie i działają bez sesji.
 * Pliki to normalne reklamy do kopii (source=operator), linki — lekka lista bez pliku, odrzucone („Nie pasuje do produktu”)
 * znikają z reklam i z kopii, ale zostają do przywrócenia. Kandydaci GetHookd po nazwie przechodzą przez plausibleCandidates.
 */
export function withOperatorEdits(result: any, evidence: any): any {
  const materials = list(evidence?.competitor_materials);
  const excludedList = list(evidence?.excluded_ads).filter(item => item?.id != null);
  const excluded = new Set(excludedList.map(item => String(item.id)));
  const base = result && typeof result === 'object' ? result : null;
  const candidates = list(base?.brand_candidates);
  const plausible = base && candidates.length && !base.auto_search ? plausibleCandidates(base.brand_query, candidates) : candidates;
  if (!materials.length && !excluded.size && plausible.length === candidates.length) return result;
  const files = materials.filter(m => m?.kind === 'file' && typeof m.asset_id === 'string');
  const links = materials.filter(m => m?.kind === 'link' && typeof m.url === 'string');
  const ads = list(base?.ads);
  const own = files.map(m => ({ id: String(m.id), source: 'operator', title: text(m.title) || 'Dodane przez Ciebie', share_url: m.url ?? null, media_type: m.media_type,
    media_asset_ids: [m.asset_id], format: m.format ?? null, added_at: m.added_at ?? null, missing_assets: [] }));
  const all = [...ads, ...own.filter(item => !ads.some(ad => String(ad.id) === item.id))];
  const kept = all.filter(ad => !excluded.has(String(ad.id)));
  const rejected = all.filter(ad => excluded.has(String(ad.id)));
  // Nowe szukanie może już pomijać te reklamy. Decyzja nadal musi być widoczna i odwracalna.
  const rejectedIds = new Set(rejected.map(ad => String(ad.id)));
  for (const item of excludedList) if (!rejectedIds.has(String(item.id))) {
    rejected.push({ id: String(item.id), source: 'excluded', title: text(item.reason) || 'Nie pasuje do produktu', media_asset_ids: [] });
    rejectedIds.add(String(item.id));
  }
  const out: any = { ...(base ?? {}), ads: kept, count: kept.length, operator_links: links, excluded_ads: rejected };
  if (candidates.length !== plausible.length) {
    out.brand_candidates = plausible;
    out.unmatched_brand_query = plausible.length ? undefined : text(base?.brand_query) || undefined;
    if (!plausible.length) out.missing_requirements = list(base?.missing_requirements).filter(item => !/pasujących marek|wybierz właściwą/i.test(String(item)));
  }
  return out;
}

/**
 * Stan etapu „Reklamy” po złożeniu źródeł.
 * Brak marki w GetHookd dotyczy tylko GetHookd: przy materiałach z innych źródeł (szukanie w internecie, dodane ręcznie) zostaje
 * krótką notką źródła (gethookd_missing), nie brakiem etapu, a „Brak ads.” zapisane, zanim materiały dołączyły, znika. Inne braki
 * (blokada Instagrama, wybór spośród marek, pliki bez proporcji) zostają, a etap bez żadnego materiału nadal jest częściowy.
 * Stare zapisy („Nie znaleziono reklam marki o tej nazwie…”) i obecne („W GetHookd nie ma reklam marki „…”…”) tak samo; getStages
 * i lista produktów liczą to po withOperatorEdits, na wyniku złożonym z zapisanym szukaniem w internecie.
 */
const GETHOOKD_MISS = /^(?:Nie znaleziono reklam marki o tej nazwie|W GetHookd nie ma reklam marki)/;
const GETHOOKD_SUMMARY = /^(?:Nie znaleziono marki o tej nazwie|W GetHookd nie ma marki)/;
export function settleAds<T extends string | undefined>(status: T, result: any): { status: T | 'completed'; result: any } {
  if (!result || typeof result !== 'object' || !list(result.ads).length) return { status, result };
  const missing = list(result.missing_requirements).map(String);
  const rest = missing.filter(item => item !== 'Brak ads.' && !GETHOOKD_MISS.test(item));
  const gethookd = missing.some(item => GETHOOKD_MISS.test(item)) || GETHOOKD_SUMMARY.test(text(result.summary)) || !!text(result.unmatched_brand_query);
  let out = result;
  if (gethookd || rest.length !== missing.length) {
    out = { ...result, missing_requirements: rest };
    if (gethookd) {
      const query = text(result.unmatched_brand_query) || text(result.brand_query);
      const shown = looksLikeUrl(query) ? domainOf(query) ?? query : query;
      out.gethookd_missing = shown ? `W GetHookd nie ma marki „${shown}”.` : 'W GetHookd nie ma tej marki.';
      delete out.unmatched_brand_query;
      if (GETHOOKD_SUMMARY.test(text(result.summary))) out.summary = text(result.internet?.summary) || out.gethookd_missing;
    }
  }
  // Częściowy wynik bez innych braków, a z materiałami, jest gotowy. Idempotentne: panel liczy to jeszcze raz na wyniku z getStages.
  return { status: status === 'partial' && !rest.length ? 'completed' : status, result: out };
}

/** Powód, dla którego link nie oddał pliku. */
export type LinkFailure = 'login' | 'removed' | 'private' | 'not_video' | 'other_product' | 'retry';
export const LINK_FAILURE_LABELS: Record<LinkFailure, string> = { login: 'wymaga logowania', removed: 'usunięty lub niedostępny', private: 'konto prywatne', not_video: 'zdjęcie, nie film', other_product: 'inny produkt', retry: 'nie pobrano' };
/** Kody braku pliku, które agent podaje przy „Pobierz pliki” (missing_code); other_product dopisuje aplikacja, gdy agent uznał film za inny produkt. */
export const LINK_MISSING_CODES = ['login_required', 'removed', 'private', 'not_video', 'blocked', 'other', 'other_product'] as const;
const FAILURE_OF_CODE: Record<string, LinkFailure> = { login_required: 'login', removed: 'removed', private: 'private', not_video: 'not_video', other_product: 'other_product', blocked: 'retry', other: 'retry' };
/** Kod agenta, a w starszych zapisach (bez kodu) — rozpoznany w opisie braku; null przy pobranym pliku albo bez opisu. */
export function linkFailure(item: any): LinkFailure | null {
  if (list(item?.media_asset_ids).length) return null;
  const coded = FAILURE_OF_CODE[text(item?.missing_code)];
  if (coded) return coded;
  const why = text(item?.missing).toLowerCase();
  if (!why) return null;
  if (/prywatn|private/.test(why)) return 'private';
  if (/usunięt|usunięty|nie istnieje|niedostępn|nie jest już dostępn|isn.t available|not available|removed|deleted|\b404\b/.test(why)) return 'removed';
  if (/karuzel|carousel|zdjęci|\bphoto\b|not a video/.test(why)) return 'not_video';
  if (/logowan|zaloguj|login|log in|rejestracj|wieku|captcha/.test(why)) return 'login';
  return 'retry';
}
/** Usunięty, prywatny, zdjęcie albo inny produkt — po próbie pobrania taki link nie wraca do kolejnej paczki. */
const FINAL_FAILURES: LinkFailure[] = ['removed', 'private', 'not_video', 'other_product'];
export const DOWNLOAD_BATCH = 10;
export type DownloadLink = { url: string; platform: string; attempts?: number; failure?: LinkFailure | null; views?: number | null };
/**
 * Następna paczka „Pobierz pliki” (każde kliknięcie bierze kolejne linki, a nie znów tę samą pierwszą dziesiątkę). Rolki Instagrama i filmy TikToka bez pliku: najpierw jeszcze niepróbowane, potem te, które
 * nie oddały pliku z przejściowego powodu (wylogowanie, blokada, błąd). Usunięte, prywatne, zdjęcia i inne produkty po próbie nie wracają.
 * W paczce Instagram przed TikTokiem (pobieranie rolek w zalogowanym Chrome jest sprawdzone), dalej według wyświetleń.
 * retry — w paczce są już tylko linki po nieudanej próbie.
 */
export function nextDownloadBatch(links: DownloadLink[], limit = DOWNLOAD_BATCH): { urls: string[]; retry: boolean } {
  const open = links.filter(link => (link.platform === 'instagram' || link.platform === 'tiktok') && !(link.attempts && link.failure && FINAL_FAILURES.includes(link.failure)));
  const batch = [...open].sort((a, b) => (a.attempts ?? 0) - (b.attempts ?? 0) || Number(a.platform !== 'instagram') - Number(b.platform !== 'instagram')
    || (b.views ?? -1) - (a.views ?? -1)).slice(0, limit);
  return { urls: batch.map(link => link.url), retry: batch.length > 0 && batch.every(link => (link.attempts ?? 0) > 0) };
}

/**
 * Strona sklepu konkurencji w etapie „Sklep” — osobno od zdjęć naszego produktu (etap z samymi zdjęciami oferty AliExpress
 * nie jest „Gotowe”, gdy strony sklepu konkurencji brakuje). none — sklep znany, strony nie
 * pobrano; no_render — strona i jej media są, podglądu nie ma; ready — jest podgląd. homepage — pobrana (albo znana) strona to
 * strona główna sklepu, nie strona tego produktu. null — sklep konkurencji nieznany (etap to wtedy same zdjęcia produktu).
 * Produkt z GetHookd ma w etapie wyłącznie stronę sklepu; własny produkt — stronę (assets[].origin=store) obok swoich zdjęć.
 */
export type StorePage = { state: 'none' | 'no_render' | 'ready'; homepage: boolean; render_error: string | null };
export function storePageState(identity: CompetitorIdentity, result: any): StorePage | null {
  if (!identity.store.url) return null;
  const page = publicHttpsUrl(result?.store_url);
  const archived = identity.origin === 'gethookd' ? !!result && typeof result === 'object'
    : !!page || !!result?.snapshot_asset_id || list(result?.assets).some(asset => asset?.origin === 'store');
  const homepage = !isProductPage(page ?? identity.store.url);
  if (!archived) return { state: 'none', homepage, render_error: null };
  const rendered = (!!result?.rendered_preview_asset_id || !!result?.rendered_preview_url) && !text(result?.render_error);
  return { state: rendered ? 'ready' : 'no_render', homepage, render_error: text(result?.render_error) || null };
}
