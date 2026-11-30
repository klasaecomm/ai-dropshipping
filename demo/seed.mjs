#!/usr/bin/env node
// Demo data: one invented product taken through the competitor, supplier, research and brand stages, so a fresh panel shows
// what finished work looks like without paying for AI runs.
//   node demo/seed.mjs           create or refresh the demo product (idempotent)
//   node demo/seed.mjs --reset   remove it again
// Needs DATABASE_URL and the panel's ASSET_DIR (default /data/assets). The panel must have started once (it creates the schema).
import {createHash} from 'node:crypto';
import {mkdir, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import * as img from './images.mjs';
import {ANATOMY, ANATOMY_CARD_VERSION, AD_ID, COMPETITOR, DEMO_TAG, DOCUMENTS, DOCUMENT_IDS, FILE_IDS, FILES, IDS, productKey, results} from './content.mjs';

const assetDir = path.resolve(process.env.ASSET_DIR ?? '/data/assets');
const reset = process.argv.includes('--reset');
const log = line => console.log(`[demo] ${line}`);

/** Deletes rows of `table` with the given ids and, first, every row that references them (any depth). */
async function removeTree(db, table, ids, seen = new Set()) {
  if (!ids.length) return 0;
  const mark = `${table}:${[...ids].sort().join(',')}`;
  if (seen.has(mark)) return 0;
  seen.add(mark);
  const {rows: refs} = await db.query(`SELECT c.conrelid::regclass::text AS tbl, a.attname AS col,
      EXISTS(SELECT 1 FROM information_schema.columns k WHERE k.table_schema=current_schema() AND k.table_name=c.conrelid::regclass::text AND k.column_name='id') AS has_id
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid=$1::regclass AND cardinality(c.conkey)=1`, [table]);
  let removed = 0;
  for (const ref of refs) {
    if (ref.has_id) {
      const child = (await db.query(`SELECT id::text FROM ${ref.tbl} WHERE ${ref.col}::text = ANY($1::text[])`, [ids])).rows.map(r => r.id);
      removed += await removeTree(db, ref.tbl, child, seen);
    } else removed += (await db.query(`DELETE FROM ${ref.tbl} WHERE ${ref.col}::text = ANY($1::text[])`, [ids])).rowCount;
  }
  return removed + (await db.query(`DELETE FROM ${table} WHERE id::text = ANY($1::text[])`, [ids])).rowCount;
}

async function removeDemo(db) {
  const {rows: files} = await db.query('SELECT storage_key FROM app_assets WHERE product_id=$1', [IDS.product]);
  const removed = await removeTree(db, 'ai_product_search_results', [IDS.product]) + await removeTree(db, 'ai_product_search_sessions', [IDS.search]);
  return {removed, files: files.map(f => f.storage_key)};
}

async function unlinkFiles(keys) {
  for (const key of keys) {
    const file = path.resolve(assetDir, key);
    if (!file.startsWith(assetDir + path.sep)) continue;
    await unlink(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');
  const db = new pg.Client({connectionString: process.env.DATABASE_URL});
  await db.connect();
  const written = [];
  let old = {removed: 0, files: []};
  try {
    const schema = await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='app_schema_state'");
    if (!schema.rowCount) throw new Error('The database has no panel schema yet. Start the panel once, then run the seed.');
    await db.query('BEGIN');
    old = await removeDemo(db);
    if (reset) {
      await db.query('COMMIT');
      await unlinkFiles(old.files);
      log(`removed ${old.removed} rows and ${old.files.length} files`);
      return;
    }
    await seed(db, written);
    await db.query('COMMIT');
    // Files of the previous seed that the new one did not rewrite (same content keeps the same name).
    const {rows} = await db.query('SELECT storage_key FROM app_assets WHERE product_id=$1', [IDS.product]);
    const kept = new Set(rows.map(r => r.storage_key));
    await unlinkFiles(old.files.filter(key => !kept.has(key)));
    log(`demo product ready: ${rows.length} files; open the panel and look for "${COMPETITOR.brand}" / "Senka"`);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    // The rollback keeps the previous demo rows, so only files that none of them use are removed.
    await unlinkFiles(written.filter(key => !old.files.includes(key))).catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

async function seed(db, written) {
  const day = 86400_000, base = Date.now() - 9 * day;
  const at = (days, hours = 0) => new Date(base + days * day + hours * 3600_000).toISOString();
  await mkdir(assetDir, {recursive: true});

  await db.query(`INSERT INTO ai_product_search_sessions(id,request_id,status,target,hints,prompt,settings,message,created_at,updated_at,finished_at,used_units)
    VALUES($1,$2,'complete',5,'lampki nocne, prezenty','Dane pokazowe: przykładowe wyszukiwanie produktów',$3,'Zakończono: 1 produkt (dane pokazowe)',$4,$5,$5,0)`,
  [IDS.search, IDS.searchRequest, {demo: DEMO_TAG, sources: ['gethookd']}, at(0), at(0, 1)]);
  const evidence = {demo: DEMO_TAG, brand: {name: COMPETITOR.brand}, store: {url: COMPETITOR.store, domain: COMPETITOR.domain},
    ad: {id: AD_ID, days_active: 64, platforms: ['facebook', 'instagram'], countries: ['PL', 'DE', 'CZ']}};
  await db.query(`INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,
      problem,reason,risks,next_check,created_at)
    VALUES($1,$2,$3,$4,'lampka nocna',$5,$6,$7,$8,64,$9,$10,$11,$12,$13,$14,$15)`,
  [IDS.product, IDS.search, AD_ID, 'Lampka nocna Księżyc z pilotem (dane pokazowe)', `demo:${DEMO_TAG}`, `${COMPETITOR.domain}/products/moon-lamp`, COMPETITOR.store,
    `https://ads.example/lunadorm/${AD_ID}`, COMPETITOR.brand, evidence,
    'Dziecko nie chce zasnąć bez zapalonego światła, a zwykła lampka razi.',
    'Reklamy konkurencji działają od 64 dni w trzech krajach; produkt łatwo pokazać w krótkim filmie.',
    'Dużo tanich kopii z płaskim nadrukiem; trzeba pokazać fakturę i drewnianą podstawkę.',
    'Sprawdzić czas pracy na baterii i realny czas dostawy do Polski.', at(0, 1)]);

  // Stage sessions first (files belong to a session), results after the files exist.
  const stages = ['ads', 'store', 'supplier', 'research', 'brand'];
  const times = {ads: at(1), store: at(1, 2), supplier: at(2), research: at(4), brand: at(5)};
  for (const stage of stages)
    await db.query(`INSERT INTO app_sessions(id,request_id,product_id,stage,status,prompt,prompt_version,input,message,step,created_at,updated_at,finished_at,deadline_at)
      VALUES($1,$2,$3,$4,'running','Dane pokazowe: wynik wpisany przez demo/seed.mjs, bez wywołań AI','demo',$5,'Dane pokazowe',1,$6,$6,NULL,$6)`,
    [IDS.sessions[stage], IDS.requests[stage], IDS.product, stage, {demo: DEMO_TAG}, times[stage]]);

  const assets = {};
  const save = async (assetId, stage, kind, name, mime, bytes, metadata, sourceUrl = null) => {
    const sha = createHash('sha256').update(bytes).digest('hex'), storageKey = `${assetId}-${sha.slice(0, 16)}`;
    await writeFile(path.join(assetDir, storageKey), bytes, {mode: 0o600});
    written.push(storageKey);
    const {rows} = await db.query(`INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,source_url,metadata,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,kind,name,mime_type,size_bytes,source_url,metadata,created_at,session_id`,
    [assetId, IDS.product, IDS.sessions[stage], kind, name, mime, bytes.length, sha, storageKey, sourceUrl, metadata, times[stage]]);
    return {...rows[0], size_bytes: Number(rows[0].size_bytes), url: `/api/assets/${assetId}`};
  };
  for (const [key, stage, kind, name, metadata, draw] of FILES)
    assets[key] = await save(FILE_IDS[key], stage, kind, name, 'image/png', draw(img), metadata, stage === 'supplier' ? `https://aliexpress.example/media/${name}` : null);
  const docs = {};
  for (const [slot, [name, text]] of Object.entries(DOCUMENTS)) {
    const doc = await save(DOCUMENT_IDS[slot], 'research', 'document', name, 'text/markdown', Buffer.from(text), {demo: DEMO_TAG, purpose: 'research_document'});
    docs[slot] = doc.id;
  }

  const r = results(assets, at(2, 1));
  const key = productKey(r.selected);
  const done = {ads: r.ads, store: r.store, supplier: r.supplier, research: r.research(key, docs), brand: r.brand};
  const inputs = {
    ads: {demo: DEMO_TAG, product: {name: COMPETITOR.brand, landing_page: COMPETITOR.store}},
    store: {demo: DEMO_TAG, product: {landing_page: COMPETITOR.store}},
    supplier: {demo: DEMO_TAG},
    research: {demo: DEMO_TAG, previous: {supplier: {selected_product: r.selected}}},
    brand: {demo: DEMO_TAG, options: {brand_flow: 'research_v2'}},
  };
  for (const stage of stages)
    await db.query(`UPDATE app_sessions SET status='completed',result=$2,input=$3,message='Gotowe (dane pokazowe)',step=1,updated_at=$4,finished_at=$4 WHERE id=$1`,
      [IDS.sessions[stage], done[stage], inputs[stage], new Date(Date.parse(times[stage]) + 40 * 60_000).toISOString()]);

  const sources = ['ali-1', 'ali-2', 'ali-3'].map((k, i) => ({n: i + 1, asset_id: assets[k].id, label: i ? `Zdjęcie oferty ${i + 1}` : 'Wybrany wariant'}));
  await db.query(`INSERT INTO product_anatomy(product_id,product_key,state,card,attempts,created_at,updated_at) VALUES($1,$2,'ready',$3,1,$4,$4)`,
    [IDS.product, key, {version: ANATOMY_CARD_VERSION, ...ANATOMY, sources, usage_reference_asset_ids: [assets['ali-1'].id], model: 'dane pokazowe'}, at(4, 1)]);
}

main().catch(e => { console.error(`[demo] ${e instanceof Error ? e.message : e}`); process.exit(1); });
