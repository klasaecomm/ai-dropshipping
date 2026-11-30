// Wywołania Cloudflare przez bramkę MCP: błąd bramki ma mówić, gdzie naprawić połączenie.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudflare, resend } from './store-provider';

const reply=(result:unknown)=>new Response(JSON.stringify({jsonrpc:'2.0',id:1,result}),{headers:{'content-type':'application/json'}});
function bramka(final:unknown){
  return vi.spyOn(globalThis,'fetch').mockImplementation(async(_url,init)=>{
    const {method,params}=JSON.parse(String(init!.body));
    if(method==='notifications/initialized')return new Response(null,{status:202});
    if(method==='initialize')return reply({});
    if(params.name==='execute'){const code=JSON.parse(params.arguments.code.match(/execute\((.*)\);$/)[1]);
      return reply({structuredContent:{status:'waiting_for_interaction',executionId:'exec_1',interaction:{address:'tools.cloudflare.org.main.execute',args:{code:code.code},requestedSchema:{type:'object',properties:{}}}}});}
    return reply(final);
  });
}

describe('cloudflare() przez bramkę MCP',()=>{
  beforeEach(()=>{process.env.STORE_MCP_URL='https://mcp.test/mcp';process.env.STORE_MCP_TOKEN='t';process.env.STORE_CF_ACCOUNT_ID='acct';});
  afterEach(()=>{vi.restoreAllMocks();});

  it('zwraca wynik zatwierdzonej operacji',async()=>{
    bramka({structuredContent:{status:'completed',result:{success:true,result:{domains:[{name:'gettrailo.example',registrable:true}]}}}});
    expect(await cloudflare({method:'POST',path:'/accounts/acct/registrar/domain-check',body:{domains:['gettrailo.example']}})).toMatchObject({result:{domains:[{name:'gettrailo.example'}]}});
  });

  it('błąd bramki (wygasłe połączenie) wskazuje panel bramki MCP zamiast „wymaga uzgodnienia”',async()=>{
    bramka({isError:true,structuredContent:{status:'error',error:'Error: Internal tool error [fd885128]\n    at <anonymous> (executor-quickjs-runtime.js:82)',logs:[]}});
    await expect(cloudflare({method:'POST',path:'/accounts/acct/registrar/domain-check',body:{domains:['gettrailo.example']}}))
      .rejects.toThrow('Bramka MCP nie wykonała operacji Cloudflare (Error: Internal tool error [fd885128]). Sprawdź połączenie Cloudflare w panelu bramki MCP; po wygaśnięciu połącz je ponownie.');
  });

  it('odmowa Cloudflare przekazana przez bramkę pokazuje kod i treść zamiast „MCP: HTTP 502”',async()=>{
    bramka({structuredContent:{status:'completed',result:{ok:false,error:{code:'mcp_tool_error',message:'Error: Cloudflare API error: POST /zones/z/dns_records returned HTTP 400: 9000: DNS name is invalid.'}}}});
    await expect(cloudflare({method:'POST',path:'/zones/z/dns_records',body:{type:'MX',name:'.gettrailo.example'}}))
      .rejects.toThrow('Cloudflare: HTTP 400 — POST /zones/z/dns_records: 9000: DNS name is invalid.');
  });
});

describe('resend()',()=>{
  beforeEach(()=>{process.env.STORE_RESEND_API_KEY='t';});
  afterEach(()=>{vi.restoreAllMocks();});
  it('wyczerpany limit domen planu mówi, co zrobić, zamiast samego „Resend: HTTP 403”',async()=>{
    vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({statusCode:403,message:'You have reached the domain limit of your plan. Upgrade to add more.',name:'validation_error'}),{status:403}));
    await expect(resend('/domains','POST',{name:'kropkashop.example'})).rejects.toThrow('Resend: HTTP 403 — limit domen w planie Resend — podnieś plan, sklep ruszy sam');
  });
  it('inną odmowę przekazuje treścią dostawcy',async()=>{
    vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({message:'API key is invalid'}),{status:401}));
    await expect(resend('/domains')).rejects.toThrow('Resend: HTTP 401 — API key is invalid');
  });
});
