// Server-owned provider calls. Domain registration is invoked only by the approved purchase worker.
export class ProviderError extends Error {
 constructor(public provider:string,public status:number,detail=''){super(`${provider}: HTTP ${status}${detail?` — ${detail}`:''}`);}
}
// Odmowa dostawcy przekazana przez bramkę: „MCP: HTTP 502” ukrywało prawdziwy błąd Cloudflare
// (400 za nieprawidłową nazwę rekordu DNS), a panel pokazywał go przez pół godziny bez wskazówki, co jest nie tak.
function gatewayRefusal(error:any){
 const message=String(error?.message??'').replace(/^Error:\s*/,'');
 const http=message.match(/^Cloudflare API error: (.*?) returned HTTP (\d{3}): ([\s\S]*)$/);
 if(http)return new ProviderError('Cloudflare',Number(http[2]),`${http[1]}: ${http[3]}`.slice(0,400));
 return new ProviderError('MCP',error?.status||502,message.slice(0,400));
}
export function unwrapProvider(value:any):any {
 if(value?.ok===false)throw gatewayRefusal(value.error);
 let v=value?.ok===true?value.data:value;
 if(v?.isError)throw new ProviderError('MCP',502);
 if(v?.structuredContent)v=v.structuredContent;
 else if(v?.content){const text=v.content.find((x:any)=>x.type==='text'&&/^[\s]*[\[{]/.test(x.text));if(!text)throw Error('Brak danych strukturalnych dostawcy');v=JSON.parse(text.text);}
 if(v?.success===false)throw new ProviderError('Cloudflare',v.status||422);
 return v;
}
export async function cloudflare(request:Record<string,unknown>){
 const url=process.env.STORE_MCP_URL,token=process.env.STORE_MCP_TOKEN;
 if(!url||!token)throw Error('Brak połączenia MCP dla domen');
 const headers:Record<string,string>={authorization:`Bearer ${token}`,'content-type':'application/json',accept:'application/json, text/event-stream'};
 async function rpc(method:string,params:any,id?:number){
  const r=await fetch(url!,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...(id===undefined?{}:{id}),method,params}),signal:AbortSignal.timeout(90000)});
  if(!r.ok)throw new ProviderError('MCP',r.status);
  const session=r.headers.get('mcp-session-id');if(session)headers['mcp-session-id']=session;
  const text=await r.text();if(!text)return null;
  const value=JSON.parse(text);if(value.error)throw new ProviderError('MCP',502);return value.result;
 }
 await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'store-launch',version:'1'}},1);
 await rpc('notifications/initialized',{});
 const args={account_id:process.env.STORE_CF_ACCOUNT_ID,code:`async () => cloudflare.request(${JSON.stringify(request)})`};
 let result=await rpc('tools/call',{name:'execute',arguments:{code:`return await tools.cloudflare.org.main.execute(${JSON.stringify(args)});`}},2);
 const paused=result?.structuredContent;
 if(paused?.status==='waiting_for_interaction'){
  // Accept only the exact server-composed operation; never an agent-supplied approval.
  if(paused.interaction?.address!=='tools.cloudflare.org.main.execute'||paused.interaction.args?.code!==args.code||Object.keys(paused.interaction.requestedSchema?.properties||{}).length)throw Error('Nieznane potwierdzenie dostawcy');
  result=await rpc('tools/call',{name:'resume',arguments:{executionId:paused.executionId,action:'accept',content:'{}'}},3);
 }
 // Bramka odrzuca wywołanie przed Cloudflare (wygasły OAuth połączenia, „Internal tool error”):
 // panel ma powiedzieć, gdzie to naprawić, a nie „wymaga uzgodnienia”.
 if(result?.structuredContent?.status==='error')throw Error(`Bramka MCP nie wykonała operacji Cloudflare (${String(result.structuredContent.error??'').split('\n')[0].slice(0,160)}). Sprawdź połączenie Cloudflare w panelu bramki MCP; po wygaśnięciu połącz je ponownie.`);
 if(result?.structuredContent?.status!=='completed')throw Error('Operacja MCP wymaga uzgodnienia');
 return unwrapProvider(result.structuredContent.result);
}
export async function resend(path:string,method='GET',body?:unknown,idempotency?:string){
 if(!process.env.STORE_RESEND_API_KEY)throw Error('Brak połączenia poczty');
 const r=await fetch('https://api.resend.com'+path,{method,headers:{authorization:`Bearer ${process.env.STORE_RESEND_API_KEY}`,'content-type':'application/json',...(idempotency?{'Idempotency-Key':idempotency}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});
 // Powód odmowy do panelu (samo „Resend: HTTP 403” ukrywało wyczerpany limit domen planu).
 if(!r.ok){const message=String((await r.json().catch(()=>null))?.message??'');throw new ProviderError('Resend',r.status,/domain limit/i.test(message)?'limit domen w planie Resend — podnieś plan, sklep ruszy sam':message.slice(0,200));}
 return r.json();
}
