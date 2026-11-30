import {it,expect,vi} from 'vitest';
import {fleetTurn,type ChainDeps} from './fleet-chain';
it('internet search persists low body before submission and resumes the same run',async()=>{
 const call:any={id:'call',cached:false,status:'reserved',provider_checkpoint:null};
 const accepted=vi.fn(async()=>({sesja:'env',przebieg:'run',maszyna:null}));
 const request={agent:'codex',model:'gpt-6.1-sol',effort:'low',prompt:'Find brand ads',browser:true,mcp:{presets:[]}};
 const deps:any={reserve:async()=>call,checkpoint:async(_:any,data:any)=>{call.provider_checkpoint={...call.provider_checkpoint,...data};},
 complete:async(_:any,result:any)=>{call.result=result;call.status='complete';},getSession:async()=>({status:'running',deadline_at:new Date(Date.now()+60000)}),
 shuttingDown:()=>false,progress:vi.fn(),sleep:vi.fn(),sesje:(execution:any)=>{
 expect(execution.request_body).toEqual(request);
 return {zacznijSesje:async(...args:any[])=>{expect(call.provider_checkpoint.execution.request_body).toEqual(request);expect(call.provider_checkpoint.submission_key).toBeTruthy();return accepted(...args as []);},
 stanSesji:async()=>({sesja:'env',przebieg:'run',status:'ok',odpowiedz:'{"items":[]}',kosztUsd:null})};}};
 const s={id:'s',input:{product:{name:'Robe'}}};const opts={tool:'internet_ads_step',key:'internet-v1',label:'Internet',prompt:request.prompt,execution:{request_body:request}};
 await fleetTurn(s,deps as ChainDeps,opts);call.cached=true;
 await fleetTurn(s,deps as ChainDeps,opts);
 expect(accepted).toHaveBeenCalledTimes(1);expect(call.provider_checkpoint.runtime).toBe('srodowisko');
});
