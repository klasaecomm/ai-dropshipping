import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,initDb,closeDb} from './db';
import {createSession,resumeSearch,reserveCall,completeCall,saveCandidate,finish,searchResumeInfo} from './search/store';
import {runSession} from './search/runner';
import {SETTINGS,searchArguments,type Candidate} from './search/policy';
import {searchContext} from './fleet';
import {recoverSavedFinal} from './search/recover-final';
import {queryResponse} from './test-fixtures/srodowisko';
const ads=Array.from({length:10},(_,i)=>({id:100+i,status:'active',days_active:90,countries:['US'],language:'en',landing_page:`https://example.com/product/${i}`,share_url:`https://app.gethookd.ai/share/${100+i}`,title:`Gadget ${i}`}));
const candidate=(i:number):Candidate=>({ad_id:ads[i].id,name:`Produkt ${i}`,family:`Rodzina ${i}`,problem:'Codzienny problem',reason:'Warto sprawdzić',risks:'Sprawdź dostawcę',next_check:'Sprawdź próbkę',physical_gadget:true,excluded_category:false,already_known:false});
const decision=(candidates:Candidate[]=[])=>({action:'finish',arguments_json:'{}',reason:'Wybór potwierdzonych produktów',candidates,rejected:[]});
describe.skipIf(!process.env.TEST_DATABASE_URL)('search continuation',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.SRODOWISKO_URL='http://fleet.test';process.env.SRODOWISKO_API_KEY='test';process.env.GETHOOKD_AI_TOKEN='test';await initDb();});
 beforeEach(async()=>{await baza().query('TRUNCATE ai_product_search_sessions CASCADE');});
 afterEach(()=>vi.unstubAllGlobals());
 afterAll(async()=>{await closeDb();});
 async function seedPartial(){
  const {session:s}=await createSession(randomUUID(),10,'');
  // Old arguments differ from current policy: hydration must not rebuild/reissue them.
  const call=await reserveCall(s.id,'search_ads',{query:'window squeegee',ads_per_brand_limit:2,limit:10},20,'',s.settings.run_token);
  await completeCall(s.id,call.id,{data:ads,used_credits:.07,remaining_credits:90});
  for(let i=0;i<5;i++)expect(await saveCandidate(s.id,candidate(i),ads[i],s.settings.run_token)).toBe(true);
  for(const tool of ['agent_step','agent_finish'])await baza().query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,$2,$3,'{}','complete',$4,now())",[s.id,tool,`${tool==='agent_step'?'step':'finish'}-10`,{decision:decision(Array.from({length:5},(_,i)=>candidate(i))),mustFinish:true}]);
  await baza().query('UPDATE ai_product_search_sessions SET step=10 WHERE id=$1',[s.id]);
  await finish(s.id,'Zapisano 5 produktów.',false,s.settings.run_token);return s;
 }
 it.each([false,true])('continues to ten without paid replay or budget reset; interrupted continuation=%s',async(interrupted)=>{
  const original=await seedPartial();expect((await searchResumeInfo((await baza().query('SELECT * FROM ai_product_search_sessions WHERE id=$1',[original.id])).rows[0])).can_resume).toBe(true);
  let resumed=await resumeSearch(original.id);expect(resumed.session.settings.continue_after_step).toBe(10);
  if(interrupted){
   const args=searchArguments({query:'jar opener',limit:5});
   const call=await reserveCall(original.id,'search_ads',args,10,'',resumed.session.settings.run_token);
   await completeCall(original.id,call.id,{data:ads.slice(5),used_credits:.03,remaining_credits:90});
   await baza().query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'agent_step','step-11','{}','complete',$2,now())",[original.id,{decision:{action:'search_ads',arguments_json:JSON.stringify({query:'jar opener',limit:5}),reason:'Następny produkt',candidates:[],rejected:[]},mustFinish:false}]);
   await baza().query("UPDATE ai_product_search_sessions SET status='interrupted',step=11,finished_at=now() WHERE id=$1",[original.id]);
   resumed=await resumeSearch(original.id);expect(resumed.session.settings.continue_after_step).toBe(10);
  }
  let models=0,paid=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   const body=JSON.parse(init.body);
   if(String(url).includes('fleet.test')){
    models++;expect(body.prompt).toContain('Kontynuuj po kroku 10');expect(body.prompt).toContain('teraz szukasz tylko 5 dodatkowych produktów');expect(body.prompt).toContain('window squeegee');expect(body.prompt).toContain('ads_per_brand_limit":2');
    expect(body.prompt).not.toContain('Zakończ teraz akcją finish');
    return queryResponse({...decision(Array.from({length:5},(_,i)=>candidate(i+5))),rejected:Array.from({length:24},(_,i)=>({ad_id:500+i,reason:'Nietrafny wynik'}))},{query_id:'run-11'});
   }
   const tool=body.params.name;if(tool==='search_ads'){paid++;throw Error('paid replay');}
   const data=tool==='get_ad'?ads.find(a=>a.id===body.params.arguments.ad_id):[];
   return Response.json({result:{content:[{type:'text',text:JSON.stringify({data,used_credits:0,remaining_credits:90})}]}});
  }));
  await searchContext.run({sessionId:original.id,runToken:resumed.session.settings.run_token},()=>runSession(original.id));
  const s=(await baza().query('SELECT * FROM ai_product_search_sessions WHERE id=$1',[original.id])).rows[0];
  expect(s).toMatchObject({status:'complete',step:interrupted?12:11,budget_units:500,reserved_units:interrupted?30:20,used_units:interrupted?10:7,error:null});
  expect((await baza().query('SELECT count(*)::int AS n FROM ai_product_search_results WHERE session_id=$1',[s.id])).rows[0].n).toBe(10);expect(models).toBe(1);expect(paid).toBe(0);
  const checkpoint=(await baza().query("SELECT result FROM ai_product_search_calls WHERE session_id=$1 AND tool='agent_finish' ORDER BY created_at DESC LIMIT 1",[s.id])).rows[0];expect(checkpoint.result.decision.rejected).toHaveLength(20);
 });
 it('recovers a completed final choice after an uncertain format repair using only free reads',async()=>{
  const original=await seedPartial();
  const prompt='Original final decision';const modelId=randomUUID();
  await baza().query("INSERT INTO app_search_model_calls(id,session_id,prompt,status,result) VALUES($1,$2,$3,'complete',$4)",[modelId,original.id,prompt,{dane:{...decision(Array.from({length:5},(_,i)=>candidate(i+5))),rejected:Array.from({length:24},(_,i)=>({ad_id:500+i,reason:'Nietrafny wynik'}))}}]);
  await baza().query("INSERT INTO app_search_model_calls(session_id,prompt,status,error) VALUES($1,$2,'uncertain','timeout')",[original.id,prompt+'\nRepair']);
  await baza().query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,result) VALUES($1,'agent_format_error','format-28','{}','complete',$2)",[original.id,{errors:[{code:'too_big',path:['rejected']}]}]);
  await baza().query("UPDATE ai_product_search_sessions SET step=28,settings=settings||$2 WHERE id=$1",[original.id,{pending_model_step:28,pending_model_prompt:prompt+'\nRepair'}]);
  await expect(resumeSearch(original.id)).rejects.toThrow('AI jest nieznany');
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
   expect(String(url)).toContain('gethookd.ai');const body=JSON.parse(init.body);expect(body.params.name).toBe('get_ad');
   return Response.json({result:{content:[{type:'text',text:JSON.stringify({data:ads.find(a=>a.id===body.params.arguments.ad_id),used_credits:0,remaining_credits:90})}]}});
  }));
  await expect(recoverSavedFinal(original.id,modelId)).resolves.toEqual({saved:10});
  const s=(await baza().query('SELECT * FROM ai_product_search_sessions WHERE id=$1',[original.id])).rows[0];expect(s).toMatchObject({status:'complete',budget_units:500,reserved_units:20,used_units:7,error:null});
  expect((await baza().query("SELECT status FROM app_search_model_calls WHERE session_id=$1 AND error='timeout'",[original.id])).rows[0].status).toBe('uncertain');expect(fetch).toHaveBeenCalledTimes(5);
 });
 it('persists actual failure separately from a normal partial result',async()=>{
  const s=await seedPartial();expect((await baza().query('SELECT error FROM ai_product_search_sessions WHERE id=$1',[s.id])).rows[0].error).toBeNull();
  const resumed=await resumeSearch(s.id);await finish(s.id,'GetHookd HTTP 502',true,resumed.session.settings.run_token);
  expect((await baza().query('SELECT status,error FROM ai_product_search_sessions WHERE id=$1',[s.id])).rows[0]).toEqual({status:'partial',error:'GetHookd HTTP 502'});
 });
 it('still enforces the larger call ceiling',async()=>{
  const {session:s}=await createSession(randomUUID(),10,'');
  await baza().query("INSERT INTO ai_product_search_calls(session_id,tool,fingerprint,arguments,status,result) SELECT $1,'get_ad',n::text,'{}','complete','{}' FROM generate_series(1,$2) n",[s.id,SETTINGS.maxCalls]);
  await expect(reserveCall(s.id,'get_ad',{ad_id:999},0,'',s.settings.run_token)).rejects.toThrow('limit wywołań');
 });
 it('keeps uncertain provider and model work blocked for partial sessions',async()=>{
  const s=await seedPartial();const resumed=await resumeSearch(s.id);
  await reserveCall(s.id,'search_ads',{query:'jar opener'},10,'',resumed.session.settings.run_token);await finish(s.id,'Lost response',true,resumed.session.settings.run_token);
  await expect(resumeSearch(s.id)).rejects.toThrow('nieznany');
  await baza().query("UPDATE ai_product_search_calls SET status='complete',used_units=0 WHERE session_id=$1 AND status='reserved'",[s.id]);
  await baza().query("INSERT INTO app_search_model_calls(session_id,prompt,status) VALUES($1,'test','uncertain')",[s.id]);
  await expect(resumeSearch(s.id)).rejects.toThrow('AI jest nieznany');
 });
});
