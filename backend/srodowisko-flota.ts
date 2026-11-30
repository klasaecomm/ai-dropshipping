// Praca agenta i zapytania jako ZLECENIA usługi zleceń środowiska (kontrakt flota-work/1).
// Zlecenie = jedno wykonanie środowiska (runtime-execution/2) o stałym identyfikatorze przez wszystkie próby:
// wznowienia po limicie modelu, utratę maszyny i przeniesienie na inny silnik prowadzi środowisko, a stan
// „sukces” przychodzi dopiero z dostarczonym wynikiem (pliki w manifeście). Rozmowa agenta (sesja na VM) to
// ciąg zleceń z tym samym `execution.session_id` — kolejna wiadomość to kolejne zlecenie w tej rozmowie.
//
// srodowisko.ts zostaje tym samym API dla reszty aplikacji: uchwyt `work:<id>` jest jednocześnie „sesją” (rozmowa
// zaczęta tym zleceniem) i „przebiegiem” (to zlecenie); odczyty mają kształt przebiegów /v1, ale bez łańcucha
// (`parent_run_id`/`continuation_run_id` puste), więc pętle aplikacji nie składają prób. Inna treść pod tym samym
// kluczem to jawny konflikt 409, nie cicha podmiana na starą sesję. Uchwyty sprzed przejścia (sam UUID) idą /v1.
export const UCHWYT='work:';
export const zlecenieZ=(uchwyt:string)=>uchwyt.startsWith(UCHWYT)?uchwyt.slice(UCHWYT.length):null;
const KONCOWE=['accepted','failed','rejected','cancelled'];
const STAN:Record<string,string>={accepted:'succeeded',failed:'failed',rejected:'failed',cancelled:'cancelled'};

export type Wolaj=(sciezka:string,init?:RequestInit,timeoutMs?:number)=>Promise<Response>;
const id=(v:string)=>encodeURIComponent(v);
const post=(body:unknown,klucz:string):RequestInit=>({method:'POST',headers:{'content-type':'application/json','Idempotency-Key':klucz},body:JSON.stringify(body)});

// Pola sesji środowiska; reszta ciała /v1/sessions to polecenie, pliki i metadane wykonania.
const POLA_SESJI=['agent','model','effort','fast','engines','worker_id','browser','computer_use','web_search','timeout_sec','retain_days','auto_resume','instructions','skills','mcp'];
export function wykonanie(body:Record<string,unknown>,sesja:string|null=null){
 const session=Object.fromEntries(POLA_SESJI.filter(k=>k in body).map(k=>[k,body[k]]));
 return {...(sesja?{session_id:sesja}:{session}),prompt:body.prompt,...(body.files?{files:body.files}:{}),metadata:body.metadata??{},
  // Aplikacja sama ocenia odpowiedź (i prosi o poprawkę kolejną wiadomością) — środowisko nie wymusza tekstu.
  output:{text:'optional',allow_extra_artifacts:true,repair_attempts:0},interactions:{allowed:[]},close_session_on_terminal:false};
}
export function stanZlecenia(w:any){
 const st=STAN[w.order_state]??(w.status==='running'?'running':'queued');
 return st;
}
// Migawka zlecenia → przebieg w kształcie /v1 (bez łańcucha).
export function przebiegZ(w:any,kind='initial'){
 const a=w.execution?.current_attempt??{};const state=stanZlecenia(w);const koniec=KONCOWE.includes(w.order_state);
 return {run_id:UCHWYT+w.work_id,session_id:UCHWYT+w.work_id,conversation_id:w.conversation_id??null,kind,state,attempt_no:Math.max(0,Number(w.execution?.attempt_count||1)-1),
  parent_run_id:null,continuation_run_id:null,result:w.result?.text??null,
  error:w.failure?{code:w.failure.code??null,message:w.failure.message??null}:(koniec?null:a.error??null),
  // Zlecenie kończy się dopiero z dostarczonym wynikiem: nie ma „sukces, pliki w drodze”.
  artifacts_state:koniec?'complete':'pending',
  artifacts:(w.result?.artifacts??[]).map((x:any)=>({name:x.name,bytes:x.bytes,sha256:x.sha256,url:x.url})),
  not_before:w.status==='queued'?w.retry_at??null:null,retry_reason:w.status==='queued'&&w.phase==='retry_backoff'?w.reason??null:null,
  agent:a.agent??null,model:a.model??null,worker_id:a.worker_id??null,usage:w.execution?.usage??null,
  finished_at:koniec?w.finished_at??w.updated_at??w.observed_at??null:null,metadata:w.metadata??null,work_result_id:w.result?.work_result_id??null};
}
export function klientFloty(wolaj:Wolaj){
 const praca=async(workId:string)=>(await wolaj(`/work/${id(workId)}`,{},30000)).json();
 const rozmowa=async(workId:string)=>(await wolaj(`/work/${id(workId)}/conversation`,{},30000)).json() as Promise<{conversation_id:string|null;work:any[]}>;
 const zlec=async(klucz:string,execution:Record<string,unknown>,kind='agent',reference?:string)=>{
  const r=await wolaj('/work',post({schema_version:'flota-work/1',kind,...(reference?{caller_reference:String(reference).slice(0,200)}:{}),execution},klucz),90000);
  const w=await r.json();if(typeof w?.work_id!=='string')throw new Error('Usługa zleceń nie oddała uchwytu zlecenia');return w;
 };
 return {
  praca,rozmowa,zlec,
  async nowaSesja(klucz:string,body:Record<string,unknown>){
   const w=await zlec(klucz,wykonanie(body),'agent',(body.metadata as any)?.label);
   return {session_id:UCHWYT+w.work_id,run_id:UCHWYT+w.work_id,status:stanZlecenia(w)};
  },
  async wiadomosc(sesjaUchwyt:string,klucz:string,body:{prompt:string;metadata?:unknown}){
   const r=await rozmowa(zlecenieZ(sesjaUchwyt)!);
   if(!r.conversation_id)throw Object.assign(new Error('Rozmowa zlecenia jeszcze nieznana — wiadomość po następnym odczycie'),{status:503});
   const w=await zlec(klucz,wykonanie({prompt:body.prompt,metadata:body.metadata??{}},r.conversation_id));
   return {session_id:sesjaUchwyt,run_id:UCHWYT+w.work_id,status:stanZlecenia(w)};
  },
  // Rozmowa jako sesja /v1: bieżący przebieg = ostatnie zlecenie rozmowy.
  async sesja(sesjaUchwyt:string){
   const r=await rozmowa(zlecenieZ(sesjaUchwyt)!);
   const runs=r.work.map((w,i)=>przebiegZ(w,i===0?'initial':'message'));const last=runs.at(-1)??null;
   const koszt=r.work.map(w=>Number(w.execution?.usage?.cost_usd)).filter(Number.isFinite);
   return {session_id:sesjaUchwyt,conversation_id:r.conversation_id,status:last?.state??null,current_run:last,runs,worker_id:last?.worker_id??null,
    agent:last?.agent??null,model:last?.model??null,usage:{cost_usd:koszt.length?koszt.reduce((a,b)=>a+b,0):null}};
  },
  async przebieg(uchwyt:string){return przebiegZ(await praca(zlecenieZ(uchwyt)!));},
  async zdarzenia(uchwyt:string,after=-1){return (await wolaj(`/work/${id(zlecenieZ(uchwyt)!)}/agent-events?after=${after}`,{},30000)).json();},
  // STOP: środowisko zatrzymuje próbę i unieważnia jej wznowienia; ten sam klucz = ta sama komenda.
  async anuluj(uchwyt:string){const w=zlecenieZ(uchwyt)!;return (await wolaj(`/work/${id(w)}/cancel`,post({},`stop:${w}`),30000)).json();},
  artefakt(uchwyt:string,nazwa:string){return wolaj(`/work/${id(zlecenieZ(uchwyt)!)}/result/artifacts/${nazwa.split('/').map(id).join('/')}`,{},300000);},
  async poKluczu(klucz:string){
   const w=((await (await wolaj('/work?idempotency_key='+id(klucz),{},30000)).json()).work??[])[0];
   return w?{session_id:UCHWYT+w.work_id,run_id:UCHWYT+w.work_id,status:stanZlecenia(w)}:null;
  },
  // Zapytanie jako zlecenie kind query: ten sam klucz zwraca to samo zlecenie; dłuższe odczytujemy do wyniku.
  async zapytanie(klucz:string,body:any,czekaj=(ms:number)=>new Promise(r=>setTimeout(r,ms))){
   const {prompt,schema,metadata,...query}=body;
   let w=await zlec(klucz,{prompt,query,output:schema?{json:{schema}}:{text:'required'},metadata:metadata??{}},'query',metadata?.label);
   const koniec=Date.now()+((body.timeout_sec??300)+120)*1000;
   while(!KONCOWE.includes(w.order_state)&&Date.now()<koniec){await czekaj(2000);w=await praca(w.work_id).catch(()=>w);}
   return wynikZapytania(w);
  },
  async zapytaniePoKluczu(klucz:string){
   const w=((await (await wolaj('/work?idempotency_key='+id(klucz),{},30000)).json()).work??[])[0];
   return w?wynikZapytania(w):null;
  },
 };
}
export function wynikZapytania(w:any){
 const state=w.order_state==='accepted'?'succeeded':KONCOWE.includes(w.order_state)?'failed':'running';
 return {query_id:UCHWYT+w.work_id,state,text:w.result?.text??null,data:w.result?.data??null,work_result_id:state==='succeeded'?w.result?.work_result_id??null:null,
  error:state==='failed'?{code:w.failure?.code??w.order_state,message:w.failure?.message??'',retryable:!!w.failure?.retryable}:null,usage:w.execution?.usage??null};
}
