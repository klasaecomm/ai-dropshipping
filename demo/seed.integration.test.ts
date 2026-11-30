// demo/seed.mjs on real PostgreSQL, in its own database (other integration tests truncate shared tables).
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import pg from 'pg';
import {IDS} from './content.mjs';

const enabled = !!process.env.TEST_DATABASE_URL;
const run = promisify(execFile);
const dbName = `demo_seed_${process.pid}`;
let url = '', assetDir = '';
const seed = (...args: string[]) => run(process.execPath, [path.resolve('demo/seed.mjs'), ...args], {env: {...process.env, DATABASE_URL: url, ASSET_DIR: assetDir}});
const admin = async <T>(work: (c: pg.Client) => Promise<T>) => { const c = new pg.Client({connectionString: process.env.TEST_DATABASE_URL}); await c.connect(); try { return await work(c); } finally { await c.end(); } };

describe.skipIf(!enabled)('demo seed', () => {
  let db: typeof import('../backend/db'), api: typeof import('../backend/index');
  beforeAll(async () => {
    await admin(c => c.query(`DROP DATABASE IF EXISTS ${dbName}`).then(() => c.query(`CREATE DATABASE ${dbName}`)));
    const u = new URL(process.env.TEST_DATABASE_URL!); u.pathname = `/${dbName}`; url = u.toString();
    assetDir = await mkdtemp(path.join(tmpdir(), 'demo-seed-assets-'));
    process.env.DATABASE_URL = url; process.env.ASSET_DIR = assetDir;
    db = await import('../backend/db'); api = await import('../backend/index');
    await db.initDb();
  }, 60_000);
  afterAll(async () => {
    await db?.closeDb();
    await admin(c => c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`));
    if (assetDir) await rm(assetDir, {recursive: true, force: true});
  }, 60_000);
  const get = async (p: string) => { const r = await api.handler(new Request(`http://panel.test${p}`)); return r!.json() as Promise<any>; };

  it('creates one finished product, is idempotent and is fully removed by --reset', async () => {
    await seed();
    await seed();
    const {products} = await get('/api/products');
    expect(products.map((p: any) => p.id)).toEqual([IDS.product]);
    const detail = await get(`/api/products/${IDS.product}`);
    const stages = Object.fromEntries(detail.stages.map((s: any) => [s.key, s]));
    for (const key of ['ads', 'store', 'supplier', 'research', 'brand']) expect(stages[key].status, key).toBe('completed');
    expect(stages.research.outdated ?? null).toBeNull();
    expect(stages.supplier.result.selected_product.ready).toBe(true);
    expect(stages.brand.result.approval.status).toBe('approved');
    expect(detail.product.image_url).toMatch(/^\/api\/assets\//);
    const files = await readdir(assetDir);
    expect(files).toHaveLength(detail.assets.length);
    // Thumbnails and files are served by the panel (the list and tabs use ?w=).
    const thumb = await api.handler(new Request(`http://panel.test${detail.product.image_url}?w=160`));
    expect(thumb!.status).toBe(200);

    await seed('--reset');
    expect((await get('/api/products')).products).toEqual([]);
    expect(await readdir(assetDir)).toEqual([]);
    const left = await db.baza().query("SELECT count(*)::int AS n FROM app_sessions WHERE product_id=$1", [IDS.product]);
    expect(left.rows[0].n).toBe(0);
  }, 120_000);
});
