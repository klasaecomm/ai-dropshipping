import { afterEach, describe, expect, it } from 'vitest';
import { BladFloty } from './flota-blad';
import { KnownToolError } from './types';
import { fleetTurn, fleetJsonTurn, parseJsonReply, transcriptPrompt, DAWNA_BRAMKA, KOLEJKA_AI, komunikatKolejki, komunikatWznowienia, RozmowaUsunieta, type ChainDeps, type SesjeTury } from './fleet-chain';
import { runResearch, sellingSummary, pageText, adTexts, promptAnaliza, promptBadawczy, oprawaBadania, extractSources, derivedRequestId, KeyFacts, RESEARCH_STEPS } from './research-chain';
import { runBrand, settleAll, logoPlan, normalizeStyle, markPrompt, mergeCorrection, Directions, initialOf } from './brand-chain';
import { missingResponseRecoveryInfo } from './response-recovery';
import * as M from './research-methodology';

// Atrapa środowiska i dziennika: każda tura jest zapisem w „app_calls”, uchwyt przebiegu trafia
// do checkpointu przed odbiorem, a powtórny przebieg kontrolera czyta zapisane wyniki.
type Fake = ReturnType<typeof harness>;
function harness(reply:(prompt:string,meta:{conversation:string;continued:boolean})=>string,options:{session?:any}={}){
  const calls:any[]=[];const fleet:any[]=[];const runs=new Map<string,any>();const tools:any[]=[];const docs:any[]=[];
  let finished:any=null;let runNo=0;let threadNo=0;
  const session={id:'11111111-1111-4111-8111-111111111111',product_id:'p1',status:'running',deadline_at:new Date(Date.now()+3600e3).toISOString(),input:{product:{name:'Lampka nocna',family:'oświetlenie',problem:'dziecko boi się ciemności',landing_page:'https://konkurent.example/products/lampka',brand_name:'Litepath',evidence:{title:'Sleep better',body:'Kids love it'}},previous:{},previous_sessions:{research:'r-session'},options:{}},...options.session};
  const find=(id:string)=>calls.find(c=>c.id===id);
  const busy:{count:number}={count:0};
  const api:SesjeTury={
    zacznijSesje:async({prompt})=>{if(busy.count>0){busy.count--;throw new BladFloty('maszyna zajeta',409);}const id=`run${++runNo}`;const thread=`thread${++threadNo}`;fleet.push({type:'new',prompt,run:id});runs.set(id,{thread,polls:0,reply:reply(prompt,{conversation:thread,continued:false})});return {sesja:id,przebieg:id,maszyna:'m1'};},
    dopiszDoSesji:async(sesja,{prompt})=>{const id=`run${++runNo}`;fleet.push({type:'continue',sesja,prompt,run:id});runs.set(id,{thread:sesja,polls:0,reply:reply(prompt,{conversation:sesja,continued:true})});return {sesja,przebieg:id,maszyna:'m1'};},
    znajdzZlecenie:async()=>{throw new BladFloty('missing',404);},
    stanSesji:async(_sesja,przebieg)=>{const r=runs.get(przebieg!);r.polls++;const run=przebieg??null;return r.polls<2?{sesja:r.thread,status:'running',odpowiedz:null,kosztUsd:null,przebieg:run,maszyna:'m1'}:{sesja:r.thread,status:r.status??'ok',odpowiedz:r.reply,kosztUsd:0.12,przebieg:run,maszyna:'m1'};},
    zatrzymajSesje:async()=>{},
  };
  const deps:ChainDeps={
    reserve:async(s,tool,args)=>{const key=tool+JSON.stringify(args);const prior=calls.find(c=>c.key===key&&!(c.status==='abandoned'));if(prior)return {...prior,cached:true};const call={id:`c${calls.length+1}`,key,session_id:s.id,tool,arguments:args,status:'reserved',paid:true,provider_checkpoint:null as any};calls.push(call);return {...call};},
    complete:async(call,result)=>{Object.assign(find(call.id),{status:'complete',result});},
    failCall:async(call,error,known)=>{Object.assign(find(call.id),{status:known?'failed':'uncertain',error:error?.message});},
    settleFailed:async(call,result,message)=>{Object.assign(find(call.id),{status:'failed',result,error:message});},
    discard:async(ids,message)=>{for(const id of ids)Object.assign(find(id),{status:'failed',error:message});},
    checkpoint:async(call,data)=>{const c=find(call.id);c.provider_checkpoint={...(c.provider_checkpoint??{}),...data};},
    getSession:async(id)=>id===session.id?session:{id,result:options.session?.base},
    finishResult:async(_s,result)=>{finished=result;},
    progress:async()=>{},
    toolCall:async(_s,tool,args)=>{tools.push({tool,args});
      if(tool==='fetch_page')return {url:args.url,snapshot_asset_id:'snap'};
      if(tool==='check_name')return {domain:`${args.name.toLowerCase()}.pl`,dns_exists:false,search:{available:true,results:[]},name_checks:[{source:'DNS',url:'https://x.pl',status:'unconfirmed',details:'-'}]};
      if(tool==='generate_image')return {assets:[{id:`img${tools.filter(t=>t.tool==='generate_image').length}`}]};
      if(tool==='inspect_media')return {result:{publication_ready:true,publication_issues:[]}};
      throw new Error('nieznane narzędzie '+tool);},
    assetInfo:async(id)=>({id,mime_type:'image/png',size_bytes:50000,kind:'source',name:id,metadata:{}}),
    readAssetText:async(id)=>id==='snap'||id==='store-snap'?'<html><head><title>Glow</title><script>x()</script></head><body><nav>Menu</nav><main><h1>Lampka</h1><p>'+'Spokojny sen dziecka. '.repeat(20)+'</p></main><footer>stopka</footer></body></html>':`treść ${id}`,
    imagePreview:async(id)=>`data:image/jpeg;base64,${id}`,
    saveDocument:async(_s,name,markdown)=>{docs.push({name,markdown});return {id:`doc-${name}`};},
    shuttingDown:()=>false,
    sleep:async()=>{},
    sesje:()=>api,
    fleet:{
      pytanie:async()=>({dane:{wybor:2,uzasadnienie:'Najczytelniejszy w małym rozmiarze.'},odpowiedz:null,przebieg:'q',sesja:'q',kosztUsd:0.05}),
    },
  };
  return {deps,api,calls,fleet,runs,tools,docs,session,busy,get finished(){return finished;}};
}
const long=(label:string)=>`${label}: `+'treść odpowiedzi '.repeat(40);

describe('tury środowiska z trwałym uchwytem', () => {
  // „Podobne” stało 40 min bez obrazu, a panel pokazywał „W trakcie”. Kolejka i start są widoczne.
  it('przebieg czekający w kolejce: komunikat „Czeka w kolejce na maszynę AI”, zapis od kiedy, a po starcie „AI pracuje”',async()=>{
    const h=harness(()=>'Gotowe');const messages:string[]=[];h.deps.progress=async(_s,_step,m)=>{messages.push(m);};
    let polls=0;h.api.stanSesji=async(sesja,run)=>{polls++;const przebieg=run??null;
      if(polls<=3)return {sesja,status:'running',odpowiedz:null,kosztUsd:null,przebieg,maszyna:null,kolejka:true};
      if(polls===4)return {sesja,status:'running',odpowiedz:null,kosztUsd:null,przebieg,maszyna:null,kolejka:false};
      return {sesja,status:'ok',odpowiedz:'Gotowe',kosztUsd:0.1,przebieg,maszyna:null,kolejka:false};};
    await fleetTurn(h.session,h.deps,{tool:'agent_step',key:'k',label:'Własne kreacje',prompt:'p'});
    expect(messages).toEqual([`${KOLEJKA_AI} — „Własne kreacje” ruszy, gdy maszyna się zwolni.`,'AI pracuje: Własne kreacje…']);
    expect(h.calls[0].provider_checkpoint).toMatchObject({queued_since:expect.any(String),started_at:expect.any(String)});
    expect(komunikatKolejki('Własne kreacje',15)).toBe(`${KOLEJKA_AI} już 15 min — maszyna jest zajęta innymi zadaniami. Możesz poczekać albo zacząć w nowej rozmowie.`);
    expect(komunikatKolejki('Własne kreacje',4)).toContain('(4 min)');
    expect(Date.parse(h.calls[0].provider_checkpoint.queued_since)).toBe(Date.parse(h.calls[0].provider_checkpoint.submitted_at));
  });
  // „Kolejka” to bywają odmowy modelu („Selected model is at capacity”) i automatyczne wznowienia co 30 min.
  it('czekające wznowienie po przeciążeniu modelu: komunikat z godziną próby, potem „AI pracuje”',async()=>{
    const h=harness(()=>'Gotowe');const messages:string[]=[];h.deps.progress=async(_s,_step,m)=>{messages.push(m);};
    let polls=0;h.api.stanSesji=async(sesja,run)=>{polls++;const przebieg=run??null;
      if(polls===1)return {sesja,status:'running',odpowiedz:null,kosztUsd:null,przebieg,maszyna:null,kolejka:false};
      if(polls<=3)return {sesja,status:'running',odpowiedz:null,kosztUsd:null,przebieg,maszyna:null,kolejka:true,wznowienie:'model_overloaded',ponowienie:'2026-10-13T07:15:54Z',proba:6};
      if(polls===4)return {sesja,status:'running',odpowiedz:null,kosztUsd:null,przebieg,maszyna:null,kolejka:false};
      return {sesja,status:'ok',odpowiedz:'Gotowe',kosztUsd:0.1,przebieg,maszyna:null,kolejka:false};};
    await fleetTurn(h.session,h.deps,{tool:'agent_step',key:'k2',label:'Własne kreacje',prompt:'p'});
    expect(messages).toEqual(['Model AI jest teraz przeciążony u dostawcy — środowisko samo ponowi próbę o 09:15 (próba 6). Nic nie przepadło.','AI pracuje: Własne kreacje…']);
    expect(h.calls[0].provider_checkpoint).toMatchObject({waiting_reason:null,retry_at:null,attempt:6});
    expect(komunikatWznowienia('worker_lost',null,2)).toBe('Maszyna AI straciła połączenie — praca wznowi się, gdy maszyna wróci (próba 2).');
  });
  it('recovers an accepted submission after HTTP timeout using only reads, with the key saved before submission',async()=>{
    const h=harness(()=>'Odzyskany wynik');const submit=h.api.zacznijSesje;let lookups=0;
    h.api.zacznijSesje=async task=>{
      expect(h.calls[0].provider_checkpoint.submission_key).toBe(task.operationId);
      await submit(task);throw new Error('The operation was aborted due to timeout');
    };
    h.api.znajdzZlecenie=async key=>{
      expect(key).toBe('research-c1');if(++lookups===1)throw new BladFloty('not yet visible',404);
      return {sesja:'run1',przebieg:'run1',maszyna:'m1'};
    };
    const result=await fleetTurn(h.session,h.deps,{tool:'research_step',key:'metodyka',label:'Metodyka',prompt:'P'});
    expect(result.odpowiedz).toBe('Odzyskany wynik');expect(h.fleet).toHaveLength(1);expect(lookups).toBe(2);
    expect(h.calls[0]).toMatchObject({status:'complete',provider_checkpoint:{submission_key:'research-c1',sesja:'run1'}});
  });
  it('after restart looks up a saved submission key without making any POST, and keeps absent jobs unknown',async()=>{
    const h=harness(()=>'x');h.runs.set('run9',{thread:'thread9',polls:0,reply:'Zapisana odpowiedź'});
    h.calls.push({id:'c1',key:'research_step'+JSON.stringify({step:'metodyka',session:h.session.id}),status:'uncertain',paid:true,provider_checkpoint:{runtime:'srodowisko',execution:{request_body:{prompt:'P'},previous_session:null},submission_key:'research-c1'}});
    h.api.znajdzZlecenie=async()=>({sesja:'run9',przebieg:'run9',maszyna:'m1'});
    expect((await fleetTurn(h.session,h.deps,{tool:'research_step',key:'metodyka',label:'Metodyka',prompt:'P'})).odpowiedz).toBe('Zapisana odpowiedź');
    expect(h.fleet).toHaveLength(0);
    const g=harness(()=>'x');g.calls.push({id:'c1',key:'research_step'+JSON.stringify({step:'a',session:g.session.id}),status:'uncertain',paid:true,provider_checkpoint:{runtime:'srodowisko',execution:{request_body:{prompt:'P'},previous_session:null},submission_key:'research-c1'}});
    await expect(fleetTurn(g.session,g.deps,{tool:'research_step',key:'a',label:'A',prompt:'P'})).rejects.toThrow('Nieznany wynik');expect(g.fleet).toHaveLength(0);
  });
  it('zapisuje uchwyt przed odbiorem, rozlicza koszt i przy powtórce czyta zapis zamiast zlecać ponownie', async () => {
    const h=harness(()=>'Odpowiedź modelu');
    const first=await fleetTurn(h.session,h.deps,{tool:'research_step',key:'analiza',label:'Analiza',prompt:'P'});
    expect(first).toMatchObject({odpowiedz:'Odpowiedź modelu',sesja:'thread1',kosztUsd:0.12});
    expect(h.calls[0]).toMatchObject({status:'complete',arguments:{step:'analiza',session:h.session.id}});
    expect(h.calls[0].provider_checkpoint).toMatchObject({sesja:'run1',przebieg:'run1'});
    await fleetTurn(h.session,h.deps,{tool:'research_step',key:'analiza',label:'Analiza',prompt:'P'});
    expect(h.fleet).toHaveLength(1);
  });
  it('po restarcie odbiera ten sam przebieg po zapisanym uchwycie, bez nowego zlecenia', async () => {
    const h=harness(()=>'x');
    h.runs.set('run9',{thread:'thread9',polls:0,reply:'Gotowy raport'});
    h.calls.push({id:'c1',key:'research_deep'+JSON.stringify({step:'badanie',session:h.session.id}),session_id:h.session.id,tool:'research_deep',status:'reserved',paid:true,provider_checkpoint:{runtime:'srodowisko',execution:{request_body:{prompt:'P'},previous_session:null},sesja:'run9',przebieg:'run9'}});
    const turn=await fleetTurn(h.session,h.deps,{tool:'research_deep',key:'badanie',label:'Badanie',prompt:'P'});
    expect(turn.odpowiedz).toBe('Gotowy raport');
    expect(h.fleet).toHaveLength(0);
  });
  it('tury zleconej dawnej bramce nie odpytujemy: wynik i koszt nieznane (failed), wznowienie wykona ją od nowa w środowisku', async () => {
    const h=harness(()=>'x');let polled=0;h.api.stanSesji=async()=>{polled++;throw new Error('nie wolno pytać');};h.api.znajdzZlecenie=async()=>{polled++;throw new Error('nie wolno pytać');};
    h.calls.push({id:'c1',key:'research_deep'+JSON.stringify({step:'badanie',session:h.session.id}),session_id:h.session.id,tool:'research_deep',status:'reserved',paid:true,provider_checkpoint:{sesja:'flota-run',przebieg:'flota-run'}});
    h.calls.push({id:'c2',key:'research_step'+JSON.stringify({step:'metodyka',session:h.session.id}),session_id:h.session.id,tool:'research_step',status:'uncertain',paid:true,provider_checkpoint:{submission_key:'research-c2'}});
    for(const [key,tool] of [['badanie','research_deep'],['metodyka','research_step']]){
      const error=await fleetTurn(h.session,h.deps,{tool,key,label:key,prompt:'P'}).catch(e=>e);
      expect(error).toBeInstanceOf(KnownToolError);expect(error.message).toContain(DAWNA_BRAMKA);expect(error.message).toContain('od nowa w środowisku');
    }
    expect(h.calls.map(c=>c.status)).toEqual(['failed','failed']);expect(h.calls[0].result).toMatchObject({kosztUsd:null,runtime:'flota'});
    expect(polled).toBe(0);expect(h.fleet).toHaveLength(0);
  });
  it('nie ponawia zlecenia o nieznanym wyniku (rezerwacja bez uchwytu)', async () => {
    const h=harness(()=>'x');
    h.calls.push({id:'c1',key:'research_step'+JSON.stringify({step:'analiza',session:h.session.id}),status:'uncertain',paid:true,provider_checkpoint:null});
    await expect(fleetTurn(h.session,h.deps,{tool:'research_step',key:'analiza',label:'Analiza',prompt:'P'})).rejects.toThrow('Nieznany wynik');
    expect(h.fleet).toHaveLength(0);
  });
  it('czeka na wolny slot przy 409, a odrzucenie 400 zapisuje jako znaną porażkę', async () => {
    const h=harness(()=>'ok');h.busy.count=2;
    await fleetTurn(h.session,h.deps,{tool:'research_step',key:'a',label:'A',prompt:'P'});
    expect(h.fleet).toHaveLength(1);
    const g=harness(()=>'ok');g.api.zacznijSesje=async()=>{throw new BladFloty('zly prompt',400);};
    await expect(fleetTurn(g.session,g.deps,{tool:'research_step',key:'a',label:'A',prompt:'P'})).rejects.toBeInstanceOf(KnownToolError);
    expect(g.calls[0].status).toBe('failed');
    const u=harness(()=>'ok');u.api.zacznijSesje=async()=>{throw new Error('socket hang up');};
    await expect(fleetTurn(u.session,u.deps,{tool:'research_step',key:'a',label:'A',prompt:'P'})).rejects.toThrow('socket');
    expect(u.calls[0].status).toBe('uncertain');
  });
  it('przebieg zakończony błędem albo za krótka odpowiedź: koszt rozliczony, krok do powtórzenia po wznowieniu', async () => {
    const h=harness(()=>'krótko');
    await expect(fleetTurn(h.session,h.deps,{tool:'research_step',key:'a',label:'A',prompt:'P',minLength:300})).rejects.toThrow('za krótką');
    expect(h.calls[0]).toMatchObject({status:'failed',result:{kosztUsd:0.12}});
    const e=harness(()=>'x');const zacznij=e.api.zacznijSesje;e.api.zacznijSesje=async t=>{const r=await zacznij(t);e.runs.get(r.przebieg).status='error';return r;};
    await expect(fleetTurn(e.session,e.deps,{tool:'research_step',key:'a',label:'A',prompt:'P'})).rejects.toThrow('stanem „error”');
  });
  it('przebieg z błędem środowiska: panel dostaje kod i treść błędu; usuniętą rozmowę rozpoznaje tylko kontynuacja sesji', async () => {
    // Błąd maszyny środowiska: exec resume w sesji, której katalog usunęła retencja.
    const NO='Tura nie została zakończona | Error: thread/resume: thread/resume failed: no rollout found for thread id 01900000-0000-7000-8000-000000000008 (code -32600) | kod wyjścia 1';
    const failing=(h:ReturnType<typeof harness>,blad:{kod:string;komunikat:string})=>{const stan=h.api.stanSesji;h.api.stanSesji=async(s,p)=>{const st=await stan(s,p);return st.status==='running'?st:{...st,status:'error',kosztUsd:0,blad};};};
    const e=harness(()=>'x');failing(e,{kod:'model_pool_unavailable',komunikat:'All credentials for model gpt-6.1-sol are cooling down'});
    await expect(fleetTurn(e.session,e.deps,{tool:'research_step',key:'a',label:'A',prompt:'P'})).rejects.toThrow('Krok „A” zakończył się na flocie stanem „error”: model_pool_unavailable: All credentials for model gpt-6.1-sol are cooling down. Wznów');
    expect(e.calls[0]).toMatchObject({status:'failed',error:'Przebieg floty zakończył się stanem „error” (model_pool_unavailable: All credentials for model gpt-6.1-sol are cooling down).',result:{blad:{kod:'model_pool_unavailable'}}});
    const g=harness(()=>'x');failing(g,{kod:'agent_crashed',komunikat:NO});
    const gone=await fleetTurn(g.session,g.deps,{tool:'research_step',key:'b',label:'B',prompt:'P',continueFrom:'s-22-10',continueRuntime:'srodowisko'}).catch(x=>x);
    expect(gone).toBeInstanceOf(RozmowaUsunieta);expect(gone).toMatchObject({sesja:'s-22-10',callId:g.calls[0].id});
    expect(gone.message).toMatch(/nie ma już rozmowy agenta z sesji s-22-10[\s\S]*agent_crashed: .*no rollout found for thread id/);
    expect(g.calls[0]).toMatchObject({status:'failed',result:{rozmowa_usunieta:true,blad:{kod:'agent_crashed'}}});
    // Ten sam tekst w NOWEJ sesji to inna awaria: bez znacznika, więc nie powstaje kolejna nowa sesja w pętli.
    const n=harness(()=>'x');failing(n,{kod:'agent_crashed',komunikat:NO});
    const fresh=await fleetTurn(n.session,n.deps,{tool:'research_step',key:'c',label:'C',prompt:'P'}).catch(x=>x);
    expect(fresh).toBeInstanceOf(KnownToolError);expect(fresh).not.toBeInstanceOf(RozmowaUsunieta);expect(n.calls[0].result).not.toHaveProperty('rozmowa_usunieta');
  });
  it('rozmowę zaczętą na dawnej bramce kontynuuje NOWA sesja środowiska z dotychczasowym przebiegiem rozmowy', async () => {
    const h=harness(prompt=>prompt.startsWith('Kontynuujemy')?'odpowiedź z kontekstem':'pierwsza');
    const history:any[]=[{prompt:'Pierwsza wiadomość',odpowiedz:'pierwsza'}];
    const b=await fleetTurn(h.session,h.deps,{tool:'research_step',key:'b',label:'B',prompt:'Druga wiadomość',continueFrom:'flota-thread',continueRuntime:null,history});
    expect(b).toMatchObject({odpowiedz:'odpowiedź z kontekstem',runtime:'srodowisko'});
    expect(h.fleet).toEqual([expect.objectContaining({type:'new',prompt:transcriptPrompt([{prompt:'Pierwsza wiadomość',odpowiedz:'pierwsza'}],'Druga wiadomość')})]);
    expect(h.calls[0].provider_checkpoint).toMatchObject({runtime:'srodowisko',legacy_conversation:'flota-thread',execution:{previous_session:null}});
    // Kolejna tura idzie już wiadomością do nowej sesji środowiska.
    await fleetTurn(h.session,h.deps,{tool:'research_step',key:'c',label:'C',prompt:'Trzecia',continueFrom:b.sesja,continueRuntime:b.runtime,history});
    expect(h.fleet[1]).toMatchObject({type:'continue',sesja:b.sesja,prompt:'Trzecia'});
  });
  it('JSON w złym kształcie: jedna poprawka w tej samej rozmowie; dwa razy źle — tury odrzucone do powtórzenia', async () => {
    const h=harness((_p,meta)=>meta.continued?'```json\n{"audience":"rodzice","pains":["strach"],"desires":["sen"],"objections":["cena"],"big_idea":"spokój"}\n```':'nie wiem');
    const {value}=await fleetJsonTurn(h.session,h.deps,{tool:'research_step',key:'fakty',label:'Fakty',prompt:'P',schema:KeyFacts});
    expect(value).toMatchObject({audience:'rodzice',pains:['strach']});
    expect(h.fleet[1]).toMatchObject({type:'continue',sesja:'thread1'});
    const bad=harness(()=>'{"audience":"x"}');
    await expect(fleetJsonTurn(bad.session,bad.deps,{tool:'research_step',key:'fakty',label:'Fakty',prompt:'P',schema:KeyFacts})).rejects.toThrow('JSON');
    expect(bad.calls.map(c=>c.status)).toEqual(['failed','failed']);
  });
  it('wyciąga ostatni obiekt JSON także z płotków i tekstu obok', () => {
    expect(parseJsonReply('Oto wynik:\n```json\n{"a":1}\n```')).toEqual({a:1});
    expect(parseJsonReply('wstęp {"a":{"b":2}} koniec')).toEqual({a:{b:2}});
    expect(()=>parseJsonReply('brak')).toThrow(SyntaxError);
  });
});

describe('research produktu', () => {
  const replies=(prompt:string)=>{
    if(prompt.startsWith('Na podstawie')||prompt.startsWith('Jesteś strategiem marketingu'))return JSON.stringify({audience:'rodzice małych dzieci',demographics:'25-40',pains:['dziecko nie śpi'],desires:['spokojne noce'],objections:['cena'],beliefs:['Wierzę, że…'],big_idea:'spokój po zmroku'});
    if(prompt.startsWith('Przeprowadź pogłębiony research'))return long('RAPORT').repeat(3)+' Źródło: https://forum.example/watek?id=1. [Recenzja](https://recenzje.example/lampka).';
    return long(prompt.slice(0,30));
  };
  it('prowadzi dwie rozmowy i osobne badanie w kolejności głównego panelu', async () => {
    const h=harness(replies,{session:{input:{product:{name:'Lampka nocna',problem:'dziecko boi się ciemności',landing_page:'https://konkurent.example/products/lampka',evidence:{title:'Sleep',body:'Kids'}},previous:{store:{snapshot_asset_id:'store-snap',url:'https://konkurent.example/products/lampka'},ads:{ads:[{title:'Sen dziecka',text:'Bez strachu przed ciemnością'}]}},options:{then_brand:true}}}});
    await runResearch(h.session,h.deps);
    const [analiza,metodyka,prompt,badanie,podstawa,awatar,oferta,transkrypt,przekonania,fakty]=h.fleet;
    expect(analiza).toMatchObject({type:'new'});
    expect(analiza.prompt).toContain(M.P1.split('{{')[0]);
    expect(analiza.prompt).toContain('Spokojny sen dziecka');
    expect(analiza.prompt).not.toContain('Menu');
    expect(analiza.prompt).toContain('Sen dziecka — Bez strachu przed ciemnością');
    expect(metodyka).toMatchObject({type:'continue',sesja:'thread1'});
    expect(metodyka.prompt).toContain(`===== DOKUMENT: ${M.METHODOLOGY_DOCS[1].name} =====`);
    expect(prompt).toMatchObject({type:'continue',sesja:'thread1'});
    expect(badanie.type).toBe('new');
    expect(badanie.prompt).toContain('Nie wymyślaj cytatów klientów');
    expect(podstawa.type).toBe('new');
    expect(podstawa.prompt).toContain('Oto gotowy raport z pogłębionego researchu produktu „Lampka nocna”');
    for(const turn of [awatar,oferta,transkrypt,przekonania])expect(turn).toMatchObject({type:'continue',sesja:'thread3'});
    expect(awatar.prompt).toContain(M.AVATAR_SHEET_TEMPLATE.slice(0,40));
    expect(przekonania.prompt).toContain('Wierzę, że');
    expect(fakty.type).toBe('new');
    expect(h.tools).toEqual([]);
    expect(h.docs.map(d=>d.name)).toEqual(['research-1-analiza-strony.md','research-2-prompt-badawczy.md','research-3-raport.md','research-4-karta-awatara.md','research-5-brief-oferty.md','research-6-przekonania.md']);
    expect(h.finished.key_facts).toMatchObject({audience:'rodzice małych dzieci',pains:['dziecko nie śpi']});
    expect(h.finished.sources.map((s:any)=>s.url)).toEqual(['https://konkurent.example/products/lampka','https://forum.example/watek?id=1','https://recenzje.example/lampka']);
    expect(h.calls.filter(c=>c.tool==='research_deep')).toHaveLength(1);
    // Powtórne uruchomienie (np. po restarcie) nie zleca niczego od nowa.
    const before=h.fleet.length;await runResearch(h.session,h.deps);expect(h.fleet).toHaveLength(before);
  });
  it('bez zapisanego sklepu pobiera stronę raz przez narzędzie z dziennikiem', async () => {
    const h=harness(replies);
    await runResearch(h.session,h.deps);
    expect(h.tools).toEqual([{tool:'fetch_page',args:{url:'https://konkurent.example/products/lampka'}}]);
    expect(RESEARCH_STEPS).toHaveLength(11);
  });
  it('pomocnicze: opis produktu, tekst strony, reklamy, ramy promptów, źródła, identyfikator marki', () => {
    expect(sellingSummary({name:'Lampka',family:'oświetlenie',problem:'strach przed ciemnością'})).toBe('Lampka (oświetlenie) — produkt, który rozwiązuje problem: strach przed ciemnością');
    expect(pageText('<html><body><header>Logo</header><main><h1>A</h1><p>B</p><div class="related-products">X</div></main></body></html>')).toBe('A\nB');
    expect(adTexts(undefined,{evidence:{title:'T',body:'B'}})).toEqual(['T — B']);
    expect(promptAnaliza({name:'Lampka'},null,[])).toContain('Strony sprzedażowej nie udało się odczytać');
    expect(promptBadawczy({name:'Lampka'})).toContain('dla: Lampka');
    expect(oprawaBadania('ZLECENIE X').endsWith('===== ZLECENIE =====\nZLECENIE X')).toBe(true);
    expect(extractSources('[a](https://a.pl/x) https://a.pl/x, http://b.pl/y. ftp://c')).toEqual([{title:'a',url:'https://a.pl/x'},{title:'b.pl',url:'http://b.pl/y'}]);
    const id=derivedRequestId('s1','brand');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(derivedRequestId('s1','brand')).toBe(id);expect(derivedRequestId('s2','brand')).not.toBe(id);
    expect(KeyFacts.safeParse({audience:'a',pains:['b']}).success).toBe(false);
  });
});

const palette=(p:string)=>({primary:p,secondary:'#334455',accent:'#C9A227',bg:'#FAF7F0',text:'#1A1A1A',light:'#F0EEE8',dark:'#111111'});
const direction=(name:string,p:string,types:string[])=>({name,slogan:`${name} — spokojne noce`,alt_slogans:['a'],positioning:'Dla rodziców, którzy chcą spokojnych nocy.',short_desc:'s',long_desc:'l',mission:'m',promise:'p',tone:'ciepły',avoid:[],values:['spokój'],keywords:['sen'],palette:palette(p),typography:{headings:{family:'Fraunces',weight:600},body:{family:'Inter',weight:400}},personas:[{name:'Ania',age:'32'}],research_basis:['dziecko nie śpi → obietnica spokoju'],logo_types:types,logo_types_reason:'r',logo_idea:'półksiężyc'});
const research={documents:{awatar_asset_id:'d1',oferta_asset_id:'d2',przekonania_asset_id:'d3',raport_asset_id:'d4'},key_facts:{audience:'rodzice'}};

describe('marka po researchu', () => {
  afterEach(()=>{delete process.env.FLEET_VISION_ENABLED;});
  it('trzy kierunki, wybór AI, 3 gotowe logo w typach dobranych przez AI, bez ocen, czeka na zatwierdzenie', async () => {
    process.env.FLEET_VISION_ENABLED='true';
    const h=harness(prompt=>prompt.startsWith('Jesteś strategiem marki')?JSON.stringify({directions:[direction('Nocka','#223344',['minimalistyczny']),direction('Lumo','#1F3A5F',['Geometric','monogram']),direction('Sowa','#2E4A3F',['organiczny'])],chosen:1,chosen_reason:'Najlepiej odpowiada na strach dziecka.'}):'?',
      {session:{input:{product:{name:'Lampka nocna',brand_name:'Litepath',landing_page:'https://konkurent.example'},previous:{research},previous_sessions:{research:'r1'},options:{brand_flow:'research_v2'}}}});
    await runBrand(h.session,h.deps);
    expect(h.fleet).toHaveLength(1);
    expect(h.fleet[0].prompt).toContain('TRZY wyraźnie różne kierunki');
    expect(h.fleet[0].prompt).toContain('„Litepath”');
    expect(h.fleet[0].prompt).toContain('treść d1');
    const images=h.tools.filter(t=>t.tool==='generate_image');
    expect(images).toHaveLength(3);
    expect(images.slice(0,3).map(t=>t.args.name)).toEqual(['logo-lumo-1-geometryczny','logo-lumo-2-geometryczny','logo-lumo-3-monogram']);
    expect(images.every(t=>t.args.purpose==='logo'&&t.args.aspect_ratio==='1:1')).toBe(true);
    expect(images[2].args.prompt).toContain('single letter "L"');
    expect(images.every(t=>t.args.prompt.includes('brand name "Lumo"'))).toBe(true);
    expect(h.tools.filter(t=>t.tool==='inspect_media')).toHaveLength(0);
    expect(h.tools.filter(t=>t.tool==='check_name').map(t=>t.args.name)).toEqual(['Nocka','Lumo','Sowa']);
    const r=h.finished;
    expect(r).toMatchObject({brand_flow:'research_v2',name:'Lumo',tagline:'Lumo — spokojne noce',chosen_direction:1,logo_generation_mode:'variants_only',logo_mark_asset_id:'img1',logo_asset_id:'img1',logo_style:'geometryczny',logo_types:['geometryczny','monogram'],approval:{status:'pending'}});
    expect(r.colors).toContainEqual({role:'background',hex:'#FAF7F0'});
    expect(r.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','img2','img3']);
    expect(r.name_checks.length).toBeGreaterThan(0);
    expect(r.directions).toHaveLength(3);
    expect(h.calls.filter(c=>c.tool==='brand_logo_choice')).toHaveLength(0);
  });
  it('trzy gotowe logo idą naraz, bez ocen i dalszych generacji', async () => {
    process.env.FLEET_VISION_ENABLED='true';
    const h=harness(()=>JSON.stringify({directions:[direction('Nocka','#223344',['minimalistyczny']),direction('Lumo','#1F3A5F',['geometryczny','monogram']),direction('Sowa','#2E4A3F',['organiczny'])],chosen:1,chosen_reason:'r'}),
      {session:{input:{product:{name:'Lampka'},previous:{research},options:{brand_flow:'research_v2'}}}});
    const inner=h.deps.toolCall;const live:Record<string,number>={};const peak:Record<string,number>={};
    h.deps.toolCall=async(s,tool,args)=>{live[tool]=(live[tool]??0)+1;peak[tool]=Math.max(peak[tool]??0,live[tool]);await new Promise(r=>setTimeout(r,5));try{return await inner(s,tool,args);}finally{live[tool]--;}};
    await runBrand(h.session,h.deps);
    expect(peak.generate_image).toBe(3);
    expect(peak.inspect_media).toBeUndefined();
    expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(3);
    expect(h.finished.logo_candidates.map((c:any)=>c.style)).toEqual(['geometryczny','geometryczny','monogram']);
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','img2','img3']);
  });
  it('settleAll zgłasza błąd dopiero po zakończeniu wszystkich wywołań', async () => {
    const done:string[]=[];
    const slow=new Promise<string>(r=>setTimeout(()=>{done.push('wolne');r('ok');},20));
    await expect(settleAll([Promise.reject(new Error('padło')),slow])).rejects.toThrow('padło');
    expect(done).toEqual(['wolne']);
    expect(await settleAll([Promise.resolve(1),Promise.resolve(2)])).toEqual([1,2]);
  });
  it('bez ocen pokazuje pierwszy wariant i czeka na wybór operatorki', async () => {
    const h=harness(()=>JSON.stringify({directions:[direction('Nocka','#223344',['premium']),direction('Lumo','#1F3A5F',['monogram']),direction('Sowa','#2E4A3F',['organiczny'])],chosen:0,chosen_reason:'x'}),
      {session:{input:{product:{name:'Lampka'},previous:{research},options:{brand_flow:'research_v2'}}}});
    await runBrand(h.session,h.deps);
    expect(h.tools.filter(t=>t.tool==='inspect_media')).toHaveLength(0);
    expect(h.finished.logo_mark_asset_id).toBe('img1');
    expect(h.finished.logo_choice_reason).toBeNull();
    expect(h.finished.logo_candidates.every((c:any)=>!('publication_ready' in c))).toBe(true);
  });
  const base={brand_flow:'research_v2',name:'Lumo',logo_style:'geometryczny',logo_mark_asset_id:'img2',logo_asset_id:'img4',chosen_direction:1,chosen_reason:'r',
    logo_candidates:[{asset_id:'img1',style:'geometryczny',publication_ready:true,issues:[]},{asset_id:'img2',style:'geometryczny',publication_ready:true,issues:[]},{asset_id:'img3',style:'monogram',publication_ready:true,issues:[]}],
    directions:[direction('Nocka','#223344',['minimalistyczny']),{...direction('Lumo','#1F3A5F',['geometryczny','monogram']),name_check:{name:'Lumo',name_checks:[{source:'DNS'}]}},direction('Sowa','#2E4A3F',['organiczny'])]};
  it('„Zmień → inny znak”: wybiera zapisany plik, bez płatnych wywołań', async () => {
    const h=harness(()=>'nie powinno być wołane',{session:{base,input:{product:{name:'Lampka'},previous:{research},options:{brand_flow:'research_v2',from_session:'b1',change:{kind:'logo',asset_id:'img3'},new_version:true}}}});
    await runBrand(h.session,h.deps);
    expect(h.fleet).toHaveLength(0);
    expect(h.tools.filter(t=>['generate_image','inspect_media'].includes(t.tool))).toHaveLength(0);
    expect(h.finished).toMatchObject({name:'Lumo',logo_mark_asset_id:'img3',logo_asset_id:'img3',logo_style:'monogram',approval:{status:'pending'},change:{kind:'logo'}});
  });
  it('„Zmień → kolory” z uwagą: poprawka zmienia wyłącznie paletę, znaki rysowane od nowa', async () => {
    const changed={...direction('Inna','#AA0000',['dynamiczny']),palette:palette('#7A4E9F')};
    const h=harness(()=>JSON.stringify({direction:changed,zmiany:'Cieplejszy fiolet.'}),{session:{base,input:{product:{name:'Lampka'},previous:{research},options:{brand_flow:'research_v2',from_session:'b1',change:{kind:'remark',part:'kolory',text:'cieplejsze kolory'},new_version:true}}}});
    await runBrand(h.session,h.deps);
    expect(h.fleet[0].prompt).toContain('UWAGA OPERATORKI: cieplejsze kolory');
    expect(h.finished).toMatchObject({name:'Lumo',palette:{primary:'#7A4E9F'},logo_types:['geometryczny','monogram'],change:{part:'kolory',note:'Cieplejszy fiolet.'}});
    expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(3);
    expect(h.tools.filter(t=>t.tool==='check_name')).toHaveLength(2);
  });
  it('zmiana nazwy przerysowuje trzy logo z nową nazwą; obcy wariant jest odrzucony',async()=>{
    const next=direction('Łuna','#1F3A5F',['geometryczny']);
    const h=harness(()=>JSON.stringify({direction:next,zmiany:'Nowa nazwa.'}),{session:{base,input:{product:{name:'Lampka'},previous:{research},options:{brand_flow:'research_v2',from_session:'b1',change:{kind:'remark',part:'nazwa',text:'zmień nazwę'},new_version:true}}}});
    await runBrand(h.session,h.deps);
    const generated=h.tools.filter(t=>t.tool==='generate_image');expect(generated).toHaveLength(3);
    expect(generated.every(t=>t.args.prompt.includes('brand name "Łuna"'))).toBe(true);
    const bad=harness(()=>'?',{session:{base,input:{previous:{research},options:{from_session:'b1',change:{kind:'logo',asset_id:'other'}}}}});
    await expect(runBrand(bad.session,bad.deps)).rejects.toThrow('nie należy');
    expect(bad.tools.filter(t=>['generate_image','inspect_media'].includes(t.tool))).toHaveLength(0);
  });
  it('oznaczenie niepewnego wieku nie uruchamia ponownie całej tury marki',async()=>{
    const dirs=[direction('Wilena','#223344',['premium']),direction('Valuna','#1F3A5F',['geometryczny']),direction('Tarnela','#2E4A3F',['organiczny'])];
    const age='41 lat — hipoteza persony, wiek odbiorców nieustalony';
    dirs.forEach(d=>{d.personas=[{name:'Anna',age}];});
    const h=harness(()=>JSON.stringify({directions:dirs,chosen:1,chosen_reason:'Najlepszy kierunek.'}),{session:{input:{product:{name:'Rękawica'},previous:{research},options:{brand_flow:'research_v2'}}}});
    await runBrand(h.session,h.deps);
    expect(h.fleet).toHaveLength(1);expect(h.fleet[0].prompt).toContain('Nie używaj narzędzi');
    expect(h.finished.personas[0].age).toBe(age);
    expect(h.tools.filter(t=>t.tool==='generate_image')).toHaveLength(3);
  });
  it('typy znaku: aliasy, rozkład 3 propozycji i poprawka bez zmiany reszty marki', () => {
    expect(['Geometric','minimalistyczne','luksusowy','xyz'].map(normalizeStyle)).toEqual(['geometryczny','minimalistyczny','premium',null]);
    expect(logoPlan(['organiczny'])).toEqual(['organiczny','organiczny','organiczny']);
    expect(logoPlan(['premium','monogram'])).toEqual(['premium','premium','monogram']);
    expect(logoPlan(['premium','monogram','dynamiczny'])).toEqual(['premium','monogram','dynamiczny']);
    expect(initialOf('Łuna')).toBe('Ł');
    const d=Directions.parse({directions:[direction('Aa','#111111',['x','premium']),direction('Bb','#222222',['monogram']),direction('Cc','#333333',['organiczny'])],chosen:'2',chosen_reason:'r'});
    expect(d.chosen).toBe(2);expect(d.directions[0].logo_types).toEqual(['premium']);
    expect(Directions.safeParse({directions:[direction('Aa','zielony',['premium']),direction('Bb','#222222',['monogram']),direction('Cc','#333333',['organiczny'])],chosen:0}).success).toBe(false);
    const original=direction('Lumo','#1F3A5F',['geometryczny']) as any;const proposal=direction('Nowa','#000000',['dynamiczny']) as any;
    expect(mergeCorrection(original,proposal,'nazwa')).toMatchObject({name:'Nowa',palette:{primary:'#1F3A5F'},logo_types:['geometryczny']});
    expect(mergeCorrection(original,proposal,'logo')).toMatchObject({name:'Lumo',logo_types:['dynamiczny']});
    expect(markPrompt(original,'geometryczny',0)).toContain('no letters');
    expect(markPrompt(original,'geometryczny',0)).toContain('L u m o');
  });
});

describe('wznawianie tur środowiska', () => {
  it('zgubione zlecenie bez uchwytu można jawnie potwierdzić, zapisany uchwyt — nie (odbiera się go)', () => {
    const session={status:'interrupted',step:3,max_steps:24,reserved_usd:4,budget_usd:25};
    const lost={id:'t1',tool:'research_step',paid:true,status:'uncertain',error:'socket hang up'};
    expect(missingResponseRecoveryInfo(session,[lost]).can_continue_after_missing_response).toBe(true);
    expect(missingResponseRecoveryInfo(session,[{...lost,provider_checkpoint:{sesja:'run1'}}]).can_restart_after_missing_response).toBe(false);
  });
});
