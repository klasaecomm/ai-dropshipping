import { AGENT_MODEL, AGENT_EFFORT } from './agent-model';
import { BladFloty } from './flota-blad';
import type { SesjeTury, Wykonanie } from './fleet-chain';
import { anuluj, nowaSesja, przebieg, sesja, stanLancucha, wiadomosc, SrodowiskoBlad } from './srodowisko';

export const COPY_AUTO_RESUME = { rate_limit: true, timeout: true, worker_lost: true, max: 10 };
// servers: serwery MCP tej sesji (np. narzędzia aplikacji dla etapu jako sesji); browser: Browser Use / DevTools.
export function copyExecutionBody(prompt:string, timeoutSec=7200, extra:{servers?:{name:string;url:string;headers?:Record<string,string>}[];browser?:boolean}={}) {
  return { agent:'codex', model:AGENT_MODEL, effort:AGENT_EFFORT, prompt,
    mcp:{presets:['zespol'],...(extra.servers?.length?{servers:extra.servers}:{})}, browser:extra.browser??false, computer_use:false,
    timeout_sec:timeoutSec, auto_resume:COPY_AUTO_RESUME };
}
/**
 * Sesje tury w środowisku wykonawczym (jedyny wykonawca tur). Zlecenie to dokładnie
 * zapisana treść (execution.request_body) pod zapisanym Idempotency-Key: nowa sesja albo wiadomość w poprzedniej sesji środowiska.
 */
export function srodowiskoSesje(execution:Wykonanie):SesjeTury {
  const translate = async <T>(work:()=>Promise<T>):Promise<T> => {
    try { return await work(); }
    // Brak konfiguracji to znany wynik bez zlecenia (401), nie chwilowe nieprzyjęcie, które ponawialibyśmy.
    catch(e) { if(e instanceof SrodowiskoBlad)throw new BladFloty(e.message,e.code==='not_configured'?401:e.status||503); throw e; }
  };
  const submit = (key:string) => translate(async()=>{
    const accepted = execution.previous_session
      ? await wiadomosc(execution.previous_session,key,{prompt:execution.request_body.prompt})
      : await nowaSesja(key,execution.request_body);
    return {sesja:accepted.session_id,przebieg:accepted.run_id,maszyna:null};
  });
  return {
    zacznijSesje:task=>submit(task.operationId!),
    dopiszDoSesji:(_session,task)=>submit(task.operationId!),
    // Exact persisted body + Idempotency-Key safely recovers initial AND message submissions after a lost response.
    znajdzZlecenie:key=>submit(key),
    stanSesji:(session,root)=>translate(async()=>{
      const state=await stanLancucha(session,root!);
      const usage=await Promise.all(state.przebiegi.map(id=>przebieg(id)));
      const costs=usage.map(r=>r.usage?.cost_usd);
      const cost=costs.every(v=>typeof v==='number'&&Number.isFinite(v))?costs.reduce((sum,v)=>sum+v,0):null;
      return {sesja:session,przebieg:root!,maszyna:null,
        status:state.stan==='succeeded'?'ok':['queued','running'].includes(state.stan)?'running':'error',kolejka:state.stan==='queued',wznowienie:state.wznowienie,ponowienie:state.not_before,proba:state.proba,
        odpowiedz:state.odpowiedz,kosztUsd:cost,wynikId:state.wynikId,blad:state.blad?{kod:state.blad.error_code,komunikat:state.blad.error}:null};
    }),
    zatrzymajSesje:session=>translate(async()=>{
      const current=await sesja(session);
      if(current.current_run?.run_id)await anuluj(current.current_run.run_id);
    }),
  };
}
