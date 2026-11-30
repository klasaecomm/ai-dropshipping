import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import {randomUUID} from 'node:crypto';
// Droga zleceń (flota-work/1) przez te same funkcje klienta środowiska: atrapa środowiska pod /service/v1.
let server:Server;let base='';
const calls:{method:string;path:string;key?:string;body:any}[]=[];
const works=new Map<string,any>();
const view=(w:any)=>({schema_version:'flota-work/1',work_id:w.id,order_state:w.order_state,status:w.status,phase:w.phase,reason:w.reason??null,retry_at:null,
 conversation_id:w.conversation,finished_at:w.finished_at??null,execution:{attempt_count:1,current_attempt:{agent:'codex',model:'gpt-6-sol',worker_id:'worker-2',error:null},usage:{cost_usd:0.25}},
 result:w.order_state==='accepted'?{work_result_id:'r-'+w.id,text:w.text??null,data:w.data??null,artifacts:[{name:'wynik/a.json',bytes:2,sha256:'x',url:`/service/v1/work/${w.id}/result/artifacts/wynik/a.json`}]}:null,
 failure:w.failure??null});
beforeAll(async()=>{
 server=createServer(async(req,res)=>{
  let raw='';for await(const c of req)raw+=c;const url=new URL(req.url!,'http://x');const body=raw&&req.headers['content-type']?.includes('json')?JSON.parse(raw):raw;
  calls.push({method:req.method!,path:url.pathname+url.search,key:req.headers['idempotency-key'] as string,body});
  const send=(s:number,b:any)=>{res.writeHead(s,{'content-type':'application/json'});res.end(JSON.stringify(b));};
  let m;
  if(req.method==='GET'&&url.pathname==='/service/v1/runtime/v1/runs')return send(200,{runs:url.searchParams.get('idempotency_key')==='dsa:legacy'?[{run_id:'7b3e4c1a-2222-4222-8222-1234567890ab',session_id:'s-v1',state:'running'}]:[]});
  if(req.method==='POST'&&url.pathname==='/service/v1/files')return send(201,{file_id:'f-'+randomUUID(),status:'ready'});
  if(req.method==='POST'&&url.pathname==='/service/v1/work'){
   const key=req.headers['idempotency-key'] as string;const old=[...works.values()].find(w=>w.key===key);
   if(old)return old.raw===raw?send(202,view(old)):send(409,{error:{code:'idempotency_conflict',message:'inna treść'}});
   const w={id:randomUUID(),key,raw,body,conversation:body.execution.session_id??randomUUID(),order_state:'in_progress',status:'queued',phase:'awaiting_capacity'};
   works.set(w.id,w);return send(202,view(w));
  }
  if(req.method==='GET'&&url.pathname==='/service/v1/work')return send(200,{work:[...works.values()].filter(w=>w.key===url.searchParams.get('idempotency_key')).map(view)});
  if((m=url.pathname.match(/^\/service\/v1\/work\/([^/]+)(\/conversation|\/cancel|\/agent-events|\/result\/artifacts\/.+)?$/))){
   const w=works.get(m[1]);if(!w)return send(404,{error:{code:'not_found'}});
   if(!m[2])return send(200,view(w));
   if(m[2]==='/conversation')return send(200,{conversation_id:w.conversation,work:[...works.values()].filter(x=>x.conversation===w.conversation).map(view)});
   if(m[2]==='/cancel'){Object.assign(w,{order_state:'cancelled',status:'cancelled'});return send(202,{command:'cancel',accepted:true});}
   if(m[2]==='/agent-events')return send(200,{events:[{seq:1000000001,data:{kind:'cli'}}],next_after:1000000001});
   res.writeHead(200);return res.end('{}');
  }
  send(404,{error:{code:'not_found'}});
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',()=>r()));base=`http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(()=>server.close());
beforeEach(()=>{calls.length=0;works.clear();process.env.SRODOWISKO_URL=`${base}/service/v1/runtime`;process.env.SRODOWISKO_API_KEY='k';delete process.env.SRODOWISKO_KONTRAKT;});
const sw=()=>import('./srodowisko');
const finish=(id:string,patch:any)=>Object.assign(works.get(id.slice(5))!,{order_state:'accepted',status:'succeeded',phase:'complete',finished_at:new Date().toISOString(),...patch});

it('adres /service/v1/runtime — zlecenia; inny adres albo SRODOWISKO_KONTRAKT=v1 — /v1',async()=>{
 const s=await sw();expect(s.kontraktFloty()).toBe(true);
 process.env.SRODOWISKO_KONTRAKT='v1';expect(s.kontraktFloty()).toBe(false);
 delete process.env.SRODOWISKO_KONTRAKT;process.env.SRODOWISKO_URL=`${base}/v1`;expect(s.kontraktFloty()).toBe(false);
});
it('nowa sesja = jedno zlecenie; ta sama treść — to samo; inna treść pod kluczem — jawny 409, bez podmiany',async()=>{
 const s=await sw();
 const body={agent:'codex',model:'gpt-6-sol',effort:'high',browser:true,timeout_sec:900,prompt:'Zbuduj sklep.',files:[{file_id:'f1',path:'wejscie/a.json'}],metadata:{label:'sklep'}};
 const p=await s.nowaSesja('dsa:k1',body);
 expect(p.run_id).toMatch(/^work:/);expect(p.session_id).toBe(p.run_id);
 const post=calls.find(c=>c.method==='POST'&&c.path==='/service/v1/work')!;
 expect(calls[0].path).toBe('/service/v1/runtime/v1/runs?idempotency_key=dsa%3Ak1');
 expect(post.key).toBe('dsa:k1');expect(post.body.kind).toBe('agent');
 expect(post.body.execution.session).toEqual({agent:'codex',model:'gpt-6-sol',effort:'high',browser:true,timeout_sec:900});
 expect(post.body.execution.prompt).toBe('Zbuduj sklep.');expect(post.body.execution.files).toEqual(body.files);
 expect(post.body.execution.output).toEqual({text:'optional',allow_extra_artifacts:true,repair_attempts:0});
 expect((await s.nowaSesja('dsa:k1',body)).run_id).toBe(p.run_id);
 await expect(s.nowaSesja('dsa:k1',{...body,prompt:'Inna treść.'})).rejects.toMatchObject({status:409,code:'idempotency_conflict'});
 expect(calls.filter(c=>c.method==='POST'&&c.path==='/service/v1/work').length).toBe(3);
 expect(works.size).toBe(1);
});
it('sesja /v1 sprzed przejścia pod tym kluczem: wracamy do niej, bez nowego zlecenia (redelivery w trakcie wdrożenia)',async()=>{
 const s=await sw();
 const p=await s.nowaSesja('dsa:legacy',{agent:'codex',model:'m',effort:'high',prompt:'x'});
 expect(p).toEqual({session_id:'s-v1',run_id:'7b3e4c1a-2222-4222-8222-1234567890ab',status:'running'});
 expect(calls.some(c=>c.method==='POST'&&c.path==='/service/v1/work')).toBe(false);
});
it('stan bez łańcucha: dostawa w toku to nie wynik; sukces z plikami; wiadomość = zlecenie w tej samej rozmowie',async()=>{
 const s=await sw();
 const p=await s.nowaSesja('dsa:k2',{agent:'codex',model:'m',effort:'high',prompt:'Krok.'});
 const przed=calls.length;
 let st=await s.stanLancucha(p.session_id,p.run_id);
 expect(calls.length-przed).toBe(1);
 expect(st.stan).toBe('queued');expect(st.przebiegi).toEqual([p.run_id]);expect(st.artifacts_state).toBe('pending');
 finish(p.run_id,{text:'{"ok":true}'});
 st=await s.stanLancucha(p.session_id,p.run_id);
 expect(st.stan).toBe('succeeded');expect(st.odpowiedz).toBe('{"ok":true}');expect(st.artifacts_state).toBe('complete');
 expect(st.pliki).toEqual([{nazwa:'wynik/a.json',bajtow:2}]);
 expect([...(await s.plikiLancucha(st))]).toEqual([['wynik/a.json',p.run_id]]);
 const k=await s.wiadomosc(p.session_id,'dsa:k2:json',{prompt:'Popraw JSON.'});
 const msg=calls.filter(c=>c.method==='POST'&&c.path==='/service/v1/work').at(-1)!;
 expect(msg.body.execution.session_id).toBe(works.get(p.run_id.slice(5)).conversation);
 expect(msg.body.execution.session).toBeUndefined();
 const ses=await s.sesja(p.session_id);
 expect(ses.runs.map((r:any)=>r.kind)).toEqual(['initial','message']);
 expect(ses.current_run.run_id).toBe(k.run_id);expect(ses.usage.cost_usd).toBe(0.5);
 expect((await s.przebieg(k.run_id)).continuation_run_id).toBeNull();
 const r=await s.artefakt(p.run_id,'wynik/a.json');expect(r.ok).toBe(true);
 expect(calls.at(-1)!.path).toBe(`/service/v1/work/${p.run_id.slice(5)}/result/artifacts/wynik/a.json`);
});
it('STOP z kluczem komendy; zdarzenia jednym kursorem; po kluczu — zlecenie; pliki wejściowe do środowiska',async()=>{
 const s=await sw();
 const p=await s.nowaSesja('dsa:k3',{agent:'codex',model:'m',effort:'high',prompt:'x'});
 await s.anuluj(p.run_id);await s.anuluj(p.run_id);
 const c=calls.filter(x=>x.path.endsWith('/cancel'));expect(c.map(x=>x.key)).toEqual([`stop:${p.run_id.slice(5)}`,`stop:${p.run_id.slice(5)}`]);
 expect((await s.przebieg(p.run_id)).state).toBe('cancelled');
 expect((await s.zdarzenia(p.run_id)).events[0].seq).toBe(1000000001);
 expect((await s.przebiegPoKluczu('dsa:k3'))!.run_id).toBe(p.run_id);
 expect(await s.plikWejsciowy('logo.png',Buffer.from('png'))).toMatch(/^f-/);
 expect(calls.at(-1)!.path).toBe('/service/v1/files?name=logo.png');
});
it('zapytanie = zlecenie kind query ze schematem; odczyt do wyniku; ten sam klucz — to samo zlecenie',async()=>{
 const s=await sw();
 const schema={type:'object',properties:{a:{type:'number'}}};
 const pending=s.zapytanieModelu('dsa:q1',{model:'gpt-6-sol',effort:'high',prompt:'Ile?',schema,timeout_sec:60,metadata:{label:'q'}});
 await new Promise(r=>setTimeout(r,50));
 const w=[...works.values()][0];expect(w.body.kind).toBe('query');expect(w.body.execution.output).toEqual({json:{schema}});
 expect(w.body.execution.query).toEqual({model:'gpt-6-sol',effort:'high',timeout_sec:60});
 Object.assign(w,{order_state:'accepted',status:'succeeded',data:{a:3},text:'{"a":3}'});
 const r=await pending;expect(r.state).toBe('succeeded');expect(r.data).toEqual({a:3});
 expect((await s.zapytaniePoKluczu('dsa:q1'))!.data).toEqual({a:3});
});
it('praca sprzed przejścia (UUID przebiegu /v1) idzie trasami /v1 przez usługę zleceń',async()=>{
 const s=await sw();const dawny='7b3e4c1a-1111-4111-8111-1234567890ab';
 await expect(s.przebieg(dawny)).rejects.toMatchObject({status:404});
 await expect(s.anuluj(dawny)).rejects.toMatchObject({status:404});
 expect(calls.map(c=>`${c.method} ${c.path}`)).toEqual([`GET /service/v1/runtime/v1/runs/${dawny}`,`POST /service/v1/runtime/v1/runs/${dawny}/cancel`]);
});
