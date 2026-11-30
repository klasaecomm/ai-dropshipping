import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {authRoute} from '../auth';
import {baza,closeDb} from './db';
import {loginCapability,loginMemory,serviceLoginApi,serviceLoginMcp,serviceLoginTick} from './service-login';
import {attentionItems} from './operator-attention';
import {commerceDb,resetCommerce,one,routeFetch} from './test-fixtures/commerce';
// Logowanie przez agenta: atrapa środowiska (sesje, przebiegi, plik wyniku, anulowanie). Panel zakłada sesję agenta na maszynie serwisu,
// agent bierze dane i pyta o kod przez MCP „aplikacja”, człowiek odpowiada w panelu; hasło i kody tylko w pamięci, nigdy w bazie.
describe.skipIf(!process.env.TEST_DATABASE_URL)('logowanie przez agenta — PostgreSQL i atrapa środowiska',()=>{
 const ENV='https://srodowisko.test',ORIGIN='https://ai.example.test';
 let sessions:any[]=[],runs:Record<string,{state:string;artifacts:{name:string}[];result:unknown;reply:string|null}>={},cancelled:string[]=[];
 const fake=routeFetch({[ENV+'/v1/']:c=>{
  const path=c.url.slice(ENV.length+3);
  if(path==='/sessions'&&c.method==='POST'){const n=sessions.push({key:c.headers['idempotency-key'],body:JSON.parse(c.body!)});runs['r'+n]={state:'queued',artifacts:[],result:null,reply:null};
   return Response.json({session_id:'s'+n,run_id:'r'+n,status:'queued'},{status:202});}
  let m=path.match(/^\/sessions\/s(\d+)$/);if(m)return Response.json({session_id:'s'+m[1],runs:[{run_id:'r'+m[1],kind:'initial',parent_run_id:null}]});
  m=path.match(/^\/runs\/(r\d+)\/cancel$/);if(m&&c.method==='POST'){cancelled.push(m[1]);runs[m[1]].state='cancelled';return Response.json({});}
  m=path.match(/^\/runs\/(r\d+)\/artifacts\/service-login\.json$/);if(m)return new Response(JSON.stringify(runs[m[1]].result));
  m=path.match(/^\/runs\/(r\d+)$/);
  if(m){const r=runs[m[1]];return Response.json({run_id:m[1],kind:'initial',state:r.state,artifacts_state:r.state==='succeeded'?'ready':null,finished_at:r.state==='succeeded'?new Date().toISOString():null,artifacts:r.artifacts,result:r.reply});}
 }});
 let cookie='',other='';
 const signIn=async()=>{const r=await authRoute(new Request(ORIGIN+'/api/login',{method:'POST',body:JSON.stringify({password:'fixture-password'})}),'1.2.3.4');return r!.headers.get('set-cookie')!.split(';')[0];};
 const call=async(path:string,o:{body?:unknown;as?:string}={})=>{
  const r=(await serviceLoginApi(new Request(ORIGIN+path,{method:o.body!==undefined?'POST':'GET',headers:{cookie:o.as??cookie,'content-type':'application/json','x-forwarded-for':'5.6.7.8, 198.51.100.1','user-agent':'Telefon operatora'},
   ...(o.body!==undefined?{body:JSON.stringify(o.body)}:{})})))!;
  return {status:r.status,body:await r.json()};
 };
 const mcp=async(id:string,method:string,params:unknown={},token=loginCapability(id))=>{
  const r=await serviceLoginMcp(new Request(`${ORIGIN}/api/service-login/${id}/mcp`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),id);
  return r.status===200?r.json():{status:r.status};
 };
 const tool=async(id:string,name:string,args:unknown={})=>(await mcp(id,'tools/call',{name,arguments:args})).result?.structuredContent;
 const finishRun=(n:number,result:unknown,reply:string|null=null)=>{runs['r'+n]={state:'succeeded',artifacts:result?[{name:'service-login.json'}]:[],result,reply};};
 const all=async()=>JSON.stringify((await baza().query('SELECT * FROM service_logins')).rows);
 beforeAll(commerceDb);
 beforeEach(async()=>{
  // Zamówienia do opłacenia albo anulowania z innych plików zmieniałyby przebieg po logowaniu z samego sprawdzenia na płatność.
  await resetCommerce();
  for(const t of ['service_logins','facebook_session_runs','facebook_page_runs','supplier_pay_runs','search_instagram_checks'])await baza().query(`DELETE FROM ${t}`);
  vi.stubEnv('APP_PASSWORD','fixture-password');vi.stubEnv('APP_SESSION_SECRET','test-session-secret');vi.stubEnv('APP_ORIGIN',ORIGIN);
  vi.stubEnv('SRODOWISKO_URL',ENV);vi.stubEnv('SRODOWISKO_API_KEY','env-key');vi.stubEnv('SERVICE_LOGIN_ASK_WAIT_MS','300');vi.stubEnv('SERVICE_LOGIN_POLL_GAP_MS','0');vi.stubGlobal('fetch',fake.fetch);
  sessions=[];runs={};cancelled=[];cookie=await signIn();other=await signIn();
 });
 afterEach(async()=>{await baza().query("UPDATE service_logins SET state='cancelled' WHERE state IN ('starting','running')");vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});
 afterAll(closeDb);

 it('AliExpress: przez Google bez pól, bez wskazywania maszyny, adres i kod od człowieka przez MCP, „Zalogowane” uruchamia sprawdzenie, bez kodu w bazie',async()=>{
  expect((await call('/api/logins',{body:{service:'aliexpress'},as:'dropshipping_ai_session=1.2.3'})).status).toBe(401);
  expect((await call('/api/logins',{body:{service:'gmail',login:'x'}})).status).toBe(404);
  expect((await call('/api/logins/aliexpress')).body).toMatchObject({google:true,password:false,hint:null});
  const started=await call('/api/logins',{body:{service:'aliexpress'}});
  expect(started.status).toBe(201);
  const id=started.body.id;
  expect(started.body).toMatchObject({service:'aliexpress',state:'running',question:null});
  // Ten sam silnik i model co agent płatności; maszyny nie wskazujemy (środowisko może nie pozwolić aplikacji wskazać maszyny — 403),
  // sesja Claude trafia na jedyną maszynę z Linuksem; w bazie zapisana jako worker-3. Serwer MCP przypięty do logowania.
  expect(sessions).toHaveLength(1);
  const req=sessions[0].body;
  expect(sessions[0].key).toBe(`service-login:${id}`);
  expect(req).toMatchObject({agent:'claude',model:'claude-opus-5-5',browser:true,metadata:{kind:'service_login',service:'aliexpress'},
   mcp:{servers:[{name:'aplikacja',url:`${ORIGIN}/api/service-login/${id}/mcp`,headers:{Authorization:`Bearer ${loginCapability(id)}`}}]}});
  expect(req).not.toHaveProperty('worker_id');
  expect(req.prompt).toContain('Kliknij przycisk „Google”');
  expect(req.prompt).toContain('zapytaj_czlowieka(rodzaj=kod)');
  expect(req.prompt).not.toContain('Ostatnio to konto');
  expect(await one('SELECT worker_id,opened_ip,opened_agent,login_hint,state FROM service_logins WHERE id=$1',[id])).toEqual({worker_id:'worker-1',opened_ip:'5.6.7.8',opened_agent:'Telefon operatora',login_hint:null,state:'running'});
  // MCP tylko z kluczem tego logowania.
  expect(await mcp(id,'tools/list',{},'zly-klucz')).toEqual({status:401});
  expect((await mcp(id,'tools/list')).result.tools.map((t:any)=>t.name)).toEqual(['dane_logowania','zapytaj_czlowieka','postep']);
  expect(await tool(id,'dane_logowania')).toEqual({login:null,haslo:null});
  // Google pyta o adres: odpowiedź rodzaju tekst (adres to nie sekret) wraca do agenta.
  vi.stubEnv('SERVICE_LOGIN_ASK_WAIT_MS','10000');
  const asking=tool(id,'zapytaj_czlowieka',{rodzaj:'tekst',pytanie:'Podaj adres Gmail, którym logujesz się do AliExpress'});
  await new Promise(r=>setTimeout(r,100));
  runs.r1.state='running';
  const mail=(await call('/api/logins/aliexpress')).body.login.question;
  expect(mail).toMatchObject({rodzaj:'tekst',pytanie:'Podaj adres Gmail, którym logujesz się do AliExpress'});
  expect((await call(`/api/logins/${id}/answer`,{body:{pytanie:mail.id,odpowiedz:'  '}})).body.error).toBe('Wpisz odpowiedź.');
  expect((await call(`/api/logins/${id}/answer`,{body:{pytanie:mail.id,odpowiedz:' operator@example.com '}})).status).toBe(200);
  expect(await asking).toEqual({odpowiedz:'operator@example.com'});
  vi.stubEnv('SERVICE_LOGIN_ASK_WAIT_MS','300');
  expect(await tool(id,'postep',{opis:'Google wysłał kod SMS na +48 *** *** 12'})).toEqual({ok:true});
  // Pytanie bez odpowiedzi: agent dostaje {czekam:true}, panel pokazuje pytanie tylko tej przeglądarce; inna widzi „ktoś loguje”.
  expect(await tool(id,'zapytaj_czlowieka',{rodzaj:'kod',pytanie:'Google wysłał kod SMS na +48 *** *** 12. Wpisz go.'})).toMatchObject({czekam:true});
  const page=(await call('/api/logins/aliexpress')).body;
  expect(page).toMatchObject({label:'AliExpress',password:false,google:true,busy:null,login:{id,progress:'Google wysłał kod SMS na +48 *** *** 12',question:{rodzaj:'kod',pytanie:'Google wysłał kod SMS na +48 *** *** 12. Wpisz go.'}}});
  const question=page.login.question.id;
  // Agent ruszył: 15 min na dane liczy się od teraz (kolejka maszyny się nie wlicza).
  expect(loginMemory(id)).toMatchObject({started:true,secret:{login:null,until:expect.any(Number)}});
  expect(loginMemory(id)!.secret!.until).toBeGreaterThan(Date.now()+14*60_000);
  expect((await call('/api/logins/aliexpress',{as:other})).body).toMatchObject({login:null,busy:{since:expect.any(String)}});
  expect((await call(`/api/logins/${id}/answer`,{body:{pytanie:question,odpowiedz:'482913'},as:other})).status).toBe(404);
  expect((await call('/api/logins',{body:{service:'aliexpress'},as:other})).body.error).toContain('Ktoś właśnie loguje AliExpress');
  // Agent wraca z tym samym pytaniem i czeka; odpowiedź z panelu budzi go od razu.
  vi.stubEnv('SERVICE_LOGIN_ASK_WAIT_MS','10000');
  const t0=Date.now(),waiting=tool(id,'zapytaj_czlowieka',{rodzaj:'kod',pytanie:'Google wysłał kod SMS na +48 *** *** 12. Wpisz go.'});
  await new Promise(r=>setTimeout(r,100));
  expect((await call(`/api/logins/${id}/answer`,{body:{pytanie:'00000000-0000-4000-8000-000000000000',odpowiedz:'1'}})).status).toBe(409);
  expect((await call(`/api/logins/${id}/answer`,{body:{pytanie:question,odpowiedz:' 482913 '}})).body).toMatchObject({question:null,progress:'Przekazuję odpowiedź agentowi'});
  expect(await waiting).toEqual({odpowiedz:'482913'});
  expect(Date.now()-t0).toBeLessThan(3000);
  expect(await all()).not.toContain('482913');
  // Wynik agenta: konto, a kod wycięty z uwag; po nim sprawdzenie logowania AliExpress (to ono wznawia płatności).
  finishRun(1,{status:'zalogowane',konto:'operator@example.com',uwagi:'Wpisano kod 482913, zaznaczono „Stay signed in”.'});
  const finished=(await call(`/api/logins/aliexpress?id=${id}`)).body;
  expect(finished.login).toMatchObject({state:'done',outcome:'zalogowane',account:'operator@example.com',question:null,error:null});
  expect(await all()).not.toContain('482913');
  expect(await one('SELECT result->>\'uwagi\' AS uwagi,check_started IS NOT NULL AS checked FROM service_logins WHERE id=$1',[id])).toEqual({uwagi:'Wpisano kod •••, zaznaczono „Stay signed in”.',checked:true});
  expect(sessions.at(-1).body).toMatchObject({agent:'claude',metadata:{kind:'supplier_session'}});
  // Pamięć wyczyszczona, MCP już nie działa; konto widać w panelu, a następne logowanie podpowiada agentowi to konto Google.
  expect(loginMemory(id)).toBeNull();
  expect((await mcp(id,'tools/call',{name:'dane_logowania',arguments:{}})).error.message).toBe('Nieznana sesja');
  expect((await call('/api/logins/aliexpress')).body).toMatchObject({hint:null,account:'operator@example.com',login:null,busy:null});
  expect((await call('/api/logins')).body.logins[0]).toMatchObject({id,service:'aliexpress',state:'done',outcome:'zalogowane',checked:true});
  expect((await call('/api/logins',{body:{service:'aliexpress'}})).status).toBe(201);
  expect(sessions.at(-1).body.prompt).toContain('Ostatnio to konto logowało się jako „operator@example.com”');
 });

 it('Facebook: login i hasło od razu, hasło tylko w pamięci (TTL), odpowiedź między wywołaniami, potwierdzenie, Anuluj',async()=>{
  vi.stubEnv('FB_PAGES','on');
  expect((await call('/api/logins',{body:{service:'facebook',login:'operator@x.pl'}})).body.error).toBe('Podaj hasło konta.');
  const {body:started}=await call('/api/logins',{body:{service:'facebook',login:'operator@x.pl',haslo:'Tajne-Haslo-77'}});
  const id=started.id;
  expect(sessions[0].body).toMatchObject({agent:'codex',model:'gpt-6.1-sol',worker_id:'worker-1',browser:true});
  expect(JSON.stringify(sessions[0].body)).not.toContain('Tajne-Haslo-77');
  expect(await all()).not.toContain('Tajne-Haslo-77');
  expect(await tool(id,'dane_logowania')).toEqual({login:'operator@x.pl',haslo:'Tajne-Haslo-77'});
  // Odpowiedź, która przyszła, gdy agent nie czekał, dostaje przy następnym wywołaniu.
  expect(await tool(id,'zapytaj_czlowieka',{rodzaj:'potwierdzenie',pytanie:'Facebook czeka na potwierdzenie w aplikacji na telefonie.'})).toMatchObject({czekam:true});
  const q=(await call('/api/logins/facebook')).body.login.question;
  expect(q).toMatchObject({rodzaj:'potwierdzenie'});
  await call(`/api/logins/${id}/answer`,{body:{pytanie:q.id}});
  expect(await tool(id,'zapytaj_czlowieka',{rodzaj:'potwierdzenie',pytanie:'Facebook czeka na potwierdzenie.'})).toEqual({odpowiedz:'gotowe'});
  // Wybór: tylko jedna z opcji.
  expect(await tool(id,'zapytaj_czlowieka',{rodzaj:'wybor',pytanie:'Jak potwierdzić?',opcje:['SMS na +48 *** 12','Aplikacja']})).toMatchObject({czekam:true});
  const w=(await call('/api/logins/facebook')).body.login.question;
  expect((await call(`/api/logins/${id}/answer`,{body:{pytanie:w.id,odpowiedz:'E-mail'}})).status).toBe(400);
  // Dane logowania żyją 15 min.
  const now=Date.now();vi.spyOn(Date,'now').mockReturnValue(now+16*60_000);
  expect(await tool(id,'dane_logowania')).toMatchObject({koniec:true});
  vi.restoreAllMocks();
  // Anuluj: przebieg anulowany w środowisku, czekające pytanie kończy się, pamięć znika.
  vi.stubEnv('SERVICE_LOGIN_ASK_WAIT_MS','10000');
  runs.r1.state='running';
  const waiting=tool(id,'zapytaj_czlowieka',{rodzaj:'kod',pytanie:'Kod z SMS-a'});
  await new Promise(r=>setTimeout(r,100));
  expect((await call(`/api/logins/${id}/cancel`,{body:{},as:other})).status).toBe(404);
  expect((await call(`/api/logins/${id}/cancel`,{body:{}})).body).toMatchObject({state:'cancelled',error:'Logowanie anulowane.'});
  expect(await waiting).toMatchObject({koniec:true,powod:'Logowanie anulowane w panelu.'});
  expect(cancelled).toEqual(['r1']);
  expect(loginMemory(id)).toBeNull();
  expect(await all()).not.toContain('Tajne-Haslo-77');
 });

 it('złe hasło, wynik z ostatniej wiadomości, termin logowania i hasło wycięte z błędu',async()=>{
  vi.stubEnv('FB_PAGES','on');
  const a=(await call('/api/logins',{body:{service:'instagram',login:'ig.operator.01',haslo:'Haslo-Instagrama-1'}})).body;
  expect(sessions[0].body).toMatchObject({agent:'codex',worker_id:'worker-1'});
  // Plik nie powstał — ten sam JSON w pierwszej linii ostatniej wiadomości.
  finishRun(1,null,'{"status":"zle_dane","konto":null,"uwagi":"Instagram: nieprawidłowe hasło"}\nKoniec.');
  expect((await call(`/api/logins/instagram?id=${a.id}`)).body.login).toMatchObject({state:'failed',outcome:'zle_dane',error:'Instagram nie przyjął loginu albo hasła. Sprawdź je i spróbuj ponownie.'});
  // Po terminie (25 min) worker przerywa logowanie; gdy agent nie ruszył z kolejki maszyny, błąd mówi, że przeglądarka była zajęta.
  const b=(await call('/api/logins',{body:{service:'facebook',login:'operator@x.pl',haslo:'Haslo-FB-22'}})).body;
  await baza().query("UPDATE service_logins SET expires_at=now()-interval '1 minute' WHERE id=$1",[b.id]);
  expect(await serviceLoginTick()).toEqual({active:1});
  expect(await one('SELECT state,outcome,error FROM service_logins WHERE id=$1',[b.id])).toEqual({state:'failed',outcome:'blad',
   error:'Przeglądarka agentów na maszynie była zajęta inną pracą przez 25 min — logowanie nie ruszyło. Spróbuj za chwilę.'});
  expect(cancelled).toEqual(['r2']);
  const b2=(await call('/api/logins',{body:{service:'facebook',login:'operator@x.pl',haslo:'Haslo-FB-22'}})).body;
  runs.r3.state='running';
  expect((await call(`/api/logins/facebook?id=${b2.id}`)).body.login).toMatchObject({state:'running',queued:false});
  await baza().query("UPDATE service_logins SET expires_at=now()-interval '1 minute' WHERE id=$1",[b2.id]);
  await serviceLoginTick();
  expect(await one('SELECT error FROM service_logins WHERE id=$1',[b2.id])).toEqual({error:'Logowanie nie skończyło się w 25 min — przerwane. Spróbuj ponownie.'});
  expect(cancelled).toEqual(['r2','r3']);
  // Agent bez wyniku powtórzył hasło w wiadomości: w błędzie panelu go nie ma.
  const c=(await call('/api/logins',{body:{service:'facebook',login:'operator@x.pl',haslo:'Haslo-FB-33'}})).body;
  finishRun(4,null,'Nie udało się, wpisałem Haslo-FB-33 i strona się zawiesiła');
  expect((await call(`/api/logins/facebook?id=${c.id}`)).body.login.error).toBe('Agent nie zapisał wyniku logowania: „Nie udało się, wpisałem ••• i strona się zawiesiła”');
  expect(await all()).not.toMatch(/Haslo-(Instagrama|FB)/);
 });

 it('„Konta”: stan z ostatnich sprawdzeń, trwające logowanie, „Sprawdź teraz” uruchamia istniejące sprawdzenie',async()=>{
  vi.stubEnv('FB_PAGES','on');
  await baza().query("INSERT INTO facebook_session_runs(id,request,state,outcome,result,finished_at) VALUES(gen_random_uuid(),'{}','done','ok','{\"account\":\"Jan Kowalski\"}',now()-interval '2 hours')");
  await baza().query("INSERT INTO search_instagram_checks(account,source,state,logged_in,blocker,note,finished_at) VALUES('ig.operator.01','check','blocked',false,'login_required','',now())");
  await baza().query("INSERT INTO supplier_pay_runs(id,orders,request,state,outcome,result,finished_at) VALUES(gen_random_uuid(),'[]','{}','done','login_required','{\"notes\":\"strona logowania\"}',now()-interval '1 hour')");
  await call('/api/logins',{body:{service:'aliexpress',login:'jan@x.pl'}});
  const {body}=await call('/api/logins/accounts');
  expect(body.accounts.map((a:any)=>[a.service,a.account,a.state,a.login_needed,a.logging_in,a.can_check])).toEqual([
   ['facebook','Jan Kowalski','ok',false,false,true],['instagram','@ig.operator.01','logged_out',true,false,true],['aliexpress',null,'logged_out',true,true,true]]);
  expect(body.accounts[0].checked_at).toEqual(expect.any(String));
  const checked=await call('/api/logins/accounts/facebook/check',{body:{}});
  expect(checked.status).toBe(202);
  expect(checked.body.accounts[0]).toMatchObject({service:'facebook',state:'checking'});
  expect(sessions.at(-1).body).toMatchObject({metadata:{kind:'facebook_session'}});
  expect((await call('/api/logins/accounts/gmail/check',{body:{}})).status).toBe(404);
 });

 it('AliExpress wylogowane: system loguje sam, „Wymaga uwagi” dopiero przy pytaniu o kod albo nieudanej próbie, bez pętli logowań',async()=>{
  const session=()=>attentionItems().then(items=>items.find(i=>i.key==='supplier-pay:session'));
  await baza().query("INSERT INTO supplier_pay_runs(id,orders,request,state,outcome,result,finished_at) VALUES(gen_random_uuid(),'[]','{}','done','login_required','{\"notes\":\"strona logowania\"}',now()-interval '1 minute')");
  // Zaraz po wylogowaniu: system zaloguje sam — bez alertu i maila.
  expect(await session()).toBeUndefined();
  expect(await serviceLoginTick()).toMatchObject({auto:'aliexpress'});
  expect(sessions).toHaveLength(1);
  expect(sessions[0].body).toMatchObject({agent:'claude',metadata:{kind:'service_login',service:'aliexpress'}});
  const id=(await one("SELECT id,opened_by FROM service_logins WHERE service='aliexpress'")) as any;
  expect(id.opened_by).toBe('system:auto');
  runs.r1.state='running';
  expect(await session()).toBeUndefined();
  // Kod od AliExpress: alert z pytaniem, odpowiada każdy zalogowany w panelu (logowanie zlecił system, nie ta przeglądarka).
  expect(await tool(id.id,'zapytaj_czlowieka',{rodzaj:'kod',pytanie:'AliExpress wysłał kod na e-mail. Wpisz go.'})).toMatchObject({czekam:true});
  expect(await session()).toMatchObject({title:'AliExpress pyta o potwierdzenie przy logowaniu',login:'aliexpress'});
  const page=(await call('/api/logins/aliexpress',{as:other})).body;
  expect(page).toMatchObject({busy:null,login:{id:id.id,question:{rodzaj:'kod'}}});
  expect((await call(`/api/logins/${id.id}/answer`,{body:{pytanie:page.login.question.id,odpowiedz:'771204'},as:other})).status).toBe(200);
  // Próba się nie udała: alert z powodem; kolejny tik nie zleca nowej próby (najwcześniej po 3 h).
  finishRun(1,{status:'blad',uwagi:'Google odrzucił logowanie.'});
  await serviceLoginTick();
  expect(await one("SELECT state,outcome FROM service_logins WHERE id=$1",[id.id])).toEqual({state:'failed',outcome:'blad'});
  const failed=await session();
  expect(failed).toMatchObject({title:'AliExpress wymaga zalogowania',login:'aliexpress'});
  expect(failed!.text).toContain('Agent nie zalogował konta sam: Google odrzucił logowanie.');
  expect(await serviceLoginTick()).not.toHaveProperty('auto');expect(sessions).toHaveLength(1);
  // Człowiek „Zaloguj” zastępuje próbę systemu; po 3 h od nieudanej próby nowe wylogowanie znów loguje samo.
  await baza().query("UPDATE service_logins SET created_at=now()-interval '4 hours' WHERE id=$1",[id.id]);
  await baza().query("UPDATE supplier_pay_runs SET finished_at=now()");
  expect(await session()).toBeUndefined();
  expect(await serviceLoginTick()).toMatchObject({auto:'aliexpress'});expect(sessions).toHaveLength(2);
  expect((await call('/api/logins',{body:{service:'aliexpress'}})).status).toBe(201);
  expect(await one("SELECT count(*)::int AS n FROM service_logins WHERE opened_by='system:auto' AND state='cancelled'")).toEqual({n:1});
 });
 it('„Wymaga uwagi”: wylogowany Facebook to krótki wpis z kontem i „Zaloguj”',async()=>{
  vi.stubEnv('FB_PAGES','on');
  await baza().query("INSERT INTO facebook_session_runs(id,request,state,outcome,result,finished_at) VALUES(gen_random_uuid(),'{}','done','ok','{\"account\":\"Jan Kowalski\"}',now()-interval '2 hours'),(gen_random_uuid(),'{}','done','login_required','{}',now())");
  const item=(await attentionItems()).find(i=>i.key==='facebook:session');
  expect(item).toMatchObject({login:'facebook',title:'Facebook nie jest zalogowany'});
  expect(item!.text).toContain('Jan Kowalski');
  expect(item!.text).not.toMatch(/Flot|pulpit|okn/);
 });
});
