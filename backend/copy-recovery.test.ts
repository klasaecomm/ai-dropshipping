import { describe, expect, it } from 'vitest';
import { copyVideoProgressItem, recoveredCopyItem } from './copy-recovery';

describe('odzyskiwanie wygenerowanego filmu kopii', () => {
  it('mapuje aktywne zlecenie bez MP4 na kartę w trakcie generowania', () => {
    const progress = copyVideoProgressItem({
      id: 'job-active', source_ad_id: 'ad-active', source_asset_id: 'source-active',
      status: 'producing', blocker: null, context: { format: '9:16' },
      source_probe: { duration_s: 15.5 }, session_status: 'running', session_message: 'Higgsfield generuje film',
    });
    expect(progress).toMatchObject({
      copy_job_id: 'job-active', source_ad_id: 'ad-active', status: 'producing',
      session: { status: 'running', message: 'Higgsfield generuje film' },
      output_asset_id: null, duration_seconds: 15.5, loading: true,
      item: { media_type: 'video', loading: true, asset_id: null, source_video_asset_id: 'source-active' },
    });
  });

  // Zlecenie zablokowane przy sesji partial pokazywało „Powstaje film…”, choć MP4 nie mogło już powstać.
  it('zlecenie zablokowane albo z zakończonej sesji bez MP4 jest wstrzymane, nie „w trakcie”', () => {
    const blocked = copyVideoProgressItem({
      id: 'job-blocked', source_ad_id: '900000107', source_asset_id: 'source', job_status: 'blocked', blocker: 'Sesja nie jest aktywna.',
      context: { format: '9:16' }, source_probe: { duration_s: 13.6 }, session_status: 'partial', session_message: 'Zapisano wynik częściowy.',
    });
    expect(blocked).toMatchObject({ status: 'blocked', loading: false, item: { loading: false, stopped: true, blocker: 'Sesja nie jest aktywna.', asset_id: null } });
    const ended = copyVideoProgressItem({ id: 'job-ended', source_ad_id: 'ad', source_asset_id: 'source', job_status: 'producing', context: {}, source_probe: {}, session_status: 'failed' });
    expect(ended).toMatchObject({ loading: false, item: { loading: false, stopped: true } });
    // Przerwana sesja może jeszcze wgrać plik (copyUploadAuthorized) — film nadal powstaje.
    const interrupted = copyVideoProgressItem({ id: 'job-int', source_ad_id: 'ad', source_asset_id: 'source', job_status: 'producing', context: {}, source_probe: {}, session_status: 'interrupted' });
    expect(interrupted).toMatchObject({ loading: true, item: { loading: true } });
    expect(interrupted.item).not.toHaveProperty('stopped');
  });

  it('przestaje ładować i pokazuje MP4 natychmiast po uploadzie', () => {
    const progress = copyVideoProgressItem({
      id: 'job-uploaded', source_ad_id: 'ad-uploaded', source_asset_id: 'source-uploaded',
      output_asset_id: 'asset-uploaded', status: 'producing', context: { format: '9:16', photo_ids: ['sku'] },
      source_probe: { duration_s: 15.5 }, session_status: 'running', session_message: 'Odbieram plik',
      output_asset: { id: 'asset-uploaded', metadata: { duration_seconds: 15.5 } }, manifest: null,
    });
    expect(progress).toMatchObject({ output_asset_id: 'asset-uploaded', duration_seconds: 15.5, loading: false, item: { asset_id: 'asset-uploaded', recovered: true, loading: false } });
  });

  it('przenosi istniejący MP4 do bezpiecznego stanu oczekiwania na odbiór', () => {
    const item = recoveredCopyItem(
      {
        id: 'asset-1',
        metadata: { duration_seconds: 15.5 },
      },
      {
        id: 'job-1',
        source_ad_id: 'internet-500',
        source_asset_id: 'source-1',
        context: { format: '9:16', photo_ids: ['sku-1'] },
        manifest: null,
      },
    );

    expect(item).toMatchObject({
      recovered: true,
      asset_id: 'asset-1',
      source_ad_id: 'internet-500',
      source_video_asset_id: 'source-1',
      media_type: 'video',
      format: '9:16',
      duration_seconds: 15.5,
      review: {
        publication_ready: false,
        awaiting_listen: true,
        coverage: 'recovered_asset_without_manifest',
      },
    });
    expect((item.review as any).issues).toHaveLength(1);
  });

  it('zachowuje manifest i scenariusz, gdy MP4 ma pełny zapis produkcji', () => {
    const item = recoveredCopyItem(
      { id: 'asset-2', metadata: { duration_seconds: 12 } },
      {
        id: 'job-2',
        source_ad_id: 'ad-2',
        source_asset_id: 'source-2',
        context: { format: '9:16', photo_ids: ['sku-2'] },
        manifest: {
          version: 1,
          title: 'Film kocyka',
          aspect_ratio: '9:16',
          duration_s: 12,
          copy_pl: 'Zostań w cieple.',
          scenes: [{ start: 0, end: 12 }],
        },
      },
    );

    expect(item).toMatchObject({
      title: 'Film kocyka',
      duration_seconds: 12,
      copy_pl: { primary_text: 'Zostań w cieple.' },
      scenes: [{ start: 0, end: 12 }],
      review: { coverage: 'recovered_asset', issues: [] },
    });
  });
});
