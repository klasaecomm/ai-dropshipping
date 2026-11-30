import { createHash, randomUUID } from "node:crypto";
import { activeElapsedMs, resumeInfo } from "./resume";
import { baza } from "../db";
import { srodowiskoPodpiete } from "../srodowisko";
import {
  SETTINGS,
  PROMPT,
  AGENT_PROMPT,
  AGENT_FLOW,
  canonicalUrl,
  normalizedName,
  isKnown,
  eligible,
  type Ad,
  type Candidate,
  type Known,
} from "./policy";

export async function knownProducts(): Promise<Known[]> {
  const { rows } = await baza().query(`
    SELECT name,url,family,ad_id FROM known_product_exclusions
    UNION ALL SELECT name,landing_page AS url,family,ad_id FROM ai_product_search_results`);
  // Never silently truncate exclusions. A large catalogue needs a retrieval layer first.
  if (rows.length > 2500)
    throw new Error(
      "Katalog przekracza limit kontekstu wykluczeń. Sesja zatrzymana przed pobieraniem.",
    );
  return rows;
}
// A lost worker only closes its session. This never starts or retries provider work.
export async function reconcileSessions() {
  await baza().query(`UPDATE ai_product_search_sessions s
    SET status='interrupted', finished_at=now(),
      message=CASE WHEN deadline_at<=now()
        THEN 'Upłynął czas wyszukiwania. Zachowano zapisane wyniki; nie ponowiono zapytań.'
        ELSE 'Wyszukiwanie zostało przerwane przez restart lub utratę połączenia z agentem. Zachowano zapisane wyniki; nie ponowiono zapytań.' END,
      unknown_cost=unknown_cost OR EXISTS(SELECT 1 FROM ai_product_search_calls c WHERE c.session_id=s.id AND c.status='reserved')
    WHERE status='running' AND (deadline_at<=now() OR updated_at<now()-interval '90 seconds')`);
}

export async function heartbeatSession(id: string, runToken?: string) {
  // Never revive a lost lease, a cancelled session or one past its deadline.
  await baza().query(
    `UPDATE ai_product_search_sessions SET updated_at=now()
    WHERE id=$1 AND status='running' AND deadline_at>now()
      AND updated_at>=now()-interval '90 seconds' AND ($2::text IS NULL OR settings->>'run_token'=$2)`,
    [id, runToken ?? null],
  );
}

export async function session(id: string) {
  await reconcileSessions();
  const { rows } = await baza().query("SELECT * FROM ai_product_search_sessions WHERE id=$1", [id]);
  if (!rows[0]) throw new Error("Nie ma takiej sesji.");
  return rows[0];
}
export async function assertRunning(id: string, runToken?: string) {
  const s = await session(id);
  if (s.status !== "running" || (runToken && s.settings?.run_token !== runToken)) throw new Error("Sesja została zatrzymana lub została wznowiona przez innego agenta.");
  if (new Date(s.deadline_at).getTime() <= Date.now())
    throw new Error(`Osiągnięto limit ${s.settings?.max_minutes ?? SETTINGS.maxMinutes} minut; zapisano dotychczasowe wyniki.`);
  return s;
}
// Źródła sesji: GetHookd, Instagram albo oba w jednej sesji. Tory mają własny czas; sesja trwa do końca dłuższego.
export const GETHOOKD_MINUTES = SETTINGS.maxMinutes;
export function sessionMinutes(sources: string[], instagram?: { minutes: number } | null) {
  return Math.max(sources.includes("gethookd") ? GETHOOKD_MINUTES : 0, sources.includes("instagram") && instagram ? instagram.minutes + 5 : 0);
}
export async function createSession(requestId: string, target: number, hints: string, options: { sources?: ("gethookd" | "instagram")[]; instagram?: Record<string, unknown> | null } = {}) {
  await reconcileSessions();
  const db = await baza().connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(731029,1)");
    const existing = await db.query(
      "SELECT * FROM ai_product_search_sessions WHERE request_id=$1",
      [requestId],
    );
    if (existing.rows[0]) {
      await db.query("COMMIT");
      return { created: false, session: existing.rows[0] };
    }
    const active = await db.query(
      "SELECT id FROM ai_product_search_sessions WHERE status='running'",
    );
    if (active.rows.length)
      throw new Error("Inna sesja już trwa. Poczekaj na jej zakończenie albo ją zatrzymaj.");
    // Nowa sesja jako jedna sesja agenta, gdy jest środowisko wykonawcze i klucz podpisu MCP (agent.ts).
    const agent = srodowiskoPodpiete() && !!process.env.APP_SESSION_SECRET;
    const sources = options.sources?.length ? [...new Set(options.sources)] : ["gethookd" as const];
    if (sources.includes("instagram") && !agent) throw new Error("Instagram wymaga środowiska wykonawczego.");
    const now = Date.now(), instagram = sources.includes("instagram") ? options.instagram as { minutes: number } & Record<string, unknown> : null;
    const minutes = sessionMinutes(sources, instagram);
    const tracks = {
      sources,
      max_minutes: minutes,
      ...(sources.includes("gethookd") && sources.length > 1 ? { gethookd_deadline_at: new Date(now + GETHOOKD_MINUTES * 60_000).toISOString() } : {}),
      ...(instagram ? { instagram: { ...instagram, deadline_at: new Date(now + instagram.minutes * 60_000).toISOString() } } : {}),
    };
    const { rows } = await db.query(
      `INSERT INTO ai_product_search_sessions(request_id,target,hints,prompt,settings,budget_units,deadline_at)
      VALUES($1,$2,$3,$4,$5::jsonb,$6,now()+($7::text||' minutes')::interval) RETURNING *`,
      [requestId, target, hints, agent ? AGENT_PROMPT : PROMPT, JSON.stringify({...SETTINGS, ...(agent ? { agent_flow: AGENT_FLOW } : {}), ...tracks, run_token:randomUUID(), run_started_at:new Date(now).toISOString(), resume_elapsed_ms:0}), sources.includes("gethookd") ? SETTINGS.budgetCredits * 100 : 1, minutes],
    );
    await db.query("COMMIT");
    return { created: true, session: rows[0] };
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
export async function reserveCall(
  id: string,
  tool: string,
  args: Record<string, unknown>,
  units: number,
  phase = "",
  runToken?: string,
) {
  await reconcileSessions();
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(args) + phase)
    .digest("hex");
  const db = await baza().connect();
  try {
    await db.query("BEGIN");
    const { rows } = await db.query(
      "SELECT * FROM ai_product_search_sessions WHERE id=$1 FOR UPDATE",
      [id],
    );
    const s = rows[0];
    if (!s || s.status !== "running" || (runToken && s.settings?.run_token !== runToken) || new Date(s.deadline_at).getTime() <= Date.now())
      throw new Error("Sesja zatrzymana lub minął limit czasu.");
    const prior = await db.query(
      "SELECT * FROM ai_product_search_calls WHERE session_id=$1 AND tool=$2 AND fingerprint=$3",
      [id, tool, fingerprint],
    );
    if (prior.rows[0]) {
      if (prior.rows[0].status === "retryable" && prior.rows[0].reserved_units === 0 && ["get_ad", "get_user_profile", "list_niches"].includes(tool)) {
        await db.query("UPDATE ai_product_search_calls SET status='reserved',finished_at=NULL WHERE id=$1",[prior.rows[0].id]);
        await db.query("COMMIT");return {id:prior.rows[0].id,cached:null};
      }
      if (prior.rows[0].status !== "complete")
        throw new Error("Poprzednie wywołanie ma nieznany wynik. Nie ponawiam płatnego żądania.");
      await db.query("COMMIT");
      return { cached: prior.rows[0].result, id: prior.rows[0].id };
    }
    const count = await db.query(
      "SELECT count(*)::int AS n FROM ai_product_search_calls WHERE session_id=$1",
      [id],
    );
    if (count.rows[0].n >= SETTINGS.maxCalls) throw new Error("Osiągnięto limit wywołań tej sesji.");
    if (s.reserved_units + units > s.budget_units)
      throw new Error("Osiągnięto limit kredytów sesji; zatrzymano dalsze pobieranie.");
    const call = await db.query(
      `INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,reserved_units) VALUES($1,$2,$3,$4::jsonb,$5) RETURNING id`,
      [id, tool, fingerprint, JSON.stringify(args), units],
    );
    await db.query(
      "UPDATE ai_product_search_sessions SET reserved_units=reserved_units+$2,updated_at=now() WHERE id=$1",
      [id, units],
    );
    await db.query("COMMIT");
    return { id: call.rows[0].id, cached: null };
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
export async function completeCall(id: string, callId: string, payload: Record<string, any>) {
  await reconcileSessions();
  const used = Number(payload.used_credits);
  if (payload.used_credits == null || !Number.isFinite(used) || used < 0)
    throw new Error("GetHookd nie podał kosztu. Zatrzymano sesję; rezerwacja pozostaje.");
  const units = Math.ceil(used * 100 - 1e-8);
  const balance = payload.remaining_credits == null ? null : Number(payload.remaining_credits);
  const db = await baza().connect();
  try {
    await db.query("BEGIN");
    const { rows } = await db.query(
      "UPDATE ai_product_search_calls SET used_units=$2,status='complete',result=$3::jsonb,finished_at=now() WHERE id=$1 AND status='reserved' RETURNING reserved_units",
      [callId, units, JSON.stringify(payload)],
    );
    if (!rows.length) throw new Error("Wywołanie już rozliczone.");
    await db.query(
      "UPDATE ai_product_search_sessions SET used_units=used_units+$2,balance_after=$3,updated_at=now(),unknown_cost=EXISTS(SELECT 1 FROM ai_product_search_calls WHERE session_id=$1 AND status='reserved') WHERE id=$1",
      [id, units, Number.isFinite(balance) ? balance : null],
    );
    await db.query("COMMIT");
    if (units > rows[0].reserved_units)
      throw new Error("GetHookd naliczył koszt wyższy od rezerwacji. Zatrzymano sesję.");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
export async function progress(id: string, message: string, step?: number, runToken?: string) {
  await baza().query(
    "UPDATE ai_product_search_sessions SET message=$2,updated_at=now(),step=GREATEST(COALESCE($3,step),step) WHERE id=$1 AND status='running' AND ($4::text IS NULL OR settings->>'run_token'=$4)",
    [id, message, step ?? null, runToken ?? null],
  );
}
/** complete: koordynator kilku źródeł sam rozstrzyga, czy każdy tor osiągnął swój cel (inaczej liczba wyników ≥ target). */
export async function finish(id: string, message: string, failed = false, runToken?: string, complete?: boolean) {
  await baza().query(
    `UPDATE ai_product_search_sessions s SET status=CASE
    WHEN $5::boolean IS TRUE OR $5::boolean IS NULL AND (SELECT count(*) FROM ai_product_search_results WHERE session_id=s.id)>=s.target THEN 'complete'
    WHEN EXISTS(SELECT 1 FROM ai_product_search_results WHERE session_id=s.id) THEN 'partial'
    WHEN $3 THEN 'failed' ELSE 'partial' END, message=$2,error=CASE WHEN $3 THEN $2 ELSE NULL END,finished_at=now(),updated_at=now(),
    unknown_cost=EXISTS(SELECT 1 FROM ai_product_search_calls WHERE session_id=s.id AND status='reserved')
    WHERE id=$1 AND status='running' AND ($4::text IS NULL OR settings->>'run_token'=$4)`,
    [id, message, failed, runToken ?? null, complete ?? null],
  );
}
export async function saveCandidate(id: string, c: Candidate, ad: Ad, runToken?: string): Promise<boolean> {
  if (!eligible(ad) || !c.physical_gadget || c.excluded_category || c.already_known) return false;
  // Re-read immediately before saving; new products may have been added while agent ran.
  if (isKnown(ad, c, await knownProducts())) return false;
  const { rowCount } = await baza().query(
    `INSERT INTO ai_product_search_results
    (session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15
    WHERE EXISTS(SELECT 1 FROM ai_product_search_sessions s WHERE s.id=$1 AND s.status='running' AND s.deadline_at>now() AND ($16::text IS NULL OR s.settings->>'run_token'=$16)
      AND (SELECT count(*) FROM ai_product_search_results WHERE session_id=s.id AND ad_id>0)<s.target)
    ON CONFLICT DO NOTHING`,
    [
      id,
      ad.id,
      c.name,
      c.family,
      normalizedName(c.family),
      canonicalUrl(ad.landing_page),
      ad.landing_page,
      ad.share_url,
      ad.days_active,
      ad.brand?.name ?? null,
      JSON.stringify({ ...ad, verified_at: new Date().toISOString() }),
      c.problem,
      c.reason,
      c.risks,
      c.next_check,
      runToken ?? null,
    ],
  );
  return !!rowCount;
}
export async function listSessions() {
  await reconcileSessions();
  const { rows } = await baza()
    .query(`SELECT s.*,(SELECT count(*)::int FROM ai_product_search_results WHERE session_id=s.id) AS result_count
    FROM ai_product_search_sessions s WHERE COALESCE(s.settings->>'manual','false')<>'true' ORDER BY created_at DESC LIMIT 30`);
  return rows;
}

export async function searchResumeInfo(s: any) {
  const [calls,models] = await Promise.all([baza().query('SELECT * FROM ai_product_search_calls WHERE session_id=$1',[s.id]),baza().query('SELECT * FROM app_search_model_calls WHERE session_id=$1',[s.id])]);
  return resumeInfo(s,calls.rows,models.rows);
}
export async function resumeSearch(id: string) {
  await reconcileSessions();
  const db=await baza().connect();
  try {
    await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(731029,1)');
    const {rows}=await db.query('SELECT * FROM ai_product_search_sessions WHERE id=$1 FOR UPDATE',[id]);
    const current=rows[0];if(!current)throw new Error('Nie ma takiej sesji.');
    if(current.status==='running'){await db.query('COMMIT');return {id,created:false,session:current};}
    const active=await db.query("SELECT id FROM ai_product_search_sessions WHERE status='running'");
    if(active.rows.length)throw new Error('Inna sesja już trwa. Poczekaj na jej zakończenie albo ją zatrzymaj.');
    const [calls,models]=await Promise.all([db.query('SELECT * FROM ai_product_search_calls WHERE session_id=$1',[id]),db.query('SELECT * FROM app_search_model_calls WHERE session_id=$1',[id])]);
    const info=resumeInfo(current,calls.rows,models.rows);if(!info.can_resume)throw new Error(info.resume_reason!);
    // A completed final checkpoint is a continuation boundary, not an action to replay.
    const checkpoint=calls.rows.find(call=>call.tool==='agent_finish' && call.status==='complete' && call.fingerprint===`finish-${current.step}`);
    const elapsed=activeElapsedMs(current),now=Date.now();
    const settings={...current.settings,...(checkpoint?{continue_after_step:Number(current.step)}:{}),maxTurns:SETTINGS.maxTurns,maxCalls:SETTINGS.maxCalls,model:SETTINGS.model,effort:SETTINGS.effort,resume_elapsed_ms:elapsed,run_started_at:new Date(now).toISOString(),run_token:randomUUID(),
      // Każdy tor dostaje resztę własnego czasu liczonego od wspólnego startu sesji.
      ...(current.settings?.gethookd_deadline_at?{gethookd_deadline_at:new Date(now+Math.max(0,GETHOOKD_MINUTES*60_000-elapsed)).toISOString()}:{}),
      ...(current.settings?.instagram?{instagram:{...current.settings.instagram,deadline_at:new Date(now+Math.max(0,Number(current.settings.instagram.minutes)*60_000-elapsed)).toISOString()}}:{})};
    await db.query("UPDATE ai_product_search_calls SET status='retryable' WHERE session_id=$1 AND status='reserved' AND reserved_units=0 AND tool IN ('get_ad','get_user_profile','list_niches')",[id]);
    const resumed=await db.query("UPDATE ai_product_search_sessions SET status='running',error=NULL,settings=$2,message='Wznawianie z zapisanych reklam i decyzji',finished_at=NULL,updated_at=now(),deadline_at=now()+($3::text||' milliseconds')::interval WHERE id=$1 RETURNING *",[id,settings,info.resume_remaining_ms]);
    await db.query('COMMIT');return {id,created:true,session:resumed.rows[0]};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
