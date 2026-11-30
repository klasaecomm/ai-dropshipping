// Demo data stays consistent with the rules the panel applies to real stage results.
import {describe, expect, it} from 'vitest';
import {researchOutdated, researchProductKey} from '../backend/research-source';
import {ANATOMY_VERSION} from '../backend/product-anatomy';
import * as content from './content.mjs';
import * as images from './images.mjs';

const assets = Object.fromEntries(content.FILES.map(([key]) => [key, {id: content.FILE_IDS[key], url: `/api/assets/${content.FILE_IDS[key]}`}]));
const r = content.results(assets, '2026-01-01T00:00:00.000Z');

describe('demo data', () => {
  it('computes the research product key exactly like the backend', () => {
    expect(content.productKey(r.selected)).toBe(researchProductKey(r.selected));
  });
  it('research matches the selected AliExpress offer, so the panel does not mark it outdated', () => {
    const research = r.research(content.productKey(r.selected), content.DOCUMENT_IDS);
    expect(researchOutdated(r.selected, r.selected, research)).toBeNull();
  });
  it('anatomy card is current, so the panel does not rebuild it with a paid AI call', () => {
    expect(content.ANATOMY_CARD_VERSION).toBeGreaterThanOrEqual(ANATOMY_VERSION);
  });
  it('uses only reserved example domains', () => {
    const urls = JSON.stringify([r, content.COMPETITOR, content.OFFER, content.DOCUMENTS]).match(/https?:\/\/[^"'\s)]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(new URL(url).hostname).toMatch(/(^|\.)example$/);
  });
  it('draws distinct PNG files above the size the panel treats as icons', () => {
    const files = content.FILES.map(([, , , , , draw]) => draw(images) as Buffer);
    for (const file of files) {
      expect(file.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(file.length).toBeGreaterThan(10_000);
    }
    expect(new Set(files.map(f => f.toString('base64'))).size).toBe(files.length);
  });
});
