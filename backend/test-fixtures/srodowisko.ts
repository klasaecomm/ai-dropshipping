// Udawane środowisko wykonawcze do testów: prawdziwy serwer HTTP z kontraktem /v1 środowiska uruchomieniowego agentów
// — ścisłe pola sesji i wiadomości, idempotencja po kluczu,
// łańcuch auto_resume przez parent_run_id, pliki wyników przebiegu i błędy {error:{code,message}}.
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import type {AddressInfo} from 'node:net';

const SESSION_FIELDS=['agent','model','effort','fast','prompt','instructions','files','skills','mcp','browser','worker_id','computer_use','web_search','timeout_sec','auto_resume','notify','retain_days','metadata'];
const MESSAGE_FIELDS=['prompt','files','metadata'];
const EFFORTS=['low','medium','high','xhigh','max'];
const canonical=(v:any):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')}}`:JSON.stringify(v);
export type FakeRun={run_id:string;session_id:string;kind:'initial'|'message'|'auto_resume';parent_run_id:string|null;attempt_no:number;state:string;prompt:string;metadata:any;result:string|null;error:{code:string;message:string}|null;artifacts_state:string|null;files:Map<string,Buffer>;created:number;finished_at:string|null;key?:string;hash?:string};
export type FakeSession={session_id:string;key:string;hash:string;body:any;runs:FakeRun[]};
type Injected={method:string;path:RegExp;status:number;code:string;message:string;afterAccept?:boolean};

export async function fakeSrodowisko(apiKey='srodowisko-test-key'){
 const sessions=new Map<string,FakeSession>(),runs=new Map<string,FakeRun>(),calls:{method:string;path:string;headers:Record<string,any>;body:any}[]=[],failures:Injected[]=[];
 let clock=0;let autopilot:((run:FakeRun,session:FakeSession)=>void)|null=null;
 let queryHandler:((body:any,key:string)=>any)|null=null;const queries=new Map<string,any>();
 let imageHandler:((body:any,key:string)=>any)|null=null;const images=new Map<string,any>();
 // Sprawne środowisko: maszyna odbioru z gotową, wolną przeglądarką (bramka powtórek odbioru, store-review-repeat.ts environmentGate).
 let capabilities:any={workers:[{id:'worker-3',agent:'claude',online:true,browser_ready:true,browser_free:6},{id:'worker-2',agent:'codex',online:true,version:'v1',browser_ready:true,browser_free:6,claim_block:null}],models:{ids:['claude-opus-5-5','gpt-6.1-sol']}};
 const summary=(r:FakeRun)=>({run_id:r.run_id,kind:r.kind,state:r.state,attempt_no:r.attempt_no,parent_run_id:r.parent_run_id,not_before:null,worker_id:null,error:r.error,cancel_requested:false,created_at:new Date(r.created).toISOString(),started_at:null,finished_at:r.finished_at});
 const view=(r:FakeRun)=>({...summary(r),session_id:r.session_id,client_id:'dropshipping-ai',prompt:r.prompt,files:[],metadata:r.metadata,result:r.result,usage:null,artifacts_state:r.artifacts_state,
  artifacts:[...r.files].sort(([a],[b])=>a.localeCompare(b)).map(([name,bytes])=>({name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),url:`/v1/runs/${r.run_id}/artifacts/${name.split('/').map(encodeURIComponent).join('/')}`}))});
 const latest=(s:FakeSession)=>[...s.runs].sort((a,b)=>b.created-a.created);
 const sessionView=(s:FakeSession)=>({session_id:s.session_id,idempotency_key:s.key,...s.body,prompt:undefined,status:latest(s)[0].state,current_run:summary(latest(s)[0]),runs:latest(s).slice(0,50).map(summary),usage:null});
 const addRun=(s:FakeSession,kind:FakeRun['kind'],prompt:string,metadata:any,parent?:FakeRun)=>{const r:FakeRun={run_id:randomUUID(),session_id:s.session_id,kind,parent_run_id:parent?.run_id??null,attempt_no:parent?parent.attempt_no+1:0,state:'queued',prompt,metadata,result:null,error:null,artifacts_state:null,files:new Map(),created:++clock,finished_at:null};s.runs.push(r);runs.set(r.run_id,r);return r;};
 const invalid=(message:string)=>({status:422,data:{error:{code:'validation_error',message}}});
 function route(method:string,url:URL,headers:Record<string,any>,body:any):{status:number;data?:any;bytes?:Buffer;headers?:Record<string,string>}{
  const key=headers['idempotency-key'];let m:RegExpExecArray|null;
  if(method==='POST'&&url.pathname==='/v1/sessions'){
   if(!key)return invalid('Idempotency-Key header is required');
   const unknown=Object.keys(body??{}).filter(k=>!SESSION_FIELDS.includes(k));if(unknown.length)return invalid('session: unknown field(s): '+unknown.join(', '));
   if(!['claude','codex'].includes(body.agent)||typeof body.model!=='string'||!EFFORTS.includes(body.effort))return invalid('agent, model and effort are required');
   if(typeof body.prompt!=='string'||!body.prompt.trim())return invalid('prompt is required and must be a non-empty string');
   if(Buffer.byteLength(body.prompt)>1024*1024)return invalid(`prompt must be at most ${1024*1024} bytes`);
   const hash=canonical(body),found=[...sessions.values()].find(s=>s.key===key);
   if(found){if(found.hash!==hash)return {status:409,data:{error:{code:'conflict',message:'Idempotency-Key was already used with a different request body'}}};const initial=found.runs.find(r=>r.kind==='initial')!;return {status:202,data:{session_id:found.session_id,run_id:initial.run_id,status:initial.state},headers:{'Idempotent-Replayed':'true'}};}
   const s:FakeSession={session_id:randomUUID(),key,hash,body,runs:[]};sessions.set(s.session_id,s);const r=addRun(s,'initial',body.prompt,body.metadata??{});
   return {status:202,data:{session_id:s.session_id,run_id:r.run_id,status:r.state}};
  }
  if((m=/^\/v1\/sessions\/([^/]+)\/messages$/.exec(url.pathname))&&method==='POST'){
   const s=sessions.get(m[1]);if(!s)return {status:404,data:{error:{code:'not_found',message:'Session not found'}}};
   if(!key)return invalid('Idempotency-Key header is required');
   const unknown=Object.keys(body??{}).filter(k=>!MESSAGE_FIELDS.includes(k));if(unknown.length)return invalid('message: unknown field(s): '+unknown.join(', '));
   if(typeof body.prompt!=='string'||!body.prompt.trim())return invalid('prompt is required and must be a non-empty string');
   const hash=canonical(body),found=s.runs.find(r=>r.key===key);
   if(found)return found.hash===hash?{status:202,data:{session_id:s.session_id,run_id:found.run_id,status:found.state},headers:{'Idempotent-Replayed':'true'}}:{status:409,data:{error:{code:'conflict',message:'Idempotency-Key was already used with a different request body'}}};
   const r=addRun(s,'message',body.prompt,body.metadata??s.body.metadata??{});r.key=key;r.hash=hash;
   return {status:202,data:{session_id:s.session_id,run_id:r.run_id,status:r.state}};
  }
  if(method==='GET'&&url.pathname==='/v1/capabilities')return {status:200,data:capabilities};
  if(method==='POST'&&url.pathname==='/v1/queries'){
   if(!key)return invalid('Idempotency-Key header is required');
   if(queries.has(key))return {status:200,data:queries.get(key),headers:{'Idempotent-Replayed':'true'}};
   const view={query_id:randomUUID(),state:'succeeded',text:'',data:null,error:null,usage:null,...(queryHandler?queryHandler(body,key):{})};
   queries.set(key,view);return {status:200,data:view};
  }
  if(method==='POST'&&url.pathname==='/v1/images'){
   if(!key)return invalid('Idempotency-Key header is required');
   if(images.has(key))return {status:200,data:{...images.get(key),b64:null},headers:{'Idempotent-Replayed':'true'}};
   const image_id=randomUUID();const view={image_id,state:'succeeded',b64:null,file:null,error:null,usage:null,...(imageHandler?imageHandler(body,key):{})};
   if(view.state==='succeeded'&&view.b64)view.file={url:`/v1/images/${image_id}/file`,mime_type:'image/png',bytes:Buffer.from(view.b64,'base64').length,sha256:''};
   images.set(key,view);return {status:200,data:view};
  }
  if((m=/^\/v1\/images\/([^/]+)\/file$/.exec(url.pathname))&&method==='GET'){
   const v=[...images.values()].find(i=>i.image_id===m![1]);return v?.b64?{status:200,bytes:Buffer.from(v.b64,'base64'),headers:{'content-type':'image/png'}}:{status:404,data:{error:{code:'not_found',message:'Image not found'}}};
  }
  if(method==='GET'&&url.pathname==='/v1/queries'){const q=queries.get(url.searchParams.get('idempotency_key')??'');return {status:200,data:{queries:q?[q]:[]}};}
  if(method==='GET'&&url.pathname==='/v1/sessions'){
   const wanted=url.searchParams.get('idempotency_key');
   return {status:200,data:{sessions:[...sessions.values()].filter(s=>wanted===null||s.key===wanted).map(s=>{const {runs:_runs,usage:_usage,...rest}=sessionView(s);return rest;})}};
  }
  if((m=/^\/v1\/sessions\/([^/]+)$/.exec(url.pathname))&&method==='GET'){const s=sessions.get(m[1]);return s?{status:200,data:sessionView(s)}:{status:404,data:{error:{code:'not_found',message:'Session not found'}}};}
  if(method==='GET'&&url.pathname==='/v1/runs'){
   const wanted=url.searchParams.get('idempotency_key');if(!wanted)return invalid('idempotency_key is required');
   const found=[...runs.values()].filter(r=>r.key===wanted||(r.kind==='initial'&&sessions.get(r.session_id)?.key===wanted)).sort((a,b)=>a.created-b.created).slice(0,2);
   return {status:200,data:{runs:found.map(view)}};
  }
  if((m=/^\/v1\/runs\/([^/]+)(?:\/(cancel|events|artifacts\/(.+)))?$/.exec(url.pathname))){
   const r=runs.get(m[1]);if(!r)return {status:404,data:{error:{code:'not_found',message:'Run not found'}}};
   if(method==='GET'&&!m[2]){if(r.state==='queued'&&autopilot)autopilot(r,sessions.get(r.session_id)!);return {status:200,data:view(r)};}
   if(method==='POST'&&m[2]==='cancel'){if(['queued','running'].includes(r.state))Object.assign(r,{state:'cancelled',artifacts_state:'complete',finished_at:new Date().toISOString()});return {status:202,data:view(r)};}
   if(method==='GET'&&m[2]==='events')return {status:200,data:{run_id:r.run_id,state:r.state,events:[],next_after:-1}};
   if(method==='GET'&&m[3]){const name=m[3].split('/').map(decodeURIComponent).join('/'),bytes=r.files.get(name);return bytes?{status:200,bytes,headers:{'content-type':'application/octet-stream','x-content-sha256':createHash('sha256').update(bytes).digest('hex')}}:{status:404,data:{error:{code:'not_found',message:'Artifact not found'}}};}
  }
  return {status:404,data:{error:{code:'not_found',message:'Unknown route'}}};
 }
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url!,'http://fake');const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk as Buffer);const raw=Buffer.concat(chunks).toString();
  const reply=(status:number,data:any,headers:Record<string,string>={})=>{res.writeHead(status,{'content-type':'application/json',...headers});res.end(JSON.stringify(data));};
  let body:any=null;try{body=raw?JSON.parse(raw):null;}catch{return reply(400,{error:{code:'bad_request',message:'Invalid JSON'}});}
  calls.push({method:req.method!,path:url.pathname+url.search,headers:req.headers,body});
  if(req.headers.authorization!==`Bearer ${apiKey}`)return reply(401,{error:{code:'unauthorized',message:'Missing or invalid credentials'}});
  const at=failures.findIndex(f=>f.method===req.method&&f.path.test(url.pathname));const injected=at>=0?failures.splice(at,1)[0]:null;
  if(injected&&!injected.afterAccept)return reply(injected.status,{error:{code:injected.code,message:injected.message}});
  const out=route(req.method!,url,req.headers,body);
  // Zlecenie przyjęte, ale odpowiedź zginęła po drodze (np. restart): klient ponawia tym samym kluczem.
  if(injected)return reply(injected.status,{error:{code:injected.code,message:injected.message}});
  if(out.bytes){res.writeHead(out.status,{'content-length':String(out.bytes.length),...out.headers});return res.end(out.bytes);}
  reply(out.status,out.data,out.headers);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const files=(entries:Record<string,unknown>)=>new Map(Object.entries(entries).map(([name,value])=>[name,Buffer.isBuffer(value)?value:Buffer.from(typeof value==='string'?value:JSON.stringify(value))]));
 return {
  url:`http://127.0.0.1:${(server.address() as AddressInfo).port}`,apiKey,sessions,runs,calls,failures,
  // Zakończenie przebiegu przez „workera”: stan, błąd, ostatnia wiadomość i pliki z wynik/<run_id>/.
  finish(runId:string,result:{state:string;error?:{code:string;message:string}|null;result?:string|null;files?:Record<string,unknown>}){
   const r=runs.get(runId)!;Object.assign(r,{state:result.state,error:result.error??null,result:result.result??(result.state==='succeeded'?'Gotowe':null),files:files(result.files??{}),artifacts_state:'complete',finished_at:new Date().toISOString()});return r;
  },
  // Wynik wznawialny (rate_limit, model_overloaded, timeout, worker_lost): kontynuacja w tej samej sesji, jak resume.mjs.
  autoResume(runId:string,code:string,result:{files?:Record<string,unknown>}={}){
   const r=this.finish(runId,{state:['timeout','worker_lost'].includes(code)?'interrupted':'failed',error:{code,message:`Run stopped: ${code}`},result:null,files:result.files});
   return addRun(sessions.get(r.session_id)!,'auto_resume','Kontynuuj pracę od miejsca, w którym przerwałeś. Nie zaczynaj od nowa.',r.metadata,r);
  },
  autopilot(handler:typeof autopilot){autopilot=handler;},
  capabilities(value:any){capabilities=value;},
  // Szybkie zapytania: odpowiedź „modelu” dla treści i klucza (pola widoku zapytania).
  queries(handler:typeof queryHandler){queryHandler=handler;queries.clear();},
  // Obrazy: odpowiedź „generatora” (pola widoku, b64 = plik PNG) dla treści i klucza.
  images(handler:typeof imageHandler){imageHandler=handler;images.clear();},
  close:()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());}),
 };
}
export type FakeSrodowisko=Awaited<ReturnType<typeof fakeSrodowisko>>;
/** Odpowiedź szybkiego zapytania środowiska (POST /v1/queries) dla atrap globalnego fetch: wynik zawsze znany, dane w `data`. */
export const queryResponse=(data:unknown,extra:{text?:string;usage?:unknown;query_id?:string}={})=>Response.json({query_id:extra.query_id??'mock-query',state:'succeeded',text:extra.text??JSON.stringify(data),data,error:null,usage:extra.usage??null});
