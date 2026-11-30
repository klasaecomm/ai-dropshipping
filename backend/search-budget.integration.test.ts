import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { handler } from './index';
import { createSession, reserveCall } from './search/store';

// These tests use an isolated PostgreSQL database; no provider work is started.
vi.mock('./search/runner', () => ({ configured: () => true, runSession: vi.fn(async () => {}) }));

describe.skipIf(!process.env.TEST_DATABASE_URL)('search budget and target', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
    await initDb();
  });
  beforeEach(async () => {
    await baza().query('TRUNCATE ai_product_search_sessions CASCADE');
  });
  afterAll(async () => { await closeDb(); });

  it('migrates the old ceiling idempotently without increasing historical budgets', async () => {
    await baza().query(`
      ALTER TABLE ai_product_search_sessions DROP CONSTRAINT ai_product_search_sessions_budget_units_check;
      ALTER TABLE ai_product_search_sessions ADD CONSTRAINT ai_product_search_sessions_budget_units_check CHECK(budget_units BETWEEN 1 AND 200);
      ALTER TABLE ai_product_search_sessions ALTER COLUMN budget_units SET DEFAULT 200;
    `);
    const old = (await baza().query(`
      INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings)
      VALUES($1,'complete',8,'historical prompt','{"budgetCredits":2}') RETURNING id
    `, [randomUUID()])).rows[0];
    await initDb({force:true});
    await initDb({force:true});
    const historical = (await baza().query('SELECT budget_units,settings FROM ai_product_search_sessions WHERE id=$1', [old.id])).rows[0];
    expect(historical).toMatchObject({ budget_units: 200, settings: { budgetCredits: 2 } });
    const fresh = (await baza().query(`
      INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings)
      VALUES($1,'complete',10,'new prompt','{}') RETURNING budget_units
    `, [randomUUID()])).rows[0];
    expect(fresh.budget_units).toBe(500);
    await expect(baza().query('UPDATE ai_product_search_sessions SET budget_units=501 WHERE id=$1', [old.id])).rejects.toMatchObject({ code: '23514' });
  });

  it('defaults the start API to ten products and persists the five-credit budget', async () => {
    const response = await handler(new Request('http://app.test/api/search/sessions/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: randomUUID() }),
    }));
    expect(response?.status).toBe(202);
    const result = await response!.json();
    const saved = (await baza().query('SELECT target,budget_units,settings,prompt FROM ai_product_search_sessions WHERE id=$1', [result.id])).rows[0];
    expect(saved).toMatchObject({ target: 10, budget_units: 500, settings: { budgetCredits: 5 } });
    expect(saved.prompt).toContain('budżet 5 kredytów');
  });

  it('allows reservations above the previous ceiling but rejects spending above five credits', async () => {
    const { session } = await createSession(randomUUID(), 10, '');
    await reserveCall(session.id, 'search_ads', { query: 'first' }, 300, '', session.settings.run_token);
    await reserveCall(session.id, 'search_ads', { query: 'second' }, 200, '', session.settings.run_token);
    await expect(reserveCall(session.id, 'search_ads', { query: 'third' }, 1, '', session.settings.run_token)).rejects.toThrow('limit kredytów');
    const saved = (await baza().query('SELECT reserved_units FROM ai_product_search_sessions WHERE id=$1', [session.id])).rows[0];
    expect(saved.reserved_units).toBe(500);
  });
});
