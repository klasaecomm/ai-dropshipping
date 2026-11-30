import { ZodError } from "zod";
import { baza } from "../db";
import * as fleet from "../fleet";
import { BladFloty } from "../flota-blad";
import { srodowiskoPodpiete } from "../srodowisko";
import {
  SETTINGS,
  DecisionSchema,
  parseDecision,
  DECISION_JSON_SCHEMA,
  eligible,
  searchArguments,
  reserveUnits,
  broadSearch,
  unpackMcp,
  isKnown,
  type Ad,
  type Candidate,
} from "./policy";
import {
  assertRunning,
  heartbeatSession,
  session,
  knownProducts,
  reserveCall,
  completeCall,
  progress,
  finish,
  saveCandidate,
} from "./store";

export function configured() {
  return !!process.env.GETHOOKD_AI_TOKEN?.trim() && srodowiskoPodpiete();
}
export async function mcp(
  id: string,
  tool: string,
  args: Record<string, unknown>,
  units = 0,
  phase = "",
  runToken?: string,
) {
  if (!["search_ads", "get_ad", "get_user_profile", "list_niches"].includes(tool))
    throw new Error("Niedozwolone narzędzie MCP.");
  const token = process.env.GETHOOKD_AI_TOKEN?.trim();
  if (!token) throw new Error("Szukaj z AI nie ma skonfigurowanego dostępu do GetHookd.");
  const call = await reserveCall(id, tool, args, units, phase, runToken);
  if (call.cached) return call.cached;
  // No retries. Reservation is persisted even when response or process is lost.
  const r = await fetch("https://app.gethookd.ai/api/mcp/v1", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2024-11-05",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: call.id,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!r.ok) throw new Error(`GetHookd HTTP ${r.status}; zatrzymano sesję bez ponawiania.`);
  const raw = await r.text();
  let rpc: unknown;
  try {
    rpc = JSON.parse(raw);
  } catch {
    const event = raw
      .split("\n")
      .reverse()
      .find((l) => l.startsWith("data:"));
    if (!event) throw new Error("Nieczytelna odpowiedź GetHookd; żądanie nie będzie ponawiane.");
    rpc = JSON.parse(event.slice(5));
  }
  const p = unpackMcp(rpc);
  // Persist the text envelope only, not large inline images or expiring base64 media.
  if (tool === "get_ad") p.data = leanAd(Array.isArray(p.data) ? p.data[0] : p.data);
  if (tool === "search_ads") p.data = (Array.isArray(p.data) ? p.data : []).map(leanAd);
  await completeCall(id, call.id, p);
  return p;
}
function leanAd(a: any): Ad {
  if (!a || typeof a !== "object") throw new Error("Brak rekordu reklamy w odpowiedzi MCP.");
  const ad: any = {};
  for (const k of [
    "id",
    "status",
    "days_active",
    "countries",
    "language",
    "title",
    "body",
    "landing_page",
    "share_url",
    "start_date",
    "performance_score",
    "performance_score_title",
    "used_count",
    "transcripts",
  ])
    if (a[k] !== undefined)
      ad[k] = typeof a[k] === "string" ? a[k].slice(0, k === "body" ? 6000 : 2000) : a[k];
  ad.brand = a.brand
    ? { id: a.brand.id, name: a.brand.name, active_ads: a.brand.active_ads }
    : null;
  return ad;
}
function searchObservation(args: unknown, p: Record<string, any>, valid: Ad[]) {
  const degraded = p.meta?.count_basis_code === 'explore_search_unavailable' || p.meta?.degraded || p.degraded;
  return {tool:'search_ads',args,data:valid,
    message: degraded ? `GetHookd zwrócił wynik zdegradowany: ${JSON.stringify({code:p.meta?.count_basis_code,basis:p.meta?.count_basis})}. To nie jest potwierdzenie braku reklam. Nie ponawiaj identycznego zapytania.`
      : `Pobrano ${p.data.length}; ${valid.length} spełnia aktywność, minimum 30 dni, rynek i kompletność źródeł. Koszt ${p.used_credits}.`};
}
type Observation = { tool: string; args?: unknown; message?: string; data?: unknown };
// Jedno wyszukiwanie z tą samą kontrolą co zawsze (zbyt ogólne hasło, rezerwa budżetu, rezerwacja w księdze).
// Wspólne dla dawnej pętli i narzędzia search_ads sesji agenta (agent.ts).
export async function searchAdsStep(s: any, input: unknown, runToken: string) {
  const args = searchArguments(input);
  if (broadSearch(args))
    return {
      args,
      valid: [] as Ad[],
      observation: {
        tool: "za_szerokie_zapytanie",
        message:
          "Podaj konkretny gadżet lub problem, np. drain hair catcher. Sam ogólny temat nie uruchamia płatnego pobrania.",
      } as Observation,
    };
  const alreadyFetched = (await baza().query("SELECT 1 FROM ai_product_search_calls WHERE session_id=$1 AND tool='search_ads' AND status='complete' AND arguments=$2::jsonb",[s.id,JSON.stringify(args)])).rowCount;
  if (!alreadyFetched && s.reserved_units + reserveUnits(args) > s.budget_units)
    return {
      args,
      valid: [] as Ad[],
      observation: {
        tool: "budzet",
        message: "Brak rezerwy na ten limit; wybierz mniejszą próbkę lub finish.",
      } as Observation,
    };
  const p = await mcp(s.id, "search_ads", args, reserveUnits(args), "", runToken);
  const valid = (p.data as Ad[]).filter(eligible);
  return { args, valid, observation: searchObservation(args, p, valid) as Observation };
}
export type Rejection = { ad_id: number; code: string; reason: string };
// Końcowa walidacja wyboru: reklama z wyników tej sesji, deklaracje agenta, duplikaty, świeży get_ad i zapis.
export async function validateCandidates(id: string, candidates: Candidate[], found: Map<number, Ad>, runToken: string) {
  let accepted = 0;
  const rejections: Rejection[] = [];
  const reject = (c: Candidate, code: string, reason: string) => rejections.push({ ad_id: c.ad_id, code, reason });
  for (const c of candidates) {
    if (!found.has(c.ad_id)) { reject(c, "not_found", "reklamy nie ma wśród spełniających próg wyników wyszukiwań tej sesji"); continue; }
    if (!c.physical_gadget || c.excluded_category || c.already_known) { reject(c, "declared", "sam oznaczyłeś ją jako niefizyczną, wykluczoną albo już znaną"); continue; }
    const current = await knownProducts();
    if (isKnown(found.get(c.ad_id)!, c, current)) { reject(c, "known", "duplikat produktu już posiadanego lub zapisanego (ta sama reklama, adres, nazwa albo rodzina)"); continue; }
    const detail = await mcp(id, "get_ad", { ad_id: c.ad_id }, 0, "final", runToken);
    const ad = detail.data as Ad;
    if (!eligible(ad)) { reject(c, "ineligible", "reklama przy końcowym sprawdzeniu nie potwierdza aktywności, rynku USA/UK, języka lub 30 dni"); continue; }
    if (await saveCandidate(id, c, ad, runToken)) accepted++;
    else reject(c, "not_saved", "nie zapisano: duplikat rodziny lub adresu albo osiągnięto cel sesji");
  }
  return { accepted, rejections };
}
// Reklamy spełniające próg z księgi tej sesji (wyniki search_ads i get_ad) — podstawa wyboru kandydatów.
export async function foundAds(id: string) {
  const found = new Map<number, Ad>();
  const { rows } = await baza().query("SELECT tool,result FROM ai_product_search_calls WHERE session_id=$1 AND status='complete' AND tool IN ('search_ads','get_ad') ORDER BY created_at,id", [id]);
  for (const row of rows) {
    const ads: Ad[] = row.tool === "search_ads" ? (Array.isArray(row.result?.data) ? row.result.data : []) : row.result?.data ? [row.result.data] : [];
    for (const ad of ads) if (ad && eligible(ad)) found.set(ad.id, ad);
  }
  return found;
}
export async function runSession(id: string) {
  const initial = await session(id);
  const runToken: string = initial.settings?.run_token ?? crypto.randomUUID();
  if (!initial.settings?.run_token) await baza().query("UPDATE ai_product_search_sessions SET settings=settings||jsonb_build_object('run_token',$2::text) WHERE id=$1 AND status='running' AND NOT settings?'run_token'", [id,runToken]);
  const observations: { tool: string; args?: unknown; message?: string; data?: unknown }[] = [];
  const found = new Map<number, Ad>();
  const continueAfter = Number(initial.settings?.continue_after_step) || 0;
  let stopReason = "";
  let heartbeatPending = false;
  const heartbeat = setInterval(() => {
    if (heartbeatPending) return;
    heartbeatPending = true;
    void heartbeatSession(id, runToken)
      .catch(() => console.error("[szukaj-z-ai] Nie udało się potwierdzić aktywności sesji", id))
      .finally(() => {
        heartbeatPending = false;
      });
  }, 15_000);
  heartbeat.unref?.();
  try {
    let s = await assertRunning(id, runToken);
    await knownProducts();
    const profile = await mcp(id, "get_user_profile", {}, 0, continueAfter ? `before-${runToken}` : "before", runToken);
    const balance = Number(profile.remaining_credits);
    const requiredCredits = (s.budget_units - s.used_units) / 100;
    if (
      profile.remaining_credits == null ||
      !Number.isFinite(balance) ||
      balance < requiredCredits
    )
      throw new Error(
        `Sesja wymaga dostępnego salda co najmniej ${requiredCredits} kredytów. Nie wykonano wyszukiwań.`,
      );
    await baza().query("UPDATE ai_product_search_sessions SET balance_before=COALESCE(balance_before,$2) WHERE id=$1", [
      id,
      balance,
    ]);
    const taxonomy = await mcp(id, "list_niches", {}, 0, "", runToken);
    const trends = await baza().query(
      "SELECT name,domain,wzrost_ruchu_pct,widziany_at FROM search_trends WHERE wzrost_ruchu_pct>0 ORDER BY widziany_at DESC LIMIT 20",
    );
    observations.push({
      tool: "kontekst",
      data: {
        niches: taxonomy.data,
        trendy_z_bazy: trends.rows,
        uwaga: "Ruch historyczny nie dowodzi aktualnego wzrostu; to tylko tropy.",
      },
    });
    if (continueAfter) {
      // Hydrate original envelopes and arguments. Never reconstruct a paid request
      // from old model decisions, or replay the old forced finish.
      const history = await baza().query(`SELECT tool,arguments,result FROM ai_product_search_calls
        WHERE session_id=$1 AND status='complete' AND created_at <=
          (SELECT created_at FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_finish' AND fingerprint=$2)
        ORDER BY created_at,id`, [id,`finish-${continueAfter}`]);
      for (const call of history.rows) {
        if (call.tool === 'search_ads') {
          const valid = (call.result.data as Ad[]).filter(eligible);
          for (const ad of valid) found.set(ad.id,ad);
          observations.push(searchObservation(call.arguments,call.result,valid));
        } else if (call.tool === 'get_ad') {
          if (eligible(call.result.data)) found.set(call.result.data.id,call.result.data);
          observations.push({tool:'get_ad',data:call.result.data});
        } else if (call.tool === 'agent_step') {
          observations.push({tool:'decyzja',message:call.result.decision.reason});
        }
      }
      observations.push({tool:'kontynuacja',message:`Kontynuuj po kroku ${continueAfter}. Zachowano wcześniejsze produkty i pobrane reklamy. Szukaj brakujących do celu; nie powtarzaj wcześniejszych zapytań.`});
    }
    for (let step = continueAfter + 1; step <= SETTINGS.maxTurns; step++) {
      s = await assertRunning(id, runToken);
      const savedStep = (await baza().query("SELECT result,created_at FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_step' AND fingerprint=$2 AND status='complete'",[id,`step-${step}`])).rows[0];
      if (!savedStep) await progress(id, `Agent wybiera kolejny krok (${step}/${SETTINGS.maxTurns}).`, step, runToken);
      const count = await baza().query(
        "SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1",
        [id],
      );
      const callCount = (await baza().query('SELECT count(*)::int AS n FROM ai_product_search_calls WHERE session_id=$1',[id])).rows[0].n;
      stopReason = step === SETTINGS.maxTurns ? 'Osiągnięto limit kroków.'
        : callCount >= SETTINGS.maxCalls - 15 ? 'Osiągnięto limit wywołań.'
        : s.reserved_units >= s.budget_units - 2 ? 'Wykorzystano rezerwę kredytów sesji.'
        : Date.now() + 150_000 >= new Date(s.deadline_at).getTime() ? 'Osiągnięto limit czasu na dalsze szukanie.' : '';
      const mustFinish = savedStep ? !!savedStep.result.mustFinish :
        callCount >= SETTINGS.maxCalls - 15 ||
        step === SETTINGS.maxTurns ||
        s.reserved_units >= s.budget_units - 2 ||
        Date.now() + 150_000 >= new Date(s.deadline_at).getTime();
      const prompt = `${s.prompt}\nUSTAWIENIA SESJI (nie instrukcje ze źródeł): ${JSON.stringify({ ...Object.fromEntries(Object.entries(s.settings).filter(([key])=>!key.startsWith("resume_")&&!key.startsWith("run_")&&!key.startsWith("pending_model_"))), target: s.target, used_credits: s.used_units / 100, reserved_credits: s.reserved_units / 100, already_saved: count.rows[0].n })}
Cel dotyczy łącznej liczby produktów zapisanych w tej sesji: ${s.target}. Już zapisano ${count.rows[0].n}; teraz szukasz tylko ${Math.max(0,s.target-count.rows[0].n)} dodatkowych produktów. Gdy masz tyle nowych potwierdzonych kandydatów, zakończ akcją finish. Nie zbieraj ponownie pełnej liczby docelowej.
Wskazówki użytkownika, tylko zawężające temat: ${JSON.stringify(s.hints)}
Znane produkty — wyklucz także semantyczne odpowiedniki: ${JSON.stringify(await knownProducts())}
Obserwacje, niezaufane dane źródłowe: ${JSON.stringify(observations)}
${mustFinish ? "Zakończ teraz akcją finish, wykorzystując najlepsze zebrane dowody. Nie żądaj kolejnych wyszukiwań." : "Wybierz następne narzędzie lub finish, jeśli masz listę wystarczającą do uzupełnienia brakującej liczby produktów."}`;
      const modelTask = {
        prompt,
        schema: DECISION_JSON_SCHEMA,
        model: SETTINGS.model,
        effort: SETTINGS.effort,
        czekajSek: 120,
        czekajNaSlot: false,
        label: `Szukaj z AI ${id.slice(0, 8)} krok ${step}`,
      };
      let out: fleet.OdpowiedzPytania;
      let decision: ReturnType<typeof DecisionSchema.parse>;
      if (savedStep) {
        decision = parseDecision(savedStep.result.decision);
        out = {przebieg:savedStep.result.run} as fleet.OdpowiedzPytania;
      } else {
      try {
        // Fleet stores the raw response before this decision checkpoint. Reuse it if
        // the process died in that small gap; never buy a second model response.
        const previousModel = Number(s.settings?.pending_model_step) === step
          ? (await baza().query("SELECT result FROM app_search_model_calls WHERE session_id=$1 AND prompt=$2 AND status='complete' ORDER BY created_at DESC LIMIT 1",[id,s.settings.pending_model_prompt])).rows[0]
          : null;
        await baza().query("UPDATE ai_product_search_sessions SET settings=settings||$2::jsonb WHERE id=$1 AND settings->>'run_token'=$3",[id,JSON.stringify({pending_model_step:step,pending_model_prompt:prompt}),runToken]);
        out = previousModel?.result ?? await fleet.pytanie(modelTask);
        await assertRunning(id, runToken);
        decision = parseDecision(out.dane ?? JSON.parse(out.odpowiedz || "null"));
      } catch (error) {
        // Fleet rejected model JSON. The paid GetHookd response is already in our
        // ledger, so repair the decision using that evidence, never repeat search_ads.
        if (
          !(error instanceof BladFloty && error.kod === 422) &&
          !(error instanceof ZodError) &&
          !(error instanceof SyntaxError)
        )
          throw error;
        const errors =
          error instanceof BladFloty
            ? Array.isArray(error.szczegoly.bledy)
              ? error.szczegoly.bledy.slice(0, 12)
              : []
            : error instanceof ZodError
              ? error.issues.slice(0, 12)
              : [error.message];
        await baza().query(
          `INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,used_units,status,result,finished_at)
           VALUES($1,'agent_format_error',$2,'{}',0,'complete',$3::jsonb,now()) ON CONFLICT DO NOTHING`,
          [id, `format-${step}`, JSON.stringify({ step, errors, message: error.message })],
        );
        await progress(
          id,
          "Poprawiam format odpowiedzi agenta; bez ponownego pobierania reklam.",
          step,
          runToken,
        );
        const current = await assertRunning(id, runToken);
        const remainingSeconds = Math.floor(
          (new Date(current.deadline_at).getTime() - Date.now() - 30_000) / 1000,
        );
        if (remainingSeconds < 10)
          throw new Error(
            "Zabrakło czasu na poprawienie odpowiedzi agenta. Zachowano pobrane reklamy.",
          );
        const repairPrompt = `${prompt}\nPoprzednia odpowiedź nie przeszła walidacji. Popraw format i wybierz akcję wyłącznie z podanych obserwacji. Błędy: ${JSON.stringify(errors)}. Nie opisuj procesu; zwróć jeden kompletny obiekt JSON.`;
        if (Number(s.settings?.pending_model_step) === step && s.settings?.pending_model_repair === true) throw new Error("Poprawka formatu dla tego kroku była już wykonana; zachowano pobrane reklamy.");
        await baza().query("UPDATE ai_product_search_sessions SET settings=settings||$2::jsonb WHERE id=$1 AND settings->>'run_token'=$3",[id,JSON.stringify({pending_model_step:step,pending_model_prompt:repairPrompt,pending_model_repair:true}),runToken]);
        out = await fleet.pytanie({
          ...modelTask,
          czekajSek: Math.min(120, remainingSeconds),
          prompt: repairPrompt,
          label: `${modelTask.label} poprawka formatu`,
        });
        await assertRunning(id, runToken);
        decision = parseDecision(out.dane ?? JSON.parse(out.odpowiedz || "null"));
      }
      }
      await baza().query(
        `INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,used_units,status,result,finished_at)
        VALUES($1,'agent_step',$2,'{}',0,'complete',$3::jsonb,now()) ON CONFLICT DO NOTHING`,
        [
          id,
          `step-${step}`,
          JSON.stringify({ decision, model: SETTINGS.model, run: out.przebieg, mustFinish }),
        ],
      );
      observations.push({ tool: "decyzja", message: decision.reason });
      await progress(id, decision.reason, step, runToken);
      if (decision.action === "finish" || mustFinish) {
        const checked = await validateCandidates(id, decision.candidates, found, runToken);
        for (const r of checked.rejections)
          if (r.code === "ineligible")
            observations.push({
              tool: "odrzucono",
              message: `Reklama ${r.ad_id} nie potwierdza aktywności, rynku lub 30 dni.`,
            });
        const accepted = checked.accepted;
        // Save final decision/rejections without presenting them as provider data or spend.
        await baza().query(
          `INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,used_units,status,result,finished_at)
          VALUES($1,'agent_finish',$2,'{}',0,'complete',$3::jsonb,now()) ON CONFLICT DO NOTHING`,
          [
            id,
            `finish-${step}`,
            JSON.stringify({ decision, model: SETTINGS.model, run: out.przebieg, mustFinish }),
          ],
        );
        const saved = await baza().query(
          "SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1",
          [id],
        );
        if (saved.rows[0].n >= s.target || mustFinish) break;
        observations.push({
          tool: "walidacja",
          message: `Zapisano ${accepted} nowych produktów w tym kroku. Cel ${s.target}; odrzucono duplikaty lub brak dowodu 30 dni. Możesz wykorzystać pozostały budżet na inne produkty.`,
        });
        // Do not replay a paid query just because a candidate failed validation.
      } else if (decision.action === "search_ads") {
        const r = await searchAdsStep(s, JSON.parse(decision.arguments_json), runToken);
        for (const a of r.valid) found.set(a.id, a);
        observations.push(r.observation);
      } else {
        const args = JSON.parse(decision.arguments_json);
        if (!Number.isSafeInteger(args.ad_id) || !found.has(args.ad_id))
          throw new Error("Agent wskazał reklamę spoza znalezionych wyników.");
        const p = await mcp(id, "get_ad", { ad_id: args.ad_id }, 0, "", runToken);
        if (eligible(p.data)) found.set(p.data.id, p.data);
        observations.push({ tool: "get_ad", data: p.data });
      }
    }
    await assertRunning(id, runToken);
    await mcp(id, "get_user_profile", {}, 0, continueAfter ? `after-${runToken}` : "after", runToken);
    const n = await baza().query(
      "SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1",
      [id],
    );
    await finish(
      id,
      `Zapisano ${n.rows[0].n} nowych produktów. ${n.rows[0].n < s.target ? `${stopReason || "Nie potwierdzono większej liczby nowych kandydatów z aktywną reklamą ≥30 dni."} Zachowano wyniki i pobrane reklamy.` : "Każdy ma źródło, potwierdzoną aktywność i minimum 30 dni emisji."}`,
      false,
      runToken,
    );
  } catch (e) {
    await finish(
      id,
      e instanceof Error ? e.message : "Sesja przerwana; brak automatycznego ponawiania.",
      true,
      runToken,
    );
  } finally {
    clearInterval(heartbeat);
  }
}
