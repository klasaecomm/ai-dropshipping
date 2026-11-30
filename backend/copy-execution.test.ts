import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { fleetTurn, transcriptPrompt, DAWNA_BRAMKA, type ChainDeps } from './fleet-chain';
import { KnownToolError } from './types';
import { fakeSrodowisko, type FakeSrodowisko } from './test-fixtures/srodowisko';
let fake:FakeSrodowisko;
beforeAll(async()=>{fake=await fakeSrodowisko();});
afterAll(async()=>{await fake.close();});
beforeEach(()=>{vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);fake.calls.length=0;fake.failures.length=0;fake.sessions.clear();fake.runs.clear();fake.autopilot(null);});
afterEach(()=>vi.unstubAllEnvs());
function ledger(call:any={id:'copy-call',status:'reserved',cached:false}){
 const state={call};
 // Dawnej bramki środowiska nie ma: żadne wywołanie nie może wyjść poza udawane środowisko (globalny fetch ich nie przepuszcza).
 const fleet={pytanie:vi.fn()};
 const deps={reserve:async()=>state.call,checkpoint:async(_call:any,p:any)=>{state.call.provider_checkpoint={...state.call.provider_checkpoint,...p};},
  getSession:async()=>({status:'running',deadline_at:new Date(Date.now()+3600000)}),shuttingDown:()=>false,sleep:async()=>{},
  complete:async(_call:any,result:any)=>{state.call.status='complete';state.call.result=result;},failCall:vi.fn(),
  settleFailed:vi.fn(async(_call:any,result:any,message:string)=>{state.call.status='failed';state.call.result=result;state.call.error=message;}),fleet} as unknown as ChainDeps;
 return {state,deps,fleet};
}
const session={id:'session',input:{product:{name:'produkt'}}};
const options={tool:'copy_video_step',key:'job',label:'Kopia',prompt:'Zrób film',timeoutSec:7200};
it('submits films to the durable environment with the selected model, team MCP and automatic continuations',async()=>{
 fake.autopilot(run=>{const next=fake.autoResume(run.run_id,'worker_lost');fake.finish(next.run_id,{state:'succeeded',result:'film gotowy'});});
 const {state,deps}=ledger();const result=await fleetTurn(session,deps,options);
 const post=fake.calls.find(c=>c.method==='POST')!;
 expect(post.body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'medium',mcp:{presets:['zespol']},auto_resume:{rate_limit:true,timeout:true,worker_lost:true,max:10},timeout_sec:7200});
 expect(state.call.provider_checkpoint).toMatchObject({runtime:'srodowisko',submission_key:'research-copy-call',sesja:result.sesja,przebieg:result.przebieg});
 expect(result.odpowiedz).toBe('film gotowy');expect(result.kosztUsd).toBeNull();
});
it('recovers a lost initial response under the exact saved idempotency key instead of creating another job',async()=>{
 const first=ledger();fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:502,code:'lost_reply',message:'reply lost',afterAccept:true});
 fake.autopilot(run=>fake.finish(run.run_id,{state:'succeeded',result:'odebrany film'}));
 const before=fake.sessions.size;
 const result=await fleetTurn(session,first.deps,options);
 expect(result.odpowiedz).toBe('odebrany film');expect(fake.sessions.size-before).toBe(1);
 expect(fake.calls.filter(c=>c.method==='POST').map(c=>c.headers['idempotency-key'])).toEqual(['research-copy-call','research-copy-call']);
});
it('never polls the old gateway for an accepted legacy turn: settled as failed with unknown cost, resume redoes it in the environment',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);
 try{
  const {state,deps}=ledger({id:'old',cached:true,status:'reserved',provider_checkpoint:{sesja:'legacy',przebieg:'legacy-run'}});
  const error=await fleetTurn(session,deps,options).catch(e=>e);
  expect(error).toBeInstanceOf(KnownToolError);expect(error.message).toContain(DAWNA_BRAMKA);
  expect(deps.settleFailed).toHaveBeenCalledWith(expect.objectContaining({id:'old'}),expect.objectContaining({kosztUsd:null,sesja:'legacy'}),DAWNA_BRAMKA);
  expect(state.call.status).toBe('failed');expect(f).not.toHaveBeenCalled();
 }finally{vi.unstubAllGlobals();}
 expect(fake.calls).toEqual([]);
});
it('recovers an environment message by replaying its persisted body and follows that message chain only',async()=>{
 fake.autopilot(run=>fake.finish(run.run_id,{state:'succeeded',result:'gotowy film'}));
 const initial=ledger();const first=await fleetTurn(session,initial.deps,options);
 const continuation=ledger({id:'next',cached:false,status:'reserved'});
 fake.failures.push({method:'POST',path:/\/messages$/,status:502,code:'lost_reply',message:'reply lost',afterAccept:true});
 const before=fake.sessions.size;
 await fleetTurn(session,continuation.deps,{...options,continueFrom:first.sesja,continueRuntime:'srodowisko',prompt:'Popraw film'});
 expect(fake.sessions.size).toBe(before);
 expect(fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages')).map(c=>c.headers['idempotency-key'])).toEqual(['research-next','research-next']);
});
it('starts new research and brand conversations in the durable environment',async()=>{
 fake.autopilot(run=>fake.finish(run.run_id,{state:'succeeded',result:'research gotowy'}));
 const {state,deps}=ledger({id:'research-call',status:'reserved',cached:false});
 const result=await fleetTurn(session,deps,{tool:'research_deep',key:'single-v2',label:'Research produktu i dokumenty',prompt:'Zrób research'});
 expect(result).toMatchObject({odpowiedz:'research gotowy',runtime:'srodowisko'});
 expect(fake.calls.find(c=>c.method==='POST')!.body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',effort:'medium',prompt:'Zrób research'});
 expect(state.call.provider_checkpoint).toMatchObject({runtime:'srodowisko',sesja:result.sesja});
});
it('continues a conversation begun on the old gateway in a NEW environment session with the conversation so far',async()=>{
 fake.autopilot(run=>fake.finish(run.run_id,{state:'succeeded',result:'{"ok":true}'}));
 const {state,deps}=ledger({id:'brand-fix',status:'reserved',cached:false});
 const history=[{prompt:'Trzy kierunki marki',odpowiedz:'nie JSON'}];
 const result=await fleetTurn(session,deps,{tool:'brand_step',key:'kierunki-poprawka',label:'Poprawka',prompt:'Popraw JSON',continueFrom:'legacy',continueRuntime:null,history});
 expect(result).toMatchObject({odpowiedz:'{"ok":true}',runtime:'srodowisko'});
 const posts=fake.calls.filter(c=>c.method==='POST');expect(posts.map(c=>c.path)).toEqual(['/v1/sessions']);
 expect(posts[0].body.prompt).toBe(transcriptPrompt([{prompt:'Trzy kierunki marki',odpowiedz:'nie JSON'}],'Popraw JSON'));
 expect(state.call.provider_checkpoint).toMatchObject({runtime:'srodowisko',legacy_conversation:'legacy',execution:{previous_session:null}});
 // Film bez historii rozmowy: nowa sesja z tym samym poleceniem, jakie dostałaby nowa produkcja.
 const film=ledger({id:'film',status:'reserved',cached:false});
 await fleetTurn(session,film.deps,{...options,continueFrom:'legacy-film',continueRuntime:null});
 expect(fake.calls.filter(c=>c.method==='POST').at(-1)).toMatchObject({path:'/v1/sessions',body:{prompt:'Zrób film'}});
});
it('without the environment configured a new turn fails as a known error before any submission',async()=>{
 vi.stubEnv('SRODOWISKO_URL','');
 const {state,deps}=ledger({id:'no-env',status:'reserved',cached:false});
 const error=await fleetTurn(session,deps,options).catch(e=>e);
 expect(error).toBeInstanceOf(KnownToolError);expect(error.message).toContain('Brak konfiguracji środowiska wykonawczego');
 expect(deps.failCall).toHaveBeenCalledWith(expect.objectContaining({id:'no-env'}),expect.anything(),true);
 expect(fake.calls).toEqual([]);expect(state.call.provider_checkpoint).toMatchObject({runtime:'srodowisko'});
});
