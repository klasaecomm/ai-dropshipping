import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {baza,closeDb} from './db';
import {saveAsset} from './assets';
import {facebookPageTick,facebookPageStatus,facebookQueue,facebookSessionTick,requestFacebookPage,requestFacebookSessionCheck,sessionPrompt,pagePrompt,facebookPageMcp,pageCapability,facebookLoggedOut,sameName} from './facebook-pages';
import {attentionItems} from './operator-attention';
import {servePageImage} from './facebook-page-media';
import {researchProductKey} from './research-source';
import {commerceDb,resetCommerce,one,seedStore,routeFetch} from './test-fixtures/commerce';
// Strona marki na Facebooku przez agenta: atrapa środowiska wykonawczego (pliki wejściowe, sesja Codexa, plik wyniku, obrazy).
// Prawdziwe PNG/JPEG z ffmpeg: grafiki Strony przechodzą przez referencje generatora i przycięcie do wymiarów miejsca.
const obraz=(kolor:string,codec='png')=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${kolor}:s=96x96`,'-frames:v','1','-f','image2pipe','-c:v',codec,'pipe:1']);
const KOMPLET={profile_photo:true,cover_photo:true,bio:true,website:true,posts:[{text:'Pierwszy'},{text:'Drugi'},{text:'Trzeci'}],verified:true};
describe.skipIf(!process.env.TEST_DATABASE_URL)('agent zakładający Strony na Facebooku — PostgreSQL i atrapa środowiska',()=>{
 const ENV='https://srodowisko.test';
 let run:{state:string;artifacts:{name:string}[]},result:unknown,sessionResult:unknown,reply:string|null=null,posted:{key:string;body:any}[]=[],files:string[]=[],sessions=0,images:any[]=[];
 const fake=routeFetch({[ENV+'/v1/']:c=>{
  const path=c.url.slice(ENV.length+3);
  if(path.startsWith('/files?name=')&&c.method==='POST'){files.push(decodeURIComponent(path.slice(12)));return Response.json({file_id:'f'+files.length,status:'ready'},{status:201});}
  if(path==='/sessions'&&c.method==='POST'){sessions++;posted.push({key:c.headers['idempotency-key'],body:JSON.parse(c.body!)});return Response.json({session_id:'s'+sessions,run_id:'r'+sessions,status:'queued'},{status:202});}
  const s=path.match(/^\/sessions\/(s\d+)$/);if(s)return Response.json({session_id:s[1],runs:[{run_id:'r'+s[1].slice(1),kind:'initial',parent_run_id:null}]});
  const r=path.match(/^\/runs\/(r\d+)$/);
  if(r)return Response.json({run_id:r[1],kind:'initial',state:run.state,artifacts_state:run.state==='succeeded'?'ready':null,finished_at:run.state==='succeeded'?new Date().toISOString():null,artifacts:run.artifacts,result:reply});
  if(/^\/runs\/r\d+\/artifacts\/facebook-page\.json$/.test(path))return new Response(JSON.stringify(result));
  if(/^\/runs\/r\d+\/artifacts\/facebook-session\.json$/.test(path))return new Response(JSON.stringify(sessionResult));
  if(/^\/runs\/r\d+\/cancel$/.test(path))return Response.json({});
  if(path==='/capabilities')return Response.json({models:{ids:['gpt-image-2.5-flare','gpt-image-2.5-sunburst']}});
  if(path==='/images'&&c.method==='POST'){const b=JSON.parse(c.body!);images.push(b);return Response.json({image_id:'i'+images.length,state:'succeeded',file:true,b64:obraz('orange').toString('base64')});}
 }});
 // Produkt z AI z zatwierdzoną marką (logo), zdjęciem SKU i opublikowanym sklepem live.
 async function product(o:{brand?:string;live?:boolean;logo?:boolean}={}){
  const id=randomUUID(),brandSession=randomUUID(),supplierSession=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[id,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$1,$3,'Lampka biurkowa',$2,$2,$2,'https://e.example','',30,'Konkurent','{}','P','R','R','N')",[id,'e.example/'+id,800000+Math.floor(Math.random()*90000)]);
  await baza().query("INSERT INTO app_sessions(id,request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,$3,'brand','t','t','{}','completed',now()),($4,$5,$3,'supplier','t','t','{}','completed',now())",[brandSession,randomUUID(),id,supplierSession,randomUUID()]);
  const logo=await saveAsset(id,brandSession,{kind:'generated',name:'logo.png',mimeType:'image/png',bytes:obraz('white')} as any);
  const sku=await saveAsset(id,supplierSession,{kind:'source',name:'sku.jpg',mimeType:'image/jpeg',bytes:obraz('black','mjpeg')} as any);
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'research','t','t','{}','completed',$3,now())",
   [randomUUID(),id,{summary:'Research gotowy',key_facts:{ump:'Szukam lampki na biurko.',ums:'Światło przy klawiaturze.',hooks:['Doświetl miejsce, gdzie pracujesz.']}}]);
  await baza().query("UPDATE app_sessions SET result=$2 WHERE id=$1",[brandSession,{name:o.brand??'ruvia',...(o.logo===false?{}:{logo_mark_asset_id:logo.id,logo_asset_id:logo.id})}]);
  await baza().query("UPDATE app_sessions SET result=$2 WHERE id=$1",[supplierSession,{selected_product:{ready:true,selected_image_asset_id:sku.id}}]);
  if(o.live!==false){const store=await seedStore({brand:o.brand??'ruvia',live_url:`https://${o.brand??'ruvia'}.example/`});
   await baza().query("INSERT INTO autonomous_product_map(source,source_product_id,product_id) VALUES('ai',$1,$2)",[id,store.productId]);}
  return id;
 }
 const finishRun=async(r:unknown)=>{run={state:'succeeded',artifacts:[{name:'facebook-page.json'}]};result=r;await facebookPageTick();run={state:'running',artifacts:[]};};
 const finishCheck=async(r:unknown)=>{run={state:'succeeded',artifacts:[{name:'facebook-session.json'}]};sessionResult=r;await facebookSessionTick();run={state:'running',artifacts:[]};};
 const ageRuns=async(minutes:number)=>{
  await baza().query(`UPDATE facebook_page_runs SET created_at=created_at-interval '${minutes} minutes',finished_at=finished_at-interval '${minutes} minutes'`);
  await baza().query(`UPDATE facebook_session_runs SET created_at=created_at-interval '${minutes} minutes',finished_at=finished_at-interval '${minutes} minutes'`);
  await baza().query(`UPDATE facebook_pages SET created_at=created_at-interval '${minutes} minutes',retry_from=retry_from-interval '${minutes} minutes'`);
 };
 let assets:string;
 beforeAll(async()=>{assets=await mkdtemp(path.join(os.tmpdir(),'facebook-pages-'));await commerceDb();});
 beforeEach(async()=>{
  vi.stubEnv('ASSET_DIR',assets);
  await resetCommerce();await baza().query('DELETE FROM facebook_page_runs');await baza().query('DELETE FROM facebook_session_runs');await baza().query('DELETE FROM facebook_pages');
  // Produkty z ptaszkiem z wcześniejszych testów (i plików) same wpadałyby do kolejki przed produktem testu.
  await baza().query('UPDATE ai_product_search_results SET campaign_ready_at=NULL WHERE campaign_ready_at IS NOT NULL');
  vi.stubEnv('SRODOWISKO_URL',ENV);vi.stubEnv('SRODOWISKO_API_KEY','env-key');vi.stubEnv('FB_BUSINESS_ID','1000000000000106');vi.stubEnv('SUPPLIER_PAY_WORKER_ID','worker-2');vi.stubEnv('APP_SESSION_SECRET','sekret-testu');vi.stubGlobal('fetch',fake.fetch);
  run={state:'running',artifacts:[]};result=null;sessionResult=null;reply=null;posted=[];files=[];sessions=0;images=[];
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await closeDb();await rm(assets,{recursive:true,force:true});});

 it('produkt ze sklepem sam trafia do kolejki; jedna sesja Codexa z logo i MCP grafik, Strona z kompletem jest gotowa',async()=>{
  const id=await product();
  expect(await facebookPageTick()).toMatchObject({product:id});
  // Surowe zdjęcie SKU nie idzie już jako tło — tło i posty rysuje generate_image.
  // Zdjęcie SKU idzie do porównania grafik przez agenta.
  expect(files).toEqual(['logo.png','produkt.jpg']);
  expect(posted).toHaveLength(1);
  const {key,body}=posted[0];
  expect(key).toMatch(/^facebook-page:/);
  const runId=body.metadata.facebook_page_run;
  expect(body).toMatchObject({agent:'codex',browser:true,worker_id:'worker-1',files:[{file_id:'f1',path:'wejscie/logo.png'},{file_id:'f2',path:'wejscie/produkt.jpg'}],metadata:{kind:'facebook_page',product_id:id},
   mcp:{servers:[{name:'aplikacja',url:`http://localhost:8080/api/facebook-page/${runId}/mcp`,headers:{Authorization:`Bearer ${pageCapability(runId)}`}}]}});
  expect(body.prompt).toContain('marki „ruvia”');expect(body.prompt).toContain('- Witrynę: https://ruvia.example/');
  expect(body.prompt).toContain('generate_image(placement=cover)');expect(body.prompt).toContain('Zdjęcie produktu do porównania: wejscie/produkt.jpg');expect(body.prompt).toContain('nigdy litera Facebooka');
  expect(body.prompt).toContain('business_id=1000000000000106');expect(body.prompt).toContain('NIE zakładaj nowej');
  expect(await one('SELECT status FROM facebook_pages WHERE product_id=$1',[id])).toMatchObject({status:'creating'});
  expect(await facebookPageTick()).toMatchObject({state:'polled'});
  await finishRun({status:'created',page_id:'61570000000001',page_url:'https://www.facebook.com/profile.php?id=61570000000001',...KOMPLET});
  expect(await one('SELECT status,page_id,page_url,content_version FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'ready',page_id:'61570000000001',page_url:'https://www.facebook.com/profile.php?id=61570000000001',content_version:1});
  expect(await facebookPageStatus(id)).toMatchObject({enabled:true,page:{status:'ready',name:'ruvia'},daily:{used:1,max:3}});
  await expect(requestFacebookPage(id)).rejects.toThrow('ma już Stronę');
 });

 it('Strona mówi językiem sklepu głównego i ma witrynę korzenia domeny, nie najnowszej wersji językowej (/de-de/)',async()=>{
  const id=await product();
  const store=await one("SELECT s.id,s.product_id FROM stores s JOIN autonomous_product_map m ON m.product_id=s.product_id WHERE m.source_product_id=$1",[id]);
  // Sklep główny PL (budowa korzenia ruvia.example) i nowsza opublikowana wersja DE na tej samej domenie (store_market_routes).
  const [root,version,draft]=[randomUUID(),randomUUID(),randomUUID()];
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction')",[draft,id,randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status) VALUES($1,$3,$4,'t','ready'),($2,$3,$5,'t','ready')",[root,version,draft,randomUUID(),randomUUID()]);
  await baza().query("INSERT INTO store_market_routes(build_id,domain,path,owner_build_id) VALUES($1,'ruvia.example','de-de',$2)",[version,root]);
  await baza().query("UPDATE stores SET autonomous_build_id=$2,market=NULL,created_at=now()-interval '1 day' WHERE id=$1",[store.id,root]);
  await baza().query("INSERT INTO stores(product_id,my_brand_id,payment_mode,live_url,status,autonomous_build_id,market) SELECT product_id,my_brand_id,'live','https://ruvia.example/de-de/','complete',$2,'{\"id\":\"de-DE\"}' FROM stores WHERE id=$1",[store.id,version]);
  expect(await facebookPageTick()).toMatchObject({product:id});
  expect(posted[0].body.prompt).toContain('- Witrynę: https://ruvia.example/\n');expect(posted[0].body.prompt).not.toContain('de-de');
  const runId=posted[0].body.metadata.facebook_page_run;
  const ctx=await (await facebookPageMcp(new Request(`https://app.test/api/facebook-page/${runId}/mcp`,{method:'POST',headers:{'content-type':'application/json',Authorization:`Bearer ${pageCapability(runId)}`},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_context',arguments:{}}})}),runId)).json();
  expect(ctx.result.structuredContent).toMatchObject({store_url:'https://ruvia.example/',language:{po:'po polsku'}});
 });
 it('odstęp 30 min między Stronami i miękki limit 3 Stron na dobę',async()=>{
  const ids=[await product({brand:'alpha'}),await product({brand:'bravo'}),await product({brand:'charlie'}),await product({brand:'delta'})];
  for(let i=0;i<3;i++){
   expect(await facebookPageTick()).toMatchObject({product:ids[i]});
   await finishRun({status:'created',page_id:String(61570000000010+i),...KOMPLET});
   expect(await facebookPageTick()).toEqual({skipped:'backoff'});
   await ageRuns(31);
  }
  // Przesunięcie o 31 min może wypaść przed północą Warszawy; liczy się tylko dzisiejsza doba. Odstęp sprawdziła pętla, więc
  // limit doby sprawdzamy przy odstępie 1 min: trzy dzisiejsze Strony mieszczą się w dobie o każdej porze (poza pierwszą minutą po północy).
  vi.stubEnv('FB_PAGE_GAP_MIN','1');
  await baza().query(`UPDATE facebook_page_runs SET finished_at=greatest(finished_at,(date_trunc('day',now() AT TIME ZONE 'Europe/Warsaw') AT TIME ZONE 'Europe/Warsaw')+interval '1 second')`);
  await baza().query("UPDATE facebook_page_runs SET finished_at=least(finished_at,now()-interval '61 seconds')");
  expect(await facebookPageTick()).toEqual({skipped:'daily_limit'});
  expect(await facebookPageStatus(ids[3])).toMatchObject({page:{status:'queued'},daily:{used:3,max:3}});
  expect(posted).toHaveLength(3);
 });

 it('ograniczenie tempa przez Facebooka wstrzymuje kolejkę na dobę bez winy produktu; brak logowania — do udanego sprawdzenia logowania',async()=>{
  const id=await product();
  await facebookPageTick();
  await finishRun({status:'rate_limited',notes:'You have created too many Pages recently'});
  expect(await one('SELECT status FROM facebook_pages WHERE product_id=$1',[id])).toMatchObject({status:'queued'});
  const status=await facebookPageStatus(id);
  expect(status).toMatchObject({paused:expect.stringContaining('ograniczył zakładanie Stron')});
  if(!status.enabled)throw Error('wyłączone');
  expect(new Date(status.next_attempt_at!).getTime()-Date.now()).toBeGreaterThan(23*3600_000);
  await ageRuns(23*60);expect(await facebookPageTick()).toEqual({skipped:'backoff'});
  await ageRuns(61);expect(await facebookPageTick()).toMatchObject({product:id});
  await finishRun({status:'login_required'});
  expect(await facebookPageStatus(id)).toMatchObject({paused:expect.stringContaining('nie jest zalogowany'),session:{state:'login_required'}});
  // Strony nie próbują co godzinę na wylogowanym Facebooku — czekają na sprawdzenie logowania.
  await ageRuns(61);expect(await facebookPageTick()).toEqual({skipped:'logged_out'});
  expect(posted).toHaveLength(2);
 });

 it('podtrzymanie logowania: sprawdzenie co 3 h na worker-2 bez otwierania powiadomień; wylogowanie wstrzymuje Strony, udane sprawdzenie wznawia kolejkę od razu',async()=>{
  expect(await facebookSessionTick()).toMatchObject({session_check:expect.any(String)});
  expect(posted).toHaveLength(1);
  const {key,body}=posted[0];
  expect(key).toMatch(/^facebook-session:/);
  expect(body).toMatchObject({agent:'codex',browser:true,worker_id:'worker-1',timeout_sec:900,metadata:{kind:'facebook_session'}});
  expect(body.prompt).toBe(sessionPrompt());
  expect(body.prompt).toContain('business_id=1000000000000106');expect(body.prompt).toContain('nie otwieraj powiadomień');expect(body.prompt).toContain('nie loguj się');
  expect(await facebookSessionTick()).toMatchObject({state:'polled'});
  await finishCheck({status:'ok',account:'Jan Kowalski',business_ok:true});
  expect(await facebookQueue()).toMatchObject({paused:null,session:{state:'ok',account:'Jan Kowalski'}});
  expect(await facebookSessionTick()).toEqual({skipped:'fresh'});
  await ageRuns(179);expect(await facebookSessionTick()).toEqual({skipped:'fresh'});
  await ageRuns(2);expect(await facebookSessionTick()).toMatchObject({session_check:expect.any(String)});
  await finishCheck({status:'login_required',notes:'Formularz logowania'});
  const id=await product();
  expect(await facebookPageTick()).toEqual({skipped:'logged_out'});
  expect(await facebookPageStatus(id)).toMatchObject({page:{status:'queued'},paused:expect.stringContaining('„Zaloguj”')});
  // Po wylogowaniu sprawdzenie co godzinę; nieudane (bez wyniku) też odsuwa następne.
  expect(await facebookSessionTick()).toEqual({skipped:'logged_out'});
  await ageRuns(61);expect(await facebookSessionTick()).toMatchObject({session_check:expect.any(String)});
  run={state:'failed',artifacts:[]};await facebookSessionTick();run={state:'running',artifacts:[]};
  expect(await one("SELECT outcome FROM facebook_session_runs ORDER BY created_at DESC LIMIT 1")).toEqual({outcome:'failed'});
  expect(await facebookSessionTick()).toEqual({skipped:'logged_out'});
  // „Sprawdź logowanie” (i koniec udanego logowania przez agenta): od razu, a udane wznawia Strony bez czekania.
  const before=posted.length;
  const {session_check}=await requestFacebookSessionCheck();
  expect(posted).toHaveLength(before+1);
  expect(await requestFacebookSessionCheck()).toEqual({session_check});
  await finishCheck({status:'ok',account:'Jan Kowalski',business_ok:true});
  expect(await facebookPageTick()).toMatchObject({product:id});
  // Trwa przebieg Strony: sprawdzenie obok niego nie rusza.
  await ageRuns(181);expect(await facebookSessionTick()).toEqual({skipped:'page_running'});
 });

 it('„Spróbuj ponownie” przy wylogowanym Facebooku sprawdza logowanie od razu; po nim Strona rusza bez godzinnego odstępu',async()=>{
  const id=await product();
  await facebookPageTick();await finishRun({status:'login_required'});
  // Wstrzymana ręcznie do zalogowania.
  await baza().query("UPDATE facebook_pages SET status='manual' WHERE product_id=$1",[id]);
  expect(await facebookPageTick()).toEqual({skipped:'logged_out'});
  const before=posted.length;
  expect(await requestFacebookPage(id)).toMatchObject({page:{status:'queued'},paused:expect.stringContaining('nie jest zalogowany')});
  expect(posted).toHaveLength(before+1);
  expect(posted.at(-1)!.body.metadata.kind).toBe('facebook_session');
  expect(await facebookPageTick()).toEqual({skipped:'logged_out'});
  await finishCheck({status:'ok',account:'Jan Kowalski'});
  expect(await facebookPageTick()).toMatchObject({product:id});
 });

 it('bez identyfikatora Strony to nieudana próba; po trzech — dla człowieka, „Spróbuj ponownie” wraca do kolejki',async()=>{
  const id=await product();
  await facebookPageTick();await finishRun({status:'created'});
  // „created” bez identyfikatora liczy się do limitu doby: Strona mogła powstać. Licznik sprawdzamy przed przesunięciem czasu,
  // bo przesunięte przebiegi mogą wypaść przed północą Warszawy, a liczy się tylko dzisiejsza doba.
  expect(await facebookPageStatus(id)).toMatchObject({daily:{used:1}});
  await ageRuns(31);
  expect(await one('SELECT status,error FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'queued',error:'Agent nie podał identyfikatora Strony.'});
  for(let i=0;i<2;i++){
   const used=(await facebookPageStatus(id)).daily!.used;
   await facebookPageTick();await finishRun({status:'failed',notes:'Nie ma przycisku „Utwórz nową stronę”'});
   // Nieudana próba nie liczy się do limitu doby.
   expect((await facebookPageStatus(id)).daily!.used).toBe(used);
   await ageRuns(31);
  }
  expect(await one('SELECT status,error FROM facebook_pages WHERE product_id=$1',[id])).toMatchObject({status:'manual',error:'Agent nie założył Strony w 3 próbach: Nie ma przycisku „Utwórz nową stronę”'});
  expect(await one("SELECT count(*)::int AS n FROM facebook_page_runs WHERE state='failed' OR outcome='failed'")).toMatchObject({n:3});
  expect(await facebookPageTick()).toEqual({skipped:'nothing_queued'});
  expect(await requestFacebookPage(id)).toMatchObject({page:{status:'queued',source:'operator'}});
  expect(await facebookPageTick()).toMatchObject({product:id});
 });

 it('bez pliku wyniku powód z ostatniej wiadomości agenta idzie do panelu (pytanie o zgodę na regulamin Meta)',async()=>{
  const id=await product();await facebookPageTick();
  reply='Kreator Strony jest gotowy. Potwierdź, że mam zaakceptować Meta Commercial Terms.';run={state:'succeeded',artifacts:[]};await facebookPageTick();
  expect(await one('SELECT status,error FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'queued',error:'Agent nie zapisał poprawnego facebook-page.json: „Kreator Strony jest gotowy. Potwierdź, że mam zaakceptować Meta Commercial Terms.”'});
 });

 it('Strona bez kompletu (litera zamiast logo, brak postów, bez zrzutu) zostaje w kolejce z identyfikatorem; uzupełnienie ją kończy',async()=>{
  const id=await product();await facebookPageTick();
  // profile_photo bez zrzutu nie jest potwierdzeniem (na Stronie może być litera Facebooka).
  await finishRun({status:'created',page_id:'61500000000002',profile_photo:false,cover_photo:true,posts:[{text:'Jeden'}],verified:false});
  expect(await one('SELECT status,page_id,error FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'queued',page_id:'61500000000002',
   error:'Strona jest, ale brakuje: logo jako zdjęcie profilowe, opis, witryna sklepu, posty (1/3), sprawdzenie na zrzucie Strony.'});
  // Do limitu doby liczy się tylko założenie, nie uzupełnienie. Przesunięte o 31 min założenie może wypaść przed północą
  // Warszawy, więc uzupełnienie porównujemy ze stanem licznika tuż przed nim.
  expect(await facebookPageStatus(id)).toMatchObject({daily:{used:1}});
  await ageRuns(31);
  const used=(await facebookPageStatus(id)).daily!.used;
  expect(await facebookPageTick()).toMatchObject({product:id});
  await finishRun({status:'existing',page_id:'61500000000002',...KOMPLET});
  expect(await one('SELECT status,content_version,error FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'ready',content_version:1,error:null});
  expect((await facebookPageStatus(id)).daily!.used).toBe(used);
 });

 it('gotowa Strona sprzed grafik i postów (content_version 0) sama wraca do kolejki po uzupełnienie',async()=>{
  const id=await product();
  await baza().query("INSERT INTO facebook_pages(product_id,name,status,page_id,page_url) VALUES($1,'ruvia','ready','61500000000002','https://www.facebook.com/profile.php?id=61500000000002')",[id]);
  expect(await facebookPageTick()).toMatchObject({product:id});
  expect(posted[0].body.prompt).toContain('NIE zakładaj nowej, tylko ją uzupełnij');
  expect(await one('SELECT status,page_id FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'creating',page_id:'61500000000002'});
 });

 it('MCP sesji: get_context z faktami researchu i językiem rynku, generate_image przycina tło do 1640×624 i oddaje plik pod podpisanym adresem',async()=>{
  vi.stubEnv('PRODUCT_ANATOMY','on');
  const id=await product();await facebookPageTick();
  // Karta budowy z researchu trafia do grafik Strony.
  const selected=(await one("SELECT result->'selected_product' AS s FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[id])).s;
  const inUse=await saveAsset(id,(await one("SELECT id FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[id])).id,{kind:'source',name:'w-uzyciu.jpg',mimeType:'image/jpeg',bytes:obraz('gray','mjpeg')} as any);
  await baza().query("INSERT INTO product_anatomy(product_id,product_key,state,card) VALUES($1,$2,'ready',$3::jsonb)",[id,researchProductKey(selected),JSON.stringify({version:3,product:'Desk lamp',
   parts:[{name:'Switch',location:'top of the base',evidence:[1]}],connections:[{item:'Power cable',from:'back of the base, runs along the desk',to:'USB adapter or a laptop port',evidence:[1]}],
   in_use:'Standing on the desk, the head tilted towards the keyboard.',storage:'Arm folded flat against the base.',kit:[{item:'USB cable',count:1}],never:['cable from the top of the head'],uncertain:[],
   sources:[],usage_reference_asset_ids:[inUse.id],model:'test'})]);
  const runId=posted[0].body.metadata.facebook_page_run,auth={Authorization:`Bearer ${pageCapability(runId)}`};
  const rpc=(method:string,params:unknown={},headers:Record<string,string>=auth)=>facebookPageMcp(new Request(`https://app.test/api/facebook-page/${runId}/mcp`,
   {method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),runId);
  expect((await rpc('tools/list',{},{Authorization:'Bearer zly'})).status).toBe(401);
  expect((await (await rpc('tools/list')).json()).result.tools.map((t:any)=>t.name)).toEqual(['get_context','generate_image']);
  const ctx=(await (await rpc('tools/call',{name:'get_context',arguments:{}})).json()).result.structuredContent;
  expect(ctx.rules.join(' ')).toContain('600–900 znaków');
  expect(ctx).toMatchObject({brand:'ruvia',store_url:'https://ruvia.example/',language:{po:'po polsku'},facts:{ump:'Szukam lampki na biurko.'},placements:{cover:{width:1640,height:624},post:{width:1080,height:1350}},
   product_anatomy:{in_use:expect.stringContaining('tilted towards the keyboard'),storage:'Arm folded flat against the base.',kit:[{item:'USB cable',count:1}],connections:[{item:'Power cable'}]}});
  const cover=(await (await rpc('tools/call',{name:'generate_image',arguments:{placement:'cover',prompt:'Quiet desk at dusk, a small lamp next to the keyboard.',show_product:true}})).json()).result.structuredContent;
  expect(cover).toMatchObject({placement:'cover',width:1640,height:624,anatomy:true,url:expect.stringContaining(`/api/facebook-page/${runId}/image/${cover.image_id}?t=`)});
  // Produkt na grafice: model produktowy; scena użycia (domyślnie) prowadzona zdjęciem w użyciu z karty, potem SKU i logo; karta przed sceną.
  expect(images[0]).toMatchObject({model:'gpt-image-2.5-sunburst',size:'1792x1024'});expect(images[0].images).toHaveLength(3);
  expect(images[0].prompt).toMatch(/^PRODUCT ANATOMY/);expect(images[0].prompt).toContain('Power cable: from back of the base, runs along the desk');
  expect(images[0].prompt).toContain('The first attached photo shows the exact product in use');expect(images[0].prompt).toContain('take no positions of parts from it');
  expect(images[0].prompt).toContain('never reproduce their text or logos');expect(images[0].prompt).toContain('central band');
  // Część schowana na zdjęciu SKU nie dochodzi do tej samej części w użyciu (druga końcówka w klipsie na poście 2).
  expect(images[0].prompt).toContain('appears exactly once, either where it is in use or where it is stored');
  // Bez zasad wpisanych pod jeden produkt.
  expect(images[0].prompt).not.toMatch(/tyre|valve stem/);
  const file=await servePageImage(new Request(cover.url),runId,cover.image_id);
  expect(file.status).toBe(200);expect(file.headers.get('content-type')).toBe('image/jpeg');
  const jpg=Buffer.from(await file.arrayBuffer());expect(jpg.subarray(0,2).toString('hex')).toBe('ffd8');
  const size=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0','pipe:0'],{input:jpg}).toString().trim();
  expect(size).toBe('1640,624');
  expect((await servePageImage(new Request(cover.url.replace(/t=[^&]+/,'t=zly')),runId,cover.image_id)).status).toBe(401);
  // Grafika posta bez produktu: model ogólny, tylko logo jako referencja; limit tła na przebieg.
  await rpc('tools/call',{name:'generate_image',arguments:{placement:'post',prompt:'A driver checks tyre pressure in a quiet parking lot at night.',show_product:false}});
  expect(images[1]).toMatchObject({model:'gpt-image-2.5-flare',size:'1024x1280'});expect(images[1].images).toHaveLength(1);
  for(let i=0;i<2;i++)await rpc('tools/call',{name:'generate_image',arguments:{placement:'cover',prompt:'Another calm wide banner with the product near a car.',show_product:true,...(i===0?{product_state:'stored'}:{})}});
  // Produkt schowany albo zestaw: prowadzi zdjęcie SKU, zdjęcie w użyciu jako druga referencja.
  expect(images[2].prompt).toContain('The first attached photo is the exact product');expect(images[2].prompt).toContain('Reference 2 shows the real product in use');
  const over=(await (await rpc('tools/call',{name:'generate_image',arguments:{placement:'cover',prompt:'One more wide banner with the product near a car.',show_product:true}})).json()).result;
  expect(over).toMatchObject({isError:true,content:[{text:expect.stringContaining('Limit grafik')}]});
  // Kolejny przebieg tego produktu dostaje grafiki poprzedniego (bez ponownego rysowania) pod adresem podpisanym dla siebie.
  await baza().query("UPDATE facebook_page_runs SET state='failed',finished_at=now()-interval '31 minutes' WHERE id=$1",[runId]);
  await baza().query("UPDATE facebook_pages SET status='queued'");
  await facebookPageTick();const next=posted[1].body.metadata.facebook_page_run;
  const ctx2=(await (await facebookPageMcp(new Request(`https://app.test/api/facebook-page/${next}/mcp`,{method:'POST',headers:{'content-type':'application/json',Authorization:`Bearer ${pageCapability(next)}`},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_context',arguments:{}}})}),next)).json()).result.structuredContent;
  const prev=ctx2.previous_images.find((i:any)=>i.image_id===cover.image_id);
  expect(prev).toMatchObject({placement:'cover',prompt:expect.stringContaining('Quiet desk'),url:expect.stringContaining(`/api/facebook-page/${next}/image/${cover.image_id}?t=`)});
  expect((await servePageImage(new Request(prev.url),next,cover.image_id)).status).toBe(200);
 });

 it('operator zleca Stronę produktu bez sklepu (przed automatycznymi); produkt bez logo nie trafia do agenta',async()=>{
  const auto=await product({brand:'auto'}),manual=await product({brand:'manual',live:false}),nologo=await product({brand:'nologo',live:false,logo:false});
  await expect(requestFacebookPage(nologo)).rejects.toThrow('Marka nie ma logo');
  // Plik logo zniknął z dysku: Strona czeka na człowieka zamiast ponawiać co minutę.
  const lost=await product({brand:'lost',live:false});await requestFacebookPage(lost);
  await baza().query("UPDATE app_assets SET storage_key='brak-pliku' WHERE product_id=$1 AND kind='generated'",[lost]);
  await baza().query("UPDATE facebook_pages SET created_at=now()-interval '1 hour' WHERE product_id=$1",[lost]);
  expect(await facebookPageTick()).toEqual({skipped:'not_ready',product:lost});
  expect(await one('SELECT status,error FROM facebook_pages WHERE product_id=$1',[lost])).toMatchObject({status:'manual',error:expect.stringContaining('Logo marki')});
  await requestFacebookPage(manual);
  expect(await facebookPageTick()).toMatchObject({product:manual});
  expect(posted[0].body.prompt).not.toContain('Witrynę');
  expect(await facebookPageStatus(auto)).toMatchObject({page:{status:'queued'},ahead:1});
 });

 it('produkt z ptaszkiem bez sklepu wpada do kolejki pod naszą marką, nie marką konkurencji (Tavio jako „PackDryer”)',async()=>{
  const id=await product({brand:'tavio',live:false});
  await baza().query('UPDATE ai_product_search_results SET campaign_ready_at=now() WHERE id=$1',[id]);
  await facebookPageTick();
  expect(posted[0].body.prompt).toContain('marki „tavio”');
  expect(await one('SELECT name FROM facebook_pages WHERE product_id=$1',[id])).toEqual({name:'tavio'});
 });

 it('„Popraw Stronę”: uwagi operatora kolejkują gotową Stronę, trafiają do polecenia i znikają po kompletnym przebiegu',async()=>{
  // Zlecenie operatora idzie przed automatycznymi (w bazie zostają produkty z ptaszkiem z wcześniejszych testów).
  const id=await product();await requestFacebookPage(id);expect(await facebookPageTick()).toMatchObject({product:id});
  await finishRun({status:'created',page_id:'1000000000000102',...KOMPLET});
  await expect(requestFacebookPage(id)).rejects.toThrow('opisz, co poprawić');
  await ageRuns(31);
  expect(await requestFacebookPage(id,'Na tle i w poście 1 wąż jest źle podłączony — narysuj nowe grafiki.')).toMatchObject({page:{status:'queued',operator_notes:expect.stringContaining('wąż')}});
  expect(await facebookPageTick()).toMatchObject({product:id});
  const prompt=posted[1].body.prompt;
  expect(prompt).toContain('Uwagi operatora do tej Strony — zrób je w pierwszej kolejności: Na tle i w poście 1 wąż jest źle podłączony');
  expect(prompt).toContain('niepodmienione = status failed');
  expect(prompt).toContain('możesz usunąć i opublikować na nowo');
  await expect(requestFacebookPage(id,'Jeszcze coś')).rejects.toThrow('Agent właśnie pracuje');
  await finishRun({status:'existing',page_id:'1000000000000102',...KOMPLET});
  expect(await one('SELECT status,operator_notes FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'ready',operator_notes:null});
 });

 it('Facebook zmienia „mondaycalm” na „Mondaycalm”: checkpoint z hasła przy zmianie nazwy nie wstrzymuje kolejki na dobę, nowa Strona rusza przed tą, która utknęła, a zapisana jest tylko dokańczana',async()=>{
  const sunday=await product({brand:'mondaycalm'});
  expect(await facebookPageTick()).toMatchObject({product:sunday});
  const first=posted[0].body.prompt;
  expect(first).toContain('(np. „Mondaycalm”) i to jest poprawna nazwa tej marki');expect(first).toContain('nigdy nie zmieniaj nazwy Strony po założeniu');
  expect(first).toContain('hasła nie wpisuj');expect(first).toContain('nie wpisuj haseł ani kodów');expect(first).toContain('przełącz się na tę Stronę');
  // Strona założona jako „Mondaycalm”, zmiana nazwy zatrzymana przez hasło, posts puste.
  await finishRun({status:'checkpoint',page_id:'1000000000000104',page_url:'https://www.facebook.com/profile.php?id=61500000000001',profile_photo:true,cover_photo:true,posts:[],verified:false,
   notes:'Strona została utworzona jako „Mondaycalm”. Zmiana nazwy na dokładne „mondaycalm” zatrzymana przez żądanie hasła. Nie wpisano hasła.'});
  expect(await one('SELECT status,page_id,page_url FROM facebook_pages WHERE product_id=$1',[sunday])).toEqual({status:'queued',page_id:'1000000000000104',page_url:'https://www.facebook.com/profile.php?id=61500000000001'});
  // Do potwierdzenia: „Wymaga uwagi” z konkretnym powodem i „Zaloguj”, a sprawdzenie logowania od razu, nie za godzinę.
  expect(await facebookPageTick()).toEqual({skipped:'logged_out'});
  expect(await facebookLoggedOut()).toMatchObject({outcome:'checkpoint',reason:expect.stringContaining('żądanie hasła')});
  expect((await attentionItems()).find(i=>i.key==='facebook:session')).toMatchObject({login:'facebook',text:expect.stringContaining('Agent: „Strona została utworzona jako „Mondaycalm”')});
  expect(await facebookSessionTick()).toMatchObject({session_check:expect.any(String)});
  await finishCheck({status:'ok',account:'Jan Kowalski',business_ok:true});
  expect(await facebookLoggedOut()).toBeNull();
  expect((await attentionItems()).some(i=>i.key.startsWith('facebook'))).toBe(false);
  // Konto działa: zwykły odstęp 30 min zamiast doby, bez komunikatu o weryfikacji.
  const moss=await product({brand:'silkenstory'});
  expect(await facebookPageTick()).toEqual({skipped:'backoff'});
  const status=await facebookPageStatus(moss);if(!status.enabled)throw Error('wyłączone');
  expect(status.paused).toBeNull();expect(new Date(status.next_attempt_at!).getTime()-Date.now()).toBeLessThan(31*60_000);
  await ageRuns(31);
  expect(await facebookPageStatus(sunday)).toMatchObject({page:{status:'queued'},ahead:1});
  expect(await facebookPageTick()).toMatchObject({product:moss});
  expect(posted.at(-1)!.body.prompt).toContain('Utwórz nową stronę na Facebooku');expect(posted.at(-1)!.body.prompt).toContain('(np. „Silkenstory”)');
  await finishRun({status:'created',name:'Silkenstory',page_id:'1000000000000105',...KOMPLET});
  expect(await one('SELECT status,content_version FROM facebook_pages WHERE product_id=$1',[moss])).toEqual({status:'ready',content_version:1});
  await ageRuns(31);
  expect(await facebookPageTick()).toMatchObject({product:sunday});
  const again=posted.at(-1)!.body.prompt;
  expect(again).toContain('Ta Strona już jest w portfolio: identyfikator 1000000000000104, adres https://www.facebook.com/profile.php?id=61500000000001');
  expect(again).toContain('NIE zakładaj nowej, tylko ją uzupełnij');expect(again).toContain('ta już istnieje, więc żadnej nowej');expect(again).not.toContain('Utwórz nową stronę na Facebooku');
  // Wynik bez page_url: zostaje adres zapisany wcześniej (numer profilu), nie profil.php z identyfikatorem Strony.
  await finishRun({status:'existing',name:'Mondaycalm',page_id:'1000000000000104',...KOMPLET});
  expect(await one('SELECT status,page_id,page_url,content_version,error FROM facebook_pages WHERE product_id=$1',[sunday])).toEqual({status:'ready',page_id:'1000000000000104',
   page_url:'https://www.facebook.com/profile.php?id=61500000000001',content_version:1,error:null});
 });

 it('wynik: nazwa marki bez względu na wielkość liter, opis i witryna sprawdzone, inny identyfikator przy zapisanej Stronie to nie gotowość',async()=>{
  expect(sameName('Mondaycalm','mondaycalm')).toBe(true);expect(sameName(' Moss  Harbor ','moss harbor')).toBe(true);expect(sameName('Mondaycalm Store','mondaycalm')).toBe(false);expect(sameName('','')).toBe(false);
  const id=await product();await facebookPageTick();
  await finishRun({status:'created',name:'Ruvia Shop',page_id:'1000000000000102',...KOMPLET,bio:false,website:null});
  expect(await one('SELECT status,page_id,error FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'queued',page_id:'1000000000000102',
   error:'Strona jest, ale brakuje: nazwa marki (na Stronie „Ruvia Shop” zamiast „ruvia”), opis, witryna sklepu.'});
  await ageRuns(31);expect(await facebookPageTick()).toMatchObject({product:id});
  // Druga Strona albo numer profilu zamiast identyfikatora: zapisana zostaje, bez gotowości.
  await finishRun({status:'created',name:'Ruvia',page_id:'61500000000002',...KOMPLET});
  expect(await one('SELECT status,page_id,error FROM facebook_pages WHERE product_id=$1',[id])).toMatchObject({status:'queued',page_id:'1000000000000102',error:expect.stringContaining('inną Stronę (61500000000002)')});
  await ageRuns(31);expect(await facebookPageTick()).toMatchObject({product:id});
  await finishRun({status:'existing',name:'Ruvia',page_id:'1000000000000102',...KOMPLET});
  expect(await one('SELECT status FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'ready'});
 });

 it('ta sama przeszkoda Strony przy działającym koncie nie wraca bez końca: dla człowieka, w „Wymaga uwagi” z powodem i „Zaloguj”',async()=>{
  const id=await product();
  for(let i=0;i<4;i++){
   expect(await facebookPageTick()).toMatchObject({product:id});
   await finishRun({status:'checkpoint',notes:'Facebook prosi o hasło przy zmianie kategorii'});
   if(i<3){expect(await facebookSessionTick()).toMatchObject({session_check:expect.any(String)});await finishCheck({status:'ok',account:'Jan Kowalski'});await ageRuns(31);}
  }
  expect(await one('SELECT status,error FROM facebook_pages WHERE product_id=$1',[id])).toMatchObject({status:'manual',error:expect.stringContaining('w 3 próbach: Facebook prosi o hasło')});
  expect((await attentionItems()).find(i=>i.key===`facebook-page:${id}`)).toMatchObject({kind:'facebook_page',title:'Strona marki „ruvia” czeka na człowieka',login:'facebook',
   panel:`#/products/${id}/campaign`,text:expect.stringContaining('Facebook prosi o hasło przy zmianie kategorii')});
  await requestFacebookPage(id);
  expect((await attentionItems()).some(i=>i.key===`facebook-page:${id}`)).toBe(false);
 });

 it('weryfikacja konta potwierdzona sprawdzeniem czeka na „Zaloguj” bez winy produktu; „creating” bez przebiegu wraca do kolejki',async()=>{
  const id=await product();await facebookPageTick();
  await finishRun({status:'checkpoint',notes:'Facebook prosi o kod z SMS'});
  expect(await facebookSessionTick()).toMatchObject({session_check:expect.any(String)});
  await finishCheck({status:'checkpoint',notes:'Potwierdź tożsamość: kod z SMS'});
  // Potwierdzone: bez drugiego sprawdzenia od razu, Strony czekają, w „Wymaga uwagi” powód ze sprawdzenia.
  expect(await facebookSessionTick()).toEqual({skipped:'logged_out'});
  expect(await facebookPageTick()).toEqual({skipped:'logged_out'});
  expect(await facebookLoggedOut()).toMatchObject({outcome:'checkpoint',reason:'Potwierdź tożsamość: kod z SMS'});
  // Udane logowanie przez agenta: sprawdzenie, po nim Strona po zwykłym odstępie; checkpoint konta nie liczy się do prób produktu.
  await requestFacebookSessionCheck();await finishCheck({status:'ok',account:'Jan Kowalski'});
  expect(await facebookPageTick()).toEqual({skipped:'backoff'});
  for(let i=0;i<2;i++){await ageRuns(31);expect(await facebookPageTick()).toMatchObject({product:id});await finishRun({status:'failed',notes:'Brak przycisku'});}
  expect(await one('SELECT status FROM facebook_pages WHERE product_id=$1',[id])).toEqual({status:'queued'});
  // Stan „creating” po awarii między zapisami (bez przebiegu) nie wisi.
  await baza().query("UPDATE facebook_pages SET status='creating' WHERE product_id=$1",[id]);
  await ageRuns(31);expect(await facebookPageTick()).toMatchObject({product:id});
 });

 it('prompt: tylko jedna Strona, nic nie ponawia przy blokadzie, nie loguje się',()=>{
  const prompt=pagePrompt({name:'ruvia',product:'Filtr',website:null,logo:'wejscie/logo.png'},'123');
  expect(prompt).toContain('nie zakładaj więcej niż jednej Strony');expect(prompt).toContain('nic nie ponawiaj, koniec ze statusem rate_limited');
  expect(prompt).toContain('nie loguj się');
  // Numer profilu (61500000000002) to nie identyfikator Strony (1000000000000102), którego używają reklamy.
  expect(prompt).toContain('to identyfikator profilu, nie Strony');
  // Bez tej zgody agent zatrzymuje się na „Meta Commercial Terms” i pyta o zgodę, której nikt nie da.
  expect(prompt).toContain('zaakceptuj sam i kliknij „Utwórz stronę”');expect(prompt).toContain('nie pytaj o potwierdzenie');
  // Litera zamiast logo i surowe zdjęcie SKU w tle; komplet tylko po zrzucie publicznej Strony.
  expect(prompt).toContain('nigdy surowe zdjęcie produktu');expect(prompt).toContain('nie publikuj nic poza tymi 3 postami');expect(prompt).toContain('bez zrzutu verified=false');
  // „Choose File” otwierał systemowe okno Windows, które zawieszało Browser Use.
  expect(prompt).toContain('Nie klikaj surowego pola „Choose File”');expect(prompt).toContain('W OSOBNYM wywołaniu');
  // „Edytuj zdjęcie w tle” otwiera menu, nie okno pliku: nasłuch ustawiony przed nim wygasa.
  expect(prompt).toContain('najpierw otwierają menu');expect(prompt).toContain('.catch(()=>null)');expect(prompt).toContain('do 3 prób na grafikę');
 });
});
