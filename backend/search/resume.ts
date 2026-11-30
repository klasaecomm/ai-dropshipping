import { SETTINGS } from './policy';

export type ResumeInfo = { can_resume: boolean; resume_reason: string | null; resume_remaining_ms: number };
// Sesja z Instagramem trwa dłużej niż 15 minut GetHookd (settings.max_minutes, store.ts sessionMinutes).
const minutesOf = (session: any) => Number(session?.settings?.max_minutes) || SETTINGS.maxMinutes;
export function activeElapsedMs(session: any, now = Date.now()) {
  const budgetMs = minutesOf(session) * 60_000;
  const recorded = Math.max(0, Number(session.settings?.resume_elapsed_ms) || 0);
  const start = new Date(session.settings?.run_started_at ?? session.created_at).getTime();
  const deadline = new Date(session.deadline_at).getTime();
  const finish = session.finished_at ? new Date(session.finished_at).getTime() : now;
  // A lost worker can consume at most its recorded heartbeat plus the existing 90s grace.
  const lastKnown = session.status === 'interrupted' ? new Date(session.updated_at).getTime() + 90_000 : finish;
  const end = Math.min(now, finish, deadline, lastKnown);
  return Math.min(budgetMs, recorded + Math.max(0, end - start));
}
export function resumeInfo(session: any, calls: any[], modelCalls: any[], now = Date.now()): ResumeInfo {
  const budgetMs = minutesOf(session) * 60_000;
  const remaining = Math.max(0, budgetMs - activeElapsedMs(session, now));
  const no = (reason: string): ResumeInfo => ({can_resume:false,resume_reason:reason,resume_remaining_ms:remaining});
  if (!['failed','interrupted','cancelled','partial'].includes(session.status)) return no('Wznawiać można częściowe, przerwane, zatrzymane lub błędne wyszukiwanie.');
  if (calls.some(call => call.status !== 'complete' && (call.tool === 'search_ads' || Number(call.reserved_units) > 0))) return no('Wynik płatnego wywołania GetHookd jest nieznany. Najpierw trzeba je rozliczyć; nie zostanie ponowione.');
  if (modelCalls.some(call => ['reserved','uncertain'].includes(call.status))) return no('Wynik wcześniejszego wywołania AI jest nieznany. Nie ponowimy go bez rozliczenia.');
  if (calls.some(call => call.status === 'complete' && Number(call.used_units) > Number(call.reserved_units))) return no('Provider naliczył więcej niż zarezerwowano. Wymagane jest sprawdzenie kosztu.');
  if (Number(session.used_units) > Number(session.budget_units)) return no('Wykorzystano limit kredytów sesji.');
  // A pending final action may still be completed at the final turn using cached data.
  if (Number(session.step) >= SETTINGS.maxTurns && calls.some(call => call.tool === 'agent_finish' && call.fingerprint === `finish-${SETTINGS.maxTurns}`)) return no('Sesja wykorzystała limit kroków i zapisała końcowy wynik.');
  if (remaining < 10_000) return no(`Sesja wykorzystała limit ${minutesOf(session)} minut aktywnej pracy. Zapisane wyniki pozostają dostępne.`);
  if (calls.length >= SETTINGS.maxCalls) return no(`Sesja wykorzystała limit ${SETTINGS.maxCalls} wywołań.`);
  return {can_resume:true,resume_reason:null,resume_remaining_ms:remaining};
}
