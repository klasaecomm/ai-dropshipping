import { REFERENCE_FIRST_POLICY } from './copy-video-direct';
import { baza } from './db';
import { publicAsset } from './assets';

/**
 * A provider can finish and upload an MP4 while the agent session dies before
 * it writes `finish_copy`. Those bytes are valuable, but they must stay out of
 * campaigns until an operator explicitly accepts them. Keep this recovery path
 * separate from normal production so it can never submit another paid job.
 */
export type RecoverableCopy = {
  asset_id: string;
  asset: ReturnType<typeof publicAsset>;
  copy_job_id: string;
  source_ad_id: string;
  source_video_asset_id: string;
  job_status: string;
  manifest: Record<string, unknown> | null;
  context: Record<string, unknown>;
  item: Record<string, unknown>;
};

/**
 * Stan filmu kopii, który jeszcze nie został zapisany w wyniku sesji.
 * Zlecenie i wgrany MP4 są niezależne od `finish_copy`, więc panel może
 * pokazać kartę od razu i nie musi czekać na zakończenie całej sesji agenta.
 */
export type CopyVideoProgress = {
  copy_job_id: string;
  source_ad_id: string;
  source_asset_id: string;
  status: string;
  blocker: string | null;
  session: { status: string; message: string };
  output_asset_id: string | null;
  duration_seconds: number | null;
  loading: boolean;
  item: Record<string, unknown>;
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Convert an already-uploaded provider file into the gallery's normal item shape. */
export function recoveredCopyItem(asset: any, job: any): Record<string, unknown> {
  const manifest = asRecord(job.manifest);
  const context = asRecord(job.context);
  const metadata = asRecord(asset.metadata);
  const copyText = manifest.copy_pl;
  const issues = manifest.version
    ? []
    : ['Film ma zapisany MP4, ale nie ma zatwierdzonego manifestu i pełnego odbioru automatycznego. Obejrzyj go przed przyjęciem.'];
  const duration = Number(manifest.duration_s ?? metadata.duration_seconds ?? 0) || null;
  const format = String(manifest.aspect_ratio ?? context.format ?? '9:16');
  return {
    recovered: true,
    source_ad_id: String(job.source_ad_id),
    title: String(manifest.title ?? `Odzyskany film ${job.source_ad_id}`),
    format,
    media_type: 'video',
    asset_id: String(asset.id),
    source_video_asset_id: String(job.source_asset_id),
    product_reference_ids: Array.isArray(context.photo_ids) ? context.photo_ids : [],
    copy_job_id: String(job.id),
    duration_seconds: duration,
    scenes: Array.isArray(manifest.scenes) ? manifest.scenes : [],
    copy_pl:
      typeof copyText === 'string'
        ? { primary_text: copyText }
        : copyText && typeof copyText === 'object'
          ? copyText
          : {},
    analysis: manifest.analysis_markdown ? { co_sie_dzieje: String(manifest.analysis_markdown) } : {},
    review: {
      publication_ready: false,
      awaiting_listen: true,
      issues,
      coverage: manifest.version ? 'recovered_asset' : 'recovered_asset_without_manifest',
    },
  };
}

/**
 * Film powstaje tylko wtedy, gdy zlecenie jest w produkcji, a sesja agenta może jeszcze wgrać MP4 (te same stany co
 * copyUploadAuthorized). Zlecenie zablokowane albo sesja zakończona bez pliku to film wstrzymany, nie „Powstaje”
 * (kafelek „Powstaje film…” przy zleceniu blocked i sesji partial).
 */
export const copyJobWorking = (jobStatus: string, sessionStatus: string) =>
  jobStatus === 'producing' && ['queued', 'running', 'interrupted'].includes(sessionStatus);

/** Map one database row to the small, stable payload used by the gallery. */
export function copyVideoProgressItem(row: any): CopyVideoProgress {
  const context = asRecord(row.context);
  const manifest = asRecord(row.manifest);
  const asset = row.output_asset_id ? row.output_asset ?? row.asset : null;
  const metadata = asRecord(asset?.metadata);
  const outputAssetId = row.output_asset_id ? String(row.output_asset_id) : null;
  const duration = Number(manifest.duration_s ?? metadata.duration_seconds ?? row.source_probe?.duration_s ?? 0) || null;
  const hasOutput = !!outputAssetId;
  const status = String(row.job_status ?? row.status ?? 'producing');
  const sessionStatus = String(row.session_status ?? 'running');
  const working = !hasOutput && copyJobWorking(status, sessionStatus);
  const base = {
    source_ad_id: String(row.source_ad_id),
    source_video_asset_id: String(row.source_asset_id),
    media_type: 'video',
    format: String(manifest.aspect_ratio ?? context.format ?? '9:16'),
    copy_job_id: String(row.copy_job_id ?? row.id),
    asset_id: outputAssetId,
    duration_seconds: duration,
    title: String(manifest.title ?? `Kopia filmu ${row.source_ad_id}`),
  };
  const item = hasOutput
    ? { ...recoveredCopyItem(asset, { ...row, id: row.copy_job_id ?? row.id }), ...base, recovered: true, loading: false }
    : {
        ...base,
        recovered: false,
        loading: working,
        ...(working ? {} : { stopped: true, blocker: row.blocker == null ? null : String(row.blocker) }),
        review: { publication_ready: false, awaiting_listen: false, issues: [] },
      };
  return {
    copy_job_id: String(row.copy_job_id ?? row.id),
    source_ad_id: String(row.source_ad_id),
    source_asset_id: String(row.source_asset_id),
    status,
    blocker: row.blocker == null ? null : String(row.blocker),
    session: {
      status: sessionStatus,
      message: String(row.session_message ?? row.message ?? ''),
    },
    output_asset_id: outputAssetId,
    duration_seconds: duration,
    loading: working,
    item,
  };
}

const recoverableSelect = `
  SELECT a.*, j.id AS copy_job_id, j.source_ad_id, j.source_asset_id,
         j.status AS job_status, j.manifest, j.context
  FROM app_assets a
  JOIN ad_copy_jobs j
    ON a.metadata->>'copy_job_id'=j.id::text
   AND j.output_asset_id=a.id
  WHERE a.product_id=$1
    AND a.kind='generated'
    AND a.mime_type LIKE 'video/%'
    AND a.metadata->>'purpose'='creative'
    AND a.metadata->>'provider'='higgsfield'
    AND j.context->>'production_policy'=$2`;

const recoverableSql = `${recoverableSelect}
    AND NOT EXISTS (
      SELECT 1
      FROM app_sessions s
      WHERE s.product_id=a.product_id
        AND s.stage='creatives'
        AND jsonb_typeof(s.result->'creatives')='array'
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(s.result->'creatives') c
          WHERE c->>'asset_id'=a.id::text
        )
    )
    AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM app_sessions m WHERE m.id=j.session_id AND COALESCE(m.market_id,'pl-PL')=$3))
  ORDER BY a.created_at DESC`;

const copyVideoProgressSql = `
  SELECT j.id AS copy_job_id, j.source_ad_id, j.source_asset_id,
         j.status AS job_status, j.blocker, j.output_asset_id, j.manifest,
         j.context, j.source_probe, j.created_at, j.updated_at,
         s.status AS session_status, s.message AS session_message,
         a.id AS asset_id, a.name AS asset_name, a.mime_type AS asset_mime_type,
         a.metadata AS asset_metadata, a.size_bytes AS asset_size_bytes,
         a.created_at AS asset_created_at
  FROM ad_copy_jobs j
  JOIN app_sessions s ON s.id=j.session_id
  LEFT JOIN app_assets a ON a.id=j.output_asset_id
  WHERE s.product_id=$1
    AND j.context->>'production_policy'=$2
    AND ($3::text IS NULL OR COALESCE(s.market_id,'pl-PL')=$3)
    -- Zlecenie bez pliku z sesji zatrzymanej albo odrzuconej („Usuń ten błąd”) znika z galerii; plik zostaje zawsze.
    AND (j.output_asset_id IS NOT NULL OR s.status<>'cancelled')
  ORDER BY j.created_at ASC`;

/** Read every reference-first film job, including jobs without an uploaded MP4. */
/** marketId: tylko kopie tego rynku (zakładka Reklamy pokazuje oglądany kraj); bez — wszystkie. */
export async function copyVideoProgress(productId: string, marketId: string | null = null): Promise<CopyVideoProgress[]> {
  const { rows } = await baza().query(copyVideoProgressSql, [productId, REFERENCE_FIRST_POLICY, marketId]);
  return rows.map((row: any) => copyVideoProgressItem({
    ...row,
    output_asset_id: row.output_asset_id ? String(row.output_asset_id) : null,
    output_asset: row.asset_id ? {
      id: row.asset_id,
      name: row.asset_name,
      mime_type: row.asset_mime_type,
      metadata: row.asset_metadata,
      size_bytes: row.asset_size_bytes,
      created_at: row.asset_created_at,
    } : null,
  }));
}

/** Read generated copy files that never reached a session result. Read-only. */
export async function recoverableCopyAssets(productId: string, marketId: string | null = null): Promise<RecoverableCopy[]> {
  const { rows } = await baza().query(recoverableSql, [productId, REFERENCE_FIRST_POLICY, marketId]);
  return rows.map((row: any) => ({
    asset_id: String(row.id),
    asset: publicAsset(row),
    copy_job_id: String(row.copy_job_id),
    source_ad_id: String(row.source_ad_id),
    source_video_asset_id: String(row.source_asset_id),
    job_status: String(row.job_status),
    manifest: row.manifest && typeof row.manifest === 'object' ? row.manifest : null,
    context: asRecord(row.context),
    item: recoveredCopyItem(row, row),
  }));
}

/**
 * Attach one existing MP4 to the latest creatives result. This is an
 * idempotent, free database operation: it never calls Higgsfield and never
 * marks the file campaign-ready. The normal listen/accept action remains the
 * gate for publication.
 */
export async function recoverCopyAsset(productId: string, assetId: string) {
  const db = await baza().connect();
  try {
    await db.query('BEGIN');
    const row = (
      await db.query(
        `${recoverableSelect} AND a.id=$3 FOR UPDATE`,
        [productId, REFERENCE_FIRST_POLICY, assetId],
      )
    ).rows[0];
    if (!row) throw new Error('Nie znaleziono wygenerowanego filmu do odzyskania.');

    // Film wraca do kopii swojego rynku (PL i DE tego samego produktu mają osobne sesje kopii).
    const session = (
      await db.query(
        `SELECT id,result FROM app_sessions
         WHERE product_id=$1 AND stage='creatives'
           AND COALESCE(market_id,'pl-PL')=COALESCE((SELECT x.market_id FROM ad_copy_jobs j JOIN app_sessions x ON x.id=j.session_id WHERE j.id=$2::uuid),'pl-PL')
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [productId, row.copy_job_id],
      )
    ).rows[0];
    if (!session) throw new Error('Nie ma sesji kopii reklam, do której można dodać film.');

    const result = asRecord(session.result);
    const creatives = Array.isArray(result.creatives) ? [...result.creatives] : [];
    const existing = creatives.find((item: any) => item?.asset_id === assetId);
    if (existing) {
      // Older deployments stored the recovery marker in the persisted gallery
      // item. Normalize it on the idempotent retry so the card switches from
      // „Dodaj do kreacji” to the normal review/acceptance state.
      if (existing.recovered === true) {
        const normalized = { ...existing, recovered: false, recovery_attached: true };
        const next = { ...result, creatives: creatives.map((item: any) => item?.asset_id === assetId ? normalized : item) };
        await db.query(
          `UPDATE app_sessions SET result=$2, updated_at=now() WHERE id=$1`,
          [session.id, JSON.stringify(next)],
        );
        await db.query('COMMIT');
        return { ok: true, already: false, item: normalized };
      }
      await db.query('COMMIT');
      return { ok: true, already: true, item: existing };
    }

    const item = { ...recoveredCopyItem(row, row), recovered: false, recovery_attached: true };
    const missing = Array.isArray(result.missing_requirements)
      ? result.missing_requirements.filter((value: unknown) => String(value) !== 'Brak creatives.')
      : [];
    const next = {
      ...result,
      creative_flow: result.creative_flow ?? 'copy_v1',
      creatives: [...creatives, item],
      missing_requirements: missing,
      summary: `Kopie reklam: ${creatives.length + 1}/${result.target_count ?? creatives.length + 1} (obrazy i filmy).`,
    };
    await db.query(
      `UPDATE app_sessions
       SET result=$2, message='Odzyskano wygenerowany film. Obejrzyj go i przyjmij w galerii.', updated_at=now()
       WHERE id=$1`,
      [session.id, JSON.stringify(next)],
    );
    await db.query('COMMIT');
    return { ok: true, already: false, item };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
