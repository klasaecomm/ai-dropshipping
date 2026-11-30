import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { baza } from './db';
import { saveAsset } from './assets';
import { mediaMime } from './internet-ads';
import { createStage, getProduct, sourceAdMediaFormat } from './workflow';
import { classifyCompetitorInput, competitorIdentity, nameKey, publicHttpsUrl, socialUrl, MAX_EXCLUDED_ADS, MAX_OPERATOR_MATERIALS, MAX_PROFILES, type CompetitorInput } from '../shared/competitor';

/**
 * Ręczne uzupełnianie konkurenta, każdego składnika niezależnie od innych: nazwa marki i logo, sklep, profile, materiały (pliki i linki) i decyzja „nie pasuje do produktu”. Wszystko siedzi
 * w evidence produktu, więc przeżywa kolejne szukania i działa także bez żadnej sesji etapu. Sklep od razu uruchamia zwykłe
 * pobranie strony (etap „Sklep”), reszta tylko zapisuje — szukanie reklam zostaje jedną, jawną akcją.
 */
type Row = { id: string; evidence: any; brand_name: string | null; landing_page: string | null; deleted_at: string | null };
async function updateEvidence<T>(productId: string, change: (row: Row) => { evidence: any; brand_name?: string | null; out: T }) {
  const db = await baza().connect();
  try {
    await db.query('BEGIN');
    const row = (await db.query('SELECT id,evidence,brand_name,landing_page,deleted_at FROM ai_product_search_results WHERE id=$1 FOR UPDATE', [productId])).rows[0] as Row | undefined;
    if (!row) throw new Error('Nie znaleziono produktu.');
    if (row.deleted_at) throw new Error('Ten produkt jest usunięty. Przywróć go, żeby dalej nad nim pracować.');
    const next = change({ ...row, evidence: structuredClone(row.evidence ?? {}) });
    await db.query('UPDATE ai_product_search_results SET evidence=$2,brand_name=$3 WHERE id=$1', [productId, next.evidence, next.brand_name === undefined ? row.brand_name : next.brand_name]);
    await db.query('COMMIT');
    return next.out;
  } catch (error) { await db.query('ROLLBACK'); throw error; } finally { db.release(); }
}
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
/** Wpis w złym polu: mówimy, gdzie go wkleić, zamiast zgadywać (adres sklepu to nie nazwa marki). */
function wrongField(input: CompetitorInput, field: 'name' | 'store' | 'profile') {
  if (input.kind === 'invalid') return input.error;
  const where = { name: 'To nazwa marki — wpisz ją w polu „Marka”.', store: 'To adres sklepu — wklej go w polu „Sklep”.', profile: 'To profil — wklej go w polu „Profil”.',
    material: 'To link do posta albo filmu — dodaj go w „Reklamy” jako materiał.', gethookd_ad: 'To link do reklamy w GetHookd — wpisz go w polu „Marka”, a panel odczyta jej markę.' } as const;
  if (input.kind === 'gethookd_ad' && field === 'name') return '';
  return where[input.kind as keyof typeof where] ?? (field === 'name' ? 'Wpisz nazwę marki.' : 'Niepoprawny adres.');
}

export const IdentityPatch = z.object({
  name: z.string().max(300).nullable().optional(),
  store_url: z.string().max(1000).nullable().optional(),
  profile_url: z.string().max(1000).optional(),
  remove_profile_url: z.string().max(1000).optional(),
}).refine(v => Object.values(v).some(x => x !== undefined), 'Podaj, co zmienić.');

export async function saveCompetitorIdentity(productId: string, raw: unknown) {
  const patch = IdentityPatch.parse(raw);
  let startStore = false;
  await updateEvidence(productId, row => {
    const ev = row.evidence; const op = { ...(ev.competitor_identity ?? {}) };
    let brandName = row.brand_name;
    const before = competitorIdentity({ ...row, ad: ev });
    if (patch.name !== undefined) {
      const value = String(patch.name ?? '').trim();
      if (!value) delete op.name;
      else {
        const typed = classifyCompetitorInput(value);
        if (typed.kind === 'gethookd_ad') {
          // Link do reklamy w GetHookd: marką do wzorowania jest marka tej reklamy (rozpozna ją etap „Reklamy”).
          const target = { id: null, name: null, query: `reklama GetHookd ${typed.ad_id}`, ad_id: typed.ad_id };
          if (ev.manual) { ev.brand = { ...target, ...(ev.brand?.store_url ? { store_url: ev.brand.store_url } : {}) }; brandName = null; } else ev.competitor = target;
          delete op.name;
        } else if (typed.kind !== 'name') throw new Error(wrongField(typed, 'name'));
        else {
          op.name = typed.name;
          // Inna marka niż dotąd: następne szukanie reklam idzie po nowej nazwie. Poprawka zapisu tej samej marki zostawia rozpoznany rekord.
          if (nameKey(before.brand.name ?? before.store.domain) !== nameKey(typed.name)) {
            const target = { id: null, name: typed.name, query: typed.name, ad_id: null };
            if (ev.manual) ev.brand = { ...target, ...(ev.brand?.store_url ? { store_url: ev.brand.store_url } : {}) };
            else ev.competitor = target;
          }
          if (ev.manual) brandName = typed.name;
        }
      }
    }
    if (patch.store_url !== undefined) {
      const value = String(patch.store_url ?? '').trim();
      if (!value) delete op.store_url;
      else {
        const typed = classifyCompetitorInput(value);
        if (typed.kind !== 'store') throw new Error(wrongField(typed, 'store'));
        startStore = typed.url !== before.store.url || !op.store_url;
        op.store_url = typed.url;
      }
    }
    if (patch.profile_url !== undefined) {
      const typed = classifyCompetitorInput(patch.profile_url);
      if (typed.kind !== 'profile') throw new Error(wrongField(typed, 'profile'));
      const profiles = list(op.profiles).filter(p => p?.url !== typed.url && !(typed.handle && p?.platform === typed.platform && p?.handle === typed.handle));
      if (profiles.length >= MAX_PROFILES) throw new Error(`Najwyżej ${MAX_PROFILES} profili. Usuń któryś, żeby dodać nowy.`);
      op.profiles = [...profiles, { platform: typed.platform, url: typed.url, handle: typed.handle, added_at: new Date().toISOString() }];
      // Dokładny link do profilu od operatorki potwierdza konto marki (jak screen) — agent i szukanie w internecie zaczynają od niego.
      if (typed.platform === 'instagram' && typed.handle && !ev.instagram_source?.handle)
        ev.instagram_source = { handle: typed.handle, profile_url: typed.url, verified_product: true, confidence: 'high', source: 'operator' };
    }
    if (patch.remove_profile_url !== undefined) {
      const url = publicHttpsUrl(patch.remove_profile_url) ?? patch.remove_profile_url;
      const removed = list(op.profiles).find(p => p?.url === url);
      op.profiles = list(op.profiles).filter(p => p?.url !== url);
      if (ev.instagram_source?.source === 'operator' && (removed?.handle === ev.instagram_source.handle || ev.instagram_source.profile_url === url)) delete ev.instagram_source;
    }
    ev.competitor_identity = { ...op, updated_at: new Date().toISOString() };
    return { evidence: ev, brand_name: brandName, out: null };
  });
  let started: string | null = null, notice: string | null = null;
  if (startStore) {
    try { const r = await createStage(productId, 'store', { request_id: randomUUID() }); started = r.created ? 'store' : null; }
    catch (error) { notice = `Adres zapisany, ale pobieranie nie ruszyło: ${error instanceof Error ? error.message : String(error)} Ponów pobranie w zakładce „Sklep”.`; }
  }
  return { identity: competitorIdentity(await getProduct(productId)), started, notice };
}

const IMAGE = /^image\/(png|jpeg|webp)$/;
export type UploadedFile = { bytes: Buffer; name: string; type: string };
/** Logo konkurencji: PNG, JPEG albo WebP do 8 MB (sprawdzane po zawartości pliku). Bez pliku — usunięcie. */
export async function saveCompetitorLogo(productId: string, file: UploadedFile | null) {
  let assetId: string | null = null;
  if (file) {
    const mime = mediaMime(file.bytes);
    if (!mime || !IMAGE.test(mime)) throw new Error(`Plik „${file.name}” nie jest obrazem PNG, JPEG ani WebP.`);
    if (file.bytes.length > 8_000_000) throw new Error('Logo może mieć najwyżej 8 MB.');
    await getProduct(productId);
    const asset = await saveAsset(productId, null, { bytes: file.bytes, name: `logo-konkurencji-${file.name}`.slice(0, 120), mimeType: mime, kind: 'source',
      metadata: { purpose: 'logo', role: 'competitor_logo', rights: 'third_party', operator_upload: true } });
    assetId = String(asset.id);
  }
  await updateEvidence(productId, row => {
    const op = { ...(row.evidence.competitor_identity ?? {}) };
    if (assetId) op.logo_asset_id = assetId; else delete op.logo_asset_id;
    row.evidence.competitor_identity = { ...op, updated_at: new Date().toISOString() };
    return { evidence: row.evidence, out: null };
  });
  return { identity: competitorIdentity(await getProduct(productId)) };
}

/** Formaty, które aplikacja naprawdę obsługuje (odtwarzanie, miniatury ffmpeg, proporcje kopii): filmy MP4/MOV/WebM, obrazy JPG/PNG/WebP. */
export const MATERIAL_LIMITS = { files: 6, bytes: 40 * 1024 * 1024 };
const MEDIA = /^(video\/(mp4|webm)|image\/(png|jpeg|webp))$/;
const linkId = (url: string) => `link-${createHash('sha256').update(url).digest('hex').slice(0, 12)}`;
/**
 * Reklamy konkurencji dodane ręcznie: pobrane pliki stają się zwykłymi reklamami do kopii (source=operator, format z wymiarów
 * pliku), a linki — lekką listą „bez pliku” (nie udają filmów). Link do posta Instagrama/TikToka da się potem pobrać jak inne.
 */
export async function addCompetitorMaterials(productId: string, files: UploadedFile[], links: string) {
  const urls = String(links ?? '').split(/\s+/).map(s => s.trim()).filter(Boolean);
  if (!files.length && !urls.length) throw new Error('Dodaj plik albo wklej link.');
  if (files.length > MATERIAL_LIMITS.files) throw new Error(`Najwyżej ${MATERIAL_LIMITS.files} plików naraz.`);
  if (urls.length > 10) throw new Error('Najwyżej 10 linków naraz.');
  const checkedLinks = urls.map(raw => {
    const url = publicHttpsUrl(raw);
    if (!url) throw new Error(`„${raw.slice(0, 80)}” nie jest publicznym adresem https.`);
    if (/(^|\.)aliexpress\./i.test(new URL(url).hostname)) throw new Error('Link do AliExpress to dostawca, nie reklama konkurencji.');
    const social = socialUrl(url);
    return { url, platform: social?.platform ?? 'web', handle: social?.handle ?? null };
  });
  const prepared = files.map(file => {
    const mime = mediaMime(file.bytes);
    if (!mime || !MEDIA.test(mime)) throw new Error(`Plik „${file.name}” ma nieobsługiwany format. Dodaj film MP4, MOV albo WebM, albo obraz JPG, PNG albo WebP.`);
    if (file.bytes.length > MATERIAL_LIMITS.bytes) throw new Error(`Plik „${file.name}” ma ponad 40 MB.`);
    return { ...file, mime };
  });
  const product = await getProduct(productId);
  if (product.deleted_at) throw new Error('Ten produkt jest usunięty. Przywróć go, żeby dalej nad nim pracować.');
  const now = new Date().toISOString();
  const added: any[] = [];
  for (const file of prepared) {
    const asset = await saveAsset(productId, null, { bytes: file.bytes, name: file.name.slice(0, 160) || 'material', mimeType: file.mime, kind: 'source',
      metadata: { operator_material: true, primary: true, rights: 'internal_analysis_only' } });
    const format = await sourceAdMediaFormat([String(asset.id)], productId);
    added.push({ id: `operator-${String(asset.id).slice(0, 8)}`, kind: 'file', asset_id: String(asset.id), media_type: file.mime.startsWith('video/') ? 'video' : 'image',
      format: format.format, title: file.name.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 120), added_at: now });
  }
  for (const link of checkedLinks) added.push({ id: linkId(link.url), kind: 'link', url: link.url, platform: link.platform, handle: link.handle, title: link.url.replace(/^https:\/\/(www\.)?/, '').slice(0, 120), added_at: now });
  return updateEvidence(productId, row => {
    const current = list(row.evidence.competitor_materials);
    const fresh = added.filter(m => !current.some(c => c.id === m.id || m.asset_id && c.asset_id === m.asset_id || m.url && c.url === m.url));
    if (current.length + fresh.length > MAX_OPERATOR_MATERIALS) throw new Error(`Najwyżej ${MAX_OPERATOR_MATERIALS} materiałów dodanych ręcznie. Usuń któryś, żeby dodać nowe.`);
    row.evidence.competitor_materials = [...current, ...fresh];
    return { evidence: row.evidence, out: { added: fresh.length, skipped: added.length - fresh.length } };
  });
}
export async function removeCompetitorMaterial(productId: string, id: string) {
  return updateEvidence(productId, row => {
    const current = list(row.evidence.competitor_materials);
    if (!current.some(m => m.id === id)) throw new Error('Nie ma takiego materiału.');
    row.evidence.competitor_materials = current.filter(m => m.id !== id);
    return { evidence: row.evidence, out: { removed: id } };
  });
}
/**
 * „Nie pasuje do produktu” (np. rekord GetHookd marki z obrazem innego produktu): reklama znika z reklam
 * konkurencji i z kopii, także gdy kolejne szukanie wybierze ją ponownie. Plik i historia zostają; „Przywróć” cofa decyzję.
 */
export async function setAdExcluded(productId: string, adId: string, excluded: boolean, reason = '') {
  return updateEvidence(productId, row => {
    const current = list(row.evidence.excluded_ads).filter(item => String(item?.id) !== adId);
    if (excluded && current.length >= MAX_EXCLUDED_ADS) throw new Error(`Najwyżej ${MAX_EXCLUDED_ADS} odrzuconych reklam.`);
    row.evidence.excluded_ads = excluded ? [...current, { id: adId, reason: reason.trim().slice(0, 300) || 'Nie pasuje do produktu', at: new Date().toISOString() }] : current;
    return { evidence: row.evidence, out: { id: adId, excluded } };
  });
}
