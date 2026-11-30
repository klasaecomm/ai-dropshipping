export const CREDIT_REFUSAL_RE=/out of credits|insufficient credits/i;
export const creditRefusal=(result:any)=>!!result&&result.provider_id_returned!==true&&!result.provider_id&&CREDIT_REFUSAL_RE.test(JSON.stringify(result));
export function providerRetryAt(attempt:number,now=Date.now()){
  const minutes=[1,5,15,30];
  return new Date(now+minutes[Math.min(minutes.length-1,Math.max(0,attempt-1))]*60_000).toISOString();
}
export const COPY_RETRY_MESSAGE='Dostawca czeka na kredyty. Kopia wznowi się automatycznie po doładowaniu.';

/** Only server-selected read operations; never submit a generation through this path. */
// Historia zleceń (show_generations, wszystkie stany), wydatki kredytów (transactions) i stan jednego zlecenia (job_status) służą
// uzgadnianiu zleceń kopii bez numeru (copy-reconcile.ts) — wyłącznie odczyt, jak saldo.
export type HiggsfieldReadTool='balance'|'video_analysis_status'|'show_generations'|'transactions'|'job_status';
export async function higgsfieldRead(tool:HiggsfieldReadTool,args:Record<string,unknown>={}):Promise<any>{
  if(!process.env.STORE_MCP_URL||!process.env.STORE_MCP_TOKEN)throw Error('Brak połączenia MCP');
  const headers:Record<string,string>={authorization:`Bearer ${process.env.STORE_MCP_TOKEN}`,'content-type':'application/json',accept:'application/json, text/event-stream'};
  async function rpc(method:string,params:any,id?:number){
    const r=await fetch(process.env.STORE_MCP_URL!,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...(id===undefined?{}:{id}),method,params}),signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw Error(`MCP HTTP ${r.status}`);
    const session=r.headers.get('mcp-session-id');if(session)headers['mcp-session-id']=session;
    const text=await r.text();if(!text)return null;
    const raw=text.trim().startsWith('data:')?text.split('\n').find(l=>l.startsWith('data:'))!.slice(5).trim():text;
    const b=JSON.parse(raw);if(b.error)throw Error('MCP odmówiło odczytu');return b.result;
  }
  await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'copy-credit-queue',version:'1'}},1);
  await rpc('notifications/initialized',{});
  // Odpowiedź z isError, bez structuredContent albo z polem błędu (error, error_message) to nieudany odczyt, nigdy pusta historia.
  const code=`const r = await tools.higgsfield.org.main.${tool}(${JSON.stringify(args)}); if (!r.ok || r.data?.isError) return {error:true,code:r.error?.code??(r.data?.isError?'isError':null)}; return r.data.structuredContent ?? {error:true,code:'no_structured_content'};`;
  const response=await rpc('tools/call',{name:'execute',arguments:{code}},2);
  const value=response?.structuredContent;
  if(value?.status!=='completed'||!value.result||typeof value.result!=='object'||value.result.error||value.result.error_message)throw Error(value?.result?.code?`Higgsfield odmówił odczytu (${String(value.result.code).slice(0,80)})`:'Nie potwierdzono odczytu dostawcy');
  return value.result;
}
/** Read-only upstream balance through the same shared MCP connection used by the workers. */
export async function higgsfieldCredits():Promise<number>{
  const value=await higgsfieldRead('balance');
  if(typeof value.credits!=='number'||!Number.isFinite(value.credits))throw Error('Nie potwierdzono salda dostawcy');
  return value.credits;
}
