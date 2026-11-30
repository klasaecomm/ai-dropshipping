// Zlecenia środowiska z zapisanym uchwytem (provider_checkpoint.sesja) nie są „zgubioną odpowiedzią”:
// wznowienie odczytuje ten sam przebieg. Bez uchwytu — wynik nieznany, decyzja operatorki.
const responseTools = new Set(['agent_step', 'inspect_media', 'research_step', 'research_deep', 'brand_step', 'brand_visual_brief', 'brand_logo_choice', 'copy_analysis', 'own_step']);

export function missingResponseRecoveryInfo(session: any, calls: any[]) {
  const unresolved = calls.filter(call => call.paid && ['reserved', 'uncertain'].includes(call.status));
  const recoverable = ['interrupted', 'failed', 'partial', 'cancelled'].includes(session.status)
    && unresolved.length > 0
    && unresolved.every(call => call.status === 'uncertain' && responseTools.has(call.tool)
      && typeof call.error === 'string' && !!call.error && !call.provider_checkpoint?.operation_id && !call.provider_checkpoint?.sesja && !call.provider_checkpoint?.submission_key);
  return {
    can_continue_after_missing_response: recoverable && Number(session.reserved_usd) + 1.25 <= Number(session.budget_usd) && session.step < session.max_steps,
    can_restart_after_missing_response: recoverable,
    missing_response_call_ids: recoverable ? unresolved.map(call => call.id).sort() : [],
  };
}

export function assertMissingResponseAcknowledgement(session: any, calls: any[], ids: string[] = [], restarting = false) {
  const info = missingResponseRecoveryInfo(session, calls);
  if (!(restarting ? info.can_restart_after_missing_response : info.can_continue_after_missing_response))
    throw new Error('Nie można jeszcze wznowić tej operacji. Trwające generowanie lub zapisane zlecenie trzeba najpierw odebrać.');
  if (JSON.stringify([...new Set(ids)].sort()) !== JSON.stringify(info.missing_response_call_ids))
    throw new Error('Stan poprzedniej próby się zmienił. Odśwież widok i wybierz dalszy krok ponownie.');
  return info.missing_response_call_ids;
}
